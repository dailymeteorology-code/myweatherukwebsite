"""Current conditions on the display grid every 15 minutes, and every day's observed extremes.

    run from `python -m mdata.live update` (every 2 minutes); works only on new times

Analysis, every quarter of an hour t: as soon as the radar's image of t is in, or without it once it has been waited for
WAIT_MIN minutes. Until 28 Dec 2026 there was none without an image, and when the Met Office's radar stopped (26 Dec 2026, 14:15)
the temperature, the wind and the pressure stopped with it, though none of them needs it. Of these maps only the weather's rain
does: without the image it is MWUK's (rain_at). A time done without its image is done again when that comes in after all.
  1. Background: the newest UKV run's fields at t, linear between its hourly steps (2 km — the
     display grid itself).
  2. Observations: the METAR reports of the UK and Irish airports (NOAA aviationweather.gov, the
     official feed of what the stations send; keyless). Each station's difference from the
     background — temperature, dew point, wind, gust, pressure — is spread over the map with a
     Gaussian weight that relaxes to the model between stations:
         field = background + sum(w_i r_i) / (sum(w_i) + 0.25),   w_i = exp(-(d_i / L)^2)
     so a station pulls its own cell 80 % of the way to what it measured.
  3. Rain is the Met Office 1 km radar composite at t (observed). Its type (rain, sleet, snow,
     freezing rain) is half the height of the UKV's snow line and half the analysed wet bulb, then
     what airports and people report (derived.radar_phase); now_ptype is that type wherever the radar has an echo, and radar_type
     the 1 km radar by kind and strength (derived.typed_rate). The weather type adds LEELA lightning
     (strikes within 15 km in the past 20 minutes), the same snow share, and the analysed visibility.
  4. Cloud is half what Meteosat saw (sat_cloud below, within half an hour of t) and half the
     UKV's, corrected by the airports' own cloud reports (station_cloud); the UKV alone where
     there is no satellite view.
  5. Visibility is MWUK's (mdata/fog.py; the UKV's where that is not to be had), held to what the
     airports report (analyse_vis below): each one's ratio to the model, spread over the map and
     over ground of about its own height, since fog in Britain is very often low cloud sitting on
     the higher ground. Before 4 Dec 2026 the page's "now" had the model's visibility alone, and
     read "Overcast" in thick fog; until 27 Dec 2026 it was the UKV's under the reports.
  Products: live/now_<var>/<YYYYmmddTHHMM>.bin (display grid, k = 1).

Observed days (Europe/London): observed/<YYYY-MM-DD>/ holds the day's highest and lowest of
every analysed field, the radar rainfall total and peak rate (1 km), the lightning strikes, and
each METAR station's own extremes. Updated with every analysis and kept for good.
"""
from __future__ import annotations

import gzip
import json
import struct
import time
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import numpy as np

from . import fog
from .common import DATA, DX, NX, NY, PROJ, STATIC, X0, Y_TOP, frames_root, read_frame, write_frame, write_json
from .derived import PHASE_MADE, RT_HI, radar_phase, typed_rate, weather_type
from .models import UKV, _feels, _windchill
from .motion import midway, motion

LIVE = DATA / 'live'
OBS = DATA / 'observed'
CACHE = LIVE / '_ukv'
LONDON = ZoneInfo('Europe/London')
KEEP_H = 12
PER_CYCLE = 6                                    # analyses per 2-minute cycle (backfill catches up)
WAIT_MIN = 12                                    # an image is in 5 to 7 minutes after its time: later than this it is not waited for
# By country, two hours at a time. The bounding-box query this used thinned a large box to 64
# stations (Luton, Gatwick, Oxford and Newcastle among those left out), and every answer stops
# at 400 reports, which three hours of the UK's 88 stations overrun.
METAR_URL = 'https://aviationweather.gov/api/data/metar?ids={ids}&format=json&hours=2&date={end}'
METAR_GROUPS = ('~gb', '~ie,~im,~je,~gg')
KT = 1.150779                                    # knots -> mph

# product: label, unit, encoding, the day statistics kept for it
NOW = {
    'now_t2':        ('Temperature', '°C', dict(lo=-35, hi=45), ('max', 'min')),
    'now_td2':       ('Dew point', '°C', dict(lo=-35, hi=35), ('max', 'min')),
    'now_rh2':       ('Humidity', '%', dict(lo=0, hi=100), ('max', 'min')),
    'now_wind10':    ('Wind speed', 'mph', dict(lo=0, hi=150), ('max',)),
    'now_wdir10':    ('Wind direction', '°', dict(lo=0, hi=360), ()),
    'now_gust10':    ('Wind gusts', 'mph', dict(lo=0, hi=150), ('max',)),
    'now_mslp':      ('Pressure', 'hPa', dict(lo=930, hi=1060), ('max', 'min')),
    'now_windchill': ('Wind chill', '°C', dict(lo=-45, hi=35), ('min',)),
    'now_feels':     ('Feels like', '°C', dict(lo=-45, hi=45), ('max', 'min')),
    'now_tcc':       ('Cloud cover', '%', dict(lo=0, hi=100), ()),
    'now_vis':       ('Visibility', 'km', dict(lo=0, hi=60, scale='sqrt'), ()),
    'now_wx':        ('Weather', '', dict(lo=0, hi=254), ()),
    'now_ptype':     ('Precipitation type', '', dict(lo=0, hi=12), ()),
}
# the radar by type, 1 km: one code a cell (derived.radar_type), so its bytes are the codes themselves
RADAR_TYPE_ENC = dict(lo=0, hi=254)
UKV_VARS = ('t2', 'td2', 'wind10', 'gust10', 'mslp', 'tcc', 'vis', 'precip_rate', 'snow_rate', 'wbfz')
# residual spreading: field, length scale (km), largest believable station-minus-model difference
SPREAD = {'t2': (45, 8), 'td2': (45, 8), 'wind10': (40, 25), 'gust10': (35, 30), 'mslp': (120, 6)}
SECOND_KM = {'t2': 15, 'td2': 15}                # a second, closer pass for these (analyse)

_U = UKV()


def _utc(s):
    return datetime.fromisoformat(s.replace('Z', '+00:00')).astimezone(timezone.utc)


def to_grid(lon, lat):
    from pyproj import Transformer
    x, y = Transformer.from_crs('EPSG:4326', PROJ, always_xy=True).transform(np.asarray(lon, float), np.asarray(lat, float))
    return (x - (X0 - DX / 2)) / DX, ((Y_TOP + DX / 2) - y) / DX


# ── background: UKV at the analysis time ─────────────────────────────────────
def ukv_hour(V, only=None):
    """{field: display-grid array} at the whole hour V, from the newest UKV run that has it. `only`: these fields are enough."""
    from nova.io_aws import exists
    f = CACHE / f'{V:%Y%m%dT%H}.npz'
    if only and f.exists():
        with np.load(f) as z:
            if all(k in z.files for k in only):
                return {k: z[k] for k in only}
    if f.exists():
        with np.load(f) as z:
            out = {k: z[k] for k in z.files}
        # an hour cached before a field joined UKV_VARS: that field from the same run, added to it;
        # only for the last few hours, as the backfill of older ones would fetch an hour per
        # analysis and hold the radar back (12 Nov 2026: one cycle took over nine minutes)
        lack = [v for v in UKV_VARS if v not in out]
        if lack and 'run' in out and V >= datetime.now(timezone.utc) - timedelta(hours=3):
            run = datetime.fromtimestamp(float(out['run']), timezone.utc)
            h = int((V - run).total_seconds() // 3600)
            got = False
            for v in lack:
                try:
                    out[v] = _U.field(run, h, v, None).astype(np.float32)
                    got = True
                except Exception:
                    pass
            if got:
                np.savez_compressed(f, **out)
        return out
    now = datetime.now(timezone.utc)
    newest = min(V, now.replace(minute=0, second=0, microsecond=0))
    for back in range(0, 14):
        run = newest - timedelta(hours=back)
        h = int((V - run).total_seconds() // 3600)
        if h < 0 or h > 54:
            continue
        if not exists(_U.url(run, h, _U.files['t2'])):
            continue
        out = {}
        for v in UKV_VARS:
            try:
                out[v] = _U.field(run, h, v, None).astype(np.float32)
            except Exception:
                pass
        try:
            out['wdir'] = np.mod(_U._read(run, h, 'wind_direction_at_10m')[0], 360).astype(np.float32)
        except Exception:
            pass
        if 't2' not in out:
            continue
        CACHE.mkdir(parents=True, exist_ok=True)
        np.savez_compressed(f, run=np.array(run.timestamp()), **out)
        return out
    raise FileNotFoundError(f'no UKV run has {V:%d %H}Z')


def background(t):
    V0 = t.replace(minute=0, second=0, microsecond=0)
    a = ukv_hour(V0)
    if t == V0:
        return a
    b = ukv_hour(V0 + timedelta(hours=1))
    f = (t - V0).total_seconds() / 3600
    out = {k: (a[k] * (1 - f) + b[k] * f).astype(np.float32) for k in a if k in b and k not in ('wdir', 'run')}
    if 'wdir' in a and 'wdir' in b:                    # direction through its components
        ra, rb = np.radians(a['wdir']), np.radians(b['wdir'])
        s, c = np.sin(ra) * (1 - f) + np.sin(rb) * f, np.cos(ra) * (1 - f) + np.cos(rb) * f
        out['wdir'] = np.mod(np.degrees(np.arctan2(s, c)), 360).astype(np.float32)
    return out


def hour_range(t, names):
    """{field: (lowest, highest)} the UKV gives each cell from an hour before t to the next whole hour; {} where an hour is missing."""
    V0 = t.replace(minute=0, second=0, microsecond=0)
    f = (t - V0).total_seconds() / 3600
    try:
        a, b, c = (ukv_hour(V0 + timedelta(hours=k), names) for k in (-1, 0, 1))
        out = {}
        for v in names:
            hs = (a[v] * (1 - f) + b[v] * f, b[v], c[v])          # straight lines between the hours: the ends are the extremes
            out[v] = np.minimum.reduce(hs).astype(np.float32), np.maximum.reduce(hs).astype(np.float32)
        return out
    except Exception:                                             # no such hour, or it could not be had: the correction goes unlimited
        return {}


# ── observations ─────────────────────────────────────────────────────────────
# a METAR layer's share of the sky: FEW 1-2 oktas, SCT 3-4, BKN 5-7, OVC 8 (VV: sky hidden by fog)
OKTA_SHARE = {'FEW': 0.19, 'SCT': 0.44, 'BKN': 0.75, 'OVC': 1.0, 'OVX': 1.0, 'VV': 1.0}
CLEAR_CODES = {'CLR', 'SKC', 'NCD', 'NSC', 'CAVOK'}


def metar_sees(r):
    """How high a station's cloud report reaches: 'low' for CAVOK and NSC (they only say there is
    no cloud below 5,000 ft) and for an automatic station's NCD, 'all' otherwise (the layers it
    reports).

    NCD counts as low only. The ceilometer looks straight up and misses thin middle cloud: at 17:00
    on 22 Oct 2026 Luton and Stansted said NCD under the sheet of cloud ahead of a front, which
    Meteosat had over all of them with tops of 2-6 km, and Dunstable, cloudy, read "Mostly clear"."""
    covers = [str(c.get('cover') or '').upper() for c in (r.get('clouds') or []) if isinstance(c, dict)] + [str(r.get('cover') or '').upper()]
    return 'low' if any(c in ('CAVOK', 'NSC', 'NCD') for c in covers) else 'all'


def metar_cloud(r):
    """The cloud a METAR reports, as % of the sky (layers overlapping at random), or None if it
    says nothing about cloud. An automatic station's ceilometer sees nothing above about
    12,000 ft, so this is a floor on the cloud there, never a ceiling."""
    layers = r.get('clouds') or []
    covers = [str(c.get('cover') or '').upper() for c in layers if isinstance(c, dict)]
    if not covers and r.get('cover'):
        covers = [str(r['cover']).upper()]
    if not covers:
        return None
    clear = 1.0
    for c in covers:
        clear *= 1 - OKTA_SHARE.get(c, 0.0)
    return round(100 * (1 - clear), 1) if any(c in OKTA_SHARE or c in CLEAR_CODES for c in covers) else None


def metars(hours=3):
    from nova.io_aws import get
    rows, seen = [], set()
    end = datetime.now(timezone.utc)
    for k in range(max(1, int(np.ceil(hours / 2)))):
        stamp = (end - timedelta(hours=2 * k)).strftime('%Y-%m-%dT%H:%M:%SZ')
        for ids in METAR_GROUPS:
            for r in json.loads(get(METAR_URL.format(ids=ids, end=stamp), tries=3, timeout=60)):
                key = (r.get('icaoId'), r.get('obsTime'))
                if key not in seen:
                    seen.add(key)
                    rows.append(r)
    out = []
    for r in rows:
        try:
            vis = r.get('visib')
            vis_km = 10.0 if isinstance(vis, str) and vis.endswith('+') else float(vis) * 1.609344 if vis not in (None, '') else None
        except Exception:
            vis_km = None
        num = lambda k: float(r[k]) if isinstance(r.get(k), (int, float)) else None   # noqa: E731
        out.append({'id': r['icaoId'], 'name': (r.get('name') or r['icaoId']).split(',')[0], 'lat': r['lat'], 'lon': r['lon'],
                    'elev': r.get('elev') or 0, 't': r['obsTime'], 'temp': num('temp'), 'dewp': num('dewp'),
                    'wspd': num('wspd') * KT if num('wspd') is not None else None,
                    'wgst': num('wgst') * KT if num('wgst') is not None else None,
                    'wdir': num('wdir'), 'pres': num('altim'), 'vis': vis_km, 'wx': r.get('wxString') or '', 'auto': ' AUTO ' in (r.get('rawOb') or ''),
                    'cloud': metar_cloud(r), 'sees': metar_sees(r)})
    if out:
        gx, gy = to_grid([o['lon'] for o in out], [o['lat'] for o in out])
        for o, x, y in zip(out, gx, gy):
            o['gx'], o['gy'] = float(x), float(y)
    return [o for o in out if 0 <= o['gx'] < NX and 0 <= o['gy'] < NY]


_YX = None


def spread(st, field, L_km, w0=0.25):
    """sum(w r) / (sum(w) + w0) for station residuals st = [(gx, gy, r)]."""
    global _YX
    if _YX is None:
        _YX = (np.arange(NY, dtype=np.float32)[:, None] + 0.5, np.arange(NX, dtype=np.float32)[None, :] + 0.5)
    num = np.zeros((NY, NX), np.float32)
    den = np.zeros((NY, NX), np.float32)
    Lc = L_km / (DX / 1000.0)
    for x, y, r in st:
        x0, x1 = int(max(0, x - 3 * Lc)), int(min(NX, x + 3 * Lc + 1))
        y0, y1 = int(max(0, y - 3 * Lc)), int(min(NY, y + 3 * Lc + 1))
        w = np.exp(-(((_YX[1][:, x0:x1] - x) ** 2) + ((_YX[0][y0:y1] - y) ** 2)) / (Lc * Lc))
        num[y0:y1, x0:x1] += w * r
        den[y0:y1, x0:x1] += w
    return field + num / (den + w0)


def two_passes(obs, field, L_km, close_km):
    """The field drawn to what the stations measured, obs = [(gx, gy, value)]: wide, then close round each station what that left."""
    for L in (L_km, close_km):
        field = spread([(x, y, ob - float(field[int(y), int(x)])) for x, y, ob in obs], field, L)
    return field


def in_time(A, obs, rng, L_km, close_km):
    """The analysis A without what is only a matter of timing. When a front comes a little sooner or later than the UKV has it,
    a station's report differs from the model's hour by several degrees, though the model has the same value within the hour;
    spread as a correction, that made air warmer than either side of the front (26 Dec 2026, 13:00: Bristol 14.6 C as the cold
    front reached it, with 11 to 13 C at every airport around, and "H:15" for the day). So a cell keeps within what the UKV itself
    gives it over the hour (rng: lowest, highest), moved by the part of the stations' differences that no shift in time explains.
    Airports left out in turn, 26 Dec 2026, a mild morning and a cold front, 3,120 values: mean error 0.531 -> 0.520 C, of a
    day's high 0.50 -> 0.46 C."""
    lo, hi = rng
    beyond = []
    for x, y, ob in obs:
        j, i = int(y), int(x)
        beyond.append((x, y, ob - min(max(ob, float(lo[j, i])), float(hi[j, i]))))
    more = two_passes(beyond, np.zeros_like(lo), L_km, close_km)
    return np.clip(A, lo + more, hi + more)


TYPE_KM = (15, 5)                                # how far a report of what is falling is felt, and the second pass close round it
SEEN_MIN = (10, 45)                              # what somebody saw counts from this long before they said so to this long after


def _type_nudge(field, st):
    """derived.radar_phase's pull towards the reports of what is falling, st = [(gx, gy, report - field)]. In two
    passes, so that each has its say close round itself however near the next one is: Dunstable is 10 km from the
    airport at Luton."""
    return two_passes([(x, y, r + float(field[int(y), int(x)])) for x, y, r in st], field, *TYPE_KM)


def seen(t):
    """What people say is falling where they are, at t, as reports for radar_phase: live/seen.json,
    [{"t": ISO time, "lat", "lon", "wx": "SN" | "RASN" | "RA" | "FZRA", "place"}]. None of it there: none."""
    try:
        rows = json.loads((LIVE / 'seen.json').read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return []
    out = []
    for r in rows:
        try:
            late = (t - _utc(r['t'])).total_seconds() / 60
            if -SEEN_MIN[0] <= late <= SEEN_MIN[1]:
                x, y = to_grid([float(r['lon'])], [float(r['lat'])])
                if 0 <= x[0] < NX and 0 <= y[0] < NY:
                    out.append({'id': r.get('place') or 'seen', 'wx': str(r['wx']), 'gx': float(x[0]), 'gy': float(y[0]), 'late': abs(late)})
        except (KeyError, TypeError, ValueError):
            continue
    last = {}                                          # of one place, what was said nearest the time
    for o in sorted(out, key=lambda o: -o['late']):
        last[o['id']] = o
    return list(last.values())


# ── visibility ───────────────────────────────────────────────────────────────
VIS_L_KM = 35                                    # how far an airport's visibility is felt
VIS_NEAR_KM = 12                                 # the second, closer pass
VIS_H_M = 120                                    # ... and how far up or down the hill
VIS_H_FOG_UP_M = 250                             # a station in fog speaks for the ground above it further: that ground is in the same cloud
VIS_CAP = 10.0                                   # a METAR says no more than "10 km or more"
_OROG = None


def _orog():
    """The height of the ground on the display grid (the UKV's own 2 km orography), kept in
    static/orog.npy; None where it cannot be had (the visibility is then spread by distance alone)."""
    global _OROG
    if _OROG is None:
        f = STATIC / 'orog.npy'
        try:
            _OROG = np.load(f)
        except Exception:
            try:
                from .static import orography
                _OROG = np.asarray(orography(), np.float32)
                if _OROG.shape != (NY, NX):
                    raise ValueError(f'orography {_OROG.shape}')
                np.save(f, _OROG)
            except Exception as e:
                print(f'[now] orography: {type(e).__name__}: {e}', flush=True)
                _OROG = False
    return None if _OROG is False else _OROG


def metar_vis(o):
    """The visibility a report gives, km (10 = "10 km or more"); a report of fog with no figure
    counts as 500 m. Shallow, patchy and nearby fog (MIFG, BCFG, PRFG, VCFG) is not fog at the
    station, and its figure is the one it gives."""
    if o.get('vis') is not None:
        return float(o['vis'])
    return 0.5 if any(w.lstrip('+-') in ('FG', 'FZFG') for w in str(o.get('wx') or '').split()) else None


def in_fog(near):
    """The airports that report fog: [[lat, lon, metres above the sea], ...]. Noted with the analysis, so that a place's page can tell fog
    that somebody sees from fog that only MWUK has there (server/locationWeather.js fogSeen)."""
    seen = [(o, metar_vis(o)) for o in near.values()]
    return [[round(o['lat'], 3), round(o['lon'], 3), o.get('elev')] for o, km in seen if km is not None and km < 1]


def _spread_vis(st, L_km, oro):
    """sum(w r) / (sum(w) + 0.25) for st = [(gx, gy, r, elevation, foggy)]: the weight falls off
    with distance and with the difference in height between the station and the ground."""
    global _YX
    if _YX is None:
        _YX = (np.arange(NY, dtype=np.float32)[:, None] + 0.5, np.arange(NX, dtype=np.float32)[None, :] + 0.5)
    num = np.zeros((NY, NX), np.float32)
    den = np.zeros((NY, NX), np.float32)
    Lc = L_km / (DX / 1000.0)
    for x, y, r, z, foggy in st:
        x0, x1 = int(max(0, x - 3 * Lc)), int(min(NX, x + 3 * Lc + 1))
        y0, y1 = int(max(0, y - 3 * Lc)), int(min(NY, y + 3 * Lc + 1))
        w = np.exp(-(((_YX[1][:, x0:x1] - x) ** 2) + ((_YX[0][y0:y1] - y) ** 2)) / (Lc * Lc))
        if oro is not None and z is not None:
            dz = oro[y0:y1, x0:x1] - z
            w = w * np.exp(-(dz / np.where((dz > 0) & foggy, VIS_H_FOG_UP_M, VIS_H_M)) ** 2)
        num[y0:y1, x0:x1] += w * r
        den[y0:y1, x0:x1] += w
    return num / (den + 0.25)


def _mwuk(t, var, fit=lambda status: True):
    """(MWUK's map of the whole hour at or before t, that of the next, how far t is from the one to the other: 0 to 1), from its newest
    run that has both and whose status `fit`s; None where there is none."""
    V0 = t.replace(minute=0, second=0, microsecond=0)
    f = (t - V0).total_seconds() / 3600
    for d in sorted((frames_root('uk') / 'consensus').glob('*Z'), reverse=True)[:4]:
        try:
            h = int((V0 - datetime.strptime(d.name, '%Y%m%dT%H%MZ').replace(tzinfo=timezone.utc)).total_seconds() // 3600)
            if h < 0 or not fit(json.loads((d / var / 'status.json').read_text())):
                continue
            a, b = (read_frame(d / var / f'{h + k}.bin')[0] for k in (0, int(f > 0)))
        except Exception:                                         # not made yet, or not that far
            continue
        return a, b, f
    return None


def mwuk_vis(t):
    """MWUK's visibility at t, km (mdata/fog.py: made for the places with every run of its), between two hours by its logarithm."""
    got = _mwuk(t, 'vis', lambda status: status.get('made') == fog.MADE)               # (the way before: the middle of the models')
    if got is None:
        return None
    a, b = (np.log(np.maximum(x, 0.03)) for x in got[:2])
    return np.exp(a + np.float32(got[2]) * (b - a)).astype(np.float32)


def rain_at(t):
    """MWUK's rain at t, mm/h, for a time the radar has no image of (its last one is in the hours after it, mdata/ahead.py): between two
    hours the rain of the one is carried on and that of the other back; None where there is none."""
    got = _mwuk(t, 'precip_rate')
    if got is None or not got[2]:
        return got and got[0]
    return midway(*got, 1.0, motion(got[:2], [0.0, 1.0]))


def analyse_vis(bg, near, t2, td2, skip=None):
    """The visibility now, km: a model's (`bg`), held to the airports' reports.

    The model and the reports are compared as ratios (500 m against 5 km is as wrong as 5 km against
    50), and only up to 10 km, the most a METAR says. Each station's ratio is spread as the
    temperature's is, in two passes (wide, then close), and less to ground well above or below
    the station. Air the analysis has dry cannot hold fog, whatever the model says: the dew point
    2 C under the temperature is no worse than mist, 4 C under is clear.

    4 Dec 2026, 12:20: Luton reported fog at 350 m, as did Leeds Bradford, Bristol and Cardiff;
    the UKV had 5 km at Dunstable, and the page said "Overcast".

    Scored at 12:30 that day against the 89 airports reporting: the same class as reported (fog under
    1 km, mist under 5, clear) at 88 with their own report in, 69 with it left out, the UKV alone 69;
    the size of the error x1.07, x1.50 and x1.69. So it is right where there is an airport within
    about 30 km at a like height, and a little better than the model elsewhere: fog is patchy, and
    11 airports in fog did not give each other away. (A rule putting fog wherever the ground reaches
    the airports' cloud bases was tried and left out: one more fog found, one false one.)

    27 Dec 2026, MWUK's visibility under it in place of the UKV's: scored on 17,032 reports of 2026 at the
    other weather stations and at airports left out, of the fog that came it had 39 % and not 19
    (36 % of what it had was there, before 38), of the mist 54 % and not 29.

    skip: a station id left out (for scoring the analysis against it)."""
    known = np.isfinite(bg) if bg is not None else np.isfinite(t2)
    full = np.nan_to_num(bg, nan=20.0) if bg is not None else np.full((NY, NX), 20.0, np.float32)
    dep = np.nan_to_num(t2 - td2, nan=0.0)
    cap = np.maximum(np.clip(full, 0.03, VIS_CAP), np.interp(dep, [1.0, 2.0, 4.0], [0.0, 1.5, 6.0])).astype(np.float32)
    oro = _orog()
    obs = []
    for o in near.values():
        ob = metar_vis(o)
        if ob is None or o['id'] == skip or not np.isfinite(at_station(cap, o)):
            continue
        obs.append((o['gx'], o['gy'], float(np.clip(ob, 0.03, VIS_CAP)), o.get('elev'), ob < 1.0))
    if not obs:
        return np.where(known, np.maximum(full, cap), np.nan).astype(np.float32)
    first = cap * np.exp(_spread_vis([(x, y, float(np.log(ob / cap[int(y), int(x)])), z, fg) for x, y, ob, z, fg in obs], VIS_L_KM, oro))
    corr = _spread_vis([(x, y, float(np.log(ob / first[int(y), int(x)])), z, fg) for x, y, ob, z, fg in obs], VIS_NEAR_KM, oro)
    vis = first * np.exp(corr)
    # beyond 10 km only the model knows: its own figure where the stations leave it clear
    total = np.log(np.maximum(vis, 1e-3) / cap)
    vis = vis + np.maximum(full - VIS_CAP, 0) * np.clip(1 + total, 0, 1)
    return np.where(known, np.clip(vis, 0.03, 60), np.nan).astype(np.float32)


def near_reports(reports, t, minutes=35):
    """Each station's report nearest t, within `minutes`."""
    near = {}
    for o in reports or []:
        dt = abs(o['t'] - t.timestamp())
        if dt <= minutes * 60 and (o['id'] not in near or dt < abs(near[o['id']]['t'] - t.timestamp())):
            near[o['id']] = o
    return near


def at_station(a, o):
    j, i = int(o['gy']), int(o['gx'])
    return float(a[j, i]) if 0 <= j < NY and 0 <= i < NX else np.nan


# ── radar and lightning at t ─────────────────────────────────────────────────
def radar_1km(t):
    """The radar at t, 1 km (mm/h, NaN off it), or None."""
    p = LIVE / 'radar' / f'{t:%Y%m%dT%H%M}.bin'
    if not p.exists():
        return None
    return read_frame(p)[0]


def radar_2km(t):
    """The radar at t on the display grid (the 1 km frame averaged 2 x 2), or None."""
    r = radar_1km(t)
    return None if r is None else np.nanmean(r.reshape(NY, 2, NX, 2), axis=(1, 3))


def strikes_between(t0, t1):
    try:
        j = json.loads((LIVE / 'lightning.json').read_text())
    except Exception:
        return []
    a, b = t0.timestamp() * 1000, t1.timestamp() * 1000
    return [s for s in j.get('strikes', []) if a < s[0] <= b]


def near_mask(points, radius_cells):
    m = np.zeros((NY, NX), bool)
    r = int(np.ceil(radius_cells))
    yy, xx = np.mgrid[-r:r + 1, -r:r + 1]
    disc = xx * xx + yy * yy <= radius_cells ** 2
    for _, gx, gy in points:
        i, j = int(gx), int(gy)
        x0, x1, y0, y1 = max(0, i - r), min(NX, i + r + 1), max(0, j - r), min(NY, j + r + 1)
        if x0 < x1 and y0 < y1:
            m[y0:y1, x0:x1] |= disc[y0 - (j - r):y1 - (j - r), x0 - (i - r):x1 - (i - r)]
    return m


# ── observed cloud: Meteosat ─────────────────────────────────────────────────
SAT_LAG_MIN = 30                                 # the newest satellite view this much before t still counts
SAT_FETCH_H = 2                                  # analyses this recent fetch a missing view themselves


# Cloud-top height (m) along the colour key of EUMETView's msg_fes:cth layer, every 8 px of the key
# (h, r, g, b): black and brown low, blue ~4 km, green ~8 km, red ~12 km, grey and white highest.
CTH_KEY = np.array([
    (150, 0, 0, 0), (420, 26, 11, 0), (690, 53, 23, 0), (970, 79, 35, 0), (1240, 105, 45, 5),
    (1510, 122, 36, 42), (1790, 140, 27, 79), (2060, 157, 18, 117), (2330, 175, 9, 156), (2600, 192, 0, 192),
    (2880, 148, 0, 206), (3150, 109, 0, 219), (3420, 71, 0, 232), (3690, 27, 0, 248), (3970, 0, 19, 255),
    (4240, 0, 45, 255), (4510, 0, 69, 255), (4790, 0, 92, 255), (5060, 0, 121, 255), (5330, 0, 146, 255),
    (5600, 0, 169, 255), (5880, 0, 194, 255), (6150, 0, 220, 255), (6420, 0, 244, 255), (6690, 0, 248, 226),
    (6970, 0, 235, 177), (7240, 0, 224, 128), (7510, 0, 211, 77), (7790, 0, 198, 27), (8060, 10, 194, 0),
    (8330, 34, 200, 0), (8600, 60, 206, 0), (8880, 90, 214, 0), (9150, 115, 220, 0), (9420, 147, 228, 0),
    (9690, 174, 234, 0), (9970, 198, 241, 0), (10240, 230, 248, 0), (10510, 254, 251, 0), (10780, 254, 226, 0),
    (11060, 254, 201, 0), (11330, 254, 177, 0), (11600, 254, 152, 0), (11880, 254, 128, 0), (12150, 254, 102, 0),
    (12420, 254, 77, 0), (12690, 254, 53, 0), (12970, 254, 28, 0), (13240, 254, 3, 0), (13510, 238, 26, 26),
    (13780, 218, 58, 58), (14060, 201, 88, 88), (14330, 183, 120, 120), (14600, 166, 155, 155), (14880, 169, 169, 169),
    (15150, 186, 186, 186), (15420, 199, 199, 199), (15690, 212, 212, 212), (15970, 230, 230, 230), (16240, 239, 239, 239),
    (16510, 255, 255, 255),
], np.float32)
SEE_TOP_M = {'all': 6000, 'low': 1500}           # cloud a station's report covers: tops below this


def sat_cloud(t):
    """(cover, above) at t as Meteosat sees it, on the display grid; None without a view.

    cover: the share (%) of cloudy satellite pixels within about 5 km of each cell. above: for each
    of SEE_TOP_M's heights, the share of pixels whose cloud tops are above it: cloud a station's
    report cannot speak for (see station_cloud).

    The map is the cloud-top-height product (Meteosat 0 deg SEVIRI, kept by mdata/live.py),
    transparent wherever the satellite found no cloud, day and night. It came in because the UKV's
    own cloud, a forecast, held 60-80 % cumulus over Dunstable under a clear sky on the morning of
    22 Oct 2026. On its own it errs the other way in broken cumulus: a pixel 4-5 km across is
    "cloudy" if any cloud is in it, and that afternoon it read 94 % round Dunstable with Luton
    reporting scattered cloud. So the analysis takes half of each, and the stations correct that
    (analyse, station_cloud).

    The view at t, or the newest up to SAT_LAG_MIN before it. If none is on disk yet (the satellite
    lane lags the analysis, and after the PC has been off it is hours behind) a recent analysis
    fetches the newest one the service has, never one from after t.
    """
    from . import live
    cands = [t - timedelta(minutes=m) for m in range(0, SAT_LAG_MIN + 1, 15)]
    path = next((p for p in (LIVE / 'sat_cth' / f'{c:%Y%m%dT%H%M}.png' for c in cands) if p.exists()), None)
    if path is None and datetime.now(timezone.utc) - t < timedelta(hours=SAT_FETCH_H):
        try:
            newest = live.latest_time(live.PRODUCTS['sat_cth']['layer'])
            c = next((c for c in cands if c <= newest), None)
            path = live.make_sat('sat_cth', c) if c is not None else None
        except Exception:
            path = None
    if path is None:
        return None
    from PIL import Image
    from scipy import ndimage
    # a file still being written by the other lane reads as broken; treat it as no view
    try:
        im = np.asarray(Image.open(path).convert('RGBA'))
    except Exception:
        return None
    if im.shape[:2] != (NY * 2, NX * 2):              # the 1 km grid, two pixels to a display cell
        return None
    a = im[..., 3].astype(np.float32) / 255          # 1 = cloud
    # each distinct colour's height, by the nearest colour on the key (one lookup per colour)
    packed = (im[..., 0].astype(np.int32) << 16) | (im[..., 1].astype(np.int32) << 8) | im[..., 2].astype(np.int32)
    on = a > 0
    uniq, inv = np.unique(packed[on], return_inverse=True)
    rgb = np.stack([(uniq >> 16) & 255, (uniq >> 8) & 255, uniq & 255], -1).astype(np.float32)
    tops = CTH_KEY[((rgb[:, None, :] - CTH_KEY[None, :, 1:]) ** 2).sum(-1).argmin(1), 0]
    top = np.zeros(a.shape, np.float32)
    top[on] = tops[inv]

    def share(f):
        return (ndimage.uniform_filter(f.reshape(NY, 2, NX, 2).mean(axis=(1, 3)), size=5, mode='nearest') * 100).astype(np.float32)
    return share(a), {k: share(a * (top >= m)) for k, m in SEE_TOP_M.items()}


CLOUD_L_KM = 35                                  # how far a station's cloud report is felt


def station_cloud(base, above, near):
    """The cloud cover, corrected by what the airports report (%).

    Each station's report says how much of its sky is covered, as far up as it can see. Its
    estimate of the whole sky adds the satellite's cloud above that (random overlap), and the
    difference from the field at the station is spread the way the temperature's is: the
    station's own cell moves 80 % of the way, fading over about 35 km. So a clear or scattered
    report thins a satellite field that has filled in a field of cumulus, without touching cirrus
    the station cannot see; and a report of low cloud the satellite missed adds it.

    Then a floor: within about 20 km a station reporting cloud keeps at least that much. The
    satellite misses some low stratus: that morning it saw a clear sky over Belfast Aldergrove
    while the airport reported overcast at 500 ft.
    """
    st = []
    for o in near.values():
        c = o.get('cloud')
        if c is None:
            continue
        bg = at_station(base, o)
        if not np.isfinite(bg):
            continue
        hidden = at_station(above[o.get('sees', 'all')], o) if above is not None else 0.0
        hidden = hidden if np.isfinite(hidden) else 0.0
        est = 100 * (1 - (1 - c / 100) * (1 - hidden / 100))
        st.append((o['gx'], o['gy'], est - bg))
    out = spread(st, base, CLOUD_L_KM) if st else base
    return np.clip(np.fmax(out, cloud_floor(near)), 0, 100).astype(np.float32)


FLOOR_L_KM = 20


def cloud_floor(near):
    """The least cloud the airports' reports allow round them (%): at each station that reports
    cloud, that much, fading out over about 20 km."""
    F = np.zeros((NY, NX), np.float32)
    Lc = FLOOR_L_KM / (DX / 1000.0)
    for o in near.values():
        c = o.get('cloud')
        if not c:
            continue
        x, y = o['gx'], o['gy']
        x0, x1 = int(max(0, x - 3 * Lc)), int(min(NX, x + 3 * Lc + 1))
        y0, y1 = int(max(0, y - 3 * Lc)), int(min(NY, y + 3 * Lc + 1))
        if x0 >= x1 or y0 >= y1:
            continue
        xx = np.arange(x0, x1, dtype=np.float32)[None, :] + 0.5
        yy = np.arange(y0, y1, dtype=np.float32)[:, None] + 0.5
        w = np.exp(-((xx - x) ** 2 + (yy - y) ** 2) / (Lc * Lc))
        F[y0:y1, x0:x1] = np.maximum(F[y0:y1, x0:x1], c * w)
    return F


# ── the analysis ─────────────────────────────────────────────────────────────
def analyse(t, reports):
    B = background(t)
    near = {}
    for o in reports:                                            # each station's report nearest t, within 35 min
        dt = abs(o['t'] - t.timestamp())
        if dt <= 35 * 60 and (o['id'] not in near or dt < abs(near[o['id']]['t'] - t.timestamp())):
            near[o['id']] = o
    used = {}
    A = {}
    rng = hour_range(t, tuple(v for v in SECOND_KM if v in B)) if near else {}
    for v, (L, lim) in SPREAD.items():
        if v not in B:
            continue
        key = {'t2': 'temp', 'td2': 'dewp', 'wind10': 'wspd', 'gust10': 'wgst', 'mslp': 'pres'}[v]
        st, obs = [], []
        for o in near.values():
            ob = o[key]
            if ob is None or (v == 'mslp' and o['elev'] > 150):     # QNH ~ MSLP only near sea level
                continue
            bg = at_station(B[v], o)
            if np.isfinite(bg) and abs(ob - bg) <= lim:
                st.append((o['gx'], o['gy'], ob - bg))
                obs.append((o['gx'], o['gy'], ob))
        used[v] = len(st)
        if v in SECOND_KM and st:
            # A second pass on what the first left at each station, spread close round it (16 Nov 2026).
            # One pass averages a place's correction over every airport within ~60 km: at 15:30 Dunstable,
            # 8 km from Luton, took more from Heathrow's and Stansted's warmer afternoon than from Luton's
            # own 5 C and read 5.9 C, warmer than the UKV's 5.35 C. Two passes keep the wide fit and let
            # the nearest station lead near it (Dunstable 5.4 C). Left-out airports scored alike (97 at
            # 15:15 and 15:30: mean errors 0.69 and 0.80 C in one pass, 0.68 and 0.82 C in two).
            A[v] = two_passes(obs, B[v], L, SECOND_KM[v])
            if v in rng:
                A[v] = in_time(A[v], obs, rng[v], L, SECOND_KM[v]).astype(np.float32)
        else:
            A[v] = spread(st, B[v], L) if st else B[v]
    A['wind10'] = np.maximum(A['wind10'], 0)
    A['gust10'] = np.maximum(A.get('gust10', A['wind10']), A['wind10'])
    A['td2'] = np.minimum(A['td2'], A['t2'])
    t2, td2 = A['t2'], A['td2']
    A['rh2'] = np.clip(100 * np.exp(17.625 * td2 / (243.04 + td2)) / np.exp(17.625 * t2 / (243.04 + t2)), 0, 100)
    A['windchill'] = _windchill(t2, A['wind10'])
    A['feels'] = _feels(t2, td2, A['wind10'])
    A['wdir10'] = B.get('wdir', np.full((NY, NX), np.nan, np.float32))
    # Cloud: the satellite and the UKV, half each, then the airports (station_cloud). Scored on
    # 22 Oct 2026 against 93 airports left out of the correction in turn, at five times from a
    # clear morning to an afternoon of broken cumulus, the mean error was 19.8 points (of 100);
    # the satellite and the stations 23.7, the UKV alone 26.2, the satellite alone 28.7. Each
    # source is wrong in its own way (the UKV puts cloud in clear skies, the satellite fills in
    # cumulus), so the average of the two is a better start than either.
    #
    # Half each holds for low cloud. Cloud topped above 6 km is a sheet the satellite sees whole,
    # where the UKV's error is one of timing (22 Oct 2026, 17:00: the front's cloud over Dunstable,
    # 100 % to Meteosat and 82 % of it topped above 6 km, still an hour away in the UKV), so the
    # satellite's share rises to 0.7 as more of the cloud is high-topped. Not further: thin cirrus
    # is high-topped too, and the sun shines through it.
    ukv_cc = B.get('tcc', np.full((NY, NX), np.nan, np.float32))
    sat = sat_cloud(t)
    if sat is not None:
        cov, above = sat
        high = np.where(cov > 0.5, np.clip(above['all'] / np.maximum(cov, 0.5), 0, 1), 0)
        w = 0.5 + 0.2 * high
        base = np.where(np.isfinite(ukv_cc), w * cov + (1 - w) * ukv_cc, cov).astype(np.float32)
    else:
        base, above = ukv_cc, None
    # no view and no model (outside the domain) stays unknown
    A['tcc'] = np.where(np.isnan(base), np.nan, station_cloud(base, above, near)).astype(np.float32)
    mine = mwuk_vis(t)
    A['vis'] = analyse_vis(B.get('vis') if mine is None else np.where(np.isfinite(t2), mine, np.nan), near, t2, td2)
    r1 = radar_1km(t)
    blocks = None if r1 is None else r1.reshape(NY, 2, NX, 2)
    r2 = None if blocks is None else np.nanmean(blocks, axis=(1, 3))
    pr = rain_at(t) if r2 is None else np.where(np.isfinite(r2), r2, B.get('precip_rate', 0))
    if pr is None:                                                # no radar and no MWUK: the UKV's
        pr = B.get('precip_rate', np.zeros((NY, NX)))
    # what is falling: rain, sleet, snow or freezing rain (derived.radar_phase), for the weather
    # symbols (as a snow rate, its share of what falls; freezing rain shows as rain there) and as
    # now_ptype, wherever the radar has any echo in the cell
    code, share = radar_phase(B, t2, td2, reports=[*near.values(), *seen(t)], nudge=_type_nudge)
    prn = np.nan_to_num(pr)
    wx = weather_type({'precip_rate': pr, 'snow_rate': np.where(code == 3, 0, share) * prn, 'tcc': A['tcc'], 't2': t2, 'td2': td2,
                       'vis': A['vis']})
    thunder = near_mask(strikes_between(t - timedelta(minutes=20), t), 7.5)
    A['wx'] = np.where(thunder, 13, wx).astype(np.float32)
    extra = {}
    if blocks is not None:
        top = np.nanmax(blocks, axis=(1, 3))
        A['ptype'] = np.where(np.isfinite(top), np.where(top >= 0.05, code, 0), np.nan).astype(np.float32)
        extra['radar_type'] = typed_rate(r1, np.repeat(np.repeat(code, 2, axis=0), 2, axis=1))
    return A, {'stations': len(near), 'used': used, 'radar': r2 is not None, 'cloud': 'satellite' if sat is not None else 'ukv', 'fog': in_fog(near), 'type_made': PHASE_MADE, 'said': said(t)}, near, extra


TYPE_BACKFILL = 12                               # type-only fills per cycle
QUICK_TYPES = 12                                 # the radar loop's three hours: typed first, every cycle


def type_frames(t, model_ok=False, reports=None):
    """now_ptype and radar_type for a radar time: from its analysed temperature and dew point and the
    UKV background where it is cached (the wet bulb alone where not); fetches nothing, redoes nothing
    else. With `model_ok`, a time not yet analysed takes the UKV's own temperature and dew point
    instead (fetching its hours if need be), and its analysis replaces it later."""
    stamp = f'{t:%Y%m%dT%H%M}'
    r1 = radar_1km(t)
    if r1 is None:
        return False
    t2p, tdp = LIVE / 'now_t2' / f'{stamp}.bin', LIVE / 'now_td2' / f'{stamp}.bin'
    V0 = t.replace(minute=0, second=0, microsecond=0)
    hours = [V0] if t == V0 else [V0, V0 + timedelta(hours=1)]
    if t2p.exists() and tdp.exists():
        t2, td2 = read_frame(t2p)[0], read_frame(tdp)[0]
        B = background(t) if all((CACHE / f'{V:%Y%m%dT%H}.npz').exists() for V in hours) else {}
        source = 'analysis'
    elif model_ok:
        try:
            B = background(t)
        except FileNotFoundError:
            return False
        if 't2' not in B or 'td2' not in B:
            return False
        t2, td2, source = B['t2'], B['td2'], 'ukv'
    else:
        return False
    code, _ = radar_phase(B, t2, td2, reports=[*near_reports(reports, t).values(), *seen(t)], nudge=_type_nudge)
    top = np.nanmax(r1.reshape(NY, 2, NX, 2), axis=(1, 3))
    meta = {'valid': t.isoformat(), 'radar': True, 'backfill': True, 'type_from': source, 'type_made': PHASE_MADE, 'said': said(t)}
    write_frame(LIVE / 'now_ptype' / f'{stamp}.bin', np.where(np.isfinite(top), np.where(top >= 0.05, code, 0), np.nan).astype(np.float32),
                NOW['now_ptype'][2], {'product': 'now_ptype', 'k': 1, **meta})
    write_frame(LIVE / 'radar_type' / f'{stamp}.bin', typed_rate(r1, np.repeat(np.repeat(code, 2, axis=0), 2, axis=1)), RADAR_TYPE_ENC,
                {'product': 'radar_type', 'k': 0.5, 'rate_hi': RT_HI, **meta})
    return True


def said(t):
    """What people's reports gave radar_phase at t, for the frames' header."""
    return sorted([o['id'], o['wx']] for o in seen(t))


def told_since(stamp, t):
    """Whether the type there is was told by an older rule, or without what people have said since."""
    try:
        with gzip.open(LIVE / 'now_ptype' / f'{stamp}.bin') as g:
            head = json.loads(g.read(struct.unpack('<I', g.read(4))[0]))
    except (OSError, EOFError, ValueError, struct.error):
        return False                                   # being replaced: next time
    return head.get('type_made') != PHASE_MADE or head.get('said', []) != said(t)


def without_radar():
    """The times whose maps of now were made without the radar's image (their frames say so)."""
    out = set()
    for f in (LIVE / 'now_wx').glob('*.bin'):
        try:
            with gzip.open(f) as g:
                if json.loads(g.read(struct.unpack('<I', g.read(4))[0])).get('radar') is False:
                    out.add(f.stem)
        except (OSError, EOFError, ValueError, struct.error):     # being replaced, or cut short
            pass
    return out


def write_index(p, cut, alone=()):
    """A live layer's index of its times (older ones' frames removed), and which of them were made without the radar (`alone`: they are
    made again when its image comes in, so a browser must not keep them: server/modelData.js). Each layer on its own: one
    failing never holds up the rest."""
    d = LIVE / p
    if not d.exists():
        return
    try:
        keep, bare = [], []
        for f in sorted(d.glob('*.bin')):
            tt = datetime.strptime(f.stem, '%Y%m%dT%H%M').replace(tzinfo=timezone.utc)
            if tt < cut:
                f.unlink(missing_ok=True)
            else:
                keep.append(tt.isoformat())
                bare += [tt.isoformat()] if f.stem in alone else []
        write_json(d / 'index.json', {'product': p, 'times': keep, 'ext': 'bin', **({'without_radar': bare} if bare else {})})
        for f in d.glob('*.tmp'):              # a write that failed part-way leaves its temporary file
            if time.time() - f.stat().st_mtime > 600:
                f.unlink(missing_ok=True)
    except Exception as e:
        print(f'[now] index of {p} not written: {type(e).__name__}: {e}', flush=True)


# ── observed days ────────────────────────────────────────────────────────────
DAY_FIELDS = [(p[4:], s) for p, (_, _, _, stats) in NOW.items() for s in stats]


def ukie_mask():
    """UK, Ireland, the Isle of Man and the Channel Islands, on the display grid (for 'the UK's
    highest' — not France's)."""
    f = STATIC / 'ukie_mask.npy'
    if f.exists():
        return np.load(f)
    from PIL import Image, ImageDraw
    from .static import ring, topo, to_px
    t, arcs = topo('countries-10m.json')
    img = Image.new('L', (NX, NY), 0)
    dr = ImageDraw.Draw(img)
    for g in t['objects']['countries']['geometries']:
        if str(g.get('id')) not in ('826', '372', '833', '831', '832'):
            continue
        polys = g['arcs'] if g['type'] == 'MultiPolygon' else [g['arcs']]
        for poly in polys:
            ll = ring(arcs, poly[0])
            px, py = to_px(ll[:, 0], ll[:, 1])
            dr.polygon(list(zip(px.tolist(), py.tolist())), fill=1)
    m = np.asarray(img, bool)
    # Natural Earth counts Rockall as the UK: keep the islands people live on (east of 11 W)
    from pyproj import Transformer
    ys, xs = np.nonzero(m)
    lon, _ = Transformer.from_crs(PROJ, 'EPSG:4326', always_xy=True).transform(X0 - DX / 2 + (xs + 0.5) * DX, Y_TOP + DX / 2 - (ys + 0.5) * DX)
    m[ys[lon < -11.0], xs[lon < -11.0]] = False
    np.save(f, m)
    return m


_PLACES = None


def place_near(gx, gy):
    """'Aviemore', 'near Aviemore' or '18 km from Fort William': the motion graphics' gazetteer
    (OpenStreetMap places: cities, towns and villages) on the display grid."""
    global _PLACES
    if _PLACES is None:
        try:
            from .static import MWUK_BASEMAP
            ps = [p for p in json.loads((MWUK_BASEMAP / 'places.json').read_text()) if p.get('kind') in ('city', 'town', 'village')]
            ps += [{'name': n, 'kind': 'town', 'lat': la, 'lon': lo} for n, la, lo in (     # islands the gazetteer lacks
                ('Isles of Scilly', 49.92, -6.30), ('Braemar', 57.006, -3.397), ('Aviemore', 57.195, -3.825),
                ('Achnasheen', 57.58, -5.08), ('Lochinver', 58.15, -5.24), ('Durness', 58.57, -4.75), ('Tyndrum', 56.43, -4.71),
                ('Dalwhinnie', 56.93, -4.24), ('Kinlochewe', 57.60, -5.30), ('Tongue', 58.48, -4.42), ('Bettyhill', 58.53, -4.24),
                ('Ullapool', 57.90, -5.16), ('Portree', 57.41, -6.19), ('Tobermory', 56.62, -6.07), ('Castlebay', 56.95, -7.49),
                ('Balivanich', 57.47, -7.38), ('Belmullet', 54.22, -9.99), ('Clifden', 53.49, -10.02), ('Dingle', 52.14, -10.27))]
            px, py = to_grid([p['lon'] for p in ps], [p['lat'] for p in ps])
            _PLACES = [(p['name'], p['kind'], float(x), float(y)) for p, x, y in zip(ps, px, py)]
        except Exception:
            _PLACES = [(c['name'], 'city', c['x'], c['y']) for c in json.loads((STATIC / 'cities.json').read_text())]
    km = lambda p: ((p[2] - gx) ** 2 + (p[3] - gy) ** 2) ** 0.5 * DX / 1000      # noqa: E731
    best = min(_PLACES, key=km, default=None)
    if best is None:
        return None
    d = km(best)
    if d < 3:
        return best[0]
    if d < 9:
        return f'near {best[0]}'
    return f'{d:.0f} km from {best[0]}'


def update_day(t, A, near):
    day = t.astimezone(LONDON).date().isoformat()
    d = OBS / day
    w = d / 'work'
    w.mkdir(parents=True, exist_ok=True)
    try:
        state = json.loads((w / 'state.json').read_text())
    except Exception:
        state = {'analyses': [], 'radar': [], 'stations': {}}
    stamp = f'{t:%Y%m%dT%H%M}'
    if stamp in state['analyses']:
        return day
    for v, s in DAY_FIELDS:
        a = A[v]
        f = w / f'{v}_{s}.npy'
        cur = np.load(f) if f.exists() else None
        new = a if cur is None else (np.fmax(cur, a) if s == 'max' else np.fmin(cur, a))
        np.save(f, new.astype(np.float32))
    state['analyses'].append(stamp)
    for o in near.values():                                       # the stations' own day
        if datetime.fromtimestamp(o['t'], timezone.utc).astimezone(LONDON).date().isoformat() != day:
            continue
        S = state['stations'].setdefault(o['id'], {'name': o['name'], 'lat': o['lat'], 'lon': o['lon'], 'gx': round(o['gx'], 1), 'gy': round(o['gy'], 1)})
        for k, src, fn in (('tmax', 'temp', max), ('tmin', 'temp', min), ('dmax', 'dewp', max), ('dmin', 'dewp', min),
                           ('wind', 'wspd', max), ('gust', 'wgst', max), ('pmax', 'pres', max), ('pmin', 'pres', min), ('vis', 'vis', min)):
            if o[src] is not None:
                S[k] = round(fn(S.get(k, o[src]), o[src]), 1)
        for code in ('TS', 'SN', 'RA', 'DZ', 'FG', 'GR', 'SH'):
            if code in o['wx']:
                S.setdefault('wx', [])
                if code not in S['wx']:
                    S['wx'].append(code)
    write_json(w / 'state.json', state)
    publish_day(day, state)
    return day


# How the days' radar totals are checked. After a change: today's are added up again by themselves, those of the days before by
# `python -m mdata.now mend` (a minute a day). 2: a 3x3 median against hot cells; 3: and the composite's false squares filled
# from round them (nova/hyper/echoes.py), which had been the wettest place of the day on 27 days out of 50.
RAIN_QC = 3


def radar_index():
    try:
        return [_utc(s) for s in json.loads((LIVE / 'radar' / 'index.json').read_text())['times']]
    except Exception:
        return []


def today_slots(until):
    """Every quarter-hour of today (Europe/London) up to `until`, as UTC instants."""
    start = datetime.now(timezone.utc).astimezone(LONDON).replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)
    out, t = [], start
    while t <= until:
        out.append(t)
        t += timedelta(minutes=15)
    return out


def without_hot_cells(r):
    from scipy import ndimage
    return np.where(np.isfinite(r), ndimage.median_filter(np.nan_to_num(r), size=3), np.nan).astype(np.float32)


def fold_radar(max_fetch=12):
    """Every radar composite of the day into its rainfall total and peak rate (each is the rate
    over the 15 minutes to its time), independent of the analyses: the frames on disk, and any
    of today's quarter-hours the live layer never kept fetched straight from AWS. A 3x3 median
    first: the composite has single hot cells (100+ mm/h with nothing around) that would
    otherwise become the day's 'heaviest rain'."""
    from .live import radar_clean, radar_rate
    times = radar_index()
    if not times:
        return []
    today = (max(times) - timedelta(minutes=7.5)).astimezone(LONDON).date().isoformat()
    times = sorted(set(times) | set(today_slots(max(times))[1:]))
    fetched = 0
    touched = {}
    for t in times:
        day = (t - timedelta(minutes=7.5)).astimezone(LONDON).date().isoformat()
        w = OBS / day / 'work'
        if day not in touched:
            w.mkdir(parents=True, exist_ok=True)
            try:
                st = json.loads((w / 'state.json').read_text())
            except Exception:
                st = {'analyses': [], 'radar': [], 'stations': {}}
            if st.get('rain_qc') != RAIN_QC and st['radar'] and day < today:
                touched[day] = [None, False]                       # only its last hours are at hand: mend() makes it whole
                continue
            if st.get('rain_qc') != RAIN_QC:                       # rebuild under the current QC
                for n in ('precip_total.npy', 'rain_rate_max.npy'):
                    (w / n).unlink(missing_ok=True)
                st['radar'], st['rain_qc'] = [], RAIN_QC
            touched[day] = [st, False]
        st = touched[day][0]
        stamp = f'{t:%Y%m%dT%H%M}'
        if st is None or stamp in st['radar']:
            continue
        p = LIVE / 'radar' / f'{stamp}.bin'
        if radar_clean(p):
            r = read_frame(p)[0]
        elif fetched < max_fetch:
            fetched += 1
            try:
                r = radar_rate(t)
            except Exception:
                continue
        else:
            continue
        r = without_hot_cells(r)
        f = w / 'precip_total.npy'
        np.save(f, ((np.load(f) if f.exists() else np.zeros_like(r)) + np.nan_to_num(r) * 0.25).astype(np.float32))
        f = w / 'rain_rate_max.npy'
        np.save(f, (r if not f.exists() else np.fmax(np.load(f), r)).astype(np.float32))
        st['radar'].append(stamp)
        touched[day][1] = True
    out = []
    for day, (st, changed) in touched.items():
        if changed:
            # the analyses may have saved state meanwhile: merge, keeping theirs
            w = OBS / day / 'work'
            try:
                cur = json.loads((w / 'state.json').read_text())
            except Exception:
                cur = {'analyses': [], 'stations': {}}
            cur['radar'], cur['rain_qc'] = st['radar'], RAIN_QC
            write_json(w / 'state.json', cur)
            publish_day(day, cur)
            out.append(day)
    return out


def mend(day):
    """The rain of a day that is over, made again from the archive's own images when it was added up with an older check
    (RAIN_QC): its total, its peak and where they were. Nothing else of the day is touched. -> how many images it has now."""
    from .live import radar_rate
    d, w = OBS / day, OBS / day / 'work'
    st = json.loads((w / 'state.json').read_text())
    if st.get('rain_qc') == RAIN_QC:
        return None
    start = datetime.fromisoformat(day).replace(tzinfo=LONDON)
    t, end = start.astimezone(timezone.utc), (start + timedelta(days=1)).astimezone(timezone.utc)
    total = peak = None
    got = []
    while t < end:
        t += timedelta(minutes=15)                                # each is the rate over the 15 minutes to its time
        try:
            r = without_hot_cells(radar_rate(t))
        except Exception:                                         # an image that was never made
            continue
        total = np.nan_to_num(r) * 0.25 + (0 if total is None else total)
        peak = r if peak is None else np.fmax(peak, r)
        got.append(f'{t:%Y%m%dT%H%M}')
    if len(got) < max(8, len(st['radar'])):                       # the archive does not answer: what there is stays
        return 0
    np.save(w / 'precip_total.npy', total.astype(np.float32))
    np.save(w / 'rain_rate_max.npy', peak.astype(np.float32))
    st['radar'], st['rain_qc'] = got, RAIN_QC
    write_json(w / 'state.json', st)
    s = json.loads((d / 'summary.json').read_text())
    s['fields'].update(rain_fields(day))
    write_json(d / 'summary.json', dict(s, radar_frames=len(got)))
    return len(got)


DAY_LABEL = {('t2', 'max'): 'Highest temperature', ('t2', 'min'): 'Lowest temperature', ('td2', 'max'): 'Highest dew point',
             ('td2', 'min'): 'Lowest dew point', ('rh2', 'max'): 'Highest humidity', ('rh2', 'min'): 'Lowest humidity',
             ('wind10', 'max'): 'Strongest wind (mean)', ('gust10', 'max'): 'Strongest gust', ('mslp', 'max'): 'Highest pressure',
             ('mslp', 'min'): 'Lowest pressure', ('windchill', 'min'): 'Lowest wind chill', ('feels', 'max'): 'Highest feels-like',
             ('feels', 'min'): 'Lowest feels-like'}


def rain_fields(day):
    """The day's rain maps (written) and where in the UK and Ireland they are highest."""
    d, out = OBS / day, {}
    mask = np.repeat(np.repeat(ukie_mask(), 2, 0), 2, 1)
    for name, label, unit, enc in (('precip_total', 'Rainfall total (radar)', 'mm', dict(lo=0, hi=400, scale='sqrt')),
                                   ('rain_rate_max', 'Heaviest rain rate (radar)', 'mm/h', dict(lo=0, hi=128, scale='sqrt'))):
        f = d / 'work' / f'{name}.npy'
        if not f.exists():
            continue
        a = np.load(f)
        peak = d / 'work' / 'rain_rate_max.npy'
        if name == 'precip_total' and peak.exists():        # where no radar ever saw there is no total: it read "0 mm" in Shetland
            a = np.where(np.isfinite(np.load(peak)), a, np.nan)
        write_frame(d / f'{name}.bin', a, enc, {'product': name, 'day': day, 'valid': f'{day}T12:00:00+00:00', 'k': 0.5})
        m = np.where(mask & np.isfinite(a), a, np.nan)
        if np.isfinite(m).any():
            j, i = np.unravel_index(np.nanargmax(m), m.shape)
            out[name] = {'label': label, 'unit': unit, 'value': round(float(a[j, i]), 1),
                         'gx': i / 2 + 0.25, 'gy': j / 2 + 0.25, 'place': place_near(i / 2, j / 2)}
    return out


def publish_day(day, state):
    d = OBS / day
    w = d / 'work'
    mask = ukie_mask()
    fields = {}
    for (v, s), label in DAY_LABEL.items():
        f = w / f'{v}_{s}.npy'
        if not f.exists():
            continue
        a = np.load(f)
        enc = NOW[f'now_{v}'][2]
        name = f'{v}_{s}'
        write_frame(d / f'{name}.bin', a, enc, {'product': name, 'day': day, 'valid': f'{day}T12:00:00+00:00', 'k': 1})
        m = np.where(mask & np.isfinite(a), a, np.nan)
        if np.isfinite(m).any():
            j, i = np.unravel_index(np.nanargmax(m) if s == 'max' else np.nanargmin(m), m.shape)
            fields[name] = {'label': label, 'unit': NOW[f'now_{v}'][1], 'value': round(float(a[j, i]), 1),
                            'gx': int(i) + 0.5, 'gy': int(j) + 0.5, 'place': place_near(i + 0.5, j + 0.5)}
        else:
            fields[name] = {'label': label, 'unit': NOW[f'now_{v}'][1]}
    fields.update(rain_fields(day))
    # the day's lightning, from the LEELA list (48 h deep)
    t0 = datetime.fromisoformat(day).replace(tzinfo=LONDON).astimezone(timezone.utc)
    sf = d / 'strikes.json'
    old = json.loads(sf.read_text()).get('strikes', []) if sf.exists() else []
    allst = {tuple(s) for s in old} | {tuple(s) for s in strikes_between(t0, t0 + timedelta(days=1))}
    write_json(sf, {'day': day, 'strikes': sorted(allst)})
    stations = sorted(state['stations'].items(), key=lambda kv: -kv[1].get('tmax', -99))
    write_json(d / 'summary.json', {
        'day': day, 'updated': datetime.now(timezone.utc).isoformat(), 'analyses': len(state['analyses']),
        'radar_frames': len(state['radar']), 'expected': 96, 'fields': fields, 'lightning': len(allst),
        'stations': [dict(v, id=k) for k, v in stations]})


# ── the cycle ────────────────────────────────────────────────────────────────
RADARS = ('now_ptype', 'radar_type')             # the kind of what the radar sees: only at the times of its images


def update():
    """Analyse the quarter-hours that have none yet (newest first, a few per cycle), write the
    products and their index, and fold each into its day."""
    now = datetime.now(timezone.utc)
    times = radar_index()
    # The radar's times, and every quarter-hour of today since midnight, so the day's extremes include
    # the night before the live layers had any of it: up to the newest image, or to the last
    # quarter-hour whose image is no longer waited for
    due = now - timedelta(minutes=WAIT_MIN)
    due -= timedelta(minutes=due.minute % 15, seconds=due.second, microseconds=due.microsecond)
    slots = sorted(set(times) | set(today_slots(max([due, *times]))) | {due - timedelta(minutes=15 * k) for k in range(12)}, reverse=True)

    def stamps(p):
        return {f.stem for f in (LIVE / p).glob('*.bin')} if (LIVE / p).exists() else set()

    def at(stamp):
        return datetime.strptime(stamp, '%Y%m%dT%H%M').replace(tzinfo=timezone.utc)
    # what is kept is counted from the newest there is: should nothing come in for long, the last maps stay
    old = min(now, max(times, default=due)) - timedelta(hours=KEEP_H)
    cut = min(now, max([*times, *map(at, stamps('now_t2'))], default=due)) - timedelta(hours=KEEP_H)
    # The radar's type first: each recent scan without one gets it now (from its analysis where that
    # is done, from the UKV alone where not), and its index goes out straight away, so the radar loops
    # show rain, snow, sleet and ice within the cycle the scan arrives, even while the analyses are
    # hours behind (after the PC has slept, 13 Nov 2026). The analysis replaces it when it gets there.
    typed = stamps('now_ptype')
    quick = 0
    try:                                                  # what the airports see falling, for the type
        recent = metars(3)
    except Exception:
        recent = []
    for t in sorted(times, reverse=True)[:QUICK_TYPES]:
        stamp = f'{t:%Y%m%dT%H%M}'
        # ... and again when the rule has changed, or somebody has said since what is falling
        if t < old or (stamp in typed and not told_since(stamp, t)):
            continue
        try:
            quick += bool(type_frames(t, model_ok=stamp not in typed, reports=recent))
        except Exception as e:
            print(f'[now] type of {t:%H:%M}: {type(e).__name__}: {e}', flush=True)
    if quick:
        for p in RADARS:
            write_index(p, old)
    have, again = stamps('now_t2'), without_radar() & stamps('radar')      # (these have their image since)
    days = {}

    def analysed(t):
        day = t.astimezone(LONDON).date().isoformat()
        if day not in days:
            try:
                days[day] = set(json.loads((OBS / day / 'work' / 'state.json').read_text())['analyses'])
            except Exception:
                days[day] = set()
        stamp = f'{t:%Y%m%dT%H%M}'
        return stamp in days[day] and (t < cut or (stamp in have and stamp not in again))
    todo = [t for t in slots if not analysed(t)][:PER_CYCLE]
    made = []
    published = False
    if todo:
        span_h = (datetime.now(timezone.utc) - min(todo)).total_seconds() / 3600 + 1.5
        try:
            reports = metars(min(24, max(3, int(np.ceil(span_h)))))
        except Exception:
            reports = []                                  # no station reports: UKV alone
        for t in todo:
            try:
                A, info, near, extra = analyse(t, reports)
            except FileNotFoundError:
                continue
            stamp = f'{t:%Y%m%dT%H%M}'
            if t >= cut:                                        # older slots only feed their day
                for p, (_, _, enc, _) in NOW.items():
                    if p[4:] in A:
                        write_frame(LIVE / p / f'{stamp}.bin', A[p[4:]], enc, {'product': p, 'valid': t.isoformat(), 'k': 1, **info})
                if 'radar_type' in extra:
                    write_frame(LIVE / 'radar_type' / f'{stamp}.bin', extra['radar_type'], RADAR_TYPE_ENC,
                                {'product': 'radar_type', 'valid': t.isoformat(), 'k': 0.5, 'rate_hi': RT_HI, **info})
                # The newest analysis goes out at once (16 Nov 2026): after the PC had been off all day a
                # cycle's six catch-up analyses took over half an hour, and the "right now" layers (the
                # home page, Location Weather, Model Data's Live) sat on the morning's temperatures until
                # the whole cycle had finished. The older slots fill in behind it.
                if not published:
                    published = True
                    index(cut, old)
                    try:
                        from . import live
                        live.catalog()
                    except Exception as e:
                        print(f'[now] catalogue: {type(e).__name__}: {e}', flush=True)
            update_day(t, A, near)
            made.append(f'{t:%H:%M}')
    # the type of times analysed before it existed (or whose type failed): only the two type layers,
    # from what is on disk, newest first; re-running whole analyses for them held the radar back
    try:
        missing = sorted((stamps('now_t2') & stamps('radar')) - stamps('now_ptype'), reverse=True)
        for stamp in missing[:TYPE_BACKFILL]:
            if at(stamp) >= old:
                type_frames(at(stamp), reports=recent)
    except Exception as e:
        print(f'[now] type backfill: {type(e).__name__}: {e}', flush=True)
    rained = fold_radar()
    index(cut, old)
    for f in CACHE.glob('*.npz') if CACHE.exists() else []:     # background hours older than the window
        if datetime.strptime(f.stem, '%Y%m%dT%H').replace(tzinfo=timezone.utc) < cut - timedelta(hours=2):
            f.unlink(missing_ok=True)
    write_json(OBS / 'days.json', {'days': sorted((p.name for p in OBS.iterdir() if p.is_dir() and (p / 'summary.json').exists()), reverse=True)}) if OBS.exists() else None
    return (f'analysed {made}' if made else 'up to date') + (f', radar into {rained}' if rained else '')


def index(cut, old):
    """The indexes of all these layers: those of now with their times from `cut` on, the radar's by kind with theirs from `old` on."""
    alone = without_radar()
    for p in dict.fromkeys([*NOW, *RADARS]):
        write_index(p, old if p in RADARS else cut, alone)


def catalog_entries():
    out = {}
    for p, (label, unit, enc, _) in NOW.items():
        try:
            idx = json.loads((LIVE / p / 'index.json').read_text())
        except Exception:
            idx = {'times': [], 'ext': 'bin'}
        out[p] = {'label': label, 'kind': 'grid', 'source': 'UKV + METAR observations + Met Office radar', 'step': 15,
                  'times': idx['times'], 'ext': 'bin', 'lo': enc['lo'], 'hi': enc['hi'], 'unit': unit,
                  **({'without_radar': idx['without_radar']} if idx.get('without_radar') else {})}
    try:
        idx = json.loads((LIVE / 'radar_type' / 'index.json').read_text())
    except Exception:
        idx = {'times': []}
    out['radar_type'] = {'label': 'Rain radar: precipitation type', 'kind': 'grid', 'source': 'Met Office 1 km composite, typed by the UKV + METAR analysis',
                         'step': 15, 'times': idx['times'], 'ext': 'bin', 'lo': 0, 'hi': 254, 'unit': 'mm/h'}
    return out


if __name__ == '__main__':
    import sys
    t0 = time.time()
    if sys.argv[1:] == ['mend']:                                  # the days that are over, newest first
        today = datetime.now(LONDON).date().isoformat()
        for p in sorted(OBS.iterdir(), reverse=True):
            if (p / 'summary.json').exists() and (p / 'work' / 'state.json').exists() and p.name < today:
                n = mend(p.name)
                if n is not None:
                    print(p.name, f'{n} images' if n else 'left as it was', f'{time.time() - t0:.0f} s', flush=True)
    else:
        print(update(), f'{time.time() - t0:.0f} s')
