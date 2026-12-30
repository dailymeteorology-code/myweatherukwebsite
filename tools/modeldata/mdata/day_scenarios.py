"""The ways a day could go, from the ensembles' members, and whether each gains or loses support (29 Dec 2026).

    python -m mdata.day_scenarios 2027-01-01 all|ecmwf_ens|aifs_ens|gefs|icon_eps [2-5]    (MDATA_GRID=eu; three scenarios unless told)

For the Graphic Studio's Scenarios graphic (server/scenarioRuns.js runs it, src/components/scenario draws it). The members are read
straight from ECMWF's, NOAA's and DWD's open data through the readers of the Chances view (mdata/ens.py, mdata/ens_icon.py), but only the few
steps the day needs, not a whole run.

How they come about (their number is the editor's to choose since 30 Dec 2026)
    Every member's sea-level pressure round the British Isles at 06, 12 and 18 UTC of the day is sorted into groups of charts that are
    alike (k-means). The members of the newest run and of the run before are sorted TOGETHER, so that a scenario means the same in both, and
    neither run has the say in what they are. A scenario's likelihood is its share of the newest run's members, each counting once. Its
    support is that share less its share of the run before, model by model the run before: the same models in both.
    What a card shows (the low, its track, snow, gusts, rain) is worked out from the newest run's members of that scenario alone.

Kept: DATA/day_scenarios/<ensemble>/<run>/<field>_<step>.npy, the members over north-west Europe; runs older than three days are cleared.
Progress goes to stderr as "P <done> <total> <what>"; the answer is one line of JSON on stdout.
"""
from __future__ import annotations

import base64
import concurrent.futures as cf
import json
import logging
import math
import os
import shutil
import sys
import threading
import time
import urllib.error
import urllib.request
import warnings
from datetime import datetime, timedelta, timezone

import numpy as np
from pyproj import Transformer
from scipy.ndimage import minimum_filter

from . import models as _models   # noqa: F401  (first: it and mdata.ens take from each other)
from . import ens_icon
from .common import DATA, DX, PROJ, X0, Y_TOP
from .ens import C, CNX, CNY, ENSEMBLES, coarse_lonlat
from .lying import NEW_CM

ORDER = ['ecmwf_ens', 'aifs_ens', 'gefs', 'icon_eps']
CACHE = DATA / 'day_scenarios'
# the part of the wide grid that is kept, metres of the map: from mid-Atlantic to Poland, from Spain to Iceland
BOX = (-1950e3, 2450e3, -1550e3, 2150e3)
_x = X0 + DX * (C * np.arange(CNX) + (C - 1) / 2)
_y = Y_TOP - DX * (C * np.arange(CNY) + (C - 1) / 2)
I0, I1 = int(np.searchsorted(_x, BOX[0])), int(np.searchsorted(_x, BOX[1]))
J0, J1 = int(np.searchsorted(-_y, -BOX[3])), int(np.searchsorted(-_y, -BOX[2]))
STEP_M = DX * C
SCALE = {'mslp': 20.0, 'gust': 10.0, 'snow': 10.0, 'rain': 10.0}
TRACK_H = range(-36, 13, 6)                         # the low is followed from a day and a half before noon to midnight after
ALIKE_H = (-6, 0, 6)                                # the charts that are compared: 06, 12 and 18 UTC
SNOW_CM = 1.0                                       # "snow" on a card: at least this much new snow in the day
UK = (53.0, -4.0)
REGIONS = {
    'n_scotland': [(57.48, -4.22), (58.44, -3.09), (58.21, -6.39), (57.15, -2.1)],
    's_scotland': [(55.86, -4.25), (55.95, -3.19), (55.07, -3.6)],
    'n_ireland': [(54.6, -5.93), (54.6, -7.3)],
    'n_england': [(53.8, -1.55), (54.98, -1.62), (54.89, -2.94), (53.48, -2.24)],
    'wales': [(51.48, -3.18), (52.41, -4.08), (53.05, -3.0), (52.24, -3.38)],
    'midlands': [(52.48, -1.89), (52.95, -1.15), (53.23, -0.54), (52.71, -2.75), (52.06, -2.72)],
    'e_england': [(52.63, 1.3), (52.2, 0.12)],
    'sw_england': [(50.37, -4.14), (50.26, -5.05), (51.45, -2.59)],
    'se_england': [(51.5, -0.12), (50.9, -1.4), (51.28, 1.08), (51.89, -0.52)],
    'ireland': [(53.35, -6.26), (51.9, -8.47), (53.27, -9.05)],
    'n_france': [(48.86, 2.35), (48.39, -4.49), (50.63, 3.06)],
    'low_countries': [(52.37, 4.9), (50.85, 4.35)],
}


# ── the members ────────────────────────────────────────────────────────────────

def tag(run):
    return f'{run:%Y%m%dT%H%MZ}'


def kept(ens, run, f, h):
    return CACHE / ens / tag(run) / f'{"lies" if f == "snow" else f}_{h}.npy'          # (its snow as it lies: another file than before 30 Dec 2026)


def save(path, a, f):
    path.parent.mkdir(parents=True, exist_ok=True)
    q = np.where(np.isfinite(a), np.clip(np.round(a * SCALE[f]), -32000, 32000), -32768).astype(np.int16)
    tmp = path.with_name(f'{path.stem}.{os.getpid()}.{threading.get_ident()}.tmp.npy')
    np.save(tmp, q)
    try:
        os.replace(tmp, path)
    except OSError:                                 # held for a moment by a scanner: the next run makes it again
        tmp.unlink(missing_ok=True)
    return load(q, f)


def load(q, f):
    return np.where(q == -32768, np.nan, q / SCALE[f]).astype(np.float32)


def prompt_get(url, tries=5, timeout=20, whole=25.0, **_):
    """A small file (DWD gives each member of ICON one of 0.4 MB), asked for again when it is not whole within `whole` seconds. A socket's own
    timeout sees only silence: on 29 Dec 2026 one file came so slowly that all four models waited ten minutes for it."""
    last = None
    for i in range(tries):
        t0 = time.monotonic()
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'}), timeout=timeout) as r:
                parts = []
                while b := r.read1(65536):
                    parts.append(b)
                    if time.monotonic() - t0 > whole:
                        raise TimeoutError(f'{sum(map(len, parts))} bytes in {whole:.0f} s')
                size, data = r.headers.get('Content-Length'), b''.join(parts)
                if size and size.isdigit() and int(size) != len(data):
                    raise OSError(f'{len(data)} of {size} bytes')
                return data
        except urllib.error.HTTPError as e:
            if e.code in (403, 404):
                raise
            last = e
            time.sleep(2 * (i + 1))
        except OSError as e:                        # a timeout is one too
            last = e
            time.sleep(0.5)
    raise RuntimeError(f'{url}: {last}')


class Members:
    """One run of one ensemble, its fields asked for by step."""

    def __init__(self, ens, run):
        self.ens, self.run, self.M = ens, run, ENSEMBLES[ens]
        self._raw, self._lock = {}, threading.Lock()

    def raw_at(self, h, p):
        """A field of the model, fetched once however many ask for it."""
        k = (h, p if isinstance(p, str) else tuple(p))
        with self._lock:
            mine = k not in self._raw
            if mine:
                self._raw[k] = cf.Future()
            fut = self._raw[k]
        if mine:
            try:
                fut.set_result(self.M.raw(self.run, h, p)[:, J0:J1, I0:I1].copy())     # the rest of the wide map let go at once: it is eight times as much
            except BaseException as e:              # noqa: BLE001  (whoever waits for it is told)
                fut.set_exception(e)
        return fut.result()

    def make(self, f, h):
        M, run = self.M, self.run
        if f == 'snow' and 'snow_24h' not in M.fields:
            # GEFS gives no snowfall: the rain and snow of each six hours that its own snow flag calls snow
            tot = 0.0
            for hh in range(h, max(0, h - 24), -6):
                tot = tot + np.where(M.field(run, hh, 'snowing', self.raw_at) >= 0.5, M.field(run, hh, 'precip_6h', self.raw_at), 0.0)
            return tot * NEW_CM
        return M.field(run, h, {'snow': 'snow_24h', 'rain': 'precip_24h'}.get(f, f), self.raw_at)

    def get(self, f, h):
        p = kept(self.ens, self.run, f, h)
        try:
            return load(np.load(p), f)
        except (OSError, ValueError):
            pass
        return save(p, np.asarray(self.make(f, h)), f)


def prune(days=3):
    if not CACHE.exists():
        return
    cut = datetime.now(timezone.utc) - timedelta(days=days)
    for d in CACHE.glob('*/*Z'):
        try:
            if datetime.strptime(d.name, '%Y%m%dT%H%MZ').replace(tzinfo=timezone.utc) < cut:
                shutil.rmtree(d, ignore_errors=True)
        except ValueError:
            continue


def two_runs(runs, noon):
    """Of the runs published so far (newest first, each with its steps), the newest that has the whole day and the one before it that has."""
    out = []
    for run, steps in runs:
        first, last = (noon - run).total_seconds() / 3600 + min(ALIKE_H), (noon - run).total_seconds() / 3600 + 12
        if first >= 0 and steps and steps[-1] >= last:
            out.append(run)
    return (out + [None, None])[:2]


# ── sorting ───────────────────────────────────────────────────────────────────

def groups(X, k=3, restarts=40, iters=80):
    """k-means with the same answer every time: the group of each row."""
    rng = np.random.default_rng(20261229)
    best = None
    xx = (X ** 2).sum(1)
    for _ in range(restarts):
        c = [X[rng.integers(len(X))]]
        for _ in range(k - 1):
            d = np.min([((X - ci) ** 2).sum(1) for ci in c], axis=0)
            c.append(X[rng.choice(len(X), p=d / d.sum())] if d.sum() > 0 else X[rng.integers(len(X))])
        c = np.array(c)
        for _ in range(iters):
            d2 = xx[:, None] - 2 * X @ c.T + (c ** 2).sum(1)[None]
            lab = np.argmin(d2, axis=1)
            nc = np.array([X[lab == j].mean(0) if (lab == j).any() else c[j] for j in range(k)])
            if np.allclose(nc, c):
                break
            c = nc
        cost = float(sum(((X[lab == j] - c[j]) ** 2).sum() for j in range(k)))
        if best is None or cost < best[0] - 1e-6:
            best = (cost, lab)
    return best[1]


def fewer(X):
    """The rows with the same distances between them, in no more numbers than there are rows: sorting them is a hundred times quicker."""
    c = X - X.mean(0)
    w, v = np.linalg.eigh(c @ c.T)
    return v * np.sqrt(np.maximum(w, 0))


def shares(counts):
    """Whole percentages that add to 100 (the largest remainders are rounded up)."""
    tot = sum(counts)
    if not tot:
        return [0 for _ in counts]
    raw = [100 * c / tot for c in counts]
    out = [math.floor(r) for r in raw]
    for i in sorted(range(len(raw)), key=lambda i: (out[i] - raw[i], i))[:100 - sum(out)]:
        out[i] += 1
    return out


# ── lows ──────────────────────────────────────────────────────────────────────

def km(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 6371 * 2 * math.asin(min(1, math.sqrt(h)))


_disk = np.hypot(*np.mgrid[-8:9, -8:9]) <= 8         # 240 km round


def lows(f, lat, lon, pmax=1018.0):
    """The lows of a chart: the lowest cell for 240 km round, placed between cells by a parabola. (lat, lon, hPa)"""
    g = np.where(np.isfinite(f), f, 1100.0)
    ny, nx = g.shape
    dips = minimum_filter(g, size=3, mode='constant', cval=1100.0)
    out = []
    for j, i in zip(*np.where((g <= dips) & (g < pmax))):
        if j < 2 or i < 2 or j >= ny - 2 or i >= nx - 2 or g[j - 1:j + 2, i - 1:i + 2].max() > 1099:
            continue                                # on the edge of the chart, or of the model
        j0, i0 = max(0, j - 8), max(0, i - 8)
        round_it = g[j0:j + 9, i0:i + 9]
        if g[j, i] > round_it[_disk[j0 - j + 8:, i0 - i + 8:][:round_it.shape[0], :round_it.shape[1]]].min():
            continue                                # another within 240 km is lower
        la, lo = float(lat[j, i]), float(lon[j, i])
        if 43.5 < la < 48.5 and 5 < lo < 17:        # the Alps: pressure brought down to sea level makes lows that are none
            continue

        def off(a, b, c):
            den = a - 2 * b + c
            return 0.0 if den <= 0 else max(-0.5, min(0.5, 0.5 * (a - c) / den))
        dj, di = off(g[j - 1, i], g[j, i], g[j + 1, i]), off(g[j, i - 1], g[j, i], g[j, i + 1])
        la += dj * (lat[j + 1, i] - lat[j - 1, i]) / 2 + di * (lat[j, i + 1] - lat[j, i - 1]) / 2
        lo += dj * (lon[j + 1, i] - lon[j - 1, i]) / 2 + di * (lon[j, i + 1] - lon[j, i - 1]) / 2
        out.append((float(la), float(lo), float(g[j, i])))
    return out


_to_map = Transformer.from_crs('EPSG:4326', PROJ, always_xy=True)
_to_ll = Transformer.from_crs(PROJ, 'EPSG:4326', always_xy=True)


def on_map(cands):
    """Lows as (x, y) in km on the map, with their pressure."""
    if not cands:
        return np.zeros((0, 3))
    a = np.array(cands)
    x, y = _to_map.transform(a[:, 1], a[:, 0])
    return np.stack([np.asarray(x) / 1e3, np.asarray(y) / 1e3, a[:, 2]], 1)


UK_XY = on_map([(*UK, 0.0)])[0, :2]
SAME_LOW = 450.0                                    # km: members' lows this near the place where most of them are, are one low


def shared_low(members, before=None, least=0.4):
    """The low that most of a scenario's members have near the British Isles, from each member's own lows (on_map) at one time. An average
    chart cannot be asked: where the members' lows lie some way apart it has none. `before`: their lows twelve hours earlier. A low that has
    come a long way since counts for more than an old one that turns on the spot: it is the one that brings the day's weather. Returns (mean place, the low of each member or None),
    or None when fewer than `least` of them share one."""
    pts = [m[i] for m in members for i in range(len(m))]
    if not pts:
        return None
    a = np.array(pts)
    weight = np.clip((1014 - a[:, 2]) / 20, 0.05, 1.6) * np.exp(-(np.hypot(a[:, 0] - UK_XY[0], a[:, 1] - UK_XY[1]) / 850) ** 2)
    if before is not None:
        came = [min((math.hypot(q[0] - b[0], q[1] - b[1]) for b in was), default=600.0) for m, was in zip(members, before) for q in m]
        weight = weight * np.clip(np.array(came) / 500, 0.2, 1.0)
    d = np.hypot(a[:, None, 0] - a[None, :, 0], a[:, None, 1] - a[None, :, 1])
    at = a[int(np.argmax((np.exp(-(d / 250) ** 2) * weight[None]).sum(1))), :2]
    for _ in range(4):                              # settle on the middle of the lows round it
        own = []
        for m in members:
            r = np.hypot(m[:, 0] - at[0], m[:, 1] - at[1]) if len(m) else np.array([])
            near = np.where(r <= SAME_LOW)[0]
            own.append(m[near[np.argmin(m[near, 2] + r[near] / 25)]] if len(near) else None)
        have = [o for o in own if o is not None]
        if not have:
            return None
        at = np.mean([o[:2] for o in have], axis=0)
    return (at, own) if len(have) >= max(1, least * len(members)) else None


def follow(by_step, start, steps):
    """One member's low from `start` through `steps` (hours, going away from 0): each time the one nearest to where it was heading."""
    pts, cur, prev, last = {}, start, None, 0
    for h in steps:
        c = by_step.get(h)
        if c is None or not len(c):
            break
        want = cur[:2] if prev is None else 2 * cur[:2] - prev[:2]
        ok = np.hypot(c[:, 0] - cur[0], c[:, 1] - cur[1]) <= 110 * abs(h - last)
        if not ok.any():
            break
        nxt = c[np.argmin(np.where(ok, np.hypot(c[:, 0] - want[0], c[:, 1] - want[1]) + 3 * np.abs(c[:, 2] - cur[2]), np.inf))]
        pts[h] = nxt
        prev, cur, last = cur, nxt, h
    return pts


def shared_track(at, paths, least=0.4):
    """The scenario's track through `at`, the low's mean place at noon: at each six hours it moves as the members' own lows do on average.
    (Averaging their places instead would bend the track wherever a member's low appears or ends.)"""
    out, hours = {0: np.asarray(at, float)}, list(TRACK_H)
    for way in (-1, 1):
        cur = out[0]
        for h in sorted((h for h in hours if h * way > 0), key=abs):
            before = h - 6 * way
            move = [p[h][:2] - p[before][:2] for p in paths if h in p and before in p]
            if len(move) < max(1, least * len(paths)):
                break
            cur = cur + np.mean(move, axis=0)
            out[h] = cur
    return [(h, out[h]) for h in sorted(out)]


# ── the answer ────────────────────────────────────────────────────────────────

def nanmean(a):
    with warnings.catch_warnings():
        warnings.simplefilter('ignore')
        return np.nanmean(a, axis=0)


def middle(a):
    """The middle one of the members at every cell: half of them have as much or more. An average would spread one member's snow over places
    where the others have none."""
    if a is None:
        return None
    with warnings.catch_warnings():
        warnings.simplefilter('ignore')
        return np.nanmedian(a, axis=0)


def small(a, k):
    """An amount in bytes, times k, 255 where there is none."""
    return None if a is None else packed(np.minimum(a, 254 / k), k, 'u1', 255)


def packed(a, k, kind, none):
    """A field as whole numbers (times k), little-endian, in base64; `none` where there is no value."""
    q = np.where(np.isfinite(a), np.round(np.nan_to_num(a) * k), none).astype(kind)
    return base64.b64encode(q.tobytes()).decode()


def sort_members(new, last, box, k=3):
    """The scenario of every member. new, last: {ensemble: (members, cells) at the compared steps}. Returns ({ens: labels}, {ens: labels})."""
    parts = [('new', e, a) for e, a in new.items()] + [('last', e, a) for e, a in last.items()]
    X = np.concatenate([a for _, _, a in parts])
    ok = np.isfinite(X).all(0) & box
    X = X[:, ok].astype(np.float64)
    X = fewer(X)
    lab = groups(X, k)
    n_new = sum(len(a) for a in new.values())
    if len(set(lab[:n_new].tolist())) < k:          # a scenario the newest run no longer has: the newest run's own then
        own = groups(X[:n_new], k)
        mid = np.array([X[:n_new][own == j].mean(0) for j in range(k)])
        lab = np.concatenate([own, np.argmin(((X[n_new:, None] - mid[None]) ** 2).sum(2), axis=1)]) if len(X) > n_new else own
    out, at = {'new': {}, 'last': {}}, 0
    for when, e, a in parts:
        out[when][e] = lab[at:at + len(a)]
        at += len(a)
    return out['new'], out['last']


def main(day, which, k=3):
    logging.disable(logging.WARNING)
    ens_icon.get = prompt_get                       # in this process only
    if hasattr(os, 'nice'):
        os.nice(10)                                 # the site's visitors come first
    noon = datetime.fromisoformat(day).replace(hour=12, tzinfo=timezone.utc)
    names = [e for e in ORDER if e in ENSEMBLES] if which == 'all' else [which]
    try:
        prune()
    except OSError:
        pass
    say_lock, prog = threading.Lock(), {'done': 0, 'total': 0}

    def say(what):
        print(f'P {prog["done"]} {prog["total"]} {what}', file=sys.stderr, flush=True)

    say('Looking for the newest runs')

    def listed(e):
        try:
            return e, two_runs(ENSEMBLES[e].runs(5), noon)
        except Exception as ex:                     # noqa: BLE001  (a source that is down: the others go on)
            print(f'{e}: {ex}', file=sys.stderr)
            return e, [None, None]
    with cf.ThreadPoolExecutor(4) as ex:
        runs = dict(ex.map(listed, names))
    left_out = [e for e in names if not runs[e][0]]
    names = [e for e in names if runs[e][0]]
    if not names:
        raise RuntimeError('No ensemble run reaches that day yet, or the day has begun')

    def hour(run, off):
        return int((noon - run).total_seconds() // 3600) + off
    jobs = []
    for e in names:
        new, last = runs[e]
        r = Members(e, new)
        jobs += [(e, 'new', r, 'mslp', off, True) for off in ALIKE_H]
        jobs += [(e, 'new', r, 'mslp', off, False) for off in TRACK_H if off not in ALIKE_H and hour(new, off) >= 0]
        jobs += [(e, 'new', r, f, 12, False) for f in ('snow', 'rain')]
        if 'gust' in r.M.fields:
            jobs += [(e, 'new', r, 'gust', off, False) for off in (-6, 0, 6, 12) if hour(new, off) > 0]
        if last:
            r = Members(e, last)
            jobs += [(e, 'last', r, 'mslp', off, True) for off in ALIKE_H]
    prog['total'] = len(jobs)
    got = {}

    def work(job):
        e, when, r, f, off, must = job
        try:
            a = r.get(f, hour(r.run, off))
        except Exception as ex:                     # noqa: BLE001
            print(f'{e} {tag(r.run)} {f} {off:+d}: {type(ex).__name__} {ex}', file=sys.stderr)
            a = None
        with say_lock:
            prog['done'] += 1
            say(ENSEMBLES[e].label)
        return (e, when, f, off), a
    with cf.ThreadPoolExecutor(3) as ex:
        got = dict(ex.map(work, jobs))

    # a run that lacks one of the compared charts takes no part
    def charts(e, when):
        a = [got.get((e, when, 'mslp', off)) for off in ALIKE_H]
        return None if any(x is None for x in a) else np.concatenate([x.reshape(len(x), -1) for x in a], axis=1)
    lon2, lat2 = (a[J0:J1, I0:I1] for a in coarse_lonlat())
    box = np.tile(((lat2 >= 45) & (lat2 <= 62) & (lon2 >= -22) & (lon2 <= 10)).ravel(), len(ALIKE_H))
    new = {e: a for e in names if (a := charts(e, 'new')) is not None}
    left_out += [e for e in names if e not in new]
    if not new:
        raise RuntimeError('The ensembles could not be read just now. Try again in a few minutes')
    last = {e: a for e in new if runs[e][1] and (a := charts(e, 'last')) is not None}
    lab, lab_last = sort_members(new, last, box, k)
    ens = [e for e in ORDER if e in new]

    count = [int(sum((lab[e] == j).sum() for e in ens)) for j in range(k)]
    order = sorted(range(k), key=lambda j: -count[j])
    pct = shares([count[j] for j in order])
    now_same = shares([int(sum((lab[e] == j).sum() for e in last)) for j in order])
    was = shares([int(sum((lab_last[e] == j).sum() for e in last)) for j in order])

    def of(j, f, off):
        """The scenario's members of the newest runs, one field at one time (None: no model has it)."""
        a = [got[(e, 'new', f, off)][lab[e] == j] for e in ens if got.get((e, 'new', f, off)) is not None]
        a = [x for x in a if len(x)]
        return np.concatenate(a) if a else None

    ll = np.stack([lat2.ravel(), lon2.ravel()], 1)
    spot = {k: [int(np.argmin((ll[:, 0] - la) ** 2 + ((ll[:, 1] - lo) * math.cos(math.radians(la))) ** 2)) for la, lo in pts] for k, pts in REGIONS.items()}

    def near(a, how):
        """A field's figure for each region: `how` over the members at each of its places, then the place that gets the most. The words of a card
        are written from these and its map from the same members, so that the two never disagree."""
        out = {}
        for k, cells in spot.items():
            v = a.reshape(len(a), -1)[:, cells]
            v = v[np.isfinite(v).all(1)]
            if len(v):
                out[k] = float(np.max(how(v)))
        return out

    cards = []
    for rank, j in enumerate(order):
        charts_of = {off: a for off in TRACK_H if (a := of(j, 'mslp', off)) is not None}
        own = {off: [on_map(lows(m, lat2, lon2)) for m in a] for off, a in charts_of.items()}
        low, track = shared_low(own[0], own.get(-12) if len(own.get(-12, [])) == len(own[0]) else None), []
        if low:
            at, mine = low
            paths = []
            for i, start in enumerate(mine):
                if start is not None:
                    of_member = {off: v[i] for off, v in own.items() if len(v) == len(mine)}
                    paths.append({0: start, **follow(of_member, start, range(-6, -37, -6)), **follow(of_member, start, (6, 12))})
            for h, (x, y) in shared_track(at, paths):
                lo, la = _to_ll.transform(x * 1e3, y * 1e3)
                track.append({'at': (noon + timedelta(hours=h)).isoformat(), 'lat': round(la, 2), 'lon': round(lo, 2)})
            now = next(i for i, p in enumerate(track) if p['at'] == noon.isoformat())
            # its depth is the middle one of the members' own lows (an average chart is flatter than any of them)
            low = {'lat': track[now]['lat'], 'lon': track[now]['lon'], 'i': now, 'p': round(float(np.median([m[2] for m in mine if m is not None]))),
                   'share': round(100 * len(paths) / len(mine))}
        mean = nanmean(charts_of[0])
        snow, rain = of(j, 'snow', 12), of(j, 'rain', 12)
        gusts = []
        for e in ens:                               # the day's strongest at every cell, member by member
            g = [a[lab[e] == j] for o in (-6, 0, 6, 12) if (a := got.get((e, 'new', 'gust', o))) is not None]
            if g and len(g[0]):
                gusts.append(np.max(g, axis=0))
        gust = np.concatenate(gusts) if gusts else None
        side = {}
        if gust is not None:
            side['gust'] = {k: round(v) for k, v in near(gust, lambda v: np.median(v, 0)).items()}
        if snow is not None:
            side['snow'] = {k: round(100 * v) for k, v in near(snow, lambda v: (v >= SNOW_CM).mean(0)).items()}
        if rain is not None:
            side['rain'] = {k: round(v) for k, v in near(rain, lambda v: np.median(v, 0)).items()}
        cards.append({
            'members': count[j], 'pct': pct[rank],
            'change': (now_same[rank] - was[rank]) if last else None, 'was': was[rank] if last else None,
            'by': {e: {'now': int((lab[e] == j).sum()), 'of': len(lab[e]), **({'was': int((lab_last[e] == j).sum()), 'wasOf': len(lab_last[e])} if e in last else {})} for e in ens},
            'low': low,
            'track': track, 'mslp': packed(mean, 10, '<i2', -32768),
            # the day's own weather in this scenario: snow in quarters of a cm, rain in halves of a mm, the strongest gust in mph
            # (snowy: in how many of a hundred of its members snow falls there, a centimetre or more)
            'amounts': {'snow': small(middle(snow), 4), 'snowy': small(None if snow is None else 100 * nanmean(np.where(np.isfinite(snow), snow >= SNOW_CM, np.nan)), 1), 'rain': small(middle(rain), 2), 'gust': small(middle(gust), 1)},
            'regions': side,
        })
    print(json.dumps({
        'v': 3, 'day': day, 'which': which, 'made': datetime.now(timezone.utc).isoformat(timespec='seconds'),
        'members': sum(count),
        'models': [{'id': e, 'label': ENSEMBLES[e].label, 'members': len(lab[e]), 'run': runs[e][0].isoformat(),
                    'last': runs[e][1].isoformat() if e in last else None} for e in ens],
        'leftOut': [{'id': e, 'label': ENSEMBLES[e].label} for e in left_out],
        'snowCm': SNOW_CM,
        'grid': {'x0': float(_x[I0]), 'yTop': float(_y[J0]), 'dx': STEP_M, 'nx': I1 - I0, 'ny': J1 - J0},
        'scenarios': cards,
    }))


if __name__ == '__main__':
    try:
        main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else 'all', max(2, min(5, int(sys.argv[3]))) if len(sys.argv) > 3 else 3)
    except Exception as e:                          # noqa: BLE001  (told to the page in words)
        print(json.dumps({'error': str(e)}))
        sys.exit(1)
