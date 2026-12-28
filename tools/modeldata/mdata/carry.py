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

Since then the motion is mdata/motion.py's, and the rain is looked at twelve times an hour (LOOKS) where it was four: a fast
shower left a row of dots. On the radar alone, its images an hour apart against its own scans between them, 20 other days of
2026: .790, .715, .665, .577 and .460 with an error of 0.085 mm, where four looks had .766, .688, .637, .546, .431 and 0.094,
and the mean of the two maps .733, .626, .556, .473, .381 and 0.116.
"""
from __future__ import annotations

import numpy as np

from .common import njit

DRY = 0.05                     # mm: under this nothing fell
LOOKS = 12                     # an hour: the rain moves 2 to 4 cells from one to the next, so that no shower leaves a row of dots

if njit:
    @njit(cache=True, nogil=True)
    def _between_kernel(a, b, down, across, looks):
        """(between) a and b the two maps, dry where there is none; how far the rain moved between them, in cells."""
        ny, nx = a.shape
        out = np.empty((ny, nx), np.float32)
        for y in range(ny):
            for x in range(nx):
                got = 0.0
                for i in range(looks):
                    f = (i + 0.5) / looks
                    for side in range(2):                  # the first map carried on, the second carried back
                        far, go = (f, 1 - f) if side else (1 - f, -f)
                        yy, xx = y + go * down[y, x], x + go * across[y, x]
                        if yy < 0 or xx < 0 or yy > ny - 1 or xx > nx - 1:
                            continue
                        j, k = int(yy), int(xx)
                        fy, fx = yy - j, xx - k
                        j1, k1 = min(j + 1, ny - 1), min(k + 1, nx - 1)
                        r = b if side else a
                        got += far * ((1 - fy) * ((1 - fx) * r[j, k] + fx * r[j, k1]) + fy * ((1 - fx) * r[j1, k] + fx * r[j1, k1]))
                out[y, x] = got / looks
        return out


def motion(A, B, hours=1, km=2.0):
    """(2, rows, columns): how many cells (of so many `km`) down and across the rain of map A had moved by map B, `hours` later
    (mdata/motion.py; not at all where there is too little of it to tell)."""
    from . import motion as way
    moves = way.motion([A, B], [0.0, float(hours)], km)
    return np.zeros((2,) + A.shape, np.float32) if moves is None else way.field(moves, A.shape, hours / 2) * np.float32(hours)


def between(A, B, hours=1, moved=None, km=2.0):
    """The mean rate (mm/h) over the time from map A to map B at each cell, the rain carried from one to the other, LOOKS looks an
    hour; NaN where B has none."""
    d = motion(A, B, hours, km) if moved is None else moved
    a, b = (np.nan_to_num(x).astype(np.float32) for x in (A, B))
    if not a.any() and not b.any():
        return np.where(np.isfinite(B), 0, np.nan).astype(np.float32)
    looks = max(LOOKS // 2, int(round(LOOKS * hours)))
    if njit:
        s = _between_kernel(a, b, d[0].astype(np.float32), d[1].astype(np.float32), looks)
        return np.where(np.isfinite(B), s, np.nan).astype(np.float32)
    from scipy import ndimage                              # no numba: the same, slower
    yy, xx = np.meshgrid(np.arange(A.shape[0], dtype=np.float32), np.arange(A.shape[1], dtype=np.float32), indexing='ij')
    s = np.zeros(A.shape, np.float32)
    for i in range(looks):
        f = (i + 0.5) / looks
        s += (1 - f) * ndimage.map_coordinates(a, (yy - f * d[0], xx - f * d[1]), order=1, mode='constant')
        s += f * ndimage.map_coordinates(b, (yy + (1 - f) * d[0], xx + (1 - f) * d[1]), order=1, mode='constant')
    return np.where(np.isfinite(B), s / looks, np.nan).astype(np.float32)


def amount(A, B, hours=1, km=2.0):
    """What falls (mm) between two maps of the rate `hours` apart, the rain carried from one to the other."""
    mm = between(A, B, hours, km=km) * hours
    return np.where(mm < DRY, 0, mm).astype(np.float32)
