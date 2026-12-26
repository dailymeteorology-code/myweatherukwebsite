"""What the nights add up to: the 14 numbers of the UK's equation, and how far to raise, lower or sharpen Europe's and Hyper-Short's chances.

THE UK. The shipped numbers were found on the 93 runs of 19 October to 21 December 2026. What those runs knew of each number, and of any two of
them together, is kept as one small table (autumn.json: the information of that fit, made by fit3/autumn.py). Learning then means: the numbers that
fit all the days since best, pulled back to the shipped ones as strongly as the autumn was sure of them. So nothing starts from nothing, a
number the autumn knew well hardly moves, and one it knew little about moves when the days speak clearly. Every day has the same say, however
many maps showed it: storms ten maps saw are still one day's storms. Half a year on, a day counts half: a winter's lesson fades by the summer.

EUROPE AND HYPER-SHORT have their own fits, whose terms are not 14 but thousands. For those a night learns three numbers: how much to raise or lower
the logit of the chance, how that changes with the hours ahead, and how much to sharpen it; for Europe also how much more or less over North Africa,
the Mediterranean, and the north with the Atlantic. They start from nought, nought, one and nought."""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np

from .. import nova3 as N3

HERE = Path(__file__).resolve().parent
AUTUMN = HERE / 'autumn.json'
HALF_LIFE = 180.0                                         # days
CLUSTER = 60.0                                            # neighbouring places and hours tell the same story: this many count as one
HOLD = 30.0                                               # on top of the autumn's own certainty (.5 for the constant)
FIRST_DAY = '2026-12-24'                                  # the chances now in force began in the evening before: older maps meant something else
# the other ways that are tried every night beside the one in use, on the same days, and never used unless they prove better (record.py)
WAYS = {'recent': {'half': 10.0}, 'free': {'hold': 3.0, 'autumn': 0.25}}
TRIM_FIRST = {'level': 0.0, 'later': 0.0, 'sharp': 1.0}
TRIM_HOLD = {'level': 0.25, 'later': 0.15, 'sharp': 0.08, 'part': 0.15}      # how far each may be expected to lie from there


def autumn(spec):
    from .force import base_of
    a = json.loads(AUTUMN.read_text())
    if a['base'] != base_of(spec):
        raise ValueError(f"autumn.json belongs to {a['base']}, the equation is {base_of(spec)}: run fit3/autumn.py")
    return a


def vector(spec):
    return np.r_[spec['main']['const'], list(spec['main']['coef'].values())].astype(float)


def signals(r, spec):
    """The equation's terms for a day's rows, through the code of the runs themselves (nova3.signals): (rows, 13)."""
    near, wide = spec['sigmas_km']['flash'][0], spec['sigmas_km']['flash'][-1]
    has = np.isfinite(r['near'])
    S = N3.signals(spec, lead_h=r['lead'], low=N3.logit(r['low'], 1e-6), v5=r['v5'], cape=r['cape'].astype(np.float32),
                   flash={near: np.nan_to_num(r['near']), wide: np.nan_to_num(r['wide'])}, hail=None, t500=r['t500'].astype(np.float32))
    S['nouk'] = (~has).astype(np.float32)
    S['cold'] = S['cold'] * has                           # it is about the UKV's part, where there is one
    X = np.empty((len(has), len(spec['main']['coef'])))
    for j, name in enumerate(spec['main']['coef']):
        a = 1.0
        for q in name.split('*'):
            a = a * S[q]
        X[:, j] = a
    return X


def settled(z, top):
    return N3.settle(z, top)


def loss(b, X, o, w, top):
    z = settled(b[0] + X @ b[1:], top)
    return w * (np.logaddexp(0, z) - o * z)


def fit(days, start, first, hold, top=None, iters=40):
    """days: [(X, o, w)], w already in independent places and faded. start: where to begin. first, hold: the numbers they are held to, and
    the matrix that holds them. Newton's steps, each halved until the loss falls."""
    b = np.asarray(start, float).copy()
    total = lambda q: sum(loss(q, X, o, w, top).sum() for X, o, w in days) + 0.5 * (q - first) @ hold @ (q - first)      # noqa: E731
    f = total(b)
    for _ in range(iters):
        g, H = hold @ (b - first), hold.copy()
        for X, o, w in days:
            z = b[0] + X @ b[1:]
            p, s = N3.expit(settled(z, top)), np.where(z > top['from'], top['slope'], 1.0) if top else 1.0
            e, v = w * (p - o) * s, w * p * (1 - p) * s ** 2
            g[0] += e.sum()
            g[1:] += X.T @ e
            Xv = X * v[:, None]
            H[0, 0] += v.sum()
            H[0, 1:] += Xv.sum(0)
            H[1:, 1:] += X.T @ Xv
        H[1:, 0] = H[0, 1:]
        s, a = np.linalg.solve(H, g), 1.0
        while a > 1e-6 and total(b - a * s) > f:
            a /= 2
        b = b - a * s
        f2 = total(b)
        if f - f2 < 1e-7 * max(1.0, abs(f)):
            break
        f = f2
    return b


def weighed(days, ages, per_day, half=HALF_LIFE):
    """[(X, o, w)] with every day's weight brought to the same sum, less for the older ones and for a day only few maps showed (its fourth part, 0 to 1)."""
    return [(X, o, w * (per_day * (say[0] if say else 1.0) * 0.5 ** (a / half) / w.sum())) for (X, o, w, *say), a in zip(days, ages)]


def uk(days, ages, spec, start=None, half=HALF_LIFE, hold=HOLD, share=1.0):
    """The 14 numbers. days: [(X, o, w), or (X, o, w, its say)] of all the days learned from; ages: how many days ago each was. share: how much of the autumn's
    certainty counts."""
    a, first = autumn(spec), vector(spec)
    H = share * np.asarray(a['H']) + np.diag(np.r_[0.5, np.full(len(first) - 1, hold)])
    return fit(weighed(days, ages, a['per_day'], half), first if start is None else start, first, H, spec['main'].get('top'))


def way(name, days, ages, spec, start=None):
    k = WAYS[name]
    return uk(days, ages, spec, start, half=k.get('half', HALF_LIFE), hold=k.get('hold', HOLD), share=k.get('autumn', 1.0))


# ── Europe and Hyper-Short ───────────────────────────────────────────────────

def trim_first(product):
    """What a trim starts from: it changes nothing."""
    from .force import PARTS
    return {**TRIM_FIRST, **{k: 0.0 for k in PARTS[product]}}


def trim_terms(product, r):
    """A day's rows -> the terms of the trim beside the constant, in the order of trim_first."""
    from .force import PARTS, ahead, parts
    X = [ahead(product, r['lead'].astype(float)), N3.logit(r['p'].astype(float), 1e-6)]
    if PARTS[product]:
        from .days import places
        lat, lon = places(product)
        X += list(parts(lat[r['cell']], lon[r['cell']]))
    return np.stack(X, 1)


def trim(product, days, ages, per_day, start=None):
    """The numbers of a trim from [(terms, o, w)], as a vector."""
    first = np.array(list(trim_first(product).values()))
    hold = np.diag([TRIM_HOLD.get(k, TRIM_HOLD['part']) ** -2 for k in trim_first(product)])
    return fit(weighed(days, ages, per_day), first if start is None else start, first, hold)


def as_trim(product, b):
    return {k: round(float(x), 5) for k, x in zip(trim_first(product), b)}
