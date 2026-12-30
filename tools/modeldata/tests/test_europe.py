"""MWUK and MWUK SHORT over the whole of Europe (mdata/europe.py), with made-up members: the same place says the same on
both maps, no model's edge shows, the weighted middle is the plain median where every member counts in full, the rain
within windows is `pooled` where there is only one, and both are listed from the runs of their UK versions.

  python -m pytest tools/modeldata/tests/test_europe.py"""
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

from mdata import consensus as C, europe as E, mix as M, rain as R      # noqa: E402
from mdata.common import grid_meta, grid_of                             # noqa: E402
from mdata.derived import typed_rate                                    # noqa: E402
from mdata.models import MODELS                                         # noqa: E402

UTC = timezone.utc
T0 = datetime(2026, 12, 25, 6, tzinfo=UTC)
WIDE = (grid_meta('eu')['ny'], grid_meta('eu')['nx'])
UK = (grid_meta('uk')['ny'], grid_meta('uk')['nx'])


def spot(lat, lon, grid='eu'):
    """The cell of a place."""
    from mdata.common import lonlat
    lo, la = lonlat(grid)
    return np.unravel_index(np.argmin((la - lat) ** 2 + ((lo - lon) * np.cos(np.radians(lat))) ** 2), lo.shape)


LONDON, STORNOWAY, ROME, AZORES, MOSCOW = (51.5, -0.1), (58.2, -6.4), (41.9, 12.5), (38.5, -28.0), (55.8, 37.6)


# ── the UK's map on the wide one ──
def test_down_is_the_mean_of_each_cells_own():
    box, w = E.uk_block()
    a = np.full(UK, 7.0, np.float32)
    d = E.down(a)
    assert d.shape == w.shape and np.allclose(d[w > 0], 7.0)
    assert np.isnan(E.on_wide(a)[spot(*ROME)])                   # off the UK's map: nothing
    a[:, :] = np.arange(UK[1])[None, :]                          # rising eastwards: still the value of the place
    j, i = spot(*LONDON)
    ju, iu = spot(*LONDON, grid='uk')
    assert abs(E.on_wide(a)[j, i] - a[ju, iu]) < 4               # within half a wide cell (5 of the UK's)
    a[:] = 1.0
    a[ju - 1:ju + 2, iu - 1:iu + 2] = np.nan                     # a few gaps do not make one, a cell with none left does
    assert np.isfinite(E.on_wide(a)[j, i])
    a[ju - 9:ju + 10, iu - 9:iu + 10] = np.nan
    assert np.isnan(E.on_wide(a)[j, i])


def test_the_uk_counts_in_full_over_its_own_land_and_fades_at_its_maps_edge():
    w = E.place('ukv')
    for at in (LONDON, STORNOWAY, (60.8, -0.9), (51.9, -10.3), (49.9, -6.3), (60.0, -1.2), (53.3, -6.3)):
        assert w[spot(*at)] == 1, at                             # Shetland, Kerry, Scilly and Dublin too
    assert w[spot(*ROME)] == 0 and w[spot(*AZORES)] == 0
    j = spot(*LONDON)[0]
    assert np.abs(np.diff(w[j])).max() < 0.11                    # nowhere a step


def test_laid_in_is_the_uks_own_inside_and_the_wide_one_outside_with_no_step():
    out = E.laid_in(np.full(WIDE, 4.0, np.float32), np.full(UK, 8.0, np.float32))
    assert out[spot(*LONDON)] == 8 and out[spot(*ROME)] == 4
    assert np.abs(np.diff(out, axis=1)).max() < 0.5 and np.abs(np.diff(out, axis=0)).max() < 0.5
    # nothing there on the UK's map (no cloud to have a base, no fog): nothing there on this one, and no hole beyond it
    out = E.laid_in(np.full(WIDE, 4.0, np.float32), np.full(UK, np.nan, np.float32))
    assert np.isnan(out[spot(*LONDON)]) and out[spot(*ROME)] == 4 and np.array_equal(np.isnan(out), E.place('ukv') >= 0.5)


# ── the middle and the mean, by how much each counts there ──
def test_middle_is_the_median_where_all_count_in_full():
    rng = np.random.default_rng(3)
    for n in (1, 2, 3, 4, 7, 9, 10):
        A = rng.gamma(0.5, 2, (n, 40, WIDE[1])).astype(np.float32)
        A[:, 5:9, 100:140] = np.nan
        got = E.middle([np.pad(a, ((0, WIDE[0] - 40), (0, 0))) for a in A], ['gfs'] * n)[:40]
        assert np.allclose(got[~np.isnan(A[0])], np.median(A, 0)[~np.isnan(A[0])], rtol=1e-5), n
        assert np.isnan(got[6, 120])


def test_the_middle_of_a_total_is_the_uks_where_all_count_in_full():
    A = np.random.default_rng(6).gamma(0.5, 5, (9, 40, WIDE[1])).astype(np.float32)
    A[4, 3:7, 90:130] = np.nan
    got = E.middle([np.pad(a, ((0, WIDE[0] - 40), (0, 0))) for a in A], ['gfs'] * 9, core=0.5)[:40]
    assert np.allclose(got, C._middle_half(A), rtol=1e-5) and not np.allclose(got, np.nanmedian(A, 0), rtol=1e-2)


def test_no_edge_shows_where_a_model_ends():
    """ICON-EU and ARPEGE say 10 everywhere they reach, the world's models 0 to 4."""
    mids = ['gfs', 'ifs', 'mo_global', 'icon_europe', 'arpege', 'ukv']
    F = [np.full(WIDE, v, np.float32) for v in (0.0, 2.0, 4.0, 10.0, 10.0, 10.0)]
    F[5][:] = np.nan
    F[5][E.uk_block()[0]] = 10
    for f, mid in ((F[3], 'icon_europe'), (F[4], 'arpege')):
        f[E.place(mid) == 0] = np.nan
    for out in (E.middle(F, mids), E.mean(F, mids)):
        assert np.isfinite(out).all()
        assert np.abs(np.diff(out, axis=1)).max() < 1.2 and np.abs(np.diff(out, axis=0)).max() < 1.2
    m = E.middle(F, mids)
    assert m[spot(20.0, -60.0)] == 2                             # far from both: the three others' median
    assert m[spot(*LONDON)] > 6                                  # where all six are: between 4 and 10
    assert np.isnan(E.middle(F[3:5], mids[3:5], 1)[spot(20.0, -60.0)])   # and where too few are, nothing


def test_the_spread_and_the_mean_without_numba_agree(monkeypatch):
    rng = np.random.default_rng(5)
    mids = ['gfs', 'ifs', 'icon_europe', 'arpege']
    F = [rng.random(WIDE).astype(np.float32) for _ in mids]
    fast = E.middle(F, mids, 1)
    monkeypatch.setattr(E, 'njit', None)
    slow = E.middle(F, mids, 1)
    assert np.array_equal(np.isnan(fast), np.isnan(slow))
    assert np.nanmax(np.abs(fast - slow)) < 1e-4
    wide = E.middle(F, mids, 1, 0.5)
    monkeypatch.undo()
    assert np.nanmax(np.abs(E.middle(F, mids, 1, 0.5) - wide)) < 1e-4 and np.nanmax(np.abs(wide - slow)) > 0.01


# ── rain within windows ──
def _showers(seed, shape=(260, 330), wet=0.1):
    from scipy import ndimage
    rng = np.random.default_rng(seed)
    z = ndimage.gaussian_filter(rng.standard_normal(shape), 3)
    a = np.where(z > np.quantile(z, 1 - wet), np.exp((z - np.quantile(z, 1 - wet)) / z.std() * 1.2) * 0.3, 0)
    return a.astype(np.float32)


def test_pooled_near_is_pooled_where_the_rain_is_alike_everywhere():
    F = [_showers(s) for s in range(4)]
    place = R.where(F, [1] * 4)
    a, b = R.pooled(F, [1] * 4, place), R.pooled_near(F, [1] * 4, place, cells=10 ** 6)
    if R.njit is None:
        pytest.skip('no numba here')
    for r in (0.05, 0.2, 0.5, 1, 2):
        assert abs((a >= r).mean() - (b >= r).mean()) < 0.004, r
    wet = (a > 0.05) & (b > 0.05)
    assert np.corrcoef(np.log(a[wet]), np.log(b[wet]))[0, 1] > 0.99


def test_a_downpour_far_away_has_no_say():
    """Heavy rain in the west, drizzle in the east: each keeps its own rates (as one map the drizzle would be given
    some of the downpour's)."""
    if R.njit is None:
        pytest.skip('no numba here')
    F = []
    for s in range(4):
        a = _showers(s, (200, 600))
        a[:, 300:] = np.minimum(a[:, 300:], 0.4)
        a[:, :300] *= 6
        F.append(a)
    near = R.pooled_near(F, [1] * 4, R.where(F, [1] * 4), cells=60)
    assert near[:, 400:].max() < 1.0 < 5 < near[:, :200].max()
    whole = np.mean([(a[:, 400:] >= 0.1).mean() for a in F])
    assert abs((near[:, 400:] >= 0.1).mean() - whole) < 0.03


def test_two_kinds_of_ground_are_counted_apart():
    """What falls on the one stays there, however near the other is, and with one kind all over it is as without."""
    if R.njit is None:
        pytest.skip('no numba here')
    F = [_showers(s) for s in range(4)]
    F = [np.where(np.arange(330) < 150, a, 8 * a).astype(np.float32) for a in F]
    place, half = R.where(F, [1] * 4), (np.arange(330) >= 150) * np.ones((260, 1), np.float32)
    as_one = R.pooled_near(F, [1] * 4, place, cells=200)
    for all_ in (np.ones_like(half), np.zeros_like(half)):
        assert np.array_equal(R.pooled_near(F, [1] * 4, place, cells=200, kind=all_), as_one)
    apart = R.pooled_near(F, [1] * 4, place, cells=200, kind=half)
    for on in (half == 0, half == 1):
        for r in (0.1, 0.5, 2):
            want = np.mean([(a[on] >= r).mean() for a in F])
            assert abs((apart[on] >= r).mean() - want) < 0.004, r
    assert (as_one[half == 0] >= 0.5).mean() < 0.8 * (apart[half == 0] >= 0.5).mean()      # the light rain's ground goes to the heavy


def test_where_and_the_shares_by_place():
    F = [_showers(1), _showers(2)]
    assert np.array_equal(R.where(F, [1, 2]), R.where(F, [1, 2], places=[None, None]))
    ones = np.ones(F[0].shape, np.float32)
    assert np.allclose(R.where(F, [1, 2]), R.where(F, [1, 2], places=[ones, None]), atol=1e-5)
    only = R.where(F, [1, 2], places=[None, 0 * ones])            # one that counts nowhere is as if not there
    assert np.allclose(only, R.where(F[:1], [1]), atol=1e-4)


# ── the catalogue ──
def _models():
    iso = lambda h: (T0 + timedelta(hours=h)).isoformat()          # noqa: E731
    run = lambda h, last, step=1, **k: {'run': iso(h), 'steps': list(range(0, last + 1, step)), 'complete': True, **k}   # noqa: E731
    return [
        {'id': 'icon_europe', 'runs': [run(0, 120), run(-6, 120)]},
        {'id': 'mo_global', 'runs': [run(0, 69), run(-6, 168), run(-12, 69)]},
        {'id': 'arpege', 'runs': [dict(run(0, 102), complete=False), run(-6, 102), run(-12, 102)]},
        {'id': 'mix', 'runs': [run(4, 12, pair={'ukv': iso(4), 'icon': iso(0)}), run(3, 54, pair={'ukv': iso(3), 'icon': iso(0)}),
                               run(0, 54, pair={'ukv': iso(0), 'icon': iso(-6)})]}]


def test_mwuk_shorts_european_runs(tmp_path, monkeypatch):
    monkeypatch.setattr(E, 'STATE', tmp_path / 'mix_eu.json')
    now = T0 + timedelta(hours=9)
    monkeypatch.setattr(E, 'datetime', type('D', (datetime,), {'now': classmethod(lambda c, tz=None: now)}))
    e = E.short_entry(_models())
    assert e['id'] == 'mix_eu' and e['grid'] == 'eu' and set(e['variables']) == set(M.MixModel.variables)
    a, b = e['runs']                                              # the hourly run is not one of them
    iso = lambda h: (T0 + timedelta(hours=h)).isoformat()          # noqa: E731
    assert a['run'] == iso(3) and a['members'] == {'icon_europe': iso(0), 'mo_global': iso(0), 'arpege': iso(-6)}    # whole runs only
    assert b['members'] == {'icon_europe': iso(-6), 'mo_global': iso(0), 'arpege': iso(-6)} and max(b['steps']) == 54
    # who takes part stays as it was first listed, though ARPEGE's newer run is whole by now
    later = _models()
    later[2]['runs'][0]['complete'] = True
    assert E.short_entry(later)['runs'][0]['members'] == a['members']
    assert E.short_entry(later, save=False)['runs'][0]['members'] == a['members']


def test_a_run_to_the_fifth_day_goes_on_with_the_globals_longer_run(tmp_path, monkeypatch):
    """29 Dec 2026: the Met Office Global's 06Z and 18Z runs end at T+69, its 00Z and 12Z ones at T+168."""
    monkeypatch.setattr(E, 'STATE', tmp_path / 'mix_eu.json')
    now = T0 + timedelta(hours=9)
    monkeypatch.setattr(E, 'datetime', type('D', (datetime,), {'now': classmethod(lambda c, tz=None: now)}))
    iso = lambda h: (T0 + timedelta(hours=h)).isoformat()          # noqa: E731
    ms = _models()
    for r in ms[3]['runs'][1:]:
        r['steps'] = [*range(55), *range(57, 115, 3)]
    a, b = E.short_entry(ms)['runs']
    assert a['steps'][-1] == b['steps'][-1] == 114
    assert a['tails'] == {'mo_global': iso(-6)} == b['tails']      # the others have no longer run to go on with
    assert json.loads((tmp_path / 'mix_eu.json').read_text())[iso(3)]['tails'] == a['tails']
    # one that was listed before there were any gets its own; and they stay, whatever is listed later
    (tmp_path / 'mix_eu.json').write_text(json.dumps({iso(3): {'members': a['members'], 'listed': iso(4)}}))
    assert E.short_entry(ms)['runs'][0]['tails'] == a['tails']
    ms[1]['runs'] = ms[1]['runs'][:1]
    assert E.short_entry(ms)['runs'][0]['tails'] == a['tails']


def test_a_run_waits_for_its_third_model(tmp_path, monkeypatch):
    monkeypatch.setattr(E, 'STATE', tmp_path / 'mix_eu.json')
    ms = [m for m in _models() if m['id'] != 'arpege']
    for hours, listed in ((4, 0), (9, 2)):                         # five hours at most, then without it
        now = T0 + timedelta(hours=hours)
        monkeypatch.setattr(E, 'datetime', type('D', (datetime,), {'now': classmethod(lambda c, tz=None, now=now: now)}))
        assert len((E.short_entry(ms, save=False) or {'runs': []})['runs']) == listed, hours


def test_mwuk_europes_runs_are_mwuks():
    uk = {'id': 'consensus', 'runs': [{'run': T0.isoformat(), 'steps': [0, 3, 6], 'complete': True, 'tfrom': 3, 'tails': {'ukv': 'x', 'icon': 'y'},
                                       'members': {'ukv': 'a', 'icon': 'b', 'ifs': 'c'}, 'radar': {'at': 'z', 'to': 9}}]}
    e = E.consensus_entry(uk)
    r = e['runs'][0]
    assert e['id'] == 'consensus_eu' and e['grid'] == 'eu' and r['steps'] == [0, 3, 6] and r['tfrom'] == 3 and r['radar']['to'] == 9
    assert r['members'] == {'ukv': 'a', 'icon_europe': 'b', 'ifs': 'c'} and r['tails'] == {'ukv': 'x', 'icon_europe': 'y'}
    assert E.consensus_entry(None) is None


# ── the two themselves, with members made up ──
def test_mwuk_europe_says_what_mwuk_says_over_the_uk(monkeypatch):
    m = E.ConsensusEurope()
    monkeypatch.setattr(m, '_uk_own', lambda run, h, var: np.full(UK, 1.5 if var == 'precip_rate' else 80.0, np.float32))
    wet = np.zeros(WIDE, np.float32)
    wet[:, 900:] = 2.0
    monkeypatch.setattr(m, 'rates', lambda run, h: [(mid, wet, 1.0) for mid in ('ifs', 'gfs', 'gdps')])
    p, n = m.field(T0, 24, 'precip_rate', None), m.field(T0, 24, 'rain_agree', None)
    assert np.isclose(p[spot(*LONDON)], 1.5) and np.isclose(n[spot(*LONDON)], 80)
    j, i = spot(*MOSCOW)
    assert i > 900 and 1.9 < p[j, i] < 2.1 and np.isclose(n[j, i], 100)
    assert p[spot(*AZORES)] == 0 and n[spot(*AZORES)] == 0
    assert m.made['precip_rate'] == 100 * C.RAIN_MADE + E.CONS_MADE and 't850' not in m.made    # made anew whenever MWUK's is


def test_mwuk_europes_total_goes_on_when_a_member_ends(monkeypatch):
    m = E.ConsensusEurope()
    rate = {'ukv': 9.0, 'icon_europe': 6.0, 'gfs': 1.0, 'ifs': 2.0, 'aifs': 3.0, 'gdps': 4.0}
    ends = {'ukv': 30, 'icon_europe': 45}
    monkeypatch.setattr(m, 'steps', lambda run: list(range(0, 61, 3)))
    monkeypatch.setattr(m, 'members', lambda run, var, h=None: [(k, T0) for k in rate])
    monkeypatch.setattr(m, '_mstep_list', lambda mid, mrun: list(range(0, ends.get(mid, 60) + 1, 3)))
    monkeypatch.setattr(m, '_onto', lambda mid, a, straight=False: a)
    monkeypatch.setattr(m, '_raw', lambda mid, mrun, var, step: np.full(WIDE, rate[mid] * step, np.float32))
    t = {h: m.field(T0, h, 'precip_total', None) for h in (27, 30, 33, 45, 48, 60)}
    fell = lambda a, b, place: float((t[b] - t[a])[spot(*place)]) / (b - a)                     # noqa: E731
    assert fell(27, 30, LONDON) == pytest.approx((2 / 2 + 3 + 4 + 6 / 2) / 3, abs=0.01)         # the UKV's own ground: the middle half of all six
    assert fell(30, 33, LONDON) == pytest.approx(3.0)                        # without it
    assert fell(45, 48, LONDON) == pytest.approx(2.5)                        # and without ICON-EU
    assert fell(27, 30, ROME) == pytest.approx(3.0) == fell(30, 33, ROME)    # where the UKV does not reach
    assert all((t[b] >= t[a]).all() for a, b in zip((27, 30, 33, 45, 48), (30, 33, 45, 48, 60)))
    way = MODELS['consensus_eu'].made
    assert way['precip_24h'] == way['snow_total'] == 1000000 * C.TOTALS_MADE and 't850' not in way


def test_types_by_weighted_votes_and_the_ukvs_by_parts(monkeypatch):
    m = E.ConsensusEurope()
    rate = np.full(WIDE, 1.0, np.float32)
    monkeypatch.setattr(m, 'field', lambda run, h, var, prev, raw=None: rate)
    monkeypatch.setattr(m, '_status', lambda *a: (False, Path('nowhere')))
    monkeypatch.setattr(m, 'members', lambda run, var, h=None: [('ukv', T0), ('icon_europe', T0), ('ifs', T0), ('gfs', T0)])
    monkeypatch.setattr(m, '_mstep_list', lambda mid, mrun: [0, 24])
    ty = lambda shape, code: typed_rate(np.full(shape, 1.0, np.float32), np.full(shape, code, np.int32))                  # noqa: E731
    say = {'ukv': ty(UK, 5), 'icon_europe': ty(WIDE, 5), 'ifs': ty(WIDE, 5), 'gfs': ty(WIDE, 1)}
    monkeypatch.setattr(m, '_raw', lambda mid, mrun, var, step: say[mid])
    kind = lambda out, at: int(np.rint(out[spot(*at)]) - 1) // 63                                                         # noqa: E731
    out = m._ptype(T0, 24)
    assert kind(out, LONDON) == 2 and kind(out, ROME) == 2         # snow in three of four, in two of three
    say['ifs'] = ty(WIDE, 1)
    assert kind(m._ptype(T0, 24), ROME) == 0                       # one of three
    say.update(ukv=ty(UK, 3), ifs=ty(WIDE, 3), icon_europe=ty(WIDE, 1))
    out = m._ptype(T0, 24)
    assert kind(out, LONDON) == 3 and kind(out, ROME) == 0         # ice in two of four, in one of three


def test_mwuk_short_europe(monkeypatch):
    m = E.ShortEurope()
    assert set(m.variables) == set(M.MixModel.variables) and grid_of(m.id) == 'eu'
    assert m.made['precip_rate'] == 100 * M.RAIN_MADE + E.SHORT_MADE and 't2' not in m.made
    monkeypatch.setattr(m, 'members', lambda run, var, h=None: [('icon_europe', T0), ('mo_global', T0), ('arpege', T0)])
    monkeypatch.setattr(m, '_member', lambda mid, mrun, var, lead: np.full(WIDE, {'icon_europe': 6.0, 'mo_global': 9.0, 'arpege': 3.0}[mid], np.float32))
    monkeypatch.setattr(m, '_raw', lambda mid, mrun, var, step: np.full(WIDE, {'icon_europe': 6.0, 'mo_global': 9.0, 'arpege': 3.0}[mid] * step, np.float32))
    monkeypatch.setattr(m, '_mstep_list', lambda mid, mrun: list(range(0, 61)))
    monkeypatch.setattr(m, 'steps', lambda run: list(range(0, 55)))
    monkeypatch.setattr(m, '_short', lambda run, h, var: np.full(UK, 20.0, np.float32))
    out = m.field(T0 + timedelta(hours=3), 6, 't2', None)
    assert out[spot(*LONDON)] == 20 and np.isclose(out[spot(*ROME)], 6)            # MWUK SHORT itself, and the mean of three
    assert np.isclose(out[spot(25.0, -60.0)], 9)                                   # out on the ocean: the Met Office Global alone
    total = m.field(T0 + timedelta(hours=3), 6, 'precip_total', None)              # since this run's own time, not the members'
    assert np.isclose(total[spot(*ROME)], 6 * 6)


def test_mwuk_short_europes_total_never_jumps(monkeypatch):
    """To the fifth day: past T+66 the Global's longer run goes on (one with twice the rain so far), and ARPEGE ends at T+99."""
    m, run = E.ShortEurope(), T0 + timedelta(hours=3)
    before = T0 - timedelta(hours=6)
    steps = [*range(55), *range(57, 118, 3)]
    rate = {('icon_europe', T0): 6.0, ('mo_global', T0): 9.0, ('mo_global', before): 18.0, ('arpege', T0): 3.0}
    ends = {('mo_global', T0): 69, ('arpege', T0): 102}
    monkeypatch.setattr(m, 'steps', lambda r: steps)
    monkeypatch.setattr(m, 'members', lambda r, var, h=None: [('icon_europe', T0), ('mo_global', T0), ('arpege', T0), ('mo_global', before)])
    monkeypatch.setattr(m, '_mstep_list', lambda mid, mrun: list(range(0, ends.get((mid, mrun), 126) + 1, 3 if mid != 'arpege' else 1)))
    monkeypatch.setattr(m, '_raw', lambda mid, mrun, var, step: np.full(WIDE, rate[mid, mrun] * step, np.float32))
    monkeypatch.setattr(m, '_short', lambda r, h, var: np.full(UK, 20.0, np.float32))
    t = {h: m.field(run, h, 'precip_total', None) for h in (0, 54, 66, 69, 96, 99, 102, 117)}
    fell = lambda a, b, place: float((t[b] - t[a])[spot(*place)]) / (b - a)                     # noqa: E731
    assert t[0][spot(*ROME)] == 0 and fell(0, 66, ROME) == pytest.approx(6.0)
    assert fell(66, 69, ROME) == pytest.approx(9.0) == fell(69, 99, ROME)    # (6 + 18 + 3) / 3: what falls from there on, not its total by then
    assert fell(99, 102, ROME) == pytest.approx(12.0) == fell(102, 117, ROME)
    assert fell(0, 66, (25.0, -60.0)) == pytest.approx(9.0) and fell(66, 117, (25.0, -60.0)) == pytest.approx(18.0)          # out on the ocean
    assert t[117][spot(*LONDON)] == 20


def test_icon_is_read_by_its_other_table_past_its_hourly_steps(monkeypatch):
    """By MWUK SHORT Europe as by MWUK SHORT; MWUK Europe's is of all its hours together."""
    assert E.ShortEurope.often('icon_europe', 77) == E.AS_OFTEN['icon_europe'] == E.ConsensusEurope.often('icon_europe', 99)
    late = E.ShortEurope.often('icon_europe', 78)
    assert late == E.ICON_3H and (np.diff(late) > 0).all() and late[0] > E.AS_OFTEN['icon_europe'][0] and late[-1] < E.AS_OFTEN['icon_europe'][-1]
    assert E.ShortEurope.often('mo_global', 99) == E.AS_OFTEN['mo_global']
    m = E.ShortEurope()
    monkeypatch.setattr(m, 'members', lambda run, var, h=None: [('icon_europe', T0), ('arpege', T0)])
    monkeypatch.setattr(m, '_rate', lambda mid, mrun, lead, var='precip_rate': np.full(WIDE, 0.22, np.float32))
    wet = {h: {mid: float(a.max()) for mid, a, _ in m.rates(T0, h)} for h in (75, 78)}
    assert wet[75]['icon_europe'] > 0 and wet[78]['icon_europe'] == 0 and wet[75]['arpege'] == wet[78]['arpege'] > 0


def test_the_met_office_global_bows_out_as_its_hours_end(monkeypatch):
    m = E.ShortEurope()
    assert m.share('icon_europe', 50, 56) == m.share('arpege', 50, 56) == 1
    at = lambda h, place: float(np.broadcast_to(m.share('mo_global', h, h + 3), WIDE)[spot(*place)])                      # noqa: E731
    s = [at(h, ROME) for h in range(38, 55)]
    assert s[0] == 1 and s[-1] == 0 and max(np.abs(np.diff(s))) < 0.12
    assert at(54, (25.0, -60.0)) == 1 and m.share('mo_global', 57, 60) == 1       # out of the others' reach; its own three-hourly steps
    # there its nearest map stands in, so no hour is left without rain
    monkeypatch.setattr(m, '_mstep_list', lambda mid, mrun: list(range(55)) + [57, 60])
    monkeypatch.setattr(m, '_raw', lambda mid, mrun, var, step: np.full(WIDE, float(step), np.float32))
    assert [m._rate('mo_global', T0, h)[0, 0] for h in (54, 55, 56, 57)] == [54, 54, 57, 57]
    with pytest.raises(KeyError):
        m._rate('mo_global', T0, 63)
    monkeypatch.setattr(m, 'members', lambda run, var, h=None: [('icon_europe', T0), ('mo_global', T0), ('arpege', T0)])
    monkeypatch.setattr(C.ConsensusModel, '_rate', lambda self, mid, mrun, lead, var='precip_rate': np.where(
        np.ones(WIDE) if E.place(mid) is None else E.place(mid) > 0, np.float32(1.0), np.float32(np.nan)))
    for h in (44, 50, 53, 54, 57):
        out = m.fall(T0, h, 'precip_rate')
        assert np.isfinite(out).all() and out.min() > 0.3, h


def test_nothing_is_marked_as_the_uks_layer_until_it_is_whole(tmp_path, monkeypatch):
    m = E.ConsensusEurope()
    monkeypatch.setattr(E, 'frames_root', lambda grid: tmp_path / grid)
    d = tmp_path / 'uk' / 'consensus' / f'{T0:%Y%m%dT%H%MZ}' / 'precip_rate'
    d.mkdir(parents=True)
    say = lambda **k: (d / 'status.json').write_text(json.dumps(dict({'state': 'complete', 'made': C.RAIN_MADE, 'steps': [0, 3, 6]}, **k)))   # noqa: E731
    say()
    assert m._status('consensus', T0, 'precip_rate') == (True, d) and not m._status('consensus', T0, 'precip_rate', 4)[0]
    for k in ({'state': 'running'}, {'made': None}, {'made': C.RAIN_MADE - 1}):
        say(**k)
        assert not m._status('consensus', T0, 'precip_rate')[0], k
