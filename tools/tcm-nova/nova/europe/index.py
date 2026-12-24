"""The chance of lightning from one model's air, over Europe, the Atlantic beside it and North Africa: boosted trees and two small networks that
learned from 434 days of GFS (2021 to 2025) against the WWLLN record of lightning (WGLC, Kaplan & Lau, CC BY 4.0), tested year by year on
years they had not seen (docs/EUROPE.md). What they learned is in storm_index.npz (fit3/wide_learn.py); how their answer is turned into a
chance that means what it says, and the smaller fits, in europe_index.json (fit3/wide_fit.py and europe_fit.py).

The trees and the networks see 71 numbers of each place: the 40 ingredients of its column (ingredients.py), the 12 measures of where they meet
and the 13 of the ground and the season (fields.py), and 6 of what lies round about (storm.surroundings): on days not seen that told more
than anything else that was tried. Trees and networks err in different ways, and the mean of the two is better than either.
"""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

import numpy as np

from . import fields as F
from . import ingredients as I
from . import trees as T

FILE = Path(__file__).with_name('europe_index.json')
LEARNED = Path(__file__).with_name('storm_index.npz')
AROUND = ('rain3', 'rain5', 'rainx', 'cape3', 'cold3', 'coldx')      # storm.surroundings
RAIN = ('precip', 'rain3', 'rain5', 'rainx')              # what an ensemble's member has of its own
NAMES = I.NAMES + F.DYN + F.GEO + F.SEASON + AROUND       # the order the maps are stacked in
SQRT = {'mu_cape', 'ml_cape', 'sb_cape', 'cape_cold', 'cape_03', 'dcape', 'wmaxshear', 'rough', 'h'}
LOG = {'precip', 'rain3', 'rain5', 'rainx'}
NEG = {'mu_cin', 'ml_cin'}
OUT_OF_REACH = 8000.0                                     # m: the height of free convection of air that never becomes buoyant
_S = {}


def spec():
    if 's' not in _S:
        _S['s'] = json.loads(FILE.read_text())
    return _S['s']


@lru_cache(1)
def learned():
    """The trees and the networks, each network's numbers beside the scale it learned them on."""
    z = np.load(LEARNED)
    if [str(n) for n in z['names']] != list(NAMES):
        raise ValueError('storm_index.npz was learned from other numbers than the engine makes')
    o = {k: z[k] for k in ('V', 'lo', 'hi', 'mean', 'std')}
    o['F'], o['C'] = np.maximum(z['F'], 0).astype(np.int32), np.where(z['F'] < 0, np.inf, z['C']).astype(np.float32)      # -1: a node that does not split
    o['base'] = float(z['base'])
    o['nets'] = [{'W': z[f'W{j}'], 'b': z[f'b{j}'], 'v': z[f'v{j}'], 'c': float(z[f'c{j}'])} for j in range(int(z['nets']))]
    return o


def one(a, n):
    """One of the numbers as the networks take it in, before scaling."""
    a = np.asarray(a, np.float32)
    if n == 'lfc_z':
        return np.where(np.isfinite(a), a, np.float32(OUT_OF_REACH))
    if n in SQRT:
        return np.sqrt(np.clip(a, 0, None))
    if n in LOG:
        return np.log(np.float32(0.02) + np.clip(a, 0, None))
    return -np.sqrt(np.clip(-a, 0, 400)) if n in NEG else a


def transform(X, names):
    """(..., len(names)) of raw numbers -> the networks' inputs before scaling. Also used in the fitting."""
    Z = np.empty(X.shape, np.float32)
    for i, n in enumerate(names):
        Z[..., i] = one(X[..., i], n)
    return Z


def even(X, names=NAMES):
    """Raw numbers (len(names), cells) -> on the even scale the networks learned, what is missing in the middle of it."""
    s, Z = learned(), np.empty(X.shape, np.float32)
    for i, n in enumerate(names):
        k = NAMES.index(n)
        Z[i] = np.nan_to_num((np.clip(one(X[i], n), s['lo'][k], s['hi'][k]) - s['mean'][k]) / s['std'][k], nan=0.0)
    return Z


def logit(M):
    """M (len(NAMES), ny, nx) -> the index as a logit (ny, nx), NaN where a column is missing."""
    s = learned()
    X = M.reshape(len(NAMES), -1)
    at = np.flatnonzero(np.isfinite(X[0]))
    out = np.full(X.shape[1], np.nan, np.float32)
    if at.size:
        X = X[:, at].astype(np.float32)
        k = NAMES.index('lfc_z')
        X[k] = np.where(np.isfinite(X[k]), X[k], OUT_OF_REACH)
        np.nan_to_num(X, copy=False)
        Z = even(X)
        nets = [T.network(Z, n['W'], n['b'], n['v'], n['c']) for n in s['nets']]
        out[at] = (2 * T.trees(X, s['F'], s['C'], s['V'], s['base']) + nets[0] + nets[1]) / 4
    return out.reshape(M.shape[1:])


class Members:
    """The chance of lightning over an ensemble's members: the pooled air (M as for `logit`, but for the rain) met by each member's own rain.
    One network does it (the second, which did as well as the first on its own): the air's part of its hidden layer is worked out once."""

    def __init__(s, M):
        q = learned()
        n = q['nets'][1]
        X = M.reshape(len(NAMES), -1)
        s.shape, s.at = M.shape[1:], np.flatnonzero(np.isfinite(X[0]))
        rain, rest = [NAMES.index(k) for k in RAIN], [k for k in range(len(NAMES)) if NAMES[k] not in RAIN]
        s.A = T.hidden(even(X[np.ix_(rest, s.at)], [NAMES[k] for k in rest]), n['W'][rest], n['b'])
        s.W, s.v, s.c = n['W'][rain], n['v'], n['c']
        s.scale = np.stack([q[k][rain] for k in ('lo', 'hi', 'mean', 'std')]).astype(np.float32)

    def chance(s, parts):
        """parts: for every few members at a time their rain and what of it lies round about (members, len(RAIN), cells of the whole map), mm/h,
        NaN where a member has none. -> the mean of their chances (y, x)."""
        tot, cnt = np.zeros(s.at.size, np.float64), np.zeros(s.at.size, np.int32)
        for R in parts:
            T.over_members(s.A, T.rains(R, s.at, s.scale), s.W, s.v, s.c, tot, cnt)
        out = np.full(s.shape[0] * s.shape[1], np.nan, np.float32)
        with np.errstate(invalid='ignore', divide='ignore'):
            out[s.at] = np.where(cnt > 0, tot / cnt, np.nan)
        return out.reshape(s.shape)


def strikes(E):
    """How many strikes each km2 has in the three hours where there is lightning, in such air (E: raw ingredients by name)."""
    c = spec().get('flash')
    if not c:
        return None
    return 10 ** (c['c'] + sum(w * one(np.nan_to_num(E[q]), q) for q, w in c['w'].items()))


UK = {'mu_cape': 'mu_cape', 'cape_cold': 'cape_cold', 'precip': 'precip', 'pw': 'pw', 'el_t': 'el_temp', 'rh_mid': 'rh_mid', 'lapse_75': 'lapse_700_500'}


def strikes_of_uk(f):
    """strikes() from the fields of a UK frame; None where one of them is missing."""
    if any(k not in f for k in (*UK.values(), 'ml_cape', 'shear_0_6km')):
        return None
    return strikes(dict({a: f[b] for a, b in UK.items()}, wmaxshear=np.sqrt(2 * np.clip(np.nan_to_num(f['ml_cape']), 0, None)) * np.nan_to_num(f['shear_0_6km'])))
