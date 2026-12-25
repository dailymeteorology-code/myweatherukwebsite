"""The weather at any place on land in the world, for the Location page (25 Dec 2026, the user: "extend the location weather
forecast to 10 days, make it so you can search any location in the world").

    late   the days no run of the Met Office Global reaches, 7 to 11 days on, everywhere: ECMWF's two ensembles, the IFS's
           and the AIFS's, 25 forecasts of each. This far out one forecast is one of many that could happen, so what is kept is
           the middle of the fifty, the range most of them fall in, and how many of them bring rain.

        python -m mdata.world late [2026-12-25T12:00Z]        (without a run: the newest whole one, if it is not made yet)

A cube is laid out for one read a place, as mdata/point.py's are: <DATA>/world/<kind>/<run>/
    index.i32      the grid's cells, row by row from the north-west: the place of each in the cube, -1 for one not kept (open sea)
    cube.u8        a cell after another: a head of 4 bytes (int8 the base of its temperatures in C, uint8 per cent land, int16 the
                   model's height in m), then a byte for each [variable][step]
    manifest.json  the run, its steps, the hours each covers, the grid, the variables and how their bytes read

Temperatures are kept in quarters of a degree above the cell's own base, so that the poles and the deserts keep the same detail.
"""
from __future__ import annotations

import concurrent.futures as cf
import os
import shutil
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np

from .common import DATA, encode, write_json
from .models import ECM_HOSTS, VARIABLES, _utc

from nova.io_aws import decode_grib, ecmwf_index, exists, get                     # noqa: E402

WORLD = DATA / 'world'
LAND = Path(__file__).with_name('world_land.npz')
HEAD = 4
LAPSE = 0.0065                                               # C a metre: how much colder higher ground is
MPH = 2.236936
REL = {'rel': 0.25, 'unit': '°C'}
PCT = {'lo': 0, 'hi': 254, 'scale': 'lin', 'unit': '%'}       # a chance or a share: the byte is the percentage
of = lambda v: {k: VARIABLES[v].get(k) or 'lin' if k == 'scale' else VARIABLES[v][k] for k in ('lo', 'hi', 'scale', 'unit')}   # noqa: E731


# ── ECMWF's 0.25 degree grid: 721 rows from 90 N, 1440 columns from 180 W ────────────────────────────────────────────
NY25, NX25 = 721, 1440
GRID25 = {'ny': NY25, 'nx': NX25, 'lat0': 90.0, 'dlat': -0.25, 'lon0': -180.0, 'dlon': 0.25}


def _round(b):
    """The cells of b and the eight round each of them (the date line joins up; the poles do not)."""
    out = b.copy()
    for dy in (-1, 0, 1):
        s = np.zeros_like(b)
        s[max(0, dy):b.shape[0] + min(0, dy)] = b[max(0, -dy):b.shape[0] - max(0, dy)]
        for dx in (-1, 0, 1):
            out |= np.roll(s, dx, 1)
    return out


def land25():
    """Per cent of land in each 0.25 degree cell, from the finer grid's (mdata/world_land.py)."""
    a = np.load(LAND)['land'].astype(np.float32)
    la = -89.953125 + np.arange(a.shape[0]) * 0.09375
    lo = -179.9296875 + np.arange(a.shape[1]) * 0.140625
    r = np.rint((90 - la) / 0.25).astype(int).clip(0, NY25 - 1)
    c = np.rint((lo + 180) / 0.25).astype(int) % NX25
    rr, cc = np.broadcast_to(r[:, None], a.shape), np.broadcast_to(c[None], a.shape)
    s, n = np.zeros((NY25, NX25)), np.zeros((NY25, NX25))
    np.add.at(s, (rr, cc), a)
    np.add.at(n, (rr, cc), 1)
    m = s / np.maximum(n, 1)
    return np.where((m > 0) & (m < 1), 1, np.rint(m)).astype(np.uint8)


def cells25():
    """The cells kept: land, and one round it, so that the four round any place on land are there. Flat indices, ascending."""
    return np.flatnonzero(_round(land25() > 0))


# ── reading ECMWF's ensembles, a member's field at a time ────────────────────────────────────────────────────────────
class Ens:
    """One ensemble of ECMWF's open data. A step's file holds every member's fields in no order, so each is a read of its own."""

    def __init__(self, name, path, stem, single):
        self.name, self.path, self.stem, self.single = name, path, stem, single
        self._ix = {}

    def base(self, run, h, host, path=None, stem=None):
        return f'{host}/{run:%Y%m%d}/{run:%H}z/{path or self.path}/{run:%Y%m%d%H}0000-{h}h-{stem or self.stem}'

    def there(self, run, h):
        return any(exists(self.base(run, h, host) + '.index') for host in ECM_HOSTS)

    def index(self, run, h, path=None, stem=None):
        key = (run, h, path)
        if key not in self._ix:
            last = None
            for host in ECM_HOSTS:
                try:
                    rows = ecmwf_index(get(self.base(run, h, host, path, stem) + '.index', tries=2, timeout=20).decode())
                    self._ix[key] = {(r['param'], int(r.get('number') or 0)): (r['_offset'], r['_length'])
                                     for r in rows if r.get('levtype') == 'sfc'}
                    break
                except Exception as e:
                    last = e
            else:
                raise FileNotFoundError(f'{self.name} {run:%d %HZ} T+{h}: {last}')
        return self._ix[key]

    def read(self, run, h, param, number, path=None, stem=None):
        from .job import wait_turn
        a, n = self.index(run, h, path, stem)[(param, number)]
        wait_turn()
        last = None
        for host in ECM_HOSTS:
            try:
                return get(self.base(run, h, host, path, stem) + '.grib2', (a, a + n - 1), tries=4, timeout=60)
            except Exception as e:
                last = e
        raise RuntimeError(f'{self.name} T+{h} {param} {number}: {last}')


IFS = Ens('ifs', 'ifs/0p25/enfo', 'enfo-ef', ('ifs/0p25/oper', 'oper-fc'))
AIFS = Ens('aifs', 'aifs-ens/0p25/enfo', 'enfo-pf', ('aifs-single/0p25/oper', 'oper-fc'))


def grid_values(msg, cells):
    """A GRIB message's values at the cells (rows from 90 N, columns from 180 W), and its units."""
    a, meta = decode_grib(msg)
    if a.shape != (NY25, NX25) or meta['latitudeOfFirstGridPointInDegrees'] != 90:
        raise ValueError(f'unexpected grid {a.shape} from {meta["latitudeOfFirstGridPointInDegrees"]}')
    shift = int(round((meta['longitudeOfFirstGridPointInDegrees'] + 180) / 0.25)) % NX25
    if shift:
        a = np.roll(a, shift, 1)
    return a.ravel()[cells], meta.get('units', '')


def heights25(run):
    """The two models' ground at each cell (m), read once: { ifs, aifs }, and the IFS's own land (0 to 1)."""
    f = WORLD / 'ground25.npz'
    if f.exists():
        z = np.load(f)
        return z['ifs'], z['aifs'], z['lsm']
    every = np.arange(NY25 * NX25)
    out = []
    for ens, p in ((IFS, 'z'), (AIFS, 'z'), (IFS, 'lsm')):
        v, _ = grid_values(ens.read(run, 0, p, 0, *ens.single), every)
        out.append(v / 9.80665 if p == 'z' else v)
    f.parent.mkdir(parents=True, exist_ok=True)
    tmp = f.with_suffix('.tmp.npz')
    np.savez_compressed(tmp, ifs=np.rint(out[0]).astype(np.int16), aifs=np.rint(out[1]).astype(np.int16), lsm=out[2].astype(np.float32))
    os.replace(tmp, f)
    z = np.load(f)
    return z['ifs'], z['aifs'], z['lsm']


# ── days 7 to 11 ────────────────────────────────────────────────────────────────────────────────────────────────────
LATE_STEPS = list(range(156, 277, 6))
LATE_KEEP = 2
# how many forecasts of each ensemble: enough for the middle and the range of what matters most, fewer for the rest (a step is
# about 80 MB). The members are drawn at random by ECMWF, so the first few are as good as any others.
LATE_IFS = {'2t': 20, 'mx2t6': 20, 'mn2t6': 20, 'tp': 25, 'sf': 8, '10u': 8, '10v': 8, '10fg': 8, 'tcc': 8, '2d': 8, 'msl': 4}
LATE_AIFS = {'2t': 25, 'tp': 25}
# mm in 6 and in 12 hours: rain you would notice. Against what fell at 67 places in the UK on days 8 and 10 (runs from December
# 2025 on), the forecasts have as many days of 0.2 mm or more as there were (72 in 100), so their share is taken as it is.
WET6, WET12 = 0.2, 0.2
LATE_VARS = {
    't2': REL, 'tmax_step': REL, 'tmin_step': REL, 'tmax_lo': REL, 'tmax_hi': REL, 'tmin_lo': REL, 'tmin_hi': REL,
    'precip_step': of('precip_step'), 'precip_hi': of('precip_step'), 'p_rain': PCT, 'p_rain12': PCT, 'snow_share': PCT,
    'wind10': of('wind10'), 'gust10': of('gust10'), 'wdir10': of('wdir10'), 'rh2': of('rh2'), 'tcc': of('tcc'), 'mslp': of('mslp'),
}


def newest_late(now=None):
    """The newest 00Z or 12Z of which both ensembles are out to the last step, or None."""
    t = (now or datetime.now(timezone.utc)).replace(minute=0, second=0, microsecond=0)
    t -= timedelta(hours=t.hour % 12)
    for k in range(4):
        run = t - timedelta(hours=12 * k)
        if IFS.there(run, LATE_STEPS[-1]) and AIFS.there(run, LATE_STEPS[-1]):
            return run
    return None


def rh_of(t, td):
    """Relative humidity (%) of air at t with the dew point td, both in C."""
    return np.clip(100 * np.exp(17.625 * td / (243.04 + td) - 17.625 * t / (243.04 + t)), 0, 100)


def day_parity(lon):
    """Whether a cell's Day and Night (06:00 to 18:00 and back, by the sun) begin nearest an odd or an even six hours of UTC:
    0 for 00 and 12 UTC, 1 for 06 and 18. The half-days rain is counted over end at those hours."""
    return (np.rint((6 - lon / 15) / 6).astype(int) % 2).astype(np.uint8)


def half_days(d6, d6b, wet12=WET12):
    """Rain over the twelve hours of two steps, from every forecast's amounts in each ((members, cells), mm): the middle amount
    shared between the two as they get it on average, the amount one forecast in ten passes, and the chance (%) of rain."""
    tot = d6 + d6b
    p = 100.0 * (tot >= wet12).mean(axis=0)
    mid, top = np.percentile(tot, [50, 90], axis=0)
    a, b = d6.mean(axis=0), d6b.mean(axis=0)
    with np.errstate(invalid='ignore', divide='ignore'):
        share = np.where(a + b > 0, a / (a + b), 0.5)
    mid = np.where(p >= 50, mid, 0.0)
    return mid * share, mid * (1 - share), top, p


class Rows:
    """The cube while it is made: a row of the kept cells for each variable and step, temperatures in hundredths of a degree until
    the coldest of each cell is known."""

    def __init__(self, order, steps, ncell):
        self.order, self.steps, self.n = order, steps, ncell
        self.temps = {v: np.full((len(steps), ncell), -32768, np.int16) for v, e in order.items() if 'rel' in e}
        self.bytes = {v: np.full((len(steps), ncell), 255, np.uint8) for v, e in order.items() if 'rel' not in e}

    def put(self, v, i, a, where=None):
        if v in self.temps:
            q = np.where(np.isfinite(a), np.rint(np.asarray(a) * 100), -32768).astype(np.int16)
            to = self.temps[v][i]
        else:
            q, to = encode(np.asarray(a, dtype=np.float32), self.order[v]), self.bytes[v][i]
        if where is None:
            to[:] = q
        else:
            to[where] = q[where]


def write_cube(folder, rows, cells, grid, land, height, man):
    """The cube of `rows` in `folder` (made beside it, then moved into place)."""
    tmp = folder.with_name(folder.name + '.partial')
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True)
    index = np.full(grid['ny'] * grid['nx'], -1, np.int32)
    index[cells] = np.arange(cells.size, dtype=np.int32)
    index.astype('<i4').tofile(tmp / 'index.i32')
    nstep, order = len(rows.steps), list(rows.order)
    base = np.full(cells.size, 32767, np.int16)
    for a in rows.temps.values():
        base = np.minimum(base, np.where(a == -32768, 32767, a).min(axis=0))
    base = np.where(base == 32767, 0, np.floor(base / 100.0)).astype(np.int8)
    head = np.zeros(cells.size, np.dtype([('base', 'i1'), ('land', 'u1'), ('m', '<i2')]))
    head['base'], head['land'], head['m'] = base, land, height
    CH = 16384
    with open(tmp / 'cube.u8', 'wb') as f:
        for a in range(0, cells.size, CH):
            b = min(cells.size, a + CH)
            block = np.empty((b - a, HEAD + len(order) * nstep), np.uint8)
            block[:, :HEAD] = head[a:b].view(np.uint8).reshape(b - a, HEAD)
            for j, v in enumerate(order):
                at = HEAD + j * nstep
                if v in rows.temps:
                    t = rows.temps[v][:, a:b].T
                    q = np.rint((t / 100.0 - base[a:b, None]) / rows.order[v]['rel']).clip(0, 254)
                    block[:, at:at + nstep] = np.where(t == -32768, 255, q).astype(np.uint8)
                else:
                    block[:, at:at + nstep] = rows.bytes[v][:, a:b].T
            f.write(block.tobytes())
    write_json(tmp / 'manifest.json', {
        'version': 3, 'steps': rows.steps, 'layout': 'cell-head-var-step', 'head': HEAD, 'ncell': int(cells.size), 'grid': grid,
        'order': order, 'vars': rows.order, 'built': datetime.now(timezone.utc).isoformat(), **man})
    if folder.exists():
        shutil.rmtree(folder)
    os.replace(tmp, folder)


def prune(kind, keep):
    base = WORLD / kind
    done = sorted(p for p in base.iterdir() if p.is_dir() and (p / 'manifest.json').exists())
    for p in done[:-keep]:
        shutil.rmtree(p, ignore_errors=True)
    for p in base.glob('*.partial'):
        if time.time() - p.stat().st_mtime > 6 * 3600:
            shutil.rmtree(p, ignore_errors=True)


def late(run=None, steps=None):
    import eccodes
    eccodes.codes_get_api_version()                           # ecCodes sets itself up here, before any thread asks it to
    run = run or newest_late()
    if run is None:
        print('world late: no run is whole yet')
        return
    tag = f'{run:%Y%m%dT%H%MZ}'
    folder = WORLD / 'late' / tag
    if (folder / 'manifest.json').exists() and steps is None:
        print(f'world late {tag}: made already')
        return
    steps = steps or LATE_STEPS
    t0 = time.time()
    cells = cells25()
    lat, lon = 90 - (cells // NX25) * 0.25, (cells % NX25) * 0.25 - 180
    zi, za, lsm = (a[cells] for a in heights25(run))
    up = (za.astype(np.float32) - zi) * LAPSE                 # the AIFS's temperatures brought to the IFS's ground
    parity = day_parity(lon)
    rows = Rows(LATE_VARS, steps, cells.size)
    threads = int(os.environ.get('MDATA_THREADS', '6'))
    got = 0

    def wants(h):
        """What to read at a step: only the running totals and the temperature at the two before the first."""
        ifs = {'tp': LATE_IFS['tp']} if h == steps[0] - 12 else {k: LATE_IFS[k] for k in ('tp', '2t', 'sf')} if h == steps[0] - 6 else LATE_IFS
        aifs = {'tp': LATE_AIFS['tp']} if h == steps[0] - 12 else LATE_AIFS
        return [(IFS, p, m) for p, n in ifs.items() for m in range(1, n + 1)] + [(AIFS, p, m) for p, n in aifs.items() for m in range(1, n + 1)]

    def ask(ex, h):
        return {ex.submit(ens.read, run, h, p, m): (ens.name, p, m) for ens, p, m in wants(h)}

    def take(jobs):
        """Each (model, field) of a step asked for: (members, cells)."""
        nonlocal got
        out = {}
        for f in cf.as_completed(jobs):
            name, p, m = jobs[f]
            msg = f.result()
            got += len(msg)
            v, unit = grid_values(msg, cells)
            if p in ('2t', '2d', 'mx2t6', 'mn2t6'):
                v = v - 273.15
            elif p in ('tp', 'sf') and unit == 'm':
                v = v * 1000.0
            elif p == 'tcc' and unit != '%':
                v = v * 100.0
            elif p == 'msl':
                v = v / 100.0
            if name == 'aifs' and p == '2t':
                v = v + up
            k = (name, p)
            if k not in out:
                n = (LATE_IFS if name == 'ifs' else LATE_AIFS)[p]
                out[k] = np.full((n, cells.size), np.nan, np.float32)
            out[k][m - 1] = v
        return out

    pool = cf.ThreadPoolExecutor(threads)
    try:
        for ens in (IFS, AIFS):
            list(pool.map(lambda h, e=ens: e.index(run, h), [steps[0] - 12, steps[0] - 6, *steps]))
        asked = [ask(pool, steps[0] - 12), ask(pool, steps[0] - 6)]            # the next step is on its way while one is worked on
        older = take(asked.pop(0))
        asked.append(ask(pool, steps[0]))
        before = take(asked.pop(0))
        fell = lambda a, b: np.maximum(np.concatenate([b['ifs', 'tp'] - a['ifs', 'tp'], b['aifs', 'tp'] - a['aifs', 'tp']]), 0)   # noqa: E731
        d_prev = fell(older, before)
        del older
        for i, h in enumerate(steps):
            if i + 1 < len(steps):
                asked.append(ask(pool, steps[i + 1]))
            now = take(asked.pop(0))
            t2 = np.concatenate([now['ifs', '2t'], now['aifs', '2t']])
            rows.put('t2', i, np.median(t2, axis=0))
            # the highest and lowest of the six hours: the IFS's own; the AIFS gives the ends only, so its forecasts are taken as far
            # past them as the IFS's go in the middle
            for v, p, pick, sign in (('tmax', 'mx2t6', np.maximum, 1), ('tmin', 'mn2t6', np.minimum, -1)):
                more = np.median(sign * (now['ifs', p] - pick(before['ifs', '2t'], now['ifs', '2t'])), axis=0)
                pool45 = np.concatenate([now['ifs', p], pick(before['aifs', '2t'], now['aifs', '2t']) + sign * np.maximum(more, 0)])
                lo, mid, hi = np.percentile(pool45, [10, 50, 90], axis=0)
                rows.put(f'{v}_step', i, mid)
                rows.put(f'{v}_lo', i, lo)
                rows.put(f'{v}_hi', i, hi)
            # rain: the chance over the six hours, and what falls over the half-day the step ends or begins
            d6 = fell(before, now)
            rows.put('p_rain', i, 100.0 * (d6 >= WET6).mean(axis=0))
            ends = ((run + timedelta(hours=h)).hour // 6) % 2 == parity
            first, second, top, p12 = half_days(d_prev, d6)
            rows.put('precip_step', i, second, ends)
            rows.put('precip_hi', i, top, ends)
            rows.put('p_rain12', i, p12, ends)
            if i:
                rows.put('precip_step', i - 1, first, ends)
                rows.put('precip_hi', i - 1, top, ends)
                rows.put('p_rain12', i - 1, p12, ends)
            if i == len(steps) - 1:                           # half a half-day at the end
                p6 = 100.0 * (d6 >= WET6).mean(axis=0)
                rows.put('precip_step', i, np.where(p6 >= 50, np.median(d6, axis=0), 0), ~ends)
                rows.put('precip_hi', i, np.percentile(d6, 90, axis=0), ~ends)
                rows.put('p_rain12', i, p6, ~ends)
            k = LATE_IFS['sf']
            water = np.maximum(now['ifs', 'tp'][:k] - before['ifs', 'tp'][:k], 0).sum(axis=0)
            snow = np.maximum(now['ifs', 'sf'] - before['ifs', 'sf'], 0).sum(axis=0)
            with np.errstate(invalid='ignore', divide='ignore'):
                rows.put('snow_share', i, np.where(water > 0.05, 100 * np.clip(snow / water, 0, 1), np.where(np.median(t2, axis=0) <= 0.5, 100, 0)))
            u, w = now['ifs', '10u'], now['ifs', '10v']
            rows.put('wind10', i, np.median(np.hypot(u, w), axis=0) * MPH)
            rows.put('wdir10', i, np.degrees(np.arctan2(-u.mean(axis=0), -w.mean(axis=0))) % 360)
            rows.put('gust10', i, np.median(now['ifs', '10fg'], axis=0) * MPH)
            rows.put('tcc', i, np.median(now['ifs', 'tcc'], axis=0))
            n = LATE_IFS['2d']
            rows.put('rh2', i, np.median(rh_of(now['ifs', '2t'][:n], now['ifs', '2d']), axis=0))
            rows.put('mslp', i, now['ifs', 'msl'].mean(axis=0))
            before = {k: now[k] for k in (('ifs', 'tp'), ('aifs', 'tp'), ('ifs', '2t'), ('aifs', '2t'), ('ifs', 'sf'))}
            d_prev = d6
            del now
            print(f'  T+{h}: {got / 1e6:.0f} MB, {time.time() - t0:.0f} s', file=sys.stderr, flush=True)
    finally:
        pool.shutdown(wait=False, cancel_futures=True)
    write_cube(folder, rows, cells, GRID25, np.rint(lsm * 100).astype(np.uint8), zi, {
        'kind': 'late', 'run': run.isoformat(), 'tag': tag, 'spans': [6] * len(steps),
        'members': {'ifs': LATE_IFS['tp'], 'aifs': LATE_AIFS['tp']}, 'wet': {'h6': WET6, 'h12': WET12}})
    prune('late', LATE_KEEP)
    print(f'world late {tag}: {len(steps)} steps, {cells.size} cells, {got / 1e6:.0f} MB read, {time.time() - t0:.0f} s')


if __name__ == '__main__':
    if len(sys.argv) >= 2 and sys.argv[1] == 'late':
        late(_utc(sys.argv[2]) if len(sys.argv) > 2 else None)
    else:
        print(__doc__)
        sys.exit(2)
