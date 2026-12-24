"""Every model MWUK FROST uses, read member by member onto its land cells.

Each source gives, for a run and one of its own steps, arrays of (members, cells):
    tp    precipitation since the run began (mm)
    sf    snowfall since the run began (mm of water), where the model gives it
    fs    the frozen share of what is falling at the step (0-1), where it gives that instead
    t2, td2   screen temperature and dew point (C)
    t850  temperature at 850 hPa (C)
    ws    wind at 10 m (m/s), the single runs only
all at the MODEL's own ground (`ground`: its own heights where it publishes them, else the real ones smoothed); frost.physics
brings them to the real ground. NaN outside a model that covers only part of the map.

Where they come from: ECMWF's copy on Google Cloud (else AWS), NOAA and the Met Office on AWS, the German weather service's own
open data. Never Open-Meteo. The low-level reading is TCM NOVA's (nova.io_aws, nova.sources, nova.sources_dwd, nova.h5window).
"""
from __future__ import annotations

import concurrent.futures as cf
import threading
from datetime import timedelta

import numpy as np

from nova import sources as NS
from nova import sources_dwd as DW
from nova.io_aws import BUCKETS, decode_grib, exists, fetch_ranges, get, grib_axes, wgrib_index

from .config import HORIZON_H, SOURCES

K0 = 273.15


class Sampler:
    """Bilinear from a regular lat/lon source onto the cells (either orientation, 0..360 or -180..180)."""

    def __init__(self, lat_axis, lon_axis, lat, lon):
        lat_axis = np.asarray(lat_axis, float)
        lon_axis = np.asarray(lon_axis, float)
        dlon = lon_axis[1] - lon_axis[0]
        glob = abs(len(lon_axis) * dlon - 360) < 1
        lons = np.where(lon < lon_axis.min(), lon + 360, lon) if lon_axis.min() >= 0 else lon
        fy = (lat - lat_axis[0]) / (lat_axis[1] - lat_axis[0])
        fx = (lons - lon_axis[0]) / dlon
        ny, nx = len(lat_axis), len(lon_axis)
        self.i0 = np.clip(np.floor(fy).astype(np.int64), 0, ny - 2)
        self.j0 = np.clip(np.floor(fx).astype(np.int64), 0, nx - 1 if glob else nx - 2)
        self.j1 = (self.j0 + 1) % nx if glob else self.j0 + 1
        self.ty = np.clip(fy - self.i0, 0, 1).astype(np.float32)
        self.tx = np.clip(fx - self.j0, 0, 1).astype(np.float32)

    def __call__(self, a):
        i0, i1, j0, j1, tx, ty = self.i0, self.i0 + 1, self.j0, self.j1, self.tx, self.ty
        return ((a[i0, j0] * (1 - tx) + a[i0, j1] * tx) * (1 - ty) + (a[i1, j0] * (1 - tx) + a[i1, j1] * tx) * ty).astype(np.float32)


def dewpoint(e):
    """Dew point (C) of a vapour pressure (hPa), Magnus."""
    g = np.log(np.maximum(e, 1e-3) / 6.112)
    return 243.04 * g / (17.625 - g)


class Source:
    key = ''
    members = 1

    def __init__(self, cells):
        self.cells = cells
        self.cfg = SOURCES[self.key]
        self.errors = []
        self.limit = self.members                      # how many of an ensemble's members are read (fewer in tests)
        self._samplers = {}
        self._lock = threading.Lock()

    def note(self, what, e):
        if len(self.errors) < 40:
            self.errors.append(f'{what}: {type(e).__name__}: {str(e)[:160]}')

    def sample(self, meta, a):
        k = (meta['Ni'], meta['Nj'], meta.get('latitudeOfFirstGridPointInDegrees'), meta.get('longitudeOfFirstGridPointInDegrees'))
        with self._lock:
            if k not in self._samplers:
                lat, lon = grib_axes(meta)
                self._samplers[k] = Sampler(lat, lon, self.cells.lat, self.cells.lon)
        return self._samplers[k](a)

    every = 6

    def runs_before(self, cycle, back_h=18):
        return [cycle - timedelta(hours=h) for h in range(0, back_h + 1, self.every) if (cycle - timedelta(hours=h)).hour % self.every == 0]

    def schedule(self, run):
        raise NotImplementedError

    def available(self, run, need_h):
        raise NotImplementedError

    def fetch(self, run, step):
        raise NotImplementedError

    def own_ground(self, run):
        """The model's own heights at the cells (m), or None where it does not publish them."""
        return None

    def ground(self, run):
        try:
            z = self.own_ground(run)
            if z is not None and np.isfinite(z).any():
                return np.where(np.isfinite(z), z, self.cells.ground(self.cfg['res_km'])).astype(np.float32)
        except Exception as e:                          # noqa: BLE001
            self.note('own ground', e)
        return self.cells.ground(self.cfg['res_km'])


# ── ECMWF (IFS, AIFS, and their ensembles), from the Google Cloud copy first ────────────────────
class _Ecm(Source):
    path = stem = ''
    params = ('tp', 'sf', '2t', '2d')

    def __init__(self, cells):
        super().__init__(cells)
        self._host = {}                                # nova's helpers remember which copy answered
        if self.members == 1:
            self.params = self.params + ('10u', '10v')

    def schedule(self, run):
        long = run.hour in (0, 12)
        if self.key in ('aifs', 'aifs_ens'):
            return list(range(0, HORIZON_H + 25, 6))
        if self.key == 'ifs_ens':
            return list(range(0, 145, 3)) + (list(range(150, HORIZON_H + 25, 6)) if long else [])
        return list(range(0, 145, 3)) + list(range(150, 241, 6)) if long else list(range(0, 91, 3))

    def available(self, run, need_h):
        return NS._ecm_available(self, run, need_h)

    def own_ground(self, run):
        o = self if self.members == 1 else {'ifs_ens': IFS, 'aifs_ens': AIFS}[self.key](self.cells)
        r = next(x for x in NS._ecm_index(o, run, 0) if x.get('param') == 'z' and x.get('levtype') == 'sfc')
        a, meta = decode_grib(get(NS._ecm_base(o, run, 0) + '.grib2', (r['_offset'], r['_offset'] + r['_length'] - 1)))
        return self.sample(meta, a) / 9.80665

    def fetch(self, run, step):
        idx = NS._ecm_index(self, run, step)
        if not idx:
            return None
        want = [(r['_offset'], r['_offset'] + r['_length'] - 1, (r['param'] if r.get('levtype') == 'sfc' else 't850', int(r.get('number', 0))))
                for r in idx
                if ((r.get('levtype') == 'sfc' and r.get('param') in self.params)
                    or (r.get('levtype') == 'pl' and r.get('param') == 't' and str(r.get('levelist')) == '850')) and int(r.get('number', 0)) <= self.limit]
        if not want:
            return None
        blobs = fetch_ranges(NS._ecm_base(self, run, step) + '.grib2', want, gap=200_000, workers=16)
        nums = sorted({n for p, n in blobs if p == 'tp'})
        if not nums:
            return None
        row = {n: i for i, n in enumerate(nums)}
        out, got = {}, {}
        for p, n in list(blobs):
            if n not in row:
                continue
            a, meta = decode_grib(blobs.pop((p, n)))
            v = self.sample(meta, a)
            if p in ('tp', 'sf'):
                v = v * (1000.0 if str(meta.get('units', 'm')).strip() == 'm' else 1.0)    # IFS: m, AIFS: kg m-2
            elif p not in ('10u', '10v'):
                v = v - K0
            out.setdefault(p, np.full((len(nums), self.cells.n), np.nan, np.float32))[row[n]] = v
            got[p] = got.get(p, 0) + 1
        out = {p: a for p, a in out.items() if got[p] == len(nums)}
        return {'tp': out['tp'], 'sf': out.get('sf'), 'fs': None, 't2': out.get('2t'), 'td2': out.get('2d'), 't850': out.get('t850'),
                'ws': np.hypot(out['10u'], out['10v']) if '10u' in out and '10v' in out else None}


class IFS(_Ecm):
    key, path, stem = 'ifs', 'ifs/0p25/oper', 'oper-fc'


class AIFS(_Ecm):
    key, path, stem = 'aifs', 'aifs-single/0p25/oper', 'oper-fc'


class IFSEns(_Ecm):
    key, path, stem, members = 'ifs_ens', 'ifs/0p25/enfo', 'enfo-ef', 50


class AIFSEns(_Ecm):
    key, path, stem, members = 'aifs_ens', 'aifs-ens/0p25/enfo', 'enfo-pf', 50


# ── NOAA GFS and GEFS (AWS), precipitation in buckets made into totals ──────────────────────────
def _apcp_records(idx):
    """APCP records of a step as (start h, end h, record)."""
    out = []
    for r in idx:
        if r['var'] != 'APCP' or r['level'] != 'surface':
            continue
        try:
            a, b = r['desc'].split()[0].split('-')
            day = 24 if ' day ' in r['desc'] else 1    # '0-1 day acc fcst' is the first 24 hours
            out.append((int(a) * day, int(b) * day, r))
        except Exception:                               # noqa: BLE001
            pass
    return out


class _Noaa(Source):
    def __init__(self, cells):
        super().__init__(cells)
        self._cum = {}                                # (run, member) -> {step: precipitation since the run began}

    def total(self, run, m, step, recs):
        """Precipitation since the run began at `step`, from this step's buckets and earlier totals."""
        cum = self._cum.setdefault((run, m), {0: 0.0})
        for a, b, v in sorted(recs, key=lambda x: x[0]):
            if b == step and a in cum:
                cum[step] = cum[a] + v
                break
        else:                                          # the step this one builds on could not be read: its amount, stretched back to the last
            got = [(a, b, v) for a, b, v in recs if b == step]
            if not got:
                return None
            a, b, v = got[-1]
            last = max(s for s in cum if s < step)
            cum[step] = cum[last] + v * (step - last) / (b - a)
        for old in [s for s in cum if 0 < s < step - 12]:
            del cum[old]
        return cum[step]

    def _one(self, run, m, step, url):
        try:
            idx = wgrib_index(get(url + '.idx', tries=4, timeout=60).decode())
        except Exception as e:                          # noqa: BLE001
            self.note(f'T+{step} member {m}', e)
            return None
        want, apcp = [], _apcp_records(idx)
        for a, b, r in apcp:
            want.append((r['start'], r['end'], f'APCP|{a}|{b}'))
        for r in idx:
            k = (r['var'], r['level'])
            if k in self.FIELDS:
                want.append((r['start'], r['end'], self.FIELDS[k]))
        if not apcp and step:
            return None
        got = {}
        for k, blob in fetch_ranges(url, want, gap=400_000, workers=4).items():
            a, meta = decode_grib(blob)
            got[k] = self.sample(meta, a)
        return got

    def fetch(self, run, step):
        ids = self.member_ids()
        with cf.ThreadPoolExecutor(min(8, self.limit)) as ex:
            res = list(ex.map(lambda m: self._one(run, m, step, self.url(run, m, step)), ids))
        if any(r is None for r in res):
            return None
        n, M = self.cells.n, len(ids)
        out = {k: np.full((M, n), np.nan, np.float32) for k in ('tp', 'fs', 't2', 'td2', 't850')}
        for i, (m, got) in enumerate(zip(ids, res)):
            recs = [(int(k.split('|')[1]), int(k.split('|')[2]), v) for k, v in got.items() if k.startswith('APCP|')]
            tot = 0.0 if step == 0 else self.total(run, m, step, recs)
            if tot is None:
                return None
            out['tp'][i] = tot
            f = self.frozen(got)
            if f is not None:
                out['fs'][i] = f
            if 't2' in got:
                out['t2'][i] = got['t2'] - K0
            d = self.dewpoint(got)
            if d is not None:
                out['td2'][i] = d
            if 't850' in got:
                out['t850'][i] = got['t850'] - K0
        ws = np.hypot(res[0]['u10'], res[0]['v10'])[None] if M == 1 and 'u10' in res[0] and 'v10' in res[0] else None
        return {**out, 'sf': None, 'ws': ws}


class GFS(_Noaa):
    key = 'gfs'
    FIELDS = {('CPOFP', 'surface'): 'cpofp', ('TMP', '2 m above ground'): 't2', ('DPT', '2 m above ground'): 'td2',
              ('TMP', '850 mb'): 't850', ('UGRD', '10 m above ground'): 'u10', ('VGRD', '10 m above ground'): 'v10'}

    def member_ids(self):
        return [0]

    def url(self, run, m, f):
        return f'{BUCKETS["gfs"]}/gfs.{run:%Y%m%d}/{run:%H}/atmos/gfs.t{run:%H}z.pgrb2.0p25.f{f:03d}'

    def schedule(self, run):
        return list(range(0, HORIZON_H + 25, 3))

    def available(self, run, need_h):
        return exists(self.url(run, 0, int(np.ceil(need_h / 3) * 3)) + '.idx')

    def own_ground(self, run):
        u = self.url(run, 0, 0)
        r = next(x for x in wgrib_index(get(u + '.idx').decode()) if (x['var'], x['level']) == ('HGT', 'surface'))
        a, meta = decode_grib(get(u, (r['start'], r['end'])))
        return self.sample(meta, a)

    def frozen(self, got):
        c = got.get('cpofp')                           # percent of frozen precipitation (-50: none falling)
        return None if c is None else np.where(c >= 0, np.clip(c / 100.0, 0, 1), np.nan)

    def dewpoint(self, got):
        return got['td2'] - K0 if 'td2' in got else None


class GEFS(_Noaa):
    key, members = 'gefs', 30
    FIELDS = {('CSNOW', 'surface'): 'csnow', ('TMP', '2 m above ground'): 't2', ('RH', '2 m above ground'): 'rh2', ('TMP', '850 mb'): 't850'}

    def member_ids(self):
        return list(range(1, self.limit + 1))

    def url(self, run, m, f):
        return f'{BUCKETS["gefs"]}/gefs.{run:%Y%m%d}/{run:%H}/atmos/pgrb2ap5/gep{m:02d}.t{run:%H}z.pgrb2a.0p50.f{f:03d}'

    def schedule(self, run):
        return list(range(0, 241, 3)) + list(range(246, HORIZON_H + 25, 6))

    def available(self, run, need_h):
        return exists(self.url(run, 1, int(np.ceil(need_h / 3) * 3)) + '.idx')

    def frozen(self, got):
        s = got.get('csnow')                           # its yes or no, as the rule was fitted (a share between grid points)
        return None if s is None else np.clip(s, 0, 1)

    def dewpoint(self, got):
        t, rh = got.get('t2'), got.get('rh2')
        if t is None or rh is None:
            return None
        tc = t - K0
        g = np.log(np.clip(rh, 1, 100) / 100.0) + 17.625 * tc / (243.04 + tc)
        return 243.04 * g / (17.625 - g)


# ── the Met Office (UKV, Global): hourly amounts added up to totals ─────────────────────────────
class _MetOffice(Source):
    """Every three hours, each with the amounts of the hours between."""
    hourly_to = 54
    snow = ('snowfall_accumulation', False)            # its name, and whether it is the rain that is given instead

    def __init__(self, cells):
        super().__init__(cells)
        self.R = NS.READERS[self.key]()
        self._chain = {}                              # run -> (step, tp, sf): the totals so far

    def schedule(self, run):
        return list(range(0, self.reach(run) + 1, 3))

    def available(self, run, need_h):
        return exists(self.R.key_for(run, run + timedelta(hours=min(int(need_h) // 3 * 3, self.reach(run))), 'temperature_at_screen_level'))

    def _field(self, run, h, name):
        return self.R.field(run, run + timedelta(hours=h), name, self.cells)[0].astype(np.float32)

    def _try(self, run, h, name):
        try:
            return self._field(run, h, name)
        except Exception as e:                          # noqa: BLE001
            self.note(f'T+{h} {name}', e)
            return None

    def _amount(self, run, step, name):
        """mm in the three hours to `step`: from its three hourly amounts, else the three-hourly one. An hour that cannot be read
        counts as the mean of the others."""
        if step <= self.hourly_to:
            with cf.ThreadPoolExecutor(3) as ex:
                got = [a for a in ex.map(lambda h: self._try(run, h, f'{name}-PT01H'), (step - 2, step - 1, step)) if a is not None]
            if got:
                return np.maximum(sum(got), 0) * 1000.0 * 3 / len(got)
        a = self._try(run, step, f'{name}-PT03H')
        return None if a is None else np.maximum(a, 0) * 1000.0

    def fetch(self, run, step):
        """A step whose rain cannot be read is a gap for its two periods; the totals carry on over it."""
        n = self.cells.n
        last = self._chain.get(run)
        with cf.ThreadPoolExecutor(6) as ex:
            ws = ex.submit(self._try, run, step, 'wind_speed_at_10m')
            t2 = ex.submit(self._try, run, step, 'temperature_at_screen_level')
            td = ex.submit(self._try, run, step, 'temperature_of_dew_point_at_screen_level')
            t8 = ex.submit(self.t850, run, step)
            if last is None or last[0] >= step:
                p, s = np.zeros(n, np.float32), np.zeros(n, np.float32)
                p[~np.isfinite(t2.result() if t2.result() is not None else p)] = np.nan
                last = (step, 0.0, 0.0)
            else:
                P, S = ex.submit(self._amount, run, step, 'precipitation_accumulation'), ex.submit(self._amount, run, step, self.snow[0])
                p, s = P.result(), S.result()
        t2, td, t8 = t2.result(), td.result(), t8.result()
        if p is None:
            self._chain[run] = (step, last[1], last[2])
            return None
        if s is None:
            s = p * np.nan
        elif self.snow[1]:
            s = np.maximum(p - s, 0)
        tp, sf = last[1] + p, last[2] + np.nan_to_num(s)
        self._chain[run] = (step, tp, sf)
        if t2 is None:
            return None
        one = lambda a: None if a is None else a[None, :]                                      # noqa: E731
        return {'tp': one(tp), 'sf': one(sf), 'fs': None, 't2': one(t2 - K0), 'td2': one((td if td is not None else t2 - 1.0) - K0), 't850': one(t8),
                'ws': one(ws.result())}

    def t850(self, run, step):
        return None

    def own_ground(self, run):
        return self._field(run, 0, 'height_of_orography')


class UKV(_MetOffice):
    key, every = 'ukv', 3

    def reach(self, run):
        return 120 if run.hour in (3, 15) else 54


def _t850_window(url, lat_lim, lon_lim):
    from nova.h5window import read_window
    return read_window(url, lat_lim=lat_lim, lon_lim=lon_lim, keep=[850])


class MOGlobal(_MetOffice):
    key = 'mo_global'
    snow = ('rainfall_accumulation', True)

    def __init__(self, cells):
        super().__init__(cells)
        self._air, self._pool = {}, None

    def reach(self, run):
        return 168 if run.hour in (0, 12) else 66

    def ahead(self, run, steps):
        """The air at 850 hPa of every step asked for, side by side in processes of their own: finding one level in a file of
        160 MB takes 130 small reads, and only the map's part of it is then fetched."""
        import multiprocessing as mp
        la, lo = self.cells.lat, self.cells.lon
        box = ((float(la.min()) - .3, float(la.max()) + .3), (float(lo.min()) - .3, float(lo.max()) + .3))
        if self._pool is None:
            self._pool = cf.ProcessPoolExecutor(4, mp_context=mp.get_context('spawn'))
        for s in steps:
            if (run, s) not in self._air:
                self._air[(run, s)] = self._pool.submit(_t850_window, self.R.key_for(run, run + timedelta(hours=s), 'temperature_on_pressure_levels'), *box)

    def t850(self, run, step):
        f = self._air.pop((run, step), None)
        if f is None:
            return None
        try:
            a, lat, lon, _ = f.result(timeout=300)
            return Sampler(lat, lon, self.cells.lat, self.cells.lon)(a[0]) - K0
        except Exception as e:                          # noqa: BLE001
            self.note(f'T+{step} 850 hPa', e)
            return None

    def close(self):
        if self._pool is not None:
            self._pool.shutdown(wait=False, cancel_futures=True)


# ── the German weather service (ICON-EU, ICON-D2, ICON-EU-EPS), on their own triangles ──────────
class _Icon(Source):
    reader = None
    frozen = ('SNOW_GSP', 'SNOW_CON')
    step_h = 3

    def __init__(self, cells):
        super().__init__(cells)
        self.R = self.reader()

    def schedule(self, run):
        return list(range(0, min(self.R.last(run), HORIZON_H + 24) + 1, self.step_h))

    def available(self, run, need_h):
        return self.R.available(run, int(need_h) // 3 * 3)

    def _get(self, run, step, var, lev=None, member=None):
        return self.R.read(run, step, var, self.cells, lev, member)[0]

    def own_ground(self, run):
        return self._get(run, 0, 'HSURF', member=self.R.member)

    def _member(self, run, step, m):
        """tp, sf, t2, td2, t850 of one member, and a single run's wind: None if any of the first three is missing."""
        def one(v):
            try:
                return self._get(run, step, v[0], v[1], m)
            except Exception as e:                      # noqa: BLE001
                self.note(f'T+{step} {v[0]}{"" if m is None else f" member {m}"}', e)
                return None
        want = ([('TOT_PREC', None)] + [(v, None) for v in self.frozen] if step else []) + [('T_2M', None), (self.moist, None), ('T', 850)]
        want += [('U_10M', None), ('V_10M', None)] if m is None else []
        got = {v[0]: one(v) for v in want} if m is not None else dict(zip([v[0] for v in want], self._ex.map(one, want)))
        if got.get('T_2M') is None or (step and got.get('TOT_PREC') is None):
            return None
        t2 = got['T_2M'] - K0
        inside = np.isfinite(t2)
        zero = np.where(inside, 0.0, np.nan).astype(np.float32)
        s = [got[v] for v in self.frozen if step and got.get(v) is not None]
        return (got['TOT_PREC'] if step else zero, (sum(s) if s else zero * np.nan) if step else zero, t2,
                self.dew(got.get(self.moist), t2), got['T'] - K0 if got.get('T') is not None else zero * np.nan,
                np.hypot(got['U_10M'], got['V_10M']) if got.get('U_10M') is not None and got.get('V_10M') is not None else zero * np.nan)

    moist = 'TD_2M'

    def dew(self, a, t2):
        return t2 - 1.0 if a is None else a - K0

    def fetch(self, run, step):
        ms = [None] if self.members == 1 else list(range(1, self.limit + 1))
        self._get(run, step, 'T_2M', member=ms[0])      # the map from triangles to cells first, once
        with cf.ThreadPoolExecutor(6 if self.members == 1 else 16) as ex:
            self._ex = ex
            got = [self._member(run, step, None)] if self.members == 1 else list(ex.map(lambda m: self._member(run, step, m), ms))
        got = [g if g is not None or m is None else self._member(run, step, m) for g, m in zip(got, ms)]      # a second try for a member that failed
        if any(g is None for g in got):
            return None
        a = [np.stack(x) for x in zip(*got)]
        return {'tp': a[0], 'sf': a[1] if np.isfinite(a[1]).any() else None, 'fs': None, 't2': a[2], 'td2': a[3], 't850': a[4],
                'ws': a[5] if self.members == 1 else None}


class ICONEU(_Icon):
    key, reader = 'icon_eu', DW.ICONEU


class ICOND2(_Icon):
    key, reader, every = 'icon_d2', DW.ICOND2, 3
    frozen = ('SNOW_GSP', 'SNOW_CON', 'GRAU_GSP')      # soft hail counts as snow, as the airports report it


class _Eps(DW.ICONEUEPS):
    """The ensemble's reader with the humidity of its lowest layer (10 m up): it gives no dew point."""

    def url(self, run, step, var, lev=None, member=None):
        u = super().url(run, step, var, lev, member)
        return u.replace('/p/QV/', '/p/QV/lvt1/150/lv1/74/') if var == 'QV' else u


class ICONEPS(_Icon):
    key, reader, members, moist = 'icon_eps', _Eps, 40, 'QV'

    def __init__(self, cells):
        super().__init__(cells)
        self._read = {}

    def _once(self, run, step, var, lev, member):
        """A field read once: the step after next asks for it again."""
        k = (step, var, member)
        if k not in self._read:
            self._read[k] = super()._get(run, step, var, lev, member)
        return self._read[k]

    def _get(self, run, step, var, lev=None, member=None):
        """The runs of 06 and 18 UTC give snow and the air at 850 hPa every six hours only (rain and the rest every three). Between
        two of those the air is half way, and what fell has the six hours' share of snow."""
        if run.hour % 12 == 0 or var not in ('TOT_PREC', 'SNOW_GSP', 'SNOW_CON', 'T'):
            return super()._get(run, step, var, lev, member)
        if step % 6 == 0:
            return self._once(run, max(step, 6) if var == 'T' else step, var, lev, member)          # no air at 0 h
        if var == 'TOT_PREC':
            return self._once(run, step, var, lev, member)
        a, b = self._get(run, step - 3, var, lev, member) if step > 3 or var == 'T' else 0.0, self._get(run, step + 3, var, lev, member)
        if var == 'T':
            return 0.5 * (a + b)
        r0, r, r1 = (self._get(run, s, 'TOT_PREC', None, member) if s else 0.0 for s in (step - 3, step, step + 3))
        return a + (b - a) * np.where(r1 - r0 > 0.02, np.clip((r - r0) / np.maximum(r1 - r0, 0.02), 0, 1), 0.5).astype(np.float32)

    def fetch(self, run, step):
        self._read = {k: v for k, v in self._read.items() if k[0] >= step - 3}
        return super().fetch(run, step)

    def dew(self, q, t2):
        if q is None:
            return t2 - 1.0
        q = np.maximum(q, 1e-6)
        p = 1010.0 * np.exp(-self.zc / 8200.0)          # its ground's usual pressure: good to 0.4 C
        return dewpoint(q * p / (0.622 + 0.378 * q))

    def ground(self, run):
        self.zc = super().ground(run)
        return self.zc


READERS = {'ukv': UKV, 'mo_global': MOGlobal, 'ifs': IFS, 'aifs': AIFS, 'gfs': GFS, 'icon_eu': ICONEU, 'icon_d2': ICOND2,
           'ifs_ens': IFSEns, 'aifs_ens': AIFSEns, 'gefs': GEFS, 'icon_eps': ICONEPS}


# ── the ground as the run begins ────────────────────────────────────────────────────────────────
def start(cells, cycle, log=print):
    """Snow on the ground (cm, and its mm of water) and the warmth of the top of the soil (C) as the run begins: the German model's
    analysis (6.5 km), the UKV's own in Britain and Ireland, ECMWF's where neither reaches."""
    n = cells.n
    D, W, tg = (np.full(n, np.nan, np.float32) for _ in range(3))
    notes = []
    try:
        src = IFS(cells)
        run = next(r for r in src.runs_before(cycle, 24) if src.available(r, 0))
        step = int((cycle - run).total_seconds() // 3600)
        idx = NS._ecm_index(src, run, step)
        got = {}
        for r in idx:
            k = r.get('param')
            if (k in ('sd', 'rsn') and r.get('levtype') == 'sfc') or (k == 'sot' and str(r.get('levelist')) == '1'):
                a, meta = decode_grib(get(NS._ecm_base(src, run, step) + '.grib2', (r['_offset'], r['_offset'] + r['_length'] - 1)))
                got[k] = src.sample(meta, a)
        W = np.clip(got['sd'] * 1000.0, 0, 3000)
        D = W / np.clip(got['rsn'] / 100.0, 0.6, 5.5)     # kg m-3 -> mm of water a cm
        tg = got['sot'] - K0 if 'sot' in got else tg
        notes.append(f'ECMWF {run:%d %HZ}')
    except Exception as e:                              # noqa: BLE001
        log(f'start: ECMWF: {type(e).__name__}: {str(e)[:160]}')
    try:
        src = ICONEU(cells)
        run = next(r for r in src.runs_before(cycle, 24) if src.R.available(r, 0))
        step = int((cycle - run).total_seconds() // 3600)
        h, w = src._get(run, step, 'H_SNOW') * 100.0, src._get(run, step, 'W_SNOW')
        ok = np.isfinite(h) & np.isfinite(w)
        D, W = np.where(ok, np.clip(h, 0, 1000), D), np.where(ok, np.clip(w, 0, 3000), W)
        u, soil = src.R.url, 'T_SO'
        src.R.url = lambda r, s, v, lev=None, member=None: u(r, s, v, lev, member).replace('/p/T_SO/', '/p/T_SO/lvt1/106/lv1/0.06/')
        t = src._get(run, step, soil) - K0
        tg = np.where(np.isfinite(t), t, tg)
        notes.append(f'ICON-EU {run:%d %HZ}')
    except Exception as e:                              # noqa: BLE001
        log(f'start: ICON-EU: {type(e).__name__}: {str(e)[:160]}')
    try:
        src = UKV(cells)
        run = next(r for r in src.runs_before(cycle, 12) if src.available(r, 0))
        h = int((cycle - run).total_seconds() // 3600)
        w = src._field(run, h, 'snow_depth_water_equivalent') * 1000.0
        ok = np.isfinite(w) & (cells.isles > 0)
        w = np.clip(w, 0, 600)                         # a few cells on the tops never melt out and gather metres
        D, W = np.where(ok, w / np.clip(1.3 + 0.012 * w, 1.3, 3.5), D), np.where(ok, w, W)
        notes.append(f'UKV {run:%d %HZ}')
    except Exception as e:                              # noqa: BLE001
        log(f'start: UKV: {type(e).__name__}: {str(e)[:160]}')
    D, W = np.nan_to_num(D).astype(np.float32), np.nan_to_num(W).astype(np.float32)
    thin = (W < 0.3) | (D < 0.1)
    D[thin] = W[thin] = 0
    W = np.where(D > 0, np.clip(W, 0.6 * D, 5.5 * D), 0).astype(np.float32)
    return D, W, np.where(np.isfinite(tg), tg, 3.0).astype(np.float32), notes
