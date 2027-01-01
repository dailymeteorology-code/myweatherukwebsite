"""Make every frame of one variable for one model run.

    python -m mdata.job ukv 2026-10-19T15:00Z precip_total

Downloads run in parallel; frames are written in step order as they are ready (running
totals and rate differences need the previous step). Frames already on disk are kept, so
an interrupted job resumes. Progress is in status.json next to the frames.
"""
from __future__ import annotations

import concurrent.futures as cf
import os
import logging
import sys
import time
import traceback
import warnings
from datetime import timedelta

import numpy as np

from .common import FRAMES, write_frame, write_json, DATA
from .lying import BY_FALL, BY_WATER
from .models import ACCUM, ALIASES, BUCKET_CHAIN, DIFFERENCED, MODELS, RATE_DIFF, SNOW_CHAIN, STEP_VARS, VARIABLES, _utc


LANE = os.environ.get('MDATA_LANE', 'user')          # mdata/worker.py sets it for each job it is given
BUSY = DATA / '.user-busy'
# A job run by a worker that stays running (mdata/worker.py, 17 Nov 2026) can be asked to stop between steps,
# when someone needs the worker for the layer they are looking at; the frames made so far are kept, and the
# job carries on from them when it is asked for again.
CANCEL = __import__('threading').Event()


class Cancelled(Exception):
    """The worker was asked for someone else's layer: this job stops before its next step."""


class _Pool(cf.ThreadPoolExecutor):
    """A job's downloads, many in flight. Asked to stop, it does not wait for the ones under way: their results
    are never used (a step is saved only by the job itself), and they finish on their own a moment later."""

    def __exit__(self, *exc):
        self.shutdown(wait=not CANCEL.is_set(), cancel_futures=True)
        return False


def _in_order(ex, fn, items):
    """ex.map(fn, items), looking every half second whether the job has been asked to stop: a step's download
    can take several seconds, and someone may be waiting for this worker (17 Nov 2026: a stop took 15 s)."""
    futures = [ex.submit(fn, x) for x in items]
    for f in futures:
        while True:
            try:
                yield f.result(timeout=0.5)
                break
            except cf.TimeoutError:
                if CANCEL.is_set():
                    raise Cancelled('asked to stop') from None


def wait_turn():
    """A background job gives way: while someone is waiting for a layer (the server keeps .user-busy
    while any of theirs runs), its next download waits, a couple of minutes at most at a time."""
    if LANE == 'user':
        return
    t0 = time.time()
    while time.time() - t0 < 120 and BUSY.exists() and not CANCEL.is_set():
        time.sleep(0.5)


def run_dir(model, run, var):
    return FRAMES / model / f'{run:%Y%m%dT%H%MZ}' / var


def made_now(model, var):
    """The number of the way a layer is made now, where it has one (mdata/mix.py MixModel.made), else None."""
    return (getattr(MODELS[model], 'made', None) or {}).get(var)


def covers(model, run, var, steps):
    """Is a source layer finished for every step wanted? 'complete' alone is not enough: a layer made before
    its run grew (a run still arriving, or a model listed further ahead, as GFS and ECMWF were on 16 Nov 2026)
    is complete for its old steps only, and a layer made from it would be marked complete with the new steps
    missing, for good. Making the source again only fetches the steps it lacks. Nor is a layer made another way
    than now (made_now)."""
    import json
    try:
        st = json.loads((run_dir(model, run, var) / 'status.json').read_text())
    except Exception:
        return False
    return st.get('state') == 'complete' and set(steps) <= set(st.get('steps') or []) and st.get('made') == made_now(model, var)


def steps_for(model, run):
    import json
    try:
        cat = json.loads((DATA / 'catalog.json').read_text())
        for m in cat['models']:
            if m['id'] == model:
                for r in m['runs']:
                    if _utc(r['run']) == run:
                        return r['steps']
    except Exception:
        pass
    M = MODELS[model]
    return M.steps(run) if hasattr(M, 'steps') else M.schedule(run)


def _derivation(model, var):
    """(how a field is made from other variables' frames, which those are): mdata/derived.py."""
    from functools import partial
    from .common import DX
    from .derived import precip_type, ptype_inputs, snow_cond_inputs, snow_conditions, weather_type, wx_inputs
    has = MODELS[model].variables
    return ((precip_type, ptype_inputs(has)) if var == 'ptype'
            else (partial(snow_conditions, cell_km=DX / 1000.0), snow_cond_inputs(has)) if var == 'snow_cond'
            else (weather_type, wx_inputs(has)))


def derived_at(model, run, var, h):
    """Such a field at T+h, from those frames as they are; FileNotFoundError where one it cannot do without is not there."""
    from .common import read_frame
    make, deps = _derivation(model, var)
    f = {}
    for v in deps:
        p = run_dir(model, run, v) / f'{h}.bin'
        if p.exists():
            f[v] = read_frame(p)[0]
    if ('precip_rate' not in f and ('tcc' not in f or var in ('ptype', 'snow_cond'))) or (var == 'snow_cond' and 't2' not in f):
        raise FileNotFoundError(f'{model} {var} has nothing to be made from at T+{h}')
    f.setdefault('precip_rate', np.zeros_like(next(iter(f.values()))))
    return make(f)


def derived(model, run_s, var, steps, d, status):
    """A field made from other variables' frames (mdata/derived.py): make those first (any
    already complete are reused), then combine them step by step."""
    run = _utc(run_s)
    deps = _derivation(model, var)[1]
    for v in deps:
        if not covers(model, run, v, steps):
            main(model, run_s, v)
    for h in steps:
        if (d / f'{h}.bin').exists():
            status['done'].append(h)
            continue
        try:
            a = derived_at(model, run, var, h)
        except FileNotFoundError:
            status['missing'].append(h)
            continue
        vt = run + timedelta(hours=h)
        write_frame(d / f'{h}.bin', a, VARIABLES[var],
                    {'model': model, 'run': run.isoformat(), 'var': var, 'step': h, 'valid': vt.isoformat()})
        status['done'].append(h)
        if time.time() - status.get('_saved', 0) >= 2.0:
            status['_saved'] = time.time()
            write_json(d / 'status.json', status)
    status.pop('_saved', None)


def recipe(model, run_s, var, steps, d, status, first=None):
    """A layer made from the model's other layers (mdata/recipes.py, 15 Nov 2026). Any input already
    complete is reused (a recipe made from recipes makes those in turn). An input h hours earlier
    needs that step in the run: without it, the step is left out.

    3 Dec 2026: the inputs that are not complete are made side by side, the step on screen first, and
    each frame is written as soon as all of its inputs are there, nearest the step on screen first. It
    used to make every step of every input before the first frame: over 90 s for a layer of three
    inputs on a run nobody had opened, when the page must show something within 10."""
    import concurrent.futures as cf2
    from .common import read_frame
    from .recipes import RECIPES, inputs_of
    run = _utc(run_s)
    ins, fn, _ = RECIPES[var]
    need = [v for v in dict.fromkeys(inputs_of(var)) if not covers(model, run, v, steps)]
    pool = cf2.ThreadPoolExecutor(3) if need else None           # three at once at most: each has its own downloads
    makers = [pool.submit(main, model, run_s, v, first) for v in need] if pool else []
    have = set(steps)
    try:
        at = int(first) if first is not None else None
    except (TypeError, ValueError):
        at = None
    left = sorted(steps, key=lambda h: (abs(h - at), h)) if at is not None else sorted(steps)

    def combine_ready(last=False):
        nonlocal left
        rest = []
        for h in left:
            if (d / f'{h}.bin').exists():
                status['done'].append(h)
                continue
            paths = []
            for i in ins:
                v, lag = (i, 0) if isinstance(i, str) else i
                paths.append(run_dir(model, run, v) / f'{h + lag}.bin' if (h + lag) in have else None)
            if any(p is None for p in paths) or (last and not all(p.exists() for p in paths)):
                status['missing'].append(h)                      # no such step in the run, or its input never came
                continue
            if not all(p.exists() for p in paths):
                rest.append(h)
                continue
            vt = run + timedelta(hours=h)
            args = [read_frame(p)[0] for p in paths]
            with np.errstate(all='ignore'):
                a = np.asarray(fn(*args, vt=vt) if getattr(fn, 'wants_time', False) else fn(*args), np.float32)   # an anomaly: its day's normal
            write_frame(d / f'{h}.bin', a, VARIABLES[var], {'model': model, 'run': run.isoformat(), 'var': var, 'step': h, 'valid': vt.isoformat(),
                                                            'recipe': list(inputs_of(var))})
            status['done'].append(h)
            if len(status['done']) == 1 or time.time() - status.get('_saved', 0) >= 2.0:
                status['_saved'] = time.time()
                write_json(d / 'status.json', status)
        left = rest

    while any(not m.done() for m in makers):
        combine_ready()
        time.sleep(0.5)
    if pool:
        pool.shutdown(wait=True)
    combine_ready(last=True)
    status.pop('_saved', None)


def peak(model, run_s, var, steps, d, status):
    """The strongest gust at each point from the start of the run to each step: a running maximum
    of the model's own gusts, so played through, the map fills in with the worst the run brings up
    to the moment on screen. From the past hour's maximum gust where the model gives it (UKV, Met
    Office Global: it catches the peaks between steps), the gust otherwise (ECMWF's is the maximum
    since the previous post-processing step, GFS's the gust at the step).

    The source is made first if it is not complete. Every frame is recomputed from the source's
    frames in order (a run still arriving gains steps), and only those not yet on disk are written.
    A step the source lacks is left out rather than drawn without it."""
    import json
    from .common import read_frame
    M = MODELS[model]
    run = _utc(run_s)
    src = 'gust_max' if 'gust_max' in M.variables else 'gust10'
    if not covers(model, run, src, steps):
        main(model, run_s, src)
    status['source'] = src
    best = None
    for h in sorted(steps):
        p = run_dir(model, run, src) / f'{h}.bin'
        if not p.exists():
            status['missing'].append(h)
            continue
        g = read_frame(p)[0]
        best = g if best is None else np.fmax(best, g)
        if (d / f'{h}.bin').exists():
            status['done'].append(h)
            continue
        vt = run + timedelta(hours=h)
        write_frame(d / f'{h}.bin', best, VARIABLES[var],
                    {'model': model, 'run': run.isoformat(), 'var': var, 'step': h, 'valid': vt.isoformat(), 'source': src})
        status['done'].append(h)
        write_json(d / 'status.json', status)


def fog_area(model, run_s, var, steps, d, status, first=None):
    """The visibility in the fog areas only (mdata/derived.py fog_visibility). Its two sources are
    made side by side if they are not complete (the step on screen first), and each frame is written
    as soon as both of its sources are there, so the map fills in step by step. A source that is
    complete but shorter than the run (a run reaches AWS step by step) is topped up first."""
    import json
    import threading
    from .common import read_frame
    from .derived import fog_inputs, fog_visibility
    run = _utc(run_s)
    deps = fog_inputs(MODELS[model].variables)
    makers = []
    for v in deps:
        try:
            st = json.loads((run_dir(model, run, v) / 'status.json').read_text())
            done = st.get('state') == 'complete' and len(st.get('steps', [])) >= len(steps)
        except Exception:
            done = False
        if not done:
            makers.append(threading.Thread(target=main, args=(model, run_s, v, first), daemon=True))
            makers[-1].start()
    status['source'] = deps
    left = sorted(steps, key=lambda s: (abs(s - int(first)), s)) if first is not None else sorted(steps)

    def combine_ready():
        nonlocal left
        rest = []
        for h in left:
            if (d / f'{h}.bin').exists():
                status['done'].append(h)
                continue
            paths = {v: run_dir(model, run, v) / f'{h}.bin' for v in deps}
            if not all(p.exists() for p in paths.values()):
                rest.append(h)
                continue
            vt = run + timedelta(hours=h)
            write_frame(d / f'{h}.bin', fog_visibility({v: read_frame(p)[0] for v, p in paths.items()}), VARIABLES[var],
                        {'model': model, 'run': run.isoformat(), 'var': var, 'step': h, 'valid': vt.isoformat()})
            status['done'].append(h)
            write_json(d / 'status.json', status)
        left = rest

    while any(t.is_alive() for t in makers):
        combine_ready()
        time.sleep(1.0)
    combine_ready()
    status['missing'].extend(left)


def lying_snow(model, run_s, var, steps, d, status, first=None):
    """The snow on the ground of a model that does not give its depth (snow_depth), and of every model the new snow that settles (snow_acc),
    mdata/lying.py: each step from the one before it. What it is made from is made alongside, and each step is written as soon as that
    is there, in order. A step without it is left out, and the next goes on from the last that had it."""
    import threading
    from . import lying
    from .common import NX, NY, STATIC, read_frame
    run, M = _utc(run_s), MODELS[model]
    deps = [ALIASES[var]] if var in ALIASES else ['snow_swe' if model in lying.BY_WATER else 'snow_total', 't2']
    makers = [threading.Thread(target=main, args=(model, run_s, v, first), daemon=True) for v in deps if not covers(model, run, v, steps)]
    for m in makers:
        m.start()
    status['source'] = deps
    land = None
    begun, fit = None, None
    if var == 'snow_depth' and hasattr(M, 'lying_from'):       # a run without a depth, going on from the run before it (mdata/ifs9.py)
        begun, fit = M.lying_from(run)
    if model in lying.BY_FALL or fit:
        try:
            land = np.load(STATIC / 'land_mask.npy') > 0
            land = land if land.shape == (NY, NX) else None
        except Exception:                          # none on a new machine yet: snow is then drawn on the sea as well
            pass
    settled, before = lying.Settled(), None        # before: (the step, its fields, the depth, its water)
    said = 0.0
    for h in sorted(steps):
        paths = [run_dir(model, run, v) / f'{h}.bin' for v in deps]
        while not all(p.exists() for p in paths) and any(m.is_alive() for m in makers):
            if CANCEL.is_set():
                raise Cancelled(f'{model} {run:%d %HZ} {var}')
            time.sleep(0.25)
        try:
            f = [read_frame(p)[0] for p in paths]
        except FileNotFoundError:
            status['missing'].append(h)
            continue
        if var in ALIASES:
            out = settled(f[0])
        else:
            hours = h - before[0] if before else h
            t = f[1] if before is None else (f[1] + before[1][1]) / 2
            if model in lying.BY_WATER:
                out, water = lying.by_water(before and before[2], before and before[1][0], f[0], t, hours), None
            else:
                zero = np.zeros_like(f[0])
                d0 = zero if begun is None else np.nan_to_num(begun)
                out, water = lying.by_fall(before[2] if before else d0, before[3] if before else d0 / (fit or {}).get('settled', 1), f[0] - (before[1][0] if before else 0), t, hours, land, fit)
            before = h, f, out, water
        if not (d / f'{h}.bin').exists():
            vt = run + timedelta(hours=h)
            write_frame(d / f'{h}.bin', out, VARIABLES[var],
                        {'model': model, 'run': run.isoformat(), 'var': var, 'step': h, 'valid': vt.isoformat(), 'source': deps})
        status['done'].append(h)
        if time.time() - said >= 2.0:
            said = time.time()
            write_json(d / 'status.json', status)
    for m in makers:
        m.join()


def _rate(var, raw, before, hours):
    """From two totals since the start, `hours` apart: mm -> mm/h; J/m2 -> W/m2."""
    return np.maximum(raw - before, 0) / hours if var in RATE_DIFF else (raw - before) / (hours * 3600.0)


def _rates_kept(d, steps):
    """Before a rate's job adds to its frames: one made from another step before it than it has now (an hour of the run came in after the one that follows
    it), or left blank because that step could not be read, goes, to be made again. Which step each came from is in the status it was made with."""
    import json
    try:
        st = json.loads((d / 'status.json').read_text())
    except Exception:
        st = {}
    old, lost = st.get('steps') or [], set(st.get('missing') or [])
    was, now = dict(zip(old, [None, *old])), dict(zip(steps, [None, *steps]))
    for s in steps:
        p = d / f'{s}.bin'
        if p.exists() and (s not in was or was[s] != now[s] or was[s] in lost):
            p.unlink(missing_ok=True)


def main(model, run_s, var, first=None, threads=None):
    logging.disable(logging.WARNING)
    warnings.filterwarnings('ignore')
    M = MODELS[model]
    run = _utc(run_s)
    enc = VARIABLES[var]
    steps = steps_for(model, run)
    d = run_dir(model, run, var)
    d.mkdir(parents=True, exist_ok=True)
    status = {'model': model, 'run': run.isoformat(), 'var': var, 'steps': steps, 'done': [], 'missing': [],
              'state': 'running', 'started': time.time()}
    if (model, var) in DIFFERENCED:
        _rates_kept(d, steps)
    made = made_now(model, var)
    if made is not None:                           # frames of this layer made another way: thrown away, and made again
        import json
        try:
            was = json.loads((d / 'status.json').read_text()).get('made')
        except Exception:
            was = None
        own = var == 'snow_depth' and model == 'ifs9' and run.hour % 12 == 0      # a depth of the model's own, which nothing has changed (mdata/lying.py)
        if was != made and not own:
            for p in d.glob('*.bin'):
                p.unlink(missing_ok=True)
        status['made'] = made
    write_json(d / 'status.json', status)
    if var in getattr(M, '_recipes', ()):          # a layer made from the model's other layers (mdata/recipes.py)
        recipe(model, run_s, var, steps, d, status, first)
        status['state'] = 'complete'
        status['seconds'] = round(time.time() - status['started'], 1)
        write_json(d / 'status.json', status)
        return
    if var in ALIASES or (var == 'snow_depth' and (model in BY_WATER | BY_FALL or (model == 'ifs9' and run.hour % 12))):       # the snow that lies and settles, step after step
        lying_snow(model, run_s, var, steps, d, status, first)
        status['state'] = 'complete'
        status['seconds'] = round(time.time() - status['started'], 1)
        write_json(d / 'status.json', status)
        return
    made_here = var == 'ptype' and model in ('ukv', 'mo_global', 'mix', 'mix_eu', 'ifs9')   # the Met Office models, the Mix and ECMWF's 9 km give rates, not a type
    own_wx = var == 'wx' and getattr(M, 'OWN_WX', False)                       # ICON-EU: from its own present weather
    mix_own = model in ('mix', 'mix_eu') and var == 'snow_cond'                 # the Mix blends its two models' own indices (mdata/mix.py)
    if (var in ('wx', 'gust_peak', 'fog_vis') and not own_wx) or (var == 'snow_cond' and not mix_own) or made_here:
        if var == 'fog_vis':
            fog_area(model, run_s, var, steps, d, status, first)
        else:
            (derived if var in ('wx', 'ptype', 'snow_cond') else peak)(model, run_s, var, steps, d, status)
        status['state'] = 'complete'
        status['seconds'] = round(time.time() - status['started'], 1)
        write_json(d / 'status.json', status)
        return
    accum = var in ACCUM and model in ('ukv', 'mo_global', 'mix', 'ifs9')
    diff = (model, var) in DIFFERENCED
    chain = (model, var) in SNOW_CHAIN
    buckets = (model, var) in BUCKET_CHAIN
    need_all = accum or diff or chain or buckets   # these need every raw step, even if frames exist
    prev = {s: (steps[i - 1] if i else None) for i, s in enumerate(steps)}
    # A rate is the difference from the step before it, so of the steps already made only the last one before a new one is read again (29 Dec 2026: for
    # two more hours of ICON-EU's run its rain was read from the first hour on, 15 s every time).
    there = {s for s in steps if (d / f'{s}.bin').exists()} if diff else set()
    for_next = {prev[s] for s in steps if s not in there}
    # a layer that ends before its run does (MWUK's fog): said at once, so that the page counts only the steps that will come, and
    # `never` of them, so that the site does not ask for them again as it does for steps that failed
    gone = set(M.never(run, var, steps)) if hasattr(M, 'never') else set()
    if gone:
        status['missing'], status['never'] = sorted(gone), len(gone)
        write_json(d / 'status.json', status)
    order = [s for s in steps if s not in gone]
    if first is not None and not need_all:          # the step on screen first, then outwards
        f = int(first)
        order.sort(key=lambda s: (abs(s - f), s))

    if hasattr(M, 'prepare'):                      # the MWUK Mix: its two models' frames first (mdata/mix.py)
        M.prepare(run, var, first)

    def fetch(h):
        if CANCEL.is_set():                        # asked to stop: the steps not yet begun are left for next time
            return h, CANCEL
        if (not need_all and (d / f'{h}.bin').exists()) or (h in there and h not in for_next):
            return h, 'have'
        wait_turn()
        if CANCEL.is_set():                        # asked to stop while it waited its turn
            return h, CANCEL
        try:
            return h, M.field(run, h, var, prev[h])
        except Exception as e:
            return h, e

    # What made a job slow was the drive, not AWS (12 Nov 2026: 114 of 156 s writing frames to the
    # busy external drive, 35 s rewriting the status after every step, 5 s waiting on downloads).
    # Frames now go to the drive from their own threads while the next steps download, and a step
    # is listed done only once its frame is written; the status is saved every couple of seconds.
    writes = cf.ThreadPoolExecutor(4)
    pending = []                                   # (write, step)
    saved = [0.0]

    def settle(block=False):
        for job in list(pending):
            if block or job[0].done():
                job[0].result()                    # a write that failed fails the job
                status['done'].append(job[1])
                pending.remove(job)

    def flush(force=False):
        settle(block=force)
        if force or time.time() - saved[0] >= 2.0:
            status['done'].sort()
            write_json(d / 'status.json', status)
            saved[0] = time.time()

    def save(h, arr, meta):
        pending.append((writes.submit(write_frame, d / f'{h}.bin', arr, enc, meta), h))
        flush(force=not status['done'])            # the first frame listed the moment it is written

    total, acc_h, last_raw, last_h = None, None, None, None
    base, base_h = None, None                      # a bucket chain: the total where the buckets last began again
    env_threads = int(os.environ.get('MDATA_THREADS', '16'))        # the server gives background jobs fewer
    threads = min(int(threads), env_threads) if threads else env_threads   # the Mix's many source layers at once: fewer each
    # the step on screen first, on its own, with the whole connection to itself: started together
    # with the rest, its download shared the link with fifteen others and the page waited 40 s
    head = [fetch(order[0])] if first is not None and not need_all and order else []
    if first is not None and diff and order:       # a rate's too, from the step before it: the page used to wait for every hour up to its own
        at = min(order, key=lambda s: abs(s - int(first)))
        if at not in there and prev[at] is not None:
            try:
                with cf.ThreadPoolExecutor(2) as two:
                    b, a = two.map(lambda s: M.field(run, s, var, prev[s]), (prev[at], at))
                vt = run + timedelta(hours=at)
                write_frame(d / f'{at}.bin', _rate(var, a, b, at - prev[at]), enc,
                            {'model': model, 'run': run.isoformat(), 'var': var, 'step': at, 'valid': vt.isoformat()})
                there.add(at)
                status['done'].append(at)
                write_json(d / 'status.json', status)
            except Exception:
                pass                               # made with the rest, then
    with _Pool(threads) as ex:                     # downloads are latency-bound: many in flight
        for h, a in __import__('itertools').chain(head, _in_order(ex, fetch, order[len(head):])):
            if a is CANCEL or CANCEL.is_set():     # status.json stays 'running': asked for again, it resumes
                raise Cancelled(f'{model} {run:%d %HZ} {var}')
            vt = run + timedelta(hours=h)
            meta = {'model': model, 'run': run.isoformat(), 'var': var, 'step': h, 'valid': vt.isoformat()}
            if isinstance(a, str) or (h in there and isinstance(a, Exception)):      # it is there (a rate's total that could not be read again is only the next one's loss)
                if h not in status['done']:
                    status['done'].append(h)
                last_raw, last_h = None, None
                continue
            if isinstance(a, Exception):
                status['missing'].append(h)        # not published at this step (a running total carries on)
                why = status.setdefault('why', {})
                if len(why) < 12:                  # what went wrong, for the first few (a step missing for good is otherwise silent)
                    why[str(h)] = f'{type(a).__name__}: {a}'[:240]
                if diff:
                    last_raw, last_h = None, None
                flush()
                continue
            if buckets:                            # 6-hour buckets (0-3, 0-6, 6-9 ...): the total where this one began, plus it
                if a['to'] == 0:
                    base, base_h = np.zeros_like(a['bucket']), 0
                    save(h, base, meta)
                    continue
                if base is None or a['from'] != base_h:
                    status['missing'].append(h)    # a bucket missing before this one: the total cannot join up
                    flush()
                    continue
                total = base + a['bucket']
                if a['to'] % 6 == 0:
                    base, base_h = total, a['to']
                save(h, total, meta)
                continue
            if chain:                              # snowfall: each step's new precipitation times its frozen share
                apcp, frac = a['apcp'], a['frac']
                total = (total if total is not None else np.zeros_like(apcp)) + \
                    np.maximum(apcp - (last_raw if last_raw is not None else 0.0), 0) * frac
                last_raw = apcp
                save(h, total, meta)
                continue
            cov = None
            if isinstance(a, tuple):
                a, cov = a
            out = a
            if accum:
                if h == steps[0]:
                    total, acc_h = a, h
                elif total is not None and h - acc_h == cov:
                    total, acc_h = total + a, h
                else:                              # the accumulation does not join up: no frame here
                    status['missing'].append(h)
                    continue
                out = M.total(run, h, total) if model == 'mix' and var == 'precip_total' else total          # with the weather radar's part (mdata/mix.py)
            elif cov not in (None, 0, 1) and var not in STEP_VARS:
                status['missing'].append(h)        # a 'past hour' field that is really 3-hourly
                continue
            if diff:
                raw, before, since = a, last_raw, last_h
                last_raw, last_h = raw, h
                if h in there:                     # made already: read for the next one
                    if h not in status['done']:
                        status['done'].append(h)
                    continue
                if before is not None:
                    out = _rate(var, raw, before, h - since)
                elif h != steps[0]:                # the step before did not come: this one is made when it has, not kept blank
                    status['missing'].append(h)
                    status.setdefault('why', {}).setdefault(str(h), 'the step before it is not there')
                    flush()
                    continue
                else:
                    out = np.full_like(raw, np.nan) if h else np.zeros_like(raw)
            save(h, out, meta)
    flush(force=True)
    writes.shutdown()
    status['state'] = 'complete'
    status['seconds'] = round(time.time() - status['started'], 1)
    write_json(d / 'status.json', status)
    print(f'{model} {run:%d %HZ} {var}: {len(status["done"])} frames, {len(status["missing"])} missing, {status["seconds"]} s')


if __name__ == '__main__':
    try:
        main(*sys.argv[1:5])
    except Exception:
        traceback.print_exc()
        sys.exit(1)
