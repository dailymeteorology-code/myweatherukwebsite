"""What the models had said, hours before, at the airports and times of the reports (reports.py): a row a report.

    python said.py ifs | ukv      fetch the IFS (6 to 17 hours ahead) and the UKV (9 hours ahead) at the picked times: ifs/, ukv/<time>.npz
    python said.py rows           ifs_rows.npy: time, station, kind, minutes off, report's C and dew point, the IFS's rain and snow (mm in
                                  the three hours round it), its screen temperature and dew point, 850 and 925 hPa, ground
    python said.py gfs_rows       gfs_rows.npy: the same with GFS (EUROPE_BIG/gfs, 434 days, 6 or 12 hours ahead) and its own share of snow
"""
from __future__ import annotations

import concurrent.futures as cf
import http.client as hc
import io
import json
import os
import sys
import threading
import time
from datetime import datetime, timedelta
from pathlib import Path

import numpy as np

from reports import DAY0, FIT, METAR, kinds

BIG = Path(os.environ.get('EUROPE_BIG', 'D:/TCM-NOVA/europe'))
GFS = 'csnow cpofp t2 d2 t850 t925 t700 rh850 rh700 pr cpr skt snod mslp ps t1000 u10 v10'.split()
IFS = ['tp0', 'sf0', 'tp1', 'sf1', 'tp2', 'sf2', 't2', 'd2', 't850', 't925', 'skt']
UKV = ['precipitation_rate', 'snowfall_rate', 'temperature_at_screen_level', 'temperature_of_dew_point_at_screen_level',
       'height_AGL_at_wet_bulb_freezing_level']
_own, _one = threading.local(), threading.Lock()


def places():
    """Every airport's latitude and longitude: Europe's first, then Britain and Ireland's own list."""
    E, U = json.load(open(FIT / 'stations.json')), np.load(FIT / 'uk.npz')
    return E, U, np.concatenate([[s[1] for s in E], U['lat']]).astype(float), np.concatenate([[s[2] for s in E], U['lon']]).astype(float)


def get(host, path, part=None):
    for t in range(6):
        try:
            c = getattr(_own, 'c', None) or hc.HTTPSConnection(host, timeout=50)
            _own.c = c
            c.request('GET', path, headers={'Range': f'bytes={part[0]}-{part[1]}'} if part else {})
            r = c.getresponse()
            b = r.read()
            if r.status in (403, 404):
                return None
            if r.status in (200, 206):
                return b
            raise OSError(r.status)
        except Exception:                                # noqa: BLE001
            _own.c = None
            time.sleep(.5 + 2 * t)


def times(which):
    """The times with most snow in Britain and Ireland, sixty with cold rain and no snow, and for the IFS those picked over Europe."""
    U = np.load(FIT / 'uk.npz')
    first = datetime(2026, 1, 3) if which == 'ifs' else DAY0
    a = [(DAY0 + timedelta(minutes=int(m)), int(n)) for m, n in np.load(FIT / 'uk_times.npy')]
    a = [(t, n) for t, n in a if t.month in (11, 12, 1, 2, 3, 4) and t >= first]
    a = [t for t, n in sorted(a, key=lambda x: -x[1])][:230 if which == 'ifs' else 260]
    b = np.rint(U['min'] / 180).astype(int)
    rain, snow = np.bincount(b[U['kind'] == 1], minlength=b.max() + 1), np.bincount(b[U['kind'] >= 2], minlength=b.max() + 1)
    q = [DAY0 + timedelta(minutes=180 * int(i)) for i in np.flatnonzero((rain >= 25) & (snow == 0))]
    q = [t for t in q if t.month in (12, 1, 2, 3) and t >= first]
    a += [q[i] for i in np.random.default_rng(2).permutation(len(q))[:60]]
    if which == 'ifs':
        a += [datetime(int(d) // 10000, int(d) // 100 % 100, int(d) % 100, int(h)) for d, h, _, _ in np.load(FIT / 'picked.npy') if d >= 20260103]
    return sorted(set(a))


def ifs(vt, la, lo):
    import eccodes as ec
    run = vt - timedelta(hours=6)
    run = run.replace(hour=run.hour // 12 * 12)
    lead = int((vt - run).total_seconds() // 3600)

    def step(at, want):
        u = f'/ecmwf-open-data/{run:%Y%m%d}/{run:%H}z/ifs/0p25/oper/{run:%Y%m%d%H}0000-{at}h-oper-fc'
        x = get('storage.googleapis.com', u + '.index')
        rows, out = [json.loads(s) for s in (x or b'').decode().splitlines() if s.strip().startswith('{')], {}
        for n, (p, lev) in want.items():
            r = next((r for r in rows if r['param'] == p and (lev is None or (r.get('levelist') == lev and r['levtype'] == 'pl'))), None)
            b = r and get('storage.googleapis.com', u + '.grib2', (r['_offset'], r['_offset'] + r['_length'] - 1))
            if not b:
                continue
            with _one:
                h = ec.codes_new_from_message(b)
                a = ec.codes_get_values(h).reshape(ec.codes_get(h, 'Nj'), ec.codes_get(h, 'Ni'))
                la0, lo0, d = (ec.codes_get(h, k) for k in ('latitudeOfFirstGridPointInDegrees', 'longitudeOfFirstGridPointInDegrees', 'iDirectionIncrementInDegrees'))
                ec.codes_release(h)
            fy, fx = (la0 - la) / d, ((lo - lo0) % 360) / d
            i, j = np.floor(fy).astype(int), np.floor(fx).astype(int)
            y, x_, n_ = fy - i, fx - j, a.shape[1]
            out[n] = (a[i, j % n_] * (1 - x_) + a[i, (j + 1) % n_] * x_) * (1 - y) + (a[i + 1, j % n_] * (1 - x_) + a[i + 1, (j + 1) % n_] * x_) * y
        return out
    o = {**(step(lead - 3, {'tp0': ('tp', None), 'sf0': ('sf', None)}) if lead > 3 else {}),
         **step(lead, {'tp1': ('tp', None), 'sf1': ('sf', None), 't2': ('2t', None), 'd2': ('2d', None), 't850': ('t', '850'), 't925': ('t', '925'), 'skt': ('skt', None)}),
         **step(lead + 3, {'tp2': ('tp', None), 'sf2': ('sf', None)})}
    if all(k in o for k in ('tp1', 'tp2', 'sf2')):
        return IFS, np.stack([o.get(n, np.full(len(la), np.nan)) for n in IFS])


def ukv(vt, la, lo):
    """The 25 cells about each airport."""
    import h5py
    from pyproj import Transformer
    run, out = vt - timedelta(hours=9), []
    for n in UKV:
        b = get('met-office-atmospheric-model-data.s3.eu-west-2.amazonaws.com', f'/uk-deterministic-2km/{run:%Y%m%dT%H%MZ}/{vt:%Y%m%dT%H%MZ}-PT0009H00M-{n}.nc')
        if b is None:
            return None
        with _one:
            f = h5py.File(io.BytesIO(b), 'r')
            v = next(f[q] for q in f if getattr(f[q], 'ndim', 0) == 2 and f[q].shape == (970, 1042))
            a, gap = v[:].astype(np.float32), v.attrs.get('_FillValue')
            if gap is not None:
                a[a == gap] = np.nan
            a = a * float(np.ravel(v.attrs.get('scale_factor', 1))[0]) + float(np.ravel(v.attrs.get('add_offset', 0))[0])
            x, y = f['projection_x_coordinate'][:], f['projection_y_coordinate'][:]
        X, Y = Transformer.from_crs('EPSG:4326', '+proj=laea +lat_0=54.9 +lon_0=-2.5 +a=6378137 +b=6356752.314140356 +units=m', always_xy=True).transform(lo, la)
        i, j = np.rint((Y - y[0]) / (y[1] - y[0])).astype(int), np.rint((X - x[0]) / (x[1] - x[0])).astype(int)
        ok, s = (i >= 2) & (i < 968) & (j >= 2) & (j < 1040), np.full((25, len(la)), np.nan, np.float32)
        for q, (di, dj) in enumerate((p, r) for p in range(-2, 3) for r in range(-2, 3)):
            s[q, ok] = a[i[ok] + di, j[ok] + dj]
        out.append(s)
    return UKV, np.stack(out)


def fetch(which):
    E, U, la, lo = places()
    if which == 'ukv':
        la, lo = la[len(E):], lo[len(E):]
    else:
        import eccodes as ec
        ec.codes_get_api_version()                       # its first use must not be in several threads at once
    out = FIT / which
    out.mkdir(exist_ok=True)
    todo = [t for t in times(which) if not (out / f'{t:%Y%m%d%H}.npz').exists()]
    print(which, len(todo), 'times to fetch', flush=True)

    def one(t):
        try:
            r = {'ifs': ifs, 'ukv': ukv}[which](t, la, lo)
        except Exception as e:                           # noqa: BLE001
            return print(t, repr(e)[:120], flush=True)
        if r is None:
            return print('not there:', t, flush=True)
        part = out / f'{t:%Y%m%d%H}.part.npz'
        np.savez_compressed(part, v=r[1].astype(np.float32), names=np.array(r[0]))
        os.replace(part, out / f'{t:%Y%m%d%H}.npz')
    with cf.ThreadPoolExecutor(6) as ex:
        list(ex.map(one, todo))


def rows():
    E, U, _, _ = places()
    out = []
    for f in sorted((FIT / 'ifs').glob('20*.npz')):
        if '.part' in f.name:
            continue
        vt, q = datetime.strptime(f.stem, '%Y%m%d%H'), np.load(f)
        g = dict(zip([str(n) for n in q['names']], q['v']))
        p = METAR / f'{vt:%Y%m%d}.npz'
        if p.exists():
            m = np.load(p)
            a, k = m['a'], kinds(m['wx'])
            dt = a[:, 1] - vt.hour * 60
            on = (np.abs(dt) <= 90) & (k > 0)
            o = np.column_stack([a[on, 0], k[on], dt[on], a[on, 2], a[on, 3]])
        else:
            t = (vt - DAY0).total_seconds() / 60
            on = (np.abs(U['min'] - t) <= 90) & (U['kind'] > 0)
            o = np.column_stack([U['st'][on] + len(E), U['kind'][on], U['min'][on] - t, np.full((on.sum(), 2), np.nan)])
        if not len(o):
            continue
        s, after = o[:, 0].astype(int), o[:, 2] > 0      # the three hours the report lies in
        mm = [np.where(after, g[v + '2'][s] - g[v + '1'][s], g[v + '1'][s] - g[v + '0'][s]) * 1000 for v in ('tp', 'sf')]
        out.append(np.column_stack([np.full(len(o), vt.timestamp()), o, *mm, *(g[v][s] - 273.15 for v in ('t2', 'd2', 't850', 't925', 'skt'))]))
    X = np.concatenate(out)
    np.save(FIT / 'ifs_rows.npy', X)
    print(len(out), 'times', len(X), 'reports; kinds', np.bincount(X[:, 2].astype(int)))


def gfs_rows():
    E = json.load(open(FIT / 'stations.json'))
    la, lo = (np.array([s[k] for s in E], float) for k in (1, 2))
    fy, fx = (73 - la) / .5, (lo + 26) / .5
    i0, j0 = np.clip(np.floor(fy).astype(int), 0, 85), np.clip(np.floor(fx).astype(int), 0, 151)
    ty, tx, inside = np.clip(fy - i0, 0, 1), np.clip(fx - j0, 0, 1), (fy >= 0) & (fy <= 86) & (fx >= 0) & (fx <= 152)
    out = []
    for f in sorted(METAR.glob('2*.npz')):
        d, g = f.stem, BIG / 'gfs' / f.name
        if not g.exists():
            continue
        z = np.load(f)
        a, k = z['a'], kinds(z['wx'])
        if not len(a):
            continue
        st, t = a[:, 0].astype(int), np.rint(a[:, 1] / 360).astype(int)
        ok = (k > 0) & (t < 4) & (np.abs(a[:, 1] - 360 * t) <= 60) & inside[st] & np.isfinite(a[:, 2]) & (a[:, 2] > -20) & (a[:, 2] < 9)
        if ok.sum() < 20:
            continue
        q = np.load(g)
        names = [str(x) for x in q['names']]
        F = q['a'][:, [names.index(v) for v in GFS]].astype('f4')
        s, tt = st[ok], t[ok]
        I, J, Y, X = i0[s], j0[s], ty[s][:, None], tx[s][:, None]
        corner = [F[tt, :, I + p, J + r] for p, r in ((0, 0), (0, 1), (1, 0), (1, 1))]
        w = np.concatenate([(1 - X) * (1 - Y), X * (1 - Y), (1 - X) * Y, X * Y], 1)
        v = sum(w[:, [n]] * c for n, c in enumerate(corner))
        c = np.stack([c[:, 1] for c in corner], 1)       # its frozen percentage, over the corners where something falls
        w = w * (c >= 0)
        own = np.where(w.sum(1) > 0, (w * np.clip(c, 0, 100)).sum(1) / np.maximum(w.sum(1), 1e-9), np.nan) / 100
        day = int(np.datetime64(f'{d[:4]}-{d[4:6]}-{d[6:]}').astype('datetime64[D]').astype(int))
        out.append(np.column_stack([np.full(ok.sum(), day), tt, s, k[ok], a[ok, 2], a[ok, 3], a[ok, 4], own, v]))
    X = np.concatenate(out).astype('f4')
    np.save(FIT / 'gfs_rows.npy', X)
    print(X.shape, 'on', len(out), 'days; kinds', np.bincount(X[:, 3].astype(int)))


if __name__ == '__main__':
    {'ifs': lambda: fetch('ifs'), 'ukv': lambda: fetch('ukv'), 'rows': rows, 'gfs_rows': gfs_rows}[sys.argv[1]]()
