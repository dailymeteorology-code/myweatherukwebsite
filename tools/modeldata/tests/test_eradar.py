"""The radar of Europe (mdata/eradar.py, eradar_more.py): python -m pytest tools/modeldata/tests/test_eradar.py

2 Jan 2027, for the Live Data page. Made-up rain: what is written must come back as it was, and the hours to come must take the model's word more and more.
"""
import json
import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np

os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp(prefix='mdata-test-'))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mdata import eradar as E                                            # noqa: E402
from mdata import eradar_more as M                                       # noqa: E402

T = datetime(2027, 1, 2, 15, 45, tzinfo=timezone.utc)


def field():
    """Rain of 3 mm/h in a block, none round it, and a corner no radar sees."""
    r = np.zeros((E.NY, E.NX), np.float32)
    r[1000:1400, 900:1500] = 3
    r[:600, :700] = np.nan
    return r


def test_a_rate_keeps_its_value_within_two_per_cent():
    r = np.array([0, 0.03, 0.06, 0.5, 1, 7.3, 60, 200, 400, np.nan], np.float32)
    c = E.code(r)
    assert c[0] == 0 and c[1] == 0 and c[-1] == E.SEEN and c[2] == 1 and c[7] == c[8] == 250
    back = E.RATES[c[2:8]]
    assert np.all(np.abs(back / r[2:8] - 1) < 0.02)


def test_what_is_packed_comes_back_at_every_detail(tmp_path):
    r = field()
    two = E.coarser(r)
    flow = np.zeros((2, 69, 60), np.float32)
    E.write_pack(tmp_path / 'a.pk', {1: E.code(r), 2: E.code(two)}, flow, {'t': T.isoformat()})
    for km, want in ((1, r), (2, two)):
        got = E.read_pack(tmp_path / 'a.pk', km)[0]
        assert got.shape == want.shape and np.array_equal(np.isnan(got), np.isnan(want))
        assert np.allclose(np.nan_to_num(got), np.nan_to_num(want), rtol=0.02, atol=0.001)
    assert (tmp_path / 'a.pk').stat().st_size < 400_000                  # dry ground costs next to nothing


def test_specks_go_and_showers_stay():
    r = np.zeros((E.NY, E.NX), np.float32)
    r[2000, 2000] = 5                                                    # one lone square: a bird, a mast
    r[2500:2506, 2500:2506] = 5                                          # a shower of 6 km
    out = E.unspeckled(r)
    assert out[2000, 2000] == 0 and out[2502, 2502] == 5


def test_the_hours_to_come_lean_on_the_model_more_and_more():
    a = [np.interp(h, *M.SAYS) for h in (0, 0.25, 1, 2, 4, 6, 9)]
    assert a[0] == 1 and a[-1] == 0 and all(x >= y for x, y in zip(a, a[1:]))
    t = M.ahead_times(T)
    assert t[0] == T + timedelta(minutes=15) and t[-1] <= T + timedelta(hours=M.AHEAD_H)
    assert all(x < y for x, y in zip(t, t[1:])) and all(x.minute == 0 for x in t if x > T + timedelta(hours=2))


def test_rain_the_model_has_dying_out_dies_out():
    here = np.zeros((400, 400), np.float32)
    here[100:200, 100:300] = 4
    gone = np.zeros_like(here)
    amounts = [float(np.nansum(M.joined(here, gone, h))) for h in (0.25, 1, 2, 3, 5)]
    assert all(x >= y for x, y in zip(amounts, amounts[1:])) and amounts[-1] < 0.25 * amounts[0]
    more = [float(np.nansum(M.joined(here, here * 2.5, h))) for h in (0.25, 1, 2, 3, 5)]
    assert more[-1] > 1.8 * more[0]


def test_the_index_says_what_there_is(tmp_path, monkeypatch):
    monkeypatch.setattr(E, 'OUT', tmp_path)
    E._index({'made': E.MADE, 'none': {}, 'frames': {'20270102T1545': {'v': 2, 'src': 'image'}, '20270102T1540': {'v': 1, 'src': 'mid'}},
              'ahead': {'20270102T1530': 'old', '20270102T1600': 'x'}}, T)
    ix = json.loads((tmp_path / 'index.json').read_text())
    assert ix['frames'] == [['20270102T1540', 1, 'mid'], ['20270102T1545', 2, 'image']]
    assert [a[0] for a in ix['ahead']] == ['20270102T1600'] and ix['grid']['nx'] == E.NX
