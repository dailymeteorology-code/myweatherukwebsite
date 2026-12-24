"""Build MWUK FROST's ground data on its two grids. Run once, on the PC that has the inputs; the result is committed beside the
package, so a run anywhere (GitHub's servers) needs nothing else.

    python -m frost.static_build uk|eu [folder]

    static/dem2km.npy, dem5km_eu.npy    int16 (ny, nx): each cell's mean height (m), 0 at sea, row 0 = north
    static/cells.npz, cells_eu.npz      the land cells the model works on:
                                          idx    flat index in the grid (row by row)
                                          z      mean height (m), zmax the highest point in the cell, zstd the spread

The UK and Ireland come from the 250 m Copernicus DEM (GLO-90, area means, as the Graphic Studio uses), Europe from the 2.5 km heights
and land made of the same data for TCM NOVA. Of Europe, the cells between 33.4 and 72 N and 26.2 W and 46.3 E are kept.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
from pyproj import Transformer

from .config import GRIDS, STATIC, proj

DEM = Path('D:/MyWeatherUK-data/studio')
UKIE = Path('D:/MyWeatherUK-data/modeldata/static/ukie_mask.npy')
FINE = Path('D:/TCM-NOVA/europe')                       # fine_h.npy, fine_land.npy: EPSG:3035, 2.5 km from x 1900, y 800 km, row 0 = south
KEEP = (33.4, 72.0, -26.2, 46.3)


def uk():
    G = GRIDS['uk']
    meta = json.loads((DEM / 'dem-250m.json').read_text())
    dem = np.fromfile(DEM / 'dem-250m.i16', dtype='<i2').reshape(meta['ny'], meta['nx']).astype(np.float32)
    nx, ny = G['nx'], G['ny']
    tr = Transformer.from_crs('EPSG:4326', proj('uk'), always_xy=True)
    n = nx * ny
    s1, s2, cnt = np.zeros(n), np.zeros(n), np.zeros(n)
    zmax = np.full(n, -1e9)
    lons = meta['lon0'] + np.arange(meta['nx']) * meta['dlon']
    for r0 in range(0, meta['ny'], 200):                   # in bands, to keep memory down
        rows = np.arange(r0, min(r0 + 200, meta['ny']))
        lat = meta['lat0'] - rows * meta['dlat']
        LON, LAT = np.meshgrid(lons, lat)
        x, y = tr.transform(LON.ravel(), LAT.ravel())
        col = np.rint((x - G['x0']) / G['dx']).astype(np.int64)
        row = np.rint((G['y_top'] - y) / G['dx']).astype(np.int64)
        ok = (col >= 0) & (col < nx) & (row >= 0) & (row < ny)
        k = row[ok] * nx + col[ok]
        v = np.maximum(dem[rows[0]:rows[-1] + 1].ravel()[ok], 0)                           # the sea is 0, never below
        s1 += np.bincount(k, v, minlength=n)
        s2 += np.bincount(k, v * v, minlength=n)
        cnt += np.bincount(k, minlength=n)
        np.maximum.at(zmax, k, v)
    have = cnt > 0
    mean = np.where(have, s1 / np.maximum(cnt, 1), 0.0)
    std = np.where(have, np.sqrt(np.maximum(s2 / np.maximum(cnt, 1) - mean ** 2, 0)), 0.0)
    land = np.load(UKIE).astype(bool).ravel()               # UK, Ireland, Isle of Man, Channel Islands
    idx = np.nonzero(land & have)[0]
    return np.rint(mean).astype(np.int16).reshape(ny, nx), idx, {k: v[idx].astype(np.float32) for k, v in (('z', mean), ('zmax', zmax), ('zstd', std))}


def eu():
    """Europe's grid is not the 2.5 km map's: every 2.5 km point goes to the 5 km cell it lies in."""
    G = GRIDS['eu']
    nx, ny = G['nx'], G['ny']
    h, land = np.load(FINE / 'fine_h.npy'), np.load(FINE / 'fine_land.npy')
    land = np.where(np.isfinite(land), land, np.nan_to_num(h) > 0)
    h = np.where(land > .05, np.maximum(np.nan_to_num(h), -30), 0)
    x, y = 1900e3 + 2500 * (np.arange(h.shape[1]) + .5), 800e3 + 2500 * (np.arange(h.shape[0]) + .5)
    tr = Transformer.from_crs('EPSG:3035', proj('eu'), always_xy=True)
    n = nx * ny
    s1, s2, sl, cnt, zmax = np.zeros(n), np.zeros(n), np.zeros(n), np.zeros(n), np.full(n, -1e9)
    for r in range(0, h.shape[0], 200):
        X, Y = np.meshgrid(x, y[r:r + 200])
        a, b = tr.transform(X.ravel(), Y.ravel())
        col, row = np.rint((a - G['x0']) / G['dx']).astype(np.int64), np.rint((G['y_top'] - b) / G['dx']).astype(np.int64)
        ok = (col >= 0) & (col < nx) & (row >= 0) & (row < ny)
        k, v = (row * nx + col)[ok], h[r:r + 200].ravel()[ok].astype(np.float64)
        s1 += np.bincount(k, v, minlength=n)
        s2 += np.bincount(k, v * v, minlength=n)
        sl += np.bincount(k, land[r:r + 200].ravel()[ok], minlength=n)
        cnt += np.bincount(k, minlength=n)
        np.maximum.at(zmax, k, v)
    c = np.maximum(cnt, 1)
    mean, part = s1 / c, sl / c
    std = np.sqrt(np.maximum(s2 / c - mean ** 2, 0))
    i = np.arange(n)
    lon, lat = Transformer.from_crs(proj('eu'), 'EPSG:4326', always_xy=True).transform(G['x0'] + i % nx * G['dx'], G['y_top'] - i // nx * G['dx'])
    idx = np.flatnonzero((part >= .5) & (cnt > 0) & (lat >= KEEP[0]) & (lat <= KEEP[1]) & (lon >= KEEP[2]) & (lon <= KEEP[3]))
    i16 = lambda a: np.rint(a).astype(np.int16)                                                    # noqa: E731
    return i16(np.where(part >= .05, mean, 0)).reshape(ny, nx), idx, {'z': i16(mean[idx]), 'zmax': i16(zmax[idx]), 'zstd': i16(std[idx])}


def main(region, folder=STATIC):
    from .grid import FILES
    dem, idx, cells = {'uk': uk, 'eu': eu}[region]()
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    np.save(folder / FILES[region][1], dem)
    np.savez_compressed(folder / FILES[region][0], idx=idx.astype(np.int32), **cells)
    print(f"{region}: {dem.shape[0]} x {dem.shape[1]}, {idx.size} land cells, highest {cells['z'].max():.0f} m, highest point {cells['zmax'].max():.0f} m")


if __name__ == '__main__':
    main(*sys.argv[1:])
