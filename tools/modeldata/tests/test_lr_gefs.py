"""The NAO and the AO five weeks ahead (mdata/lr_gefs.py): python -m pytest tools/modeldata/tests/test_lr_gefs.py

26 Dec 2026, the user: "Make each Long Range forecast and model much much better." The numbers fitted to past forecasts
(lr_index.json) are read as they are; the maps are made up here, so nothing is asked of the internet.
"""
import json
import os
import sys
import tempfile
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pytest

os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp(prefix='mdata-test-'))
os.environ.pop('MDATA_GRID', None)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mdata import lr_gefs as G, lr_weeks as W                             # noqa: E402

RUN = datetime(2026, 12, 26, tzinfo=timezone.utc)
LAT, LON = np.meshgrid(W.HLAT, W.HLON, indexing='ij')


def bump(lat, lon, size=12.0):
    """A hill of 1 round a place."""
    dx = (LON - lon + 180) % 360 - 180
    return np.exp(-(((LAT - lat) / size) ** 2 + (dx * np.cos(np.radians(LAT)) / size) ** 2))


def level(k, day, want):
    """A map whose index is `want` on that day: an even field, with the index's own pattern on top."""
    base = np.full(LAT.shape, 5500.0 if k == 'nao' else 1013.0)
    w = W.waves(W.phase(day), G.fit()[k]['w'])
    return (base + w * (want - G.index(k, day, base)) / (w ** 2).sum()).astype(np.float32)


@pytest.fixture
def world(monkeypatch):
    """GEFS's kept days, ECMWF's, the analyses and CPC's file, all made up: the index is `ahead(k, day)` on every map."""
    state = {'ahead': lambda k, d: 0.8, 'ecmwf': 0.0, 'missing': set(), 'reads': []}

    def gefs_days(run, first, last):
        state['reads'].append((run.date(), first, last))
        out = {v: np.full((35, 37, 79), 1013.0, np.float32) for v in W.VARS}
        for v, k in (('zh', 'nao'), ('mh', 'ao')):
            out[v] = np.stack([level(k, run.date() + timedelta(days=d), state['ahead'](k, d)) if d not in state['missing'] else np.full(LAT.shape, np.nan) for d in range(1, 36)])
        return out

    def ecmwf_days(run):
        return {'m': np.full((14, 37, 79), 1013.0 + state['ecmwf'], np.float32)}

    def analysis(run):
        return {v: level(k, run.date(), 0.5) for v, k in (('zh', 'nao'), ('mh', 'ao'))}

    def get(url, **_):
        rows = ['year,month,day,x'] + [f'{d.year},{d.month},{d.day},{0.25}' for d in (date(2026, 12, 23) - timedelta(days=i) for i in range(400, -1, -1))]
        return '\n'.join(rows).encode()
    for name, fn in (('gefs_days', gefs_days), ('ecmwf_days', ecmwf_days), ('analysis', analysis), ('get', get)):
        monkeypatch.setattr(G, name, fn)
    return state


WEEKLY = {'run': '2026-12-26T00:00Z', 'run_late': '2026-12-25T00:00Z', 'ecmwf': ['m', 'p', 't']}


def test_the_hemisphere_is_the_mean_round_each_point_and_goes_round_the_globe():
    lat, lon = np.meshgrid(np.arange(90, -90.1, -0.5), np.arange(0, 360, 0.5), indexing='ij')
    h = W.hemisphere(lat)
    assert h.shape == (26, 120)
    np.testing.assert_allclose(h[1:, 0], W.HLAT[1:], atol=1e-4)
    assert 89.3 < h[0, 0] < 90                                            # the pole has points on one side only
    np.testing.assert_allclose(W.hemisphere(np.cos(np.radians(lon)))[5], np.cos(np.radians(W.HLON)), atol=1e-3)


def test_the_indices_answer_to_the_right_places():
    for day in (date(2026, 1, 15), date(2026, 4, 15), date(2026, 7, 15), date(2026, 10, 15)):
        move = lambda k, m: float((W.waves(W.phase(day), G.fit()[k]['w']) * m).sum())  # noqa: B023, E731
        assert move('nao', -100 * bump(68, 330)) > 0.05                   # lower over Iceland and Greenland: more positive
        assert move('nao', 100 * (bump(40, 305) + bump(40, 330) + bump(44, 355))) > 0.1        # higher from Newfoundland to Spain: the same
        assert move('ao', -10 * bump(90, 0, 15)) > 0.3                    # lower over the pole
    assert G.fit()['nao']['check']['r'] > 0.9 and G.fit()['ao']['check']['r'] > 0.97


def test_a_forecast_is_believed_less_the_further_ahead_it_is():
    for k in G.NAMES:
        f, day = G.fit()[k]['line'], date(2027, 1, 10)
        reach = [G.corrected(k, day, d, 2.0)[0] - G.corrected(k, day, d, 0.0)[0] for d in (1, 10, 14, 21)]
        assert 1.8 < reach[0] < 2.2 and reach[0] > reach[1] > reach[2] > reach[3] > 0
        assert G.corrected(k, day, 30, 2.0)[0] - G.corrected(k, day, 30, 0.0)[0] < 1.3
        sd = [G.corrected(k, day, d, 1.0)[1] for d in (1, 7, 14)]
        assert sd[0] < sd[1] < sd[2]
        assert len(f['slope']) == len(f['mean']) == len(f['at']) == len(f['sd']) == 35


def test_the_chance_and_the_record_go_together():
    assert G.chance(0, 1) == 50 and G.chance(1, 1) == pytest.approx(84.1, abs=0.1) and G.chance(-3, 1) < 1
    for k in G.NAMES:
        r = G.fit()[k]['record']
        assert r['nothing'] == [False, False, False, True, True]
        assert all(len(r[a]) == 5 for a in ('hit', 'base', 'gain'))
        assert all(h > b + 4 for h, b, n in zip(r['hit'], r['base'], r['nothing']) if not n)
        for m in range(1, 13):
            for side in ('pos', 'neg'):
                e = G.fit()[k]['uk'][str(m)][side]
                assert e['weeks'] >= 40 and all(e[v] is None or (max(e[v][0], 100 - e[v][0]) >= 60) for v in 'tpw')
    jan = G.fit()['nao']['uk']['1']                                       # the best known of these links: a negative NAO in winter
    assert jan['neg']['t'][0] < 30 and jan['neg']['w'][0] < 30 and jan['pos']['p'][0] > 60


def test_what_the_page_gets(world):
    out = G.run(None, WEEKLY)
    assert out['run'] == WEEKLY['run'] and out['run_late'] == WEEKLY['run_late'] and out['ecmwf'] is True
    assert out['days'][0] == '2026-12-26' and out['days'][-1] == '2027-01-30' and len(out['days']) == 36
    assert world['reads'] == [(date(2026, 12, 26), 1, 14), (date(2026, 12, 25), 15, 35)]
    for k in G.NAMES:
        o = out[k]
        assert o['line'][0] == [0.5, 0]                                   # the run's own start, as it is
        assert 0.6 < o['line'][1][0] < 1.0 and o['line'][34] is not None and o['line'][35] is None  # yesterday's run ends a day sooner
        assert [w['week'] for w in o['weeks']] == [1, 2, 3, 4, 5] and o['weeks'][0]['from'].startswith('2026-12-26') and o['weeks'][4]['to'].startswith('2027-01-30')
        assert o['weeks'][0]['up'] > 95 and [w['nothing'] for w in o['weeks']] == [False, False, False, True, True]
        assert 40 < o['weeks'][4]['up'] < 80
        assert o['since'] == [['2026-12-24', 0.5], ['2026-12-25', 0.5]]   # CPC's file ends on the 23rd
        assert len(out['observed'][k]) == 90 and out['observed'][k][-1] == ['2026-12-23', 0.25]
    assert len(json.dumps(out)) < 20000


def test_kept_while_nothing_is_new_and_made_again_when_something_is(world):
    first = G.run(None, WEEKLY)
    assert G.run(first, WEEKLY) is first
    assert G.run(first, {**WEEKLY, 'ecmwf': []})['ecmwf'] is False
    assert G.run(first, {**WEEKLY, 'run': '2026-12-27T00:00Z'})['run'].startswith('2026-12-27')
    old_way = {'run': WEEKLY['run'], 'nao': {'members': [[1, 2]]}, 'observed': {'nao': [], 'ao': []}}
    assert 'weeks' in G.run(old_way, WEEKLY)['nao']
    assert G.run(first, None) is first


def test_a_run_that_is_not_all_there_leaves_the_last_good_one(world):
    first = G.run(None, WEEKLY)
    world['missing'] = set(range(20, 30))
    again = G.run(first, {**WEEKLY, 'run': '2026-12-27T00:00Z'})
    assert again['run'] == first['run'] and again['nao']['weeks'] == first['nao']['weeks']
    gap = G.run(None, WEEKLY)                                             # with nothing to fall back on: the weeks there are
    assert ['index' in w for w in gap['nao']['weeks']] == [True, True, False, False, True]
    assert gap['nao']['line'][24] is None
    world['missing'] = set()
    assert G.whole(G.run(gap, WEEKLY))                                    # tried again, though the run is the same
    world['missing'] = set(range(1, 36))
    old_way = {'run': 'x', 'nao': {'members': [[1]]}}
    assert G.run(old_way, WEEKLY) is old_way and G.run(None, WEEKLY) is None


def test_ecmwf_moves_only_the_first_two_weeks(world, monkeypatch):
    a = G.run(None, WEEKLY)
    monkeypatch.setattr(G, 'ecmwf_days', lambda run: {'m': np.stack([1013 - 12 * np.exp(-(((W.RLAT[:, None] - 65) / 8) ** 2 + ((W.RLON[None] + 20) / 14) ** 2))] * 14).astype(np.float32)})
    b = G.run(None, WEEKLY)
    assert b['nao']['weeks'][0]['index'] > a['nao']['weeks'][0]['index'] + 0.05       # a deeper Icelandic low
    assert b['nao']['weeks'][3] == a['nao']['weeks'][3] and b['nao']['line'][20] == a['nao']['line'][20]


def test_cpc_being_away_keeps_its_last_days(world, monkeypatch):
    first = G.run(None, WEEKLY)

    def away(url, **_):
        raise OSError('no answer')
    monkeypatch.setattr(G, 'get', away)
    again = G.run(first, {**WEEKLY, 'run': '2026-12-27T00:00Z'})
    assert again['observed'] == first['observed'] and again['run'].startswith('2026-12-27')
    bare = G.run(None, WEEKLY)
    assert bare['observed'] == {'nao': [], 'ao': []} and bare['nao']['since'] == [] and len(bare['nao']['weeks']) == 5


def test_a_file_kept_without_the_hemisphere_gets_only_that(monkeypatch, tmp_path):
    monkeypatch.setattr(W, 'CACHE', tmp_path)
    W._keep('gefs', RUN, {v: np.ones((35,) + W.SHAPE, np.float32) for v in W.VARS})
    asked = []

    def messages(url, keys):
        asked.append((int(url[-3:]), sorted(keys)))
        return {k: (np.full((361, 720), 5500.0 if k == 'z' else 101300.0), {}) for k in keys}
    monkeypatch.setattr(W, 'messages', messages)
    out = W.gefs_days(RUN, 1, 3)
    assert sorted(asked) == [(24, ['m', 'z']), (48, ['m', 'z']), (72, ['m', 'z'])]
    assert np.allclose(out['zh'][:3], 5500) and np.allclose(out['mh'][:3], 1013) and np.isnan(out['zh'][3:]).all() and (out['t'] == 1).all()
    asked.clear()
    W.gefs_days(RUN, 1, 3)
    assert asked == []
