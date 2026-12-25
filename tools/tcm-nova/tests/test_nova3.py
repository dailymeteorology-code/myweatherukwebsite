"""TCM NOVA 3: the low-CAPE index, the UKV's own lightning, the equation, and its nightly learning."""
from __future__ import annotations

import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from nova import lowcape as LC, nova3 as N3, thermo as th, ukv_flash as UF          # noqa: E402
from nova.config import CAL_ERA                                                       # noqa: E402

SPEC = {'era': CAL_ERA, 'form': 'test', 'runs': 5, 'floors': {'20': 1e-3, '80': 3e-4}, 'sigmas_km': {'flash': [20, 80], 'hail': []},
        'cold_air': {'t500': [-40, -25]},
        'main': {'within_10km': {'a': -1.2, 'b': 1.2}, 'top': {'from': -1.5, 'slope': 0.6}, 'const': -6.0, 'coef': {'low': 0.8, 'low*cold': 0.5, 'flash20warm': 0.2, 'flash80warm': 0.4, 'nouk': 0.3, 'low*nouk': 0.1, 'lead': 1.0, 'v5': 0.1}}}


def column(t2, td2, t850, t700, t500, t300, rh=(95, 90, 85, 75, 65, 60, 50, 40, 40), skt=None, precip=1.0, ps=1005.0):
    """INPUTS for one column from a few temperatures (deg C)."""
    p = np.array(LC.STD, float)
    T = np.interp(-np.log(p), -np.log([1000, 850, 700, 500, 300, 250]), [t2 - 0.3, t850, t700, t500, t300, t300 - 6]) + 273.15
    v = dict(ps=ps, t2=t2 + 273.15, td2=td2 + 273.15, skt=(t2 if skt is None else skt) + 273.15, u10=8.0, v10=4.0, u500=25.0, v500=10.0, precip=precip)
    return np.concatenate([T, np.array(rh, float), [v[k] for k in N3.INPUTS[18:]]]).astype(np.float32)[:, None]


POLAR = column(6.0, 3.0, -6.0, -17.5, -38.0, -52.0, skt=11.0, precip=1.5)            # cold showers over a warm sea: MUCAPE a few hundred at most
HIGH = column(4.0, 1.0, 5.0, 0.0, -14.0, -42.0, rh=(90, 40, 15, 10, 10, 10, 10, 10, 10), precip=0.0, ps=1032.0)      # winter high, inversion
FRONT = column(10.0, 9.5, 7.0, -1.0, -17.0, -43.0, rh=(98, 98, 98, 97, 95, 95, 90, 80, 70), precip=3.0)            # mild frontal rain, stable


def f(I, name):
    return float(N3.features_of(I)[N3.NAMES_ALL.index(name), 0])


# ── the ingredients ────────────────────────────────────────────────────────────
def test_cold_showers_have_cold_cape_and_stable_air_has_none():
    assert 50 < f(POLAR, 'cape') < 1500
    assert f(POLAR, 'cape_cold') > 20 and f(POLAR, 'el_t') < -25
    assert f(HIGH, 'cape') < 5 and f(FRONT, 'cape') < 20
    assert f(POLAR, 'lapse_850_500') == pytest.approx(32.0, abs=0.2)


def test_cape_agrees_with_novas_own_parcels():
    """The same most-unstable parcel through nova.thermo's column code: within a quarter, on a finer profile."""
    I = POLAR
    p, T, RH = np.array(LC.STD, float), I[:9, 0], I[9:18, 0]
    e = RH / 100 * th.es_hpa(T)
    q = (lambda r: r / (1 + r))(th.mixing_ratio(e, p))
    z = np.r_[0, np.cumsum(29.27 * 0.5 * (T[1:] + T[:-1]) * np.log(p[:-1] / p[1:]))] + 40
    es = th.es_hpa(I[N3.INPUTS.index('td2'), 0])
    q2 = (lambda r: r / (1 + r))(th.mixing_ratio(es, 1005.0))
    one = lambda a: np.asarray(a, np.float32)[:, None]                       # noqa: E731
    C = th.build_columns(np.array(LC.STD, float), one(T), one(q), one(np.zeros(9)), one(np.zeros(9)), one(z), np.array([1005.0]), np.array([I[N3.INPUTS.index('t2'), 0]]),
                         np.array([q2]), np.array([0.0]), np.array([0.0]), np.array([0.0]))
    MU = th.parcels(C)[2]
    mu = float(np.asarray(MU['cape'])[0])
    assert f(I, 'cape') == pytest.approx(mu, rel=0.35, abs=60)


def test_missing_columns_stay_missing():
    I = np.concatenate([POLAR, np.full_like(POLAR, np.nan)], 1)
    F = N3.features_of(I)
    assert np.isfinite(F[0, 0]) and np.isnan(F[:, 1]).all()


def test_sherb_picks_out_strong_shear_with_steep_lapse_rates():
    I = POLAR.copy()
    v = float(N3.sherb(I)[0])
    shear = np.hypot(25 - 8, 10 - 4)
    assert v == pytest.approx(shear / 27 * (8.1 / 5.2) * (8.4 / 5.6), rel=0.08)          # by hand: 8.1 K/km in the lowest 3 km, 8.4 from 700 to 500 hPa
    I[N3.INPUTS.index('u500')] = 55.0
    assert float(N3.sherb(I)[0]) > 1.5 > 0.5 > float(N3.sherb(HIGH)[0])
    I[N3.INPUTS.index('ps')] = 900.0                                            # high ground: the levels under it add nothing
    assert np.isfinite(N3.sherb(I)).all()


# ── the shipped index ──────────────────────────────────────────────────────────
def test_shipped_index_knows_winter_showers_from_a_winter_high():
    p = lambda I: float(N3.expit(N3.index_logit(N3.features_of(I)))[0])        # noqa: E731
    assert p(POLAR) > 0.004                                                     # a 0.5 deg cell, six hours: this is a thundery airmass
    assert p(HIGH) < 1e-4 and p(FRONT) < p(POLAR) / 10


def test_index_file_says_what_it_is():
    j = json.loads(N3.INDEX_FILE.read_text())
    assert set(j['names']) <= set(N3.NAMES_ALL) and len(j['nets']) >= 1 and j['test_each_season_unseen']['Nov-Mar']['auc'] > 0.93
    for n in j['nets']:
        assert np.shape(n['W'][0]) == (len(j['names']), len(n['b'][0])) and len(n['lo']) == len(j['names'])


# ── the UKV's lightning ────────────────────────────────────────────────────────
def test_a_struck_cell_lands_in_the_right_place():
    from pyproj import Transformer
    lon, lat = -1.9, 52.48                                                      # Birmingham
    x, y = Transformer.from_crs('EPSG:4326', '+proj=laea +lat_0=54.9 +lon_0=-2.5 +a=6378137 +b=6356752.31414036 +units=m', always_xy=True).transform(lon, lat)
    a = np.zeros((970, 1042), np.float32)
    a[int(round((y + 1036000) / 2000)), int(round((x + 1158000) / 2000))] = 1.0
    b = UF.to_blocks(a, 1e-9)
    assert b.sum() == pytest.approx(1 / 16, rel=0.35)
    g = UF.to_grid(UF.spread([b], 20), -230000, 0, 2000, (625, 465))
    j, i = np.unravel_index(g.argmax(), g.shape)
    e, n = Transformer.from_crs('EPSG:4326', 'EPSG:27700', always_xy=True).transform(lon, lat)
    assert np.hypot(-230000 + 2000 * (i + .5) - e, 2000 * (j + .5) - n) < 9000


def test_runs_are_pooled_and_a_missing_run_is_left_out():
    a, z = np.zeros((UF.NY, UF.NX), np.float32), np.zeros((UF.NY, UF.NX), np.float32)
    a[80, 60] = 1.0
    both, one = UF.spread([a, z], 40), UF.spread([a, None], 40)
    assert both.max() == pytest.approx(one.max() / 2, rel=1e-5)
    assert UF.spread([None, None], 40) is None
    assert UF.spread([a, z], 40, half_h=3).max() == pytest.approx(one.max() / 1.5, rel=1e-5)


def test_lagged_runs_are_the_ones_that_were_out():
    L = UF.Lagged(datetime(2026, 12, 19, 15, tzinfo=timezone.utc))
    assert [r.hour for r in L.runs] == [12, 9, 6, 3, 0]
    L = UF.Lagged(datetime(2026, 7, 1, 2, tzinfo=timezone.utc))                 # 03:00 summer time
    assert L.runs[0] == datetime(2026, 6, 30, 21, tzinfo=timezone.utc)


def test_the_window_covers_ninety_minutes_each_side(monkeypatch):
    L = UF.Lagged(datetime(2026, 12, 19, 15, tzinfo=timezone.utc), runs=1)
    asked = []
    monkeypatch.setattr(L, 'hour', lambda kind, run, lead: asked.append(lead) or np.full((UF.NY, UF.NX), float(lead), np.float32))
    a = L.at('flash', datetime(2026, 12, 19, 21, tzinfo=timezone.utc))[0]       # T+9
    assert sorted(asked) == [8, 9, 10, 11] and a[0, 0] == pytest.approx((8 * .5 + 9 + 10 + 11 * .5) / 3)
    monkeypatch.setattr(L, 'hour', lambda kind, run, lead: None if lead > 54 else np.zeros((UF.NY, UF.NX), np.float32))
    assert L.at('flash', L.runs[0] + timedelta(hours=57))[0] is None


# ── the equation ───────────────────────────────────────────────────────────────
def grid_stub(ny=30, nx=40):
    class G:
        x0, y0, dx, shape = 200000.0, 200000.0, 2000.0, (ny, nx)
    return G


def fields(ny=30, nx=40, low=0.01, v5=0.05):
    return {'p_lowcape': np.full((ny, nx), low, np.float32), 'p_thunder': np.full((ny, nx), v5, np.float32), 'mu_cape': np.full((ny, nx), 150.0, np.float32),
            'p_hail': np.full((ny, nx), v5 / 2, np.float32), 'p_severe': np.full((ny, nx), v5 / 4, np.float32)}


@pytest.fixture
def spec(monkeypatch):
    monkeypatch.setattr(N3, 'combine_spec', lambda: SPEC)


def shares(v):
    a = np.full((UF.NY, UF.NX), v, np.float32)
    return lambda kind: [a, a, None, None, None]


def test_more_of_either_signal_means_more_chance(spec):
    p = lambda low, fl: float(N3.apply(fields(low=low), 12, shares(fl), grid_stub())[0]['p_thunder'].mean())         # noqa: E731
    assert p(0.001, 0) < p(0.01, 0) < p(0.05, 0)
    assert p(0.01, 0) < p(0.01, 0.01) < p(0.01, 0.1) < 1


def test_the_colder_it_is_aloft_the_less_the_ukvs_lightning_counts(spec):
    def p(t500, fl, low=0.05, lead=12):
        f0 = fields(low=low)
        f0['t500'] = np.full_like(f0['p_thunder'], t500)
        return float(N3.apply(f0, lead, shares(fl), grid_stub())[0]['p_thunder'].mean())
    assert p(-20, 0) < p(-20, 0.1) and p(-42, 0) == pytest.approx(p(-42, 0.1), rel=1e-3)      # cold: its flashes change nothing
    assert p(-20, 0) < p(-33, 0) < p(-42, 0)                                                   # and its silence holds nothing back
    assert p(-25, 0.05) == pytest.approx(p(-10, 0.05), rel=1e-5)                               # as before in milder air
    plain = float(N3.apply(fields(low=0.05), 12, shares(0.05), grid_stub())[0]['p_thunder'].mean())
    assert plain == pytest.approx(p(-20, 0.05), rel=1e-5)                                      # a frame without the field: as in milder air
    beyond = [float(N3.apply(dict(fields(), t500=np.full_like(fields()['p_thunder'], t)), 60, lambda kind: [None] * 5, grid_stub())[0]['p_thunder'].mean()) for t in (-42, -15)]
    assert beyond[0] == pytest.approx(beyond[1], rel=1e-5)                                     # with no UKV there is nothing to fade


def test_chances_stay_bounded_nested_and_say_how_they_were_made(spec):
    f0 = fields(low=0.3, v5=0.4)
    f0['p_thunder'][0, 0] = np.nan
    out, how = N3.apply(f0, 30, shares(0.2), grid_stub())
    p = out['p_thunder']
    assert np.isfinite(p).all() and p.min() >= 0 and p.max() <= 1 and p[0, 0] == 0
    assert (out['p_hail'] <= p + 1e-6).all() and out['p_hail'][5, 5] == pytest.approx(p[5, 5] / 2, rel=1e-3)
    assert (out['p_lightning'] <= p + 1e-6).all()
    assert how['ukv_lightning_runs'] == 2 and out['p_thunder_uncal'][5, 5] == pytest.approx(0.4)
    assert {'ukv_flash_share', 'ukv_flash_wide'} <= set(out)


def air(ny=30, nx=40, **k):
    """A frame with the ingredients a storm's dangers are read from: showers in cold Atlantic air, unless said otherwise."""
    v = dict(mu_cape=200, ml_cape=120, dcape=150, shear_0_1km=6, shear_0_6km=20, srh_0_1km=60, srh_0_3km=90, lapse_700_500=7, freezing_level=800, ml_lcl_z=600,
             u10=10, v10=0, steer_u=20, steer_v=0)
    v.update(k)
    f = fields(ny, nx, v5=0.4)
    f.update({n: np.full((ny, nx), x, np.float32) for n, x in v.items()})
    f.update({n: np.full((ny, nx), 0.4, np.float32) for n in N3.HAZARDS})                      # V5: every storm brings everything
    return f


def test_what_a_storm_brings_depends_on_the_air_it_grows_in(spec):
    def share(k, **a):
        out, _ = N3.apply(air(**a), 12, shares(0.2), grid_stub())
        assert (out[k] <= out['p_thunder'] + 1e-6).all()
        return float(out[k][5, 5] / out['p_thunder'][5, 5])
    assert share('p_hail') < 0.01 and share('p_hail_sig') < 1e-3                               # no large hail from winter showers, however strong the shear
    assert share('p_hail', shear_0_6km=45) < 0.03
    polar = dict(mu_cape=466, shear_0_6km=38, lapse_700_500=8.1)                               # Christmas Day 2026 off western Scotland: very unstable, yet it froze at 940 m
    assert share('p_hail', **polar, freezing_level=940) < 0.04 < 0.15 < share('p_hail', **polar, freezing_level=2400)
    plume = dict(mu_cape=2000, ml_cape=1200, dcape=900, shear_0_6km=22, srh_0_3km=220, srh_0_1km=120, lapse_700_500=7.4, freezing_level=3600, ml_lcl_z=1100, steer_u=18)
    assert 0.3 < share('p_hail', **plume) < 0.7 and share('p_hail_sig', **plume) < share('p_hail', **plume) / 3
    assert share('p_wind_damaging', steer_u=34, u10=16) > 5 * share('p_wind_damaging') > 0      # a gale aloft brings gusts down
    assert share('p_tornado_env') < 0.05 < share('p_tornado_env', **plume)
    out, _ = N3.apply(air(**plume), 12, shares(0.2), grid_stub())
    assert (out['p_severe'] >= np.maximum(out['p_hail'], out['p_wind_damaging']) - 1e-6).all() and (out['p_severe'] <= out['p_thunder'] + 1e-6).all()
    assert out['p_heavy_rain'][5, 5] == pytest.approx(out['p_thunder'][5, 5], rel=1e-3)        # V5's own share of heavy rain is kept


def test_beyond_the_ukv_the_equation_uses_its_other_half(spec):
    a, how = N3.apply(fields(), 60, lambda kind: [None] * 5, grid_stub())
    assert how['ukv_lightning_runs'] == 0 and 'ukv_flash_share' not in a
    S = N3.signals(SPEC, lead_h=60, low=np.full((2, 2), N3.logit(np.float32(0.01), 1e-6)), v5=np.full((2, 2), 0.05), flash=None)
    assert float(S['nouk'].min()) == 1.0 and a['p_thunder'][3, 3] == pytest.approx(float(N3.thunder(S, SPEC)[0, 0]), rel=1e-4)


def test_without_the_fitted_files_nothing_is_changed(monkeypatch):
    monkeypatch.setattr(N3, 'combine_spec', lambda: None)
    f0 = fields()
    out, how = N3.apply(f0, 12, None, grid_stub())
    assert how is None and out is f0


def test_shipped_equation_is_sane():
    s = json.loads(N3.COMBINE_FILE.read_text())
    assert s['era'] == CAL_ERA and s['main']['coef']['low'] > 0.3
    assert s['main']['coef']['flash20warm'] >= 0 and s['main']['coef']['flash80warm'] > 0 and s['main']['coef']['low*cold'] > 0
    assert 'ukv' not in s                                                                      # Hyper-Short goes by the same numbers: one meaning everywhere
    p = np.linspace(0.001, 0.95, 60).astype(np.float32)
    near = N3.lightning_10km(p, s)
    assert (np.diff(near) > 0).all() and (near < p).all() and near[0] < 0.2 * p[0] and near[-1] > 0.5 * p[-1]
    assert s['target'] == {'km': 40, 'near_km': 10, 'minutes': 90}
    quiet = N3.signals(s, lead_h=24, low=np.full((1, 1), -11.0), v5=np.zeros((1, 1)), cape=np.zeros((1, 1)), flash={k: np.zeros((1, 1)) for k in s['sigmas_km']['flash']})
    busy = N3.signals(s, lead_h=24, low=np.full((1, 1), -2.5), v5=np.full((1, 1), 0.3), cape=np.full((1, 1), 500.0), flash={k: np.full((1, 1), 0.05) for k in s['sigmas_km']['flash']})
    assert float(N3.thunder(quiet, s)[0, 0]) < 0.002 and 0.4 < float(N3.thunder(busy, s)[0, 0]) < 0.9


def test_a_winter_shower_the_ukv_gives_no_lightning_still_shows_a_risk():
    """22-23 December 2026: 315 strikes off western Scotland, no lightning at all in the UKV, and a map that peaked at 2 %."""
    s = json.loads(N3.COMBINE_FILE.read_text())
    none = {k: np.zeros((1, 1)) for k in s['sigmas_km']['flash']}
    p = lambda low: float(N3.thunder(N3.signals(s, lead_h=9, low=N3.logit(np.full((1, 1), low)), v5=np.full((1, 1), 0.01), cape=np.full((1, 1), 130.0), flash=none, t500=np.full((1, 1), -24.0)), s)[0, 0])        # noqa: E731
    assert p(0.002) < 0.02 < 0.05 < p(0.03) < p(0.1) and p(0.1) > 0.1


def test_the_top_of_the_equation_is_held_back():
    x = np.array([-3.0, -1.5, -0.5, 1.0])
    assert N3.settle(x, None) is x and np.allclose(N3.settle(x, {'from': -1.5, 'slope': 0.6}), [-3.0, -1.5, -0.9, 0.0])


def test_the_models_own_spread_makes_the_confidence(spec):
    f0 = fields(low=0.05)
    a = f0['p_lowcape']
    apart, _ = N3.apply(f0, 12, shares(0.0), grid_stub(), each={'x': (a * 0 + 0.001, a * 0 + 0.01), 'y': (a * 0 + 0.3, a * 0 + 0.5)})
    alike, _ = N3.apply(f0, 12, shares(0.0), grid_stub(), each={'x': (a, a), 'y': (a, a)})
    assert float(alike['uncertainty'].max()) < 1e-6 and float(alike['confidence'].min()) == pytest.approx(1 - 0.003 * 12, abs=1e-5)
    assert float(apart['uncertainty'].min()) > 0.02 and float(apart['confidence'].max()) < float(alike['confidence'].min())
    lone, _ = N3.apply(dict(f0, confidence=a * 0 + 0.7), 12, shares(0.0), grid_stub())
    assert 'uncertainty' not in lone and float(lone['confidence'].min()) == pytest.approx(0.7)


def test_any_hail_follows_the_ukv_in_the_cold_months_only():
    g, on = grid_stub(), lambda v: (lambda kind: [np.full((UF.NY, UF.NX), v, np.float32), None])
    jan, jul = datetime(2027, 1, 5, 12, tzinfo=timezone.utc), datetime(2027, 7, 5, 12, tzinfo=timezone.utc)
    p = lambda v: float(N3.any_hail(on(v), jan, g).mean())                     # noqa: E731
    assert p(0.0) < 0.0005 < p(0.05) < p(0.5) and 0.03 < p(0.5) < 0.12
    assert N3.any_hail(on(0.5), jul, g) is None and N3.any_hail(lambda kind: [None, None], jan, g) is None


# ── the nightly learning ───────────────────────────────────────────────────────
def _world(tmp, monkeypatch, shift, days=30):
    """`days` of stored cells from a world whose true equation is the shipped one plus `shift` on the constant."""
    from nova import nova3_learn as NL
    monkeypatch.setattr(NL, 'PAIRS', tmp / 'pairs')
    monkeypatch.setattr(NL, 'THIN', 1)
    monkeypatch.setattr(N3, 'LIVE_FILE', tmp / 'nova3_combine.json')
    monkeypatch.setattr(N3, 'shipped_spec', lambda: SPEC)
    monkeypatch.setattr(N3, 'combine_spec', lambda: SPEC)
    rng = np.random.default_rng(1)
    today = datetime.now(timezone.utc).date()
    for d in range(days):
        rows = []
        for lead in (12, 36, 72):
            n = (150, 200)
            low = np.exp(rng.normal(-3.2 + rng.normal(0, 1.2), 1.0, n)).clip(1e-6, .5).astype(np.float32)
            f20 = (rng.random(n) < .1) * rng.random(n) * .1 if lead < 54 else None
            g = {'p_lowcape': low, 'p_thunder_uncal': (low * 3).clip(0, .9), 'mu_cape': np.full(n, 100.0), 't500': rng.uniform(-45, -10, n).astype(np.float32), 'ukv_flash_share': f20, 'ukv_flash_wide': None if f20 is None else f20 / 3}
            S = N3.signals(SPEC, lead_h=lead, low=N3.logit(low, 1e-6), v5=g['p_thunder_uncal'], cape=g['mu_cape'],
                           flash=None if f20 is None else {20: g['ukv_flash_share'], 80: g['ukv_flash_wide']}, t500=g['t500'])
            truth = N3.expit(N3.settle(N3.equation(S, SPEC['main']) + shift, SPEC['main']['top']))
            rows.append(NL.sample(g.get, lead, rng.random(n) < truth, rng))
        NL.store((today - timedelta(days=d + 1)).isoformat(), rows)
    return NL


def test_learning_corrects_an_equation_that_forecasts_too_much(tmp_path, monkeypatch):
    NL = _world(tmp_path, monkeypatch, shift=-1.0)
    r = NL.refit()
    assert r['applied'] and r['loss_test_new'] < r['loss_test_in_force']
    new = json.loads((tmp_path / 'nova3_combine.json').read_text())
    x = {'low': 2.0, 'lead': 0.5, 'nouk': 0.0, 'cold': 0.0, 'flash20warm': 0.0, 'flash80warm': 0.0, 'v5': 2.0}
    at = lambda s: N3.equation({**x}, s['main'])                               # noqa: E731
    assert -1.4 < at(new) - at(SPEC) < -0.6
    assert new['main']['top'] == SPEC['main']['top'] and new['main']['within_10km'] == SPEC['main']['within_10km']


def test_learning_leaves_a_good_equation_alone(tmp_path, monkeypatch):
    NL = _world(tmp_path, monkeypatch, shift=0.0)
    r = NL.refit()
    assert not r['applied'] and not (tmp_path / 'nova3_combine.json').exists()


def test_learning_waits_for_enough_days(tmp_path, monkeypatch):
    NL = _world(tmp_path, monkeypatch, shift=-1.0, days=6)
    r = NL.refit()
    assert not r['applied'] and 'needs' in r['why_not_applied']


# ── runs published with gaps (GitHub jobs lost) ─────────────────────────────

def _route(monkeypatch, main=None, env=None, europe=None, busy=(), at=(15, 40)):
    """What the route would start at 15:40 on 22 Dec 2026, given the published notes and the jobs running (`busy`)."""
    import route_ci as R
    from datetime import datetime, timezone
    whole = {'nova-main': {'run_id': 'main-20261222T1500Z', 'status': 'published', 'engine': R.MAIN_ENGINE, 'frames': 33, 'expected': 33, 'tries': 1},
             'nova-ukvenv': {'cycle': '2026-12-22T12:00:00+00:00', 'engine': R.UKV_ENV_ENGINE, 'hours': R.ENV_HOURS, 'tries': 1},
             'nova-europe': {'run_id': 'europe-20261222T1500Z', 'status': 'published', 'engine': R.EUROPE_ENGINE, 'frames': 33, 'expected': 33, 'tries': 1,
                             'uk': 'main-20261222T1500Z'},
             'nova-mainh': {'run_id': 'mainh-20261222T1500Z', 'engine': R.HOURLY_ENGINE, 'base': 'main-20261222T1500Z'},
             'nova-europeh': {'run_id': 'europeh-20261222T1500Z', 'engine': R.HOURLY_ENGINE, 'base': 'europe-20261222T1500Z'},
             'nova-hyper': {'run_id': 'hyper-20261222T1500Z'}, 'nova-state': {'day': '2026-12-21'}}
    whole['nova-main'].update(main or {})
    whole['nova-ukvenv'].update(env or {})
    whole['nova-europe'].update(europe or {})
    notes = {t: {k: v for k, v in n.items() if v is not None} for t, n in whole.items()}
    monkeypatch.setattr(R, 'latest', lambda tag: notes[tag])
    monkeypatch.setattr(R, 'latest_ukv_cycle', lambda now, reach_h=27: datetime(2026, 12, 22, 12, tzinfo=timezone.utc))
    monkeypatch.setattr(R, 'in_progress', lambda prefix: prefix in busy)
    monkeypatch.setattr(R, 'newest_radar', lambda now: datetime(2026, 12, 22, 15, 0, tzinfo=timezone.utc))
    out = R.decide(datetime(2026, 12, 22, *at, tzinfo=timezone.utc))
    return out['main'], out['ukv_env'], out['hyper'], out['learning'], out['europe']


def test_route_leaves_finished_work_alone(monkeypatch):
    assert _route(monkeypatch) == ('false',) * 5


def test_europe_follows_the_uks_run(monkeypatch):
    before = {'run_id': 'europe-20261222T0900Z'}
    assert _route(monkeypatch, europe=before)[4] == 'true'                                 # the UK's is out: now Europe
    assert _route(monkeypatch, europe=before, busy=('europe',))[4] == 'false'              # already being made
    old = {'run_id': 'main-20261222T0900Z'}
    assert _route(monkeypatch, main=old, europe=before)[4] == 'false'                      # the UK's is still to come: Europe waits for it ...
    assert _route(monkeypatch, main=old, europe=before, busy=('main',))[4] == 'false'
    assert _route(monkeypatch, main=old, europe=before, busy=('main',), at=(16, 25))[4] == 'true'      # ... but not for ever
    assert _route(monkeypatch, europe={'frames': 28})[4] == 'true' and _route(monkeypatch, europe={'frames': 28, 'tries': 3})[4] == 'false'


def test_route_makes_a_run_with_gaps_again_but_not_for_ever(monkeypatch):
    assert _route(monkeypatch, main={'frames': 29, 'status': 'degraded'})[0] == 'true'
    assert _route(monkeypatch, main={'frames': 32})[0] == 'true'                          # one time missing: published, still redone
    assert _route(monkeypatch, main={'frames': 29, 'status': 'degraded', 'tries': 2})[0] == 'true'
    assert _route(monkeypatch, main={'frames': 29, 'status': 'degraded', 'tries': 3})[0] == 'false'
    # a note from before the count was kept: its status tells
    assert _route(monkeypatch, main={'frames': None, 'expected': None, 'tries': None, 'status': 'degraded'})[0] == 'true'
    assert _route(monkeypatch, main={'frames': None, 'expected': None, 'tries': None})[0] == 'false'


def test_route_does_the_same_for_the_ukv_half(monkeypatch):
    assert _route(monkeypatch, env={'hours': 23, 'tries': None})[1] == 'true'
    assert _route(monkeypatch, env={'hours': 23, 'tries': 3})[1] == 'false'
    assert _route(monkeypatch, env={'engine': 'nova3'})[1] == 'true'                      # another engine's: the whole cycle again


def _cloud(monkeypatch, tmp_path, published):
    """nova.cloud with a pretend GitHub: what is published, and what gets uploaded."""
    import json
    from nova import cloud
    sent = []
    monkeypatch.setattr(cloud, 'DATA', tmp_path)
    monkeypatch.setattr(cloud, 'CACHE', tmp_path / 'cache')
    monkeypatch.setattr(cloud, 'ensure_release', lambda *a: None)
    monkeypatch.setattr(cloud, 'assets', lambda tag: [])
    monkeypatch.setattr(cloud, 'prune', lambda tag: None)

    def download(tag, pattern, dest):
        if published is None or pattern != 'latest.json':
            return False
        dest.mkdir(parents=True, exist_ok=True)
        (dest / 'latest.json').write_text(json.dumps(published))
        return True
    monkeypatch.setattr(cloud, 'download', download)
    monkeypatch.setattr(cloud, 'upload', lambda tag, *files, required=True: sent.extend((f.name, f.read_text() if f.suffix == '.json' else None) for f in files))
    return cloud, sent


def _main_run(tmp_path, frames, engine='e2'):
    import json
    rd = tmp_path / 'main' / 'main-20261222T1500Z'
    rd.mkdir(parents=True, exist_ok=True)
    (rd / 'manifest.json').write_text('{}')
    (tmp_path / 'main' / 'latest.json').write_text(json.dumps({'run_id': rd.name, 'status': 'published', 'engine': engine, 'frames': frames, 'expected': 33}))


@pytest.mark.parametrize('before, frames, up, tries', [
    (None, 33, True, 1),                                                                  # the first run there is
    ({'run_id': 'main-20261222T0900Z', 'engine': 'e2', 'frames': 33}, 29, True, 1),       # a new cycle, gaps or not
    ({'run_id': 'main-20261222T1500Z', 'engine': 'e1', 'frames': 33}, 29, True, 1),       # the same cycle on a new engine
    ({'run_id': 'main-20261222T1500Z', 'engine': 'e2', 'frames': 29, 'tries': 1}, 33, True, 2),    # the gaps are filled
    ({'run_id': 'main-20261222T1500Z', 'engine': 'e2', 'frames': 29, 'tries': 1}, 27, False, 2),   # a poorer attempt
    ({'run_id': 'main-20261222T1500Z', 'engine': 'e2', 'frames': 29, 'tries': 2}, 29, False, 3),   # no better: the last attempt
    ({'run_id': 'main-20261222T1500Z', 'engine': 'e2', 'status': 'degraded'}, 31, True, 2),        # a note without the count
])
def test_a_poorer_attempt_never_replaces_a_fuller_run(monkeypatch, tmp_path, before, frames, up, tries):
    import json
    cloud, sent = _cloud(monkeypatch, tmp_path, before)
    _main_run(tmp_path, frames)
    cloud.publish('main')
    names = [n for n, _ in sent]
    assert ('main-20261222T1500Z.tar.gz' in names) == up
    note = json.loads(dict(sent)['latest.json'])
    assert note['tries'] == tries and names[-1] == 'latest.json'
    assert note.get('frames') == (frames if up else before['frames'])


@pytest.mark.parametrize('was, now, up', [(None, 'main-20261222T1500Z', True), ('main-20261222T0900Z', 'main-20261222T1500Z', True),
                                          ('main-20261222T1500Z', 'main-20261222T1500Z', False), (None, None, False)])
def test_europe_with_the_uk_run_inside_replaces_the_one_without(monkeypatch, tmp_path, was, now, up):
    import json
    cloud, sent = _cloud(monkeypatch, tmp_path, {'run_id': 'europe-20261222T1500Z', 'engine': 'e2', 'frames': 33, 'tries': 1, 'uk': was})
    d = tmp_path / 'europe' / 'europe-20261222T1500Z'
    d.mkdir(parents=True)
    (d / 'manifest.json').write_text('{}')
    (tmp_path / 'europe' / 'latest.json').write_text(json.dumps({'run_id': d.name, 'engine': 'e2', 'frames': 33, 'uk': now}))
    cloud.publish('europe')
    assert ('europe-20261222T1500Z.tar.gz' in [n for n, _ in sent]) == up
    note = json.loads(dict(sent)['latest.json'])
    assert note['tries'] == 2 and note['uk'] == (now if up else was)


def test_the_ukv_half_counts_the_hours_of_every_attempt(monkeypatch, tmp_path):
    import json
    import route_ci as R
    had = [f'20261222T{h:02d}00Z' for h in (15, 16, 17)]
    cloud, sent = _cloud(monkeypatch, tmp_path, {'cycle': '2026-12-22T09:00:00+00:00', 'engine': R.UKV_ENV_ENGINE, 'hours': 3, 'have': had, 'tries': 1})
    d = tmp_path / 'cache' / 'ukvenv' / '20261222T0900Z'
    d.mkdir(parents=True)
    for h in (17, 18):
        (d / f'20261222T{h}00Z.npz').write_bytes(b'x')
    cloud.publish_ukvenv('2026-12-22T09:00:00+00:00')
    note = json.loads(dict(sent)['latest.json'])
    assert note['hours'] == 4 and note['tries'] == 2 and note['have'] == had + ['20261222T1800Z']


def test_an_hour_made_by_another_engine_is_not_used(monkeypatch, tmp_path):
    from datetime import datetime, timezone
    from nova.hyper import v5env
    monkeypatch.setattr(v5env, 'CACHE', tmp_path)
    cyc, vt = datetime(2026, 12, 22, 9, tzinfo=timezone.utc), datetime(2026, 12, 22, 19, tzinfo=timezone.utc)
    p = v5env.path(cyc, vt)
    p.parent.mkdir(parents=True)
    a = np.ones((2, 2), np.float32)
    np.savez_compressed(p, p_thunder=a, engine=np.array(v5env.engine()))
    got = v5env.load(cyc, vt, compute_missing=False)
    assert list(got) == ['p_thunder'] and (got['p_thunder'] == 1).all()
    np.savez_compressed(p, p_thunder=a, engine=np.array('nova2'))
    assert v5env.load(cyc, vt, compute_missing=False) is None
    np.savez_compressed(p, p_thunder=a)                                                   # from before files said so
    assert v5env.load(cyc, vt, compute_missing=False) is None
