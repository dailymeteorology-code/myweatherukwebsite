"""The lightning already seen when a run begins, in the first two of its maps (23 December 2026).

The models do not know which showers are sparking now. The strikes of the last three hours do: carried on with the wind they say a good
deal about the next hour and a half, and something about the hours from there to four and a half hours on. After that they added
nothing on the archived runs, so the later maps go without. Over the first twelve hours of 90 archived runs, hour by hour (1,050 times, 465
of them with strikes to go by), each week judged by numbers fitted without it, log skill rose from 0.35 to 0.46 for the hour and a half to
come and from 0.36 to 0.39 for the three hours after that.

A storm that is sparking where no lightning was expected counts for more than one where it was: of the places within a dozen km of a
strike in the last hour, 18 in 100 had more within 40 km in the next hour and a half even where the forecast had said less than 1 %.

Only what is still to come counts. The three hours round a run's own time began an hour and a half before it, and for part of 23 December
2026 a strike in that hour and a half stood as a near-certain disc 80 km across on the first map, and so on its whole day: large patches
of high risk where the lightning was already over. A strike seen is a reason to expect more, and no longer a forecast of itself.

Hyper-Short, which starts again every quarter of an hour, uses the same numbers for all its times up to four and a half hours: `numbers`.

Where the strikes cannot be had, or a network was silent, nothing is held back on their account. All numbers are in nova3_combine.json,
`seen`, from fit3/within40.py.
"""
from __future__ import annotations

import json
import os
from datetime import datetime, timedelta, timezone

import numpy as np
from pyproj import Transformer
from scipy import ndimage

from .io_aws import get, log

SITE = os.environ.get('NOVA_LIGHTNING', 'https://myweatheruk.com/api/lightning')      # on the site's own server: its own port (nova/nightly/)
CELL = 8.0                                                # km: the lattice the numbers were fitted on
PAD = 40                                                  # of its cells round the map, for what is still on its way in
HOURS = 3
LEADS = (0, 3)
COEF = ('const', 'p', 'fresh', 'near', 'wide', 'low_near', 'low_wide', 'top')
NETWORKS = {'uk': ('metoffice', 'blitzortung'), 'europe': ('blitzortung',), 'storm': ('blitzortung',)}      # the site's regions: `storm` is all of Europe's map


def site_strikes(t0, t1, region='uk'):
    """Every strike both networks recorded from t0 to t1, each flash once: (n, 3) of time (s), latitude, longitude."""
    rows, a = [], t0
    while a < t1:                                         # the service gives a week at a time, and no more than 300,000 at once: Europe has that many in some summer days
        b = min(a + (timedelta(days=7) if region == 'uk' else timedelta(hours=1)), t1)
        j = json.loads(get(f'{SITE}/strikes?from={int(a.timestamp() * 1000)}&to={int(b.timestamp() * 1000)}&region={region}&uk=all', tries=3))
        if j.get('thinned'):
            raise RuntimeError('the service left strikes out')
        rows.append(np.asarray(j['strikes'], np.float64).reshape(-1, len(j['fields']))[:, :3])
        a = b
    s = np.concatenate(rows) if rows else np.zeros((0, 3))
    s[:, 0] /= 1000.0
    return s


def silent(region='uk'):
    """The networks that are not being heard at the moment."""
    f = json.loads(get(f'{SITE}/summary?uk=all', tries=3))['feeds']
    return [n for n in NETWORKS[region] if f.get(n, {}).get('status') != 'live']


def before(init, region='uk', extra_min=0):
    """The strikes of the three hours before a run (and, with `extra_min`, of the minutes after it that have passed by now):
    {'strikes', 'whole': no network was silent}, or None."""
    try:
        s = site_strikes(init - timedelta(hours=HOURS), init + timedelta(minutes=extra_min), region)
        now = datetime.now(timezone.utc)
        off = silent(region) if now - init < timedelta(hours=3) else []           # of an older run the record is what it is
    except Exception as e:
        log(f'  the strikes before the run could not be had: {type(e).__name__}: {e}')
        return None
    if off:
        log(f'  not heard at the moment: {", ".join(off)}')
    return {'strikes': s[s[:, 0] < init.timestamp() + 60 * extra_min], 'whole': not off}


def numbers(spec, minutes):
    """The numbers for a map `minutes` after a start: those of T+0 and T+3 h by where the middle of what is still to come of its three
    hours lies, and nothing any more by four and a half hours. The constant also counts how much of the three hours that is: T+0's was
    fitted to the hour and a half still to come, half of the three."""
    past = max(0, 90 - minutes)
    mid = (max(0, minutes - 90) + minutes + 90) / 2
    a, b = spec['maps']['0'], spec['maps']['3']
    u, v = (float(np.clip(x, 0, 1)) for x in ((mid / 60 - a['carry_h']) / (b['carry_h'] - a['carry_h']), (mid - 60 * b['carry_h']) / 90))
    k = {n: (a[n] * (1 - u) + b[n] * u) * (1 - v) + v * (n in ('p', 'top')) for n in COEF}
    k['const'] += (np.log(2) * (1 - u) + np.log((180 - past) / 180)) * (1 - v)
    return {**k, 'carry_h': mid / 60}


def signs(count, spec):
    """What is made of the strikes: count(j), for each of the spans of age in `ages_min`, the cells (CELL km) that have had lightning.
    -> {'fresh', 'near', 'wide'}: how many such cells lie about, in all and in the last quarter of an hour, on a log scale."""
    c = [np.minimum(count(j), 1) for j in range(len(spec['ages_min']))]
    about = lambda a, km: ndimage.gaussian_filter(a, km / CELL, mode='constant', truncate=3.0) * np.float32(2 * np.pi * (km / CELL) ** 2)        # noqa: E731
    lg = lambda a: np.log1p(np.maximum(a, 0) / spec['eps']).astype(np.float32)                                                                 # noqa: E731
    every, (close, far) = sum(np.float32(w) * a for w, a in zip(spec['weights'], c)), spec['spread_km']
    return {'fresh': lg(about(c[0], close)), 'near': lg(about(every, close)), 'wide': lg(about(every, far))}


def logit_of(x, M, k, spec, expected=None):
    """The equation: x, the logit of the chance without the strikes; M, `signs` on the same places. expected: the logit that says how far
    lightning was expected there, where that is not x itself (an hour's chance is less than the three hours', hourly.py)."""
    low = np.clip((spec['low']['from'] - (x if expected is None else expected)) / spec['low']['over'], 0, 1)         # lightning that was not expected counts for more
    z = k['const'] + k['p'] * x + k['fresh'] * M['fresh'] + (k['near'] + k['low_near'] * low) * M['near'] + (k['wide'] + k['low_wide'] * low) * M['wide']
    if 'any' in k:                                                             # whether there was any about at all, beside how much (the hours' maps)
        z = z + (k['any'] + k['low_any'] * low) * (1 - np.exp(-M['wide'] / spec['fills']))
    t = spec['top_from']
    return np.where(z > t, t + k['top'] * (z - t), z)


def maps(st, init, lead_h, grid, u, v, spec, by=None):
    """What the strikes say on the map of T+lead, carried there: `signs`. u, v: m/s. by: its numbers, from `numbers`, where it is not one
    of the Main Run's."""
    k = by or spec['maps'][str(int(lead_h))]
    to = Transformer.from_crs('EPSG:4326', grid.crs, always_xy=True)
    ny, nx = (int(np.ceil(n * grid.dx / 1000 / CELL)) + 2 * PAD for n in grid.shape)
    age, la, lo = init.timestamp() - st[:, 0], st[:, 1], st[:, 2]
    x, y = to.transform(lo, la)

    def cells(x, y, m):
        g = np.zeros((ny, nx), np.float32)
        i, j = np.floor((y[m] - grid.y0) / 1000 / CELL).astype(int) + PAD, np.floor((x[m] - grid.x0) / 1000 / CELL).astype(int) + PAD
        ok = (i >= 0) & (j >= 0) & (i < ny) & (j < nx)
        g[i[ok], j[ok]] = 1
        return g
    at = np.meshgrid((np.arange(grid.shape[0]) + .5) * grid.dx / 1000 / CELL - .5 + PAD, (np.arange(grid.shape[1]) + .5) * grid.dx / 1000 / CELL - .5 + PAD, indexing='ij')
    fine = lambda a: ndimage.map_coordinates(a, at, order=1, mode='nearest').astype(np.float32)        # noqa: E731
    i, j = (np.clip(np.floor((c - c0) / grid.dx).astype(int), 0, n - 1) for c, c0, n in ((y, grid.y0, grid.shape[0]), (x, grid.x0, grid.shape[1])))
    dt = age + 3600 * k['carry_h']
    x2, y2 = to.transform(lo + np.nan_to_num(u[i, j]) * dt / (111195 * np.cos(np.radians(la))), la + np.nan_to_num(v[i, j]) * dt / 111195)
    ages = [-1e9] + [60 * m for m in spec['ages_min']]
    return {n: fine(a) for n, a in signs(lambda q: cells(x2, y2, (age > ages[q]) & (age <= ages[q + 1])), spec).items()}


def chance(st, init, lead_h, grid, u, v, spec, near_of, by=None):
    """-> f(p): the chance within 40 km (and the one within 10) once the strikes seen are counted, from the equation's own p; or None where
    they have no say. near_of: turns a chance within 40 km into one within 10. by: see `maps`."""
    if st is None or not spec or not (by or str(int(lead_h)) in spec['maps']):
        return None
    M, k = maps(st['strikes'], init, lead_h, grid, u, v, spec, by), by or spec['maps'][str(int(lead_h))]

    def f(p):
        q = np.clip(np.nan_to_num(p), 1e-6, 1 - 1e-6)
        q = 1 / (1 + np.exp(-np.clip(logit_of(np.log(q / (1 - q)), M, k, spec), -30, 30)))
        if not st['whole']:                               # what a silent network did not hear is no sign of quiet
            q = np.maximum(q, np.nan_to_num(p))
        q = np.where(np.nan_to_num(p) > 0, q, 0)
        return np.asarray(q, np.float32), np.minimum(near_of(q), q).astype(np.float32)
    return f
