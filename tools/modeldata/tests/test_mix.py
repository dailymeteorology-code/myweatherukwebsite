"""MWUK SHORT's runs and its rain (mdata/mix.py): python -m pytest tools/modeldata/tests/test_mix.py

23 Dec 2026, the user: "it shows constantly large area of light rain, which is simply not true". The rain was as wide as
the wider of its two models', always ICON-EU's drizzle; it is now as wide as the radar would show, no heavy rain is
watered down, and its totals, its snow and the Location page's amounts are all made from the same rain.
"""
import json
import os
import shutil
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pytest

os.environ['MODELDATA_DIR'] = tempfile.mkdtemp(prefix='mdata-test-')
os.environ.pop('MDATA_GRID', None)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mdata import ahead as A, job, mix as M, point                      # noqa: E402
from mdata.common import DATA, FRAMES, NX, NY, read_frame, write_frame  # noqa: E402
from mdata.models import MODELS, VARIABLES                              # noqa: E402

UTC = timezone.utc
T0 = datetime(2026, 12, 23, 3, tzinfo=UTC)                              # the UKV's run, and the Mix's
I0 = T0 - timedelta(hours=3)                                            # its ICON-EU partner
iso = lambda t: t.isoformat()                                           # noqa: E731


def run_of(t, top, complete=True, **more):
    return {'run': iso(t), 'steps': list(range(top + 1)), 'complete': complete, **more}


# ── the runs ────────────────────────────────────────────────────────────────
def test_every_hourly_run_is_there_with_a_partner_that_is_three_hours_older():
    ukv = [run_of(T0 + timedelta(hours=k), 54 if k % 3 == 0 else 12) for k in (4, 3, 2, 1, 0)]
    icon = [run_of(I0 + timedelta(hours=6), 78), run_of(I0 + timedelta(hours=3), 51), run_of(I0, 78), run_of(I0 - timedelta(hours=6), 78)]
    got = {r['run']: r for r in M.pairs(ukv, icon)}
    assert len(got) == 5
    for r in ukv:
        assert got[r['run']]['steps'] == r['steps']
    # 03-07Z go with 00Z: 06Z is not yet three hours old, and 03Z is no main run
    assert {r['pair']['icon'] for r in got.values()} == {iso(I0)}
    later = M.pairs([run_of(I0 + timedelta(hours=9), 12)], icon)
    assert later[0]['pair']['icon'] == iso(I0 + timedelta(hours=6))


def test_a_run_still_arriving_is_there_from_twelve_hours_on():
    icon = [run_of(I0, 78)]
    assert M.pairs([run_of(T0, 11, False)], icon) == []
    r = M.pairs([run_of(T0, 14, False)], icon)[0]
    assert r['steps'][-1] == 14 and not r['complete']


def test_an_unfinished_partner_is_never_used():
    icon = [run_of(I0, 40, False), run_of(I0 - timedelta(hours=6), 78)]
    assert M.pairs([run_of(T0, 12)], icon)[0]['pair']['icon'] == iso(I0 - timedelta(hours=6))


# ── the rain ────────────────────────────────────────────────────────────────
@pytest.mark.parametrize('often', [M.AS_OFTEN, M.AS_OFTEN_HOUR])
@pytest.mark.parametrize('src', ['ukv', 'icon'])
def test_a_rate_becomes_the_radars_that_comes_as_often(src, often):
    at = np.array(often[src], np.float32)
    assert np.allclose(M.like_radar(at, src, often), M.RADAR[:len(at)], rtol=2e-3)
    a = np.linspace(0, 30, 4000, dtype=np.float32)
    b = M.like_radar(a, src, often)
    assert (np.diff(b) >= -1e-6).all()                                  # more rain never becomes less
    assert (b[a < at[0] * 0.999] == 0).all()                            # drizzle the radar never shows is dry
    assert np.isnan(M.like_radar(np.array([np.nan], np.float32), src, often)[0])


def test_each_model_has_a_rate_for_each_of_the_radars():
    """26 Dec 2026: ICON-EU's rows ended at 2 mm/h and held their ratio from there, a quarter too much heavy rain."""
    for src in M.SOURCES:
        assert len(M.AS_OFTEN[src]) == len(M.RADAR) and (np.diff(M.AS_OFTEN[src]) > 0).all()


def two(shape=(200, 200)):
    """The UKV's sharp showers over the west, and ICON-EU's thin drizzle over the whole of the ground."""
    u, i = np.zeros(shape, np.float32), np.full(shape, 0.2, np.float32)
    u[40:60, 20:40] = 6.0
    u[100:110, 60:90] = 1.5
    return u, i


def test_drizzle_of_one_model_alone_is_not_rain():
    u, i = two()
    r = M.rain(u, i, 0.75)
    assert (r > 0).sum() <= (u > 0).sum()                               # no wider than the showers
    assert (r[u == 0] == 0).all()                                       # and nowhere else


def test_heavy_rain_is_not_watered_down():
    u, i = two()
    r = M.rain(u, i, 0.75)
    assert r.max() == pytest.approx(M.like_radar(u, 'ukv').max(), rel=0.02)
    assert (r >= 4).sum() >= 0.7 * (u >= 4).sum()
    assert r[45:55, 25:35].min() >= 4                                   # the shower stands where it stood


def test_the_rain_covers_the_mean_of_the_two():
    rng = np.random.default_rng(3)
    a = np.where(rng.random((300, 300)) < 0.10, rng.gamma(1.0, 2.0, (300, 300)), 0).astype(np.float32)
    b = np.where(rng.random((300, 300)) < 0.30, rng.gamma(1.0, 0.5, (300, 300)), 0).astype(np.float32)
    where = 0.75 * a + 0.25 * b
    r = M.pooled(a, b, 0.75, where)
    assert (r > 0).mean() == pytest.approx(0.75 * (a > 0).mean() + 0.25 * (b > 0).mean(), abs=0.002)
    for t in (0.5, 2, 5):
        assert (r >= t).mean() == pytest.approx(0.75 * (a >= t).mean() + 0.25 * (b >= t).mean(), abs=0.002)
    # until 23 Dec it was matched rank for rank, as wide as the wider of the two
    assert (M.matched(a, b, 0.75) > 0).mean() == pytest.approx(max((a > 0).mean(), (b > 0).mean()), abs=0.01)


def test_where_one_model_ends_the_other_stands():
    u, i = two()
    i[:, 150:] = np.nan
    u[:20] = np.nan
    i[0, 0] = u[0, 199] = np.nan
    r = M.rain(u, i, 0.75)
    assert np.isnan(r[0, 199]) and np.isnan(r[0, 0]) and np.isfinite(r[1:, :150]).all()
    alone = M.rain(u, None, 0.75)
    assert np.array_equal(np.nan_to_num(alone), np.nan_to_num(M.like_radar(u, 'ukv')))


def test_the_ukv_leads_and_lets_go():
    w = [M.rain_weight(h) for h in range(0, 121)]
    assert w[0] == w[18] == 0.75 and w[54] == w[120] == 0.5 and all(a >= b for a, b in zip(w, w[1:]))


# ── the frames, through the real job ────────────────────────────────────────
def lay(model, run, var, h, a):
    d = FRAMES / model / f'{run:%Y%m%dT%H%MZ}' / var
    d.mkdir(parents=True, exist_ok=True)
    write_frame(d / f'{h}.bin', a, VARIABLES[var], {'model': model, 'run': iso(run), 'var': var, 'step': h})


@pytest.fixture(scope='module')
def made():
    """Four hours of a run: rain in both models (snow in the north), with their layers already made."""
    H, field = 4, lambda v=0.0: np.full((NY, NX), v, np.float32)        # noqa: E731
    entry = {'id': 'x', 'runs': []}
    (DATA / 'catalog.json').write_text(json.dumps({'models': [
        dict(entry, id='ukv', runs=[{'run': iso(T0), 'steps': list(range(H + 1)), 'complete': True}]),
        dict(entry, id='icon', runs=[{'run': iso(I0), 'steps': list(range(H + 4)), 'complete': True}]),
        dict(entry, id='mix', runs=[{'run': iso(T0), 'steps': list(range(H + 1)), 'complete': True, 'pair': {'ukv': iso(T0), 'icon': iso(I0)}}]),
    ]}))
    for h in range(H + 1):
        u, s = field(), field()
        u[300:340, 200 + 20 * h:260 + 20 * h] = 4.0                     # a band moving east
        u[100:120, 500:560] = 2.0
        s[100:120, 500:560] = 2.0                                       # all snow
        for v, a in (('precip_rate', u), ('snow_rate', s), ('precip_step', u if h else field()), ('snow_step', s if h else field()), ('t2', np.where(s > 0, -1.0, 6.0))):
            lay('ukv', T0, v, h, a.astype(np.float32))
    for h in range(1, H + 4):
        i = field(0.2)
        i[290:350, 180:320] = 1.2
        s = field()
        s[100:120, 500:560] = 0.2
        lay('icon', I0, 'precip_rate', h, i)
        lay('icon', I0, 'snow_rate', h, s)
        lay('icon', I0, 't2', h, field(5.0))
    for model, run, n in (('ukv', T0, H + 1), ('icon', I0, H + 4)):
        for d in (FRAMES / model / f'{run:%Y%m%dT%H%MZ}').iterdir():
            (d / 'status.json').write_text(json.dumps({'state': 'complete', 'steps': list(range(n)), 'done': list(range(n)), 'missing': []}))
    MODELS['mix']._pairs.clear()
    MODELS['mix']._isteps.clear()
    for v in ('precip_rate', 'rain_rate', 'snow_rate', 'precip_total', 'snow_total', 'ptype'):
        job.main('mix', iso(T0), v)
    return lambda v, h: read_frame(FRAMES / 'mix' / f'{T0:%Y%m%dT%H%MZ}' / v / f'{h}.bin')[0]


def test_what_falls_is_the_rain_and_the_snow(made):
    for h in (0, 2, 4):
        p, r, s = made('precip_rate', h), made('rain_rate', h), made('snow_rate', h)
        assert 0 < (p > 0).mean() < 0.01                                # ICON-EU's 0.2 mm/h over the whole map is not rain
        assert np.nanmax(np.abs(p - r - s)) < 0.35                      # to the steps a frame's bytes can say
        assert (s[100:120, 500:560] > 0.9 * p[100:120, 500:560]).all() and (s[300:340] == 0).all()


def test_the_kind_of_rain_goes_with_it(made):
    code = made('ptype', 2)
    wet = made('precip_rate', 2) >= 0.1
    assert ((np.nan_to_num(code) > 0) == wet).mean() > 0.9999


def test_the_totals_add_up_what_falls(made):
    m = MODELS['mix']
    steps = [0, 1, 2, 3, 4]
    want = sum(m.amount(T0, h, h - 1, 'precip_step') for h in steps[1:])
    assert np.nanmax(np.abs(made('precip_total', 4) - want)) < 0.6
    assert made('precip_total', 0).max() == 0
    assert (made('snow_total', 4) <= made('precip_total', 4) + 0.6).all()
    # the Location page's own amounts are the same
    r0, r1, c0, c1 = point.window()
    q = point._mix_amounts(T0, 'precip_step', steps, steps, r0, r1, c0, c1)
    lut = point._lut(VARIABLES['precip_step'])
    assert np.nanmax(np.abs(lut[q[2]] - m.amount(T0, 2, 1, 'precip_step')[r0:r1, c0:c1])) < 0.3


def test_at_the_end_of_icons_run_the_ukv_stands_alone():
    m = MODELS['mix']
    was = m._icon_steps(I0)
    try:
        m._isteps[I0] = [s for s in was if s <= 5]                      # ICON-EU ends two hours in
        a = m.amount(T0, 4, 3, 'precip_step')
    finally:
        m._isteps[I0] = was
    u = read_frame(FRAMES / 'ukv' / f'{T0:%Y%m%dT%H%MZ}' / 'precip_step' / '4.bin')[0]
    assert np.allclose(np.nan_to_num(a), np.nan_to_num(M.like_radar(u, 'ukv', M.AS_OFTEN_HOUR)), atol=1e-3)


# ── frames made another way ─────────────────────────────────────────────────
def test_the_layers_the_rain_is_in_carry_its_number():
    way = MODELS['mix'].made
    assert {'precip_rate', 'rain_rate', 'snow_rate', 'precip_total', 'snow_acc', 'ptype', 'wx', 'precip_24h', 'snow_acc24'} <= set(way)
    assert not {'t2', 'mslp', 'gust10', 'snow_swe'} & set(way)
    assert {n for v, n in way.items() if v != 'snow_cond'} == {M.RAIN_MADE}          # (the snow index has its own: test_snow_cond.py)


def test_frames_made_another_way_are_made_again(made):
    d = FRAMES / 'mix' / f'{T0:%Y%m%dT%H%MZ}' / 'precip_rate'
    good = made('precip_rate', 2)
    st = json.loads((d / 'status.json').read_text())
    assert st['made'] == M.RAIN_MADE and job.covers('mix', T0, 'precip_rate', st['steps'])
    write_frame(d / '2.bin', np.full((NY, NX), 0.2, np.float32), VARIABLES['precip_rate'], {})
    job.main('mix', iso(T0), 'precip_rate')                             # made this way: kept
    assert (made('precip_rate', 2) > 0).all()
    (d / 'status.json').write_text(json.dumps({k: v for k, v in st.items() if k != 'made'}))
    assert not job.covers('mix', T0, 'precip_rate', st['steps'])        # as the frames of before 23 Dec 2026
    job.main('mix', iso(T0), 'precip_rate')
    assert np.array_equal(np.nan_to_num(made('precip_rate', 2)), np.nan_to_num(good))


def test_a_run_begins_from_the_radar_and_goes_on_from_a_newer_image(made, monkeypatch, tmp_path):
    """27 Dec 2026: a band that only the radar has, over the south, moving east; all layers of the rain have it alike."""
    def image(minutes):                                                 # of so many minutes after T0+2, 1 km
        r = np.zeros((2 * NY, 2 * NX), np.float32)
        x = 900 + int(40 * minutes / 60)
        r[1300:1400 if minutes <= 0 else 1600, x:x + 160] = 5.0         # wider by then than anyone could know
        write_frame(A.RADAR / f'{T0 + timedelta(hours=2, minutes=minutes):%Y%m%dT%H%M}.bin', r, dict(lo=0, hi=128, scale='sqrt'), {})
    for name in ('RADAR', 'KEPT', 'STAMP'):                             # its own, whatever other tests have laid
        monkeypatch.setattr(A, name, tmp_path / getattr(A, name).name)
    monkeypatch.setattr(A, '_HELD', {})
    A.RADAR.mkdir()
    for m in range(-120, 1, 15):
        image(m)
    for model, run, n, v, x in (('ukv', T0, 5, 'tcc', 90.0), ('ukv', T0, 5, 'vis', 20.0), ('icon', I0, 8, 'tcc', 90.0)):                    # (for the symbols)
        for h in range(n):
            lay(model, run, v, h, np.full((NY, NX), x, np.float32))
        (FRAMES / model / f'{run:%Y%m%dT%H%MZ}' / v / 'status.json').write_text(json.dumps({'state': 'complete', 'steps': list(range(n)), 'done': list(range(n)), 'missing': []}))
    runs, now, before = [{'run': iso(T0), 'steps': [0, 1, 2, 3, 4]}], T0 + timedelta(hours=2, minutes=5), {h: made('precip_total', h) for h in range(5)}
    A.begin(runs, now)
    assert A.story(T0, 'mix') is None and not A.KEPT.exists()           # made already: it is left to `again`
    shutil.rmtree(FRAMES / 'mix')
    A.begin(runs, now)
    assert A.story(T0, 'mix')['to'] == 7
    layers = 'precip_rate', 'rain_rate', 'snow_rate', 'ptype', 'wx', 'precip_total'
    for v in layers:
        job.main('mix', iso(T0), v)
    south = slice(655, 695)

    def alike():
        for h in range(5):
            p, k = made('precip_rate', h), made('ptype', h)
            assert ((np.nan_to_num(k) > 0) == (p >= 0.1)).mean() > 0.9999                 # its kind is where it is: rain, at 6 degrees
            assert (p[south] > 1).sum() > 1000 and np.nan_to_num(k)[south].max() < 64 and not made('snow_rate', h)[south].any()
            assert np.nanmax(np.abs(p - made('rain_rate', h) - made('snow_rate', h))) < 0.6
            assert (made('wx', h)[south][p[south] > 1] > 1).all()
        total = [made('precip_total', h) for h in range(5)]
        assert all((b - a >= -0.6).all() for a, b in zip(total, total[1:]))               # it never falls (to the steps of its bytes)
        assert total[4][south].max() > before[4][south].max() + 5
        return total[4]
    first = alike()
    q = lambda h, v: point._lut(VARIABLES[v])[point._mix_amounts(T0, v, [0, 1, 2, 3, 4], [0, 1, 2, 3, 4], 0, NY, 0, NX)[h]]                   # noqa: E731
    assert np.nanmax(np.abs(sum(q(h, 'precip_step') for h in range(1, 5)) - first)) < 1.5                  # a place's amounts add up to the map's
    was = [made(v, 4) for v in layers]
    for m in (15, 30, 45):
        image(m)
    monkeypatch.setattr(A, '_child', lambda mid, run, *rest: A._part_of(mid, datetime.fromisoformat(run), *rest))
    said = A.renew(T0, [0, 1, 2, 3, 4], T0 + timedelta(hours=2, minutes=50), A.SHORT, wide=False)
    assert 'T+3 to T+4, 10 frames; the totals from T+3, 2 frames' in said                                  # five layers of the rate
    assert A.story(T0, 'mix')['at'] == iso(T0 + timedelta(hours=2, minutes=45))
    assert not any(np.array_equal(made(v, 4), a, equal_nan=True) for v, a in zip(layers, was))             # not one of them is left behind
    alike()


def test_the_total_asks_for_the_rate_it_needs_for_the_radars_part(made, monkeypatch):
    """Opened before the UKV's rate of that run is made, the total of a run with the radar in it failed for want of it."""
    asked, rate = [], FRAMES / 'ukv' / f'{T0:%Y%m%dT%H%MZ}' / 'precip_rate' / 'status.json'
    monkeypatch.setattr(M._POOL, 'submit', lambda make, src, run, var, *rest: asked.append((src, var)))
    monkeypatch.setattr(M, '_JOBS', {})
    was = rate.read_text()
    try:
        rate.unlink()
        for has, want in ((None, set()), (('images',), {('ukv', 'precip_rate')})):
            monkeypatch.setattr(A, 'kept', lambda *a, has=has: has)
            asked.clear()
            MODELS['mix'].prepare(T0, 'precip_total')
            assert {x for x in asked if x[1] == 'precip_rate'} == want
    finally:
        rate.write_text(was)


def test_the_other_models_have_no_number():
    assert job.made_now('ukv', 'precip_rate') is None and job.made_now('mix', 't2') is None
