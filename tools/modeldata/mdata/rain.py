"""Rain made of several models', measured against the weather radar (MWUK SHORT 23 Dec 2026, MWUK 24 Dec 2026).

Every model rains too lightly over too much ground: at any moment the radar has rain (0.05 mm/h) on about 8 % of
what it sees, the UKV on 11 %, the world's models on 17 to 38 %. A mean or a middle of several is as wide again and
loses the heavy rain, because no two put a band in the same place. So:

  * each model's rates are read as the radar's that come as often (`like_radar`, by a table for each); under the
    lowest it is dry;
  * the models together say where (`where`: the mean of their log rain, each by its share);
  * and the ground is given the rates they have between them, the greatest first (`pooled`): the rain covers as much
    as it does in them on average, and no rate is watered down.
"""
from __future__ import annotations

import numpy as np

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


def where(fields, shares, near=0.03, reach=3.0):
    """Where it rains, by several models together: the mean of their log rain, each by its share (at a place some do
    not reach, of those that do); of two places alike, the one nearer to more rain (`reach` in cells)."""
    from scipy import ndimage
    z = np.zeros(fields[0].shape, np.float32)
    n = np.zeros(fields[0].shape, np.float32)
    for a, s in zip(fields, shares):
        s = np.float32(s)
        wet = np.nonzero(a > 0)                            # (no gap is)
        z[wet] += s * np.log1p(10.0 * np.minimum(a[wet], 200))
        n += s * np.isfinite(a)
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
