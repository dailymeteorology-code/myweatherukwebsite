"""Lows and Highs through an ensemble run (9 Dec 2026, at the user's request: "a full ensemble map like
showing low pressure tracks ... select a Low pressure or High Pressure and then move the timeline to see
each ensemble member and the pressure of that ensemble and the tracks").

Made from what the Chances view already keeps: every member's sea-level pressure on the wide grid's 30 km
cells (mdata/ens.py), so nothing more is downloaded. In three steps:

  1. Centres. In each member at each step a Low is the lowest pressure within ~210 km of itself with the
     pressure round it, 300 km out, 3 hPa higher on average; a High the highest within ~300 km with the
     pressure 450 km out 2.5 hPa lower on average. (The average, not every point: a Low on the flank of a
     bigger one has lower pressure on that side and is still a Low.) The field is smoothed over a cell or
     two first, and a centre is placed between cells by the curve through its neighbours. Centres over the
     Greenland ice cap are left out: pressure "at sea level" under 3 km of ice is arithmetic, not weather.
  2. Tracks. Within one member, a centre is joined to the nearest centre of the step before, looked for
     where it was heading, no further than a Low (100 km/h) or a High (65 km/h) travels in the time
     between; a centre lost for one step is picked up again at the next.
  3. Systems. The same Low in different members: tracks that keep close to each other over the steps they
     share, closer early in the run (350 km) than late (1,200 km by day 8), since that is how far apart
     an ensemble's members honestly are. Each system has every member's track, the middle (median) track,
     and how many members have it. A system that fewer than one member in five has is left out.

    python -m mdata.tracks <ensemble> <run iso>          (MDATA_GRID=eu)  -> one JSON line

writes tracks.json.gz beside the pressure frames (so it is pruned with them) and prints
{"ok": true, "systems": n, "steps": n, "seconds": s}. Each step's centres are kept there too (centres.json.gz):
a whole 15-day run of 50 members takes a minute or two the first time, then seconds as more steps arrive.
The control run (mdata/ensctl.py) is member 0 of every system that it has.

What it is not: a storm tracker of record. Sea-level pressure on 30 km cells every 6 hours finds the Lows and
Highs a pressure chart shows; small or fast features (a wave on a front, a polar low) can be missed, and two
centres circling each other can swap tracks. Systems are numbered by when they first appear.
"""
from __future__ import annotations

import gzip
import json
import math
import sys
import time
from datetime import datetime, timezone

import numpy as np

from . import models  # noqa: F401  (first: mdata.ens reads the models as it loads)
from . import ensctl
from .ens import ENSEMBLES, coarse_lonlat, frame_dir
from .ensmean import read_members
from .models import _utc

V = 2                                             # the file's version: the server asks for it by name
AREA = (-85.0, 65.0, 22.0, 86.0)                  # west, east, south, north: the Atlantic, Europe and around
ICE_CAP = (-52.0, -27.0, 62.5, 82.0)             # Greenland's interior: west, east, south, north
EDGE = 16                                         # cells from the grid's edge where a centre cannot be judged
KINDS = {
    # near: a centre is the extreme within this many cells; ring: the closed-isobar test this many cells out;
    # depth: hPa the ring must differ by; speed: km it may travel in 6 h; least: steps a track must last
    'L': dict(near=7, ring=10, depth=3.0, speed=600.0, least=3),
    'H': dict(near=10, ring=15, depth=2.5, speed=400.0, least=4),
}
MAX_SYSTEMS = {'L': 24, 'H': 12}
UK_AT = (54.5, -3.0)                              # the middle of the British Isles, for "how close does it come"

# where a centre is, in words (nearest of these)
PLACES = [
    ('Iceland', 64.9, -18.6), ('the Faroes', 62.0, -6.8), ('Shetland', 60.4, -1.2), ('northern Scotland', 58.0, -4.5),
    ('Scotland', 56.6, -4.2), ('Northern Ireland', 54.7, -6.7), ('Ireland', 53.2, -8.0), ('northern England', 54.5, -2.2),
    ('Wales', 52.3, -3.7), ('the Midlands', 52.6, -1.5), ('southern England', 51.1, -1.3), ('East Anglia', 52.5, 1.0),
    ('south-west England', 50.6, -4.2), ('the English Channel', 50.0, -1.5), ('the North Sea', 56.0, 3.0),
    ('the Irish Sea', 53.7, -5.0), ('the Celtic Sea', 50.5, -8.0), ('the Bay of Biscay', 45.5, -5.0),
    ('Rockall', 57.6, -13.7), ('the Atlantic west of Ireland', 53.0, -18.0), ('the Atlantic west of Scotland', 58.0, -17.0),
    ('the mid-Atlantic', 47.0, -32.0), ('the mid-Atlantic', 55.0, -32.0), ('the Azores', 38.5, -28.0),
    ('the Atlantic south of Iceland', 59.0, -24.0), ('the Atlantic north of the Azores', 46.0, -22.0),
    ('the Denmark Strait', 66.5, -27.0), ('southern Greenland', 60.5, -44.0), ('Greenland', 71.0, -40.0),
    ('the Labrador Sea', 58.0, -54.0), ('Newfoundland', 48.5, -56.0), ('the Atlantic east of Newfoundland', 46.0, -44.0),
    ('Nova Scotia', 45.0, -63.0), ('eastern Canada', 52.0, -70.0), ('the eastern United States', 40.0, -76.0),
    ('Bermuda', 32.3, -64.8), ('the Atlantic south-west of the Azores', 32.0, -42.0), ('Madeira', 32.7, -17.0),
    ('the Canary Islands', 28.3, -16.0), ('Portugal', 39.5, -9.5), ('Spain', 40.2, -3.7), ('Morocco', 32.0, -6.5),
    ('France', 46.8, 2.5), ('the Low Countries', 51.8, 5.0), ('Germany', 51.0, 10.3), ('Denmark', 56.0, 9.5),
    ('southern Norway', 60.5, 8.0), ('the Norwegian Sea', 67.0, 4.0), ('northern Norway', 69.5, 19.0),
    ('Sweden', 61.5, 15.5), ('Finland', 63.5, 26.5), ('the Baltic Sea', 57.5, 19.5), ('the Baltic states', 57.0, 25.0),
    ('Poland', 52.0, 19.5), ('the Alps', 46.7, 10.5), ('Italy', 42.5, 12.8), ('the western Mediterranean', 39.5, 5.0),
    ('the central Mediterranean', 36.0, 17.0), ('the Balkans', 43.5, 20.5), ('Greece', 38.8, 23.0),
    ('the eastern Mediterranean', 34.5, 30.0), ('Turkey', 39.0, 33.5), ('the Black Sea', 43.3, 34.5),
    ('Ukraine', 49.0, 31.5), ('Belarus', 53.5, 28.0), ('western Russia', 56.5, 38.0), ('northern Russia', 64.5, 42.0),
    ('the Barents Sea', 74.0, 35.0), ('Svalbard', 78.0, 17.0), ('the Greenland Sea', 75.0, -5.0),
    ('Jan Mayen', 71.0, -8.5), ('Algeria', 32.5, 3.0), ('Tunisia', 34.5, 9.5), ('Libya', 29.0, 18.0),
    ('Baffin Bay', 73.0, -65.0), ('Hudson Bay', 60.0, -84.0), ('the Arctic Ocean', 85.0, 0.0),
]


def _near(lat, lon):
    best, bd = '', 1e9
    for name, la, lo in PLACES:
        d = _km(lat, lon, la, lo)
        if d < bd:
            best, bd = name, d
    return best


def _km(lat1, lon1, lat2, lon2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 12742.0 * math.asin(min(1.0, math.sqrt(a)))


def _ring(r):
    """The cells of a square ring r cells out, as (dj, di)."""
    out = [(-r, i) for i in range(-r, r + 1)] + [(r, i) for i in range(-r, r + 1)]
    out += [(j, -r) for j in range(-r + 1, r)] + [(j, r) for j in range(-r + 1, r)]
    a = np.array(out)
    return a[:, 0], a[:, 1]


def members_at(path, in_frame):
    """One step's members as (N+1, ny, nx): row 0 the control run (all NaN when there is none), row n member n.
    The control is the members' first row (GEFS), or its own file beside them (mdata/ensctl.py).
    -> (members, the frame's head)"""
    a, head = read_members(path)
    if in_frame:
        return a, head
    c = ensctl.read(path.with_suffix('.ctl'))
    if c is None or c.shape != a.shape[1:]:
        c = np.full(a.shape[1:], np.nan, np.float32)
    return np.concatenate([c[None], a]), head


def centres(raw, smooth, kind, box, dom=None):
    """The centres of one kind in every member of one step.
    raw, smooth: (M, ny, nx) hPa, as read and smoothed (NaN rows = a member that is missing).
    -> per member a list of (y, x, hPa), y and x in cells."""
    from scipy import ndimage
    K = KINDS[kind]
    j0, j1, i0, i1 = box
    size = 2 * K['near'] + 1
    f = smooth if kind == 'L' else -smooth
    ext = ndimage.minimum_filter(f, size=(1, size, size), mode='nearest')
    hit = (f[:, j0:j1, i0:i1] == ext[:, j0:j1, i0:i1])
    hit[~np.isfinite(raw).any(axis=(1, 2))] = False     # a missing member is flat: every cell would be its own extreme
    if dom is not None:
        # an ensemble for part of the map (ICON-EU-EPS: Europe): a centre counts only where the model reaches all
        # round it, as far out as the pressure is compared; at the model's edge nothing can be told (and outside
        # it the field is flat: every cell its own extreme)
        hit &= (ndimage.minimum_filter(dom.astype(np.uint8), size=2 * K['ring'] + 1, mode='constant', cval=1) > 0)[None, j0:j1, i0:i1]
    rj, ri = _ring(K['ring'])
    out = [[] for _ in range(raw.shape[0])]
    mm, jj, ii = np.nonzero(hit)
    if not len(mm):
        return out
    jj, ii = jj + j0, ii + i0
    # the pressure all round, K['ring'] cells out, against the centre's: every candidate at once
    round_it = f[mm[:, None], jj[:, None] + rj[None, :], ii[:, None] + ri[None, :]].mean(axis=1)
    keep = (round_it - f[mm, jj, ii] >= K['depth']) & np.isfinite(raw[mm, jj, ii])
    for m, j, i in zip(mm[keep].tolist(), jj[keep].tolist(), ii[keep].tolist()):
        g = f[m]
        # between the cells: the vertex of the parabola through the centre and its neighbours, each way
        dy = dx = 0.0
        cy = g[j - 1, i] - 2 * g[j, i] + g[j + 1, i]
        cx = g[j, i - 1] - 2 * g[j, i] + g[j, i + 1]
        if cy > 1e-6:
            dy = float(np.clip(0.5 * (g[j - 1, i] - g[j + 1, i]) / cy, -0.5, 0.5))
        if cx > 1e-6:
            dx = float(np.clip(0.5 * (g[j, i - 1] - g[j, i + 1]) / cx, -0.5, 0.5))
        near = raw[m, j - 1:j + 2, i - 1:i + 2]
        out[m].append((j + dy, i + dx, float(np.nanmin(near) if kind == 'L' else np.nanmax(near))))
    return out


def link(per_step, hours, kind, cell_km):
    """One member's centres step by step -> its tracks, each a list of (step index, y, x, hPa)."""
    K = KINDS[kind]
    tracks, live = [], []                              # live: indexes into tracks still being followed
    for k, cs in enumerate(per_step):
        if cs is None:                                 # the step is missing: nothing ends, nothing begins
            continue
        pairs = []
        for t in live:
            tr = tracks[t]
            lk, ly, lx, _ = tr[-1]
            dt = hours[k] - hours[lk]
            if dt <= 0 or dt > 15:
                continue
            vy = vx = 0.0
            if len(tr) > 1:                            # where it was heading, at half its speed (centres swerve)
                pk, py, px, _ = tr[-2]
                h = max(1.0, hours[lk] - hours[pk])
                vy, vx = (ly - py) / h, (lx - px) / h
            ey, ex = ly + 0.5 * vy * dt, lx + 0.5 * vx * dt
            reach = K['speed'] * dt / 6.0 / cell_km
            for c, (y, x, _v) in enumerate(cs):
                d = math.hypot(y - ey, x - ex)
                if d <= reach:
                    pairs.append((d, t, c))
        pairs.sort()
        used_t, used_c = set(), set()
        for d, t, c in pairs:
            if t in used_t or c in used_c:
                continue
            used_t.add(t)
            used_c.add(c)
            y, x, v = cs[c]
            tracks[t].append((k, y, x, v))
        for c, (y, x, v) in enumerate(cs):
            if c not in used_c:
                tracks.append([(k, y, x, v)])
                live.append(len(tracks) - 1)
        live = [t for t in live if hours[k] - hours[tracks[t][-1][0]] <= 12]
    return [t for t in tracks if len(t) >= K['least']]


def reach_km(h):
    """How far apart the same system may be in two members, by the hours into the run."""
    return min(1200.0, 350.0 + 4.5 * h)


def _mid(v):
    v = sorted(v)
    n = len(v)
    return v[n // 2] if n % 2 else 0.5 * (v[n // 2 - 1] + v[n // 2])


def systems_of(tracks, hours, cell_km, n_members):
    """tracks: [(member, [(k, y, x, v), ...]), ...] of one kind -> the systems, each a list of track indexes."""
    order = sorted(range(len(tracks)), key=lambda i: (tracks[i][0] != 0, tracks[i][1][0][0], -len(tracks[i][1])))
    as_map = [{k: (y, x, v) for k, y, x, v in t} for _, t in tracks]
    span = [(t[0][0], t[-1][0]) for _, t in tracks]
    allowed = [reach_km(h) / cell_km for h in hours]     # in cells, by step

    class Group:
        def __init__(self):
            self.idx, self.taken = [], set()
            self.ys, self.xs = {}, {}                  # step -> every member's y (x) there
            self.path = {}                             # step -> (median y, median x)
            self.k0, self.k1 = 10 ** 9, -1

        def add(self, i, path=True):
            self.idx.append(i)
            m = tracks[i][0]
            for k, (y, x, _v) in as_map[i].items():
                self.taken.add((m, k))
                self.ys.setdefault(k, []).append(y)
                self.xs.setdefault(k, []).append(x)
            if path:
                self.settle()
            self.k0, self.k1 = min(self.k0, span[i][0]), max(self.k1, span[i][1])

        def settle(self):
            # the path is only where a fair share of the system's members have it: a few members that carry a
            # centre on for days after the rest have lost it must not lead other systems into this one
            need = max(1, int(math.ceil(0.3 * len({tracks[i][0] for i in self.idx}))))
            self.path = {k: (_mid(v), _mid(self.xs[k])) for k, v in self.ys.items() if len(v) >= need}

    def fit(i, g, path):
        """How well track i sits on a system's path: its mean distance over the steps they share, as a share of
        what is allowed there (1 = at the limit)."""
        if span[i][1] < g.k0 or span[i][0] > g.k1:
            return None
        m = tracks[i][0]
        tr = as_map[i]
        s, n = 0.0, 0
        for k, (y, x, _v) in tr.items():
            q = path.get(k)
            if q is None:
                continue
            if (m, k) in g.taken:                      # that member already has this system at this step
                return None
            d = math.hypot(y - q[0], x - q[1]) / allowed[k]
            if n == 0 and d > 2.5:                     # nowhere near where they first meet
                return None
            s += d
            n += 1
        if n < max(min(3, len(tr)), int(math.ceil(0.4 * len(tr)))):   # they must share a good part of the track
            return None
        s /= n
        return s if s <= 1.0 else None

    def place(i, into, paths=None):
        best, bs = None, None
        for n, g in enumerate(into):
            s = fit(i, g, paths[n] if paths else g.path)
            if s is not None and (bs is None or s < bs):
                best, bs = g, s
        return best

    groups = []
    for i in order:
        g = place(i, groups)
        if g is None:
            g = Group()
            groups.append(g)
        g.add(i)
    # twice more with the paths as they ended up: each track to the system it sits on best
    for _ in range(2):
        paths = [g.path for g in groups]
        fresh = [Group() for _ in groups]
        for n, g in enumerate(fresh):
            g.k0, g.k1 = groups[n].k0, groups[n].k1
        for i in order:
            g = place(i, fresh, paths + [h.path for h in fresh[len(paths):]])
            if g is None:
                g = Group()
                g.new = True
                fresh.append(g)
            g.add(i, path=getattr(g, 'new', False))
        groups = [g for g in fresh if g.idx]
        for g in groups:
            g.settle()
            g.k0 = min(span[i][0] for i in g.idx)
            g.k1 = max(span[i][1] for i in g.idx)
    # Two systems that run side by side are one: a Low with two centres makes two tracks in a member, the second
    # starts a system of its own, and other members' Lows then fall to whichever is nearer. The smaller joins the
    # larger; of a member's two centres at a step the larger system's is kept.
    groups.sort(key=lambda g: -len(g.idx))
    gone = set()
    for a in range(len(groups)):
        if a in gone:
            continue
        A = groups[a]
        for b in range(a + 1, len(groups)):
            if b in gone:
                continue
            B = groups[b]
            if B.k1 < A.k0 or B.k0 > A.k1:
                continue
            shared = [k for k in B.path if k in A.path]
            if len(shared) < min(3, len(B.path)):
                continue
            d = sum(math.hypot(A.path[k][0] - B.path[k][0], A.path[k][1] - B.path[k][1]) / allowed[k] for k in shared) / len(shared)
            if d > 0.6:
                continue
            for i in B.idx:
                if not any((tracks[i][0], k) in A.taken for k in as_map[i]):
                    A.add(i, path=False)
            A.settle()
            A.k0, A.k1 = min(span[i][0] for i in A.idx), max(span[i][1] for i in A.idx)
            gone.add(b)
    groups = [g for n, g in enumerate(groups) if n not in gone]
    least = max(4, int(math.ceil(0.2 * n_members)))
    return [g.idx for g in groups if len({tracks[i][0] for i in g.idx}) >= least]


def build(model, run):
    from scipy import ndimage
    if model not in ENSEMBLES:
        raise RuntimeError('not an ensemble')
    d = frame_dir(model, run, 'mslp')
    st = json.loads((d / 'status.json').read_text())
    hours = sorted(h for h in st.get('done', []) if (d / f'{h}.bin').exists())
    if len(hours) < 3:
        raise RuntimeError('too few steps of pressure made yet')
    lon, lat = coarse_lonlat()
    ny, nx = lat.shape
    inside = (lon >= AREA[0]) & (lon <= AREA[1]) & (lat >= AREA[2]) & (lat <= AREA[3])
    inside &= ~((lat >= ICE_CAP[2]) & (lat <= ICE_CAP[3]) & (lon >= ICE_CAP[0]) & (lon <= ICE_CAP[1]))
    jj, ii = np.nonzero(inside)
    box = (max(EDGE, int(jj.min())), min(ny - EDGE, int(jj.max()) + 1), max(EDGE, int(ii.min())), min(nx - EDGE, int(ii.max()) + 1))
    gefs = model in ensctl.IN_FRAME
    found = {'L': [], 'H': []}                         # per step: per member list of centres
    any_control = False
    n_rows, cell_km = None, 30.0
    # each step's centres are kept beside the frames (centres.json.gz), so that as a run arrives, and the tracks
    # are made again with each batch of new steps, only the new steps are worked through (a step is ~1 s)
    keep_p = d / 'centres.json.gz'
    try:
        kept = json.loads(gzip.decompress(keep_p.read_bytes()))
        if kept.get('v') != V:
            kept = {'v': V, 'steps': {}}
    except Exception:                                   # noqa: BLE001  (none yet, or cut short: made again)
        kept = {'v': V, 'steps': {}}
    fresh = 0
    for h in hours:
        f = d / f'{h}.bin'
        stamp = [f.stat().st_size, int(f.stat().st_mtime), f.with_suffix('.ctl').exists()]
        c = kept['steps'].get(str(h))
        if not c or c.get('stamp') != stamp:
            a, head = members_at(f, gefs)
            ok = np.isfinite(a)
            gone = ~ok.any(axis=(1, 2))
            s = np.where(ok, a, np.float32(1013.0))
            for _ in range(2):                          # two 3-cell means each way: about a Gaussian of 1.15 cells
                s = ndimage.uniform_filter(s, size=(1, 3, 3), mode='nearest')
            s[gone] = 1013.0                            # a missing member: flat, so nothing is found in it
            dom = ok.any(axis=0)
            dom = None if dom.all() else dom            # the whole map: nothing to keep clear of
            c = {'stamp': stamp, 'rows': int(a.shape[0]), 'k': head.get('k', 3), 'control': bool(np.isfinite(a[0]).any())}
            for kind in ('L', 'H'):
                # outside the area asked for (the box is its bounding rectangle on a curved grid), or on the ice cap
                c[kind] = [[[round(y, 2), round(x, 2), round(v, 1)] for y, x, v in m if inside[int(round(y)), int(round(x))]]
                           for m in centres(a, s, kind, box, dom)]
            kept['steps'][str(h)] = c
            fresh += 1
        cell_km = float(c['k']) * 10.0
        any_control = any_control or c['control']
        n_rows = c['rows'] if n_rows is None else max(n_rows, c['rows'])
        for kind in ('L', 'H'):
            found[kind].append(c[kind])
    if fresh:
        kept['steps'] = {k: v for k, v in kept['steps'].items() if int(k) in set(hours)}
        tmp = d / 'centres.tmp'
        tmp.write_bytes(gzip.compress(json.dumps(kept, separators=(',', ':')).encode(), 4))
        tmp.replace(keep_p)

    def lonlat_at(y, x):
        j, i = int(math.floor(y)), int(math.floor(x))
        j, i = min(max(j, 0), ny - 2), min(max(i, 0), nx - 2)
        fy, fx = y - j, x - i
        def mix(g):
            return float(g[j, i] * (1 - fy) * (1 - fx) + g[j, i + 1] * (1 - fy) * fx + g[j + 1, i] * fy * (1 - fx) + g[j + 1, i + 1] * fy * fx)
        return mix(lon), mix(lat)

    out = []
    for kind in ('L', 'H'):
        tracks = []
        for m in range(n_rows):
            per_step = [(step[m] if m < len(step) else None) for step in found[kind]]
            if not any(per_step):
                continue
            for t in link(per_step, hours, kind, cell_km):
                tracks.append((m, t))
        groups = systems_of(tracks, hours, cell_km, n_rows - (0 if any_control else 1))
        made = []
        for idx in groups:
            by_member = {}
            for i in idx:
                by_member.setdefault(tracks[i][0], []).extend(tracks[i][1])
            by_step = {}
            for m, pts in by_member.items():
                pts.sort()
                for k, y, x, v in pts:
                    by_step.setdefault(k, []).append((y, x, v))
            n = len(by_member)
            need = max(3, int(math.ceil(0.2 * n)))
            median = []
            for k in sorted(by_step):
                q = by_step[k]
                if len(q) < need:
                    continue
                y, x = _mid([c[0] for c in q]), _mid([c[1] for c in q])
                lo, la = lonlat_at(y, x)
                median.append([k, round(lo, 2), round(la, 2), round(_mid([c[2] for c in q]), 1), len(q)])
            if len(median) < 2:
                continue
            # its deepest (strongest): among the steps where at least half as many members have it as ever do, so
            # that a handful of members carrying it on, or picking it up early, do not speak for all of them
            most = max(r[4] for r in median)
            peak = (min if kind == 'L' else max)([r for r in median if r[4] >= 0.5 * most], key=lambda r: r[3])
            strength = max(4.0, (1012.0 - peak[3]) if kind == 'L' else (peak[3] - 1016.0))
            mem = {}
            for m, pts in by_member.items():
                rows = []
                for k, y, x, v in pts:
                    lo, la = lonlat_at(y, x)
                    rows.append([k, round(lo, 2), round(la, 2), round(v, 1)])
                mem[str(m)] = rows
            close = min(median, key=lambda r: _km(r[2], r[1], *UK_AT))
            uk_km = _km(close[2], close[1], *UK_AT)
            made.append({'kind': kind, 'n': n, 'near': _near(peak[2], peak[1]), 'peak': [peak[0], peak[3]],
                         'first': median[0][0], 'last': median[-1][0], 'uk': [close[0], int(round(uk_km / 10.0) * 10)],
                         'median': median, 'tracks': mem,
                         # the list is the systems most members have, that last, are strong, and come near the UK
                         '_score': n * min(len(median), 16) * strength / (1.0 + (uk_km / 1500.0) ** 2)})
        made.sort(key=lambda s: -s['_score'])
        made = made[:MAX_SYSTEMS[kind]]
        made.sort(key=lambda s: (s['first'], -s['_score']))
        for n, s in enumerate(made):
            s['id'] = f'{kind}{n + 1}'
            del s['_score']
        out += made
    return {'v': V, 'ens': model, 'run': run.isoformat(), 'steps': hours, 'members': int(n_rows - 1), 'control': bool(any_control),
            'cell_km': cell_km, 'made': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'systems': out}


def main(model, run_s):
    t0 = time.time()
    run = _utc(run_s)
    try:
        ensctl.make(model, run, 'mslp')                 # the control run's pressure, where it is its own file
    except Exception:                                   # noqa: BLE001  (the tracks are still worth having without it)
        pass
    body = build(model, run)
    d = frame_dir(model, run, 'mslp')
    tmp = d / 'tracks.tmp'
    tmp.write_bytes(gzip.compress(json.dumps(body, separators=(',', ':')).encode(), 6))
    tmp.replace(d / 'tracks.json.gz')
    return {'ok': True, 'systems': len(body['systems']), 'steps': len(body['steps']), 'seconds': round(time.time() - t0, 1)}


if __name__ == '__main__':
    try:
        print(json.dumps(main(*sys.argv[1:3])))
    except Exception as e:                              # noqa: BLE001  (the server reads the line)
        print(json.dumps({'error': str(e)[:300]}))
        sys.exit(1)
