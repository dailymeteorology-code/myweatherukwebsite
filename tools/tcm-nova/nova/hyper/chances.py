"""How likely rain, heavy rain and lightning are at a place, for Hyper-Short 4.

A forecast that shows a shower five miles from where it falls is wrong there and nearly right. So a chance never asks one
cell: it asks how much of the ground around a place has rain, in the radar carried forward (engine4) and in each of the
UKV's runs, close by and further out, and a logistic equation fitted on past days turns that into a chance. The same for
lightning close by, which adds the strikes of the last hour, moved with the storms that made them, and what TCM NOVA makes of the
UKV's air and lightning. The equations and how well they did on days they had not seen are in hyper4_chances.json (made by
tools/tcm-nova/fit3/hyper_chances.py).

The chance of a storm means what it means in the Main Run, so that the two can be laid side by side: it is NOVA's own on the latest
UKV, and up to four and a half hours ahead it counts the strikes already seen, carried on with the rain (`storm`, ../seen.py).

What each one means (`EVENTS`; the manifest repeats it):
  p_rain        rain of 0.2 mm/h or more at the place at that time
  p_heavy_rain  rain of 8 mm/h or more within 10 km of it, at that time
  p_thunder     lightning within 40 km (25 miles) of it in the three hours round that time, as far as they are still to come
  p_lightning   lightning within 10 km of it, within a quarter of an hour of that time
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from scipy import fft as sfft, ndimage

from .. import chance as CH, seen as SN

FILE = Path(__file__).with_name('hyper4_chances.json')
EVENTS = {'p_rain': {'mmh': 0.2, 'km': 0}, 'p_heavy_rain': {'mmh': 8.0, 'km': 10}, 'p_thunder': {'km': CH.KM, 'min': CH.MINUTES}, 'p_lightning': {'km': 10, 'min': 15}}
FLASH = 1e-3                                             # flashes a km2 in an hour: from here a UKV cell has lightning
_SPEC, _DISC = {}, {}


def spec():
    if 's' not in _SPEC:
        _SPEC['s'] = json.loads(FILE.read_text())
    return _SPEC['s']


def share(mask, km, dx=1.5):
    """How much of the ground round each cell is True (0-1), or the mean of a map of shares over it: a disc as large as the square of
    +-km (squares, which the equations were fitted with, score the same but show their corners on the map)."""
    n = 2 * int(round(km / dx)) + 1
    ny, nx = mask.shape
    if (ny, nx, n) not in _DISC:
        r = n / np.pi ** 0.5
        m = 2 * int(np.ceil(r)) + 1                                         # the box it lies in
        pad = m // 2 + 1
        Y, X = sfft.next_fast_len(ny + 2 * pad, True), sfft.next_fast_len(nx + 2 * pad, True)
        fine = (np.arange(-5 * m, 5 * m) + 0.5) / 10                         # a cell cut by the rim counts by the part of it inside
        inside = (fine[:, None] ** 2 + fine[None] ** 2 <= r * r).reshape(m, 10, m, 10).mean((1, 3))
        k = np.zeros((Y, X), np.float32)
        k[:m, :m] = inside / inside.sum()
        _DISC[ny, nx, n] = pad, Y, X, sfft.rfft2(np.roll(k, (-(m // 2), -(m // 2)), (0, 1)))
    pad, Y, X, K = _DISC[ny, nx, n]
    a = np.pad(mask.astype(np.float32), ((pad, Y - ny - pad), (pad, X - nx - pad)), mode='edge')
    return np.clip(sfft.irfft2(sfft.rfft2(a, workers=2) * K, s=(Y, X), workers=2)[pad:pad + ny, pad:pad + nx], 0, 1).astype(np.float32)


def odds(s, eps=0.004):
    """A share as log odds, kept finite: -5.5 for none of it, 5.5 for all of it."""
    s = np.clip(s, 0, 1)
    return np.log((s + eps) / (1 - s + eps)).astype(np.float32)


def disc(mask, km, dx=1.5):
    """True within km of any True cell."""
    return ndimage.distance_transform_edt(~mask) * dx <= km if mask.any() else np.zeros(mask.shape, bool)


# ── rain ──────────────────────────────────────────────────────────────
def rain_inputs(d, r, mmh):
    """The inputs of a rain equation: [carried radar near, further, wide], [UKV runs near, wide], the forecast itself near."""
    t = float(np.log1p(10 * mmh))
    z, runs = d['radar'], [b for _, b in d['runs']]
    out = [odds(share(z >= t, km)) for km in (3, 10, 30)] if z is not None else []
    if runs:
        wet = np.mean([b >= t for b in runs], 0, dtype=np.float32)
        out += [odds(share(wet, 10)), odds(share(wet, 40))]
    return out + [odds(share(r >= mmh, 3))]


# ── lightning ────────────────────────────────────────────────────────────
class Strikes:
    """The strikes up to the start, moved to where their storms are at the start: how thick and how recent they lie. Over all the
    ground the forecast reads (`F.over`), the margin round the map with it."""

    def __init__(self, rows, F, dx=1.5):
        """rows: (minutes before the start, row, column) of each strike, in cells of the map (fractions; it may lie beyond it)."""
        r = np.array([q for q in rows if -15 <= q[0] <= 60], np.float32).reshape(-1, 3)
        dy, dx_ = F.motion_at(r[:, 1], r[:, 2])
        new, old = np.zeros(F.over, np.float32), np.zeros(F.over, np.float32)
        i, j = (np.rint(a + d * r[:, 0] / 15).astype(int) + F.margin for a, d in ((r[:, 1], dy), (r[:, 2], dx_)))
        on = (i >= 0) & (j >= 0) & (i < F.over[0]) & (j < F.over[1])
        self.n = int(on.sum())
        for a, m in ((new, r[:, 0] <= 20), (old, r[:, 0] > 20)):
            np.add.at(a, (i[on & m], j[on & m]), 1)
        g = lambda a, km: ndimage.gaussian_filter(a, km / dx) * (2 * np.pi * (km / dx) ** 2)      # strikes near by, those at the place itself counting 1
        self.new, self.old, self.wide = g(new, 7), g(old, 7), g(new + old, 25)


def flashes(uk, hour, shape):
    """In how many of its runs a cell has lightning in the UKV near an hour (hours from the start, a fraction), 0-1; None without any."""
    lo = int(np.floor(hour))                             # the hour that ends at lo + 1 holds it; half an hour either side can reach the next
    w = {lo: max(0.0, 0.5 - (hour - lo)), lo + 1: 1.0 - abs(hour - lo - 0.5), lo + 2: max(0.0, (hour - lo) - 0.5)}
    tot, got = np.zeros(shape, np.float32), 0
    for k in range(len(uk.cycles)):
        a, s = 0.0, 0.0
        for h, x in w.items():
            f = uk.flash.get((k, h))
            if f is not None and x > 0:
                a, s = a + np.float32(x) * (f >= FLASH), s + x
        if s > 0:
            tot, got = tot + a / np.float32(s), got + 1
    return tot / got if got else None


def thunder_inputs(F, d, lead, strikes, uk, hour, nova):
    """The inputs of the equation for lightning close by, or None where the UKV has none of its part. nova: the chance of a storm that
    TCM NOVA gives on the latest UKV."""
    z = d['radar']
    c8, c20 = (share(z >= float(np.log1p(10 * v)), 15) for v in (8, 20)) if z is not None else (np.zeros(F.shape, np.float32),) * 2
    f = flashes(uk, hour, F.shape)
    cape = uk.cape.get(int(round(hour)), uk.cape.get(int(np.floor(hour))))
    if f is None or cape is None:
        return None
    near, wide = share(f, 15), share(f, 50)
    cape = np.sqrt(ndimage.maximum_filter(np.clip(cape, 0, 4000), 11)) / 10
    s = [F.carried(a, lead) for a in (strikes.new, strikes.old, strikes.wide)]
    lg = lambda a: np.log(a + 0.02).astype(np.float32)
    x8 = odds(c8)
    return [lg(s[0]), lg(s[1]), lg(s[2]), x8, odds(c20), odds(near), odds(wide), cape, (x8 + 5.5) * np.minimum(cape, 2.0), log_odds(nova)]


def log_odds(p):
    """A chance as log odds, counted from 0.1 %."""
    p = np.clip(np.nan_to_num(p), 1e-3, 1 - 1e-3)
    return (np.log(p / (1 - p)) + np.log(999.0)).astype(np.float32)


def storm(nova, seen, init, lead, F, grid, numbers):
    """The chance of lightning within 40 km in the three hours round `lead` (minutes): NOVA's on the latest UKV and, up to four and a
    half hours ahead, the strikes seen (seen.before), carried on with the rain. numbers: nova3_combine.json's `seen`."""
    f = None
    if seen is not None and lead < 270:
        ms = grid.dx / 900                               # cells a quarter of an hour -> m/s
        f = SN.chance(seen, init, lead / 60, grid, F.dx_ * ms, F.dy * ms, numbers, lambda q: q, by=SN.numbers(numbers, lead))
    p = np.nan_to_num(nova)
    return np.asarray(f(p)[0] if f else p, np.float32)


# ── the equations ────────────────────────────────────────────────────────────
def chance(name, x, lead):
    """The equation of `name` at a lead: its coefficients lie on the line between those of the leads it was fitted at."""
    s = spec()[name]
    kind = 'radar' if len(x) + 1 == len(s['radar']['coef'][0]) else 'ukv'
    e = s[kind]
    L = e['leads']
    j = int(np.clip(np.searchsorted(L, lead) - 1, 0, max(len(L) - 2, 0)))
    if len(L) == 1:
        c = np.array(e['coef'][0])
    else:
        u = float(np.clip((lead - L[j]) / (L[j + 1] - L[j]), 0, 1))
        c = np.array(e['coef'][j]) * (1 - u) + np.array(e['coef'][j + 1]) * u
    q = np.full(x[0].shape, c[0], np.float32)
    for a, b in zip(c[1:], x):
        q += np.float32(a) * b
    return (1 / (1 + np.exp(-np.clip(q, -14, 14)))).astype(np.float32)


def close_by(p):
    """The chance of lightning within 10 km and a quarter of an hour, from that within 40 km and an hour and a half: counted on every
    strike since October 2026."""
    t = spec()['close_by']
    return np.where(p > 0, 1 / (1 + np.exp(-np.clip(t['const'] + t['slope'] * log_odds(p), -14, 14))), 0).astype(np.float32)


def hand_over(own, ukv, lead, over):
    """Own chance early, the UKV's late, passing from one to the other (in log odds) between the minutes of `over`."""
    if own is None or ukv is None:
        return own if ukv is None else ukv
    u = float(np.clip((lead - over[0]) / (over[1] - over[0]), 0, 1))
    if u in (0.0, 1.0):
        return ukv if u else own
    lo = lambda p: np.log(np.clip(p, 1e-6, 1 - 1e-6) / (1 - np.clip(p, 1e-6, 1 - 1e-6)))
    return (1 / (1 + np.exp(-(lo(own) * (1 - u) + lo(ukv) * u)))).astype(np.float32)
