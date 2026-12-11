"""Long range from NOAA GEFS's 35-day run (10 Dec 2026, the 1.10 update): the weeks ahead and the NAO and AO.

    python -m mdata.lr_gefs patterns   our own NAO and AO patterns, fitted to CPC's daily indices (once; kept in
                                       mdata/lr_patterns.json, small, committed)
    python -m mdata.lr_gefs            the newest complete 00Z run (mdata.longrange calls run())

Weeks 1 to 5 (the anomaly maps): the ensemble mean NOAA publishes with each run (geavg), 0.5 degrees, read by byte
range field by field:
    temperature   2 m, the 00 and 12Z fields of each day          precipitation  every 6-hour total
    500 hPa       the 00Z height of each day                       pressure       the 31 members' own 00Z fields
each week's mean against the 1991-2020 normal for those days: NCEP/NCAR reanalysis daily normals (temperature,
pressure, 500 hPa) and GPCP's monthly normals (precipitation). GEFS's fields are first averaged to the normals' own
coarseness (2 to 2.5 degrees), so a coast or a mountain the model sees sharper is not read as an anomaly.

The NAO and AO: no centre publishes these forecasts as open numbers either, so they are worked out here. CPC's daily
AO and NAO (keyless) are reproduced from the daily mean-sea-level pressure of the northern hemisphere (NCEP/NCAR
reanalysis, 2001-2020: the leading 40 patterns of its day-to-day changes, and the mix of them that gives CPC's
index), checked on 2021-2025 days it never saw, then every GEFS member's pressure, day by day to 35 days, put
through the same sum. The past 60 days are CPC's own published values.
"""
from __future__ import annotations

import base64
import concurrent.futures as cf
import json
import sys
import time
import traceback
import warnings
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import numpy as np

from .common import DATA
from nova.io_aws import decode_grib, get

CACHE = DATA / 'longrange'
GEFS = 'https://noaa-gefs-pds.s3.amazonaws.com'
PSL = 'https://psl.noaa.gov/thredds/dodsC/Datasets'
CPC_AO = 'https://ftp.cpc.ncep.noaa.gov/cwlinks/norm.daily.ao.cdas.z1000.19500101_current.csv'
CPC_NAO = 'https://ftp.cpc.ncep.noaa.gov/cwlinks/norm.daily.nao.cdas.z500.19500101_current.csv'
PATTERNS = Path(__file__).resolve().parent / 'lr_patterns.json'
MEMBERS = ['gec00'] + [f'gep{k:02d}' for k in range(1, 31)]
DAYS = 35

# the weekly maps' grid: the North Atlantic and Europe, 1 degree (centres), rows north to south
WLON = np.arange(-60.0, 45.0 + 0.5, 1.0)
WLAT = np.arange(75.0, 28.0 - 0.5, -1.0)
# the indices' grid: Reanalysis 1's own 2.5 degrees, 90N to 20N
NLAT = np.arange(90.0, 20.0 - 0.1, -2.5)
NLON = np.arange(0.0, 360.0, 2.5)


def log(*a):
    print(*a, file=sys.stderr, flush=True)


# ── grids ─────────────────────────────────────────────────────────────────────────────────────────────
def regrid(lat, lon, field, tlat, tlon):
    """A regular lat/lon field (any order, any longitudes) -> (tlat, tlon), bilinear, across 0 degrees."""
    from scipy.interpolate import RegularGridInterpolator
    lat = np.asarray(lat, float)
    lon = np.asarray(lon, float) % 360
    o = np.argsort(lon)
    lon, field = lon[o], np.asarray(field)[..., o]
    lon = np.concatenate([lon[-1:] - 360, lon, lon[:1] + 360])
    field = np.concatenate([field[..., -1:], field, field[..., :1]], axis=-1)
    if lat[0] > lat[-1]:
        lat, field = lat[::-1], field[..., ::-1, :]
    gy, gx = np.meshgrid(tlat, np.asarray(tlon) % 360, indexing='ij')
    pts = np.stack([gy.ravel(), gx.ravel()], -1)
    flat = field.reshape(-1, len(lat), len(lon))
    out = np.empty((flat.shape[0], len(tlat), len(tlon)), np.float32)
    for k in range(flat.shape[0]):
        out[k] = RegularGridInterpolator((lat, lon), flat[k], bounds_error=False, fill_value=np.nan)(pts).reshape(len(tlat), len(tlon))
    return out.reshape(field.shape[:-2] + (len(tlat), len(tlon)))


def block(a, k):
    """GEFS's 0.5-degree globe [361, 720] (90N first, 0E first) -> k-cell block means; -> (lat, lon, field)."""
    a = a[:360]
    f = a.reshape(360 // k, k, 720 // k, k).mean((1, 3))
    lat = 90.0 - 0.5 * (np.arange(360 // k) * k + (k - 1) / 2)
    lon = 0.5 * (np.arange(720 // k) * k + (k - 1) / 2)
    return lat, lon, f


def enc(a, lo, hi):
    q = np.where(np.isfinite(a), np.clip(np.round((a - lo) / (hi - lo) * 250), 0, 250), 255).astype(np.uint8)
    return base64.b64encode(q.tobytes()).decode()


# ── the normals (read once, kept) ─────────────────────────────────────────────────────────────────────
def _dap(var_path, var, sl, tries=6):
    import netCDF4 as nc
    last = None
    for i in range(tries):
        try:
            d = nc.Dataset(f'{PSL}/{var_path}')
            a = np.ma.filled(d[var][sl].astype(np.float64), np.nan)
            out = (a, np.asarray(d['lat'][:], float), np.asarray(d['lon'][:], float))
            d.close()
            if not np.isfinite(a).any() or np.nanstd(a) == 0:
                raise OSError('an empty answer from PSL')
            return out
        except Exception as e:                                       # noqa: BLE001
            last = e
            time.sleep(5 + 10 * i)
    raise last


def normals():
    f = CACHE / 'normals.npz'
    if f.exists():
        return dict(np.load(f))
    log('lr_gefs: reading the 1991-2020 daily normals (once)')
    out = {}
    parts = []
    for d0 in range(0, 365, 92):
        a, lat, lon = _dap('ncep.reanalysis.derived/surface/slp.day.ltm.1991-2020.nc', 'slp', (slice(d0, min(365, d0 + 92)), slice(0, 31), slice(None)))
        parts.append(a)
    out['slp'], out['slp_lat'], out['slp_lon'] = np.concatenate(parts).astype(np.float32), lat[:31], lon
    parts = []
    for d0 in range(0, 365, 92):
        a, lat, lon = _dap('ncep.reanalysis.derived/pressure/hgt.day.ltm.1991-2020.nc', 'hgt', (slice(d0, min(365, d0 + 92)), 5, slice(0, 31), slice(None)))
        parts.append(a)
    out['z500'] = np.concatenate(parts).astype(np.float32)
    parts = []
    for d0 in range(0, 365, 92):
        a, lat, lon = _dap('ncep.reanalysis.derived/surface_gauss/air.2m.gauss.day.ltm.1991-2020.nc', 'air', (slice(d0, min(365, d0 + 92)), slice(0, 40), slice(None)))
        parts.append(a)
    out['t2m'], out['t_lat'], out['t_lon'] = np.concatenate(parts).astype(np.float32), lat[:40], lon
    a, lat, lon = _dap('gpcp/precip.mon.ltm.1991-2020.nc', 'precip', (slice(None), slice(None), slice(None)))
    out['pr'], out['pr_lat'], out['pr_lon'] = a.astype(np.float32), lat, lon
    CACHE.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(f, **out)
    return out


def _doy(d: date):
    return min(364, d.timetuple().tm_yday - 1 - (1 if (d.month > 2 and d.year % 4 == 0) else 0))


def _pr_normal(N, d: date):
    """GPCP's monthly normal at a day (mm/day), between the months' middles."""
    m = d.month - 1
    mid = date(d.year, d.month, 15)
    if d >= mid:
        m2 = (m + 1) % 12
        f = (d - mid).days / 30.4
    else:
        m2 = (m - 1) % 12
        f = (mid - d).days / 30.4
    return (1 - f) * N['pr'][m] + f * N['pr'][m2]


# ── GEFS fields ───────────────────────────────────────────────────────────────────────────────────────
def _field(url, pat):
    lines = get(url + '.idx', tries=4, timeout=60).decode().splitlines()
    for i, ln in enumerate(lines):
        if pat in ln:
            start = int(ln.split(':')[1])
            end = int(lines[i + 1].split(':')[1]) - 1 if i + 1 < len(lines) else None
            a, _ = decode_grib(get(url, (start, end), tries=4, timeout=120))
            return a
    raise KeyError(f'{pat} not in {url}')


def newest_run(now=None):
    now = now or datetime.now(timezone.utc)
    day = now.replace(hour=0, minute=0, second=0, microsecond=0)
    for k in range(0, 4):
        run = day - timedelta(days=k)
        base = f'{GEFS}/gefs.{run:%Y%m%d}/00/atmos/pgrb2ap5/'
        try:
            get(base + 'gep30.t00z.pgrb2a.0p50.f840.idx', tries=1, timeout=20)
            get(base + 'geavg.t00z.pgrb2a.0p50.f840.idx', tries=1, timeout=20)
            return run
        except Exception:                                            # noqa: BLE001
            continue
    return None


def _url(run, member, h):
    return f'{GEFS}/gefs.{run:%Y%m%d}/00/atmos/pgrb2ap5/{member}.t00z.pgrb2a.0p50.f{h:03d}'


def read_run(run):
    """-> dict of what the weeks and the indices need, every field cut down as it comes."""
    tasks = []
    for h in range(12, 24 * DAYS + 1, 12):
        tasks.append(('t', 'geavg', h, ':TMP:2 m above ground:'))
    for h in range(6, 24 * DAYS + 1, 6):
        tasks.append(('p', 'geavg', h, ':APCP:surface:'))
    for h in range(24, 24 * DAYS + 1, 24):
        tasks.append(('z', 'geavg', h, ':HGT:500 mb:'))
    for m in MEMBERS:
        for h in range(0 if m == 'gec00' else 24, 24 * DAYS + 1, 24):
            tasks.append(('m', m, h, ':PRMSL:mean sea level:'))
            if 'z500' in FIELD.values():
                tasks.append(('h', m, h, ':HGT:500 mb:'))

    def one(t):
        kind, member, h, pat = t
        for attempt in range(3):
            try:
                a = _field(_url(run, member, h), pat)
                if kind == 't':
                    return t, block(a, 4)[2].astype(np.float32)                  # 2 degrees
                if kind == 'p':
                    return t, block(a, 5)[2].astype(np.float32)                  # 2.5 degrees, as GPCP
                if kind == 'z':
                    return t, a[:361:5, ::5][:31].astype(np.float32)             # Reanalysis 1's points, 90N-15N
                if kind == 'h':
                    return t, a[:29 * 5:5, ::5].astype(np.float32)               # the NAO's points, 90N-20N
                # members' pressure: the indices' points and the weekly map's
                return t, (a[:29 * 5:5, ::5].astype(np.float32), a[:361:5, ::5][:31].astype(np.float32))
            except Exception:                                                    # noqa: BLE001
                time.sleep(1 + 2 * attempt)
        return t, None
    got = {}
    with cf.ThreadPoolExecutor(16) as ex:
        for t, a in ex.map(one, tasks):
            got[t] = a
    miss = sum(v is None for v in got.values())
    log(f'lr_gefs: {run:%Y-%m-%d} {len(tasks)} fields, {miss} missing')
    return got


# ── the weeks ─────────────────────────────────────────────────────────────────────────────────────────
def weeks(run, got, N):
    run_d = run.date()
    lat2, lon2, _ = block(np.zeros((361, 720)), 4)
    lat25, lon25, _ = block(np.zeros((361, 720)), 5)
    r1lat = N['slp_lat']
    out = []
    for w in range(5):
        h0, h1 = 168 * w, 168 * (w + 1)
        days = [run_d + timedelta(days=7 * w + k) for k in range(7)]       # the 7 days (00Z to 00Z) the week covers
        rec = {'week': w + 1, 'from': (run + timedelta(hours=h0)).isoformat(timespec='hours'),
               'to': (run + timedelta(hours=h1)).isoformat(timespec='hours')}
        # temperature: GEFS (2 deg) less the reanalysis normal (on its own grid, to GEFS's 2 deg points)
        ts = [got.get(('t', 'geavg', h, ':TMP:2 m above ground:')) for h in range(h0 + 12, h1 + 1, 12)]
        ts = [x for x in ts if x is not None]
        if len(ts) >= 10:
            g = np.mean(ts, 0)
            nt = np.mean([N['t2m'][_doy(d)] for d in days], 0)
            nt2 = regrid(N['t_lat'], N['t_lon'], nt[None], lat2[lat2 > 10], lon2)[0]
            an = g[lat2 > 10] - nt2
            rec['t'] = regrid(lat2[lat2 > 10], lon2, an[None], WLAT, WLON)[0]
        ps = [got.get(('p', 'geavg', h, ':APCP:surface:')) for h in range(h0 + 6, h1 + 1, 6)]
        ps = [x for x in ps if x is not None]
        if len(ps) >= 24:
            g = np.sum(ps, 0) * (28 / len(ps)) / 7.0                         # mm/day over the week
            npr = np.mean([_pr_normal(N, d) for d in days], 0)
            gp = regrid(lat25, lon25, g[None], N['pr_lat'], N['pr_lon'])[0]
            pct = np.where(npr > 0.3, 100 * (gp - npr) / np.maximum(npr, 0.3), np.nan)
            rec['p'] = regrid(N['pr_lat'], N['pr_lon'], np.clip(pct, -100, 300)[None], WLAT, WLON)[0]
            rec['p_mm'] = regrid(lat25, lon25, (g * 7)[None], WLAT, WLON)[0]
        zs = [got.get(('z', 'geavg', h, ':HGT:500 mb:')) for h in range(h0 + 24, h1 + 1, 24)]
        zs = [x for x in zs if x is not None]
        if len(zs) >= 5:
            g = np.mean(zs, 0)
            nz = np.mean([N['z500'][_doy(d + timedelta(days=1))] for d in days], 0)
            rec['z'] = regrid(r1lat, N['slp_lon'], ((g - nz) / 10.0)[None], WLAT, WLON)[0]          # dam
            rec['z_abs'] = regrid(r1lat, N['slp_lon'], (g / 10.0)[None], WLAT, WLON)[0]
        ms = []
        for h in range(h0 + 24, h1 + 1, 24):
            day = [got.get(('m', m, h, ':PRMSL:mean sea level:')) for m in MEMBERS]
            day = [x[1] for x in day if x is not None]
            if len(day) >= 20:
                ms.append(np.mean(day, 0))
        if len(ms) >= 5:
            g = np.mean(ms, 0)
            ns = np.mean([N['slp'][_doy(d + timedelta(days=1))] for d in days], 0)
            rec['m'] = regrid(r1lat, N['slp_lon'], ((g - ns) / 100.0)[None], WLAT, WLON)[0]          # hPa
            rec['m_abs'] = regrid(r1lat, N['slp_lon'], (g / 100.0)[None], WLAT, WLON)[0]
        out.append(rec)
    RANGES = {'t': (-8, 8), 'p': (-100, 300), 'p_mm': (0, 200), 'z': (-30, 30), 'z_abs': (480, 600), 'm': (-25, 25), 'm_abs': (950, 1060)}
    weeks_out = []
    for rec in out:
        r = {k: rec[k] for k in ('week', 'from', 'to')}
        for k, (lo, hi) in RANGES.items():
            if k in rec:
                r[k] = enc(np.clip(rec[k], lo, hi), lo, hi)
        weeks_out.append(r)
    return {'run': run.strftime('%Y-%m-%dT%H:%MZ'), 'grid': {'lon0': float(WLON[0]), 'lat0': float(WLAT[0]), 'd': 1.0, 'nx': len(WLON), 'ny': len(WLAT), 'scale': 250, 'none': 255},
            'ranges': {k: list(v) for k, v in RANGES.items()}, 'weeks': weeks_out,
            'normal': '1991-2020 (NCEP/NCAR reanalysis daily normals; precipitation GPCP)'}


# ── the NAO and AO ────────────────────────────────────────────────────────────────────────────────────
def _cpc(url):
    txt = get(url, tries=4, timeout=90).decode('utf-8', 'replace')
    rows = {}
    for ln in txt.splitlines()[1:]:
        p = ln.split(',')
        try:
            v = float(p[3])
        except (ValueError, IndexError):
            continue
        if abs(v) < 50:
            rows[date(int(p[0]), int(p[1]), int(p[2]))] = v
    return rows


def _unpack(d):
    q = np.frombuffer(base64.b64decode(d['q']), '<i2').reshape(d['shape']).astype(float)
    return np.where(q == -32768, np.nan, q * d['scale'])


def _pack(a, scale):
    q = np.where(np.isfinite(a), np.clip(np.round(a / scale), -32767, 32767), -32768).astype('<i2')
    return {'shape': list(a.shape), 'scale': scale, 'q': base64.b64encode(q.tobytes()).decode()}


# the field each index is fitted on. CPC's NAO is defined at 500 hPa, but mean-sea-level pressure already checks at
# r 0.71 for the NAO (0.99 for the AO), and a 500 hPa fit needs 25 years of reanalysis read first: 'z500' is ready
# here for when that is done (python -m mdata.lr_gefs patterns), and the members' 500 hPa are only read then
FIELD = {'ao': 'slp', 'nao': 'slp'}


def _r1_year(y, fld):
    f = CACHE / f'r1{fld}' / f'{y}.npy'
    if f.exists():
        return np.load(f)
    parts = []
    n = (date(y + 1, 1, 1) - date(y, 1, 1)).days
    for d0 in range(0, n, 92):
        if fld == 'slp':
            a, _, _ = _dap(f'ncep.reanalysis.dailyavgs/surface/slp.{y}.nc', 'slp', (slice(d0, min(n, d0 + 92)), slice(0, 29), slice(None)))
        else:
            a, _, _ = _dap(f'ncep.reanalysis.dailyavgs/pressure/hgt.{y}.nc', 'hgt', (slice(d0, min(n, d0 + 92)), 5, slice(0, 29), slice(None)))
        parts.append(a)
    a = np.concatenate(parts).astype(np.float32)
    f.parent.mkdir(parents=True, exist_ok=True)
    np.save(f, a)
    return a


def patterns(first=2001, last=2025, train_to=2020, k=40):
    """Fit the NAO and AO sums to CPC's daily indices; check on the years after train_to."""
    N = normals()
    cpc = {'ao': _cpc(CPC_AO), 'nao': _cpc(CPC_NAO)}
    wts = np.sqrt(np.cos(np.radians(NLAT)))[:, None] * np.ones((1, len(NLON)))
    out = {'made': datetime.now(timezone.utc).isoformat(timespec='seconds'),
           'grid': {'lat': [float(NLAT[0]), float(NLAT[-1]), -2.5], 'lon': [0.0, 357.5, 2.5]},
           'source': f'NCEP/NCAR reanalysis daily fields {first}-{train_to} (fit), {train_to + 1}-{last} (check): mean-sea-level pressure for the AO, 500 hPa height for the NAO; CPC daily AO and NAO'}
    for name in ('ao', 'nao'):
        fld = FIELD[name]
        ltm = N[fld][:, :29]
        days, fields = [], []
        for y in range(first, last + 1):
            a = _r1_year(y, fld)
            for i in range(len(a)):
                d = date(y, 1, 1) + timedelta(days=i)
                days.append(d)
                fields.append(a[i] - ltm[_doy(d)])
            log(f'r1 {fld} {y}')
        X = np.stack(fields).reshape(len(fields), -1)
        Xw = X * wts.ravel()
        days = np.array(days)
        yrs = np.array([d.year for d in days])
        tr, te = yrs <= train_to, yrs > train_to
        mean = Xw[tr].mean(0)
        U, sv, Vt = np.linalg.svd(Xw[tr] - mean, full_matrices=False)
        V = Vt[:k]
        pcs = (Xw - mean) @ V.T
        y = np.array([cpc[name].get(d, np.nan) for d in days])
        ok = np.isfinite(y)
        A = np.c_[pcs, np.ones(len(pcs))]
        lam = 1e-3 * np.trace(A[tr & ok].T @ A[tr & ok]) / (k + 1)
        coef = np.linalg.solve(A[tr & ok].T @ A[tr & ok] + lam * np.eye(k + 1), A[tr & ok].T @ y[tr & ok])
        pred = A @ coef
        r_tr = float(np.corrcoef(pred[tr & ok], y[tr & ok])[0, 1])
        r_te = float(np.corrcoef(pred[te & ok], y[te & ok])[0, 1])
        rmse = float(np.sqrt(np.mean((pred[te & ok] - y[te & ok]) ** 2)))
        w = (V.T @ coef[:k]) * wts.ravel()                                  # per cell, on the raw anomaly
        c = float(coef[k] - mean @ V.T @ coef[:k])
        out[name] = {'field': fld, 'w': _pack(w.reshape(len(NLAT), len(NLON)), 1e-7), 'c': round(c, 5),
                     'check': {'r_fit': round(r_tr, 3), 'r_check': round(r_te, 3), 'rmse_check': round(rmse, 3),
                               'from': f'{train_to + 1}-01-01', 'to': str(days[te & ok][-1]), 'days': int((te & ok).sum())}}
        log(f'{name} ({fld}): r fit {r_tr:.3f}, r on {train_to + 1}-{last} {r_te:.3f}, rmse {rmse:.3f}')
    PATTERNS.write_text(json.dumps(out, separators=(',', ':')))
    log(f'wrote {PATTERNS} ({PATTERNS.stat().st_size // 1024} kB)')


def indices(run, got, N):
    P = json.loads(PATTERNS.read_text())
    W = {k: _unpack(P[k]['w']) for k in ('ao', 'nao')}
    run_d = run.date()
    days = list(range(0, DAYS + 1))
    res = {}
    for name in ('ao', 'nao'):
        fld = P[name].get('field', 'slp')
        ltm = N[fld][:, :29]
        mem = []
        for m in MEMBERS:
            row = []
            for d in days:
                if fld == 'slp':
                    a = got.get(('m', m, 24 * d, ':PRMSL:mean sea level:'))
                    a = None if a is None else a[0]
                else:
                    a = got.get(('h', m, 24 * d, ':HGT:500 mb:'))
                if a is None or (d == 0 and m != 'gec00'):
                    row.append(None)
                    continue
                an = a - ltm[_doy(run_d + timedelta(days=d))]
                row.append(round(float(np.nansum(an * W[name]) + P[name]['c']), 3))
            mem.append(row)
        cols = [[r[i] for r in mem if r[i] is not None] for i in range(1, len(days))]
        res[name] = {'members': [r[1:] for r in mem], 'day0': mem[0][0],
                     'mean': [round(float(np.mean(c)), 3) if c else None for c in cols],
                     'check': P[name]['check']}
    obs = {}
    for name, url in (('ao', CPC_AO), ('nao', CPC_NAO)):
        try:
            rows = _cpc(url)
            last = sorted(rows)[-90:]
            obs[name] = [[d.isoformat(), round(rows[d], 3)] for d in last]
        except Exception as e:                                             # noqa: BLE001
            log(f'lr_gefs cpc {name}: {e}')
    return {'run': run.strftime('%Y-%m-%dT%H:%MZ'), 'days': [(run_d + timedelta(days=d)).isoformat() for d in days[1:]],
            'ao': res['ao'], 'nao': res['nao'], 'observed': obs,
            'source': 'Worked out here from NOAA GEFS (31 members, 00Z) with our own fit of CPC\'s indices; observed: NOAA CPC'}


def run(old=None):
    """-> {'weekly', 'indices'}: kept as they are while the newest run is the one already read."""
    r = newest_run()
    if r is None:
        return old
    iso = r.strftime('%Y-%m-%dT%H:%MZ')
    if old and (old.get('weekly') or {}).get('run') == iso and (old.get('indices') or {}).get('run') == iso:
        # the observed days still move on
        try:
            for name, url in (('ao', CPC_AO), ('nao', CPC_NAO)):
                rows = _cpc(url)
                old['indices']['observed'][name] = [[d.isoformat(), round(rows[d], 3)] for d in sorted(rows)[-90:]]
        except Exception:                                                  # noqa: BLE001
            pass
        return old
    N = normals()
    got = read_run(r)
    out = {'weekly': weeks(r, got, N)}
    try:
        out['indices'] = indices(r, got, N)
    except Exception as e:                                                 # noqa: BLE001
        log(f'lr_gefs indices: {type(e).__name__}: {e}')
        out['indices'] = (old or {}).get('indices')
    return out


if __name__ == '__main__':
    warnings.filterwarnings('ignore')
    try:
        if len(sys.argv) > 1 and sys.argv[1] == 'patterns':
            patterns()
        else:
            o = run()
            print(json.dumps({k: (v or {}).get('run') for k, v in (o or {}).items()}))
    except Exception:
        traceback.print_exc()
        sys.exit(1)
