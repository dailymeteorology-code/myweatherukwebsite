"""The MJO for the next five weeks: is it weak, or over which part of the tropics, and how sure that is (26 Dec 2026).

    python -m mdata.lr_mjo [YYYY-MM-DD]          the forecast from that GEFS 00Z run (the newest whole one without a date)

The MJO is followed with the RMM index of Wheeler and Hendon (2004): the winds near the ground (850 hPa) and high up (200 hPa)
and the heat given off to space (OLR, low over tall storm clouds), each averaged over 15S-15N, put on two patterns. Our own
patterns are made from 1979-2001 in mdata/mjo.py and kept here in mdata/lr_mjo.json. Until today the forecast also needed three
records of what had been measured (OLR, Reanalysis 1, GFS's analyses), two of them from NOAA PSL, whose service has been down for
days at a time, and it read every member four times a day. Now everything comes from GEFS itself (AWS):

1. the 31 members of the newest whole 00Z run, at days 1, 2, 4, 6 ... 34, one field of each kind a day: an eighth of what was read;
2. what is usual for the last 120 days, which the index leaves out, from the first day of every run in those days (their ensemble
   mean; kept, so a day is read once). GEFS's own leaning at the start of a run goes out with it;
3. the drift: GEFS pulls the MJO towards the western Pacific as a run goes on. That is measured on its runs since October 2020
   against the Bureau of Meteorology's index, by range and time of year, and taken out, and what is left is drawn in by as much as
   it has been worth. The members are spread round their corrected mean as widely as the forecasts have missed;
4. each week gets five chances: that the MJO is weak (an index below 1), or active over the Indian Ocean (phases 2 and 3),
   Indonesia (4 and 5), the western Pacific (6 and 7) or the Americas and Africa (8 and 1), with the usual ones beside them.

The record of the tests (each July-June year forecast with a fit made without it) and what has followed in the UK in winter
after each of the four are in mdata/lr_mjo.json too.
"""
from __future__ import annotations

import concurrent.futures as cf
import json
import sys
import time
import traceback
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path

import numpy as np

from .common import DATA
from .mjo import FIELDS, GEFS_BUCKET, _grib_fields, _harm

FIT = Path(__file__).with_name('lr_mjo.json')
FIRST = DATA / 'climate' / 'mjo' / 'first_days.npz'
LEADS = [1] + list(range(2, 35, 2))
WINDOW = 120                                             # the days before whose mean is taken off
ENOUGH = 90                                              # so many of them must be there
MEMBERS = ['gec00'] + [f'gep{m:02d}' for m in range(1, 31)]
WEEKS = [[1, 2, 4, 6], [8, 10, 12, 14], [16, 18, 20], [22, 24, 26, 28], [30, 32, 34]]   # the leads each week is made of
REGION = {2: 1, 3: 1, 4: 2, 5: 2, 6: 3, 7: 3, 8: 4, 1: 4}   # phase -> Indian Ocean, Indonesia, western Pacific, Americas and Africa
EPOCH = date(1979, 1, 1).toordinal()


@lru_cache(maxsize=1)
def fit():
    return json.loads(FIT.read_text(encoding='utf-8'))


def log(*a):
    print('[lr_mjo]', *a, file=sys.stderr, flush=True)


# ── the index ──
@lru_cache(maxsize=1)
def _patterns():
    P = fit()['patterns']
    return (np.stack([np.asarray(P['clim'][f], float) for f in FIELDS]), np.array([P['norm'][f] for f in FIELDS], float),
            np.asarray(P['eof'], float), np.asarray(P['pc_std'], float), np.exp(-1j * np.radians(P['turn'])))


def usual_fields(day: date):
    """What is usual on a day of the year, (3, 144): the mean and three harmonics of 1979-2001."""
    return np.einsum('k,fkx->fx', _harm(np.array([day.toordinal() - EPOCH]))[0], _patterns()[0])


def index(x):
    """Departures (..., 3, 144) -> the index as RMM1 + i RMM2."""
    _, norm, eof, sd, turn = _patterns()
    r = (x / norm[:, None]).reshape(x.shape[:-2] + (432,)) @ eof.T / sd
    return (r[..., 0] + 1j * r[..., 1]) * turn


def members_index(run: date, x, first):
    """A run's fields (members, leads, 3, 144) and the first days of the runs before it {day they are for: (3, 144)} -> (members, leads)."""
    a = x - np.stack([usual_fields(run + timedelta(days=d)) for d in LEADS])
    days = np.arange(1, LEADS[-1] + 1)
    i = np.searchsorted(LEADS, days)
    lo, hi = np.maximum(i - 1, 0), i
    w = np.where(hi == lo, 1.0, (days - np.take(LEADS, lo)) / np.maximum(np.take(LEADS, hi) - np.take(LEADS, lo), 1))
    daily = a[:, lo] * (1 - w)[:, None, None] + a[:, hi] * w[:, None, None]            # the days between are drawn straight across
    so_far = np.cumsum(daily, axis=1)
    past = {d: f - usual_fields(d) for d, f in first.items() if d <= run}
    out = np.zeros(a.shape[:2], complex)
    for j, lead in enumerate(LEADS):
        t = run + timedelta(days=lead)
        before = [f for d, f in past.items() if d >= t - timedelta(days=WINDOW)]
        mean = np.mean(before, axis=0) * (WINDOW - lead + 1)
        if lead > 1:
            mean = mean + so_far[:, lead - 2]
        out[:, j] = index(a[:, j] - mean / WINDOW)
    return out


# ── the reads ──
def _file(run: date, member, lead):
    """One member's three fields on one day: the winds at 00Z, the OLR of the six hours before."""
    url = f'{GEFS_BUCKET}/gefs.{run:%Y%m%d}/00/atmos/pgrb2ap5/{member}.t00z.pgrb2a.0p50.f{24 * lead:03d}'
    got = _grib_fields(url, FIELDS, hour=24 * lead)
    return np.stack([got[f] for f in FIELDS])


def first_days(run: date, workers=8):
    """{day: (3, 144)}: the first day of the ensemble mean of every run in the last 120 days (kept)."""
    have = {}
    if FIRST.exists():
        with np.load(FIRST) as z:
            have = {date.fromordinal(int(t)): a for t, a in zip(z['t'], z['a'])}
    want = [d for d in (run - timedelta(days=k) for k in range(WINDOW + 1)) if d not in have]   # d: the day it is for, its run the day before

    def one(d):
        try:
            return d, _file(d - timedelta(days=1), 'geavg', 1)
        except Exception as e:                                                          # noqa: BLE001  (a run that never came)
            log(f'first day {d}: {type(e).__name__}: {e}'[:160])
            return d, None
    if want:
        with cf.ThreadPoolExecutor(workers) as ex:
            got = {d: a for d, a in ex.map(one, want) if a is not None}
        if got:
            have = {d: a for d, a in {**have, **got}.items() if d > run - timedelta(days=WINDOW + 30)}
            FIRST.parent.mkdir(parents=True, exist_ok=True)
            tmp = FIRST.with_name('first_days.tmp.npz')
            t = sorted(have)
            np.savez_compressed(tmp, t=np.array([d.toordinal() for d in t]), a=np.array([have[d] for d in t], np.float32))
            tmp.replace(FIRST)
    out = {d: a for d, a in have.items() if run - timedelta(days=WINDOW) <= d <= run}
    if len(out) < ENOUGH:
        raise RuntimeError(f'only {len(out)} of the {WINDOW} days before {run} could be read')
    return out


def read_members(run: date, workers=16):
    """(members, leads, 3, 144): every member that could be read whole."""
    tasks = [(m, d) for m in MEMBERS for d in LEADS]

    def one(t):
        for attempt in range(3):
            try:
                return t, _file(run, *t)
            except Exception as e:                                                      # noqa: BLE001
                last = e
                time.sleep(1 + 2 * attempt)
        log(f'{t[0]} day {t[1]}: {type(last).__name__}: {last}'[:160])
        return t, None
    with cf.ThreadPoolExecutor(workers) as ex:
        got = dict(ex.map(one, tasks))
    whole = [np.stack([got[m, d] for d in LEADS]) for m in MEMBERS if all(got[m, d] is not None for d in LEADS)]
    if len(whole) < 20:
        raise RuntimeError(f'only {len(whole)} whole members in the run of {run}')
    return np.stack(whole)


# ── what is made of it ──
def _season(day: date):
    a = 2 * np.pi * day.timetuple().tm_yday / 365.25
    return np.array([1.0, np.cos(a), np.sin(a)])


def corrected(run: date, z):
    """The members' index (members, leads) -> the corrected mean (leads), and the members spread round it as widely as past forecasts have missed."""
    f = fit()
    a, b, sd = np.array(f['a'][0]) + 1j * np.array(f['a'][1]), np.array(f['b'][0]) + 1j * np.array(f['b'][1]), np.array(f['sd'])
    mean, n = z.mean(0), len(z)
    out = np.array([_season(run + timedelta(days=d)) @ a[j] for j, d in enumerate(LEADS)]) + b * mean
    off = z - mean
    spread = np.sqrt((np.abs(off) ** 2).sum(0) / (2 * max(n - 1, 1)))
    return out, out + off * (b / np.abs(b)) * sd / np.maximum(spread, 1e-6) / np.sqrt(1 + 1 / n)


def region(z):
    """0 weak, 1 Indian Ocean, 2 Indonesia, 3 western Pacific, 4 the Americas and Africa."""
    z = np.asarray(z)
    phase = np.floor((np.degrees(np.angle(z)) + 180) / 45).astype(int) % 8 + 1
    return np.where(np.abs(z) < 1, 0, np.vectorize(REGION.get)(phase))


@lru_cache(maxsize=1)
def _grid():
    r, a = np.arange(0.025, 8, 0.05), np.radians(np.arange(-179, 181, 2.0))
    p = r[:, None] * np.exp(1j * a[None])
    return p, np.repeat(r[:, None], len(a), 1), region(p)


def chances(z, sd):
    """The five chances, %, when the index is expected at z and has missed by sd each way."""
    p, area, reg = _grid()
    w = np.exp(-np.abs(p - z) ** 2 / (2 * sd * sd)) * area
    return 100 * np.bincount(reg.ravel(), w.ravel(), 5) / w.sum()


def usual(day: date):
    """The usual five, %, at a time of year (1974 on): between the middles of the months."""
    t = np.asarray(fit()['usual'], float)
    x = (day.month - 1) + (day.day - 15) / 30.4
    i = int(np.floor(x))
    return (1 - (x - i)) * t[i % 12] + (x - i) * t[(i + 1) % 12]


def day_by_day(z):
    """(..., leads) -> (..., days 1 to the last): the days between are drawn straight across."""
    days = np.arange(1, LEADS[-1] + 1)
    hi = np.searchsorted(LEADS, days)
    lo = np.where(np.take(LEADS, hi) == days, hi, hi - 1)
    w = (days - np.take(LEADS, lo)) / np.maximum(np.take(LEADS, hi) - np.take(LEADS, lo), 1)
    return z[..., lo] * (1 - w) + z[..., hi] * w


def forecast(run: date, old=None):
    """mjo.gefs of longrange.json: the forecast from the GEFS 00Z run of `run` (read again while members of it were missing)."""
    f, t0 = fit(), time.time()
    if (old and old.get('weeks') and old.get('run') == f'{run}T00:00Z' and old.get('fit') == f['made']
            and len(old.get('members') or []) == len(MEMBERS)):
        return old
    first = first_days(run)
    z = members_index(run, read_members(run), first)
    mean, members = corrected(run, z)
    pair = lambda c: [round(float(c.real), 2), round(float(c.imag), 2)]                 # noqa: E731
    weeks = []
    for k, leads in enumerate(WEEKS):
        at = mean[[LEADS.index(d) for d in leads]].mean()
        p, u = chances(at, f['week_sd'][k]), usual(run + timedelta(days=7 * k + 4))
        weeks.append({'week': k + 1, 'from': f'{run + timedelta(days=7 * k + 1)}T00:00Z', 'to': f'{run + timedelta(days=7 * k + 8)}T00:00Z', 'at': pair(at),
                      'p': [round(float(x), 1) for x in p], 'usual': [round(float(x), 1) for x in u], 'top': int(np.argmax(p)), 'nothing': bool(f['nothing'][k])})
    return {'run': f'{run}T00:00Z', 'fit': f['made'], 'model': 'NOAA GEFS (the control and 30 perturbed members)',
            'days': [(run + timedelta(days=d)).isoformat() for d in range(1, LEADS[-1] + 1)],
            'members': [[pair(c) for c in m] for m in day_by_day(members)], 'mean': [pair(c) for c in day_by_day(mean)],
            'weeks': weeks, 'record': {k: v for k, v in f['record'].items() if k != 'table'}, 'uk': f['uk'],
            'first_days': len(first), 'seconds': round(time.time() - t0, 1)}


if __name__ == '__main__':
    import logging
    import warnings
    logging.disable(logging.WARNING)
    warnings.filterwarnings('ignore')
    try:
        from .mjo import newest_run
        day = date.fromisoformat(sys.argv[1]) if len(sys.argv) > 1 else newest_run()
        o = forecast(day)
        print(json.dumps({**{k: v for k, v in o.items() if k not in ('members', 'record', 'uk')}, 'at': datetime.now(timezone.utc).isoformat(timespec='seconds')}, indent=1))
    except Exception:
        traceback.print_exc()
        sys.exit(1)
