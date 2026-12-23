"""What a chance means, the same on every map of TCM NOVA, the UK's and Europe's (23 December 2026).

A time's map: the chance of lightning within 40 km (25 miles) of the place in the three hours round that time. A day's map: within
40 km at any time of that day (UK time). "Lightning": within 10 km. It stays put however far ahead the map is. Only what is still to come
when the run begins counts. The levels of the risk map are worked out from this chance and that of a severe storm, by the site and the
server alike, from one table: src/lib/stormRisk.js.

Until then a map three hours ahead spoke of 11 km round the place and one four days ahead of 44 km, and a day's map was only its
likeliest three hours: days with hundreds of strikes read 1 to 12 %, below the levels they were drawn in.

From the hours to the day: if lightning came at random through the hours, the chances would add up as rates, -log(1 - p). It keeps to
its places, so they add up to a little less: 1 - exp(-exp(a) * rate ** b), with a and b from the archived runs, each week judged by
numbers fitted without it (fit3/within40.py; nova3_combine.json, `day`).
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import numpy as np

from . import dangers as DG

KM, NEAR_KM, MINUTES = 40.0, 10.0, 90
LONDON = ZoneInfo('Europe/London')
DAY = {'a': -0.18, 'b': 1.087}                            # used where the fitted file has none
NEAR_DAY = {'a': -1.457, 'b': 1.326}
MEANS = ('The chance of lightning within 40 km (25 miles) of a place in the three hours round the time of the map; on a whole-day map, at any time of '
         'that day. "Lightning": within 10 km. Only what is still to come when the run is made counts.')
# what a storm brings: its share of the storms, not a chance of its own; and the chances that stand by themselves
OF_STORMS = ('p_hail', 'p_hail_sig', 'p_wind_damaging', 'p_downburst', 'p_supercell', 'p_tornado_env', 'p_training')
ALONE = ('p_hail_any', 'p_heavy_rain', 'p_air', 'p_ens')
FIELDS = ('p_thunder', 'p_lightning') + OF_STORMS + ALONE + ('p_severe',)


def day_of(t):
    return t.astimezone(LONDON).date()


def day_hours(valid, init):
    """How many hours of each UK day every time stands for: {date: {position in `valid`: hours}}. A time speaks for the hour and a half
    on either side of it, so midnight's belongs half to each day; nothing before the run began counts."""
    out = {}
    for i, v in enumerate(valid):
        a, b = max(v - timedelta(minutes=MINUTES), init), v + timedelta(minutes=MINUTES)
        d = day_of(a)
        while a < b:
            n = d + timedelta(days=1)
            end = min(b, datetime(n.year, n.month, n.day, tzinfo=LONDON).astimezone(timezone.utc))
            if end > a:
                out.setdefault(d, {})[i] = (end - a).total_seconds() / 3600
            a, d = end, n
    return out


def rate(p):
    return -np.log1p(-np.clip(np.nan_to_num(p), 0, 0.9999))


def together(ps, hours, k=None):
    """The chance at any time in the hours the maps `ps` stand for; never below the likeliest of them."""
    k = k or DAY
    lam = sum(rate(p) * (h / 3.0) for p, h in zip(ps, hours))
    return np.maximum(_of_rate(lam, k), np.nanmax(np.stack([np.nan_to_num(p) for p in ps]), 0)).astype(np.float32)


def _of_rate(lam, k):
    with np.errstate(divide='ignore'):
        return np.where(lam > 1e-7, -np.expm1(-np.exp(np.clip(k['a'] + k['b'] * np.log(np.maximum(lam, 1e-7)), -30, 5))), 0.0)


def highest(maps):
    """The highest of several maps, some of which may be missing; 0 where none says anything."""
    return np.max([np.nan_to_num(a) for a in maps if a is not None], 0).astype(np.float32)


def whole_day(read, hours, spec=None):
    """A day's chances from its times. read(i, field) -> that map or None; hours: {i: hours}, as day_hours gives them; spec: the fitted
    numbers ({'thunder': .., 'within_10km': ..}). -> {field: map}, for those of FIELDS the times have."""
    spec = spec or {}
    ids = [i for i in sorted(hours) if read(i, 'p_thunder') is not None]
    if not ids:
        return {}
    w = [hours[i] for i in ids]
    ps = [np.asarray(read(i, 'p_thunder'), np.float32) for i in ids]
    out = {'p_thunder': together(ps, w, spec.get('thunder'))}
    lam = [rate(p) * h for p, h in zip(ps, w)]
    tot = np.maximum(sum(lam), 1e-9)
    near = [read(i, 'p_lightning') for i in ids]
    if all(a is not None for a in near):
        p = np.maximum(_of_rate(tot / 3.0, spec.get('within_10km') or NEAR_DAY), np.max([np.nan_to_num(a) for a in near], 0))
        out['p_lightning'] = np.minimum(p, out['p_thunder']).astype(np.float32)
    for f in OF_STORMS:                                   # the share of the day's storms that bring it, the stormiest hours counting most
        a = [read(i, f) for i in ids]
        if any(x is not None for x in a):
            s = sum(q * np.clip(np.nan_to_num(x) / np.maximum(np.nan_to_num(p), 1e-6), 0, 1) for q, x, p in zip(lam, a, ps) if x is not None) / tot
            out[f] = np.maximum(out['p_thunder'] * s, highest(a)).astype(np.float32)        # never below its likeliest time
    for f in ALONE:
        a = [(read(i, f), hours[i]) for i in ids]
        a = [(x, h) for x, h in a if x is not None]
        if a:
            out[f] = together([x for x, _ in a], [h for _, h in a], spec.get('thunder'))
    if 'p_severe' in out or read(ids[0], 'p_severe') is not None:
        top = highest([read(i, 'p_severe') for i in ids])
        out['p_severe'] = np.maximum(DG.severe(out), top).astype(np.float32) if all(k in out for k in ('p_hail', 'p_wind_damaging', 'p_tornado_env')) else top
    off = ~np.isfinite(np.stack(ps)).any(0)               # off the models' map: nothing to say
    if off.any():
        for f in out:
            out[f] = np.where(off, np.nan, out[f]).astype(np.float32)
    return out


def within_25km(p, near):
    """The chance within 25 km, about the size of the cells the number of strikes was learned from, between those within 40 and 10 km."""
    p, near = np.nan_to_num(p), np.nan_to_num(near)
    return np.where(near > 0, near * (p / np.maximum(near, 1e-9)) ** 0.66, 0)


def agreement(each, lead_h):
    """How far apart the models are, and how sure that makes the forecast: the spread of their own chances (0 to about 0.5), and
    1 where they agree, falling to nothing at a spread of 0.3 and a little with every day ahead. -> (uncertainty, confidence)."""
    v = np.stack([np.asarray(a, np.float32) for a in each])
    with np.errstate(invalid='ignore'):
        n = np.isfinite(v).sum(0)
        sp = np.where(n > 0, np.nanstd(np.where(n > 0, v, 0), 0), np.nan)
    return sp.astype(np.float32), (np.clip(1 - sp / 0.3, 0, 1) * (1 - 0.003 * lead_h)).astype(np.float32)
