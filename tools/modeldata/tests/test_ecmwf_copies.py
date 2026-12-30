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
from mdata import ecm                                                   # noqa: E402  (after models, which finds nova for it)

GOOGLE, AWS = ecm.HOSTS
NOW = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
FRESH, OLD = NOW - timedelta(hours=7), NOW - timedelta(hours=20)
INDEX = b'{"param": "2t", "levtype": "sfc", "_offset": 100, "_length": 50}\n'
NEVER = 1e9


class Copies:
    """Both copies: each says no until it has the file, and a pretend clock that only sleeping moves. `refuses`: of so many questions to AWS's, one is
    answered."""

    def __init__(self, monkeypatch, index, data, refuses=1):
        self.t, self.index, self.data, self.asked, self.slept, self.refuses = 0.0, index, data, [], [], refuses
        monkeypatch.setattr(ecm, 'once', self.once)
        monkeypatch.setattr(ecm, 'get', self.get)
        monkeypatch.setattr(ecm, 'fetch_ranges', self.ranges)
        monkeypatch.setattr(ecm.time, 'sleep', self.sleep)

    def sleep(self, s):
        self.t += s
        self.slept.append(s)

    def host(self, url):
        return GOOGLE if url.startswith(GOOGLE) else AWS

    def once(self, url, rng=None, timeout=15):
        h, what = self.host(url), 'data' if rng else 'index'
        self.asked.append((h, what))
        if self.t < getattr(self, what)[h]:
            raise RuntimeError('404')
        if h == AWS and sum(a[0] == AWS for a in self.asked) % self.refuses:
            raise RuntimeError('503')
        return h.encode().ljust(60)[:rng[1] - rng[0] + 1] if rng else INDEX

    def get(self, url, rng=None, tries=8, timeout=180):
        self.asked.append((self.host(url), 'old index'))
        if self.t < self.index[self.host(url)]:
            raise FileNotFoundError('404')
        return INDEX

    def ranges(self, url, ranges, gap=0, workers=6):
        h = self.host(url)
        self.asked.append((h, 'old data'))
        if self.t < self.data[h]:
            raise RuntimeError('404')
        return {k: h.encode() for *_, k in ranges}


def pieces(m, run, h=360):
    m.index(run, h)
    return GOOGLE if GOOGLE[:30].encode() in m._pieces(run, h, False, [(100, 149, 0)])[0] else AWS


def test_the_usual_way_is_one_question_each(monkeypatch):
    c = Copies(monkeypatch, {GOOGLE: 0, AWS: 0}, {GOOGLE: 0, AWS: 0})
    m = M.ECMWF()
    assert pieces(m, FRESH) == GOOGLE and pieces(m, FRESH) == GOOGLE       # its index is kept
    assert c.asked == [(GOOGLE, 'index'), (GOOGLE, 'data'), (GOOGLE, 'data')]
    assert not any(c.slept)


def test_a_step_that_is_on_its_way_is_waited_for_and_taken_soon_after(monkeypatch):
    c = Copies(monkeypatch, {GOOGLE: 24, AWS: NEVER}, {GOOGLE: 30, AWS: NEVER})
    assert pieces(M.ECMWF(), FRESH) == GOOGLE
    assert 30 <= c.t < 33


def test_a_copy_that_refuses_is_asked_again_and_holds_nothing_up(monkeypatch):
    # AWS's has it and refuses five of six; Google's comes in 100 s
    c = Copies(monkeypatch, {GOOGLE: 100, AWS: 0}, {GOOGLE: 100, AWS: 0}, refuses=6)
    assert pieces(M.ECMWF(), FRESH) == AWS and c.t < 20
    # the index was AWS's, and the data is Google's as soon as it is there (30 Dec 2026: a layer stood still for a minute and a half)
    c = Copies(monkeypatch, {GOOGLE: 10, AWS: 0}, {GOOGLE: 10, AWS: NEVER})
    assert pieces(M.ECMWF(), FRESH) == GOOGLE and c.t < 13


def test_many_parts_of_one_file(monkeypatch):
    Copies(monkeypatch, {GOOGLE: 0, AWS: 0}, {GOOGLE: 0, AWS: 0})
    got = ecm.pieces(FRESH, lambda h: f'{h}/x', [(i * 10, i * 10 + 9, i) for i in range(50)], workers=8)
    assert sorted(got) == list(range(50)) and all(len(b) == 10 for b in got.values())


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
    for run, most in ((OLD, 0), (FRESH, 120.01)):
        c = Copies(monkeypatch, {GOOGLE: NEVER, AWS: NEVER}, {GOOGLE: NEVER, AWS: NEVER})
        with pytest.raises(FileNotFoundError):
            M.ECMWF().index(run, 360)
        assert c.t <= most
        c = Copies(monkeypatch, {GOOGLE: 0, AWS: 0}, {GOOGLE: NEVER, AWS: NEVER})
        m = M.ECMWF()
        m.index(run, 360)
        with pytest.raises((RuntimeError, FileNotFoundError)):
            m._pieces(run, 360, False, [(100, 149, 0)])
        assert c.t <= most
