"""The cells MWUK FROST works on, their heights, and each model's own ground: the real heights smoothed to the model's resolution,
which is what its snow line sees. The UK and Ireland have 2 km cells, Europe 5 km."""
from __future__ import annotations

from pathlib import Path

import numpy as np
from pyproj import Transformer
from scipy import ndimage

from .config import GRIDS, STATIC, proj

FILES = {'uk': ('cells.npz', 'dem2km.npy'), 'eu': ('cells_eu.npz', 'dem5km_eu.npy')}


def isles(lat, lon):
    """1 over the British Isles, 0 elsewhere: the box the rain-or-snow rule was fitted with."""
    lat, lon = np.asarray(lat), np.asarray(lon)
    return ((lat > 49.85) & (lat < 61) & (lon > -11) & (lon < 1.8) & ~((lat < 50.95) & (lon > 1.2)) & ~((lat < 50.5) & (lon > 0))
            & ~((lat < 50) & (lon > -4))).astype(np.float32)


def nova_static():
    """The ground of Europe at 10 km (row 0 = south): height, coast (km, positive inland) and more. TCM NOVA's first map of Europe,
    which this model was fitted with and keeps, whatever map the storms are now worked out on."""
    import nova
    return np.load(Path(nova.__file__).resolve().parent / 'europe' / 'static.npz')


def air_ground():
    """The still parts of the map of the air (nova's eu10km, which nova_static is on): height (m), land (a share), coast (km inland),
    slopes, latitude and longitude, the turning of the earth, and what the rain-or-snow rule asks of a place."""
    from nova.grid import Grid
    z = nova_static()
    lon, lat = Grid.get('eu10km').lonlat
    o = {k: z[k].astype(np.float32) for k in ('h', 'land', 'coast', 'gx', 'gy')}
    o['land'] = o['land'] / 250
    o['lat'], o['lon'] = lat.astype(np.float32), lon.astype(np.float32)
    o['f'] = (2 * 7.292e-5 * np.sin(np.radians(lat))).astype(np.float32)
    o['sea'] = o['land'] < 0.5
    o['near_sea'] = np.exp(-np.maximum(o['coast'], 0) / 60.0).astype(np.float32)
    o['isles'] = isles(o['lat'], o['lon'])
    return o


class Cells:
    """Values at the land cells are arrays of `n`; `full` puts them back on the map. A readers' grid too: shape and lonlat."""

    def __init__(self, region='uk'):
        self.region, self.grid = region, GRIDS[region]
        g = self.grid
        c = np.load(STATIC / FILES[region][0])
        self.idx = c['idx'].astype(np.int64)
        self.z, self.zmax, self.zstd = (c[k].astype(np.float32) for k in ('z', 'zmax', 'zstd'))
        self.n = self.idx.size
        x = g['x0'] + (self.idx % g['nx']) * g['dx']
        y = g['y_top'] - (self.idx // g['nx']) * g['dx']
        lon, lat = Transformer.from_crs(proj(region), 'EPSG:4326', always_xy=True).transform(x, y)
        self.lat, self.lon = np.asarray(lat, np.float64), np.asarray(lon, np.float64)
        ex, ey = Transformer.from_crs(proj(region), 'EPSG:3035', always_xy=True).transform(x, y)
        S = nova_static()
        self.i10 = np.clip(np.floor((ey - 1300000) / 10000), 0, 419).astype(np.int64)       # the 10 km cell each lies in
        self.j10 = np.clip(np.floor((ex - 2400000) / 10000), 0, 509).astype(np.int64)
        coast = S['coast'][self.i10, self.j10].astype(np.float32)
        self.sea = np.exp(-np.maximum(coast, 0) / 60.0).astype(np.float32)                  # 1 at the coast, 0.37 sixty km inland
        self.isles = isles(self.lat, self.lon)
        self._ground = {}
        # what the readers of nova.sources_dwd ask of a grid
        self.name, self.nx, self.ny, self.shape = f'frost-{region}', self.n, 1, (self.n,)
        self.lonlat = (self.lon, self.lat)

    def ground(self, res_km):
        """A model's ground at the cells: the real heights smoothed to its resolution."""
        if res_km <= self.grid['dx'] / 1000.0 + 0.5:
            return self.z
        if res_km not in self._ground:
            dem = np.load(STATIC / FILES[self.region][1]).astype(np.float32)
            sigma = 0.5 * res_km / (self.grid['dx'] / 1000.0)      # a model resolves about twice its spacing
            self._ground[res_km] = ndimage.gaussian_filter(dem, sigma, mode='nearest').ravel()[self.idx].astype(np.float32)
        return self._ground[res_km]

    def full(self, values, fill=np.nan):
        """Values at the cells as the whole map (row 0 = north)."""
        out = np.full(self.grid['nx'] * self.grid['ny'], fill, np.float32)
        out[self.idx] = values
        return out.reshape(self.grid['ny'], self.grid['nx'])

    def around(self, values, km):
        """The mean of values over the land within about `km` of each cell (gaps left out)."""
        if km < 0.75 * self.grid['dx'] / 1000.0:
            return values
        a = self.full(values)
        ok = np.isfinite(a).astype(np.float32)
        a = np.where(ok > 0, a, 0)
        size = max(3, int(round(km / (self.grid['dx'] / 1000.0))) | 1)                      # twice a running mean: nearly round, edges soft
        f = lambda v: ndimage.uniform_filter(ndimage.uniform_filter(v, size, mode='constant'), size, mode='constant')   # noqa: E731
        with np.errstate(invalid='ignore', divide='ignore'):
            out = (f(a) / f(ok)).ravel()[self.idx]
        return np.where(np.isfinite(values), out, np.nan).astype(np.float32)
