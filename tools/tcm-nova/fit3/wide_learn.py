"""The storm index of Europe, the Atlantic and North Africa, learned from the 434 days of wide_data/ (docs/EUROPE.md): boosted trees and two
small networks, into nova/europe/storm_index.npz.

    python -u wide_learn.py learn [YEAR]        -> OUT/{trees,net0,net1,scale}.npz; with a year, that year is left out and scored. Goes on where it stopped
    python wide_learn.py ship                   -> nova/europe/storm_index.npz

The record says of a day whether lightning was seen in a cell, not when, and there are four times of it: each time has a score s, p = sig(s), and the
day P = 1 - prod(1 - p) is what is held against the record. Trees are grown level by level from histograms, in numba (six hours in all on 6 cores).
"""
import gc
import os
import sys
import time
from datetime import date, timedelta
from pathlib import Path

import numba as nb
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE)]
D = Path(os.environ.get('WIDE_DATA', 'D:/TCM-NOVA/wide'))
OUT = Path(os.environ.get('WIDE_LEARN', D / 'learn4'))

BINS = 128


def edges_of(X, k=400_000, seed=0):
    r = np.random.default_rng(seed)
    f = X.reshape(-1, X.shape[-1])
    s = f[r.integers(0, len(f), k)]
    out = np.empty((X.shape[-1], BINS - 1), np.float32)
    q = np.linspace(0, 1, BINS + 1)[1:-1]
    # the ends of a feature matter most here: storms sit in the tails, so finer steps there
    q = np.unique(np.concatenate([q, 1 - np.geomspace(1e-4, .02, 12), np.geomspace(1e-4, .02, 12)]))
    q = q[np.round(np.linspace(0, len(q) - 1, BINS - 1)).astype(int)]
    for j in range(X.shape[-1]):
        out[j] = np.quantile(s[:, j], q)
    return out


@nb.njit(parallel=True, cache=True)
def binned(X, E):
    n, F = X.shape
    B = np.empty((F, n), np.uint8)
    for j in nb.prange(F):
        e = E[j]
        for i in range(n):
            x = X[i, j]
            lo, hi = 0, e.size
            while lo < hi:
                m = (lo + hi) >> 1
                if e[m] < x:
                    lo = m + 1
                else:
                    hi = m
            B[j, i] = lo
    return B


@nb.njit(parallel=True, cache=True)
def grads(S, y, w, g, h):
    n, T = S.shape
    tot = 0.0
    for i in nb.prange(n):
        Q = 1.0
        p = np.empty(T)
        for t in range(T):
            p[t] = 1.0 / (1.0 + np.exp(-S[i, t]))
            Q *= 1.0 - p[t]
        Q = min(max(Q, 1e-9), 1 - 1e-9)
        r = Q / (1 - Q)
        for t in range(T):
            g[i, t] = w[i] * (-r * p[t] if y[i] > 0 else p[t])
            h[i, t] = w[i] * p[t] * p[t] * r + 1e-12
        tot += w[i] * (-np.log(1 - Q) if y[i] > 0 else -np.log(Q))
    return tot


@nb.njit(parallel=True, cache=True)
def hists(B, feats, node, rows, g, h, nodes):
    F = feats.size
    H = np.zeros((F, nodes, BINS, 2), np.float64)
    for k in nb.prange(F):
        b = B[feats[k]]
        Hk = H[k]
        for q in range(rows.size):
            i = rows[q]
            m = node[i]
            if m >= 0:
                Hk[m, b[i], 0] += g[i]
                Hk[m, b[i], 1] += h[i]
    return H


@nb.njit(parallel=True, cache=True)
def best(H, lam, minh):
    F, M, nb_, _ = H.shape
    gain = np.full((M, F), -1.0)
    cut = np.zeros((M, F), np.int64)
    for k in nb.prange(F):
        for m in range(M):
            G = H[k, m, :, 0].sum()
            Hh = H[k, m, :, 1].sum()
            if Hh < 2 * minh:
                continue
            base = G * G / (Hh + lam)
            a = c = 0.0
            for b in range(nb_ - 1):
                a += H[k, m, b, 0]
                c += H[k, m, b, 1]
                if c < minh or Hh - c < minh:
                    continue
                v = a * a / (c + lam) + (G - a) ** 2 / (Hh - c + lam) - base
                if v > gain[m, k]:
                    gain[m, k], cut[m, k] = v, b
    return gain, cut


@nb.njit(parallel=True, cache=True)
def push(B, node, f, c, live):
    for i in nb.prange(node.size):
        m = node[i]
        if m >= 0:
            if f[m] < 0:
                node[i] = 2 * m
            else:
                node[i] = 2 * m + (1 if B[f[m], i] > c[m] else 0)


@nb.njit(parallel=True, cache=True)
def add(S, node, v):
    for i in nb.prange(node.size):
        S[i] += v[node[i]]


@nb.njit(parallel=True, cache=True)
def score(X, F, C, V, base, depth):
    """X (n, features) raw; F, C (trees, nodes of a heap) the feature (-1: go left) and the value it is compared with; V (trees, leaves)."""
    out = np.empty(X.shape[0], np.float32)
    for i in nb.prange(X.shape[0]):
        s = base
        for t in range(F.shape[0]):
            m = 0
            for d in range(depth):
                k = (1 << d) - 1 + m
                f = F[t, k]
                m = 2 * m + (1 if f >= 0 and X[i, f] > C[t, k] else 0)
            s += V[t, m]
        out[i] = s
    return out


class Trees:
    def __init__(s, trees=300, depth=6, lr=.08, lam=5.0, minh=5.0, cols=.5, rows=.6, seed=0, base=-5.0):
        s.__dict__.update(n=trees, depth=depth, lr=lr, lam=lam, minh=minh, cols=cols, rows=rows, seed=seed, base=base)

    def fit(s, X, y, w, B=None, E=None, day=None, test=None, every=50, log=print):
        """day: rows of one day are drawn together. test: (X, y, w) watched on the way."""
        t0 = time.time()
        n, T, F = X.shape
        s.E = edges_of(X) if E is None else E
        B = binned(X.reshape(-1, F), s.E) if B is None else B
        r = np.random.default_rng(s.seed)
        w = (w / w.mean()).astype(np.float64)
        S = np.full((n, T), s.base, np.float64)
        g, h = np.empty((n, T)), np.empty((n, T))
        heap = (1 << s.depth) - 1
        s.F, s.C, s.V = np.full((s.n, heap), -1, np.int32), np.zeros((s.n, heap), np.float32), np.zeros((s.n, 1 << s.depth), np.float32)
        u, d = np.unique(np.arange(n) if day is None else day, return_inverse=True)
        St = None
        for k in range(s.n):
            tot = grads(S, y, w, g, h)
            pick = (r.random(len(u)) < s.rows)[d]
            rows = np.flatnonzero(np.repeat(pick, T))
            node = np.zeros(n * T, np.int32)
            feats = np.sort(r.choice(F, max(1, int(round(F * s.cols))), replace=False))
            gf, hf = g.ravel(), h.ravel()
            for dpt in range(s.depth):
                M = 1 << dpt
                H = hists(B, feats, node, rows, gf, hf, M)
                gain, cut = best(H, s.lam, s.minh)
                j = gain.argmax(1)
                f = np.where(gain[np.arange(M), j] > 1e-9, feats[j], -1).astype(np.int32)
                c = cut[np.arange(M), j].astype(np.int32)
                at = np.arange(M) + M - 1
                s.F[k, at] = f
                s.C[k, at] = np.where(f >= 0, s.E[f, np.minimum(c, BINS - 2)], 0)
                push(B, node, f, c, M)
            L = 1 << s.depth
            G = np.bincount(node[rows], gf[rows], L)
            Hh = np.bincount(node[rows], hf[rows], L)
            v = -s.lr * G / (Hh + s.lam)
            s.V[k] = np.clip(v, -1, 1)
            add(S.reshape(-1), node, s.V[k].astype(np.float64))
            if test is not None:
                if St is None:
                    St = np.full(test[0].shape[0] * T, s.base, np.float32)
                St += score(test[0].reshape(-1, F), s.F[k:k + 1], s.C[k:k + 1], s.V[k:k + 1], 0.0, s.depth)
            if (k + 1) % every == 0:
                m = f'tree {k + 1} {time.time() - t0:.0f} s, loss {tot / n:.5f}'
                if test is not None:
                    Q = np.clip(np.prod(1 - 1 / (1 + np.exp(-St.reshape(-1, T))), 1), 1e-7, 1 - 1e-7)
                    tw = test[2] / test[2].sum()
                    m += f', on what it has not seen {-(tw * np.where(test[1] > 0, np.log(1 - Q), np.log(Q))).sum():.5f}'
                log(m, flush=True)
        return s

    def logit(s, X):
        return score(X.reshape(-1, X.shape[-1]).astype(np.float32), s.F, s.C, s.V, s.base, s.depth).reshape(X.shape[:-1])


def rows(names):
    """The learning set (wide_data/feat_wide.py): the numbers `names` of every cell and day at its four times, whether it was struck, its weight, its day."""
    q = np.load(D / 'wide_y.npz')
    ix = [[str(n) for n in q['names']].index(n) for n in names]
    M = np.load(D / 'wide_X.npy', mmap_mode='r')
    X = np.empty(M.shape[:2] + (len(ix),), 'f4')
    for i in range(0, len(M), 50000):
        X[i:i + 50000] = np.asarray(M[i:i + 50000])[..., ix]
    k = list(names).index('lfc_z')
    X[..., k] = np.nan_to_num(X[..., k], nan=8000.)
    return np.nan_to_num(X, copy=False), (q['Y'] > 0).astype('f4'), q['W'].astype('f4'), q['D']


def day_of(s):
    return np.clip(1 - np.prod(1 - 1 / (1 + np.exp(-s)), -1), 1e-7, 1 - 1e-7)


def tell(what, s, y, w):
    """Ranking, and the skill against always saying the average: of squares and of logarithms."""
    p, w = day_of(s), w / w.sum()
    m = (w * y).sum()
    o = np.argsort(p)
    n = np.cumsum((w * (1 - y))[o])
    rank = ((w * y)[o] * n).sum() / (m * n[-1])
    log = -(w * np.where(y > 0, np.log(p), np.log(1 - p))).sum() / -(m * np.log(m) + (1 - m) * np.log(1 - m))
    print(f'{what}: ranking {rank:.4f}, skill {1 - (w * (p - y) ** 2).sum() / (m * (1 - m)):.3f}, by logarithms {1 - log:.3f}', flush=True)


def learn(year=None):
    from stage1_fit import Net
    from nova.europe import index as IX
    names, out = list(IX.NAMES), OUT if year is None else OUT.with_name(f'{OUT.name}-{int(year)}')
    out.mkdir(parents=True, exist_ok=True)
    X, y, w, day = rows(names)
    held = np.zeros(len(y), bool) if year is None else np.array([(date(2010, 1, 1) + timedelta(int(k))).year == int(year) for k in day])
    X_held = X[held]
    X, y_, w_, day_ = (X, y, w, day) if year is None else (X[~held], y[~held], w[~held], day[~held])
    if not (out / 'trees.npz').exists():
        t = Trees(trees=320, depth=6, lr=.09, seed=0).fit(X, y_, w_, day=day_, every=80)
        np.savez(out / 'trees.npz', F=t.F, C=t.C, V=t.V, base=t.base, depth=t.depth, names=names)
        gc.collect()
    z = np.load(out / 'trees.npz')
    parts = [2 * score(X_held.reshape(-1, len(names)), z['F'], z['C'], z['V'], float(z['base']), int(z['depth'])).reshape(X_held.shape[:2])] if held.any() else []
    Z = IX.transform(X, names)
    del X
    s = Z.reshape(-1, Z.shape[-1])[::29]
    lo, hi, mean, std = np.percentile(s, .05, axis=0), np.percentile(s, 99.95, axis=0), s.mean(0), s.std(0) + 1e-6
    np.savez(out / 'scale.npz', names=names, lo=lo, hi=hi, mean=mean, std=std)
    even = lambda Z: ((np.clip(Z, lo, hi) - mean) / std).astype('f4')                                 # noqa: E731
    Z = even(Z)
    for j, h in enumerate((64, 48)):
        f = out / f'net{j}.npz'
        if not f.exists():
            n = Net(Z.shape[-1], (h,), seed=10 * j).fit(Z, y_, w_, ep=8, bs=8192, seed=j)
            np.savez(f, W0=n.W[0], W1=n.W[1], b0=n.b[0], b1=n.b[1])
            print('network', j, flush=True)
        if held.any():
            q = np.load(f)
            parts.append((np.tanh(even(IX.transform(X_held, names)) @ q['W0'] + q['b0']) @ q['W1'] + q['b1'])[..., 0])
    if held.any():
        for what, s in (('trees', parts[0] / 2), ('networks', (parts[1] + parts[2]) / 2), ('all', sum(parts) / 4)):
            tell(f'{what} on {int(year)}', s, y[held], w[held])


def ship():
    from nova.europe import index as IX
    t, s = np.load(OUT / 'trees.npz'), np.load(OUT / 'scale.npz')
    if not [str(n) for n in t['names']] == [str(n) for n in s['names']] == list(IX.NAMES):
        raise SystemExit('learned from other numbers than the engine makes')
    o = {'names': np.array(IX.NAMES), 'F': t['F'].astype('i2'), 'C': t['C'].astype('f4'), 'V': t['V'].astype('f4'), 'base': np.float32(t['base']), 'nets': 2,
         **{k: s[k].astype('f4') for k in ('lo', 'hi', 'mean', 'std')}}
    for j in (0, 1):
        n = np.load(OUT / f'net{j}.npz')
        o.update({f'W{j}': n['W0'].astype('f4'), f'b{j}': n['b0'].astype('f4'), f'v{j}': n['W1'][:, 0].astype('f4'), f'c{j}': np.float32(n['b1'][0])})
    np.savez_compressed(IX.LEARNED, **o)
    print(IX.LEARNED, IX.LEARNED.stat().st_size // 1000, 'kB')


if __name__ == '__main__':
    {'learn': learn, 'ship': ship}[sys.argv[1]](*sys.argv[2:])
