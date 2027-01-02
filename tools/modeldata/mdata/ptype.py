"""What falls: rain, sleet, snow or freezing rain. One engine for the radar, MWUK and MWUK SHORT (2 Jan 2027).

share_uk(t), share_eu(t)   how much of what would fall at each cell at a time is snow (0..1), and where it would be freezing rain: for a radar
                           map, out of the frames the server already has (they fetch nothing)
"""
from __future__ import annotations

from collections import OrderedDict
from datetime import datetime, timedelta, timezone

import numpy as np

from .common import frames_root, read_frame

MADE = 1                                              # raise it when the rule changes
LEAD_H = 24                                           # a run is asked this far ahead at most
_FRAMES = OrderedDict()                               # the last few frames read, as read


def wet_bulb(t, td):
    """Wet-bulb temperature (C) from temperature and dew point: the one-third rule (derived.wet_bulb)."""
    return t - (t - td) / 3.0


def odds(p):
    p = np.clip(p, 0.02, 0.98)
    return np.log(p / (1 - p))


def by_air(t, td):
    """The air's odds of snow at the ground (temperature and dew point, C), as their logarithm (point._snow_by_air)."""
    rh = 100 * np.exp(17.625 * td / (243.04 + td) - 17.625 * t / (243.04 + t))
    return 10.04 - 1.41 * t - 0.09 * np.clip(rh, 0, 100)


# ── a radar map's type, out of the frames there are ─────────────────────────────────────────────────
def _frame(path):
    if path not in _FRAMES:
        _FRAMES[path] = read_frame(path)[0]
        while len(_FRAMES) > 12:
            _FRAMES.popitem(last=False)
    _FRAMES.move_to_end(path)
    return _FRAMES[path]


def _steps(grid, model, need, t):
    """The newest run with these layers either side of t: (its folder, step before, step after, share of the second), or None."""
    root = frames_root(grid) / model
    runs = sorted((d for d in root.glob('*Z') if d.is_dir()), reverse=True) if root.exists() else []
    for d in runs:
        try:
            run = datetime.strptime(d.name, '%Y%m%dT%H%MZ').replace(tzinfo=timezone.utc)
        except ValueError:
            continue
        h = (t - run).total_seconds() / 3600
        if h < 0 or h > LEAD_H:
            continue
        have = None
        for v in need:
            s = {int(f.stem) for f in (d / v).glob('*.bin') if f.stem.isdigit()}
            have = s if have is None else have & s
        a, b = max((s for s in have if s <= h), default=None), min((s for s in have if s >= h), default=None)
        if a is not None and b is not None and b - a <= 6:
            return d, a, b, 0.0 if a == b else (h - a) / (b - a)
    return None


def _at(where, var):
    d, a, b, w = where
    x = _frame(d / var / f'{a}.bin')
    return x if w <= 0 else (1 - w) * x + w * _frame(d / var / f'{b}.bin')


def _typed(where, var='ptype'):
    """A typed rate's frame nearest the time: (what falls, mm/h; its share of snow; freezing)."""
    d, a, b, w = where
    q = np.nan_to_num(_frame(d / var / f'{b if w > 0.5 else a}.bin')).astype(np.int32)
    kind, lvl = (q - 1) // 63, (q - 1) % 63
    rate = np.where(q > 0, 0.05 * np.exp(lvl / 62 * np.log(128 / 0.05)), 0).astype(np.float32)
    return rate, np.select([q == 0, kind == 2, kind == 1], [0, 1, 0.5], 0).astype(np.float32), (q > 0) & (kind == 3)


def _simple(t2, td2, typed, km):
    """The air's odds, moved by up to one and a half to where the model's own precipitation round about turns to snow."""
    from scipy import ndimage
    base = by_air(np.nan_to_num(t2, nan=10.0), np.nan_to_num(td2, nan=10.0))
    rate, snow, ice = typed
    wet = (rate > 0).astype(np.float32)
    W, S, A, F = (ndimage.gaussian_filter(x.astype(np.float32), 20 / km) for x in (wet, wet * snow, wet / (1 + np.exp(-base)), wet * ice))
    with np.errstate(divide='ignore', invalid='ignore'):
        move = np.where(W > 0.002, np.clip(odds(S / W) - odds(A / W), -1.5, 1.5), 0)
        frz = (W > 0.002) & (F / W > 0.4) & (t2 <= 0.5)
    p = 1 / (1 + np.exp(-base - move))
    return np.where(frz, 0, p).astype(np.float32), frz


def _share(grid, models, t, km):
    t = t if t.tzinfo else t.replace(tzinfo=timezone.utc)
    for m in models:
        where = _steps(grid, m, ('t2', 'td2', 'ptype'), t)
        if where is not None:
            return _simple(_at(where, 't2'), _at(where, 'td2'), _typed(where), km)
    return None, None


def share_eu(t):
    """(share of snow 0..1, freezing) on the wide grid at t, from MWUK for Europe, else MWUK SHORT's or ICON-EU; (None, None) where no run reaches it."""
    return _share('eu', ('consensus_eu', 'mix_eu', 'icon_europe', 'ifs9'), t, 10.0)


def share_uk(t):
    """The same on the UKV's 2 km grid, from MWUK SHORT, else the UKV, else MWUK."""
    return _share('uk', ('mix', 'ukv', 'consensus'), t, 2.0)
