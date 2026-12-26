"""Rain made of several models', measured against the weather radar (MWUK SHORT 23 Dec 2026, MWUK 24 Dec 2026).

Every model rains too lightly over too much ground: at any moment the radar has rain (0.05 mm/h) on about 8 % of
what it sees, the UKV on 11 %, the world's models on 17 to 38 %. A mean or a middle of several is as wide again and
loses the heavy rain, because no two put a band in the same place. So:

  * each model's rates are read as the radar's that come as often (`like_radar`, by a table for each); under the
    lowest it is dry;
  * the models together say where (`where`: the mean of their log rain, each by its share);
  * and the ground is given the rates they have between them, the greatest first (`pooled`): the rain covers as much
    as it does in them on average, and no rate is watered down. On a map as wide as Europe's that is done within
    windows of about 1000 km (`pooled_near`): a downpour over the Alps has no say in how hard it rains over Norway.

A model that does not reach the whole map can count less towards the edge of its own (`places`: a field of 0 to 1 for
each, None for one that counts in full everywhere), so that no edge shows.
"""
from __future__ import annotations

import numpy as np

from .common import njit

RADAR = (0.05, 0.1, 0.2, 0.5, 1.0, 2.0, 4.0, 8.0)          # mm/h: the rates the tables are for
FINE, LOW, HIGH = 4096, 1e-3, 1e3                          # `pooled` counts rates in so many steps (each a third of a hundredth) between these


def like_radar(a, often):
    """A model's rates (mm/h) as the radar's that come as often; `often`: its rates that come as often as RADAR's (a
    shorter table: above its last, that ratio is held). Under the lowest, dry (NaN kept)."""
    at = np.log(often)
    to = np.log(RADAR[:len(at)])
    out = np.where(np.isfinite(a), 0.0, np.nan).astype(np.float32)
    wet = np.nan_to_num(a) >= often[0]
    x = np.log(a[wet])
    out[wet] = np.exp(np.where(x > at[-1], x + to[-1] - at[-1], np.interp(x, at, to)))
    return out


def where(fields, shares, near=0.03, reach=3.0, places=None):
    """Where it rains, by several models together: the mean of their log rain, each by its share (at a place some do
    not reach, of those that do); of two places alike, the one nearer to more rain (`reach` in cells)."""
    from scipy import ndimage
    z = np.zeros(fields[0].shape, np.float32)
    n = np.zeros(fields[0].shape, np.float32)
    for a, s, p in zip(fields, shares, places or [None] * len(fields)):
        s = np.float32(s)
        wet = np.nonzero(a > 0)                            # (no gap is)
        z[wet] += (s if p is None else s * p[wet]) * np.log1p(10.0 * np.minimum(a[wet], 200))
        n += (s if p is None else s * p) * np.isfinite(a)
    z = np.where(n > 0, z / np.maximum(n, 1e-6), 0).astype(np.float32)
    z += np.float32(near) * ndimage.gaussian_filter(z, reach) * (z > 0)
    return z


def pooled(fields, shares, place):
    """Several fields of rain as one: `place` (where) says where, and its ground is given the rates they have between
    them, each counting its share, the greatest first. Dry where `place` is 0; NaN where none of them reaches."""
    got = [np.isfinite(a) for a in fields]
    ok = np.logical_or.reduce(got)
    n = int(ok.sum())
    out = np.where(ok, 0.0, np.nan).astype(np.float32)
    size = [int(g.sum()) for g in got]
    all_ = sum(s for m, s in zip(size, shares) if s > 0 and m)
    # how many cells each step of the rate is to have: a field's count, by its share of all
    step = FINE / np.log(HIGH / LOW)
    cells = np.zeros(FINE)
    for a, m, s in zip(fields, size, shares):
        if s > 0 and m:
            v = a[a > 0]
            cells += np.bincount(np.clip(np.log(v / LOW) * step, 0, FINE - 1).astype(np.int32), minlength=FINE) * (s / all_ * n / m)
    idx = np.flatnonzero(ok & (np.nan_to_num(place) > 0))
    top = min(int(round(cells.sum())), idx.size)
    if top < 1:
        return out
    # the greatest first: the rate that so many cells reach, between the ends of its step
    reach = np.concatenate([[0.0], np.cumsum(cells[::-1])])
    has = np.concatenate([[True], cells[::-1] > 0]) | np.concatenate([cells[::-1] > 0, [False]])      # the ends of the steps that hold any
    rate = LOW * np.exp((FINE - np.arange(FINE + 1)) / step)
    target = np.exp(np.interp(np.arange(top) + 0.5, reach[has], np.log(rate[has])))
    z = place.flat[idx]
    if top < idx.size:
        k = np.argpartition(-z, top - 1)[:top]
        idx, z = idx[k], z[k]
    out.flat[idx[np.argsort(-z, kind='stable')]] = target
    return out


NEAR_LOW, NEAR_HIGH, NEAR_FINE = 0.02, 400.0, 1024         # `pooled_near` counts rates in so many steps between these
NEAR_STEPS, NEAR_TOP = 4096, 9.0                           # and `where` in so many up to this (200 mm/h is 7.6)

if njit:
    @njit(cache=True, nogil=True)
    def _near_kernel(z, A, s, at, W, K, D, low, step):
        """(pooled_near) z where, A (members, rows, columns), s their shares, at each one's row in W (-1: counts in
        full everywhere), K (kinds, rows, columns) how much of a cell is ground of each kind (one row of nothing: all of
        one), D the cells from one window's middle to the next."""
        M, ny, nx = A.shape
        kinds = K.shape[0] if K.shape[1] == ny else 1
        ty, tx = (ny - 1) // D + 2, (nx - 1) // D + 2
        rates = np.zeros((kinds, ty, tx, NEAR_FINE))
        ranks = np.zeros((kinds, ty, tx, NEAR_STEPS))
        out = np.zeros((ny, nx), np.float32)
        lnlow = np.log(low)
        part = np.zeros(M)
        for j in range(ny):
            fy = j / D
            a = int(fy)
            fy -= a
            for i in range(nx):
                fx = i / D
                b = int(fx)
                fx -= b
                all_ = 0.0
                for m in range(M):
                    part[m] = 0.0
                    if A[m, j, i] == A[m, j, i]:
                        part[m] = s[m] if at[m] < 0 else s[m] * W[at[m], j, i]
                        all_ += part[m]
                if all_ <= 1e-6:
                    out[j, i] = np.nan
                    continue
                for h in range(kinds):
                    e = K[h, j, i] if kinds > 1 else 1.0
                    if e <= 0:
                        continue
                    w = (e * (1 - fy) * (1 - fx), e * (1 - fy) * fx, e * fy * (1 - fx), e * fy * fx)
                    for m in range(M):
                        v = A[m, j, i]
                        if part[m] > 0 and v > 0:
                            k = min(max(int((np.log(v) - lnlow) * step), 0), NEAR_FINE - 1)
                            q = part[m] / all_
                            rates[h, a, b, k] += w[0] * q
                            rates[h, a, b + 1, k] += w[1] * q
                            rates[h, a + 1, b, k] += w[2] * q
                            rates[h, a + 1, b + 1, k] += w[3] * q
                    if z[j, i] > 0:
                        k = min(int(z[j, i] * NEAR_STEPS / NEAR_TOP), NEAR_STEPS - 1)
                        ranks[h, a, b, k] += w[0]
                        ranks[h, a, b + 1, k] += w[1]
                        ranks[h, a + 1, b, k] += w[2]
                        ranks[h, a + 1, b + 1, k] += w[3]
        # each window's own table (one for each kind of ground): from a step of `where` to the rate that comes as often there (0: dry)
        table = np.zeros((kinds, ty, tx, NEAR_STEPS), np.float32)
        for h in range(kinds):
            for a in range(ty):
                for b in range(tx):
                    wet = rates[h, a, b].sum()
                    seen, over, k = 0.0, 0.0, NEAR_FINE - 1
                    for q in range(NEAR_STEPS - 1, -1, -1):
                        n = ranks[h, a, b, q]
                        if n <= 0:
                            continue
                        mid = seen + n / 2
                        seen += n
                        if mid > wet:
                            break
                        while k > 0 and over + rates[h, a, b, k] < mid:
                            over += rates[h, a, b, k]
                            k -= 1
                        t = (mid - over) / rates[h, a, b, k] if rates[h, a, b, k] > 0 else 0.5
                        table[h, a, b, q] = np.exp(lnlow + (k + 1 - t) / step)
        # and each cell the mean of the four about it, by how near it is to their middles
        for j in range(ny):
            fy = j / D
            a = int(fy)
            fy -= a
            for i in range(nx):
                if not z[j, i] > 0 or out[j, i] != out[j, i]:
                    continue
                fx = i / D
                b = int(fx)
                fx -= b
                k = min(int(z[j, i] * NEAR_STEPS / NEAR_TOP), NEAR_STEPS - 1)
                p = r = 0.0
                for h in range(kinds):
                    e = K[h, j, i] if kinds > 1 else 1.0
                    if e <= 0:
                        continue
                    for u, v, w in ((a, b, (1 - fy) * (1 - fx)), (a, b + 1, (1 - fy) * fx),
                                    (a + 1, b, fy * (1 - fx)), (a + 1, b + 1, fy * fx)):
                        g = table[h, u, v, k]
                        if g > 0:
                            p += e * w
                            r += e * w * g
                if p >= 0.5:                               # wet in half of them or more
                    out[j, i] = r / p
        return out


def pooled_near(fields, shares, place, cells=100, places=None, kind=None):
    """`pooled` within windows: the rates of the models about a place, not of the whole map. The windows' middles lie
    `cells` apart and each cell is given the mean of the four about it, so none of them shows. `kind`: two kinds of ground
    (how much of each cell is of the second, 0 to 1) counted apart, so that what falls on the one stays there."""
    if not njit:
        return pooled(fields, shares, place)               # no numba: the whole map as one
    at = np.full(len(fields), -1, np.int64)
    some = []
    for k, p in enumerate(places or ()):
        if p is not None:
            at[k] = len(some)
            some.append(p)
    W = np.stack(some).astype(np.float32) if some else np.zeros((1, 1, 1), np.float32)
    K = np.zeros((1, 1, 1), np.float32) if kind is None else np.stack([1 - kind, kind]).astype(np.float32)
    return _near_kernel(np.nan_to_num(place).astype(np.float32), np.stack(fields).astype(np.float32), np.asarray(shares, np.float64),
                        at, W, K, int(cells), NEAR_LOW, NEAR_FINE / np.log(NEAR_HIGH / NEAR_LOW))
