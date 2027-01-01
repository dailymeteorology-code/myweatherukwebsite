"""Rain, sleet or snow under the radar (mdata/derived.py radar_phase, mdata/now.py): python -m pytest tools/modeldata/tests/test_radar_kind.py

1 Jan 2027, the user: "fix the radar as it shows rain over Dunstable while it is snowing"."""
import json
from datetime import datetime, timedelta, timezone

import numpy as np
import pytest

from mdata import now as W
from mdata.common import NX, NY, write_frame
from mdata.derived import PHASE_MADE, radar_phase

T = datetime(2027, 1, 1, 9, 0, tzinfo=timezone.utc)
RAIN, ICE, SNOW, SLEET = 1, 3, 5, 7
DUNSTABLE, LUTON = (51.886, -0.521), (51.875, -0.37)


def kind(line, t, td, **model):
    one = lambda v: np.full((3, 3), v, np.float32)                                   # noqa: E731
    m = {k: one(v) for k, v in {**({} if line is None else {'wbfz': line}), **model}.items()}
    return int(radar_phase(m, one(t), one(td))[0][1, 1])


def test_the_snow_line_and_the_air_tell_rain_from_snow():
    assert kind(60, 0.7, 0.4) == SNOW                     # Dunstable at 11:00 by the model: the line at 50 m
    assert kind(146, 1.1, 0.9) == SLEET                   # ... at 10:00
    assert kind(504, 2.2, 1.9) == RAIN                    # ... and at 08:00
    assert kind(900, 0.9, 0.5) == RAIN                    # cold at the ground with a deep warm layer above it
    assert kind(0, 0.0, -0.3) == SNOW and kind(2500, 11, 9) == RAIN


def test_without_a_snow_line_the_air_alone():
    assert [kind(None, t, t) for t in (0.2, 0.8, 1.6, 6)] == [SNOW, SLEET, RAIN, RAIN]
    assert kind(np.nan, 0.2, 0.2) == SNOW


def test_rain_on_frozen_ground_is_ice():
    assert kind(700, -0.6, -0.9, precip_rate=2, snow_rate=0) == ICE
    assert kind(40, -0.6, -0.9, precip_rate=2, snow_rate=2) == SNOW


def said(wx, at, **more):
    x, y = W.to_grid([at[1]], [at[0]])
    return {'id': str(at), 'wx': wx, 'gx': float(x[0]), 'gy': float(y[0]), **more}


def over(reports, at, line=330, t=2.0, td=1.5):
    f = lambda v: np.full((NY, NX), v, np.float32)                                   # noqa: E731
    code, share = radar_phase({'wbfz': f(line)}, f(t), f(td), reports=reports, nudge=W._type_nudge)
    o = said('', at)
    return int(code[int(o['gy']), int(o['gx'])])


def test_what_somebody_sees_counts_where_they_are():
    luton = said('-RA', LUTON, temp=2, auto=True)
    assert over([luton], DUNSTABLE) == RAIN                                         # as it was
    both = [luton, said('SN', DUNSTABLE)]
    assert over(both, DUNSTABLE) == SNOW and over(both, LUTON) == RAIN
    assert over(both, (51.507, -0.128)) == RAIN                                     # London, 50 km away


def test_snow_from_a_machine_in_warm_air_is_not_believed():
    assert over([said('SN', LUTON, temp=5, auto=True)], LUTON, line=1200, t=5, td=4) == RAIN
    assert over([said('SN', LUTON, temp=1, auto=True)], LUTON) == SNOW
    assert over([said('SN', LUTON, temp=4, auto=False)], LUTON) == SNOW


@pytest.fixture
def live(tmp_path, monkeypatch):
    monkeypatch.setattr(W, 'LIVE', tmp_path)
    return tmp_path


def test_a_report_counts_for_its_time_only(live):
    assert W.seen(T) == []
    row = {'t': '2027-01-01T09:03:00+00:00', 'lat': DUNSTABLE[0], 'lon': DUNSTABLE[1], 'wx': 'SN', 'place': 'Dunstable'}
    (live / 'seen.json').write_text(json.dumps([row, {**row, 't': '2027-01-01T09:40:00+00:00', 'wx': 'RA'}, {'t': 'soon'}, {**row, 'lat': 10, 'place': 'far'}]))
    at = lambda h, m: [o['wx'] for o in W.seen(T.replace(hour=h, minute=m))]         # noqa: E731
    assert (at(8, 45), at(9, 0), at(9, 15), at(9, 45), at(10, 15), at(10, 30)) == ([], ['SN'], ['SN'], ['RA'], ['RA'], [])


def test_a_picture_is_told_again_when_somebody_reports_or_the_rule_changes(live):
    f = live / 'now_ptype' / '20270101T0900.bin'
    enc = W.NOW['now_ptype'][2]
    write_frame(f, np.ones((4, 4), np.float32), enc, {})
    assert W.told_since(f.stem, T)                                                  # made by the rule before
    write_frame(f, np.ones((4, 4), np.float32), enc, {'type_made': PHASE_MADE, 'said': []})
    assert not W.told_since(f.stem, T)
    (live / 'seen.json').write_text(json.dumps([{'t': (T + timedelta(minutes=3)).isoformat(), 'lat': DUNSTABLE[0], 'lon': DUNSTABLE[1], 'wx': 'SN', 'place': 'Dunstable'}]))
    assert W.told_since(f.stem, T)
    write_frame(f, np.ones((4, 4), np.float32), enc, {'type_made': PHASE_MADE, 'said': W.said(T)})
    assert not W.told_since(f.stem, T)
