"""Weather patterns ("regimes") in the ensembles (10 Dec 2026, at the user's request for the Ensemble view: "add trends
and ensemble graphs ... and like most likely patterns").

A weather pattern here is one of a few shapes the flow over the North Atlantic and Europe keeps coming back to: the
jet stream running straight at the UK, a big high over Greenland or Scandinavia, a trough parked west of Ireland...
Every member of an ensemble, every day, is matched to the nearest of them, so the page can say how many members
have each pattern on each day ("31 of 131 members: Scandinavian high on Tuesday").

THE PATTERNS (built once, kept in the repo as regimes_model.json; `python -m mdata.regimes build`)
  Data       NOAA PSL's NCEP/NCAR Reanalysis 1, daily mean 500 hPa height, 1991-2020, read through PSL's OPeNDAP
             server (keyless). PSL's server can cut a long answer short, so it is read in parts of at most 92 days,
             each part checked for its full size and for values in range, and refused (and asked for again) if not.
  Area       80 W to 40 E, 30 N to 87.5 N, on the reanalysis's own 2.5 degree points (24 x 49).
  Method     the usual one for year-round regimes (after Grams et al. 2017, Nature Climate Change):
               1. normal for the day: each point's 30-year mean with the seasons as three yearly waves;
               2. anomaly = height - normal, divided by how big anomalies usually are at that time of year (so a
                  summer pattern counts as much as a winter one), and weighted by sqrt(cos latitude);
               3. the 7 leading EOFs (patterns of variation) of all 10,957 days;
               4. k-means with 7 clusters on those, best of 200 starts.
             The 7 clusters are named from their shapes. A day whose anomaly looks like none of them (pattern
             correlation under R_MIN with the nearest, or less than A_MIN of that pattern's strength) is "Mixed".
  Kept       the normal and its yearly waves, the EOFs, the cluster centres and their names: ~150 kB of JSON.

A FORECAST (`python -m mdata.regimes <ensemble> <run iso>`, MDATA_GRID=eu)  -> one JSON line
  The members' 500 hPa height at the steps valid at 00 and 12 UTC (the Ensemble view's own frames, mdata/ens.py
  field z500: any step not made yet is made here and kept, so the map's 500 hPa layer has it too), on the
  reanalysis's points as the mean over each 2.5 degree box, the two times of a day averaged, then each member's
  day matched as above. Used: ECMWF ENS (50), ECMWF AIFS ENS (50) and NOAA GEFS (31, its control included).
  DWD ICON-EU-EPS is not: its area (23.5 W to 62.5 E, 29.5 to 70.5 N) leaves out Greenland and the west of the
  Atlantic, where half of these patterns live.
  Writes regimes.json.gz beside the z500 frames (pruned with them): for every day each member's pattern, the
  count of each, and the members' average 500 hPa height for each pattern present and for all of them, with the
  normal for the day (and their average sea-level pressure where the pressure frames are already made).

What it is not: a forecast of its own. It sorts what the members already say into a few named shapes.
"""
from __future__ import annotations

import concurrent.futures as cf
import gzip
import json
import math
import os
import re
import struct
import sys
import threading
import time
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import numpy as np

V = 1                                             # the forecast file's version (server/ensemble.js asks for it)
MODEL_FILE = Path(__file__).with_name('regimes_model.json')
LATS = np.arange(87.5, 29.9, -2.5)                # 24, north to south (the reanalysis's own order)
LONS = np.arange(-80.0, 40.1, 2.5)                # 49, west to east
N_EOF, K = 7, 7
USED = ('ecmwf_ens', 'aifs_ens', 'gefs')
R1 = 'https://psl.noaa.gov/thredds/dodsC/Datasets/ncep.reanalysis.dailyavgs/pressure/hgt.{y}.nc.ascii'
CACHE = Path(os.environ.get('REGIMES_CACHE', 'D:/mwuk-regimes'))


# ── the reanalysis ─────────────────────────────────────────────────────────────────────────────────────────────
def _ascii(url, nt, nlat, nlon):
    """One OPeNDAP ASCII answer -> (nt, nlat, nlon) float32, or ValueError if it is not whole."""
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'regimes-climatology/1.0'}), timeout=180) as r:
        txt = r.read().decode('ascii', 'replace')
    m = re.search(r'hgt\.hgt\[(\d+)\]\[1\]\[(\d+)\]\[(\d+)\]', txt)
    if not m or (int(m[1]), int(m[2]), int(m[3])) != (nt, nlat, nlon):
        raise ValueError(f'unexpected shape {m.groups() if m else None}')
    out = np.full((nt, nlat, nlon), np.nan, np.float32)
    seen = 0
    for line in txt[m.end():].splitlines():
        mm = re.match(r'\[(\d+)\]\[0\]\[(\d+)\],\s*(.*)$', line)
        if not mm:
            if line.startswith('hgt.time'):
                break
            continue
        vals = [float(v) for v in mm[3].split(',')]
        if len(vals) != nlon:
            raise ValueError('a row cut short')
        out[int(mm[1]), int(mm[2])] = vals
        seen += 1
    if seen != nt * nlat or not np.isfinite(out).all() or out.min() < 3500 or out.max() > 6500:
        raise ValueError(f'holey answer: {seen} of {nt * nlat} rows')
    return out


def r1_year(y):
    """A year's daily 500 hPa height on the area -> (days, 24, 49), from the cache on D: or PSL."""
    f = CACHE / 'r1' / f'hgt500_{y}.npy'
    if f.exists():
        return np.load(f)
    n = (date(y + 1, 1, 1) - date(y, 1, 1)).days
    if y == datetime.now(timezone.utc).year:
        raise ValueError('the current year is not whole')
    parts = []
    for t0 in range(0, n, 92):
        t1 = min(n, t0 + 92) - 1
        got = []
        for lon_a, lon_b in ((112, 143), (0, 16)):               # 280..357.5 E (80 W..2.5 W), then 0..40 E
            url = f'{R1.format(y=y)}?hgt%5B{t0}:1:{t1}%5D%5B5:1:5%5D%5B1:1:24%5D%5B{lon_a}:1:{lon_b}%5D'
            for k in range(5):
                try:
                    got.append(_ascii(url, t1 - t0 + 1, 24, lon_b - lon_a + 1))
                    break
                except Exception as e:                               # noqa: BLE001  (cut short, or the network)
                    if k == 4:
                        raise
                    print(f'  {y} days {t0}-{t1}: {e}; again', flush=True)
                    time.sleep(4 + 6 * k)
        parts.append(np.concatenate(got, axis=2))
    a = np.concatenate(parts, axis=0)
    assert a.shape == (n, 24, 49)
    f.parent.mkdir(parents=True, exist_ok=True)
    np.save(f, a)
    return a


def r1_years(years):
    zs, ds = [], []
    for y in years:
        a = r1_year(y)
        zs.append(a)
        ds += [date(y, 1, 1) + timedelta(days=i) for i in range(len(a))]
        print(f'  reanalysis {y}: {len(a)} days', flush=True)
    return np.concatenate(zs), ds


# ── the seasons, as yearly waves ───────────────────────────────────────────────────────────────────────────────
def _waves(days, n=3):
    """days: day of the year (1..366, may be fractional) -> design matrix (len, 1 + 2n)"""
    t = 2 * math.pi * (np.asarray(days, np.float64) - 1) / 365.25
    cols = [np.ones_like(t)]
    for k in range(1, n + 1):
        cols += [np.cos(k * t), np.sin(k * t)]
    return np.stack(cols, axis=1)


def _doy(d):
    return d.timetuple().tm_yday


def _w():
    return np.sqrt(np.cos(np.radians(LATS)))[:, None] * np.ones((1, len(LONS)))


class Model:
    """The patterns as kept in regimes_model.json."""

    def __init__(self, j):
        self.j = j
        self.clim = np.asarray(j['clim'], np.float64)                  # (1 + 2n, 24 * 49) metres
        self.sig = np.asarray(j['sigma'], np.float64)                  # (1 + 2n,) variance of the weighted anomaly
        self.eof = np.asarray(j['eof'], np.float64)                    # (N_EOF, 24 * 49)
        self.cen = np.asarray(j['centres'], np.float64)                # (K, N_EOF)
        self.pat = np.asarray(j['patterns'], np.float64)               # (K, 24 * 49) normalised anomaly, unweighted
        self.w = _w().ravel()
        self.r_min, self.a_min = j['r_min'], j['a_min']

    @classmethod
    def load(cls):
        return cls(json.loads(MODEL_FILE.read_text(encoding='utf-8')))

    def normal(self, doys):
        return _waves(doys) @ self.clim                                # (len, 24 * 49)

    def scale(self, doys):
        return np.sqrt(np.maximum(_waves(doys) @ self.sig, 1.0))

    def classify(self, z, doys):
        """z: (n, 24 * 49) metres, doys: (n,) -> (class 0..K-1 or K for Mixed, correlation, strength)"""
        a = (z - self.normal(doys)) / self.scale(doys)[:, None]
        a = np.where(np.isfinite(a), a, 0.0)
        x = a * self.w
        pcs = x @ self.eof.T
        d = ((pcs[:, None, :] - self.cen[None]) ** 2).sum(-1)
        k = d.argmin(1)
        p = self.pat[k] * self.w
        r = (x * p).sum(1) / np.sqrt((x * x).sum(1) * (p * p).sum(1) + 1e-12)
        s = (x * p).sum(1) / ((p * p).sum(1) + 1e-12)
        mixed = (r < self.r_min) | (s < self.a_min)
        return np.where(mixed, K, k), r, s


# ── building the patterns ──────────────────────────────────────────────────────────────────────────────────────
def _kmeans(X, k, starts=200, seed=7):
    rng = np.random.default_rng(seed)
    best = None
    for _ in range(starts):
        c = X[rng.integers(len(X))][None]
        for _ in range(1, k):                                       # k-means++ start
            d = ((X[:, None, :] - c[None]) ** 2).sum(-1).min(1)
            c = np.vstack([c, X[rng.choice(len(X), p=d / d.sum())]])
        for _ in range(300):
            lab = ((X[:, None, :] - c[None]) ** 2).sum(-1).argmin(1)
            new = np.stack([X[lab == i].mean(0) if (lab == i).any() else c[i] for i in range(k)])
            if np.allclose(new, c):
                break
            c = new
        sse = ((X - c[lab]) ** 2).sum()
        if best is None or sse < best[0]:
            best = (sse, c, lab)
    return best[1], best[2], best[0]


def _fit(Z, days):
    """Z: (n, 24, 49) metres, days: dates -> the normal, the scale, the normalised weighted anomalies."""
    n = len(Z)
    flat = Z.reshape(n, -1).astype(np.float64)
    D = _waves([_doy(d) for d in days])
    clim, *_ = np.linalg.lstsq(D, flat, rcond=None)                  # (7, 1176)
    a = flat - D @ clim
    w = _w().ravel()
    v = ((a * w) ** 2).sum(1) / (w ** 2).sum()
    sig, *_ = np.linalg.lstsq(D, v, rcond=None)
    s = np.sqrt(np.maximum(D @ sig, 1.0))
    return clim, sig, a / s[:, None]


# boxes (lat south, lat north, lon west, lon east) for telling the patterns apart
BOXES = {
    'greenland': (60, 80, -65, -20), 'iceland': (57.5, 70, -35, -10), 'azores': (32.5, 47.5, -45, -15),
    'west_of_uk': (47.5, 62.5, -35, -12.5), 'mid_atlantic': (42.5, 60, -45, -22.5), 'uk': (50, 60, -10, 2.5),
    'scandinavia': (57.5, 72.5, 5, 35), 'europe': (45, 57.5, -2.5, 22.5),
}


def _box(pat, b):
    la = (LATS >= b[0]) & (LATS <= b[1])
    lo = (LONS >= b[2]) & (LONS <= b[3])
    return float(pat.reshape(24, 49)[np.ix_(la, lo)].mean())


def build(first=1991, last=2020):
    Z, days = r1_years(range(first, last + 1))
    clim, sig, a = _fit(Z, days)
    w = _w().ravel()
    X = a * w
    U, S, Vt = np.linalg.svd(X - X.mean(0), full_matrices=False)
    eof = Vt[:N_EOF]
    explained = (S[:N_EOF] ** 2).sum() / (S ** 2).sum()
    pcs = X @ eof.T
    cen, lab, sse = _kmeans(pcs, K)
    pat = np.stack([a[lab == i].mean(0) for i in range(K)])         # each cluster's mean anomaly (normalised)
    order = np.argsort([-(lab == i).mean() for i in range(K)])
    cen, pat = cen[order], pat[order]
    remap = np.empty(K, int)
    remap[order] = np.arange(K)
    lab = remap[lab]
    boxes = [{b: round(_box(p, v), 2) for b, v in BOXES.items()} for p in pat]
    j = {'v': 1, 'made': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'years': [first, last],
         'source': 'NCEP/NCAR Reanalysis 1, daily mean 500 hPa height (NOAA PSL)', 'lats': LATS.tolist(), 'lons': LONS.tolist(),
         'waves': 3, 'clim': np.round(clim, 2).tolist(), 'sigma': np.round(sig, 3).tolist(),
         'eof': np.round(eof, 5).tolist(), 'explained': round(float(explained), 3),
         'centres': np.round(cen, 4).tolist(), 'patterns': np.round(pat, 3).tolist(), 'boxes': boxes,
         'share': [round(float((lab == i).mean()), 4) for i in range(K)], 'r_min': 0.4, 'a_min': 0.5}
    M = Model(j)
    k, r, s = M.classify(Z.reshape(len(Z), -1), np.array([_doy(d) for d in days]))
    j['mixed_share'] = round(float((k == K).mean()), 4)
    month = np.array([d.month for d in days])
    j['by_month'] = [[round(float(((k == i) & (month == m)).sum() / max(1, (month == m).sum())), 3) for i in range(K + 1)] for m in range(1, 13)]
    # names: kept from regimes_names.json when built again (set by hand from the patterns' shapes)
    names = Path(__file__).with_name('regimes_names.json')
    if names.exists():
        j['names'] = json.loads(names.read_text(encoding='utf-8'))
    MODEL_FILE.write_text(json.dumps(j, separators=(',', ':')), encoding='utf-8')
    print(json.dumps({'explained': j['explained'], 'share': j['share'], 'mixed': j['mixed_share'], 'boxes': boxes}, indent=1))
    return j


# ── a forecast ─────────────────────────────────────────────────────────────────────────────────────────────────
def _sampler():
    """Each 2.5 degree box's mean, read from the wide map's coarse cells (5 x 5 points a box, bilinear)."""
    from pyproj import Transformer
    from .common import DX, PROJ, X0, Y_TOP
    from .ens import C, CNX, CNY
    tr = Transformer.from_crs('EPSG:4326', PROJ, always_xy=True)
    off = np.array([-1.0, -0.5, 0.0, 0.5, 1.0])
    lo = LONS[None, :, None, None] + off[None, None, None, :] + 0 * LATS[:, None, None, None]
    la = LATS[:, None, None, None] + off[None, None, :, None] + 0 * LONS[None, :, None, None]
    lo, la = np.broadcast_arrays(lo, np.minimum(la, 89.9))
    x, y = tr.transform(lo.ravel(), la.ravel())
    # coarse cell centres: X0 + DX * (C * i + (C - 1) / 2)
    fi = ((np.asarray(x) - X0) / DX - (C - 1) / 2) / C
    fj = ((Y_TOP - np.asarray(y)) / DX - (C - 1) / 2) / C
    fi, fj = np.clip(fi, 0, CNX - 1.001), np.clip(fj, 0, CNY - 1.001)
    i0, j0 = fi.astype(int), fj.astype(int)
    di, dj = fi - i0, fj - j0
    nbox = 24 * 49

    def sample(a):
        """a: (members, CNY, CNX) -> (members, 24 * 49), NaN-aware"""
        v = (a[:, j0, i0] * (1 - di) * (1 - dj) + a[:, j0, i0 + 1] * di * (1 - dj)
             + a[:, j0 + 1, i0] * (1 - di) * dj + a[:, j0 + 1, i0 + 1] * di * dj)
        with np.errstate(all='ignore'):
            return np.nanmean(v.reshape(a.shape[0], nbox, 25), axis=2)
    return sample


def _write_frame(model, run, f, h, a):
    """A step of members in mdata/ens.py's own format (so the map's layer has it too)."""
    from .ens import C, CNX, CNY, FIELDS, GRID, encode_members, frame_dir
    enc = FIELDS[f]
    head = json.dumps({'model': model, 'run': run.isoformat(), 'field': f, 'step': h, 'valid': (run + timedelta(hours=h)).isoformat(),
                       'grid': GRID, 'nx': CNX, 'ny': CNY, 'k': C, 'members': int(a.shape[0]), 'lo': enc['lo'], 'hi': enc['hi'],
                       'scale': enc.get('scale', 'lin')}).encode()
    out = frame_dir(model, run, f) / f'{h}.bin'
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix('.rtmp')
    tmp.write_bytes(gzip.compress(struct.pack('<I', len(head)) + head + encode_members(a, enc).tobytes(), 5))
    tmp.replace(out)


def _steps(model, run):
    from .common import DATA
    from .ens import ENSEMBLES
    steps = ENSEMBLES[model].schedule(run)
    try:
        cat = json.loads((DATA / 'catalog.json').read_text())
        for e in cat.get('ensembles', []):
            if e['id'] == model:
                for r in e['runs']:
                    if datetime.fromisoformat(r['run']).astimezone(timezone.utc) == run:
                        steps = r['steps']
    except Exception:                                                   # noqa: BLE001
        pass
    return [h for h in steps if (run + timedelta(hours=h)).hour in (0, 12)]


def forecast(model, run):
    from .ens import ENSEMBLES, frame_dir
    from .ensmean import read_members
    if model not in USED:
        raise ValueError(f'{model} is not used for the patterns')
    M = ENSEMBLES[model]
    R = Model.load()
    d = frame_dir(model, run, 'z500')
    d.mkdir(parents=True, exist_ok=True)
    steps = _steps(model, run)
    prog = d / 'regimes.progress.json'

    def note(done, total, stage):
        try:
            prog.write_text(json.dumps({'done': done, 'total': total, 'stage': stage, 'at': time.time()}))
        except OSError:
            pass
    # 1. the members' 500 hPa height at every step needed (those not made yet, made and kept)
    todo = [h for h in steps if not (d / f'{h}.bin').exists()]
    note(len(steps) - len(todo), len(steps), 'fetching')
    cache, lock = {}, threading.Lock()
    pool = cf.ThreadPoolExecutor(3)

    def raw_at(h, p):
        k = (h, p if isinstance(p, str) else tuple(p))
        with lock:
            fut = cache.get(k)
            if fut is None or (fut.done() and fut.exception() is not None):
                fut = cache[k] = pool.submit(M.raw, run, h, p)
        return fut.result()
    missing, made = [], [0]

    def one(h):
        try:
            a = M.field(run, h, 'z500', raw_at)
        except KeyError:
            missing.append(h)
            return
        except Exception:                                              # noqa: BLE001  (the network: once more)
            time.sleep(5)
            try:
                a = M.field(run, h, 'z500', raw_at)
            except Exception:                                          # noqa: BLE001
                missing.append(h)
                return
        _write_frame(model, run, 'z500', h, np.asarray(a, np.float32))
        with lock:
            for k in [k for k in cache if k[0] == h]:
                del cache[k]                                           # each step's members once: memory
            made[0] += 1
            note(len(steps) - len(todo) + made[0], len(steps), 'fetching')
    with cf.ThreadPoolExecutor(2) as ex:
        list(ex.map(one, todo))
    pool.shutdown(wait=False)
    # 2. each member's day, matched
    note(len(steps), len(steps), 'matching')
    sample = _sampler()
    pd = frame_dir(model, run, 'mslp')
    by_day = {}
    for h in steps:
        p = d / f'{h}.bin'
        if not p.exists():
            continue
        m, head = read_members(p)
        z = sample(m.astype(np.float64)) * 10.0                       # dam -> m
        pm = None
        if (pd / f'{h}.bin').exists():
            try:
                pm = sample(read_members(pd / f'{h}.bin')[0].astype(np.float64))
            except Exception:                                          # noqa: BLE001
                pm = None
        day = (run + timedelta(hours=h)).date()
        by_day.setdefault(day, []).append((h, z, pm))
    days = []
    w = R.w
    for day in sorted(by_day):
        got = by_day[day]
        n = min(g[1].shape[0] for g in got)
        z = np.nanmean(np.stack([g[1][:n] for g in got]), axis=0)      # (members, 1176)
        pms = [g[2][:n] for g in got if g[2] is not None and g[2].shape[0] >= n]
        pm = np.nanmean(np.stack(pms), axis=0) if len(pms) == len(got) else None
        doy = _doy(day)
        k, r, s = R.classify(z, np.full(n, doy))
        normal = R.normal([doy])[0]
        counts = [int((k == i).sum()) for i in range(K + 1)]
        comp = {'all': np.round(np.nanmean(z, 0)).astype(int).tolist()}
        pcomp = {'all': np.round(np.nanmean(pm, 0) * 10).astype(int).tolist()} if pm is not None else None
        for i in range(K + 1):
            if counts[i]:
                comp[str(i)] = np.round(np.nanmean(z[k == i], 0)).astype(int).tolist()
                if pcomp is not None:
                    pcomp[str(i)] = np.round(np.nanmean(pm[k == i], 0) * 10).astype(int).tolist()
        days.append({'date': day.isoformat(), 'steps': [g[0] for g in got], 'n': n, 'counts': counts,
                     'member': k.astype(int).tolist(), 'r': np.round(r, 2).tolist(),
                     'normal': np.round(normal).astype(int).tolist(), 'z': comp, 'p': pcomp})
    out = {'v': V, 'ens': model, 'run': run.isoformat(), 'members': int(days[0]['n']) if days else 0, 'made': time.time(),
           'grid': {'lat0': float(LATS[0]), 'dlat': -2.5, 'nlat': len(LATS), 'lon0': float(LONS[0]), 'dlon': 2.5, 'nlon': len(LONS)},
           'missing': sorted(missing), 'mslp': all(dd['p'] is not None for dd in days) and bool(days), 'days': days}
    f = d / 'regimes.json.gz'
    tmp = f.with_suffix('.tmp')
    tmp.write_bytes(gzip.compress(json.dumps(out, separators=(',', ':')).encode(), 6))
    tmp.replace(f)
    try:
        prog.unlink()
    except OSError:
        pass
    return {'ok': True, 'days': len(days), 'members': out['members'], 'missing': len(missing), 'mslp': out['mslp']}


if __name__ == '__main__':
    t0 = time.time()
    if sys.argv[1:2] == ['build']:
        build(*(int(a) for a in sys.argv[2:4]))
        sys.exit(0)
    try:
        from . import models  # noqa: F401  (first: mdata.ens reads the models as it loads)
        from .models import _utc
        res = forecast(sys.argv[1], _utc(sys.argv[2]))
        res['seconds'] = round(time.time() - t0, 1)
        print(json.dumps(res))
    except Exception as e:                                             # noqa: BLE001  (the server reads the line)
        import traceback
        traceback.print_exc()
        print(json.dumps({'error': str(e)[:300]}))
        sys.exit(1)
