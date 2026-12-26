"""The seas on the Long range page: a year as measured and the next six months as forecast (26 Dec 2026).

Until then the page stepped through the plain average of the NMME's seasonal models, begun once a month: what was measured since
did not count, and neither did it that those models start a little off and drift. Now a month's sea temperature, as its difference
from the 1991-2020 normal, is, in every 1-degree box of sea from the Arctic to the Canaries,

    level + a x (the newest week - the level now) + b x (the models - level)

  level        how warm the water has been there in the ten years before, at that time of the year (the month and the two beside it),
  newest week  the last seven days as measured (NOAA OISST v2.1, mdata/lr_drivers.py),
  models       the NMME's average for the month,
  a, b         how much of each is still there then: by month ahead and by how far into its month the start is, for every part of
               the sea (lr_sst.json).

They were fitted on every NMME forecast since August 2011 and the sea temperatures measured since 1982 (181 starts, each
judged by a fit that had not seen its year or the months within a year of it). How far off a month was, the root of the mean square
over the 1-degree boxes, deg C, of the models' average / of this, one to six months ahead:

                                      1 month        2             3             4             5             6
    the seas round the UK           0.55 / 0.47   0.57 / 0.54   0.58 / 0.56   0.59 / 0.59   0.60 / 0.59   0.61 / 0.60
    the North Sea                   0.68 / 0.58   0.70 / 0.66   0.70 / 0.68   0.71 / 0.70   0.71 / 0.71   0.71 / 0.71
    the North Atlantic, 45-65 N     0.59 / 0.50   0.64 / 0.61   0.66 / 0.65   0.69 / 0.68   0.71 / 0.69   0.72 / 0.70
    the whole map                   0.74 / 0.59   0.78 / 0.69   0.80 / 0.72   0.81 / 0.74   0.81 / 0.75   0.82 / 0.76

(means over starts in the first days of the month and one to three weeks into it; the later in the month, the closer the first month).
The range shown for 8 cases in 10 held 82 to 84 of 100, that for half of them 53 to 56.

What is said of a whole sea has its own record: how far its mean was off (`sd`), and how often it was on the right side of normal
(`hit`) beside a guess that takes the side of the recent years (`base`). `rank` says where the newest whole month stands among the
same months since 1982, when it is among the three warmest or coldest.

Refit: D:/MWUK-longrange/sst/code (get the new months, pack.py, write.py), once a year or so: the level is that of the ten years up
to the file's `last`.
"""
from __future__ import annotations

import base64
import json
from datetime import date, timedelta
from pathlib import Path

import numpy as np

from .lr_gefs import enc

FIT = Path(__file__).with_name('lr_sst.json')
RANGE, WATER, SPREAD = (-5, 5), (-2, 32), (0, 2.5)      # deg C: what the maps' bytes stand for
MOST = 8.0                                             # a model's value further from normal than this is land's or a fault
_HELD = {}


def fit():
    if 'fit' not in _HELD:
        _HELD['fit'] = json.loads(FIT.read_text(encoding='utf-8'))
    return _HELD['fit']


def _coarse(k):
    """A field of the fit's: kept for every so many boxes, as whole numbers."""
    f = fit()[k]
    q = np.frombuffer(base64.b64decode(f['q']), '<i2' if f.get('wide') else 'i1').reshape(f['shape'])
    return q * float(f['scale'])


def _fine(a, ny, nx):
    """The last two axes of a coarse field (its corners are the map's), on every box, straight between them."""
    for ax, n in ((-2, ny), (-1, nx)):
        x = np.linspace(0, a.shape[ax] - 1, n)
        i = np.minimum(x.astype(int), a.shape[ax] - 2)
        f = (x - i).reshape((-1, 1) if ax == -2 else (-1,))
        a = np.take(a, i, ax) * (1 - f) + np.take(a, i + 1, ax) * f
    return a


def filled(a, times=3):
    """A map with the boxes beside the sea filled from it, `times` boxes inland: the coast's lines are drawn through them."""
    a = np.array(a, float)
    for _ in range(times):
        ok = np.isfinite(a)
        p, n = np.pad(np.where(ok, a, 0), 1), np.pad(ok.astype(float), 1)
        s, m = (sum(z[1 + j:z.shape[0] - 1 + j, 1 + i:z.shape[1] - 1 + i] for j in (-1, 0, 1) for i in (-1, 0, 1)) for z in (p, n))
        a = np.where(ok, a, np.where(m > 0, s / np.maximum(m, 1), np.nan))
    return a


def open_sea(m, sea):
    """A model's map for the sea: a box beside land is partly land to it, and takes the value of the open sea next to it."""
    m = np.where(np.abs(m) > MOST, np.nan, m)
    p = np.pad(sea, 1, mode='edge')
    clear = np.all([p[1 + j:p.shape[0] - 1 + j, 1 + i:p.shape[1] - 1 + i] for j in (-1, 0, 1) for i in (-1, 0, 1)], 0)
    a = filled(np.where(clear, m, np.nan), 4)
    return np.where(np.isfinite(a), a, filled(m))


def _month(ym, k):
    n = int(ym[:4]) * 12 + int(ym[4:6]) - 1 + k
    return f'{n // 12:04d}{n % 12 + 1:02d}'


def _mid(ym):
    return date(int(ym[:4]), int(ym[4:6]), 15)


def level(day: date):
    """How warm the ten years before were at this time of the year, against normal: between the middles of two months."""
    if 'level' not in _HELD:
        _HELD['level'] = _coarse('level')
    L, m = _HELD['level'], day.month - 1
    f = (day.day - 15) / 30.4
    n = (m + (1 if f > 0 else -1)) % 12
    return L[m] * (1 - abs(f)) + L[n] * abs(f)


def _share(x):
    """How much of the newest week and of the models counts, for a week whose middle is x days after the models' start:
    [2, month ahead, box, box]; the same with how far off it then is, as a part of what it was at first [month ahead]."""
    if 'ab' not in _HELD:
        _HELD['ab'] = _coarse('ab')
    at, ab, off = fit()['days'], _HELD['ab'], np.array(fit()['later'])
    i = float(np.interp(x, at, range(len(at))))
    j = min(int(i), len(at) - 2)
    return ab[j] * (j + 1 - i) + ab[j + 1] * (i - j), off[j] * (j + 1 - i) + off[j + 1] * (i - j)


def _spread(month, k):
    """How far off a forecast for a calendar month (0-11), k months ahead, has been, on every box."""
    if 'sd' not in _HELD:
        _HELD['sd'] = _coarse('sd')
    return _HELD['sd'][month, k - 1]


def weight(box, lat, lon, sea):
    """How much every box of sea counts in the mean of a sea."""
    la0, lo0, la1, lo1 = box
    return np.where(sea & (lat[:, None] >= la0) & (lat[:, None] <= la1) & (lon[None] >= lo0) & (lon[None] <= lo1), np.cos(np.radians(lat))[:, None], 0.0)


def _mean(a, w):
    ok = np.isfinite(a) & (w > 0)
    return float((np.where(ok, a, 0) * w).sum() / (w * ok).sum()) if (w * ok).sum() > 0.6 * w.sum() else None


def _weeks(days):
    """{the middle day of a week: its mean map}: the weeks that are over, always the same ones, five days of them at least; and the
    last seven days."""
    last, by, out = max(days), {}, {}
    for d in days:
        by.setdefault(d.toordinal() // 7, []).append(d)
    for n, ds in by.items():
        if len(ds) >= 5 and n * 7 + 6 <= last.toordinal():
            out[date.fromordinal(n * 7 + 3)] = np.mean([days[d] for d in ds], 0)
    ds = [last - timedelta(days=k) for k in range(7) if last - timedelta(days=k) in days]
    return out, (last - timedelta(days=3), np.mean([days[d] for d in ds], 0))


def seas(days, lat, lon, normal, keep: Path):
    """Every sea's own numbers as measured: {id: {'year': [[day, difference, normal]], 'rank': ...}}, and what is kept of them for the
    next times in `keep` (the weeks and months that have gone from `days`)."""
    F = fit()
    try:
        had = json.loads(keep.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        had = {}
    over, (mid, newest) = _weeks(days)
    sea = np.isfinite(newest)
    whole = {}                                             # the months that are over, of all their days (or nearly)
    for d in days:
        whole.setdefault(f'{d:%Y%m}', []).append(d)
    last = max(days)
    whole = {ym: np.mean([days[d] for d in ds], 0) for ym, ds in whole.items() if ym < f'{last + timedelta(days=1):%Y%m}' and len(ds) >= 26}
    out, new = {}, {}
    for s in F['seas']:
        w = weight(s['box'], lat, lon, sea)
        k = had.get(s['id'], {})
        ours = {**k.get('weeks', {}), **{f'{d}': round(_mean(a, w), 2) for d, a in over.items() if _mean(a, w) is not None}}
        weeks = {**{d: v for d, v in s['weeks'] if d < min(ours, default=f'{mid}')}, **ours}      # (the fit's own, of sampled days, up to where ours begin)
        months = {**k.get('months', {}), **{ym: round(_mean(a, w), 2) for ym, a in whole.items()}}
        months = {ym: v for ym, v in months.items() if ym > F['last']}
        new[s['id']] = {'weeks': {d: v for d, v in ours.items() if d >= f'{last - timedelta(days=400)}'}, 'months': months}
        a = round(_mean(newest, w), 2)
        line = [(d, v) for d, v in sorted(weeks.items()) if f'{last - timedelta(days=372)}' <= d <= f'{mid - timedelta(days=5)}'] + [(f'{mid}', a)]
        of = lambda d, w=w: round(_mean(normal(date.fromisoformat(d)), w), 2)                          # noqa: E731
        out[s['id']] = {'year': [[d, v, of(d)] for d, v in line], 'rank': rank(s['months'], months), 'w': w}
    keep.parent.mkdir(parents=True, exist_ok=True)
    tmp = keep.with_suffix('.tmp')
    tmp.write_text(json.dumps(new), encoding='utf-8')
    tmp.replace(keep)
    return out, (mid, newest)


def rank(before, since):
    """Where the newest whole month stands among the same months of all the years, or None: not among the three at either end.
    `before`: {'from': the first month, 'v': [its differences from normal, a month each]}; `since`: {month: difference}."""
    all_ = {_month(before['from'], i): v for i, v in enumerate(before['v']) if v is not None}
    all_.update(since)
    ym = max(all_)
    same = [v for m, v in all_.items() if m[4:] == ym[4:]]
    warmer, colder = sum(v > all_[ym] for v in same), sum(v < all_[ym] for v in same)
    if len(same) < 20 or min(warmer, colder) > 2:
        return None
    return {'ym': ym, 'place': 1 + min(warmer, colder), 'warm': warmer <= colder, 'since': int(before['from'][:4])}


def forecast(init, models, week, today: date):
    """The months after the models' start that are not under way yet: [(month, how far from normal, how far off that may be, k)].
    `models`: {month: the NMME's average}, `week`: (the middle day, the map) of the newest seven days."""
    mid, newest = week
    first = date(int(init[:4]), int(init[4:6]), 1)
    (a, b), later = _share((mid - first).days)
    sea, start = np.isfinite(newest), filled(newest) - level(mid)
    out = []
    for k in range(1, a.shape[0] + 1):
        ym = _month(init, k)
        if ym not in models or ym <= f'{today:%Y%m}':
            continue
        L = level(_mid(ym))
        v = L + _fine(a[k - 1], *L.shape) * start + _fine(b[k - 1], *L.shape) * (open_sea(np.array(models[ym], float), sea) - L)
        s = _fine(_spread(int(ym[4:]) - 1, k), *L.shape) * later[k - 1]
        out.append((ym, np.where(sea, v, np.nan), np.where(sea, s, np.nan), k, float(later[k - 1])))
    return out


def _normal_of(ym, normal):
    y, m = int(ym[:4]), int(ym[4:6])
    return np.mean([normal(date(y, m, d)) for d in (2, 6, 10, 14, 18, 22, 26, 30 if m != 2 else 28)], 0)


def outlook(init, days, models, normal, lat, lon, today: date, keep: Path):
    """What the page shows: the eight weeks measured and the months forecast as maps, every sea's own numbers, and the record.
    `days`: {day: difference from normal}, `normal`: a day's normal, deg C."""
    if not days or not models:
        return None
    F, last = fit(), max(days)
    mine, week = seas(days, lat, lon, normal, keep)
    sea, frames = np.isfinite(week[1]), []
    for n in range(7, -1, -1):
        d1 = last - timedelta(days=7 * n)
        ds = [d1 - timedelta(days=k) for k in range(7) if d1 - timedelta(days=k) in days]
        if len(ds) >= 5:
            a = np.mean([days[d] for d in ds], 0)
            frames.append({'kind': 'obs', 'from': f'{d1 - timedelta(days=6)}', 'to': f'{d1}', 'a': enc(np.clip(a, *RANGE), *RANGE),
                           'b': enc(filled(a + normal(d1 - timedelta(days=3))), *WATER)})
    ms = forecast(init, models, week, today)
    if not ms:
        return None
    seas_ = []
    for s in F['seas']:
        w, months = mine[s['id']]['w'], []
        for ym, v, _, k, later in ms:
            i = int(ym[4:]) - 1
            months.append({'ym': ym, 'v': round(_mean(v, w), 2), 'n': round(_mean(_normal_of(ym, normal), w), 2), 'sd': round(s['sd'][i][k - 1] * later, 2),
                           'hit': s['hit'][i][k - 1], 'base': s['base'][i][k - 1]})
        y, d, line = mine[s['id']]['year'], None, []
        d, end = date.fromisoformat(y[0][0]), _mid(_month(ms[-1][0], 0)) + timedelta(days=16)
        while d <= end:
            line.append([f'{d}', round(_mean(normal(d), w), 2)])
            d += timedelta(days=7)
        seas_.append({'id': s['id'], 'box': s['box'], 'year': y, 'normal': line, 'months': months, 'rank': mine[s['id']]['rank']})
    for ym, v, sd, *_ in ms:
        frames.append({'kind': 'fcst', 'month': ym, 'a': enc(np.clip(v, *RANGE), *RANGE), 'b': enc(filled(v + np.where(sea, _normal_of(ym, normal), np.nan)), *WATER),
                       'sd': enc(filled(sd), *SPREAD)})
    return {'range': list(RANGE), 'abs': list(WATER), 'spread': list(SPREAD), 'frames': frames, 'seas': seas_, 'record': F['record']}
