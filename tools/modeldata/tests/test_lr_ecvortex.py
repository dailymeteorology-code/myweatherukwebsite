"""ECMWF's 46 days of the polar vortex (mdata/lr_ecvortex.py): python -m pytest tools/modeldata/tests/test_lr_ecvortex.py

1 Jan 2027, the user: "extend the polar vortex forecast as far as possible and use the ECMWF as it is significantly more accurate."
The chart is made up here the way ECMWF's is drawn (dashes as filled shapes, the axes turned round), so nothing is asked of the internet.
"""
import os
import sys
import tempfile
import zlib
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pytest

os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp(prefix='mdata-test-'))
os.environ.pop('MDATA_GRID', None)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mdata import lr_ecvortex as E                                        # noqa: E402

RUN = date(2026, 12, 31)
USUAL = np.array([E.normal(RUN + timedelta(days=i)) for i in range(46)])


def winds(n=100):
    """Members that fan out from 30 m/s; the first nine in ten fall below nought round day 18."""
    d = np.arange(46)
    low = np.array([(-8 if i < 0.9 * n else 20) + 10 * np.sin(i) for i in range(n)])
    return 30 + np.clip((d - 8) / 12, 0, 1)[None] * (low[:, None] - 30) + np.sin(d / 3 + np.arange(n)[:, None]) * np.minimum(d, 6) / 3


def chart(u, step=5, normal=USUAL, x0=47.0, gap=10.69, y0=356.7, tick=20.5, zero=True):
    X, Y = (lambda i: x0 + gap * np.asarray(i, float)), (lambda v: y0 + tick * np.asarray(v, float) / step)
    out = ['q 0 1 1 0 0 0 cm']                                              # x and y changed places, as in theirs
    pt = lambda x, y: f'{y:.3f} {x:.3f}'                                    # noqa: E731

    def line(c, xs, ys):
        out.append(f'{c} RG {c} rg ' + ' '.join(f"{pt(x, y)} {'l' if i else 'm'}" for i, (x, y) in enumerate(zip(xs, ys))) + ' S')
    for v in range(-5 * step if step == 5 else -2 * step, 60, step):
        line('0 0 0', [x0 - 4, x0], [Y(v)] * 2)
    for m in u:
        s, at = [], 0.0
        while at < 45:                                                       # dashes, none round a bend
            end = min(at + 0.3, np.floor(at) + 1)
            a, b = (np.array([X(t), Y(np.interp(t, range(46), m))]) for t in (at, end))
            if end - at > 0.02:
                n = (b - a)[::-1] * (1, -1) / np.hypot(*(b - a)) * 0.15
                s.append(' '.join(f"{pt(*p)} {'l' if i else 'm'}" for i, p in enumerate((a + n, b + n, b - n, a - n, a + n))))
            at = end + 0.12
        out.append('0 0 1 RG 0 0 1 rg ' + ' '.join(s) + ' f')
    for c, black in (((np.percentile(u, 10, axis=0)), 1), (np.percentile(u, 90, axis=0), 1), (u.mean(0), 1)):
        line('0 0 0', X(range(46))[::-1], Y(c)[::-1])
        line('0 0 1', X(range(46))[::-1], Y(c)[::-1])
    if zero:
        out.append('0 0 0 rg ' + ' '.join(f'{pt(x, y0 - .2)} m {pt(x + .5, y0 - .2)} l {pt(x + .5, y0 + .2)} l {pt(x, y0 + .2)} l' for x in np.arange(x0, x0 + 46 * gap, 1.1)) + ' f')
    line('1 0 0', X(range(46)), Y(normal - 15))
    keep = [i for i in range(46) if i != 20]                                 # a point that lies straight is left out of the drawing
    flat = normal.copy()
    flat[20] = (flat[19] + flat[21]) / 2
    line('0 0 0', X(keep), Y(flat[keep]))
    line('1 0 0', X(keep), Y(flat[keep]))
    return b'%PDF-1.4\n1 0 obj\nstream\n' + zlib.compress(('\n'.join(out) + '\nQ').encode()) + b'\nendstream'


@pytest.fixture(scope='module')
def got():
    u = winds()
    return u, E.read(chart(u), RUN)


def test_every_member_is_read_back_to_a_tenth(got):
    u, r = got
    assert r['members'].shape == (100, 46)
    assert np.abs(r['members'] - u).max() < 0.1
    assert np.abs(r['mean'] - u.mean(0)).max() < 0.02
    assert r['step'] == 5


def test_the_scale_is_settled_by_the_normal():
    u = winds()
    assert E.read(chart(u, step=10, tick=20.5), RUN)['step'] == 10


@pytest.mark.parametrize('change', [dict(u=winds(60)), dict(zero=False), dict(normal=USUAL * 1.6)])
def test_a_chart_drawn_otherwise_is_refused(change):
    with pytest.raises(E.Changed):
        E.read(chart(**{'u': winds(), **change}), RUN)


def test_members_that_do_not_have_the_drawn_mean_are_refused():
    u = winds()
    good = chart(u).split(b'stream\n', 1)
    text = zlib.decompress(good[1].rsplit(b'\nendstream', 1)[0]).decode()
    other = zlib.decompress(chart(u + 3).split(b'stream\n', 1)[1].rsplit(b'\nendstream', 1)[0]).decode()
    fan = lambda s: [x for x in s.split('\n') if x.endswith(' f') and x.startswith('0 0 1')]    # noqa: E731
    for a, b in zip(fan(text), fan(other)):
        text = text.replace(a, b)
    with pytest.raises(E.Changed, match='do not add up'):
        E.read(good[0] + b'stream\n' + zlib.compress(text.encode()) + b'\nendstream', RUN)


def test_six_weeks_from_the_day_after_the_run(got):
    u, r = got
    o = E.outlook(r)
    assert (o['model'], o['count'], len(o['weeks']), len(o['days'])) == ('ECMWF', 100, 6, 45)
    assert o['days'][0] == '2027-01-01' and o['weeks'][5]['to'] == '2027-02-12T00:00Z'
    w = o['weeks'][3]
    below = (u[:, 22:29].min(1) < 0).mean()
    assert w['rev'] == pytest.approx(100 * below, abs=2.1) and w['below'] == w['rev']
    assert o['five']['below'] == pytest.approx((u[:, 1:].min(1) < 0).sum(), abs=1)
    a, b, c = o['five']['when']
    assert '2027-01-08' < a <= b <= c < '2027-02-15'
    assert o['record'] is None and o['uk']['after']['cold'] > o['uk']['usual']['cold']


def test_out_of_the_season_no_breakdown_is_spoken_of(got):
    o = E.outlook({**got[1], 'run': date(2027, 3, 10)})
    assert o['five'] is None
    assert o['weeks'][5]['season'] is False and o['weeks'][5]['usual'] is None


def test_what_is_kept_is_used_and_an_old_run_is_not(got, tmp_path, monkeypatch):
    monkeypatch.setattr(E, 'STORE', tmp_path)
    monkeypatch.setattr(E, 'PAUSE', 0)
    asked = []
    monkeypatch.setattr(E, 'runs', lambda: asked.append('list') or [RUN])
    monkeypatch.setattr(E, 'fetch', lambda d: asked.append(d) or chart(got[0]))
    assert E.newest(RUN + timedelta(days=1))['run'] == RUN
    assert E.newest(RUN + timedelta(days=1))['members'].shape == (100, 46)
    assert asked == ['list', RUN, 'list']                                    # the chart once
    for f in ('runs', 'fetch'):                                              # their site is away
        monkeypatch.setattr(E, f, lambda *a: (_ for _ in ()).throw(OSError('away')))
    assert E.newest(RUN + timedelta(days=3))['run'] == RUN
    assert E.newest(RUN + timedelta(days=5)) is None
