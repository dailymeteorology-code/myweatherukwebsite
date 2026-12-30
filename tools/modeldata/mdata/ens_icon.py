"""DWD ICON-EU-EPS as an ensemble (9 Dec 2026, at the user's request: "add a model for each model for their
ensemble average", and for the Ensemble view): the German weather service's 40-member ensemble for Europe, on
a mesh of about 20 km, every 6 hours to five days.

DWD's open data (opendata.dwd.de/weather/nwp/v1/m/icon-eu-eps) keeps one small file a member, a field and a
step, on the model's own triangles; no control run is published, only the 40 members. Each coarse cell of the
wide map takes the triangle whose centre is nearest (none within 30 km: outside the model, which covers Europe,
the north-east Atlantic and North Africa only: 23.5 W to 62.5 E, 29.5 to 70.5 N).

It joins the other ensembles (mdata/ens.py ENSEMBLES) as `icon_eps`, so the Chances view, the Ensemble view and
its mean as a forecast model (mdata/ensmean.py `icon_epsm`) all come from the same members.
"""
from __future__ import annotations

import concurrent.futures as cf
import threading

import numpy as np

from .common import recent_runs
from .ens import CNX, CNY, coarse_lonlat
from .lying import NEW_CM
from .models import MPH, ICON_RAW, _icon_cells
from nova.io_aws import exists, get   # noqa: E402

BASE = 'https://opendata.dwd.de/weather/nwp/v1/m/icon-eu-eps/p'
_MAP, _MAP_LOCK = {}, threading.Lock()


class ICONEUEps:
    id, label, members = 'icon_eps', 'DWD ICON-EU-EPS', 40
    REC = {'mslp': ['PMSL'], 't2': ['T_2M'], 'wind': ['U_10M', 'V_10M'], 'gust': ['VMAX_10M'], 'precip_6h': ['TOT_PREC'],
           'precip_24h': ['TOT_PREC'], 'snow_24h': ['SNOW_GSP', 'SNOW_CON'], 'cape': ['CAPE_ML'], 'tcc': ['CLCT'],
           # 10 Dec 2026: 'NAME@Pa' is a pressure level (DWD publishes FI and T at 300, 500 and 850 hPa)
           'z500': ['FI@50000'], 't850': ['T@85000'], 'pw': ['TQV']}
    fields = list(REC)

    def url(self, run, h, m, name):
        name, _, pa = name.partition('@')
        lev = f'/lvt1/100/lv1/{pa}' if pa else ''
        return f'{BASE}/{name}{lev}/r/{run:%Y-%m-%dT%H}%3A00/e/{m:02d}/s/PT{h:03d}H00M.grib2'

    def schedule(self, run):
        return list(range(0, 121, 6))                    # the four main runs: every hour at first, every 6 h to T+120

    def runs(self, n=None):
        # a step is out when its last member's pressure is
        return recent_runs(lambda r, h: exists(self.url(r, h, self.members, 'PMSL')), self.schedule, n=n)

    def _index(self, run, vals, uuid):
        """For each coarse cell of the wide map, its nearest triangle (-1: none within 30 km)."""
        key = (uuid, vals.size, CNY, CNX)
        with _MAP_LOCK:
            idx = _MAP.get(key)
            if idx is None:
                f = ICON_RAW / f'eps_map_{CNX}x{CNY}_{uuid or "grid"}_{vals.size}.npy'
                try:
                    idx = np.load(f)
                    if idx.shape != (CNY * CNX,) or int(idx.max()) >= vals.size:
                        raise ValueError('not this grid')
                except Exception:                           # noqa: BLE001  (not made yet)
                    from scipy.spatial import cKDTree
                    clat = _icon_cells(get(self.url(run, 0, 1, 'CLAT'), tries=3, timeout=60))[0]
                    clon = _icon_cells(get(self.url(run, 0, 1, 'CLON'), tries=3, timeout=60))[0]
                    if clat.size != vals.size or clon.size != vals.size:
                        raise ValueError("ICON-EU-EPS: the grid of CLAT/CLON is not the field's")

                    def unit(lat, lon):
                        la, lo = np.radians(np.asarray(lat, np.float64)), np.radians(np.asarray(lon, np.float64))
                        return np.stack([np.cos(la) * np.cos(lo), np.cos(la) * np.sin(lo), np.sin(la)], axis=-1)
                    lon, lat = coarse_lonlat()
                    dist, near = cKDTree(unit(clat, clon)).query(unit(lat.ravel(), lon.ravel()), workers=-1)
                    idx = np.where(dist <= 30.0 / 6371.0, near, -1).astype(np.int32)
                    try:
                        ICON_RAW.mkdir(parents=True, exist_ok=True)
                        tmp = f.with_name(f'{f.stem}.tmp.npy')
                        np.save(tmp, idx)
                        tmp.replace(f)
                    except OSError:
                        pass                                # not kept: made again by the next process
                _MAP[key] = idx
        return idx

    def raw(self, run, h, name):
        """(members, CNY, CNX) of one field, in GRIB units; NaN outside the model."""
        def one(m):
            try:
                blob = get(self.url(run, h, m, name), tries=3, timeout=60)
            except Exception as e:                          # noqa: BLE001
                if '404' in str(e):
                    raise KeyError(f'{name} not at T+{h}') from e
                raise
            return _icon_cells(blob)
        with cf.ThreadPoolExecutor(12) as ex:
            got = list(ex.map(one, range(1, self.members + 1)))
        idx = self._index(run, got[0][0], got[0][1])
        out = np.empty((self.members, CNY, CNX), np.float32)
        hole = idx < 0
        for i, (vals, _uuid) in enumerate(got):
            a = vals[np.maximum(idx, 0)]
            a[hole] = np.nan
            out[i] = a.reshape(CNY, CNX)
        return out

    def field(self, run, h, f, raw_at):
        R = self.REC[f]
        if f == 'mslp':
            return raw_at(h, 'PMSL') / 100.0
        if f == 't2':
            return raw_at(h, 'T_2M') - 273.15
        if f == 'wind':
            return np.hypot(raw_at(h, 'U_10M'), raw_at(h, 'V_10M')) * MPH
        if f == 'gust':
            if h == 0:
                raise KeyError('no gust at T+0')
            return raw_at(h, 'VMAX_10M') * MPH
        if f in ('cape', 'tcc', 'pw'):
            return raw_at(h, R[0])
        if f == 't850':
            return raw_at(h, R[0]) - 273.15
        if f == 'z500':                                     # geopotential -> dam
            return raw_at(h, R[0]) / 98.0665
        # totals since T+0 (kg m-2 = mm) -> the window's
        if h == 0:
            raise KeyError('no accumulation at T+0')
        win = 6 if f == 'precip_6h' else 24

        def total(hh):
            return sum(raw_at(hh, n) for n in R)
        d = total(h) - (total(h - win) if h - win > 0 else 0.0)
        return np.maximum(d, 0) * (NEW_CM if f == 'snow_24h' else 1)      # snow: the cm it lies, as the other ensembles
