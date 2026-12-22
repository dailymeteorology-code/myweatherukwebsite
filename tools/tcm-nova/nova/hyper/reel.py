"""The moving picture of a Hyper-Short run, as the screens play it: one `reel` a moment.

A reel is four planes, one after the other, zlib'd: the rain rate as a byte a cell on a log scale (`code`), how much of it
is snow (0-255), and on a grid sixteen cells wide where the rain is going, towards the east and towards the north, in half
metres a second (int8) until the next moment. Row 0 is the south, as everywhere in a run. src/lib/hyperRun.js reads it.
"""
from __future__ import annotations

import math

import numpy as np

CELL = 16
TOP = math.log1p(1600)                                   # 160 mm/h is byte 255 (hyperRun.js has the same)
_LUT = None


def code(rain):
    """mm/h as a byte: 0 dry, 255 at 160 mm/h; above a drizzle each step is 3 per cent more."""
    return np.clip(np.rint(np.log1p(10 * np.clip(np.nan_to_num(rain), 0, 160)) / TOP * 255), 0, 255).astype(np.uint8)


def rate(c):
    """The rain rate (mm/h) of a byte."""
    global _LUT
    if _LUT is None:
        _LUT = (np.expm1(np.arange(256) / 255 * TOP) / 10).astype(np.float32)
    return _LUT[c]


def shape(ny, nx):
    return -(-ny // CELL), -(-nx // CELL)


def coarse(a):
    """A field at the middle of each sixteen-cell square, averaged round it."""
    ny, nx = a.shape
    fny, fnx = shape(ny, nx)
    b = np.pad(a, ((0, fny * CELL - ny), (0, fnx * CELL - nx)), mode='edge')
    return b.reshape(fny, CELL, fnx, CELL).mean((1, 3))


def pack(rain, snow, east, north):
    """The reel of a moment. rain mm/h and snow 0-1 on the grid; east and north, the rain's motion, m/s on the grid."""
    half = lambda a: np.clip(np.rint(coarse(np.nan_to_num(a)) * 2), -127, 127).astype(np.int8)
    c = code(rain)
    s = np.where(c > 0, np.clip(np.rint(np.nan_to_num(snow) * 255), 0, 255), 0).astype(np.uint8)
    return c.tobytes() + s.tobytes() + half(east).tobytes() + half(north).tobytes()


def unpack(buf, ny, nx):
    """-> rain (mm/h), snow share (0-1), east and north (m/s, on the coarse grid)."""
    n, (fny, fnx) = ny * nx, shape(ny, nx)
    b = np.frombuffer(buf, np.uint8)
    f = b[2 * n:].astype(np.int8).reshape(2, fny, fnx).astype(np.float32) / 2
    return rate(b[:n].reshape(ny, nx)), b[n:2 * n].reshape(ny, nx).astype(np.float32) / 255, f[0], f[1]


def meta(ny, nx):
    fny, fnx = shape(ny, nx)
    return {'nx': nx, 'ny': ny, 'fnx': fnx, 'fny': fny, 'cell': CELL}
