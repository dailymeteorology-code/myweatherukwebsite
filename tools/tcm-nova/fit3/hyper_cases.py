"""Past situations to fit and test Hyper-Short on: the radar before and after, and every UKV run that was out by then, on its
1.5 km grid.

    python hyper_cases.py random <worker> <workers> <from month> <to month> <a month>    hours with some rain, picked at random
    python hyper_cases.py blind <worker> <workers> <how many>                            the same, since the archive of strikes began
    python hyper_cases.py storm <worker> <workers>                                       hours with lightning, or up to two before one
    python hyper_cases.py air <worker> <workers>                                         the UKV's own lightning and CAPE for every case since then

HYPER3 names the folder they go to (`cases` for the random ones, `storms` for the rest); it holds `strikes.json`, the archive of
strikes ([[ms, lat, lon], ...], from the site's own record), which begins on 20 October 2026. Met Office open data on AWS: the
radar since December 2024, the UKV for the last two years. A case is 20-40 MB.
"""
import calendar
import concurrent.futures as cf
import glob
import io
import json
import os
import random
import sys
import threading
import time
from datetime import datetime, timedelta, timezone

import h5py
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from nova.grid import Grid, coarsen_sampler, projected_sampler
from nova.hyper.obs import read_radar
from nova.io_aws import BUCKETS, get

D = os.environ.get('HYPER3', 'D:/TCM-NOVA/hyper3')
UTC = timezone.utc
G = Grid.get('gb1p5km')
AFTER = list(range(15, 361, 15)) + [420, 480, 540, 600, 720]
BEGIN = datetime(2026, 10, 20, 8, tzinfo=UTC)              # the archive of strikes
_s, lock = {}, threading.Lock()


def radar(t):
    try:
        r = read_radar(t)
    except Exception:
        return None
    if 'r' not in _s:
        _s['r'] = coarsen_sampler(G, r['projdef'], r['x'], r['y'])
    a = r['rate']
    a[a > 250] = np.nan
    return _s['r'](a).astype(np.float16)


def field(cycle, vt, name, scale):
    """A UKV field on the grid (never below zero), or None."""
    m = int((vt - cycle).total_seconds() // 60)
    try:
        b = get(f"{BUCKETS['mo']}/uk-deterministic-2km/{cycle:%Y%m%dT%H%MZ}/{vt:%Y%m%dT%H%MZ}-PT{m // 60:04d}H{m % 60:02d}M-{name}.nc", tries=3)
    except Exception:
        return None
    with lock:
        f = h5py.File(io.BytesIO(b), 'r')
        v = next(f[n] for n in f if getattr(f[n], 'ndim', 0) == 2 and f[n].shape == (970, 1042))
        a = v[:].astype(np.float32)
        fill = v.attrs.get('_FillValue')
        if fill is not None:
            a[a == fill] = np.nan
        a = a * float(np.ravel(v.attrs.get('scale_factor', 1))[0]) + float(np.ravel(v.attrs.get('add_offset', 0))[0])
        if 'u' not in _s:
            x, y, gm = f['projection_x_coordinate'][:], f['projection_y_coordinate'][:], v.attrs['grid_mapping']
            p = f[gm.decode() if isinstance(gm, bytes) else gm].attrs
            n = lambda k, d=0.0: float(np.ravel(p[k])[0]) if k in p else d
            _s['u'] = projected_sampler(G, f"+proj=laea +lat_0={n('latitude_of_projection_origin')} +lon_0={n('longitude_of_projection_origin')} +x_0={n('false_easting')} "
                                           f"+y_0={n('false_northing')} +a={n('semi_major_axis', 6378137.0)} +b={n('semi_minor_axis', 6356752.314140356)} +units=m", x, y)
    return np.clip(np.nan_to_num(_s['u'](a) * scale), 0, None).astype(np.float16)


def runs_out(t0):
    """The four newest runs out by t0: one is complete about 3 h 20 min after its time."""
    c0 = (t0 - timedelta(hours=3, minutes=20)).replace(minute=0, second=0, microsecond=0)
    return [c0 - timedelta(hours=h) for h in range(4)]


def case(t0, r0, out, ex):
    ts = [t0 + timedelta(minutes=m) for m in [*range(-90, 1, 15), *AFTER]]
    rad = list(ex.map(lambda t: r0 if t == t0 else radar(t), ts))
    lead = [int((t - t0).total_seconds() // 60) for t in ts]
    if any(a is None for a in rad[:7]) or sum(a is None for a in rad) > 3:
        return None
    runs, want, keep = runs_out(t0), [-60, -30, 0] + AFTER, {}
    jobs = [(c, t0 + timedelta(minutes=m)) for c in runs for m in want]
    got = list(ex.map(lambda j: field(*j, 'precipitation_rate', 3.6e6) if (j[1] - j[0]) <= timedelta(hours=12) or j[0].hour % 3 == 0 else None, jobs))
    for i, c in enumerate(runs):
        g = got[i * len(want):(i + 1) * len(want)]
        ok = [k for k, a in enumerate(g) if a is not None]
        if len(ok) >= 12:
            keep.update({f'u{i}': np.stack([g[k] for k in ok]), f'u{i}_lead': np.array([want[k] for k in ok]), f'u{i}_cycle': np.array(f'{c:%Y%m%dT%H%MZ}')})
    if sum(k.endswith('_cycle') for k in keep) < 2:
        return None
    ok = [i for i, a in enumerate(rad) if a is not None]
    p = f'{out}/{t0:%Y%m%dT%H%M}.npz'
    np.savez_compressed(p + '.tmp.npz', radar=np.stack([rad[i] for i in ok]), lead=np.array([lead[i] for i in ok]), **keep)
    os.replace(p + '.tmp.npz', p)
    return p


def rainy(r):
    seen, r = np.isfinite(r), np.nan_to_num(r)
    n = max(seen.sum(), 1)
    return seen.mean() >= 0.5 and ((r >= 1).sum() / n > 0.01 or (r >= 4).sum() / n > 0.002)


def picked(times, out, ex):
    """The first of these times with rain and whole files becomes a case."""
    for t0 in times:
        p = f'{out}/{t0:%Y%m%dT%H%M}.npz'
        if os.path.exists(p):
            return p
        r0 = radar(t0)
        if r0 is not None and rainy(r0) and case(t0, r0, out, ex):
            print(f'{t0:%Y-%m-%d %H} ok', flush=True)
            return p


def at_random(w, W, a, b, per, ex):
    (y, m), (Y, M) = (map(int, s.split('-')) for s in (a, b))
    months = [((k // 12), k % 12 + 1) for k in range(y * 12 + m - 1, Y * 12 + M)]
    for y, m, k in [(y, m, k) for y, m in months for k in range(per)][w::W]:
        rng = random.Random(y * 10000 + m * 100 + k)
        picked((datetime(y, m, rng.randint(1, calendar.monthrange(y, m)[1]), rng.randint(0, 23), tzinfo=UTC) for _ in range(25)), f'{D}/cases', ex)


def blind(w, W, n, ex):
    """One in each part of the time since the archive began, so that they do not crowd together."""
    end = datetime.now(UTC) - timedelta(hours=24)
    for k in range(n)[w::W]:
        rng, lo, hi = random.Random(77000 + k), BEGIN + (end - BEGIN) * k / n, BEGIN + (end - BEGIN) * (k + 1) / n
        picked(((lo + (hi - lo) * rng.random()).replace(minute=0, second=0, microsecond=0) for _ in range(25)), f'{D}/storms', ex)


def storm_times():
    """Hours with three strikes or more, spread over the days (up to four of a very stormy one), and up to two hours before them, to catch storms
    before they start. Kept in storm_times.json, which hyper_chances.py reads."""
    f = f'{D}/storm_times.json'
    if os.path.exists(f):
        return json.load(open(f))
    s = np.array(json.load(open(f'{D}/strikes.json')))
    on = (s[:, 1] > 49.6) & (s[:, 1] < 60.5) & (s[:, 2] > -10.6) & (s[:, 2] < 2.4)
    hours, n = np.unique(np.floor(s[on, 0] / 3.6e6).astype(int), return_counts=True)
    days, rng, out = {}, random.Random(5), set()
    for h, c in zip(hours.tolist(), n.tolist()):
        days.setdefault(h // 24, []).append((h, c))
    for _, v in sorted(days.items(), key=lambda x: -sum(c for _, c in x[1])):
        c = sum(c for _, c in v)
        most, ks, got = 4 if c > 1000 else 3 if c > 250 else 2 if c > 60 else 1 if c >= 12 else 0, [h for h, k in v if k >= 3], []
        rng.shuffle(ks)
        for h in ks:
            h0 = h - rng.choice([0, 0, 1, 2])
            if len(got) < most and all(abs(h0 - g) >= 4 for g in got):
                got.append(h0)
        out |= set(got)
    out = sorted(f'{datetime.fromtimestamp(h * 3600, UTC):%Y%m%dT%H%M}' for h in out)
    json.dump(out, open(f, 'w'))
    return out


def stormy(w, W, ex):
    for name in storm_times()[w::W]:
        t0 = datetime.strptime(name, '%Y%m%dT%H%M').replace(tzinfo=UTC)
        if not os.path.exists(f'{D}/storms/{name}.npz'):
            r0 = radar(t0)
            print(name, 'ok' if r0 is not None and case(t0, r0, f'{D}/storms', ex) else 'incomplete', flush=True)


def air(w, W, ex):
    """The UKV's own lightning (four runs; flashes a km2 in the hour) and its CAPE (the newest) for the hours after each case."""
    names = sorted({os.path.basename(f)[:13] for k in ('cases', 'storms') for f in glob.glob(f'{D}/{k}/2*T????.npz')})
    for name in [n for n in names if n[:8] >= f'{BEGIN:%Y%m%d}'][w::W]:
        p, t0 = f'{D}/storms/env_{name}.npz', datetime.strptime(name, '%Y%m%dT%H%M').replace(tzinfo=UTC)
        if os.path.exists(p):
            continue
        runs, what = runs_out(t0), {'flash': ('lightning_flash_accumulation-PT01H', 1e6), 'cape': ('CAPE_most_unstable_below_500hPa', 1.0)}
        jobs = [('flash', i, h) for i in range(4) for h in range(8)] + [('cape', 0, h) for h in range(8)]
        got = ex.map(lambda j: field(runs[j[1]], t0 + timedelta(hours=j[2]), *what[j[0]]), jobs)
        out = {f'{k}|{i}|{h}': a for (k, i, h), a in zip(jobs, got) if a is not None}
        np.savez_compressed(p + '.tmp.npz', **out)
        os.replace(p + '.tmp.npz', p)
        print(name, len(out), flush=True)


if __name__ == '__main__':
    what, w, W, rest, T = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4:], time.time()
    os.makedirs(f'{D}/cases', exist_ok=True)
    os.makedirs(f'{D}/storms', exist_ok=True)
    with cf.ThreadPoolExecutor(12) as ex:
        {'random': lambda: at_random(w, W, rest[0], rest[1], int(rest[2]), ex), 'blind': lambda: blind(w, W, int(rest[0]), ex),
         'storm': lambda: stormy(w, W, ex), 'air': lambda: air(w, W, ex)}[what]()
    print(f'{time.time() - T:.0f} s')
