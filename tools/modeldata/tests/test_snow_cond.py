"""The snow conditions index (mdata/derived.py): python -m pytest tools/modeldata/tests/test_snow_cond.py"""
import os
import sys
import tempfile
from pathlib import Path

import numpy as np

os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp(prefix='mdata-test-'))
os.environ.pop('MDATA_GRID', None)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mdata import derived as D                                          # noqa: E402
from mdata.models import MODELS                                         # noqa: E402


def step(t2, td2, rate=1.0, snow=0.0, t850=-6.0, wbfz=600.0, thick=522.0):
    """The index's step in the middle of a map that is the same all over."""
    f = {k: np.full((25, 25), v, np.float32) for k, v in dict(precip_rate=rate, snow_rate=snow, t2=t2, td2=td2, t850=t850, wbfz=wbfz, thick=thick, rh850=95.0).items()}
    return int(D.snow_conditions(f)[12, 12])


def test_a_shower_over_mild_ground_is_no_snow_risk_however_cold_it_is_above():
    assert step(6.0, 4.0) == 0                                          # Manchester, 26 December 2026: "moderate" before
    assert step(4.5, 2.5) == 0


def test_near_freezing_the_risk_grows_as_the_ground_cools():
    got = [step(t, t - 1.0, wbfz=w) for t, w in ((4.0, 500), (2.5, 330), (1.5, 200), (0.5, 60), (-1.0, 0))]
    assert got == sorted(got) and got[0] <= 1 and got[-1] == 5


def test_snow_the_model_itself_has_stays():
    assert step(2.8, 2.6, rate=1.0, snow=1.0) == 5


def test_dry_is_none():
    assert step(-2.0, -8.0, rate=0.0) <= 2                              # cold and moist aloft, nothing falling: no more than low


def test_every_model_says_which_way_it_is_made():
    having = [k for k, m in MODELS.items() if 'snow_cond' in m.variables]
    assert {'ukv', 'icon', 'mix', 'mix_eu'} <= set(having)
    assert {k: MODELS[k].made['snow_cond'] for k in having} == dict.fromkeys(having, D.SNOW_COND_MADE)
