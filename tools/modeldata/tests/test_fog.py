"""MWUK's visibility and chance of fog (mdata/fog.py), with made-up members: python -m pytest tools/modeldata/tests/test_fog.py

27 Dec 2026: the middle of its members' visibilities gave fog a sixth as often as it came. Now both are read from how near its dew
point five of the members have the air. Fog is under 1 km exactly where its chance is past one number, damper air never makes it
less likely, both layers come from one reckoning, and a place has the same on the UK's and on Europe's map.
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pytest

os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp(prefix='mdata-test-'))
os.environ.pop('MDATA_GRID', None)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mdata import ahead as A, consensus as C, europe as E, fog as X, job, weights as W       # noqa: E402
from mdata.common import encode, grid_meta, grid_of, lonlat                                 # noqa: E402
from mdata.models import MODELS, VARIABLES                                                  # noqa: E402

UTC = timezone.utc
T0 = datetime(2026, 12, 26, 18, tzinfo=UTC)
UK, WIDE = ((grid_meta(g)['ny'], grid_meta(g)['nx']) for g in ('uk', 'eu'))
KMH = 1 / X.MPH                                                          # mph to the m/s


def spot(lat, lon, grid='uk'):
    lo, la = lonlat(grid)
    return np.unravel_index(np.argmin((la - lat) ** 2 + ((lo - lon) * np.cos(np.radians(lat))) ** 2), lo.shape)


LONDON, LEEDS, ROME, TUNIS = (51.5, -0.1), (53.8, -1.5), (41.9, 12.5), (36.8, 10.2)


@pytest.fixture(autouse=True)
def apart(monkeypatch, tmp_path):
    """What is kept is a test's own; no hills and all land, but where a test says so."""
    monkeypatch.setattr(A, 'KEPT', tmp_path / 'ahead')
    monkeypatch.setattr(X, '_FIXED', {})
    monkeypatch.setattr(W, '_FIXED', {})
    monkeypatch.setattr(X._Place, '_static', staticmethod(lambda grid, name, shape: None))
    monkeypatch.setattr(W._Ground, '_static', lambda self, m, name: None)


# ── the air: temperature, dew point (C), wind (m/s) ─────────────────────
FULL, DAMP, DRY = (4.0, 4.0, 1.0), (4.0, 2.5, 2.0), (8.0, 2.0, 5.0)


def said(air, t=T0, pressure=1020.0, seen=10.0, grid='uk'):
    """(the visibility in km, the chance in %) by one and the same air everywhere."""
    d = X.damp(*(np.full((1, 1), x, np.float32) for x in (air[0], air[1], air[2] * KMH)))
    vis, chance = X.read(*X.sums(grid, t, *d, np.float32(pressure), np.float32(np.log(seen))), grid)
    return vis, chance


def one(air, **k):
    vis, chance = said(air, **k)
    at = spot(*LONDON, k.get('grid', 'uk'))
    return float(vis[at]), float(chance[at])


def test_damper_air_never_makes_it_less_likely():
    runs = [one((6.0, 6.0 - d, 2.0)) for d in np.arange(0, 5, 0.25)]
    vis, chance = np.array(runs).T
    assert (np.diff(chance) <= 1e-4).all() and (np.diff(vis) >= -1e-4).all()
    assert chance[0] > 55 and vis[0] < 0.4 and chance[-1] < 1 and vis[-1] > 9
    calm, windy = one((6, 5.5, 0.5)), one((6, 5.5, 9))
    assert calm[1] > windy[1] + 3 and calm[0] < windy[0]
    assert one(FULL)[0] == pytest.approx(one((4.0, 4.6, 1.0))[0])         # a dew point past the temperature (its frame's rounding) is full


def test_in_a_frost_the_air_is_full_before_the_dew_point_is_reached():
    near = lambda t, gap: float(X.damp(*(np.full((1, 1), x, np.float32) for x in (t, t - gap, 0)))[0][0, 0])     # noqa: E731
    assert near(4, 0.4) == pytest.approx(0.6, abs=1e-5) == near(0, 0.4)
    assert near(-4, 0.36) == pytest.approx(1, abs=1e-5) and near(-4, 0.86) == pytest.approx(0.5, abs=1e-5)
    assert near(-6, 1) == pytest.approx(near(-20, 1), abs=1e-5) == pytest.approx(0.54, abs=1e-5)                # no more for a deep one
    assert near(-34, 0) == 1 and near(-35, 0) == 0                        # the frames end there: both the same whatever they were
    assert one((-3.0, -3.3, 1.0))[1] > one((3.0, 2.7, 1.0))[1]


def test_abroad_the_same_air_is_read_by_numbers_of_its_own():
    fog = np.linspace(-9, 3, 1201)
    (vis, chance), (vis2, chance2) = X.read(fog, np.zeros(1201)), X.read(fog, np.zeros(1201), 'eu')
    assert (vis2 >= vis).all() and ((vis2 < 1).sum() < (vis < 1).sum()) and (np.diff(vis2) <= 1e-6).all() and (np.diff(chance2) > 0).all()
    at = chance2[vis2 < 1].min()
    assert 24 < at < 27 and (chance2[vis2 >= 1] <= at).all()              # there too fog is given exactly past one number
    assert chance2[chance > 5].mean() < chance[chance > 5].mean() and abs(chance2[chance < 0.5] - chance[chance < 0.5]).max() < 0.2


def test_fog_is_given_exactly_where_its_chance_is_past_one_number():
    fog = np.linspace(-9, 3, 1201)
    vis, chance = X.read(fog, np.full(1201, 0.0))                         # the mist's sum has it under 5 km everywhere
    at = 100 / (1 + np.exp(-X.VIS_FOG[-1][0]))
    assert 17 < at < 19 and ((vis < 1) == (chance > at + 1e-6))[np.abs(chance - at) > 0.05].all()
    assert (np.diff(vis) <= 1e-6).all() and vis.min() == pytest.approx(0.1) and vis.max() < 5
    for (s, km), (s2, km2) in zip(X.VIS_FOG, X.VIS_FOG[1:]):
        assert s > s2 and km < km2 and X.read(np.float32([s]), np.float32([1]))[0][0] == pytest.approx(km, rel=1e-3)


def test_mist_and_what_lies_beyond_come_from_the_other_sum():
    mist = np.linspace(-6, 2, 801)
    vis, chance = X.read(np.full(801, -9.0), mist)
    assert (np.diff(vis) <= 1e-6).all() and vis[0] == pytest.approx(60) and vis[-1] == pytest.approx(1) and (chance < 0.02).all()
    for s, km in X.VIS:
        assert X.read(np.float32([-12]), np.float32([s]))[0][0] == pytest.approx(km, rel=1e-3)
    assert [km for _, km in X.VIS] == sorted(km for _, km in X.VIS) and [s for s, _ in X.VIS] == sorted((s for s, _ in X.VIS), reverse=True)
    clear, dull = one(DRY, seen=35.0)[0], one(DRY, seen=8.0)[0]           # there the Met Office Global's own visibility tells
    assert clear > 1.5 * dull > 8
    assert one(FULL, seen=35.0)[1] == one(FULL, seen=0.3)[1]              # of fog it tells nothing


def test_the_sun():
    g = X.place('uk')
    at = spot(*LONDON)
    high = lambda *t: float(np.degrees(np.arcsin(g.sun(datetime(2026, *t, tzinfo=UTC))[at])))                   # noqa: E731
    assert high(6, 21, 12) == pytest.approx(62, abs=0.6) and high(12, 21, 12) == pytest.approx(15, abs=0.6)
    assert high(12, 21, 0) < -60 and abs(high(3, 20, 6)) < 1.5 and abs(high(3, 20, 18)) < 2.5
    assert high(6, 21, 5) > 0 > high(12, 21, 7)


def test_hills_and_the_sea(monkeypatch):
    z, land = np.zeros(UK, np.float32), np.ones(UK, np.float32)
    j, i = spot(*LEEDS)
    z[j - 1:j + 2, i - 1:i + 2] = 900                                     # higher than any station stands above the ground about it
    land[:, 600:] = 0
    monkeypatch.setattr(X._Place, '_static', staticmethod(lambda grid, name, shape: {'orog.npy': z, 'land_mask.npy': land}[name]))
    monkeypatch.setattr(X, '_FIXED', {})
    g = X.place('uk')
    assert g.hill[j, i] == pytest.approx(X.HILLS[1]) and g.hill.min() >= X.HILLS[0] and abs(g.hill[j + 60, i]) < 1e-3
    assert g.land[500, 100] == 1 and g.land[500, 900] == 0.5 and g.sea[500, 900] == 1 and g.sea[500, 100] == 0
    vis, chance = said((8.0, 7.6, 7.0))
    assert chance[j, i] > chance[j + 60, i] + 2 and vis[j, i] < vis[j + 60, i]           # damp air on a hill is its cloud
    vis, chance = said(DAMP)
    assert vis[500, 900] > vis[500, 100]                                  # the same air at sea is mist less often
    assert np.abs(np.diff(chance[500, 560:640])).max() < 0.5              # and there is no line along the coast


# ── the members ─────────────────────────────────────────────────────────
SEEN = {'mslp': 1020.0, 'vis': 10.0}


def made_up(monkeypatch, air, model=None, steps=None, skip=()):
    """A MWUK whose members have the air of `air`: {member: (t2, td2, wind in m/s), each a number or a field, or those by the hour since T0}."""
    m, asked = model or C.ConsensusModel(), []

    def raw(mid, mrun, var, step):
        asked.append((mid, var))
        if (mid, var, step) in skip:
            raise FileNotFoundError(f'{mid} {var} T+{step}')
        a = air[mid](step + (mrun - T0).total_seconds() / 3600) if callable(air[mid]) else air[mid]
        x = SEEN[var] if var in SEEN else a[X.AIR.index(var)]
        x = np.full(UK if grid_of(mid) == 'uk' else WIDE, x, np.float32) if np.ndim(x) == 0 else np.float32(x)
        return x * np.float32(KMH) if var == 'wind10' else x
    monkeypatch.setattr(m, 'members', lambda run, var, h=None: [(mid, T0) for mid in air])
    monkeypatch.setattr(m, '_mstep_list', lambda mid, mrun: (steps or {}).get(mid, list(range(0, 169, 3))))
    monkeypatch.setattr(m, '_raw', raw)
    m.asked = asked
    return m


ALL = ('ukv', 'icon', 'mo_global', 'ifs', 'aifs')


def test_it_says_at_once_which_steps_it_can_never_have(monkeypatch, tmp_path):
    """The layers end with the Met Office Global: the page counts only the steps that will come, and the site asks for no other again."""
    global_run = T0 - timedelta(hours=6)
    m = made_up(monkeypatch, {k: DAMP for k in ALL}, steps={'mo_global': list(range(0, 31, 3)), 'ukv': [0, 3, 6]})
    monkeypatch.setattr(m, 'members', lambda run, var, h=None: [(k, global_run if k == 'mo_global' else T0) for k in ALL])
    assert m.never(T0, 'fog_chance', [0, 12, 24, 27, 48]) == m.never(T0, 'vis', [0, 12, 24, 27, 48]) == [27, 48]      # T+30 of a run six hours older
    assert m.never(T0, 't2', [0, 48]) == []
    seen, made = [], []

    def field(run, h, var, prev=None):
        seen.append(json.loads((tmp_path / 'status.json').read_text()))
        made.append(h)
        if h == 12:
            raise KeyError('not there yet')
        return np.zeros(UK, np.float32)
    monkeypatch.setattr(m, 'field', field)
    monkeypatch.setattr(m, 'prepare', lambda *a: None)
    monkeypatch.setattr(job, 'MODELS', {'consensus': m})
    monkeypatch.setattr(job, 'steps_for', lambda model, run: [0, 12, 24, 27, 48])
    monkeypatch.setattr(job, 'run_dir', lambda model, run, var: tmp_path)
    job.main('consensus', T0.isoformat(), 'fog_chance', first=24, threads=1)
    assert made[0] == 24 and sorted(made) == [0, 12, 24] and seen[0]['missing'] == [27, 48] and seen[0]['state'] == 'running'
    end = json.loads((tmp_path / 'status.json').read_text())
    assert end['state'] == 'complete' and end['done'] == [0, 24] and sorted(end['missing']) == [12, 27, 48] and end['never'] == 2


def test_the_mean_of_the_members_nearness_to_the_dew_point(monkeypatch):
    m = made_up(monkeypatch, {'ukv': FULL, 'icon': FULL, 'mo_global': DRY, 'ifs': (5.0, 4.5, 3.0), 'aifs': DRY})
    d1, d3, wind, p, seen = X.together(m, X.members(m, T0, 24))
    at = spot(*LONDON)
    assert d1.shape == UK and d1.dtype == np.float32
    assert d1[at] == pytest.approx((1 + 1 + 0 + 0.5 + 0) / 5, abs=1e-3) and d3[at] == pytest.approx((1 + 1 + 0 + 2.5 / 3 + 0) / 5, abs=1e-3)
    assert wind[at] == pytest.approx((1 + 1 + 5 + 3 + 5) / 5, abs=1e-3) and p[at] == pytest.approx(1020) and np.exp(seen[at]) == pytest.approx(10, rel=1e-3)


def test_each_is_asked_for_what_it_has_a_part_in(monkeypatch):
    m = made_up(monkeypatch, {k: DAMP for k in ALL})
    X.members(m, T0, 24)
    assert set(m.asked) == {(k, v) for k in ALL for v in X.AIR} | {('mo_global', 'mslp'), ('mo_global', 'vis')}
    assert m.asked[0][0] == 'mo_global'
    for k in C.MEMBERS:
        assert (X.needs(k) is None) == (k not in ALL)
        assert X.needs(k) is None or set(X.needs(k)) <= set(MODELS[k].variables)
    assert X.needs('icon_europe') == X.needs('icon') == X.AIR
    whole = C.ConsensusModel()
    monkeypatch.setattr(whole, 'entry', lambda run, anew=False: {'members': {k: T0.isoformat() for k in C.MEMBERS}, 'tails': {'ukv': T0.isoformat(), 'gfs': T0.isoformat()}, 'tfrom': 48})
    for v in X.LAYERS:
        assert {k for k, _ in whole.members(T0, v, 24)} == set(ALL) and [k for k, _ in whole.members(T0, v, 60)].count('ukv') == 2
    assert {k for k, _ in whole.members(T0, 'tcc', 24)} > set(ALL) - {'aifs'}                  # the other layers' are as they were


def test_a_time_between_two_of_its_steps(monkeypatch):
    m = made_up(monkeypatch, {k: (lambda t: (4.0, 4.0 - t / 24, 2.0)) for k in ALL}, steps={'aifs': [0, 6, 12, 18, 24, 30], 'ifs': [0, 24]})
    got = dict((mid, d) for mid, d, _ in X.members(m, T0, 9))
    for mid in ALL:                                                       # the temperature and the dew point are drawn between, not the fog
        assert float(got[mid][0].flat[5]) == pytest.approx(1 - 9 / 24, abs=1e-3), mid


def test_where_a_member_ends_the_others_go_on(monkeypatch):
    icon = tuple(np.full(UK, x, np.float32) for x in FULL)
    for a in icon:
        a[:30, :40] = np.nan                                              # ICON-EU ends short of the map's corner
    m = made_up(monkeypatch, {'ukv': DAMP, 'icon': icon, 'mo_global': DAMP, 'ifs': DAMP, 'aifs': DAMP})
    d1, d3, wind, *_ = X.together(m, X.members(m, T0, 24))
    assert np.isfinite(d1).all() and np.isfinite(wind).all() and np.allclose(d3[:29, :39], 0.5, atol=1e-3) and np.allclose(d3[40:, 50:], (4 * 0.5 + 1) / 5, atol=1e-3)
    vis = m.field(T0, 24, 'vis', None)
    assert np.isfinite(vis).all() and vis[5, 5] > vis[500, 500]


def test_too_few_or_no_met_office_global_and_there_is_none(monkeypatch):
    with pytest.raises(KeyError):
        X.members(made_up(monkeypatch, {k: DAMP for k in ('ukv', 'icon', 'ifs', 'aifs')}), T0, 24)
    with pytest.raises(KeyError):
        X.members(made_up(monkeypatch, {k: DAMP for k in ('mo_global', 'ifs')}), T0, 24)
    m = made_up(monkeypatch, {k: DAMP for k in ALL}, steps={'ukv': list(range(0, 55)), 'icon': list(range(0, 121)), 'ifs': list(range(0, 361, 6)), 'aifs': list(range(0, 361, 6))})
    assert [len(X.members(m, T0, h)) for h in (48, 60, 126, 168)] == [5, 4, 3, 3]
    m.asked.clear()
    with pytest.raises(KeyError, match='no Met Office Global'):
        m.field(T0, 174, 'fog_chance', None)                              # a week, and no more
    assert not m.asked


# ── the layers ──────────────────────────────────────────────────────────
def half(monkeypatch, **k):
    """Fog in the west of the UK's map by every member, dry air in the east."""
    lon = {g: lonlat(g)[0] for g in ('uk', 'eu')}
    air = lambda g: tuple(np.where(lon[g] < -3, a, b).astype(np.float32) for a, b in zip(FULL, DRY))              # noqa: E731
    return made_up(monkeypatch, {mid: air(grid_of(mid)) for mid in ALL}, **k)


def test_both_layers_come_from_one_reckoning(monkeypatch):
    m = half(monkeypatch)
    vis = m.field(T0, 12, 'vis', None)
    n = len(m.asked)
    chance = m.field(T0, 12, 'fog_chance', None)
    assert len(m.asked) == n and vis.shape == chance.shape == UK and vis.dtype == chance.dtype == np.float32
    west, east = spot(52, -5), spot(52, 0)
    assert vis[west] < 1 < 8 < vis[east] and chance[west] > 40 > 1 > chance[east]
    at = 100 / (1 + np.exp(-X.VIS_FOG[-1][0]))
    clear_cut = np.abs(chance - at) > 1
    assert ((vis < 1) == (chance > at))[clear_cut].all()
    for v, a in (('vis', vis), ('fog_chance', chance)):                   # the frame has the numbers that were kept
        enc = VARIABLES[v]
        from mdata.point import _lut
        assert np.array_equal(_lut(enc)[encode(a, enc)], a)
    m.field(T0, 15, 'fog_chance', None)
    assert len(m.asked) == 2 * n                                          # another hour
    assert len(list(A.KEPT.glob('*'))) == 1
    A.prune({A.tag(T0 + timedelta(hours=k)) for k in (3, 6)})             # the newest two runs' only
    assert not list(A.KEPT.glob('*'))


def test_layers_of_its_own():
    v = VARIABLES['fog_chance']
    assert (v['unit'], v['lo'], v['hi']) == ('%', 0, 100)
    for mid in ('consensus', 'consensus_eu'):
        m = MODELS[mid]
        assert set(X.LAYERS) <= set(m.variables) and 'vis' not in C.MEDIAN and m.variables.count('vis') == 1
        assert m.made['vis'] == m.made['fog_chance'] == m.made['vis_mi'] == X.MADE            # and the miles, that are made of it
        assert 'fog_risk' not in m.variables                              # one chance of fog, not two
        assert job.made_now(mid, 'vis') == X.MADE
    assert 'fog_chance' not in MODELS['ukv'].variables and 'fog_risk' in MODELS['gfs'].variables and 'fog_risk' not in MODELS['ukv'].variables


def test_only_their_own_numbers_move_when_they_are_made_another_way(monkeypatch):
    for mid in ('consensus', 'consensus_eu'):
        was = MODELS[mid].made
        monkeypatch.setattr(X, 'MADE', X.MADE + 1)
        now = MODELS[mid].made
        assert {v for v in now if now[v] != was.get(v)} == {'vis', 'fog_chance', 'vis_mi'}
        monkeypatch.undo()


def test_every_member_is_asked_to_make_only_its_own_part(monkeypatch):
    m, jobs = C.ConsensusModel(), []
    monkeypatch.setattr(m, 'entry', lambda run, anew=False: {'members': {k: T0.isoformat() for k in C.MEMBERS}})
    monkeypatch.setattr(m, '_mstep_list', lambda mid, mrun: [0, 3])
    monkeypatch.setattr(C, '_JOBS', {})

    class Pool:
        @staticmethod
        def submit(f, mid, mrun, v, *rest):
            jobs.append((mid, v))
    monkeypatch.setattr(C, '_POOL', Pool)
    m.prepare(T0, 'fog_chance')
    assert set(jobs) == {(k, v) for k in ALL for v in X.needs(k)}


# ── the same place on both maps ─────────────────────────────────────────
def test_a_place_has_the_same_on_europes_map(monkeypatch):
    uk = half(monkeypatch)
    m = made_up(monkeypatch, {'ukv': FULL, 'icon_europe': DAMP, 'mo_global': DAMP, 'ifs': DAMP, 'aifs': FULL}, model=E.ConsensusEurope())
    monkeypatch.setattr(m, '_uk', uk)
    monkeypatch.setattr(m, '_uk_own', lambda run, h, var: uk.field(run, h, var, None))
    box, w = E.uk_block()
    for v in X.LAYERS:
        a, b = uk.field(T0, 24, v, None), m.field(T0, 24, v, None)
        assert b.shape == WIDE and np.isfinite(b).all()
        d = np.exp(E.down(np.log(a))) if v == 'vis' else E.down(a)
        ok = (w == 1) & np.isfinite(d)
        assert ok.sum() > 20000 and np.allclose(b[box][ok], d[ok], rtol=0.02, atol=0.4)
    assert ('ukv', 't2') not in m.asked                                   # beyond the UK's map the other four alone
    d1, d3, wind, *_ = X.together(m, X.members(m, T0, 24))
    assert d3[spot(*ROME, 'eu')] == pytest.approx((3 * 0.5 + 1) / 4, abs=1e-3)
    far = d3[spot(*TUNIS, 'eu')]
    assert 0.5 <= far <= 1


def test_where_the_uks_map_ends_its_visibility_goes_over_by_its_logarithm(monkeypatch):
    m = E.ConsensusEurope()
    monkeypatch.setattr(X, 'field', lambda model, run, h, var: np.full(WIDE, 10.0, np.float32))
    monkeypatch.setattr(m, '_uk_own', lambda run, h, var: np.full(UK, 0.1, np.float32))
    vis = m.field(T0, 24, 'vis', None)
    box, w = E.uk_block()
    mid = (w > 0.45) & (w < 0.55)
    assert mid.any() and np.allclose(np.log10(vis[box][mid]), 0, atol=0.12)      # 1 km between 100 m and 10 km, not 5
    assert vis[box][w == 1] == pytest.approx(0.1, rel=0.01) and vis[spot(*ROME, 'eu')] == pytest.approx(10, rel=0.01)
