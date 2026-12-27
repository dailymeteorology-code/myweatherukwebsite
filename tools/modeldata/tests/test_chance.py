"""MWUK's chance of rain (mdata/chance.py): python -m pytest tools/modeldata/tests/test_chance.py

26 Dec 2026: it is made of how many of the members have rain about a place and, in the first hours, of the radar. More of
them never make it less likely; an hour gone by has no chance but what fell; where or when the radar has nothing to say it is
the members' alone; it is the same whichever layer is made first; and a place has the same on the UK's and on Europe's map.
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

from mdata import ahead as A, chance as X, consensus as C, europe as E   # noqa: E402
from mdata.common import GRIDS                                           # noqa: E402

T0 = datetime(2026, 12, 26, 9, tzinfo=timezone.utc)
LAST = T0 + timedelta(hours=3, minutes=45)                                # the radar's newest image
NY, NX = 380, 420                                                        # a map of these tests' own, a sixth of the UK's
J, I = np.mgrid[:NY, :NX].astype(np.float32)
FROM = np.hypot(J - 190, I - 210)                                        # cells of 2 km from the middle
SEES, WELL, OUT = FROM < 170, FROM < 105, FROM > 173                     # what the radar sees, where it has its whole say, and what it does not see
FIVE = C.MEMBERS[:5]


@pytest.fixture(scope='module', autouse=True)
def small():
    was = dict(GRIDS['uk'])
    GRIDS['uk'].update(ny=NY, nx=NX)
    E._FIXED.clear()
    yield
    GRIDS['uk'].update(was)
    E._FIXED.clear()


@pytest.fixture(autouse=True)
def apart(monkeypatch, tmp_path):
    """No run has an image, and what is kept is a test's own."""
    monkeypatch.setattr(A, 'KEPT', tmp_path / 'ahead')
    monkeypatch.setattr(A, '_HELD', {})


def radar(monkeypatch, image, fell=None, last=LAST):
    """The radar's newest image, that stays where it is, and what its scans say fell in the hours gone by."""
    r = np.where(SEES, np.round(100 * image), -1).astype(np.int16)
    k = {last: r}, last, (np.zeros((2, 2, NY // 8 + 1, NX // 8 + 1), np.float32), 8), {h: np.where(SEES, mm, np.nan).astype(np.float32) for h, mm in (fell or {}).items()}
    monkeypatch.setattr(A, 'kept', lambda *a: k)


def even(x):
    return np.full((NY, NX), x, np.float32)


def ballots(wet, of=8):
    """The votes where so many of `of` members, all alike, have rain everywhere."""
    q = X.votes(T0, 'uk', f'{wet}-{of}', 5, lambda: [(1.0, even(1.0 if k < wet else 0.0), X.RAIN) for k in range(of)])
    assert q.shape == (NY // 2, NX // 2) and q.dtype == np.uint8
    return q


def alone(h, hours=1, wet=0, of=8):
    """The chance by the members alone (%)."""
    return float(100 / (1 + np.exp(-X.members(h, hours)[ballots(wet, of)[50, 50]])))


# ── how often it rains when so many have it ─────────────────────────────
def test_more_of_them_never_make_it_less_likely():
    for h, hours in [(h, 1) for h in range(49)] + [(h, 3) for h in range(51, 121, 3)] + [(h, 6) for h in range(126, 361, 6)]:
        p = 100 / (1 + np.exp(-X.members(h, hours)))
        assert (np.diff(p[:255]) >= 0).all() and 0 < p[0] < p[254] < 100 and np.isnan(p[255])
    assert np.array_equal(X.members(1, 1), X.members(3, 1), equal_nan=True) and np.array_equal(X.members(360, 6), X.members(336, 6), equal_nan=True)


def test_what_was_measured():
    """The numbers the module's text gives: none, half and all of the members."""
    for h, hours, want in ((3, 1, (0.2, 66, 99.7)), (48, 1, (0.8, 57, 98.6)), (72, 3, (4.3, 67, 94)), (120, 3, (8.6, 54, 82.5)), (168, 6, (18, 55, 76)), (336, 6, (38, 38, 38))):
        assert [alone(h, hours, k) for k in (0, 4, 8)] == pytest.approx(want, abs=0.8)
    assert alone(120, 6, 2) > alone(120, 3, 2) + 5                       # six hours have it more often than three


def test_a_member_votes_with_what_it_counts_on_the_ground_about():
    wide = np.where(I < 210, 1.0, 0.0).astype(np.float32)                # rain in the west of the one that counts three times
    part = np.where(J < 190, np.nan, 0.0).astype(np.float32)             # one that ends half way down
    share = X._SHARE[X.votes(T0, 'uk', 1, 5, lambda: [(3.0, wide, 0.1), (1.0, even(0.0), 0.1), (2.0, part, 0.1)])]
    at = lambda y, x: float(share[y // 2, x // 2])                       # noqa: E731
    assert at(40, 40) == pytest.approx(3 / 4, abs=0.02) and at(340, 40) == pytest.approx(3 / 6, abs=0.02)
    assert at(40, 380) < 0.002 and at(40, 210) == pytest.approx(3 / 8, abs=0.03)                  # half of the ground there
    assert at(40, 225) > at(40, 240) > at(40, 250) > 0.001 > at(40, 270)               # 30, 60, 80 and 120 km off
    least = X._SHARE[X.votes(T0, 'uk', 2, 5, lambda: [(1.0, even(0.12), 0.1), (1.0, even(0.12), 0.13)])]
    assert np.allclose(least, 0.5, atol=0.01)                            # what counts as rain is each one's own
    none = X.votes(T0, 'uk', 3, 5, lambda: [(1.0, np.where(I < 100, np.nan, 1.0).astype(np.float32), 0.1)])
    assert (none[:, :5] == 255).all() and np.isnan(X.field(T0, 5, 1, 'uk', none)[:, :8]).all()    # nobody: no chance is made up


def test_the_votes_are_counted_once():
    asked = []

    def got():
        asked.append(1)
        return [(1.0, even(1.0), 0.1)]
    a, b = (X.votes(T0, 'uk', 1002, 5, got) for _ in range(2))
    assert len(asked) == 1 and np.array_equal(a, b) and [p.name for p in A.KEPT.glob('*')] == ['20261226T0900Z.uk.votes1002']
    X.votes(T0, 'uk', 1002, 6, got), X.votes(T0, 'uk', 2002, 5, got), X.votes(T0 + timedelta(hours=3), 'uk', 1002, 5, got)
    assert len(asked) == 4                                               # (another hour, another way of making them, another run)
    (A.KEPT / '20261226T0900Z.uk.votes1002' / '5.gz').write_bytes(b'half a file')
    assert np.array_equal(X.votes(T0, 'uk', 1002, 5, got), a) and len(asked) == 5
    A.prune({A.tag(T0 + timedelta(hours=k)) for k in (0, 3, 6)})
    assert len(list(A.KEPT.glob('*'))) == 3                              # of the newest two runs that have any
    X.votes(T0 + timedelta(hours=6), 'uk', 1002, 5, got)
    A.prune({A.tag(T0 + timedelta(hours=k)) for k in (0, 3, 6)})
    assert sorted(p.name for p in A.KEPT.glob('*')) == ['20261226T1200Z.uk.votes1002', '20261226T1500Z.uk.votes1002']


# ── the radar ───────────────────────────────────────────────────────────
def test_an_hour_gone_by_has_no_chance_any_more(monkeypatch):
    fell = np.where((I > 150) & (I < 260), 0.1, 0.05)
    radar(monkeypatch, even(0), {2: fell})
    p = X.field(T0, 2, 1, 'uk', ballots(4))
    in_ = FROM < 128                                                     # 80 km and more within its sight
    assert np.array_equal(np.unique(np.round(p[in_])), [0, 100]) and np.array_equal(p[in_] > 50, (fell >= 0.1)[in_])
    assert np.allclose(p[OUT], alone(2, wet=4), atol=0.1)              # nobody saw it there: the members'
    edge = p[190, 330:420]
    assert np.abs(np.diff(edge)).max() < 6                               # and no line between the two


def test_the_radar_says_what_the_members_do_not_know(monkeypatch):
    image = np.where((np.hypot(J - 190, I - 170) < 22), 3.0, 0.0)        # rain 88 km across, and dry all round
    radar(monkeypatch, image)
    wet, dry = (190, 170), (190, 280)
    p = {(h, k): X.field(T0, h, 1, 'uk', ballots(k)) for h in (4, 6, 9) for k in (1, 7)}
    assert p[4, 1][wet] > 90 and p[4, 7][dry] < 25                       # a quarter of an hour on, whatever they say
    for k in (1, 7):                                                     # and less so by the hour
        assert p[4, k][wet] > p[6, k][wet] > p[9, k][wet] > alone(9, wet=k)
        assert p[4, k][dry] < p[6, k][dry] < p[9, k][dry] < alone(9, wet=k)
    for h in (10, 12, 48):                                               # past what was measured: theirs alone
        assert np.allclose(X.field(T0, h, 1, 'uk', ballots(4)), alone(h, wet=4), atol=0.1)
    assert np.allclose(X.field(T0, 5, 1, 'uk', ballots(4))[OUT], alone(5, wet=4), atol=0.1)
    line = X.field(T0, 4, 1, 'uk', ballots(7))[190, 230:]                # it comes in from nothing where the radar's sight ends
    assert np.abs(np.diff(line)).max() < 5 and line[-1] == pytest.approx(alone(4, wet=7), abs=0.1)


def test_without_an_image_it_is_the_members_alone():
    for h in (0, 1, 5, 9):
        assert np.allclose(X.field(T0, h, 1, 'uk', ballots(3)), alone(h, wet=3), atol=0.1)


def test_a_newer_image_changes_the_hours_about_it(monkeypatch):
    radar(monkeypatch, even(0))
    was = X.field(T0, 6, 1, 'uk', ballots(4))
    radar(monkeypatch, even(2.0), {4: even(1.0)}, LAST + timedelta(hours=1))
    assert (X.field(T0, 6, 1, 'uk', ballots(4)) - was)[WELL].min() > 40 and X.field(T0, 4, 1, 'uk', ballots(4))[190, 210] == 100


# ── the layer ───────────────────────────────────────────────────────────
@pytest.fixture
def mwuk(monkeypatch):
    """MWUK with five members that have a band each, one beside the other, and a count of how often they were asked for it."""
    m, asked = C.ConsensusModel(), []
    fields = [(k, np.where(np.abs(I - 130 - 40 * n) < 45, 2.0, 0.0).astype(np.float32)) for n, k in enumerate(FIVE)]
    monkeypatch.setattr(m, 'rates', lambda run, h: asked.append(h) or fields)
    monkeypatch.setattr(m, 'steps', lambda run: C.LEADS)
    m.asked = asked
    return m


def test_it_is_the_same_whichever_layer_is_made_first(mwuk):
    a = mwuk.field(T0, 5, 'rain_chance', None)
    assert mwuk.asked == [5]
    rain = mwuk.field(T0, 5, 'precip_rate', None)
    b = mwuk.field(T0, 5, 'rain_chance', None)
    assert mwuk.asked == [5, 5] and np.array_equal(a, b)
    mwuk.field(T0, 6, 'precip_rate', None)                               # with the rain their votes are counted as well
    mwuk.field(T0, 6, 'rain_chance', None)
    assert mwuk.asked == [5, 5, 6]
    assert a.shape == rain.shape == (NY, NX) and a.dtype == np.float32 and a[190, 210] > 50 > 5 > a[190, 20]


def test_the_time_a_step_is_for(mwuk):
    for h, hours in ((0, 1), (48, 1), (51, 3), (120, 3), (126, 6), (360, 6)):
        assert np.array_equal(mwuk.field(T0, h, 'rain_chance', None), X.field(T0, h, hours, 'uk', mwuk._votes(T0, h)))


def test_a_layer_of_its_own():
    from mdata.models import MODELS, VARIABLES
    v = VARIABLES['rain_chance']
    assert (v['unit'], v['lo'], v['hi']) == ('%', 0, 100)
    for mid in ('consensus', 'consensus_eu'):
        m = MODELS[mid]
        assert 'rain_chance' in m.variables and m.sources('rain_chance') == ['precip_rate'] and m.made['rain_chance'] != m.made['precip_rate']
    assert A.RATE.index('precip_rate') < A.RATE.index('rain_chance')     # made again for a newer image, after the rate


def test_only_its_own_number_moves_when_it_is_made_another_way(monkeypatch):
    from mdata.models import MODELS
    for mid in ('consensus', 'consensus_eu'):
        was = MODELS[mid].made
        monkeypatch.setattr(X, 'MADE', X.MADE + 1)
        now = MODELS[mid].made
        assert {v for v in now if now[v] != was[v]} == {'rain_chance'}
        monkeypatch.undo()
        monkeypatch.setattr(C, 'RAIN_MADE', C.RAIN_MADE + 1)
        assert MODELS[mid].made['rain_chance'] != was['rain_chance']     # and with the way the members' rain is read
        monkeypatch.undo()


# ── the same place on both maps ─────────────────────────────────────────
def test_a_place_has_the_same_on_europes_map(mwuk, monkeypatch):
    radar(monkeypatch, np.where(I < 200, 2.0, 0.0), {2: np.where(J < 190, 1.0, 0.0)})
    g, m = GRIDS['eu'], E.ConsensusEurope()
    monkeypatch.setattr(m, '_uk', mwuk)
    monkeypatch.setattr(m, 'steps', lambda run: C.LEADS)
    asked = []
    monkeypatch.setattr(m, 'rates', lambda run, h: asked.append(h) or [(k, np.full((g['ny'], g['nx']), 0.0 if n else 1.0, np.float32), 1.0) for n, k in enumerate(('mo_global', 'ifs', 'aifs', 'gfs'))])
    box, w = E.uk_block()
    for h in (2, 5, 24, 72):
        uk, eu = mwuk.field(T0, h, 'rain_chance', None), m.field(T0, h, 'rain_chance', None)
        assert eu.shape == (g['ny'], g['nx']) and np.allclose(eu[box][w == 1], E.down(uk)[w == 1], atol=1e-3)
        off = eu[0, 0]                                                   # beyond the UK's map one of the four has rain, by the same curve
        hours = 3 if h > 48 else 1
        assert off == pytest.approx(100 / (1 + np.exp(-np.interp(0.25, X._SHARE[:255], X.members(h, hours)[:255]))), abs=1.0)
    assert asked == [2, 5, 24, 72]
    m.field(T0, 24, 'precip_rate', None)
    m.field(T0, 24, 'rain_chance', None)
    assert asked == [2, 5, 24, 72, 24]


def test_a_member_votes_on_the_wide_map_from_the_rate_that_is_rain_on_the_uks(monkeypatch):
    """0.1 mm/h of the UKV's own is not 0.1 once read as the radar's, and another number again on 10 km squares."""
    g, m = GRIDS['eu'], E.ConsensusEurope()
    seen = []
    monkeypatch.setattr(X, 'votes', lambda run, grid, made, h, got: seen.extend((grid, x) for *_, x in got()))
    of = 'icon_europe', 'mo_global', 'ifs', 'aigfs'
    m._votes(T0, 5, [(k, np.zeros((g['ny'], g['nx']), np.float32), 1.0) for k in of])
    assert [a for a, _ in seen] == ['eu'] * 4 and all(0.1 < x < 0.2 for _, x in seen)
    from mdata import rain as R
    for k, (_, least) in zip(of, seen):                                  # its own rate, read by the UK's table, is 0.1 there
        own = np.interp(least, R.RADAR, E.AS_OFTEN[k])
        assert R.like_radar(np.float32([own]), C.AS_OFTEN['icon' if k == 'icon_europe' else k])[0] == pytest.approx(0.1, abs=0.01)
