"""TCM Hyper-Short 3: the rain of the next hours from the radar, handed over to the UKV piece by piece.

Two things are known about the next hours: where the rain is now and how it is moving (radar), and what the Met Office's
UKV makes of the day (its last four hourly runs). Neither is best everywhere: the radar carried forward knows a small
shower's place for half an hour and a wide band's for three hours; the UKV knows the wide band later on, usually a little
out of place, and a single shower's place never.

  1  Motion      every pair of the last hour's pictures is laid over the next with a coarse-to-fine least-squares fit
                 (`fit_shift`), one smooth field that fits them all.
  2  Carrying    the newest picture is carried along it, turning with the flow, and grows or fades as it has been doing.
  3  The UKV     each of its runs is fitted to the radar's last hour the same way, and moved to where the radar shows its
                 rain to be. The correction travels with the rain and wears off (`TAU_SHIFT`).
  4  Blending    all are taken apart into seven pieces by size, from under 3 km to over 96 km. Every piece is put together
                 again with its own weights for its size and lead, fitted on past rain (`hyper3_fit.json`, made by
                 tools/tcm-nova/fit3/hyper_*.py), and given back the contrast that averaging takes away.
  5  Amounts     the result keeps its pattern but takes its rates, rank for rank, from the radar's and the UKV's own
                 (`match`), so blending never washes heavy rain out, nor adds drizzle.
  6  Chances     how likely rain, heavy rain and lightning are at a place: logistic equations on how much of the ground
                 around it has them in the radar carried forward and in each UKV run, fitted on the same past rain.

Where the radar cannot see, or could not have seen what is arriving, the UKV stands in, feathered over about 25 km.
Observations and the UKV only: no other model enters Hyper-Short (tests/test_nova.py holds it to that).
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
from numba import njit, prange
from scipy import fft as sfft, ndimage

STEP = 15                                              # minutes between radar pictures
SIG = (3.0, 6.0, 12.0, 24.0, 48.0, 96.0)               # km: the pieces lie between these widths, finest first
TAU_SHIFT = 120.0                                      # minutes: how long a UKV run's correction in place lasts
GROWTH = 0.0                                           # how much of the last half hour's growth is carried on (0-1)
FOLLOW = 0.1                                           # how strongly a fine piece leans on the wider one it belongs to
FEATHER_KM = 8.0                                      # the join between what the radar saw and the UKV
EDGE_KM = (15.0, 60.0)                                # rain's motion is not read this near the edge of the radar's view, and fully from here on
FIT = json.loads((Path(__file__).with_name('hyper3_fit.json')).read_text()) if Path(__file__).with_name('hyper3_fit.json').exists() else None


# ── small tools ──────────────────────────────────────────────────────────────
def lograin(r):
    """Rain the way the eye reads it: 0 when dry, 1.4 at 0.3 mm/h, 2.4 at 1 and 4.6 at 10."""
    return np.log1p(np.clip(np.nan_to_num(r), 0, 160) * 10.0).astype(np.float32)


def unlog(z):
    return (np.expm1(np.clip(z, 0, 7.4)) / 10.0).astype(np.float32)


@njit(parallel=True, cache=True)
def _sample(a, py, px, hold, outside):
    ny, nx = a.shape
    o = np.empty(py.shape, np.float32)
    for i in prange(py.shape[0]):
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


@njit(parallel=True, cache=True)
def _sharp(a, py, px, outside):
    ny, nx = a.shape
    o = np.empty(py.shape, np.float32)
    for i in prange(py.shape[0]):
        w = np.empty((2, 4), np.float32)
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
    ny, nx = a.shape
    b = np.pad(a, ((0, -ny % f), (0, -nx % f)), mode='edge')
    return b.reshape(b.shape[0] // f, f, b.shape[1] // f, f).mean((1, 3)).astype(np.float32)


def up(a, shape, f):
    """a coarse field (cells `f` times as wide) on the fine grid, bilinear."""
    yy = np.clip((np.arange(shape[0], dtype=np.float32) + 0.5) / f - 0.5, 0, a.shape[0] - 1)
    xx = np.clip((np.arange(shape[1], dtype=np.float32) + 0.5) / f - 0.5, 0, a.shape[1] - 1)
    y0 = np.minimum(yy.astype(int), max(a.shape[0] - 2, 0))
    x0 = np.minimum(xx.astype(int), max(a.shape[1] - 2, 0))
    fy, fx = (yy - y0)[:, None], (xx - x0)[None]
    y1, x1 = np.minimum(y0 + 1, a.shape[0] - 1), np.minimum(x0 + 1, a.shape[1] - 1)
    return ((1 - fy) * ((1 - fx) * a[y0][:, x0] + fx * a[y0][:, x1]) + fy * ((1 - fx) * a[y1][:, x0] + fx * a[y1][:, x1])).astype(np.float32)


# ── how one set of pictures lies over another ────────────────────────────────
def fit_shift(A, B, levels=(32, 16, 8, 4), win_km=(120, 70, 45, 36), iters=(6, 5, 4, 3), reg=0.02, smooth_km=30, first=None, dx_km=1.5):
    """The one smooth displacement (cells: dy, dx) that best carries every picture A[i] onto B[i]. Coarse to fine; at each
    size a windowed least-squares correction (Lucas-Kanade) summed over the pairs, leaning on its surroundings where there
    is little rain to go by, and on what is further in along the edge of what can be seen: rain coming into view there looks
    like rain racing along. NaN is unseen. `first`: a first guess."""
    LA, LB = [lograin(f) for f in A], [lograin(f) for f in B]
    SA, SB = [np.isfinite(f).astype(np.float32) for f in A], [np.isfinite(f).astype(np.float32) for f in B]
    shape = LA[0].shape
    inside = ndimage.distance_transform_edt(np.pad(np.min(SA + SB, 0) > 0, 1))[1:-1, 1:-1] * dx_km
    inside = (0.01 + 0.99 * np.clip((inside - EDGE_KM[0]) / (EDGE_KM[1] - EDGE_KM[0]), 0, 1)).astype(np.float32)
    dy = dx = None
    last = levels[0]
    for lv, wk, it in zip(levels, win_km, iters):
        small = lambda a: down(ndimage.gaussian_filter(a, lv / 4), lv)
        PA, PB, QA, QB = [small(a) for a in LA], [small(a) for a in LB], [down(s, lv) for s in SA], [down(s, lv) for s in SB]
        firm = down(inside, lv)
        if dy is None:
            if first is None:
                dy, dx = np.zeros(PA[0].shape, np.float32), np.zeros(PA[0].shape, np.float32)
            else:
                dy, dx = down(first[0], lv) / lv, down(first[1], lv) / lv
        else:
            r = last / lv
            dy, dx = up(dy, PA[0].shape, r) * r, up(dx, PA[0].shape, r) * r
        sig = wk / (dx_km * lv) / 2.355
        s2 = max(sig, 1.0)
        for _ in range(it):
            M = np.zeros((5,) + PA[0].shape, np.float32)
            for a, b, qa, qb in zip(PA, PB, QA, QB):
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
        d = up(d, shape, last) * last
        out.append(up(ndimage.gaussian_filter(down(d, 4), smooth_km / dx_km / 2.355 / 4, mode='nearest'), shape, 4))
    return out[0], out[1]


def motion(past, first=None):
    """Cells moved per radar step (dy, dx), from the last hour's pictures (oldest first)."""
    return fit_shift(past[-5:-1], past[-4:], first=first)


def trajectories(dy, dx, steps, sub=3, s=4):
    """Where what arrives after 1..steps radar steps comes from: (py, px), places on today's picture (steady motion, the
    midpoint rule on every 4th cell)."""
    ny, nx = dy.shape
    yc, xc = np.mgrid[0:ny + s:s, 0:nx + s:s].astype(np.float32)
    py, px, h, out = yc.copy(), xc.copy(), 1.0 / sub, []
    at = lambda a, y, x: ndimage.map_coordinates(a, [y, x], order=1, mode='nearest')
    y, x = mesh((ny, nx))
    fine = lambda a: sample(a.astype(np.float32), y / s, x / s)
    for _ in range(steps):
        for _ in range(sub):
            my, mx = py - 0.5 * h * at(dy, py, px), px - 0.5 * h * at(dx, py, px)
            py, px = py - h * at(dy, my, mx), px - h * at(dx, my, mx)
        out.append((y + fine(py - yc), x + fine(px - xc)))
    return out


def growth(past, dy, dx, dx_km=1.5):
    """Whether the rain is growing or fading: the change of log rain per minute over the last half hour, following it,
    smoothed over 10 km."""
    y, x = mesh(past[-1].shape)
    back = sample(np.nan_to_num(past[-3]).astype(np.float32), y - 2 * dy, x - 2 * dx, 0)
    now = np.nan_to_num(past[-1])
    g = np.where((back > 0.2) | (now > 0.2), (np.log1p(now) - np.log1p(back)) / 30.0, 0.0)
    return np.clip(ndimage.gaussian_filter(g, 10 / dx_km / 2.355), -0.02, 0.02).astype(np.float32)


# ── pieces by size, and amounts ──────────────────────────────────────────────
_filters = {}


def split(z, dx_km=1.5, pad=48):
    """z as the sum of len(SIG) + 1 pieces, finest first (differences of Gaussian blurs; the edges mirrored)."""
    ny, nx = z.shape
    key = (ny, nx, pad, dx_km)
    if key not in _filters:
        Y, X = sfft.next_fast_len(ny + 2 * pad, True), sfft.next_fast_len(nx + 2 * pad, True)
        f2 = np.fft.fftfreq(Y)[:, None] ** 2 + np.fft.rfftfreq(X)[None] ** 2
        T = [np.exp(-2 * np.pi ** 2 * (s / dx_km) ** 2 * f2).astype(np.float32) for s in SIG]
        _filters[key] = (Y, X, [1 - T[0]] + [T[i] - T[i + 1] for i in range(len(T) - 1)] + [T[-1]])
    Y, X, H = _filters[key]
    P = sfft.rfft2(np.pad(z, ((pad, Y - ny - pad), (pad, X - nx - pad)), mode='symmetric'), workers=2)
    return np.stack([sfft.irfft2(P * h, s=(Y, X), workers=2)[pad:pad + ny, pad:pad + nx].astype(np.float32) for h in H])


def match(f, target_sorted):
    """f with its values replaced, rank for rank, by those of `target_sorted` (ascending, any length)."""
    v = f.ravel()
    o = np.argsort(v, kind='stable')
    q = np.empty(v.size, np.float32)
    q[o] = np.interp((np.arange(v.size) + 0.5) / v.size, (np.arange(target_sorted.size) + 0.5) / target_sorted.size, target_sorted)
    return q.reshape(f.shape)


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


# ── the forecast ─────────────────────────────────────────────────────────────
def _lead(table, leads, lead):
    """A fitted table (first axis: leads) at any lead, linear between them, held beyond its ends."""
    t = np.asarray(table, np.float32)
    x = float(np.clip(lead, leads[0], leads[-1]))
    j = int(np.clip(np.searchsorted(leads, x) - 1, 0, len(leads) - 2))
    u = (x - leads[j]) / (leads[j + 1] - leads[j])
    return t[j] * (1 - u) + t[j + 1] * u


class Forecast:
    """past: the last seven radar pictures, 15 minutes apart, oldest first (mm/h, NaN where the radar cannot see).
    runs: the UKV's newest runs, newest first, each {lead in minutes from the newest picture: mm/h}, with -60, -30 and 0
    among them so that they can be laid over the radar."""

    def __init__(self, past, runs, fit=None, dx_km=1.5, first=None, last_lead=480):
        self.fit = fit or FIT
        self.dx = dx_km
        now = past[-1]
        self.shape = now.shape
        seen = np.isfinite(now)
        self.dy, self.dx_ = motion(past, first)
        self.g = growth(past, self.dy, self.dx_, dx_km) if GROWTH else None
        self.dep = trajectories(self.dy, self.dx_, last_lead // STEP)
        self.now = lograin(now)
        km = lambda ok: ndimage.distance_transform_edt(ok) * dx_km if not ok.all() else np.full(ok.shape, 1e3)      # to the nearest place it cannot see
        near = lambda d: np.clip(d / FEATHER_KM, 0, 1).astype(np.float32)
        self.sight, self.sight_moving = near(km(seen)), near(km(np.pad(seen, 1))[1:-1, 1:-1])       # once it moves, what lies beyond the map counts too
        self.runs, self.shift, self.skill, self.kept = [], [], [], []
        for k, u in enumerate(runs):
            if all(l in u for l in (-60, -30, 0)):
                s, before, after = self._align(u, {-60: past[-5], -30: past[-3], 0: past[-1]})
                self.runs.append(u)
                self.shift.append(s)
                self.skill.append((before, after))
                self.kept.append(k)
        w = np.maximum(np.array([s[1] for s in self.skill]), 0.02) ** 2 if self.skill else np.zeros(0)
        self.wt = w / w.sum() if len(w) else w                            # in the mean of the runs, the more like the radar the more it counts
        self.reach = [max(u) for u in self.runs]

    def _align(self, u, rad):
        """How far this run's rain is from the radar's, fitted over the last hour; and how alike they are before and after."""
        rad = {l: b for l, b in rad.items() if np.isfinite(b).any()}      # (a picture may be missing)
        ok = np.logical_and.reduce([np.isfinite(b) for b in rad.values()])
        A = []
        for l, b in rad.items():
            m = np.full(self.shape, np.nan, np.float32)
            m[ok] = match(u[l][ok], np.sort(b[ok]))                      # its pattern with the radar's rates
            A.append(m)
        B = [np.where(ok, b, np.nan) for b in rad.values()]
        s = fit_shift(A, B, levels=(32, 16), win_km=(200, 120), iters=(8, 6), reg=0.1, smooth_km=100, dx_km=self.dx)
        wide = lambda a: ndimage.gaussian_filter(lograin(a), 10 / self.dx)

        def alike(p, q):
            p, q = p[ok] - p[ok].mean(), q[ok] - q[ok].mean()
            d = math.sqrt(float((p * p).mean() * (q * q).mean()))
            return float((p * q).mean() / d) if d > 0 else 0.0
        wa, wb = [wide(a) for a in A], [wide(b) for b in B]
        return s, float(np.mean([alike(a, b) for a, b in zip(wa, wb)])), float(np.mean([alike(warp(a, *s), b) for a, b in zip(wa, wb)]))

    def carried(self, a, lead, outside=0.0):
        """A field of now, carried to `lead`."""
        if lead == 0:
            return a
        py, px = self.dep[min(lead // STEP, len(self.dep)) - 1]
        return sample(np.asarray(a, np.float32), py, px, outside)

    def radar(self, lead):
        """(log rain carried forward and grown or faded, how far it can be trusted to be seen: 0-1)."""
        if not lead:
            return self.now, self.sight
        s = self.carried(self.sight_moving, lead)
        py, px = self.dep[min(lead // STEP, len(self.dep)) - 1]
        z = match(sharp(self.now, py, px), np.sort(nearest(self.now, py, px).ravel()))     # moving the picture must not wash its peaks out
        if GROWTH:
            z = lograin(unlog(z) * np.exp(GROWTH * self.carried(self.g, lead) * 30 * (1 - math.exp(-lead / 30))).clip(0.2, 4))
        return z, s

    def ukv(self, lead):
        """Each run's log rain at `lead`, moved to where the radar says it should be: [(k, field)]."""
        damp = np.float32(math.exp(-lead / TAU_SHIFT))
        at = self.fit.get('ukv_rates')                                    # its rain is a sixth too heavy: the rates the radar has as often
        out = []
        for k, (u, s) in enumerate(zip(self.runs, self.shift)):
            if lead in u:
                z = lograin(u[lead])
                if at:
                    z = np.interp(z, lograin(at[0]), lograin(at[1])).astype(np.float32)
                if damp > 0.03:
                    z = warp(z, self.carried(s[0], lead) * damp, self.carried(s[1], lead) * damp)
                out.append((k, z))
        return out

    # ── who counts for how much ──
    def lead_run(self, lead, ks):
        """The run that leads at `lead`, {run: share}: the newest, and over the last hour and a half of an hourly run the one
        that goes further takes over from it."""
        new = ks[0]
        far = max(ks, key=lambda k: (self.reach[k], -k))
        u = np.clip((lead - self.reach[new] + 90) / 90, 0, 1) if self.reach[far] > self.reach[new] else 0.0
        return {new: 1.0} if u == 0 else {far: 1.0} if u == 1 else {new: float(1 - u), far: float(u)}

    def weights(self, lead, seen=True):
        """[piece][the radar carried forward, the newest run, the mean of the runs] at `lead`, fitted on past rain. The radar is
        alone at first, and its part runs out after the last lead it was fitted at. seen=False: without the radar."""
        F = self.fit
        L = F['leads']
        a, b = F['ukv_from']
        fade = np.clip(1 - (lead - L[-1]) / (F['radar_until'] - L[-1]), 0, 1) if seen else 0.0
        come = np.clip((lead - a) / (b - a), 0, 1) if seen else 1.0
        return np.maximum(_lead(F['weights'], L, lead), 0) * np.float32([fade, come, come])

    def shares(self, W):
        """How much of each piece is the radar's (0-1), the rest the UKV's. Small showers come from one or the other, not half
        from each (`decisive`); and pieces too fine for either to know their place go with the wider ones they belong to."""
        F, out, wider = self.fit, np.zeros(len(W)), None
        for k in range(len(W) - 1, -1, -1):
            e, u, p = float(W[k, 0]), float(W[k, 1] + W[k, 2]), F['decisive'][k]
            q = e ** p / (e ** p + u ** p) if e + u > 0 else 0.0
            wider = q if wider is None else ((e + u) * q + FOLLOW * wider) / (e + u + FOLLOW)
            out[k] = wider ** 2 / (wider ** 2 + (1 - wider) ** 2) if k < F['one_run_below'] else wider
        return out

    def handover(self, k=4):
        """Hours until the radar and the UKV count the same for piece k (a band 24-48 km wide)."""
        for lead in range(15, 721, 15):
            w = self.weights(lead)[k]
            if w[0] <= w[1] + w[2]:
                return lead / 60
        return 12.0

    def trust(self, lead):
        """How alike such a forecast and the radar were at this lead on past days (the correlation of log rain, 0-1)."""
        t = self.fit.get('like')
        return round(float(np.interp(lead, self.fit['like_leads'], t)), 3) if t else None

    def rain(self, lead, detail=False):
        """The rain at `lead` minutes (a multiple of 15), mm/h."""
        F = self.fit
        z, s = self.radar(lead) if lead < F['radar_until'] else (None, None)
        runs = self.ukv(lead)
        if not runs:
            r = unlog(z) if z is not None else np.zeros(self.shape, np.float32)
            return (r, dict(radar=z, sight=s, runs=[], share=1.0)) if detail else r
        of = dict(runs)
        ks = list(of)
        new = sum(v * of[k] for k, v in self.lead_run(lead, ks).items()).astype(np.float32)
        ext = s * z + (1 - s) * new if z is not None else new
        if lead <= F['ukv_from'][0]:                                      # the radar, and the UKV only where it cannot see
            r = unlog(ext)
            r[r < 0.05] = 0
            return (r, dict(radar=z, sight=s, runs=runs, share=1.0)) if detail else r
        w = np.array([self.wt[k] * np.clip((self.reach[k] - lead + 15) / 90, 0.05, 1) for k in ks], np.float32)
        mean = sum(a * of[k] for a, k in zip(w / w.sum(), ks)).astype(np.float32)
        W = self.weights(lead, z is not None)
        E_, B_, M_ = split(ext, self.dx) if z is not None else None, split(new, self.dx), split(mean, self.dx)
        E_ = B_ if E_ is None else E_
        out = np.zeros(self.shape, np.float32)
        for k, r in enumerate(self.shares(W)):
            e, b, m = W[k]
            f = 1.0 if k < F['one_run_below'] or b + m <= 0 else b / (b + m)      # an average of runs has no small showers of its own
            x = np.float32(r) * E_[k] + np.float32(1 - r) * (np.float32(f) * B_[k] + np.float32(1 - f) * M_[k])
            if k < len(SIG):                                              # as much contrast as its ingredients have
                have = x.var()
                out += x * np.float32(math.sqrt((r * E_[k].var() + (1 - r) * B_[k].var()) / have) if have > 0 else 0)
            else:
                x *= np.float32(e + b + m)
                out += x + np.float32(r * E_[k].mean() + (1 - r) * M_[k].mean() - x.mean())
        share = float(W[3, 0] / max(W[3].sum(), 1e-6))
        r = unlog(match(out, (share * np.sort(ext.ravel()) + (1 - share) * np.sort(new.ravel())).astype(np.float32)))
        r[r < 0.05] = 0
        return (r, dict(radar=z, sight=s, runs=runs, share=share)) if detail else r
