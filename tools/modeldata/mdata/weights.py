"""How MWUK's members are joined for its temperature, dew point, wind, gusts and pressure, and the wind chill made from those
(25 Dec 2026, the user: "improve the main MWUK model as it is a bit poor at predicting short term weather").

Until then each was the middle of the nine models, one vote each, and none had been measured. Seven of the nine are world
models on squares of 10 to 28 km: they outvoted the two that see Britain's hills and coasts, the UKV and ICON-EU, on the
very days those are at their best. In the first six hours the UKV by itself was nearer the stations' temperature than MWUK.

Measured on 86 start times from 5 January to 22 December 2026 (51 weeks), 3 to 72 hours ahead, with the runs MWUK has at
such a time, at 165 weather stations of the UK and Ireland. The root-mean-square error of the middle, of this, and of the
UKV alone; every week from numbers fitted on other weeks:

                      T+3-6                T+9-12               T+15-24              T+27-48              T+51-72
  temperature, C      1.15  0.96 (1.09)    1.18  1.00 (1.18)    1.22  1.05 (1.22)    1.25  1.11 (1.33)    1.36  1.25 (1.48)
  dew point, C        0.95  0.90 (1.04)    0.98  0.93 (1.13)    1.06  0.98 (1.30)    1.19  1.09 (1.55)    1.32  1.25 (1.65)
  wind, mph           3.60  3.38 (3.78)    3.60  3.41 (3.88)    3.64  3.47 (3.96)    3.84  3.69 (4.29)    4.00  3.86 (4.52)
  pressure, hPa       0.40  0.39 (0.47)    0.44  0.42 (0.57)    0.56  0.51 (0.76)    1.00  0.90 (1.25)    1.45  1.31 (1.89)
In all: temperature 12.9 % less (winter 11.9), dew point 6.4 (7.7), wind 4.4 (4.3), pressure 9.6 (13.3), gusts 1.9 (2.1).
Of the frosts (0 C or below) it gave 58 in 100 where the middle gave 50, with 11 in 100 of its own not seen (12 before).

Those are the members with an archive (GDPS and ARPEGE have none). All nine as the site has them, on 17 starts from 26
November: temperature 12.3 % less, dew point 7.7, wind 6.8, gusts 3.8, pressure 2.8 (not certain: -5.3 to +1.7). On the
site's own seven runs of 24 and 25 December, at the airports, it was no better: temperature 0.78 to 0.83 C (ICON-EU and
AIFS were both 0.4 C too warm on the 25th, as on few days), dew point and wind the same, pressure 4 % less.

How. Each member counts by a number that changes with the lead time (`count`): the UKV and ICON-EU most in the first day, the
world models, ECMWF's AI model above all, from the second. To their mean are added, each by a strength that was measured:
  * the UKV's own detail (`detail`): how it stands out from itself rounded to 12 km, over land and its coasts. It goes into
    the mean rounded, so what the others cannot see is not averaged away with it. The mean of its maps three hours either
    side: what its hills, coasts and towns do stays from map to map, where it puts a shower does not. Out at sea, at ten
    platforms and small islands, none of it was worth having;
  * the ground (`height`): colder where it stands above that around it, by more than the UKV's own detail already says; more
    again past the UKV's last hour (`height_alone`).
And taken off, on land, is the members' usual error (`error`): most models are too cold by day and a little too warm by
night, more so in summer. Gusts keep the level they had: stations report the strongest ten minutes before the hour, so what
looks like an error there is not one.
Last, the wind is stretched (`stretch`): a mean of several winds falls short of the strong ones, by 1 mph at 30.
A member with a map every six hours is drawn between them with the bend the others have there (`bend`): by the time alone
it would miss the afternoon.

The numbers (weights.json; made: raised whenever they or this way change, so every frame is made again) are the UKV's,
ICON-EU's, Met Office Global's, IFS's, AIFS's and GFS's on all the starts. GDPS and ARPEGE are kept for weeks only, and no
archive has the AIGFS version the site gets (v1.1; ten days of it): theirs are from those 17 starts (ARPEGE 13 of them, the
AIGFS 8), and they are let in only as far as so few cases can say. From T+96 on they are from 59 starts of the world models.

Around the UK's map, on MWUK Europe's (`around`, 28 Dec 2026), the members count as they do here. Until then each had one vote there,
for these counts had only been tried at the UK's and Ireland's stations. At 47 airports of the continent, from Brest and Bordeaux to
Trondheim, Prague and Milan, 36 start times of February to December 2026, 6 to 120 hours ahead, none of them used to fit the counts, the
root-mean-square error goes from 1.45 to 1.36 C (6 %), the dew point's from 1.43 to 1.38, the wind's from 3.05 to 3.00 mph, the pressure's
from 1.23 to 1.18 hPa. On the site's own frames of four runs of 26 and 27 December, at 647 airports in all of Europe, 5 to 33 hours ahead:
1.53 to 1.48 C, 3.92 to 3.86 mph, 1.14 to 1.07 hPa. For wind, gusts and pressure ICON-EU counts a third of what it does here (`LESS`: on
those weeks it was best with a quarter to a half). Each member's temperature is first brought from its own ground to the map's (`_above`),
for their hills differ by hundreds of metres in the Alps. The usual error and the UKV's detail stay at home: taken off there, the first
made nothing better.

Tried and left out: counts by season, by coast or by latitude (no better on weeks they had not seen); cloud (a mean is nearer
only by turning clear and overcast into grey: it stays the middle of the members); visibility (MWUK gives fog and mist far too
seldom, which needs another way than this one).
"""
from __future__ import annotations

import json
import threading
from datetime import timedelta
from pathlib import Path

import numpy as np

from .common import GRIDS, grid_of, smooth_sample, static_root

NUMBERS = json.loads(Path(__file__).with_name('weights.json').read_text(encoding='utf-8'))
MADE = NUMBERS['made']                                       # raised when these numbers or the way they are used change
KNOTS = NUMBERS['hours']                                     # the lead times the counts are given at; in between by the time
LAYERS = NUMBERS['layers']
MADE_FROM = {'windchill': ('t2', 'wind10')}                  # and made from those: the wind chill of the joined temperature and wind
OWN = set(LAYERS) | set(MADE_FROM)
ROUND_KM = 12.0                                              # the UKV's own detail and the hills: what stands out from this much smoothing
STEADY = 3                                                   # hours either side whose maps the detail is the mean of
MARGIN = 8                                                   # cells of the wide grid kept round the UK's map
LAPSE = 0.0065                                               # C colder for each metre up
LESS = {'wind10': 1 / 3, 'gust10': 1 / 3, 'mslp': 1 / 3}     # how much ICON-EU counts around the UK's map, of what it does on it
HILLY = ('t2', 'td2')                                        # what is brought from a member's own ground to the map's
GAP, BENDS = 3, 3                                            # a member whose maps are more than GAP hours apart follows that many others between them

_FIXED, _LOCK = {}, threading.RLock()


def needs(var):
    """The members' layers one of these is made from."""
    return {'td2': ('td2', 't2')}.get(var) or MADE_FROM.get(var, (var,))


# ── the numbers ─────────────────────────────────────────────────────────
def count(var, mid, h):
    """How much a member counts at T+h."""
    row = LAYERS[var]['count'].get(mid)
    return float(np.interp(h, KNOTS, row)) if row else 0.0


def usual_error(var, mid, vt, h):
    """How far a member's forecast for the hour vt, h hours ahead, usually is from what the stations on land measure: by the
    lead, by the hour of the day, and that daily course more or less of it with the season."""
    c = LAYERS[var].get('error', {}).get(mid)
    if not c:
        return 0.0
    a = 2 * np.pi * (vt.hour + vt.minute / 60) / 24
    day = [1, np.cos(a), np.sin(a), np.cos(2 * a), np.sin(2 * a)]
    winter = np.cos(2 * np.pi * (vt.timetuple().tm_yday - 16) / 365.25)         # 1 in the middle of January, -1 in that of July
    lead = (min(max(h, 3), 72) - 30) / 30
    return float(np.dot(c, [1, lead, *day[1:], *(winter * x for x in day)][:len(c)]))


def _joint(numbers, counts):
    """The members' own numbers as one for all of them together: {member: number} by how much each counts."""
    return sum(w * numbers.get(mid, 0.0) for mid, w in counts) / sum(w for _, w in counts)


# ── what never changes ──────────────────────────────────────────────────
class _Ground:
    """Where the UK's map lies on the wide grid, its land, and how far each cell's ground stands out from that around it."""

    def __init__(self, m):
        from scipy.ndimage import gaussian_filter
        fj, fi, _ = m._frac_eu()
        g = GRIDS['eu']
        j0, i0 = max(int(fj.min()) - MARGIN, 0), max(int(fi.min()) - MARGIN, 0)
        j1, i1 = min(int(fj.max()) + MARGIN + 2, g['ny']), min(int(fi.max()) + MARGIN + 2, g['nx'])
        self.box, self.frac = (slice(j0, j1), slice(i0, i1)), (fj - j0, fi - i0, False)
        self.shape = (GRIDS[m.grid]['ny'], GRIDS[m.grid]['nx'])
        z, land = self._static(m, 'orog.npy'), self._static(m, 'land_mask.npy')
        self.land = np.float32(1) if land is None else gaussian_filter(land, 1.0)
        self.near = np.float32(1) if land is None else np.minimum(2 * gaussian_filter(land, 3.0), 1)      # the land and its coasts: nothing 15 km out
        self.hill = None if z is None else (z - gaussian_filter(z, ROUND_KM * 1000 / GRIDS[m.grid]['dx'])) / 100.0 * self.land      # hundreds of metres

    def _static(self, m, name):
        try:
            a = np.nan_to_num(np.load(static_root(m.grid) / name).astype(np.float32))
        except Exception:
            return None
        return a if a.shape == self.shape else None

    def up(self, a):
        """The wide grid's part over the UK drawn up onto the UK's map (as ConsensusModel._up)."""
        return smooth_sample(a, self.frac, self.shape).astype(np.float32)

    def rounded(self, a):
        """The UK's own field without its detail, on the wide grid's part (its edge carried on past the UK's map)."""
        from scipy.ndimage import distance_transform_edt, gaussian_filter
        from .europe import down, uk_block
        d = down(a)
        ok = np.isfinite(d)
        if not ok.all():                                     # the UK's map lies a little askew on this grid: its corners
            d = d[tuple(distance_transform_edt(~ok, return_distances=False, return_indices=True))]
        d = np.pad(d, [(u.start - b.start, b.stop - u.stop) for u, b in zip(uk_block()[0], self.box)], mode='edge')
        return gaussian_filter(d, np.sqrt(ROUND_KM ** 2 - 100 / 12) / 10, mode='nearest')      # the 10 km cells round it by themselves already


def ground(m):
    with _LOCK:
        if m.grid not in _FIXED:
            _FIXED[m.grid] = _Ground(m)
        return _FIXED[m.grid]


# ── the members at one hour ─────────────────────────────────────────────
def _between(m, mid, mrun, lead):
    """The member's steps either side of a lead (the same one twice on a step)."""
    st = m._mstep_list(mid, mrun)
    lo = max((s for s in st if s <= lead + 1e-6), default=None)
    hi = min((s for s in st if s >= lead - 1e-6), default=None)
    if lo is None or hi is None:
        raise KeyError(f'{mid} does not reach T+{lead}')
    return lo, hi


def _bend(m, run, h, var, t0, t1, cut):
    """How far the hour of T+h lies off the straight line between two others, in the first BENDS of the wide grid's members with
    all three (their mean; nothing where none has): the afternoon's warmth between a noon and an evening map."""
    from .europe import AREAS
    vt = run + timedelta(hours=h)
    f = (vt - t0) / (t1 - t0)
    got, ends = [], {}
    for mid, mrun in m.members(run, var, h):
        end = ends.get(mid)                                  # a member's older run (its tail) is made only from where the newer one ends
        ends.setdefault(mid, mrun + timedelta(hours=max(m._mstep_list(mid, mrun))))
        leads = [(t - mrun).total_seconds() / 3600 for t in (t0, vt, t1)]
        if grid_of(mid) == 'uk' or (m.grid == 'eu' and mid in AREAS) or (end and t0 < end) or not set(leads) <= set(m._mstep_list(mid, mrun)):
            continue                                         # (nor one whose map ends inside this one)
        try:
            a, b, c = (cut(mid, mrun, int(x)) for x in leads)
        except Exception:                                    # a map of its that is not there
            continue
        got.append(b - (1 - f) * a - f * c)
        if len(got) == BENDS:
            break
    return np.mean(got, 0) if got else 0.0


def _parts(m, run, h, var, box, who=None):
    """[(member, its field at T+h: the wide grid's part over the UK, or the UK's map)], each member once (of those `who` says yes to).
    One between its maps is drawn there by the time, and given the others' bend where they are more than GAP hours apart."""
    vt, bends = run + timedelta(hours=h), {}

    def cut(mid, mrun, step):
        return m._raw(mid, mrun, var, step)[box]

    def get(mid, mrun):
        lead = (vt - mrun).total_seconds() / 3600
        if grid_of(mid) == 'uk':
            return mid, m._member(mid, mrun, var, lead)
        lo, hi = _between(m, mid, mrun, lead)
        a = cut(mid, mrun, lo)
        if hi == lo:
            return mid, a
        a = a + (lead - lo) / (hi - lo) * (cut(mid, mrun, hi) - a)
        if hi - lo > GAP and LAYERS[var].get('bend'):
            t = mrun + timedelta(hours=lo), mrun + timedelta(hours=hi)
            if t not in bends:
                bends[t] = _bend(m, run, h, var, *t, cut)
            a = a + bends[t]
        return mid, a
    return m._first([x for x in m.members(run, var, h) if who is None or who(x[0])], get)


def _detail(m, run, h, var, ukv):
    """The UKV's own detail: how it stands out from itself rounded to ROUND_KM, the mean of its maps at T+h and STEADY hours
    either side. What its hills, coasts and towns do stays from map to map; where it puts a shower does not (nor is any of
    it worth having out at sea: see `near`)."""
    def at(t):
        vt = run + timedelta(hours=t)
        got = m._first([x for x in m.members(run, var, t) if x[0] == 'ukv'], lambda mid, mrun: m._member(mid, mrun, var, (vt - mrun).total_seconds() / 3600))
        return [a for a in got if np.isfinite(a).all()]
    a = np.mean([ukv, *(at(h - STEADY) if h >= STEADY else []), *at(h + STEADY)], 0)
    g = ground(m)
    return a - g.up(g.rounded(a))


# ── the layer ───────────────────────────────────────────────────────────
def field(m, run, h, var):
    """MWUK's layer at T+h, on the UK's map. m: the ConsensusModel."""
    if var == 'windchill':
        from .models import _windchill
        return _windchill(joined(m, run, h, 't2'), joined(m, run, h, 'wind10')).astype(np.float32)
    out = joined(m, run, h, var)
    return np.minimum(out, joined(m, run, h, 't2')) if var == 'td2' else out     # (each joined by itself, they can cross: by night, in fog)


def joined(m, run, h, var):
    """The members' fields of a layer at T+h as one."""
    from . import consensus as C
    S, g, vt = LAYERS[var], ground(m), run + timedelta(hours=h)
    got = _parts(m, run, h, var, g.box)
    if len(got) < C.MIN_NOW:
        raise KeyError(f'MWUK: {len(got)} members at T+{h}')
    counts = [(mid, count(var, mid, h)) for mid, _ in got]
    if not sum(w for _, w in counts) > 0:
        counts = [(mid, 1.0) for mid, _ in got]
    ukv = next((a for mid, a in got if mid == 'ukv' and np.isfinite(a).all()), None) if 'detail' in S else None
    detail = _detail(m, run, h, var, ukv) if ukv is not None else None
    with C._COMBINE:
        num, den = np.zeros(g.shape, np.float32), np.float32(0)
        wide = np.zeros((g.box[0].stop - g.box[0].start, g.box[1].stop - g.box[1].start), np.float32)
        wide_n = 0.0
        for (mid, a), (_, w) in zip(got, counts):
            if not w > 0:
                continue
            if mid == 'ukv' and ukv is not None:             # what it has in common with the others here, its detail below
                a = g.rounded(a)
            ok = np.isfinite(a)
            whole = bool(ok.all())
            v, n = (np.float32(w) * a, np.float32(w)) if whole else (np.float32(w) * np.where(ok, a, 0), np.float32(w) * ok)
            if a.shape == g.shape:
                num, den = num + v, den + n
            else:                                            # joined on their own grid first, drawn up once
                wide, wide_n = wide + v, wide_n + n
        if np.any(wide_n):
            num, den = num + g.up(wide), den + (np.maximum(g.up(wide_n), 0) if np.ndim(wide_n) else np.float32(wide_n))
        with np.errstate(all='ignore'):
            out = np.where(den > 1e-3, num / den, np.nan).astype(np.float32) if np.ndim(den) else num / den
        if detail is not None:
            out += np.float32(_joint(S['detail'], counts)) * g.near * detail
        slope = S.get('height' if detail is not None else 'height_alone')
        if slope and g.hill is not None:                     # by 100 m that the ground stands above that around it
            out += np.float32(_joint(slope, counts)) * g.hill
        err = _joint({mid: usual_error(var, mid, vt, h) for mid, _ in counts}, counts)
        if err:
            out -= np.float32(err) * g.land
        if 'stretch' in S:                                   # a mean of several winds falls short of the strong ones
            out += np.interp(out, S['stretch']['at'], S['stretch']['add'])
        return np.clip(out, *S['range']).astype(np.float32)


# ── around the UK's map ─────────────────────────────────────────────────
def _heights():
    """mdata/eu_ground.npz: `map`, the ground MWUK Europe's temperatures are for (the Met Office Global's; steps of 5 m), and how far
    above it each other member's lies (steps of 20 m)."""
    with _LOCK:
        if 'heights' not in _FIXED:
            with np.load(Path(__file__).with_name('eu_ground.npz')) as z:
                _FIXED['heights'] = {k: z[k] for k in z.files}
        return _FIXED['heights']


def map_ground():
    """How high the ground is (m) that each cell of MWUK Europe's map has its temperature for."""
    return _heights()['map'].astype(np.float32) * 5


def _above(mid):
    """What a member's temperature gains on the way from its own ground to the map's (C), or None: nothing (the Met Office Global's own)."""
    up = _heights().get('gfs' if mid == 'aigfs' else mid)
    return None if up is None else up.astype(np.float32) * np.float32(20 * LAPSE)


def _share(var, mid, h):
    """How much a member counts at T+h around the UK's map: as on it, but for LESS. (The UKV has its say through the UK's own.)"""
    if mid == 'icon_europe':
        return LESS.get(var, 1.0) * count(var, 'icon', h)
    return 0.0 if mid == 'ukv' else count(var, mid, h)


def around(m, run, h, var):
    """MWUK Europe's layer at T+h, for all but the UK's own map (m: europe.ConsensusEurope, which lays that in)."""
    from . import consensus as C
    from .europe import mean
    if var == 'windchill':
        from .models import _windchill
        return _windchill(around(m, run, h, 't2'), around(m, run, h, 'wind10')).astype(np.float32)
    got = _parts(m, run, h, var, (slice(None), slice(None)), lambda mid: _share(var, mid, h) > 0)
    if len(got) < C.MIN_NOW:
        raise KeyError(f'MWUK Europe: {len(got)} members at T+{h}')
    S = LAYERS[var]
    with C._COMBINE:
        if var in HILLY:
            got = [(mid, a if up is None else a + up) for mid, a in got for up in (_above(mid),)]
        out = mean([a for _, a in got], [mid for mid, _ in got], [_share(var, mid, h) for mid, _ in got])
        if 'stretch' in S:
            out += np.interp(out, S['stretch']['at'], S['stretch']['add']).astype(np.float32)
        return np.clip(out, *S['range']).astype(np.float32)
