"""The two halves of the storm index in compiled form: boosted trees and small networks, asked for a whole map at once, and one of the networks asked
for every member of an ensemble. What they learned is in storm_index.npz (index.py); how, in fit3/wide_learn.py. Beside them the running means
and the half-degree surroundings of an ensemble's rain, member by member."""
from __future__ import annotations

import math

import numpy as np
from numba import njit, prange

BLOCK = 1024                                              # cells at a time: what the machine keeps close at hand
DRY = 1e30                                                # a member without a map there, on the even scale


@njit(parallel=True, cache=True)
def trees(X, F, C, V, base):
    """X (numbers, cells); F, C (trees, nodes of a heap): the number a node looks at and the value it is compared with (one that never splits has
    an endless value); V (trees, leaves). -> the sum of the leaves each cell falls into."""
    K, n = X.shape
    T, depth = F.shape[0], int(round(math.log2(F.shape[1] + 1)))
    out = np.empty(n, np.float32)
    for b in prange((n + BLOCK - 1) // BLOCK):
        lo = b * BLOCK
        w = min(BLOCK, n - lo)
        x = np.empty((w, K), np.float32)
        for k in range(K):
            c = X[k, lo:lo + w]
            for i in range(w):
                x[i, k] = c[i]
        s = np.zeros(w, np.float64)
        for t in range(T):
            f, c, v = F[t], C[t], V[t]
            for i in range(w):
                r = x[i]
                m = 0
                for d in range(depth):
                    k = (1 << d) - 1 + m
                    m = 2 * m + (r[f[k]] > c[k])
                s[i] += v[m]
        for i in range(w):
            out[lo + i] = base + s[i]
    return out


@njit(inline='always', fastmath=True)
def _tanh(x):
    """The hyperbolic tangent as a fraction that the machine works out eight at a time: within 0.0001 of it everywhere."""
    x = min(max(x, np.float32(-4.97)), np.float32(4.97))
    q = x * x
    return x * (np.float32(135135) + q * (np.float32(17325) + q * (np.float32(378) + q))) / (np.float32(135135) + q * (np.float32(62370) + q * (np.float32(3150) + q * np.float32(28))))


@njit(parallel=True, cache=True, fastmath=True)
def network(Z, W, b, v, c):
    """One hidden layer of tanh: Z (numbers, cells) on an even scale, W (numbers, hidden), b (hidden), v (hidden), c. -> (cells)."""
    K, n = Z.shape
    H = W.shape[1]
    out = np.empty(n, np.float32)
    for q in prange((n + BLOCK - 1) // BLOCK):
        lo = q * BLOCK
        m = min(BLOCK, n - lo)
        s = out[lo:lo + m]
        s[:] = np.float32(c)
        a = np.empty(m, np.float32)
        for h in range(H):
            a[:] = b[h]
            for k in range(K):
                w = W[k, h]
                z = Z[k, lo:lo + m]
                for i in range(m):
                    a[i] += w * z[i]
            w = v[h]
            for i in range(m):
                s[i] += w * _tanh(a[i])
    return out


@njit(parallel=True, cache=True, fastmath=True)
def hidden(Z, W, b):
    """What some of the numbers (Z: numbers, cells) bring to the hidden layer: (cells, hidden)."""
    K, n = Z.shape
    H = W.shape[1]
    out = np.empty((n, H), np.float32)
    for i in prange(n):
        a = out[i]
        a[:] = b
        for k in range(K):
            z, w = Z[k, i], W[k]
            for h in range(H):
                a[h] += w[h] * z
    return out


@njit(parallel=True, cache=True)
def rains(R, at, scale):
    """R (members, numbers, cells), mm/h -> the cells `at`, on the networks' scale (lo, hi, mean, std of each number's logarithm); DRY where
    a member has no map."""
    M, K, _ = R.shape
    lo, hi, mean, std = scale
    out = np.empty((M, K, at.size), np.float32)
    for m in prange(M):
        for k in range(K):
            for j in range(at.size):
                r = R[m, k, at[j]]
                if r != r:
                    out[m, k, j] = DRY
                else:
                    x = np.float32(math.log(0.02 + max(r, np.float32(0))))
                    out[m, k, j] = (min(max(x, lo[k]), hi[k]) - mean[k]) / std[k]
    return out


@njit(parallel=True, cache=True, fastmath=True)
def over_members(A, R, W, v, c, tot, cnt):
    """Adds each member's chance to `tot` and one to `cnt`, where it has a map. A (cells, hidden): the pooled air's part of the hidden layer
    (`hidden`); R (members, rain numbers, cells) from `rains`; W (rain numbers, hidden), v (hidden), c: the network. Cells where a member is
    as dry as the member before share its answer: most of the map is dry for all of them."""
    M, K, n = R.shape
    H = A.shape[1]
    for i in prange(n):
        last = np.full(K, np.float32(-DRY), np.float32)
        a = np.empty(H, np.float32)
        p = 0.0
        for m in range(M):
            if R[m, 0, i] > 1e20:
                continue
            same = True
            for k in range(K):
                if R[m, k, i] != last[k]:
                    same = False
            if not same:
                a[:] = A[i]
                for k in range(K):
                    r, w = R[m, k, i], W[k]
                    last[k] = r
                    for h in range(H):
                        a[h] += w[h] * r
                s = np.float32(c)
                for h in range(H):
                    s += v[h] * _tanh(a[h])
                p = 1.0 / (1.0 + math.exp(-s))
            tot[i] += p
            cnt[i] += 1


@njit(parallel=True, cache=True)
def boxes(R, k):
    """A running mean over k by k cells for each map of R (maps, y, x), gaps left out; NaN where the cell itself has no value or fewer than a
    fifth of those round it have (models.smooth, member by member)."""
    M, ny, nx = R.shape
    h = k // 2
    out = np.empty_like(R)
    for m in prange(M):
        s = np.zeros((ny + 1, nx + 1), np.float64)                            # sums of all above and to the left
        c = np.zeros((ny + 1, nx + 1), np.int32)
        for j in range(ny):
            rs, rc = 0.0, 0
            for i in range(nx):
                v = R[m, j, i]
                if v == v:
                    rs += v
                    rc += 1
                s[j + 1, i + 1] = s[j, i + 1] + rs
                c[j + 1, i + 1] = c[j, i + 1] + rc
        for j in range(ny):
            j0, j1 = max(j - h, 0), min(j + h + 1, ny)
            for i in range(nx):
                i0, i1 = max(i - h, 0), min(i + h + 1, nx)
                n = c[j1, i1] - c[j0, i1] - c[j1, i0] + c[j0, i0]
                out[m, j, i] = (s[j1, i1] - s[j0, i1] - s[j1, i0] + s[j0, i0]) / n if R[m, j, i] == R[m, j, i] and n > 0.2 * k * k else np.nan
    return out


@njit(inline='always')
def _between(a, at, wy, wx, nx):
    """Straight between the four values of the map `a` (flat) round a point: at (its lower left one), wy, wx; those missing left out."""
    s = n = 0.0
    for q in range(4):
        w = (wy if q > 1 else 1 - wy) * (wx if q & 1 else 1 - wx)
        if w > 0:
            v = a[at + (nx if q > 1 else 0) + (q & 1)]
            if v == v:
                s += w * v
                n += w
    return s / n if n > 0.3 else np.nan


@njit(parallel=True, cache=True)
def around(R, to_lattice, to_map, shape):
    """What lies round about, as the index learned it from cells of half a degree. R (maps, cells of the map). to_lattice, to_map: (lower left
    neighbour, weights up and right) of every lattice cell on the map and of every map cell on the lattice, -1 where there is none; shape: of the lattice.
    -> (maps, 3, cells): mean of 3 x 3, mean of 5 x 5, most of 3 x 3."""
    M, n = R.shape
    (la, lwy, lwx, lnx), (ma, mwy, mwx) = to_lattice, to_map
    ny, nx = shape
    out = np.empty((M, 3, n), np.float32)
    for m in prange(M):
        a = np.empty(ny * nx, np.float32)
        for i in range(ny * nx):
            a[i] = _between(R[m], la[i], lwy[i], lwx[i], lnx) if la[i] >= 0 else np.nan
        r = np.empty((3, ny * nx), np.float32)
        for j in range(ny):
            for i in range(nx):
                s3 = s5 = 0.0
                n3 = n5 = 0
                top = -np.inf
                for dj in range(-2, 3):
                    y = j + dj
                    if y < 0 or y >= ny:
                        continue
                    for di in range(-2, 3):
                        x = i + di
                        if x < 0 or x >= nx:
                            continue
                        v = a[y * nx + x]
                        if v != v:
                            continue
                        s5 += v
                        n5 += 1
                        if abs(dj) < 2 and abs(di) < 2:
                            s3 += v
                            n3 += 1
                            top = max(top, v)
                k = j * nx + i
                r[0, k] = s3 / n3 if n3 else np.nan
                r[1, k] = s5 / n5 if n5 else np.nan
                r[2, k] = top if n3 else np.nan
        for q in range(3):
            for i in range(n):
                out[m, q, i] = _between(r[q], ma[i], mwy[i], mwx[i], nx) if ma[i] >= 0 and R[m, i] == R[m, i] else np.nan
    return out
