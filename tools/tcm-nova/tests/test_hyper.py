"""Hyper-Short 4 (nova/hyper): the rain, the chances, the tracks, the moving map's files and when a run is due.

    python -m pytest tools/tcm-nova/tests/test_hyper.py -q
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
    from nova.hyper import engine4 as E4
    past = [truth(m) for m in range(-90, 1, 15)]
    leads = [-60, -30, 0] + list(range(15, 481, 15))
    run = {m: truth(m, (0, -9)) for m in leads}
    runs = [run, {m: truth(m, (1, -8)) for m in leads}, {m: truth(m, (0, -10)) for m in leads}]
    return SimpleNamespace(truth=truth, past=past, runs=runs, F=E4.Forecast(past, runs), E4=E4)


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
    assert 5 < np.median(F.shift[0][1][world.E4.down(wet, world.E4.B) > 0.5]) < 12                  # about 9 cells, eastwards


def test_without_the_ukv_or_without_the_radar_there_is_still_a_forecast(world):
    F = world.E4.Forecast(world.past, [])
    assert np.isfinite(F.rain(60)).all() and F.rain(60).max() > 1
    r, d = world.F.rain(480, detail=True)                          # the radar's part has run out
    assert d['radar'] is None and d['share'] == 0 and np.isfinite(r).all() and r.max() > 1


def test_where_the_radar_cannot_see_the_ukv_stands_in(world):
    past = [p.copy() for p in world.past]
    for p in past:
        p[:, 150:] = np.nan
    F = world.E4.Forecast(past, world.runs)
    r = F.rain(0)
    assert np.isfinite(r).all()
    assert r[100:150, 160:].max() > 1                              # the shower at (120, 160), from the UKV
    ok = np.isfinite(past[-1]) & (np.arange(SHAPE[1]) < 80)
    assert np.allclose(r[ok], past[-1][ok], atol=0.06)             # and the radar itself wherever it sees well
    seen = np.isfinite(past[-1])
    assert (r[seen] >= past[-1][seen] - 0.06).all()                # near the limit of its sight it misses rain: that is added, never taken away


def test_near_the_limit_of_its_sight_the_radar_is_not_taken_at_its_word(world):
    """There it shows a fifth of the rain: a dry picture is no sign of dry ground. Well inside it is."""
    E4, past = world.E4, [np.zeros(SHAPE, np.float32) for _ in range(7)]
    for p in past:
        p[:, 150:] = np.nan
    rows = range(16, 180, 27)
    u = blobs(*SHAPE, [(i, j) for i in rows for j in (60, 142)])   # 90 cells (135 km) inside the limit, and 8 (12 km)
    F = E4.Forecast(past, [{m: u for m in [-60, -30, 0] + list(range(15, 481, 15))}])
    r = F.rain(0)
    assert sum(r[i, 142] > 1 for i in rows) >= 4 and r[:, :75].max() == 0          # which of them is drawn by lot
    assert (np.diff(F.shows[0, :150]) <= 1e-6).all() and F.shows[0, 20] == 1 and F.shows[0, 149] < 0.1


def test_a_missing_picture_does_not_stop_it(world):
    past = [p.copy() for p in world.past]
    past[4][:] = np.nan
    r = world.E4.Forecast(past, world.runs).rain(30)
    assert np.corrcoef(r.ravel(), world.truth(30).ravel())[0, 1] > 0.9


def test_the_radar_hands_over_to_the_ukv_step_by_step(world):
    share = [world.F.rain(l, detail=True)[1]['share'] for l in (15, 60, 120, 180, 240, 300)]
    assert share[0] > 0.7 and share[-1] == 0 and all(a >= b for a, b in zip(share, share[1:])) and 0.2 < share[3] < 0.8
    assert 1.5 < world.F.handover() < 4
    trust = [world.F.trust(l) for l in range(0, 1441, 15)]
    assert trust[0] == 1 and all(a >= b for a, b in zip(trust, trust[1:])) and trust[-1] > 0


def test_a_shower_passes_as_a_whole(world):
    """A shower has one time to pass at, and so has the ground round it; wide rain keeps the times of its places."""
    F = world.F
    t = np.add.outer(np.arange(SHAPE[0]), np.arange(SHAPE[1])).astype(np.float32)
    wet = np.zeros(SHAPE, bool)
    wet[50:56, 50:56] = True                                       # 9 km across
    a = F.whole(wet, t)
    assert np.ptp(a[48:58, 48:58]) < 0.6 and abs(a[52, 52] - 105) < 1 and np.allclose(a[:30, :30], t[:30, :30])
    wide = np.zeros(SHAPE, bool)
    wide[40:140, 40:140] = True                                    # 150 km
    assert np.allclose(F.whole(wide, t), t, atol=1e-3)


def test_what_passes_leaves_no_gap(world):
    """Where both have rain, the one turns into the other: at no time is there less than the lesser of the two."""
    a, b, t = np.full((5, 5), 2.0, np.float32), np.full((5, 5), 1.0, np.float32), np.full((5, 5), 100.0, np.float32)
    P = world.F._pass_on
    got = [float(P(a, b, t, t, l)[0, 0]) for l in range(60, 141, 5)]
    assert got[0] == 2 and got[-1] == 1 and all(x >= y - 1e-6 for x, y in zip(got, got[1:]))
    dry = np.full((5, 5), -3.0, np.float32)
    assert (P(a, dry, t, t, 60) == 2).all() and (P(a, dry, t, t, 140) < 0).all() and (P(dry, b, t, t, 60) < 0).all() and (P(dry, b, t, t, 140) == 1).all()


def test_an_hourly_run_gives_way_to_the_one_that_goes_further(world):
    far = {m: world.truth(m, (0, -9)) * 3 for m in [-60, -30, 0] + list(range(15, 721, 15))}
    F = world.E4.Forecast(world.past, [world.runs[0], far])
    top = lambda l: float(world.E4.unlog(F.ukv(l)).max())         # noqa: E731
    assert F.reach == [480, 720] and top(300) < 6 and top(480) > 9 and top(720) > 9
    assert world.F.ukv(495) is None                                # nothing goes that far here


def test_what_moves_in_from_beyond_the_map_is_there(world):
    """With a margin the forecast is the map's part of the same one made on the wider ground: nothing is cut or smeared at the map's edge."""
    m, E4 = 24, world.E4
    inner = lambda a: a[m:-m, m:-m]                                # noqa: E731
    F = E4.Forecast(world.past, world.runs, margin=m)
    assert F.shape == inner(world.past[0]).shape and F.dy.shape == F.shape
    for l in (0, 30, 180, 480):
        r, d = F.rain(l, detail=True)
        other = inner(world.F.rain(l))
        assert r.shape == F.shape and np.corrcoef(r.ravel(), other.ravel())[0, 1] > (0.98 if l < 60 else 0.85), l
        if l == 0:
            assert np.allclose(r, other, atol=0.05)
        assert all(a.shape == F.shape for a in [b for _, b in d['runs']] + ([d['radar']] if d['radar'] is not None else []))
    one = np.zeros(SHAPE, np.float32)
    one[60, m - 2] = 1                                             # two cells off the map's western edge, an hour later ten inside it
    i, j = np.unravel_index(F.carried(one, 60).argmax(), F.shape)
    assert abs(i - (60 - m + 4 * STEP[0])) <= 1.5 and abs(j - (4 * STEP[1] - 2)) <= 1.5


def test_the_same_day_draws_the_same_lots(world):
    a, b, c = (world.E4.Forecast(world.past, world.runs, seed=s).rain(150) for s in (20261223, 20261223, 7))
    assert (a == b).all() and (a != c).any()


def test_amounts_keep_the_rates_they_should(world):
    E4, rng = world.E4, np.random.default_rng(2)
    f, t = rng.random((60, 70)).astype(np.float32), np.sort(rng.gamma(0.3, 2.0, 60 * 70)).astype(np.float32)
    m = E4.match(f, t)
    assert np.allclose(np.sort(m.ravel()), t, atol=2e-2 * t.max()) and (np.argsort(m.ravel(), kind='stable') == np.argsort(f.ravel(), kind='stable')).mean() > 0.9
    assert abs(m.mean() - t.mean()) < 0.01 * t.mean()
    L = E4.latent(E4.lograin(world.past[-1]))
    assert np.allclose(E4.unlog(E4.rain_of(L)), world.past[-1], atol=0.01) and L.min() >= -E4.FAR_KM / E4.DRY_KM
    wet = [float((E4.widened(L, c) > 0).mean()) for c in (-1, 0, 0.4)]
    assert wet[0] < wet[1] < wet[2] and abs(E4.widened(L, 0.4).max() / L.max() - 1) < 0.01             # wider, its peaks the same


def test_the_distances_are_exact():
    from scipy import ndimage
    from nova.hyper import engine4 as E4
    rng = np.random.default_rng(5)
    ok = rng.random((70, 90)) > 0.995
    assert np.allclose(E4.distance(ok), ndimage.distance_transform_edt(~ok), atol=1e-3)
    lab, n = ndimage.label(ok)
    d, who = E4._near(lab.astype(np.int32))
    i, j = ndimage.distance_transform_edt(lab == 0, return_indices=True)[1]
    mine = np.array([[np.hypot(*(np.argwhere(lab == who[a, b]) - (a, b)).T).min() for b in range(0, 90, 7)] for a in range(0, 70, 7)])
    assert np.allclose(mine, d[::7, ::7], atol=1e-3) and (lab[i, j] > 0).all()
    assert E4.distance(np.zeros((9, 9), bool)).min() > 1e5


def test_speckle_goes_and_small_showers_stay():
    from nova.hyper.engine4 import clean_radar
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
    for name in ('p_rain', 'p_heavy_rain', 'p_lightning'):
        for lead in (0, 30, 60, 120, 240, 360):
            n = len(s[name]['radar']['coef'][0]) - 1
            none = [np.full((2, 2), -5.5 if name.startswith('p_') and i not in range(0) else 0, np.float32) for i in range(n)]
            if name == 'p_lightning':
                quiet = [np.full((2, 2), v, np.float32) for v in (-3.9, -3.9, -3.9, -5.5, -5.5, -5.5, -5.5, 0.0, 0.0, 0.0)]
                busy = [np.full((2, 2), v, np.float32) for v in (2.0, 2.0, 2.0, -1.0, -2.0, 1.0, -0.5, 2.0, 9.0, 6.5)]
            else:
                quiet, busy = none, [np.full((2, 2), 3.0, np.float32) for _ in range(n)]
            a, b = C.chance(name, quiet, lead), C.chance(name, busy, lead)
            assert (a >= 0).all() and (b <= 1).all() and a.max() < 0.05 and b.min() > 5 * a.max(), (name, lead, a.max(), b.min())
        # lightning is so rare that the squared error says little of its chances: they are judged by the log score, as they were fitted
        by = 'log' if name == 'p_lightning' else 'brier'
        assert min(c[by] for c in s[name]['checked'] if c['lead'] <= 240) > 0


def test_a_chance_passes_from_the_radar_to_the_ukv():
    from nova.hyper import chances as C
    a, b = np.full((2, 2), 0.4, np.float32), np.full((2, 2), 0.1, np.float32)
    assert (C.hand_over(a, b, 60, (180, 420)) == a).all() and (C.hand_over(a, b, 600, (180, 420)) == b).all()
    mid = C.hand_over(a, b, 300, (180, 420))
    assert 0.1 < mid[0, 0] < 0.4
    assert C.hand_over(None, b, 60, (180, 420)) is b and C.hand_over(a, None, 900, (180, 420)) is a
    p = C.close_by(np.array([[0.5, 0.1, 0.0]], np.float32))
    assert 0.3 > p[0, 0] > p[0, 1] > 0.001 and p[0, 2] == 0        # 10 km and a quarter of an hour is far less than 40 km and three hours


def test_the_chance_of_a_storm_is_novas_with_the_strikes_seen(world):
    """What it means is the Main Run's; near strikes it is raised, where they are carried to; after four and a half hours it is NOVA's alone."""
    from nova.grid import Grid
    from nova.hyper import chances as C
    from nova.nova3 import combine_spec
    G, k = Grid('t', 'EPSG:27700', 300000.0, 300000.0, 1500.0, SHAPE[1], SHAPE[0]), combine_spec()['seen']
    init = datetime(2026, 12, 23, 18, tzinfo=UTC)
    from pyproj import Transformer
    lon, lat = Transformer.from_crs(G.crs, 'EPSG:4326', always_xy=True).transform(G.x0 + 60 * G.dx, G.y0 + 60 * G.dx)
    seen = {'strikes': np.array([[init.timestamp() - 60 * a, lat, lon] for a in (2, 5, 9, 14, 20, 26)]), 'whole': True}
    nova = np.full(SHAPE, 0.05, np.float32)
    now, soon, late = (C.storm(nova, seen, init, l, world.F, G, k) for l in (0, 180, 285))
    assert 0.6 > now[60, 60] > 0.12 and now[190, 200] < 0.05 and soon[60 + 12 * 1, 60 + 12 * 3] > 0.1 > soon[190, 200] and (late == nova).all()
    assert (C.storm(nova, None, init, 0, world.F, G, k) == nova).all()              # no strikes to be had
    assert C.EVENTS['p_thunder'] == {'km': 40.0, 'min': 90}
    from nova import seen as SN
    for l, w in ((0, '0'), (180, '3')):                                            # at the Main Run's own times, its own numbers
        n = SN.numbers(k, l)
        assert all(abs(n[a] - k['maps'][w][a]) < 1e-9 for a in n)


def test_strikes_are_moved_with_their_storms(world):
    from nova.hyper import chances as C
    s = C.Strikes([(60, 60 - 4 * STEP[0], 120 - 4 * STEP[1]), (5, 110, 70), (90, 10, 10), (3, -5, 7)], world.F)
    assert s.n == 2                                                # one too old, one off the ground that is read
    wide = C.Strikes([(3, -5, 7)], world.E4.Forecast(world.past, world.runs, margin=24))
    assert wide.n == 1 and wide.new.shape == SHAPE                 # in the margin it counts: it may move in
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


def test_a_storms_dangers_are_those_of_the_air_within_25_miles():
    from nova.hyper.ukv_env import near_storms
    p, hail = np.full((160, 160), 0.4, np.float32), np.full((160, 160), 0.02, np.float32)
    hail[80, 80] = 0.9                                               # one square of unstable air between the showers
    s = near_storms({'p_hail': hail}, p, 1500)['p_hail']
    assert s.dtype == np.float32 and s.max() < 0.03 and s[20, 20] == pytest.approx(0.02, abs=1e-4)
    p[:, 80:] = 0                                                    # no storm there: what they would bring does not count
    hail[:, 80:] = 0.5
    s = near_storms({'p_hail': hail}, p, 1500)['p_hail']
    assert s[80, 78] == pytest.approx(0.02, abs=1e-3) and s[80, 150] == pytest.approx(0.5, abs=1e-3) and np.isfinite(near_storms({'a': np.full((9, 9), np.nan)}, np.full((9, 9), np.nan), 1500)['a']).all()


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


def test_learning_puts_a_strike_where_it_was_and_counts_only_what_was_still_to_come():
    from pyproj import Transformer
    from nova import calibrate, verify
    from nova.grid import Grid
    vt = datetime(2026, 12, 22, 18, tzinfo=UTC)
    at = lambda la, lo, minutes: np.array([[(vt + timedelta(minutes=minutes)).timestamp(), la, lo]])       # noqa: E731
    for name in ('gb2km', 'gb1p5km'):
        g = Grid.get(name)
        for la, lo in ((51.5, -0.12), (57.3, -6.3), (52.6, 1.3)):                           # London, Skye, Norwich
            x, y = Transformer.from_crs('EPSG:4326', g.crs, always_xy=True).transform(lo, la)
            i, j = np.argwhere(calibrate.observed_events(g, vt, 20, at(la, lo, 5), radar=False)).mean(0)
            assert abs(i + 0.5 - (y - g.y0) / g.dx) < 1 and abs(j + 0.5 - (x - g.x0) / g.dx) < 1, (name, la, lo, i, j)
    g = Grid.get('gb2km')
    early, late = at(52.5, -1.5, -20), at(52.5, -1.5, 20)                                   # a run made at vt: the first was over by then
    assert calibrate.observed_events(g, vt, 20, early, radar=False).any() and not calibrate.observed_events(g, vt, 20, early, radar=False, since=vt).any()
    assert calibrate.observed_events(g, vt, 20, late, radar=False, since=vt).any()
    assert (verify.struck(g, late, vt, 40, since=vt) == calibrate.observed_events(g, vt, 20, late, radar=False)).all()
    outside = at(52.5, 5.6, 0)                                                              # Holland: beyond the map's edge
    x, _ = Transformer.from_crs('EPSG:4326', g.crs, always_xy=True).transform(5.6, 52.5)
    beyond = (x - g.x0) / g.dx - g.nx
    assert 0 < beyond, beyond
    got = calibrate.observed_events(g, vt, int(beyond) + 6, outside, radar=False)
    assert got[:, -1].any() and not got[:, :-20].any()


def test_what_is_written_for_the_site_can_be_read_there(tmp_path):
    """One NaN in it, and neither the site nor a browser can read any of a file: so the learning's report of a whole day never showed."""
    from nova import learn, store
    f = tmp_path / 'report.json'
    store._write_json(f, {'a': float('nan'), 'b': [1.5, float('inf'), {'c': np.float64('nan'), 'd': 'NaN'}], 'e': (1, 2), 'f': None, 'g': True})
    assert json.loads(f.read_text(), parse_constant=lambda c: pytest.fail(c)) == {'a': None, 'b': [1.5, None, {'c': None, 'd': 'NaN'}], 'e': [1, 2], 'f': None, 'g': True}
    assert learn._avg([1.0, float('nan'), 2.0]) == 1.5 and learn._avg([float('nan')]) is None


def test_the_learning_finds_the_air_where_a_run_keeps_it(tmp_path, monkeypatch):
    """Hyper-Short keeps the state of the air with some of its frames; the others name one (`env_lead`). The nightly learning asked every
    frame for it, and stopped at the first that had none: nothing was learned from 24 December 2026 until this was put right."""
    from nova import calibrate, chance, learn, store, terrain
    from nova.grid import Grid
    monkeypatch.setattr(learn, 'DATA', tmp_path)
    monkeypatch.setattr(store, 'DATA', tmp_path)
    monkeypatch.setattr(terrain, 'load', lambda name: {'landform_class': np.zeros(Grid.get(name).shape, np.int8), 'land_frac': np.ones(Grid.get(name).shape, np.float32)})
    monkeypatch.setattr(learn.ai_cal, 'static_fields', lambda terr, reg: {'region': reg})
    g = Grid.get('gb1p5km')
    t0 = datetime(2026, 12, 24, 6, tzinfo=UTC)
    run = tmp_path / 'hyper' / f'hyper-{t0:%Y%m%dT%H%MZ}'
    row, col = 300, 300                                                                     # the storm there, forecast an hour and two ahead
    p = np.zeros(g.shape, np.float16)
    p[row - 40:row + 40, col - 40:col + 40] = 0.6
    frames = []
    for lead, keeper in ((0, 0), (60, 0), (120, 120)):
        d = run / 'frames' / str(lead)
        d.mkdir(parents=True)
        (d / 'p_thunder.bin').write_bytes(zlib.compress(p.tobytes(), 1))
        if lead == keeper:
            (d / 'mu_cape.bin').write_bytes(zlib.compress(np.full(g.shape, 100 + lead, np.float16).tobytes(), 1))
        frames.append({'lead_min': lead, 'lead_h': lead / 60, 'env_lead': keeper, 'valid': (t0 + timedelta(minutes=lead)).isoformat(),
                       'neighbourhood_km': chance.KM, 'window_min': 30})
    (run / 'manifest.json').write_text(json.dumps({'init_utc': t0.isoformat(), 'engine_version': calibrate.CAL_ENGINES['hyper'], 'frames': frames,
                                                   'fields': {'p_thunder': 'float16', 'mu_cape': 'float16', 'ml_cin': 'float16'},
                                                   'grid': {'nx': g.nx, 'ny': g.ny, 'x0': g.x0}}))
    lon, lat = g.lonlat
    strikes = np.array([[(t0 + timedelta(minutes=m)).timestamp(), lat[row, col], lon[row, col]] for m in (62, 118)])
    res, rows = learn.analyse_product('hyper', t0.date(), strikes, t0 + timedelta(hours=30))
    assert not rows and sum(s['hits'] for s in res['scores_by_window'].values()) > 0
    assert res['diagnosis']['hit']['mu_cape'] == 160 and 'ml_cin' not in res['diagnosis']['hit']      # 100 of the first hour's keeper, 220 of the second's own


def test_a_ukv_file_that_never_came_takes_its_neighbour():
    from nova.hyper.ukv_rain import hold
    run = {0: 'a', 15: 'b', 45: 'c', 60: 'd', 180: 'e'}
    assert hold(run, [0, 15, 30, 45, 60, 120, 180, 240, 300]) == 3
    assert run[30] == 'b' and run[120] == 'd' and run[240] == 'e' and 300 not in run
    assert hold({}, [0, 15]) == 0
