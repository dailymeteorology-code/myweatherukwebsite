"""The weather at any place on land in the world, for the Location page (25 Dec 2026, the user: "extend the location weather
forecast to 10 days, make it so you can search any location in the world").

    near   the first seven days: the Met Office Global's 00Z and 12Z runs, whole. Every hour to T+54, every three to T+144, every
           six to T+168, on its own cells of 10 km: what the Location page shows of a place abroad.
    late   the days no run of the Met Office Global reaches, 7 to 11 days on, everywhere: ECMWF's two ensembles, the IFS's
           and the AIFS's, 25 forecasts of each. This far out one forecast is one of many that could happen, so what is kept is
           the middle of the fifty, the range most of them fall in, and how many of them bring rain. How many bring rain is kept
           from the first day on: from the third on it says more than any one model does (server/worldWeather.js). That count is
           kept over sea and land as well, for the chance of rain on MWUK's maps (Wet; mdata/chance.py).
    ai     a second opinion on the first seven days: ECMWF's AI model (AIFS), every six hours, four runs a day, on ECMWF's grid of
           0.25 degrees. The server draws the Met Office Global's temperature, dew point, wind and pressure towards it
           (worldWeather.js leanOn), which at 73 airports of every continent outside Europe takes 23 % off the temperature's error.
    mwuk   MWUK Europe, for the places its map was measured at: MyWeatherUK's own model of all the others, laid over the Met Office
           Global there as MWUK is over the UK's (server/mwukPlace.js), so that a place says what the map does.

        python -m mdata.world near|late|ai [2026-12-25T12:00Z]   (without a run: the newest whole one, if it is not made yet)
        MDATA_GRID=eu python -m mdata.world mwuk 2026-12-28T00:00Z

A cube is laid out for one read a place, as mdata/point.py's are: <DATA>/world/<kind>/<run>/
    index.i32      the grid's cells, row by row from the north-west: the place of each in the cube, -1 for one not kept (open sea)
    cube.u8        a cell after another: a head of 4 bytes (int8 the base of its temperatures in C, uint8 per cent land, int16 the
                   model's height in m), then a byte for each [variable][step], a variable's steps being its own where it names them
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

from . import chance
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
RAIN_STEPS = list(range(6, 277, 6))                           # the chance of rain, from the first six hours on
RAIN_FROM = 15                                                # forecasts of each ensemble it is counted over before day 7
LATE_KEEP = 2
# how many forecasts of each ensemble: enough for the middle and the range of what matters most, fewer for the rest (a step is
# about 90 MB). The members are drawn at random by ECMWF, so the first few are as good as any others. The pressure had four of them
# until 27 Dec 2026: they lie some 13 hPa apart by the ninth day, so the mean of four was often 6 off that of all fifty (London's was
# 9 below it); of twenty it is 3.
LATE_IFS = {'2t': 20, 'mx2t6': 20, 'mn2t6': 20, 'tp': 25, 'sf': 8, '10u': 8, '10v': 8, '10fg': 8, 'tcc': 8, '2d': 8, 'msl': 20}
LATE_AIFS = {'2t': 25, 'tp': 25}
# mm in 6 and in 12 hours: rain you would notice. Against what fell at 67 places in the UK on days 8 and 10 (runs from December
# 2025 on), the forecasts have as many days of 0.2 mm or more as there were (72 in 100), so their share is taken as it is.
WET6, WET12 = 0.2, 0.2
LATE_VARS = {
    't2': REL, 'tmax_step': REL, 'tmin_step': REL, 'tmax_lo': REL, 'tmax_hi': REL, 'tmin_lo': REL, 'tmin_hi': REL,
    'precip_step': of('precip_step'), 'precip_hi': of('precip_step'), 'precip_sum': of('precip_step'), 'p_rain': {**PCT, 'steps': RAIN_STEPS},
    'p_rain12': {**PCT, 'steps': RAIN_STEPS}, 'snow_share': PCT,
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


def day_begins(lon):
    """The six hours of UTC that a cell's day begins with, by the sun's midnight: 0 for those from 00, 1 from 06, 2 from 12, 3 from 18."""
    return (np.rint(-np.asarray(lon) / 90).astype(int) % 4).astype(np.uint8)


def day_sums(falls):
    """What falls over each six hours of a day, out of every forecast's amounts in them ([(members, cells)], mm): the middle one of the
    forecasts' days, shared among its six hours as they get it on average. A half-day's middle (half_days) is dry while most of them are,
    and the middles of two halves are less than the whole's. Against the radar over the UK, on the tenth day (57 runs of 2026): a mean of
    3.3 mm came, the halves came to 1.2 and this to 1.8; of the half-days with 0.5 mm or more 22 in 100 had no amount, and now 13. (Of
    those with none 62 in 100 have one, where it was 49.) The day's mean error is as it was, 3.1 and 3.0 mm."""
    each = np.stack([d.mean(axis=0) for d in falls]) + 1e-6
    whole = falls[0]
    for d in falls[1:]:
        whole = whole + d
    return np.median(whole, axis=0) * each / each.sum(axis=0)


class Rows:
    """The cube while it is made: a row of the kept cells for each variable and step, temperatures in hundredths of a degree until
    the coldest of each cell is known. A big one is kept in files (`folder`), not in memory."""

    def __init__(self, order, steps, ncell, folder=None):
        self.order, self.steps, self.n = order, steps, ncell
        self.temps = {v: self._made(v, -32768, np.int16, folder) for v, e in order.items() if 'rel' in e}
        self.bytes = {v: self._made(v, 255, np.uint8, folder) for v, e in order.items() if 'rel' not in e}

    def steps_of(self, v):
        return self.order[v].get('steps') or self.steps

    def _made(self, v, none, kind, folder):
        shape = (len(self.steps_of(v)), self.n)
        if folder is None:
            return np.full(shape, none, kind)
        a = np.memmap(folder / f'{v}.rows', kind, 'w+', shape=shape)
        a[:] = none
        return a

    def at(self, v, h, a, where=None):
        """put, by the step's hour."""
        self.put(v, self.steps_of(v).index(h), a, where)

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


class Wet:
    """How many of the forecasts bring rain in each six hours, over sea and land, wherever the maps of Europe and the UK lie: for
    MWUK's own chance of rain (mdata/chance.py). `add` takes the running totals (mm) of one forecast after another, step by step."""

    def __init__(self):
        r, c = chance.cells('eu')
        on = np.zeros((NY25, NX25), bool)
        for a in (0, 1):
            for b in (0, 1):
                on[r.astype(int) + a, (c.astype(int) + b) % NX25] = True
        self.at = np.flatnonzero(on)
        self.was, self.wet, self.of = {}, {}, {}

    def add(self, h, who, mm):
        now, was = mm[self.at].astype(np.float32), self.was.get(who)
        if was is not None or h == RAIN_STEPS[0]:            # (one that was not read at the step before is counted from the next on)
            self.wet[h] = self.wet.get(h, 0) + ((now if was is None else now - was) >= WET6).astype(np.int16)
            self.of[h] = self.of.get(h, 0) + 1
        self.was[who] = now

    def keep(self, run):
        out = {}
        for h in RAIN_STEPS:
            out[h] = np.zeros(NY25 * NX25, np.uint8)
            out[h][self.at] = np.rint(100.0 * self.wet[h] / self.of[h])
        chance.keep_share(run, {h: a.reshape(NY25, NX25) for h, a in out.items()})


def _partial(folder):
    """Where a cube is made, beside its place, empty."""
    tmp = folder.with_name(folder.name + '.partial')
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True)
    return tmp


def write_cube(folder, rows, cells, grid, land, height, man, tmp=None):
    """The cube of `rows` in `folder` (made beside it, then moved into place)."""
    tmp = tmp or _partial(folder)
    index = np.full(grid['ny'] * grid['nx'], -1, np.int32)
    index[cells] = np.arange(cells.size, dtype=np.int32)
    index.astype('<i4').tofile(tmp / 'index.i32')
    order = list(rows.order)
    width = HEAD + sum(len(rows.steps_of(v)) for v in order)
    base = np.full(cells.size, 32767, np.int16)
    for v in rows.temps:
        for i in range(len(rows.steps_of(v))):
            row = np.array(rows.temps[v][i])
            base = np.minimum(base, np.where(row == -32768, 32767, row))
    base = np.where(base == 32767, 0, np.floor(base / 100.0)).astype(np.int8)
    head = np.zeros(cells.size, np.dtype([('base', 'i1'), ('land', 'u1'), ('m', '<i2')]))
    head['base'], head['land'], head['m'] = base, land, height
    CH = 16384
    with open(tmp / 'cube.u8', 'wb') as f:
        for a in range(0, cells.size, CH):
            b = min(cells.size, a + CH)
            block = np.empty((b - a, width), np.uint8)
            block[:, :HEAD] = head[a:b].view(np.uint8).reshape(b - a, HEAD)
            at = HEAD
            for v in order:
                nstep = len(rows.steps_of(v))
                if v in rows.temps:
                    t = np.array(rows.temps[v][:, a:b]).T
                    q = np.rint((t / 100.0 - base[a:b, None]) / rows.order[v]['rel']).clip(0, 254)
                    block[:, at:at + nstep] = np.where(t == -32768, 255, q).astype(np.uint8)
                else:
                    block[:, at:at + nstep] = rows.bytes[v][:, a:b].T
                at += nstep
            f.write(block.tobytes())
    rows.temps, rows.bytes = {}, {}                           # (a file still open cannot be removed)
    for p in tmp.glob('*.rows'):
        p.unlink()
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
    whole = steps is None                                     # (a trial of a few steps leaves the days before them out)
    steps = steps or LATE_STEPS
    order = LATE_VARS if whole else {v: {k: x for k, x in e.items() if k != 'steps'} for v, e in LATE_VARS.items()}
    lead = ([h for h in RAIN_STEPS if h < steps[0] - 12] if whole else []) + [steps[0] - 12, steps[0] - 6]
    every = [*lead, *steps]
    t0 = time.time()
    cells = cells25()
    lat, lon = 90 - (cells // NX25) * 0.25, (cells % NX25) * 0.25 - 180
    zi, za, lsm = (a[cells] for a in heights25(run))
    up = (za.astype(np.float32) - zi) * LAPSE                 # the AIFS's temperatures brought to the IFS's ground
    parity, begins, falls = day_parity(lon), day_begins(lon), []        # (falls: the last four six hours, every forecast's)
    rows = Rows(order, steps, cells.size)
    wet = Wet() if whole else None
    threads = int(os.environ.get('MDATA_THREADS', '6'))
    got = 0

    def wants(h):
        """What to read at a step: only the running totals before day 7, and with the last two of those what its first step needs."""
        if h < steps[0] - 12:
            return [(e, 'tp', m) for e in (IFS, AIFS) for m in range(1, RAIN_FROM + 1)]
        ifs = {'tp': LATE_IFS['tp']} if h == steps[0] - 12 else {k: LATE_IFS[k] for k in ('tp', '2t', 'sf')} if h == steps[0] - 6 else LATE_IFS
        aifs = {'tp': LATE_AIFS['tp']} if h == steps[0] - 12 else LATE_AIFS
        return [(IFS, p, m) for p, n in ifs.items() for m in range(1, n + 1)] + [(AIFS, p, m) for p, n in aifs.items() for m in range(1, n + 1)]

    def ask(h):
        return {pool.submit(ens.read, run, h, p, m): (ens.name, p, m) for ens, p, m in wants(h)}

    def take(jobs, h):
        """Each (model, field) of a step asked for: (members, cells)."""
        nonlocal got
        size, out = {}, {}
        for name, p, m in jobs.values():
            size[name, p] = max(size.get((name, p), 0), m)
        for f in cf.as_completed(jobs):
            name, p, m = jobs[f]
            msg = f.result()
            got += len(msg)
            a, unit = grid_values(msg, slice(None))
            if p == 'tp' and wet:
                wet.add(h, (name, m), a * 1000.0 if unit == 'm' else a)
            v = a[cells]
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
                out[k] = np.full((size[k], cells.size), np.nan, np.float32)
            out[k][m - 1] = v
        return out

    asked = {}

    def step(i):
        """The fields of a step; the next one's are on their way while it is worked on."""
        for h in every[i:i + 2]:
            if h not in asked:
                asked[h] = ask(h)
        return take(asked.pop(every[i]), every[i])

    def fell(a, b):
        """What fell between two steps in the forecasts both have, from the start without the first: {ensemble: (members, cells) mm}."""
        out = {}
        for e in ('ifs', 'aifs'):
            x, y = b[e, 'tp'], None if a is None else a[e, 'tp']
            out[e] = np.maximum(x if y is None else x[:len(y)] - y[:len(x)], 0)
        return out

    def chances(h, d_prev, d6):
        """Keeps the chance of rain in the six hours to h and, where a half-day ends with them, in that; which cells those are, and the first."""
        p6 = 100.0 * (np.concatenate([d6['ifs'], d6['aifs']]) >= WET6).mean(axis=0)
        ends = ((run + timedelta(hours=h)).hour // 6) % 2 == parity
        rows.at('p_rain', h, p6)
        p12 = p6 if d_prev is None else 100.0 * (np.concatenate([d_prev[e][:len(d6[e])] + d6[e][:len(d_prev[e])] for e in ('ifs', 'aifs')]) >= WET12).mean(axis=0)
        rows.at('p_rain12', h, p12, ends)
        if h - 6 in rows.steps_of('p_rain12'):
            rows.at('p_rain12', h - 6, p12, ends)
        if h == every[-1]:                                    # half a half-day at the end
            rows.at('p_rain12', h, p6, ~ends)
        return ends, p6

    pool = cf.ThreadPoolExecutor(threads)
    try:
        for ens in (IFS, AIFS):
            list(pool.map(lambda h, e=ens: e.index(run, h), every))
        before = d_prev = None
        for i, h in enumerate(every):
            now = step(i)
            if before is None and not whole:                  # a trial: nothing is known of what fell before its first two steps
                before = now
                continue
            d6 = fell(before, now)
            if h >= steps[0] - 6:
                falls = [*falls[-3:], (h, np.concatenate([d6['ifs'], d6['aifs']]))]
            if h < steps[0]:
                if whole:
                    chances(h, d_prev, d6)
                before, d_prev = now, d6
                continue
            k = i - len(lead)
            t2 = np.concatenate([now['ifs', '2t'], now['aifs', '2t']])
            rows.put('t2', k, np.median(t2, axis=0))
            # the highest and lowest of the six hours: the IFS's own; the AIFS gives the ends only, so its forecasts are taken as far
            # past them as the IFS's go in the middle
            for v, p, pick, sign in (('tmax', 'mx2t6', np.maximum, 1), ('tmin', 'mn2t6', np.minimum, -1)):
                more = np.median(sign * (now['ifs', p] - pick(before['ifs', '2t'], now['ifs', '2t'])), axis=0)
                pool45 = np.concatenate([now['ifs', p], pick(before['aifs', '2t'], now['aifs', '2t']) + sign * np.maximum(more, 0)])
                lo, mid, hi = np.percentile(pool45, [10, 50, 90], axis=0)
                rows.put(f'{v}_step', k, mid)
                rows.put(f'{v}_lo', k, lo)
                rows.put(f'{v}_hi', k, hi)
            # rain: the chance over the six hours, and what falls over the half-day the step ends or begins
            ends, p6 = chances(h, d_prev, d6)
            all6 = falls[-1][1]
            first, second, top, _ = half_days(np.concatenate([d_prev['ifs'], d_prev['aifs']]), all6)
            rows.put('precip_step', k, second, ends)
            rows.put('precip_hi', k, top, ends)
            if k:
                rows.put('precip_step', k - 1, first, ends)
                rows.put('precip_hi', k - 1, top, ends)
            if h == every[-1]:
                rows.put('precip_step', k, np.where(p6 >= 50, np.median(all6, axis=0), 0), ~ends)
                rows.put('precip_hi', k, np.percentile(all6, 90, axis=0), ~ends)
            # what falls over each day, midnight to midnight, for the amounts (precip_step says which half-days are drawn as wet ones)
            for b in range(4):
                n = ((run + timedelta(hours=h)).hour // 6 - 1 - b) % 4 + 1         # so many six hours of the day that began with the b-th are over
                on = begins == b
                if (n == 4 or h == every[-1]) and on.any():
                    day = falls[-n:]                          # (of the first day only what is known of it)
                    for (x, _), mm in zip(day, day_sums([d[:, on] for _, d in day])):
                        if x in steps:
                            a = np.zeros(cells.size, np.float32)
                            a[on] = mm
                            rows.at('precip_sum', x, a, on)
            n = LATE_IFS['sf']
            water = np.maximum(now['ifs', 'tp'][:n] - before['ifs', 'tp'][:n], 0).sum(axis=0)
            snow = np.maximum(now['ifs', 'sf'] - before['ifs', 'sf'], 0).sum(axis=0)
            with np.errstate(invalid='ignore', divide='ignore'):
                rows.put('snow_share', k, np.where(water > 0.05, 100 * np.clip(snow / water, 0, 1), np.where(np.median(t2, axis=0) <= 0.5, 100, 0)))
            u, w = now['ifs', '10u'], now['ifs', '10v']
            rows.put('wind10', k, np.median(np.hypot(u, w), axis=0) * MPH)
            rows.put('wdir10', k, np.degrees(np.arctan2(-u.mean(axis=0), -w.mean(axis=0))) % 360)
            rows.put('gust10', k, np.median(now['ifs', '10fg'], axis=0) * MPH)
            rows.put('tcc', k, np.median(now['ifs', 'tcc'], axis=0))
            n = LATE_IFS['2d']
            rows.put('rh2', k, np.median(rh_of(now['ifs', '2t'][:n], now['ifs', '2d']), axis=0))
            rows.put('mslp', k, now['ifs', 'msl'].mean(axis=0))
            before = {x: now[x] for x in (('ifs', 'tp'), ('aifs', 'tp'), ('ifs', '2t'), ('aifs', '2t'), ('ifs', 'sf'))}
            d_prev = d6
            del now
            print(f'  T+{h}: {got / 1e6:.0f} MB, {time.time() - t0:.0f} s', file=sys.stderr, flush=True)
    finally:
        pool.shutdown(wait=False, cancel_futures=True)
    write_cube(folder, rows, cells, GRID25, np.rint(lsm * 100).astype(np.uint8), zi, {
        'kind': 'late', 'run': run.isoformat(), 'tag': tag, 'spans': [6] * len(steps),
        'members': {'ifs': LATE_IFS['tp'], 'aifs': LATE_AIFS['tp']}, 'wet': {'h6': WET6, 'h12': WET12}})
    if wet:
        wet.keep(run)
    prune('late', LATE_KEEP)
    print(f'world late {tag}: {len(steps)} steps, {cells.size} cells, {got / 1e6:.0f} MB read, {time.time() - t0:.0f} s')


# ── the first seven days: the Met Office Global, whole ──────────────────────────────────────────
NEAR_STEPS = [*range(0, 55), *range(57, 145, 3), *range(150, 169, 6)]
THREE = [h for h in NEAR_STEPS if h % 3 == 0]
SIX = [150, 156, 162, 168]
NEAR_KEEP = 3                                                 # so that a place's today is whole from its midnight on, wherever it is
GRID10 = {'ny': 1920, 'nx': 2560, 'lat0': -89.953125, 'dlat': 0.09375, 'lon0': -179.9296875, 'dlon': 0.140625}
RAIN_KM = 24.0                                                # the chance of rain: the share of the ground this near that has some,
WET1 = 0.1                                                    # mm in the step, as the UK's (mdata/point.py)
CLEAR = [h for h in THREE if h <= 54]                         # how far one can see, for as long as it is worth saying
_three = lambda v: {**of(v), 'steps': THREE}                  # noqa: E731
NEAR_VARS = {
    't2': REL, 'tmax_step': {**REL, 'steps': SIX}, 'tmin_step': {**REL, 'steps': SIX}, 'precip_step': of('precip_step'), 'p_rain': PCT,
    'tcc': of('tcc'), 'lcc': _three('lcc'), 'mcc': _three('mcc'), 'hcc': _three('hcc'), 'rh2': _three('rh2'), 'wind10': _three('wind10'), 'gust10': _three('gust10'),
    'wdir10': _three('wdir10'), 'mslp': _three('mslp'), 'fog': _three('fog'), 'vis': {**of('vis'), 'steps': CLEAR}, 'uv_down': {'lo': 0, 'hi': 7, 'scale': 'sqrt', 'steps': THREE},     # the tropics' sun: twice the UK's strongest
    'cape_mu': _three('cape_mu'),
}
NEAR_FILES = {
    't2': 'temperature_at_screen_level', 'tcc': 'cloud_amount_of_total_cloud', 'lcc': 'cloud_amount_of_low_cloud', 'mcc': 'cloud_amount_of_medium_cloud',
    'hcc': 'cloud_amount_of_high_cloud', 'rh2': 'relative_humidity_at_screen_level', 'wind10': 'wind_speed_at_10m', 'wdir10': 'wind_direction_at_10m',
    'mslp': 'pressure_at_mean_sea_level', 'fog': 'fog_fraction_at_screen_level', 'vis': 'visibility_at_screen_level', 'uv_down': 'radiation_flux_in_uv_downward_at_surface',
    'cape_mu': 'CAPE_most_unstable_below_500hPa',
}
MUST = {'t2', 'tcc', 'rh2', 'wind10', 'precip'}                # without one of these the run is not whole: tried again later


def _span(h):
    """The hours the step at h covers."""
    i = NEAR_STEPS.index(h)
    return h - NEAR_STEPS[i - 1] if i else 0


def near_files():
    """Everything to read of a run: [(variable, step, file)]. What falls or blows over a step comes in files named for its length."""
    out = []
    for h in NEAR_STEPS:
        span = _span(h)
        for v, name in NEAR_FILES.items():
            if h in (NEAR_VARS[v].get('steps') or NEAR_STEPS):
                out.append((v, h, name))
        if span:
            out.append(('precip', h, f'precipitation_accumulation-PT{span:02d}H'))
        if h in THREE and h:
            out.append(('gust10', h, f'wind_gust_at_10m_max-PT{6 if h in SIX else 3:02d}H'))
        if h in SIX:
            out += [('tmax_step', h, 'temperature_at_screen_level_max-PT06H'), ('tmin_step', h, 'temperature_at_screen_level_min-PT06H')]
    return out


def share_within(hit, km=RAIN_KM):
    """The share (%) of the ground within about `km` of each cell of the Global's grid that is `hit`: a box as wide as it is high,
    in cells more to the east and west the nearer the poles. The date line joins up."""
    ny, nx = hit.shape
    lat = GRID10['lat0'] + np.arange(ny) * GRID10['dlat']
    wide = np.minimum(np.rint(km / (111.2 * GRID10['dlon'] * np.maximum(np.cos(np.radians(lat)), 1e-3))), 60).astype(int)
    high = int(round(km / (111.2 * GRID10['dlat'])))
    a = hit.astype(np.float32)
    rows = np.empty_like(a)
    for w in np.unique(wide):
        r = np.flatnonzero(wide == w)
        c = np.cumsum(np.concatenate([np.zeros((r.size, 1), np.float32), a[r][:, -w:], a[r], a[r][:, :w]], axis=1, dtype=np.float32), axis=1)
        rows[r] = (c[:, 2 * w + 1:] - c[:, :-2 * w - 1]) / (2 * w + 1)
    c = np.cumsum(np.concatenate([np.zeros((1, nx), np.float32), rows]), axis=0, dtype=np.float32)
    top, low = np.minimum(np.arange(ny) + high + 1, ny), np.maximum(np.arange(ny) - high, 0)
    return 100.0 * (c[top] - c[low]) / (top - low)[:, None]


def _near_put(rows, done):
    """The fields read, into the cube's rows. (How much of what falls is snow is not among them: the run's rainfall leaves the
    showers out. The server works it out from the air at the place's own height, worldWeather.js snowShare.)"""
    for f in done:
        v, h, got = f.result()
        a, chance = got or (None, None)
        if v == 'precip':
            rows.at('precip_step', h, a)
            rows.at('p_rain', h, chance)
        elif a is not None:
            rows.at(v, h, a)


def newest_near(now=None):
    """The newest 00Z or 12Z of the Met Office Global that is out to its last step, or None."""
    from .models import MODELS
    M = MODELS['mo_global']
    t = (now or datetime.now(timezone.utc)).replace(minute=0, second=0, microsecond=0)
    t -= timedelta(hours=t.hour % 12)
    for k in range(4):
        run = t - timedelta(hours=12 * k)
        if all(exists(M.url(run, NEAR_STEPS[-1], n)) for n in ('temperature_at_screen_level', 'precipitation_accumulation-PT06H', 'wind_speed_at_10m')):
            return run
    return None


def near(run=None, steps=None):
    from .job import wait_turn
    from .models import MODELS
    import h5py                                               # noqa: F401 (loaded here, before any thread asks for it)
    M = MODELS['mo_global']
    run = run or newest_near()
    if run is None:
        print('world near: no run is whole yet')
        return
    tag = f'{run:%Y%m%dT%H%MZ}'
    folder = WORLD / 'near' / tag
    if (folder / 'manifest.json').exists() and steps is None:
        print(f'world near {tag}: made already')
        return
    t0 = time.time()
    land = np.load(LAND)['land']
    cells = np.flatnonzero(_round(land > 0))
    tmp = _partial(folder)
    rows = Rows(NEAR_VARS, NEAR_STEPS, cells.size, tmp)

    def read(v, h, name):
        wait_turn()
        try:
            a, unit, geo = M._load(run, h, name)
        except Exception as e:
            if v in MUST or '404' not in str(e):
                raise
            return v, h, None                                 # a field the run does not have at that step (the UV at the last)
        if a.shape != (GRID10['ny'], GRID10['nx']) or geo[0] != 'll' or abs(geo[1][0] - GRID10['lat0']) > 1e-3 or abs(geo[2][0] - GRID10['lon0']) > 1e-3:
            raise ValueError(f'unexpected grid {a.shape} of {name}')
        chance = None
        if v in ('t2', 'tmax_step', 'tmin_step'):
            a = a - 273.15
        elif v == 'precip':
            a = np.maximum(a * (1000.0 if unit == 'm' else 1.0), 0)
            chance = share_within(a >= WET1).ravel()[cells]
        elif v in ('wind10', 'gust10'):
            a = a * MPH
        elif v == 'mslp':
            a = a / 100.0
        elif v == 'vis':
            a = a / 1000.0
        elif v in ('tcc', 'lcc', 'mcc', 'hcc', 'fog', 'rh2'):
            a = np.clip(a * (100.0 if unit == '1' else 1.0), 0, 100)       # over the ice sheets the damp goes to 169 %
        return v, h, (a.ravel()[cells], chance)

    todo = [x for x in near_files() if steps is None or x[1] in steps]
    with cf.ThreadPoolExecutor(int(os.environ.get('MDATA_THREADS', '6'))) as ex:
        waiting, it = set(), iter(todo)
        for x in it:                                          # a few asked for ahead, not the whole run's at once
            waiting.add(ex.submit(read, *x))
            if len(waiting) < 12:
                continue
            done, waiting = cf.wait(waiting, return_when=cf.FIRST_COMPLETED)
            _near_put(rows, done)
        while waiting:
            done, waiting = cf.wait(waiting, return_when=cf.FIRST_COMPLETED)
            _near_put(rows, done)
    print(f'  read in {time.time() - t0:.0f} s', file=sys.stderr, flush=True)
    height = np.rint(np.nan_to_num(M._load(run, 0, 'height_of_orography')[0].ravel()[cells])).astype(np.int16)
    write_cube(folder, rows, cells, GRID10, land.ravel()[cells], height, {
        'kind': 'near', 'run': run.isoformat(), 'tag': tag, 'spans': [_span(h) for h in NEAR_STEPS], 'rain_km': RAIN_KM}, tmp)
    prune('near', NEAR_KEEP)
    print(f'world near {tag}: {len(NEAR_STEPS)} steps, {cells.size} cells, {len(todo)} files, {time.time() - t0:.0f} s')


# ── a second opinion on the first seven days: ECMWF's AI model ─────────────────────────────────
AI_STEPS = list(range(0, 169, 6))
AI_KEEP = 6                                                   # a day and a half of runs: the hours gone since a place's midnight too
AI_VARS = {'t2': REL, 'td2': {'lo': -64, 'hi': 38, 'scale': 'lin', 'unit': '°C'}, 'wind10': of('wind10'), 'wdir10': of('wdir10'), 'mslp': of('mslp')}


def newest_ai(now=None):
    """The newest of the four runs a day that is out to its last step, or None."""
    t = (now or datetime.now(timezone.utc)).replace(minute=0, second=0, microsecond=0)
    t -= timedelta(hours=t.hour % 6)
    for k in range(5):
        run = t - timedelta(hours=6 * k)
        if any(exists(AIFS.base(run, AI_STEPS[-1], host, *AIFS.single) + '.index') for host in ECM_HOSTS):
            return run
    return None


def ai(run=None, steps=None):
    import eccodes
    eccodes.codes_get_api_version()                           # ecCodes sets itself up here, before any thread asks it to
    run = run or newest_ai()
    if run is None:
        print('world ai: no run is whole yet')
        return
    tag = f'{run:%Y%m%dT%H%MZ}'
    folder = WORLD / 'ai' / tag
    if (folder / 'manifest.json').exists() and steps is None:
        print(f'world ai {tag}: made already')
        return
    t0 = time.time()
    steps = steps or AI_STEPS
    cells = cells25()
    _, za, lsm = (a[cells] for a in heights25(run))
    rows = Rows(AI_VARS, steps, cells.size)

    def read(h):
        return h, {p: grid_values(AIFS.read(run, h, p, 0, *AIFS.single), cells)[0] for p in ('2t', '2d', '10u', '10v', 'msl')}

    with cf.ThreadPoolExecutor(int(os.environ.get('MDATA_THREADS', '6'))) as ex:
        for h, a in ex.map(read, steps):
            rows.at('t2', h, a['2t'] - 273.15)
            rows.at('td2', h, a['2d'] - 273.15)
            rows.at('wind10', h, np.hypot(a['10u'], a['10v']) * MPH)
            rows.at('wdir10', h, np.degrees(np.arctan2(-a['10u'], -a['10v'])) % 360)
            rows.at('mslp', h, a['msl'] / 100.0)
    write_cube(folder, rows, cells, GRID25, np.rint(lsm * 100).astype(np.uint8), za, {'kind': 'ai', 'run': run.isoformat(), 'tag': tag, 'spans': [0] * len(steps)})
    prune('ai', AI_KEEP)
    print(f'world ai {tag}: {len(steps)} steps, {cells.size} cells, {time.time() - t0:.0f} s')


# ── places in Europe: MWUK's own maps there ─────────────────────────────────────────────────────
MWUK_BOX = {'lon': (-25.0, 45.0), 'lat': (34.0, 72.0)}         # Iceland to the Urals' foot, Crete to the North Cape: where its map was measured
MWUK_LAST = 168                                               # hours: as MWUK's in the UK (point.SPECS), and past it its chance of rain alone
MWUK_KEEP = 2
MWUK_MAPS = ('t2', 'td2', 'wind10', 'gust10', 'mslp', 'tcc', 'precip_rate')          # as they are; the rest is made of these and MWUK_ALSO's
MWUK_ALSO = ('ptype', 'precip_total', 'rain_chance')
MWUK_VARS = {v: REL if v in ('t2', 'td2') else of(v) for v in MWUK_MAPS} | {
    'precip_step': of('precip_step'), 'precip_sum': of('precip_step'), 'snow_share': PCT, 'p_rain': PCT}


def land_wide(land):
    """MWUK Europe's cells for places on land in MWUK_BOX: the per cent of land at each cell of its map (between the four cells of the
    Met Office Global's, `land`, about it), and the flat indices of those kept: any with land in them, and one round."""
    from pyproj import Transformer
    from .common import grid_meta, lonlat
    lon, lat = lonlat('eu')
    y, x = (lat - GRID10['lat0']) / GRID10['dlat'], (lon - GRID10['lon0']) / GRID10['dlon']
    j, i = np.floor(y).astype(int), np.floor(x).astype(int)
    fy, fx = y - j, x - i
    at = lambda a, b: land[np.clip(j + a, 0, GRID10['ny'] - 1), (i + b) % GRID10['nx']].astype(np.float32)           # noqa: E731
    share = (1 - fy) * ((1 - fx) * at(0, 0) + fx * at(0, 1)) + fy * ((1 - fx) * at(1, 0) + fx * at(1, 1))
    some = share >= 1
    inside = lambda lo, la: (lo >= MWUK_BOX['lon'][0]) & (lo <= MWUK_BOX['lon'][1]) & (la >= MWUK_BOX['lat'][0]) & (la <= MWUK_BOX['lat'][1])      # noqa: E731
    r, c = np.nonzero(land)                                   # and the smallest islands, which lie between the middles of its cells
    lo, la = GRID10['lon0'] + c * GRID10['dlon'], GRID10['lat0'] + r * GRID10['dlat']
    on = inside(lo, la)
    g = grid_meta('eu')
    ex, no = Transformer.from_crs('EPSG:4326', g['proj'], always_xy=True).transform(lo[on], la[on])
    some[np.rint((g['y_top'] - no) / g['dx']).astype(int), np.rint((ex - g['x0']) / g['dx']).astype(int)] = True
    return np.rint(share).astype(np.uint8), np.flatnonzero(_round(some & inside(lon, lat)))


def mwuk(run):
    """MWUK Europe's cube, of its maps when they are all made (server/modelData.js europePlaces sees to that): what they have at a place's
    four cells, and from them what falls over each step, as for a place in the UK (point._mwuk_rain, _mwuk_sum)."""
    import json

    from . import point, weights
    from .common import GRID, grid_meta
    from .job import run_dir, steps_for, wait_turn
    if GRID != 'eu':
        raise SystemExit('MWUK Europe is on the wide grid: run with MDATA_GRID=eu')
    model, tag, t0 = 'consensus_eu', f'{run:%Y%m%dT%H%MZ}', time.time()

    def way(v):
        try:
            return json.loads((run_dir(model, run, v) / 'status.json').read_text()).get('made') or 0
        except (OSError, ValueError):
            return 0

    made = {v: way(v) for v in (*MWUK_MAPS, *MWUK_ALSO)}      # the way its maps were made, as they say themselves: once that is another, the cube is built again
    every = steps_for(model, run)
    steps = [h for h in every if h <= MWUK_LAST]
    later = [h for h in every if h in point.MWUK_LATER]
    share, cells = land_wide(np.load(LAND)['land'])
    row, col = np.divmod(cells, point.NX)
    r0, r1, c0, c1 = int(row.min()), int(row.max()) + 1, int(col.min()), int(col.max()) + 1
    here = (row - r0) * (c1 - c0) + col - c0                  # their places in the window the rain is worked out on
    kept = lambda q: q.reshape(len(q), -1)[:, here]                                                                  # noqa: E731
    wait_turn()
    rain = [kept(q) for q in point._mwuk_rain(run, steps, r0, r1, c0, c1, model=model)]        # first, with nothing else in memory: it takes the most
    rows = Rows(MWUK_VARS | {'p_rain': {**PCT, 'steps': steps + later}}, steps, cells.size)
    rows.bytes['precip_step'][:], rows.bytes['snow_share'][:] = rain
    gone = 0
    for v in MWUK_MAPS:
        wait_turn()
        for h in steps:
            try:
                q, head = point._raw_again(run_dir(model, run, v) / f'{h}.bin')
            except (OSError, ValueError):                     # (a step that could not be made: a page goes by the ones either side)
                gone += 1
                continue
            rows.at(v, h, point._lut(head)[q.ravel()[cells]])
    if gone > len(steps) / 4:
        raise SystemExit(f'{gone} maps of MWUK Europe {tag} are not there')
    wait_turn()
    rows.bytes['precip_sum'][:] = kept(point._mwuk_sum(run, steps, r0, r1, c0, c1, model=model))
    rows.bytes['p_rain'][:] = kept(point._own_chance(run, steps + later, r0, r1, c0, c1, model=model))
    folder = WORLD / 'mwuk' / tag
    before = dict(zip(steps[1:], steps))
    write_cube(folder, rows, cells, grid_meta('eu'), share.ravel()[cells], np.rint(weights.map_ground().ravel()[cells]).astype(np.int16), {
        'kind': 'mwuk', 'run': run.isoformat(), 'tag': tag, 'spans': [h - before.get(h, h) for h in steps],
        'made': made})
    prune('mwuk', MWUK_KEEP)
    print(f'world mwuk {tag}: {len(steps)} steps, {cells.size} cells, {time.time() - t0:.0f} s')


if __name__ == '__main__':
    if len(sys.argv) == 3 and sys.argv[1] == 'mwuk':
        mwuk(_utc(sys.argv[2]))
    elif len(sys.argv) >= 2 and sys.argv[1] in ('late', 'near', 'ai'):
        {'late': late, 'near': near, 'ai': ai}[sys.argv[1]](_utc(sys.argv[2]) if len(sys.argv) > 2 else None)
    else:
        print(__doc__)
        sys.exit(2)
