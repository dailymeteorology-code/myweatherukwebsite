"""Long range (15 Nov 2026, at the user's request): the stratospheric polar vortex and the MJO.

    python -m mdata.longrange        -> D:/MyWeatherUK-data/modeldata/longrange.json

The polar vortex: its strength is the zonal-mean westerly wind at 60°N, 10 hPa (below nought, the
vortex has broken down: a major sudden stratospheric warming). Every value is worked out here from
the models' own global fields, the mean of the wind all the way round the 60°N circle:
    analysis   GFS's 00Z analyses, the past 90 days (one 10 hPa field a day; kept, so a day is fetched once)
    gfs        the newest GFS run, every 12 hours to 16 days
    gefs       the newest complete GEFS 00Z run's 30 members, daily to 35 days, with their mean and
               the share of members below nought (NOAA's 00Z GEFS runs to 35 days; its later days
               upload slowly, so the newest run whose 30th member has reached day 35)
    outlook    since 26 Dec 2026: the GEFS members with GEFS's own drift taken out, and week by week the wind
               against normal, the chance that the vortex breaks down and the record of past forecasts
               (mdata/lr_vortex.py)
    ecmwf      since 1 Jan 2027, and what the page shows when it is there: ECMWF's 100 forecasts, daily to 46 days, week by week
               in the same shape (mdata/lr_ecvortex.py)
    normal     the 1991-2020 average for each day of the year (NASA's MERRA-2; mdata/lr_vortex.json)
The MJO: the Bureau of Meteorology's real-time RMM index (RMM1, RMM2, its phase and amplitude), the
past 90 days, and the MJO forecast from the same GEFS run as the vortex's: no centre publishes its own as
open numbers, so it is worked out here (mdata/mjo.py: our own RMM patterns, checked against the Bureau's
index). Since 26 Dec 2026 GEFS's drift is taken out as its past forecasts have shown it, and each of the
five weeks has the chances that the MJO is weak or over each part of the tropics (mdata/lr_mjo.py).

The 1.10 update (10 Dec 2026) adds, each kept until its source has something new:
    seasonal   MWUK Long Range, now calibrated on 15 years of real NMME forecasts (mdata/seasonal.py, lr_hindcast.py). Since
               26 Dec 2026 the next 30 days and the month ahead are made from their own days (mdata/lr_month.py), and the
               three months from the first of them and from how far the climate has warmed (mdata/lr_season.py)
    weekly     the five weeks ahead: temperature, rain, pressure, 500 hPa. Since 25 Dec 2026 GEFS and ECMWF's ensemble,
               corrected by their own past errors, with chances and the record of past forecasts (mdata/lr_weeks.py); since
               26 Dec 2026 the temperature is the mean of the month's own days, with ECMWF's extended range in weeks 3 to 5
    indices    the NAO and AO for the same five weeks, day by day and week by week, with chances and the record of past
               forecasts; since 26 Dec 2026 from the ensemble means the weekly maps have read (mdata/lr_gefs.py)
    drivers    the ENSO plume (every NMME member's Nino 3.4) and the sea temperatures round the UK (mdata/lr_drivers.py)
"""
from __future__ import annotations

import concurrent.futures as cf
import json
import logging
import re
import sys
import time
import traceback
import warnings
from datetime import datetime, timedelta, timezone

import numpy as np

from .common import DATA, write_json
from nova.io_aws import decode_grib, get

OUT = DATA / 'longrange.json'
GFS_BUCKET = 'https://noaa-gfs-bdp-pds.s3.amazonaws.com'
GEFS_BUCKET = 'https://noaa-gefs-pds.s3.amazonaws.com'
BOM_RMM = 'https://www.bom.gov.au/clim_data/IDCKGEM000/rmm.74toRealtime.txt'
DAYS_BACK = 90


def _u60(url, idx_url):
    """The zonal mean of the 10 hPa westerly wind at 60°N (m/s) in one global GRIB file."""
    lines = get(idx_url, tries=3, timeout=60).decode().splitlines()
    for i, ln in enumerate(lines):
        if ':UGRD:10 mb:' in ln:
            start = int(ln.split(':')[1])
            end = int(lines[i + 1].split(':')[1]) - 1 if i + 1 < len(lines) else None
            break
    else:
        raise KeyError(f'no 10 hPa wind in {url}')
    a, meta = decode_grib(get(url, (start, end) if end else (start, start + 4_000_000), tries=3, timeout=120))
    lat1, lat2, nj = meta['latitudeOfFirstGridPointInDegrees'], meta['latitudeOfLastGridPointInDegrees'], meta['Nj']
    lats = np.linspace(lat1, lat2, nj)
    j = int(np.argmin(np.abs(lats - 60.0)))
    if abs(lats[j] - 60.0) > 0.01:
        raise ValueError(f'no 60N row in {url}')
    return round(float(np.nanmean(a[j])), 2)


def analysis(old):
    """GFS's 00Z analyses, a day each, for the past DAYS_BACK days (what is kept is not fetched again)."""
    have = {d: u for d, u in (old or [])}
    today = datetime.now(timezone.utc).date()
    want = [today - timedelta(days=k) for k in range(DAYS_BACK, -1, -1)]

    def one(day):
        key = day.isoformat()
        if key in have:
            return key, have[key]
        base = f'{GFS_BUCKET}/gfs.{day:%Y%m%d}/00/atmos/gfs.t00z.pgrb2.0p25.f000'
        try:
            return key, _u60(base, base + '.idx')
        except Exception:                                   # noqa: BLE001  (not there yet, or gone)
            return key, None
    with cf.ThreadPoolExecutor(8) as ex:
        got = dict(ex.map(one, want))
    return [[d, u] for d, u in sorted(got.items()) if u is not None]


def gfs():
    """The newest GFS run with its day 16, every 12 hours."""
    now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    for k in range(0, 8):
        run = now - timedelta(hours=now.hour % 6 + 6 * k)
        base = f'{GFS_BUCKET}/gfs.{run:%Y%m%d}/{run:%H}/atmos/gfs.t{run:%H}z.pgrb2.0p25.f'
        try:
            get(base + '384.idx', tries=1, timeout=20)
        except Exception:                                   # noqa: BLE001  (not finished)
            continue
        steps = list(range(0, 385, 12))

        def one(h):
            try:
                return h, _u60(f'{base}{h:03d}', f'{base}{h:03d}.idx')
            except Exception:                               # noqa: BLE001
                return h, None
        with cf.ThreadPoolExecutor(8) as ex:
            got = dict(ex.map(one, steps))
        pts = [[(run + timedelta(hours=h)).strftime('%Y-%m-%dT%H:%MZ'), u] for h, u in sorted(got.items()) if u is not None]
        return {'run': run.strftime('%Y-%m-%dT%H:%MZ'), 'points': pts}
    return None


def gefs(old):
    """The newest 00Z GEFS run whose 30th member has reached day 35: every member's wind, daily."""
    today = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    for k in range(0, 4):
        run = today - timedelta(days=k)
        base = f'{GEFS_BUCKET}/gefs.{run:%Y%m%d}/00/atmos/pgrb2ap5/'
        try:
            get(base + 'gep30.t00z.pgrb2a.0p50.f840.idx', tries=1, timeout=20)
        except Exception:                                   # noqa: BLE001  (its last days not up yet)
            continue
        iso = run.strftime('%Y-%m-%dT%H:%MZ')
        if old and old.get('run') == iso and len(old.get('members', [])) == 30:
            return old
        days = list(range(1, 36))
        tasks = [(m, d) for m in range(1, 31) for d in days]

        def one(t):
            m, d = t
            url = f'{base}gep{m:02d}.t00z.pgrb2a.0p50.f{24 * d:03d}'
            for attempt in range(3):
                try:
                    return t, _u60(url, url + '.idx')
                except Exception:                           # noqa: BLE001
                    time.sleep(1 + attempt)
            return t, None
        with cf.ThreadPoolExecutor(16) as ex:
            got = dict(ex.map(one, tasks))
        members = [[got.get((m, d)) for d in days] for m in range(1, 31)]
        cols = [[x for x in col if x is not None] for col in zip(*members)]
        return {'run': iso, 'days': [(run + timedelta(days=d)).date().isoformat() for d in days], 'members': members,
                'mean': [round(float(np.mean(c)), 2) if c else None for c in cols],
                'below0': [round(sum(x < 0 for x in c) / len(c), 3) if c else None for c in cols]}
    return old


def mjo():
    """The Bureau of Meteorology's real-time RMM index, the past DAYS_BACK days."""
    txt = get(BOM_RMM, tries=3, timeout=60).decode('utf-8', 'replace')
    rows = []
    for ln in txt.splitlines():
        p = ln.split()
        if len(p) < 7 or not re.fullmatch(r'\d{4}', p[0]):
            continue
        try:
            y, mo, d = int(p[0]), int(p[1]), int(p[2])
            r1, r2, ph, amp = float(p[3]), float(p[4]), int(float(p[5])), float(p[6])
        except ValueError:
            continue
        if abs(r1) > 100 or abs(r2) > 100 or amp > 100:     # missing: 1.E36 or 999
            continue
        rows.append([f'{y:04d}-{mo:02d}-{d:02d}', round(r1, 3), round(r2, 3), ph, round(amp, 3)])
    return {'source': 'Bureau of Meteorology real-time RMM index (Wheeler and Hendon)', 'days': rows[-DAYS_BACK:]}


def main():
    logging.disable(logging.WARNING)
    warnings.filterwarnings('ignore')
    t0 = time.time()
    try:
        old = json.loads(OUT.read_text())
    except Exception:                                       # noqa: BLE001
        old = {}
    ov = old.get('vortex', {})
    out = {'updated': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'vortex': {}, 'mjo': old.get('mjo'),
           'seasonal': old.get('seasonal'), 'weekly': old.get('weekly'), 'indices': old.get('indices'), 'drivers': old.get('drivers')}
    v = out['vortex']

    def outlook():
        from .lr_vortex import run as vortex_run
        return vortex_run(v.get('gefs'))

    def ecmwf():
        from .lr_ecvortex import newest, outlook as shown
        r = newest()
        return shown(r) if r else None

    def normals():
        from .lr_vortex import normals as vortex_normals
        return vortex_normals()

    for name, fn in (('normal', normals), ('analysis', lambda: analysis(ov.get('analysis'))),
                     ('gfs', lambda: gfs() or ov.get('gfs')), ('gefs', lambda: gefs(ov.get('gefs'))), ('outlook', outlook), ('ecmwf', ecmwf)):
        try:
            v[name] = fn()
        except Exception as e:                              # noqa: BLE001  (one source down: keep what we had)
            v[name] = ov.get(name)
            print(f'longrange {name}: {type(e).__name__}: {e}'[:300], file=sys.stderr)
    try:
        out['mjo'] = mjo()
    except Exception as e:                                  # noqa: BLE001
        print(f'longrange mjo: {type(e).__name__}: {e}'[:300], file=sys.stderr)
    # the five weeks ahead: a minute or two when there is a new run, and once a day the half minute it takes to read ECMWF's
    # extended-range charts, so they do not wait for the slower parts
    try:
        from .lr_weeks import run as weeks_run
        out['weekly'] = weeks_run(old.get('weekly'))
    except Exception as e:                                  # noqa: BLE001  (keep the last good ones)
        print(f'longrange weekly: {type(e).__name__}: {e}'[:300], file=sys.stderr)

    # the NAO and AO from the same runs (mdata/lr_gefs.py): a few seconds
    try:
        from .lr_gefs import run as index_run
        out['indices'] = index_run(old.get('indices'), out['weekly'])
    except Exception as e:                                  # noqa: BLE001
        print(f'longrange indices: {type(e).__name__}: {e}'[:300], file=sys.stderr)

    # the next 30 days and the month ahead (mdata/lr_month.py), from the days the weekly maps have just read, and then the
    # three months from that month (mdata/lr_season.py): a second or two. Here over the seasonal outlook we have, and once
    # more below over the new one
    def with_month(sea):
        if not sea:
            return sea
        if out['weekly']:
            from .lr_month import keep_last, run as month_run
            try:
                sea = month_run(sea, out['weekly'])
            except Exception as e:                          # noqa: BLE001  (keep the last good one, while it is fresh)
                print(f'longrange month: {type(e).__name__}: {e}'[:300], file=sys.stderr)
                sea = keep_last(sea, old.get('seasonal'))
        try:
            from .lr_season import run as season_run
            return season_run(sea)
        except Exception as e:                              # noqa: BLE001  (leave the seasonal models' own)
            print(f'longrange season: {type(e).__name__}: {e}'[:300], file=sys.stderr)
            return sea
    out['seasonal'] = with_month(out['seasonal'])
    made_of = lambda o: [(o.get('weekly') or {}).get('run'), ((o.get('seasonal') or {}).get('days') or {}).get('run'),  # noqa: E731
                         ((o.get('seasonal') or {}).get('three') or {}).get('fit'),
                         *((o.get('indices') or {}).get(k) for k in ('run', 'run_late', 'ecmwf', 'fit')),
                         *(((o.get('vortex') or {}).get('outlook') or {}).get(k) for k in ('run', 'fit')), ((o.get('vortex') or {}).get('ecmwf') or {}).get('run')]
    if made_of(out) != made_of(old):
        out['seconds'] = round(time.time() - t0, 1)
        write_json(OUT, out)
    # the MJO forecast from the vortex's GEFS run (mdata/lr_mjo.py: a new run's 31 members take a minute or two to
    # read, once, so everything else is written first)
    old_fc = (old.get('mjo') or {}).get('gefs')
    out['mjo'] = dict(out.get('mjo') or {})
    out['mjo']['gefs'] = old_fc
    run = (v.get('gefs') or {}).get('run')
    if run and ((old_fc or {}).get('run') != run or not old_fc.get('weeks')):
        out['seconds'] = round(time.time() - t0, 1)
        write_json(OUT, out)
    if run:
        try:
            from .lr_mjo import forecast as mjo_forecast
            out['mjo']['gefs'] = mjo_forecast(datetime.fromisoformat(run[:10]).date(), old_fc)
        except Exception as e:                              # noqa: BLE001  (keep the last good forecast)
            print(f'longrange mjo forecast: {type(e).__name__}: {e}'[:300], file=sys.stderr)
    # MWUK Long Range (mdata/seasonal.py, 30 Nov 2026): the three months ahead, and the month as the seasonal models
    # see it; its heavy reads (the climate, a month's NMME) are kept, so after the first time it is the past week's
    # CFSv2 runs only
    try:
        from .seasonal import run as seasonal_run
        out['seasonal'] = with_month(seasonal_run())
    except Exception as e:                                  # noqa: BLE001  (keep the last good one)
        print(f'longrange seasonal: {type(e).__name__}: {e}'[:300], file=sys.stderr)
    # the drivers (a month's NMME run is read once; the observed sea temperatures once a day)
    try:
        from .lr_drivers import run as drivers_run
        out['drivers'] = drivers_run(old.get('drivers'))
    except Exception as e:                                  # noqa: BLE001
        print(f'longrange drivers: {type(e).__name__}: {e}'[:300], file=sys.stderr)
    out['seconds'] = round(time.time() - t0, 1)
    write_json(OUT, out)
    g = v.get('gefs') or {}
    fc = out['mjo'].get('gefs') or {}
    print(f"longrange: analysis {len(v.get('analysis') or [])} days, gfs {len((v.get('gfs') or {}).get('points', []))} points, "
          f"gefs {g.get('run')} {len(g.get('members', []))} members, normal {len(v.get('normal') or [])} days, "
          f"mjo {len(out['mjo'].get('days', []))} days, mjo forecast {fc.get('run')} {len(fc.get('members', []))} members, "
          f"weekly {(out.get('weekly') or {}).get('run')}, indices {(out.get('indices') or {}).get('run')}, "
          f"enso {((out.get('drivers') or {}).get('enso') or {}).get('init')}, {out['seconds']} s")


if __name__ == '__main__':
    try:
        main()
    except Exception:
        traceback.print_exc()
        sys.exit(1)
