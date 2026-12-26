"""The polar vortex for the next five weeks: how strong it looks against normal, and the chance that it breaks down (26 Dec 2026).

    python -m mdata.lr_vortex          what the page would get from the GEFS run in longrange.json

The vortex's strength is the westerly wind all the way round the 60N circle at 10 hPa, about 30 km up. mdata/longrange.py reads
it from every member of the newest complete GEFS 00Z run, 35 days (vortex.gefs). Until today the page showed those winds as they
come. GEFS keeps the vortex too strong: held against what was measured, by 3 to 4 m/s on average from the third week on. Here

1. every member is corrected, day by day, by what GEFS's past forecasts got wrong at that range and time of year (its re-forecasts of
   2000 to 2019 and its own runs since October 2020, 11 members of each): the drift of the average is taken out, the average is drawn
   in towards normal by as much as it has been worth (a little less for a mean of 11 members, a little more for one of 30), and the
   members are spread as widely as the forecasts have missed;
2. each week gets its expected wind, the chance that it is weaker than normal, and the chance that the winds are reversed at some
   time in the week (from November to March that is a breakdown, a major sudden stratospheric warming), with the usual chance at that
   time of year beside it. That chance is the share of the members that go below nought, moved towards the usual chance by as much as
   the past forecasts say. In the first two weeks the members are counted as they come (in the tests the correction made that chance
   worse in the second week and no better in the first), from the third week on as corrected;
3. the five weeks together get one chance of a breakdown.

The measured record (1979 on) and the 1991-2020 normal are NASA's MERRA-2, from the text files of its Ozone Watch pages. What has
followed in the UK after a breakdown and after a strong vortex is counted from the breakdowns NOAA lists (its SSW Compendium) and the
Met Office's Central England temperature. All of it is in mdata/lr_vortex.json, with the record of the tests: each winter was forecast
with a fit made without it.
"""
from __future__ import annotations

import json
import math
import sys
import traceback
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path

import numpy as np

FIT = Path(__file__).with_name('lr_vortex.json')
DAYS = 35
WEEKS = 5
MOST_GONE = 3                                            # a week with more of its days missing than this is not given
ISO = '%Y-%m-%dT%H:%MZ'
BREAKDOWN = (11, 12, 1, 2, 3)                            # the months in which winds that reverse are a breakdown


@lru_cache(maxsize=1)
def fit():
    return json.loads(FIT.read_text(encoding='utf-8'))


def normal(day: date):
    """The 1991-2020 average wind on a day of the year, m/s."""
    n = fit()['normal']
    return n[min(day.timetuple().tm_yday, len(n)) - 1]


def turn(day: date):
    """The time of the winter the numbers are fitted on: 45-day steps from the turn of the year, July to June."""
    return (day.toordinal() - date(day.year - (day.month < 7), 12, 31).toordinal()) / 45


def corrected(run: date, members):
    """GEFS's members, (members, 35) m/s with NaN where a file was missing -> the same, corrected."""
    f = fit()['drift']
    u = np.asarray(members, float)
    out = np.full(u.shape, np.nan)
    lo, hi = f['season']
    for i in range(u.shape[1]):
        have = np.isfinite(u[:, i])
        if have.sum() < 5:
            continue
        day, lead = run + timedelta(days=i + 1), i + 1
        m = turn(day)
        w = max(0.0, 1.0 - max(lo - m, m - hi, 0.0) / 0.7)   # outside the season it is fitted on the correction fades away in a month
        m = min(max(m, lo), hi)
        a = sum(np.interp(lead, f['leads'], c) * m ** k for k, c in enumerate(np.transpose(f['a'])))
        b, g = 1 + w * (np.interp(lead, f['leads'], f['b']) - 1), 1 + w * (np.interp(lead, f['leads'], f['g']) - 1)
        mean, n = np.nanmean(u[:, i]), normal(day)
        out[:, i] = n + w * a + b * (mean - n) + g * (u[:, i] - mean)
    return out


def _bell(z):
    return 0.5 * (1 + math.erf(z / math.sqrt(2)))


def _usual(c, m):
    return 100 / (1 + math.exp(-sum(x * m ** k for k, x in enumerate(c))))


def usual(day: date):
    """The usual chance, %, that the winds are reversed at some time in the week round a day of the winter."""
    return _usual(fit()['usual'], turn(day))


def _share(u, days, soft):
    """The members' share, %, that go below nought on any of the days, one that only just does or just does not counted in part."""
    low = np.nanmin(u[:, [d - 1 for d in days if d % 2 == 0]], axis=1)   # every second day, as the past forecasts have been read
    low = low[np.isfinite(low)]
    return 100 * float(np.mean([_bell(-x / soft) for x in low])) if len(low) else None


def week(run: date, k, u, own):
    """Week k (0-4) of a run's corrected members (and `own`, as they come): its wind, the chance that it is weaker than normal and
    that the winds reverse."""
    f = fit()
    days = [run + timedelta(days=7 * k + i) for i in range(1, 8)]
    part = u[:, 7 * k:7 * k + 7]
    if (~np.isfinite(part).any(0)).sum() > MOST_GONE:
        return None
    mid = days[3]
    wind = float(np.nanmean(np.nanmean(part, 0)))
    norm = float(np.mean([normal(d) for d, x in zip(days, part.T) if np.isfinite(x).any()]))
    sd = f['sd'][k]
    season = mid.month in BREAKDOWN
    share, use = _share(own if f['own'][k] else u, range(7 * k + 1, 7 * k + 8), f['soft'][k]), usual(mid) if season else None
    rev = share if share is None or use is None else use + f['mix'][k] * (share - use)
    return {'week': k + 1, 'from': f'{days[0]}T00:00Z', 'to': f'{days[-1] + timedelta(days=1)}T00:00Z', 'u': round(wind, 1), 'normal': round(norm, 1),
            'sd': round(sd, 1), 'weaker': round(100 * _bell((norm - wind) / sd), 1), 'rev': None if rev is None else round(min(max(rev, 0.0), 100.0), 1),
            'usual': None if use is None else round(use, 1), 'season': season}


def five(run: date, u, weeks):
    """The chance of a breakdown at any time in the five weeks, or None when they reach out of the season or the winds are reversed already."""
    f = fit()['five']
    m = turn(run)
    if len(weeks) < WEEKS or not f['season'][0] <= m <= f['season'][1] or np.nanmean(u[:, 0]) < 0:
        return None
    share = _share(u, range(1, DAYS + 1), f['soft'])
    use = _usual(f['usual'], m)
    rev = max(use + f['mix'] * (share - use), *(w['rev'] or 0 for w in weeks))
    return {'to': weeks[-1]['to'], 'rev': round(min(max(rev, 0.0), 100.0), 1), 'usual': round(use, 1)}


def run(gefs):
    """vortex.gefs of longrange.json (the members as they come) -> vortex.outlook, what the page shows."""
    if not gefs or not gefs.get('members'):
        return None
    day = datetime.strptime(gefs['run'], ISO).date()
    own = np.array([[np.nan if x is None else x for x in m] for m in gefs['members']], float)
    u = corrected(day, own)
    weeks = [w for w in (week(day, k, u, own) for k in range(WEEKS)) if w]
    if not weeks:
        return None
    clean = lambda a, d: [None if not math.isfinite(x) else round(float(x), d) for x in a]  # noqa: E731
    f = fit()
    return {'run': gefs['run'], 'fit': f['made'], 'days': [(day + timedelta(days=i)).isoformat() for i in range(1, u.shape[1] + 1)],
            'members': [clean(m, 1) for m in u], 'mean': clean([np.nanmean(c) if np.isfinite(c).any() else np.nan for c in u.T], 1),
            'weeks': weeks, 'five': five(day, u, weeks), 'record': f['record'], 'uk': f['uk']}


def normals():
    """The normal's 365 days, for the page's chart."""
    return fit()['normal']


if __name__ == '__main__':
    from .common import DATA
    try:
        v = json.loads((DATA / 'longrange.json').read_text())['vortex']
        o = run(v.get('gefs'))
        print(json.dumps({'run': o['run'], 'weeks': o['weeks'], 'five': o['five'], 'now': (v.get('analysis') or [None])[-1], 'at': datetime.now(timezone.utc).isoformat(timespec='seconds')}, indent=1))
    except Exception:
        traceback.print_exc()
        sys.exit(1)
