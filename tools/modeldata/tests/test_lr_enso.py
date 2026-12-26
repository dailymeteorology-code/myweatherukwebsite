"""El Nino month by month (mdata/lr_enso.py): python -m pytest tools/modeldata/tests/test_lr_enso.py

26 Dec 2026, the user: "Make each Long Range forecast and model much much better." The fitted numbers (lr_enso.json) are read as
they are; the models and the weeks are made up here, so nothing is asked of the internet.
"""
import copy
import json
import os
import sys
import tempfile
from datetime import date, timedelta
from pathlib import Path

import pytest

os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp(prefix='mdata-test-'))
os.environ.pop('MDATA_GRID', None)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mdata import lr_drivers as D, lr_enso as E                           # noqa: E402

FIT = json.loads(E.FIT.read_text(encoding='utf-8'))
MONTHS = [f'{2026 + (11 + k) // 12}{(11 + k) % 12 + 1:02d}' for k in range(9)]            # December to August
FILE = """ Weekly SST data starts week centered on 2Sept1981

                Nino1+2      Nino3        Nino34        Nino4
 Week          SST SSTA     SST SSTA     SST SSTA     SST SSTA
 02SEP1981     20.6-0.1     24.8-0.1     26.5-0.2     28.3-0.3
 25NOV2026     28.1 6.1     29.9 4.8     30.1 3.4     30.1 1.5
 16DEC2026     28.8 6.0     30.1 4.9     30.2 3.6     29.9 1.4
"""


def test_the_weekly_file_is_read_by_its_day_and_the_right_column():
    assert E.weekly(FILE) == [(date(1981, 9, 2), -0.2), (date(2026, 11, 25), 3.4), (date(2026, 12, 16), 3.6)]
    assert E.weekly('<html>not the file</html>') == []


def run(mean, week, init='2026120800', months=MONTHS):
    return E.forecast(init, months, mean, week, FIT)


def test_models_that_start_too_cold_are_brought_to_the_newest_week():
    mean = [2.0, 1.9, 1.7, 1.4, 1.1, 0.8, 0.5, 0.2, 0.0]
    low, high = run(mean, (date(2026, 12, 16), 2.0)), run(mean, (date(2026, 12, 16), 2.8))
    assert [m['ym'] for m in low] == MONTHS[1:] and len(low) == 8
    lift = [h['v'] - l['v'] for h, l in zip(high, low)]
    assert lift[0] > 0.25 and all(a >= b - 0.02 for a, b in zip(lift, lift[1:])) and lift[-1] >= 0     # most at first, less and less further on


def test_strong_events_are_drawn_in_and_nothing_stays_nothing():
    f = run([2.5] * 9, (date(2026, 12, 16), 2.5))
    assert all(0 < m['v'] < 2.5 for m in f)
    z = run([0.0] * 9, (date(2026, 12, 16), 0.0))
    assert all(abs(m['v']) < 1e-9 and m['nino'] == m['nina'] for m in z)


def test_warm_and_cold_are_treated_alike():
    mean = [2.0, 1.9, 1.7, 1.4, 1.1, 0.8, 0.5, 0.2, 0.0]
    a, b = run(mean, (date(2026, 12, 16), 2.2)), run([-v for v in mean], (date(2026, 12, 16), -2.2))
    for x, y in zip(a, b):
        assert x['v'] == pytest.approx(-y['v'], abs=0.011) and x['nino'] == pytest.approx(y['nina'], abs=0.2) and x['strong'] == pytest.approx(y['strong'], abs=0.2)


def test_the_chances_and_the_spread():
    f = run([3.3, 3.3, 3.0, 2.4, 1.9, 1.6, 1.0, 0.4, 0.1], (date(2026, 12, 16), 3.6))
    assert all(0 <= m['nino'] + m['nina'] <= 100.1 for m in f) and f[0]['nino'] > 99 and f[0]['strong'] > 99
    assert f[-1]['sd'] > 2 * f[0]['sd'] and f[0]['sd'] > 0.1
    calm = run([0.1] * 9, (date(2026, 12, 16), 0.1))
    assert f[0]['sd'] > calm[0]['sd']                                     # outside anything it was fitted on it is less sure


def test_the_newest_weeks_age_moves_the_numbers_smoothly():
    mean, prev = [2.0, 1.9, 1.7, 1.4, 1.1, 0.8, 0.5, 0.2, 0.0], None
    for i in range(-10, 50, 2):
        v = run(mean, (date(2026, 12, 1) + timedelta(days=i), 2.6))[0]['v']
        assert prev is None or abs(v - prev) < 0.06
        prev = v


def test_a_month_that_is_over_is_not_forecast_and_the_one_in_progress_is_said_so_far():
    weeks = [(date(2026, 10, 7) + timedelta(days=7 * k), 3.0 + 0.05 * k) for k in range(11)]             # to 16 December
    e = {'init': '2026120800', 'months': MONTHS, 'mean': [3.3, 3.3, 3.0, 2.4, 1.9, 1.6, 1.0, 0.4, 0.1], 'observed': [['202611', 3.2]]}
    o = E.outlook(e, weeks)
    assert o['months'][0]['ym'] == '202701' and o['so_far'] == {'ym': '202612', 'v': 3.4, 'weeks': 3} and o['week'] == ['2026-12-16', 3.5]
    later = E.outlook(e, weeks + [(date(2027, 2, 3), 2.9)])
    assert later['months'][0]['ym'] == '202702' and later['so_far']['weeks'] == 1
    assert E.outlook(dict(e, observed=[['202612', 3.4]]), weeks)['so_far'] is None
    assert E.outlook(e, []) is None and E.outlook(dict(e, mean=[None] * 9), weeks) is None


def test_the_strongest_events_are_one_a_year_and_a_growing_one_is_not_counted_twice():
    w = [(date(2015, 11, 18), 3.0), (date(2015, 11, 25), 2.9), (date(2016, 6, 1), 0.1), (date(2026, 6, 24), 1.8), (date(2026, 12, 16), 3.6), (date(1988, 12, 7), -2.6), (date(2010, 11, 3), -1.7)]
    top = E.events(w, True)
    assert [(t['years'], t['v']) for t in top] == [('2026/27', 3.6), ('2015/16', 3.0)]
    assert [t['years'] for t in E.events(w, False)][:2] == ['1988/89', '2010/11']


def test_the_job_gives_the_page_its_forecast_and_keeps_the_last_one_when_noaa_is_silent(monkeypatch):
    old = {'init': '2026120800', 'models': [{'name': 'X', 'members': [[3.3] * 9], 'months': MONTHS}], 'months': MONTHS, 'mean': [3.3, 3.3, 3.0, 2.4, 1.9, 1.6, 1.0, 0.4, 0.1]}
    asked = []

    def get(url, *a, **k):
        asked.append(url)
        if url == E.WEEKLY and len(asked) < 3:
            return FILE.encode()
        if url == D.SSTOI:
            return b'YR MON\n2026 11 27.30 5.68 29.61 4.41 30.04 1.36 30.02 3.20\n'
        raise OSError('no answer')
    monkeypatch.setattr(D, '_get', get)
    first = D.enso('2026120800', copy.deepcopy(old))
    assert first['outlook']['week'] == ['2026-12-16', 3.6] and first['observed'] == [['202611', 3.2]]
    again = D.enso('2026120800', copy.deepcopy(first))
    assert again['outlook'] == first['outlook']
    del old['mean']
    assert D.enso('2026120800', copy.deepcopy(old))['outlook'] is None                  # nothing known at all: none, and no error
