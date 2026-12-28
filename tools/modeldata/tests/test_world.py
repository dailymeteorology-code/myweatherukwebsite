"""The world cubes (mdata/world.py): the rain of a half-day, the Day and Night of a place, and the cube's bytes."""
import json

import numpy as np

from mdata import world as W


def test_the_cells_kept_are_land_and_one_round():
    b = np.zeros((6, 8), bool)
    b[0, 0] = b[3, 4] = True
    r = W._round(b)
    assert r[0, 7] and r[1, 7] and r[1, 1]                    # the date line joins up
    assert not r[5].any()                                      # the poles do not
    assert r[2:5, 3:6].all() and r.sum() == 9 + 6
    cells = W.cells25()
    at = lambda la, lo: int(round((90 - la) * 4)) * W.NX25 + int(round((lo + 180) * 4)) % W.NX25    # noqa: E731
    keep = set(cells.tolist())
    for la, lo in ((51.5, 0), (57.25, -3.75), (40.75, -74), (-33.75, 151.25), (25.25, 55.25), (1.25, 103.75), (64.25, -22), (-54.75, -68.25)):
        assert at(la, lo) in keep, (la, lo)
    for la, lo in ((45, -30), (0, -20), (-40, -120), (50, 170)):
        assert at(la, lo) not in keep, (la, lo)


def test_day_and_night_by_longitude():
    # the UK's Day (06 to 18 UTC) ends at 18, New York's (about 11 to 23) nearest 00, Tokyo's (21 to 09) nearest 06 or 12
    assert W.day_parity(np.array([0.0]))[0] == 1
    assert W.day_parity(np.array([-75.0]))[0] == 0
    assert W.day_parity(np.array([90.0]))[0] == 0
    assert W.day_parity(np.array([179.9]))[0] == W.day_parity(np.array([-179.9]))[0]


def test_the_rain_of_a_half_day():
    # ten forecasts: seven with 4 mm, three of it in the first six hours; three dry
    a = np.array([[3.0]] * 7 + [[0.0]] * 3)
    b = np.array([[1.0]] * 7 + [[0.0]] * 3)
    x, y, top, p = W.half_days(a, b)
    assert p[0] == 70
    assert np.isclose(x[0] + y[0], 4) and np.isclose(x[0], 3)
    assert top[0] == 4
    # four of ten: no rain in the middle forecast, and the chance says forty
    x, y, top, p = W.half_days(a[3:].repeat(1, axis=0)[3:], b[3:][3:])
    assert p[0] == 25 and x[0] == y[0] == 0
    # nothing anywhere
    x, y, top, p = W.half_days(np.zeros((5, 1)), np.zeros((5, 1)))
    assert p[0] == 0 and x[0] == 0 and top[0] == 0


def test_a_cube_reads_back(tmp_path):
    order = {'t2': W.REL, 'p_rain': W.PCT, 'wind10': W.of('wind10')}
    rows = W.Rows(order, [156, 162, 168], 2)
    rows.put('t2', 0, np.array([-41.3, 30.0]))
    rows.put('t2', 1, np.array([-30.0, 41.2]))
    rows.put('t2', 2, np.array([np.nan, 25.0]))
    rows.put('p_rain', 0, np.array([12.4, 100.0]))
    rows.put('p_rain', 1, np.array([50.0, 60.0]), np.array([True, False]))
    rows.put('wind10', 2, np.array([10.0, np.nan]))
    grid = {'ny': 2, 'nx': 3, 'lat0': 1.0, 'dlat': -1.0, 'lon0': 0.0, 'dlon': 1.0}
    out = tmp_path / '20260101T0000Z'
    W.write_cube(out, rows, np.array([1, 5]), grid, np.array([100, 40], np.uint8), np.array([700, -20], np.int16), {'run': 'r', 'tag': out.name})
    man = json.loads((out / 'manifest.json').read_text(encoding='utf-8'))
    assert man['order'] == ['t2', 'p_rain', 'wind10'] and man['ncell'] == 2 and man['run'] == 'r'
    assert np.fromfile(out / 'index.i32', '<i4').tolist() == [-1, 0, -1, -1, -1, 1]
    raw = np.fromfile(out / 'cube.u8', np.uint8).reshape(2, W.HEAD + 3 * 3)
    base = raw[:, :1].astype(np.int8)
    assert base.ravel().tolist() == [-42, 25]
    assert raw[:, 1].tolist() == [100, 40]
    assert raw[:, 2:4].copy().view('<i2').ravel().tolist() == [700, -20]
    t = raw[:, 4:7]
    assert np.allclose(base[0, 0] + t[0, :2] * 0.25, [-41.25, -30], atol=0.13) and t[0, 2] == 255
    assert np.allclose(base[1, 0] + t[1] * 0.25, [30, 41.25, 25], atol=0.13)
    assert raw[0, 7:10].tolist() == [12, 50, 255] and raw[1, 7:10].tolist() == [100, 255, 255]
    assert raw[0, 10:12].tolist() == [255, 255] and raw[0, 12] < 255 and raw[1, 12] == 255


def test_humidity():
    assert np.isclose(W.rh_of(np.array([10.0]), np.array([10.0]))[0], 100)
    assert 50 < W.rh_of(np.array([20.0]), np.array([10.0]))[0] < 56


def test_a_variable_may_have_steps_of_its_own_and_be_kept_in_files(tmp_path):
    order = {'t2': W.REL, 'p_rain': W.PCT, 'wind10': {**W.of('wind10'), 'steps': [0, 3]}}
    out = tmp_path / '20260101T0000Z'
    tmp = W._partial(out)
    rows = W.Rows(order, [0, 1, 2, 3], 2, tmp)
    assert (tmp / 't2.rows').exists() and rows.steps_of('wind10') == [0, 3] and rows.steps_of('t2') == [0, 1, 2, 3]
    for h in range(4):
        rows.at('t2', h, np.array([h, -h], float))
    rows.at('wind10', 3, np.array([20.0, 40.0]))
    rows.at('p_rain', 2, np.array([0.0, 100.0]))
    W.write_cube(out, rows, np.array([0, 4]), {'ny': 2, 'nx': 3}, np.array([100, 40], np.uint8), np.array([0, 5], np.int16), {'run': 'r'}, tmp)
    assert sorted(p.name for p in out.iterdir()) == ['cube.u8', 'index.i32', 'manifest.json'] and not tmp.exists()
    man = json.loads((out / 'manifest.json').read_text(encoding='utf-8'))
    assert man['vars']['wind10']['steps'] == [0, 3] and 'steps' not in man['vars']['t2']
    raw = np.fromfile(out / 'cube.u8', np.uint8).reshape(2, W.HEAD + 4 + 4 + 2)
    assert np.allclose(raw[:, :1].astype(np.int8) + raw[:, 4:8] * 0.25, [[0, 1, 2, 3], [0, -1, -2, -3]])
    assert raw[:, 8:12].tolist() == [[255, 255, 0, 255], [255, 255, 100, 255]]
    assert raw[0, 12] == 255 and raw[0, 13] < raw[1, 13] < 255


def test_how_many_of_the_forecasts_bring_rain_over_sea_and_land(monkeypatch, tmp_path):
    monkeypatch.setattr(W.chance, 'ENS', tmp_path / 'rain')
    monkeypatch.setattr(W, 'RAIN_STEPS', [6, 12, 18])
    wet, run = W.Wet(), W._utc('2026-12-26T00:00:00+00:00')
    row, col = np.divmod(np.arange(W.NY25 * W.NX25), W.NX25)
    west = col < 700                                                    # 5 W
    # what has fallen by T+6, 12 and 18 in four forecasts: two wet from the start in the west, one from T+12 everywhere, one never;
    # and a fifth read from T+12 on only, wet everywhere in the last six hours
    fall = {('ifs', 1): (west * 0.3, 0, 0), ('ifs', 2): (west * 0.2, west * 0.19, 0), ('aifs', 1): (0, 1.0, 0.1), ('aifs', 2): (0, 0, 0), ('aifs', 3): (None, 0, 5.0)}
    for k, h in enumerate(W.RAIN_STEPS):
        for who, mm in fall.items():
            if k or mm[0] is not None:
                wet.add(h, who, sum(np.zeros(col.size) + (x or 0 if np.isscalar(x) or x is None else x) for x in mm[:k + 1]))
    wet.keep(run)
    with np.load(tmp_path / 'rain' / '20261226T0000Z.npz') as z:
        got = {int(h): z[h] for h in z.files}
    assert sorted(got) == [6, 12, 18] and all(a.shape == (W.NY25, W.NX25) and a.dtype == np.uint8 for a in got.values())
    at = lambda h, la, lo: int(got[h][int((90 - la) * 4), int((lo + 180) * 4)])                              # noqa: E731
    for sea, land in (((50, -30), (65, -20)), ((36, -12), (52.5, -8))):  # by sea and by land
        for la, lo in (sea, land):
            assert [at(h, la, lo) for h in (6, 12, 18)] == [50, 25, 20]
    for la, lo in ((52, 0), (55, 5), (48, 30), (60, 40), (20, 10)):
        assert [at(h, la, lo) for h in (6, 12, 18)] == [0, 25, 20]
    r, c = W.chance.cells('eu')                                         # every cell a place of the maps is drawn from is there
    for a in (0, 1):
        for b in (0, 1):
            assert (got[18][r.astype(int) + a, (c.astype(int) + b) % W.NX25] == 20).all()
    assert got[18][-1].max() == 0                                       # not the South Pole


def test_the_share_of_the_ground_with_rain():
    ny, nx = W.GRID10['ny'], W.GRID10['nx']
    hit = np.zeros((ny, nx), bool)
    assert not W.share_within(hit).any()
    hit[:] = True
    assert np.allclose(W.share_within(hit), 100, atol=0.01)
    # one cell with rain on the equator at the date line: its neighbours have some of it, those on the other side too, and none far off
    hit[:] = False
    hit[ny // 2, 0] = True
    s = W.share_within(hit)
    assert s[ny // 2, 0] > 0 and np.isclose(s[ny // 2, nx - 1], s[ny // 2, 1]) and s[ny // 2, nx - 1] > 0
    assert s[ny // 2, 20] == 0 and s[ny // 2 + 20, 0] == 0
    # near the pole a box as wide on the ground takes in more cells
    hit[:] = False
    hit[ny - 12, 100] = True
    assert (W.share_within(hit)[ny - 12] > 0).sum() > 5 * (s[ny // 2] > 0).sum()


def test_the_second_opinion(monkeypatch, tmp_path):
    # the newest run that is out to its last step, of the four a day
    out = {'20261227T06', '20261227T00'}
    monkeypatch.setattr(W, 'exists', lambda u: any(f'{t[:8]}/{t[9:]}z/aifs-single' in u and '-168h-' in u for t in out))
    now = W.datetime(2026, 12, 27, 17, 40, tzinfo=W.timezone.utc)
    assert W.newest_ai(now) == W.datetime(2026, 12, 27, 6, tzinfo=W.timezone.utc)
    out.clear()
    assert W.newest_ai(now) is None
    # a cube of it: kelvin to degrees, metres a second to miles an hour, where the wind comes from, pascals to hectopascals
    cells = np.array([5, 9])
    monkeypatch.setattr(W, 'WORLD', tmp_path)
    monkeypatch.setattr(W, 'cells25', lambda: cells)
    monkeypatch.setattr(W, 'heights25', lambda run: (np.full(20, 40.0), np.full(20, 900.0), np.full(20, 0.8)))
    monkeypatch.setattr(W, 'GRID25', {'ny': 4, 'nx': 5, 'lat0': 1.0, 'dlat': -1.0, 'lon0': 0.0, 'dlon': 1.0})
    field = {'2t': 263.15, '2d': 253.15, '10u': -10.0, '10v': 0.0, 'msl': 101300.0}
    monkeypatch.setattr(W.AIFS, 'read', lambda run, h, p, lev, *a: (p, h))
    monkeypatch.setattr(W, 'grid_values', lambda m, at: (np.full(at.size, field[m[0]]) + (m[1] if m[0] == '2t' else 0), None))
    W.ai(W.datetime(2026, 12, 27, 6, tzinfo=W.timezone.utc), [0, 6])
    f = tmp_path / 'ai' / '20261227T0600Z'
    man = json.loads((f / 'manifest.json').read_text())
    assert man['steps'] == [0, 6] and man['order'] == ['t2', 'td2', 'wind10', 'wdir10', 'mslp'] and man['version'] == 3
    raw = np.frombuffer((f / 'cube.u8').read_bytes(), np.uint8).reshape(2, 4 + 5 * 2)
    base, body = raw[0, :1].view(np.int8)[0], raw[0, 4:].reshape(5, 2)
    assert raw[0, 1] == 80 and raw[0, 2:4].view('<i2')[0] == 900          # its land, and the ground of the AI model itself
    assert np.allclose(base + body[0] * man['vars']['t2']['rel'], [-10, -4])
    dec = lambda k, e: e['lo'] + body[k] / 254 * (e['hi'] - e['lo'])      # noqa: E731
    assert np.allclose(dec(1, man['vars']['td2']), -20, atol=.25)
    assert np.allclose(dec(3, man['vars']['wdir10']), 90, atol=1)
    assert np.allclose(dec(4, man['vars']['mslp']), 1013, atol=.4)


def test_the_files_of_a_near_run():
    files = W.near_files()
    assert len(files) == len(set(files))
    names = {(v, h): n for v, h, n in files}
    assert names['precip', 1].endswith('PT01H') and names['precip', 57].endswith('PT03H') and names['precip', 150].endswith('PT06H') and ('precip', 0) not in names
    assert names['tmax_step', 150].endswith('max-PT06H') and ('tmax_step', 60) not in names
    assert names['gust10', 3].endswith('PT03H') and names['gust10', 150].endswith('PT06H') and ('gust10', 1) not in names
    assert {h for v, h, _ in files if v == 't2'} == set(W.NEAR_STEPS)


# ── the amounts of ECMWF's days (28 Dec 2026) ───────────────────────────
def test_a_day_begins_at_the_suns_midnight():
    lon = np.array([0.0, -8.0, 30.0, -74.0, -100.0, 151.0, 179.9, -179.9])
    assert W.day_begins(lon).tolist() == [0, 0, 0, 1, 1, 2, 2, 2] and W.day_begins(np.array([90.0]))[0] == 3


def test_a_days_rain_is_the_middle_of_the_forecasts_days():
    # ten forecasts, each with 4 mm on that day, half of them early and half late: every half-day is dry in the middle one, the day is not
    early, late = np.array([[4.0]] * 5 + [[0.0]] * 5), np.array([[0.0]] * 5 + [[4.0]] * 5)
    none = np.zeros((10, 1))
    out = W.day_sums([none, early, late, none])
    assert out.shape == (4, 1) and np.isclose(out.sum(), 4) and np.allclose(out[:, 0], [0, 2, 2, 0], atol=1e-3)
    # four of ten bring 5 mm: the middle forecast's day is dry, and nothing is said to fall
    four = np.array([[5.0]] * 4 + [[0.0]] * 6)
    assert np.allclose(W.day_sums([four, none]), 0)
    # two of the day's six hours known: what is known of it
    assert np.isclose(W.day_sums([early + late, early + late]).sum(), 8)


def test_the_amounts_of_the_late_cube(monkeypatch, tmp_path):
    """The whole of `late` with twelve forecasts of rain, at a place whose day begins at 00 UTC and one where it begins at 06."""
    from datetime import datetime, timezone
    cells = np.array([(90 - 45) * 4 * W.NX25 + (0 + 180) * 4, (90 - 40) * 4 * W.NX25 + (-90 + 180) * 4])
    flat = np.zeros(W.NY25 * W.NX25, np.float32)
    monkeypatch.setattr(W, 'WORLD', tmp_path)
    monkeypatch.setattr(W, 'cells25', lambda: cells)
    monkeypatch.setattr(W, 'heights25', lambda run: (flat, flat, flat + 1))
    monkeypatch.setattr(W, 'LATE_IFS', {k: 6 for k in W.LATE_IFS})
    monkeypatch.setattr(W, 'LATE_AIFS', {k: 6 for k in W.LATE_AIFS})
    monkeypatch.setattr(W, 'RAIN_FROM', 6)
    steps = [156, 162, 168, 174, 180, 186, 192, 198]
    # 1 mm every six hours in all of them, and in half of them 6 mm more in the six hours to T+174, in the other half in those to T+180
    def total(m, h):
        return h / 6 + (6 if h >= (174 if m <= 3 else 180) else 0)
    for ens in (W.IFS, W.AIFS):
        monkeypatch.setattr(ens, 'index', lambda run, h: None)
        monkeypatch.setattr(ens, 'read', lambda run, h, p, m, *a: (p, h, m))
    value = lambda p, h, m: total(m, h) if p == 'tp' else 280.0 if p in ('2t', '2d', 'mx2t6', 'mn2t6') else 101300.0 if p == 'msl' else 0.0      # noqa: E731
    monkeypatch.setattr(W, 'grid_values', lambda msg, at: (flat + value(*msg), 'mm' if msg[0] == 'tp' else None))
    W.late(datetime(2026, 12, 25, 0, tzinfo=timezone.utc), steps)
    f = tmp_path / 'late' / '20261225T0000Z'
    man = json.loads((f / 'manifest.json').read_text())
    raw = np.frombuffer((f / 'cube.u8').read_bytes(), np.uint8).reshape(2, -1)
    k = W.HEAD + sum(len(man['vars'][v].get('steps', man['steps'])) for v in man['order'][:man['order'].index('precip_sum')])
    e = man['vars']['precip_sum']
    mm = (raw[:, k:k + len(steps)] / 254 * np.sqrt(e['hi'])) ** 2
    # T+168 is 00 UTC: at the first place the day's 4 + 6 mm are shared by the six hours they fall in, on average
    assert np.allclose(mm[0, 3:7], [4, 4, 1, 1], atol=0.12) and np.allclose(mm[0, :3], 1, atol=0.06)
    # at 90 W the day begins at 06 UTC, T+174: that day has one of the two halves' 6 mm in the middle forecast's 7, the day before too
    assert np.isclose(mm[1, 3], mm[1, :4].sum() * 4 / 7, atol=0.35) and np.allclose(mm[1, 5:8], mm[1, 5], atol=0.06)
    assert (raw[:, k:k + len(steps)] < 255).all()                          # an amount for each six hours, the last day's as far as it is known


# ── places in Europe (28 Dec 2026) ──────────────────────────────────────
def europe_cell(lat, lon):
    from pyproj import Transformer
    from mdata.common import grid_meta
    g = grid_meta('eu')
    x, y = Transformer.from_crs('EPSG:4326', g['proj'], always_xy=True).transform(lon, lat)
    return int(np.rint((g['y_top'] - y) / g['dx'])), int(np.rint((x - g['x0']) / g['dx']))


def test_the_cells_of_europe_are_its_land_and_one_round():
    from mdata.common import grid_meta
    share, cells = W.land_wide(np.load(W.LAND)['land'])
    g = grid_meta('eu')
    assert share.shape == (g['ny'], g['nx']) and share.dtype == np.uint8 and share.max() == 100
    keep = np.zeros(share.size, bool)
    keep[cells] = True
    keep = keep.reshape(share.shape)
    for name, la, lo in (('Paris', 48.857, 2.352), ('Reykjavik', 64.15, -21.94), ('Athens', 37.98, 23.73), ('Palma', 39.57, 2.65), ('Santorini', 36.42, 25.43), ('North Cape', 71.1, 25.7),
                         ('Moscow', 55.75, 37.6), ('Malta', 35.9, 14.5), ('Torshavn', 62.01, -6.77), ('Dublin', 53.35, -6.26)):
        r, c = europe_cell(la, lo)
        assert keep[r - 1:r + 2, c - 1:c + 2].all() or name in ('Santorini', 'Malta', 'Torshavn', 'Palma', 'Reykjavik', 'North Cape', 'Dublin', 'Athens') and keep[r, c], name
    for la, lo in ((45, -20), (57, 3), (40, 6), (30.0, 10.0), (60, 60), (64.2, -51.7), (75, 20)):          # the sea, and outside the box
        assert not keep[europe_cell(la, lo)], (la, lo)
    assert 90000 < cells.size < 130000 and (np.diff(cells) > 0).all()


def test_the_cube_of_places_in_europe(monkeypatch, tmp_path):
    """What the maps have, cell by cell, and the rain made from them as for a place in the UK; its chance alone past a week."""
    from datetime import datetime, timezone
    from mdata import common, job, point
    from mdata.common import encode, grid_meta
    from mdata.models import MODELS, VARIABLES
    g = grid_meta('eu')
    shape = (g['ny'], g['nx'])
    x = np.broadcast_to(np.arange(shape[1], dtype=np.float32), shape)
    steps = [0, 3, 6, 9]
    say = {'t2': lambda h: x / 100 - h, 'td2': lambda h: x / 100 - h - 2, 'wind10': lambda h: 10.0 + h, 'gust10': lambda h: 20.0 + h, 'mslp': lambda h: 1000.0 + h,
           'tcc': lambda h: 50.0, 'precip_rate': lambda h: 2.0, 'ptype': lambda h: 2 * 63 + 20.0, 'precip_total': lambda h: 1.5 * h, 'rain_chance': lambda h: 60.0 if h < 100 else 30.0}
    read = []

    lost = {('tcc', 6)}                                       # a step that could not be made

    def raw(path):
        v, h = path.parent.name, int(path.stem)
        if (v, h) in lost:
            raise FileNotFoundError(path)
        read.append((v, h))
        e = VARIABLES[v]
        return encode(np.full(shape, say[v](h), np.float32), e), {k: e[k] for k in ('lo', 'hi', 'scale') if k in e}
    monkeypatch.setattr(common, 'GRID', 'eu')
    for k, v in {'NX': g['nx'], 'NY': g['ny'], 'KM': 10.0, '_raw_again': raw}.items():
        monkeypatch.setattr(point, k, v)
    monkeypatch.setattr(job, 'run_dir', lambda model, run, v: tmp_path / model / v)
    monkeypatch.setattr(point, 'run_dir', job.run_dir)
    monkeypatch.setattr(job, 'steps_for', lambda model, run: [*steps, 174, 180])
    monkeypatch.setattr(job, 'wait_turn', lambda *a: None)
    monkeypatch.setattr(MODELS['consensus_eu'], '_total', lambda run, h, v: np.full(shape, 1.5 * h, np.float32))
    for h in (3, 6, 9, 174, 180):
        (tmp_path / 'consensus_eu' / 'rain_chance').mkdir(parents=True, exist_ok=True)
        (tmp_path / 'consensus_eu' / 'rain_chance' / f'{h}.bin').touch()
    for v, status in (('t2', {'made': 20000}), ('rain_chance', {'made': 7}), ('tcc', {'state': 'complete'})):
        (tmp_path / 'consensus_eu' / v).mkdir(parents=True, exist_ok=True)
        (tmp_path / 'consensus_eu' / v / 'status.json').write_text(json.dumps(status))
    monkeypatch.setattr(W, 'WORLD', tmp_path / 'world')
    W.mwuk(datetime(2026, 12, 28, 0, tzinfo=timezone.utc))
    f = tmp_path / 'world' / 'mwuk' / '20261228T0000Z'
    man = json.loads((f / 'manifest.json').read_text())
    assert man['steps'] == steps and man['spans'] == [0, 3, 3, 3] and man['vars']['p_rain']['steps'] == [*steps, 174, 180] and man['grid']['name'] == 'eu'
    assert man['made'] == dict.fromkeys((*W.MWUK_MAPS, *W.MWUK_ALSO), 0) | {'t2': 20000, 'rain_chance': 7}            # as the maps say themselves
    index = np.fromfile(f / 'index.i32', '<i4').reshape(shape)
    r, c = europe_cell(48.857, 2.352)
    size = W.HEAD + sum(len(man['vars'][v].get('steps', steps)) for v in man['order'])
    cube = np.fromfile(f / 'cube.u8', np.uint8).reshape(-1, size)
    row = cube[index[r, c]]
    assert index.max() + 1 == len(cube) == man['ncell'] and row[1] == 100 and abs(row[2:4].copy().view('<i2')[0] - 60) < 80

    def of(v):
        k = W.HEAD
        for u in man['order']:
            n = len(man['vars'][u].get('steps', steps))
            if u == v:
                q, e = row[k:k + n].astype(float), man['vars'][u]
                q[q == 255] = np.nan
                a = q * e['rel'] + row[:1].view(np.int8)[0] if 'rel' in e else e['lo'] + (q / 254) ** 2 * e['hi'] if e.get('scale') == 'sqrt' else e['lo'] + q / 254 * (e['hi'] - e['lo'])
                return a if v != 'p_rain' and v != 'snow_share' else q
            k += n
    assert np.allclose(of('t2'), c / 100 - np.array(steps), atol=0.3) and np.allclose(of('td2'), of('t2') - 2, atol=0.5)
    assert np.allclose(of('wind10'), [10, 13, 16, 19], atol=0.5) and np.allclose(of('mslp'), [1000, 1003, 1006, 1009], atol=0.5) and np.allclose(of('tcc'), [50, 50, np.nan, 50], atol=0.5, equal_nan=True)
    assert np.allclose(of('precip_rate'), 2, atol=0.1) and np.isnan(of('precip_step')[0]) and np.allclose(of('precip_step')[1:], 6, atol=0.5)
    assert np.allclose(np.nansum(of('precip_sum')), 13.5, atol=0.2) and np.allclose(of('snow_share')[1:], 100)
    assert np.isnan(of('p_rain')[0]) and np.allclose(of('p_rain')[1:], [60, 60, 60, 30, 30], atol=0.5)
    lost |= {(v, h) for v in ('wind10', 'gust10') for h in steps}
    try:
        W.mwuk(datetime(2026, 12, 28, 0, tzinfo=timezone.utc))
        assert False, 'made without its wind'
    except SystemExit:
        assert json.loads((f / 'manifest.json').read_text()) == man          # the one there was stays
    monkeypatch.setattr(common, 'GRID', 'uk')
    try:
        W.mwuk(datetime(2026, 12, 28, 0, tzinfo=timezone.utc))
        assert False, 'made on the UK\'s grid'
    except SystemExit:
        pass
