"""What makes a shower electrify when CAPE is small: the low-CAPE (cold-season) ingredients of TCM NOVA 3.

British winter thunder comes from cold air crossing a warmer sea, and from narrow cold fronts. MUCAPE is then often
50 to 300 J/kg, so any index built on CAPE reads "nothing here". What separates a shower that flashes from one that
does not is whether the updraught carries cloud water up through the charging zone (parcel temperature about -10 to
-30 C): how cold the cloud top gets, how much of the buoyancy lies in that zone, how warm the cloud base is, how
steep the lapse rate is from the sea surface up, and how moist the middle levels are.

`features` works on columns (last axis N) of any model that has temperature and humidity on the standard levels, so
the same code makes the training set (GFS at 0.5 deg, 2021 to 2025, against 16 years of WWLLN lightning) and the live
forecast (every model in the blend). Pure thermodynamics: nothing here is fitted.
"""
from __future__ import annotations

import numpy as np

from . import thermo as th

STD = (1000, 925, 850, 700, 600, 500, 400, 300, 250)        # the levels every model shares (hPa)
NAMES = ('cape', 'cape_cold', 'cold_share', 'el_t', 'el_dp', 'bmax', 'b500', 'lcl_t', 'lapse_sfc_850', 'lapse_850_500',
         'lapse_850_700', 't500', 't850', 'skt_t500', 'skt_t850', 'skt', 'rh_low', 'rh_mid', 'rh_up', 'shear', 'wind10', 'precip', 'cprecip')
DP = 25.0                                                    # hPa between the parcel's steps
CHUNK = 60000


def _interp(levels, A, P, ps, a0):
    """A (L, N) on `levels` -> pressures P (K, N), linear in ln p, with the surface value a0 at ps as the lowest point.
    Levels below the ground are skipped."""
    L = len(levels)
    lp = np.log(np.asarray(levels, np.float32))
    out = np.full(P.shape, np.nan, np.float32)
    lP, lps = np.log(P), np.log(ps)
    above = lp[:, None] < lps[None] - 1e-3                   # level is above the ground
    first = np.argmax(above, 0)
    n = np.arange(A.shape[1])
    f = (lps[None] - lP) / np.maximum(lps - lp[first], 1e-6)[None]        # surface to the first level above it
    m = (lP >= lp[first][None]) & (lP <= lps[None] + 1e-4)
    v = a0[None] + f * (A[first, n] - a0)[None]
    out[m] = v[m]
    for i in range(L - 1):
        w = (lp[i] - lP) / (lp[i] - lp[i + 1])
        m = (lP <= lp[i]) & (lP >= lp[i + 1]) & above[i][None]
        v = A[i][None] + w * (A[i + 1] - A[i])[None]
        out[m] = v[m]
    return out


def _columns(levels, T, RH, ps, t2, d2, skt, u10, v10, u500, v500, precip, cprecip):
    lev = [float(p) for p in levels]
    ix = {int(p): i for i, p in enumerate(lev)}
    T = np.asarray(T, np.float32)
    RH = np.clip(np.asarray(RH, np.float32), 1, 100)
    d2 = np.minimum(d2, t2)
    es = th.es_hpa(T)
    r = th.mixing_ratio(RH / 100 * es, np.asarray(lev, np.float32)[:, None])
    r0 = th.mixing_ratio(th.es_hpa(d2), ps)
    N = T.shape[1]
    # the most unstable of: the 2 m air, and the 925 and 850 hPa levels (where they are above the ground)
    best = th.theta_e(t2, d2, ps)
    p0, T0, D0 = ps.copy(), t2.copy(), d2.copy()
    for p in (925, 850):
        i = ix[p]
        ok = ps > p + 5
        td = np.minimum(th.dewpoint_from_e(RH[i] / 100 * es[i]), T[i])
        the = th.theta_e(T[i], td, np.float32(p))
        m = ok & (the > best + 0.5)
        best = np.where(m, the, best); p0 = np.where(m, p, p0); T0 = np.where(m, T[i], T0); D0 = np.where(m, td, D0)
    tl = th.t_lcl(T0, D0)
    pl = p0 * (tl / T0) ** (1 / th.KAPPA)
    K = int((1025 - 250) // DP) + 1
    P = ps[None] - DP * np.arange(K, dtype=np.float32)[:, None] * (ps[None] - 250) / (DP * (K - 1))
    Te = _interp(lev, T, P, ps, t2)
    Re = _interp(lev, r, P, ps, r0)
    e0 = th.es_hpa(D0)
    rp0 = th.mixing_ratio(e0, p0)
    dry = P >= pl[None]
    Tp = np.where(dry, T0[None] * (P / p0[None]) ** th.KAPPA, th.moist_t(np.broadcast_to(best, P.shape), P))
    rp = np.where(dry, rp0[None], th.mixing_ratio(th.es_hpa(Tp), P))
    B = th.virtual_t(Tp, rp) - th.virtual_t(Te, Re)
    B = np.where(P <= p0[None] + 1, B, np.nan)
    dlp = np.abs(np.diff(np.log(P), axis=0))
    Bm = 0.5 * (B[1:] + B[:-1])
    Tm = 0.5 * (Tp[1:] + Tp[:-1])
    cloud = P[1:] <= pl[None] + DP
    e = th.RD * np.clip(np.nan_to_num(Bm), 0, None) * dlp * cloud
    cape = e.sum(0)
    cold = (Tm < 263.15) & (Tm > 243.15)
    cape_cold = (e * cold).sum(0)
    up = (np.nan_to_num(B, nan=-9.) > 0) & (P <= pl[None] + DP)
    top = (K - 1) - np.argmax(up[::-1], 0)                   # highest step where the parcel is still buoyant
    has = up.any(0) & (cape > 1)
    n = np.arange(N)
    el_t = np.where(has, Tp[top, n], tl)
    el_p = np.where(has, P[top, n], pl)
    g = {p: T[ix[p]] for p in (850, 700, 500)}
    sk = np.where(np.isfinite(skt), skt, t2)
    rhm = lambda *ps_: np.mean([RH[ix[p]] for p in ps_], 0)   # noqa: E731
    k500 = np.argmin(np.abs(P - 500), 0)
    return np.stack([
        cape, cape_cold, cape_cold / np.maximum(cape, 10), el_t - 273.15, np.clip(pl - el_p, 0, None),
        np.nanmax(np.where(P <= pl[None] + DP, B, np.nan), 0, initial=-20, where=np.isfinite(B)),
        B[k500, n], tl - 273.15, t2 - g[850], g[850] - g[500], g[850] - g[700], g[500] - 273.15, g[850] - 273.15,
        sk - g[500], sk - g[850], sk - 273.15, rhm(925, 850), rhm(700, 600), rhm(500, 400),
        np.hypot(u500 - u10, v500 - v10), np.hypot(u10, v10), precip, cprecip]).astype(np.float32)


def features(levels, T, RH, ps, t2, d2, skt, u10, v10, u500, v500, precip, cprecip):
    """(len(NAMES), N). T in K, RH in % over water, ps in hPa, winds in m/s, precipitation in mm/h (convective part NaN
    where a model does not separate it)."""
    N = T.shape[1]
    out = np.full((len(NAMES), N), np.nan, np.float32)
    a = [np.asarray(x, np.float32) for x in (ps, t2, d2, skt, u10, v10, u500, v500, precip, cprecip)]
    with np.errstate(all='ignore'):
        for i in range(0, N, CHUNK):
            s = slice(i, i + CHUNK)
            out[:, s] = _columns(levels, T[:, s], RH[:, s], *[x[s] for x in a])
    return out
