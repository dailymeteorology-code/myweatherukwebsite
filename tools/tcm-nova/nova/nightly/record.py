"""Whether what was learned is better: the record of days it had not seen, and what follows from it.

Every night, before anything is learned from the day that is over, its maps are worked out again with the numbers learned up to the day before,
with the numbers TCM NOVA began with, and with the other ways of learning that are only tried. What each would have scored goes into the night's
file; the record is those files together. The score is the log loss: small when a chance was near 0 where nothing came and near 1 where it did, and
hard on whoever was sure and wrong."""
from __future__ import annotations

import json

import numpy as np

from .. import nova3 as N3
from .days import HOME
from .learn import loss, settled

NIGHTS = HOME / 'nights'
LOOK_BACK = 30                                            # days
AT_LEAST = 5                                              # days before the record can speak against the learned numbers, or for those still on trial
ON_TRIAL = ('hyper',)                                     # learned from the first night, used once they have done better: only the UK's and Europe's could be tried on the autumn
WORSE = 0.01                                              # ... and by how much they must have been worse
TAKE_OVER = (45, 0.01)                                    # another way: after so many days, if better by so much
STEP = 0.10                                               # no chance on the page's list of cases moves by more than a tenth of itself in one night


def score(b, X, o, w, top=None):
    """(log loss, Brier score) of the numbers b on a day's places."""
    p = N3.expit(settled(b[0] + X @ b[1:], top))
    return [round(float(loss(b, X, o, w, top).sum() / w.sum()), 7), round(float((w * (p - o) ** 2).sum() / w.sum()), 7)]


def nights(before=None):
    """The nights made so far, oldest first; `before`: only those of earlier days."""
    out = []
    for f in sorted(NIGHTS.glob('20??-??-??.json')):
        if before is None or f.stem < str(before):
            try:
                out.append(json.loads(f.read_text()))
            except ValueError:
                continue
    return out


def better(past, what, way, than, last=LOOK_BACK):
    """How much smaller the loss of one way was than another's over the last days both were tried on: (0.02 = two per cent better, days)."""
    s = [n['scores'][what] for n in past[-last:] if way in n.get('scores', {}).get(what, {}) and than in n['scores'][what]]
    b = sum(x[than][0] for x in s)
    return (1 - sum(x[way][0] for x in s) / b if b else 0.0), len(s)


def choose(past, what, ways):
    """Which numbers go into the forecasts: 'learned', 'first' while the learned ones have done worse than those, 'trial' (the first ones too) while there
    is no record of theirs yet, or another way that has proved better."""
    gain, n = better(past, what, 'learned', 'first')
    if what in ON_TRIAL and (n < AT_LEAST or gain <= 0):
        return 'trial'
    if n >= AT_LEAST and gain < -WORSE:
        return 'first'
    need, by = TAKE_OVER
    best = max(((better(past, what, w, 'learned', need), w) for w in ways), default=((0, 0), None))
    return best[1] if best[0][1] >= need and best[0][0] > by else 'learned'


def within_reach(old, new, chances):
    """`new`, or the part of the way to it at which no case's chance moves by more than STEP of itself. chances(b) -> the cases' chances."""
    old, new, p0 = np.asarray(old, float), np.asarray(new, float), chances(old)
    far = lambda k: np.max(np.abs(chances(old + k * (new - old)) - p0) / np.maximum(p0, 0.02))      # noqa: E731
    if far(1.0) <= STEP:
        return new, 1.0
    lo, hi = 0.0, 1.0
    for _ in range(30):
        mid = (lo + hi) / 2
        lo, hi = (mid, hi) if far(mid) <= STEP else (lo, mid)
    return old + lo * (new - old), round(lo, 3)
