"""TCM NOVA Europe: the storm forecast for the whole continent, the Atlantic beside it and North Africa on one 10 km map, every three
hours to four days ahead, four times a day at the UK run's own start times.

    python -m nova.europe.run --init ISO --leads 0-6 --chunk       some of the times (GitHub computes eleven such parts at once)
    python -m nova.europe.run --init ISO --assemble                puts the parts together and publishes the run
    python -m nova.europe.run [--init ISO]                         the whole run here

Models: ICON-EU, ECMWF IFS and AIFS, Met Office Global, GFS; and the members of the ECMWF, ICON-EU, GFS and AIFS ensembles. What is
made of them is in storm.py. Over the UK and Ireland the finished run carries the UK run's own maps (uk_run.py). Runs are stored as every
NOVA product is (store.py), under `europe`.
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import json
import shutil
import time
import traceback
import warnings
import zlib
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np

from .. import chance as CH
from .. import nova3 as N3
from .. import seen as SE
from .. import store
from ..config import MODELS
from ..grid import Grid
from ..io_aws import leave, spawn
from ..nightly import force as NF
from ..sources import READERS, log
from . import areas as AR
from . import index as IX
from . import storm as S
from . import uk_run
from .models import DET, ENS, Model, members, weight

PRODUCT = 'europe'
NAME = 'TCM NOVA Europe'
HORIZON_H, STEP_H = 96, 3
KEEP = 8
SOONER = {'icon_eu': 30, 'mo_global': 60}                 # hours a newer run must reach to be used for the first days (its others go to 120 and 168)
#: A model still fetching this long (s) after its time was asked for is left out of that time, as in the UK run (v5_blend.Blender). On 28 December
#: 2026 the German server took 298 s for one time of its ensemble and that part of the run 24 minutes instead of four; past 25 it is not
#: waited for (cloud.collect_chunks), and its times are missing.
FETCH_BUDGET_S = 180
LONDON = ZoneInfo('Europe/London')
# what is kept of a whole UK day: the chances at any time of it (chance.whole_day), and of these the greatest of its times (least for DAY_MIN)
DAY_MAX = ('p_usual', 'p_initiation', 'uncertainty', 'flash_density', 'hail_size_max_cm', 'gust_max', 'precip', 'mu_cape', 'ml_cape',
           'cape_cold', 'dcape', 'shear_0_1km', 'shear_0_6km', 'srh_0_1km', 'srh_0_3km', 'scp', 'stp', 'wmaxshear', 'lapse_700_500', 'pw', 'moisture', 'kindex', 'conv10',
           'moisture_conv', 'front', 'upslope', 'sea_air', 'lpi', 'sun')
DAY_MIN = ('ml_cin', 'mu_cin', 'lifted_index', 'el_temp', 't500', 'cloud_base_height', 'confidence')
PEAKS = ('p_thunder', 'p_lightning', 'p_hail', 'p_wind_damaging', 'p_severe', 'p_heavy_rain')


def engine():
    from route_ci import EUROPE_ENGINE
    return EUROPE_ENGINE


def choose_runs(init):
    """The newest run of every model that reaches the end of ours, the same for every part of it; and for the two models that have
    a still newer one ending sooner, that one, for the days it covers. -> (readers, {model: run}, {model: the newer run})."""
    readers = {k: READERS[k]() for k in DET + ENS}

    def one(k):
        try:
            run = readers[k].find_run(init, need_lead_h=HORIZON_H + STEP_H)
            near = readers[k].find_run(init, need_lead_h=SOONER[k]) if k in SOONER else None
            return k, run, near if near and (run is None or near > run) else None
        except Exception as e:          # noqa: BLE001
            log(f'europe: no run of {k}: {type(e).__name__}: {e}')
            return k, None, None
    runs, near = {}, {}
    with cf.ThreadPoolExecutor(len(readers)) as ex:
        for k, r, n in ex.map(one, readers):
            if r or n:
                runs[k] = r or n
            if r and n:
                near[k] = n
    return readers, runs, near


def compute(init, leads, d: Path, only=None):
    """The maps of `leads` into d/frames. -> (frame notes, the runs used)."""
    grid, g = Grid.get(S.GRID), S.ground()
    readers, runs, near = choose_runs(init)
    if only:
        runs = {k: r for k, r in runs.items() if k in only}
    det = {k: Model(k, runs[k], grid, g, readers[k], near.get(k)) for k in DET if k in runs}
    ens = [k for k in ENS if k in runs]
    log('europe: ' + ', '.join(f'{k} {f"{near[k]:%d %HZ} then " if k in near else ""}{r:%d %HZ}' for k, r in runs.items()))
    errors = {}
    st = SE.before(init, 'storm') if any(h in SE.LEADS for h in leads) else None           # the strikes of the three hours before
    busy = {}                                               # a model -> its fetch for an earlier time, still going on

    def fetch(vt):
        t0, a, b, secs, futs = time.time(), {}, {}, {}, {}

        def left_out(k, why):
            errors.setdefault(k, []).append(f'{vt:%d %HZ}: {why}: left out of this time')
            log(f'europe: {errors[k][-1]} ({k})')

        def timed(k, fn, *args):
            t = time.time()
            try:
                return fn(*args)
            except Exception as e:      # noqa: BLE001
                errors.setdefault(k, []).append(f'{vt:%d %HZ}: {type(e).__name__}: {str(e)[:120]}')
                return None
            finally:
                secs[k] = round(time.time() - t, 1)
        for k in [*det, *ens]:
            if k in busy and not busy[k].done():                                          # (a model's maps are kept: never two fetches at once)
                left_out(k, 'still fetching an earlier one')
                continue
            busy.pop(k, None)
            futs[k] = spawn(timed, k, det[k].at, vt) if k in det else spawn(timed, k, members, k, readers[k], runs[k], vt, grid)
        cf.wait(futs.values(), timeout=FETCH_BUDGET_S)
        for k, f in futs.items():
            if not f.done():
                busy[k], secs[k] = f, float(FETCH_BUDGET_S)
                left_out(k, f'not in after {FETCH_BUDGET_S} s')
            elif (r := f.result()) is not None:
                (a if k in det else b)[k] = r
        return a, b, round(time.time() - t0, 1), dict(secs)
    w = store.RunWriter.__new__(store.RunWriter)            # a writer of maps only
    w.dir, w.manifest, w.areas = d, {'frames': [], 'fields': {}}, AR.masks(S.GRID)
    (d / 'frames').mkdir(parents=True, exist_ok=True)
    every = sorted({h for lead in leads for h in (lead, lead + STEP_H)})                 # each time needs the rain of the three hours after it too
    pool = cf.ThreadPoolExecutor(1)
    todo = {h: pool.submit(fetch, init + timedelta(hours=h)) for h in every[:2]}
    got = {}
    for lead in leads:
        t0 = time.time()
        vt = init + timedelta(hours=lead)
        for h in (lead, lead + STEP_H):
            if h not in got:
                got[h] = (todo.pop(h, None) or pool.submit(fetch, init + timedelta(hours=h))).result()
        for h in [h for h in got if h < lead]:
            del got[h]
        after = next((h for h in every if h > lead + STEP_H), None)                       # the next one comes in while this one is worked out
        if after is not None and after not in todo and after not in got:
            todo[after] = pool.submit(fetch, init + timedelta(hours=after))
        waited = time.time() - t0
        try:
            now, on = got[lead], got[lead + STEP_H]
            rain = {}
            for k in ens:
                r = S.rain_3h({'rain': now[1].get(k)}, {'rain': on[1].get(k)}) if _alike(now[1].get(k), on[1].get(k)) else (now[1].get(k) if now[1].get(k) is not None else on[1].get(k))
                if r is not None:
                    rain[k] = r
            hours = lambda k: (vt - (det[k].run_for(vt) if k in det else runs[k])).total_seconds() / 3600      # noqa: E731
            f, meta = S.frame(now[0], on[0], rain, vt, lead, {k: weight(k, hours(k)) for k in now[0]}, {k: weight(k, hours(k)) for k in rain}, st=st, init=init)
            if f is None:
                log(f'europe T+{lead}: {meta}')
                continue
            meta.update(waited_s=round(waited, 1), seconds=round(time.time() - t0, 1), fetch_s=now[2], fetch_source_s=now[3])
            w.frame(lead * 60, vt.isoformat(), f, meta)
            log(f'europe T+{lead:2d} {vt:%a %HZ} thunder up to {np.nanmax(f["p_thunder"]):.2f}, mean {np.nanmean(f["p_thunder"]):.4f} '
                f'({len(meta["models"])} models, {sum(meta["ensembles"].values())} members, waited {waited:.0f} s, {time.time() - t0:.0f} s)')
        except Exception:               # noqa: BLE001
            traceback.print_exc()
    pool.shutdown(wait=False, cancel_futures=True)
    for k, m in det.items():
        if m.errors:
            errors.setdefault(k, []).extend(m.errors)
    return w.manifest['frames'], runs, errors, near


def _alike(a, b):
    return a is not None and b is not None and a.shape == b.shape


def _read(d, lead_min, name, shape):
    p = d / 'frames' / str(lead_min) / f'{name}.bin'
    if not p.exists():
        return None
    raw = zlib.decompress(p.read_bytes())
    return np.frombuffer(raw, np.int8 if len(raw) == shape[0] * shape[1] else np.float16).reshape(shape)


def _write(p, a):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(zlib.compress((a if a.dtype == np.int8 else np.asarray(a, np.float32).astype(np.float16)).tobytes(), 6))


def _stats(a):
    fin = np.asarray(a, np.float32)[np.isfinite(a)]
    return {'min': float(fin.min()) if fin.size else None, 'max': float(fin.max()) if fin.size else None, 'nan_frac': float(1 - fin.size / a.size),
            'dtype': 'int8' if a.dtype == np.int8 else 'float16'}


def lay_in_uk(uk, d, f, shape):
    """The UK run's maps of a time in Europe's (uk_run.py), for every map both have."""
    vt, m = datetime.fromisoformat(f['valid']), f['lead_min']
    was, changed = _read(d, m, 'p_thunder', shape), []

    def put(name, a):
        a = store.quantise(name, a)
        _write(d / 'frames' / str(m) / f'{name}.bin', a)
        f['stats'][name] = _stats(np.asarray(a, np.float32))
        AR.note(f, name, a, AR.masks(S.GRID))
        changed.append(name)
    for name in list(f['stats']):
        own = _read(d, m, name, shape)
        a = uk.lay(own.astype(np.float32), name, vt=vt) if own.dtype != np.int8 else None
        if a is not None:
            put(name, a)
    if 'p_training' in f['stats'] and 'p_thunder' in changed:                             # its share of the storms, of the chance there is now
        now, own = _read(d, m, 'p_thunder', shape).astype(np.float32), _read(d, m, 'p_training', shape).astype(np.float32)
        put('p_training', np.where(was > 0, own * now / np.maximum(was, 1e-4), own).clip(0, now))
    return len(changed) > 0


def finish(init, d: Path, frames, runs, errors, t0, horizon_h=HORIZON_H, near=None):
    """The UK run's maps over the UK, what needs every time at once (new storms, rain so far, whole days), the manifest, and out it goes."""
    grid = Grid.get(S.GRID)
    shape = grid.shape
    frames = sorted(frames, key=lambda f: f['lead_min'])
    rid = store.run_id(PRODUCT, init)
    uk = uk_run.fetch(init, grid, sorted({k for f in frames for k in f['stats']} | {'p_initiation', 'precip_accum', *DAY_MAX, *DAY_MIN})) if frames else None
    laid = 0
    if uk:
        with cf.ThreadPoolExecutor(4) as ex:
            laid = sum(ex.map(lambda f: lay_in_uk(uk, d, f, shape), frames))
        log(f'europe: the UK run laid into {laid} of {len(frames)} times, {time.time() - t0:.0f} s')

    def as_uk(name, a, **when):
        """`a` with the UK run's own map of that name in it, where there is one."""
        b = uk.lay(np.asarray(a, np.float32), name, **when) if uk else None
        return a if b is None else b
    prev, acc = None, np.zeros(shape, np.float32)
    for f in frames:
        at, vt = d / 'frames' / str(f['lead_min']), datetime.fromisoformat(f['valid'])
        p = _read(d, f['lead_min'], 'p_thunder', shape).astype(np.float32)
        new = np.clip(p - (prev if prev is not None else p), 0, 1)
        prev = p
        rain = _read(d, f['lead_min'], 'precip', shape)
        if f['lead_min'] > 0:
            acc = acc + np.clip(np.nan_to_num(rain), 0, None) * STEP_H
        for name, a in (('p_initiation', new), ('precip_accum', S.blank(acc))):
            a = store.quantise(name, as_uk(name, a, vt=vt) if uk and uk.whole_days else a)             # a run that began earlier counts its rain from then
            _write(at / f'{name}.bin', a)
            f['stats'][name] = _stats(np.asarray(a, np.float32))
            AR.note(f, name, a, AR.masks(S.GRID))
    fields = {}
    for f in frames:
        for k, s in f['stats'].items():
            fields.setdefault(k, s['dtype'])
    land = {k: store.quantise(k, a) for k, a in S.ground_maps().items()}                 # the same at every time: kept once, and with every day
    for f in frames:
        f['env_lead'] = frames[0]['lead_min']
    for k, a in (land.items() if frames else ()):
        _write(d / 'frames' / str(frames[0]['lead_min']) / f'{k}.bin', a)
        fields[k] = 'float16'
    days, notes, peak = {}, [], {}
    hours = CH.day_hours([datetime.fromisoformat(f['valid']) for f in frames], init)
    spec = (N3.combine_spec() or {}).get('day')            # found over the UK, and it holds for the continent (fit3/europe_fit.py day)
    for f in frames:
        days.setdefault(datetime.fromisoformat(f['valid']).astimezone(LONDON).date().isoformat(), []).append(f['lead_min'])
    for day, mins in sorted(days.items()):
        got, st, by = [], {}, {}

        def keep(name, a, uk_day=day):
            a = as_uk(name, a, day=uk_day) if a.dtype != np.int8 else a
            _write(d / 'days' / uk_day / f'{name}.bin', a)
            got.append(name)
            st[name] = {k: v for k, v in _stats(a).items() if k in ('min', 'max')}
            AR.note(by, name, a, AR.masks(S.GRID))
            if name in PEAKS:
                peak[name] = np.fmax(peak.get(name, np.float32(np.nan)), a)
            return a
        top = None
        chances = CH.whole_day(lambda i, k: None if (a := _read(d, frames[i]['lead_min'], k, shape)) is None else a.astype(np.float32),
                               hours.get(datetime.fromisoformat(day).date(), {}), spec)
        for name, a in chances.items():
            a = keep(name, store.quantise(name, a))
            top = a if name == 'p_thunder' else top
        for name in DAY_MAX + DAY_MIN:
            arrs = [a.astype(np.float32) for m in mins if (a := _read(d, m, name, shape)) is not None]
            if not arrs:
                continue
            with warnings.catch_warnings():
                warnings.simplefilter('ignore', RuntimeWarning)
                a = (np.nanmin if name in DAY_MIN else np.nanmax)(np.stack(arrs), 0)
            keep(name, a)
        rain = [np.clip(np.nan_to_num(a), 0, None) for m in mins if (a := _read(d, m, 'precip', shape)) is not None]
        if rain:
            keep('precip_accum', S.blank(np.sum(rain, 0, np.float32) * STEP_H))
        bits = [b for m in mins if (b := _read(d, m, 'ingredients', shape)) is not None]
        if bits:                                          # the time of the day with the most of them together
            n = np.stack([sum((b >> i) & 1 for i in range(4)) for b in bits])
            keep('ingredients', np.take_along_axis(np.stack(bits), n.argmax(0)[None], 0)[0])
        for k, a in land.items():
            keep(k, a)
        us = _read(d, mins[0], 'p_usual', shape)
        if us is not None and top is not None:
            keep('x_usual', store.quantise('x_usual', np.clip(top / np.maximum(us.astype(np.float32), 0.004), 0, 60)))
        notes.append({'date': day, 'label': datetime.fromisoformat(day).strftime('%A %d %B'), 'lead_min': mins, 'fields': got, 'stats': st,
                      'dtypes': {'ingredients': 'int8'}, **by,
                      'complete': len(mins) >= 24 // STEP_H - 1})
    for k, a in peak.items():
        _write(d / 'summary' / f'max_{k}.bin', a)
    c = IX.spec()
    man = {
        'name': NAME, 'engine': 'TCM NOVA Europe', 'engine_version': engine(), 'run_id': rid, 'product': PRODUCT, 'region': 'europe',
        'init_utc': init.isoformat(), 'init_local': init.astimezone(LONDON).strftime('%Y-%m-%d %H:%M %Z'), 'grid': grid.meta(), 'resolution_m': grid.dx,
        'horizon_h': horizon_h, 'step_h': STEP_H, 'sources': {k: {'label': MODELS[k]['label'], 'cycle_utc': (near or {}).get(k, r).isoformat(), 'kind': MODELS[k]['kind'],
                                                             **({'then_utc': r.isoformat()} if k in (near or {}) else {})} for k, r in runs.items()},
        'unavailable': {k: 'no run reached the end of this one' for k in DET + ENS if k not in runs}, 'errors': {k: v[:6] for k, v in errors.items()},
        'method': ('Every model is brought to one 10 km map, from the middle of the Atlantic to the Caspian Sea and from the Arctic to the Sahel. From each: 40 ingredients of a storm '
                   '(moisture, buoyancy, inhibition, cold cloud, wind shear, dry air aloft and more), 12 measures of where they meet (converging winds, fronts, hills lifting the '
                   'wind, warm and cold air on the move), the ground (height, roughness, land and sea, coast), the season (sun, time of day and year, the usual lightning of the '
                   'place) and what lies round about. Decision trees and two small networks that learned from five years of recorded lightning give each model\'s chance; the rain of '
                   'every ensemble member spreads it; ICON-EU\'s own lightning moves it up or down; it is set, by hours ahead, season and place, against the strikes that were '
                   'recorded; and the first two maps also use the strikes of the three hours before the run.'
                   + (' Over the UK and Ireland every map the UK run has too is the UK run\'s own, so a place reads the same on both.' if laid else '')),
        'uk': uk.note(laid) if uk and laid else None,
        'chance': {'km': CH.KM, 'near_km': CH.NEAR_KM, 'minutes': CH.MINUTES, 'means': CH.MEANS, 'day': spec},
        'nightly': NF.note('europe'), 'calibration': c.get('cal_note') or 'uncalibrated', 'checked': c.get('checked'), 'frames': frames, 'fields': fields, 'days': notes,
        'peaks': {k: round(float(np.nanmax(a)), 3) for k, a in peak.items()}, 'runtime_s': round(time.time() - t0)}
    n = man['frames_expected'] = horizon_h // STEP_H + 1
    if not frames:
        man['status'] = 'failed'
        store._write_json(d / 'manifest.json', man)
        store.set_status(PRODUCT, state='failed', run_id=rid)
        return None
    status = 'published' if len(frames) >= n - 1 else 'degraded'
    if status == 'degraded':
        man['degraded_because'] = [f'{len(frames)} of {n} maps made']
    w = store.RunWriter.__new__(store.RunWriter)
    w.product, w.id, w.root, w.dir, w.final, w.manifest = PRODUCT, rid, store.DATA / PRODUCT, d, store.DATA / PRODUCT / rid, man
    path = w.publish(status)
    store.set_status(PRODUCT, state=status, run_id=rid, last_published=rid)
    store.prune(PRODUCT, keep=KEEP)
    return path


def run(init, leads=None, chunk=False, only=None):
    t0 = time.time()
    leads = leads or list(range(0, HORIZON_H + 1, STEP_H))
    rid = store.run_id(PRODUCT, init)
    if (store.DATA / PRODUCT / rid).exists():
        log(f'{rid} is out already')
        return None
    d = store.DATA / PRODUCT / f'{rid}.partial'
    if not chunk and d.exists():
        shutil.rmtree(d)
    d.mkdir(parents=True, exist_ok=True)
    store.set_status(PRODUCT, state='running', run_id=rid, init_utc=init.isoformat())
    frames, runs, errors, near = compute(init, leads, d, only)
    if chunk:
        iso = lambda m: {k: r.isoformat() for k, r in m.items()}                         # noqa: E731
        (d / f'chunk-{leads[0]}-{leads[-1]}.json').write_text(json.dumps({'frames': frames, 'runs': iso(runs), 'near': iso(near), 'errors': errors}, default=str))
        return d
    return finish(init, d, frames, runs, errors, t0, horizon_h=max(leads), near=near)


def assemble(init):
    d = store.DATA / PRODUCT / f'{store.run_id(PRODUCT, init)}.partial'
    frames, runs, errors, near = [], {}, {}, {}
    for c in sorted(d.glob('chunk-*.json')):
        j = json.loads(c.read_text())
        frames += j['frames']
        runs.update({k: datetime.fromisoformat(v) for k, v in j['runs'].items()})
        near.update({k: datetime.fromisoformat(v) for k, v in j.get('near', {}).items()})
        for k, v in j['errors'].items():
            errors.setdefault(k, []).extend(v)
        c.unlink()
    return finish(init, d, frames, runs, errors, time.time(), near=near)


def _leads(s):
    if '-' in s and ',' not in s:
        a, b = (int(x) for x in s.split('-'))
        return list(range(a, b + 1, STEP_H))
    return sorted(int(x) for x in s.split(','))


if __name__ == '__main__':
    warnings.filterwarnings('ignore', category=RuntimeWarning)
    ap = argparse.ArgumentParser()
    ap.add_argument('--init')
    ap.add_argument('--leads')
    ap.add_argument('--chunk', action='store_true')
    ap.add_argument('--assemble', action='store_true')
    ap.add_argument('--only', help='these models alone (for tests)')
    a = ap.parse_args()
    from ..cloud import fetch_numbers
    from ..main_run import cycle_init
    fetch_numbers()
    start = datetime.fromisoformat(a.init).astimezone(timezone.utc) if a.init else cycle_init()
    if a.assemble:
        print(assemble(start))
    else:
        print(run(start, _leads(a.leads) if a.leads else None, a.chunk, a.only.split(',') if a.only else None))
        if a.chunk:
            leave()
