"""Where the storm's centre is by the instruments (31 Dec 2026, the user: "there has been clearly a shift south"; the models had it 35 km too far north).

  python measured.py DIR      new readings of pressure, and the centre at each whole hour they reach  -> DIR/readings.json, DIR/measured.json

No instrument stands in the centre itself, but those round it say on which side of them it lies: Ireland's weather buoys (Marine Institute), the buoys,
light vessels and platforms of the national services (NOAA's exchange) and the airports. The pressure of each of the three models at the hour (track.py) is moved,
deepened and lifted as a whole until it agrees with them; how far it may go is held back by how far a model's centre is usually out, so that few readings
move it little. The three come from different places and have to end up near one another; that and the fit itself give the room it can be wrong by."""
from __future__ import annotations

import csv
import io
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
from scipy import ndimage as nd
from scipy.optimize import least_squares

import track as T
from track import H, KM, LA, LO, at, dist, iso, put

REACH = 750                                                 # km round the centre in which a reading counts
FEW = 7                                                     # readings an hour, or the hour is left to the models
SURE = 60                                                   # km: a centre with more room than this is not called measured
USUAL = (.6, 1.1, 3, .7)                                    # how far a model is out as a rule: degrees north, degrees east, hPa in the centre, hPa everywhere
BACK = 12                                                   # hours that are looked at the first time


# ── the readings: {place: [name, lat, lon, {time: hPa}]} ──────────────────────
def ask(url, timeout=25):
    from nova.io_aws import get
    return get(url, tries=2, timeout=timeout).decode('utf-8', 'replace')


def ireland(since):
    txt = ask('https://erddap.marine.ie/erddap/tabledap/IWBNetwork.csv?station_id,latitude,longitude,time,AtmosphericPressure&time%3E=' + f'{since:%Y-%m-%dT%H:%M:%SZ}')
    for r in list(csv.reader(io.StringIO(txt)))[2:]:
        if r[4] not in ('', 'NaN'):
            yield r[0], float(r[1]), float(r[2]), r[3][:16] + 'Z', float(r[4])


def noaa(name):
    """A table of NOAA's: the newest reading of every buoy, or all of one hour."""
    rows = [ln.split() for ln in ask('https://www.ndbc.noaa.gov/data/' + name).splitlines()]
    head = [c.lstrip('#') for c in rows[0]] if rows else []
    if 'PRES' not in head:
        return
    p, y = head.index('PRES'), head.index('YYYY') if 'YYYY' in head else head.index('YY')
    for r in rows[2:]:
        if len(r) > p and r[p] != 'MM':
            place = (float(r[1]), float(r[2])) if 'LAT' in head else (None, None)
            yield (r[0], *place, f'{r[y]}-{r[y + 1]}-{r[y + 2]}T{r[y + 3]}:{r[y + 4]}Z', float(r[p]))


def sea_level(qnh, z, temp):
    """An airport's setting stands for a standard atmosphere under it, and is cut down to a whole hPa: the real pressure at sea level."""
    here = (qnh + .5) * (1 - .0065 * z / 288.15) ** 5.2559
    return here * np.exp(9.80665 * z / (287.05 * (temp + 273.15 + .00325 * z)))


def airports(country, end):
    j = json.loads(ask(f'https://aviationweather.gov/api/data/metar?ids=~{country}&format=json&hours=2&date={end:%Y-%m-%dT%H:%M:%SZ}', 40) or '[]')
    for r in j:
        if isinstance(r.get('altim'), (int, float)) and 900 < r['altim'] < 1070 and (r.get('elev') or 0) < 200:
            t = datetime.fromtimestamp(r['obsTime'], timezone.utc)
            temp = r['temp'] if isinstance(r.get('temp'), (int, float)) else 8
            yield r['icaoId'], r['lat'], r['lon'], iso(t), float(sea_level(r['altim'], r.get('elev') or 0, temp))


#: countries whose airports count, and from which longitude of the storm on they are near enough to
LANDS = (('ie', -25), ('gb', -21), ('fr', -13), ('be', -9), ('nl', -9), ('de', -5), ('dk', -5), ('no', -5), ('pl', 2), ('cz', 2), ('se', 2))


def gather(folder, now, lon):
    """What is new, added to what was there; the readings of the last day are kept."""
    f = folder / 'readings.json'
    try:
        kept = json.loads(f.read_text())
    except (OSError, ValueError):
        kept = {}
    first = not kept
    jobs = [('Ireland', lambda: ireland(now - (BACK if first else 4) * H)), ('buoys', lambda: noaa('latest_obs/latest_obs.txt'))]
    if first:
        jobs += [(f'buoys {h:02d}Z', lambda h=h: noaa(f'hourly2/hour_{h:02d}.txt')) for h in {(now - k * H).hour for k in range(1, 7)}]
    for c, frm in LANDS:
        if lon > frm:
            jobs += [(c, lambda c=c, k=k: airports(c, now - 2 * k * H)) for k in range(3 if first else 1)]
    for name, job in jobs:
        try:
            for sid, la, lo, t, hpa in job():
                s = kept.get(sid) or (None if la is None else kept.setdefault(sid, [sid, round(la, 3), round(lo, 3), {}]))
                if s and 900 < hpa < 1070 and now - 26 * H < at(t) <= now + H:
                    s[3][t] = round(hpa, 1)
        except Exception as e:                              # noqa: BLE001  (one source that is down does not stop the others)
            print(f'{name}: {str(e)[:120]}', file=sys.stderr)
    old = iso(now - 26 * H)
    for s in kept.values():
        s[3] = {t: v for t, v in s[3].items() if t > old}
    kept = {k: s for k, s in kept.items() if s[3] and 38 < s[1] < 72 and -60 < s[2] < 32}
    put(f, json.dumps(kept, separators=(',', ':')))
    return kept


def reading(times, t):
    """A place's pressure at a whole hour: read then, or on the straight way between a reading before and one after, at most 40 minutes off each."""
    k = sorted((abs((at(s) - t) / H), (at(s) - t) / H, v) for s, v in times.items() if abs(at(s) - t) <= .67 * H)
    if not k:
        return None
    if k[0][0] < .06:
        return k[0][2]
    before, after = next((x for x in k if x[1] < 0), None), next((x for x in k if x[1] > 0), None)
    if not before or not after:
        return None
    w = -before[1] / (after[1] - before[1])
    return before[2] * (1 - w) + after[2] * w


# ── the fit ───────────────────────────────────────────────────────────────────
def on(F, la, lo):
    return nd.map_coordinates(F, [(LA[0] - la) / .25, (lo - LO[0]) / .25], order=1, mode='nearest')


def fit(F, low, obs):
    """One model's pressure held to the readings [(lat, lon, hPa)]: (lat, lon, hPa of the centre, km it can be out by, before and after in hPa)."""
    la, lo, p = np.array(obs, float).T
    sig = .7                                                # a reading's own error and what the grid cannot show, hPa

    def left(x):
        # the storm is moved, not the readings' surroundings: each reading asks the field at where it would have been
        c = low[0] + x[0], low[1] + x[1]
        w = np.exp(-(dist(la, lo, *c) / 900) ** 2)
        return p - on(F, la - w * x[0], lo - w * x[1]) - x[2] * np.exp(-(dist(la, lo, *c) / 450) ** 2) - x[3]
    both = lambda x: np.r_[left(x) / sig, x / np.array(USUAL)]                                   # noqa: E731
    # the slope over a good part of a grid cell: over a hair's breadth a field between its cells has none worth the name, and the search stops where it began
    slope = lambda x: np.stack([(both(x + d) - both(x - d)) / (2 * d.sum()) for d in np.diag((.12, .2, .4, .2))], 1)       # noqa: E731
    r = least_squares(both, np.zeros(4), jac=slope, x_scale=(.2, .3, 1, .5), loss='soft_l1')
    C = np.linalg.inv(r.jac.T @ r.jac)
    x = r.x
    room = float(np.hypot(np.sqrt(C[0, 0]) * KM, np.sqrt(C[1, 1]) * KM * np.cos(np.radians(low[0]))))
    rms = lambda v: float(np.sqrt(np.median(v ** 2)) * 1.4826)                                   # noqa: E731
    return low[0] + x[0], low[1] + x[1], low[2] + x[2] + x[3], room, rms(left(np.zeros(4))), rms(left(x))


def centre(models, readings, t):
    """The centre at an hour from the models' fields [(name, field, low)] and the readings, or None where they cannot tell."""
    obs = [(s[1], s[2], v) for s in readings.values() if (v := reading(s[3], t)) is not None]
    mid = np.mean([m[2][:2] for m in models], 0)
    obs = [o for o in obs if dist(o[0], o[1], *mid) < REACH]
    thin, seen = [], {}
    for o in obs:                                           # many airports side by side are not many witnesses
        k = round(o[0] / .8), round(o[1] / 1.2)
        seen[k] = seen.get(k, 0) + 1
        if seen[k] <= 2:
            thin.append(o)
    if len(thin) < FEW:
        return None
    got = [fit(F, low, thin) for _, F, low in models]
    la, lo, hpa = (float(np.mean([g[k] for g in got])) for k in range(3))
    apart = float(max(dist(la, lo, g[0], g[1]) for g in got))
    room = max(apart, float(np.mean([g[3] for g in got])))
    if room > SURE or np.mean([g[5] for g in got]) > 1.6:
        return None
    return dict(t=iso(t), lat=round(la, 2), lon=round(lo, 2), hpa=round(hpa, 1), room=round(room), n=len(thin), was=[round(float(k), 2) for k in mid])


def job(folder):
    now, runs = datetime.now(timezone.utc), T.here(folder)
    if not runs:
        raise SystemExit('no run has the storm')
    try:
        old = json.loads((folder / 'measured.json').read_text())
        old = old['centres'] if old['storm'] == T.STORM['id'] else {}
    except (OSError, ValueError, KeyError):
        old = {}
    lon = [s[1] for rs in runs.values() for r, p, _ in rs[-1:] if (s := T.spot(p, now))]
    readings = gather(folder, now, max(lon or [-60]))
    out, top = dict(old), now.replace(minute=0, second=0, microsecond=0)
    for k in range(3 if old else BACK):                     # an hour is worked out again while its last readings come in
        t = top - k * H
        got = T.at_hour(runs, t)
        models = [(m, F, s) for m, run, pts, f, s in got if (F := T.field(f, t, run, pts, s[:2])) is not None]
        c = centre(models, readings, t) if len(models) >= 2 else None
        if c:
            out[iso(t)] = c
    put(folder / 'measured.json', json.dumps(dict(storm=T.STORM['id'], updated=iso(now), centres=dict(sorted(out.items())))))
    last = max(out, default=None)
    print(json.dumps(dict(new=out != old, last=out.get(last))))


if __name__ == '__main__':
    job(Path(sys.argv[1]))
