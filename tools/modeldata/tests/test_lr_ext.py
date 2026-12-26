"""ECMWF's extended-range charts read into numbers (mdata/lr_ext.py): python -m pytest tools/modeldata/tests/test_lr_ext.py

26 Dec 2026. The charts are painted here the way ECMWF draws them, so nothing is asked of the internet.
"""
import os
import sys
import tempfile
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pytest

os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp(prefix='mdata-test-'))
os.environ.pop('MDATA_GRID', None)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mdata import lr_ext as X                                              # noqa: E402
from mdata.lr_weeks import RLAT, RLON, SHAPE                               # noqa: E402

SAT = date(2026, 12, 26)
MID = X.MIDDLE['t']


def paint(what, lines=True):
    """A world chart: `what(lat, lon)` gives the class of each place, 0 to 9, or -1 for white; with the lines, the coasts' black
    specks and the scale."""
    a = np.full(X.SIZE + (3,), 255, np.uint8)
    y, x = np.mgrid[256:1243, 12:1988]
    k = what((X.Y0 - y) / X.PX, (x - X.X0) / X.PX)
    a[256:1243, 12:1988] = np.array(X.COLOURS['t'] + [(255, 255, 255)], np.uint8)[k]
    if lines:
        for lon in range(-180, 181, 20):
            c = int(round(X.X0 + X.PX * lon))
            a[256:1243, max(c, 12):c + 2] = (a[256:1243, max(c, 12):c + 2] * 0.6).astype(np.uint8)
        a[256:1243:9, 12:1988:7] = 0                                       # a speck of coast in most cells
    for i, c in enumerate(X.COLOURS['t']):
        a[1440:1462, 500 + 100 * i:600 + 100 * i] = c
    b = X._known('t').repeat(2, 0).repeat(2, 1)
    a[X.PRINT_AT] = np.where(b, 0, 255)[..., None]
    return a


def at(a, lat, lon):
    return float(a[int(np.argmin(abs(RLAT - lat))), int(np.argmin(abs(RLON - lon)))])


def test_a_chart_is_read_as_it_was_painted():
    """Cold west of 10W, warm to the east, nothing clear north of 60N."""
    a = X.read(paint(lambda la, lo: np.where(la > 60, -1, np.where(lo < -10, 2, 6))))
    assert a.shape == SHAPE and np.isfinite(a).all()
    assert at(a, 45, -40) == pytest.approx(MID[2], abs=0.05) and at(a, 45, 20) == pytest.approx(MID[6], abs=0.05) and at(a, 72, 0) == pytest.approx(0, abs=0.05)
    edge = [at(a, 45, x) for x in (-15, -12, -10.5, -9, -6)]
    assert edge == sorted(edge) and edge[0] < -3.5 and edge[-1] > 1.4      # and the border runs where it was painted


@pytest.mark.parametrize('k', range(10))
def test_every_class_has_its_value(k):
    assert at(X.read(paint(lambda la, lo: np.full(la.shape, k))), 52.5, -1.5) == pytest.approx(MID[k], abs=0.02)


def test_the_file_itself_can_be_read():
    from io import BytesIO

    from PIL import Image
    a, f = paint(lambda la, lo: np.where(la > 50, 5, 4)), BytesIO()
    Image.fromarray(a).save(f, 'PNG')
    assert np.array_equal(X.read(f.getvalue()), X.read(a))


def test_a_chart_drawn_another_way_is_refused():
    """Another size, other colours, other numbers under the same colours, or a map that has moved: never read as if nothing were."""
    flat = lambda la, lo: np.full(la.shape, 5)                              # noqa: E731
    a = paint(flat)
    X.check(a)
    with pytest.raises(X.Changed, match='picture'):
        X.read(a[:, :-10])
    b = a.copy()
    b[1440:1462, 1000:1100] = (120, 200, 120)
    with pytest.raises(X.Changed, match='colours'):
        X.read(b)
    b = a.copy()
    b[X.PRINT_AT] = np.roll(a[X.PRINT_AT], 40, 1)
    with pytest.raises(X.Changed, match='numbers'):
        X.read(b)
    b = a.copy()
    b[256:1243, 12:1988] = np.roll(a[256:1243, 12:1988], 30, 1)
    with pytest.raises(X.Changed, match='not where'):
        X.read(b)
    b = a.copy()
    b[300:700, 700:1300] = (90, 160, 90)                                    # something else painted over Europe
    with pytest.raises(X.Changed, match='can be read'):
        X.read(b)


def test_the_weeks_of_a_run():
    """Whole weeks from Monday to Monday, none beyond the 46th day."""
    w = X.mondays(SAT)
    assert w == [date(2026, 12, 28) + timedelta(days=7 * i) for i in range(6)]
    assert X.mondays(date(2026, 12, 28))[0] == date(2026, 12, 28) and len(X.mondays(date(2026, 12, 28))) == 6
    assert all((m - r).days + 7 <= X.DAYS and m.weekday() == 0 for r in (SAT + timedelta(days=k) for k in range(7)) for m in X.mondays(r))


@pytest.fixture()
def site(monkeypatch, tmp_path):
    """ECMWF's site: the runs it has, the charts that fail, and what was asked for."""
    s = {'runs': [SAT, SAT - timedelta(days=1)], 'fail': set(), 'asked': [], 'error': X.Missing}
    monkeypatch.setattr(X, 'STORE', tmp_path / 'ext')
    monkeypatch.setattr(X, 'PAUSE', 0)
    monkeypatch.setattr(X, 'runs', lambda v='t': s['runs'])

    def chart(run, monday, v='t'):
        s['asked'].append((run, monday))
        if (run, monday) in s['fail']:
            raise s['error']('404')
        return np.full(SHAPE, monday.day, np.float32)
    monkeypatch.setattr(X, 'chart', chart)
    return s


def test_each_chart_is_asked_for_once(site, monkeypatch):
    x = X.newest(SAT)
    weeks = [date(2027, 1, 4), date(2027, 1, 11), date(2027, 1, 18), date(2027, 1, 25), date(2027, 2, 1)]     # those with a day beyond the fortnight
    assert x['run'] == SAT and x['first'] == weeks and [float(a[0, 0]) for a in x['t']] == [4, 11, 18, 25, 1]
    assert site['asked'] == [(SAT, m) for m in weeks]
    monkeypatch.setattr(X, 'runs', None)
    assert X.newest(SAT)['first'] == weeks                                  # today's are all kept: their site is not asked at all
    monkeypatch.setattr(X, 'runs', lambda v='t': site['runs'])
    y = X.newest(SAT + timedelta(days=2))                                   # two days on, their newest run the same
    assert len(site['asked']) == 5 and y['run'] == SAT and y['first'] == weeks[1:] and np.array_equal(y['t'], x['t'][1:])
    assert X.newest(SAT, ask=False)['first'] == weeks and X.newest(SAT + timedelta(days=4)) is None  # too old by then


def test_a_run_still_being_made_waits_for_the_next_job(site):
    """Two of today's charts are not there yet: yesterday's run is taken, and today's is asked for again next time."""
    site['fail'] = {(SAT, date(2027, 1, 25)), (SAT, date(2027, 2, 1))}
    x = X.newest(SAT)
    assert x['run'] == SAT - timedelta(days=1) and len(x['first']) == 5
    site['fail'], site['asked'][:] = set(), []
    assert X.newest(SAT)['run'] == SAT and [m for _, m in site['asked']] == [date(2027, 1, 25), date(2027, 2, 1)]


def test_a_site_that_does_not_answer_is_left_alone(site):
    """Two charts that do not come end the asking, for the older runs too; a job has other things to do."""
    X.newest(SAT - timedelta(days=1))                                       # yesterday's are kept
    site['fail'], site['error'], site['asked'][:] = {(SAT, m) for m in X.mondays(SAT)}, OSError, []
    x = X.newest(SAT)
    assert x['run'] == SAT - timedelta(days=1) and site['asked'] == [(SAT, date(2027, 1, 4)), (SAT, date(2027, 1, 11))]


def test_their_site_away_or_changed(site, monkeypatch):
    X.newest(SAT)

    def away(v='t'):
        raise OSError('503')
    monkeypatch.setattr(X, 'runs', away)
    n = len(site['asked'])
    assert X.newest(SAT + timedelta(days=1))['run'] == SAT and len(site['asked']) == n     # what is kept will do
    monkeypatch.setattr(X, 'runs', lambda v='t': [SAT + timedelta(days=1)])
    site['fail'], site['error'] = {(SAT + timedelta(days=1), date(2027, 1, 11))}, X.Changed
    assert X.newest(SAT + timedelta(days=1)) is None                        # a chart drawn another way: none is trusted


def test_which_runs_and_which_picture(monkeypatch):
    """The two questions put to the site: the runs it lists, and the address of a chart's picture (theirs only)."""
    import json
    sent = []
    schema = {'paths': {'/products': {}, '/products/extended-anomaly-2t/': {'get': {'parameters': [{'name': 'format', 'schema': {}}, {'name': 'base_time', 'schema': {
        'enum': ['2026-12-25T00:00:00Z', '2026-12-26T00:00:00Z', '2026-12-26T12:00:00Z']}}]}}}}
    where = ['https://charts.ecmwf.int/streaming/x.png']

    def get(url, *a, **k):
        sent.append(url)
        return json.dumps(schema).encode() if 'schema' in url else json.dumps({'data': {'link': {'href': where[0]}}}).encode() if 'products' in url else b'png'
    monkeypatch.setattr(X, 'get', get)
    monkeypatch.setattr(X, 'PAUSE', 0)
    monkeypatch.setattr(X, 'read', lambda png, v='t': png)
    assert X.runs() == [SAT, SAT - timedelta(days=1)]
    assert X.chart(SAT, date(2027, 1, 11)) == b'png'
    assert 'base_time=2026-12-26T00:00:00Z' in sent[1] and 'valid_time=2027-01-18T00:00:00Z' in sent[1] and sent[2] == where[0]
    where[0] = 'https://example.com/x.png'
    with pytest.raises(X.Changed):
        X.chart(SAT, date(2027, 1, 11))
