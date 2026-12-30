"""Point forecasts for the Location Weather page, from Met Office UKV runs on AWS.

    python -m mdata.point cube 2026-10-20T03:00Z

The page asks for one place at a time, while a run's data arrives as whole-grid frames (one
file per variable per step). Reading a place from those would mean opening every frame, so a
run's frames are restacked once into a "point cube": point/<run>/<var>.u8 holds every cell's
whole forecast as one contiguous row of bytes, [cell][step], in the frames' own encoding. The
server then reads a place with one small read per variable.

Only the UK and Ireland window of the grid is kept (with a margin for the server's
neighbourhood chance of rain), about a third of the grid.

The frames come from the ordinary Model Data jobs, which the server queues (server/
modelData.js, refreshPoint): this module only assembles them, so a job is never run twice
at once. Frames the Model Data page has already made are reused, and vice versa.
"""
from __future__ import annotations

import gzip
import json
import os
import shutil
import struct
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from .common import DATA, DX, NX, NY, X0, Y_TOP, lonlat, write_json
from .job import run_dir, steps_for
from .models import VARIABLES, _utc

POINT = DATA / 'point'
KEEP = 4                                              # newest cubes kept (a T+120 run and fresher T+54 ones)

# what the Location page shows, in the server's list order (server/modelData.js POINT_VARS)
POINT_VARS = ['t2', 'td2', 'rh2', 'tskin', 'wind10', 'gust10', 'wdir10', 'mslp',
              'precip_rate', 'precip_step', 'snow_rate', 'snow_step', 'hail_rate',
              'tcc', 'lcc', 'mcc', 'hcc', 'cloud_base', 'vis', 'fog',
              'cape_mu', 'lightning', 'frz', 'snow_swe', 'sw_down', 'uv_down']

# the UK, the Crown Dependencies and Ireland, plus 12 cells (24 km) all round
BOX = dict(lon=(-11.2, 2.4), lat=(48.9, 61.3))
PAD = 12


def window():
    """(r0, r1, c0, c1): the rows and columns of the display grid the cubes keep (row 0 north)."""
    lon, lat = lonlat()
    m = (lon >= BOX['lon'][0]) & (lon <= BOX['lon'][1]) & (lat >= BOX['lat'][0]) & (lat <= BOX['lat'][1])
    rows, cols = np.where(m.any(1))[0], np.where(m.any(0))[0]
    return (max(0, int(rows[0]) - PAD), min(NY, int(rows[-1]) + PAD + 1),
            max(0, int(cols[0]) - PAD), min(NX, int(cols[-1]) + PAD + 1))


def _raw(path: Path):
    """A frame's bytes as stored (no decoding): (uint8 (ny, nx), header)."""
    raw = gzip.decompress(path.read_bytes())
    n = struct.unpack('<I', raw[:4])[0]
    h = json.loads(raw[4:4 + n])
    return np.frombuffer(raw, np.uint8, h['nx'] * h['ny'], 4 + n).reshape(h['ny'], h['nx']), h


def _raw_again(path: Path, tries=4):
    """_raw, read again a moment later if the frame cannot be read whole: a frame the drive would not let be
    renamed into place is written where it stands (common._replace) and can be caught half-way."""
    for i in range(tries):
        try:
            return _raw(path)
        except Exception:
            if i == tries - 1:
                raise
            time.sleep(0.3 * (i + 1))


def prune():
    tags = sorted(p.name for p in POINT.iterdir() if p.is_dir() and (p / 'manifest.json').exists())
    for t in tags[:-KEEP]:
        shutil.rmtree(POINT / t, ignore_errors=True)
    for p in POINT.glob('*.partial'):
        if time.time() - p.stat().st_mtime > 3600:
            shutil.rmtree(p, ignore_errors=True)


def cube(run_s):
    run = _utc(run_s)
    tag = f'{run:%Y%m%dT%H%MZ}'
    t0 = time.time()
    steps = steps_for('ukv', run)
    r0, r1, c0, c1 = window()
    nr, nc = r1 - r0, c1 - c0
    tmp = POINT / f'{tag}.partial'
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True)
    man = {'model': 'ukv', 'run': run.isoformat(), 'tag': tag, 'steps': steps,
           'r0': r0, 'c0': c0, 'nr': nr, 'nc': nc, 'nx': NX, 'ny': NY, 'x0': X0, 'y_top': Y_TOP, 'dx': DX,
           'vars': {}}
    for v in POINT_VARS:
        d = run_dir('ukv', run, v)
        arr = np.full((len(steps), nr, nc), 255, np.uint8)
        have, enc = [], None
        for i, h in enumerate(steps):
            p = d / f'{h}.bin'
            if not p.exists():
                continue
            try:
                q, head = _raw(p)
            except Exception:
                continue                               # a frame being rewritten: that step stays empty
            arr[i] = q[r0:r1, c0:c1]
            have.append(h)
            enc = enc or {'lo': head['lo'], 'hi': head['hi'], 'scale': head.get('scale', 'lin')}
        if enc is None:
            e = VARIABLES[v]
            enc = {'lo': e['lo'], 'hi': e['hi'], 'scale': e.get('scale', 'lin')}
        np.ascontiguousarray(arr.reshape(len(steps), nr * nc).T).tofile(tmp / f'{v}.u8')
        man['vars'][v] = dict(enc, unit=VARIABLES[v]['unit'], steps=have)
    man['built'] = datetime.now(timezone.utc).isoformat()
    write_json(tmp / 'manifest.json', man)
    out = POINT / tag
    if out.exists():
        shutil.rmtree(out)
    os.replace(tmp, out)
    prune()
    print(f'point cube {tag}: {len(steps)} steps, {nr}x{nc} cells, {time.time() - t0:.0f} s')


# ── version 2 (15 Nov 2026): a place in one read ────────────────────────────────────────────────
# A place's first load read ~500 scattered rows from the v1 cubes (a row per variable, and 50-200 cells
# round the place for its chance of rain and lightning and its sky), 1.6-2.6 s on the external drive.
# A v2 cube keeps each cell's whole forecast, every variable at every step, as one block of bytes
# ([cell][var][step]), with the neighbourhood values already worked out (the chance of rain within
# 10 km, of lightning within 16 km, the cloud as the sky within 8 km), so a place costs one read of
# a few kB from each cube. Four kinds, each in point2/<model>/<run>/:
#   ukv        the hours (as v1, plus the snow conditions index for the hourly snow chance)
#   mix        the days: the MWUK Mix (UKV + ICON-EU, mdata/mix.py)
#   consensus  MWUK (since 26 Dec 2026), which the page lays over the hours and the days alike: a day's title came from
#              one model and the hours under it from another, and on 8 days of 75 they told two stories. The layers
#              made for each of its runs anyway, to T+168, and from them what falls over each step: by its maps of the rain
#              (mdata/carry.py), which say what an hour is drawn as, and by its map of the running total (_mwuk_sum), its amount
#   mo_global  the days beyond the Mix: the Met Office Global from T+90, read straight from AWS
#              (frames already made are used), only the steps and fields the days need
#
#     python -m mdata.point cube2 ukv 2026-11-15T03:00Z      (MDATA_GRID=eu for mo_global)
POINT2 = DATA / 'point2'
UKV_VARS2 = POINT_VARS + ['snow_cond', 'snow_depth']
MIX_VARS = ['t2', 'td2', 'rh2', 'tskin', 'wind10', 'gust10', 'wdir10', 'mslp', 'precip_rate', 'precip_step',
            'snow_rate', 'snow_step', 'tcc', 'lcc', 'mcc', 'hcc', 'vis', 'sw_down', 'snow_cond', 'snow_depth']
# (the pressure, the cloud's layers, the sunshine and the ground temperature too: the detailed forecast's
# charts reach the last day from these, 15 Nov 2026)
MOG_VARS = ['t2', 'tmax_step', 'tmin_step', 'td2', 'tskin', 'wind10', 'gust10', 'wdir10', 'mslp', 'precip_rate', 'precip_step',
            'snow_rate', 'tcc', 'lcc', 'mcc', 'hcc', 'vis', 'sw_down', 'uv_down']
# the Global's highest and lowest temperature over each step (3 or 6 hours this far out): the days'
# highs and lows from those, not from the hours the steps happen to land on
EXTRA_ENC = {'tmax_step': VARIABLES['t2'], 'tmin_step': VARIABLES['t2']}
enc_of = lambda v: EXTRA_ENC.get(v) or VARIABLES[v]           # noqa: E731
MWUK_VARS = ['t2', 'td2', 'wind10', 'gust10', 'mslp', 'tcc', 'vis', 'fog_chance', 'snow_depth', 'precip_rate', 'precip_step']     # (p_rain and snow_share come with the last)
SPECS = {
    'ukv': dict(grid='uk', vars=UKV_VARS2, keep=4, rain_km=10.0, bolt_km=16.0, sky_km=8.0),
    'mix': dict(grid='uk', vars=MIX_VARS, keep=3, rain_km=10.0, sky_km=8.0),
    'consensus': dict(grid='uk', vars=MWUK_VARS, keep=2, sky_km=8.0, to_lead=168),        # (its chance of rain is its own: _own_chance)
    # a week out, a deterministic model's rain is a matter of where within a wider area: 24 km
    'mo_global': dict(grid='eu', vars=MOG_VARS, keep=2, rain_km=24.0, sky_km=8.0, from_lead=90, direct=True),
}
LONG = {'ukv': 120, 'mix': 108}                              # hours: a run that goes this far is a long one (as server/modelData.js targets2 asks for them)
# Past the end of its cube a place's page takes one thing of MWUK's, its chance of rain (server/mwukPlace.js laterMwuk, 27 Dec 2026):
# these steps of it, as far as ECMWF's forecasts go, which give the page all else of those days. A small file beside the cube,
# later.u8, [cell][step], which the manifest names; a cube without one is as good as it was.
MWUK_LATER = range(174, 277, 6)
SKY = ('tcc', 'lcc', 'mcc', 'hcc')
PCT = {'lo': 0, 'hi': 254, 'scale': 'lin', 'unit': '%'}       # a chance: the byte is the percentage
KM = DX / 1000.0                                             # this grid's cells


def _lut(enc):
    """The 256 values a variable's bytes stand for (NaN for 255)."""
    q = np.arange(256, dtype=np.float64)
    lo, hi = float(enc['lo']), float(enc['hi'])
    if enc.get('scale') == 'sqrt':
        flo, fhi = np.sqrt(max(lo, 0.0)), np.sqrt(hi)
        v = (flo + q / 254.0 * (fhi - flo)) ** 2
    else:
        v = lo + q / 254.0 * (hi - lo)
    v[255] = np.nan
    return v.astype(np.float32)


def _disc(r):
    y, x = np.mgrid[-r:r + 1, -r:r + 1]
    return ((x * x + y * y) <= r * r).astype(np.float32)


def _conv(a, k):
    from scipy.signal import fftconvolve
    return fftconvolve(a, k, mode='same')


def _chance(q, lut, thr, k):
    """(steps, ny, nx) bytes -> the share of the cells within the disc k that reach thr, as bytes of %
    (255 where none of them has a value), step by step."""
    out = np.full(q.shape, 255, np.uint8)
    for i in range(q.shape[0]):
        v = lut[q[i]]
        ok = np.isfinite(v).astype(np.float32)
        if not ok.any():
            continue
        n = _conv(ok, k)
        hit = _conv(((v >= thr) & (ok > 0)).astype(np.float32), k)
        with np.errstate(invalid='ignore', divide='ignore'):
            p = np.where(n > 0.5, np.clip(np.rint(100.0 * hit / np.maximum(n, 1e-6)), 0, 100), np.nan)
        out[i] = np.where(np.isfinite(p), p, 255).astype(np.uint8)
    return out


def _own_chance(run, steps, r0, r1, c0, c1, model='consensus'):
    """MWUK's own chance of rain over each of its steps, bytes of %: its layer `rain_chance` (mdata/chance.py) at the place itself,
    the number its map shows there. None at the run's own time, which nothing falls over. (`model`: MWUK, or MWUK Europe.)"""
    out = np.full((len(steps), r1 - r0, c1 - c0), 255, np.uint8)
    for i, h in enumerate(steps):
        p = run_dir(model, run, 'rain_chance') / f'{h}.bin'
        if h and p.exists():
            q, head = _raw_again(p)
            out[i] = np.append(np.rint(_lut(head)[:255]), 255).astype(np.uint8)[q[r0:r1, c0:c1]]
    return out


def _sky(q, enc, k):
    """The mean within the disc k (cells with a value), re-encoded in the variable's own bytes."""
    from .common import encode
    lut = _lut(enc)
    out = np.full(q.shape, 255, np.uint8)
    for i in range(q.shape[0]):
        v = lut[q[i]]
        ok = np.isfinite(v).astype(np.float32)
        if not ok.any():
            continue
        n = _conv(ok, k)
        s = _conv(np.where(ok > 0, v, 0.0).astype(np.float32), k)
        with np.errstate(invalid='ignore', divide='ignore'):
            m = np.where(n > 0.5, s / np.maximum(n, 1e-6), np.nan)
        out[i] = encode(m, enc)
    return out


def _mog_field(M, run, h, var, prev_h):
    """A Met Office Global field at a step, for the days beyond the Mix. Its steps there are three- and
    then six-hourly, and what covers a step comes in files named for its length (PT03H, PT06H): the
    highest and lowest temperature, the strongest gust and the precipitation over the whole step."""
    span = h - (prev_h if prev_h is not None else h - 1)
    if var in ('tmax_step', 'tmin_step'):
        a, units = M._read(run, h, f"temperature_at_screen_level_{'max' if var == 'tmax_step' else 'min'}-PT{span:02d}H")
        return a - 273.15 if units == 'K' else a
    if var == 'gust10':
        try:
            a, units = M._read(run, h, f'wind_gust_at_10m_max-PT{span:02d}H')
            return a * 2.236936                                  # m/s -> mph, as the frames
        except Exception:
            pass
    if var == 'precip_step':
        try:
            a, units = M._read(run, h, f'precipitation_accumulation-PT{span:02d}H')
            return a * (1000.0 if units == 'm' else 1.0)
        except Exception:
            pass
    a = M.field(run, h, var, prev_h)
    return a[0] if isinstance(a, tuple) else a


def _direct(model, run, steps, all_steps, var, r0, r1, c0, c1):
    """One field's bytes in the window at these steps, (steps, nr, nc): its frames where they are made,
    the rest read from AWS here (never written as frames: a layer with gaps would look finished)."""
    import concurrent.futures as cf
    from .common import FRAMES, encode
    from .job import wait_turn
    from .models import MODELS
    M = MODELS[model]
    enc = enc_of(var)
    prev = {h: (all_steps[i - 1] if i else None) for i, h in enumerate(all_steps)}
    d = FRAMES / model / f'{run:%Y%m%dT%H%MZ}' / var
    out = np.full((len(steps), r1 - r0, c1 - c0), 255, np.uint8)

    def one(i):
        h = steps[i]
        p = d / f'{h}.bin'
        if var != 'gust10' and p.exists():                       # (the frames' gust is the gust at the step, not its strongest)
            try:
                q, _ = _raw_again(p)
                return i, q[r0:r1, c0:c1]
            except Exception:
                pass
        wait_turn()
        for attempt in range(2):
            try:
                a = _mog_field(M, run, h, var, prev[h]) if model == 'mo_global' else M.field(run, h, var, prev[h])
                if isinstance(a, tuple):
                    a = a[0]
                return i, encode(a, enc)[r0:r1, c0:c1]
            except FileNotFoundError:
                break                                            # not published at this step (UV ends before T+168)
            except Exception:
                time.sleep(2)
        return i, None

    with cf.ThreadPoolExecutor(int(os.environ.get('MDATA_THREADS', '6'))) as ex:
        for i, q in ex.map(one, range(len(steps))):
            if q is not None:
                out[i] = q
    return out


MIX_AMOUNTS = ('precip_step', 'snow_step')


def _mix_amounts(run, var, steps, all_steps, r0, r1, c0, c1):
    """MWUK SHORT's amount over each of its steps (what falls since the step before), as its totals
    grow (mdata/mix.py MixModel.falls); a step whose UKV amount is not there stays empty."""
    import concurrent.futures as cf
    from .common import encode
    from .mix import MixModel
    M = MixModel()
    M.entry(run)                                                  # its runs once, before the threads ask for them
    prev = {h: (all_steps[i - 1] if i else None) for i, h in enumerate(all_steps)}
    enc = VARIABLES[var]
    out = np.full((len(steps), r1 - r0, c1 - c0), 255, np.uint8)

    def one(i):
        try:
            return i, encode(M.falls(run, steps[i], prev[steps[i]], var), enc)[r0:r1, c0:c1]
        except FileNotFoundError:
            return i, None

    with cf.ThreadPoolExecutor(2) as ex:
        for i, q in ex.map(one, range(len(steps))):
            if q is not None:
                out[i] = q
    return out


def _by_the_day(falls, total, steps, told=-1):
    """MWUK's amounts, brought to the day's own sum. `falls`: a map for each step of what falls over it, None where there is
    none; `total`: its running total at each step.
    A map of the rate is drawn as sharp as rain is, wherever the nine models agree on it. Added up from map to map that is
    too much under a band (30 mm in a day at Manchester, where none of them had more than 14) and too little about it: the
    middle of the models' own totals is the fairer sum, though it says less of when and where. So a step's amount is
    multiplied by what the total adds over the 24 hours about it over what the steps in them come to, both drawn smoothly
    over some 30 km. Against the radar (25 and 26 Dec 2026) the error of a whole day's sum goes from 3.26 to 2.83 mm (the UKV's own
    has 2.95) and its hits at 6 mm from .53 to .60; that of three hours' from .437 to .394 mm 12 to 21 hours ahead and from
    .998 to .961 at 24 to 39. In the first hours the maps know better (.146 against .166 mm at 3 to 9): it comes in between
    hours 6 and 18. Steps up to number `told` have the radar in them (mdata/ahead.py) and stay as they are."""
    from scipy import ndimage
    out, seen = list(falls), {}
    for i, h in enumerate(steps):
        by = min(1.0, max(0.0, (h - 6) / 12))
        if falls[i] is None or i <= told or not by:
            continue
        start = min(max(steps[0], (steps[i - 1] + h) / 2 - 12), max(steps[0], steps[-1] - 24))
        a = max(k for k, x in enumerate(steps) if x <= start)
        b = min((k for k, x in enumerate(steps) if x >= start + 24), default=len(steps) - 1)
        if total[a] is None or total[b] is None or any(falls[k] is None for k in range(a + 1, b + 1)):
            continue
        if (a, b) not in seen:
            smooth = lambda x: ndimage.gaussian_filter(np.nan_to_num(x).astype(np.float32), 16 / KM)       # noqa: E731
            said = smooth(np.maximum(total[b].astype(np.float32) - total[a], 0))
            seen = {(a, b): np.clip((said + 0.3) / (smooth(sum(falls[k].astype(np.float32) for k in range(a + 1, b + 1))) + 0.3), 0.4, 2.0)}
        out[i] = falls[i] * seen[(a, b)] ** by
    return out


def _snow_by_air(t, td):
    """How likely what falls is snow by the air at the ground (temperature and dew point, C), as the logarithm of the odds: the rule of
    the places abroad (server/worldWeather.js snowShare, which names its source)."""
    rh = 100 * np.exp(17.625 * td / (243.04 + td) - 17.625 * t / (243.04 + t))
    return (10.04 - 1.41 * t - 0.09 * np.clip(rh, 0, 100)).astype(np.float32)


def _odds(p):
    p = np.clip(p, 0.02, 0.98)
    return np.log(p / (1 - p))


def _mwuk_rain(run, steps, r0, r1, c0, c1, frames=None, told=-1, model='consensus', members=None):
    """What falls over each of MWUK's steps, the rain carried from its map at one end to the one at the other (mdata/carry.py)
    and brought to the day's sum (_by_the_day), and how much of what falls there is snow: two stacks of bytes, precip_step's and per
    cent, none at the first step. The members say how much of it is snow, hour by hour (mdata/phase.py). Where they cannot be asked,
    or where there is freezing rain, MWUK's own type of precipitation at both ends does; and where it was dry at both, the air
    (_snow_by_air), moved by up to 0.7 C to where what falls round about turns to snow: a valley at 5 C under hills with snow on them
    has rain (27 Dec 2026: "5 C, falling as snow" at Inverness). Worked out on a wider window, so that rain can come in from beyond
    this one's edges."""
    from scipy import ndimage
    from . import phase
    from .carry import amount
    from .common import encode
    wide = round(120 / KM)
    R0, R1, C0, C1 = max(0, r0 - wide), min(NY, r1 + wide), max(0, c0 - wide), min(NX, c1 + wide)
    cut = (slice(r0 - R0, r1 - R0), slice(c0 - C0, c1 - C0))

    def frame(v, h):
        q, head = _raw_again(run_dir(model, run, v) / f'{h}.bin')
        return _lut(head)[q[R0:R1, C0:C1]]
    get = frames or frame
    enc = VARIABLES['precip_step']
    out, snow = (np.full((len(steps), r1 - r0, c1 - c0), 255, np.uint8) for _ in range(2))
    falls, total = [None] * len(steps), [None] * len(steps)
    if frames is None and members is None:
        from .models import MODELS
        members = phase.Shares(MODELS[model], run, r0, r1, c0, c1)

    def by_members(a, b, cold):
        try:
            return members.at(a, b, cold) if members else None
        except (OSError, ValueError, KeyError):
            return None

    def at(h):
        """A step's rate, and the part of it that is snow: rain 0, sleet a half, snow 1 (freezing rain falls as rain)."""
        rate = get('precip_rate', h)
        code = np.nan_to_num(get('ptype', h)).astype(np.int32)
        share = np.select([code > 189, code > 126, code > 63], [0.0, 1.0, 0.5], 0.0).astype(np.float32)     # derived.typed_rate
        wet = np.where(code > 0, np.nan_to_num(rate), 0).astype(np.float32)
        t = get('t2', h)
        return dict(rate=rate, wet=wet, snow=wet * share, ice=code > 189, t=t, air=_snow_by_air(t, get('td2', h)))
    before = None
    for i, h in enumerate(steps):
        try:
            now = at(h)
        except (OSError, ValueError, KeyError):
            before = None                                         # (a step not made: nothing is said of the time either side of it)
            continue
        try:
            total[i] = get('precip_total', h).astype(np.float16)
        except (OSError, ValueError, KeyError):
            total[i] = None if h else np.zeros(now['rate'].shape, np.float16)
        if before is not None:
            mm = amount(before['rate'], now['rate'], h - steps[i - 1], KM)
            w, s, air = before['wet'] + now['wet'], before['snow'] + now['snow'], (before['air'] + now['air']) / 2
            W, S, A = (ndimage.gaussian_filter(x, 12 / KM) for x in (w, s, w / (1 + np.exp(-np.nan_to_num(air)))))
            with np.errstate(invalid='ignore', divide='ignore'):
                p = 1 / (1 + np.exp(-air - np.where(W > 0.002, np.clip(_odds(S / W) - _odds(A / W), -1, 1), 0)))
                part = np.select([w > 0, p < 0.1, p > 0.9], [s / w, 0, 1], p)       # (_mwuk_sum has an amount where the maps have none)
            cold = np.fmin(before['t'], now['t'])[cut] < phase.MILD if members else None
            asked = by_members(steps[i - 1], h, cold) if members else None
            if asked is not None:
                said = np.where(cold, np.select([asked < 0.1, asked > 0.9, np.isfinite(asked)], [0, 1, asked], part[cut]), 0)
                part[cut] = np.where((before['ice'] | now['ice'])[cut], part[cut], said)
            falls[i] = mm.astype(np.float16)
            snow[i] = np.where(np.isfinite(mm), np.rint(100 * np.nan_to_num(part)), 255).astype(np.uint8)[cut]
        before = now
    for i, mm in enumerate(_by_the_day(falls, total, steps, told)):
        if mm is not None:
            out[i] = encode(np.where(mm < 0.05, 0, mm).astype(np.float32), enc)[cut]
    return out, snow


def _mwuk_sum(run, steps, r0, r1, c0, c1, total=None, model='consensus'):
    """What MWUK's map of its running total adds over each of its steps, in precip_step's bytes, none at the first: the amount of an
    hour, a half-day or a day at a place, so that they add up to what that map says fell (28 Dec 2026). precip_step goes on saying
    which hours are drawn as wet ones and how hard it rains in them: it has rain only where the members have it at once, and so a
    day with a chance of 93 % stood there without a drop, while each of them had its 3 mm at one time or another.
    Against the radar at some 860 points, on start times of 2026 (40 for the hours of the first day, 59 for the rest) and with
    nothing fitted to them, a day's amount is wrong by 1.93 mm instead of 1.97 in the first two days, 2.24 instead of 2.49 on the
    fourth and 2.80 instead of 2.92 on the seventh (in winter 2.41, 2.48 and 3.53 instead of 2.56, 2.83 and 3.89); half a day's by
    1.12 instead of 1.15, 1.35 instead of 1.46 and 1.69 instead of 1.71; a single hour's of the first day by as much as before
    (0.15). Of the half-days with 0.5 mm or more the page called 26 % dry in the first two days, 50 % on the fourth and 54 % on the
    seventh: now 5, 9 and 11 %. (It has 0.2 mm or more on more of those that stay dry: 27, 32 and 49 % instead of 8, 5 and 16.)
    Where the maps draw 2 to 4 mm in an hour, 1.5 came, and this has 1.6.
    Each amount is reckoned from what the bytes have come to so far, so that their rounding does not add up."""
    from .common import encode
    from .models import MODELS

    def own(h):
        try:
            return MODELS[model]._total(run, h, 'precip_total')
        except (OSError, ValueError, KeyError):                # (a member's frames are gone: the map's own, rounded as it is)
            q, head = _raw_again(run_dir(model, run, 'precip_total') / f'{h}.bin')
            return _lut(head)[q]
    total = total or own
    enc = VARIABLES['precip_step']
    lut = np.nan_to_num(_lut({'scale': 'lin', **enc}))
    out = np.full((len(steps), r1 - r0, c1 - c0), 255, np.uint8)
    said = None                                                # what the bytes have come to so far
    for i, h in enumerate(steps):
        try:
            now = np.asarray(total(h), np.float32)[r0:r1, c0:c1] if h else np.zeros(out.shape[1:], np.float32)
        except (OSError, ValueError, KeyError):
            said = None                                        # (a step not made: nothing is said of the time either side of it)
            continue
        if said is None:
            said = now.copy()
            continue
        out[i] = encode(np.maximum(now - said, 0), enc)
        said += lut[out[i]]
    return out


# MWUK's first hours are joined to the newest radar image again and again (mdata/ahead.py): what changes of a place with them
RADAR_VARS = ('precip_rate', 'precip_step', 'p_rain', 'snow_share', 'precip_sum')


def radar_start(run, model='consensus'):
    """The radar image a run of MWUK's has in its first hours: {'at': its time, 'to': the last hour it changed}, or None."""
    try:
        return json.loads((DATA / 'radar_start.json').read_text())[model].get(f'{run:%Y%m%dT%H%MZ}')
    except (OSError, ValueError, KeyError, AttributeError):
        return None


def _told(steps, start):
    """How far the radar reaches among a place's steps: the number of the one after the last it changed (what falls in that
    is half the radar's), or -1."""
    return min(sum(h <= start['to'] for h in steps), len(steps) - 1) if start else -1


def radar_part(run_s):
    """MWUK's first hours at every place once more, after they were joined to a newer radar image. They are written beside the
    cube (308 MB, which stays as it is): radar-<image>.u8, [cell][field][step], and radar.json, which names it and says what
    is in it. The server lays it over what it reads of the cube (server/locationWeather.js withRadar)."""
    run = _utc(run_s)
    tag, t0 = f'{run:%Y%m%dT%H%MZ}', time.time()
    base, start = POINT2 / 'consensus' / tag, radar_start(run)
    if not start or not (base / 'manifest.json').exists():
        return print(f'point2 consensus {tag}: no radar in it, or no cube yet')
    man = json.loads((base / 'manifest.json').read_text())
    n = _told(man['steps'], start) + 1
    steps, r0, c0, nr, nc = man['steps'][:n], man['r0'], man['c0'], man['nr'], man['nc']
    rate = np.full((n, nr, nc), 255, np.uint8)
    for i, h in enumerate(steps):
        rate[i] = _raw_again(run_dir('consensus', run, 'precip_rate') / f'{h}.bin')[0][r0:r0 + nr, c0:c0 + nc]
    mm, snow = _mwuk_rain(run, steps, r0, r0 + nr, c0, c0 + nc, told=n - 1)
    rain = _own_chance(run, steps, r0, r0 + nr, c0, c0 + nc)
    adds = _mwuk_sum(run, steps, r0, r0 + nr, c0, c0 + nc)
    name = f"radar-{_utc(start['at']):%Y%m%dT%H%MZ}.u8"
    np.stack([a.reshape(n, nr * nc).T for a in (rate, mm, rain, snow, adds)], 1).tofile(base / f'{name}.part')
    os.replace(base / f'{name}.part', base / name)
    write_json(base / 'radar.json', {'at': start['at'], 'to': start['to'], 'file': name, 'order': list(RADAR_VARS), 'steps': steps,
                                     'built': datetime.now(timezone.utc).isoformat()})
    for old in sorted(base.glob('radar-*.u8'))[:-2]:             # the one before it may still be being read
        old.unlink(missing_ok=True)
    print(f"point2 consensus {tag}: its first {n} steps with the radar of {start['at']}, {time.time() - t0:.0f} s")


def prune2(model):
    """The newest cubes stay, `keep` of them, and the newest long one whatever its age: the UKV reaches T+120 from its 03Z and 15Z runs
    alone (as MWUK SHORT its fifth day until 29 Dec 2026), and a place's days have nothing else between T+54 and the Global's cube.
    (With three kept, the long one went as the third run after it was built: until the next long one, twice a day, the days had no
    weather for 24 hours, and as the server wants a long one it was built again every three minutes, 40 s each time, and dropped
    again; 27 Dec 2026.)"""
    base = POINT2 / model
    tags = sorted(p.name for p in base.iterdir() if p.is_dir() and (p / 'manifest.json').exists())
    stay = set(tags[-SPECS[model]['keep']:])
    for t in reversed(tags) if model in LONG else ():
        try:
            if json.loads((base / t / 'manifest.json').read_text())['steps'][-1] >= LONG[model]:
                stay.add(t)
                break
        except (OSError, ValueError, KeyError, IndexError):
            continue
    for t in tags:
        if t not in stay:
            shutil.rmtree(base / t, ignore_errors=True)
    for p in base.glob('*.partial'):
        if time.time() - p.stat().st_mtime > 3600:
            shutil.rmtree(p, ignore_errors=True)


def cube2(model, run_s):
    from .common import GRID, grid_meta
    spec = SPECS[model]
    if spec['grid'] != GRID:
        raise SystemExit(f'{model} cubes are on the {spec["grid"]} grid: run with MDATA_GRID={spec["grid"]}')
    run = _utc(run_s)
    tag = f'{run:%Y%m%dT%H%MZ}'
    t0 = time.time()
    all_steps = steps_for(model, run)
    steps = [h for h in all_steps if spec.get('from_lead', 0) <= h <= spec.get('to_lead', 999)]
    if not steps:
        raise SystemExit(f'{model} {tag}: no steps')
    r0, r1, c0, c1 = window()
    nr, nc = r1 - r0, c1 - c0
    ncell, nstep = nr * nc, len(steps)
    km = DX / 1000.0
    disc = lambda dist: _disc(max(1, int(round(dist / km))))     # noqa: E731
    base = POINT2 / model
    tmp = base / f'{tag}.partial'
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True)
    prior = {h: (all_steps[i - 1] if i else None) for i, h in enumerate(all_steps)}
    man = {'version': 2, 'model': model, 'run': run.isoformat(), 'tag': tag, 'steps': steps, 'layout': 'cell-var-step',
           # the hours each step's amounts cover (1, then 3, then 6 for the Global): back to the step before it
           'spans': [h - prior[h] if prior[h] is not None else 0 for h in steps],
           'grid': grid_meta(), 'r0': r0, 'c0': c0, 'nr': nr, 'nc': nc,
           'nb': {k: spec[k] for k in ('rain_km', 'bolt_km', 'sky_km') if k in spec}, 'vars': {}, 'order': []}
    if model == 'mix':
        from .mix import MixModel
        from .models import MODELS
        man['pair'] = MixModel().entry(run)['pair']
        man['made'] = MODELS['mix'].made.get('precip_rate')      # the way its rain was made: made another way, built again
    elif model == 'consensus':
        from .models import MODELS
        made = MODELS['consensus'].made
        from . import phase
        man['made'] = 10**9 * made.get('vis', 0) + 10**8 * phase.MADE + 1000 * (made.get('precip_rate', 0) + made.get('rain_chance', 0)) + made.get('precip_total', 0)      # (server/modelData.js has the same)
        man['radar'] = radar_start(run)

    def put(v, q, enc, have):
        np.ascontiguousarray(q.reshape(nstep, ncell).T).tofile(tmp / f'{v}.u8')
        man['vars'][v] = dict({k: enc[k] for k in ('lo', 'hi')}, scale=enc.get('scale', 'lin'), unit=enc.get('unit', ''), steps=have)
        man['order'].append(v)

    held = {}                                                   # the stacks other fields are worked out from
    snowy = None                                                # MWUK's: how much of each step's amount is snow
    for v in spec['vars']:
        if spec.get('direct'):
            arr = _direct(model, run, steps, all_steps, v, r0, r1, c0, c1)
            enc = {k: enc_of(v)[k] for k in ('lo', 'hi')} | {'scale': enc_of(v).get('scale', 'lin')}
        elif model == 'mix' and v in MIX_AMOUNTS:
            arr = _mix_amounts(run, v, steps, all_steps, r0, r1, c0, c1)
            enc = {k: VARIABLES[v][k] for k in ('lo', 'hi')} | {'scale': VARIABLES[v].get('scale', 'lin')}
        elif model == 'consensus' and v == 'precip_step':
            arr, snowy = _mwuk_rain(run, steps, r0, r1, c0, c1, told=_told(steps, man['radar']))
            enc = {k: VARIABLES[v][k] for k in ('lo', 'hi')} | {'scale': VARIABLES[v].get('scale', 'lin')}
        else:
            d = run_dir(model, run, v)
            arr = np.full((nstep, nr, nc), 255, np.uint8)
            enc = None
            for i, h in enumerate(steps):
                p = d / f'{h}.bin'
                if not p.exists():
                    continue
                try:
                    q, head = _raw_again(p)
                except Exception:
                    continue
                arr[i] = q[r0:r1, c0:c1]
                enc = enc or {'lo': head['lo'], 'hi': head['hi'], 'scale': head.get('scale', 'lin')}
            if enc is None:
                e = VARIABLES[v]
                enc = {'lo': e['lo'], 'hi': e['hi'], 'scale': e.get('scale', 'lin')}
        have = [h for i, h in enumerate(steps) if (arr[i] != 255).any()]
        enc['unit'] = enc_of(v)['unit']
        if v in SKY:
            arr = _sky(arr, enc, disc(spec['sky_km']))
        put(v, arr, enc, have)
        if v == 'precip_step':
            put('p_rain', _own_chance(run, steps, r0, r1, c0, c1) if model == 'consensus' else _chance(arr, _lut(enc), 0.1, disc(spec['rain_km'])), PCT, have)
            if snowy is not None:
                put('snow_share', snowy, PCT, have)
                put('precip_sum', _mwuk_sum(run, steps, r0, r1, c0, c1), enc, have)
        if v == 'lightning' and 'bolt_km' in spec:
            put('p_thunder', _chance(arr, _lut(enc), 0.01, disc(spec['bolt_km'])), PCT, have)
        if v in ('precip_step', 'precip_rate', 'snow_rate') and model == 'mo_global':
            held[v] = (arr, enc)
    if model == 'mo_global' and len(held) == 3:
        # the Global publishes no snowfall amounts: each step's amount times the share falling as snow
        # (its snowfall rate over its precipitation rate), as mdata/models.py makes its snow_step
        from .common import encode
        (ps, pe), (pr, re_), (sr, se) = held['precip_step'], held['precip_rate'], held['snow_rate']
        amt, rate, snow = _lut(pe)[ps], _lut(re_)[pr], _lut(se)[sr]
        with np.errstate(invalid='ignore', divide='ignore'):
            share = np.where(rate > 1e-4, np.clip(snow / np.maximum(rate, 1e-9), 0, 1), 0.0)
        e = VARIABLES['snow_step']
        enc = {'lo': e['lo'], 'hi': e['hi'], 'scale': e.get('scale', 'lin'), 'unit': e['unit']}
        put('snow_step', np.stack([encode(amt[i] * share[i], enc) for i in range(nstep)]), enc,
            [h for h in man['vars']['precip_step']['steps']])
    # the hours each step's amounts cover: back to the step before it that has an amount (the UKV lists
    # every hour to T+120, but its amounts are three-hourly beyond T+54)
    ps = man['vars'].get('precip_step', {}).get('steps') or []
    before = {h: (ps[i - 1] if i else None) for i, h in enumerate(ps)}
    man['spans'] = [h - before[h] if before.get(h) is not None else s for h, s in zip(steps, man['spans'])]
    # [cell][var][step], written a slab of cells at a time from the stacks just written
    order = man['order']
    mm = {v: np.memmap(tmp / f'{v}.u8', np.uint8, 'r', shape=(ncell, nstep)) for v in order}
    CH = 8192
    with open(tmp / 'cube.u8', 'wb') as f:
        for a in range(0, ncell, CH):
            b = min(ncell, a + CH)
            block = np.empty((b - a, len(order), nstep), np.uint8)
            for j, v in enumerate(order):
                block[:, j, :] = mm[v][a:b]
            f.write(block.tobytes())
    for m in mm.values():
        m._mmap.close()
    del mm
    for v in order:
        (tmp / f'{v}.u8').unlink(missing_ok=True)
    later = [h for h in all_steps if h in MWUK_LATER] if model == 'consensus' else []
    if later:
        q = _own_chance(run, later, r0, r1, c0, c1)
        np.ascontiguousarray(q.reshape(len(later), ncell).T).tofile(tmp / 'later.u8')
        man['later'] = {'file': 'later.u8', 'field': 'p_rain', 'steps': later}
    man['built'] = datetime.now(timezone.utc).isoformat()
    write_json(tmp / 'manifest.json', man)
    out = base / tag
    if out.exists():
        shutil.rmtree(out)
    os.replace(tmp, out)
    prune2(model)
    print(f'point2 {model} {tag}: {nstep} steps, {len(order)} fields, {nr}x{nc} cells, {time.time() - t0:.0f} s')


if __name__ == '__main__':
    if len(sys.argv) >= 3 and sys.argv[1] == 'cube':
        cube(sys.argv[2])
    elif len(sys.argv) >= 4 and sys.argv[1] == 'cube2':
        cube2(sys.argv[2], sys.argv[3])
    elif len(sys.argv) >= 3 and sys.argv[1] == 'radar':
        radar_part(sys.argv[2])
    else:
        print(__doc__)
        sys.exit(2)
