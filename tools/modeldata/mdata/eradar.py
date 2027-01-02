"""The radar of the whole of Europe, a picture every five minutes (2 January 2027, for the Live Data page: "make it into literally
windy.com, with lots of live data layers", "make the estimates better and more realistic, with precip dissipating, and moving and
becoming more intense", "make it so you can view the whole days radar").

    python -m mdata.eradar update        (run by the server every minute: server/livedata)

Sources (both official, keyless):
    EUMETNET OPERA   CIRRUS, the composite of all the national weather services' radars: the strongest echo over each square kilometre,
                     every 5 minutes, 5 to 10 minutes after its time (s3.r1.cloud.eumetsat.int, CC BY 4.0). Its echoes are turned into
                     rain by the usual rule (Z = 200 R^1.6).
    Met Office       the 1 km composite of the UK and Ireland, every 15 minutes (mdata/live.py): rain rates put right against gauges.

A picture (`frame`): where the Met Office sees, its rain: its own image on the quarter-hours, and at the five minutes between them what
mdata/between.py makes of its images and the scans. Everywhere else, and more and more towards the edge of what it sees, the European scan.
It is made again when a better one of the Met Office's is there (the scan alone at first, then the image), under a new version number.

How it is kept, in the scans' own grid (equal areas about 55 N 10 E, 3800 x 4400 squares of 1 km): a byte a square, 0 dry, 255 not seen, else
the rate on an even scale of its logarithm (`code`); at 1, 2 and 4 km; cut into tiles of 512 squares, each packed on its own, so that the server
can send just the ones in view without unpacking anything (server/livedata/packs.js puts them in one answer). With it goes how the rain moves, so that the
page can carry it from one picture to the next.

    live/eradar/<stamp>.pk          the pictures, 26 hours of them
    live/eradar/phase/<stamp>.gz    what falls where (rain, sleet, snow, freezing rain), a quarter of an hour at a time, 4 km
    live/eradar/ahead/<stamp>.pk    the hours to come: the newest picture carried on, and MWUK SHORT
    live/eradar/uk/<stamp>.npz      the scan over the UK on the site's 1 km grid, for mdata/between.py
    live/eradar/index.json          what there is
"""
from __future__ import annotations

import gzip
import io
import json
import os
import struct
import sys
import time
import traceback
import zlib
from datetime import datetime, timedelta, timezone

import numpy as np
from scipy import ndimage

from .common import DATA, GRIDS, frames_root, read_frame, write_json

LIVE = DATA / 'live'
OUT = LIVE / 'eradar'
BUCKET = 'https://s3.r1.cloud.eumetsat.int/openradar-24h'
STEP = 5                                            # minutes
KEEP_H = 26
NX, NY = 3800, 4400                                 # the scans' squares
GRID = dict(lat0=55.0, lon0=10.0, x0=-1950000.0, y_top=2100000.0, dx=1000.0, nx=NX, ny=NY)       # x0, y_top: the corner of the first square
PROJ = '+proj=laea +lat_0=55 +lon_0=10 +x_0=0 +y_0=0 +ellps=WGS84 +units=m +no_defs'
TILE = 512
LEVELS = (1, 2, 4)                                  # km a cell
R_LO, R_HI, STEPS = 0.06, 200.0, 249                # mm/h: code 1 is R_LO, code 250 is R_HI
SEEN = 255                                          # the code of a square no radar sees
EDGE_KM = 70                                        # over how far in from the edge of what the Met Office sees its rain takes over
SAME_MIN = 8                                        # the motion found for one picture serves those so near in time
FLOW_KM, FLOW_TOP = 64, 12.7                        # the motion is kept for squares so wide; km in five minutes, at most (152 km/h)
AHEAD_KEEP = 10                                     # hours ahead
CYCLE_S = 50                                        # of each minute's cycle, at most (catching up comes after what is new)
OLD_S = 25                                          # ... and for the day before, when it is being filled in, at most this much of it
MADE = 1                                            # raise it when pictures are made another way: all are made again


def _stamp(t):
    return f'{t:%Y%m%dT%H%M}'


def _time(s):
    return datetime.strptime(s, '%Y%m%dT%H%M').replace(tzinfo=timezone.utc)


# ── rates and their codes ───────────────────────────────────────────────────
_LN = np.log(R_HI / R_LO)


def code(rate):
    """mm/h (NaN: not seen) as bytes."""
    with np.errstate(divide='ignore', invalid='ignore'):
        c = 1 + np.rint((STEPS / _LN) * np.log(np.maximum(rate, 1e-9) / R_LO))
    c = np.where(rate >= R_LO, np.clip(c, 1, STEPS + 1), 0)
    return np.where(np.isfinite(rate), c, SEEN).astype(np.uint8)


RATES = np.concatenate([[0.0], R_LO * np.exp(_LN * np.arange(STEPS + 1) / STEPS), np.zeros(256 - STEPS - 2)]).astype(np.float32)
RATES[SEEN] = np.nan


def coarser(rate, k=2):
    """The mean of k x k squares, of those that are seen."""
    b = rate.reshape(rate.shape[0] // k, k, rate.shape[1] // k, k)
    ok = np.isfinite(b)
    n = ok.sum((1, 3))
    s = np.where(ok, b, 0).sum((1, 3))
    return np.where(n * 2 >= k * k, s / np.maximum(n, 1), np.nan).astype(np.float32)


# ── packs: tiles that can be joined without being unpacked ──────────────────
def _part(raw):
    """Bytes packed as a piece of a larger stream: whole bytes, nothing in it that looks back before its beginning."""
    c = zlib.compressobj(8, zlib.DEFLATED, -15)
    return c.compress(raw) + c.flush(zlib.Z_FULL_FLUSH)


def write_pack(path, levels, flow, head):
    """levels: {km a cell: bytes (rows, columns)}; flow: (2, rows, columns), km across and down in five minutes."""
    blobs, at, meta = [], 0, []

    def add(raw):
        nonlocal at
        b = _part(raw)
        blobs.append(b)
        ref = [at, len(b), zlib.crc32(raw)]
        at += len(b)
        return ref
    for km in sorted(levels):
        a = levels[km]
        ny, nx = -(-a.shape[0] // TILE), -(-a.shape[1] // TILE)
        refs = []
        for j in range(ny):
            for i in range(nx):
                t = np.zeros((TILE, TILE), np.uint8)
                c = a[j * TILE:(j + 1) * TILE, i * TILE:(i + 1) * TILE]
                t[:c.shape[0], :c.shape[1]] = c
                refs.append(0 if not t.any() else add(t.tobytes()))
        meta.append({'km': km, 'nx': nx, 'ny': ny, 'tiles': refs})
    f = np.clip(np.rint(flow * (127.0 / FLOW_TOP)) + 128, 1, 255).astype(np.uint8)
    h = {**head, 'tile': TILE, 'levels': meta, 'flow': {'nx': f.shape[2], 'ny': f.shape[1], 'at': add(np.moveaxis(f, 0, -1).tobytes())}}
    h = json.dumps(h, separators=(',', ':')).encode()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(f'.{os.getpid()}.part')
    tmp.write_bytes(struct.pack('<4sI', b'MWP1', len(h)) + h + b''.join(blobs))
    _replace(tmp, path)


def _replace(tmp, path):
    for _ in range(20):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            time.sleep(0.1)
    os.replace(tmp, path)


def read_pack(path, km):
    """A level of a pack as rates, and its head."""
    b = path.read_bytes()
    n = struct.unpack('<4sI', b[:8])[1]
    h = json.loads(b[8:8 + n])
    L = next(x for x in h['levels'] if x['km'] == km)
    out = np.zeros((L['ny'] * TILE, L['nx'] * TILE), np.uint8)
    for k, ref in enumerate(L['tiles']):
        if ref:
            a = 8 + n + ref[0]
            j, i = divmod(k, L['nx'])
            out[j * TILE:(j + 1) * TILE, i * TILE:(i + 1) * TILE] = np.frombuffer(zlib.decompressobj(-15).decompress(b[a:a + ref[1]]), np.uint8).reshape(TILE, TILE)
    return RATES[out[:NY // km, :NX // km]], h


# ── the scans ───────────────────────────────────────────────────────────────
def key_of(t):
    return f'{BUCKET}/{t:%Y/%m/%d}/OPERA/COMP/OPERA@{t:%Y%m%dT%H%M}@0@DBZH.h5'


def read_scan(blob):
    """The rain of a scan, mm/h on the squares of 1 km, NaN where no radar sees."""
    import h5py
    out = np.empty((NY, NX), np.float32)
    with h5py.File(io.BytesIO(blob), 'r') as h:
        d = h['dataset1/data1/data']
        if d.shape != out.shape:
            raise RuntimeError(f'the scan is {d.shape}')
        w = h['dataset1/data1/what'].attrs
        nodata, dry = float(w['nodata']), float(w['undetect'])
        for a in range(0, NY, 880):                                              # (a part at a time: whole it is 134 MB)
            v = d[a:a + 880].astype(np.float32)
            r = np.power(10.0, np.clip(v, -10, 56) * 0.0625, dtype=np.float32) * np.float32(200 ** -0.625)
            r[(v == np.float32(dry)) | (r < 0.08)] = 0
            r[v == np.float32(nodata)] = np.nan
            out[a:a + 880] = r
    return unspeckled(out)


def unspeckled(r):
    """Without the lone squares that are an aircraft, a ship or a wind farm: an echo needs company, three more in the 5 x 5 squares round it."""
    wet = (r > 0).astype(np.uint8)
    n = ndimage.uniform_filter1d(ndimage.uniform_filter1d(wet.astype(np.int16) * 25, 5, axis=0, mode='constant'), 5, axis=1, mode='constant')
    r[(wet == 1) & (n < 4)] = 0
    return r


# ── from grid to grid ───────────────────────────────────────────────────────
def _kept(name, make):
    f = OUT / f'{name}.npz'
    if f.exists():
        with np.load(f) as z:
            return [z[k] for k in z.files]
    v = make()
    f.parent.mkdir(parents=True, exist_ok=True)
    tmp = f.with_suffix(f'.{os.getpid()}.npz')
    np.savez_compressed(tmp, *v)
    _replace(tmp, f)
    return list(v)


def _uk_from_scan():
    """For each square of the UK's 1 km grid the square of the scan it lies in (flat), or -1."""
    from pyproj import Transformer
    from .live import _ll1km
    lon, lat = _ll1km()
    x, y = Transformer.from_crs('EPSG:4326', PROJ, always_xy=True).transform(lon, lat)
    i, j = np.floor((x - GRID['x0']) / 1000).astype(np.int64), np.floor((GRID['y_top'] - y) / 1000).astype(np.int64)
    return [np.where((i >= 0) & (i < NX) & (j >= 0) & (j < NY), j * NX + i, -1).astype(np.int32)]


def _scan_from(grid, half):
    """(first row, last row, first column, last column, index): the part of the scan's grid that another of the site's grids covers, and for each of its squares
    the other's cell (flat; -1 off it). half: the other's cells are halves (the UK's 1 km)."""
    from pyproj import Transformer
    g = GRIDS[grid]
    dx = g['dx'] / (2 if half else 1)
    nx, ny = g['nx'] * (2 if half else 1), g['ny'] * (2 if half else 1)
    px = f"+proj=laea +lat_0={g['lat0']} +lon_0={g['lon0']} +x_0=0 +y_0=0 +ellps=WGS84 +units=m +no_defs"
    X, Y = np.meshgrid(GRID['x0'] + 1000 * (np.arange(NX, dtype=np.float64) + 0.5), GRID['y_top'] - 1000 * (np.arange(NY, dtype=np.float64) + 0.5))
    x, y = Transformer.from_crs(PROJ, px, always_xy=True).transform(X, Y)
    i = np.floor((x - (g['x0'] - g['dx'] / 2)) / dx).astype(np.int64)
    j = np.floor(((g['y_top'] + g['dx'] / 2) - y) / dx).astype(np.int64)
    ok = (i >= 0) & (i < nx) & (j >= 0) & (j < ny)
    r, c = np.flatnonzero(ok.any(1)), np.flatnonzero(ok.any(0))
    box = (r[0], r[-1] + 1, c[0], c[-1] + 1)
    cut = np.s_[box[0]:box[1], box[2]:box[3]]
    return [np.array(box), np.where(ok, j * nx + i, -1)[cut].astype(np.int32)]


_G = {}


def uk_index():
    if 'uk' not in _G:
        _G['uk'] = _kept('uk_from_scan', _uk_from_scan)[0]
    return _G['uk']


def scan_index():
    if 'scan' not in _G:
        _G['scan'] = _kept('scan_from_uk', lambda: _scan_from('uk', True))
    return _G['scan']


def scan_uk(t):
    """The scan at t over the UK, on the site's 1 km grid (mm/h, NaN: not seen), or None. For mdata/between.py."""
    f = OUT / 'uk' / f'{_stamp(t)}.npz'
    try:
        with np.load(f) as z:
            return RATES[z['c']]
    except (OSError, ValueError, KeyError):
        return None


def says(seen):
    """How much the Met Office's rain counts at each square of the UK's 1 km grid: all of it, but less from EDGE_KM within the edge of what it sees."""
    d = ndimage.distance_transform_edt(np.pad(seen[::4, ::4], 1))[1:-1, 1:-1] * 4.0
    w = np.clip((d - 6) / EDGE_KM, 0, 1)
    w = (w * w * (3 - 2 * w)).astype(np.float32)
    return np.repeat(np.repeat(w, 4, 0), 4, 1)[:seen.shape[0], :seen.shape[1]]


def uk_source(t, mids):
    """The Met Office's rain at t: (what it is, file), the best there is: 'image', 'mid' (between two images or carried on), or None."""
    f = LIVE / 'radar' / f'{_stamp(t)}.bin'
    if f.exists():
        return 'image', f
    n = mids.get(_stamp(t))
    return ('mid', LIVE / 'radar_mid' / f'{n}.bin') if n else (None, None)


def with_uk(scan, f):
    """The scan with the Met Office's rain where it sees."""
    a = read_frame(f)[0]
    w = says(np.isfinite(a))
    box, idx = scan_index()
    cut = np.s_[box[0]:box[1], box[2]:box[3]]
    on = idx >= 0
    k = np.where(on, idx, 0)
    ra, rw = a.ravel()[k], np.where(on, w.ravel()[k], 0)
    s = scan[cut]
    got = np.isfinite(ra)
    both = rw * np.nan_to_num(ra) + (1 - rw) * np.nan_to_num(s)
    scan[cut] = np.where(got & np.isfinite(s), both, np.where(got, ra, s))
    return scan


# ── how the rain moves ──────────────────────────────────────────────────────
def moves_at(t, maps):
    """The motion about time t (mdata/motion.py, on squares of 4 km), or None where too little falls to tell. Kept: what was found for a picture within SAME_MIN
    of it will do. maps: a call for [(time, 4 km map)] of the last few pictures."""
    from .motion import motion
    d = OUT / 'moves'
    near = sorted((abs((_time(f.stem) - t).total_seconds()), f) for f in d.glob('*.npz') if len(f.stem) == 13) if d.exists() else []
    if near and near[0][0] <= SAME_MIN * 60:
        try:
            with np.load(near[0][1]) as z:
                return (z['v'], int(z['every'])) if z['v'].size else None
        except (OSError, ValueError, KeyError):
            pass
    use = sorted(maps(), key=lambda p: p[0])
    m = motion([a for _, a in use], [(x - t).total_seconds() / 3600 for x, _ in use], 4.0) if len(use) > 1 else None
    if len(use) > 1:
        d.mkdir(parents=True, exist_ok=True)
        tmp = d / f'{_stamp(t)}.{os.getpid()}.npz'
        np.savez_compressed(tmp, v=np.zeros(0) if m is None else m[0], every=0 if m is None else m[1])
        _replace(tmp, d / f'{_stamp(t)}.npz')
    return m


def flow_of(m, hours=1.0):
    """Km across and down in five minutes, on squares of FLOW_KM, of a motion."""
    from .motion import _at
    ny, nx = -(-NY // FLOW_KM), -(-NX // FLOW_KM)
    if m is None:
        return np.zeros((2, ny, nx), np.float32)
    k = FLOW_KM // 4
    v = _at(m, *np.meshgrid(k * (np.arange(ny) + 0.5), k * (np.arange(nx) + 0.5), indexing='ij'), hours)
    return np.stack([v[1], v[0]]).astype(np.float32) * 4.0 * STEP / 60


# ── a picture ───────────────────────────────────────────────────────────────
def _levels(rate):
    two = coarser(rate)
    four = coarser(two)
    return {1: code(rate), 2: code(two), 4: code(four)}, four


def make(t, scan, src, f, small):
    """The picture of time t, from its scan and the Met Office's rain f. small(time): the 4 km map of another, or None."""
    rate = with_uk(scan, f) if f is not None else scan
    lv, four = _levels(rate)

    def near():                                                                  # a quarter of an hour away tells it best
        got = []
        for m in (-15, 15, -20, 20, -10, 10):
            a = small(t + timedelta(minutes=m))
            if a is not None:
                got.append((t + timedelta(minutes=m), a))
            if len(got) == 2:
                break
        return got + [(t, four)]
    write_pack(OUT / f'{_stamp(t)}.pk', lv, flow_of(moves_at(t, near)), {'t': t.isoformat(), 'src': src, 'made': MADE})
    return four


# ── the index ───────────────────────────────────────────────────────────────
def _state():
    try:
        s = json.loads((OUT / 'state.json').read_text())
        return s if s.get('made') == MADE else {'made': MADE, 'frames': {}, 'none': {}}
    except (OSError, ValueError):
        return {'made': MADE, 'frames': {}, 'none': {}}


def _index(state, now):
    frames = [[s, v['v'], v['src']] for s, v in sorted(state['frames'].items())]
    phases = sorted(f.stem for f in (OUT / 'phase').glob('*.gz')) if (OUT / 'phase').exists() else []
    ahead = state.get('ahead') or {}
    last = frames[-1][0] if frames else None
    write_json(OUT / 'index.json', {
        'updated': now.isoformat(), 'grid': GRID, 'tile': TILE, 'levels': list(LEVELS), 'scale': {'lo': R_LO, 'hi': R_HI, 'steps': STEPS},
        'flow': {'km': FLOW_KM, 'top': FLOW_TOP}, 'step': STEP, 'frames': frames, 'phase': [[s, state.get('phase', {}).get(s, 0)] for s in phases],
        'ahead': [[s, v] for s, v in sorted(ahead.items()) if last is None or s > last], 'sums': state.get('sums') or {},
    })


def mids_there():
    """{time's stamp: the name of the picture worked out for it} (mdata/between.py)."""
    try:
        return {n[:13]: n for n in json.loads((LIVE / 'radar_type_mid' / 'index.json').read_text())['names']}
    except (OSError, ValueError, KeyError):
        return {}


def update(now=None):
    from nova.io_aws import get
    now = now or datetime.now(timezone.utc)
    t0 = time.time()
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / 'uk').mkdir(exist_ok=True)
    st = _state()
    fr, none = st['frames'], st['none']
    end = now.replace(second=0, microsecond=0) - timedelta(minutes=now.minute % STEP)
    times = [end - timedelta(minutes=STEP * k) for k in range(int((KEEP_H - 1.5) * 60 / STEP))]
    mids = mids_there()
    four = {}                                                                    # the 4 km maps read in this cycle
    made = got = 0
    errs = []

    def small(t):
        if t not in four:
            try:
                four[t] = read_pack(OUT / f'{_stamp(t)}.pk', 4)[0]
            except (OSError, StopIteration, ValueError, struct.error, zlib.error):
                four[t] = None
        return four[t]

    for t in times:
        if time.time() - t0 > (CYCLE_S if now - t < timedelta(hours=1) else OLD_S):
            break
        s = _stamp(t)
        src, f = uk_source(t, mids)
        want = f'{src}:{f.stem}' if f is not None else 'scan'
        have = fr.get(s)
        if have and have['from'] == want:
            continue
        rank = {'image': 2, 'mid': 1}
        if have and rank.get(src, 0) < rank.get(have['src'], 0):
            continue                                                             # never back to less
        raw = OUT / 'scan' / f'{s}.pk'
        try:
            if raw.exists():
                scan = read_pack(raw, 1)[0]
            else:
                k = none.get(s, 0)
                if k and (now - t > timedelta(hours=1)) and k >= 6:
                    continue                                                     # asked for often enough: it never came
                try:
                    scan = read_scan(get(key_of(t), tries=1, timeout=40))
                except Exception as e:                                           # not there yet, or not at all
                    if now - t > timedelta(minutes=12):
                        none[s] = k + 1
                    if f is None or now - t < timedelta(minutes=12):
                        continue
                    scan = np.full((NY, NX), np.nan, np.float32)                 # the Met Office's alone
                    errs.append(f'{s}: {type(e).__name__}')
                else:
                    got += 1
                    c = code(scan)
                    idx = uk_index()
                    u = np.where(idx >= 0, c.ravel()[np.maximum(idx, 0)], SEEN).astype(np.uint8)
                    tmp = OUT / 'uk' / f'{s}.{os.getpid()}.npz'
                    np.savez_compressed(tmp, c=u)
                    _replace(tmp, OUT / 'uk' / f'{s}.npz')
                    if src != 'image':                                           # kept until the Met Office's own image or the last of its pictures is in
                        write_pack(raw, {1: c}, np.zeros((2, 1, 1), np.float32), {'t': t.isoformat()})
            four[t] = make(t, scan, src or 'scan', f, small)
            fr[s] = {'v': (have or {}).get('v', 0) + 1, 'src': src or 'scan', 'from': want}
            none.pop(s, None)
            made += 1
            if made % 6 == 0:
                _index(st, now)
                write_json(OUT / 'state.json', st)
        except Exception as e:                                                   # one that fails holds up none of the others
            errs.append(f'{s}: {type(e).__name__}: {e}')
            if len(errs) > 6:
                break

    # what is too old
    cut = now - timedelta(hours=KEEP_H)
    for s in [s for s in fr if _time(s) < cut]:
        del fr[s]
    for s in [s for s in none if _time(s) < cut]:
        del none[s]
    for d, old in ((OUT, cut), (OUT / 'uk', cut), (OUT / 'scan', now - timedelta(hours=3)), (OUT / 'phase', cut), (OUT / 'moves', cut)):
        for f in d.glob('????????T????.*') if d.exists() else []:
            if _time(f.name[:13]) < old:
                f.unlink(missing_ok=True)
    try:
        from . import eradar_more
        note = eradar_more.update(st, now, small, CYCLE_S - (time.time() - t0))
    except Exception as e:
        note = f'more failed: {type(e).__name__}: {e}'
        traceback.print_exc()
    _index(st, now)
    write_json(OUT / 'state.json', st)
    print(f'eradar: {made} made, {got} scans, {len(fr)} there; {note}' + (f'; {errs[:3]}' if errs else '') + f' in {time.time() - t0:.0f} s', flush=True)


if __name__ == '__main__':
    try:
        {'update': update}[sys.argv[1]]()
    except Exception:
        traceback.print_exc()
        sys.exit(1)
