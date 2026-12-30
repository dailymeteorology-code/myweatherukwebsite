"""What falls between two maps of rain (mdata/carry.py) and MWUK's amounts for a place (mdata/point.py _mwuk_rain, _mwuk_sum):
python -m pytest tools/modeldata/tests/test_carry.py
"""
import os
import sys
import tempfile
import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pytest

os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp(prefix='mdata-test-'))
os.environ.pop('MDATA_GRID', None)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mdata import carry as C, point                                     # noqa: E402
from mdata.models import VARIABLES                                      # noqa: E402

NY, NX = 520, 440


def band(x, wide=6, rate=4.0, y0=0, y1=NY):
    """A band of rain across the map, its middle at column x, with some shape along it."""
    a = np.zeros((NY, NX), np.float32)
    j = np.arange(NX)
    for i in range(y0, y1):
        a[i] = rate * np.exp(-((j - x - 14 * np.sin(i / 37)) / wide) ** 2) * (1 + 0.5 * np.sin(i / 11))
    return np.where(a < 0.05, 0, a)


def test_the_motion_is_the_bands_own():
    A, B = band(180), np.roll(band(210), 9, 0)                          # 30 cells across and 9 down in the hour
    d = C.motion(A, B)
    wet = (A > 0.5)
    assert abs(d[1][wet].mean() - 30) < 2 and abs(d[0][wet].mean() - 9) < 3


def test_a_narrow_band_wets_the_ground_between_its_two_places_evenly():
    A, B = band(180), band(212)
    mm, plain = C.amount(A, B), (A + B) / 2
    row = NY // 2
    mid = int(196 + 14 * np.sin(row / 37))                              # half-way: neither map has rain there
    assert plain[row, mid] < 0.1 < mm[row, mid]
    along = mm[row, mid - 10:mid + 11]
    assert along.min() > 0.6 * along.max()                              # evenly, where the mean of the two has two peaks
    assert abs(mm.sum() - plain.sum()) < 0.03 * plain.sum()             # and no water is won or lost


@pytest.mark.parametrize('hours, cells', [(3, 90), (6, 200)])
def test_over_three_and_six_hours_too(hours, cells):
    A, B = band(120, 12), band(120 + cells, 12)
    d = C.motion(A, B, hours)
    assert abs(d[1][A > 0.5].mean() - cells) < 0.1 * cells
    mm = C.amount(A, B, hours)
    assert abs(mm.sum() - hours * (A + B).sum() / 2) < 0.05 * mm.sum()


def test_dry_stays_dry_and_a_gap_stays_a_gap():
    Z = np.zeros((NY, NX), np.float32)
    assert C.amount(Z, Z, 3).max() == 0
    B = band(200)
    B[:, :40] = np.nan
    mm = C.amount(Z, B)
    assert np.isnan(mm[:, :40]).all() and np.isfinite(mm[:, 40:]).all()
    assert (mm[:, 40:][mm[:, 40:] > 0] >= C.DRY).all()


# ── MWUK's amounts for a place ──────────────────────────────────────────────
RUN = datetime(2026, 12, 26, 6, tzinfo=timezone.utc)
BYTES = lambda kind: 1 + 63 * kind + 20                                 # noqa: E731  derived.typed_rate: 0 rain, 1 sleet, 2 snow, 3 ice


def made(kinds, rates, t2=5.0, gone=(), hills=None):
    """MWUK's frames for the hours 0, 1, 2...: one rate and one kind over all of the map, by the hour; `gone`: hours not made; `hills`: the
    temperature of the ground some way off, where alone it is wet then."""
    r0, r1, c0, c1 = point.window()
    shape = (min(point.NY, r1 + 60) - max(0, r0 - 60), min(point.NX, c1 + 60) - max(0, c0 - 60))

    def get(v, h):
        if h in gone:
            raise FileNotFoundError(h)
        if v == 'precip_total':
            return np.full(shape, sum(rates[1:h + 1]), np.float32)
        out = np.full(shape, BYTES(kinds[h]) if v == 'ptype' and rates[h] else 0 if v == 'ptype' else {'precip_rate': rates[h], 't2': t2, 'td2': t2 - 1}[v], np.float32)
        if hills is not None:                                  # (everything there from 6 cells right of the place that is looked at)
            here = np.arange(shape[1]) < (c0 - max(0, c0 - 60)) + (c1 - c0) // 2 + 6
            out[:, here if v in ('precip_rate', 'ptype') else ~here] = {'t2': hills, 'td2': hills - 1}.get(v, 0)
        return out
    mm, snow = point._mwuk_rain(RUN, list(range(len(rates))), r0, r1, c0, c1, frames=get)
    assert mm.shape == snow.shape == (len(rates), r1 - r0, c1 - c0)
    mid = (slice(None), (r1 - r0) // 2, (c1 - c0) // 2)
    return point._lut(VARIABLES['precip_step'])[mm][mid], np.where(snow[mid] == 255, np.nan, snow[mid].astype(float))


def test_the_hours_amounts_and_how_much_of_them_is_snow():
    mm, snow = made([0, 0, 1, 2, 2], [1.0, 1.0, 1.0, 1.0, 3.0])
    assert np.isnan(mm[0]) and np.isnan(snow[0])                        # nothing falls before the first
    assert np.allclose(mm[1:], [1, 1, 1, 2], atol=0.1)
    assert np.allclose(snow[1:], [0, 25, 75, 100])                      # rain; half sleet; sleet and snow; snow


def test_freezing_rain_falls_as_rain_and_the_heavier_end_says_more():
    assert made([3, 3], [1.0, 1.0])[1][1] == 0
    assert abs(made([0, 2], [1.0, 3.0])[1][1] - 75) < 1


def test_where_the_maps_are_dry_the_air_says_what_would_fall():
    """The running total can have an amount there (_mwuk_sum)."""
    dry = [made([0, 0], [0.0, 0.0], t2)[1][1] for t2 in (5.0, 3.0, 1.0, -1.0)]
    assert dry[0] == dry[1] == 0 and 45 < dry[2] < 65 and dry[3] == 100
    assert [made([2, 0, 0], [1.0, 0.0, 0.0], 5.0)[1][h] for h in (1, 2)] == [100, 0]                # but by a map with something falling, if one end has it


def test_a_valley_under_snowy_hills_has_rain():
    """Inverness, 31 December 2026, from the runs of the 27th: snow on the hills, 5 C in the town, and its rain "falling as snow"."""
    snow = [2, 2], [1.0, 1.0]
    assert made(*snow, 5.0, hills=-1.0)[1][1] == 0 and made(*snow, -1.0, hills=-1.0)[1][1] == 100
    assert made([0, 0], [1.0, 1.0], 5.0, hills=5.0)[1][1] == 0 and made([0, 0], [1.0, 1.0], -2.0, hills=4.0)[1][1] == 100          # and cold ground beside a mild rain has snow
    # in the air between the two, what the members have falling near by counts as well: at 1 C, where the air alone would have it about half and half
    assert made(*snow, 1.0, hills=1.0)[1][1] > 70 and made([0, 0], [1.0, 1.0], 1.0, hills=1.0)[1][1] < 40
    assert made(*snow, 4.0, hills=1.0)[1][1] == 0


def half_a_byte(mm):
    """How far a byte of precip_step can be from the amount it stands for."""
    return 150 * (254 * np.sqrt(np.maximum(mm, 0) / 150) + 1) / 254 ** 2


def test_what_the_total_adds_comes_to_the_total():
    """Whatever steps are taken together, their amounts come to what the total grew by over them, but for a byte's rounding at the end."""
    r0, r1, c0, c1 = point.window()
    rng, steps = np.random.default_rng(8), [0, 1, 2, 3, 4, 5, 6, 9, 12, 18, 24]
    grew = rng.gamma(0.4, 1.5, (len(steps) - 1, point.NY, point.NX)).astype(np.float32) * (rng.random((len(steps) - 1, 1, 1)) + 0.1)
    total = dict(zip(steps, np.concatenate([np.zeros((1, point.NY, point.NX), np.float32), np.cumsum(grew, 0)])))
    asked = []
    q = point._mwuk_sum(RUN, steps, r0, r1, c0, c1, total=lambda h: asked.append(h) or total[h])
    assert q.shape == (len(steps), r1 - r0, c1 - c0) and (q[0] == 255).all() and (q[1:] < 255).all() and asked == steps[1:]
    mm = point._lut(VARIABLES['precip_step'])[q[1:]]
    here = np.stack([total[h][r0:r1, c0:c1] for h in steps[1:]])
    off = np.abs(np.cumsum(mm, 0) - here)
    assert (off <= np.maximum.accumulate(half_a_byte(mm), 0) + 0.002).all() and off.mean() < 0.03

    def gone(h):
        if h == 4:
            raise FileNotFoundError(h)
        return total[h]
    p = point._mwuk_sum(RUN, steps, r0, r1, c0, c1, total=gone)
    assert (p[[0, 4, 5]] == 255).all() and (p[1:4] == q[1:4]).all() and (p[6:] < 255).all()          # nothing is said of the time either side of it
    assert np.abs(np.cumsum(point._lut(VARIABLES['precip_step'])[p[6:]], 0)[-1] - (total[24] - total[5])[r0:r1, c0:c1]).mean() < 0.03


def test_the_amounts_are_the_running_totals_own_and_the_maps_where_it_is_gone(monkeypatch):
    from mdata.common import encode
    from mdata.models import MODELS
    r0, r1, c0, c1 = point.window()
    full = lambda x: np.full((point.NY, point.NX), x, np.float32)                               # noqa: E731
    enc = {k: VARIABLES['precip_total'][k] for k in ('lo', 'hi')} | {'scale': VARIABLES['precip_total'].get('scale', 'lin')}
    frame = {h: encode(full(20 + 0.3 * h), enc) for h in range(4)}

    def own(run, h, var):
        assert (run, var) == (RUN, 'precip_total')
        if h == 3:
            raise KeyError('its members are gone')
        return full(20 + 0.3 * h if h else 0)
    monkeypatch.setattr(MODELS['consensus'], '_total', own)
    monkeypatch.setattr(point, '_raw_again', lambda p, tries=4: (frame[int(p.stem)], enc))
    mm = point._lut(VARIABLES['precip_step'])[point._mwuk_sum(RUN, [0, 1, 2, 3], r0, r1, c0, c1)][:, 5, 5]
    assert mm[1] == pytest.approx(20.3, abs=0.25) and mm[2] == pytest.approx(20.6 - mm[1], abs=0.04)       # to a tenth, where the map's own frame moves in steps of 0.7
    assert mm[1:].sum() == pytest.approx(max(point._lut(enc)[frame[3]][5, 5], mm[1:3].sum()), abs=0.05)


def test_an_hour_that_is_not_made_leaves_a_gap_either_side():
    mm, _ = made([0] * 5, [1.0] * 5, gone=(2,))
    assert np.isfinite(mm[[1, 4]]).all() and np.isnan(mm[[2, 3]]).all()


def by_the_day(falls, total):
    """point._by_the_day on a small map, hour by hour; its amounts at the middle of it."""
    at = lambda x: None if x is None else np.full((40, 40), x, np.float16)                    # noqa: E731
    out = point._by_the_day([at(x) for x in falls], [at(x) for x in total], list(range(len(falls))))
    return [None if x is None else float(x[20, 20]) for x in out]


def test_a_days_steps_come_to_what_its_running_total_adds():
    n, wet = 31, [None] + [1.0] * 30
    assert np.allclose(by_the_day(wet, [1.0 * h for h in range(n)])[1:], 1.0, atol=0.01)
    half = by_the_day(wet, [0.5 * h for h in range(n)])
    assert np.allclose(half[18:], 0.5, atol=0.02)                                             # half as much by the total: in every hour
    assert np.allclose(half[1:7], 1.0, atol=0.01) and 0.6 < half[12] < 0.8                    # but in the first ones, which the maps know better
    assert np.allclose(by_the_day(wet, [9.0 * h for h in range(n)])[18:], 2.0, atol=0.01)     # never more than twice
    assert np.allclose(by_the_day(wet, [30.0 - h for h in range(n)])[18:], 0.4, atol=0.01)    # nor under two fifths, whatever the total does


def test_the_day_is_the_one_about_the_step():
    mm = by_the_day([None] + [1.0] * 60, list(np.concatenate([np.arange(31) * 1.0, 30 + 0.5 * np.arange(1, 31)])))
    assert abs(mm[18] - 1.0) < 0.02 and abs(mm[55] - 0.5) < 0.02 and 0.7 < mm[30] < 0.8       # half as much from the 30th hour on


def test_with_a_gap_in_the_day_or_no_total_the_amounts_stay():
    wet = [None] + [1.0] * 30
    assert by_the_day(wet[:12] + [None] + wet[13:], [0.5 * h for h in range(31)])[20] == 1.0
    assert by_the_day(wet, [None] * 31)[20] == 1.0
    assert by_the_day(wet, [0.5 * h for h in range(31)])[0] is None


def test_mwuks_cube_is_one_of_the_kinds():
    s = point.SPECS['consensus']
    assert s['grid'] == 'uk' and s['to_lead'] == 168 and s['vars'][-1] == 'precip_step'
    assert set(s['vars']) <= set(VARIABLES)


def test_the_cube_has_the_visibility_and_the_chance_of_fog_as_the_maps_have_them(tmp_path, monkeypatch):
    steps, rng = [0, 1, 2], np.random.default_rng(4)
    q = {(v, h): rng.integers(0, 255, (point.NY, point.NX), np.uint8) for v in ('vis', 'fog_chance') for h in steps}
    enc = {'vis': {'lo': 0, 'hi': 60, 'scale': 'sqrt'}, 'fog_chance': {'lo': 0, 'hi': 100, 'scale': 'lin'}}
    monkeypatch.setattr(point, 'POINT2', tmp_path / 'point2')
    monkeypatch.setattr(point, 'DATA', tmp_path)
    monkeypatch.setattr(point, '_raw_again', lambda p, tries=4: (q[p.parent.name, int(p.stem)], enc[p.parent.name]))
    monkeypatch.setattr(point, 'run_dir', lambda m, r, v: tmp_path / 'frames' / v)
    monkeypatch.setattr(point, 'steps_for', lambda m, r: steps)
    assert {'vis', 'fog_chance'} <= set(point.SPECS['consensus']['vars'])
    monkeypatch.setitem(point.SPECS, 'consensus', {**point.SPECS['consensus'], 'vars': ['vis', 'fog_chance']})
    for v, h in q:
        (tmp_path / 'frames' / v).mkdir(parents=True, exist_ok=True)
        if (v, h) != ('fog_chance', 2):                                  # an hour its fog does not reach
            (tmp_path / 'frames' / v / f'{h}.bin').touch()
    point.cube2('consensus', RUN.isoformat())
    base = tmp_path / 'point2' / 'consensus' / f'{RUN:%Y%m%dT%H%MZ}'
    man = json.loads((base / 'manifest.json').read_text())
    cube = np.fromfile(base / 'cube.u8', np.uint8).reshape(-1, 2, 3)
    r0, r1, c0, c1 = point.window()
    assert man['order'] == ['vis', 'fog_chance'] and man['vars']['vis']['scale'] == 'sqrt' and man['vars']['fog_chance']['unit'] == '%'
    assert all((cube[:, 0, h] == q['vis', h][r0:r1, c0:c1].ravel()).all() for h in steps) and (cube[:, 1, 1] == q['fog_chance', 1][r0:r1, c0:c1].ravel()).all()
    assert (cube[:, 1, 2] == 255).all() and man['vars']['fog_chance']['steps'] == [0, 1]
    assert 'later' not in man and not (base / 'later.u8').exists()       # (a run that ends with its cube)
    from mdata.models import MODELS
    made = MODELS['consensus'].made                                      # built again when its fog is made another way (server/modelData.js reckons the same)
    from mdata import phase
    assert man['made'] == 10**9 * made['vis'] + 10**8 * phase.MADE + 1000 * (made['precip_rate'] + made['rain_chance']) + made['precip_total']


def test_the_newest_long_cube_stays_beside_the_newest_ones(tmp_path, monkeypatch):
    """MWUK SHORT is long at 03 and 15 UTC alone: with the runs of 06, 09 and 12 built, the one of 03 is still the days' beyond T+54."""
    monkeypatch.setattr(point, 'POINT2', tmp_path)

    def have(top):
        for tag, n in top.items():
            (tmp_path / 'mix' / tag).mkdir(parents=True, exist_ok=True)
            (tmp_path / 'mix' / tag / 'manifest.json').write_text(json.dumps({'steps': list(range(n + 1))}))
        point.prune2('mix')
        return sorted(p.name[9:11] for p in (tmp_path / 'mix').iterdir())
    d = '20261227T'
    assert have({f'{d}0000Z': 54, f'{d}0300Z': 114, f'{d}0600Z': 54, f'{d}0900Z': 54}) == ['03', '06', '09']
    assert have({f'{d}1200Z': 54}) == ['03', '06', '09', '12']
    assert have({f'{d}1500Z': 102}) == ['03', '09', '12', '15']            # still coming in: the server asks for the old one until it is long
    assert have({f'{d}1500Z': 114}) == ['09', '12', '15']                  # a newer long one: the old one goes
    (tmp_path / 'mix' / f'{d}1500Z' / 'manifest.json').write_text('{')      # one that cannot be read is no trouble
    assert have({f'{d}1800Z': 54, f'{d}2100Z': 54}) == ['15', '18', '21']


def test_the_chance_of_rain_past_the_cube_is_beside_it_as_the_map_has_it(tmp_path, monkeypatch):
    """later.u8: a place's chance at MWUK's steps past its cube, to where ECMWF's forecasts end; a step that is not made is none."""
    steps, rng = [0, 162, 168, 174, 180, 276, 282], np.random.default_rng(5)
    q = {h: rng.integers(0, 101, (point.NY, point.NX), np.uint8) for h in steps}
    monkeypatch.setattr(point, 'POINT2', tmp_path / 'point2')
    monkeypatch.setattr(point, 'DATA', tmp_path)
    monkeypatch.setattr(point, '_raw_again', lambda p, tries=4: (q[int(p.stem)], {'lo': 0, 'hi': 254, 'scale': 'lin'}))
    monkeypatch.setattr(point, 'run_dir', lambda m, r, v: tmp_path / 'frames' / v)
    monkeypatch.setattr(point, 'steps_for', lambda m, r: steps)
    monkeypatch.setitem(point.SPECS, 'consensus', {**point.SPECS['consensus'], 'vars': ['t2']})
    for v in ('t2', 'rain_chance'):
        (tmp_path / 'frames' / v).mkdir(parents=True)
        for h in steps:
            if (v, h) != ('rain_chance', 180):
                (tmp_path / 'frames' / v / f'{h}.bin').touch()
    point.cube2('consensus', RUN.isoformat())
    base = tmp_path / 'point2' / 'consensus' / f'{RUN:%Y%m%dT%H%MZ}'
    man, (r0, r1, c0, c1) = json.loads((base / 'manifest.json').read_text()), point.window()
    assert man['steps'] == [0, 162, 168] and man['later'] == {'file': 'later.u8', 'field': 'p_rain', 'steps': [174, 180, 276]}
    later = np.fromfile(base / 'later.u8', np.uint8).reshape(man['nr'] * man['nc'], 3)
    assert (later[:, 0] == q[174][r0:r1, c0:c1].ravel()).all() and (later[:, 1] == 255).all() and (later[:, 2] == q[276][r0:r1, c0:c1].ravel()).all()
    assert (base / 'cube.u8').stat().st_size == man['nr'] * man['nc'] * 3                            # the cube itself is as it was


# ── the first hours again, with a newer radar image in them ─────────────────
def test_the_first_hours_with_a_newer_radar_image_are_what_the_whole_made_again_has(tmp_path, monkeypatch):
    """radar_part writes beside the cube, for the steps the radar changes, what building all of the cube again would put there."""
    steps, tag = [0, 1, 2, 3, 4, 5], f'{RUN:%Y%m%dT%H%MZ}'
    rng = np.random.default_rng(3)
    from scipy import ndimage
    field = lambda n: np.maximum(ndimage.gaussian_filter(rng.standard_normal((point.NY, point.NX)).astype(np.float32), 9) * n - 1, 0)   # noqa: E731
    from mdata.common import encode
    from mdata.consensus import VARIABLES_CONS
    rates, odds = {h: field(40) for h in steps}, {h: rng.integers(0, 101, (point.NY, point.NX)) for h in steps}
    enc = {v: {k: VARIABLES[v][k] for k in ('lo', 'hi')} | {'scale': VARIABLES[v].get('scale', 'lin')} for v in ('precip_rate', 'precip_total', 'ptype', 't2')}
    enc['rain_chance'] = {k: VARIABLES_CONS['rain_chance'][k] for k in ('lo', 'hi')} | {'scale': 'lin'}

    def frame(path, tries=4):
        v, h = path.parent.name, int(path.stem)
        x = {'precip_rate': lambda: rates[h], 't2': lambda: np.full(rates[0].shape, 4.0, np.float32),
             'precip_total': lambda: sum((rates[k] for k in range(1, h + 1)), np.zeros_like(rates[0])),
             'ptype': lambda: np.where(rates[h] > 0.05, BYTES(0), 0).astype(np.float32), 'rain_chance': lambda: odds[h].astype(np.float32)}[v]()
        return encode(x, enc[v]), enc[v]
    monkeypatch.setattr(point, 'POINT2', tmp_path / 'point2')
    monkeypatch.setattr(point, 'DATA', tmp_path)
    monkeypatch.setattr(point, '_raw_again', frame)
    monkeypatch.setattr(point, 'run_dir', lambda m, r, v: tmp_path / 'frames' / v)
    monkeypatch.setattr(point, 'steps_for', lambda m, r: steps)
    monkeypatch.setitem(point.SPECS, 'consensus', {**point.SPECS['consensus'], 'vars': ['precip_rate', 'precip_step']})
    from mdata.models import MODELS
    fell = lambda h: sum((rates[k] for k in range(1, h + 1)), np.zeros_like(rates[0]))           # noqa: E731
    monkeypatch.setattr(MODELS['consensus'], '_total', lambda run, h, var: fell(h))
    for v in ('precip_rate', 'rain_chance'):
        (tmp_path / 'frames' / v).mkdir(parents=True)
        for h in steps:
            (tmp_path / 'frames' / v / f'{h}.bin').touch()
    base = tmp_path / 'point2' / 'consensus' / tag

    def cube():
        man = json.loads((base / 'manifest.json').read_text())
        return man, np.fromfile(base / 'cube.u8', np.uint8).reshape(-1, len(man['order']), len(steps))
    point.radar_part(RUN.isoformat())                                    # no cube yet and no image: nothing happens
    assert not base.exists()
    point.cube2('consensus', RUN.isoformat())
    man, was = cube()
    assert man['radar'] is None and man['order'] == list(point.RADAR_VARS)
    r0, r1, c0, c1 = point.window()                                      # its chance of rain is the map's own, at the place, to the per cent
    assert (was[:, 2, 0] == 255).all() and all((was[:, 2, h] == odds[h][r0:r1, c0:c1].ravel()).all() for h in steps[1:])
    mm = lambda a: np.nan_to_num(point._lut(man['vars']['precip_sum'])[a])                            # noqa: E731
    there = np.stack([fell(h)[r0:r1, c0:c1].ravel() for h in steps], 1)
    short = lambda q: (np.abs(np.cumsum(mm(q), 1) - there) <= np.maximum.accumulate(half_a_byte(mm(q)), 1) + 0.002).all()       # noqa: E731
    assert (was[:, 4, 0] == 255).all() and short(was[:, 4])               # its amounts come to the running total, hour by hour
    for h in (1, 2):                                                     # the radar's image, to the second hour
        rates[h], odds[h] = field(50), rng.integers(0, 101, (point.NY, point.NX))
    (tmp_path / 'radar_start.json').write_text(json.dumps({'consensus': {tag: {'at': '2026-12-26T07:45:00+00:00', 'to': 2}}}))
    point.radar_part(RUN.isoformat())
    r = json.loads((base / 'radar.json').read_text())
    assert r['steps'] == [0, 1, 2, 3] and r['to'] == 2 and r['order'] == man['order']
    part = np.fromfile(base / r['file'], np.uint8).reshape(was.shape[0], 5, 4)
    point.cube2('consensus', RUN.isoformat())
    man, now = cube()
    assert man['radar']['to'] == 2 and not (base / 'radar.json').exists()
    assert (part == now[:, :, :4]).all()
    assert (was[:, 0, :4] != part[:, 0]).any() and (was[:, 0, 3:] == now[:, 0, 3:]).all()
    assert (was[:, 4, 1:3] != part[:, 4, 1:3]).any()
    there = np.stack([fell(h)[r0:r1, c0:c1].ravel() for h in steps], 1)
    assert short(now[:, 4])
    assert (was[:, 2, 1:3] != part[:, 2, 1:3]).any() and (part[:, 2, 2] == odds[2][r0:r1, c0:c1].ravel()).all()
