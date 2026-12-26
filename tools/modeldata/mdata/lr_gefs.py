"""The NAO and the AO for the next five weeks, day by day and week by week (26 Dec 2026).

    python -m mdata.lr_gefs            what the page would get for the runs the weekly maps were made from

No centre publishes these forecasts as open numbers, so they are worked out here, in three steps.

1. The index of a day's map. CPC's daily NAO is rebuilt from the height of the 500 hPa level over the northern
   hemisphere, its AO from the pressure at sea level: one weight for every 3 degrees of the map, turning with the time
   of year. Fitted on NCEP/NCAR's days of 1991 to 2020 and GEFS's own analyses since October 2020; on years it was not
   fitted on it follows CPC's index with a correlation of 0.94 (NAO) and 0.99 (AO). (Until today both came from
   pressure alone, without the time of year: 0.71 and 0.98.)
2. The forecast. The index of GEFS's ensemble mean, which the weekly maps have read already (mdata/lr_weeks.py), with
   half of the difference that ECMWF's ensemble makes over the North Atlantic and Europe in the first two weeks. It is
   then corrected on every past forecast since October 2020: the model's own drift is taken out and the rest is drawn
   in towards normal by as much as past forecasts were worth at that range. The spread is how wrong they have been.
3. The chance that a week is positive, from the same past forecasts. A week counts as "no better than the average"
   (`nothing`) where the past forecasts' gain over a guess from recent years could be luck (more than 1 in 10).

What clearly positive and clearly negative weeks have meant for the UK (ERA5 since 1990, by the time of year) is in the
same file of fitted numbers, mdata/lr_index.json. The fit and its tests: docs in that file, `record` and `check`.

Tested with a whole July-to-June year left out at a time: the share of weeks put on the right side of zero, and the
gain in the chance's score over a guess from recent years, are given in `record` and shown on the page.
"""
from __future__ import annotations

import base64
import json
import math
import sys
import traceback
import warnings
from datetime import date, datetime, timedelta, timezone

import numpy as np

from .lr_weeks import DAYS, _have, _keep, _kept, ecmwf_days, fitted, gefs_days, gefs_url, hemisphere, messages, phase, waves, GEFS_KEY
from nova.io_aws import get

CPC = {'ao': 'https://ftp.cpc.ncep.noaa.gov/cwlinks/norm.daily.ao.cdas.z1000.19500101_current.csv',
       'nao': 'https://ftp.cpc.ncep.noaa.gov/cwlinks/norm.daily.nao.cdas.z500.19500101_current.csv'}
NAMES = ('nao', 'ao')
WEEKS = 5
MEASURED = 90                                            # days of CPC's own values the page gets
GAP = 5                                                  # CPC's newest value is two or three days old: the days since then are worked out from GEFS's analyses, so many at most
ISO = '%Y-%m-%dT%H:%MZ'
_TRAPEZE = np.array([0.5, 1, 1, 1, 1, 1, 1, 0.5]) / 7    # a week's mean of values at midnight, from one end to the other


def log(*a):
    print(*a, file=sys.stderr, flush=True)


# ── shared with mdata/lr_drivers.py ───────────────────────────────────────────────────────────────────
def regrid(lat, lon, field, tlat, tlon):
    """A regular lat/lon field (any order, any longitudes) -> (tlat, tlon), bilinear, across 0 degrees."""
    from scipy.interpolate import RegularGridInterpolator
    lat = np.asarray(lat, float)
    lon = np.asarray(lon, float) % 360
    o = np.argsort(lon)
    lon, field = lon[o], np.asarray(field)[..., o]
    lon = np.concatenate([lon[-1:] - 360, lon, lon[:1] + 360])
    field = np.concatenate([field[..., -1:], field, field[..., :1]], axis=-1)
    if lat[0] > lat[-1]:
        lat, field = lat[::-1], field[..., ::-1, :]
    gy, gx = np.meshgrid(tlat, np.asarray(tlon) % 360, indexing='ij')
    pts = np.stack([gy.ravel(), gx.ravel()], -1)
    flat = field.reshape(-1, len(lat), len(lon))
    out = np.empty((flat.shape[0], len(tlat), len(tlon)), np.float32)
    for k in range(flat.shape[0]):
        out[k] = RegularGridInterpolator((lat, lon), flat[k], bounds_error=False, fill_value=np.nan)(pts).reshape(len(tlat), len(tlon))
    return out.reshape(field.shape[:-2] + (len(tlat), len(tlon)))


def enc(a, lo, hi):
    q = np.where(np.isfinite(a), np.clip(np.round((a - lo) / (hi - lo) * 250), 0, 250), 255).astype(np.uint8)
    return base64.b64encode(q.tobytes()).decode()


# ── the index of a day's map ──────────────────────────────────────────────────────────────────────────
def fit():
    return fitted('lr_index')


def index(k, day: date, field):
    """CPC's index as our weights give it. field: the hemisphere at 3 degrees (500 hPa height in metres for the NAO,
    sea-level pressure in hPa for the AO)."""
    p, f = phase(day), fit()[k]
    return float((waves(p, f['w']) * field).sum() + waves(p, np.array(f['c'])))


def shifted(k, day: date, gefs, ecmwf):
    """How far ECMWF's pressure over the North Atlantic and Europe would move the index from GEFS's: half of it."""
    w = waves(phase(day), fit()[k]['ecmwf'])
    if not np.isfinite(ecmwf[w != 0]).all() or not np.isfinite(gefs[w != 0]).all():
        return 0.0
    return float((w * np.nan_to_num(ecmwf - gefs)).sum() / 2)


# ── the forecast ──────────────────────────────────────────────────────────────────────────────────────
def chance(mean, sd):
    """The chance of more than zero, %."""
    return 50 * (1 + math.erf(mean / sd / math.sqrt(2)))


def corrected(k, day: date, lead, x):
    """A day's index as forecast `lead` days ahead -> (the value expected, its spread)."""
    f, j, p = fit()[k]['line'], min(lead, DAYS) - 1, phase(day)
    y = waves(p, np.array(f['at'][j])) + f['slope'][j] * (x - f['mean'][j])
    return float(y), float(f['sd'][j] * math.sqrt(max(0.3, waves(p, np.array(f['season'])))) * 1.02)


def week_index(x, w):
    """The mean of a week (0 the first) of values at midnight, x[0] the run's own; None with fewer than six of the eight."""
    a = np.asarray(x[7 * w:7 * w + 8], float)
    ok = np.isfinite(a)
    return float((a[ok] * _TRAPEZE[ok]).sum() / _TRAPEZE[ok].sum()) if ok.sum() >= 6 else None


def week(k, w, mid: date, x):
    """-> (the week's expected index, its spread)."""
    f, p = fit()[k]['weeks'][w], phase(mid)
    return float(waves(p, np.array(f['at'])) + f['slope'] * (x - f['mean'])), math.sqrt(max(0.05, float(waves(p, np.array(f['var'])))))


# ── the measured index ────────────────────────────────────────────────────────────────────────────────
def measured(k):
    """CPC's daily index, {day: value}."""
    rows = {}
    for ln in get(CPC[k], tries=4, timeout=90).decode('utf-8', 'replace').splitlines()[1:]:
        p = ln.split(',')
        try:
            v = float(p[3])
        except (ValueError, IndexError):
            continue
        if abs(v) < 50:
            rows[date(int(p[0]), int(p[1]), int(p[2]))] = v
    return rows


def analysis(run):
    """GEFS's own starting map of a 00Z run, {'zh', 'mh'} at 3 degrees; {} when it cannot be read."""
    out = _kept('start', run)
    if not out:
        try:
            got = messages(gefs_url(run, 'gec00', 0), {'zh': GEFS_KEY['z'], 'mh': GEFS_KEY['m']})
            out = {'zh': hemisphere(got['zh'][0]), 'mh': hemisphere(got['mh'][0]) * 0.01}
            _keep('start', run, out)
        except Exception as e:                                               # noqa: BLE001
            log(f'lr_gefs: the analysis of {run:%Y-%m-%d}: {type(e).__name__}: {e}')
            return {}
    return out


# ── the page's `indices` ──────────────────────────────────────────────────────────────────────────────
def one(k, r, late, near, far, ecm, obs):
    """One index: the line with its spread, the five weeks, and the days since CPC's last value."""
    f, day0 = fit()[k], r.date()
    v = 'zh' if f['field'] == 'z' else 'mh'
    back = (r - late).days
    x = [math.nan] * (DAYS + 1)
    start = analysis(r)
    if start:
        x[0] = index(k, day0, start[v])
    for d in range(1, DAYS + 1):
        src, lead = (near, d) if d <= 14 else (far, d + back)
        if lead <= DAYS and np.isfinite(src[v][lead - 1]).all():
            day = day0 + timedelta(days=d)
            x[d] = index(k, day, src[v][lead - 1])
            if ecm is not None and d <= 14:
                x[d] += shifted(k, day, near['m'][d - 1], ecm[d - 1])
    line = [None] * (DAYS + 1)
    if start:
        line[0] = [round(x[0], 2), 0]
    for d in range(1, DAYS + 1):
        if math.isfinite(x[d]):
            line[d] = [round(a, 2) for a in corrected(k, day0 + timedelta(days=d), d, x[d])]
    weeks = []
    for w in range(WEEKS):
        a = week_index(x, w)
        first = r + timedelta(days=7 * w)
        rec = {'week': w + 1, 'from': first.isoformat(timespec='hours'), 'to': (first + timedelta(days=7)).isoformat(timespec='hours')}
        if a is not None:
            y, sd = week(k, w, day0 + timedelta(days=7 * w + 3), a)
            rec.update(index=round(y, 2), sd=round(sd, 2), up=round(chance(y, sd), 1), nothing=f['record']['nothing'][w])
        weeks.append(rec)
    since = []
    last = max(obs) if obs else day0
    for g in range(min(GAP, (day0 - last).days - 1), 0, -1):
        a = analysis(r - timedelta(days=g))
        if a:
            since.append([(day0 - timedelta(days=g)).isoformat(), round(index(k, day0 - timedelta(days=g), a[v]), 2)])
    return {'line': line, 'since': since, 'weeks': weeks, 'record': f['record'], 'check': f['check'], 'uk': f['uk']}


def whole(o):
    return all('index' in w for k in NAMES for w in o[k]['weeks'])


def run(old=None, weekly=None):
    """-> the page's `indices`, from the runs the weekly maps were made from (`weekly`: their part of longrange.json).
    Kept while neither has changed; CPC's measured days move on by themselves."""
    if not weekly or not weekly.get('run_late'):
        return old
    r, late = (datetime.strptime(weekly[a], ISO).replace(tzinfo=timezone.utc) for a in ('run', 'run_late'))
    was, old = old, old if (old or {}).get('fit') else None                  # the way it was made until 26 Dec 2026 had no fit
    obs = {}
    for k in NAMES:
        try:
            obs[k] = measured(k)
        except Exception as e:                                               # noqa: BLE001
            log(f'lr_gefs cpc {k}: {type(e).__name__}: {e}')
            obs[k] = {date.fromisoformat(d): v for d, v in ((old or {}).get('observed') or {}).get(k, [])}
    with_ecmwf = 'm' in (weekly.get('ecmwf') or [])
    made = {'run': weekly['run'], 'run_late': weekly['run_late'], 'ecmwf': with_ecmwf, 'fit': fit()['made']}
    seen = {k: [[d.isoformat(), round(obs[k][d], 3)] for d in sorted(obs[k])[-MEASURED:]] for k in NAMES}
    if old and all(old.get(a) == b for a, b in made.items()) and old.get('observed') == seen and whole(old):
        return old
    near, far = gefs_days(r, 1, 14), gefs_days(late, 15, DAYS)
    ecm = ecmwf_days(r)['m'] if with_ecmwf else None
    if ecm is not None and not all(_have(a) for a in ecm):
        ecm = None
    out = {k: one(k, r, late, near, far, ecm, obs[k]) for k in NAMES}
    if not whole(out):                                                       # the next call tries again
        log(f'lr_gefs: GEFS {r:%Y-%m-%d} is not all there')
        if old and whole(old):
            return {**old, 'observed': seen}
        if any('index' not in out[k]['weeks'][0] for k in NAMES):
            return was
    return {**made, 'days': [(r.date() + timedelta(days=d)).isoformat() for d in range(DAYS + 1)], **out, 'observed': seen,
            'source': "Worked out by MyWeatherUK from NOAA GEFS and ECMWF's ensemble; measured: NOAA CPC"}


if __name__ == '__main__':
    warnings.filterwarnings('ignore')
    try:
        from .common import DATA
        o = run(None, json.loads((DATA / 'longrange.json').read_text()).get('weekly'))
        print(json.dumps({a: b for a, b in o.items() if a in ('run', 'run_late', 'ecmwf', 'fit')} | {k: o[k]['weeks'] for k in NAMES} if o else {}))
    except Exception:                                                        # noqa: BLE001
        traceback.print_exc()
        sys.exit(1)
