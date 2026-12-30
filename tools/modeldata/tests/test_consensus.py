"""MWUK's rain (mdata/consensus.py): python -m pytest tools/modeldata/tests/test_consensus.py

25 Dec 2026, the user: "this maybe a wider problem across the board". The middle of nine models' rain covered more than
twice the ground the radar shows and had next to no heavy rain in it: each model is read by the radar first now, and the
rain covers what it does in them on average.
"""
import json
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

from mdata import consensus as C, job, rain as R                        # noqa: E402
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
    assert sorted(first, key=first.get)[-2] == 'icon' and C.share('icon', 36) < C.share('ukv', 36)         # ICON-EU next to it in the first day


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
    assert one('icon', 4.5) == 6                                        # half way through 3-6 h: that one
    assert np.allclose([one('icon', 4), one('icon', 5)], [5.5, 6.5])    # an hour either side: a sixth of the one before, of the one after
    assert one('icon', 24) == 24 and one('icon', 0) == one('icon', 1) == 3      # its last step; and its first, which has none before it
    assert one('ukv', 6) == 6                                           # a rate at the moment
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
    m._up = lambda a, straight=False: a
    assert [k for k, _ in m.rates(T0, 6)] == ['ukv', 'icon', 'gfs']     # a member's older run only where the newer one has nothing


# ── the running totals ──────────────────────────────────────────────────
def half(*x):
    """The mean of the middle half of these numbers: each four times over, in their order, the middle two of its four quarters."""
    return np.repeat(np.sort(np.float64(x)), 4)[len(x):3 * len(x)].mean()


class Falling(C.ConsensusModel):
    """Members whose rain falls evenly, each at its own rate (mm/h) in every one of its runs, with a frame every three hours to
    that run's end. `runs`: {member: [(hours it is older than this run, its last step, its rate), ...]}, the main one first."""

    def __init__(self, runs, gone=()):
        super().__init__()
        self.of = {(m, T0 - timedelta(hours=o)): (last, rate) for m, r in runs.items() for o, last, rate in r}
        self.order = [(m, T0 - timedelta(hours=r[k][0])) for k in range(2) for m, r in runs.items() if len(r) > k]
        self.gone = set(gone)

    def steps(self, run):
        return [0, 1, 2] + list(range(3, 61, 3))

    def members(self, run, var, h=None):
        return self.order

    def _mstep_list(self, mid, mrun):
        return list(range(0, self.of[mid, mrun][0] + 1, 3))

    def _raw(self, mid, mrun, var, step):
        if (mid, step) in self.gone or step > self.of[mid, mrun][0]:
            raise FileNotFoundError(step)
        return np.full((3, 4), self.of[mid, mrun][1] * step, np.float32)

    def _onto(self, mid, a, straight=False):
        return a

    def all(self, var='precip_total'):
        return np.array([float(self.field(T0, h, var, None)[0, 0]) for h in self.steps(T0)])


def test_a_total_is_the_middle_of_the_members_while_all_go_on():
    m = Falling({'ukv': [(0, 60, 1.0)], 'icon': [(0, 60, 2.0)], 'gfs': [(6, 66, 6.0)], 'ifs': [(12, 72, 3.0)], 'aifs': [(0, 60, 0.0)]})
    assert np.allclose(m.all(), half(1, 2, 6, 3, 0) * np.array(m.steps(T0)), rtol=1e-3)          # since this run's own time, whenever theirs began; between two maps too


def test_every_day_of_a_total_is_the_middle_of_that_day():
    """Each of five members has 10 mm on one day, two of them on the same: since the start all have as much, day by day most have none."""
    class Days(Falling):
        wet = {'ukv': 0, 'icon': 1, 'gfs': 1, 'ifs': 1, 'aifs': 2}

        def _raw(self, mid, mrun, var, step):
            super()._raw(mid, mrun, var, step)
            since = 18 + 24 * (self.wet[mid] - 1)                      # T0 is 06 UTC: the first midnight at T+18
            return np.full((3, 4), 10 * np.clip((step - since) / 24, 0, 1), np.float32)
    m = Days({k: [(0, 60, 0)] for k in Days.wet})
    t = dict(zip(m.steps(T0), m.all()))
    second = half(0, 10, 10, 10, 0)
    assert t[18] == pytest.approx(half(10 * 18 / 24, 0, 0, 0, 0), abs=0.02) and t[42] - t[18] == pytest.approx(second, abs=0.02) and second == 7.0
    assert t[60] - t[42] == pytest.approx(half(0, 0, 0, 0, 7.5), abs=0.02)
    assert t[30] - t[18] == pytest.approx(second / 2, abs=0.02)         # and within a day the middle of what has fallen since midnight


def test_the_days_of_a_run_begin_at_midnight_utc():
    m = C.ConsensusModel()
    m.steps = lambda run: C.LEADS
    for hour, first in ((0, 24), (3, 21), (6, 18), (9, 15), (15, 9), (18, 6), (21, 3)):
        run = T0.replace(hour=hour)
        at = [C.LEADS[k] for k in m._days(run)]
        assert at[:3] == [0, first, first + 24] and len(at) == 15 + (hour > 0)
        days = [run + timedelta(hours=h) for h in at[1:]]
        assert all(d.hour in (0, 21, 18) and d + timedelta(hours=6) > d.replace(hour=0) + timedelta(days=d.hour > 0) for d in days)      # (the last step by midnight, where none is at it)
    assert [C.LEADS[k] for k in m._days(T0)][-1] == 354


def test_the_middle_half_of_those_there_are():
    x = np.random.default_rng(4).gamma(0.5, 4, (9, 20, 30)).astype(np.float32)
    x[3, :, :7] = np.nan
    x[5:, 2, 2] = np.nan
    x[:, 4, 4] = np.nan
    got = C._middle_half(x)
    assert np.isnan(got[4, 4]) and np.isnan(got).sum() == 1
    for j, i in ((0, 0), (0, 20), (2, 2), (11, 13)):
        assert got[j, i] == pytest.approx(half(*[v for v in x[:, j, i] if v == v]), rel=1e-5)


def test_a_total_goes_on_from_where_it_was_when_a_member_ends():
    m = Falling({'ukv': [(0, 30, 9.0)], 'icon': [(0, 45, 6.0)], 'gfs': [(0, 60, 1.0)], 'ifs': [(0, 60, 2.0)], 'aifs': [(6, 66, 3.0)], 'gdps': [(0, 60, 4.0)], 'arpege': [(0, 24, 0.0)]})
    h, t = np.array(m.steps(T0)), m.all()
    rate = np.diff(t) / np.diff(h)
    # each step by those who have both of its ends: the middle of 9 6 1 2 3 4 0, then without 0, without 9, without 6
    by = [half(9, 6, 1, 2, 3, 4, 0), half(9, 6, 1, 2, 3, 4), half(6, 1, 2, 3, 4), half(1, 2, 3, 4)]
    assert np.allclose(rate, np.select([h[1:] <= 24, h[1:] <= 30, h[1:] <= 45], by[:3], by[3]), atol=0.02)
    assert t[-1] == pytest.approx(np.dot(by, [24, 6, 15, 15]), abs=0.1) and t[-1] > by[3] * 60 + 5           # (that of the last four alone: a fall)


def test_a_longer_run_takes_over_without_a_jump():
    # the UKV's short run ends at T+30; its run of six hours before, which had twice the rain, goes on
    m = Falling({'ukv': [(0, 30, 2.0), (6, 66, 4.0)], 'icon': [(0, 60, 1.0)], 'gfs': [(0, 60, 6.0)]})
    h, t = np.array(m.steps(T0)), m.all()
    assert np.allclose(np.diff(t) / np.diff(h), np.where(h[1:] <= 30, half(2, 1, 6), half(4, 1, 6)), atol=0.02)
    assert np.array_equal(t, m.all('snow_total'))


def test_a_total_never_falls():
    rng = np.random.default_rng(3)

    class Uneven(Falling):
        fell = np.cumsum(rng.gamma(0.4, 2.0, (9, 40, 3, 4)), 1).astype(np.float32)

        def _raw(self, mid, mrun, var, step):
            super()._raw(mid, mrun, var, step)
            return self.fell[(C.MEMBERS.index(mid) + 4 * (mrun < T0)) % 9, step // 3]
    ends = dict(zip(C.MEMBERS, (30, 48, 42, 60, 60, 60, 60, 54, 36)))
    m = Uneven({k: [(0, e, 0)] + ([(12, 72, 0)] if k in ('ukv', 'mo_global') else []) for k, e in ends.items()})
    t = np.stack([m.field(T0, h, 'precip_total', None) for h in m.steps(T0)[1:]])
    assert (np.diff(t, axis=0) >= -1e-4).all() and t[-1].min() > 0


def test_a_total_with_frames_missing():
    runs = {'ukv': [(0, 60, 1.0)], 'icon': [(0, 60, 2.0)], 'gfs': [(0, 60, 8.0)], 'ifs': [(0, 60, 9.0)], 'aifs': [(0, 60, 0.0)]}
    whole = Falling(runs).all()
    assert np.allclose(Falling(runs, gone={('icon', 21), ('icon', 24), ('gfs', 0)}).all(), whole, atol=0.05)        # drawn between those about them
    m = Falling(runs, gone={('icon', s) for s in range(36, 61, 3)})     # not made to its end: that run counts as far as it goes
    h, t = np.array(m.steps(T0)), m.all()
    assert np.allclose(np.diff(t) / np.diff(h), np.where(h[1:] <= 33, half(1, 2, 8, 9, 0), half(1, 8, 9, 0)), atol=0.02)
    never = Falling(runs, gone={('icon', s) for s in range(61)}).all()
    assert np.allclose(never, half(1, 8, 9, 0) * h, rtol=1e-3)
    with pytest.raises(KeyError):
        Falling({'ukv': [(0, 60, 1.0)], 'icon': [(0, 60, 2.0)]}).field(T0, 6, 'precip_total', None)


def test_drawn_up_so_that_no_place_falls():
    m = C.ConsensusModel()
    m._frac = tuple(x.ravel() for x in np.meshgrid(np.linspace(0, 19, 970), np.linspace(0, 19, 1042), indexing='ij')) + (False,)
    a = np.random.default_rng(0).gamma(0.5, 9, (20, 20)).astype(np.float32)
    b = a + np.random.default_rng(1).gamma(0.2, 9, a.shape).astype(np.float32)
    assert (m._up(b, True) >= m._up(a, True) - 1e-4).all() and (m._up(b) < m._up(a) - 0.05).any()        # (drawn smoothly some do)
    a[:, :4] = np.nan
    assert np.isnan(m._up(a, True)[:, :180]).all() and np.isfinite(m._up(a, True)[:, 220:]).all()


def test_the_median_is_numpys():
    A = np.random.default_rng(2).normal(size=(8, 30, 40)).astype(np.float32)
    A[1, :, :9] = np.nan
    A[2:, 3, 3] = np.nan
    assert np.array_equal(C._median(A), np.nanmedian(A, 0).astype(np.float32))


# ── frames made another way ─────────────────────────────────────────────
def test_the_layers_its_rain_is_in_carry_its_number():
    way = MODELS['consensus'].made
    assert {k: way[k] for k in ('precip_rate', 'rain_agree', 'ptype')} == {'precip_rate': C.RAIN_MADE, 'rain_agree': C.RAIN_MADE, 'ptype': C.RAIN_MADE + 10**7 * C.KIND_MADE}
    assert {way[k] for k in ('precip_total', 'precip_6h', 'precip_24h', 'snow_total')} == {10 * C.TOTALS_MADE}      # the totals and what is made of them
    assert not {'t850', 'tcc'} & set(way)
    assert job.made_now('consensus', 'precip_rate') == C.RAIN_MADE and job.made_now('consensus', 't850') is None      # (t2, the wind...: test_weights.py)


# ── its runs and its steps ──────────────────────────────────────────────
WHOLE = {'ukv': 3.7, 'icon': 3.2, 'mo_global': 5.8, 'ifs': 7.6, 'aifs': 6.2, 'gfs': 5.0, 'aigfs': 4.6, 'gdps': 5.0, 'arpege': 4.1}      # hours after its time that a run is all there


def whole(mid, hour):
    return 6.5 if mid == 'ifs' and hour % 12 else WHOLE[mid]               # (its runs of 06 and 18 UTC end at six days)


def reach(mid, hour):
    """How far a member's run of that hour goes."""
    main = hour % 12 == 0
    return {'ukv': 120 if hour in (3, 15) else 54 if hour % 3 == 0 else 12, 'icon': 120 if hour % 6 == 0 else 51, 'mo_global': 168 if main else 69,
            'ifs': 360 if main else 144, 'aifs': 360, 'gfs': 384, 'aigfs': 384, 'gdps': 240, 'arpege': 102}[mid]


def on_the_site(now, without=lambda mid, run: False):
    """The members' entries at a moment, as the catalogue has them: the runs of the last day and a half."""
    every = {'ukv': 1, 'icon': 3, 'gdps': 12}
    out = []
    for mid in C.MEMBERS:
        runs = []
        for k in range(37):
            R = now.replace(minute=0) - timedelta(hours=k)
            if R.hour % every.get(mid, 6) or without(mid, R) or (now - R).total_seconds() < 3 * 3600:
                continue
            top = reach(mid, R.hour)
            runs.append({'run': R.isoformat(), 'steps': list(range(0, top + 1, 1 if mid in ('ukv', 'icon') else 3 if mid != 'aifs' else 6)),
                         'complete': (now - R).total_seconds() >= whole(mid, R.hour) * 3600})
        out.append({'id': mid, 'runs': runs})
    return out


@pytest.fixture
def at(monkeypatch, tmp_path):
    """at(moment): the catalogue's clock put to it, what it knew of runs before kept as the site keeps it."""
    monkeypatch.setattr(C, 'STATE', tmp_path / 'consensus.json')

    def go(now, **kw):
        clock = type('Clock', (datetime,), {'now': classmethod(lambda cls, tz=None: now)})
        monkeypatch.setattr(C, 'datetime', clock)
        e = C.catalog_entry(on_the_site(now, **kw))
        return {datetime.fromisoformat(r['run']).strftime('%d %H'): r for r in (e or {'runs': []})['runs']}
    return go


def test_a_map_for_every_hour_of_two_days():
    assert C.LEADS[:50] == [*range(49), 51] and C.LEADS[-1] == 360 and {b - a for a, b in zip(C.LEADS, C.LEADS[1:])} == {1, 3, 6}
    assert {*range(0, 121, 3), *range(126, 361, 6)} <= set(C.LEADS)     # and every one it had before


def test_a_run_every_three_hours_each_with_the_newest_there_is(at):
    r = at(datetime(2026, 12, 25, 13, 30, tzinfo=UTC))
    assert list(r) == ['25 09', '25 06', '25 03', '25 00', '24 21', '24 18', '24 15', '24 12']      # newest first; the UKV's 12 UTC run is not whole yet
    of = lambda d: {k: v[8:13].replace('T', ' ') for k, v in d.items()}                                      # noqa: E731
    assert of(r['25 09']['members']) == {'ukv': '25 09', 'icon': '25 06', 'mo_global': '25 06', 'ifs': '25 06', 'aifs': '25 06', 'gfs': '25 06',
                                         'aigfs': '25 06', 'gdps': '25 00', 'arpege': '25 06'}                # ICON-EU's main run, not its short one of 09 UTC
    assert of(r['25 09']['tails']) == {'ukv': '25 03', 'mo_global': '25 00', 'ifs': '25 00'}
    for k, x in r.items():                                              # each goes on to two weeks, with a map for every hour first
        assert x['steps'][:49] == list(range(49)) and x['steps'][-1] >= 330 and int(x['members']['icon'][11:13]) % 6 == 0, k


def test_a_run_in_between_waits_for_the_ukvs_own(at):
    late, now = lambda mid, R: mid == 'ukv' and R.hour % 6 == 3, datetime(2026, 12, 26, 8, 20, tzinfo=UTC)    # noqa: E731
    got = set(at(now, without=late))
    assert not {'26 03', '25 21', '25 15'} & got and {'26 00', '25 18', '25 12'} <= got
    assert {'27 03', '26 21'} <= set(at(now + timedelta(days=1), without=lambda mid, R: mid == 'icon' and R.hour % 6 == 3))                # ICON-EU's do not matter


def test_a_run_in_between_is_made_of_new_runs_only(at):
    """29 Dec 2026, the user: "make it so the MWUK 15z run is made on all the new data not old data". ECMWF's of 00 and 12 UTC come out seven hours
    and a half after that hour, a quarter of an hour after the UKV's of 03 and 15 UTC."""
    assert list(at(datetime(2026, 12, 25, 7, 20, tzinfo=UTC)))[0] == '25 00'                                  # the UKV's is whole; ECMWF's is not out yet
    r = at(datetime(2026, 12, 25, 7, 40, tzinfo=UTC))
    assert list(r)[0] == '25 03' and {m: t[8:13] for m, t in r['25 03']['members'].items()} == {m: '25T03' if m == 'ukv' else '25T00' for m in C.MEMBERS}
    main = r['25 00']['members']                                        # the main one before it could not wait for them, and keeps those it was listed with
    assert main['ifs'][8:13] == '24T18' and main['ukv'][8:13] == '25T00'


def test_a_run_in_between_does_not_wait_for_ever(at, tmp_path):
    gone = lambda mid, R: mid == 'ifs' and (R.day, R.hour) == (25, 0)                                                 # noqa: E731
    assert '25 03' not in at(datetime(2026, 12, 25, 8, 10, tzinfo=UTC), without=gone)
    r = at(datetime(2026, 12, 25, 8, 16, tzinfo=UTC), without=gone)['25 03']
    assert r['members']['ifs'][8:13] == '24T18' and r['tails']['ifs'][8:13] == '24T12' and r['steps'][-1] == 342      # 15 hours old, or it would end at ten days
    C.STATE.unlink()
    r = at(datetime(2026, 12, 25, 7, 40, tzinfo=UTC), without=lambda mid, R: mid == 'gdps')                   # a model that has had none for a day is not waited for
    assert 'gdps' not in r['25 03']['members'] and len(r['25 03']['members']) == 8


def test_a_record_without_members_is_none(at):
    now = datetime(2026, 12, 25, 7, 40, tzinfo=UTC)
    C.STATE.write_text(json.dumps({'2026-12-25T03:00:00+00:00': {'members': {}, 'msteps': {}, 'tails': {}, 'tsteps': {}, 'tfrom': -1},
                                   '2026-12-25T06:00:00+00:00': {'members': {}, 'msteps': {}, 'tails': {}, 'tsteps': {}, 'tfrom': -1}}))
    assert list(at(now))[0] == '25 03' and '2026-12-25T06:00:00+00:00' not in json.loads(C.STATE.read_text())


def test_who_takes_part_is_fixed_when_a_run_is_first_listed(at):
    first = at(datetime(2026, 12, 25, 7, 40, tzinfo=UTC))['25 03']
    later = at(datetime(2026, 12, 25, 10, 30, tzinfo=UTC))
    assert later['25 03'] == first and later['25 06']['members']['ifs'][8:13] == '25T00'


def test_whose_forecasts_count_for_its_chance_of_rain_is_fixed_then_too(at, monkeypatch, tmp_path):
    """What is made of them: mdata/chance.py and test_chance.py."""
    from mdata import chance, europe
    monkeypatch.setattr(chance, 'ENS', tmp_path / 'rain')
    r = at(datetime(2026, 12, 25, 7, 40, tzinfo=UTC))
    assert not any('ens' in x for x in r.values())                       # none there yet: the members' alone, and it stays so
    chance.keep_share(datetime(2026, 12, 25, 0, tzinfo=UTC), {6: np.zeros((2, 2))})
    later = at(datetime(2026, 12, 25, 10, 30, tzinfo=UTC))
    assert later['25 03'] == r['25 03'] and later['25 06']['ens'] == '20261225T0000Z'
    chance.keep_share(datetime(2026, 12, 25, 12, tzinfo=UTC), {6: np.zeros((2, 2))})
    last = at(datetime(2026, 12, 25, 22, 20, tzinfo=UTC))
    assert last['25 06'] == later['25 06'] and [last[f'25 {h}']['ens'][9:11] for h in ('15', '18')] == ['12', '12']
    wide = europe.consensus_entry({'runs': list(last.values())})['runs']
    assert [x.get('ens') for x in wide] == [x.get('ens') for x in last.values()]


def test_a_run_is_listed_with_the_weather_radars_newest_image(at, monkeypatch):
    """What is made of it: mdata/ahead.py and test_ahead.py."""
    from mdata import ahead
    now, kept, told, left = datetime(2026, 12, 25, 13, 30, tzinfo=UTC), [], {}, []
    monkeypatch.setattr(ahead, 'keep', lambda run, t: kept.append(run) or t - timedelta(minutes=15))
    monkeypatch.setattr(ahead, 'tell', lambda run, radar: told.update({run: {'at': radar.isoformat(), 'to': 9}}))
    monkeypatch.setattr(ahead, 'story', told.get)
    monkeypatch.setattr(ahead, 'prune', left.append)
    r = at(now)
    assert [f'{k:%d %H}' for k in kept] == ['25 06', '25 09']           # not the older ones it lists for the first time
    assert r['25 09']['radar'] == {'at': '2026-12-25T13:15:00+00:00', 'to': 9} and 'radar' not in r['25 03']
    assert '20261225T0900Z' in left[-1] and len(left[-1]) == len(r)
    assert at(now + timedelta(minutes=3)) == r and len(kept) == 2       # once: later images are ahead.again's
    monkeypatch.setattr(ahead, 'keep', lambda run, t: 1 / 0)
    assert 'radar' not in at(now + timedelta(hours=3))['25 12']         # a run is listed with it or without


def test_between_two_maps_of_a_member():
    one = lambda mid, lead: float(Steps()._rate(mid, T0, lead)[0, 0])                                        # noqa: E731
    assert [one('ukv', h) for h in (3, 4, 5, 6)] == [3, 3, 6, 6]        # the nearer one: never two bands of rain at once


# ── a member's layer asked of the server ────────────────────────────────
def waited(monkeypatch, answer):
    """How long (s) MWUK's job waits for a member's layer, with a server that answers answer(seconds so far)."""
    import io
    import json
    import urllib.request
    now = [0.0]
    monkeypatch.setenv('MDATA_SERVER', 'http://127.0.0.1:1')
    monkeypatch.setenv('MDATA_LANE', 'background')
    monkeypatch.setattr(C, 'time', type('Clock', (), {'time': staticmethod(lambda: now[0]),
                                                      'sleep': staticmethod(lambda s: now.__setitem__(0, now[0] + s))}))
    monkeypatch.setattr(urllib.request, 'urlopen', lambda url, timeout=0: io.BytesIO(json.dumps(answer(now[0])).encode()))
    C._subjob('gdps', T0.isoformat(), 'wind10', 0)
    return now[0]


def test_a_members_layer_in_the_queue_is_waited_for(monkeypatch):
    def slow(t):                                                        # eight minutes until its turn, then a frame every ten seconds
        n = int(max(0, t - 480) // 10)
        return {'state': 'queued', 'done': []} if t < 480 else {'state': 'complete' if n >= 40 else 'running', 'done': list(range(n)), 'queued': False}
    assert 880 <= waited(monkeypatch, slow) <= 890
    # its sources are made first: eleven minutes at work before the first frame
    made_from_others = lambda t: {'state': 'complete' if t > 700 else 'running', 'done': [0, 3] if t > 660 else [], 'queued': False}      # noqa: E731
    assert 700 <= waited(monkeypatch, made_from_others) <= 710
    # one stopped for the layer someone is looking at, and put back: its frames so far are kept, and it is waited for again
    put_back = lambda t: {'state': 'complete' if t > 700 else 'running', 'done': [0, 3, 6], 'queued': 60 < t < 640}                    # noqa: E731
    assert 700 <= waited(monkeypatch, put_back) <= 710


def test_a_members_layer_that_never_comes_is_given_up(monkeypatch):
    assert waited(monkeypatch, lambda t: {'state': 'running', 'done': [], 'queued': False}) <= 910
    assert waited(monkeypatch, lambda t: {'state': 'running', 'done': [0, 3, 6], 'queued': False}) <= 310
    assert waited(monkeypatch, lambda t: {'state': 'queued', 'done': []}) <= 1810                           # half an hour at the most
    assert waited(monkeypatch, lambda t: {'state': 'running', 'done': [], 'queued': int(t) % 20 < 10}) <= 1000     # it fails each time it is tried
