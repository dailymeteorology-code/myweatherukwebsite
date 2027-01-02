"""What goes with the radar of Europe (mdata/eradar.py, 2 January 2027): what falls where, the hours to come, and how much has fallen.

  phases    the kind of precipitation on squares of 4 km, every half hour of the past day and every hour ahead: 0 rain .. 250 snow (sleet lies in
            between), 255 freezing rain. Over the UK, for what has been, as the analysis of the radar's own kinds told it (airports and people
            included: mdata/now.py); elsewhere and ahead by the one engine for it (mdata/ptype.py)
  ahead     the next hours: the newest picture carried on along its motion, and MWUK SHORT's rain, which counts for more by the hour (`says`). As much
            ground is wet, and as hard, as in the two of them, each for its share (between.own_rates): rain that the model has dying out dies out,
            and what it has growing grows, where the picture alone would stay as it is
  sums      what has fallen in the last hour, 6 and 24 hours, and since midnight, from all the pictures of that time
"""
from __future__ import annotations

import gzip
import json
import os
import time
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import numpy as np
from scipy import ndimage

from .common import GRIDS, frames_root, read_frame
from .eradar import GRID, KEEP_H, LIVE, NX, NY, OUT, PROJ, RATES, _replace, _stamp, _time, code, coarser, flow_of, moves_at, read_pack, write_pack

SNOW_TOP, FREEZES = 250, 255
PHASE_MADE, AHEAD_MADE = 1, 1
AHEAD_H = 9
SAYS = ((0, .25, .5, 1, 1.5, 2, 3, 4, 5, 6), (1, .98, .93, .8, .66, .52, .3, .16, .07, 0))      # hours on: how much the picture carried on counts
SUMS = {'1h': 1, '6h': 6, '24h': 24}


# ── another grid's cells under the scan's ──────────────────────────────────
def _places(grid, km):
    """Where the squares of so many km lie on another of the site's grids: (rows, columns) in its cells, float32."""
    from pyproj import Transformer
    from .eradar import _kept

    def make():
        g = GRIDS[grid]
        n, m = NY // km, NX // km
        X, Y = np.meshgrid(GRID['x0'] + 1000 * km * (np.arange(m) + 0.5), GRID['y_top'] - 1000 * km * (np.arange(n) + 0.5))
        px = f"+proj=laea +lat_0={g['lat0']} +lon_0={g['lon0']} +x_0=0 +y_0=0 +ellps=WGS84 +units=m +no_defs"
        x, y = Transformer.from_crs(PROJ, px, always_xy=True).transform(X, Y)
        return [((g['y_top'] - y) / g['dx']).astype(np.float32), ((x - g['x0']) / g['dx']).astype(np.float32)]
    key = f'places_{grid}_{km}'
    if key not in _P:
        _P[key] = _kept(key, make)
    return _P[key]


_P = {}


def onto(a, grid, km, order=1):
    """Another grid's map on the scan's squares of so many km (NaN off it)."""
    j, i = _places(grid, km)
    return ndimage.map_coordinates(a, [j, i], order=order, mode='constant', cval=np.nan, prefilter=False).astype(np.float32)


def _uk_weight(km):
    """1 well inside the UK grid, falling to 0 at its edge."""
    key = f'w{km}'
    if key not in _P:
        j, i = _places('uk', km)
        g = GRIDS['uk']
        d = np.minimum(np.minimum(j, g['ny'] - 1 - j), np.minimum(i, g['nx'] - 1 - i)) * 2.0
        _P[key] = np.clip(d / 80, 0, 1).astype(np.float32)
    return _P[key]


def _joined(uk, eu, km):
    """The UK's map laid into Europe's, softly at its edge."""
    if uk is None or eu is None:
        return uk if eu is None else eu
    w = np.where(np.isfinite(uk), _uk_weight(km), 0)
    return np.where(np.isfinite(eu), w * np.nan_to_num(uk) + (1 - w) * np.nan_to_num(eu), uk).astype(np.float32)


# ── what falls ──────────────────────────────────────────────────────────────
def _told(t):
    """The kinds over the UK as they were told at t: (share of snow, freezing) on its 2 km grid, or (None, None)."""
    f = LIVE / 'now_ptype' / f'{_stamp(t)}.bin'
    if not f.exists():
        return None, None
    c = np.rint(np.nan_to_num(read_frame(f)[0])).astype(np.int16)
    dry = c == 0
    if dry.all():
        return None, None
    near = ndimage.distance_transform_edt(dry, return_distances=True, return_indices=True)
    d, (j, i) = near[0] * 2.0, near[1]
    k = c[j, i]
    return (np.where((k == 5) | (k == 6), 1.0, np.where(k == 7, 0.5, 0.0)).astype(np.float32), d.astype(np.float32)), k == 3


def phase(t):
    """The bytes of what falls at t on squares of 4 km, and what they were made from."""
    from . import ptype
    s, z = ptype.share_eu(t)
    if s is None:
        return None, None
    eu, fz = onto(np.nan_to_num(s), 'eu', 4), onto(z.astype(np.float32), 'eu', 4, order=0) > 0.5
    u, uz = ptype.share_uk(t)
    told, tz = _told(t)
    src = 'model'
    if u is not None and told is not None:                                       # as it was told where it rained, the engine's own away from there
        w = np.clip(1 - told[1] / 30, 0, 1)
        u, uz = w * told[0] + (1 - w) * np.nan_to_num(u), np.where(told[1] < 10, tz, uz)
        src = 'told'
    if u is not None:
        uk = onto(ndimage.gaussian_filter(np.nan_to_num(u), 1.5), 'uk', 4)
        eu = _joined(uk, eu, 4)
        fz = np.where(_uk_weight(4) > 0.5, onto(np.asarray(uz, np.float32), 'uk', 4, order=0) > 0.5, fz)
    c = np.rint(np.clip(np.nan_to_num(eu), 0, 1) * SNOW_TOP / 2).astype(np.uint8) * 2
    return np.where(fz, FREEZES, c).astype(np.uint8), src


def _runs():
    """The newest runs of MWUK and MWUK SHORT there are: what is ahead is told again when one comes."""
    out = []
    for g, m in (('uk', 'mix'), ('eu', 'mix_eu'), ('eu', 'consensus_eu')):
        r = frames_root(g) / m
        out.append(max((d.name for d in r.glob('*Z')), default='') if r.exists() else '')
    return '|'.join(out)


def phases(st, now, left):
    d = OUT / 'phase'
    d.mkdir(parents=True, exist_ok=True)
    have = st.setdefault('phase', {})
    was = st.setdefault('phase_of', {})
    half = now.replace(minute=30 * (now.minute // 30), second=0, microsecond=0)
    past = [half - timedelta(minutes=30 * k) for k in range(int((KEEP_H - 1.5) * 2))]
    nxt = now.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
    runs = _runs()
    todo = []
    for t in past:
        s = _stamp(t)
        told = (LIVE / 'now_ptype' / f'{s}.bin').exists()
        want = f'{PHASE_MADE}:told' if told else f'{PHASE_MADE}:model'
        if was.get(s) != want:
            todo.append((t, want))
    todo = todo[:3] + [(t, f'{PHASE_MADE}:{runs}') for t in (nxt + timedelta(hours=k) for k in range(AHEAD_H + 1)) if was.get(_stamp(t)) != f'{PHASE_MADE}:{runs}'] + todo[3:]
    n, t0 = 0, time.time()
    for t, want in todo:
        if time.time() - t0 > left:
            break
        s = _stamp(t)
        b, src = phase(t)
        if b is None:
            continue
        tmp = d / f'{s}.{os.getpid()}.part'
        tmp.write_bytes(gzip.compress(b.tobytes(), 6, mtime=0))
        _replace(tmp, d / f'{s}.gz')
        was[s], have[s] = (f'{PHASE_MADE}:{src}' if t <= now else want), have.get(s, 0) + 1
        n += 1
    cut = _stamp(now - timedelta(hours=KEEP_H))
    for s in [s for s in was if s < cut]:
        was.pop(s), have.pop(s, None)
    return n


# ── the hours to come ───────────────────────────────────────────────────────
def _model_hours():
    """The hours MWUK SHORT has rain for: {time: (the UK's file, Europe's)}, each from the newest run that has it."""
    out = {}
    for k, (g, m) in enumerate((('uk', 'mix'), ('eu', 'mix_eu'))):
        r = frames_root(g) / m
        for d in sorted((x for x in r.glob('*Z') if x.is_dir()), reverse=True)[:6] if r.exists() else []:
            run = datetime.strptime(d.name, '%Y%m%dT%H%MZ').replace(tzinfo=timezone.utc)
            for f in (d / 'precip_rate').glob('*.bin'):
                if f.stem.isdigit():
                    out.setdefault(run + timedelta(hours=int(f.stem)), [None, None])
                    if out[run + timedelta(hours=int(f.stem))][k] is None:
                        out[run + timedelta(hours=int(f.stem))][k] = f
    return out


def _model_rain(files, km=2):
    uk, eu = (read_frame(f)[0] if f else None for f in files)
    return _joined(None if uk is None else onto(uk, 'uk', km), None if eu is None else onto(eu, 'eu', km), km)


def ahead_times(t):
    """A quarter of an hour at a time for two hours, then the whole hours."""
    q = t.replace(minute=15 * (t.minute // 15))
    near = [q + timedelta(minutes=15 * k) for k in range(1, 10) if q + timedelta(minutes=15 * k) <= t + timedelta(hours=2)]
    h = t.replace(minute=0) + timedelta(hours=1)
    return near + [x for x in (h + timedelta(hours=k) for k in range(AHEAD_H + 1)) if x > near[-1] and x <= t + timedelta(hours=AHEAD_H)]


def joined(carried, model, hours):
    """The picture carried on and the model's rain as one, with the rates the two have for their shares."""
    from .between import own_rates
    w = np.float32(np.interp(hours, *SAYS))
    if model is None:
        return carried
    if w <= 0.01:
        return model
    both = np.isfinite(carried) & np.isfinite(model)
    mix = np.where(both, w * np.nan_to_num(carried) + (1 - w) * np.nan_to_num(model), np.where(np.isfinite(model), model, np.nan)).astype(np.float32)
    return own_rates(mix, (carried, model), (w, 1 - w))


def ahead(st, now, left):
    from .motion import whence, taken, midway
    fr = st['frames']
    if not fr:
        return 0
    last = max(fr)
    t = _time(last)
    runs = _runs()
    want = f'{AHEAD_MADE}:{last}:{runs}'
    was = st.get('ahead_of', '')
    job = st.get('ahead_job')
    if not job or job.get('of') != want:
        before = was.split(':', 2) if was else None
        old = before and before[0] == str(AHEAD_MADE) and before[2] == runs and t - _time(before[1]) < timedelta(minutes=14)
        if old and not job:
            return 0                                                             # the next quarter of an hour will do
        if job and job.get('of') != want and time.time() - job.get('since', 0) < 240:
            last = job['of'].split(':', 2)[1]                                    # finish what was begun
            t, want = _time(last), job['of']
        else:
            job = {'of': want, 'since': time.time(), 'done': []}
    st['ahead_job'] = job
    t0 = time.time()
    todo = [x for x in ahead_times(t) if _stamp(x) not in job['done']]
    if todo and left > 12:
        base = coarser_of(last)
        near = [(t - timedelta(minutes=m)) for m in (15, 30)]
        moves4 = moves_at(t, lambda: [(x, read_pack(OUT / f'{_stamp(x)}.pk', 4)[0]) for x in near if _stamp(x) in fr] + [(t, coarser(base))])
        moves = None if moves4 is None else (moves4[0] * 2, moves4[1] * 2)        # from cells of 4 km to cells of 2
        hours = _model_hours()
        held = {}

        def rain(h):
            if h not in held:
                held[h] = _model_rain(hours[h]) if h in hours else None
                while len(held) > 3:
                    held.pop(next(iter(held)))
            return held[h]
        for x in todo:
            if time.time() - t0 > left - 6:
                break
            dt = (x - t).total_seconds() / 3600
            alone = f'{runs}.{AHEAD_MADE}'                                       # past the radar's reach the model is by itself: made once a run
            if dt >= SAYS[0][-1] and st.get('ahead', {}).get(_stamp(x)) == alone and (OUT / 'ahead' / f'{_stamp(x)}.pk').exists():
                job['done'].append(_stamp(x))
                continue
            c = base if moves is None else taken(base, whence(base.shape, moves, dt)) if dt < SAYS[0][-1] else None
            a = x.replace(minute=0)
            A = rain(a)
            if x.minute:
                B = rain(a + timedelta(hours=1))
                f = x.minute / 60
                M = A if B is None else B if A is None else midway(A, B, f, 1.0, moves)
            else:
                M = A
            r = joined(c, M, dt) if c is not None else M
            if r is None:
                continue
            step = 15 if x + timedelta(minutes=15) <= t + timedelta(hours=2) else 60
            four = coarser(r)
            write_pack(OUT / 'ahead' / f'{_stamp(x)}.pk', {2: code(r), 4: code(four)}, flow_of(moves4, dt), {'t': x.isoformat(), 'from': last, 'src': 'ahead', 'step': step})
            job['done'].append(_stamp(x))
            st.setdefault('ahead', {})[_stamp(x)] = alone if dt >= SAYS[0][-1] else f'{last}.{AHEAD_MADE}'
    if not [x for x in ahead_times(t) if _stamp(x) not in job['done']]:
        st['ahead_of'], st['ahead_job'] = want, None
    keep = {_stamp(x) for x in ahead_times(_time(max(fr)))} | set((st.get('ahead_job') or {}).get('done', []))
    for s in [s for s in st.get('ahead', {}) if s not in keep]:
        del st['ahead'][s]
    for f in (OUT / 'ahead').glob('*.pk') if (OUT / 'ahead').exists() else []:
        if f.stem not in st.get('ahead', {}) and time.time() - f.stat().st_mtime > 1800:
            f.unlink(missing_ok=True)
    return len(job['done'])


def coarser_of(stamp):
    """A picture's rain on squares of 2 km."""
    return read_pack(OUT / f'{stamp}.pk', 2)[0]


# ── how much has fallen ─────────────────────────────────────────────────────
def _hour_sum(h, fr):
    """What fell in the hour that begins at h (mm, 2 km), kept once the hour is over and all its pictures are in."""
    f = OUT / 'hours' / f'{_stamp(h)}.npz'
    st = [_stamp(h + timedelta(minutes=5 * k)) for k in range(1, 13)]
    have = [s for s in st if s in fr]
    sig = ','.join(f'{s}{fr[s]["v"]}' for s in have)
    if f.exists():
        with np.load(f) as z:
            if str(z['sig']) == sig:
                return z['mm'].astype(np.float32), z['n'].astype(np.float32)
    tot, n = np.zeros((NY // 2, NX // 2), np.float32), np.zeros((NY // 2, NX // 2), np.float32)
    for s in have:
        r = coarser_of(s)
        ok = np.isfinite(r)
        tot[ok] += r[ok]
        n += ok
    mm = np.where(n > 0, tot / 12, 0)
    f.parent.mkdir(parents=True, exist_ok=True)
    tmp = f.with_suffix(f'.{os.getpid()}.npz')
    np.savez_compressed(tmp, mm=mm.astype(np.float16), n=n.astype(np.uint8), sig=np.array(sig))
    _replace(tmp, f)
    return mm, n


def sums(st, now, left):
    """The amounts up to the newest quarter of an hour: one a cycle is brought up to date."""
    fr = st['frames']
    if not fr or left < 15:
        return None
    end = _time(max(fr))
    end -= timedelta(minutes=end.minute % 15)
    if _stamp(end) not in fr or st.get('sums_of') == _stamp(end):
        return None
    t0 = time.time()
    day = end.astimezone(ZoneInfo('Europe/London')).replace(hour=0, minute=0)
    if day == end.astimezone(ZoneInfo('Europe/London')):
        day -= timedelta(days=1)
    spans = {**{k: end - timedelta(hours=h) for k, h in SUMS.items()}, 'day': day.astimezone(timezone.utc)}
    tot = {k: [np.zeros((NY // 2, NX // 2), np.float32), np.zeros((NY // 2, NX // 2), np.float32)] for k in spans}
    first = min(spans.values())
    h = first.replace(minute=0)
    while h < end:
        nxt = h + timedelta(hours=1)
        whole = [k for k, a in spans.items() if a <= h and nxt <= end]
        part = [k for k, a in spans.items() if k not in whole and a < nxt and h < end]
        if whole:
            if time.time() - t0 > left:
                return 'sums to come'                                            # the hours done so far are kept: the next cycle goes on from there
            mm, n = _hour_sum(h, fr)
            for k in whole:
                tot[k][0] += mm
                tot[k][1] += n
        for m in range(5, 61, 5) if part else []:
            x = h + timedelta(minutes=m)
            ks = [k for k in part if spans[k] < x <= end]
            if ks and _stamp(x) in fr:
                r = coarser_of(_stamp(x))
                ok = np.isfinite(r)
                for k in ks:
                    tot[k][0][ok] += r[ok] / 12
                    tot[k][1] += ok
        h = nxt
    for k, (mm, n) in tot.items():
        want = (end - spans[k]).total_seconds() / 300
        v = np.where(n >= 0.6 * want, mm * want / np.maximum(n, 1), np.nan).astype(np.float32)
        write_pack(OUT / 'sum' / f'{k}.pk', {2: code(v), 4: code(coarser(v))}, np.zeros((2, 1, 1), np.float32), {'t': end.isoformat(), 'from': spans[k].isoformat()})
    st['sums_of'] = _stamp(end)
    st['sums'] = {k: [_stamp(a), _stamp(end)] for k, a in spans.items()}
    cut = now - timedelta(hours=KEEP_H)
    for f in (OUT / 'hours').glob('*.npz'):
        if f.name[:8].isdigit() and _time(f.name[:13]) < cut:
            f.unlink(missing_ok=True)
    return f'sums to {end:%H:%M}'


def update(st, now, small, left):
    t0 = time.time()
    a = phases(st, now, max(5, left * 0.4))
    b = ahead(st, now, max(0, left - (time.time() - t0)))
    c = sums(st, now, max(0, left - (time.time() - t0)))
    return f'{a} kinds, {b} ahead, {c or "no sums"}'
