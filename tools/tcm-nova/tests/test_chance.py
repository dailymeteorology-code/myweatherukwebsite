"""What a chance means (nova/chance.py), the strikes already seen (nova/seen.py), and the UK run's day maps."""
from __future__ import annotations

import json
import sys
import zlib
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from nova import chance as CH, nova3 as N3, seen as SE                 # noqa: E402
from nova.grid import Grid                                              # noqa: E402

UTC = timezone.utc
SPEC = json.loads(N3.COMBINE_FILE.read_text())


# ── the hours of a day ─────────────────────────────────────────────────────────
def test_every_hour_belongs_to_one_day_and_midnights_map_to_both():
    init = datetime(2026, 12, 23, 9, tzinfo=UTC)
    v = [init + timedelta(hours=3 * i) for i in range(33)]
    H = CH.day_hours(v, init)
    assert sorted(H) == [date(2026, 12, d) for d in (23, 24, 25, 26, 27)]
    assert sum(H[date(2026, 12, 23)].values()) == pytest.approx(15) and sum(H[date(2026, 12, 24)].values()) == pytest.approx(24)
    assert H[date(2026, 12, 23)][0] == pytest.approx(1.5)                                      # nothing before the run began
    assert H[date(2026, 12, 23)][5] == pytest.approx(1.5) == H[date(2026, 12, 24)][5]          # midnight's
    assert sum(H[date(2026, 12, 27)].values()) == pytest.approx(10.5)


def test_days_follow_the_clock_when_it_changes():
    init = datetime(2027, 3, 27, 21, tzinfo=UTC)                                               # the clocks go forward on 28 March
    H = CH.day_hours([init + timedelta(hours=3 * i) for i in range(17)], init)
    assert sum(H[date(2027, 3, 28)].values()) == pytest.approx(23) and sum(H[date(2027, 3, 29)].values()) == pytest.approx(24 - 1.5 + 0.0, abs=1.6)
    init = datetime(2026, 10, 24, 20, tzinfo=UTC)                                              # and back on 25 October
    H = CH.day_hours([init + timedelta(hours=3 * i) for i in range(17)], init)
    assert sum(H[date(2026, 10, 25)].values()) == pytest.approx(25)


# ── from the hours to the day ──────────────────────────────────────────────────
def test_a_days_chance_is_more_than_its_likeliest_hours_and_never_less():
    p = [np.full((3, 3), x, np.float32) for x in (.05, .1, .1, .05)]
    d = CH.together(p, [3, 3, 3, 3])
    assert 0.15 < float(d.min()) < 1 - np.prod([1 - .05, 1 - .1, 1 - .1, 1 - .05])
    assert float(CH.together([p[1]], [0.5]).min()) == pytest.approx(0.1)                       # a scrap of a day: its only map
    assert float(CH.together([p[1] * 0], [3]).max()) == 0.0
    more = CH.together(p + [p[1]], [3] * 5)
    assert (more > d).all()


def test_a_whole_days_dangers_stay_within_its_storms():
    rng = np.random.default_rng(1)
    F = {i: {'p_thunder': rng.random((20, 30)).astype(np.float32) ** 3} for i in range(8)}
    for f in F.values():
        f['p_lightning'] = f['p_thunder'] * .3
        f['p_hail'], f['p_wind_damaging'], f['p_tornado_env'] = f['p_thunder'] * .5, f['p_thunder'] * .2, f['p_thunder'] * .01
        f['p_heavy_rain'] = rng.random((20, 30)).astype(np.float32) * .2
        f['p_severe'] = f['p_hail']
    F[0]['p_thunder'][0, 0] = np.nan
    for i in range(8):
        F[i]['p_thunder'][5, 5] = np.nan
    D = CH.whole_day(lambda i, k: F[i].get(k), {i: 3.0 for i in range(8)}, SPEC['day'])
    ok = np.isfinite(D['p_thunder'])
    assert not ok[5, 5] and ok.sum() == ok.size - 1
    top = np.nanmax([F[i]['p_thunder'] for i in range(8)], 0)
    assert (D['p_thunder'][ok] >= top[ok] - 1e-6).all() and (D['p_thunder'][ok] <= 1).all()
    for k in ('p_lightning', 'p_hail', 'p_wind_damaging', 'p_severe'):
        assert (D[k][ok] <= D['p_thunder'][ok] + 1e-6).all()
    assert D['p_hail'][ok] / D['p_thunder'][ok] == pytest.approx(0.5, abs=1e-3)                # the same share in every hour is the day's
    assert (D['p_severe'][ok] >= np.maximum(D['p_hail'], D['p_wind_damaging'])[ok] - 1e-6).all()
    assert CH.whole_day(lambda i, k: None, {0: 3.0}) == {}


def test_agreement():
    a = np.full((2, 2), .2, np.float32)
    u, c = CH.agreement([a, a, a], 0)
    assert float(u.max()) == 0 and float(c.min()) == 1
    u, c = CH.agreement([a * 0, a * 5], 48)
    assert float(u.min()) == pytest.approx(.5) and float(c.max()) == 0
    n = a.copy()
    n[0, 0] = np.nan
    u, c = CH.agreement([n, n], 10)
    assert np.isnan(u[0, 0]) and np.isnan(c[0, 0]) and np.isfinite(u[1, 1])


# ── the strikes already seen ───────────────────────────────────────────────────
G = Grid.get('gb2km')
INIT = datetime(2026, 12, 23, 9, tzinfo=UTC)
NEAR = lambda q: N3.lightning_10km(q, SPEC)                         # noqa: E731


def storm(n, minutes, lat=57.5, lon=-6.0, whole=True):
    rng = np.random.default_rng(2)
    t = INIT.timestamp() - 60 * np.linspace(minutes[0], minutes[1], n)
    return {'strikes': np.c_[t, lat + rng.normal(0, .05, n), lon + rng.normal(0, .08, n)], 'whole': whole}


def at(a, lat, lon):
    lo, la = G.lonlat
    i = np.unravel_index(np.argmin((la - lat) ** 2 + ((lo - lon) * .55) ** 2), la.shape)
    return float(a[i])


def test_the_lightning_already_seen_raises_the_chance_about_it_and_is_no_forecast_of_itself():
    p, w = np.full(G.shape, .06, np.float32), np.zeros(G.shape, np.float32)
    q, r = SE.chance(storm(80, (2, 80)), INIT, 0, G, w, w, SPEC['seen'], NEAR)(p)
    assert .12 < at(q, 57.5, -6.0) < .6 and at(q, 57.5, -6.0) > 5 * at(q, 52.0, -1.0) and (r <= q + 1e-6).all()
    s = [at(q, 57.5 + km / 111, -6.0) for km in range(0, 121, 10)]                             # falling away from it, with no edge anywhere
    assert all(b <= a + 1e-4 and b > .6 * a for a, b in zip(s, s[1:])) and s[-1] < .5 * s[0]
    one, _ = SE.chance(storm(1, (30, 30)), INIT, 0, G, w, w, SPEC['seen'], NEAR)(p)
    assert at(q, 52.0, -1.0) < at(one, 57.5, -6.0) <= at(q, 57.5, -6.0) + .02                  # a lone strike says less
    assert SE.chance(storm(80, (2, 80)), INIT, 6, G, w, w, SPEC['seen'], NEAR) is None and SE.chance(None, INIT, 0, G, w, w, SPEC['seen'], NEAR) is None


def test_the_strikes_are_carried_with_the_wind():
    p, w = np.full(G.shape, .06, np.float32), np.zeros(G.shape, np.float32)
    q, _ = SE.chance(storm(120, (2, 60)), INIT, 3, G, w + 15, w, SPEC['seen'], NEAR)(p)        # 15 m/s from the west: some 190 km by then
    x = 190 / (111.2 * np.cos(np.radians(57.5)))
    assert at(q, 57.5, -6.0 + x) > 2 * at(q, 57.5, -6.0) and at(q, 57.5, -6.0 + x) > .1


def test_no_strikes_hold_the_chance_back_only_when_every_network_was_heard():
    p, w = np.full(G.shape, .06, np.float32), np.zeros(G.shape, np.float32)
    quiet = {'strikes': np.zeros((0, 3)), 'whole': True}
    q, _ = SE.chance(quiet, INIT, 0, G, w, w, SPEC['seen'], NEAR)(p)
    assert float(q.max()) < .03
    q, _ = SE.chance(dict(quiet, whole=False), INIT, 0, G, w, w, SPEC['seen'], NEAR)(p)
    assert float(q.min()) >= .06 - 1e-6
    off = p.copy()
    off[:, :50] = 0
    q, _ = SE.chance(quiet, INIT, 0, G, w, w, SPEC['seen'], NEAR)(off)
    assert float(q[:, :50].max()) == 0


def test_a_run_goes_on_without_the_record_of_strikes(monkeypatch):
    def no(*a, **k):
        raise OSError('down')
    monkeypatch.setattr(SE, 'get', no)
    assert SE.before(INIT) is None


def test_the_record_is_read_week_by_week_and_a_silent_network_noticed(monkeypatch):
    asked = []

    def get(url, tries=3):
        asked.append(url)
        if 'summary' in url:
            return json.dumps({'feeds': {'metoffice': {'status': 'live'}, 'blitzortung': {'status': 'down'}}}).encode()
        t = int(url.split('from=')[1].split('&')[0])
        return json.dumps({'fields': ['time_ms', 'lat', 'lon', 'src'], 'thinned': 0, 'strikes': [t + 1000, 57.0, -5.0, 1]}).encode()
    monkeypatch.setattr(SE, 'get', get)
    s = SE.site_strikes(INIT - timedelta(days=16), INIT)
    assert s.shape == (3, 3) and len(asked) == 3 and s[0, 0] == pytest.approx((INIT - timedelta(days=16)).timestamp() + 1)
    assert SE.silent('uk') == ['blitzortung'] == SE.silent('europe')
    st = SE.before(INIT)                                                                       # a run of the past: the record is what it is
    assert st['whole'] and len(st['strikes']) == 1


# ── the UK run put together ────────────────────────────────────────────────────
def test_the_uk_run_is_put_together_with_whole_day_chances(tmp_path, monkeypatch):
    from nova import store, v5_run as R
    from route_ci import MAIN_ENGINE
    monkeypatch.setattr(store, 'DATA', tmp_path)
    init = datetime(2026, 12, 23, 21, tzinfo=UTC)
    d = tmp_path / 'main' / 'main-20261223T2100Z.partial'
    d.mkdir(parents=True)
    frames = []
    for i in range(33):
        fd = d / 'frames' / str(180 * i)
        fd.mkdir(parents=True)
        p = np.full(G.shape, .04 if i % 8 else .12, np.float32)
        F = {'p_thunder': p, 'p_lightning': p * .2, 'p_hail': p * .1, 'p_wind_damaging': p * .1, 'p_tornado_env': p * 0, 'p_severe': p * .1,
             'precip': p * 0 + .5, 'mu_cape': p * 0 + 10 * i, 'cape_cold': p * 0 + i, 'confidence': p * 0 + .9 - .01 * i}
        for k, a in F.items():
            (fd / f'{k}.bin').write_bytes(zlib.compress(a.astype(np.float16).tobytes(), 1))
        frames.append({'lead_min': 180 * i, 'lead_h': 3 * i, 'valid': (init + timedelta(hours=3 * i)).isoformat(),
                       'stats': {k: {'min': float(a.min()), 'max': float(a.max()), 'nan_frac': 0.0, 'dtype': 'float16'} for k, a in F.items()}})
    out = R.finish('main', init, 96, 3, d, frames, {}, 0.0)
    m = json.loads((Path(out) / 'manifest.json').read_text())
    assert m['status'] == 'published' and m['engine_version'].startswith(MAIN_ENGINE)
    assert m['chance']['km'] == 40 and m['chance']['near_km'] == 10 and m['chance']['day']['thunder'] == SPEC['day']['thunder']
    read = lambda day, k: np.frombuffer(zlib.decompress((Path(out) / 'days' / day / f'{k}.bin').read_bytes()), np.float16).reshape(G.shape)    # noqa: E731
    whole = float(read('2026-12-25', 'p_thunder').max())
    assert .25 < whole < 1 - .96 ** 7 * .88 + .01 and [x['date'] for x in m['days']] == [f'2026-12-{q}' for q in (23, 24, 25, 26, 27)]
    assert float(read('2026-12-23', 'p_thunder').max()) == pytest.approx(.12, abs=.002)        # three hours of that day are left
    assert float(read('2026-12-25', 'cape_cold').max()) == 16 and float(read('2026-12-25', 'confidence').max()) == pytest.approx(.74, abs=.01)
    new = [np.frombuffer(zlib.decompress((Path(out) / 'frames' / str(180 * i) / 'p_initiation.bin').read_bytes()), np.float16).max() for i in (0, 7, 8, 9)]
    assert new[0] == 0 and new[2] == pytest.approx(.08, abs=.002) and new[1] == new[3] == 0
    assert m['fields']['p_initiation'] == 'float16' and m['peaks']['p_thunder'] == pytest.approx(whole, abs=.002)
