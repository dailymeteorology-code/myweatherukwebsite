"""Which MWUK FROST cycle to run now, part by part (GitHub Actions). The parts are the UK and Ireland (uk), Europe (eu) and the air
over both (air); each run of each part is an asset of the release `tcm-frost` (config.ASSET).

A cycle is due once every source has published it (8.5 h after its time: the ECMWF ensemble is last, ~8 h 15 min for 00Z and 12Z)
and it is not in the release yet, or is there but was made before config.REBUILD_BEFORE (an older engine's). The UK's runs of the
last day are all made; of the two others only the newest.

    python -m frost.route --parts         parts=["uk","air"]          those with something due (for the matrix)
    python -m frost.route --part uk       cycle=YYYYmmddHH, more=N    (nothing when all are done)

GitHub fires scheduled runs irregularly, so nothing here depends on which trigger fired: a run that never started is simply picked
up by the next. Only the standard library, so that asking takes seconds.
"""
from __future__ import annotations

import argparse
import json
import subprocess
from datetime import datetime, timedelta, timezone

from .config import ASSET, REBUILD_BEFORE, REGIONS

READY_H = 8.5
RELEASE = 'tcm-frost'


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


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--part', default='uk', choices=REGIONS)
    ap.add_argument('--parts', action='store_true')
    a = ap.parse_args()
    have = published()
    if a.parts:
        print('parts=' + json.dumps([p for p in REGIONS if due(p, have=have)]))
        return
    d = due(a.part, have=have)
    if d:
        print(f'cycle={d[0]:%Y%m%d%H}')
        print(f'more={len(d) - 1}')


if __name__ == '__main__':
    main()
