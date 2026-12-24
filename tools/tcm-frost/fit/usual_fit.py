"""What is usual for a place and a time of year: how often snow falls, by date and height, and how warm the air at 850 hPa is.

    python usual_fit.py read      every fourth day of April 2021 to December 2025 (GFS on the half-degree lattice, four times a day): the
                                  chance that snow fell at each of seven heights, by MWUK FROST's own rule for GFS
    python usual_fit.py stations  that chance against what airports reported on the same days, to settle how much has to fall to count
    python usual_fit.py write     static/usual.npz

FROST_FIT names the folder of what is worked out on the way, EUROPE_BIG that of the GFS days (fit3/README.md of TCM NOVA), METAR that of
the airports' reports, a file a day.
"""
from __future__ import annotations

import glob
import json
import os
import re
import sys
import time
import warnings
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE.parents[1] / 'tcm-nova')]
from frost import physics as F                        # noqa: E402
from frost.grid import isles                          # noqa: E402

warnings.filterwarnings('ignore')
FIT, BIG, METAR = Path(os.environ['FROST_FIT']), Path(os.environ.get('EUROPE_BIG', 'D:/TCM-NOVA/europe')), Path(os.environ.get('METAR', '.'))
HEIGHTS = np.array([0, 250, 500, 1000, 1500, 2000, 3000], np.float32)
LEAST = (0.05, 0.1, 0.2, 0.4)                          # mm of melted snow in six hours that count as snow falling (one is chosen)
DATES = 24                                             # a map for every half month
SIGMA = 18.0                                           # days: how far around a date the days count


def rule_chance(t2, td2, t850, own, mm, zc, z, sea, isl):
    """The rule's chance of snow and the water falling (mm) at the height `z` over a model's ground `zc`. C, 6 h."""
    dz = z - zc
    gam = np.where(zc < 1100, np.clip((t2 - t850) / np.maximum((F.Z850 - zc) / 1000, .3), 3, 9.8), 6.0)
    t = t2 - gam * dz / 1000
    td = np.minimum(td2 - gam * dz / 1000, t)
    t8 = np.where(z > 1200, np.minimum(t850, t + 1), t850)
    p = mm * np.clip(1 + .5 * dz / 1000, .7, 1.6)
    tw = F.wet_bulb(t, F.rh_from(t, td))
    o = np.where(np.isfinite(own), own, np.clip((1.2 - tw) / 1.4, 0, 1))
    lg = np.log((o + .03) / (1.03 - o))
    x = (1.0, lg, tw, t8, np.log(np.maximum(p / 2, .1)), t - td, sea, isl)
    cs, cr = F.rule('gfs')
    sig = lambda c: 1 / (1 + np.exp(-np.clip(sum(a * b for a, b in zip(c, x)), -30, 30)))          # noqa: E731
    return np.clip(.5 * (sig(cs) + 1 - sig(cr)), 0, 1).astype(np.float32), p


def read():
    g = dict(np.load(BIG / 'geo_train.npz'))
    lat, lon, h = g['lat'], g['lon'], np.maximum(g['h'], 0).astype(np.float32)
    sea, isl = np.exp(-np.maximum(np.nan_to_num(g['coast']), 0) / 60).astype(np.float32), isles(lat, lon)
    E = json.load(open(FIT / 'stations.json'))
    la, lo, el = (np.array([s[k] for s in E], float) for k in (1, 2, 3))
    fy, fx = (73 - la) / .5, (lo + 26) / .5
    inside = (fy >= 0) & (fy <= 86) & (fx >= 0) & (fx <= 152)
    si, sj = np.clip(np.rint(fy).astype(int), 0, 86), np.clip(np.rint(fx).astype(int), 0, 152)
    files = sorted(glob.glob(str(BIG / 'gfs' / '2*.npz')))
    days, S, T, P = [], np.zeros((len(files), len(LEAST), len(HEIGHTS)) + lat.shape, np.uint8), [], np.zeros((len(files), len(LEAST), len(E)), np.float32)
    t0 = time.time()
    for n, f in enumerate(files):
        q = np.load(f)
        N, a = [str(x) for x in q['names']], q['a']
        G = lambda v: a[:, N.index(v)]                                                             # noqa: E731
        t2, td2, t8, mm = G('t2') - 273.15, G('d2') - 273.15, G('t850') - 273.15, np.maximum(G('pr'), 0) * 21600
        c = G('cpofp')
        own = np.where(c >= 0, np.clip(c, 0, 100) / 100, np.nan)
        for k, z in enumerate(HEIGHTS):
            r, p = rule_chance(t2, td2, t8, own, mm, h, z, sea, isl)
            for m, least in enumerate(LEAST):
                S[n, m, k] = np.rint(254 * np.nan_to_num(np.max(r * (p * r >= least), 0)))
        r, p = rule_chance(*(v[:, si, sj] for v in (t2, td2, t8, own, mm)), h[si, sj], el, sea[si, sj], isl[si, sj])
        for m, least in enumerate(LEAST):
            P[n, m] = np.where(inside, np.max(r * (p * r >= least), 0), np.nan)
        T.append(t8.astype(np.float16))
        days.append(os.path.basename(f)[:8])
        if n % 40 == 0:
            print(days[-1], f'{time.time() - t0:.0f} s', flush=True)
    np.savez_compressed(FIT / 'usual_days.npz', days=np.array(days), S=S, P=P)
    np.save(FIT / 'usual_t850.npy', np.stack(T))
    print('read', len(days), 'days', f'{time.time() - t0:.0f} s')


def falling():
    """Days on which an airport reported snow or sleet, at those that report through the whole day: (days, stations), NaN elsewhere."""
    z = np.load(FIT / 'usual_days.npz')
    E = json.load(open(FIT / 'stations.json'))
    out = np.full((len(z['days']), len(E)), np.nan, np.float32)
    for n, d in enumerate(z['days']):
        f = METAR / f'{d}.npz'
        if not f.exists():
            continue
        m = np.load(f)
        a, wx = m['a'], m['wx']
        if not len(a):
            continue
        u, i = np.unique(wx, return_inverse=True)
        snow = np.array([any(re.search('SN|SG|GS|PL', p) and not re.search('(BL|DR)SN', p) and not p.startswith(('VC', 'RE')) for p in s.split()) for s in u])
        st, hour = a[:, 0].astype(int), np.clip(a[:, 1] // 60, 0, 23).astype(int)
        hours = np.bincount(np.unique(st * 24 + hour) // 24, minlength=len(E))
        got = np.bincount(st, snow[i], minlength=len(E)) > 0
        out[n] = np.where(hours >= 20, got, np.nan)
    return z['days'], z['P'], out, E


def stations():
    days, P, seen, E = falling()
    el, la = np.array([s[3] for s in E], float), np.array([s[1] for s in E], float)
    mo = np.array([int(d[4:6]) for d in days])
    ok = np.isfinite(seen) & np.isfinite(P[:, 0])
    print('station days', int(ok.sum()), 'with snow', int(np.nansum(seen[ok])))
    for m, least in enumerate(LEAST):
        p = P[:, m]
        print(f'at least {least} mm: said / reported {p[ok].sum() / seen[ok].sum():.2f} | by month',
              ' '.join(f'{k}:{p[mo == k][ok[mo == k]].sum() / max(seen[mo == k][ok[mo == k]].sum(), 1):.2f}' for k in (1, 2, 3, 4, 5, 10, 11, 12)),
              '| height under 100, 300, 600, above', ' '.join(f'{p[:, h][ok[:, h]].sum() / max(seen[:, h][ok[:, h]].sum(), 1):.2f}' for h in (el < 100, (el >= 100) & (el < 300), (el >= 300) & (el < 600), el >= 600)),
              '| latitude under 45, 50, 55, 60, above', ' '.join(f'{p[:, h][ok[:, h]].sum() / max(seen[:, h][ok[:, h]].sum(), 1):.2f}' for h in (la < 45, (la >= 45) & (la < 50), (la >= 50) & (la < 55), (la >= 55) & (la < 60), la >= 60)))
        rows = [(p[ok] >= a) & (p[ok] < b) for a, b in zip((0, .05, .15, .3, .5, .7, .9), (.05, .15, .3, .5, .7, .9, 1.01))]
        print('   said -> came', ' '.join(f'{p[ok][r].mean():.2f}->{seen[ok][r].mean():.2f} ({r.sum()})' for r in rows))


def write(least):
    """The maps by date and height, each a mean of the days around that date in all five years, and the air's yearly course."""
    from scipy import ndimage
    z = np.load(FIT / 'usual_days.npz')
    m = LEAST.index(least)
    S, days = z['S'][:, m].astype(np.float32) / 254, z['days']
    # light flurries that GFS does not see: at low airports it had 0.80 of the days they reported, at 300 to 600 m 0.92 (`stations`)
    S = S * (1 / np.interp(HEIGHTS, (50, 200, 450, 800), (.80, .86, .92, 1)))[None, :, None, None].astype(np.float32)
    # and over the British Isles three quarters of what is left (the rule is careful there, as it should be for amounts)
    g = np.load(BIG / 'geo_train.npz')
    S = np.minimum(S * (1 + isles(g['lat'], g['lon']) / 3), 1)
    at = np.array([(np.datetime64(f'{d[:4]}-{d[4:6]}-{d[6:]}') - np.datetime64(f'{d[:4]}-01-01')).astype(int) for d in days]) / 365.25
    out = np.zeros((DATES,) + S.shape[1:], np.uint8)
    for k in range(DATES):
        off = np.abs(at - (k + .5) / DATES)
        w = np.exp(-.5 * (np.minimum(off, 1 - off) * 365.25 / SIGMA) ** 2)
        a = np.tensordot(w / w.sum(), S, 1)
        a = ndimage.gaussian_filter(a, (0, .8, .8), mode='nearest')           # five years are few: neighbours help
        out[k] = np.rint(np.clip(a, 0, 1) * 200)
        print(f'{int((k + .5) / DATES * 365):3d}. day: {(w / w.max()).sum():.0f} days count; at 0, 500, 1500 m: ' + ' '.join(f'{100 * a[h].mean():.1f}%' for h in (0, 2, 4)))
    T = np.load(FIT / 'usual_t850.npy').astype(np.float32)                   # (days, 4, rows, columns)
    t = 2 * np.pi * (at[:, None] + np.array([0, 6, 12, 18]) / 24 / 365.25).ravel()
    X = np.stack([np.ones_like(t), np.cos(t), np.sin(t), np.cos(2 * t), np.sin(2 * t)], 1)
    Y = T.reshape(len(t), -1)
    c = np.linalg.lstsq(X, Y, rcond=None)[0]
    print('850 hPa: spread about the usual', np.round(np.sqrt(np.mean((Y - X @ c) ** 2)), 2), 'C; at 52.5 N 0 E: ' + ' '.join(
        f'{(np.array([1, np.cos(q), np.sin(q), np.cos(2 * q), np.sin(2 * q)]) @ c.reshape(5, *T.shape[2:])[:, 41, 52]):.1f}' for q in np.arange(12) / 12 * 2 * np.pi))
    f = HERE.parent / 'static' / 'usual.npz'
    np.savez_compressed(f, snow=out, heights=HEIGHTS, t850=c.reshape(5, *T.shape[2:]).astype(np.float16))
    print(f, f'{f.stat().st_size / 1e6:.2f} MB')


if __name__ == '__main__':
    {'read': read, 'stations': stations, 'write': lambda: write(float(sys.argv[2]))}[sys.argv[1]]()
