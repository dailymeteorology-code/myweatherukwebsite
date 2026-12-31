"""ECMWF's IFS at 9 km (mdata/ifs9.py): its hours, its grid and what its amounts are of.

  python -m pytest tools/modeldata/tests/test_ifs9.py"""
from __future__ import annotations

import os
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pytest

os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp(prefix='mdata-test-'))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mdata import ifs9                                                  # noqa: E402
from mdata.models import MODELS, SOURCES                                # noqa: E402
from mdata.recipes import RECIPES                                       # noqa: E402

NOON, SIX = (datetime(2026, 12, 31, h, tzinfo=timezone.utc) for h in (12, 6))
M = MODELS['ifs9']


def test_hours():
    long, short = M.schedule(NOON), M.schedule(SIX)
    assert len(long) == 145 and len(short) == 109 and long[-1] == 360 and short[-1] == 144          # as many as the store has files
    assert [b - a for a, b in zip(long, long[1:])] == [1] * 90 + [3] * 18 + [6] * 36
    assert all(M._span(b) == b - a for a, b in zip(long, long[1:]))
    assert M.url(NOON, 93).endswith('/ecmwf_ifs/2026/12/31/1200Z/2027-01-04T0900.om')


def test_the_grid():
    lat, n, first = ifs9.rows()
    assert n.sum() == 6599680 and first[-1] + n[-1] == 6599680 and lat[0] > 89.9 and np.allclose(lat, -lat[::-1])
    lon0 = np.concatenate([np.arange(k) * 360 / k for k in n])                                       # a field that is the place itself
    lon, la = np.meshgrid(np.linspace(-40, 45, 60), np.linspace(20, 80, 50))
    lo, hi, idx, share = ifs9.places(lon, la)
    assert 0 <= lo < hi <= 6599680 and np.allclose(share.sum(0), 1)
    field = np.repeat(lat, n) + 3 * np.cos(np.radians(lon0))
    assert np.abs((field[lo:hi][idx] * share).sum(0) - (la + 3 * np.cos(np.radians(lon)))).max() < 1e-3


def test_what_it_gives(monkeypatch):
    def read(url, name, lo, hi):
        return np.full(4, {'temperature_2m': 10.0, 'dew_point_2m': 10.0, 'pressure_msl': 101325.0, 'precipitation': 6.0, 'snow_depth': 0.05,
                           'wind_u_component_10m': 3.0, 'wind_v_component_10m': 4.0, 'visibility': 9000.0, 'temperature_2m_max': 12.0}[name], np.float32)
    monkeypatch.setattr(ifs9, 'read', read)
    monkeypatch.setattr(M, '_at', (0, 4, np.arange(4).reshape(4, 1, 1), np.full((4, 1, 1), 0.25, np.float32)))
    at = lambda v, h, p: float(np.asarray(M.field(NOON, h, v, p)).ravel()[0])                        # noqa: E731
    assert at('mslp', 24, 23) == pytest.approx(1013.25) and at('rh2', 24, 23) == pytest.approx(100) and at('snow_depth', 24, 23) == pytest.approx(5)
    assert at('wind10', 24, 23) == pytest.approx(11.185, abs=0.01) and at('vis', 24, 23) == pytest.approx(9)
    assert at('precip_rate', 24, 23) == 6 and at('precip_rate', 93, 90) == 2 and at('precip_rate', 150, 144) == 1
    a, span = M.field(NOON, 150, 'precip_total', 144)
    assert float(a[0, 0]) == 6 and span == 6
    with pytest.raises(ValueError):
        M.field(NOON, 24, 'precip_total', 22)                                                        # a run with an hour missing: no total made up
    with pytest.raises(KeyError):
        M.field(NOON, 93, 't2max', 90)
    zero, span = M.field(NOON, 0, 'precip_total', None)
    assert span == 0 and not zero.any()


def test_it_is_registered():
    from mdata.common import grid_of
    from mdata.models import VARIABLES
    assert 'AWS' in SOURCES['ifs9'] and 'CC BY 4.0' in SOURCES['ifs9'] and grid_of('ifs9') == 'eu'
    assert set(M.variables) <= set(VARIABLES)
    made = {'ptype', 'snow_acc', 'gust_peak', 'wx'} | set(RECIPES)
    assert {v for v in M.variables if v not in M.SPEC} <= made


def test_a_total_adds_up_and_what_never_comes(monkeypatch):
    from mdata import job
    from mdata.common import read_frame
    steps = [0, 1, 2, 3]
    monkeypatch.setattr(job, 'steps_for', lambda m, r: steps)
    monkeypatch.setattr(ifs9.IFS9, 'field', lambda self, run, h, var, prev, prev_raw=None:
                        (np.full((job.VARIABLES and ifs9.lonlat()[0].shape), float(h), np.float32), 1 if h else 0))
    job.main('ifs9', NOON.isoformat(), 'precip_total')
    got = [float(np.nanmean(read_frame(job.run_dir('ifs9', NOON, 'precip_total') / f'{h}.bin')[0])) for h in steps]
    assert got == pytest.approx([0, 1, 3, 6], abs=0.05)
    every = M.schedule(NOON)
    assert M.never(NOON, 'gust10', every) == [0] and M.never(NOON, 'snow_depth', every) == [] and M.never(NOON, 't2', every) == []
    assert M.never(SIX, 'snow_depth', M.schedule(SIX)) == M.schedule(SIX)
    assert M.never(NOON, 't2max', every) == [0] + [h for h in every if h > 90]
