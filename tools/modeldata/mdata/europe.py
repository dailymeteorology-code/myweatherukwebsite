"""MWUK and MWUK SHORT over the whole of Europe (25 Dec 2026, the user: "if you cam expand both MWUK SHORT and main
model to across the whole of Europe"), on the world's models' wide 10 km grid.

The same place says the same on both maps (the user, 23 Dec 2026: "when I switch to the EU view it shows completely
different data for the UK"), so each is its UK model's own forecast there and carries on from it:

  MWUK Europe (`consensus_eu`): MWUK's runs, steps and members (mdata/consensus.py: the same nine models from the same
  runs, ICON-EU with its whole area), cell by cell their middle. The UKV reaches the British Isles and round them,
  ICON-EU and ARPEGE Europe: each counts less towards the edge of its own map (`place`), so the middle is a weighted
  one (`middle`: the mean of the members' central tenth, by weight; of members that all count in full it is the plain
  median) and no edge shows. Its rain is made as MWUK's is (mdata/rain.py), each model's rates read as the
  radar's by tables for 10 km squares (AS_OFTEN), within windows of about 1000 km. Its temperature, dew point, wind, gusts,
  pressure and wind chill are, since 28 Dec 2026, not the middle but the mean of the members by how much each counts so many
  hours ahead (mdata/weights.py `around`). MWUK's own of these layers, and its own rain and chance of rain, are laid in over
  the UK's map, with a soft edge. What the weather radar changes in MWUK's running total (mdata/ahead.py) this one's takes on
  as well.

  MWUK SHORT Europe (`mix_eu`): over the UK's map MWUK SHORT itself, every layer of it; around it the mean of the
  three models that forecast Europe hour by hour in detail: ICON-EU 6.5 km, ARPEGE 0.1 degree and the Met Office
  Global 10 km (the last alone where the other two end). Its runs are MWUK SHORT's three-hourly ones, with the ICON-EU
  run that one is paired with and each of the other two's newest whole run, fixed when the run is first listed
  (DATA/mix_eu.json). They go as far as MWUK SHORT's, T+111 to T+117 (29 Dec 2026): the Global's 06Z and 18Z runs end at
  T+69, and past that its 00Z or 12Z run before goes on (`tails`, as MWUK's); ARPEGE's all end at T+102, the last
  half day has the other two.

Measured against Europe's weather radars (EUMETNET OPERA, read as the Met Office's over the UK), on 10 km squares:
  * 84 forecasts of 17 April to 8 November 2026, 9 to 108 hours ahead, of the members with an archive, each half read
    with the tables of the other: the radar had rain (0.05 mm/h) on 9.4 % of what it sees, the members' median on
    22.7 %, this on 9.4 %; the fractions skill (10 to 70 km, the mean of 0.1, 0.5 and 2 mm/h) 0.369 and 0.434. One
    table of rates for the whole of Europe gave 0.416, windows of 400 to 1500 km all 0.434. Other shares than MWUK's
    changed it by less than 0.003.
  * MWUK SHORT's three on 24 and 25 December 2026, 2 to 24 hours ahead: 0.526, 0.520 and 0.528 each alone, 0.522 their
    mean, 0.543 this way, all three alike (no other shares did better).
ICON-EU, ARPEGE and GDPS are only kept a few days, so their tables are those two days', brought to the long measure by
how the five others' read on them (they were a tenth heavier than usual from 1 mm/h on).
"""
from __future__ import annotations

import json
import threading
import time
from datetime import datetime, timedelta, timezone

import numpy as np

from . import chance, consensus as C, fog, mix as M, rain as R, weights as W
from .common import DATA, frames_root, grid_meta, grid_of, lonlat, njit, write_json
from .consensus import ConsensusModel, _utc

# Each member's rates (mm/h, on 10 km squares) that come as often as the radar's rain.RADAR
AS_OFTEN = {
    'ukv': (0.095, 0.150, 0.250, 0.540, 1.03, 2.09, 4.08, 6.99),
    'icon_europe': (0.190, 0.273, 0.398, 0.680, 1.09, 2.02, 3.56, 5.75),
    'mo_global': (0.156, 0.232, 0.353, 0.648, 1.10, 1.98, 3.65, 6.31),
    'ifs': (0.277, 0.344, 0.441, 0.651, 0.935, 1.43, 2.21, 3.28),
    'aifs': (0.300, 0.351, 0.418, 0.557, 0.739, 1.06, 1.56, 2.33),
    'gfs': (0.189, 0.258, 0.362, 0.602, 0.960, 1.72, 3.19, 5.87),
    'aigfs': (0.278, 0.330, 0.405, 0.566, 0.800, 1.23, 1.94, 3.11),
    'gdps': (0.216, 0.290, 0.400, 0.645, 1.01, 1.84, 3.56, 7.40),
    'arpege': (0.210, 0.290, 0.405, 0.650, 1.01, 1.74, 3.10, 4.86)}
# ICON-EU's past its hourly steps, for MWUK SHORT Europe: as MWUK SHORT's own table there is to the one before (mdata/mix.py)
ICON_3H = tuple(a * b / c for a, b, c in zip(AS_OFTEN['icon_europe'], M.AS_OFTEN['icon_3h'], M.AS_OFTEN['icon']))
WINDOW = 100                                                 # cells of 10 km between the middles of the rain's windows
# The maps that end inside this one: west, south, east, north. Each model counts from nothing at its edge to in full
# EDGE_KM inside it; the UKV and MWUK SHORT, whose map is the UK's grid, from UK_EDGE_KM.
AREAS = {'icon_europe': (-23.5, 29.5, 62.5, 70.5), 'arpege': (-32.0, 20.0, 42.0, 72.0)}
EDGE_KM, UK_EDGE_KM = 300.0, 150.0
LEAST = 1e-3
# raised, with the UK model's own number, when the way the rain is made changes (`made`)
CONS_MADE, SHORT_MADE = 1, 1
AROUND_MADE = 1                                              # and the way the layers of mdata/weights.py are around the UK's map; none before 28 Dec 2026
STATE = DATA / 'mix_eu.json'

SOURCE_CONS_EU = ('MWUK over Europe: the middle of nine models (ECMWF IFS and AIFS, NOAA GFS and AIGFS, Met Office Global and UKV, '
                  'DWD ICON-EU, Meteo-France ARPEGE, ECCC GDPS), 10 km')
SOURCE_SHORT_EU = ('MWUK SHORT over Europe: MWUK SHORT over the UK and Ireland, and DWD ICON-EU, Meteo-France ARPEGE and the '
                   'Met Office Global together around it, 10 km')

_FIXED, _FLOCK = {}, threading.RLock()


def _fixed(key, make):
    """What never changes about the grids, worked out once."""
    with _FLOCK:
        if key not in _FIXED:
            _FIXED[key] = make()
        return _FIXED[key]


def _ease(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


# ── the UK's 2 km map on the wide one ───────────────────────────────────
def _uk_cells():
    """The UK grid's cells on the wide grid: (the block of it they fall in, as rows and columns; each one's cell within
    that block; how many each has; how much the UK's own counts there)."""
    from pyproj import Transformer
    u, g = grid_meta('uk'), grid_meta('eu')
    x = u['x0'] + u['dx'] * np.arange(u['nx'])
    y = u['y_top'] - u['dx'] * np.arange(u['ny'])
    xx, yy = np.meshgrid(x, y)
    X, Y = Transformer.from_crs(u['proj'], g['proj'], always_xy=True).transform(xx, yy)
    i = np.rint((X - g['x0']) / g['dx']).astype(np.int64)
    j = np.rint((g['y_top'] - Y) / g['dx']).astype(np.int64)
    j0, j1, i0, i1 = j.min(), j.max() + 1, i.min(), i.max() + 1
    shape = (int(j1 - j0), int(i1 - i0))
    at = ((j - j0) * shape[1] + (i - i0)).ravel()
    n = np.bincount(at, minlength=shape[0] * shape[1])
    km = np.minimum(np.minimum(xx - x[0], x[-1] - xx), np.minimum(yy - y[-1], y[0] - yy)) / 1000.0
    fade = np.bincount(at, weights=_ease(km / UK_EDGE_KM).ravel(), minlength=n.size) / np.maximum(n, 1)
    fade[2 * n < _full()] = 0
    return (slice(int(j0), int(j1)), slice(int(i0), int(i1))), at, n.reshape(shape), fade.reshape(shape).astype(np.float32)


def _full():
    """How many of the UK's cells one of the wide grid's holds."""
    return (grid_meta('eu')['dx'] / grid_meta('uk')['dx']) ** 2


def down(a):
    """A field on the UK's 2 km grid as the wide grid's cells in `uk_block`: the mean of each one's own, NaN where fewer
    than half of them have a value."""
    _, at, n, _ = _fixed('uk', _uk_cells)
    v = np.asarray(a, np.float32).ravel()
    ok = np.isfinite(v)
    if ok.all():
        total, m = np.bincount(at, weights=v, minlength=n.size), n.ravel()
    else:
        total, m = np.bincount(at[ok], weights=v[ok], minlength=n.size), np.bincount(at[ok], minlength=n.size)
    return np.where(2 * m >= _full(), total / np.maximum(m, 1), np.nan).reshape(n.shape).astype(np.float32)


def uk_block():
    """Where the UK's map lies on the wide grid (rows, columns), and how much the UK's own counts there (0-1)."""
    box, _, _, fade = _fixed('uk', _uk_cells)
    return box, fade


def on_wide(a):
    """`down`, in the whole of the wide grid (NaN around it)."""
    g = grid_meta('eu')
    out = np.full((g['ny'], g['nx']), np.nan, np.float32)
    out[uk_block()[0]] = down(a)
    return out


def laid_in(out, uk):
    """A field on the wide grid with the UK's own (on its 2 km grid) in its place over the UK's map, its edge soft."""
    box, w = uk_block()
    u, e = down(uk), out[box]
    with np.errstate(invalid='ignore'):
        both = np.where(np.isfinite(e) & np.isfinite(u), w * u + (1 - w) * e, np.where(w >= 0.5, u, e))
    out[box] = np.where(w > 0, both, e)
    return out


# ── how much each member counts, by place ───────────────────────────────
def _place(mid):
    g = grid_meta('eu')
    if mid == 'ukv':
        w = np.zeros((g['ny'], g['nx']), np.float32)
        w[uk_block()[0]] = uk_block()[1]
        return w
    west, south, east, north = AREAS[mid]
    lon, lat = lonlat('eu')
    km = 111.2 * np.minimum(np.minimum(lat - south, north - lat), np.cos(np.radians(lat)) * np.minimum(lon - west, east - lon))
    return _ease(km / EDGE_KM).astype(np.float32)


def place(mid):
    """How much a member counts at each cell of the wide grid (0-1), or None: in full everywhere."""
    return _fixed(mid, lambda: _place(mid)) if mid == 'ukv' or mid in AREAS else None


# ── several fields as one ───────────────────────────────────────────────
if njit:
    @njit(cache=True, nogil=True)
    def _middle_kernel(A, s, at, W, least, core):
        M, ny, nx = A.shape
        out = np.empty((ny, nx), np.float32)
        v, w = np.empty(M), np.empty(M)
        for j in range(ny):
            for i in range(nx):
                n, all_ = 0, 0.0
                for m in range(M):
                    x = A[m, j, i]
                    if x != x:
                        continue
                    q = s[m] if at[m] < 0 else s[m] * W[at[m], j, i]
                    if q < 1e-3:
                        continue
                    k = n
                    while k > 0 and v[k - 1] > x:
                        v[k], w[k] = v[k - 1], w[k - 1]
                        k -= 1
                    v[k], w[k] = x, q
                    n += 1
                    all_ += q
                if all_ < least:
                    out[j, i] = np.nan
                    continue
                lo, hi = (0.5 - core / 2) * all_, (0.5 + core / 2) * all_
                got, seen = 0.0, 0.0
                for k in range(n):
                    a = max(seen, lo)
                    seen += w[k]
                    b = min(seen, hi)
                    if b > a:
                        got += (b - a) * v[k]
                out[j, i] = got / (hi - lo)
        return out


def _weights(mids, shares=None):
    """(shares, each member's row in the places' stack or -1, that stack)."""
    at, some = np.full(len(mids), -1, np.int64), []
    for k, mid in enumerate(mids):
        p = place(mid)
        if p is not None:
            at[k] = len(some)
            some.append(p)
    return np.asarray(shares if shares is not None else [1.0] * len(mids), np.float64), at, \
        np.stack(some) if some else np.zeros((1, 1, 1), np.float32)


def middle(fields, mids, least=0.0, core=0.1):
    """The members' middle, each by how much it counts there: the mean of the values that lie, by weight, in the central
    tenth of them. Of up to ten that all count in full it is their median; as one counts less it moves smoothly to the
    median of the others. (`core`: how much of their weight that central part is.) NaN where less than `least` members' worth is there."""
    s, at, W = _weights(mids)
    if njit:
        return _middle_kernel(np.stack(fields).astype(np.float32), s, at, W, float(max(least, LEAST)), float(core))
    A = np.stack(fields).astype(np.float32)                      # no numba: the same, slower
    w = np.stack([np.isfinite(a) * (1.0 if at[k] < 0 else W[at[k]]) for k, a in enumerate(fields)])
    w[w < 1e-3] = 0
    o = np.argsort(np.where(w > 0, A, np.inf), 0)
    A, w = np.take_along_axis(np.nan_to_num(A), o, 0), np.take_along_axis(w, o, 0)
    top = np.cumsum(w, 0)
    all_ = top[-1]
    part = np.clip(np.minimum(top, (0.5 + core / 2) * all_) - np.maximum(top - w, (0.5 - core / 2) * all_), 0, None)
    return np.where(all_ < max(least, LEAST), np.nan, (part * A).sum(0) / np.maximum(core * all_, 1e-9)).astype(np.float32)


def mean(fields, mids, shares=None):
    """Their mean, each by its share and how much it counts there; NaN where none does."""
    s, at, W = _weights(mids, shares)
    num, den = np.zeros(fields[0].shape, np.float32), np.zeros(fields[0].shape, np.float32)
    for k, a in enumerate(fields):
        w = np.isfinite(a) * (np.float32(s[k]) if at[k] < 0 else np.float32(s[k]) * W[at[k]])
        num += w * np.nan_to_num(a)
        den += w
    return np.where(den > LEAST, num / np.maximum(den, LEAST), np.nan).astype(np.float32)


# ── the two models ──────────────────────────────────────────────────────
class Wide(ConsensusModel):
    """One of our models over the whole of Europe: MWUK's way of getting at its members' frames (mdata/consensus.py), on
    the wide grid. Their layers there are asked of the server too, not made by its own process: MWUK, on the UK's grid,
    asks for the same ones at the same time, and each is fetched and made once."""
    res_km = 10.0
    ASKS = True

    def sources(self, var, mid=None):
        return fog.needs(mid) if var in fog.LAYERS else C.SRC_OF.get(var, [var])

    def _onto(self, mid, a, straight=False):
        return a if grid_of(mid) == self.grid else on_wide(a)

    def _status(self, mid, run, var, steps=0):
        """(is this layer whole, for so many steps, and made the way it is made now; its folder)."""
        from .job import made_now
        d = frames_root(grid_of(mid)) / mid / f'{run:%Y%m%dT%H%MZ}' / var
        try:
            s = json.loads((d / 'status.json').read_text())
        except Exception:
            return False, d
        return s.get('state') == 'complete' and s.get('made') == made_now(mid, var) and len(s.get('steps') or []) >= steps, d

    def share(self, mid, h, lead):
        """How much a member's rain counts at T+h, `lead` hours into its own run: a number, or a field of it by place."""
        return 1.0

    def rates(self, run, h):
        """[(member, its precipitation at T+h read as the radar's on 10 km squares, its share)], each member once."""
        vt = run + timedelta(hours=h)

        def get(mid, mrun):
            lead = (vt - mrun).total_seconds() / 3600
            return mid, R.like_radar(self._rate(mid, mrun, lead), self.often(mid, lead)), self.share(mid, h, lead)
        got = self._first(self.members(run, 'precip_rate', h), get)
        if len(got) < self.MIN_RAIN:
            raise KeyError(f'{self.label}: {len(got)} members at T+{h}')
        return got

    @staticmethod
    def often(mid, lead):
        """The table that a member's rates are read by at this hour of its run."""
        return AS_OFTEN[mid]

    @staticmethod
    def _together(got):
        """The members' rain as one (mdata/rain.py)."""
        fields = [a for _, a, _ in got]
        s = [1.0 if np.ndim(x) else x for *_, x in got]
        w = [x if np.ndim(x) else place(m) for m, _, x in got]
        with C._COMBINE:
            return R.pooled_near(fields, s, R.where(fields, s, places=w), WINDOW, w)

    def _wind(self, run, h):
        """[(member, its wind's two components)] at T+h."""
        vt = run + timedelta(hours=h)

        def get(mid, mrun):
            lead = (vt - mrun).total_seconds() / 3600
            st = self._mstep_list(mid, mrun)
            if not st or not st[0] <= lead <= st[-1]:
                raise KeyError(f'{mid} does not reach T+{lead}')
            near = min(st, key=lambda x: abs(x - lead))
            s, d = self._raw(mid, mrun, 'wind10', near), np.radians(self._raw(mid, mrun, 'wdir10', near))
            return mid, (self._onto(mid, -s * np.sin(d)), self._onto(mid, -s * np.cos(d)))
        return self._first(self.members(run, 'wdir10', h), get)

    def _fields(self, run, h, var):
        """[(member, its field at T+h)]."""
        vt = run + timedelta(hours=h)
        return self._first(self.members(run, var, h), lambda mid, mrun: (mid, self._member(mid, mrun, var, (vt - mrun).total_seconds() / 3600)))


class ConsensusEurope(Wide):
    id, label = 'consensus_eu', 'MWUK Europe'
    variables = list(C.VARS)
    MIN_RAIN = C.MIN_NOW
    BY_FALLS = False                                             # (measured at home only: mdata/chance.py, 7)

    def __init__(self):
        super().__init__()
        self._uk = ConsensusModel()                              # MWUK itself, for its own layers over the UK
        self._uk.ASKS = True

    @property
    def made(self):
        return self._made(100 * C.RAIN_MADE + CONS_MADE, 10000 * (W.MADE + AROUND_MADE), 1000000 * C.TOTALS_MADE, 100000 * chance.MADE)

    @staticmethod
    def _listed(models):
        return consensus_entry(C.catalog_entry(models, save=False))

    def share(self, mid, h, lead):
        return C.share('icon' if mid == 'icon_europe' else mid, h)

    def prepare(self, run, var, first=None):
        super().prepare(run, var, first)
        if (var in ('precip_rate', 'rain_chance', 'rain_agree', *fog.LAYERS) or var in W.OWN) and not self._status('consensus', run, var)[0]:
            self._uk.prepare(run, var, first)                    # its own is not made yet: worked out here (never waited
            #                                                      for: its own making waits for this grid's workers)

    def _uk_own(self, run, h, var):
        """MWUK's own layer, on the UK's grid: its frame, or worked out."""
        whole, d = self._status('consensus', run, var)
        if whole and (d / f'{h}.bin').exists():
            return self._read(d / f'{h}.bin')
        return self._uk.field(run, h, var, None)

    def _votes(self, run, h, got=None):
        """The members' votes for rain (mdata/chance.py), each from the rate on that it has one from on the UK's map."""
        def give():
            for m, a, x in got or self.rates(run, h):
                least = R.like_radar(np.float32([C.AS_OFTEN['icon' if m == 'icon_europe' else m][R.RADAR.index(chance.RAIN)]]), AS_OFTEN[m])[0]
                yield x if place(m) is None else x * place(m), a, least
        return chance.votes(run, self.grid, self.made['rain_chance'], h, give)

    def uk_rate(self, run, h):
        return self._uk_own(run, h, 'precip_rate')

    def _of_uk(self, a):
        return np.nan_to_num(on_wide(a))

    def _middle(self, who, fields):
        return middle(fields, who, C.MIN_NOW, 0.5)                # (C._middle_half, each by how much it counts)

    def _kinds(self, mid, mrun, lead, idx):
        if grid_of(mid) == self.grid:
            return super()._kinds(mid, mrun, lead, idx)
        # the UKV: how much of each 10 km cell is wet, and how frozen what falls there is
        st = self._mstep_list(mid, mrun)
        if not st or not st[0] <= lead <= st[-1]:
            raise KeyError(f'{mid} does not reach T+{lead}')
        b = self._raw(mid, mrun, 'ptype', min(st, key=lambda x: abs(x - lead)))
        code = np.where(np.isfinite(b), np.rint(b), 0).astype(np.int32)
        kind = np.where(code > 0, (code - 1) // 63, -1)
        part = lambda a: np.nan_to_num(on_wide(a.astype(np.float32)).ravel()[idx])                # noqa: E731
        wet, ice = part(kind >= 0), part(kind == 3)
        frozen = part((kind == 2) + 0.5 * (kind == 1))
        w = wet >= 0.2
        i = w & (ice >= 0.5 * wet)
        with np.errstate(all='ignore'):
            return w, i, np.where(w & ~i & (wet - ice > 1e-3), np.clip(frozen / (wet - ice), 0, 1), np.nan)

    def _ptype(self, run, h, prev_h=None):
        """MWUK's precipitation type (ConsensusModel._ptype), each member's vote by how much it counts there."""
        from .derived import RT_LO, SLEET_SHARE, SNOW_SHARE, typed_rate
        whole, d = self._status(self.id, run, 'precip_rate')
        own = d / f'{h}.bin'
        rate = self._read(own) if whole and own.exists() else self.field(run, h, 'precip_rate', prev_h)
        idx = np.flatnonzero(np.nan_to_num(rate) >= RT_LO)
        code = np.ones(rate.shape, np.int32)
        if idx.size:
            vt = run + timedelta(hours=h)
            got = self._first(self.members(run, 'ptype', h),
                              lambda mid, mrun: (mid, *self._kinds(mid, mrun, (vt - mrun).total_seconds() / 3600, idx)))
            if len(got) < C.MIN_TYPED:
                raise KeyError(f'{self.label}: {len(got)} members with a type at T+{h}')
            with C._COMBINE:
                votes = [np.ones(idx.size, np.float32) if place(m) is None else place(m).flat[idx] for m, *_ in got]
                n_wet = np.sum([v * w for v, (_, w, _, _) in zip(votes, got)], 0)
                n_ice = np.sum([v * i for v, (_, _, i, _) in zip(votes, got)], 0)
                S = np.stack([g[3] for g in got])
                V = np.where(np.isfinite(S), np.stack(votes), 0)
                o = np.argsort(np.where(V > 0, S, np.inf), 0)
                S, V = np.take_along_axis(np.nan_to_num(S), o, 0), np.take_along_axis(V, o, 0)
                top = np.cumsum(V, 0)
                part = np.clip(np.minimum(top, 0.55 * top[-1]) - np.maximum(top - V, 0.45 * top[-1]), 0, None)
                share = np.where(top[-1] > LEAST, (part * S).sum(0) / np.maximum(0.1 * top[-1], 1e-9), np.nan)
                c = np.select([(n_ice >= 1.5) & (2 * n_ice >= n_wet), share >= SNOW_SHARE - 1e-6, share >= SLEET_SHARE - 1e-6], [3, 5, 7], 1)
            code.flat[idx] = self._lone(run, h, rate.shape, idx, c, n_wet < 0.05)          # (wet here in none of them; with its turn given back, as there)
        return typed_rate(rate, code)

    def _damp(self, run, h):
        """The dew point around the UK's map, never above the temperature there (each is joined by itself: by night, in fog, they can cross)."""
        whole, d = self._status(self.id, run, 't2')
        warm = self._read(d / f'{h}.bin') if whole and (d / f'{h}.bin').exists() else W.around(self, run, h, 't2')
        return np.fmin(W.around(self, run, h, 'td2'), warm)

    def field(self, run, h, var, prev_h, prev_raw=None):
        if var == 'ptype':
            return self._ptype(run, h, prev_h)
        if var == 'rain_chance':
            return laid_in(self._chance(run, h), self._uk_own(run, h, var))
        if var == 'fog_chance':
            return laid_in(fog.field(self, run, h, var), self._uk_own(run, h, var))
        if var == 'vis':                                         # (100 m and 10 km together are 1 km, not 5)
            return np.exp(laid_in(*(np.log(np.maximum(a, 0.01)) for a in (fog.field(self, run, h, var), self._uk_own(run, h, var)))))
        if var in ('precip_rate', 'rain_agree'):
            uk = self._uk_own(run, h, var)
            got = self.rates(run, h)
            if var == 'precip_rate':
                self._votes(run, h, got)
                return laid_in(self._together(got), uk)
            mids, fields, _ = zip(*got)
            return laid_in(100.0 * mean([np.where(np.isfinite(a), a >= C.RAIN, np.nan).astype(np.float32) for a in fields], mids), uk)
        if var == 'wdir10':
            got = self._wind(run, h)
            if len(got) < C.MIN_NOW:
                raise KeyError(f'{self.label}: {len(got)} members at T+{h}')
            mids = [m for m, _ in got]
            u, v = mean([w[0] for _, w in got], mids), mean([w[1] for _, w in got], mids)
            return np.mod(np.degrees(np.arctan2(-u, -v)), 360.0).astype(np.float32)
        if var in C.TOTALS:
            return self._total(run, h, var)
        if var in W.OWN:
            return laid_in(W.around(self, run, h, var) if var != 'td2' else self._damp(run, h), self._uk_own(run, h, var))
        got = self._fields(run, h, self.sources(var)[0])
        if len(got) < C.MIN_NOW:
            raise KeyError(f'{self.label}: {len(got)} members at T+{h}')
        mids, fields = zip(*got)
        with C._COMBINE:
            if var in ('t2_spread', 'mslp_spread'):
                m = mean(fields, mids)
                return np.sqrt(mean([(a - m) ** 2 for a in fields], mids))
            return middle(fields, mids, C.MIN_NOW)


def consensus_entry(uk):
    """MWUK Europe's catalogue entry from MWUK's own: the same runs, steps and members, ICON-EU with its whole area."""
    if not uk or not uk.get('runs'):
        return None

    def wide(members):
        return {('icon_europe' if m == 'icon' else m): t for m, t in (members or {}).items()}
    runs = [dict(r, members=wide(r['members']), tails=wide(r.get('tails'))) for r in uk['runs']]
    return {'id': 'consensus_eu', 'label': ConsensusEurope.label, 'res_km': 10.0, 'grid': grid_of('consensus_eu'), 'source': SOURCE_CONS_EU,
            'variables': list(C.VARS), 'runs': runs}


class ShortEurope(Wide):
    id, label = 'mix_eu', 'MWUK SHORT Europe'
    # MWUK SHORT's own layers, so that every one is there on both maps; the freezing level, the cloud base and the snow
    # risk by conditions are ICON-EU's, the only one of the three that has them
    variables = M.BLEND + ['ptype', 'wx', 'fog_vis', 'gust_peak', 'snow_acc', 'snow_cond']
    MIN_RAIN = 1
    _hills = None

    @property
    def made(self):
        from . import lying
        from .derived import SNOW_COND_MADE
        from .recipes import made_of
        return made_of(self.variables, M.RAIN | {'ptype', 'wx'} | set(M.TOTALS), 100 * M.RAIN_MADE + SHORT_MADE) | {'snow_cond': SNOW_COND_MADE} | lying.made(self.id, self.variables)

    @staticmethod
    def _listed(models):
        return short_entry(models, save=False)

    def sources(self, var, mid=None):
        return ['precip_rate', 'snow_rate'] if var in ('rain_rate', 'snow_rate') else ['wind10', 'wdir10'] if var == 'wdir10' else [var]

    def share(self, mid, h, lead):
        """All alike. The Met Office Global's rate is that of the moment and hourly for its first 54 hours only: where one
        of the other two reaches it bows out as those end, and is back at the steps past T+54, three hours apart as its
        own; where neither does it stays, its nearest map standing in for the hours between (_rate)."""
        if mid != 'mo_global' or h > 54 or lead <= 46:
            return 1.0
        other = _fixed('icon or arpege', lambda: np.maximum(place('icon_europe'), place('arpege')))
        return 1 - (1 - np.float32(np.clip((55 - lead) / 9, 0, 1))) * other

    @staticmethod
    def often(mid, lead):
        return ICON_3H if mid == 'icon_europe' and M.reads(lead) == 'icon_3h' else AS_OFTEN[mid]

    def _rate(self, mid, mrun, lead, var='precip_rate'):
        """As MWUK's, but a rate of the moment is its nearest map's (an hour off at most): one drawn between two maps
        three hours apart would be two bands of rain, neither of them where it is."""
        if mid not in C.MEANS:
            st = self._mstep_list(mid, mrun)
            near = min(st, key=lambda s: abs(s - lead)) if st else None
            if near is None or abs(near - lead) > 1.5:
                raise KeyError(f'{mid} does not reach T+{lead}')
            lead = near
        return super()._rate(mid, mrun, lead, var)

    def prepare(self, run, var, first=None):
        super().prepare(run, var, first)
        if var == 'frz':                                         # its hills, for the height above the ground
            super().prepare(run, 'orog', first)
        for v in ('wind10', 'wdir10') if var == 'wdir10' else (var,):       # MWUK SHORT's own: asked of the UK's workers
            if self._status('mix', run, v, len(self.steps(run)))[0]:
                continue
            key = ('mix', run.isoformat(), v)
            with C._LOCK:
                if key not in C._JOBS or C._JOBS[key].done():
                    C._JOBS[key] = C._POOL.submit(C._subjob, 'mix', run.isoformat(), v, first)

    def _short(self, run, h, var):
        """MWUK SHORT's own frame, waited for while it is being made (never one made another way than now)."""
        from .job import made_now
        d = self._status('mix', run, var)[1]
        p = d / f'{h}.bin'
        while True:
            fut = C._JOBS.get(('mix', run.isoformat(), var))
            over = fut is None or fut.done()
            if p.exists():
                try:
                    if json.loads((d / 'status.json').read_text()).get('made') == made_now('mix', var):
                        return self._read(p)
                except (OSError, ValueError):
                    pass
            if over:
                raise FileNotFoundError(f'MWUK SHORT {var} has no T+{h}')
            time.sleep(0.25)

    def fall(self, run, h, var):
        """What falls at T+h, mm/h: all of it, or the snow or the rain of it."""
        got = self.rates(run, h)
        p = self._together(got)
        if var == 'precip_rate':
            return p
        vt = run + timedelta(hours=h)
        by = dict(self.members(run, 'precip_rate', h))
        all_, snow, mids = [], [], []
        for mid, *_ in got:                                      # of what falls in them, how much is snow
            lead = (vt - by[mid]).total_seconds() / 3600
            try:
                s = self._rate(mid, by[mid], lead, 'snow_rate')
            except (KeyError, FileNotFoundError):
                continue
            all_.append(self._rate(mid, by[mid], lead))
            snow.append(s)
            mids.append(mid)
        if not mids:
            raise KeyError(f'{self.label}: no snow at T+{h}')
        s = np.clip(np.nan_to_num(mean(snow, mids)) / np.maximum(np.nan_to_num(mean(all_, mids)), 1e-6), 0, 1)
        return p * (s if var == 'snow_rate' else 1 - s)

    def _sum(self, run, h, var):
        """The three's running total at T+h: the mean of those that say what falls and, from where one of them ends or goes on with
        an older run, what falls from there on by those that are left, so that it never jumps."""
        st = self.steps(run)
        i = st.index(h)

        def falls(who, a, b):
            if not who:
                raise KeyError(f'{self.label}: no {var} at T+{st[b]}')
            return mean([self._since(mid, mrun, run, var, st[b], st[a]) for mid, mrun in who], [mid for mid, _ in who])
        while True:
            who = self._givers(run, var)
            begins = [0] + [k for k in range(1, i) if who[k] != who[k + 1]]
            try:
                out = falls(who[i], begins[-1], i)
                for a, b in zip(begins, begins[1:]):
                    key = run, var, a, b, who[b]
                    with self._jlock:                        # worked out once, by the first step that needs it
                        if key not in self._joins:
                            self._joins = {k: v for k, v in self._joins.items() if k[:2] == (run, var)}
                            self._joins[key] = falls(who[b], a, b)
                        out = out + self._joins[key]
                return out.astype(np.float32)
            except C._Ended as e:                            # a layer that was not made to its end: that run counts as far as it goes
                self._ends[e.args[0], e.args[1], var] = e.args[2]

    def field(self, run, h, var, prev_h, prev_raw=None):
        if var in M.RAIN:
            return laid_in(self.fall(run, h, var), self._short(run, h, var))
        if var in M.TOTALS:
            return laid_in(self._sum(run, h, var), self._short(run, h, var))
        if var == 'wdir10':
            got = self._wind(run, h)
            mids = [m for m, _ in got]
            s, d = self._short(run, h, 'wind10'), np.radians(self._short(run, h, 'wdir10'))
            u = laid_in(mean([w[0] for _, w in got], mids), -s * np.sin(d))
            v = laid_in(mean([w[1] for _, w in got], mids), -s * np.cos(d))
            return np.mod(np.degrees(np.arctan2(-u, -v)), 360.0).astype(np.float32)
        got = self._fields(run, h, var)
        if not got:
            raise KeyError(f'{self.label}: no {var} at T+{h}')
        mids, fields = zip(*got)
        if var == 'frz':                                         # ICON's 0 C level is above sea level: above the ground, as MWUK SHORT's
            if self._hills is None:                              # (the same in every frame)
                mrun = dict(self.members(run, 'frz', h))['icon_europe']
                self._hills = np.nan_to_num(self._member('icon_europe', mrun, 'orog', (run + timedelta(hours=h) - mrun).total_seconds() / 3600))
            fields = [np.maximum(fields[0] - self._hills, 0)]
        out = laid_in(mean(fields, mids), self._short(run, h, var))
        return np.rint(out).astype(np.float32) if var == 'snow_cond' else out


def short_entry(models, save=True):
    """MWUK SHORT Europe's catalogue entry: MWUK SHORT's three-hourly runs, who takes part in each fixed the first time it
    is listed: the ICON-EU run it is paired with, and the newest whole run of each of the others no later than it."""
    by = {m['id']: m for m in models}
    try:
        state = json.loads(STATE.read_text())
    except Exception:
        state = {}
    now = datetime.now(timezone.utc)
    whole = {_utc(r['run']) for r in by.get('icon_europe', {}).get('runs', []) if r.get('complete')}
    runs = []
    for r in by.get('mix', {}).get('runs', []):
        if r.get('kept') or not r.get('steps') or max(r['steps']) < 36:         # (the UKV's hourly runs reach T+12)
            continue
        T = _utc(r['run'])
        key = T.isoformat()
        if key not in state:
            icon = _utc(r['pair']['icon'])
            got = {'icon_europe': icon.isoformat()} if icon in whole else {}
            for mid in ('mo_global', 'arpege'):
                best = max((_utc(x['run']) for x in by.get(mid, {}).get('runs', [])
                            if x.get('complete') and x.get('steps') and timedelta(0) <= T - _utc(x['run']) <= timedelta(hours=12)
                            and _utc(x['run']) + timedelta(hours=max(x['steps'])) >= T + timedelta(hours=48)), default=None)
                if best:
                    got[mid] = best.isoformat()
            if 'icon_europe' not in got or len(got) < 3 and now - T < timedelta(hours=5) or len(got) < 2:
                continue                                         # one of them is still to come: a little later
            state[key] = {'members': got, 'listed': now.isoformat()}
        s = state[key]
        if 'tails' not in s:                                     # who goes on where one of them ends (a run of before 29 Dec 2026 had none)
            steps = {mid: next((x['steps'] for x in by.get(mid, {}).get('runs', []) if _utc(x['run']) == _utc(t)), None) for mid, t in s['members'].items()}
            ends = C._tails(models, T, {mid: (_utc(t), steps[mid]) for mid, t in s['members'].items() if steps[mid]})
            s['tails'] = {mid: t.isoformat() for mid, (t, _) in ends.items()}
        runs.append({'run': r['run'], 'steps': r['steps'], 'complete': bool(r.get('complete')), 'members': s['members'],
                     'tails': s['tails'], 'tfrom': -1})
    if save:
        write_json(STATE, {k: v for k, v in state.items() if now - _utc(k) <= timedelta(hours=48)})
    if not runs:
        return None
    return {'id': 'mix_eu', 'label': ShortEurope.label, 'res_km': 10.0, 'grid': grid_of('mix_eu'), 'source': SOURCE_SHORT_EU,
            'variables': list(ShortEurope.variables), 'runs': runs}
