"""The ingredients of a thunderstorm, column by column, for anywhere in Europe: what the air holds (moisture, buoyancy of three
parcels, inhibition, how cold the cloud top gets), what the wind does with height, and the season's own signals (sea or ground
against the air above it).

One compiled routine for the training set (GFS at half a degree, five years) and for every model of the live run, so an
ingredient means the same in both. Pure physics: nothing here is fitted. Levels are the nine every model shares.
"""
from __future__ import annotations

import math

import numpy as np
from numba import njit, prange

from .. import thermo as th

LEV = (1000, 925, 850, 700, 600, 500, 400, 300, 250)     # hPa: temperature and humidity
WLEV = (925, 850, 700, 500, 300)                          # hPa: wind, with the 10 m wind
NAMES = (
    'mu_cape', 'ml_cape', 'sb_cape', 'mu_cin', 'ml_cin', 'cape_cold', 'cape_03', 'el_t', 'el_z', 'lcl_z', 'lcl_t', 'lfc_z', 'bmax', 'li',
    'lapse_03', 'lapse_85', 'lapse_75', 't500', 't850', 'skt', 'skt_t850', 'skt_t500',
    'r_ml', 'pw', 'rh_low', 'rh_mid', 'rh_up', 'dthe', 'dcape', 'fzl', 'kindex',
    'shear_01', 'shear_03', 'shear_06', 'srh_01', 'srh_03', 'wind10', 'wind500', 'wmaxshear', 'precip')
_P = np.asarray(LEV, np.float64)
_WP = np.asarray(WLEV, np.float64)
DP = 20.0                                                 # hPa between the parcels' steps
TOP = 250.0


@njit(inline='always')
def _es(T):
    c = T - 273.15
    return 6.112 * math.exp(17.67 * c / (c + 243.5))


@njit(inline='always')
def _r(e, p):
    return 0.622 * e / max(p - e, 1e-3)


@njit(inline='always')
def _td(e):
    q = math.log(max(e, 1e-6) / 6.112)
    return 273.15 + 243.5 * q / (17.67 - q)


@njit(inline='always')
def _tl(T, Td):
    return 1.0 / (1.0 / (Td - 56.0) + math.log(T / Td) / 800.0) + 56.0


@njit(inline='always')
def _the(T, Td, p):
    e = _es(Td)
    r = _r(e, p)
    TL = _tl(T, Td)
    a = T * (1000.0 / max(p - e, 1e-3)) ** 0.28591 * (T / TL) ** (0.28 * r)
    return a * math.exp((3036.0 / TL - 1.78) * r * (1 + 0.448 * r))


@njit(inline='always')
def _moist(the, lp, tab):
    """Temperature on the pseudo-adiabat `the` at ln(p) (thermo._table: theta-e from 200 K by 0.25, ln p in 400 steps)."""
    a = min(max((the - 200.0) / 0.25, 0.0), tab.shape[0] - 1.0001)
    b = min(max((lp - 3.912023005428146) / 0.0077467475, 0.0), tab.shape[1] - 1.0001)
    i, j = int(a), int(b)
    a -= i
    b -= j
    return tab[i, j] * (1 - a) * (1 - b) + tab[i + 1, j] * a * (1 - b) + tab[i, j + 1] * (1 - a) * b + tab[i + 1, j + 1] * a * b


@njit(inline='always')
def _tv(T, r):
    return T * (1 + r / 0.622) / (1 + r)


@njit(cache=True)
def _lift(k0, T0, Td0, p, lp, te, tve, z, K, tab, res):
    """One parcel from step k0. res: cape, cin, cape of the charging zone, cape in the lowest 3 km, EL temperature, EL height,
    LCL height, LCL temperature, LFC height, greatest buoyancy, buoyancy at 500 hPa."""
    the = _the(T0, Td0, p[k0])
    tl = _tl(T0, Td0)
    pl = p[k0] * (tl / T0) ** 3.4965
    r0 = _r(_es(Td0), p[k0])
    zl = z[0]
    for k in range(k0, K - 1):
        if p[k + 1] <= pl:
            zl = z[k] + (z[k + 1] - z[k]) * (lp[k] - math.log(pl)) / (lp[k] - lp[k + 1])
            break
    b0 = _tv(T0, r0) - tve[k0]
    cape = cold = low = 0.0
    run = run_cold = run_low = 0.0                        # the buoyant layer being climbed
    best = best_neg = 0.0
    lfc = el = np.nan
    elt = tl
    run_lfc = np.nan
    bmax, b500 = -20.0, np.nan
    tp0 = T0
    sum_neg = 0.0
    for k in range(k0 + 1, K):
        if p[k] >= pl:
            tp = T0 * (p[k] / p[k0]) ** 0.28591
            tvp = _tv(tp, r0)
        else:
            tp = _moist(the, lp[k], tab)
            tvp = _tv(tp, _r(_es(tp), p[k]))
        b = tvp - tve[k]
        dl = lp[k - 1] - lp[k]
        e = 287.04 * 0.5 * (b + b0) * dl
        cloudy = p[k] <= pl + DP
        if cloudy and b > bmax:
            bmax = b
        if np.isnan(b500) and p[k] <= 500.0:
            b500 = b
        if cloudy and e > 0:
            if run == 0.0:
                run_lfc = z[k - 1]
            run += e
            tm = 0.5 * (tp + tp0) - 273.15
            if -30.0 < tm < -10.0:
                run_cold += e
            if z[k] <= 3000.0:
                run_low += e
            cape += e
            cold += e if -30.0 < tm < -10.0 else 0.0
            low += e if z[k] <= 3000.0 else 0.0
            if run > best:
                best = run
                lfc = run_lfc
                best_neg = sum_neg
            el, elt = z[k], tp
        elif e < 0:
            sum_neg += e
            if -e > 5.0:                                  # a real lid between two buoyant layers
                run = 0.0
        b0, tp0 = b, tp
    if best <= 0.0:
        best_neg = sum_neg if sum_neg > -500 else -500.0
        lfc = np.nan
        el, elt = zl, tl
    res[0] = cape
    res[1] = max(best_neg, -500.0)
    res[2] = cold
    res[3] = low
    res[4] = elt - 273.15
    res[5] = el
    res[6] = zl
    res[7] = tl - 273.15
    res[8] = lfc
    res[9] = bmax
    res[10] = b500


@njit(parallel=True, cache=True)
def _columns(T, RH, U, V, ps, t2, d2, skt, u10, v10, pr, PL, WP, tab, out):
    N = T.shape[1]
    L = PL.size
    for n in prange(N):
        for q in range(out.shape[0]):
            out[q, n] = np.nan
        p0 = ps[n]
        if not (p0 > 450.0 and np.isfinite(t2[n]) and np.isfinite(d2[n]) and np.isfinite(T[2, n]) and np.isfinite(T[5, n])):
            continue
        K = int((p0 - TOP) // DP) + 1
        p = np.empty(K)
        lp = np.empty(K)
        te = np.empty(K)
        re = np.empty(K)
        tve = np.empty(K)
        z = np.empty(K)
        dd = min(d2[n], t2[n])
        r_s = _r(_es(dd), p0)
        # the air above the place, on steps of 20 hPa: the 2 m air first, then the model's levels that are above the ground
        a0, at, ar = math.log(p0), t2[n], r_s
        i = 0
        while i < L and PL[i] > p0 - 4.0:
            i += 1
        nt = T[i, n] if i < L else np.nan
        nr = _r(RH[i, n] / 100.0 * _es(nt), PL[i]) if i < L else np.nan
        nl = math.log(PL[i]) if i < L else 0.0
        for k in range(K):
            p[k] = p0 - DP * k
            lp[k] = math.log(p[k])
            while i < L - 1 and lp[k] < nl - 1e-9:
                a0, at, ar = nl, nt, nr
                i += 1
                nt = T[i, n]
                nr = _r(max(min(RH[i, n], 100.0), 1.0) / 100.0 * _es(nt), PL[i])
                nl = math.log(PL[i])
            w = (a0 - lp[k]) / max(a0 - nl, 1e-6)
            te[k] = at + w * (nt - at)
            re[k] = max(ar + w * (nr - ar), 1e-6)
            tve[k] = _tv(te[k], re[k])
            z[k] = 0.0 if k == 0 else z[k - 1] + 29.27 * 0.5 * (tve[k] + tve[k - 1]) * (lp[k - 1] - lp[k])
        res = np.empty((3, 11))
        # the surface parcel
        _lift(0, t2[n], dd, p, lp, te, tve, z, K, tab, res[0])
        # the mean of the lowest 100 hPa
        m = 0
        th_m = r_m = 0.0
        while m < K and p[m] >= p0 - 100.0:
            th_m += te[m] * (1000.0 / p[m]) ** 0.28591
            r_m += re[m]
            m += 1
        th_m /= m
        r_m /= m
        tm = th_m * (p0 / 1000.0) ** 0.28591
        e_m = r_m * p0 / (0.622 + r_m)
        _lift(0, tm, min(_td(e_m), tm - 0.01), p, lp, te, tve, z, K, tab, res[1])
        # the most unstable of the lowest 300 hPa; and the driest layer above it, for downdraughts and overturning
        best, kb = -1.0, 0
        lo, kl = 1e9, 0
        for k in range(K):
            tdk = min(_td(re[k] * p[k] / (0.622 + re[k])), te[k] - 0.01)
            q = _the(te[k], tdk, p[k])
            if p[k] >= p0 - 300.0 and q > best + 0.3:
                best, kb = q, k
            if p[k] <= p0 - 150.0 and p[k] >= min(500.0, p0 - 200.0) - 20.0 and q < lo:
                lo, kl = q, k
        tdb = min(_td(re[kb] * p[kb] / (0.622 + re[kb])), te[kb] - 0.01)
        _lift(kb, te[kb], tdb, p, lp, te, tve, z, K, tab, res[2])
        s, ml, mu = res[0], res[1], res[2]
        dc = 0.0
        b0 = 0.0
        for k in range(kl, -1, -1):                       # the driest air, chilled by rain, sinking to the ground
            tp = _moist(lo, lp[k], tab)
            b = _tv(tp, _r(_es(tp), p[k])) - tve[k]
            if k < kl:
                dc -= 287.04 * 0.5 * (b + b0) * (lp[k] - lp[k + 1])
            b0 = b
        # moisture, lapse rates, heights
        pw = 0.0
        for k in range(1, K):
            pw += 0.5 * (re[k] + re[k - 1]) * (p[k - 1] - p[k]) * 100.0 / 9.80665
        fz = np.nan
        for k in range(1, K):
            if te[k - 1] >= 273.15 > te[k]:
                fz = z[k - 1] + (z[k] - z[k - 1]) * (te[k - 1] - 273.15) / (te[k - 1] - te[k])
        if np.isnan(fz):
            fz = 0.0
        t3 = np.nan
        for k in range(1, K):
            if z[k] >= 3000.0:
                t3 = te[k - 1] + (te[k] - te[k - 1]) * (3000.0 - z[k - 1]) / (z[k] - z[k - 1])
                break
        t85, t7, t5 = T[2, n], T[3, n], T[5, n]
        td85 = _td(RH[2, n] / 100.0 * _es(t85)) if RH[2, n] > 0 else t85 - 40
        td7 = _td(RH[3, n] / 100.0 * _es(t7)) if RH[3, n] > 0 else t7 - 40
        dz85 = 29.27 * 0.5 * (t85 + t5) * math.log(850.0 / 500.0)
        dz75 = 29.27 * 0.5 * (t7 + t5) * math.log(700.0 / 500.0)
        # wind: the 10 m wind and the levels above the ground, at heights
        h = np.empty(7)
        uu = np.empty(7)
        vv = np.empty(7)
        h[0], uu[0], vv[0] = 10.0, u10[n], v10[n]
        c = 1
        for j in range(WP.size):
            if WP[j] < p0 - 15.0 and np.isfinite(U[j, n]):
                x = (p0 - WP[j]) / DP
                k = min(int(x), K - 2)
                h[c] = z[k] + (z[k + 1] - z[k]) * min(x - k, 1.0)
                uu[c], vv[c] = U[j, n], V[j, n]
                c += 1
        G = 13
        gu = np.empty(G)
        gv = np.empty(G)                                  # every 500 m up to 6 km
        for g in range(G):
            zz = 500.0 * g if g else 10.0
            a = 0
            while a < c - 2 and h[a + 1] < zz:
                a += 1
            w = min(max((zz - h[a]) / max(h[a + 1] - h[a], 1.0), 0.0), 1.0) if c > 1 else 0.0
            gu[g] = uu[a] + w * (uu[min(a + 1, c - 1)] - uu[a])
            gv[g] = vv[a] + w * (vv[min(a + 1, c - 1)] - vv[a])
        mu_, mv_ = gu.mean(), gv.mean()
        su, sv = gu[12] - 0.5 * (gu[0] + gu[1]), gv[12] - 0.5 * (gv[0] + gv[1])
        mag = max(math.hypot(su, sv), 1e-3)
        cx, cy = mu_ + 7.5 * sv / mag, mv_ - 7.5 * su / mag
        srh1 = srh3 = 0.0
        for g in range(6):
            a = (gu[g + 1] - cx) * (gv[g] - cy) - (gu[g] - cx) * (gv[g + 1] - cy)
            srh3 += a
            if g < 2:
                srh1 += a
        s6 = math.hypot(gu[12] - gu[0], gv[12] - gv[0])
        o = out[:, n]
        o[0], o[1], o[2], o[3], o[4] = mu[0], ml[0], s[0], mu[1], ml[1]
        o[5], o[6], o[7], o[8], o[9], o[10], o[11] = mu[2], ml[3], mu[4], mu[5], ml[6], mu[7], mu[8]
        o[12], o[13] = mu[9], -s[10]
        o[14] = (t2[n] - t3) / 3.0
        o[15] = (t85 - t5) / dz85 * 1000.0
        o[16] = (t7 - t5) / dz75 * 1000.0
        o[17], o[18] = t5 - 273.15, t85 - 273.15
        sk = skt[n] if np.isfinite(skt[n]) else t2[n]
        o[19], o[20], o[21] = sk - 273.15, sk - t85, sk - t5
        o[22], o[23] = r_m * 1000.0, pw
        o[24] = 0.5 * (RH[1, n] + RH[2, n])
        o[25] = 0.5 * (RH[3, n] + RH[4, n])
        o[26] = 0.5 * (RH[5, n] + RH[6, n])
        o[27] = best - lo
        o[28] = max(dc, 0.0)
        o[29] = fz
        o[30] = (t85 - t5) + (td85 - 273.15) - (t7 - td7)
        o[31] = math.hypot(gu[2] - gu[0], gv[2] - gv[0])
        o[32] = math.hypot(gu[6] - gu[0], gv[6] - gv[0])
        o[33], o[34], o[35] = s6, srh1, srh3
        o[36] = math.hypot(u10[n], v10[n])
        o[37] = math.hypot(U[3, n], V[3, n])
        o[38] = math.sqrt(2.0 * max(ml[0], 0.0)) * s6
        o[39] = max(pr[n], 0.0)


def wet_bulb_zero(T, RH, ps, t2, d2):
    """How high above the ground (m) the wet-bulb temperature last falls through freezing: air into which rain evaporates cools no further
    than that, so hail and snow begin to melt there. Where it is at freezing, e + 0.00066 p t = 6.112 (hPa; t in C). 0 where the ground
    itself is colder. Shapes as in `columns`."""
    es = lambda t: 6.112 * np.exp(17.67 * (t - 273.15) / (t - 29.65))                    # noqa: E731
    tv = lambda t, e, p: t * (1 + 0.378 * e / p)                                         # noqa: E731
    above = lambda t, e, p: e + 6.6e-4 * p * (t - 273.15) - 6.112                        # noqa: E731
    e0 = es(np.minimum(d2, t2))
    at = [np.zeros_like(ps), above(t2, e0, ps), tv(t2, e0, ps), ps]                      # height, wet bulb above freezing, virtual temperature, pressure
    out = np.zeros_like(ps)
    for k, p in enumerate(LEV):
        e = es(T[k]) * np.clip(RH[k], 1, 100) / 100
        ok = (p < ps - 4) & np.isfinite(e)
        now = [None, above(T[k], e, p), tv(T[k], e, p), np.full_like(ps, p)]
        with np.errstate(invalid='ignore', divide='ignore'):
            now[0] = at[0] + 29.27 * 0.5 * (at[2] + now[2]) * np.log(at[3] / p)
            cross = ok & (at[1] > 0) & (now[1] <= 0)
            out = np.where(cross, at[0] + (now[0] - at[0]) * at[1] / (at[1] - now[1]), out)
        at = [np.where(ok, b, a) for a, b in zip(at, now)]
    return np.where(np.isfinite(ps + t2 + d2 + T[LEV.index(850)]), out, np.nan).astype(np.float32)


def columns(T, RH, U, V, ps, t2, d2, skt, u10, v10, precip):
    """T, RH (9, N) on LEV in K and % over water; U, V (5, N) on WLEV in m/s; ps hPa; t2, d2, skt K; precip mm/h -> (len(NAMES), N)
    float32, NaN where a column lacks what it needs. Levels under the ground are not used."""
    f = lambda a: np.ascontiguousarray(np.asarray(a, np.float64))                       # noqa: E731
    out = np.empty((len(NAMES), T.shape[1]), np.float32)
    _columns(f(T), f(RH), f(U), f(V), f(ps), f(t2), f(d2), f(skt), f(u10), f(v10), f(precip), _P, _WP, th._table().astype(np.float32), out)
    return out
