"""The MJO forecast from NOAA's GEFS (16 Nov 2026, at the user's request: "MJO forecast from GEFS").

No centre publishes its MJO forecast as open numbers, and Wheeler and Hendon's (2004) RMM patterns
are not open data either, so both are made here, from keyless sources only:

    python -m mdata.mjo build       our own RMM patterns (once, about 15 minutes; kept on D:)
    python -m mdata.mjo validate    our RMM1 and RMM2 against the Bureau of Meteorology's
    python -m mdata.mjo forecast    the newest GEFS 00Z run's forecast (mdata.longrange calls forecast())

1. The patterns, Wheeler and Hendon's recipe:
   - daily OLR: NOAA's OLR Climate Data Record (HIRS, 1 degree, 1979 to about three days ago), and
     daily u850 and u200: the NCEP/NCAR Reanalysis 1 daily means (2.5 degrees), both from NOAA PSL
     (its files by byte range since 25 Dec 2026, its OPeNDAP service before and if they fail). The
     service cuts big answers short or fills them with nothing, so the OLR comes a month at a time and
     the winds a year at a time, and every day of every piece is checked for a real spread of values
     before it is kept;
   - each averaged over 15S-15N and put on Reanalysis 1's 144 longitudes (box averages);
   - the seasonal cycle (the mean and first three harmonics, fitted over 1979-2001) taken off, then
     the mean of the previous 120 days;
   - each field divided by its zonal-mean standard deviation (the square root of the zonal mean of its
     variance), the combined EOF of the three, EOF1 and EOF2 kept with their PCs' standard deviations
     (RMM1 and RMM2 are the PCs over them); their order and signs are the ones that match the Bureau's
     own RMM1 and RMM2 over 1979-2001, and the pair is turned by the few degrees (3.9) that line it up
     best with the Bureau's over those years (EOF1 and EOF2 explain almost the same variance, so the pair
     can come out a little round from Wheeler and Hendon's);
   - the OLR record's gaps (26 days in 1979-2001, 24 March to 8 April 1981 the longest) are drawn across
     for the 120-day means and left out of the fits.
   Made 16 Nov 2026: normalising factors OLR 15.16 W/m2, u850 1.84 m/s, u200 4.92 m/s (Wheeler and Hendon:
   15.1, 1.81, 4.81); EOF1 and EOF2 explain 13.4% and 12.4% (theirs 12.8%, 12.2%).
2. Validation: our RMM against the Bureau's real-time index over the last three years (the Bureau's has
   only the 120-day mean taken off since 2014, as ours). 16 Nov 2026, 15 Nov 2023 to 13 Nov 2026 (1095
   days): see VALIDATION and the forecast's 'validation'.
3. The forecast, every member of the newest 00Z run (the control and the 30 perturbed), 35 days of daily
   means: u850 and u200 from the 00, 06, 12 and 18Z fields (as Reanalysis 1's daily means), OLR from the
   four 6-hour means of ULWRF at the top of the atmosphere (pgrb2ap5 holds it, at 6-hourly steps). Each
   day's anomaly needs the 120 days before it, so the forecast is spliced onto the observed days:
     OLR    the OLR record to its last day; the days after it (usually two or three), the GEFS
            control's first day of the run made that day, less the bias below
     winds  Reanalysis 1 to its last day (17 March 2026: NOAA has not updated it since), then GFS's own
            analyses (00, 06, 12 and 18Z, 1 degree, AWS) less their mean difference from Reanalysis 1
            over the 120 days both have
   The model's bias, the lead-0 difference: for each field and longitude, the mean over the last 60 days
   of the GEFS control's first day less the observed day. It is taken off every day of every member. It is
   the model's bias at the start; how the model drifts later in a run cannot be known without its
   hindcasts, so that is not corrected (and it is why the members' later weeks are the least sure).
"""
from __future__ import annotations

import concurrent.futures as cf
import json
import re
import struct
import sys
import threading
import time
import traceback
import urllib.error
import warnings
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache

import numpy as np

from . import lr_psl
from .common import DATA, write_json
from nova.io_aws import decode_grib, get

MJO = DATA / 'climate' / 'mjo'
PATTERNS = MJO / 'patterns.json'
VALIDATION = MJO / 'validation.json'
DODS = 'https://psl.noaa.gov/thredds/dodsC/Datasets'
CDR = f'{DODS}/olr_cdr_day/olr.day.mean.v2.nc'
CDR_ROWS = (75, 104)                       # its 1-degree rows at 14.5S..14.5N (the cells of 15S-15N)
R1 = DODS + '/ncep.reanalysis.dailyavgs/pressure/uwnd.{}.nc'
R1_ROWS = (30, 42)                         # its 2.5-degree rows at 15N..15S
R1_LEVEL = {'u850': 2, 'u200': 9}          # 850 and 200 hPa among its 17 levels
GFS_BUCKET = 'https://noaa-gfs-bdp-pds.s3.amazonaws.com'
GEFS_BUCKET = 'https://noaa-gefs-pds.s3.amazonaws.com'
BOM_RMM = 'https://www.bom.gov.au/clim_data/IDCKGEM000/rmm.74toRealtime.txt'
EPOCH = date(1979, 1, 1)
BASE = (date(1979, 1, 1), date(2001, 12, 31))
FIELDS = ('olr', 'u850', 'u200')
GRIB_KEY = {'olr': ':ULWRF:top of atmosphere:', 'u850': ':UGRD:850 mb:', 'u200': ':UGRD:200 mb:'}
WINDOW = 120                               # the previous days whose mean is taken off
BIAS_DAYS = 60                             # the lead-0 bias: the mean over this many recent days
DAYS = 35                                  # a GEFS 00Z run: 840 hours
MEMBERS = ['gec00'] + [f'gep{m:02d}' for m in range(1, 31)]
OMEGA = 2 * np.pi / 365.25
CHECK = {'olr': (50.0, 500.0, 2.0), 'u850': (-80.0, 80.0, 0.5), 'u200': (-120.0, 120.0, 0.5)}  # lo, hi, least spread


def log(*a):
    print('[mjo]', *a, file=sys.stderr, flush=True)


def dn(d: date) -> int:
    return (d - EPOCH).days


def dd(n: int) -> date:
    return EPOCH + timedelta(days=int(n))


# ── longitudes: everything onto Reanalysis 1's 144 (0, 2.5 .. 357.5), as box averages ──
@lru_cache(maxsize=None)
def _box(n_src: int, first: float):
    """(144, n_src) weights: each 2.5-degree box's share of the source's cells (centres first, first + d, ...)."""
    d = 360.0 / n_src
    lo = first + np.arange(n_src) * d - d / 2
    out = np.zeros((144, n_src))
    for k in range(144):
        a, b = 2.5 * k - 1.25, 2.5 * k + 1.25
        for s in (-360.0, 0.0, 360.0):
            out[k] += np.clip(np.minimum(lo + d + s, b) - np.maximum(lo + s, a), 0.0, None)
    return out / out.sum(1, keepdims=True)


def _check(a, field, what):
    """Every day must be real. A day holding the file's own 'missing' value is a gap in the record (the OLR
    record has a few, 4 June 1980 for one): it is returned as such, to be filled from the days either side.
    A day out of range or with no spread of values is an error (a cut-short OPeNDAP answer comes back as one
    value, often nought), and the piece is asked for again."""
    lo, hi, spread = CHECK[field]
    flat = a.reshape(a.shape[0], -1)
    missing = ~np.isfinite(flat) | (np.abs(flat) > 1e30)
    gap = missing.any(axis=1)
    vals = np.where(missing, np.nan, flat)
    with np.errstate(all='ignore'), warnings.catch_warnings():
        warnings.simplefilter('ignore')
        bad = ~gap & ((np.nanmin(vals, axis=1) < lo) | (np.nanmax(vals, axis=1) > hi) | (np.nanstd(vals, axis=1) < spread))
    if bad.any():
        raise IOError(f'{what}: {int(bad.sum())} of {len(bad)} days empty or out of range')
    return gap


def _fill_gaps(a, longest=7):
    """Days missing inside a record (NaN rows with real days either side, up to `longest` in a row) drawn
    straight across from the days either side, and which days those were. A record's last days, not in yet,
    are left missing."""
    a = np.array(a, float)
    ok = np.isfinite(a).all(axis=tuple(range(1, a.ndim)))
    filled = np.zeros(len(a), bool)
    idx = np.where(ok)[0]
    if len(idx) < 2:
        return a, filled
    for i in np.where(~ok)[0]:
        lo, hi = idx[idx < i], idx[idx > i]
        if not len(lo) or not len(hi) or hi[0] - lo[-1] - 1 > longest:
            continue
        w = (i - lo[-1]) / (hi[0] - lo[-1])
        a[i] = (1 - w) * a[lo[-1]] + w * a[hi[0]]
        filled[i] = True
    return a, filled


# ── NOAA PSL: its files by byte range (mdata/lr_psl.py), or its OPeNDAP service (DAP2 binary) ──
# The service was the only way until 25 Dec 2026. That week it stopped answering (a request hung until it timed
# out), and the forecast stayed a run behind; the files themselves are on another machine, which did answer. So the
# files come first now, and the service is asked only if they fail, twice, for a minute at most each time.
def _dap(url, ce, dtype='>f4', tries=2):
    last = None
    try:
        return lr_psl.dap(url, ce)
    except Exception as e:                                   # noqa: BLE001
        last = e
        log(f'PSL file: {type(e).__name__}: {e}'[:160], '- asking its data service')
    for k in range(0 if lr_psl.is_down(url) else tries):
        try:
            raw = get(f'{url}.dods?{ce}', tries=1, timeout=60)
            i = raw.index(b'\nData:\n') + 7
            n = struct.unpack('>I', raw[i:i + 4])[0]
            return np.frombuffer(raw, dtype, count=n, offset=i + 8).astype(np.float64)
        except Exception as e:                               # noqa: BLE001  (PSL's 502s and 503s come and go)
            last = e
            time.sleep(3 + 6 * k)
            if k == tries - 1:
                lr_psl.note_down(url, e)
    raise IOError(f'{url}.dods?{ce}: {last}')


def _ntime(url):
    try:
        return lr_psl.ntime(url)
    except Exception as e:                                   # noqa: BLE001
        if 'HTTP Error 404' in str(e):                       # a year not begun yet
            raise urllib.error.HTTPError(url, 404, 'no such file', None, None) from None
        if lr_psl.is_down(url):
            raise
    try:
        dds = get(f'{url}.dds', tries=2, timeout=30).decode()
    except Exception as e:                                   # noqa: BLE001
        lr_psl.note_down(url, e)
        raise
    return int(re.search(r'time = (\d+)\]', dds).group(1))


def _hours_to_date(h):
    return (datetime(1800, 1, 1) + timedelta(hours=float(h))).date()


_cdr_last = None


def _cdr_held():
    """The last day of the OLR record among the months already kept."""
    for f in sorted((MJO / 'cdr').glob('????-??.npy'), reverse=True):
        n = len(np.load(f))
        if n:
            return date(int(f.stem[:4]), int(f.stem[5:]), 1) + timedelta(days=n - 1)
    return None


def cdr_last():
    """The OLR record's last day (once a run): checked to be a whole run of days from 1979-01-01. When PSL cannot
    be reached it is the last day already kept: the days after it are GEFS's own first days (forecast()), which is
    better than no forecast at all as long as they are few."""
    global _cdr_last
    if _cdr_last is None:
        try:
            _cdr_last = _cdr_ask()
        except Exception as e:                               # noqa: BLE001
            held = _cdr_held()
            if held is None or (datetime.now(timezone.utc).date() - held).days > 20:
                raise
            log(f'OLR record: {type(e).__name__}: {e}'[:160], f'- going on with what is kept, to {held}')
            _cdr_last = held
    return _cdr_last


def _cdr_ask():
    n = _ntime(CDR)
    last = _hours_to_date(_dap(CDR, f'time[{n - 1}:{n - 1}]', '>f8')[0])
    if dn(last) != n - 1:
        raise IOError(f'the OLR record is not one day a step: {n} days end {last}')
    return last


def _cdr_month(y, m):
    """One month of the OLR record over 15S-15N, (days, 144) W/m2. A finished month is kept on D:."""
    f = MJO / 'cdr' / f'{y}-{m:02d}.npy'
    d0 = date(y, m, 1)
    end = date(y + m // 12, m % 12 + 1, 1) - timedelta(days=1)
    whole = (end - d0).days + 1
    if f.exists():
        a = np.load(f)
        if len(a) == whole or dn(d0) + len(a) - 1 >= dn(cdr_last()):
            return a
    d1 = min(end, cdr_last())
    if d1 < d0:
        return np.zeros((0, 144))
    i0, i1 = dn(d0), dn(d1)
    for k in range(4):
        try:
            a = _dap(CDR, f'olr.olr[{i0}:{i1}][{CDR_ROWS[0]}:{CDR_ROWS[1]}][0:359]').reshape(i1 - i0 + 1, 30, 360)
        except IOError as e:
            if not f.exists():
                raise
            log(f'OLR {y}-{m:02d}: {e}'[:160], '- going on with the days already kept')
            global _cdr_last
            a = np.load(f)
            _cdr_last = dd(dn(d0) + len(a) - 1)
            return a
        try:
            gap = _check(a, 'olr', f'OLR {y}-{m:02d}')
            break
        except IOError as e:
            if k == 3:
                raise
            log(e, '- asking again')
            time.sleep(5)
    with np.errstate(all='ignore'):
        prof = a.mean(axis=1) @ _box(360, 0.5).T
    prof[gap] = np.nan
    if gap.any():
        log(f'OLR record: {int(gap.sum())} day(s) missing in {y}-{m:02d}:', [str(d0 + timedelta(days=int(i))) for i in np.where(gap)[0]])
    f.parent.mkdir(parents=True, exist_ok=True)
    np.save(f, prof.astype(np.float32))
    return prof


def _r1_year(y, field):
    """One year of Reanalysis 1's daily mean wind over 15S-15N, (days, 144) m/s. Kept on D:; a year still
    being added to is asked for again whenever PSL has more of it."""
    f = MJO / 'r1' / f'{field}_{y}.npy'
    whole = (date(y + 1, 1, 1) - date(y, 1, 1)).days
    if f.exists():
        a = np.load(f)
        if len(a) == whole:
            return a
    url = R1.format(y)
    try:
        n = _ntime(url)
    except urllib.error.HTTPError as e:
        if e.code == 404:                                   # no file for that year (yet)
            return np.load(f) if f.exists() else np.zeros((0, 144))
        raise
    except Exception:                                       # noqa: BLE001  (PSL down: what is kept will do)
        if f.exists():
            return np.load(f)
        if y >= datetime.now(timezone.utc).year:            # and in a new year GFS's analyses (observed())
            return np.zeros((0, 144))
        raise
    if f.exists() and len(np.load(f)) == n:
        return np.load(f)
    for k in range(4):
        a = _dap(url, f'uwnd.uwnd[0:{n - 1}][{R1_LEVEL[field]}][{R1_ROWS[0]}:{R1_ROWS[1]}][0:143]').reshape(n, 13, 144)
        try:
            gap = _check(a, field, f'Reanalysis 1 {field} {y}')
            break
        except IOError as e:
            if k == 3:
                raise
            log(e, '- asking again')
            time.sleep(5)
    with np.errstate(all='ignore'):
        prof = a.mean(axis=1)
    prof[gap] = np.nan
    f.parent.mkdir(parents=True, exist_ok=True)
    np.save(f, prof.astype(np.float32))
    return prof


def verify_grids():
    """The rows and levels assumed above are the right ones."""
    lat = _dap(CDR, f'lat[{CDR_ROWS[0]}:{CDR_ROWS[1]}]')
    assert abs(lat[0] + 14.5) < 1e-3 and abs(lat[-1] - 14.5) < 1e-3, lat
    url = R1.format(1979)
    lat = _dap(url, f'lat[{R1_ROWS[0]}:{R1_ROWS[1]}]')
    assert abs(lat[0] - 15) < 1e-3 and abs(lat[-1] + 15) < 1e-3, lat
    lev = _dap(url, 'level[0:16]')
    assert lev[R1_LEVEL['u850']] == 850 and lev[R1_LEVEL['u200']] == 200, lev


def olr_obs(d0: date, d1: date):
    """The OLR record d0..d1, (n, 144), NaN past its last day."""
    out = np.full((dn(d1) - dn(d0) + 1, 144), np.nan)
    months = []
    y, m = d0.year, d0.month
    while date(y, m, 1) <= d1:
        months.append((y, m))
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    with cf.ThreadPoolExecutor(6) as ex:
        got = dict(zip(months, ex.map(lambda ym: _cdr_month(*ym), months)))
    for (y, m), a in got.items():
        i = dn(date(y, m, 1)) - dn(d0)
        for k in range(len(a)):
            if 0 <= i + k < len(out):
                out[i + k] = a[k]
    return out


def r1_obs(d0: date, d1: date, field):
    """Reanalysis 1's wind d0..d1, (n, 144), NaN where it has none."""
    out = np.full((dn(d1) - dn(d0) + 1, 144), np.nan)
    years = list(range(d0.year, d1.year + 1))
    with cf.ThreadPoolExecutor(4) as ex:
        got = dict(zip(years, ex.map(lambda y: _r1_year(y, field), years)))
    for y, a in got.items():
        i = dn(date(y, 1, 1)) - dn(d0)
        for k in range(len(a)):
            if 0 <= i + k < len(out):
                out[i + k] = a[k]
    return out


# ── GRIB from AWS: GFS's analyses and GEFS's members ──
def _band(a, meta):
    """15S-15N mean of a global field, on the 144 longitudes."""
    lat = np.linspace(meta['latitudeOfFirstGridPointInDegrees'], meta['latitudeOfLastGridPointInDegrees'], meta['Nj'])
    prof = np.nanmean(a[np.abs(lat) <= 15.0001], axis=0)
    return _box(int(meta['Ni']), float(meta['longitudeOfFirstGridPointInDegrees'])) @ prof


def _grib_fields(url, fields, hour=None):
    """Some fields of one GRIB file (byte ranges from its index), each as its 15S-15N profile. ULWRF must be
    the 6-hour mean ending at `hour`."""
    lines = get(url + '.idx', tries=4, timeout=60).decode().splitlines()
    out = {}
    for f in fields:
        for i, ln in enumerate(lines):
            if GRIB_KEY[f] in ln:
                if f == 'olr':
                    w = re.search(r'(\d+)-(\d+) hour ave', ln)
                    if not w or int(w.group(2)) != hour or int(w.group(2)) - int(w.group(1)) != 6:
                        raise ValueError(f'{url}: OLR is not the 6 hours to {hour}: {ln}')
                start = int(ln.split(':')[1])
                end = int(lines[i + 1].split(':')[1]) - 1 if i + 1 < len(lines) else None
                break
        else:
            raise KeyError(f'no {f} in {url}')
        a, meta = decode_grib(get(url, (start, end) if end else (start, start + 3_000_000), tries=4, timeout=120))
        out[f] = _band(a, meta)
    return out


def _gfs_day(d: date):
    """GFS's analyses' daily mean winds (00, 06, 12, 18Z) for one day: {u850, u200} (144,)."""
    acc = {'u850': [], 'u200': []}
    for cc in (0, 6, 12, 18):
        url = f'{GFS_BUCKET}/gfs.{d:%Y%m%d}/{cc:02d}/atmos/gfs.t{cc:02d}z.pgrb2.1p00.f000'
        got = _grib_fields(url, ('u850', 'u200'))
        for f in acc:
            acc[f].append(got[f])
    return {f: np.mean(v, axis=0) for f, v in acc.items()}


def _store(name):
    f = MJO / f'{name}.npz'
    if not f.exists():
        return {}
    with np.load(f) as z:
        arrs = [z[x] for x in z.files if x != 't']
        ts = z['t']
    return {int(t): np.stack([a[i] for a in arrs]) for i, t in enumerate(ts)}


def _keep(name, rows, names):
    """rows: {day number: (len(names), 144)}"""
    MJO.mkdir(parents=True, exist_ok=True)
    ts = sorted(rows)
    arrs = {x: np.array([rows[t][j] for t in ts], np.float32).reshape(len(ts), 144) for j, x in enumerate(names)}
    tmp = MJO / f'{name}.tmp.npz'
    np.savez(tmp, t=np.array(ts, np.int32), **arrs)
    tmp.replace(MJO / f'{name}.npz')


def gfs_obs(d0: date, d1: date):
    """GFS's analysed winds d0..d1 as {u850, u200} (n, 144), NaN for a day not (yet) whole. Days are kept on
    D: once fetched."""
    have = _store('gfs_anl')
    want = [dn(d0) + k for k in range(dn(d1) - dn(d0) + 1) if dn(d0) + k not in have]

    def one(t):
        try:
            g = _gfs_day(dd(t))
            return t, np.stack([g['u850'], g['u200']])
        except Exception as e:                              # noqa: BLE001  (not there yet)
            if dd(t) < datetime.now(timezone.utc).date() - timedelta(days=1):
                log(f'GFS analyses {dd(t)}: {type(e).__name__}: {e}'[:200])
            return t, None
    if want:
        with cf.ThreadPoolExecutor(12) as ex:
            for t, v in ex.map(one, want):
                if v is not None:
                    have[t] = v
        _keep('gfs_anl', have, ('u850', 'u200'))
    out = {f: np.full((dn(d1) - dn(d0) + 1, 144), np.nan) for f in ('u850', 'u200')}
    for t, v in have.items():
        i = t - dn(d0)
        if 0 <= i < len(out['u850']):
            out['u850'][i], out['u200'][i] = v[0], v[1]
    return out


def _gefs_member(run: date, member: str, days: int, workers=None):
    """One member's daily means for days 0..days-1 of the 00Z run: (days, 3, 144) in FIELDS order."""
    base = f'{GEFS_BUCKET}/gefs.{run:%Y%m%d}/00/atmos/pgrb2ap5/{member}.t00z.pgrb2a.0p50.f'
    tasks = []
    for h in range(0, 24 * days + 1, 6):
        fields = []
        if h < 24 * days:
            fields += ['u850', 'u200']
        if h >= 6:
            fields.append('olr')
        tasks.append((h, tuple(fields)))

    def one(t):
        h, fields = t
        for attempt in range(3):
            try:
                return h, _grib_fields(f'{base}{h:03d}', fields, hour=h)
            except Exception as e:                          # noqa: BLE001
                last = e
                time.sleep(1 + 2 * attempt)
        raise IOError(f'{member} f{h:03d}: {last}')
    with cf.ThreadPoolExecutor(workers or 8) as ex:
        got = dict(ex.map(one, tasks))
    out = np.zeros((days, 3, 144))
    for k in range(days):
        out[k, 0] = np.mean([got[24 * k + h]['olr'] for h in (6, 12, 18, 24)], axis=0)
        for j, f in ((1, 'u850'), (2, 'u200')):
            out[k, j] = np.mean([got[24 * k + h][f] for h in (0, 6, 12, 18)], axis=0)
    return out


def gefs_day0(d0: date, d1: date):
    """The GEFS control's first day, d0..d1, from the 00Z run of each day: (n, 3, 144), NaN where missing.
    Kept on D: once fetched."""
    have = _store('gefs_day0')
    want = [dn(d0) + k for k in range(dn(d1) - dn(d0) + 1) if dn(d0) + k not in have]

    def one(t):
        try:
            return t, _gefs_member(dd(t), 'gec00', 1, workers=4)[0]
        except Exception as e:                              # noqa: BLE001
            log(f'GEFS control day 0 {dd(t)}: {type(e).__name__}: {e}'[:200])
            return t, None
    if want:
        with cf.ThreadPoolExecutor(6) as ex:
            for t, v in ex.map(one, want):
                if v is not None:
                    have[t] = v
        _keep('gefs_day0', have, FIELDS)
    out = np.full((dn(d1) - dn(d0) + 1, 3, 144), np.nan)
    for t, v in have.items():
        i = t - dn(d0)
        if 0 <= i < len(out):
            out[i] = v
    return out


# ── the index ──
def _harm(t):
    t = np.asarray(t, float)
    return np.stack([np.ones_like(t)] + [g(k * OMEGA * t) for k in (1, 2, 3) for g in (np.cos, np.sin)], axis=1)


def _minus120(a):
    """a (n, ...) less the mean of each day's previous WINDOW days; the first WINDOW days are NaN."""
    c = np.concatenate([np.zeros((1,) + a.shape[1:]), np.cumsum(a, axis=0)])
    out = np.full(a.shape, np.nan)
    out[WINDOW:] = a[WINDOW:] - (c[WINDOW:-1] - c[:-WINDOW - 1]) / WINDOW
    return out


def rmm(P, t0: int, series):
    """RMM1 and RMM2, (n, 2), of consecutive days from day number t0; series (n, 3, 144) raw fields. The
    first WINDOW days only feed the 120-day mean (NaN)."""
    n = len(series)
    H = _harm(np.arange(t0, t0 + n))
    x = []
    for j, f in enumerate(FIELDS):
        anom = series[:, j] - H @ np.asarray(P['clim'][f])
        x.append(_minus120(anom) / P['norm'][f])
    X = np.concatenate(x, axis=1)
    r = (X @ np.asarray(P['eof']).T) / np.asarray(P['pc_std'])
    z = (r[:, 0] + 1j * r[:, 1]) * np.exp(-1j * np.radians(P.get('turn', 0.0)))   # onto the Bureau's phases
    return np.stack([z.real, z.imag], axis=1)


def phase_of(r1, r2):
    """The Bureau's phases: 1 is RMM1 < 0 and |RMM1| > |RMM2| with RMM2 < 0, then anticlockwise."""
    ang = np.degrees(np.arctan2(r2, r1))                     # -180..180
    return (np.floor((ang + 180.0) / 45.0).astype(int) % 8) + 1


def bom():
    """The Bureau's RMM index: {day number: (RMM1, RMM2, phase, amplitude)}."""
    txt = get(BOM_RMM, tries=3, timeout=60).decode('utf-8', 'replace')
    out = {}
    for ln in txt.splitlines():
        p = ln.split()
        if len(p) < 7 or not re.fullmatch(r'\d{4}', p[0]):
            continue
        try:
            y, mo, d = int(p[0]), int(p[1]), int(p[2])
            r1, r2, ph, amp = float(p[3]), float(p[4]), int(float(p[5])), float(p[6])
        except ValueError:
            continue
        if abs(r1) > 100 or abs(r2) > 100 or amp > 100:
            continue
        out[dn(date(y, mo, d))] = (r1, r2, ph, amp)
    return out


def build():
    """Our RMM patterns from 1979-2001, written to PATTERNS."""
    t_start = time.time()
    verify_grids()
    d0, d1 = BASE
    log('the OLR record, 1979-2001 ...')
    olr = olr_obs(d0, d1)
    log('Reanalysis 1 winds, 1979-2001 ...')
    u850, u200 = r1_obs(d0, d1, 'u850'), r1_obs(d0, d1, 'u200')
    # The OLR record's gaps in the base period (26 days; 24 March to 8 April 1981 the longest) are drawn across
    # so the 120-day means can be taken, but the days themselves are left out of the seasonal cycle's fit
    # and the EOFs.
    parts = [_fill_gaps(a, longest=31) for a in (olr, u850, u200)]
    raw = np.stack([p[0] for p in parts], axis=1)            # (n, 3, 144)
    assert np.isfinite(raw).all(), 'gaps in the base period too long to fill'
    real = ~(parts[0][1] | parts[1][1] | parts[2][1])
    log(f'missing days drawn across: olr {int(parts[0][1].sum())}, u850 {int(parts[1][1].sum())}, u200 {int(parts[2][1].sum())}')
    t = np.arange(dn(d0), dn(d1) + 1)
    H = _harm(t)
    clim, x = {}, []
    for j, f in enumerate(FIELDS):
        coef, *_ = np.linalg.lstsq(H[real], raw[real, j], rcond=None)   # (7, 144)
        clim[f] = coef
        x.append(_minus120(raw[:, j] - H @ coef)[WINDOW:])
    keep = real[WINDOW:]
    x = [a[keep] for a in x]
    t = np.concatenate([t[:WINDOW], t[WINDOW:][keep]])     # the days the EOFs see (after the first WINDOW)
    norm = {f: float(np.sqrt(np.mean(np.var(a, axis=0)))) for f, a in zip(FIELDS, x)}
    X = np.concatenate([a / norm[f] for f, a in zip(FIELDS, x)], axis=1)
    X = X - X.mean(axis=0)
    _, S, Vt = np.linalg.svd(X, full_matrices=False)
    share = S ** 2 / np.sum(S ** 2)
    eof = Vt[:2].copy()
    pc = X @ eof.T
    # order and signs: the Bureau's
    b = bom()
    tt = t[WINDOW:]
    ok = np.array([k in b for k in tt])
    B = np.array([b[k][:2] for k in tt[ok]])
    c = np.corrcoef(np.concatenate([pc[ok], B], axis=1).T)[:2, 2:]   # ours x Bureau's
    if abs(c[0, 0]) + abs(c[1, 1]) < abs(c[0, 1]) + abs(c[1, 0]):
        eof, pc, c = eof[::-1].copy(), pc[:, ::-1].copy(), c[::-1].copy()
    for i in (0, 1):
        if c[i, i] < 0:
            eof[i], pc[:, i], c[i] = -eof[i], -pc[:, i], -c[i]
    pc_std = pc.std(axis=0)
    r = pc / pc_std
    # How far our pair is turned from the Bureau's, in degrees (the best rotation of ours onto theirs over
    # 1979-2001; EOF1 and EOF2 explain almost the same variance, so the pair can come out a few degrees
    # round from Wheeler and Hendon's). rmm() turns it back, so its phases are the Bureau's; worked out on
    # 1979-2001 only, so the validation years stay independent of it.
    z = (r[ok, 0] + 1j * r[ok, 1]) * np.conj(B[:, 0] + 1j * B[:, 1])
    turn = float(np.degrees(np.angle(np.sum(z))))
    zt = (r[ok, 0] + 1j * r[ok, 1]) * np.exp(-1j * np.radians(turn))
    P = {
        'made': datetime.now(timezone.utc).isoformat(timespec='seconds'),
        'recipe': 'Wheeler and Hendon (2004): 15S-15N means; mean + 3 harmonics (1979-2001) and the previous '
                  '120-day mean removed; fields over their zonal-mean standard deviation; combined EOF',
        'sources': {'olr': 'NOAA OLR Climate Data Record, daily (PSL)', 'u850': 'NCEP/NCAR Reanalysis 1 daily means (PSL)',
                    'u200': 'NCEP/NCAR Reanalysis 1 daily means (PSL)'},
        'base': [d0.isoformat(), d1.isoformat()],
        'lon': [2.5 * k for k in range(144)],
        'clim': {f: np.round(clim[f], 5).tolist() for f in FIELDS},
        'norm': {f: round(norm[f], 4) for f in FIELDS},
        'eof': np.round(eof, 6).tolist(),
        'pc_std': [round(float(s), 5) for s in pc_std],
        'turn': round(turn, 3),
        'variance': [round(float(s), 4) for s in share[:4]],
        'vs_bureau_1979_2001': {'r_rmm1': round(float(np.corrcoef(r[ok, 0], B[:, 0])[0, 1]), 4),
                                'r_rmm2': round(float(np.corrcoef(r[ok, 1], B[:, 1])[0, 1]), 4),
                                'r_rmm1_turned': round(float(np.corrcoef(zt.real, B[:, 0])[0, 1]), 4),
                                'r_rmm2_turned': round(float(np.corrcoef(zt.imag, B[:, 1])[0, 1]), 4),
                                'turn_degrees': round(turn, 2), 'days': int(ok.sum())},
    }
    write_json(PATTERNS, P)
    log(f"patterns made in {time.time() - t_start:.0f} s: norm {P['norm']}, variance {P['variance'][:2]}, "
        f"vs the Bureau 1979-2001 {P['vs_bureau_1979_2001']}")
    return P


_P = None


def patterns():
    global _P
    if _P is None:
        _P = json.loads(PATTERNS.read_text()) if PATTERNS.exists() else build()
    return _P


# ── the observed days, spliced ──
def _wind_shift(P):
    """GFS's analyses' mean difference from Reanalysis 1 over the 120 days both have, (2, 144) for u850, u200.
    Worked out once, kept in the patterns file."""
    if 'gfs_minus_r1' in P:
        return np.asarray(P['gfs_minus_r1']['shift'])
    today = datetime.now(timezone.utc).date()
    r1 = {f: r1_obs(today - timedelta(days=500), today, f) for f in ('u850', 'u200')}
    have = np.where(np.isfinite(r1['u850']).all(axis=1) & np.isfinite(r1['u200']).all(axis=1))[0]
    last = today - timedelta(days=500) + timedelta(days=int(have[-1]))
    first = last - timedelta(days=WINDOW - 1)
    r1 = {f: r1_obs(first, last, f) for f in ('u850', 'u200')}
    g = gfs_obs(first, last)
    shift = np.stack([np.nanmean(g[f] - r1[f], axis=0) for f in ('u850', 'u200')])
    P['gfs_minus_r1'] = {'from': first.isoformat(), 'to': last.isoformat(), 'shift': np.round(shift, 4).tolist(),
                         'mean_abs': [round(float(np.mean(np.abs(s))), 3) for s in shift]}
    write_json(PATTERNS, P)
    log(f"GFS less Reanalysis 1, {first}..{last}: mean |difference| u850 {P['gfs_minus_r1']['mean_abs'][0]}, "
        f"u200 {P['gfs_minus_r1']['mean_abs'][1]} m/s")
    return shift


def observed(d0: date, d1: date, P):
    """The observed fields d0..d1, (n, 3, 144): the OLR record, Reanalysis 1's winds and after them GFS's
    analyses (less their difference from Reanalysis 1); NaN where there is nothing (yet)."""
    olr = olr_obs(d0, d1)
    u = {f: r1_obs(d0, d1, f) for f in ('u850', 'u200')}
    have = np.isfinite(u['u850']).all(axis=1) & np.isfinite(u['u200']).all(axis=1)
    last = int(np.where(have)[0][-1]) if have.any() else -1     # Reanalysis 1's last day in the range
    if last < len(have) - 1:                                     # after it, GFS's analyses
        shift = _wind_shift(P)
        g = gfs_obs(d0 + timedelta(days=last + 1), d1)
        for j, f in enumerate(('u850', 'u200')):
            u[f][last + 1:] = g[f] - shift[j]
    return np.stack([_fill_gaps(a)[0] for a in (olr, u['u850'], u['u200'])], axis=1)


def lead0_bias(end: date, P, obs=None):
    """The GEFS control's first day less the observed day, averaged over the BIAS_DAYS days to `end` that
    have both: (3, 144) in FIELDS order, and the days used."""
    d0 = end - timedelta(days=BIAS_DAYS + 10)
    o = observed(d0, end, P) if obs is None else obs
    g = gefs_day0(d0, end)
    ok = np.where(np.isfinite(o).all(axis=(1, 2)) & np.isfinite(g).all(axis=(1, 2)))[0][-BIAS_DAYS:]
    if len(ok) < 20:
        raise IOError(f'only {len(ok)} days to work out the GEFS bias from')
    return np.mean(g[ok] - o[ok], axis=0), len(ok)


def validate(years=3):
    """Our RMM against the Bureau's for the last `years` years, written to VALIDATION."""
    P = patterns()
    b = bom()
    last = min(dd(max(b)), cdr_last())
    first = last - timedelta(days=int(365.25 * years) - 1)
    obs = observed(first - timedelta(days=WINDOW), last, P)
    ok_days = np.isfinite(obs).all(axis=(1, 2))
    if not ok_days.all():
        bad = [dd(dn(first) - WINDOW + int(i)).isoformat() for i in np.where(~ok_days)[0]]
        raise IOError(f'observed days missing: {bad[:10]} ({len(bad)})')
    r = rmm(P, dn(first) - WINDOW, obs)[WINDOW:]
    t = np.arange(dn(first), dn(last) + 1)
    ok = np.array([k in b for k in t])
    A, B = r[ok], np.array([b[k][:2] for k in t[ok]])
    amp_a, amp_b = np.hypot(*A.T), np.hypot(*B.T)
    ph_a, ph_b = phase_of(*A.T), phase_of(*B.T)
    strong = amp_b >= 1.0
    dang = np.degrees(np.angle((A[:, 0] + 1j * A[:, 1]) * np.conj(B[:, 0] + 1j * B[:, 1])))
    near = np.minimum(np.abs(ph_a - ph_b), 8 - np.abs(ph_a - ph_b)) <= 1
    out = {
        'made': datetime.now(timezone.utc).isoformat(timespec='seconds'),
        'from': first.isoformat(), 'to': last.isoformat(), 'days': int(ok.sum()),
        'r_rmm1': round(float(np.corrcoef(A[:, 0], B[:, 0])[0, 1]), 4),
        'r_rmm2': round(float(np.corrcoef(A[:, 1], B[:, 1])[0, 1]), 4),
        'r_bivariate': round(float(np.sum(A * B) / np.sqrt(np.sum(A ** 2) * np.sum(B ** 2))), 4),
        'rmse': round(float(np.sqrt(np.mean(np.sum((A - B) ** 2, axis=1)))), 4),
        'r_amplitude': round(float(np.corrcoef(amp_a, amp_b)[0, 1]), 4),
        'phase_same': round(float(np.mean(ph_a == ph_b)), 4),
        'phase_same_when_active': round(float(np.mean(ph_a[strong] == ph_b[strong])), 4),
        'phase_within_one_when_active': round(float(np.mean(near[strong])), 4),
        'active_days': int(strong.sum()),
        'mean_abs_angle_when_active': round(float(np.mean(np.abs(dang[strong]))), 2),
        'mean_angle_when_active': round(float(np.mean(dang[strong])), 2),
        'amplitude_ratio': round(float(np.mean(amp_a) / np.mean(amp_b)), 4),
    }
    for yr in sorted({dd(k).year for k in t[ok]}):
        s = np.array([dd(k).year == yr for k in t[ok]])
        out[f'r_{yr}'] = [round(float(np.corrcoef(A[s, 0], B[s, 0])[0, 1]), 3), round(float(np.corrcoef(A[s, 1], B[s, 1])[0, 1]), 3), int(s.sum())]
    write_json(VALIDATION, out)
    return out


# ── how GEFS drifts as a run goes on ──
# The lead-0 bias is not the whole story: GEFS's tropical winds drift away from the analyses through a run
# (the 15 Nov 2026 run's members came back together in phases 2-3 at days 28-34 on u850 and u200 alone,
# with no OLR signal: a drift, not an MJO). There are no hindcasts to learn it from, so the control member of
# past runs is kept (every new run's, as it is read anyway, and weekly runs back to Nov 2025 read once) and
# set against what was then observed: d(L), the mean error at lead L less the mean error at lead 0, weighted
# towards runs at the same time of year. It is taken off every member on top of the lead-0 bias.
DRIFT_MIN_RUNS = 12                        # fewer verified runs than this: no drift correction
DRIFT_SEASON = 60.0                        # days: the season weighting's width (a Gaussian in day of year)


def _ctl():
    f = MJO / 'gefs_ctl.npz'
    if not f.exists():
        return {}
    with np.load(f) as z:
        return {int(t): z['a'][i] for i, t in enumerate(z['t'])}


def _ctl_keep(have):
    MJO.mkdir(parents=True, exist_ok=True)
    ts = sorted(have)[-420:]
    tmp = MJO / 'gefs_ctl.tmp.npz'
    np.savez(tmp, t=np.array(ts, np.int32), a=np.array([have[t] for t in ts], np.float32))
    tmp.replace(MJO / 'gefs_ctl.npz')


def _gefs_member_daily(run: date, member: str, days: int, workers=8):
    """A lighter read of one member for learning the drift: one sample a day, the 00Z winds and the OLR of the 6
    hours to 24Z (36 files, a quarter of the full read). The sampling's own offset (the daily cycle, the tides)
    is the same at every lead, so it drops out of the drift, which is the error's growth beyond lead 0."""
    base = f'{GEFS_BUCKET}/gefs.{run:%Y%m%d}/00/atmos/pgrb2ap5/{member}.t00z.pgrb2a.0p50.f'
    tasks = [(24 * k, tuple((['u850', 'u200'] if k < days else []) + (['olr'] if k else []))) for k in range(days + 1)]

    def one(t):
        h, fields = t
        for attempt in range(3):
            try:
                return h, _grib_fields(f'{base}{h:03d}', fields, hour=h)
            except Exception as e:                          # noqa: BLE001
                last = e
                time.sleep(1 + 2 * attempt)
        raise IOError(f'{member} f{h:03d}: {last}')
    with cf.ThreadPoolExecutor(workers) as ex:
        got = dict(ex.map(one, tasks))
    out = np.zeros((days, 3, 144))
    for k in range(days):
        out[k, 0] = got[24 * k + 24]['olr']
        out[k, 1], out[k, 2] = got[24 * k]['u850'], got[24 * k]['u200']
    return out


def train(first: date, last: date, step=7, at_once=3):
    """The GEFS control's 35 days for past 00Z runs, every `step` days from `first` to `last` (once; kept), read
    the lighter way (_gefs_member_daily)."""
    have = _ctl()
    want = [first + timedelta(days=k) for k in range(0, (last - first).days + 1, step)]
    want = [r for r in want if dn(r) not in have]
    log(f'training: {len(want)} past runs to read')
    t0 = time.time()

    def one(r):
        try:
            return r, _gefs_member_daily(r, 'gec00', DAYS, workers=6)
        except Exception as e:                              # noqa: BLE001
            log(f'control {r}: {type(e).__name__}: {e}'[:200])
            return r, None
    done = 0
    with cf.ThreadPoolExecutor(at_once) as ex:
        for r, a in ex.map(one, want):
            if a is not None:
                have[dn(r)] = a.astype(np.float32)
                done += 1
                if done % 3 == 0:
                    _ctl_keep(have)
                    log(f'training: {done} of {len(want)} runs, {time.time() - t0:.0f} s')
    _ctl_keep(have)
    return done


def _season_w(t, target_doy):
    d = abs(dd(t).timetuple().tm_yday - target_doy)
    d = min(d, 365 - d)
    return float(np.exp(-0.5 * (d / DRIFT_SEASON) ** 2))


def _errors(P, have=None, obs_end: date = None):
    """Each verified control run's error, control less observed, at every lead: {run: (DAYS, 3, 144)}."""
    have = _ctl() if have is None else have
    end = dn(obs_end or cdr_last())
    runs = sorted(t for t in have if t + DAYS - 1 <= end)
    if not runs:
        return {}
    obs = observed(dd(runs[0]), dd(runs[-1] + DAYS - 1), P)
    out = {}
    for t in runs:
        o = obs[t - runs[0]:t - runs[0] + DAYS]
        if np.isfinite(o).all():
            out[t] = have[t] - o
    return out


def _smooth_leads(d):
    """A 5-day running mean along the leads (fewer at the ends); lead 0 stays nought."""
    out = d.copy()
    for k in range(1, len(d)):
        lo, hi = max(1, k - 2), min(len(d), k + 3)
        out[k] = d[lo:hi].mean(axis=0)
    out[0] = 0.0
    return out


def drift(P, target: date, errs=None, leave_out=None):
    """d(L): (DAYS, 3, 144), how far the control has drifted from the observed by lead L beyond its lead-0 error,
    weighted towards runs at target's time of year; with the number of runs and their effective number."""
    errs = _errors(P) if errs is None else errs
    runs = [t for t in errs if t != leave_out]
    if len(runs) < DRIFT_MIN_RUNS:
        return None, len(runs), 0.0
    w = np.array([_season_w(t, target.timetuple().tm_yday) for t in runs])
    e = np.array([errs[t] for t in runs])                    # (n, DAYS, 3, 144)
    m = np.tensordot(w, e, axes=1) / w.sum()
    return _smooth_leads(m - m[0:1]), len(runs), float(w.sum() ** 2 / np.sum(w ** 2))


def test_drift(P=None):
    """Leave one out: each verified control run's RMM forecast against our observed RMM, with the lead-0 bias
    only and with the drift taken off too (each from the other runs). Bivariate correlation and RMSE by lead."""
    P = P or patterns()
    errs = _errors(P)
    runs = sorted(errs)
    if len(runs) < DRIFT_MIN_RUNS + 1:
        raise IOError(f'only {len(runs)} verified runs')
    have = _ctl()
    obs = observed(dd(runs[0] - WINDOW), dd(runs[-1] + DAYS - 1), P)
    base = runs[0] - WINDOW
    truth = rmm(P, base, obs)                                # our observed RMM on every day
    res = {'lead0': [], 'drift': []}
    for t in runs:
        others = [u for u in runs if u != t]
        w = np.array([_season_w(u, dd(t).timetuple().tm_yday) for u in others])
        b0 = np.tensordot(w, np.array([errs[u][0] for u in others]), axes=1) / w.sum()   # the others' lead-0 error
        d, _, _ = drift(P, dd(t), errs=errs, leave_out=t)
        win = obs[t - WINDOW - base:t - base]
        for name, fc in (('lead0', have[t] - b0[None]), ('drift', have[t] - b0[None] - d)):
            r = rmm(P, t - WINDOW, np.concatenate([win, fc], axis=0))[WINDOW:]
            res[name].append((r, truth[t - base:t - base + DAYS]))
    out = {'runs': len(runs), 'from': dd(runs[0]).isoformat(), 'to': dd(runs[-1]).isoformat()}
    for name, rows in res.items():
        F = np.array([r for r, _ in rows])                   # (n, DAYS, 2)
        O = np.array([o for _, o in rows])
        cor = np.sum(F * O, axis=(0, 2)) / np.sqrt(np.sum(F ** 2, axis=(0, 2)) * np.sum(O ** 2, axis=(0, 2)))
        rmse = np.sqrt(np.mean(np.sum((F - O) ** 2, axis=2), axis=0))
        bias = F.mean(axis=0) - O.mean(axis=0)              # (DAYS, 2): the mean forecast less the mean observed
        out[name] = {'cor': [round(float(x), 3) for x in cor], 'rmse': [round(float(x), 3) for x in rmse],
                     'mean_error': [[round(float(a), 2), round(float(b), 2)] for a, b in bias]}
    return out


# ── the forecast ──
def _gefs_run(run: date):
    """Every member's 35 days, (31, 35, 3, 144); kept on D: (the newest few runs). The control's goes into the
    store the drift is learnt from."""
    f = MJO / 'gefs' / f'{run:%Y%m%d}.npy'
    if f.exists():
        out = np.load(f)
        have = _ctl()
        if dn(run) not in have:
            have[dn(run)] = out[0].astype(np.float32)
            _ctl_keep(have)
        return out
    t0 = time.time()
    out = np.zeros((len(MEMBERS), DAYS, 3, 144))
    with cf.ThreadPoolExecutor(4) as ex:                    # 4 members at a time, 8 files each
        for i, a in enumerate(ex.map(lambda m: _gefs_member(run, m, DAYS, workers=8), MEMBERS)):
            out[i] = a
    for j, fld in enumerate(FIELDS):
        if _check(out[:, :, j].reshape(-1, 144), fld, f'GEFS {run} {fld}').any():
            raise IOError(f'GEFS {run} {fld}: days missing')
    f.parent.mkdir(parents=True, exist_ok=True)
    np.save(f, out.astype(np.float32))
    for old in sorted(f.parent.glob('*.npy'))[:-4]:
        old.unlink(missing_ok=True)
    have = _ctl()
    have[dn(run)] = out[0].astype(np.float32)
    _ctl_keep(have)
    log(f'GEFS {run}: {len(MEMBERS)} members x {DAYS} days in {time.time() - t0:.0f} s')
    return out


def forecast(run: date, old=None):
    """The MJO forecast from the GEFS 00Z run of `run`: every member's and the mean's RMM1 and RMM2, daily."""
    P = patterns()
    t_start = time.time()
    G = _gefs_run(run)
    d_obs0, d_obs1 = run - timedelta(days=WINDOW + 40), run - timedelta(days=1)
    obs = observed(d_obs0, d_obs1, P)
    bias, nb = lead0_bias(d_obs1, P, obs=obs[-(BIAS_DAYS + 11):] if len(obs) >= BIAS_DAYS + 11 else None)
    filled = []
    bad = np.where(~np.isfinite(obs).all(axis=(1, 2)))[0]
    if len(bad):                                            # the OLR record's last days not in yet: GEFS's first days
        g0 = gefs_day0(dd(dn(d_obs0) + int(bad[0])), d_obs1)
        for i in bad:
            for j in range(3):
                if not np.isfinite(obs[i, j]).all():
                    g = g0[i - bad[0], j]
                    if not np.isfinite(g).all():
                        raise IOError(f'no observation or GEFS first day for {dd(dn(d_obs0) + int(i))} ({FIELDS[j]})')
                    obs[i, j] = g - bias[j]
                    filled.append(dd(dn(d_obs0) + int(i)).isoformat())
    filled = sorted(set(filled))
    # our own analysis of the 40 days before the run (to set beside the Bureau's)
    ours = rmm(P, dn(d_obs0), obs)[WINDOW:]
    t_run = dn(run)
    d, n_runs, n_eff = drift(P, run)
    fix = bias[None] + (d if d is not None else 0.0)        # (DAYS, 3, 144): lead-0 bias, then the drift
    members = []
    for m in range(len(MEMBERS)):
        series = np.concatenate([obs[-WINDOW:], G[m] - fix], axis=0)
        members.append(rmm(P, t_run - WINDOW, series)[WINDOW:])
    members = np.array(members)                             # (31, 35, 2)
    mean = members.mean(axis=0)
    amp = np.hypot(members[..., 0], members[..., 1])
    v = json.loads(VALIDATION.read_text()) if VALIDATION.exists() else None
    out = {
        'run': f'{run:%Y-%m-%d}T00:00Z',
        'model': 'NOAA GEFS (the control and 30 perturbed members)',
        'days': [(run + timedelta(days=k)).isoformat() for k in range(DAYS)],
        'members': [[[round(float(x), 3) for x in d] for d in mem] for mem in members],
        'mean': [[round(float(x), 3) for x in d] for d in mean],
        'weak_share': [round(float(np.mean(a < 1.0)), 3) for a in amp.T],
        'ours': {'days': [dd(dn(d_obs0) + WINDOW + k).isoformat() for k in range(len(ours))],
                 'rmm': [[round(float(x), 3) for x in d] for d in ours]},
        'observed_to': {'olr': cdr_last().isoformat(), 'filled': filled},
        'bias_days': nb,
        'olr_bias_mean': round(float(np.mean(bias[0])), 2),
        'drift': {'runs': n_runs, 'effective_runs': round(n_eff, 1)} if d is not None else None,
        'validation': {k: v[k] for k in ('from', 'to', 'days', 'r_rmm1', 'r_rmm2', 'r_bivariate', 'phase_same',
                                         'phase_same_when_active', 'phase_within_one_when_active')} if v else None,
        'seconds': round(time.time() - t_start, 1),
    }
    return out


def newest_run():
    """The newest 00Z GEFS run whose 30th member has reached day 35 (as mdata.longrange's vortex)."""
    today = datetime.now(timezone.utc).date()
    for k in range(0, 4):
        run = today - timedelta(days=k)
        try:
            get(f'{GEFS_BUCKET}/gefs.{run:%Y%m%d}/00/atmos/pgrb2ap5/gep30.t00z.pgrb2a.0p50.f840.idx', tries=1, timeout=20)
            return run
        except Exception:                                   # noqa: BLE001
            continue
    return None


if __name__ == '__main__':
    import logging
    import warnings
    logging.disable(logging.WARNING)
    warnings.filterwarnings('ignore')
    try:
        what = sys.argv[1] if len(sys.argv) > 1 else ''
        if what == 'build':
            build()
        elif what == 'validate':
            print(json.dumps(validate(float(sys.argv[2]) if len(sys.argv) > 2 else 3), indent=1))
        elif what == 'forecast':
            run = date.fromisoformat(sys.argv[2]) if len(sys.argv) > 2 else newest_run()
            fc = forecast(run)
            print(json.dumps({k: v for k, v in fc.items() if k not in ('members',)}, indent=1)[:6000])
        elif what == 'train':                               # python -m mdata.mjo train 2025-11-26 2026-10-10 [step]
            print(train(date.fromisoformat(sys.argv[2]), date.fromisoformat(sys.argv[3]),
                        int(sys.argv[4]) if len(sys.argv) > 4 else 7), 'runs read')
        elif what == 'test-drift':
            res = test_drift()
            write_json(MJO / 'drift_test.json', res)
            for k in (0, 3, 7, 10, 14, 21, 28, 34):
                print(f"lead {k:2d}: lead-0 bias only COR {res['lead0']['cor'][k]:.3f} RMSE {res['lead0']['rmse'][k]:.2f} "
                      f"mean error {res['lead0']['mean_error'][k]} | with drift COR {res['drift']['cor'][k]:.3f} "
                      f"RMSE {res['drift']['rmse'][k]:.2f} mean error {res['drift']['mean_error'][k]}")
            print(res['runs'], 'runs', res['from'], '..', res['to'])
        else:
            print(__doc__)
    except Exception:
        traceback.print_exc()
        sys.exit(1)
