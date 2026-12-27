"""The radar composite's false squares (nova/hyper/echoes.py): the list, what an image gets in their place, and how they are found.

    python -m pytest tools/tcm-nova/tests/test_echoes.py -q
"""
import io
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from nova.hyper import echoes as E  # noqa: E402

CORNER = dict(UL_lon=-17.973932221553792, UL_lat=62.92071695962483)          # as every composite of 2026 gives it
PROJ = '+proj=tmerc +lat_0=49 +lon_0=-2 +k=0.999601 +x_0=400000 +y_0=-100000 +ellps=airy +units=m'
NX, NY = 1725, 2175
XS, YS = -404997 + 500 + 1000. * np.arange(NX), 1549999 - 500 - 1000. * np.arange(NY)


def test_the_list_is_the_composites_own_and_small():
    L = json.loads(E.FILE.read_text())
    n = sum(len(c) for c in L['rows'].values())
    assert L['grid'] == [NX, NY, -404.5, 1549.5] == E.grid_of(XS, YS)
    assert n == L['squares'] and 500 < n < 4000                               # of 1.17 million the radars see
    assert L['months'] >= 12 and E.made() == L['made']


def test_every_listed_square_is_filled_from_true_ones_next_to_it():
    _, j, i, nj, ni, w = E.listed()
    listed = set(zip(j.tolist(), i.tolist()))
    assert ((w > 0).sum(1) >= 6).all()
    used = w > 0
    assert not any((a, b) in listed for a, b in zip(nj[used].tolist(), ni[used].tolist()))
    assert np.hypot(nj - j[:, None], ni - i[:, None])[used].max() <= E.NEAR


def test_an_image_loses_its_false_rain_and_nothing_else():
    _, j, i, nj, ni, _ = E.listed()
    rng = np.random.default_rng(1)
    rate = rng.gamma(0.5, 2, (NY, NX)).astype(np.float32)
    rate[j, i] *= 9
    rate[:300] = np.nan                                                        # out of the radars' sight
    was = rate.copy()
    out = E.clean(rate, XS, YS)
    bad = np.zeros(rate.shape, bool)
    bad[j, i] = True
    np.testing.assert_array_equal(out[~bad], was[~bad])
    assert (np.isnan(out) == np.isnan(was)).all()
    assert out[j[0], i[0]] == pytest.approx(out[j[0], i[0]]) and np.nanmean(out[bad]) < 0.2 * np.nanmean(was[bad])
    seen = np.isfinite(was[j, i])
    lo, hi = np.nanmin(was[nj, ni], axis=1), np.nanmax(was[nj, ni], axis=1)
    assert ((out[j, i] >= lo - 1e-4) & (out[j, i] <= hi + 1e-4))[seen].all()     # what falls next to it, no more and no less


def test_a_square_with_nothing_to_go_by_is_left_as_it_is():
    _, j, i, nj, ni, _ = E.listed()
    rate = np.ones((NY, NX), np.float32)
    rate[nj[0], ni[0]] = np.nan
    rate[j[0], i[0]] = 7
    assert E.clean(rate, XS, YS)[j[0], i[0]] == 7


def test_a_composite_on_another_grid_is_not_touched():
    rate = np.random.default_rng(2).random((NY, NX)).astype(np.float32)
    was = rate.copy()
    np.testing.assert_array_equal(E.clean(rate, XS + 1000, YS), was)
    np.testing.assert_array_equal(E.clean(rate[:, :-1], XS[:-1], YS), was[:, :-1])


def test_every_reader_of_the_radar_gets_the_cleaned_image(monkeypatch):
    h5py = pytest.importorskip('h5py')
    from nova.hyper import obs
    _, j, i, *_ = E.listed()
    d = np.full((NY, NX), 100, np.uint16)                                      # 1 mm/h everywhere
    d[j, i] = 4000
    d[:, :50] = 65535
    d[0:200, 60:80] = 0
    buf = io.BytesIO()
    with h5py.File(buf, 'w') as f:
        f.create_group('where').attrs.update(dict(CORNER, xsize=NX, ysize=NY, xscale=1000., yscale=1000., projdef=np.bytes_(PROJ)))
        g = f.create_group('dataset1/data1')
        g.create_dataset('data', data=d, compression='gzip')
        g.create_group('what').attrs.update(gain=0.01, offset=0., nodata=65535., undetect=0.)
    monkeypatch.setattr(obs, 'get', lambda *a, **k: buf.getvalue())
    t = datetime(2026, 12, 26, 12, tzinfo=timezone.utc)
    R, raw = obs.read_radar(t), obs.read_radar(t, as_it_is=True)
    assert R['rate'][j, i] == pytest.approx(1, abs=1e-5) and raw['rate'][j, i] == pytest.approx(40, abs=1e-3)
    assert np.isnan(R['rate'][:, :50]).all() and (R['rate'][0:200, 60:80] == 0).all()


# ── how they are found ────────────────────────────────────────────
def year(n=12, size=130):
    """The mean rain of n months over a country with a mountain, one echo of four squares, one that came for a season, and
    a patch the radar does not see."""
    rng = np.random.default_rng(3)
    y, x = np.mgrid[0:size, 0:size].astype(np.float32)
    hill = 1 + 1.5 * np.exp(-((y - 35) ** 2 + (x - 35) ** 2) / (2 * 4.5 ** 2))      # two and a half times the rain on top
    out = []
    for m in range(n):
        a = (0.12 + 0.05 * np.sin(m + x / 40)) * hill * rng.normal(1, 0.06, (size, size))
        a[90:92, 30:32] *= 4
        a[90, 32] *= 1.8                                                       # its edge
        a[60:63, 95:98] *= 0.1
        if m < n // 3:
            a[100, 100] *= 9
        out.append(a.astype(np.float32))
    return out


def test_echoes_are_found_and_mountains_are_not():
    months = year()
    cover = np.ones(months[0].shape, bool)
    cover[:, :5] = False
    much, little = E.find_in(months, cover)
    assert much[90:92, 30:32].all() and much[90, 32]                          # with the square at its edge
    assert little[60:63, 95:98].all()
    assert not much[20:50, 20:50].any()                                       # more rain on a mountain is true
    assert not much[100, 100]                                                 # there for four months of twelve
    assert much.sum() <= 6 and little.sum() <= 10


def test_the_list_is_written_as_it_is_read(tmp_path):
    for m, a in enumerate(year()):
        n = np.full(a.shape, 260, np.uint16)
        np.savez_compressed(tmp_path / f'block{m:02d}.npz', n=n, cap=a * n, grid=[130, 130, 0.5, 129.5])
    f = tmp_path / 'echoes.json'
    got = E.find(tmp_path, f)
    L = json.loads(f.read_text())
    assert L['grid'] == [130, 130, 0.5, 129.5] and L['squares'] == got['squares'] == sum(len(c) for c in L['rows'].values())
    assert 30 in L['rows']['90'] and 31 in L['rows']['91'] and 96 in L['rows']['61'] and L['months'] == 12
