"""Which model has the storm right (31 Dec 2026, the user: "make it so you can overlay a model/ models track to see which is the most accurate at the
moment").

  python models.py run  DIR MODEL 2026-12-30T12:00Z [Model Data's folder]    one run's sea-level pressure, the storm followed in it -> DIR/models/MODEL-<run>.json
  python models.py join DIR                                                  every run's track and what each model is worth so far   -> DIR/models.json

Nine forecasts, each run on its own at least at 00 and 12 UTC. Where the storm really was is the average of the first hours of the newest runs, which start
from every ship, buoy, aircraft and satellite report there is (nothing measures the centre of a low at sea itself). A model is never judged against
its own first hours: they are left out of the truth it is held against. What is compared is the same for all: the same runs, the same hours, so that
nobody gains by a forecast that was easier."""
from __future__ import annotations

import concurrent.futures as cf
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
from scipy import ndimage as nd

import track as T
from track import H, LA, LO, at, dist, iso, on_grid, put

NAMES = {'mwuk': 'MWUK', 'ec': 'ECMWF', 'aifs': 'ECMWF AIFS (AI)', 'mo': 'Met Office', 'gfs': 'NOAA GFS', 'aigfs': 'NOAA AIGFS (AI)', 'icon': 'DWD ICON', 'arpege': 'Météo-France ARPEGE',
         'gdps': 'Canadian GDPS'}
OWN = ('ec', 'gfs', 'mo')                                   # their newest runs come from track.py, with the pressure lines
JUDGED = at(T.STORM.get('judged') or T.STORM['from'])         # from when the storm had a centre of its own: before, each model puts a different end of a long wave first
LEAD = 6                                                   # hours: a forecast's first ones are not a forecast yet
MODELDATA = None


class Gone(Exception):
    """The run does not have this hour."""


# ── one hour of a run: hPa on the tracker's grid ──────────────────────────────
def ecmwf(kind):
    def read(run, h):
        from mdata import ecm
        base = lambda host: f'{host}/{run:%Y%m%d}/{run:%H}z/{kind}/0p25/oper/{run:%Y%m%d%H}0000-{h}h-oper-fc'      # noqa: E731
        r = next(r for r in ecm.index(run, base) if r.get('levtype') == 'sfc' and r['param'] == 'msl')
        return T.of_grib(ecm.pieces(run, base, [(r['_offset'], r['_offset'] + r['_length'] - 1, 0)])[0]) / 100
    return read


def message(hosts, name):
    """One field of a NOAA file by its list, from whichever copy has it."""
    from nova.io_aws import get
    bad = None
    for u in hosts:
        try:
            rows = [r.split(':') for r in get(u + '.idx', tries=2, timeout=30).decode().splitlines() if r.strip()]
            i = next(i for i, r in enumerate(rows) if r[3] == name)
            return T.of_grib(get(u, (int(rows[i][1]), int(rows[i + 1][1]) - 1 if i + 1 < len(rows) else None), tries=2, timeout=30))
        except Exception as e:                              # noqa: BLE001
            bad = e
    raise bad


def gfs(run, h):
    return message([f'{b}/gfs.{run:%Y%m%d}/{run:%H}/atmos/gfs.t{run:%H}z.pgrb2.0p25.f{h:03d}' for b in T.GFS], 'PRMSL') / 100


def aigfs(run, h):
    return message([f'https://nomads.ncep.noaa.gov/pub/data/nccf/com/aigfs/v1.1/aigfs.{run:%Y%m%d}/{run:%H}/model/atmos/grib2/aigfs.t{run:%H}z.sfc.f{h:03d}.grib2'], 'PRMSL') / 100


def gdps(run, h):
    from nova.io_aws import get
    return T.of_grib(get(f'https://dd.weather.gc.ca/{run:%Y%m%d}/WXO-DD/model_gdps/15km/{run:%H}/{h:03d}/{run:%Y%m%dT%H}Z_MSC_GDPS_Pressure_MSL_LatLon0.15_PT{h:03d}H.grib2', tries=2, timeout=40)) / 100


_mf = None


def arpege(run, h):
    """The global one of Météo-France's (a quarter of a degree): its files have no list, so theirs is walked once and kept."""
    global _mf
    from mdata import mf
    if _mf is None:
        class World(mf._MF):
            MODEL, RES = 'arpege', '025'
        _mf = World()
    path, off, n = _mf._msg(run, 'SP1', mf.MSLP, h)
    return T.of_grib(mf._range(path, off, off + n - 1)) / 100


def mo(run, h):
    return T.mo(run, h, ('pressure_at_mean_sea_level',))[0]


_near = {}


def icon(run, h):
    """DWD's triangles: each place of our grid takes the four nearest. DWD keeps a day: an older run is taken from Model Data's own maps, from 23 W on."""
    from engine import Gone as NotThere, get, grib
    base, r = 'https://opendata.dwd.de/weather/nwp/v1/m/icon/p', f'{run:%Y-%m-%dT%H}%3A00'
    try:
        if 'icon' not in _near:
            from scipy.spatial import cKDTree
            la, lo = (grib(get(f'{base}/{f}/r/{r}/s/PT000H00M.grib2', tries=2))[0][1] for f in ('CLAT', 'CLON'))
            if np.abs(la).max() > 2:
                la, lo = np.radians(la), np.radians(lo)
            xyz = lambda a, b: np.stack([np.cos(a) * np.cos(b), np.cos(a) * np.sin(b), np.sin(a)], -1)         # noqa: E731
            d, i = cKDTree(xyz(la, lo)).query(xyz(*np.meshgrid(np.radians(LA), np.radians(LO), indexing='ij')), k=4)
            w = 1 / np.maximum(d, 1e-5) ** 2
            _near['icon'] = i, w / w.sum(-1, keepdims=True)
        i, w = _near['icon']
        return ((grib(get(f'{base}/PMSL/r/{r}/s/PT{h:03d}H00M.grib2', tries=3))[-1][1][i] * w).sum(-1) / 100).astype('f4')
    except NotThere:
        _near['edge'] = -21.5                               # (its map begins at 23.5 W: a low is only looked for well inside it)
        return ours('icon_europe')(run, h)


def ours(model):
    """A run of which Model Data has the pressure on its wide map (10 km). Where it has none the nearest value stands: no low is found there."""
    def read(run, h):
        from mdata.common import GRIDS, read_frame
        f = MODELDATA / 'frames_eu' / model / f'{run:%Y%m%dT%H%MZ}' / 'mslp' / f'{h}.bin'
        if not f.exists():
            raise Gone(f.name)
        a, _ = read_frame(f)
        if model not in _near:
            from pyproj import Transformer
            g = GRIDS['eu']
            x, y = Transformer.from_crs('EPSG:4326', f'+proj=laea +lat_0={g["lat0"]} +lon_0={g["lon0"]} +x_0=0 +y_0=0 +ellps=WGS84 +units=m +no_defs', always_xy=True) \
                .transform(*np.meshgrid(LO, LA))
            gone = ~np.isfinite(a)
            _near[model] = (g['y_top'] - y) / g['dx'], (x - g['x0']) / g['dx'], nd.distance_transform_edt(gone, return_distances=False, return_indices=True) if gone.any() else None
        r, c, fill = _near[model]
        if fill is not None:
            a = a[fill[0], fill[1]]
        return nd.map_coordinates(np.nan_to_num(a, nan=1013.), [r, c], order=1, mode='nearest').astype('f4')
    return read


#: how a run is read, hours between two of its steps, how many files at once
MODELS = {'mwuk': (ours('mix_eu'), 3, 3), 'ec': (ecmwf('ifs'), 3, 6), 'aifs': (ecmwf('aifs-single'), 6, 6), 'mo': (mo, 3, 4), 'gfs': (gfs, 3, 8), 'aigfs': (aigfs, 6, 2),
          'icon': (icon, 3, 4), 'arpege': (arpege, 3, 6), 'gdps': (gdps, 3, 4)}


def run_job(folder, model, run):
    read, step, many = MODELS[model]
    last = int(min((T.T_END - run) / H, 102))
    hours = [h for h in range(0, last + 1, step) if run + h * H >= T.T_FROM - 6 * H]
    P = {}

    def one(h):
        try:
            return read(run, h)
        except (Gone, KeyError, FileNotFoundError, StopIteration):
            return None
    one(hours[0])                                           # what is asked for once a run (a grid, a list) is there for the others
    with cf.ThreadPoolExecutor(many) as ex:
        for h, p in zip(hours, ex.map(lambda h: T.attempt(lambda r, k: one(k), run, h), hours)):
            if p is not None:
                P[h] = p
    if len(P) < max(3, .6 * len(hours)):
        raise SystemExit(f'only {len(P)} of {len(hours)} hours')
    have = sorted(P)
    times = [run + h * H for h in have]
    with cf.ThreadPoolExecutor(2) as ex:
        found = [f[f[:, 1] > _near.get('edge', -99)] for f in ex.map(lambda h: T.lows(P[h]), have)]
    where = T.known([(r, p) for rs in T.here(folder).values() for r, p, _ in rs])
    tr = T.the_storm(times, found, where)
    keep = {t: x for t, x in tr.items() if t in where and dist(x[0], x[1], *where[t]) < 700}
    pts = [dict(t=iso(t), lat=round(x[0], 2), lon=round(x[1], 2), hpa=round(x[2], 1)) for t, x in keep.items()] if len(keep) > .6 * len(tr) else []
    d = folder / 'models'
    d.mkdir(parents=True, exist_ok=True)
    put(d / f'{model}-{run:%Y%m%dT%HZ}.json', json.dumps(dict(model=model, run=iso(run), storm=T.STORM['id'], points=pts)))
    print(f'{NAMES[model]} {run:%d %HZ}: {len(have)} hours, the low in {len(pts)} of them')


# ── what each is worth ────────────────────────────────────────────────────────
def place(points, t):
    """A run's low at an hour on a smooth way through its steps: a six-hourly model is not made to cut the corners."""
    ts = np.array([(at(p['t']) - t) / H for p in points])
    if not len(ts) or ts[0] > 0 or ts[-1] < 0:
        return None
    k = int(np.searchsorted(ts, 0, 'right')) - 1
    if ts[k] == 0:
        return points[k]['lat'], points[k]['lon']
    if ts[k + 1] - ts[k] > 6.5:
        return None
    i0 = max(0, min(k - 1, len(ts) - 4))
    n = slice(i0, i0 + 4)
    x = ts[n]
    w = np.array([np.prod([-x[b] / (x[a] - x[b]) for b in range(len(x)) if b != a]) for a in range(len(x))])
    return tuple(float(sum(w * np.array([p[q] for p in points[n]]))) for q in ('lat', 'lon'))


def truth(runs, t, but=None):
    """Where the storm was at an hour: the average of the newest runs that had begun by then, without the model that is judged."""
    got = []
    for m, rs in runs.items():
        if m == but:
            continue
        for run, pts in reversed(rs):
            if run <= t and (s := place(pts, t)) and t - run <= 13 * H:
                got.append(s)
                break
    if len(got) < 2:
        return None
    keep = T.rank([(a, b, 250) for a, b in got])
    return tuple(float(np.mean([got[k][j] for k in keep])) for j in (0, 1)) if len(keep) >= 2 else None


def score(runs, now, min_share=.4):
    """{model: [km, how many]} over what all of them have forecast, and the runs and hours that were. Every third hour gone by, each run of 00 and 12 UTC."""
    hours = [JUDGED + 3 * k * H for k in range(int((min(now, T.T_END) - JUDGED) / (3 * H)) + 1)]
    err = {}
    for m, rs in runs.items():
        true = {t: truth(runs, t, m) for t in hours}
        for run, pts in rs:
            if run.hour % 12:
                continue
            for t in hours:
                if t - run >= LEAD * H and true[t] and (s := place(pts, t)):
                    err.setdefault((run, t), {})[m] = float(dist(*s, *true[t]))
    most = max((sum(m in e for e in err.values()) for m in runs), default=0)
    fair = [m for m in runs if sum(m in e for e in err.values()) >= max(3, min_share * most)]
    same = {k: e for k, e in err.items() if all(m in e for m in fair)}
    if len(same) < 3 or len(fair) < 2:
        return None
    rows = {m: float(np.mean([e[m] for e in same.values()])) for m in fair}
    return dict(rows=[dict(id=m, km=round(rows[m], 1)) for m in sorted(rows, key=rows.get)], n=len(same), runs=sorted({iso(r) for r, _ in same}),
                start=iso(min(t for _, t in same)), end=iso(max(t for _, t in same)))


def every_run(folder):
    runs = {}
    for sub in ('models', 'runs'):                          # (track.py's own come last: they are hourly for GFS)
        for f in sorted((folder / sub).glob('*.json')):
            j = json.loads(f.read_text())
            if j['storm'] == T.STORM['id'] and j['model'] in NAMES and len(j['points']) >= 3:
                runs.setdefault(j['model'], {})[at(j['run'])] = [{k: p[k] for k in ('t', 'lat', 'lon', 'hpa')} for p in j['points']]
    return {m: sorted(runs[m].items()) for m in NAMES if m in runs}


def join_job(folder):
    runs, now = every_run(folder), datetime.now(timezone.utc)
    where = T.known([(r, p) for rs in T.here(folder).values() for r, p, _ in rs])
    for m, rs in runs.items():                              # one that has taken another low for the storm is no forecast of it
        runs[m] = [(r, p) for r, p in rs if np.median([dist(q['lat'], q['lon'], *where[at(q['t'])]) for q in p if at(q['t']) in where] or [9e3]) < 600]
    runs = {m: rs for m, rs in runs.items() if rs}
    s = score(runs, now)
    out = [dict(id=m, name=NAMES[m], runs=[dict(run=iso(r), points=[[p['t'], p['lat'], p['lon'], p['hpa']] for p in pts])
                                           for r, pts in rs if not r.hour % 12 or r == rs[-1][0]]) for m, rs in runs.items()]
    put(folder / 'models.json', json.dumps(dict(storm=T.STORM['id'], updated=iso(now), models=out, score=s), separators=(',', ':')))
    print(f'{len(out)} models, ' + (', '.join(f'{r["id"]} {r["km"]:.0f} km' for r in s['rows']) + f' in {s["n"]} forecasts' if s else 'too soon to judge them'))


if __name__ == '__main__':
    job, folder = sys.argv[1], Path(sys.argv[2])
    if job == 'run':
        MODELDATA = Path(sys.argv[5]) if len(sys.argv) > 5 else None
        run_job(folder, sys.argv[3], at(sys.argv[4]))
    else:
        join_job(folder)
