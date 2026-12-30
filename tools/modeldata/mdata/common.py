"""Model Data viewer: the display grids, frame encoding and file locations.

Two display grids, both Lambert azimuthal equal-area on the WGS84 ellipsoid:
  uk  the Met Office UKV grid itself: centred 54.9 N 2.5 W, 1042 x 970 cells at exactly 2 km.
      UKV is shown cell for cell, with no resampling at all; the live radar, satellite and the
      current-conditions analysis are on it too.
  eu  the global models' grid (Met Office Global, ECMWF IFS/AIFS/ENS, NOAA GFS/GEFS): centred
      50 N 12 W, 1083 x 708 cells at 8 km, from the US east coast across the Atlantic to the
      Volga, and from Svalbard's latitude down into the Sahara (26 Oct 2026, at the user's
      request: the whole of Europe, most of the Atlantic and part of North Africa).
A process works on one grid, chosen by MDATA_GRID (the server sets it per model; `uk` when
unset). Each grid has its own frames and static layers, so a model's frames never mix grids.

Frames are one byte per cell (0..254 = value, 255 = no data), quantised linearly or on a
square-root scale per variable, with the scale in a small JSON header, then gzip-compressed.
"""
from __future__ import annotations

import gzip
import json
import os
import struct
import sys
import threading
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent                                    # tools/modeldata
REPO = ROOT.parents[1]                                # myweatheruk-selfhost
sys.path.insert(0, str(REPO / 'tools' / 'tcm-nova'))  # AWS/GRIB/NetCDF helpers shared with TCM NOVA

from nova import io_aws   # noqa: E402

# NOAA's own copies on Google are out as early as Amazon's (GFS 1 min earlier to 14 s later, GEFS up to 3 min later) and gave the server the same 0.9 MB in
# 0.6 to 1.4 s of which Amazon had given a third at the most after 6 s (30 Dec 2026)
io_aws.MIRROR.update({'https://noaa-gfs-bdp-pds.s3.amazonaws.com/': 'https://storage.googleapis.com/global-forecast-system/',
                      'https://noaa-gefs-pds.s3.amazonaws.com/': 'https://storage.googleapis.com/gfs-ensemble-forecast-system/'})

# Background work gives way on the disk (16 Nov 2026). The frames live on an external USB hard drive,
# and after the PC had been off the warming's reads and writes queued every frame someone was waiting
# for behind them: a run's 77 frames took 30-90 s to reach the page. Windows' background mode drops a
# process's disk and processor priority to very low, so whatever a person is waiting for goes first.
if os.environ.get('MDATA_LANE') == 'background' and os.name == 'nt':
    try:
        import ctypes
        _k = ctypes.windll.kernel32
        _k.GetCurrentProcess.restype = ctypes.c_void_p                  # a 64-bit handle, not ctypes' default int
        _k.SetPriorityClass.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
        BACKGROUND_MODE = bool(_k.SetPriorityClass(_k.GetCurrentProcess(), 0x00100000))   # PROCESS_MODE_BACKGROUND_BEGIN
    except Exception:
        BACKGROUND_MODE = False

_EXT = Path('D:/MyWeatherUK-data/modeldata')
DATA = Path(os.environ.get('MODELDATA_DIR', _EXT if Path('D:/').exists() else REPO / 'server' / 'data' / 'modeldata'))
FRAMES = DATA / 'frames'
STATIC = DATA / 'static'

GRIDS = {
    'uk': dict(lat0=54.9, lon0=-2.5, nx=1042, ny=970, dx=2000.0, x0=-1158000.0, y_top=902000.0),
    # the wide grid grown to Alaska, Canada, Greenland, the Arctic, all of Scandinavia, North Africa,
    # Mexico and the Caribbean (15 Nov 2026, at the user's request; it was 1083 x 708 cells of 8 km)
    'eu': dict(lat0=50.0, lon0=-12.0, nx=1273, ny=1085, dx=10000.0, x0=-7705000.0, y_top=6855000.0),
}
# every model's grid: the UKV (and everything live and observed) on its own, the rest on the wide one;
# DWD ICON-EU (6.5 km) on both, as two entries: 'icon' on the UKV's 2 km grid, 'icon_europe' wide
MODEL_GRID = {'ukv': 'uk', 'icon': 'uk', 'mix': 'uk', 'arome': 'uk', 'consensus': 'uk'}   # AROME 2.5 km: on the UK's 2 km grid
grid_of = lambda model: MODEL_GRID.get(model, 'eu')   # noqa: E731
GRID = os.environ.get('MDATA_GRID', 'uk')
if GRID not in GRIDS:
    GRID = 'uk'
_G = GRIDS[GRID]
PROJ = f"+proj=laea +lat_0={_G['lat0']} +lon_0={_G['lon0']} +x_0=0 +y_0=0 +ellps=WGS84 +units=m +no_defs"
NX, NY, DX = _G['nx'], _G['ny'], _G['dx']
X0 = _G['x0']                                         # centre of the westernmost column
Y_TOP = _G['y_top']                                   # centre of the northernmost row (row 0 = north)
# each grid keeps its own frames and static layers ('uk' where they always were)
if GRID != 'uk':
    FRAMES = DATA / f'frames_{GRID}'
    STATIC = STATIC / GRID
NC_LOCK = threading.Lock()                            # netCDF4/HDF5 is not thread-safe


def grid_meta(name=None):
    g = GRIDS[name or GRID]
    return {'name': name or GRID, 'proj': f"+proj=laea +lat_0={g['lat0']} +lon_0={g['lon0']} +x_0=0 +y_0=0 +ellps=WGS84 +units=m +no_defs",
            'lat0': g['lat0'], 'lon0': g['lon0'], 'nx': g['nx'], 'ny': g['ny'], 'dx': g['dx'], 'x0': g['x0'], 'y_top': g['y_top']}


def frames_root(name):
    """Where a grid's frames are kept."""
    return DATA / 'frames' if name == 'uk' else DATA / f'frames_{name}'


def static_root(name):
    """Where a grid's fixed layers are kept (STATIC, for this process's own)."""
    return DATA / 'static' if name == 'uk' else DATA / 'static' / name


_LL = {}


def lonlat(name=GRID):
    """Cell-centre longitude/latitude of the display grid (or of another by its name), (NY, NX) float64, row 0 north."""
    if name not in _LL:
        f = static_root(name) / 'lonlat.npz'
        if f.exists():
            z = np.load(f)
            _LL[name] = (z['lon'], z['lat'])
        else:
            from pyproj import Transformer
            g = grid_meta(name)
            tr = Transformer.from_crs(g['proj'], 'EPSG:4326', always_xy=True)
            x = g['x0'] + g['dx'] * np.arange(g['nx'])
            y = g['y_top'] - g['dx'] * np.arange(g['ny'])
            xx, yy = np.meshgrid(x, y)
            lon, lat = tr.transform(xx, yy)
            f.parent.mkdir(parents=True, exist_ok=True)
            np.savez_compressed(f, lon=lon, lat=lat)
            _LL[name] = (lon, lat)
    return _LL[name]


def regular_index(lats, lons):
    """Nearest-cell lookup from the display grid into a regular lat/lon grid given by its
    1-D coordinate vectors (any order, longitudes 0..360 or -180..180)."""
    lon, lat = lonlat()
    lats = np.asarray(lats, float)
    lons = np.asarray(lons, float)
    dlat = lats[1] - lats[0]
    dlon = lons[1] - lons[0]
    j = np.rint((lat - lats[0]) / dlat).astype(np.int64)
    lo = np.where(lon < lons[0], lon + 360.0, lon)
    lo = np.where(lo >= lons[0] + 360.0, lo - 360.0, lo)
    i = np.rint((lo - lons[0]) / dlon).astype(np.int64) % lons.size
    ok = (j >= 0) & (j < lats.size)
    return np.clip(j, 0, lats.size - 1), i, ok


def regular_frac(lats, lons):
    """Fractional (row, col) of every display cell in a regular lat/lon grid, flattened,
    plus whether the grid wraps round the globe in longitude."""
    lon, lat = lonlat()
    lats = np.asarray(lats, float)
    lons = np.asarray(lons, float)
    dlat, dlon = lats[1] - lats[0], lons[1] - lons[0]
    fj = (lat - lats[0]) / dlat
    lo = np.where(lon < lons[0], lon + 360.0, lon)
    lo = np.where(lo >= lons[0] + 360.0, lo - 360.0, lo)
    fi = (lo - lons[0]) / dlon
    wrap = abs(lons.size * dlon - 360.0) < 1.5 * abs(dlon)
    return fj.ravel(), fi.ravel(), wrap


try:
    from numba import njit
except Exception:                                       # numba missing: plain Python is too slow, fall back below
    njit = None

if njit:
    @njit(cache=True, nogil=True)
    def _cubic_kernel(a, fj, fi, wrap):
        ny, nx = a.shape
        out = np.empty(fj.size, np.float32)
        wy = np.empty(4)
        wx = np.empty(4)
        for k in range(fj.size):
            y, x = fj[k], fi[k]
            if not (y >= 0.0 and y <= ny - 1):
                out[k] = np.nan
                continue
            j1 = int(np.floor(y))
            i1 = int(np.floor(x))
            ty, tx = y - j1, x - i1
            for t, w in ((ty, wy), (tx, wx)):          # Catmull-Rom (Keys a = -0.5)
                w[0] = ((-0.5 * t + 1.0) * t - 0.5) * t
                w[1] = (1.5 * t - 2.5) * t * t + 1.0
                w[2] = ((-1.5 * t + 2.0) * t + 0.5) * t
                w[3] = (0.5 * t - 0.5) * t * t
            s = 0.0
            ws = 0.0
            lo = np.inf
            hi = -np.inf
            for dj in range(4):
                jj = min(max(j1 - 1 + dj, 0), ny - 1)
                for di in range(4):
                    ii = i1 - 1 + di
                    if wrap:
                        ii = ii % nx
                    else:
                        ii = min(max(ii, 0), nx - 1)
                    v = a[jj, ii]
                    if v != v:
                        continue
                    w = wy[dj] * wx[di]
                    s += w * v
                    ws += w
                    if 1 <= dj <= 2 and 1 <= di <= 2:
                        lo = min(lo, v)
                        hi = max(hi, v)
            if hi < lo or ws <= 0.0:
                out[k] = np.nan
            else:
                out[k] = min(max(s / ws, lo), hi)    # never outside the four surrounding cells
        return out


def smooth_sample(a, frac, shape=(NY, NX)):
    """A coarse model's field on the display grid, interpolated smoothly (cubic, clamped so
    it cannot overshoot: no negative rain, no invented peaks). frac = regular_frac(...)."""
    fj, fi, wrap = frac
    a = np.ascontiguousarray(a, np.float64)
    if njit:
        return _cubic_kernel(a, fj, fi, wrap).reshape(shape)
    from scipy import ndimage
    return ndimage.map_coordinates(np.nan_to_num(a), [fj, fi], order=1, mode='grid-wrap' if wrap else 'nearest').astype(np.float32).reshape(shape)


def encode(a, enc):
    """float field (NY, NX) -> uint8 per the variable's encoding."""
    lo, hi, kind = enc['lo'], enc['hi'], enc.get('scale', 'lin')
    f = (lambda v: np.sqrt(np.maximum(v, 0))) if kind == 'sqrt' else (lambda v: v)
    flo, fhi = f(np.float64(lo)), f(np.float64(hi))
    with np.errstate(invalid='ignore'):
        q = np.rint((f(np.clip(a, lo, hi)) - flo) / (fhi - flo) * 254.0)
    out = np.where(np.isfinite(a), q, 255).astype(np.uint8)
    return out


# Every run from a model's newest back this many hours is listed, so a past run can be picked
# (yesterday's same cycle included: the newest and the one a day before are both in).
RUN_WINDOW_H = 24


def recent_runs(has, schedule, cycles=(0, 6, 12, 18), n=None, window_h=RUN_WINDOW_H, look=14):
    """Runs on the six-hourly cycles, newest first, that have begun to publish: every one from the
    newest back `window_h` hours, or the newest `n`. Each with the steps published so far.
    has(run, step) -> bool; schedule(run) -> the steps the run will have."""
    from datetime import datetime, timedelta, timezone
    t = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    t -= timedelta(hours=t.hour % 6)
    out = []
    for k in range(look):
        r = t - timedelta(hours=6 * k)
        if out and (len(out) >= n if n is not None else (out[0][0] - r).total_seconds() > window_h * 3600):
            break
        if r.hour not in cycles or not has(r, 0):
            continue
        sched = schedule(r)
        lo, hi = 0, len(sched) - 1                         # how far the run is published
        if not has(r, sched[hi]):
            while lo < hi:
                mid = (lo + hi + 1) // 2
                if has(r, sched[mid]):
                    lo = mid
                else:
                    hi = mid - 1
            sched = sched[:lo + 1]
        out.append((r, sched))
    return out


def _replace(tmp, path):
    """os.replace, retried: Windows refuses while another process (the server) has the target open.
    Still refused, the file is written in place: a reader holds it open for reading only, which a
    rename cannot get past but a write can. Any OS error is retried, not only a refusal: the
    external drive has at times answered a rename with "Invalid argument" (EINVAL), which left a
    live layer's index unwritten and the layer stuck on 12 Nov 2026."""
    import time
    for i in range(8):
        try:
            os.replace(tmp, path)
            return
        except OSError:
            time.sleep(0.15 * (i + 1))
    Path(path).write_bytes(Path(tmp).read_bytes())
    try:
        os.unlink(tmp)
    except OSError:
        pass


def read_frame(path: Path):
    """-> (float32 array, header): the inverse of write_frame (to within the encoding step)."""
    raw = gzip.decompress(Path(path).read_bytes())
    n = struct.unpack('<I', raw[:4])[0]
    h = json.loads(raw[4:4 + n])
    q = np.frombuffer(raw, np.uint8, h['nx'] * h['ny'], 4 + n).reshape(h['ny'], h['nx'])
    k = np.arange(256)                                 # what each of the 256 numbers stands for, looked up cell by cell
    if h.get('scale') == 'sqrt':
        flo, fhi = np.sqrt(max(h['lo'], 0)), np.sqrt(h['hi'])
        v = (flo + k / 254.0 * (fhi - flo)) ** 2
    else:
        v = h['lo'] + k / 254.0 * (h['hi'] - h['lo'])
    return np.where(k == 255, np.nan, v).astype(np.float32)[q], h


def write_frame(path: Path, a, enc, meta):
    path.parent.mkdir(parents=True, exist_ok=True)
    ny, nx = np.shape(a)
    head = json.dumps(dict(meta, grid=GRID, nx=nx, ny=ny, lo=enc['lo'], hi=enc['hi'], scale=enc.get('scale', 'lin'))).encode()
    raw = struct.pack('<I', len(head)) + head + encode(a, enc).tobytes()
    tmp = path.with_suffix(f'.{os.getpid()}.{threading.get_ident()}.tmp')   # own name: two writers never share one
    tmp.write_bytes(gzip.compress(raw, 6))
    _replace(tmp, path)


def write_json(path: Path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(f'{path.suffix}.{os.getpid()}.{threading.get_ident()}.tmp')
    tmp.write_text(json.dumps(obj, separators=(',', ':')))
    _replace(tmp, path)
