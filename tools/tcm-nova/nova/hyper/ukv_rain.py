"""What the Met Office's UKV says about the next hours, for Hyper-Short 4: the rain of its last four hourly runs every
quarter of an hour, how much of it falls as snow, its own lightning, and how unstable its air is.

Met Office open data on AWS (CC BY-SA 4.0), uk-deterministic-2km: every hour a run to T+12, every third hour one that goes
further. A run is all out about three hours and twenty minutes after its time. Four of them see the same hours with four
starting points: together they say how sure the UKV is, and the one that matches the radar best now leads the forecast.
"""
from __future__ import annotations

import concurrent.futures as cf
import io
import threading
from datetime import timedelta

import numpy as np

from ..grid import projected_sampler
from ..io_aws import BUCKETS, exists, get, log

RUNS = 4
SHORT_H = 12                                             # how far an ordinary hourly run goes
HOURS = tuple(range(0, 9))                               # the hours its lightning is read for (the hour that ends then)
_LOCK = threading.Lock()                                 # HDF5 is not thread-safe


def _url(run, vt, name, hour=False):
    m = int(round((vt - run).total_seconds() / 60))
    return f"{BUCKETS['mo']}/uk-deterministic-2km/{run:%Y%m%dT%H%MZ}/{vt:%Y%m%dT%H%MZ}-PT{m // 60:04d}H{m % 60:02d}M-{name}.nc"


def newest_runs(init, n=RUNS):
    """The last n runs that are all out at `init`, newest first."""
    out, c = [], init.replace(minute=0, second=0, microsecond=0) - timedelta(hours=2)
    for _ in range(12):
        c -= timedelta(hours=1)
        if out or exists(_url(c, c + timedelta(hours=SHORT_H), 'precipitation_rate')):
            out.append(c)
        if len(out) == n:
            break
    return out


def hold(run, want, most=60):
    """Times a run should have and has not (a file that never came) take its nearest in time, up to `most` minutes off. How many did."""
    have, n = sorted(run), 0
    for l in want:
        if l not in run and have:
            k = min(have, key=lambda h: (abs(h - l), h))
            if abs(k - l) <= most:
                run[l], n = run[k], n + 1
    return n


class UKVRain:
    """runs: [{lead (minutes): mm/h}] newest first, for Forecast, reaching `margin` cells beyond the grid; flash[(k, h)]: run k's lightning in the hour ending h
    hours after the start (flashes a km2); cape[h]: the newest run's most-unstable CAPE; snow[lead]: how much of the rain
    is snow (0-1, NaN where that run is dry); cycles: the runs' times."""

    def __init__(self, init, grid, leads, workers=16, runs=None, margin=0):
        self.init, self.grid = init, grid.wider(margin)
        inner = (slice(margin, -margin or None),) * 2
        self.cycles = runs or newest_runs(init)
        self._to = None
        want = [-60, -30, 0] + [l for l in leads if l > 0]
        reach = lambda c, vt: vt - c <= timedelta(hours=SHORT_H) or c.hour % 3 == 0
        at = lambda l: init + timedelta(minutes=l)
        jobs = [('rain', k, l) for k, c in enumerate(self.cycles) for l in want if at(l) >= c and reach(c, at(l))]
        top = init.replace(minute=0)                     # lightning and CAPE are kept by the whole hour
        jobs += [('flash', k, h) for k, c in enumerate(self.cycles) for h in HOURS if reach(c, top + timedelta(hours=h))]
        jobs += [('cape', 0, h) for h in HOURS if self.cycles and reach(self.cycles[0], top + timedelta(hours=h))]
        lead_run = next((k for k, c in enumerate(self.cycles) if c.hour % 3 == 0), None)
        if lead_run is not None:
            jobs += [('snow', lead_run, l) for l in want if l >= 0]
        self.runs = [{} for _ in self.cycles]
        self.flash, self.cape, self.snow, self.missing = {}, {}, {}, 0
        with cf.ThreadPoolExecutor(workers) as ex:
            for (what, k, l), a in zip(jobs, ex.map(lambda j: self._job(j, at, top), jobs)):
                if a is None:
                    self.missing += 1
                elif what == 'rain':
                    self.runs[k][l] = a
                elif what == 'snow':
                    rain = self.runs[k].get(l)
                    if rain is not None:
                        a, rain = a[inner], rain[inner]
                        with np.errstate(invalid='ignore', divide='ignore'):
                            self.snow[l] = np.where(rain > 0.05, np.clip(a / rain, 0, 1), np.nan).astype(np.float32)
                else:
                    getattr(self, what)[(k, l) if what == 'flash' else l] = a[inner]
        self.held = sum(hold(u, [l for l in want if at(l) >= c and reach(c, at(l))]) for c, u in zip(self.cycles, self.runs))
        log(f"hyper: UKV rain from {', '.join(f'{c:%d %HZ}' for c in self.cycles)}; {len(jobs) - self.missing} of {len(jobs)} files")

    def _job(self, job, at, top):
        what, k, l = job
        c = self.cycles[k]
        name, vt, scale = {'rain': ('precipitation_rate', at, 3.6e6), 'snow': ('snowfall_rate', at, 3.6e6),
                           'flash': ('lightning_flash_accumulation-PT01H', None, 1e6), 'cape': ('CAPE_most_unstable_below_500hPa', None, 1.0)}[what]
        vt = at(l) if vt else top + timedelta(hours=l)
        try:
            b = get(_url(c, vt, name), tries=3)
        except Exception:
            return None
        return np.clip(np.nan_to_num(self._read(b)) * scale, 0, None).astype(np.float32)

    def _read(self, blob):
        """One file's field on the grid."""
        import h5py
        with _LOCK:
            f = h5py.File(io.BytesIO(blob), 'r')
            v = next(f[n] for n in f if getattr(f[n], 'ndim', 0) == 2 and min(f[n].shape) > 100)
            a, at = v[:].astype(np.float32), v.attrs
            if at.get('_FillValue') is not None:
                a[a == np.ravel(at['_FillValue'])[0]] = np.nan
            a = a * float(np.ravel(at.get('scale_factor', 1))[0]) + float(np.ravel(at.get('add_offset', 0))[0])
            if self._to is None:
                gm = at['grid_mapping']
                p = f[gm.decode() if isinstance(gm, bytes) else gm].attrs
                q = lambda k, d=0.0: float(np.ravel(p[k])[0]) if k in p else d
                crs = (f"+proj=laea +lat_0={q('latitude_of_projection_origin')} +lon_0={q('longitude_of_projection_origin')} "
                       f"+x_0={q('false_easting')} +y_0={q('false_northing')} +a={q('semi_major_axis', 6378137.0)} "
                       f"+b={q('semi_minor_axis', 6356752.314140356)} +units=m +no_defs")
                self._to = projected_sampler(self.grid, crs, f['projection_x_coordinate'][:], f['projection_y_coordinate'][:])
        return self._to(a)
