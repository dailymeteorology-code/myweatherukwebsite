"""The three months ahead (mdata/lr_season.py): python -m pytest tools/modeldata/tests/test_lr_season.py

26 Dec 2026, the user: "also improve the outlooks for the next month and 3 months, as they seem a bit inaccurate, improve how
it sees the data, how much data it uses and what kind of data it uses". The numbers fitted to the past (lr_season.json) are
read as they are; the month they start from is made up here, so nothing is asked of the internet.
"""
import base64
import json
import os
import sys
import tempfile
from pathlib import Path

import numpy as np
import pytest

os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp(prefix='mdata-test-'))
os.environ.pop('MDATA_GRID', None)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mdata import lr_month as M, lr_season as S, lr_weeks as W              # noqa: E402

UK = (int(72 - 53), int(-2 + 25))                                           # 53N 2W on the page's grid
BOX = (slice(int(72 - 59), int(72 - 49)), slice(int(-8 + 25), int(2 + 25)))  # the British Isles
JFM = ['202701', '202702', '202703']
SHAPE = (len(M.LAT), len(M.LON))


def flat(x):
    return np.full(SHAPE, float(x), np.float32)


def got(r, k='diff'):
    """A packed field as numbers: `lo`, `hi`, `up` in %, `diff` in the page's units, or a part of it."""
    b, (a, z) = (r['pct'], r['pct_range']) if 'pct' in r else (r['anom'], r['anom_range'])
    return M._dec(b, a, z) if k == 'diff' else M._dec(r['parts'][k], a, z) if k in (r.get('parts') or {}) else M._dec(r[k], 0, 100)


def seasonal(t=0.4, p=10.0, w=-5.0, lead=6, made=True):
    """mdata.seasonal's outlook for January to March 2027, its January made from its days with these differences."""
    enc = lambda x, a, b: W.enc(flat(x), a, b)                               # noqa: E731
    old = lambda v: {'var': v, 'method': 'calibrated', 'lo': enc(30, 0, 100), 'hi': enc(10, 0, 100), 'anom': enc(-1, -5, 5), 'anom_range': [-5, 5], 'skill_uk': 0.1}  # noqa: E731

    def day(v, x):
        a, b = M.RANGES[v]
        f = {'pct': enc(x, a, b), 'pct_range': [a, b]} if v == 'w' else {'anom': enc(x, a, b), 'anom_range': [a, b]}
        return {'var': v, 'method': 'calibrated', 'made': 'days', 'lo': enc(20, 0, 100), 'hi': enc(20, 0, 100), 'up': enc(50, 0, 100), **f}
    jan = {v: day(v, x) if made else old(v) for v, x in (('t', t), ('p', p), ('w', w))}
    three = lambda ym: {'key': ym, 'months': [ym], 'vars': jan if ym == JFM[0] else {v: old(v) for v in 'tpw'}}  # noqa: E731
    out = {'updated': 'x', 'grid': {}, 'periods': [{'key': 'month', 'months': JFM[:1], 'vars': jan}, {'key': 'season', 'months': JFM, 'vars': {v: old(v) for v in 'tpw'}}],
           'months': [three(ym) for ym in JFM]}
    if made:
        out['days'] = {'run': '2026-12-26T00:00Z', 'month': {'ym': JFM[0], 'lead': lead}}
    return out


def season(o):
    return next(q for q in o['periods'] if q['key'] == 'season')['vars']


# ── the fitted numbers ───────────────────────────────────────────────────────────────────────────────
def test_the_fit_is_whole_and_small():
    f = Path(S.__file__).with_name('lr_season.json')
    assert f.stat().st_size < 1_000_000
    c = S.cal()
    ny, nx = c['vars']['t']['move'].shape[1:]
    j, i = c['at']
    assert j + ny <= len(W.RLAT) and i + nx <= len(W.RLON)
    # the box holds the whole of the page's map
    assert W.RLAT[j] >= M.LAT.max() and W.RLAT[j + ny - 1] <= M.LAT.min() and W.RLON[i] <= M.LON.min() and W.RLON[i + nx - 1] >= M.LON.max()
    for v, names in (('t', ('move', 'rate', 'left1', 'left3', 'sd3')), ('p', ('mean1', 'mean3', 'sd3')), ('w', ('mean1', 'mean3', 'sd3'))):
        x = c['vars'][v]
        for n in names:
            assert x[n].shape == (12, ny, nx) and np.isfinite(x[n]).all(), (v, n)
        assert len(x['worth']) == 12 and all(0.1 < a < 0.7 for a in x['worth'])
        assert len(x['season']['record']) == len(x['season']['gain']) == len(c['groups']) == 3 and len(x['later']) == 2
        assert [r['days'] for r in x['season']['record']] == c['groups']


def test_the_climate_has_warmed_and_goes_on_warming():
    a, b = S.warmer('202701'), S.warmer('203701')
    assert 0.3 < S.page(a)[UK] < 1.5 and (S.page(a)[BOX] > 0).all()          # least over the Atlantic north-west of Scotland
    assert 0.1 < S.page(b - a)[UK] < 1.0 and (S.page(b - a)[BOX] > 0).all()


def test_what_is_known_of_the_first_month_narrows_the_three():
    for v in 'tpw':
        k = [S.known(v, 1, d) for d in (-7, 0, 6, 11, 24)]
        assert k == sorted(k) and 1 - S.cal()['vars'][v]['worth'][0] <= k[0] < 0.95 and k[0] < k[2] <= k[-1] <= 1
        assert S.known(v, 1, None) == 1


# ── the three months from their months ───────────────────────────────────────────────────────────────
def test_the_three_months_are_their_months_put_together():
    o = S.run(seasonal(t=1.5, p=30.0, w=-12.0))
    w = S.lengths(JFM)
    m = {q['months'][0]: q['vars'] for q in o['months']}
    t = sum(a * got(m[ym]['t']) for a, ym in zip(w, JFM))
    np.testing.assert_allclose(got(season(o)['t'])[BOX], t[BOX], atol=0.06)
    for v in 'pw':                                                           # each month counts by how much it usually brings
        n = [S.page(S.cal()['vars'][v]['mean1'][int(ym[4:]) - 1]) for ym in JFM]
        d = sum(a * b * got(m[ym][v]) for a, b, ym in zip(w, n, JFM)) / sum(a * b for a, b in zip(w, n))
        np.testing.assert_allclose(got(season(o)[v])[BOX], d[BOX], atol=1.2)
        assert np.sign(got(season(o)[v])[UK]) == (1 if v == 'p' else -1)


def test_the_first_month_stays_as_it_was():
    a = seasonal(t=1.5, p=30.0, w=-12.0)
    before = json.dumps(a)
    o = S.run(a)
    assert json.dumps(a) == before                                           # what came in is not changed
    assert o['months'][0] == a['months'][0] and o['periods'][0] == a['periods'][0]
    assert [r['made'] for q in o['months'][1:] for r in q['vars'].values()] == ['days'] * 6
    assert S.run(o)['periods'] == o['periods'] and S.run(o)['months'] == o['months']      # the job runs it twice


def test_a_warmer_start_makes_a_warmer_season():
    cold, warm = season(S.run(seasonal(t=-2.0)))['t'], season(S.run(seasonal(t=2.5)))['t']
    assert got(warm)[UK] - got(cold)[UK] == pytest.approx(4.5 * 31 / 90, abs=0.06)
    assert got(warm, 'hi')[UK] > got(cold, 'hi')[UK] + 10 and got(warm, 'lo')[UK] < got(cold, 'lo')[UK] - 5
    # the parts say what it is made of, and add up to it
    for r in (cold, warm):
        np.testing.assert_allclose((got(r, 'warming') + got(r, 'first'))[BOX], got(r)[BOX], atol=0.06)
    assert got(cold, 'first')[UK] < -0.5 and got(warm, 'first')[UK] > 0.3


def test_a_month_begun_says_more_than_one_far_off():
    far, begun = season(S.run(seasonal(p=40.0, lead=20)))['p'], season(S.run(seasonal(p=40.0, lead=-5)))['p']
    assert got(begun)[UK] == pytest.approx(got(far)[UK], abs=1.1)            # the same expected, but surer of it
    assert got(begun, 'up')[UK] > got(far, 'up')[UK] and got(begun, 'lo')[UK] < got(far, 'lo')[UK]
    assert far['record']['days'] == [11, 24] and begun['record']['days'] == [-7, 0]


def test_rain_and_wind_further_ahead_are_the_normal_and_say_so():
    o = S.run(seasonal())
    for q in o['months'][1:]:
        for v in 'pw':
            r = q['vars'][v]
            for k, x in (('lo', 20), ('hi', 20), ('up', 50), ('diff', 0)):
                a = got(r, k)[BOX]
                assert np.nanmax(np.abs(a - x)) < 0.6, (q['key'], v, k)
            assert r['record']['uk']['rpss'] < 0.02 and r['record']['eu']['rpss'] < 0.02          # below what the page calls a gain
            g, (a0, a1) = np.frombuffer(base64.b64decode(r['gain']), np.uint8), S.cal()['gain_range']
            assert (a0 + g[g < 255] / 250 * (a1 - a0)).max() < 0.02
        assert (got(q['vars']['t'], 'hi')[BOX] > got(q['vars']['t'], 'lo')[BOX]).all()            # the warming


def test_without_the_first_month_it_is_the_usual():
    for a in (seasonal(made=False), {**seasonal(), 'days': {'month': {'ym': '202612', 'lead': -20}}}):
        o = S.run(a)
        r = season(o)
        assert o['three']['lead'] is None and 'first' not in r['t']['parts'] and 'first' not in r['p']['parts']
        assert abs(got(r['p'])[UK]) < 0.6 and got(r['t'])[UK] > 0.2
        assert o['months'][0] == a['months'][0]


def test_chances_are_chances_everywhere():
    o = S.run(seasonal(t=5.5, p=140.0, w=-55.0, lead=-7))
    for v in 'tpw':
        r = season(o)[v]
        lo, hi, up = (got(r, k) for k in ('lo', 'hi', 'up'))
        ok = np.isfinite(lo)
        assert ok.mean() > 0.95 and (lo + hi)[ok].max() <= 100.5 and lo[ok].min() >= 0 and np.isfinite(up[ok]).all()
        assert (np.isfinite(got(r)) == ok).all()
    assert np.isfinite(got(season(o)['t'])).all()                            # nothing missing for temperature, the map's edges included


def test_what_the_page_needs_comes_with_it():
    o = S.run(seasonal())
    three = o['three']
    assert three['months'] == JFM and three['lead'] == 6 and three['groups'] and three['gain_grid']['nx'] > 10
    for v in 'tpw':
        assert season(o)[v]['record']['uk'].keys() >= {'rpss', 'hit', 'guess', 'out', 'out_recent'}
        assert len(three['record'][v]) == 3 and len(three['later'][v]) == 2 and three['long'][v]['n'] > 100
    # temperature is better than the average of recent years and than the outlook before it
    assert three['long']['t']['uk']['new'] > three['long']['t']['uk']['old'] + 0.05
    assert all(r['uk']['rpss'] > r['uk']['recent'] + 0.05 for r in three['record']['t'])


def test_nothing_to_work_on_is_left_alone():
    assert S.run(None) is None and S.run({}) == {}
    a = {'periods': [{'key': 'month', 'months': ['202701'], 'vars': {}}]}
    assert S.run(a) is a


def test_months_across_the_new_year():
    assert S.lengths(['202612', '202701', '202702']).sum() == pytest.approx(1)
    a = S.together('t', ['202612', '202701', '202702'])
    b = [S.page(S.warmer(ym)) for ym in ('202612', '202701', '202702')]
    np.testing.assert_allclose(a['diff'], np.tensordot(S.lengths(['202612', '202701', '202702']), b, (0, 0)), atol=1e-5)


# ── the seasonal models: one that was late ───────────────────────────────────────────────────────────
def test_a_late_model_comes_in_when_its_files_do(monkeypatch, tmp_path):
    netCDF4 = pytest.importorskip('netCDF4')
    from mdata import seasonal as N
    monkeypatch.setattr(N, 'CACHE', tmp_path)
    monkeypatch.setattr(N, 'NMME_MODELS', ['CFSv2', 'NASA_GEOS5v2'])
    asked, there = [], {'CFSv2', 'ENSMEAN'}

    def get(url, timeout=0, **_):
        asked.append(url)
        name = url.split(N.NMME + '/')[1].split('/')[0]
        if name not in there:
            raise OSError('404')
        f = tmp_path / 'made.nc'
        with netCDF4.Dataset(f, 'w') as d:
            for n, x in (('ensmem', np.arange(2)), ('target', np.arange(804, 807)), ('lat', np.arange(-90, 91, 10.0)), ('lon', np.arange(0, 360, 10.0))):
                d.createDimension(n, len(x))
                d.createVariable(n, 'f8', (n,))[:] = x
            d.createVariable('fcst', 'f4', ('ensmem', 'target', 'lat', 'lon'))[:] = 2.0
        return f.read_bytes()
    monkeypatch.setattr(N, '_get', get)
    assert set(N.nmme('2026120800')) == {'CFSv2', '_cfs_clim'}
    asked.clear()
    assert set(N.nmme('2026120800')) == {'CFSv2', '_cfs_clim'}                # still late: only it is asked for
    assert asked and all('NASA_GEOS5v2' in u for u in asked)
    there.add('NASA_GEOS5v2')
    asked.clear()
    assert set(N.nmme('2026120800')) == {'CFSv2', 'NASA_GEOS5v2', '_cfs_clim'}
    assert all('NASA_GEOS5v2' in u for u in asked) and len(asked) == 2
    asked.clear()
    N.nmme('2026120800')
    assert not asked                                                         # all there: nothing more is asked for
