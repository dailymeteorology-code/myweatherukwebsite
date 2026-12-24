"""From the storm index to a chance that means what it says, for the whole of Europe's map (nova/europe): the numbers `cal`, `place`, `ens_share`,
`lpi`, `season_c` and `needs` of nova/europe/europe_index.json, a part at a time.

    python wide_fit.py table     past GFS forecasts and the GFS ensemble's rain through the index, beside the strikes our own archive has within 40
                                 and 10 km (nova/chance.py) in the three hours round each time: 516 times, 19 October to 24 December 2026,
                                 6 to 96 hours ahead
    python wide_fit.py places    one line for the whole map against a line and a map of places, on days left out
    python wide_fit.py shares    how much the ensemble's members should count against the single run, by hours ahead
    python wide_fit.py air       the index at 1,000 airports on the 434 learning days
    python wide_fit.py season    whether it means as much thunder in January as in July: what those airports reported
    python wide_fit.py cal       from the index to a chance, by hours ahead, season and place
    python wide_fit.py day       whether the UK's way from the hours to the whole day holds here
    python wide_fit.py needs     what a storm needs, by how high the sun gets
    python wide_fit.py notes     ICON-EU's own lightning, and the words that go with a run

Every number is judged on blocks of days left out of its fit (docs/EUROPE.md). WIDE_FIT names the folder of the inputs, WIDE_OUT a folder for
the tables in between.
"""
import json
import os
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
from scipy import ndimage

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
from nova import chance as CH                # noqa: E402
from nova.europe import fields as F          # noqa: E402
from nova.europe import index as IX          # noqa: E402
from nova.europe import ingredients as I     # noqa: E402

D = Path(os.environ.get('WIDE_FIT', 'D:/TCM-NOVA/wide'))
T = Path(os.environ.get('WIDE_OUT', D / 'fit'))
OUT = IX.FILE
UTC = timezone.utc
R = 6371e3
NY, NX = 140, 210                                        # half-degree cells, the first one's middle at 74.75 N, 44.75 W
corners = lambda a: .25 * (a[..., :-1, :-1] + a[..., 1:, :-1] + a[..., :-1, 1:] + a[..., 1:, 1:])       # noqa: E731


class Lattice:
    """The half-degree points (rows north to south) and the cells between them, with their ground (geo_train.npz) and usual lightning."""

    def __init__(s):
        g = s.g = dict(np.load(D / 'geo_train.npz'))
        s.lat, s.lon = corners(g['lat']), corners(g['lon'])
        s.geo = np.stack([corners(g[k]) for k in F.GEO[:-1]])
        s.clim = np.load(D / 'clim_2010_2020.npy')
        x, y = corners(g['x']), corners(g['y'])
        s.inside = (x > 700e3) & (x < 7500e3) & (y > -900e3) & (y < 5800e3)                          # the live map's area
        up = lambda a: a[..., ::-1, :]                                                                # noqa: E731
        c, n = np.cos(g['gamma']), np.sin(g['gamma'])
        s.gE, s.gN = up(g['gx'] * c - g['gy'] * n), up(g['gx'] * n + g['gy'] * c)                      # the slopes turned to east and north, as these winds are
        s.f = up(2 * 7.292e-5 * np.sin(np.radians(g['lat'])))
        s.tan = up(np.tan(np.radians(g['lat'])) / R)
        s.dy = np.radians(.5) * R
        s.dx = (s.dy * np.cos(np.radians(g['lat'][::-1, :1]))).astype(np.float64)

    def usual(s, when):
        x = when.timetuple().tm_yday / 365.25 * 24 - .5
        i = int(np.floor(x))
        return np.log10(s.clim[i % 24] * (1 - x + i) + s.clim[(i + 1) % 24] * (x - i) + 1e-6)

    def cells(s, G, when, ing=None):
        """G(name) -> a map (141, 211) of one time, in GFS's own units. -> the index's numbers (len(IX.NAMES), 140, 210)."""
        ps = G('ps') / 100
        if ing is None:
            fl = lambda names: np.stack([G(n).ravel() for n in names])                                 # noqa: E731
            one = lambda n: G(n).ravel()                                                               # noqa: E731
            ing = I.columns(fl([f't{p}' for p in I.LEV]), fl([f'rh{p}' for p in I.LEV]), fl([f'u{p}' for p in I.WLEV]), fl([f'v{p}' for p in I.WLEV]),
                            ps.ravel(), one('t2'), one('d2'), one('skt'), one('u10'), one('v10'), one('pr') * 3600).reshape((-1,) + ps.shape)
        e = lambda t: np.exp(17.67 * (t - 273.15) / (t - 29.65))                                       # noqa: E731
        up = lambda a: a[..., ::-1, :]                                                                 # noqa: E731
        M = {u: up(G(u)) for u in ('u10', 'v10', 'u850', 'v850', 'u500', 'v500', 'u300', 'v300', 't850', 't500')}
        M.update(r850=up(F.mixing(G('t850'), G('rh850'), 850.)), r2=up(F.mixing(G('t2'), 100 * e(G('d2')) / e(G('t2')), ps)), mslp=up(G('mslp')) / 100, f=s.f, tan=s.tan)
        dyn = up(F.dynamics(M, s.gE, s.gN, s.dx, s.dy))
        c = corners(ing)
        root = lambda n: np.sqrt(np.clip(np.nan_to_num(c[I.NAMES.index(n)]), 0, None))                 # noqa: E731
        rain, cape, cold = np.nan_to_num(c[I.NAMES.index('precip')]), root('mu_cape'), root('cape_cold')
        near = [*around(rain), box(cape, 3), box(cold, 5), ndimage.maximum_filter(cold, 3, mode='nearest')]
        return np.concatenate([c, corners(dyn), s.geo, s.usual(when)[None], F.sun(s.lat, s.lon, when), np.stack(near)]).astype(np.float32)


def box(a, n):
    return ndimage.uniform_filter(a, (0,) * (a.ndim - 2) + (n, n), mode='nearest')


def around(rain):
    """rain3, rain5, rainx of cells (..., y, x)."""
    return box(rain, 3), box(rain, 5), ndimage.maximum_filter(rain, (1,) * (rain.ndim - 2) + (3, 3), mode='nearest')


def struck(lat, lon, at, km):
    """Whether a strike of `at` (n, 2: lat, lon) fell within km of each place."""
    from scipy.spatial import cKDTree
    xyz = lambda a, b: np.stack([np.cos(np.radians(a)) * np.cos(np.radians(b)), np.cos(np.radians(a)) * np.sin(np.radians(b)), np.sin(np.radians(a))], -1)      # noqa: E731
    if not len(at):
        return np.zeros(np.shape(lat), bool)
    d, _ = cKDTree(xyz(at[:, 0], at[:, 1])).query(xyz(np.ravel(lat), np.ravel(lon)), distance_upper_bound=km * 1000 / R)
    return np.isfinite(d).reshape(np.shape(lat))


def recorded():
    """Every strike of our own archive on the map: time (s), lat, lon, sorted."""
    z = np.load(D / 'ours/strikes.npz')
    a = np.stack([z['t'], z['lat'], z['lon']], 1)
    return a[np.argsort(a[:, 0], kind='stable')]


def num(a):
    """Numbers short enough to keep in the repository."""
    return [num(x) for x in a] if np.ndim(a) else float(f'{float(a):.5g}')


def put(**parts):
    s = json.loads(OUT.read_text()) if OUT.exists() else {}
    s.update(parts)
    OUT.write_text(json.dumps(s, separators=(',', ':')))
    print('written', OUT.name, round(OUT.stat().st_size / 1000), 'kB:', ', '.join(parts), flush=True)


# ── past forecasts through the index, and what came ──────────────────────────
def table():
    g, s, rows, t0 = Lattice(), recorded(), [], time.time()
    T.mkdir(parents=True, exist_ok=True)
    j = np.flatnonzero(g.inside.ravel())
    for n, f in enumerate(sorted((D / 'aut').glob('2*_???.npz'))):
        run, lead = datetime.strptime(f.stem[:8], '%Y%m%d').replace(tzinfo=UTC), int(f.stem[9:])
        vt = run + timedelta(hours=lead)
        a, b = np.searchsorted(s[:, 0], [vt.timestamp() - 5400, vt.timestamp() + 5400])
        if vt.timestamp() - 5400 < s[0, 0] or vt.timestamp() + 5400 > s[-1, 0] or b - a < 1:
            continue                                                             # nothing at all in three hours: the feed was down
        z = np.load(f)
        names, maps = list(z['names']), z['a']
        M = g.cells(lambda k: maps[names.index(k)], vt)
        L, Le = IX.logit(M), np.full(NY * NX, np.nan, np.float32)
        e = D / f'gefs/{f.stem}.npz'
        if e.exists():
            r = corners(np.load(e)['r'].astype(np.float32))
            m = np.stack([r, *around(r)], 1).reshape(len(r), 4, -1)
            p = IX.Members(M).chance([m]).ravel()
            Le = np.log(p / (1 - p))
        at = s[a:b, 1:]
        rows.append((lead, vt.timestamp(), L.ravel()[j], Le[j], struck(g.lat, g.lon, at, CH.KM).ravel()[j], struck(g.lat, g.lon, at, CH.NEAR_KM).ravel()[j], M[IX.NAMES.index('sunmax')].ravel()[j]))
        if n % 40 == 0:
            print(n, f.stem, 'said', round(float((1 / (1 + np.exp(-L.ravel()[j]))).mean()), 4), 'came', round(float(rows[-1][4].mean()), 4), round(time.time() - t0), 's', flush=True)
    c = list(zip(*rows))
    np.savez(T / 'table.npz', lead=np.array(c[0]), t=np.array(c[1]), L=np.stack(c[2]).astype('f4'), Le=np.stack(c[3]).astype('f4'), thunder=np.stack(c[4]), lightning=np.stack(c[5]),
             sunmax=np.stack(c[6]).astype('f4'), cell=j, lat=g.lat.ravel()[j], lon=g.lon.ravel()[j])
    print(len(rows), 'times,', int(np.isfinite(np.stack(c[3])[:, 0]).sum()), 'with the ensemble,', j.size, 'cells; struck within 40 km', np.mean(np.stack(c[4])).round(4), '10 km', np.mean(np.stack(c[5])).round(4), flush=True)


# ── the seasons: five years of airports' reports ─────────────────────────────
STUDY = Path(os.environ.get('WIDE_AIRPORTS', 'D:/TCM-NOVA/winter/study/eu'))                # stations.json, metar/YYYYMMDD.npz (europe_fit.py)
AT = ('r_ml', 'cape_cold', 'mu_cape', 'shear_06', 't500', 'fzl', 'precip')


def air():
    """The index and some of the air at every airport at 00, 06, 12 and 18 UTC of the 434 learning days: air.npz (days, 4 times, airports)."""
    g, st = Lattice(), json.loads((STUDY / 'stations.json').read_text())
    la, lo = np.array([s[1] for s in st], float), np.array([s[2] for s in st], float)
    i, j = np.floor((75 - la) / .5).astype(int), np.floor((lo + 45) / .5).astype(int)
    ok = (i >= 0) & (i < NY) & (j >= 0) & (j < NX)
    i, j = i[ok], j[ok]
    days, L, E, sun, t0 = [], [], [], [], time.time()
    ix = [IX.NAMES.index(n) for n in AT]
    for n, f in enumerate(sorted((D / 'gfs').glob('2*.npz'))):
        d, z = datetime.strptime(f.stem, '%Y%m%d'), np.load(f)
        a, names, ing = z['a'], list(z['names']), np.load(D / f'ing/{f.stem}.npy')
        M = [g.cells(lambda k: a[t, names.index(k)], d + timedelta(hours=6 * t), ing[t])[:, i, j] for t in range(4)]
        days.append(f.stem)
        L.append([IX.logit(m[:, None])[0] for m in M]), E.append([m[ix].T for m in M]), sun.append(M[0][IX.NAMES.index('sunmax')])
        if n % 40 == 0:
            print(n, f.stem, round(time.time() - t0), 's', flush=True)
    T.mkdir(parents=True, exist_ok=True)
    np.savez(T / 'air.npz', days=np.array(days), L=np.array(L, 'f4'), E=np.array(E, 'f4'), sunmax=np.array(sun, 'f4'), env=np.array(AT), station=np.flatnonzero(ok), lat=la[ok], lon=lo[ok])
    print('finished', np.shape(L), round(time.time() - t0), 's')


# ── from the index to a chance ───────────────────────────────────────────────
LEADS = [6, 96]                                          # straight between them: with five knots or three days left out are told no better (.398)
BLOCK_D = 5                                              # days kept together when a fit is tested on what it has not seen
KM, PULL = 300.0, 30.0                                   # the reach of a place's own correction, and how many cases it takes to believe one


def sig(x):
    return 1 / (1 + np.exp(-np.clip(x, -30, 30)))


def hat(x, knots):
    """The weights of a straight line between knots: (len(x), len(knots))."""
    return np.stack([np.interp(x, knots, np.eye(len(knots))[i]) for i in range(len(knots))], 1)


def logistic(X, o, w, prior, ridge, off=0.0, steps=40):
    """Newton's method, each step halved until the loss falls. Pulled to `prior` by `ridge`. off: a part of the logit that is given."""
    b, r = np.array(prior, float), np.broadcast_to(np.asarray(ridge, float), len(prior))
    p0 = b.copy()

    def at(b):
        z = np.clip(X @ b + off, -30, 30)
        return z, float((w * (np.logaddexp(0, z) - o * z)).sum() + .5 * (r * (b - p0) ** 2).sum())
    z, f = at(b)
    for _ in range(steps):
        p = sig(z)
        g = X.T @ (w * (o - p)) - r * (b - p0)
        H = (X * (w * p * (1 - p))[:, None]).T @ X + np.diag(r) + 1e-9 * np.eye(len(b))
        d = np.linalg.solve(H, g)
        for _ in range(30):
            z2, f2 = at(b + d)
            if f2 <= f:
                break
            d = d / 2
        else:
            break
        done = np.abs(d).max() < 1e-5 or f - f2 < 1e-9 * abs(f)
        b, z, f = b + d, z2, f2
        if done:
            break
    return b


def line(L, o, w, lead, off, prior=None, every=4, pull=25.0):
    """chance = sig(a + b * index + off), a and b straight between LEADS, on every so many cells (another set of them at each time)."""
    i = np.concatenate([np.arange(k % every, L.shape[1], every) + k * L.shape[1] for k in range(len(L))])
    t = i // L.shape[1]
    x, y, ww = L.ravel()[i].astype(np.float64), o.ravel()[i].astype(np.float64), w[i % L.shape[1]].astype(np.float64)
    H = hat(lead, LEADS)[t]
    of = np.broadcast_to(off, L.shape).ravel()[i].astype(np.float64)
    n = len(LEADS)
    prior = np.r_[np.full(n, -.5), np.full(n, .7)] if prior is None else prior
    return logistic(np.concatenate([H, H * x[:, None]], 1), y, ww, prior, np.r_[np.full(n, 1.0), np.full(n, pull)], of)


def said(b, L, lead, off=0.0):
    H, n = hat(lead, LEADS), len(LEADS)
    return sig((H @ b[:n])[:, None] + (H @ b[n:])[:, None] * L + off).astype(np.float32)


def smooth_km(a, km):
    """A Gaussian of so many km over the half-degree cells (140, 210), as a sum and not a mean."""
    s, c = km / 55.6, np.maximum(np.cos(np.radians(74.75 - .5 * np.arange(NY))), .2)
    b = ndimage.gaussian_filter1d(a, s, axis=0, mode='constant')
    return np.stack([ndimage.gaussian_filter1d(b[i], s / c[i], mode='constant') for i in range(NY)]) * (2 * np.pi * s ** 2 / c)[:, None]


def places(P, o, cell, km=KM, pull=PULL):
    """How much oftener or less often than said lightning came round each place, as a step in the odds; nothing where there is little to go by."""
    f = lambda a: smooth_km(np.bincount(cell, a.sum(0, dtype=np.float64), NY * NX).reshape(NY, NX), km)      # noqa: E731
    return np.clip(np.log((f(o) + pull) / (f(P) + pull)), -2, 2)


def with_places(L, o, w, lead, off, cell):
    """The line and the map of places together, each fitted again once the other is known. -> (line, map)"""
    b, q = line(L, o, w, lead, off), np.zeros((NY, NX))
    for _ in range(2):
        q = np.clip(q + places(said(b, L, lead, off + q.ravel()[cell]), o, cell), -2, 2)
        b = line(L, o, w, lead, off + q.ravel()[cell])
    return b, q


def regions(q):
    g = np.load(D / 'geo_train.npz')
    land, lat, lon = corners(g['land']).ravel()[q['cell']] > .5, q['lat'], q['lon']
    return {'all': lat > -99, 'Europe, land': (lat >= 36) & (lon >= -12) & (lon < 35) & land, 'British Isles': (lat >= 49.5) & (lat <= 61) & (lon >= -11) & (lon <= 2),
            'North Sea, Norway': (lat > 55) & (lat < 72) & (lon > -2) & (lon < 16) & ~((lat < 61) & (lon < 2)), 'Mediterranean': (lat >= 31) & (lat < 45) & (lon > -5) & (lon < 36) & ~land,
            'Atlantic N of 36': (lat >= 36) & (lon < -12), 'Atlantic S of 36': (lat < 36) & (lon < -6) & ~land, 'North Africa': (lat < 36) & (lat >= 25) & (lon < 35) & land,
            'south of 25': lat < 25, 'east of 35 E': lon >= 35}


def told(P, o, w, lead, R, spans=((0, 12), (13, 30), (31, 54), (55, 99))):
    """By region, and by hours ahead: the log skill against the region's own usual, and how many times what came was said."""
    def one(p, y, ww):
        p, ww = np.clip(p, 1e-6, 1 - 1e-6), ww / ww.sum()
        r = float((ww * y).sum())
        if not 0 < r < 1:
            return '-'
        ll = float((ww * (y * np.log(p) + (1 - y) * np.log(1 - p))).sum())
        return f'{1 - ll / (r * np.log(r) + (1 - r) * np.log(1 - r)):.3f}/{float((ww * p).sum()) / r:.2f}'
    for n, m in R.items():
        ww = np.broadcast_to(w[m], (len(P), int(m.sum())))
        print(f'  {n:18s}', one(P[:, m].ravel(), o[:, m].ravel(), ww.ravel()), '|', ' '.join(one(P[k][:, m].ravel(), o[k][:, m].ravel(), ww[k].ravel()) for k in ((lead >= a) & (lead <= b) for a, b in spans)), flush=True)


def curve(P, o, w):
    e = [0, .003, .01, .03, .06, .1, .2, .3, .45, .6, .8, 1.01]
    i, ww = np.digitize(P.ravel(), e) - 1, np.broadcast_to(w, P.shape).ravel().astype(np.float64)
    n, a, b = (np.bincount(i, x, len(e) - 1) for x in (ww, ww * P.ravel(), ww * o.ravel()))
    print('  said -> came:', ' '.join(f'{100 * a[k] / n[k]:.1f}->{100 * b[k] / n[k]:.1f}' for k in range(len(n)) if n[k] > 150), '%')


def left_out(t):
    d = (t // 86400).astype(int)
    return ((d - d.min()) // BLOCK_D) % 5


def try_places(which='thunder', c=0.0):
    """One line for the whole map against a line and a map of places, on blocks of days left out."""
    q = dict(np.load(T / 'table.npz'))
    L, o, lead, cell = q['L'], q[which].astype(np.float32), q['lead'].astype(float), q['cell']
    w = np.cos(np.radians(q['lat'])).astype(np.float32)
    w, off, R, fold = w / w.mean(), (c * (q['sunmax'] - .5)).astype(np.float32), regions(q), left_out(q['t'])
    one, two = np.empty_like(L), np.empty_like(L)
    for k in range(5):
        a = fold != k
        b = line(L[a], o[a], w, lead[a], off[a])
        one[~a] = said(b, L[~a], lead[~a], off[~a])
        b, m = with_places(L[a], o[a], w, lead[a], off[a], cell)
        two[~a] = said(b, L[~a], lead[~a], off[~a] + m.ravel()[cell])
    for n, p in (('one line', one), ('and places', two)):
        print(which, n, '(log skill / said : came; all times | to 12 h, 30 h, 54 h, 96 h)')
        told(p, o, w, lead, R)
        curve(p, o, w)


def shares():
    """The members of the GFS ensemble against its single run, by hours ahead: the log skill for each share of theirs, on days left out."""
    q = dict(np.load(T / 'table.npz'))
    have = np.isfinite(q['Le'][:, 0])
    L, Le, o, lead, cell = q['L'], q['Le'], q['thunder'].astype(np.float32), q['lead'].astype(float), q['cell']
    w = np.cos(np.radians(q['lat'])).astype(np.float32)
    w, fold, off = w / w.mean(), left_out(q['t']), np.zeros_like(L)
    for k in range(5):
        a = fold != k
        off[~a] = with_places(L[a], o[a], w, lead[a], np.float32(0), cell)[1].ravel()[cell]
    for h0, h1 in ((0, 7), (8, 20), (21, 32), (33, 50), (51, 74), (75, 99)):
        g, out = have & (lead >= h0) & (lead <= h1), []
        for s in (0, .2, .4, .6, .8, 1):
            Z = (1 - s) * L[g] + s * Le[g]
            P, W = np.empty_like(Z), np.broadcast_to(w, Z.shape)
            for k in np.unique(fold[g]):
                a = fold[g] != k
                b = logistic(np.stack([np.ones(Z[a].size), Z[a].ravel()], 1)[::3], o[g][a].ravel()[::3].astype(np.float64), W[a].ravel()[::3].astype(np.float64), [-.5, .7], [1, 25], off[g][a].ravel()[::3])
                P[~a] = sig(b[0] + b[1] * Z[~a] + off[g][~a])
            p, ww = np.clip(P, 1e-6, 1 - 1e-6), W / W.sum()
            r = float((ww * o[g]).sum())
            out.append(f'{s}: {1 - float((ww * (o[g] * np.log(p) + (1 - o[g]) * np.log(1 - p))).sum()) / (r * np.log(r) + (1 - r) * np.log(1 - r)):.3f}')
        print(f'{h0:2d}-{h1} h, {g.sum()} times:', ' '.join(out), flush=True)


# ── the seasons ──────────────────────────────────────────────────────────────
def heard():
    """Thunder reported within an hour and a half of the times of air.npz: (days, 4, airports), NaN with fewer than two reports."""
    q = dict(np.load(T / 'air.npz'))
    at, out = {int(s): k for k, s in enumerate(q['station'])}, np.full(q['L'].shape, np.nan, np.float32)
    for i, d in enumerate(q['days']):
        f = STUDY / f'metar/{d}.npz'
        a = np.load(f)['a'] if f.exists() else ()
        if not len(a):
            continue
        st, (u, k) = np.array([at.get(int(s), -1) for s in a[:, 0]]), np.unique(np.load(f)['wx'], return_inverse=True)
        ts = np.array(['TS' in s for s in u])[k].astype(float)
        for t in range(4):
            on = (st >= 0) & (np.abs(a[:, 1] - 360 * t) <= 90)
            n, m = np.bincount(st[on], minlength=len(at)), np.zeros(len(at))
            np.maximum.at(m, st[on], ts[on])
            out[i, t, n >= 2] = m[n >= 2]
    return q, out


def season():
    """How much oftener than in autumn an airport reports thunder for the same index, by season and region, as a step in the odds.

    An airport hears a storm that comes within some ten miles, and a summer's day has more storms about at once: part of its step is that. Two
    things in the learning record itself say how much (daily, 2019 to 2025; Europe's land, summer against autumn): lightning is 2.54 times
    likelier in three by three cells than in the middle one in autumn, 2.22 in summer (a step of .14); and the cells it must have missed, from
    how many it saw with two strokes and with three, are as many (a step of .51 and .48). So SEASON has a third of what the airports say."""
    q, ts = heard()
    lat, lon, mon = q['lat'], q['lon'], np.array([int(d[4:6]) for d in q['days']])
    ok, L, sun = np.isfinite(ts), q['L'], np.broadcast_to(q['sunmax'][:, None], q['L'].shape)
    x, y = L[ok].astype(np.float64), ts[ok].astype(np.float64)
    b = logistic(np.stack([np.ones(len(x)), x, sun[ok] - .5], 1), y, np.ones(len(x)), [0, 1, 0], [0, 0, 0])
    print('reports of thunder', int(y.sum()), 'of', len(y), '| a, b and the step from no sun to one overhead', np.round(b, 3))
    R = {'all': lat > -99, 'British Isles': (lat >= 49.5) & (lat <= 61) & (lon >= -11) & (lon <= 2), 'Europe N of 46': (lat >= 46) & (lon > 2) & (lon < 30), 'south': (lat >= 35.9) & (lat < 46) & (lon < 30),
         'Turkey, Levant': (lat < 44) & (lon >= 30), 'North Africa': (lat < 37.5) & (lon < 30) & ~((lat > 35.9) & (lon < 0))}
    b = logistic(np.stack([np.ones(len(x)), x], 1), y, np.ones(len(x)), [0, 1], [0, 0])
    for n, r in R.items():
        out = []
        for s, m in (('winter', (12, 1, 2)), ('spring', (3, 4, 5)), ('summer', (6, 7, 8)), ('autumn', (9, 10, 11)), ('October to December', (10, 11, 12))):
            j = ok & np.isin(mon, m)[:, None, None] & r
            out.append(f"{s} {logistic(np.ones((int(j.sum()), 1)), ts[j].astype(np.float64), np.ones(int(j.sum())), [b[0]], [.5], b[1] * L[j].astype(np.float64))[0] - b[0]:+.2f} ({int(ts[j].sum())})")
        print(f'  {n:15s}', ' | '.join(out))


SEASON = 0.3                                             # the step from a day without sun to one with it overhead (`season` has why)
OURS = (36.0, -12.0, 32.0)                               # north of, east of, west of: where our own network hears as well as any
HALF = 0.5                                               # elsewhere it hears fewer strikes than fall: a step down counts by half


def cal():
    """cal, place, season_c, ens_share: chance = sig(a + b * index + SEASON * (sunmax - .5) + the place's own step), a and b by hours ahead."""
    q = dict(np.load(T / 'table.npz'))
    L, lead, cell, have = q['L'], q['lead'].astype(float), q['cell'], np.isfinite(q['Le'][:, 0])
    o, near = q['thunder'].astype(np.float32), q['lightning'].astype(np.float32)
    w = np.cos(np.radians(q['lat'])).astype(np.float32)
    w, off = w / w.mean(), (SEASON * (q['sunmax'] - .5)).astype(np.float32)
    b, m = with_places(L, o, w, lead, off, cell)
    g = Lattice()
    ours = (g.lat >= OURS[0]) & (g.lon >= OURS[1]) & (g.lon <= OURS[2])
    s, c = 250 / 55.6, np.maximum(np.cos(np.radians(g.lat[:, :1])), .2)
    soft = ndimage.gaussian_filter1d(ours.astype(float), s, axis=0, mode='nearest')
    soft = np.stack([ndimage.gaussian_filter1d(soft[i], s / c[i, 0], mode='nearest') for i in range(NY)])
    kept = np.where(m < 0, m * (HALF + (1 - HALF) * soft), m)
    fits = {'thunder': b, 'lightning': line(L, near, w, lead, off + m.ravel()[cell]), 'air': b, 'ens': line(q['Le'][have], o[have], w, lead[have], off[have] + m.ravel()[cell])}
    out, n = {}, len(LEADS)
    for k, f in fits.items():
        out[k] = {'leads': LEADS, 'a': num(f[:n]), 'b': num(f[n:]), 'c': [SEASON] * n}
        print(k, out[k])
    R, fold = regions(q), left_out(q['t'])
    print('against the strikes our network heard, the steps down by half elsewhere, days left out:')
    P, Q = np.empty_like(L), np.empty_like(L)
    for k in range(5):
        a = fold != k
        f, mm = with_places(L[a], o[a], w, lead[a], off[a], cell)
        half = np.where(mm < 0, mm * (HALF + (1 - HALF) * soft), mm).ravel()[cell]
        P[~a] = said(f, L[~a], lead[~a], off[~a] + half)
        Q[~a] = said(line(L[a], near[a], w, lead[a], off[a] + mm.ravel()[cell]), L[~a], lead[~a], off[~a] + half)
    told(P, o, w, lead, R)
    curve(P, o, w)
    print('within 10 km:')
    told(Q, near, w, lead, {k: R[k] for k in ('all', 'Europe, land', 'British Isles', 'Mediterranean', 'North Africa')})
    curve(Q, near, w)
    LA, LO = np.arange(74.5, 4, -2.0), np.arange(-44.5, 60, 2.0)                             # it is smooth over 300 km: every second degree says it all
    at = ndimage.map_coordinates(kept, np.meshgrid((74.75 - LA) / .5, (LO + 44.75) / .5, indexing='ij'), order=1, mode='nearest')
    print('the steps, every ten degrees (north to south, from 44.5 W):')
    print(np.round(at[::5, ::5], 2))
    put(cal=out, season_c=SEASON, ens_share={'leads': [12, 48, 96], 'share': [.2, .4, .6]},
        place={'north': LA[0], 'west': LO[0], 'step': 2.0, 'odds': [[round(float(x), 2) + 0.0 for x in r] for r in at]})


# ── the whole day ────────────────────────────────────────────────────────────
def day():
    """The UK's way from the hours to the day (nova3_combine.json `day`: 1 - exp(-exp(a) * rate ** b)) against numbers of this map's own, for lightning
    within 40 and 10 km at any time of a day: the forecasts six hours apart, their index drawn straight between them."""
    from scipy.optimize import minimize
    q, s, c = dict(np.load(T / 'table.npz')), recorded(), json.loads(OUT.read_text())
    uk = json.loads((IX.FILE.parents[1] / 'nova3_combine.json').read_text())['day']
    p, run, cell = c['place'], np.round((q['t'] - q['lead'] * 3600.0) / 3600).astype(int), slice(None, None, 2)
    lat, lon = q['lat'][cell], q['lon'][cell]
    here = ndimage.map_coordinates(np.asarray(p['odds'], np.float32), [(p['north'] - lat) / p['step'], (lon - p['west']) / p['step']], order=1, mode='nearest')
    P, top, O, N, when, lead = [], [], [], [], [], []
    for r in np.unique(run):
        at = {int(h): i for h, i in zip(q['lead'][run == r], np.flatnonzero(run == r))}
        for d in (24, 48, 72):
            if any(d + h not in at for h in (0, 6, 12, 18, 24)):
                continue
            L = {h: q['L'][at[d + h]][cell] for h in (0, 6, 12, 18, 24)}
            L.update({h: .5 * (L[h - 3] + L[h + 3]) for h in (3, 9, 15, 21)})
            sun, k = q['sunmax'][at[d + 12]][cell], lambda n, h: np.interp(h, c['cal']['air']['leads'], c['cal']['air'][n])                     # noqa: E731
            a = [sig(k('a', d + h) + k('b', d + h) * L[h] + k('c', d + h) * (sun - .5) + here) for h in range(0, 25, 3)]
            P.append(sum(CH.rate(x) * (.5 if i in (0, 8) else 1) for i, x in enumerate(a)))
            top.append(np.max(a, 0))
            t0 = r * 3600.0 + d * 3600
            i, j = np.searchsorted(s[:, 0], [t0, t0 + 86400])
            O.append(struck(lat, lon, s[i:j, 1:], CH.KM)), N.append(struck(lat, lon, s[i:j, 1:], CH.NEAR_KM)), when.append(t0), lead.append(d)
    P, top, lead, w = np.stack(P), np.stack(top), np.array(lead), np.cos(np.radians(lat)).astype(np.float32)
    w, fold, R = w / w.mean(), left_out(np.array(when)), {k: m[cell] for k, m in regions(q).items()}
    f = lambda k, x: -np.expm1(-np.exp(np.clip(k[0] + k[1] * np.log(np.maximum(x, 1e-7)), -30, 5)))                                           # noqa: E731
    for name, o, k0 in (('thunder', np.stack(O), uk['thunder']), ('within_10km', np.stack(N), uk['within_10km'])):
        k0, o = np.array([k0['a'], k0['b']]), o.astype(np.float32)

        def own(x, y):
            def nll(k):
                g = np.clip(f(k, x), 1e-9, 1 - 1e-9)
                return -(w * (y * np.log(g) + (1 - y) * np.log(1 - g))).sum() / 200 + .1 * ((k - k0) ** 2).sum()
            return minimize(nll, k0, method='Nelder-Mead', options={'xatol': 2e-3, 'fatol': 1e-4}).x
        mine = np.empty_like(P)
        for k in range(5):
            mine[fold == k] = f(own(P[fold != k], o[fold != k]), P[fold == k])
        print(name, len(P), 'days by', P.shape[1], 'places; numbers of its own', np.round(own(P, o), 3), 'the UK\'s', np.round(k0, 3), '(log skill / said : came; all | days 2, 3, 4)')
        for n, x in ((('the likeliest three hours alone', top),) if name == 'thunder' else ()) + (("with the UK's numbers", f(k0, P)), ('with its own, on days left out', mine)):
            print(' ', n)
            told(x, o, w, lead, {k: R[k] for k in ('all', 'Europe, land', 'British Isles', 'Mediterranean', 'North Africa')}, ((24, 24), (48, 48), (72, 72)))
            curve(x, o, w)


# ── what a storm needs ───────────────────────────────────────────────────────
def needs():
    """How much moisture and cold buoyancy three in four of the struck cells had, by how high the sun gets, and from where each kind of lift makes
    lightning clearly likelier where there is enough of both: `needs`, for the map of the four ingredients."""
    X, y = np.load(D / 'wide_X.npy', mmap_mode='r'), np.load(D / 'wide_y.npz')
    names, hit, w = [str(n) for n in y['names']], y['Y'] > 0, y['W'].astype(np.float64)
    ix, want = [names.index(n) for n in IX.NAMES], ('sunmax', 'r_ml', 'cape_cold', 'conv10', 'conv850', 'upslope', 'front', 'vadv500', 'div300', 'tadv850')
    V, t0 = np.empty((len(X), len(want)), np.float32), time.time()
    for k in range(0, len(X), 60_000):
        x = np.asarray(X[k:k + 60_000])[..., ix].astype(np.float32)                         # (rows, 4 times, numbers)
        L = np.stack([IX.logit(x[:, t].T) for t in range(x.shape[1])], 1)
        V[k:k + 60_000] = x[np.arange(len(x)), L.argmax(1)][:, [IX.NAMES.index(n) for n in want]]             # the time of the day storms were likeliest
    print(len(X), 'cells and days,', int(hit.sum()), 'struck', round(time.time() - t0), 's', flush=True)
    v = lambda n: V[:, want.index(n)]                                                                         # noqa: E731
    sun, knots = v('sunmax'), np.array([.05, .15, .25, .35, .45, .55, .65, .75, .85, .95])
    near = lambda c: np.abs(sun - c) < .07                                                                    # noqa: E731
    need = {'sunmax': num(knots)}
    for n in ('r_ml', 'cape_cold'):
        a = np.array([np.quantile(v(n)[hit & near(c)], .25) if (hit & near(c)).sum() > 80 else np.nan for c in knots])
        a = np.interp(knots, knots[np.isfinite(a)], a[np.isfinite(a)])
        need[n] = num(np.convolve(np.pad(a, 1, 'edge'), [.25, .5, .25], 'valid'))
        print(n, need[n])
    ripe = (v('r_ml') >= np.interp(sun, knots, need['r_ml'])) & (v('cape_cold') >= np.interp(sun, knots, need['cape_cold']))
    print('moist and unstable:', round(np.average(ripe, weights=w), 3), 'of all; struck of these', round(np.average(hit[ripe], weights=w[ripe]), 3), 'of the others', round(np.average(hit[~ripe], weights=w[~ripe]), 4))
    need['lift'] = []
    for n in want[3:]:
        a, base = v(n)[ripe], np.average(hit[ripe], weights=w[ripe])
        e = np.quantile(a, np.linspace(0, 1, 21))
        r = np.array([np.average(hit[ripe][j], weights=w[ripe][j]) / base for j in ((a >= lo) & (a <= hi) for lo, hi in zip(e, e[1:]))])
        up = next((i for i in range(19) if (r[i:] > 1.2).all()), None)
        print(n, 'no' if up is None else f'likelier from {e[up]:.3f} ({100 - 5 * up} % have it)', '| by twentieths:', np.round(r, 2))
        if up is not None:
            need[n] = [num(max(e[up], .1) if n == 'upslope' else e[up])] * len(knots)                          # (cm/s; less is as good as level ground)
            need['lift'].append(n)
    need['shear_06'] = [10.0] * len(knots)
    lift = np.logical_or.reduce([v(n) >= need[n][0] for n in need['lift']])
    for nm, j in (('all three', ripe & lift), ('no lift', ripe & ~lift)):
        print(nm, round(np.average(j, weights=w), 3), 'of all, struck', round(np.average(hit[j], weights=w[j]), 3))
    put(needs=need)


# ── ICON-EU's own lightning, and the words that go with a run ────────────────
def notes():
    """`lpi`: how much ICON-EU's lightning potential within 40 km moves a chance, by what is usual for such a chance (x at z; storm.flashing). From
    the runs of 22 to 24 December 2026, the only ones there were: the German weather service keeps a day of them. Log skill with the chance set
    anew alone and with it: .421 and .458 to 6 h, .496 and .507 to 15 h, .530 and .540 to 27 h, .589 and .597 to 48 h, with weights of .48, .26, .25
    and .25: two days of weather, so half of the first is used and little of the last."""
    s = json.loads(OUT.read_text())
    for k in ('nets', 'names', 'lite', 'season_c'):
        s.pop(k, None)
    s['lpi'] = {'eps': .05, 'leads': [6, 24, 48, 78, 96], 'w': [.25, .2, .15, .08, .04], 'z': [-8.4, -6.6, -5.6, -4.6, -3.5, -2.5, -1.5, -.6, .4],
                'x': [-2.78, -2.08, -1.51, -.98, -.43, .87, 1.82, 2.59, 3.48]}
    s['needs']['upslope'] = [max(x, .1) for x in s['needs']['upslope']]
    s['cal_note'] = 'set against the strikes recorded from 19 October to 24 December 2026, by hours ahead and by place, and by season with the help of thunder reports from about 1,000 airports'
    s['checked'] = (
        'It learned from 434 days of recorded lightning between 2021 and 2025. On a year it had not seen it ranked a place that was struck above one that was not '
        '97 times in 100. Past forecasts for 19 October to 24 December 2026 were then set against the strikes that came, on days left out of the fit. '
        'Where a map of three hours said 24%, lightning came within 25 miles 25% of the time; where it said 51%, 54%. '
        'Where a whole-day map said 37%, it came on 33% of the days; where it said 69%, on 65%. The first day is the surest, and the fourth is still of use. '
        'The lightning network we record hears fewer of the strikes over the far Atlantic, Africa and the lands east of the Black Sea, so there the chance is set half way between its record and the world-wide one. '
        'Over the UK and Ireland the map is the UK run\'s own. As a forecast it has been checked in autumn and early winter only. '
        'Hail and wind follow published studies, because no open record of them covers Europe.')
    OUT.write_text(json.dumps(s, separators=(',', ':')))
    print('written', OUT.name, round(OUT.stat().st_size / 1000), 'kB:', ', '.join(s))


if __name__ == '__main__':
    {f.__name__: f for f in (table, try_places, shares, air, season, cal, day, needs, notes)}[{'places': 'try_places'}.get(sys.argv[1], sys.argv[1])](
        *[float(a) if a.replace('.', '').replace('-', '').isdigit() else a for a in sys.argv[2:]])
