"""The lightning already seen when a run begins, in the first two of its maps (23 December 2026).

The models do not know which showers are sparking now. The strikes of the last three hours do: carried on with the wind they say a good
deal about the next hour and a half, and something about the hours from there to four and a half hours on. After that they added
nothing on the archived runs, so the later maps go without. On 90 runs, each week judged by numbers fitted without it, log skill rose
from 0.35 to 0.65 for a run's own time (half of which is past by then) and from 0.30 to 0.34 three hours on.

For the run's own time the map also counts what has come: its three hours began an hour and a half before the run. A lone strike there
counts for 39 %, not for certain, since one now and then is a stray fix; four of them for 86 %.

Where the strikes cannot be had, or a network was silent, nothing is held back on their account. All numbers are in nova3_combine.json,
`seen`, from fit3/within40.py.
"""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone

import numpy as np
from pyproj import Transformer
from scipy import ndimage

from .io_aws import get, log

SITE = 'https://myweatheruk.com/api/lightning'
CELL = 8.0                                                # km: the lattice the numbers were fitted on
PAD = 40                                                  # of its cells round the map, for what is still on its way in
HOURS = 3
LEADS = (0, 3)
NETWORKS = {'uk': ('metoffice', 'blitzortung'), 'europe': ('blitzortung',)}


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


def before(init, region='uk'):
    """The strikes of the three hours before a run: {'strikes', 'whole': no network was silent}, or None."""
    try:
        s = site_strikes(init - timedelta(hours=HOURS), init, region)
        now = datetime.now(timezone.utc)
        off = silent(region) if now - init < timedelta(hours=3) else []           # of an older run the record is what it is
    except Exception as e:
        log(f'  the strikes before the run could not be had: {type(e).__name__}: {e}')
        return None
    if off:
        log(f'  not heard at the moment: {", ".join(off)}')
    return {'strikes': s[s[:, 0] < init.timestamp()], 'whole': not off}


def _disc(full, none):
    """A soft-edged disc on the lattice: 1 up to `full` km from its middle, 0 from `none` km."""
    n = int(none // CELL) + 1
    y, x = np.mgrid[-n:n + 1, -n:n + 1]
    return np.clip((none - np.hypot(y, x) * CELL) / (none - full), 0, 1)


def maps(st, init, lead_h, grid, u, v, spec):
    """What the strikes say on the map of T+lead: {'near', 'wide': how much of the ground about has lightning once they are carried
    there; 'past40', 'past10': how many came within 40 and 10 km in the hour and a half before the run (T+0 only)}. u, v: m/s."""
    k = spec['maps'][str(int(lead_h))]
    to = Transformer.from_crs('EPSG:4326', grid.crs, always_xy=True)
    ny, nx = (int(np.ceil(n * grid.dx / 1000 / CELL)) + 2 * PAD for n in grid.shape)
    age, la, lo = init.timestamp() - st[:, 0], st[:, 1], st[:, 2]
    x, y = to.transform(lo, la)

    def cells(x, y, m, count=False):
        g = np.zeros((ny, nx), np.float32)
        i, j = np.floor((y[m] - grid.y0) / 1000 / CELL).astype(int) + PAD, np.floor((x[m] - grid.x0) / 1000 / CELL).astype(int) + PAD
        ok = (i >= 0) & (j >= 0) & (i < ny) & (j < nx)
        np.add.at(g, (i[ok], j[ok]), 1)
        return g if count else np.minimum(g, 1)
    at = np.meshgrid((np.arange(grid.shape[0]) + .5) * grid.dx / 1000 / CELL - .5 + PAD, (np.arange(grid.shape[1]) + .5) * grid.dx / 1000 / CELL - .5 + PAD, indexing='ij')
    fine = lambda a: ndimage.map_coordinates(a, at, order=1, mode='nearest').astype(np.float32)        # noqa: E731
    i, j = (np.clip(np.floor((c - c0) / grid.dx).astype(int), 0, n - 1) for c, c0, n in ((y, grid.y0, grid.shape[0]), (x, grid.x0, grid.shape[1])))
    dt = age + 3600 * k['carry_h']
    x2, y2 = to.transform(lo + np.nan_to_num(u[i, j]) * dt / (111195 * np.cos(np.radians(la))), la + np.nan_to_num(v[i, j]) * dt / 111195)
    c = np.minimum(sum(w * cells(x2, y2, (age > 3600 * h) & (age <= 3600 * (h + 1))) for h, w in enumerate(spec['hours'])), 1)
    out = {n: fine(ndimage.gaussian_filter(c, km / CELL, mode='constant')) for n, km in zip(('near', 'wide'), spec['spread_km'])}
    if lead_h == 0:
        m = age <= 60 * spec['past']['minutes']
        n = cells(x, y, m, count=True)
        out.update(past40=fine(ndimage.convolve(n, _disc(34, 46), mode='constant')), past10=fine(ndimage.convolve(n, _disc(6, 14), mode='constant')))
    return out


def chance(st, init, lead_h, grid, u, v, spec, near_of):
    """-> f(p): the chance within 40 km (and the one within 10) once the strikes seen are counted, from the equation's own p; or None where
    they have no say. near_of: turns a chance within 40 km into one within 10."""
    if st is None or not spec or str(int(lead_h)) not in spec['maps']:
        return None
    M, k = maps(st['strikes'], init, lead_h, grid, u, v, spec), spec['maps'][str(int(lead_h))]
    z0 = k['const'] + sum(k[n] * np.log1p(M[n] / e) for n, e in zip(('near', 'wide'), spec['eps']))
    top = spec['top']

    def f(p):
        q = np.clip(np.nan_to_num(p), 1e-6, 1 - 1e-6)
        z = z0 + k['p'] * np.log(q / (1 - q))
        z = np.where(z > top['from'], top['from'] + top['slope'] * (z - top['from']), z)
        q = 1 / (1 + np.exp(-np.clip(z, -30, 30)))
        if not st['whole']:                               # what a silent network did not hear is no sign of quiet
            q = np.maximum(q, np.nan_to_num(p))
        q, r = np.where(np.nan_to_num(p) > 0, q, 0), near_of(q)
        if 'past40' in M:
            a = spec['past']['per_strike']
            q, r = (1 - (1 - c) * np.exp(-a * M[n]) for c, n in ((q, 'past40'), (r, 'past10')))
        return np.asarray(q, np.float32), np.minimum(r, q).astype(np.float32)
    return f
