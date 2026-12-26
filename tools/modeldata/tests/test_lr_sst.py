"""The seas month by month (mdata/lr_sst.py): python -m pytest tools/modeldata/tests/test_lr_sst.py

26 Dec 2026, the user: "Make each Long Range forecast and model much much better." The fitted numbers (lr_sst.json) and the normal are
read as they are; the days and the models are made up here, so nothing is asked of the internet.
"""
import base64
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

from mdata import lr_drivers as D, lr_sst as S                            # noqa: E402

LAT, LON, INIT, LAST = D.SLAT, D.SLON, '2026120800', date(2026, 12, 25)
SEA = np.isfinite(D._sst_normal(LAST))
MONTHS = [f'{2026 + (11 + k) // 12}{(11 + k) % 12 + 1:02d}' for k in range(7)]             # December to June
TODAY = date(2026, 12, 26)


def flat(v):
    return np.where(SEA, float(v), np.nan)


def days(v=0.8, back=60, last=LAST):
    """`back` days up to `last`, all with the same difference from normal, or what `v` says of the day."""
    return {d: flat(v(d) if callable(v) else v) for k in range(back) for d in [last - timedelta(days=k)]}


def models(v=0.5):
    return {m: np.full(SEA.shape, float(v)) for m in MONTHS}


def look(tmp_path, dd=None, mm=None, today=TODAY, init=INIT):
    return S.outlook(init, days() if dd is None else dd, models() if mm is None else mm, D._sst_normal, LAT, LON, today, tmp_path / 'sst_seas.json')


def grid(b, lo, hi):
    q = np.frombuffer(base64.b64decode(b), np.uint8).reshape(SEA.shape).astype(float)
    return np.where(q == 255, np.nan, lo + q / 250 * (hi - lo))


def cell(a, lat, lon):
    return float(a[int(np.argmin(np.abs(LAT - lat))), int(np.argmin(np.abs(LON - lon)))])


# ── the fit's own file ──────────────────────────────────────────────────
def test_the_fit_is_whole_and_sensible():
    F = S.fit()
    ab, sd, L, later = S._coarse('ab'), S._coarse('sd'), S._coarse('level'), np.array(F['later'])
    assert ab.shape[:3] == (len(F['days']), 2, 6) and sd.shape[:2] == (12, 6) and L.shape == (12,) + SEA.shape
    assert -0.25 < ab.min() and ab.max() < 1.1 and 0.02 < sd[:, :, 2:12, 6:].min() and sd.max() < 2.6 and np.abs(L).max() < 3.7
    uk = S.weight([49, -11, 61, 3], LAT, LON, SEA)
    a, b = ([S._mean(np.where(SEA, S._fine(ab[0, c, k], *SEA.shape), np.nan), uk) for k in range(6)] for c in (0, 1))
    assert a[0] > a[1] > a[2] > 0 and a[0] > 0.25 and all(0.1 < x < 0.8 for x in b)        # the newest week counts most for the first month
    late = [S._mean(np.where(SEA, S._fine(ab[4, 0, k], *SEA.shape), np.nan), uk) for k in range(6)]
    assert late[0] > a[0] and later[4, 0] < 1 < later[:, 0].max() + 0.2                    # and more, the closer that month is
    assert [s['id'] for s in F['seas']] == ['uk', 'north', 'channel', 'celtic', 'west', 'norw', 'biscay', 'atl', 'med']
    for s in F['seas']:
        assert np.array(s['sd']).shape == np.array(s['hit']).shape == np.array(s['base']).shape == (12, 6)
        assert 0.05 < np.min(s['sd']) and np.max(s['sd']) < 1.5 and 40 <= np.min(s['hit']) and np.max(s['hit']) <= 100
        assert len([v for v in s['months']['v'] if v is not None]) > 500 and len(s['weeks']) > 55
    R = F['record']
    assert R['starts'] > 170 and len(R['miss']) == len(R['miss_models']) == 6 and all(m <= n for m, n in zip(R['miss'], R['miss_models'])) and R['miss'][0] < 0.9 * R['miss_models'][0]
    assert R['miss'] == sorted(R['miss'])                                                   # further off the further ahead


# ── the forecast ────────────────────────────────────────────────────────
def test_what_the_page_gets(tmp_path):
    o = look(tmp_path)
    obs, fc = ([f for f in o['frames'] if f['kind'] == k] for k in ('obs', 'fcst'))
    assert len(obs) == 8 and [f['month'] for f in fc] == MONTHS[1:]
    assert obs[-1]['from'] == '2026-12-19' and obs[-1]['to'] == '2026-12-25' and obs[0]['to'] == '2026-11-06'
    assert abs(cell(grid(obs[-1]['a'], *o['range']), 53, 3) - 0.8) < 0.03
    n = cell(D._sst_normal(date(2026, 12, 22)), 53, 3)
    assert abs(cell(grid(obs[-1]['b'], *o['abs']), 53, 3) - (n + 0.8)) < 0.1                 # the water's own temperature: normal and difference
    assert np.isnan(cell(grid(fc[0]['a'], *o['range']), 52, -1)) and 0.1 < cell(grid(fc[0]['sd'], *o['spread']), 55, -30) < 2
    for s in o['seas']:
        assert [m['ym'] for m in s['months']] == MONTHS[1:] and s['year'][-1][0] == '2026-12-22' and abs(s['year'][-1][1] - 0.8) < 0.01
        assert s['normal'][-1][0] >= '2027-06-20' and s['normal'][0][0] == s['year'][0][0]
        assert all(m['sd'] > 0.05 and 0 <= m['hit'] <= 100 for m in s['months'])
    json.dumps(o)                                                                           # (nothing in it that JSON does not know)


def test_the_newest_week_counts_and_less_the_further_ahead(tmp_path):
    cold, warm = (look(tmp_path / str(v), days(v)) for v in (0.0, 1.0))
    lift = [b['v'] - a['v'] for a, b in zip(cold['seas'][0]['months'], warm['seas'][0]['months'])]
    assert 0.25 < lift[0] < 1 and all(x >= y - 0.02 for x, y in zip(lift, lift[1:])) and lift[-1] >= 0


def test_the_models_count_too_and_a_fault_in_them_does_not(tmp_path):
    a, b = (look(tmp_path / str(v), mm=models(v)) for v in (0.0, 1.0))
    lift = [y['v'] - x['v'] for x, y in zip(a['seas'][0]['months'], b['seas'][0]['months'])]
    assert all(0.1 < x < 0.9 for x in lift)
    bad = models(0.0)
    for m in bad:
        bad[m][:, 40:44] = 188.0                                                            # an old file's value for "none"
    c = look(tmp_path / 'c', mm=bad)
    assert all(abs(x['v'] - y['v']) < 0.02 for x, y in zip(a['seas'][0]['months'], c['seas'][0]['months']))


def test_a_coast_takes_the_models_open_sea_not_their_land():
    m = np.where(SEA, 0.5, 3.0)                                                             # land 2.5 degrees "warmer" than the sea
    edge = SEA & ~np.all([np.roll(np.roll(SEA, j, 0), i, 1) for j in (-1, 0, 1) for i in (-1, 0, 1)], 0)
    m[edge] = 2.0
    got = S.open_sea(m, SEA)
    assert abs(cell(got, 53, 3) - 0.5) < 1e-6 and abs(cell(got, 50, -5) - 0.5) < 1e-6        # the southern North Sea, off Cornwall
    assert np.isfinite(got[SEA]).all()


def test_a_month_under_way_is_not_forecast(tmp_path):
    o = look(tmp_path, days(last=date(2027, 1, 3)), today=date(2027, 1, 4))
    assert [f['month'] for f in o['frames'] if f['kind'] == 'fcst'] == MONTHS[2:]
    assert look(tmp_path, today=date(2027, 7, 1)) is None                                   # nothing ahead any more


def test_nothing_to_go_by_gives_nothing(tmp_path):
    assert look(tmp_path, {}) is None and look(tmp_path, mm={}) is None


# ── a sea's year and its rank ───────────────────────────────────────────
def test_the_weeks_that_have_gone_are_kept(tmp_path):
    first = look(tmp_path, days(0.8))
    later = look(tmp_path, days(1.4, last=LAST + timedelta(days=45)), today=TODAY + timedelta(days=45))
    y = {d: v for d, v, _ in later['seas'][0]['year']}
    seen = [d for d, v in y.items() if '2026-11-10' < d < '2026-12-10']
    assert len(seen) >= 5 and all(abs(y[d] - 0.8) < 0.01 for d in seen)                       # measured in the first run, no longer among the days
    assert abs(y[max(y)] - 1.4) < 0.01 and min(y) >= '2026-01-30'
    ds = [date.fromisoformat(d) for d in sorted(y)]
    assert all(4 <= (b - a).days <= 12 for a, b in zip(ds, ds[1:]) if a > date(2026, 11, 5))   # one a week, none twice
    assert first['seas'][0]['year'][0][0] < '2026-01-10'                                    # and the year before the first run comes with the fit


def test_a_broken_file_of_kept_weeks_is_made_again(tmp_path):
    (tmp_path / 'sst_seas.json').write_text('{"uk": {"weeks"')
    assert look(tmp_path)['seas'][0]['year']
    json.loads((tmp_path / 'sst_seas.json').read_text())


def months(vs, first='199001'):
    return {'from': first, 'v': vs}


def test_rank_names_only_the_first_three():
    v = [0.0] * 12 * 36
    novembers = range(10, len(v), 12)
    for n, i in enumerate(novembers):
        v[i] = n / 100                                                                       # each November warmer than the one before
    base = months(v)                                                                         # to December 2025
    assert S.rank(base, {'202611': 0.60}) == {'ym': '202611', 'place': 1, 'warm': True, 'since': 1990}
    assert S.rank(base, {'202611': 0.335})['place'] == 3 and S.rank(base, {'202611': 0.325}) is None
    assert S.rank(base, {'202611': -0.1}) == {'ym': '202611', 'place': 1, 'warm': False, 'since': 1990}
    assert S.rank(months(v[:120]), {'200011': 1.0}) is None                                    # ten years are no record


def test_a_whole_month_joins_the_record_and_a_part_does_not(tmp_path):
    F = S.fit()
    nov = days(lambda d: 9.0 if d.month == 12 else 0.1)                                       # a December that is not over yet
    o = look(tmp_path, nov)
    kept = json.loads((tmp_path / 'sst_seas.json').read_text())
    assert not [ym for ym in kept['uk']['months'] if ym >= '202612']
    d = days(9.0, last=date(2026, 12, 31))
    r = look(tmp_path, d, today=date(2027, 1, 1))['seas'][0]['rank']
    assert r == {'ym': '202612', 'place': 1, 'warm': True, 'since': 1982}
    assert o['seas'][0]['rank'] is None or o['seas'][0]['rank']['ym'] == F['last']


@pytest.mark.parametrize('box,at', [([49, -11, 61, 3], True), ([51, -2, 61, 8], False)])
def test_a_seas_mean_is_of_its_own_boxes(box, at):
    w = S.weight(box, LAT, LON, SEA)
    a = np.where(LON[None] < -2.5, 1.0, 0.0) * np.where(SEA, 1, np.nan)
    m = S._mean(a, w)
    assert (0.5 < m < 1) if at else m == 0
    assert S._mean(np.full(SEA.shape, np.nan), w) is None
