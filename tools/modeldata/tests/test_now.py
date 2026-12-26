"""The right-now analysis (mdata/now.py): what the airports report is spread round them, but not what is only a matter of timing."""
from datetime import datetime, timedelta, timezone

import numpy as np

from mdata import now as W
from mdata.common import NX, NY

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
