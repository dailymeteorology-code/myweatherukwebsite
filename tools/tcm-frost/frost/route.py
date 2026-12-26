"""Which MWUK FROST cycle to run now, part by part (GitHub Actions). The parts are the UK and Ireland (uk), Europe (eu) and the air
over both (air); each run of each part is an asset of the release `tcm-frost` (config.ASSET).

A cycle is due once every source has published it (8.5 h after its time: the ECMWF ensemble is last, ~8 h 15 min for 00Z and 12Z)
and it is not in the release yet, or is there but was made before config.REBUILD_BEFORE (an older engine's). The UK's runs of the
last day are all made; of the two others only the newest.

    python -m frost.route --parts         parts=["uk","air"]          those with something due (for the matrix), and the start of each is noted
                                                                      for the site's Run status (starts.json in the release)
    python -m frost.route --part uk       cycle=YYYYmmddHH, more=N    (nothing when all are done)

GitHub fires scheduled runs irregularly, so nothing here depends on which trigger fired: a run that never started is simply picked
up by the next. Only the standard library, so that asking takes seconds.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import urllib.request
from datetime import datetime, timedelta, timezone

from .config import ASSET, REBUILD_BEFORE, REGIONS

READY_H = 8.5
RELEASE = 'tcm-frost'
STARTS = 'starts.json'


def published():
    """The release's runs: asset name -> when it was last uploaded (ISO, UTC)."""
    r = subprocess.run(['gh', 'release', 'view', RELEASE, '--json', 'assets'], capture_output=True, text=True)
    if r.returncode:
        return {}
    return {a['name']: a.get('updatedAt') or a.get('createdAt') or '' for a in json.loads(r.stdout).get('assets', [])}


def asset(part, cycle):
    return f'{ASSET[part]}{cycle:%Y%m%d%H}.tar.gz'


def due(part='uk', now=None, have=None):
    """The cycles of this part still to be made, newest first."""
    now = now or datetime.now(timezone.utc)
    have = published() if have is None else have
    start = (now - timedelta(days=1)).replace(hour=18, minute=0, second=0, microsecond=0)
    t = now.replace(minute=0, second=0, microsecond=0)
    t -= timedelta(hours=t.hour % 6)
    ready = []
    while t >= start:
        if t + timedelta(hours=READY_H) <= now:
            ready.append(t)
        t -= timedelta(hours=6)
    if part != 'uk':
        ready = ready[:1]
    made = {t: have.get(asset(part, t)) for t in ready}
    return [t for t in ready if not made[t] or made[t] < REBUILD_BEFORE]


def noted(old, begin, now):
    """The note of the asks and the starts, with this one's: { asked: [time], uk|eu|air: [[the run's time, when it was started]] }, the
    last few of each (server/runClock.js). `begin`: part -> the cycle to be made now. It is asked again every ten minutes while a run is
    being made, and then still due: the first time is its start, unless that was hours ago and came to nothing."""
    iso = lambda t: f'{t.astimezone(timezone.utc):%Y-%m-%dT%H:%M:%SZ}'                                  # noqa: E731
    out = {'asked': [*(old.get('asked') or [])[-11:], iso(now)]}
    for part in REGIONS:
        rows = [r for r in old.get(part) or [] if isinstance(r, list) and len(r) == 2][-23:]
        c = begin.get(part)
        if c and not (rows and rows[-1][0] == iso(c) and datetime.fromisoformat(rows[-1][1].replace('Z', '+00:00')) > now - timedelta(hours=2)):
            rows = [*rows, [iso(c), iso(now)]]
        out[part] = rows
    return out


def note_starts(begin):
    """Best effort: a run never waits or fails for its note."""
    try:
        repo = os.environ.get('GITHUB_REPOSITORY') or os.environ['GH_REPO']
        try:
            with urllib.request.urlopen(f'https://github.com/{repo}/releases/download/{RELEASE}/{STARTS}', timeout=15) as r:
                old = json.loads(r.read())
        except Exception:
            old = {}
        f = os.path.join(os.environ.get('RUNNER_TEMP') or '.', STARTS)
        with open(f, 'w') as h:
            json.dump(noted(old, begin, datetime.now(timezone.utc)), h)
        subprocess.run(['gh', 'release', 'upload', RELEASE, f, '--clobber'], timeout=45, check=True, stdout=subprocess.DEVNULL)
    except Exception as e:
        print(f'the starts were not noted: {e}', file=sys.stderr)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--part', default='uk', choices=REGIONS)
    ap.add_argument('--parts', action='store_true')
    a = ap.parse_args()
    have = published()
    if a.parts:
        begin = {p: d[0] for p in REGIONS if (d := due(p, have=have))}
        print('parts=' + json.dumps(list(begin)), flush=True)
        note_starts(begin)
        return
    d = due(a.part, have=have)
    if d:
        print(f'cycle={d[0]:%Y%m%d%H}')
        print(f'more={len(d) - 1}')


if __name__ == '__main__':
    main()
