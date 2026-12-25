"""MWUK's rain (mdata/consensus.py): python -m pytest tools/modeldata/tests/test_consensus.py

25 Dec 2026, the user: "this maybe a wider problem across the board". The middle of nine models' rain covered more than
twice the ground the radar shows and had next to no heavy rain in it: each model is read by the radar first now, and the
rain covers what it does in them on average.
"""
import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pytest

os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp(prefix='mdata-test-'))
os.environ.pop('MDATA_GRID', None)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mdata import consensus as C, job, mix, rain as R                   # noqa: E402
from mdata.models import MODELS                                         # noqa: E402

UTC = timezone.utc
T0 = datetime(2026, 12, 25, 6, tzinfo=UTC)


# ── each model by itself ────────────────────────────────────────────────
@pytest.mark.parametrize('mid', C.MEMBERS)
def test_every_member_has_its_table_and_its_share(mid):
    at = np.array(C.AS_OFTEN[mid], np.float32)
    assert (np.diff(at) > 0).all() and np.allclose(R.like_radar(at, C.AS_OFTEN[mid]), R.RADAR[:len(at)], rtol=2e-3)
    b = R.like_radar(np.linspace(0, 40, 4000, dtype=np.float32), C.AS_OFTEN[mid])
    assert (np.diff(b) >= -1e-6).all() and b[1] == 0                    # more rain never becomes less; drizzle the radar never shows is dry
    assert len(C.SHARE[mid]) == len(C.SHARE_AT) and all(C.share(mid, h) > 0 for h in C.LEADS)
    assert C.share(mid, 0) == C.SHARE[mid][0] and C.share(mid, 360) == C.SHARE[mid][-1]


def test_the_ukv_leads_and_the_ai_models_take_over():
    assert set(C.SHARE) == set(C.AS_OFTEN) == set(C.MEMBERS)
    first = {m: C.share(m, 12) for m in C.MEMBERS}
    late = {m: C.share(m, 120) for m in C.MEMBERS}
    assert max(first, key=first.get) == 'ukv' and sorted(late, key=late.get)[-2:] == ['aifs', 'aigfs']
    assert C.AS_OFTEN['ukv'] == mix.AS_OFTEN['ukv'] and C.AS_OFTEN['icon'] == mix.AS_OFTEN['icon']         # one table for a model, whichever blend it is in


class Steps(C.ConsensusModel):
    """A member with a frame every three hours, each filled with its own hour (missing: those left out)."""

    def __init__(self, missing=()):
        super().__init__()
        self.missing = missing

    def _mstep_list(self, mid, mrun):
        return list(range(0, 25, 3))

    def _raw(self, mid, mrun, var, step):
        if step in self.missing:
            raise FileNotFoundError(step)
        return np.full((4, 5), float(step), np.float32)


def test_a_mean_since_the_step_before_is_taken_about_the_moment():
    assert 'icon' in C.MEANS and 'ukv' not in C.MEANS and C.grid_of('icon') == C.GRID == C.grid_of('ukv')
    one = lambda mid, lead, m=Steps(): float(m._rate(mid, T0, lead)[0, 0])                                  # noqa: E731
    assert one('icon', 6) == 7.5                                        # of 3-6 h and 6-9 h
    assert one('icon', 4) == 6                                          # inside 3-6 h: that one
    assert one('icon', 24) == 24 and one('icon', 0) == 3                # its last step; and its first, which has none before it
    assert one('ukv', 4) == 4 and one('ukv', 6) == 6                    # a rate at the moment: drawn between the two
    assert one('icon', 6, Steps(missing=(9,))) == 6
    with pytest.raises(FileNotFoundError):
        one('icon', 6, Steps(missing=(6,)))
    with pytest.raises(KeyError):
        one('icon', 25)


# ── all of them together ────────────────────────────────────────────────
def shower(j, i, size=12, top=6.0, shape=(200, 220)):
    y, x = np.mgrid[:shape[0], :shape[1]]
    a = top * np.exp(-((y - j) ** 2 + (x - i) ** 2) / (2 * size ** 2)).astype(np.float32)
    a[a < 0.05] = 0
    return a


@pytest.fixture
def model(monkeypatch):
    """One band of heavy rain, which the nine models put in nine places."""
    got = [(m, shower(100 + 9 * (k % 3 - 1), 110 + 30 * (k // 3 - 1))) for k, m in enumerate(C.MEMBERS)]
    m = C.ConsensusModel()
    monkeypatch.setattr(m, 'rates', lambda run, h: got)
    return m, np.stack([a for _, a in got])


def test_the_rain_covers_what_it_does_in_the_members_and_keeps_its_weight(model):
    m, all_ = model
    out = m.field(T0, 24, 'precip_rate', None)
    s = np.array([C.share(k, 24) for k in C.MEMBERS])
    for t in (0.1, 1.0, 4.0):
        want = float((s * (all_ >= t).mean((1, 2))).sum() / s.sum())
        assert abs(float((out >= t).mean()) - want) < 0.06 * want + 2e-4, t
    middle = np.median(all_, 0)
    assert (middle >= 4).mean() < 0.35 * (out >= 4).mean()              # which the middle one lost
    j, i = np.unravel_index(int(np.argmax(out)), out.shape)
    assert abs(j - 100) < 12 and abs(i - 110) < 40                      # the heaviest where most of them have it


def test_how_many_show_rain(model):
    m, all_ = model
    a = m.field(T0, 24, 'rain_agree', None)
    assert np.allclose(a, 100 * (all_ >= C.RAIN).mean(0)) and a.max() > 50 and a.min() == 0


def test_a_step_with_too_few_members_is_not_made():
    m = Steps()
    m.members = lambda run, var, h=None: [('ukv', T0), ('icon', T0)]
    with pytest.raises(KeyError):
        m.rates(T0, 6)
    m.members = lambda run, var, h=None: [('ukv', T0), ('icon', T0), ('icon', T0 - timedelta(hours=6)), ('gfs', T0)]
    m._up = lambda a: a
    assert [k for k, _ in m.rates(T0, 6)] == ['ukv', 'icon', 'gfs']     # a member's older run only where the newer one has nothing


# ── frames made another way ─────────────────────────────────────────────
def test_the_layers_its_rain_is_in_carry_its_number():
    way = MODELS['consensus'].made
    assert {k: way[k] for k in ('precip_rate', 'rain_agree', 'ptype')} == dict.fromkeys(('precip_rate', 'rain_agree', 'ptype'), C.RAIN_MADE)
    assert not {'precip_total', 'precip_24h', 'snow_total', 't850', 'tcc'} & set(way)                        # the totals are the median of the members' totals
    assert job.made_now('consensus', 'precip_rate') == C.RAIN_MADE and job.made_now('consensus', 't850') is None      # (t2, the wind...: test_weights.py)
