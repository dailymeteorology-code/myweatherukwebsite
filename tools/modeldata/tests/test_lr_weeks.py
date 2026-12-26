"""The five weeks ahead (mdata/lr_weeks.py): python -m pytest tools/modeldata/tests/test_lr_weeks.py

25 Dec 2026, the user: "Make each Long Range forecast and model much much better." The numbers fitted to past forecasts
(lr_weeks_<t|p|m|z>.json, lr_ahead.json) are read as they are; the forecasts are made up here, so nothing is asked of the
internet. Since 26 Dec 2026 the temperature is made of the month's own days (mdata/lr_month.py).
"""
import base64
import gzip
import http.server
import json
import os
import struct
import sys
import tempfile
import threading
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pytest

os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp(prefix='mdata-test-'))
os.environ.pop('MDATA_GRID', None)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mdata import lr_http as H, lr_month as M, lr_weeks as W              # noqa: E402

UK = (17, 43)                                                             # 52.5N 1.5W on the working grid
MON = date(2026, 12, 28)
XMAS = date(2026, 12, 25)
MAPS = ('p', 'm', 'z')                                                    # those that each week's own fit makes


def model(v, week, first, away):
    """A forecast that is `away` from normal once its own drift is taken out: what the engine must find again."""
    c = W.calibration(v)['weeks'][week - 1]
    out = {}
    for src in ('gefs', 'ecmwf'):
        f = c['both'] if 'both' in c else c['gefs']
        if src in f['drift']:
            a = W.normal(v, first) + W.waves(W.phase(first + timedelta(days=3)), f['drift'][src]) + away
            out[src] = np.maximum(a, 0) ** 2 if v == 'p' else a
    return out


def days_of(start, warm=0.0):
    """GEFS's 35 days of temperature: an ordinary day of these years, `warm` degrees warmer, with the model's own drift on top."""
    drift = [w['gefs']['drift']['gefs'] for w in M.made_by()['t']['weeks']]
    return np.stack([M.usual('t', start + timedelta(days=d)) + W.waves(W.phase(start + timedelta(days=d // 7 * 7 + 3)), drift[d // 7]) + warm
                     for d in range(35)]).astype(np.float32)


def extended(start, warm=0.0, back=1):
    """ECMWF's charts of a run `back` days before `start`: the same departure from ECMWF's own normal everywhere."""
    run = start - timedelta(days=back)
    first = [m for m in M.lr_ext.mondays(run) if (m - start).days > 7]
    return {'run': run, 'first': first, 't': np.full((len(first),) + W.SHAPE, warm, np.float32)}


def warmth(start, warm=0.0, ext=None):
    """The five weeks of temperature: [(difference from normal, spread)] when GEFS says `warm`."""
    g = {'t': days_of(start, warm)}
    d = M.ahead('t', start, g, g, ext=ext)
    return [W.warmth(w, start + timedelta(days=7 * w - 7), d[7 * w - 7:7 * w], extended=ext and w > 2)[:2] for w in range(1, 6)]


def page(b64, k):
    lo, hi = W.RANGES.get(k) or W.RANGES['c']
    q = np.frombuffer(base64.b64decode(b64), np.uint8).reshape(len(W.WLAT), len(W.WLON)).astype(float)
    return np.where(q == 255, np.nan, lo + q / 250 * (hi - lo))


# ── the fitted numbers ────────────────────────────────────────────────────────────────────────────────
@pytest.mark.parametrize('v', W.VARS)
def test_every_file_of_fitted_numbers_is_whole(v):
    c = W.calibration(v)
    assert (W.HERE / f'lr_weeks_{v}.json').stat().st_size < 1e6
    assert ('weeks' in c) == (v != 't')                                    # temperature's are the month's: one set of numbers for both
    weeks = M.made_by()['t']['weeks'] if v == 't' else c['weeks']
    assert len(weeks) == 5 and all('both' in w for w in weeks[:2]) and not any('both' in w for w in weeks[2:])
    g = c['record_grid']
    for name in ('gain', 'hit', 'base'):
        assert len(c['record'][name]) == 5
        assert all(len(base64.b64decode(x)) == g['nx'] * g['ny'] for x in c['record'][name])
    assert (c['var'][0] > 0).all()
    for w in weeks:
        for f in w.values():
            assert f['ratio'].shape == (1,) + W.SHAPE and 0.01 < f['ratio'].min() and f['ratio'].max() < 2.5      # its errors against the season's own ups and downs
            assert all((s >= 0).all() for s in f['slope'].values()) and sum(f['slope'].values()).max() < 1.31
    assert sum(c['tested']['starts'].values()) > 300                       # every week was tested on dozens of runs
    said, was = c['tested']['honest']                                      # of the weeks given 70 to 85%, how many came true
    assert 70 <= said < 85 and abs(said - was) <= 6
    assert v != 't' or 150 < c['tested']['extended'] < c['tested']['starts']['3']      # on how many ECMWF's extended range could be tried


def test_the_normals_are_the_uks():
    t = {m: W.normal('t', date(2026, m, 10))[UK] for m in (1, 4, 7, 10)}
    assert 3 < t[1] < 6 and 6 < t[4] < 10 and 15 < t[7] < 18.5 and 9 < t[10] < 13
    p = {m: 7 * W.normal('p', date(2026, m, 10))[UK] ** 2 for m in (1, 7)}  # a typical week in the Midlands, mm
    assert 8 < p[1] < 22 and 6 < p[7] < 18
    assert 1010 < W.normal('m', MON)[UK] < 1018 and 535 < W.normal('z', MON)[UK] < 552
    for v in 'tp':                                                         # the fifths lie on either side of the normal
        c, ph, n = W.calibration(v), W.phase(MON), W.normal(v, MON)
        lo, hi = W.waves(ph, c['q20']), W.waves(ph, c['q80'])
        if v == 'p':
            lo, hi = np.sqrt(np.maximum(lo, 0)), np.sqrt(np.maximum(hi, 0))
        assert (lo < n).mean() > 0.995 and (hi > n).mean() > 0.995


# ── what is made of a forecast ────────────────────────────────────────────────────────────────────────
@pytest.mark.parametrize('v', MAPS)
def test_the_models_own_drift_is_not_news(v):
    """A forecast that differs from normal by its usual error and by how far the climate has moved says: as usual."""
    ph = W.phase(MON + timedelta(days=3))
    moved = W.waves(ph, W.calibration(v)['shift']) * (2026 + ph - 2006)
    y, sd, _, used = W.expected(v, 1, MON, model(v, 1, MON, moved))
    ok = W.normal(v, MON) > 0.8 if v == 'p' else np.ones(W.SHAPE, bool)
    assert np.abs(y - moved)[ok].max() < 0.01 and used == ['gefs', 'ecmwf'] and (sd > 0).all()


def test_an_ordinary_week_of_these_years_is_what_a_forecast_of_nothing_new_gives():
    """GEFS with its usual error and an ordinary week: warmer than 1991-2020 by how much the climate has warmed, no more."""
    for w, (y, sd) in enumerate(warmth(XMAS)):
        want = np.mean([M.warm(XMAS + timedelta(days=7 * w + i)) for i in range(7)], 0)
        assert np.abs(y - want).max() < 0.02 and 0.3 < y[UK] < 1.5 and (sd > 0).all()


def test_less_is_believed_the_further_ahead():
    usual, warm = warmth(XMAS), warmth(XMAS, 4.0)
    got = [a[0][UK] - b[0][UK] for a, b in zip(warm, usual)]
    assert got[0] > 3 and got == sorted(got, reverse=True) and got[4] < 0.5 * 4 < got[1]
    sd = [s[UK] for _, s in warm]
    assert sd[0] < sd[1] < sd[2]
    got = [W.expected('m', w, MON, model('m', w, MON, 10.0))[0][UK] for w in range(1, 6)]
    assert got[0] > 9 and got[1] > got[2] > max(got[3:]) and got[4] < 5


def test_ecmwfs_extended_range_counts_beside_gefs():
    """Charts that say 3 degrees above ECMWF's normal make weeks 3 to 5 warmer, weeks 1 and 2 not; with GEFS they give more than
    GEFS alone would, and less than all of it."""
    flat, warm = warmth(XMAS, ext=extended(XMAS)), warmth(XMAS, ext=extended(XMAS, 3.0))
    d = [a[0][UK] - b[0][UK] for a, b in zip(warm, flat)]
    assert d[:2] == [0, 0] and all(0.5 < x < 3 for x in d[2:])
    both, gefs, usual = warmth(XMAS, 3.0, extended(XMAS, 3.0)), warmth(XMAS, 3.0), warmth(XMAS)
    assert all(b[0][UK] > g[0][UK] for b, g in zip(both[2:], gefs[2:])) and all(b[0][UK] - u[0][UK] < 3.2 for b, u in zip(both[2:], usual[2:]))
    assert all((b[1] == g[1]).all() for b, g in zip(both, gefs))           # the spread is GEFS's: on the runs that had both it was a hundredth less


def test_without_ecmwf_gefs_stands_on_its_own_numbers():
    x = model('m', 1, MON, 10.0)
    both, alone = W.expected('m', 1, MON, x), W.expected('m', 1, MON, {'gefs': x['gefs'], 'ecmwf': None})
    assert both[3] == ['gefs', 'ecmwf'] and alone[3] == ['gefs']
    assert alone[1][UK] > both[1][UK]                                      # and is less sure
    assert W.expected('m', 4, MON, {'gefs': x['gefs'], 'ecmwf': x['ecmwf']})[3] == ['gefs']


def test_where_ecmwfs_field_has_a_hole_gefs_stands_alone():
    x = model('m', 1, MON, 8.0)
    whole, alone = W.expected('m', 1, MON, x), W.expected('m', 1, MON, {'gefs': x['gefs'], 'ecmwf': None})
    x['ecmwf'] = x['ecmwf'].copy()
    x['ecmwf'][:5] = np.nan                                                # the corner beyond the site's frames
    y, sd, _, used = W.expected('m', 1, MON, x)
    assert np.isfinite(y).all() and used == ['gefs', 'ecmwf']
    assert (y[:5] == alone[0][:5]).all() and (sd[:5] == alone[1][:5]).all() and (y[5:] == whole[0][5:]).all()
    # temperature: the days are lr_month's, which does the same; the spread goes with them (Greenland's ice is too cold for the frames)
    d, e = days_of(XMAS)[:7], np.zeros(W.SHAPE, np.float32)
    e[:5] = np.nan
    alone, whole, hole = (W.warmth(1, XMAS, d, ecmwf=q) for q in (None, np.zeros(W.SHAPE), e))
    assert alone[3] == ['gefs'] and hole[3] == ['gefs', 'ecmwf'] and alone[1][UK] > whole[1][UK]
    assert (hole[1][:5] == alone[1][:5]).all() and (hole[1][5:] == whole[1][5:]).all()


def test_rain_never_says_two_things():
    """Wetter than normal, more than 100% of normal and a chance above 50% go together, everywhere."""
    rng = np.random.default_rng(3)
    x = {'p': {k: a * rng.uniform(0.2, 2.5, W.SHAPE) for k, a in model('p', 2, MON, 0.0).items()}}
    f, _ = W.week_maps(2, MON, x)
    ok = np.isfinite(f['p']) & (np.abs(f['p']) > 6) & (np.abs(f['p_up'] - 50) > 3)
    assert ok.mean() > 0.3 and ((f['p'] > 0) == (f['p_up'] > 50))[ok].mean() > 0.985
    assert np.isfinite(f['p_mm']).all() and f['p_mm'].min() >= 0
    lo, hi = f['p_lo'][np.isfinite(f['p'])], f['p_hi'][np.isfinite(f['p'])]
    assert (lo + hi <= 100.01).all()


def test_a_desert_gets_no_share_of_normal():
    f, _ = W.week_maps(1, date(2026, 7, 1), {'p': model('p', 1, date(2026, 7, 1), 0.0)})
    j, i = int(75 - 29), int(5 + 60)                                       # 29N 5E, the Sahara in July
    assert np.isnan(f['p'][j, i]) and np.isnan(f['p_hi'][j, i]) and f['p_mm'][j, i] < 5
    assert np.isfinite(f['p'][75 - 53, 60 - 2])


def test_an_average_forecast_far_ahead_gives_about_a_fifth_each_side():
    d = date(2006, 1, 9)                                                   # the middle of 1991-2020
    f, _ = W.week_maps(5, d, {'t': {'days': [W.waves(W.phase(d + timedelta(days=i)), W.calibration('t')['normal']) for i in range(7)]}})
    lo, hi = f['t_lo'][75 - 53, 58], f['t_hi'][75 - 53, 58]
    assert 10 < lo < 32 and 10 < hi < 32


# ── the days, and the runs they come from ─────────────────────────────────────────────────────────────
@pytest.fixture()
def runs(monkeypatch, tmp_path):
    """A stand-in for the archives: `up` holds the GEFS runs that are there, `ec` ECMWF's, `ext` its extended range, `sea` what
    the sea near by says and for how many days it is known; `asked` is what was read."""
    monkeypatch.setattr(W, 'CACHE', tmp_path / 'weeks')
    state = {'up': {}, 'ec': {}, 'ext': None, 'sea': (None, 0), 'asked': []}
    an = lambda v, day: np.maximum(W.normal(v, day), 0) ** 2 if v == 'p' else W.normal(v, day)      # noqa: E731  (an average day)

    def gefs(run, first, last, workers=12):
        state['asked'].append((run.day, first, last))
        out = {v: W._blank(35) for v in W.VARS}
        for d in range(first, last + 1):
            for v in W.VARS:
                out[v][d - 1] = an(v, (run + timedelta(days=d - 1)).date())
        return out
    monkeypatch.setattr(W, 'gefs_days', gefs)
    monkeypatch.setattr(W, '_there', lambda run, h: state['up'].get(run.day, 0) >= h)
    monkeypatch.setattr(W, 'ecmwf_days', lambda run, budget=22: state['ec'].get(run.day) or {v: W._blank(2 if v == 'p' else 14) for v in W.VARS})
    monkeypatch.setattr(W, '_kept', lambda name, run: state['ec'].get(run.day, {}))
    monkeypatch.setattr(M, 'sea_says', lambda start, read=True: state['sea'])
    monkeypatch.setattr(M.lr_ext, 'newest', lambda start, ahead=14, ask=True: state['ext'])
    state['full'] = {v: np.stack([an(v, MON)] * (2 if v == 'p' else 14)) for v in W.VARS}
    return state


def at(d, h):
    return datetime(2026, 12, d, h, 30, tzinfo=timezone.utc)


def test_weeks_1_and_2_are_todays_and_the_rest_waits_for_nobody(runs):
    runs['up'], runs['ec'] = {25: 384, 24: 840, 23: 840}, {25: runs['full'], 24: runs['full']}
    o = W.run(None, at(25, 15))
    assert o['run'] == '2026-12-25T00:00Z' and o['run_late'] == '2026-12-24T00:00Z' and o['ecmwf'] == ['m', 'p', 't', 'z']
    assert runs['asked'] == [(25, 1, 14), (24, 15, 35)]
    assert [w['from'][:10] for w in o['weeks']] == ['2026-12-25', '2027-01-01', '2027-01-08', '2027-01-15', '2027-01-22']
    assert o['used'][0]['t'] == ['gefs', 'ecmwf'] and o['used'][2]['t'] == ['gefs']
    # nothing new: what is shown stays, and nothing is read again
    n = len(runs['asked'])
    assert W.run(o, at(25, 21)) is o and len(runs['asked']) == n
    # the last days of today's run arrive at about 04 UTC tomorrow: weeks 3 to 5 are made again
    runs['up'][25] = 840
    assert W.run(o, at(26, 4))['run_late'] == '2026-12-25T00:00Z'


def test_the_morning_waits_for_ecmwf_but_not_all_day(runs):
    runs['up'], runs['ec'] = {25: 384, 24: 840, 23: 840}, {24: runs['full']}
    assert W.run(None, at(25, 7))['run'] == '2026-12-24T00:00Z'            # GEFS is up, ECMWF is not
    o = W.run(None, at(25, 15))                                            # by the afternoon it is not coming
    assert o['run'] == '2026-12-25T00:00Z' and o['ecmwf'] == [] and o['used'][0]['t'] == ['gefs']
    runs['ec'][25] = runs['full']                                          # and when it does come after all, the maps are made again
    assert W.run(o, at(25, 21))['ecmwf'] == ['m', 'p', 't', 'z']


def test_the_extended_range_makes_the_maps_again_when_it_comes(runs):
    """A run of ECMWF's extended range each evening, and the sea near by once its days are known: the maps are made again for
    either, and say what went into each week. Without them GEFS stands alone, and the maps say that."""
    runs['up'], runs['ec'] = {26: 840}, {26: runs['full']}
    day = date(2026, 12, 26)
    a = W.run(None, at(26, 15))
    assert a['extended'] is None and a['sea_days'] == 0 and [u['t'] for u in a['used']] == [['gefs', 'ecmwf']] * 2 + [['gefs']] * 3
    runs['ext'] = extended(day, 3.0)
    b = W.run(a, at(26, 21))
    assert b is not a and b['extended'] == {'run': '2026-12-25', 'to': '2027-02-07'}
    assert [u['t'] for u in b['used']] == [['gefs', 'ecmwf']] * 2 + [['gefs', 'extended']] * 3 and all(u['p'] == u['m'] == u['z'] for u in b['used'])
    assert all('extended' not in u[v] for u in b['used'] for v in MAPS)
    same = lambda i, k: a['weeks'][i][k] == b['weeks'][i][k]                 # noqa: E731
    assert same(0, 't') and same(1, 't') and not any(same(i, 't') for i in (2, 3, 4)) and all(same(i, k) for i in range(5) for k in ('p', 'm', 'z', 'p_hi'))
    assert W.run(json.loads(json.dumps(b)), at(26, 23))['weeks'] == b['weeks'] and W.run(b, at(26, 23)) is b     # nothing new since
    runs['ext'] = extended(day, 3.0, back=0)
    c = W.run(b, at(27, 1))
    assert c is not b and c['extended']['run'] == '2026-12-26'
    runs['sea'] = (np.ones((8,) + W.SHAPE), 30)
    d = W.run(c, at(27, 2))
    assert d['sea_days'] == 30 and page(d['weeks'][4]['t'], 't')[23, 58] > page(c['weeks'][4]['t'], 't')[23, 58] + 0.1
    runs['ext'] = None                                                     # their charts are drawn another way from now on
    e = W.run(d, at(27, 3))
    assert e['extended'] is None and e['used'][2]['t'] == ['gefs']
    assert W.run({k: x for k, x in e.items() if k != 'extended'}, at(27, 4)) is not e     # and maps from before 26 Dec 2026 are made again


def test_the_weeks_and_the_month_are_made_of_the_same_days(runs):
    runs['up'], runs['ec'], runs['ext'] = {25: 384, 24: 840}, {25: runs['full']}, extended(XMAS, 2.0)
    runs['sea'] = (np.ones((8,) + W.SHAPE) * np.linspace(1, 0.2, 8)[:, None, None], 30)
    o = W.run(None, at(25, 15))
    near, far = (W.gefs_days(datetime(2026, 12, d, tzinfo=timezone.utc), *k) for d, k in ((25, (1, 14)), (24, (15, 35))))
    days = M.ahead('t', XMAS, near, far, 1, runs['full'], runs['sea'][0], runs['ext'])
    for w in range(5):
        want = W.to_page(days[7 * w:7 * w + 7].mean(0) - W.normal('t', XMAS + timedelta(days=7 * w)))
        assert np.abs(page(o['weeks'][w]['t'], 't') - want).max() < 0.04   # a step of the page's numbers is 0.064


def test_a_day_that_gefs_lacks_does_not_shift_the_week():
    """In April the last day of a week is a degree milder than its first: the week is judged by the days that are there."""
    d = date(2026, 4, 6)
    x = days_of(d)[:7]
    whole = W.warmth(1, d, x)[0]
    x[6] = np.nan
    assert np.abs(W.warmth(1, d, x)[0] - whole).max() < 0.15


def test_with_no_run_at_all_the_old_maps_stay(runs):
    old = {'run': 'x'}
    assert W.run(old, at(25, 12)) is old


def test_what_the_page_gets_can_be_drawn(runs):
    runs['up'], runs['ec'] = {25: 840}, {25: runs['full']}
    o = W.run(None, at(26, 5))
    assert len(json.dumps(o)) < 1.3e6 and o['fit']
    for w in o['weeks']:
        for k in ('t', 't_up', 't_lo', 't_hi', 'p', 'p_mm', 'p_up', 'p_lo', 'p_hi', 'm', 'm_abs', 'm_up', 'z', 'z_abs', 'z_up'):
            assert k in w and np.isfinite(page(w[k], k)).any(), k
        assert np.abs(page(w['t'], 't')).max() < 5 and 940 < np.nanmin(page(w['m_abs'], 'm_abs')) and np.nanmax(page(w['z_abs'], 'z_abs')) < 600
    assert set(o['record']['tested']) == set(W.VARS)


# ── ECMWF's days, from frames that come and go ────────────────────────────────────────────────────────
def test_ecmwfs_days_add_up_from_one_call_to_the_next(monkeypatch, tmp_path):
    monkeypatch.setattr(W, 'CACHE', tmp_path / 'weeks')
    there, asked = {('t2', 12), ('t2', 24), ('mslp', 24)}, []

    def frame(p):
        if (p.parent.name, int(p.stem)) not in there:
            raise FileNotFoundError(p)
        return np.full(W.SHAPE, float(p.stem), np.float32)

    def opened(run, v, h):
        asked.append((v, h))
        return None if up['rain'] is False and v == 'p' else np.full(W.SHAPE, h * 1.0, np.float32)
    up = {'rain': False}
    monkeypatch.setattr(W, '_frame', frame)
    monkeypatch.setattr(W, '_open', opened)
    r = datetime(2026, 12, 25, tzinfo=timezone.utc)
    a = W.ecmwf_days(r)
    assert a['t'][0, 0, 0] == 18 and np.isnan(a['t'][1:]).all() and a['m'][0, 0, 0] == 24
    assert asked == [('p', 336)]                                           # the run is not complete yet: nothing else is asked for
    assert W.ecmwf_weeks(r) == {}
    there.clear()                                                          # the server clears its frames; the next one comes
    there.add(('mslp', 48))
    up['rain'] = True
    asked.clear()
    b = W.ecmwf_days(r, budget=4)
    assert b['t'][0, 0, 0] == 18 and b['m'][0, 0, 0] == 24                  # kept from the first call
    assert np.allclose(b['p'][:, 0, 0], (168 / 7, 168 / 7))
    assert [x for x in asked if x[0] != 'p'] == [('t', 36), ('t', 48), ('t', 60), ('t', 72)]   # the budget
    for _ in range(12):
        W.ecmwf_days(r)
    full = W.ecmwf_weeks(r)
    assert sorted(full) == ['m', 'p', 't', 'z'] and full['z'][0][0, 0] == np.mean([24 * d for d in range(1, 8)])
    asked.clear()
    W.ecmwf_days(r)
    assert asked == []


def _write_frame(path, a, lo, hi):
    """members [n, y, x] in the form the site keeps its ensembles in (mdata/ens.py)"""
    head = json.dumps({'members': len(a), 'ny': a.shape[1], 'nx': a.shape[2], 'k': 3, 'lo': lo, 'hi': hi}).encode()
    b = np.where(np.isfinite(a), np.clip(np.round((a - lo) / (hi - lo) * 254), 0, 254), 255).astype(np.uint8)
    path.write_bytes(gzip.compress(struct.pack('<I', len(head)) + head + b.tobytes(), 1))


def test_the_sites_own_frames_on_the_working_grid(tmp_path):
    g = W.GRIDS['eu']
    ny, nx = -(-g['ny'] // 3), -(-g['nx'] // 3)
    a = np.full((4, ny, nx), 8.0, np.float32) + np.arange(4)[:, None, None]
    _write_frame(tmp_path / '24.bin', a, -35, 45)
    f = W._frame(tmp_path / '24.bin')
    assert W._have(f) and np.nanmax(np.abs(f - 9.5)) < 0.2                 # the members' mean, nearly everywhere on the grid
    assert np.isfinite(f[UK])
    a[:2, : ny // 2] = -50.0                                               # colder than the frames can say: they would give -35
    _write_frame(tmp_path / '48.bin', a, -35, 45)
    f = W._frame(tmp_path / '48.bin')
    assert np.isnan(f[2, 10]) and abs(f[-10, 40] - 9.5) < 0.2


# ── reading ───────────────────────────────────────────────────────────────────────────────────────────
class _Web(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    calls, opened = [], 0

    def setup(self):
        _Web.opened += 1
        super().setup()

    def do_GET(self):                                                      # noqa: N802
        self.calls.append((self.path, self.headers.get('Range')))
        n = sum(p == self.path for p, _ in self.calls)
        code, body = (404, b'no') if self.path == '/none' else (503, b'busy') if self.path == '/busy' and n < 3 else (206, bytes(range(256)))
        if self.headers.get('Range') and code == 206:
            a, b = self.headers['Range'][6:].split('-')
            body = body[int(a):int(b) + 1 if b else None]
        self.send_response(code)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


@pytest.fixture()
def web(monkeypatch):
    s = http.server.ThreadingHTTPServer(('127.0.0.1', 0), _Web)
    s.daemon_threads = True
    threading.Thread(target=s.serve_forever, daemon=True).start()
    monkeypatch.setattr(H.time, 'sleep', lambda s: None)
    _Web.calls, _Web.opened = [], 0
    yield f'http://127.0.0.1:{s.server_port}'
    s.shutdown()


def test_one_connection_serves_many_reads(web):
    assert [H.get(f'{web}/a', (k, k + 3)) for k in range(6)] == [bytes(range(k, k + 4)) for k in range(6)]
    assert H.get(f'{web}/a', (250, None)) == bytes(range(250, 256)) and _Web.opened == 1


def test_not_there_is_said_at_once_and_busy_is_asked_again(web):
    with pytest.raises(H.Missing):
        H.get(f'{web}/none')
    assert len(_Web.calls) == 1
    assert H.get(f'{web}/busy') == bytes(range(256)) and len(_Web.calls) == 4
