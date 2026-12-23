"""One place, one answer: a finer map laid into a wider one (23 December 2026).

The UK and Ireland have a run of their own on a 2 km map, and they are also a part of Europe's 10 km map. The two were worked out
apart, by different models and different sums, so the same town read one thing on the one and another on the other. Now the wider map
shows the finer one wherever that reaches: in each of its squares, the mean of the finer map's. Beyond the finer map's edge the
difference between the two is carried outwards and fades, so that no line shows where one ends.

Used for TCM NOVA Europe (europe/uk_run.py). Nothing here knows what the maps are of.
"""
from __future__ import annotations

import numpy as np
from pyproj import Transformer
from scipy import ndimage

FADE_KM = 200.0
_E = 3e-4                                                 # a chance this small is as good as none: it keeps nought at nought


def _logit(p):
    p = np.clip(p, 0, 1 - 2 * _E) + _E
    return np.log(p / (1 - p))


# the scale on which two maps of a kind are compared, there and back: chances as odds, what cannot fall below nothing by its root
SCALES = {
    'plain': (lambda a: a, lambda a: a),
    'chance': (_logit, lambda a: np.clip(1 / (1 + np.exp(-a)) - _E, 0, 1)),
    'amount': (lambda a: np.sqrt(np.clip(a, 0, None)), lambda a: np.clip(a, 0, None) ** 2),
}


def _smoothed(a, on, cells):
    """`a` spread by a Gaussian of so many cells, counting only the cells that are `on`."""
    n = ndimage.gaussian_filter(on.astype(np.float32), cells, mode='constant')
    s = ndimage.gaussian_filter(np.where(on, a, 0).astype(np.float32), cells, mode='constant')
    return s / np.maximum(n, 1e-6)


class Nest:
    """`fine` and `wide` are Grids (grid.py), `reach` the cells of the fine map that have a forecast. A square of the wide map belongs to
    the fine one when at least half of it does."""

    def __init__(s, fine, wide, reach=None, fade_km=FADE_KM):
        x, y = Transformer.from_crs(fine.crs, wide.crs, always_xy=True).transform(*fine.xy)
        i, j = np.floor((y - wide.y0) / wide.dx).astype(np.int64), np.floor((x - wide.x0) / wide.dx).astype(np.int64)
        ok = (i >= 0) & (j >= 0) & (i < wide.ny) & (j < wide.nx)
        if reach is not None:
            ok &= reach
        s.shape, s.size = wide.shape, wide.ny * wide.nx
        s.on, s.cell = ok, (i * wide.nx + j)[ok]
        s.half = 0.5 * (wide.dx / fine.dx) ** 2
        s.inside = (np.bincount(s.cell, minlength=s.size) >= s.half).reshape(s.shape)
        if not s.inside.any():
            raise ValueError('the finer map lies outside the wider one')
        far, s.near = ndimage.distance_transform_edt(~s.inside, return_indices=True)
        far = far * wide.dx / 1000
        s.weight = np.where(far < fade_km, 0.5 * (1 + np.cos(np.pi * np.clip(far / fade_km, 0, 1))), 0).astype(np.float32)
        s.soft = np.clip(far / 80.0, 0, 1).astype(np.float32)                              # at the edge its own difference, further out a smoother one

    def mean(s, a):
        """The mean of the finer map in each square of the wider one; NaN where fewer than half its cells have a value."""
        v = np.asarray(a, np.float64)[s.on]
        ok = np.isfinite(v)
        n = np.bincount(s.cell[ok], minlength=s.size)
        with np.errstate(invalid='ignore', divide='ignore'):
            m = np.bincount(s.cell[ok], v[ok], minlength=s.size) / n
        return np.where(n >= s.half, m, np.nan).reshape(s.shape).astype(np.float32)

    def lay(s, own, a, kind='plain', fade=True):
        """The wider map `own` with the finer map's means `a` in it (blank where they are), and the difference fading out around it."""
        to, back = SCALES[kind]
        own = np.asarray(own, np.float32)
        out = own.copy()
        if fade:
            both = s.inside & np.isfinite(a) & np.isfinite(own)
            if both.any():
                d = np.where(both, to(np.nan_to_num(a)) - to(np.nan_to_num(own)), 0).astype(np.float32)
                edge = _smoothed(d, both, 1.5)
                edge = np.where(ndimage.gaussian_filter(both.astype(np.float32), 1.5, mode='constant') > 1e-3, edge, 0)[tuple(s.near)]
                wide = _smoothed(edge, np.ones(s.shape, bool), 8.0)
                part = s.weight * (edge * (1 - s.soft) + wide * s.soft)
                with np.errstate(invalid='ignore'):
                    moved = back(to(own) + part)
                out = np.where(s.weight > 0, moved, own)
        return np.where(s.inside, a, out).astype(np.float32)
