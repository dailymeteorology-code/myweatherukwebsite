"""Long range: the next 30 days, and the month ahead, made from their own days (26 Dec 2026).

    python -m mdata.lr_month            what they say now, from what mdata.longrange last wrote (nothing is written)

The 1-month outlook was a monthly forecast: the seasonal models' run of the 8th and CFSv2's past week, however near the
month had come. It knew neither the days already gone nor the fortnight the daily models can see. Now each day of the
period is the best that is known of it, and the chances come from how far out past forecasts made this way have been:

    days gone           as they were: the first day of each morning's GEFS run, less its own mean error
    days 1 to 14        GEFS and ECMWF's ensemble, corrected as the weekly maps are (mdata/lr_weeks.py): each model's
                        drift taken out, and only the share of its signal kept that has come true before
    days 15 to 35       GEFS alone, the same way. Its shares are small by then
    later days          the normal, moved by how far the climate has warmed since 1991-2020
    the month, far off  temperature and rain keep part of the seasonal models' outlook (mdata/seasonal.py) while the month
                        is more than 8 days away, up to half of it from 14 days: beyond 10 days it scored better so

    z          the mean of the days against the same days of 1991-2020 (rain in square roots), in that climate's own
               spread from year to year
    spread     how far z has been out in past forecasts, by place and by how many days were left to the month
    chances    of the lowest and the highest fifth of 1991-2020: Phi((-0.84 - z) / spread) and Phi((z - 0.84) / spread)

Wind is the speed the pressure map alone gives (the geostrophic wind), because pressure is what the models forecast best
and what there is a long record of; it follows ERA5's wind at 10 m closely (r 0.95 day by day for the UK, 0.83 for
Europe). It is given as a difference from normal in %, never in m/s: it is about twice the wind at the ground.

Everything fitted is in lr_month.json beside this file, with the record: about 180 forecasts since October 2020, a whole
July to June year left out at a time. 'gain' is how much better each place's forecast was than the average of recent
years, 0 where that could be luck. It costs next to nothing: the fields are those lr_weeks has already read. Only a first
day that was never kept (a new server, or one that was off) is read, about 1.5 MB each.
"""
from __future__ import annotations

import base64
import json
import sys
import time
from calendar import monthrange
from datetime import date, datetime, timedelta, timezone

import numpy as np

from .common import DATA
from .lr_weeks import DRY, RLAT, RLON, SHAPE, _have, _kept, calibration, enc, fitted, gefs_days, log, phase, waves

STORE = DATA / 'longrange' / 'month'                     # each run's first day, for the days gone
VARS = ('t', 'p', 'w')
Z20 = 0.8416                                             # the 20th and 80th percentile of a normal curve
# the seasonal page's grid (mdata/seasonal.py): 1 degree, rows north to south
LON = np.arange(-25.0, 45.0 + 0.5, 1.0)
LAT = np.arange(72.0, 34.0 - 0.5, -1.0)
RANGES = {'t': (-6, 6), 'p': (-100, 150), 'w': (-60, 60)}
KEEP_DAYS = 40


def cal():
    return fitted('lr_month')


def wind(p):
    """A pressure map (hPa) on the working grid -> the speed of the wind it gives (geostrophic, m/s)."""
    f = 2 * 7.292e-5 * np.sin(np.radians(RLAT))[:, None]
    dy = 1.5 * 111195.0
    dx = dy * np.cos(np.radians(RLAT))[:, None]
    gx, gy = np.gradient(p, axis=-1) / dx, -np.gradient(p, axis=-2) / dy
    return (np.hypot(gx, gy) * 100 / (1.2 * f)).astype(np.float32)


# ── the days ──────────────────────────────────────────────────────────────────────────────────────────
def usual(v, d: date):
    """What a day is expected to be when nothing is known of it: the normal of 1991-2020, and for temperature how far the
    climate has moved since."""
    ph = phase(d)
    if v == 't':
        c = calibration('t')
        return waves(ph, c['normal']) + waves(ph, c['shift']) * (d.year + ph - 2006.0)
    return waves(ph, cal()['vars'][v]['day'])


def ahead(v, start: date, near, far, k=0, ecm=None):
    """The 35 days from `start`, each as expected, (35, y, x); NaN where there is no forecast.
    near: GEFS's fields by lead day of the run that starts on `start` (days 1 to 14); far: those of the run `k` days
    before it (the rest); ecm: ECMWF's ensemble mean, or None"""
    f = 'm' if v == 'w' else v
    out = np.full((35,) + SHAPE, np.nan, np.float32)
    fits = cal()['vars']['w']['weeks'] if v == 'w' else calibration(v)['weeks']
    g = np.full((35,) + SHAPE, np.nan, np.float32)
    g[:14] = near[f][:14]
    g[14:35 - k] = far[f][14 + k:35]
    e = None if ecm is None or f not in ecm else ecm[f]
    if v == 'w':
        g = wind(g)
        e = None if e is None else wind(e)
    for w in range(5):
        ph = phase(start + timedelta(days=7 * w + 3))
        both = fits[w].get('both') if e is not None else None
        days = range(7 * w, 7 * w + 7)
        if v == 'p':                                                         # by the week: how much more or less than a typical one
            c = calibration('p')
            typical = waves(ph, c['normal'])
            var = np.maximum(waves(ph, c['var']), 0.15 * c['var'][0])

            def share(fit, x):
                y = typical + sum(waves(ph, b) * (np.sqrt(np.maximum(x[s], 0)) - typical - waves(ph, fit['drift'][s])) for s, b in fit['slope'].items())
                # the expected rain is the expected root squared and the spread left in the root, against the same of a usual week
                return np.minimum((np.maximum(y, 0) ** 2 + var * fit['ratio'][0]) / (typical ** 2 + var), 4)
            got = g[list(days)]
            if sum(_have(x) for x in got) < 6:
                continue
            x = {'gefs': np.nanmean(got, 0)}
            y = share(fits[w]['gefs'], x)
            if both and _have(e[w]):
                y2 = share(both, {**x, 'ecmwf': e[w]})
                y = np.where(np.isfinite(y2), y2, y)
            for d in days:
                out[d] = np.maximum(usual('p', start + timedelta(days=d)), 0.02) * y
            continue
        for d in days:
            n = usual(v, start + timedelta(days=d))

            def made(fit, x):
                return n + sum(waves(ph, b) * (x[s] - n - waves(ph, fit['drift'][s])) for s, b in fit['slope'].items())
            y = made(fits[w]['gefs'], {'gefs': g[d]})
            if both and _have(e[d]):                                         # where ECMWF's field has a hole GEFS stands alone
                y2 = made(both, {'gefs': g[d], 'ecmwf': e[d]})
                y = np.where(np.isfinite(y2), y2, y)
            out[d] = y
    return out


def _first_days(days, read=True):
    """{day: {t, p, m}}: the first day of each day's own 00Z GEFS run. What the weekly maps have read is kept here, a file
    a day; a day that is missing is read from NOAA."""
    STORE.mkdir(parents=True, exist_ok=True)
    out = {}
    for d in days:
        f = STORE / f'day_{d:%Y%m%d}.npz'
        try:
            with np.load(f) as z:
                out[d] = {k: z[k] for k in z.files}
            continue
        except Exception:                                                    # noqa: BLE001  (not kept yet)
            pass
        run = datetime(d.year, d.month, d.day, tzinfo=timezone.utc)
        a = _kept('gefs', run)
        if not a or not all(_have(a[v][0]) for v in ('t', 'p', 'm')):
            if not read:
                continue
            try:
                a = gefs_days(run, 1, 1)
            except Exception as e:                                           # noqa: BLE001
                log(f'lr_month: the first day of {d}: {type(e).__name__}: {e}'[:200])
                continue
        if all(_have(a[v][0]) for v in ('t', 'p', 'm')):
            out[d] = {v: a[v][0] for v in ('t', 'p', 'm')}
            np.savez_compressed(f, **out[d])
    for f in STORE.glob('day_*.npz'):
        if f.stem[-8:] < f'{date.today() - timedelta(days=KEEP_DAYS):%Y%m%d}':
            f.unlink(missing_ok=True)
    return out


def gone(v, d: date, a):
    """A day that is over, from the first day of its own run: that day's mean error by season is taken out (rain: a ratio)."""
    c = cal()['vars'][v]['first_day']
    x = a['p'] * c[0] if v == 'p' else (wind(a['m']) if v == 'w' else a['t']) - waves(phase(d), c)
    return np.maximum(x, 0) if v != 't' else x


# ── a period ──────────────────────────────────────────────────────────────────────────────────────────
def normal_of(v, mid: date):
    """The normal of a period of about 30 days round `mid` and its spread from year to year, in the working scale."""
    c = cal()['vars'][v]
    ph = phase(mid)
    return waves(ph, c['mean']), np.sqrt(np.maximum(waves(ph, c['var']), 0.15 * c['var'][0]))


def said(v, z, sd, m, s):
    """A forecast z (in the climate's own spread `s` round its normal `m`) that misses by `sd` -> its chances and its difference
    from normal, as `chances` gives them."""
    from scipy.special import ndtr
    diff = z * s if v == 't' else 100 * z * s / m if v == 'w' else 100 * ((np.maximum(m + z * s, 0) / np.maximum(m, 0.3)) ** 2 - 1)
    return {'lo': ndtr((-Z20 - z) / sd), 'hi': ndtr((z - Z20) / sd), 'up': ndtr(z / sd), 'diff': diff, 'typical': m}


def chances(v, mean, mid: date, lead=None):
    """The mean of a period's days (its middle: `mid`) -> {lo, hi: the chance of 1991-2020's lowest and highest fifth, up: of
    more than normal, 0 to 1; diff: the difference from normal, degrees C or %; typical: the normal, in the working scale},
    on the working grid.
    lead: days to the month's first (minus: days gone); None for the next 30 days."""
    c = cal()['vars'][v]
    m, s = normal_of(v, mid)
    x = mean
    if v == 'p':                                                             # the root of the expected rain is more than the expected root, by the spread that is left
        q = 0.6 if lead is None else np.interp(lead, (-7, -3, 1, 6, 11), (0.5, 0.7, 0.85, 0.95, 1.0))
        x = np.sqrt(np.maximum(mean - q * s ** 2, 0))
    z = (x - m) / s
    if lead is None:
        err = c['next30']['err'][0]
    else:
        kn = cal()['knots']
        err = max(np.interp(lead, kn, c['month']['err_days']), 0.03) * c['month']['err'][0]
    return said(v, z, np.minimum(np.sqrt(err), cal()['widest']), m, s)


def to_grid(a):
    """The working grid -> the seasonal page's."""
    from scipy.ndimage import map_coordinates
    j, i = np.meshgrid((RLAT[0] - LAT) / 1.5, (LON - RLON[0]) / 1.5, indexing='ij')
    return map_coordinates(np.asarray(a, np.float64), [j, i], order=1).astype(np.float32)


def _dec(s, lo, hi):
    a = np.frombuffer(base64.b64decode(s), np.uint8).reshape(len(LAT), len(LON)).astype(np.float32)
    return np.where(a == 255, np.nan, lo + a / 250 * (hi - lo))


def _group(lead):
    """Which of the record's ranges a month this many days away is in."""
    g = cal()['groups']
    return next((i for i, (a, b) in enumerate(g) if lead <= b), len(g) - 1)


def pack(v, c, rec, honest, gain, old=None, share=0.0):
    """One variable of a period as the page reads it. old: the seasonal models' own (its part: `share`)."""
    from scipy.special import ndtr, ndtri
    f = {k: to_grid(c[k]) for k in ('lo', 'hi', 'up', 'diff')}
    if old and share > 0:
        o = {'lo': _dec(old['lo'], 0, 1), 'hi': _dec(old['hi'], 0, 1), 'diff': _dec(old['anom'], *old['anom_range'])}
        a, b = ndtri(np.clip(o['lo'], 0.01, 0.99)), ndtri(np.clip(o['hi'], 0.01, 0.99))
        o['up'] = ndtr((b - a) / 2)                                          # the normal curve that has these two ends
        ok = np.isfinite(o['lo']) & np.isfinite(o['hi']) & np.isfinite(o['diff'])
        f = {k: np.where(ok, (1 - share) * a + share * np.nan_to_num(o[k]), a) for k, a in f.items()}
    return written(v, f, to_grid(c['typical']), rec, honest, gain, share)


def written(v, f, typical, rec, honest, gain, share=0.0):
    """A forecast on the page's grid (lo, hi, up from 0 to 1; diff) as the page reads it. typical: the normal in the working scale."""
    if v == 'p':                                                             # a dry season's "fifths" and "% of normal" say nothing
        dry = typical ** 2 < DRY
        f = {k: np.where(dry, np.nan, f[k]) for k in ('lo', 'hi', 'up', 'diff')}
    lo, hi = RANGES[v]
    d = enc(np.clip(f['diff'], lo, hi), lo, hi)
    # `anom` is in the weather's units, `pct` in % of normal: the page before this one drew the wind's `anom` in m/s
    return {'var': v, 'method': 'calibrated', 'made': 'days', 'lo': enc(100 * f['lo'], 0, 100), 'hi': enc(100 * f['hi'], 0, 100), 'up': enc(100 * f['up'], 0, 100),
            **({'pct': d, 'pct_range': [lo, hi]} if v == 'w' else {'anom': d, 'anom_range': [lo, hi]}),
            'skill_uk': rec['uk']['rpss'], 'record': rec, 'honest': honest, 'gain': gain, **({'share': round(share, 2)} if share else {})}


def _day(s):
    return date(int(s[:4]), int(s[5:7]), int(s[8:10]))


def run(seasonal, weekly, read=True):
    """-> a copy of `seasonal` (mdata.seasonal's result) with the month made from its days, in `periods` and in `months`, the
    next 30 days beside it, `next30`, and what went into them, `days`. weekly: mdata.lr_weeks' result, which says which
    runs are kept. A variable that cannot be made is left as it was."""
    t0 = time.time()
    start, late = _day(weekly['run']), _day(weekly['run_late'])
    at = lambda d: datetime(d.year, d.month, d.day, tzinfo=timezone.utc)     # noqa: E731
    near, far, ecm = _kept('gefs', at(start)), _kept('gefs', at(late)), _kept('ecmwf', at(start))
    if not near or not far:
        raise RuntimeError(f'the days of GEFS {start} or {late} are not kept')
    C = cal()
    days = {v: ahead(v, start, near, far, (start - late).days, ecm or None) for v in VARS}
    _first_days([start], read=False)                                         # today's first day, for the days to come
    out = dict(seasonal or {})
    used = sorted(v for v in ('t', 'p', 'm') if ecm and any(_have(x) for x in ecm[v]))
    info = {'run': weekly['run'], 'run_late': weekly['run_late'], 'ecmwf': used, 'fit': C['made'],
            'made': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%MZ'), 'gain_grid': C['record_grid'], 'gain_range': C['gain_range'],
            'tested': [C['vars']['t']['next30']['from'], C['vars']['t']['next30']['to']]}

    # the next 30 days
    p = {}
    for v in VARS:
        x = days[v][:30]
        if sum(_have(a) for a in x) < 28:
            continue
        c = C['vars'][v]['next30']
        p[v] = pack(v, chances(v, np.nanmean(x, 0), start + timedelta(days=15)), {'n': c['record']['n'], **c['record']}, c['honest'], c['gain'])
    if p:
        out['next30'] = {'key': 'next30', 'from': start.isoformat(), 'to': (start + timedelta(days=29)).isoformat(), 'vars': p}

    # the calendar month the page shows
    ps = (seasonal or {}).get('periods') or []
    ym = next((q['months'][0] for q in ps if q.get('key') == 'month'), None)
    if ym:
        first = date(int(ym[:4]), int(ym[4:]), 1)
        nd = monthrange(first.year, first.month)[1]
        lead = (first - start).days
        span = [first + timedelta(days=i) for i in range(nd)]
        over = _first_days([d for d in span if d < start], read) if -10 <= lead < 0 else {}
        share = float(0.5 * np.clip((lead - 8) / 6, 0, 1))
        try:                                                                 # the seasonal models' own month, as mdata.seasonal wrote it
            own = next(q for q in json.loads((DATA / 'seasonal.json').read_text())['periods'] if q['key'] == 'month' and q['months'] == [ym])['vars']
        except Exception:                                                    # noqa: BLE001
            own = {}
        new = {}
        for v in VARS if -10 <= lead <= 31 and -lead - len(over) <= 2 else ():
            x = []
            for d in span:
                i = (d - start).days
                a = gone(v, d, over[d]) if i < 0 and d in over else days[v][i] if 0 <= i < 35 else None
                x.append(usual(v, d) if a is None or not _have(a) else np.where(np.isfinite(a), a, usual(v, d)))
            if sum(_have(a) for a in days[v][max(lead, 0):lead + nd]) < min(35, lead + nd) - max(lead, 0) - 3:
                continue
            c = C['vars'][v]['month']
            new[v] = pack(v, chances(v, np.mean(x, 0), first + timedelta(days=15), lead), c['record'][_group(lead)], c['honest'],
                          c['gain'][_group(lead)], own.get(v) if v in 'tp' else None, share if v in 'tp' else 0.0)
        if new:
            out['periods'] = [{**q, 'vars': {**q['vars'], **new}} if q.get('key') == 'month' else q for q in ps]
            small = ('lo', 'hi', 'up', 'anom', 'anom_range', 'pct', 'pct_range', 'method', 'made', 'skill_uk', 'record', 'gain')
            out['months'] = [{**q, 'vars': {**q['vars'], **{v: {k: r[k] for k in small if k in r} for v, r in new.items()}}} if q.get('months') == [ym] else q
                             for q in (seasonal.get('months') or [])]
            i = [(d - start).days for d in span]
            info['month'] = {'ym': ym, 'days': nd, 'lead': lead, 'gone': sum(k < 0 for k in i), 'near': sum(0 <= k < 14 for k in i),
                             'far': sum(14 <= k < 35 for k in i), 'beyond': sum(k >= 35 for k in i), 'share': round(share, 2)}
    info['record'] = {v: C['vars'][v]['month']['record'] for v in VARS}
    info['against_old'] = {v: C['vars'][v]['month']['against_old'] for v in 'tp'}
    info['seconds'] = round(time.time() - t0, 1)
    out['days'] = info
    return out


def keep_last(seasonal, old, now=None):
    """When the days cannot be made: the last ones that were, if they are of the same month and no more than three days old."""
    now = now or datetime.now(timezone.utc)
    d = (old or {}).get('days') or {}
    if not seasonal or not d.get('run') or (now.date() - _day(d['run'])).days > 3:
        return seasonal
    out = {**seasonal, 'days': d, **({'next30': old['next30']} if old.get('next30') else {})}
    ym = (d.get('month') or {}).get('ym')
    made = lambda q: any(r.get('made') == 'days' for r in q['vars'].values())  # noqa: E731
    for k in ('periods', 'months'):
        was = next((q for q in old.get(k) or [] if q.get('months') == [ym] and made(q)), None)
        if was:
            out[k] = [was if q.get('months') == [ym] else q for q in out.get(k) or []]
    return out


if __name__ == '__main__':
    J = json.loads((DATA / 'longrange.json').read_text())
    o = run(J.get('seasonal'), J['weekly'], read='-n' not in sys.argv)
    box = (LAT[:, None] > 49.5) & (LAT[:, None] < 59.5) & (LON > -8.5) & (LON < 2)
    print({k: x for k, x in o['days'].items() if k in ('run', 'run_late', 'ecmwf', 'month', 'seconds')})
    for q in [o.get('next30')] + [q for q in o.get('periods') or [] if q['key'] == 'month']:
        for v, r in ((q or {}).get('vars') or {}).items():
            a, rng = (r['pct'], r['pct_range']) if 'pct' in r else (r['anom'], r['anom_range'])
            print(q['key'], v, 'the box round the UK: lowest fifth', round(float(np.nanmean(_dec(r['lo'], 0, 100)[box]))), '%, highest', round(float(np.nanmean(_dec(r['hi'], 0, 100)[box]))),
                  '%, expected', round(float(np.nanmean(_dec(a, *rng)[box])), 1))
