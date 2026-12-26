"""The weather models over Europe, each brought to the one map and made to mean the same.

    m = Model('ifs', run, grid, ground); m.at(valid)         one model's maps at a time
    members(key, reader, run, valid, grid)                   an ensemble's rain, a map a member

Deterministic models carry the air (temperature, humidity and wind with height) and the ground; the ensembles carry only how
sure the rain is. What each model calls a field differs, so `standard` settles it: humidity in per cent as GFS writes it
(over water, over ice below -20 C, between the two in between), because the storm index learned from GFS; wind along the map;
rain as mm/h over the three hours before.
"""
from __future__ import annotations

import concurrent.futures as cf
import math
from datetime import timedelta

import numpy as np
from scipy import ndimage

from ..config import MODELS
from ..grid import earth_to_grid_wind
from ..io_aws import log
from ..sources import READERS
from . import areas as AR
from . import ingredients as I

DET = ('icon_eu', 'ifs', 'mo_global', 'gfs', 'aifs')
ENS = ('ifs_ens', 'icon_eps', 'gefs', 'aifs_ens')
# how much each counts, by days ahead (0-1, 1-2, 2-3, 3+): a judgement from their published scores, not fitted
WEIGHT = {'icon_eu': (28, 26, 22, 18), 'ifs': (26, 28, 30, 32), 'mo_global': (22, 21, 20, 20), 'gfs': (15, 15, 15, 16), 'aifs': (9, 10, 13, 14)}
ENS_WEIGHT = {'ifs_ens': (40, 40, 42, 44), 'icon_eps': (30, 28, 24, 20), 'gefs': (15, 16, 17, 18), 'aifs_ens': (15, 16, 17, 18)}
RAIN_H = 3
SFC = ('t2', 'd2', 'skt', 'u10', 'v10', 'ps', 'mslp', 'rain')


def weight(key, lead_h):
    w = (WEIGHT if key in WEIGHT else ENS_WEIGHT)[key]
    return float(np.interp(lead_h, (12, 36, 60, 84), w))


def native_step(key, h):
    """Hours between a model's own times at `h` hours ahead."""
    return {'icon_eu': 1 if h <= 78 else 3, 'gfs': 1 if h <= 120 else 3, 'mo_global': 1 if h <= 54 else 3, 'ifs': 3, 'aifs': 6,
            'ifs_ens': 3, 'icon_eps': 3, 'gefs': 3, 'aifs_ens': 6}[key]


def reach(key, run):
    """How many hours ahead this run of a model goes."""
    if key == 'icon_eu':
        return 120 if run.hour % 6 == 0 else 48
    if key in ('ifs', 'ifs_ens'):
        return 144
    if key == 'mo_global':
        return 168 if run.hour % 12 == 0 else 66
    return MODELS[key]['max_lead_h']


# ── one meaning for every field ─────────────────────────────────────────────

def es_water(T):
    c = np.asarray(T) - 273.15
    return 6.112 * np.exp(17.67 * c / (c + 243.5))


def es_gfs(T):
    """Saturation over water above 0 C, over ice below -20 C, and between the two in between: the humidity GFS writes is
    relative to this, at every level."""
    c = np.asarray(T) - 273.15
    ice = 6.112 * np.exp(22.46 * c / (c + 272.62))
    w = np.clip((c + 20.0) / 20.0, 0, 1)
    return w * es_water(T) + (1 - w) * ice


def lean_icon(reader, run, vt, grid):
    """ICON-EU with only the levels wanted here (44 files a time instead of 118)."""
    step = int((vt - run).total_seconds() // 3600)
    if step < 0 or step > reader.last(run) or (step > 78 and step % 3):
        return None
    sfc = {'T_2M': 't2', 'TD_2M': 'td2', 'PMSL': 'mslp', 'PS': 'sp', 'U_10M': 'u10', 'V_10M': 'v10', 'VMAX_10M': 'gust', 'T_G': 'skt',
           'LPI_CON_MAX': 'lpi', 'HTOP_CON': 'htop_con', 'CLCT': 'tcc', 'TQC': 'tqc', 'TQI': 'tqi', 'TQR': 'tqr', 'TQS': 'tqs'}
    jobs = [(v, None) for v in sfc] + [(v, p) for v in ('T', 'RELHUM') for p in I.LEV] + [(v, p) for v in ('U', 'V') for p in I.WLEV]

    def one(j):
        try:
            return j, reader.read(run, step, j[0], grid, j[1])
        except Exception:               # noqa: BLE001  (not there at this step)
            return j, None

    def total(h):
        return 0.0 if h <= 0 else reader.read(run, h, 'TOT_PREC', grid)[0]
    first = one(jobs[0])
    if first[1] is None:
        return None
    with cf.ThreadPoolExecutor(12) as ex:
        rain = ex.submit(lambda: (total(step) - total(step - RAIN_H)) / RAIN_H if step >= RAIN_H else None)
        got = dict([first] + list(ex.map(one, jobs[1:])))
    out = {'sfc': {sfc[v]: got[(v, None)][0] for v in sfc if got[(v, None)] is not None}, 'valid': first[1][1]}
    try:
        r = rain.result()
        if r is not None:
            out['sfc']['precip'] = np.maximum(r, 0)
    except Exception as e:              # noqa: BLE001
        log(f'icon_eu rain T+{step}: {e}')
    if 'htop_con' in out['sfc']:
        a = out['sfc']['htop_con']
        out['sfc']['htop_con'] = np.where(a < -400, 0.0, a).astype(np.float32)              # no convection
    if any(got[(v, p)] is None for v, p in jobs[len(sfc):]):
        return None
    st = lambda v, L: np.stack([got[(v, p)][0] for p in L])                                 # noqa: E731
    out['lean'] = {'t': st('T', I.LEV), 'rh': st('RELHUM', I.LEV), 'u': st('U', I.WLEV), 'v': st('V', I.WLEV), 'over': 'water'}
    return out


def lean_global(reader, run, vt, grid):
    """The Met Office Global model: only this map's part of its files, and only the levels wanted here."""
    from ..h5window import read_windows
    from ..grid import regular_sampler
    from ..sources import _uv, bearing, mo_vapour
    lon, lat = (a[AR.reach(grid, AR.AIR_KM)] for a in grid.lonlat)                       # the corners of the map reach round half the world, and stay empty
    box = dict(lat_lim=(float(lat.min()) - .3, float(lat.max()) + .3), lon_lim=(float(lon.min()) - .3, float(lon.max()) + .3))
    names = {'t': 'temperature', 'rh': 'relative_humidity', 'ws': 'wind_speed', 'wd': 'wind_direction'}
    f = {}
    try:
        t2, _, valid = reader.field(run, vt, 'temperature_at_screen_level', grid)
    except Exception:                   # noqa: BLE001  (the run does not reach this time)
        return None
    f['t2'] = t2
    want = {k: v for k, v in reader.sfc_names.items() if k in ('td2', 'mslp', 'gust', 'u10s', 'u10d')}
    with cf.ThreadPoolExecutor(6) as ex:
        a = {k: ex.submit(lambda n=n: reader.field(run, vt, n, grid)[0]) for k, n in want.items()}
        rain = ex.submit(reader.accum_rate, run, vt, grid, RAIN_H)
        got = read_windows({k: reader.key_for(run, vt, f'{n}_on_pressure_levels') for k, n in names.items()},
                           each={k: dict(box, keep=I.LEV if k in ('t', 'rh') else I.WLEV) for k in names})
        for k, r in a.items():
            f[k] = r.result()
        if rain.result() is not None:
            f['precip'] = np.maximum(rain.result(), 0)
    f['u10'], f['v10'] = _uv(f.pop('u10s'), f.pop('u10d'))
    S = regular_sampler(grid, got['t'][1], got['t'][2])
    v = {k: bearing(S, r[0]) if k == 'wd' else S(r[0]) for k, r in got.items()}
    u, w = _uv(v['ws'], v['wd'])
    return {'sfc': f, 'valid': valid, 'lean': {'t': v['t'], 'e': mo_vapour(v['rh'], v['t']), 'u': u, 'v': w}}


def standard(key, f, grid, ground):
    """A reader's frame -> {'T','RH' (9 levels), 'U','V' (5 levels), t2 d2 skt u10 v10 (K, m/s), ps mslp (hPa), rain (mm/h)} and
    whatever else the model has (gust, lpi, htop_con, the water in its clouds)."""
    s, L = f['sfc'], f.get('lean')
    if L is None:
        pl = f.get('pl')
        if pl is None:
            return None
        lev = [int(round(p)) for p in np.asarray(pl['levels'], float)]
        if any(p not in lev for p in I.LEV):
            return None
        at = lambda k, P: np.stack([pl[k][lev.index(p)] for p in P])                        # noqa: E731
        L = {'t': at('t', I.LEV), 'u': at('u', I.WLEV), 'v': at('v', I.WLEV)}
        if 'q' in pl:
            q, p = np.clip(at('q', I.LEV), 0, None), np.asarray(I.LEV, np.float32)[:, None, None]
            L['e'] = q * p / (0.622 + 0.378 * q)
        else:
            L['rh'], L['over'] = at('rh', I.LEV), 'gfs'
    if any(k not in s for k in ('t2', 'td2', 'u10', 'v10')):
        return None
    if 'e' not in L:
        L['e'] = L['rh'] / 100 * (es_gfs if L['over'] == 'gfs' else es_water)(L['t'])
    o = {'T': L['t'], 'RH': np.clip(100 * L['e'] / es_gfs(L['t']), 0.5, 100)}
    g = grid.grid_convergence
    o['U'], o['V'] = earth_to_grid_wind(L['u'], L['v'], g)
    o['u10'], o['v10'] = earth_to_grid_wind(s['u10'], s['v10'], g)
    o['t2'], o['d2'] = s['t2'], np.minimum(s['td2'], s['t2'])
    o['mslp'] = s['mslp'] / 100 if 'mslp' in s else None
    if 'sp' in s:
        o['ps'] = s['sp'] / 100
    else:                                                 # from sea level up to the ground of this map
        o['ps'] = o['mslp'] * np.power(1 - 0.0065 * ground['h'] / (s['t2'] + 0.0065 * ground['h']), 5.2559)
    o['skt'] = s.get('skt')
    o['rain'] = s.get('precip')
    for k in ('gust', 'lpi', 'htop_con', 'tcc'):
        if k in s:
            o[k] = s[k]
    pl = f.get('pl')
    if key == 'gfs' and pl is not None and 'qc' in pl:
        from .. import microphysics as mp
        q = pl.get('q')
        if q is None:
            p = np.asarray(pl['levels'], np.float32)[:, None, None]
            e = pl['rh'] / 100 * es_gfs(pl['t'])
            q = 0.622 * e / np.maximum(p - 0.378 * e, 1e-3)
        o.update({k: v for k, v in mp.compute(dict(pl, q=q), pl['levels'], ground['land'], {}).items() if k in MICRO})
    return {k: np.asarray(v, np.float32) for k, v in o.items() if v is not None}


MICRO = ('qc_path', 'qi_path', 'qr_path', 'qg_path', 'slw_max_gm3', 'droplet_re_um', 'ice_re_um', 'charging_index')


class Model:
    """One deterministic model over Europe. `at` gives its maps at any time it reaches, straight between its own times: from `near`, a
    newer run that ends sooner, for as far as that goes, and from `run` beyond."""

    def __init__(self, key, run, grid, ground, reader=None, near=None):
        self.key, self.run, self.near, self.grid, self.ground = key, run, near, grid, ground
        self.reader = reader or READERS[key]()
        self.kept, self.errors = {}, []

    def run_for(self, vt):
        return self.near if self.near and (vt - self.near).total_seconds() / 3600 <= reach(self.key, self.near) else self.run

    def native(self, vt, run):
        if (vt, run) not in self.kept:
            while len(self.kept) > 3:
                self.kept.pop(min(self.kept))
            h = (vt - run).total_seconds() / 3600
            try:
                f = (lean_icon(self.reader, run, vt, self.grid) if self.key == 'icon_eu' else
                     lean_global(self.reader, run, vt, self.grid) if self.key == 'mo_global' else
                     self.reader.frame(run, vt, self.grid, 6 if self.key == 'aifs' else RAIN_H))
                m = standard(self.key, f, self.grid, self.ground) if f else None
                if m is None:
                    self.errors.append(f'T+{h:g}: no data')
                else:
                    m = {k: np.where(AR.reach(self.grid, AR.AIR_KM), a, np.nan).astype(np.float32) for k, a in m.items()}
            except Exception as e:      # noqa: BLE001
                log(f'europe: {self.key} T+{h:g} failed: {type(e).__name__}: {e}')
                self.errors.append(f'T+{h:g}: {type(e).__name__}: {str(e)[:100]}')
                m = None
            self.kept[(vt, run)] = m
        return self.kept[(vt, run)]

    def at(self, vt):
        run = self.run_for(vt)
        h = (vt - run).total_seconds() / 3600
        if h < 0 or h > reach(self.key, run):
            return None
        step = native_step(self.key, h)
        lo = run + timedelta(hours=math.floor(h / step) * step)
        if lo == vt:
            return self.native(vt, run)
        a, b = self.native(lo, run), self.native(lo + timedelta(hours=step), run)
        if a is None or b is None:
            return None
        f = (vt - lo).total_seconds() / 3600 / step
        return {k: a[k] * (1 - f) + b[k] * f for k in a if k in b}


def members(key, reader, run, vt, grid):
    """An ensemble's rain (mm/h, members first) over the hours before `vt`, straight between its own times. None beyond its reach."""
    h = (vt - run).total_seconds() / 3600
    step = native_step(key, h)
    if h <= 0 or h > reach(key, run):
        return None

    def at(hh):
        f = reader.frame(run, run + timedelta(hours=hh), grid, 6 if key == 'aifs_ens' else RAIN_H) if hh > 0 else None
        return f['members']['precip'] if f and 'members' in f and 'precip' in f['members'] else None
    lo = math.floor(h / step) * step
    a = at(lo) if lo == h else None
    if lo == h:
        return a
    a, b = at(lo), at(lo + step)
    if b is None:
        return None
    return b if a is None or a.shape != b.shape else a * (1 - (h - lo) / step) + b * ((h - lo) / step)


def smooth(a, cells):
    """A running mean that leaves gaps out of the reckoning, for maps (..., y, x)."""
    a = np.asarray(a, np.float32)
    ok = np.isfinite(a)
    size = (1,) * (a.ndim - 2) + (cells, cells)
    n = ndimage.uniform_filter(ok.astype(np.float32), size, mode='nearest')
    s = ndimage.uniform_filter(np.where(ok, a, 0), size, mode='nearest')
    with np.errstate(invalid='ignore', divide='ignore'):
        return np.where(ok & (n > 0.2), s / n, np.nan).astype(np.float32)
