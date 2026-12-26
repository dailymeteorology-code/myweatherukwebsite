"""The numbers in force: what the nightly calibration has found, for every run that starts, wherever it runs.

A run asks the site for them (`fetch`, called by nova.cloud fetch-state) and keeps them in DATA/nightly.json. Where the site cannot be reached
it takes the copy an earlier run left in the release; without either it goes by the numbers in the repository. Numbers learned on
another equation than the one shipped, or outside the limits (`sane`), are not used."""
from __future__ import annotations

import json
import os
from functools import lru_cache

import numpy as np

from ..config import DATA

FILE = DATA / 'nightly.json'
SITE = os.environ.get('NOVA_SITE', 'https://myweatheruk.com')
WHERE = '/api/nova/nightly/numbers'
FAR = 1.0                                                 # no number of the equation may lie further than this from the shipped one
TRIM = {'level': (-0.8, 0.8), 'later': (-0.6, 0.6), 'sharp': (0.7, 1.3)}
PARTS = {'europe': ('africa', 'mediterranean', 'north'), 'hyper': ()}      # parts of a map with a level of their own on top
PART = (-0.6, 0.6)
SPAN = {'europe': (48.0, 48.0), 'hyper': (12.0, 12.0)}     # hours ahead at which a trim's `level` holds, and the hours its `later` stands for
_KEPT = {}


def base_of(spec):
    """Which equation the numbers belong to: another one shipped, and they are learned anew."""
    return f"{spec['era']}|{spec['form']}|{spec['fitted']['utc'][:10]}"


def names_of(spec):
    return ['const', *spec['main']['coef']]


def sane(n, spec):
    """The parts of `n` that may be used beside the shipped `spec`."""
    out = {'day': n.get('day'), 'made': n.get('made')}
    uk = n.get('uk')
    if spec and uk and n.get('base') == base_of(spec) and set(uk) == set(names_of(spec)):
        first = {'const': spec['main']['const'], **spec['main']['coef']}
        if all(np.isfinite(uk[k]) and abs(uk[k] - first[k]) <= FAR for k in uk):
            out['uk'] = {k: float(v) for k, v in uk.items()}
    trims = {}
    for product, t in (n.get('trim') or {}).items():
        if product in SPAN and all(TRIM[k][0] <= t[k] <= TRIM[k][1] for k in TRIM) and all(PART[0] <= t[k] <= PART[1] for k in PARTS[product]):
            trims[product] = {k: float(t[k]) for k in (*TRIM, *PARTS[product])}
    out['trim'] = trims
    if n.get('shares'):
        out['shares'] = n['shares']
    return out


def numbers():
    """What is in force, or {}. Read once for as long as the file stays the same."""
    try:
        s = FILE.stat()
        key = (str(FILE), s.st_mtime_ns, s.st_size)
        if _KEPT.get('key') != key:
            from ..nova3 import shipped_spec
            _KEPT.update(key=key, n=sane(json.loads(FILE.read_text()), shipped_spec()))
        return _KEPT['n']
    except (OSError, ValueError, KeyError, TypeError):
        return {}


def equation(spec):
    """The shipped equation with the numbers in force."""
    uk = numbers().get('uk') if spec else None
    if not uk:
        return spec
    return {**spec, 'main': {**spec['main'], 'const': uk['const'], 'coef': {k: uk[k] for k in spec['main']['coef']}}}


def shares():
    """How well each model has done, by window of hours ahead, for weights.dynamic: {window: {model: {'n': days, 'fss': how well}}}, or None."""
    return numbers().get('shares')


def _slide(x, a, b):
    """0 at a, 1 at b, straight between."""
    return np.clip((np.asarray(x, np.float32) - a) / (b - a), 0, 1)


def parts(lat, lon):
    """How much a place belongs to North Africa, to the Mediterranean, and to the north and the Atlantic (0 to 1 each; the rest is central Europe). They
    pass into one another over some 300 km, so that no line shows on the map: (3, ...)."""
    africa = _slide(lat, 37, 34)
    med = (1 - africa) * _slide(lat, 47.5, 44.5) * _slide(lon, -12, -8)
    north = (1 - africa - med) * np.maximum(_slide(lat, 53.5, 56.5), _slide(lon, -8, -12))
    return np.stack([africa, med, north])


@lru_cache(1)
def europe_parts():
    from ..config import EUROPE_GRID
    from ..grid import Grid
    lon, lat = Grid.get(EUROPE_GRID).lonlat
    return parts(lat, lon).astype(np.float32)


def level(product, t, lead_h, part=None):
    x = t['level'] + t['later'] * ahead(product, lead_h)
    for k, a in zip(PARTS[product], part if part is not None else ()):
        x = x + t[k] * a
    return x


def trimmed(product, p, t, lead_h, part=None):
    """The chance p (0 to 1) raised, lowered or sharpened by a trim: its logit times `sharp`, plus `level`, plus `later` for every so many hours
    ahead (SPAN), plus what the part of the map asks for. Nothing stays nothing."""
    if not t:
        return p
    q = np.clip(p, 1e-6, 1 - 1e-6)
    x = level(product, t, lead_h, part) + t['sharp'] * np.log(q / (1 - q))
    return np.where(p > 0, 1 / (1 + np.exp(-x)), p).astype(np.float32)


def untrimmed(product, p, t, lead_h, part=None):
    """The chance before the trim it was made with."""
    if not t:
        return p
    q = np.clip(p, 1e-6, 1 - 1e-6)
    x = (np.log(q / (1 - q)) - level(product, t, lead_h, part)) / t['sharp']
    return np.where(p > 0, 1 / (1 + np.exp(-x)), p).astype(np.float32)


def ahead(product, lead_h):
    mid, unit = SPAN[product]
    return (lead_h - mid) / unit


def trim(product, p, lead_h):
    """The chance of `product` with tonight's trim, where one is in force."""
    t = numbers().get('trim', {}).get(product)
    return trimmed(product, p, t, lead_h, europe_parts().reshape((-1,) + np.shape(p)) if t and PARTS[product] else None)


def note(product=None):
    """What a run's manifest says of it: whose numbers it was made with, and the trim, which the next night takes off again."""
    n = numbers()
    return {'day': n.get('day'), 'made': n.get('made'), 'uk': bool(n.get('uk')), 'trim': n.get('trim', {}).get(product)} if n.get('day') else None


def fetch(keep=None):
    """Ask the site for the numbers. keep(file): called where they are newer than the copy at hand. True if they are here."""
    from ..io_aws import get, log
    had = FILE.read_bytes() if FILE.exists() else b''
    try:
        raw = get(f'{SITE}{WHERE}', tries=3)
        n = json.loads(raw)
        if not n.get('day'):
            raise ValueError('no numbers yet')
        if raw != had:
            FILE.parent.mkdir(parents=True, exist_ok=True)
            FILE.write_bytes(raw)
            if keep:
                keep(FILE)
        log(f"numbers of the night of {n['day']}")
    except Exception as e:
        log(f"the site's numbers could not be had ({type(e).__name__}: {e}): {'those of ' + str(numbers().get('day')) if had else 'the shipped ones'}")
    return bool(numbers())
