"""The right-now analysis (mdata/now.py): what the airports report is spread round them, but not what is only a matter of timing."""
import json
from datetime import datetime, timedelta, timezone

import numpy as np
import pytest

from mdata import fog, now as W
from mdata.common import NX, NY, write_frame, write_json
from mdata.models import VARIABLES

L, L2 = W.SPREAD['t2'][0], W.SECOND_KM['t2']


def front(col, warm=13., cold=8.):
    """Cold air west of a column, warm east of it."""
    f = np.full((NY, NX), warm, np.float32)
    f[:, :col] = cold
    return f


def test_a_front_a_little_late_makes_no_air_warmer_than_either_side_of_it():
    before, at, after = front(300), front(400), front(480)
    rng = (np.minimum.reduce([before, at, after]), np.maximum.reduce([before, at, after]))
    # the front is really still at column 370: two airports the UKV has in the cold air report the warm
    obs = [(375.5, 400.5, 13.), (385.5, 420.5, 13.), (300.5, 400.5, 8.), (520.5, 400.5, 13.)]
    A = W.two_passes(obs, at, L, L2)
    assert A[405, 402] > 15                                       # what it was: 13 in the UKV, and the airports' five degrees on top
    B = W.in_time(A, obs, rng, L, L2)
    assert abs(B[405, 402] - 13) < 0.05                           # no warmer than the air ahead of the front
    assert B[400, 375] > 11.5                                     # and the airports the front has not reached stay warm
    assert B.min() > 7.95 and B.max() < 13.05


def test_a_steady_difference_is_corrected_in_full():
    at = np.full((NY, NX), 10., np.float32)
    obs = [(400.5, 400.5, 12.), (420.5, 410.5, 12.), (380.5, 395.5, 11.)]
    A = W.two_passes(obs, at, L, L2)
    assert 11.5 < A[400, 400] < 12.1
    np.testing.assert_allclose(W.in_time(A, obs, (at, at), L, L2), A, atol=1e-4)


def test_a_front_in_air_that_is_warmer_all_round_keeps_the_warmth():
    before, at, after = front(300), front(400), front(480)
    rng = (np.minimum.reduce([before, at, after]), np.maximum.reduce([before, at, after]))
    obs = [(385.5, 420.5, 14.), (420.5, 400.5, 14.), (440.5, 410.5, 14.)]      # a degree more than the UKV has anywhere
    B = W.in_time(W.two_passes(obs, at, L, L2), obs, rng, L, L2)
    assert 13.6 < B[405, 422] < 14.1


def test_the_range_over_the_hour(monkeypatch):
    t0 = datetime(2026, 12, 26, 13, tzinfo=timezone.utc)
    hours = {t0 - timedelta(hours=1): 12., t0: 9., t0 + timedelta(hours=1): 10.}
    monkeypatch.setattr(W, 'ukv_hour', lambda V, only=None: {'t2': np.full((NY, NX), hours[V], np.float32)})
    lo, hi = W.hour_range(t0, ('t2',))['t2']
    assert (lo[0, 0], hi[0, 0]) == (9, 12)
    lo, hi = W.hour_range(t0 + timedelta(minutes=30), ('t2',))['t2']           # an hour back is 12:30, between 12 and 9
    assert (lo[0, 0], hi[0, 0]) == (9, 10.5)
    assert W.hour_range(t0 + timedelta(hours=3), ('t2',)) == {}                 # hours the UKV has not: no limit


def vis_run(root, tag, hours, made=fog.MADE):
    """A run of MWUK with so many km everywhere at some hours."""
    d = root / 'consensus' / tag / 'vis'
    for h, km in hours.items():
        write_frame(d / f'{h}.bin', np.full((NY, NX), km, np.float32), VARIABLES['vis'], {})
    write_json(d / 'status.json', {'state': 'complete', 'made': made})


def test_mwuks_visibility_at_a_time(monkeypatch, tmp_path):
    monkeypatch.setattr(W, 'frames_root', lambda grid: tmp_path)
    at = lambda *t: W.mwuk_vis(datetime(2026, 12, 26, *t, tzinfo=timezone.utc))          # noqa: E731
    assert at(12) is None
    vis_run(tmp_path, '20261226T0600Z', {h: 20. for h in range(0, 13)})
    vis_run(tmp_path, '20261226T0900Z', {3: 0.2, 4: 0.8, 5: 5.})
    assert abs(at(12)[5, 5] - 0.2) < 0.02 and abs(at(12, 30)[5, 5] - 0.4) < 0.03         # between two hours by its logarithm: not 0.5
    assert abs(at(13)[5, 5] - 0.8) < 0.03 and at(12).dtype == np.float32
    assert abs(at(14, 15)[5, 5] - 20) < 0.3                                              # past its newest hours the run before
    assert at(19) is None and at(5) is None
    vis_run(tmp_path, '20261226T1200Z', {0: 50., 1: 50.}, made=None)                     # made the old way: left alone
    assert abs(at(12)[5, 5] - 0.2) < 0.02


def test_the_airports_in_fog_are_noted():
    a = lambda km, wx='', **k: {'lat': 51.8747, 'lon': -0.3683, 'elev': 160, 'vis': km, 'wx': wx, **k}                # noqa: E731
    near = {'EGGW': a(0.0), 'EGSS': a(1.2, 'BR'), 'EGLL': a(10.), 'EGNM': a(None, 'FG', lat=53.8659, lon=-1.6606, elev=None), 'EGHI': a(None)}
    assert W.in_fog(near) == [[51.875, -0.368, 160], [53.866, -1.661, None]]
    assert W.in_fog({}) == []


def test_the_live_visibility_is_mwuks_held_to_the_reports(monkeypatch):
    monkeypatch.setattr(W, '_orog', lambda: None)
    t2, td2 = np.full((NY, NX), 4., np.float32), np.full((NY, NX), 3.6, np.float32)
    mine = np.full((NY, NX), 30., np.float32)
    mine[:, :300] = 0.4                                                                  # fog in the west by MWUK
    near = {'A': {'id': 'A', 'gx': 600.5, 'gy': 500.5, 'vis': 0.3, 'elev': None, 'wx': 'FG'}}
    a = W.analyse_vis(mine, near, t2, td2)
    assert a[500, 100] < 0.5 and a[500, 600] < 1 and a[100, 900] > 25


# ── without the radar (28 Dec 2026) ──────────────────────────────────────────
UTC = timezone.utc
SMALL = (60, 80)


def rain_run(root, tag, maps):
    """A run of MWUK with these maps of rain at its hours."""
    d = root / 'consensus' / tag / 'precip_rate'
    for h, a in maps.items():
        write_frame(d / f'{h}.bin', a, VARIABLES['precip_rate'], {})
    write_json(d / 'status.json', {'state': 'complete'})


def band(col, wide=12, shape=(240, 320)):
    """Rain in a band down the map, with something in it to follow."""
    j, i = np.meshgrid(np.arange(shape[0]), np.arange(shape[1]), indexing='ij')
    a = np.clip(1 - np.abs(i - col - 10 * np.sin(j / 23)) / wide, 0, 1) * (4 + 2 * np.sin(j / 9))
    return a.astype(np.float32)


def test_the_rain_without_the_radar_is_mwuks_and_moves_between_its_hours(monkeypatch, tmp_path):
    monkeypatch.setattr(W, 'frames_root', lambda grid: tmp_path)
    at = lambda *t: W.rain_at(datetime(2026, 12, 26, *t, tzinfo=UTC))           # noqa: E731
    assert at(16, 0) is None
    rain_run(tmp_path, '20261226T1200Z', {4: band(100), 5: band(130)})
    where = lambda a: float((np.nan_to_num(a).sum(0) * np.arange(a.shape[1])).sum() / np.nan_to_num(a).sum())       # noqa: E731
    np.testing.assert_allclose(at(16, 0), band(100), atol=0.15)
    assert abs(where(at(16, 30)) - 115) < 2 and abs(where(at(16, 45)) - 122.5) < 2
    assert np.nanmax(at(16, 30)) > 4.5                                           # one band, not two halves of one
    assert at(17, 15) is None                                                    # the run has no 18:00 yet
    rain_run(tmp_path, '20261226T1500Z', {0: band(40)})                          # a newer run that is still being made
    assert abs(where(at(16, 30)) - 115) < 2


class Lane:
    """The live lane in a folder of its own, by a clock of its own. The analysis notes what it was asked for."""
    def __init__(self, folder, monkeypatch):
        self.live, self.obs, self.clock, self.done = folder / 'live', folder / 'observed', None, []
        for name, to in (('LIVE', self.live), ('OBS', self.obs), ('CACHE', self.live / '_ukv')):
            monkeypatch.setattr(W, name, to)
        lane = self

        class Clock(datetime):
            @classmethod
            def now(cls, tz=None):
                return lane.clock.astimezone(tz) if tz else lane.clock
        monkeypatch.setattr(W, 'datetime', Clock)
        monkeypatch.setattr(W, 'metars', lambda hours: [])
        monkeypatch.setattr(W, 'analyse', self.analyse)
        monkeypatch.setattr(W, 'type_frames', self.type_frames)
        monkeypatch.setattr(W, 'fold_radar', lambda: [])
        monkeypatch.setattr(W, 'update_day', self.update_day)
        from mdata import live
        monkeypatch.setattr(live, 'catalog', lambda: None)

    def image(self, *stamps):
        for s in stamps:
            write_frame(self.live / 'radar' / f'{s}.bin', np.ones(SMALL, np.float32), dict(lo=0, hi=128, scale='sqrt'), {'k': 0.5})
        times = sorted(f.stem for f in (self.live / 'radar').glob('*.bin'))
        write_json(self.live / 'radar' / 'index.json', {'times': [datetime.strptime(s, '%Y%m%dT%H%M').replace(tzinfo=UTC).isoformat() for s in times]})

    def seen(self, t):
        return (self.live / 'radar' / f'{t:%Y%m%dT%H%M}.bin').exists()

    def analyse(self, t, reports):
        radar = self.seen(t)
        self.done.append((f'{t:%H%M}', radar))
        A = {p[4:]: np.full(SMALL, 5, np.float32) for p in W.NOW if radar or p != 'now_ptype'}
        return A, {'radar': radar, 'type_made': W.PHASE_MADE}, {}, ({'radar_type': np.zeros(SMALL, np.float32)} if radar else {})

    def type_frames(self, t, model_ok=False, reports=None):
        assert self.seen(t)
        for p in W.RADARS:
            write_frame(self.live / p / f'{t:%Y%m%dT%H%M}.bin', np.zeros(SMALL, np.float32), W.RADAR_TYPE_ENC, {'type_made': W.PHASE_MADE})
        return True

    def update_day(self, t, A, near):
        f = self.obs / t.astimezone(W.LONDON).date().isoformat() / 'work' / 'state.json'
        was = json.loads(f.read_text())['analyses'] if f.exists() else []
        write_json(f, {'analyses': sorted({*was, f'{t:%Y%m%dT%H%M}'})})

    def run(self, h, m, day=26):
        """What an update at this time of the day makes."""
        self.clock, self.done = datetime(2026, 12, day, h, m, tzinfo=UTC), []
        W.update()
        return self.done

    def index(self, p):
        j = json.loads((self.live / p / 'index.json').read_text())
        return [t[11:16] for t in j['times']], [t[11:16] for t in j.get('without_radar', [])]


@pytest.fixture
def lane(tmp_path, monkeypatch):
    lane = Lane(tmp_path, monkeypatch)
    lane.image(*(f'20261226T{h:02d}{m:02d}' for h in range(0, 14) for m in (0, 15, 30, 45)), '20261226T1400', '20261226T1415')
    while lane.run(14, 21):
        pass
    return lane


def test_the_maps_of_now_go_on_when_the_radar_stops(lane):
    assert lane.index('now_t2') == lane.index('radar_type')                     # every scan of the last twelve hours
    assert lane.index('now_t2')[0][-1] == '14:15' and not lane.index('now_t2')[1]
    assert lane.run(14, 41) == []                                               # the image of 14:30 may still come
    assert lane.run(14, 43) == [('1430', False)]
    assert lane.run(14, 45) == []
    assert lane.run(15, 28) == [('1515', False), ('1500', False), ('1445', False)]
    times, alone = lane.index('now_t2')
    assert times[-1] == '15:15' and alone == ['14:30', '14:45', '15:00', '15:15'] and lane.index('now_wx') == (times, alone)
    assert lane.index('radar_type')[0][-1] == '14:15' and lane.index('now_ptype')[0][-1] == '14:15'          # what the radar would have seen, nobody knows


def test_what_was_made_without_the_radar_is_made_again_with_it(lane):
    lane.run(15, 28)
    lane.image('20261226T1445', '20261226T1500')
    assert lane.run(15, 30) == [('1500', True), ('1445', True)]
    assert lane.run(15, 32) == []
    assert lane.index('now_wx')[1] == ['14:30', '15:15']
    lane.image('20261226T1530')
    assert lane.run(15, 37) == [('1530', True)]                                 # the radar is back: no waiting
    assert lane.index('radar_type')[0][-3:] == ['14:45', '15:00', '15:30']


def test_a_long_outage_keeps_the_last_radar_maps_and_the_last_twelve_hours_of_now(lane):
    for day, h in [*((26, h) for h in range(15, 24)), *((27, h) for h in range(4))]:
        while lane.run(h, 13, day=day):
            pass
    times, alone = lane.index('now_t2')
    assert times[-1] == '03:00' and len(times) == 49 and alone == times
    assert lane.index('radar_type')[0] == [f'{h:02d}:{m:02d}' for h in range(2, 15) for m in (0, 15, 30, 45)][1:-2]
    lane.image('20261227T0300')
    assert lane.run(3, 21, day=27)[0] == ('0300', True)
