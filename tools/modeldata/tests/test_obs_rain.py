"""A recorded day's rain (mdata/now.py): what is added up, what is made again when the check on the radar changes, and what is left alone."""
import json
from datetime import datetime, timedelta, timezone

import numpy as np
import pytest

from mdata import live as V
from mdata import now as W
from mdata.common import write_json
from nova.hyper import echoes

UTC = timezone.utc
NY, NX = 60, 80                                            # a small country: the checks do not depend on its size
SHAPE = (NY * 2, NX * 2)


@pytest.fixture
def days(tmp_path, monkeypatch):
    """A folder of its own, and an archive with 2 mm/h all day over one block of the country."""
    monkeypatch.setattr(W, 'LIVE', tmp_path / 'live')
    monkeypatch.setattr(V, 'LIVE', tmp_path / 'live')
    monkeypatch.setattr(W, 'OBS', tmp_path / 'observed')
    monkeypatch.setattr(W, 'ukie_mask', lambda: np.ones((NY, NX), bool))
    monkeypatch.setattr(W, 'place_near', lambda x, y: 'near here')
    monkeypatch.setattr(W, 'strikes_between', lambda a, b: [])
    asked = []

    def rate(t):
        asked.append(t)
        r = np.zeros(SHAPE, np.float32)
        r[60:90, 70:110] = 2
        r[75, 95] = 90                                      # one hot cell with nothing like it round it
        r[:10] = np.nan
        return r
    monkeypatch.setattr(V, 'radar_rate', rate)
    return tmp_path, asked


def image(folder, t, mark, value=1.0):
    """An image kept on disk, made with one list of false squares or another (or before there was any)."""
    import gzip
    import struct
    head = {'nx': SHAPE[1], 'ny': SHAPE[0], 'lo': 0, 'hi': 128, 'scale': 'sqrt', **({'echoes': mark} if mark else {})}
    h = json.dumps(head).encode()
    q = np.full(SHAPE, round(254 * (value / 128) ** 0.5), np.uint8)
    p = folder / 'live' / 'radar' / f'{t:%Y%m%dT%H%M}.bin'
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(gzip.compress(struct.pack('<I', len(h)) + h + q.tobytes(), 1))
    return p


def test_a_kept_image_is_clean_only_with_the_list_of_today(days):
    folder, _ = days
    t = datetime(2026, 12, 26, 12, tzinfo=UTC)
    assert V.radar_clean(image(folder, t, echoes.made()))
    assert not V.radar_clean(image(folder, t, None)) and not V.radar_clean(image(folder, t, '2025-01-01'))
    assert not V.radar_clean(folder / 'live' / 'radar' / 'none.bin')


def test_an_image_from_before_the_list_is_made_again_and_then_kept(days):
    folder, asked = days
    t = datetime(2026, 12, 26, 12, tzinfo=UTC)
    p = image(folder, t, None)
    V.make_radar(t)
    assert len(asked) == 1 and V.radar_clean(p)
    V.make_radar(t)
    assert len(asked) == 1


def recorded(folder, day, qc, radar, **fields):
    w = folder / 'observed' / day / 'work'
    w.mkdir(parents=True)
    np.save(w / 'precip_total.npy', np.full(SHAPE, 50, np.float32))
    write_json(w / 'state.json', {'analyses': ['x'] * 90, 'radar': radar, 'stations': {'EGCC': {'tmax': 9}}, 'rain_qc': qc})
    write_json(folder / 'observed' / day / 'summary.json',
               {'day': day, 'analyses': 90, 'radar_frames': len(radar), 'fields': {'precip_total': {'value': 125.0, 'place': 'false'}, **fields}})


def test_a_day_that_is_over_gets_its_rain_made_again_and_nothing_else(days):
    folder, asked = days
    recorded(folder, '2026-12-24', 2, ['20261224T0015'] * 60, t2_max={'value': 9.5})
    assert W.mend('2026-12-24') == 96 and len(asked) == 96
    assert asked[0] == datetime(2026, 12, 24, 0, 15, tzinfo=UTC) and asked[-1] == datetime(2026, 12, 25, 0, 0, tzinfo=UTC)
    s = json.loads((folder / 'observed' / '2026-12-24' / 'summary.json').read_text())
    assert s['fields']['precip_total']['value'] == 48 and s['fields']['precip_total']['place'] == 'near here'     # 2 mm/h for 24 hours
    assert s['fields']['rain_rate_max']['value'] == 2                                                         # the hot cell is gone
    assert s['fields']['t2_max'] == {'value': 9.5} and s['radar_frames'] == 96 and s['analyses'] == 90
    assert (folder / 'observed' / '2026-12-24' / 'precip_total.bin').exists()
    assert W.mend('2026-12-24') is None                                                                       # once is enough
    st = json.loads((folder / 'observed' / '2026-12-24' / 'work' / 'state.json').read_text())
    assert st['stations'] == {'EGCC': {'tmax': 9}} and st['rain_qc'] == W.RAIN_QC


def test_where_no_radar_ever_saw_there_is_no_total(days):
    """It read "0 mm", and a place there was told it had had no rain all year."""
    folder, _ = days
    recorded(folder, '2026-12-24', 2, ['20261224T0015'] * 60)
    assert W.mend('2026-12-24') == 96
    a, _h = W.read_frame(folder / 'observed' / '2026-12-24' / 'precip_total.bin')
    assert np.isnan(a[:10]).all() and np.isfinite(a[10:]).all()
    assert a[75, 90] == pytest.approx(48, rel=0.01) and a[40, 40] == 0


def test_the_day_the_clocks_go_back_has_25_hours(days):
    folder, asked = days
    recorded(folder, '2026-10-25', 2, ['a'] * 83)
    assert W.mend('2026-10-25') == 100
    assert asked[0] == datetime(2026, 10, 24, 23, 15, tzinfo=UTC) and asked[-1] == datetime(2026, 10, 26, 0, 0, tzinfo=UTC)


def test_an_archive_that_does_not_answer_changes_nothing(days, monkeypatch):
    folder, _ = days
    recorded(folder, '2026-12-24', 2, ['a'] * 96)

    def down(t):
        raise OSError('no answer')
    monkeypatch.setattr(V, 'radar_rate', down)
    assert W.mend('2026-12-24') == 0
    s = json.loads((folder / 'observed' / '2026-12-24' / 'summary.json').read_text())
    assert s['fields']['precip_total']['value'] == 125.0


def test_a_new_check_starts_today_again_but_never_cuts_yesterday_short(days):
    """The last twelve hours are at hand: enough for this morning, not for yesterday."""
    folder, _ = days
    now = datetime(2026, 12, 27, 6, 0, tzinfo=UTC)
    times = [now - timedelta(minutes=15 * k) for k in range(47, -1, -1)]
    for t in times:
        image(folder, t, echoes.made())
    write_json(folder / 'live' / 'radar' / 'index.json', {'times': [t.isoformat() for t in times]})
    recorded(folder, '2026-12-26', 2, ['a'] * 96)
    recorded(folder, '2026-12-27', 2, ['20261227T0015'])
    assert W.fold_radar() == ['2026-12-27']
    old = json.loads((folder / 'observed' / '2026-12-26' / 'work' / 'state.json').read_text())
    assert old['rain_qc'] == 2 and len(old['radar']) == 96                                                    # mend() will do it
    assert np.load(folder / 'observed' / '2026-12-26' / 'work' / 'precip_total.npy').max() == 50
    new = json.loads((folder / 'observed' / '2026-12-27' / 'work' / 'state.json').read_text())
    assert new['rain_qc'] == W.RAIN_QC and len(new['radar']) == 24
    assert np.load(folder / 'observed' / '2026-12-27' / 'work' / 'precip_total.npy').max() == pytest.approx(6, abs=0.3)      # 1 mm/h, as kept
