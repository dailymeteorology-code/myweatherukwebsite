"""ECMWF IFS at 9 km, hour by hour as ECMWF works it out (31 Dec 2026, the user: "get the latest ECMWF 12z from today onto the site", "It should come
earlier").

ECMWF's own open files (mdata/models.py ECMWF) come all at once, 7 h 34 min after the time of a 00 or 12 UTC run and 6 h 27 min after that of a 06 or
18 UTC one. Open-Meteo's store on AWS (open data, bucket `openmeteo`, folder data_spatial/ecmwf_ifs) has the same run at the model's own 9 km from 5 h 25
min on, an hour of the forecast at a time, and whole at about 6 h 20 min (00 and 12 UTC) or 5 h 57 min (06 and 18 UTC), hourly for the first 90 hours. It
has what is measured near the ground and no pressure levels: those stay with `ifs`, so this is a model of its own beside it.

A file holds one hour, every field on ECMWF's octahedral grid O1280: rows of squares from the north pole to the south, 20 of them in the first and four
more in each one after it, from 0 degrees eastwards. Only the rows of the map are fetched. An amount (rain, snow, radiation) is that of the time since
the file before it: an hour, then three, then six.
"""
from __future__ import annotations

import itertools
import json
import os
import shutil
import struct
import subprocess
import threading
import urllib.error
import urllib.request
from concurrent.futures import Future
from datetime import timedelta
from pathlib import Path

import numpy as np

from .common import lonlat, recent_runs

STORE = 'https://openmeteo.s3.us-west-2.amazonaws.com/data_spatial/ecmwf_ifs'
READER = Path(__file__).resolve().parents[1] / 'om' / 'read.mjs'
N = 1280                                             # rows from the pole to the equator


class _Reader:
    """om/read.mjs, which takes fields out of the files: one for this process, started when it is first asked and again after it has stopped (it does by
    itself when nothing has been asked for two minutes)."""
    def __init__(self):
        self.lock, self.p, self.waiting, self.ids = threading.Lock(), None, {}, itertools.count(1)

    def _start(self):
        node = os.environ.get('NODE_BIN') or shutil.which('node') or '/usr/bin/node'
        p = subprocess.Popen([node, str(READER)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        self.p, self.waiting = p, {}
        threading.Thread(target=self._listen, args=(p, self.waiting), daemon=True).start()

    def _listen(self, p, waiting):
        try:
            while True:
                head = p.stdout.read(8)
                if len(head) < 8:
                    break
                i, n = struct.unpack('<ii', head)
                body = p.stdout.read(abs(n))
                if len(body) < abs(n):
                    break
                f = waiting.pop(i, None)
                if f is None:
                    continue
                if n >= 0:
                    f.set_result(np.frombuffer(body, np.float32))
                else:
                    why = body.decode('utf-8', 'replace')
                    f.set_exception(FileNotFoundError(why) if why.startswith('missing') else OSError(why))
        finally:
            with self.lock:
                left = list(waiting.values())
                waiting.clear()
                if self.p is p:
                    self.p = None
            for f in left:
                f.set_exception(ConnectionResetError('the reader of .om files stopped'))
            p.wait()

    def _ask(self, q):
        f = Future()
        with self.lock:
            if self.p is None or self.p.poll() is not None:
                self._start()
            i = next(self.ids)
            self.waiting[i] = f
            try:
                self.p.stdin.write((json.dumps({'id': i, **q}) + '\n').encode())
                self.p.stdin.flush()
            except OSError:
                self.waiting.pop(i, None)
                self.p = None
                raise ConnectionResetError('the reader of .om files stopped') from None
        return f.result(timeout=600)              # it may wait its turn on a full line; a download that stands still has limits of its own (read.mjs)

    def __call__(self, url, name, lo, hi):
        """Squares lo to hi of a field. FileNotFoundError where there is no such file, or no such field in it."""
        from . import job
        q = {'url': url, 'name': name, 'lo': lo, 'hi': hi, 'ahead': job.LANE != 'user'}
        try:
            return self._ask(q)
        except ConnectionResetError:                 # it was just stopping: once more, with a new one
            return self._ask(q)


read = _Reader()


def rows():
    """The latitude of each row, how many squares it has and which is its first."""
    x = np.polynomial.legendre.leggauss(2 * N)[0][::-1]
    lat = np.degrees(np.arcsin(x))
    half = 20 + 4 * np.arange(N)
    n = np.concatenate([half, half[::-1]])
    return lat, n, np.concatenate([[0], np.cumsum(n)[:-1]])


def places(lon, lat):
    """For each point of a map its four squares and how much each counts: (first square, last + 1, (4, ...) squares from the first, (4, ...) shares)."""
    la, n, first = rows()
    j = np.clip(np.searchsorted(-la, -lat, side='right') - 1, 0, 2 * N - 2)
    w = np.clip((la[j] - lat) / (la[j] - la[j + 1]), 0, 1)
    idx, share = [], []
    for row, part in ((j, 1 - w), (j + 1, w)):
        x = np.mod(lon, 360.0) / 360.0 * n[row]
        i = np.floor(x).astype(np.int64)
        f = x - i
        idx += [first[row] + i % n[row], first[row] + (i + 1) % n[row]]
        share += [part * (1 - f), part * f]
    idx = np.stack(idx)
    lo, hi = int(idx.min()), int(idx.max()) + 1
    return lo, hi, (idx - lo).astype(np.int32), np.stack(share).astype(np.float32)


class IFS9:
    id, label, res_km = 'ifs9', 'ECMWF IFS 9 km', 9.0
    SPEC = {
        't2': ['temperature_2m'], 't2max': ['temperature_2m_max'], 't2min': ['temperature_2m_min'], 'td2': ['dew_point_2m'],
        'rh2': ['temperature_2m', 'dew_point_2m'], 'tskin': ['surface_temperature'],
        'feels': ['temperature_2m', 'dew_point_2m', 'wind_u_component_10m', 'wind_v_component_10m'],
        'windchill': ['temperature_2m', 'wind_u_component_10m', 'wind_v_component_10m'],
        'wind10': ['wind_u_component_10m', 'wind_v_component_10m'], 'wdir10': ['wind_u_component_10m', 'wind_v_component_10m'],
        'wind100': ['wind_u_component_100m', 'wind_v_component_100m'], 'gust10': ['wind_gusts_10m'], 'mslp': ['pressure_msl'],
        'precip_rate': ['precipitation'], 'precip_total': ['precipitation'], 'conv_rain': ['showers'],
        'snow_rate': ['snowfall_water_equivalent'], 'snow_total': ['snowfall_water_equivalent'], 'snow_depth': ['snow_depth'],
        'tcc': ['cloud_cover'], 'lcc': ['cloud_cover_low'], 'mcc': ['cloud_cover_mid'], 'hcc': ['cloud_cover_high'], 'vis': ['visibility'],
        'cape_mu': ['cape'], 'hpbl': ['boundary_layer_height'], 'pw': ['total_column_integrated_water_vapour'],
        'sw_down': ['shortwave_radiation'], 'sw_direct': ['direct_radiation'],
        'soil_t': ['soil_temperature_0_to_7cm'], 'soil_m': ['soil_moisture_0_to_7cm'],
    }
    variables = ['precip_rate', 'precip_total', 'conv_rain', 'ptype', 'snow_rate', 'snow_total', 'snow_acc', 'snow_depth', 't2', 't2max', 't2min', 'td2',
                 'rh2', 'tskin', 'feels', 'windchill', 'wind10', 'wdir10', 'gust10', 'gust_peak', 'wind100', 'mslp', 'tcc', 'lcc', 'mcc', 'hcc', 'vis',
                 'cape_mu', 'hpbl', 'pw', 'sw_down', 'sw_direct', 'soil_t', 'soil_m', 'wx']
    RATES = {'precip_rate', 'conv_rain', 'snow_rate'}
    TOTALS = {'precip_total', 'snow_total'}
    HOURLY = {'t2max', 't2min'}                      # of the hour before: not said of three or six

    def __init__(self):
        self._at, self._making = None, threading.Lock()

    def schedule(self, run):
        far = 361 if run.hour in (0, 12) else 145
        return list(range(0, 91)) + list(range(93, 145, 3)) + list(range(150, far, 6))

    def url(self, run, h):
        return f'{STORE}/{run:%Y/%m/%d/%H%M}Z/{run + timedelta(hours=h):%Y-%m-%dT%H%M}.om'

    def _has(self, run, h):
        try:
            with urllib.request.urlopen(urllib.request.Request(self.url(run, h), method='HEAD', headers={'User-Agent': 'weather-maps/1.0'}), timeout=15) as r:
                return r.status == 200
        except urllib.error.HTTPError as e:
            if e.code in (403, 404):
                return False
            raise

    def runs(self, n=None):                           # the newest four: a day of them, and an hour's map is five times the steps of `ifs`
        return recent_runs(self._has, self.schedule, n=n or 4)

    def never(self, run, var, steps):
        """The steps of a layer that will never come: what is of the time before an hour has none as the run begins, the warmest and coldest of the past hour
        none once the steps are longer."""
        if var in self.HOURLY:
            return [h for h in steps if h == 0 or self._span(h) != 1]
        return [h for h in steps if h == 0 and var in ('gust10', 'sw_down', 'sw_direct')]

    def lying_from(self, run):
        """The store has no lying snow in the 06 and 18 UTC runs: for those, (the depth in cm as the run begins, by the run before it that has one; the numbers
        for going on from there by what falls), mdata/lying.py. None for a run with a depth of its own."""
        if run.hour % 12 == 0:
            return None
        from .lying import ECMWF9
        for back in (6, 18):
            try:
                return self._get(run - timedelta(hours=back), back, 'snow_depth') * 100.0, ECMWF9
            except FileNotFoundError:
                continue
        raise FileNotFoundError(f'no lying snow to begin {run:%d %HZ} from')

    def _get(self, run, h, name):
        with self._making:
            if self._at is None:
                self._at = places(*lonlat())
        lo, hi, idx, share = self._at
        a = read(self.url(run, h), name, lo, hi)
        return np.einsum('i...,i...->...', a[idx], share, dtype=np.float32)

    def field(self, run, h, var, prev_h, prev_raw=None):
        from .models import MPH, _feels, _wdir, _windchill
        falls = var in self.RATES | self.TOTALS
        if h == 0 and falls:                         # nothing has fallen as the run begins
            z = np.zeros(lonlat()[0].shape, np.float32)
            return (z, 0) if var in self.TOTALS else z
        span = h - (0 if prev_h is None else prev_h)
        if falls and span != self._span(h):          # the file's amount is for the time since the hour of the run before it
            raise ValueError(f'{var} at T+{h} is for {self._span(h)} h, not {span}')
        if var in self.HOURLY and self._span(h) != 1:
            raise KeyError(f'{var} is of the past hour: none at T+{h}')
        A = [self._get(run, h, n) for n in self.SPEC[var]]
        a = A[0]
        if var in self.TOTALS:
            return np.maximum(a, 0), span
        if var in self.RATES:
            return np.maximum(a, 0) / span
        if var == 'rh2':
            return 100 * np.exp(17.625 * A[1] / (243.04 + A[1])) / np.exp(17.625 * a / (243.04 + a))
        if var == 'feels':
            return _feels(a, A[1], np.hypot(A[2], A[3]) * MPH)
        if var == 'windchill':
            return _windchill(a, np.hypot(A[1], A[2]) * MPH)
        if var == 'wdir10':
            return _wdir(a, A[1])
        if var in ('wind10', 'wind100'):
            return np.hypot(a, A[1]) * MPH
        if var == 'gust10':
            return a * MPH
        if var == 'mslp':
            return a / 100.0
        if var in ('snow_depth', 'soil_m'):          # m -> cm; a share -> %
            return a * 100.0
        if var == 'vis':
            return a / 1000.0
        return a

    def _span(self, h):
        return 1 if h <= 90 else 3 if h <= 144 else 6


SOURCE_IFS9 = 'ECMWF IFS HRES 9 km — ECMWF open data (CC BY 4.0), from Open-Meteo’s store on AWS (openmeteo)'
