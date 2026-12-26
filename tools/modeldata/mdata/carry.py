"""What falls between two maps of rain (26 Dec 2026, for MWUK's hours on the Location page).

A map of the rate says what falls at its moment. The rain moves on 25 km or more by the next hour's, so the mean of the two
at a place misses a band that passed between them and counts twice one that stood there at either. So the rain is
followed: `motion` finds how far it moved, part of the map by part, and `between` is the mean rate over the time at each
place with the first map carried on and the second carried back, the one passing into the other.

Measured against the radar's hours (its four scans of each) on MWUK's runs of 25 and 26 Dec 2026: of the 2 km cells where the
radar or the forecast had so much, both had it on
                                          0.1 mm   0.5     1      2      4      error
    in an hour:  carried on                  .615    .520   .476   .389   .124    0.377 mm
                 the mean of the two maps    .607    .518   .474   .368   .112    0.383
    in three:    carried on                  .690    .609   .569   .501   .389    1.008
                 the mean of the two maps    .663    .592   .545   .480   .336    1.083
The later map alone is a tenth worse in an hour, and the UKV's own amounts have .582, .477, .416, .290 and .035 where the carried
ones had .608, .517, .475, .387 and .131.
"""
from __future__ import annotations

import numpy as np

WINDOW, APART = 256, 64        # cells: the squares the motion is looked for in, and from one's middle to the next's
MOST = 75                      # and how far it can have moved, on the map as it is coarsened for the time between (`motion`)
FEW = 0.01                     # a square with rain on less of it than this says nothing
DRY = 0.05                     # mm: under this nothing fell


def _coarse(a, k):
    if k == 1:
        return a
    ny, nx = a.shape[0] // k, a.shape[1] // k
    return a[:ny * k, :nx * k].reshape(ny, k, nx, k).mean((1, 3))


def motion(A, B, hours=1):
    """(2, rows, columns): how many cells down and across the rain of map A had moved by map B, `hours` later. From the shift at
    which the two are most alike in squares of WINDOW cells, the clearer ones counting more, drawn smoothly between them.
    Maps further apart are looked at more coarsely, so that rain can have moved in proportion. (The squares fade out at their
    edges, which alone makes less movement look likelier: left in, that came out a tenth short.)"""
    from scipy import ndimage
    ny, nx = A.shape
    k = 1 if hours <= 1.5 else 2 if hours <= 3.5 else 4
    a, b = (ndimage.gaussian_filter(_coarse(np.sqrt(np.nan_to_num(x)).astype(np.float32), k), 2) for x in (A, B))
    n, m = WINDOW, WINDOW // 2
    ys, xs = np.arange(0, a.shape[0] + APART, APART), np.arange(0, a.shape[1] + APART, APART)
    pa, pb = np.pad(a, n), np.pad(b, n)
    taper = (np.hanning(n)[:, None] * np.hanning(n)[None]).astype(np.float32)
    near = np.roll(np.fft.irfft2(np.abs(np.fft.rfft2(taper)) ** 2, (n, n)), (m, m), (0, 1))[m - MOST:m + MOST + 1, m - MOST:m + MOST + 1]
    near /= near.max()                                                                  # how much of two such squares is alike by their edges, by the shift
    down, across, sure = (np.zeros((ys.size, xs.size)) for _ in range(3))
    for i, y in enumerate(ys):
        for j, x in enumerate(xs):
            u, v = (p[y + n - m:y + n + m, x + n - m:x + n + m] for p in (pa, pb))
            if u.shape != (n, n) or v.shape != (n, n) or (u > 0).mean() < FEW or (v > 0).mean() < FEW:
                continue
            u, v = (u - u.mean()) * taper, (v - v.mean()) * taper
            c = np.fft.irfft2(np.conj(np.fft.rfft2(u)) * np.fft.rfft2(v), (n, n))
            c = np.roll(c, (m, m), (0, 1))[m - MOST:m + MOST + 1, m - MOST:m + MOST + 1] / near
            p, q = np.unravel_index(np.argmax(c), c.shape)
            alike = float(c[p, q]) / (float(np.sqrt((u * u).sum() * (v * v).sum())) + 1e-9)
            down[i, j], across[i, j], sure[i, j] = p - MOST, q - MOST, max(alike, 0.0) ** 2 + 1e-4
    out = np.zeros((2, ny, nx), np.float32)
    if not sure.any():
        return out
    at = np.meshgrid(np.arange(ny) / (k * APART), np.arange(nx) / (k * APART), indexing='ij')
    w = ndimage.gaussian_filter(sure, 1.0, mode='constant') + 0.002
    for c, z in enumerate((down, across)):
        usual = float(np.median(z[sure > 0]))
        g = (ndimage.gaussian_filter(z * sure, 1.0, mode='constant') + 0.002 * usual) / w
        out[c] = k * ndimage.map_coordinates(g, at, order=1, mode='nearest')
    return out


def between(A, B, hours=1, moved=None):
    """The mean rate (mm/h) over the time from map A to map B at each cell, the rain carried from one to the other; NaN where B
    has none. (Four looks an hour: the rain moves 5 to 10 cells from one to the next.)"""
    from scipy import ndimage
    d = motion(A, B, hours) if moved is None else moved
    a, b = (np.nan_to_num(x).astype(np.float32) for x in (A, B))
    if not a.any() and not b.any():
        return np.where(np.isfinite(B), 0, np.nan).astype(np.float32)
    yy, xx = np.meshgrid(np.arange(A.shape[0], dtype=np.float32), np.arange(A.shape[1], dtype=np.float32), indexing='ij')
    looks = max(4, int(round(4 * hours)))
    s = np.zeros(A.shape, np.float32)
    for i in range(looks):
        f = (i + 0.5) / looks
        s += (1 - f) * ndimage.map_coordinates(a, (yy - f * d[0], xx - f * d[1]), order=1, mode='constant')
        s += f * ndimage.map_coordinates(b, (yy + (1 - f) * d[0], xx + (1 - f) * d[1]), order=1, mode='constant')
    return np.where(np.isfinite(B), s / looks, np.nan).astype(np.float32)


def amount(A, B, hours=1):
    """What falls (mm) between two maps of the rate `hours` apart, the rain carried from one to the other."""
    mm = between(A, B, hours) * hours
    return np.where(mm < DRY, 0, mm).astype(np.float32)
