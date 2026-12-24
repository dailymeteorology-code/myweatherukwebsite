"""Rain or snow: what airports reported against what the models had said. Prints the numbers of `RULES` and `ICE` in frost/physics.py.

    python rain_or_snow.py ifs      ECMWF's rule (used for the German and Met Office global models too), and freezing rain
    python rain_or_snow.py gfs      GFS's rule, and that of its ensemble (whose snow is a yes or no)
    python rain_or_snow.py ukv      the UKV's, at British and Irish airports

Every score is on days left out of the fit. Sleet counts as half snow. "Near 0 C" is a wet bulb of -1.5 to 2.5 C at the real ground.
A lower number is better: the mean square of the error of the chance."""
from __future__ import annotations

import json
import sys
from datetime import datetime
from pathlib import Path

import numpy as np
from pyproj import Transformer
from scipy import ndimage

from reports import DAY0, FIT

TOOLS = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(TOOLS / 'tcm-frost'), str(TOOLS / 'tcm-nova'), str(TOOLS / 'tcm-nova' / 'fit3')]
from europe_fit import logistic                                    # noqa: E402
from frost.grid import isles, nova_static                          # noqa: E402
from frost.physics import Z850, phase, rh_from, wet_bulb           # noqa: E402


def sig(x):
    return 1 / (1 + np.exp(-np.clip(x, -30, 30)))


def odds(p):
    return np.log((p + .03) / (1.03 - p))


def ground(la, lo, z, cells):
    """The airports' heights, the model's own ground there (the real heights smoothed), and how near the sea is."""
    S = nova_static()
    h = S['h'].astype(float)
    x, y = Transformer.from_crs(4326, 3035, always_xy=True).transform(lo, la)
    j, i = np.clip(np.rint((x - 2400000) / 10000), 0, 509).astype(int), np.clip(np.rint((y - 1300000) / 10000), 0, 419).astype(int)
    return np.where(np.isfinite(z), z, h[i, j]), ndimage.gaussian_filter(h, cells)[i, j], np.exp(-np.clip(S['coast'][i, j].astype(float), 0, None) / 60)


def carry(t2, td, t8, z, zc):
    """Temperature and dew point at the real ground."""
    g = np.clip((t2 - t8) / np.maximum((Z850 - zc) / 1000, .3), 3, 9.8)
    t = t2 - g * (z - zc) / 1000
    return t, np.minimum(td - g * (z - zc) / 1000, t)


class Test:
    """Fits snow and rain on four fifths of the days and scores the chance on the last, five times over."""

    def __init__(self, kind, tw, fold, home):
        self.froz, self.snow, self.rain = (kind == 3) + .5 * (kind == 2.), (kind == 3) * 1., ((kind == 1) | (kind == 4)) * 1.
        self.count, self.near, self.fold, self.home = kind < 4, (tw > -1.5) & (tw < 2.5), fold, home

    def show(self, name, p):
        e, n = lambda m: ((p[m] - self.froz[m]) ** 2).mean(), self.count                           # noqa: E731
        k, h = n & self.near, n & self.home
        print(f'{name:44s} all {e(n):.4f}, near 0 C {e(k):.4f} (said {p[k].mean():.3f}, came {self.froz[k].mean():.3f})'
              f' | British Isles all {e(h):.4f}, near 0 C {e(h & k):.4f} (said {p[h & k].mean():.3f}, came {self.froz[h & k].mean():.3f})')

    def fit(self, name, *x):
        A, n = np.stack([np.ones(len(self.snow)), *x], 1), self.count
        q = np.empty(len(A))
        for f in np.unique(self.fold):
            a, b = n & (self.fold != f), self.fold == f
            q[b] = .5 * (sig(A[b] @ logistic(A[a], self.snow[a])) + 1 - sig(A[b] @ logistic(A[a], self.rain[a])))
        self.show(name, np.clip(q, 0, 1))
        print('    snow', np.round(logistic(A[n], self.snow[n]), 3).tolist(), '\n    rain', np.round(logistic(A[n], self.rain[n]), 3).tolist())
        return q


def ifs():
    E, U = json.load(open(FIT / 'stations.json')), np.load(FIT / 'uk.npz')
    la, lo = np.concatenate([[s[1] for s in E], U['lat']]).astype(float), np.concatenate([[s[2] for s in E], U['lon']]).astype(float)
    z = np.concatenate([[np.nan if s[3] is None else float(s[3]) for s in E], np.full(len(U['lat']), np.nan)])
    z, zc, sea = ground(la, lo, z, 1.2)
    X = np.load(FIT / 'ifs_rows.npy')
    X = X[X[:, 6] >= .1]
    t, s, k, _, _, _, tp, sf, t2, td, t8, t9, _ = X.T
    s = s.astype(int)
    tf, tdf = carry(t2, td, t8, z[s], zc[s])
    tw, own = wet_bulb(tf, rh_from(tf, tdf)), np.clip(sf / tp, 0, 1)
    home = isles(la, lo)[s]
    T = Test(k, tw, (t // 86400).astype(int) // 2 % 5, home > 0)
    print(len(k), 'reports with rain or snow in the IFS; kinds', np.bincount(k.astype(int)))
    T.show('FROST 1: its own share, moved by the height', np.clip(own + phase(tw) - phase(wet_bulb(t2, rh_from(t2, td))), 0, 1))
    q = T.fit('ifs', odds(own), tw, t8, np.log(tp), tf - tdf, sea[s], home)
    print('    said -> came', ', '.join(f'{q[m].mean():.2f} -> {T.froz[m].mean():.2f}' for m in
                                        (T.count & (q >= a) & (q < b) for a, b in zip((0, .05, .15, .3, .5, .7, .85, .95), (.05, .15, .3, .5, .7, .85, .95, 1.01)))))
    # freezing rain, where the ground is under 1.5 C: 1, log(1 - own share), frost, warmth at the ground, warmth and frost at 850 hPa, log rain
    cold, y, up = tf < 1.5, (k == 4) * 1., lambda a: np.clip(a, 0, None)
    A = np.stack([np.ones(len(k)), np.log(np.clip(1 - own, .01, 1)), np.minimum(tf, 0), up(tf), up(t8), np.minimum(t8, 0), np.log(tp)], 1)[cold]
    y, f, p = y[cold], T.fold[cold], np.empty(cold.sum())
    for g in range(5):
        p[f == g] = sig(A[f == g] @ logistic(A[f != g], y[f != g]))
    r = np.empty(len(p))
    r[np.argsort(p)] = np.arange(len(p))
    print(f'freezing rain: {int(y.sum())} reports of {len(y)}; ranking {(r[y > 0].mean() - (y.sum() - 1) / 2) / (y.size - y.sum()):.3f}, skill '
          f'{1 - ((p - y) ** 2).mean() / y.var():.3f}\n    ICE', np.round(logistic(A, y), 3).tolist())


def gfs():
    from said import GFS
    E = json.load(open(FIT / 'stations.json'))
    la, lo = (np.array([s[n] for s in E], float) for n in (1, 2))
    z, zc, sea = ground(la, lo, np.array([np.nan if s[3] is None else float(s[3]) for s in E]), 2.5)
    X = np.load(FIT / 'gfs_rows.npy').astype(float)
    G = {n: X[:, 8 + q] for q, n in enumerate(GFS)}
    mm = G['pr'] * (3600 if np.nanmax(G['pr']) < 1 else 1)
    ok = (mm >= .05) & np.all(np.isfinite([G['t2'], G['d2'], G['t850']]), 0)
    day, s, k, own, mm, yes = X[ok, 0], X[ok, 2].astype(int), X[ok, 3], X[ok, 7], mm[ok], np.clip(G['csnow'][ok], 0, 1)
    t2, td, t8 = (G[n][ok] - 273.15 for n in ('t2', 'd2', 't850'))
    tf, tdf = carry(t2, np.minimum(td, t2), t8, z[s], zc[s])
    tw, twc = wet_bulb(tf, rh_from(tf, tdf)), wet_bulb(t2, rh_from(t2, np.minimum(td, t2)))
    home, share = isles(la, lo)[s], np.where(np.isfinite(own), own, .5)
    T = Test(k, tw, (day // 8).astype(int) % 5, home > 0)
    print(len(k), 'reports with rain or snow in GFS; kinds', np.bincount(k.astype(int)))
    T.show('FROST 1 on GFS: its percentage, moved', np.clip(np.where(np.isfinite(own), own, phase(twc)) + phase(tw) - phase(twc), 0, 1))
    T.show('FROST 1 on the ensemble: its yes or no, moved', np.clip(yes + phase(tw) - phase(twc), 0, 1))
    for name, o in (('gfs', share), ('gefs', yes)):
        T.fit(name, odds(o), tw, t8, np.log(mm * 3), tf - tdf, sea[s], home)


def ukv():
    U, rows = np.load(FIT / 'uk.npz'), []
    for f in sorted((FIT / 'ukv').glob('20*.npz')):
        if '.part' in f.name:
            continue
        vt = datetime.strptime(f.stem, '%Y%m%d%H')
        pr, sr, t2, d2, _ = np.load(f)['v']
        t = (vt - DAY0).total_seconds() / 60
        on = (np.abs(U['min'] - t) <= 45) & (U['kind'] > 0) & (U['kind'] < 4)
        s, c = U['st'][on], 3.6e6 if np.nanmax(pr) < .01 else 1.
        w, q = pr[:, s] * c, sr[:, s] * c
        m = np.isfinite(w) & (w > .05)                   # the cells about the airport where something falls
        n, W, Q = m.sum(0), np.where(m, w, 0).sum(0), np.where(m, q, 0).sum(0)
        rows.append(np.column_stack([np.full(len(s), vt.timestamp()), U['kind'][on], np.where(n > 0, W / np.maximum(n, 1), np.nan), Q / np.maximum(W, 1e-9),
                                     np.nanmean(t2[:, s], 0) - 273.15, np.nanmean(d2[:, s], 0) - 273.15]))
    X = np.concatenate(rows)
    X = X[np.isfinite(X).all(1)]
    t, k, mm, own, t2, d2 = X.T
    tw = wet_bulb(t2, rh_from(t2, np.minimum(d2, t2)))
    T = Test(k, tw, (t // 172800).astype(int) % 5, np.ones(len(k), bool))
    print(len(k), 'reports with rain or snow in the UKV; kinds', np.bincount(k.astype(int)))
    T.show('FROST 1: its own share', own)
    T.fit('ukv: own share, wet bulb, log(mm/h + .05), dryness', odds(own), tw, np.log(mm + .05), t2 - d2)


if __name__ == '__main__':
    {'ifs': ifs, 'gfs': gfs, 'ukv': ukv}[sys.argv[1]]()
