"""Long range drivers (10 Dec 2026, the 1.10 update): El Nino / La Nina and the sea temperatures round the UK.

    python -m mdata.lr_drivers         (mdata.longrange calls run())

ENSO plume   every member of every current NMME model's sea-surface temperature, averaged over the Nino 3.4 box
             (5S-5N, 170W-120W), each month for up to a year ahead, against that model's own 1991-2020 climate;
             only the rows of the box are read from each file (byte ranges of CPC's classic NetCDF). With the
             observed Nino 3.4 of the past 18 months (CPC's OISST indices, also against 1991-2020). Since 26 Dec 2026
             the forecast the page shows is put together from it and the weekly measurements in mdata/lr_enso.py.
Sea temperatures  the North Atlantic and seas round the UK: each of the past 8 weeks observed, then the NMME models'
             average for each of the next 6 months. Observed: NOAA OISST v2.1's daily sea temperature (0.25 degrees,
             averaged to 1 degree) less its own 1991-2020 normal for the day (lr_sst_normal.json, five yearly waves
             fitted to PSL's daily long-term means). The days are kept in longrange/oisst.npz, so a run reads only
             the new ones: from PSL's files (mdata/lr_psl.py), or NCEI's or AWS's own copy when PSL does not answer.
             Until 25 Dec 2026 it used the files' ready-made anomaly, over PSL's OPeNDAP service, which stopped
             answering that week. That anomaly is not against 1991-2020, as the page says: its own normal (measured
             on 20 December) is 0.26 C lower over the North Atlantic, 0.27 in the Mediterranean, 0.13 west of
             Ireland and 0.04 in the North Sea, so the seas were shown that much too warm.
Everything keyless (NOAA CPC, PSL, NCEI), read once a month (the models) or once a day (the observed weeks).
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
from pathlib import Path

import numpy as np

from .common import DATA, _replace
from .lr_hindcast import _get, _nc3_layout
from .lr_gefs import regrid, enc
from . import lr_enso, lr_psl

CACHE = DATA / 'longrange'
NMME = 'https://ftp.cpc.ncep.noaa.gov/NMME/realtime_anom'
SSTOI = 'https://www.cpc.ncep.noaa.gov/data/indices/sstoi.indices'
OISST = 'noaa.oisst.v2.highres/sst.day.mean.{}.nc'                      # PSL's year file, up to yesterday
OISST_DAY = ('https://www.ncei.noaa.gov/data/sea-surface-temperature-optimum-interpolation/v2.1/access/avhrr',
             'https://noaa-cdr-sea-surface-temp-optimum-interpolation-pds.s3.amazonaws.com/data/v2.1/avhrr')
SST_NORMAL = Path(__file__).with_name('lr_sst_normal.json')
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
    try:                                                                 # the forecast the page shows: the newest week, the models and what usually follows
        out['outlook'] = lr_enso.outlook(out, lr_enso.weekly(_get(lr_enso.WEEKLY, timeout=60).decode('ascii', 'replace')))
    except Exception as e:                                               # noqa: BLE001  (no answer: the weeks known so far)
        log(f'lr_drivers: weekly Nino 3.4 {type(e).__name__}: {e}'[:160])
        was = (old or {}).get('outlook')
        now = was and lr_enso.outlook(out, [(date.fromisoformat(d), v) for d, v in was['weeks']])
        out['outlook'] = dict(now, top=was['top'], since=was['since']) if now else None
    return out


def _boxes(a, lat, lon):
    """OISST's 0.25-degree cells -> means over the 1-degree boxes centred on SLAT, SLON (4 or more of the 16 cells sea)."""
    d = np.array([-0.375, -0.125, 0.125, 0.375])
    j = np.abs(lat[None, None, :] - (SLAT[:, None] + d)[..., None]).argmin(-1)
    i = np.abs(lon[None, None, :] - ((SLON[:, None] + d) % 360)[..., None]).argmin(-1)
    b = a[j[:, None, :, None], i[None, :, None, :]].reshape(len(SLAT), len(SLON), 16)
    n = np.isfinite(b).sum(-1)
    return np.where(n >= 4, np.nansum(b, -1) / np.maximum(n, 1), np.nan).astype(np.float32)


def _sst_normal(d: date):
    """The 1991-2020 normal for a day on the S grid (deg C, NaN over land)."""
    global _SSTN
    if _SSTN is None:
        j = json.loads(SST_NORMAL.read_text())
        q = np.frombuffer(base64.b64decode(j['q']), '<i2').reshape(j['shape']).astype(np.float64)
        _SSTN = np.where(q == -32768, np.nan, q * j['scale'])
    x = 2 * np.pi * (d.timetuple().tm_yday - 0.5) / 365.25
    w = [1.0] + [f(k * x) for k in range(1, (len(_SSTN) - 1) // 2 + 1) for f in (np.cos, np.sin)]
    return np.tensordot(w, _SSTN, (0, 0))


_SSTN = None


def _oisst_file(d: date):
    """One day from NCEI's own daily files (or their copy on AWS)."""
    import netCDF4 as nc
    for base in OISST_DAY:
        for end in ('', '_preliminary'):
            try:
                raw = _get(f'{base}/{d:%Y%m}/oisst-avhrr-v02r01.{d:%Y%m%d}{end}.nc', timeout=45)
            except Exception:                                            # noqa: BLE001  (not there, or no answer)
                continue
            ds = nc.Dataset('day', memory=raw)
            try:
                return _boxes(np.ma.filled(ds['sst'][0, 0].astype(np.float64), np.nan), np.asarray(ds['lat'][:], float), np.asarray(ds['lon'][:], float))
            finally:
                ds.close()
    return None


def sst_days(today: date, back=60, most=300.0):
    """The past days' sea temperature on the S grid, {day: (53, 101) deg C}: those kept, and the new ones read. The
    newest fortnight is provisional at NCEI, so a day is read once more when it is 16 days old. Gives up asking after
    `most` seconds and goes on with what there is."""
    f = CACHE / 'oisst.npz'
    have, early = {}, set()
    if f.exists():
        with np.load(f) as z:
            have = {date.fromordinal(int(o)): a for o, a in zip(z['day'], z['sst'].astype(np.float32) / 100)}
            have = {d: np.where(a < -300, np.nan, a) for d, a in have.items()}
            early = {date.fromordinal(int(o)) for o in z['early']}
    want = [today - timedelta(days=k) for k in range(1, back)]
    need = [d for d in want if d not in have or (d in early and (today - d).days > 15)]
    t0, new = time.time(), 0
    for y in sorted({d.year for d in need}, reverse=True):
        try:
            with lr_psl.open_file(OISST.format(y)) as h:
                n = h['time'].shape[0]
                lat, lon = h['lat'][:].astype(float), h['lon'][:].astype(float)
                for d in [d for d in need if d.year == y]:
                    i = (d - date(y, 1, 1)).days
                    if i >= n or time.time() - t0 > most:
                        continue
                    have[d] = _boxes(lr_psl.field(h, 'sst', i), lat, lon)
                    new += 1
                    (early.add if (today - d).days <= 15 else early.discard)(d)
        except Exception as e:                                           # noqa: BLE001
            log(f'lr_drivers: PSL sea temperatures {y}: {type(e).__name__}: {e}'[:200])
    for d in [d for d in want if d not in have]:
        if time.time() - t0 > most:
            break
        a = _oisst_file(d)
        if a is not None:
            have[d] = a
            new += 1
            early.add(d)
        elif (today - d).days > 3:                                       # nobody answers: no use asking for the rest
            break
    keep = sorted(d for d in have if (today - d).days < back + 10)
    if new:
        CACHE.mkdir(parents=True, exist_ok=True)
        tmp = CACHE / 'oisst.tmp.npz'
        np.savez_compressed(tmp, day=np.array([d.toordinal() for d in keep], np.int32), early=np.array(sorted(d.toordinal() for d in early if d in have), np.int32),
                            sst=np.stack([np.where(np.isfinite(have[d]), np.round(have[d] * 100), -32768) for d in keep]).astype(np.int16))
        _replace(tmp, f)
    log(f'lr_drivers: sea temperatures {len(keep)} days held, {new} read in {time.time() - t0:.0f} s')
    return {d: have[d] for d in keep}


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
    """The past 8 weeks observed (to the newest day NOAA has) and the next months forecast."""
    today = datetime.now(timezone.utc).date()
    frames = []
    try:
        days = {d: a - _sst_normal(d) for d, a in sst_days(today).items()}
        end = max(days) if days else None
        for w in range(7, -1, -1):
            if end is None or (today - end).days > 10:
                break
            d1 = end - timedelta(days=7 * w)
            wk = [days[d1 - timedelta(days=k)] for k in range(7) if d1 - timedelta(days=k) in days]
            if len(wk) >= 5:
                frames.append({'kind': 'obs', 'from': (d1 - timedelta(days=6)).isoformat(), 'to': d1.isoformat(),
                               'a': enc(np.clip(np.mean(wk, 0), -5, 5), -5, 5)})
    except Exception as e:                                               # noqa: BLE001
        log(f'lr_drivers: sea temperatures: {type(e).__name__}: {e}'[:200])
    if not frames:                                                       # nothing could be read: the weeks already shown stay
        frames = [w for w in ((old or {}).get('frames') or []) if w.get('kind') == 'obs']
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
