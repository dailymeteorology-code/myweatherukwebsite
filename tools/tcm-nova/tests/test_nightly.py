"""The nightly calibration (nova/nightly/): what a night learns, when it may be used, and that what it tells is what it did."""
from __future__ import annotations

import json
import sys
import zlib
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from nova import nova3 as N3, store, weights as W                                          # noqa: E402
from nova.nightly import __main__ as night, days, force, learn, record, shares, tell       # noqa: E402

UTC = timezone.utc
SPEC = N3.shipped_spec()
FIRST = learn.vector(SPEC)
NAMES = force.names_of(SPEC)


@pytest.fixture(autouse=True)
def home(tmp_path, monkeypatch):
    for m in (days, store, shares):
        monkeypatch.setattr(m, 'DATA', tmp_path / 'data')
    monkeypatch.setattr(force, 'FILE', tmp_path / 'data' / 'nightly.json')
    monkeypatch.setattr(days, 'HOME', tmp_path / 'nightly')
    monkeypatch.setattr(days, 'ROWS', tmp_path / 'nightly' / 'rows')
    monkeypatch.setattr(record, 'NIGHTS', tmp_path / 'nightly' / 'nights')
    force._KEPT.clear()
    (tmp_path / 'data').mkdir()
    return tmp_path


def put(**n):
    force.FILE.write_text(json.dumps({'day': '2026-12-25', 'made': 'then', 'base': force.base_of(SPEC), **n}))
    force._KEPT.clear()


def as_dict(b):
    return {k: float(x) for k, x in zip(NAMES, b)}


# ── the numbers in force ─────────────────────────────────────────────────────

def test_the_autumns_table_belongs_to_the_shipped_equation():
    """New numbers for `main` in nova3_combine.json need fit3/autumn.py run again: the nights would hold the new ones by the old certainty."""
    a = learn.autumn(SPEC)
    H = np.array(a['H'])
    assert a['names'] == NAMES and H.shape == (14, 14) and np.allclose(H, H.T, rtol=1e-3, atol=1e-2) and np.linalg.eigvalsh((H + H.T) / 2).min() > 0


def test_without_numbers_the_shipped_ones_are_used():
    assert N3.combine_spec() == SPEC and force.shares() is None and force.note('europe') is None
    p = np.float32([[0, .2, .9]])
    assert (force.trim('hyper', p, 6) == p).all()


def test_the_learned_numbers_reach_the_runs():
    b = FIRST.copy()
    b[1] += .05
    put(uk=as_dict(b), shares={'1': {'ukv': {'n': 20, 'fss': .5}, 'gfs': {'n': 20, 'fss': .2}, 'ifs': {'n': 20, 'fss': .5}}})
    got = N3.combine_spec()
    assert got['main']['coef']['low'] == pytest.approx(SPEC['main']['coef']['low'] + .05) and got['main']['top'] == SPEC['main']['top'] and got['day'] == SPEC['day']
    three = ['ukv', 'gfs', 'ifs']
    w, _ = W.dynamic(12, three)
    even, _ = W.dynamic(12, three, skill={})
    assert w['gfs'] / w['ifs'] < even['gfs'] / even['ifs']


def test_numbers_of_another_equation_or_out_of_bounds_are_not_used():
    far = FIRST.copy()
    far[2] += 3
    good = {'level': .1, 'later': 0, 'sharp': 1, 'africa': 0, 'mediterranean': 0, 'north': 0}
    put(uk=as_dict(far), trim={'europe': {**good, 'level': 2}, 'hyper': good})
    assert N3.combine_spec() == SPEC and set(force.numbers()['trim']) == {'hyper'}
    put(base='another|equation|2027-01-01', uk=as_dict(FIRST + .01))
    assert N3.combine_spec() == SPEC
    force.FILE.write_text('half a fi')
    force._KEPT.clear()
    assert N3.combine_spec() == SPEC


def test_a_trim_can_be_taken_off_again_and_leaves_nothing_nothing():
    t = {'level': -.2, 'later': .1, 'sharp': 1.1, 'africa': .3, 'mediterranean': -.1, 'north': .2}
    p = np.float32([0, .001, .03, .4, .95])
    part = force.parts(np.float32([30, 40, 45.5, 55, 70]), np.float32([10, 15, -10, 5, 25]))
    q = force.trimmed('europe', p, t, 72, part)
    assert q[0] == 0 and np.allclose(force.untrimmed('europe', q, t, 72, part), p, atol=1e-4) and not np.allclose(q[1:], p[1:], rtol=.02)


def test_the_parts_of_europe_pass_into_one_another():
    P = force.europe_parts()
    assert (P >= 0).all() and P.sum(0).max() <= 1 + 1e-6
    assert max(np.abs(np.diff(P, axis=a)).max() for a in (1, 2)) < .07                      # from one 10 km square to the next: no line on the map
    at = lambda la, lo: force.parts(np.float32([la]), np.float32([lo]))[:, 0].round(2).tolist()      # noqa: E731
    assert at(32, 10) == [1, 0, 0] and at(41, 12) == [0, 1, 0] and at(60, 10) == [0, 0, 1] and at(50, 10) == [0, 0, 0] and at(45, -30) == [0, 0, 1]


# ── what a night learns ──────────────────────────────────────────────────────

def world(rng, shift=0.0, n=12000):
    """A day's rows from a world whose lightning follows the shipped equation, `shift` more or less."""
    low = np.exp(rng.normal(-3.4 + rng.normal(0, .8), 1.0, n)).clip(1e-6, .6).astype(np.float32)
    lead = rng.choice([6, 24, 48, 84], n).astype(np.float32)
    near = np.where(lead < 54, (rng.random(n) < .15) * rng.random(n) * .1, np.nan).astype(np.float32)
    r = {'low': low, 'v5': (low * 2).clip(0, .9), 'cape': rng.uniform(0, 300, n).astype(np.float16), 't500': rng.uniform(-40, -12, n).astype(np.float16),
         'near': near, 'wide': near / 2, 'lead': lead, 'hour': np.full(n, 0, np.int32)}
    X = learn.signals(r, SPEC)
    p = N3.expit(learn.settled(FIRST[0] + shift + X @ FIRST[1:], SPEC['main']['top']))
    return r, X, (rng.random(n) < p).astype(float), np.ones(n)


def test_the_terms_are_those_of_the_runs():
    r, X, *_ = world(np.random.default_rng(1), n=50)
    S = N3.signals(SPEC, lead_h=r['lead'][:1], low=N3.logit(r['low'][:1], 1e-6), v5=r['v5'][:1], cape=r['cape'][:1].astype(np.float32),
                   flash={20: r['near'][:1], 80: r['wide'][:1]} if np.isfinite(r['near'][0]) else None, t500=r['t500'][:1].astype(np.float32))
    assert N3.equation(S, SPEC['main'])[0] == pytest.approx(FIRST[0] + X[0] @ FIRST[1:], abs=1e-4)


def test_a_right_equation_is_left_alone_and_a_wrong_one_is_put_right():
    chance = tell.case_chances(SPEC)
    for shift, low, high in ((0, -.12, .12), (-1, -1, -.45)):
        rng = np.random.default_rng(5)
        D = [world(rng, shift)[1:] for _ in range(20)]
        b = learn.uk(D, list(range(20))[::-1], SPEC)
        moved = np.mean(N3.logit(chance(b)) - N3.logit(chance(FIRST)))
        assert low < moved < high, (shift, moved)


def test_a_day_has_one_say_however_many_maps_showed_it():
    rng = np.random.default_rng(2)
    a, b = world(rng, -1)[1:], world(rng, .5)[1:]
    ten = tuple(np.concatenate([x] * 10) for x in b)
    once, often = learn.uk([a, b], [1, 0], SPEC), learn.uk([a, ten], [1, 0], SPEC)
    assert np.allclose(once, often, atol=2e-3)
    chance = lambda b: tell.case_chances(SPEC)(b).mean()                                     # noqa: E731
    old = learn.uk([a, b], [400, 0], SPEC)                                                   # and an old one less than a new one
    few = learn.uk([(*a, .2), b], [1, 0], SPEC)                                              # as one that only few maps showed
    assert chance(old) > chance(once) and chance(few) > chance(once)


def test_a_trim_finds_a_part_of_the_map_that_is_told_too_much():
    rng, n, D = np.random.default_rng(3), 20000, []
    lat, lon = days.places('europe')
    from nova.europe import areas as AR
    on = np.flatnonzero(AR.reach(days.Grid.get(days.MAPS['europe'][0]))[::4, ::4])           # its corners are empty: no rows come from there
    for _ in range(30):
        r = {'cell': rng.choice(on, n), 'lead': rng.choice([12, 48, 84], n), 'p': rng.beta(.5, 6, n).astype(np.float32).clip(1e-4, .99)}
        south = force.parts(lat[r['cell']], lon[r['cell']])[0]
        D.append((learn.trim_terms('europe', r), (rng.random(n) < N3.expit(N3.logit(r['p']) - 1.0 * south)).astype(float), np.ones(n)))
    t = learn.as_trim('europe', learn.trim('europe', D, [0] * 30, 1000))
    told = {k: t['level'] + t.get(k, 0) for k in ('africa', 'mediterranean', 'north', 'elsewhere')}                            # what is asked for in each part
    assert -1.05 < told['africa'] < -.75 and max(abs(told['mediterranean']), abs(told['north'])) < .1 and abs(told['elsewhere']) < .25 and .93 < t['sharp'] < 1.07, told


def test_runs_and_rows_on_the_map_of_before_count_too(home):
    """Europe's map was made larger on 26 December 2026: what was kept until then lies elsewhere on its lattice now."""
    old, now = days.Grid.get('wide10km'), days.Grid.get('storm10km')
    lat, lon = days.places('europe')
    la, lo = (a[::4, ::4].astype(np.float32) for a in (old.lonlat[1], old.lonlat[0]))
    d = home / 'data' / 'europe' / 'europe-20261225T0300Z' / 'frames' / '180'
    d.mkdir(parents=True)
    (d / 'p_thunder.bin').write_bytes(zlib.compress((old.lonlat[1] / 100).astype(np.float16).tobytes(), 1))
    m = lambda g: {'grid': {'nx': g.nx, 'ny': g.ny, 'x0': g.x0}}                             # noqa: E731
    assert days.map_of('europe', m(old)) == old and days.map_of('europe', m(now)) == now and days.map_of('europe', m(days.Grid.get('eu10km'))) is None
    p = days.frame('europe', 'europe-20261225T0300Z', 180, 'p_thunder', old, 4)
    ok = np.isfinite(p)
    assert p.shape == lat.shape and ok.sum() == la.size and np.abs(p[ok] - lat[ok] / 100).max() < 1e-3
    days.ROWS.mkdir(parents=True, exist_ok=True)
    cells = np.array([0, 169, 170, la.size - 1, 12345])
    rows = {'o': np.ones(5, bool), 'cell': cells.astype(np.int32), 'lead': np.zeros(5, np.float32), 'hour': np.zeros(5, np.int32), 'p': np.full(5, .1, np.float32)}
    np.savez_compressed(days.ROWS / 'europe-2026-12-25.npz', **rows)                         # as it was kept
    r = days.load(days.ROWS / 'europe-2026-12-25.npz')
    assert np.allclose(lat[r['cell']], la.ravel()[cells], atol=1e-3) and np.allclose(lon[r['cell']], lo.ravel()[cells], atol=1e-3)
    f = days.keep('europe', '2026-12-26', rows)                                              # as it is kept now
    assert (days.load(f)['cell'] == cells).all() and 'map' not in days.load(f)


# ── whether it may be used ───────────────────────────────────────────────────

def past(n, first=.02, learned=.02, recent=.02):
    return [{'scores': {'uk': {'first': [first, 0], 'learned': [learned, 0], 'recent': [recent, 0], 'free': [learned, 0]}}} for _ in range(n)]


def test_the_first_numbers_come_back_when_the_learned_ones_do_worse():
    assert record.choose(past(4, learned=.03), 'uk', ['recent', 'free']) == 'learned'        # too few days to say
    assert record.choose(past(8, learned=.03), 'uk', ['recent', 'free']) == 'first'
    assert record.choose(past(8, learned=.0201), 'uk', ['recent', 'free']) == 'learned'      # hardly worse: no reason to change
    assert record.choose(past(44, recent=.018), 'uk', ['recent', 'free']) == 'learned'       # another way has to prove itself for 45 days
    assert record.choose(past(45, recent=.018), 'uk', ['recent', 'free']) == 'recent'
    assert record.better(past(10, learned=.018), 'uk', 'learned', 'first') == (pytest.approx(.1), 10)
    hyper = lambda n, x: [{'scores': {'hyper': {'first': [.02, 0], 'learned': [x, 0]}}}] * n       # noqa: E731
    assert record.choose(hyper(4, .015), 'hyper', []) == 'trial' and record.choose(hyper(9, .02), 'hyper', []) == 'trial'
    assert record.choose(hyper(5, .019), 'hyper', []) == 'learned'                            # better on five days: from now on in use


def test_no_chance_moves_by_more_than_a_tenth_in_a_night():
    new = FIRST.copy()
    new[0] += 1
    chances = tell.case_chances(SPEC)
    b, part = record.within_reach(FIRST, new, chances)
    assert 0 < part < .5 and np.max(np.abs(chances(b) / chances(FIRST) - 1)) == pytest.approx(.1, abs=.003)
    b, part = record.within_reach(FIRST, FIRST + .001, chances)
    assert part == 1


# ── what it tells ────────────────────────────────────────────────────────────

def test_the_lines_it_names_are_the_lines_of_the_file():
    a = {'day': '2026-12-24', 'uk': {'const': -4.1, 'low': .61, 'cape': .36}, 'trim': {}, 'shares': {'0': {'ukv': {'n': 1.0, 'fss': .5}}}}
    b = {'day': '2026-12-25', 'uk': {'const': -4.1, 'low': .62, 'cape': .37}, 'trim': {'hyper': {'level': .1, 'sharp': 1}}, 'shares': {'0': {'ukv': {'n': 1.9, 'fss': .5}}}}
    text = tell.text_of(b)
    got = tell.lines(tell.text_of(a), text)
    for x in got:
        assert x['is'] is None or text.splitlines()[x['line'] - 1].strip() == x['is']
    by = {x['key']: x for x in got}
    assert by['uk.low']['was'] == '"low": 0.61,' and by['uk.low']['is'] == '"low": 0.62,' and 'uk.const' not in by
    assert by['trim.hyper.level']['was'] is None and by['shares.0.ukv.n']['is'] == '"n": 1.9,' and 'shares.0.ukv.fss' not in by


def test_the_cases_are_the_weather_they_are_called():
    c = {x['id']: x['before'] for x in tell.cases(SPEC, FIRST, FIRST)}
    assert c['quiet'] < .05 < c['far'] < c['showers'] < c['summer'] < .9


def test_each_number_is_told_by_what_it_does_on_its_own():
    b = FIRST.copy()
    b[NAMES.index('low*cold')] += .1
    e = tell.effects(SPEC, FIRST, b)
    assert list(e) == ['low*cold'] and e['low*cold']['id'] == 'showers' and e['low*cold']['after'] > e['low*cold']['before'] == pytest.approx(.4482, abs=1e-3)


def test_a_trim_s_numbers_are_told_by_what_each_does_too():
    t = {**learn.trim_first('europe'), 'level': .06, 'africa': -.1, 'later': -.05}
    e = tell.trim_effects('europe', None, t)
    assert sorted(e) == ['africa', 'later', 'level'] and e['later']['lead'] == 72 and e['later']['after'] < .4 and e['level']['after'] > e['level']['before'] and e['africa']['part'] == 'africa' and e['africa']['after'] < .4
    assert tell.trim_effects('europe', t, t) == {} and tell.trim_effects('hyper', None, None) == {}


def test_a_models_standing_does_not_fall_for_a_dry_day_it_was_there_for():
    wet, dry = {'1': {'ukv': .5, 'gfs': .4}}, {'1': {'ukv': .06, 'gfs': .04, 'icon_d2': .07}}
    t = shares.table({'2026-12-20': wet, '2026-12-21': wet, '2026-12-22': dry}, date(2026, 12, 22))['1']
    assert t['icon_d2']['fss'] > t['ukv']['fss'] > t['gfs']['fss'] and t['icon_d2']['n'] == 1 and 2.8 < t['ukv']['n'] < 3
    late = shares.table({'2026-11-20': wet, '2026-12-22': dry}, date(2026, 12, 22))['1']
    assert late['ukv']['n'] == pytest.approx(1.48, abs=.01) and shares.table({'2026-12-25': wet}, date(2026, 12, 22)) == {}
    assert all('icon_d2' not in w for d in shares.seed().values() for w in d.values()) and len(shares.seed()) == 23


# ── a whole night ────────────────────────────────────────────────────────────

def run_of(home, init, leads, chance):
    g = days.Grid.get('gb2km')
    d = home / 'data' / 'main' / f'main-{init:%Y%m%dT%H%MZ}'
    yy, xx = np.mgrid[:g.ny, :g.nx]
    here = np.exp(-(((yy - 300) / 40) ** 2 + ((xx - 250) / 40) ** 2))
    maps = {'p_lowcape': .4 * here, 'p_thunder_uncal': .5 * here, 'mu_cape': 300 * here, 't500': np.full(g.shape, -30.0), 'ukv_flash_share': .05 * here, 'ukv_flash_wide': .03 * here, 'p_thunder': chance * here}
    frames = []
    for h in leads:
        f = d / 'frames' / str(h * 60)
        f.mkdir(parents=True)
        for k, a in maps.items():
            (f / f'{k}.bin').write_bytes(zlib.compress(a.astype(np.float16).tobytes(), 1))
        frames.append({'lead_min': h * 60, 'lead_h': h, 'valid': (init + timedelta(hours=h)).isoformat(), 'sources': ['ukv', 'gfs', 'ifs']})
    (d / 'manifest.json').write_text(json.dumps({'init_utc': init.isoformat(), 'engine_version': days.MAPS['main'][4], 'grid': {'nx': g.nx, 'ny': g.ny, 'x0': g.x0},
                                                 'frames': frames, 'sources': {'ukv': {}, 'gfs': {}, 'ifs': {}}}))


def test_two_nights(home, monkeypatch):
    """Two days with storms where they were forecast, all the way from the maps to the file every run asks for."""
    g = days.Grid.get('gb2km')
    lon, lat = g.lonlat
    d1, d2 = date(2026, 12, 24), date(2026, 12, 25)
    for d in (d1, d2):
        run_of(home, datetime(d.year, d.month, d.day, 3, tzinfo=UTC), (0, 3, 6, 9, 12), .6)
    hits = [(300 + 12 * i, 250 + 9 * j) for i in range(-2, 3) for j in range(-2, 3)]

    def recorded(day):
        t = datetime(day.year, day.month, day.day, 6, tzinfo=UTC).timestamp()
        s = np.array([[t + 3600 * h, lat[y, x], lon[y, x]] for h in range(0, 9) for y, x in hits])
        return {'uk': s, 'storm': s}, {int((t + 9 * 3600) // 3600)}                         # and at three in the afternoon the network was down
    monkeypatch.setattr(days, 'recorded', recorded)
    monkeypatch.setattr(shares, 'collect', lambda: None)
    monkeypatch.setattr(shares, 'marks', lambda day: ({'1': {'ukv': .5, 'gfs': .3, 'ifs': .4}}, 12))
    assert night.due(datetime(2026, 12, 26, 1, 0, tzinfo=UTC)) == [d1] and night.due(datetime(2026, 12, 26, 1, 35, tzinfo=UTC)) == [d1, d2]
    a = night.night(d1)
    assert a['lightning'] == {'uk': 225, 'europe': 225, 'hours_missing': 1}
    assert a['maps']['main']['maps'] == 4 and len(np.unique(days.load(days.kept('main')['2026-12-24'])['lead'])) == 3      # not the one while nothing was heard; from the one of the start nothing is learned
    m = a['maps']['main']
    assert m['struck'] > 0 and m['with_a_risk'] > .9 and m['all']['said'] > 0 and sum(s['n'] for s in m['steps']) == m['all']['n']
    assert a['maps']['europe'] == {**a['maps']['europe'], 'runs': 0, 'struck': 0} and a['trims']['europe']['after'] is None
    u = a['uk']
    assert u['use'] == 'learned' and u['before'] == u['first'] and u['after'] != u['first'] and a['scores']['uk']['first'] == a['scores']['uk']['in_force']
    n = json.loads((home / 'nightly' / 'numbers.json').read_text())
    assert n['uk'] == u['after'] and n['day'] == '2026-12-24'
    b = night.night(d2)
    assert b['uk']['before'] == u['after'] and b['uk']['days'] == 2 and b['record']['uk']['days'] == 2
    assert b['scores']['uk']['learned'] != b['scores']['uk']['first'] and night.due(datetime(2026, 12, 26, 3, 0, tzinfo=UTC)) == []
    changed = {x['key'] for x in b['lines']}
    assert {f'uk.{k}' for k in u['after'] if b['uk']['after'][k] != u['after'][k]} <= changed
    again = night.night(d1)                                                                  # made again it says the same, and the newer numbers stay in force
    assert again['uk']['after'] == u['after'] and json.loads((home / 'nightly' / 'numbers.json').read_text())['day'] == '2026-12-25'
    force.FILE.write_bytes((home / 'nightly' / 'numbers.json').read_bytes())                 # and a run that starts now goes by them
    force._KEPT.clear()
    assert N3.combine_spec()['main']['coef']['low'] == b['uk']['after']['low'] and force.note()['day'] == '2026-12-25'
