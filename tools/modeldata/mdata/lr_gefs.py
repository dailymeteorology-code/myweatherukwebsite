"""The NAO and AO forecast from NOAA GEFS's 35-day run (10 Dec 2026, the 1.10 update).

    python -m mdata.lr_gefs patterns   our own NAO and AO patterns, fitted to CPC's daily indices (once; kept in
                                       mdata/lr_patterns.json, small, committed)
    python -m mdata.lr_gefs            the newest complete 00Z run (mdata.longrange calls run())

No centre publishes these forecasts as open numbers, so they are worked out here. CPC's daily AO and NAO (keyless) are
reproduced from the daily mean-sea-level pressure of the northern hemisphere (NCEP/NCAR reanalysis, 2001-2020: the
leading 40 patterns of its day-to-day changes, and the mix of them that gives CPC's index), checked on 2021-2025 days
it never saw, then every GEFS member's pressure, day by day to 35 days, put through the same sum. The past 60 days are
CPC's own published values.

The weekly maps were made here too until 25 Dec 2026: they have their own engine now (mdata/lr_weeks.py).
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
from .lr_http import Missing
from .lr_weeks import messages
from nova.io_aws import get

CACHE = DATA / 'longrange'
GEFS = 'https://noaa-gefs-pds.s3.amazonaws.com'
PSL = 'https://psl.noaa.gov/thredds/dodsC/Datasets'
CPC_AO = 'https://ftp.cpc.ncep.noaa.gov/cwlinks/norm.daily.ao.cdas.z1000.19500101_current.csv'
CPC_NAO = 'https://ftp.cpc.ncep.noaa.gov/cwlinks/norm.daily.nao.cdas.z500.19500101_current.csv'
PATTERNS = Path(__file__).resolve().parent / 'lr_patterns.json'
MEMBERS = ['gec00'] + [f'gep{k:02d}' for k in range(1, 31)]
DAYS = 35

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


# ── GEFS fields ───────────────────────────────────────────────────────────────────────────────────────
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


PATTERN = {'slp': ':PRMSL:mean sea level:', 'z500': ':HGT:500 mb:'}


def read_run(run):
    """{(field, member, day): the values at the indices' own 2.5-degree points, 90N to 20N}; day 0 is the control's."""
    tasks = [(f, m, d) for f in sorted(set(FIELD.values())) for m in MEMBERS for d in range(0 if m == 'gec00' else 1, DAYS + 1)]

    def one(t):
        fld, m, d = t
        for attempt in range(3):
            try:
                a = messages(_url(run, m, 24 * d), {'x': PATTERN[fld]})['x'][0]
                return t, a[:29 * 5:5, ::5].astype(np.float32)
            except (Missing, KeyError):
                break
            except Exception:                                                    # noqa: BLE001
                time.sleep(1 + 2 * attempt)
        return t, None
    with cf.ThreadPoolExecutor(12) as ex:
        got = dict(ex.map(one, tasks))
    miss = sum(v is None for v in got.values())
    log(f'lr_gefs: {run:%Y-%m-%d} {len(tasks)} fields, {miss} missing')
    return got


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
                a = got.get((fld, m, d))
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
    """-> the page's `indices`: kept as they are while the newest run is the one already read."""
    r = newest_run()
    if r is None:
        return old
    if old and old.get('run') == r.strftime('%Y-%m-%dT%H:%MZ'):
        # the observed days still move on
        try:
            for name, url in (('ao', CPC_AO), ('nao', CPC_NAO)):
                rows = _cpc(url)
                old['observed'][name] = [[d.isoformat(), round(rows[d], 3)] for d in sorted(rows)[-90:]]
        except Exception:                                                  # noqa: BLE001
            pass
        return old
    return indices(r, read_run(r), normals())


if __name__ == '__main__':
    warnings.filterwarnings('ignore')
    try:
        if len(sys.argv) > 1 and sys.argv[1] == 'patterns':
            patterns()
        else:
            o = run()
            print(json.dumps({'run': (o or {}).get('run')}))
    except Exception:
        traceback.print_exc()
        sys.exit(1)
