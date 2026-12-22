"""The UKV's own lightning (and graupel), from its last few runs, as a small lagged ensemble for TCM NOVA 3.

The UKV is the one model in the blend that makes showers explicitly, and it works out their flashes from its own ice and
graupel. One run puts a shower in one exact place at one exact time, which it cannot know. So NOVA 3 reads the last five
runs (three hours apart) at the hours round each frame, counts how much of the ground near every place they strike, and
spreads that over the distance showers are misplaced by. Three runs that agree say far more than one.

Everything is on 8 km blocks of the British National Grid, 80 km wider than NOVA's map on every side so nothing is lost at
its edges. The fit (tools/tcm-nova/fit3) uses these same functions on the archive, so the live forecast sees exactly what
the fit saw. Met Office open data on AWS: `lightning_flash_accumulation-PT01H` and `hail_fall_accumulation-PT01H` (T+1 to
T+54), about 70 and 100 KB an hour.
"""
from __future__ import annotations

import concurrent.futures as cf
import threading
from datetime import timedelta

import numpy as np
from scipy import ndimage

from .io_aws import BUCKETS, get, log, open_nc
from .sources import NC_LOCK

BLOCK_KM = 8
EX = 10                                                     # extra blocks round NOVA's map
NY, NX = 157 + 2 * EX, 117 + 2 * EX
X0, Y0 = -230000 + 1000 - 4000 - 8000 * EX, 1000 - 4000 - 8000 * EX       # lower-left corner, metres (BNG)
RUNS, RUN_STEP_H, LATENCY_H, REACH_H = 5, 3, 3, 54
NAME = {'flash': 'lightning_flash_accumulation-PT01H', 'hail': 'hail_fall_accumulation-PT01H'}
SCALE = {'flash': 1e6, 'hail': 1e3}                         # flashes/m2 -> /km2; metres -> mm
FLOOR = {'flash': 1e-9, 'hail': 0.01}                       # a 2 km cell counts from here
WINDOW = ((-1, .5), (0, 1.), (1, 1.), (2, .5))              # hourly totals ending at vt-1 .. vt+2: about 90 minutes each side
SIGMAS_KM = (8, 20, 40, 80)
_MAP = {}
_MAP_LOCK = threading.Lock()


def _blocks():
    """The 8 km block of every UKV cell near the UK, and how many cells each block has."""
    with _MAP_LOCK:
        if not _MAP:
            from pyproj import Transformer
            x, y = -1158000 + 2000 * np.arange(1042), -1036000 + 2000 * np.arange(970)
            tr = Transformer.from_crs('+proj=laea +lat_0=54.9 +lon_0=-2.5 +a=6378137 +b=6356752.31414036 +units=m', 'EPSG:27700', always_xy=True)
            e, n = tr.transform(*np.meshgrid(x, y))
            i, j = ((n - Y0) // 8000).astype(int), ((e - X0) // 8000).astype(int)
            ok = (i >= 0) & (i < NY) & (j >= 0) & (j < NX)
            r, c = np.where(ok.any(1))[0], np.where(ok.any(0))[0]
            s = (slice(r[0], r[-1] + 1), slice(c[0], c[-1] + 1))
            k = np.where(ok, i * NX + j, NY * NX)[s].ravel()
            _MAP.update(s=s, k=k, n=np.maximum(np.bincount(k, minlength=NY * NX + 1)[:-1], 1))
    return _MAP


def to_blocks(a, floor):
    """A UKV field (970, 1042) -> the share of each block's 2 km cells at or over `floor`."""
    M = _blocks()
    hit = (np.nan_to_num(np.asarray(a)[M['s']]).ravel() >= floor).astype(np.float32)
    return (np.bincount(M['k'], hit, minlength=NY * NX + 1)[:-1] / M['n']).reshape(NY, NX).astype(np.float32)


class Lagged:
    """The last RUNS three-hourly UKV runs that were out when a forecast began. `hour` caches what it has read."""

    def __init__(self, init, runs=RUNS):
        t = (init - timedelta(hours=LATENCY_H)).replace(minute=0, second=0, microsecond=0)
        t = t.replace(hour=t.hour // RUN_STEP_H * RUN_STEP_H)
        self.runs = [t - timedelta(hours=RUN_STEP_H * k) for k in range(runs)]
        self.cache, self.lock, self.failed = {}, threading.Lock(), set()

    def hour(self, kind, run, lead):
        """One hourly total on the blocks, or None where this run has no such file."""
        key = (kind, run, lead)
        with self.lock:
            if key in self.cache:
                return self.cache[key]
        out = None
        if 1 <= lead <= REACH_H:
            vt = run + timedelta(hours=lead)
            url = (f'{BUCKETS["mo"]}/uk-deterministic-2km/{run:%Y%m%dT%H%MZ}/{vt:%Y%m%dT%H%MZ}-PT{lead:04d}H00M-{NAME[kind]}.nc')
            try:
                blob = get(url, tries=4, timeout=60)
                with NC_LOCK:                               # netCDF4 is not thread-safe
                    ds = open_nc(blob)
                    var = next(v for v in ds.variables.values() if v.ndim == 2 and 'bnds' not in v.name)
                    a = np.ma.filled(var[:].astype(np.float32), 0.0)
                    ds.close()
                out = to_blocks(a * SCALE[kind], FLOOR[kind])
            except Exception as e:                          # noqa: BLE001  (a missing hour or run: the others stand in)
                if run not in self.failed:
                    self.failed.add(run)
                    log(f'ukv {kind} {run:%d %HZ} T+{lead}: {str(e)[:80]}')
        with self.lock:
            self.cache[key] = out
            while len(self.cache) > 400:
                self.cache.pop(next(iter(self.cache)))
        return out

    def at(self, kind, vt):
        """Each run's share of cells struck in the hours round `vt`: a list, newest run first, None where it does not reach."""
        want = []
        for run in self.runs:
            lead = int(round((vt - run).total_seconds() / 3600))
            want.append([(run, lead + dh, w) for dh, w in WINDOW])
        flat = [(kind, r, l) for row in want for r, l, _ in row]
        with cf.ThreadPoolExecutor(8) as ex:
            got = dict(zip(flat, ex.map(lambda k: self.hour(*k), flat)))
        out = []
        for row in want:
            tot, wt = 0.0, 0.0
            for r, l, w in row:
                a = got[(kind, r, l)]
                if a is not None:
                    tot, wt = tot + w * a, wt + w
            out.append(tot / wt if wt >= 1.5 else None)
        return out


def spread(shares, sigma_km, half_h=None):
    """The runs' shares pooled (each older run counting half as much per `half_h` hours, or all alike) and spread over
    `sigma_km`; None when no run reaches this hour."""
    num = den = 0.0
    for k, a in enumerate(shares):
        if a is not None:
            w = 1.0 if half_h is None else .5 ** (RUN_STEP_H * k / half_h)
            num, den = num + w * a, den + w
    if not np.ndim(num):
        return None
    return ndimage.gaussian_filter(num / den, sigma_km / BLOCK_KM, mode='nearest')


def to_grid(a, x0, y0, dx, shape):
    """Blocks -> a BNG grid (lower-left corner x0, y0, cells of dx metres), bilinear between block centres."""
    fx = (x0 + dx * (np.arange(shape[1]) + .5) - X0) / 8000 - .5
    fy = (y0 + dx * (np.arange(shape[0]) + .5) - Y0) / 8000 - .5
    fy, fx = np.meshgrid(fy, fx, indexing='ij')
    return ndimage.map_coordinates(np.asarray(a, np.float32), [fy, fx], order=1, mode='nearest').astype(np.float32)
