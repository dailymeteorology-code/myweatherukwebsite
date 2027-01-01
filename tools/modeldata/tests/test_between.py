"""The radar's pictures between its images (mdata/between.py): python -m pytest tools/modeldata/tests/test_between.py

28 Dec 2026, the user: "also auto generate frames for missing 5 min frames between the 15 min uploads". Made-up rain that moves as it
is told to: the pictures between must have it where it was then, as heavy and as wide as in the images, and say what they are made from.
"""
import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pytest

os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp(prefix='mdata-test-'))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mdata import between as B                                           # noqa: E402
from mdata.common import NX, NY, read_frame, write_frame                 # noqa: E402

T0 = datetime(2026, 12, 28, 16, 0, tzinfo=timezone.utc)
MIN = timedelta(minutes=1)
RNG = np.random.default_rng(5)
SHOWERS = [(RNG.uniform(300, 1600), RNG.uniform(300, 1700), RNG.uniform(6, 22), RNG.uniform(1, 9)) for _ in range(70)]
MOVE = (20, 64)                                                          # km/h south and east


def rain(t):
    r = np.zeros((NY * 2, NX * 2), np.float32)
    h = (t - T0).total_seconds() / 3600
    for y, x, s, top in SHOWERS:
        cy, cx = y + MOVE[0] * h, x + MOVE[1] * h
        j0, j1, i0, i1 = (int(np.clip(v, 0, m)) for v, m in ((cy - 70, NY * 2), (cy + 71, NY * 2), (cx - 70, NX * 2), (cx + 71, NX * 2)))
        jj, ii = np.mgrid[j0:j1, i0:i1]
        r[j0:j1, i0:i1] = np.maximum(r[j0:j1, i0:i1], top * np.exp(-((jj - cy) ** 2 + (ii - cx) ** 2) / (2 * s * s)))
    return np.where(r > 0.06, r, 0).astype(np.float32)


def image(t, final=True):
    """One of the radar's images on the disk as the live lane leaves it: snow in the north, rain elsewhere."""
    r = rain(t)
    write_frame(B.LIVE / 'radar' / f'{B._stamp(t)}.bin', r, B.RATE_ENC, {'product': 'radar', 'k': 0.5, 'valid': t.isoformat()})
    top = r.reshape(NY, 2, NX, 2).max(axis=(1, 3))
    code = np.where(top >= 0.05, np.where(np.arange(NY)[:, None] < 300, 5, 1), 0).astype(np.float32)
    write_frame(B.LIVE / 'now_ptype' / f'{B._stamp(t)}.bin', code, B.NOW['now_ptype'][2], {'product': 'now_ptype', 'k': 1, **({} if final else {'type_from': 'ukv'})})


@pytest.fixture()
def live(tmp_path, monkeypatch):
    monkeypatch.setattr(B, 'LIVE', tmp_path / 'live')
    return tmp_path / 'live'


def test_a_name_tells_its_images():
    t = T0 + 20 * MIN
    assert B.name_of(t, T0 + 15 * MIN, T0 + 30 * MIN) == '20261228T1620-5-10'
    assert B.images_of('20261228T1620-5-10') == (t, T0 + 15 * MIN, T0 + 30 * MIN)
    assert B.name_of(t, T0 + 15 * MIN) == '20261228T1620-5' and B.images_of('20261228T1620-5') == (t, T0 + 15 * MIN, None)
    assert B.images_of('20261228T1620') is None and B.images_of('index') is None


def test_which_times_are_wanted():
    at = lambda *m: [T0 + k * MIN for k in m]                            # noqa: E731
    # between two images, and on from the newest as time goes
    assert B.wanted(at(0, 15), T0 + 22 * MIN) == [(*at(15), None, at(20)), (*at(0, 15), at(5, 10))]
    assert B.wanted(at(0), T0 + 7 * MIN) == [(*at(0), None, at(5))]
    assert B.wanted(at(0), T0 + 4 * MIN) == []
    assert B.wanted(at(0), T0 + 25 * MIN) == [(*at(0), None, at(5, 10, 15, 20))]
    # an image that never came: the pictures go on over its time; too wide a gap says too little
    assert B.wanted(at(0, 30), T0 + 30 * MIN) == [(*at(0, 30), at(5, 10, 15, 20, 25))]
    assert B.wanted(at(0, 60), T0 + 60 * MIN) == []
    # the radar has stopped: nothing is carried on from its last image
    assert B.wanted(at(0), T0 + 40 * MIN) == [] and B.wanted([], T0) == []


def test_a_map_gets_the_images_own_rates():
    a, b = rain(T0), rain(T0 + 60 * MIN)                                 # an hour apart, so that hardly any of it lies over itself
    m = (a + b) / 2
    r = B.own_rates(m, (a, b), (0.5, 0.5))
    assert (m > 0).sum() > 1.4 * (a > 0).sum() and m.max() < 0.8 * a.max()      # the mean is wetter and weaker
    for c in (0.1, 1, 4):
        assert (r >= c).sum() == pytest.approx(((a >= c).sum() + (b >= c).sum()) / 2, rel=0.03)
    assert r.max() == pytest.approx((a.max() + b.max()) / 2, rel=0.01) and not (r[m == 0] > 0).any()
    dry = np.zeros_like(a)
    assert not B.own_rates(dry, (dry, dry), (0.5, 0.5)).any()


def test_the_pictures_between_and_after(live):
    for m in (0, 15):
        image(T0 + m * MIN)
    now = T0 + 21 * MIN
    assert B.update(now).startswith('3 pictures')
    assert B.listed() == ['20261228T1605-5-10', '20261228T1610-10-5', '20261228T1620-5']
    for n in B.listed():
        t, a, b = B.images_of(n)
        r, head = read_frame(live / 'radar_mid' / f'{n}.bin')
        assert head['made'] is True and head['of'] == [x.isoformat() for x in (a, b) if x] and head['valid'] == t.isoformat()
        true = rain(t)
        ok = np.isfinite(r)
        both, either = ((r >= 1) & (true >= 1) & ok).sum(), (((r >= 1) | (true >= 1)) & ok).sum()
        assert both / either > 0.85                                      # where it was then (standing still: about .5 after five minutes)
        assert (r[ok] >= 0.1).sum() == pytest.approx((true[ok] >= 0.1).sum(), rel=0.04)
        kind, _ = read_frame(live / 'now_ptype_mid' / f'{n}.bin')
        kind = np.rint(np.nan_to_num(kind))
        assert set(np.unique(kind)) == {0, 1, 5}
        assert (kind[:290] != 1).all() and (kind[310:] != 5).all()       # snow in the north, rain in the south
        typed, h = read_frame(live / 'radar_type_mid' / f'{n}.bin')
        assert h['rate_hi'] == B.RT_HI
        assert ((typed > 0) == (np.nan_to_num(r) >= 0.05))[ok].mean() > 0.9999      # the same rain in each of the layers
    assert B.update(now).startswith('0 pictures')                        # none is made twice
    f = live / 'now_ptype' / f'{B._stamp(T0 + 15 * MIN)}.bin'
    later = f.stat().st_mtime + 60
    os.utime(f, (later, later))                                          # its kinds told again (a report of snow): so are those of the pictures made from it
    assert B.update(now).startswith('3 pictures')


def test_the_next_image_replaces_what_was_carried_on(live, monkeypatch):
    image(T0)
    B.update(T0 + 6 * MIN)
    assert B.listed() == ['20261228T1605-5']
    image(T0 + 15 * MIN, final=False)                                    # in, but its kind is not told yet: what there is stays
    B.update(T0 + 21 * MIN)
    assert B.listed() == ['20261228T1605-5']
    image(T0 + 15 * MIN)
    B.update(T0 + 21 * MIN)
    assert B.listed() == ['20261228T1605-5-10', '20261228T1610-10-5', '20261228T1620-5']
    assert (live / 'radar_mid' / '20261228T1605-5.bin').exists()         # off the list, but a page may still ask for it
    monkeypatch.setattr(B, 'OLD_S', -1)
    B.update(T0 + 50 * MIN)                                              # the radar has stopped
    assert B.listed() == ['20261228T1605-5-10', '20261228T1610-10-5']
    assert sorted(f.stem for f in (live / 'radar_mid').glob('*.bin')) == B.listed()
    B.tidy([T0 + 13 * 60 * MIN], T0 + 13 * 60 * MIN)                     # twelve hours on
    assert B.listed() == []
