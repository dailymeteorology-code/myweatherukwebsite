"""What a night changed, in numbers a page can put into words: which number, from what to what, in which line of the file, and what that does
to the chance on the map in situations everybody knows. The words themselves are the page's (src/components/tcm/NightlyCalibration.jsx)."""
from __future__ import annotations

import difflib
import json

import numpy as np

from .. import nova3 as N3
from . import force, learn
from .days import AHEAD, STEPS

# situations everybody knows, as the equation sees them: the cold-air index and V5's chance, CAPE (J/kg), 500 hPa (C), the UKV's lightning near and
# in the wider area (shares of its runs and cells; None: beyond its reach) and the hours ahead
CASES = {
    'quiet': {'low': .01, 'v5': .01, 'cape': 40, 't500': -24, 'near': 0, 'wide': 0, 'lead': 24},
    'far': {'low': .15, 'v5': .15, 'cape': 150, 't500': -32, 'near': None, 'wide': None, 'lead': 84},
    'front': {'low': .06, 'v5': .06, 'cape': 60, 't500': -22, 'near': .02, 'wide': .01, 'lead': 12},
    'two_days': {'low': .12, 'v5': .12, 'cape': 200, 't500': -30, 'near': .005, 'wide': .005, 'lead': 48},
    'showers': {'low': .22, 'v5': .15, 'cape': 200, 't500': -34, 'near': .005, 'wide': .002, 'lead': 18},
    'summer': {'low': .08, 'v5': .50, 'cape': 1400, 't500': -12, 'near': .15, 'wide': .10, 'lead': 15},
}
# hours ahead, the chance before any trim, and the part of the map (None: central Europe, or all of Hyper-Short's)
TRIM_CASES = {'europe': ((24, .1, None), (24, .4, None), (72, .4, None), (24, .4, 'mediterranean'), (24, .4, 'africa'), (24, .4, 'north')),
              'hyper': ((2, .1, None), (2, .4, None), (12, .1, None), (12, .4, None))}


def case_terms(spec):
    """The cases as the equation's terms: (cases, 13)."""
    c = list(CASES.values())
    r = {k: np.array([np.nan if x[k] is None else x[k] for x in c], np.float32) for k in ('low', 'v5', 'cape', 't500', 'near', 'wide', 'lead')}
    return learn.signals(r, spec)


def case_chances(spec):
    """numbers -> the cases' chances."""
    X, top = case_terms(spec), spec['main'].get('top')
    return lambda b: N3.expit(learn.settled(b[0] + X @ np.asarray(b)[1:], top))


def cases(spec, before, after):
    p = case_chances(spec)
    return [{'id': k, 'lead': v['lead'], 'before': round(float(a), 4), 'after': round(float(b), 4)} for (k, v), a, b in zip(CASES.items(), p(before), p(after))]


def effects(spec, before, after):
    """What each changed number does on its own: the case whose chance it moves the most. {number: {'id', 'before', 'after'}}"""
    p, names, out = case_chances(spec), force.names_of(spec), {}
    was = p(before)
    for i, k in enumerate(names):
        if before[i] == after[i]:
            continue
        b = np.array(before, float)
        b[i] = after[i]
        now = p(b)
        j = int(np.argmax(np.abs(now / was - 1)))
        out[k] = {'id': list(CASES)[j], 'before': round(float(was[j]), 4), 'after': round(float(now[j]), 4)}
    return out


def trim_chances(product, t):
    """What the cases' chances become with a trim (None: unchanged)."""
    one = np.float32
    return np.array([force.trimmed(product, one([p]), t, h, [one(k == part) for k in force.PARTS[product]])[0] for h, p, part in TRIM_CASES[product]])


def trim_cases(product, before, after):
    return [{'lead': h, 'part': part, 'said': p, 'before': round(float(a), 4), 'after': round(float(b), 4)}
            for (h, p, part), a, b in zip(TRIM_CASES[product], trim_chances(product, before), trim_chances(product, after))]


def trim_effects(product, before, after):
    """The same as effects() for a trim's numbers: {number: {'lead', 'part', 'said', 'before', 'after'}}."""
    begin = learn.trim_first(product)
    a, b, was, out = {**begin, **(before or {})}, {**begin, **(after or {})}, trim_chances(product, before), {}
    for k in begin:
        if a[k] == b[k]:
            continue
        now = trim_chances(product, {**a, k: b[k]})
        far = max(h for h, *_ in TRIM_CASES[product]) if k == 'later' else 0      # that one is about the maps far ahead
        j = max((i for i, c in enumerate(TRIM_CASES[product]) if c[0] >= far), key=lambda i: abs(now[i] / was[i] - 1))
        h, p, part = TRIM_CASES[product][j]
        out[k] = {'lead': h, 'part': part, 'said': p, 'before': round(float(was[j]), 4), 'after': round(float(now[j]), 4)}
    return out


def report_of(T):
    """The count of the published maps (days.look) -> what they said and what came: by step of the chance, by hours ahead, and how many of the struck
    places had a risk on the map."""
    row = lambda a: {'n': int(a[0]), 'said': round(float(a[1] / a[0]), 4), 'came': round(float(a[2] / a[0]), 4)} if a[0] else {'n': 0}      # noqa: E731
    struck = T[:, :, 2].sum()
    risk = lambda x: round(float(T[:, [i for i, s in enumerate(STEPS[:-1]) if s >= x], 2].sum() / struck), 4) if struck else None                 # noqa: E731
    return {'all': row(T.sum((0, 1))), 'steps': [dict(row(T[:, i].sum(0)), **{'from': STEPS[i], 'to': min(1, STEPS[i + 1])}) for i in range(len(STEPS) - 1)],
            'ahead': [dict(row(T[i].sum(0)), **{'from': a, 'to': min(b, 96)}) for i, (a, b) in enumerate(AHEAD)],
            'struck': int(struck), 'with_a_risk': risk(.03), 'with_ten': risk(.1)}


def text_of(numbers):
    """The file of the numbers as it is written: one number to a line, so that a night's change can be shown as lines."""
    return json.dumps(numbers, indent=1) + '\n'


def lines(old, new):
    """The lines of the file that changed: [{'line': where it stands now, 'key': …, 'was': …, 'is': …}]."""
    a, b = old.splitlines(), new.splitlines()
    path, stack = [], []
    for s in b:                                           # what each line belongs to: uk.low, trim.europe.a ...
        k = s.strip()
        depth = len(s) - len(s.lstrip())
        stack = stack[:max(0, depth - 1)]
        if k.startswith('"') and '":' in k:
            name = k[1:k.index('":')]
            path.append('.'.join([*stack, name]))
            if k.endswith(('{', '[')):
                stack.append(name)
        else:
            path.append('.'.join(stack))
    out = []
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if tag == 'equal':
            continue
        for n in range(max(i2 - i1, j2 - j1)):
            was, now = a[i1 + n].strip() if i1 + n < i2 else None, b[j1 + n].strip() if j1 + n < j2 else None
            out.append({'line': j1 + n + 1 if now is not None else None, 'key': path[j1 + n] if now is not None else None, 'was': was, 'is': now})
    return out
