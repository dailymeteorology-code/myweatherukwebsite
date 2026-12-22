"""Where the ingredients meet: what the winds, fronts and hills of a map do to the air of each column, and what the place and the
time of year bring. The columns themselves are in ingredients.py.

`dynamics` works on any map: the training set's half-degree lattice and the live 10 km grid. Both are first smoothed to about
the same scale, so a value means the same thing in both. Winds are given along the map's own x and y.
"""
from __future__ import annotations

import math

import numpy as np

DYN = ('conv10', 'conv850', 'div300', 'mfc', 'tadv850', 'dtadv', 'vadv500', 'front', 'vort850', 'upslope', 'oromoist', 'mslp')
GEO = ('h', 'rough', 'land', 'coast', 'rel', 'lat', 'clim')
SEASON = ('sun', 'sunmax', 'doy_s', 'doy_c', 'lst_s', 'lst_c')


def mixing(t, rh, p):
    """Mixing ratio (kg/kg) from K, % over water and hPa."""
    c = np.asarray(t) - 273.15
    e = np.clip(rh, 1, 100) / 100 * 6.112 * np.exp(17.67 * c / (c + 243.5))
    return 0.622 * e / np.maximum(p - e, 1e-3)


def theta_e(t, r, p):
    """Bolton's equivalent potential temperature (his eq. 38, close enough for its gradient)."""
    return t * (1000 / p) ** 0.2854 * np.exp(2.5e6 * r / (1004 * t))


def dynamics(m, gx, gy, dx, dy, k=1):
    """m: maps (..., y, x), y northwards: u10 v10 u850 v850 u500 v500 u300 v300 (m/s along the map), t850 t500 t2 (K), r850 r2 (kg/kg),
    mslp (hPa), gx gy (slope of the ground), f (Coriolis). dx, dy: metres between neighbouring points (dx may differ by row).
    k: neighbours apart over which a difference is taken (either side). `tan` (the tangent of the latitude over the earth's radius)
    goes with a map in degrees, whose meridians draw together towards the pole. -> (len(DYN), ...) float32."""
    def ddx(a):
        o = np.empty_like(a)
        o[..., k:-k] = (a[..., 2 * k:] - a[..., :-2 * k]) / 2
        o[..., :k] = o[..., k:k + 1]
        o[..., -k:] = o[..., -k - 1:-k]
        return o / (k * dx)

    def ddy(a):
        o = np.empty_like(a)
        o[..., k:-k, :] = (a[..., 2 * k:, :] - a[..., :-2 * k, :]) / 2
        o[..., :k, :] = o[..., k:k + 1, :]
        o[..., -k:, :] = o[..., -k - 1:-k, :]
        return o / (k * dy)
    tan = m.get('tan', 0.0)
    div = lambda u, v: ddx(u) + ddy(v) - v * tan                                       # noqa: E731
    adv = lambda u, v, a: -(u * ddx(a) + v * ddy(a))                                   # noqa: E731
    vor5 = ddx(m['v500']) - ddy(m['u500']) + m['u500'] * tan + m['f']
    the = theta_e(m['t850'], m['r850'], 850.0)
    ta8, ta5 = adv(m['u850'], m['v850'], m['t850']), adv(m['u500'], m['v500'], m['t500'])
    ul, vl = 0.5 * (m['u10'] + m['u850']), 0.5 * (m['v10'] + m['v850'])
    up = (ul * gx + vl * gy) * 100.0                                                   # cm/s: how fast the ground lifts the wind that meets it
    out = np.stack([
        -div(m['u10'], m['v10']) * 1e5, -div(m['u850'], m['v850']) * 1e5, div(m['u300'], m['v300']) * 1e5,
        -(div(m['u10'] * m['r2'], m['v10'] * m['r2'])) * 1e8,
        ta8 * 86400, (ta8 - ta5) * 86400, adv(m['u500'], m['v500'], vor5) * 1e10,
        np.hypot(ddx(the), ddy(the)) * 1e5, (ddx(m['v850']) - ddy(m['u850']) + m['u850'] * tan) * 1e5,
        up, up * m['r2'] * 1000 / 10, m['mslp']])
    return out.astype(np.float32)


def sun(lat, lon, when):
    """Sine of the sun's height, its greatest of the day, and the place and hour in the year and the day, for a datetime (UTC)."""
    doy = when.timetuple().tm_yday + when.hour / 24
    g = 2 * math.pi * (doy - 1) / 365.25
    dec = 0.006918 - 0.399912 * math.cos(g) + 0.070257 * math.sin(g) - 0.006758 * math.cos(2 * g) + 0.000907 * math.sin(2 * g)
    lst = when.hour + when.minute / 60 + np.asarray(lon) / 15
    la = np.radians(lat)
    a, b = np.sin(la) * math.sin(dec), np.cos(la) * math.cos(dec)
    h = 2 * math.pi * lst / 24
    one = np.ones_like(la)
    return np.stack([a - b * np.cos(h), a + b, math.sin(g) * one, math.cos(g) * one, np.sin(h), np.cos(h)]).astype(np.float32)
