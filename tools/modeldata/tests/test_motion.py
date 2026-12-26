"""How the rain of several maps moves (mdata/motion.py): python -m pytest tools/modeldata/tests/test_motion.py

26 Dec 2026, for the weather radar in MWUK's first hours. Made-up showers and bands that move as they are told to must be
found to move so, neither slower (as squares that fade towards their edges make them) nor another way.
"""
import os
import sys
import tempfile
from pathlib import Path

import numpy as np
import pytest

os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp(prefix='mdata-test-'))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mdata import motion as M                                            # noqa: E402

NY, NX = 600, 640                                                        # 2 km cells
RNG = np.random.default_rng(7)
SHOWERS = [(RNG.uniform(60, 540), RNG.uniform(60, 580), RNG.uniform(3, 12), RNG.uniform(1, 9)) for _ in range(60)]
WHERE = np.add.outer((np.arange(NY) - 300) ** 2, (np.arange(NX) - 320) ** 2) < 290 ** 2      # what the radar sees


def showers(hours, move, seen=True):
    """Showers that have moved for so many hours at `move` (km/h: south, east)."""
    r = np.zeros((NY, NX), np.float32)
    for y, x, s, top in SHOWERS:
        cy, cx = y + move[0] / 2 * hours, x + move[1] / 2 * hours
        j0, j1, i0, i1 = (int(np.clip(v, 0, m)) for v, m in ((cy - 36, NY), (cy + 37, NY), (cx - 36, NX), (cx + 37, NX)))
        jj, ii = np.mgrid[j0:j1, i0:i1]
        r[j0:j1, i0:i1] = np.maximum(r[j0:j1, i0:i1], top * np.exp(-((jj - cy) ** 2 + (ii - cx) ** 2) / (2 * s * s)))
    r = np.where(r > 0.05, r, 0).astype(np.float32)
    return np.where(WHERE, r, np.nan).astype(np.float32) if seen else r


def found(maps, at, hours=1.0, km=2.0):
    """The motion in km/h over the middle of the map."""
    v = M.field(M.motion(maps, at, km), maps[0].shape, hours) * km
    return v[:, 150:450:20, 160:480:20]


@pytest.mark.parametrize('move', [(30, 50), (-20, 90), (0, 0), (45, -15)])
def test_showers_an_hour_and_a_quarter_of_the_radar(move):
    at = [-1.25, -1.0, -0.75, -0.5, -0.25, 0.0]
    maps = [showers(h, move) for h in at]
    for hours in (0.25, 4):                                              # as fine as it can be told, and over the wide of it
        v = found(maps, at, hours)
        assert np.abs(v[0] - move[0]).max() < 4 and np.abs(v[1] - move[1]).max() < 4


@pytest.mark.parametrize('hours', [1, 3])
def test_two_maps_an_hour_or_three_apart(hours):
    v = found([showers(0, (12, 40), False), showers(hours, (12, 40), False)], [0, hours])
    assert np.abs(v[0] - 12).max() < 6 and np.abs(v[1] - 40).max() < 6


def test_a_wide_band_is_not_slowed():
    """Wide rain is as alike a little off as where it went, so its squares' fading edges held it back by half."""
    j, i = np.mgrid[:NY, :NX]

    def band(h):
        x = 150 + 0.4 * (j - 300) + 25 * h                               # 50 km/h to the east
        return np.where(WHERE, 3 * np.exp(-((i - x) / 45) ** 2) * (1.2 + np.sin(j / 23 + 0.4 * h * 25 / 40)), np.nan).astype(np.float32)
    at = [-1.0, -0.5, 0.0]
    v = M.field(M.motion([band(h) for h in at], at), (NY, NX), 0.25)[:, 200:400:20, 120:260:20] * 2
    across = v[1] - 0.4 * v[0]                                           # along itself a band can be told apart only by its heavier parts
    assert abs(np.median(across) - 50) < 5


def test_little_rain_says_nothing_and_an_odd_square_is_not_believed():
    dry = np.where(WHERE, 0, np.nan).astype(np.float32)
    assert M.motion([dry, dry], [0, 0.5]) is None and M.motion([dry], [0]) is None
    at, move = [-1.0, -0.5, 0.0], (0, 60)
    maps = [showers(h, move) for h in at]
    for k, m in enumerate(maps):                                         # a patch of clutter that jumps about
        m[80:130, 100 + 40 * (k % 2):150 + 40 * (k % 2)] = 6
    v = found(maps, at, 0.25)
    assert np.abs(v[1][3:] - 60).max() < 6 and np.abs(v[0][3:]).max() < 6


def test_a_map_is_carried_to_where_its_rain_will_be():
    moves = np.stack([np.full((2, 40, 42), 15.0, np.float32), np.full((2, 40, 42), 25.0, np.float32)], 1), 16       # 30 and 50 km/h
    now = showers(0, (30, 50))
    for hours in (1.25, 3.0, -2.0):
        a, o = M.carried(now, moves, hours), showers(hours, (30, 50))
        ok = np.isfinite(a) & np.isfinite(o)
        assert np.abs(a - o)[ok].mean() < 0.06 * o[ok].mean() + 0.01
        assert np.isfinite(a).sum() < 1.01 * WHERE.sum()                 # what comes from where it was not seen is not known:
        assert np.isnan(a[20 if hours > 0 else 580, 320])                # so at the edge it moves away from (the radar's own is at 10 and 590)
    assert np.nanmax(np.abs(M.carried(now, moves, 0) - now)) < 1e-4
