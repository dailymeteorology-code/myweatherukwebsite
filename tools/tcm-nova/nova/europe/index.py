"""The chance of lightning over Europe from one model's air: small networks trained on five years of GFS against the WWLLN record of
lightning (WGLC, Kaplan & Lau, CC BY 4.0), tested year by year on years they had not seen (docs/EUROPE.md). Everything fitted is in
europe_index.json, written by fit3/europe_fit.py."""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np

from . import fields as F
from . import ingredients as I

FILE = Path(__file__).with_name('europe_index.json')
NAMES = I.NAMES + F.DYN + F.GEO + F.SEASON                # the order the maps are stacked in
SQRT = {'mu_cape', 'ml_cape', 'sb_cape', 'cape_cold', 'cape_03', 'dcape', 'wmaxshear', 'rough', 'h'}
LOG = {'precip'}
NEG = {'mu_cin', 'ml_cin'}
_S = {}


def spec():
    if 's' not in _S:
        s = json.loads(FILE.read_text())
        for n in s['nets'] + s.get('lite', {}).get('nets', []):
            for k in ('lo', 'hi', 'mean', 'std'):
                n[k] = np.asarray(n[k], np.float32)
            n['W'] = [np.asarray(w, np.float32) for w in n['W']]
            n['b'] = [np.asarray(b, np.float32) for b in n['b']]
        _S['s'] = s
    return _S['s']


def transform(X, names):
    """(..., len(names)) of raw ingredients -> the networks' inputs before scaling. Also used in the fitting."""
    Z = np.empty(X.shape, np.float32)
    for i, n in enumerate(names):
        a = X[..., i]
        if n == 'lfc_z':                                # air that never becomes buoyant has none: as good as out of reach
            a = np.where(np.isfinite(a), a, 8000.0)
        Z[..., i] = (np.sqrt(np.clip(a, 0, None)) if n in SQRT else np.log(0.02 + np.clip(a, 0, None)) if n in LOG
                     else -np.sqrt(np.clip(-a, 0, 400)) if n in NEG else a)
    return Z


def _nets(Z, nets):
    tot = 0.0
    for n in nets:
        a = (np.clip(Z, n['lo'], n['hi']) - n['mean']) / n['std']
        a = np.nan_to_num(a, nan=0.0)
        for i, (W, b) in enumerate(zip(n['W'], n['b'])):
            a = a @ W + b
            if i < len(n['W']) - 1:
                a = np.tanh(a)
        tot = tot + a[..., 0]
    return tot / len(nets)


def logit(M, valid=None, chunk=200_000):
    """M (len(NAMES), ny, nx) -> the index as a logit (ny, nx), NaN where a column is missing."""
    s = spec()
    ix = [NAMES.index(n) for n in s['names']]
    X = M[ix].reshape(len(ix), -1).T
    ok = np.isfinite(X[:, 0])
    out = np.full(X.shape[0], np.nan, np.float32)
    at = np.flatnonzero(ok)
    for k in range(0, at.size, chunk):
        j = at[k:k + chunk]
        out[j] = _nets(transform(X[j], s['names']), s['nets'])
    return out.reshape(M.shape[1:])


def strikes(E):
    """How many strikes each km2 has in the three hours where there is lightning, in such air (E: raw ingredients by name)."""
    c = spec().get('flash')
    if not c:
        return None
    return 10 ** (c['c'] + sum(w * transform(np.nan_to_num(E[q])[..., None], (q,))[..., 0] for q, w in c['w'].items()))


UK = {'mu_cape': 'mu_cape', 'cape_cold': 'cape_cold', 'precip': 'precip', 'pw': 'pw', 'el_t': 'el_temp', 'rh_mid': 'rh_mid', 'lapse_75': 'lapse_700_500'}


def strikes_of_uk(f):
    """strikes() from the fields of a UK frame; None where one of them is missing."""
    if any(k not in f for k in (*UK.values(), 'ml_cape', 'shear_0_6km')):
        return None
    return strikes(dict({a: f[b] for a, b in UK.items()}, wmaxshear=np.sqrt(2 * np.clip(np.nan_to_num(f['ml_cape']), 0, None)) * np.nan_to_num(f['shear_0_6km'])))


def lite_logit(cape, rain, G):
    """The same from no more than an ensemble member has, its instability and its rain, with the place and the season (G: dict of maps)."""
    s = spec()['lite']
    X = np.stack([cape if n == 'mu_cape' else rain if n == 'precip' else np.broadcast_to(G[n], cape.shape) for n in s['names']], -1)
    return _nets(transform(X, s['names']), s['nets']).astype(np.float32)
