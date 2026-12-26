"""Long range: the five weeks ahead, corrected and with honest chances (25 Dec 2026).

    python -m mdata.lr_weeks            the newest runs (mdata.longrange calls run())

The weekly maps were NOAA GEFS's 35-day ensemble mean as it came, against a 2.5-degree reanalysis, a day or two old: no
correction, no chances, and nothing said how good it was. Now, for every week, place and season,

    expected difference from normal = shift + slope x (forecast - normal - drift - shift)      (each forecast in turn)

    normal     ERA5's 1991-2020 mean for the same days, on ERA5's own 1.5 degrees
    drift      how far the model wanders from the truth by itself: the mean error of its past runs
    shift      how far the climate has already moved since 1991-2020: a straight line through ERA5's weeks, 1990-2022
    slope      how much of the model's difference has come true: 1 all of it, 0 none. By week 4 there is little left
    spread     how far the truth has fallen from this: the season's own ups and downs in 1991-2020, times how wide the
               errors of past forecasts have been against them. It makes the chances

Forecasts: NOAA GEFS (31 members to 35 days) for all five weeks, and ECMWF's ensemble (50 members) for weeks 1 and 2,
where the two together have scored better than either. Rain is worked in square roots, which are closer to a normal
curve, and its normal is a typical week: half of 1991-2020's were wetter, half drier.

Temperature was made again late on 26 Dec 2026. Its weeks are the means of the days that the next 30 days and the month are
made of (mdata/lr_month.py, `ahead`), so the three always agree. That brings in what is usual now by the record since 1950,
not by a line through 1990-2022; the sea near by; and ECMWF's extended range (mdata/lr_ext.py) in weeks 3 to 5, beside GEFS.
How much better than always giving the normal chances, in %, before and after, on the same runs since October 2020, each July
to June year left out of its own fit, judged by ERA5:

    week (runs)         UK              Europe          the whole map
    1 (153)         73.1   73.2      75.6   75.7        76.2   76.2
    2 (153)         33.1   33.7      32.8   32.7        38.4   38.5
    3 (415)         12.4   13.4       9.5   10.0        17.5   18.5
    4 (414)          9.0   10.2       6.7    6.8        14.0   14.7
    5 (413)          8.4    9.0       6.0    6.0        12.5   13.4

What is usual now gives about 8.5 for the UK, 5 for Europe and 9 for the whole map without any forecast. The extended range
could be tried on 185 of the runs, to December 2022. On those it took week 3 from 7.2 to 8.8 for the UK and from 6.4 to 7.1
for Europe, and week 4 from 2.2 to 4.2 for the UK (Europe stayed at 3.3); in week 5 it made no clear difference.

Tried and left out: a sixth week (on ECMWF's 419 runs of 2016 to 2022 it scored 1.3 for the UK and 2.2 for Europe, the warming
alone 3.2 and 2.2); the extended range's charts of rain, pressure and 500 hPa (too coarse: mdata/lr_ext.py); and the mean of
GEFS's run with the one before it.

The days: weeks 1 and 2 come from today's 00Z runs (GEFS's first 16 days are up by about 06:35 UTC, ECMWF's frames on
the server by about 09:30). GEFS's day 35 comes 27 hours after the run's start, so until then weeks 3 to 5 are read
from yesterday's run, a day further on.

Everything fitted is in lr_weeks_<t|p|m|z>.json beside this file (temperature's drift, slope and spread in lr_ahead.json),
with the record of past forecasts, a whole July to June year left out at a time. Where the forecast has not clearly beaten the
average of recent years the page draws nothing: 'gain' says so, place by place (0 where it could be luck, with no more than
one false place in five over a map). Temperature's is against the average of recent years or the normal chances, whichever did
better at that place.
"""
from __future__ import annotations

import base64
import concurrent.futures as cf
import json
import sys
import time
import zlib
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import numpy as np

from .common import DATA, GRIDS, frames_root
from .lr_http import Missing, get
from nova.io_aws import decode_grib

HERE = Path(__file__).resolve().parent
CACHE = DATA / 'longrange' / 'weeks'
GEFS = 'https://noaa-gefs-pds.s3.amazonaws.com'
ECMWF = ('https://storage.googleapis.com/ecmwf-open-data', 'https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com')
VARS = ('t', 'p', 'm', 'z')
WEEKS, DAYS = 5, 35

# the working grid: ERA5's 1.5 degrees over the North Atlantic and Europe; a value is the mean of the box around its point
RLAT = np.arange(78.0, 24.0 - 0.1, -1.5)
RLON = np.arange(-66.0, 51.0 + 0.1, 1.5)
SHAPE = (len(RLAT), len(RLON))
# the page's grid: 1 degree, rows north to south
WLON = np.arange(-60.0, 45.0 + 0.5, 1.0)
WLAT = np.arange(75.0, 28.0 - 0.5, -1.0)

RANGES = {'t': (-8, 8), 'p': (-100, 300), 'p_mm': (0, 200), 'z': (-30, 30), 'z_abs': (480, 600), 'm': (-25, 25), 'm_abs': (950, 1060), 'c': (0, 100)}
NEARLY = 0.8                                             # a field counts as read when this much of the grid is there: the site's ECMWF frames lack a corner and the coldest ice
DRY = 0.15                                               # mm a day: a typical week drier than this is a desert's, and "% of normal" says nothing


def log(*a):
    print(*a, file=sys.stderr, flush=True)


# ── the fitted numbers ────────────────────────────────────────────────────────────────────────────────
def unpack(d):
    a = np.frombuffer(zlib.decompress(base64.b64decode(d['q'])), '<i2').reshape(d['shape']).astype(np.float32) * d['scale']
    a[0] += d.get('offset', 0)
    return a


_CAL = {}


def fitted(name):
    """A file of fitted numbers beside this one, its arrays unpacked."""
    if name not in _CAL:
        def walk(x):
            if isinstance(x, dict):
                return unpack(x) if 'q' in x and 'scale' in x else {k: walk(y) for k, y in x.items()}
            return [walk(y) for y in x] if isinstance(x, list) else x
        _CAL[name] = walk(json.loads((HERE / f'{name}.json').read_text()))
    return _CAL[name]


def calibration(v):
    return fitted(f'lr_weeks_{v}')


def phase(d: date):
    """A day's place in the year, 0 to 1."""
    return (d.timetuple().tm_yday - 0.5) / (366 if d.year % 4 == 0 else 365)


def waves(ph, c):
    """A mean and its yearly waves (a cosine and a sine each) at a place in the year."""
    b = [1.0]
    for j in range(1, (len(c) - 1) // 2 + 1):
        b += [np.cos(2 * np.pi * j * ph), np.sin(2 * np.pi * j * ph)]
    return np.tensordot(np.array(b, np.float32), c, (0, 0))


def normal(v, first: date):
    """ERA5's 1991-2020 normal of the week from `first`, in the working scale. Pressure and height are values at the ends
    of the days, as GEFS's are; rain's is the normal of the week's square root."""
    c = calibration(v)['normal']
    if v == 'p':
        return waves(phase(first + timedelta(days=3)), c)
    w = np.ones(7) / 7 if v == 't' else np.array([0.5, 1, 1, 1, 1, 1, 1, 0.5]) / 7
    return np.sum([w[k] * waves(phase(first + timedelta(days=k)), c) for k in range(len(w))], 0)


def ups_and_downs(c, ph):
    """The season's own ups and downs from year to year in 1991-2020 (a variance), at a place in the year."""
    return np.maximum(waves(ph, c['var']), 0.15 * c['var'][0])


def expected(v, week, first: date, x):
    """The week's expected difference from normal and its spread, in the working scale: rain, pressure and 500 hPa.
    x: {'gefs': the week's mean, 'ecmwf': the same, or None}. -> (difference, spread, normal, the forecasts used)
    Where ECMWF's field has a hole GEFS stands alone."""
    c = calibration(v)
    fit = c['weeks'][week - 1]
    mid = first + timedelta(days=3)
    ph = phase(mid)
    n = normal(v, first)
    season = ups_and_downs(c, ph)
    shift = waves(ph, c['shift']) * (mid.year + ph - 2006.0)

    def made(f):
        y = shift.copy()
        for src, slope in f['slope'].items():
            a = np.sqrt(np.maximum(x[src], 0)) if v == 'p' else x[src]
            y = y + waves(ph, slope) * (a - n - waves(ph, f['drift'][src]) - shift)
        return y, np.sqrt(season * f['ratio'][0])
    y, sd = made(fit['gefs'])
    if x.get('ecmwf') is None or 'both' not in fit:
        return y, sd, n, ['gefs']
    y2, sd2 = made(fit['both'])
    ok = np.isfinite(y2)
    return np.where(ok, y2, y), np.where(ok, sd2, sd), n, list(fit['both']['slope'])


def warmth(week, first: date, days, ecmwf=None, extended=False):
    """The same for temperature. days: the week's seven, as mdata.lr_month.ahead makes them. ecmwf: the week's mean of ECMWF's
    ensemble when that is in them (it may have holes), else None; extended: whether ECMWF's extended range is."""
    c = calibration('t')
    ph = phase(first + timedelta(days=3))
    fit = fitted('lr_ahead')['t']['weeks'][week - 1]
    y = np.nanmean([x - waves(phase(first + timedelta(days=i)), c['normal']) for i, x in enumerate(days)], 0)
    sd = lambda f: np.sqrt(ups_and_downs(c, ph) * f['ratio'][0])             # noqa: E731
    s = sd(fit['gefs']) if ecmwf is None else np.where(np.isfinite(ecmwf), sd(fit['both']), sd(fit['gefs']))
    return y, s, normal('t', first), ['gefs'] + ['ecmwf'] * (ecmwf is not None) + ['extended'] * bool(extended)


# ── what has been read is kept, a file a run ──────────────────────────────────────────────────────────
def _kept(name, run):
    f = CACHE / f'{name}_{run:%Y%m%d}.npz'
    try:
        with np.load(f) as z:
            return {k: z[k] for k in z.files}
    except Exception:                                                        # noqa: BLE001  (none, or half written)
        return {}


def _keep(name, run, d):
    CACHE.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(CACHE / f'{name}_{run:%Y%m%d}.npz', **d)
    for f in CACHE.glob('*_*.npz'):
        if f.stem[-8:] < f'{run - timedelta(days=5):%Y%m%d}':
            f.unlink(missing_ok=True)


def _blank(n):
    return np.full((n,) + SHAPE, np.nan, np.float32)


def _have(a):
    return np.isfinite(a).mean() > NEARLY


def week_mean(a, first):
    """The mean of the seven lead days from `first` (1 = the run's first day), or None with fewer than six of them."""
    b = [x for x in a[first - 1:first + 6] if _have(x)]
    return np.mean(b, 0) if len(b) >= 6 else None


# ── GEFS ──────────────────────────────────────────────────────────────────────────────────────────────
_IY = np.round((90 - RLAT) * 2).astype(int)
_IX = np.round((RLON % 360) * 2).astype(int)
GEFS_KEY = {'t': ':TMP:2 m above ground:', 'p': ':APCP:surface:', 'z': ':HGT:500 mb:', 'm': ':PRMSL:mean sea level:'}


def region(a):
    """GEFS's 0.5-degree globe (90N and 0E first) -> the mean of the 3 x 3 points round each point of the working grid."""
    out = np.zeros(SHAPE)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            out += a[np.ix_(_IY + dy, (_IX + dx) % a.shape[1])]
    return (out / 9).astype(np.float32)


# the northern hemisphere at 3 degrees, for the NAO and the AO (mdata/lr_gefs.py)
HLAT = np.arange(90.0, 15.0 - 0.1, -3.0)
HLON = np.arange(0.0, 360.0, 3.0)
HEMI = {'zh': ('z', 1.0), 'mh': ('m', 0.01)}             # what is kept of it: the 500 hPa height in metres, the pressure in hPa


def hemisphere(a):
    """GEFS's 0.5-degree globe -> 3 degrees from 90N to 15N, each value the mean of the 5 x 5 points round it."""
    iy, ix = np.round((90 - HLAT) * 2).astype(int), np.round(HLON * 2).astype(int)
    out = np.zeros((len(HLAT), len(HLON)))
    for dy in range(-2, 3):
        for dx in range(-2, 3):
            out += a[np.ix_(np.maximum(iy + dy, 0), (ix + dx) % a.shape[1])]
    return (out / 25).astype(np.float32)


def gefs_url(run, member, h):
    return f'{GEFS}/gefs.{run:%Y%m%d}/00/atmos/pgrb2ap5/{member}.t00z.pgrb2a.0p50.f{h:03d}'


def messages(url, keys):
    """Fields of one GRIB file by its index: {name: (values, meta)}; keys {name: text in the index line}."""
    lines = get(url + '.idx').decode().splitlines()
    out = {}
    for name, pat in keys.items():
        i = next((i for i, ln in enumerate(lines) if pat in ln), None)
        if i is None:
            raise KeyError(f'no {pat} in {url}')
        a = int(lines[i].split(':')[1])
        b = int(lines[i + 1].split(':')[1]) - 1 if i + 1 < len(lines) else None
        out[name] = decode_grib(get(url, (a, b)))
    return out


def gefs_days(run, first, last, workers=12):
    """The ensemble mean by lead day, {v: (35, y, x)}: t the mean of 12 and 24Z (degrees C), p the day's rain (mm), m and z
    at the day's end (hPa, dam); zh and mh the same two over the northern hemisphere at 3 degrees (metres, hPa). Only the
    days from `first` to `last` that are not kept yet are read."""
    out = _kept('gefs', run) or {v: _blank(DAYS) for v in VARS}
    for v in HEMI:                                                           # a file kept before 26 Dec 2026 has no hemisphere
        out.setdefault(v, np.full((DAYS, len(HLAT), len(HLON)), np.nan, np.float32))
    short = lambda d, vs: not all(np.isfinite(out[v][d - 1]).all() for v in vs)  # noqa: E731
    want = [d for d in range(first, last + 1) if short(d, VARS)]
    round_ = [d for d in range(first, last + 1) if d not in want and short(d, HEMI)]
    if not want and not round_:
        return out

    def step(h):
        keys = {'p': f'{GEFS_KEY["p"]}{h - 6}-{h} hour acc'}
        if h % 12 == 0:
            keys['t'] = GEFS_KEY['t']
        if h % 24 == 0:
            keys.update(z=GEFS_KEY['z'], m=GEFS_KEY['m'])
        if h // 24 in round_ and h % 24 == 0:
            keys = {k: GEFS_KEY[k] for k in ('z', 'm')}
        for attempt in range(3):
            try:
                got = {k: a for k, (a, _) in messages(gefs_url(run, 'geavg', h), keys).items()}
                return h, {**{k: region(a) for k, a in got.items()}, **{v: hemisphere(got[k]) for v, (k, _) in HEMI.items() if k in got}}
            except (Missing, KeyError):
                break
            except Exception:                                                # noqa: BLE001
                time.sleep(1 + 2 * attempt)
        return h, {}
    with cf.ThreadPoolExecutor(workers) as ex:
        got = dict(ex.map(step, [24 * (d - 1) + k for d in want for k in (6, 12, 18, 24)] + [24 * d for d in round_]))
    miss = sum(not g for g in got.values())
    if miss:
        log(f'lr_weeks: GEFS {run:%Y-%m-%d}: {miss} of {len(got)} steps missing')
    for d in want:
        g = [got[24 * (d - 1) + k] for k in (6, 12, 18, 24)]
        if 't' in g[1] and 't' in g[3]:
            out['t'][d - 1] = (g[1]['t'] + g[3]['t']) / 2 - 273.15
        if all('p' in x for x in g):
            out['p'][d - 1] = sum(x['p'] for x in g)
        for v, k in (('m', 0.01), ('z', 0.1)):
            if v in g[3]:
                out[v][d - 1] = g[3][v] * k
    for d in want + round_:
        for v, (_, k) in HEMI.items():
            if v in got[24 * d]:
                out[v][d - 1] = got[24 * d][v] * k
    _keep('gefs', run, out)
    return out


# ── ECMWF's ensemble ──────────────────────────────────────────────────────────────────────────────────
_BOX = {}


def _boxes(k, ny, nx):
    """Which box of the working grid each cell of the site's ensemble frames falls in (-1 none); k: map cells to one of theirs."""
    if (k, ny, nx) not in _BOX:
        from pyproj import Transformer
        g = GRIDS['eu']
        x = g['x0'] + g['dx'] * (k * np.arange(nx) + (k - 1) / 2)
        y = g['y_top'] - g['dx'] * (k * np.arange(ny) + (k - 1) / 2)
        tr = Transformer.from_crs(f"+proj=laea +lat_0={g['lat0']} +lon_0={g['lon0']} +x_0=0 +y_0=0 +ellps=WGS84 +units=m +no_defs", 'EPSG:4326', always_xy=True)
        lon, lat = tr.transform(*np.meshgrid(x, y))
        with np.errstate(invalid='ignore'):
            ok = np.isfinite(lon) & np.isfinite(lat) & (np.abs(lat - 51) < 27.75) & (lon > RLON[0] - 0.75) & (lon < RLON[-1] + 0.75)
        j, i = np.zeros_like(ok, int), np.zeros_like(ok, int)
        j[ok], i[ok] = np.round((RLAT[0] - lat[ok]) / 1.5).astype(int), np.round((lon[ok] - RLON[0]) / 1.5).astype(int)
        ok &= (j >= 0) & (j < SHAPE[0]) & (i >= 0) & (i < SHAPE[1])
        _BOX[(k, ny, nx)] = np.where(ok, j * SHAPE[1] + i, -1).ravel()
    return _BOX[(k, ny, nx)]


def _frame(path):
    """The mean of the members in one of the site's ensemble frames (mdata/ens.py), on the working grid. The frames end
    south-east of the Gulf, and theirs is a one-byte scale (temperature from -35 to 45 C): a box with members at its end
    is colder than it says, so it is left out."""
    from .ensmean import read_members
    m, head = read_members(path)
    a = np.nanmean(m, 0).ravel()
    cut = ((m <= head['lo'] + 1e-3) | (m >= head['hi'] - 1e-3)).mean(0).ravel()
    b = _boxes(int(head.get('k', 3)), head['ny'], head['nx'])
    ok = (b >= 0) & np.isfinite(a)
    box = lambda x=None: np.bincount(b[ok], None if x is None else x[ok], minlength=SHAPE[0] * SHAPE[1])  # noqa: E731
    n = np.maximum(box(), 1)
    return np.where((box() > 0) & (box(cut) / n < 0.02), box(a) / n, np.nan).reshape(SHAPE).astype(np.float32)


def _box25(a, meta):
    """A 0.25-degree globe -> the mean of each working box (its edge points count half)."""
    iy = np.round((meta['latitudeOfFirstGridPointInDegrees'] - RLAT) * 4).astype(int)
    ix = np.round(((RLON - meta['longitudeOfFirstGridPointInDegrees']) % 360) * 4).astype(int)
    w = np.array([0.5, 1, 1, 1, 1, 1, 0.5]) / 6
    out = np.zeros(SHAPE)
    for j in range(7):
        for i in range(7):
            out += w[j] * w[i] * a[np.ix_(iy + j - 3, (ix + i - 3) % a.shape[1])]
    return out.astype(np.float32)


ECMWF_KEY = {'t': ('2t', 'sfc', None, lambda x: x - 273.15), 'm': ('msl', 'sfc', None, lambda x: x / 100), 'z': ('gh', 'pl', '500', lambda x: x / 10),
             'p': ('tp', 'sfc', None, lambda x: x * 1000)}


def _open(run, v, h, workers=8):
    """The mean of the 50 members at one step of ECMWF's open data (50 fields of about half a megabyte), or None."""
    param, kind, level, unit = ECMWF_KEY[v]
    name = f'{run:%Y%m%d}/{run:%H}z/ifs/0p25/enfo/{run:%Y%m%d%H}0000-{h}h-enfo-ef'
    for host in ECMWF:
        try:
            recs = [json.loads(ln) for ln in get(f'{host}/{name}.index', tries=2).decode().splitlines() if ln.strip()]
            recs = [r for r in recs if r.get('param') == param and r.get('levtype') == kind and (level is None or str(r.get('levelist')) == level)]
            if len(recs) < 40:
                raise OSError(f'{len(recs)} members')
            with cf.ThreadPoolExecutor(workers) as ex:
                a = list(ex.map(lambda r: _box25(*decode_grib(get(f'{host}/{name}.grib2', (r['_offset'], r['_offset'] + r['_length'] - 1)))), recs))
            return unit(np.mean(a, 0)).astype(np.float32)
        except Missing:                                                      # not up yet: the other copy is no further
            return None
        except Exception as e:                                               # noqa: BLE001
            log(f'lr_weeks: ECMWF {v} {run:%Y-%m-%d} T+{h}: {type(e).__name__}: {e}'[:200])
    return None


def ecmwf_days(run, budget=22):
    """ECMWF's ensemble mean of a 00Z run, {t, m, z: (14, y, x) by lead day, p: (2, y, x) by week, mm a day}. Temperature,
    pressure and height come from the frames the site makes for its own maps. The server clears those within hours, so
    every call adds the days it finds to those it has kept; what is still missing once the run is complete is read from
    ECMWF's open data, `budget` steps a call at most (about 25 MB each). The 500 hPa frames mostly are missing."""
    out = _kept('ecmwf', run) or {v: _blank(2 if v == 'p' else 14) for v in VARS}
    root = frames_root('eu') / 'ens' / 'ecmwf_ens' / run.strftime('%Y%m%dT%H%MZ')
    new = False
    if not _have(out['p']):                                                  # rain: the members' own totals to T+168 and T+336
        b = _open(run, 'p', 336)                                             # the later one first: it says whether the run is complete
        a = None if b is None else _open(run, 'p', 168)
        if a is not None:
            out['p'] = np.stack([a, b - a]) / 7
            _keep('ecmwf', run, out)
    full = _have(out['p'])
    for v, name in (('t', 't2'), ('m', 'mslp'), ('z', 'z500')):
        for d in range(14):
            if _have(out[v][d]):
                continue
            got, before = [], budget
            for h in ((24 * d + 12, 24 * d + 24) if v == 't' else (24 * d + 24,)):
                a = None
                try:
                    a = _frame(root / name / f'{h}.bin')
                except Exception:                                            # noqa: BLE001  (not made yet, or cleared)
                    pass
                if a is None and full and budget > 0:
                    budget -= 1
                    a = _open(run, v, h)
                got.append(a)
            if all(a is not None and _have(a) for a in got):
                out[v][d], new = np.mean(got, 0), True
                if budget < before:                                          # it came from far: kept at once, should the job be stopped
                    _keep('ecmwf', run, out)
                    new = False
    if new:
        _keep('ecmwf', run, out)
    return out


def ecmwf_weeks(run):
    """{v: [week 1, week 2]}, a variable left out unless both weeks are there."""
    d = ecmwf_days(run)
    out = {v: [week_mean(d[v], 1), week_mean(d[v], 8)] for v in ('t', 'm', 'z')}
    out['p'] = [x if _have(x) else None for x in d['p']]
    return {v: x for v, x in out.items() if all(y is not None for y in x)}


# ── the maps ──────────────────────────────────────────────────────────────────────────────────────────
def to_page(a):
    """The working grid -> the page's 1 degree, smoothly."""
    from scipy.ndimage import map_coordinates
    j, i = np.meshgrid((RLAT[0] - WLAT) / 1.5, (WLON - RLON[0]) / 1.5, indexing='ij')
    return map_coordinates(np.asarray(a, np.float64), [j, i], order=3, mode='nearest').astype(np.float32)


def enc(a, lo, hi):
    q = np.where(np.isfinite(a), np.clip(np.round((a - lo) / (hi - lo) * 250), 0, 250), 255).astype(np.uint8)
    return base64.b64encode(q.tobytes()).decode()


def week_maps(week, first: date, x):
    """One week's fields on the page's grid: the expected difference from normal and the chances (%).
    x: {v: what `expected` takes, or for temperature `warmth`}. -> ({name: field}, {v: the forecasts used})"""
    from scipy.special import ndtr
    out, used = {}, {}
    pc = lambda a: np.clip(to_page(100 * a), 0, 100)                         # noqa: E731
    ph0 = phase(first)
    for v in VARS:
        if v not in x:
            continue
        y, sd, n, used[v] = warmth(week, first, **x[v]) if v == 't' else expected(v, week, first, x[v])
        c = calibration(v)
        f = {v + '_up': pc(ndtr(y / sd))}                                    # above normal
        if v in 'tp':                                                        # the lowest and the highest fifth of 1991-2020
            lo, hi = waves(ph0, c['q20']), waves(ph0, c['q80'])
            if v == 'p':
                lo, hi = np.sqrt(np.maximum(lo, 0)), np.sqrt(np.maximum(hi, 0))
            a, b = pc(ndtr((lo - n - y) / sd)), pc(ndtr((y + n - hi) / sd))
            over = np.maximum((a + b) / 100, 1)                              # the smooth change of grid may overshoot
            f[v + '_lo'], f[v + '_hi'] = a / over, b / over
        if v == 'p':
            got = np.maximum(n + y, 0)
            f['p'] = to_page(100 * ((got / np.maximum(n, 0.2)) ** 2 - 1))
            f = {k: np.where(to_page(n) ** 2 < DRY, np.nan, a) for k, a in f.items()}
            f['p_mm'] = 7 * np.maximum(to_page(got), 0) ** 2
        else:
            f[v] = to_page(y)
            if v != 't':
                f[v + '_abs'] = to_page(n + y)
        out.update(f)
    return out, used


def fit_made():
    return ' '.join([calibration(v)['made'] for v in VARS] + [fitted('lr_ahead')['made']])


def weekly(made_of, run, late, gefs, ecm, days, ext):
    """The page's `weekly`: every week's maps, how well each has done, and what went into them (`made_of`: the runs, by name).
    gefs {v: [week 1 .. week 5]}, ecm {v: [week 1, week 2]}; late: the run weeks 3 to 5 came from; days: temperature by day,
    with ECMWF's extended range `ext` in them, or None"""
    weeks, used = [], []
    for w in range(1, WEEKS + 1):
        start = run + timedelta(days=7 * (w - 1))
        x = {}
        for v in VARS:
            g, e = gefs[v][w - 1], ecm[v][w - 1] if v in ecm and w <= 2 else None
            if g is not None:
                x[v] = {'days': days[7 * w - 7:7 * w], 'ecmwf': e, 'extended': w > 2 and ext is not None} if v == 't' else {'gefs': g, 'ecmwf': e}
        m, u = week_maps(w, start.date(), x)
        rec = {'week': w, 'from': start.isoformat(timespec='hours'), 'to': (start + timedelta(days=7)).isoformat(timespec='hours')}
        for k, a in m.items():
            lo, hi = RANGES.get(k) or RANGES['c']
            rec[k] = enc(np.clip(a, lo, hi), lo, hi)
        weeks.append(rec)
        used.append(u)
    return {**made_of,
            'grid': {'lon0': float(WLON[0]), 'lat0': float(WLAT[0]), 'd': 1.0, 'nx': len(WLON), 'ny': len(WLAT), 'scale': 250, 'none': 255},
            'ranges': {k: list(r) for k, r in RANGES.items()}, 'weeks': weeks, 'used': used,
            'record': {'grid': calibration('t')['record_grid'], 'tested': {v: calibration(v)['tested'] for v in VARS}, **{v: calibration(v)['record'] for v in VARS}},
            'normal': '1991-2020 (ERA5)'}


def _there(run, h):
    try:
        get(gefs_url(run, 'geavg', h) + '.idx', tries=2, timeout=20)
        return True
    except Exception:                                                        # noqa: BLE001  (not up yet)
        return False


def run(old=None, now=None):
    """-> the page's `weekly`: kept while nothing is new, made again when a later run, or one of ECMWF's, arrives."""
    from . import lr_month as M                                              # it reads this file, so it cannot be fetched at the top
    t0 = time.time()
    now = now or datetime.now(timezone.utc)
    today = now.replace(hour=0, minute=0, second=0, microsecond=0)
    r = next((x for x in (today - timedelta(days=k) for k in range(4)) if _there(x, 336)), None)
    if r is None:
        return old
    ecm = ecmwf_weeks(r)
    # ECMWF's frames land about three hours after GEFS's first 16 days: until then yesterday's maps, made with both, are better
    if len(ecm) < 3 and now < r + timedelta(hours=14) and _there(r - timedelta(days=1), 336):
        before = ecmwf_weeks(r - timedelta(days=1))
        if len(before) > len(ecm):
            r, ecm = r - timedelta(days=1), before
    late = next((x for x in (r - timedelta(days=k) for k in range(3)) if _there(x, 24 * DAYS)), None)
    if late is None:
        return old
    iso = '%Y-%m-%dT%H:%MZ'
    ext = M.extended(r.date())
    sea, known = M.sea_says(r.date())
    made_of = {'run': r.strftime(iso), 'run_late': late.strftime(iso), 'ecmwf': sorted(ecm), 'extended': M.ext_span(ext), 'sea_days': known, 'fit': fit_made()}
    if old and all(k in old and old[k] == x for k, x in made_of.items()):
        return old
    k = (r - late).days
    near, far = gefs_days(r, 1, 14), gefs_days(late, 15, DAYS)
    gefs = {v: [week_mean(near[v], 7 * w + 1) if w < 2 else week_mean(far[v], 7 * w + 1 + k) for w in range(WEEKS)] for v in VARS}
    if any(x is None for v in VARS for x in gefs[v]):
        log(f'lr_weeks: GEFS {r:%Y-%m-%d} is not all there')
        if old:
            return old
    days = M.ahead('t', r.date(), near, far, k, _kept('ecmwf', r) if 't' in ecm else None, sea, ext)
    out = weekly(made_of, r, late, gefs, ecm, days, ext)
    log(f'lr_weeks: {r:%Y-%m-%d} (weeks 3 to 5: {late:%Y-%m-%d}), ECMWF for {", ".join(sorted(ecm)) or "nothing"}, its extended range '
        f'{ext["run"] if ext else "not there"}, the sea near by from {known} days, {time.time() - t0:.0f} s')
    return out


if __name__ == '__main__':
    o = run()
    print(json.dumps({**{k: o[k] for k in ('run', 'run_late', 'ecmwf', 'extended', 'sea_days', 'used')}, 'kB': len(json.dumps(o)) // 1024}))
