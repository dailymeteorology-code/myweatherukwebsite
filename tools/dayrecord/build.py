"""The day record: every day's highest and lowest temperature and its rain, at 2 km over the UK and Ireland,
from 1 January 2025 on. It feeds "This month" and "This year" on Location Weather and the Climate Graph in
the Graphic Studio.

    python build.py --month 2026-07 --out DIR [--have FILE] [--workers 4]

How a day is made (a day is a UK day, midnight to midnight on the clock):
  temperature  the Met Office UKV's own highest and lowest of each hour, from the run an hour before
               (its shortest forecast, just after it has taken in the observations), and the day's extremes of those;
               then the airports' reports: each one's difference is spread over the map with a Gaussian weight,
               45 km and then 15 km, exactly as the site's live analysis does it (mdata/now.py).
               What is left is a steady lack (the airports report whole degrees, on the half hour, and miss the top of a
               sunny afternoon: 0.2 C in January, 0.8 in July). So a whole month is moved until each country's mean high
               and low are the ones the Met Office itself publishes for it; until they are out, by what such a month lacks
  rain         the Met Office radar composite, every 15 minutes, a 3 x 3 median against single hot cells, averaged to
               2 km. A day with some scans missing is scaled up to the whole day; with fewer than 4 in 5 it stays empty
All of it is public: the Met Office's open data on AWS (CC BY-SA 4.0) and the airports' METARs as Iowa State keeps them.

A month's file, days-YYYY-MM.bin.gz: a JSON head (its length first, 4 bytes) and int16 [cell][field][day], tenths of a
degree or of a millimetre, -32768 where there is nothing. The cells are the land of the UK and Ireland and 6 km of sea
round it, row by row from the north west (cells.npz, never moved); the head's `cells` counts them, cells.bin.gz lists
their grid indices, and `areas` holds each day's average over the UK, its countries and its climate districts.
"""
from __future__ import annotations

import argparse
import gzip
import json
import struct
import sys
import threading
import time
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
for p in ('modeldata', 'tcm-nova'):
    if str(ROOT / p) not in sys.path:
        sys.path.insert(0, str(ROOT / p))

RECORD = 1                                  # bump to make every month again
FIRST = date(2025, 1, 1)
LONDON = ZoneInfo('Europe/London')
FIELDS = ('tmax', 'tmin', 'rain')
MISSING = -32768
BUCKET = 'https://met-office-atmospheric-model-data.s3.eu-west-2.amazonaws.com'
AVERAGES = 'https://www.metoffice.gov.uk/pub/data/weather/uk/climate/datasets'
METARS = 'https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py'
STATIONS = ('EGAA EGAC EGAE EGBB EGNX EGCC EGCN EGDL EGDM EGDR EGDX EGDY EGFF EGGD EGGP EGGW EGHH EGHI EGHQ EGJB EGJJ EGKB EGKK EGLC EGLL EGMC '
            'EGMD EGNH EGNJ EGNM EGNS EGNT EGNV EGOV EGOS EGPA EGPB EGPC EGPD EGPE EGPF EGPH EGPI EGPK EGPL EGPM EGPN EGPO EGPR EGPU EGQL EGQS EGSH EGSS '
            'EGTE EGTK EGUB EGUL EGUN EGVN EGVO EGWU EGXC EGXE EGXW EGYD EGYM EICK EIDW EIKN EIKY EINN EISG EIWF EIDL').split()
_NC = threading.Lock()
_MASK = {}


def day_bounds(d):
    """A UK day's start and end, as UTC instants."""
    a = datetime(d.year, d.month, d.day, tzinfo=LONDON)
    n = d + timedelta(days=1)
    return a.astimezone(timezone.utc), datetime(n.year, n.month, n.day, tzinfo=LONDON).astimezone(timezone.utc)


def month_days(month):
    y, m = map(int, month.split('-'))
    d, out = date(y, m, 1), []
    while d.month == m:
        out.append(d)
        d += timedelta(days=1)
    return out


def cells():
    """The grid indices the record keeps: land of the UK and Ireland and 6 km round it (cells.npz, made by make_cells.py)."""
    if 'c' not in _MASK:
        _MASK['c'] = np.load(Path(__file__).with_name('cells.npz'))['cells']
    return _MASK['c']


COUNTRIES = ('England', 'Wales', 'Scotland', 'Northern_Ireland')
DISTRICTS = ('England_SE_and_Central_S', 'England_SW_and_S_Wales', 'East_Anglia', 'Midlands', 'England_E_and_NE',
             'England_NW_and_N_Wales', 'Scotland_N', 'Scotland_E', 'Scotland_W', 'Northern_Ireland')


def areas():
    """The UK, its four countries and the Met Office's climate districts, each as the record's cells in it."""
    if 'a' not in _MASK:
        z = np.load(Path(__file__).with_name('cells.npz'))
        m = {'UK': z['country'] > 0}
        m.update({n: z['country'] == i for i, n in enumerate(COUNTRIES, 1)})
        m.update({n: z['district'] == i for i, n in enumerate(DISTRICTS, 1)})
        _MASK['a'] = {n: np.flatnonzero(v) for n, v in m.items()}
    return _MASK['a']


def cells_file():
    """cells.bin.gz, for the site: how many (uint32), their grid indices (uint32), then each one's country and district (uint8)."""
    z = np.load(Path(__file__).with_name('cells.npz'))
    return gzip.compress(struct.pack('<I', z['cells'].size) + z['cells'].astype('<u4').tobytes() + z['country'].tobytes() + z['district'].tobytes(), 9)


def area_days(a):
    """[cell][field][day] -> {area: [[high, low, rain] a day]}, the mean over its land; None where under half of it has a value."""
    out = {}
    for n, i in areas().items():
        v = a[i]
        ok = v != MISSING
        k = ok.sum(0)
        m = np.where(k >= 0.5 * i.size, np.where(ok, v, 0).sum(0, dtype=np.int64) / np.maximum(k, 1) / 10, np.nan)
        out[n] = [[None if np.isnan(x) else round(float(x), 2) for x in d] for d in m.T]
    return out


# ── temperature ─────────────────────────────────────────────────────────────
def _fetch(url, tries=4):
    import urllib.error
    import urllib.request
    for k in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
        except Exception:
            pass
        time.sleep(1 + 3 * k)
    return None


def _grid(b):
    """One UKV file's field in C on the display grid (row 0 north)."""
    import netCDF4
    with _NC:
        ds = netCDF4.Dataset('f', memory=b)
        try:
            v = next(x for x in ds.variables.values() if x.ndim >= 2 and x.shape[-2:] == (970, 1042))
            a = np.ma.filled(v[...], np.nan).astype(np.float32).reshape(970, 1042)
            y = ds.variables['projection_y_coordinate'][:2]
        finally:
            ds.close()
    return (a[::-1] if y[1] > y[0] else a) - 273.15


def extremes(d):
    """The UKV's highest and lowest of the day, and how many of its hours were there."""
    a, b = day_bounds(d)
    hours, t = [], a + timedelta(hours=1)
    while t <= b:
        hours.append(t)
        t += timedelta(hours=1)

    def one(job):
        t, kind = job
        for lead in range(1, 7):
            run = t - timedelta(hours=lead)
            u = f'{BUCKET}/uk-deterministic-2km/{run:%Y%m%dT%H%MZ}/{t:%Y%m%dT%H%MZ}-PT{lead:04d}H00M-temperature_at_screen_level_{kind}-PT01H.nc'
            x = _fetch(u)
            if x:
                return kind, _grid(x)
        return kind, None

    hi = lo = None
    n = {'max': 0, 'min': 0}
    with ThreadPoolExecutor(8) as ex:
        for kind, g in ex.map(one, [(t, k) for t in hours for k in ('max', 'min')]):
            if g is None:
                continue
            n[kind] += 1
            if kind == 'max':
                hi = g if hi is None else np.fmax(hi, g)
            else:
                lo = g if lo is None else np.fmin(lo, g)
    need = len(hours) - 2
    return (hi if n['max'] >= need else None), (lo if n['min'] >= need else None), n


def reports(a, b):
    """The airports' temperatures between two days: {station: (lat, lon, [(time, C)])}."""
    q = '&'.join([f'station={s}' for s in STATIONS] + ['data=tmpc', f'year1={a.year}', f'month1={a.month}', f'day1={a.day}', f'year2={b.year}', f'month2={b.month}',
                                                      f'day2={b.day}', 'tz=Etc/UTC', 'format=onlycomma', 'latlon=yes', 'missing=empty', 'trace=empty', 'report_type=3', 'report_type=4'])
    x = _fetch(f'{METARS}?{q}')
    out = {}
    for line in (x or b'').decode('utf-8', 'ignore').splitlines()[1:]:
        p = line.split(',')
        if len(p) < 5 or not p[4]:
            continue
        try:
            t = datetime.strptime(p[1], '%Y-%m-%d %H:%M').replace(tzinfo=timezone.utc)
            out.setdefault(p[0], (float(p[3]), float(p[2]), []))[2].append((t, float(p[4])))
        except ValueError:
            continue
    return out


def station_day(obs, d):
    """[(lat, lon, highest or None, lowest or None)] for the stations that reported enough of the day."""
    a, b = day_bounds(d)
    out = []
    for lat, lon, rows in obs.values():
        r = [(t, v) for t, v in rows if a <= t <= b and -30 < v < 45]
        hrs = {int((t - a).total_seconds() // 3600) for t, _ in r}
        if len(hrs) < 8:
            continue
        whole = len(hrs) >= 21
        noon, dawn = len(hrs & set(range(10, 18))) >= 7, len(hrs & set(range(0, 9))) >= 8
        v = [x for _, x in r]
        if whole or noon or dawn:
            out.append((lat, lon, max(v) if whole else None, min(v) if whole else None))
    return out


def corrected(bg, st):
    """The background pulled to what the airports measured (mdata/now.py's two passes)."""
    from mdata.now import spread, to_grid
    st = [(la, lo, v) for la, lo, v in st if v is not None]
    if not st or bg is None:
        return bg, 0
    gx, gy = to_grid([s[1] for s in st], [s[0] for s in st])
    use = []
    for x, y, (_, _, v) in zip(gx, gy, st):
        i, j = int(x), int(y)
        if 0 <= i < bg.shape[1] and 0 <= j < bg.shape[0] and np.isfinite(bg[j, i]) and abs(v - bg[j, i]) <= 6:
            use.append((float(x), float(y), v))
    if not use:
        return bg, 0
    one = spread([(x, y, v - bg[int(y), int(x)]) for x, y, v in use], bg, 45)
    return spread([(x, y, v - one[int(y), int(x)]) for x, y, v in use], one, 15), len(use)


# ── the level of a month ────────────────────────────────────────────────────
# what a month's highs and lows lack until the Met Office's own means are out (C to add): checked against them in January,
# July and October (0.22 0.84 0.39 and -0.44 -0.10 -0.07); in between the highs follow the height of the midday sun
SEASON = {'tmax': (.22, .36, .54, .70, .81, .86, .84, .76, .61, .39, .27, .18), 'tmin': (-.44, -.35, -.2, -.1, -.1, -.1, -.1, -.1, -.1, -.07, -.25, -.4)}


def official(month):
    """The Met Office's mean high and low of a month, [[high, low] for each country], or None while they are not out."""
    y, m = map(int, month.split('-'))
    out = []
    for c in COUNTRIES:
        row = []
        for kind in ('Tmax', 'Tmin'):
            b = _fetch(f'{AVERAGES}/{kind}/date/{c}.txt')
            line = next((l for l in (b or b'').decode('latin-1').splitlines() if l.startswith(f'{y} ')), '')
            v = line[4 + 7 * (m - 1):4 + 7 * m].strip()                  # a year, then seven characters a month; blank until it is out
            try:
                row.append(float(v))
            except ValueError:
                return None
        out.append(row)
    return out


def country_shares():
    """[cell][country]: 1 well inside a country, passing over some 50 km at a border; the sea and the rest of Ireland go with the nearest."""
    if 's' not in _MASK:
        from mdata import common as C
        from scipy import ndimage
        z = np.load(Path(__file__).with_name('cells.npz'))
        w = []
        for i in range(1, len(COUNTRIES) + 1):
            g = np.zeros(C.NY * C.NX, np.float32)
            g[z['cells'][z['country'] == i]] = 1
            w.append(ndimage.gaussian_filter(g.reshape(C.NY, C.NX), 12).ravel()[z['cells']] + 1e-9)
        w = np.stack(w, 1).astype(np.float64)
        _MASK['s'] = w / w.sum(1, keepdims=True)
    return _MASK['s']


def move(a, by, sign=1):
    """[cell][field][day] with its highs and lows moved by `by` (C, [country][high, low]), exactly undone with sign=-1."""
    w = country_shares()
    even = (np.arange(len(w)) * 0.6180339887498949 % 1)[:, None]          # tenths, rounded up or down in turn so that the mean is kept
    s = np.floor(10 * w @ np.asarray(by, float) + even).astype(np.int16) * sign
    out = a.copy()
    out[:, :2] = np.where(a[:, :2] == MISSING, MISSING, a[:, :2] + s[:, :, None])
    return out


def level(month, a, tries=0):
    """How far to move a month's highs and lows: {'from': 'met office' or 'season', 'by': [country][high, low], 'tries'}."""
    whole = a.shape[2] == len(month_days(month)) and (a[:, :2] != MISSING).any(0).mean() >= 0.9
    want = official(month) if whole else None
    if want:
        ask = []
        for c, w in zip(COUNTRIES, want):
            v = a[areas()[c], :2].astype(np.float64)
            ok = v != MISSING
            ask.append([x - (v[:, f][ok[:, f]].mean() / 10) for f, x in enumerate(w)])
        if np.abs(ask).max() < 2.5:                                       # more than that is not a steady lack: something is wrong
            each = np.stack([country_shares()[areas()[c]].mean(0) for c in COUNTRIES])
            return {'from': 'met office', 'by': np.linalg.solve(each, np.array(ask)).round(3).tolist(), 'tries': 0}
    m = int(month[5:]) - 1
    return {'from': 'season', 'by': [[SEASON['tmax'][m], SEASON['tmin'][m]]] * len(COUNTRIES), 'tries': tries + 1 if whole else 0}


# ── rain ────────────────────────────────────────────────────────────────────
def rain(d):
    """The radar's total for the day at 2 km (mm), and how many of its scans were there."""
    from mdata.live import radar_rate
    from scipy import ndimage
    a, b = day_bounds(d)
    times, t = [], a + timedelta(minutes=15)
    while t <= b:
        times.append(t)
        t += timedelta(minutes=15)
    tot = seen = None
    n = 0
    lock = threading.Lock()

    def one(t):
        nonlocal tot, seen, n
        try:
            r = radar_rate(t)
        except Exception:
            return
        ok = np.isfinite(r)
        r = ndimage.median_filter(np.nan_to_num(r), size=3)
        with lock:
            tot = r * 0.25 if tot is None else tot + r * 0.25
            seen = ok.astype(np.int16) if seen is None else seen + ok
            n += 1
    with ThreadPoolExecutor(4) as ex:
        list(ex.map(one, times))
    if n < 0.8 * len(times):
        return None, n
    ny, nx = tot.shape
    mm = np.where(seen >= 0.6 * n, tot * len(times) / np.maximum(seen, 1), np.nan)
    return np.nanmean(mm.reshape(ny // 2, 2, nx // 2, 2), axis=(1, 3)).astype(np.float32), n


# ── a day, a month ──────────────────────────────────────────────────────────
def pack(a):
    """A field at the record's cells, in tenths."""
    if a is None:
        return np.full(cells().size, MISSING, np.int16)
    v = a.ravel()[cells()]
    return np.where(np.isfinite(v), np.clip(np.rint(np.nan_to_num(v) * 10), -32000, 32000), MISSING).astype(np.int16)


def one_day(d, obs):
    import warnings
    warnings.simplefilter('ignore')
    t0 = time.time()
    hi, lo, hrs = extremes(d)
    st = station_day(obs, d)
    hi, n1 = corrected(hi, [(la, lo_, a) for la, lo_, a, _ in st])
    lo, n2 = corrected(lo, [(la, lo_, b) for la, lo_, _, b in st])
    if hi is not None and lo is not None:
        lo = np.minimum(lo, hi)
    r, scans = rain(d)
    info = {'hours': [hrs['max'], hrs['min']], 'stations': [n1, n2], 'scans': scans}
    print(f'{d} {info} {time.time() - t0:.0f} s', flush=True)
    return d, np.stack([pack(hi), pack(lo), pack(r)]), info


def read_month(path):
    b = gzip.decompress(Path(path).read_bytes())
    n = struct.unpack('<I', b[:4])[0]
    head = json.loads(b[4:4 + n])
    return head, np.frombuffer(b, np.int16, offset=4 + n).reshape(head['cells'], len(head['fields']), len(head['days']))


def write_month(path, month, got, info, tries=0):
    days = sorted(got)
    a = np.stack([got[d] for d in days], -1).transpose(1, 0, 2)
    lev = level(month, a, tries)
    a = move(a, lev['by'])
    head = {'record': RECORD, 'month': month, 'days': days, 'fields': list(FIELDS), 'cells': int(cells().size), 'scale': 0.1, 'missing': MISSING,
            'areas': area_days(a), 'level': lev,
            'info': {d: info.get(d) for d in days}, 'made': datetime.now(timezone.utc).isoformat(timespec='seconds')}
    h = json.dumps(head).encode()
    h += b' ' * (-(4 + len(h)) % 8)
    Path(path).write_bytes(gzip.compress(struct.pack('<I', len(h)) + h + np.ascontiguousarray(a).tobytes(), 6))
    return lev


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--month')
    ap.add_argument('--cells', action='store_true', help='only write the list of cells')
    ap.add_argument('--out', required=True)
    ap.add_argument('--have')
    ap.add_argument('--days', type=int, default=0, help='only the first N missing days (a test)')
    ap.add_argument('--workers', type=int, default=4)
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    idx = np.asarray(cells(), np.uint32)
    if a.cells:
        (out / 'cells.bin.gz').write_bytes(cells_file())
        return
    got, info, tries = {}, {}, 0
    if a.have and Path(a.have).exists():
        head, x = read_month(a.have)
        if head.get('record') == RECORD and head['cells'] == idx.size:
            tries = head['level']['tries']
            x = move(x, head['level']['by'], -1)                          # as they were made
            for k, d in enumerate(head['days']):
                got[d] = x[:, :, k].T.copy()
                info[d] = (head.get('info') or {}).get(d)
    # a day is made three hours after it ends (its last files are out by then), and made again while something of it was missing
    done = datetime.now(timezone.utc) - timedelta(hours=3)
    young = lambda d: (done - day_bounds(d)[1]).days < 5
    lacks = lambda d: (got[d.isoformat()] == MISSING).all(1).any()
    want = [d for d in month_days(a.month) if d >= FIRST and day_bounds(d)[1] <= done and (d.isoformat() not in got or (lacks(d) and young(d)))]
    if a.days:
        want = want[:a.days]
    print(f'{a.month}: {len(got)} days kept, {len(want)} to make, {idx.size} cells', flush=True)
    if want:
        make(a.workers, want, got, info)
    if not got:
        return
    lev = write_month(out / f'days-{a.month}.bin.gz', a.month, got, info, tries)
    print('level:', lev, flush=True)
    print('written', (out / f'days-{a.month}.bin.gz').stat().st_size // 1024, 'KB', flush=True)
    # the file's state, for its label on the release (plan.py reads it)
    again = sum(1 for d in month_days(a.month) if d.isoformat() in got and lacks(d) and young(d))
    (out / f'days-{a.month}.label').write_text(f"r{RECORD} d{len(got)} o{again} t{lev['tries']}")


def make(workers, want, got, info):
    obs = reports(want[0] - timedelta(days=1), want[-1] + timedelta(days=2))
    print(f'{len(obs)} airports, {sum(len(v[2]) for v in obs.values())} reports', flush=True)
    with ProcessPoolExecutor(min(workers, len(want))) as ex:
        for d, x, i in ex.map(one_day, want, [obs] * len(want)):
            got[d.isoformat()], info[d.isoformat()] = x, i


if __name__ == '__main__':
    main()
