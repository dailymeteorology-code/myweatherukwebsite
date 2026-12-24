"""The areas Europe's map is looked at by: Europe with the Atlantic beside it, and North Africa. A page opened on one of them says how high the
risk goes there, not somewhere else on the map, so the highest value of every map is kept for each. The two share the Mediterranean's south.
src/lib/stormArea.js has the same limits (its `holds`), src/lib/novaAreas.js the same LOWEST, and the lightning archive's regions reach as far."""
from __future__ import annotations

from functools import lru_cache

import numpy as np

from ..grid import Grid

EUROPE = {'south': 34.0}
NAFRICA = {'north': 37.6, 'west': -26.0, 'east': 40.0}
LOWEST = {'ml_cin', 'mu_cin', 'lifted_index', 'el_temp', 't500', 'cloud_base_height', 'confidence'}          # of these the lowest value counts


@lru_cache(4)
def masks(name):
    """{area: which cells of the map `name` are in it}; none for a map that is not Europe's."""
    g = Grid.get(name)
    if g.crs != 'EPSG:3035':
        return {}
    lon, lat = g.lonlat
    return {'europe': lat >= EUROPE['south'], 'nafrica': (lat <= NAFRICA['north']) & (lon >= NAFRICA['west']) & (lon <= NAFRICA['east'])}


def highest(a, where, low=False):
    """The highest value of a map in each area (low: the lowest), short enough for a manifest."""
    out = {}
    for k, m in where.items():
        v = np.asarray(a)[m]
        v = v[np.isfinite(v)] if v.dtype.kind == 'f' else v
        out[k] = float(f'{float(v.min() if low else v.max()):.4g}') if v.size else None
    return out


def note(at, name, a, where):
    """Writes them down with the time or the day the map belongs to: at['areas'][area][name]."""
    for k, v in highest(a, where, name in LOWEST).items():
        at.setdefault('areas', {}).setdefault(k, {})[name] = v
