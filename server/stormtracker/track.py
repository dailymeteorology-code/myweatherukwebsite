"""Where the storm is, hour by hour (30 Dec 2026, the user: "add a live tracker of Storm Eric. It should follow the storm when it moves").

  python track.py run  DIR MODEL 2026-12-30T12:00Z     fetch one run's sea-level pressure and gusts, follow the low in it   -> DIR/runs/MODEL-<run>.npz, .json
  python track.py join DIR                             one track from the newest runs, and the isobars of every hour         -> DIR/track.json, DIR/lines/<hour>.json, DIR/fields/<hour>.json

Three models at most, the ones with the best record for pressure over the Atlantic: the Met Office's Global (10 km), ECMWF's (9 km, open at 0.25 degrees)
and NOAA's GFS (0.25 degrees). No instrument gives the centre of a low at sea minute by minute; a run's first hours, which start from every ship, buoy,
aircraft and satellite report there is, are the best account of it. The hours gone by keep the run that was newest then.

A low found in each model is a place, a pressure and a gust. The three are averaged, and their fields are slid on to the average place before they are
averaged themselves, so that the isobars close round the marked centre and stay as deep as the models have them.

Since 31 Dec 2026 the hours gone by are where the instruments round it say (measured.py), and the hours to come are the newest run of DWD's ICON as it
stands, its centre, its pressure and its isobars (the user: "show the latest ICON as the forecast for the storm, for everything else, use what you are using
currently"). Without a run of ICON that has the storm they are the average of the newest runs of all the models that are here (models.py), moved by as much
as the storm is off their way now (`carried`)."""
from __future__ import annotations

import concurrent.futures as cf
import io
import json
import math
import os
import sys
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
from scipy import ndimage as nd

HERE = Path(__file__).resolve().parent
for p in ('tools/tcm-nova', 'tools/modeldata', 'server/snowwatch'):
    sys.path.insert(0, str(HERE.parents[1] / p))
STORM = json.loads((HERE / 'storm.json').read_text(encoding='utf-8'))
H = timedelta(hours=1)
LA, LO = np.arange(72, 29.9, -.25), np.arange(-75, 40.1, .25)
R, KM, MPH = 6371.0, 111.195, 2.236936
NAMES = {'mo': 'Met Office', 'ec': 'ECMWF', 'gfs': 'NOAA GFS', 'icon': 'DWD ICON'}
NEAR = 600                                                  # km round the centre in which its gusts are looked for


def at(s):
    return datetime.strptime(s, '%Y-%m-%dT%H:%MZ').replace(tzinfo=timezone.utc)


def iso(t):
    return t.strftime('%Y-%m-%dT%H:%MZ')


T_SEED, T_FROM, T_END = at(STORM['seed'][0]), at(STORM['from']), at(STORM['until'])


def dist(la1, lo1, la2, lo2):
    a, b = np.radians(la1), np.radians(la2)
    return R * np.arccos(np.clip(np.sin(a) * np.sin(b) + np.cos(a) * np.cos(b) * np.cos(np.radians(lo1 - lo2)), -1, 1))


# ── fetching ──────────────────────────────────────────────────────────────────
def on_grid(a, la0, lo0, dla, dlo):
    """A global field (rows from la0, columns from lo0, signed steps in degrees) on the tracker's grid."""
    a = np.asarray(a, 'f4')
    if a[0].size and abs(a.shape[1] * dlo - 360) < 1.5 * dlo:
        a = np.concatenate([a[:, -3:], a, a[:, :4]], 1)
        lo0 -= 3 * dlo
    fy, fx = (LA - la0) / dla, ((LO - lo0) % 360) / dlo
    return nd.map_coordinates(a, np.meshgrid(fy, fx, indexing='ij'), order=1, mode='nearest').astype('f4')


def of_grib(raw):
    from nova.io_aws import decode_grib
    v, m = decode_grib(raw)
    la0, la1 = m['latitudeOfFirstGridPointInDegrees'], m['latitudeOfLastGridPointInDegrees']
    return on_grid(np.reshape(v, (m['Nj'], m['Ni'])), la0, m['longitudeOfFirstGridPointInDegrees'],
                   m['jDirectionIncrementInDegrees'] * (-1 if la1 < la0 else 1), m['iDirectionIncrementInDegrees'])


GFS = ('https://storage.googleapis.com/global-forecast-system', 'https://noaa-gfs-bdp-pds.s3.amazonaws.com')


def gfs(run, h):
    from nova.io_aws import get as ask
    f = f'gfs.{run:%Y%m%d}/{run:%H}/atmos/gfs.t{run:%H}z.pgrb2.0p25.f{h:03d}'

    def get(end='', rng=None):                              # Google's copy first: 3.5 MB a second to the server, Amazon's 0.1 (30 Dec 2026)
        for host in GFS:
            try:
                return ask(f'{host}/{f}{end}', rng, tries=2, timeout=30)
            except Exception as e:                          # noqa: BLE001
                bad = e
        raise bad
    rows = [r.split(':') for r in get('.idx').decode().splitlines()]
    out = []
    for name in ('PRMSL', 'GUST'):
        i = next(i for i, r in enumerate(rows) if r[3] == name)
        out.append(of_grib(get('', (int(rows[i][1]), int(rows[i + 1][1]) - 1))))
    return out[0] / 100, out[1] * MPH


def ec(run, h):
    from mdata import ecm
    base = lambda host: f'{host}/{run:%Y%m%d}/{run:%H}z/ifs/0p25/oper/{run:%Y%m%d%H}0000-{h}h-oper-fc'      # noqa: E731
    rows = {r['param']: r for r in ecm.index(run, base) if r.get('levtype') == 'sfc'}
    want = [rows['msl']] + [rows[k] for k in ('10fg3', '10fg', '10fg6') if k in rows][:1]
    got = ecm.pieces(run, base, [(r['_offset'], r['_offset'] + r['_length'] - 1, i) for i, r in enumerate(want)])
    return of_grib(got[0]) / 100, of_grib(got[1]) * MPH if len(want) > 1 else None


_hdf = threading.Lock()                                    # HDF5 one thread at a time; the fetching itself side by side


def mo(run, h, names=('pressure_at_mean_sea_level', 'wind_gust_at_10m')):
    """Only the pieces of each file over the North Atlantic, a tenth of it: the server's line brings in some 6 MB a second for everything it does, and
    whole files took it more than ten minutes a run (30 Dec 2026)."""
    import h5py
    from engine import Gone, Web                            # (Snow Watch's reader of a file on the web in pieces)
    out = []
    for name in names:
        v = run + h * H
        try:
            w = Web('https://met-office-atmospheric-model-data.s3.eu-west-2.amazonaws.com/global-deterministic-10km/'
                    f'{run:%Y%m%dT%H%MZ}/{v:%Y%m%dT%H%MZ}-PT{h:04d}H00M-{name}.nc')
        except Gone:
            if out:
                out.append(None)                            # (no gusts at the hour the run starts)
                break
            raise
        w.index()
        with _hdf:
            f = h5py.File(io.BufferedReader(w, 1 << 16), 'r')
            d = next(x for x in f.values() if getattr(x, 'ndim', 0) == 2 and x.shape[1] > 100 and x.chunks)
            la, lo = f['latitude'][:], f['longitude'][:]
            y0, y1, x0, x1 = (int(k) for k in (*np.searchsorted(la, (LA[-1] - .5, LA[0] + .5)), *np.searchsorted(lo, (LO[0] - .5, LO[-1] + .5))))
            cy, cx = d.chunks
            got = [d.id.get_chunk_info_by_coord((y, x)) for y in range(y0 // cy * cy, y1, cy) for x in range(x0 // cx * cx, x1, cx)]
        w.ahead([(c.byte_offset, c.byte_offset + c.size) for c in got if c.byte_offset is not None])
        with _hdf:
            a = d[y0:y1, x0:x1].astype('f4')
            f.close()
        out.append(on_grid(a, float(la[y0]), float(lo[x0]), float(la[1] - la[0]), float(lo[1] - lo[0])))
    return out[0] / 100, None if len(out) < 2 or out[1] is None else out[1] * MPH


def icon(run, h):
    """Its pressure of each hour, its gusts (4 MB a file) of every third."""
    from models import dwd
    return dwd(run, h) / 100, dwd(run, h, 'VMAX_10M') * MPH if h and h % 3 == 0 else None


#: how a run is read, the hours between two of its steps, how many files at once
MODELS = {'mo': (mo, 3, 4), 'ec': (ec, 3, 6), 'gfs': (gfs, 1, 8), 'icon': (icon, 1, 8)}
AHEAD = 'icon'                                              # the model whose newest run is the forecast; the others say where the storm is


# ── following ─────────────────────────────────────────────────────────────────
def smooth(f, km):
    """A Gaussian of the same width in kilometres at every latitude."""
    s = km / (.25 * KM)
    g = nd.gaussian_filter1d(f, s, axis=0, mode='nearest')
    c = np.cos(np.radians(LA))
    return np.stack([nd.gaussian_filter1d(g[j], s / c[j], mode='nearest') for j in range(len(LA))])


def spin(p):
    """The wind's turning round a point, from the pressure alone (1e-5 per second)."""
    dy = .25 * KM * 1e3
    c, f = np.cos(np.radians(LA))[:, None], 2 * 7.292e-5 * np.sin(np.radians(LA))[:, None]
    q = p * 100
    lap = (np.roll(q, 1, 0) + np.roll(q, -1, 0) - 2 * q) / dy ** 2 + (np.roll(q, 1, 1) + np.roll(q, -1, 1) - 2 * q) / (dy * c) ** 2
    lap[[0, -1]] = 0
    lap[:, [0, -1]] = 0
    return lap / (1.25 * f) * 1e5


def between(f, j, i):
    """Where an extreme lies between the cells, from a parabola through its neighbours."""
    def off(a, b, c):
        d = a - 2 * b + c
        return 0 if abs(d) < 1e-9 else float(np.clip(.5 * (a - c) / d, -.5, .5))
    return LA[j] - .25 * off(f[j - 1, i], f[j, i], f[j + 1, i]), LO[i] + .25 * off(f[j, i - 1], f[j, i], f[j, i + 1])


def lows(p):
    """Every low of a pressure field: [lat, lon, hPa, spin, closed]. An open wave (a young storm without a closed isobar) counts by its spin."""
    A, Z = smooth(p, 45), spin(smooth(p, 110))
    size = (13, 21)
    low = (nd.minimum_filter(A, size) == A)
    top = (nd.maximum_filter(Z, size) == Z) & (Z > 2)
    for m in (low, top):
        m[:4] = m[-4:] = False
        m[:, :4] = m[:, -4:] = False
    out = []
    for j, i in np.argwhere(low):
        z = float(Z[max(0, j - 6):j + 7, max(0, i - 9):i + 10].max())
        if z > 2:
            la, lo = between(A, j, i)
            out.append((la, lo, float(p[max(0, j - 2):j + 3, max(0, i - 3):i + 4].min()), z, 1))
    for j, i in np.argwhere(top):
        la, lo = between(Z, j, i)
        if all(dist(la, lo, x[0], x[1]) > 250 for x in out if x[4]):
            out.append((la, lo, float(p[j, i]), float(Z[j, i]), 0))
    return np.array(out, float).reshape(-1, 5)


def follow(times, found, seed_t, seed):
    """The storm among the lows of every time: from the seed on, and from the seed back. Each step takes the low nearest to where the storm should have
    got to, a closed and a strong one before a weak one. -> {time: (lat, lon, hPa, spin, closed)}"""
    k0 = int(np.argmin([abs((t - seed_t).total_seconds()) for t in times]))
    c = found[k0]
    if not len(c):
        return {}
    away = abs((times[k0] - seed_t).total_seconds()) / 3600
    d = dist(c[:, 0], c[:, 1], *seed)
    cost = (d / (350 + 60 * away)) ** 2 - .25 * np.sqrt(np.clip(c[:, 3], 0, 25)) - .4 * c[:, 4]
    if d[np.argmin(cost)] > 900 + 80 * away:
        return {}
    first = c[np.argmin(cost)]
    out = {times[k0]: tuple(first)}
    for way in (1, -1):
        pos, vel, t0, k = first, None, times[k0], k0 + way
        while 0 <= k < len(times):
            dt = (times[k] - t0).total_seconds() / 3600
            v = vel if vel is not None else np.zeros(2)
            want = pos[:2] + v * dt
            c = found[k]
            if len(c):
                d = dist(c[:, 0], c[:, 1], *want)
                room = (90 if vel is None else 45) * abs(dt) + 90
                cost = (d / room) ** 2 - .2 * np.sqrt(np.clip(c[:, 3], 0, 25)) - .3 * c[:, 4]
                i = int(np.argmin(np.where(d < 2.6 * room, cost, 1e9)))
                if d[i] < 2.6 * room and dist(c[i, 0], c[i, 1], *pos[:2]) < 130 * abs(dt) + 120:
                    now = (c[i, :2] - pos[:2]) / dt
                    vel = now if vel is None else .5 * vel + .5 * now
                    pos, t0 = c[i], times[k]
                    out[times[k]] = tuple(c[i])
            if abs((times[k] - t0).total_seconds()) > 7 * 3600:
                break                                       # lost, or not born yet
            k += way
    return dict(sorted(out.items()))


def rank(at_hour, before=None):
    """Which of the lows that several runs give for one hour are the storm: the one with the most company, and all that are near it. `at_hour`: [(lat, lon,
    room in km)]; `before`: where the storm should be by the hour before. A run that has followed another low is left out (31 Dec 2026: GFS's 06Z run
    had taken a weak low off Greenland for the storm, and the average of the three lay in an empty sea)."""
    la, lo, room = (np.array([p[k] for p in at_hour], float) for k in range(3))
    D = np.stack([dist(la, lo, a, b) for a, b in zip(la, lo)])
    cost = np.minimum(D, 900).sum(1)
    if before is not None:
        cost = cost + np.minimum(dist(la, lo, *before), 1500) * .6
    i = int(np.argmin(cost))
    return [k for k in range(len(la)) if D[i, k] <= room[k]]


def known(runs):
    """Where the storm is at each hour, as the runs that are here have it: {time: (lat, lon)}. `runs`: [(run, points)]."""
    out, t, end, was = {}, T_FROM - 3 * H, T_END, None
    while t <= end:
        got = [s for run, pts in runs if (s := spot(pts, t))]
        if got:
            keep = rank([(s[0], s[1], 450) for s in got], was)
            was = out[t] = tuple(float(np.median([got[k][j] for k in keep])) for j in (0, 1))
        t += H
    return out


def the_storm(times, found, where):
    """The storm in a run: followed from several of the places it is known to have been or to go to, and the way that keeps nearest to them all."""
    first = max(min(times), min(where))
    best, score = {}, 1e9
    for t in [first + 6 * k * H for k in range(8)]:
        if t not in where or t > max(times):
            continue
        tr = follow(times, found, t, where[t])
        off = [float(dist(p[0], p[1], *where[x])) for x, p in tr.items() if x in where]
        if len(off) < 3:
            continue
        both = sum(1 for x in times if x in where)
        sc = float(np.mean(np.minimum(off, 1500))) + 400 * (1 - len(off) / both)
        if sc < score:
            best, score = tr, sc
    return best


def gust_near(g, la, lo):
    if g is None:
        return None
    y, x = np.meshgrid(LA, LO, indexing='ij')
    near = dist(y, x, la, lo) < NEAR
    v = g[near]
    return float(np.nanmax(smooth_small(np.where(near, g, np.nan)))) if v.size and np.isfinite(v).any() else None


def smooth_small(g):
    """A gust that one cell alone has is noise: the middle of each 3 by 3 cells."""
    return nd.median_filter(np.nan_to_num(g), 3)


# ── the two jobs ──────────────────────────────────────────────────────────────
def put(path, data):
    tmp = path.with_name(path.name + '.tmp')
    tmp.write_bytes(data if isinstance(data, bytes) else data.encode('utf-8'))
    os.replace(tmp, path)


def run_job(folder, model, run):
    read, step, many = MODELS[model]
    last = min((T_END - run) / H, 72)
    hours = [h for h in range(0, int(last) + 1, step) if run + h * H >= T_FROM - 3 * H and (h <= 30 or h % 3 == 0)]
    P, G = {}, {}
    with cf.ThreadPoolExecutor(many) as ex:
        for h, r in zip(hours, ex.map(lambda h: attempt(read, run, h), hours)):
            if r is not None:
                P[h], G[h] = r
    if len(P) < 4:
        raise SystemExit(f'only {len(P)} of {len(hours)} hours')
    have = sorted(P)
    times = [run + h * H for h in have]
    with cf.ThreadPoolExecutor(2) as ex:
        found = list(ex.map(lambda h: lows(P[h]), have))
    others = [(r, p) for m, rs in here(folder).items() for r, p, _ in rs if (m, r) != (model, run)]
    where = known(others) if others else {}
    tr = the_storm(times, found, where) if len(where) >= 3 else follow(times, found, T_SEED, STORM['seed'][1:])
    if not tr:
        raise SystemExit('the storm is not in this run')
    d = folder / 'runs'
    d.mkdir(parents=True, exist_ok=True)
    name = f'{model}-{run:%Y%m%dT%HZ}'
    q = np.stack([np.clip(np.round((P[h] - 1000) * 100), -32000, 32000).astype('i2') for h in have])
    tmp = d / f'{name}.tmp.npz'
    np.savez_compressed(tmp, p=q, h=np.array(have, 'i2'))
    os.replace(tmp, d / f'{name}.npz')
    gust = {t: gust_near(G[int((t - run) / H)], x[0], x[1]) for t, x in tr.items()}
    if model == AHEAD and (known_ := [t for t in tr if gust[t] is not None]):              # its gusts are of every third hour: those between lie between
        s = [t.timestamp() for t in known_]
        gust = {t: float(np.interp(t.timestamp(), s, [gust[k] for k in known_])) for t in tr}
    pts = [dict(t=iso(t), lat=round(x[0], 2), lon=round(x[1], 2), hpa=round(x[2], 1), closed=int(x[4]),
                gust=None if gust[t] is None else round(gust[t])) for t, x in tr.items()]
    put(d / f'{name}.json', json.dumps(dict(model=model, run=iso(run), storm=STORM['id'], points=pts)))
    print(f'{NAMES[model]} {run:%d %HZ}: {len(have)} hours, the low in {len(pts)} of them')


def attempt(read, run, h):
    for k in range(3):
        try:
            return read(run, h)
        except Exception as e:                              # noqa: BLE001
            err = e
            time.sleep(1.5 * k)
    print(f'T+{h}: {err}', file=sys.stderr)
    return None


def spot(points, t):
    """A run's low at an hour, on the straight way between its two nearest: (lat, lon, hPa, gust), or None outside its life."""
    ts = [at(p['t']) for p in points]
    if not ts or t < ts[0] or t > ts[-1]:
        return None
    k = max(i for i, x in enumerate(ts) if x <= t)
    a, b = points[k], points[min(k + 1, len(ts) - 1)]
    gap = (ts[min(k + 1, len(ts) - 1)] - ts[k]) / H
    if gap > 6.5:
        return None
    w = ((t - ts[k]) / H) / gap if gap else 0
    mix = lambda q: None if a[q] is None and b[q] is None else (a[q] if b[q] is None else b[q] if a[q] is None else a[q] * (1 - w) + b[q] * w)   # noqa: E731
    return mix('lat'), mix('lon'), mix('hpa'), mix('gust')


def place(points, t):
    """A run's low at an hour on a smooth way through its steps: a six-hourly model is not made to cut the corners."""
    ts = np.array([(at(p['t']) - t) / H for p in points])
    if not len(ts) or ts[0] > 0 or ts[-1] < 0:
        return None
    k = int(np.searchsorted(ts, 0, 'right')) - 1
    if ts[k] == 0:
        return points[k]['lat'], points[k]['lon']
    if ts[k + 1] - ts[k] > 6.5:
        return None
    i0 = max(0, min(k - 1, len(ts) - 4))
    n = slice(i0, i0 + 4)
    x = ts[n]
    w = np.array([np.prod([-x[b] / (x[a] - x[b]) for b in range(len(x)) if b != a]) for a in range(len(x))])
    return tuple(float(sum(w * np.array([p[q] for p in points[n]]))) for q in ('lat', 'lon'))


def slid(p, frm, to):
    """The field with what is round `frm` moved to `to`: whole near the storm, less and less farther out, nothing from 2,000 km on."""
    y, x = np.meshgrid(LA, LO, indexing='ij')
    w = np.exp(-(dist(y, x, *to) / 900) ** 2)
    dj, di = (to[0] - frm[0]) / -.25, (to[1] - frm[1]) / .25
    jj, ii = np.indices(p.shape)
    return nd.map_coordinates(p, [jj - w * dj, ii - w * di], order=1, mode='nearest')


def isobars(p, step=4):
    """[[hPa, [lon, lat, lon, lat ...]], ...]"""
    import contourpy
    c = contourpy.contour_generator(LO, LA, nd.gaussian_filter(p, 1.6))
    out = []
    for v in range(int(np.ceil(p.min() / step)) * step, int(p.max()) + 1, step):
        for ln in c.lines(float(v)):
            if len(ln) < 14:
                continue
            ln = np.vstack([ln[::2], ln[-1:]])
            out.append([v, [round(float(k), 2) for k in ln.ravel()]])
    return out


def pressure(p):
    """The pressure the isobars are drawn from, every half degree of the part on show in tenths of a hPa above 900: for a map that has them move from hour
    to hour (the live stream) and draws them itself."""
    p = nd.gaussian_filter(p, 1.6)
    j, i = [int(np.argmin(np.abs(LA - v))) for v in (70, 35)], [int(np.argmin(np.abs(LO - v))) for v in (-45, 25)]
    q = p[j[0]:j[1] + 1:2, i[0]:i[1] + 1:2]
    return dict(la=70, lo=-45, d=.5, ny=q.shape[0], nx=q.shape[1], q=[int(v) for v in np.round((q.ravel() - 900) * 10)])


def here(folder, ahead=False):
    """The runs that are here: {model: [(run, points, file of its pressure)]}, the oldest first: of the models that say where the storm is, or (`ahead`) only
    of the one that forecasts it."""
    runs = {}
    for f in sorted((folder / 'runs').glob('*.json')):
        j = json.loads(f.read_text())
        if j['storm'] == STORM['id'] and j['model'] in MODELS and (j['model'] == AHEAD) == ahead and len(j['points']) >= 3 and f.with_suffix('.npz').exists():
            runs.setdefault(j['model'], []).append((at(j['run']), j['points'], f.with_suffix('.npz')))
    return runs


_kept = {}


def field(f, t, run, pts, c0):
    """The run's pressure at an hour; between two of its steps, both slid to where the low is then (`c0`)."""
    if f not in _kept:
        z = np.load(f)
        _kept[f] = {int(h): k for k, h in enumerate(z['h'])}, z['p']
    at_, q = _kept[f]
    h = (t - run) / H
    lo_, hi = max((k for k in at_ if k <= h), default=None), min((k for k in at_ if k >= h), default=None)
    if lo_ is None or hi is None:
        return None
    get = lambda k: q[at_[k]].astype('f4') / 100 + 1000                                       # noqa: E731
    if lo_ == hi:
        return get(lo_)
    w, out = (h - lo_) / (hi - lo_), 0
    for k, part in ((lo_, 1 - w), (hi, w)):
        c = spot(pts, run + k * H)
        out = out + part * (slid(get(k), c[:2], c0) if c else get(k))
    return out


def at_hour(runs, t, before=None):
    """The newest run of each model that had begun by an hour, with its low then, without one that has gone its own way: [(model, run, points, file, low)]"""
    got = []
    for m, rs in runs.items():
        ready = [r for r in rs if r[0] <= t]
        for run, pts, f in reversed(ready or rs[:1]):
            s = spot(pts, t)
            if s:
                got.append((m, run, pts, f, s))
                break
    return [got[k] for k in rank([(g[4][0], g[4][1], 300 + 5 * max(0, (t - g[1]) / H)) for g in got], before)] if got else []


def carried(h):
    """How much of what the storm is off the forecasts' way now is left after so many hours, north and east. From 45 runs of nine models for Storm Éric
    (31 Dec 2026): of what a run was off the middle of them all at 20 UTC, it still was off by all two to seven hours later, and by 0.7 (north) and 0.5
    (east) ten to twenty-eight hours later."""
    return max(.7, min(1, 1.2 - .05 * h)), max(.4, min(1, 1.25 - .075 * h))


def ways(folder, runs, now):
    """The newest run of every model there is, those of models.py with them: [points], none older than a day."""
    new = {m: (rs[-1][0], rs[-1][1]) for m, rs in runs.items()}
    for f in (folder / 'models').glob('*.json'):
        j = json.loads(f.read_text())
        if j['storm'] == STORM['id'] and len(j['points']) >= 3 and (j['model'] not in new or at(j['run']) > new[j['model']][0]):
            new[j['model']] = at(j['run']), j['points']
    return [p for r, p in new.values() if now - r < 24 * H]


def middle(all_, t, before=None):
    """The average place of the storm in the newest runs at an hour, or None."""
    got = [s for p in all_ if (s := place(p, t))]
    if len(got) < 2:
        return None
    keep = rank([(s[0], s[1], 350) for s in got], before)
    return tuple(float(np.mean([got[k][j] for k in keep])) for j in (0, 1))


def measured(folder):
    try:
        j = json.loads((folder / 'measured.json').read_text())
        return {at(k): c for k, c in j['centres'].items()} if j['storm'] == STORM['id'] else {}
    except (OSError, ValueError, KeyError):
        return {}


def steadied(gone, real):
    """What each measured hour is off the models' way, held to its neighbours: an hour has ten readings or so and can be 50 km out, and a storm of this size
    does not swerve and come back within two hours. Every hour counts for as much as it is certain, less the farther away it is in time."""
    return {k: sum(math.exp(-0.5 * ((q - k) / H / 1.5) ** 2) / max(real[q]['room'], 15) ** 2 * d for q, d in gone.items())
            / sum(math.exp(-0.5 * ((q - k) / H / 1.5) ** 2) / max(real[q]['room'], 15) ** 2 for q in gone) for k in gone}


def join_job(folder):
    runs = here(folder)
    if not runs:
        raise SystemExit('no run has the storm')
    lines, track, now = folder / 'lines', [], datetime.now(timezone.utc)
    real, all_ = measured(folder), ways(folder, {**runs, **here(folder, True)}, now)
    real = {k: c for k, c in real.items() if k <= now}
    last = max(real, default=None)
    if last and now - last > 6 * H:
        last = None                                         # too old to say anything of the hours to come
    off = None
    if last:                                                # what it is off their way: over the last three hours, so that one reading does not throw it about
        d = [(real[k]['lat'] - m[0], real[k]['lon'] - m[1]) for k in real if last - k < 2.5 * H and (m := middle(all_, k, (real[k]['lat'], real[k]['lon'])))]
        off = tuple(np.mean(d, 0)) if d else None
    three = lambda k: np.mean([g[4][:3] for g in at_hour(runs, k, (real[k]['lat'], real[k]['lon']))], 0)                      # noqa: E731
    gone = {k: np.array([real[k][q] for q in ('lat', 'lon', 'hpa')]) - three(k) for k in real}
    gone = steadied(gone, real)
    ahead = here(folder, True).get(AHEAD, [])
    fields = folder / 'fields'
    for d in (lines, fields):
        d.mkdir(exist_ok=True)
    t, used, way = T_FROM - 3 * H, {}, []
    while t <= T_END:
        # near one another, or the one that has gone its own way is not asked; the storm goes on as it has gone
        next_ = None if not way else way[-1] if len(way) < 2 else tuple(2 * way[-1][k] - way[-2][k] for k in (0, 1))
        got = at_hour(runs, t, next_)
        if got:
            la, lo, hpa = (float(np.mean([g[4][k] for g in got])) for k in range(3))
            seen = real.get(t)
            if gone and t <= max(gone):                     # an hour between two that are measured, or shortly before the first, is no corner in the way
                a, b = max((k for k in gone if k <= t), default=None), min(k for k in gone if k >= t)
                d = gone[b] * max(0, 1 - (b - t) / (6 * H)) if a is None else gone[a] if a == b else gone[a] + (gone[b] - gone[a]) * ((t - a) / (b - a))
                la, lo, hpa = la + float(d[0]), lo + float(d[1]), hpa + float(d[2])
            elif t > now and (best := next(((AHEAD, r, p, f, s) for r, p, f in reversed(ahead) if now - r < 24 * H and (s := spot(p, t))), None)):
                got = [best]                                # the newest run that has the hour, as it stands
                la, lo, hpa = best[4][:3]
            elif off and t > last and (m := middle(all_, t, next_)):
                h = (t - last) / H
                a, b = carried(h)
                la, lo, hpa = m[0] + a * off[0], m[1] + b * off[1], hpa + float(gone[last][2] * np.exp(-h / 6))
            gu = [g[4][3] for g in got if g[4][3] is not None]
            way.append((la, lo))
            track.append(dict(t=iso(t), lat=round(la, 2), lon=round(lo, 2), hpa=round(hpa, 1), gust=round(float(np.median(gu))) if gu else None,
                              spread=round(float(max(dist(la, lo, g[4][0], g[4][1]) for g in got))), n=len(got), **(dict(measured=1) if seen else {})))
            key = '+'.join(f'{g[0]}{g[1]:%d%H}' for g in got)
            out = lines / f'{t:%Y%m%dT%HZ}.json'
            if t <= now + 30 * H and t >= now - 50 * H:
                old = json.loads(out.read_text()) if out.exists() else {}
                # drawn anew for other runs, and when the centre has moved more than a few kilometres since
                if old.get('of', '').split('@')[0] != key or 'at' not in old or dist(la, lo, *old['at']) > 6 or not (fields / out.name).exists():
                    F = [slid(p, g[4][:2], (la, lo)) for g in got if (p := field(g[3], t, g[1], g[2], g[4][:2])) is not None]
                    if F:
                        p, head = np.mean(F, 0), dict(t=iso(t), of=f'{key}@{la:.2f},{lo:.2f}', at=[round(la, 3), round(lo, 3)])
                        put(fields / out.name, json.dumps(head | pressure(p), separators=(',', ':')))
                        put(out, json.dumps(head | dict(lines=isobars(p)), separators=(',', ':')))
            for m, run, *_ in got:
                used[m] = max(used.get(m, run), run)
        t += H
    if len(track) < 3:
        raise SystemExit('the storm is not in the runs')
    for p in track:
        f = lines / f'{at(p["t"]):%Y%m%dT%HZ}.json'
        p['lines'] = json.loads(f.read_text())['of'] if f.exists() else None
    seen = real.get(last) if last else None
    put(folder / 'track.json', json.dumps(dict(storm=STORM['id'], updated=iso(now), track=track, measured=seen and dict(
        t=seen['t'], n=seen['n'], room=seen['room'], north=round(float(off[0]) * KM) if off else None, forecasts=len(all_)),
                                               models=[dict(id=m, name=NAMES[m], run=iso(r)) for m, r in used.items() if m != AHEAD],
                                               forecast=dict(id=AHEAD, name=NAMES[AHEAD], run=iso(used[AHEAD])) if AHEAD in used else None)))
    print(f'{len(track)} hours from {track[0]["t"]} to {track[-1]["t"]}, {sum(bool(p["lines"]) for p in track)} with isobars')


if __name__ == '__main__':
    job, folder = sys.argv[1], Path(sys.argv[2])
    if job == 'run':
        run_job(folder, sys.argv[3], at(sys.argv[4]))
    else:
        join_job(folder)
