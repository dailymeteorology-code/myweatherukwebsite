"""The observed hours (9 Dec 2026), for Location Weather's past hours.

The user: "make past times show as a dashed line and the dashed line should show observed data and weather ...
the past data should show the whole entire day, not only from where the model starts, also show the day before
with observed data."

The live analysis (now.py: UKV blended with the stations, the satellite and the radar) is kept only 12 hours, a
frame a quarter of an hour. Each whole hour of it goes into the day's own store here, kept KEEP_DAYS days:

    observed/<day>/hours.bin   uint8 (NY, NX, len(FIELDS), SLOTS): a place's whole day is one short read
    observed/<day>/hours.json  {nx, ny, slots, start, fields: [[name, lo, hi, scale]...], have: [slot...]}

slot = whole hours since the day's midnight in London (a day has 23, 24 or 25 of them). The values are the
frames' own 0-254 steps (255 = none), each field in its live encoding; `rain` is the radar's mean rate over the
hour to the slot's time (its four quarter-hour scans, mm in that hour), on the 2 km grid.

While the radar is down (28 Dec 2026) the hours go on, with MWUK's rain: hours.json lists those as `without_radar`. One that
was put away before all its radar images were in stays `open` ({slot: [its images then, whether its maps had theirs]}) and is
made again when there are more.
"""
from __future__ import annotations

import json
import shutil
from datetime import datetime, timedelta, timezone

import numpy as np

from .carry import amount
from .common import NX, NY, encode, read_frame, write_json
from .now import LIVE, LONDON, NOW, OBS, _mwuk, without_radar

FIELDS = (('t2', 'now_t2'), ('td2', 'now_td2'), ('wind', 'now_wind10'), ('gust', 'now_gust10'), ('wdir', 'now_wdir10'),
          ('mslp', 'now_mslp'), ('tcc', 'now_tcc'), ('vis', 'now_vis'), ('wx', 'now_wx'), ('rain', None))
RAIN_ENC = dict(lo=0, hi=100, scale='sqrt')
SLOTS = 25
KEEP_DAYS = 3
PER_CYCLE = 8


def _enc(product):
    return RAIN_ENC if product is None else NOW[product][2]


def _midnight(day: str):
    d = datetime.fromisoformat(day).replace(tzinfo=LONDON)
    return d.astimezone(timezone.utc)


def _images(t):
    """The radar's images of the hour to t that are here."""
    files = (LIVE / 'radar' / f'{t - timedelta(minutes=m):%Y%m%dT%H%M}.bin' for m in (45, 30, 15, 0))
    return [f for f in files if f.exists()]


def _rain_hour(t):
    """(mm in the hour to t, whether the radar saw it): the mean of its quarter-hour scans (at least two), 1 km -> 2 km; else
    what falls in it by MWUK (None where that has no such hour)."""
    got = []
    for f in _images(t):
        try:
            a, _ = read_frame(f)
        except Exception:
            continue
        if a.shape == (NY * 2, NX * 2):
            a = np.nanmean(a.reshape(NY, 2, NX, 2), axis=(1, 3))
        if a.shape == (NY, NX):
            got.append(a)
    if len(got) < 2:
        maps = _mwuk(t - timedelta(minutes=30), 'precip_rate')       # the hour before and t's own
        return maps and amount(*maps[:2]), False
    with np.errstate(invalid='ignore'):
        return np.nanmean(np.stack(got), axis=0), True


def _state(day):
    p = OBS / day / 'hours.json'
    try:
        return json.loads(p.read_text())
    except Exception:
        return None


def _store(day):
    d = OBS / day
    d.mkdir(parents=True, exist_ok=True)
    st = _state(day)
    b = d / 'hours.bin'
    shape = (NY, NX, len(FIELDS), SLOTS)
    if st is None or not b.exists() or b.stat().st_size != int(np.prod(shape)):
        np.full(shape, 255, np.uint8).tofile(b)
        st = {'nx': NX, 'ny': NY, 'slots': SLOTS, 'start': _midnight(day).isoformat(),
              'fields': [[n, _enc(p)['lo'], _enc(p)['hi'], _enc(p).get('scale', 'lin')] for n, p in FIELDS], 'have': []}
    return st, np.memmap(b, np.uint8, 'r+', shape=shape)


def update():
    """Every whole hour the live analysis still has and the day's store has not, or not with all of its radar: a few a cycle."""
    if not (LIVE / 'now_t2').exists():
        return 'no analysis'
    alone = without_radar()
    stamps = sorted((f.stem for f in (LIVE / 'now_t2').glob('*.bin') if f.stem.endswith('00')), reverse=True)
    done, open_ = [], {}
    for stamp in stamps:
        if len(done) >= PER_CYCLE:
            break
        t = datetime.strptime(stamp, '%Y%m%dT%H%M').replace(tzinfo=timezone.utc)
        day = t.astimezone(LONDON).date().isoformat()
        if day not in open_:
            open_[day] = _store(day)
        st, mm = open_[day]
        slot = int(round((t - datetime.fromisoformat(st['start'])).total_seconds() / 3600))
        has, was = [len(_images(t)), stamp not in alone], st.setdefault('open', {})
        if not 0 <= slot < SLOTS or (slot in st['have'] and was.get(str(slot), has) == has):
            continue
        layers, seen = [], True
        for name, p in FIELDS:
            a = None
            if p is None:
                a, seen = _rain_hour(t)
            else:
                f = LIVE / p / f'{stamp}.bin'
                if f.exists():
                    try:
                        a, _ = read_frame(f)
                    except Exception:
                        a = None
            layers.append(np.full((NY, NX), 255, np.uint8) if a is None or a.shape != (NY, NX) else encode(a, _enc(p)))
        mm[:, :, :, slot] = np.stack(layers, axis=-1)
        st['have'] = sorted(set(st['have']) | {slot})
        st['without_radar'] = sorted(set(st.get('without_radar', [])) - {slot} | (set() if seen else {slot}))
        was.pop(str(slot), None)
        if has != [4, True]:
            was[str(slot)] = has
        done.append(f'{day} {slot:02d}')
    for day, (st, mm) in open_.items():
        mm.flush()
        del mm
        write_json(OBS / day / 'hours.json', st)
    # the days past KEEP_DAYS give their hours back (their day totals stay)
    cut = (datetime.now(LONDON).date() - timedelta(days=KEEP_DAYS)).isoformat()
    for d in OBS.iterdir() if OBS.exists() else []:
        if d.is_dir() and d.name < cut and (d / 'hours.bin').exists():
            (d / 'hours.bin').unlink(missing_ok=True)
            (d / 'hours.json').unlink(missing_ok=True)
    return f'hours {done}' if done else 'hours up to date'


if __name__ == '__main__':
    print(update())
