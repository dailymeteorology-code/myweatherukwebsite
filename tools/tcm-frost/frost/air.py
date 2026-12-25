"""The air over Europe as snow sees it: how cold, how moist and how much it is lifted, where the wind comes off a warm sea, and how
all that compares with what is usual for the time of year. One 10 km map (TCM NOVA's of Europe), for both of MWUK FROST's regions.

    python -m frost.air --cycle 2026122212 [--out DIR] [--horizon 240]

Five models carry the whole depth of the air: ICON-EU, ECMWF IFS and AIFS, the Met Office Global and GFS. `features` takes each apart
on its own; the maps are their weighted means (nova.europe.models.weight), and an ingredient is present where most of the weight has it.
ICON-EU's own map ends inside this one: it counts for less and less towards its edge, so that no line shows there.

What snow needs, and where each threshold comes from (docs in ENGINE.md; frost/air_needs.json is made by tools/tcm-frost/fit):

  cold      what falls would be snow by MWUK FROST's own rule (at least half)
  moisture  the lowest three kilometres and the layer where flakes grow (-12 to -18 C) near enough to saturation
  lift      winds coming together, the turning of a low, warm air riding up, a trough aloft, hills: any one strong enough
  ground    the ground at or below freezing, so that flakes stay from the first

The thresholds of moisture and lift are those beyond which airports report snow at least 1.2 times as often as in the cold in general.
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import json
import math
import os
import shutil
import time
import warnings
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path

import numpy as np
from scipy import ndimage

from . import physics as F
from .config import DATA, ENGINE, HORIZON_H

GRID = 'eu10km'
# as the site's maps want it: row 0 = north, x0 and y_top the centre of the first cell, from the map's own middle
FRAME = dict(name='frost_air', lat0=52.0, lon0=10.0, nx=510, ny=420, dx=10000.0, x0=-1916000.0, y_top=2285000.0)
LEADS = list(range(3, 49, 3)) + list(range(54, HORIZON_H + 1, 6))
COLD, MOISTURE, LIFT, GROUND = 1, 2, 4, 8
FADE_KM = 300.0
RD_G = 287.05 / 9.80665
NEEDS = Path(__file__).with_name('air_needs.json')

ENC = {                                            # one byte a cell; a value is kept to `q`, which is what its colours can show
    't850':       dict(lo=-40, hi=30, q=0.5),      # C
    't850_anom':  dict(lo=-20, hi=20, q=0.5),      # C from usual
    't500':       dict(lo=-55, hi=5, q=0.5),       # C
    'thickness':  dict(lo=480, hi=600, q=1),       # dam, 1000 to 500 hPa
    'freezing':   dict(lo=0, hi=5000, q=50),       # m above the sea
    'warm_aloft': dict(lo=-20, hi=20, q=0.5),      # C, the warmest air between the ground and 700 hPa
    'rh_low':     dict(lo=0, hi=100, q=2),         # %, the lowest three kilometres
    'rh_growth':  dict(lo=0, hi=120, q=2),         # % over ice, -12 to -18 C
    'growth_m':   dict(lo=0, hi=2500, q=50),       # m, how deep that layer is
    'cloud_top':  dict(lo=-60, hi=10, q=1),        # C, where the moist air ends
    'pw':         dict(lo=0, hi=60, q=0.5),        # mm
    'showers':    dict(lo=0, hi=50, q=0.5),        # C, 850 to 500 hPa: 28 or more lets showers build
    'sea_air':    dict(lo=-10, hi=35, q=0.5),      # C, the sea or ground above the air at 850 hPa
    'sea_snow':   dict(lo=0, hi=100, q=2),         # how well the sea can feed showers here
    'front':      dict(lo=0, hi=20, q=0.25),       # C in 100 km
    'warm_adv':   dict(lo=-40, hi=40, q=1),        # C a day at 850 hPa
    'trough':     dict(lo=-250, hi=250, q=4),      # 1e-10 s-2: spin brought in at 500 hPa
    'meeting':    dict(lo=-15, hi=15, q=0.25),     # 1e-5 s-1: winds coming together near the ground
    'spin':       dict(lo=-20, hi=30, q=0.5),      # 1e-5 s-1 at 850 hPa: the turning of a low
    'upslope':    dict(lo=-10, hi=10, q=0.1),      # cm/s: the hills lifting the wind
    'wind':       dict(lo=0, hi=45, q=0.5),        # m/s at 10 m
    'gust':       dict(lo=0, hi=60, q=0.5),        # m/s
    'mslp':       dict(lo=940, hi=1060, q=0.5),    # hPa
    'skin':       dict(lo=-40, hi=45, q=0.5),      # C, the surface itself
    'sun':        dict(lo=0, hi=70, q=0.5),        # degrees above the horizon at midday
    'needs':      dict(lo=0, hi=254, q=1),         # bits: COLD, MOISTURE, LIFT, GROUND
}


def ice_over(T):
    """Saturation over ice (hPa), K."""
    c = np.asarray(T) - 273.15
    return 6.112 * np.exp(22.46 * c / (c + 272.62))


def column(T, RH, ps, t2, d2, h):
    """What the depth of the air holds, from temperature (K) and humidity (%, as GFS writes it) at nova's nine levels (levels first).
    -> maps by name, all at the model's own column above the ground `h` (m)."""
    from nova.europe.ingredients import LEV
    from nova.europe.models import es_gfs
    P = np.asarray(LEV, np.float32).reshape((-1,) + (1,) * (T.ndim - 1))
    e = RH / 100 * es_gfs(T)
    r = 0.622 * e / np.maximum(P - e, 1e-3)
    tv = T * (1 + 0.608 * r)
    lnp = np.log(P)
    lev = {p: k for k, p in enumerate(LEV)}
    # heights of the levels above the sea, from the ground up; levels under the ground get their height as if the air went on
    r2 = 0.622 * ice_mix(d2, ps)
    tv2 = t2 * (1 + 0.608 * r2)
    z = np.empty_like(T)
    dz = np.empty_like(T)
    dz[0] = 0
    dz[1:] = RD_G * 0.5 * (tv[1:] + tv[:-1]) * (lnp[:-1] - lnp[1:])
    above = np.cumsum(dz, 0)                                                 # above 1000 hPa
    ls = np.log(ps)
    k = np.clip((P > ps).sum(0), 1, len(LEV) - 1)                            # the first level above the ground
    take = lambda a, i: np.take_along_axis(a, i[None], 0)[0]                 # noqa: E731
    zk = h + RD_G * 0.5 * (tv2 + take(tv, k)) * np.maximum(ls - np.log(np.asarray(LEV, np.float32))[k], 0)
    z = above - take(above, k) + zk
    up = P < ps - 5                                                          # levels in the free air
    c = T - 273.15
    o = {'t850': c[lev[850]], 't500': c[lev[500]], 'thickness': (above[lev[500]] - above[0]) / 10.0,
         'showers': c[lev[850]] - c[lev[500]]}
    # the highest level at which the air falls below 0 C: 0 where even the ground is colder
    fz = np.where(t2 > 273.15, h, 0.0).astype(np.float32)
    for j in range(len(LEV) - 1):
        lo_t = np.where(up[j], c[j], t2 - 273.15)
        lo_z = np.where(up[j], z[j], h)
        cross = up[j + 1] & (lo_t > 0) & (c[j + 1] <= 0)
        fz = np.where(cross, lo_z + (z[j + 1] - lo_z) * lo_t / np.maximum(lo_t - c[j + 1], 1e-3), fz)
    o['freezing'] = np.maximum(fz, 0)
    low = up & (P >= 700)
    o['warm_aloft'] = np.where(low.any(0), np.where(low, c, -99).max(0), t2 - 273.15)
    ice = 100 * e / ice_over(T)
    n = low.sum(0)
    o['rh_low'] = np.where(n > 0, np.where(low, np.clip(RH, 0, 100), 0).sum(0) / np.maximum(n, 1), 100 * ice_mix(d2, ps) / np.maximum(ice_mix(t2, ps), 1e-6))

    def at_temp(t0, *fields):
        """Each field where the air, going up, last falls to t0 (C)."""
        out = [np.full(t2.shape, np.nan, np.float32) for _ in fields]
        for j in range(len(LEV) - 1):
            cross = up[j + 1] & (np.where(up[j], c[j], t2 - 273.15) > t0) & (c[j + 1] <= t0)
            f = np.clip((np.where(up[j], c[j], t2 - 273.15) - t0) / np.maximum(np.where(up[j], c[j], t2 - 273.15) - c[j + 1], 1e-3), 0, 1)
            for i, a in enumerate(fields):
                out[i] = np.where(cross, a[j] + (a[j + 1] - a[j]) * f, out[i])
        return out
    (r12, z12), (r15,), (r18, z18) = at_temp(-12.0, ice, z), at_temp(-15.0, ice), at_temp(-18.0, ice, z)
    o['rh_growth'] = np.clip(np.nanmean(np.stack([r12, r15, r18]), 0), 0, 120)
    o['growth_m'] = np.clip(np.nan_to_num(z18 - z12), 0, 2500)
    # the top of the air that is moist from low down: where it first falls under 85 % of saturation over ice
    wet = np.where(c < 0, ice, RH) >= 85
    top = np.full(t2.shape, np.nan, np.float32)
    on = np.zeros(t2.shape, bool)
    done = np.zeros(t2.shape, bool)
    for j in range(len(LEV)):
        low_enough = LEV[j] >= 700
        start = up[j] & wet[j] & ~on & ~done & low_enough
        on |= start
        go = on & up[j]
        end = go & ~wet[j]
        top = np.where(go & wet[j], c[j], top)
        done |= end
        on &= ~end
    o['cloud_top'] = top
    pw = np.zeros(t2.shape, np.float32)
    prev_r, prev_p = r2, ps
    for j in range(len(LEV)):
        use = up[j]
        pw += np.where(use, 0.5 * (prev_r + r[j]) * np.maximum(prev_p - P[j], 0) * 100 / 9.80665, 0)
        prev_r, prev_p = np.where(use, r[j], prev_r), np.where(use, P[j], prev_p)
    o['pw'] = pw
    return {k: np.asarray(v, np.float32) for k, v in o.items()}


def ice_mix(td, p):
    """Vapour pressure over the pressure for a dew point (K), over water: times 0.622 the mixing ratio."""
    c = td - 273.15
    e = 6.112 * np.exp(17.67 * c / (c + 243.5))
    return e / np.maximum(p - e, 1e-3)


def air_of(key, run, grid, ground, reader):
    """A model's maps for ten days: nova's own reading of it, which stops at four, taken as far as the model goes."""
    from nova.europe.models import Model

    class Far(Model):
        last = LAST[key](run)

        def at(self, vt):
            h = (vt - self.run).total_seconds() / 3600
            if h < 0 or h > self.last:
                return None
            step = {'icon_eu': 1 if h <= 78 else 3, 'ifs': 3 if h <= 144 else 6, 'mo_global': 1 if h <= 54 else 3, 'gfs': 3, 'aifs': 6}[key]
            lo = math.floor(h / step) * step
            a = self.native(self.run + timedelta(hours=lo), self.run)
            if lo == h:
                return a
            b = self.native(self.run + timedelta(hours=lo + step), self.run)
            if a is None or b is None:
                return None
            f = (h - lo) / step
            return {k: a[k] * (1 - f) + b[k] * f for k in a if k in b}
    return Far(key, run, grid, ground, reader)


# how far ahead (h) a run of each model goes, by the hour it began
LAST = {'icon_eu': lambda r: 120 if r.hour % 6 == 0 else 48, 'ifs': lambda r: 240 if r.hour % 12 == 0 else 90,
        'mo_global': lambda r: 168 if r.hour % 12 == 0 else 66, 'gfs': lambda r: 240, 'aifs': lambda r: 240}


def off_the_sea(sst_less_air, sea, u, v, dx, reach_km=300.0, step_km=20.0):
    """How well the sea feeds showers at every cell: the way its low wind has come over water (back along the wind here, up to 300
    km) and how much warmer that water is than the air at 850 hPa. Nothing below 10 C or 40 km; everything from 17 C and 160 km on.
    Snow showers off the sea are known to need about 13 C (Holroyd 1971; Niziol 1987) and a sea crossing of some 100 km. Rows south
    to north, winds along the map."""
    sp = np.hypot(u, v)
    ux, vy = np.where(sp > 1, u / np.maximum(sp, 1), 0), np.where(sp > 1, v / np.maximum(sp, 1), 0)
    ny, nx = u.shape
    I, J = np.mgrid[0:ny, 0:nx].astype(np.float32)
    far, warm = np.zeros(u.shape, np.float32), np.zeros(u.shape, np.float32)
    st = step_km * 1000 / dx
    wet = np.where(sea, np.nan_to_num(sst_less_air), 0).astype(np.float32)
    s = sea.astype(np.float32)
    for k in range(int(reach_km / step_km)):
        at = [I - vy * st * (k + 0.5), J - ux * st * (k + 0.5)]
        w = ndimage.map_coordinates(s, at, order=1, mode='constant')
        far += w * step_km
        warm += ndimage.map_coordinates(wet, at, order=1, mode='constant') * step_km
    d = warm / np.maximum(far, 1e-3)
    return (100 * np.clip((d - 10) / 7, 0, 1) * np.clip((far - 40) / 120, 0, 1) * np.clip((sp - 3) / 4, 0, 1)).astype(np.float32)


@lru_cache(1)
def needs():
    return json.loads(NEEDS.read_text(encoding='utf-8'))


def cold_share(t2, d2, t850, sea, isles):
    """How much of what falls would be snow (0 to 1), by the run's own rule for ECMWF, without a model's own opinion. C."""
    tw = F.wet_bulb(t2, F.rh_from(t2, d2))
    own = np.clip((1.2 - tw) / 1.4, 0, 1)
    lg = np.log((own + 0.03) / (1.03 - own))
    cs, cr = F.rule('ifs')
    x = (np.ones_like(tw), lg, tw, t850, np.zeros_like(tw), t2 - d2, sea, isles)
    sig = lambda c: 1 / (1 + np.exp(-np.clip(sum(a * b for a, b in zip(c, x)), -30, 30)))          # noqa: E731
    return np.clip(0.5 * (sig(cs) + 1 - sig(cr)), 0, 1).astype(np.float32)


def present(f, q):
    """The ingredients one model has at every cell: (cold, moisture, lift, ground) as 0 or 1. f: `features`; q: `cold_share`."""
    N = needs()
    moist = np.ones(q.shape, bool)
    for k, least in N['moisture'].items():
        moist &= f[k] >= least
    lift = np.zeros(q.shape, bool)
    for k, least in N['lift'].items():
        lift |= f[k] >= least
    return np.stack([q >= 0.5, moist, lift, f['skin'] <= 0.0]).astype(np.float32)


def features(m, dyn, h, sea_mask=None, dx=None):
    """One model's maps (nova.europe.models.standard) and its dynamics by name -> the maps of this module that it can give."""
    from nova.europe.ingredients import WLEV
    o = column(m['T'], m['RH'], m['ps'], m['t2'], m['d2'], h)
    skin = m['skt'] if m.get('skt') is not None else m['t2']
    o['skin'] = np.where(np.isfinite(skin), skin, m['t2']) - 273.15
    o['sea_air'] = o['skin'] - o['t850']
    if sea_mask is not None:
        w = {p: k for k, p in enumerate(WLEV)}
        u = (m['u10'] + m['U'][w[925]] + m['U'][w[850]]) / 3
        v = (m['v10'] + m['V'][w[925]] + m['V'][w[850]]) / 3
        o['sea_snow'] = off_the_sea(o['sea_air'], sea_mask, np.nan_to_num(u), np.nan_to_num(v), dx)
    o.update(front=dyn['front'], warm_adv=dyn['tadv850'], trough=dyn['vadv500'], meeting=dyn['conv10'], spin=dyn['vort850'], upslope=dyn['upslope'])
    o['wind'] = np.hypot(m['u10'], m['v10'])
    o['mslp'] = m['mslp']
    if m.get('gust') is not None:
        o['gust'] = m['gust']
    return o


def taken_apart(m, g):
    """One model's maps at one time, over the ground of grid.air_ground -> (the maps of this module, how far each thing snow needs is there)."""
    from nova.europe import fields as NF
    from nova.europe import storm as S
    f = features(m, dict(zip(NF.DYN, S.meeting(m, g))), g['h'], g['sea'], 10000.0)
    q = cold_share(m['t2'] - 273.15, m['d2'] - 273.15, f['t850'], g['near_sea'], g['isles'])
    return f, present(f, q)


# ── a run ───────────────────────────────────────────────────────────────────────────────────────
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--cycle', required=True)
    ap.add_argument('--out', default=None)
    ap.add_argument('--horizon', type=int, default=HORIZON_H)
    ap.add_argument('--sources', default=None)
    a = ap.parse_args()
    from nova.europe.models import DET, weight
    from nova.grid import Grid
    from nova.sources import READERS
    from .grid import air_ground
    from .output import write_frame, write_status
    from .run import LOG, log, tag_of
    from .usual import UsualAir
    warnings.filterwarnings('ignore', category=RuntimeWarning)
    t0 = time.time()
    cycle = datetime.strptime(a.cycle, '%Y%m%d%H').replace(tzinfo=timezone.utc)
    base = (Path(a.out) if a.out else DATA / 'runs') / 'air'
    out = base / tag_of(cycle)
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True, exist_ok=True)
    grid, g = Grid.get(GRID), air_ground()
    keys = [k for k in DET if not a.sources or k in a.sources.split(',')]
    usual = UsualAir(g['lat'], g['lon'])
    leads = [L for L in LEADS if L <= a.horizon]
    # each model's newest run that is complete, and where it stops short its newest long one
    models, used = {}, {}
    for k in keys:
        rd = READERS[k]()
        runs = []
        for back in range(0, 25, 3 if k == 'icon_eu' else 6):
            run = cycle - timedelta(hours=back)
            far = LAST[k](run)
            try:
                if far > back and rd.available(run, min(far, a.horizon + back) // 6 * 6):
                    runs.append((run, far))
            except Exception as e:                      # noqa: BLE001
                log(f'air: {k} {run:%d %HZ}: {type(e).__name__}: {e}')
            if runs and (runs[-1][1] - back >= a.horizon or len(runs) == 2):
                break
        if runs:
            best = max(runs, key=lambda r: r[1] - (cycle - r[0]).total_seconds() / 3600)
            models[k] = [air_of(k, r, grid, g, rd) for r, _ in runs if r in (runs[0][0], best[0])]
            used[k] = [f'{m.run:%Y-%m-%dT%H}Z' for m in models[k]]
    log(f'{ENGINE} air, cycle {cycle:%d %b %HZ}: ' + ', '.join(f'{k} {" then ".join(v)}' for k, v in used.items()))
    written, problems, faded = {}, {}, {}

    def counts(k, ok):
        """How much a model counts at every cell (0 to 1). ok: where it has data. Its outermost 20 km are left out: slopes taken there are wrong."""
        if k not in faded or faded[k][0] != ok.sum():
            faded[k] = ok.sum(), np.float32(1) if ok.all() else np.clip((ndimage.distance_transform_edt(ok) - 2) * 10 / FADE_KM, 0, 1).astype(np.float32)
        return faded[k][1]

    def one(k, vt):
        for m in models[k]:
            try:
                r = m.at(vt)
            except Exception as e:                      # noqa: BLE001
                problems.setdefault(k, []).append(f'{vt:%d %HZ}: {type(e).__name__}: {str(e)[:120]}')
                r = None
            if r is not None and r.get('mslp') is not None:
                return *taken_apart(r, g), (vt - m.run).total_seconds() / 3600
        return None
    pool = cf.ThreadPoolExecutor(1)
    fetch = lambda L: {k: r for k, r in cf.ThreadPoolExecutor(len(models)).map(lambda k: (k, one(k, cycle + timedelta(hours=L))), models) if r}   # noqa: E731
    fut = pool.submit(fetch, leads[0])
    writers, pending = cf.ThreadPoolExecutor(3), []
    for i, L in enumerate(leads):
        got = fut.result()
        if i + 1 < len(leads):
            fut = pool.submit(fetch, leads[i + 1])
        vt = cycle + timedelta(hours=L)
        if not got:
            log(f'air T+{L}: no models')
            continue
        maps = {}
        share = {k: weight(k, h) * counts(k, np.isfinite(f['t850'])) for k, (f, _, h) in got.items()}
        for v in ENC:
            num, den = 0.0, 0.0
            for k, (f, _, _) in got.items():
                if v in f:
                    w = share[k] * np.isfinite(f[v])
                    num, den = num + w * np.nan_to_num(f[v]), den + w
            if np.any(den):
                maps[v] = np.where(den > 0, num / np.maximum(den, 1e-6), np.nan)
        num = sum(share[k] * np.nan_to_num(b) for k, (_, b, _) in got.items()) / np.maximum(sum(share.values()), 1e-6)
        maps['needs'] = ((num >= 0.5) * np.array([COLD, MOISTURE, LIFT, GROUND], np.float32)[:, None, None]).sum(0)
        maps['t850_anom'] = maps['t850'] - usual.t850(vt)
        doy = vt.timetuple().tm_yday
        maps['sun'] = np.maximum(90 - np.abs(g['lat'] + 23.44 * math.cos(2 * math.pi * (doy + 10) / 365.25)), 0)
        meta = {'model': 'frost_air', 'run': cycle.isoformat(), 'step': L, 'valid': vt.isoformat()}
        for v, x in maps.items():
            if v == 'sun' and i and vt.hour not in (12,):
                continue
            q = ENC[v]['q']
            pending.append(writers.submit(write_frame, out / v / f'{L}.bin', np.round(x[::-1] / q) * q, ENC[v], {**meta, 'var': v}, FRAME['name']))
            written.setdefault(v, []).append(L)
        if i % 8 == 0 or L == leads[-1]:
            log(f"air T+{L}: {', '.join(got)}; 850 hPa {np.nanmin(maps['t850']):.0f} to {np.nanmax(maps['t850']):.0f} C, everything snow needs on {100 * (maps['needs'] == 15).mean():.1f}% of the map")
    for f in pending:
        f.result()
    for v, have in written.items():
        write_status(out / v, cycle.isoformat(), v, have)
    for k, ms in models.items():
        errs = problems.get(k, []) + [e for m in ms for e in m.errors]
        if errs:
            log(f'  {k}: {len(errs)} gaps: ' + '; '.join(errs[:4]))
    if not written:
        raise SystemExit('air: nothing could be made')
    leads = written['t850']
    (out / 'manifest.json').write_text(json.dumps({
        'engine': ENGINE, 'model': 'frost_air', 'region': 'air', 'grid': FRAME, 'run': cycle.isoformat(), 'created': datetime.now(timezone.utc).isoformat(),
        'leads': leads, 'valid': [(cycle + timedelta(hours=L)).isoformat() for L in leads], 'fields': written, 'sources': used,
        'needs': {k: needs()[k] for k in ('moisture', 'lift')}, 'seconds': round(time.time() - t0)}, indent=1), encoding='utf-8')
    log(f'air: {len(leads)} times, {time.time() - t0:.0f} s -> {out}')
    (out / 'log.txt').write_text('\n'.join(LOG), encoding='utf-8')
    if os.name == 'nt':
        return
    os._exit(0)                                         # readers' threads and processes need not be waited for


if __name__ == '__main__':
    main()
