"""ARPEGE and AROME as their runs come in (29 Dec 2026): Meteo-France publishes a run in files of 12 or 6 hours over half an hour and more, and a
worker's list of them may be older than the step it is asked for.

  python -m pytest tools/modeldata/tests/test_mf_coming.py"""
from __future__ import annotations

import concurrent.futures as cf
import os
import sys
import tempfile
import threading
import types
from datetime import datetime, timezone
from pathlib import Path

import pytest

os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp(prefix='mdata-test-'))
os.environ.pop('MDATA_GRID', None)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mdata import mf                                                   # noqa: E402

RUN = datetime(2026, 12, 29, 12, tzinfo=timezone.utc)
PARTS = {'arpege': [(0, 12), (13, 24), (25, 36), (37, 48), (49, 60), (61, 72), (73, 84), (85, 96), (97, 102)],
         'arome': [(0, 6), (7, 12), (13, 18), (19, 24), (25, 30), (31, 36), (37, 42), (43, 48), (49, 51)]}


class Bucket:
    """Meteo-France's bucket with the first `out` files of a run in it, a clock of its own, and an index of two metre temperatures (none at T+3)."""

    def __init__(self, monkeypatch, model):
        self.m, self.out, self.now, self.listings, self.busy, self.most = model, 1, 1000.0, 0, 0, 0
        self.lock = threading.Lock()
        monkeypatch.setattr(mf, '_list', self.listing)
        monkeypatch.setattr(mf, 'index', self.index)
        monkeypatch.setattr(mf, 'time', types.SimpleNamespace(time=lambda: self.now, sleep=lambda s: None))

    def listing(self, prefix, folders=False):
        with self.lock:
            self.listings += 1
        assert prefix == f'pnt/2026-12-29T12:00:00Z/{self.m.MODEL}/{self.m.RES}/SP1/'
        n = self.m.DIGITS
        return [(f'{prefix}{self.m.MODEL}__{self.m.RES}__SP1__{a:0{n}d}H{b:0{n}d}H__2026-12-29T12:00:00Z.grib2', 1000 + a) for a, b in PARTS[self.m.MODEL][:self.out]]

    def index(self, path, size):
        a = size - 1000
        b = dict(PARTS[self.m.MODEL])[a]
        return [[*mf.T2, h, 0, 50, 100 * h] for h in range(a, b + 1) if h != 3]


@pytest.fixture(params=['arpege', 'arome'])
def bucket(request, monkeypatch):
    return Bucket(monkeypatch, {'arpege': mf.ARPEGE, 'arome': mf.AROME}[request.param]())


def test_a_step_that_came_after_the_list_was_read(bucket):
    M, (a, b) = bucket.m, PARTS[bucket.m.MODEL][1]
    assert M._msg(RUN, 'SP1', mf.T2, 0)[1] == 0
    bucket.out, bucket.now = 2, bucket.now + 240                          # its second file, four minutes later
    path, off, _ = M._msg(RUN, 'SP1', mf.T2, b)
    assert f'__{a:0{M.DIGITS}d}H{b:0{M.DIGITS}d}H__' in path and off == 100 * b
    assert bucket.listings == 2, 'it used to be ten minutes until the list was read again, and the step was missing'
    M._msg(RUN, 'SP1', mf.T2, a), M._msg(RUN, 'SP1', mf.T2, 1)
    assert bucket.listings == 2, 'nothing more to look for'


def test_a_step_that_is_not_out_yet_is_not_asked_for_again_and_again(bucket):
    M, last = bucket.m, bucket.m.LAST
    for _ in range(20):
        with pytest.raises(KeyError):
            M._msg(RUN, 'SP1', mf.T2, last)
    assert bucket.listings == 1
    bucket.now += 16
    for _ in range(20):
        with pytest.raises(KeyError):
            M._msg(RUN, 'SP1', mf.T2, last)
    assert bucket.listings == 2, 'every fifteen seconds at most'


def test_a_field_its_file_does_not_have_is_not_looked_for_elsewhere(bucket):
    bucket.m._msg(RUN, 'SP1', mf.T2, 0)
    bucket.now += 60
    with pytest.raises(KeyError):
        bucket.m._msg(RUN, 'SP1', mf.T2, 3)
    assert bucket.listings == 1


def test_a_jobs_threads_read_the_list_once(bucket):
    M, (a, b) = bucket.m, PARTS[bucket.m.MODEL][1]
    M._msg(RUN, 'SP1', mf.T2, 0)
    bucket.out, bucket.now = 2, bucket.now + 60
    with cf.ThreadPoolExecutor(16) as ex:
        got = list(ex.map(lambda h: M._msg(RUN, 'SP1', mf.T2, h)[1], list(range(a, b + 1)) * 4))
    assert got == [100 * h for h in range(a, b + 1)] * 4
    assert bucket.listings == 2


def test_a_whole_run_is_listed_once(bucket):
    bucket.out = 9
    M = bucket.m
    assert M._msg(RUN, 'SP1', mf.T2, M.LAST)[1] == 100 * M.LAST
    bucket.now += 7200
    assert M._msg(RUN, 'SP1', mf.T2, 1)[1] == 100
    assert bucket.listings == 1


def test_its_runs_reach_as_far_as_their_files(bucket, monkeypatch):
    monkeypatch.setattr(mf, '_list', lambda prefix, folders=False: ['pnt/2026-12-29T12:00:00Z/'] if folders else bucket.listing(prefix))
    monkeypatch.setattr(mf, 'prune', lambda: None)
    bucket.out = 2
    assert bucket.m.runs() == [(RUN, list(range(0, PARTS[bucket.m.MODEL][1][1] + 1)))]
