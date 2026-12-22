"""The storms Hyper-Short follows: where each heavy shower or thunderstorm is, where it came from in the last hour, and
where it should be in the next one. Shown on the map as tracks (src/components/tcm/hyperView.jsx).

A storm is a patch of heavy rain on the newest radar picture (8 mm/h or more; 3 where lightning struck within 10 km in the
last 20 minutes). Its past is looked for on the pictures before, back along the rain's motion; its next hour is that motion
followed forward from it.
"""
from __future__ import annotations

import numpy as np
from scipy import ndimage

HEAVY, WITH_LIGHTNING = 8.0, 3.0                         # mm/h
LEAST_KM2, MOST = 14.0, 14                               # the smallest patch followed, and how many are
REACH_KM = 9.0                                           # a storm is where it is expected, within this
AHEAD = (15, 30, 45, 60)                                 # minutes


def _patches(rain, floor, dx):
    """[(row, column, mm/h at its heaviest, km2)] of the patches where rain >= floor (a field or a number)."""
    lab, n = ndimage.label(np.nan_to_num(rain) >= floor, structure=np.ones((3, 3)))
    if not n:
        return []
    ids = np.arange(1, n + 1)
    size = ndimage.sum(lab > 0, lab, ids) * dx * dx
    keep = ids[size >= LEAST_KM2]
    if not keep.size:
        return []
    r = np.nan_to_num(rain)
    at = ndimage.center_of_mass(r ** 2, lab, keep)       # leaning towards its core
    top = ndimage.maximum(r, lab, keep)
    return [(float(a[0]), float(a[1]), float(t), float(size[k - 1])) for a, t, k in zip(at, top, keep)]


def follow(F, past, strikes, to_lonlat, dx=1.5):
    """[{lat, lon, mmh, km2, mph, heading, strikes, past: [[lat, lon, minutes]], next: [[lat, lon, minutes]]}], the worst
    first. past: the radar pictures (oldest first, NaN unseen); strikes: [(minutes before the start, row, column)];
    to_lonlat: (rows, columns) -> (lon, lat)."""
    now = np.nan_to_num(past[-1])
    near = np.zeros(now.shape, bool)
    recent = [(i, j) for age, i, j in strikes if -10 <= age <= 20 and 0 <= i < now.shape[0] - 0.5 and 0 <= j < now.shape[1] - 0.5]
    if recent:
        near[[int(round(i)) for i, _ in recent], [int(round(j)) for _, j in recent]] = True
        near = ndimage.distance_transform_edt(~near) * dx <= 10
    floor = np.where(near, WITH_LIGHTNING, HEAVY)
    found = _patches(now, floor, dx)
    out = []
    before = [(m, _patches(p, WITH_LIGHTNING, dx)) for m, p in ((-15 * k, past[-1 - k]) for k in range(1, min(5, len(past)))) if np.isfinite(p).any()]
    at = lambda a, i, j: float(ndimage.map_coordinates(a, [[i], [j]], order=1, mode='nearest')[0])
    ll = lambda i, j: [round(float(x), 3) for x in to_lonlat(i, j)[::-1]]
    for i, j, top, area in found:
        n = sum((i - a) ** 2 + (j - b) ** 2 <= (max(10.0, np.sqrt(area / np.pi) + 5) / dx) ** 2 for a, b in recent)
        y, x, steps = i, j, []
        for m, pp in before:                             # back along the motion, to the nearest patch there
            y, x = y - at(F.dy, y, x), x - at(F.dx_, y, x)
            d = [((a - y) ** 2 + (b - x) ** 2, a, b) for a, b, _, _ in pp]
            if not d or min(d)[0] * dx * dx > REACH_KM ** 2:
                break
            _, y, x = min(d)
            y0, x0 = y, x
            steps.append([*ll(y, x), m])
        y, x, ahead = i, j, []
        for m in AHEAD:
            y, x = y + at(F.dy, y, x), x + at(F.dx_, y, x)
            if not (0 <= y < now.shape[0] and 0 <= x < now.shape[1]):
                break
            ahead.append([*ll(y, x), m])
        vy, vx = at(F.dy, i, j) * dx * 4, at(F.dx_, i, j) * dx * 4                    # km/h: the rain's motion there,
        if len(steps) > 1:                               # or the storm's own, where it has been followed for half an hour or more
            vy, vx = (i - y0) * dx * 4 / len(steps), (j - x0) * dx * 4 / len(steps)
        lat, lon = ll(i, j)
        out.append({'lat': lat, 'lon': lon, 'mmh': round(top, 1), 'km2': round(area), 'mph': round(float(np.hypot(vx, vy)) * 0.621371),
                    'heading': round(float(np.degrees(np.arctan2(vx, vy))) % 360), 'strikes': int(n), 'past': steps[::-1], 'next': ahead})
    out.sort(key=lambda s: (-min(s['strikes'], 20), -s['mmh'] * np.sqrt(s['km2'])))
    return out[:MOST]
