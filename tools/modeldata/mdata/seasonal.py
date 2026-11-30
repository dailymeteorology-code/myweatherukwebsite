"""MWUK Long Range (30 Nov 2026, at the user's request): the likelihood of a cold, dry, calm (or mild, wet,
windy) month and season for the UK and Europe, like the Met Office's 3-month outlook.

    python -m mdata.seasonal          -> D:/MyWeatherUK-data/modeldata/seasonal.json (and into longrange.json)

How it works
------------
Categories are the Met Office's: the lowest fifth of the 1991-2020 climate (cold, dry, calm), the middle
three fifths (near average) and the highest fifth (mild, wet, windy). So "normal" is 20 % / 60 % / 20 %, and a
forecast reads as so many times the normal chance.

The members (every one is an anomaly against that model's own climate, so its biases are taken out):
  NMME        the North American Multi-Model Ensemble's newest monthly run (issued about the 8th): CFSv2, CanESM5,
              GEM5.2-NEMO, NCAR CESM1, NASA GEOS and whichever others are current, every member, temperature and
              precipitation, nine months ahead (NOAA CPC, keyless)
  CFSv2 now   NOAA's CFSv2 runs four times a day to nine months: its runs of the past week (a lagged ensemble, the
              newer weighted more), temperature and precipitation against the CFSv2 climate NMME publishes, and the
              wind (850 hPa, where the reanalyses agree) against the observed climate (NOAA via AWS, keyless)
The observed climate (what "normal" and "a fifth" mean at each place), 1991-2020, linear trend taken out:
  temperature   GHCN-CAMS 0.5 degree (land)          precipitation   GPCP 2.5 degree
  wind          NCEP/NCAR reanalysis 850 hPa         (all NOAA PSL, keyless, over OPeNDAP, read once and kept)
Each member is standardised by the observed spread of a month (or a 3-month season), dressed with a small
spread for model error, and the members' categories averaged (each model one vote, CFSv2's runs one between
them). Long-range forecasts are over-confident as they come, so each is then drawn part way back to the normal
chance by how skilful such forecasts have been over Europe (reliability weights below, from published
verification of seasonal systems: temperature most, wind least).
"""
from __future__ import annotations

import base64
import concurrent.futures as cf
import io
import json
import logging
import sys
import tempfile
import threading
import time
import traceback
import urllib.request
import warnings
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import numpy as np

from .common import DATA, write_json

OUT = DATA / 'seasonal.json'
CACHE = DATA / 'seasonal'
NMME = 'https://ftp.cpc.ncep.noaa.gov/NMME/realtime_anom'
CFS = 'https://noaa-cfs-pds.s3.amazonaws.com'
PSL = 'https://psl.noaa.gov/thredds/dodsC/Datasets'
UA = {'User-Agent': 'Mozilla/5.0 (MyWeatherUK long range)'}

# the map: Europe and the eastern Atlantic, 1 degree (centres)
LON = np.arange(-25.0, 45.0 + 0.5, 1.0)
LAT = np.arange(72.0, 34.0 - 0.5, -1.0)
NX, NY = len(LON), len(LAT)
Z20 = 0.8416                                    # the 20th / 80th percentile of a normal distribution, in SDs
DRESS = 0.45                                    # each member's own spread (model error), in climate SDs
# reliability: how far a raw forecast is believed (the rest is the normal chance), by variable and period
TRUST = {('t', 1): 0.70, ('t', 3): 0.62, ('p', 1): 0.45, ('p', 3): 0.38, ('w', 1): 0.40, ('w', 3): 0.32}
NMME_MODELS = ['CFSv2', 'CanESM5', 'GEM5.2_NEMO', 'NCAR_CESM1', 'NASA_GEOS5v2', 'GFDL_SPEAR', 'NCAR_CCSM4', 'GEM5_NEMO']
CFS_DAYS = 7                                    # CFSv2 runs from the past week
log = logging.getLogger('seasonal')


def _get(url, rng=None, tries=4, timeout=180):
    last = None
    for i in range(tries):
        h = dict(UA)
        if rng:
            h['Range'] = f'bytes={rng[0]}-{"" if rng[1] is None else rng[1]}'
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=timeout) as r:
                return r.read()
        except Exception as e:                       # noqa: BLE001
            last = e
            if getattr(e, 'code', None) == 404:
                break
            time.sleep(2 + 3 * i)
    raise last


# ── the observed climate ──────────────────────────────────────────────────────────────────────────────
def _to_grid(lat, lon, field):
    """A regular lat/lon field (any order, 0..360 or -180..180) -> this module's grid, bilinear."""
    from scipy.interpolate import RegularGridInterpolator
    lat = np.asarray(lat, float)
    lon = np.asarray(lon, float) % 360
    lo = np.argsort(lon)
    lon, field = lon[lo], field[..., lo]
    lon = np.concatenate([lon[-1:] - 360, lon, lon[:1] + 360])
    field = np.concatenate([field[..., -1:], field, field[..., :1]], axis=-1)
    if lat[0] > lat[-1]:
        lat, field = lat[::-1], field[..., ::-1, :]
    gy, gx = np.meshgrid(LAT, LON % 360, indexing='ij')
    pts = np.stack([gy.ravel(), gx.ravel()], -1)
    flat = field.reshape(-1, len(lat), len(lon))
    out = np.empty((flat.shape[0], NY, NX), np.float32)
    for k in range(flat.shape[0]):
        f = RegularGridInterpolator((lat, lon), flat[k], bounds_error=False, fill_value=np.nan)
        out[k] = f(pts).reshape(NY, NX)
    return out.reshape(field.shape[:-2] + (NY, NX))


def _monthly(url, var, level=None):
    """1991-2020 monthly means of a PSL dataset on this grid: [30 years, 12 months, NY, NX] (each kept once
    read, and tried again when PSL's server drops a request)."""
    f = CACHE / f'obs_{var}{"" if level is None else level}.npy'
    if f.exists():
        return np.load(f)
    last = None
    for i in range(5):
        try:
            out = _monthly_read(url, var, level)
            CACHE.mkdir(parents=True, exist_ok=True)
            np.save(f, out)
            return out
        except OSError as e:
            last = e
            time.sleep(10 + 20 * i)
    raise last


def _monthly_read(url, var, level=None):
    import netCDF4 as nc
    d = nc.Dataset(url)
    t = nc.num2date(d['time'][:], d['time'].units, only_use_cftime_datetimes=False)
    years = np.array([x.year for x in t])
    i0, i1 = int(np.argmax(years == 1991)), int(np.nonzero(years == 2020)[0][-1]) + 1
    lat, lon = d['lat'][:], d['lon'][:]
    # the box with a margin, both sides of 0 degrees
    jy = np.nonzero((lat >= LAT[-1] - 3) & (lat <= LAT[0] + 3))[0]
    lon360 = np.asarray(lon) % 360
    ix = np.nonzero((lon360 >= (LON[0] - 3) % 360) | (lon360 <= LON[-1] + 3))[0]
    v = d[var]
    parts = []
    for a, b in _runs(ix):
        chunks = []
        for c0 in range(i0, i1, 60):                  # five years a request: PSL cuts long answers short
            sl = (slice(c0, min(i1, c0 + 60)),) + ((level,) if level is not None else ()) + (slice(jy[0], jy[-1] + 1), slice(a, b + 1))
            chunks.append(np.ma.filled(v[sl].astype(np.float64), np.nan))
        parts.append(np.concatenate(chunks, 0))
    raw = np.concatenate(parts, axis=-1)
    # a cut-short answer comes back as all missing: refuse it rather than keep a hole (30 Nov 2026)
    per_month = np.isfinite(raw).reshape(raw.shape[0], -1).mean(1)
    if per_month.min() < 0.5 * per_month.max() or per_month.max() == 0:
        raise OSError(f'{var}: an incomplete answer from PSL')
    lons = np.concatenate([np.asarray(lon)[a:b + 1] for a, b in _runs(ix)])
    g = _to_grid(np.asarray(lat)[jy], lons, raw)
    return g.reshape(30, 12, NY, NX)


def _runs(ix):
    """Index runs [(a, b), ...] of a sorted index array (the box either side of the date line of 0 degrees)."""
    out, a = [], ix[0]
    for p, q in zip(ix[:-1], ix[1:]):
        if q != p + 1:
            out.append((a, p))
            a = q
    out.append((a, ix[-1]))
    return out


def _stats(x):
    """[30, 12, ny, nx] -> mean, SD of a month, mean and SD of the 3 months from each month (detrended)."""
    yrs = np.arange(30.0) - 14.5
    def detr(a):                                  # a: [30, ny, nx]
        m = np.nanmean(a, 0)
        b = np.nansum((a - m) * yrs[:, None, None], 0) / np.sum(yrs ** 2)
        return a - b * yrs[:, None, None], m
    mean1, sd1, mean3, sd3 = (np.zeros((12, NY, NX), np.float32) for _ in range(4))
    flat = x.reshape(360, NY, NX)                  # months in order, 1991-01 .. 2020-12
    for m in range(12):
        a, mu = detr(x[:, m])
        mean1[m], sd1[m] = mu, np.nanstd(a, 0, ddof=1)
        ys = [y for y in range(30) if y * 12 + m + 3 <= 360]          # Nov and Dec starts: 29 seasons
        s = np.stack([flat[y * 12 + m: y * 12 + m + 3].mean(0) for y in ys])
        yy = np.asarray(ys, float) - np.mean(ys)
        mu3 = np.nanmean(s, 0)
        b = np.nansum((s - mu3) * yy[:, None, None], 0) / np.sum(yy ** 2)
        mean3[m], sd3[m] = mu3, np.nanstd(s - b * yy[:, None, None], 0, ddof=1)
    return mean1, sd1, mean3, sd3


def climate():
    f = CACHE / 'climate.npz'
    if f.exists():
        return dict(np.load(f))
    log.warning('seasonal: reading the 1991-2020 climate (once)')
    t = _monthly(f'{PSL}/ghcncams/air.mon.mean.nc', 'air')                       # K or degC: only differences used
    land = np.isfinite(t).all((0, 1)).astype(np.float32)
    p = _monthly(f'{PSL}/gpcp/precip.mon.mean.nc', 'precip')                     # mm/day
    u = _monthly(f'{PSL}/ncep.reanalysis.derived/pressure/uwnd.mon.mean.nc', 'uwnd', level=2)   # 850 hPa
    v = _monthly(f'{PSL}/ncep.reanalysis.derived/pressure/vwnd.mon.mean.nc', 'vwnd', level=2)
    w = np.hypot(u, v)
    out = {'land': land}
    for k, x in (('t', t), ('p', p), ('w', w)):
        m1, s1, m3, s3 = _stats(x)
        out.update({f'{k}_m1': m1, f'{k}_s1': s1, f'{k}_m3': m3, f'{k}_s3': s3})
    CACHE.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(f, **out)
    return out


# ── NMME: every member of every current model ───────────────────────────────────────────────────────
def _listing(url):
    import re
    try:
        return re.findall(r'href="([^"?/][^"]*)"', _get(url, timeout=60).decode('utf-8', 'replace'))
    except Exception:                                 # noqa: BLE001
        return []


def nmme_init():
    inits = sorted(x.rstrip('/') for x in _listing(f'{NMME}/ENSMEAN/') if x[:2] == '20')
    return inits[-1] if inits else None


def _months_since_1960(v):
    return int(round(float(v)))                    # NMME's "months since 1960-01-02": 0 = Jan 1960


def nmme(init):
    """-> {model: {'t': [mem, target, ny, nx], 'p': ..., 'targets': [month index]}} (cached for the init)."""
    import netCDF4 as nc
    f = CACHE / f'nmme_{init}.npz'
    if f.exists():
        z = dict(np.load(f, allow_pickle=True))
        return z['models'].item()
    ym = init[:6]
    models = {}
    for m in NMME_MODELS:
        got = {}
        for var, key in (('tmp2m', 't'), ('prate', 'p')):
            url = f'{NMME}/{m}/{init}/{m}.{var}.{ym}.anom.nc'
            try:
                raw = _get(url, timeout=600)
            except Exception:                           # noqa: BLE001  (a model late this month)
                break
            with tempfile.NamedTemporaryFile(suffix='.nc', delete=False) as tf:
                tf.write(raw)
                path = tf.name
            try:
                d = nc.Dataset(path)
                a = np.ma.filled(d['fcst'][:].astype(np.float64), np.nan)      # [mem, target, lat, lon]
                if key == 'p' and np.nanmax(np.abs(a)) < 0.1:                     # kg m-2 s-1 -> mm/day
                    a = a * 86400.0
                got[key] = _to_grid(d['lat'][:], d['lon'][:], a).astype(np.float32)
                got['targets'] = [_months_since_1960(x) for x in d['target'][:]]
                d.close()
            finally:
                Path(path).unlink(missing_ok=True)
        if 't' in got and 'p' in got:
            models[m] = got
            log.warning(f'seasonal: NMME {m} {got["t"].shape[0]} members')
    # the CFSv2 climate (forecast minus anomaly) for each target month, for the fresh CFSv2 runs
    clim = {}
    for var, key in (('tmp2m', 't'), ('prate', 'p')):
        try:
            fs, an = (f'{NMME}/ENSMEAN/{init}/CFSv2.{var}.{ym}.ENSMEAN.{kind}.nc' for kind in ('fcst', 'anom'))
            arrs = []
            for url in (fs, an):
                with tempfile.NamedTemporaryFile(suffix='.nc', delete=False) as tf:
                    tf.write(_get(url, timeout=300))
                    path = tf.name
                d = nc.Dataset(path)
                a = np.ma.filled(d['fcst'][:].astype(np.float64), np.nan)
                a = a.reshape((-1,) + a.shape[-3:])[0] if a.ndim == 4 else a
                arrs.append((a, d['lat'][:], d['lon'][:], [_months_since_1960(x) for x in d['target'][:]]))
                d.close()
                Path(path).unlink(missing_ok=True)
            c = arrs[0][0] - arrs[1][0]
            if key == 'p' and np.nanmax(np.abs(c)) < 0.1:
                c = c * 86400.0
            clim[key] = (_to_grid(arrs[0][1], arrs[0][2], c).astype(np.float32), arrs[0][3])
        except Exception as e:                           # noqa: BLE001
            log.warning(f'seasonal: no CFSv2 climate {key}: {e}')
    models['_cfs_clim'] = clim
    CACHE.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(f, models=np.array(models, dtype=object))
    for old in CACHE.glob('nmme_*.npz'):
        if old != f:
            old.unlink(missing_ok=True)
    return models


# ── CFSv2: the past week's runs ──────────────────────────────────────────────────────────────────────
_ec = threading.Lock()


def _decode(msg):
    import eccodes
    with _ec:
        h = eccodes.codes_new_from_message(msg)
        try:
            lats = np.asarray(eccodes.codes_get_array(h, 'distinctLatitudes'), float)
            ni = eccodes.codes_get(h, 'Ni')
            lon0 = eccodes.codes_get(h, 'longitudeOfFirstGridPointInDegrees')
            di = 360.0 / ni
            vals = eccodes.codes_get_values(h).reshape(len(lats), ni)
            if eccodes.codes_get(h, 'latitudeOfFirstGridPointInDegrees') > eccodes.codes_get(h, 'latitudeOfLastGridPointInDegrees'):
                lats = np.sort(lats)[::-1]
        finally:
            eccodes.codes_release(h)
    return vals, lats, lon0 + di * np.arange(ni)


def _decode_all(msg):
    """Every field in a GRIB message (CFSv2 keeps u and v as two fields of one message) -> [(vals, lats, lons)]."""
    import eccodes
    out = []
    with _ec:
        eccodes.codes_grib_multi_support_on()
        (CACHE / 'tmp').mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(suffix='.grb2', delete=False, dir=CACHE / 'tmp') as tf:
            tf.write(msg)
            path = tf.name
        try:
            with open(path, 'rb') as fh:
                while True:
                    h = eccodes.codes_grib_new_from_file(fh)
                    if h is None:
                        break
                    try:
                        lats = np.asarray(eccodes.codes_get_array(h, 'distinctLatitudes'), float)
                        ni = eccodes.codes_get(h, 'Ni')
                        lon0 = eccodes.codes_get(h, 'longitudeOfFirstGridPointInDegrees')
                        vals = eccodes.codes_get_values(h).reshape(len(lats), ni)
                        if eccodes.codes_get(h, 'latitudeOfFirstGridPointInDegrees') > eccodes.codes_get(h, 'latitudeOfLastGridPointInDegrees'):
                            lats = np.sort(lats)[::-1]
                        out.append((vals, lats, lon0 + (360.0 / ni) * np.arange(ni)))
                    finally:
                        eccodes.codes_release(h)
        finally:
            eccodes.codes_grib_multi_support_off()
            try:
                Path(path).unlink(missing_ok=True)
            except OSError:                               # Windows may still hold it a moment: the next run's tidy-up
                pass
    return out


def _fields(url, wants):
    """{name: field on this grid} for the .idx lines containing each `wants` pattern. A line numbered "36.2"
    is the second field of message 36: the message runs to the next line with a LATER offset."""
    lines = _get(url + '.idx', timeout=60).decode().splitlines()
    out = {}
    for name, pat in wants.items():
        for i, ln in enumerate(lines):
            if pat in ln:
                num, off = ln.split(':')[0], int(ln.split(':')[1])
                sub = int(num.split('.')[1]) - 1 if '.' in num else 0
                b = next((int(x.split(':')[1]) - 1 for x in lines[i + 1:] if int(x.split(':')[1]) > off), None)
                fields = _decode_all(_get(url, (off, b)))
                vals, lats, lons = fields[min(sub, len(fields) - 1)]
                out[name] = _to_grid(lats, lons, vals[None])[0]
                break
    return out


def cfs_run(run, months):
    """One CFSv2 run (datetime) -> {ym: {'t', 'p', 'w'}} for the target months it reaches (cached)."""
    tag = run.strftime('%Y%m%d%H')
    f = CACHE / 'cfs' / f'{tag}.npz'
    have = {}
    if f.exists():
        have = dict(np.load(f, allow_pickle=True))['d'].item()
    need = [ym for ym in months if ym not in have]
    if not need:
        return {ym: have[ym] for ym in months}
    base = f'{CFS}/cfs.{run:%Y%m%d}/{run:%H}/monthly_grib_01'
    for ym in need:
        try:
            fl = _fields(f'{base}/flxf.01.{tag}.{ym}.avrg.grib.grb2', {'t': ':TMP:2 m above ground:', 'p': ':PRATE:surface:'})
            pg = _fields(f'{base}/pgbf.01.{tag}.{ym}.avrg.grib.grb2', {'u': ':UGRD:850 mb:', 'v': ':VGRD:850 mb:'})
            if 't' in fl and 'p' in fl and 'u' in pg and 'v' in pg:
                have[ym] = {'t': fl['t'].astype(np.float32), 'p': (fl['p'] * 86400.0).astype(np.float32),
                            'w': np.hypot(pg['u'], pg['v']).astype(np.float32)}
        except Exception as e:                           # noqa: BLE001  (not up yet, or gone)
            log.warning(f'seasonal: CFSv2 {tag} {ym}: {type(e).__name__}')
    (CACHE / 'cfs').mkdir(parents=True, exist_ok=True)
    np.savez_compressed(f, d=np.array(have, dtype=object))
    return {ym: have[ym] for ym in months if ym in have}


def cfs(months, now):
    for old in (CACHE / 'tmp').glob('*.grb2'):
        try:
            old.unlink()
        except OSError:
            pass
    runs = []
    for d in range(CFS_DAYS + 1):
        day = (now - timedelta(days=d)).replace(hour=0, minute=0, second=0, microsecond=0)
        for hh in (18, 12, 6, 0):
            r = day.replace(hour=hh)
            if r < now - timedelta(hours=10):           # a run's monthly files are up about 8 h after it
                runs.append(r)
    runs = runs[:CFS_DAYS * 4]
    out = {}
    with cf.ThreadPoolExecutor(6) as ex:
        for r, got in zip(runs, ex.map(lambda r: cfs_run(r, months), runs)):
            if all(ym in got for ym in months):
                out[r] = got
    for old in (CACHE / 'cfs').glob('*.npz'):                 # keep a fortnight
        try:
            if datetime.strptime(old.stem, '%Y%m%d%H').replace(tzinfo=timezone.utc) < now - timedelta(days=14):
                old.unlink()
        except Exception:                                  # noqa: BLE001
            pass
    return out


# ── the categories ───────────────────────────────────────────────────────────────────────────────────
def _phi(x):
    from scipy.special import ndtr
    return ndtr(x)


def categories(z, weights):
    """z: [members, ny, nx] standardised anomalies; weights: [members] -> (P low, P high) raw, dressed."""
    w = np.asarray(weights, float)[:, None, None]
    w = w / w.sum()
    s = DRESS
    # dressing widens the spread (members ~N(0, 1) with no signal, plus s): the thresholds widen with it,
    # so an ensemble with no signal gives the normal chance back
    k = np.sqrt(1 + s * s)
    lo2 = (w * _phi((-Z20 * k - z) / s)).sum(0)
    hi2 = (w * (1 - _phi((Z20 * k - z) / s))).sum(0)
    return lo2, hi2


def _ym(y, m):
    y += (m - 1) // 12
    m = (m - 1) % 12 + 1
    return f'{y:04d}{m:02d}'


def periods(today):
    """The month ahead and the three months ahead: from the 1st of next month (from the 8th onwards; before
    that, the month we are in)."""
    y, m = today.year, today.month
    start = m if today.day < 8 else m + 1
    first = _ym(y, start)
    three = [_ym(y, start + k) for k in range(3)]
    return first, three


def _enc(a, lo, hi):
    """A grid -> base64 of bytes (0-250 across lo..hi; 255 = none), rows north to south."""
    q = np.where(np.isfinite(a), np.clip(np.round((a - lo) / (hi - lo) * 250), 0, 250), 255).astype(np.uint8)
    return base64.b64encode(q.tobytes()).decode()


def run():
    logging.disable(logging.NOTSET)
    t0 = time.time()
    now = datetime.now(timezone.utc)
    clim = climate()
    first, three = periods(now.date())
    months = sorted(set([first] + three))
    init = nmme_init()
    nm = nmme(init) if init else {}
    cclim = nm.pop('_cfs_clim', {})
    runs = cfs(months, now)
    month_idx = lambda ym: (int(ym[:4]) - 1960) * 12 + int(ym[4:]) - 1           # noqa: E731

    def members(var, yms):
        """Standardised anomalies of every member for the mean over months `yms`, and their weights."""
        n = len(yms)
        m0 = int(yms[0][4:]) - 1
        sd = clim[f'{var}_s1'][m0] if n == 1 else clim[f'{var}_s3'][m0]
        mu = clim[f'{var}_m1'][m0] if n == 1 else clim[f'{var}_m3'][m0]
        zs, ws, srcs = [], [], []
        if var != 'w':
            for name, mod in nm.items():
                tg = mod['targets']
                ks = [tg.index(month_idx(ym)) for ym in yms if month_idx(ym) in tg]
                if len(ks) != n:
                    continue
                a = mod[var][:, ks].mean(1)                     # [mem, ny, nx]
                a = a[np.isfinite(a).reshape(a.shape[0], -1).any(1)]
                if not len(a):
                    continue
                zs.append(a / sd)
                ws.append(np.full(len(a), 1.0 / len(a)))
                srcs.append({'name': name.replace('_', ' '), 'members': int(len(a)), 'mean': a.mean(0)})
        # CFSv2's runs of the past week: one model's vote, the newer runs counting more
        cz, cw = [], []
        for r, got in sorted(runs.items(), reverse=True):
            if var == 'w':
                a = np.mean([got[ym]['w'] - clim['w_m1'][int(ym[4:]) - 1] for ym in yms], 0)
            else:
                c, tg = cclim.get(var, (None, None))
                if c is None or any(month_idx(ym) not in tg for ym in yms):
                    continue
                a = np.mean([got[ym][var] - c[tg.index(month_idx(ym))] for ym in yms], 0)
            cz.append(a / sd)
            cw.append(np.exp(-(now - r).total_seconds() / 86400 / 3.5))
        if cz and var == 'w':
            # CFSv2's winds against the reanalysis climate: any offset over the whole map (Iceland to the
            # Sahara, the Azores to the Urals) is the two models' difference, not weather, so it is taken out;
            # the pattern (stormier north, quieter south...) stays
            cz = np.stack(cz)
            wts = np.cos(np.radians(LAT))[:, None] * np.ones((1, NX))
            off = np.nansum(np.nanmean(cz, 0) * wts) / np.nansum(wts * np.isfinite(np.nanmean(cz, 0)))
            cz = list(cz - off)
        if cz:
            cw = np.asarray(cw) / np.sum(cw)
            zs.append(np.stack(cz))
            ws.append(cw)
            srcs.append({'name': 'CFSv2 (past week)', 'members': len(cz), 'mean': (np.stack(cz) * sd * cw[:, None, None]).sum(0)})
        if not zs:
            return None
        return np.concatenate(zs), np.concatenate(ws), srcs, sd, mu

    out_periods = []
    land = clim['land']
    def one(var, yms, label):
        got = members(var, yms)
        if got is None:
            return None
        z, w, srcs, sd, mu = got
        lo, hi = categories(z, w)
        tw = TRUST[(var, 1 if len(yms) == 1 else 3)]
        lo = tw * lo + (1 - tw) * 0.2
        hi = tw * hi + (1 - tw) * 0.2
        anom = (z * sd * (w / w.sum())[:, None, None]).sum(0)
        # agreement: the sources leaning the same way as the blend (by their means)
        sign = np.sign(hi - lo)
        agree = np.mean([np.sign(s['mean']) == sign for s in srcs], 0)
        rec = {'var': var, 'lo': _enc(lo * 100, 0, 100), 'hi': _enc(hi * 100, 0, 100), 'agree': _enc(agree * 100, 0, 100),
               'sources': [{'name': s['name'], 'members': s['members']} for s in srcs], 'trust': tw}
        if var == 'p':
            pct = np.where(mu > 0.05, 100 * anom / np.maximum(mu, 0.05), np.nan)
            rec['anom'] = _enc(np.clip(pct, -100, 150), -100, 150)
            rec['anom_range'] = [-100, 150]
        elif var == 't':
            rec['anom'] = _enc(np.clip(anom, -5, 5), -5, 5)
            rec['anom_range'] = [-5, 5]
        else:
            rec['anom'] = _enc(np.clip(anom, -4, 4), -4, 4)
            rec['anom_range'] = [-4, 4]
        return rec

    for key, yms in (('month', [first]), ('season', three)):
        p = {'key': key, 'months': yms, 'vars': {}}
        for var in ('t', 'p', 'w'):
            r = one(var, yms, key)
            if r:
                p['vars'][var] = r
        out_periods.append(p)
    # each of the three months on its own, for the month-by-month view
    by_month = []
    for ym in three:
        p = {'key': ym, 'months': [ym], 'vars': {}}
        for var in ('t', 'p', 'w'):
            r = one(var, [ym], ym)
            if r:
                p['vars'][var] = {k: r[k] for k in ('lo', 'hi', 'anom', 'anom_range')}
        by_month.append(p)
    nm_names = [k for k in nm]
    out = {
        'updated': now.isoformat(timespec='seconds'),
        'grid': {'lon0': float(LON[0]), 'lat0': float(LAT[0]), 'd': 1.0, 'nx': NX, 'ny': NY, 'scale': 250, 'none': 255},
        'land': _enc(land * 100, 0, 100),
        'nmme': {'init': init, 'models': nm_names},
        'cfs': {'runs': len(runs), 'newest': max(runs).isoformat(timespec='hours') if runs else None},
        'normal': '1991-2020',
        'categories': {'low': 20, 'mid': 60, 'high': 20},
        'periods': out_periods,
        'months': by_month,
        'seconds': round(time.time() - t0, 1),
    }
    write_json(OUT, out)
    print(f"seasonal: NMME {init} {nm_names}, CFSv2 {len(runs)} runs, months {first} / {'-'.join(three)}, {out['seconds']} s")
    return out


if __name__ == '__main__':
    warnings.filterwarnings('ignore')
    try:
        run()
    except Exception:
        traceback.print_exc()
        sys.exit(1)
