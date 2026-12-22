"""DWD's three models for Europe, from its own open-data server, opendata.dwd.de (free, licence: DWD open data /
GeoNutzV, attribution "Source: Deutscher Wetterdienst"): ICON-EU (6.5 km), ICON-D2 (2.2 km, storms resolved, Germany
and around it) and ICON-EU-EPS (40 members, about 20 km). Not AWS and not Open-Meteo: the user widened the source rule
to "anything except Open-Meteo" for models AWS does not carry.

On 3 December 2026 DWD moved everything to a new address and a new form (weather/nwp/v1/m/<model>/p/<FIELD>...): one
plain GRIB2 file for a field, a level, a member and a step, no longer on a regular grid but with one value for each of
the model's own triangles, whose centres are the fields CLAT and CLON. The old address answers "not found", so all
three models were missing from every run until 22 December 2026, when this reader learned the new form.

Each target cell takes the four triangles whose centres are nearest, weighted by one over the distance squared; a cell
with no triangle within `NEAR_KM` is outside the model. That map is made once a grid and kept (nova.cloud passes it on
between jobs). DWD keeps roughly the last 24 h of runs online.
"""
from __future__ import annotations

import concurrent.futures as cf
import threading
from datetime import timedelta

import numpy as np
from scipy.spatial import cKDTree

from .config import CACHE
from .io_aws import _codes, exists, get, log
from .sources import Source, _floor

DWD = 'https://opendata.dwd.de/weather/nwp/v1/m'
PL = [1000, 950, 925, 900, 875, 850, 825, 800, 775, 700, 600, 500, 400, 300, 250, 200]


def values(msg):
    """A GRIB message's values as stored (one a triangle), missing ones as NaN, and the id of its triangle grid."""
    import eccodes
    with _codes:
        h = eccodes.codes_new_from_message(msg)
        try:
            v = eccodes.codes_get_values(h)
            if eccodes.codes_is_defined(h, 'missingValue') and eccodes.codes_get(h, 'bitmapPresent'):
                v = np.where(v == eccodes.codes_get(h, 'missingValue'), np.nan, v)
            uuid = str(eccodes.codes_get(h, 'uuidOfHGrid')) if eccodes.codes_is_defined(h, 'uuidOfHGrid') else ''
        finally:
            eccodes.codes_release(h)
    return v.astype(np.float32), uuid


def _unit(lat, lon):
    la, lo = np.radians(np.asarray(lat, np.float64)), np.radians(np.asarray(lon, np.float64))
    return np.stack([np.cos(la) * np.cos(lo), np.cos(la) * np.sin(lo), np.sin(la)], axis=-1)


class Triangles(Source):
    """What the three models share: where a field is kept, and the way from triangles to the target grid."""
    model = ''
    NEAR_KM = 12.0
    member = None                       # the member whose CLAT and CLON are read, for an ensemble

    def url(self, run, step, var, lev=None, member=None):
        """`lev` is hPa for a pressure level; W_SO is always the top centimetre of soil."""
        mid = f'/lvt1/100/lv1/{int(lev) * 100}' if lev is not None else '/lvt1/106/lv1/0.0' if var == 'W_SO' else ''
        e = f'/e/{member:02d}' if member else ''
        return f'{DWD}/{self.model}/p/{var}{mid}/r/{run:%Y-%m-%dT%H}%3A00{e}/s/PT{step:03d}H00M.grib2'

    def available(self, run, need):
        # a run that ends sooner is no answer: ICON-EU's of 03, 09, 15 and 21 UTC stop after two days, and as one of them is always
        # the newest at our start times, it had never counted beyond them (until 22 December 2026)
        return need <= self.last(run) and exists(self.url(run, need, self.ready, member=self.count))

    ready = 'T_2M'                      # out last among the fields of a step, near enough
    count = None                        # an ensemble's last member

    def last(self, run):
        return 120

    def candidates(self, init):
        t = _floor(init - timedelta(hours=self.latency_h), self.cycle_h)
        for k in range(24 // self.cycle_h + 1):
            yield t - timedelta(hours=self.cycle_h * k)

    _lock = threading.Lock()

    def mapping(self, run, grid, n, uuid):
        """(nn, w, valid) from this model's triangles to `grid`: made once, then read from the cache."""
        k = (self.key, grid.name, uuid, n)
        with self._lock:
            if k in self._samplers:
                return self._samplers[k]
            f = CACHE / f'dwd_{self.key}_{grid.name}_{grid.nx}x{grid.ny}_{uuid[:8] or "grid"}.npz'
            m = None
            try:
                z = np.load(f)
                if int(z['n']) == n:
                    m = (z['nn'], z['w'], z['valid'])
            except Exception:           # noqa: BLE001  (not made yet)
                pass
            if m is None:
                at = [values(get(self.url(run, 0, v, member=self.member), tries=4))[0] for v in ('CLAT', 'CLON')]
                if at[0].size != n:
                    raise ValueError(f"{self.key}: the grid of CLAT and CLON is not the field's")
                lon, lat = grid.lonlat
                d, nn = cKDTree(_unit(*at)).query(_unit(lat.ravel(), lon.ravel()), k=4, workers=-1)
                d *= 6371.0
                w = 1 / np.maximum(d, 0.05) ** 2
                m = (nn.astype(np.int32), (w / w.sum(1, keepdims=True)).astype(np.float32), d[:, 0] <= self.NEAR_KM)
                f.parent.mkdir(parents=True, exist_ok=True)
                np.savez(f, n=n, nn=m[0], w=m[1], valid=m[2])
            self._samplers[k] = m
        return m

    def read(self, run, step, var, grid, lev=None, member=None):
        """One field on the target grid, NaN outside the model, and where the model covers it."""
        v, uuid = values(get(self.url(run, step, var, lev, member), tries=4))
        nn, w, valid = self.mapping(run, grid, v.size, uuid)
        a = (v[nn] * w).sum(1)
        a[~valid] = np.nan
        a = a.reshape(grid.shape).astype(np.float32)
        return a, np.isfinite(a)


class ICONEU(Triangles):
    key = 'icon_eu'
    model = 'icon-eu'
    cycle_h = 3
    latency_h = 4
    SFC = {'T_2M': 't2', 'TD_2M': 'td2', 'PMSL': 'mslp', 'PS': 'sp', 'U_10M': 'u10', 'V_10M': 'v10', 'VMAX_10M': 'gust',
           'CAPE_ML': 'cape_mu_src', 'CIN_ML': 'cin_mu_src', 'T_G': 'skt', 'ASHFL_S': 'shf', 'ALHFL_S': 'lhf',
           'TQC': 'tqc', 'TQI': 'tqi', 'TQR': 'tqr', 'TQS': 'tqs', 'TQV': 'pw_src', 'HTOP_CON': 'htop_con',
           'HBAS_CON': 'hbas_con', 'LPI_CON_MAX': 'lpi', 'CLCT': 'tcc', 'HZEROCL': 'frz_asl', 'W_SO': 'soilw_kgm2'}
    PLV = {'T': 't', 'RELHUM': 'rh', 'U': 'u', 'V': 'v', 'FI': 'z', 'OMEGA': 'w'}
    LEVELS = PL

    def last(self, run):
        return 120 if run.hour % 6 == 0 else 48

    def frame(self, run, vt, grid, dt_h):
        step = int((vt - run).total_seconds() // 3600)
        if step < 0 or step > self.last(run) or (step > 78 and step % 3):
            return None
        jobs = [('sfc', v, None) for v in self.SFC] + [('pl', v, l) for v in self.PLV for l in self.LEVELS] + [('acc', 'TOT_PREC', None)]

        def one(j):
            kind, v, lev = j
            try:
                return j, self.read(run, step, v, grid, lev)
            except Exception:           # noqa: BLE001  (a field that is not there, at step 0 for instance)
                return j, None
        first = one(jobs[0])            # makes the map to the target grid before the others need it
        if first[1] is None:
            return None
        with cf.ThreadPoolExecutor(12) as ex:
            got = dict([first] + list(ex.map(one, jobs[1:])))
        sfc, pl = {}, {}
        valid = first[1][1]
        tp1 = None
        for (kind, v, lev), r in got.items():
            if r is None:
                continue
            if kind == 'sfc':
                sfc[self.SFC[v]] = r[0]
            elif kind == 'pl':
                pl.setdefault(self.PLV[v], {})[lev] = r[0]
            else:
                tp1 = r[0]
        if tp1 is not None:
            prev = 0.0
            if step - dt_h > 0:
                try:
                    prev = self.read(run, step - dt_h, 'TOT_PREC', grid)[0]
                except Exception:       # noqa: BLE001
                    prev = None
            if prev is not None:
                sfc['precip'] = np.maximum(0, tp1 - prev) / dt_h                    # kg m-2 == mm
        if 'cin_mu_src' in sfc:
            sfc['cin_mu_src'] = -np.abs(sfc['cin_mu_src'])                          # DWD stores CIN as positive
        for k in ('htop_con', 'hbas_con'):
            if k in sfc:
                sfc[k] = np.where(sfc[k] < -400, np.nan, sfc[k])                   # -500 = no convection
        if 'lpi' in sfc:
            # Lightning Potential Index (Lynn & Yair 2010), J/kg. Treated as an explicit lightning
            # signal: LPI >~ 1–2 J/kg is where ICON's convection scheme diagnoses electrification.
            sfc['lightning_lpi'] = sfc.pop('lpi')
        out = {'sfc': sfc, 'valid': valid}
        if all(k in pl for k in ('t', 'rh', 'u', 'v', 'z')):
            levs = sorted(pl['t'], reverse=True)

            def stack(k):
                return np.stack([pl[k].get(l, np.full(grid.shape, np.nan, np.float32)) for l in levs])
            prof = {'t': stack('t'), 'rh': stack('rh'), 'u': stack('u'), 'v': stack('v'), 'z': stack('z') / 9.80665,
                    'levels': np.array(levs, float)}
            if 'w' in pl:
                prof['w'] = stack('w')
            out['pl'] = prof
        return out


class ICOND2(ICONEU):
    """DWD ICON-D2: 2.2 km, convection-PERMITTING (no deep-convection scheme), 3-hourly
    cycles to T+48. The domain is Germany-centred and reaches only to about 3.9 W and
    58 N, so it covers the east of Great Britain; the map to the target grid marks the rest
    as not covered and the blend renormalises there. Pressure levels 1000-200 hPa (11)."""
    key = 'icon_d2'
    model = 'icon-d2'
    NEAR_KM = 4.0
    cycle_h = 3
    latency_h = 2
    SFC = {'T_2M': 't2', 'TD_2M': 'td2', 'PMSL': 'mslp', 'PS': 'sp', 'U_10M': 'u10', 'V_10M': 'v10',
           'VMAX_10M': 'gust', 'CAPE_ML': 'cape_mu_src', 'CIN_ML': 'cin_mu_src', 'CLCT': 'tcc',
           'HZEROCL': 'frz_asl', 'LPI_MAX': 'lpi'}
    LEVELS = [1000, 975, 950, 850, 700, 600, 500, 400, 300, 250, 200]

    def last(self, run):
        return 48


class ICONEUEPS(Triangles):
    key = 'icon_eps'
    model = 'icon-eu-eps'
    NEAR_KM = 30.0
    cycle_h = 6
    latency_h = 5
    ready = 'TOT_PREC'
    member, count = 1, 40

    def _members(self, run, step, var, grid):
        self.read(run, step, var, grid, member=1)                                   # the map first, once
        with cf.ThreadPoolExecutor(12) as ex:
            got = list(ex.map(lambda m: self.read(run, step, var, grid, member=m), range(1, self.count + 1)))
        return np.stack([g[0] for g in got]), got[0][1]

    def frame(self, run, vt, grid, dt_h):
        step = int((vt - run).total_seconds() // 3600)
        if step <= 0 or step > 120 or step % 3:                                     # every hour to T+75, then every three
            return None
        try:
            tp, valid = self._members(run, step, 'TOT_PREC', grid)
            tp0 = self._members(run, step - dt_h, 'TOT_PREC', grid)[0] if step - dt_h > 0 else 0.0
            mem = {'precip': np.maximum(0, tp - tp0) / dt_h}
            try:
                mem['cape'] = self._members(run, step, 'CAPE_ML', grid)[0]
            except Exception:           # noqa: BLE001
                pass
        except Exception as e:          # noqa: BLE001
            log(f'icon_eps {vt}: {e}')
            return None
        return {'members': mem, 'sfc': {}, 'valid': valid}
