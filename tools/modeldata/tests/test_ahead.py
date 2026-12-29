"""The weather radar carried on into MWUK's first hours (mdata/ahead.py): python -m pytest tools/modeldata/tests/test_ahead.py

26 Dec 2026: a run of MWUK takes the radar's newest image as it is listed, and the rain of the hours about it is made of
both. The rain must be where the radar takes it, cover as much as the two have, never come from an image that is too old,
show no edge where the radar's sight ends, and be the members' alone wherever or whenever the radar has nothing to say.
"""
import json
import os
import shutil
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path

import numpy as np
import pytest

os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp(prefix='mdata-test-'))
os.environ.pop('MDATA_GRID', None)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mdata import ahead as A, consensus as C, europe as E, job, mix as M, rain as R             # noqa: E402
from mdata.common import GRIDS, read_frame, write_frame, write_json      # noqa: E402
from mdata.derived import precip_type                                    # noqa: E402
from mdata.models import MODELS, VARIABLES                               # noqa: E402
from mdata.motion import carried                                         # noqa: E402

UTC = timezone.utc
T0 = datetime(2026, 12, 26, 9, tzinfo=UTC)
LAST = T0 + timedelta(hours=3, minutes=45)                                # the newest image as the run is listed at NOW
NOW = T0 + timedelta(hours=3, minutes=52)
NY, NX = 380, 420                                                        # a map of these tests' own, a sixth of the UK's (`small`)
MOVE = 9.0, 15.0                                                         # the rain's motion: cells of 2 km an hour, south and east
RNG = np.random.default_rng(7)
BLOBS = tuple((RNG.uniform(70, 280), RNG.uniform(60, 310), RNG.uniform(3, 10), RNG.uniform(1, 9)) for _ in range(60))
FROM = np.sqrt(np.add.outer((np.arange(NY) - 190.0) ** 2, (np.arange(NX) - 210.0) ** 2))         # cells from the middle
SEES = FROM < 170
QUARTERS = (-75, -60, -45, -30, -15, 0)
LAID = {}


@pytest.fixture(scope='module', autouse=True)
def small():
    was = dict(GRIDS['uk'])
    GRIDS['uk'].update(ny=NY, nx=NX)
    E._FIXED.clear()
    yield
    GRIDS['uk'].update(was)
    E._FIXED.clear()


@lru_cache(None)
def rain(minutes, blobs=BLOBS):
    """Showers over the radar's ground so many minutes after LAST, 2 km cells; NaN where it does not see."""
    r = np.zeros((NY, NX), np.float32)
    for y, x, s, top in blobs:
        cy, cx = y + MOVE[0] * minutes / 60, x + MOVE[1] * minutes / 60
        j0, j1, i0, i1 = (int(np.clip(v, 0, m)) for v, m in ((cy - 40, NY), (cy + 41, NY), (cx - 40, NX), (cx + 41, NX)))
        jj, ii = np.mgrid[j0:j1, i0:i1]
        r[j0:j1, i0:i1] = np.maximum(r[j0:j1, i0:i1], top * np.exp(-((jj - cy) ** 2 + (ii - cx) ** 2) / (2 * s * s)))
    return np.where(SEES, np.where(r > 0.05, r, 0), np.nan).astype(np.float32)


def lay(minutes, r=None):
    """The radar's image (1 km) of so many minutes after LAST."""
    p = A.RADAR / f'{LAST + timedelta(minutes=minutes):%Y%m%dT%H%M}.bin'
    if r is not None or minutes not in LAID:
        a = np.repeat(np.repeat(rain(minutes) if r is None else r, 2, 0), 2, 1)
        write_frame(p, a, dict(lo=0, hi=128, scale='sqrt'), {})
        if r is None:
            LAID[minutes] = p.read_bytes()
    else:
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(LAID[minutes])


def clear(*folders):
    for d in folders or (A.RADAR, A.KEPT):
        for p in d.glob('*') if d.exists() else []:
            shutil.rmtree(p) if p.is_dir() else p.unlink()
    A._HELD.clear()


@pytest.fixture(scope='module')
def run():
    """A run listed at NOW, with the radar's images of that hour and a quarter and of the hours since its own time."""
    clear()
    for m in QUARTERS + (-225, -165, -105):
        lay(m)
    assert A.keep(T0, NOW) == LAST
    yield T0
    clear()


def other():
    """The members' rain: showers that are elsewhere, and a band over the ocean where the radar does not see."""
    own = np.nan_to_num(rain(0, tuple((x, y, s, t) for y, x, s, t in BLOBS)))
    own[5:20, 10:100] = 3.0
    return own


OWN = other()
AT = R.where([OWN], [1.0])                                               # where they put it


def hits(f, o, least=0.5, on=SEES):
    a, b = f[on] >= least, np.nan_to_num(o)[on] >= least
    return (a & b).sum() / max((a | b).sum(), 1)


WELL = FROM < 100                                                        # where it has its whole say


# ── both together ───────────────────────────────────────────────────────
def test_the_rain_is_where_the_radar_takes_it_and_less_so_by_the_hour(run):
    truth = {h: rain(60 * h - 225) for h in (4, 5, 6, 9)}
    got = {h: hits(A.joined(run, h, OWN, AT), truth[h], on=WELL) for h in truth}
    alone = hits(OWN, truth[4], on=WELL)
    assert got[4] > 0.8 and got[4] > got[5] > got[6] > got[9] and got[5] > alone + 0.25 and got[9] < alone + 0.1
    assert hits(A.joined(run, 9, OWN, AT), OWN) > 0.6                    # by then it is the members' again


def test_the_hours_gone_by_have_the_radars_own_image(run):
    for h in (0, 2):
        assert hits(A.joined(run, h, OWN, AT), rain(60 * h - 225), on=WELL) > 0.85
    assert sorted(A.kept(run)[0]) == [T0 + timedelta(hours=h) for h in range(4)] + [LAST]


def test_as_much_rain_as_the_two_have(run):
    of, last, moves, _ = A.kept(run)
    for h in (4, 5, 7):
        age = h - 3.75
        a = carried(rain(0), moves, age)
        ok, say = np.isfinite(a), A.SAY * np.exp(-A.FADE * age)
        f = A.joined(run, h, OWN, AT)
        for t in (0.1, 1, 4):
            want = ((OWN[ok] >= t).mean() + say * (rain(0)[SEES] >= t).mean()) / (1 + say)
            assert (f[ok] >= t).mean() == pytest.approx(want, rel=0.2)


def test_no_edge_shows_where_the_radars_sight_ends(run):
    """Rain everywhere in the members and in the radar, as heavy in both: the map has the same all over, over its edge too."""
    even = lambda j, i: 2 + np.sin(j / 9.0) * np.cos(i / 7.0)            # noqa: E731
    all_ = even(*np.mgrid[:NY, :NX]).astype(np.float32)
    was = dict(A._HELD)
    k = A.kept(run)
    p = A.tag(run)
    A._HELD[p] = (A._HELD[p][0], ({q: np.where(SEES, np.round(100 * all_), -1).astype(np.int16) for q in k[0]}, k[1], (np.zeros_like(k[2][0]), k[2][1]), k[3]))
    try:
        for h in (4, 5):
            f = A.joined(run, h, all_, R.where([all_], [1.0]))
            for d0, d1 in ((140, 155), (155, 170), (170, 185), (80, 140)):
                assert f[(FROM >= d0) & (FROM < d1)].mean() == pytest.approx(2.0, abs=0.12)
        dry = A.joined(run, 5, np.zeros((NY, NX), np.float32), np.zeros((NY, NX), np.float32))
    finally:
        A._HELD.clear()
        A._HELD.update(was)
    step = float(np.abs(np.diff(dry[190, 320:])).max())                              # its sight ends at 380
    assert dry[190, 375:].max() < 0.4 and dry[190, 250] > 1 and step < 1.2           # it comes in from nothing, not at a line


def test_where_the_radar_does_not_see_the_members_stand(run):
    f = A.joined(run, 5, OWN, AT)
    a = np.isfinite(carried(rain(0), A.kept(run)[2], 1.25))
    assert np.array_equal(f[~a], OWN[~a]) and (~a).sum() > 5e4
    gap = np.where(OWN > 2.5, np.nan, OWN).astype(np.float32)            # nor is anything made up where they have nothing
    f = A.joined(run, 5, gap, np.nan_to_num(AT))
    assert np.array_equal(np.isfinite(f), np.isfinite(gap))


def test_no_image_is_carried_further_than_was_measured(run):
    assert not np.array_equal(A.joined(run, 9, OWN, AT), OWN)            # 5 1/4 hours on
    for h in (10, 12, 48, 120):
        assert A.joined(run, h, OWN, AT) is OWN
    assert A.joined(run + timedelta(hours=3), 4, OWN, AT) is OWN         # a run with no image of its own


def test_showers_beside_a_front_keep_their_rain(run):
    """Counted over the whole map, the heavy rain of a front in the one takes the ranks of the light showers far from it."""
    of, last, moves, fallen = A.kept(run)
    front = OWN.copy()
    front[:, 240:] = np.maximum(front[:, 240:], 6.0)                     # rain all over the east in the members
    f = A.joined(run, 5, front, R.where([front], [1.0]))
    west = SEES & (np.arange(NX) < 170)
    want = (OWN[west] >= 0.1).mean() / (1 + 2.9) + (np.nan_to_num(carried(rain(0), moves, 1.25))[west] >= 0.1).mean() * 2.9 / 3.9
    assert (f[west] >= 0.1).mean() == pytest.approx(want, rel=0.25)


def test_small_showers_are_not_spent_on_the_edges_of_a_front(run):
    """Behind a front that the members have 40 km out of its place are small showers that only the radar has. Two hours on they
    still cover what the two have between them there, where the radar takes them; and the front what the two have of it."""
    y, x = np.mgrid[:NY, :NX]
    front = lambda at: np.where(np.abs(x - at) < 38, 5 * np.exp(-((x - at) / 18.0) ** 2), 0)      # noqa: E731
    small = np.max([5 * np.exp(-((y - j) ** 2 + (x - 60 - 37 * (n % 5)) ** 2) / 8.0) for n, j in enumerate(range(60, 325, 7))], 0)
    small[small < 0.05] = 0
    image, own = np.maximum(small, front(320)), front(300).astype(np.float32)
    was, k, p = dict(A._HELD), A.kept(run), A.tag(run)
    A._HELD[p] = (A._HELD[p][0], ({q: np.where(SEES, np.round(100 * image), -1).astype(np.int16) for q in k[0]}, k[1], (np.zeros_like(k[2][0]), k[2][1]), k[3]))
    behind, on = WELL & (x < 230), WELL & (x > 275)
    try:
        for h in (5, 6):
            say, f = A.SAY * np.exp(-A.FADE * (h - 3.75)), A.joined(run, h, own, R.where([own], [1.0]))
            for least in (0.1, 0.5):
                assert (f[behind] >= least).mean() == pytest.approx((small[behind] >= least).mean() * say / (1 + say), rel=0.45)
            assert ((f >= 0.5) & (small >= 0.1))[behind].sum() > 0.9 * (f >= 0.5)[behind].sum()
            assert (f[on] >= 0.5).mean() == pytest.approx(((own[on] >= 0.5).mean() + say * (image[on] >= 0.5).mean()) / (1 + say), rel=0.15)
    finally:
        A._HELD.clear()
        A._HELD.update(was)


def test_a_band_is_as_ragged_as_a_models_own_and_no_even_oval(run, monkeypatch):
    """Given its rates by rank of an image smoothed by 8 km an hour alone, a ragged area of rain went over the map as an even oval
    (28 Dec 2026, over Angus). It keeps a part of its own detail, and covers as much as before."""
    from scipy import ndimage
    y, x = np.mgrid[:NY, :NX]
    rough = ndimage.gaussian_filter(np.random.default_rng(3).normal(size=(NY, NX)), 2)
    image = 3 * np.exp(-(((y - 190) / 45.0) ** 2 + ((x - 210) / 45.0) ** 2)) * np.exp(1.5 * rough / rough.std())
    image[image < 0.05] = 0
    own = (2 * np.exp(-(((y - 200) / 50.0) ** 2 + ((x - 195) / 50.0) ** 2))).astype(np.float32)
    was, k, p = dict(A._HELD), A.kept(run), A.tag(run)
    A._HELD[p] = (A._HELD[p][0], ({q: np.where(SEES, np.round(100 * np.minimum(image, 100)), -1).astype(np.int16) for q in k[0]}, k[1], (np.zeros_like(k[2][0]), k[2][1]), k[3]))

    def ends(f):                                                         # sides of its cells that end the ground with 0.5 mm/h
        wet = f >= 0.5
        return ((wet[1:] != wet[:-1]).sum() + (wet[:, 1:] != wet[:, :-1]).sum()) / wet.sum(), wet.sum()
    try:
        for h in (5, 6):
            got = []
            for keeps in (0, A.DETAIL['consensus'], A.DETAIL['mix']):
                monkeypatch.setitem(A.DETAIL, 'consensus', keeps)
                got.append(ends(A.joined(run, h, own, R.where([own], [1.0]))))
                monkeypatch.undo()
            assert got[1][0] > 1.25 * got[0][0] and got[2][0] > 1.15 * got[1][0], (h, got)
            assert got[2][0] < ends(image)[0] and all(g[1] == pytest.approx(got[0][1], rel=0.05) for g in got), (h, got)
    finally:
        A._HELD.clear()
        A._HELD.update(was)


def test_mwuks_rain_is_made_with_it(run, monkeypatch):
    m = C.ConsensusModel()
    monkeypatch.setattr(m, 'rates', lambda r, h: [(k, OWN) for k in C.MEMBERS])
    f = m.field(run, 5, 'precip_rate', None)
    assert hits(f, rain(75), on=WELL) > hits(OWN, rain(75), on=WELL) + 0.25
    assert np.array_equal(m.field(run, 12, 'precip_rate', None), R.pooled([OWN] * 9, [C.share(k, 12) for k in C.MEMBERS], R.where([OWN] * 9, [C.share(k, 12) for k in C.MEMBERS])))
    assert np.allclose(m.field(run, 5, 'rain_agree', None), 100.0 * (OWN >= C.RAIN))        # how many of the members have rain: theirs


# ── the images a run goes on from ───────────────────────────────────────
@pytest.fixture
def apart(monkeypatch):
    """Images and runs of a test's own; the motion is not looked for (it has its own tests)."""
    d = Path(tempfile.mkdtemp(prefix='mdata-ahead-'))
    (d / 'radar').mkdir()
    monkeypatch.setattr(A, 'RADAR', d / 'radar')
    monkeypatch.setattr(A, 'KEPT', d / 'ahead')
    monkeypatch.setattr(A, '_HELD', {})
    asked = []
    monkeypatch.setattr(A, 'motion', lambda maps, at: asked.append(at) or (np.full((2, 2, 48, 53), 10, np.float32), 8))
    return asked


def test_late_images_and_gaps(apart):
    lay(-240)
    assert A.keep(T0, NOW) is None and A.kept(T0) is None                # none of the last three hours
    for m in (-45, -30, -15):
        lay(m)
    assert A.keep(T0, NOW) == LAST - timedelta(minutes=15)               # a quarter late: that one
    assert np.allclose(apart[-1], [-0.5, -0.25, 0]) and A.kept(T0)[1] == LAST - timedelta(minutes=15)
    clear(A.RADAR)
    for m in (-60, -15, 0):
        lay(m)
    assert A.keep(T0, NOW) is None                                       # no two half an hour apart: how it moves is not known


def test_a_single_cell_far_above_all_round_it_is_a_fault_of_the_scan():
    r = np.full((40, 50), 0.4, np.float32)
    r[10, 10] = 128                                                      # as seen south of Cornwall on 26 Dec 2026
    r[0, 49] = 60                                                        # (at the map's corner, by one that the radar does not see)
    r[1, 49] = np.nan
    r[25:28, 25:28] = 30                                                 # a downpour
    r[26, 26] = 60
    was = r.copy()
    out = A._no_spikes(r)
    assert out[10, 10] == pytest.approx(5.8) and out[0, 49] == pytest.approx(5.8) and np.isnan(out[1, 49])
    was[10, 10], was[0, 49] = out[10, 10], out[0, 49]
    assert np.array_equal(out, was, equal_nan=True)                      # nothing else is touched


def test_an_image_with_radars_missing_is_left_out(apart):
    half = np.where(np.arange(NX) < 210, rain(0), np.nan)
    empty = np.where(SEES, 0, np.nan)
    for bad in (half, empty):
        for m in QUARTERS:
            lay(m, bad if m in (0, -45) else None)
        assert A.keep(T0, NOW) == LAST - timedelta(minutes=15)
        assert np.allclose(apart[-1], [-1.0, -0.75, -0.25, 0])
    (A.RADAR / f'{LAST:%Y%m%dT%H%M}.bin').write_bytes(b'half a file')
    assert A.keep(T0, NOW) == LAST - timedelta(minutes=15)


def test_rain_that_comes_in_is_no_fault_of_the_first_scans(apart):
    """The radar had next to nothing at the run's own time and has plenty now: that image is whole, as all those round it say."""
    few = rain(-225, BLOBS[:3])
    for m in range(-225, 1, 15):
        lay(m, few if m <= -165 else None)
    assert A.keep(T0, NOW) == LAST and sorted(A.kept(T0)[0]) == [T0 + timedelta(hours=h) for h in range(4)] + [LAST]
    assert np.allclose(A._mm(A.kept(T0)[0][T0])[SEES], few[SEES], atol=0.15)


def test_a_radar_that_was_down_for_hours(apart):
    """Its images go to a quarter past ten and on from half past four: the hours it tells nothing of are the members' own."""
    now = T0 + timedelta(hours=8, minutes=50)
    for m in list(range(-225, -149, 15)) + list(range(225, 301, 15)):
        lay(m, rain(0) if m > 0 else None)
    assert A.keep(T0, now) == T0 + timedelta(hours=8, minutes=45)
    of, last, _, fallen = A.kept(T0)
    assert sorted(of) == [T0, T0 + timedelta(hours=1), T0 + timedelta(hours=8), last] and sorted(fallen) == [1]
    assert [h for h in range(49) if A.tells(T0, h)] == [0, 1] + list(range(4, 15))
    assert A.tells(T0, 7) == last and A.tells(T0, 8) == T0 + timedelta(hours=8)                  # an hour with no image of its own: from the newest
    assert all(A.joined(T0, h, OWN, AT) is OWN for h in (2, 3, 15))
    m = Members()
    m.uk_rate = lambda r, h: A.joined(T0, h, OWN, AT)
    assert [h for h, *_ in A.fell(T0, lambda h: m.uk_rate(T0, h))[1]] == [1] + list(range(5, 15))
    all_ = [m._total(T0, h, 'precip_total') for h in range(17)]
    assert min((b - a).min() for a, b in zip(all_, all_[1:])) > -0.02
    for h in (2, 3, 4, 15, 16):                                          # nor is any of the members' hours lost, or counted twice
        assert np.allclose(all_[h] - all_[h - 1], m.here, atol=0.02)


def test_a_dry_radar_is_left_where_it_is(apart, monkeypatch):
    monkeypatch.setattr(A, 'motion', lambda maps, at: None)
    for m in (-30, -15, 0):
        lay(m, np.where(SEES, 0, np.nan))
    assert A.keep(T0, NOW) == LAST
    f = A.joined(T0, 4, OWN, AT)
    assert (f[WELL] > 0).sum() < 0.3 * (OWN[WELL] > 0).sum()             # the members' showers are not there


def test_a_newer_image_takes_its_place_and_the_hours_gone_by_stay(apart):
    for m in QUARTERS + (-225, -165):
        lay(m)
    A.keep(T0, NOW)
    first = A.kept(T0)
    clear(A.RADAR)                                                       # (images are kept for twelve hours only)
    for m in (0, 15, 30, 45):
        lay(m)
    assert A.keep(T0, NOW + timedelta(minutes=45)) == LAST + timedelta(minutes=45)
    of, last, _, _ = A.kept(T0)
    assert sorted(of) == [T0 + timedelta(hours=h) for h in (0, 1, 3, 4)] + [LAST + timedelta(minutes=45)] and last == sorted(of)[-1]
    assert np.array_equal(of[T0], first[0][T0])
    A.prune({A.tag(T0 + timedelta(hours=3))})
    assert not list(A.KEPT.glob('*')) and A.kept(T0) is None


# ── no image, or an old one only ────────────────────────────────────────
class Members(C.ConsensusModel):
    """MWUK whose members have OWN at every hour, half a millimetre of it an hour in their totals (none in the far north)."""
    here = np.where(np.arange(NY) < 30, 0, 0.5).astype(np.float32)[:, None] * np.ones(NX, np.float32)

    def rates(self, run, h):
        return [(k, OWN) for k in C.MEMBERS[:3]]

    def _members_total(self, run, h, var):
        return h * self.here

    def _wet_bulb(self, run, h):
        return None


def test_no_usable_image_leaves_the_members_alone(apart):
    m = Members()
    alone = m.field(T0, 5, 'precip_rate', None)
    for bad in ((), (0,), (-15, 0)):                                     # none at all; one; two that do not show how the rain moves
        for k in bad:
            lay(k)
        assert A.keep(T0, NOW) is None and A.story(T0) is None and A.fell(T0, lambda h: 1 / 0) is None
        assert np.array_equal(m.field(T0, 5, 'precip_rate', None), alone)
        assert np.array_equal(m.field(T0, 9, 'precip_total', None), 9 * m.here)
    for k in (-30, -15, 0):
        (A.RADAR / f'{LAST + timedelta(minutes=k):%Y%m%dT%H%M}.bin').write_bytes(b'not a frame')
    assert A.keep(T0, NOW) is None


def test_an_old_image_only_says_less_and_reaches_less_far(apart):
    late = LAST + timedelta(hours=3, minutes=14)                         # the feed stopped three hours before the run is listed
    for m in QUARTERS:
        lay(m)
    assert A.keep(T0, late + timedelta(minutes=1)) is None               # older than that it is not looked for
    assert A.keep(T0, late) == LAST
    assert A.joined(T0, 10, OWN, AT) is OWN                              # nothing past five hours and a quarter from the image
    now, then = (hits(A.joined(T0, h, OWN, AT), OWN, on=WELL) for h in (8, 4))
    assert now > 0.5 > then                                              # and by T+8 the map is nearly the members'
    A.tell(T0, LAST)
    assert A.story(T0)['to'] == 9


# ── the running total ───────────────────────────────────────────────────
@pytest.fixture(scope='module')
def totals(run):
    m = Members()
    m.maps = {h: A.joined(run, h, OWN, AT) for h in range(11)}
    m.uk_rate = lambda r, h: m.maps[h]
    m.all = {h: m._total(run, h, 'precip_total') for h in list(range(13)) + [48, 360]}
    m.full = np.min([s for _, s, _ in A.fell(run)[1]], 0) > 0.999         # where the map is both together in every one of its hours
    yield m
    for p in A.KEPT.glob('*.fell.npz'):
        p.unlink()


def test_the_total_grows_by_what_falls_between_the_maps(run, totals):
    from mdata.carry import amount
    for h in (5, 9):
        assert totals.full.sum() > 5e3 and np.allclose((totals.all[h] - totals.all[h - 1])[totals.full], amount(totals.maps[h - 1], totals.maps[h])[totals.full], atol=0.03)
    for h in (10, 12):                                                   # past the radar by the members' own
        assert np.allclose(totals.all[h] - totals.all[h - 1], totals.here, atol=0.02)


def test_the_total_never_falls_and_all_later_hours_carry_the_change(run, totals):
    for a, b in zip(range(12), range(1, 13)):
        assert (totals.all[b] - totals.all[a]).min() > -0.02
    D = totals.all[9] - 9 * totals.here
    assert np.abs(D[totals.full]).max() > 1
    for h in (10, 12, 48, 360):
        assert np.allclose(totals.all[h] - h * totals.here, D, atol=0.02 if h < 48 else 0.05)
    assert not D[:, :38].any() and not D[:18].any()                      # nothing where it does not see
    assert np.array_equal(totals._total(run, 9, 'snow_total'), 9 * totals.here)                   # and snow is the members' own


def test_the_hours_gone_by_have_what_the_radars_scans_say(apart):
    from mdata.carry import amount
    for m in range(-225, 1, 15):                                         # every scan since the run's own time
        lay(m)
    assert A.keep(T0, NOW) == LAST and sorted(A.kept(T0)[3]) == [1, 2, 3]
    scans = [rain(m) for m in range(-225, -164, 15)]
    said = sum(w * a for w, a in zip((0.125, 0.25, 0.25, 0.25, 0.125), scans))
    m = Members()
    maps = {h: A.joined(T0, h, OWN, AT) for h in range(4)}
    m.uk_rate = lambda r, h: maps[h] if h < 4 else OWN
    one = m._total(T0, 1, 'precip_total')
    off = lambda x: np.abs(x - said)[WELL].mean()                        # noqa: E731
    assert off(one) < 0.02 and np.abs(one - said)[WELL].max() < 0.2      # (to within a frame's 8 bits)
    assert off(one) < 0.2 * off(amount(maps[0], maps[1]))                # (between two maps an hour apart it is a guess)
    before = A.kept(T0)[3][1].copy()
    clear(A.RADAR)                                                       # and they stay when the images are gone
    for k in (0, 15, 30, 45, 60, 75):
        lay(k)
    A.keep(T0, NOW + timedelta(minutes=75))
    assert sorted(A.kept(T0)[3]) == [1, 2, 3, 5] and np.array_equal(A.kept(T0)[3][1], before, equal_nan=True)      # (the fourth has scans missing)


def test_mwuk_europes_total_carries_the_same(run, totals, monkeypatch):
    g = C.GRIDS['eu']
    m = E.ConsensusEurope()
    monkeypatch.setattr(m, 'uk_rate', lambda r, h: totals.maps[h])
    monkeypatch.setattr(m, '_members_total', lambda r, h, v: np.full((g['ny'], g['nx']), 0.5 * h, np.float32))
    for h in (9, 360):
        uk, eu = E.on_wide(totals.all[h]), m._total(run, h, 'precip_total')
        ok = np.nan_to_num(E.on_wide(totals.full.astype(np.float32))) > 0.99
        assert ok.sum() > 1000 and np.allclose(uk[ok], eu[ok], atol=0.06)
        assert np.allclose(eu[np.isnan(uk)], 0.5 * h)


def test_the_members_own_total_is_kept_for_the_next_image(run, totals, monkeypatch):
    """Put together again for a newer image without the members, to within what a frame tells apart."""
    m, asked = C.ConsensusModel(), []
    monkeypatch.setattr(m, '_sum', lambda r, h, v: asked.append(h) or np.where(FROM < 3, np.nan, totals.here * h + 0.123).astype(np.float32))
    a, b = (m._members_total(run, 5, 'precip_total') for _ in range(2))
    assert asked == [5] and np.array_equal(a, b, equal_nan=True) and np.isnan(a[FROM < 3]).all() and np.nanmax(np.abs(a - 5 * totals.here - 0.123)) <= 0.0101
    m._members_total(run, 5, 'snow_total')
    m._members_total(run + timedelta(hours=3), 5, 'precip_total')        # a run without the radar: nothing is kept
    mine = f'{A.tag(run)}.uk.{m.made["precip_total"]}'                   # (totals made in another way are not taken for these)
    assert asked == [5, 5, 5] and mine in [p.name for p in A.KEPT.glob(f'{A.tag(run)}.uk.*')] and not list(A.KEPT.glob(f'{A.tag(run + timedelta(hours=3))}.*'))
    later = [A.tag(run + timedelta(hours=3 * k)) for k in (1, 2)]
    was = {p: p.read_bytes() for p in A.KEPT.glob('*.npz')}
    for k in later:
        (A.KEPT / mine.replace(A.tag(run), k)).mkdir()
        A.prune({A.tag(run), *later[:1]})
        assert (A.KEPT / mine / '5.gz').exists()                         # the newest two of the runs there are
    (A.KEPT / mine.replace(A.tag(run), later[1])).mkdir()
    A.prune({A.tag(run), *later})
    assert not (A.KEPT / mine).exists() and set(was) == set(A.KEPT.glob('*.npz'))
    A.prune({A.tag(run)})
    assert not list(A.KEPT.glob('*.uk.*'))


# ── what kind it is ─────────────────────────────────────────────────────
def test_rain_that_only_the_radar_has_takes_its_kind_from_the_air(run, monkeypatch):
    """No member has any of it: rain, sleet or snow by the wet bulb there, and never none."""
    from mdata.derived import typed_rate
    m = Members()
    tw = np.linspace(-3, 5, NX, dtype=np.float32) * np.ones((NY, 1), np.float32)
    kinds = lambda b: np.where(b > 0, (np.nan_to_num(b).astype(int) - 1) // 63, -1)              # noqa: E731
    monkeypatch.setattr(m, 'members', lambda r, v, h=None: [(k, r) for k in C.MEMBERS])
    dry = lambda mid, mrun, lead, idx: (np.zeros(idx.size, bool), np.zeros(idx.size, bool), np.full(idx.size, np.nan))   # noqa: E731
    monkeypatch.setattr(m, '_kinds', dry)
    monkeypatch.setattr(m, '_wet_bulb', lambda r, h: tw)
    b = m.field(run, 4, 'ptype', None)
    rate = m.field(run, 4, 'precip_rate', None)
    assert np.array_equal(b > 0, np.nan_to_num(rate) >= 0.05)            # the same ground as the rate's, to the cell
    k = kinds(b)
    for kind, on in ((2, tw < 0.45), (1, (tw > 0.5) & (tw < 1.1)), (0, tw > 1.15)):
        assert (k[(b > 0) & on] == kind).all() and ((b > 0) & on).any()
    monkeypatch.setattr(m, '_wet_bulb', lambda r, h: None)               # where even that is not to be had: rain
    assert (kinds(m.field(run, 4, 'ptype', None))[b > 0] == 0).all()

    def some(mid, mrun, lead, idx):                                      # snow in the members in one spot: what is near it is snow, and further off the air's
        near = (np.abs(idx // NX - 190) < 40) & (np.abs(idx % NX - 210) < 40)
        return near, np.zeros(idx.size, bool), np.where(near, 1.0, np.nan)
    monkeypatch.setattr(m, '_kinds', some)
    monkeypatch.setattr(m, '_wet_bulb', lambda r, h: np.full((NY, NX), 6.0, np.float32))
    k = kinds(m.field(run, 4, 'ptype', None))
    jj, ii = np.mgrid[:NY, :NX]
    away = np.maximum(np.abs(jj - 190), np.abs(ii - 210)) * 2.0          # km
    assert (k[(k >= 0) & (away < 80)] == 2).all() and (k[(k >= 0) & (away > 120)] == 0).all() and (k[away < 80] == 2).sum() > 100
    assert typed_rate(np.float32([[1.0]]), np.array([[5]]))[0, 0] > 126


# ── the hours about now, made again ─────────────────────────────────────
def test_every_layer_made_from_the_rate_or_the_total_is_made_again():
    from mdata.recipes import RECIPES, made_of
    for m in ('consensus', 'consensus_eu'):
        assert set(made_of(MODELS[m].variables, ('precip_rate', 'rain_chance', 'ptype'), 1)) == set(A.RATE)
        assert set(made_of(MODELS[m].variables, ('precip_total',), 1)) <= set(A.TOTAL)
    assert all(RECIPES[v][0][0] == 'precip_total' and RECIPES[v][0][1][0] == 'precip_total' for v in A.TOTAL[1:])


@pytest.fixture
def stub(monkeypatch):
    """A model of MWUK's layers in frames of one number: the rate 2, the total 10 + its hour."""
    made = []

    class Stub:
        variables = ['t2', 'precip_rate', 'ptype', 'ice_risk', 'precip_total', 'precip_6h']
        made = {'precip_rate': 7, 'ptype': 7, 'ice_risk': 7, 'precip_total': 7, 'precip_6h': 7}
        busy = None

        def field(self, run, h, var, prev):
            made.append((var, h))
            if (var, h) == self.busy:                                    # the site was at work on that one, from the image before
                put(var, h - 1, 1.0)
            return np.full((NY, NX), {'precip_rate': 2.0, 'precip_total': 10.0 + h}.get(var, 21.0), np.float32)
    s = Stub()
    for mid in ('stub', 'consensus'):
        monkeypatch.setitem(MODELS, mid, s)

    def put(var, h, x, mid='stub'):
        write_frame(job.run_dir(mid, T0, var) / f'{h}.bin', np.full((NY, NX), x, np.float32), VARIABLES[var], {})

    def whole(var, number, mid='stub'):
        write_json(job.run_dir(mid, T0, var) / 'status.json', {'made': number, 'state': 'complete'})
    s.asked, s.put, s.whole = made, put, whole
    s.see = lambda var, h, mid='stub': float(read_frame(job.run_dir(mid, T0, var) / f'{h}.bin')[0][5, 5])
    yield s
    for mid in ('stub', 'consensus'):
        shutil.rmtree(job.run_dir(mid, T0, 't2').parent, ignore_errors=True)


def test_only_what_is_there_and_made_todays_way_is_made_again(stub):
    stub.busy = 'precip_rate', 5
    for var, number in (('precip_rate', 7), ('ptype', 6), ('ice_risk', 7), ('t2', None)):
        for h in (4, 5, 6):
            stub.put(var, h, -1.0 if var == 't2' else 0.0)
        stub.whole(var, number)
    assert A.frames('stub', T0, [4, 5, 9], A.RATE) == 4                  # its rate and the ice from it at T+4 and 5: 9 is not made yet
    assert stub.asked == [('precip_rate', 4), ('precip_rate', 5), ('precip_rate', 4)]    # 4 once more; the type is of an older way: job.py's to make
    assert [round(stub.see('precip_rate', h), 1) for h in (4, 5, 6)] == [2.0, 2.0, 0.0]
    assert stub.see('ice_risk', 4) > 0 == stub.see('ice_risk', 6)


def test_every_later_total_of_the_run_is_made_again(stub, monkeypatch):
    hours = [0, 3, 6, 9, 12, 15, 21, 42, 48, 120]
    for h in hours:
        stub.put('precip_total', h, 0.0, 'consensus')
        stub.put('precip_6h', h, 40.0, 'consensus')
    for var in ('precip_total', 'precip_6h'):
        stub.whole(var, 7, 'consensus')
    monkeypatch.setattr(A, 'anew', lambda *a: (4, 9))                   # the total changes from T+4 on, by what the radar says up to T+9
    out = A._part_of('consensus', T0, [4, 5], hours)
    assert out == {'rate': 0, 'total': 8 + 3, 'of': (4, 9)}              # (6, 9, 12, 15, 21, 42, 48 and 120 of the total)
    see = {v: [round(stub.see(v, h, 'consensus')) for h in hours] for v in ('precip_total', 'precip_6h')}
    assert see['precip_total'][:2] == [0, 0] and all(abs(x - 10 - h) < 1 for x, h in zip(see['precip_total'][2:], hours[2:]))
    assert see['precip_6h'][2:] == [16, 19, 6, 40, 40, 40, 40, 40]       # those of T+6, 9 and 12 begin before the radar's last hour (T+3 and before: 0)
    monkeypatch.setattr(A, 'anew', lambda *a: None)
    stub.asked.clear()
    assert A._part_of('consensus', T0, [4, 5], hours)['total'] == 0 and not stub.asked


def test_the_totals_are_made_anew_only_where_that_changes_them(run, totals, monkeypatch, tmp_path):
    monkeypatch.setitem(MODELS, 'consensus', totals)
    monkeypatch.setattr(A, 'STAMP', tmp_path / 'radar_start.json')
    for p in A.KEPT.glob('*.fell.npz'):
        p.unlink()
    d = job.run_dir('consensus', run, 'precip_total')
    if d.exists():
        shutil.rmtree(d)
    assert A.anew(run) is None and A.fell(run) is None                   # none made yet: they will be, with it
    write_json(d / 'status.json', {'state': 'complete'})
    assert A.anew(run) == (1, 9) and A.fell(run)[0] == LAST              # made without the radar: all of them
    assert A.anew(run) == (1, 9)                                         # the call was ended before it told of them: all of them again,
    A.tell(run, LAST - timedelta(minutes=30))
    assert A.anew(run) == (1, 9)                                         # whatever they had before
    A.tell(run, LAST)
    assert A.anew(run) is None                                           # it says the same: left
    was = totals.maps
    try:
        totals.maps = {**was, 6: was[6] + 3}
        assert A.anew(run) == (6, 9)                                     # from the first hour that it changes
        totals.maps = {**totals.maps, 8: was[8] + np.where(FROM < 5, 3, 0)}
        assert A.anew(run) is None                                       # a few cells: not worth a hundred frames
    finally:
        totals.maps = was


@pytest.fixture
def site(apart, monkeypatch):
    """The catalogue, and what `again` starts written down instead of done."""
    monkeypatch.setattr(A, 'STAMP', A.KEPT.parent / 'radar_start.json')
    before = T0 - timedelta(hours=3)
    write_json(A.DATA / 'catalog.json', {'models': [{'id': 'consensus', 'runs': [{'run': r.isoformat(), 'steps': list(range(0, 49)) + [51]} for r in (T0, before)] + [{'run': 'x'}]}]})
    ran = []

    def child(*args):
        ran.append((args, (A.story(datetime.fromisoformat(args[1])) or {}).get('at')))
        return {'rate': 6, 'total': 40, 'of': [1, 9]}
    monkeypatch.setattr(A, '_child', child)
    monkeypatch.setattr(A, '_whole', lambda *a: True)
    return ran


def test_a_run_goes_on_from_a_newer_image(site):
    for m in QUARTERS:
        lay(m)
    A.keep(T0, NOW)
    A.tell(T0, LAST)
    lay(15)                                                              # every image counts for the newest run (28 Dec 2026; until then one of half an hour)
    done, failed = A.again(NOW + timedelta(minutes=15))
    assert not failed and len(done) == 1 and 'the radar of 13:00 for that of 12:45' in done[0] and [a[0::2][:2] for a, _ in site] == [('consensus', list(range(4, 10))), ('consensus_eu', list(range(4, 10)))]
    site.clear()
    assert 'has that of 13:00' in A.again(NOW + timedelta(minutes=20))[0][0] and not site
    lay(30)
    lay(60)
    done, failed = A.again(NOW + timedelta(minutes=60))
    assert not failed and len(done) == 1 and '13:00' in done[0] and '13:45' in done[0]
    at, was, hours, steps = (LAST + timedelta(hours=1)).isoformat(), (LAST + timedelta(minutes=15)).isoformat(), list(range(5, 11)), list(range(0, 49)) + [51]
    assert site == [(('consensus', T0.isoformat(), hours, steps), was), (('consensus_eu', T0.isoformat(), hours, steps, [1, 9]), was)]
    layers = ['precip_rate', 'rain_chance', 'ptype', 'ice_risk', 'precip_total', 'precip_3h', 'precip_6h', 'precip_12h', 'precip_24h', 'precip_48h', 'precip_72h']
    assert json.loads((A.KEPT.parent / 'radar_start.json').read_text()) == {m: {'20261226T0900Z': {'at': at, 'to': 10, 'vars': layers}} for m in A.OF}   # told of last
    site.clear()                                                         # listed while no image came in: from the first there is
    A.STAMP.unlink()
    clear(A.KEPT)
    assert 'T+0 to T+10' in A.again(NOW + timedelta(minutes=60))[0][0] and len(site) == 2 and site[0][1] is None


def test_nothing_newer_touches_nothing(site, monkeypatch):
    assert A.again(NOW) == (['no image of the radar in the last 3 hours'], []) and not A.STAMP.exists()
    for m in QUARTERS:
        lay(m)
    A.keep(T0, NOW)
    A.tell(T0, LAST)
    was = {p: p.stat().st_mtime_ns for p in A.KEPT.parent.rglob('*') if p.is_file()}
    monkeypatch.setattr(A, 'look', lambda *a: 1 / 0)
    assert A.again(NOW + timedelta(minutes=10))[1] == [] and A.main([]) in (0, 1) and not site
    assert {p: p.stat().st_mtime_ns for p in A.KEPT.parent.rglob('*') if p.is_file()} == was


def test_the_run_on_show_is_looked_after_until_the_newest_is_whole(site, monkeypatch):
    for m in QUARTERS:
        lay(m)
    A.keep(T0, NOW)
    A.tell(T0, LAST)
    monkeypatch.setattr(A, '_whole', lambda *a: False)
    done, failed = A.again(NOW + timedelta(minutes=10))
    assert not failed and len(done) == 2 and [a[1] for a, _ in site] == [(T0 - timedelta(hours=3)).isoformat()] * 2
    assert A.story(T0 - timedelta(hours=3))['to'] == 12 and A.story(T0)['to'] == 9


def test_whole_when_the_layers_people_look_at_first_are(stub):
    from mdata.common import frames_root, grid_of
    for mid in A.OF:
        for var in A.SHOWN:
            assert not A._whole(T0)
            write_json(frames_root(grid_of(mid)) / mid / A.tag(T0) / var / 'status.json', {'state': 'complete'})
    assert A._whole(T0)
    shutil.rmtree(frames_root('eu') / 'consensus_eu' / A.tag(T0))


def test_a_part_that_fails_is_not_told_of(site, monkeypatch, capsys):
    for m in QUARTERS:
        lay(m)

    def broken(*args):
        raise RuntimeError('out of memory')
    monkeypatch.setattr(A, '_child', broken)
    done, failed = A.again(NOW)
    assert not A.STAMP.exists() and len(failed) == 1 and 'out of memory' in failed[0]
    monkeypatch.setattr(A, 'again', lambda: (done, failed))
    assert A.main([]) == 1 and 'out of memory' in capsys.readouterr().err
    monkeypatch.setattr(A, 'again', lambda: (['all well'], []))
    assert A.main([]) == 0


def test_ended_from_outside_it_goes_as_any_that_fails(monkeypatch):
    """The site ends a call that takes too long: the parent leaves by an exception, on which subprocess.run ends the part it waits for."""
    import signal
    was = signal.getsignal(signal.SIGTERM)
    monkeypatch.setattr(A, 'again', lambda: signal.raise_signal(signal.SIGTERM))
    try:
        with pytest.raises(SystemExit) as e:
            A.main([])
    finally:
        signal.signal(signal.SIGTERM, was)
    assert e.value.code == 1


def test_a_part_in_a_process_of_its_grid(monkeypatch):
    seen = {}

    class Done:
        returncode, stdout, stderr = 0, 'a word on the way\n{"rate": 1, "total": 2, "of": [4, 9]}\n', ''

    def run(args, **k):
        seen.update(args=args[1:], grid=k['env']['MDATA_GRID'])
        return Done()
    monkeypatch.setattr(A.subprocess, 'run', run)
    assert A._child('consensus_eu', T0.isoformat(), [4], [4, 5], [4, 9]) == {'rate': 1, 'total': 2, 'of': [4, 9]}
    assert seen['grid'] == 'eu' and seen['args'][:2] == ['-m', 'mdata.ahead']
    asked = []
    monkeypatch.setattr(A, '_part_of', lambda *a: asked.append(a) or {})
    assert A.main(seen['args'][2:]) == 0 and asked == [('consensus_eu', T0, [4], [4, 5], [4, 9])]
    Done.returncode, Done.stderr = 1, 'no room'
    with pytest.raises(RuntimeError, match='no room'):
        A._child('consensus', T0.isoformat(), [4], [4, 5])


# ── MWUK SHORT ──────────────────────────────────────────────────────────
class Two(M.MixModel):
    """MWUK SHORT of two models with the same showers, elsewhere than the radar's, and half a millimetre an hour in their own totals."""
    air = 6.0

    def at(self, run, h):
        return (run, h), (run - timedelta(hours=3), h + 3)

    def steps(self, run):
        return list(range(49)) + [51, 54]

    def _frame(self, src, srun, var, lead):
        if var not in ('precip_rate', 'snow_rate', 't2'):
            raise FileNotFoundError(var)
        return {'precip_rate': OWN, 'snow_rate': 0 * OWN}.get(var, np.full(OWN.shape, self.air, np.float32))

    def _about(self, i_run, var, lead):
        return self._frame('icon', i_run, var, lead)

    def amount(self, run, h, prev_h, var):
        return np.full(OWN.shape, 0.5 * (h - prev_h) if prev_h is not None else 0, np.float32)


@pytest.fixture(scope='module')
def short(run):
    """MWUK SHORT's run of the same time, listed half an hour after MWUK's, from an image half an hour newer."""
    for m in (15, 30):
        lay(m)
    assert A.keep(T0, NOW + timedelta(minutes=30), A.SHORT) == LAST + timedelta(minutes=30)
    yield Two()
    for p in A.KEPT.glob('*.mix.*'):
        shutil.rmtree(p) if p.is_dir() else p.unlink()


def test_mwuk_short_has_an_image_and_a_say_of_its_own(run, short):
    """The two have runs of the same times: what is kept for the one is never taken for the other's, or thrown away with it."""
    assert A.kept(T0)[1] == LAST and A.kept(T0, A.SHORT)[1] == LAST + timedelta(minutes=30)
    A.prune({A.tag(T0)})
    A.prune({A.tag(T0 + timedelta(hours=1)), A.tag(T0)}, A.SHORT)
    assert A.kept(T0) and A.kept(T0, A.SHORT)
    files = set(A.KEPT.glob('*'))
    A.prune({A.tag(T0), 'x'})
    assert set(A.KEPT.glob('*')) == files
    a, b = A.joined(T0, 5, OWN, AT), A.joined(T0, 5, OWN, AT, A.SHORT)
    assert hits(b, rain(75), on=WELL) > hits(a, rain(75), on=WELL) > hits(OWN, rain(75), on=WELL) + 0.25


def test_mwuk_shorts_rain_and_all_of_its_parts_are_made_with_it(short):
    none = Two()
    for h in (2, 5, 7):
        p, r, s = (short.field(T0, h, v, None) for v in ('precip_rate', 'rain_rate', 'snow_rate'))
        assert np.allclose(p, r + s, atol=1e-4) and hits(p, rain(60 * h - 225), on=WELL) > hits(OWN, rain(60 * h - 225), on=WELL) + 0.05
        assert (s[(OWN == 0) & (p > 0) & (np.arange(NY)[:, None] > 40)] < 1e-3).all()                      # at 6 degrees none of it is snow
    out = short.field(T0, 12, 'precip_rate', None)                       # past the radar's hours the two models' alone
    assert np.array_equal(out, M.rain(OWN, OWN, 0.75), equal_nan=True)
    assert np.array_equal(none.field(T0 + timedelta(hours=1), 4, 'precip_rate', None), M.rain(OWN, OWN, 0.75), equal_nan=True)     # and a run with no image


def test_snow_that_only_the_radar_has(short, monkeypatch):
    """What the models have none of within 30 km is snow or rain by the air there; nearer, it is what theirs is."""
    cold = Two()
    cold.air = -1.0
    p, s = (cold.field(T0, 5, v, None) for v in ('precip_rate', 'snow_rate'))
    from scipy import ndimage
    away = ndimage.distance_transform_edt(OWN <= 0) * 2.0
    far, near = (p > 0.1) & (away > 32), (p > 0.1) & (away < 28)
    assert far.sum() > 50 and near.sum() > 1000
    assert np.allclose(s[far], p[far]) and not s[near].any()             # (the models' is all rain)
    monkeypatch.setattr(cold, '_wet_bulb', lambda r, h: None)            # no temperature at all: as rain
    assert not cold.field(T0, 5, 'snow_rate', None)[far].any()


def test_mwuk_shorts_total_carries_what_the_radar_changes(short):
    """As the job adds it up and as it is made again for a newer image: the same, growing by what falls between the maps."""
    from mdata.carry import amount
    steps, own, job_s, again = short.steps(T0), 0, {}, Two()
    for i, h in enumerate(steps[:14]):                                   # (mdata/job.py: the amounts of its steps, one after another)
        a, _ = short.field(T0, h, 'precip_total', steps[i - 1] if i else None)
        own = own + a
        job_s[h] = short.total(T0, h, own)
    maps = {h: short.uk_rate(T0, h) for h in (8, 9)}
    part = np.stack([s for _, s, _ in A.fell(T0, of=A.SHORT)[1]])
    full, none = part.min(0) > 0.999, part.max(0) == 0
    assert full.sum() > 5e3 and np.allclose((job_s[9] - job_s[8])[full], amount(maps[8], maps[9])[full], atol=0.03)
    change = job_s[9] - 4.5
    assert np.abs(change[full]).max() > 1 and none.sum() > 5e3 and np.allclose(change[none], 0, atol=1e-3)       # the radar's image never came there
    for h in (10, 11, 12):                                               # from the last hour with the radar on by their own amounts
        assert np.allclose(job_s[h] - job_s[h - 1], 0.5, atol=0.02)
    for h in (3, 9, 12):
        assert np.allclose(again.total(T0, h), job_s[h], atol=0.03)
    assert np.allclose(again.total(T0, 51) - again.total(T0, 12), 19.5, atol=0.1)
    step = [again.falls(T0, h, h - 1, 'precip_step') for h in range(1, 13)]                              # a place's amounts are the same (mdata/point.py)
    assert np.allclose(np.sum(step, 0), job_s[12], atol=0.1) and np.allclose(again.falls(T0, 5, 4, 'snow_step'), 0.5)
    assert Two().total(T0 + timedelta(hours=1), 5).max() == 2.5          # no image, no change


def test_every_layer_of_mwuk_shorts_rain_is_made_again():
    from mdata.recipes import made_of
    for m in (A.SHORT.uk, A.SHORT.eu):
        rate = set(made_of(MODELS[m].variables, M.RAIN | {'ptype', 'wx'}, 1))
        assert rate == set(A.SHORT.rate) and [A.SHORT.rate.index(v) for v in ('precip_rate', 'snow_rate', 'ptype')] == [0, 1, 3]    # each after what it is made from
        assert set(made_of(MODELS[m].variables, {'precip_total'}, 1)) == set(A.TOTAL)


def test_the_kind_and_the_symbol_are_made_from_the_new_frames(stub, monkeypatch):
    monkeypatch.setitem(MODELS, 'mix', stub)
    monkeypatch.setattr(type(stub), 'variables', ['t2', 'precip_rate', 'snow_rate', 'tcc', 'ptype', 'wx'])
    monkeypatch.setattr(type(stub), 'made', {k: 7 for k in ('precip_rate', 'snow_rate', 'ptype', 'wx')})
    try:
        for var, x in (('t2', 5), ('tcc', 90), ('precip_rate', 0), ('snow_rate', 0), ('ptype', 0), ('wx', 1)):
            stub.put(var, 4, x, 'mix')
            stub.whole(var, 7, 'mix')
        assert A.frames('mix', T0, [4], A.SHORT.rate) == 4
        assert stub.see('precip_rate', 4, 'mix') == pytest.approx(2, abs=0.05) and stub.see('wx', 4, 'mix') > 1
        of = {v: np.full((1, 1), x, np.float32) for v, x in (('precip_rate', 2.0), ('snow_rate', 2.0), ('t2', 5.0))}
        assert stub.see('ptype', 4, 'mix') == pytest.approx(float(precip_type(of)[0, 0]), abs=1)                 # all of it snow, as the new frames have it
        assert ('ptype', 4) not in stub.asked and ('wx', 4) not in stub.asked
        stub.put('snow_rate', 4, 0.0, 'mix')
        assert A.frames('mix', T0, [5], A.SHORT.rate) == 0
    finally:
        shutil.rmtree(job.run_dir('mix', T0, 't2').parent, ignore_errors=True)


def test_a_new_run_of_mwuk_short_begins_from_the_radar(apart, monkeypatch):
    monkeypatch.setattr(A, 'STAMP', A.KEPT.parent / 'radar_start.json')
    for m in QUARTERS:
        lay(m)
    runs = [{'run': (T0 + timedelta(hours=k)).isoformat(), 'steps': list(range(13))} for k in (0, -1, -2, -3)]
    d = job.run_dir('mix', T0 - timedelta(hours=1), 'precip_rate')
    write_json(d / 'status.json', {'state': 'running'})                  # that one is being made without it: `again` sees to it
    try:
        A.begin(runs, NOW)
        at = LAST.isoformat()
        assert {k: v['at'] for k, v in A.stamps()['mix'].items()} == {A.tag(T0): at, A.tag(T0 - timedelta(hours=2)): at}
        assert A.story(T0, 'mix')['to'] == 9 and A.story(T0) is None and A.kept(T0) is None
        was = A.STAMP.stat().st_mtime_ns
        A.begin(runs, NOW + timedelta(minutes=45))                       # nor is one that has begun touched again
        assert A.STAMP.stat().st_mtime_ns == was and A.kept(T0, A.SHORT)[1] == LAST
        A.begin([{'run': (T0 - timedelta(hours=8)).isoformat(), 'steps': [0]}], NOW)
        assert len(A.stamps()['mix']) == 2 and not list(A.KEPT.glob('*'))           # nine hours old; and the runs no longer listed are gone
    finally:
        shutil.rmtree(d.parent, ignore_errors=True)


def test_the_runs_that_people_look_at(monkeypatch):
    """Model Data opens MWUK SHORT's newest run that goes far enough, the radar goes on with its newest of all."""
    steps = lambda n: list(range(n + 1))                                 # noqa: E731
    at = lambda k: T0 + timedelta(hours=k)                               # noqa: E731
    cat = {'models': [{'id': 'mix', 'runs': [{'run': at(k).isoformat(), 'steps': steps(54 if k % 3 == 0 else 12)} for k in (2, 1, 0, -1, -2, -3)]},
                      {'id': 'consensus', 'runs': [{'run': at(k).isoformat(), 'steps': steps(120)} for k in (0, -3)]}, {'id': 'gfs', 'runs': []}]}
    see = lambda: [(of.uk, round(A._hours(run, T0)), wide, newer == A.SOON) for of, run, _, wide, newer in A._shown(cat)]          # noqa: E731
    monkeypatch.setattr(A, '_whole', lambda *a: True)
    assert see() == [('mix', 2, False, True), ('consensus', 0, True, True), ('mix', 0, True, False)]        # (the last: does every image count for it?)
    monkeypatch.setattr(A, '_whole', lambda run, maps, layers: run != at(2))                               # the newest is still being made: the one before is on show
    assert see() == [('mix', 2, False, True), ('mix', 1, False, True), ('consensus', 0, True, True), ('mix', 0, True, False)]
    monkeypatch.setattr(A, '_whole', lambda *a: False)
    assert [x[:2] for x in see()] == [('mix', 2), ('mix', 1), ('consensus', 0), ('consensus', -3), ('mix', 0), ('mix', -3)]
    cat['models'][0]['runs'] = cat['models'][0]['runs'][2:]
    monkeypatch.setattr(A, '_whole', lambda *a: True)
    assert see() == [('mix', 0, True, True), ('consensus', 0, True, True)]                                 # the newest is both
    assert A._shown({'models': []}) == []


def test_mwuk_shorts_runs_go_on_from_a_newer_image(site, monkeypatch):
    cat = json.loads((A.DATA / 'catalog.json').read_text())
    runs = [{'run': (T0 + timedelta(hours=k)).isoformat(), 'steps': list(range(n + 1))} for k, n in ((1, 12), (0, 54))]
    write_json(A.DATA / 'catalog.json', {'models': cat['models'] + [{'id': 'mix', 'runs': runs}]})
    for m in QUARTERS:
        lay(m)
    A.keep(T0, NOW)
    A.tell(T0, LAST)
    for r in (T0, T0 + timedelta(hours=1)):
        A.keep(r, NOW, A.SHORT)
        A.tell(r, LAST, A.SHORT)
    asked = lambda: [(a[0], a[1][11:13]) for a, _ in site]                # noqa: E731
    lay(15)                                                              # every image counts for the newest run of each: the Radar page and the places' go on with them
    done, failed = A.again(NOW + timedelta(minutes=15))
    assert not failed and all('the radar of 13:00 for that of 12:45' in d for d in done[:2]) and 'has that of 12:45' in done[2]
    assert asked() == [('mix', '10'), ('consensus', '09'), ('consensus_eu', '09')]
    site.clear()
    lay(30)
    done, failed = A.again(NOW + timedelta(minutes=30))
    assert not failed and [d.split(':')[0] for d in done] == ['SHORT 26 10Z', '26 09Z', 'SHORT 26 09Z']
    assert asked() == [('mix', '10'), ('consensus', '09'), ('consensus_eu', '09'), ('mix', '09'), ('mix_eu', '09')]    # an hourly run has no map of Europe
    at = (LAST + timedelta(minutes=30)).isoformat()
    assert {m: [v['at'] for v in A.stamps()[m].values()] for m in ('consensus', 'mix')} == {'consensus': [at], 'mix': [at, at]}
    assert A.story(T0, 'mix')['vars'][:4] == ['precip_rate', 'snow_rate', 'rain_rate', 'ptype'] and A.kept(T0, A.SHORT)[1] == LAST + timedelta(minutes=30)
    site.clear()
    lay(60)
    monkeypatch.setattr(A, 'TURN_S', -1)                                 # one that takes long leaves the others to the next
    said = lambda: [d.split(': ')[1][:13] for d in A.again(NOW + timedelta(minutes=60))[0]]                # noqa: E731
    assert said() == ['the radar of ', 'the next time', 'the next time'] and asked() == [('mix', '10')]
    monkeypatch.setattr(A, 'TURN_S', 60)
    assert said() == ['has that of 1', 'the radar of ', 'the radar of '] and len(asked()) == 5
