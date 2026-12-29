"""MWUK's chance of rain (mdata/chance.py): python -m pytest tools/modeldata/tests/test_chance.py

26 Dec 2026: it is made of how many of the members have rain about a place and, in the first hours, of the radar. More of
them never make it less likely; an hour gone by has no chance but what fell; where or when the radar has nothing to say it is
the members' alone; it is the same whichever layer is made first; and a place has the same on the UK's and on Europe's map.
27 Dec 2026: past two days how many of ECMWF's forecasts bring rain has a say in it, of the run fixed when MWUK's is listed.
28 Dec 2026: at home so has what each member lets fall over the whole step, and Europe's map still has the same there.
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
from mdata.common import GRIDS, grid_meta, lonlat                        # noqa: E402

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


def moving(monkeypatch, image, across, last=LAST):
    """The radar's newest image, whose rain moves so many cells to the east an hour."""
    V = np.zeros((2, 2, NY // 8 + 1, NX // 8 + 1), np.float32)
    V[:, 1] = across
    k = {last: np.where(SEES, np.round(100 * image), -1).astype(np.int16)}, last, (V, 8), {}
    monkeypatch.setattr(A, 'kept', lambda *a: k)


def test_a_shower_counts_wherever_it_passes_within_the_hour(monkeypatch):
    # 14 km across, 48 km an hour to the east: at the image's time (T+3:45) in column 170, at T+4 in 176, at T+5 in 200
    moving(monkeypatch, np.where(np.hypot(J - 190, I - 170) < 4, 5.0, 0.0), 24)
    mm, age = A.through(T0, 5)
    assert age == pytest.approx(1.25) and (mm[190, 174:203] >= 0.1).all()          # wet all along its way
    assert (mm[190, 90:172] == 0).all() and (mm[190, 205:300] == 0).all() and (mm[182:185, 188] == 0).all() and np.isnan(mm[0, 0])
    assert mm[190, 180:196].mean() == pytest.approx(5 * 7 / 24, rel=0.02)            # 5 mm/h for as long as its seven columns take to pass
    p = X.field(T0, 5, 1, 'uk', ballots(2))
    along, beside, gone = p[190, 188], p[150, 188], p[190, 150]
    assert along > alone(5, wet=2) + 15 and along > beside + 25 and along > gone + 25
    assert along > p[190, 222]                                          # more likely in the middle of its way than ahead of where it is at the end


def test_the_hour_under_way_has_what_the_image_saw_of_it(monkeypatch):
    # the image is a quarter to the hour: three quarters of it have gone by, the rain was there and has moved on
    moving(monkeypatch, np.where(np.hypot(J - 190, I - 190) < 8, 2.0, 0.0), 30)
    mm, age = A.through(T0, 4)
    assert age == pytest.approx(0.25) and (mm[190, 170:195] >= 0.1).all() and mm[190, 215] == 0
    p = X.field(T0, 4, 1, 'uk', ballots(2))
    assert p[190, 178] > 60 and p[190, 240] < 15


def test_the_further_on_the_wider_it_looks(monkeypatch):
    radar(monkeypatch, np.where(np.abs(I - 210) < 6, 3.0, 0.0))          # a line of rain that stands still
    near, far = (X.field(T0, h, 1, 'uk', ballots(4)) for h in (4, 7))
    assert near[190, 210] > far[190, 210] and near[190, 228] < far[190, 228] < far[190, 210]


def test_without_an_image_it_is_the_members_alone():
    for h in (0, 1, 5, 9):
        assert np.allclose(X.field(T0, h, 1, 'uk', ballots(3)), alone(h, wet=3), atol=0.1)


def test_a_newer_image_changes_the_hours_about_it(monkeypatch):
    radar(monkeypatch, even(0))
    was = X.field(T0, 6, 1, 'uk', ballots(4))
    radar(monkeypatch, even(2.0), {4: even(1.0)}, LAST + timedelta(hours=1))
    assert (X.field(T0, 6, 1, 'uk', ballots(4)) - was)[WELL].min() > 40 and X.field(T0, 4, 1, 'uk', ballots(4))[190, 210] == 100


# ── how many of ECMWF's forecasts bring rain ────────────────────────────
ECM = T0 - timedelta(hours=9)                                            # ECMWF's run that T0's takes them from
ROW, COL = np.mgrid[:721, :1440]                                         # the quarter degree: rows from 90 N, columns from 180 W


@pytest.fixture
def ecmwf(monkeypatch, tmp_path):
    """ecmwf({step: per cent}, run): its file, a test's own; the places are those of these tests' own map."""
    from pyproj import Transformer

    def where(name):
        if name == 'eu':
            return lonlat('eu')
        g = grid_meta(name)
        return Transformer.from_crs(g['proj'], 'EPSG:4326', always_xy=True).transform(
            *np.meshgrid(g['x0'] + g['dx'] * np.arange(g['nx']), g['y_top'] - g['dx'] * np.arange(g['ny'])))
    monkeypatch.setattr(X, 'ENS', tmp_path / 'rain')
    monkeypatch.setattr(X, '_CELLS', {})
    monkeypatch.setattr(X, '_HOMES', {})
    monkeypatch.setattr(X, 'lonlat', where)

    def keep(wet, run=ECM):
        X.keep_share(run, {h: np.broadcast_to(np.uint8(a), ROW.shape) for h, a in wet.items()})
        return A.tag(run)
    return keep


def test_the_share_is_read_where_the_place_is(ecmwf):
    west_east = np.where(COL < 700, np.clip(COL - 600, 0, 100), 0)       # a cell more, a hundredth more: from 30 to 5 W, and from 65 to 40 N
    for grid in ('uk', 'eu'):
        lon, lat = (X._blocks(a, 2 if grid == 'uk' else 1) for a in X.lonlat(grid))
        inner = np.zeros(lat.shape, bool)
        inner[25:-25, 25:-25] = True                                     # (over some ground: at a map's edge that is more of the one side)
        s = X.share(ecmwf({72: np.clip(ROW - 100, 0, 100)}), ECM, 72, 6, grid)
        assert s.shape == lat.shape and s.dtype == np.float32 and np.allclose(s[inner], np.clip((65 - lat[inner]) / 25, 0, 1), atol=2e-3 if grid == 'uk' else 0.01)
        s, on = X.share(ecmwf({72: west_east}), ECM, 72, 6, grid), inner & (lon > -28) & (lon < -7) & (np.abs(lat) < 63)
        assert on.sum() > 1000 and np.allclose(s[on], (lon[on] + 30) / 25, atol=5e-3)
    s = X.share(ecmwf({72: np.where((COL < 40) | (COL >= 1400), 100, 0)}), ECM, 72, 6, 'eu')
    assert (s[(np.abs(lon) > 179.8) & (lat < 60)] > 0.99).all()          # the two sides of the date line join


def test_the_six_hours_that_a_step_lies_in(ecmwf):
    of = ecmwf({h: h // 6 for h in range(6, 277, 6)})                    # each says which it is: that up to T+72 of its own is the twelfth
    at = lambda run, h, hours: None if (s := X.share(of, run, h, hours, 'uk')) is None else round(100 * float(s[0, 0]), 3)     # noqa: E731
    run = ECM + timedelta(hours=12)
    assert [at(run, h, 3) for h in (54, 57, 60, 63)] == [11, 12, 12, 13]
    assert at(run, 126, 6) == 23 and at(run, 264, 6) == 46 and at(run, 270, 6) is None                    # to its last step, and past it
    run = ECM + timedelta(hours=9)                                       # the runs in between end half way through two of them
    assert [at(run, h, 3) for h in (54, 57, 60, 63)] == [11, 11, 12, 12] and [at(run, h, 6) for h in (126, 132, 264)] == [22.5, 23.5, 45.5]
    assert at(run, 270, 6) is None and X.share('20200101T0000Z', run, 72, 3, 'uk') is None                 # and one that is gone


def test_the_newest_run_of_ecmwfs_there_is(ecmwf):
    assert X.share_for(T0) is None
    for k in (0, 12, 24):
        ecmwf({6: 1}, ECM + timedelta(hours=k))                          # 26 Dec 00Z and 12Z, 27 Dec 00Z
    day = lambda h: datetime(2026, 12, 26, tzinfo=timezone.utc) + timedelta(hours=h)                       # noqa: E731
    assert [X.share_for(day(h)) for h in (-3, 0, 9, 12, 21, 24, 48)] == [None, '20261226T0000Z', '20261226T0000Z', *['20261226T1200Z'] * 2, *['20261227T0000Z'] * 2]
    assert X.share_for(day(51)) is None                                  # more than a day old: the members alone
    for k in range(36, 109, 12):
        ecmwf({6: 1}, ECM + timedelta(hours=k))
    assert len(list(X.ENS.glob('*'))) == X.ENS_KEEP and X.share_for(day(108)) == '20261230T1200Z'


def test_past_two_days_more_of_ecmwfs_forecasts_make_it_likelier(ecmwf):
    q, a, b, c = ballots(4), *(n[0] for n in X.SHARE)
    m = float(X.members(72, 3)[q[50, 50]])
    p = []
    for s in (0, 30, 60, 100):
        got = X.field(T0, 72, 3, 'uk', q, ecmwf({84: s}))
        assert got.shape == (NY, NX) and np.allclose(got, 100 / (1 + np.exp(-(a + b * m + c * np.log((s / 100 + 0.02) / (1.02 - s / 100))))), atol=0.05)
        p.append(float(got[50, 50]))
    assert np.all(np.diff(p) > 5) and p[0] < alone(72, 3, 4) < p[-1]
    assert np.all(np.diff([X.field(T0, 72, 3, 'uk', ballots(k), ecmwf({84: 30}))[50, 50] for k in (0, 2, 4, 6, 8)]) > 0)


def test_the_members_votes_count_for_less_and_less_after_five_days(ecmwf):
    of = ecmwf({h: 60 for h in range(6, 277, 6)})
    apart = lambda h: float(np.ptp([X.field(T0, h, 6, 'uk', ballots(k), of)[50, 50] for k in (0, 8)]))       # noqa: E731
    gap = [apart(h) for h in (126, 168, 204, 222, 240)]                  # between none and all of them for rain
    assert gap[0] > 25 and np.all(np.diff(gap) < 0) and gap[-1] < 1e-3   # by T+240 how many of ECMWF's bring it is all that counts
    assert [round(float(X.field(T0, 240, 6, 'uk', ballots(4), ecmwf({246: s, 252: s}))[50, 50])) for s in (0, 20, 50, 80, 100)] == [3, 22, 48, 75, 97]


def test_where_ecmwfs_forecasts_have_no_say(ecmwf):
    of = ecmwf({h: 100 for h in range(6, 277, 6)})
    for h, hours in ((24, 1), (48, 1), (264, 6), (300, 6), (360, 6)):    # the first two days, and past its end
        assert np.array_equal(X.field(T0, h, hours, 'uk', ballots(4), of), X.field(T0, h, hours, 'uk', ballots(4)))
    assert np.array_equal(X.field(T0, 72, 3, 'uk', ballots(4), '20200101T0000Z'), X.field(T0, 72, 3, 'uk', ballots(4)))
    q, (a, b, c), part = ballots(4), (n[1] for n in X.SHARE), []
    for h in (240, 246, 252, 258, 264):                                  # it goes over into theirs, step by step
        m = X.members(h, 6)[q[50, 50]]
        part.append((X._logit(X.field(T0, h, 6, 'uk', q, of)[50, 50] / 100, 0, 0) - m) / (a + (b - 1) * m + c * np.log(1.02 / 0.02)))
    assert np.allclose(part, [1, 0.75, 0.5, 0.25, 0], atol=1e-3)


# ── what the members let fall over a step ───────────────────────────────
def fallen(wet, of=8, least=0.2):
    """The votes by what falls where so many of `of` members let enough fall everywhere."""
    return [(1.0, even(0.2 if k < wet else 0.1), least) for k in range(of)]


def test_home_is_the_british_isles():
    lon, lat = lonlat('eu')
    at = lambda x, y: float(X._home('eu')[np.unravel_index(np.argmin(np.hypot((lon - x) * np.cos(np.radians(y)), lat - y)), lon.shape)])      # noqa: E731
    assert [at(*p) for p in ((-0.1, 51.5), (-6.3, 53.3), (-10.4, 51.9), (-1.1, 60.3), (-6.3, 49.9), (3.0, 54.0))] == [1] * 6          # London, Dublin, Kerry, Shetland, Scilly, the North Sea
    assert [at(*p) for p in ((8.7, 50.1), (-3.7, 40.4), (10.7, 59.9), (-22.0, 64.1), (4.8, 45.8))] == [0] * 5                         # Frankfurt, Madrid, Oslo, Reykjavik, Lyon
    assert 1 >= at(2.3, 48.9) > at(4.9, 52.4) > at(6.1, 50.8) > at(7.5, 51.5) >= 0                                                    # Paris, Amsterdam, Aachen, Dortmund


def test_what_falls_counts_at_home_and_not_far_from_it(ecmwf):
    of, q = ecmwf({h: 50 for h in range(6, 277, 6)}), ballots(4)
    home = np.kron(X._home('uk'), np.ones((2, 2)))
    far, near = (tuple(np.argwhere(home == w)[k]) for w, k in ((0, 0), (1, -1)))
    for h, hours in ((72, 3), (84, 3), (120, 3), (159, 6), (231, 6)):
        was = X.field(T0, h, hours, 'uk', q, of)
        now = [X.field(T0, h, hours, 'uk', q, of, lambda k=k: fallen(k)) for k in range(9)]
        assert all(a[far] == was[far] for a in now) and np.all(np.diff([a[near] for a in now]) > 0.1)          # more of them never make it less likely
    a, b, c, d = (n[0] for n in X.FALLS)
    m, y = float(X.members(84, 3)[q[50, 50]]), 6 / 8
    assert X.field(T0, 84, 3, 'uk', q, of, lambda: fallen(6))[near] == pytest.approx(100 / (1 + np.exp(-(a + b * m + d * np.log((y + 0.01) / (1.01 - y))))), abs=0.05)     # (half of ECMWF's bring it: c x is 0)


def test_what_falls_is_asked_only_where_it_has_a_say(ecmwf):
    of, asked = ecmwf({h: 50 for h in range(6, 277, 6)}), []
    for h, hours, ens in ((24, 1, of), (48, 1, of), (264, 6, of), (300, 6, of), (72, 3, None), (72, 3, '20200101T0000Z')):
        got = X.field(T0, h, hours, 'uk', ballots(4), ens, lambda: asked.append(h) or fallen(8))
        assert np.array_equal(got, X.field(T0, h, hours, 'uk', ballots(4), ens))
    assert not asked
    X.field(T0, 258, 6, 'uk', ballots(4), of, lambda: asked.append(258) or fallen(8))
    assert asked == [258]


def test_what_a_member_lets_fall_between_two_leads(monkeypatch):
    m = C.ConsensusModel()
    monkeypatch.setattr(m, '_mstep_list', lambda mid, mrun: [0, 3, 6, 9, 15])
    monkeypatch.setattr(m, '_raw', lambda mid, mrun, var, s: np.full((2, 2), s, np.float32) if var == 'precip_rate' else pytest.fail(var))       # as many mm/h as its step's number
    monkeypatch.setattr(m, '_onto', lambda mid, a, straight=False: a)
    fell = lambda mid, a, b: float(m._fallen(mid, T0, a, b)[0, 0])                                         # noqa: E731
    assert [fell('ifs', *t) for t in ((0, 3), (3, 9), (1, 7), (9, 15))] == [9, 45, 33, 90]                 # its rate is the mean since the step before
    for a, b in ((0, 3), (3, 9), (1, 7), (10.5, 13.5), (9, 15)):                                           # that of the moment goes evenly from step to step
        assert fell('gfs', a, b) == pytest.approx((b * b - a * a) / 2, rel=1e-5)
    for a, b in ((12, 18), (-3, 0)):
        with pytest.raises(KeyError):
            fell('ifs', a, b)


def test_the_members_that_vote_by_what_falls(monkeypatch):
    assert set(C.MEMBERS) <= set(X.AS_WET) and all(0 < x <= y < 1 for x, y in X.AS_WET.values())
    m, asked = C.ConsensusModel(), []
    old = T0 - timedelta(hours=9)
    monkeypatch.setattr(m, 'members', lambda run, var, h: [('ukv', T0), ('gfs', old), ('gfs', T0), ('ifs', old), ('aifs', old), ('gdps', old)])

    def one(mid, mrun, a, b):
        asked.append((mid, a, b))
        if mid == 'ukv' or (mid, mrun) == ('gfs', old):
            raise KeyError(mid)                                          # one that does not reach so far; the other run of the next does
        return even(1.0)
    monkeypatch.setattr(m, '_fallen', one)
    three, six = m._falls(T0, 69, 72), m._falls(T0, 162, 168)
    assert asked[:6] == [('ukv', 69, 72), ('gfs', 78, 81), ('gfs', 69, 72), ('ifs', 78, 81), ('aifs', 78, 81), ('gdps', 78, 81)]
    for got, h, i in ((three, 72, 0), (six, 168, 1)):
        assert [(s, x) for s, _, x in got] == [(C.share(k, h), X.AS_WET[k][i]) for k in ('gfs', 'ifs', 'aifs', 'gdps')]
    monkeypatch.setattr(m, 'members', lambda run, var, h: [('ifs', old)])
    with pytest.raises(KeyError):
        m._falls(T0, 69, 72)


# ── the layer ───────────────────────────────────────────────────────────
@pytest.fixture
def mwuk(monkeypatch):
    """MWUK with five members that have a band each, one beside the other, and a count of how often they were asked for it."""
    m, asked = C.ConsensusModel(), []
    fields = [(k, np.where(np.abs(I - 130 - 40 * n) < 45, 2.0, 0.0).astype(np.float32)) for n, k in enumerate(FIVE)]
    monkeypatch.setattr(m, 'rates', lambda run, h: asked.append(h) or fields)
    monkeypatch.setattr(m, 'steps', lambda run: C.LEADS)
    monkeypatch.setattr(m, 'entry', lambda run, anew=False: {})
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
    monkeypatch.setattr(m, 'entry', lambda run, anew=False: {})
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


def test_a_place_has_the_same_on_europes_map_with_ecmwfs_forecasts_in_it(mwuk, monkeypatch, ecmwf):
    m, of = E.ConsensusEurope(), ecmwf({h: np.where(COL < 710, 90, 10) for h in range(6, 277, 6)})          # most of them wet west of 2.5 W
    for x in (mwuk, m):
        monkeypatch.setattr(x, 'entry', lambda run, anew=False: {'ens': of})
        monkeypatch.setattr(x, 'steps', lambda run: C.LEADS)
    monkeypatch.setattr(m, '_uk', mwuk)
    monkeypatch.setattr(mwuk, '_falls', lambda run, before, h: [(1.0, np.where(I < 100 * k, 1.0, 0.0), 0.2) for k in range(5)])
    monkeypatch.setattr(m, '_falls', lambda *a: pytest.fail('the Continent does without it'))
    monkeypatch.setattr(m, 'rates', lambda run, h: [(k, np.full((GRIDS['eu']['ny'], GRIDS['eu']['nx']), 0.0 if n else 1.0, np.float32), 1.0) for n, k in enumerate(('mo_global', 'ifs', 'aifs', 'gfs'))])
    box, w = E.uk_block()
    lon = lonlat('eu')[0]
    for h in (48, 51, 72, 168):
        uk, eu = mwuk.field(T0, h, 'rain_chance', None), m.field(T0, h, 'rain_chance', None)
        assert np.allclose(eu[box][w == 1], E.down(uk)[w == 1], atol=1e-3)
        assert np.array_equal(uk, X.field(T0, h, 1 if h < 49 else 3 if h < 121 else 6, 'uk', mwuk._votes(T0, h), of)) == (h == 48)            # (it has a say there)
        off = eu[-1]                                                     # North Africa and past it: one of the four has rain there
        assert np.allclose(off[lon[-1] < -4], off[0], atol=0.01) and np.allclose(off[lon[-1] > -1], off[-1], atol=0.01)
        assert (off[0] > off[-1] + 15) == (h > 48) and np.isfinite(eu).all()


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
