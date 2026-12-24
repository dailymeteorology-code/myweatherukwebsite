"""From a model's coarse fields to the snow that falls, settles and lies on each cell of the real ground.

A few hundred metres of height, or one degree, decide between rain and snow, and a model sees neither exactly. Every run and member
goes through the same six steps (how each was fitted, and how well it does, is in ENGINE.md):

1. Its temperature and dew point are carried from its own smooth ground to the real one, by its own fall of temperature between the
   ground and 850 hPa (held between 3 and 9.8 C a km). Hills it smoothed away get a little more rain or snow, valleys a little less.
2. Rain or snow: two logistic equations, fitted to what 1,100 European airports reported against what the model had said 6 to 17
   hours before: its own share of snow, the wet bulb at the real ground, the air at 850 hPa, how hard it falls, how dry it is, how
   near the sea is, and whether it is over the British Isles (where the models make too much snow near freezing). There is a rule
   each for ECMWF (used for the German and Met Office global models too), GFS, the GFS ensemble and the UKV.
3. That is a chance, not a share. A run counts as several voices, from the one that turns to snow most readily to the last to do so;
   an ensemble's members share the same spread out between them. So one mild run says "perhaps" rather than all or nothing, and the
   chances over all the voices come out as the equations say.
4. Depth: falling snow has 0.7 cm to the millimetre of water at 0 C and 1 cm at -5.5 C (La Chapelle 1961). What a millimetre leaves
   on the ground was fitted to station depths: 0.4 cm at a wet bulb of 0 C, 0.6 at -1, 1 at -3 and 1.15 at -5 C and below, less in a
   thaw. That is what lies a day later, not the 10:1 of the rule of thumb. A gauge catches only part of the snow in wind, so a
   model's millimetre counts as 0.84 of a gauge's.
5. Settling and melting: fitted to 110,000 days of snow depth at 1,100 stations: the pack settles by a few per cent a day, and melts
   with the warmth of the air, the height of the sun, rain, and at first with the warmth of the ground under it. How light new snow
   is and how warm the ground is vary widely from one spot and one day to the next, so every voice has its own of both, which is
   what makes the chances of 1, 5 and 10 cm come true.
6. Freezing rain: a chance from the frost at the ground, the warm air above it and the model's own share of rain.
"""
from __future__ import annotations

import math

import numba as nb
import numpy as np
from scipy.special import ndtri

Z850 = 1450.0                                  # a typical height of 850 hPa (m)

# the rain-or-snow rules: 1, log odds of the model's own share, wet bulb, T850, log of the rain (mm in 3 h), T - Td, sea, British Isles
RULES = {
    'ifs':  ([-0.795, 0.485, -0.681, -0.184, -0.190, -0.167, -0.438, -0.773], [0.190, -0.454, 0.620, 0.234, 0.045, 0.045, 0.629, 0.516]),
    'gfs':  ([-0.969, 0.225, -0.821, -0.197, 0.249, -0.023, -0.585, -0.587], [0.348, -0.206, 0.821, 0.230, -0.390, 0.014, 0.417, 0.410]),
    'gefs': ([-0.962, 0.197, -0.831, -0.157, 0.167, -0.039, -0.541, -0.569], [0.330, -0.180, 0.788, 0.179, -0.299, 0.011, 0.383, 0.401]),
    # the UKV's was fitted at British airports, without the air above, and with the log of (mm an hour + 0.05)
    'ukv':  ([0.225, 0.112, -1.548, 0.0, 0.051, -0.016, 0.0, 0.0], [-1.403, -0.141, 1.347, 0.0, -0.272, -0.011, 0.0, 0.0]),
}
# freezing rain, where the ground is under 1.5 C: 1, log(1 - own share), frost, warmth at the ground, warmth and frost at 850 hPa, log rain
ICE = np.array([0.146, 0.461, 0.068, -2.834, -0.074, 0.351, -0.376], np.float32)
# snow on the ground
GROUND = dict(r0=0.561, r1=5.0, rmin=2.0, rmax=11.58, k0=0.068, kt=0.051, kw=0.0, m0=0.931, m1=2.857, tm=-1.571, warm=0.02, rain=6.0, wet=1.319)
SOIL_DAYS = 3.0                                # the top of the soil follows the air of about this many days
LIGHT = 0.65                                   # the spread (of the logarithm) of new snow's depth for the same water and warmth
WARMTH = 1.8                                   # the spread (C) of how warm the ground and the air on it are, from one spot of a cell to the next
HALF = 0.25                                    # how gradually one voice turns from rain to snow, in the rule's chance
MOST_FLUFF = 1.4                               # cm of falling snow a millimetre of water makes at most
GAUGE = 0.84                                   # what a gauge catches of the snow against what it catches of rain (fit/gauges.py)

PERIOD_HI, LYING_HI = 60.0, 400.0              # the byte scales of a voice's snow (square root): cm falling or settling, cm lying


def rh_from(t, td):
    """Relative humidity (%) from temperature and dew point (C), Magnus."""
    return np.clip(100.0 * np.exp(17.625 * td / (243.04 + td)) / np.exp(17.625 * t / (243.04 + t)), 1.0, 100.0)


def wet_bulb(t, rh):
    """Wet-bulb temperature (C) from temperature (C) and relative humidity (%), Stull (2011)."""
    return (t * np.arctan(0.151977 * np.sqrt(rh + 8.313659)) + np.arctan(t + rh) - np.arctan(rh - 1.676331)
            + 0.00391838 * rh ** 1.5 * np.arctan(0.023101 * rh) - 4.686035)


def phase(tw):
    """A first guess at the frozen share of precipitation from the wet bulb alone, where a model gives none of its own."""
    return np.clip((1.2 - tw) / 1.4, 0.0, 1.0)


def voices(members, copies, turn=0):
    """Each voice's three traits: where it stands between the first to turn to snow (0) and the last (1), how light its snow is (1 on
    average), and how much warmer than the forecast the ground is where it stands (C). A run's copies are spread evenly over all
    three, in another order for each `turn`; an ensemble's members share them out so that neighbours in number are not neighbours here."""
    if members == 1:
        k = np.arange(copies)
        third = (3 if copies % 3 else 1) * k + 2 * turn + turn // copies
        u, v, w = (k + 0.5) / copies, (np.mod(2 * k + turn, copies) + 0.5) / copies, (np.mod(third, copies) + 0.5) / copies
    else:
        k = np.arange(members)
        u, v, w = (np.empty(members) for _ in range(3))
        for a, by in ((u, 0.8191725134), (v, 0.6710436067), (w, 0.5497004779)):
            a[np.argsort(np.mod((k + 0.5) * by, 1.0))] = (k + 0.5) / members
    light = np.exp(LIGHT * ndtri(v))
    return u.astype(np.float32), (light / light.mean()).astype(np.float32), (WARMTH * ndtri(w)).astype(np.float32)


def rule(name):
    s, r = RULES[name]
    return np.array(s, np.float32), np.array(r, np.float32)


def sun_height(lat, lon, when, hours):
    """The sine of the sun's height (0 at night), the mean over the `hours` before `when` (UTC)."""
    la = np.radians(lat)
    doy = when.timetuple().tm_yday
    dec = math.radians(-23.44 * math.cos(2 * math.pi * (doy + 10) / 365.25))
    out = np.zeros(lat.shape, np.float32)
    n = max(1, int(round(hours / 1.5)))
    for k in range(n):
        h = when.hour + when.minute / 60.0 - hours * (k + 0.5) / n + lon / 15.0
        out += np.clip(np.sin(la) * math.sin(dec) + np.cos(la) * math.cos(dec) * np.cos(np.radians(15.0 * (h - 12.0))), 0, 1).astype(np.float32)
    return out / n


@nb.njit(nogil=True)
def _wet_bulb(t, td):
    rh = 100.0 * math.exp(17.625 * td / (243.04 + td) - 17.625 * t / (243.04 + t))
    rh = min(max(rh, 1.0), 100.0)
    return (t * math.atan(0.151977 * math.sqrt(rh + 8.313659)) + math.atan(t + rh) - math.atan(rh - 1.676331)
            + 0.00391838 * rh * math.sqrt(rh) * math.atan(0.023101 * rh) - 4.686035)


@nb.njit(nogil=True)
def _fluff(tw):
    """The depth (cm) a millimetre of water has as it comes down as snow, by the wet bulb (C): La Chapelle (1961)."""
    s = min(max(tw + 15.0, 0.0), 15.0)
    return min(100.0 / (50.0 + 1.7 * s * math.sqrt(s)), MOST_FLUFF)


def fluff(tw):
    s = np.clip(tw + 15.0, 0, 15)
    return np.minimum(100.0 / (50.0 + 1.7 * s ** 1.5), MOST_FLUFF)


@nb.njit(nogil=True)
def _sig(x):
    return 1.0 / (1.0 + math.exp(-min(max(x, -30.0), 30.0)))


@nb.njit(nogil=True)
def _ramp(q):
    """Over how much of the rule's chance a voice turns from rain to snow: less near its ends, so that no voice has snow where the
    rule rules it out, none has rain where it is certain of snow, and the voices' mean share is the rule's own."""
    return max(min(HALF, 2.0 * q, 2.0 * (1.0 - q)), 1e-4)


@nb.njit(nogil=True)
def snow_chance_of(own, tw, t8, p, hours, dry, sea, isles, cs, cr, ukv):
    """The rule: how much of what falls counts as snow (0 to 1), snow 1 and sleet a half."""
    if not own == own:
        own = min(max((1.2 - tw) / 1.4, 0.0), 1.0)
    lg = math.log((own + 0.03) / (1.03 - own))
    p3 = max(p, 0.02) * 3.0 / hours
    lp = math.log(p3 / 3.0 + 0.05) if ukv else math.log(max(p3, 0.1))
    a = cs[0] + cs[1] * lg + cs[2] * tw + cs[3] * t8 + cs[4] * lp + cs[5] * dry + cs[6] * sea + cs[7] * isles
    b = cr[0] + cr[1] * lg + cr[2] * tw + cr[3] * t8 + cr[4] * lp + cr[5] * dry + cr[6] * sea + cr[7] * isles
    return min(max(0.5 * (_sig(a) + 1.0 - _sig(b)), 0.0), 1.0)


# what `step` adds up over a model's members, one row each
SUMS = ('chance', 'ice', 'wet', 'snow_mm', 't2', 'td2', 'p_wet', 't850')


@nb.njit(parallel=True, nogil=True)
def step(P, own, t2, td2, t8, z, zc, sea, isles, cs, cr, ukv, hours, sun, u, light, warmth, copies, thr, D, W, tg, fresh, settled, lying, sums, q_out, w_out, G, ICE_):
    """One period of one model, all its members and their voices.

    P mm in the period, own 0-1 or NaN, t2 td2 t8 C (members, cells), at the model's own ground `zc`
    u, light, warmth: each voice's traits (`voices`), a member's copies together
    D (cm), W (mm of water), fresh, settled, lying (bytes): (voices, cells); D and W are carried on from period to period
    tg (cells) the top of the soil, C; sums (8, cells) are the members' means; q_out, w_out (cells): a single run's rule and what
    would fall as snow (cm), for the chance over its surroundings
    """
    M, n = P.shape
    r0, r1, rmin, rmax, k0, kt, kw, m0, m1, tm, gwarm, grain, gwet = G
    dt = hours / 24.0
    CH = 4096
    fs, fl = 254.0 / math.sqrt(PERIOD_HI), 254.0 / math.sqrt(LYING_HI)
    for b in nb.prange((n + CH - 1) // CH):
        c0, c1 = b * CH, min(n, (b + 1) * CH)
        for m in range(M):
            for c in range(c0, c1):
                p = P[m, c]
                if not p == p or not t2[m, c] == t2[m, c]:                 # outside this model
                    for v in range(m * copies, (m + 1) * copies):
                        fresh[v, c] = settled[v, c] = lying[v, c] = 255
                    for k in range(8):
                        sums[k, c] = np.nan
                    if M == 1:
                        q_out[c] = np.nan
                        w_out[c] = np.nan
                    continue
                T, Td, t85 = t2[m, c], min(td2[m, c], t2[m, c]), t8[m, c]
                dz = z[c] - zc[c]
                if t85 == t85 and zc[c] < 1100.0:
                    gam = min(max((T - t85) / max((Z850 - zc[c]) / 1000.0, 0.3), 3.0), 9.8)
                else:
                    gam = 6.0 if zc[c] >= 1100.0 else 6.5
                if not t85 == t85:
                    t85 = T - 6.5 * (Z850 - zc[c]) / 1000.0
                tf = T - gam * dz / 1000.0
                tdf = min(Td - gam * dz / 1000.0, tf)
                if z[c] > 1200.0:                                          # 850 hPa is near or under this ground
                    t85 = min(t85, tf + 1.0)
                pf = p * min(max(1.0 + 0.5 * dz / 1000.0, 0.7), 1.6)
                sums[4, c] += tf / M
                sums[5, c] += tdf / M
                sums[7, c] += t85 / M
                q = 0.0
                h = 1e-4
                tw = 0.0
                if pf >= 0.02 or M == 1:
                    tw = _wet_bulb(tf, tdf)
                    q = snow_chance_of(own[m, c] if p >= 0.05 else np.nan, tw, t85, pf, hours, tf - tdf, sea[c], isles[c], cs, cr, ukv)
                    h = _ramp(q)
                    full = pf * _fluff(tw)                                 # cm if all of it were snow
                    if M == 1:
                        q_out[c] = q
                        w_out[c] = full
                    if full >= thr:
                        sums[0, c] += min(max(q + h * (0.5 - thr / full), 0.0), 1.0) / M
                    sums[2, c] += pf / M
                    sums[3, c] += pf * q / M
                    if pf >= 0.1:
                        sums[6, c] += 1.0 / M
                        if tf < 1.5:
                            o = own[m, c]
                            if not o == o:
                                o = q
                            x = (ICE_[0] + ICE_[1] * math.log(min(max(1.0 - o, 0.01), 1.0)) + ICE_[2] * min(tf, 0.0) + ICE_[3] * max(tf, 0.0)
                                 + ICE_[4] * max(t85, 0.0) + ICE_[5] * min(t85, 0.0) + ICE_[6] * math.log(max(pf * 3.0 / hours, 0.1)))
                            sums[1, c] += _sig(x) / M
                a_degree = (m0 + m1 * sun[c]) * (1.0 + gwet * min(pf / dt, 10.0) / 10.0)              # mm a day for each degree over `tm`
                soil = gwarm * max(tg[c], 0.0)
                for v in range(m * copies, (m + 1) * copies):
                    d, w = D[v, c], W[v, c]
                    sn = pf * min(max((q - u[v]) / h + 0.5, 0.0), 1.0) if q > 0.0 else 0.0
                    if sn <= 0.0 and w <= 0.0:
                        fresh[v, c] = settled[v, c] = lying[v, c] = 0
                        continue
                    tv = tf + warmth[v]
                    down = sn * _fluff(tw) * light[v] if sn > 0.0 else 0.0
                    new = sn * min(max(r0 - r1 * (tw + warmth[v]), rmin), rmax) / 10.0 * light[v]
                    w += sn
                    d += new
                    melt = (a_degree * max(tv - tm, 0.0) + soil) * dt + grain * (pf - sn) * max(tv, 0.0) / 80.0
                    keep = max(1.0 - melt / w, 0.0) if w > 1e-6 else 0.0
                    w *= keep
                    d *= keep
                    settle = (k0 * math.exp(kt * min(tv, 0.0)) + (kw if tv > 0.0 else 0.0)) * dt
                    pack = 1.0 - settle * min(max(1.0 - (w / d if d > 1e-6 else 1.0) / 4.5, 0.0), 1.0)
                    d *= pack
                    if w < 0.05:
                        w = d = 0.0
                        keep = 0.0
                    D[v, c], W[v, c] = d, w
                    fresh[v, c] = int(min(math.sqrt(down) * fs, 254.0) + 0.5)
                    settled[v, c] = int(min(math.sqrt(new * keep * pack) * fs, 254.0) + 0.5)
                    lying[v, c] = int(min(math.sqrt(d) * fl, 254.0) + 0.5)


def share_reaching(q, full, thr):
    """The share of a run's voices with at least `thr` cm where all of it as snow would be `full` cm (the kernel's sums[0], for maps)."""
    h = np.maximum(np.minimum(HALF, np.minimum(2 * q, 2 * (1 - q))), 1e-4)
    return np.where(full >= thr, np.clip(q + h * (0.5 - thr / np.maximum(full, thr)), 0, 1), 0)


@nb.njit(parallel=True, nogil=True)
def _add_up(ring, table, out):
    R, V, n = ring.shape
    k = 254.0 / math.sqrt(PERIOD_HI)
    for v in nb.prange(V):
        for c in range(n):
            s, gone = 0.0, False
            for r in range(R):
                b = ring[r, v, c]
                if b:
                    if b == 255:
                        gone = True
                    else:
                        s += table[b]
            out[v, c] = 255 if gone else (int(min(math.sqrt(s) * k, 254.0) + 0.5) if s > 0.0 else 0)


def add_up(periods):
    """Several periods' settled bytes as one amount, in the same bytes (255 where any of them is missing)."""
    if len(periods) == 1:
        return periods[0]
    out = np.zeros_like(periods[0])
    _add_up(np.stack(periods), period_table(), out)
    return out


def code_of(cm, hi):
    """The lowest byte that stands for at least `cm`."""
    return int(math.ceil(math.sqrt(cm / hi) * 254.0 - 1e-6))


def period_table():
    """cm for each byte of `fresh` and `settled` (255, no data, is 0)."""
    t = ((np.arange(256) / 254.0) ** 2 * PERIOD_HI).astype(np.float32)
    t[255] = 0
    return t


def lying_table():
    t = ((np.arange(256) / 254.0) ** 2 * LYING_HI).astype(np.float32)
    t[255] = 0
    return t


# the depths were fitted to the water in gauges, a model's is all of it
GROUND_ARRAY = np.array([GROUND[k] * (GAUGE if k[0] == 'r' and k != 'rain' else 1)
                         for k in ('r0', 'r1', 'rmin', 'rmax', 'k0', 'kt', 'kw', 'm0', 'm1', 'tm', 'warm', 'rain', 'wet')], np.float32)
