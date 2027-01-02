"""MWUK's and MWUK SHORT's own ten (2 Jan 2027, mdata/ens_own.py): which runs the members follow, that they lie about MWUK as far apart as it has been wrong,
that rain only ever adds up, that the radar's hours are the radar's, and that no snow is made out of a change of model.

  python -m pytest tools/modeldata/tests/test_ens_own.py"""
from __future__ import annotations

import json
import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pytest

os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp(prefix='mdata-test-'))
os.environ.pop('MDATA_GRID', None)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mdata import catalog, ens, ens_own as X                            # noqa: E402
from mdata.common import GRIDS, frames_root, grid_of                    # noqa: E402

R = datetime(2026, 12, 27, 12, tzinfo=timezone.utc)
iso = lambda h: (R + timedelta(hours=h)).isoformat()                    # noqa: E731
LONG = {'ukv': 120, 'icon_europe': 120, 'mo_global': 168, 'ifs': 360, 'aifs': 360, 'gfs': 384, 'aigfs': 384, 'gdps': 240, 'arpege': 102}
STEPS = [*range(0, 49), *range(51, 121, 3), *range(126, 349, 6)]


def models():
    """A catalogue: every model with a run every six hours, the UKV's and ICON-EU's short ones between, MWUK's and MWUK SHORT's over Europe."""
    def runs(mid, every, back=36):
        out = []
        for h in range(-3, -back, -every):
            t = R + timedelta(hours=h - (h % every))
            far = LONG[mid] if mid not in ('ukv', 'icon_europe') or t.hour in (3, 15, 0, 6, 12, 18) else 54
            out.append({'run': t.isoformat(), 'steps': list(range(0, far + 1, 3))})
        return out
    ms = [{'id': m, 'runs': runs(m, 3 if m in ('ukv', 'icon_europe') else 12 if m == 'gdps' else 6)} for m in LONG]
    newest = lambda h: {m['id']: next(r['run'] for r in m['runs'] if r['run'] <= iso(-h - 3)) for m in ms}      # noqa: E731
    mwuk = [{'run': iso(-h), 'steps': STEPS, 'members': newest(h), 'tails': {'mo_global': iso(-24), 'ifs': iso(-24)}} for h in (0, 3, 6, 9, 12, 15)]
    short = [{'run': iso(-h), 'steps': [h for h in STEPS if h <= 111], 'members': {k: newest(h)[k] for k in ('ukv', 'icon_europe', 'mo_global', 'arpege')}} for h in (0, 3)]
    return ms + [{'id': 'consensus_eu', 'runs': mwuk}, {'id': 'mix_eu', 'runs': short}]


def test_ten_members_each_of_another_run():
    E = X.entries(models())
    assert [(e['id'], e['members'], e['grid']) for e in E] == [('mwuk_ens', 10, 'eu'), ('short_ens', 10, 'eu')]
    for e in E:
        assert len(e['leans']) == 10 and len(set(e['leans'])) == 10
        for r in e['runs']:
            first = [tuple(c[0]) for c in r['sources']]
            assert len(first) == 10 and len(set(first)) == 10                                        # no two begin with the same run
            assert all(X._utc(t) <= X._utc(r['run']) for c in r['sources'] for _, t in c)            # and none with one from after it
            assert all(c[-1][0] in ('mo_global', 'ifs', 'aifs', 'gfs', 'aigfs') for c in r['sources'])      # each can go on everywhere
    assert [X._utc(r['run']) for r in E[0]['runs']] == [R - timedelta(hours=h) for h in (0, 3, 6, 9)]       # of the last nine hours
    st = E[0]['runs'][0]['steps']
    assert st[:4] == [0, 3, 6, 9] and st[-1] == 348 and all(b - a in (3, 6) for a, b in zip(st, st[1:]))
    assert set(E[0]['fields']) == set(E[0]['needs']) and E[0]['needs']['wind'] == ['wind10'] and 't850' not in E[1]['fields']
    assert set(E[0]['fields']) <= set(ens.FIELDS)


def test_a_run_once_listed_keeps_what_it_follows():
    ms = models()
    before = X.entries(ms)
    for m in ms:
        if m['id'] == 'gfs':
            m['runs'].insert(0, {'run': iso(0), 'steps': [0, 3]})
    again = X.entries(ms, before)
    assert again == before
    assert X.entries([m for m in ms if m['id'] not in ('consensus_eu', 'mix_eu')]) == []


def test_the_catalogue_keeps_the_last_list_when_it_cannot_be_made(monkeypatch):
    old = [{'id': 'mwuk_ens', 'runs': [1]}, {'id': 'gefs', 'runs': []}]
    monkeypatch.setattr(X, 'entries', lambda *a: 1 / 0)
    assert catalog.own_ensembles([{'id': 'gefs', 'runs': [2]}], [], old) == [{'id': 'gefs', 'runs': [2]}, old[0]]


class Made(X.Frames):
    """Frames out of the head: f(model, run, layer, step) for the whole map or a number for all of it, every three hours to the model's end."""

    def __init__(self, f, ends=None):
        super().__init__()
        self.f, self.ends = f, ends or LONG

    def steps(self, mid, run, var):
        if self.f(mid, run, var, 0) is None:
            return []
        return STEPS if mid in X.OF.values() else list(range(0, self.ends.get(mid, 348) + 1, 3))

    def at(self, mid, run, var, step, move=(0, 0)):
        x = np.broadcast_to(np.asarray(self.f(mid, run, var, step), np.float32), (X.CNY, X.CNX))
        return np.roll(x, (-move[0], -move[1]), (0, 1)) if any(move) else x


def ten(monkeypatch, f, eid='mwuk_ens', radar=None, **kw):
    e = next(e for e in X.entries(models()) if e['id'] == eid)['runs'][0]
    M = X.OwnEns(eid)
    M.begin(R, dict(e, radar=radar))
    M.f = Made(f, **kw)
    return M


KINDS = list(LONG)
off = lambda mid, run: (KINDS.index(mid) - 4) * 0.5 + (R - run).total_seconds() / 3600 * 0.02      # noqa: E731  every run a little different


def test_the_middle_is_mwuk_and_they_lie_as_far_apart_as_it_is_wrong(monkeypatch):
    M = ten(monkeypatch, lambda mid, run, v, s: 7.0 if mid == 'consensus_eu' else 5.0 + off(mid, run))
    for h in (6, 48, 120, 240):
        a = M.field(R, h, 't2')
        assert a.shape == (10, X.CNY, X.CNX) and np.allclose(a.mean(0), 7.0, atol=0.01)
        raw = M.raw(h, 't2')
        s2 = raw.var(0, ddof=1)
        hours, c, near, far = X.APART['mwuk_ens']['t2']
        want = 10 / 11 * (np.interp(h, hours, c) + np.interp(h, (72, 96), (near, far)) * s2)
        assert (want / s2 < X.MOST ** 2).mean() > 0.9 and np.isclose(a.var(0, ddof=1), want, rtol=0.03).mean() > 0.9      # (but at the edges of a model's map)
        assert all(np.corrcoef(a[:, 100, 200], raw[:, 100, 200])[0, 1:] > 0.999)                     # each keeps its own model's side


def test_light_winds_are_surer_than_strong_ones_and_none_is_under_nothing(monkeypatch):
    both = {}
    for speed in (3.0, 30.0):
        M = ten(monkeypatch, lambda mid, run, v, s, speed=speed: speed if mid == 'consensus_eu' else speed + off(mid, run))
        a = both[speed] = M.field(R, 24, 'wind')
        assert a.min() >= 0
    assert both[30.0].std(0).mean() > 1.5 * both[3.0].std(0).mean()


def test_a_model_without_gusts_gets_them_from_its_wind(monkeypatch):
    def f(mid, run, v, s):
        if v == 'gust10' and mid in ('aigfs', 'aifs', 'arpege'):
            return None
        return {'wind10': 20.0, 'gust10': 32.0}[v] * (1 if mid == 'consensus_eu' else 1 + off(mid, run) / 20)
    a = ten(monkeypatch, f).field(R, 24, 'gust')
    w = [n.startswith(('NOAA AIGFS', 'ECMWF AIFS', 'ARPEGE')) for n, _ in X.CHAINS['mwuk_ens']]
    assert np.isfinite(a).all() and sum(w) == 4 and np.allclose(a.mean(0), 32, atol=0.5)


def rainy(mid, run, v, s):
    """A wet day and a dry one in turn; one model dry throughout; MWUK with its own amounts."""
    wet = 1.0 if ((run - R).total_seconds() / 3600 + s) % 48 < 24 else 0.0
    if v == 'precip_rate':
        return 0.0 if mid == 'gdps' else wet * (1 + KINDS.index(mid) * 0.1 if mid in KINDS else 1.5)
    if v == 'precip_total':
        return None if mid != 'consensus_eu' else 1.5 * (s // 48 * 24 + min(s % 48, 24))
    return None


def test_rain_adds_up_and_the_dry_one_stays_dry(monkeypatch):
    M = ten(monkeypatch, rainy)
    last = np.zeros((10, X.CNY, X.CNX))
    for h in (3, 6, 24, 27, 48, 72, 120, 168):
        t = M.field(R, h, 'precip_total')
        assert (t >= last - 1e-3).all()
        last = t
    gdps = [n for n, _ in X.CHAINS['mwuk_ens']].index('GDPS')
    assert M.field(R, 120, 'precip_total')[gdps].max() < 0.01
    assert np.allclose(M.field(R, 48, 'precip_24h'), M.field(R, 48, 'precip_total') - M.field(R, 24, 'precip_total'), atol=0.05)
    assert abs(np.median(M.field(R, 24, 'precip_total')[:, 200, 200]) - 36) < 5                     # MWUK's 1.5 mm an hour
    with pytest.raises(KeyError):
        M.field(R, 0, 'precip_total')
    with pytest.raises(KeyError):
        M.field(R, 3, 'precip_6h')


def test_the_radars_hours_are_the_radars(monkeypatch):
    jj, ii = np.mgrid[:X.CNY, :X.CNX].astype(np.float32)
    def f(mid, run, v, s):                                                # noqa: E306
        if mid == 'consensus_eu':
            return ii * 0.01 * (1 if v == 'precip_rate' else s)
        return 4.0 if v == 'precip_rate' else None
    M = ten(monkeypatch, f, radar={'at': (R + timedelta(hours=3)).isoformat(), 'to': 9})
    a = M.field(R, 3, 'precip_rate')
    assert np.allclose(a, f('consensus_eu', R, 'precip_rate', 3)[None], atol=1e-4)                   # seen by now: the same in all ten
    b = M.field(R, 9, 'precip_rate')
    assert b.std(0).max() > 0 and b.mean() > 1                                                       # the models' own by the end
    assert X._near(3, 0) == (0, 0) and max(map(abs, X._near(3, 6))) <= 7


def test_changing_over_to_another_model_makes_no_snow(monkeypatch):
    """One model has 30 cm lying, the next 2: new snow is only what falls in either."""
    def f(mid, run, v, s):
        if v != 'snow_depth':
            return None
        return {'mo_global': 2.0, 'ifs': 30.0, 'consensus_eu': 5.0}.get(mid, 5.0)
    M = ten(monkeypatch, f)
    for h in (24, 144, 168, 180, 240):
        assert M.field(R, h, 'snow_24h').max() < 1e-3
    d = M.field(R, 24, 'snow_depth')
    assert d.min() >= 0 and abs(np.median(d[:, 50, 50]) - 5) < 1


def test_read_from_the_files_themselves(tmp_path, monkeypatch):
    """Frames as the site keeps them, of both grids: the middle cell of every square, and its value."""
    import gzip
    import struct
    from mdata import common
    monkeypatch.setattr(X, 'frames_root', lambda g: tmp_path / g)
    for mid, g in (('ukv', 'uk'), ('ifs', 'eu')):
        nx, ny = GRIDS[g]['nx'], GRIDS[g]['ny']
        q = ((np.arange(nx)[None] // 8 + np.arange(ny)[:, None] // 8) % 254).astype(np.uint8)
        head = json.dumps({'nx': nx, 'ny': ny, 'lo': -35, 'hi': 45, 'scale': 'lin'}).encode()
        d = tmp_path / g / mid / X.tag(R) / 't2'
        d.mkdir(parents=True)
        (d / '3.bin').write_bytes(gzip.compress(struct.pack('<I', len(head)) + head + q.tobytes(), 1))
        a = X.Frames().at(mid, R, 't2', 3)
        assert a.shape == (X.CNY, X.CNX)
        if g == 'eu':
            assert np.isclose(a[10, 20], -35 + 80 * int(q[31, 61]) / 254, atol=1e-3)
        else:
            assert np.isnan(a[0, 0]) and np.isfinite(a).sum() > 2000                                 # the UK's map is a small part of it
    assert grid_of('mwuk_ens') == 'eu' and frames_root is common.frames_root


def test_the_makers_know_them_and_the_fetched_list_does_not():
    assert ens.ENSEMBLES['mwuk_ens'].members == 10 and ens.ENSEMBLES['short_ens'].of == 'mix_eu'
