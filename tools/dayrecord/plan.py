"""Which months of the day record still need making, for the workflow: prints months=["2026-12", ...] and cells=1 where
the list of cells is not out yet. A month's file carries its state in its label on the release, "r1 d31 o0 t0": the
record's version, the days it holds, how many of those still lack something and are young enough to be tried again
(build.py makes them again for five days), and how often a whole month has been waiting for the Met Office's own means,
which come out in the first days of the next one (it is written again, up to 60 times, until it has them)."""
from __future__ import annotations

import json
import re
import subprocess
import sys
from datetime import date, datetime, timedelta, timezone

from build import FIRST, RECORD, day_bounds, month_days

TAG = 'day-record'
LABEL = re.compile(r'^r(\d+) d(\d+) o(\d+) t(\d+)$')


def assets(repo):
    out, page = [], 1
    rel = subprocess.run(['gh', 'api', f'repos/{repo}/releases/tags/{TAG}'], capture_output=True, text=True)
    if rel.returncode:
        return out
    rid = json.loads(rel.stdout)['id']
    while True:
        got = json.loads(subprocess.run(['gh', 'api', f'repos/{repo}/releases/{rid}/assets?per_page=100&page={page}'], capture_output=True, text=True, check=True).stdout)
        out += [(a['name'], a.get('label') or '') for a in got]
        if len(got) < 100:
            return out
        page += 1


def due(have, now=None):
    """The months to make, newest first. have: [(name, label)] on the release."""
    done = (now or datetime.now(timezone.utc)) - timedelta(hours=3)
    lab = {n[5:12]: LABEL.match(t) for n, t in have if n.startswith('days-')}
    out, d = [], date(FIRST.year, FIRST.month, 1)
    while day_bounds(d)[1] <= done:
        mo = d.isoformat()[:7]
        whole = sum(1 for x in month_days(mo) if x >= FIRST and day_bounds(x)[1] <= done)
        m = lab.get(mo)
        if not m or int(m[1]) != RECORD or int(m[2]) < whole or int(m[3]) or 0 < int(m[4]) < 60:
            out.append(mo)
        d = (d + timedelta(days=32)).replace(day=1)
    return out[::-1]


if __name__ == '__main__':
    have = assets(sys.argv[1])
    print('months=' + json.dumps(due(have)))
    print('cells=' + ('' if any(n == 'cells.bin.gz' for n, _ in have) else '1'))
