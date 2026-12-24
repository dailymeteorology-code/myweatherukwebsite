"""The fit of Europe's first storm index (engines 1.0 to 1.3), a part at a time. Engine 2.0 is fitted by wide_learn.py and wide_fit.py; of this one
`flash`, `usual_scale` and `hazards` are still in use. The parts that ask the old index need the engine as it was: git checkout 1.12.017.

    python europe_fit.py nets     the networks, from the ingredients of 434 days of GFS (April 2021 to December 2025, every fourth day)
                                  against that day's lightning in half-degree cells (WGLC, Kaplan & Lau, CC BY 4.0)
    python europe_fit.py cal      from the index to a chance, by hours ahead: GFS forecasts and the GFS ensemble's rain of November and
                                  December 2026 against the strikes recorded within 40 and 10 km (nova/chance.py) in the three hours
                                  around the time; and by season, against five years of airports' thunder reports
    python europe_fit.py day      from the hours to the whole day: whether the numbers found over the UK hold for the continent (they do)
    python europe_fit.py seen     the same of the strikes already seen when a run starts
    python europe_fit.py rest     what a storm needs, by how high the sun gets; strikes for each km2; hail and gusts with thunder
    python europe_fit.py notes    what the page says of it: write these anew when the numbers of docs/EUROPE.md change

The networks were tested a year at a time on days they had not seen (docs/EUROPE.md). EUROPE_FIT names the folder of the inputs
(europe_inputs.py makes them); the parts already in the file are kept.
"""
import json
import os
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
from nova import chance as CH                # noqa: E402
from nova.europe import fields as F          # noqa: E402
from nova.europe import index as IX          # noqa: E402
from nova.europe import ingredients as I     # noqa: E402
from stage1_fit import Net                   # noqa: E402

D = Path(os.environ.get('EUROPE_FIT', 'D:/TCM-NOVA/europe/fit'))
BIG = Path(os.environ.get('EUROPE_BIG', 'D:/TCM-NOVA/europe'))
GEO, CLIM, STRIKES = BIG / 'geo_train.npz', BIG / 'clim_2010_2020.npy', BIG / 'ours'
OUT = IX.FILE
HIDDEN, NETS, EPOCHS = (48,), 3, 14


# ── GFS on the half-degree lattice, taken apart as in the learning ─────────────
R = 6371e3
corners = lambda a: .25 * (a[..., :-1, :-1] + a[..., 1:, :-1] + a[..., :-1, 1:] + a[..., 1:, 1:])       # noqa: E731


class Lattice:
    """The half-degree points (rows north to south) and the cells between them, with their ground (geo_train.npz) and usual lightning."""

    def __init__(s):
        g = s.g = dict(np.load(GEO))
        s.lat, s.lon = corners(g['lat']), corners(g['lon'])
        s.geo = np.stack([corners(g[k]) for k in F.GEO[:-1]])
        s.clim = np.load(CLIM)
        x, y = corners(g['x']), corners(g['y'])
        s.inside = (x > 2400e3) & (x < 7500e3) & (y > 1300e3) & (y < 5500e3)                         # the live map's area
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
        """G(name) -> a map (87, 153) of one time, in GFS's own units. -> the index's inputs (len(IX.NAMES), 86, 152)."""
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
        return np.concatenate([corners(ing), corners(dyn), s.geo, s.usual(when)[None], F.sun(s.lat, s.lon, when)]).astype(np.float32)


def struck(lat, lon, at, km):
    """Whether a strike of `at` (n, 2: lat, lon) fell within km of each place."""
    from scipy.spatial import cKDTree
    xyz = lambda a, b: np.stack([np.cos(np.radians(a)) * np.cos(np.radians(b)), np.cos(np.radians(a)) * np.sin(np.radians(b)), np.sin(np.radians(a))], -1)      # noqa: E731
    if not len(at):
        return np.zeros(np.shape(lat), bool)
    d, _ = cKDTree(xyz(at[:, 0], at[:, 1])).query(xyz(np.ravel(lat), np.ravel(lon)), distance_upper_bound=km * 1000 / R)
    return np.isfinite(d).reshape(np.shape(lat))


def recorded():
    """Every strike of our own archive over Europe: time (s), lat, lon, sorted."""
    a = np.concatenate([x for x in (np.load(f) for f in sorted(STRIKES.glob('*.npy'))) if len(x)])
    return a[np.argsort(a[:, 0])][:, :3] / [1000, 1, 1]


def num(a):
    """Numbers short enough to keep in the repository."""
    return [num(x) for x in a] if np.ndim(a) else float(f'{float(a):.5g}')


def put(**parts):
    s = json.loads(OUT.read_text()) if OUT.exists() else {}
    s.update(parts)
    OUT.write_text(json.dumps(s, separators=(',', ':')))
    print('written', OUT.name, round(OUT.stat().st_size / 1000), 'kB:', ', '.join(parts), flush=True)


def learning():
    """The training set: (cell days, 4 times, ingredients), lightning 0/1, weights, density."""
    X = np.load(D / 'tr2_X.npy')
    q = np.load(D / 'tr2_y.npz')
    names = [str(n) for n in q['names']]
    assert names == list(IX.NAMES), 'the inputs are in another order than the engine reads them'
    k = names.index('lfc_z')
    X[..., k] = np.nan_to_num(X[..., k], nan=8000.0)
    return np.nan_to_num(X), (q['Y'] > 0).astype('f4'), q['W'].astype('f4'), q['Y'], q['D'], q['C']


def nets():
    X, y, w, *_ = learning()
    t0 = time.time()
    names = list(IX.NAMES)
    Z = IX.transform(X, names)
    del X
    s = Z.reshape(-1, Z.shape[-1])[::29]
    lo, hi, mean, std = np.percentile(s, .05, axis=0), np.percentile(s, 99.95, axis=0), s.mean(0), s.std(0) + 1e-6
    np.clip(Z, lo, hi, out=Z)
    Z -= mean
    Z /= std
    got = []
    for j in range(NETS):
        n = Net(len(names), HIDDEN, seed=j).fit(Z, y, w, ep=EPOCHS, seed=j)
        got.append({'lo': num(lo), 'hi': num(hi), 'mean': num(mean), 'std': num(std), 'W': [num(a) for a in n.W], 'b': [num(a) for a in n.b]})
        print('network', j + 1, round(time.time() - t0), 's', flush=True)
    put(names=names, nets=got)


# ── from the index to a chance ───────────────────────────────────────────────
LEADS = [6, 24, 48, 72, 96]
UTC = timezone.utc


def cal_table():
    """Each GFS forecast of cal/ through the index, and what was recorded: cal_L.npz with, for every time and cell of the map's area
    our archive covers, the index with the forecast's own rain and at each of storm.RATES, and strikes within 40 and 10 km."""
    from nova.europe import storm as S
    g, s = Lattice(), recorded()
    ok = g.inside & (g.lat > 35) & (g.lat < 71.5) & (g.lon > -24) & (g.lon < 44)
    j = np.flatnonzero(ok.ravel())
    rows, t0 = [], time.time()
    for n, f in enumerate(sorted((D / 'cal').glob('2*_???.npz'))):
        run, lead = datetime.strptime(f.stem[:8], '%Y%m%d').replace(tzinfo=UTC), int(f.stem[9:])
        vt = run + timedelta(hours=lead)
        a, b = np.searchsorted(s[:, 0], [vt.timestamp() - 5400, vt.timestamp() + 5400])
        if vt < datetime(2026, 11, 7, 3, tzinfo=UTC) or vt > datetime(2026, 12, 22, 16, tzinfo=UTC) or b - a < 1:
            continue                                                             # nothing at all over Europe in three hours: the feed was down
        z = np.load(f)
        names, maps = list(z['names']), z['a']
        M = g.cells(lambda k: maps[names.index(k)], vt)
        if not np.isfinite(M[0]).all():
            print('gap', f.stem)
            continue
        L = IX.logit(M).ravel()[j]
        k = IX.NAMES.index('precip')
        LR = []
        for r in S.RATES:
            M[k] = r
            LR.append(IX.logit(M).ravel()[j])
        at = s[a:b, 1:]
        rows.append((lead, vt.timestamp(), L, np.stack(LR), struck(g.lat, g.lon, at, CH.KM).ravel()[j], struck(g.lat, g.lon, at, CH.NEAR_KM).ravel()[j], M[IX.NAMES.index('sunmax')].ravel()[j]))
        if n % 40 == 0:
            print(n, f.stem, round(time.time() - t0), 's', flush=True)
    c = list(zip(*rows))
    np.savez(D / 'cal_L.npz', lead=np.array(c[0]), t=np.array(c[1]), L=np.stack(c[2]).astype('f4'), LR=np.stack(c[3]).astype('f4'), thunder=np.stack(c[4]), lightning=np.stack(c[5]),
             sunmax=np.stack(c[6]).astype('f4'), cell=j, lat=g.lat.ravel()[j], lon=g.lon.ravel()[j])
    print(len(rows), 'times,', j.size, 'cells; thunder', np.mean(np.stack(c[4])).round(4), 'lightning', np.mean(np.stack(c[5])).round(4), flush=True)


def struck_again():
    """What was recorded, looked up anew for the times and cells cal_L.npz already has (the distances have changed)."""
    q, s = dict(np.load(D / 'cal_L.npz')), recorded()
    for name, km in (('thunder', CH.KM), ('lightning', CH.NEAR_KM)):
        rows = []
        for t in q['t']:
            a, b = np.searchsorted(s[:, 0], [t - 60 * CH.MINUTES, t + 60 * CH.MINUTES])
            rows.append(struck(q['lat'], q['lon'], s[a:b, 1:], km))
        q[name] = np.stack(rows)
        print(name, 'within', km, 'km at', q[name].mean().round(4), 'of the times and places')
    np.savez(D / 'cal_L.npz', **q)


def hat(x, knots):
    """The weights of a straight line between knots: (len(x), len(knots))."""
    return np.stack([np.interp(x, knots, np.eye(len(knots))[i]) for i in range(len(knots))], 1)


def logistic(X, o, w=None, prior=None, ridge=0.0, off=0.0, steps=40):
    """Newton's method, each step halved until the loss falls, so that it cannot run away. `prior`, `ridge`: pulled to these coefficients by
    that much. `off`: a part of the logit that is given."""
    w = np.ones(len(o)) if w is None else w
    b = np.zeros(X.shape[1]) if prior is None else np.array(prior, float)
    p0, r = b.copy(), np.broadcast_to(np.asarray(ridge, float), b.shape)

    def at(b):
        z = np.clip(X @ b + off, -30, 30)
        return z, float((w * (np.logaddexp(0, z) - o * z)).sum() + .5 * (r * (b - p0) ** 2).sum())
    z, f = at(b)
    for _ in range(steps):
        p = 1 / (1 + np.exp(-z))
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
        done = np.abs(d).max() < 1e-6 or f - f2 < 1e-9 * abs(f)
        b, z, f = b + d, z2, f2
        if done:
            break
    return b


def auc(p, o):
    i = np.argsort(p, kind='stable')
    p, o = p[i], o[i].astype(float)
    _, s = np.unique(p, return_index=True)
    pos, neg = np.add.reduceat(o, s), np.add.reduceat(1 - o, s)
    return float((pos * (np.cumsum(neg) - neg / 2)).sum() / (pos.sum() * neg.sum()))


# ── the seasons, and what storms bring: five years of airports' reports ─────────
ENV = ('mu_cape', 'ml_cape', 'cape_cold', 'cape_03', 't500', 't850', 'fzl', 'lapse_75', 'lapse_03', 'wmaxshear', 'dcape', 'lcl_z', 'el_t', 'r_ml', 'pw', 'rh_mid', 'skt_t850',
       'shear_01', 'shear_03', 'shear_06', 'srh_01', 'srh_03', 'wind10', 'wind500', 'precip')


def stations():
    return json.loads((D / 'stations.json').read_text())


def air():
    """The index and the air at every airport at 00, 06, 12 and 18 UTC of the learning days: air.npz (days, 4 times, airports, values)."""
    g, st = Lattice(), stations()
    la, lo = np.array([s[1] for s in st], float), np.array([s[2] for s in st], float)
    i, j = np.floor((73 - la) / .5).astype(int), np.floor((lo + 26) / .5).astype(int)
    ok = (i >= 0) & (i < 86) & (j >= 0) & (j < 152)
    ok[ok] &= g.inside[i[ok], j[ok]]
    i, j = i[ok], j[ok]
    days, L, E, sun, t0 = [], [], [], [], time.time()
    ix, down, W = [I.NAMES.index(n) for n in ENV], I.NAMES.index('dcape'), ('u10', 'v10', 'u850', 'v850', 'u700', 'v700')
    for n, f in enumerate(sorted((BIG / 'gfs').glob('2*.npz'))):
        d = datetime.strptime(f.stem, '%Y%m%d')
        z, ing = np.load(f), np.load(BIG / f'ing/{f.stem}.npy')
        a, names = z['a'], list(z['names'])
        l_, e_, s_ = [], [], []
        for t in range(4):
            M = g.cells(lambda k: a[t, names.index(k)], d + timedelta(hours=6 * t), ing[t])
            l_.append(IX.logit(M)[i, j])
            u10, v10, u85, v85, u70, v70 = (corners(a[t, names.index(k)])[i, j] for k in W)
            dc = np.clip(np.nan_to_num(M[down][i, j]), 0, None)
            gust = np.sqrt(.32 * dc + np.hypot(.5 * (u10 + u85), .5 * (v10 + v85)) ** 2 + .25 * (u70 ** 2 + v70 ** 2))          # as storm.hazards has it
            e_.append(np.concatenate([M[ix][:, i, j], gust[None]]).T)
            s_.append(M[IX.NAMES.index('sunmax')][i, j])
        days.append(f.stem)
        L.append(l_), E.append(e_), sun.append(s_[0])
        if n % 60 == 0:
            print(n, f.stem, round(time.time() - t0), 's', flush=True)
    np.savez(D / 'air.npz', days=np.array(days), L=np.array(L, 'f4'), E=np.array(E, 'f4'), sunmax=np.array(sun, 'f4'), env=np.array(ENV + ('gust',)), station=np.flatnonzero(ok), lat=la[ok], lon=lo[ok])
    print('finished', np.shape(L), round(time.time() - t0), 's')


def reports():
    """What the airports of air.npz saw within an hour and a half of its times: {name: (days, 4, airports)}, NaN with fewer than two reports.
    ts thunder, hail (any size), gust (m/s, the strongest one), rain (mm/h)"""
    q = np.load(D / 'air.npz')
    days, at = [str(d) for d in q['days']], {int(s): k for k, s in enumerate(q['station'])}
    out = {k: np.full(q['L'].shape, np.nan, 'f4') for k in ('ts', 'hail', 'gust')}
    for i, d in enumerate(days):
        f = D / f'metar/{d}.npz'
        if not f.exists():
            continue
        z = np.load(f)
        a, wx = z['a'], z['wx']
        if not len(a):
            continue
        st = np.array([at.get(int(s), -1) for s in a[:, 0]])
        u, k = np.unique(wx, return_inverse=True)
        code = lambda *c: np.array([any(x in s for x in c) for s in u])[k]                              # noqa: E731
        ts, hail = code('TS'), np.array([any(p.strip('+-').startswith(('GR', 'GS', 'SHGR', 'SHGS', 'TSGR', 'TSGS')) or 'GR' in p or ('GS' in p and 'TS' in p) for p in s.split()) for s in u])[k]
        for t in range(4):
            on = (st >= 0) & (np.abs(a[:, 1] - 360 * t) <= 90)
            n = np.bincount(st[on], minlength=len(at))
            ok = n >= 2
            for name, v in (('ts', ts), ('hail', hail), ('gust', np.nan_to_num(np.fmax(a[:, 5], a[:, 4])))):
                m = np.zeros(len(at))
                np.maximum.at(m, st[on], v[on].astype(float))
                out[name][i, t, ok] = m[ok]
    return q, out


def seasons():
    """Whether the same index means as much thunder in January as in July: at the airports, thunder reported within an hour and a half
    against the index and how high the sun gets. -> `season_c`"""
    q, r = reports()
    ok = np.isfinite(r['ts']) & np.isfinite(q['L'])
    sun = np.broadcast_to(q['sunmax'][:, None], q['L'].shape)
    day = np.broadcast_to(np.arange(len(q['days']))[:, None, None], q['L'].shape)[ok]
    L, o, s, m = q['L'][ok].astype(float), r['ts'][ok].astype(float), sun[ok].astype(float) - 0.5, np.array([int(d[4:6]) for d in q['days']])[day]
    print(ok.any((1, 2)).sum(), 'days,', len(o), 'airport times, thunder at', int(o.sum()))
    X = np.stack([np.ones(len(L)), L, s], 1)
    p = np.empty(len(o))
    p0 = np.empty(len(o))
    for k in range(5):
        a = day % 5 != k
        p[~a] = 1 / (1 + np.exp(-X[~a] @ logistic(X[a], o[a])))
        p0[~a] = 1 / (1 + np.exp(-X[~a][:, :2] @ logistic(X[a][:, :2], o[a])))
    b = logistic(X, o)
    print('a, b, c', np.round(b, 3), '| with the season:', scores(p, o), '| without:', scores(p0, o))
    for k in range(1, 13):
        j = m == k
        print(f'  month {k:2d}: thunder {int(o[j].sum()):5d} of {j.sum():6d}; said {p[j].sum() / max(o[j].sum(), 1):.2f} times it (without the season {p0[j].sum() / max(o[j].sum(), 1):.2f}); ranks {auc(p[j], o[j]):.3f}')
    put(season_c=num(b[2]))


def scores(p, o):
    r = o.mean()
    return f'rate {r:.4f} forecast {p.mean() / r:.2f} times it, skill {1 - ((p - o) ** 2).mean() / (r * (1 - r)):.3f}, ranks {auc(p, o):.4f}'


SHARE = 2                                                # every so many cells: the ones next to each other say the same
BLOCK_D = 4                                              # days kept together when it is tested on what it has not seen
PULL = 25.0                                              # how strongly a lead is held to its neighbours
SPANS = ((0, 24), (25, 48), (49, 72), (73, 96))


def fitted(L, o, lead, off, fold, prior=None, pull=PULL):
    """chance = sig(a + b * index + off), a and b straight between LEADS. -> (coefficients, the chances of each fold from the others)"""
    n, m = L.shape
    H = np.repeat(hat(lead, LEADS), m, 0)
    X = np.concatenate([H, H * L.reshape(-1, 1)], 1)
    y, of, f = o.reshape(-1).astype(float), off.reshape(-1), np.repeat(fold, m)
    prior = np.r_[np.zeros(5), np.ones(5)] if prior is None else prior
    ridge = np.r_[np.full(5, 1e-3 if pull == PULL else 3.0), np.full(5, pull)]
    p = np.empty(len(y))
    for k in range(5):
        b = logistic(X[f != k], y[f != k], prior=prior, ridge=ridge, off=of[f != k])
        p[f == k] = 1 / (1 + np.exp(-(X[f == k] @ b + of[f == k])))
    return logistic(X, y, prior=prior, ridge=ridge, off=of), p.reshape(n, m)


def loss(p, o):
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return float(-(o * np.log(p) + (1 - o) * np.log(1 - p)).mean())


def told(P, O, lead, lat, lon, regions=True):
    for lo, hi in SPANS:
        k = (lead > lo) & (lead <= hi)
        if k.any():
            print(f'  T+{lo}-{hi} h ({k.sum()} times):', scores(P[k].ravel(), O[k].ravel()))
    p, o, e = P.ravel(), O.ravel(), [0, .005, .01, .02, .05, .1, .2, .3, .5, 1]
    i = np.digitize(p, e) - 1
    print('  said -> came:', ' '.join(f'{p[i == j].mean():.3f}->{o[i == j].mean():.3f} ({(i == j).sum()})' for j in range(9) if (i == j).sum() > 200))
    if not regions:
        return
    print('  came / said by region (rows 66-71N down to 35-40N, columns from 24W in tens of degrees):')
    for a, b in ((66, 72), (60, 66), (55, 60), (50, 55), (45, 50), (40, 45), (35, 40)):
        r = []
        for x in range(-24, 44, 10):
            k = (lat >= a) & (lat < b) & (lon >= x) & (lon < x + 10)
            r.append(f'{O[:, k].sum() / max(P[:, k].sum(), 1e-9):5.2f} ({int(O[:, k].sum()):5d})' if k.sum() > 5 else ' ' * 13)
        print('   ', f'{a}-{b}N', ' '.join(r))


def by_members(q, g):
    """The index from the GFS ensemble's rain, where gefs/ has it: {position in cal_L: logit of the mean chance (cells)}."""
    from nova.europe import storm as S
    out, x = {}, np.log(np.asarray(S.RATES) + 0.02)
    for i, (lead, t) in enumerate(zip(q['lead'], q['t'])):
        f = D / f"gefs/{datetime.fromtimestamp(t, UTC) - timedelta(hours=int(lead)):%Y%m%d}_{int(lead):03d}.npz"
        if f.exists():
            r = corners(np.load(f)['r'].astype('f4')).reshape(-1, g.lat.size)[:, q['cell']]
            v = np.log(np.clip(r, 0, S.RATES[-1]) + 0.02)
            k = np.clip(np.searchsorted(x, v, side='right') - 1, 0, len(x) - 2)
            w = (v - x[k]) / (x[k + 1] - x[k])
            LR = q['LR'][i]
            j = np.arange(LR.shape[1])
            p = (1 / (1 + np.exp(-(LR[k, j] * (1 - w) + LR[k + 1, j] * w)))).mean(0)
            out[i] = np.log(p / (1 - p))
    return out


def cal():
    """From the index to a chance: sig(a + b * index + c * (sunmax - 0.5)), a and b by hours ahead, c from the airports (`seasons`), and how
    much the ensemble's rain counts beside the single run's (`ens_share`). Tested on blocks of days left out of the fit."""
    q = dict(np.load(D / 'cal_L.npz'))
    g = Lattice()
    c = json.loads(OUT.read_text()).get('season_c', 0.0)
    t, lead = q['t'], q['lead'].astype(float)
    fold = ((t - t.min()) // (BLOCK_D * 86400)).astype(int) % 5
    L, off, lat, lon = q['L'][:, ::SHARE].astype(float), c * (q['sunmax'][:, ::SHARE].astype(float) - 0.5), q['lat'][::SHARE], q['lon'][::SHARE]
    E = by_members(q, g)
    at = np.array(sorted(E))
    Le = np.stack([E[i] for i in at])[:, ::SHARE]
    print(len(t), 'times,', len(at), 'of them with the ensemble')
    out, share = {}, None
    for which in ('thunder', 'lightning'):
        o = q[which][:, ::SHARE].astype(float)
        b, p = fitted(L, o, lead, off, fold)
        print(which, 'from single runs: a', np.round(b[:5], 2), 'b', np.round(b[5:], 2))
        told(p, o, lead, lat, lon, regions=which == 'thunder')
        out['air' if which == 'thunder' else 'air_lightning'] = {'leads': LEADS, 'a': num(b[:5]), 'b': num(b[5:]), 'c': [num(c)] * 5}
        oe, le, fe, ofe = o[at], lead[at], fold[at], off[at]
        if share is None:                                 # how much the members count: the share with the least loss on days left out, straight over the days ahead
            tab = {}
            for s0 in (0, .2, .4, .6, .8, 1):
                for s1 in (0, .2, .4, .6, .8, 1):
                    if s1 >= s0:
                        s = np.interp(le, [12, 90], [s0, s1])[:, None]
                        tab[s0, s1] = loss(fitted((1 - s) * L[at] + s * Le, oe, le, ofe, fe, prior=b, pull=8.0)[1], oe)
            best = sorted(tab, key=tab.get)
            print('  the ensemble\'s share at T+12 and T+90, loss:', ' '.join(f'{k}: {tab[k]:.5f}' for k in best[:5]), '| none', round(tab[0, 0], 5), '| all', round(tab[1, 1], 5))
            share = best[0]
        s = np.interp(le, [12, 90], share)[:, None]
        be, pe = fitted((1 - s) * L[at] + s * Le, oe, le, ofe, fe, prior=b, pull=8.0)
        print(which, 'with the ensemble: a', np.round(be[:5], 2), 'b', np.round(be[5:], 2), '| the same times from single runs:', scores(p[at].ravel(), oe.ravel()))
        told(pe, oe, le, lat, lon, regions=False)
        out[which] = {'leads': LEADS, 'a': num(be[:5]), 'b': num(be[5:]), 'c': [num(c)] * 5}
        if which == 'thunder':
            bm, pm = fitted(Le, oe, le, ofe, fe, prior=b, pull=8.0)
            print('  from the members alone:', scores(pm.ravel(), oe.ravel()))
            out['ens'] = {'leads': LEADS, 'a': num(bm[:5]), 'b': num(bm[5:]), 'c': [num(c)] * 5}
    put(cal=out, ens_share={'leads': [12, 90], 'share': list(share)})


# ── the whole day, and the strikes already seen ────────────────────────────────
def cloglog(lam, o, k0, pull=20.0):
    """P = 1 - exp(-exp(a) * rate ** b), a and b pulled to k0 by that many cases."""
    from scipy.optimize import minimize
    x = np.log(np.maximum(lam, 1e-7))

    def nll(c):
        p = np.clip(-np.expm1(-np.exp(np.clip(c[0] + c[1] * x, -30, 5))), 1e-9, 1 - 1e-9)
        return -(o * np.log(p) + (1 - o) * np.log(1 - p)).sum() / 200 + pull / 200 * ((c - k0) ** 2).sum()
    return minimize(nll, k0, method='Nelder-Mead', options={'xatol': 1e-3, 'fatol': 1e-6}).x


def day():
    """Whether the UK's way from the hours to the day (nova3_combine.json, `day`) holds for the continent: the forecasts of cal/, whose times are
    six hours apart, their index drawn straight between them, against strikes within 40 and 10 km at any time of the day. It does (skill 0.311
    against 0.308 for numbers of its own), so both maps use the UK's and nothing is written."""
    q, s = dict(np.load(D / 'cal_L.npz')), recorded()
    c, uk = json.loads(OUT.read_text())['cal'], json.loads((Path(IX.FILE).parents[1] / 'nova3_combine.json').read_text())['day']
    run = np.round((q['t'] - q['lead'] * 3600.0) / 3600).astype(int)
    lat, lon = q['lat'][::SHARE], q['lon'][::SHARE]
    P, O, N, when, first = [], [], [], [], []
    for r in np.unique(run):
        at = {int(h): i for h, i in zip(q['lead'][run == r], np.flatnonzero(run == r))}
        for d in (24, 48, 72):
            if any(d + h not in at for h in (0, 6, 12, 18, 24)):
                continue
            L = {h: q['L'][at[d + h]][::SHARE] for h in (0, 6, 12, 18, 24)}
            L.update({h: .5 * (L[h - 3] + L[h + 3]) for h in (3, 9, 15, 21)})
            sun = q['sunmax'][at[d + 12]][::SHARE]
            k = lambda n, w, lead: np.interp(lead, c[w]['leads'], c[w][n])                               # noqa: E731
            p = [1 / (1 + np.exp(-(k('a', 'air', d + h) + k('b', 'air', d + h) * L[h] + k('c', 'air', d + h) * (sun - .5)))) for h in range(0, 25, 3)]
            P.append(sum(CH.rate(x) * (.5 if i in (0, 8) else 1) for i, x in enumerate(p)))
            first.append(np.max(p, 0))
            t0 = r * 3600.0 + d * 3600
            a, b = np.searchsorted(s[:, 0], [t0, t0 + 86400])
            O.append(struck(lat, lon, s[a:b, 1:], CH.KM))
            N.append(struck(lat, lon, s[a:b, 1:], CH.NEAR_KM))
            when.append(t0 / 86400)
    P, when, first = np.stack(P), np.array(when), np.stack(first)
    fold = (when // BLOCK_D).astype(int) % 5
    for name, o, k0 in (('thunder', np.stack(O).astype(float), uk['thunder']), ('within_10km', np.stack(N).astype(float), uk['within_10km'])):
        k0 = np.array([k0['a'], k0['b']])
        f = lambda c, x: -np.expm1(-np.exp(np.clip(c[0] + c[1] * np.log(np.maximum(x, 1e-7)), -30, 5)))        # noqa: E731
        print(name, len(P), 'days by', P.shape[1], 'places')
        print('  the likeliest three hours alone:', scores(first.ravel(), o.ravel()))
        print('  with the UK\'s numbers', np.round(k0, 3), ':', scores(f(k0, P).ravel(), o.ravel()), 'loss', round(loss(f(k0, P), o), 5))
        p = np.empty(P.shape)
        for k in range(5):
            p[fold == k] = f(cloglog(P[fold != k].ravel(), o[fold != k].ravel(), k0), P[fold == k])
        b = cloglog(P.ravel(), o.ravel(), k0)
        print('  with its own', np.round(b, 3), ', on days left out:', scores(p.ravel(), o.ravel()), 'loss', round(loss(p, o), 5))
        for nm, x in (('UK', f(k0, P).ravel()), ('own', p.ravel())):
            i, e = np.digitize(x, [0, .02, .05, .1, .15, .3, .45, .6, 1]) - 1, o.ravel()
            print('  said -> came,', nm + ':', ' '.join(f'{x[i == j].mean():.3f}->{e[i == j].mean():.3f} ({(i == j).sum()})' for j in range(8) if (i == j).sum() > 100))


def seen():
    """Whether what the strikes before a run say of its first maps over the UK (nova3_combine.json, `seen`; nova/seen.py) holds for the continent.
    The forecasts of cal/ to T+24 stand in for a run's own time and the one three hours on: their chance, the strikes of the three hours before,
    and the wind that carries them, against what came."""
    from nova import seen as SE
    from nova.grid import Grid, regular_sampler
    q, s, g, grid = dict(np.load(D / 'cal_L.npz')), recorded(), Lattice(), Grid.get('eu10km')
    c, spec = json.loads(OUT.read_text())['cal'], json.loads((Path(IX.FILE).parents[1] / 'nova3_combine.json').read_text())['seen']
    to_map, winds = regular_sampler(grid, g.lat[:, 0], g.lon[0]), regular_sampler(grid, g.g['lat'][:, 0], g.g['lon'][0])
    from pyproj import Transformer
    x, y = Transformer.from_crs('EPSG:4326', grid.crs, always_xy=True).transform(q['lon'], q['lat'])
    at = np.clip(((y - grid.y0) / grid.dx).astype(int), 0, grid.ny - 1), np.clip(((x - grid.x0) / grid.dx).astype(int), 0, grid.nx - 1)
    logit, sig = lambda p: np.log(p / (1 - p)), lambda z: 1 / (1 + np.exp(-z))                            # noqa: E731
    for ahead in SE.LEADS:
        rows = {k: [] for k in ('p', 'q', 'o', 'p10', 'q10', 'o10')}
        for i in np.flatnonzero(q['lead'] <= 24):
            lead, t = int(q['lead'][i]), float(q['t'][i])
            k = {w: [np.interp(lead, c[w]['leads'], c[w][n]) for n in 'abc'] for w in ('air', 'air_lightning')}
            off = k['air'][2] * (q['sunmax'][i] - .5)
            p = sig(k['air'][0] + k['air'][1] * q['L'][i] + off)
            m = np.full(g.lat.size, np.nan, 'f4')
            m[q['cell']] = p
            f = D / f"cal/{datetime.fromtimestamp(t, UTC) - timedelta(hours=lead):%Y%m%d}_{lead:03d}.npz"
            z = np.load(f)
            u, v = (winds(np.mean([z['a'][list(z['names']).index(f'{n}{h}')] for h in (850, 700, 500)], 0)) for n in 'uv')
            init = datetime.fromtimestamp(t, UTC) - timedelta(hours=ahead)
            a, b = np.searchsorted(s[:, 0], [init.timestamp() - 3600 * SE.HOURS, init.timestamp()])
            near = lambda x, w=k: sig(w['air_lightning'][0] + w['air_lightning'][1] * (logit(np.clip(x, 1e-6, 1 - 1e-6)) - w['air'][0]) / w['air'][1])      # noqa: E731
            fn = SE.chance({'strikes': s[a:b], 'whole': True}, init, ahead, grid, u, v, spec, near)
            P = to_map(m.reshape(g.lat.shape))
            Q, R10 = fn(P)
            ok = np.isfinite(P[at])
            for n, x in zip(rows, (P[at], Q[at], q['thunder'][i], near(P[at]), R10[at], q['lightning'][i])):
                rows[n].append(np.asarray(x, float)[ok])
        r = {n: np.concatenate(x) for n, x in rows.items()}
        print(f'T+{ahead}:', len(rows['p']), 'times')
        for nm, a, b, o in (('within 40 km', r['p'], r['q'], r['o']), ('within 10 km', r['p10'], r['q10'], r['o10'])):
            base = loss(np.full(len(o), o.mean()), o)
            for w, x in (('without the strikes', a), ('with them', b)):
                e = np.digitize(x, [0, .02, .05, .1, .2, .35, .5, .7, .9, 1.01]) - 1
                print(f'  {nm}, {w}:', scores(x, o), 'log skill', round(1 - loss(x, o) / base, 3), '| said -> came:', ' '.join(f'{x[e == j].mean():.2f}->{o[e == j].mean():.2f}' for j in range(9) if (e == j).sum() > 80))


# ── what a storm needs, and what it brings ─────────────────────────────────────
def rest():
    s = json.loads(OUT.read_text())
    X, y, _, Y, day, cell = learning()
    names = list(IX.NAMES)
    L = np.stack([np.concatenate([IX._nets(IX.transform(X[k:k + 100_000, t], names), IX.spec()['nets']) for k in range(0, len(X), 100_000)]) for t in range(4)], 1)
    k = L.argmax(1)                                        # the time of the day storms were likeliest
    X = X[np.arange(len(X)), k]
    v = lambda n: X[:, names.index(n)]                                                                  # noqa: E731
    sun, hit = v('sunmax'), y > 0
    # what three in four of the struck cells had, by how high the sun gets; lift: from where lightning is clearly likelier, given moisture and buoyancy
    knots = np.array([.05, .15, .25, .35, .45, .55, .65, .75, .85, .95])
    near = lambda c: np.abs(sun - c) < .07                                                              # noqa: E731
    need = {'sunmax': num(knots)}
    for n in ('r_ml', 'cape_cold'):
        a = np.array([np.quantile(v(n)[hit & near(c)], .25) if (hit & near(c)).sum() > 80 else np.nan for c in knots])
        a = np.interp(knots, knots[np.isfinite(a)], a[np.isfinite(a)])
        need[n] = num(np.convolve(np.pad(a, 1, 'edge'), [.25, .5, .25], 'valid'))
        print(n, need[n])
    ripe = (v('r_ml') >= np.interp(sun, knots, need['r_ml'])) & (v('cape_cold') >= np.interp(sun, knots, need['cape_cold']))
    w = np.load(D / 'tr2_y.npz')['W'].astype(float)
    print('moist and unstable:', round(np.average(ripe, weights=w), 3), 'of all; struck of these', round(np.average(hit[ripe], weights=w[ripe]), 3), 'of the others', round(np.average(hit[~ripe], weights=w[~ripe]), 4))
    need['lift'] = []
    for n in ('conv10', 'conv850', 'upslope', 'front', 'vadv500', 'div300', 'tadv850'):
        a, base = v(n)[ripe], np.average(hit[ripe], weights=w[ripe])
        e = np.quantile(a, np.linspace(0, 1, 21))
        r = np.array([np.average(hit[ripe][j], weights=w[ripe][j]) / base for j in ((a >= lo) & (a <= hi) for lo, hi in zip(e, e[1:]))])
        up = next((i for i in range(19) if (r[i:] > 1.2).all()), None)
        print(n, 'no' if up is None else f'likelier from {e[up]:.3f} ({100 - 5 * up} % have it)', '| by twentieths:', np.round(r, 2))
        if up is not None:
            need[n] = [num(e[up])] * len(knots)
            need['lift'].append(n)
    need['shear_06'] = [10.0] * len(knots)
    lift = np.logical_or.reduce([v(n) >= need[n][0] for n in need['lift']])
    for nm, j in (('all three', ripe & lift), ('no lift', ripe & ~lift)):
        print(nm, round(np.average(j, weights=w), 3), 'of all, struck', round(np.average(hit[j], weights=w[j]), 3))
    # strikes for each km2 where there are any
    q = ('mu_cape', 'cape_cold', 'precip', 'pw', 'el_t', 'wmaxshear', 'rh_mid', 'lapse_75')
    Z = np.stack([IX.transform(np.nan_to_num(v(n))[:, None], (n,))[:, 0] for n in q], 1)[hit].astype(float)
    d = np.log10(Y[hit].astype(float))
    A = np.concatenate([np.ones((len(Z), 1)), Z], 1)
    test = day[hit] % 5 == 0
    fit = lambda j: np.linalg.solve(A[j].T @ A[j] + 1e-6 * len(A) * np.eye(A.shape[1]), A[j].T @ d[j])   # noqa: E731
    b = fit(~test)
    print('strikes: correlation of their logarithm on days left out', round(np.corrcoef(A[test] @ b, d[test])[0, 1], 3))
    b = fit(np.ones(len(d), bool))
    b[0] += np.log10((10 ** d).mean() / (10 ** (A @ b)).mean())                                          # the mean density, not the middling one
    more, days = denser()
    print('our archive has', round(more, 2), 'times the strikes of the learning record;', round(days, 2), 'times the days with lightning')
    flash = {'c': num(b[0] + np.log10(more)), 'w': {n: num(x) for n, x in zip(q, b[1:])}}
    put(needs=need, flash=flash, usual_scale=num(days), hazards=brings(s))


def brings(s):
    """Hail of any size at an airport within an hour and a half: the chance of thunder within 40 km times the share of such times that bring it,
    given the air. Fitted on every report, thunder or not, so that the product means what it says. Gusts of 25 m/s with thunder are too few
    there to fit (18 in 137 days); those of 18 m/s are only shown, to check the slope storm.hazards has."""
    from scipy.optimize import minimize
    q, r = reports()
    env, c = [str(n) for n in q['env']], s['cal'].get('air') or s['cal']['thunder']
    sun = np.broadcast_to(q['sunmax'][:, None], q['L'].shape)
    ok = np.isfinite(r['ts']) & np.isfinite(q['L']) & np.isfinite(q['E']).all(-1)
    p = 1 / (1 + np.exp(-(c['a'][0] + c['b'][0] * q['L'] + c['c'][0] * (sun - 0.5))[ok].astype(float)))
    day = np.broadcast_to(np.arange(len(q['days']))[:, None, None], q['L'].shape)[ok]
    print('airport times', ok.sum(), '| thunder there', int(r['ts'][ok].sum()), 'the chance within 40 km sums to', round(p.sum()))
    out = {}
    for name, o, xs in (('any_hail', r['hail'][ok] > 0, ('t500', 'fzl')), ('with CAPE', r['hail'][ok] > 0, ('t500', 'fzl', 'ml_cape')), ('with cold CAPE', r['hail'][ok] > 0, ('t500', 'fzl', 'cape_cold')),
                        ('gust18', (r['gust'][ok] >= 18) & (r['ts'][ok] > 0), ('gust',))):
        X = np.stack([q['E'][ok][:, env.index(n)].astype(float) for n in xs], 1)
        m, sd = np.average(X, axis=0, weights=p), np.sqrt(np.average((X - np.average(X, axis=0, weights=p)) ** 2, axis=0, weights=p))
        Z = np.concatenate([np.ones((len(X), 1)), (X - m) / sd], 1)
        o = o.astype(float)

        def nll(b, j, l2=1.0):
            g = 1 / (1 + np.exp(-np.clip(Z[j] @ b, -30, 30)))
            P = np.clip(p[j] * g, 1e-9, 1 - 1e-9)
            return -(o[j] * np.log(P) + (1 - o[j]) * np.log(1 - P)).sum() + l2 / 2 * (b[1:] ** 2).sum(), -Z[j].T @ ((o[j] / P - (1 - o[j]) / (1 - P)) * p[j] * g * (1 - g)) + l2 * np.r_[0, b[1:]]
        fit = lambda j: minimize(nll, np.r_[-3.0, np.zeros(X.shape[1])], args=(j,), jac=True, method='L-BFGS-B').x      # noqa: E731
        got = np.empty(len(o))
        for k in range(5):
            b = fit(day % 5 != k)
            got[day % 5 == k] = (p / (1 + np.exp(-(Z @ b))))[day % 5 == k]
        b = fit(np.ones(len(o), bool))
        w, c0 = b[1:] / sd, b[0] - (b[1:] * m / sd).sum()
        flat = p * o.sum() / p.sum()
        print(name, int(o.sum()), 'reports; on days left out:', scores(got, o), '| the same share of every storm:', scores(flat, o))
        print('   ', {n: num(x) for n, x in zip(xs, b[1:])}, 'a storm brings it: 5, 50, 95 % of storms', np.round([np.interp(z, np.cumsum(p[i]) / p.sum(), (1 / (1 + np.exp(-(Z @ b))))[i]) for i in [np.argsort(Z @ b)] for z in (.05, .5, .95)], 3))
        print('   ', {'c': num(c0), **{n: num(x) for n, x in zip(xs, w)}})
        if name == 'any_hail':
            out[name] = {'c': num(c0), 'w': {n: num(x) for n, x in zip(xs, w)}}
    return out


def denser():
    """Our archive (Blitzortung and the Met Office, every strike) against the learning record's usual for the same weeks: how many times
    the strikes, and the days a place has lightning within 40 km."""
    g, r = Lattice(), recorded()
    j = np.flatnonzero((g.inside & (g.lat > 35) & (g.lat < 60) & (g.lon > -12) & (g.lon < 30)).ravel())
    st = np.load(Path(__file__).resolve().parents[1] / 'nova/europe/static.npz')
    clim, freq = st['clim'].astype(float) / 1000, st['freq'].astype(float)
    area = (55.6 ** 2 * np.cos(np.radians(g.lat))).ravel()[j]
    ours = usual = d_ours = d_usual = 0.0
    i0, j0 = int(round((72.75 - g.lat[0, 0]) / .5)), int(round((g.lon[0, 0] + 25.75) / .5))
    for k in range(45):
        d = datetime(2026, 11, 7, tzinfo=UTC) + timedelta(days=k)
        a, b = np.searchsorted(r[:, 0], [d.timestamp(), d.timestamp() + 86400])
        at = r[a:b, 1:]
        x = d.timetuple().tm_yday / 365.25 * 24 - .5
        n = int(np.floor(x)) % 24
        F, C = (a[n, i0:i0 + 86, j0:j0 + 152].ravel()[j] for a in (freq, clim))
        row, col = ((g.lat[0, 0] + .25 - at[:, 0]) / .5).astype(int), ((at[:, 1] - g.lon[0, 0] + .25) / .5).astype(int)
        ok = (row >= 0) & (row < 86) & (col >= 0) & (col < 152)
        m = np.zeros(g.lat.size)
        np.add.at(m, row[ok] * 152 + col[ok], 1)
        ours += m[j].sum()
        usual += (C * area).sum()
        d_ours += struck(g.lat, g.lon, at, CH.KM).ravel()[j].sum()
        d_usual += F.sum()
    p = d_ours / d_usual
    print('  days with lightning: ours', int(d_ours), 'usual', int(d_usual), '| strikes', int(ours), 'usual', int(usual))
    return ours / usual, p


def notes():
    put(cal_note='set against the strikes recorded from 7 November to 21 December 2026, and by season against thunder reports from about 1,000 airports',
        checked=('It learned from 434 days of recorded lightning between 2021 and 2025, and was tested on each year with that year left out: a place '
                 'that was struck ranked above one that was not 97 times in 100. Past forecasts for 7 November to 21 December 2026 were then set against the '
                 'strikes that came. Where a 3-hourly map said 14%, lightning came within 25 miles 15% of the time; where it said 38%, 32%. Where a '
                 'whole-day map said 21%, it came on 24% of the days; where it said 79%, on 71%. The first day is the surest, and the '
                 'fourth is still of use. In those weeks it said too little for the coasts of Norway and the North Sea and too much for the Atlantic west '
                 'of Ireland. Over the UK and Ireland the map is the UK run\'s own, which did better there. For the rest of the year it leans on five years '
                 'of thunder reports from airports: between 0.93 and 1.16 times what they saw in every month. Hail and wind follow published studies, '
                 'because no open record of them covers Europe.'))


if __name__ == '__main__':
    {'nets': nets, 'cal_table': cal_table, 'struck': struck_again, 'cal': cal, 'day': day, 'seen': seen, 'air': air, 'seasons': seasons, 'rest': rest, 'notes': notes}[sys.argv[1]]()
