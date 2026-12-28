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
  3. In the first hours the radar has its say: its image is carried along with the rain through the whole hour (ahead.through),
     and it counts how much of the ground about gets 0.1 mm so (SIGHT_KM: the older the image, the wider about), less with every
     hour of the image's age (RADAR, FADE), and less near where its sight ends.
  4. An hour that has gone by has no chance any more. It is 100 where the radar's scans say that 0.1 mm or more fell in it and 0
     where they do not. (Out of its sight nobody saw it, and the members' chance stays.)
  5. Past T+48 a step is of three or six hours, and the way is the same with numbers of its own (LATER, SIX).
  6. From there on (27 Dec 2026) it counts as well how many of ECMWF's own forecasts bring rain: 30 of its two ensembles' to T+144
     and 50 after (mdata/world.py reads them for the Location page), in the six hours in which the step lies, on the ground about the
     place (SHARE, OVER_KM). From T+120 to T+240 the members' votes lose their say to them, for by then they tell nothing, and
     where ECMWF's forecasts end the members are alone again (UPTO).
  7. At home (28 Dec 2026) a member votes there a second time, by what it lets FALL in the three or six hours: its rate at a step's
     end says nothing of a shower that has gone through since the last. It is wet from the amount on that makes it so as often as
     the radar has 0.1 mm (AS_WET), and the further ahead the wider the ground these votes are counted on (FALLS, FALLS_KM): the
     votes of 1 lose their say to them from T+84 to T+159.

The Brier skill (1: always right; 0: no better than always saying how often it rains at that lead), on weeks the numbers were not
found on, at those places:

                               T+3    6    9   12   18   24   36   48   mean  winter
    this                      .481 .461 .419 .397 .379 .392 .320 .320   .396    .384
    MWUK's map within 10 km   .350 .311 .255 .227 .200 .207 .113 .111   .222    .200
    the UKV's                 .311 .277 .210 .177 .144 .162 .051 .031   .170    .145

It means what it says: where it gave 10 to 20 % it rained in 14 of 100, 30 to 40 % in 35, 50 to 60 % in 54, 70 to 80 % in 76, 90 %
and more in 94 (in winter 15, 35, 54, 74 and 93).

With the radar in it, by how old its image is when the hour ends (71 starts of 2026, and 40 for the first and the last three; on weeks
the numbers were not found on, 80 km and more within its sight). Until 28 Dec 2026 its rain was looked at where it is when the hour
ends: a shower that crossed a place within the hour counted next to nothing there (Glasgow that day: rain in 30 of the next 61 minutes
by the radar, 24 and 10 % for the two hours).

                              0.25 h  0.5   0.75    1   1.25  1.75  2.25  3.25  4.25  5.25
    the members alone          .501  .469  .469  .469   .469  .469  .468  .464  .461  .448
    where it is at the end     .670                     .562  .532  .513  .488  .482  .465
    carried through the hour   .761  .779  .754  .705   .653  .578  .538  .491  .482  .462

The next hour (1.25) was nearer on 66 of the 71 starts, and what is shown wet from 45 % on has .647 of all that was wet or shown wet in
place of .565. It means what it says in every season: 45 % came 46, 45, 48 and 40 times in 100 from winter to autumn, 75 % 74, 72, 73 and
71 times. Those are the radar's five scans of the hour; with its rain followed from one to the next, so that a shower which passes
between two of them counts, 45 % came 46 to 51 times. (The numbers are midway between the two.)

Past two days, at 59 starts and again on weeks the numbers were not found on (of those days only the world's models are kept, and
sixteen of ECMWF's forecasts were read):

                                   three hours at T+60   72   96  120    six at T+144  168  240
    this                                          .341 .375 .276 .141           .151 .170 .051
    by the members' votes alone                   .309 .355 .238 .095           .095 .117 .001
    how many of ECMWF's bring rain, as it is      .045 .094 -.007 -.172         .069 .132 .062

With numbers from the 31 starts of September to December the 28 of January to August went from .226 to .265 at T+60 to 120, from
.089 to .177 at T+144 and 168 and from -.005 to .089 at T+240, nearer on 25 of the 28. Where it says 15 % it rains in 14 of 100, 35 %
in 36, 55 % in 55, 75 % in 72. By themselves ECMWF's forecasts have it too often (40 % where it rains in 23, T+60 to 120). How much
each of them has, their middle, or the two ensembles apart told no more. Past T+264 the members are alone and know no better than how
often it rains; at T+336 it says so, 38 % of six hours, everywhere.

The same reading at 47 airports of the Continent, with no radar and no UKV in it, has .387 by what they reported, where the Met
Office Global's share within 24 km has .263: it is not only right where it was found. Past two days it has .299 there at T+60 to 120
and .182 at T+144 and 168, and had .237 and .083 by the votes alone (28 starts).

What 7 is worth, on weeks its numbers were not found on (59 starts; without it and with it; a half-day and a day as the page joins
them, src/lib/rainChance.js). The numbers without it were found on the same 10th days it is measured on here, so there it is no worse:

                     a step of it       half a day         a day
    the 4th day      .298    .304       .411    .425       .440    .463
    the 7th          .188    .212       .236    .268       .278    .319
    the 10th         .069    .076       .096    .092       .121    .111

Nearer on 40 of the 59 starts on the 4th day and on 37 on the 7th, in every season and in every part of the country. In the first two
days it is worth nothing, for there the steps are of an hour. And on the Continent it is no better: at 140 rain gauges of Germany and
Sweden (28 starts, January to August) .276 on the 4th day in place of .288, for it says rain more often than it comes there. So
Europe's map does without it (europe.ConsensusEurope.BY_FALLS), and the UK's goes over into the way without it away from home (`_home`).

A day's chance is not its likeliest hour's: src/lib/rainChance.js joins the hours.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import numpy as np

from . import ahead
from .common import DATA, GRIDS, _replace, lonlat

RAIN = 0.1                                 # mm/h: a member that has so much votes for rain; mm: so much in the time is rain
ABOUT_KM = 30.0                            # the ground about a place that votes are counted on (a gaussian's sd)
SIGHT_KM = 4.0, 2.5                        # and that what the radar's rain wets is counted on: so many km, and so many more with every hour of the image's age
LEAST = 0.0002                             # the votes are never read as fewer (a share)
# What the logit of the chance is made of, by the share v of the votes, x = `_logit`(v):
HOUR = 0.2713, 0.7078, 1.0278, -0.1442, -0.0827                      # of an hour: a + b ln(v + LEAST) - c ln(1.01 - v) + ln(T / 12) (d + e x)
LATER, SIX = (0.4052, 0.3630, -1.0187, -0.2882), 0.3858              # of three hours: a + b x + ln(T / 96) (d + e x); so much more of six
FITTED = (3, 48), (51, 336)                # the leads those were found at: past either end they stay
RADAR, FADE = (0.220, -1.055, 1.155), 0.5                            # the radar adds exp(-FADE x its image's age in hours) (a + b logit + c x), x that of the ground its rain wets in the hour
# past T+48 with ECMWF's forecasts: a + b logit + c x, x that of the share of them with rain on the ground about (a gaussian's sd in km); a, b, c at T+120 and before it, and at T+240
SHARE, SHARE_AT, OVER_KM = ((-0.448, -0.075), (0.589, 0.0), (0.505, 0.889)), (120, 240), 28.0
# and where what the members let fall over the whole step is counted as well (`falls`): a + b logit + c x + d y, y that of the share of them that is wet by it, at the
# middle of the 4th, the 7th and the 10th day; on the ground about, further ahead a wider one (a gaussian's sd in km)
FALLS, FALLS_AT, FALLS_KM = ((-0.21, -0.27, -0.34), (0.39, 0.0, 0.0), (0.27, 0.49, 0.68), (0.33, 0.42, 0.13)), (84, 159, 231), (80, 120, 120)
# From how much on (mm) a member is wet as often as the radar has 0.1 mm, in three hours and in six (of the 4th and the 7th day after those starts, the UKV's
# of the first; the UKV, ICON-EU and ARPEGE do not go so far as the steps of six). GDPS and ARPEGE, which are kept for weeks only: as often as the others
# in the runs of 26 and 27 December
AS_WET = {
    'ukv': (0.064, 0.064), 'icon': (0.135, 0.135), 'mo_global': (0.146, 0.21), 'ifs': (0.256, 0.413), 'aifs': (0.416, 0.547),
    'gfs': (0.176, 0.22), 'aigfs': (0.274, 0.464), 'gdps': (0.13, 0.35), 'arpege': (0.12, 0.12)}
HOME, HOME_KM = (-10.6, 1.9, 49.9, 60.9), (100, 400)                 # where that is so: the British Isles (west, east, south, north), whole so many km about them and not at all so many off
UPTO = 240, 264                                                      # from where to where that goes over into the members' alone, for there the forecasts end
ENS, ENS_KEEP = DATA / 'world' / 'rain', 6                           # those shares (`keep_share`), of so many of ECMWF's runs
MADE = 3                                   # raised when the way it is made changes (consensus.ConsensusModel.made)


def _logit(v, least=LEAST, top=0.01):
    """ln(v / (1 - v)) of a share, kept off its ends."""
    return np.log((v + least) / (1 + top - v))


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


def _counted(got, grid, about):
    """How much of the members votes for rain on the ground about every place (a gaussian so many km wide), 0 to 1; NaN where none is.
    `got`: [(how much a member counts, all over or by place; its rain; from how much on it votes for rain)]."""
    n, km, _ = _size(grid)
    wet = every = 0
    for s, a, least in got:
        wet, every = wet + np.float32(s) * (a >= least), every + np.float32(s) * np.isfinite(a)
    v = _about(_blocks(wet, n), _blocks(every, n), about / km)
    return np.where(np.isfinite(v), np.clip(np.nan_to_num(v), 0, 1), np.nan)


def votes(run, grid, made, h, got):
    """The members' votes for rain at T+h, counted on the ground about every place: once, and kept (ahead.aside), as numbers of
    _SHARE. `got` gives them, as `_counted` takes them."""
    def count():
        v = _counted(got(), grid, ABOUT_KM)
        return np.where(np.isfinite(v), np.rint((_logit(np.nan_to_num(v)) - _LO) / (_HI - _LO) * 254), 255)
    return ahead.aside(run, f'{grid}.votes{made}', h, np.uint8, _size(grid)[2], count)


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
    """The logit with what the radar's image says of the hour up to T+h, carried through it."""
    got = ahead.through(run, h)
    if got is None:
        return m
    a, age = got
    whole = _blocks(np.isfinite(a), n)
    x = _logit(np.clip(np.nan_to_num(_about(_blocks(a >= RAIN, n), whole, (SIGHT_KM[0] + SIGHT_KM[1] * age) / km)), 0, 1), 0.003)
    w = _inside(whole >= 0.5, km, ahead.EDGE_KM[0]) * np.exp(-FADE * age)
    return m + w * (RADAR[0] + RADAR[1] * m + RADAR[2] * x)


# ── how many of ECMWF's forecasts bring rain ────────────────────────────
def keep_share(run, wet):
    """Keeps, of a run of ECMWF's two ensembles, how many in a hundred of its forecasts have rain in the six hours up to each step:
    {step: rows from 90 N, columns from 180 W, a quarter of a degree apart} (mdata/world.py counts them)."""
    ENS.mkdir(parents=True, exist_ok=True)
    out = ENS / f'{ahead.tag(run)}.npz'
    tmp = out.with_suffix('.tmp.npz')
    np.savez_compressed(tmp, **{str(h): np.asarray(a, np.uint8) for h, a in wet.items()})
    _replace(tmp, out)
    for p in sorted(ENS.glob('*Z.npz'))[:-ENS_KEEP]:
        p.unlink(missing_ok=True)


def share_for(run):
    """Which run of ECMWF's a run of MWUK takes them from (its tag): the newest there, no more than a day older; None without one.
    Asked once, when the run is first listed (consensus.catalog_entry), so that every step of it on both maps says the same."""
    tags = [p.stem for p in ENS.glob('*Z.npz')]
    got = max((t for t in tags if t <= ahead.tag(run)), default=None)
    return got if got and run - _of(got) <= timedelta(hours=24) else None


_of = lambda t: datetime.strptime(t, '%Y%m%dT%H%MZ').replace(tzinfo=timezone.utc)             # noqa: E731
_CELLS = {}


def cells(grid):
    """Where the places votes are counted for lie on the quarter degree: (rows from 90 N, columns from 180 W), in cells."""
    if grid not in _CELLS:
        lon, lat = lonlat(grid)
        n = _size(grid)[0]
        _CELLS[grid] = tuple(_blocks(a, n) for a in ((90 - lat) * 4, (lon + 180) * 4))
    return _CELLS[grid]


def share(ens, run, h, hours, grid):
    """The share of ECMWF's forecasts (0-1) that have rain in the six hours in which the hours up to T+h of a run lie, at the places
    votes are counted for; of two such times, each for as much of the hours as it has. None past their end, or if they are gone."""
    from scipy import ndimage
    end = (run - _of(ens)).total_seconds() / 3600 + h
    first = int(6 * ((end - hours) // 6 + 1))
    try:
        with np.load(ENS / f'{ens}.npz') as z:
            got = [(min(end, s) - max(end - hours, s - 6), z[str(s)]) for s in range(first, int(np.ceil(end / 6)) * 6 + 1, 6)]
    except (OSError, KeyError):
        return None
    a = sum(np.float32(w / hours / 100) * x for w, x in got)
    s = ndimage.map_coordinates(np.concatenate([a, a[:, :1]], 1), cells(grid), order=1, mode='nearest', output=np.float32)
    return ndimage.gaussian_filter(s, OVER_KM / _size(grid)[1], mode='nearest', truncate=3)


_HOMES = {}


def _home(grid):
    """How much what the members let fall counts at the places votes are counted for: 1 at home, 0 far from it."""
    if grid not in _HOMES:
        n = _size(grid)[0]
        lon, lat = (_blocks(a, n) for a in lonlat(grid))
        west, east, south, north = HOME
        off = 111.2 * np.hypot(np.clip(np.maximum(west - lon, lon - east), 0, None) * np.cos(np.radians(lat)), np.clip(np.maximum(south - lat, lat - north), 0, None))
        _HOMES[grid] = ahead._ease((HOME_KM[1] - off) / (HOME_KM[1] - HOME_KM[0])).astype(np.float32)
    return _HOMES[grid]


def _with_share(m, s, h, y=None, home=1.0):
    """The logit with how many of ECMWF's forecasts bring rain and, so far as a place is at `home`, how many of the members are wet
    by what they let fall over the whole step (`y`)."""
    at = lambda rule, leads: [float(np.interp(h, leads, q)) for q in rule]                    # noqa: E731
    a, b, c = at(SHARE, SHARE_AT)
    x = _logit(s, 0.02, 0.02)
    out = a + b * m + c * x
    if y is not None:
        a, b, c, d = at(FALLS, FALLS_AT)
        out = out + home * (a + b * m + c * x + d * _logit(y, 0.01, 0.01) - out)
    return m + float(np.interp(h, UPTO, (1, 0))) * (out - m)


def field(run, h, hours, grid, ballots, ens=None, falls=None):
    """The chance (%) that it rains in so many hours up to T+h, on a grid. `ballots`: its `votes`; `ens`: the run of ECMWF's whose
    forecasts have a say in it past T+48 (`share_for`); `falls` gives the members' votes by what they let fall in those hours
    (as `_counted` takes them; asked only where they have a say), None where they are not counted."""
    from scipy import ndimage
    n, km, _ = _size(grid)
    m = members(h, hours)[ballots].astype(np.float32)
    if ens and hours > 1 and h < UPTO[1]:
        s = share(ens, run, h, hours, grid)
        if s is not None:
            if falls is None:
                m = _with_share(m, s, h)
            else:
                y = _counted(falls(), grid, float(np.interp(h, FALLS_AT, FALLS_KM)))
                m = _with_share(m, s, h, np.nan_to_num(y).astype(np.float32), _home(grid))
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
