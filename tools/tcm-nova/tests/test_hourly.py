"""TCM NOVA hour by hour (nova/hourly.py).

    python -m pytest tools/tcm-nova/tests/test_hourly.py -q
"""
import json
import sys
import zlib
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pytest
from pyproj import Transformer

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from nova import chance as CH                # noqa: E402
from nova import dangers as DG               # noqa: E402
from nova import hourly as H                 # noqa: E402
from nova import nova3 as N3                 # noqa: E402
from nova import store                       # noqa: E402
from nova import ukv_flash as UF             # noqa: E402
from nova.grid import Grid                   # noqa: E402

UTC = timezone.utc
INIT = datetime(2026, 12, 22, 9, tzinfo=UTC)
FINE, WIDE = Grid.get('gb2km'), Grid.get('storm10km')


# ── the times ────────────────────────────────────────────────────────────────
def test_every_half_hour_for_twelve_hours_and_then_every_hour():
    t = H.steps(96 * 60)
    assert t[:4] == [0, 30, 60, 90] and t[23:26] == [690, 720, 780] and t[-1] == 5760 and len(t) == 24 + 85
    assert H.steps(100) == [0, 30, 60, 90] and H.steps(765)[-2:] == [690, 720]


@pytest.mark.parametrize('start, hours', [(datetime(2026, 12, 22, 14, tzinfo=UTC), 24), (datetime(2027, 3, 26, 3, tzinfo=UTC), 23), (datetime(2026, 10, 23, 5, tzinfo=UTC), 25)])
def test_the_times_of_a_day_add_up_to_its_hours(start, hours):
    leads = H.steps(96 * 60)
    D = CH.day_hours([start + timedelta(minutes=m) for m in leads], start, H.reaches(leads))
    days = sorted(D)
    whole = [round(sum(D[d].values()), 6) for d in days[1:-1]]
    assert 24 in whole and (hours == 24 or hours in whole)                                   # the clocks change on one of them
    assert set(whole) <= {24, hours}
    assert sum(D[days[0]].values()) == pytest.approx((datetime(days[1].year, days[1].month, days[1].day, tzinfo=CH.LONDON) - start).total_seconds() / 3600)


# ── the chance ───────────────────────────────────────────────────────────────
def test_from_three_hours_to_one_and_back():
    x = np.linspace(-9, 5, 57)
    for first in (False, True):
        z = H.one_hour(x, first)
        assert np.allclose(H.three_hours(z, first), x) and (np.diff(z) > 0).all()
    p3, p1 = N3.expit(x), N3.expit(H.one_hour(x))
    assert (p1 < p3).all() and (p1 > p3 / 3.5)[p3 > .01].all()                               # an hour's chance is less, but never less than its share of the time by much
    assert (N3.expit(H.one_hour(x, True)) < p1).all()                                        # half of the first hour is over
    assert (H.within_10km(H.one_hour(x)) <= p1).all()


def test_the_lightning_just_seen_says_less_and_less():
    t = H.hour_spec()['seen']
    k = H.numbers(t['ahead_h'][2])
    assert all(k[n] == pytest.approx(t[n][2]) for n in H.COEF)
    assert H.numbers(t['ahead_h'][-1]) is None and H.numbers(t['ahead_h'][-1] - .01) is not None
    assert H.numbers(0)['carry_h'] == .25 and H.numbers(2)['carry_h'] == 2                   # the middle of what is still to come
    late = H.numbers(2, late_h=.5)
    assert all(late[n] == pytest.approx(H.numbers(1.5)[n]) for n in H.COEF) and late['carry_h'] == 2
    say = [H.numbers(h)['fresh'] for h in t['ahead_h'][:-1]]
    assert say[0] == max(say) and say[-1] < say[0] / 2
    end = {n: t[n][-1] for n in H.COEF}                                                      # by the last of them nothing any more, so no step there
    assert end == dict(end, const=0, p=1, fresh=0, near=0, wide=0, low_near=0, low_wide=0, any=0, low_any=0) and end['top'] == H.hour_spec()['slope'] and t['top_from'] == H.hour_spec()['from']


# ── one time ─────────────────────────────────────────────────────────────────
def ends(grid, p3, share=.1, hail=.2, hail_share=None):
    one = np.ones(grid.shape, np.float32)
    x = np.log(p3 / (1 - p3)) * one
    return {'x': x.astype(np.float32), 'u': 10 * one, 'v': 0 * one, 'n': 5, 'shares': {k: share * one for k in H.SHARES}, 'dens': .01 * one,
            'rain': .3 * one, **({'hail_share': hail_share * one} if hail_share else {'hail': hail * one})}


def near3(p):
    return N3.lightning_10km(p, N3.combine_spec())


def test_a_time_between_two_of_the_run():
    A, B = ends(FINE, .1), ends(FINE, .4)
    B['x'][:5] = np.nan
    f, note = H.compose(A, B, 1 / 3, 240, INIT, FINE, None, near3)
    x = np.log(.1 / .9) + (np.log(.4 / .6) - np.log(.1 / .9)) / 3
    p = N3.expit(H.one_hour(x))
    assert np.isnan(f['p_thunder'][:5]).all() and f['p_thunder'][5:] == pytest.approx(p, abs=1e-5) and f['p_heavy_rain'][9, 9] == pytest.approx(.3)
    # the three hours' chances that go with it, by which the site names the risk
    most = H.highest_three(f, False, FINE)
    assert not note and set(most) == {'three'} and most['three']['p_thunder'] == pytest.approx(N3.expit(x), abs=1e-3)
    assert most['three']['p_severe'] == pytest.approx(f['p_severe'][9, 9] * N3.expit(x) / p, abs=1e-3)
    assert f['p_hail'][9, 9] == pytest.approx(.1 * p, abs=1e-5) and (f['p_lightning'][5:] < f['p_thunder'][5:]).all()
    assert f['p_severe'][9, 9] == pytest.approx(DG.severe({k: float(f[k][9, 9]) for k in H.SHARES}), abs=1e-5)
    assert set(f) == set(H.FIELDS)
    # as the three-hour maps have it: the chance it came from
    g = H.as_three(f, False, near3)
    assert g['p_thunder'][9, 9] == pytest.approx(N3.expit(x), abs=1e-4) and g['p_hail'][9, 9] == pytest.approx(.1 * N3.expit(x), abs=1e-4)
    assert g['p_hail_any'][9, 9] == pytest.approx(.2, abs=1e-5) and np.isnan(g['p_thunder'][:5]).all()


def test_storms_seen_raise_it_and_silence_lowers_it():
    A = ends(FINE, .05)
    lon, lat = FINE.lonlat
    i, j = np.unravel_index(np.argmin((lat - 53) ** 2 + (lon + 1) ** 2), lat.shape)
    t, rng = INIT.timestamp() - np.linspace(60, 1500, 40), np.random.default_rng(1)          # forty strikes in 25 minutes, some 40 km across
    here = np.stack([t, 53 + rng.uniform(-.18, .18, 40), -1 + rng.uniform(-.3, .3, 40)], 1)
    one, none = here[:1], np.zeros((0, 3))
    p = {}
    for name, st in (('alone', None), ('storm', {'strikes': here, 'whole': True}), ('one', {'strikes': one, 'whole': True}), ('quiet', {'strikes': none, 'whole': True}), ('deaf', {'strikes': none, 'whole': False})):
        p[name] = [H.compose(A, A, 0, m, INIT, FINE, st, near3)[0]['p_thunder'] for m in (0, 60, 600)]
    q = lambda name, k: float(p[name][k][i, j + 18 * k])                                     # noqa: E731  (36 km an hour downwind)
    assert q('storm', 0) > .5 and q('storm', 1) > .4 and q('storm', 0) > q('storm', 1)
    assert q('alone', 0) < q('one', 0) < q('storm', 0) / 2 and np.nanmax(p['storm'][0]) < .9    # one strike is a sign, a whole storm no certainty
    assert q('quiet', 0) < q('alone', 0) and q('quiet', 1) < q('alone', 1)
    assert q('deaf', 0) == pytest.approx(q('alone', 0), abs=1e-6)                            # what a silent network did not hear is no sign of quiet
    assert np.array_equal(p['storm'][2], p['alone'][2])                                      # ten hours on it has nothing to say


# ── whole runs, on made-up weather ───────────────────────────────────────────
class Flashes(UF.Lagged):
    """UKV runs with lightning everywhere (`share`), or none at all."""

    def __init__(s, share):
        s.runs, s.share = [INIT - timedelta(hours=k) for k in (4, 5, 6)], share

    def at(s, kind, vt):
        return [np.full((UF.NY, UF.NX), s.share, np.float32)] * 3


def base_run(product, init, hours, p, **more):
    """A run of every third hour with the maps the hours are made from."""
    base = H.BASE[product]
    grid = FINE if product == 'mainh' else WIDE
    one = np.ones(grid.shape, np.float32)
    val = {'mu_cape': 400, 'ml_cape': 300, 'dcape': 300, 'shear_0_1km': 6, 'shear_0_6km': 18, 'srh_0_1km': 60, 'srh_0_3km': 90, 'lapse_700_500': 6.5, 'cape_cold': 100, 'precip': 1,
           'pw': 12, 'el_temp': -40, 'rh_mid': 60, 't500': -30, 'freezing_level': 900, 'freezing_height': 900, 'ml_lcl_z': 700, 'cloud_base_height': 700, 'u10': 6, 'v10': 0,
           'steer_u': 12, 'steer_v': 0, 'p_lowcape': .05, 'p_hail_any': .1, 'p_heavy_rain': .2, 'mslp': 1000, 'wmaxshear': 400, 'cape_0_3km': 40, 'storm_gust': 20, 'p_training': p / 10}
    w = store.RunWriter(base, init, {'init_utc': init.isoformat(), 'grid': grid.meta(), 'engine_version': 'the base', 'chance': {'km': 40.0}, 'sources': {'ukv': {}}})
    for h in range(0, hours + 1, 3):
        f = {n: one * v for n, v in val.items() if n in H.WANT[product]}
        f.update({n: one * p for n in ('p_thunder', 'p_thunder_uncal')}, **{n: one * v for n, v in more.items()})
        if product == 'europeh' and h > 21:
            f = {n: a for n, a in f.items() if not n.startswith('steer')}
        w.frame(60 * h, (init + timedelta(hours=h)).isoformat(), f, {})
    return w.publish('published')


def field(run, grid, *path):
    return np.frombuffer(zlib.decompress(run.joinpath(*path).read_bytes()), np.float16).reshape(grid.shape).astype(np.float32)


@pytest.fixture
def data(monkeypatch, tmp_path):
    monkeypatch.setattr(store, 'DATA', tmp_path)
    monkeypatch.setattr('nova.cloud.assets', lambda tag: [])
    return tmp_path


QUIET = {'strikes': np.zeros((0, 3)), 'whole': False}


def test_a_run_for_the_uk(data):
    base_run('mainh', INIT, 48, .3)
    start = INIT + timedelta(hours=2)
    d = H.run('mainh', start, strikes=QUIET, fresh=Flashes(.01), workers=2)
    m = json.loads((d / 'manifest.json').read_text())
    leads = [f['lead_min'] for f in m['frames']]
    assert leads == H.steps(46 * 60) and m['frames_expected'] == len(leads) and m['status'] == 'published' and m['run_id'] == 'mainh-20261222T1100Z'
    assert m['base']['run_id'] == 'main-20261222T0900Z' and m['chance']['minutes'] == 30 and m['chance']['three']['a'] == H.hour_spec()['a']
    assert set(m['fields']) == set(H.FIELDS) and m['frames'][0]['valid'] == start.isoformat()
    assert json.loads((data / 'mainh' / 'latest.json').read_text())['base'] == 'main-20261222T0900Z'
    f = field(d, FINE, 'frames', '720', 'p_thunder.bin')
    assert .02 < f[300, 200] < .6 and f.std() < 1e-3
    # the newer lightning counts from this run's start, not from the other's
    S = N3.signals(N3.combine_spec(), lead_h=14, low=N3.logit(np.float32([.05]), 1e-6), v5=np.float32([.3]), cape=np.float32([400]), t500=np.float32([-30]),
                   flash={k: np.float32([.01]) for k in (20, 80)})
    x = N3.settle(N3.equation(S, N3.combine_spec()['main']), N3.combine_spec()['main']['top'])[0]
    assert N3.logit(N3.expit(H.three_hours(N3.logit(f[300, 200])))) == pytest.approx(x, abs=.35)
    # whole days: what three-hourly maps of the same chance would have made of them
    tue, wed, thu = m['days'][:3]
    assert [x['date'] for x in (tue, wed)] == ['2026-12-22', '2026-12-23'] and not tue['complete'] and wed['complete'] and not thu['complete']
    p3 = [N3.expit(H.three_hours(N3.logit(field(d, FINE, 'frames', str(f['lead_min']), 'p_thunder.bin')[300, 200]))) for f in m['frames'] if f['lead_min'] in wed['lead_min']]
    want = float(CH.together([np.float32(p) for p in p3], [1.0] * len(p3), N3.combine_spec()['day']['thunder']))
    assert field(d, FINE, 'days', '2026-12-23', 'p_thunder.bin')[300, 200] == pytest.approx(want, abs=.02)
    assert set(wed['fields']) >= {'p_thunder', 'p_lightning', 'p_hail', 'p_severe', 'p_hail_any'}
    assert H.run('mainh', start, strikes=QUIET, fresh=Flashes(.01)) is None                  # it is out already


def test_lightning_of_newer_ukv_runs_counts(data):
    base_run('mainh', INIT, 12, .1)
    p = []
    for k, share in enumerate((0, .05)):
        d = H.run('mainh', INIT + timedelta(hours=k), strikes=QUIET, fresh=Flashes(share), workers=2)
        p.append(field(d, FINE, 'frames', '360', 'p_thunder.bin')[300, 200])
    assert p[1] > 2 * p[0]


def test_a_run_for_europe_has_the_uk_s_inside(data):
    base_run('mainh', INIT, 30, .3)
    base_run('europeh', INIT, 30, .02, p_model=.04)
    uk = H.run('mainh', INIT, strikes=QUIET, fresh=Flashes(.01), workers=2)
    d = H.run('europeh', INIT, strikes=QUIET, workers=2)
    m = json.loads((d / 'manifest.json').read_text())
    assert m['base']['run_id'] == 'europe-20261222T0900Z' and m['uk']['run_id'] == uk.name and m['uk']['maps'] == len(m['frames']) and set(m['fields']) == set(H.FIELDS) | {'p_training'}
    lon, lat = WIDE.lonlat
    at = lambda a, y, x: float(a[np.unravel_index(np.argmin((lat - y) ** 2 + (lon - x) ** 2), a.shape)])        # noqa: E731
    for lead in ('60', '900'):
        a, b = field(d, WIDE, 'frames', lead, 'p_thunder.bin'), field(uk, FINE, 'frames', lead, 'p_thunder.bin')
        assert at(a, 52.5, -1.5) == pytest.approx(float(b[300, 200]), abs=.01)
        assert at(a, 41, 20) == pytest.approx(N3.expit(H.one_hour(np.log(.04 / .96))), abs=.002)                  # its own, before the strikes had their say
    # each area of Europe's map has its own highest values, and the three hours round a time that its level goes by
    f = next(x for x in m['frames'] if x['lead_min'] == 900)
    assert set(f['areas']) == set(f['three_in']) == {'europe', 'nafrica'} and set(f['areas']['europe']) == set(m['fields'])
    assert f['areas']['nafrica']['p_thunder'] < .05 < f['areas']['europe']['p_thunder'] and f['three_in']['nafrica']['p_thunder'] < .06 < f['three_in']['europe']['p_thunder'] == f['three']['p_thunder']
    ours = next(x for x in json.loads((uk / 'manifest.json').read_text())['frames'] if x['lead_min'] == 900)
    assert f['three']['p_thunder'] == pytest.approx(ours['three']['p_thunder'], abs=.03)                          # the UK's is the highest, and it is counted
    assert all(x['areas']['europe']['p_thunder'] > 2 * x['areas']['nafrica']['p_thunder'] for x in m['days'] if x['lead_min'])
    assert 'three_in' not in json.loads((uk / 'manifest.json').read_text())['frames'][0]
    q = field(d, WIDE, 'frames', '900', 'p_training.bin')
    assert at(q, 41, 20) == pytest.approx(.1 * at(field(d, WIDE, 'frames', '900', 'p_thunder.bin'), 41, 20), abs=.002)


def test_europe_s_goes_on_beyond_where_the_uk_s_models_end(data):
    """The UK's chances are nought there, which is no forecast: it was carried outwards, and Europe's fell to nothing round the UK's map (25 Dec 2026)."""
    air = np.full(FINE.shape, 1000, np.float32)
    air[:, :60] = np.nan                                                                    # its models begin 120 km into its map
    base_run('mainh', INIT, 12, np.where(np.isfinite(air), .3, 0), mslp=air)
    base_run('europeh', INIT, 12, .02, p_model=.04)
    uk = H.run('mainh', INIT, strikes=QUIET, fresh=Flashes(.01), workers=2)
    d = H.run('europeh', INIT, strikes=QUIET, workers=2)
    b = field(uk, FINE, 'frames', '480', 'p_thunder.bin')
    assert b[300, 59] == 0 and b[300, 60] > .05
    a, own = field(d, WIDE, 'frames', '480', 'p_thunder.bin'), N3.expit(H.one_hour(np.log(.04 / .96)))
    lon, lat = WIDE.lonlat
    x0, x1 = (FINE.xy[0][300, k] for k in (0, 60))
    x, y = Transformer.from_crs(4326, FINE.crs, always_xy=True).transform(lon, lat)
    row = np.abs(y - FINE.xy[1][300, 0]) < 5000
    outside, far = a[row & (x < x1 - 8000) & (x > x1 - 60000)], a[row & (x < x1 - 260000) & (x > x1 - 400000)]
    assert outside.size > 3 and (outside > own + .3 * (b[300, 60] - own)).all() and far == pytest.approx(own, abs=.003) and x0 < x1
    day = field(d, WIDE, 'days', '2026-12-22', 'p_thunder.bin')
    assert (day[row & (x < x1 - 8000) & (x > x1 - 60000)] > .04).all()


def test_an_hour_that_is_out_is_taken_from_the_release(data, monkeypatch, tmp_path_factory):
    """Europe's is made again when its newer run is out; the UK's inside it is the one the site shows."""
    import shutil
    import tarfile
    base_run('mainh', INIT, 12, .1)
    d = H.run('mainh', INIT, strikes=QUIET, fresh=Flashes(.01), workers=2)
    shelf = tmp_path_factory.mktemp('release')
    shutil.copy(d.parent / 'latest.json', shelf)
    with tarfile.open(shelf / f'{d.name}.tar.gz', 'w:gz') as t:
        t.add(d, arcname=d.name)
    was = json.loads((d / 'manifest.json').read_text())
    shutil.rmtree(d)

    def download(tag, name, to):
        Path(to).mkdir(parents=True, exist_ok=True)
        return tag == 'nova-mainh' and (shelf / name).exists() and bool(shutil.copy(shelf / name, to))
    monkeypatch.setattr('nova.cloud.download', download)
    base = H.find_base('mainh', INIT)
    assert not H.out_already('mainh', INIT + timedelta(hours=1), base) and not H.out_already('mainh', INIT, None) and not d.exists()
    assert H.out_already('mainh', INIT, base) and json.loads((d / 'manifest.json').read_text()) == was and (d / 'days' / '2026-12-22').is_dir()
    assert H.run('mainh', INIT, base, strikes=QUIET, fresh=Flashes(.01)) is None
    shutil.rmtree(d)
    made = json.loads((shelf / 'latest.json').read_text())['published']
    base.man['published_utc'] = '2999-01-01T00:00:00+00:00'                                  # made again since: from the new one
    assert made and not H.out_already('mainh', INIT, base)
    base.man['published_utc'] = made
    assert H.out_already('mainh', INIT, base)
    shutil.rmtree(d)
    base.id = 'main-20261222T1500Z'                                                         # a newer one to make it from: it has to be made
    assert not H.out_already('mainh', INIT, base)


def test_what_is_put_into_the_release(data, monkeypatch):
    from nova import cloud as C
    sent, note = [], {'run_id': 'mainh-20261222T1000Z', 'engine': 'e', 'base': 'main-20261222T0900Z', 'frames': 20, 'expected': 20}
    monkeypatch.setattr(C, 'DATA', data)
    monkeypatch.setattr(C, 'ensure_release', lambda *a: None)
    monkeypatch.setattr(C, 'prune', lambda *a: None)
    monkeypatch.setattr(C, 'upload', lambda tag, *f, **k: sent.extend(p.name for p in f))
    (data / 'mainh' / note['run_id']).mkdir(parents=True)
    latest = data / 'mainh' / 'latest.json'
    for before, tries, out in ((None, 1, True), (dict(note, base='main-20261222T0300Z'), 1, True), (note, 2, True), (dict(note, tries=2), 3, True), (dict(note, frames=21), 2, False)):
        def download(tag, name, to, before=before):
            Path(to).mkdir(parents=True, exist_ok=True)
            if before:
                (Path(to) / name).write_text(json.dumps(before))
            return bool(before)
        monkeypatch.setattr(C, 'download', download)
        latest.write_text(json.dumps(note))
        sent.clear()
        C.publish('mainh')
        assert json.loads(latest.read_text())['tries'] == tries and sent == ([f"{note['run_id']}.tar.gz"] if out else []) + ['latest.json'], before      # the note last, and always


def test_a_run_that_lacks_what_is_needed_is_no_base(data):
    base_run('mainh', INIT, 12, .1)
    assert H.find_base('mainh', INIT + timedelta(hours=3)).id == 'main-20261222T0900Z'
    assert H.find_base('mainh', INIT - timedelta(hours=1)) is None and H.find_base('mainh', INIT + H.OLDEST + timedelta(hours=1)) is None
    f = data / 'main' / 'main-20261222T0900Z' / 'manifest.json'
    m = json.loads(f.read_text())
    m['fields'].pop('steer_u')
    f.write_text(json.dumps(m))
    assert H.find_base('mainh', INIT) is None


def test_the_uk_and_europe_ask_the_same_of_their_runs():
    """What the module wants is what the two engines store."""
    uk = (ROOT / 'nova/v5_run.py').read_text(encoding='utf-8') + (ROOT / 'nova/nova3.py').read_text(encoding='utf-8')
    eu = ''.join((ROOT / f).read_text(encoding='utf-8') for f in ('nova/europe/storm.py', 'nova/europe/run.py', 'nova/europe/ingredients.py'))
    assert [n for n in H.WANT['mainh'] if n not in uk] == [] and [n for n in H.WANT['europeh'] if n not in eu] == []
    assert set(DG.EUROPE.values()) <= set(H.WANT['europeh']) and set(DG.UK.values()) | set(DG.STEER) <= set(H.WANT['mainh'])


# ── which UKV runs, and when one is due ──────────────────────────────────────
def test_the_newest_ukv_runs(monkeypatch):
    spec = dict(H.hour_spec(), ukv_hourly=3)
    monkeypatch.setattr(H, 'hour_spec', lambda: spec)
    out = datetime(2026, 12, 22, 14, tzinfo=UTC)                                             # the newest that is there
    r = H.newest_ukv(datetime(2026, 12, 22, 18, tzinfo=UTC), lambda c: c <= out)
    assert [f'{c:%d %H}' for c in r] == ['22 14', '22 13', '22 12', '22 11', '22 09', '22 06', '22 03', '22 00']
    f = H.Fresh(out, runs=r)
    f.cache = {('flash', r[0], 5): 'read'}
    assert f.hour('flash', r[0], 13) is None and f.hour('flash', r[0], 5) == 'read'          # an hourly run ends at twelve hours
    spec['ukv_hourly'] = 0
    assert [c.hour for c in H.newest_ukv(datetime(2026, 12, 22, 18, tzinfo=UTC), lambda c: c <= out)] == [12, 9, 6, 3, 0]


def test_one_is_due_every_hour(monkeypatch):
    import route_ci as R
    out, busy = {}, []
    monkeypatch.setattr(R, 'latest', lambda tag: out.get(tag, {}))
    monkeypatch.setattr(R, 'in_progress', lambda p: any(n.startswith(p) for n in busy))
    monkeypatch.setattr(R, 'latest_ukv_cycle', lambda *a, **k: None)
    monkeypatch.setattr(R, 'newest_radar', lambda *a: None)
    was = {'mainh': 'main', 'europeh': 'europe'}

    def note(tag, t, engine, tries=1):
        n = {'run_id': f'{tag}-{t:%Y%m%dT%H%MZ}', 'engine': engine, 'frames': 33, 'expected': 33, 'tries': tries}
        out[f'nova-{tag}'] = {**n, 'base': out[f'nova-{was[tag]}']['run_id']} if tag in was else {**n, 'uk': f'main-{t:%Y%m%dT%H%MZ}'}
    due = lambda t: R.decide(t)['hourly'] == 'true'                                          # noqa: E731
    at = lambda h, m: datetime(2026, 12, 22, h, m, tzinfo=UTC)                               # noqa: E731
    for p, e in (('main', R.MAIN_ENGINE), ('europe', R.EUROPE_ENGINE), ('mainh', R.HOURLY_ENGINE), ('europeh', R.HOURLY_ENGINE)):
        note(p, at(9, 0), e)
    assert not due(at(9, 59)) and due(at(10, 2)) and R.decide(at(10, 2))['hourly_init'] == at(10, 0).isoformat()
    busy.append('hourly')
    assert not due(at(10, 2))
    busy.clear()
    note('mainh', at(10, 0), R.HOURLY_ENGINE)
    assert due(at(10, 12))                                                                   # Europe's is still missing
    note('europeh', at(10, 0), R.HOURLY_ENGINE)
    assert not due(at(10, 12)) and due(at(11, 0))
    # at the Main Run's own hours: that run first, but not for ever
    note('mainh', at(14, 0), R.HOURLY_ENGINE)
    note('europeh', at(14, 0), R.HOURLY_ENGINE)
    assert not due(at(15, 5)) and due(at(15, 0) + R.HOURLY_WAIT)
    note('main', at(15, 0), R.MAIN_ENGINE)
    assert due(at(15, 12))
    # Europe's run comes later: this hour's, made from the one before, is made again from it, and not for ever
    note('mainh', at(15, 0), R.HOURLY_ENGINE)
    note('europeh', at(15, 0), R.HOURLY_ENGINE)
    assert not due(at(15, 20))
    note('europe', at(15, 0), R.EUROPE_ENGINE)
    assert due(at(15, 40))
    out['nova-europeh']['tries'] = R.TRIES
    assert not due(at(15, 40))
    note('europeh', at(15, 0), R.HOURLY_ENGINE)
    assert not due(at(15, 40)) and due(at(16, 1))
    # that run made again under its own name, by a newer engine: this hour's again from it (26 Dec 2026: the wider map came an hour late)
    out['nova-europeh']['published'], out['nova-europe']['published'] = at(15, 41).isoformat(), at(15, 47).isoformat()
    assert due(at(15, 48))
    out['nova-europeh']['published'] = at(15, 52).isoformat()
    assert not due(at(15, 53))
    # no run for Europe it could be made from: the UK's alone decides
    out['nova-europe']['engine'] = 'an older one'
    note('mainh', at(16, 0), R.HOURLY_ENGINE)
    assert not due(at(16, 1))
    out['nova-mainh']['engine'] = 'an older one'
    assert due(at(16, 1)) and R.decide(at(16, 1), 'hourly')['hourly'] == 'true'
