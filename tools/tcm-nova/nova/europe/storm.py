"""From the models' air to the storm maps of one time over Europe.

Order of work, for each time:

  1. every model's own ingredients (ingredients.py), where they meet (fields.py) and what lies round about, at the scale the index
     learned them at;
  2. each model's chance of lightning from them (index.py), joined by the models' weights: `p_air`;
  3. the same air met by each ensemble member's rain, so that not knowing where the showers fall is part of the chance: `p_ens`;
  4. the two joined, the ensembles counting more with every day ahead, and set so that a chance means what it says
     (europe_index.json, `cal`): the chance of lightning within 40 km in the three hours around the time (chance.py);
  5. ICON-EU's own lightning potential, which sees the ice and water that charge a cloud, moves it up or down (`lpi`), and at the first
     two times the strikes already seen when the run began (seen.py);
  6. what a storm could bring there: hail, gusts, rotation, heavy rain, from the environment it would grow in.

ICON-EU and its ensemble end at 23.5 W, 62.5 E, 29.5 N and 70.5 N: over the last 300 km before that their share fades to nothing, so that
the map shows no edge there. Nothing here is drawn from the UK run: Europe has its own index, its own ground and its own seasons. What a chance means, the dangers,
the strikes seen and how sure it all is are worked out by the same code as the UK's, and at the end the UK run's own maps are laid
over the UK and Ireland (uk_run.py), so that a place reads the same on both.

The map holds every place whose lightning the site shows; round that box its corners are left empty (areas.py: BOX, reach).
"""
from __future__ import annotations

import math
from datetime import timedelta
from functools import lru_cache
from pathlib import Path

import numpy as np
from pyproj import Transformer
from scipy import ndimage

from ..config import EUROPE_GRID, GRIDS
from ..grid import Grid
from .. import chance as CH
from .. import dangers as DG
from .. import nova3 as N3
from .. import seen as SE
from ..dangers import ramp, sig
from ..nightly import force as NF
from . import areas as AR
from . import fields as F
from . import index as IX
from . import ingredients as I
from . import trees as T
from .models import smooth

GRID = EUROPE_GRID
STATIC = Path(__file__).with_name('ground.npz')
CELLS = 5                                                 # the index learned from half-degree cells: five of ours
WIDE = 7                                                  # its ground was coarser still: seven match it best (correlation 0.94 to 1.00)
STEP_H = 3
STEER_H = 21                                              # the hours ahead to which the steering wind is kept
NO_BUOYANCY = 10.0                                        # J/kg: with less CAPE than this there is nothing for a lid to hold down
LAT, LON, ROWS, COLS = 76.25, -62.75, 139, 284             # the cells of half a degree the index learned its surroundings from: the first one's middle
ICON = (29.5, 70.5, -23.5, 62.5)                          # south, north, west, east of what ICON-EU and its ensemble cover
FADE_KM = 300.0                                           # over which they fade out before that
BATCH = 12                                                # members of an ensemble worked out together
# the four things a storm needs, as bits of the `ingredients` map
MOISTURE, INSTABILITY, LIFT, SHEAR = 1, 2, 4, 8


@lru_cache(1)
def ground():
    """The still parts: height, roughness, land, distance from the coast, height above the country round about, slopes, place."""
    z = np.load(STATIC)
    g = Grid.get(GRID)
    lon, lat = g.lonlat
    o = {k: z[k].astype(np.float32) for k in ('h', 'rough', 'land', 'coast', 'rel', 'gx', 'gy')}
    o['land'] = o['land'] / 250
    o['lat'], o['lon'] = lat.astype(np.float32), lon.astype(np.float32)
    o['f'] = (2 * 7.292e-5 * np.sin(np.radians(lat))).astype(np.float32)
    o['_clim'], o['_freq'] = z['clim'].astype(np.float32) / 1000, z['freq'].astype(np.float32)
    at = [(z['first'][0] - lat) / 0.5, (lon - z['first'][1]) / 0.5]                      # on the half-degree lattice of usual lightning
    o['_at'] = lambda a: ndimage.map_coordinates(a, at, order=1, mode='nearest').astype(np.float32)
    o['_wide'] = {k: smooth(o[k], WIDE) for k in ('h', 'rough', 'land', 'coast', 'rel')}
    s, n, w, e = ICON
    k = 111.2 * np.cos(np.radians(lat))
    o['_icon'] = np.clip(np.minimum.reduce([(lat - s) * 111.2, (n - lat) * 111.2, (lon - w) * k, (e - lon) * k]) / FADE_KM, 0, 1).astype(np.float32)
    return o


@lru_cache(1)
def lattice():
    """The way from the map to the half-degree cells and back, for trees.around: ((neighbour, weights, columns), (neighbour, weights))."""
    g = Grid.get(GRID)
    x, y = Transformer.from_crs('EPSG:4326', g.crs, always_xy=True).transform(*np.meshgrid(LON + 0.5 * np.arange(COLS), LAT - 0.5 * np.arange(ROWS)))
    lon, lat = g.lonlat

    def corner(row, col, ny, nx):
        there = (row > -0.5) & (row < ny - 0.5) & (col > -0.5) & (col < nx - 0.5)
        row, col = np.clip(row, 0, ny - 1.001), np.clip(col, 0, nx - 1.001)
        j, i = np.floor(row).astype(np.int32), np.floor(col).astype(np.int32)
        return np.where(there, j * nx + i, -1).ravel().astype(np.int32), (row - j).ravel().astype(np.float32), (col - i).ravel().astype(np.float32)
    return (*corner((y - g.y0) / g.dx - 0.5, (x - g.x0) / g.dx - 0.5, *g.shape), g.nx), corner((LAT - lat) / 0.5, (lon - LON) / 0.5, ROWS, COLS)


def share(key, w):
    """A model's weight as a map: ICON-EU's and its ensemble's fades out before their edge."""
    return w * ground()['_icon'] if key.startswith('icon') else w


def usual(when, what='_clim'):
    """The usual lightning of the place at this time of the year (a share of days, or its density), between the half months."""
    g = ground()
    x = when.timetuple().tm_yday / 365.25 * 24 - 0.5
    i = math.floor(x)
    w = x - i
    a = g[what][i % 24] * (1 - w) + g[what][(i + 1) % 24] * w
    return g['_at'](np.log10(a + 1e-6)) if what == '_clim' else g['_at'](a)


def place(when):
    """The maps of `fields.GEO` and `fields.SEASON` for a time (UTC)."""
    g = ground()
    o = {k: g[k] for k in F.GEO if k != 'clim'}
    o['clim'] = usual(when)
    o.update(zip(F.SEASON, F.sun(g['lat'], g['lon'], when)))
    return o


def ground_maps():
    """The ground itself, to look at beside the forecast."""
    g = ground()
    return {k: blank(g[a]) for k, a in (('ground_height', 'h'), ('ground_rough', 'rough'), ('coast_km', 'coast'))}


def blank(a):
    """A map with nothing outside what the forecast reaches (areas.reach): NaN, or 0 for one of whole numbers."""
    a = np.asarray(a)
    return np.where(AR.reach(Grid.get(GRID)), a, np.nan if a.dtype.kind == 'f' else 0).astype(a.dtype)


def still(P):
    """The ground and the season as the index reads them, the ground at the scale it learned from."""
    w = ground()['_wide']
    return np.stack([w.get(k, P[k]) for k in F.GEO + F.SEASON])


def ingredients(m, rain, skt=None):
    """One model's maps (models.standard) -> its ingredients (len(I.NAMES), y, x), NaN where the model does not reach."""
    sh = m['t2'].shape
    fl = lambda a: a.reshape(a.shape[0], -1) if a.ndim == 3 else a.ravel()               # noqa: E731
    sk = m.get('skt', skt)
    sk = m['t2'] if sk is None else np.where(np.isfinite(sk), sk, m['t2'])
    out = I.columns(fl(m['T']), fl(m['RH']), fl(m['U']), fl(m['V']), fl(m['ps']), fl(m['t2']), fl(m['d2']), fl(sk), fl(m['u10']), fl(m['v10']),
                    fl(np.nan_to_num(rain)))
    return out.reshape((len(I.NAMES),) + sh)


def meeting(m, g=None):
    """Where the ingredients meet: winds coming together, fronts, the ground lifting the wind (fields.dynamics), at the scale the
    index learned them at: compared on one GFS run taken apart both ways, they are alike to a correlation of 0.87 to 0.97 with
    the same spread (22 December 2026). g: the ground (gx, gy, f) of the maps in m where they are not this model's own, as the
    snow model's are not: ten-kilometre cells as well."""
    g = ground() if g is None else g
    lev = {p: k for k, p in enumerate(I.WLEV)}
    tl = {p: k for k, p in enumerate(I.LEV)}
    s = lambda a: smooth(a, CELLS)                                                       # noqa: E731
    e2 = 100 * np.exp(17.67 * ((m['d2'] - 273.15) / (m['d2'] - 29.65) - (m['t2'] - 273.15) / (m['t2'] - 29.65)))
    M = {'u10': m['u10'], 'v10': m['v10'], 't850': m['T'][tl[850]], 't500': m['T'][tl[500]],
         'r850': F.mixing(m['T'][tl[850]], m['RH'][tl[850]], 850.0), 'r2': F.mixing(m['t2'], e2, m['ps']), 'mslp': m['mslp']}
    for p in (850, 500, 300):
        M[f'u{p}'], M[f'v{p}'] = m['U'][lev[p]], m['V'][lev[p]]
    M = {k: s(v) for k, v in M.items()}
    dx = GRIDS[GRID]['dx']
    d = F.dynamics(dict(M, f=g['f']), g['gx'], g['gy'], dx, dx, k=4)
    up = [F.DYN.index(k) for k in ('upslope', 'oromoist')]
    out = smooth(d, CELLS)
    out[up] = smooth(d[up], WIDE)                         # what the ground does to the wind is the roughest of them
    return out


def learnt_scale(X):
    """Ingredient maps at the scale the index learned from: half a degree. The height of free convection counts as out of reach
    where a quarter of the ground around has none, as it did in the learning."""
    out = smooth(X, CELLS)
    k = I.NAMES.index('lfc_z')
    has = smooth(np.where(np.isfinite(X[I.NAMES.index('mu_cape')]), np.isfinite(X[k]).astype(np.float32), np.nan), CELLS)
    out[k] = np.where(has >= 0.75, out[k], np.nan)
    return out


def surroundings(X):
    """What lies round about, from the ingredients at the learned scale (`learnt_scale`): the rain of the half-degree cells three by three and five by
    five, and the most of the three by three; how buoyant the air is round about, and how much of that where the cloud is cold enough to
    charge. In the order of index.AROUND."""
    root = lambda k: np.sqrt(np.clip(X[I.NAMES.index(k)], 0, None))                      # noqa: E731
    R = np.stack([X[I.NAMES.index('precip')], root('mu_cape'), root('cape_cold')]).astype(np.float32)
    a = T.around(R.reshape(3, -1), *lattice(), (ROWS, COLS))
    return np.stack([a[0, 0], a[0, 1], a[0, 2], a[1, 0], a[2, 1], a[2, 2]]).reshape((len(IX.AROUND),) + X.shape[1:])


def logit(p):
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return np.log(p / (1 - p))


def pooled(parts, weights):
    """The weighted mean of maps, each counted only where it has a value. weights: numbers, or maps themselves (`share`)."""
    num = den = 0.0
    for k, a in parts.items():
        ok = np.isfinite(a)
        num = num + np.where(ok, a, 0) * weights[k]
        den = den + ok * weights[k]
    with np.errstate(invalid='ignore', divide='ignore'):
        return np.where(den > 0, num / den, np.nan).astype(np.float32)


def with_surroundings(rain):
    """An ensemble's rain (members, y, x; mm/h), a few members at a time, at the learned scale and with what of it lies round about: the numbers
    index.RAIN, as index.Members.chance wants them."""
    for k in range(0, len(rain), BATCH):
        r = T.boxes(np.asarray(rain[k:k + BATCH], np.float32), CELLS)
        r = r.reshape(len(r), -1)
        yield np.concatenate([r[:, None], T.around(r, *lattice(), (ROWS, COLS))], 1)


@lru_cache(1)
def here():
    """How much oftener or less often than elsewhere lightning comes round each place for the same index, as a step in the odds (europe_index.json
    `place`, every second degree): what no model gets right everywhere, found by setting past forecasts against the strikes that came."""
    p, g = IX.spec().get('place'), ground()
    if not p:
        return np.float32(0)
    at = [(p['north'] - g['lat']) / p['step'], (g['lon'] - p['west']) / p['step']]
    return ndimage.map_coordinates(np.asarray(p['odds'], np.float32), at, order=1, mode='nearest')


def calibrated(L, lead_h, P, which='thunder'):
    """The index -> a chance that means what it says: europe_index.json `cal`, by lead (hours) and by how high the sun gets, and `place`. which:
    'thunder' or 'lightning' for the models and ensembles together, 'air' for single runs alone, 'ens' for the ensembles' members alone."""
    c = IX.spec().get('cal', {})
    c = c.get(which) or c.get('thunder')
    if not c:
        return sig(L)
    at = lambda k: np.interp(lead_h, c['leads'], c[k])                                   # noqa: E731
    return sig(at('a') + at('b') * L + at('c') * (P['sunmax'] - 0.5) + here())


def within_10km(p, lead_h):
    """The chance of lightning within 10 km that goes with a chance within 40 km, by the two fits of `cal`."""
    c = IX.spec()['cal']
    a, b, a2, b2 = (np.interp(lead_h, c[w]['leads'], c[w][k]) for w in ('thunder', 'lightning') for k in 'ab')
    return sig(a2 + b2 * (logit(p) - a) / b)


def flashing(p, lpi, lead_h):
    """The chance `p` once ICON-EU's lightning potential within 40 km has had its say (europe_index.json, `lpi`): more where it is more than usual for
    such a chance, less where it is less. It is worked out from the water, the soft hail and the updraught in the model's own clouds,
    which nothing else here knows."""
    c = IX.spec().get('lpi')
    if lpi is None or not c:
        return p
    n = 2 * int(CH.KM * 1000 / GRIDS[GRID]['dx']) + 1
    x = np.log(ndimage.maximum_filter(np.nan_to_num(np.clip(lpi, 0, None)), n) + c['eps'])
    z = logit(p)
    w = np.interp(lead_h, c['leads'], c['w']) * ground()['_icon']
    return np.where(np.isfinite(lpi) & np.isfinite(p), sig(z + w * (x - np.interp(z, c['z'], c['x']))), p).astype(np.float32)


def to_earth(winds):
    """A wind along the map's x and y -> towards east and north."""
    g = Grid.get(GRID)
    c, s, (x, y) = np.cos(g.grid_convergence), np.sin(g.grid_convergence), winds
    return x * c - y * s, y * c + x * s


def seen_already(st, init, lead_h, winds):
    """What the strikes seen when the run began say of this time (seen.py), as f(p): (within 40 km, within 10 km), or None. winds: the
    steering wind along the map's x and y."""
    return SE.chance(st, init, lead_h, Grid.get(GRID), *to_earth(winds), (N3.combine_spec() or {}).get('seen'), lambda p: within_10km(p, lead_h))


def hazards(p, E, D, m, wet, P):
    """What a storm could bring, from the air it would grow in: the chance of thunder times the share of storms that bring it in such
    air (dangers.py, the same for all of TCM NOVA). E: pooled ingredients by name, D: dynamics by name, m: pooled winds."""
    G = DG.given_storm(dict(E, um=m['u850'], vm=m['v850'], **{k: m[k] for k in ('u10', 'v10', 'w700')}))
    o = {k: p * G[k] for k in DG.SHARES}
    o.update({'scp': G['scp'], 'stp': G['stp'], 'storm_gust': G['gust'], 'hail_size_max_cm': np.where(p > 0.05, G['hail_cm'], 0)})
    o['p_hail_any'] = p * DG.any_hail(E, IX.spec().get('hazards'))                       # at the place itself, as the airports saw it; the others: within 40 km
    o['p_severe'] = DG.severe(o)
    o['p_heavy_rain'] = DG.heavy_rain(p, wet, E['pw'], E['rh_mid'])
    slow = np.hypot(m['mean_u'] - m['u850'], m['mean_v'] - m['v850'])                    # new storms forming upwind as fast as old ones move off
    o['p_training'] = p * ramp(-slow, -10, -3) * ramp(E['pw'], 18, 32)
    return o


def present(E, D, P):
    """Which of the four ingredients are there: as much of each as three in four of the past storms had at this time of the year
    (europe_index.json `needs`, by how high the sun gets). -> bits, int8."""
    n = IX.spec().get('needs')
    s = P['sunmax']
    q = (lambda k: np.interp(s, n['sunmax'], n[k])) if n else (lambda k: {'r_ml': 3 + 5 * s, 'cape_cold': 8 + 60 * s, 'shear_06': 0 * s + 10,
                                                                          'conv10': 0 * s + 1.5, 'upslope': 0 * s + 1.0}[k])
    out = np.zeros(s.shape, np.int8)
    out |= np.where(E['r_ml'] >= q('r_ml'), MOISTURE, 0).astype(np.int8)
    out |= np.where(E['cape_cold'] >= q('cape_cold'), INSTABILITY, 0).astype(np.int8)
    lift = np.logical_or.reduce([D[k] >= q(k) for k in (n['lift'] if n else ('conv10', 'upslope'))])
    out |= np.where(lift, LIFT, 0).astype(np.int8)
    out |= np.where(E['shear_06'] >= q('shear_06'), SHEAR, 0).astype(np.int8)
    return out


def share_ens(lead_h):
    """How much the ensembles count against the single runs, by hours ahead (europe_index.json `ens_share`)."""
    s = IX.spec().get('ens_share', {'leads': [0, 24, 48, 72, 96], 'share': [0.25, 0.35, 0.5, 0.6, 0.7]})
    return float(np.interp(lead_h, s['leads'], s['share']))


def rain_3h(now, after, k='rain'):
    """The rain that goes with a time: the mean of the three hours before and the three after."""
    a, b = (now or {}).get(k), (after or {}).get(k)
    return b if a is None else a if b is None else 0.5 * (a + b)


def frame(det, det_after, ens, vt, lead_h, wdet, wens, st=None, init=None):
    """det, det_after: {model: maps at vt, and three hours on}, ens: {ensemble: rain (members, y, x) around vt}, st: the strikes of the
    three hours before the run began at `init` (seen.before). -> (fields, meta)."""
    P = place(vt)
    weights, wdet, wens = wdet, {k: share(k, v) for k, v in wdet.items()}, {k: share(k, v) for k, v in wens.items()}
    skt = pooled({k: m['skt'] for k, m in det.items() if 'skt' in m}, wdet) if any('skt' in m for m in det.values()) else None
    raw, big, dyn, by, L = {}, {}, {}, {}, {}
    geo = still(P)
    for k, m in det.items():
        rain = rain_3h(m, det_after.get(k))
        if rain is None:
            continue
        raw[k] = ingredients(m, rain, skt)
        big[k] = learnt_scale(raw[k])
        dyn[k] = meeting(m)
        by[k] = surroundings(big[k])
        big[k][0] = blank(big[k][0])                                                      # no chance is worked out beyond, only the air is there
        L[k] = IX.logit(np.concatenate([big[k], dyn[k], geo, by[k]]))
    if not L:
        return None, {'why': 'no model had this time'}
    w = {k: wdet[k] for k in L}
    Ld = pooled(L, w)
    # the ensembles: each member's rain in the pooled air
    pe = {}
    if ens:
        met = IX.Members(np.concatenate([pooled(big, w), pooled(dyn, w), geo, pooled(by, w)]))
        for k, r in ens.items():
            pe[k] = met.chance(with_surroundings(r))
        Le = logit(pooled(pe, wens))
        s = np.where(np.isfinite(Le), share_ens(lead_h), 0)
        Lall = (1 - s) * Ld + s * np.nan_to_num(Le)
    else:
        Lall = Ld
    out = {'p_thunder': flashing(calibrated(Lall, lead_h, P), (det.get('icon_eu') or {}).get('lpi'), lead_h), 'p_air': calibrated(Ld, lead_h, P, 'air')}
    out['p_thunder'] = NF.trim('europe', out['p_thunder'], lead_h)                         # what the nights since have taught (nova/nightly/)
    out['p_lightning'] = within_10km(out['p_thunder'], lead_h)
    if ens:
        out['p_ens'] = calibrated(np.where(np.isfinite(Le), Le, np.nan), lead_h, P, 'ens')
    mean = lambda fn: pooled({k: fn(m) for k, m in det.items() if k in L}, w)             # noqa: E731
    wl = {p: i for i, p in enumerate(I.WLEV)}
    steer = [mean(lambda m, c=c: m[c][[wl[p] for p in (850, 700, 500)]].mean(0)) for c in 'UV']
    if lead_h <= STEER_H:                                 # kept for the hours made from this run (nova/hourly.py), towards east and north
        out['steer_u'], out['steer_v'] = to_earth(steer)
    said = seen_already(st, init, lead_h, steer) if st is not None else None
    if said:
        gone = np.isnan(out['p_thunder'])
        out['p_model'] = out['p_thunder']                                                 # the chance before the strikes had their say
        out['p_thunder'], out['p_lightning'] = (np.where(gone, np.nan, a) for a in said(out['p_thunder']))
    out['p_lightning'] = np.minimum(out['p_lightning'], out['p_thunder'])
    # the usual chance of thunder on a day at this time of the year: the share of days with recorded lightning, times how many
    # as many a denser network of receivers finds (our own archive, November and December 2026)
    out['p_usual'] = 1 - (1 - np.clip(usual(vt, '_freq'), 0, 0.95)) ** IX.spec().get('usual_scale', 1.6)
    # the environment, at full detail
    E = dict(zip(I.NAMES, pooled(raw, w)))
    D = dict(zip(F.DYN, pooled(dyn, w)))
    W = {'u10': mean(lambda m: m['u10']), 'v10': mean(lambda m: m['v10']), 'u850': mean(lambda m: m['U'][wl[850]]), 'v850': mean(lambda m: m['V'][wl[850]]),
         'w700': mean(lambda m: np.hypot(m['U'][wl[700]], m['V'][wl[700]])),
         'mean_u': mean(lambda m: m['U'][[wl[p] for p in (850, 700, 500, 300)]].mean(0)), 'mean_v': mean(lambda m: m['V'][[wl[p] for p in (850, 700, 500, 300)]].mean(0))}
    p = out['p_thunder']
    lift = 1 + 0.8 * np.nan_to_num(p)                                                     # a map this coarse smears the heart of a shower out
    wet = ramp(E['precip'] * lift, 2, 6)
    if ens:                                                                               # the share of all the members that reach here
        some, every = np.zeros(p.shape, np.float32), np.zeros(p.shape, np.float32)
        for k, r in ens.items():
            r, u = T.boxes(np.asarray(r, np.float32), 3), share(k, np.float32(1))
            some += (r * lift >= 10 / 3).sum(0) * u
            every += np.isfinite(r).sum(0) * u
        wet = np.where(every > 0, some / np.maximum(every, 1e-6), wet)
    out.update(hazards(p, E, D, W, wet, P))
    dens = IX.strikes(E)
    if dens is not None:
        out['flash_density'] = CH.within_25km(p, out['p_lightning']) * dens / STEP_H      # strikes per km2 and hour
    g = {k: m['gust'] for k, m in det.items() if 'gust' in m and k in L}
    out['gust_max'] = np.fmax(pooled(g, w) if g else 0, np.where(p > 0.05, out['storm_gust'], 0))
    out['precip'] = E.pop('precip')
    out['ingredients'] = present(E, D, P)
    out['uncertainty'], out['confidence'] = CH.agreement([calibrated(a, lead_h, P, 'air') for a in L.values()] + [calibrated(logit(a), lead_h, P, 'ens') for a in pe.values()], lead_h)
    names = {'mu_cape': 'mu_cape', 'ml_cape': 'ml_cape', 'sb_cape': 'sb_cape', 'mu_cin': 'mu_cin', 'ml_cin': 'ml_cin', 'cape_cold': 'cape_cold', 'cape_03': 'cape_0_3km',
             'el_t': 'el_temp', 'el_z': 'el_height', 'lcl_z': 'cloud_base_height', 'li': 'lifted_index', 'lapse_03': 'lapse_0_3km', 'lapse_75': 'lapse_700_500',
             't500': 't500', 't850': 't850', 'skt_t850': 'sea_air', 'r_ml': 'moisture', 'pw': 'pw', 'rh_mid': 'rh_mid', 'dthe': 'dthe', 'dcape': 'dcape',
             'fzl': 'freezing_height', 'kindex': 'kindex', 'shear_01': 'shear_0_1km', 'shear_06': 'shear_0_6km', 'srh_01': 'srh_0_1km', 'srh_03': 'srh_0_3km', 'wmaxshear': 'wmaxshear'}
    out.update({b: E[a] for a, b in names.items()})
    out.update({'conv10': D['conv10'], 'moisture_conv': D['mfc'], 'front': D['front'], 'upslope': D['upslope'], 'warm_adv': D['tadv850'],
                'vort_adv': D['vadv500'], 'div300': D['div300'], 'mslp': mean(lambda m: m['mslp'])})
    out['wbz'] = mean(lambda m: I.wet_bulb_zero(m['T'], m['RH'], m['ps'], m['t2'], m['d2']))
    for a, b in (('mu_cin', 'mu_cape'), ('ml_cin', 'ml_cape')):
        out[a] = np.where(np.nan_to_num(out[b]) >= NO_BUOYANCY, out[a], np.nan)
    i = det.get('icon_eu') or {}
    out.update({k: i[k] for k in ('lpi', 'htop_con') if k in i})
    out.update({k: v for k, v in (det.get('gfs') or {}).items() if k in ('qc_path', 'qi_path', 'qr_path', 'qg_path', 'slw_max_gm3', 'droplet_re_um', 'ice_re_um', 'charging_index')})
    out['sun'] = np.clip(P['sun'], 0, 1)
    for k in out:
        if k.startswith('p_') or k == 'confidence':
            out[k] = np.where(np.isfinite(out[k]), np.clip(out[k], 0, 1), np.nan)
    meta = {'models': {k: round(float(weights[k]), 1) for k in w}, 'ensembles': {k: int(r.shape[0]) for k, r in ens.items()}, 'ens_share': round(share_ens(lead_h), 2) if ens else 0,
            'neighbourhood_km': CH.KM, 'window_min': CH.MINUTES}
    if said:
        meta['strikes_seen'] = {'strikes': len(st['strikes']), 'every_network_heard': st['whole']}
    return {k: blank(v if v.dtype == np.int8 else np.asarray(v, np.float32)) for k, v in out.items()}, meta


def times(init, leads):
    return [(h, init + timedelta(hours=h)) for h in leads]
