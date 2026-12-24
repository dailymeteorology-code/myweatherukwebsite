"""All the models' voices to one forecast.

Weights: a run's or a member's weight at a lead time comes from its model's curve (config.SOURCES), less for an older run
(LAG_PENALTY per 6 h). A model that covers only part of the map counts only there, and less and less towards its edge (config
`fade`), so that no line shows where it stops: the weights are shared out anew in every cell.

Chances are the weighted share of the voices. For the chance of snow falling, a single fine-scale run is not taken at its word for
where a shower is: the chance that something falls is the share of its surroundings where it does (config `spread`), and the rule's
rain or snow is the place's own, so a valley does not take its hills' snow.

Amounts: the mean of models that differ on where a band lies smears it thin and wide. The local probability-matched mean (Ebert 2001,
within about 150 km as in Snook et al. 2019) keeps the mean's pattern and gives it the amounts of a typical voice around there: each
voice's are put in order, and the averages over the voices, rank by rank, take the places of the mean's own. (Pooling all the voices'
amounts, as is usual, would give every peak the snow of the lightest and coldest voice, also where they all agree on the place.)
Beyond three days the smear is honest, for nobody can say where the band will lie, so the plain mean gradually takes over. The amount
expected is the sum of its periods.

What lies on the ground is the middle voice's: none where fewer than half of them have any.

Drifting: the chance that the wind lifts snow of this age and cold (Li and Pomeroy 1997, from 16 stations over six winters), times
the chance that at least a centimetre lies.
"""
from __future__ import annotations

import concurrent.futures as cf
import math
from datetime import timedelta

import numba as nb
import numpy as np
from scipy import ndimage
from scipy.special import ndtr

from . import physics as F
from .config import CHANCE_CM, DAY_THRESHOLDS, ENC, LAG_PENALTY, LYING_CM, RISK_RULES, SOURCES
from .output import encode, write_frame, write_place, write_status

TILE_KM = 100.0
BINS = 2048                                    # of the mean, on the bytes' own (square root) scale
MATCHED = ((72, 1.0), (192, 0.0))              # how much of the matched mean is used, by lead time
TW_HALF = 0.3                                  # the wet bulb (C) at which half of what falls is snow, at airports
WET_BULB_LAPSE = 5.5                           # C a km


def weight(key, lead_h, lag_h):
    k = np.array(SOURCES[key]['w'], float)
    return float(np.interp(lead_h + lag_h, k[:, 0], k[:, 1])) * LAG_PENALTY ** (lag_h / 6.0)


def fading(cells, has, km):
    """How much a model counts at each cell (0 to 1): fully from `km` inside the edge of its own map, not at all where it has nothing. has:
    where it has data. None for a model that covers everything."""
    if has.all():
        return None
    g = cells.grid
    without = np.ones(g['nx'] * g['ny'], bool)
    without[cells.idx[~has]] = False
    far = ndimage.distance_transform_edt(without.reshape(g['ny'], g['nx'])).ravel()[cells.idx]
    return np.clip(far * g['dx'] / 1000.0 / km, 0, 1).astype(np.float32)


NOWHERE = np.zeros((1, 1), np.float32)         # no model fades


def whole(A):
    return np.full(A.shape[0], -1, np.int64), NOWHERE


# ── kernels ─────────────────────────────────────────────────────────────────────────────────────
# e: each voice's row in E, how much its model counts at every cell (`fading`); -1: fully everywhere
@nb.njit(parallel=True, nogil=True)
def _totals(A, w, e, E):
    V, n = A.shape
    out = np.zeros(n, np.float32)
    for b in nb.prange((n + 4095) // 4096):
        c0, c1 = b * 4096, min(n, (b + 1) * 4096)
        for v in range(V):
            for c in range(c0, c1):
                if A[v, c] != 255:
                    out[c] += w[v] * E[e[v], c] if e[v] >= 0 else w[v]
    return out


def totals(A, w, fade=None):
    """The weight there is in every cell (voices with data)."""
    return _totals(A, w, *(fade or whole(A)))


@nb.njit(parallel=True, nogil=True)
def _shares(A, w, codes, e, E):
    V, n = A.shape
    K = codes.size
    out = np.zeros((K, n), np.float32)
    for b in nb.prange((n + 4095) // 4096):
        c0, c1 = b * 4096, min(n, (b + 1) * 4096)
        tot = np.zeros(c1 - c0, np.float32)
        for v in range(V):
            for c in range(c0, c1):
                a = A[v, c]
                if a != 255:
                    q = w[v] * E[e[v], c] if e[v] >= 0 else w[v]
                    tot[c - c0] += q
                    if a:
                        for k in range(K):
                            if a >= codes[k]:
                                out[k, c] += q
        for k in range(K):
            for c in range(c0, c1):
                out[k, c] = out[k, c] / tot[c - c0] if tot[c - c0] > 0 else np.nan
    return out


def shares(A, w, codes, fade=None):
    """The weighted share of voices whose byte is at least each of `codes`, and none of those without data."""
    return _shares(A, w, codes, *(fade or whole(A)))


@nb.njit(parallel=True, nogil=True)
def _mean_of(A, w, table, e, E):
    V, n = A.shape
    out = np.zeros(n, np.float32)
    for b in nb.prange((n + 4095) // 4096):
        c0, c1 = b * 4096, min(n, (b + 1) * 4096)
        tot = np.zeros(c1 - c0, np.float32)
        for v in range(V):
            for c in range(c0, c1):
                a = A[v, c]
                if a != 255:
                    q = w[v] * E[e[v], c] if e[v] >= 0 else w[v]
                    tot[c - c0] += q
                    out[c] += q * table[a]
        for c in range(c0, c1):
            out[c] = out[c] / tot[c - c0] if tot[c - c0] > 0 else np.nan
    return out


def mean_of(A, w, table, fade=None):
    """The weighted mean of the voices' amounts."""
    return _mean_of(A, w, table, *(fade or whole(A)))


@nb.njit(parallel=True, nogil=True)
def _middle(A, w, e, E):
    V, n = A.shape
    out = np.zeros(n, np.float32)
    for b in nb.prange((n + 511) // 512):
        c0, c1 = b * 512, min(n, (b + 1) * 512)
        H = np.zeros((c1 - c0, 256), np.float32)
        for v in range(V):
            for c in range(c0, c1):
                H[c - c0, A[v, c]] += w[v] * E[e[v], c] if e[v] >= 0 else w[v]
        for c in range(c0, c1):
            h = H[c - c0]
            tot = 0.0
            for k in range(255):
                tot += h[k]
            if tot <= 0:
                out[c] = np.nan
                continue
            s = h[0]
            if s >= 0.5 * tot:
                continue
            for k in range(1, 255):
                if s + h[k] >= 0.5 * tot:
                    out[c] = k - 0.5 + (0.5 * tot - s) / h[k]
                    break
                s += h[k]
    return out


def middle(A, w, fade=None):
    """The weighted middle byte of each cell's voices, between two bytes where the half falls between them."""
    return _middle(A, w, *(fade or whole(A)))


@nb.njit(parallel=True, nogil=True)
def _typical(A, w, tot, e, E, order, start, NX, NY, HM, cells, table):
    """For each tile, the amount that takes the place of each bin of the mean: the voices' average of the same ranks, each voice's own
    amounts over the tile and its eight neighbours counted from the largest down.

    order, start: the cells tile by tile; HM: how many cells of that ground have their mean in each bin; cells: how many there are"""
    V = A.shape[0]
    T, B = HM.shape
    G = np.zeros((T, B), np.float32)
    for t in nb.prange(T):
        top = B - 1
        while top > 0 and HM[t, top] == 0.0:
            top -= 1
        if cells[t] <= 0 or top == 0:
            continue
        got, weight, h = np.zeros(B), 0.0, np.zeros(256)
        for v in range(V):
            h[:] = 0.0
            for i in range(max(t // NX - 1, 0), min(t // NX + 2, NY)):
                for j in range(max(t % NX - 1, 0), min(t % NX + 2, NX)):
                    for x in range(start[i * NX + j], start[i * NX + j + 1]):
                        c = order[x]
                        if A[v, c] != 255:
                            h[A[v, c]] += (w[v] * E[e[v], c] if e[v] >= 0 else w[v]) / tot[c]
            all_ = 0.0
            for k in range(255):
                all_ += h[k]
            if all_ <= 0.0:
                continue
            weight += all_
            k, left = 254, h[254]                        # the voice's byte reached, and what is left of its weight
            for b in range(top, 0, -1):
                need = HM[t, b] * all_ / cells[t]
                while need > 0.0 and k > 0:
                    if left > need:
                        got[b] += need * table[k]
                        left -= need
                        need = 0.0
                    else:
                        got[b] += left * table[k]
                        need -= left
                        k -= 1
                        left = h[k]
                if k == 0:
                    break
        for b in range(1, B):
            G[t, b] = got[b] * cells[t] / (HM[t, b] * weight) if HM[t, b] > 0.0 and weight > 0.0 else -1.0
        last = 0.0                                       # bins no cell is in: between their neighbours
        for b in range(1, B):
            if G[t, b] < 0.0:
                to = b
                while to < B and G[t, to] < 0.0:
                    to += 1
                hi = G[t, to] if to < B else last
                for j in range(b, to):
                    G[t, j] = last + (hi - last) * (j - b + 1) / (to - b + 1)
            last = G[t, b]
    return G


@nb.njit(parallel=True, nogil=True)
def _apply(G, cells, mean, scale, fx, fy, NX, NY):
    n = mean.size
    out = np.zeros(n, np.float32)
    B = G.shape[1]
    for c in nb.prange(n):
        if not mean[c] > 0.0:
            out[c] = mean[c]
            continue
        x = min(math.sqrt(mean[c]) * scale, B - 1.001)
        b = int(x)
        f = x - b
        i0, j0 = int(math.floor(fy[c])), int(math.floor(fx[c]))
        s = ws = 0.0
        for di in range(2):
            for dj in range(2):
                i, j = i0 + di, j0 + dj
                if i < 0 or j < 0 or i >= NY or j >= NX:
                    continue
                t = i * NX + j
                if cells[t] <= 0:
                    continue
                w = (1 - abs(fy[c] - i)) * (1 - abs(fx[c] - j))
                s += w * (G[t, b] * (1 - f) + G[t, min(b + 1, B - 1)] * f)
                ws += w
        out[c] = s / ws if ws > 1e-6 else mean[c]
    return out


class Matcher:
    """The local probability-matched mean on one map."""

    def __init__(self, cells):
        g = cells.grid
        self.t = t = max(1, int(round(TILE_KM * 1000 / g['dx'])))
        self.NX, self.NY = -(-g['nx'] // t), -(-g['ny'] // t)
        col, row = cells.idx % g['nx'], cells.idx // g['nx']
        self.tid = ((row // t) * self.NX + col // t).astype(np.int64)
        self.fx, self.fy = ((col + 0.5) / t - 0.5).astype(np.float32), ((row + 0.5) / t - 0.5).astype(np.float32)
        self.count = np.bincount(self.tid, minlength=self.NX * self.NY).astype(np.float64)
        self.order, self.start = np.argsort(self.tid, kind='stable'), np.append(0, np.cumsum(self.count)).astype(np.int64)

    def around(self, H):
        """Each tile's counts with its eight neighbours'."""
        a = H.reshape(self.NY, self.NX, -1)
        o = np.zeros((self.NY + 2, self.NX + 2, a.shape[2]))
        for i in range(3):
            for j in range(3):
                o[i:i + self.NY, j:j + self.NX] += a
        return o[1:-1, 1:-1].reshape(H.shape)

    def __call__(self, A, w, mean, hi=F.PERIOD_HI, fade=None):
        if not np.nanmax(mean, initial=0) > 0:
            return mean
        T = self.NX * self.NY
        fade = fade or whole(A)
        tot = totals(A, w, fade)
        scale = (BINS - 2) / math.sqrt(hi)
        b = np.minimum(np.sqrt(np.maximum(np.nan_to_num(mean), 0)) * scale + 0.5, BINS - 1).astype(np.int64)
        b = np.where((mean > 0) & (b == 0), 1, b)
        HM = np.bincount(self.tid * BINS + b, minlength=T * BINS).reshape(T, BINS).astype(np.float64)
        HM[:, 0] = 0
        HM = self.around(HM)
        cells = self.around(self.count[:, None])[:, 0]
        table = (np.minimum(np.arange(256) / 254.0, 1.0) ** 2 * hi).astype(np.float64)
        G = _typical(A, w, np.where(tot > 0, tot, 1).astype(np.float32), *fade, self.order, self.start, self.NX, self.NY, HM, cells, table)
        return _apply(G, cells, mean.astype(np.float32), scale, self.fx, self.fy, self.NX, self.NY)


# ── the blend ───────────────────────────────────────────────────────────────────────────────────
def single_chance(cells, d, km):
    """A single run's chances with its showers' whereabouts taken loosely: of snow falling, and of anything falling."""
    q, full = d['q'].astype(np.float32), d['full'].astype(np.float32)
    inside = np.isfinite(q)
    wet = np.where(inside, (full >= CHANCE_CM).astype(np.float32), np.nan)
    near = cells.around(wet, km)
    amount = cells.around(np.where(inside, np.where(wet > 0, full, 0), np.nan), km) / np.maximum(near, 1e-6)
    return near * F.share_reaching(q, amount, CHANCE_CM), cells.around(d['sums'][F.SUMS.index('p_wet')].astype(np.float32), km)


def risk_of(p):
    """0-4 from the chances of each amount settling in 24 hours (config.RISK_RULES); p: {cm: share}."""
    level = np.zeros(next(iter(p.values())).shape, np.uint8)
    for lv, rules in RISK_RULES:                         # highest first
        hit = np.zeros(level.shape, bool)
        for cm, least in rules:
            hit |= np.nan_to_num(p[cm]) >= least
        level = np.where((level == 0) & hit, lv, level)
    return level


RISK_CM = tuple(sorted({cm for _, rules in RISK_RULES for cm, _ in rules} | set(DAY_THRESHOLDS)))
PLACE = ('snow_expected', 'snow_chance', 'snow_risk', 'snow_lying', 'lying_chance', 'ice_chance', 'kind', 'snow_line', 't2', 'drift')
DAY_VARS = ('cm', 'p0', 'p1', 'p5', 'p10', 'risk', 'lying', 'usual')


class Drifting:
    """How ready the snow on the ground is to be blown about, carried from period to period."""

    def __init__(self, n):
        self.age = np.full(n, 48.0, np.float32)          # hours since it fell
        self.wet = np.ones(n, bool)                      # has it been above freezing since? Once wet it crusts and needs a gale
        self.first = True

    def __call__(self, hours, fresh_cm, t2, wind):
        t2 = np.nan_to_num(t2, nan=9.0)
        if self.first:                                   # what lay before the run began: dry only where it is well below freezing
            self.wet, self.first = t2 > -3.0, False
        new = np.nan_to_num(fresh_cm) >= 0.2
        self.age = np.where(new, hours / 2, self.age + hours).astype(np.float32)
        self.wet = np.where(new, t2 > 0, self.wet | (t2 > 0))
        T = np.clip(t2, -25, 0)
        mean = np.where(self.wet, 21.0, 11.2 + 0.365 * T + 0.00706 * T * T + 0.9 * np.log(np.clip(self.age, 1, 240)))
        spread = np.where(self.wet, 7.0, 4.3 + 0.145 * T + 0.00196 * T * T)
        p = ndtr((wind - mean) / spread)
        return np.where(wind >= 5, p, 0)                 # nothing moves under some 10 mph


def blend_all(cells, cycle, jobs, leads, work, out, log):
    from .run import take
    n = cells.n
    grid = cells.grid['name']
    run_iso = cycle.isoformat()
    match = Matcher(cells)
    table = F.period_table()
    codes = np.array([F.code_of(c, F.PERIOD_HI) for c in RISK_CM], np.int64)
    one = np.array([F.code_of(LYING_CM, F.LYING_HI)], np.int64)
    iS = {k: i for i, k in enumerate(F.SUMS + ('tg',))}
    series = np.full((len(PLACE), len(leads), n), 255, np.uint8)
    usual, drifting = _usual(cells), Drifting(n)
    expected, ring, day_sum = np.zeros(n, np.float32), [], np.zeros(n, np.float32)
    valid, day_names, days, written = [], [], [], {}
    pool = cf.ThreadPoolExecutor(4)
    pending = []
    faded = {}                                          # model -> (how many cells it has, how much it counts at each)

    def load(L):
        return [(j, take(work / j['name'] / f'{L}.z')) for j in jobs if L in j['have']]
    reader = cf.ThreadPoolExecutor(1)
    nxt = reader.submit(load, leads[0])
    prev = 0
    for i, L in enumerate(leads):
        got = nxt.result()
        if i + 1 < len(leads):
            nxt = reader.submit(load, leads[i + 1])
        vt = cycle + timedelta(hours=L)
        valid.append(vt.isoformat())
        if not got:
            log(f'T+{L}: no models')
            prev = L
            continue
        W, chain_w = [], []
        for j, d in got:
            w = weight(j['key'], L, d['lag'])
            chain_w.append(w * (j['members'] if SOURCES[j['key']]['kind'] == 'ens' else 1))
            W += [w / j['copies']] * (j['members'] * j['copies'])
        W = np.array(W, np.float32)
        stack = lambda k: np.concatenate([d[k] for _, d in got])                                # noqa: E731
        maps = {}

        # chances and means from the models' own sums, each model where it has data
        S = np.stack([d['sums'].astype(np.float32) for _, d in got])                            # (models, sums, cells)
        for m, (j, d) in enumerate(got):
            if 'q' in d:
                lo, hi = SOURCES[j['key']]['spread']
                km = float(np.interp(L, [0, 48], [lo, hi]))
                S[m, iS['chance']], S[m, iS['p_wet']] = single_chance(cells, d, km)
        has = np.isfinite(S[:, iS['t2']])
        here = has * np.array(chain_w, np.float32)[:, None]
        rows, row_of = [], []
        for m, (j, _) in enumerate(got):
            k = j['key']
            if k not in faded or faded[k][0] != has[m].sum():
                faded[k] = (has[m].sum(), fading(cells, has[m], SOURCES[k].get('fade', 100.0)))
            f = faded[k][1]
            row_of += [-1 if f is None else len(rows)] * (j['members'] * j['copies'])
            if f is not None:
                here[m] *= f
                rows.append(f)
        fade = np.array(row_of, np.int64), np.stack(rows) if rows else NOWHERE
        tot = here.sum(0)
        with np.errstate(invalid='ignore', divide='ignore'):
            B = {k: (np.nan_to_num(S[:, iS[k]]) * here).sum(0) / tot for k in iS}
        S = None
        maps['snow_chance'] = B['chance'] * 100
        maps['ice_chance'] = B['ice'] * 100
        maps['wet'] = B['wet']
        maps['t2'] = B['t2']
        maps['wet_bulb'] = tw = F.wet_bulb(B['t2'], F.rh_from(B['t2'], B['td2'])).astype(np.float32)
        maps['ground_t'] = B['tg']
        share = np.where(B['wet'] > 0.02, B['snow_mm'] / np.maximum(B['wet'], 1e-6), np.nan)
        maps['snow_share'] = share * 100
        maps['snow_line'] = np.clip(cells.z + (tw - TW_HALF) / WET_BULB_LAPSE * 1000, 0, 4000)
        kind = np.where(share >= 0.65, 3, np.where(share >= 0.35, 2, 1))
        kind = np.where(B['ice'] >= 0.4 * B['p_wet'], 4, kind)
        maps['kind'] = np.where(np.isfinite(tot) & (tot > 0), np.where(B['p_wet'] >= 0.35, kind, 0), np.nan)

        # amounts: fallen in the period, and settled
        a = float(np.interp(L, [x for x, _ in MATCHED], [y for _, y in MATCHED]))
        amounts = {}
        for name in ('fresh', 'settled'):
            A = stack(name)
            mean = mean_of(A, W, table, fade)
            amounts[name] = np.where(np.isfinite(mean), a * match(A, W, mean, fade=fade) + (1 - a) * mean if a > 0 else mean, np.nan)
        settled = np.nan_to_num(amounts['settled'])
        expected = expected + settled
        ring = [r for r in ring if r[0] > L - 24] + [(L, settled)]
        maps['snow_period'] = amounts['fresh']
        maps['snow_expected'] = expected
        maps['snow_24h'] = sum(x for _, x in ring)

        # risk and the chances of amounts, from every voice's last 24 hours
        p = dict(zip(RISK_CM, shares(stack('s24'), W, codes, fade)))
        maps['snow_risk'] = risk_of(p).astype(np.float32)
        maps['new_chance'] = p[1.0] * 100
        maps['agree'] = 200 * (np.maximum(p[1.0], 1 - p[1.0]) - 0.5)

        # what lies
        A = stack('lying')
        maps['lying_chance'] = shares(A, W, one, fade)[0] * 100
        maps['snow_lying'] = (middle(A, W, fade) / 254.0) ** 2 * F.LYING_HI
        A = None
        num, den = np.zeros(n, np.float32), np.zeros(n, np.float32)
        for (j, d), w in zip(got, chain_w):
            if 'wind' in d:
                x, f = d['wind'].astype(np.float32), faded[j['key']][1]
                w = w if f is None else w * f
                num += w * np.nan_to_num(x)
                den += w * np.isfinite(x)
        with np.errstate(invalid='ignore', divide='ignore'):
            wind = np.where(den > 0, num / den, np.nan)
        maps['wind'] = np.round(wind * 2) / 2
        maps['drift'] = drifting(L - prev, amounts['fresh'], maps['t2'], wind) * maps['lying_chance']
        maps['fluff'] = np.where(B['snow_mm'] >= 0.05, F.fluff(tw), np.nan)
        if usual is not None:
            maps['usual_snow'] = usual(vt)

        meta = {'model': 'frost', 'run': run_iso, 'step': L, 'valid': vt.isoformat()}
        for var, v in maps.items():
            if var == 'usual_snow' and vt.hour != 12 and L != leads[0]:
                continue                                 # one a day is enough: it changes slowly
            pending.append(pool.submit(write_frame, out / var / f'{L}.bin', cells.full(v), ENC[var], {**meta, 'var': var}, grid))
            written.setdefault(var, []).append(L)
        for k, var in enumerate(PLACE):
            series[k, i] = encode(maps[var], ENC[var])

        # each day (UTC): the sum of its periods, and the chances from every voice's own total
        day_sum = day_sum + settled
        if vt.hour == 0 or L == leads[-1]:
            q = p if 'day' not in got[0][1] else dict(zip(RISK_CM, shares(np.concatenate([d.get('day', d['s24']) for _, d in got]), W, codes, fade)))
            day_names.append(f'{(vt - timedelta(seconds=1)):%Y-%m-%d}')
            days.append(np.stack([encode(day_sum, ENC['snow_24h'])] + [np.rint(100 * np.nan_to_num(q[c])).astype(np.uint8) for c in DAY_THRESHOLDS]
                                 + [risk_of(q), encode(maps['snow_lying'], ENC['snow_lying']),
                                    np.full(n, 255, np.uint8) if usual is None else np.rint(usual(vt - timedelta(hours=12))).astype(np.uint8)]))
            day_sum = np.zeros(n, np.float32)
        for f in [f for f in pending if f.done()]:
            f.result()
            pending.remove(f)
        if i % 8 == 0 or L == leads[-1]:
            log(f"T+{L}: {len(got)} models, {len(W)} voices; most expected so far {np.nanmax(expected):.1f} cm, highest chance "
                f"{np.nanmax(maps['snow_chance']):.0f}%, risk up to {int(np.nanmax(maps['snow_risk']))}, 1 cm lying on {100 * np.nanmean(maps['snow_lying'] >= 1):.0f}%")
        prev = L
    for f in pending:
        f.result()
    for var, have in written.items():
        write_status(out / var, run_iso, var, have)
    D = np.stack(days, 1) if days else np.zeros((len(DAY_VARS), 0, n), np.uint8)
    write_place(out / '_place.bin', cells.idx, cells.grid, leads, valid, list(PLACE), series, day_names, list(DAY_VARS), D)
    return day_names, written


def _usual(cells):
    """vt -> % of days at this time of year with snow falling at each cell (frost.usual), None until its file is made."""
    try:
        from .usual import Usual
        return Usual(cells).snow_days
    except Exception:                                   # noqa: BLE001
        return None
