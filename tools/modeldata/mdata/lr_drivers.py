"""Long range drivers (10 Dec 2026, the 1.10 update): El Nino / La Nina and the sea temperatures round the UK.

    python -m mdata.lr_drivers         (mdata.longrange calls run())

ENSO plume   every member of every current NMME model's sea-surface temperature, averaged over the Nino 3.4 box
             (5S-5N, 170W-120W), each month for up to a year ahead, against that model's own 1991-2020 climate;
             only the rows of the box are read from each file (byte ranges of CPC's classic NetCDF). With the
             observed Nino 3.4 of the past 18 months (CPC's OISST indices, also against 1991-2020).
Sea temperatures  the North Atlantic and seas round the UK: each of the past 8 weeks observed (NOAA OISST v2.1
             daily anomalies against 1991-2020, NOAA PSL over OPeNDAP, read every 4th point: 1 degree), then the
             NMME models' average for each of the next 6 months.
Everything keyless (NOAA CPC, NOAA PSL), read once a month (the models) or once a day (the observed weeks).
"""
from __future__ import annotations

import base64
import concurrent.futures as cf
import json
import re
import sys
import time
import traceback
import warnings
from datetime import date, datetime, timedelta, timezone

import numpy as np

from .common import DATA
from .lr_hindcast import _get, _nc3_layout
from .lr_gefs import regrid, enc

CACHE = DATA / 'longrange'
NMME = 'https://ftp.cpc.ncep.noaa.gov/NMME/realtime_anom'
SSTOI = 'https://www.cpc.ncep.noaa.gov/data/indices/sstoi.indices'
OISST = 'https://psl.noaa.gov/thredds/dodsC/Datasets/noaa.oisst.v2.highres/sst.day.anom.{}.nc'
MODELS = ['CFSv2', 'CanESM5', 'GEM5.2_NEMO', 'NCAR_CESM1', 'NASA_GEOS5v2', 'GFDL_SPEAR', 'NCAR_CCSM4']
SLON = np.arange(-70.0, 30.0 + 0.5, 1.0)
SLAT = np.arange(72.0, 20.0 - 0.5, -1.0)


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def _ym(init, k):
    y, m = int(init[:4]), int(init[4:6]) - 1 + k
    return f'{y + m // 12:04d}{m % 12 + 1:02d}'


def newest_init():
    names = re.findall(r'href="(\d{10})/"', _get(f'{NMME}/ENSMEAN/', timeout=60).decode())
    return sorted(names)[-1] if names else None


def _nino_model(init, model):
    url = f'{NMME}/{model}/{init}/{model}.tmpsfc.{init[:6]}.anom.nc'
    dims, vs = _nc3_layout(_get(url, (0, 16383), timeout=60))
    vd, t, begin = vs['fcst']
    if vd[-2:] != ['lat', 'lon'] or t != 5 or len(vd) != 4:
        raise ValueError(f'layout {vd}')
    nm, nt, nlat, nlon = (dims[d] for d in vd)
    _, _, lb = vs['lat']
    lat = np.frombuffer(_get(url, (lb, lb + 4 * nlat - 1)), '>f4').astype(float)
    _, _, ob = vs['lon']
    lon = np.frombuffer(_get(url, (ob, ob + 4 * nlon - 1)), '>f4').astype(float) % 360
    rows = np.nonzero((lat >= -5.01) & (lat <= 5.01))[0]
    r0, r1 = int(rows[0]), int(rows[-1]) + 1
    cols = (lon >= 189.99) & (lon <= 240.01)
    w = np.cos(np.radians(lat[r0:r1]))[:, None] * cols[None, :]

    def one(mt):
        m, k = mt
        off = begin + 4 * (((m * nt + k) * nlat + r0) * nlon)
        a = np.frombuffer(_get(url, (off, off + 4 * (r1 - r0) * nlon - 1)), '>f4').reshape(r1 - r0, nlon).astype(float)
        ok = np.isfinite(a) & (np.abs(a) < 1e10) & (w > 0)
        return mt, float((a * w)[ok].sum() / w[ok].sum()) if ok.any() else None
    with cf.ThreadPoolExecutor(8) as ex:
        got = dict(ex.map(one, [(m, k) for m in range(nm) for k in range(nt)]))
    members = [[None if got[(m, k)] is None else round(got[(m, k)], 3) for k in range(nt)] for m in range(nm)]
    members = [r for r in members if any(v is not None for v in r)]
    return {'name': model.replace('_', ' '), 'members': members, 'months': [_ym(init, k) for k in range(nt)]}


def enso(init, old=None):
    if old and old.get('init') == init and old.get('models'):
        out = dict(old)
    else:
        models = []
        for m in MODELS:
            try:
                models.append(_nino_model(init, m))
                log(f'lr_drivers: Nino 3.4 {m} {len(models[-1]["members"])} members')
            except Exception as e:                                       # noqa: BLE001  (a model late this month)
                log(f'lr_drivers: Nino 3.4 {m}: {type(e).__name__}')
        months = sorted({ym for m in models for ym in m['months']})
        mean = []
        for ym in months:
            # each model one vote: the mean of the models' own means
            vals = []
            for m in models:
                if ym in m['months']:
                    k = m['months'].index(ym)
                    col = [r[k] for r in m['members'] if r[k] is not None]
                    if col:
                        vals.append(np.mean(col))
            mean.append(round(float(np.mean(vals)), 3) if vals else None)
        out = {'init': init, 'models': models, 'months': months, 'mean': mean}
    try:
        txt = _get(SSTOI, timeout=60).decode()
        rows = []
        for ln in txt.splitlines()[1:]:
            p = ln.split()
            if len(p) >= 10:
                rows.append([f'{int(p[0]):04d}{int(p[1]):02d}', float(p[9])])
        out['observed'] = rows[-18:]
    except Exception as e:                                               # noqa: BLE001
        log(f'lr_drivers: sstoi {e}')
    out['source'] = 'NMME (NOAA CPC): every member of each model; observed: CPC OISST indices. Anomalies against 1991-2020.'
    return out


def _oisst_week(d0: date, d1: date):
    """The mean OISST anomaly over the days d0..d1 (inclusive, one year) on the S grid."""
    import netCDF4 as nc
    for attempt in range(5):
        try:
            ds = nc.Dataset(OISST.format(d0.year))
            t = ds['time']
            first = nc.num2date(t[0], t.units, only_use_cftime_datetimes=False).date()
            i0, i1 = (d0 - first).days, (d1 - first).days + 1
            if i1 > len(t):
                ds.close()
                return None
            lat = np.asarray(ds['lat'][:], float)
            lon = np.asarray(ds['lon'][:], float)
            j = np.nonzero((lat >= SLAT[-1] - 1) & (lat <= SLAT[0] + 1))[0]
            a_w = np.nonzero(lon >= (SLON[0] % 360) - 1)[0]
            a_e = np.nonzero(lon <= SLON[-1] + 1)[0]
            parts = []
            for ix in (a_w, a_e):
                x = ds['anom'][i0:i1, j[0]:j[-1] + 1:4, ix[0]:ix[-1] + 1:4]
                parts.append((np.ma.filled(x.astype(np.float64), np.nan), lon[ix[0]:ix[-1] + 1:4]))
            ds.close()
            a = np.concatenate([p[0] for p in parts], -1)
            lo = np.concatenate([p[1] for p in parts])
            m = np.nanmean(a, 0)
            if np.isfinite(m).mean() < 0.2:
                raise OSError('empty')
            return regrid(lat[j[0]:j[-1] + 1:4], lo, m[None], SLAT, SLON)[0]
        except Exception:                                                # noqa: BLE001
            time.sleep(5 + 10 * attempt)
    return None


def _sst_forecast(init):
    url = f'{NMME}/ENSMEAN/{init}/NMME.tmpsfc.{init[:6]}.ENSMEAN.anom.nc'
    dims, vs = _nc3_layout(_get(url, (0, 8191)))
    vd, t, begin = vs['fcst']
    nlat, nlon = dims['lat'], dims['lon']
    _, _, lb = vs['lat']
    lat = np.frombuffer(_get(url, (lb, lb + 4 * nlat - 1)), '>f4').astype(float)
    _, _, ob = vs['lon']
    lon = np.frombuffer(_get(url, (ob, ob + 4 * nlon - 1)), '>f4').astype(float)
    rows = np.nonzero((lat >= SLAT[-1] - 2) & (lat <= SLAT[0] + 2))[0]
    r0, r1 = int(rows[0]), int(rows[-1]) + 1
    out = []
    for k in range(min(7, dims[vd[0]])):
        off = begin + 4 * (k * nlat * nlon + r0 * nlon)
        a = np.frombuffer(_get(url, (off, off + 4 * (r1 - r0) * nlon - 1)), '>f4').reshape(r1 - r0, nlon).astype(float)
        a[np.abs(a) > 1e10] = np.nan
        out.append((_ym(init, k), regrid(lat[r0:r1], lon, a[None], SLAT, SLON)[0]))
    return out


def sst(init, old=None):
    """The past 8 weeks observed (to the newest day PSL has) and the next months forecast."""
    today = datetime.now(timezone.utc).date()
    have = {w['from']: w for w in ((old or {}).get('frames') or []) if w.get('kind') == 'obs'}
    frames = []
    # the newest complete day: try back from two days ago
    end = None
    for back in range(1, 8):
        d = today - timedelta(days=back)
        if _oisst_week(d, d) is not None:
            end = d
            break
    if end is not None:
        for w in range(7, -1, -1):
            d1 = end - timedelta(days=7 * w)
            d0 = d1 - timedelta(days=6)
            key = d0.isoformat()
            if key in have and w > 0:
                frames.append(have[key])
                continue
            if d0.year != d1.year:
                a, b = _oisst_week(d0, date(d0.year, 12, 31)), _oisst_week(date(d1.year, 1, 1), d1)
                n0 = (date(d0.year, 12, 31) - d0).days + 1
                m = None if a is None or b is None else (a * n0 + b * (7 - n0)) / 7
            else:
                m = _oisst_week(d0, d1)
            if m is not None:
                frames.append({'kind': 'obs', 'from': key, 'to': d1.isoformat(), 'a': enc(np.clip(m, -5, 5), -5, 5)})
    fc_old = [f for f in ((old or {}).get('frames') or []) if f.get('kind') == 'fcst']
    if (old or {}).get('init') == init and fc_old:
        frames += fc_old
    else:
        try:
            for ym, a in _sst_forecast(init):
                if int(ym) <= int(today.strftime('%Y%m')):
                    continue                                              # a month already under way: the observed weeks show it
                frames.append({'kind': 'fcst', 'month': ym, 'a': enc(np.clip(a, -5, 5), -5, 5)})
        except Exception as e:                                           # noqa: BLE001
            log(f'lr_drivers: NMME sst {e}')
    return {'init': init, 'grid': {'lon0': float(SLON[0]), 'lat0': float(SLAT[0]), 'd': 1.0, 'nx': len(SLON), 'ny': len(SLAT), 'scale': 250, 'none': 255},
            'range': [-5, 5], 'frames': frames,
            'source': 'Observed: NOAA OISST v2.1 (NOAA PSL). Forecast: the NMME models\' average (NOAA CPC). Against 1991-2020.'}


def run(old=None):
    old = old or {}
    init = newest_init()
    out = {}
    try:
        out['enso'] = enso(init, old.get('enso'))
    except Exception as e:                                               # noqa: BLE001
        log(f'lr_drivers enso: {type(e).__name__}: {e}')
        out['enso'] = old.get('enso')
    try:
        out['sst'] = sst(init, old.get('sst'))
    except Exception as e:                                               # noqa: BLE001
        log(f'lr_drivers sst: {type(e).__name__}: {e}')
        out['sst'] = old.get('sst')
    return out


if __name__ == '__main__':
    warnings.filterwarnings('ignore')
    try:
        o = run()
        print(json.dumps({'enso': len((o.get('enso') or {}).get('models', [])), 'sst': len((o.get('sst') or {}).get('frames', []))}))
    except Exception:
        traceback.print_exc()
        sys.exit(1)
