"""MWUK Long Range calibration from past forecasts (10 Dec 2026, the 1.10 update: "much much much more accurate").

    python -m mdata.lr_hindcast fetch     every past NMME forecast CPC keeps (Aug 2011 on), Europe only (once, on the PC)
    python -m mdata.lr_hindcast obs       the observed months 1991 to now (GHCN-CAMS, GPCP), on the seasonal grid
    python -m mdata.lr_hindcast fit       fit, cross-validate, write mdata/lr_calibration.json (small; committed)

Why this file exists
--------------------
Until now the chances were drawn back to normal by fixed, hand-set weights. Here they are fitted to how the same
models have actually done. The true NMME hindcasts (1991-2020 re-forecasts) sit behind a sign-in at IRI now, so the
record used is the open one: CPC's archive of every REAL-TIME NMME forecast since August 2011 (ftp.cpc.ncep.noaa.gov/
NMME/realtime_anom/ENSMEAN, each model's ensemble mean anomaly, keyless). 15 years of genuine forecasts, nothing
re-run with hindsight, verified against what happened (GHCN-CAMS temperature, GPCP precipitation, NOAA PSL).

Only the part of each file that is needed is read: CPC's NetCDF files are classic NetCDF, so the Europe rows of the
three target months (1, 2 and 3 months on) come by byte range, 170 kB of a 2.3 MB file; the old GRIB files are small.

The model (per variable, per period, per place and season):
    y   the observed month (or 3-month mean) as a standardised anomaly against 1991-2020: temperature as it is,
        precipitation through a square root first (monthly totals are skewed; the root makes them near normal,
        so "the lowest fifth" is the same as below -0.84 standard deviations)
    x   the models' forecast: each model family's ensemble-mean anomaly in observed standard deviations, the
        families averaged with weights from their own record (skill squared over error, shrunk towards equal)
    trend  the observed linear trend 1991 to now at that place and season (the world has warmed since 1991-2020,
        which is most of the skill there is for temperature)
    y = trend(year) + c + b x + error,  error ~ N(0, s)   fitted on every forecast in a 3-month window of target
        months and a 5 x 5 degree neighbourhood (thousands of cases), then smoothed
The chance of each category is then the share of that normal distribution below the lowest fifth or above the
highest. With no signal (b = 0) this is the climate shifted by the trend, never more confident than the record
justifies: s is the spread of the real errors.
Checked by leaving each year out in turn (the fit made without it, then tried on it), and compared with the old
method on the same forecasts. Results are written into the JSON and shown on the page.
"""
from __future__ import annotations

import concurrent.futures as cf
import json
import re
import struct
import sys
import time
import traceback
import urllib.request
import warnings
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from .common import DATA
from .lr_psl import is_down, note_down
from . import seasonal as S

HC = DATA / 'seasonal' / 'hindcast'
ENSMEAN = 'https://ftp.cpc.ncep.noaa.gov/NMME/realtime_anom/ENSMEAN'
CAL = Path(__file__).resolve().parent / 'lr_calibration.json'
UA = {'User-Agent': 'Mozilla/5.0 (MyWeatherUK long range)'}
LEADS = (1, 2, 3)                          # target months 1, 2 and 3 after the start month (lead 1.5, 2.5, 3.5)
SKIP = ('ENSMEAN', 'NMME', 'CFSv1', 'ECHAMA', 'ECHAMF')
# model -> family: one vote each, and their record carries over from one version to the next
FAMILY = {
    'CFSv2': 'NCEP', 'CMC1': 'CMC', 'CMC2': 'CMC', 'CanCM4i': 'CMC', 'GEM_NEMO': 'CMC', 'GEM5_NEMO': 'CMC',
    'GEM5.2_NEMO': 'CMC', 'CanESM5': 'CMC', 'GFDL': 'GFDL', 'GFDL_FLOR': 'GFDL', 'GFDL_SPEAR': 'GFDL',
    'NASA': 'NASA', 'NASA_GEOS5v2': 'NASA', 'NCAR': 'NCAR', 'NCAR_CCSM4': 'NCAR', 'NCAR_CESM': 'NCAR',
    'NCAR_CESM1': 'NCAR',
}
# the Canadian pair is two models: their own families (each one vote), as NMME counts them
FAMILY.update({'CMC1': 'CMC1', 'CanCM4i': 'CMC1', 'CanESM5': 'CMC1', 'CMC2': 'CMC2', 'GEM_NEMO': 'CMC2',
               'GEM5_NEMO': 'CMC2', 'GEM5.2_NEMO': 'CMC2'})
UK_BOX = (49.5, 61.0, -8.5, 2.0)            # lat0, lat1, lon0, lon1: the UK's land cells for the scores


def log(*a):
    print(*a, flush=True)


def _get(url, rng=None, tries=5, timeout=120):
    last = None
    if is_down(url):                                           # it left every try unanswered a short while ago
        tries, timeout = 1, min(timeout, 20)
    for i in range(tries):
        h = dict(UA)
        if rng:
            h['Range'] = f'bytes={rng[0]}-{rng[1]}'
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=timeout) as r:
                return r.read()
        except Exception as e:                                 # noqa: BLE001
            last = e
            if getattr(e, 'code', None) == 404:
                break
            time.sleep(2 + 4 * i)
    note_down(url, last)
    raise last


# ── a classic NetCDF file's layout, from its first bytes ─────────────────────────────────────────────
def _nc3_layout(head):
    """-> ({dim: len}, {var: (dims, nc_type, begin)}) of a CDF-1/CDF-2 file's header."""
    if head[:3] != b'CDF':
        raise ValueError('not classic NetCDF')
    ver = head[3]
    p = [8]

    def u32():
        v = struct.unpack('>I', head[p[0]:p[0] + 4])[0]
        p[0] += 4
        return v

    def name():
        n = u32()
        s = head[p[0]:p[0] + n].decode()
        p[0] += (n + 3) // 4 * 4
        return s

    size = {1: 1, 2: 1, 3: 2, 4: 4, 5: 4, 6: 8}

    def atts():
        tag, n = u32(), u32()
        for _ in range(n if tag else 0):
            name()
            t, k = u32(), u32()
            p[0] += (k * size[t] + 3) // 4 * 4

    tag, n = u32(), u32()
    dims, order = {}, []
    for _ in range(n if tag else 0):
        nm = name()
        dims[nm] = u32()
        order.append(nm)
    atts()
    tag, n = u32(), u32()
    vs = {}
    for _ in range(n if tag else 0):
        nm = name()
        k = u32()
        ids = [u32() for _ in range(k)]
        atts()
        t = u32()
        u32()                                                      # vsize
        begin = struct.unpack('>Q' if ver == 2 else '>I', head[p[0]:p[0] + (8 if ver == 2 else 4)])[0]
        p[0] += 8 if ver == 2 else 4
        vs[nm] = ([order[i] for i in ids], t, begin)
    return dims, vs


def _nc_crop(url):
    """The Europe rows of target months 1-3 of a CPC NetCDF anomaly file -> [3, rows, 360], its lats (row order)."""
    head = _get(url, (0, 8191))
    dims, vs = _nc3_layout(head)
    vd, t, begin = vs['fcst']
    if vd[-2:] != ['lat', 'lon'] or t != 5:
        raise ValueError(f'unexpected layout {vd} {t}')
    nlat, nlon = dims['lat'], dims['lon']
    # the latitudes: a small read of their own
    lat_d, lt, lb = vs['lat']
    lat = np.frombuffer(_get(url, (lb, lb + 4 * nlat - 1)), '>f4').astype(float)
    rows = np.nonzero((lat >= S.LAT[-1] - 2) & (lat <= S.LAT[0] + 2))[0]
    r0, r1 = int(rows[0]), int(rows[-1]) + 1
    lon_d, _, lob = vs['lon']
    lon = np.frombuffer(_get(url, (lob, lob + 4 * nlon - 1)), '>f4').astype(float)
    out = []
    for k in LEADS:
        if k >= dims[vd[0]]:
            raise ValueError('too few target months')
        off = begin + 4 * (k * nlat * nlon + r0 * nlon)
        out.append(np.frombuffer(_get(url, (off, off + 4 * (r1 - r0) * nlon - 1)), '>f4').reshape(r1 - r0, nlon))
    a = np.stack(out).astype(np.float64)
    a[np.abs(a) > 1e20] = np.nan
    return a, lat[r0:r1], lon


def _grb_crop(url):
    import eccodes
    raw = _get(url, timeout=300)
    (HC / 'tmp').mkdir(parents=True, exist_ok=True)
    f = HC / 'tmp' / url.split('/')[-1]
    f.write_bytes(raw)
    out, lat, lon = {}, None, None
    try:
        with open(f, 'rb') as fh:
            while True:
                h = eccodes.codes_grib_new_from_file(fh)
                if h is None:
                    break
                try:
                    k = int(eccodes.codes_get(h, 'P1'))                 # months from the start month
                    if k in LEADS and k not in out:
                        ni, nj = eccodes.codes_get(h, 'Ni'), eccodes.codes_get(h, 'Nj')
                        v = eccodes.codes_get_values(h).reshape(nj, ni)
                        la0, la1 = eccodes.codes_get(h, 'latitudeOfFirstGridPointInDegrees'), eccodes.codes_get(h, 'latitudeOfLastGridPointInDegrees')
                        lat = np.linspace(la0, la1, nj)
                        lon = eccodes.codes_get(h, 'longitudeOfFirstGridPointInDegrees') + (360.0 / ni) * np.arange(ni)
                        miss = eccodes.codes_get(h, 'missingValue')
                        v = np.where(v == miss, np.nan, v)
                        out[k] = v
                finally:
                    eccodes.codes_release(h)
    finally:
        try:
            f.unlink()
        except OSError:
            pass
    if len(out) != len(LEADS):
        raise ValueError(f'{url}: {sorted(out)}')
    return np.stack([out[k] for k in LEADS]), lat, lon


def _files(init, names):
    """{model: {var: url}} for one start month, the NetCDF where there is one."""
    got = {}
    for f in names:
        m = re.match(r'^([A-Za-z0-9_.]+)\.(tmp2m|prate)\.\d{6}\.ENSMEAN\.anom\.nc$', f)
        if m:
            got.setdefault(m.group(1), {})[m.group(2)] = ('nc', f'{ENSMEAN}/{init}/{f}')
    for f in names:
        m = re.match(r'^(tmp2m|prate)\.\d{10}\.([A-Za-z0-9_]+)\.ensmean\.anom\.1x1\.grb$', f)
        if m and m.group(1) not in got.get(m.group(2), {}):
            got.setdefault(m.group(2), {})[m.group(1)] = ('grb', f'{ENSMEAN}/{init}/{f}')
    return {k: v for k, v in got.items() if k not in SKIP and k in FAMILY and len(v) == 2}


def fetch(workers=6):
    HC.mkdir(parents=True, exist_ok=True)
    inits = sorted(x for x in re.findall(r'href="(\d{10})/"', _get(ENSMEAN + '/').decode()))
    log(f'{len(inits)} start months, {inits[0]} .. {inits[-1]}')

    def one(init):
        f = HC / f'{init}.npz'
        if f.exists():
            return init, 'kept'
        names = re.findall(r'href="([^"/?][^"]*)"', _get(f'{ENSMEAN}/{init}/').decode())
        files = _files(init, names)
        out = {}
        for model, vv in files.items():
            rec = {}
            try:
                for var, (kind, url) in vv.items():
                    a, lat, lon = (_nc_crop if kind == 'nc' else _grb_crop)(url)
                    if var == 'prate' and np.nanmax(np.abs(a)) < 0.1:       # kg m-2 s-1 -> mm/day
                        a = a * 86400.0
                    rec['t' if var == 'tmp2m' else 'p'] = S._to_grid(lat, lon, a).astype(np.float16)
                out[model] = rec
            except Exception as e:                                       # noqa: BLE001
                log(f'  {init} {model}: {type(e).__name__}: {e}'[:200])
        if not out:
            return init, 'nothing'
        np.savez_compressed(f, models=np.array(out, dtype=object))
        return init, ' '.join(sorted(out))
    with cf.ThreadPoolExecutor(workers) as ex:
        for init, msg in ex.map(one, inits):
            log(init, msg)


# ── the observed months ──────────────────────────────────────────────────────────────────────────────
def obs():
    """GHCN-CAMS temperature and GPCP precipitation, every month from Jan 1991 to the newest, on the grid."""
    out = {}
    for key, url, var in (('t', f'{S.PSL}/ghcncams/air.mon.mean.nc', 'air'), ('p', f'{S.PSL}/gpcp/precip.mon.mean.nc', 'precip')):
        f = HC / f'obs_{key}.npz'
        import netCDF4 as nc
        d = nc.Dataset(url)
        t = nc.num2date(d['time'][:], d['time'].units, only_use_cftime_datetimes=False)
        ym = np.array([x.year * 12 + x.month - 1 for x in t])
        i0 = int(np.argmax(ym == 1991 * 12))
        lat, lon = d['lat'][:], d['lon'][:]
        jy = np.nonzero((lat >= S.LAT[-1] - 3) & (lat <= S.LAT[0] + 3))[0]
        lon360 = np.asarray(lon) % 360
        ix = np.nonzero((lon360 >= (S.LON[0] - 3) % 360) | (lon360 <= S.LON[-1] + 3))[0]
        v = d[var]
        parts = []
        for a, b in S._runs(ix):
            chunks = []
            for c0 in range(i0, len(ym), 60):
                for attempt in range(5):
                    try:
                        x = np.ma.filled(v[c0:min(len(ym), c0 + 60), jy[0]:jy[-1] + 1, a:b + 1].astype(np.float64), np.nan)
                        break
                    except Exception:                                 # noqa: BLE001
                        time.sleep(5 + 10 * attempt)
                else:
                    raise OSError('PSL would not answer')
                chunks.append(x)
            parts.append(np.concatenate(chunks, 0))
        raw = np.concatenate(parts, -1)
        per = np.isfinite(raw).reshape(raw.shape[0], -1).mean(1)
        good = per >= 0.5 * np.median(per)
        if not good[:-6].all():
            raise OSError(f'{var}: holes in the answer from PSL')
        n = int(np.nonzero(good)[0][-1]) + 1                     # the newest complete month
        lons = np.concatenate([np.asarray(lon)[a:b + 1] for a, b in S._runs(ix)])
        g = S._to_grid(np.asarray(lat)[jy], lons, raw[:n]).astype(np.float32)
        np.savez_compressed(f, x=g, first=1991 * 12)
        out[key] = g
        log(f'obs {key}: {g.shape[0]} months to {1991 + (g.shape[0] - 1) // 12}-{(g.shape[0] - 1) % 12 + 1:02d}')
        d.close()
    return out


# ── fitting ──────────────────────────────────────────────────────────────────────────────────────────
def _smooth(a, r=2):
    """A box mean over (2r+1)^2 cells that skips missing ones and stops at the grid's edges ([.., ny, nx])."""
    a = np.asarray(a, float)
    ok = np.isfinite(a)
    pad = [(0, 0)] * (a.ndim - 2) + [(r, r), (r, r)]
    v = np.pad(np.where(ok, a, 0.0), pad)
    k = np.pad(ok.astype(float), pad)
    ny, nx = a.shape[-2:]
    s = np.zeros(a.shape)
    n = np.zeros(a.shape)
    for dj in range(2 * r + 1):
        for di in range(2 * r + 1):
            s += v[..., dj:dj + ny, di:di + nx]
            n += k[..., dj:dj + ny, di:di + nx]
    return np.where(n > 0, s / np.maximum(n, 1), np.nan)


def _boxsum(a, r=2):
    """The sum over (2r+1)^2 cells, stopping at the edges (a finite array)."""
    a = np.asarray(a, float)
    pad = [(0, 0)] * (a.ndim - 2) + [(r, r), (r, r)]
    v = np.pad(a, pad)
    ny, nx = a.shape[-2:]
    s = np.zeros(a.shape)
    for dj in range(2 * r + 1):
        for di in range(2 * r + 1):
            s += v[..., dj:dj + ny, di:di + nx]
    return s


def _transform(key, x):
    return np.sqrt(np.maximum(x, 0)) if key == 'p' else x


def _load():
    recs = {}
    for f in sorted(HC.glob('20*.npz')):
        recs[f.stem] = dict(np.load(f, allow_pickle=True))['models'].item()
    ob = {k: dict(np.load(HC / f'obs_{k}.npz'))['x'] for k in ('t', 'p')}
    return recs, ob


def _norm_obs(ob, key, n):
    """Observed months or n-month means as standardised anomalies against 1991-2020 (transformed): z[ym], with
    the 1991-2020 mean and SD of each start month."""
    x = _transform(key, ob[key])                                  # [months, ny, nx], from Jan 1991
    if n > 1:
        x = np.stack([x[i:i + n].mean(0) if i + n <= len(x) else np.full(x.shape[1:], np.nan) for i in range(len(x))])
    z = np.full(x.shape, np.nan, np.float32)
    mu = np.zeros((12,) + x.shape[1:])
    sd = np.zeros((12,) + x.shape[1:])
    for m in range(12):
        base = x[m:360:12]                                         # 1991-2020
        mu[m], sd[m] = np.nanmean(base, 0), np.nanstd(base, 0, ddof=1)
        z[m::12] = (x[m::12] - mu[m]) / np.where(sd[m] > 1e-6, sd[m], np.nan)
    return z, mu, sd


def _trend(z, months_valid, leave=None):
    """The linear trend of observed z against year for each start month (a 3-month window, pooled) and place:
    -> (a, b) with trend(year) = a + b (year - 2010)."""
    nm = len(z)
    yrs = 1991 + np.arange(nm) // 12
    mon = np.arange(nm) % 12
    A = np.zeros((12,) + z.shape[1:])
    B = np.zeros((12,) + z.shape[1:])
    for m in range(12):
        sel = np.isin(mon, [(m - 1) % 12, m, (m + 1) % 12]) & months_valid
        if leave is not None:
            sel &= yrs != leave
        yy = yrs[sel] - 2010.0
        zz = z[sel]
        ok = np.isfinite(zz)
        n = ok.sum(0)
        ym_ = np.where(ok, yy[:, None, None], 0).sum(0) / np.maximum(n, 1)
        zm = np.where(ok, zz, 0).sum(0) / np.maximum(n, 1)
        cov = np.where(ok, (yy[:, None, None] - ym_) * (np.where(ok, zz, 0) - zm), 0).sum(0)
        var = np.where(ok, (yy[:, None, None] - ym_) ** 2, 0).sum(0)
        B[m] = cov / np.maximum(var, 1e-9)
        A[m] = zm - B[m] * ym_
    return _smooth(A, 1), _smooth(B, 1)


PERIODS = {'month': (0, 1), 'm2': (1, 1), 'm3': (2, 1), 'season': (0, 3)}       # (first lead index, months)


def _cases(recs, key, period, clim):
    """Every past forecast with its target: -> list of (init_ym, target_ym, {family: x[ny, nx]}), x the family's
    ensemble-mean anomaly in observed SDs of the target month (or season) (as the live forecast makes it)."""
    li, n = PERIODS[period]
    sd_pred = clim[f'{key}_s1'] if n == 1 else clim[f'{key}_s3']
    out = []
    for init, models in recs.items():
        iy = int(init[:4]) * 12 + int(init[4:6]) - 1
        tgt = iy + 1 + li
        fam = {}
        for m, rec in models.items():
            if key not in rec:
                continue
            a = rec[key].astype(np.float32)                         # [3 leads, ny, nx]
            a = a[li] if n == 1 else a.mean(0)
            fam.setdefault(FAMILY[m], []).append(a / sd_pred[tgt % 12])
        if fam:
            out.append((iy, tgt, {k: np.nanmean(v, 0) for k, v in fam.items()}))
    return out


def _probs(mu, s):
    from scipy.special import ndtr
    lo = ndtr((-S.Z20 - mu) / s)
    hi = 1 - ndtr((S.Z20 - mu) / s)
    return lo, hi


def _scores(plo, phi, z):
    """Brier skill (low, high) and RPSS of 3 categories against the 20/60/20 climate, pooled over cases."""
    ok = np.isfinite(plo) & np.isfinite(phi) & np.isfinite(z)
    plo, phi, z = plo[ok], phi[ok], z[ok]
    olo, ohi = (z < -S.Z20).astype(float), (z > S.Z20).astype(float)
    bs = lambda p, o: np.mean((p - o) ** 2)                         # noqa: E731
    bsl, bsh = bs(plo, olo), bs(phi, ohi)
    cl = bs(np.full_like(olo, 0.2), olo), bs(np.full_like(ohi, 0.2), ohi)
    c1, c2 = plo, plo + (1 - plo - phi)                             # cumulative
    o1, o2 = olo, 1 - ohi
    rps = np.mean((c1 - o1) ** 2 + (c2 - o2) ** 2)
    rpsc = np.mean((0.2 - o1) ** 2 + (0.8 - o2) ** 2)
    return {'bss_low': round(float(1 - bsl / cl[0]), 3), 'bss_high': round(float(1 - bsh / cl[1]), 3),
            'rpss': round(float(1 - rps / rpsc), 3), 'n': int(ok.sum()),
            'obs_low': round(float(olo.mean()), 3), 'obs_high': round(float(ohi.mean()), 3)}


def fit():
    warnings.filterwarnings('ignore')
    recs, ob = _load()
    clim = S.climate()
    land_t = np.isfinite(ob['t'][:360]).all(0)
    uk = np.zeros((S.NY, S.NX), bool)
    la, lo = np.meshgrid(S.LAT, S.LON, indexing='ij')
    uk[(la >= UK_BOX[0]) & (la <= UK_BOX[1]) & (lo >= UK_BOX[2]) & (lo <= UK_BOX[3])] = True
    uk &= land_t
    # the UK's land cells: GB and NI only (not France or Norway's coast inside the box)
    uk &= ~((la < 51.0) & (lo > 1.0)) & ~((la > 58.8) & (lo > 0)) & ~(la < 50.0) & ~((lo < -5.5) & (la < 54.0))
    europe = np.isfinite(ob['t'][:360]).all(0) & np.isfinite(ob['p'][:360]).all(0)
    report, cal = {}, {'made': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'grid': {'lon0': float(S.LON[0]), 'lat0': float(S.LAT[0]), 'd': 1.0, 'nx': S.NX, 'ny': S.NY},
                       'source': f'CPC NMME real-time ensemble means, {min(recs)[:6]}-{max(recs)[:6]}, verified against GHCN-CAMS / GPCP',
                       'vars': {}}
    for key in ('t', 'p'):
        for period in PERIODS:
            n = PERIODS[period][1]
            z, mu, sd = _norm_obs(ob, key, n)
            nm = len(z)
            valid = np.isfinite(z).reshape(nm, -1).any(1)
            cases = _cases(recs, key, period, clim)
            cases = [c for c in cases if c[1] - 1991 * 12 < nm and valid[c[1] - 1991 * 12]]
            fams = sorted({f for c in cases for f in c[2]})
            T = len(cases)
            Y = np.stack([z[c[1] - 1991 * 12] for c in cases])                     # [T, ny, nx]
            yrs = np.array([1991 + (c[1] - 1991 * 12) // 12 for c in cases])
            tmon = np.array([c[1] % 12 for c in cases])
            Xf = {f: np.stack([c[2].get(f, np.full((S.NY, S.NX), np.nan)) for c in cases]) for f in fams}
            # family weights from their own record over Europe: r^2 / (1 - r^2), shrunk half-way to equal
            def fam_r(f, sel):
                x, y = Xf[f][sel], Y[sel]
                ok = np.isfinite(x) & np.isfinite(y) & europe
                x, y = x[ok], y[ok]
                return float(np.corrcoef(x, y)[0, 1]) if len(x) > 1000 else 0.0
            def weights(sel):
                r = {f: max(0.02, fam_r(f, sel)) for f in fams}
                w = {f: r[f] ** 2 / (1 - r[f] ** 2) for f in fams}
                tot = sum(w.values())
                return {f: 0.5 * w[f] / tot + 0.5 / len(fams) for f in fams}, r

            def mme(w, sel=slice(None)):
                num = np.zeros((T, S.NY, S.NX))
                den = np.zeros((T, S.NY, S.NX))
                for f in fams:
                    x = Xf[f]
                    ok = np.isfinite(x)
                    num += np.where(ok, x, 0) * w[f]
                    den += ok * w[f]
                return np.where(den > 0, num / np.maximum(den, 1e-9), np.nan)

            def fit_coef(X, yrs_, tmon_, Ytr, A, B, no_model=False, trend=True):
                """Per target month (a 3-month window of them) and place: c, b, s of y - trend = c + b x, pooled
                over a 7 x 7 neighbourhood. The cells of a neighbourhood are not independent cases, so the
                evidence is counted as the number of forecasts (neff), and both c and b are shrunk towards 0 by
                how far they stand out from their own noise (James-Stein, positive part): a slope or an offset
                that the record cannot tell from chance is not used. s is widened for the fit's own uncertainty.
                -> arrays [12, ny, nx]."""
                C = np.zeros((12, S.NY, S.NX)); Bt = np.zeros_like(C); Sd = np.ones_like(C)
                for m in range(12):
                    sel = np.isin(tmon_, [(m - 1) % 12, m, (m + 1) % 12])
                    tr_ = (A[m] + B[m] * (yrs_[sel] - 2010.0)[:, None, None]) if trend else 0.0
                    x, y = X[sel], Ytr[sel] - tr_
                    ok = np.isfinite(x) & np.isfinite(y)
                    x0, y0 = np.where(ok, x, 0), np.where(ok, y, 0)
                    sm = lambda a: _boxsum(a, 3)                                         # noqa: E731  (sums over the box)
                    N = sm(ok.sum(0).astype(float))
                    cells = np.maximum(sm(ok.any(0).astype(float)), 1)
                    neff = np.maximum(N / cells, 3)                                      # about the number of forecasts
                    Sx, Sy = sm(x0.sum(0)), sm(y0.sum(0))
                    Sxx, Sxy, Syy = sm((x0 * x0).sum(0)), sm((x0 * y0).sum(0)), sm((y0 * y0).sum(0))
                    Nn = np.maximum(N, 1)
                    mx, my = Sx / Nn, Sy / Nn
                    vx = np.maximum(Sxx / Nn - mx * mx, 1e-6)
                    vy = np.maximum(Syy / Nn - my * my, 1e-6)
                    cxy = Sxy / Nn - mx * my
                    if no_model:
                        b = np.zeros_like(vx)
                    else:
                        r = np.clip(cxy / np.sqrt(vx * vy), -0.99, 0.99)
                        t2 = r * r * (neff - 2) / (1 - r * r)
                        b = np.clip(cxy / vx, 0, 1.5) * np.maximum(0, 1 - 1 / np.maximum(t2, 1e-6))
                    c = my - b * mx
                    res = np.maximum(vy - 2 * b * cxy + b * b * vx, 0.05)               # the residual variance about c
                    tc2 = c * c / (res / neff)
                    c = c * np.maximum(0, 1 - 1 / np.maximum(tc2, 1e-6))
                    res = res + (my - b * mx - c) ** 2                                   # what shrinking c costs
                    s = np.sqrt(res * (1 + 2 / neff))
                    C[m], Bt[m], Sd[m] = c, b, s
                return _smooth(C, 1), _smooth(Bt, 1), _smooth(Sd, 1)

            # cross-validation: leave each target year out
            P_new = np.full((2, T, S.NY, S.NX), np.nan)
            P_tr = np.full((2, T, S.NY, S.NX), np.nan)
            P_nt = np.full((2, T, S.NY, S.NX), np.nan)
            P_old = np.full((2, T, S.NY, S.NX), np.nan)
            for yv in np.unique(yrs):
                tr, te = yrs != yv, yrs == yv
                w, _ = weights(tr)
                X = mme(w)
                A, Bt_ = _trend(z, valid, leave=yv)
                C, Bc, Sc = fit_coef(X[tr], yrs[tr], tmon[tr], Y[tr], A, Bt_)
                C0, _, S0 = fit_coef(X[tr], yrs[tr], tmon[tr], Y[tr], A, Bt_, no_model=True)
                Cn, Bn, Sn = fit_coef(X[tr], yrs[tr], tmon[tr], Y[tr], A, Bt_, trend=False)
                for i in np.nonzero(te)[0]:
                    m = tmon[i]
                    tr_mu = A[m] + Bt_[m] * (yrs[i] - 2010.0)
                    mu_ = tr_mu + C[m] + Bc[m] * np.nan_to_num(X[i])
                    P_new[0, i], P_new[1, i] = _probs(mu_, Sc[m])
                    # no trend: the models and a fitted offset only
                    P_nt[0, i], P_nt[1, i] = _probs(Cn[m] + Bn[m] * np.nan_to_num(X[i]), Sn[m])
                    # trend alone (no model): how much of the skill is the warming
                    P_tr[0, i], P_tr[1, i] = _probs(tr_mu + C0[m], S0[m])
            # the old method on the same forecasts: each family's mean with its members' spread (about the
            # climate's), dressed 0.45, the families averaged, then drawn back by the fixed weight
            trust = S.TRUST[(key, 1 if n == 1 else 3)]
            k_ = np.sqrt(1 + S.DRESS ** 2)
            spread = 0.9                                     # members' own spread, observed SDs (from the Nov 2026 run)
            ss = np.sqrt(S.DRESS ** 2 + spread ** 2)
            from scipy.special import ndtr
            for i, c in enumerate(cases):
                lo_ = np.zeros((S.NY, S.NX)); hi_ = np.zeros((S.NY, S.NX)); cnt = 0
                for f, x in c[2].items():
                    xx = x
                    lo_ += ndtr((-S.Z20 * k_ - xx) / ss)
                    hi_ += 1 - ndtr((S.Z20 * k_ - xx) / ss)
                    cnt += 1
                P_old[0, i] = trust * lo_ / cnt + (1 - trust) * 0.2
                P_old[1, i] = trust * hi_ / cnt + (1 - trust) * 0.2
            res = {}
            for name, P in (('before', P_old), ('trend_only', P_tr), ('with_trend', P_new), ('no_trend', P_nt)):
                res[name] = {}
                for area, mask in (('uk', uk), ('europe', europe)):
                    mm = np.broadcast_to(mask, Y.shape)
                    res[name][area] = _scores(P[0][mm], P[1][mm], Y[mm])
            # the better of the two (UK and Europe together) is the one used
            use_trend = res['with_trend']['uk']['rpss'] + res['with_trend']['europe']['rpss'] >= res['no_trend']['uk']['rpss'] + res['no_trend']['europe']['rpss']
            P_mod = P_new if use_trend else P_nt
            # then the blend of the three ways (the old fixed weights, the trend alone, the calibrated models) that
            # scored best, UK and Europe together, in steps of a quarter: no single way wins everywhere, and an
            # average of honest forecasts is steadier than any one of them
            best = None
            for a in range(5):
                for b_ in range(5 - a):
                    wb = (a / 4, b_ / 4, (4 - a - b_) / 4)
                    Pb = wb[0] * P_old + wb[1] * P_tr + wb[2] * P_mod
                    sc = sum(_scores(Pb[0][np.broadcast_to(mk, Y.shape)], Pb[1][np.broadcast_to(mk, Y.shape)], Y[np.broadcast_to(mk, Y.shape)])['rpss'] for mk in (uk, europe))
                    if best is None or sc > best[0] + 1e-9:
                        best = (sc, wb)
            blend = best[1]
            P_new = blend[0] * P_old + blend[1] * P_tr + blend[2] * P_mod
            res['after'] = {area: _scores(P_new[0][np.broadcast_to(mk, Y.shape)], P_new[1][np.broadcast_to(mk, Y.shape)], Y[np.broadcast_to(mk, Y.shape)]) for area, mk in (('uk', uk), ('europe', europe))}
            # winter (target Dec-Feb) for the UK on its own
            wint = np.isin(tmon, [11, 0, 1])
            for name, P in (('before', P_old), ('after', P_new)):
                mm = np.broadcast_to(uk, Y.shape) & wint[:, None, None]
                res[name]['uk_winter'] = _scores(P[0][mm], P[1][mm], Y[mm])
            # UK skill by target month (after), for the cards' "how sure"
            by_month = []
            for m in range(12):
                sel = np.isin(tmon, [(m - 1) % 12, m, (m + 1) % 12])
                mm = np.broadcast_to(uk, Y.shape) & sel[:, None, None]
                by_month.append(_scores(P_new[0][mm], P_new[1][mm], Y[mm])['rpss'])
            res['after_uk_by_month'] = by_month
            # the final fit on everything
            w, r = weights(np.ones(T, bool))
            X = mme(w)
            A, Bt_ = _trend(z, valid)
            C, Bc, Sc = fit_coef(X, yrs, tmon, Y, A, Bt_, trend=use_trend)
            C0, _, S0 = fit_coef(X, yrs, tmon, Y, A, Bt_, no_model=True)
            # the local skill map (cross-validated RPSS by place, all seasons) for the maps' "how sure"
            loc = np.full((S.NY, S.NX), np.nan)
            for j in range(S.NY):
                for i_ in range(S.NX):
                    if europe[j, i_]:
                        loc[j, i_] = _scores(P_new[0][:, j, i_], P_new[1][:, j, i_], Y[:, j, i_])['rpss']
            loc = _smooth(loc, 1)
            cal['vars'][f'{key}_{period}'] = {
                'weights': {f: round(v, 3) for f, v in w.items()}, 'r': {f: round(v, 3) for f, v in r.items()},
                'cases': T, 'years': [int(yrs.min()), int(yrs.max())], 'use_trend': bool(use_trend),
                'blend': {'old': blend[0], 'trend': blend[1], 'model': blend[2]},
                'skill': _pack(loc[None]), 'scores': res,
            }
            V_ = cal['vars'][f'{key}_{period}']
            # per target month, on every 2nd cell (they are smooth), rows north to south; only what the blend uses
            if blend[2] > 0:
                V_.update({'c': _pack(C), 'b': _pack(Bc), 's': _pack(Sc)})
            if blend[1] > 0:
                V_.update({'c0': _pack(C0), 's0': _pack(S0)})
            if not use_trend:
                V_['no_trend'] = True
            # the trend and the 1991-2020 normal, once a variable and length (the same for every lead)
            cal.setdefault('normal', {})[f'{key}{n}'] = {'trend_a': _pack(A), 'trend_b': _pack(Bt_ * 100), 'mu': _pack(mu), 'sd': _pack(sd)}
            log(f'{key} {period}: {T} forecasts {yrs.min()}-{yrs.max()}  weights {cal["vars"][f"{key}_{period}"]["weights"]}')
            for name in ('before', 'trend_only', 'with_trend', 'no_trend'):
                log(f'   {name:10s} UK {res[name]["uk"]}  Europe rpss {res[name]["europe"]["rpss"]}')
            log(f'   blend old/trend/model {blend} -> after UK {res["after"]["uk"]}  Europe rpss {res["after"]["europe"]["rpss"]}')
            log(f'   models {"with" if use_trend else "without"} trend.  UK winter before {res["before"]["uk_winter"]["rpss"]} after {res["after"]["uk_winter"]["rpss"]}')
    CAL.write_text(json.dumps(cal, separators=(',', ':')))
    log(f'wrote {CAL} ({CAL.stat().st_size // 1024} kB)')


def _pack(a):
    """float array [k, ny, nx] -> every 2nd cell (they are smooth), bytes between its own min and max (255 = none),
    base64: {'shape', 'lo', 'hi', 'q'}."""
    a = np.asarray(a, float)[..., ::2, ::2]
    lo, hi = float(np.nanmin(a)), float(np.nanmax(a))
    hi = hi if hi > lo else lo + 1e-6
    q = np.where(np.isfinite(a), np.clip(np.round((a - lo) / (hi - lo) * 254), 0, 254), 255).astype(np.uint8)
    import base64
    return {'shape': list(a.shape), 'lo': round(lo, 5), 'hi': round(hi, 5), 'q': base64.b64encode(q.tobytes()).decode()}


def unpack(d):
    """-> the full grid [k, NY, NX]: the stored cells bilinearly between, a missing cell filled from its neighbours."""
    import base64
    q = np.frombuffer(base64.b64decode(d['q']), np.uint8).reshape(d['shape']).astype(float)
    a = np.where(q == 255, np.nan, d['lo'] + q / 254 * (d['hi'] - d['lo']))
    for _ in range(3):                                                   # fill the gaps (coasts) for the in-between cells
        f = _smooth(a, 1)
        a = np.where(np.isfinite(a), a, f)
    ys, xs = np.arange(0, S.NY, 2), np.arange(0, S.NX, 2)
    fy = np.clip(np.arange(S.NY) / 2.0, 0, len(ys) - 1)
    fx = np.clip(np.arange(S.NX) / 2.0, 0, len(xs) - 1)
    j0, i0 = np.floor(fy).astype(int), np.floor(fx).astype(int)
    j1, i1 = np.minimum(j0 + 1, len(ys) - 1), np.minimum(i0 + 1, len(xs) - 1)
    wy, wx = (fy - j0)[:, None], (fx - i0)[None, :]
    g = lambda j, i: a[..., j, :][..., :, i]                              # noqa: E731
    return (g(j0, i0) * (1 - wy) * (1 - wx) + g(j0, i1) * (1 - wy) * wx + g(j1, i0) * wy * (1 - wx) + g(j1, i1) * wy * wx)


if __name__ == '__main__':
    try:
        {'fetch': fetch, 'obs': obs, 'fit': fit}[sys.argv[1]]()
    except Exception:
        traceback.print_exc()
        sys.exit(1)
