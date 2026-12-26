"""The weather radar carried on into the first hours of MWUK's rain (26 Dec 2026).

By the time a run of MWUK can be looked at, its newest members are four hours old, and they never had a band or a shower
quite where it was. The radar knows. So as a run is listed (consensus.catalog_entry) the radar's newest image is set aside
for it, with those of the hours since its own time and how the rain moves (`keep`), and the rain of the hours about them is
made of the radar and the members together (`joined`):

  * where the radar's rain is at the hour: its newest image moved along its motion (mdata/motion.py). What it says of a
    single place is worth less by the hour, so it is smoothed by KM_H for every hour it is carried (by SHOWER_H only where
    there are showers and no band: smoothed like a band they would be gone);
  * how much it says beside all the members together: SAY, less by the hour (FADE), nothing past REACH_H;
  * then as for the members among themselves (mdata/rain.py): both together say where, and that ground is given the rates
    the two have between them, so the rain covers as much as in both on average and no heavy rain is watered down. They are
    counted within NEAR_KM at first, and over twice as far every hour; and the ground of a rain band and that of showers and
    dry weather (`_band`) are counted apart, so that the showers behind a front keep theirs.

The hours that have gone by have the radar's image of their own time, so the map does not jump where the forecast begins (one
that has none, where the radar was down, the newest carried back to it). Where the radar does not see (or did not, where its rain comes from) the members stand alone. Towards the edge of what it
does it sees less and less of what falls (its beam is high up by then: half as much ground as the members in the last 40
km), so its say grows from nothing there over EDGE_KM[0], and over the outermost EDGE_KM[1] the map passes from the one to
the other.

Measured on 40 start times of 5 January to 22 December 2026 (12 of them in the winter) with the image a run has as it is
listed, 3 h 45 after its own time. Of the 2 km cells where MWUK or the radar has so much, both have it on, without the
radar's image and with it:

                       0.1 mm/h      0.5 mm/h       1 mm/h        4 mm/h      mean error
    T+4 (1/4 h on)    .423  .695    .365  .629    .299  .558    .102  .328     -45 %
    T+5               .417  .494    .350  .422    .282  .350    .090  .156     -12 %
    T+6               .410  .438    .346  .367    .274  .296    .085  .101      -3 %
    T+7               .397  .410    .338  .345    .260  .269    .079  .082      -1 %
    T+8               .387  .396    .319  .323    .245  .250    .065  .066       0
    T+9               .368  .373    .297  .299    .231  .232    .053  .052       0
    and from the image of six hours after its time:
    T+7               .397  .499    .338  .427    .260  .338    .079  .124     -12 %
    T+8               .387  .431    .319  .351    .245  .267    .065  .080      -3 %
    T+9               .368  .389    .297  .318    .231  .244    .053  .057      -2 %
    T+10              .346  .356    .278  .288    .216  .221    .038  .041       0

With fewer false alarms, never more, and on 0.94 to 1.08 times the radar's ground; in the winter alone the gains are as large
(T+5: .485 .406 .326 .129, from .420 .342 .254 .042). SAY, FADE and KM_H chosen on the other weeks each time give the same to
within .005. The image left standing where it was, instead of carried on, is much worse from the first hour on. The rates
counted over the whole map instead of within windows have 1 to 2 % more hits at T+5, but take the rain from the showers beside
a front: the wet ground of a square of 100 km is then 4 to 6 % further off.

Showers and bands counted as one ground (as it was for its first day) have up to 2 % more hits yet, and 1 % less mean error,
since a shower is seldom in the very cell; but the rain of the showers then goes to the edges of the bands, and hardly one was
left an hour or two after the image. On 78 other start times, which nothing here was chosen on, T+6 from an image 1 1/4 h old,
as one ground and apart (the members alone: .338 .273 .214 .068):

    hits                                .442 .370 .304 .120      .433 .365 .301 .120
    the shares of ground that are wet within 52 km against the radar's (fractions skill score)
                                        .841 .817 .777 .567      .845 .820 .780 .568
    and where there are only showers, by the radar and by the members:
    ground with 0.5 mm/h, times its     .18                      .56         (the members alone .20)
    of its cells with 0.5 mm/h, those that have so much within 20 km
                                        .17                      .46         (.22)

The same images are used for every layer made from the rain, on the UK's map and on Europe's, whenever it is made: its kind
(consensus._ptype), and the running total. That grows in the hours gone by as the radar's scans say, then to the last hour made
with it by what falls between two of these maps (mdata/carry.py, as a place's hours do), and by the members' own from there on,
so that all its later hours carry what the radar changed (`fell`, consensus._total). With no image in the last LATE_H hours, or
no two of them half an hour apart, the rain is the members' alone. The radar's say goes by its image's age, so one that came
late counts for less, and none is ever carried further than was measured (REACH_H). The chance of rain has its own way of
taking it in (mdata/chance.py: `seen`). `rain_agree` and the snow totals are the members' own.

An image goes a long way for an hour or two and hardly further. So the hours about now are made again from newer ones:

    python -m mdata.ahead

looks at the newest run of MWUK, and at the one before it until the newest is on show, and does nothing (a second or two)
unless the radar has an image NEWER hours newer than the one their frames have. The frames are replaced whole, one at a time;
the last thing written is DATA/radar_start.json (STAMP), which says what every run's frames were made with: {model: {run's
folder: {'at': the image's time, 'to': the last hour made with it, 'vars': the layers that have it in them}}}. The totals change
at every later hour of a run, some hundred frames on each map: they are put together from the members' own, kept beside as
they are first made (`own_total`), and left as they are where the newer image changes next to nothing (LEAVE). An amount of so
many hours (precip_3h ...) is made again where it begins before the last of those hours. Its exit code is 0 when all went well
or there was nothing to do, 1 when a part failed or it was ended before its time: the stamp is then left as it was, and the
next one makes those hours again, and all the totals that may have been left half done (`anew`).
"""
from __future__ import annotations

import gzip
import json
import os
import shutil
import signal
import subprocess
import sys
import threading
import time
from datetime import datetime, timedelta, timezone

import numpy as np

from . import rain as R
from .common import DATA, GRIDS, ROOT, _replace, grid_of, read_frame, write_json
from .motion import carried, motion

KEPT = DATA / 'ahead'                      # <run>.npz: the radar's images set aside for a run and the motion of its rain; <run>.fell.npz: `fell`;
#                                            <run>.<grid>.<how they were made>/: `own_total`; <run>.<grid>.votes<...>/: mdata/chance.py
RADAR = DATA / 'live' / 'radar'            # its images, 1 km, every quarter of an hour (mdata/live.py)
STAMP = DATA / 'radar_start.json'
OF = 'consensus', 'consensus_eu'
SAY, FADE, KM_H = 7.0, 0.7, 8.0            # its say (all the members': 1) at no age, how fast that goes (an hour), the smoothing (km an hour)
REACH_H = 5.25                             # hours: the furthest an image is carried
SHOWER_H = 2.0                             # the smoothing where there are showers and no band (km an hour)
NEAR_KM = 150.0                            # how far about a place the rates are counted: twice as far every hour
WET, ABOUT_KM, BAND = 0.1, 20.0, (0.1, 0.3)                        # a band is where, within so many km, more than so much of the ground has so many mm/h (`_band`)
EDGE_KM = 120.0, 80.0
LATE_H = 3                                 # an image older than this is not looked for
QUARTERS = 6                               # the images its motion is found from
ALONE = 5.0, 2.0                           # mm/h, times: no cell has more than so much and so many times what the third greatest of it and its eight neighbours has
NEWER = 0.45                               # hours: by how much an image must be newer for the hours about now to be made again
LEAVE = 0.5, 0.005                         # the totals stay when it would change them by so many mm on less than this part of the ground it sees
RATE = 'precip_rate', 'rain_chance', 'ptype', 'ice_risk'           # the layers made from the rate, each after those it is made from,
TOTAL = 'precip_total', 'precip_3h', 'precip_6h', 'precip_12h', 'precip_24h', 'precip_48h', 'precip_72h'      # and from the total
SHOWN = 'precip_rate', 'precip_total', 't2', 'gust10', 'mslp', 'ptype'      # a run is on show once these are whole (server/modelData.js pickShown)
_LOCK = threading.Lock()
_HELD = {}                                 # a file's name -> (its time, what was read from it)


def tag(run):
    return f'{run:%Y%m%dT%H%MZ}'


def _hours(a, b):
    return (a - b).total_seconds() / 3600


def _quarters(now):
    """The times the radar may have an image of, newest first, LATE_H hours back."""
    t = now.replace(minute=now.minute // 15 * 15, second=0, microsecond=0)
    return [t - timedelta(minutes=15 * k) for k in range(4 * LATE_H + 1)]


def _file(t):
    return RADAR / f'{t:%Y%m%dT%H%M}.bin'


# ── the images a run goes on from ───────────────────────────────────────
def _image(t):
    """The radar at t on the UK's 2 km grid (the mean of each cell's four), or None."""
    g = GRIDS['uk']
    try:
        b = read_frame(_file(t))[0].reshape(g['ny'], 2, g['nx'], 2)
    except Exception:
        return None                                    # none there, one that cannot be read, or one on another grid
    ok = np.isfinite(b)
    n = ok.sum((1, 3))
    r = np.where(n >= 2, np.where(ok, b, 0).sum((1, 3)) / np.maximum(n, 1), np.nan).astype(np.float32)
    return _no_spikes(r) if np.isfinite(r).any() else None


def _no_spikes(r):
    """Without the single cells that stand far above all round them, a fault of the scan that would stay in a total for good: 128
    mm/h with 0.4 on every side. (On 40 images of the year it takes 0.1 % of the rain; a downpour of 136 mm/h goes to 132.)"""
    at = np.flatnonzero(np.nan_to_num(r) > ALONE[0])
    if at.size:
        p = np.pad(np.nan_to_num(r), 1)
        j, i = np.unravel_index(at, r.shape)
        third = np.partition([p[j + dj, i + di] for dj in range(3) for di in range(3)], 6, 0)[6]
        r.flat[at] = np.minimum(r.flat[at], ALONE[0] + ALONE[1] * third)
    return r


def _mm(r):
    """An image as it is kept (mm/h x 100, -1 where the radar does not see), in mm/h."""
    return np.where(r < 0, np.nan, r / np.float32(100)).astype(np.float32)


def _sound(got):
    """Of [(time, image)] those that are whole: not seeing much less than the others do, nor all but dry where they are not
    (a composite with radars missing, or an empty one)."""
    if not got:
        return got
    see = [float(np.isfinite(a).mean()) for _, a in got]
    wet = [float((np.nan_to_num(a) >= 0.1).mean()) / s for (_, a), s in zip(got, see)]
    usual = float(np.median(wet))
    return [g for g, s, w in zip(got, see, wet) if s > 0.8 * max(see) and not (usual > 0.01 and w < usual / 4)]


def _hour(t, first=None):
    """(What fell in the hour to t, in mm, by the radar's five scans of it, or None where one of them is not there or not whole; the
    last of them). `first`: its first, if at hand."""
    got = [_image(t - timedelta(minutes=15 * k)) for k in range(4)] + [_image(t - timedelta(hours=1)) if first is None else first]
    if any(a is None for a in got) or len(_sound(list(enumerate(got)))) < 5:
        return None, got[0]
    mm = sum(w * a for w, a in zip((0.125, 0.25, 0.25, 0.25, 0.125), got))
    return np.where(mm < 0.05, 0, mm).astype(np.float16), got[0]


def look(run, now, was=None):
    """({time: image}, the newest one's time, the motion, {hour: mm}) for a run at `now`: the radar's newest image, one for every
    hour since the run's own time, how the rain moves, and what has fallen in each of those hours (what is no longer there from
    `was`, what it had before). None where there is nothing to go by."""
    last = next((q for q in _quarters(now) if _file(q).exists()), None)
    if last is None:
        return None
    got = [(last - timedelta(minutes=15 * k), _image(last - timedelta(minutes=15 * k))) for k in range(QUARTERS)]
    got = _sound([g for g in got if g[1] is not None])[::-1]
    if not any(abs(_hours(b, a) - 0.5) < 0.01 for a, _ in got for b, _ in got):
        return None                                    # how it moves is not known
    last = got[-1][0]
    moves = motion([a for _, a in got], [_hours(q, last) for q, _ in got])
    if moves is None:                                  # hardly any rain to go by: left where it is
        moves = np.zeros((2, 2, 2, 2), np.float32), 4096
    old, fallen = (was[0], dict(was[3])) if was else ({}, {})
    by, a, whole = [], None, set()
    for h in range(int(max(_hours(last, run), 0)) + 1):    # the hours gone by
        q = run + timedelta(hours=h)
        if h and h not in fallen:
            mm, a = _hour(q, a)
            if mm is not None:
                fallen[h] = mm
        else:
            a = _image(q)
        a = _mm(old[q]) if a is None and q in old else a
        if a is not None and q != last:
            by.append((q, a))
        if h in fallen:                                    # (all the scans of that hour were whole: rain that came or went since is no fault)
            whole |= {q, q - timedelta(hours=1)}
    whole |= {q for q, _ in _sound(by)}
    of = {q: np.where(np.isfinite(a), np.round(np.minimum(np.nan_to_num(a), 300) * 100), -1).astype(np.int16) for q, a in by + [got[-1]] if q in whole or q == last}
    return of, last, moves, fallen


def _save(name, new=True, **what):
    """A file of KEPT's, whole or not at all; `new` False: only if there is none by now."""
    out = KEPT / f'{name}.npz'
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(f'{name}.{os.getpid()}.{threading.get_ident()}.tmp.npz')
    np.savez_compressed(tmp, **what)
    if new or not out.exists():
        _replace(tmp, out)
    else:
        tmp.unlink()


def _load(name, read):
    """What `read` makes of a file of KEPT's, held for the next time; None where there is none."""
    p = KEPT / f'{name}.npz'
    try:
        when = p.stat().st_mtime_ns
    except OSError:
        return None
    with _LOCK:
        if _HELD.get(name, (None,))[0] != when:
            _HELD.pop(name, None)
            with np.load(p) as z:
                got = read(z)
            while len(_HELD) > 3:
                _HELD.pop(next(iter(_HELD)))
            _HELD[name] = when, got
        return _HELD[name][1]


_when = lambda s: datetime.fromtimestamp(float(s), timezone.utc)         # noqa: E731


def _set(run, got):
    of, last, (V, every), fallen = got
    _save(tag(run), at=np.array([q.timestamp() for q in of]), r=np.stack(list(of.values())), last=last.timestamp(), V=V, every=every,
          h=np.array(list(fallen), int), mm=np.stack(list(fallen.values())) if fallen else np.zeros(0, np.float16))
    return last


def keep(run, now=None):
    """Set aside for a run what the radar has at `now` (`look`). The time of its newest image, or None."""
    got = look(run, now or datetime.now(timezone.utc), kept(run))
    return got and _set(run, got)


def kept(run):
    """What `look` found for a run (its images in mm/h x 100, -1 where the radar does not see), or None."""
    return _load(tag(run), lambda z: (dict(zip(map(_when, z['at']), z['r'])), _when(z['last']), (z['V'], int(z['every'])), dict(zip(map(int, z['h']), z['mm']))))


def prune(tags):
    """Only these runs' are kept, and the members' own totals of the newest two of them (some 270 MB each)."""
    for p in KEPT.glob('*') if KEPT.exists() else []:
        name = p.name.split('.')[0]
        if p.is_dir() and name not in sorted(tags)[-2:]:
            shutil.rmtree(p, ignore_errors=True)
        elif p.is_file() and name not in tags:
            p.unlink(missing_ok=True)


# ── both together ───────────────────────────────────────────────────────
def _smooth(a, cells):
    """A field smoothed as by a gaussian so many cells wide (three running means), of the cells there are."""
    from scipy import ndimage
    n = int(round((np.sqrt(4 * cells * cells + 1) - 1) / 2)) * 2 + 1
    if n < 3:
        return np.nan_to_num(a)
    ok = np.isfinite(a).astype(np.float32)
    a = np.nan_to_num(a)
    for _ in range(3):
        a, ok = ndimage.uniform_filter(a, n, mode='constant'), ndimage.uniform_filter(ok, n, mode='constant')
    return a / np.maximum(ok, 1e-3)


def _ease(x):
    x = np.clip(x, 0, 1)
    return x * x * (3 - 2 * x)


def tells(run, h):
    """The image that MWUK's rain at T+h has the radar's part from: that of its own time, or else the newest where it reaches
    there; None: neither."""
    k = kept(run) if 0 <= h <= 48 else None
    if k is None:
        return None
    vt = run + timedelta(hours=h)
    return vt if vt in k[0] else k[1] if abs(_hours(vt, k[1])) <= REACH_H else None


def seen(run, h):
    """(The radar's rain at T+h: that image, carried there; the image's age then, in hours), or None: it tells of nothing."""
    q = tells(run, h)
    if q is None:
        return None
    of, _, moves, _ = kept(run)
    age = _hours(run + timedelta(hours=h), q)
    a = _mm(of[q])
    return carried(a, moves, age) if age else a, abs(age)


def _part(run, h):
    """The radar's part in T+h: (its rain there, that image's age, its say, its say by place, how far the map is both together by
    place), or None: it has none."""
    got = seen(run, h)
    if got is None:
        return None
    from scipy import ndimage
    a, age = got
    inside = ndimage.distance_transform_edt(np.pad(np.isfinite(a), 1))[1:-1, 1:-1].astype(np.float32) * np.float32(GRIDS['uk']['dx'] / 1000.0)
    say = SAY * np.exp(-FADE * age)
    return a, age, say, np.float32(say) * _ease(inside / EDGE_KM[0]), _ease(inside / EDGE_KM[1])


def _band(fields, km):
    """How much the ground is that of a rain band (1) or of showers and dry (0): by how much of it is wet within ABOUT_KM, in
    whichever of the fields has more."""
    about = np.maximum.reduce([_smooth(np.where(np.isfinite(a), a >= WET, np.nan), ABOUT_KM / km) for a in fields])
    return _ease((about - BAND[0]) / (BAND[1] - BAND[0])).astype(np.float32)


def joined(run, h, own, place):
    """MWUK's rain at T+h with the radar's: `own` the members' alone, `place` where they put it (rain.where)."""
    got = _part(run, h)
    if got is None or own.shape != got[0].shape:
        return own
    a, age, say, p, w = got
    seen = np.isfinite(a) & np.isfinite(own)
    if not seen.any():
        return own
    km = GRIDS['uk']['dx'] / 1000.0
    two = [np.where(seen, own, np.nan).astype(np.float32), np.where(seen, a, np.nan).astype(np.float32)]
    band = _band(two, km)
    l = np.log1p(10 * np.minimum(two[1], 200))
    z = band * _smooth(l, KM_H * age / km) + (1 - band) * _smooth(l, SHOWER_H * age / km)
    z = np.where(seen, (place + p * z) / (1 + p), 0).astype(np.float32)
    both = R.pooled_near(two, [1.0, say], z, int(round(NEAR_KM * 2 ** age / km)), kind=band)
    return np.where(seen, w * np.nan_to_num(both) + (1 - w) * np.nan_to_num(own), own).astype(np.float32)


def _falls(run, rate):
    """[(hour, how far the map is both together there, mm)] for the hours up to the last one made with the radar: what its scans
    say fell, in those gone by, and what falls between two maps of MWUK's rain (carry.amount) in the others. `rate`: hour -> such
    a map, on the UK's grid."""
    from .carry import amount
    out, before, fallen = [], None, kept(run)[3]
    for h in range(49):
        got = _part(run, h)
        now = got and (None if (not h or h in fallen) and h + 1 in fallen else rate(h), got[4])
        if now and before:
            mm = fallen[h] if h in fallen else amount(before[0], now[0])
            s = np.where(np.isfinite(mm), np.minimum(before[1], now[1]), 0)
            out.append((h, s.astype(np.float16), np.nan_to_num(mm).astype(np.float16)))
        before = now
    return out


def _set_fell(run, at, parts, new=True):
    _save(tag(run) + '.fell', new, at=at.timestamp(), h=np.array([h for h, *_ in parts]), s=np.stack([s for _, s, _ in parts]), mm=np.stack([mm for *_, mm in parts]))


def fell(run, rate=None):
    """(the time of the image, `_falls`) for a run's running total, or None: the radar has no part in it. Worked out by the first
    that needs it and kept beside the images, so that every step and both maps have the same; made anew by `again` only."""
    name = tag(run) + '.fell'
    read = lambda z: (_when(z['at']), list(zip(map(int, z['h']), z['s'], z['mm'])))         # noqa: E731
    got = _load(name, read)
    if got is None and rate is not None and kept(run) is not None:
        at, parts = kept(run)[1], _falls(run, rate)
        if parts:
            _set_fell(run, at, parts, new=False)
            got = _load(name, read)
    return got


def aside(run, what, h, kind, shape, make):
    """The whole numbers (`kind`, `shape`) that `make` gives for T+h of a run: made once and kept beside its images (`prune`)."""
    p = KEPT / f'{tag(run)}.{what}' / f'{h}.gz'
    try:
        return np.frombuffer(gzip.decompress(p.read_bytes()), kind).reshape(shape)
    except (OSError, ValueError, EOFError):
        q = make().astype(kind)
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp = p.with_name(f'{h}.{os.getpid()}.{threading.get_ident()}.tmp')
        tmp.write_bytes(gzip.compress(q.tobytes(), 1))
        _replace(tmp, p)
        return q


def own_total(run, grid, made, h, make):
    """The members' own running total at T+h of a run that has the radar in it: `make`s it once and keeps it, to 0.02 mm, so that
    the totals can be put together again for a newer image without the members (0.02 s of reading, where they take 0.6), the same
    to the cell where the radar changes nothing. `made`: the number of the way it is made."""
    if not (KEPT / f'{tag(run)}.npz').exists():
        return make()

    def whole():
        a = make()
        return np.where(np.isfinite(a), np.rint(50 * np.clip(np.nan_to_num(a), 0, 1300)), 65535)
    q = aside(run, f'{grid}.{made}', h, np.uint16, (GRIDS[grid]['ny'], GRIDS[grid]['nx']), whole)
    return np.where(q == 65535, np.nan, q / np.float32(50)).astype(np.float32)


# ── what every run's frames were made with ──────────────────────────────
def stamps():
    try:
        return json.loads(STAMP.read_text())
    except (OSError, ValueError):
        return {}


def story(run, mid=OF[0]):
    """What a run's frames were made with (the module's STAMP), or None: the members alone."""
    return stamps().get(mid, {}).get(tag(run))


def tell(run, at):
    """The run's frames are made with the radar's image of `at` by now."""
    d = stamps()
    for mid in OF:
        runs = d.get(mid, {})
        runs[tag(run)] = {'at': at.isoformat(), 'to': int(np.floor(_hours(at, run) + REACH_H)), 'vars': [*RATE, *TOTAL]}
        d[mid] = {r: runs[r] for r in sorted(runs)[-20:]}
    write_json(STAMP, d)


# ── the hours about now, made again ─────────────────────────────────────
def frames(mid, run, hours, layers):
    """These hours' frames of these layers of a model made again, where they are there already and were made in today's way; how
    many. One made from others (mdata/recipes.py) is left as it is where those are not there."""
    from .common import write_frame
    from .job import made_now, run_dir
    from .models import MODELS, VARIABLES
    from .recipes import RECIPES
    M, n, mine = MODELS[mid], 0, {}

    def field(var, h):
        if var not in RECIPES:
            return M.field(run, h, var, None)
        got = [read_frame(run_dir(mid, run, v) / f'{h + lag}.bin')[0] for v, lag in ((i, 0) if isinstance(i, str) else i for i in RECIPES[var][0])]
        with np.errstate(all='ignore'):
            return np.asarray(RECIPES[var][1](*got), np.float32)
    for var in layers:
        d = run_dir(mid, run, var)
        try:
            if json.loads((d / 'status.json').read_text()).get('made') != made_now(mid, var):
                continue
        except (OSError, ValueError):
            continue
        for _ in range(2):                             # (twice: one the site was at work on meanwhile is of the image before)
            for h in hours:
                p = d / f'{h}.bin'
                if not p.exists() or mine.get(p) == p.stat().st_mtime_ns:
                    continue
                try:
                    a = field(var, h)
                except FileNotFoundError:
                    if var not in RECIPES:
                        raise
                    continue
                write_frame(p, a, VARIABLES[var],
                            {'model': mid, 'run': run.isoformat(), 'var': var, 'step': h, 'valid': (run + timedelta(hours=h)).isoformat()})
                n += p not in mine
                mine[p] = p.stat().st_mtime_ns
    return n


def anew(run):
    """The radar's part in the running totals, made anew from the rates as they are now: (the first hour that it changes, the last
    that has a part of its own), or None: they are left as they are (it would change next to nothing, or there are none yet: they
    will be made with it). All of them, where some may have another part than the rest: those made before the radar had one, and
    those of a call that was ended before its time (its part is of a newer image than the stamp has)."""
    from .job import run_dir
    from .models import MODELS
    M, was, has = MODELS[OF[0]], fell(run), story(run)
    if was is None and not any((run_dir(mid, run, 'precip_total') / 'status.json').exists() for mid in OF):
        return None
    parts = _falls(run, lambda h: M.uk_rate(run, h))
    if not parts:
        return None
    first = parts[0][0]
    if was and has and was[0] <= datetime.fromisoformat(has['at']):
        then, before = dict(zip([h for h, *_ in was[1]], M.radars(run, was[1]))), 0
        off = []
        for (h, *_), a in zip(parts, M.radars(run, parts)):
            before = then.get(h, before)
            off.append((h, np.abs(a.astype(np.float32) - before)))
        if (off[-1][1][parts[-1][1] > 0] > LEAVE[0]).mean() < LEAVE[1]:
            return None
        first = next((h for h, x in off if x.max() > 0.05), parts[-1][0])
    _set_fell(run, kept(run)[1], parts)
    return first, parts[-1][0]


def _whole(run):
    """Is a run on show by now, on both maps?"""
    from .common import frames_root
    for mid in OF:
        for var in SHOWN:
            try:
                s = json.loads((frames_root(grid_of(mid)) / mid / tag(run) / var / 'status.json').read_text())
            except (OSError, ValueError):
                return False
            if s.get('state') != 'complete':
                return False
    return True


def _part_of(mid, run, hours, steps, total=None):
    """One model's part of `renew`: its frames of the rate and what is made from it at these hours, and its running totals where
    they change (`total`: the first such hour and the last with a part of its own; the UK's says which)."""
    from .recipes import RECIPES
    out = {'rate': frames(mid, run, hours, RATE), 'total': 0, 'of': anew(run) if mid == OF[0] else total}
    if out['of']:
        first, to = out['of']
        for var in TOTAL:                              # (an amount of so many hours stays, where it begins after the radar's last)
            back = -RECIPES[var][0][1][1] if var in RECIPES else None
            out['total'] += frames(mid, run, [h for h in steps if h >= first and (back is None or h - back < to)], [var])
    return out


def _alone():
    """Held until this program ends; another such waits for it (where the system has such locks). One outlives the program that
    asked for it if that is killed outright."""
    try:
        import fcntl
    except ImportError:
        return None
    lock = open(STAMP.with_suffix('.lock'), 'a')
    fcntl.flock(lock, fcntl.LOCK_EX)
    return lock


def _child(*args):
    """`_part_of`, in a process of its grid (each has its members on its own)."""
    q = subprocess.run([sys.executable, '-m', 'mdata.ahead', json.dumps(args)], cwd=str(ROOT), env=dict(os.environ, MDATA_GRID=grid_of(args[0])),
                       capture_output=True, text=True, timeout=1500)
    if q.returncode:
        raise RuntimeError(f'{args[0]}: {q.stderr.strip()[-400:]}')
    return json.loads(q.stdout.strip().splitlines()[-1])


def renew(run, steps, now):
    """A run of MWUK goes on from the radar's newest image: its hours about now made again on the UK's map and on Europe's, and its
    totals from there on where that changes them. What was done, in a line."""
    t0, has = time.time(), story(run)
    has = has and datetime.fromisoformat(has['at'])
    got = look(run, now, kept(run))
    if got is None or (has and _hours(got[1], has) < NEWER):
        return f'{run:%d %HZ}: no newer image that can be used'
    at = _set(run, got)
    hours = [h for h in steps if (not has or h > _hours(has, run)) and h <= _hours(at, run) + REACH_H]
    if not hours:
        return f'{run:%d %HZ}: past the hours that the radar tells of'
    uk = _child(OF[0], run.isoformat(), hours, steps)
    eu = _child(OF[1], run.isoformat(), hours, steps, uk['of'])
    tell(run, at)
    return (f'{run:%d %HZ}: the radar of {at:%H:%M}' + (f' for that of {has:%H:%M}' if has else '') + f', T+{hours[0]} to T+{hours[-1]}, '
            f'{uk["rate"] + eu["rate"]} frames; the totals ' + (f'from T+{uk["of"][0]}, {uk["total"] + eu["total"]} frames' if uk['of'] else 'as they were') + f'; {time.time() - t0:.0f} s')


def again(now=None):
    """The newest run of MWUK, and the one before it until the newest is on show, brought up to the radar's newest image where that
    is newer enough. (what was done, what failed)."""
    now = now or datetime.now(timezone.utc)
    image = next((q for q in _quarters(now) if _file(q).exists()), None)
    if image is None:
        return [f'no image of the radar in the last {LATE_H} hours'], []
    cat = json.loads((DATA / 'catalog.json').read_text())
    runs = [(datetime.fromisoformat(r['run']), r['steps']) for r in next((m['runs'] for m in cat['models'] if m['id'] == OF[0]), [])[:2]]
    done, failed = [], []
    for i, (run, steps) in enumerate(runs):
        if i and _whole(runs[0][0]):
            break
        has = story(run)
        if has and _hours(image, datetime.fromisoformat(has['at'])) < NEWER:
            done.append(f'{run:%d %HZ}: has that of {has["at"][11:16]}')
            continue
        try:
            done.append(renew(run, steps, now))
        except Exception as e:                         # noqa: BLE001: the other run all the same
            failed.append(f'{run:%d %HZ}: {e}')
    return done or ['no run of MWUK'], failed


def main(args):
    if args:                                           # one model's part, in a process of its own (`_child`)
        lock = _alone()                                # noqa: F841
        mid, run, *rest = json.loads(args[0])
        print(json.dumps(_part_of(mid, datetime.fromisoformat(run), *rest)))
        return 0
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))              # (ended before its time, it takes its `_child` with it)
    done, failed = again()
    print('; '.join(done))
    if failed:
        print('; '.join(failed), file=sys.stderr)
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
