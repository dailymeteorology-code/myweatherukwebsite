"""TCM NOVA hour by hour (24 December 2026): a new forecast every full hour, for every half hour of its first twelve and every hour after.

    python -m nova.hourly uk [--init ISO]              the UK and Ireland, from the newest Main Run   -> product `mainh`
    python -m nova.hourly europe [--init ISO]          Europe, from its newest run                    -> product `europeh`

The Main Run and Europe's take every model apart level by level and need some forty machines between them; they are made four times a day,
in steps of three hours. What changes from one hour to the next is much less than that, and most of what it brings can be had at once. So
every hour this takes the newest of those runs and:

  1  for the UK, works its equation out again at each of the run's times with the lightning of the newest UKV runs (a new one comes out
     every hour, `newest_ukv`), and leaves the air of the models as the run found it;
  2  carries the chance through the hours between those times, on the scale of its odds;
  3  turns the chance of three hours into that of one: lightning within 40 km of a place within half an hour either side of the time;
  4  for the next hours, counts the lightning of the last three, of both networks, carried on with the wind (seen.py says how);
  5  what a storm could bring there is its share of the storms (dangers.py), between the same two times, and the heavy rain that run's own;
  6  and puts the whole days together again from these hours.

Everything else, from the CAPE to the rain, stays with the run it came from: the manifest names it (`base`), and the site reads those
maps from there, between its times.

WHAT THE ARCHIVE SAID (93 Main Runs, 19 October to 21 December 2026, both networks, each week judged by numbers fitted without it;
fit3/hourly.py). The chance of one hour comes from that of three by one line on the scale of the odds, and it holds at every range to four
days: 1, 3, 7, 11 and 25 % came true about as often as said. The UKV's own hour-by-hour timing adds nothing to its three-hour picture, at
any range: where it has lightning about, whether it has more or less of it in that very hour made no difference to how often it came. What
sharpens the first hours is the lightning just seen. docs/HOUR_BY_HOUR.md has the numbers.

The levels of the risk map keep the meaning they have on the three-hour maps: they are read from the three-hour chance that goes with the
hour's (`three_hours`; the manifest carries its numbers as `chance.three`). An hour's chance is a smaller number for the same threat.
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import json
import os
import shutil
import tarfile
import time
import warnings
import zlib
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np

from . import chance as CH
from . import dangers as DG
from . import nova3 as N3
from . import seen as SE
from . import store
from . import ukv_flash as UF
from .europe import areas as AR
from .grid import Grid
from .io_aws import BUCKETS, exists, log
from .nightly import force as NF

LONDON = ZoneInfo('Europe/London')
BASE = {'mainh': 'main', 'europeh': 'europe'}
REGION = {'uk': 'mainh', 'europe': 'europeh'}
NAME = {'mainh': 'TCM NOVA', 'europeh': 'TCM NOVA Europe'}
KEEP = 14
FINE_MIN = 720                                            # every half hour up to here, then every hour
OLDEST = timedelta(hours=18)                              # a run older than this is no base any more
GAP = timedelta(hours=7)                                  # two of its times further apart than this are not joined
MINUTES = 30                                              # a time's chance: lightning within 40 km in the half hour before or after it
LN2 = float(np.log(2))
SHORT_H = 12                                              # how far the UKV's runs between its three-hourly ones reach
SHARES = DG.SHARES
COEF = SE.COEF + ('any', 'low_any')                      # the numbers of the lightning just seen
FIELDS = ('p_thunder', 'p_lightning') + SHARES + ('p_hail_any', 'p_severe', 'p_heavy_rain', 'flash_density')
AIR = ('mu_cape', 'ml_cape', 'dcape', 'shear_0_1km', 'shear_0_6km', 'srh_0_1km', 'srh_0_3km', 'lapse_700_500', 'cape_cold', 'precip', 'pw', 'el_temp', 'rh_mid', 't500')
WANT = {'mainh': AIR + ('freezing_level', 'ml_lcl_z', 'u10', 'v10', 'steer_u', 'steer_v', 'p_lowcape', 'p_thunder_uncal', 'p_hail_any', 'p_heavy_rain', 'mslp'),
        'europeh': AIR + ('freezing_height', 'cloud_base_height', 'wmaxshear', 'cape_0_3km', 'storm_gust', 'steer_u', 'steer_v', 'p_thunder', 'p_model', 'p_training', 'p_heavy_rain')}
MEANS = ('The chance of lightning within 40 km (25 miles) of a place in the half hour before or after the time of the map; on a whole-day map, at any time of '
         'that day. "Lightning": within 10 km. Only what is still to come when the run begins counts. Heavy rain is for the three hours round the time.')


def engine():
    from route_ci import HOURLY_ENGINE
    return HOURLY_ENGINE


def hour_spec():
    """The fitted numbers of one hour (nova3_combine.json, `hour`)."""
    return (N3.shipped_spec() or {})['hour']


# ── the times ────────────────────────────────────────────────────────────────

def steps(minutes):
    """The times of a run that reaches so many minutes ahead: every half hour of the first twelve hours, then every hour."""
    m = int(minutes)
    return [x for x in range(0, FINE_MIN, 30) if x <= m] + list(range(FINE_MIN, m + 1, 60))


def reaches(leads):
    """What each time stands for in a day, in minutes before and after it: half the way to the times on either side."""
    d = [b - a for a, b in zip(leads, leads[1:])] or [60]
    return [((d[i - 1] if i else 0) / 2, (d[i] if i < len(d) else d[-1]) / 2) for i in range(len(leads))]


# ── the chance ───────────────────────────────────────────────────────────────

def _bend(z, k):
    return np.where(z > k['from'], k['from'] + k['slope'] * (z - k['from']), z)


def _unbend(z, k):
    return np.where(z > k['from'], k['from'] + (z - k['from']) / k['slope'], z)


def line(x, first=False, spec=None):
    """The logit of an hour's chance from that of the three hours round it, before `_bend`. first: the run's own time, of whose hour only
    half is still to come."""
    k = spec or hour_spec()
    return k['a'] + k['b'] * x - (LN2 if first else 0)


def one_hour(x, first=False, spec=None):
    """And as it goes on the map: the line is too sure of itself on the stormiest days, so above `from` it climbs at `slope` only."""
    return _bend(line(x, first, spec), spec or hour_spec())


def three_hours(z, first=False, spec=None):
    """And back: the three hours' chance (its logit) that goes with an hour's."""
    k = spec or hour_spec()
    return (_unbend(z, k) + (LN2 if first else 0) - k['a']) / k['b']


def within_10km(z, spec=None):
    """The chance within 10 km in the same hour."""
    t = (spec or hour_spec())['within_10km']
    p = N3.expit(z)
    return np.minimum(N3.expit(t['a'] + t['b'] * z), p)


def numbers(ahead_h, late_h=0.0, spec=None):
    """The numbers of the lightning just seen for a time so far ahead, between those of the times they were fitted at; None once it says
    nothing any more. late_h: how long after the run's start the last of it was seen."""
    t = (spec or hour_spec())['seen']
    h, at = t['ahead_h'], max(ahead_h - late_h, 0)
    if at >= h[-1]:
        return None
    k = {n: float(np.interp(at, h, t[n])) for n in COEF}
    k['carry_h'] = (max(ahead_h - 0.5, 0) + ahead_h + 0.5) / 2                               # the middle of what is still to come of the hour
    return k


def with_strikes(x, first, M, k, whole=True, spec=None):
    """An hour's logit once the lightning just seen counts. x: the three hours' logit; M: seen.signs on the map; k: `numbers`."""
    spec = spec or hour_spec()
    z = SE.logit_of(line(x, first, spec), M, k, spec['seen'], expected=x)
    return z if whole else np.maximum(z, one_hour(x, first, spec))                       # what a silent network did not hear is no sign of quiet


# ── the run it is made from ──────────────────────────────────────────────────

class Base:
    """A published run in the folder `d`."""

    def __init__(s, d: Path):
        s.dir, s.man = d, json.loads((d / 'manifest.json').read_text())
        g = s.man['grid']
        s.grid = Grid(g['name'], g['crs'], g['x0'], g['y0'], g['dx_m'], g['nx'], g['ny'])
        s.id, s.init = s.man['run_id'], datetime.fromisoformat(s.man['init_utc'])
        s.at = sorted((datetime.fromisoformat(f['valid']), f['lead_min']) for f in s.man['frames'])

    def read(s, lead_min, name):
        p = s.dir / 'frames' / str(lead_min) / f'{name}.bin'
        if not p.exists():
            return None
        return np.frombuffer(zlib.decompress(p.read_bytes()), np.float16).reshape(s.grid.shape).astype(np.float32)

    def fields(s, lead_min, names):
        return {n: a for n in names if (a := s.read(lead_min, n)) is not None}

    def times_from(s, t0):
        """Its times from the last one at or before t0 on: [(valid, lead_min)]."""
        i = max((k for k, (v, _) in enumerate(s.at) if v <= t0), default=None)
        return [] if i is None else s.at[i:]


def _start(rid):
    try:
        return datetime.strptime(rid.split('-')[1], '%Y%m%dT%H%MZ').replace(tzinfo=timezone.utc)
    except (IndexError, ValueError):
        return None


def find_base(product, init, rid=None):
    """The newest run at or before `init` this can be made from, on this disk or in the release, with the maps it needs."""
    base = BASE[product]
    here = {p.name: p for p in (store.DATA / base).glob(f'{base}-*Z') if (p / 'manifest.json').exists()}
    there = {}
    if not rid or rid not in here:
        try:
            from .cloud import assets
            there = {a['name'][:-7]: None for a in assets(f'nova-{base}') if a['name'].endswith('Z.tar.gz')}
        except Exception as e:                # noqa: BLE001  (no GitHub here)
            log(f'hour by hour: the list of runs could not be had: {type(e).__name__}')
    runs = {**there, **here}
    for r in sorted(runs, reverse=True):
        t = _start(r)
        if t is None or t > init or init - t > OLDEST or (rid and r != rid):
            continue
        d = runs[r] or _get(base, r, WANT[product])
        if d is None:
            continue
        b = Base(d)
        lack = [n for n in WANT[product] if n not in b.man['fields'] and n not in ('p_model', 'p_hail_any')]
        if lack or (b.man.get('chance') or {}).get('km') != CH.KM:
            log(f'hour by hour: {r} has no {", ".join(lack) or "chance of this meaning"}: not used')
            continue
        return b
    return None


def _get(product, rid, names=None):
    """A run in the release -> its folder. names: only these of its maps, and none of its days."""
    from .cloud import download
    to, want = store.DATA / '_base', names and {f'{n}.bin' for n in names} | {'manifest.json'}
    if not download(f'nova-{product}', f'{rid}.tar.gz', to):
        return None
    f = to / f'{rid}.tar.gz'
    with tarfile.open(f) as t:
        t.extractall(to, members=(m for m in t if m.isfile() and (not want or (Path(m.name).name in want and '/days/' not in m.name))), filter='data')
    f.unlink()
    return to / rid


def out_already(product, init, base):
    """Whether the run of this hour is in the release, made by this engine from the same run. It is fetched then: Europe's gets inside it what the
    site shows of the UK, not a second one with a few more minutes of lightning."""
    from .cloud import download
    rid, to = store.run_id(product, init), store.DATA / '_base'
    if base is None or not download(f'nova-{product}', 'latest.json', to):
        return False
    note = json.loads((to / 'latest.json').read_text())
    if (note.get('run_id'), note.get('engine'), note.get('base')) != (rid, engine(), base.id) or (note.get('published') or '~') < (base.man.get('published_utc') or ''):
        return False                                      # the last: that run was made again since, by a newer engine
    d = _get(product, rid)
    if d is None:
        return False
    (store.DATA / product).mkdir(parents=True, exist_ok=True)
    os.replace(d, store.DATA / product / rid)
    return True


# ── the UKV's newest lightning ───────────────────────────────────────────────

def newest_ukv(init, there=None):
    """The UKV runs that are out: the five newest of the three-hourly ones, which reach 54 hours, and the hourly ones since the newest but
    two of them, which reach 12. Newest first."""
    there = there or (lambda c: exists(f'{BUCKETS["mo"]}/uk-deterministic-2km/{c:%Y%m%dT%H%MZ}/{c + timedelta(hours=SHORT_H):%Y%m%dT%H%MZ}'
                                       f'-PT{SHORT_H:04d}H00M-{UF.NAME["flash"]}.nc'))
    t = init.replace(minute=0, second=0, microsecond=0)
    back = [t - timedelta(hours=k) for k in range(2, 26)]
    with cf.ThreadPoolExecutor(8) as ex:
        out = [c for c, ok in zip(back[:9], ex.map(there, back[:9])) if ok]              # older ones have been there for long
    out += back[9:]
    long = [c for c in out if c.hour % UF.RUN_STEP_H == 0][:UF.RUNS]
    n = hour_spec().get('ukv_hourly', 0)
    short = [c for c in out if c.hour % UF.RUN_STEP_H][:n]
    return sorted({*long, *(c for c in short if c >= long[-1])}, reverse=True) if long else []


class Fresh(UF.Lagged):
    """The lightning of those runs, read as the Main Run reads that of its five."""

    def __init__(s, init, runs=None):
        super().__init__(init)
        s.runs = runs if runs is not None else newest_ukv(init)

    def hour(s, kind, run, lead):
        return None if run.hour % UF.RUN_STEP_H and lead > SHORT_H else super().hour(kind, run, lead)


# ── one of the run's times ───────────────────────────────────────────────────

def _finite(a, fill=0.0):
    return np.nan_to_num(np.asarray(a, np.float32), nan=fill)


def uk_time(base, valid, lead_min, init, fresh, reach):
    """What the hours round one of the Main Run's times are made of: the logit of its three hours' chance, worked out again with the newest
    UKV lightning, and the share of storms that bring each danger there."""
    from .europe.index import strikes_of_uk
    spec, g, f = N3.combine_spec(), base.grid, base.fields(lead_min, WANT['mainh'])
    lead, ahead = lead_min / 60, max((valid - init).total_seconds() / 3600, 0)
    flash, _, n = N3.flash_fields(lambda kind: fresh.at(kind, valid), spec, g)
    S = N3.signals(spec, lead_h=lead, low=N3.logit(f['p_lowcape'], 1e-6), v5=f['p_thunder_uncal'], cape=f['mu_cape'], flash=flash, t500=f['t500'])
    x = N3.equation(S, spec['main'])
    for name, c in spec['main']['coef'].items():                                         # the UKV's runs are newer than the rest: their terms count from now
        q = name.split('*')
        if 'lead' in q and any(k.startswith('flash') for k in q):
            x = x + c * np.prod([S[k] for k in q if k != 'lead'], 0) * (ahead - lead) / 48
    x = np.where(reach, N3.settle(x, spec['main'].get('top')), -30.0).astype(np.float32)
    out = {'x': x, 'u': f['steer_u'], 'v': f['steer_v'], 'n': n, 'shares': {k: a.astype(np.float32) for k, a in DG.of_uk(f).items() if k in SHARES}}
    d = strikes_of_uk(f)
    out['dens'] = _finite(d if d is not None else 0)
    hail = N3.any_hail(lambda kind: fresh.at(kind, valid), valid, g)
    hail = f.get('p_hail_any') if hail is None else hail
    out['hail'] = None if hail is None else _finite(hail)
    out['rain'] = _finite(f['p_heavy_rain'])
    return out


def europe_time(base, valid, lead_min, init):
    """The same from one of Europe's: its own chance before the strikes had their say."""
    from .europe import index as IX
    f = base.fields(lead_min, WANT['europeh'])
    p = f['p_model'] if 'p_model' in f else f['p_thunder']
    out = {'x': np.where(np.isfinite(p), N3.logit(_finite(p), 2.5e-4), np.nan).astype(np.float32), 'n': 0,
           'shares': {k: a.astype(np.float32) for k, a in DG.of_europe(f).items() if k in SHARES}}
    u, v = f.get('steer_u'), f.get('steer_v')
    out['u'], out['v'], out['rain'] = u, v, _finite(f['p_heavy_rain'])
    E = {a: f[b] for a, b in IX.UK.items() if b in f}
    out['dens'] = _finite(IX.strikes(dict(E, wmaxshear=f['wmaxshear'])))
    out['hail_share'] = _finite(DG.any_hail({'t500': f['t500'], 'fzl': f['freezing_height']}, IX.spec().get('hazards')))
    q = _finite(f['p_thunder'])                                                          # slow storms one after another: their share, where there are any to speak of
    out['shares']['p_training'] = np.where(q >= 0.01, np.clip(_finite(f['p_training']) / np.maximum(q, 0.01), 0, 1), 0).astype(np.float32)
    return out


def just_seen(init, region):
    """The lightning of the three hours before the run, and of the minutes since: seen.before, with `late_h`, how far after the start that is."""
    late = float(np.clip((datetime.now(timezone.utc) - init).total_seconds() // 60 - 1, 0, 55))          # the last minute may still be coming in
    st = SE.before(init, region, extra_min=late)
    return st and dict(st, late_h=late / 60)


# ── a time of our own ────────────────────────────────────────────────────────

def between(a, b, g):
    """A map g of the way from a to b."""
    return a if b is None or g <= 0 else b if a is None or g >= 1 else a + (b - a) * np.float32(g)


def compose(A, B, g, minutes, init, grid, st, near3):
    """The maps of a time `minutes` ahead that lies g of the way between two of the base run's (`uk_time` or `europe_time`). st: the strikes
    of the last three hours (seen.before) or None; near3: a three-hour chance within 40 km -> that within 10. -> (fields, note)."""
    first, spec = minutes == 0, hour_spec()
    x = between(A['x'], B['x'], g)
    off = ~np.isfinite(x)
    x = np.where(off, -30, x)
    z = one_hour(x, first, spec)
    k, note = numbers(minutes / 60, st.get('late_h', 0), spec) if st is not None else None, {}
    u, v = between(A['u'], B['u'], g), between(A['v'], B['v'], g)
    if k and u is not None:
        M = SE.maps(st['strikes'], init, minutes / 60, grid, u, v, spec['seen'], by=k)
        z = np.where(x > -29, with_strikes(x, first, M, k, st['whole'], spec), z)
        note['strikes_seen'] = {'strikes': len(st['strikes']), 'every_network_heard': st['whole'], 'to': (init + timedelta(hours=st.get('late_h', 0))).isoformat()}
    p = N3.expit(z).astype(np.float32)
    p3 = N3.expit(three_hours(z, first, spec)).astype(np.float32)
    o = {'p_thunder': p, 'p_lightning': within_10km(z, spec).astype(np.float32)}
    o.update({n: p * between(A['shares'][n], B['shares'][n], g) for n in A['shares']})
    if A.get('hail_share') is not None:
        o['p_hail_any'] = p * between(A['hail_share'], B['hail_share'], g)
    elif A.get('hail') is not None and B.get('hail') is not None:                        # the UKV's own hail, for three hours: an hour's share of it, as for lightning within 10 km
        o['p_hail_any'] = spec['any_hail_share'] * between(A['hail'], B['hail'], g) * (0.5 if first else 1)
    o['p_severe'] = DG.severe(o)
    o['p_heavy_rain'] = between(A['rain'], B['rain'], g)                                 # ten millimetres in three hours: no hour's share of that means anything
    o['flash_density'] = CH.within_25km(p3, near3(p3)) * between(A['dens'], B['dens'], g) / 3          # strikes for each km2 and hour, however long the time looked at
    o = {n: np.where(off, np.nan, a).astype(np.float32) for n, a in o.items()}
    return o, note


def highest_three(o, first, grid, spec=None):
    """The highest of the three-hour chances that go with a time's maps, of lightning and of a severe storm, by which the site names the risk
    of the time: `three` of the whole map, `three_in` of each area Europe's is looked at by. Of the maps as they go out, the UK's laid in."""
    p = o['p_thunder']
    on = p > 0                                                                           # (not where there is none: NaN)
    q = np.clip(np.where(on, p, 0.5), 1e-6, 1 - 1e-6)
    p3 = np.where(on, N3.expit(three_hours(np.log(q / (1 - q)), first, spec)), 0)
    worst = np.where(on, o['p_severe'] * p3 / q, 0).clip(0, 1)
    top = lambda m: {'p_thunder': round(float(p3[m].max(initial=0)), 4), 'p_severe': round(float(worst[m].max(initial=0)), 4)}      # noqa: E731
    where = AR.masks(grid.name)
    return {'three': top(on), **({'three_in': {k: top(on & m) for k, m in where.items()}} if where else {})}


def as_three(f, first, near3, spec=None):
    """A time's maps as the three-hour maps would have them, for the day's (chance.whole_day)."""
    p = f['p_thunder']
    z = np.log(np.clip(p, 1e-6, 1 - 1e-6) / (1 - np.clip(p, 1e-6, 1 - 1e-6)))
    p3 = np.where(np.isfinite(p), np.where(p > 0, N3.expit(three_hours(z, first, spec)), 0), np.nan).astype(np.float32)
    more = p3 / np.maximum(p, 1e-6)
    o = {n: a * more for n, a in f.items() if n in CH.OF_STORMS}
    if 'p_heavy_rain' in f:
        o['p_heavy_rain'] = f['p_heavy_rain']
    o.update(p_thunder=p3, p_lightning=near3(_finite(p3)))
    if 'p_hail_any' in f:
        o['p_hail_any'] = np.clip(f['p_hail_any'] * (2 if first else 1) / (spec or hour_spec())['any_hail_share'], 0, 1)
    if all(k in o for k in ('p_hail', 'p_wind_damaging', 'p_tornado_env')):
        o['p_severe'] = DG.severe(o)
    return o


# ── the run ──────────────────────────────────────────────────────────────────

def _near3(product, lead_h):
    if product == 'mainh':
        return lambda p: N3.lightning_10km(p, N3.combine_spec())
    from .europe.storm import within_10km as eu
    return lambda p: np.minimum(eu(p, lead_h), p).astype(np.float32)


def _method(product, base):
    uk = product == 'mainh'
    return (f'Made every hour from the newest {"run for the UK" if uk else "run for Europe"} ({base.init.day} {base.init:%B, %H:%M} UTC). '
            + ('At each of its three-hourly times the equation of TCM NOVA 3 is worked out again with the lightning of the newest UKV runs, one of which comes out every hour. ' if uk else '')
            + 'The chance is carried through the hours between, turned from three hours into one by a line fitted on 93 archived runs against the strikes of both networks, and for the '
              'next hours the lightning of the last three is counted, carried on with the wind. Hail, gusts and the rest are their share of the storms. Every other map is that of the '
              'run it was made from, between its times.'
            + ('' if uk else ' Over the UK and Ireland it is the UK\'s own forecast of the same hour.'))


def run(product, init=None, base=None, strikes=None, uk=None, workers=None, fresh=None, publish=True, horizon=None):
    """Makes and publishes one run. base: a Base (else the newest is found); strikes: what seen.before gives (else asked for); uk: the
    folder of the UK's run of the same start, to lay into Europe's (else looked for); fresh: a Fresh; horizon: the last minute ahead."""
    t_start = time.time()
    init = init or datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    rid = store.run_id(product, init)
    if (store.DATA / product / rid).exists():
        log(f'{rid} is out already')
        return None
    base = base or find_base(product, init)
    if base is None:
        log(f'hour by hour: no run to make {rid} from')
        return None
    at = base.times_from(init)
    if len(at) < 2:
        log(f'hour by hour: {base.id} is over by {init:%d %HZ}')
        return None
    grid, end = base.grid, int((at[-1][0] - init).total_seconds() // 60)
    leads = steps(min(end, horizon) if horizon else end)
    st = strikes if strikes is not None else just_seen(init, 'uk' if product == 'mainh' else 'storm')
    if product == 'mainh':
        fresh = fresh or Fresh(init)
        reach = np.isfinite(base.read(at[0][1], 'mslp'))
        log(f'hour by hour: {rid} from {base.id}; UKV runs {", ".join(f"{c:%d %HZ}" for c in fresh.runs) or "none"}')
        ends = lambda i: uk_time(base, *at[i], init, fresh, reach)                       # noqa: E731
    else:
        log(f'hour by hour: {rid} from {base.id}')
        ends = lambda i: europe_time(base, *at[i], init)                                 # noqa: E731
        uk = _uk_run(uk or store.DATA / 'mainh' / store.run_id('mainh', init), grid, init)
    man = {'name': NAME[product], 'engine': 'TCM NOVA hour by hour', 'engine_version': engine(), 'init_utc': init.isoformat(),
           'init_local': init.astimezone(LONDON).strftime('%Y-%m-%d %H:%M %Z'), 'grid': grid.meta(), 'resolution_m': grid.dx, 'horizon_h': leads[-1] / 60, 'step_h': 1,
           'half_hours_to_h': FINE_MIN / 60, 'method': _method(product, base), 'sources': base.man.get('sources', {}), 'unavailable': base.man.get('unavailable', {}),
           'calibration': 'fitted to lightning: an hour\'s chance matches how often lightning came within 40 km (25 miles) in the half hour before or after the time',
           'calibration_era': base.man.get('calibration_era'), 'nightly': NF.note(),
           'chance': {'km': CH.KM, 'near_km': CH.NEAR_KM, 'minutes': MINUTES, 'means': MEANS, 'three': {k: hour_spec()[k] for k in ('a', 'b', 'from', 'slope', 'any_hail_share')},
                      'day': (N3.combine_spec() or {}).get('day')},
           'base': {'product': BASE[product], 'run_id': base.id, 'init_utc': base.man['init_utc'], 'engine_version': base.man.get('engine_version'),
                    'published_utc': base.man.get('published_utc')}}
    if product == 'mainh':
        man['ukv_runs'] = [c.isoformat() for c in fresh.runs]
    elif uk:
        man['uk'] = uk.note(0)
    w = store.RunWriter(product, init, man)
    w.areas = AR.masks(grid.name)
    if product == 'mainh':
        (w.dir / 'reach.bin').write_bytes(zlib.compress(reach.astype(np.int8).tobytes(), 6))        # for Europe's: the chances are 0 beyond (europe/uk_run.py)
    laid = 0

    def make(m, A, B, i):
        vt = init + timedelta(minutes=m)
        a, b = at[i], at[i + 1]
        g = (vt - a[0]) / (b[0] - a[0])
        near3 = _near3(product, (vt - base.init).total_seconds() / 3600)
        o, note = compose(A, B, g, m, init, grid, st, near3)
        if uk:
            note['uk'] = uk_in(uk, o, vt)
        note.update(highest_three(o, m == 0, grid), base=[a[1], b[1], round(g, 4)], neighbourhood_km=CH.KM, window_min=MINUTES, ukv_lightning_runs=max(A['n'], B['n']) or None)
        w.frame(m, vt.isoformat(), o, note)
        return note.get('uk', False)
    A, i = ends(0), 0
    with cf.ThreadPoolExecutor(workers or min(4, os.cpu_count() or 1)) as ex:
        while i + 1 < len(at) and (at[i][0] - init).total_seconds() / 60 <= leads[-1]:
            B = ends(i + 1)
            lo, hi, last = at[i][0], at[i + 1][0], i + 2 == len(at)
            mine = [m for m in leads if lo <= init + timedelta(minutes=m) < hi or (last and init + timedelta(minutes=m) == hi)]
            if hi - lo <= GAP:
                laid += sum(ex.map(lambda m: make(m, A, B, i), mine))                    # noqa: B023  (done before i moves on)
            else:
                log(f'hour by hour: no times of {base.id} between {lo:%d %HZ} and {hi:%d %HZ}')
            A, i = B, i + 1
    w.manifest['frames'].sort(key=lambda f: f['lead_min'])
    if uk:
        w.manifest['uk'] = uk.note(laid)
    whole_days(product, w, base, uk)
    w.manifest['frames_expected'] = len(leads)
    w.manifest['runtime_s'] = round(time.time() - t_start)
    status = 'published' if len(w.manifest['frames']) >= len(leads) - 1 else 'degraded'
    if not w.manifest['frames']:
        w.abandon('no maps made')
        return None
    if not publish:
        store._write_json(w.dir / 'manifest.json', dict(w.manifest, status=status))
        return w.dir
    path = w.publish(status)
    store.set_status(product, state=status, run_id=rid, last_published=rid)
    store.prune(product, keep=KEEP)
    log(f'hour by hour: {rid} out, {len(w.manifest["frames"])} times, {time.time() - t_start:.0f} s')
    return path


# ── the UK's forecast in Europe's ────────────────────────────────────────────

def _uk_run(d, wide, init):
    """The UK's run of the same hour, ready to be laid in; None if there is none (Europe's own then shows what its base run had there)."""
    from .europe.uk_run import UkRun
    try:
        if not (Path(d) / 'manifest.json').exists():
            log('hour by hour: no UK run of this hour to lay in')
            return None
        return UkRun(Path(d), wide, init)
    except Exception as e:                    # noqa: BLE001
        log(f'hour by hour: the UK run could not be laid in: {type(e).__name__}: {e}')
        return None


def uk_in(uk, o, vt):
    """The UK's maps of the same time in Europe's, for every map both have. -> whether there were any."""
    was, n = o['p_thunder'], 0
    for name in [k for k in o if k != 'p_training']:
        a = uk.lay(o[name], name, vt=vt)
        if a is not None:
            o[name], n = a, n + 1
    if n and 'p_training' in o:                                                          # its share of the storms, of the chance there is now
        o['p_training'] = np.where(was > 0, o['p_training'] * o['p_thunder'] / np.maximum(was, 1e-4), o['p_training']).clip(0, o['p_thunder'])
    return n > 0


# ── whole days ───────────────────────────────────────────────────────────────

def whole_days(product, w, base, uk):
    """Each UK day's chances at any time of it, from its hours, as chance.whole_day has them from three-hourly maps."""
    init, frames, grid = datetime.fromisoformat(w.manifest['init_utc']), w.manifest['frames'], base.grid
    spec, leads = (N3.combine_spec() or {}).get('day'), [f['lead_min'] for f in frames]
    valid = [datetime.fromisoformat(f['valid']) for f in frames]
    hours, days = CH.day_hours(valid, init, reaches(leads)), {}
    for f, v in zip(frames, valid):
        days.setdefault(CH.day_of(v), []).append(f['lead_min'])
    kept = {}                                                                             # one time's maps at once: whole_day goes through them in order

    def read(i, name):
        if i not in kept:
            kept.clear()
            d = w.dir / 'frames' / str(leads[i])
            f = {n: np.frombuffer(zlib.decompress((d / f'{n}.bin').read_bytes()), np.float16).reshape(grid.shape).astype(np.float32) for n in frames[i]['stats']}
            kept[i] = as_three(f, leads[i] == 0, _near3(product, (valid[i] - base.init).total_seconds() / 3600))
        return kept[i].get(name)
    notes, peaks = [], {}
    for day, mins in sorted(days.items()):
        iso, got, st, by = day.isoformat(), [], {}, {}
        d = w.dir / 'days' / iso
        d.mkdir(parents=True, exist_ok=True)
        for name, a in CH.whole_day(read, hours.get(day, {}), spec).items():
            b = uk.lay(a, name, day=iso) if uk and name != 'p_training' else None
            a = store.quantise(name, a if b is None else b)
            (d / f'{name}.bin').write_bytes(zlib.compress(np.asarray(a, np.float32).astype(np.float16).tobytes(), 6))
            got.append(name)
            fin = a[np.isfinite(a)]
            st[name] = {'min': float(fin.min()) if fin.size else None, 'max': float(fin.max()) if fin.size else None}
            peaks[name] = max(peaks.get(name, 0), st[name]['max'] or 0)
            AR.note(by, name, a, w.areas)
        end = datetime(day.year, day.month, day.day, tzinfo=LONDON) + timedelta(days=1)
        notes.append({'date': iso, 'label': datetime(day.year, day.month, day.day).strftime('%A %d %B'), 'lead_min': mins, 'fields': got, 'stats': st, **by,
                      'complete': sum(hours.get(day, {}).values()) >= (end - datetime(day.year, day.month, day.day, tzinfo=LONDON)).total_seconds() / 3600 - 3})
    w.manifest['days'] = notes
    w.manifest['peaks'] = {k: round(v, 3) for k, v in peaks.items() if k in ('p_thunder', 'p_lightning', 'p_hail', 'p_wind_damaging', 'p_severe')}


if __name__ == '__main__':
    warnings.filterwarnings('ignore', category=RuntimeWarning)
    ap = argparse.ArgumentParser()
    ap.add_argument('region', choices=list(REGION))
    ap.add_argument('--init', help='a full hour (ISO, UTC)')
    ap.add_argument('--base', help='the run to make it from, by its name')
    ap.add_argument('--state', action='store_true', help='fetch the numbers of the nightly calibration first, and keep a copy in the release')
    ap.add_argument('--publish', action='store_true', help='put it into the release (on GitHub); the UK\'s of an hour that is there already is not made again')
    a = ap.parse_args()
    if a.state:
        from .cloud import fetch_numbers
        fetch_numbers(keep=True)
    start = datetime.fromisoformat(a.init).astimezone(timezone.utc) if a.init else None
    prod = REGION[a.region]
    if (store.DATA / '_base').exists():
        shutil.rmtree(store.DATA / '_base', ignore_errors=True)
    now = start or datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    run_from = find_base(prod, now, a.base)
    if a.publish and prod == 'mainh' and out_already(prod, now, run_from):
        log(f'hour by hour: {store.run_id(prod, now)} is out, from {run_from.id}')
    elif run(prod, now, run_from) and a.publish:
        from .cloud import publish
        publish(prod)
