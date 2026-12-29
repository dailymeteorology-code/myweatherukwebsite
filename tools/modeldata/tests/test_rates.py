"""A rate made from a total since the start (mdata/job.py): python -m pytest tools/modeldata/tests/test_rates.py

29 Dec 2026, the user: "fix the issue with the models, especially the icon as it is not loading in new data properly". A run that is coming in is added
to every few minutes: only the new hours are made then, and each is right whatever order the hours came in. Nothing is fetched here.
"""
import json
import os
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pytest

os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp(prefix='mdata-test-'))
os.environ.pop('MDATA_GRID', None)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mdata import models                                               # noqa: E402,F401  (first)
from mdata import job                                                  # noqa: E402
from mdata.common import read_frame                                    # noqa: E402

RUN = datetime(2026, 12, 29, 18, tzinfo=timezone.utc)
RAIN = {0: 0, 1: 1, 2: 3, 3: 3.5, 4: 8, 5: 9, 6: 9, 9: 15}              # mm since the start


class Icon:
    """A model whose rain is a total since the start; `gone`: the hours that do not come; `read`: those that were asked for."""
    def __init__(self):
        self.gone, self.read = set(), []

    def field(self, run, h, var, prev_h):
        self.read.append(h)
        if h in self.gone:
            raise OSError('not there yet')
        return np.full((4, 5), RAIN[h], np.float32)


@pytest.fixture
def it(monkeypatch, tmp_path):
    m = Icon()
    monkeypatch.setitem(job.MODELS, 'icon', m)
    monkeypatch.setattr(job, 'FRAMES', tmp_path)
    m.make = lambda steps, first=None: make(monkeypatch, m, steps, first)
    return m


def make(monkeypatch, m, steps, first):
    m.read = []
    monkeypatch.setattr(job, 'steps_for', lambda model, run: list(steps))
    job.main('icon', RUN.isoformat(), 'precip_rate', first=first)
    d = job.run_dir('icon', RUN, 'precip_rate')
    st = json.loads((d / 'status.json').read_text())
    assert st['state'] == 'complete' and sorted(st['done']) == st['done'] and len(set(st['done'])) == len(st['done'])
    assert sorted(st['done'] + st['missing']) == list(steps)
    return {h: float(np.nanmean(read_frame(d / f'{h}.bin')[0])) if (d / f'{h}.bin').exists() else None for h in steps}


def near(a, b):
    assert a.keys() == b.keys()
    for h in b:
        assert (a[h] is None) == (b[h] is None) and (b[h] is None or abs(a[h] - b[h]) < 0.12), (h, a, b)


def test_only_the_new_hours_are_read(it):
    near(it.make([0, 1, 2, 3]), {0: 0, 1: 1, 2: 2, 3: 0.5})
    assert it.read == [0, 1, 2, 3]
    near(it.make([0, 1, 2, 3, 4, 5, 6, 9]), {0: 0, 1: 1, 2: 2, 3: 0.5, 4: 4.5, 5: 1, 6: 0, 9: 2})
    assert sorted(it.read) == [3, 4, 5, 6, 9], 'the last one there, for the first new one, and the new ones'
    it.make([0, 1, 2, 3, 4, 5, 6, 9])
    assert it.read == [], 'nothing is new'


def test_an_hour_that_comes_after_the_next_one_is_put_right(it):
    near(it.make([0, 1, 2, 4]), {0: 0, 1: 1, 2: 2, 4: 2.5})
    near(it.make([0, 1, 2, 3, 4]), {0: 0, 1: 1, 2: 2, 3: 0.5, 4: 4.5})


def test_an_hour_that_could_not_be_read_leaves_no_blank_map_behind(it):
    it.gone = {2}
    near(it.make([0, 1, 2, 3, 4]), {0: 0, 1: 1, 2: None, 3: None, 4: 4.5})
    it.gone = set()
    near(it.make([0, 1, 2, 3, 4]), {0: 0, 1: 1, 2: 2, 3: 0.5, 4: 4.5})
    assert {1, 2, 3} <= set(it.read) and 0 not in it.read


def test_a_total_that_cannot_be_read_again_costs_only_the_hour_after_it(it):
    it.make([0, 1, 2])
    it.gone = {2}
    near(it.make([0, 1, 2, 3, 4]), {0: 0, 1: 1, 2: 2, 3: None, 4: 4.5})


def test_the_hour_on_screen_comes_first(it, monkeypatch):
    seen = []
    keep = job.write_json
    monkeypatch.setattr(job, 'write_json', lambda p, o: (seen.append(list(o['done'])), keep(p, o)))
    near(it.make([0, 1, 2, 3, 4, 5, 6, 9], first='5'), {0: 0, 1: 1, 2: 2, 3: 0.5, 4: 4.5, 5: 1, 6: 0, 9: 2})
    assert next(x for x in seen if x) == [5] and sorted(it.read[:2]) == [4, 5]
    assert all(5 in x for x in seen if x), 'and stays listed'


# ── ICON-EU's files: one download each, though two workers make its two maps ────────────────────────
def test_two_workers_share_one_download(monkeypatch, tmp_path):
    import threading
    import time
    asked = []

    def get(url, **_):
        asked.append(url)
        time.sleep(0.6)
        return b'GRIB' + url[-9:].encode()
    monkeypatch.setattr(models, 'ICON_RAW', tmp_path)
    monkeypatch.setattr(models, 'get', get)
    one, two, out = models.ICON(), models.ICONEurope(), []                 # each has its own list of what it is fetching, as two processes have
    jobs = [threading.Thread(target=lambda m=m: out.append(m._msg(RUN, 3, 'TOT_PREC'))) for m in (one, two, one)]
    for j in jobs:
        j.start()
    for j in jobs:
        j.join()
    assert len(asked) == 1 and len(set(out)) == 1 and len(out) == 3
    assert [p.name for p in (tmp_path / '2026122918').iterdir()] == ['single-level_003_TOT_PREC.grib2'], 'nothing is left behind'
    assert two._msg(RUN, 3, 'TOT_PREC') == out[0] and len(asked) == 1


def test_a_download_that_was_stopped_does_not_hold_up_the_other(monkeypatch, tmp_path):
    asked = []
    monkeypatch.setattr(models, 'ICON_RAW', tmp_path)
    monkeypatch.setattr(models, 'get', lambda url, **_: asked.append(url) or b'GRIB')
    d = tmp_path / '2026122918'
    d.mkdir()
    left = d / 'single-level_004_TOT_PREC.grib2.getting'
    left.write_bytes(b'')
    os.utime(left, (1, 1))
    assert models.ICON()._msg(RUN, 4, 'TOT_PREC') == b'GRIB' and len(asked) == 1 and not left.exists()


def test_a_failed_download_is_said_and_can_be_asked_for_again(monkeypatch, tmp_path):
    def none(url, **_):
        raise OSError('HTTP 404')
    monkeypatch.setattr(models, 'ICON_RAW', tmp_path)
    monkeypatch.setattr(models, 'get', none)
    m = models.ICON()
    with pytest.raises(OSError):
        m._msg(RUN, 5, 'TOT_PREC')
    monkeypatch.setattr(models, 'get', lambda url, **_: b'GRIB')
    assert m._msg(RUN, 5, 'TOT_PREC') == b'GRIB'
