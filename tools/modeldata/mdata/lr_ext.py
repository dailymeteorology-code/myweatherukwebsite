"""Long range: weeks 3 to 6 as ECMWF sees them, read from its open charts (26 Dec 2026).

    python -m mdata.lr_ext               what the newest charts say of the UK, week by week

ECMWF makes 101 forecasts a day out to 46 days, its "extended range". Beyond the first fortnight they know more of
Europe's temperature than GEFS does. Of what was not already expected (Oct 2020 to Dec 2022, the same 185 days), the
correlation with what came was, for GEFS and for ECMWF:

    week              3              4              5              6
    UK          0.31   0.32    0.13   0.24    0.13   0.19      -   0.18
    Europe      0.27   0.31    0.15   0.23    0.16   0.24      -   0.25

The numbers themselves are not open, but the charts are (charts.ecmwf.int, CC BY 4.0): the mean of each calendar week,
Monday to Monday, against ECMWF's own normal (its forecasts for the same days of the last 20 years), in ten classes of
colour, and white where the departure is not clear. That is enough. ECMWF's runs of 2016 to 2022 are open as numbers
(WeatherBench 2); made into charts like these and read back, they scored as well as the numbers did.

Only temperature is read. The charts of rain, pressure and the 500 hPa height were looked at too (26 Dec 2026): rain comes in
steps of 10, 30, 60 and 90 mm a week, pressure of 5, 10, 20 and 40 hPa, both white where the departure is not clear, so that
in weeks 3 to 6 they say little more than which way; the height comes in steps of 2 dam, with black lines drawn over it. The
runs of October 2020 to 2022, made into such charts, added nothing clear to GEFS for any of the three, in any week.

    newest(now)       {'run': date, 'first': [each week's Monday], 't': (week, y, x)}, degrees C against ECMWF's normal, on the
                      grid of mdata/lr_weeks.py. A run's five charts (1.5 MB each) are asked for once and kept
    read(png)         one chart -> that grid. A chart that is not drawn as these are (another size, map, colours, or
                      numbers on its scale) is refused, and the forecast goes on without it
"""
from __future__ import annotations

import base64
import io
import json
import time
import zlib
from datetime import date, datetime, timedelta, timezone

import numpy as np

from .common import DATA
from .lr_http import Missing, get
from .lr_weeks import RLAT, RLON, log

API = 'https://charts.ecmwf.int/opencharts-api/v1'
CHART = {'t': 'extended-anomaly-2t'}
STORE = DATA / 'longrange' / 'ext'
DAYS = 46                                                # how far a run goes
OLD = 3                                                  # days: an older run is not used
PAUSE = 2.5                                              # seconds between two charts: the service turns away who asks faster
PATIENCE = 240                                           # seconds for all of it: the rest is asked for by the next job

# how the world chart is drawn (2000 x 1800): degrees to pixels, the lines every 20 degrees of longitude, the scale
SIZE = (1800, 2000)
X0, Y0, PX = 999.6, 749.0, 5.495
SCALE_ROW, SCALE_X = 1450, 550 + 100 * np.arange(10)
COLOURS = {'t': [(0, 58, 88), (0, 119, 178), (47, 185, 254), (152, 219, 254), (203, 237, 254),
                 (254, 211, 203), (254, 169, 152), (254, 81, 50), (178, 26, 0), (88, 11, 0)]}
# its classes: below -10, -10 to -6, -6 to -3, -3 to -1, -1 to 0 and the same above; a class is read as this, white as nothing
MIDDLE = {'t': (-12, -8, -4.2, -1.8, -0.6, 0.6, 1.8, 4.2, 8, 12)}
# the numbers printed under the scale, at half their size: dark or not
PRINTED = {'t': 'eNpjYKAUsCSASGMwm7kBTD0AkwJgUgJMsoFJRog0WANDGkSHAQPPBxDDCCzHBCYZIQYYgEkbMMkHUX0ATIE1MLwHk+0VzCwTQAwxsFZ2iBUKSC5QAZNMENceQHJgJph87MED'
                'NeAAkgEPcBjAiOwCiAHWHmwpIAOYp4G1yoFJNrALGCdgusABTE5AMqDYg5EFbKAQchgsQHKBDZIBKGGQCyYPZzDwgQO1ugEjFiqQYoEfMxa+gUn2DRQnAwC4Cid7'}
PRINT_AT = (slice(1402, 1420), slice(480, 1520))


class Changed(ValueError):
    """A chart that is not drawn as the ones this file knows."""


def printed(grey):
    """The numbers under the scale of a chart, at half their size: dark or not."""
    a = grey[PRINT_AT] < 128
    return a.reshape(a.shape[0] // 2, 2, a.shape[1] // 2, 2).any((1, 3))


def _known(v):
    n = (PRINT_AT[0].stop - PRINT_AT[0].start) // 2, (PRINT_AT[1].stop - PRINT_AT[1].start) // 2
    return np.unpackbits(np.frombuffer(zlib.decompress(base64.b64decode(PRINTED[v])), np.uint8))[:n[0] * n[1]].reshape(n).astype(bool)


def check(rgb, v='t'):
    """Raises Changed unless the picture has the size, the colours, the printed numbers and the map this file reads."""
    if rgb.shape != SIZE + (3,):
        raise Changed(f'a picture of {rgb.shape}')
    got = rgb[SCALE_ROW, SCALE_X].astype(int)
    if np.abs(got - np.array(COLOURS[v])).max() > 6:
        raise Changed(f'the colours of its scale are {got.tolist()}')
    a, b = printed(rgb.astype(int).sum(2) / 3), _known(v)
    if (a & b).sum() < 0.9 * max((a | b).sum(), 1):
        raise Changed('other numbers on its scale')
    # the lines of longitude, darker than the map beside them, every 20 degrees
    row = rgb[256:1243].astype(int).sum(2).mean(0)
    x = np.round(X0 + PX * np.arange(-160, 161, 20)).astype(int)
    line = np.min([row[x + k] for k in (-1, 0, 1)], 0)
    beside = np.minimum(np.mean([row[x + k] for k in (-7, -6, -5)], 0), np.mean([row[x + k] for k in (5, 6, 7)], 0))
    if (line < beside - 8).sum() < 14:
        raise Changed('the map is not where it was')


def read(png, v='t'):
    """A chart (the file's bytes, or its pixels) -> degrees C on the working grid; the coasts and lines drawn over it are
    filled from round about."""
    from scipy.ndimage import gaussian_filter
    if isinstance(png, (bytes, bytearray)):
        from PIL import Image
        png = np.asarray(Image.open(io.BytesIO(png)).convert('RGB'))
    check(png, v)
    y0, x0 = int(Y0 - PX * 80), int(X0 - PX * 68)                            # the part of the map that is needed
    y1, x1 = int(Y0 - PX * 22) + 1, int(X0 + PX * 53) + 1
    a = png[y0:y1, x0:x1].astype(np.int16)
    value, seen = np.zeros(a.shape[:2]), np.zeros(a.shape[:2], bool)
    for rgb, x in list(zip(COLOURS[v], MIDDLE[v])) + [((255, 255, 255), 0.0)]:
        m = (np.abs(a - np.array(rgb, np.int16)).max(2) <= 8) & ~seen
        value[m], seen = x, seen | m

    def cells(q):
        """Its sum over the pixels of each cell of 1.5 degrees."""
        c = np.zeros((q.shape[0] + 1, q.shape[1] + 1))
        c[1:, 1:] = q.astype(float).cumsum(0).cumsum(1)
        r0, r1 = (np.round(Y0 - PX * (RLAT + d) - y0).astype(int) for d in (0.75, -0.75))
        s0, s1 = (np.round(X0 + PX * (RLON + d) - x0).astype(int) for d in (-0.75, 0.75))
        return c[np.ix_(r1, s1)] - c[np.ix_(r0, s1)] - c[np.ix_(r1, s0)] + c[np.ix_(r0, s0)]
    n = cells(seen)
    if (n > 0).mean() < 0.95:
        raise Changed(f'only {100 * (n > 0).mean():.0f}% of the map can be read')
    soft = lambda q: gaussian_filter(q, 0.8, mode='nearest')                 # noqa: E731
    return (soft(cells(value)) / np.maximum(soft(n), 1e-6)).astype(np.float32)


# ── which charts there are ────────────────────────────────────────────────────────────────────────────
def runs(v='t'):
    """The days whose 00Z run has charts, the newest first."""
    j = json.loads(get(f'{API}/schema/?product={CHART[v]}', tries=3))
    p = next(q for q in j['paths'][f'/products/{CHART[v]}/']['get']['parameters'] if q['name'] == 'base_time')
    return sorted({date.fromisoformat(x[:10]) for x in p['schema']['enum'] if 'T00' in x}, reverse=True)


def mondays(run: date):
    """The first day of each calendar week that lies whole within a run."""
    a = run + timedelta(days=-run.weekday() % 7)
    return [a + timedelta(days=7 * i) for i in range(7) if (a - run).days + 7 * i + 7 <= DAYS]


def chart(run: date, monday: date, v='t'):
    """One chart as numbers."""
    stamp = lambda d: f'{d:%Y-%m-%d}T00:00:00Z'                              # noqa: E731
    q = f'{API}/products/{CHART[v]}/?base_time={stamp(run)}&valid_time={stamp(monday + timedelta(days=7))}&projection=opencharts_global'
    j = json.loads(get(q, tries=3))
    url = j['data']['link']['href']
    if not url.startswith('https://charts.ecmwf.int/'):
        raise Changed(f'its picture is at {url[:80]}')
    time.sleep(PAUSE)
    return read(get(url, tries=3), v)


def _load(run):
    try:
        with np.load(STORE / f't_{run:%Y%m%d}.npz') as z:
            return {date.fromordinal(int(d)): a for d, a in zip(z['first'], z['t'])}
    except Exception:                                                        # noqa: BLE001  (none yet, or half written)
        return {}


def _save(run, got):
    STORE.mkdir(parents=True, exist_ok=True)
    d = sorted(got)
    np.savez_compressed(STORE / f't_{run:%Y%m%d}.npz', first=np.array([x.toordinal() for x in d]), t=np.stack([got[x] for x in d]))
    for f in STORE.glob('t_*.npz'):
        if f.stem[-8:] < f'{run - timedelta(days=6):%Y%m%d}':
            f.unlink(missing_ok=True)


def newest(now: date | None = None, ahead=14, ask=True):
    """The newest run's weeks from `ahead` days after `now` on; None when there is no run of the last three days.
    ask: False takes only what is kept."""
    now = now or datetime.now(timezone.utc).date()
    until, silent = time.time() + PATIENCE, 0                                # silent: how often their site did not answer
    there = [now - timedelta(days=i) for i in range(OLD + 1)]
    weeks = lambda run: [m for m in mondays(run) if (m - now).days + 7 > ahead]      # noqa: E731
    if ask and not set(weeks(now)) <= set(_load(now)):                       # today's whole: there is nothing newer to ask for
        try:
            there = [d for d in runs() if d in there]
        except Exception as e:                                               # noqa: BLE001  (their site is away: what is kept will do)
            log(f'lr_ext: {type(e).__name__}: {e}'[:200])
            ask = False
    for run in there:
        got, want, missing = _load(run), weeks(run), 0
        for m in want if ask else ():
            if m in got or missing > 1 or silent > 1 or time.time() > until:
                continue
            try:
                got[m] = chart(run, m)
                _save(run, got)
            except Changed as e:
                log(f'lr_ext: ECMWF draws its charts differently now ({e}): not used until mdata/lr_ext.py knows them')
                return None
            except Missing:
                missing += 1                                                 # a run whose charts are still being made
            except (OSError, KeyError, ValueError) as e:
                silent += 1
                log(f'lr_ext: {run} week of {m}: {type(e).__name__}: {e}'[:200])
            time.sleep(PAUSE)
        have = [m for m in want if m in got]
        if have and len(have) >= len(want) - 1:                              # else the run before it
            return {'run': run, 'first': have, 't': np.stack([got[m] for m in have])}
    return None


if __name__ == '__main__':
    x = newest(ahead=0)
    box = (RLAT[:, None] > 49.5) & (RLAT[:, None] < 59.5) & (RLON > -8.5) & (RLON < 2)
    if not x:
        print('no charts')
    else:
        print('run of', x['run'])
        for m, a in zip(x['first'], x['t']):
            print(f'week of {m:%d %b}: the box round the UK {a[box].mean():+.1f} degrees C against ECMWF\'s normal')
