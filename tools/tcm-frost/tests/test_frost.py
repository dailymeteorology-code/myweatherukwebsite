"""python -m pytest tools/tcm-frost/tests -q -p no:cacheprovider"""
import json
import os
import subprocess
import sys
import tempfile
import zlib
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
TOOLS = HERE.parents[1]
os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp())
sys.path[:0] = [str(TOOLS / 'tcm-frost'), str(TOOLS / 'tcm-nova'), str(TOOLS / 'modeldata')]
from frost import air as A  # noqa: E402
from frost import blend as B  # noqa: E402
from frost import config as C  # noqa: E402
from frost import nest  # noqa: E402
from frost import output as O  # noqa: E402
from frost import physics as F  # noqa: E402
from frost import publish, route  # noqa: E402
from frost.grid import Cells, isles  # noqa: E402
from frost.usual import Usual, UsualAir  # noqa: E402

UTC = timezone.utc
f32 = lambda a: np.ascontiguousarray(a, np.float32)                                     # noqa: E731


def period(p, own, t2, td2, t850, hours=3, D=None, W=None, tg=5.0, copies=5, rule='ifs', z=0.0, zc=0.0, sun=0.0, sea=0.0, isle=0.0):
    """One period of one single run through the kernel. -> its voices' depth, water and bytes, the sums, the rule."""
    n = len(p)
    full = lambda v: f32(np.broadcast_to(np.asarray(v, np.float32), n))                 # noqa: E731
    D = np.zeros((copies, n), np.float32) if D is None else D
    W = np.zeros((copies, n), np.float32) if W is None else W
    fresh, settled, lying = (np.zeros((copies, n), np.uint8) for _ in range(3))
    sums, q, w = np.zeros((len(F.SUMS), n), np.float32), np.zeros(n, np.float32), np.zeros(n, np.float32)
    u, light, warmth = F.voices(1, copies)
    F.step(full(p)[None], full(own)[None], full(t2)[None], full(td2)[None], full(t850)[None], full(z), full(zc), full(sea), full(isle), *F.rule(rule), rule == 'ukv',
           float(hours), full(sun), u, light, warmth, copies, C.CHANCE_CM, D, W, full(tg), fresh, settled, lying, sums, q, w, F.GROUND_ARRAY, F.ICE)
    return D, W, fresh, settled, lying, sums, q


# ── the snow itself ─────────────────────────────────────────────────────────────────────────────
def test_voices_say_what_the_rule_says():
    rng = np.random.default_rng(1)
    n = 4000
    t2 = rng.uniform(-3, 5, n)
    own = np.clip((1.5 - t2) / 3 + rng.normal(0, .2, n), 0, 1)
    p = rng.uniform(1, 8, n)
    _, _, fresh, _, _, sums, q = period(p, own, t2, t2 - 1, t2 - 8)
    deep = F.fluff(F.wet_bulb(t2, F.rh_from(t2, t2 - 1))) * F.voices(1, 5)[1][:, None]      # each voice's snow is as light as its own
    share = (F.period_table()[fresh] / deep).mean(0) / p
    mid = (q > .05) & (q < .95)
    assert mid.sum() > 500 and abs(share[mid].mean() - q[mid].mean()) < .03
    assert np.allclose(sums[F.SUMS.index('snow_mm')], sums[F.SUMS.index('wet')] * q, atol=1e-3)


def test_warm_is_rain_and_cold_is_snow():
    _, _, fresh, _, _, sums, q = period([5, 5, 5], [0, 1, .5], [9, -6, .6], [7, -7, .3], [2, -12, -4])
    assert q[0] < .02 and q[1] > .97 and .05 < q[2] < .95
    assert (fresh[:, 0] == 0).all() and (F.period_table()[fresh[:, 1]] > 1.5).all() and 4.5 < F.period_table()[fresh[:, 1]].mean() < 6.5
    c = sums[F.SUMS.index('chance')]
    assert c[0] < .01 and c[1] > .97 and c[0] < c[2] < c[1]


def test_snow_lies_settles_and_melts():
    D, W, fresh, settled, lying, _, _ = period([10], [1], [-7], [-8], [-14], tg=-1)
    new = F.period_table()[fresh].mean()
    assert 8 < new < 12 and F.period_table()[settled].mean() <= new
    was = D.mean()
    for _ in range(8):                                                      # a frosty day: it settles, its water stays
        D, W, *_ = period([0], [np.nan], [-7], [-9], [-14], D=D, W=W, tg=-1)
    assert .75 * was < D.mean() < was and abs(W.mean() - 10) < .5
    for _ in range(16):                                                     # two mild days: gone
        D, W, _, _, lying, _, _ = period([1], [0], [8], [7], [2], D=D, W=W, tg=6)
    assert D.max() == 0 and lying.max() == 0


def test_the_hills_are_colder_than_the_model_thinks():
    _, _, _, _, _, sums, q = period([4, 4], [.1, .1], [3, 3], [2, 2], [-5, -5], z=np.array([100, 900]), zc=100.0)
    t = sums[F.SUMS.index('t2')]
    assert abs(t[0] - 3) < 1e-3 and -4.5 < t[1] < -1.5 and q[1] > q[0] + .5


def test_outside_a_model_there_is_nothing():
    _, _, fresh, settled, lying, sums, q = period([np.nan, 1], [1, 1], [-3, -3], [-4, -4], [-9, -9])
    assert (fresh[:, 0] == 255).all() and (lying[:, 0] == 255).all() and np.isnan(sums[:, 0]).all() and np.isnan(q[0]) and np.isfinite(sums[:, 1]).all()


def test_periods_add_up():
    a = np.array([[F.code_of(3, F.PERIOD_HI), 0, 255]], np.uint8)
    b = np.array([[F.code_of(4, F.PERIOD_HI), 0, 0]], np.uint8)
    t = F.period_table()
    s = F.add_up([a, b])
    assert abs(t[s[0, 0]] - 7) < .15 and s[0, 1] == 0 and s[0, 2] == 255


# ── the blend ───────────────────────────────────────────────────────────────────────────────────
def test_risk_levels():
    p = {c: np.zeros(5) for c in B.RISK_CM}
    p[.2][:] = [0, .25, 1, 1, 1]
    p[1.0][:] = [0, .1, .3, 1, 1]
    p[2.0][:] = [0, 0, .1, .65, 1]
    p[5.0][:] = [0, 0, 0, 0, .7]
    assert B.risk_of(p).tolist() == [0, 1, 2, 3, 4]


def test_matched_mean_gives_back_the_amounts():
    cells = Cells('uk')
    row = cells.idx // cells.grid['nx']
    voices = []
    for k in range(6):                                                      # the same band of 8 cm, 40 km further north each time
        d = np.abs(row - (500 + 20 * k)) * 2.0
        voices.append(np.minimum(np.rint(np.sqrt(np.where(d < 30, 8 * (1 - d / 30), 0) / F.PERIOD_HI) * 254), 254).astype(np.uint8))
    V, w = np.stack(voices), np.ones(6, np.float32)
    mean = B.mean_of(V, w, F.period_table())
    got = B.Matcher(cells)(V, w, mean)
    assert mean.max() < 4 and 6.5 < got.max() < 8.5
    assert (got[mean == 0] == 0).all() and abs(got.sum() / mean.sum() - 1) < .2
    # all agree on the place, and only how light their snow is differs: nothing to put right, no peak grows
    same = np.where(np.abs(row - 500) < 15, 8 * (1 - np.abs(row - 500) / 15), 0)
    V = np.stack([np.rint(np.sqrt(same * k / F.PERIOD_HI) * 254).astype(np.uint8) for k in (.4, .6, .8, 1, 1.2, 2)])
    mean = B.mean_of(V, w, F.period_table())
    got = B.Matcher(cells)(V, w, mean)
    assert abs(got.max() / mean.max() - 1) < .03 and np.abs(got - mean).max() < .25


def test_middle_of_the_voices():
    A_ = np.array([[0, 100, 255], [0, 120, 255], [90, 140, 255]], np.uint8)
    m = B.middle(A_, np.ones(3, np.float32))
    assert m[0] == 0 and 119 < m[1] < 121 and np.isnan(m[2])


def test_a_model_fades_out_towards_its_edge():
    cells = Cells('uk')
    has = cells.lat < 55.4                                                                  # a model that ends just north of Newcastle
    f = B.fading(cells, has, 120.0)
    assert B.fading(cells, np.ones(cells.n, bool), 120.0) is None and (f[~has] == 0).all() and f[has].min() > 0
    assert (f[cells.lat < 54.2] == 1).all() and .3 < f[np.abs(cells.lat - 54.86) < .03].mean() < .7
    A_ = np.full((3, cells.n), F.code_of(4, F.PERIOD_HI), np.uint8)                         # it says 4 cm, two others that cover all say none
    A_[1:] = 0
    A_[0, ~has] = 255
    w, fade = f32([2, 1, 1]), (np.array([0, -1, -1]), f[None])
    p = B.shares(A_, w, np.array([F.code_of(1, F.PERIOD_HI)], np.int64), fade)[0]
    m = B.mean_of(A_, w, F.period_table(), fade)
    south, edge = cells.lat < 54.2, f < .05
    assert np.allclose(p, f / (f + 1), atol=1e-4) and np.allclose(p[south], .5) and (p[~has] == 0).all()
    M = cells.full(p)
    assert max(np.nanmax(np.abs(np.diff(M, axis=0))), np.nanmax(np.abs(np.diff(M, axis=1)))) < .02      # no step where it stops
    assert np.allclose(m[south], 2, atol=.05) and m[edge].max() < .25
    assert np.allclose(B.totals(A_, w, fade)[south], 4) and (B.totals(A_, w, fade)[~has] == 2).all()
    assert (B.middle(A_, w, fade)[edge] == 0).all() and B.shares(A_, w, np.array([200], np.int64))[0][has].max() == 0


def test_drifting():
    n = 4
    d = B.Drifting(n)
    p = d(3, np.array([3, 3, 3, 0.]), np.array([-8, -8, 1, -8.]), np.array([3, 14, 14, 14.]))
    assert p[0] == 0 and p[1] > .8 and p[2] < .3 and 0 < p[3] <= 1
    later = d(3, np.zeros(n), np.array([2, 2, 2, 2.]), np.full(n, 14.))
    assert (later < .3).all()                                               # wet snow stays where it is


# ── the maps ────────────────────────────────────────────────────────────────────────────────────
def test_both_maps():
    for region, least in (('uk', 80000), ('eu', 380000)):
        c = Cells(region)
        assert c.n > least and (np.diff(c.idx) > 0).all() and c.idx[-1] < c.grid['nx'] * c.grid['ny']
        near = lambda la, lo: int(np.argmin((c.lat - la) ** 2 + ((c.lon - lo) * np.cos(np.radians(la))) ** 2))      # noqa: E731
        assert c.z[near(56.797, -5.003)] > 400 and c.z[near(52.2, .1)] < 60                 # Ben Nevis, Cambridge
        assert abs(c.full(c.z)[c.idx[5] // c.grid['nx'], c.idx[5] % c.grid['nx']] - c.z[5]) < 1e-3
    e = Cells('eu')
    assert e.z[int(np.argmin((e.lat - 45.93) ** 2 + (e.lon - 7.87) ** 2))] > 3000           # Monte Rosa
    assert isles(np.array([51.5, 48.9, 53.3, 50.9]), np.array([-.1, 2.3, -6.3, 1.9])).tolist() == [1, 0, 1, 0]


def test_what_is_usual():
    c = Cells('uk')
    u = Usual(c)
    at = lambda la, lo: int(np.argmin((c.lat - la) ** 2 + ((c.lon - lo) * .6) ** 2))        # noqa: E731
    jan, jul = u.snow_days(datetime(2027, 1, 20, 12, tzinfo=UTC)), u.snow_days(datetime(2027, 7, 20, 12, tzinfo=UTC))
    assert 0 <= jan.min() and jan.max() <= 100 and jul.max() < 3
    assert jan[at(51.5, -.1)] < jan[at(55.95, -3.2)] < jan[at(57.08, -3.67)]                # London, Edinburgh, the Cairngorms
    a, b = u.snow_days(datetime(2026, 12, 31, 23, tzinfo=UTC)), u.snow_days(datetime(2027, 1, 1, 1, tzinfo=UTC))
    assert np.abs(a - b).max() < 1                                                          # no jump at the turn of the year
    air = UsualAir(np.array([51.5, 65.0]), np.array([-.1, 25.0]))
    w, s = air.t850(datetime(2027, 1, 15, tzinfo=UTC)), air.t850(datetime(2027, 7, 15, tzinfo=UTC))
    assert -4 < w[0] < 4 and 6 < s[0] < 14 and w[1] < w[0] - 4 and (s > w + 5).all()


# ── the air ─────────────────────────────────────────────────────────────────────────────────────
def sounding(t2, lapse, rh, nose=0.0):
    """A column at sea level with one fall of temperature (C a km), and a warm layer about 1.5 km up."""
    from nova.europe.ingredients import LEV
    P = np.asarray(LEV, float)
    z = 44330 * (1 - (P / 1013.0) ** .1903)
    T = np.maximum(t2 - lapse * z / 1000, -60) + np.where((P <= 900) & (P >= 800), nose, 0) + 273.15
    s = lambda a: f32(a)[:, None]                                                           # noqa: E731
    td = t2 - (100 - rh) / 5
    return s(T), s(np.full(P.size, rh, float)), f32([1013.0]), f32([t2 + 273.15]), f32([td + 273.15]), f32([0.0])


def test_the_german_ensemble_between_its_hours():
    """Its 06 and 18 UTC runs give snow and the air at 850 hPa every six hours, rain every three: what is between is worked out."""
    from frost import sources as S
    cells = Cells('uk')
    rain = {0: 0, 3: 1.0, 6: 4.0, 9: 4.0, 12: 4.0, 15: 7.0, 18: 8.0}
    snow = {6: 2.0, 12: 2.0, 18: 4.0}
    asked = []

    def file(self, run, step, var, lev=None, member=None):
        asked.append((step, var))
        a = {'TOT_PREC': rain, 'SNOW_GSP': snow, 'SNOW_CON': {s: 0.0 for s in snow}, 'T': {6: 270.0, 12: 274.0, 18: 276.0}}.get(var, {}).get(step)
        if a is None and var in ('TOT_PREC', 'SNOW_GSP', 'SNOW_CON', 'T'):
            raise OSError(f'no {var} at {step} h')
        return np.full(cells.n, {'T_2M': 275.0, 'QV': 0.004}.get(var, a), np.float32)
    was = S._Icon._get
    S._Icon._get = file
    try:
        s = S.ICONEPS(cells)
        s.limit, s.zc = 2, np.zeros(cells.n, np.float32)
        got = {t: s.fetch(datetime(2026, 12, 24, 6, tzinfo=timezone.utc), t) for t in range(0, 19, 3)}
        assert not s.errors
        at = lambda k, t: round(float(got[t][k][1, 0]), 3)                                          # noqa: E731
        assert [at('tp', t) for t in range(0, 19, 3)] == [0, 1, 4, 4, 4, 7, 8]
        assert [at('sf', t) for t in range(3, 19, 3)] == [0.5, 2, 2, 2, 3.5, 4]                    # a quarter of the six hours' rain, a quarter of their snow
        assert [at('t850', t) + S.K0 for t in range(0, 19, 3)] == [270, 270, 270, 272, 274, 275, 276]
        assert len(asked) == len(set(asked)) * 2 + len(got)            # two members, nothing read twice but the first field of a step
        # the 00 and 12 UTC runs have every hour: nothing is worked out
        S._Icon._get = lambda self, run, step, var, lev=None, member=None: np.full(cells.n, 100 * step + len(var), np.float32)
        assert float(S.ICONEPS(cells)._get(datetime(2026, 12, 24, 0, tzinfo=timezone.utc), 9, 'SNOW_GSP')[0]) == 908
    finally:
        S._Icon._get = was


def test_the_depth_of_the_air():
    o = A.column(*sounding(6.0, 6.5, 95))
    assert 850 < o['freezing'][0] < 1000 and 26 < o['showers'][0] < 29 and o['rh_low'][0] > 90 and o['rh_growth'][0] > 95 and 700 < o['growth_m'][0] < 1100
    dry = A.column(*sounding(6.0, 6.5, 30))
    assert dry['rh_low'][0] < 40 and dry['pw'][0] < .4 * o['pw'][0] and np.isnan(dry['cloud_top'][0])
    nose = A.column(*sounding(-2.0, 5.0, 95, nose=11.0))
    assert nose['warm_aloft'][0] > 1 and nose['freezing'][0] > 1000                         # freezing rain's column: frost under warmth
    assert A.column(*sounding(-2.0, 5.0, 95))['freezing'][0] == 0


def test_the_air_is_taken_apart_over_its_own_ground():
    """The storm model's map of Europe grew on 24 December 2026, and this one, which had borrowed its ground, found nothing that fitted:
    no map of the air was made for two runs. The ground is its own now, and a model's maps go through the whole of it."""
    from frost.grid import air_ground
    from nova.europe.ingredients import LEV, WLEV
    from nova.europe import storm as S
    g = air_ground()
    shape = (A.FRAME['ny'], A.FRAME['nx'])
    assert all(g[k].shape == shape for k in ('h', 'land', 'coast', 'gx', 'gy', 'lat', 'lon', 'f', 'sea', 'near_sea', 'isles'))
    assert g['lat'][0, 0] < 35 < 65 < g['lat'][-1, 250] and .35 < g['land'].mean() < .65 and g['h'].max() > 2500       # row 0 = south
    T, RH, ps, t2, d2, _ = sounding(1.0, 6.5, 90)
    full = lambda v, *n: np.broadcast_to(f32(v).reshape(*n, 1, 1), (*n, *shape))                                    # noqa: E731
    west = f32(np.full(shape, 12.0)) + 4 * np.sin(np.arange(shape[1]) / 20, dtype=np.float32)                        # a west wind, stronger here and weaker there
    m = {'T': full(T, len(LEV)), 'RH': full(RH, len(LEV)), 'U': np.broadcast_to(west, (len(WLEV), *shape)), 'V': np.zeros((len(WLEV), *shape), np.float32),
         'ps': full(ps, 1)[0], 't2': full(t2, 1)[0], 'd2': full(d2, 1)[0], 'u10': west, 'v10': np.zeros(shape, np.float32), 'mslp': full([1005.0], 1)[0]}
    f, have = A.taken_apart(m, g)
    assert have.shape == (4, *shape) and all(f[k].shape == shape for k in ('t850', 'front', 'trough', 'meeting', 'upslope', 'rh_low', 'sea_snow', 'wind'))
    assert np.isfinite(f['upslope']).all() and f['upslope'].max() > 5 and f['upslope'].min() < -5                 # up one side of the hills, down the other
    assert f['meeting'].max() > 1 > -1 > f['meeting'].min()
    assert S.ground()['h'].shape != shape                                                                       # the storms' own map is another


def test_snow_showers_need_a_warm_sea_upwind():
    sea = np.zeros((60, 60), bool)
    sea[:, 20:45] = True                                                                    # 250 km of water between two shores
    wind = lambda u: A.off_the_sea(np.full(sea.shape, 18.0), sea, np.full(sea.shape, u), np.zeros(sea.shape), 10000.0)      # noqa: E731
    west, east = wind(12.0), wind(-12.0)
    assert west[30, 47] > 60 and west[30, 17] < 5 and east[30, 17] > 60 and east[30, 47] < 5
    assert A.off_the_sea(np.full(sea.shape, 6.0), sea, np.full(sea.shape, 12.0), np.zeros(sea.shape), 10000.0).max() == 0


def test_the_ingredients_and_their_thresholds():
    N = A.needs()
    n = 4
    f = {k: np.full(n, 0.0) for k in (*N['moisture'], *N['lift'], 'skin')}
    for k, least in N['moisture'].items():
        f[k][1:] = least + 1
    f['trough'][2:] = N['lift']['trough'] + 1
    f['skin'][:] = [1, 1, 1, -1]
    q = np.array([1, 1, .2, 1.0])
    bits = (A.present(f, q) * np.array([1, 2, 4, 8])[:, None]).sum(0)
    assert bits.tolist() == [1, 3, 6, 15]


# ── what is written, and when a run is made ─────────────────────────────────────────────────────
def test_a_frame_is_read_back():
    import gzip
    import struct
    v = np.array([[0, 1.0, 12.5], [np.nan, 100, 250]], np.float32)
    p = Path(tempfile.mkdtemp()) / 'snow_24h' / '3.bin'
    O.write_frame(p, v, C.ENC['snow_24h'], {'var': 'snow_24h', 'step': 3}, 'uk')
    b = gzip.decompress(p.read_bytes())
    n = struct.unpack('<I', b[:4])[0]
    h = json.loads(b[4:4 + n])
    q = np.frombuffer(b, np.uint8, offset=4 + n).reshape(h['ny'], h['nx'])
    x = (q / 254.0) ** 2 * h['hi']
    assert q[1, 0] == 255 and h['scale'] == 'sqrt' and np.allclose(x[0], [0, 1, 12.5], atol=.15) and x[1, 2] == 100


def test_the_uk_is_laid_into_europe():
    base = Path(tempfile.mkdtemp())
    t = '2026-12-22T12:00:00+00:00'
    uk, eu = Cells('uk'), Cells('eu')
    say = {'snow_expected': {'uk': np.where(uk.lat > 55, 12.0, 3.0), 'eu': np.full(eu.n, 40.0)},
           'snow_risk': {'uk': np.where(uk.lat > 55, 3, 1), 'eu': np.full(eu.n, 4)}}
    for c, r in ((uk, 'uk'), (eu, 'eu')):
        for v, a in say.items():
            O.write_frame(base / r / v / '3.bin', c.full(f32(a[r])), C.ENC[v], {'var': v, 'step': 3}, c.grid['name'])
        (base / r / 'manifest.json').write_text(json.dumps({'run': t, 'created': t, 'engine': C.ENGINE, 'fields': {v: [3] for v in say}}))
    assert nest.lay_in(base / 'eu', base / 'uk') == 2
    isle = eu.isles > 0
    for v in say:
        h, b, _ = nest.read_frame(base / 'eu' / v / '3.bin')
        x = nest.table(C.ENC[v])[b][eu.idx]
        here, far = isle & (eu.lat > 55.1), isle & (eu.lat < 54.9)
        own, north, south = {'snow_expected': (40, 12, 3), 'snow_risk': (4, 3, 1)}[v]
        assert h['var'] == v and h['nx'] == eu.grid['nx'] and np.allclose(x[~isle], own, atol=.3)
        assert np.mean(np.abs(x[here] - north) < .2) > .97 and np.mean(np.abs(x[far] - south) < .2) > .97      # the rest: islets the UK's map has as sea
    assert json.loads((base / 'eu' / 'manifest.json').read_text())['laid_in']['uk']['run'] == t


def test_a_place_is_found_in_its_block():
    n, leads, days = 9000, [3, 6], ['2026-12-23']
    rng = np.random.default_rng(3)
    S, D = rng.integers(0, 256, (3, 2, n), dtype=np.uint8), rng.integers(0, 256, (2, 1, n), dtype=np.uint8)
    p = Path(tempfile.mkdtemp()) / '_place.bin'
    O.write_place(p, np.arange(n) * 3, {'nx': 1}, leads, ['a', 'b'], ['x', 'y', 'z'], S, days, ['cm', 'risk'], D)
    b = p.read_bytes()
    k = int.from_bytes(b[4:8], 'little')
    h = json.loads(b[8:8 + k])
    start = 8 + k + h['idx_bytes']
    assert b[:4] == b'FRP2' and (np.frombuffer(zlib.decompress(b[8 + k:start]), '<u4') == np.arange(n) * 3).all()
    c = 8500                                                                                # in the last, shorter block
    blk = c // h['block']
    m = min(h['block'], n - blk * h['block'])
    raw = np.frombuffer(zlib.decompress(b[start + h['blocks'][blk][0]:][:h['blocks'][blk][1]]), np.uint8)
    j = c - blk * h['block']
    assert raw[(2 * 2 + 1) * m + j] == S[2, 1, c] and raw[3 * 2 * m + 1 * m + j] == D[1, 0, c]


def test_a_runs_start_is_noted_once():
    """starts.json, which the site's countdown to the next run is made from (server/runClock.js)"""
    cycle, t = datetime(2026, 12, 26, 12, tzinfo=UTC), datetime(2026, 12, 26, 20, 36, tzinfo=UTC)
    a = route.noted({}, {'uk': cycle, 'air': cycle}, t)
    assert a == {'asked': ['2026-12-26T20:36:00Z'], 'uk': [['2026-12-26T12:00:00Z', '2026-12-26T20:36:00Z']], 'eu': [], 'air': [['2026-12-26T12:00:00Z', '2026-12-26T20:36:00Z']]}
    b = route.noted(a, {'uk': cycle}, t + timedelta(minutes=10))                              # still being made at the next ask
    assert b['uk'] == a['uk'] and len(b['asked']) == 2
    assert len(route.noted(b, {'uk': cycle}, t + timedelta(hours=3))['uk']) == 2              # hours later: it came to nothing, and begins again
    assert len(route.noted(b, {'uk': cycle + timedelta(hours=6)}, t + timedelta(hours=6))['uk']) == 2


def test_which_run_is_due(monkeypatch):
    monkeypatch.setattr(route, 'REBUILD_BEFORE', '2026-12-01T00:00:00Z')                    # whichever engine is the newest today
    now = datetime(2026, 12, 24, 9, 0, tzinfo=UTC)
    new = '2026-12-24T08:00:00Z'
    name = lambda part, h: route.asset(part, datetime(2026, 12, 24, tzinfo=UTC) + timedelta(hours=h))       # noqa: E731
    assert [f'{t:%d%H}' for t in route.due('uk', now, {})] == ['2400', '2318']
    assert [f'{t:%d%H}' for t in route.due('eu', now, {})] == ['2400']                      # of Europe and the air only the newest
    assert route.due('uk', now, {name('uk', 0): new, name('uk', -6): new}) == []
    assert [f'{t:%d%H}' for t in route.due('uk', now, {name('uk', 0): '2026-11-20T00:00:00Z', name('uk', -6): new})] == ['2400']    # an older engine's is made again
    assert route.due('air', now, {name('uk', 0): new}) != [] and route.due('air', now, {name('air', 0): new}) == []
    assert name('eu', 0) == 'frost-eu-2026122400.tar.gz'


def test_a_slow_model_counts_as_far_as_it_has_come():
    """The German server at a fifth of its speed held a whole run up for an hour (27 and 28 December 2026)."""
    import threading
    import time
    from frost import run as R
    going_on = threading.Event()

    class Slow:
        def schedule(self, run):
            return [0, 3, 6, 9, 12, 15]

        def fetch(self, run, step):
            if step == 6:
                raise TimeoutError('one file')          # of the server's own making: that step alone is passed over
            if step >= 12:
                going_on.wait(30)
            return {k: np.full((1, 2), step, np.float32) for k in ('tp', 'sf', 't2', 'td2', 't850', 'ws')}
    notes, t0 = [], time.time()
    s = R.Steps(Slow(), None, 0, 15, notes.append, until=t0 + 1.5)
    assert [s.state(h)['tp'][0, 0] for h in (0, 3, 6, 9)] == [0, 3, 6, 9] and not s.late
    assert s.state(12) is None and s.late and time.time() - t0 < 6
    assert notes == ['T+6: TimeoutError: one file', 'T+12: not in when the time was up']
    going_on.set()
    s.close()
    # with time enough it goes to its end, and one that begins after the time is up still has a few minutes
    s = R.Steps(Slow(), None, 0, 15, notes.append)
    assert s.state(15)['tp'][0, 0] == 15 and not s.late
    s.close()
    assert R.LEAST_S < R.PATIENCE_S <= 30 * 60


def test_the_processes_end_without_a_file_that_is_still_coming():
    """A process with a download left running is stopped, not waited for."""
    code = '''
import concurrent.futures as cf, sys, threading, time
sys.path[:0] = {path!r}
from frost.run import finish
def job(k):
    if k == 0: threading.Thread(target=time.sleep, args=(90,)).start()
    return k
if __name__ == '__main__':
    ex = cf.ProcessPoolExecutor(2)
    print(sorted(f.result() for f in cf.as_completed([ex.submit(job, k) for k in range(3)])), flush=True)
    finish(ex, True)
    print('ended', flush=True)
'''.format(path=[str(TOOLS / 'tcm-frost'), str(TOOLS / 'tcm-nova'), str(TOOLS / 'modeldata')])
    with tempfile.TemporaryDirectory() as d:
        f = Path(d) / 'pool.py'
        f.write_text(code, encoding='utf-8')
        out = subprocess.run([sys.executable, str(f)], capture_output=True, text=True, timeout=70)
    assert out.stdout.split() == '[0, 1, 2] ended'.split() and out.returncode == 0, out.stderr[-500:]


def test_old_runs_are_dropped():
    now = datetime(2026, 12, 24, 9, 0, tzinfo=UTC)
    names = ['frost-2026122400.tar.gz', 'frost-2026122212.tar.gz', 'frost-2026122100.tar.gz', 'frost-eu-2026122400.tar.gz', 'frost-eu-2026122200.tar.gz', 'frost-air-2026122300.tar.gz',
             'frost-air-2026122200.tar.gz', 'other-2026122100.tar.gz']
    assert publish.stale(names, now) == ['frost-2026122100.tar.gz', 'frost-eu-2026122200.tar.gz', 'frost-air-2026122300.tar.gz', 'frost-air-2026122200.tar.gz']


def test_the_settings_fit_together():
    assert set(B.PLACE) <= set(C.ENC) and set(C.KEEP_H) == set(C.ASSET) == set(C.REGIONS)
    assert C.LEADS[-1] == 240 and 120 in C.LEADS and A.LEADS[-1] == 240 and set(A.LEADS) <= set(C.LEADS)
    for k, s in C.SOURCES.items():
        assert s['rule'] in F.RULES and s['w'][0][0] == 0, k
    n = datetime.fromisoformat(C.REBUILD_BEFORE.replace('Z', '+00:00'))
    assert n.tzinfo is not None


# ── on GitHub ───────────────────────────────────────────────────────────────────────────────────
BARE = r'''
import importlib.metadata as md, re, sys
from importlib.abc import MetaPathFinder
norm = lambda s: re.sub(r'[-_.]+', '-', s).lower()
want, seen = [re.split(r'[<>=!~;\s\[]', l.strip())[0] for l in open(sys.argv[1]) if l.strip() and not l.startswith('#') and not ('sys_platform == "linux"' in l and sys.platform != 'linux')], set()
while want:
    n = norm(want.pop())
    if n in seen:
        continue
    seen.add(n)
    try:
        req = md.distribution(n).requires or []
    except md.PackageNotFoundError:
        continue
    want += [re.split(r'[<>=!~;\s\[\(]', r)[0] for r in req if 'extra ==' not in r]
mods = {m: {norm(d) for d in ds} for m, ds in md.packages_distributions().items()}
class Gate(MetaPathFinder):
    def find_spec(self, name, path=None, target=None):
        top = name.partition('.')[0]
        if top == 'tzdata' and sys.platform == 'win32':                   # Linux has the time zones of its own
            return None
        if top in mods and top not in sys.stdlib_module_names and not mods[top] & seen:
            raise ImportError(f'{top} is not among the packages GitHub installs')
sys.meta_path.insert(0, Gate())
import frost.run, frost.air, frost.publish, frost.sources, nova.europe.storm, nova.sources, nova.sources_dwd
print('ok')
'''


def test_only_the_packages_github_installs():
    env = dict(os.environ, PYTHONPATH=os.pathsep.join(str(TOOLS / d) for d in ('tcm-frost', 'tcm-nova', 'modeldata')), PYTHONDONTWRITEBYTECODE='1')
    r = subprocess.run([sys.executable, '-W', 'ignore', '-c', BARE, str(TOOLS / 'tcm-frost' / 'requirements.txt')], capture_output=True, text=True, env=env)
    assert r.returncode == 0 and r.stdout.strip().endswith('ok'), r.stderr[-1500:]
