"""TCM Hyper-Short 4: the rain of the next hours, as the radar will show it.

Two things are known about the next hours: where the rain is now and how it is moving (radar), and what the Met Office's UKV
makes of the day. Nobody can say an hour ahead where a shower a few miles across will be; what can be had is a picture with the
bands where they will be and, around them, showers of the right number, size and strength. Version 3 took its sources apart
by size, averaged the parts and sharpened the average again, which tore bands into swirls and left pale ghosts wherever the two
disagreed. Here nothing is averaged that is not plainly the same rain: a shower is the radar's until its time comes, then
it fades and the UKV's own grows in its stead.

  1  Motion       the pictures of the last hour and a half are laid over each other with a coarse-to-fine least-squares fit,
                  one smooth field that suits them all; between one and three hours ahead it passes to the motion the UKV's own rain has.
  2  Carrying     the newest picture is carried along it in one step from now, and keeps its rates.
  3  The UKV      its newest run is fitted to the radar's last hour and moved to where the radar shows its rain to be, a correction
                  that wears off (`PLACE_MEMORY`). Where it makes the rain too wide or too narrow it is drawn in or let out (`_width`).
  4  Meeting      later on, where the carried radar and the UKV plainly show the same band a little apart, each is moved towards the
                  other (`_meetings`): the radar's place counts most at first, the UKV's later.
  5  Handing over every shower has a time at which it passes from the one to the other, some an hour ahead, the last after four; wide
                  bands pass piece by piece, and where both have rain the one turns into the other without a gap.
  6  Amounts      the picture takes its rates, rank for rank, from those of the showers it is made of.
  7  The rim      near the limit of its sight the radar misses most of the rain (`SHOWS`): there a dry radar does not rule out the
                  UKV's rain, and beyond it the UKV stands alone.

The radar and the UKV are read over a wider piece of the world than the map (`margin`), so that what comes in over its edge is known.
How well it does, and what was tried and left out: docs/HYPER_SHORT.md. Observations and the UKV only: no other model enters
Hyper-Short (tests/test_nova.py holds it to that).
"""
from __future__ import annotations

import math

import numpy as np
from numba import njit
from scipy import ndimage

STEP = 15                                              # minutes between radar pictures
EDGE_KM = (15.0, 60.0)                                 # rain's motion is not read this near the edge of the radar's view, and fully from here on
OWN_MOTION = (60.0, 180.0)                             # minutes over which the rain's motion passes from the radar's to that of the UKV's rain
LEAN = 0.03                                            # where this much of the ground within some 100 km is wet, the radar's motion counts half from the start: there is little to read it from
PLACE_MEMORY, WIDTH_MEMORY = 240.0, 240.0              # minutes: how long the UKV's corrections in place and in width last
HAND_OVER, SPREAD, LIFE = 160.0, 170.0, 45.0           # minutes: when showers pass to the UKV on average, how far apart the first and the last do, how long one takes
WHOLE_KM = 60.0                                        # rain narrower than this passes as a whole
LOT_KM = 30.0                                          # wider rain passes in pieces some three times this wide
MEET_EVERY, MEET_LAST = 30, 330                        # minutes
ALIKE = (0.35, 0.65)                                   # how like each other the two must be to be moved together: from, and fully from
TOWARDS = ((0, 30, 60, 120, 180, 240, 300, 360, 480), (0, .05, .15, .42, .58, .68, .76, .83, 1.0))      # the radar's way towards the UKV's place
# how much of the rain the radar still shows, by km inside the limit of its sight (32 past cases, against the UKV: 0.17 of it in the last 10 km)
SHOWS = ((0, 5, 15, 25, 35, 45, 55, 70, 90), (0, .15, .28, .40, .51, .63, .73, .84, 1.0))
RIM_KM = 70.0                                          # the UKV's width is compared with the radar's this far inside it
EASE = 1.2                                             # by this step of log rain the correction in width wears off towards heavier rain
GRAIN = (0.07, 0.12)                                   # the finest detail (< 3 km, 3-6 km) the UKV's rain lacks, in log rain
# the UKV's rain rates and the rates the radar has as often, over the same land and hours (59 cases; the two halves of them agree)
UKV_RATES = ((0, .1, .2, .5, 1, 2, 4, 8, 16, 32, 160), (0, .05, .16, .45, .86, 1.67, 3.39, 6.75, 13.9, 28.6, 140))
# how alike such a forecast and the radar were on past days (the correlation of log rain), by minutes ahead
LIKE = ((0, 15, 30, 45, 60, 90, 120, 180, 240, 300, 360, 420, 480, 600, 720), (1.0, .825, .736, .662, .608, .520, .453, .379, .343, .332, .320, .311, .296, .286, .258))
WET = 0.1                                              # mm/h
DRY_KM, FAR_KM = 15.0, 75.0                            # one step of log rain below wet for every so many km from the nearest rain, no further than this


# ── small tools ──────────────────────────────────────────────────────────────
def lograin(r):
    return np.log1p(10.0 * np.maximum(np.nan_to_num(r), 0)).astype(np.float32)


def unlog(z):
    return (np.expm1(np.maximum(z, 0)) / 10.0).astype(np.float32)


Z0 = float(np.log1p(10 * WET))


# (none of these runs on several threads itself, and none holds Python up: run.py works out several leads side by side)
@njit(nogil=True, cache=True)
def _sample(a, py, px, hold, outside):
    ny, nx = a.shape
    o = np.empty(py.shape, np.float32)
    for i in range(py.shape[0]):
        for j in range(py.shape[1]):
            y = py[i, j]
            x = px[i, j]
            if not (0 <= y <= ny - 1 and 0 <= x <= nx - 1):
                if not hold:
                    o[i, j] = outside
                    continue
                y = min(max(y, 0.0), ny - 1.0)
                x = min(max(x, 0.0), nx - 1.0)
            y0 = min(int(y), ny - 2)
            x0 = min(int(x), nx - 2)
            fy = y - y0
            fx = x - x0
            o[i, j] = (1 - fy) * ((1 - fx) * a[y0, x0] + fx * a[y0, x0 + 1]) + fy * ((1 - fx) * a[y0 + 1, x0] + fx * a[y0 + 1, x0 + 1])
    return o


@njit(nogil=True, cache=True)
def _sharp(a, py, px, outside):
    ny, nx = a.shape
    o = np.empty(py.shape, np.float32)
    w = np.empty((2, 4), np.float32)
    for i in range(py.shape[0]):
        for j in range(py.shape[1]):
            y = py[i, j]
            x = px[i, j]
            if not (0 <= y <= ny - 1 and 0 <= x <= nx - 1):
                o[i, j] = outside
                continue
            y0 = min(int(y), ny - 2)
            x0 = min(int(x), nx - 2)
            for q, t in ((0, y - y0), (1, x - x0)):
                w[q, 0] = 0.5 * t * (t * (2 - t) - 1)
                w[q, 1] = 0.5 * (t * t * (3 * t - 5) + 2)
                w[q, 2] = 0.5 * t * (t * (4 - 3 * t) + 1)
                w[q, 3] = 0.5 * t * t * (t - 1)
            s = np.float32(0)
            lo = np.float32(1e9)
            hi = np.float32(-1e9)
            for m in range(4):
                ym = min(max(y0 - 1 + m, 0), ny - 1)
                for n in range(4):
                    v = a[ym, min(max(x0 - 1 + n, 0), nx - 1)]
                    s += w[0, m] * w[1, n] * v
                    if 0 < m < 3 and 0 < n < 3:
                        lo = min(lo, v)
                        hi = max(hi, v)
            o[i, j] = min(max(s, lo), hi)
    return o


@njit(nogil=True, cache=True)
def _near(lab):
    """How far every cell is from the nearest one with a number (cells), and that number: the exact distance, first down the columns,
    then along the rows (Felzenszwalb and Huttenlocher 2012)."""
    ny, nx = lab.shape
    far = 1e6
    up_, down_ = np.full(nx, far, np.float32), np.full(nx, far, np.float32)
    lu, ld = np.zeros(nx, np.int32), np.zeros(nx, np.int32)
    g, l = np.empty((ny, nx), np.float32), np.empty((ny, nx), np.int32)
    for i in range(ny):
        for j in range(nx):
            if lab[i, j]:
                down_[j], ld[j] = 0, lab[i, j]
            else:
                down_[j] += 1
            g[i, j], l[i, j] = down_[j], ld[j]
    for i in range(ny - 1, -1, -1):
        for j in range(nx):
            if lab[i, j]:
                up_[j], lu[j] = 0, lab[i, j]
            else:
                up_[j] += 1
            if up_[j] < g[i, j]:
                g[i, j], l[i, j] = up_[j], lu[j]
    d, o = np.full((ny, nx), np.float32(far)), np.zeros((ny, nx), np.int32)
    v, z = np.empty(nx, np.int64), np.empty(nx + 1, np.float64)
    for i in range(ny):
        k = -1
        for q in range(nx):
            if g[i, q] >= far:
                continue
            f = float(g[i, q]) ** 2 + q * q
            s = -np.inf
            while k >= 0:
                p = v[k]
                s = (f - float(g[i, p]) ** 2 - p * p) / (2.0 * (q - p))
                if s > z[k]:
                    break
                k -= 1
                s = -np.inf
            k += 1
            v[k], z[k], z[k + 1] = q, s, np.inf
        if k < 0:
            continue
        m = 0
        for q in range(nx):
            while z[m + 1] < q:
                m += 1
            p = v[m]
            d[i, q], o[i, q] = math.sqrt((q - p) ** 2 + float(g[i, p]) ** 2), l[i, p]
    return d, o


@njit(nogil=True, cache=True)
def _aim(dy, dx, m, ny, nx, b):
    """Where the cells of a map (ny, nx), which begins m cells inside the blocks (of b cells), come from, (dy, dx) away."""
    py, px = np.empty((ny, nx), np.float32), np.empty((ny, nx), np.float32)
    by, bx = dy.shape
    for i in range(ny):
        y = min(max((i + m + 0.5) / b - 0.5, 0.0), by - 1.0)
        y0 = min(int(y), by - 2)
        fy = y - y0
        for j in range(nx):
            x = min(max((j + m + 0.5) / b - 0.5, 0.0), bx - 1.0)
            x0 = min(int(x), bx - 2)
            fx = x - x0
            p, q, r, s = (1 - fy) * (1 - fx), (1 - fy) * fx, fy * (1 - fx), fy * fx
            py[i, j] = i + m + p * dy[y0, x0] + q * dy[y0, x0 + 1] + r * dy[y0 + 1, x0] + s * dy[y0 + 1, x0 + 1]
            px[i, j] = j + m + p * dx[y0, x0] + q * dx[y0, x0 + 1] + r * dx[y0 + 1, x0] + s * dx[y0 + 1, x0 + 1]
    return py, px


@njit(nogil=True, cache=True)
def _by_table(a, table, per):
    """The log rain of a (mm/h), its value looked up in a table with `per` steps to one of log rain."""
    o = np.empty(a.shape, np.float32)
    n = table.size - 1
    for i in range(a.shape[0]):
        for j in range(a.shape[1]):
            v = a[i, j]
            o[i, j] = table[min(int(math.log1p(10.0 * v) * per), n)] if v > 0 else table[0]
    return o


def distance(ok):
    """Cells from every place to the nearest where ok is True."""
    return _near(ok.astype(np.int32))[0]


def sharp(a, py, px, outside=0.0):
    """As `sample`, but with cubic weights held between the four cells round the place: showers keep their edges."""
    return _sharp(a, py, px, np.float32(outside))


def nearest(a, py, px, outside=0.0):
    y, x = np.rint(py).astype(np.int32), np.rint(px).astype(np.int32)
    ok = (y >= 0) & (y < a.shape[0]) & (x >= 0) & (x < a.shape[1])
    return np.where(ok, a[np.clip(y, 0, a.shape[0] - 1), np.clip(x, 0, a.shape[1] - 1)], np.float32(outside))


def sample(a, py, px, outside=None):
    """a at the fractional places (py, px); `outside` where they lie off the map, or the edge held when it is None."""
    return _sample(a, py, px, outside is None, np.float32(0 if outside is None else outside))


_mesh = {}


def mesh(shape):
    if shape not in _mesh:
        _mesh[shape] = tuple(np.mgrid[0:shape[0], 0:shape[1]].astype(np.float32))
    return _mesh[shape]


def warp(a, dy, dx):
    """a moved by (dy, dx) cells, its edges held."""
    y, x = mesh(a.shape)
    return sample(a, y - dy, x - dx)


def down(a, f):
    """The means of blocks of f cells."""
    ny, nx = a.shape
    if ny % f or nx % f:
        a = np.pad(a, ((0, -ny % f), (0, -nx % f)), mode='edge')
    return a.reshape(a.shape[0] // f, f, a.shape[1] // f, f).mean((1, 3), dtype=np.float32)


def up(a, shape, f):
    """A coarse field (cells `f` times as wide) on the fine grid, bilinear."""
    def along(n, m):
        t = np.clip((np.arange(n, dtype=np.float32) + 0.5) / f - 0.5, 0, m - 1)
        i = np.minimum(t.astype(int), max(m - 2, 0))
        return i, np.minimum(i + 1, m - 1), t - i
    y0, y1, fy = along(shape[0], a.shape[0])
    x0, x1, fx = along(shape[1], a.shape[1])
    b = a[:, x0] * (1 - fx) + a[:, x1] * fx
    return (b[y0] * (1 - fy)[:, None] + b[y1] * fy[:, None]).astype(np.float32)


def blur(a, cells):
    return ndimage.gaussian_filter(np.asarray(a, np.float32), cells, mode='nearest', truncate=3)


# Whatever is smooth (motions, corrections) is kept on blocks of this many cells, its numbers still in cells of the map.
B = 4


def read(c, y, x, outside=None):
    """A field on blocks at the places (y, x), given in cells; `outside` beyond its edge, or the edge held when it is None."""
    return sample(c, ((y + 0.5) / B - 0.5).astype(np.float32), ((x + 0.5) / B - 0.5).astype(np.float32), outside)


def middles(shape):
    """Where the middles of the blocks lie, in cells."""
    y, x = mesh(shape)
    return (y + 0.5) * B - 0.5, (x + 0.5) * B - 0.5


# ── how one set of pictures lies over another ────────────────────────────────
def fit_shift(P, Q, levels=(32, 16, 8, 4), win_km=(120, 70, 45, 36), iters=(6, 5, 4, 3), reg=0.02, smooth_km=30, first=None, dx_km=1.5, blocks=False):
    """The one smooth displacement (cells: dy, dx) that best carries every picture P[i] onto Q[i]. Coarse to fine; at each
    size a windowed least-squares correction (Lucas-Kanade) summed over the pairs, leaning on its surroundings where there
    is little rain to go by, and on what is further in along the edge of what can be seen: rain coming into view there looks
    like rain racing along. NaN is unseen. `first`: a first guess. blocks: give it on blocks of B cells."""
    full, f = P[0].shape, min(min(levels) // 2, 4)                        # nothing finer than half the last size is needed
    PA, QA = ([down(lograin(p), f) for p in X] for X in (P, Q))
    PS, QS = ([down(np.isfinite(p), f) for p in X] for X in (P, Q))
    dx_km, shape = dx_km * f, PA[0].shape
    inside = distance(np.pad(np.min(PS + QS, 0) < 0.99, 1, constant_values=True))[1:-1, 1:-1] * dx_km
    inside = (0.01 + 0.99 * np.clip((inside - EDGE_KM[0]) / (EDGE_KM[1] - EDGE_KM[0]), 0, 1)).astype(np.float32)
    dy = dx = None
    last = levels[0] // f
    for lv, wk, it in zip((lv // f for lv in levels), win_km, iters):
        small = lambda a: down(ndimage.gaussian_filter(a, lv / 4), lv)    # noqa: E731
        A, C, SA, SC = [small(a) for a in PA], [small(a) for a in QA], [down(s, lv) for s in PS], [down(s, lv) for s in QS]
        firm = down(inside, lv)
        if dy is None:
            dy, dx = (np.zeros(A[0].shape, np.float32),) * 2 if first is None else (down(d, f * lv) / (f * lv) for d in first)
        else:
            r = last / lv
            dy, dx = up(dy, A[0].shape, r) * r, up(dx, A[0].shape, r) * r
        sig = wk / (dx_km * lv) / 2.355
        s2 = max(sig, 1.0)
        for _ in range(it):
            M = np.zeros((5,) + A[0].shape, np.float32)
            for a, b, qa, qb in zip(A, C, SA, SC):
                m = warp(a, dy, dx)
                ok = (np.minimum(warp(qa, dy, dx), qb) > 0.9) * firm
                gy, gx = np.gradient(0.5 * (m + b))
                e = b - m
                M += ok * np.stack([gx * gx, gx * gy, gy * gy, -gx * e, -gy * e])
            xx, xy, yy, ex, ey = (ndimage.gaussian_filter(q, sig, mode='nearest') for q in M)
            tr = xx + yy
            lam = reg * float(tr.mean()) + 1e-6
            det = (xx + lam) * (yy + lam) - xy * xy
            dx = dx + np.clip(((yy + lam) * ex - xy * ey) / det, -1, 1)
            dy = dy + np.clip(((xx + lam) * ey - xy * ex) / det, -1, 1)
            c = tr / (tr + 3 * lam) + 1e-3                                # how much there is to go by
            den = ndimage.gaussian_filter(c, s2, mode='nearest')
            dx = (ndimage.gaussian_filter(dx * c, s2, mode='nearest') / den).astype(np.float32)
            dy = (ndimage.gaussian_filter(dy * c, s2, mode='nearest') / den).astype(np.float32)
        last = lv
    out = []
    for d in (dy, dx):
        d = ndimage.gaussian_filter(up(d, shape, last), smooth_km / dx_km / 2.355, mode='nearest') * (last * f)
        out.append(d if blocks and f == B else down(d, B // f) if blocks and f < B else up(d, full, f))
    return out[0], out[1]


def motion(past, dx_km=1.5):
    """Cells moved per radar step (dy, dx), on blocks, from the pictures of the last hour and a half (oldest first). Read in wide
    windows and smoothed over some 70 km: finer detail in it is no better an hour ahead, and stretches the showers out of shape."""
    return fit_shift(past[:-1], past[1:], reg=0.05, win_km=(160, 110, 80, 60), smooth_km=67, dx_km=dx_km, blocks=True)


def paths(vel, steps, shape):
    """How far away what arrives after 1..steps radar steps comes from: [(dy, dx)], on blocks. vel(s): the motion during step s (cells
    a step, on blocks), taken at the middle of the way. shape: of the blocks."""
    y, x = middles(shape)
    out, dy, dx = [], 0.0, 0.0
    for s in range(1, steps + 1):
        vy, vx = vel(s)
        my, mx = y - 0.5 * vy, x - 0.5 * vx
        by, bx = y - read(vy, my, mx), x - read(vx, my, mx)
        dy, dx = (by - y) + (read(dy, by, bx) if s > 1 else 0), (bx - x) + (read(dx, by, bx) if s > 1 else 0)
        out.append((dy, dx))
    return out


# ── rain as one number for wet and dry ground ────────────────────────────────
def latent(z, dx_km=1.5):
    """Log rain z above that of the lightest rain where it is wet; where it is dry, less the further the nearest rain is."""
    wet = z >= Z0
    return np.where(wet, z - Z0, -np.minimum(distance(wet) * dx_km, FAR_KM) / DRY_KM).astype(np.float32)


def rain_of(L):
    """The log rain of a latent."""
    return np.where(L > 0, L + Z0, 0).astype(np.float32)


def faded(L, f):
    """A shower's latent once it is f gone (0-1): weaker all over, its edge drawing in; -8 or less when none is left."""
    return np.where(L > 0, L * (1 - f) - 0.35 * f, L - 8 * f).astype(np.float32)


def widened(L, c):
    """A latent whose rain is let out (c > 0) or drawn in (c < 0): that is about its light edges, so heavier rain hardly feels it."""
    return (L + c * np.exp(-np.maximum(L, 0) / EASE)).astype(np.float32)


STEPS = np.array([-6.0, -3.5, -2.0, -1.2, -0.7, -0.35, 0.0, 0.12, 0.25, 0.4], np.float32)      # what `widened` is tried with
_l = np.linspace(-0.5, 8, 8501)
FLOOR = [float(_l[np.argmax(widened(_l, s) > 0)]) for s in STEPS]          # ... and the latent from which there is rain then


def match(f, target_sorted):
    """f with its values replaced, rank for rank, by those of `target_sorted` (ascending, any length); equal ones stay equal."""
    lo, hi = float(f.min()), float(f.max())
    if hi <= lo:
        return np.full(f.shape, target_sorted[target_sorted.size // 2], np.float32)
    q = ((f - lo) * (65535 / (hi - lo))).astype(np.int32)
    n = np.bincount(q.ravel(), minlength=65536)
    rank = (np.cumsum(n) - 0.5 * n) / f.size
    return np.interp(rank * target_sorted.size - 0.5, np.arange(target_sorted.size), target_sorted).astype(np.float32)[q]


def moved(z, py, px):
    """Log rain read at (py, px), with the rates it has there: moving a picture must not wash its peaks out."""
    return match(sharp(z, py, px), np.sort(nearest(z, py, px), axis=None))


def clean_radar(rain, prev=None, min_cells=4):
    """Without speckle: wet specks smaller than `min_cells` that had no echo within ~3 km in the picture before (a real
    small shower lasts; speckle does not)."""
    wet = np.nan_to_num(rain) > 0.2
    lab, n = ndimage.label(wet)
    if n == 0:
        return rain
    small = np.flatnonzero(ndimage.sum(wet, lab, index=np.arange(1, n + 1)) < min_cells) + 1
    if prev is not None and small.size:
        near = ndimage.binary_dilation(np.nan_to_num(prev) > 0.2, iterations=2)
        small = np.setdiff1d(small, np.unique(lab[near & wet]))
    out = rain.copy()
    out[np.isin(lab, small)] = 0.0
    return out


_rate_in = np.linspace(0, 8, 8001)
_RATES = np.interp(_rate_in, lograin(UKV_RATES[0]), lograin(UKV_RATES[1])).astype(np.float32)


# ── the forecast ─────────────────────────────────────────────────────────────
class Forecast:
    """past: the last seven radar pictures, 15 minutes apart, oldest first (mm/h, NaN where the radar cannot see).
    runs: the UKV's newest runs, newest first, each {lead in minutes from the newest picture: mm/h}, with -60, -30 and 0
    among them so that they can be laid over the radar. margin: how many cells all of these reach beyond the map on every side;
    what comes out is the map's. seed: which showers pass to the UKV first is drawn by lot; the runs of a day share theirs."""

    def __init__(self, past, runs, dx_km=1.5, margin=0, seed=0, last_lead=600):
        self.dx, self.margin, self.over = dx_km, margin, past[-1].shape   # over: all that was read, the map and its margin
        self.shape = tuple(n - 2 * margin for n in self.over)
        self.at = tuple(self.cut(a).copy() for a in mesh(self.over))      # where the map's cells lie in it
        self.past, self.now = past, lograin(past[-1])
        self._sight(np.isfinite(past[-1]))
        self.vel = motion(past, dx_km)
        self.blocks = self.vel[0].shape
        self.runs, self.shift, self.skill, self.kept = [], [], [], []
        for k, u in enumerate(runs):
            if all(l in u for l in (-60, -30, 0)):
                s, before, after = self._align(u, {-60: past[-5], -30: past[-3], 0: past[-1]})
                self.runs.append(u)
                self.shift.append(s)
                self.skill.append((before, after))
                self.kept.append(k)
        self.reach = [max(u) for u in self.runs]
        self.own = self._own_motion(self.runs[0]) if self.runs else {}
        self.vel = self._leaning(self.vel)
        self.dy, self.dx_ = (read(v, *self.at) for v in self.vel)
        self.dep = paths(self._motion_at, last_lead // STEP, self.blocks)
        self._lots(np.random.default_rng(seed))
        self.width = self._width() if self.runs else None
        self.meet = self._meetings() if self.runs else {}

    # ── what is made once ──
    def cut(self, a):
        """The map's part of a field."""
        m = self.margin
        return a[m:-m, m:-m] if m else a

    def _sight(self, seen):
        """How much of the rain the radar shows at every place (0-1): now, and once it has moved, when what lies beyond the edge of
        all that was read counts as unseen."""
        km = lambda unseen: distance(unseen) * self.dx                    # noqa: E731
        self.in_km = km(~seen)
        self.shows = np.interp(self.in_km, *SHOWS).astype(np.float32)
        rim = np.zeros([n + 2 for n in seen.shape], bool)
        rim[[0, -1]], rim[:, [0, -1]] = True, True
        self.shows_moving = np.minimum(self.shows, np.clip(km(rim)[1:-1, 1:-1] / 30, 0, 1)).astype(np.float32)

    def _lots(self, rng):
        def lot(km):
            z = up(ndimage.gaussian_filter(rng.standard_normal(self.blocks).astype(np.float32), km / self.dx / B, mode='nearest'), self.over, B)
            q = np.empty(z.size, np.float32)
            q[np.argsort(z, axis=None)] = (np.arange(z.size) + 0.5) / z.size
            return q.reshape(z.shape)
        self.lot, self.rim = lot(LOT_KM), lot(9)                             # how late a shower's turn comes; how the rim of the radar's sight is frayed
        self.grain = []
        for _ in range(4):
            z = rng.standard_normal(self.shape).astype(np.float32)
            a, b = blur(z, 3 / self.dx), blur(z, 6 / self.dx)
            self.grain.append((GRAIN[0] * (z - a) / (z - a).std() + GRAIN[1] * (a - b) / (a - b).std()).astype(np.float32))

    def _align(self, u, rad):
        """How far this run's rain is from the radar's, fitted over the last hour (on blocks); and how alike they are before and after."""
        rad = {l: b for l, b in rad.items() if np.isfinite(b).any()}      # (a picture may be missing)
        ok = np.logical_and.reduce([np.isfinite(b) for b in rad.values()])
        P = []
        for l, b in rad.items():
            m = np.full(ok.shape, np.nan, np.float32)
            m[ok] = match(u[l][ok], np.sort(b[ok]))                      # its pattern with the radar's rates
            P.append(m)
        Q = [np.where(ok, b, np.nan) for b in rad.values()]
        s = fit_shift(P, Q, levels=(32, 16), win_km=(200, 120), iters=(8, 6), reg=0.1, smooth_km=100, dx_km=self.dx, blocks=True)
        whole = down(ok, B) > 0.99

        def alike(p, q):
            p, q = p[whole] - p[whole].mean(), q[whole] - q[whole].mean()
            d = math.sqrt(float((p * p).mean() * (q * q).mean()))
            return float((p * q).mean() / d) if d > 0 else 0.0
        P, Q = ([ndimage.gaussian_filter(down(lograin(a), B), 10 / self.dx / B) for a in X] for X in (P, Q))
        return s, float(np.mean([alike(a, b) for a, b in zip(P, Q)])), float(np.mean([alike(warp(a, s[0] / B, s[1] / B), b) for a, b in zip(P, Q)]))

    def _own_motion(self, u):
        """{minutes ahead: the motion the UKV's own rain has round that time, on blocks}."""
        out = {}
        for t in (60, 120, 180, 240, 330, 420):
            ls = [l for l in range(t - 30, t + 31, STEP) if l in u]
            pairs = [(i, j) for i, j in zip(ls[:-1], ls[1:]) if j - i == STEP]
            if pairs:
                out[t] = fit_shift([u[i] for i, _ in pairs], [u[j] for _, j in pairs], levels=(32, 16), win_km=(200, 140), iters=(8, 6), reg=0.1, smooth_km=180, dx_km=self.dx, blocks=True)
        return out

    def _leaning(self, vel):
        """The radar's motion, leaning on that of the UKV's rain where there is little rain to read it from."""
        if not self.own or not LEAN:
            return vel
        wet = sum(down(np.nan_to_num(p) >= WET, B) for p in self.past[-3:]) / 3
        n = ndimage.gaussian_filter(wet, 45 / self.dx / B, mode='nearest', truncate=3)
        return tuple(((n * v + LEAN * u) / (n + LEAN)).astype(np.float32) for v, u in zip(vel, self.own[min(self.own)]))

    def _motion_at(self, s):
        """The rain's motion during radar step s from now, on blocks: the radar's own, passing to the UKV's."""
        t = (s - 0.5) * STEP
        q = np.float32(np.clip((t - OWN_MOTION[0]) / (OWN_MOTION[1] - OWN_MOTION[0]), 0, 1)) if self.own else 0
        if q == 0:
            return self.vel
        a, b, w = _between(sorted(self.own), t)
        return tuple((1 - q) * v + q * ((1 - w) * self.own[a][i] + w * self.own[b][i]) for i, v in enumerate(self.vel))

    def _width(self):
        """By how much the UKV's latent has to be raised or lowered (`widened`) for its rain to be as wide as the radar's was over the last
        hour, within some 60 km and well inside the radar's sight. On blocks."""
        wide = lambda a, km: ndimage.gaussian_filter(a, km / self.dx / B, mode='nearest', truncate=3)      # noqa: E731
        got = []
        for l, p in ((-60, self.past[-5]), (-30, self.past[-3]), (0, self.past[-1])):
            ok = np.isfinite(p) & (self.in_km > RIM_KM)
            if not ok.any():
                continue
            n = wide(down(ok, B), 60)
            share = lambda wet: wide(down(wet & ok, B), 60) / np.maximum(n, 1e-3)      # noqa: E731
            L = latent(warp(self._own_rain(l, 0), *(up(d, self.over, B) for d in self.shift[0])), self.dx)
            of, should = np.maximum.accumulate(np.stack([share(L > f) for f in FLOOR]), 0), share(np.nan_to_num(p) >= WET)
            x, y = np.log(of + 0.004), np.log(should + 0.004)
            c = np.full(self.blocks, STEPS[0], np.float32)
            for i in range(len(STEPS) - 1):
                c = np.where((y >= x[i]) & (y < x[i + 1]), STEPS[i] + (STEPS[i + 1] - STEPS[i]) * (y - x[i]) / np.maximum(x[i + 1] - x[i], 1e-6), c)
            c = np.where(y >= x[-1], STEPS[-1], c)
            c = np.where((should < 0.003) & (of[6] < 0.003), 0, c)        # dry in both
            got.append(c * np.clip((n - 0.15) / 0.5, 0, 1))
        return wide(sum(got) / len(got), 30).astype(np.float32) if got else np.zeros(self.blocks, np.float32)

    def _meetings(self):
        """{minutes ahead: (dy, dx)}: what is left to move the UKV's rain by for it to lie on the radar's, carried there; nothing where the
        two are not plainly the same rain. On blocks."""
        y, x = middles(self.blocks)
        now, shows = down(self.now, B), down(self.shows_moving, B)
        radar, ukv = {}, {}

        def pair(l):
            if l not in radar:
                dy, dx = self.dep[l // STEP - 1] if l else (0, 0)
                r = unlog(read(now, y + dy, x + dx))
                r[read(shows, y + dy, x + dx, 0.0) < 0.6] = np.nan        # only where the radar shows most of the rain
                py, px = self._place(l, 0)
                radar[l], ukv[l] = r, read(down(self._own_rain(l, 0), B), y - py, x - px)
            r, u = radar[l], ukv[l]
            ok = np.isfinite(r)
            m = np.full(r.shape, np.nan, np.float32)
            if ok.any():
                m[ok] = match(u[ok], np.sort(r[ok]))
            return m, r
        out = {}
        for l in range(MEET_EVERY, MEET_LAST + 1, MEET_EVERY):
            pairs = [pair(a) for a in (l - 30, l, l + 30) if a in self.runs[0] and a // STEP <= len(self.dep)]
            pairs = [(m, r) for m, r in pairs if np.isfinite(r).any()]
            if not pairs:
                break
            s = fit_shift([m for m, _ in pairs], [r for _, r in pairs], levels=(8, 4), win_km=(240, 160), iters=(6, 5), reg=0.1, smooth_km=130, dx_km=self.dx * B)
            like = sum(self._likeness(warp(np.nan_to_num(m), *s), r) for m, r in pairs) / len(pairs)
            sure = ndimage.gaussian_filter(np.clip((like - ALIKE[0]) / (ALIKE[1] - ALIKE[0]), 0, 1), 40 / self.dx / B, mode='nearest', truncate=3)
            out[l] = tuple((sure * d * B).astype(np.float32) for d in s)
        return out

    def _likeness(self, m, r):
        """How alike two rain maps on blocks are round every place (the correlation of log rain over 10 km, within some 150 km)."""
        g = lambda a, km: ndimage.gaussian_filter(a.astype(np.float32), km / self.dx / B, mode='nearest', truncate=3)      # noqa: E731
        ok = np.isfinite(r)
        p, q = g(lograin(m) * ok, 10), g(lograin(r) * ok, 10)
        n = np.maximum(g(ok, 60), 0.02)
        mean = lambda a: g(a * ok, 60) / n                                # noqa: E731
        mp, mq = mean(p), mean(q)
        return (mean(p * q) - mp * mq) / np.sqrt(np.maximum(mean(p * p) - mp ** 2, 0.01) * np.maximum(mean(q * q) - mq ** 2, 0.01))

    # ── the two at a lead ──
    def _from(self, d):
        """Where every cell of the map comes from, d (on blocks) away."""
        return _aim(np.asarray(d[0], np.float32), np.asarray(d[1], np.float32), self.margin, *self.shape, B)

    def motion_at(self, i, j):
        """The rain's motion now (cells a radar step: dy, dx) at places in the map's cells, which may lie beyond it."""
        y, x = (np.atleast_2d(np.asarray(a, np.float32)) + self.margin for a in (i, j))
        return tuple(read(v, y, x)[0] for v in self.vel)

    def carried(self, a, lead, outside=0.0):
        """A field of now (over all that was read), carried to `lead`; the map's part of it."""
        if lead == 0:
            return self.cut(a)
        return sample(np.asarray(a, np.float32), *self._from(self.dep[min(lead // STEP, len(self.dep)) - 1]), outside)

    def _own_rain(self, lead, k):
        """A run's log rain where it has it itself, with the rates the radar has as often: its rain is a sixth too heavy."""
        return _by_table(self.runs[k][lead], _RATES, 1000.0)

    def _place(self, lead, k):
        """How far run k's rain is moved at `lead` to where the radar says it should be (on blocks), a correction that wears off."""
        d = np.float32(math.exp(-lead / PLACE_MEMORY))
        return self.shift[k][0] * d, self.shift[k][1] * d

    def _places(self, lead):
        """How far away on the radar's picture, carried to `lead`, and on the UKV's newest run what belongs to every place is (on blocks)."""
        y, x = middles(self.blocks)
        py, px = self._place(lead, 0)
        if not self.meet or lead > MEET_LAST + 120:
            return (0 * py, 0 * px), (-py, -px)
        ts = sorted(self.meet)
        a, b, w = _between([0] + ts, lead)
        none = np.zeros(self.blocks, np.float32)
        P, Q = (self.meet.get(t, (none, none)) for t in (a, b))
        f = max(0.0, 1 - max(0, lead - ts[-1]) / 120)
        dy, dx = (np.float32(f) * ((1 - w) * p + w * q) for p, q in zip(P, Q))
        q = np.float32(np.interp(lead, *TOWARDS))
        ry, rx = y + q * dy, x + q * dx                                   # the radar's rain goes this part of the way, the UKV's the rest
        for _ in range(2):
            ry, rx = y + q * read(dy, ry, rx), x + q * read(dx, ry, rx)
        uy, ux = ry - read(dy, ry, rx), rx - read(dx, ry, rx)
        return (ry - y, rx - x), (uy - read(py, uy, ux) - y, ux - read(px, uy, ux) - x)

    def ukv(self, lead, d=None):
        """The UKV's log rain at `lead` where the radar says it should be, or None: its newest run's, and towards the end of that its next
        one's that goes further. d: how far away the newest run's rain is (`_places`)."""
        have = [k for k, u in enumerate(self.runs) if lead in u]
        if not have:
            return None

        def one(k):
            z = self._own_rain(lead, k)
            if lead > 3.5 * PLACE_MEMORY:
                return self.cut(z)
            return moved(z, *(np.clip(a, 0, n - 1.001) for a, n in zip(self._from(d if k == 0 and d is not None else [-c for c in self._place(lead, k)]), z.shape)))
        k = have[0]
        z = one(k)
        far = next((j for j in have if self.reach[j] > self.reach[k]), None)
        if far is None or lead <= self.reach[k] - 150:
            return z
        a, b = latent(z, self.dx), latent(one(far), self.dx)
        t = self.reach[k] - 75 + 100 * (self.carried(self.lot, lead, 0.5) - 0.5)
        return rain_of(self._pass_on(a, b, self.whole(a > 0, t), self.whole(b > 0, t), lead))

    def _all_runs(self, lead):
        """Each run's log rain at `lead`, moved to where the radar says it should be: [(k, field)]."""
        return [(k, sample(self._own_rain(lead, k), *self._from([-c for c in self._place(lead, k)]))) for k, u in enumerate(self.runs) if lead in u]

    # ── from the one to the other ──
    def whole(self, wet, t):
        """t (a time at every place) with one value for each shower and the ground just round it; wide rain keeps its own."""
        lab, n = ndimage.label(blur(wet, 2 / self.dx) > 0.25)
        if not n:
            return t
        k = lab.ravel()
        size = np.bincount(k, minlength=n + 1).astype(np.float32)
        mean = (np.bincount(k, t.ravel(), n + 1) / np.maximum(size, 1)).astype(np.float32)
        w = np.clip((WHOLE_KM - np.sqrt(size) * self.dx) / (WHOLE_KM * 0.5), 0, 1)
        w[0] = 0
        d, who = _near(lab.astype(np.int32))
        f = w[who] * np.clip(1 - (d * self.dx - 6) / 12, 0, 1)
        return ((1 - f) * t + f * mean[who]).astype(np.float32)

    @staticmethod
    def _pass_on(a, b, ta, tb, lead, a_gone=0.0, b_hidden=1.0):
        """The latent of rain that passes from a to b: a's showers fade round their time ta, b's grow round tb, and where both have rain
        the one turns into the other. a_gone: a's is gone by this much (0-1) in any case; b_hidden: b's is hidden by no more than this."""
        fa = np.maximum(np.clip((lead - ta) / LIFE + 0.5, 0, 1), a_gone)
        fb = np.minimum(np.clip((tb - lead) / LIFE + 0.5, 0, 1), b_hidden)
        f = np.clip((lead - 0.5 * (ta + tb)) / LIFE + 0.5, 0, 1)
        both = np.where((a > 0) & (b > 0), (1 - f) * a + f * b, -9)
        return np.maximum(np.maximum(faded(a, fa), faded(b, fb)), both).astype(np.float32)

    def handover(self):
        """Hours until as many showers are the UKV's as the radar's."""
        return HAND_OVER / 60

    def trust(self, lead):
        """How alike such a forecast and the radar were at this lead on past days (the correlation of log rain, 0-1)."""
        return round(float(np.interp(lead, *LIKE)), 3)

    # ── the picture ──
    def rain(self, lead, detail=False):
        """The rain at `lead` minutes (a multiple of 15), mm/h. detail: also what the chances are worked out from: the log rain of the
        radar carried forward, with the UKV where it cannot see (None once it counts for nothing), and of every UKV run in its place;
        and the radar's share of the picture."""
        R, U = self._places(lead) if self.runs else (None, None)
        u = self.ukv(lead, U)
        filled, share = None, 0.0
        if lead // STEP <= len(self.dep) and (u is None or lead < HAND_OVER + SPREAD / 2 + LIFE):
            z, filled, share = self._with_radar(lead, R, u)
        else:
            z = np.zeros(self.shape, np.float32) if u is None else self._grained(u, lead)
        r = unlog(z)
        r[r < 0.05] = 0
        return (r, dict(radar=filled, runs=self._all_runs(lead), share=share)) if detail else r

    def _with_radar(self, lead, R, u):
        """-> (log rain, that of the radar alone with the UKV where it cannot see, the radar's share of the ground)."""
        z, at = self.cut(self.now), lambda a, outside: self.cut(a)
        if lead:
            d = self.dep[lead // STEP - 1]
            if R is not None:
                y, x = middles(self.blocks)
                d = tuple(r + read(c, y + R[0], x + R[1]) for r, c in zip(R, d))
            my, mx = self._from(d)
            z, at = moved(self.now, my, mx), lambda a, outside: sample(a, my, mx, outside)
        if u is None:
            return z, z, 1.0
        a, b = latent(z, self.dx), latent(self._grained(u, lead), self.dx)
        width = read(self.width, *(self.at if not lead else (my, mx)))
        b = widened(b, width * np.float32(math.exp(-lead / WIDTH_MEMORY)))
        shows, rim = at(self.shows_moving if lead else self.shows, 0.0), at(self.rim, 0.5)
        hidden = np.where(shows > 0, np.clip((shows - 0.15 - 0.7 * rim) / 0.3 + 0.5, 0, 1), 0)          # the UKV's rain where the radar would have shown it
        gone = np.clip((0.05 + 0.2 * rim - shows) / 0.06 + 0.5, 0, 1) if lead else 0.0                  # the radar's own at the very rim, for a clean join
        t = HAND_OVER + SPREAD * (at(self.lot, 0.5) - 0.5)
        ta, tb = self.whole(a > 0, t), self.whole(b > 0, t)
        L = self._pass_on(a, b, ta, tb, lead, gone, hidden)
        by_radar = (lead < ta) & (hidden > 0.5)
        o = rain_of(L)
        if lead:                                                          # at first the picture is the radar's own
            k = min(lead / 60, 1.0)
            rates = np.sort(np.concatenate([rain_of(a)[by_radar], rain_of(b)[~by_radar]]))
            o = (1 - k) * o + k * match(np.where(L > 0, L + Z0, L), rates)
        return o, rain_of(np.maximum(faded(a, gone), faded(b, hidden))), float(by_radar.mean())

    def _grained(self, u, lead):
        """The UKV's rain with the finest detail that its grid leaves out, about as much as the radar has."""
        g = self.grain[lead // STEP % len(self.grain)]
        return np.where(u > 0.3, np.maximum(u + g * np.clip(u / 1.6, 0, 1), 0), u).astype(np.float32)


def _between(ts, t):
    """The two of `ts` (ascending) round t, and how far it is from the one to the other (0-1); the ends are held."""
    a, b = max([x for x in ts if x <= t] or ts[:1]), min([x for x in ts if x >= t] or ts[-1:])
    return a, b, np.float32((min(max(t, a), b) - a) / (b - a) if b > a else 0.0)
