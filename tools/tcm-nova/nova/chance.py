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


def day_hours(valid, init, reach=None):
    """How many hours of each UK day every time stands for: {date: {position in `valid`: hours}}. A time speaks for the hour and a half
    on either side of it, so midnight's belongs half to each day; nothing before the run began counts. reach: the minutes before and after
    each time, where they are others (the runs made hour by hour, hourly.py)."""
    out = {}
    for i, v in enumerate(valid):
        before, after = reach[i] if reach else (MINUTES, MINUTES)
        a, b = max(v - timedelta(minutes=before), init), v + timedelta(minutes=after)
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


class Day:
    """A day's chances put together one time after another, in any order: `add` each time's maps with the hours it stands for, then `maps`.
    spec: the fitted numbers ({'thunder': .., 'within_10km': ..})."""

    def __init__(s, spec=None):
        s.spec, s.n, s.near, s.sums, s.top, s.on = spec or {}, 0, 0, {}, {}, False

    def add(s, f, hours):
        p = np.asarray(f['p_thunder'], np.float32)
        q, r = np.nan_to_num(p), rate(p) * hours
        s.n, s.on = s.n + 1, s.on | np.isfinite(p)

        def more(k, a):
            s.sums[k] = s.sums.get(k, 0) + a

        def most(k, a):
            s.top[k] = np.maximum(s.top.get(k, 0), np.nan_to_num(a))
        more('p_thunder', r)
        most('p_thunder', q)
        if f.get('p_lightning') is not None:
            s.near += 1
            most('p_lightning', f['p_lightning'])
        for k in OF_STORMS:
            if f.get(k) is not None:
                more(k, r * np.clip(np.nan_to_num(f[k]) / np.maximum(q, 1e-6), 0, 1))
                most(k, f[k])
        for k in ALONE:
            if f.get(k) is not None:
                more(k, rate(f[k]) * hours)
                most(k, f[k])
        if f.get('p_severe') is not None:
            most('p_severe', f['p_severe'])

    def maps(s):
        """-> {field: map}, for those of FIELDS the times have."""
        if not s.n:
            return {}
        k = s.spec.get('thunder') or DAY
        whole = lambda f: np.maximum(_of_rate(s.sums[f] / 3.0, k), s.top[f]).astype(np.float32)          # noqa: E731
        out = {'p_thunder': whole('p_thunder')}
        tot = np.maximum(s.sums['p_thunder'], 1e-9)
        if s.near == s.n:
            p = np.maximum(_of_rate(tot / 3.0, s.spec.get('within_10km') or NEAR_DAY), s.top['p_lightning'])
            out['p_lightning'] = np.minimum(p, out['p_thunder']).astype(np.float32)
        for f in OF_STORMS:                               # the share of the day's storms that bring it, the stormiest hours counting most
            if f in s.sums:
                out[f] = np.maximum(out['p_thunder'] * (s.sums[f] / tot), s.top[f]).astype(np.float32)   # never below its likeliest time
        out.update({f: whole(f) for f in ALONE if f in s.sums})
        if 'p_severe' in s.top:
            top = s.top['p_severe'].astype(np.float32)
            out['p_severe'] = np.maximum(DG.severe(out), top).astype(np.float32) if all(q in out for q in ('p_hail', 'p_wind_damaging', 'p_tornado_env')) else top
        if not s.on.all():                                # off the models' map: nothing to say
            out = {f: np.where(s.on, a, np.nan).astype(np.float32) for f, a in out.items()}
        return out


def whole_day(read, hours, spec=None):
    """A day's chances from its times. read(i, field) -> that map or None; hours: {i: hours}, as day_hours gives them; spec: the fitted
    numbers. -> {field: map}, for those of FIELDS the times have."""
    d = Day(spec)
    for i in sorted(hours):
        f = {k: a for k in FIELDS if (a := read(i, k)) is not None}
        if 'p_thunder' in f:
            d.add(f, hours[i])
    return d.maps()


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
