"""Snow Watch's detailed maps (30 Dec 2026, at the user's request: "a detailed map for wind gust strengths and how much snow will fall ... very detailed and you are
able to zoom in and out", and "the 1cm or more map is inaccurate").

What was wrong with the old map of the chance of 1 cm: it was made of the global ensembles alone, on squares of 28 by 17 km. The Cotswolds, the Chilterns or the
Beacons are not in such a square, and the models that see them (the Met Office's 2 km ensemble, the UKV, ICON-EU) had no say.

    fine.py part <folder> <run>     three forecasts of the Met Office's UK ensemble (MOGREPS-UK, 2.2 km, a new run every hour): the new snow that lies at its
                                    deepest, the highest gust, and the hours between which it snows
    fine.py join <folder>           all of them together, on squares of 500 m: fine-<stamp>.bin and fine.json

Three groups of forecasts count (WEIGHT): MOGREPS-UK (the twelve newest runs, 36 forecasts), the site's own detailed models (the UKV's and ICON-EU's two newest runs
that reach the end of the storm, AROME where it does) and the global ensembles of engine.py. Those are first fitted to the height of the land on the 2 km
squares: the higher ground is colder, so more of what falls there is snow and more of it lies (`fitted`), and their gusts get the pattern that hills, valleys and coasts
have in MOGREPS-UK. On the last step to 500 m every square takes the value that land of its own height has round it (`by_height`).

The best estimate of the snow is the probability-matched mean (Ebert 2001): the average of all the forecasts says where the most is, all their amounts together how much.
A plain average would smear every heavy patch into a wide thin one that no forecast has. It is held to what the forecasts with snow there have in the middle,
and never more than "could reach". Of the gusts it is the middle forecast.
"Could reach" is what one forecast in ten goes beyond. All amounts of snow are the snow lying on the ground."""
import io
import json
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
from scipy import ndimage as nd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import engine as E                                                 # noqa: E402

F = 1                                                              # raised when a part or the maps are made another way
RUNS = 12                                                          # how many of the UK ensemble's hourly runs count
WEIGHT = dict(mogreps_uk=.5, detailed=.15, coarse=.35)
BASE = 'https://met-office-uk-ensemble-model-data.s3.eu-west-2.amazonaws.com/uk-ensemble/'
T0, T1, H = E.T0, E.T1, E.H
STORM = E.at(E.EVENT['storm'][0]) + 15 * H if 'storm' in E.EVENT else T1                          # a detailed run counts when it goes on until the storm is through the south
# the UK grid's rows and columns that these maps take, and the ground on squares of 500 m
J0, I0 = 106, 296
G = np.load(E.HERE / 'ground.npz')
HEIGHT = G['height'].astype('f4') * 4
LAND = G['height'] != 255
HEIGHT[~LAND] = 0
FY, FX = LAND.shape
NY, NX = FY // 4, FX // 4
_four = lambda a: a.reshape(NY, 4, NX, 4)                           # noqa: E731
_n = _four(LAND).sum((1, 3))
COVER = _n > 0                                                     # 2 km squares with land in them
TALL = np.where(COVER, (_four(HEIGHT * LAND).sum((1, 3))) / np.maximum(_n, 1), 0).astype('f4')
CELL = np.flatnonzero(COVER)


def _lonlat():
    from pyproj import Transformer
    x, y = np.meshgrid(-1158000 + 2000 * (I0 + np.arange(NX)), 902000 - 2000 * (J0 + np.arange(NY)))
    return Transformer.from_crs('+proj=laea +lat_0=54.9 +lon_0=-2.5 +ellps=WGS84 +units=m', 'EPSG:4326', always_xy=True).transform(x, y)


# ── three forecasts of the UK ensemble ───────────────────────────────────────
def part(folder, run):
    import h5py
    t0 = time.time()
    base = f'{BASE}{run:%Y/%m/%d}/T{run:%H}00Z/'
    lie, blow, fall = 'snow_depth_water_equivalent', 'wind_gust_at_10m_max-PT01H', 'snowfall_accumulation-PT01H'
    warm = 'temperature_at_screen_level'
    hours = [T0 + k * H for k in range(int((T1 - T0) / H) + 1)]
    three = [t for t in hours if t >= run][::3]
    jobs = [(t, f) for f in (lie, warm) for t in three] + [(t, f) for f in (blow, fall) for t in hours[1:] if t > run]
    size = [0]

    def fetch(j):
        t, f = j
        s = int((t - run) / H)
        raw = E.get(f'{base}{t:%Y%m%dT%H%M}Z-PT{s:04d}H00M-{f}.nc')
        size[0] += len(raw)
        return raw

    def read(raw):
        with h5py.File(io.BytesIO(raw), 'r') as h:
            d = next(v for v in h.values() if getattr(v, 'ndim', 0) == 3)
            y = h['projection_y_coordinate'][:]
            up = y[1] > y[0]                                       # its rows begin in the south
            a = d[:, len(y) - J0 - NY:len(y) - J0, I0:I0 + NX][:, ::-1] if up else d[:, J0:J0 + NY, I0:I0 + NX]
            a = a.astype('f4')
            fill = d.attrs.get('_FillValue')
        if fill is not None:
            a[a == np.float32(np.ravel(fill)[0])] = np.nan
        return a

    water, t2, gust, first, last = {}, {}, None, None, None
    with ThreadPoolExecutor(12) as ex:
        for (t, f), raw in zip(jobs, ex.map(fetch, jobs)):
            a = read(raw)
            if f == lie:
                water[t] = np.maximum(np.nan_to_num(a), 0) * 1000
            elif f == warm:
                t2[t] = a - 273.15
            elif f == blow:
                gust = a if gust is None else np.fmax(gust, a)
            else:
                k = hours.index(t)
                if first is None:
                    first, last = np.full(a.shape, 255, 'u1'), np.full(a.shape, 255, 'u1')
                on = a * 1000 >= .1                                # a tenth of a mm of melted snow in the hour
                first[on & (first == 255)] = k - 1
                last[on] = k
    # more water in it is new snow, as dense as ECMWF has new snow; when some has gone, as much of the depth has (engine.py lying)
    D = np.zeros_like(water[three[0]])
    low, new = np.zeros_like(D), np.zeros_like(D)
    for a, b in zip(three, three[1:]):
        was, now = water[a], water[b]
        D = np.where(now >= was, D + (now - was) * np.interp((t2[a] + t2[b]) / 2, *E.DENSE), D * now / np.maximum(was, 1e-6))
        low = np.minimum(low, D)
        new = np.maximum(new, D - low)
    d = Path(folder) / 'uk'
    d.mkdir(parents=True, exist_ok=True)
    out = dict(snow=np.clip(np.rint(new * 100), 0, 32000).astype('i2'), gust=np.clip(np.rint(gust * E.MPH * 10), 0, 32000).astype('i2'), first=first, last=last)

    def write(f):
        with open(f, 'wb') as fh:
            np.savez_compressed(fh, v=F, event=E.EVENT['id'], **out)

    E.replace(d / f'{run:%Y%m%dT%H%MZ}.npz', write)
    for f in sorted(d.glob('*.npz'))[:-RUNS - 2]:
        f.unlink(missing_ok=True)
    print(f'MOGREPS-UK {run:%Y-%m-%dT%HZ}: {len(new)} forecasts, {size[0] / 1e6:.0f} MB, {time.time() - t0:.0f} s', flush=True)


# ── the forecasts on the 2 km squares ────────────────────────────────────────
def mogreps_uk(folder):
    """The newest runs: snow (cm), gusts (mph) and the hours of the snow, each [forecast, land square], and which runs."""
    S, W, A, B, runs = [], [], [], [], []
    for f in sorted((Path(folder) / 'uk').glob('*.npz'))[::-1]:
        try:
            with np.load(f) as z:
                if int(z['v']) != F or str(z['event']) != E.EVENT['id']:
                    continue
                got = [z[k].reshape(len(z[k]), -1)[:, CELL] for k in ('snow', 'gust', 'first', 'last')]
        except (OSError, ValueError, KeyError):
            continue
        for q, a, k in zip((S, W, A, B), got, (.01, .1, None, None)):
            q.append(a * np.float32(k) if k else a)
        runs.append(f'{f.stem[:4]}-{f.stem[4:6]}-{f.stem[6:8]}T{f.stem[9:11]}:00Z')
        if len(runs) == RUNS:
            break
    return (*(np.concatenate(q) for q in (S, W, A, B)), runs) if runs else None


def detailed():
    """The newest two runs of the UKV and ICON-EU, and AROME's newest, from the maps the site already has: [(name, run, snow, gust)]."""
    root = os.environ.get('MODELDATA_DIR')
    if not root:
        return []
    sys.path.insert(0, str(E.HERE.parents[1] / 'tools' / 'modeldata'))
    from mdata.common import read_frame
    from mdata.models import MODELS
    import glob
    out = []
    for m, name, most in (('ukv', 'Met Office UKV', 2), ('icon', 'DWD ICON-EU', 2), ('arome', 'Météo-France AROME', 1)):
        n = 0
        for d in sorted(glob.glob(f'{root}/frames/{m}/*'))[::-1]:
            if n == most:
                break
            run = datetime.strptime(Path(d).name, '%Y%m%dT%H%MZ').replace(tzinfo=timezone.utc)
            got = {}
            for v in ('snow_depth', 'gust10'):
                if v == 'snow_depth' and MODELS[m].made.get(v) and not _made_now(d, v, MODELS[m].made[v]):
                    continue
                steps = {run + int(p.stem) * H: p for p in Path(d, v).glob('*.bin')}
                steps = {t: p for t, p in steps.items() if T0 <= t <= T1}
                if steps and max(steps) >= STORM and min(steps) <= T0 + 3 * H and len(steps) >= 15:
                    got[v] = [steps[t] for t in sorted(steps)]
            if len(got) < 2:
                continue
            cut = lambda p: read_frame(p)[0][J0:J0 + NY, I0:I0 + NX].ravel()[CELL]                                  # noqa: E731
            low = new = None
            for p in got['snow_depth']:
                a = np.nan_to_num(cut(p))
                low = a if low is None else np.minimum(low, a)
                new = a - low if new is None else np.maximum(new, a - low)
            gust = np.zeros(len(CELL), 'f4')
            for p in got['gust10']:
                gust = np.fmax(gust, cut(p))
            out.append((name, f'{run:%Y-%m-%dT%H:%MZ}', new, gust))
            n += 1
    return out


def _made_now(d, v, want):
    """Was this layer made as it is made now? (a change of how the snow is worked out leaves older frames behind for a while)"""
    try:
        return int(json.loads(Path(d, v, 'status.json').read_text(encoding='utf-8')).get('made') or 0) >= want
    except (OSError, ValueError):
        return False


SNOWY = lambda T: 1 / (1 + np.exp((T - 1.3) / .6))                  # noqa: E731  (the share of what falls that is snow, by the temperature at 2 m)


def fitted(ens, z, LA, LO):
    """A global ensemble's new snow on the land squares, for their own height: (cm [forecast, square]). Its squares have the average height of 28 km of land; a
    square of ours that lies higher or lower is colder or warmer by 6.5 C a km. Worked out twice with the same simple rule (what of it is snow, how much of that
    lies, how much thaws), for the height the model has and for the real one, and the difference is put on the model's own depth."""
    rate, thaw, off = E.LIES.get(ens, E.LIES['ifs'])
    own = E.lying(ens, z)
    if not np.isfinite(own).any():
        return None
    y, x = (E.LB[0] - LA) / .25, (LO - E.NB[0]) / .25
    at = lambda a: nd.map_coordinates(a, [y, x], order=1, mode='nearest')                                           # noqa: E731
    dT = -.0065 * (TALL.ravel()[CELL] - smooth_height())
    out = np.zeros((len(own), len(CELL)), 'f4')
    fall, fell = np.maximum(np.diff(z['flakes'], axis=1), 0), np.maximum(np.diff(z['fell'], axis=1), 0)
    for m in range(len(own)):
        if not np.isfinite(own[m]).all():
            out[m] = np.nan
            continue
        a = b = np.zeros(len(CELL), 'f4')
        low, new = 0, 0
        for k in range(1, own.shape[1]):
            T = at((z['t2'][m, k] + z['t2'][m, k - 1]) / 2)
            f, p = at(fall[m, k - 1]), np.maximum(at(fell[m, k - 1]), 0)
            p = np.maximum(p, f)
            g = np.clip(f + p * (SNOWY(T + dT) - SNOWY(T)), 0, p)
            a = np.maximum(a + f * np.interp(T, E.KNOTS, rate) - thaw * np.maximum(T - off, 0), 0)
            b = np.maximum(b + g * np.interp(T + dT, E.KNOTS, rate) - thaw * np.maximum(T + dT - off, 0), 0)
            D = np.maximum(at(own[m, k]) - at(own[m, 0]) + b - a, 0)
            low = np.minimum(low, D)
            new = np.maximum(new, D - low)
        out[m] = new
    return out


_smooth = None


def smooth_height():
    """The land's height as a global model's squares have it."""
    global _smooth
    if _smooth is None:
        w = nd.gaussian_filter(COVER.astype('f4'), 6)
        _smooth = (nd.gaussian_filter(TALL * COVER, 6) / np.maximum(w, 1e-3)).ravel()[CELL]
    return _smooth


def grid(a):
    """Values of the land squares on the 2 km map (0 over the sea)."""
    out = np.zeros(NY * NX, 'f4')
    out[CELL] = a
    return out.reshape(NY, NX)


def coarse(folder, exposure):
    """The global ensembles: [(ens, snow or None, gust or None)]"""
    LO, LA = (q.ravel()[CELL] for q in _lonlat())
    y, x = (E.LB[0] - LA) / .25, (LO - E.NB[0]) / .25
    out = []
    for ens in E.ENSEMBLES:
        d = Path(folder) / 'parts'
        try:
            meta = json.loads((d / f'{ens}.json').read_text(encoding='utf-8'))
            if meta['v'] != E.V or meta['event'] != E.EVENT['id']:
                continue
            with np.load(d / f'{ens}.npz') as q:
                z = {k: q[k] if k in ('track', 'gust') else q[k][:, :, E.SHORE[0], E.SHORE[1]] for k in q.files}
        except (OSError, ValueError, KeyError):
            continue
        z['t2'][:, 0] = np.where(np.isfinite(z['t2'][:, 0]), z['t2'][:, 0], z['t2'][:, 1])
        S, g = fitted(ens, z, LA, LO), z['gust'].max(1)
        W = np.stack([nd.map_coordinates(a, [y, x], order=1, mode='nearest') * exposure for a in g]).astype('f4') if np.isfinite(g).all() else None
        out.append((ens, S, W))
    return out


# ── the maps ─────────────────────────────────────────────────────────────────
def spread(w, a, qs):
    """Weighted quantiles over the forecasts, square by square: [len(qs), square]."""
    out = np.zeros((len(qs), a.shape[1]), 'f4')
    for i in range(0, a.shape[1], 8000):
        b = a[:, i:i + 8000]
        o = np.argsort(b, 0)
        s, c = np.take_along_axis(b, o, 0), np.cumsum(w[o], 0)
        c = (c - w[o] / 2) / c[-1]
        for k, q in enumerate(qs):
            j = np.clip((c < q).sum(0), 1, len(b) - 1)
            c0, c1, s0, s1 = (np.take_along_axis(v, r[None], 0)[0] for v, r in ((c, j - 1), (c, j), (s, j - 1), (s, j)))
            out[k, i:i + 8000] = s0 + np.clip((q - c0) / np.maximum(c1 - c0, 1e-9), 0, 1) * (s1 - s0)
    return out


def matched(w, a, reach=32, step=16):
    """The probability-matched mean, patch by patch (`reach` squares each way, every `step`): the pattern of the average, the amounts of the forecasts."""
    M = grid(np.tensordot(w, a, 1))
    where = np.full(NY * NX, -1)
    where[CELL] = np.arange(len(CELL))
    where = where.reshape(NY, NX)
    total, share_ = np.zeros((NY, NX), 'f4'), np.zeros((NY, NX), 'f4')
    p = (np.arange(400) + .5) / 400
    for j in range(0, NY, step):
        for i in range(0, NX, step):
            box = (slice(max(0, j - reach), j + reach), slice(max(0, i - reach), i + reach))
            c = where[box]
            c = c[c >= 0]
            if len(c) < 40:
                continue
            m = M.ravel()[CELL[c]]
            if m.max() < .02:
                near = np.zeros(len(c), 'f4')
            else:
                some = a[:, c[::max(1, len(c) // 350)]]
                o = np.argsort(some, None)
                v, ww = some.ravel()[o], np.repeat(w, some.shape[1])[o]
                q = np.interp(p, (np.cumsum(ww) - ww / 2) / ww.sum(), v)
                rank = np.empty(len(c))
                rank[np.argsort(m, kind='stable')] = (np.arange(len(c)) + .5) / len(c)
                near = np.where(m < .02, 0, np.interp(rank, p, q)).astype('f4')
            y, x = np.unravel_index(CELL[c], (NY, NX))
            u = np.exp(-(((y - j) / (reach * .45)) ** 2 + ((x - i) / (reach * .45)) ** 2) / 2).astype('f4')
            np.add.at(total, (y, x), near * u)
            np.add.at(share_, (y, x), u)
    return (total / np.maximum(share_, 1e-6)).ravel()[CELL]


def ways(folder, big):
    """For each path of the low, the chance of 1 cm among the global ensembles' forecasts that take it: [(path, forecasts, per cent)]. The paths are engine.py's."""
    try:
        j = json.loads((Path(folder) / 'latest.json').read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return []
    if j.get('event', {}).get('id') != E.EVENT['id']:
        return []
    path = {(j['sources'][r['s']]['id'], r['m']): r['p'] for r in j['lines']}
    out = []
    for i, q in enumerate(j['paths'][:-1]):
        rows = [s[[m for m in range(len(s)) if path.get((ens, m)) == i and np.isfinite(s[m]).all()]] for ens, s, _ in big if s is not None]
        a = np.concatenate(rows) if rows else np.zeros((0, len(CELL)))
        if len(a) >= 5:
            out.append((q['id'], len(a), (a >= .95).mean(0) * 100))
    return out


def storms():
    """TCM NOVA's risk of thunderstorms on the day of the storm, on the land squares of 500 m: (its bytes, the run), or None where the site has none."""
    import urllib.request
    import zlib
    from pyproj import Transformer
    port = os.environ.get('PORT') or 8787
    day = E.EVENT['storm'][0][:10]
    try:
        ask = lambda p: urllib.request.urlopen(f'http://127.0.0.1:{port}/api/nova/main/{p}', timeout=20).read()      # noqa: E731
        m = json.loads(ask('latest'))
        a = np.frombuffer(zlib.decompress(ask(f"runs/{m['run_id']}/day/{day}/risk")), 'u1')
        g = m['grid']
        a = a.reshape(g['ny'], g['nx']).astype('f4')
    except Exception as e:                                         # noqa: BLE001  (the page goes on without it)
        print(f'no thunderstorm risk: {e}', file=sys.stderr)
        return None
    off = a == 255
    j, i = np.nonzero(LAND)
    x, y = Transformer.from_crs('+proj=laea +lat_0=54.9 +lon_0=-2.5 +ellps=WGS84 +units=m', g['crs'], always_xy=True).transform(float(G['x0']) + 250 + 500 * i, float(G['yt']) - 250 - 500 * j)
    at = [(y - g['y0']) / g['dx_m'] - .5, (x - g['x0']) / g['dx_m'] - .5]
    v = nd.map_coordinates(np.where(off, 0, a), at, order=1, mode='constant', cval=0)
    gone = nd.map_coordinates(off.astype('f4'), at, order=1, mode='constant', cval=1) > .5
    return np.where(gone, 255, np.clip(np.rint(v), 0, 254)).astype('u1'), m['init_utc'][:16] + 'Z'


def if_it_snows(w, a):
    """How much lies in the middle one of the forecasts that bring a square snow at all (a tenth of a cm)."""
    u = np.where(a >= .1, w[:, None], 0)
    out = np.zeros(a.shape[1], 'f4')
    for i in range(0, a.shape[1], 8000):
        b, v = a[:, i:i + 8000], u[:, i:i + 8000]
        o = np.argsort(b, 0)
        c = np.cumsum(np.take_along_axis(v, o, 0), 0)
        j = (c < c[-1] / 2).sum(0)
        out[i:i + 8000] = np.where(c[-1] > 0, np.take_along_axis(np.take_along_axis(b, o, 0), np.minimum(j, len(b) - 1)[None], 0)[0], 0)
    return out


STEP = 40.0                                                        # m between the heights at which `by_height` looks


def by_height(a, wide):
    """A field of the 2 km squares on squares of 500 m: each takes what land of its own height has round it, the near land first (`wide`: how far it looks, in 2 km
    squares) and farther off where there is none of that height close by. Between the heights and the squares the values go over into each other."""
    f, tall = grid(a), TALL
    top = int(np.ceil(HEIGHT.max() / STEP)) + 1
    V = np.zeros((top + 1, NY, NX), 'f4')
    for b in range(top + 1):
        w = np.where(COVER, np.exp(-.5 * ((tall - b * STEP) / (STEP * (.8 + b * .06))) ** 2), 0).astype('f4')
        num = den = 0
        for s, k in ((wide, 1), (wide * 3, .03), (wide * 10, .0006)):
            num, den = num + k * nd.gaussian_filter(f * w, s, truncate=3), den + k * nd.gaussian_filter(w, s, truncate=3)
        # and where nothing of that height is anywhere near: the land round it, whatever its height
        c = COVER.astype('f4')
        num, den = num + 1e-6 * nd.gaussian_filter(f * c, wide * 3), den + 1e-6 * nd.gaussian_filter(c, wide * 3)
        V[b] = num / np.maximum(den, 1e-12)
    j, i = np.nonzero(LAND)
    return nd.map_coordinates(V, [HEIGHT[LAND] / STEP, (j - 1.5) / 4, (i - 1.5) / 4], order=1, mode='nearest')


# what the file holds, layer after layer, each a byte a land square in the order of the rows: the value is `mul` of it, or that of its place in a list
SNOW = [0, .1, .2, .3, .4, .5, .6, .7, .8, .9, 1, 1.2, 1.4, 1.6, 1.8, 2, 2.25, 2.5, 2.75, 3, 3.5, 4, 4.5, 5, 5.5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 17, 20, 23, 26, 30, 35, 40, 50, 60, 80, 100]
LAYERS = [('snow', 'cm'), ('snow_most', 'cm'), ('snow_1', '%'), ('snow_5', '%'), ('snow_10', '%'), ('gust', 'mph'), ('gust_most', 'mph'), ('gust_50', '%'), ('gust_60', '%'), ('gust_70', '%')]


def join(folder):
    t0 = time.time()
    d = Path(folder)
    uk = mogreps_uk(folder)
    if not uk:
        raise SystemExit('no run of the UK ensemble yet')
    S, W, A, B, runs = uk
    # how a hill, a valley or a coast changes the gusts of its surroundings: in the average of the UK ensemble
    mean = grid(W.mean(0))
    wide = nd.gaussian_filter(mean, 6) / np.maximum(nd.gaussian_filter(COVER.astype('f4'), 6), 1e-3)
    exposure = np.clip(mean / np.maximum(wide, 1), .7, 1.5).ravel()[CELL]
    more, big = detailed(), coarse(folder, exposure)
    parts = {k: dict(mogreps_uk=[(len(a), a)], detailed=[(1, q[2 + i][None]) for q in more], coarse=[(len(q[1 + i]), q[1 + i]) for q in big if q[1 + i] is not None]) for i, (k, a) in enumerate((('snow', S), ('gust', W)))}
    F_, w_, count = {}, {}, {}
    for k, groups in parts.items():
        there = {g: v for g, v in groups.items() if v}
        whole = sum(WEIGHT[g] for g in there)
        a = np.concatenate([x for v in there.values() for _, x in v])
        w = np.concatenate([np.full(n, WEIGHT[g] / whole / len(v) / n) for g, v in there.items() for n, _ in v])
        ok = np.isfinite(a).all(1)
        F_[k], w_[k], count[k] = a[ok], (w[ok] / w[ok].sum()).astype('f4'), int(ok.sum())
    snow, gust, ws, wg = F_['snow'], F_['gust'], w_['snow'], w_['gust']
    two = {}
    two['snow_most'] = spread(ws, snow, [.9])[0]
    two['snow'] = np.minimum(np.minimum(matched(ws, snow), two['snow_most']), if_it_snows(ws, snow))
    for k, least in ((1, .95), (5, 4.75), (10, 9.5)):
        two[f'snow_{k}'] = np.tensordot(ws, (snow >= least).astype('f4'), 1) * 100
    two['gust'], two['gust_most'] = spread(wg, gust, [.5, .9])
    for k in (50, 60, 70):
        two[f'gust_{k}'] = np.tensordot(wg, (gust >= k - .5).astype('f4'), 1) * 100
    t1 = time.time()
    # the hours: of the UK ensemble's forecasts with 1 cm or more, the middle one's; none where fewer than four have it
    has = (S >= .95) & (A != 255)
    hours = []
    for a in (A, B):
        v = np.where(has, a, np.nan).astype('f4')
        n = has.sum(0)
        v[:, n == 0] = 0
        hours.append(np.where(n >= 4, np.rint(np.nanmedian(v, 0)), 255).astype('u1'))
    stamp = f'{datetime.now(timezone.utc):%Y%m%dT%H%M%SZ}'
    fine, rows = {}, []
    for k, unit in LAYERS:
        v = by_height(two[k], 1.2 if unit != '%' else 1.8)
        fine[k] = np.interp(v, SNOW, np.arange(len(SNOW))) if unit == 'cm' else v
        rows.append(np.clip(np.rint(fine[k]), 0, 200).astype('u1'))
    layers = [dict(id=k, unit=u) for k, u in LAYERS]
    paths = ways(folder, big)
    for k, n, v in paths:
        layers.append(dict(id=f'way_{k}', unit='%', n=n))
        rows.append(np.clip(np.rint(by_height(v.astype('f4'), 1.8)), 0, 100).astype('u1'))
    storm = storms()
    if storm:
        layers.append(dict(id='storms', unit='risk', run=storm[1]))
        rows.append(storm[0])
    # the hours of the snow by the 2 km squares, laid out on the same squares of 500 m
    j, i = np.nonzero(LAND)
    for k, a in zip(('first', 'last'), hours):
        g = np.full(NY * NX, 255, 'u1')
        g[CELL] = a
        layers.append(dict(id=k, unit='h'))
        rows.append(g.reshape(NY, NX)[j // 4, i // 4])
    data = b''.join(r.tobytes() for r in rows)

    now = f'{stamp[:4]}-{stamp[4:6]}-{stamp[6:8]}T{stamp[9:11]}:{stamp[11:13]}:{stamp[13:15]}Z'
    at = lambda k, c: SNOW[int(rows[k][c])] if LAYERS[k][1] == 'cm' else int(rows[k][c])                                  # noqa: E731
    meta = dict(v=F, event=E.EVENT['id'], updated=now, file=f'fine-{stamp}.bin', from_=f'{T0:%Y-%m-%dT%H:%MZ}', layers=layers, cm=SNOW,
                squares=dict(n=int(LAND.sum()), two=len(CELL)), forecasts=count,
                sources=[dict(name='Met Office MOGREPS-UK', members=len(S), first=runs[-1], run=runs[0], km=2)]
                + [dict(name=n, run=r, members=1, km={'DWD ICON-EU': 7}.get(n, 2)) for n, r, _, _ in more],
                coarse=[E.ENSEMBLES[e][0] for e, s, g in big if s is not None or g is not None], weight=WEIGHT, roads=roads(rows, at),
                most=dict(snow=highest(rows[0], at, 0), gust=highest(rows[5], at, 5)))
    E.replace(d / f'fine-{stamp}.bin', lambda f: f.write_bytes(data))
    E.replace(d / 'fine.json', lambda f: f.write_text(json.dumps(meta, ensure_ascii=False, separators=(',', ':')), encoding='utf-8'))
    for f in sorted(d.glob('fine-*.bin'), key=lambda f: f.stat().st_mtime)[:-3]:
        f.unlink(missing_ok=True)
    print(f"detailed maps: {count['snow']} forecasts of snow, {count['gust']} of gusts, {len(runs)} runs of MOGREPS-UK, {len(more)} detailed; {t1 - t0:.0f} s and {time.time() - t1:.0f} s", flush=True)
    return meta


NUMBER = np.full(LAND.shape, -1)
NUMBER[LAND] = np.arange(int(LAND.sum()))


def square(lon, lat):
    """The land square of a place in the file, or the nearest within 3 km; -1 without one."""
    from pyproj import Transformer
    x, y = Transformer.from_crs('EPSG:4326', '+proj=laea +lat_0=54.9 +lon_0=-2.5 +ellps=WGS84 +units=m', always_xy=True).transform(lon, lat)
    i, j = np.floor((np.asarray(x) - float(G['x0'])) / 500).astype(int), np.floor((float(G['yt']) - np.asarray(y)) / 500).astype(int)
    out = []
    for a, b in zip(np.atleast_1d(j), np.atleast_1d(i)):
        k = NUMBER[max(0, a - 6):a + 7, max(0, b - 6):b + 7]
        if not k.size or k.max() < 0:
            out.append(-1)
            continue
        q, r = np.nonzero(k >= 0)
        w = np.argmin((q - min(a, 6)) ** 2 + (r - min(b, 6)) ** 2)
        out.append(int(k[q[w], r[w]]))
    return np.array(out)


def roads(rows, at):
    """What each main road gets: along its line, a point a km. The worst five km in a row decide, so that one hilltop square does not speak for a road."""
    f = E.HERE.parents[1] / 'public' / 'geo' / 'main-roads.json'
    if not f.exists():
        return []
    out = []
    for r in json.loads(f.read_text(encoding='utf-8'))['roads']:
        p = np.array(r['line'], float).reshape(-1, 2)
        c = square(p[:, 0], p[:, 1])
        p, c = p[c >= 0], c[c >= 0]
        if len(c) < 6:
            continue
        v = [np.array([at(k, q) for q in c], float) for k in range(len(LAYERS))]
        run = lambda a: np.array([a[i:i + 5].min() for i in range(len(a) - 4)])                                    # noqa: E731
        s, g = run(v[0]), run(v[5])
        i, j = int(np.argmax(s + run(v[2]) / 1000)), int(np.argmax(g))
        out.append(dict(name=r['name'], cm=round(float(s[i]), 1), most=round(float(run(v[1])[i]), 1), p1=int(run(v[2])[i]), p5=int(run(v[3])[i]), snow_at=[round(float(q), 3) for q in p[i + 2]], km=int((v[0] >= .95).sum()),
                        mph=int(g[j]), mph_most=int(run(v[6])[j]), p50=int(run(v[7])[j]), gust_at=[round(float(q), 3) for q in p[j + 2]]))
    return out


def highest(row, at, k):
    """The highest value of a map, over the squares: what 1 in 1000 of them goes beyond, so that one summit does not stand for it."""
    return at(k, int(np.argsort(row)[-len(row) // 1000]))


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    if sys.argv[1] == 'part':
        try:
            part(sys.argv[2], E.at(sys.argv[3]))
        except E.Gone as e:
            print(f'not there yet: {e}', file=sys.stderr)
            sys.exit(3)
    else:
        join(sys.argv[2])
