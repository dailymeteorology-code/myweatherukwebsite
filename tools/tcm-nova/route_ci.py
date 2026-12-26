"""What is due now? Run by the GitHub 'route' job every 10 minutes (stdlib only).

GitHub drops or delays a large share of scheduled triggers (on 19 Oct 2026 only 13 of
~30 fired), so jobs are NOT keyed to which cron fired. Every trigger asks the published
state instead -- the latest run in each release and any run already in progress -- and
starts whatever is missing. A dropped trigger is then simply caught by the next one.

Writes GitHub step outputs: main, main_init, main_chunks, main_publisher, europe, europe_init, europe_chunks,
hourly, hourly_init, hyper, hyper_init, ukv_env, ukv_env_cycle, ukv_env_chunks. And, for the site's Run status (server/runClock.js),
when it asked and what it started: starts.json in the release nova-state.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import urllib.request
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

REPO = os.environ.get('GITHUB_REPOSITORY', 'dailymeteorology-code/myweatherukwebsite')
LONDON = ZoneInfo('Europe/London')
MAIN_CYCLES = (3, 9, 15, 21)                 # UK wall clock
#: Bump when the Main Run engine changes: the current cycle is then re-run with it.
MAIN_ENGINE = 'nova-v5-3.3'          # 3.3 (23 Dec 2026, evening): lightning that is over is no forecast (nova/seen.py), a day's hazards never below an hour's. 3.2: a chance is that of lightning within 40 km, in three hours or in the day (nova/chance.py), fitted
                                     # to both networks, with the strikes already seen in the first two maps. 3.1: the German models back, nova/dangers.py
#: The same for the UKV half of Hyper-Short (hyper/v5env.py): the current cycle's files are then made again.
UKV_ENV_ENGINE = 'nova3.2'           # 3.2: hail, gusts and the rest of a storm's dangers by nova/dangers.py
#: The same for TCM NOVA Europe (nova/europe/).
EUROPE_ENGINE = 'nova-europe-2.1'    # 2.1 (26 Dec 2026): its map holds every place whose lightning the site shows, the central Atlantic too
                                     # 2.0 (24 Dec 2026, evening): from the middle of the Atlantic to the Urals and from Svalbard to the Sahel; trees and networks that see what lies round a
                                     # place too, ICON-EU's own lightning, and what our strikes say of each part of the map (docs/EUROPE.md). 1.3: keeps what the hours are made from (nova/hourly.py)
#: The same for the forecasts made every hour from the newest of those two (nova/hourly.py).
HOURLY_ENGINE = 'nova-hourly-1.2'    # 1.2 (25 Dec 2026): Europe's no longer nought round the UK's map. 1.1 (24 Dec, evening): Europe's on its wider map
HOURLY_WAIT = timedelta(minutes=25)          # at the Main Run's own hours the one made from it waits for it, but no longer than this
MAIN_LEADS = list(range(0, 97, 3))
MAIN_JOBS = 17
EUROPE_JOBS = 11
EUROPE_WAIT = timedelta(minutes=80)          # Europe starts when the UK's Main Run is out; a new start waits for it no longer than this
UKV_BUCKET = 'https://met-office-atmospheric-model-data.s3.eu-west-2.amazonaws.com'
RADAR_BUCKET = 'https://met-office-radar-obs-data.s3.eu-west-2.amazonaws.com'
HYPER_ENV_HOURS = list(range(0, 13)) + list(range(15, 25, 3))
ENV_JOBS = 6
ENV_HOURS = 27                               # the hours of each UKV cycle made for Hyper-Short
#: Work published with gaps (a job lost on GitHub's side) is made again, up to this many attempts in all.
TRIES = 3


def latest(tag):
    url = f'https://github.com/{REPO}/releases/download/{tag}/latest.json'
    try:
        with urllib.request.urlopen(url, timeout=30) as r:
            return json.loads(r.read())
    except Exception:
        return {}


def unfinished(note, got, want):
    """True if what is published has gaps and there is an attempt left to fill them. `note` is its latest.json;
    `got` is None in one written before the count was kept, whose status alone tells."""
    if got is None:
        got = 0 if note.get('status') == 'degraded' else want
    return got < want and note.get('tries', 1) < TRIES


def run_init(run_id):
    """'main-20261019T0200Z' -> datetime."""
    try:
        return datetime.strptime(run_id.split('-', 1)[1], '%Y%m%dT%H%MZ').replace(tzinfo=timezone.utc)
    except Exception:
        return None


def main_cycle(now):
    loc = now.astimezone(LONDON)
    best = None
    for dd in (0, -1):
        day = (loc + timedelta(days=dd)).date()
        for h in MAIN_CYCLES:
            t = datetime(day.year, day.month, day.day, h, tzinfo=LONDON)
            if t <= loc and (best is None or t > best):
                best = t
    return best.astimezone(timezone.utc)


_ACTIVE_JOBS = None


def active_jobs():
    """Names of the jobs not yet completed in OTHER runs of this workflow that are queued or
    running. Listed once per route (the route is on the Main Run's critical path)."""
    global _ACTIVE_JOBS
    if _ACTIVE_JOBS is not None:
        return _ACTIVE_JOBS
    me = os.environ.get('GITHUB_RUN_ID')
    try:
        runs = json.loads(subprocess.run(
            ['gh', 'api', f'repos/{REPO}/actions/workflows/nova.yml/runs?per_page=30'],
            capture_output=True, text=True, timeout=60).stdout or '{}').get('workflow_runs', [])
    except Exception:
        runs = []
    names = []
    for r in runs:
        if str(r['id']) == me or r['status'] not in ('queued', 'in_progress', 'waiting', 'pending'):
            continue
        try:
            jobs = json.loads(subprocess.run(['gh', 'api', f'repos/{REPO}/actions/runs/{r["id"]}/jobs?per_page=100'],
                                             capture_output=True, text=True, timeout=60).stdout or '{}').get('jobs', [])
        except Exception:
            continue
        names += [j['name'] for j in jobs if j['status'] != 'completed']
    _ACTIVE_JOBS = names
    return names


def in_progress(job_prefix):
    """True if another run of this workflow has a job starting with `job_prefix` that is
    queued or running (so a second trigger never starts the same work twice)."""
    return any(n.startswith(job_prefix) for n in active_jobs())


def latest_ukv_cycle(now, reach_h=27):
    """Newest UKV cycle on AWS that reaches `reach_h` hours past the current hour (most
    hourly cycles stop at T+12; only some run to T+54 and beyond)."""
    t = now.replace(minute=0, second=0, microsecond=0)
    for k in range(1, 13):
        c = t - timedelta(hours=k)
        vt = t + timedelta(hours=reach_h)
        lead = int((vt - c).total_seconds() // 3600)
        url = (f'{UKV_BUCKET}/uk-deterministic-2km/{c:%Y%m%dT%H%MZ}/{vt:%Y%m%dT%H%MZ}-PT{lead:04d}H00M-'
               f'temperature_on_pressure_levels.nc')
        try:
            urllib.request.urlopen(urllib.request.Request(url, method='HEAD'), timeout=20)
            return c
        except Exception:
            continue
    return None


def newest_radar(now):
    """The time of the newest radar picture on AWS (one every 15 minutes, there some 5 minutes after its time), or None."""
    t = now.replace(minute=now.minute - now.minute % 15, second=0, microsecond=0)
    for k in range(4):
        at = t - timedelta(minutes=15 * k)
        url = f'{RADAR_BUCKET}/radar/{at:%Y/%m/%d}/{at:%Y%m%d%H%M}_ODIM_ng_radar_rainrate_composite_1km_UK.h5'
        try:
            urllib.request.urlopen(urllib.request.Request(url, method='HEAD'), timeout=20)
            return at
        except Exception:
            continue
    return None


def chunks(items, n):
    n = max(1, min(n, len(items)))
    out = [[] for _ in range(n)]
    for i, x in enumerate(items):
        out[i % n].append(x)
    return [','.join(str(v) for v in c) for c in out if c]


def stretches(items, n):
    """n pieces of neighbours, for work whose neighbouring times share their downloads."""
    k, r = divmod(len(items), n)
    out, i = [], 0
    for j in range(n):
        m = k + (j < r)
        out.append(','.join(str(v) for v in items[i:i + m]))
        i += m
    return [c for c in out if c]


def decide(now, force=''):
    out = {'main': 'false', 'europe': 'false', 'hourly': 'false', 'hyper': 'false', 'ukv_env': 'false'}
    # Main Run
    cyc = main_cycle(now)
    lm = latest('nova-main')
    have = run_init(lm.get('run_id', ''))
    if have is not None and have >= cyc and lm.get('engine') != MAIN_ENGINE:
        have = None                                  # made by an older engine: redo this cycle
    elif have is not None and have >= cyc and unfinished(lm, lm.get('frames'), lm.get('expected') or len(MAIN_LEADS)):
        have = None                                  # made with gaps: redo it
    out['main_init'] = cyc.isoformat()
    mc = chunks(MAIN_LEADS, MAIN_JOBS)
    out['main_chunks'] = json.dumps(mc)
    # the chunk with the fewest leads finishes first, so it gathers the others and publishes
    out['main_publisher'] = min(reversed(mc), key=lambda c: len(c.split(',')))
    if force == 'main' or ((have is None or have < cyc) and not in_progress('main')):
        out['main'] = 'true'
    # Europe, from the same start time, after the UK's run: that one is laid into it (nova/europe/uk_run.py), and its seventeen jobs take
    # nearly all the machines there are
    le = latest('nova-europe')
    eu = run_init(le.get('run_id', ''))
    uk_out = out['main'] == 'false' and not in_progress('main') and have is not None and have >= cyc
    there = eu is not None and eu >= cyc                                     # something of this start is out, whichever engine made it
    if there and (le.get('engine') != EUROPE_ENGINE or unfinished(le, le.get('frames'), le.get('expected') or len(MAIN_LEADS))):
        eu = None
    elif there and uk_out and le.get('uk') != lm['run_id'] and le.get('tries', 1) < TRIES:
        eu = None                                                             # made before the UK's was out: again, with it inside
    out['europe_init'] = cyc.isoformat()
    out['europe_chunks'] = json.dumps(stretches(MAIN_LEADS, EUROPE_JOBS))
    late = now - cyc >= EUROPE_WAIT and not there                             # one that is only to be made again has time: the old one is still up
    if force == 'europe' or ((eu is None or eu < cyc) and (uk_out or late) and not in_progress('europe')):
        out['europe'] = 'true'
    # Hour by hour, for the UK and Europe, just after every full hour, from the newest of those runs; and again when a newer one of them is
    # out, or the same one made again by a newer engine
    hour = now.replace(minute=0, second=0, microsecond=0)

    def due(tag, base, engine):
        if base.get('engine') != engine:
            return False                                                      # the run it would be made from is about to be made again itself
        note, newest = latest(tag), run_init(base.get('run_id', ''))
        t, was = run_init(note.get('run_id', '')), run_init(note.get('base') or '')
        if t is None or t < hour or note.get('engine') != HOURLY_ENGINE:
            return True
        anew = was == newest and (base.get('published') or '') > (note.get('published') or '~')
        return newest is not None and was is not None and newest <= t and (was < newest or anew) and note.get('tries', 1) < TRIES
    out['hourly_init'] = hour.isoformat()
    waits = cyc == hour and (have is None or have < cyc) and now - hour < HOURLY_WAIT
    if force == 'hourly' or (not waits and (due('nova-mainh', lm, MAIN_ENGINE) or due('nova-europeh', le, EUROPE_ENGINE)) and not in_progress('hourly')):
        out['hourly'] = 'true'
    # UKV V5 environment for Hyper-Short: as soon as a newer UKV cycle is on AWS
    ukv = latest_ukv_cycle(now)
    env = latest('nova-ukvenv')
    env_have = env.get('cycle') if env.get('engine') == UKV_ENV_ENGINE and not unfinished(env, env.get('hours'), ENV_HOURS) else None
    if ukv is not None:
        out['ukv_env_cycle'] = ukv.isoformat()
        hour = now.replace(minute=0, second=0, microsecond=0)
        # every valid hour the next three hourly Hyper-Short runs can ask for (hour .. hour+26)
        first = int((hour - ukv).total_seconds() // 3600)
        hours = list(range(first, first + ENV_HOURS))   # the cycle reaches that far (checked)
        out['ukv_env_chunks'] = json.dumps(chunks(hours, ENV_JOBS))
        if force == 'ukv_env' or (env_have != ukv.isoformat() and not in_progress('ukv-env')):
            out['ukv_env'] = 'true'
    # Hyper-Short: a run starts from a radar picture (its time is the picture's), so one is due whenever there is a newer one
    radar = newest_radar(now)
    hh = run_init(latest('nova-hyper').get('run_id', ''))
    out['hyper_init'] = radar.isoformat() if radar else ''
    if force == 'hyper' or (radar is not None and (hh is None or hh < radar) and not in_progress('hyper')):
        out['hyper'] = 'true'
    return out


STARTS = 'starts.json'


def noted(old, res, now):
    """The note of the asks and the starts, with this one's: { asked: [time], main|europe|hourly|hyper: [[the run's time, when it was
    started]] }, the last few of each. The site tells from it when the next ask comes and how long each kind of run takes."""
    at = f'{now.astimezone(timezone.utc):%Y-%m-%dT%H:%M:%SZ}'
    out = {'asked': [*(old.get('asked') or [])[-11:], at]}
    for job in ('main', 'europe', 'hourly', 'hyper'):
        rows = [r for r in old.get(job) or [] if isinstance(r, list) and len(r) == 2][-23:]
        out[job] = [*rows, [res.get(f'{job}_init') or '', at]] if res.get(job) == 'true' else rows
    return out


def note_starts(res):
    """Best effort, after the outputs are written: a run never waits or fails for its note."""
    try:
        try:
            with urllib.request.urlopen(f'https://github.com/{REPO}/releases/download/nova-state/{STARTS}', timeout=15) as r:
                old = json.loads(r.read())
        except Exception:
            old = {}
        f = os.path.join(os.environ.get('RUNNER_TEMP') or '.', STARTS)
        with open(f, 'w') as h:
            json.dump(noted(old, res, datetime.now(timezone.utc)), h)
        subprocess.run(['gh', 'release', 'upload', 'nova-state', f, '--clobber', '-R', REPO], timeout=45, check=True)
    except Exception as e:
        print(f'the starts were not noted: {e}', file=sys.stderr)


if __name__ == '__main__':
    force = sys.argv[1] if len(sys.argv) > 1 else ''
    res = decide(datetime.now(timezone.utc), '' if force in ('', 'auto') else force)
    print(json.dumps(res, indent=1), file=sys.stderr)
    gh = os.environ.get('GITHUB_OUTPUT')
    if gh:
        with open(gh, 'a') as f:
            for k, v in res.items():
                f.write(f'{k}={v}\n')
        note_starts(res)
