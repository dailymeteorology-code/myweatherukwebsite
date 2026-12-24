"""How much of the snow a gauge misses in wind: `GAUGE` in frost/physics.py.

    python gauges.py

A day's rain or melted snow in the gauges of GHCN-Daily (lying_snow.py's days.npz) against GFS's of the same day (EUROPE_BIG: every
fourth day), by the temperature of the day at the station. GFS makes a little too much of both rain and snow; that the gauges hold
less of it on cold days than on mild ones is the snow that blows past them.
"""
from __future__ import annotations

import numpy as np

from lying_snow import HERE
from said import BIG

CLASSES = ((-20, -5), (-5, -2), (-2, 0), (0, 2), (2, 5), (5, 9), (9, 14), (14, 30))


def main():
    z = np.load(HERE / 'days.npz')
    s = np.isin([i[:2] for i in z['ids']], ['GM', 'NO', 'SW', 'SZ', 'AU'])
    geo, P, X, N = z['geo'][s], *(z[k][s].astype(float) for k in ('pr', 'tx', 'tn'))
    fy, fx = (73 - geo[:, 0]) / .5, (geo[:, 1] + 26) / .5
    inside = np.isfinite(fy) & (fy > 0) & (fy < 85) & (fx > 0) & (fx < 151)
    fy, fx = np.where(inside, fy, 1), np.where(inside, fx, 1)
    i, j = fy.astype(int), fx.astype(int)
    ty, tx = fy - i, fx - j
    out = []
    for f in sorted((BIG / 'gfs').glob('*.npz')):
        k = int((np.datetime64(f'{f.stem[:4]}-{f.stem[4:6]}-{f.stem[6:]}') - np.datetime64('2022-12-31')).astype(int))
        if not 1 <= k < P.shape[1] - 1:
            continue
        q = np.load(f)
        g = q['a'][:, [str(x) for x in q['names']].index('pr')].sum(0) * 21600                      # four means of six hours, a second
        g = g[i, j] * (1 - ty) * (1 - tx) + g[i, j + 1] * (1 - ty) * tx + g[i + 1, j] * ty * (1 - tx) + g[i + 1, j + 1] * ty * tx
        p, t = (P[:, k] + P[:, k - 1]) / 2, (X[:, k] + N[:, k]) / 2                                  # the gauges' day is not the calendar's: both it may lie in
        m = inside & np.isfinite(p) & np.isfinite(t)
        out.append(np.column_stack([p[m], g[m], t[m]]))
    p, g, t = np.concatenate(out).T
    print(len(p), 'station days on', len(out), 'days')
    ratio = {}
    for a, b in CLASSES:
        m = (t >= a) & (t < b)
        ratio[a] = p[m].mean() / g[m].mean()
        print(f'{a} to {b} C: gauges {p[m].mean():.2f} mm, GFS {g[m].mean():.2f} mm: {ratio[a]:.2f} on {int(m.sum())} days')
    cold, mild = (sum(p[m].sum() for m in ms) / sum(g[m].sum() for m in ms) for ms in ([(t >= -5) & (t < 2)], [t >= 5]))
    print(f'cold {cold:.3f}, mild {mild:.3f}: GAUGE {cold / mild:.2f}')


if __name__ == '__main__':
    main()
