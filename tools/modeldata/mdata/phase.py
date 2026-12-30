"""How much of what falls at a place over one of MWUK's steps is snow, by its members themselves (30 Dec 2026).

Until then it was read off MWUK's own map of the type at the step's two ends. Past two days those are three hours apart, and
Dunstable, on 1 January 2027, had rain at 09:00, sleet at 12:00 and nothing said of the snow that four of the models had
from 10:00 to 13:00. The kind in the middle of the members' also says nothing of how many have the other.

Now each member is asked at the hours of the step: how frozen what falls there is by its own type, and how likely snow is by
its own air at the ground (point._snow_by_air). The share is half way between the members' mean of the one and of the other;
where none of them has anything falling, the air alone. It keeps near what the air of the middle member says (NEAR), so
that a valley at 5 C under hills with snow on them has rain.

Held against what 1,249 reports of rain, sleet and snow at Europe's airports said (29 and 30 December 2026, 12 to 42 hours
ahead, between 0.5 and 3 C, 27 in 100 of them with snow): the mean square error is .144 instead of .216, and 75 in 100
are on the right side of a half instead of 66. Of the 3,316 between -1 and 4 C, .108 instead of .151, and 83 instead of 79.
It still has more snow than came near 1 to 2 C, as every way tried has."""
from __future__ import annotations

from datetime import timedelta

import numpy as np

MADE = 1                        # raise it when the shares are made another way: MWUK's cube is built again (server/modelData.js SHARES_MADE is the same)
MILD = 7.0                      # C: where it is no colder than this at either end of a step, what falls is rain
NEAR = 1.5                      # how far (in the logarithm of the odds) the share can be from the middle member's air
EVERY = 2                       # hours between the times asked at within a step longer than three
KEEP = 3                        # steps of each member held at once


def hours(a, b):
    """The times of a step from a to b that the members are asked at: every hour of a short one, its start left to the step before."""
    n = b - a
    return list(range(a + 1, b + 1)) if n <= 3 else list(range(a + EVERY, b, EVERY)) + [b]


def odds(p):
    p = np.clip(p, 0.001, 0.999)
    return np.log(p / (1 - p))


def together(kinds, airs):
    """One share from the members': `kinds`, how frozen what falls in each is (NaN: nothing falls), `airs`, the logarithm of the odds of
    snow by the air of each (NaN: it has none there)."""
    with np.errstate(all='ignore'):
        n, m = np.isfinite(kinds).sum(0), np.isfinite(airs).sum(0)
        air = np.nansum(1 / (1 + np.exp(-airs)), 0) / np.maximum(m, 1)
        own = np.nansum(kinds, 0) / np.maximum(n, 1)
        mid = np.nanmedian(airs, 0)
        p = np.where(n > 0, (own + air) / 2, air)
        p = 1 / (1 + np.exp(-np.clip(odds(p), mid - NEAR, mid + NEAR)))
    return np.where(m > 0, p, np.nan).astype(np.float32)


class Shares:
    """The shares of a run's steps on a window of its model's grid; `at(a, b, cold)`: those of the cells `cold` (True), NaN elsewhere."""

    def __init__(self, model, run, r0, r1, c0, c1):
        self.m, self.run, self.held, self.at4 = model, run, {}, None
        self.shape = (r1 - r0, c1 - c0)
        from .common import GRIDS
        nx = GRIDS[model.grid]['nx']
        self.idx = (np.arange(r0, r1)[:, None] * nx + np.arange(c0, c1)[None]).ravel()

    def _here(self, mid, a):
        """A member's field at the window's cells: a wide one's by the four cells about each (as _up, straight), only there."""
        from .common import grid_of
        if self.m.grid != 'uk' or grid_of(mid) == self.m.grid:
            return self.m._onto(mid, a).ravel()[self.idx]
        from scipy import ndimage
        if self.at4 is None:
            fj, fi, _ = self.m._frac_eu()
            self.at4 = np.stack([fj[self.idx], fi[self.idx]])
        return ndimage.map_coordinates(a, self.at4, order=1, mode='nearest', output=np.float32)

    def _air(self, mid, mrun, step):
        """The air of a member at one of its steps, on the window: the logarithm of the odds of snow."""
        from .point import _snow_by_air
        key = (mid, mrun)
        mine = self.held.setdefault(key, {})
        if step not in mine:
            while len(mine) >= KEEP:
                mine.pop(min(mine))
            mine[step] = _snow_by_air(*(self._here(mid, self.m._raw(mid, mrun, v, step)) for v in ('t2', 'td2')))
        return mine[step]

    def _member(self, mid, mrun, lead, on):
        st = self.m._mstep_list(mid, mrun)
        lo, hi = max((s for s in st if s <= lead + 1e-6), default=None), min((s for s in st if s >= lead - 1e-6), default=None)
        if lo is None or hi is None:
            raise KeyError(f'{mid} does not reach T+{lead}')
        a = self._air(mid, mrun, lo)[on]
        if hi > lo:
            a = a + (lead - lo) / (hi - lo) * (self._air(mid, mrun, hi)[on] - a)
        return mid, self.m._kinds(mid, mrun, lead, self.idx[on])[2], a

    def at(self, a, b, cold):
        """None where too few of the members can be asked (their frames are gone, or not made)."""
        from .consensus import MIN_TYPED
        out = np.full(self.shape, np.nan, np.float32)
        on = np.flatnonzero(cold)
        if not on.size:
            return out
        kinds, airs, had = {}, {}, {}
        for h in hours(a, b):
            vt = self.run + timedelta(hours=h)
            for mid, k, air in self.m._first(self.m.members(self.run, 'ptype', h),
                                             lambda mid, mrun: self._member(mid, mrun, (vt - mrun).total_seconds() / 3600, on)):      # noqa: B023
                falls = np.isfinite(k)
                kinds[mid] = kinds.get(mid, 0) + np.where(falls, k, 0)
                had[mid] = had.get(mid, 0) + falls
                airs.setdefault(mid, []).append(air)
        if len(airs) < MIN_TYPED:
            return None
        with np.errstate(all='ignore'):
            own = np.stack([np.where(had[m] > 0, kinds[m] / np.maximum(had[m], 1), np.nan) for m in airs])
            out.flat[on] = together(own, np.stack([np.mean(x, 0) for x in airs.values()]))
        return out
