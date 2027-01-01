"""The snow that lies on the ground, for the models that do not publish its depth, and what of a run's new snow settles.

30 Dec 2026, the user: "look if the snow totals are accurate as it says 17 cm for Dunstable [...] what falls out of the sky actually
settles". The site's "Snow accumulation" was all the snow that falls, a centimetre for a millimetre of melted snow, as if none of it
thawed on a wet road or packed down: MWUK SHORT had 16.5 cm there for New Year's Day while the snow on the ground in ICON-EU, one of
the two models it is made of, was 5.4 cm at its deepest. And the Met Office gives its lying snow in metres of water, which the site
took for millimetres: a thousand times too little, so that it seemed never to settle.

Now (job.py `lying` and `settled`, step by step through a run):
  * snow_depth, cm: a model's own where it publishes one (ICON-EU, ECMWF, GFS, GDPS). The Met Office's two give the water in their lying
    snow: `by_water` says how deep that lies. AIFS, ARPEGE, AROME and MEPS give only what falls: `by_fall`, from a bare start;
  * snow_acc, cm: the new snow that settles, at its deepest up to then: how far the depth has risen above the least that has lain
    since the run began (`Settled`), so that old snow on the hills is not counted and none that thaws is.

How deep (`by_water`). New snow lies FRESH cm deep for a millimetre of water, by the warmth of the air; what lies packs down to SETTLED
with a time of PACKS hours; when some of the water goes, as much of the depth goes with it. The numbers are between two fits, on ICON-EU's
run of 30 December 2026, 06 UTC (6.5 km), and on ECMWF's of 00 UTC (25 km), each on places its scores are not from: both models give the
water and the depth. By ICON's fit its depth of 3 to 10 cm is wrong by 0.5 cm on average, of 10 to 30 cm by 1.6; and by the other
model's fit new snow is as deep within a tenth.

What settles of what falls (`by_fall`): the part of the falling snow that stays, by the air's temperature (LIES), and the water that thaws
out of it in an hour for each degree above FROM; it lies and packs as above. The middle of the same two models' fits, from their snowfall
to their own depth, on ground that was bare: over ICON-EU's places 3.8 cm settled by it where 3.5 did, wrong by 0.7 cm on average (the
snowfall as it was drawn before said 10.9), over ECMWF's 4.6 where 5.8 did, wrong by 2.3.

1 Jan 2027, the user: "the snow depth not loading in on the ECMWF 18z on the 9km one". ECMWF's 9 km files of 06 and 18 UTC have what falls and no depth, so
those two runs take the depth the run before them has for the hour they begin, and go on from it by what falls in them (`by_fall` with ECMWF9, job.py).
ECMWF9 is fitted to ECMWF's own 9 km depth in its run of 31 December 2026, 12 UTC, over Europe without the UK. On the UK, a day on, 3 to 10 cm are wrong by
0.4 cm on average (1.4 by the two models' middle) and 88 in 100 of the places with 1 cm have it, 4 in 100 of those it gives are false.
"""
from __future__ import annotations

import numpy as np

MADE = 1                                             # raised when the way these are made changes (`made`)
NEW_CM = 0.55                                        # the ensembles' day of snow (mdata/ens.py snow_24h): a mm of it, as new snow lies near freezing
BY_WATER = {'ukv', 'mo_global'}                      # whose depth is worked out here from the water in their lying snow
BY_FALL = {'aifs', 'arpege', 'arome', 'meps'}                 # and from what falls
FRESH = ((-3.0, 0.0), (0.59, 0.55))                  # C; cm of depth a mm of water has as new snow lies
SETTLED, PACKS = 0.35, 72.0                          # cm a mm, hours
FIRST = (0.36, 0.010)                                # what lies as a run begins: cm a mm, the less the more water there is
KNOTS, LIES = (-1.0, 0.0, 1.0, 2.0), (0.95, 0.90, 0.54, 0.50)      # C; how much of the falling snow stays
THAW, FROM = 0.057, 0.4                              # mm of its water an hour for each degree above so many
ECMWF9 = {'knots': (-1.0, 0.0, 1.0, 2.0), 'lies': (0.91, 1.0, 0.66, 0.66), 'thaw': 0.070, 'from': 0.27, 'fresh': ((-3.0, 0.0), (0.97, 0.69)), 'settled': 0.313, 'packs': 71.0}
LEAST = 0.02                                         # mm: less water than that is no snow


def made(model, variables):
    """{layer: MADE} for those of a model's layers that this module has a part in (recipes.made_of): its new snow, a depth that is not
    its own, and the water in the Met Office's lying snow, in millimetres since 30 December 2026."""
    from .recipes import made_of
    if 'snow_24h' in variables:                      # an ensemble's mean (mdata/ensmean.py)
        return {'snow_24h': MADE}
    ours = {'snow_acc', 'snow_acc6', 'snow_acc24'} | ({'snow_depth'} if model in BY_WATER | BY_FALL or model.startswith(('mix', 'consensus')) else set())
    if model == 'ifs9':
        return made_of(variables, {'snow_depth'}, MADE + 1)        # those of 06 and 18 UTC had none until 1 January 2027
    return made_of(variables, ours | ({'snow_swe'} if model in BY_WATER or model.startswith('mix') else set()), MADE)


def by_water(d, was, now, t, hours):
    """The depth (cm) of `now` mm of water in the lying snow, `hours` after it was `d` cm of `was` mm; `t` the air's mean temperature
    between (C). `d` None: as a run begins."""
    now = np.maximum(now, 0).astype(np.float32)
    if d is None:
        return np.where(now > LEAST, now * np.maximum(FIRST[0] - FIRST[1] * np.log1p(now / 10), 0.22), now * 0).astype(np.float32)
    d, was = np.nan_to_num(d), np.nan_to_num(was)
    kept = np.minimum(now / np.maximum(was, 1e-3), 1)
    d = d * kept + np.maximum(now - np.maximum(was, 0), 0) * np.interp(np.nan_to_num(t), *FRESH)
    r = d / np.maximum(now, 1e-3)
    r = np.where(r > SETTLED, SETTLED + (r - SETTLED) * np.exp(-hours / PACKS), r)
    return np.where(now > LEAST, r * now, np.where(np.isfinite(now), 0, np.nan)).astype(np.float32)


def by_fall(d, w, fell, t, hours, land=None, fit=None):
    """(the depth in cm, its water in mm) `hours` after they were `d` and `w`, when `fell` mm of melted snow came down in air of `t` C on
    average. The sea keeps none. `fit`: the numbers of one model (ECMWF9) in place of everyone's."""
    f = fit or {'knots': KNOTS, 'lies': LIES, 'thaw': THAW, 'from': FROM, 'fresh': FRESH, 'settled': SETTLED, 'packs': PACKS}
    d, w = np.nan_to_num(d), np.nan_to_num(w)
    stays = np.maximum(fell, 0) * np.interp(np.nan_to_num(t), f['knots'], f['lies'])
    if land is not None:
        stays = np.where(land, stays, 0)
    now = np.maximum(w + stays - f['thaw'] * hours * np.maximum(t - f['from'], 0), 0)
    share = now / np.maximum(w + stays, 1e-6)
    d = (d + stays * np.interp(np.nan_to_num(t), *f['fresh'])) * share
    r = d / np.maximum(now, 1e-3)
    r = np.where(r > f['settled'], f['settled'] + (r - f['settled']) * np.exp(-hours / f['packs']), r)
    return np.where(now > LEAST, r * now, now * 0).astype(np.float32), now.astype(np.float32)


class Settled:
    """The new snow that settles, at its deepest up to each step."""

    def __init__(self):
        self.least = self.most = None

    def __call__(self, depth):
        self.least = depth if self.least is None else np.fmin(self.least, depth)
        new = depth - self.least
        self.most = new if self.most is None else np.fmax(self.most, new)
        return self.most.astype(np.float32)
