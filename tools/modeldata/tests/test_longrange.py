"""The Long Range engines (mdata/longrange.py, lr_*.py, mjo.py): python -m pytest tools/modeldata/tests/test_longrange.py

25 Dec 2026, the user: "Make each Long Range forecast and model much much better." No test here asks the internet for
anything: what is read from NOAA is made up on the spot and served from this machine.
"""
import base64
import http.server
import json
import os
import re
import sys
import tempfile
import threading
import time
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pytest

os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp(prefix='mdata-test-'))
os.environ.pop('MDATA_GRID', None)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mdata import lr_drivers as D, lr_psl as P, mjo as M                 # noqa: E402

h5py = pytest.importorskip('h5py')


# ── NOAA PSL's files by byte range ──────────────────────────────────────
class _Ranges(http.server.BaseHTTPRequestHandler):
    files, asked = {}, []

    def do_GET(self):                                                    # noqa: N802
        d = self.files.get(self.path)
        if d is None:
            self.send_error(404)
            return
        a, b = (int(x) for x in re.fullmatch(r'bytes=(\d+)-(\d+)', self.headers['Range']).groups())
        b = min(b, len(d) - 1)
        self.asked.append(b - a + 1)
        self.send_response(206)
        self.send_header('Content-Range', f'bytes {a}-{b}/{len(d)}')
        self.send_header('Content-Length', str(b - a + 1))
        self.end_headers()
        self.wfile.write(d[a:b + 1])

    def log_message(self, *a):
        pass


@pytest.fixture()
def psl(monkeypatch, tmp_path):
    """A stand-in for downloads.psl.noaa.gov with one file laid out as PSL's OISST years are (a day a chunk)."""
    rng = np.random.default_rng(1)
    a = rng.normal(10, 5, (12, 90, 180)).astype(np.float32)
    a[:, :10] = -9.96921e36
    with h5py.File(tmp_path / 'x.nc', 'w') as h:
        x = h.create_dataset('sst', data=a, chunks=(1, 90, 180))
        x.attrs['missing_value'] = np.array([-9.96921e36], np.float32)
        h['time'] = np.arange(12.0)
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), _Ranges)
    _Ranges.files, _Ranges.asked = {'/Datasets/a/x.nc': (tmp_path / 'x.nc').read_bytes()}, []
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    monkeypatch.setattr(P, 'FILES', f'http://127.0.0.1:{srv.server_address[1]}/Datasets')
    monkeypatch.setattr(P, '_silent', {})
    yield a
    srv.shutdown()
    srv.server_close()


def test_a_day_is_read_out_of_a_file_without_the_rest_of_it(psl):
    with P.open_file('a/x.nc', block=1 << 12) as h:
        day = P.field(h, 'sst', 7)
    assert np.isnan(day[:10]).all() and np.allclose(day[10:], psl[7, 10:])
    assert sum(_Ranges.asked) < 0.35 * len(_Ranges.files['/Datasets/a/x.nc'])


def test_the_file_answers_as_the_data_service_does(psl):
    u = f'{P.SERVICE}/a/x.nc'
    assert P.ntime(u) == 12
    a = P.dap(u, 'sst.sst[2:4][20:29][5:8]')
    assert a.dtype == np.float64 and np.allclose(a.reshape(3, 10, 4), psl[2:5, 20:30, 5:9])
    assert P.dap(u, 'time[11:11]').tolist() == [11.0]
    assert P.dap(u, 'sst.sst[3][0:0][0:1]')[0] < -9e36                    # missing values as they are: the readers check for them
    with pytest.raises(IndexError):
        P.dap(u, 'sst.sst[0:12][0:1][0:1]')
    with pytest.raises(ValueError):
        P.dap(u, 'sst')


def test_no_file_is_not_silence(psl):
    with pytest.raises(OSError, match='HTTP Error 404'):
        P.ntime(f'{P.SERVICE}/a/2027.nc')
    assert not P.is_down(P.FILES)
    with pytest.raises(Exception) as e:
        M._ntime(f'{P.SERVICE}/a/2027.nc')
    assert e.value.code == 404                                            # what _r1_year takes for "no file for that year yet"


def test_a_silent_machine_is_asked_once_and_then_left_alone(monkeypatch):
    calls = []

    def silent(req, timeout=0):
        calls.append(getattr(req, 'full_url', req))
        raise TimeoutError('timed out')
    monkeypatch.setattr(P.urllib.request, 'urlopen', silent)
    monkeypatch.setattr(P.time, 'sleep', lambda s: None)
    monkeypatch.setattr(P, '_silent', {})
    for _ in range(4):
        with pytest.raises(OSError):
            P.dap(f'{P.SERVICE}/a/x.nc', 'time[0:0]')
    assert len(calls) == 3 and P.is_down(P.FILES) and not P.is_down(P.SERVICE)


# ── the MJO's OLR record when PSL cannot be reached ─────────────────────
def test_the_mjo_goes_on_with_the_days_it_has(monkeypatch, tmp_path):
    monkeypatch.setattr(M, 'MJO', tmp_path)
    monkeypatch.setattr(M, '_cdr_last', None)
    monkeypatch.setattr(M, '_ntime', lambda u: (_ for _ in ()).throw(OSError('no answer')))
    with pytest.raises(OSError):
        M.cdr_last()                                                      # nothing kept: there is nothing to go on with
    (tmp_path / 'cdr').mkdir()
    last = date.today() - timedelta(days=4)
    np.save(tmp_path / 'cdr' / f'{last:%Y-%m}.npy', np.zeros((last.day, 144), np.float32))
    assert M.cdr_last() == last
    assert M._cdr_month(last.year, last.month).shape == (last.day, 144)   # and it is not asked for again


# ── the sea temperatures ────────────────────────────────────────────────
def _cell(a, lat, lon):
    return float(a[int(np.argmin(np.abs(D.SLAT - lat))), int(np.argmin(np.abs(D.SLON - lon)))])


def test_the_normal_is_the_sea_people_know():
    aug, feb = D._sst_normal(date(2026, 8, 20)), D._sst_normal(date(2026, 2, 20))
    assert 16 < _cell(aug, 53, 3) < 19 and 4.5 < _cell(feb, 53, 3) < 7.5      # the southern North Sea
    assert 15 < _cell(aug, 50, -5) < 18 and 8.5 < _cell(feb, 50, -5) < 11     # off Cornwall
    assert np.isnan(_cell(aug, 52, -1)) and np.isnan(_cell(aug, 48, 10))      # land
    assert abs(_cell(D._sst_normal(date(2026, 12, 31)), 53, 3) - _cell(D._sst_normal(date(2027, 1, 1)), 53, 3)) < 0.1


def test_the_1_degree_boxes_are_centred_on_the_grid():
    lat, lon = np.arange(-89.875, 90, 0.25), np.arange(0.125, 360, 0.25)
    a = np.repeat(lat[:, None], len(lon), 1)
    assert np.allclose(D._boxes(a, lat, lon), np.repeat(D.SLAT[:, None], len(D.SLON), 1), atol=1e-4)
    b = D._boxes(np.repeat(((lon + 180) % 360 - 180)[None], len(lat), 0), lat, lon)
    assert np.allclose(b, np.repeat(D.SLON[None], len(D.SLAT), 0), atol=1e-4)


class _Year:
    """OISST's year file, up to and including `last`; the value is the day of the year."""
    def __init__(self, last):
        self.last, self.reads = last, []

    def __getitem__(self, k):
        if k == 'time':
            return np.zeros(self.last.timetuple().tm_yday)
        return {'lat': np.arange(-89.875, 90, 0.25), 'lon': np.arange(0.125, 360, 0.25)}[k]


@pytest.fixture()
def oisst(monkeypatch, tmp_path):
    import contextlib
    y = _Year(date(2026, 12, 23))

    @contextlib.contextmanager
    def op(path):
        if y.last is None:
            raise OSError('no answer')
        yield y

    def field(h, var, i):
        h.reads.append(date(2026, 1, 1) + timedelta(days=i))
        return np.full((720, 1440), 10.0 + i / 100)
    monkeypatch.setattr(D, 'CACHE', tmp_path)
    monkeypatch.setattr(D.lr_psl, 'open_file', op)
    monkeypatch.setattr(D.lr_psl, 'field', field)
    monkeypatch.setattr(D, '_oisst_file', lambda d: None)
    return y


def test_each_day_of_sea_temperature_is_read_once_and_once_more_when_it_is_final(oisst):
    d = D.sst_days(date(2026, 12, 25), back=20)
    assert len(d) == 18 and max(d) == date(2026, 12, 23) and len(oisst.reads) == 18
    oisst.reads.clear()
    assert len(D.sst_days(date(2026, 12, 25), back=20)) == 18 and not oisst.reads
    oisst.last = date(2026, 12, 24)
    d = D.sst_days(date(2026, 12, 26), back=20)
    assert date(2026, 12, 24) in oisst.reads and oisst.reads.count(date(2026, 12, 10)) == 1 and len(oisst.reads) == 2
    assert abs(float(np.nanmean(d[date(2026, 12, 24)])) - (10 + 3.57)) < 0.01


def test_no_answer_leaves_the_weeks_already_shown(oisst, monkeypatch):
    old = {'init': '2026120800', 'frames': [{'kind': 'obs', 'from': '2026-12-15', 'to': '2026-12-21', 'a': 'x'}, {'kind': 'fcst', 'month': '202701', 'a': 'y'}]}
    monkeypatch.setattr(D, '_sst_models', lambda init: {})
    assert D.sst('2026120800', old) is old                               # the days are there, the models are not
    oisst.last = None
    monkeypatch.setattr(D, '_sst_models', lambda init: {'202701': 0})
    assert D.sst('2026120800', old) is old and D.sst('2026120800') is None
