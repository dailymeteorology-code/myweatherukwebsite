"""MWUK's visibility and its chance of fog (`vis` and `fog_chance`, 27 Dec 2026).

Its visibility was the middle of those of its members that give one. A model gives fog where its own air is full to the brim, few do
that at the same place and hour, and the middle of them hardly ever does: measured at 86 start times from January to December 2026,
3 to 69 hours ahead, against what 156 weather stations of the UK and Ireland reported, it had fog (under 1 km) 0.17 times as often as
it came, and mist (under 5 km) 0.29 times. The UKV's own, which places showed, had 0.32 and 0.27 times as much.

What tells fog is not a model's visibility but how damp several of them have the air. From the UKV, ICON-EU, the Met Office Global,
ECMWF's IFS and its AI model (GFS, for one, only made it worse):

  1. how near the air is to its dew point: a member counts 1 where the two are the same, less the further they are apart and
     nothing from 1 C on, and the same again to 3 C. The means of the five. (In a frost the dew point, which is given over water,
     is still some way under the temperature when the air is full over ice: FROST. Not in a deep one, which seldom has fog;)
  2. their wind, the pressure, the sun's height;
  3. the ground: hills standing in the cloud, and how much land there is about;
  4. for mist and what lies beyond, the Met Office Global's visibility too. For fog no model's visibility told anything more.

They make two sums, one fitted to fog and one to mist (FOG, MIST: the logit of the chance of each). The chance of fog is the first as
it is. The visibility is read from both so that every figure is given as often as it is seen (VIS_FOG, VIS): under 1 km exactly where
the chance of fog is 18 in 100 or more.

On weeks the numbers were not found on (126,668 reports at 156 stations): how much of the fog and mist that came was said, how much of
what was said came, and how often it was said for every time it came:

                               fog, under 1 km       mist, under 5 km     dense, under 200 m
    this                        32 %  32 %  1.00      45 %  45 %  1.01      24 %  24 %  1.00
    MWUK's, before               5 %  27 %  0.17      13 %  45 %  0.29       4 %  13 %  0.27
    the UKV's                   10 %  31 %  0.32      13 %  48 %  0.27       8 %  14 %  0.53
    the Met Office Global's     10 %  27 %  0.38      35 %  32 %  1.07      11 %  13 %  0.79
  on winter nights and mornings (November to February, 21 to 09 UTC):
    this                        44 %  34 %  1.30      54 %  46 %  1.17
    MWUK's, before               5 %  22 %  0.23      16 %  44 %  0.36
    the UKV's                   12 %  29 %  0.42      19 %  50 %  0.38

Of the hours it gives fog, 57 in 100 have a report of it within three hours, and 63 in 100 have mist or fog at the hour itself. The
chance means what it says: where it gave 2 to 5 % fog came in 4 of 100 cases, 10 to 20 % in 16, 20 to 30 % in 24, 30 to 40 % in 36,
40 to 50 % in 46. Its skill (1 for always right, 0 for always saying how often it comes) is .145: .17 to T+12, .11 to T+24, .14 to
T+69, .10 at T+96 and 120, .04 at T+144. On the ninth day nothing is left, so the layers end at a week, with the Met Office Global.
It would be .166 if the map knew how high a station stands above the ground of its cell. At seven platforms in the North Sea fog came
in 1.1 % of cases and was said in 0.6; the mist needed a number of its own there (SEA), found on them.

Over the rest of Europe the same sums were tried at 47 airports of the Continent (forty of the start times, 6 hours to 5 days ahead,
with the Met Office Global and ECMWF's two alone: nobody keeps ICON-EU). The chance had a skill of .19 as it was and .20 a little
drawn in; but fog was said 1.9 times as often as it came. So there the sums are read by numbers of their own (ABROAD), found on those
airports. On start times they were not found on: of the fog that came 38 % was said, and of what was said 38 % came (the Met Office
Global's own visibility: 29 and 35); of the mist 49 and 49 (31 and 31).

What the stations report at the start adds much where the station stands for some hours (.39 one hour on, .23 three, .18 six), but
little 20 km away, so it is left out of the map; a place's page has it from what is measured near it.
"""
from __future__ import annotations

import threading
from datetime import timedelta

import numpy as np

from . import ahead, weights as W
from .common import GRIDS, encode, grid_of, lonlat, static_root

LAYERS = ('vis', 'fog_chance')
WHO = ('ukv', 'icon', 'icon_europe', 'mo_global', 'ifs', 'aifs')              # whose air they are made from (ICON-EU by its name on either map)
AIR, SKY = ('t2', 'td2', 'wind10'), ('mslp', 'vis')                           # what of it, and what of the Met Office Global's besides
MIN = 3                                                                       # so many of them at a step, or there is none
MPH = 0.44704                                                                 # m/s: the numbers below are for a wind in m/s
FROST = 0.09, 6.0                                                             # the air of a frost is full (over ice) so much of a degree short of its dew point for a degree of frost, to so many
COLDEST = -34.5                                                               # C: the frames of the dew point end just below
# What each sum is made of: `damp1` and `damp3` the members' nearness to the dew point (1 there, 0 from 1 and 3 C on), `wind`, `calm`
# (what it falls short of 3 m/s), `hill` (hundreds of metres the ground stands above that around it) and `land` (its share of the 22 km
# about a place, half at least), both also by damp3, the pressure (tens of hPa over 1013), the sine of the sun's height and that by day.
FOG = dict(one=-5.3683, damp1=4.1621, damp3=4.0328, wind=-0.1195, calm=0.1564, hill=-0.3929, land=-0.8979, damp_hill=1.2821,
           damp_land=-1.2035, pressure=0.1832, sun=0.1952, day=0.9881)
MIST = dict(one=-3.4708, damp1=1.7024, damp3=4.9657, wind=0.1731, calm=0.4830, hill=-0.3136, land=0.0189, damp_hill=0.9036,
            damp_land=-1.5623, pressure=0.0887, sun=0.1372, day=0.4804)
HILLS = -2.0, 1.1                                                             # as far as the stations' own ground goes: higher hills count as those
CLEAR = (4.0, -0.6893, -0.7513), (0.7, 0.0523)                                # the mist's from the Global's visibility v: ln v, and what it falls short of ln 4 and ln 0.7
SEA = -0.953                                                                  # and out at sea (in full with no land in the 22 km, nothing from 30 % of it on)
# The sums at which so many km are given: as often as such a visibility, or a lower one, is seen.
VIS_FOG = (-0.125, 0.1), (-0.775, 0.2), (-1.013, 0.3), (-1.241, 0.5), (-1.528, 1.0)
VIS = ((0.269, 1), (0.081, 1.5), (-0.111, 2), (-0.473, 3), (-0.775, 4), (-1.009, 5), (-1.213, 6), (-1.572, 8), (-1.882, 10), (-2.155, 12),
       (-2.535, 15), (-3.077, 20), (-3.517, 25), (-3.836, 30), (-4.238, 40), (-4.498, 50), (-4.698, 60))
ABROAD = (-0.36, 0.91), (0.74, 0.25)                                           # beyond the UK's map: the chance's is a + b times the sum of fog; for the visibility the two count so much less
MADE = 1                                                                      # raised when the way they are made changes (ConsensusModel.made)

_FIXED, _LOCK = {}, threading.Lock()


def needs(mid):
    """A member's layers that the two are made from; None of one that has no part in them."""
    return None if mid not in WHO else AIR + SKY if mid == 'mo_global' else AIR


# ── what never changes ──────────────────────────────────────────────────
class _Place:
    """Of a grid's cells: the ground, and where the sun is over them."""

    def __init__(self, grid):
        from scipy.ndimage import gaussian_filter, uniform_filter
        g = GRIDS[grid]
        km, shape = g['dx'] / 1000.0, (g['ny'], g['nx'])
        lon, lat = (np.radians(np.asarray(a, np.float32)) for a in lonlat(grid))
        self.lon, self.sin, self.cos = lon, np.sin(lat), np.cos(lat)
        z, land = self._static(grid, 'orog.npy', shape), self._static(grid, 'land_mask.npy', shape)
        self.hill = np.float32(0) if z is None else np.clip((z - gaussian_filter(z, W.ROUND_KM / km)) / 100, *HILLS)
        about = np.float32(1) if land is None else uniform_filter(land, 2 * int(11 / km) + 1)
        self.land, self.sea = np.maximum(about, 0.5), np.maximum(1 - about / 0.3, 0)

    @staticmethod
    def _static(grid, name, shape):
        try:
            a = np.nan_to_num(np.load(static_root(grid) / name).astype(np.float32))
        except Exception:
            return None
        return a if a.shape == shape else None

    def sun(self, t):
        """The sine of the sun's height at a time (UTC)."""
        dec = np.radians(-23.44 * np.cos(2 * np.pi * (t.timetuple().tm_yday + 9) / 365))
        turn = np.radians(15 * (t.hour + t.minute / 60 - 12))
        return self.sin * np.float32(np.sin(dec)) + self.cos * np.float32(np.cos(dec)) * np.cos(self.lon + np.float32(turn))


def place(grid):
    with _LOCK:
        if grid not in _FIXED:
            _FIXED[grid] = _Place(grid)
        return _FIXED[grid]


# ── the members at one hour ─────────────────────────────────────────────
def damp(t, td, wind):
    """What a member has for the sums, from its temperature and dew point (C) and its wind (mph): [damp1, damp3, wind in m/s]."""
    d = np.maximum(t - td - np.float32(FROST[0]) * np.clip(-t, 0, FROST[1]), 0)
    d = np.where(td > COLDEST, d, 3)                          # (as cold as that both read the same, whatever they were)
    return [np.maximum(1 - d, 0), np.maximum(1 - d / 3, 0), wind * np.float32(MPH)]


def _nine(a):
    """The mean of the nine cells about each: a frame keeps a third of a degree, and nine cells of 2 km together are finer."""
    from scipy.ndimage import uniform_filter
    ok = np.isfinite(a)
    if ok.all():
        return uniform_filter(a, 3)
    n = uniform_filter(ok.astype(np.float32), 3)
    return np.where(ok, uniform_filter(np.where(ok, a, 0), 3) / np.maximum(n, 0.1), np.nan)


def members(m, run, h):
    """[(member, its `damp` at T+h, None)], the Met Office Global first and with [its pressure in hPa, the logarithm of its visibility in
    km] for None: each on the grid it is kept on (of the wide grid the part over the UK, for the UK's map)."""
    vt, box = run + timedelta(hours=h), W.ground(m).box if m.grid == 'uk' else ...

    def get(mid, mrun):
        lead, near = (vt - mrun).total_seconds() / 3600, grid_of(mid) == 'uk'
        if near and m.grid != 'uk':
            raise KeyError('the UKV has its say in the UK\'s own, laid in over this')
        lo, hi = W._between(m, mid, mrun, lead)

        def one(var):
            a = m._raw(mid, mrun, var, lo)[... if near else box]
            return a if hi == lo else a + np.float32((lead - lo) / (hi - lo)) * (m._raw(mid, mrun, var, hi)[... if near else box] - a)
        t, td, wind, *sky = (one(v) for v in needs(mid))
        if near:
            t, td = _nine(t), _nine(td)
        return mid, damp(t, td, wind), [sky[0], np.log(np.clip(sky[1], 0.05, 40))] if sky else None
    of = m.members(run, LAYERS[0], h)
    got = m._first([x for x in of if x[0] == 'mo_global'], get)                # first of all: where it ends the layers do
    if got:
        got += m._first([x for x in of if x[0] != 'mo_global'], get)
    if len(got) < MIN:
        raise KeyError(f'{m.label}: {len(got)} of the members whose air makes the fog at T+{h}' if got else f'{m.label}: no Met Office Global at T+{h}')
    return got


def together(m, got):
    """The means of the members' `damp`, and the Met Office Global's own, on m's grid."""
    sky = got[0][2]
    if m.grid != 'uk':
        from .europe import mean
        mids = [mid for mid, *_ in got]
        return [mean(list(x), mids) for x in zip(*(d for _, d, _ in got))] + sky
    g = W.ground(m)
    here, wide = ([d for _, d, _ in got if (d[0].shape == g.shape) == own] for own in (True, False))
    there = [np.isfinite(d[2]) for d in here]                 # (ICON-EU ends short of the map's north-western corner)
    n = sum(1.0 if ok.all() else ok for ok in there) + np.float32(len(wide))
    out = []
    for k in range(3):                                        # (those of the wide grid joined there, and drawn up once)
        a = g.up(sum(d[k] for d in wide)) if wide else np.float32(0)
        out.append((sum((np.where(ok, d[k], 0) for ok, d in zip(there, here)), a) / n).astype(np.float32))
    return out + [g.up(a) for a in sky]


# ── the two layers ─────────────────────────────────────────────────────
def sums(grid, t, damp1, damp3, wind, pressure, seen):
    """The two sums (FOG, MIST) at a time over a grid's cells (`seen`: the logarithm of the Global's visibility)."""
    g = place(grid)
    sun = g.sun(t)
    parts = dict(damp1=damp1, damp3=damp3, wind=wind, calm=np.maximum(3 - wind, 0), hill=g.hill, land=g.land, damp_hill=damp3 * g.hill,
                 damp_land=damp3 * g.land, pressure=(pressure - 1013) / 10, sun=sun, day=np.maximum(sun, 0))
    fog, mist = (sum((np.float32(by[k]) * a for k, a in parts.items()), np.float32(by['one'])) for by in (FOG, MIST))
    (at, own, short), (low, lower) = CLEAR
    return fog, mist + own * seen + short * np.maximum(np.log(at) - seen, 0) + lower * np.maximum(np.log(low) - seen, 0) + SEA * g.sea


def read(fog, mist, grid='uk'):
    """(the visibility in km, the chance of fog in per cent) of the two sums on a grid."""
    chance = fog
    if grid != 'uk':
        (a, b), (less, lesser) = ABROAD
        chance, fog, mist = a + b * fog, fog - less, mist - lesser
    s, km = np.array(VIS_FOG[::-1]).T
    slope = np.log(VIS_FOG[-1][1] / VIS_FOG[2][1]) / (VIS_FOG[2][0] - VIS_FOG[-1][0])                     # past 1 km as steep as from 300 m to it
    near = np.interp(fog, s, np.log(km)) + slope * np.maximum(s[0] - fog, 0)
    s, km = np.array(VIS[::-1]).T
    far = np.interp(mist, s, np.log(km))
    return np.exp(np.minimum(near, far)).astype(np.float32), (100 / (1 + np.exp(-chance))).astype(np.float32)


def field(m, run, h, var):
    """One of the two at T+h, on m's grid. They are worked out together, once, and kept for the other as the numbers of their frames."""
    from .models import VARIABLES
    from .point import _lut
    size = GRIDS[m.grid]

    def both():
        got = read(*sums(m.grid, run + timedelta(hours=h), *together(m, members(m, run, h))), m.grid)
        return np.stack([encode(a, VARIABLES[v]) for v, a in zip(LAYERS, got)])
    q = ahead.aside(run, f'{m.grid}.fog{m.made[var]}', h, np.uint8, (2, size['ny'], size['nx']), both)
    return _lut(VARIABLES[var])[q[LAYERS.index(var)]]
