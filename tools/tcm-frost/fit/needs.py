"""What snow needs from the air: the thresholds of frost/air_needs.json.

    python needs.py rows      every airport report in the cold beside the air over it (EUROPE_BIG: GFS on the half-degree lattice, 434 days)
    python needs.py fit       the thresholds: moisture first, the value from which snow is reported 1.2 times as often as in the cold at
                              large; then lift, found the same way. Writes frost/air_needs.json
"""
from __future__ import annotations

import json
import sys
import warnings
from pathlib import Path

import numpy as np

from reports import FIT, METAR, kinds
from said import BIG

TOOLS = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(TOOLS / 'tcm-frost'), str(TOOLS / 'tcm-nova')]
from frost import air as A                                          # noqa: E402
from frost.grid import isles                                        # noqa: E402
from nova.europe import fields as F, ingredients as I               # noqa: E402

warnings.filterwarnings('ignore')
MORE = 1.2                                              # snow this many times as often as in the cold at large
LIFT = (('meeting', 'conv10'), ('warm_adv', 'warm_adv'), ('trough', 'trough'), ('upslope', 'upslope'), ('spin', 'vort850'))


def rows():
    g = dict(np.load(BIG / 'geo_train.npz'))
    lat, lon, S = g['lat'], g['lon'], lambda a: a[..., ::-1, :]
    dy = np.radians(.5) * 6371e3
    dx = (dy * np.cos(np.radians(lat[::-1, :1]))).astype(float)
    c, s = np.cos(g['gamma']), np.sin(g['gamma'])
    gE, gN = S(g['gx'] * c - g['gy'] * s), S(g['gx'] * s + g['gy'] * c)
    E = json.load(open(FIT / 'stations.json'))
    la, lo = (np.array([e[k] for e in E], float) for k in (1, 2))
    fy, fx = (73 - la) / .5, (lo + 26) / .5
    i0, j0 = np.clip(np.floor(fy).astype(int), 0, 85), np.clip(np.floor(fx).astype(int), 0, 151)
    ty, tx, inside = np.clip(fy - i0, 0, 1), np.clip(fx - j0, 0, 1), (fy >= 0) & (fy <= 86) & (fx >= 0) & (fx <= 152)
    sea, home, out, names = np.exp(-np.maximum(np.nan_to_num(g['coast']), 0) / 60), isles(lat, lon), [], None
    level, wind = {v: i for i, v in enumerate(I.LEV)}, {v: i for i, v in enumerate(I.WLEV)}
    for f in sorted(METAR.glob('2*.npz')):
        d, p = f.stem, BIG / 'gfs' / f.name
        if not p.exists() or 5 <= int(d[4:6]) <= 9:
            continue
        z = np.load(f)
        a, k = z['a'], kinds(z['wx'])
        if not len(a):
            continue
        st, t = a[:, 0].astype(int), np.rint(a[:, 1] / 360).astype(int)
        ok = (t < 4) & (np.abs(a[:, 1] - 360 * t) <= 35) & inside[st] & np.isfinite(a[:, 2]) & (a[:, 2] < 4) & (a[:, 2] > -25)
        if ok.sum() < 20:
            continue
        q = np.load(p)
        N, a4 = [str(x) for x in q['names']], q['a']
        G = lambda v: a4[:, N.index(v)]                                                            # noqa: E731
        many = lambda v, levels: np.stack([G(f'{v}{x}') for x in levels])                          # noqa: E731
        m = dict(T=many('t', I.LEV), RH=many('rh', I.LEV), U=many('u', I.WLEV), V=many('v', I.WLEV), t2=G('t2'), d2=np.minimum(G('d2'), G('t2')),
                 skt=G('skt'), u10=G('u10'), v10=G('v10'), ps=G('ps') / 100, mslp=G('mslp') / 100)
        r2 = F.mixing(m['t2'], 100 * np.exp(17.67 * ((m['d2'] - 273.15) / (m['d2'] - 29.65) - (m['t2'] - 273.15) / (m['t2'] - 29.65))), m['ps'])
        M = {'u10': S(m['u10']), 'v10': S(m['v10']), 't850': S(m['T'][level[850]]), 't500': S(m['T'][level[500]]), 'r2': S(r2), 'mslp': S(m['mslp']),
             'r850': S(F.mixing(m['T'][level[850]], m['RH'][level[850]], 850.)), 'f': S(2 * 7.292e-5 * np.sin(np.radians(lat)))}
        for x in (850, 500, 300):
            M[f'u{x}'], M[f'v{x}'] = S(m['U'][wind[x]]), S(m['V'][wind[x]])
        dyn = dict(zip(F.DYN, S(F.dynamics(M, gE, gN, dx, dy))))
        got = A.features(m, dyn, np.broadcast_to(g['h'], m['t2'].shape))
        got['cold'] = A.cold_share(m['t2'] - 273.15, m['d2'] - 273.15, got['t850'], sea, home)
        got.update({x: dyn[x] for x in ('conv10', 'vort850')})
        names = names or list(got)
        V, s_, tt = np.stack([got[x] for x in names]), st[ok], t[ok]
        i, j, y, x = i0[s_], j0[s_], ty[s_], tx[s_]
        v = (V[:, tt, i, j] * (1 - x) + V[:, tt, i, j + 1] * x) * (1 - y) + (V[:, tt, i + 1, j] * (1 - x) + V[:, tt, i + 1, j + 1] * x) * y
        day = int(np.datetime64(f'{d[:4]}-{d[4:6]}-{d[6:]}').astype('datetime64[D]').astype(int))
        out.append(np.column_stack([np.full(ok.sum(), day), tt, s_, k[ok], a[ok, 2], a[ok, 3], v.T]).astype('f4'))
    X = np.concatenate(out)
    np.savez(FIT / 'needs_rows.npz', X=X, names=['day', 'time', 'station', 'kind', 't', 'td'] + names)
    print(X.shape, 'on', len(out), 'days; kinds', np.bincount(X[:, 3].astype(int)))


def crossing(x, snow, base, bins=40):
    """The lowest value beyond which the running share of snow stays above MORE times the base."""
    ok = np.isfinite(x)
    x, snow = x[ok], snow[ok]
    q = np.quantile(x, np.linspace(0, 1, bins + 1))
    s = np.array([snow[(x >= a) & (x <= b)].mean() for a, b in zip(q, q[1:])])
    s, mid = np.convolve(np.pad(s, 1, 'edge'), [.25, .5, .25], 'valid') / base, .5 * (q[1:] + q[:-1])
    low = np.where(s < MORE)[0]
    if not len(low):
        return q[0]
    i = low[-1]
    return np.nan if i == bins - 1 else np.interp(MORE, [s[i], s[i + 1]], [mid[i], mid[i + 1]])


def fit():
    z = np.load(FIT / 'needs_rows.npz')
    X, N = z['X'], [str(x) for x in z['names']]
    c = lambda k: X[:, N.index(k)]                                                                 # noqa: E731
    snow, cold = (c('kind') == 3) | (c('kind') == 2), c('cold') >= .5
    base = snow[cold].mean()
    M = {v: crossing(c(v)[cold], snow[cold], base) for v in ('rh_low', 'rh_growth')}
    L = {n: crossing(c(k)[cold], snow[cold], base) for n, k in LIFT}
    moist = cold & np.logical_and.reduce([c(v) >= t for v, t in M.items()])
    lift = cold & np.logical_or.reduce([c(k) >= L[n] for n, k in LIFT])
    share = lambda m: round(float(snow[m].mean()), 3)                                              # noqa: E731
    out = dict(note=f'Beyond these values airports in Europe report snow at least {MORE} times as often as in the cold in general '
                    f'({int(cold.sum()):,} reports on {len(np.unique(c("day")))} days, October to April 2021-2025, GFS air).',
               moisture={k: round(float(v), 1) for k, v in M.items()}, lift={k: round(float(v), 2) for k, v in L.items()},
               share=dict(cold=round(float(base), 3), moist_lifted=share(moist & lift), moist=share(moist & ~lift), lifted=share(cold & ~moist & lift), neither=share(cold & ~moist & ~lift)))
    quarter = (c('day').astype(int) // 4) % 4
    print('quarter by quarter, moist and lifted against neither:', ', '.join(f'{share(moist & lift & (quarter == f))} against {share(cold & ~moist & ~lift & (quarter == f))}' for f in range(4)))
    (TOOLS / 'tcm-frost' / 'frost' / 'air_needs.json').write_text(json.dumps(out, indent=1) + '\n', encoding='utf-8')
    print(json.dumps(out, indent=1))


if __name__ == '__main__':
    {'rows': rows, 'fit': fit}[sys.argv[1]]()
