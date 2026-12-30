"""MWUK (named MWUK Consensus until 16 Nov 2026): the middle of every model's forecast (16 Nov 2026, at the user's request: "a
consensus map, the median of all models", with "an agreement / spread layer").

Members. The nine single models that cover the whole of the UK and Ireland: the Met Office UKV and
Global, ECMWF IFS and AIFS, NOAA GFS and AIGFS, DWD ICON-EU, Canada's GDPS and Meteo-France's ARPEGE.
Blends and ensemble means are left out (they would count a model twice, or a smoothed one), and so are
the models that cover only part of the map (AROME, HARMONIE), whose edges would show as seams.

Runs. One every three hours. A main one (00, 06, 12 or 18 UTC) is listed once at least three members have a
whole run of that hour and six or more have one no more than 12 hours older: each member gives its newest
whole run of that hour or before that reaches two days or more, so a slow model takes part with its last run.
One between two main ones (03, 09, 15 or 21 UTC; since 26 Dec 2026) is listed once the UKV's run of that hour
is whole, about 3 3/4 hours after it, and every world model's run of the main hour before it is in (_late): on 33
start times its rain had 2.3 to 2.6 % more hits (the module's Rain) at the same hours than that main run's, 3 to 6 %
in its first six hours. Since 29 Dec 2026 (the user: "make it so the MWUK 15z run is made on all the new data not old
data") those of 03 and 15 UTC wait for ECMWF's of 00 and 12 UTC, which come out seven hours and 34 minutes after that
hour, a quarter of an hour after the UKV's (until then the IFS took part with the run before it, 9 hours old), but no
longer than WAIT; and AIGFS and ARPEGE take part with their newest run as the others do (until then with the one the
main run before has). ICON-EU takes part with its main runs only: its short ones end after two days and added nothing
to the rain. Who takes part is fixed the first time the run is listed (DATA/consensus.json), so its frames never mix
two sets of models.

Tails (17 Nov 2026, the user: "if you can extend the range of the model, please do"). Some members' runs
end early at some hours: the ECMWF IFS's 06 and 18 UTC runs at six days (its 00 and 12 UTC runs at
fifteen), the Met Office Global's 06 and 18 UTC runs at two and a half (its 00 and 12 UTC runs at
seven), most UKV runs at T+54 (its 03 and 15 UTC runs at T+120). After the IFS dropped out only AIFS,
GFS and AIGFS were left past GDPS's ten days, and the runs stopped there. A member whose run ends early
now carries on with its newest longer run no more than 12 hours older (_tails; 15 for a run between two main
ones), for the valid times its main run does not reach only, so it counts once at every step. MWUK reaches
T+360 with four members. A run listed before tails were kept uses them only past the last step it had
(`tfrom`), so the frames already made keep their members.

Steps. Every hour to T+48 (since 26 Dec 2026), every three to T+120, then every six to T+360, while at least
four members reach that far; a member with no step at that valid time is drawn between its two nearest steps
(its rain: _rate).

Layers, on the UKV's 2 km grid (the global models drawn up onto it smoothly):
  * t2, td2, wind10, gust10 and mslp (since 25 Dec 2026): the members by how much each was found to count at that
    lead time against weather stations, less their usual error, with the UKV's own detail (mdata/weights.py); the wind
    chill is that of this temperature and wind;
  * tcc, t850, z500 and (17 Nov 2026, the user: "any more
    variables you can add to the MWUK model") every layer most members give: the ground
    and sea temperature, temperature at 925, 700 and 500 hPa, humidity at 850 and 700 hPa,
    the 850 hPa height, the 1000-500 hPa thickness, wind at 925, 850, 700, 500, 300 and 250 hPa, vertical
    motion at 700 hPa, vorticity at 500 hPa, low, medium and high cloud, sunshine (downward
    solar radiation), CAPE and precipitable water: the median of the members that give it (MEDIAN);
  * precip_rate: the members' rain measured against the weather radar (the module's Rain), in the hours about its listing
    together with the radar's own (the module's Radar);
  * rain_chance (since 26 Dec 2026): in how many of 100 such cases it rains, 0.1 mm or more, in the hour up to the step (the
    three hours up to it past T+48, the six past T+120), by how many of the members have rain about there, by the radar in
    the first hours, and past two days by how many of ECMWF's 30 to 50 forecasts bring it too and by what each member lets
    fall over the whole step (mdata/chance.py);
  * vis, fog_chance (since 27 Dec 2026): the visibility, and in how many of 100 such cases there is fog (under 1 km), by how
    near its dew point five of the members have the air (mdata/fog.py), to T+168;
  * precip_total, snow_total: what falls since this run's own time, day by day the middle of the members' own (TOTALS: a
    member's run can start up to 12 hours earlier), going on from where it was when one of them ends (the module's Totals);
  * snow_depth (since 30 Dec 2026): the snow that lies, the middle half of the members' own, or worked out from the water in their lying snow
    or from what falls in them (mdata/lying.py); snow_acc is the new snow of it that settles;
  * wdir10: the direction of the members' mean wind;
  * rain_agree: the share of the members giving rain there (0.2 mm/h or more, each read as the radar's);
  * t2_spread, mslp_spread: how far apart the members are (their standard deviation);
  * ptype: the precipitation rate (precip_rate) in the kind the members give where it falls
    (16 Nov 2026, at the user's request: ConsensusModel._ptype).
The layers made from those (mdata/recipes.py: wet-bulb, humidity, humidex, cloud base, frost risk,
the 850 hPa dew point and wet-bulb potential temperature, lapse rates, Total Totals, K-index, 6 and 24
hour totals...) come by themselves, as for every model (models.py add_recipes).

Rain (25 Dec 2026, the user: "this maybe a wider problem across the board"). Until then the rate was the
members' median as well, and wrong at both ends. Every model rains too lightly over too much ground, and no
two put a band in the same place: over 142 forecasts of 17 April to 23 December 2026, 9 to 108 hours ahead,
the radar had rain on 11 % of what it sees and the median on 28 %; and 2 mm/h or more on 1.6 % and 0.2 %.
Now (mdata/rain.py) each member's rates are read as the radar's that come as often (AS_OFTEN: measured on
those forecasts), those that are a mean since the step before taken about the moment (MEANS); the members
together say where it falls, each by its share (SHARE); and that ground is given the rates they have between
them. On the same forecasts, each half read with the tables of the other, the rain covers 11 %, 2 mm/h or more
1.6 %, and the fractions skill (over 6 to 62 km, the mean of 0.1, 0.5 and 2 mm/h) is 0.465 where the median had
0.373: 0.501 and 0.430 in the first day, 0.423 and 0.245 from the fourth on. The totals are the members' own, not the
rates' (Totals, below): over a day they were near what England's rain gauges caught.

Measured again on 26 Dec 2026, for the first two days, on 118 start times of 5 January to 22 December 2026, 3 to 48
hours ahead, every week read with tables from the other weeks. Of the 2 km cells where the radar or the forecast had
0.1 mm/h or more, both had it on 33 in 100 (the hits below); the UKV alone 29, ICON-EU 30, MWUK SHORT 31. The way
stands, then. New are the tables (ICON-EU's had come from five days in December and gave it half as much ground
again as the radar at 1 mm/h) and ICON-EU counting double through the first day: 1.8 % more hits than before
(winter 2.2), on ground 1.01, 0.99, 0.98 and 0.97 times the radar's at 0.1, 0.5, 1 and 4 mm/h. Tried and left out:
shares from a free search, smoothing where it falls, narrower windows, tables by season, moving each member by what the
radar had shown three hours in. Each bought one score with another, or did nothing on weeks it had not seen.
A map for every hour does far more. On 35 of those start times, 4 to 23 hours ahead, the hours between the old
three-hourly steps have 4.6 % more hits at 0.1 mm/h and 7.4 % at 1 mm/h than the nearest of those steps gave them
(7.2 and 9.5 % four to eight hours ahead).

Radar (26 Dec 2026). The hours about the time a run is listed are made of the members' rain and the weather radar's newest
image, carried on along its motion (mdata/ahead.py: how, and what it gives): of the cells where either had 1 mm/h or more both
had it on 56 in 100 where it was 30 a quarter of an hour after the image, 35 where it was 28 an hour and a quarter after it.
precip_rate, rain_chance, ptype and precip_total have it, and what is made from them; `rain_agree` and the snow are the
members' own (a radar sees falling snow badly). `python -m mdata.ahead` makes those hours again from newer images.

Totals (26 Dec 2026). A member that ends, or whose longer run takes over, had another total than the rest, and the median
jumped as it went: on that morning's 06Z run it fell by up to 10 mm as the UKV's short run ended (T+57) and by up to 26 mm
at T+120, and as GDPS ended (T+240) by more than 1 mm on 29 % of the map, so that "rain in the last 6 hours" had holes and
rain that never fell. Now what falls from one step to the next is the difference of two medians of the same members, those
with one run that has both ends, on top of the total before it (`_total`).
The rounding stays (8 bits, 0.8 mm at 25 mm): sums of the members' hourly amounts would be finer, but the frame it is
written to is rounded as much again.
By days (28 Dec 2026). The middle of totals since the start is now one member's and now another's, so what it added over a
day well ahead was no member's day: on the seventh it had 2 mm or more 1.3 times as often as the radar. Now each day from
midnight to midnight UTC has the middle of what the members say falls in that day, and the total is one day after another
(`_days`, `_sum`). The middle is the mean of the middle half of them (`_middle_half`): as near as the median, and it says
less often that nothing falls, as it does not hang on one member and the rounding of its frame. On 59 start times of 2026 (a
good third of them from November to February), at some 860 points that the radar sees well, a day's amount was wrong by 1.93
mm instead of 1.99 in the first two days, 2.24 instead of 2.40 on the fourth and 2.80 instead of 3.01 on the seventh (in
winter 2.41, 2.48 and 3.53 instead of 2.48, 2.67 and 3.83). Nothing in it was fitted to them. Windows of 12, 6 or 3 hours
instead of 24 come a little nearer (1 to 4 %), but each is drier than the one before, and this has too little already from
the fourth day on; the mean of all members was worse, and so were the shares they have in the rain. A place's hours have
their amounts from it (mdata/point.py _mwuk_sum).

A member's layers that are not made yet are made first: those on this grid here, those on the wide
grid each in a process of its own (a process works on one grid, mdata/common.py).
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import numpy as np

from . import ahead, chance, fog, rain as R, weights as W
from .common import DATA, GRID, GRIDS, ROOT, frames_root, grid_of, lonlat, read_frame, smooth_sample, static_root, write_json

try:
    from .common import _cubic_kernel                  # numba's smooth sampler (_up_at: some cells only)
except ImportError:
    _cubic_kernel = None

MEMBERS = ('ukv', 'icon', 'mo_global', 'ifs', 'aifs', 'gfs', 'aigfs', 'gdps', 'arpege')
MEDIAN = ['t2', 'mslp', 'wind10', 'gust10', 'tcc', 't850', 'z500',
          # 17 Nov 2026: every layer five or more of the nine give (the recipes made from them come by themselves)
          'td2', 'tskin', 'windchill', 't925', 't700', 't500', 'rh850', 'rh700', 'z850', 'thick',
          'wind925', 'wind850', 'wind700', 'wind500', 'wind300', 'wind250', 'w700', 'vort500',
          'lcc', 'mcc', 'hcc', 'sw_down', 'cape_mu', 'pw', 'snow_depth']
TOTALS = ['precip_total', 'snow_total']                # running totals: each member's since this run's own time
VARS = ['precip_rate', 'rain_chance'] + MEDIAN + [*fog.LAYERS] + TOTALS + ['snow_acc', 'ptype', 'wdir10', 'rain_agree', 't2_spread', 'mslp_spread']
SRC_OF = {'rain_chance': ['precip_rate'], 'rain_agree': ['precip_rate'], 't2_spread': ['t2'], 'mslp_spread': ['mslp'], 'wdir10': ['wind10', 'wdir10'],
          'ptype': ['ptype']}          # the eight members with a type (not AIGFS); its rate is precip_rate's, all nine
RAIN = 0.2                     # mm/h: a member gives rain there
RAIN_MADE = 2                  # raised when the way the rain is made changes (ConsensusModel.made); none before 25 Dec 2026
KIND_MADE = 1                  # the same for the type of precipitation alone; none before 30 Dec 2026
# WHAT IT IS THAT FALLS, by how much of it the members have as snow. "Sleet" where that was anything from 30 to 70 per cent stood for
# their disagreement, not for sleet: airports have it in 10 of 100 reports between -1.5 and 4 C, and it was said in 25. Dunstable had
# "sleet" on 1 January 2027 while five of eight models had snow. By 3,478 reports from Europe's airports (29 and 30 December 2026, 9 to 41
# hours ahead) rain, sleet and snow are told apart rightly in 75 to 77 of 100 this way and in 68 to 69 before; between 0 and 2.5 C, 61 to 65
# instead of 48 to 50, and 79 to 84 of 100 hours of snow are said to be, instead of 60 to 65. (src/lib/ukvLocation.js has the same.)
SNOW_FROM, SLEET_FROM = 0.5, 0.4
TOTALS_MADE = 2                # the same for the totals; none before 26 Dec 2026, 1 until they were added up by days (28 Dec 2026)
MEANS = {'icon', 'icon_europe', 'ifs', 'aifs', 'aigfs', 'arpege'}   # their rate is the mean since the step before
# The rates of each member that come as often as the radar's rain.RADAR (0.05, 0.1, 0.2, 0.5, 1, 2, 4 and 8 mm/h), those
# of MEANS about the moment. From 118 start times of 5 January to 22 December 2026, 3 to 48 hours ahead (ICON-EU 108 of
# them from 10 February on, AIGFS 86). GDPS and ARPEGE, which are kept for weeks only, from 26 November (10 December) to 23
# December, brought to the whole year by how the others' read on those days.
AS_OFTEN = {
    'ukv': (0.130, 0.180, 0.267, 0.575, 1.08, 2.10, 4.27, 8.50),
    'icon': (0.294, 0.342, 0.418, 0.640, 0.968, 1.55, 2.61, 4.41),
    'mo_global': (0.240, 0.293, 0.379, 0.639, 1.03, 1.73, 3.01, 5.29),
    'ifs': (0.340, 0.377, 0.436, 0.597, 0.821, 1.20, 1.85, 2.82),
    'aifs': (0.358, 0.388, 0.432, 0.549, 0.707, 0.970, 1.39, 2.00),
    'gfs': (0.247, 0.283, 0.340, 0.525, 0.853, 1.53, 2.88, 5.35),
    'aigfs': (0.341, 0.376, 0.426, 0.561, 0.744, 1.05, 1.53, 2.22),
    'gdps': (0.329, 0.373, 0.453, 0.651, 0.960, 1.61, 2.91, 5.06),
    'arpege': (0.343, 0.387, 0.460, 0.625, 0.880, 1.45, 2.52, 4.19)}
# How much each member's rain counts, at T+18, 36, 60 and 90 (in between by the time; a share is of those there). Broad
# steps only, each a model or a pair raised or lowered alone on those forecasts: the UKV leads the first two days, the two
# AI models the fourth on, when the others put their bands apart. A free search for them did worse, on forecasts it
# had not seen, than all alike. ICON-EU, for which there was no archive then, counts double through the first day since 26
# Dec 2026: each member's share was raised and lowered by itself on 26 of AS_OFTEN's start times, and of what that gave
# only this held on the 52 from weeks it had not seen without costing anything elsewhere (rain on ~50 km and heavy rain).
SHARE_AT = (18, 36, 60, 90)
SHARE = {
    'ukv': (3, 2, 1.5, 0.5), 'icon': (2, 1.2, 1, 1), 'mo_global': (1, 1, 1, 0.7), 'ifs': (1, 1, 1, 1),
    'aifs': (0.5, 0.8, 1, 2.5), 'gfs': (0.8, 0.8, 0.8, 0.5), 'aigfs': (0.5, 0.8, 1, 2.5),
    'gdps': (1, 0.8, 0.6, 0.6), 'arpege': (1, 1, 1, 1)}
MIN_MEMBERS = 4                # a step is listed while at least this many members reach it
MIN_NOW = 3                    # and made while at least this many have a frame there
MIN_TYPED = 2                  # ptype: its rate from those, its kind while two give one (few do past T+144)
LONE_KM, DAMP = 30.0, 1.5      # and where none within so many km has any: by the air (_lone), damp by so many degrees where only its temperature is known
STATE = DATA / 'consensus.json'
# To T+360 (16 Nov 2026): GFS, IFS, AIFS and AIGFS reach it. Every hour of the first two days since 26 Dec 2026
LEADS = list(range(0, 49)) + list(range(51, 121, 3)) + list(range(126, 361, 6))
MAIN, EVERY = 6, 3             # hours: from one main run to the next, and from one run to the next (one between two main ones: `Runs`)
WAIT = timedelta(hours=5, minutes=15)     # a run between two main ones is listed without what is not in this long after its hour

SOURCE_CONS = ('MWUK: nine models as one (Met Office UKV and Global, ECMWF IFS and AIFS, NOAA GFS and AIGFS, '
               'DWD ICON-EU, ECCC GDPS, Meteo-France ARPEGE), on the UKV 2 km grid')
VARIABLES_CONS = {
    'rain_chance': dict(label='Chance of rain', unit='%', group='Precipitation', lo=0, hi=100),
    'rain_agree': dict(label='Models showing rain', unit='%', group='Precipitation', lo=0, hi=100),
    'fog_chance': dict(label='Chance of fog', unit='%', group='Cloud & visibility', lo=0, hi=100),
}

_LOCK = threading.Lock()
_POOL = ThreadPoolExecutor(6, thread_name_prefix='consensus-member')   # members' layers being made here, a few at once
_JOBS = {}                                                             # (model, run iso, var) -> its Future
_COMBINE = threading.Semaphore(3)                                      # nine full fields at once is ~40 MB: a few steps at a time


class _Ended(Exception):
    """A member's frames of a running total stop short of its run's end: (member, its run, the last step there is)."""


def share(mid, h):
    """How much a member's rain counts at T+h."""
    return float(np.interp(h, SHARE_AT, SHARE[mid]))


def _median(A):
    """The median of a stack of fields, of those there are at each place: np.nanmedian's numbers in a third of the time."""
    gap = np.isnan(A).any(0)
    with np.errstate(all='ignore'):
        out = np.median(A, 0)
        if gap.any():
            out[gap] = np.nanmedian(A[:, gap], 0)
    return out.astype(np.float32)


def _middle_half(A):
    """The mean of the middle half of a stack of fields, of those there are at each place: their values in order, from a quarter of
    them up to three quarters (of nine, the middle three in full and three quarters of the two about them)."""
    A = np.sort(A, 0)                                      # (gaps come last)
    many = np.isfinite(A).sum(0)
    out = np.full(many.shape, np.nan, np.float32)
    for n in np.unique(many[many > 0]):
        k = np.arange(n)
        w = (np.clip(np.minimum(k + 1, 0.75 * n) - np.maximum(k, 0.25 * n), 0, None) / (0.5 * n)).astype(np.float32)
        at = many == n
        if at.all():
            return np.tensordot(w[w > 0], A[:n][w > 0], 1)
        out[at] = np.tensordot(w, A[:n, at], 1)
    return out


def _utc(s):
    return datetime.fromisoformat(str(s).replace('Z', '+00:00')).astimezone(timezone.utc)


def _choose(models, R):
    """Each member's run for a Consensus run R, from the catalogue's entries: its newest whole run of
    R's hour or before, reaching two days or more, no more than 12 hours older than R; ICON-EU's a main one
    (the module's Runs)."""
    by = {m['id']: m for m in models}
    out = {}
    for mid in MEMBERS:
        best = None
        for r in by.get(mid, {}).get('runs', []):
            t = _utc(r['run'])
            if t > R or R - t > timedelta(hours=12) or not r.get('complete') or not r.get('steps') or max(r['steps']) < 48:
                continue
            if mid == 'icon' and t.hour % MAIN:            # (the module's Runs)
                continue
            if best is None or t > best[0]:
                best = (t, r['steps'])
        if best:
            out[mid] = best
    return out


def _late(chosen, R, now):
    """The members a run between two main ones still waits for: those whose run of the main hour before it is yet to come
    (GDPS has one at 00 and 12 UTC only). Nobody any more once WAIT is over, nor a model that has had none for half a day
    (it is not among the chosen)."""
    M = R - timedelta(hours=R.hour % MAIN)
    if now - R >= WAIT:
        return []
    return [m for m, (t, _) in chosen.items() if t < M and not (m == 'gdps' and M.hour % 12)]


def _reaches(t, st, vt):
    """Does a run made at t with these steps reach the valid time vt?"""
    return bool(st) and st[0] <= (vt - t).total_seconds() / 3600 <= st[-1]


def _tails(models, R, main, older=12):
    """Each member's longer run, where its main run ends early (the module's Tails): its newest whole run
    older than the main one, no more than `older` hours older than R, reaching at least half a day further."""
    by = {m['id']: m for m in models}
    out = {}
    for mid, (t0, st0) in main.items():
        end0 = t0 + timedelta(hours=max(st0))
        best = None
        for r in by.get(mid, {}).get('runs', []):
            t = _utc(r['run'])
            if t >= t0 or R - t > timedelta(hours=older) or not r.get('complete') or not r.get('steps'):
                continue
            if t + timedelta(hours=max(r['steps'])) - end0 < timedelta(hours=12):
                continue
            if best is None or t > best[0]:
                best = (t, r['steps'])
        if best:
            out[mid] = best
    return out


def _steps(R, chosen, tails=None, tfrom=-1):
    """The leads a run has: those at least MIN_MEMBERS members reach, a member by its main run or, past the
    lead tfrom, by its tail run where the main one does not reach (once either way)."""
    tails = tails or {}
    out = []
    for h in LEADS:
        vt = R + timedelta(hours=h)
        n = sum(1 for m, (t, st) in chosen.items()
                if _reaches(t, st, vt) or (h > tfrom and m in tails and _reaches(*tails[m], vt)))
        if n >= MIN_MEMBERS:
            out.append(h)
    return out


def catalog_entry(models, save=True):
    """The Consensus's catalogue entry from the members' entries (the last day's runs, newest first),
    who takes part in each run fixed the first time it is listed."""
    try:
        state = json.loads(STATE.read_text())
    except Exception:
        state = {}
    now = datetime.now(timezone.utc)
    base = now.replace(minute=0, second=0, microsecond=0)
    base -= timedelta(hours=base.hour % EVERY)
    runs = []
    for k in range(24 // EVERY, -1, -1):
        R = base - timedelta(hours=EVERY * k)
        key = R.isoformat()
        between = R.hour % MAIN > 0
        if not state.get(key, {}).get('members'):          # (a record without members is none)
            chosen = _choose(models, R)
            own = {m for m, (t, _) in chosen.items() if t == R}
            if len(chosen) < 6 or (('ukv' not in own or _late(chosen, R, now)) if between else len(own) < 3):
                state.pop(key, None)
                continue
            tails = _tails(models, R, chosen, 15 if between else 12)
            state[key] = {'members': {m: t.isoformat() for m, (t, _) in chosen.items()},
                          'msteps': {m: st for m, (_, st) in chosen.items()},
                          'tails': {m: t.isoformat() for m, (t, _) in tails.items()},
                          'tsteps': {m: st for m, (_, st) in tails.items()}, 'tfrom': -1, 'listed': now.isoformat(),
                          'ens': chance.share_for(R)}         # (whose forecasts are counted for its chance of rain)
            if save and now - R <= timedelta(hours=9):     # what the weather radar shows by now (mdata/ahead.py)
                try:
                    radar = ahead.keep(R, now)
                    if radar:
                        ahead.tell(R, radar)
                except Exception as e:                     # noqa: BLE001: a run is listed with it or without
                    print(f'the radar for MWUK {R:%d %HZ}:', e)
        s = state[key]
        main = {m: (_utc(t), s['msteps'][m]) for m, t in s['members'].items()}
        if 'tails' not in s:
            # listed before tails were kept: its tails only past the last step it had, so the frames already
            # made keep their members (17 Nov 2026)
            old = _steps(R, main)
            tails = _tails(models, R, main)
            s.update({'tails': {m: t.isoformat() for m, (t, _) in tails.items()},
                      'tsteps': {m: st for m, (_, st) in tails.items()}, 'tfrom': max(old) if old else -1})
        tails = {m: (_utc(t), s['tsteps'][m]) for m, t in s['tails'].items()}
        steps = _steps(R, main, tails, s['tfrom'])
        if steps:
            runs.insert(0, {'run': key, 'steps': steps, 'complete': True, 'members': s['members'],
                            'tails': s['tails'], 'tfrom': s['tfrom']})
            radar = ahead.story(R)                         # the radar's newest image in it, and the last hour made with one
            if radar:
                runs[0]['radar'] = radar
            if s.get('ens'):
                runs[0]['ens'] = s['ens']
    if save:
        state = {k: v for k, v in state.items() if now - _utc(k) <= timedelta(hours=48)}
        write_json(STATE, state)
        ahead.prune({ahead.tag(_utc(k)) for k in state})
    if not runs:
        return None
    return {'id': 'consensus', 'label': 'MWUK', 'res_km': 2.0, 'grid': grid_of('consensus'), 'source': SOURCE_CONS,
            'variables': VARS, 'runs': runs}


def _subjob(mid, run_s, var, first):
    """A wide-grid member's layer. Asked of the site's server when this runs in one of its workers (MDATA_SERVER:
    server/mdWorkers.js, 17 Nov 2026), which makes it on a worker of that grid, and waited for; otherwise made
    by a process of its own on that grid, as before (each spent ~50 s starting up on this PC).

    Given up after a quarter of an hour without its first frame (some are made from other layers, made first) or five
    minutes without another; the time it waits there for a worker does not count. Until 26 Dec 2026 it was five
    minutes for all of that, and where several members' layers had to be made, one after another, the last ones were
    left out: the wind of that morning's run was made without AIFS, AIGFS and GDPS, the kind of precipitation in three
    runs of four without Met Office Global, GDPS or AIFS, and two runs' snowfall over Europe without ICON-EU."""
    srv = os.environ.get('MDATA_SERVER')
    if srv:
        import urllib.request
        from .job import CANCEL
        tag = f'{run_s[0:4]}{run_s[5:7]}{run_s[8:10]}T{run_s[11:13]}{run_s[14:16]}Z'
        bg = '&bg=1' if os.environ.get('MDATA_LANE') == 'background' else ''   # the warming's: made as the warming's
        url = f'{srv}/api/modeldata/frames/{mid}/{tag}/{var}/status?first={max(0, int(first or 0))}{bg}'
        t0 = moved = time.time()
        done, back, queued = -1, 0, True
        while time.time() - t0 < 1800 and time.time() - moved < (300 if done > 0 else 900) and not CANCEL.is_set():
            try:
                with urllib.request.urlopen(url, timeout=20) as r:
                    st = json.loads(r.read())
                if st.get('state') == 'complete' and not st.get('queued'):
                    return
                was, queued = queued, st.get('state') == 'queued' or bool(st.get('queued'))
                back += queued and not was                 # put back in the queue: for someone's layer, or it keeps failing
                if len(st.get('done') or []) > done or (queued and back < 3):
                    done, moved = max(done, len(st.get('done') or [])), time.time()
            except Exception:
                pass
            time.sleep(2)
        return
    env = dict(os.environ, MDATA_GRID=grid_of(mid), MDATA_THREADS='6')
    args = [sys.executable, '-m', 'mdata.job', mid, run_s, var] + ([str(int(first))] if first is not None else [])
    subprocess.run(args, cwd=str(ROOT), env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=1800, check=False)


class ConsensusModel:
    id, label, res_km = 'consensus', 'MWUK', 2.0
    variables = VARS
    ASKS = False                                       # its members on this process's grid too are asked of the server
    BY_FALLS = True                                    # what its members let fall over a step has a say in the chance of rain past two days

    def __init__(self):
        self.grid = grid_of(self.id)                   # its own grid, whichever this process works on (mdata/europe.py
        self._entries, self._msteps = {}, {}           # makes MWUK's rain in a process of the wide grid)
        self._frac = None
        self._flock = threading.Lock()
        self._ends, self._starts, self._joins, self._jlock = {}, {}, {}, threading.RLock()             # (the running totals: _total)
        self._grown, self._more, self._mlock = {}, None, threading.Lock()                              # (and the radar's part in them)

    def runs(self, n=None):
        return []                                      # listed by catalog_entry, from the members' entries

    @property
    def made(self):
        """{layer: number} for every layer made another way than the plain median: those the rain's rate is in, those of
        mdata/weights.py, the totals and the fog, and whatever is made from any (recipes.made_of). One made from two has both numbers together."""
        return self._made(RAIN_MADE, 100 * W.MADE, 10 * TOTALS_MADE, 1000 * chance.MADE)

    def _made(self, rain, weights, totals, chances):
        from . import lying
        from .recipes import made_of
        by = [made_of(self.variables, src, n) for src, n in (({'precip_rate', 'rain_chance', 'rain_agree', 'ptype'}, rain), (W.OWN, weights),
                                                             (set(TOTALS), totals), ({'rain_chance'}, chances), ({'ptype'}, 10**7 * KIND_MADE), (set(fog.LAYERS), fog.MADE))]
        return {v: sum(x.get(v, 0) for x in by) for v in self.variables if any(v in x for x in by)} | lying.made(self.id, self.variables)

    def entry(self, run, anew=False):
        """A Consensus run's catalogue entry (or, before the catalogue lists it, worked out the same way). `anew`: as the
        catalogue has it by now (MWUK SHORT's runs grow as they arrive, and a worker outlives that)."""
        key = run.isoformat()
        if anew or key not in self._entries:
            cat = json.loads((DATA / 'catalog.json').read_text())
            r = None
            for m in cat['models']:
                if m['id'] == self.id:
                    r = next((x for x in m['runs'] if _utc(x['run']) == run), None)
            if r is None:
                e = self._listed(cat['models'])
                r = next((x for x in (e or {}).get('runs', []) if _utc(x['run']) == run), None)
            if r is None:
                raise KeyError(f'{self.label} has no run {key}')
            self._entries[key] = r
        return self._entries[key]

    @staticmethod
    def _listed(models):
        """Its catalogue entry, from the other models' entries."""
        return catalog_entry(models, save=False)

    def steps(self, run):
        return self.entry(run)['steps']

    def schedule(self, run):
        return self.steps(run)

    def sources(self, var, mid=None):
        """The members' layers a layer of its is made from: of all of them alike, but for the fog's (None: not from this one)."""
        return fog.needs(mid) if var in fog.LAYERS else list(W.needs(var)) if var in W.OWN else SRC_OF.get(var, [var])

    def members(self, run, var, h=None):
        """(model, its run) of each member that gives this layer's sources: the main runs first, then the
        tails (the module's Tails), those only past the run's tfrom when a lead h is given. A member can be
        here twice: the callers take its first that has a value (_first)."""
        from .models import MODELS
        e = self.entry(run)

        def gives(m):
            srcs = self.sources(var, m)
            return srcs is not None and all(s in MODELS[m].variables for s in srcs)
        out = [(m, _utc(t)) for m, t in e['members'].items() if gives(m)]
        if h is None or h > e.get('tfrom', -1):
            out += [(m, _utc(t)) for m, t in (e.get('tails') or {}).items() if gives(m)]
        return out

    def never(self, run, var, steps):
        """The steps a layer of its can never have, known before it is made: the fog's past the last of the Met Office Global's."""
        if var not in fog.LAYERS:
            return []
        ends = [(t - run).total_seconds() / 3600 + max(self._mstep_list(mid, t), default=-1) for mid, t in self.members(run, var) if mid == 'mo_global']
        return [h for h in steps if h > max(ends, default=-1)]

    @staticmethod
    def _first(mems, get):
        """Each member's value from its first entry that has one (its main run, else its tail): get(mid, mrun)
        raising for a run that does not reach, or a frame not there."""
        seen, out = set(), []
        for mid, mrun in mems:
            if mid in seen:
                continue
            try:
                v = get(mid, mrun)
            except Exception:
                continue
            seen.add(mid)
            out.append(v)
        return out

    def prepare(self, run, var, first=None):
        """Start making the members' layers this needs that are not made yet, each from the step on screen.
        Returns at once: each Consensus step waits only for its own member frames (_member)."""
        from .job import made_now, main as make_frames
        e = self.entry(run, anew=True)
        if var == 'ptype' or (var == 'precip_total' and ahead.kept(run)):      # made from the precip_rate layer too: those members as well
            self.prepare(run, 'precip_rate', first)
        if var in TOTALS:                                  # what an earlier try found missing may be there now
            with self._mlock, self._jlock:
                self._ends, self._starts, self._joins, self._grown, self._more = {}, {}, {}, {}, None
        tails = {m: _utc(t) for m, t in (e.get('tails') or {}).items()}
        jobs = []
        for mid, mrun in self.members(run, var):
            if tails.get(mid) == mrun:
                # a tail is wanted only past its main run's end: made from there (that step, on its own run)
                main = _utc(e['members'][mid])
                past = (main - mrun).total_seconds() / 3600 + max(self._mstep_list(mid, main))
                first_here = max(past, (int(first) if first is not None else 0) + (run - mrun).total_seconds() / 3600)
            else:
                first_here = None if first is None else int(first) + int((run - mrun).total_seconds() // 3600)
            for v in self.sources(var, mid):
                st = frames_root(grid_of(mid)) / mid / f'{mrun:%Y%m%dT%H%MZ}' / v / 'status.json'
                try:                                       # complete, and not made before its run grew (16 Nov 2026: the
                    s = json.loads(st.read_text())         # UKV's ptype made at T+20 was never finished for the Consensus)
                    done = s.get('state') == 'complete' and len(s.get('steps') or []) >= len(self._mstep_list(mid, mrun)) and s.get('made') == made_now(mid, v)
                except Exception:
                    done = False
                if not done:
                    jobs.append((mid, mrun.isoformat(), v, None if first_here is None else int(first_here)))
        with _LOCK:
            for mid, mrun_s, v, f in jobs:
                key = (mid, mrun_s, v)
                if key in _JOBS and not _JOBS[key].done():
                    continue
                if grid_of(mid) == GRID and not (self.ASKS and os.environ.get('MDATA_SERVER')):
                    _JOBS[key] = _POOL.submit(make_frames, mid, mrun_s, v, f, 6)
                else:
                    _JOBS[key] = _POOL.submit(_subjob, mid, mrun_s, v, f)

    def _mstep_list(self, mid, mrun):
        k = (mid, mrun)
        if k not in self._msteps:
            from .job import steps_for
            self._msteps[k] = steps_for(mid, mrun)
        return self._msteps[k]

    @staticmethod
    def _read(p):
        """A frame, read again a moment later if it cannot be read whole (one written in place, mdata/mix.py)."""
        for i in range(6):
            try:
                return read_frame(p)[0]
            except Exception:
                if i == 5:
                    raise
                time.sleep(0.3 * (i + 1))

    def _wait(self, mid, mrun, var, p):
        """While that member layer is being made here, wait for one of its frames."""
        fut = _JOBS.get((mid, mrun.isoformat(), var))
        while fut is not None and not fut.done() and not p.exists():
            time.sleep(0.25)

    def _frac_eu(self):
        """Where each cell of its grid falls on the wide grid (fractional rows and columns)."""
        with self._flock:
            if self._frac is None:
                f = static_root(self.grid) / 'frac_from_eu.npz'
                if f.exists():
                    z = np.load(f)
                    fj, fi = z['fj'], z['fi']
                else:
                    from pyproj import Transformer
                    g = GRIDS['eu']
                    tr = Transformer.from_crs('EPSG:4326', f"+proj=laea +lat_0={g['lat0']} +lon_0={g['lon0']} +x_0=0 +y_0=0 +ellps=WGS84 +units=m +no_defs", always_xy=True)
                    lon, lat = lonlat(self.grid)
                    x, y = tr.transform(lon, lat)
                    fi = ((np.asarray(x) - g['x0']) / g['dx']).ravel()
                    fj = ((g['y_top'] - np.asarray(y)) / g['dx']).ravel()
                    f.parent.mkdir(parents=True, exist_ok=True)
                    np.savez_compressed(f, fj=fj, fi=fi)
                self._frac = (fj, fi, False)
        return self._frac

    def _up(self, a, straight=False):
        """A wide-grid (10 km) field drawn up onto its grid smoothly (cubic, never overshooting); `straight`: by the four
        cells about it alone, so that where none of a field's cells is lower than another's, no place between them is."""
        frac = self._frac_eu()
        shape = (GRIDS[self.grid]['ny'], GRIDS[self.grid]['nx'])

        def draw(x):
            if not straight:
                return smooth_sample(x, frac, shape)
            from scipy import ndimage
            return ndimage.map_coordinates(x, frac[:2], order=1, mode='nearest', output=np.float32).reshape(shape)
        ok = np.isfinite(a)
        out = draw(np.where(ok, a, np.nanmean(a) if ok.any() else 0.0)).astype(np.float32)
        if not ok.all():
            out[draw(ok.astype(np.float32)) < 0.5] = np.nan
        return out

    def _onto(self, mid, a, straight=False):
        """A member's field on its grid."""
        return a if grid_of(mid) == self.grid else self._up(a, straight)

    def _up_at(self, a, idx):
        """A wide-grid field drawn up as _up, at some of this grid's cells only (flat indices); NaN as 0."""
        fj, fi, wrap = self._frac_eu()
        a = np.ascontiguousarray(np.nan_to_num(a), np.float64)
        if _cubic_kernel is not None:
            return _cubic_kernel(a, fj[idx], fi[idx], wrap)
        from scipy import ndimage
        return ndimage.map_coordinates(a, [fj[idx], fi[idx]], order=1, mode='nearest').astype(np.float32)

    def _raw(self, mid, mrun, var, step):
        """A member's frame at one of its steps, on its own grid."""
        p = frames_root(grid_of(mid)) / mid / f'{mrun:%Y%m%dT%H%MZ}' / var / f'{step}.bin'
        self._wait(mid, mrun, var, p)
        if not p.exists():
            raise FileNotFoundError(f'{mid} {var} has no T+{step}')
        return self._read(p)

    def _rate(self, mid, mrun, lead, var='precip_rate'):
        """A member's precipitation (or its snow) at a lead (hours), mm/h, on its grid. A rate that is the mean since the step
        before is taken about the moment: over as long as such a step, half of it before and half after (on a step that is as
        much of its own as of the next one's, half way between two steps the later one's alone). A rate of the moment, between
        two maps of its: the nearer one's (drawn between them it would be two bands of rain, neither where it is)."""
        st = self._mstep_list(mid, mrun)
        if mid not in MEANS:
            if st and st[0] <= lead <= st[-1]:
                lead = min(st, key=lambda s: abs(s - lead))
            return self._member(mid, mrun, var, lead)
        k = next((i for i, s in enumerate(st) if s >= lead - 1e-6), None)
        if k is None:
            raise KeyError(f'{mid} does not reach T+{lead}')
        k = max(k, 1) if len(st) > 1 else k                # (the first step has nothing before it)
        off = (lead - st[k]) / (st[k] - st[k - 1]) + 0.5 if len(st) > 1 else 0.0       # how far past the middle of its step, in steps
        other = k + 1 if off > 1e-6 else k - 1 if off < -1e-6 else k
        a = self._raw(mid, mrun, var, st[k])
        if other != k and 1 <= other < len(st):
            try:
                a = (1 - abs(off)) * a + abs(off) * self._raw(mid, mrun, var, st[other])
            except FileNotFoundError:
                pass
        return self._onto(mid, a)

    def _fallen(self, mid, mrun, a, b):
        """What a member lets fall between two leads (hours) of its run, mm, on its grid: by its rate, which is the mean since the
        step before or, one of the moment, goes evenly from step to step. (Not by its running total: a frame of 25 mm is kept to 0.8.)"""
        st = self._mstep_list(mid, mrun)
        if not st or a < st[0] - 1e-6 or b > st[-1] + 1e-6:
            raise KeyError(f'{mid} does not reach from T+{a} to T+{b}')
        take = {}                                          # {its step: for so many hours its rate counts}
        for was, now in zip(st, st[1:]):
            lo, hi = max(a, was), min(b, now)
            if hi - lo > 1e-6:
                late = 1.0 if mid in MEANS else ((lo + hi) / 2 - was) / (now - was)
                for s, part in ((was, 1 - late), (now, late)):
                    if part > 1e-6:
                        take[s] = take.get(s, 0.0) + part * (hi - lo)
        return self._onto(mid, sum(np.float32(x) * self._raw(mid, mrun, 'precip_rate', s) for s, x in take.items()))

    def _falls(self, run, before, h):
        """The members' votes for rain between two steps, by what they let fall there (mdata/chance.py `_counted`)."""
        def get(mid, mrun):
            lead = (run - mrun).total_seconds() / 3600
            return share(mid, h), self._fallen(mid, mrun, lead + before, lead + h), chance.AS_WET[mid][h - before > 3]
        got = self._first(self.members(run, 'rain_chance', h), get)
        if len(got) < MIN_NOW:
            raise KeyError(f'{self.label}: {len(got)} members from T+{before} to T+{h}')
        return got

    def rates(self, run, h):
        """[(member, its precipitation at T+h read as the radar's)], each member once."""
        vt = run + timedelta(hours=h)
        got = self._first(self.members(run, 'precip_rate', h),
                          lambda mid, mrun: (mid, R.like_radar(self._rate(mid, mrun, (vt - mrun).total_seconds() / 3600), AS_OFTEN[mid])))
        if len(got) < MIN_NOW:
            raise KeyError(f'{self.label}: {len(got)} members at T+{h}')
        return got

    def _votes(self, run, h, got=None):
        """The members' votes for rain at T+h (mdata/chance.py), from their `rates` if at hand."""
        return chance.votes(run, self.grid, self.made['rain_chance'], h, lambda: [(share(m, h), a, chance.RAIN) for m, a in got or self.rates(run, h)])

    def _chance(self, run, h):
        """The chance that it rains in the time up to T+h that this step is for (mdata/chance.py)."""
        before = max((s for s in self.steps(run) if s < h), default=h - 1)
        return chance.field(run, h, h - before, self.grid, self._votes(run, h), self.entry(run).get('ens') if h - before > 1 else None,
                            (lambda: self._falls(run, before, h)) if self.BY_FALLS else None)

    def uk_rate(self, run, h):
        """MWUK's rain at T+h on the UK's map: its frame when made (the same numbers), else worked out."""
        own = frames_root('uk') / 'consensus' / f'{run:%Y%m%dT%H%MZ}' / 'precip_rate' / f'{h}.bin'
        if own.exists():
            try:
                return self._read(own)
            except Exception:
                pass
        return self.field(run, h, 'precip_rate', None)

    def _member(self, mid, mrun, var, lead):
        """A member's field at a lead (hours) on this grid: between its two nearest steps where it has
        none there (a direction: the nearer one), and a wide-grid model's drawn up onto the 2 km grid."""
        st = self._mstep_list(mid, mrun)
        lo = max((s for s in st if s <= lead + 1e-6), default=None)
        hi = min((s for s in st if s >= lead - 1e-6), default=None)
        if lo is None or hi is None:
            raise KeyError(f'{mid} does not reach T+{lead}')
        a = self._raw(mid, mrun, var, lo)
        if hi != lo:
            if var == 'wdir10':
                if hi - lead < lead - lo:
                    try:
                        a = self._raw(mid, mrun, var, hi)
                    except FileNotFoundError:
                        pass
            else:
                a = a + (lead - lo) / (hi - lo) * (self._raw(mid, mrun, var, hi) - a)
        if grid_of(mid) != self.grid:
            if var == 'wdir10':
                raise ValueError('a direction is made from its components')
            a = self._onto(mid, a)
        return a

    # ── the running totals (the module's Totals) ──
    def _givers(self, run, var):
        """For each step of a run, who says what falls between the one before and it: ((member, its run), ...), each member
        by the first of its runs, the main one before the longer one, that has both."""
        st = self.steps(run)

        def has(mid, mrun, h):
            own, lead = self._mstep_list(mid, mrun), (run - mrun).total_seconds() / 3600 + h
            return bool(own) and own[0] <= lead <= self._ends.get((mid, mrun, var), own[-1])
        out = []
        for a, b in zip([st[0]] + st[:-1], st):
            who = {}
            for mid, mrun in self.members(run, var, b):
                if mid not in who and has(mid, mrun, a) and has(mid, mrun, b):
                    who[mid] = mrun
            out.append(tuple(who.items()))
        return (out[1:2] or out) + out[1:]                 # (the first step has none before it: those of the next)

    def _since(self, mid, mrun, run, var, h, begin=0):
        """A member's total at T+h since T+begin, on this model's grid. Between two of its steps, or where one of its frames is not
        there: drawn between those about it."""
        own, before = self._mstep_list(mid, mrun), (run - mrun).total_seconds() / 3600

        def at(lead):
            lo = b = None
            for s in reversed([s for s in own if s <= lead + 1e-6]):
                try:
                    lo, a = s, self._raw(mid, mrun, var, s)
                    break
                except FileNotFoundError:
                    continue
            if lo is not None and lo >= lead - 1e-6:
                return a
            for s in [s for s in own if s > lead + 1e-6]:
                try:
                    b = self._raw(mid, mrun, var, s)
                    break
                except FileNotFoundError:
                    continue
            if b is None:                                  # nothing from here on: it ends at the last it has
                raise _Ended(mid, mrun, -1 if lo is None else lo)
            if lo is None:                                 # (nothing has fallen at the start of a run)
                lo, a = 0, np.zeros_like(b)
            return a + (lead - lo) / (s - lo) * (b - a)
        a = at(before + h)
        if before + begin > 1e-6:                          # less what had fallen by then: the same for all the steps of a day
            k = (mid, mrun, run, var, begin)
            start = self._starts.get(k)
            if start is None:
                if len(self._starts) > 27:                 # (nine members, three days: the steps come in their order)
                    self._starts.clear()
                start = self._starts[k] = at(before + begin).astype(np.float16)
            a = np.maximum(a - start, 0)
        return self._onto(mid, a, True)

    def _middle(self, who, fields):
        """The middle of these members' totals."""
        return _middle_half(np.stack(fields))

    def _total(self, run, h, var):
        """The running total at T+h: the members' own, and what the weather radar changes in it (the module's Radar)."""
        out = self._members_total(run, h, var)
        return np.maximum(out + self._radar_in(run, h), 0).astype(np.float32) if var == 'precip_total' and h else out

    def _radar_in(self, run, h):
        """How many mm more or less there are by T+h with the radar: the same from the last hour that it is carried into on."""
        with self._mlock:                                  # (worked out by the first step that needs it)
            got = ahead.fell(run, lambda k: self.uk_rate(run, k))
            if got is None:
                return 0.0
            at, parts = got
            if self._more is None or self._more[:2] != (run, at):
                self._more = run, at, [k for k, *_ in parts], self.radars(run, parts)
            _, _, hours, mm = self._more
        n = sum(k <= h for k in hours)
        return mm[n - 1] if n else 0.0

    def radars(self, run, parts):
        """What the radar has changed in the running total by the end of each of the hours it is carried into (`parts`:
        ahead.fell), in mm: there it grows by what falls between two maps of MWUK's rain instead of by the members' middle."""
        if self._grown.get('run') != run:
            self._grown = {'run': run}
        out, d, last = [], 0, None
        for h, s, mm in parts:
            if h not in self._grown:                       # the members' own in that hour
                last = self._members_total(run, h - 1, 'precip_total') if last is None or last[0] != h - 1 else last[1]
                now = self._members_total(run, h, 'precip_total')
                self._grown[h], last = np.maximum(now - last, 0).astype(np.float16), (h, now)
            d = d + np.nan_to_num(self._of_uk(s) * (self._of_uk(mm) - self._grown[h]))
            out.append(d.astype(np.float32))               # (not rounded: at 10 mm half a hundredth less is a whole step less on the map)
        return out

    def _of_uk(self, a):
        """A field on the UK's 2 km grid, on this model's own."""
        return np.asarray(a, np.float32)

    def _members_total(self, run, h, var):
        """The members' running total at T+h (that of a run with the radar in it kept: ahead.own_total)."""
        if var == 'precip_total' and h:
            return ahead.own_total(run, self.grid, self.made.get(var, 0), h, lambda: self._sum(run, h, var))
        return self._sum(run, h, var)

    def _days(self, run):
        """Where the days of a run's total begin, as numbers of its steps: its first, and for every midnight UTC the last by then."""
        st, out, night = self.steps(run), [0], run.replace(hour=0) + timedelta(days=1)
        while night < run + timedelta(hours=st[-1]):
            i = max(k for k, h in enumerate(st) if run + timedelta(hours=h) <= night)
            if i > out[-1]:
                out.append(i)
            night += timedelta(days=1)
        return out

    def _sum(self, run, h, var):
        """The members' running total at T+h: the days before it, one by one, and the hours since midnight. Of each the middle of
        those who say what falls up to its end; and within it what the total was ahead of them each time that one before them ended."""
        st = self.steps(run)
        i = st.index(h)
        if h == 0:
            return np.zeros((GRIDS[self.grid]['ny'], GRIDS[self.grid]['nx']), np.float32)

        def level(who, a, k):
            if len(who) < MIN_NOW:
                raise KeyError(f'{self.label}: {len(who)} members at T+{st[k]}')
            fields = [self._since(mid, mrun, run, var, st[k], st[a]) for mid, mrun in who]
            with _COMBINE:
                return self._middle([mid for mid, _ in who], fields)

        def once(key, make):
            with self._jlock:                              # worked out once, by the first step that needs it
                if key not in self._joins:
                    if len(self._joins) > 27:              # (one run's: fourteen days, and where its members end)
                        self._joins = {k: v for k, v in self._joins.items() if k[:2] == (run, var)}
                    self._joins[key] = np.nan_to_num(make()).astype(np.float16)
                return self._joins[key]

        def falls(who, a, b):
            """What falls from step a, where a day begins, to b."""
            out = level(who[b], a, b)
            for k in range(a + 1, b):
                if who[k] != who[k + 1]:
                    out = out + once((run, var, k, who[k], who[k + 1]), lambda: level(who[k], a, k) - level(who[k + 1], a, k))        # noqa: B023 (called at once)
            return np.maximum(out, 0)
        while True:
            try:
                who = self._givers(run, var)
                begins = [k for k in self._days(run) if k < i]
                out = falls(who, begins[-1], i)
                for a, b in zip(begins, begins[1:]):
                    out = out + once((run, var, a, b, tuple(who[a + 1:b + 1])), lambda: falls(who, a, b))        # noqa: B023
                return out.astype(np.float32)
            except _Ended as e:                            # a layer that was not made to its end: that run counts as far as it goes
                self._ends[e.args[0], e.args[1], var] = e.args[2]

    def _kinds(self, mid, mrun, lead, idx):
        """A member's precipitation type at a lead, at some of this grid's cells (flat indices): (wet, ice,
        share), from its ptype frame at its nearest step (a kind between two kinds means nothing). share
        is how frozen what falls is: rain 0, sleet a half, snow 1 (NaN where dry or ice). A wide-grid
        member's is drawn up smoothly, as each kind's part of the cell, so its edges are not 10 km squares."""
        st = self._mstep_list(mid, mrun)
        lo = max((s for s in st if s <= lead + 1e-6), default=None)
        hi = min((s for s in st if s >= lead - 1e-6), default=None)
        if lo is None or hi is None:
            raise KeyError(f'{mid} does not reach T+{lead}')
        b = self._raw(mid, mrun, 'ptype', hi if hi - lead < lead - lo else lo)
        if grid_of(mid) == self.grid:
            b = b.ravel()[idx]
        code = np.where(np.isfinite(b), np.rint(b), 0).astype(np.int32)
        wet = code > 0
        kind = np.where(wet, (code - 1) // 63, -1)             # derived.typed_rate: 0 rain, 1 sleet, 2 snow, 3 ice
        ice = kind == 3
        frozen = np.select([kind == 2, kind == 1], [1.0, 0.5], 0.0)
        if grid_of(mid) == self.grid:
            return wet, ice, np.where(wet & ~ice, frozen, np.nan)
        W, I = self._up_at(wet, idx), self._up_at(ice, idx)
        S = self._up_at(np.where(wet & ~ice, frozen, 0.0), idx)
        w = W >= 0.5
        i = w & (I >= 0.5 * W)
        N = W - I                                              # the part where it is not ice
        with np.errstate(all='ignore'):
            return w, i, np.where(w & ~i & (N > 1e-3), np.clip(S / N, 0, 1), np.nan)

    def _ptype(self, run, h, prev_h=None):
        """Precipitation type (16 Nov 2026, at the user's request): the Consensus's own rate (its
        precip_rate, so the two maps agree) in the kind its members give where it falls. Of the members
        with something falling there: ice (freezing rain, ice pellets, hail) where at least two, and half
        or more of them, give ice; otherwise by how frozen theirs is on average (SNOW_FROM, SLEET_FROM). A wet cell none of them has
        wet (at the edges, where their rates and types round differently, or where the radar alone has rain) takes
        the nearest kind, or what the air makes of it (_lone)."""
        from .derived import RT_LO, typed_rate
        rate = self.uk_rate(run, h)
        idx = np.flatnonzero(np.nan_to_num(rate) >= RT_LO)
        code = np.ones(rate.shape, np.int32)
        if idx.size:
            vt = run + timedelta(hours=h)
            got = self._first(self.members(run, 'ptype', h),
                              lambda mid, mrun: self._kinds(mid, mrun, (vt - mrun).total_seconds() / 3600, idx))
            if len(got) < MIN_TYPED:
                raise KeyError(f'MWUK: {len(got)} members with a type at T+{h}')
            with _COMBINE:
                n_wet = np.sum([g[0] for g in got], 0)
                n_ice = np.sum([g[1] for g in got], 0)
                S = np.stack([g[2] for g in got])
                n = np.isfinite(S).sum(0)                       # those with a share: something falls, and not ice
                share = np.where(n > 0, np.nansum(S, 0) / np.maximum(n, 1), np.nan)
                c = np.select([(n_ice >= 2) & (2 * n_ice >= n_wet), share >= SNOW_FROM - 1e-6, share >= SLEET_FROM - 1e-6], [3, 5, 7], 1)
            # with its turn given back: the air's wet bulb may have to be worked out, and that takes turns of its own. Until
            # 26 Dec 2026 a step kept this one meanwhile, and three of them at once waited for each other for good
            code.flat[idx] = self._lone(run, h, rate.shape, idx, c, n_wet == 0)
        return typed_rate(rate, code)

    def _lone(self, run, h, shape, idx, c, gap):
        """The kinds `c` of the wet cells `idx`, those that none of the members has wet (`gap`) among them: the nearest one's,
        and in the radar's hours, further than LONE_KM from any, by the air's own wet bulb (derived.radar_phase)."""
        radar = ahead.tells(run, h)
        if not gap.any() or (gap.all() and not radar):
            return c
        from scipy import ndimage
        far, c = np.ones(gap.sum(), bool), c.copy()
        if not gap.all():
            lone = np.ones(shape, bool)
            lone.flat[idx[~gap]] = False
            kinds = np.ones(shape, np.int32)
            kinds.flat[idx] = c
            away, (jj, ii) = ndimage.distance_transform_edt(lone, return_indices=True)
            c[gap] = kinds[jj.flat[idx[gap]], ii.flat[idx[gap]]]
            far = away.flat[idx[gap]] * GRIDS[self.grid]['dx'] / 1000.0 > LONE_KM
        wet_bulb = self._wet_bulb(run, h) if radar and far.any() else None
        if wet_bulb is not None:
            from .derived import SLEET_SHARE, SNOW_SHARE
            tw = wet_bulb.flat[idx[gap][far]]
            share = np.clip((1.6 - tw) / 1.6, 0, 1)
            c[np.flatnonzero(gap)[far]] = np.where(np.isfinite(tw), np.select([share >= SNOW_SHARE, share >= SLEET_SHARE], [5, 7], 1), c[np.flatnonzero(gap)[far]])
        return c

    def _wet_bulb(self, run, h):
        """The wet bulb at T+h by its own temperature and dew point (their frames when made, else worked out), or None."""
        from .derived import wet_bulb

        def own(var):
            p = frames_root(self.grid) / self.id / f'{run:%Y%m%dT%H%MZ}' / var / f'{h}.bin'
            try:
                return self._read(p) if p.exists() else self.field(run, h, var, None)
            except Exception:
                return None
        t, td = own('t2'), own('td2')
        return None if t is None else wet_bulb(t, t - DAMP if td is None else td)

    def field(self, run, h, var, prev_h, prev_raw=None):
        if var in W.OWN:                                   # its temperature, wind... (mdata/weights.py)
            return W.field(self, run, h, var)
        if var == 'ptype':
            return self._ptype(run, h, prev_h)
        if var in TOTALS:
            return self._total(run, h, var)
        if var == 'rain_chance':
            return self._chance(run, h)
        if var in fog.LAYERS:                              # its visibility and its chance of fog (mdata/fog.py)
            return fog.field(self, run, h, var)
        if var in ('precip_rate', 'rain_agree'):           # its rain (the module's Rain)
            both = self.rates(run, h)
            mids, got = zip(*both)
            with _COMBINE:
                if var == 'precip_rate':
                    self._votes(run, h, both)              # (for the chance of it, while they are at hand)
                    s = [share(m, h) for m in mids]
                    at = R.where(got, s)
                    return ahead.joined(run, h, R.pooled(got, s, at), at)      # with the radar's, in the hours about its listing
                n = np.sum([np.isfinite(a) for a in got], 0)
                with np.errstate(all='ignore'):
                    out = 100.0 * np.sum([a >= RAIN for a in got], 0) / np.maximum(n, 1)
                return np.where(n < MIN_NOW, np.nan, out).astype(np.float32)
        vt = run + timedelta(hours=h)
        mems = self.members(run, var, h)
        lead = lambda mrun: (vt - mrun).total_seconds() / 3600     # noqa: E731
        if var == 'wdir10':
            def wind(mid, mrun):
                s = self._member(mid, mrun, 'wind10', lead(mrun))
                if grid_of(mid) == self.grid:
                    dr = np.radians(self._member(mid, mrun, 'wdir10', lead(mrun)))
                    return -s * np.sin(dr), -s * np.cos(dr)
                # a wide-grid member: its components drawn up, not its angle
                d = frames_root(grid_of(mid)) / mid / f'{mrun:%Y%m%dT%H%MZ}'
                st = self._mstep_list(mid, mrun)
                near = min(st, key=lambda x: abs(x - lead(mrun)))
                sw, dw = self._read(d / 'wind10' / f'{near}.bin'), np.radians(self._read(d / 'wdir10' / f'{near}.bin'))
                return self._up(-sw * np.sin(dw)), self._up(-sw * np.cos(dw))
            uv = self._first(mems, wind)
            us, vs = [u for u, _ in uv], [v for _, v in uv]
            if len(us) < MIN_NOW:
                raise KeyError(f'MWUK: {len(us)} members at T+{h}')
            with np.errstate(all='ignore'):
                uu, vv = np.nanmean(us, 0), np.nanmean(vs, 0)
            return np.mod(np.degrees(np.arctan2(-uu, -vv)), 360.0).astype(np.float32)
        src = self.sources(var)[0]
        stack = self._first(mems, lambda mid, mrun: self._member(mid, mrun, src, lead(mrun)))
        if len(stack) < MIN_NOW:
            raise KeyError(f'MWUK: {len(stack)} members at T+{h}')
        with _COMBINE:
            A = np.stack(stack)
            if var in ('t2_spread', 'mslp_spread'):
                with np.errstate(all='ignore'):
                    return np.nanstd(A, 0).astype(np.float32)
            return _middle_half(A) if var == 'snow_depth' else _median(A)
