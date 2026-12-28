"""How MWUK's members are joined (mdata/weights.py), with made-up members: python -m pytest tools/modeldata/tests/test_weights.py

25 Dec 2026, the user: "improve the main MWUK model as it is a bit poor at predicting short term weather". The middle of nine
models, one vote each, let the seven coarse ones outvote the two that see Britain's hills and coasts, on the very days those
are at their best.
"""
from __future__ import annotations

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

from mdata import consensus as C, europe as E, job, weights as W        # noqa: E402
from mdata.common import grid_meta, grid_of, lonlat                     # noqa: E402
from mdata.models import MODELS                                         # noqa: E402

UTC = timezone.utc
T0 = datetime(2026, 12, 25, 6, tzinfo=UTC)
UK, WIDE = ((grid_meta(g)['ny'], grid_meta(g)['nx']) for g in ('uk', 'eu'))


def spot(lat, lon, grid='uk'):
    lo, la = lonlat(grid)
    return np.unravel_index(np.argmin((la - lat) ** 2 + ((lo - lon) * np.cos(np.radians(lat))) ** 2), lo.shape)


LONDON, BEN_NEVIS, LEEDS, ROME = (51.5, -0.1), (56.80, -5.00), (53.8, -1.5), (41.9, 12.5)


# ── the numbers ─────────────────────────────────────────────────────────
@pytest.mark.parametrize('var', list(W.LAYERS))
def test_the_numbers_of_each_layer(var):
    S = W.LAYERS[var]
    assert var in C.MEDIAN and W.KNOTS == sorted(W.KNOTS)
    rows = S['count']
    for mid in C.MEMBERS:                                               # every member that gives the layer has its row, in every table
        assert (mid in rows) == (var in MODELS[mid].variables), mid
    assert all(set(S[k]) == set(rows) for k in ('detail', 'height', 'height_alone', 'error') if k in S)
    A = np.array([rows[m] for m in rows])
    assert A.shape[1] == len(W.KNOTS) and (A >= 0).all() and np.allclose(A.sum(0), 1, atol=0.01)
    assert (A.max(0) <= 0.6).all() and ((A > 0.02).sum(0) >= 3).all()   # never one model's forecast
    if 'detail' in S:                                                   # the UKV's detail never comes out stronger than it is
        assert all(0 <= W._joint(S['detail'], [(m, W.count(var, m, h)) for m in rows]) <= 1 for h in C.LEADS)
    for k in ('height', 'height_alone'):                                # and it is no more than 1 C colder for 100 m
        assert all(-1 <= v <= 0.1 for v in S.get(k, {}).values())
    assert all(abs(W.usual_error(var, m, T0 + timedelta(hours=h), h)) < {'t2': 1.5, 'td2': 1.5}.get(var, 6) for m in rows for h in range(0, 73, 3))
    if 'stretch' in S:                                                  # a stronger wind stays the stronger one
        at, add = np.array(S['stretch']['at']), np.array(S['stretch']['add'])
        assert (np.diff(at + add) > 0).all() and np.abs(add).max() < 3
    assert S['range'][0] < S['range'][1]


def test_between_the_hours_the_counts_are_drawn_and_beyond_the_last_they_stay(monkeypatch):
    monkeypatch.setitem(W.LAYERS, 'x', {'count': {'gfs': [float(k) for k in range(len(W.KNOTS))]}})
    assert W.count('x', 'gfs', 0) == 0 and W.count('x', 'gfs', 999) == len(W.KNOTS) - 1
    assert W.count('x', 'gfs', (W.KNOTS[1] + W.KNOTS[2]) / 2) == 1.5 and W.count('x', 'nobody', 6) == 0


# ── a made-up set of members ────────────────────────────────────────────
SIMPLE = {'count': {'ukv': [2.0], 'icon': [1.0], 'ifs': [1.0], 'gfs': [1.0], 'aifs': [1.0]}, 'range': [-60, 60]}
SAME = lambda x: {m: x for m in SIMPLE['count']}                                                                          # noqa: E731


@pytest.fixture
def bare(monkeypatch):
    """Counts that stay as they are, no hills and all land."""
    monkeypatch.setattr(W, 'KNOTS', [0])
    monkeypatch.setattr(W, '_FIXED', {})
    monkeypatch.setattr(W._Ground, '_static', lambda self, m, name: None)


@pytest.fixture
def join(bare, monkeypatch):
    """field() with the members' fields given as {member: a number, a field, or either by the hour since T0} and one simple table."""
    m = C.ConsensusModel()

    def go(members, h=24, var='t2', steps=None, older=(), **S):
        """steps: a member's steps, every three hours where none are given; older: members that are there twice, by a run twelve hours older too."""
        monkeypatch.setitem(W.LAYERS, var, dict(SIMPLE, **S))
        steps = steps or {}
        monkeypatch.setattr(m, 'members', lambda run, v, lead=None: [(mid, T0) for mid in members] + [(mid, T0 - timedelta(hours=12)) for mid in older])
        monkeypatch.setattr(m, '_mstep_list', lambda mid, mrun: steps.get(mid, list(range(0, 121, 3))) if mrun == T0 else list(range(0, 133, 3)))

        def raw(mid, mrun, v, step):
            a = members[mid]
            a = a(step + (mrun - T0).total_seconds() / 3600) if callable(a) else a
            return np.full(UK if grid_of(mid) == 'uk' else WIDE, a, np.float32) if np.ndim(a) == 0 else a
        monkeypatch.setattr(m, '_raw', raw)
        return m.field(T0, h, var, None)
    return go


def of_layers(monkeypatch, layers):
    """A MWUK whose members' maps are {layer: {member: a number or a field}}, the same at every hour."""
    m = C.ConsensusModel()
    for v in layers:
        monkeypatch.setitem(W.LAYERS, v, dict(SIMPLE, range=[0, 250] if v == 'wind10' else [-60, 60]))
    monkeypatch.setattr(m, 'members', lambda run, v, h=None: [(mid, T0) for mid in layers[v]])
    monkeypatch.setattr(m, '_mstep_list', lambda mid, mrun: list(range(0, 121, 3)))
    monkeypatch.setattr(m, '_raw', lambda mid, mrun, v, step: layers[v][mid] if np.ndim(layers[v][mid]) else
                        np.full(UK if grid_of(mid) == 'uk' else WIDE, layers[v][mid], np.float32))
    return m


def test_each_counts_by_its_number(join):
    out = join({'ukv': 10.0, 'icon': 4.0, 'ifs': 1.0, 'gfs': 1.0, 'aifs': 2.0})
    assert out.shape == UK and out.dtype == np.float32
    assert np.allclose(out, (2 * 10 + 4 + 1 + 1 + 2) / 6, atol=1e-4)
    assert np.allclose(join({'icon': 4.0, 'ifs': 1.0, 'gfs': 1.0}), 2.0, atol=1e-4)      # those not there leave the others their numbers


def test_too_few_members_make_nothing(join):
    with pytest.raises(KeyError):
        join({'ukv': 10.0, 'icon': 4.0})
    assert np.allclose(join({'ukv': 9.0, 'mo_global': 1.0, 'gdps': 1.0, 'arpege': 1.0}), 9.0)      # three without a number say nothing


def test_a_gap_in_one_is_left_to_the_others(join):
    icon = np.full(UK, 4.0, np.float32)
    icon[:30, :40] = np.nan
    out = join({'ukv': 10.0, 'icon': icon, 'ifs': 1.0, 'gfs': 1.0, 'aifs': 2.0})
    assert np.allclose(out[:30, :40], 24 / 5, atol=1e-4) and np.allclose(out[40:, 50:], 28 / 6, atol=1e-4)
    ifs = np.full(WIDE, 1.0, np.float32)
    ifs[E.uk_block()[0]] = np.nan
    assert np.allclose(join({'ukv': 10.0, 'icon': 4.0, 'ifs': ifs, 'gfs': 1.0, 'aifs': 2.0})[200:700, 200:800], 27 / 5, atol=1e-3)


# ── the UKV's own detail, and the ground ────────────────────────────────
def test_the_ukvs_detail_is_put_back_whatever_the_others_say(join):
    """A frost hollow three cells wide which only the UKV can show."""
    ukv = np.full(UK, 5.0, np.float32)
    j, i = spot(*LEEDS)
    ukv[j - 1:j + 2, i - 1:i + 2] -= 6
    say = {'ukv': ukv, 'icon': 5.0, 'ifs': 5.0, 'gfs': 5.0, 'aifs': 5.0}
    plain, kept = join(say), join(say, detail=SAME(0.6))
    assert np.isclose(plain[j, i], 5 - 6 * 2 / 6, atol=0.01)              # by the UKV's number alone
    assert 5 - 0.61 * 6 < kept[j, i] < 5 - 0.55 * 6                       # six-tenths of it
    assert np.allclose(kept[j - 100:j - 60], 5, atol=0.01) and abs(kept.mean() - plain.mean()) < 1e-3       # nothing changes away from it
    wave = np.full(UK, 5.0, np.float32) + 4 * np.sin(np.arange(UK[1]) / 60.0)[None].astype(np.float32)      # what all of them can see is not detail:
    say['ukv'] = wave                                                     # the UKV's number says how much of that shows
    assert np.abs(join(say, detail=SAME(0.6)) - join(say))[100:-100, 100:-100].max() < 0.1


def test_the_detail_is_what_stays_from_map_to_map(join):
    """The hour's own shower is in one of three maps, the hill in all of them."""
    j, i = spot(*LEEDS)

    def ukv(t):
        a = np.full(UK, 10.0, np.float32)
        a[j - 1:j + 2, i - 1:i + 2] += 9
        if t == 24:
            a[j + 80:j + 83, i - 1:i + 2] += 9
        return a
    out = join({'ukv': ukv, 'icon': 10.0, 'ifs': 10.0, 'gfs': 10.0, 'aifs': 10.0}, var='wind10', range=[0, 250], detail=SAME(0.6)) - 10
    assert 0.5 * 9 < out[j, i] < 0.61 * 9 and abs(out[j + 81, i] - out[j, i] / 3) < 0.1


def test_no_detail_out_at_sea(join, monkeypatch):
    land = np.zeros(UK, np.float32)
    land[:, 521:] = 1
    monkeypatch.setattr(W._Ground, '_static', lambda self, m, name: land if name == 'land_mask.npy' else None)
    ukv = np.full(UK, 10.0, np.float32)
    ukv[::9] += 6                                                         # a line every 18 km, over the land and the sea
    out = join({'ukv': ukv, 'icon': 10.0, 'ifs': 10.0, 'gfs': 10.0, 'aifs': 10.0}, var='wind10', range=[0, 250], detail=SAME(0.5))[300:600]
    assert np.ptp(out[:, 600]) > 2.5 and np.ptp(out[:, 523]) > 2.5 and np.ptp(out[:, 500]) < 0.6
    assert np.abs(np.diff(out[:, 500:540], axis=1)).max() < 1             # and no edge where it goes


def test_higher_ground_is_colder_with_or_without_the_ukv(join, monkeypatch):
    z = np.zeros(UK, np.float32)
    j, i = spot(*BEN_NEVIS)
    z[j - 1:j + 2, i - 1:i + 2] = 1000
    monkeypatch.setattr(W._Ground, '_static', lambda self, m, name: z if name == 'orog.npy' else None)
    others = {'icon': 5.0, 'ifs': 5.0, 'gfs': 5.0, 'aifs': 5.0}
    S = dict(detail=SAME(0.5), height=SAME(-0.3), height_alone=SAME(-0.6))
    out = join(others, **S)                                               # past the UKV's last hour
    assert -0.6 * 10 < out[j, i] - 5 < -0.6 * 8.5 and np.isclose(out[spot(*LONDON)], 5)
    out = join(dict(others, ukv=5.0), **S)
    assert -0.3 * 10 < out[j, i] - 5 < -0.3 * 8.5


def test_the_usual_error_comes_off_on_land_only(join, monkeypatch):
    land = np.zeros(UK, np.float32)
    land[:, 521:] = 1
    monkeypatch.setattr(W._Ground, '_static', lambda self, m, name: land if name == 'land_mask.npy' else None)
    say = {'ukv': 6.0, 'icon': 6.0, 'ifs': 6.0, 'gfs': 6.0, 'aifs': 6.0}
    out = join(say, error={'ukv': [1.5], 'ifs': [-1.5]})                 # two parts of six 1.5 too warm, one 1.5 too cold
    assert np.allclose(out[:, 530:], 6 - 0.25, atol=1e-3) and np.allclose(out[:, :510], 6, atol=1e-3)


def test_the_usual_error_goes_round_with_the_clock_and_the_year(monkeypatch):
    monkeypatch.setitem(W.LAYERS, 'x', {'error': {'gfs': [0.5, 1.0, 2.0, 0.0], 'icon': [0, 0, 2.0, 0, 0, 0, 0, -1.0]}})
    at = lambda hour, h: W.usual_error('x', 'gfs', T0.replace(hour=hour), h)                    # noqa: E731
    assert np.isclose(at(0, 30), 2.5) and np.isclose(at(12, 30), -1.5) and np.isclose(at(6, 60), 1.5)
    assert at(0, 72) == at(0, 300) and W.usual_error('x', 'ifs', T0, 6) == 0
    on = lambda month, day: W.usual_error('x', 'icon', datetime(2026, month, day, tzinfo=UTC), 30)                        # noqa: E731
    assert np.isclose(on(1, 16), 1) and np.isclose(on(7, 17), 3, atol=0.01) and np.isclose(on(4, 17), 2, atol=0.02)       # half of it in winter, half more in summer


# ── between a member's maps ─────────────────────────────────────────────
DAY = lambda base: (lambda t: base + 4 * max(0.0, 1 - abs(t - 9) / 3))                                                    # noqa: E731


def test_a_member_with_a_map_every_six_hours_follows_the_day(join):
    """The warmest hour falls between two of AIFS's maps: by the time alone it would miss it, and the others show it."""
    say = {'ukv': DAY(8.0), 'icon': DAY(8.0), 'ifs': DAY(8.0), 'gfs': DAY(8.0), 'aifs': DAY(9.2)}
    six = {'aifs': list(range(0, 121, 6))}
    plain, bent = join(say, h=9, steps=six), join(say, h=9, steps=six, bend=True)
    assert np.allclose(plain, 12 + (9.2 - 12) / 6, atol=1e-3)             # 9.2 at both its maps
    assert np.allclose(bent, 12 + (13.2 - 12) / 6, atol=1e-3)
    assert np.allclose(join(say, h=12, steps=six, bend=True), 8 + 1.2 / 6, atol=1e-3)                                     # on its own map: that


def test_the_bend_is_never_waited_for_where_no_map_is_made(join):
    """The Met Office Global's older run is made only from where its newer one ends: asked for a map before that, a step would wait for good."""
    def older(t):
        assert t >= 9, 'a map nobody makes'
        return DAY(8.0)(t)
    say = {'icon': DAY(8.0), 'mo_global': older, 'ifs': 8.0, 'aifs': 8.0}
    six = {'aifs': list(range(0, 121, 6)), 'ifs': list(range(0, 121, 6)), 'mo_global': [0, 3, 6]}
    out = join(say, h=9, steps=six, older=['mo_global'], bend=True, count={'icon': [1.0], 'ifs': [1.0], 'aifs': [1.0], 'mo_global': [1.0]})
    assert np.allclose(out, (12 + 12 + 8 + 8) / 4, atol=1e-3)


def test_the_dew_point_stays_at_or_below_the_temperature(bare, monkeypatch):
    damp = np.full(UK, 7.0, np.float32)
    damp[:, 500:] = 10
    m = of_layers(monkeypatch, {'t2': dict.fromkeys(SIMPLE['count'], 8.0), 'td2': {**dict.fromkeys(SIMPLE['count'], 7.5), 'ukv': damp}})
    out = m.field(T0, 24, 'td2', None)
    assert np.allclose(out[:, 300], (2 * 7 + 4 * 7.5) / 6, atol=1e-4) and np.allclose(out[:, 700], 8)      # (2 x 10 + 4 x 7.5) / 6 is above 8
    assert m.sources('td2') == ['td2', 't2'] and E.ConsensusEurope().sources('td2') == ['td2']


def test_the_wind_chill_is_that_of_the_joined_temperature_and_wind(bare, monkeypatch):
    from mdata.models import _windchill
    m = of_layers(monkeypatch, {'t2': {'ukv': 2.0, 'icon': 5.0, 'ifs': 5.0}, 'wind10': {'ukv': 20.0, 'icon': 12.0, 'ifs': 12.0}})
    assert np.allclose(m.field(T0, 24, 'windchill', None), _windchill(3.5, 16.0), atol=1e-4)
    assert m.sources('windchill') == ['t2', 'wind10'] and E.ConsensusEurope().sources('windchill') == ['windchill']


def test_a_strong_wind_is_stretched(join):
    S = dict(var='wind10', range=[0, 250], stretch={'at': [0, 10, 20, 30], 'add': [0.5, -0.2, 0.0, 1.0]})
    for x, want in ((0, 0.5), (15, 14.9), (25, 25.5), (30, 31), (60, 61)):
        assert np.allclose(join(dict.fromkeys(SIMPLE['count'], float(x)), **S), want, atol=1e-3)


def test_nothing_leaves_its_range(join):
    say = {'ukv': 0.0, 'icon': 0.5, 'ifs': 0.0, 'gfs': 0.0, 'aifs': 0.0}
    assert join(say, var='wind10', range=[0, 250], error={'gfs': [6.0]}).min() == 0


# ── frames made another way ─────────────────────────────────────────────
def test_every_layer_it_is_in_carries_its_number():
    uk, eu = MODELS['consensus'], MODELS['consensus_eu']
    for var in W.OWN:
        assert uk.made[var] == 100 * W.MADE and eu.made[var] == 10000 * (W.MADE + E.AROUND_MADE), var
    assert {'rh2', 'apparent', 'frost_risk', 't2_change24'} <= set(uk.made) and uk.made['rh2'] == 100 * W.MADE            # and all that is made from them
    assert uk.made['ice_risk'] == 100 * W.MADE + C.RAIN_MADE              # from the temperature and the rain both
    assert uk.made['precip_rate'] == C.RAIN_MADE and eu.made['precip_rate'] == 100 * C.RAIN_MADE + E.CONS_MADE            # the rain's own is as it was
    assert uk.made['precip_total'] == 10 * C.TOTALS_MADE and eu.made['snow_total'] == 1000000 * C.TOTALS_MADE              # and the totals have one of their own
    assert not {'t850', 'z500', 'tcc', 't2_spread', 'mslp_spread'} & set(uk.made)
    assert job.made_now('consensus', 't2') == 100 * W.MADE


def test_the_uk_reads_the_same_on_both_maps(europe):
    m, say = europe
    say['t2'] = {'ifs': 1.0, 'gfs': 2.0, 'aifs': 6.0}
    say['t850'] = {'ifs': 1.0, 'gfs': 2.0, 'aifs': 30.0}
    out = m.field(T0, 24, 't2', None)
    assert out[spot(*LONDON, grid='eu')] == 7 and out[spot(*ROME, grid='eu')] == pytest.approx(3)
    assert np.allclose(m.field(T0, 24, 't850', None), 2)                  # a layer still made the old way: the middle everywhere


# ── around the UK's map, on MWUK Europe's (28 Dec 2026) ─────────────────
@pytest.fixture
def europe(monkeypatch):
    """MWUK Europe with members' maps made up ({layer: {member: a number or a field}}), simple counts and flat ground, and 7 all over the UK's."""
    m, say = E.ConsensusEurope(), {}
    for v in ('t2', 'td2', 'wind10', 'gust10', 'mslp'):
        monkeypatch.setitem(W.LAYERS, v, dict(SIMPLE, bend=True, range=[0, 1100] if v == 'mslp' else [0, 250] if v.endswith('10') else [-60, 60]))
    monkeypatch.setattr(W, 'KNOTS', [0])
    monkeypatch.setattr(W, '_FIXED', {'heights': {'map': np.zeros(WIDE, np.int16)}})
    monkeypatch.setattr(m, '_uk_own', lambda run, h, var: np.full(UK, 7.0, np.float32))
    monkeypatch.setattr(m, '_status', lambda *a: (False, Path('nowhere')))
    monkeypatch.setattr(m, 'members', lambda run, v, h=None: [(mid, T0) for mid in say[v]])
    monkeypatch.setattr(m, '_mstep_list', lambda mid, mrun: list(range(0, 121, 6 if mid == 'aifs' else 3)))

    def raw(mid, mrun, v, step):
        a = say[v][mid]
        a = a(step) if callable(a) else a
        return np.full(UK if grid_of(mid) == 'uk' else WIDE, a, np.float32) if np.ndim(a) == 0 else a
    monkeypatch.setattr(m, '_raw', raw)
    return m, say


def test_around_the_uk_each_counts_as_on_its_map(europe):
    m, say = europe
    say['t2'] = {'ukv': 50.0, 'icon_europe': 4.0, 'ifs': 1.0, 'gfs': 1.0, 'aifs': 2.0}
    out = m.field(T0, 24, 't2', None)
    assert out.shape == WIDE and out[spot(*LONDON, grid='eu')] == 7       # MWUK's own, and the UKV nowhere else
    assert out[spot(*ROME, grid='eu')] == pytest.approx((4 + 1 + 1 + 2) / 4, abs=1e-4)
    say['wind10'] = {k: v for k, v in say['t2'].items() if k != 'ukv'}    # of the wind ICON-EU has a third of its say here
    assert W._share('wind10', 'icon_europe', 24) == pytest.approx(W.count('wind10', 'icon', 24) / 3) and W._share('wind10', 'ukv', 24) == 0
    assert m.field(T0, 24, 'wind10', None)[spot(*ROME, grid='eu')] == pytest.approx((4 / 3 + 1 + 1 + 2) / (10 / 3), abs=1e-4)


def test_around_the_uk_no_edge_shows_where_a_model_ends(europe):
    m, say = europe
    icon = np.where(E.place('icon_europe') > 0, 12.0, np.nan).astype(np.float32)        # its own map, and nothing beyond it
    say['t2'] = {'icon_europe': icon, 'ifs': 2.0, 'gfs': 2.0, 'aifs': 2.0}
    out = m.field(T0, 24, 't2', None)
    assert np.isfinite(out).all() and out.max() == 7
    beyond = E.place('ukv') == 0
    assert out[beyond].max() == pytest.approx(4.5) and out[beyond].min() == pytest.approx(2.0)
    step = np.maximum(np.abs(np.diff(out, axis=0, append=out[-1:])), np.abs(np.diff(out, axis=1, append=out[:, -1:])))
    assert step[beyond].max() < 0.5


def test_too_few_around_the_uk_make_nothing(europe):
    m, say = europe
    say['t2'] = {'ukv': 1.0, 'icon_europe': 1.0, 'ifs': 1.0, 'mo_global': 1.0}          # the UKV is not one there, and one here has no number
    with pytest.raises(KeyError):
        m.field(T0, 24, 't2', None)


def test_each_temperature_is_brought_to_the_maps_ground(europe, monkeypatch):
    """Over the Alps the models' hills differ by hundreds of metres: a cold one is one that stands higher."""
    m, say = europe
    monkeypatch.setitem(W._FIXED, 'heights', {'map': np.zeros(WIDE, np.int16), 'ifs': np.full(WIDE, 10, np.int8), 'gfs': np.full(WIDE, -5, np.int8)})
    say['t2'] = say['td2'] = say['wind10'] = {'ifs': 1.0, 'gfs': 1.0, 'aifs': 1.0}
    for v in ('t2', 'td2'):                                               # 200 m above it, and 100 below
        assert m.field(T0, 24, v, None)[spot(*ROME, grid='eu')] == pytest.approx(1 + (200 - 100) * W.LAPSE / 3, abs=1e-4)
    assert m.field(T0, 24, 'wind10', None)[spot(*ROME, grid='eu')] == pytest.approx(1)
    assert np.array_equal(W._above('aigfs'), W._above('gfs')) and W._above('mo_global') is None


def test_the_ground_kept_with_it():
    """mdata/eu_ground.npz, as it is in the code: the Met Office Global's ground and how far above it the others' lies."""
    z = W._heights()
    assert set(z) == {'map', 'icon_europe', 'ifs', 'aifs', 'gfs', 'gdps'} and all(a.shape == WIDE for a in z.values())
    at = lambda la, lo: float(W.map_ground()[spot(la, lo, grid='eu')])    # noqa: E731
    assert at(46.5, 8.5) > 1500 and -10 < at(52.3, 4.8) < 20 and at(45, -20) == 0 and 500 < at(40.4, -3.7) < 900        # the Alps, Holland, the sea, Madrid
    for mid in ('icon_europe', 'ifs', 'aifs', 'gfs', 'gdps'):
        up = W._above(mid)
        assert up.dtype == np.float32 and np.abs(up).max() < 20 and abs(up.mean()) < 0.2 and up[spot(45, -20, grid='eu')] == 0, mid


def test_the_dew_point_around_the_uk_is_never_above_the_temperature(europe, monkeypatch, tmp_path):
    m, say = europe
    say['t2'], say['td2'] = {k: 3.0 for k in ('ifs', 'gfs', 'aifs')}, {k: 4.0 for k in ('ifs', 'gfs', 'aifs')}
    assert m.field(T0, 24, 'td2', None)[spot(*ROME, grid='eu')] == 3
    (tmp_path / '24.bin').touch()                                         # the run's own map of the temperature, where it is made
    monkeypatch.setattr(m, '_status', lambda *a: (True, tmp_path))
    monkeypatch.setattr(m, '_read', lambda p: np.full(WIDE, 2.5, np.float32))
    assert m.field(T0, 24, 'td2', None)[spot(*ROME, grid='eu')] == 2.5


def test_around_the_uk_a_map_every_six_hours_follows_the_day_of_those_that_reach_as_far(europe):
    """The bend between the AIFS's maps is the others', but not ICON-EU's, whose map ends inside this one."""
    m, say = europe
    noon = lambda step: 6.0 if step % 6 else 0.0                          # noqa: E731
    say['t2'] = {'ifs': noon, 'gfs': noon, 'aifs': 0.0, 'icon_europe': 0.0}
    assert m.field(T0, 27, 't2', None)[spot(*ROME, grid='eu')] == pytest.approx((6 + 6 + 6 + 0) / 4, abs=1e-3)
