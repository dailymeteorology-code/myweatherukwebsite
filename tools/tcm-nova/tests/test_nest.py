"""One place, one answer (nova/nest.py, nova/europe/uk_run.py): the UK run laid into Europe's map.

    python -m pytest tools/tcm-nova/tests/test_nest.py -q
"""
import json
import sys
import zlib
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from nova import chance as CH                # noqa: E402
from nova import store                       # noqa: E402
from nova.grid import Grid                   # noqa: E402
from nova.nest import Nest                   # noqa: E402

UTC = timezone.utc
INIT = datetime(2026, 12, 22, 9, tzinfo=UTC)
FINE, WIDE = Grid.get('gb2km'), Grid.get('storm10km')


def at(grid, a, lat, lon):
    g = grid.lonlat
    return float(a[np.unravel_index(np.argmin((g[1] - lat) ** 2 + ((g[0] - lon) * np.cos(np.radians(lat))) ** 2), a.shape)])


LONDON, HEBRIDES, MADRID, NORWICH = (51.5, -0.1), (57.5, -7.3), (40.4, -3.7), (52.63, 1.3)


@pytest.fixture(scope='module')
def nest():
    return Nest(FINE, WIDE)


def test_a_square_has_the_mean_of_the_finer_map(nest):
    lon, lat = FINE.lonlat
    m = nest.mean(lat)
    assert nest.inside.sum() == pytest.approx(465 * 625 / 25, rel=.02)
    ok = np.isfinite(m)
    assert (ok == nest.inside).all() and np.abs(m - WIDE.lonlat[1])[ok].max() < .06          # its own latitude, but for the squares cut by the edge
    gap = np.where(lat > 55, np.nan, lat)
    assert np.isnan(at(WIDE, nest.mean(gap), 57, -4)) and np.isfinite(at(WIDE, nest.mean(gap), 53, -2))


@pytest.mark.parametrize('kind, own, new', [('chance', .02, .4), ('chance', .5, .03), ('amount', 100., 900.), ('plain', -20., -30.)])
def test_inside_it_is_the_finer_map_and_around_it_no_edge_shows(nest, kind, own, new):
    o = np.full(WIDE.shape, own, np.float32)
    m = nest.lay(o, nest.mean(np.full(FINE.shape, new, np.float32)), kind)
    assert np.allclose(m[nest.inside], new, rtol=1e-3) and at(WIDE, m, *MADRID) == pytest.approx(own, rel=1e-3)
    step = max(np.abs(np.diff(m, axis=0)).max(), np.abs(np.diff(m, axis=1)).max())
    assert step < .12 * abs(new - own), step                                                 # from one square to the next
    near = 1e-3 * max(abs(own), abs(new))
    assert m.min() >= min(own, new) - near and m.max() <= max(own, new) + near


def test_nothing_stays_nothing(nest):
    z = np.zeros(WIDE.shape, np.float32)
    assert np.abs(nest.lay(z, nest.mean(np.zeros(FINE.shape, np.float32)), 'chance')).max() < 1e-6
    m = nest.lay(z, nest.mean(np.full(FINE.shape, np.nan, np.float32)), 'plain')
    assert np.isnan(m[nest.inside]).all() and (m[~nest.inside] == 0).all()                    # blank there stays blank, and says nothing of the rest


# ── a run of Europe's with the UK run in it ──────────────────────────────────
def field(run, *path):
    raw = zlib.decompress(run.joinpath(*path).read_bytes())
    return np.frombuffer(raw, np.float16).reshape(WIDE.shape).astype(np.float32)


def uk_run(root, init, km=40.0, storm=.5):
    """A UK run of two times and a whole day: a storm over the Hebrides, and T500 of -30 everywhere."""
    lon, lat = FINE.lonlat
    p = np.where((lat > 56.5) & (lon < -5.5), storm, .01).astype(np.float32)
    w = store.RunWriter('main', init, {'init_utc': init.isoformat(), 'grid': FINE.meta(), 'engine_version': 'nova-v5-3.2', 'chance': {'km': km}})
    one = np.ones(FINE.shape, np.float32)
    for lead in (0, 3):
        w.frame(lead * 60, (init + timedelta(hours=lead)).isoformat(), {'p_thunder': p, 'p_lightning': p * .3, 't500': one * -30, 'mslp': one * 1000, 'ml_cape': one * 200,
                                                                        'shear_0_6km': one * 20, 'precip_accum': one * lead, 'p_initiation': one * 0, 'freezing_level': one * 700}, {})
    day = w.dir / 'days' / '2026-12-22'
    day.mkdir(parents=True)
    (day / 'p_thunder.bin').write_bytes(zlib.compress(np.minimum(p * 1.5, 1).astype(np.float16).tobytes()))
    return w.publish('published')


def europe_run(monkeypatch, tmp_path):
    from nova.europe import run as R
    monkeypatch.setattr(store, 'DATA', tmp_path)
    monkeypatch.setattr('nova.cloud.assets', lambda tag: [])
    d = tmp_path / 'europe' / 'europe-20261222T0900Z.partial'
    (d / 'frames').mkdir(parents=True)
    w = store.RunWriter.__new__(store.RunWriter)
    w.dir, w.manifest = d, {'frames': [], 'fields': {}}
    one = np.ones(WIDE.shape, np.float32)
    for lead in (0, 3, 6):
        w.frame(lead * 60, (INIT + timedelta(hours=lead)).isoformat(), {'p_thunder': one * .1, 'p_lightning': one * .03, 'p_training': one * .05, 'precip': one, 'mslp': one * 1005, 't500': one * -20,
                                                                        'wmaxshear': one * 5, 'freezing_height': one * 900, 'cloud_base_height': one * 800, 'p_usual': one * .02}, {})
    out = R.finish(INIT, d, w.manifest['frames'], {}, {}, 0.0)
    return out, json.loads((out / 'manifest.json').read_text())


def test_the_uk_reads_the_same_on_europes_map(tmp_path, monkeypatch):
    monkeypatch.setattr(store, 'DATA', tmp_path)
    uk_run(tmp_path, INIT)
    out, m = europe_run(monkeypatch, tmp_path)
    assert m['uk']['run_id'] == 'main-20261222T0900Z' and m['uk']['maps'] == 2 and m['uk']['whole_days'] and 'same on both' in m['method']
    get = lambda lead, n: field(out, 'frames', str(lead * 60), f'{n}.bin')                                        # noqa: E731
    p = get(3, 'p_thunder')
    assert at(WIDE, p, *HEBRIDES) == pytest.approx(.5, abs=.002) and at(WIDE, p, *LONDON) == pytest.approx(.01, abs=.001) and at(WIDE, p, *MADRID) == pytest.approx(.1, abs=.002)
    assert at(WIDE, get(3, 't500'), *NORWICH) == pytest.approx(-30, abs=.05) and at(WIDE, get(3, 't500'), *MADRID) == pytest.approx(-20, abs=.05)
    assert at(WIDE, get(0, 'freezing_height'), *LONDON) == pytest.approx(700, abs=1) and at(WIDE, get(0, 'cloud_base_height'), *LONDON) == pytest.approx(800, abs=1)
    assert at(WIDE, get(0, 'wmaxshear'), *LONDON) == pytest.approx(400, abs=2)                                    # sqrt(2 x 200) x 20
    assert at(WIDE, get(3, 'p_training'), *HEBRIDES) == pytest.approx(.25, abs=.003)                              # half the storms, as before
    assert at(WIDE, get(3, 'precip_accum'), *LONDON) == pytest.approx(3, abs=.02) and at(WIDE, get(6, 'precip_accum'), *MADRID) == pytest.approx(6, abs=.02)
    # a time the UK run does not have keeps Europe's own; a whole day has the UK run's own
    assert at(WIDE, get(6, 'p_thunder'), *HEBRIDES) == pytest.approx(.1, abs=.002)
    day = field(out, 'days', '2026-12-22', 'p_thunder.bin')
    assert at(WIDE, day, *HEBRIDES) == pytest.approx(.75, abs=.002) and at(WIDE, day, *LONDON) == pytest.approx(.015, abs=.001)
    want = CH.together([np.float32(.1)] * 3, (1.5, 3, 3), m['chance']['day']['thunder'])
    assert at(WIDE, day, *MADRID) == pytest.approx(float(want), abs=.002)
    assert m['days'][0]['stats']['p_thunder']['max'] == pytest.approx(.75, abs=.01) and m['frames'][1]['stats']['p_thunder']['max'] == pytest.approx(.5, abs=.01)


def test_an_older_uk_run_lends_its_times_but_not_its_days(tmp_path, monkeypatch):
    monkeypatch.setattr(store, 'DATA', tmp_path)
    uk_run(tmp_path, INIT - timedelta(hours=3))
    out, m = europe_run(monkeypatch, tmp_path)
    assert m['uk']['maps'] == 1 and not m['uk']['whole_days']
    assert at(WIDE, field(out, 'frames', '0', 'p_thunder.bin'), *HEBRIDES) == pytest.approx(.5, abs=.002)          # its T+3 is Europe's T+0
    assert at(WIDE, field(out, 'frames', '0', 'precip_accum.bin'), *LONDON) == 0                                    # but its rain is counted from its own start
    assert at(WIDE, field(out, 'days', '2026-12-22', 'p_thunder.bin'), *HEBRIDES) > .4                              # from the times as they are now


@pytest.mark.parametrize('why', ['another distance', 'too old', 'none'])
def test_without_a_uk_run_that_fits_the_map_is_europes_own(tmp_path, monkeypatch, why):
    monkeypatch.setattr(store, 'DATA', tmp_path)
    if why != 'none':
        uk_run(tmp_path, INIT - timedelta(hours=18 if why == 'too old' else 0), km=40.0 if why == 'too old' else 10.0)
    out, m = europe_run(monkeypatch, tmp_path)
    assert m['uk'] is None and 'same on both' not in m['method']
    assert at(WIDE, field(out, 'frames', '180', 'p_thunder.bin'), *HEBRIDES) == pytest.approx(.1, abs=.002)
