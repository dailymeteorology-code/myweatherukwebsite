"""How the rain of several maps moves, and a map of it carried along that (26 Dec 2026, for the weather radar in MWUK's first
hours: mdata/ahead.py).

`motion` compares the maps square by square (about 250 km wide): of all the ways its rain could have moved from one map to
the next, the one at which the two are most alike. Two things in which that differs from the usual way, both measured on
the radar's rain of 40 days of 2026, carried on from its image of one time and set against its own images 1 1/4 to 4 1/4
hours later:
  * alike is judged at each shift on the ground the two squares then share, by that ground's own mean and spread. With
    squares that only fade towards their edges a small move always looks likelier than it is: showers came out 5 to 20 %
    too slow and wide rain up to half. In hits at 1 mm/h that is worth 2 to 7 %;
  * a square's own move counts over some 50 km of it for a map carried an hour, over 120 km for one carried four, where the
    fine of it no longer holds (`WIDE`). One smooth field over 200 km has 4 % fewer hits at 0.1 mm/h an hour on and 6 to 9 %
    fewer at 1 mm/h.
"""
from __future__ import annotations

import numpy as np

CELL = 4.0                     # km: the maps are compared on cells of this size (an hour or less apart; wider for longer)
SQUARE, STEP = 64, 24          # the squares: how wide and how far apart, in such cells, for maps half an hour apart
FASTEST = 145.0                # km/h: no faster move is looked for
WIDE = (50.0, 120.0)           # km: over how much a square's own move counts, for a map carried an hour or less, and four or more
EVERY = 8                      # the field is kept at every so many of those cells
LEAST = 0.3                    # squares less alike than this at their best say nothing (1: the same)
ODD = 30.0                     # km/h: nor does one that moves by so much another way than those about it


def _coarse(r, k):
    """Rain on cells k times as wide, as its log; dry where there is none or it is not seen."""
    ny, nx = r.shape
    b = r[:ny // k * k, :nx // k * k].reshape(ny // k, k, nx // k, k)
    ok = np.isfinite(b)
    return (np.where(ok, np.log1p(10 * np.minimum(np.nan_to_num(b), 20)), 0).sum((1, 3)) / np.maximum(ok.sum((1, 3)), 1)).astype(np.float32)


def _squares(logs, pairs, n, step, far):
    """[(row, column, down, across, weight)]: for each square with rain in it the shift, in cells, at which the maps of each
    pair are most alike, all the pairs together."""
    from scipy.fft import irfft2, rfft2
    m, pad = 2 * n, n // 2
    logs = [np.pad(a, pad) for a in logs]
    ny, nx = (s - 2 * pad for s in logs[0].shape)
    w = np.hanning(n + 2)[1:-1]
    W = np.outer(w, w).astype(np.float32)
    mid = slice(m // 2 - far, m // 2 + far + 1)
    back = lambda F: np.fft.fftshift(irfft2(F, (m, m)), axes=(-2, -1))[..., mid, mid]           # noqa: E731
    f0 = rfft2(W, (m, m))
    share = np.maximum(back(f0 * np.conj(f0)), 1e-3)                   # how much of the two squares lies over one another, by the shift

    def top(a, o, b):                                                  # the top of the curve through three
        return 0.5 * (a - b) / min(a - 2 * o + b, -1e-6)
    out = []
    for j in range(0, ny + 1, step):
        for i in range(0, nx + 1, step):
            T = np.stack([a[j:j + n, i:i + n] for a in logs])
            if T.shape[1:] != (n, n) or T.max() <= 0:
                continue
            wet = float((T > 0.5).mean())
            if wet < 0.01:
                continue
            F, G = rfft2(T * W, (m, m)), rfft2(T * T * W, (m, m))
            num = den = 0
            for a, b in pairs:
                ab, a1, b1, a2, b2 = back(np.stack([F[b] * np.conj(F[a]), f0 * np.conj(F[a]), F[b] * np.conj(f0), f0 * np.conj(G[a]), G[b] * np.conj(f0)]))
                num = num + ab - a1 * b1 / share
                den = den + np.sqrt(np.maximum(a2 - a1 * a1 / share, 0) * np.maximum(b2 - b1 * b1 / share, 0))
            c = num / np.maximum(den, 1e-3 * np.max(den) + 1e-6)
            y, x = np.unravel_index(int(np.argmax(c)), c.shape)
            q = float(c[y, x])
            if q < LEAST or min(y, x) == 0 or max(y, x) == 2 * far:
                continue
            out.append((j, i, y - far + top(c[y - 1, x], c[y, x], c[y + 1, x]), x - far + top(c[y, x - 1], c[y, x], c[y, x + 1]), q * q * min(wet, 0.2)))
    return np.array(out), (ny, nx)


def motion(maps, at, km=2.0):
    """How the rain of these maps moves: cells of theirs down and across in an hour, for a map carried an hour or less and for
    one carried four or more: (2, 2, rows, columns), at every EVERY-th of the wider cells it is found on. None where there
    is too little rain to tell. `maps`: rain (NaN where it is not seen) at the times `at` (hours), `km` their cells."""
    gap = min(b - a for a in at for b in at if b - a > 1e-6) if len(set(at)) > 1 else None
    if gap is None:
        return None
    gap = min((b - a for a in at for b in at if b - a >= max(gap, 0.5) - 1e-6), default=gap)      # half an hour apart where there are such
    pairs = [(i, j) for i, a in enumerate(at) for j, b in enumerate(at) if abs(b - a - gap) < 1e-6]
    k = max(1, int(round(CELL * max(1.0, gap / 1.0) / km))) if gap > 1 else max(1, int(round(CELL / km)))
    cell = k * km
    far = int(np.ceil(FASTEST * gap / cell))
    n = max(SQUARE, int(np.ceil(2.7 * far / 16)) * 16)
    g, (ny, nx) = _squares([_coarse(r, k) for r in maps], pairs, n, STEP * n // SQUARE, far)
    if not len(g):
        return None
    v = g[:, 2:4] * cell / gap                                         # km/h
    d2 = ((g[:, None, :2] - g[None, :, :2]) ** 2).sum(-1) * cell * cell
    near = np.exp(-d2 / (2 * (0.56 * n * cell) ** 2)) * g[None, :, 4]
    ok = np.hypot(*(v - near @ v / near.sum(1, keepdims=True)).T) < ODD
    whole = np.average(v, axis=0, weights=g[:, 4])
    if ok.any():
        g, v = g[ok], v[ok]
    jj, ii = np.meshgrid(np.arange(0, ny, EVERY), np.arange(0, nx, EVERY), indexing='ij')
    r2 = ((jj[..., None] - g[:, 0]) ** 2 + (ii[..., None] - g[:, 1]) ** 2) * cell * cell
    out = np.zeros((2, 2) + jj.shape, np.float32)
    for q, wide in enumerate(WIDE):
        w = np.exp(-r2 / (2 * (wide * n * cell / 256) ** 2)) * g[:, 4]
        base = 0.05 * g[:, 4].mean()                                   # far from them all: the mean of all
        for c in (0, 1):
            out[q, c] = ((w * v[:, c]).sum(-1) + base * whole[c]) / (w.sum(-1) + base) / km
    return out, k * EVERY


def _at(moves, y, x, hours):
    """The motion at these places (cells of the map), for a map carried so many hours."""
    from scipy import ndimage
    V, every = moves
    f = np.float32(np.clip((abs(hours) - 1) / 3, 0, 1))
    at = [np.asarray(y, np.float32) / every, np.asarray(x, np.float32) / every]
    return [ndimage.map_coordinates((1 - f) * V[0, c] + f * V[1, c], at, order=1, mode='nearest') for c in (0, 1)]


def field(moves, shape, hours=1.0):
    """The motion at every cell of a map of this shape: cells down and across in an hour."""
    return np.stack(_at(moves, *np.meshgrid(np.arange(shape[0]), np.arange(shape[1]), indexing='ij'), hours))


def _between(n, m, every):
    """(n, m): each of n cells as a mix of the two of m places, `every` cells apart, that it lies between (beyond the last: the last)."""
    p = np.minimum(np.arange(n, dtype=np.float32) / every, m - 1)
    k = np.minimum(p.astype(np.int32), max(m - 2, 0))
    W = np.zeros((n, m), np.float32)
    W[np.arange(n), k] = 1 - (p - k)
    W[np.arange(n), np.minimum(k + 1, m - 1)] += p - k
    return W


def whence(shape, moves, hours):
    """(rows, columns): the cell of a map of this shape whose rain the motion has brought to each cell after so many hours (back:
    less than none). It may lie beyond the map's edges."""
    V, every = moves
    ny, nx = shape
    n = max(int(np.ceil(abs(hours))), 1)
    J, I = np.meshgrid(np.arange(V.shape[2], dtype=np.float32) * every, np.arange(V.shape[3], dtype=np.float32) * every, indexing='ij')
    y, x = J, I                                                        # back along the motion, an hour at a time, from every so many cells
    for _ in range(n):
        v = _at(moves, y, x, hours)
        y, x = y - v[0] * hours / n, x - v[1] * hours / n
    down, along = _between(ny, V.shape[2], every), _between(nx, V.shape[3], every).T
    over = np.arange(ny, dtype=np.float32)[:, None], np.arange(nx, dtype=np.float32)[None]
    return tuple(np.rint(o + down @ (m - c).astype(np.float32) @ along).astype(np.int32) for o, m, c in zip(over, (y, x), (J, I)))


def taken(r, way):
    """A map's rain from those cells (`whence`): NaN where they are not on it."""
    j, i = way
    ny, nx = r.shape
    out = np.full(j.shape, np.nan, np.float32)
    ok = (j >= 0) & (j < ny) & (i >= 0) & (i < nx)
    out[ok] = r[j[ok], i[ok]]
    return out


def carried(r, moves, hours):
    """A map of rain moved on by so many hours (back: less than none): each cell has the rate of the one whose rain the motion
    brings there (none is watered down), NaN where that comes from where the map does not see."""
    return taken(r, whence(r.shape, moves, hours))


def midway(a, b, f, hours, moves):
    """The rain a part f of the way from map a to map b, which are so many hours apart: the first carried on and the second carried back
    to that moment, the nearer in time counting for more; the one alone where the other does not see."""
    if moves is not None:
        a, b = carried(a, moves, f * hours), carried(b, moves, (f - 1) * hours)
    mix = (1 - f) * a + f * b
    return np.where(np.isfinite(mix), mix, np.where(np.isfinite(a), a, b)).astype(np.float32)
