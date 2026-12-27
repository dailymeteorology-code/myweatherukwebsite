"""The squares of the Met Office's radar composite that always show rain that is not there, and what they get instead.

Wind turbines and high ground send the beam back. The composite filters most of that out, but at some spots, one to a dozen
squares of 1 km, the rain it gives is always a multiple of the rain all round them. They made most of the site's "highest
rainfall of the day" (125 mm near Limerick on 26 December 2026, with 13 mm all round it), and they were in a place's rain
now, in the storm model's showers and at the start of MWUK's first hours.

echoes.json lists those squares, found in a year of images. In every image a listed square takes the rain of the nearest
squares that are not listed (clean, below; obs.read_radar calls it, so every reader of the radar has it). Wind farms are
built and taken down: count and find again about once a year.

    python -m nova.hyper.echoes count <folder>     a year of images, one every 2 h 45 min (some 3,200; a quarter of an hour)
    python -m nova.hyper.echoes find <folder>      what stands out in them -> nova/hyper/echoes.json
"""
from __future__ import annotations

import json
import sys
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path

import numpy as np

FILE = Path(__file__).with_name('echoes.json')
NEAR = 6                                                    # squares: how far away the rain may be taken from
TAKE = 10                                                   # from how many of them


def grid_of(xs, ys):
    """What a list belongs to: the size of the composite and its first square, km."""
    return [len(xs), len(ys), round(float(xs[0]) / 1000, 1), round(float(ys[0]) / 1000, 1)]


@lru_cache(maxsize=1)
def the_list():
    return json.loads(FILE.read_text()) if FILE.exists() else None


def made():
    """Which list the images are cleaned with (the day it was made), or None: what is kept of an image notes it."""
    return (the_list() or {}).get('made')


@lru_cache(maxsize=1)
def listed():
    """-> (the grid it belongs to, rows, columns, the TAKE nearest unlisted squares of each as (n, TAKE) rows and columns, how
    much each of those counts), or None when there is no list."""
    L = the_list()
    if L is None:
        return None
    j, i = (np.array(v, np.int64) for v in zip(*[(int(r), c) for r, cs in L['rows'].items() for c in cs]))
    nx, ny = L['grid'][:2]
    bad = np.zeros((ny, nx), bool)
    bad[j, i] = True
    dy, dx = np.mgrid[-NEAR:NEAR + 1, -NEAR:NEAR + 1]
    d = np.hypot(dy, dx)
    use = (d > 0) & (d <= NEAR)
    order = np.argsort(d[use], kind='stable')
    dy, dx, d = dy[use][order], dx[use][order], d[use][order]
    nj, ni = j[:, None] + dy, i[:, None] + dx
    out = (nj < 0) | (nj >= ny) | (ni < 0) | (ni >= nx)
    nj, ni = np.clip(nj, 0, ny - 1), np.clip(ni, 0, nx - 1)
    out |= bad[nj, ni]
    pick = np.argsort(out, axis=1, kind='stable')[:, :TAKE]     # the nearest first, the listed ones and those off the map last
    at = np.arange(len(j))[:, None]
    w = np.where(out[at, pick], 0, 1 / d[pick] ** 2).astype(np.float32)
    return L['grid'], j, i, nj[at, pick], ni[at, pick], w


def clean(rate, xs, ys):
    """The image (mm/h, NaN where the radar cannot see) with the listed squares filled from round them, changed in place."""
    L = listed()
    if L is None or L[0] != grid_of(xs, ys):                    # another grid than the list's: nothing is known about it
        return rate
    _, j, i, nj, ni, w = L
    v = rate[nj, ni]
    w = np.where(np.isfinite(v), w, 0)
    s = w.sum(1)
    ok = np.isfinite(rate[j, i]) & (s > 0)
    rate[j[ok], i[ok]] = (np.nan_to_num(v[ok]) * w[ok]).sum(1) / s[ok]
    return rate


# ── making the list ───────────────────────────────────────────────
DAYS, BLOCK, EVERY = 360, 30, timedelta(minutes=165)        # 165 minutes: every time of day comes round in turn
CAP = 8.0                                                   # mm/h: one cloudburst must not make a square stand out for the year
RING = (3, 8)                                               # km: what a square is held against
MORE, LESS = (2.0, 1.6), (0.5, 0.65)                        # times the middle of the ring; and its 90th (or 10th) of a hundred
MONTHS = 0.75                                               # and it stands out in so many of the months, at least by:
MORE_M, LESS_M = (1.5, 1.25), (0.6, 0.8)
RIM, RIM_MONTHS = (1.5, 1.2), 0.5                           # the squares next to a found one need less
# Not lower: mountains have up to twice the rain 3 to 8 km away, in truth and by the composite's own correction, and at 1.4
# and 1.2 the finder took hundreds of Highland tops for echoes (27 December 2026). Those rise over kilometres, so on a
# mountain hardly a square is 1.6 times the 90th of its ring; an echo's squares are, most of them round Shannon's radar.


def count(folder, end=None):
    """The mean rain of every square, month by month, from the archive's images: <folder>/block00.npz and on."""
    from .obs import read_radar
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    end = end or datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    start = end - timedelta(days=DAYS)
    for b in range(0, DAYS, BLOCK):
        out = folder / f'block{b // BLOCK:02d}.npz'
        if out.exists():
            continue
        n = cap = None
        for k in range(int((timedelta(days=b)) / EVERY), int(timedelta(days=min(b + BLOCK, DAYS)) / EVERY)):
            try:
                R = read_radar(start + k * EVERY, as_it_is=True)
            except Exception as e:                          # noqa: BLE001  an image that was never made
                print(f'{start + k * EVERY:%d %b %H:%M}: {type(e).__name__}', flush=True)
                continue
            if n is None:
                grid, n, cap = grid_of(R['x'], R['y']), np.zeros(R['rate'].shape, np.uint16), np.zeros(R['rate'].shape, np.float32)
            if grid_of(R['x'], R['y']) != grid:
                raise RuntimeError(f'the composite has another grid from {start + k * EVERY:%d %b %Y} on: count from there')
            n += np.isfinite(R['rate'])
            cap += np.minimum(np.nan_to_num(R['rate']), CAP)
        np.savez_compressed(out, n=n, cap=cap, grid=grid)
        print(out.name, flush=True)


def ring_of(v, j, i, bad=None):
    """The 10th, 50th and 90th of a hundred of the squares RING km round each of (j, i), without the ones already found."""
    dy, dx = np.mgrid[-RING[1]:RING[1] + 1, -RING[1]:RING[1] + 1]
    d = np.hypot(dy, dx)
    use = (d >= RING[0]) & (d <= RING[1])
    v = np.pad(np.where(bad, np.nan, v) if bad is not None else v, RING[1], constant_values=np.nan)
    out = np.empty((3, len(j)), np.float32)
    for s in range(0, len(j), 40000):
        q = np.sort(v[j[s:s + 40000, None] + RING[1] + dy[use], i[s:s + 40000, None] + RING[1] + dx[use]], axis=1)   # the empty ones last
        k = np.isfinite(q).sum(1) - 1
        for a, p in enumerate((0.1, 0.5, 0.9)):
            out[a, s:s + 40000] = q[np.arange(len(q)), np.maximum((p * k).round().astype(int), 0)]
    return out


def find_in(months, cover):
    """months: the mean rain (mm/h) of each month, cover: where the radar sees. -> (squares with too much, with too little), masks."""
    from scipy.ndimage import binary_dilation, uniform_filter
    year = np.where(cover, np.mean(months, axis=0), np.nan)
    months = [np.where(cover, m, np.nan) for m in months]
    a = np.nan_to_num(year)
    around = uniform_filter(a, 17) / np.maximum(uniform_filter(cover.astype(np.float32), 17), 1e-3)
    j, i = np.nonzero(cover & ((a > 1.1 * around) | (a < 0.75 * around)) & (around > 0.005))
    bad = np.zeros_like(cover)
    for _ in range(2):                                      # the second time held against the true squares only
        lo, mid, hi = ring_of(year, j, i, bad)
        v = a[j, i]
        up, down = np.zeros(len(j)), np.zeros(len(j))
        for m in months:
            l1, m1, h1 = ring_of(m, j, i, bad)
            w = m[j, i]
            up += (w > MORE_M[0] * m1) & (w > MORE_M[1] * h1)
            down += (w < LESS_M[0] * m1) & (w < LESS_M[1] * l1)
        n = len(months)
        much = (v > MORE[0] * mid) & (v > MORE[1] * hi) & (up >= MONTHS * n)
        little = (v < LESS[0] * mid) & (v < LESS[1] * lo) & (down >= MONTHS * n)
        rim = (v > RIM[0] * mid) & (v > RIM[1] * hi) & (up >= RIM_MONTHS * n)
        A, B, C = (np.zeros_like(cover) for _ in range(3))
        A[j[much], i[much]] = B[j[little], i[little]] = C[j[rim], i[rim]] = True
        for _ in range(2):
            A |= binary_dilation(A, np.ones((3, 3))) & C
        bad = A | B
    return A, B


def find(folder, file=FILE):
    from scipy.ndimage import label
    n, months, grid = 0, [], None
    for f in sorted(Path(folder).glob('block*.npz')):
        z = np.load(f)
        grid = z['grid'].tolist() if 'grid' in z.files else grid
        k = z['n'].astype(np.float32)
        n = n + k
        months.append(z['cap'] / np.maximum(k, 1))
    much, little = find_in(months, n > 0.5 * n.max())
    j, i = np.nonzero(much | little)
    rows = {}
    for r, c in zip(j.tolist(), i.tolist()):
        rows.setdefault(str(r), []).append(c)
    spots = label(much | little, np.ones((3, 3)))[1]
    out = {'about': 'Squares of the Met Office radar composite that always show too much rain, or too little: nova/hyper/echoes.py',
           'made': f'{datetime.now(timezone.utc):%Y-%m-%d}', 'images': int(n.max()), 'months': len(months), 'squares': len(j),
           'too_little': int(little.sum()), 'spots': int(spots), 'grid': grid}
    Path(file).write_text(json.dumps(out)[:-1] + ', "rows": {\n' + ',\n'.join(f'"{r}": {json.dumps(c)}' for r, c in rows.items()) + '\n}}\n')
    return out


if __name__ == '__main__':
    {'count': count, 'find': lambda d: print(find(d))}[sys.argv[1]](sys.argv[2])
