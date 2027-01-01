"""The next 30 days and the month ahead (mdata/lr_month.py): python -m pytest tools/modeldata/tests/test_lr_month.py

26 Dec 2026, the user: "Make each Long Range forecast and model much much better", and the same evening "improve the outlooks
for the next month and 3 months ... improve how it sees the data, how much data it uses and what kind of data it uses". The
numbers fitted to past forecasts (lr_month.json, lr_ahead.json) are read as they are; the forecasts are made up here, so
nothing is asked of the internet.
"""
import base64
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

from mdata import lr_month as M, lr_season as S, lr_weeks as W            # noqa: E402

UK = (17, 43)                                                             # 52.5N 1.5W on the working grid
AT = (int(72 - 52), int(-2 + 25))                                         # 52N 2W on the page's grid
XMAS = date(2026, 12, 25)


def pressure(day, deep=1.0):
    """The season's average pressure map with its slopes made `deep` times what they are (an average map is a calm one: a
    day's own has about twice its wind)."""
    m = W.waves(W.phase(day), W.calibration('m')['normal'])
    return m.mean() + (m - m.mean()) * deep


def gefs(start, warm=0.0, wet=1.0, deep=1.0, days=35):
    """GEFS's fields for 35 days: an ordinary day of these years, `warm` degrees warmer and `wet` times wetter, with the
    model's own drift on top (what the engine must take out again)."""
    out = {v: W._blank(35) for v in W.VARS}
    fit = M.made_by()
    for w in range(5):
        ph = W.phase(start + timedelta(days=7 * w + 3))
        root = W.waves(ph, W.calibration('p')['normal']) * np.sqrt(wet) + W.waves(ph, fit['p']['weeks'][w]['gefs']['drift']['gefs'])
        for d in range(7 * w, 7 * w + 7):
            if d < days:
                day = start + timedelta(days=d)
                out['t'][d] = M.usual('t', day) + W.waves(ph, fit['t']['weeks'][w]['gefs']['drift']['gefs']) + warm
                out['p'][d] = np.maximum(root, 0) ** 2
                out['m'][d] = pressure(day, deep)
    return out


def grid(r, k='diff'):
    if k == 'diff':
        b, (lo, hi) = (r['pct'], r['pct_range']) if 'pct' in r else (r['anom'], r['anom_range'])
    else:
        b, lo, hi = r[k], 0, 100
    return M._dec(b, lo, hi)


def extended(start, warm=0.0, back=1):
    """ECMWF's charts of a run `back` days before `start`: the same departure from ECMWF's own normal everywhere."""
    run = start - timedelta(days=back)
    first = [m for m in M.lr_ext.mondays(run) if (m - start).days > 7]
    return {'run': run, 'first': first, 't': np.full((len(first),) + W.SHAPE, warm, np.float32)}


def seasonal(ym='202701', lo=30, hi=10, anom=-1.0):
    """The seasonal outlook as mdata.seasonal writes it, the same everywhere."""
    flat = lambda x, a, b: W.enc(np.full((len(M.LAT), len(M.LON)), float(x)), a, b)      # noqa: E731
    var = lambda v: {'var': v, 'method': 'calibrated', 'lo': flat(lo, 0, 100), 'hi': flat(hi, 0, 100), 'anom': flat(anom, -5, 5), 'anom_range': [-5, 5], 'skill_uk': 0.1}  # noqa: E731
    y, m = int(ym[:4]), int(ym[4:])
    three = [f'{y + (m - 1 + k) // 12}{(m - 1 + k) % 12 + 1:02d}' for k in range(3)]
    return {'updated': 'x', 'grid': {}, 'periods': [{'key': 'month', 'months': three[:1], 'vars': {v: var(v) for v in 'tpw'}},
                                                    {'key': 'season', 'months': three, 'vars': {v: var(v) for v in 'tpw'}}],
            'months': [{'key': q, 'months': [q], 'vars': {v: var(v) for v in 'tpw'}} for q in three]}


@pytest.fixture()
def kept(monkeypatch, tmp_path):
    """The runs lr_weeks has kept: {('gefs' or 'ecmwf', date): fields}, what was read besides, and ECMWF's charts."""
    monkeypatch.setattr(M, 'STORE', tmp_path / 'month')
    monkeypatch.setattr(M, 'DATA', tmp_path)
    state = {'runs': {}, 'asked': [], 'up': {}, 'ext': None}
    monkeypatch.setattr(M.lr_ext, 'newest', lambda *a, **k: state['ext'])
    monkeypatch.setattr(M, '_kept', lambda name, run: state['runs'].get((name, run.date()), {}))

    def read(run, a, b):
        state['asked'].append((run.date(), a, b))
        if run.date() not in state['up']:
            raise OSError('404')
        return state['up'][run.date()]
    monkeypatch.setattr(M, 'gefs_days', read)
    return state


def days_before(kept, start, warm=0.0, n=30, skip=0):
    """The first days of the `n` runs before `start` (after the `skip` newest): days like any other of these years, `warm` warmer."""
    for k in range(1 + skip, n + 1):
        d = start - timedelta(days=k)
        kept['runs'].setdefault(('gefs', d), gefs(d, warm=warm, days=1))


def week(run, late=None):
    iso = lambda d: f'{d:%Y-%m-%d}T00:00Z'                                # noqa: E731
    return {'run': iso(run), 'run_late': iso(late or run)}


# ── the fitted numbers ────────────────────────────────────────────────────────────────────────────────
def test_the_file_of_fitted_numbers_is_whole():
    c = M.cal()
    assert (W.HERE / 'lr_month.json').stat().st_size < 1e6
    g, G = c['record_grid'], c['groups']
    assert G[0][0] == -7 and G[-1][1] == 24 and all(a[1] + 1 == b[0] for a, b in zip(G, G[1:]))
    for v in M.VARS:
        x = c['vars'][v]
        assert (x['var'][0] > 0).all() and x['next30']['err'].shape == (1,) + W.SHAPE and (x['next30']['err'] > 0.1).all()
        assert len(x['month']['err_days']) == len(c['knots']) and x['month']['err_days'][0] < 0.8 < x['month']['err_days'][-1]
        assert len(base64.b64decode(x['next30']['gain'])) == g['nx'] * g['ny'] and len(x['month']['gain']) == len(x['month']['record']) == len(G)
        said, was = x['next30']['honest']                                  # of what was given 70 to 85%, how much came true
        assert 70 <= said < 85 and abs(said - was) <= 5
        r = x['next30']['record']
        assert r['n'] > 150 and all(r[a]['rpss'] > 0.05 and r[a]['out'] < r[a]['out_recent'] and 50 <= r[a]['guess'] <= r[a]['hit'] <= 100 for a in ('uk', 'eu'))
    old = c['vars']['t']['month']['against_old'][-1]                       # and the month is better than the outlook it replaced, on the same past forecasts
    assert old['uk'][1] > old['uk'][0] + 0.2 and old['eu'][1] > old['eu'][0] + 0.1


def test_the_file_of_how_the_days_are_made_is_whole():
    c = M.made_by()
    assert (W.HERE / 'lr_ahead.json').stat().st_size < 1e6
    for v in 'tp':
        assert len(c[v]['weeks']) == 5 and ['both' in w for w in c[v]['weeks']] == [True, True, False, False, False]
        for w in c[v]['weeks']:
            for fit in w.values():
                assert set(fit['drift']) == set(fit['slope']) and all(a.shape[1:] == W.SHAPE and np.isfinite(a).all() for k in ('drift', 'slope') for a in fit[k].values())
        believed = [w['gefs']['slope']['gefs'][0][UK] for w in c[v]['weeks']]  # less and less of GEFS's signal
        assert believed[0] > 0.7 and believed[0] > believed[2] > 0 and believed[4] < 0.5
    sea, ext = c['t']['sea'], c['t']['ext']
    assert len(sea['beta']) == 8 and all(b.shape == (3, 13, 27) for b in sea['beta']) and ext['slope'].shape == (4, 13, 27)
    assert len(ext['alike']) == len(ext['spread']) == 3 and all(0 < a < 0.95 for a in ext['alike']) and 9 < ext['back'] < 10


# ── what is usual ─────────────────────────────────────────────────────────────────────────────────────
def test_the_warming_is_the_seasons_and_runs_smoothly():
    """At the middle of a month it is what the three months use; between them it does not jump; off that map it is the old line."""
    box = np.isfinite(S.full(S.warmer('202701')))
    assert box[UK] and not box.all()
    a, b = M.warm(date(2027, 1, 16)), M.warm(date(2027, 2, 16))
    assert np.allclose(a[box], S.full(S.warmer('202701'))[box], atol=1e-4) and np.allclose(b[box], S.full(S.warmer('202702'))[box], atol=1e-4)
    d = [M.warm(date(2026, 12, 14) + timedelta(days=k))[UK] for k in range(60)]
    assert np.abs(np.diff(d)).max() < 0.05
    ph = W.phase(date(2027, 1, 16))
    assert np.allclose(a[~box], (W.waves(ph, W.calibration('t')['shift']) * (2027 + ph - 2006))[~box])
    assert M.warm(date(2027, 1, 16), 9.4)[UK] < a[UK]                      # ten years ago it had warmed less


def test_warm_seas_near_by_carry_into_the_weeks_ahead(kept):
    days_before(kept, XMAS, warm=1.0)
    sea, n = M.sea_says(XMAS)
    uk = sea[:, UK[0], UK[1]]
    assert n == 30 and kept['asked'] == [] and sea.shape == (8,) + W.SHAPE
    assert 0.3 < uk[0] < 0.9 and uk[0] > uk[3] > uk[7] > 0.1               # a mild month at sea: less each week, but not nothing
    far = (int(np.argmin(abs(W.RLAT - 52.5))), int(np.argmin(abs(W.RLON - 45))))
    assert abs(sea[0][far]) < 0.5 * uk[0]                                  # and little of it on the Volga
    g = gefs(XMAS)
    a, b = M.ahead('t', XMAS, g, g, sea=sea), M.ahead('t', XMAS, g, g)
    assert a[60][UK] == b[60][UK] and a[50][UK] - b[50][UK] == pytest.approx(uk[7], abs=1e-4)
    assert 0 < (a - b)[3][UK] < 0.5 * uk[0]                                # GEFS knows the first week itself
    assert (M.ahead('p', XMAS, g, g, sea=sea) == M.ahead('p', XMAS, g, g))[np.isfinite(g['p'])].all()


def test_too_few_days_say_nothing(kept):
    days_before(kept, XMAS, warm=1.0, n=19)
    assert M.sea_says(XMAS, read=False) == (None, 19) and kept['asked'] == []


def test_the_wind_of_a_pressure_map():
    """1 hPa in 100 km at 52.5N is about 7.2 m/s; twice the slope, twice the wind; and a flat map has none."""
    y, x = np.meshgrid(W.RLAT, W.RLON, indexing='ij')
    f = M.wind(1010 + (y - 52.5) * 111.195 / 100)
    assert abs(f[UK] - 100 / (1.2 * 2 * 7.292e-5 * np.sin(np.radians(52.5)) * 1e5)) < 0.05
    assert abs(M.wind(1010 + 2 * (y - 52.5) * 1.11195)[UK] - 2 * f[UK]) < 0.02 and M.wind(np.full(W.SHAPE, 1013.0)).max() == 0


# ── the days ──────────────────────────────────────────────────────────────────────────────────────────
def test_the_models_own_drift_is_not_news():
    """GEFS that differs from an ordinary day by its usual error says an ordinary day. For rain that is a little under the
    mean, which the wettest weeks pull up: the surer the forecast, the more so."""
    g = gefs(XMAS)
    e = {v: M.ahead(v, XMAS, g, g) for v in 'tp'}
    n = {v: np.stack([M.usual(v, XMAS + timedelta(days=d)) for d in range(len(e[v]))]) for v in 'tp'}
    assert len(e['t']) == 62 and len(e['p']) == 35 and np.abs(e['t'] - n['t']).max() < 0.02
    wet = W.waves(W.phase(XMAS), W.calibration('p')['normal']) > 0.8
    r = (e['p'] / n['p'])[:, wet]
    assert 0.5 < r.min() and r.max() < 1.1 and r[:7].mean() < r[14:].mean() < 1


def test_less_is_believed_the_further_ahead():
    g = gefs(XMAS, warm=4.0)
    e = M.ahead('t', XMAS, g, g)[:, UK[0], UK[1]] - np.array([M.usual('t', XMAS + timedelta(days=d))[UK] for d in range(62)])
    assert e[3] > 2.5 and e[3] > e[10] > e[17] and 0 < e[30] < 2 and np.abs(e[35:]).max() < 1e-4


def test_two_models_that_say_the_same_count_once():
    a, b = M.two_shares(0.6, 0.6, 0.0, 1.0)
    assert (a, b) == (0.6, 0.6)                                            # nothing in common: each keeps its own
    a, b = M.two_shares(0.6, 0.6, 0.9, 1.0)
    assert a == b == pytest.approx(0.6 / 1.9)                              # nearly the same model twice: half each
    a, b = M.two_shares(0.2, 0.6, 0.9, 1.0)
    assert a == 0 and b > 0.6                                              # never against a model


def test_ecmwfs_weeks_3_to_6_beside_gefs():
    """Charts that say 2 degrees above ECMWF's normal make every day from the 15th to the 46th of their run warmer, and none other;
    where GEFS has no field they stand alone."""
    g = gefs(XMAS)
    flat = extended(XMAS)
    warm = extended(XMAS, 2.0)
    a, b, plain = M.ahead('t', XMAS, g, g, ext=flat), M.ahead('t', XMAS, g, g, ext=warm), M.ahead('t', XMAS, g, g)
    d = (b - a)[:, UK[0], UK[1]]
    last = (warm['run'] + timedelta(days=45) - XMAS).days                  # the run's last day
    assert (a[:14] == plain[:14]).all() and (d[14:last + 1] > 0.4).all() and (d[14:last + 1] < 1.8).all() and (d[last + 1:] == 0).all() and last == 44
    # their normal is the last 20 years', which these years are warmer than: charts with nothing on them are a little cool
    assert -0.5 < (a - plain)[20:last, UK[0], UK[1]].mean() < 0
    alone = M.ahead('t', XMAS, g, {k: np.full_like(x, np.nan) for k, x in g.items()}, ext=warm)
    assert np.isfinite(alone).all() and (alone[14:35] - plain[14:35])[:, UK[0], UK[1]].min() > 0.4
    hole = {**warm, 't': warm['t'].copy()}
    hole['t'][1] = np.nan                                                  # a week whose chart could not be read: GEFS alone
    w = [(warm['first'][1] - XMAS).days + k for k in range(7)]
    assert (M.ahead('t', XMAS, g, g, ext=hole)[w] == plain[w]).all()
    r = M.ahead('p', XMAS, g, g, ext=warm)
    assert (r == M.ahead('p', XMAS, g, g))[np.isfinite(r)].all()


def test_the_days_after_the_last_whole_week_are_like_it():
    x = extended(date(2026, 12, 25), 1.0, back=0)                           # a Friday's run: its weeks begin on the 28th, the last on 1 February
    assert x['first'][-1] == date(2027, 2, 1)
    lead = lambda d: (M.ext_day(x, d) or (None, None))[1]                    # noqa: E731
    assert lead(date(2027, 1, 3)) is None and lead(date(2027, 2, 7)) == lead(date(2027, 2, 8)) == 38 and lead(date(2027, 2, 9)) is None
    y = {**x, 'first': x['first'][:1] + x['first'][2:], 't': x['t'][1:]}     # but not after a week that is missing
    assert M.ext_day(y, x['first'][1]) is None and M.ext_day(y, x['first'][2]) and M.ext_day(None, XMAS) is None


def test_later_weeks_come_from_the_run_before():
    """With yesterday's run for days 15 to 35 the same day is read a day further on, and the last day has no forecast."""
    near, far = gefs(XMAS, days=14), gefs(XMAS - timedelta(days=1), warm=2.0)
    e = M.ahead('t', XMAS, near, far, 1)
    assert np.isfinite(e[:34]).all() and np.isnan(e[34]).all() and np.isfinite(e[35:]).all()
    fit = M.made_by()['t']['weeks'][2]['gefs']
    d = XMAS + timedelta(days=14)
    want = M.usual('t', d) + W.waves(0, fit['slope']['gefs']) * (far['t'][15] - M.usual('t', d) - W.waves(W.phase(XMAS + timedelta(days=17)), fit['drift']['gefs']))
    assert np.abs(e[14] - want).max() < 1e-3


def test_where_ecmwfs_field_has_a_hole_gefs_stands_alone():
    g = gefs(XMAS, warm=3.0)
    e = {'t': g['t'][:14].copy(), 'm': g['m'][:14].copy(), 'p': np.stack([g['p'][0], g['p'][7]])}
    whole = {v: M.ahead(v, XMAS, g, g, 0, e) for v in M.VARS}
    alone = {v: M.ahead(v, XMAS, g, g) for v in M.VARS}
    for a in e.values():
        a[:, :4] = np.nan
    for v in M.VARS:
        x = M.ahead(v, XMAS, g, g, 0, e)
        n = 3 if v == 'w' else 4                                           # the wind needs the row beside it
        assert np.isfinite(x).all() and (x[:14, :n] == alone[v][:14, :n]).all() and np.allclose(x[:14, 6:], whole[v][:14, 6:]) and not (x[:7, 6:] == alone[v][:7, 6:]).all()
        assert (x[14:] == alone[v][14:]).all()


# ── the periods ───────────────────────────────────────────────────────────────────────────────────────
def test_the_same_sign_is_worth_more_once_the_month_has_begun():
    c = M.cal()['vars']['w']
    mid = date(2027, 1, 16)
    m = W.waves(W.phase(mid), c['mean'])
    got = [M.chances('w', m * 1.12, mid, lead) for lead in (-6, 0, 5, 20)]
    up = [g['up'][UK] for g in got]
    assert 0.95 > up[0] > up[1] > up[2] > up[3] > 0.6 and all(abs(g['diff'][UK] - 12) < 0.01 for g in got)
    flat = M.chances('w', m, mid, 20)
    assert abs(flat['lo'][UK] - flat['hi'][UK]) < 1e-6 and 0.15 < flat['lo'][UK] < 0.25 and flat['up'][UK] == 0.5


def test_what_the_page_gets(kept):
    late = XMAS - timedelta(days=1)
    kept['runs'] = {('gefs', XMAS): gefs(XMAS, warm=2.0, wet=1.5, deep=4, days=14), ('gefs', late): gefs(late, warm=2.0, wet=1.5, deep=4)}
    days_before(kept, XMAS)
    kept['ext'] = extended(XMAS, 2.0, back=0)
    s = seasonal()
    (M.DATA / 'seasonal.json').write_text(json.dumps(s))
    before = json.dumps(s)
    o = M.run(s, week(XMAS, late))
    assert json.dumps(s) == before and kept['asked'] == []                 # what came in is left as it was, and nothing was read
    assert o['next30']['from'] == '2026-12-25' and o['next30']['to'] == '2027-01-23'
    assert o['days']['month'] == {'ym': '202701', 'days': 31, 'lead': 7, 'gone': 0, 'near': 7, 'far': 21, 'beyond': 3, 'share': 0.0}
    assert o['days']['sea_days'] == 30 and o['days']['extended'] == {'run': '2026-12-25', 'to': '2027-02-07'}
    month = next(q for q in o['periods'] if q['key'] == 'month')
    for r in (o['next30'], month):
        assert set(r['vars']) == {'t', 'p', 'w'}
        for v, x in r['vars'].items():
            lo, hi, up, d = (grid(x, k)[AT] for k in ('lo', 'hi', 'up', 'diff'))
            assert x['made'] == 'days' and hi > lo and up > 50 and d > 0 and x['record']['uk']['rpss'] == x['skill_uk']
        assert 'anom' not in r['vars']['w']                                # its number is a share, not m/s: an older page must not draw it as that
    assert grid(o['next30']['vars']['t'])[AT] > grid(month['vars']['t'])[AT]  # a month a week off knows less
    assert {k: o['months'][0]['vars']['t'][k] for k in ('lo', 'hi', 'up')} == {k: month['vars']['t'][k] for k in ('lo', 'hi', 'up')}
    assert o['months'][1:] == s['months'][1:] and o['periods'][1] == s['periods'][1]
    d = o['daily']                                                          # the bars of the page: each day against its own normal
    bars = [np.frombuffer(base64.b64decode(b), np.uint8) for b in d['t']]
    assert d['from'] == '2026-12-25' and len(bars) >= 30 and {len(b) for b in bars} == {d['grid']['nx'] * d['grid']['ny']}
    here = [-12 + 24 * float(b.reshape(d['grid']['ny'], -1)[AT[0] // 2, AT[1] // 2]) / 250 for b in bars]
    assert np.mean(here[:30]) == pytest.approx(grid(o['next30']['vars']['t'])[AT], abs=0.35)
    assert np.mean(here[:5]) > np.mean(here[20:28]) > 0                    # less is believed the further ahead
    assert len(json.dumps(o)) < 3e5 and (M.STORE / 'day_20261225.npz').exists()


def test_without_the_charts_or_the_sea_the_month_is_still_made(kept, monkeypatch):
    """ECMWF's site away and a new server with no first days: GEFS and the usual are left, and the result says so."""
    kept['runs'] = {('gefs', XMAS): gefs(XMAS, warm=2.0)}

    def away(*a, **k):
        raise OSError('503')
    monkeypatch.setattr(M.lr_ext, 'newest', away)
    o = M.run(seasonal(), week(XMAS))
    assert o['days']['extended'] is None and o['days']['sea_days'] == 0 and set(o['next30']['vars']) == {'t', 'p', 'w'} and o['days']['month']['lead'] == 7
    assert len(kept['asked']) == 2                                         # it did try, and gave up after two days


def test_the_month_takes_the_run_that_the_weekly_maps_have(kept, monkeypatch):
    """The weekly maps ask ECMWF's site first, in the same job. What they say they got is what the month uses, from what is kept;
    where they got nothing the month has nothing either. Maps from before they said so: the month asks for itself."""
    asked = []
    kept['runs'] = {('gefs', XMAS): gefs(XMAS)}
    monkeypatch.setattr(M.lr_ext, 'newest', lambda start, ahead=14, ask=True: asked.append(ask) or extended(XMAS, 2.0))
    got = [M.run(seasonal(), {**week(XMAS), **e})['days']['extended'] for e in ({'extended': {'run': '2026-12-24', 'to': '2027-02-07'}}, {'extended': None}, {})]
    assert got == [{'run': '2026-12-24', 'to': '2027-02-07'}, None, {'run': '2026-12-24', 'to': '2027-02-07'}] and asked == [False, True]


def test_an_extended_range_with_a_whole_week_missing_is_not_used(monkeypatch):
    """Then every week that is said to have it does have it. 28 Dec is a Monday, so its weeks are the charts' own."""
    mon, x = date(2026, 12, 28), {}
    monkeypatch.setattr(M.lr_ext, 'newest', lambda *a: x['ext'])
    x['ext'] = extended(mon, 1.0)
    assert M.extended(mon) is x['ext'] and M.ext_span(x['ext']) == {'run': '2026-12-27', 'to': '2027-02-07'}
    x['ext'] = {**x['ext'], 't': x['ext']['t'].copy()}
    x['ext']['t'][1] = np.nan                                              # 18 to 24 January is the whole of the maps' week 4
    assert M.extended(mon) is None and M.extended(mon + timedelta(days=3)) is x['ext']      # three days on each week has some of it
    x['ext'] = None
    assert M.extended(mon) is None and M.ext_span(None) is None


def test_a_month_far_off_keeps_part_of_the_seasonal_models(kept):
    """20 Jan: February is 12 days away, so a third of the seasonal models' outlook stays in the rain, none in temperature and wind."""
    d = date(2027, 1, 20)
    kept['runs'] = {('gefs', d): gefs(d)}
    days_before(kept, d)
    s = seasonal('202702', lo=60, hi=5, anom=-2.0)
    (M.DATA / 'seasonal.json').write_text(json.dumps(s))
    with_, w = M.run(s, week(d)), None
    (M.DATA / 'seasonal.json').write_text(json.dumps(seasonal('202703')))  # another month's: not used
    w = M.run(s, week(d))
    a, b = (next(q for q in x['periods'] if q['key'] == 'month')['vars'] for x in (with_, w))
    assert with_['days']['month']['share'] == 0.33 and a['p']['share'] == 0.33
    for k, old in (('lo', 60), ('diff', -2.0)):
        assert abs(grid(a['p'], k)[AT] - (2 * grid(b['p'], k)[AT] + old) / 3) < (0.5 if k == 'lo' else 1.0)
    assert grid(a['p'], 'up')[AT] < grid(b['p'], 'up')[AT] and all(a[v] == b[v] and 'share' not in a[v] for v in 'tw')


def test_the_days_gone_are_as_they_were(kept):
    """5 Jan: four days of January are over. A day that was not kept is read; one that cannot be is left as usual."""
    d = date(2027, 1, 5)
    s = seasonal()
    kept['runs'] = {('gefs', d): gefs(d), **{('gefs', d - timedelta(days=k)): gefs(d - timedelta(days=k), warm=5.0, days=1) for k in (1, 2, 3)}}
    kept['up'] = {date(2027, 1, 1): gefs(date(2027, 1, 1), warm=5.0, days=1)}
    days_before(kept, d, skip=4)                                                 # December's days, which only the sea near by needs
    o = M.run(s, week(d))
    assert kept['asked'] == [(date(2027, 1, 1), 1, 1)] and o['days']['month']['gone'] == 4
    warm = next(q for q in o['periods'] if q['key'] == 'month')['vars']['t']
    kept['runs'].update({('gefs', d - timedelta(days=k)): gefs(d - timedelta(days=k), days=1) for k in (1, 2, 3)})
    for f in M.STORE.glob('*.npz'):
        f.unlink()
    kept['up'] = {}                                                        # and the 1st is nowhere now
    plain = next(q for q in M.run(s, week(d))['periods'] if q['key'] == 'month')['vars']['t']
    assert 0.45 < grid(warm)[AT] - grid(plain)[AT] < 0.8                   # 4 days of 31, 5 degrees warmer (less what the first day has always been out by)
    # with the first days of most of the month's start missing the month is left to the seasonal models
    kept['runs'] = {('gefs', d): gefs(d)}
    for f in M.STORE.glob('*.npz'):
        f.unlink()
    o = M.run(s, week(d))
    assert o['periods'] == s['periods'] and 'month' not in o['days'] and set(o['next30']['vars']) == {'t', 'p', 'w'}


def test_a_dry_season_gets_no_share_of_normal(kept):
    d = date(2027, 7, 1)
    kept['runs'] = {('gefs', d): gefs(d)}
    r = M.run(seasonal('202707'), week(d))['next30']['vars']['p']
    lon, lat = 35 + 25, 72 - 34                                            # 34N 35E: Lebanon's coast in July
    assert np.isnan(grid(r)[lat, lon]) and np.isnan(grid(r, 'hi')[lat, lon]) and np.isfinite(grid(r)[AT])


def test_a_run_that_is_not_all_there_leaves_what_was():
    s = seasonal()
    with pytest.raises(RuntimeError):
        M.run(s, week(date(2001, 1, 1)))


def test_the_last_good_one_stays_for_three_days():
    s, old = seasonal(), seasonal()
    old['days'] = {'run': '2026-12-25T00:00Z', 'month': {'ym': '202701'}}
    old['next30'] = {'key': 'next30', 'vars': {}}
    old['periods'][0]['vars']['t'] = {'made': 'days', 'lo': 'a'}
    old['months'][0]['vars']['t'] = {'made': 'days', 'lo': 'a'}
    now = datetime(2026, 12, 27, 6, tzinfo=timezone.utc)
    o = M.keep_last(s, old, now)
    assert o['next30'] is old['next30'] and o['periods'][0]['vars']['t']['lo'] == 'a' and o['months'][0]['vars']['t']['lo'] == 'a' and o['periods'][1] == s['periods'][1]
    assert M.keep_last(s, old, now + timedelta(days=3)) is s and M.keep_last(s, None, now) is s and M.keep_last(None, old, now) is None
    s2 = seasonal('202702')                                               # the page has moved on to February: only the next 30 days stay
    o = M.keep_last(s2, old, now)
    assert o['periods'] == s2['periods'] and o['next30'] is old['next30']
