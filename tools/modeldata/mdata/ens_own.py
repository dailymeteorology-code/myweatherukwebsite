"""MWUK's and MWUK SHORT's own ensembles: ten forecasts each (2 Jan 2027, the user: "I also want you to add ensembles to MWUK and
MWUK SHORT. Make them have 10 each").

What a member is. Not MWUK with noise on it: each of the ten follows one real forecast, the same one for every layer, from the
first hour to the last (`CHAINS`), so its wind, its pressure and its rain belong to one and the same weather:

  MWUK        the nine models it is made of, each on its own, and ECMWF's AIFS of the run before. Where a model ends (ICON-EU after
              five days, ARPEGE after four) its member goes over, across its last 18 hours, to an older run of a model that goes on.
  MWUK SHORT  the UKV's newest run and two before it, ICON-EU's newest and three before it, the Met Office Global's two and ARPEGE.

Far apart as they have been wrong. MWUK is P, a member's model x, the ten models' mean m:

      member = P + g (x - m)            g2 = 10/11 (c + d s2) / s2,     s2 = how far apart the ten are there and then

so the middle of the ten is MWUK itself, they are far apart where and when the models are, and as far as MWUK has been wrong in such
a case. c and d (`APART`) by how far ahead, from D:/MWUK-short: 86 starts of 5 January to 22 December 2026 at 165 stations to T+69 and
59 starts at T+96 to T+216. Error against spread is a straight line there (temperature, T+15 to 24: the tenth of cases in which the
models are closest, 0.3 C apart, has MWUK 0.7 C out; that in which they are furthest, 1.6 C apart, 1.7 C). On weeks left out of the
fit, the observation lay among the ten in 82 to 83 cases of 100 for temperature, dew point, wind and pressure at every lead (ten
forecasts that are right about themselves: 9 of 11, 81.8), 73 to 75 for gusts, and the mean error of the ten as a forecast of chances
(CRPS) was 24 % under that of MWUK alone and 6 to 13 % under that of the models as they come. Past T+216 nothing was measured: c goes on
growing as it did.

Rain is the model's own, read as the weather radar would have it (rain.like_radar), and each day's of all ten is brought by one number a
place to where the middle of them is MWUK's (`_evens`): never under nothing, and a member that is dry stays dry. In the hours that MWUK has
from the radar the ten have it too: the same up to its newest image, after that from ever further about the place (`_near`), the model's
own by the end of them. Snow is the snow lying, each model's own depth, evened the same way; new snow is how far that rises.
A model without a layer (AIGFS has no gusts, no dew point, no cloud, no snow): gusts by MWUK's own number of gust to wind there, the dew
point as far under the temperature as MWUK's, the others from a run of GFS.

Made only from frames that are there already: nothing is fetched. On the ensembles' squares of 30 km (mdata/ens.py), the middle
10 km cell of each; the page moves a place's ten to MWUK's own 2 km value there (server/ensemblePlace.js).
"""
from __future__ import annotations

import gzip
import json
import struct
import threading
from collections import OrderedDict
from datetime import datetime, timedelta, timezone

import numpy as np

from .common import DATA, GRIDS, frames_root, grid_of

ID, OF = {'mwuk': 'mwuk_ens', 'short': 'short_ens'}, {'mwuk_ens': 'consensus_eu', 'short_ens': 'mix_eu'}
LABEL = {'mwuk_ens': 'MWUK ensemble', 'short_ens': 'MWUK SHORT ensemble'}
MADE = 1                                                     # raised when the way the members are made changes
MEMBERS, EVERY = 10, 3                                       # a map every three hours to FAR, every six after that
FAR = 120
KEEP_H = 9                                                   # hours of runs listed, and kept on the disk (mdata/catalog.py prune)
FADE = 18.0                                                  # hours before its end across which a member leaves a model
ITS = {'t2': 't2', 'td2': 'td2', 'wind': 'wind10', 'gust': 'gust10', 'mslp': 'mslp', 'tcc': 'tcc', 't850': 't850',
       'precip_rate': 'precip_rate', 'snow_depth': 'snow_depth'}      # a field here -> the models' layer
SHORT_FIELDS = ['t2', 'feels', 'td2', 'wind', 'gust', 'precip_rate', 'precip_6h', 'precip_24h', 'precip_total', 'snow_24h', 'snow_depth', 'mslp', 'tcc']
FIELDS_OF = {'mwuk_ens': [*SHORT_FIELDS, 't850'], 'short_ens': SHORT_FIELDS}
RANGE = {'wind': (0, 250), 'gust': (0, 300), 'tcc': (0, 100)}
NEEDS = {'feels': ['t2', 'td2', 'wind10'], 'gust': ['gust10', 'wind10'], 'precip_rate': ['precip_rate'], 'precip_6h': ['precip_rate', 'precip_total'],
         'precip_24h': ['precip_rate', 'precip_total'], 'precip_total': ['precip_rate', 'precip_total'], 'snow_24h': ['snow_depth'], 'snow_depth': ['snow_depth'],
         'td2': ['td2', 't2']}

# e2 = c + d s2: (hours ahead, c at each, d to three days, d from four)
_H, _HS = (4.5, 10.5, 19.5, 33, 48, 63, 96, 120, 144, 168, 216, 348), (4.5, 10.5, 19.5, 33, 48, 63, 84, 111)
APART = {
    'mwuk_ens': {
        't2': (_H, (0.40, 0.44, 0.50, 0.58, 0.71, 0.84, 2.0, 2.5, 3.5, 4.2, 5.2, 7.5), 0.88, 0.63),
        'td2': (_H, (0.40, 0.43, 0.49, 0.56, 0.79, 0.90, 2.4, 3.3, 4.1, 5.5, 7.3, 9.5), 0.69, 0.41),
        'wind': (_H, (8.2, 8.2, 8.5, 9.3, 10.1, 10.3, 15.9, 18.2, 20, 23, 25, 28), 0.70, 0.61),
        'gust': (_H, (20, 20, 20, 22, 24, 30, 50, 60, 66, 72, 90, 100), 0.55, 0.40),
        'mslp': (_H, (0.09, 0.09, 0.10, 0.28, 0.71, 1.03, 6.3, 15, 18, 25, 60, 75), 0.51, 0.54)},
    'short_ens': {
        't2': (_HS, (0.64, 0.72, 0.77, 0.80, 0.99, 1.20, 1.5, 2.2), 0.76, 0.76),
        'td2': (_HS, (0.52, 0.60, 0.82, 0.90, 1.14, 1.30, 1.5, 1.6), 0.82, 0.82),
        'wind': (_HS, (9.4, 9.6, 10.0, 11.0, 12.0, 12.8, 16.5, 18.7), 0.66, 0.66),
        'gust': (_HS, (20, 21, 21, 26, 28, 34, 40, 46), 0.60, 0.60),
        'mslp': (_HS, (0.14, 0.16, 0.28, 0.52, 1.0, 1.7, 2.9, 5.1), 0.55, 0.55)}}
# Winds are less certain the stronger they are: c x (P + a) / (b + a), b the mean of the cases c was counted from (mph). In those, c was 4.8 where MWUK
# had 4 mph and 14 to 18 where it had 22; of gusts 10 to 15 at 15 mph and 23 to 42 at 47.
STRONG = {'wind': (4.5, 11.1), 'gust': (20.0, 30.0)}
MOST = 5.0                                                   # a model's own difference is never drawn further apart than so many times

# The forecast each member follows, and what carries on for it: (model, which of its runs, hours). 'main' and 'tail' are MWUK's own
# runs of it; 'before' the newest at least so many hours older than that; 'long' the newest of those that goes far ahead.
# The last of a chain reaches the whole map and the end: it also stands in around the edge of a model's own area.
CHAINS = {
    'mwuk_ens': [
        ('UKV', [('ukv', 'main', 0), ('ukv', 'tail', 0), ('aifs', 'before', 12)]),
        ('ICON-EU', [('icon_europe', 'main', 0), ('gfs', 'before', 12)]),
        ('Met Office Global', [('mo_global', 'main', 0), ('mo_global', 'tail', 0), ('ifs', 'long', 12)]),
        ('ECMWF IFS', [('ifs', 'main', 0), ('ifs', 'tail', 0)]),
        ('ECMWF AIFS', [('aifs', 'main', 0)]),
        ('NOAA GFS', [('gfs', 'main', 0)]),
        ('NOAA AIGFS', [('aigfs', 'main', 0)]),
        ('GDPS', [('gdps', 'main', 0), ('aigfs', 'before', 12)]),
        ('ARPEGE', [('arpege', 'main', 0), ('gfs', 'before', 18)]),
        ('ECMWF AIFS, the run before', [('aifs', 'before', 6)])],
    'short_ens': [
        ('UKV', [('ukv', 'main', 0), ('ukv', 'long', 0), ('mo_global', 'long', 0)]),
        ('UKV, 3 hours older', [('ukv', 'before', 3), ('ukv', 'long', 12), ('mo_global', 'long', 12)]),
        ('UKV, 6 hours older', [('ukv', 'before', 6), ('arpege', 'main', 0), ('mo_global', 'long', 24)]),
        ('ICON-EU', [('icon_europe', 'main', 0), ('mo_global', 'long', 0)]),
        ('ICON-EU, 3 hours older', [('icon_europe', 'before', 3), ('arpege', 'before', 6), ('mo_global', 'long', 24)]),
        ('ICON-EU, 6 hours older', [('icon_europe', 'long', 6), ('mo_global', 'long', 12)]),
        ('ICON-EU, 12 hours older', [('icon_europe', 'long', 12), ('mo_global', 'long', 0)]),
        ('Met Office Global', [('mo_global', 'main', 0), ('mo_global', 'long', 0)]),
        ('Met Office Global, 12 hours older', [('mo_global', 'long', 12)]),
        ('ARPEGE', [('arpege', 'main', 0), ('mo_global', 'long', 24)])]}
SPARE = {'mwuk_ens': ('gfs', 'before', 6), 'short_ens': ('mo_global', 'long', 0)}            # where a member's own has no such layer
LONG = {'ukv': 100, 'icon_europe': 100, 'mo_global': 100, 'ifs': 240}


def needs(f):
    """The layers of MWUK that a field is made round: made first (server/modelData.js asks for them before it starts a job here)."""
    return NEEDS.get(f) or [ITS[f]]


_utc = lambda s: datetime.fromisoformat(s).astimezone(timezone.utc) if isinstance(s, str) else s      # noqa: E731
tag = lambda t: f'{t:%Y%m%dT%H%MZ}'      # noqa: E731


# ── listing ──────────────────────────────────────────────────────────
def steps_of(steps):
    """The hours the ten have maps of: every EVERY hours to FAR, every six after that, as MWUK's run has them."""
    return [h for h in steps if (h % EVERY == 0 if h <= FAR else h % 6 == 0)]


def _pick(runs, mid, which, back, entry, R, taken=()):
    """A model's run for a place in a chain: its time, or None. Not one of `taken` while there is another."""
    main = (entry.get('members') or {}).get(mid)
    have = [(_utc(r['run']), max(r['steps'])) for r in runs.get(mid, ()) if r.get('steps')]
    have = sorted((x for x in have if x[0] <= R), reverse=True)
    if which == 'main':
        return _utc(main) if main else have[0][0] if have else None
    if which == 'tail':
        t = (entry.get('tails') or {}).get(mid)
        return _utc(t) if t else None
    first = _utc(main) if main else have[0][0] if have else None
    if first is None:
        return None
    if which == 'long':
        have = [x for x in have if x[1] >= LONG.get(mid, 0)]
        if have:
            first = min(first, have[0][0])                    # counted from the newest that goes far
    free = [t for t, _ in have if t not in taken] or [t for t, _ in have]
    older = [t for t in free if t <= first - timedelta(hours=back)]
    return older[0] if older else free[-1] if free else None


def sources(eid, entry, runs):
    """What each of a run's ten follows: [[[model, its run], ...], ...], and the spare."""
    R, first = _utc(entry['run']), {}

    def chain(items):
        out = []
        for mid, which, back in items:
            t = _pick(runs, mid, which, back, entry, R, () if out else first.get(mid, ()))
            if t is not None and [mid, t.isoformat()] not in out:
                out.append([mid, t.isoformat()])
        if out:                                              # (no two members begin with the same run)
            first.setdefault(out[0][0], set()).add(_utc(out[0][1]))
        return out
    return [chain(items) for _, items in CHAINS[eid]], chain([SPARE[eid]])


def entries(models, before=()):
    """The two ensembles as the catalogue lists them, from MWUK's and MWUK SHORT's own runs over Europe. `before`: the ensembles in the last
    catalogue: a run once listed keeps what its members follow."""
    runs = {m['id']: m.get('runs') or [] for m in models}
    was = {(e['id'], r['run']): r for e in before or () if e.get('id') in OF for r in e.get('runs') or ()}
    out = []
    for eid, mid in OF.items():
        mine = [r for r in runs.get(mid, ()) if r.get('steps')]
        if not mine:
            continue
        newest, listed = _utc(mine[0]['run']), []
        for r in mine:
            if newest - _utc(r['run']) > timedelta(hours=KEEP_H):
                continue
            old = was.get((eid, r['run']))
            src, spare = (old['sources'], old['spare']) if old and old.get('sources') else sources(eid, r, runs)
            if sum(bool(c) for c in src) < MEMBERS:
                continue
            listed.append({'run': r['run'], 'steps': steps_of(r['steps']), 'sources': src, 'spare': spare})
        if listed:
            out.append({'id': eid, 'label': LABEL[eid], 'members': MEMBERS, 'of': mid, 'fields': FIELDS_OF[eid], 'leans': [n for n, _ in CHAINS[eid]],
                        'made': OwnEns(eid).made, 'needs': {f: needs(f) for f in FIELDS_OF[eid]}, 'grid': 'eu', 'runs': listed})
    return out


# ── reading the frames there are ─────────────────────────────────────
K = 3                                                        # the ensembles' squares: 3 x 3 cells of the wide grid (mdata/ens.py C)
_E = GRIDS['eu']
CNX, CNY = -(-_E['nx'] // K), -(-_E['ny'] // K)
_JJ, _II = np.minimum(1 + K * np.arange(CNY), _E['ny'] - 1), np.minimum(1 + K * np.arange(CNX), _E['nx'] - 1)
_ONCE, _OLOCK = {}, threading.RLock()


def _once(key, make):
    with _OLOCK:
        if key not in _ONCE:
            _ONCE[key] = make()
        return _ONCE[key]


def _uk_at():
    """The UK's 2 km cell at the middle of each square (flat index, -1 outside its map)."""
    from pyproj import Transformer
    u, e = GRIDS['uk'], GRIDS['eu']
    p = lambda g: f"+proj=laea +lat_0={g['lat0']} +lon_0={g['lon0']} +x_0=0 +y_0=0 +ellps=WGS84 +units=m +no_defs"      # noqa: E731
    xx, yy = np.meshgrid(e['x0'] + e['dx'] * _II, e['y_top'] - e['dx'] * _JJ)
    X, Y = Transformer.from_crs(p(e), p(u), always_xy=True).transform(xx, yy)
    i, j = np.rint((X - u['x0']) / u['dx']), np.rint((u['y_top'] - Y) / u['dx'])
    ok = (i >= 0) & (i < u['nx']) & (j >= 0) & (j < u['ny'])
    return np.where(ok, np.where(ok, j, 0) * u['nx'] + np.where(ok, i, 0), -1).astype(np.int64)


def _edge(mid):
    """How much a model counts at each square (0-1: nothing outside its own area), or None: in full everywhere."""
    from . import europe
    w = europe.place(mid)
    return None if w is None else w[np.ix_(_JJ, _II)]


class Frames:
    """Other models' frames at the middles of the squares: the bytes kept (the last MOST_KEPT), the values looked up."""
    MOST_KEPT = 420

    def __init__(self):
        self.kept, self.have, self.lock = OrderedDict(), {}, threading.Lock()

    def steps(self, mid, run, var):
        """The steps of a layer that are made."""
        k = (mid, run, var)
        if k not in self.have:
            d = frames_root(grid_of(mid)) / mid / tag(run) / var
            self.have[k] = sorted(int(p.stem) for p in d.glob('*.bin') if p.stem.isdigit()) if d.is_dir() else []
        return self.have[k]

    def _bytes(self, mid, run, var, step, move=(0, 0)):
        k = (mid, run, var, step, move)
        with self.lock:
            if k in self.kept:
                self.kept.move_to_end(k)
                return self.kept[k]
        raw = gzip.decompress((frames_root(grid_of(mid)) / mid / tag(run) / var / f'{step}.bin').read_bytes())
        n = struct.unpack('<I', raw[:4])[0]
        h = json.loads(raw[4:4 + n])
        q = np.frombuffer(raw, np.uint8, h['nx'] * h['ny'], 4 + n)
        if grid_of(mid) == 'uk':
            at = _once('uk_at', _uk_at)
            a = np.where(at >= 0, q[np.maximum(at, 0)], 255).astype(np.uint8)
        else:
            q = q.reshape(h['ny'], h['nx'])
            a = q[np.ix_(np.clip(_JJ + move[0], 0, h['ny'] - 1), np.clip(_II + move[1], 0, h['nx'] - 1))]
        v = np.arange(256) / 254.0
        if h.get('scale') == 'sqrt':
            lo, hi = np.sqrt(max(h['lo'], 0)), np.sqrt(h['hi'])
            v = (lo + v * (hi - lo)) ** 2
        else:
            v = h['lo'] + v * (h['hi'] - h['lo'])
        v = v.astype(np.float32)
        v[255] = np.nan
        with self.lock:
            self.kept[k] = (a, v)
            while len(self.kept) > self.MOST_KEPT:
                self.kept.popitem(last=False)
        return a, v

    def at(self, mid, run, var, step, move=(0, 0)):
        a, v = self._bytes(mid, run, var, step, move)
        return v[a]

    def when(self, mid, run, var, lead):
        """A layer at a lead (hours), between its two nearest steps; KeyError where it does not reach."""
        st = self.steps(mid, run, var)
        lo = max((s for s in st if s <= lead + 1e-6), default=None)
        hi = min((s for s in st if s >= lead - 1e-6), default=None)
        if lo is None or hi is None or hi - lo > 12:          # (a hole of more than half a day is no reach)
            raise KeyError(f'{mid} {var} T+{lead}')
        a = self.at(mid, run, var, lo)
        return a if hi == lo else a + np.float32((lead - lo) / (hi - lo)) * (self.at(mid, run, var, hi) - a)

    def rate(self, mid, run, lead, means):
        """The rain's rate about a moment (mdata/consensus.py `_rate`): a mean since the step before is read at the step after it, one of the
        moment at the nearer step."""
        st = self.steps(mid, run, 'precip_rate')
        if not st or lead > st[-1] + 1e-6:
            raise KeyError(f'{mid} rain T+{lead}')
        s = next(s for s in st if s >= lead - 1e-6) if means else min(st, key=lambda s: abs(s - lead))
        return self.at(mid, run, 'precip_rate', s)

    def fell(self, mid, run, a, b, means):
        """What a model lets fall between two leads, mm, by its rate (mdata/consensus.py `_fallen`)."""
        st = self.steps(mid, run, 'precip_rate')
        if not st or b > st[-1] + 1e-6:
            raise KeyError(f'{mid} rain to T+{b}')
        st = st if st[0] <= a + 1e-6 else [a, *st]            # (a first map after the beginning: what fell till then is its)
        take = {}
        for was, now in zip(st, st[1:]):
            lo, hi = max(a, was), min(b, now)
            if hi - lo > 1e-6:
                late = 1.0 if means else ((lo + hi) / 2 - was) / (now - was)
                for s, part in ((was, 1 - late), (now, late)):
                    if part > 1e-6:
                        take[s] = take.get(s, 0.0) + part * (hi - lo)
        own = set(self.steps(mid, run, 'precip_rate'))
        return sum(np.float32(x) * self.at(mid, run, 'precip_rate', s if s in own else st[1]) for s, x in take.items())


def _middle(A):
    """The middle of ten: the mean of their central half (as MWUK's totals: consensus._middle_half). A gap counts as the lowest."""
    S = np.sort(np.nan_to_num(A), 0)
    n = len(S)
    lo, hi = n / 4, 3 * n / 4
    w = np.clip(np.minimum(np.arange(1, n + 1), hi) - np.maximum(np.arange(n), lo), 0, 1)
    return np.tensordot((w / w.sum()).astype(np.float32), S, 1)


def _near(m, hours):
    """Where member m looks for the radar's rain so many hours after its newest image: (rows, columns) of 10 km away, a tenth of the way round
    the place from the next, 10 km and 9 more an hour (half of what a shower's place is out by, D:/MWUK-short carry)."""
    if hours <= 0:
        return 0, 0
    r, at = 1.0 + 0.9 * hours, 2 * np.pi * (m * 0.3)
    return int(round(r * np.sin(at))), int(round(r * np.cos(at)))


# ── the ten ──────────────────────────────────────────────────────────
class OwnEns:
    members = MEMBERS
    pack = 2                                                 # gzip's level: a frame of ten is as small by it as by 5, in half the time

    def __init__(self, eid):
        self.id, self.label, self.fields, self.of = eid, LABEL[eid], FIELDS_OF[eid], OF[eid]
        self.f, self.run, self.lock = Frames(), None, threading.RLock()
        self.days, self.evens = {}, {}

    @property
    def made(self):
        return {f: MADE for f in self.fields}

    def runs(self, n=None):
        return []                                            # listed by `entries`, from MWUK's own

    def entry(self, run):
        cat = json.loads((DATA / 'catalog.json').read_text())
        for e in cat.get('ensembles', []):
            if e['id'] == self.id:
                for r in e['runs']:
                    if _utc(r['run']) == run:
                        return dict(r, radar=self.radar(run))
        raise KeyError(f'{self.label} has no run {run}')

    def radar(self, run):
        """The radar's image that MWUK's own run begins from, if it does ({at, to}: mdata/ahead.py)."""
        try:
            return json.loads((DATA / 'radar_start.json').read_text())[self.of].get(tag(run))
        except (OSError, ValueError, KeyError):
            return None

    def schedule(self, run):
        return self.begin(run)['steps']

    def begin(self, run, entry=None):
        """Everything kept from another run or an earlier job goes: frames may have been made since."""
        with self.lock:
            self.run, self.e, self.f = run, entry or self.entry(run), Frames()
            self.days, self.evens = {}, {}
            self.chains = [[(mid, _utc(t)) for mid, t in c] for c in self.e['sources']]
            self.spare = [(mid, _utc(t)) for mid, t in self.e['spare']]
            radar = self.e.get('radar') or {}
            self.seen = (_utc(radar['at']) - run).total_seconds() / 3600 if radar.get('at') else None      # the lead of the radar's newest image
            self.till = float(radar.get('to') or 0)
            return self.e

    def end(self):
        """A job is over: what it kept is given back (a worker lives on)."""
        with self.lock:
            self.run, self.f, self.days, self.evens = None, Frames(), {}, {}

    def P(self, h, var, move=(0, 0)):
        """MWUK's own at T+h, or None."""
        try:
            return self.f.at(self.of, self.run, var, h, move) if h in self.f.steps(self.of, self.run, var) else None
        except FileNotFoundError:
            return None

    def follow(self, chain, h, var, get):
        """One member's model at T+h: along its chain, each to its end and to the edge of its area, softly. None without any."""
        acc, left = np.zeros((CNY, CNX), np.float32), np.ones((CNY, CNX), np.float32)
        for k, (mid, run) in enumerate(chain):
            lead = (self.run - run).total_seconds() / 3600
            st = self.f.steps(mid, run, var)
            if not st:
                continue
            last = k == len(chain) - 1
            w = np.float32(1 if last else np.clip((st[-1] - lead - h) / FADE, 0, 1))
            if w <= 0:
                continue
            p = None if last else _once(('edge', mid), lambda mid=mid: _edge(mid))
            take = left * w if p is None else left * w * p
            if take.max() < 1e-3:
                continue
            try:
                x = get(mid, run, lead)
            except (KeyError, FileNotFoundError):
                continue
            ok = np.isfinite(x)
            take = np.where(ok, take, 0)
            acc += take * np.where(ok, x, 0)
            left -= take
            if left.max() < 1e-3:
                break
        got = 1 - left
        return np.where(got > 0.3, acc / np.maximum(got, 1e-6), np.nan).astype(np.float32) if got.max() > 0.3 else None

    def raw(self, h, var, get=None, spare=True):
        """The ten models at T+h: (10, rows, columns), NaN where a member has none."""
        get = get or (lambda mid, run, lead: self.f.when(mid, run, var, lead + h))
        out = np.full((MEMBERS, CNY, CNX), np.nan, np.float32)
        for m, chain in enumerate(self.chains):
            x = self.follow(chain, h, var, get)
            if x is None and spare:
                x = self.follow(self.spare, h, var, get)
            if x is not None:
                out[m] = x
        return out

    def apart(self, f, h, s2, base):
        """How many times further apart the models are to be drawn, where they are so far apart (s2)."""
        hours, c, near, far = APART[self.id][f]
        d, c = np.interp(h, (72, 96), (near, far)), np.interp(h, hours, c)
        if f in STRONG:
            a, b = STRONG[f]
            c = c * (np.nan_to_num(base, nan=b) + a) / (b + a)
        return np.minimum(np.sqrt(MEMBERS / (MEMBERS + 1) * (c + d * s2) / np.maximum(s2, 1e-3)), MOST).astype(np.float32)

    def round_(self, f, h, x, P):
        """MWUK and the ten's own differences about it (the module's `member`)."""
        n = np.isfinite(x).sum(0)
        with np.errstate(all='ignore'):
            m = np.nansum(x, 0) / np.maximum(n, 1)
            base = m if P is None else np.where(np.isfinite(P), P, m)
            D = np.nan_to_num(x - m)                         # (one without a value: MWUK itself)
            if f in APART[self.id]:
                from scipy.ndimage import uniform_filter
                s2 = uniform_filter((D ** 2).sum(0) / np.maximum(n - 1, 1), 3, mode='nearest')
                D = D * self.apart(f, h, s2, base)
        out = base + D
        if f in RANGE:
            out = np.clip(out, *RANGE[f])
        return np.where(n >= 3, out, np.nan).astype(np.float32)

    # ── rain ──
    def _means(self, mid):
        from .consensus import MEANS
        return mid in MEANS

    def _from_radar(self, t):
        """How much of the rain at T+t is the radar's: all of it to an hour after its newest image, none at the end of the hours MWUK has it in."""
        if self.seen is None or self.till <= self.seen:
            return 0.0
        return float(np.clip((self.till - t) / max(self.till - self.seen - 1, 1e-6), 0, 1))

    def _raw_fell(self, a, b):
        mid_ = (a + b) / 2
        return np.nan_to_num(self.raw(mid_, 'precip_rate', lambda mid, run, lead: self.f.fell(mid, run, lead + a, lead + b, self._means(mid))))

    def _even(self, d):
        """What a day's rain of the ten is multiplied by (day d of the run: T+24 d to 24 d + 24), past the radar's hours."""
        with self.lock:
            if d not in self.evens:
                st = self.e['steps']
                a, b = min(24 * d, st[-1]), min(24 * d + 24, st[-1])
                a = min((h for h in st if h >= max(a, self.till if self.seen is not None else 0)), default=b)
                p0, p1 = (np.zeros((CNY, CNX), np.float32) if h == 0 else self.P(h, 'precip_total') for h in (a, b))
                if b - a < 3 or p0 is None or p1 is None:
                    self.evens[d] = np.ones((CNY, CNX), np.float16)
                else:
                    self.evens[d] = np.clip((np.nan_to_num(p1 - p0).clip(0) + 0.5) / (_middle(self._raw_fell(a, b)) + 0.5), 1 / 3, 3).astype(np.float16)
            return self.evens[d]

    def fallen(self, a, b):
        """What the ten let fall from T+a to T+b (b - a not past a day's end of the run)."""
        mid_, out = (a + b) / 2, None
        w = self._from_radar(mid_)
        if w < 1:
            out = self._raw_fell(a, b) * self._even(int(a // 24))
        if w > 0:
            R = np.empty((MEMBERS, CNY, CNX), np.float32)
            for m in range(MEMBERS):
                mv = _near(m, mid_ - self.seen)
                p0 = np.float32(0) if a == 0 else self.P(a, 'precip_total', mv)
                p1 = self.P(b, 'precip_total', mv)
                if p0 is None or p1 is None:
                    return out if out is not None else self._raw_fell(a, b)
                R[m] = np.nan_to_num(p1 - p0).clip(0)
            out = R if out is None else w * R + (1 - w) * out
        return out

    def between(self, a, b):
        """The same over any time: by the steps in the radar's hours, by days past them. Whole days are kept."""
        if b <= a:
            return np.zeros((MEMBERS, CNY, CNX), np.float32)
        cuts = {a, b} | {24 * d for d in range(int(a // 24) + 1, int(b // 24) + 1) if a < 24 * d < b}
        if self.seen is not None:
            cuts |= {h for h in self.e['steps'] if a < h < b and h <= self.till + 3}
        cuts, out = sorted(cuts), np.zeros((MEMBERS, CNY, CNX), np.float32)
        for p, q in zip(cuts, cuts[1:]):
            out += self.fallen(p, q)
        return out

    def total(self, h):
        """The rain since the run began."""
        out = np.zeros((MEMBERS, CNY, CNX), np.float32)
        for d in range(int(h // 24)):
            with self.lock:
                if d not in self.days:
                    self.days[d] = self.between(24 * d, 24 * d + 24).astype(np.float16)
                out += self.days[d]
        return out + self.between(24 * (h // 24), h)

    def rain(self, h):
        """The rain's rate at T+h, mm/h."""
        from . import europe, rain
        w, out = self._from_radar(h), None
        if w < 1:
            out = np.nan_to_num(self.raw(h, 'precip_rate', lambda mid, run, lead: rain.like_radar(self.f.rate(mid, run, lead + h, self._means(mid)), europe.AS_OFTEN[mid])))
        if w > 0:
            R = [self.P(h, 'precip_rate', _near(m, h - self.seen)) for m in range(MEMBERS)]
            if all(r is not None for r in R):
                R = np.nan_to_num(np.stack(R))
                out = R if out is None else w * R + (1 - w) * out
        return out if out is not None else np.nan_to_num(self.P(h, 'precip_rate'))[None].repeat(MEMBERS, 0)

    # ── snow ──
    def depth(self, h):
        """The snow lying at T+h, cm: each model's own, all ten by one number a place to where their middle is MWUK's."""
        x, P = self.raw(h, 'snow_depth'), self.P(h, 'snow_depth')
        none = ~np.isfinite(x).any(0)
        x = np.nan_to_num(x)
        if P is not None:
            x = x * np.clip((np.nan_to_num(P) + 1) / (_middle(x) + 1), 1 / 3, 3)
        return np.where(none, np.nan, x).astype(np.float32)

    def new_snow(self, h):
        """New snow that lies, in the 24 hours to T+h (from the run's beginning before that): how far each model's depth has risen above its least
        since then, at its most (as mdata/lying.py `Settled`), all ten evened to MWUK's."""
        def rise(mid, run, lead):
            """In one model's run, by its own maps: a member that goes over to another model takes nothing of how much more lies in that one."""
            a, b = lead + max(h - 24, 0), lead + h
            st = self.f.steps(mid, run, 'snow_depth')
            if not st or b > st[-1] + 1e-6:
                raise KeyError(f'{mid} snow to T+{b}')
            least = most = None
            for s in [a, *(s for s in st if a + 1e-6 < s < b - 1e-6 and (s % 3 == 0 or s > 120)), b]:
                d = self.f.when(mid, run, 'snow_depth', s)
                least = d if least is None else np.fmin(least, d)
                most = d - least if most is None else np.fmax(most, d - least)
            return most
        x = np.nan_to_num(self.raw(h, 'snow_depth', rise))
        try:
            own = np.nan_to_num(rise(self.of, self.run, 0))
        except (KeyError, FileNotFoundError):
            return x
        return x * np.clip((own + 0.5) / (_middle(x) + 0.5), 1 / 3, 3)

    def field(self, run, h, f, raw_at=None):
        """(10, rows, columns) of a field at T+h; KeyError where it has none."""
        if self.run != run:
            self.begin(run)
        if h == 0 and f in ('precip_6h', 'precip_24h', 'snow_24h', 'precip_total'):
            raise KeyError('nothing has fallen at T+0')
        if f == 'precip_rate':
            return self.rain(h)
        if f == 'precip_total':
            return self.total(h)
        if f in ('precip_6h', 'precip_24h'):
            n = 6 if f == 'precip_6h' else 24
            if h < n:
                raise KeyError(f'{n} hours are not over at T+{h}')
            return self.total(h) if n == h else self.between(h - n, h)
        if f == 'snow_depth':
            return self.depth(h)
        if f == 'snow_24h':
            return self.new_snow(h)
        if f == 'feels':
            from .models import _feels
            return _feels(*(self.field(run, h, x) for x in ('t2', 'td2', 'wind'))).astype(np.float32)
        x, P = self.raw(h, ITS[f], spare=f not in ('gust', 'td2')), self.P(h, ITS[f])
        gone = np.flatnonzero(~np.isfinite(x).any((1, 2)))
        if f == 'gust' and gone.size:                        # by the wind it has and how much stronger the gusts are there
            w, Pw = self.raw(h, 'wind10'), self.P(h, 'wind10')
            with np.errstate(all='ignore'):
                there = np.setdiff1d(np.arange(MEMBERS), gone)
                up = P / np.maximum(Pw, 1) if P is not None and Pw is not None else np.nanmean(x[there], 0) / np.maximum(np.nanmean(w[there], 0), 1)
            x[gone] = w[gone] * np.clip(np.nan_to_num(up, nan=1.5), 1.1, 3.0)
        if f == 'td2' and gone.size:                         # as far under its temperature as MWUK's is
            t, Pt = self.raw(h, 't2'), self.P(h, 't2')
            x[gone] = t[gone] - (np.maximum(Pt - P, 0) if P is not None and Pt is not None else 2.0)
        if not np.isfinite(x).any():
            raise KeyError(f'no {f} at T+{h}')
        return self.round_(f, h, x, P)


def all_():
    return {e: OwnEns(e) for e in OF}
