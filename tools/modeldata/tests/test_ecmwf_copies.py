"""ECMWF's files from whichever copy has them (29 Dec 2026): Google's has a run's first step within seconds of its release and its last two
minutes later, AWS's all of it sooner but refuses most questions for data.

  python -m pytest tools/modeldata/tests/test_ecmwf_copies.py"""
from __future__ import annotations

import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp(prefix='mdata-test-'))
os.environ.pop('MDATA_GRID', None)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mdata import models as M                                           # noqa: E402

GOOGLE, AWS = M.ECM_HOSTS
NOW = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
FRESH, OLD = NOW - timedelta(hours=7), NOW - timedelta(hours=20)
INDEX = b'{"param": "2t", "levtype": "sfc", "_offset": 100, "_length": 50}\n'


class Copies:
    """Both copies: each says no until it has the file, and a pretend clock that only sleeping moves."""

    def __init__(self, monkeypatch, index, data):
        self.t, self.index, self.data, self.asked, self.slept = 0.0, index, data, [], []
        monkeypatch.setattr(M, 'get', self.get)
        monkeypatch.setattr(M, 'fetch_ranges', self.ranges)
        monkeypatch.setattr(M.time, 'sleep', self.sleep)

    def sleep(self, s):
        self.t += s
        self.slept.append(s)

    def host(self, url):
        return GOOGLE if url.startswith(GOOGLE) else AWS

    def get(self, url, rng=None, tries=8, timeout=180):
        h = self.host(url)
        self.asked.append((h, 'index', tries))
        if self.t < self.index[h]:
            raise FileNotFoundError('not yet') if h == GOOGLE else RuntimeError('503')
        return INDEX

    def ranges(self, url, ranges, gap=0, workers=6):
        h = self.host(url)
        self.asked.append((h, 'data', None))
        if self.t < self.data[h]:
            raise RuntimeError('not yet')
        return {k: h.encode() for *_, k in ranges}


NEVER = 1e9


def pieces(m, run, h=360):
    m.index(run, h)
    return m._pieces(run, h, False, [(100, 149, 0)])[0].decode()


def test_the_usual_way_is_one_question_each(monkeypatch):
    c = Copies(monkeypatch, {GOOGLE: 0, AWS: 0}, {GOOGLE: 0, AWS: 0})
    m = M.ECMWF()
    assert pieces(m, FRESH) == GOOGLE and pieces(m, FRESH) == GOOGLE       # its index is kept
    assert [a[:2] for a in c.asked] == [(GOOGLE, 'index'), (GOOGLE, 'data'), (GOOGLE, 'data')]
    assert not any(c.slept)


def test_a_step_that_is_on_its_way_is_waited_for(monkeypatch):
    c = Copies(monkeypatch, {GOOGLE: 24, AWS: NEVER}, {GOOGLE: 30, AWS: NEVER})
    assert pieces(M.ECMWF(), FRESH) == GOOGLE
    assert 30 <= c.t < 60
    assert all(tries == 1 for h, what, tries in c.asked if what == 'index')


def test_the_other_copy_when_one_has_it_not(monkeypatch):
    c = Copies(monkeypatch, {GOOGLE: NEVER, AWS: 0}, {GOOGLE: NEVER, AWS: 0})
    assert pieces(M.ECMWF(), OLD) == AWS and not any(c.slept)
    c = Copies(monkeypatch, {GOOGLE: 0, AWS: 0}, {GOOGLE: NEVER, AWS: 0})   # an index without its data
    assert pieces(M.ECMWF(), OLD) == AWS and not any(c.slept)


def test_an_ensemble_is_out_when_its_data_can_be_had(monkeypatch):
    from mdata import ens
    E, there = ens.ECMWFEns(), set()
    monkeypatch.setattr(ens, 'exists', lambda url: any(url.startswith(h) and url.endswith(e) for h, e in there))
    there.add((AWS, '.index'))
    assert not E._has(NOW - timedelta(hours=8), 360)                    # only AWS's, which refuses most questions for data
    assert E._has(NOW - timedelta(hours=11), 360)                       # better than nothing when Google's is long overdue
    there.add((GOOGLE, '.index'))
    assert not E._has(NOW - timedelta(hours=8), 360)                    # its index comes before its data
    there.add((GOOGLE, '.grib2'))
    assert E._has(NOW - timedelta(hours=8), 360)


def test_an_old_run_is_given_up_at_once_and_a_new_one_within_two_minutes(monkeypatch):
    for run, most in ((OLD, 0), (FRESH, 120)):
        c = Copies(monkeypatch, {GOOGLE: NEVER, AWS: NEVER}, {GOOGLE: NEVER, AWS: NEVER})
        with pytest.raises(FileNotFoundError):
            M.ECMWF().index(run, 360)
        assert c.t <= most
        c = Copies(monkeypatch, {GOOGLE: 0, AWS: 0}, {GOOGLE: NEVER, AWS: NEVER})
        m = M.ECMWF()
        m.index(run, 360)
        with pytest.raises(RuntimeError):
            m._pieces(run, 360, False, [(100, 149, 0)])
        assert c.t <= most
