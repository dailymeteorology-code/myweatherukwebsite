"""The snow that lies and settles (mdata/lying.py), and the layers made of it step after step (job.py lying_snow)."""
import json
from datetime import datetime, timezone

import numpy as np
import pytest

from mdata import job, lying
from mdata.common import NX, NY, read_frame, write_frame
from mdata.models import MODELS, VARIABLES
from mdata.recipes import RECIPES

RUN = '2026-12-30T09:00:00+00:00'
one = lambda x: np.array([x], np.float32)                                    # noqa: E731


def test_new_snow_lies_half_as_deep_as_the_old_rule_and_packs():
    d = lying.by_water(one(0), one(0), one(10), one(0.5), 1)
    assert 5 < d[0] < 6                                                      # 10 mm of it: not 10 cm
    later = d
    for _ in range(48):
        later = lying.by_water(later, one(10), one(10), one(-1), 1)
    assert 3.5 < later[0] < d[0] - 0.5                                       # the same water, two days on
    assert lying.by_water(d, one(10), one(5), one(3), 1)[0] == pytest.approx(d[0] / 2, rel=0.05)       # half of it thawed
    assert lying.by_water(d, one(10), one(0), one(3), 1)[0] == 0


def test_what_falls_in_mild_air_does_not_all_stay_and_none_on_the_sea():
    zero = one(0)
    at = {t: lying.by_fall(zero, zero, one(10), one(t), 3)[0][0] for t in (-3, 0, 1, 2)}
    assert at[-3] >= at[0] - 0.4 and at[0] > at[1] > at[2] > 0 and at[2] < 3
    d, w = lying.by_fall(np.zeros(2, np.float32), np.zeros(2, np.float32), np.full(2, 10, np.float32), np.zeros(2, np.float32), 3, np.array([True, False]))
    assert d[0] > 4 and d[1] == w[1] == 0
    for _ in range(40):
        d, w = lying.by_fall(d, w, np.zeros(2, np.float32), np.full(2, 5, np.float32), 3)
    assert d[0] == 0                                                         # five days at 5 C


def test_a_gap_stays_a_gap_and_does_not_last():
    d = lying.by_water(None, None, np.array([np.nan, 5], np.float32), np.zeros(2), 0)
    assert np.isnan(d[0]) and 1 < d[1] < 2.5
    assert np.isfinite(lying.by_water(d, np.array([np.nan, 5], np.float32), np.array([5, 5], np.float32), np.zeros(2), 1)).all()


def test_what_settles_is_counted_from_the_least_there_was():
    s = lying.Settled()
    assert [round(float(s(one(x))[0]), 3) for x in (4, 3, 5, 4.5, 6, 0)] == [0, 0, 2, 2, 3, 3]


def test_the_water_in_the_met_offices_lying_snow_is_in_metres():
    """Read as millimetres until 30 December 2026, it said that next to nothing ever lay."""
    import inspect

    from mdata.models import MetOffice
    assert "if var == 'snow_swe'" in inspect.getsource(MetOffice)


def test_every_model_with_new_snow_has_the_depth_it_is_made_from_and_its_number():
    for m in MODELS.values():
        if 'snow_acc' in m.variables:
            assert 'snow_depth' in m.variables, m.id
            assert job.made_now(m.id, 'snow_acc') == lying.MADE + (m.id == 'ifs9'), m.id
        for v in ('snow_acc6', 'snow_acc24'):                                # the last hours' too, of a model whose depth is its own as well
            assert v not in m.variables or job.made_now(m.id, v) == lying.MADE + (m.id == 'ifs9'), (m.id, v)
    for mid in ('mix', 'mix_eu', 'consensus', 'consensus_eu', 'ukv', 'arpege', 'aifs'):
        assert job.made_now(mid, 'snow_depth') == lying.MADE, mid
    assert job.made_now('icon', 'snow_depth') is None                        # its own, as it was
    assert {s if isinstance(s, str) else s[0] for s in RECIPES['snow_acc24'][0]} == {'snow_depth'}


def frames(tmp, model, var, values, made=None):
    d = tmp / model / '20261230T0900Z' / var
    d.mkdir(parents=True, exist_ok=True)
    for h, x in values.items():
        write_frame(d / f'{h}.bin', np.full((NY, NX), x, np.float32), VARIABLES[var], {'step': h})
    (d / 'status.json').write_text(json.dumps({'state': 'complete', 'steps': list(values), 'done': list(values), **({'made': made} if made else {})}))
    return d


def test_the_layers_are_made_step_after_step(monkeypatch, tmp_path):
    monkeypatch.setattr(job, 'FRAMES', tmp_path)
    frames(tmp_path, 'ukv', 'snow_swe', {0: 0, 1: 4, 2: 10, 4: 10}, lying.MADE)      # (no step 3)
    frames(tmp_path, 'ukv', 't2', {0: 0, 1: 0, 2: 0, 4: 0}, job.made_now('ukv', 't2'))
    monkeypatch.setattr(job, 'covers', lambda *a: True)
    got = {}
    for var in ('snow_depth', 'snow_acc'):
        d = tmp_path / 'ukv' / '20261230T0900Z' / var
        d.mkdir(parents=True)
        st = {'done': [], 'missing': []}
        job.lying_snow('ukv', RUN, var, [0, 1, 2, 3, 4], d, st)
        assert st['done'] == [0, 1, 2, 4] and st['missing'] == [3]
        got[var] = [float(read_frame(d / f'{h}.bin')[0][5, 5]) for h in st['done']]
    a, b = got['snow_depth'], got['snow_acc']
    assert a[0] == 0 and 2 < a[1] < 2.6 and 5 < a[2] < 6 and 4.5 < a[3] <= a[2]
    assert b == pytest.approx([0, a[1], a[2], a[2]], abs=0.15)


def test_ecmwfs_9km_runs_without_a_depth_go_on_from_the_run_before(monkeypatch, tmp_path):
    """1 January 2027: the 18 UTC run had no snow depth at all on the page. 10 cm lie as it begins, more falls in frost, then it thaws."""
    from mdata import ifs9
    monkeypatch.setattr(job, 'FRAMES', tmp_path)
    monkeypatch.setattr(job, 'covers', lambda *a: True)
    monkeypatch.setattr(job, 'steps_for', lambda m, r: [0, 1, 2, 3])
    asked = []

    def get(self, run, h, name):
        asked.append((run.hour, h, name))
        if run.hour == 12:
            raise FileNotFoundError('not there')
        return np.full((NY, NX), 0.10, np.float32)
    monkeypatch.setattr(ifs9.IFS9, '_get', get)
    for var, values in (('snow_total', {0: 0, 1: 5, 2: 5, 3: 5}), ('t2', {0: -2, 1: -2, 2: 6, 3: 30})):
        d = tmp_path / 'ifs9' / '20261230T1800Z' / var
        d.mkdir(parents=True)
        for h, x in values.items():
            write_frame(d / f'{h}.bin', np.full((NY, NX), x, np.float32), VARIABLES[var], {'step': h})
    monkeypatch.setattr(lying, 'ECMWF9', {**lying.ECMWF9, 'thaw': 2.0})
    job.main('ifs9', '2026-12-30T18:00:00+00:00', 'snow_depth')
    d = tmp_path / 'ifs9' / '20261230T1800Z' / 'snow_depth'
    st = json.loads((d / 'status.json').read_text())
    assert st['done'] == [0, 1, 2, 3] and st['missing'] == [] and st['made'] == job.made_now('ifs9', 'snow_depth')
    a = [float(np.nanmax(read_frame(d / f'{h}.bin')[0])) for h in st['done']]
    assert a[0] == pytest.approx(10, abs=0.3) and 13 < a[1] < 15 and a[3] < a[2] < a[1]
    assert asked == [(12, 6, 'snow_depth'), (0, 18, 'snow_depth')]
    assert ifs9.IFS9().lying_from(datetime(2026, 12, 30, 12, tzinfo=timezone.utc)) is None


def test_an_ensembles_day_of_snow_is_as_deep_as_new_snow_lies(monkeypatch, tmp_path):
    """10 mm of melted snow is 5 1/2 cm, whether an ensemble gives metres or millimetres; its rain stays as it is; frames from before go."""
    from mdata import ens
    raw = lambda big: lambda h, p: np.full((2, 3), big * h / 24, np.float32)                # noqa: E731
    run = datetime(2026, 12, 30, tzinfo=timezone.utc)
    for mid, big in (('ecmwf_ens', 0.01), ('aifs_ens', 10)):
        M = ens.ENSEMBLES[mid]
        assert M.field(run, 48, 'snow_24h', raw(big)) == pytest.approx(5.5, rel=1e-4)
        assert M.field(run, 48, 'precip_24h', raw(big)) == pytest.approx(10, rel=1e-4)
        assert ens.entry(type('E', (), {'id': mid, 'label': '', 'members': 1, 'fields': M.fields, 'runs': lambda self: []})())['made'] == {'snow_24h': 1}
    assert MODELS['ecmwf_ensm'].made['snow_24h'] == lying.MADE == ens.FIELDS['snow_24h']['made']
