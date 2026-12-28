"""One MWUK FROST run for one map.

    python -m frost.run --region uk|eu --cycle 2026122212 [--out DIR] [--sources ukv,ifs,...] [--horizon 240] [--members N] [--workers 4]

Phase 1, every model in a process of its own (ecCodes is not thread-safe). A model is a chain: its newest run as far as that goes,
then its newest long run, with the same members, so that snow lying at the seam goes on lying. Step by step, the next one fetched
while this one is worked, each member's rain, temperature and own share of snow go through frost.physics, which carries the snow on
the ground of every voice from period to period. What fell, what settled, what settled in the last 24 hours and what lies are kept
as bytes, a file for every model and period. The models have a time limit together (PATIENCE_S): one whose server is slow counts as
far as it has been read by then.

Phase 2, the blend (frost.blend), period by period over all the models. The amount expected is the sum of its periods, so a total
never jumps when a model's run ends, and a day's total is the sum of its hours.

Everything the run says goes into log.txt, which is published with it.
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import json
import math
import os
import pickle
import shutil
import sys
import time
import traceback
import zlib
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np

from .config import CHANCE_CM, COPIES, DATA, ENGINE, GRIDS, HORIZON_H, LAGGED, LEADS, LONG, SOURCES

LOG = []
#: How long the models of a run may take (s), from the first one's start: they need 11 minutes in the UK's run and up to 20 in Europe's.
#: The German server, the only one with that country's three models, now and then gives its files at a fifth of its speed: in three of 22
#: runs of 25 to 28 December 2026 everything else was ready and waited an hour for them. When the time is up a model ends with the step it
#: has reached, as one does whose run is shorter. One that begins late has LEAST_S all the same.
PATIENCE_S, LEAST_S = 26 * 60, 5 * 60


def log(*a):
    line = ' '.join(str(x) for x in (time.strftime('%H:%M:%S'),) + a)
    LOG.append(line)
    print(line, flush=True)


def tag_of(t):
    return f'{t:%Y%m%dT%H%M}Z'


# ── which runs of each model ────────────────────────────────────────────────────────────────────
def plan(cycle, cells, keys, horizon):
    from .sources import READERS
    jobs = []

    def ready(src, run, lag):
        """How far ahead of the cycle this run reaches, if all of it is there."""
        try:
            sched = src.schedule(run)
            reach = min(max(sched), horizon + lag)
            return max(sched) - lag if reach > lag and src.available(run, reach) else None
        except Exception as e:                          # noqa: BLE001
            log(f'{src.key} {run:%d %HZ}: {type(e).__name__}: {e}')
            return None

    for key in keys:
        src = READERS[key](cells)
        if key in LAGGED:                               # several runs, each on its own
            got = 0
            for back in range(0, 13, src.every):
                run = cycle - timedelta(hours=back)
                if got < len(LAGGED[key]) and ready(src, run, back):
                    jobs.append({'name': f'{key}_{got}', 'key': key, 'turn': len(jobs), 'runs': [{'run': run.isoformat(), 'lag': back}]})
                    got += 1
            continue
        chain, reach = [], 0
        for run in src.runs_before(cycle, 18):
            lag = int((cycle - run).total_seconds() // 3600)
            r = ready(src, run, lag)
            if r:
                chain, reach = [{'run': run.isoformat(), 'lag': lag}], r
                break
        if key in LONG and reach < horizon:
            for back in range(1, 25):
                run = cycle - timedelta(hours=back)
                if run.hour in LONG[key] and max(src.schedule(run)) - back > reach and ready(src, run, back):
                    chain.append({'run': run.isoformat(), 'lag': back})
                    break
        if chain:
            jobs.append({'name': key, 'key': key, 'turn': len(jobs), 'runs': chain})
        if hasattr(src, 'close'):
            src.close()
    return jobs


# ── phase 1: one model's chain ──────────────────────────────────────────────────────────────────
def put(path, **arrays):
    """Arrays into one file, lightly compressed (most bytes are 0)."""
    tmp = path.with_suffix('.part')
    with open(tmp, 'wb') as f:
        pickle.dump({k: (a.dtype.str, a.shape, zlib.compress(np.ascontiguousarray(a), 1)) if isinstance(a, np.ndarray) else a
                     for k, a in arrays.items()}, f, protocol=5)
    tmp.replace(path)


def take(path):
    with open(path, 'rb') as f:
        d = pickle.load(f)
    return {k: np.frombuffer(zlib.decompress(v[2]), v[0]).reshape(v[1]) if isinstance(v, tuple) else v for k, v in d.items()}


class Steps:
    """One run of a model read in the order of its steps, the next one fetched ahead. `state(h)` is what it says h hours after it
    began, between two of its steps where need be. A step that cannot be read is passed over; a gap of more than twelve hours ends
    the run, as if it stopped there. So does a step that is not in by `until` (`late`)."""

    def __init__(self, src, run, lo, hi, note, until=None):
        every = sorted(src.schedule(run))
        first = max([s for s in every if s <= lo] or every[:1])
        self.src, self.run, self.note, self.until, self.late = src, run, note, until, False
        self.steps = [s for s in every if first <= s <= hi + 6]
        self.ex = cf.ThreadPoolExecutor(1)
        self.it, self.a, self.b = self._stream(), None, None

    def _stream(self):
        ahead = getattr(self.src, 'ahead', None)
        if ahead:
            ahead(self.run, self.steps[:6])
        fut = self.ex.submit(self.src.fetch, self.run, self.steps[0]) if self.steps else None
        for i, s in enumerate(self.steps):
            cf.wait([fut], None if self.until is None else max(1.0, self.until - time.time()))
            if not fut.done():
                self.late = True
                self.note(f'T+{s}: not in when the time was up')
                return
            try:
                data = fut.result()
                if data is None:
                    self.note(f'T+{s}: not complete')
            except Exception as e:                      # noqa: BLE001
                self.note(f'T+{s}: {type(e).__name__}: {str(e)[:200]}')
                data = None
            if ahead:
                ahead(self.run, self.steps[i + 1:i + 7])
            if i + 1 < len(self.steps):
                fut = self.ex.submit(self.src.fetch, self.run, self.steps[i + 1])
            if data is not None:
                yield s, data

    def state(self, h):
        while self.b is None or self.b[0] < h:
            self.a = self.b
            try:
                self.b = next(self.it)
            except StopIteration:
                return None
        if self.b[0] == h:
            return self.b[1]
        if self.a is None or self.b[0] - self.a[0] > 12:
            return None
        f = np.float32((h - self.a[0]) / (self.b[0] - self.a[0]))
        out = {}
        for k in ('tp', 'sf', 't2', 'td2', 't850', 'ws'):
            va, vb = self.a[1].get(k), self.b[1].get(k)
            out[k] = None if va is None or vb is None else va + (vb - va) * f
        out['fs'] = self.b[1].get('fs')
        return out

    def close(self):
        self.ex.shutdown(wait=False, cancel_futures=True)


def chain_job(job, region, cycle_iso, leads, work, max_members=None, until=None):
    """Every period of one model, all its voices, or as many as are in by `until`."""
    from . import physics as F
    from .grid import Cells
    from .sources import READERS
    t0, notes, late = time.time(), [], False
    if until is not None:
        until = max(until, t0 + LEAST_S)

    def note(msg):
        if len(notes) < 60:
            notes.append(f"{job['name']} {msg}")
    cells = Cells(region)
    cycle = datetime.fromisoformat(cycle_iso)
    src = READERS[job['key']](cells)
    M = src.limit = src.members if not max_members else min(src.members, max_members)
    copies = COPIES[region] if src.members == 1 else 1
    V, n = M * copies, cells.n
    u, light, warmth = F.voices(M, copies, job['turn'])
    cs, cr = F.rule(src.cfg['rule'])
    ukv = src.cfg['rule'] == 'ukv'
    d = np.load(Path(work) / 'start.npz')
    D, W, tg = np.repeat(d['D'][None], V, 0), np.repeat(d['W'][None], V, 0), d['tg'].copy()
    ring = []                                           # the last day's (lead, settled bytes)
    out = Path(work) / job['name']
    out.mkdir(parents=True, exist_ok=True)
    blank = np.full((M, n), np.nan, np.float32)
    f32 = lambda a: blank if a is None else np.ascontiguousarray(a[:M], np.float32)               # noqa: E731
    k, R, s0, L0, have = 0, None, None, 0, []
    for L in leads:
        s1 = None
        while k < len(job['runs']):
            run, lag = datetime.fromisoformat(job['runs'][k]['run']), job['runs'][k]['lag']
            if R is None:
                zc = np.ascontiguousarray(src.ground(run), np.float32)
                R = Steps(src, run, L0 + lag, max(leads) + lag, note, until)
                s0 = R.state(L0 + lag)
                if s0 is None:
                    note(f'{run:%d %HZ}: nothing at T+{L0 + lag}')
            s1 = R.state(L + lag) if s0 is not None else None
            if s1 is not None:
                break
            late = R.late
            R.close()
            R, s0, k = None, None, len(job['runs']) if late else k + 1
        if s1 is None:
            break
        hours = L - L0
        p = np.maximum(f32(s1['tp']) - f32(s0['tp']), 0)
        with np.errstate(invalid='ignore', divide='ignore'):
            if s1.get('sf') is not None and s0.get('sf') is not None:
                own = np.where(p >= 0.05, np.clip((f32(s1['sf']) - f32(s0['sf'])) / p, 0, 1), np.nan).astype(np.float32)
            elif s1.get('fs') is not None:
                a, b = f32(s0.get('fs')), f32(s1['fs'])
                own = np.where(np.isfinite(a) & np.isfinite(b), 0.5 * (a + b), np.where(np.isfinite(b), b, a)).astype(np.float32)
            else:
                own = blank
        mid = lambda q: f32(s1[q]) if s0.get(q) is None else blank if s1.get(q) is None else 0.5 * (f32(s0[q]) + f32(s1[q]))     # noqa: E731
        t2 = mid('t2')
        td2 = mid('td2') if s1.get('td2') is not None else t2 - 1.0
        sun = F.sun_height(cells.lat, cells.lon, cycle + timedelta(hours=L), hours)
        fresh, settled, lying = (np.zeros((V, n), np.uint8) for _ in range(3))
        sums = np.zeros((len(F.SUMS), n), np.float32)
        q, full = np.zeros(n, np.float32), np.zeros(n, np.float32)
        F.step(p, own, t2, td2, mid('t850'), cells.z, zc, cells.sea, cells.isles, cs, cr, ukv, float(hours), sun, u, light, warmth, copies,
               CHANCE_CM, D, W, tg, fresh, settled, lying, sums, q, full, F.GROUND_ARRAY, F.ICE)
        tg = np.where(np.isfinite(sums[4]), tg + (sums[4] - tg) * np.float32(1 - math.exp(-hours / 24.0 / F.SOIL_DAYS)), tg)
        ring = [r for r in ring if r[0] > L - 24] + [(L, settled)]
        more = {}
        vt = cycle + timedelta(hours=L)
        if vt.hour == 0 or L == leads[-1]:              # the day's own total, where it is not simply the last 24 hours
            since = max(0, L - (24 if vt.hour == 0 else vt.hour))
            if since != max(0, L - 24):
                more['day'] = F.add_up([a for h, a in ring if h > since])
        if src.members == 1:
            more.update(q=q.astype(np.float16), full=np.minimum(full, 60000).astype(np.float16))
            if s1.get('ws') is not None:
                more['wind'] = mid('ws')[0].astype(np.float16)
        put(out / f'{L}.z', lag=lag, fresh=fresh, settled=settled, s24=F.add_up([a for _, a in ring]), lying=lying,
            sums=np.concatenate([sums, tg[None]]).astype(np.float16), **more)
        have.append(L)
        s0, L0 = s1, L
    if R is not None:
        R.close()
    if hasattr(src, 'close'):
        src.close()
    notes += [f"{job['name']} {e}" for e in src.errors][:40]
    print(f"{time.strftime('%H:%M:%S')} {job['name']}: {M} member(s) to T+{have[-1] if have else 0}, {time.time() - t0:.0f} s", flush=True)
    return {**job, 'members': M, 'copies': copies, 'have': have, 'notes': notes, 'seconds': round(time.time() - t0), 'late': late}


def finish(ex, late):
    """The models' processes end. One that has left a model at its time limit still has that model's files coming in, and would see the
    whole step through: it is stopped."""
    procs = list((ex._processes or {}).values())
    ex.shutdown(wait=not late, cancel_futures=True)
    if late:
        t = time.time() + 15
        for p in procs:
            p.join(max(0.1, t - time.time()))
            if p.is_alive():
                p.terminate()


# ── the run ─────────────────────────────────────────────────────────────────────────────────────
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--region', default='uk', choices=list(GRIDS))
    ap.add_argument('--cycle', required=True, help='YYYYmmddHH, a 00/06/12/18Z cycle')
    ap.add_argument('--out', default=None)
    ap.add_argument('--sources', default=','.join(SOURCES))
    ap.add_argument('--horizon', type=int, default=HORIZON_H)
    ap.add_argument('--members', type=int, default=None, help='cap each ensemble (testing)')
    ap.add_argument('--workers', type=int, default=min(4, os.cpu_count() or 2))
    ap.add_argument('--patience', type=float, default=PATIENCE_S, help='how long the models may take together (s)')
    ap.add_argument('--keep', action='store_true', help="keep the models' own files (testing)")
    a = ap.parse_args()
    from . import sources
    from .blend import blend_all
    from .grid import Cells
    t0 = time.time()
    cycle = datetime.strptime(a.cycle, '%Y%m%d%H').replace(tzinfo=timezone.utc)
    leads = [L for L in LEADS if L <= a.horizon]
    base = (Path(a.out) if a.out else DATA / 'runs') / a.region
    out, work = base / tag_of(cycle), base / f'_work_{tag_of(cycle)}'
    shutil.rmtree(out, ignore_errors=True)
    shutil.rmtree(work, ignore_errors=True)
    out.mkdir(parents=True, exist_ok=True)
    work.mkdir(parents=True, exist_ok=True)
    cells = Cells(a.region)
    D, W, tg, began = sources.start(cells, cycle, log)
    np.savez(work / 'start.npz', D=D, W=W, tg=tg)
    jobs = plan(cycle, cells, [k for k in a.sources.split(',') if k in SOURCES], a.horizon)
    log(f'{ENGINE} {a.region}, cycle {cycle:%d %b %HZ}, snow lying on {100 * (D >= 1).mean():.0f}% of the land (from {", ".join(began) or "nothing"}): '
        + ', '.join(j['name'] + ' ' + ' then '.join(f"{datetime.fromisoformat(r['run']):%d %HZ}" for r in j['runs']) for j in jobs))
    done, failed = [], []
    ex = cf.ProcessPoolExecutor(a.workers)
    order = sorted(jobs, key=lambda j: -SOURCES[j['key']].get('cost', 1 if SOURCES[j['key']]['kind'] == 'det' else 5))
    futs = {ex.submit(chain_job, j, a.region, cycle.isoformat(), leads, str(work), a.members, time.time() + a.patience): j for j in order}
    for f in cf.as_completed(futs):
        try:
            d = f.result()
            for line in d['notes']:
                log('  ' + line)
            (done if d['have'] else failed).append(d)
            log(f"{d['name']}: {d['members']} x {d['copies']} voices, {len(d['have'])}/{len(leads)} periods, {d['seconds']} s"
                + (', left at that: its server is too slow' if d['late'] else ''))
        except Exception:                               # noqa: BLE001
            tb = traceback.format_exc()
            log(f"{futs[f]['name']} failed:\n{tb}")
            failed.append({'name': futs[f]['name'], 'error': tb[-600:]})
    finish(ex, any(d.get('late') for d in done + failed))
    if not done:
        log('no model could be read')
        (out / 'log.txt').write_text('\n'.join(LOG), encoding='utf-8')
        sys.exit(2)
    t1 = time.time()
    done.sort(key=lambda d: (list(SOURCES).index(d['key']), d['name']))
    days, fields = blend_all(cells, cycle, done, leads, work, out, log)
    manifest = {
        'engine': ENGINE, 'model': 'frost', 'region': a.region, 'grid': GRIDS[a.region], 'run': cycle.isoformat(),
        'created': datetime.now(timezone.utc).isoformat(), 'leads': leads,
        'valid': [(cycle + timedelta(hours=L)).isoformat() for L in leads], 'fields': fields, 'days': days, 'began': began,
        'sources': [{'name': d['name'], 'key': d['key'], 'label': SOURCES[d['key']]['label'], 'run': d['runs'][0]['run'], 'lag_h': d['runs'][0]['lag'],
                     'then': [r['run'] for r in d['runs'][1:]], 'members': d['members'], 'periods': len(d['have']), 'to': d['have'][-1],
                     'problems': len(d['notes']), 'seconds': d['seconds'], **({'late': True} if d['late'] else {})} for d in done],
        'failed': [{'name': d['name'], 'error': d.get('error', '; '.join(d.get('notes', []))[-600:])} for d in failed],
        'members': int(sum(d['members'] for d in done)),
        'seconds': {'members': round(t1 - t0), 'blend': round(time.time() - t1)},
    }
    (out / 'manifest.json').write_text(json.dumps(manifest, indent=1), encoding='utf-8')
    if not a.keep:
        shutil.rmtree(work, ignore_errors=True)
    log(f"done: {manifest['members']} runs and members from {len(done)} chains, {len(days)} days, {time.time() - t0:.0f} s -> {out}")
    (out / 'log.txt').write_text('\n'.join(LOG), encoding='utf-8')


if __name__ == '__main__':
    main()
