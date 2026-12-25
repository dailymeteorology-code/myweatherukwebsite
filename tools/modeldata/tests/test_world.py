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
