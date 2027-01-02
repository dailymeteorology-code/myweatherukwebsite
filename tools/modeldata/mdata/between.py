"""The radar's pictures between its images: one every five minutes (28 Dec 2026, the user: "also auto generate frames for missing 5
min frames between the 15 min uploads").

The Met Office's 1 km composite comes every 15 minutes, and is in 5 to 7 minutes after its time. The pictures at the five minutes
between are worked out here from the images themselves:
  * between two images: both are moved along the rain's own motion (mdata/motion.py) to that moment, the first carried on and the
    second carried back, and laid over one another, the nearer in time counting for more. A mean of two maps is wetter and weaker
    than either, so the rates are then put back to those of the images (`own_rates`): the wettest cell has the rate the images'
    wettest cells have, and as much ground is wet as in them. Without that a loop would pulse, wide and pale between the images;
  * after the newest image, until the next is in: that image carried on along the motion, for no more than AFTER_MIN. Should the
    next not come, they are taken away again (LATE_MIN): the last thing the radar saw then stands as what it is.

Measured on 54 wet times of 2026: the picture half-way between two images HALF AN HOUR apart (twice as far as in use here) against
the radar's own at that time. The share of the ground with so many mm/h in either that both have:

                                         0.1     0.5     1       4 mm/h   wet ground (times the radar's)   mean error
    the last image left standing        .545    .449    .369    .156     1.00  0.99  0.99  1.01           .1405 mm/h
    one faded into the other            .578    .496    .419    .185     1.25  1.14  1.04  0.63           .1225
    in the browser (lib/modelTween)     .611    .564    .501    .277     1.01  0.94  0.83  0.66           .0966
    the first carried on, 15 min        .700    .615    .539    .289     1.00  0.99  0.99  1.02           .0964
    both carried                        .739    .678    .611    .348     1.13  1.07  1.02  0.79           .0787
    both carried, with their own rates  .734    .674    .608    .363     1.00  1.00  0.99  0.99           .0811

Since 2 January 2027 (the user: "make the estimates better and more realistic, with precip dissipating, and moving and becoming more intense")
they also know what the radars of Europe saw at that very moment: EUMETNET's composite has a scan every five minutes (mdata/eradar.py). It measures rain less
well than the Met Office's, but it knows where it has grown, faded and turned. So (`shaped`) half of a picture is what is worked out from the images, each place
made stronger or weaker by as much as the scans have changed there beyond what moved (over GROWN_KM), and half is the scan itself, put to the level of the
images round about; then the rates are those of the images again. At eight times of 2 January 2027, quarter of an hour from the images used, as above:

    between two images, as it was       .671    .635    .592    .365     1.00  1.01  1.01  1.03           .0841
    with the scan of its moment         .698    .665    .619    .402     1.00  1.01  1.01  1.03           .0766
    the newest image carried on         .628    .565    .506    .279     1.00  0.99  0.99  1.00           .1017
    with the scan of its moment         .672    .628    .577    .341     0.99  0.99  1.00  1.01           .0864
    with the one of 5 minutes before    .638    .594    .540    .314     0.99  0.99  1.00  1.01           .0941

A second, finer look at the motion, from what the two images still differ by once both are carried, gained 1 to 3 % for four times
the work, and was left out.

They are pictures for the maps only and say of themselves what they are made from: they are kept apart from the images (live/<layer>_mid),
and nothing counts, sums or forecasts from them. A picture's name tells its images: 20261228T1620-5-10 is the one for 16:20 between the
image 5 minutes before it and the one 10 minutes after, 20261228T1620-5 the same time carried on from 16:15 alone. The one takes the
other's place when the next image is in, under another name, so a browser may keep either for good. An s at the end: with the scan of its moment; a c: carried on from one that has it.
"""
from __future__ import annotations

import json
import re
import time
from datetime import datetime, timedelta, timezone

import numpy as np

from .common import NX, NY, read_frame, write_frame, write_json
from .derived import typed_rate
from .live import KEEP_H, LIVE, PRODUCTS
from .motion import motion, taken, whence
from .now import NOW, RADAR_TYPE_ENC, RT_HI

STEP = 5                                         # minutes
IMAGE_MIN = 15                                   # the radar's own step
GAP_MIN = 45                                     # images further apart than this say too little of what was between them
AFTER_MIN = 20                                   # how far the newest image is carried on: the next is in by then
LATE_MIN = 30                                    # and when it is not by then, it is late
PER_CYCLE_S = 25                                 # of each two minutes' cycle, at most (after a stop the newest hours come first)
OLD_S = 1800                                     # a picture off the list goes from the disk when it is this old
RATE_ENC = {k: PRODUCTS['radar'][k] for k in ('lo', 'hi', 'scale')}
LAYERS = {'radar_mid': RATE_ENC, 'radar_type_mid': RADAR_TYPE_ENC, 'now_ptype_mid': NOW['now_ptype'][2]}      # the rate and the kind at 1 km, the kind at 2 km
NAME = re.compile(r'^(\d{8}T\d{4})-(\d{1,2})(?:-(\d{1,2}))?([sc]?)$')
GROWN_KM = (3, 4)                                # over how far the scans' change is taken: between two images, after the newest
MOST = 4                                         # how many times stronger they can make a place


def _stamp(t):
    return f'{t:%Y%m%dT%H%M}'


def _time(stamp):
    return datetime.strptime(stamp, '%Y%m%dT%H%M').replace(tzinfo=timezone.utc)


def name_of(t, a, b=None, by=''):
    """The name of the picture for t between the images at a and b, or carried on from a; by: 's' with the scan of its moment, 'c' from one that has it."""
    return f'{_stamp(t)}-{round((t - a).total_seconds() / 60)}' + ('' if b is None else f'-{round((b - t).total_seconds() / 60)}') + by


def by_scan(t, a, b, there):
    """What the scans that are there can do for a picture: 's', 'c' or ''."""
    if a not in there or (b is not None and b not in there):
        return ''
    if t in there:
        return 's'
    return 'c' if b is None and any(a < x < t for x in there) else ''


def images_of(name):
    """(its time, the image before it, the image after it or None) of a picture's name; None for any other name."""
    m = NAME.match(name)
    if not m:
        return None
    t = _time(m[1])
    return t, t - timedelta(minutes=int(m[2])), t + timedelta(minutes=int(m[3])) if m[3] else None


def wanted(images, now):
    """[(a, b or None, [times])], the newest first: the five minutes that have no image, up to now."""
    images = sorted(images)
    out = []
    if images:
        a = images[-1]
        after = [a + timedelta(minutes=m) for m in range(STEP, AFTER_MIN + 1, STEP)]
        if now - a <= timedelta(minutes=LATE_MIN):
            out.append((a, None, [t for t in after if t <= now]))
    for a, b in zip(images[-2::-1], images[:0:-1]):
        gap = round((b - a).total_seconds() / 60)
        if gap <= GAP_MIN:
            out.append((a, b, [a + timedelta(minutes=m) for m in range(STEP, gap, STEP)]))
    return [w for w in out if w[2]]


def own_rates(m, images, shares):
    """A map worked out from these images with the rates they have themselves: its wettest cell gets the rate of their wettest cells,
    and so on down, each image counting for its share, over the ground they all see. Elsewhere it stays as it is."""
    ok = np.isfinite(m)
    for r in images:
        ok &= np.isfinite(r)
    v = m[ok]
    wet = np.flatnonzero(v > 0)
    if not wet.size:
        return m
    rains = [np.sort(w[w > 0]) for w in (r[ok] for r in images)]
    n = max(wet.size, *(w.size for w in rains))                                    # (the rest is dry in all of them)
    rates = np.zeros(n, np.float32)
    for w, s in zip(rains, shares):
        rates[n - w.size:] += np.float32(s) * w
    order = wet[np.argsort(v[wet], kind='stable')]
    v = np.zeros_like(v)
    v[order] = rates[n - wet.size:]
    out = m.copy()
    out[ok] = v
    return out


def kinds_everywhere(code):
    """The kind of precipitation (ECMWF's codes at 2 km, 0 or NaN where none falls) with the dry ground given that of the nearest rain."""
    from scipy.ndimage import distance_transform_edt
    code = np.rint(np.nan_to_num(code)).astype(np.uint8)                           # (kept as steps of a scale: 0.99 is 1)
    dry = code == 0
    if dry.all():
        return np.ones(code.shape, np.uint8)
    j, i = distance_transform_edt(dry, return_distances=False, return_indices=True)
    return code[j, i]


class Image:
    """One of the radar's images: its rate (mm/h, 1 km, NaN where it does not see) and the kind (2 km) near and in its rain."""

    def __init__(self, t):
        self.t = t
        self.rate = read_frame(LIVE / 'radar' / f'{_stamp(t)}.bin')[0]
        code, head = read_frame(LIVE / 'now_ptype' / f'{_stamp(t)}.bin')
        self.final = head.get('type_from') != 'ukv'                               # (its analysis, a moment later, tells the kind better)
        self.kind = kinds_everywhere(code)

    def at(self, t, moves):
        """(rate, kind) with everything moved along to time t."""
        if moves is None:
            return self.rate, self.kind
        way = whence(self.rate.shape, moves, (t - self.t).total_seconds() / 3600)
        j, i = (np.clip(v[::2, ::2] // 2, 0, n - 1) for v, n in zip(way, self.kind.shape))
        return taken(self.rate, way), self.kind[j, i]


def in_steps(rate):
    """Rates in the steps that the images' own are kept in: the same rain then reaches a layer's lowest rate in either."""
    top = 254 / np.sqrt(RATE_ENC['hi'])
    return (np.rint(np.sqrt(np.clip(rate, 0, RATE_ENC['hi'])) * top) / top) ** 2


def shaped(rate, scan, was, km):
    """A worked-out map grown and faded as the scans say: `scan` at its moment, `was` what they would show had the rain only moved."""
    from scipy.ndimage import gaussian_filter
    ok = np.isfinite(rate) & np.isfinite(scan) & np.isfinite(was)
    r, s, w = (np.where(ok, x, 0).astype(np.float32) for x in (rate, scan, was))
    R, S, W = (gaussian_filter(x, km, truncate=3) + np.float32(0.05) for x in (r, s, w))
    return np.where(ok, 0.5 * r * np.clip(S / W, 0, MOST) + 0.5 * s * np.clip(R / S, 0, MOST), rate).astype(np.float32)


def picture(t, A, B, moves, scans=None):
    """(rate at 1 km, kind at 2 km) at time t from the images A and B (None: from A alone), and with the European scans {time: rate}, where there are any."""
    scans = scans or {}
    here = scans.get(t)
    along = lambda m, a, b: m if moves is None or a == b else taken(m, whence(m.shape, moves, (b - a).total_seconds() / 3600))      # noqa: E731
    if B is None and here is None and A.t in scans:                                # carried on from the last moment that has a scan
        last = max((x for x in scans if A.t < x < t), default=None)
        if last is not None:
            p, k = picture(last, A, None, moves, scans)
            return along(p, last, t), A.at(t, moves)[1]
    a, ka = A.at(t, moves)
    if B is None:
        if here is not None and A.t in scans:
            a = in_steps(own_rates(shaped(a, here, along(scans[A.t], A.t, t), GROWN_KM[1]), (a,), (1,)))
        return a, ka
    b, kb = B.at(t, moves)
    f = np.float32((t - A.t) / (B.t - A.t))
    mix = (1 - f) * a + f * b
    mix = np.where(np.isfinite(mix), mix, np.where(np.isfinite(a), a, b)).astype(np.float32)
    if here is not None and A.t in scans and B.t in scans:
        mix = shaped(mix, here, (1 - f) * along(scans[A.t], A.t, t) + f * along(scans[B.t], B.t, t), GROWN_KM[0])
    rate = in_steps(own_rates(mix, (A.rate, B.rate), (1 - f, f)))
    near, far, kn, kf = (a, b, ka, kb) if f <= 0.5 else (b, a, kb, ka)
    rains = lambda r: np.nan_to_num(r).reshape(NY, 2, NX, 2).max(axis=(1, 3)) >= 0.05      # noqa: E731
    return rate, np.where(~rains(near) & rains(far), kf, kn)                       # the kind of the nearer image's rain, where it has any there


def write(name, rate, kind, a, b):
    """The picture's three frames: its rate, its kind and rate in one (as radar_type), and its kind at 2 km (as now_ptype)."""
    t = images_of(name)[0]
    meta = {'valid': t.isoformat(), 'made': True, 'scan': name[-1] in 'sc', 'of': [x.isoformat() for x in (a, b) if x is not None]}
    top = np.nan_to_num(rate, nan=-1).reshape(NY, 2, NX, 2).max(axis=(1, 3))
    code = np.where(top < 0, np.nan, np.where(top >= 0.05, kind, 0)).astype(np.float32)
    typed = typed_rate(rate, np.repeat(np.repeat(kind, 2, axis=0), 2, axis=1))
    for p, v, k, more in (('radar_mid', rate, 0.5, {}), ('now_ptype_mid', code, 1, {}), ('radar_type_mid', typed, 0.5, {'rate_hi': RT_HI})):
        write_frame(LIVE / p / f'{name}.bin', v, LAYERS[p], {'product': p, 'k': k, **more, **meta})      # the last of the three says that all are there


def names():
    """The pictures there are, oldest first (the last layer written tells)."""
    d = LIVE / 'radar_type_mid'
    return sorted(f.stem for f in d.glob('*.bin') if images_of(f.stem)) if d.exists() else []


def _images():
    """The times of the images that have their kind too."""
    out = []
    for p in ('radar', 'now_ptype'):
        d = LIVE / p
        out.append({f.stem for f in d.glob('*.bin')} if d.exists() else set())
    return sorted(_time(s) for s in out[0] & out[1])


def tidy(images, now):
    """The index of the pictures that are to be shown: those wanted, and the newest image carried on until the picture between it
    and the next is there. Any other goes from it at once, and from the disk when no page can still have it on its list."""
    want = {t: (a, b) for a, b, ts in wanted(images, now) for t in ts}
    got = set(names())
    cut = min(now, max(images, default=now)) - timedelta(hours=KEEP_H)
    best = {}
    for n in got:                                                                  # of a time's pictures the one from both its images, and with its scan, first
        t, a, b = images_of(n)
        if t >= cut and t in want:
            rank = ((a, b) == want[t], b is not None, '_cs'.find(n[-1]))
            if t not in best or rank > best[t][0]:
                best[t] = (rank, n)
    show = sorted(n for _, n in best.values())
    for p in LAYERS:
        d = LIVE / p
        if not d.exists():
            continue
        write_json(d / 'index.json', {'product': p, 'names': show, 'ext': 'bin'})
        for f in d.iterdir():
            if f.name != 'index.json' and f.stem not in show and time.time() - f.stat().st_mtime > OLD_S:
                f.unlink(missing_ok=True)
    return show


def listed():
    """The names in the index."""
    try:
        return json.loads((LIVE / 'radar_type_mid' / 'index.json').read_text())['names']
    except (OSError, ValueError, KeyError):
        return []


def newer(name, dated):
    """Whether the picture was made after the kinds of both its images were told (one told anew has its pictures made again)."""
    t, (a, b) = images_of(name)[0], images_of(name)[1:3]
    return (LIVE / 'radar_type_mid' / f'{name}.bin').stat().st_mtime >= max([dated.get(x, 0) for x in (a, b) if x is not None], default=0)


def update(now=None):
    """The pictures that have come due made, the newest first, as many as fit in a cycle."""
    now = now or datetime.now(timezone.utc)
    t0 = time.time()
    from . import eradar
    images = _images()
    there = {_time(f.stem) for f in (eradar.OUT / 'uk').glob('*.npz') if len(f.stem) == 13} if (eradar.OUT / 'uk').exists() else set()
    dated = {t: (LIVE / 'now_ptype' / f'{_stamp(t)}.bin').stat().st_mtime for t in images}
    have = {n for n in names() if newer(n, dated)}
    made, kept, late = 0, {}, 0

    def image(t):
        if t not in kept:
            kept[t] = Image(t)
        return kept[t]
    for a, b, ts in wanted(images, now):
        todo = [t for t in ts if name_of(t, a, b, by_scan(t, a, b, there)) not in have]
        if not todo:
            continue
        if made and time.time() - t0 > PER_CYCLE_S:
            late += len(todo)
            continue
        try:
            A, B = image(a), None if b is None else image(b)
            if not A.final or (B is not None and not B.final):
                continue                                                          # its kind is being told: next time
            before = a - timedelta(minutes=IMAGE_MIN)
            maps = ([image(before)] if before in images else []) + [A] + ([B] if B is not None else [])
            moves = motion([m.rate for m in maps], [(m.t - a).total_seconds() / 3600 for m in maps], 1.0) if len(maps) > 1 else None
            use = {x for x in there if a <= x <= (b or todo[-1])} if a in there else set()
            scans = {x: s for x in sorted(use) if (s := eradar.scan_uk(x)) is not None}
            for t in todo:
                write(name_of(t, a, b, by_scan(t, a, b, set(scans))), *picture(t, A, B, moves, scans), a, b)
                made += 1
        except Exception as e:                                                    # one that fails holds up none of the others
            print(f'[between] {a:%H:%M}: {type(e).__name__}: {e}', flush=True)
        for t in [t for t in kept if t > a]:                                      # (the pairs come newest first: those are done with)
            del kept[t]
    left = tidy(images, now)
    return f'{made} pictures between made, {len(left)} there' + (f', {late} to come' if late else '')


if __name__ == '__main__':
    t_ = time.time()
    print(update(), f'{time.time() - t_:.0f} s')
