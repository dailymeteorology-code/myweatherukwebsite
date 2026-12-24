"""Publish one part of an MWUK FROST run as an asset of the GitHub release `tcm-frost`, and drop the runs the site no longer keeps.
The site mirrors the release (server/tcmFrost.js).

    python -m frost.publish --part uk|eu|air --cycle YYYYmmddHH --out DIR      (DIR/<part>/<tag>, as frost.run and frost.air leave it)
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import tarfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .config import ASSET, KEEP_H, REGIONS
from .route import RELEASE, asset


def gh(*args, check=True):
    return subprocess.run(['gh', *args], capture_output=True, text=True, check=check)


def stale(names, now):
    """The assets of runs past their time."""
    out = []
    for part in REGIONS:
        for n in names:
            m = re.fullmatch(re.escape(ASSET[part]) + r'(\d{10})\.tar\.gz', n)
            if m and datetime.strptime(m[1], '%Y%m%d%H').replace(tzinfo=timezone.utc) < now - timedelta(hours=KEEP_H[part] + 6):
                out.append(n)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--part', default='uk', choices=REGIONS)
    ap.add_argument('--cycle', required=True)
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    cycle = datetime.strptime(a.cycle, '%Y%m%d%H').replace(tzinfo=timezone.utc)
    tag = f'{cycle:%Y%m%dT%H%M}Z'
    run = Path(a.out) / a.part / tag
    if not (run / 'manifest.json').exists():
        raise SystemExit(f'no run at {run}')
    f = Path(a.out) / asset(a.part, cycle)
    with tarfile.open(f, 'w:gz', compresslevel=1) as t:                  # its files are compressed already
        t.add(run, arcname=tag)
    if gh('release', 'view', RELEASE, check=False).returncode:
        gh('release', 'create', RELEASE, '--title', 'MWUK FROST', '--notes', 'MWUK FROST snow model runs, ten days ahead: the UK and Ireland at 2 km '
           '(frost-), Europe at 5 km (frost-eu-) and the air over both (frost-air-). An asset for every six-hourly run; the newest are kept.')
    gh('release', 'upload', RELEASE, str(f), '--clobber')
    print(f'published {f.name} ({f.stat().st_size / 1e6:.1f} MB)')
    assets = json.loads(gh('release', 'view', RELEASE, '--json', 'assets').stdout).get('assets', [])
    for n in stale([x['name'] for x in assets], datetime.now(timezone.utc)):
        gh('release', 'delete-asset', RELEASE, n, '-y', check=False)
        print(f'dropped {n}')


if __name__ == '__main__':
    main()
