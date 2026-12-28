"""No step of MWUK's waits for itself. A step takes a turn for its heavy part (consensus._COMBINE: three at a time) and must not
ask for another while it has one. On 26 Dec 2026 three steps of the kind of precipitation each had a turn and waited for a
second, to work out a dew point that was not made yet: the job stood still for good, and all of the UK's map behind it.

  python -m pytest tools/modeldata/tests/test_turns.py"""
from __future__ import annotations

import os
import sys
import tempfile
import threading
import traceback
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pytest

os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp(prefix='mdata-test-'))
os.environ.pop('MDATA_GRID', None)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mdata import consensus as C, europe as E                           # noqa: E402
from mdata.common import grid_meta, grid_of                             # noqa: E402

T0 = datetime(2026, 12, 26, 15, tzinfo=timezone.utc)


class Turns:
    """The turns, with a note of every step that asked for one while it had one."""

    def __init__(self):
        self.mine, self.twice, self.taken = threading.local(), [], 0

    def __enter__(self):
        n = getattr(self.mine, 'n', 0)
        if n:
            self.twice.append(''.join(traceback.format_stack(limit=5)))
        self.mine.n, self.taken = n + 1, self.taken + 1

    def __exit__(self, *exc):
        self.mine.n -= 1


@pytest.mark.parametrize('model', [C.ConsensusModel, E.ConsensusEurope], ids=['uk', 'europe'])
def test_the_kind_of_rain_that_only_the_radar_has(model, monkeypatch):
    """Its air is worked out there and then, where the run's temperature and dew point are not made yet."""
    m, turns = model(), Turns()
    g = grid_meta(grid_of(m.id))
    rate = np.zeros((g['ny'], g['nx']), np.float32)
    rate[100:140, 100:140] = 1.0

    def field(run, h, var, prev, raw=None):
        if var == 'precip_rate':
            return rate
        with C._COMBINE:                                                # as every layer that is joined from the members' does
            return np.full(rate.shape, {'t2': -2.0, 'td2': -3.0}[var], np.float32)
    dry = lambda mid, mrun, lead, idx: (np.zeros(idx.size, bool), np.zeros(idx.size, bool), np.full(idx.size, np.nan))   # noqa: E731
    monkeypatch.setattr(C, '_COMBINE', turns)
    monkeypatch.setattr(C.ahead, 'tells', lambda run, h: True)
    monkeypatch.setattr(m, 'field', field)
    monkeypatch.setattr(m, 'uk_rate', lambda run, h: rate)
    monkeypatch.setattr(m, 'members', lambda run, var, h=None: [(k, T0) for k in C.MEMBERS])
    monkeypatch.setattr(m, '_kinds', dry)
    if hasattr(m, '_status'):
        monkeypatch.setattr(m, '_status', lambda *a: (False, Path('nowhere')))
    out = m._ptype(T0, 4)
    assert ((out > 0) == (rate > 0)).all()
    assert ((out[rate > 0].astype(int) - 1) // 63 == 2).all()           # snow, by the air it was given
    assert turns.taken == 3 and not turns.twice, ''.join(turns.twice)


@pytest.mark.parametrize('model', [C.ConsensusModel, E.ConsensusEurope], ids=['uk', 'europe'])
def test_the_fog(model, monkeypatch, tmp_path):
    """Its two layers (mdata/fog.py) are made from the members' own maps, on Europe's map with the UK's laid in: they need no turn."""
    turns = Turns()
    monkeypatch.setattr(C, '_COMBINE', turns)
    monkeypatch.setattr(C.ahead, 'KEPT', tmp_path / 'ahead')
    air = {'t2': 4.0, 'td2': 3.0, 'wind10': 5.0, 'mslp': 1020.0, 'vis': 10.0}
    for c in (C.ConsensusModel, E.ConsensusEurope):                     # (the UK's own version, too, that Europe's asks)
        monkeypatch.setattr(c, 'members', lambda self, run, var, h=None: [(k, T0) for k in ('mo_global', 'ifs', 'aifs')])
        monkeypatch.setattr(c, '_mstep_list', lambda self, mid, mrun: [0, 3, 6])
        monkeypatch.setattr(c, '_raw', lambda self, mid, mrun, var, step: np.full((grid_meta('eu')['ny'], grid_meta('eu')['nx']), air[var], np.float32))
    m = model()
    if hasattr(m, '_status'):
        monkeypatch.setattr(m, '_status', lambda *a: (False, Path('nowhere')))
    for var in C.fog.LAYERS:
        assert np.isfinite(m.field(T0, 4, var, None)).all()
    assert turns.taken == 0 and not turns.twice


def test_the_dew_point_around_the_uk(monkeypatch):
    """It is held to the temperature there, which is joined in a turn of its own where the run's is not made yet."""
    from mdata import weights as W
    m, turns = E.ConsensusEurope(), Turns()
    g = grid_meta('eu')
    monkeypatch.setattr(C, '_COMBINE', turns)
    monkeypatch.setitem(W._FIXED, 'heights', {'map': np.zeros((g['ny'], g['nx']), np.int16)})
    monkeypatch.setattr(m, '_uk_own', lambda run, h, var: np.full((grid_meta('uk')['ny'], grid_meta('uk')['nx']), 1.0, np.float32))
    monkeypatch.setattr(m, 'members', lambda run, var, h=None: [(k, T0) for k in ('icon_europe', 'ifs', 'aifs', 'gfs', 'mo_global')])
    monkeypatch.setattr(m, '_mstep_list', lambda mid, mrun: [0, 6, 12] if mid in ('ifs', 'aifs') else [0, 3, 6, 9, 12])        # (so two need the others' bend)
    monkeypatch.setattr(m, '_raw', lambda mid, mrun, var, step: np.full((g['ny'], g['nx']), {'t2': 5.0, 'td2': 3.0}[var], np.float32))
    monkeypatch.setattr(m, '_status', lambda *a: (False, Path('nowhere')))
    out = m.field(T0, 9, 'td2', None)
    assert out.shape == (g['ny'], g['nx']) and np.isfinite(out).all() and out.max() < 4 and W.HILLY == ('t2', 'td2')
    assert turns.taken >= 2 and not turns.twice, ''.join(turns.twice)
