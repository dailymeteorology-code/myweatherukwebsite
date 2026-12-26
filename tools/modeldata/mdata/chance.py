"""The chance of rain of MWUK (`rain_chance`, 26 Dec 2026): in how many of a hundred such cases 0.1 mm or more falls at a place in
the hour up to a step (in the three hours up to it from T+51, in the six from T+126).

Until now a place's chance was the share of the ground within 10 km of it on which one map has rain. One map cannot say how sure
it is: at 118 starts (January to December 2026, T+3 to T+48, what the radar then saw, at places 120 km and more within its sight)
MWUK's said 0 % in 80 of 100 hours, and it rained in 6 % of those; it said 100 % in 6 of 100, and it rained in 81 %. Its members
can say it, for they do not agree:

  1. Each member that has 0.1 mm/h at a place, its rain read as the radar's (`rates`), votes for rain with what it counts in the
     blend at that lead. The votes are counted on the ground within some 60 km (ABOUT_KM), for nobody can tell to the kilometre
     where a shower goes: at the place alone they tell less (Brier skill .337 against .397), and on 10 km (.369) or 160 km (.363).
  2. How often it rained when so many voted for it (HOUR): where half of the votes were for it 66 times in a hundred at T+3 and 57
     at T+48, where none was 0.2 and 0.8 times.
  3. In the first hours the radar has its say, carried along with the rain (ahead.seen): how much of the ground within 25 km its
     image has wet, less with every hour of the image's age (RADAR, FADE), and less near where its sight ends.
  4. An hour that has gone by has no chance any more. It is 100 where the radar's scans say that 0.1 mm or more fell in it and 0
     where they do not. (Out of its sight nobody saw it, and the members' chance stays.)
  5. Past T+48 a step is of three or six hours, and the way is the same with numbers of its own (LATER, SIX).

The Brier skill (1: always right; 0: no better than always saying how often it rains at that lead), on weeks the numbers were not
found on, at those places:

                               T+3    6    9   12   18   24   36   48   mean  winter
    this                      .481 .461 .419 .397 .379 .392 .320 .320   .396    .384
    MWUK's map within 10 km   .350 .311 .255 .227 .200 .207 .113 .111   .222    .200
    the UKV's                 .311 .277 .210 .177 .144 .162 .051 .031   .170    .145

It means what it says: where it gave 10 to 20 % it rained in 14 of 100, 30 to 40 % in 35, 50 to 60 % in 54, 70 to 80 % in 76, 90 %
and more in 94 (in winter 15, 35, 54, 74 and 93). With the radar in it, one hour and a quarter past its image it has .560 in place
of .453 (the map with the radar in it, within 10 km: .432), two hours and a quarter past it .508 in place of .456 (.359), measured
on 78 starts it was not found on. Three hours at T+60 72 96 120 have .308 .355 .237 .093, six at T+144 and 168 .092 and .108 (59
starts, only the world's models being kept for those). From ten days on it no longer knows better than how often it rains; at T+336
it says so, 38 % of six hours, everywhere. The same reading at 47 airports of the Continent, with no radar and no UKV in it, has .387
by what they reported, where the Met Office Global's share within 24 km has .263: it is not only right where it was found.

A day's chance is not its likeliest hour's: src/lib/rainChance.js joins the hours.
"""
from __future__ import annotations

import numpy as np

from . import ahead
from .common import GRIDS

RAIN = 0.1                                 # mm/h: a member that has so much votes for rain; mm: so much in the time is rain
ABOUT_KM, SIGHT_KM = 30.0, 12.5            # the ground about a place that votes are counted on, and what the radar has wet (a gaussian's sd)
LEAST = 0.0002                             # the votes are never read as fewer (a share)
# What the logit of the chance is made of, by the share v of the votes, x = `_logit`(v):
HOUR = 0.2713, 0.7078, 1.0278, -0.1442, -0.0827                      # of an hour: a + b ln(v + LEAST) - c ln(1.01 - v) + ln(T / 12) (d + e x)
LATER, SIX = (0.4052, 0.3630, -1.0187, -0.2882), 0.3858              # of three hours: a + b x + ln(T / 96) (d + e x); so much more of six
FITTED = (3, 48), (51, 336)                # the leads those were found at: past either end they stay
RADAR, FADE = (1.0990, -0.7785, 0.9215), 0.4                         # the radar adds exp(-FADE x its image's age in hours) (a + b logit + c x), x that of the ground it has wet
MADE = 1                                   # raised when the way it is made changes (consensus.ConsensusModel.made)


def _logit(v, least=LEAST):
    """ln(v / (1 - v)) of a share, kept off its ends."""
    return np.log((v + least) / (1.01 - v))


_LO, _HI = _logit(0.0), _logit(1.0)
_AT = np.linspace(_LO, _HI, 255)           # the votes as they are kept: 255 steps of their logit, and 255 where nobody has any
_SHARE = np.append(np.clip((1.01 * np.exp(_AT) - LEAST) / (1 + np.exp(_AT)), 0, 1), np.nan)


def _blocks(a, n):
    """The mean of every n x n cells."""
    a = np.asarray(a, np.float32)
    return a if n == 1 else a.reshape(a.shape[0] // n, n, a.shape[1] // n, n).mean((1, 3))


def _about(part, whole, cells):
    """How much `part` is of `whole` on the ground about each cell (a gaussian so many cells wide)."""
    from scipy import ndimage
    p, w = (ndimage.gaussian_filter(a, cells, mode='constant', truncate=3) for a in (part, whole))
    return np.where(w > 1e-3, p / np.maximum(w, 1e-3), np.nan)


def _size(grid):
    """(how many of the grid's cells a side make one that votes are counted for, how wide that is in km, their rows and columns)."""
    g = GRIDS[grid]
    n = 2 if g['dx'] < 4000 else 1
    return n, n * g['dx'] / 1000.0, (g['ny'] // n, g['nx'] // n)


def votes(run, grid, made, h, got):
    """The members' votes for rain at T+h, counted on the ground about every place: once, and kept (ahead.aside), as numbers of
    _SHARE. `got` gives [(how much a member counts, all over or by place; its rain; from how much on it votes for rain)]."""
    n, km, shape = _size(grid)

    def count():
        wet = every = 0
        for s, a, least in got():
            wet, every = wet + np.float32(s) * (a >= least), every + np.float32(s) * np.isfinite(a)
        v = _about(_blocks(wet, n), _blocks(every, n), ABOUT_KM / km)
        return np.where(np.isfinite(v), np.rint((_logit(np.clip(np.nan_to_num(v), 0, 1)) - _LO) / (_HI - _LO) * 254), 255)
    return ahead.aside(run, f'{grid}.votes{made}', h, np.uint8, shape, count)


def members(h, hours):
    """The logit of the chance that it rains in so many hours up to T+h, for every number of _SHARE."""
    v = _SHARE
    if hours < 2:
        a, b, c, d, e = HOUR
        return a + b * np.log(v + LEAST) - c * np.log(1.01 - v) + np.log(np.clip(h, *FITTED[0]) / 12) * (d + e * _logit(v))
    a, b, d, e = LATER
    return a + b * _logit(v) + np.log(np.clip(h, *FITTED[1]) / 96) * (d + e * _logit(v)) + SIX * (hours > 3)


def _inside(ok, km, over):
    """How far in each cell is from where there are none: 0 there, 1 from so many km on."""
    from scipy import ndimage
    return ahead._ease(ndimage.distance_transform_edt(np.pad(ok, 1))[1:-1, 1:-1] * km / over).astype(np.float32)


def _with_radar(m, run, h, n, km):
    """The logit with what the radar's image says of the hour up to T+h, carried there."""
    got = ahead.seen(run, h)
    if got is None:
        return m
    a, age = got
    whole = _blocks(np.isfinite(a), n)
    x = _logit(np.clip(np.nan_to_num(_about(_blocks(a >= RAIN, n), whole, SIGHT_KM / km)), 0, 1), 0.001)
    w = _inside(whole >= 0.5, km, ahead.EDGE_KM[0]) * np.exp(-FADE * age)
    return m + w * (RADAR[0] + RADAR[1] * m + RADAR[2] * x)


def field(run, h, hours, grid, ballots):
    """The chance (%) that it rains in so many hours up to T+h, on a grid. `ballots`: its `votes`."""
    from scipy import ndimage
    n, km, _ = _size(grid)
    m = members(h, hours)[ballots].astype(np.float32)
    near = grid == 'uk' and hours < 2 and h <= 48
    fell = (ahead.kept(run) or ({}, None, None, {}))[3].get(h) if near else None
    if near and fell is None:
        m = _with_radar(m, run, h, n, km)
    p = 1 / (1 + np.exp(-m))
    if n > 1:
        p = ndimage.zoom(p, n, order=1, mode='nearest', grid_mode=True)
    if fell is not None:                                   # an hour gone by: it rained there, or it did not
        ok = np.isfinite(fell)
        w = _inside(ok, km / n, ahead.EDGE_KM[1])
        p = np.where(ok, w * (np.nan_to_num(fell) >= RAIN - 1e-3) + (1 - w) * p, p)
    return (100 * p).astype(np.float32)
