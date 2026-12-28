"""TCM NOVA Europe (nova/europe) and what it shares with the UK's run: the winds' turning, the humidity, DWD's addresses, a storm's
ingredients and where they meet, the ensembles, the whole days, and when a run is due.

    python -m pytest tools/tcm-nova/tests/test_europe.py -q
"""
import json
import sys
import tempfile
import zlib
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
UTC = timezone.utc


# ── the winds, the humidity and the files both runs read ─────────────────────
@pytest.mark.parametrize('name', ['gb2km', 'eu10km', 'wide10km', 'storm10km'])
def test_winds_are_turned_onto_the_map_the_right_way(name):
    from pyproj import Transformer
    from nova.config import GRIDS
    from nova.grid import Grid, earth_to_grid_wind
    g = Grid.get(name)
    lon, lat = g.lonlat
    to = Transformer.from_crs('EPSG:4326', GRIDS[name]['crs'], always_xy=True)
    ny, nx = g.shape
    for j, i in ((5, 5), (5, nx - 6), (ny // 2, nx // 2), (ny - 6, 5), (ny - 6, nx - 6)):
        lo, la = float(lon[j, i]), float(lat[j, i])
        x0, y0 = to.transform(lo, la)
        x1, y1 = to.transform(lo, la + 1e-3)                                        # a step towards the north pole
        want = 10 * np.array([x1 - x0, y1 - y0]) / np.hypot(x1 - x0, y1 - y0)
        u, v = earth_to_grid_wind(np.float32(0), np.float32(10), g.grid_convergence[j, i])
        assert np.allclose([u, v], want, atol=0.03), (name, la, lo, (float(u), float(v)), want)


def test_a_north_wind_between_359_and_1_degrees_stays_a_north_wind():
    from nova.sources import bearing
    halfway = lambda a: (a[0] + a[1]) / 2                                            # noqa: E731
    b = float(bearing(halfway, np.array([359.0, 1.0])))
    assert min(b, 360 - b) < 0.01
    assert abs(float(bearing(halfway, np.array([170.0, 190.0]))) - 180) < 0.01


def test_met_office_humidity_is_over_water_however_cold_it_is():
    from nova.sources import mo_vapour
    assert mo_vapour(np.array([1.0]), np.array([243.15]))[0] == pytest.approx(0.509, abs=0.01)      # over ice it would be 0.380
    assert mo_vapour(np.array([1.2]), np.array([273.15]))[0] == pytest.approx(6.112, abs=0.01)      # never more than full


def test_the_german_models_are_asked_for_at_their_address_since_december_2026():
    import nova.sources                                                              # noqa: F401  (first: the two import each other)
    from nova.sources_dwd import ICONEU, ICONEUEPS
    run = datetime(2026, 12, 22, 6, tzinfo=UTC)
    base = 'https://opendata.dwd.de/weather/nwp/v1/m'
    assert ICONEU().url(run, 3, 'T_2M') == f'{base}/{ICONEU().model}/p/T_2M/r/2026-12-22T06%3A00/s/PT003H00M.grib2'
    assert ICONEU().url(run, 48, 'T', 850) == f'{base}/{ICONEU().model}/p/T/lvt1/100/lv1/85000/r/2026-12-22T06%3A00/s/PT048H00M.grib2'
    assert '/e/' in ICONEUEPS().url(run, 6, 'TOT_PREC', member=7) and '/e/' not in ICONEU().url(run, 6, 'TOT_PREC')


# ── the ingredients of one column ────────────────────────────────────────────
def column(t_sfc=299.0, td_sfc=292.0, lapse=7.2, rh_up=45.0, wind=lambda z: (0.0, 0.0), rain=1.0):
    """Air that cools `lapse` K a km up to the tropopause, moist near the ground. -> the ingredients by name."""
    from nova.europe import ingredients as I
    p = np.asarray(I.LEV, float)
    z = lambda q: 44330.0 * (1 - (q / 1013.0) ** 0.1903)                              # noqa: E731
    T = np.maximum(t_sfc - lapse * z(p) / 1000, 216.0)
    e = 6.112 * np.exp(17.67 * (td_sfc - 273.15) / (td_sfc - 29.65))
    es = 6.112 * np.exp(17.67 * (T - 273.15) / (T - 29.65))
    rh = np.where(p >= 850, np.minimum(100 * e * (p / 1013) / es, 98), rh_up)
    U, V = np.array([wind(z(float(q))) for q in I.WLEV]).T
    one = lambda a: np.asarray(a, np.float32).reshape(-1, 1)                          # noqa: E731
    f = lambda a: np.full(1, a, np.float32)                                           # noqa: E731
    u0, v0 = wind(10.0)
    out = I.columns(one(T), one(rh), one(U), one(V), f(1013), f(t_sfc), f(td_sfc), f(t_sfc + 1), f(u0), f(v0), f(rain))
    return dict(zip(I.NAMES, out[:, 0].astype(float)))


def test_warm_moist_air_under_cold_air_is_unstable_and_a_winter_high_is_not():
    hot, cold = column(), column(t_sfc=272.0, td_sfc=268.0, lapse=3.5, rh_up=20.0)
    assert 1200 < hot['mu_cape'] < 4500 and hot['li'] < -3 and hot['el_z'] > 8000 and hot['cape_cold'] > 100
    assert cold['mu_cape'] < 1 and cold['li'] > 3 and cold['cape_cold'] == 0
    assert hot['r_ml'] == pytest.approx(12.5, abs=2.5) and cold['r_ml'] < 3


def test_more_moisture_or_colder_air_aloft_means_more_energy():
    a = column()['mu_cape']
    assert column(td_sfc=294.0)['mu_cape'] > a + 200 and column(td_sfc=288.0)['mu_cape'] < a - 200
    assert column(lapse=7.8)['mu_cape'] > a + 200


def test_wind_shear_and_turning_with_height():
    straight = column(wind=lambda z: (min(z, 6000) / 6000 * 30, 0.0))
    assert straight['shear_06'] == pytest.approx(29, abs=1.5) and straight['shear_01'] == pytest.approx(5, abs=1)

    def veering(z):                                                                   # from the south-east near the ground to the west aloft
        a = np.radians(135 + 135 * min(z, 3000) / 3000)
        s = 10 + 15 * min(z, 6000) / 6000
        return -s * np.sin(a), -s * np.cos(a)
    turn = column(wind=veering)
    back = column(wind=lambda z: (-veering(z)[0], veering(z)[1]))
    assert turn['srh_03'] > 100 and back['srh_03'] < turn['srh_03'] - 100


def test_where_hail_and_snow_begin_to_melt():
    """Rain that falls through dry air chills it, so ice lasts further down than the freezing level: to where the wet bulb is at freezing."""
    from nova.europe import ingredients as I
    p = np.asarray(I.LEV, np.float32)
    z = 44330.0 * (1 - (p / 1013.0) ** 0.1903)
    T = (285.0 - 6.5 * z / 1000).reshape(-1, 1).astype(np.float32)                    # freezing at 1.82 km
    f = lambda a: np.full(1, a, np.float32)                                           # noqa: E731
    at = lambda rh, t2=285.0: float(I.wet_bulb_zero(T, np.full_like(T, rh), f(1013.0), f(t2), f(t2 - (100 - rh) / 5))[0])      # noqa: E731
    assert at(99.0) == pytest.approx(1820, abs=60)                                    # full air: nothing left to evaporate
    assert 350 < at(99.0) - at(50.0) < 900                                            # half full: some 3 C colder when wet
    assert I.wet_bulb_zero(T - 20, np.full_like(T, 80), f(1013.0), f(265.0), f(263.0))[0] == 0
    assert np.isnan(I.wet_bulb_zero(T * np.nan, T, f(1013.0), f(285.0), f(280.0))[0])


def test_columns_without_air_stay_empty():
    from nova.europe import ingredients as I
    n = np.full((len(I.LEV), 2), np.nan, np.float32)
    w = np.full((len(I.WLEV), 2), np.nan, np.float32)
    o = np.full(2, np.nan, np.float32)
    assert np.isnan(I.columns(n, n, w, w, o, o, o, o, o, o, o)[I.NAMES.index('mu_cape')]).all()


# ── where they meet ──────────────────────────────────────────────────────────
def maps(ny=40, nx=50, dx=10e3, **k):
    y, x = np.mgrid[0:ny, 0:nx].astype(np.float32) * dx
    z = np.zeros((ny, nx), np.float32)
    m = {n: z for n in ('u10', 'v10', 'u850', 'v850', 'u500', 'v500', 'u300', 'v300')}
    m |= {'t850': z + 280, 't500': z + 255, 'r850': z + 0.006, 'r2': z + 0.008, 'mslp': z + 1000, 'f': z + 1.1e-4}
    return m, x, y


def test_winds_that_meet_fronts_and_hills():
    from nova.europe import fields as F
    m, x, y = maps()
    m |= {'u10': 10 - 2e-5 * x, 'u850': 0 * x + 12, 't850': 280 + 4e-5 * x}
    gx = np.full(x.shape, 0.01, np.float32)
    d = dict(zip(F.DYN, F.dynamics(m, gx, 0 * gx, 10e3, 10e3, k=2)))
    mid = (20, 25)
    assert d['conv10'][mid] == pytest.approx(2.0, abs=0.02)                          # 2 in 100,000 a second
    assert d['mfc'][mid] == pytest.approx(16.0, abs=0.3)                             # times 8 g/kg
    assert d['tadv850'][mid] == pytest.approx(-12 * 4e-5 * 86400, rel=0.01)          # a west wind out of the colder side
    assert d['front'][mid] > 4 * 1.0                                                 # 4 K per 100 km and more: moist air counts for more
    u = 0.5 * (10 - 2e-5 * x[mid] + 12)
    assert d['upslope'][mid] == pytest.approx(u, rel=0.01)                           # cm/s on a slope of 1 in 100


def test_on_a_map_in_degrees_the_meridians_count():
    from nova.europe import fields as F
    m, x, y = maps()
    m |= {'v10': 0 * x + 10}
    assert abs(F.dynamics(m, 0 * x, 0 * x, 1e4, 1e4)[0]).max() < 1e-6
    lat = np.radians(60.0)
    got = F.dynamics(m | {'tan': np.tan(lat) / 6371e3 + 0 * x}, 0 * x, 0 * x, 1e4, 1e4)[0]
    assert got[20, 25] == pytest.approx(10 * np.tan(lat) / 6371e3 * 1e5, rel=1e-3)   # a south wind is squeezed towards the pole


def test_the_sun_and_the_usual_lightning_of_a_place():
    from nova.europe import fields as F
    from nova.europe import storm as S
    s = F.sun(np.array([52.0]), np.array([0.0]), datetime(2026, 6, 21, 12, tzinfo=UTC))
    assert s[0][0] == pytest.approx(np.cos(np.radians(52 - 23.44)), abs=0.01) and s[1][0] >= s[0][0]
    a, b = S.usual(datetime(2026, 12, 31, 12), '_freq'), S.usual(datetime(2026, 1, 1, 12), '_freq')
    assert np.nanmax(np.abs(a - b)) < 0.02                                           # the year joins up
    g = S.ground()
    at = lambda la, lo: np.unravel_index(np.argmin((g['lat'] - la) ** 2 + (g['lon'] - lo) ** 2), g['lat'].shape)      # noqa: E731
    july, january = S.usual(datetime(2026, 7, 15), '_freq'), S.usual(datetime(2026, 1, 15), '_freq')
    assert july[at(46.0, 11.5)] > 5 * january[at(46.0, 11.5)]                        # the Alps in summer
    assert january[at(39.0, 19.5)] > january[at(52.0, 20.0)] * 3                     # the Ionian Sea in winter, not Poland
    assert july[at(46.0, 11.5)] > 3 * july[at(62.0, -25.0)]
    august = S.usual(datetime(2026, 8, 15), '_freq')
    assert august[at(14.0, 0.0)] > 10 * max(january[at(14.0, 0.0)], .002)            # the rains of the Sahel
    assert np.isfinite(january).all()                                                # out over the Atlantic too


def test_the_ground_is_where_it_should_be():
    from nova.europe import storm as S
    g = S.ground()
    at = lambda la, lo: np.unravel_index(np.argmin((g['lat'] - la) ** 2 + (g['lon'] - lo) ** 2), g['lat'].shape)      # noqa: E731
    assert g['h'][at(46.5, 9.5)] > 1200 and g['h'][at(52.3, 5.0)] < 60 and g['h'][at(40.3, -3.7)] > 450
    assert g['land'][at(48.5, 10.0)] > 0.95 and g['land'][at(56.0, 3.0)] < 0.05
    assert g['coast'][at(50.0, 20.0)] > 300 and g['coast'][at(58.0, -20.0)] < -300   # km, minus at sea
    assert g['h'][at(31.06, -7.9)] > 1500 and g['land'][at(25.0, 10.0)] > 0.95 and g['land'][at(38.0, -35.0)] < 0.05      # the High Atlas, the Sahara, the Atlantic
    assert g['land'][at(28.0, -40.0)] == 0 and g['coast'][at(28.0, -40.0)] < -1200 and g['h'][at(28.0, -40.0)] == 0                     # its middle
    assert g['h'][at(29.6, 57.0)] > 1500 and g['land'][at(20.0, 60.5)] < 0.05 and g['land'][at(72.0, -40.0)] > 0.95                      # Iran, the Arabian Sea, Greenland
    assert all(np.isfinite(g[k]).all() for k in ('h', 'rough', 'land', 'coast', 'rel', 'gx', 'gy'))


def test_the_new_map_holds_the_first_one_cell_for_cell():
    from nova.grid import Grid
    old, new = Grid.get('eu10km'), Grid.get('wide10km')
    assert np.allclose(new.lonlat[1][220:640, 170:680], old.lonlat[1]) and np.allclose(new.lonlat[0][220:640, 170:680], old.lonlat[0])
    box = Grid.get('storm10km')                                                      # and the one of 26 December 2026 that one
    assert np.allclose(box.lonlat[1][24:694, 240:920], new.lonlat[1]) and np.allclose(box.lonlat[0][24:694, 240:920], new.lonlat[0])


def test_the_map_holds_every_place_whose_lightning_the_site_shows():
    """26 December 2026, the user: "fix the model so it works over the central Atlantic as it shows lightning there, but no risk areas"."""
    import re
    from pyproj import Transformer
    from nova.europe import areas as AR
    from nova.europe import storm as S
    from nova.grid import Grid
    js = (ROOT.parents[1] / 'server/lightning/index.js').read_text(encoding='utf-8')
    s, n, w, e = (float(re.search(rf'storm: \{{[^}}]*\b{k}: (-?\d+)', js).group(1)) for k in 'snwe')
    assert (s, n, w, e) == tuple(AR.BOX[k] for k in ('south', 'north', 'west', 'east'))
    g = Grid.get(S.GRID)
    on, lon, lat = AR.reach(g), *g.lonlat
    lo, la = np.meshgrid(np.linspace(w, e, 400), np.linspace(s, n, 300))
    x, y = Transformer.from_crs('EPSG:4326', g.crs, always_xy=True).transform(lo, la)
    i, j = np.floor((y - g.y0) / g.dx).astype(int), np.floor((x - g.x0) / g.dx).astype(int)
    assert i.min() >= 0 and j.min() >= 0 and i.max() < g.ny and j.max() < g.nx and on[i, j].all()
    edge = np.concatenate([lo[[0, -1]].ravel(), lo[:, [0, -1]].ravel()]), np.concatenate([la[[0, -1]].ravel(), la[:, [0, -1]].ravel()])
    x, y = Transformer.from_crs('EPSG:4326', g.crs, always_xy=True).transform(*edge)
    assert min(x.min() - g.x0, y.min() - g.y0, g.x0 + g.nx * g.dx - x.max()) > 95e3      # and a rim round it, but for the far north
    assert .62 < on.mean() < .72 and lat[on].min() > 11.9 and lat[on].max() < 76.1 and lon[on].min() > -51 and lon[on].max() < 67       # and little beyond
    assert (AR.reach(g, AR.AIR_KM) >= on).all() and AR.reach(g, AR.AIR_KM).mean() < .85


def test_the_corners_of_the_map_stay_empty(monkeypatch):
    from nova.europe import areas as AR
    from nova.europe import models as M
    from nova.europe import storm as S
    from nova.grid import Grid
    g = Grid.get(S.GRID)
    on, near = AR.reach(g), AR.reach(g, AR.AIR_KM)
    a = S.blank(np.ones(g.shape, np.float32))
    assert (np.isfinite(a) == on).all() and (S.blank(np.full(g.shape, 7, np.int8)) == 7 * on).all() and S.blank(np.ones(g.shape, np.int8)).dtype == np.int8
    assert all((np.isfinite(v) == on).all() for v in S.ground_maps().values())
    monkeypatch.setattr(M, 'standard', lambda *a: {'t2': np.full(g.shape, 280.0), 'T': np.full((2,) + g.shape, 250.0)})
    reader = type('R', (), {'frame': lambda *a: {'sfc': {}}})()
    f = M.Model('gfs', datetime(2026, 12, 26, 6, tzinfo=UTC), g, {}, reader).at(datetime(2026, 12, 26, 9, tzinfo=UTC))
    assert (np.isfinite(f['t2']) == near).all() and (np.isfinite(f['T'][1]) == near).all()


def test_each_area_of_the_map_has_its_own_highest_values(tmp_path, monkeypatch):
    from nova import store
    from nova.europe import areas as AR
    from nova.grid import Grid
    monkeypatch.setattr(store, 'DATA', tmp_path)
    where = AR.masks('storm10km')
    lon, lat = Grid.get('storm10km').lonlat
    assert set(where) == {'europe', 'nafrica'} and AR.masks('gb2km') == {}
    for name, la, lo, at in (('europe', 60, 10, True), ('europe', 33, 10, False), ('nafrica', 20, 10, True), ('nafrica', 45, 10, False), ('nafrica', 25, -35, False), ('europe', 45, -35, True),
                             ('europe', 36, 0, True), ('nafrica', 36, 0, True)):
        i = np.unravel_index(np.argmin((lat - la) ** 2 + (lon - lo) ** 2), lat.shape)
        assert where[name][i] == at, (name, la, lo)
    storm = np.where(lat < 20, 3000, np.where(lat > 50, 900, 100)).astype(np.float32)
    storm[lat > 70] = np.nan
    w = store.RunWriter('europe', datetime(2026, 12, 22, 9, tzinfo=UTC), {})
    w.areas = where
    w.frame(0, 'now', {'mu_cape': storm, 'lifted_index': -storm / 100, 'ingredients': (storm > 500).astype(np.int8), 'lpi': np.full(lat.shape, np.nan, np.float32)}, {'models': {}})
    f = w.manifest['frames'][0]
    assert f['stats']['mu_cape']['max'] == 3000 and f['areas'] == {
        'europe': {'mu_cape': 900.0, 'lifted_index': -9.0, 'ingredients': 1.0, 'lpi': None}, 'nafrica': {'mu_cape': 3000.0, 'lifted_index': -30.0, 'ingredients': 1.0, 'lpi': None}}
    w.abandon('only a test')


# ── the ensembles, the four ingredients, the calibration ─────────────────────
def numbers(ny=6, nx=7, seed=0):
    """Maps of the index's inputs, somewhere among those it learned from."""
    from nova.europe import index as IX
    s, r = IX.learned(), np.random.default_rng(seed)
    z = np.clip(r.normal(0, 1, (len(IX.NAMES), ny, nx)), -2.5, 2.5) * s['std'][:, None, None] + s['mean'][:, None, None]
    back = lambda a, n: np.square(np.clip(a, 0, None)) if n in IX.SQRT else np.clip(np.exp(a) - .02, 0, None) if n in IX.LOG else -np.square(np.clip(a, None, 0)) if n in IX.NEG else a      # noqa: E731
    return np.stack([back(a, n) for a, n in zip(z, IX.NAMES)]).astype(np.float32)


def test_the_trees_and_the_networks_say_what_they_learned():
    """The quick way (trees.py) against the plain one."""
    from nova.europe import index as IX
    s, X = IX.learned(), numbers()
    x = X.reshape(len(X), -1)
    want = np.full(x.shape[1], s['base'])
    for f, c, v in zip(s['F'], s['C'], s['V']):
        m = np.zeros(x.shape[1], int)
        for d in range(6):
            k = (1 << d) - 1 + m
            m = 2 * m + (x[f[k], np.arange(x.shape[1])] > c[k])
        want += v[m]
    Z = IX.even(x)
    nets = [np.tanh(Z.T @ n['W'] + n['b']) @ n['v'] + n['c'] for n in s['nets']]
    assert np.abs(Z).max() < 12 and np.allclose(IX.logit(X).ravel(), (2 * want + nets[0] + nets[1]) / 4, atol=2e-3)
    X[:, 2, 3] = np.nan                                                              # a column no model has stays empty, and touches no other
    got = IX.logit(X)
    assert np.isnan(got[2, 3]) and np.isfinite(got).sum() == got.size - 1


def test_an_ensembles_chance_is_the_mean_of_its_members():
    from nova.europe import index as IX
    X, sig = numbers(), lambda z: 1 / (1 + np.exp(-z))                                # noqa: E731
    i = [IX.NAMES.index(n) for n in IX.RAIN]
    n = IX.learned()['nets'][1]
    rain = np.random.default_rng(3).gamma(.4, 2.0, (5, len(i), X[0].size)).astype(np.float32)
    rain[1] = 0
    each = []
    for r in rain:
        Y = X.reshape(len(X), -1).copy()
        Y[i] = r
        each.append(sig(np.tanh(IX.even(Y).T @ n['W'] + n['b']) @ n['v'] + n['c']))
    m = IX.Members(X)
    assert np.allclose(m.chance([rain[:2], rain[2:]]).ravel(), np.mean(each, 0), atol=3e-4)
    gap = rain.copy()
    gap[3] = np.nan                                                                  # a member with no map is left out, not counted as dry
    assert np.allclose(m.chance([gap]).ravel(), np.mean([p for k, p in enumerate(each) if k != 3], 0), atol=3e-4)


def test_what_lies_round_about_is_read_from_half_degree_cells():
    from nova.europe import ingredients as I
    from nova.europe import storm as S
    g = S.ground()
    X = np.zeros((len(I.NAMES),) + g['lat'].shape, np.float32)
    X[I.NAMES.index('precip')] = 2.0
    X[I.NAMES.index('mu_cape')] = 400.0
    d = np.hypot((g['lat'] - 48) * 111, (g['lon'] - 10) * 111 * np.cos(np.radians(48)))
    X[I.NAMES.index('cape_cold')] = np.where(d < 60, 900.0, 0.0)                      # one storm-ready patch in southern Germany
    a, on = dict(zip(S.IX.AROUND, S.surroundings(X))), S.AR.reach(S.Grid.get(S.GRID))          # (the map's empty corners lie beyond the lattice these are read on)
    assert all(np.allclose(a[k][on], v) for k, v in (('rain3', 2), ('rain5', 2), ('rainx', 2), ('cape3', 20)))
    mid, far = np.unravel_index(d.argmin(), d.shape), np.unravel_index(np.abs(d - 400).argmin(), d.shape)
    assert a['coldx'][mid] == pytest.approx(30, abs=1) and 3 < a['cold3'][mid] < 25 and a['coldx'][far] == 0 == a['cold3'][far]
    X[:, :, :300] = np.nan                                                            # where a model does not reach it counts for nothing, not as dry
    assert np.nanmin(S.surroundings(X)[0]) == pytest.approx(2)


def test_the_german_models_fade_out_before_their_edge():
    from nova.europe import storm as S
    g = S.ground()
    at = lambda la, lo: np.unravel_index(np.argmin((g['lat'] - la) ** 2 + (g['lon'] - lo) ** 2), g['lat'].shape)      # noqa: E731
    w = S.share('icon_eu', 28.0)
    assert w[at(50, 10)] == 28 and w[at(20, 10)] == 0 == w[at(45, -30)] and 0 < w[at(30.8, 10)] < 28 and S.share('ifs', 26.0) == 26.0
    a, b = np.ones_like(w), np.where(w > 0, 3.0, np.nan)
    p = S.pooled({'ifs': a, 'icon_eu': b}, {'ifs': 26.0, 'icon_eu': w})
    assert np.isfinite(p).all() and np.abs(np.diff(p, axis=0)).max() < .1             # no edge where it ends


def test_icons_own_lightning_moves_the_chance_only_where_it_says_something_new():
    from nova.europe import index as IX
    from nova.europe import storm as S
    c = IX.spec()['lpi']
    p, usual = .2, float(np.exp(np.interp(np.log(.2 / .8), c['z'], c['x'])) - c['eps'])
    P = np.full(S.ground()['lat'].shape, p, np.float32)
    at = lambda lpi, h=12: S.flashing(P, np.full_like(P, lpi), h)                     # noqa: E731
    mid = (424, 580)
    assert at(usual)[mid] == pytest.approx(p, abs=.002) and at(20 * usual + 5)[mid] > p + .03 and at(0)[mid] < p - .02
    assert at(20 * usual + 5, 96)[mid] < at(20 * usual + 5, 6)[mid]                   # it says less from day to day
    assert (at(50.0)[S.ground()['_icon'] == 0] == np.float32(p)).all() and S.flashing(P, None, 12) is P


def test_the_same_air_means_more_lightning_in_some_places_than_in_others():
    from nova.europe import storm as S
    step = S.here()
    assert step.shape == S.ground()['lat'].shape and np.isfinite(step).all() and -2.5 < step.min() < 0 < step.max() < 2.5
    p = S.calibrated(np.full(step.shape, -1., np.float32), 24, {'sunmax': np.full(step.shape, .5, np.float32)})
    even = S.logit(p) - step
    assert np.ptp(even) < 2e-3 and (p > 0).all() and (p < 1).all()                    # nothing but the place's step tells two places apart
    assert max(np.abs(np.diff(step, axis=k)).max() for k in (0, 1)) < .25             # and it changes little from one cell to the next: no patches


def test_models_are_pooled_only_where_they_reach():
    from nova.europe import storm as S
    a, b = np.array([1.0, 1.0, np.nan]), np.array([3.0, np.nan, np.nan])
    got = S.pooled({'a': a, 'b': b}, {'a': 3, 'b': 1})
    assert got[0] == pytest.approx(1.5) and got[1] == 1 and np.isnan(got[2])


def test_the_four_ingredients_are_counted_one_by_one():
    from nova.europe import storm as S
    z = np.zeros((2, 2), np.float32)
    P = {'sunmax': z + 0.9}
    E = {'r_ml': z, 'cape_cold': z, 'shear_06': z}
    from nova.europe import fields as F
    still = dict({k: z for k in F.DYN}, conv10=z - 5)
    assert (S.present(E, still, P) == 0).all()
    assert (S.present({'r_ml': z + 14, 'cape_cold': z + 900, 'shear_06': z + 25}, dict(still, conv10=z + 12), P) == 15).all()
    assert (S.present(E, dict(still, upslope=z + 40), P) == S.LIFT).all()                       # a hill is lift enough


# ── a whole run ──────────────────────────────────────────────────────────────
def field(run, *path):
    raw = zlib.decompress(run.joinpath(*path).read_bytes())
    return np.frombuffer(raw, np.int8 if len(raw) == 756 * 1172 else np.float16).reshape(756, 1172)


def test_the_days_of_a_run_are_put_together(tmp_path, monkeypatch):
    from nova import store
    from nova.europe import run as R
    monkeypatch.setattr(store, 'DATA', tmp_path)
    init = datetime(2026, 12, 22, 9, tzinfo=UTC)
    monkeypatch.setattr(R.uk_run, '_runs', lambda: {})                               # no UK run to lay in
    d = tmp_path / 'europe' / 'europe-20261222T0900Z.partial'
    (d / 'frames').mkdir(parents=True)
    w = store.RunWriter.__new__(store.RunWriter)
    from nova.europe import areas as AR
    w.dir, w.manifest, w.areas = d, {'frames': [], 'fields': {}}, AR.masks('storm10km')
    one = np.ones((756, 1172), np.float32)
    for lead, p, rain, cin, bits in ((0, .1, 1.0, -5.0, 1), (3, .4, 2.0, -60.0, 7), (6, .2, 0.0, -20.0, 8), (9, .3, 4.0, -10.0, 3), (12, .05, 1.0, -1.0, 0), (15, .6, 1.0, 0.0, 15)):
        w.frame(lead * 60, (init + timedelta(hours=lead)).isoformat(),
                {'p_thunder': one * p, 'precip': one * rain, 'ml_cin': one * cin, 'p_usual': one * .02, 'ingredients': (one * bits).astype(np.int8)}, {'models': {}, 'ensembles': {}})
    out = R.finish(init, d, w.manifest['frames'], {}, {}, 0.0)
    m = json.loads((out / 'manifest.json').read_text())
    assert m['status'] == 'degraded' and m['frames_expected'] == 33 and 'maps made' in m['degraded_because'][0]
    assert [x['date'] for x in m['days']] == ['2026-12-22', '2026-12-23']
    day = m['days'][0]
    assert day['lead_min'] == [0, 180, 360, 540, 720] and day['dtypes']['ingredients'] == 'int8'
    at = lambda name: float(field(out, 'days', '2026-12-22', f'{name}.bin')[224, 440])                                 # noqa: E731
    from nova import chance as CH
    want = CH.together([np.float32(p) for p in (.1, .4, .2, .3, .05, .6)], (1.5, 3, 3, 3, 3, 1.5), m['chance']['day']['thunder'])      # midnight's hours are shared
    assert .7 < want < .8 and at('p_thunder') == pytest.approx(float(want), abs=.002)     # at any time of the day, not its likeliest three hours
    assert at('ml_cin') == pytest.approx(-60, abs=.5) and m['uk'] is None and m['chance']['km'] == 40
    assert at('precip_accum') == pytest.approx(3 * (1 + 2 + 0 + 4 + 1), abs=.05) and at('ingredients') == 7            # the time with the most of them
    assert at('x_usual') == pytest.approx(float(want) / .02, abs=.5)
    assert field(out, 'frames', '180', 'p_initiation.bin')[224, 440] == pytest.approx(.3, abs=.002) and field(out, 'frames', '360', 'p_initiation.bin')[224, 440] == 0
    assert np.isnan(field(out, 'frames', '180', 'precip_accum.bin')[-1, 0]) and np.isnan(field(out, 'days', '2026-12-22', 'precip_accum.bin')[-1, 0])      # off the map
    # the ground is kept once, and every time points to it
    assert (out / 'frames' / '0' / 'ground_height.bin').exists() and not (out / 'frames' / '180' / 'ground_height.bin').exists()
    assert {f['env_lead'] for f in m['frames']} == {0} and 'ground_height' in m['fields'] and 'coast_km' in day['fields']
    # each area of the map has its own values, of the times and of the days
    assert m['frames'][1]['areas']['europe']['p_thunder'] == m['frames'][1]['areas']['nafrica']['p_thunder'] == pytest.approx(.4)
    assert m['frames'][1]['areas']['europe']['p_initiation'] == pytest.approx(.3, abs=.001) and day['areas']['nafrica']['ml_cin'] == -60
    assert day['areas']['europe']['p_thunder'] == pytest.approx(day['stats']['p_thunder']['max'], abs=.001) and day['areas']['europe']['precip_accum'] == pytest.approx(24, abs=.05)
    assert json.loads((tmp_path / 'europe' / 'latest.json').read_text())['run_id'] == 'europe-20261222T0900Z'


def test_a_model_that_takes_too_long_is_left_out_of_that_time(monkeypatch):
    """The German server took five minutes for one time of its ensemble (28 December 2026, 03 UTC), and Europe's whole run waited."""
    import threading
    import time
    from nova.europe import run as ER
    init, gate, asked, used = datetime(2026, 12, 28, 3, tzinfo=timezone.utc), threading.Event(), [], {}
    keys = ('gfs', 'icon_eps', 'gefs')

    class Quick:
        def __init__(self, key, *a):
            self.errors = []

        def at(self, vt):
            return {'t2': np.zeros((2, 2), np.float32)}

        def run_for(self, vt):
            return init

    def members(key, reader, run, vt, grid):
        h = round((vt - init).total_seconds() / 3600)
        asked.append((key, h))
        if (key, h) == ('icon_eps', 3):
            gate.wait(30)
        if (key, h) == ('gefs', 6):                                  # by the next time but one it has come in
            gate.set()
            time.sleep(0.4)
        return np.zeros((2, 2, 2), np.float32)

    def frame(now, on, rain, vt, lead, w, we, st=None, init=None):
        used[lead] = sorted(rain)
        return None, 'no map in this test'
    for where, name, what in ((ER, 'FETCH_BUDGET_S', 0.6), (ER, 'choose_runs', lambda i: ({k: None for k in keys}, {k: init for k in keys}, {})), (ER, 'Model', Quick),
                              (ER, 'members', members), (ER.S, 'frame', frame), (ER.S, 'ground', lambda: None), (ER.SE, 'before', lambda *a: None)):
        monkeypatch.setattr(where, name, what)
    t0 = time.time()
    with tempfile.TemporaryDirectory() as d:
        _, _, errors, _ = ER.compute(init, [0, 3, 6, 9], Path(d))
    assert time.time() - t0 < 20
    assert errors == {'icon_eps': ['28 06Z: not in after 0.6 s: left out of this time', '28 09Z: still fetching an earlier one: left out of this time']}
    assert [h for k, h in asked if k == 'icon_eps'] == [0, 3, 9, 12] and [h for k, h in asked if k == 'gefs'] == [0, 3, 6, 9, 12]
    assert used == {0: ['gefs', 'icon_eps'], 3: ['gefs'], 6: ['gefs', 'icon_eps'], 9: ['gefs', 'icon_eps']}


def test_a_part_ends_without_what_nobody_waits_for():
    """A fetch left out goes on in a pool of its own; Python would see all of that through at the end."""
    import subprocess
    code = '''
import concurrent.futures as cf, sys, time
sys.path.insert(0, {tools!r})
from nova.io_aws import leave, spawn
def stuck():
    with cf.ThreadPoolExecutor(2) as ex:
        list(ex.map(time.sleep, [45] * 4))
spawn(stuck)
time.sleep(0.5)
print('written')
leave()
'''.format(tools=str(Path(__file__).resolve().parents[1]))
    out = subprocess.run([sys.executable, '-c', code], capture_output=True, text=True, timeout=40)
    assert out.stdout.split() == ['written'] and out.returncode == 0, out.stderr[-500:]


def test_the_maps_names_match_what_the_page_asks_for():
    """Every layer of the computers' page is a map the engine writes."""
    import re
    from nova.europe import run as R
    js = (ROOT.parents[1] / 'src/components/tcm/europeLayers.js').read_text(encoding='utf-8')
    asked = set(re.findall(r"'([a-z][a-z0-9_]+)'", js[js.index('EUROPE_LAYER_GROUPS'):js.index('export const INGREDIENTS')]))
    src = ''.join((ROOT / f).read_text(encoding='utf-8') for f in ('nova/europe/storm.py', 'nova/dangers.py'))
    made = {n for n in asked if re.search(rf"'{n}'", src)} | {'x_usual', 'precip_accum', 'p_initiation'}
    assert asked <= made, asked - made
    assert set(R.DAY_MIN) == set(re.findall(r"'([a-z0-9_]+)'", re.search(r'europe: \[([^\]]+)\] };', (ROOT.parents[1] / 'src/lib/stormLayers.js').read_text(encoding='utf-8')).group(1)))


# ── when a run is due ────────────────────────────────────────────────────────
@pytest.fixture
def route(monkeypatch):
    import route_ci as R
    now = datetime(2026, 12, 22, 9, 40, tzinfo=UTC)
    cyc = R.main_cycle(now)
    out = {'nova-main': {'run_id': f'main-{cyc:%Y%m%dT%H%MZ}', 'engine': R.MAIN_ENGINE, 'frames': 33, 'expected': 33}}
    busy = []
    monkeypatch.setattr(R, 'latest', lambda tag: out.get(tag, {}))
    monkeypatch.setattr(R, 'in_progress', lambda p: any(n.startswith(p) for n in busy))
    monkeypatch.setattr(R, 'latest_ukv_cycle', lambda *a, **k: None)
    monkeypatch.setattr(R, 'newest_radar', lambda *a: None)
    return R, now, cyc, out, busy


def test_europe_follows_the_uk_run_from_the_same_start(route):
    R, now, cyc, out, busy = route
    d = R.decide(now)
    assert d['europe'] == 'true' and d['europe_init'] == cyc.isoformat() == d['main_init']
    leads = [int(x) for c in json.loads(d['europe_chunks']) for x in c.split(',')]
    assert leads == list(range(0, 97, 3))                                            # every time once, neighbours together
    busy.append('main-chunk (0,17)')
    assert R.decide(now)['europe'] == 'false'                                        # the UK's run first
    busy[:] = ['europe-chunk (0,3,6)']
    assert R.decide(now)['europe'] == 'false'                                        # never twice at once
    busy.clear()
    out['nova-europe'] = {'run_id': f'europe-{cyc:%Y%m%dT%H%MZ}', 'engine': R.EUROPE_ENGINE, 'frames': 33, 'expected': 33, 'uk': out['nova-main']['run_id']}
    assert R.decide(now)['europe'] == 'false'
    out['nova-europe']['engine'] = 'an older one'
    assert R.decide(now)['europe'] == 'true'


def test_europe_is_made_again_once_the_uk_run_it_lacks_is_out(route):
    R, now, cyc, out, busy = route
    eu = out['nova-europe'] = {'run_id': f'europe-{cyc:%Y%m%dT%H%MZ}', 'engine': R.EUROPE_ENGINE, 'frames': 33, 'expected': 33, 'uk': None, 'tries': 1}
    assert R.decide(now)['europe'] == 'true'                                         # it went out without the UK's in it
    eu['uk'] = 'main-20261222T0300Z'
    assert R.decide(now)['europe'] == 'true'                                         # or with an older one
    eu['tries'] = R.TRIES
    assert R.decide(now)['europe'] == 'false'                                        # but not for ever
    eu.update(tries=1, uk=out['nova-main']['run_id'])
    assert R.decide(now)['europe'] == 'false'


def test_when_both_are_to_be_made_again_the_uk_run_is_still_first(route):
    """A new engine in the middle of a cycle (23 December 2026): Europe's started with the UK's, and went out a minute before it."""
    R, now, cyc, out, busy = route
    later = cyc + 2 * R.EUROPE_WAIT
    out['nova-main']['engine'] = 'an older one'
    out['nova-europe'] = {'run_id': f'europe-{cyc:%Y%m%dT%H%MZ}', 'engine': 'an older one', 'frames': 33, 'expected': 33}
    d = R.decide(later)
    assert d['main'] == 'true' and d['europe'] == 'false'
    busy.append('main-chunk (0,17)')
    d = R.decide(later)
    assert d['main'] == 'false' and d['europe'] == 'false'
    busy.clear()
    out['nova-main']['engine'] = R.MAIN_ENGINE
    d = R.decide(later)
    assert d['main'] == 'false' and d['europe'] == 'true'


def test_europe_does_not_wait_for_ever_for_the_uk_run(route):
    R, now, cyc, out, busy = route
    out['nova-main']['run_id'] = 'main-20261222T0300Z'
    busy.append('main-chunk (0,17)')
    assert R.decide(cyc + timedelta(minutes=30))['europe'] == 'false'
    assert R.decide(cyc + R.EUROPE_WAIT)['europe'] == 'true'
