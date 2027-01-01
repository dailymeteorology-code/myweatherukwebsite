"""Snow Watch: where one low could go in every forecast of every open ensemble, and the wind and the snow it would bring
(29 Dec 2026, at the user's request, for the New Year's Day low).

    python engine.py part <folder> <ensemble> <run>      one run of one ensemble   -> parts/<ensemble>.npz and .json
    python engine.py join <folder>                       the newest of each, together:
        latest.json    what the page shows                 history.json   the vote and the chances at every update
        days.json      the chances of each day for the outlook (outlook.js), and the likely scenarios (scenarios.js)
        cells-*.bin    every forecast at every place, for the search (index.js, placeOf), and cells.json, how it is laid out

The event itself (its days, the hours in which the low is followed, roughly where to look, the paths) is in event.json.
What is taken from each ensemble, as its own centre publishes it:

    ECMWF ENS     51   pressure, gusts, snow       ECMWF open data      its snow on the ground in steps of some 2 cm: see STEP
    ECMWF AIFS    51   pressure, snow              ECMWF open data      no snow on the ground: worked out, see LIES
    MOGREPS-G     18   pressure, gusts, snow       Met Office on AWS    its snow on the ground as water: see DENSE
    GEFS          31   pressure, gusts, snow       NOAA on AWS          its snow on the ground in whole cm: see STEP
    AIGEFS        31   pressure                    NOAA (its AI ensemble gives neither gusts nor snow)
    ICON-EPS      40   pressure, gusts, snow       DWD                  no snow on the ground: worked out, see LIES
    GEPS          21   pressure, snow              Environment Canada

The low. At each time every low, and every open wave with a clear spin, is a candidate. A member's track is the chain of
candidates that is strongest and moves most steadily, found in one go over all times, so one odd hour cannot send it off
after a neighbouring low. The guide only says roughly where and how fast to look: it may be hundreds of kilometres out
without costing much.

The snow is what lies: each model's own depth of snow on the ground, less what lay there when the days began, at its deepest
(29 Dec 2026, the user's rule for every amount of snow on the site). A model that publishes no depth has it worked out from
its own snowfall and temperature (LIES, lying). The gusts are each model's own, the highest of the days watched. Every
forecast counts once.
"""
from __future__ import annotations

import http.client
import io
import json
import os
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
from scipy import ndimage as nd

HERE = Path(__file__).resolve().parent
EVENT = json.loads(Path(os.environ.get('SNOWWATCH_EVENT') or HERE / 'event.json').read_text(encoding='utf-8'))
V = 3                                                              # raised when a part is made another way
J = 3                                                              # raised when the parts are put together another way: index.js does it again then
H = timedelta(hours=1)
UA = {'User-Agent': 'weather-maps/1.0'}


def at(s):
    return datetime.strptime(s, '%Y-%m-%dT%H:%MZ').replace(tzinfo=timezone.utc)


T0, T1 = map(at, EVENT['totals'])                                  # the days whose gusts and snow are counted
A0, A1 = map(at, EVENT.get('track') or EVENT['totals'])            # the hours in which the low is followed
# a watch of days (days.py) follows no low: no pressure is fetched for it, and the gusts only where they cost little
TM = [A0 + 3 * k * H for k in range(int((A1 - A0) / H) // 3 + 1)] if EVENT.get('track') else []
GUSTY = {'ifs', 'mogreps', 'gefs', 'icon'} if TM else {'ifs', 'gefs'}
HRS = np.array([(t - A0) / H for t in TM])
SIX = [T0 + 6 * k * H for k in range(int((T1 - T0) / H) // 6 + 1)]    # the hours at which rain so far and the temperature are taken
WET = .2                                                            # mm in the 12 hours before: the ground is wet
LA, NA = np.arange(68, 35.9, -.25), np.arange(-62, 30.1, .25)      # the Atlantic and Europe: the pressure
LB, NB = np.arange(61.5, 48.4, -.25), np.arange(-12, 4.1, .25)     # the British Isles: gusts, snow, rain and ice
CELLS = json.loads((HERE / 'cells.json').read_text(encoding='utf-8'))
SOUTH, ISLES = np.array(CELLS['south']), np.array(CELLS['isles'])
GUIDE = np.array([[(at(t) - A0) / H, la, lo] for t, la, lo in EVENT.get('guide', [])])
MPH = 2.236936
R, KM = 6371.0, 111.195

# id, name, members, which hours it runs, how it is fetched
ENSEMBLES = {
    'ifs': ('ECMWF ENS', 51), 'aifs': ('ECMWF AIFS ENS', 51), 'mogreps': ('Met Office MOGREPS-G', 18), 'gefs': ('NOAA GEFS', 31),
    'aigefs': ('NOAA AIGEFS', 31), 'icon': ('DWD ICON-EPS', 40), 'geps': ('Canadian GEPS', 21),
}


# ── fetching ──────────────────────────────────────────────────────────────────
class Gone(Exception):
    """A file that is not there (yet)."""


def get(url, rng=None, tries=6, pace=None, timeout=60):
    err = None
    for k in range(tries):
        if pace:
            pace()
        try:
            h = dict(UA)
            if rng:
                h['Range'] = f'bytes={rng[0]}-{rng[1]}' if rng[0] >= 0 else f'bytes={rng[0]}'     # negative: the last n bytes
            with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=timeout) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code in (403, 404):
                raise Gone(url) from None
            err = e
        except Exception as e:                                     # noqa: BLE001  (a line that dropped: once more)
            err = e
        time.sleep(1.5 * (k + 1))
    raise RuntimeError(f'{url}: {err}')


class Pace:
    """At most n requests a minute."""

    def __init__(self, n):
        self.dt, self.next, self.lock = 60 / n, 0.0, threading.Lock()

    def __call__(self):
        with self.lock:
            now = time.time()
            t = max(now, self.next)
            self.next = t + self.dt
        if t > now:
            time.sleep(t - now)


def each(jobs, fetch, use, workers=12):
    """Downloads side by side, read one at a time (ecCodes and HDF5 want one thread)."""
    with ThreadPoolExecutor(workers) as ex:
        it, live = iter(jobs), {}

        def more():
            for j in it:
                live[ex.submit(fetch, j)] = j
                return True
            return False

        for _ in range(workers * 2):
            if not more():
                break
        while live:
            f = next(as_completed(live))
            j = live.pop(f)
            use(j, f.result())
            more()


# ── grids ─────────────────────────────────────────────────────────────────────
_maps = {}


def to_grid(v, la0, lo0, dla, dlo, lat, lon, order=1):
    """A field (first row la0, first column lo0, signed steps) at lat x lon; plain picking where the grids agree."""
    ny, nx = v.shape
    key = (ny, nx, la0, lo0, dla, dlo, len(lat), lat[0], lon[0], order)
    if key not in _maps:
        fy, fx = (lat - la0) / dla, ((lon - lo0) % 360) / dlo
        same = np.allclose(fy, np.round(fy), atol=1e-4) and np.allclose(fx, np.round(fx), atol=1e-4)
        _maps[key] = (fy, fx, same)
    fy, fx, same = _maps[key]
    if same:
        return v[np.ix_(np.round(fy).astype(int), np.round(fx).astype(int) % nx)].astype('f4')
    p = 6
    y0, y1 = max(0, int(fy.min()) - p), min(ny, int(fy.max()) + p + 2)
    un = np.unwrap(fx * 2 * np.pi / nx) * nx / 2 / np.pi
    x0, n = int(np.floor(un[0])) - p, int(np.ptp(un)) + 2 * p + 3
    patch = v[y0:y1][:, np.arange(x0, x0 + n) % nx]
    return nd.map_coordinates(patch, np.meshgrid(fy - y0, un - x0, indexing='ij'), order=order, mode='nearest').astype('f4')


def grib(raw):
    """Every message in raw: (keys, values as rows from the first latitude, or 1-D for triangles, grid)."""
    import eccodes as ec
    pos, out = 0, []
    while (a := raw.find(b'GRIB', pos)) >= 0:
        n = int.from_bytes(raw[a + 8:a + 16], 'big')
        if raw[a + 7] != 2 or a + n > len(raw) or raw[a + n - 4:a + n] != b'7777':
            pos = a + 4
            continue
        g = ec.codes_new_from_message(raw[a:a + n])

        def k(s, t=int):
            return ec.codes_get(g, s, t)

        keys = dict(num=k('perturbationNumber') if ec.codes_is_defined(g, 'perturbationNumber') else 0,
                    cat=k('parameterCategory'), par=k('parameterNumber'), units=k('units', str), a=k('startStep'), b=k('endStep'))
        if ec.codes_get(g, 'bitmapPresent'):                       # gaps (snow depth has no value over the sea)
            ec.codes_set(g, 'missingValue', 1e20)
            v = ec.codes_get_values(g)
            v = np.where(v > 9e19, np.nan, v)
        else:
            v = ec.codes_get_values(g)
        grid = None
        if k('gridType', str) == 'regular_ll':
            v = v.reshape(k('Nj'), k('Ni'))
            dla = k('jDirectionIncrementInDegrees', float) * (1 if k('jScansPositively') else -1)
            grid = (k('latitudeOfFirstGridPointInDegrees', float), k('longitudeOfFirstGridPointInDegrees', float), dla, k('iDirectionIncrementInDegrees', float))
        ec.codes_release(g)
        out.append((keys, v, grid))
        pos = a + n
    return out


_shore = {}


def ashore(v, land, key):
    """A field that has values on land only, carried on over the sea from the nearest land, so that a coastal cell of our map never
    takes a share of a model's sea. `land`: the model's own land; `key`: which grid it is."""
    if key not in _shore:
        _shore[key] = nd.distance_transform_edt(~land, return_indices=True, return_distances=False)
    i, j = _shore[key]
    return v[i, j]


class Part:
    """What one run of one ensemble gives: the pressure of every member at every time, and at every sixth hour of the days watched
    its snow (fallen so far, and lying), its rain, its temperature and the highest gust of the six hours before."""

    def __init__(self, ens, run):
        self.ens, self.run, self.n = ens, run, ENSEMBLES[ens][1]
        self.msl = np.full((self.n, len(TM), len(LA), len(NA)), np.nan, 'f4')
        six = (self.n, len(SIX), len(LB), len(NB))
        self.gust = np.full((self.n, len(SIX) - 1, len(LB), len(NB)), np.nan, 'f4')     # mph, in the six hours to each of SIX but the first
        self.flakes = np.full(six, np.nan, 'f4')                   # mm of melted snow fallen so far, at SIX
        self.fell = np.full(six, np.nan, 'f4')                     # mm of rain and melted snow so far, at SIX
        self.t2 = np.full(six, np.nan, 'f4')                       # Celsius, at SIX
        self.deep = np.full(six, np.nan, 'f4')                     # cm of snow lying, at SIX, where the model says
        self.water = np.full(six, np.nan, 'f4')                    # and mm of water in it, where it says only that
        for k, t in enumerate(SIX):
            if self.step(t) <= 0:
                self.fell[:, k] = self.flakes[:, k] = 0
        self.bytes = 0

    def step(self, t):
        return int((t - self.run) / H)

    def times(self, every=3):
        """The times at which the low is looked for that this run has."""
        return [t for t in TM if self.step(t) >= 0 and self.step(t) % every == 0]

    def hours(self, every):
        """The ends of the stretches of `every` hours that make up the days watched."""
        return [t for t in (T0 + every * (k + 1) * H for k in range(int((T1 - T0) / H) // every)) if t > self.run]

    def blow(self, m, g, t):                                       # m/s, in the hours to t
        k = next(k for k, s in enumerate(SIX) if t <= s) - 1
        self.gust[m, k] = np.fmax(self.gust[m, k], g * MPH)

    def look(self):
        """The hours at which rain so far, the temperature and the snow are taken that this run has not begun after."""
        return [t for t in SIX if self.step(t) >= 0]


# ── the ensembles ─────────────────────────────────────────────────────────────
GOOGLE = 'https://storage.googleapis.com/ecmwf-open-data/'
ECAWS = 'https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com/'


def ecmwf(p):
    """The IFS: 50 members and the main run as the control. The AIFS: 50 and its control; it gives no gusts."""
    ifs = p.ens == 'ifs'
    day, hh = f'{p.run:%Y%m%d}', f'{p.run:%H}'
    base = f'{day}/{hh}z/' + ('ifs' if ifs else 'aifs-ens') + '/0p25/'
    names = ('oper/{0}-oper-fc', 'enfo/{0}-enfo-ef') if ifs else ('enfo/{0}-enfo-cf', 'enfo/{0}-enfo-pf')
    want = {}
    for t in p.times(3 if ifs else 6):
        want.setdefault(t, set()).add('msl')
    for t in SIX:
        if p.step(t) > 0:
            want.setdefault(t, set()).update(('tp', 'sf', '2t'))
    if ifs:
        for t in p.hours(3):
            want.setdefault(t, set()).add('gust')
        for t in p.look():                                         # the water in the snow that lies, and how dense it is
            want.setdefault(t, set()).update(('sd', 'rsn'))
        want[p.look()[0]].add('lsm')

    def index(t):
        rows = []
        for k, name in enumerate(names):
            f = base + name.format(f'{day}{hh}0000-{p.step(t)}h')
            try:
                u = GOOGLE + f
                text = get(u + '.index')
            except Gone:                                           # a step the copy has not got yet
                u = ECAWS + f
                text = get(u + '.index')
            for line in text.decode().splitlines():
                x = json.loads(line) if line else {}
                if x.get('levtype') != 'sfc':
                    continue
                q = 'gust' if x['param'] in ('10fg', '10fg3') else x['param']
                if q in want[t]:
                    rows.append((t, q, int(x.get('number', 0)) if k else 0, u + '.grib2', x['_offset'], x['_length']))
        return rows

    with ThreadPoolExecutor(8) as ex:
        jobs = [j for r in ex.map(index, sorted(want)) for j in r]
    first = [j for j in jobs if j[1] == 'lsm'][:1]                 # the same for every member
    jobs = [j for j in jobs if j[1] != 'lsm']
    snow, land = {}, None
    for j in first:
        _, v, g = grib(get(j[3], (j[4], j[4] + j[5] - 1)))[0]
        land = to_grid(v, *g, LB, NB) > .5

    def use(j, raw):
        t, q, m = j[:3]
        p.bytes += len(raw)
        keys, v, g = grib(raw)[0]
        if q == 'msl':
            p.msl[m, TM.index(t)] = to_grid(v, *g, LA, NA) / 100
        elif q == 'gust':
            p.blow(m, to_grid(v, *g, LB, NB), t)
        elif q == '2t':
            p.t2[m, SIX.index(t)] = to_grid(v, *g, LB, NB) - 273.15
        elif q in ('tp', 'sf'):
            (p.fell if q == 'tp' else p.flakes)[m, SIX.index(t)] = to_grid(v, *g, LB, NB) * (1000 if keys['units'].startswith('m') else 1)
        else:                                                      # sd in metres of water, rsn in kg a cubic metre
            snow[(m, t, q)] = to_grid(v, *g, LB, NB)
            if (m, t, 'sd') in snow and (m, t, 'rsn') in snow:
                p.deep[m, SIX.index(t)] = ashore(snow.pop((m, t, 'sd')) * 1e5 / np.maximum(snow.pop((m, t, 'rsn')), 50), land, 'ifs')

    each(jobs, lambda j: get(j[3], (j[4], j[4] + j[5] - 1)), use, 14)


def stretches(idx, hit):
    """Neighbouring messages of a GRIB file joined into as few requests as can be: (first byte, last byte)."""
    off, out, k = [int(x[1]) for x in idx] + [None], [], 0
    while k < len(hit):
        e = k
        while e + 1 < len(hit) and hit[e + 1] == hit[e] + 1:
            e += 1
        out.append((off[hit[k]], (off[hit[e] + 1] or off[hit[e]] + 4000000) - 1))
        k = e + 1
    return out


NOAA = 'https://noaa-gefs-pds.s3.amazonaws.com', 'https://storage.googleapis.com/gfs-ensemble-forecast-system'


def noaa(url, rng=None):
    """From Google's copy, which gives the server 1 MB a second where Amazon gives 0.05 (30 Dec 2026); Amazon's when it has not got it."""
    try:
        return get(url.replace(*NOAA), rng, tries=1)
    except (Gone, RuntimeError):
        return get(url, rng)


def gefs(p):
    """0.25 degrees, 3-hourly. Its snowfall is the precipitation that its own types call snow, its lying snow the depth it gives; its gusts
    are those of each third hour."""
    day, hh = f'{p.run:%Y%m%d}', f'{p.run:%H}'
    ends, tr = set(p.hours(3)), set(p.times(3))
    part = {}

    def one(j):
        t, m = j
        u = f'https://noaa-gefs-pds.s3.amazonaws.com/gefs.{day}/{hh}/atmos/pgrb2sp25/ge{"c00" if m == 0 else f"p{m:02d}"}.t{hh}z.pgrb2s.0p25.f{p.step(t):03d}'
        idx = [x.split(':') for x in noaa(u + '.idx').decode().splitlines() if x]
        want = ({'PRMSL'} if t in tr else set()) | ({'GUST', 'APCP', 'CSNOW', 'CICEP', 'CFRZR', 'CRAIN'} if t in ends else set()) | ({'SNOD'} if t in SIX else set())
        warm = t in SIX
        return b''.join(noaa(u, r) for r in stretches(idx, [i for i, x in enumerate(idx) if x[3] in want or (warm and x[3] == 'TMP' and x[4].startswith('2 m '))]))

    def use(j, raw):
        t, m = j
        p.bytes += len(raw)
        f = {}
        for k, v, g in grib(raw):
            c = (k['cat'], k['par'])
            if c == (3, 1):
                p.msl[m, TM.index(t)] = to_grid(v, *g, LA, NA) / 100
            elif c == (2, 22):
                p.blow(m, to_grid(v, *g, LB, NB), t)
            elif c == (0, 0):
                p.t2[m, SIX.index(t)] = to_grid(v, *g, LB, NB) - 273.15
            elif c == (1, 11):
                a = to_grid(v, *g, LB, NB)
                p.deep[m, SIX.index(t)] = ashore(a, np.isfinite(a), 'gefs') * 100
            elif c[0] == 1 and c[1] in (8, 192, 193, 194, 195):
                f[c[1]] = (np.nan_to_num(to_grid(v, *g, LB, NB)), k['a'], k['b'])
        if 8 in f and 195 in f:
            kinds = sum(f[c][0] for c in (192, 193, 194, 195) if c in f)
            share = np.where(kinds > 0, f[195][0] / np.maximum(kinds, 1e-6), 0)
            part[(m, t)] = (f[8][0], share, f[8][1], f[8][2])

    each([(t, m) for t in sorted(ends | tr | set(p.look())) for m in range(p.n)], one, use, 14)
    for m in range(p.n):                                           # the totals start again every 6 hours: 66-69, then 66-72
        if not all((m, t) in part for t in ends):
            continue
        s, fell = np.zeros((len(LB), len(NB)), 'f4'), np.zeros((len(LB), len(NB)), 'f4')
        p.fell[m, 0] = p.flakes[m, 0] = 0
        for t in sorted(ends):
            mm, share, a, b = part[(m, t)]
            before = part.get((m, t - 3 * H))
            if b - a == 6 and before is not None and before[2] == a:
                mm = np.maximum(mm - before[0], 0)
            elif b - a == 6:
                mm = mm / 2
            s += mm * share
            fell = fell + mm
            if t in SIX:
                p.fell[m, SIX.index(t)], p.flakes[m, SIX.index(t)] = fell, s


def aigefs(p):
    """NOAA's AI ensemble, 6-hourly: the pressure is among the last two messages, so one request for the end of each file. From NOAA's own
    server, which shuts the door on anybody in a hurry. (The files of the same name on Amazon, EAGLE_ensemble, are another, experimental
    ensemble: on 29 Dec 2026 even its control was up to 23 hPa from this one's after 66 hours.)"""
    day, hh = f'{p.run:%Y%m%d}', f'{p.run:%H}'
    base = f'https://nomads.ncep.noaa.gov/pub/data/nccf/com/aigefs/prod/aigefs.{day}/{hh}'
    name = '/mem{0:03d}/model/atmos/grib2/aigefs.t' + hh + 'z.sfc.f{1:03d}.grib2'
    ts, pace = p.times(6), Pace(55)

    def use(j, raw):
        t, m = j
        p.bytes += len(raw)
        for k, v, g in grib(raw):
            if (k['cat'], k['par']) == (3, 1):
                p.msl[m, TM.index(t)] = to_grid(v, *g, LA, NA) / 100

    each([(t, m) for t in ts for m in range(p.n)], lambda j: get(base + name.format(j[1], p.step(j[0])), (-1700000, 0), pace=pace), use, 3)


def icon(p):
    """ICON-EU-EPS (13 km triangles) with the global ICON-EPS (26 km) west of its edge at 23.5 W; the same 40 members."""
    from scipy.spatial import cKDTree
    base, r = 'https://opendata.dwd.de/weather/nwp/v1/m/', f'{p.run:%Y-%m-%dT%H}%3A00'

    def url(mod, f, s, e=None):
        return f'{base}{mod}/p/{f}/r/{r}/' + (f'e/{e:02d}/' if e else '') + f's/PT{s:03d}H00M.grib2'

    def fixed(mod, f):
        for e in (None, 1):
            try:
                return grib(get(url(mod, f, 0, e), tries=2))[0][1]
            except Gone:
                pass
        raise Gone(f'{mod} {f}')

    def xyz(la, lo):
        return np.stack([np.cos(la) * np.cos(lo), np.cos(la) * np.sin(lo), np.sin(la)], -1)

    def weights(mod, lat, lon, far):
        la, lo = fixed(mod, 'CLAT'), fixed(mod, 'CLON')
        if np.abs(la).max() > 2:
            la, lo = np.radians(la), np.radians(lo)
        q = xyz(*np.meshgrid(np.radians(lat), np.radians(lon), indexing='ij'))
        d, i = cKDTree(xyz(la, lo)).query(q, k=4)
        w = 1 / np.maximum(d, 1e-5) ** 2
        w /= w.sum(-1, keepdims=True)
        w[d[..., 0] * R > far] = np.nan
        return i, w.astype('f4')

    eu, gl = 'icon-eu-eps', 'icon-eps'
    ia, wa = weights(eu, LA, NA, 14)
    ib, wb = weights(eu, LB, NB, 14)
    ga, va = weights(gl, LA, NA, 40)
    hs = fixed(gl, 'HSURF')
    west = ~np.isfinite(wa[..., 0])
    ts, six = p.times(3), [t for t in SIX if p.step(t) > 0]
    far = np.full((p.n, len(TM), int(west.sum())), np.nan, 'f4')
    part = {}
    jobs = [(eu, 'PMSL', t, e) for t in ts for e in range(1, 41)] + [(gl, 'PS', t, e) for t in p.times(6) for e in range(1, 41)]
    jobs += [(eu, 'VMAX_10M', t, e) for t in p.hours(1) for e in range(1, 41) if 'icon' in GUSTY]
    jobs += [(eu, f, t, e) for f in ('SNOW_GSP', 'SNOW_CON', 'TOT_PREC', 'T_2M') for t in six for e in range(1, 41)]

    def use(j, raw):
        mod, f, t, e = j
        p.bytes += len(raw)
        v = grib(raw)[-1][1]
        if f == 'PMSL':
            p.msl[e - 1, TM.index(t)] = (v[ia] * wa).sum(-1) / 100
        elif f == 'PS':
            sea = v * np.exp(9.80665 * hs / (287.05 * (273.15 + .00325 * hs)))
            far[e - 1, TM.index(t)] = (sea[ga] * va).sum(-1)[west] / 100
        elif f == 'VMAX_10M':
            p.blow(e - 1, (v[ib] * wb).sum(-1), t)
        elif f == 'TOT_PREC':
            p.fell[e - 1, SIX.index(t)] = (v[ib] * wb).sum(-1)
        elif f == 'T_2M':
            p.t2[e - 1, SIX.index(t)] = (v[ib] * wb).sum(-1) - 273.15
        else:                                                      # the snow of its two kinds of cloud
            part[(e - 1, t, f)] = (v[ib] * wb).sum(-1)
            if (e - 1, t, 'SNOW_GSP') in part and (e - 1, t, 'SNOW_CON') in part:
                p.flakes[e - 1, SIX.index(t)] = part.pop((e - 1, t, 'SNOW_GSP')) + part.pop((e - 1, t, 'SNOW_CON'))

    each(jobs, lambda j: get(url(j[0], j[1], p.step(j[2]), j[3])), use, 16)
    have = np.isfinite(far).any(axis=(0, 2))
    for m in range(p.n):                                           # the global run is 6-hourly: its 3-hour gaps are filled in time
        for t in ts:
            q = TM.index(t)
            if not have[q]:
                a, b = np.nonzero(have[:q])[0], np.nonzero(have[q:])[0]
                if len(a) and len(b):
                    lo, hi = a[-1], q + b[0]
                    w = (HRS[q] - HRS[lo]) / (HRS[hi] - HRS[lo])
                    far[m, q] = far[m, lo] * (1 - w) + far[m, hi] * w
            p.msl[m, q][west] = far[m, q]


_line = threading.local()                                          # a thread keeps its connection: a new one for every piece costs more than the piece


class Web(io.RawIOBase):
    """A file on the web of which only the asked-for stretches are fetched."""

    def __init__(self, url, block=1 << 16):
        self.url, self.block, self.pos, self.read_ = url, block, 0, 0
        self.have = []                                             # (first byte, bytes), as fetched
        first = self._fetch(0, block - 1, head=True)
        self.have.append((0, first))

    def _fetch(self, a, b, head=False):
        host, path = self.url.split('/', 3)[2:]
        for k in range(6):
            c = getattr(_line, 'c', None)
            if c is None or c.host != host:
                c = _line.c = http.client.HTTPSConnection(host, timeout=60)
            try:
                c.request('GET', '/' + path, headers={**UA, 'Range': f'bytes={a}-{b}'})
                r = c.getresponse()
                d = r.read()
                if r.status in (403, 404):
                    raise Gone(self.url)
                if r.status != 206:
                    raise OSError(f'{r.status} {r.reason}')
                if head:
                    self.size = int(r.headers['Content-Range'].split('/')[1])
                self.read_ += len(d)
                return d
            except Gone:
                raise
            except Exception as e:                                 # noqa: BLE001  (a line that was let go: a new one, at once)
                err, _line.c = e, None
                c.close()
            time.sleep(k)
        raise RuntimeError(f'{self.url}: {err}')

    def index(self):
        """What HDF5 will ask for before the first value: the file's end and its table of chunks. It would fetch them one small piece at a time
        with every other file waiting for it (29 Dec 2026: 35 pieces a file, two thirds of the ten minutes and more a run took)."""
        d = self.have[0][1]
        if self.size < 6e6:                                        # a small file: all of it
            if self.size > len(d):
                self.have.append((len(d), self._fetch(len(d), self.size - 1)))
            return
        k = d.find(b'TREE\x01\x01')                                # the table's root: where each of its leaves is
        n = int.from_bytes(d[k + 6:k + 8], 'little') if k >= 0 else 0
        kids = [int.from_bytes(d[q:q + 8], 'little') for q in range(k + 64, k + 64 + 48 * n, 48)] if k + 64 + 48 * n <= len(d) else []
        self.ahead([(a, a + 3136) for a in kids if 0 < a < self.size - 3136] + [(self.size - 65536, self.size)], 150000)

    def ahead(self, spans, gap=60000):
        """Stretches that will be wanted, fetched together: neighbours in one request."""
        spans, out = sorted(spans), []
        for a, b in spans:
            if out and a - out[-1][1] <= gap:
                out[-1][1] = max(out[-1][1], b)
            else:
                out.append([a, b])
        for a, b in out:
            self.have.append((a, self._fetch(a, b - 1)))

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, o, whence=0):
        self.pos = o if whence == 0 else self.pos + o if whence == 1 else self.size + o
        return self.pos

    def readinto(self, buf):
        n = min(len(buf), self.size - self.pos)
        if n <= 0:
            return 0
        for a, d in reversed(self.have):
            if a <= self.pos < a + len(d):
                k = min(n, a + len(d) - self.pos)
                buf[:k] = d[self.pos - a:self.pos - a + k]
                self.pos += k
                return k
        a = self.pos // self.block * self.block
        self.have.append((a, self._fetch(a, min(self.size, a + self.block) - 1)))
        return self.readinto(buf)


def mogreps(p):
    """The Met Office's 18 members, 20 km, NetCDF: a file an hour and a field. Only the pieces over our maps are fetched."""
    import h5py
    base = f'https://met-office-global-ensemble-model-data.s3.eu-west-2.amazonaws.com/global-ensemble/{p.run:%Y/%m/%d}/T{p.run:%H}00Z/'
    P, S, G, M = 'pressure_at_mean_sea_level', 'snowfall_accumulation-PT01H', 'wind_gust_at_10m_max-PT01H', 'landsea_mask'
    L, C, D = 'rainfall_accumulation-PT01H', 'temperature_at_screen_level', 'snow_depth_water_equivalent'
    jobs = [(t, P) for t in p.times(3)] + [(t, f) for f in ((S, L, G) if 'mogreps' in GUSTY else (S, L)) for t in p.hours(1)] + [(t, f) for f in (C, D) for t in p.look()]
    lock = threading.Lock()                                        # HDF5 one thread at a time; the fetching itself side by side
    seen, six, flakes = np.zeros(p.n, int), np.zeros_like(p.fell), np.zeros_like(p.fell)
    where = {}

    def one(j):
        t, f = j
        w = Web(f'{base}{t:%Y%m%dT%H%M}Z-PT{p.step(t):04d}H00M-{f}.nc')
        w.index()
        lat, lon = (LA, NA) if f == P else (LB, NB)
        with lock:
            h = h5py.File(io.BufferedReader(w, 1 << 16), 'r')
            d = next(v for v in h.values() if getattr(v, 'ndim', 0) == 3 or (f == M and getattr(v, 'ndim', 0) == 2 and v.shape[-1] > 100))
            la, lo = h['latitude'][:], h['longitude'][:]
            y0, y1 = np.searchsorted(la, (lat[-1] - 1, lat[0] + 1))
            x0, x1 = np.searchsorted(lo, (lon[0] - 1, lon[-1] + 1))
            if f == M:                                             # which of its cells are land: the same for every member and hour
                a = d[(0,) * (d.ndim - 2) + (slice(y0, y1), slice(x0, x1))]
                h.close()
                return a, w.read_
            cm, cy, cx = d.chunks
            spans = []
            for m in range(0, d.shape[0], cm):
                for y in range(y0 // cy * cy, y1, cy):
                    for x in range(x0 // cx * cx, x1, cx):
                        c = d.id.get_chunk_info_by_coord((m, y, x))
                        if c.byte_offset is not None:
                            spans.append((c.byte_offset, c.byte_offset + c.size))
        w.ahead(spans)
        with lock:
            a = d[:, y0:y1, x0:x1].astype('f4')
            fill = d.attrs.get('_FillValue')
            h.close()
        if fill is not None:
            a[a == np.float32(np.ravel(fill)[0])] = np.nan
        where[f] = np.meshgrid((lat - la[y0]) / (la[1] - la[0]), (lon - lo[x0]) / (lo[1] - lo[0]), indexing='ij')
        return a, w.read_

    def use(j, got):
        t, f = j
        a, n = got
        p.bytes += n
        for m in range(min(p.n, len(a))):
            g = nd.map_coordinates(ashore(a[m], land, 'mogreps') if f == D else a[m], where[f], order=3 if f == P else 1, mode='nearest')
            if f == P:
                p.msl[m, TM.index(t)] = g / 100
            elif f == G:
                p.blow(m, g, t)
            elif f == C:
                p.t2[m, SIX.index(t)] = g - 273.15
            elif f == D:
                p.water[m, SIX.index(t)] = np.maximum(g, 0) * 1000
            else:
                k = next(k for k, s in enumerate(SIX) if t <= s)
                six[m, k] += np.maximum(g, 0) * 1000
                seen[m] += 1
                if f == S:
                    flakes[m, k] += np.maximum(g, 0) * 1000

    land = one((p.look()[0], M))[0] > .5
    each(jobs, one, use, 16)
    full = seen == 2 * len(p.hours(1))
    p.flakes[full], p.fell[full] = np.cumsum(flakes, 1)[full], np.cumsum(six, 1)[full]


def geps(p):
    """Environment Canada, 21 members at half a degree; every member in one file per field. It gives no gusts."""
    day, hh = f'{p.run:%Y%m%d}', f'{p.run:%H}'

    def url(f, s):
        return f'https://dd.weather.gc.ca/{day}/WXO-DD/ensemble/geps/grib2/raw/{hh}/{s:03d}/CMC_geps-raw_{f}_latlon0p5x0p5_{day}{hh}_P{s:03d}_allmbrs.grib2'

    def use(j, raw):
        f, t = j
        p.bytes += len(raw)
        for k, v, g in grib(raw):
            if f.startswith('PRMSL'):
                p.msl[k['num'], TM.index(t)] = to_grid(v, *g, LA, NA, 3) / 100
            elif f.startswith('TMP'):
                p.t2[k['num'], SIX.index(t)] = to_grid(v, *g, LB, NB) - 273.15
            elif f.startswith('SNOD'):
                p.deep[k['num'], SIX.index(t)] = to_grid(ashore(v, np.isfinite(v), 'geps'), *g, LB, NB) * 100
            else:
                (p.fell if f.startswith('APCP') else p.flakes)[k['num'], SIX.index(t)] = to_grid(v, *g, LB, NB) * (1000 if k['units'].startswith('m') else 1)

    six = [(f, t) for f in ('APCP_SFC_0', 'ASNOW_SFC_0') for t in SIX if p.step(t) > 0] + [(f, t) for f in ('TMP_TGL_2m', 'SNOD_SFC_0') for t in p.look()]
    each([('PRMSL_MSL_0', t) for t in p.times(3)] + six, lambda j: get(url(j[0], p.step(j[1]))), use, 6)


FIELDS = ('flakes', 'fell', 'deep', 'water', 't2', 'gust')
FETCH = {'ifs': ecmwf, 'aifs': ecmwf, 'mogreps': mogreps, 'gefs': gefs, 'aigefs': aigefs, 'icon': icon, 'geps': geps}


# ── following the low ─────────────────────────────────────────────────────────
def guide(h):
    return np.stack([np.interp(h, GUIDE[:, 0], GUIDE[:, 1]), np.interp(h, GUIDE[:, 0], GUIDE[:, 2])], -1)


def dist(a, b):
    la, lb = np.radians(a[..., 0]), np.radians(b[..., 0])
    d = np.radians(a[..., 1] - b[..., 1])
    return R * np.arccos(np.clip(np.sin(la) * np.sin(lb) + np.cos(la) * np.cos(lb) * np.cos(d), -1, 1))


def smooth(f, km, la):
    """A Gaussian of the same width in kilometres at every latitude; f is [member, lat, lon]. One kernel length for all
    rows: where the length stepped from row to row, the second derivatives drew false troughs along those latitudes."""
    s = km / (.25 * KM)
    g = nd.gaussian_filter1d(f, s, axis=1, mode='nearest', truncate=4.5)
    out = np.empty_like(g)
    sx = s / np.cos(np.radians(la))
    r = int(np.ceil(4.2 * sx.max()))
    for j in range(g.shape[1]):
        out[:, j] = nd.gaussian_filter1d(g[:, j], sx[j], axis=1, mode='nearest', radius=r)
    return out


def spin(p, la):
    """Geostrophic vorticity (1e-5 per second) of pressure fields in hPa, [member, lat, lon]."""
    dy = .25 * KM * 1e3
    c = np.cos(np.radians(la))[None, :, None]
    f = 2 * 7.292e-5 * np.sin(np.radians(la))[None, :, None]
    q = p * 100
    lap = (np.roll(q, 1, 1) + np.roll(q, -1, 1) - 2 * q) / dy ** 2 + (np.roll(q, 1, 2) + np.roll(q, -1, 2) - 2 * q) / (dy * c) ** 2
    lap[:, [0, -1]] = 0
    lap[:, :, [0, -1]] = 0
    return lap / (1.25 * f) * 1e5


def peak(f, j, i, la, lo):
    """Where an extreme lies between the cells, from a parabola through its neighbours."""
    def off(a, b, c):
        d = a - 2 * b + c
        return 0 if abs(d) < 1e-9 else float(np.clip(.5 * (a - c) / d, -.5, .5))
    dj = off(f[j - 1, i], f[j, i], f[j + 1, i]) if 0 < j < len(f) - 1 else 0
    di = off(f[j, i - 1], f[j, i], f[j, i + 1]) if 0 < i < f.shape[1] - 1 else 0
    return la[j] - .25 * dj, lo[i] + .25 * di


FOOT = np.hypot(*np.mgrid[-7:8, -11:12] * np.array([1, .62])[:, None, None]) <= 6.75        # about 190 km round


def candidates(P, h, near=None):
    """All members at one time: a list per member of (lat, lon, pressure, spin, closed). `near` (km): nothing farther than
    this from the guide, while the low is young."""
    c = guide(h)
    J, I = np.nonzero(np.abs(LA - c[0]) <= 13)[0], np.nonzero(np.abs(NA - c[1]) <= 25)[0]
    la, lo = LA[J], NA[I]
    P = np.array(P[:, J[0]:J[-1] + 1, I[0]:I[-1] + 1], 'f4')
    ok = np.isfinite(P)
    some, res = [m for m in range(len(P)) if ok[m].sum() > 200], [[] for _ in range(len(P))]
    if not some:
        return res
    P, ok = P[some], ok[some]
    if not ok.all():
        i = nd.distance_transform_edt(~ok[0], return_indices=True, return_distances=False)
        P = P[:, i[0], i[1]]
    ins = nd.binary_erosion(ok[0], iterations=5, border_value=1)
    ins[:3] = ins[-3:] = False
    ins[:, :3] = ins[:, -3:] = False
    A = smooth(P, 45, la)
    Z = spin(smooth(P, 110, la), la)
    tops = (nd.maximum_filter(Z, footprint=FOOT[None]) == Z) & (Z > 2.5) & ins
    lows = (nd.minimum_filter(A, footprint=FOOT[None]) == A) & ins
    for q, m in enumerate(some):
        L, T = np.argwhere(lows[q]), np.argwhere(tops[q])
        ll = np.array([peak(A[q], j, i, la, lo) for j, i in L]).reshape(-1, 2)
        tt = np.array([peak(Z[q], j, i, la, lo) for j, i in T]).reshape(-1, 2)
        out = []
        for (j, i), x in zip(L, ll):                               # every closed low, with the strongest spin near its centre
            d = dist(tt, x) if len(tt) else np.array([1e9])
            k = int(np.argmin(d))
            z = float(Z[q][T[k][0], T[k][1]]) if d[k] < 260 else float(max(Z[q, j, i], 0))
            if z > 1.5:
                out.append((*x, float(P[q, j, i]), z, 1))
        for (j, i), x in zip(T, tt):                               # and open waves that belong to none of them
            if not len(ll) or dist(ll, x).min() >= 260:
                out.append((*x, float(P[q, j, i]), float(Z[q, j, i]), 0))
        # south of the Alps a low forms in the lee of the mountains in every westerly storm: never ours
        res[m] = [x for x in out if not (x[0] < 46.2 and x[1] > 4) and (near is None or dist(np.array(x[:2]), c) <= near)]
    return res


def follow(cands, times):
    """The best chain through the candidates (Viterbi); a gap is allowed but costs."""
    n_t, rf, GAP = len(times), guide(times), 1.1
    nodes = [np.array(c, float).reshape(-1, 5) for c in cands]

    def own(k):
        n = nodes[k]
        d = dist(n[:, :2], rf[k]) if len(n) else np.zeros(0)
        room = 450 + 16 * max(0, times[k])
        # a closed low beats a trough; spin counts, but not without end: a deep old low must not outbid the young one we are after
        return np.append(1.6 * np.sqrt(np.clip(n[:, 3], 0, 24) / 12) + 1.7 * n[:, 4] - np.minimum((d / room) ** 2, 9), -GAP)

    S = [own(0)]
    B = [np.full(len(S[0]), -1)]
    last = np.vstack([np.column_stack([nodes[0][:, :2], np.zeros(len(nodes[0])), nodes[0][:, 4]]), [[np.nan] * 4]])
    for k in range(1, n_t):
        o, n = own(k), nodes[k]
        s, b, la = np.empty(len(n) + 1), np.zeros(len(n) + 1, int), np.empty((len(n) + 1, 4))
        if len(n):
            old = np.isfinite(last[:, 0])
            t0 = times[np.where(old, last[:, 2], 0).astype(int)]
            r0, sig = guide(t0), 110 + 50 * (times[k] - t0)
            lat = last[:, 0] + rf[k][0] - r0[:, 0]
            dlo = (rf[k][1] - r0[:, 1]) * np.cos(np.radians(rf[k][0])) / np.cos(np.radians(np.clip(np.nan_to_num(lat, nan=50), 0, 75)))
            want = np.stack([np.nan_to_num(lat, nan=50), np.nan_to_num(last[:, 1] + dlo)], -1)
            cost = np.where(old[None], np.minimum((dist(n[:, None, :2], want[None]) / sig) ** 2, 30), 0)
            # what a low can do: 100 km/h, plus a jump of the centre along its own trough (large only from one closed centre to another)
            far = dist(n[:, None, :2], np.nan_to_num(last[None, :, :2], nan=50))
            reach = 100 * (times[k] - t0)[None] + np.where((n[:, 4, None] > 0) & (np.nan_to_num(last[None, :, 3]) > 0), 330, 150)
            cost = np.where(old[None] & (far > reach), 1e6, cost)
            t = S[-1][None] - cost
            b[:-1], s[:-1] = t.argmax(1), t.max(1) + o[:-1]
            la[:-1] = np.column_stack([n[:, :2], np.full(len(n), k), n[:, 4]])
        a = int(np.argmax(S[-1]))
        s[-1], b[-1], la[-1] = S[-1][a] - GAP, a, last[a]
        S.append(s)
        B.append(b)
        last = la
    c, out = int(np.argmax(S[-1])), np.full((n_t, 5), np.nan)
    for k in range(n_t - 1, -1, -1):
        if c < len(nodes[k]):
            out[k] = nodes[k][c]
        c = int(B[k][c])
    return out


def tidy(tr, times):
    """One unbroken life that comes in from the Atlantic: cut where the low was lost for longer than one missing step or
    3 hours, keep the longest part. A chain that only begins over Europe, or late, is some other low."""
    have, none = np.nonzero(np.isfinite(tr[:, 0]))[0], np.full_like(tr, np.nan)
    if len(have) < 3:
        return none
    step = float(np.median(np.diff(times)))
    cut = np.nonzero(np.diff(times[have]) > max(6.5, 2.1 * step))[0] + 1
    keep = max(np.split(have, cut), key=lambda g: (len(g), np.nansum(tr[g, 3])))
    k = keep[0]
    if len(keep) < 3 or times[k] > 33 or tr[k, 1] > -5:
        return none
    none[keep] = tr[keep]
    return none


def tracks(msl):
    """[member, time, (lat, lon, hPa, spin, closed)], nan where a member has no such low."""
    n = len(msl)
    res, ks, C = np.full((n, len(TM), 5), np.nan), [], [[] for _ in range(n)]
    for k in range(len(TM)):
        if not np.isfinite(msl[:, k, ::8, ::8]).any():
            continue
        ks.append(k)
        for m, c in enumerate(candidates(msl[:, k], HRS[k], 620 if HRS[k] <= 12 else None)):
            C[m].append(c)
    if len(ks) >= 3:
        for m in range(n):
            res[m, ks] = tidy(follow(C[m], HRS[ks]), HRS[ks])
    return res


# ── one run of one ensemble ───────────────────────────────────────────────────
def replace(path, write):
    tmp = path.with_suffix(path.suffix + '.tmp')
    write(tmp)
    for k in range(20):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:                                    # being read just now (Windows)
            time.sleep(.2)
    raise RuntimeError(f'{path} is in use')


def make_part(folder, ens, run):
    t0 = time.time()
    p = Part(ens, run)
    FETCH[ens](p)
    t1 = time.time()
    T = tracks(p.msl)
    d = Path(folder) / 'parts'
    d.mkdir(parents=True, exist_ok=True)

    def write(f):
        with open(f, 'wb') as fh:                                  # to a hundredth of a degree, a cm, a mm and a mph
            np.savez_compressed(fh, track=T.astype('f4'), **{k: np.round(getattr(p, k), 2).astype('f4') for k in FIELDS})

    replace(d / f'{ens}.npz', write)
    whole = int(np.isfinite(p.msl[:, [TM.index(t) for t in p.times(6)]][:, :, ::16, ::16]).all(axis=(1, 2, 3)).sum())
    meta = dict(v=V, event=EVENT['id'], ens=ens, run=f'{run:%Y-%m-%dT%H:%MZ}', members=p.n, whole=whole, low=int(np.isfinite(T[:, :, 0]).any(1).sum()),
                **{k: int(np.isfinite(getattr(p, k)).reshape(p.n, -1).any(1).sum()) for k in FIELDS},
                made=f'{datetime.now(timezone.utc):%Y-%m-%dT%H:%M:%SZ}', seconds=round(time.time() - t0), mb=round(p.bytes / 1e6))
    replace(d / f'{ens}.json', lambda f: f.write_text(json.dumps(meta), encoding='utf-8'))
    print(json.dumps(meta), f'fetched in {t1 - t0:.0f} s, followed in {time.time() - t1:.0f} s', flush=True)


# ── all of them together ──────────────────────────────────────────────────────
def line(tr):
    """A member's track as it is drawn: a smooth curve through fixes that are good to some tens of kilometres, a point an
    hour. -> (hours, lat, lon, hPa) or None"""
    from scipy.interpolate import PchipInterpolator, make_smoothing_spline
    ok = np.isfinite(tr[:, 0])
    if ok.sum() < 3:
        return None
    h, la, lo, p = HRS[ok], tr[ok, 0], tr[ok, 1], tr[ok, 2]
    t = np.arange(h[0], h[-1] + .5)
    c = np.cos(np.radians(53))
    f = (lambda v: make_smoothing_spline(h, v, lam=9.0)(t)) if len(h) >= 5 else (lambda v: PchipInterpolator(h, v)(t))
    return t, f(la), f(lo * c) / c, PchipInterpolator(h, p)(t)


def crossing(ln, lon):
    """Where and when a line first passes a longitude going east: (lat, hour), or None."""
    t, la, lo, _ = ln
    k = np.flatnonzero((lo[:-1] < lon) & (lo[1:] >= lon))
    if not len(k):
        return None
    k = k[0]
    u = (lon - lo[k]) / (lo[k + 1] - lo[k])
    return la[k] + u * (la[k + 1] - la[k]), t[k] + u * (t[k + 1] - t[k])


def path_of(lat):
    for i, q in enumerate(EVENT['paths']):
        if 'below' in q and lat < q['below']:
            return i
    return len(EVENT['paths']) - 1


EDGES = [q['below'] for q in EVENT.get('paths', []) if 'below' in q]


def share(n):
    """Whole per cents that add up to 100: the largest remainders are rounded up."""
    n = np.asarray(n, float)
    q = n / max(n.sum(), 1) * 100
    r = np.floor(q)
    for i in np.argsort(-(q - r))[:int(round(100 - r.sum()))]:
        r[i] += 1
    return [int(x) for x in r]


def ints(a, k=1):
    return None if a is None else [int(round(float(x) * k)) if np.isfinite(x) else -1 for x in a.ravel()]


def at_places(a):
    """A field [.., lat, lon] at the event's places, between the cells."""
    ps = EVENT['places']
    y, x = np.array([(LB[0] - q[1]) / .25 for q in ps]), np.array([(q[2] - NB[0]) / .25 for q in ps])
    return np.stack([nd.map_coordinates(f, [y, x], order=1, mode='nearest') for f in a])


# The snow that lies is each model's own. Where its centre publishes only what falls (ECMWF's AIFS, DWD's ICON-EPS), or the depth in coarse steps (ECMWF's
# ENS: 2 cm; NOAA: 1 cm), it is worked out from the snowfall and the temperature: the cm that lie for a mm of melted snow, by the mean temperature of the six
# hours (KNOTS), the cm that thaw in six hours for a degree above zero, and from what temperature on. Fitted on 29 Dec 2026 on forecasts that give both:
# ECMWF's on its ensemble (on land that was bare, within the step it publishes at 94 of 100 hours; AIFS learnt from the same model), ICON's on the depths of
# ICON-EU over Europe (where it had not been fitted: right about 1 cm in 92 of 100 cells, r .94), NOAA's on GEFS
KNOTS = (-2, 0, 1, 2, 4)
LIES = dict(ifs=((1.0, .57, .46, .42, .42), .2, .3), icon=((.39, .39, .28, .28, .17), .29, 0), gefs=((.77, .52, .16, .12, .12), .05, 1))
LIES['aifs'] = LIES['ifs']
STEP = dict(ifs=1.03, gefs=.5)                                     # cm: half the step in which the depth is published. Within it, the snowfall says how much
DENSE = ((-5, -2, 0), (.8, .65, .55))                              # the Met Office gives the water in the snow: cm for a mm of it, as dense as ECMWF has new snow

# land, as ECMWF has it: over the sea the snow, the rain and the temperature are those of the nearest land, so that a place on the coast has none of the sea's
_land = np.zeros(len(LB) * len(NB), bool)
_land[CELLS['land']] = True
_km, _near = nd.distance_transform_edt(~_land.reshape(len(LB), len(NB)), sampling=(27.8, 16.3), return_indices=True)
SHORE = [np.where(_km <= 60, q, own) for q, own in zip(_near, np.indices(_km.shape))]


def lying(ens, z):
    """The snow on the ground in cm at each of the hours given, of SIX or a part of them [member, hour, lat, lon]."""
    deep, water, T = z['deep'], z['water'], (z['t2'][:, 1:] + z['t2'][:, :-1]) / 2
    fall, own = np.maximum(np.diff(z['flakes'], axis=1), 0), bool(np.isfinite(deep).any())
    if own and ens not in STEP:
        return deep
    out = np.zeros_like(z['flakes'])
    if np.isfinite(water).any():                                   # more water in it is new snow; when some has gone, as much of the depth has
        for k in range(1, out.shape[1]):
            was, now = water[:, k - 1], water[:, k]
            out[:, k] = np.where(now >= was, out[:, k - 1] + (now - was) * np.interp(T[:, k - 1], *DENSE), out[:, k - 1] * now / np.maximum(was, 1e-6))
        return np.where(np.isfinite(water).all(1, keepdims=True), out, np.nan)
    if ens not in LIES:
        return np.full_like(deep, np.nan)
    r, thaw, off = LIES[ens]
    if own:
        out[:, 0] = deep[:, 0]
    for k in range(1, out.shape[1]):
        d = np.maximum(out[:, k - 1] + fall[:, k - 1] * np.interp(T[:, k - 1], KNOTS, r) - thaw * np.maximum(T[:, k - 1] - off, 0), 0)
        out[:, k] = np.clip(d, np.where(deep[:, k] > 0, deep[:, k] - STEP[ens], 0), deep[:, k] + STEP[ens]) if own else d
    return np.where(np.isfinite(T).all(1, keepdims=True) & np.isfinite(z['flakes']).all(1, keepdims=True), out, np.nan)


def rise(D):
    """How much new snow lies at its deepest within the hours given: the rise over the least that has lain since the first of them, so that old
    snow that settles or thaws hides none of the new."""
    return (D - np.minimum.accumulate(D, axis=1)).max(1)


def votes(S):
    """What each forecast brings to the south: the share of its land on which 1 cm of snow or more comes to lie (nan where a model gives none),
    and the vote: 2 when that is half of it or more, 1 from a tenth on, 0 below, -1 without snow of its own."""
    got = np.isfinite(S).any(axis=(1, 2))
    white = np.where(got, (S.reshape(len(S), -1)[:, SOUTH] >= .95).mean(1), np.nan)
    return white, np.where(got, np.select([white >= .495, white >= .095], [2, 1], 0), -1).astype(int)


def moves(lat_at, fields):
    """If the low crosses the meridian at a latitude: the mean of the forecasts that take it there, each the less the farther from it
    (a bell of 45 km). Every half degree; only where some five forecasts have a say. Values on the cells of the British Isles only."""
    out = []
    for L in np.arange(46, 60.1, .5):
        w = np.where(np.isfinite(lat_at), np.exp(-.5 * ((np.nan_to_num(lat_at) - L) / .4) ** 2), 0)
        row = dict(lat=float(L))
        for key, (a, k) in fields.items():
            ok = np.isfinite(a).any(axis=(1, 2)) & (w > .01)
            v = w[ok]
            if not len(v) or v.sum() ** 2 / (v ** 2).sum() < 5 or v.sum() < 2.5:
                continue
            f = np.nansum(a[ok] * v[:, None, None], 0) / np.maximum(np.nansum(np.isfinite(a[ok]) * v[:, None, None], 0), 1e-6)
            row[key] = [int(round(float(x) * k)) for x in f.ravel()[ISLES]]
        if len(row) > 1:
            out.append(row)
    return out


def newest(folder):
    """The newest run of every ensemble, all their forecasts one after another: the ensembles, which of them each forecast is of, the lows' tracks, and
    the weather at each of SIX."""
    d, src, who, T, F = Path(folder) / 'parts', [], [], [], {k: [] for k in ('snow', *FIELDS)}
    for ens, (name, _) in ENSEMBLES.items():
        try:
            meta = json.loads((d / f'{ens}.json').read_text(encoding='utf-8'))
            if meta['v'] != V or meta['event'] != EVENT['id']:
                continue
            with np.load(d / f'{ens}.npz') as z:
                z = {k: z[k] if k in ('track', 'gust') else z[k][:, :, SHORE[0], SHORE[1]] for k in z.files}
            z['t2'][:, 0] = np.where(np.isfinite(z['t2'][:, 0]), z['t2'][:, 0], z['t2'][:, 1])       # a run that begins with the days watched: six hours on
        except (OSError, ValueError, KeyError):
            continue
        T.append(z['track'].astype(float))
        for k in FIELDS:
            F[k].append(z[k])
        F['snow'].append(lying(ens, z))
        src.append(dict(id=ens, name=name, run=meta['run'], members=meta['members'], made=meta['made'],
                        gives=[k for k, got in (('snow', np.isfinite(F['snow'][-1]).any()), ('rain', meta['fell'] and meta['flakes']), ('ice', meta['fell'] and meta['t2']), ('gust', meta['gust'])) if got],
                        **({'worked': 1} if np.isfinite(F['snow'][-1]).any() and not np.isfinite(z['deep']).any() else {})))
        who += [(len(src) - 1, m) for m in range(meta['members'])]
    if not src:
        raise SystemExit('no ensemble has been made yet')
    return src, who, np.concatenate(T), {k: np.concatenate(v) for k, v in F.items()}


def weather(F):
    """What the forecasts bring, from the hours of SIX: the new snow that lies at its deepest (cm), the rain (mm), ice (1 or 0) and the highest gust
    (mph) of the days watched, and the same six hours by six hours."""
    fall = np.maximum(np.diff(F['flakes'], axis=1), 0)
    fell = np.maximum(np.diff(F['fell'], axis=1), 0)
    rain = np.maximum(fell - fall, 0)                              # all that falls but the snow
    # ice: the air is at 0 C or below at the end of the six hours and there was rain, sleet or snow in the 12 hours before
    wet = np.stack([F['fell'][:, k] - F['fell'][:, max(0, k - 2)] >= WET for k in range(1, len(SIX))], 1)
    ice = np.where(np.isfinite(F['fell'][:, 1:]) & np.isfinite(F['t2'][:, 1:]), wet & (F['t2'][:, 1:] <= 0), np.nan).astype('f4')
    six = dict(fall=fall, rain=rain, ice=ice, gust=F['gust'])
    return dict(snow=np.round(rise(F['snow']), 2), rain=np.round(rain.sum(1), 1), ice=ice.max(1), gust=np.round(F['gust'].max(1), 1)), six


def blown(D, t2, gust):
    """The chance that new snow is blown about in a day of a forecast (0 to 1; nan without gusts): as MWUK FROST has it (tools/tcm-frost blend.py
    Drifting: Li and Pomeroy 1997), from the gusts, a mean wind being some two thirds of its gusts over land."""
    from scipy.special import ndtr
    out, wet, new = None, None, D[:, 1:] - np.minimum.accumulate(D, axis=1)[:, 1:]
    for k in range(gust.shape[1]):
        T = np.minimum((t2[:, k] + t2[:, k + 1]) / 2, 0)
        thaw = np.maximum(t2[:, k], t2[:, k + 1]) > 0
        wet = thaw if wet is None else np.where(D[:, k + 1] - D[:, k] >= .2, thaw, wet | thaw)
        wind = gust[:, k] / MPH / 1.55
        mean, wide = np.where(wet, 21, 11.2 + .365 * T + .00706 * T * T + .9 * np.log(3)), np.where(wet, 7, 4.3 + .145 * T + .00196 * T * T)
        p = np.where(new[:, k] >= .95, ndtr((wind - mean) / wide), 0)
        out = p if out is None else np.maximum(out, p)
    return np.where(np.isfinite(gust).all(1) & np.isfinite(D).all(1), out, np.nan)


def days_of(F, six):
    """What the snow outlook of each day watched is made of (outlook.js), on the cells of the British Isles: the share of the forecasts, in per cent,
    in which snow falls, in which 0.2, 1, 5 and 10 cm of new snow come to lie, and in which it is blown about; the mean of all of them; and the
    same for every six hours."""
    n = 24 // 6
    got = np.isfinite(F['snow']).all(axis=(1, 2, 3))
    D, pct, out = F['snow'][got], lambda a: [round(float(v), 1) for v in np.nanmean(a, 0).ravel()[ISLES] * 100], []
    for d in range((len(SIX) - 1) // n):
        a, b = d * n, (d + 1) * n
        new, fall = rise(D[:, a:b + 1]), six['fall'][got][:, a:b]
        p = {f'p{str(k).replace(".", "")}': pct(new >= k - k / 20) for k in (.2, 1, 5, 10)}
        drift = blown(F['snow'][got][:, a:b + 1], F['t2'][got][:, a:b + 1], F['gust'][got][:, a:b])
        more = np.maximum(np.diff(D[:, a:b + 1], axis=1), 0)
        has = new >= .95                                           # and what lies in the middle one of those that have 1 cm or more, where five do
        deep = np.where(has.sum(0) >= 5, np.nan_to_num(np.nanmedian(np.where(has | (has.sum(0) == 0), new, np.nan), 0)), 0)
        out.append(dict(date=f'{SIX[a]:%Y-%m-%d}', fall=pct(fall.max(1) >= .2), p0=p.pop('p02'), **p, drift=pct(drift[np.isfinite(drift).all(axis=(1, 2))]), cm=[round(float(v), 2) for v in new.mean(0).ravel()[ISLES]],
                        deep=[round(float(v), 1) for v in deep.ravel()[ISLES]],
                        six=[dict(at=f'{SIX[a + k]:%Y-%m-%dT%H:%MZ}', fall=pct(fall[:, k] >= .2), cm=[round(float(v), 2) for v in more[:, k].mean(0).ravel()[ISLES]]) for k in range(n)]))
    return dict(n=int(got.sum()), days=out)


def scenarios(cls, count, when, hpa, which, src, F):
    """The likely scenarios: the paths that at least one forecast in twenty takes, three if there are three, the most likely first. For each: how many of every ensemble's forecasts
    take it, when the low crosses the meridian and how deep it is there (the middle ones), and what those forecasts bring in the hours of the storm
    (EVENT['storm']): in how many of them, in per cent, 1 cm of new snow or more comes to lie, how deep it is in the middle one of those, and the
    middle one of their highest gusts."""
    a, b = (SIX.index(at(t)) for t in EVENT['storm'])
    new, gust, out = rise(F['snow'][:, a:b + 1]), F['gust'][:, a:b].max(1), []
    has, blows = np.isfinite(new).all(axis=(1, 2)), np.isfinite(gust).all(axis=(1, 2))
    for i in sorted(range(len(count) - 1), key=lambda i: -count[i]):
        own = cls == i
        if count[i] < (5 if len(out) < 3 else max(5, .05 * len(cls))):                  # a third one is shown even when few forecasts take it
            continue
        s, g = new[own & has], gust[own & blows]
        white = s >= .95
        deep = np.where(white.sum(0) >= 3, np.nan_to_num(np.nanmedian(np.where(white | (white.sum(0) == 0), s, np.nan), 0)), 0) if len(s) >= 5 else None
        cells = lambda f, k=0: [round(float(v), k) if k else int(round(float(v))) for v in f.ravel()[ISLES]]                                       # noqa: E731
        out.append(dict(id=EVENT['paths'][i]['id'], path=i, n=count[i], pct=share(count)[i], by=[int((own & (which == q)).sum()) for q in range(len(src))],
                        at=f'{A0 + float(np.median(when[own])) * H:%Y-%m-%dT%H:%MZ}', hpa=int(round(float(np.median(hpa[own])))), of=dict(snow=len(s), gust=len(g)),
                        **(dict(snow=cells(white.mean(0) * 100), deep=cells(deep, 1)) if len(s) >= 5 else {}), **(dict(gust=cells(np.median(g, 0))) if len(g) >= 5 else {})))
    return out


def before(past, now, n):
    """What the shares are held against: the update that was the newest one twelve hours ago or, early in a watch, its first one if that is five hours old.
    Only one with the paths as they are now, and with all the large ensembles."""
    old = [(datetime.strptime(x['at'], '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=timezone.utc), x) for x in past if x.get('edges') == EDGES and x['n'] >= .9 * n]
    was = [x for t, x in old if t <= now - 12 * H][-1:] or [x for t, x in old if t <= now - 5 * H][:1]
    return dict(at=was[0]['at'], pct=share(was[0]['count'])) if was else None


# the cells a place can be asked for: the British Isles, and the Channel Islands
AREA = np.unique(np.r_[ISLES, [j * len(NB) + i for j, la in enumerate(LB) for i, lo in enumerate(NB) if 49 <= la <= 50 and -3 <= lo <= -1.75 or 49.75 <= la <= 50.25 and -6.5 <= lo <= -6]]).astype(int)
# what the file for the places holds of each forecast in each cell, as whole numbers: how many, and what one of them is
OF_CELL = (('snow', 1, .01), ('rain', 1, .1), ('ice', 1, 1), ('gust', 1, .1), ('deep', len(SIX), .1), ('fall', len(SIX) - 1, .1), ('rain6', len(SIX) - 1, .1), ('ice6', len(SIX) - 1, 1), ('gust6', len(SIX) - 1, .1), ('t2', len(SIX), .1))


def cells_file(path, F, all_, six):
    """Every forecast in every cell, cell after cell, so that a place's few are read without the rest: [cell][forecast][OF_CELL], two bytes each."""
    n = len(F['snow'])
    new = F['snow'] - np.minimum.accumulate(F['snow'], axis=1)
    of = dict(snow=all_['snow'][:, None], rain=all_['rain'][:, None], ice=all_['ice'][:, None], gust=all_['gust'][:, None], deep=new, fall=six['fall'], rain6=six['rain'], ice6=six['ice'], gust6=six['gust'], t2=F['t2'])
    a = np.concatenate([np.where(np.isfinite(of[k]), np.round(of[k] / one), -32768).reshape(n, many, -1)[:, :, AREA] for k, many, one in OF_CELL], 1)
    a.transpose(2, 0, 1).astype('<i2').tofile(path)


def join(folder):
    d = Path(folder)
    src, who, T, F = newest(folder)
    all_, six = weather(F)
    S, W, I, G = (all_[k] for k in ('snow', 'rain', 'ice', 'gust'))
    paths, lon = EVENT['paths'], EVENT['meridian']
    none = len(paths) - 1
    white, vote = votes(S)
    at_ = {'s': at_places(S), 'r': at_places(W), 'i': at_places(I), 'g': at_places(G)}
    lines, cls, lat_at, when, hpa_at = [], np.full(len(T), none), np.full(len(T), np.nan), np.full(len(T), np.nan), np.full(len(T), np.nan)
    for i, tr in enumerate(T):
        ln = line(tr)
        c = crossing(ln, lon) if ln else None
        if c:
            lat_at[i], when[i], cls[i], hpa_at[i] = c[0], c[1], path_of(c[0]), np.interp(c[1], ln[0], ln[3])
        r = dict(s=who[i][0], m=who[i][1], p=int(cls[i]), v=int(vote[i]))
        if vote[i] >= 0:
            r['w'] = int(round(float(white[i]) * 100))
        if ln:
            t, la, lo, hpa = ln
            keep = np.unique(np.r_[np.arange(0, len(t), 2), len(t) - 1])
            r.update(h=int(t[0]), e=int(t[-1]), xy=[round(float(v), 2) for k in keep for v in (lo[k], la[k])], low=int(round(float(hpa.min()))))
        if c:
            r.update(lat=round(float(c[0]), 2), at=round(float(c[1]), 1))
        # what it brings to each place: new snow lying at its deepest in tenths of a cm, rain in mm, ice or none, the highest gust in mph
        for k, (a, m) in {'s': (at_['s'], 10), 'r': (at_['r'], 1), 'i': (at_['i'], 1), 'g': (at_['g'], 1)}.items():
            if np.isfinite(a[i]).all():
                r['at_' + k] = [int(round(float(v) * m)) for v in a[i]]
        lines.append(r)
    count = [int((cls == i).sum()) for i in range(len(paths))]
    seats = [int((vote == k).sum()) for k in (2, 1, 0)]
    # the chance of each kind, in per cent of the forecasts that give it: 1 cm of snow lying, 10 mm of rain, ice, gusts of 50 mph
    chance = {}
    for k, a, least in (('snow', S, .95), ('rain', W, 9.5), ('ice', I, .5), ('gust', G, 49.5)):
        got = np.isfinite(a).any(axis=(1, 2))
        if got.any():
            chance[k] = [int(round(float(v) * 100)) for v in (a[got] >= least).mean(0).ravel()[ISLES]]
    now = f'{datetime.now(timezone.utc):%Y-%m-%dT%H:%M:%SZ}'
    crossed = np.isfinite(when)
    fmt = lambda h: f'{A0 + float(h) * H:%Y-%m-%dT%H:%MZ}'                                                       # noqa: E731
    r = dict(v=V, j=J, event={k: EVENT[k] for k in ('id', 'name', 'about', 'question', 'south', 'days', 'totals', 'track', 'runs', 'ends', 'meridian', 'along')}, updated=now, forecasts=len(T),
             sources=src, votes=dict(n=sum(seats), seats=seats, pct=share(seats)),
             paths=[dict(id=q['id'], name=q['name'], short=q['short'], n=count[i], pct=share(count)[i]) for i, q in enumerate(paths)], edges=[q.get('below') for q in paths[:-1]], lines=lines,
             crosses=dict(median=fmt(np.median(when[crossed])), early=fmt(np.percentile(when[crossed], 10)), late=fmt(np.percentile(when[crossed], 90)),
                          lat=round(float(np.median(lat_at[crossed])), 2)) if crossed.any() else None,
             grid=dict(lat0=float(LB[0]), lon0=float(NB[0]), d=.25, ny=len(LB), nx=len(NB), cells=ISLES.tolist()),
             moves=moves(lat_at, {'snow': (S, 10), 'rain': (W, 1), 'ice': (I, 100), 'gust': (G, 1)}), chance=chance,
             places=[dict(name=q[0], lat=q[1], lon=q[2]) for q in EVENT['places']])
    r['event']['along'] = [dict(name=q[0], lat=q[1]) for q in EVENT['along']]
    past = []
    try:
        past = json.loads((d / 'history.json').read_text(encoding='utf-8'))
    except (OSError, ValueError):
        pass
    past = [x for x in past if x.get('event') == EVENT['id'] and x.get('v') == V]
    # each update with its vote, and the chance of 1 cm in every cell a place can be asked for
    got = np.isfinite(S).any(axis=(1, 2))
    row = dict(v=V, event=EVENT['id'], at=now, n=len(T), seats=seats, pct=share(seats), count=count, edges=EDGES, runs={s['id']: s['run'] for s in src}, cells=[int(round(float(x) * 100)) for x in (S[got] >= .95).mean(0).ravel()[AREA]])
    if past and past[-1]['runs'] == row['runs']:                   # the same runs again: the last row made anew
        past[-1] = {**row, 'at': past[-1]['at']}
        r['updated'] = past[-1]['at']
    else:
        past.append(row)
    past = past[-80:]
    r['history'] = [dict(at=x['at'], pct=x['pct'], n=sum(x['seats'])) for x in past if x['n'] >= .9 * len(T)][-60:]                   # an update with a large ensemble missing is another vote, not a moved one
    put = lambda name, j: replace(d / name, lambda f: f.write_text(json.dumps(j, ensure_ascii=False, separators=(',', ':')), encoding='utf-8'))          # noqa: E731
    put('history.json', past)
    # for the snow outlook and the scenarios, and for a place that is asked for
    scenes = dict(storm=EVENT['storm'], was=before(past[:-1], datetime.strptime(r['updated'], '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=timezone.utc), len(T)),
                  sources=[dict(id=s['id'], n=s['members']) for s in src], list=scenarios(cls, count, when, hpa_at, np.array([w[0] for w in who]), src, F))
    put('days.json', dict(v=V, event=EVENT['id'], updated=r['updated'], newest=max(s['run'] for s in src if 'snow' in s['gives']), models=sum('snow' in s['gives'] for s in src), grid=dict(lat0=float(LB[0]), lon0=float(NB[0]), d=.25, ny=len(LB), nx=len(NB)), cells=ISLES.tolist(), scenes=scenes, **days_of(F, six)))
    stamp = r['updated'].replace('-', '').replace(':', '')
    cells_file(d / f'cells-{stamp}.tmp', F, all_, six)
    os.replace(d / f'cells-{stamp}.tmp', d / f'cells-{stamp}.bin')
    put('cells.json', dict(v=V, event=EVENT['id'], updated=r['updated'], file=f'cells-{stamp}.bin', forecasts=len(T), grid=dict(lat0=float(LB[0]), lon0=float(NB[0]), d=.25, ny=len(LB), nx=len(NB)), cells=AREA.tolist(),
                           of=[list(q) for q in OF_CELL], hours=[f'{t:%Y-%m-%dT%H:%MZ}' for t in SIX], history=[dict(at=x['at'], cells=x['cells']) for x in past if x['n'] >= .9 * len(T)][-60:]))
    put('latest.json', r)
    for f in sorted(d.glob('cells-*.bin'), key=lambda f: f.stat().st_mtime)[:-2]:                    # the one before stays for whoever is reading it
        f.unlink(missing_ok=True)
    print(f"{len(T)} forecasts of {len(src)} ensembles; snow over most of the south {seats[0]}, over parts {seats[1]}, little or none {seats[2]}; the low: "
          + ', '.join(f"{q['name']} {q['pct']} %" for q in r['paths']), flush=True)
    return r


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    if sys.argv[1] == 'part':
        try:
            make_part(sys.argv[2], sys.argv[3], at(sys.argv[4]))
        except Gone as e:
            print(f'not there yet: {e}', file=sys.stderr)
            sys.exit(3)
    else:
        join(sys.argv[2])
