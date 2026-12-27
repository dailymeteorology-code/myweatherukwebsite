"""The right-now analysis (mdata/now.py): what the airports report is spread round them, but not what is only a matter of timing."""
from datetime import datetime, timedelta, timezone

import numpy as np

from mdata import fog, now as W
from mdata.common import NX, NY, write_frame, write_json
from mdata.models import VARIABLES

L, L2 = W.SPREAD['t2'][0], W.SECOND_KM['t2']


def front(col, warm=13., cold=8.):
    """Cold air west of a column, warm east of it."""
    f = np.full((NY, NX), warm, np.float32)
    f[:, :col] = cold
    return f


def test_a_front_a_little_late_makes_no_air_warmer_than_either_side_of_it():
    before, at, after = front(300), front(400), front(480)
    rng = (np.minimum.reduce([before, at, after]), np.maximum.reduce([before, at, after]))
    # the front is really still at column 370: two airports the UKV has in the cold air report the warm
    obs = [(375.5, 400.5, 13.), (385.5, 420.5, 13.), (300.5, 400.5, 8.), (520.5, 400.5, 13.)]
    A = W.two_passes(obs, at, L, L2)
    assert A[405, 402] > 15                                       # what it was: 13 in the UKV, and the airports' five degrees on top
    B = W.in_time(A, obs, rng, L, L2)
    assert abs(B[405, 402] - 13) < 0.05                           # no warmer than the air ahead of the front
    assert B[400, 375] > 11.5                                     # and the airports the front has not reached stay warm
    assert B.min() > 7.95 and B.max() < 13.05


def test_a_steady_difference_is_corrected_in_full():
    at = np.full((NY, NX), 10., np.float32)
    obs = [(400.5, 400.5, 12.), (420.5, 410.5, 12.), (380.5, 395.5, 11.)]
    A = W.two_passes(obs, at, L, L2)
    assert 11.5 < A[400, 400] < 12.1
    np.testing.assert_allclose(W.in_time(A, obs, (at, at), L, L2), A, atol=1e-4)


def test_a_front_in_air_that_is_warmer_all_round_keeps_the_warmth():
    before, at, after = front(300), front(400), front(480)
    rng = (np.minimum.reduce([before, at, after]), np.maximum.reduce([before, at, after]))
    obs = [(385.5, 420.5, 14.), (420.5, 400.5, 14.), (440.5, 410.5, 14.)]      # a degree more than the UKV has anywhere
    B = W.in_time(W.two_passes(obs, at, L, L2), obs, rng, L, L2)
    assert 13.6 < B[405, 422] < 14.1


def test_the_range_over_the_hour(monkeypatch):
    t0 = datetime(2026, 12, 26, 13, tzinfo=timezone.utc)
    hours = {t0 - timedelta(hours=1): 12., t0: 9., t0 + timedelta(hours=1): 10.}
    monkeypatch.setattr(W, 'ukv_hour', lambda V, only=None: {'t2': np.full((NY, NX), hours[V], np.float32)})
    lo, hi = W.hour_range(t0, ('t2',))['t2']
    assert (lo[0, 0], hi[0, 0]) == (9, 12)
    lo, hi = W.hour_range(t0 + timedelta(minutes=30), ('t2',))['t2']           # an hour back is 12:30, between 12 and 9
    assert (lo[0, 0], hi[0, 0]) == (9, 10.5)
    assert W.hour_range(t0 + timedelta(hours=3), ('t2',)) == {}                 # hours the UKV has not: no limit


def vis_run(root, tag, hours, made=fog.MADE):
    """A run of MWUK with so many km everywhere at some hours."""
    d = root / 'consensus' / tag / 'vis'
    for h, km in hours.items():
        write_frame(d / f'{h}.bin', np.full((NY, NX), km, np.float32), VARIABLES['vis'], {})
    write_json(d / 'status.json', {'state': 'complete', 'made': made})


def test_mwuks_visibility_at_a_time(monkeypatch, tmp_path):
    monkeypatch.setattr(W, 'frames_root', lambda grid: tmp_path)
    at = lambda *t: W.mwuk_vis(datetime(2026, 12, 26, *t, tzinfo=timezone.utc))          # noqa: E731
    assert at(12) is None
    vis_run(tmp_path, '20261226T0600Z', {h: 20. for h in range(0, 13)})
    vis_run(tmp_path, '20261226T0900Z', {3: 0.2, 4: 0.8, 5: 5.})
    assert abs(at(12)[5, 5] - 0.2) < 0.02 and abs(at(12, 30)[5, 5] - 0.4) < 0.03         # between two hours by its logarithm: not 0.5
    assert abs(at(13)[5, 5] - 0.8) < 0.03 and at(12).dtype == np.float32
    assert abs(at(14, 15)[5, 5] - 20) < 0.3                                              # past its newest hours the run before
    assert at(19) is None and at(5) is None
    vis_run(tmp_path, '20261226T1200Z', {0: 50., 1: 50.}, made=None)                     # made the old way: left alone
    assert abs(at(12)[5, 5] - 0.2) < 0.02


def test_the_airports_in_fog_are_noted():
    a = lambda km, wx='', **k: {'lat': 51.8747, 'lon': -0.3683, 'elev': 160, 'vis': km, 'wx': wx, **k}                # noqa: E731
    near = {'EGGW': a(0.0), 'EGSS': a(1.2, 'BR'), 'EGLL': a(10.), 'EGNM': a(None, 'FG', lat=53.8659, lon=-1.6606, elev=None), 'EGHI': a(None)}
    assert W.in_fog(near) == [[51.875, -0.368, 160], [53.866, -1.661, None]]
    assert W.in_fog({}) == []


def test_the_live_visibility_is_mwuks_held_to_the_reports(monkeypatch):
    monkeypatch.setattr(W, '_orog', lambda: None)
    t2, td2 = np.full((NY, NX), 4., np.float32), np.full((NY, NX), 3.6, np.float32)
    mine = np.full((NY, NX), 30., np.float32)
    mine[:, :300] = 0.4                                                                  # fog in the west by MWUK
    near = {'A': {'id': 'A', 'gx': 600.5, 'gy': 500.5, 'vis': 0.3, 'elev': None, 'wx': 'FG'}}
    a = W.analyse_vis(mine, near, t2, td2)
    assert a[500, 100] < 0.5 and a[500, 600] < 1 and a[100, 900] > 25
