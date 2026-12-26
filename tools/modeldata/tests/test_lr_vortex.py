"""The polar vortex five weeks ahead (mdata/lr_vortex.py): python -m pytest tools/modeldata/tests/test_lr_vortex.py

26 Dec 2026, the user: "Make each Long Range forecast and model much much better." The numbers fitted to GEFS's re-forecasts and
the measured record (lr_vortex.json) are read as they are; the members are made up here, so nothing is asked of the internet.
"""
import copy
import json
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

from mdata import lr_vortex as X                                          # noqa: E402

WINTER, SUMMER, AUTUMN = date(2026, 1, 4), date(2026, 7, 4), date(2026, 10, 20)


def normals(run):
    return np.array([X.normal(run + timedelta(days=i)) for i in range(1, 36)])


def members(run, off=0.0, spread=4.0, n=30):
    """Members round normal + off, as far apart as `spread`, the same every day."""
    return normals(run)[None] + off + np.linspace(-1.6, 1.6, n)[:, None] * spread


def gefs(run, **k):
    return {'run': f'{run}T00:00Z', 'days': [(run + timedelta(days=i)).isoformat() for i in range(1, 36)], 'members': np.round(members(run, **k), 2).tolist()}


def test_the_normal_is_strong_in_midwinter_and_easterly_in_summer():
    assert len(X.normals()) == 365
    assert 25 < X.normal(date(2026, 1, 15)) < 45
    assert X.normal(date(2026, 7, 1)) < 0
    assert X.normal(date(2028, 12, 31)) == X.normal(date(2026, 12, 31))   # a leap year's last day


def test_gefs_keeps_the_vortex_too_strong_so_the_later_days_come_down():
    d = np.nanmean(X.corrected(WINTER, members(WINTER)), 0) - normals(WINTER)
    assert abs(d[:3]).max() < 1.5                                         # hardly anything in the first days
    assert -9 < d[20:30].mean() < -1.5                                    # metres a second, after three and four weeks


def test_what_is_far_from_normal_is_believed_less_the_further_ahead():
    far = np.nanmean(X.corrected(WINTER, members(WINTER, off=20)), 0) - np.nanmean(X.corrected(WINTER, members(WINTER)), 0)
    assert far[1] == pytest.approx(20, abs=2)
    assert far[-1] < 0.95 * far[1]
    assert (far > 0).all()


def test_the_members_stay_in_order_and_the_missing_stay_missing():
    u = members(WINTER)
    u[3, 10] = np.nan
    u[:27, 30] = np.nan                                                   # three members left: too few to say anything
    v = X.corrected(WINTER, u)
    assert np.isnan(v[3, 10]) and np.isfinite(v[4, 10])
    assert np.isnan(v[:, 30]).all()
    keep = [i for i in range(35) if i not in (10, 30)]
    assert (np.diff(v[:, keep], axis=0) > 0).all()


def test_nothing_is_changed_in_summer():
    u = members(SUMMER)
    assert np.allclose(X.corrected(SUMMER, u), u, atol=1e-6)


def test_the_weeks_begin_the_day_after_the_run_and_carry_whole_numbers():
    o = X.run(gefs(WINTER))
    assert [w['week'] for w in o['weeks']] == [1, 2, 3, 4, 5]
    assert o['weeks'][0]['from'] == '2026-01-05T00:00Z' and o['weeks'][0]['to'] == '2026-01-12T00:00Z'
    assert o['weeks'][4]['to'] == '2026-02-09T00:00Z'
    assert o['days'][0] == '2026-01-05' and len(o['days']) == 35 and len(o['members']) == 30
    for w in o['weeks']:
        assert 0 <= w['weaker'] <= 100 and 0 <= w['rev'] <= 100 and 0 < w['usual'] < 40 and w['season']
    json.dumps(o)                                                         # nothing in it that JSON does not know


def test_a_vortex_that_every_member_breaks_is_likely_to_break_and_a_strong_one_is_not():
    broken, strong = X.run(gefs(WINTER, off=-45))['weeks'], X.run(gefs(WINTER, off=25))['weeks']
    assert broken[0]['rev'] > 90 and strong[0]['rev'] < 3
    assert broken[1]['rev'] > strong[1]['rev'] + 60
    assert broken[0]['weaker'] > 99 and strong[0]['weaker'] < 1
    # further ahead the chance goes back towards the usual one, from either side
    assert strong[4]['rev'] < strong[4]['usual'] < broken[4]['rev'] < broken[0]['rev']


def test_the_five_weeks_get_one_chance_never_below_a_single_weeks():
    for off in (-45, -32, 0, 25):
        o = X.run(gefs(WINTER, off=off))
        if off == -45:                                                    # reversed already: there is nothing left to forecast
            assert o['five'] is None
            continue
        f = o['five']
        assert f['to'] == o['weeks'][4]['to'] and 10 < f['usual'] < 45
        assert f['rev'] >= max(w['rev'] for w in o['weeks'])
    assert X.run(gefs(WINTER, off=-32))['five']['rev'] > 60 > 20 > X.run(gefs(WINTER, off=25))['five']['rev']
    assert X.run(gefs(SUMMER))['five'] is None and X.run(gefs(date(2026, 3, 20)))['five'] is None


def test_out_of_season_winds_that_reverse_are_not_a_breakdown():
    for w in X.run(gefs(SUMMER))['weeks']:
        assert not w['season'] and w['usual'] is None
    a = X.run(gefs(AUTUMN))['weeks']
    assert [w['season'] for w in a] == [False, False, True, True, True]   # from the week whose middle is in November


def test_the_usual_chance_grows_through_the_winter():
    c = [X.usual(date(2025, 11, 15)), X.usual(date(2025, 12, 15)), X.usual(date(2026, 1, 15)), X.usual(date(2026, 3, 15))]
    assert c == sorted(c) and c[0] < 3 and 15 < c[3] < 40


def test_a_run_cut_short_gives_the_weeks_it_has():
    g = gefs(WINTER)
    g['members'] = [[x if i < 23 else None for i, x in enumerate(m)] for m in g['members']]
    assert [w['week'] for w in X.run(g)['weeks']] == [1, 2, 3]
    assert X.run({'run': g['run'], 'members': []}) is None and X.run(None) is None


def test_the_members_as_read_are_left_as_they_are():
    g = gefs(WINTER)
    before = copy.deepcopy(g)
    first = X.run(g)
    assert g == before and X.run(g) == first                              # and the same run is not corrected twice


def test_the_record_shown_is_the_tests():
    r = X.fit()['record']
    assert len(r['hit']) == len(r['base']) == 5 and r['hit'][0] > 90
    assert all(h > b for h, b in zip(r['hit'], r['base']))                # better than a guess in every week, or it must not be shown so
    assert r['starts'] > 300 and all(a <= n for a, n in r['seen']['weeks'])
    a, b = r['five']['high'], r['five']['low']                            # a chance of half or more came true far oftener than one under a tenth
    assert a[1] / a[0] > 0.5 and b[1] / b[0] < 0.15
    u = X.fit()['uk']
    assert u['after']['cold'] > u['usual']['cold'] > u['strong']['cold']
