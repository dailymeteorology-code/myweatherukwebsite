"""Forecast Confidence Index: how well all the models and all their ensembles agree about the UK and Ireland,
for each of the next 14 days, as one number from 0 to 100.

Started by server/confidence/index.js after every Weather Patterns run (or on its own when one was missed):

    python confidence.py <out-dir> <cache-dir> [--cycle YYYYMMDDHH]

It writes <out-dir>/latest.json, <out-dir>/issues/<id>.json (the last 60) and <out-dir>/history.json (every
issue's numbers, kept for good: the average goes on learning from them). Progress is printed as
`@progress {json}` lines.

THE MODELS, by the centre that makes them:
    ECMWF              ensemble (50 runs) + main run                    to day 14
    ECMWF AI (AIFS)    ensemble (50) + main run                         to day 14
    NOAA               GEFS ensemble (31) + GFS + AIGFS (AI)            to day 14
    Canada (ECCC)      GEPS ensemble (20 + control) + GDPS              ensemble to day 14, GDPS to day 9
    Met Office         Global main run                                  to day 6
    Germany (DWD)      ICON-EU ensemble (40)                            to day 4
A model that cannot be read is left out and the rest still make the index; which ones made each day is kept.

THE FORMULA, for one day at 12 UTC:
  1. Three fields: sea-level pressure, the height of the 500 hPa surface and the temperature at 850 hPa,
     on 195 points 1 degree apart over 49-61 N, 11 W-3 E.
  2. Every run gets a weight. Each centre counts the same however many runs it has; inside a centre the
     ensemble has 80% of its weight and the main runs 20% (all of it when the centre has only one kind).
  3. D is the typical difference between two runs picked at random by those weights:
         D^2 = 2 x (weighted variance of the runs, averaged over the points) / (1 - sum of weights squared)
     The bottom line leaves out a run compared with itself, so a centre with one run adds only its
     differences from the others. D holds both the spread inside each ensemble and the disagreement
     between the centres.
  4. D is measured against C, the typical difference between two random days at this time of year
     (from two years of analyses): r = D / C, at most 1.
  5. Index = 100 x (1 - (0.4 r_pressure + 0.3 r_height + 0.3 r_temperature)).
     100: every run says the same. 0: they differ as much as two random days of the season.

THE AVERAGE, what is usual that many days ahead: the same formula on past runs (reference.json holds the dates
and their numbers, from the public archives of ECMWF, AIFS and NOAA, the centres that keep one), plus every
issue since. Dates near this time of year count for most. The live index also holds the centres with no
archive; how much they move it is measured (`shift`) and added to the average, so like is compared with like.

Data: ECMWF open data (CC BY 4.0), NOAA, Environment and Climate Change Canada, Met Office and DWD open data.
"""
from __future__ import annotations

import concurrent.futures as cf
import io
import json
import math
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.append(str(HERE.parent / 'patterns'))
import engine as P                                           # noqa: E402  (downloads, the GRIB lock, NOAA's file names)

REFERENCE = HERE / 'reference.json'
DAYS = 14
KEEP = 60
VARS = {'msl': 0.4, 'z500': 0.3, 't850': 0.3}
LAT, LON = np.arange(49.0, 61.1, 1.0), np.arange(-11.0, 3.1, 1.0)
PLA, PLO = (a.ravel() for a in np.meshgrid(LAT, LON, indexing='ij'))
WPT = np.cos(np.radians(PLA)) / np.cos(np.radians(PLA)).sum()
WORKERS = max(1, min(2, (os.cpu_count() or 2) - 1))

CENTRES = {'ecmwf': 'ECMWF', 'aifs': 'ECMWF AI', 'noaa': 'NOAA', 'eccc': 'Canada', 'ukmo': 'Met Office', 'dwd': 'DWD'}
# in the order they are fetched and listed; `hours` is how far each reaches from a 00 or 12 UTC run
SYSTEMS = {
    'ens': {'name': 'ECMWF ensemble', 'centre': 'ecmwf', 'n': 50, 'hours': 360},
    'hres': {'name': 'ECMWF main run', 'centre': 'ecmwf', 'n': 1, 'hours': 360},
    'aifs_ens': {'name': 'ECMWF AI ensemble', 'centre': 'aifs', 'n': 50, 'hours': 360},
    'aifs': {'name': 'ECMWF AI main run', 'centre': 'aifs', 'n': 1, 'hours': 360},
    'gefs': {'name': 'GFS ensemble', 'centre': 'noaa', 'n': 31, 'hours': 384},
    'gfs': {'name': 'GFS main run', 'centre': 'noaa', 'n': 1, 'hours': 384},
    'aigfs': {'name': 'GFS AI run', 'centre': 'noaa', 'n': 1, 'hours': 384},
    'geps': {'name': 'Canadian ensemble', 'centre': 'eccc', 'n': 21, 'hours': 384},
    'gdps': {'name': 'Canadian main run', 'centre': 'eccc', 'n': 1, 'hours': 240},
    'mo': {'name': 'Met Office Global', 'centre': 'ukmo', 'n': 1, 'hours': 168},
    'icon_eps': {'name': 'German ensemble', 'centre': 'dwd', 'n': 40, 'hours': 120},
}
CORE = ('ens', 'hres', 'aifs_ens', 'aifs', 'gefs', 'gfs')      # what the reference is made of
MAIN = {k for k, v in SYSTEMS.items() if v['n'] == 1}
ENS_SHARE = 0.8

AIGFS = 'https://nomads.ncep.noaa.gov/pub/data/nccf/com/aigfs/v1.1'
ECCC = 'https://dd.weather.gc.ca'
MO = 'https://met-office-atmospheric-model-data.s3.eu-west-2.amazonaws.com/global-deterministic-10km'
DWD = 'https://opendata.dwd.de/weather/nwp/v1/m/icon-eu-eps/p'

log = P.log


def progress(**kw):
    print('@progress ' + json.dumps(kw), flush=True)


# ── one field, read at the points ────────────────────────────────────────────

def to_unit(v, var):
    """Pa -> hPa, K -> degC; heights in metres (a geopotential is divided by g)."""
    if var == 'msl':
        return v / 100.0
    if var == 't850':
        return v - 273.15
    return v / 9.80665 if float(np.nanmean(v)) > 20000 else v


def sane(v, var):
    lo, hi = {'msl': (880, 1075), 'z500': (4300, 6200), 't850': (-45, 35)}[var]
    return bool(np.isfinite(v).all() and v.min() > lo and v.max() < hi)


def at_points(h):
    """A regular lat/lon GRIB message (an ecCodes handle) at the points, bilinear."""
    import eccodes

    def g(k):
        return eccodes.codes_get(h, k)
    ni, nj = g('Ni'), g('Nj')
    lat0, lon0 = g('latitudeOfFirstGridPointInDegrees'), g('longitudeOfFirstGridPointInDegrees')
    dx, dy, up = g('iDirectionIncrementInDegrees'), g('jDirectionIncrementInDegrees'), g('jScansPositively')
    v = eccodes.codes_get_values(h).reshape(nj, ni)
    y = (PLA - lat0) / dy if up else (lat0 - PLA) / dy
    x = ((PLO - lon0) % 360) / dx
    j, i = np.clip(np.floor(y + 1e-6).astype(int), 0, nj - 2), np.floor(x + 1e-6).astype(int)
    b, a = np.clip(y - j, 0, 1), np.clip(x - i, 0, 1)
    i0, i1 = i % ni, (i + 1) % ni
    return v[j, i0] * (1 - a) * (1 - b) + v[j, i1] * a * (1 - b) + v[j + 1, i0] * (1 - a) * b + v[j + 1, i1] * a * b


def grib_points(blob, near=None):
    """Every message of a GRIB file or slice at the points (`near`: the triangle each point takes)."""
    import eccodes
    out, pos = [], 0
    while True:
        pos = blob.find(b'GRIB', pos)
        if pos < 0 or pos + 16 > len(blob):
            break
        n = int.from_bytes(blob[pos + 8:pos + 16], 'big')
        with P._codes:
            h = eccodes.codes_new_from_message(blob[pos:pos + n])
            try:
                out.append(eccodes.codes_get_values(h)[near] if near is not None else at_points(h))
            finally:
                eccodes.codes_release(h)
        pos += n
    return np.array(out, np.float32)


def do_job(job):
    """(key, urls, start, end, var, near) -> (key, rows or None, error). Runs in a worker."""
    key, urls, start, end, var, near = job
    try:
        v = to_unit(grib_points(P.http(urls, None if start is None else (start, end), tries=3), near), var)
        if not len(v) or not sane(v, var):
            raise RuntimeError('implausible values')
        return key, v, None
    except Exception as e:                                       # noqa: BLE001
        return key, None, str(e)[:160]


def do_chunk(jobs):
    with cf.ThreadPoolExecutor(6) as ex:
        return list(ex.map(do_job, jobs))


# ── where each system's fields are ───────────────────────────────────────────

def head_ok(url):
    for k in range(2):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, method='HEAD', headers={'User-Agent': P.UA}), timeout=25) as r:
                return r.status == 200
        except urllib.error.HTTPError:
            return False
        except Exception:                                        # noqa: BLE001  (a timeout: once more)
            time.sleep(1)
    return False


class EC:
    """The four ECMWF systems, from their .index files on the open-data mirror."""
    DIR = {'ens': ('ifs/0p25/enfo', 'enfo-ef'), 'hres': ('ifs/0p25/oper', 'oper-fc'),
           'aifs_ens': ('aifs-ens/0p25/enfo', 'enfo-pf'), 'aifs': ('aifs-single/0p25/oper', 'oper-fc')}

    def __init__(self, sid, run):
        self.sid, self.run = sid, run

    def base(self, h):
        d, tail = self.DIR[self.sid]
        return f'{P.ECMWF[0]}/{self.run:%Y%m%d}/{self.run:%H}z/{d}/{self.run:%Y%m%d%H}0000-{h}h-{tail}'

    def there(self, h):
        return head_ok(self.base(h) + '.grib2') and head_ok(self.base(h) + '.index')

    def jobs(self, h):
        want = {('msl', None): 'msl', ('gh', '500'): 'z500', ('z', '500'): 'z500', ('t', '850'): 't850'}
        out = []
        for line in P.http([self.base(h) + '.index'], tries=3).decode().splitlines():
            if not line.strip():
                continue
            r = json.loads(line)
            var = want.get((r.get('param'), r.get('levelist')))
            if var and r.get('type') in ('pf', 'fc'):
                a = int(r['_offset'])
                out.append(((self.sid, var, h, int(r.get('number', 0))), [self.base(h) + '.grib2'], a, a + int(r['_length']) - 1, var, None))
        return out


class NOAA:
    """GFS, GEFS (one file a run) and AIGFS, from their .idx files."""
    WANT = {('PRMSL', 'mean sea level'): 'msl', ('HGT', '500 mb'): 'z500', ('TMP', '850 mb'): 't850'}

    def __init__(self, sid, run):
        self.sid, self.run = sid, run
        self.src = P.Noaa(sid, run) if sid != 'aigfs' else None

    def files(self, h):
        if self.sid == 'aigfs':
            b = f'{AIGFS}/aigfs.{self.run:%Y%m%d}/{self.run:%H}/model/atmos/grib2/aigfs.t{self.run:%H}z'
            return [(0, f'{b}.sfc.f{h:03d}.grib2'), (0, f'{b}.pres.f{h:03d}.grib2')]
        return [(m, self.src.url(m, h)) for m in range(SYSTEMS[self.sid]['n'])]

    def there(self, h):
        return head_ok(self.files(h)[-1][1] + '.idx')

    def jobs(self, h):
        def one(mf):
            m, url = mf
            lines = [x.split(':') for x in P.http([url + '.idx'], tries=3).decode().splitlines() if x.strip()]
            out = []
            for k, p in enumerate(lines):
                var = self.WANT.get((p[3], p[4]))
                if var:
                    end = int(lines[k + 1][1]) - 1 if k + 1 < len(lines) else None
                    out.append(((self.sid, var, h, m), [url], int(p[1]), end, var, None))
            return out
        with cf.ThreadPoolExecutor(8) as ex:
            return [j for js in ex.map(one, self.files(h)) for j in js]


class ECCCModel:
    """GEPS (one file a field, all its runs in it) and GDPS, from the MSC Datamart."""

    def __init__(self, sid, run):
        self.sid, self.run = sid, run

    def url(self, var, h):
        r = self.run
        if self.sid == 'geps':
            f = {'msl': 'PRMSL_MSL_0', 'z500': 'HGT_ISBL_0500', 't850': 'TMP_ISBL_0850'}[var]
            return f'{ECCC}/{r:%Y%m%d}/WXO-DD/ensemble/geps/grib2/raw/{r:%H}/{h:03d}/CMC_geps-raw_{f}_latlon0p5x0p5_{r:%Y%m%d%H}_P{h:03d}_allmbrs.grib2'
        f = {'msl': 'Pressure_MSL', 'z500': 'GeopotentialHeight_IsbL-0500', 't850': 'AirTemp_IsbL-0850'}[var]
        return f'{ECCC}/{r:%Y%m%d}/WXO-DD/model_gdps/15km/{r:%H}/{h:03d}/{r:%Y%m%dT%H}Z_MSC_GDPS_{f}_LatLon0.15_PT{h:03d}H.grib2'

    def there(self, h):
        return all(head_ok(self.url(v, h)) for v in VARS)

    def jobs(self, h):
        return [((self.sid, v, h, 0), [self.url(v, h)], None, None, v, None) for v in VARS]


class IconEps:
    """DWD's ICON-EU ensemble: one file a run, a field and a step, on the model's own triangles; each point
    takes its nearest triangle."""

    def __init__(self, sid, run):
        self.sid, self.run, self.near = sid, run, None

    def url(self, name, h, m):
        n, _, pa = name.partition('@')
        lev = f'/lvt1/100/lv1/{pa}' if pa else ''
        return f'{DWD}/{n}{lev}/r/{self.run:%Y-%m-%dT%H}%3A00/e/{m:02d}/s/PT{h:03d}H00M.grib2'

    def there(self, h):
        return head_ok(self.url('T@85000', h, 40)) and head_ok(self.url('PMSL', h, 40))

    def triangles(self):
        import eccodes

        def centre(name):
            blob = P.http([self.url(name, 0, 1)], tries=3)
            with P._codes:
                h = eccodes.codes_new_from_message(blob)
                try:
                    return eccodes.codes_get_values(h)
                finally:
                    eccodes.codes_release(h)
        la, lo = centre('CLAT'), centre('CLON')
        if np.abs(la).max() < 2:                                 # in radians
            la, lo = np.degrees(la), np.degrees(lo)
        near = np.empty(len(PLA), np.int64)
        for k, (a, o) in enumerate(zip(PLA, PLO)):
            near[k] = int(np.argmin((la - a) ** 2 + ((lo - o) * math.cos(math.radians(a))) ** 2))
        return near

    def jobs(self, h):
        return [((self.sid, v, h, m), [self.url(n, h, m)], None, None, v, self.near)
                for v, n in (('msl', 'PMSL'), ('z500', 'FI@50000'), ('t850', 'T@85000')) for m in range(1, 41)]


class HttpFile(io.RawIOBase):
    """A read-only file over HTTP byte ranges in 64 kB blocks, so h5py reads one level of a Met Office file
    (150 MB) without the rest."""
    B = 1 << 16

    def __init__(self, url):
        self.url, self.pos, self.blocks = url, 0, {}
        with urllib.request.urlopen(urllib.request.Request(url, method='HEAD', headers={'User-Agent': P.UA}), timeout=30) as r:
            self.size = int(r.headers['Content-Length'])

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, off, whence=0):
        self.pos = off if whence == 0 else self.pos + off if whence == 1 else self.size + off
        return self.pos

    def readinto(self, buf):
        n = min(len(buf), self.size - self.pos)
        if n <= 0:
            return 0
        a, b = self.pos // self.B, (self.pos + n - 1) // self.B
        k = a
        while k <= b:
            if k in self.blocks:
                k += 1
                continue
            e = k
            while e < b and e + 1 not in self.blocks:
                e += 1
            raw = P.http([self.url], (k * self.B, min(self.size, (e + 1) * self.B) - 1), tries=4)
            for q in range(k, e + 1):
                self.blocks[q] = raw[(q - k) * self.B:(q - k + 1) * self.B]
            k = e + 1
        raw = b''.join(self.blocks[q] for q in range(a, b + 1))
        s = self.pos - a * self.B
        buf[:n] = raw[s:s + n]
        self.pos += n
        return n


class MetOffice:
    """The Met Office's Global main run, from its netCDF files on AWS."""
    FILE = {'msl': 'pressure_at_mean_sea_level', 'z500': 'geopotential_height_on_pressure_levels', 't850': 'temperature_on_pressure_levels'}
    LEVEL = {'z500': 50000.0, 't850': 85000.0}

    def __init__(self, sid, run):
        self.sid, self.run = sid, run

    def url(self, var, h):
        return f'{MO}/{self.run:%Y%m%dT%H%M}Z/{self.run + timedelta(hours=h):%Y%m%dT%H%M}Z-PT{h:04d}H00M-{self.FILE[var]}.nc'

    def there(self, h):
        return all(head_ok(self.url(v, h)) for v in VARS)

    def read(self, var, h):
        import h5py
        raw = HttpFile(self.url(var, h))
        with h5py.File(raw, 'r') as d:
            ds = next(v for v in d.values() if isinstance(v, h5py.Dataset) and v.ndim >= 2 and v.shape[-1] > 1000)
            lat, lon = np.asarray(d['latitude'][:], float), np.asarray(d['longitude'][:], float)
            up = lat[1] > lat[0]
            jj = np.interp(PLA, lat if up else lat[::-1], np.arange(len(lat)) if up else np.arange(len(lat))[::-1])
            lo = np.where(PLO < lon[0], PLO + 360, PLO)
            out = np.empty(len(PLA))
            for s in (lo > 180, lo <= 180):                      # in two pieces when the grid starts at 0 E
                if not s.any():
                    continue
                ii = np.interp(lo[s], lon, np.arange(len(lon)))
                j0, j1, i0, i1 = int(jj.min()), min(len(lat), int(jj.max()) + 2), int(ii.min()), min(len(lon), int(ii.max()) + 2)
                if ds.ndim == 3:
                    k = int(np.argmin(np.abs(np.asarray(d['pressure'][:], float) - self.LEVEL[var])))
                    a = np.asarray(ds[k, j0:j1, i0:i1], float)
                else:
                    a = np.asarray(ds[j0:j1, i0:i1], float)
                y, x = jj[s] - j0, ii - i0
                j, i = np.minimum(y.astype(int), a.shape[0] - 2), np.minimum(x.astype(int), a.shape[1] - 2)
                v, u = y - j, x - i
                out[s] = a[j, i] * (1 - u) * (1 - v) + a[j, i + 1] * u * (1 - v) + a[j + 1, i] * (1 - u) * v + a[j + 1, i + 1] * u * v
        out = to_unit(out[None].astype(np.float32), var)
        if not sane(out, var):
            raise RuntimeError('implausible values')
        return out


MAKER = {'ens': EC, 'hres': EC, 'aifs_ens': EC, 'aifs': EC, 'gefs': NOAA, 'gfs': NOAA, 'aigfs': NOAA, 'geps': ECCCModel,
         'gdps': ECCCModel, 'mo': MetOffice, 'icon_eps': IconEps}


# ── the runs to use ──────────────────────────────────────────────────────────

def day_noon(cycle, d):
    """12 UTC on day `d`; day 1 is the day after the cycle's."""
    return datetime.combine(cycle.date() + timedelta(days=d), datetime.min.time(), timezone.utc) + timedelta(hours=12)


def pick_cycle(now):
    """The newest 00 or 12 UTC cycle whose ECMWF ensemble reaches day 14."""
    t = now.replace(minute=0, second=0, microsecond=0, hour=12 if now.hour >= 12 else 0)
    for k in range(6):
        c = t - timedelta(hours=12 * k)
        if now - c >= timedelta(hours=7) and EC('ens', c).there(P.hours(day_noon(c, DAYS), c)):
            return c
    raise RuntimeError('no ECMWF ensemble run reaching day 14 is available yet')


def steps_of(sid, cycle, run):
    """{day: step} for the days this run reaches."""
    out = {}
    for d in range(1, DAYS + 1):
        h = P.hours(day_noon(cycle, d), run)
        if 0 < h <= SYSTEMS[sid]['hours']:
            out[d] = h
    return out


def pick_source(sid, cycle):
    """The system's run from this cycle, or from up to a day before while this one is missing."""
    for back in (0, 6, 12, 18, 24):
        run = cycle - timedelta(hours=back)
        if sid in ('geps', 'gdps', 'mo', 'ens', 'hres') and run.hour % 12:
            continue                                             # their 06 and 18 UTC runs are short, or not made
        src, st = MAKER[sid](sid, run), steps_of(sid, cycle, run)
        if st and src.there(max(st.values())):
            return src, st
    return None, {}


# ── the sums ─────────────────────────────────────────────────────────────────

def run_weights(rows):
    """{system: number of runs} -> {system: the weight of each of its runs}; every centre has the same total."""
    by = {}
    for s in rows:
        by.setdefault(SYSTEMS[s]['centre'], []).append(s)
    out = {}
    for ss in by.values():
        ens, main_ = [s for s in ss if s not in MAIN], [s for s in ss if s in MAIN]
        for group, share in ((ens, ENS_SHARE if main_ else 1.0), (main_, 1 - ENS_SHARE if ens else 1.0)):
            for s in group:
                out[s] = share / len(by) / len(group) / rows[s]
    return out


def typical_difference(data, systems=None):
    """{system: (runs, points)} -> D^2 (the formula's step 3), or None with fewer than two runs."""
    data = {s: a for s, a in data.items() if systems is None or s in systems}
    if sum(len(a) for a in data.values()) < 2:
        return None
    w1 = run_weights({s: len(a) for s, a in data.items()})
    x = np.concatenate(list(data.values())).astype(np.float64)
    w = np.concatenate([np.full(len(a), w1[s]) for s, a in data.items()])
    var = (w @ x ** 2) - (w @ x) ** 2
    return 2 * float(np.maximum(var, 0) @ WPT) / (1 - float((w ** 2).sum()))


def season_c2(ref, var, when):
    """C^2 for a date: the monthly values, interpolated between month middles."""
    m = ref['clim'][var]
    t = (when.timetuple().tm_yday - 15.2) / 30.4375
    k = math.floor(t)
    return m[k % 12] * (1 - (t - k)) + m[(k + 1) % 12] * (t - k)


def index_of(d2, ref, when):
    """({var: D^2}, the date) -> (index, {var: its own 0-100 part})."""
    parts = {v: 100 * (1 - min(1.0, math.sqrt(d2[v] / season_c2(ref, v, when)))) for v in VARS if d2.get(v) is not None}
    if not parts:
        return None, {}
    return sum(VARS[v] * p for v, p in parts.items()) / sum(VARS[v] for v in parts), parts


def at_lead(leads, vals, h):
    """The value at lead `h` from values at `leads`; full agreement (100) at the start of the forecast."""
    return float(np.interp(h, [0, *leads], [100.0, *vals]))


def average(ref, history, cycle, leads_now):
    """The usual index at each of today's leads -> (averages, shifts, how many past issues they rest on).

    Reference dates and stored issues together, each weighted by how near it is to this time of year. An issue
    counts a quarter: the reference takes one date in several, and neighbouring days' forecasts are much alike."""
    doy = cycle.timetuple().tm_yday

    def near(d):
        k = abs(d.timetuple().tm_yday - doy)
        return 0.08 + math.exp(-0.5 * (min(k, 365 - k) / 32) ** 2)
    rows, w = [], []
    for s in ref['samples']:
        if None not in s['index']:
            rows.append([at_lead(ref['leads'], s['index'], h) for h in leads_now])
            w.append(near(datetime.strptime(s['date'], '%Y-%m-%d')))
    sh = [[float(np.interp(h, ref['leads'], ref['shift']['mean'])) for h in leads_now]]
    sh_w = [float(ref['shift']['n'])]
    for e in history:
        if len(e.get('core') or []) < DAYS or None in e['core']:
            continue
        rows.append([at_lead(e['leads'], e['core'], h) for h in leads_now])
        w.append(0.25 * near(datetime.fromisoformat(e['cycle'])))
        sh.append([float(np.interp(h, e['leads'], np.array(e['index']) - np.array(e['core']))) for h in leads_now])
        sh_w.append(1.0)
    shift = np.average(np.array(sh), axis=0, weights=sh_w)
    return np.average(np.array(rows), axis=0, weights=w) + shift, shift, len(rows)


# ── one issue ────────────────────────────────────────────────────────────────

PJ, PI = np.rint((PLA - P.S) / P.G).astype(int), np.rint((PLO - P.W) / P.G).astype(int)      # the points on the patterns' grid


def from_patterns(cache, s, run, h):
    """The pressure the Weather Patterns run has just fetched from the same model run (its cache is the
    folder above this one's), so it is not downloaded twice. None unless every run of it is there."""
    if s not in P.MODELS:
        return None
    try:
        return np.stack([np.load(cache.parent / f'{s}{run:%Y%m%d%H}' / f'{m:02d}' / f'msl_{h:03d}.npy')[PJ, PI] for m in P.MODELS[s]['members']])
    except (OSError, ValueError):
        return None

def gather(cycle, cache):
    """Every system's runs at the points. -> ({(var, day): {system: array}}, {system: what was used})"""
    cache.mkdir(parents=True, exist_ok=True)
    with cf.ThreadPoolExecutor(6) as ex:
        picked = dict(zip(SYSTEMS, ex.map(lambda s: pick_source(s, cycle), SYSTEMS)))
    for s, (src, st) in picked.items():
        log(f'{s}: ' + (f'{src.run:%d %b %HZ}, {len(st)} days' if src else 'no run available'))
    got, need = {}, []
    for s, (src, st) in picked.items():
        for h in sorted(set(st.values())):
            for v in VARS:
                f = cache / f'{s}_{src.run:%Y%m%d%H}_{v}_{h:03d}.npy'
                try:
                    got[(s, v, h)] = np.load(f)
                    continue
                except (OSError, ValueError):
                    pass
                a = from_patterns(cache, s, src.run, h) if v == 'msl' else None
                if a is not None and sane(a, v):
                    got[(s, v, h)] = a
                else:
                    need.append((s, v, h))
    want = set(need)
    log(f'{len(got)} fields already here, {len(need)} to fetch')
    pairs = sorted({(s, h) for s, _, h in need if s != 'mo'}, key=lambda t: (list(SYSTEMS).index(t[0]), t[1]))
    if any(s == 'icon_eps' for s, _ in pairs):
        try:
            picked['icon_eps'][0].near = picked['icon_eps'][0].triangles()
        except Exception as e:                                   # noqa: BLE001
            log(f'icon_eps: no grid ({e})')
            pairs = [p for p in pairs if p[0] != 'icon_eps']

    def list_jobs(sh):
        s, h = sh
        try:
            return [j for j in picked[s][0].jobs(h) if (s, j[0][1], h) in want]
        except Exception as e:                                   # noqa: BLE001
            log(f'{s} T+{h}: {str(e)[:140]}')
            return []
    with cf.ThreadPoolExecutor(6) as ex:
        jobs = [j for js in ex.map(list_jobs, pairs) for j in js]
    mo = [k for k in need if k[0] == 'mo']
    total, done, parts, bad = len(jobs) + len(mo), 0, {}, {}

    def step():
        progress(stage='download', done=done, of=total, pct=round(3 + 90 * done / max(1, total), 1))
    if jobs:
        chunks = [jobs[i:i + 30] for i in range(0, len(jobs), 30)]
        with cf.ProcessPoolExecutor(WORKERS) as ex:
            for fut in cf.as_completed([ex.submit(do_chunk, c) for c in chunks]):
                for (s, v, h, m), rows, err in fut.result():
                    done += 1
                    if rows is None:
                        bad[s] = err
                    else:
                        parts.setdefault((s, v, h), {})[m] = rows
                step()
    for s, v, h in mo:                                           # h5py is not thread-safe: one at a time
        done += 1
        try:
            parts[(s, v, h)] = {0: picked[s][0].read(v, h)}
        except Exception as e:                                   # noqa: BLE001
            bad[s] = str(e)[:140]
        step()
    for s, e in bad.items():
        log(f'{s}: some fields failed, e.g. {e}')
    for (s, v, h), rows in parts.items():
        a = np.concatenate([rows[m] for m in sorted(rows)])
        if len(a) >= 0.8 * SYSTEMS[s]['n']:                      # most of its runs, or none of them
            got[(s, v, h)] = a
            if len(a) >= SYSTEMS[s]['n'] - 1:
                P.save(cache / f'{s}_{picked[s][0].run:%Y%m%d%H}_{v}_{h:03d}.npy', a)
    out, used = {}, {}
    for s, (src, st) in picked.items():
        days = [d for d, h in st.items() if all((s, v, h) in got for v in VARS)]
        for d in days:
            for v in VARS:
                out.setdefault((v, d), {})[s] = got[(s, v, st[d])]
        if days:
            used[s] = {'run': src.run.isoformat(), 'runs': int(len(got[(s, 'msl', st[days[0]])])), 'days': max(days)}
    return out, used


def read_history(out):
    try:
        return json.loads((out / 'history.json').read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return []


def main():
    out, cache = Path(sys.argv[1]), Path(sys.argv[2])
    (out / 'issues').mkdir(parents=True, exist_ok=True)
    now = datetime.now(timezone.utc)
    ref = json.loads(REFERENCE.read_text(encoding='utf-8'))
    progress(stage='runs', pct=1)
    if '--cycle' in sys.argv:                                    # an older cycle, as it would have been issued
        cycle = datetime.strptime(sys.argv[sys.argv.index('--cycle') + 1], '%Y%m%d%H').replace(tzinfo=timezone.utc)
        now = min(now, cycle + timedelta(hours=12))
    else:
        cycle = pick_cycle(now)
    log(f'cycle {cycle:%Y-%m-%d %HZ}')
    data, used = gather(cycle, cache)
    if sum(1 for s in CORE if s in used) < 3:
        raise RuntimeError('too few of the main models could be read')
    progress(stage='sums', pct=95)

    days = []
    for d in range(1, DAYS + 1):
        when = day_noon(cycle, d)
        index, parts = index_of({v: typical_difference(data.get((v, d), {})) for v in VARS}, ref, when)
        core, _ = index_of({v: typical_difference(data.get((v, d), {}), CORE) for v in VARS}, ref, when)
        if index is None:
            raise RuntimeError(f'day {d} has no models')
        have = [s for s in SYSTEMS if s in data[('msl', d)]]
        days.append({'date': when.date().isoformat(), 'day': d, 'lead': P.hours(when, cycle), 'index': index, 'core': core,
                     'pressure': parts.get('msl'), 'height': parts.get('z500'), 'temperature': parts.get('t850'),
                     'models': have, 'runs': int(sum(len(data[('msl', d)][s]) for s in have))})
    leads = [x['lead'] for x in days]
    # a second issue from the same model runs replaces the first
    history = [e for e in read_history(out) if e['cycle'] != cycle.isoformat()]
    avg, shift, n = average(ref, [e for e in history if e['cycle'] < cycle.isoformat()], cycle, leads)
    for x, a in zip(days, avg):
        x['average'] = a
        for k in ('index', 'core', 'average', 'pressure', 'height', 'temperature'):
            x[k] = None if x[k] is None else round(float(x[k]), 1)
    iid = now.strftime('%Y%m%d%H%M')
    entry = {'id': iid, 'cycle': cycle.isoformat(), 'issued': now.isoformat(), 'leads': leads, 'first': days[0]['date'],
             'index': [x['index'] for x in days], 'core': [x['core'] for x in days], 'average': [x['average'] for x in days],
             'systems': list(used)}
    issue = {
        'id': iid, 'issued': now.isoformat(), 'cycle': cycle.isoformat(), 'days': days,
        'models': [{'id': s, 'name': SYSTEMS[s]['name'], 'centre': CENTRES[SYSTEMS[s]['centre']], **used[s]} for s in SYSTEMS if s in used],
        'missing': [SYSTEMS[s]['name'] for s in SYSTEMS if s not in used],
        'runs': int(sum(u['runs'] for u in used.values())), 'centres': len({SYSTEMS[s]['centre'] for s in used}),
        'average': {'issues': n, 'reference': len(ref['samples']), 'from': ref['from'], 'to': ref['to'],
                    'shift': [round(float(v), 1) for v in shift]},
        # what the issues before this one said, oldest first
        'earlier': [{'id': e['id'], 'issued': e['issued'], 'cycle': e['cycle'], 'first': e['first'], 'index': e['index'], 'average': e['average']}
                    for e in history if e['cycle'] < cycle.isoformat()][-10:],
        'source': 'ECMWF open data (© ECMWF, CC BY 4.0); NOAA; Environment and Climate Change Canada; Met Office; DWD',
    }
    P.write_json(out / 'issues' / f'{iid}.json', issue)
    P.write_json(out / 'latest.json', issue)
    P.write_json(out / 'history.json', sorted(history + [entry], key=lambda e: e['cycle']))
    for f in sorted((out / 'issues').glob('*.json'))[:-KEEP]:
        f.unlink(missing_ok=True)
    cut = time.time() - 2.5 * 86400
    for f in cache.glob('*.npy'):
        try:
            if f.stat().st_mtime < cut:
                f.unlink()
        except OSError:
            pass
    progress(stage='done', pct=100)


if __name__ == '__main__':
    try:
        main()
    except Exception as e:                                       # noqa: BLE001
        import traceback
        traceback.print_exc()
        print('@error ' + json.dumps({'error': str(e)[:400]}), flush=True)
        sys.exit(1)
