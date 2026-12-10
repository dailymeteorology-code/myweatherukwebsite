"""TCM NOVA automated tests (offline: no network, synthetic data).

    cd tools/tcm-nova && python -m pytest -q
"""
import ast
import json
import pathlib
from datetime import datetime, timedelta, timezone

import numpy as np
import pytest

ROOT = pathlib.Path(__file__).resolve().parents[1]


@pytest.fixture(autouse=True)
def tmp_data(tmp_path, monkeypatch):
    import nova.config as cfg
    import nova.store as st
    import nova.weights as W
    monkeypatch.setattr(cfg, 'DATA', tmp_path)
    monkeypatch.setattr(st, 'DATA', tmp_path)
    monkeypatch.setattr(W, 'SKILL_FILE', tmp_path / 'skill.json')
    import nova.calibrate as cal
    import nova.learn as learn
    monkeypatch.setattr(cal, 'DATA', tmp_path)
    monkeypatch.setattr(cal, 'CAL_FILE', tmp_path / 'calibration.json')
    monkeypatch.setattr(cal, 'SHIPPED_FILE', tmp_path / 'calibration_lightning.json')
    monkeypatch.setattr(learn, 'DATA', tmp_path)
    monkeypatch.setattr(learn, 'LDIR', tmp_path / 'learning')
    cal._CACHE.clear()
    return tmp_path


# 1-2 grids ------------------------------------------------------------------
def test_main_grid_is_2000m():
    from nova.config import MAIN
    from nova.grid import Grid
    g = Grid.get(MAIN['grid'])
    assert g.dx == 2000.0 and g.meta()['cell_area_km2'] == 4.0
    X, _ = g.xy
    assert np.allclose(np.diff(X[0]), 2000.0)


def test_hyper_grid_is_1500m():
    from nova.config import HYPER
    from nova.grid import Grid
    g = Grid.get(HYPER['grid'])
    assert g.dx == 1500.0 and g.meta()['cell_area_km2'] == 2.25


def test_grid_lonlat_hits_known_point():
    from nova.grid import Grid
    g = Grid.get('gb2km')
    lon, lat = g.lonlat
    # BNG (530000, 180000) is central London
    iy, ix = int((180000 - g.y0) // g.dx), int((530000 - g.x0) // g.dx)
    assert abs(lat[iy, ix] - 51.50) < 0.05 and abs(lon[iy, ix] + 0.13) < 0.08


# 3-5 schedules (Python side; the Node scheduler is tested in server/tcmNova.test.js)
@pytest.mark.parametrize('now,expect_local', [
    ('2026-10-18T14:30:00+00:00', '15:00'),      # BST: 15:30 local -> 15:00 cycle
    ('2026-12-01T14:30:00+00:00', '09:00'),      # GMT: 14:30 local -> 09:00 cycle
    ('2026-03-29T02:30:00+00:00', '03:00'),      # spring-forward day: 03:30 BST -> 03:00 BST cycle
    ('2026-10-25T01:30:00+00:00', '21:00'),      # fall-back day: 01:30 GMT -> previous 21:00
])
def test_main_cycle_init_dst(now, expect_local):
    from zoneinfo import ZoneInfo
    from nova.main_run import cycle_init
    t = cycle_init(datetime.fromisoformat(now))
    assert t.astimezone(ZoneInfo('Europe/London')).strftime('%H:%M') == expect_local


def test_main_cycles_configured():
    from nova.config import MAIN
    assert MAIN['cycles_local'] == ['03:00', '09:00', '15:00', '21:00']


# 6-8 hyper horizon / frames ---------------------------------------------------
def test_hyper_produces_49_half_hour_frames():
    from nova.hyper import engine2 as E2
    rain = np.zeros((60, 60), np.float32)
    rain[20:30, 20:30] = 10
    z = np.zeros_like(rain)
    leads = [l for l, *_ in E2.nowcast(rain, z, z, z, z, 45.0, 40.0, 1500, range(0, 1441, 30))]
    assert leads == list(range(0, 1441, 30)) and len(leads) == 49


def test_hyper_advection_moves_and_decays():
    from nova.hyper import engine2 as E2
    rain = np.zeros((40, 80), np.float32)
    rain[18:22, 10:14] = 20
    z = np.zeros_like(rain)
    u = np.full_like(rain, 1 / 300.0)                    # 1 cell per 5 min eastwards
    out = {l: (r, m) for l, r, _, m, _ in E2.nowcast(rain, z, u * 0.2, z, z, 45.0, 40.0, 1500, [0, 30, 300, 720])}
    c0 = np.average(np.arange(80), weights=out[0][0].sum(0))
    c300 = np.average(np.arange(80), weights=out[300][0].sum(0) + 1e-9)
    assert 10 < c300 - c0 < 14                           # ~12 cells in 300 min at 0.2 cell / 5 min
    assert abs(out[30][0].sum() / out[0][0].sum() - 1) < 0.05     # no blanket decay inside 6 h
    assert out[720][0].sum() < 0.5 * out[0][0].sum()     # fades beyond the ensemble window
    assert out[30][1] is not None and len(out[30][1]) == E2.ENSEMBLE


def test_hyper_extrapolation_does_not_smear():
    """One sampling per output time: a sharp cell stays sharp after 3 h of motion."""
    from nova.hyper import engine2 as E2
    rain = np.zeros((40, 200), np.float32)
    rain[18:22, 10:14] = 1.0
    z = np.zeros_like(rain)
    u = np.full_like(rain, 1 / 300.0)
    adv = E2.advance(rain, u, z, 180)                    # 36 cells east
    assert abs(np.argmax(adv.sum(0)) - 47.5) <= 1.5
    assert adv.max() > 0.95 and (adv > 0.05).sum() <= 25


def test_blend_weight_hands_over_where_nowcast_meets_ukv_skill():
    import math
    from nova.hyper import engine2 as E2
    from nova.hyper.ukv_env import env_hours
    tau = 120.0
    assert E2.blend_weight(0, tau, 0.5) == 1.0
    t_cross = -tau * math.log(0.5)                       # where exp(-t/tau) = UKV skill
    assert abs(E2.blend_weight(t_cross, tau, 0.5) - 0.5) < 1e-6
    ws = [E2.blend_weight(t, tau, 0.5) for t in range(0, 361, 30)]
    assert all(a >= b for a, b in zip(ws, ws[1:])) and ws[-1] < 0.05
    assert E2.blend_weight(60, tau, 0.8) < E2.blend_weight(60, tau, 0.3)   # good UKV day -> earlier hand-over
    assert env_hours()[0] == 0 and env_hours()[-1] == 24


def test_radar_cleaning_drops_speckle_keeps_persistent_showers():
    from nova.hyper import engine2 as E2
    prev = np.zeros((50, 50), np.float32)
    prev[10, 10] = 3.0                                   # a small shower already there
    cur = np.zeros_like(prev)
    cur[10, 11] = 3.0                                    # ... moved one cell
    cur[40, 40] = 5.0                                    # isolated speckle, new
    cur[20:25, 20:25] = 2.0                              # a real rain area
    out = E2.clean_radar(cur, prev)
    assert out[10, 11] == 3.0 and out[40, 40] == 0.0 and out[20:25, 20:25].min() == 2.0


def test_motion_follows_steering_wind_where_dry():
    from datetime import datetime, timedelta
    from nova.hyper import engine2 as E2
    t0 = datetime(2026, 10, 19, 12)
    rains = [np.zeros((80, 80), np.float32) for _ in range(3)]
    su = np.full((80, 80), 15.0, np.float32)             # 15 m/s westerly steering
    u, v, info = E2.motion_multi(rains, [t0 + timedelta(minutes=5 * i) for i in range(3)], 1500, su, su * 0)
    assert info['steering'] and abs(float(u.mean()) * 1500 - 15.0) < 0.5 and abs(float(v.mean())) < 1e-6


def test_motion_field_recovers_shift():
    from nova.hyper import engine
    rng = np.random.default_rng(1)
    a = (rng.random((128, 128)) > 0.8).astype(np.float32) * 5
    from scipy import ndimage
    a = ndimage.gaussian_filter(a, 2) * 10
    b = np.roll(a, 3, axis=1)
    u, v, n = engine.motion_field(a, b, 1500, 900, block_km=96)
    assert n >= 3 and abs(np.median(u) * 900 - 3) < 0.6 and abs(np.median(v) * 900) < 0.6


# 9 & 18 storage separation / no overwrite -------------------------------------
def test_storage_namespaces_and_no_overwrite(tmp_data):
    from nova import store
    init = datetime(2026, 10, 18, 14, tzinfo=timezone.utc)
    for prod in ('main', 'hyper'):
        w = store.RunWriter(prod, init, {'init_utc': init.isoformat()})
        w.frame(0, init.isoformat(), {'p_thunder': np.zeros((2, 2), np.float32)}, {'checks': {}})
        w.publish('published')
    assert (tmp_data / 'main' / 'main-20261018T1400Z').is_dir()
    assert (tmp_data / 'hyper' / 'hyper-20261018T1400Z').is_dir()
    assert json.loads((tmp_data / 'main' / 'latest.json').read_text())['run_id'].startswith('main-')
    with pytest.raises(FileExistsError):
        store.RunWriter('hyper', init, {'init_utc': init.isoformat()})


def test_partial_run_is_not_published(tmp_data):
    from nova import store
    init = datetime(2026, 10, 18, 15, tzinfo=timezone.utc)
    w = store.RunWriter('hyper', init, {'init_utc': init.isoformat()})
    w.abandon('test')
    assert not (tmp_data / 'hyper' / 'latest.json').exists()
    assert not (tmp_data / 'hyper' / 'hyper-20261018T1500Z').exists()


def test_frame_roundtrip(tmp_data):
    from nova import store
    init = datetime(2026, 10, 18, 16, tzinfo=timezone.utc)
    w = store.RunWriter('main', init, {'init_utc': init.isoformat()})
    a = np.linspace(0, 1, 12, dtype=np.float32).reshape(3, 4)
    w.frame(180, init.isoformat(), {'p_thunder': a, 'organisation': np.ones((3, 4), np.int8)}, {'checks': {}})
    w.publish('published')
    b = store.read_frame('main', 'main-20261018T1600Z', 180, 'p_thunder', (3, 4))
    assert np.allclose(a, b.astype(np.float32), atol=1e-3)


def test_met_office_steps_go_3_hourly_after_t54(monkeypatch):
    """A Main Run frame at T+56 from a 03Z UKV must blend the published T+54 and T+57 steps,
    not ask for a T+56 that only carries screen temperature."""
    from nova import main_run as MR
    asked = []

    class Reader:
        def frame(self, run, vt, grid, dt_h):
            asked.append(int((vt - run).total_seconds() // 3600))
            return {'sfc': {'t2': np.full((2, 2), 280.0, np.float32)}, 'valid': np.ones((2, 2), bool)}
    monkeypatch.setattr(MR, 'prepare', lambda key, f, grid, terr: f)
    run = datetime(2026, 10, 20, 3, tzinfo=timezone.utc)
    for key, h, want in (('ukv', 56, [54, 57]), ('ukv', 40, [40]), ('mo_global', 59, [57, 60]),
                         ('mo_global', 146, [144, 150]), ('ifs', 92, [90, 93])):
        asked.clear()
        assert MR.SourceCache(key, Reader(), run, None, None).at(run + timedelta(hours=h)) is not None
        assert asked == want, (key, h, asked)


def test_ecmwf_cycle_must_be_complete_on_the_google_copy(monkeypatch):
    """At 08:02Z the 00Z ENS is complete on AWS (throttled) but only to ~T+84 on ECMWF's
    Google Cloud copy: the run must take the 18Z cycle, which reaches its T+96 there."""
    from nova import sources as S
    from nova.io_aws import BUCKETS
    gcs, aws = BUCKETS['ecm_gcs'], BUCKETS['ecm']
    have = set()
    for run, last in ((datetime(2026, 10, 20, 0), 84), (datetime(2026, 10, 19, 18), 144)):
        for step in range(0, last + 1, 3):
            base = f'/{run:%Y%m%d}/{run:%H}z/ifs/0p25/enfo/{run:%Y%m%d%H}0000-{step}h-enfo-ef'
            have |= {gcs + base + '.index', gcs + base + '.grib2'}
        base = f'/{run:%Y%m%d}/{run:%H}z/ifs/0p25/enfo/{run:%Y%m%d%H}0000-0h-enfo-ef'
        have.add(aws + base + '.index')
    monkeypatch.setattr(S, 'exists', lambda url: url in have)
    init = datetime(2026, 10, 20, 8, tzinfo=timezone.utc)
    r = S.ECMWFEns()
    utc = lambda *a: datetime(*a, tzinfo=timezone.utc)      # noqa: E731
    assert r.find_run(init, until=init + timedelta(hours=96)) == utc(2026, 10, 19, 18)
    assert r.find_run(init, until=init + timedelta(hours=72)) == utc(2026, 10, 20, 0)   # 00Z reaches T+80 there
    assert S._ecm_step_at(r, 104) == 105 and S._ecm_step_at(S.AIFS(), 104) == 108
    # the Google copy unreachable: the newest cycle on either copy, as before
    have = {u for u in have if u.startswith(aws)}
    assert r.find_run(init, until=init + timedelta(hours=96)) == utc(2026, 10, 20, 0)


def test_blender_leaves_a_slow_source_out_and_says_so():
    import threading
    import time
    from nova import v5_blend as VB
    release = threading.Event()

    class Cache:
        def __init__(self, slow):
            self.slow, self.errors, self.calls, self.inside = slow, [], 0, 0

        def at(self, vt):
            self.calls += 1
            self.inside += 1
            assert self.inside == 1                     # never two fetches on one SourceCache
            if self.slow:
                release.wait(5)
            self.inside -= 1
            return {'sfc': {}, 'valid': True}
    b = VB.Blender.__new__(VB.Blender)
    b.caches, b.busy, b.fetch_log = {'fast': Cache(False), 'slow': Cache(True)}, {}, {}
    vt1, vt2, vt3 = (datetime(2026, 10, 20, h, tzinfo=timezone.utc) for h in (9, 12, 15))
    t0 = time.time()
    got = b.at(vt1, budget_s=0.3)
    assert time.time() - t0 < 2 and sorted(got) == ['fast']
    assert 'fetch budget' in b.fetch_log[vt1]['errors']['slow'][0]
    got = b.at(vt2, budget_s=0.3)                         # still busy: not asked again
    assert sorted(got) == ['fast'] and b.caches['slow'].calls == 1
    assert 'earlier frame' in b.fetch_log[vt2]['errors']['slow'][0]
    release.set()
    time.sleep(0.2)
    got = b.at(vt3, budget_s=2)                           # finished: rejoins
    assert sorted(got) == ['fast', 'slow'] and b.fetch_log[vt3]['errors'] == {}


def test_a_stalled_range_is_asked_again_and_logged(monkeypatch):
    """A byte range trickling in below MIN_RATE after the grace period is abandoned and
    asked again at once; every attempt is in io_aws.NET for the frame's manifest entry."""
    import time
    from nova import io_aws as A
    calls = []

    class Resp:
        status = 206

        def __init__(self, slow):
            self.slow, self.left = slow, [b'x' * 5, b'y' * 5]
            self.headers = {'Content-Length': '10'}

        def read(self, n=-1):
            if self.slow:
                time.sleep(0.15)
            return self.left.pop(0) if self.left else b''

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    def urlopen(req, timeout=None):
        calls.append(req.headers.get('Range'))
        return Resp(slow=len(calls) == 1)
    monkeypatch.setattr(A.urllib.request, 'urlopen', urlopen)
    monkeypatch.setattr(A, 'GRACE_S', 0.1)
    A.NET.clear()
    url = 'https://storage.googleapis.com/ecmwf-open-data/20261020/12z/ifs/0p25/enfo/x.grib2'
    t0 = time.time()
    assert A.get(url, (0, 9)) == b'x' * 5 + b'y' * 5 and len(calls) == 2
    http, _ = A.net_summary(t0, time.time())
    assert http['ifs_ens']['requests'] == 2 and http['ifs_ens']['failed'] == {'slow': 1}
    assert A.source_of('https://noaa-gfs-bdp-pds.s3.amazonaws.com/gfs.20261020/12/atmos/x') == 'gfs'
    assert A.source_of('https://opendata.dwd.de/weather/nwp/icon-eu-eps/grib/12/x') == 'icon_eps'


def test_net_summary_windows_by_model_and_reports_lock_use():
    from nova import io_aws as A
    A.NET.clear()
    for q in A.LOCKS.values():
        q.clear()
    A.NET.extend([(10.0, 11.0, 'ifs', 206, 2_000_000, 'storage.googleapis.com'),
                  (12.0, 40.0, 'ifs', 503, 0, 'ecmwf-forecasts.s3.eu-central-1.amazonaws.com'),
                  (15.0, 16.0, 'gfs', 206, 1_000_000, 'noaa-gfs-bdp-pds.s3.amazonaws.com'),
                  (99.0, 100.0, 'gfs', 206, 1_000_000, 'noaa-gfs-bdp-pds.s3.amazonaws.com')])   # another frame
    A.LOCKS['grib'].extend([(10.0, 10.0, 15.0), (11.0, 15.0, 20.0)])
    http, locks = A.net_summary(10.0, 30.0)
    assert http['ifs'] == {'requests': 2, 'mb': 2.0, 'slowest_s': 28.0, 'failed': {'503': 1}, 'aws_ecmwf': 1}
    assert http['gfs']['requests'] == 1
    assert locks['grib'] == {'decodes': 2, 'busy_frac': 0.5, 'queued_s': 4.0, 'longest_queue_s': 4.0}


def test_models_start_processing_as_their_data_arrives():
    """Blender.at hands each model over as it arrives; run_frame then collects the chains
    already started and runs only the rest."""
    import concurrent.futures as cf
    from nova import v5_blend as VB
    from nova.v5_run import _Started

    class Cache:
        errors = []

        def __init__(self, v):
            self.v = v

        def at(self, vt):
            return self.v
    b = VB.Blender.__new__(VB.Blender)
    b.caches, b.busy, b.fetch_log = {'ukv': Cache({'pl': 1}), 'gfs': Cache({'pl': 2}), 'none': Cache(None)}, {}, {}
    seen = []
    got = b.at(datetime(2026, 10, 20, 9, tzinfo=timezone.utc), budget_s=5, on_source=lambda k, v: seen.append(k))
    assert sorted(seen) == ['gfs', 'ukv'] and sorted(got) == ['gfs', 'ukv']
    done = cf.Future()
    done.set_result(('ukv', 'early', ''))
    with cf.ThreadPoolExecutor(1) as pool:
        out = _Started({'ukv': done}, pool).map(lambda t: (t[0], 'now', ''), [('ukv',), ('gfs',)])
    assert out == [('ukv', 'early', ''), ('gfs', 'now', '')]


def test_route_main_publisher_is_the_one_lead_chunk():
    import route_ci
    mc = route_ci.chunks(route_ci.MAIN_LEADS, route_ci.MAIN_JOBS)
    assert len(mc) == 17 and sorted(int(x) for c in mc for x in c.split(',')) == route_ci.MAIN_LEADS
    assert min(reversed(mc), key=lambda c: len(c.split(','))) == '48'


def test_publishing_chunk_gathers_the_others_and_skips_a_failed_one(tmp_path, monkeypatch):
    import io
    import subprocess
    import zipfile
    from nova import cloud
    monkeypatch.setenv('GITHUB_REPOSITORY', 'o/r')
    monkeypatch.setenv('GITHUB_RUN_ID', '7')
    chunks = ['0,51', '3,54', '6,57', '48']
    uploaded = {1: 'main-chunk-0', 2: 'main-chunk-1'}          # artifact id -> name; chunk 6,57 failed
    jobs = [{'name': f'main-chunk ({c})', 'status': 'completed', 'conclusion': 'failure' if c == '6,57' else 'success'}
            for c in chunks]

    def gh(*args, check=True, capture=False):
        path = args[1]
        if path.endswith('/artifacts?per_page=100'):
            return json.dumps({'artifacts': [{'id': i, 'name': n} for i, n in uploaded.items()]})
        if path.endswith('/jobs?per_page=100'):
            return json.dumps({'jobs': jobs})
        raise AssertionError(path)

    def run(cmd, capture_output=True, timeout=None):
        aid = int(cmd[2].split('/')[-2])
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w') as z:
            z.writestr(f'main-x.partial/chunk-{aid}.json', '{}')
        return subprocess.CompletedProcess(cmd, 0, buf.getvalue(), b'')
    monkeypatch.setattr(cloud, 'gh', gh)
    monkeypatch.setattr(cloud.subprocess, 'run', run)
    got = cloud.collect_chunks(chunks, '48', tmp_path, deadline_s=20, poll_s=0.05)
    assert got == {'main-chunk-0', 'main-chunk-1'}
    assert sorted(p.name for p in (tmp_path / 'main-x.partial').iterdir()) == ['chunk-1.json', 'chunk-2.json']
    # a chunk that finished but whose frames never arrive: refuse to publish a short run
    jobs[2]['conclusion'] = 'success'
    with pytest.raises(RuntimeError, match='main-chunk-2'):
        cloud.collect_chunks(chunks, '48', tmp_path, deadline_s=20, poll_s=0.05, grace_s=0.3)


def test_stored_fields_are_rounded_and_compress(tmp_data):
    """Noise below each field's step is dropped before storage: values stay within half a step
    and a noisy field compresses far better than raw float16."""
    import zlib
    from nova import store
    rng = np.random.default_rng(1)
    p = (rng.random((200, 200)) * 1e-3).astype(np.float32)               # near-zero probabilities
    z = (1000 + rng.random((200, 200)) * 3000).astype(np.float32)        # heights, m
    for name, a, q in (('p_thunder', p, 0.0005), ('freezing_level', z, 5.0)):
        assert np.abs(store.quantise(name, a) - a).max() <= q / 2 + 1e-6
    size = lambda a: len(zlib.compress(a.astype(np.float16).tobytes(), 6))
    assert size(store.quantise('p_thunder', p)) < 0.2 * size(p)
    t = rng.random((4, 4)).astype(np.float32)
    assert store.quantise('t2', t) is t                                  # fields without a step are untouched


# 12 lineage: Hyper-Short uses observations + the latest UKV, and NO other model --------
def test_hyper_lineage_is_obs_plus_ukv_only():
    allowed = {'sources': {'UKV'}, 'main_run': {'SourceCache'}}
    banned_strings = ('ecmwf-forecasts', 'noaa-gfs', 'noaa-gefs', 'open-meteo', 'opendata.dwd.de', 'global-deterministic',
                      'READERS', 'ICONEU', 'GFS(', 'ECMWF(', 'GEFS(', 'MOGlobal')
    for f in (ROOT / 'nova' / 'hyper').glob('*.py'):
        src = f.read_text(encoding='utf8')
        for node in ast.walk(ast.parse(src)):
            if isinstance(node, ast.ImportFrom):
                mod = (node.module or '').split('.')[-1]
                if mod in allowed:
                    names = {a.name for a in node.names}
                    assert names <= allowed[mod], f'{f.name} imports {names - allowed[mod]} from {mod}'
                assert mod not in ('sources_dwd', 'weights'), f'{f.name} imports {mod}'
        code = '\n'.join(l for l in src.splitlines() if not l.strip().startswith('#'))
        for b in banned_strings:
            assert b not in code, f'{f.name} references {b}'


# 15 no AI / ML anywhere in the downscaling and engines -------------------------
def test_no_machine_learning_dependencies():
    banned = {'torch', 'tensorflow', 'keras', 'sklearn', 'xgboost', 'lightgbm', 'jax', 'onnxruntime', 'transformers'}
    for f in (ROOT / 'nova').rglob('*.py'):
        for node in ast.walk(ast.parse(f.read_text(encoding='utf8'))):
            if isinstance(node, (ast.Import, ast.ImportFrom)):
                names = [a.name for a in node.names] + ([node.module] if isinstance(node, ast.ImportFrom) and node.module else [])
                assert not any(n.split('.')[0] in banned for n in names), f'{f.name}: {names}'


# 16 remapping / units -----------------------------------------------------------
def test_vertical_interp_never_extrapolates():
    from nova.main_run import vertical_interp
    from nova.config import LEVELS
    pl = {'levels': np.array([1000, 850, 700, 500.]), 't': np.array([290, 280, 270, 250.])[:, None, None] * np.ones((4, 2, 2)),
          'q': np.zeros((4, 2, 2)), 'u': np.zeros((4, 2, 2)), 'v': np.zeros((4, 2, 2)), 'z': np.array([100, 1500, 3000, 5600.])[:, None, None] * np.ones((4, 2, 2))}
    out = vertical_interp(pl)
    i300 = LEVELS.index(300)
    assert np.isnan(out['t'][i300]).all()                         # above the source's top: missing, not invented
    i925 = LEVELS.index(925)
    assert 280 < out['t'][i925][0, 0] < 290


def test_bilinear_flags_outside_domain():
    from nova.grid import Grid, regular_sampler
    g = Grid.get('gb2km')
    s = regular_sampler(g, np.arange(50, 55.01, 0.25), np.arange(-5, 0.01, 0.25))
    assert 0 < s.valid.mean() < 1                                 # partial coverage is reported, not clamped


def test_columns_drop_underground_levels():
    from nova import thermo as th
    lev = np.array([1000, 925, 850, 700, 500.])
    z = np.array([100, 750, 1450, 3000, 5600.])[:, None]
    T = np.array([288, 284, 280, 270, 252.])[:, None]
    q = np.full((5, 1), 0.005)
    C = th.build_columns(lev, T, q, z * 0, z * 0, z, np.array([880.]), np.array([283.]), np.array([0.005]), np.array([1200.]), np.zeros(1), np.zeros(1))
    p = C['p'][:, 0]
    assert p[0] == 880 and p[1] == 850 and np.all(np.diff(p[np.isfinite(p)]) < 0)


# thermodynamics sanity -------------------------------------------------------
def _sounding(t_sfc=301, rh_low=70):
    from nova import thermo as th
    lev = np.array([1000, 975, 950, 925, 900, 850, 800, 750, 700, 650, 600, 550, 500, 450, 400, 350, 300, 250, 200.])
    z = (288.15 / 0.0065) * (1 - (lev / 1013.25) ** 0.1903)
    T = np.maximum(np.where(z < 3000, t_sfc - 0.008 * z, t_sfc - 24 - 0.0065 * (z - 3000)), 215)
    q = th.q_from_rh(np.where(z < 1500, rh_low, 40), T, lev)
    return th.build_columns(lev, T[:, None], q[:, None], np.zeros((19, 1)), np.zeros((19, 1)), z[:, None], np.array([1013.]),
                            np.array([t_sfc + 1.]), np.array([q[0]]), np.array([0.]), np.zeros(1), np.zeros(1))


def test_cape_positive_for_unstable_and_zero_for_stable():
    from nova import thermo as th
    sb, ml, mu = th.parcels(_sounding())
    assert 1000 < mu['cape'][0] < 5000 and mu['cin'][0] <= 0
    sb2, _, mu2 = th.parcels(_sounding(t_sfc=285, rh_low=40))
    assert mu2['cape'][0] < mu['cape'][0]


def test_lcl_matches_rule_of_thumb():
    from nova import thermo as th
    C = _sounding()
    sb, _, _ = th.parcels(C)
    spread = C['T'][0, 0] - C['Td'][0, 0]
    assert abs(sb['lcl_z'][0] - 125 * spread) < 250


def test_wet_bulb_between_dewpoint_and_temperature():
    from nova import thermo as th
    T, Td, p = np.array([300.]), np.array([285.]), np.array([1000.])
    tw = th.wet_bulb(T, Td, p)
    assert Td < tw < T


# weights ----------------------------------------------------------------------
def test_baseline_table_sums_to_100():
    from nova.config import BASELINE, WINDOWS
    for i in range(len(WINDOWS)):
        assert sum(v[i] for v in BASELINE.values()) == 100


@pytest.mark.parametrize('lead', [0, 5, 6, 23, 24, 71, 72, 120])
def test_weights_renormalise_and_sum_to_one(lead):
    from nova import weights as W
    w, prov = W.dynamic(lead, ['ukv', 'ifs', 'gfs', 'ifs_ens', 'gefs', 'aifs', 'aifs_ens', 'mo_global'], 'environment', skill={})
    assert abs(sum(w.values()) - 1) < 1e-9 and all(v >= 0 for v in w.values())
    assert 'icon_eu' in prov['ineligible'] and 'icon_eu' not in w
    fam = {}
    from nova.config import MODELS, FAMILY_CAP
    for m, v in w.items():
        fam[MODELS[m]['family']] = fam.get(MODELS[m]['family'], 0) + v
    for f, v in fam.items():
        assert v <= FAMILY_CAP[f] + 1e-6


def test_skill_shifts_weight_but_is_shrunk():
    from nova import weights as W
    skill = {'thunder': {'0': {'ukv': {'n': 100, 'fss': 0.8}, 'gfs': {'n': 100, 'fss': 0.2}}}}
    w0, _ = W.dynamic(3, ['ukv', 'gfs', 'ifs'], 'environment', skill={})
    w1, _ = W.dynamic(3, ['ukv', 'gfs', 'ifs'], 'environment', skill=skill)
    assert w1['ukv'] / w1['gfs'] > w0['ukv'] / w0['gfs']


def test_cell_weights_handle_partial_coverage():
    from nova import weights as W
    m1 = np.array([[True, False]])
    m2 = np.array([[True, True]])
    cw = W.cell_weights({'ukv': 0.7, 'gfs': 0.3}, {'ukv': m1, 'gfs': m2})
    assert np.allclose(cw['ukv'] + cw['gfs'], 1) and cw['gfs'][0, 1] == 1


# terrain ----------------------------------------------------------------------
def test_orographic_ascent_sign():
    from nova import terrain
    from nova.grid import Grid
    g = Grid('t', 'EPSG:27700', 0, 0, 2000.0, 60, 40)
    x = np.arange(60) * 2000.0
    h = np.tile(np.clip((x - 40000) * 0.02, 0, 600), (40, 1)).astype(np.float32)    # ridge rising eastwards
    T = terrain.derive_static(g, h, h * 0, h * 0, h, h, np.ones_like(h))
    flow = terrain.flow_diagnostics(T, g, np.full(h.shape, 10.0), np.zeros(h.shape), np.full(h.shape, 0.01))
    mid = flow['w_oro'][20, 30]
    assert mid > 0                                                                 # westerly onto rising ground
    flow2 = terrain.flow_diagnostics(T, g, np.full(h.shape, -10.0), np.zeros(h.shape), np.full(h.shape, 0.01))
    assert flow2['w_oro'][20, 30] < 0                                              # easterly = descent
    assert T['aspect_deg'][20, 30] == pytest.approx(270, abs=1)                    # slope faces west


def test_flat_terrain_gives_no_terrain_signal():
    from nova import terrain
    from nova.grid import Grid
    g = Grid('t', 'EPSG:27700', 0, 0, 2000.0, 30, 30)
    h = np.full((30, 30), 120.0, np.float32)
    T = terrain.derive_static(g, h, h * 0, h * 0, h, h, np.ones_like(h))
    flow = terrain.flow_diagnostics(T, g, np.full(h.shape, 15.0), np.full(h.shape, 5.0), np.full(h.shape, 0.01))
    assert np.abs(flow['w_oro']).max() < 1e-6 and np.abs(flow['windward_exposure']).max() < 1e-3


def test_terrain_tiles_have_no_seams():
    """Built terrain (if present) must not jump at 1° tile edges."""
    import nova.config as cfg
    p = pathlib.Path('D:/TCM-NOVA/data/terrain/gb2km-terrain-1.1.0.npz')
    if not p.exists():
        pytest.skip('terrain not built on this machine')
    h = np.load(p)['h_mean']
    from nova.grid import Grid
    lon, lat = Grid.get('gb2km').lonlat
    edge = np.abs(lat - np.round(lat)) < 0.01
    d = np.abs(np.diff(h, axis=0))
    assert np.median(d[edge[:-1]]) < 3 * np.median(d) + 5


# hazards: no hotspots from terrain alone --------------------------------------
def test_terrain_cannot_create_storms_without_model_signal():
    from nova import hazards as hz
    shp = (40, 40)
    z = np.zeros(shp, np.float32)
    D = {k: z + v for k, v in dict(mu_cape=1500, ml_cin=-10, omega_700=-1, convective_temperature=280, pbl_height=1500, mu_cape_mixed_phase=600,
                                   mu_el_z=10000, shear_0_6km=20, wbz=2500, lapse_700_500=7, dcape=900, mean_wind_u=10, mean_wind_v=0,
                                   ml_lcl_z=1200, scp=3, stp=1, pw=30, corfidi_upshear=5).items()}
    flow = {'w_oro': z + 0.8, 'w_oro_eff': z + 0.8}
    H = hz.compute({'t2': z + 300, 'conv_10m': z + 1e-4}, D, {}, flow, {'gfs': z.copy()}, {}, {'gfs': z + 1}, {}, 2000, 3)
    assert H['p_thunder'].max() == 0                                              # no model signal -> no storm
    H2 = hz.compute({'t2': z + 300, 'conv_10m': z + 1e-4}, D, {}, flow, {'gfs': z + 0.4}, {}, {'gfs': z + 1}, {}, 2000, 3)
    for k, v in H2.items():
        if k.startswith('p_'):
            assert v.min() >= 0 and v.max() <= 1


def test_terrain_lee_reduces_probability():
    from nova import hazards as hz
    shp = (30, 30)
    z = np.zeros(shp, np.float32)
    D = {k: z + v for k, v in dict(mu_cape=1000, ml_cin=-20, omega_700=0, convective_temperature=310, pbl_height=1500, mu_cape_mixed_phase=300,
                                   mu_el_z=9000, shear_0_6km=10, wbz=2500, lapse_700_500=6.5, dcape=500, mean_wind_u=5, mean_wind_v=0,
                                   ml_lcl_z=1000, scp=0, stp=0, pw=25, corfidi_upshear=10).items()}
    up = hz.compute({'conv_10m': z}, D, {}, {'w_oro': z + 0.5}, {'gfs': z + 0.3}, {}, {'gfs': z + 1}, {}, 2000, 3)
    dn = hz.compute({'conv_10m': z}, D, {}, {'w_oro': z - 0.5}, {'gfs': z + 0.3}, {}, {'gfs': z + 1}, {}, 2000, 3)
    assert up['p_thunder'].mean() > dn['p_thunder'].mean()


# nightly learning ------------------------------------------------------------
def test_learning_scores():
    from nova.learn import score
    p = np.array([0.9, 0.8, 0.1, 0.0, 0.5])
    o = np.array([True, False, True, False, True])
    s = score(p, o)
    assert s['hits'] == 2 and s['false_alarms'] == 1 and s['misses'] == 1
    assert 0 <= s['brier'] <= 1


def test_live_pairs_roundtrip_into_calibration(tmp_data, monkeypatch):
    """The nightly job's lightning-only pairs -> a lightning calibration that halves a 2x over-forecast where the
    instability is weak, and leaves the other MUCAPE classes alone."""
    from nova import calibrate
    monkeypatch.setattr(calibrate, 'CAL_SINCE', '2000-01-01')
    (tmp_data / 'learning' / 'pairs').mkdir(parents=True)
    rng = np.random.default_rng(3)
    for d in range(10):
        day = (datetime.now(timezone.utc).date() - timedelta(days=d + 1)).isoformat()
        p = rng.random((2, 6000)).astype(np.float32)
        o = rng.random((2, 6000)) < 0.5 * p                               # the model over-forecasts by 2x
        c = np.full((2, 6000), 50, np.float16)                            # weak instability throughout
        np.savez_compressed(tmp_data / 'learning' / 'pairs' / f'main-{day}.{calibrate.LIVE_FORMAT}.npz',
                            lead=np.array([3, 6], np.float32), p=p.astype(np.float16), o=o, c=c)
    out = calibrate.fit(live_days=60)
    c = out['p_thunder']
    assert c['form'] == calibrate.FORM and c['applied'] and c['n_days'] == 10
    assert c['brier_test_new'] < c['brier_test_in_force']
    calibrate._CACHE.clear()
    q, used = calibrate.calibrate_field(np.array([0.8], np.float32), 6, 'p_thunder', cape=np.array([50.0]))
    assert used and abs(q[0] - 0.4) < 0.08
    q, _ = calibrate.calibrate_field(np.array([0.8], np.float32), 6, 'p_thunder', cape=np.array([500.0]))
    assert abs(q[0] - 0.8) < 1e-3                                          # strong instability: left alone


def test_lightning_calibration_is_smooth_in_lead_and_never_lifts_zero():
    from nova import calibrate
    spec = {'form': calibrate.FORM, 'knots': [0, 0.5, 1], 'lead_nodes': [6, 18, 36, 60, 84], 'cape_edges': [100, 300],
            'curves': {str(b): {'all': [0, 0.5, 1], '0': [0, 0.5 - 0.1 * b, 0.6 - 0.1 * b]} for b in range(5)}}
    cape = np.array([50.0, 50.0, np.nan])
    p = np.array([0.0, 0.5, 0.5], np.float32)
    a = calibrate.apply_lightning(p, 6, cape, spec)
    assert a[0] == 0 and abs(a[1] - 0.5) < 1e-6 and abs(a[2] - 0.5) < 1e-6   # unknown MUCAPE -> the 'all' curve
    m = calibrate.apply_lightning(p, 12, cape, spec)                      # halfway between the 6 h and 18 h curves
    assert abs(m[1] - 0.45) < 1e-6
    steps = [calibrate.apply_lightning(p, h, cape, spec)[1] for h in np.arange(60, 90, 0.5)]
    assert max(abs(np.diff(steps))) < 0.01                                 # no jump at T+72 (or anywhere)


def test_shipped_lightning_calibration_lowers_weak_instability(monkeypatch):
    from nova import calibrate
    monkeypatch.setattr(calibrate, 'SHIPPED_FILE', ROOT / 'nova' / 'calibration_lightning.json')
    calibrate._CACHE.clear()
    spec = calibrate.spec_for('p_thunder')
    assert spec and spec['form'] == calibrate.FORM
    p = np.full(3, 0.2, np.float32)
    for lead in (3, 30, 60, 90):
        q, used = calibrate.calibrate_field(p, lead, 'p_thunder', cape=np.array([20.0, 200.0, 800.0]))
        assert used and q[0] < 0.05 and abs(q[1] - 0.2) < 1e-3 and abs(q[2] - 0.2) < 1e-3
    q, used = calibrate.calibrate_field(np.full(2, 0.2, np.float32), 3, 'hyper_p_thunder')
    assert not used and np.allclose(q, 0.2)                                # no Hyper-Short curve: as made


def test_state_keeps_only_recent_lightning_pairs():
    import tarfile
    from nova import cloud
    today = datetime.now(timezone.utc).date()
    keep = lambda n: cloud._keep_pair(tarfile.TarInfo('pairs/' + n)) is not None
    assert keep(f'main-{today}.l1.npz') and keep('hindcast-cache.npz')
    assert not keep(f'main-{today}.npz')                                   # the old radar-event pairs
    assert not keep(f'main-{today - timedelta(days=90)}.l1.npz')


def test_old_engine_calibration_is_never_applied(tmp_data):
    from nova import ai_cal, calibrate
    (tmp_data / 'calibration.json').write_text(json.dumps(
        {'p_thunder': {'1': {'applied': True, 'x': [0.5], 'y': [0.1]}}}))          # no era stamp = old engine
    calibrate._CACHE.clear()
    p = np.full((4, 4), 0.5, np.float32)
    out, used = calibrate.calibrate_field(p, 12, 'p_thunder')
    assert not used and np.allclose(out, p)
    (tmp_data / 'calibration.json').write_text(json.dumps(
        {'era': calibrate.CAL_ERA, 'p_thunder': {'1': {'applied': True, 'x': [0.5], 'y': [0.1]}}}))
    calibrate._CACHE.clear()
    out, used = calibrate.calibrate_field(p, 12, 'p_thunder')
    assert used and np.allclose(out, 0.1)


def test_rule_based_analysis_runs():
    from nova.learn import rule_based_explanation
    rep = {'products': {'main': {'scores_by_window': {'1': {'event_rate': 0.1, 'mean_p': 0.3, 'pod': 0.8, 'far': 0.6}},
                                 'diagnosis': {'false_alarm': {'ml_cin': -180, 'w_oro': 0.3}, 'hit': {'mu_cape': 900}, 'miss': {'mu_cape': 100}},
                                 'peak_timing_error_h': {'mean': 2.0, 'n_runs': 3}}}}
    t = rule_based_explanation(rep)
    assert 'over-forecast' in t and 'cap held' in t and 'windward' in t and 'under-did instability' in t


# NOVA-AI and regions ---------------------------------------------------------
def test_nova_ai_learns_region_specific_bias():
    """Synthetic truth: the raw forecast is right in England but 2x too high in Wales.
    The network must learn to correct Wales and leave England alone; isotonic cannot."""
    from nova import ai_cal
    from nova.regions import REGIONS
    rng = np.random.default_rng(0)
    rows = []
    for d in range(12):
        n = 6000
        p = rng.random(n).astype(np.float32) * 0.8
        reg = rng.choice([0, 1], n)                                          # england / wales
        truth = np.where(reg == 1, p * 0.5, p)
        y = (rng.random(n) < truth).astype(np.float32)
        st = {'h': np.zeros(n), 'slope': np.zeros(n), 'coast': np.full(n, 20.0), 'landform': np.zeros(n), 'region': reg}
        rows.append((f'2026-07-{d + 1:02d}', ai_cal.features(p, 12, {}, st), y))
    res = ai_cal.fit(rows)
    assert res['applied'] and res['brier_ai_cv'] < res['brier_raw_cv']
    net = ai_cal.Net.from_json(res['model'])
    st = lambda r: {'h': np.zeros(1), 'slope': np.zeros(1), 'coast': np.full(1, 20.0), 'landform': np.zeros(1), 'region': np.array([r])}
    pe = net.predict(ai_cal.features(np.array([0.6], np.float32), 12, {}, st(0)))[0]
    pw = net.predict(ai_cal.features(np.array([0.6], np.float32), 12, {}, st(1)))[0]
    assert abs(pe - 0.6) < 0.08 and abs(pw - 0.3) < 0.08


def test_nova_ai_refuses_with_too_little_data():
    from nova import ai_cal
    assert ai_cal.fit([('2026-07-01', np.zeros((10, len(ai_cal.FEATURES)), np.float32), np.zeros(10, np.float32))])['applied'] is False


def test_region_map_known_places():
    from nova.grid import Grid
    from nova.regions import REGIONS, region_map
    from pyproj import Transformer
    g = Grid.get('gb2km')
    land = np.ones(g.shape, np.float32)
    reg = region_map(g, land)
    tr = Transformer.from_crs('EPSG:4326', g.crs, always_xy=True)
    for name, lon, lat, want in [('London', -0.13, 51.5, 'england'), ('Cardiff', -3.18, 51.48, 'wales'), ('Snowdon', -4.08, 53.07, 'wales'),
                                 ('Edinburgh', -3.19, 55.95, 'scotland'), ('Inverness', -4.22, 57.48, 'scotland'),
                                 ('Belfast', -5.93, 54.6, 'ireland'), ('Dublin', -6.26, 53.35, 'ireland'), ('Galway', -9.05, 53.27, 'ireland'),
                                 ('Cork', -8.47, 51.9, 'ireland'), ('Carlisle', -2.93, 54.89, 'england'), ('Chester', -2.89, 53.19, 'england'),
                                 ('Stranraer', -5.03, 54.9, 'scotland')]:
        x, y = tr.transform(lon, lat)
        assert REGIONS[reg[int((y - g.y0) // g.dx), int((x - g.x0) // g.dx)]] == want, name


def test_grid_covers_all_of_ireland():
    from nova.grid import Grid
    from pyproj import Transformer
    g = Grid.get('gb2km')
    tr = Transformer.from_crs('EPSG:4326', g.crs, always_xy=True)
    x, y = tr.transform(-10.48, 52.11)                                       # Dunmore Head
    assert g.x0 < x and g.y0 < y
