"""Snow Watch over chosen days (server/snowwatch/days.py and days_fine.py): each day by itself, from the newest run that had all of it."""
import json
import os
import sys
from pathlib import Path

import numpy as np
import pytest

HERE = Path(__file__).resolve().parents[3] / 'server' / 'snowwatch'


@pytest.fixture(scope='module')
def M(tmp_path_factory):
    """The modules with an event of their own, so that the tests do not change with what is watched."""
    f = tmp_path_factory.mktemp('event') / 'event.json'
    f.write_text(json.dumps(dict(id='two-days', kind='days', name='Two days', about='', days='', dates=['2027-01-02', '2027-01-03'], main='2027-01-03', totals=['2027-01-02T00:00Z', '2027-01-04T00:00Z'],
                                 runs=['2027-01-01T00:00Z', '2027-01-03T00:00Z'], ends='2027-01-04T00:00Z', places=[['Leeds', 53.8, -1.55]])), encoding='utf-8')
    was, names = os.environ.get('SNOWWATCH_EVENT'), ('engine', 'fine', 'days', 'days_fine')
    os.environ['SNOWWATCH_EVENT'] = str(f)
    for n in names:
        sys.modules.pop(n, None)
    sys.path.insert(0, str(HERE))
    import days
    import days_fine
    yield days, days_fine
    sys.path.remove(str(HERE))
    for n in names:
        sys.modules.pop(n, None)
    os.environ.pop('SNOWWATCH_EVENT') if was is None else os.environ.__setitem__('SNOWWATCH_EVENT', was)


def write(Y, folder, name, ens, run, flakes, members=2):
    """A part as engine.py leaves it: so much melted snow in mm at each of SIX, everywhere, at two degrees below zero."""
    E, shape = Y.E, (members, len(Y.E.SIX), len(Y.E.LB), len(Y.E.NB))
    a = np.broadcast_to(np.array(flakes, 'f4')[None, :, None, None], shape)
    nan = np.full(shape, np.nan, 'f4')
    d = Path(folder) / 'parts'
    d.mkdir(exist_ok=True)
    np.savez(d / f'{name}.npz', flakes=a, fell=a, deep=nan, water=nan, t2=np.full(shape, -2, 'f4'), gust=nan[:, 1:])
    (d / f'{name}.json').write_text(json.dumps(dict(v=E.V, event=E.EVENT['id'], ens=ens, run=run)), encoding='utf-8')


def test_a_day_comes_from_the_newest_run_that_had_all_of_it(M, tmp_path):
    Y, _ = M
    n = len(Y.E.SIX)
    assert n == 9 and Y.FROM == [0, 4]
    write(Y, tmp_path, 'aifs-2027-01-02', 'aifs', '2027-01-01T18:00Z', [0, 2, 2, 2, 2, 2, 2, 2, 2])
    write(Y, tmp_path, 'aifs', 'aifs', '2027-01-02T12:00Z', [0, 0, 0, 0, 0, 0, 5, 5, 5])
    sat, sun = Y.of_day(tmp_path, 'aifs', 0), Y.of_day(tmp_path, 'aifs', 1)
    assert (sat[0]['run'], sun[0]['run']) == ('2027-01-01T18:00Z', '2027-01-02T12:00Z')
    assert sat[1]['flakes'].shape[1] == 5 and sat[1]['gust'].shape[1] == 4
    # the new snow of each day is its own: 2 mm on the first, 5 on the second
    assert Y.E.rise(Y.E.lying('aifs', sat[1]))[0].max() == pytest.approx(2)
    assert Y.E.rise(Y.E.lying('aifs', sun[1]))[0].max() == pytest.approx(5)
    assert Y.of_day(tmp_path, 'ifs', 1) is None


def test_both_days_are_put_together(M, tmp_path):
    Y, _ = M
    write(Y, tmp_path, 'icon', 'icon', '2027-01-01T12:00Z', [0, 0, 0, 0, 0, 10, 20, 20, 20], Y.E.ENSEMBLES['icon'][1])
    Y.join(tmp_path)
    latest, days, cells = (json.loads((tmp_path / f).read_text(encoding='utf-8')) for f in ('latest.json', 'days.json', 'cells.json'))
    assert latest['kind'] == 'days' and latest['forecasts'] == 40 and latest['sources'][0]['runs'] == ['2027-01-01T12:00Z'] * 2
    assert [max(d['p5']) for d in days['days']] == [0, 100] and [s['fall'][0] for s in days['days'][1]['six']] == [100, 100, 0, 0]
    assert len(cells['hours']) == 8 and cells['history'][0]['cells'][1][0] == 100
    a = np.fromfile(tmp_path / cells['file'], '<i2').reshape(len(cells['cells']), 40, -1)
    assert a.shape[2] == sum(n for _, n, _ in cells['of']) and (a[:, :, 0] == 0).all() and (a[:, :, 1] == 780).all()      # 20 mm at -2 degrees: 7.8 cm


def test_regions_count_the_forecasts_by_how_much_of_them_is_white(M):
    _, D = M
    k = D.IDS.index('wales') + 1
    at = np.flatnonzero(D.REGION == k)
    snow, bits = np.zeros((4, len(D.REGION)), 'f4'), np.zeros((2, len(D.REGION)), 'u1')
    snow[0, at] = 3
    snow[1, at[:len(at) // 4]] = 3
    bits[0, at] = 0b100
    r = next(x for x in D.regions(np.full(4, .25, 'f4'), snow, bits, snow[0]) if x['id'] == 'wales')
    assert r['pct'] == [25, 25, 50] and r['low'] == 3 and r['when'] == [0, 0, 50, 0, 0, 0, 0, 0]
    assert sorted(D.IDS) == sorted(set(D.IDS)) and len(D.IDS) == 12


def test_a_small_map_keeps_the_sea_apart_from_no_chance(M):
    _, D = M
    b = np.frombuffer(__import__('base64').b64decode(D.small(np.full(len(D.REGION), 40.))), 'u1')
    assert len(b) == (D.Q.NY // D.SMALL) * (D.Q.NX // D.SMALL) and set(np.unique(b)) == {40, 255}
