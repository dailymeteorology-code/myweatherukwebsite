"""The MJO's five weeks (mdata/lr_mjo.py): python -m pytest tools/modeldata/tests/test_lr_mjo.py

26 Dec 2026, the user: "Make each Long Range forecast and model much much better." The fitted numbers (lr_mjo.json) are read as they are;
GEFS's fields are made up here, so nothing is asked of the internet.
"""
import os
import sys
import tempfile
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pytest

os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp(prefix='mdata-test-'))
os.environ.pop('MDATA_GRID', None)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mdata import lr_mjo as M                                            # noqa: E402

RUN = date(2026, 12, 25)
F = M.fit()


def fields(z):
    """The departures from normal whose index is z."""
    _, norm, eof, sd, turn = M._patterns()
    pc = np.array([(z / turn).real, (z / turn).imag]) * sd
    return (pc @ eof).reshape(3, 144) * norm[:, None]


@pytest.fixture
def gefs(monkeypatch, tmp_path):
    """A run whose every member goes round the circle as `way` says, after 121 days with nothing in them."""
    asked = []

    def make(way, missing=()):
        def file(run, member, lead):
            asked.append((run, member, lead))
            if (member, lead) in missing:
                raise OSError('HTTP Error 404: Not Found')
            day = run + timedelta(days=lead)
            z = 0 if member == 'geavg' else way(lead)
            return M.usual_fields(day) + fields(z)
        monkeypatch.setattr(M, '_file', file)
        monkeypatch.setattr(M.time, 'sleep', lambda s: None)
        monkeypatch.setattr(M, 'FIRST', tmp_path / 'mjo' / 'first_days.npz')
        return asked
    return make


def test_the_patterns_give_back_the_index_they_are_asked_for():
    for z in (1 + 0j, -0.4 + 1.7j, -2j):
        assert abs(M.index(fields(z)) - z) < 2e-3


def test_the_five_places_are_the_diagrams_quarters():
    at = lambda deg: 1.5 * np.exp(1j * np.radians(deg))                   # noqa: E731
    assert M.region([0.9j, at(-90), at(0), at(90), at(180), at(-100), at(-80), at(10), at(100), at(170), at(-170)]).tolist() == [0, 1, 2, 3, 4, 1, 1, 2, 3, 4, 4]


def test_the_chances_add_up_and_follow_the_forecast():
    for z in (0, 0.9 - 0.2j, 2j, -3 + 0j):
        p = M.chances(z, 0.7)
        assert abs(p.sum() - 100) < 1e-6 and (p >= 0).all()
    assert M.chances(0, 0.25)[0] > 99 and M.chances(2.5j, 0.4)[3] > 95
    assert M.chances(2.5j, 0.9)[3] < M.chances(2.5j, 0.4)[3]              # the less sure, the less is claimed


def test_the_usual_shares_through_the_year():
    for d in (date(2026, 1, 1), date(2026, 7, 15), date(2026, 12, 31)):
        u = M.usual(d)
        assert abs(u.sum() - 100) < 0.6 and 30 < u[0] < 55
    assert np.abs(M.usual(date(2026, 12, 31)) - M.usual(date(2027, 1, 1))).max() < 0.5


def test_the_120_days_before_are_left_out_of_the_index():
    """a wind that has been there all along is no MJO"""
    steady = fields(1.5 + 0.5j)
    first = {RUN - timedelta(days=k): M.usual_fields(RUN - timedelta(days=k)) + steady for k in range(121)}
    x = np.stack([[M.usual_fields(RUN + timedelta(days=d)) + steady for d in M.LEADS]] * 2)
    assert np.abs(M.members_index(RUN, x, first)).max() < 1e-6


def test_the_drift_is_taken_out_and_the_rest_drawn_in():
    z = np.zeros((31, len(M.LEADS)), complex)
    z += np.random.default_rng(0).normal(0, 0.5, (31, 1)) * (1 + 1j)
    z -= z.mean(0)
    mean, members = M.corrected(RUN, z)
    drift = np.array([M._season(RUN + timedelta(days=d)) @ (np.array(F['a'][0]) + 1j * np.array(F['a'][1]))[j] for j, d in enumerate(M.LEADS)])
    assert np.abs(mean - drift).max() < 1e-9 and np.abs(members.mean(0) - mean).max() < 1e-9
    b = np.hypot(*np.array(F['b']))
    assert (b[:4] > 0.95).all() and b[-1] < 0.7 and (np.diff(b[2:]) < 0).all()        # believed less and less
    spread = np.sqrt((np.abs(members - mean) ** 2).sum(0) / 60)                         # as wide as past forecasts have missed
    assert np.allclose(spread, np.array(F['sd']) / np.sqrt(1 + 1 / 31), rtol=1e-6)


def test_a_whole_forecast(gefs):
    asked = gefs(lambda lead: 2.2 * np.exp(1j * np.radians(-100 + 6 * lead)))            # from the Indian Ocean eastwards
    o = M.forecast(RUN)
    assert o['run'] == '2026-12-25T00:00Z' and len(o['days']) == 34 and o['days'][0] == '2026-12-26' and len(o['members']) == 31
    assert [w['week'] for w in o['weeks']] == [1, 2, 3, 4, 5] and o['weeks'][0]['from'] == '2026-12-26T00:00Z' and o['weeks'][4]['to'] == '2027-01-30T00:00Z'
    assert o['weeks'][0]['top'] == 1 and o['weeks'][0]['p'][1] > 85
    assert all(abs(sum(w['p']) - 100) < 0.4 and abs(sum(w['usual']) - 100) < 0.6 for w in o['weeks'])
    n = len(asked)
    assert n == 121 + 31 * len(M.LEADS)
    assert M.forecast(RUN, o) is o and len(asked) == n                                  # the same run is not read twice
    M.forecast(RUN + timedelta(days=1))
    assert len(asked) == 2 * n - 120                                                    # of the first days only the newest is read


def test_a_member_that_is_not_all_there_is_left_out_and_asked_for_again(gefs):
    asked = gefs(lambda lead: 1.5 + 0j, missing={('gep07', 30)})
    o = M.forecast(RUN)
    assert len(o['members']) == 30
    n = len(asked)
    M.forecast(RUN, o)
    assert len(asked) > n


def test_too_little_is_no_forecast(gefs):
    gefs(lambda lead: 0j, missing={(m, 34) for m in M.MEMBERS[:15]})
    with pytest.raises(RuntimeError, match='whole members'):
        M.forecast(RUN)


def test_the_record_is_better_than_a_guess_and_honest():
    R = F['record']
    assert R['starts'] >= 300 and all(h > b for h, b in zip(R['hit'], R['base'])) and all(np.diff(R['gain']) < 0) and R['gain'][-1] > 0.05
    assert all(abs(said - came) <= 5 for said, came, n in R['honest'] if n > 200)
    assert not any(F['nothing'])
