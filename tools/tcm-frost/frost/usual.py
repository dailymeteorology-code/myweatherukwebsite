"""What is usual for a place at this time of year (static/usual.npz, made by fit/usual_fit.py from every fourth day of April 2021 to
December 2025, GFS): how often snow falls, by date, place and height; and how warm the air at 850 hPa is.

Both are of those five years, so they are what has been usual of late, not a thirty-year average.
"""
from __future__ import annotations

import math

import numpy as np

from .config import STATIC

LAT0, LON0, STEP = 73.0, -26.0, 0.5                    # the half-degree lattice, row 0 = north


def _file():
    return np.load(STATIC / 'usual.npz')


def _corners(lat, lon, shape):
    """The four lattice points around each place and their weights."""
    fy = np.clip((LAT0 - np.asarray(lat, float)) / STEP, 0, shape[0] - 1.001)
    fx = np.clip((np.asarray(lon, float) - LON0) / STEP, 0, shape[1] - 1.001)
    i, j = fy.astype(np.int64), fx.astype(np.int64)
    ty, tx = (fy - i).astype(np.float32), (fx - j).astype(np.float32)
    return [(i + a, j + b, (ty if a else 1 - ty) * (tx if b else 1 - tx)) for a in (0, 1) for b in (0, 1)]


def _year(when):
    """How far through the year, 0 to 1."""
    return (when.timetuple().tm_yday - 1 + when.hour / 24.0) / 365.25


class Usual:
    """The share of days (%) with snow falling at each of a map's land cells."""

    def __init__(self, cells):
        f = _file()
        self.t, self.h = f['snow'], f['heights'].astype(np.float32)       # (dates, heights, rows, columns), half per cents
        self.at = _corners(cells.lat, cells.lon, self.t.shape[2:])
        z = np.clip(cells.z, self.h[0], self.h[-1])
        self.k = np.clip(np.searchsorted(self.h, z, 'right') - 1, 0, self.h.size - 2)
        self.f = ((z - self.h[self.k]) / (self.h[self.k + 1] - self.h[self.k])).astype(np.float32)
        self.kept = {}

    def _date(self, d):
        if d not in self.kept:
            t = self.t[d]
            self.kept[d] = sum(w * (t[self.k, i, j] * (1 - self.f) + t[self.k + 1, i, j] * self.f) for i, j, w in self.at) / 2.0
        return self.kept[d]

    def snow_days(self, when):
        n = self.t.shape[0]
        x = _year(when) * n - 0.5                      # date k's map stands for the middle of its share of the year
        a, f = math.floor(x), x - math.floor(x)
        return self._date(a % n) * (1 - f) + self._date((a + 1) % n) * f


class UsualAir:
    """The usual temperature at 850 hPa (C) at any places and time of year."""

    def __init__(self, lat, lon):
        c = _file()['t850'].astype(np.float32)          # (mean, cos, sin, cos 2, sin 2; rows; columns)
        self.c = np.stack([sum(w * c[k][i, j] for i, j, w in _corners(lat, lon, c.shape[1:])) for k in range(c.shape[0])])

    def t850(self, when):
        a = 2 * math.pi * _year(when)
        c = self.c
        return c[0] + c[1] * math.cos(a) + c[2] * math.sin(a) + c[3] * math.cos(2 * a) + c[4] * math.sin(2 * a)
