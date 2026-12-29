"""Snow Watch's engine (server/snowwatch/engine.py): the snow that lies on the ground in each forecast, how much of it is new, and what it votes."""
import importlib.util
from pathlib import Path

import numpy as np
import pytest

spec = importlib.util.spec_from_file_location('snowwatch_engine', Path(__file__).resolve().parents[3] / 'server' / 'snowwatch' / 'engine.py')
E = importlib.util.module_from_spec(spec)
spec.loader.exec_module(E)
N = len(E.SIX)


def z(t2, fell=(), deep=None, water=None):
    """One forecast at one place: the temperature at each hour, mm of melted snow so far, and what its centre gives of the snow that lies."""
    line = lambda a: np.array([*a, *[a[-1]] * (N - len(a))], float).reshape(1, N, 1, 1)          # noqa: E731
    nan = np.full((1, N, 1, 1), np.nan)
    return dict(t2=line(t2), flakes=line(fell or [0]), deep=nan if deep is None else line(deep), water=nan if water is None else line(water))


def lies(ens, **k):
    return E.lying(ens, z(**k)).ravel()


def test_a_model_without_a_depth_has_what_fell_less_what_thawed():
    # AIFS: 10 mm at 1 degree lie .46 cm for a mm, and thaw a little from .3 degrees on
    d = lies('aifs', t2=[1], fell=[0, 10])
    assert d[0] == 0 and d[1] == pytest.approx(4.6 - .2 * .7, abs=1e-6)
    assert (np.diff(d[1:]) < 0).all() and (d >= 0).all()              # nothing more falls: it only goes
    assert lies('aifs', t2=[12], fell=[0, 2])[-1] == 0                # and is never less than none
    assert lies('icon', t2=[-5], fell=[0, 10])[1] == pytest.approx(3.9)
    assert np.isnan(lies('aigefs', t2=[-5], fell=[0, 10])).all()      # none of its own, and nothing fitted for it: no snow is made up


def test_a_depth_given_in_coarse_steps_is_filled_in_only_within_its_step():
    # ECMWF's ENS says 0 up to about 1 cm, though 1.5 mm have fallen at freezing point
    assert lies('ifs', t2=[0], fell=[0, 1.5], deep=[0])[1] == pytest.approx(.57 * 1.5)
    # it says none, so there is not more than half a step, whatever has fallen
    assert lies('ifs', t2=[0], fell=[0, 40], deep=[0])[1] == pytest.approx(E.STEP['ifs'])
    # it says 6 cm, so there is not less than that less half a step, although nothing fell
    assert lies('ifs', t2=[0], deep=[0, 6])[1] == pytest.approx(6 - E.STEP['ifs'])
    assert lies('gefs', t2=[-6], fell=[0, 10], deep=[0, 5])[1] == pytest.approx(5.5)


def test_the_met_offices_water_becomes_a_depth_and_thaws_with_it():
    d = lies('mogreps', t2=[-6], water=[4, 14, 7, 7])
    assert d[0] == 0 and d[1] == pytest.approx(8)                     # 10 mm more, .8 cm each at that cold; what lay before is not new
    assert d[2] == pytest.approx(4)                                   # half of the water gone, half of the depth
    assert np.isnan(lies('mogreps', t2=[-6], water=[4, np.nan, 7])).all()


def test_a_fine_depth_is_taken_as_it_is():
    assert lies('geps', t2=[0], fell=[0, 30], deep=[0, 2.34, 1])[1:3] == pytest.approx([2.34, 1])


def test_new_snow_is_the_rise_over_the_least_that_has_lain():
    D = np.array([[5, 3, 6, 4.], [5, 4, 2, 1], [0, 1, .5, 3]]).reshape(3, 4, 1, 1)
    assert E.rise(D).ravel() == pytest.approx([3, 0, 3])              # old snow that thaws hides none of the new, and is none itself


def test_the_vote_goes_by_the_share_of_the_south_with_a_centimetre():
    S = np.zeros((4, len(E.LB), len(E.NB)))
    n, flat = len(E.SOUTH), S.reshape(4, -1)
    flat[0, E.SOUTH[:n * 6 // 10]] = 1
    flat[1, E.SOUTH[:n * 2 // 10]] = 5
    flat[2, E.SOUTH[:n * 2 // 10]] = .9                               # 1 cm once it is rounded begins at .95
    flat[3] = np.nan
    white, vote = E.votes(S)
    assert vote.tolist() == [2, 1, 0, -1]
    assert white[1] == pytest.approx((n * 2 // 10) / n) and np.isnan(white[3])


def test_the_coast_has_the_snow_of_the_land_beside_it():
    y, x = E.SHORE
    land = E._land.reshape(len(E.LB), len(E.NB))
    moved = (y != np.indices(land.shape)[0]) | (x != np.indices(land.shape)[1])
    assert land[y[moved], x[moved]].all() and not moved[land].any()   # only the sea is given another's values, and always the land's
    assert moved.any()
