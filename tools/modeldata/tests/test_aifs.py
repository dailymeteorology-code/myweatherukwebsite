"""ECMWF's AI model, the AIFS (mdata/models.py), and its ensemble (mdata/ens.py): python -m pytest tools/modeldata/tests/test_aifs.py

29 Dec 2026, the user: "make it so the ECMWF AIFS has precipitation type and any other missing variable". Its type is made straight
from its own precipitation and snowfall, and every layer it lists can be made from what its files hold. Nothing is fetched here: the
files are made up, on a coarse grid of the whole world.
"""
import functools
import gc
import os
import re
import sys
import tempfile
import threading
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pytest

os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp(prefix='mdata-test-'))
os.environ.pop('MDATA_GRID', None)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mdata import models                                               # noqa: E402  (first: the ensembles read the models as they load)
from mdata import derived as D, ens, job                               # noqa: E402
from mdata.common import NX, NY, lonlat, read_frame, write_frame        # noqa: E402
from mdata.models import AIFS, ALIASES, MODELS, VARIABLES               # noqa: E402

RUN = datetime(2026, 12, 29, 12, tzinfo=timezone.utc)
LEVELS = (1000, 925, 850, 700, 600, 500, 400, 300, 250, 200, 150, 100, 50, 10)
GRID = {'Ni': 180, 'Nj': 91, 'latitudeOfFirstGridPointInDegrees': 90.0, 'latitudeOfLastGridPointInDegrees': -90.0,
        'longitudeOfFirstGridPointInDegrees': -180.0, 'jDirectionIncrementInDegrees': 2.0, 'iDirectionIncrementInDegrees': 2.0}
LAT, LON = np.meshgrid(90.0 - 2.0 * np.arange(91), -180.0 + 2.0 * np.arange(180), indexing='ij')
# what its files hold (the index of 29 Dec 2026): the first step's alone last
SURFACE = '100u 100v 10u 10v 2d 2t cp fscov hcc lcc mcc msl rowe sf skt sp ssrd strd tcc tcw tp'.split()
FIRST = ['lsm', 'sdor', 'slor', 'z']
# a mild, damp winter's day: temperatures (K) and heights (m) by level, water in the air (kg/kg)
T = dict(zip(LEVELS, (281, 277, 273, 264, 257, 248, 236, 222, 217, 216, 215, 213, 206, 205)))
Z = dict(zip(LEVELS, (110, 760, 1450, 3000, 4180, 5550, 7150, 9100, 10300, 11700, 13500, 16000, 20300, 30500)))
Q = dict(zip(LEVELS, (5.5e-3, 4.5e-3, 3.4e-3, 1.4e-3, 7e-4, 3e-4, 1e-4, 3e-5, 1e-5, 5e-6, 3e-6, 3e-6, 3e-6)))
DAY = {'2t': 280.0, '2d': 278.0, 'skt': 281.0, 'sp': 99000.0, 'msl': 100500.0, '10u': 6.0, '10v': 3.0, '100u': 9.0, '100v': 4.0, 'tcc': 0.8,
       'lcc': 0.5, 'mcc': 0.4, 'hcc': 0.2, 'tcw': 14.0, 'fscov': 0.25, 'lsm': 1.0, 'z': 980.665, 'sdor': 10.0, 'slor': 0.01,
       'tp': lambda h: 0.5 * h, 'sf': 0.0, 'cp': lambda h: 0.1 * h, 'rowe': lambda h: 0.2 * h, 'ssrd': lambda h: 1e5 * h, 'strd': lambda h: 1e6 * h}


class Files:
    """A model of the AIFS's kind reading files whose fields are `DAY` with `day` over it: {name or (name, level): a number, a field
    on GRID, or one of the hour}. `asked` lists what was read: (hour, name, level)."""
    def __init__(self, monkeypatch, day=None, model=None):
        self.day, self.asked, self.model = {**DAY, **(day or {})}, [], model or AIFS()
        monkeypatch.setattr(self.model, 'index', self.index, raising=False)
        monkeypatch.setattr(models, 'fetch_ranges', lambda url, ranges, **_: {i: (int(re.search(r'-(\d+)h-', url).group(1)), at) for at, _, i in ranges})
        monkeypatch.setattr(models, 'decode_grib', self.decode)

    def holds(self, h):
        return ([('sfc', p, None) for p in SURFACE + (FIRST if h == 0 else [])] + [('sol', p, k) for p in ('sot', 'vsw') for k in (1, 2)]
                + [('pl', p, k) for p in ('gh', 't', 'u', 'v', 'w', 'z') for k in LEVELS] + [('pl', 'q', k) for k in LEVELS[:-1]])

    def index(self, run, h, wave=False):
        self.model._host[(run, h, wave)] = 'files'
        return [{'levtype': t, 'param': p, 'levelist': k, '_offset': i, '_length': 1} for i, (t, p, k) in enumerate(self.holds(h))]

    def decode(self, blob):
        h, at = blob
        t, p, k = self.holds(h)[at]
        self.asked.append((h, p, k))
        by_level = {'t': T, 'gh': Z, 'q': Q}
        v = next((self.day[n] for n in ((p, k), p) if n in self.day), None)
        if v is None or (t == 'pl' and p not in self.day and (p, k) not in self.day):
            v = by_level[p][k] if p in by_level else {'u': 0.2 * (1100 - k) ** 0.8, 'v': 4.0, 'w': -0.3, 'z': 9.8 * Z.get(k, 0), 'sot': 279.0, 'vsw': 0.35}[p]
        v = v(h) if callable(v) else v
        return np.broadcast_to(np.asarray(v, np.float64), LAT.shape).ravel(), GRID


@functools.lru_cache(None)
def cell(lat, lon):
    x, y = lonlat()
    return np.unravel_index(int(np.argmin((y - lat) ** 2 + (x - lon) ** 2)), x.shape)


def at(a, lat=53.0, lon=-1.0):
    return float(np.asarray(a)[cell(lat, lon)])


def kind(b):
    """A type's byte -> (what falls, mm/h)."""
    return (('rain', 'sleet', 'snow', 'ice')[int(b - 1) // 63], D.RT_LO * (D.RT_HI / D.RT_LO) ** ((b - 1) % 63 / D.RT_LEVELS)) if b else ('dry', 0.0)


# ── the type ────────────────────────────────────────────────────────────────
@pytest.mark.parametrize('share, want', [(0.0, 'rain'), (0.25, 'rain'), (0.35, 'sleet'), (0.65, 'sleet'), (0.75, 'snow'), (1.0, 'snow'), (1.3, 'snow')])
def test_the_type_is_the_models_own_snowfall_against_its_own_precipitation(monkeypatch, share, want):
    f = Files(monkeypatch, {'sf': lambda h: 0.5 * h * share, '2t': 276.0})
    got, rate = kind(at(f.model.field(RUN, 48, 'ptype', 42)))
    assert got == want and abs(rate - 0.5) < 0.04                      # 3 mm in the six hours is 0.5 mm/h


def test_it_is_what_fell_since_the_step_before_and_nothing_at_the_start(monkeypatch):
    f = Files(monkeypatch, {'tp': lambda h: 30.0 if h >= 24 else 0.0, 'sf': lambda h: 30.0 if h >= 24 else 0.0, '2t': 270.0})
    assert kind(at(f.model.field(RUN, 24, 'ptype', 18)))[0] == 'snow' and at(f.model.field(RUN, 30, 'ptype', 24)) == 0
    asked = len(f.asked)
    assert not f.model.field(RUN, 0, 'ptype', None).any() and len(f.asked) == asked


def test_rain_and_snow_stay_where_each_falls(monkeypatch):
    """Snow in the north, rain in the south, one sky dry: each place its own, and the share of it that is frozen says the same."""
    snow = np.where(LAT > 56, 1.0, 0.0)
    f = Files(monkeypatch, {'tp': lambda h: np.where(LON > 10, 0.0, 0.4 * h), 'sf': lambda h: np.where(LON > 10, 0.0, 0.4 * h) * snow, '2t': 275.0})
    t, share = f.model.field(RUN, 48, 'ptype', 42), f.model.field(RUN, 48, 'frozen_pct', 42)
    assert kind(at(t, 59.0))[0] == 'snow' and at(share, 59.0) > 99
    assert kind(at(t, 51.0))[0] == 'rain' and at(share, 51.0) < 1
    wet = np.isfinite(share) & (t > 0)
    assert np.array_equal(((t[wet] - 1) // 63) == 2, share[wet] >= 100 * D.SNOW_SHARE)


WARM_ALOFT = {('t', 925): 275.0, ('t', 850): 274.5}


@pytest.mark.parametrize('day, want', [
    ({'2t': 271.0, **WARM_ALOFT}, 'ice'),                               # rain onto freezing ground, out of a layer above 0 C
    ({'2t': 271.0, ('t', 925): 270.0, ('t', 850): 268.0}, 'rain'),       # cold all the way up: the model says rain, and rain it stays
    ({'2t': 274.0, **WARM_ALOFT}, 'rain'),                              # the ground is not freezing
    ({'2t': 271.0, **WARM_ALOFT, 'sp': 80000.0}, 'rain'),               # those levels are under the ground there
    ({'2t': 271.0, **WARM_ALOFT, 'sf': lambda h: 0.5 * h}, 'snow'),      # its own snow is snow
])
def test_ice_only_where_its_own_air_says_so(monkeypatch, day, want):
    assert kind(at(Files(monkeypatch, {('t', 700): 263.0, **day}).model.field(RUN, 48, 'ptype', 42)))[0] == want


def test_the_air_above_is_read_only_when_rain_falls_on_freezing_ground(monkeypatch):
    f = Files(monkeypatch, {'2t': 280.0})
    f.model.field(RUN, 48, 'ptype', 42)
    assert sorted(f.asked) == [(42, 'sf', None), (42, 'tp', None), (48, '2t', None), (48, 'sf', None), (48, 'tp', None)]


# ── what two steps side by side share ───────────────────────────────────────
def test_steps_made_side_by_side_read_a_step_once_and_keep_nothing(monkeypatch):
    f = Files(monkeypatch)
    held = f.model._since_start(RUN, 12)
    f.model._fell(RUN, 18, 12)
    f.model._fell(RUN, 12, 6)
    assert f.asked.count((12, 'tp', None)) == 1 and f.asked.count((12, 'sf', None)) == 1
    del held
    gc.collect()
    assert not len(f.model._sums)


def test_one_that_is_still_being_read_is_waited_for(monkeypatch):
    f, go = Files(monkeypatch), threading.Event()
    read = f.decode
    monkeypatch.setattr(models, 'decode_grib', lambda b: (go.wait(20), read(b))[1])
    t = threading.Thread(target=lambda: f.model._fell(RUN, 12, 6))
    t.start()
    while (RUN, 12) not in f.model._sums:
        pass
    mine = f.model._since_start(RUN, 12)
    assert not mine.done()
    go.set()
    assert at(mine.result(20)[0]) == pytest.approx(6.0)
    t.join(20)
    assert f.asked.count((12, 'tp', None)) == 1


def test_a_step_that_failed_is_tried_again(monkeypatch):
    f = Files(monkeypatch)
    read, bad = f.decode, [True]
    monkeypatch.setattr(models, 'decode_grib', lambda b: read(b) if not bad else (_ for _ in ()).throw(OSError(f'cut short {bad.pop()}')))
    with pytest.raises(OSError):
        f.model._fell(RUN, 12, 6)
    assert at(f.model._fell(RUN, 12, 6)[0]) == pytest.approx(3.0)


# ── the job ─────────────────────────────────────────────────────────────────
def test_the_type_needs_no_other_layer_and_keeps_the_frames_that_are_there(monkeypatch):
    Files(monkeypatch, {'sf': lambda h: 0.5 * h, '2t': 271.0}, model=MODELS['aifs'])
    monkeypatch.setattr(job, 'steps_for', lambda model, run: [0, 6, 12, 18])
    d = job.run_dir('aifs', RUN, 'ptype')
    write_frame(d / '6.bin', np.full((NY, NX), 9.0, np.float32), VARIABLES['ptype'], {'step': 6})              # from before, made the old way
    job.main('aifs', RUN.isoformat(), 'ptype', first=12)
    got = {h: read_frame(d / f'{h}.bin')[0] for h in (0, 6, 12, 18)}
    assert not got[0].any() and (got[6] == 9.0).all()
    assert [kind(at(got[h]))[0] for h in (12, 18)] == ['snow', 'snow']
    assert not job.run_dir('aifs', RUN, 'precip_rate').exists() and not job.run_dir('aifs', RUN, 'snow_rate').exists()
    assert job.covers('aifs', RUN, 'ptype', [0, 6, 12, 18])


# ── its other layers ────────────────────────────────────────────────────────
def test_every_layer_it_lists_can_be_made_from_what_its_files_hold(monkeypatch):
    f, m = Files(monkeypatch, {'sf': lambda h: 0.1 * h}), MODELS['aifs']
    assert set(m.variables) <= set(VARIABLES) and len(m.variables) == len(set(m.variables))
    monkeypatch.setattr(f.model, '_to_display', lambda a, meta, nearest=False: np.asarray(a, np.float32).reshape(LAT.shape))        # on the files' own grid: quicker
    own = [v for v in m.variables if v not in m._recipes and v not in ALIASES and v not in ('wx', 'snow_cond', 'snow_depth')]      # (its depth is worked out from its snowfall: test_lying.py)
    for v in own:
        a = np.asarray(f.model.field(RUN, 48, v, 42))
        assert a.shape == LAT.shape and np.isfinite(a).all(), v
    for v in ('t2_change3', 'mslp_tend3', 'precip_3h'):                                      # its steps are six hours apart
        assert v not in m.variables, v
    for v in ('gust10', 'vis', 'snow_swe', 'olr', 'hpbl', 'lightning'):         # it does not publish them, and nothing stands in for them
        assert v not in m.variables, v


def test_the_new_layers_have_the_right_numbers(monkeypatch):
    f = Files(monkeypatch, {'sf': lambda h: 0.1 * h})
    v = {k: at(f.model.field(RUN, 48, k, 42)) for k in ('rain_total', 'runoff_total', 'sp', 'q2', 'orog', 't300', 'z10hpa', 't10hpa', 'z50hpa', 'w500', 'soil_t18', 'soil_m28', 'shear6')}
    want = {'rain_total': 19.2, 'runoff_total': 9.6, 'sp': 990.0, 'q2': 5.44, 'orog': 100.0, 't300': -51.15, 'z10hpa': 3050.0, 't10hpa': -68.15, 'z50hpa': 2030.0,
            'w500': -0.3, 'soil_t18': 5.85, 'soil_m28': 35.0, 'shear6': np.hypot(0.2 * 600 ** 0.8 - 6.0, 1.0) * 1.943844}
    assert v == {k: pytest.approx(x, rel=0.004) for k, x in want.items()}


def test_humidity_as_ecmwf_measures_it():
    rh = lambda t, q, p: float(models._rh_ecmwf(np.array([t]), np.array([q]), p)[0])          # noqa: E731
    assert rh(10.0, 7.63e-3 * 0.8, 1000.0) == pytest.approx(80, abs=1)                         # against water in mild air
    ice = 0.622 * 6.1115 * np.exp(22.452 * -40.0 / (272.55 - 40.0)) / 500.0
    assert rh(-40.0, ice, 500.0) == pytest.approx(100, abs=1.5)                                # against ice at -40 C, where water would make it 68
    assert rh(-40.0, 5 * ice, 500.0) == 100


def test_the_showalter_index_falls_as_the_air_at_850_hpa_warms_and_moistens(monkeypatch):
    s = [at(Files(monkeypatch, {('t', 850): t, ('q', 850): q, ('t', 500): 253.0}).model.field(RUN, 48, 'showalter', 42)) for t, q in ((274, 0.002), (280, 0.006), (288, 0.012))]
    assert s[0] > 8 and s[0] > s[1] > s[2] and s[2] < -4


def test_the_spin_of_its_winds(monkeypatch):
    """A steady turn to the left about 55 N 0 E at 1e-5 a second: twice that in spin, and as much the other way for one to the right."""
    x, y = np.radians(LON) * np.cos(np.radians(LAT)) * 6.371e6, np.radians(LAT - 55) * 6.371e6
    for way in (1, -1):
        m = Files(monkeypatch, {('u', 500): -way * 1e-5 * y, ('v', 500): way * 1e-5 * x}).model
        assert at(m.field(RUN, 48, 'vort500', 42), 55.0, 0.0) == pytest.approx(2.0 * way, abs=0.1)


def test_the_soil_is_under_the_land_only_and_the_hills_are_read_once(monkeypatch):
    sea = np.where(LON < -4, np.nan, 0.35)
    f = Files(monkeypatch, {('vsw', 1): sea, ('vsw', 2): sea, ('sot', 2): 285.0, 'z': np.where(LAT > 56, 9806.65, 0.0)})
    for h in (6, 12):
        t, w, hills = (f.model.field(RUN, h, v, h - 6) for v in ('soil_t18', 'soil_m28', 'orog'))
        assert np.isnan(at(t, 53.0, -9.0)) and np.isnan(at(w, 53.0, -9.0)) and at(t, 53.0, 1.0) == pytest.approx(11.85, abs=0.01)
        assert np.array_equal(np.isnan(t), np.isnan(w))
        assert at(hills, 59.0) == pytest.approx(1000, abs=1) and at(hills, 51.0) == pytest.approx(0, abs=1)
    assert f.asked.count((0, 'z', None)) == 1 and f.asked.count((0, 'vsw', 1)) == 1


def test_the_soil_is_as_wet_at_the_coast_as_behind_it(monkeypatch):
    """The files give a cell's mean with its water counted as dry: a tenth of the soil's own where a tenth of the cell is land."""
    share = np.select([LON < -6, LON < -2, LON < 0], [0.0, 0.1, 0.8], 1.0)                      # sea, the coast, land; and an islet out at sea
    share[(LAT == 58) & (LON == -12)] = 0.2
    wet = np.where(share > 0, 0.35 * share, np.nan)
    share[(LAT == 52) & (LON == 4)] = 0.5                                                       # half a lake, whose land is counted alone: not twice that
    f = Files(monkeypatch, {('vsw', 1): wet, ('vsw', 2): wet, 'lsm': share})
    for v in ('soil_m', 'soil_m28'):
        a = f.model.field(RUN, 12, v, 6)
        assert [at(a, 52.0, x) for x in (-4.0, -2.0, 0.0, 1.5, 4.0)] == [pytest.approx(35, abs=0.1)] * 5, v
        assert np.isnan(at(a, 53.0, -9.0)) and np.isnan(at(a, 58.0, -12.0)), v
    assert job.made_now('aifs', 'soil_m') == 2 and job.made_now('aifs', 'ptype') is None              # the frames from before are made again; its type's stay


def test_the_snow_risk_counts_the_melting_from_the_ground_up():
    """Its wet-bulb freezing level is above the sea: over a hill of 1000 m, 1100 m is as good as 100 m at the coast."""
    assert {'wbfz', 'orog'} <= set(D.snow_cond_inputs(MODELS['aifs'].variables))
    assert 'orog' not in D.snow_cond_inputs(MODELS['ukv'].variables)                            # the UKV's is above the ground already
    def risk(wbfz, hill):
        f = {k: np.full((25, 25), v, np.float32) for k, v in dict(precip_rate=0.5, snow_rate=0.0, t2=1.5, td2=0.5, t850=-4.0, thick=527.0, rh850=95.0, wbfz=wbfz, orog=hill).items()}
        return float(D.snow_cond_score(f, 10.0)[12, 12])
    assert risk(1100.0, 1000.0) == pytest.approx(risk(100.0, 0.0)) and risk(1100.0, 0.0) < 0.7 * risk(1100.0, 1000.0)


# ── its ensemble ────────────────────────────────────────────────────────────
def test_its_ensemble_gives_the_moisture_and_the_run_off_too():
    e = ens.ENSEMBLES['aifs_ens']
    assert {'pw', 'runoff_24h'} <= set(e.fields) and set(e.fields) <= set(ens.FIELDS)
    raw = lambda h, p: np.full((50, 2, 2), {'tcw': 21.0, 'rowe': 0.5 * h}[p], np.float32)       # noqa: E731
    assert (e.field(RUN, 48, 'pw', raw) == 21).all()
    assert (e.field(RUN, 48, 'runoff_24h', raw) == 12).all() and (e.field(RUN, 12, 'runoff_24h', raw) == 6).all()    # mm already, unlike ECMWF ENS's
    big = ens.ENSEMBLES['ecmwf_ens']
    raw = lambda h, p: np.full((50, 2, 2), {'tcwv': 21.0, 'ro': 5e-4 * h}[p], np.float32)       # noqa: E731
    assert (big.field(RUN, 48, 'pw', raw) == 21).all() and np.allclose(big.field(RUN, 48, 'runoff_24h', raw), 12)
