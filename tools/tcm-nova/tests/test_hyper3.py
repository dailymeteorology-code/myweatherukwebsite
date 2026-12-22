"""Hyper-Short 3 (nova/hyper): the rain, the chances, the tracks, the moving map's files and when a run is due.

    python -m pytest tools/tcm-nova/tests/test_hyper3.py -q
"""
import json
import sys
import zlib
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
UTC = timezone.utc


def blobs(ny, nx, at, size=4.0, top=6.0):
    """Round showers (mm/h) at the given (row, column) places."""
    y, x = np.mgrid[0:ny, 0:nx].astype(np.float32)
    r = np.zeros((ny, nx), np.float32)
    for i, j in at:
        r = np.maximum(r, top * np.exp(-((y - i) ** 2 + (x - j) ** 2) / (2 * size ** 2)))
    r[r < 0.1] = 0
    return r


PLACES = [(40, 40), (60, 120), (110, 70), (120, 160), (150, 30), (30, 170), (90, 20), (80, 180), (160, 110)]
STEP = (1.5, 3.0)                                        # cells a quarter of an hour: rows, columns
SHAPE = (192, 208)


@pytest.fixture(scope='module')
def world():
    """Showers that move steadily; a UKV with the same showers 9 cells too far west, in three runs."""
    def truth(m, shift=(0.0, 0.0)):
        return blobs(*SHAPE, [(i + STEP[0] * m / 15 + shift[0], j + STEP[1] * m / 15 + shift[1]) for i, j in PLACES])
    from nova.hyper import engine3 as E3
    past = [truth(m) for m in range(-90, 1, 15)]
    leads = [-60, -30, 0] + list(range(15, 481, 15))
    run = {m: truth(m, (0, -9)) for m in leads}
    runs = [run, {m: truth(m, (1, -8)) for m in leads}, {m: truth(m, (0, -10)) for m in leads}]
    return SimpleNamespace(truth=truth, past=past, runs=runs, F=E3.Forecast(past, runs), E3=E3)


# ── the rain ─────────────────────────────────────────────────────────────────
def test_the_motion_is_found_and_followed(world):
    F, wet = world.F, world.past[-1] > 0.5
    assert abs(np.median(F.dy[wet]) - STEP[0]) < 0.25 and abs(np.median(F.dx_[wet]) - STEP[1]) < 0.25
    r, t = F.rain(30), world.truth(30)
    assert np.corrcoef(r.ravel(), t.ravel())[0, 1] > 0.95
    assert r.max() > 0.9 * t.max()                                # moving the picture keeps its peaks


def test_a_ukv_out_of_place_is_moved_to_where_the_radar_shows_its_rain(world):
    F = world.F
    before, after = F.skill[0]
    assert after > before + 0.1
    wet = world.past[-1] > 0.5
    assert 5 < np.median(F.shift[0][1][wet]) < 12                  # about 9 cells, eastwards


def test_without_the_ukv_or_without_the_radar_there_is_still_a_forecast(world):
    F = world.E3.Forecast(world.past, [])
    assert np.isfinite(F.rain(60)).all() and F.rain(60).max() > 1
    r, d = world.F.rain(480, detail=True)                          # the radar's part has run out
    assert d['radar'] is None and d['share'] == 0 and np.isfinite(r).all() and r.max() > 1


def test_where_the_radar_cannot_see_the_ukv_stands_in(world):
    past = [p.copy() for p in world.past]
    for p in past:
        p[:, 150:] = np.nan
    F = world.E3.Forecast(past, world.runs)
    r = F.rain(0)
    assert np.isfinite(r).all()
    assert r[100:150, 160:].max() > 1                              # the shower at (120, 160), from the UKV
    ok = np.isfinite(past[-1]) & (np.arange(SHAPE[1]) < 130)
    assert np.allclose(r[ok], past[-1][ok], atol=0.06)             # and the radar itself wherever it sees


def test_a_missing_picture_does_not_stop_it(world):
    past = [p.copy() for p in world.past]
    past[4][:] = np.nan
    r = world.E3.Forecast(past, world.runs).rain(30)
    assert np.corrcoef(r.ravel(), world.truth(30).ravel())[0, 1] > 0.9


def test_the_radar_hands_over_to_the_ukv_step_by_step(world):
    F = world.F
    w = [F.weights(l) for l in range(15, 481, 15)]
    share = np.array([[a[k, 0] / a[k].sum() for a in w] for k in range(7)])
    assert (share[:, 0] == 1).all() and (share[:, -1] == 0).all()
    assert share[4, 3] > share[4, 11] > share[4, 23]              # an hour, three hours, six hours
    assert 1.5 < F.handover() < 4
    s = np.array([F.shares(a) for a in w])
    assert ((0 <= s) & (s <= 1)).all() and s[-1].max() == 0


def test_an_hourly_run_gives_way_to_the_one_that_goes_further():
    from nova.hyper.engine3 import Forecast
    F = Forecast.__new__(Forecast)
    F.reach = [480, 1440, 420]
    assert F.lead_run(120, [0, 1, 2]) == {0: 1.0}
    mid = F.lead_run(435, [0, 1])
    assert set(mid) == {0, 1} and abs(sum(mid.values()) - 1) < 1e-6 and mid[0] == 0.5
    assert F.lead_run(480, [0, 1]) == {1: 1.0} and F.lead_run(900, [1]) == {1: 1.0}


def test_amounts_keep_the_rates_they_should():
    from nova.hyper import engine3 as E3
    rng = np.random.default_rng(2)
    f, t = rng.random((60, 70)).astype(np.float32), np.sort(rng.gamma(0.3, 2.0, 60 * 70)).astype(np.float32)
    m = E3.match(f, t)
    assert np.allclose(np.sort(m.ravel()), t, atol=1e-4) and (np.argsort(m.ravel(), kind='stable') == np.argsort(f.ravel(), kind='stable')).mean() > 0.99
    z = rng.random((130, 140)).astype(np.float32)
    assert np.allclose(E3.split(z).sum(0), z, atol=1e-4)            # the pieces make up the whole


def test_speckle_goes_and_small_showers_stay():
    from nova.hyper.engine3 import clean_radar
    prev = np.zeros((50, 50), np.float32)
    prev[10, 10] = 3.0
    cur = np.zeros_like(prev)
    cur[10, 11], cur[40, 40] = 3.0, 5.0
    cur[20:25, 20:25] = 2.0
    out = clean_radar(cur, prev)
    assert out[10, 11] == 3.0 and out[40, 40] == 0.0 and out[20:25, 20:25].min() == 2.0
    assert np.isnan(clean_radar(np.full((5, 5), np.nan, np.float32))).all()


# ── the chances ──────────────────────────────────────────────────────────────
def test_the_equations_are_read_between_their_leads(monkeypatch):
    from nova.hyper import chances as C
    monkeypatch.setitem(C._SPEC, 's', {'p_rain': {'radar': {'leads': [0, 60], 'coef': [[0, 1], [2, 0]]}, 'ukv': {'leads': [60], 'coef': [[-9, 0, 0]]}}})
    x = [np.array([[0.0, 1.0]], np.float32)]
    lo = lambda p: np.log(p / (1 - p))
    assert np.allclose(lo(C.chance('p_rain', x, 0)), [[0, 1]], atol=1e-5)
    assert np.allclose(lo(C.chance('p_rain', x, 30)), [[1, 1.5]], atol=1e-5)
    assert np.allclose(lo(C.chance('p_rain', x, 240)), [[2, 2]], atol=1e-5)          # held after the last


def test_the_shipped_equations_make_sense():
    """Every equation gives chances in [0, 1] that rise with rain, or lightning, near by; and it beats knowing nothing on days it had not seen."""
    from nova.hyper import chances as C
    s = C.spec()
    for name in C.EVENTS:
        for lead in (0, 30, 60, 120, 240, 360):
            n = len(s[name]['radar']['coef'][0]) - 1
            none = [np.full((2, 2), -5.5 if name.startswith('p_') and i not in range(0) else 0, np.float32) for i in range(n)]
            if name in ('p_thunder', 'p_lightning'):
                quiet = [np.full((2, 2), v, np.float32) for v in (-3.9, -3.9, -3.9, -5.5, -5.5, -5.5, -5.5, 0.0, 0.0)]
                busy = [np.full((2, 2), v, np.float32) for v in (2.0, 2.0, 2.0, -1.0, -2.0, 1.0, -0.5, 2.0, 9.0)]
            else:
                quiet, busy = none, [np.full((2, 2), 3.0, np.float32) for _ in range(n)]
            a, b = C.chance(name, quiet, lead), C.chance(name, busy, lead)
            assert (a >= 0).all() and (b <= 1).all() and a.max() < 0.05 and b.min() > 5 * a.max(), (name, lead, a.max(), b.min())
        # lightning is so rare that the squared error says little of its chances: they are judged by the log score, as they were fitted
        by = 'log' if name in ('p_thunder', 'p_lightning') else 'brier'
        assert min(c[by] for c in s[name]['checked'] if c['lead'] <= 240) > 0


def test_a_chance_passes_from_the_radar_to_nova3():
    from nova.hyper import chances as C
    a, b = np.full((2, 2), 0.4, np.float32), np.full((2, 2), 0.1, np.float32)
    assert (C.hand_over(a, b, 60, (180, 420)) == a).all() and (C.hand_over(a, b, 600, (180, 420)) == b).all()
    mid = C.hand_over(a, b, 300, (180, 420))
    assert 0.1 < mid[0, 0] < 0.4
    assert C.hand_over(None, b, 60, (180, 420)) is b and C.hand_over(a, None, 900, (180, 420)) is a
    p = C.ukv_chance('p_thunder', np.array([[0.5, np.nan]], np.float32), 600)
    assert 0.1 < p[0, 0] < 0.3 and p[0, 1] == 0                    # an hour's chance is less than three hours'


def test_strikes_are_moved_with_their_storms(world):
    from nova.hyper import chances as C
    s = C.Strikes([(60, 60 - 4 * STEP[0], 120 - 4 * STEP[1]), (5, 110, 70), (90, 10, 10), (3, -5, 7)], world.F)
    assert s.n == 2                                                # one too old, one off the map
    i, j = np.unravel_index(s.old.argmax(), s.old.shape)
    assert abs(i - 60) <= 1.5 and abs(j - 120) <= 1.5 and abs(s.old.max() - 1) < 0.1


def test_the_ukvs_lightning_is_read_for_half_an_hour_either_side():
    from nova.hyper import chances as C
    on, off = np.full((30, 30), 1.0, np.float32), np.zeros((30, 30), np.float32)
    uk = SimpleNamespace(cycles=[0, 1], flash={(0, 1): on, (0, 2): off, (1, 1): off, (1, 2): off})
    f = lambda h: C.flashes(uk, h, (30, 30))[15, 15]
    assert abs(f(0.5) - 0.5) < 1e-6                                # 00:00-01:00, the first run's, all of it; the second has none
    assert abs(f(1.0) - 0.25) < 1e-6                               # half of each hour
    assert f(1.5) == 0 and C.flashes(uk, 9, (30, 30)) is None


def test_the_ground_around_a_place_is_a_disc_as_large_as_the_square():
    from nova.hyper import chances as C
    one = np.zeros((90, 110), bool)
    one[40, 60] = True
    for km, side in ((3, 5), (10, 15), (30, 41)):
        a = C.share(one, km)
        assert a.sum() == pytest.approx(1, abs=1e-3) and a[40, 60] == pytest.approx(1 / side ** 2, rel=0.02)
        assert a[40, 60 - 3] == pytest.approx(a[40, 60 + 3], abs=1e-6) and a[40 - 3, 60] == pytest.approx(a[40, 60 + 3], abs=1e-6)
        c = (side - 1) // 2
        assert a[40 + c, 60 + c] < (0.6 / side ** 2 if side == 5 else 1e-6)                       # the square's corner is outside it
        assert a[40, 60 + c] == pytest.approx(1 / side ** 2, rel=0.02)                            # the middle of its side is not
    assert C.share(np.ones((90, 110), bool), 30).min() > 0.999                                    # the edge of the map is no edge of the rain
    half = np.zeros((90, 110), np.float32)
    half[:, 55:] = 0.5
    assert C.share(half, 10)[45, 100] == pytest.approx(0.5, abs=1e-4)                             # maps of shares, too


# ── storms ───────────────────────────────────────────────────────────────────
def test_storms_are_followed_back_and_forward(world):
    from nova.hyper import storms
    past = [p.copy() for p in world.past]
    for k, p in enumerate(past):
        p *= 0.1                                                  # showers of 0.6 mm/h: nothing to follow
        m = 15 * (k - 6)
        p += blobs(*SHAPE, [(100 + STEP[0] * m / 15, 100 + STEP[1] * m / 15)], 4, 30)
    got = storms.follow(world.F, past, [(5, 100, 101), (12, 99, 100), (50, 100, 100)], lambda i, j: (j, i))
    assert len(got) == 1
    s = got[0]
    assert abs(s['lat'] - 100) < 1 and abs(s['lon'] - 100) < 1 and s['strikes'] == 2 and s['mmh'] > 25
    assert [p[2] for p in s['past']] == [-60, -45, -30, -15] and [p[2] for p in s['next']] == [15, 30, 45, 60]
    assert abs(s['past'][0][1] - 88) < 1.5 and abs(s['next'][-1][1] - 112) < 1.5
    assert abs(s['mph'] - np.hypot(*STEP) * 1.5 * 4 * 0.6214) < 2 and 55 < s['heading'] < 72       # east-north-east


# ── the moving map ───────────────────────────────────────────────────────────
def test_the_moving_map_keeps_the_rain(tmp_path, monkeypatch):
    from nova import store
    from nova.hyper import reel
    monkeypatch.setattr(store, 'DATA', tmp_path)
    rng = np.random.default_rng(3)
    rain = np.where(rng.random((100, 120)) > 0.6, rng.gamma(0.5, 4, (100, 120)), 0).astype(np.float32)
    snow, e, n = np.full((100, 120), 0.25, np.float32), np.full((100, 120), 12.0, np.float32), np.full((100, 120), -7.5, np.float32)
    init = datetime(2026, 12, 22, 18, 15, tzinfo=UTC)
    w = store.RunWriter('hyper', init, {'init_utc': init.isoformat(), 'reel': reel.meta(100, 120)})
    w.frame(0, init.isoformat(), {'p_rain': rain * 0}, {'checks': {}})
    w.packed(0, 'reel', reel.pack(rain, snow, e, n), 'reel')
    p = w.publish('published')
    m = json.loads((p / 'manifest.json').read_text())
    assert m['fields']['reel'] == 'reel' and m['reel']['nx'] == 120 and m['reel']['ny'] == 100
    got = reel.unpack(zlib.decompress((p / 'frames' / '0' / 'reel.bin').read_bytes()), 100, 120)
    r, s, fe, fn = got
    wet = rain >= 0.1
    assert np.abs(r[wet] / rain[wet] - 1).max() < 0.06 and r[rain < 0.02].max() < 0.03
    assert np.allclose(s[wet], 0.25, atol=0.03) and np.allclose(fe, 12, atol=0.3) and np.allclose(fn, -7.5, atol=0.3)      # (snow is only told where something falls)


# ── the pieces round it ──────────────────────────────────────────────────────
def test_a_gap_in_the_radar_leaves_an_empty_picture(monkeypatch):
    from nova.hyper import obs
    now = datetime(2026, 12, 22, 18, 21, tzinfo=UTC)
    gone = {datetime(2026, 12, 22, 17, 30, tzinfo=UTC), datetime(2026, 12, 22, 18, 15, tzinfo=UTC)}

    def read(t):
        if t in gone:
            raise OSError('404')
        return {'time': t}
    monkeypatch.setattr(obs, 'read_radar', read)
    got = [f['time'] for f in obs.latest_radar(now, n=7, gaps=True)]
    assert got[-1] == datetime(2026, 12, 22, 18, 0, tzinfo=UTC) and got[0] == datetime(2026, 12, 22, 16, 30, tzinfo=UTC) and len(got) == 6
    assert len(obs.latest_radar(now, n=7)) == 2                    # without it: the unbroken ones


def test_the_frames_and_the_state_of_the_air():
    from nova.hyper.run import AIR, LEADS
    from nova.hyper.ukv_env import UKVEnvironment, env_hours
    assert len(LEADS) == 49 and LEADS[:3] == (0, 15, 30) and LEADS[-1] == 1440 and set(AIR) <= set(LEADS)
    assert env_hours()[0] == 0 and env_hours()[-1] == 24
    e = UKVEnvironment.__new__(UKVEnvironment)                       # a run from 18:15: its air lies between the UKV's whole hours
    e.init = datetime(2026, 12, 22, 18, tzinfo=UTC)
    e.at_hour = lambda vt: {'t2': np.full((2, 2), (vt - e.init).total_seconds() / 3600, np.float32), 'mu_cape': np.zeros((2, 2), np.float32)}
    at = lambda **k: e.at(e.init + timedelta(**k))['t2'][0, 0]
    assert at(hours=1) == 1 and abs(at(hours=1, minutes=15) - 1.25) < 1e-6 and abs(at(hours=13, minutes=30) - 13.5) < 1e-6
    assert at(hours=24, minutes=45) == 24                            # after the last hour read, that one
    assert set(e.at(e.init + timedelta(minutes=20), ('t2',))) == {'t2'}


def test_snow_follows_the_wet_bulb():
    from nova.hyper.run import snow_share
    k = 273.15
    s = snow_share(np.array([k + 6, k + 2.5, k + 1, k - 2]), np.array([k + 5, k - 6, k + 1, k - 3]))
    assert s[0] < 0.01 and s[1] > 0.8 and 0.2 < s[2] < 0.6 and s[3] > 0.99            # dry air at 2.5 C still brings snow


def test_a_run_is_due_for_every_new_radar_picture(monkeypatch):
    import route_ci as R
    now = datetime(2026, 12, 22, 18, 24, tzinfo=UTC)
    state = {'nova-hyper': {'run_id': 'hyper-20261222T1800Z'}}
    monkeypatch.setattr(R, 'latest', lambda tag: state.get(tag, {}))
    monkeypatch.setattr(R, 'latest_ukv_cycle', lambda now, reach_h=27: None)
    monkeypatch.setattr(R, 'active_jobs', lambda: [])
    radar = {'t': datetime(2026, 12, 22, 18, 15, tzinfo=UTC)}
    monkeypatch.setattr(R, 'newest_radar', lambda now: radar['t'])
    assert R.decide(now)['hyper'] == 'true' and R.decide(now)['hyper_init'].startswith('2026-12-22T18:15')
    state['nova-hyper'] = {'run_id': 'hyper-20261222T1815Z'}
    assert R.decide(now)['hyper'] == 'false'                       # that picture has its run
    radar['t'] = None
    assert R.decide(now)['hyper'] == 'false'                       # no radar, no run
    radar['t'] = datetime(2026, 12, 22, 18, 30, tzinfo=UTC)
    monkeypatch.setattr(R, 'active_jobs', lambda: ['hyper'])
    assert R.decide(now)['hyper'] == 'false'                       # one is being made


def test_a_release_keeps_the_newest_and_one_an_hour():
    from nova import cloud
    now = datetime(2026, 12, 22, 18, 40, tzinfo=UTC)
    names = [f'hyper-{now.replace(minute=0) - timedelta(minutes=15 * k):%Y%m%dT%H%MZ}.tar.gz' for k in range(-2, 60 * 4)]
    left = sorted(set(names) - set(cloud.old_runs('nova-hyper', names, now)))
    assert left[-8:] == sorted(names)[-8:]                         # the newest
    hours = [n for n in left[:-8]]
    assert len(hours) == len({n[6:17] for n in hours}) and all(n[17:19] == '00' for n in hours)       # then one an hour
    assert 46 <= len(hours) <= 51
    assert cloud.old_runs('nova-main', [f'main-2026122{d}T0300Z.tar.gz' for d in range(9)]) == ['main-20261220T0300Z.tar.gz']


def test_lightning_learning_uses_the_frames_own_window(monkeypatch):
    from nova import calibrate
    from nova.grid import Grid
    g = Grid.get('gb1p5km')
    vt = datetime(2026, 12, 22, 18, tzinfo=UTC)
    s = np.array([[(vt + timedelta(minutes=50)).timestamp(), 52.5, -1.5]])
    assert calibrate.observed_events(g, vt, 10, s, radar=False).any()
    assert not calibrate.observed_events(g, vt, 10, s, radar=False, window_min=30).any()


def test_a_ukv_file_that_never_came_takes_its_neighbour():
    from nova.hyper.ukv_rain import hold
    run = {0: 'a', 15: 'b', 45: 'c', 60: 'd', 180: 'e'}
    assert hold(run, [0, 15, 30, 45, 60, 120, 180, 240, 300]) == 3
    assert run[30] == 'b' and run[120] == 'd' and run[240] == 'e' and 300 not in run
    assert hold({}, [0, 15]) == 0
