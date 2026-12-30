"""How much of what falls is snow, by MWUK's members (mdata/phase.py), and its place in MWUK's amounts (mdata/point.py _mwuk_rain)."""
import re
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pytest

from mdata import phase, point
from mdata.common import grid_meta

RUN = datetime(2026, 12, 30, 6, tzinfo=timezone.utc)
N = np.nan
air = lambda t, rh=97: point._snow_by_air(np.float32(t), np.float32(t - (100 - rh) / 5))                 # noqa: E731


def one(kinds, temps):
    return float(phase.together(np.float32(kinds)[:, None], np.float32([air(t) for t in temps])[:, None])[0])


def test_the_hours_asked_at():
    assert phase.hours(5, 6) == [6] and phase.hours(48, 51) == [49, 50, 51] and phase.hours(120, 126) == [122, 124, 126]


def test_half_of_them_with_snow_is_neither_rain_nor_snow():
    assert 0.35 < one([1, 1, 1, 0, 0, 0], [0.3, 0.3, 0.6, 1.9, 2.2, 2.6]) < 0.55
    assert one([1, 1, 1, 1], [-1, -1, -2, -1]) > 0.9 and one([0, 0, 0, 0], [6, 6, 7, 5]) < 0.1
    assert 0.2 < one([N, N, N], [1, 1.5, 2]) < 0.45                            # none of them has anything falling: the air alone


def test_a_mild_valley_under_snowy_hills_has_rain():
    assert one([1, 1, 1, 1], [5, 5, 5, 5]) < 0.1


class Few:
    """Members by the hour: {name: [(kind, temperature) at each of its steps]}."""
    grid = 'uk'

    def __init__(self, says, steps):
        self.says, self.steps, g = says, steps, grid_meta('uk')
        self.shape = (g['ny'], g['nx'])

    def members(self, run, var, h=None):
        return [(m, RUN) for m in self.says]

    def _first(self, mems, get):
        from mdata.consensus import ConsensusModel
        return ConsensusModel._first(mems, get)

    def _mstep_list(self, mid, mrun):
        return self.steps

    def _raw(self, mid, mrun, var, step):
        t = self.says[mid][self.steps.index(step)][1]
        return np.full(self.shape, t - (0.6 if var == 'td2' else 0), np.float32)

    def _onto(self, mid, a, straight=False):
        return a

    def _kinds(self, mid, mrun, lead, idx):
        k = self.says[mid][int(np.argmin([abs(s - lead) for s in self.steps]))][0]
        return np.full(idx.size, np.isfinite(k)), np.zeros(idx.size, bool), np.full(idx.size, k, np.float32)


@pytest.fixture
def uk(monkeypatch):
    """Members that are all on the UK's own grid."""
    from mdata import common
    monkeypatch.setattr(common, 'grid_of', lambda mid: 'uk')


def test_snow_between_two_maps_is_seen(uk):
    """Dry at both ends of the three hours, snow within them in each."""
    says = {m: [(N, 0.5), (1, 0.0), (1, 0.0), (0, 1.5)] for m in 'abcd'}
    s = phase.Shares(Few(says, [48, 49, 50, 51]), RUN, 100, 103, 200, 204)
    cold = np.ones((3, 4), bool)
    cold[0] = False
    got = s.at(48, 51, cold)
    assert np.isnan(got[0]).all() and (0.55 < got[1:]).all() and (got[1:] < 0.85).all()
    assert s.at(48, 51, np.zeros((3, 4), bool)).shape == (3, 4)
    assert phase.Shares(Few({'a': says['a']}, [48, 49, 50, 51]), RUN, 100, 103, 200, 204).at(48, 51, cold) is None        # one alone says nothing


def rained(members, kinds=(0, 0), t2=1.0):
    r0, r1, c0, c1 = 100, 110, 200, 210
    wide = round(120 / point.KM)
    shape = (min(point.NY, r1 + wide) - max(0, r0 - wide), min(point.NX, c1 + wide) - max(0, c0 - wide))
    get = lambda v, h: np.full(shape, {'precip_total': 1.0 * h, 'ptype': 21 + 63 * kinds[h], 'precip_rate': 1.0, 't2': t2, 'td2': t2 - 1}[v], np.float32)     # noqa: E731
    return point._mwuk_rain(RUN, [0, 1], r0, r1, c0, c1, frames=get, members=members)[1][1]


def test_mwuks_amounts_take_it():
    class Say:
        def __init__(self, p):
            self.p = p

        def at(self, a, b, cold):
            return None if self.p is None else np.where(cold, np.float32(self.p), np.nan)
    assert (rained(Say(0.42)) == 42).all() and (rained(Say(0.95)) == 100).all() and (rained(Say(0.05), (2, 2)) == 0).all()
    assert (rained(Say(0.42), t2=9.0) == 0).all()                              # too mild to be asked
    assert (rained(Say(None), (2, 2)) == 100).all()                            # they cannot be asked: its own type
    assert (rained(Say(0.9), (3, 3), -1.0) == 0).all()                         # freezing rain is rain


def test_the_server_builds_the_cube_again_when_the_shares_are_made_another_way():
    js = (Path(__file__).parents[3] / 'server' / 'modelData.js').read_text(encoding='utf8')
    assert int(re.search(r'const SHARES_MADE = (\d+);', js)[1]) == phase.MADE
