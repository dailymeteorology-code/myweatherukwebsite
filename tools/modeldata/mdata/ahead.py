"""The weather radar carried on into the first hours of MWUK's rain (26 Dec 2026), and of MWUK SHORT's (27 Dec 2026).

By the time a run of MWUK can be looked at, its newest members are four hours old, and they never had a band or a shower
quite where it was. The radar knows. So as a run is listed (consensus.catalog_entry) the radar's newest image is set aside
for it, with those of the hours since its own time and how the rain moves (`keep`), and the rain of the hours about them is
made of the radar and the members together (`joined`):

  * where the radar's rain is at the hour: its newest image moved along its motion (mdata/motion.py). What it says of a
    single place is worth less by the hour, so it is smoothed by KM_H for every hour it is carried, but for DETAIL of its own
    detail (by SHOWER_H only where there are showers and no band: smoothed like a band they would be gone);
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

MWUK SHORT (mdata/mix.py: the UKV and ICON-EU) has a run every hour, listed 3 to 4 hours after its time, and the Radar page goes on with
it where the radar's scans end. Every one begins from the newest image as the catalogue lists it (`begin`), in the same way and with
the same numbers: those fitted to it alone (7, 0.5, 8, on 37 starts of 10 February to 22 December 2026) are no better on 71 others.
On these, 22 of them in the winter, its newest run of then so many hours after the image, without it and with it:

                       0.1 mm/h      0.5 mm/h       1 mm/h        4 mm/h      mean error
    1 h               .332  .453    .252  .372    .194  .303    .063  .143     -21 %
    2 h               .325  .366    .246  .290    .191  .227    .077  .099     -10 %
    3 h               .317  .333    .240  .258    .179  .195    .064  .075      -7 %
    4 h               .313  .318    .239  .245    .176  .181    .036  .041      -3 %
    5 h               .313  .312    .241  .242    .179  .180    .036  .036      -1 %

It covers 0.97 to 1.02 times the radar's ground with 0.5 mm/h without it, 0.94 to 0.99 with it; where there are only showers 2.3 to
2.5 times, and 1.6 to 1.8 for the first three hours with it.

All of that is without DETAIL, as it was until 28 Dec 2026. The ground of a band is given its rates by rank of the smoothed image,
so a ragged area of rain went over the map as an even oval (that day over Angus, three hours on). Now the image keeps so much of its
own detail there that the rain is as ragged as the model's own at every hour. Fewer of the very cells are hit, and the right
neighbourhood more often. MWUK SHORT on the 71 start times 1 to 5 h after the image, MWUK on 20 others 1 1/4 to 4 1/4 h after it,
without the detail and with it:

    sides of a cell that end the ground with 0.5 mm/h in bands
      MWUK SHORT (its own .46 .46 .46 .44 .44)        .30 .33 .41 .43 .44           .47 .46 .45 .44 .44
      MWUK (its own .23 .24 .24 .25)                  .18 .19 .22 .24               .28 .25 .24 .24
    hits at 0.5 mm/h
      MWUK SHORT                                      .372 .290 .258 .245 .242      .364 .282 .255 .245 .242
      MWUK                                            .437 .386 .366 .348           .432 .382 .365 .348
    fractions skill within 52 km at 1 mm/h
      MWUK SHORT (the first four)                     .790 .678 .630 .610           .805 .685 .633 .612
      MWUK                                            .812 .731 .699 .689           .821 .739 .699 .690
    mean error                                        MWUK SHORT up to 3 % more, MWUK up to 1 %

The same images are used for every layer made from the rain, on the UK's map and on Europe's, whenever it is made: its kind
(consensus._ptype; MWUK SHORT's from its frames of the rain and the snow, mix._lone, job.derived_at), and the running total. That grows in the hours gone by as the radar's scans say, then to the last hour made
with it by what falls between two of these maps (mdata/carry.py, as a place's hours do), and by the members' own from there on,
so that all its later hours carry what the radar changed (`fell`, consensus._total, mix._radar_in). With no image in the last LATE_H hours, or
no two of them half an hour apart, the rain is the members' alone. The radar's say goes by its image's age, so one that came
late counts for less, and none is ever carried further than was measured (REACH_H). The chance of rain has its own way of
taking it in (mdata/chance.py: `seen`). `rain_agree` and the snow totals are the members' own.

An image goes a long way for an hour or two and hardly further. So the hours about now are made again from newer ones:

    python -m mdata.ahead

looks at the newest run of MWUK, at the newest of MWUK SHORT's and the newest of those that go further than half a day (`_shown`), and
at the one before each until that is on show, and does nothing (a second or two) unless the radar has a newer image than the one their
frames have: any newer one for the newest of each, which the places' pages and the Radar page go on with (since 28 Dec 2026 for MWUK as
well: it takes 47 s, and the chance of rain an hour and a quarter past an image has .653, an hour past it .705), one NEWER hours
newer for MWUK SHORT's that goes further. Once it has been at work for
TURN_S it leaves the runs after that to the next time, ten minutes later (the catalogue waits for it). The frames are replaced whole, one at a time;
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
from typing import NamedTuple

import numpy as np

from . import rain as R
from .common import DATA, GRIDS, ROOT, _replace, grid_of, read_frame, write_json
from .motion import carried, motion

KEPT = DATA / 'ahead'                      # <run>.npz: the radar's images set aside for a run and the motion of its rain; <run>.fell.npz: `fell`;
#                                            <run>.<grid>.<how they were made>/: `own_total`; <run>.<grid>.votes<...>/: mdata/chance.py
RADAR = DATA / 'live' / 'radar'            # its images, 1 km, every quarter of an hour (mdata/live.py)
STAMP = DATA / 'radar_start.json'
SAY, FADE, KM_H = 7.0, 0.7, 8.0            # its say (all the members': 1) at no age, how fast that goes (an hour), the smoothing (km an hour)
REACH_H = 5.25                             # hours: the furthest an image is carried
LOOKS = 6                                  # an hour: how often the rain is looked at as it is carried `through` it
SHOWER_H = 2.0                             # the smoothing where there are showers and no band (km an hour)
DETAIL = {'consensus': 0.3, 'mix': 0.5}    # the part of its own detail that the image keeps in a band's ground, by model: as ragged as its own rain
NEAR_KM = 150.0                            # how far about a place the rates are counted: twice as far every hour
WET, ABOUT_KM, BAND = 0.1, 20.0, (0.1, 0.3)                        # a band is where, within so many km, more than so much of the ground has so many mm/h (`_band`)
EDGE_KM = 120.0, 80.0
LATE_H = 3                                 # an image older than this is not looked for
QUARTERS = 6                               # the images its motion is found from
ALONE = 5.0, 2.0                           # mm/h, times: no cell has more than so much and so many times what the third greatest of it and its eight neighbours has
NEWER, SOON = 0.45, 0.2                    # hours: by how much an image must be newer for the hours about now to be made again; for the newest runs of MWUK and MWUK SHORT (every image)
TURN_S = 60.0                              # seconds by the clock that a call of `again` begins another run within
LEAVE = 0.5, 0.005                         # the totals stay when it would change them by so many mm on less than this part of the ground it sees
RATE = 'precip_rate', 'rain_chance', 'ptype', 'ice_risk'           # the layers made from the rate, each after those it is made from,
TOTAL = 'precip_total', 'precip_3h', 'precip_6h', 'precip_12h', 'precip_24h', 'precip_48h', 'precip_72h'      # and from the total
SHOWN = 'precip_rate', 'precip_total', 't2', 'gust10', 'mslp', 'ptype'      # a run is on show once these are whole (server/modelData.js pickShown)


class Model(NamedTuple):
    """One that begins from the radar: its maps of the UK and of Europe, and the layers made from its rate (each after those it is made from)."""
    uk: str
    eu: str
    rate: tuple


MWUK = Model('consensus', 'consensus_eu', RATE)
SHORT = Model('mix', 'mix_eu', ('precip_rate', 'snow_rate', 'rain_rate', 'ptype', 'wx', 'ice_risk'))
OF = MWUK.uk, MWUK.eu
_LOCK = threading.Lock()
_HELD = {}                                 # a file's name -> (its time, what was read from it)


def tag(run):
    return f'{run:%Y%m%dT%H%MZ}'


def _name(run, of=MWUK):
    """A run's files here: MWUK's by its time alone, MWUK SHORT's (it has runs of the same times, listed at others) with its name."""
    return tag(run) if of is MWUK else f'{tag(run)}.{of.uk}'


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
            while len(_HELD) > 5:
                _HELD.pop(next(iter(_HELD)))
            _HELD[name] = when, got
        return _HELD[name][1]


_when = lambda s: datetime.fromtimestamp(float(s), timezone.utc)         # noqa: E731


def _set(run, got, of=MWUK):
    images, last, (V, every), fallen = got
    _save(_name(run, of), at=np.array([q.timestamp() for q in images]), r=np.stack(list(images.values())), last=last.timestamp(), V=V, every=every,
          h=np.array(list(fallen), int), mm=np.stack(list(fallen.values())) if fallen else np.zeros(0, np.float16))
    return last


def keep(run, now=None, of=MWUK):
    """Set aside for a run what the radar has at `now` (`look`). The time of its newest image, or None."""
    got = look(run, now or datetime.now(timezone.utc), kept(run, of))
    return got and _set(run, got, of)


def kept(run, of=MWUK):
    """What `look` found for a run (its images in mm/h x 100, -1 where the radar does not see), or None."""
    return _load(_name(run, of), lambda z: (dict(zip(map(_when, z['at']), z['r'])), _when(z['last']), (z['V'], int(z['every'])), dict(zip(map(int, z['h']), z['mm']))))


def begin(runs, now=None):
    """MWUK SHORT's runs as the catalogue lists them, the newest first: those that have come since the last time (nothing is made of
    them yet) begin with the radar's newest image, from then on. (MWUK's: consensus.catalog_entry.)"""
    from .job import run_dir
    now = now or datetime.now(timezone.utc)
    for r in runs[:3]:
        run = datetime.fromisoformat(r['run'])
        if _hours(now, run) <= 9 and story(run, SHORT.uk) is None and not (run_dir(SHORT.uk, run, 'precip_rate') / 'status.json').exists():
            at = keep(run, now, SHORT)
            if at:
                tell(run, at, SHORT)
    prune({tag(datetime.fromisoformat(r['run'])) for r in runs}, SHORT)


def prune(tags, of=MWUK):
    """Of a model's only these runs' are kept, and the members' own totals (some 270 MB a run) of the newest two that have any."""
    mine = [p for p in KEPT.glob('*') if (SHORT if p.name.split('.')[1:2] == [SHORT.uk] else MWUK) is of] if KEPT.exists() else []
    big = sorted({p.name.split('.')[0] for p in mine if p.is_dir()} & set(tags))[-2:]
    for p in mine:
        name = p.name.split('.')[0]
        if p.is_dir() and name not in big:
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


def tells(run, h, of=MWUK):
    """The image that a run's rain at T+h has the radar's part from: that of its own time, or else the newest where it reaches
    there; None: neither."""
    k = kept(run, of) if 0 <= h <= 48 else None
    if k is None:
        return None
    vt = run + timedelta(hours=h)
    return vt if vt in k[0] else k[1] if abs(_hours(vt, k[1])) <= REACH_H else None


def seen(run, h, of=MWUK):
    """(The radar's rain at T+h: that image, carried there; the image's age then, in hours), or None: it tells of nothing."""
    q = tells(run, h, of)
    if q is None:
        return None
    images, _, moves, _ = kept(run, of)
    age = _hours(run + timedelta(hours=h), q)
    a = _mm(images[q])
    return carried(a, moves, age) if age else a, abs(age)


def through(run, h, of=MWUK):
    """(What falls in the hour up to T+h, in mm, as the image that `seen` has for T+h is carried through it, its age at the end of the
    hour), or None. The map at the end of an hour has a shower where it is by then; here it counts wherever it has passed."""
    q = tells(run, h, of)
    if q is None:
        return None
    images, _, moves, _ = kept(run, of)
    a, age, mm = _mm(images[q]), _hours(run + timedelta(hours=h), q), 0
    for i in range(LOOKS + 1):
        t = age - 1 + i / LOOKS
        mm = mm + np.float32((0.5 if i in (0, LOOKS) else 1) / LOOKS) * (a if abs(t) < 1e-6 else carried(a, moves, t))
    return mm, abs(age)


def _part(run, h, of=MWUK):
    """The radar's part in T+h: (its rain there, that image's age, its say, its say by place, how far the map is both together by
    place), or None: it has none."""
    got = seen(run, h, of)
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


def joined(run, h, own, place, of=MWUK):
    """A model's rain at T+h with the radar's: `own` the members' alone, `place` where they put it (rain.where)."""
    got = _part(run, h, of)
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
    keeps = DETAIL[of.uk]
    z = band * ((1 - keeps) * _smooth(l, KM_H * age / km) + keeps * np.nan_to_num(l)) + (1 - band) * _smooth(l, SHOWER_H * age / km)
    z = np.where(seen, (place + p * z) / (1 + p), 0).astype(np.float32)
    both = R.pooled_near(two, [1.0, say], z, int(round(NEAR_KM * 2 ** age / km)), kind=band)
    return np.where(seen, w * np.nan_to_num(both) + (1 - w) * np.nan_to_num(own), own).astype(np.float32)


def _falls(run, rate, of=MWUK, last=48):
    """[(hour, how far the map is both together there, mm)] for the hours up to the last one made with the radar (`last`: the run's own
    last, where it may end before): what its scans say fell, in those gone by, and what falls between two maps of the model's rain
    (carry.amount) in the others. `rate`: hour -> such a map, on the UK's grid."""
    from .carry import amount
    out, before, fallen = [], None, kept(run, of)[3]
    for h in range(min(last, 48) + 1):
        got = _part(run, h, of)
        now = got and (None if (not h or h in fallen) and h + 1 in fallen else rate(h), got[4])
        if now and before:
            mm = fallen[h] if h in fallen else amount(before[0], now[0])
            s = np.where(np.isfinite(mm), np.minimum(before[1], now[1]), 0)
            out.append((h, s.astype(np.float16), np.nan_to_num(mm).astype(np.float16)))
        before = now
    return out


def _set_fell(run, at, parts, new=True, of=MWUK):
    _save(_name(run, of) + '.fell', new, at=at.timestamp(), h=np.array([h for h, *_ in parts]), s=np.stack([s for _, s, _ in parts]), mm=np.stack([mm for *_, mm in parts]))


def fell(run, rate=None, of=MWUK, last=48):
    """(the time of the image, `_falls`) for a run's running total, or None: the radar has no part in it. Worked out by the first
    that needs it and kept beside the images, so that every step and both maps have the same; made anew by `again` only."""
    name = _name(run, of) + '.fell'
    read = lambda z: (_when(z['at']), list(zip(map(int, z['h']), z['s'], z['mm'])))         # noqa: E731
    got = _load(name, read)
    if got is None and rate is not None and kept(run, of) is not None:
        at, parts = kept(run, of)[1], _falls(run, rate, of, last)
        if parts:
            _set_fell(run, at, parts, new=False, of=of)
            got = _load(name, read)
    return got


def aside(run, what, h, kind, shape, make, of=MWUK):
    """The whole numbers (`kind`, `shape`) that `make` gives for T+h of a run: made once and kept beside its images (`prune`)."""
    p = KEPT / f'{_name(run, of)}.{what}' / f'{h}.gz'
    try:
        return np.frombuffer(gzip.decompress(p.read_bytes()), kind).reshape(shape)
    except (OSError, ValueError, EOFError):
        q = make().astype(kind)
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp = p.with_name(f'{h}.{os.getpid()}.{threading.get_ident()}.tmp')
        tmp.write_bytes(gzip.compress(q.tobytes(), 1))
        _replace(tmp, p)
        return q


def own_total(run, grid, made, h, make, of=MWUK):
    """The members' own running total at T+h of a run that has the radar in it: `make`s it once and keeps it, to 0.02 mm, so that
    the totals can be put together again for a newer image without the members (0.02 s of reading, where they take 0.6), the same
    to the cell where the radar changes nothing. `made`: the number of the way it is made."""
    if not (KEPT / f'{_name(run, of)}.npz').exists():
        return make()

    def whole():
        a = make()
        return np.where(np.isfinite(a), np.rint(50 * np.clip(np.nan_to_num(a), 0, 1300)), 65535)
    q = aside(run, f'{grid}.{made}', h, np.uint16, (GRIDS[grid]['ny'], GRIDS[grid]['nx']), whole, of)
    return np.where(q == 65535, np.nan, q / np.float32(50)).astype(np.float32)


# ── what every run's frames were made with ──────────────────────────────
def stamps():
    try:
        return json.loads(STAMP.read_text())
    except (OSError, ValueError):
        return {}


def story(run, mid=MWUK.uk):
    """What a run's frames were made with (the module's STAMP), or None: the members alone."""
    return stamps().get(mid, {}).get(tag(run))


def tell(run, at, of=MWUK):
    """The run's frames are made with the radar's image of `at` by now."""
    d = stamps()
    for mid in (of.uk, of.eu):
        runs = d.get(mid, {})
        runs[tag(run)] = {'at': at.isoformat(), 'to': int(np.floor(_hours(at, run) + REACH_H)), 'vars': [*of.rate, *TOTAL]}
        d[mid] = {r: runs[r] for r in sorted(runs)[-(20 if of is MWUK else 40):]}          # (MWUK SHORT has a run every hour)
    write_json(STAMP, d)


# ── the hours about now, made again ─────────────────────────────────────
def frames(mid, run, hours, layers):
    """These hours' frames of these layers of a model made again, where they are there already and were made in today's way; how
    many. One made from others (mdata/recipes.py) is left as it is where those are not there."""
    from .common import write_frame
    from .job import derived_at, made_now, run_dir
    from .models import MODELS, VARIABLES
    from .recipes import RECIPES
    M, n, mine = MODELS[mid], 0, {}

    def field(var, h):
        if mid in (SHORT.uk, SHORT.eu) and var in ('ptype', 'wx'):       # (MWUK's kinds are its members')
            return derived_at(mid, run, var, h)
        if mid == SHORT.uk and var == 'precip_total':
            return M.total(run, h)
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


def anew(run, of=MWUK):
    """The radar's part in the running totals, made anew from the rates as they are now: (the first hour that it changes, the last
    that has a part of its own), or None: they are left as they are (it would change next to nothing, or there are none yet: they
    will be made with it). All of them, where some may have another part than the rest: those made before the radar had one, and
    those of a call that was ended before its time (its part is of a newer image than the stamp has)."""
    from .job import run_dir
    from .models import MODELS
    M, was, has = MODELS[of.uk], fell(run, of=of), story(run, of.uk)
    if was is None and not any((run_dir(mid, run, 'precip_total') / 'status.json').exists() for mid in (of.uk, of.eu)):
        return None
    parts = _falls(run, lambda h: M.uk_rate(run, h), of, 48 if of is MWUK else M.steps(run)[-1])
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
    _set_fell(run, kept(run, of)[1], parts, of=of)
    return first, parts[-1][0]


def _whole(run, maps=OF, layers=SHOWN):
    """Is a run on show by now, on all its maps?"""
    from .common import frames_root
    for mid in maps:
        for var in layers:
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
    of = SHORT if mid in (SHORT.uk, SHORT.eu) else MWUK
    out = {'rate': frames(mid, run, hours, of.rate), 'total': 0, 'of': anew(run, of) if mid == of.uk else total}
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


def renew(run, steps, now, of=MWUK, wide=True, newer=NEWER):
    """A run goes on from the radar's newest image, where that is so much `newer`: its hours about now made again on the UK's map and on
    Europe's (`wide`: it has one), and its totals from there on where that changes them. What was done, in a line."""
    t0, has = time.time(), story(run, of.uk)
    has = has and datetime.fromisoformat(has['at'])
    got = look(run, now, kept(run, of))
    if got is None or (has and _hours(got[1], has) < newer):
        return f'{run:%d %HZ}: no newer image that can be used'
    at = _set(run, got, of)
    hours = [h for h in steps if (not has or h > _hours(has, run)) and h <= _hours(at, run) + REACH_H]
    if not hours:
        return f'{run:%d %HZ}: past the hours that the radar tells of'
    uk = _child(of.uk, run.isoformat(), hours, steps)
    eu = _child(of.eu, run.isoformat(), hours, steps, uk['of']) if wide else {'rate': 0, 'total': 0}
    tell(run, at, of)
    return (f'{run:%d %HZ}: the radar of {at:%H:%M}' + (f' for that of {has:%H:%M}' if has else '') + f', T+{hours[0]} to T+{hours[-1]}, '
            f'{uk["rate"] + eu["rate"]} frames; the totals ' + (f'from T+{uk["of"][0]}, {uk["total"] + eu["total"]} frames' if uk['of'] else 'as they were') + f'; {time.time() - t0:.0f} s')


def _shown(cat):
    """The runs that people are looking at, [(model, run, steps, has it a map of Europe, by how much its image must be newer)]: MWUK SHORT's
    newest, which the Radar page goes on with (server/modelData.js radarAhead), MWUK's newest, and the newest of MWUK SHORT's that goes
    further than half a day; and beside each the one before it until the newest is on show."""
    of_ = {m['id']: [(datetime.fromisoformat(r['run']), r['steps']) for r in m['runs'][:9] if 'steps' in r] for m in cat['models'] if m['id'] in (MWUK.uk, SHORT.uk)}
    short, out = of_.get(SHORT.uk, []), []
    for of, runs, maps, layers, newer in ((SHORT, short, (SHORT.uk,), ('precip_rate', 'ptype'), SOON), (MWUK, of_.get(MWUK.uk, []), OF, SHOWN, SOON),
                                          (SHORT, [r for r in short if max(r[1]) > 12], (SHORT.uk, SHORT.eu), SHOWN, NEWER)):
        for run, steps in runs[:1] if runs and _whole(runs[0][0], maps, layers) else runs[:2]:
            if (of, run) not in [x[:2] for x in out]:
                out.append((of, run, steps, of is MWUK or max(steps) > 12, newer))
    return out


def again(now=None):
    """The runs on show (`_shown`) brought up to the radar's newest image where that is newer enough. (what was done, what failed)."""
    now = now or datetime.now(timezone.utc)
    image = next((q for q in _quarters(now) if _file(q).exists()), None)
    if image is None:
        return [f'no image of the radar in the last {LATE_H} hours'], []
    t0, done, failed = time.time(), [], []
    for of, run, steps, wide, newer in _shown(json.loads((DATA / 'catalog.json').read_text())):
        name, has = '' if of is MWUK else 'SHORT ', story(run, of.uk)
        if has and _hours(image, datetime.fromisoformat(has['at'])) < newer:
            done.append(f'{name}{run:%d %HZ}: has that of {has["at"][11:16]}')
            continue
        if done and time.time() - t0 > TURN_S:
            done.append(f'{name}{run:%d %HZ}: the next time')
            continue
        try:
            done.append(name + renew(run, steps, now, of, wide, newer))
        except Exception as e:                         # noqa: BLE001: the other runs all the same
            failed.append(f'{name}{run:%d %HZ}: {e}')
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
