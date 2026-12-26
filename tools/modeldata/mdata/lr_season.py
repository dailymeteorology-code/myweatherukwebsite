"""Long range: the three months ahead, and the second and third of them on their own (26 Dec 2026).

    python -m mdata.lr_season            what they say now, from what mdata.longrange last wrote (nothing is written)

Until today they were a blend of the seasonal models' own temperature and rain with a trend since 1991, judged by a record
(GHCN-CAMS) that has only half of the UK's warming in it: 0.15 degrees in ten years since 1991, where the Met Office's own
series has 0.32 and ERA5 0.29. The wind had never been judged at all, and the three months knew nothing of what the
one-month outlook already said about the first of them. Now:

    usual      what a month to come is expected to be when nothing else is known. Temperature: the 1991-2020 normal moved by
               how far the climate has warmed at that place and time of year, from ERA5 since 1950 and the globe's own yearly
               temperature (NASA GISTEMP). Rain and wind: the plain normal, because every trend made them worse
    the first  month is the one-month outlook's own (mdata/lr_month.py): days gone, the two-week and five-week forecasts
    the rest   the second and third month are as usual. The seasonal models' own temperature, rain and pressure and 25
               measures of the state of the climate (El Nino, the winds high over the Equator, the polar vortex, sea ice,
               snow, the soil, the Atlantic, the Sun) were tried on years they had not seen: beyond what is above, they were
               no better than a guess
    together   the three months are the three put together by their days, so they always agree with each other
    spread     how far such forecasts have been out, by place and time of year, less so the more is known of the first month
    chances    of the lowest and the highest fifth of 1991-2020, as in the one-month outlook

Where a forecast was not clearly better than the average of recent years, `gain` is 0 and the page says so instead of
giving one. Everything fitted is in lr_season.json beside this file, with the record: forecasts for past seasons, each made
only from the years before it. It asks nothing of the internet.
"""
from __future__ import annotations

import json
import sys
import time
from calendar import monthrange
from datetime import date

import numpy as np

from . import lr_month
from .common import DATA
from .lr_month import LAT, LON, VARS, _dec, normal_of, said, written
from .lr_weeks import RLAT, RLON, fitted


def cal():
    return fitted('lr_season')


def _ym(s):
    return int(s[:4]), int(s[4:])


def lengths(yms):
    """The share of each month's days in the three."""
    n = np.array([monthrange(*_ym(m))[1] for m in yms], float)
    return n / n.sum()


def full(a):
    """A field on the fit's own box of the working grid (the page's map and a little more) -> the whole working grid, NaN outside."""
    j, i = cal()['at']
    out = np.full((len(RLAT), len(RLON)), np.nan, np.float32)
    out[j:j + a.shape[0], i:i + a.shape[1]] = a
    return out


def page(a):
    """A field on the fit's box -> the page's grid."""
    return lr_month.to_grid(np.nan_to_num(full(a)))


def warmer(ym, back=0.0):
    """How much warmer than 1991-2020 a month is expected to be because the climate has warmed, degrees C, on the fit's box.
    back: as it was so many years earlier."""
    c = cal()
    y, m = _ym(ym)
    t = c['vars']['t']
    return t['move'][m - 1] + t['rate'][m - 1] * (y - back - c['year'])


def known(v, m, lead):
    """The share of the three months' miss that is left once the first (calendar month m, 1 to 12) is known as well as it is
    `lead` days before it begins (minus: days gone); 1 when nothing is known of it."""
    if lead is None:
        return 1.0
    c = lr_month.cal()
    miss = float(np.interp(lead, c['knots'], c['vars'][v]['month']['err_days']))
    return 1.0 - cal()['vars'][v]['worth'][m - 1] * (1.0 - min(miss, 1.0))


def alone(v, ym):
    """The second or the third month on its own, as lr_month.chances gives a month (on the working grid)."""
    y, m = _ym(ym)
    n, s = normal_of(v, date(y, m, 16))
    if v != 't':
        return said(v, np.zeros_like(n), 1.0, n, s)
    return said(v, full(warmer(ym)) / s, np.minimum(np.sqrt(full(cal()['vars']['t']['left1'][m - 1])), lr_month.cal()['widest']), n, s)


def together(v, yms, first=None, lead=None):
    """The three months together, on the page's grid -> {lo, hi, up, diff, typical, parts}
    first: the first month's difference from normal (degrees C, or %), on the page's grid; None: as usual"""
    from scipy.special import ndtr
    c = cal()['vars'][v]
    m = _ym(yms[0])[1] - 1
    w = lengths(yms)
    s = page(c['sd3'][m])                                                    # the climate's own spread from year to year
    parts = {}
    if v == 't':
        own = [page(warmer(ym)) for ym in yms]
        diff = sum(a * b for a, b in zip(w, own))
        parts['warming'] = diff
        if first is not None:
            parts['first'] = np.where(np.isfinite(first), w[0] * (first - own[0]), 0.0)
        z = (diff + parts.get('first', 0.0)) / s
        typical = None
    else:
        n = [page(c['mean1'][_ym(ym)[1] - 1]) for ym in yms]                 # each month's normal: mm a day, or m/s
        total = sum(a * b for a, b in zip(w, n))
        typical = page(c['mean3'][m])                                        # the three months' normal in the working scale (rain: its root)
        d = np.zeros_like(total)
        if first is not None:
            d = np.where(np.isfinite(first), w[0] * n[0] * first / np.maximum(total, 1e-6), 0.0)
            parts['first'] = d
        z = typical * (np.sqrt(np.maximum(1 + d / 100, 0)) - 1) / s if v == 'p' else typical * d / 100 / s
        diff = d
    left = (page(c['left3'][m]) if 'left3' in c else 1.0) * known(v, m + 1, lead if first is not None else None)
    sd = np.minimum(np.sqrt(np.maximum(left, 0.03)), lr_month.cal()['widest'])
    return {'lo': ndtr((-lr_month.Z20 - z) / sd), 'hi': ndtr((z - lr_month.Z20) / sd), 'up': ndtr(z / sd),
            'diff': diff + (parts.get('first', 0.0) if v == 't' else 0.0), 'typical': typical, 'parts': parts}


def _group(lead):
    """Which of the record's ranges of days three months are in whose first is this many days away."""
    g = cal()['groups']
    return len(g) - 1 if lead is None else next((i for i, (a, b) in enumerate(g) if lead <= b), len(g) - 1)


def run(seasonal):
    """-> a copy of `seasonal` (after mdata.lr_month, so that its first month is made from its days) with the three months
    together, in `periods`, and the second and third month, in `months`, made as above; `three` says what went into them."""
    t0 = time.time()
    ps = (seasonal or {}).get('periods') or []
    P = next((q for q in ps if q.get('key') == 'season'), None)
    if not P or len(P.get('months') or []) != 3:
        return seasonal
    yms = P['months']
    C = cal()
    days = seasonal.get('days') or {}
    mo = days.get('month') or {}
    lead = mo['lead'] if mo.get('ym') == yms[0] else None
    M = next((q for q in seasonal.get('months') or [] if q.get('months') == [yms[0]]), None)
    new, later = {}, {ym: {} for ym in yms[1:]}
    for v in VARS:
        a = ((M or {}).get('vars') or {}).get(v) or {}
        first = None
        if lead is not None and a.get('made') == 'days':
            first = _dec(a['pct'], *a['pct_range']) if 'pct' in a and v == 'w' else _dec(a['anom'], *a['anom_range'])
        c = C['vars'][v]
        k = _group(lead if first is not None else None)
        x = together(v, yms, first, lead)
        rng = lr_month.RANGES[v]
        new[v] = written(v, x, x['typical'], c['season']['record'][k], c['season']['honest'], c['season']['gain'][k])
        new[v]['parts'] = {n: lr_month.enc(np.clip(g, *rng), *rng) for n, g in x['parts'].items()}
        for j, ym in enumerate(yms[1:]):
            x = alone(v, ym)
            r = c['later'][j]
            later[ym][v] = lr_month.pack(v, x, r['record'], r['honest'], r['gain'])
    small = ('lo', 'hi', 'up', 'anom', 'anom_range', 'pct', 'pct_range', 'method', 'made', 'skill_uk', 'record', 'gain')
    out = dict(seasonal)
    out['periods'] = [{**q, 'vars': new} if q.get('key') == 'season' else q for q in ps]
    out['months'] = [{**q, 'vars': {v: {k: r[k] for k in small if k in r} for v, r in later[q['months'][0]].items()}} if q.get('months') and q['months'][0] in later else q
                     for q in seasonal.get('months') or []]
    out['three'] = {'fit': C['made'], 'months': yms, 'lead': lead, 'since': C['since'], 'tested': C['tested'], 'groups': C['groups'],
                    'gain_grid': C['record_grid'], 'gain_range': C['gain_range'], 'record': {v: C['vars'][v]['season']['record'] for v in VARS},
                    'later': {v: [r['record'] for r in C['vars'][v]['later']] for v in VARS}, 'long': C['long'], 'against_old': C['against_old'], 'seconds': round(time.time() - t0, 1)}
    return out


if __name__ == '__main__':
    J = json.loads((DATA / 'longrange.json').read_text())
    o = run(J.get('seasonal'))
    box = (LAT[:, None] > 49.5) & (LAT[:, None] < 59.5) & (LON > -8.5) & (LON < 2)
    print({k: x for k, x in o['three'].items() if k in ('months', 'lead', 'fit', 'seconds')}, file=sys.stderr)
    for q in [q for q in o['periods'] if q['key'] == 'season'] + o['months']:
        for v, r in q['vars'].items():
            a, rng = (r['pct'], r['pct_range']) if 'pct' in r else (r['anom'], r['anom_range'])
            print(q['key'], v, 'the box round the UK: lowest fifth', round(float(np.nanmean(_dec(r['lo'], 0, 100)[box]))), '%, highest', round(float(np.nanmean(_dec(r['hi'], 0, 100)[box]))),
                  '%, expected', round(float(np.nanmean(_dec(a, *rng)[box])), 1), {k: round(float(np.nanmean(_dec(g, *rng)[box])), 2) for k, g in (r.get('parts') or {}).items()})
