"""python tools/dayrecord/test_dayrecord.py"""
import gzip
import os
import sys
import tempfile
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import numpy as np

os.environ.setdefault('MDATA_GRID', 'uk')
os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp())
sys.path.insert(0, str(Path(__file__).resolve().parent))
import build as B  # noqa: E402
import plan as P  # noqa: E402

UTC = timezone.utc


def test_a_uk_day_follows_the_clock():
    a, b = B.day_bounds(date(2026, 7, 1))
    assert (a, b) == (datetime(2026, 6, 30, 23, tzinfo=UTC), datetime(2026, 7, 1, 23, tzinfo=UTC))
    a, b = B.day_bounds(date(2026, 3, 29))                      # the clocks go forward: 23 hours
    assert (b - a) == timedelta(hours=23)
    a, b = B.day_bounds(date(2026, 10, 25))                     # and back: 25
    assert (b - a) == timedelta(hours=25)


def test_a_month_is_kept_as_it_was_written():
    B._MASK['c'], B._MASK['a'], B._MASK['s'] = np.arange(5), {'UK': np.arange(5), 'Wales': np.array([1, 2])}, np.full((5, 4), 0.25)
    try:
        got = {f'2026-02-{k:02d}': np.arange(15, dtype=np.int16).reshape(3, 5) * k for k in (2, 1, 3)}
        f = Path(tempfile.mkdtemp()) / 'days-2026-02.bin.gz'
        B.write_month(f, '2026-02', got, {'2026-02-01': {'scans': 96}})
        head, x = B.read_month(f)
        assert head['level'] == {'from': 'season', 'by': [[0.36, -0.35]] * 4, 'tries': 0}       # an unfinished month
        x = B.move(x, head['level']['by'], -1)
        assert head['days'] == ['2026-02-01', '2026-02-02', '2026-02-03'] and x.shape == (5, 3, 3)
        assert (x[:, :, 1].T == got['2026-02-02']).all()
        assert np.allclose(head['areas']['UK'][1], [0.76, 1.05, 2.4], atol=0.03)       # the 2nd: 0 2 4 6 8 tenths, then 10 more a field; the level on top
        assert np.allclose(head['areas']['Wales'][0], [0.51, 0.3, 1.15], atol=0.06)
        raw = gzip.decompress(f.read_bytes())
        assert int.from_bytes(raw[:4], 'little') % 8 == 4       # the numbers start on a multiple of 8
    finally:
        B._MASK.clear()


def test_a_whole_month_gets_the_met_offices_level():
    text = ('Areal values\nyear    jan    feb    mar    apr    may    jun    jul    aug    sep    oct    nov    dec     win     spr     sum     aut     ann\n'
            '2025    5.9    7.4   11.4   14.9   17.4   19.8   21.3   20.9   16.9   13.3   10.1    8.4    7.31   14.59   20.66   13.43   14.01\n'
            '2026   -0.5    7.9                                                                              7.43                        ').encode()
    keep = B._fetch
    B._fetch = lambda u, tries=4: text
    try:
        assert B.official('2025-10') == [[13.3, 13.3]] * 4 and B.official('2026-01') == [[-0.5, -0.5]] * 4
        assert B.official('2026-03') is None                                                   # not out yet
        B.official, was = (lambda m: [[5.0, 1.0], [5.5, 2.0], [4.0, 0.5], [4.8, 1.5]]), B.official
        try:
            rng = np.random.default_rng(1)
            raw = rng.integers(20, 70, (B.cells().size, 3, 28)).astype(np.int16)
            raw[:, 1] = rng.integers(0, 40, (B.cells().size, 28))
            raw[5, 0, 3] = B.MISSING
            lev = B.level('2026-02', raw)
            a = B.move(raw, lev['by'])
            assert lev['from'] == 'met office' and lev['tries'] == 0
            for c, want in zip(B.COUNTRIES, ((5.0, 1.0), (5.5, 2.0), (4.0, 0.5), (4.8, 1.5))):
                v = a[B.areas()[c]][:, :2].astype(float)
                v[v == B.MISSING] = np.nan
                assert np.allclose(np.nanmean(v, (0, 2)) / 10, want, atol=0.02), (c, np.nanmean(v, (0, 2)))
            assert a[5, 0, 3] == B.MISSING and (a[:, 2] == raw[:, 2]).all()                    # nothing stays nothing; the rain is left alone
            assert (B.move(a, lev['by'], -1) == raw).all()                                     # and it can be undone exactly
            assert B.level('2026-02', raw[:, :, :20], 0)['from'] == 'season'                   # part of a month
        finally:
            B.official = was
        assert B.level('2026-03', np.full((B.cells().size, 3, 31), 50, np.int16), 4) == {'from': 'season', 'by': [[0.54, -0.2]] * 4, 'tries': 5}
    finally:
        B._fetch = keep


def test_an_area_with_too_little_of_it_measured_says_nothing():
    a = np.full((B.cells().size, 3, 2), B.MISSING, np.int16)
    a[:, 0, 0] = 105
    a[B.areas()['Wales'][:100], 1, 0] = 50
    got = B.area_days(a)
    assert got['UK'][0] == [10.5, None, None] and got['Wales'][0][1] is None and got['UK'][1] == [None, None, None]
    assert set(got) == {'UK', *B.COUNTRIES, *B.DISTRICTS}
    n = {k: v.size for k, v in B.areas().items()}
    assert n['UK'] == sum(n[c] for c in B.COUNTRIES) == sum(n[d] for d in B.DISTRICTS)


def test_the_plan_asks_only_for_what_is_missing():
    now = datetime(2025, 3, 5, 12, tzinfo=UTC)
    assert P.due([], now) == ['2025-03', '2025-02', '2025-01']
    have = [('cells.bin.gz', ''), ('days-2025-01.bin.gz', 'r1 d31 o0 t0'), ('days-2025-02.bin.gz', 'r1 d28 o0 t0'), ('days-2025-03.bin.gz', 'r1 d4 o0 t0')]
    assert P.due(have, now) == []
    assert P.due(have, now + timedelta(days=1)) == ['2025-03']                              # a new day has ended
    assert P.due(have[:2] + [('days-2025-02.bin.gz', 'r1 d28 o1 t0')] + have[3:], now) == ['2025-02']   # one lacks something
    assert P.due(have[:2] + [('days-2025-02.bin.gz', 'r0 d28 o0 t0')] + have[3:], now) == ['2025-02']   # an older kind of record
    assert P.due(have[:1] + [('days-2025-01.bin.gz', 'r1 d31 o0 t3')] + have[2:], now) == ['2025-01']   # whole, and waiting for the Met Office's means
    assert P.due(have[:1] + [('days-2025-01.bin.gz', 'r1 d31 o0 t60')] + have[2:], now) == []           # for too long
    assert P.due(have, datetime(2025, 3, 5, 1, tzinfo=UTC)) == []                            # the 4th ended one hour ago: too soon
    assert P.due([], datetime(2025, 3, 1, 2, tzinfo=UTC)) == ['2025-02', '2025-01']


BARE = """
import importlib.abc, importlib.metadata as M, pathlib, re, sys
root = pathlib.Path(sys.argv[1])
norm = lambda s: re.sub('[-_.]+', '-', re.match('[A-Za-z0-9._-]+', s.strip()).group(0)).lower()
have, todo = {'tzdata'}, [norm(l) for l in open(root / 'tools/tcm-frost/requirements.txt') if l.strip() and l[0] != '#']   # (Linux has its own time zones)
while todo:                                            # and whatever those packages bring along
    p = todo.pop()
    if p not in have:
        have.add(p)
        try:
            todo += [norm(r) for r in M.requires(p) or [] if 'extra ==' not in r]
        except M.PackageNotFoundError:
            pass
owner = {m: {norm(d) for d in ds} for m, ds in M.packages_distributions().items()}
class Only(importlib.abc.MetaPathFinder):
    def find_spec(self, mod, path=None, target=None):
        if '.' not in mod and mod in owner and not owner[mod] & have:
            raise ModuleNotFoundError(f'{mod} is not in requirements.txt')
sys.meta_path.insert(0, Only())
for p in ('dayrecord', 'tcm-nova', 'modeldata', 'tcm-frost'):
    sys.path.insert(0, str(root / 'tools' / p))
import build, plan, mdata.common, mdata.live, mdata.now, netCDF4, scipy.ndimage
"""


def test_only_the_packages_github_installs():
    """The jobs on GitHub have the packages of tcm-frost/requirements.txt and no others (their first run lacked Pillow)."""
    import subprocess
    r = subprocess.run([sys.executable, '-c', BARE, str(Path(__file__).resolve().parents[2])], capture_output=True, text=True, timeout=120)
    assert r.returncode == 0, r.stderr[-800:]


if __name__ == '__main__':
    n = 0
    for k, f in list(globals().items()):
        if k.startswith('test_') and callable(f):
            f()
            n += 1
            print('ok', k)
    print(n, 'passed')
