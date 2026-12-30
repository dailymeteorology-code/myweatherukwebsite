"""The Scenarios graphic's sorting: the same in both runs, whole percentages, and the low that is moving in (29 Dec 2026)."""
import os
import subprocess
import sys
from pathlib import Path

TOOL = Path(__file__).resolve().parents[1]
CODE = r'''
import numpy as np
from datetime import datetime, timedelta, timezone
from mdata import day_scenarios as S
assert S.shares([1, 1, 1]) == [34, 33, 33] and sum(S.shares([73, 61, 37])) == 100 and S.shares([0, 0, 0]) == [0, 0, 0]
rng = np.random.default_rng(1)
way = rng.normal(0, 10, (3, 400))
def run(counts):
    return np.concatenate([way[j] + rng.normal(0, 1, (n, 400)) for j, n in enumerate(counts)]).astype(np.float32)
box = np.ones(400, bool)
new, last = S.sort_members({'a': run((25, 15, 10))}, {'a': run((10, 15, 25))}, box)
now = [int((new['a'] == new['a'][k]).sum()) for k in (0, 25, 40)]
was = [int((last['a'] == new['a'][k]).sum()) for k in (0, 25, 40)]
assert now == [25, 15, 10] and was == [10, 15, 25], (now, was)          # a scenario is the same one in both runs
two, _ = S.sort_members({'a': run((25, 15, 10))}, {}, box, 2)
four, _ = S.sort_members({'a': run((25, 15, 10))}, {'a': run((10, 15, 25))}, box, 4)
assert len(set(two['a'].tolist())) == 2 and len(set(four['a'].tolist())) == 4    # as many as are asked for
X = run((3, 3, 3)).astype(float)
F = S.fewer(X)
assert abs(np.linalg.norm(F[0] - F[5]) - np.linalg.norm(X[0] - X[5])) < 1e-6
noon = datetime(2027, 1, 1, 12, tzinfo=timezone.utc)
t = lambda h: noon - timedelta(hours=h)
runs = [(t(66), list(range(0, 73, 6))), (t(72), list(range(0, 85, 6))), (t(78), list(range(0, 91, 6)))]
assert S.two_runs(runs, noon) == [t(72), t(78)]                         # the newest is not out as far as the day's end yet
assert S.two_runs([(t(0), list(range(0, 91, 6)))], noon) == [None, None]     # a day that has begun
# a storm that came 900 km in twelve hours, and a deeper old low that stood still
ux, uy = S.UK_XY
here = [np.array([[ux + 50 + 9 * k, uy, 978.0], [ux + 650, uy + 450, 972.0]]) for k in range(10)]
before = [np.array([[ux - 850, uy + 100, 985.0], [ux + 640, uy + 440, 972.0]]) for k in range(10)]
at, own = S.shared_low(here, before)
assert abs(at[0] - ux - 90) < 60 and all(o[2] == 978.0 for o in own)
assert S.shared_low([np.zeros((0, 3))] * 10) is None
# the track moves as the members' lows do, and does not jump where one of them ends
paths = [{0: np.array([0., 0, 980]), 6: np.array([300., 0, 980]), **({12: np.array([600., 0, 980])} if k else {})} for k in range(5)]
assert [round(p[0]) for _, p in S.shared_track((0., 0.), paths)] == [0, 300, 600]
# a file that trickles in is asked for again, and one that is not there is told at once
import http.server, threading, time
seen = []
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        seen.append(self.path)
        if self.path == '/gone':
            return self.send_error(404)
        self.send_response(200); self.send_header('Content-Length', '40'); self.end_headers()
        for _ in range(40):
            self.wfile.write(b'x'); self.wfile.flush()
            if len(seen) == 1:
                time.sleep(0.05)
    def log_message(self, *a):
        pass
    def handle_one_request(self):
        try:
            super().handle_one_request()
        except OSError:
            self.close_connection = True
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()
at = f'http://127.0.0.1:{srv.server_port}'
assert S.prompt_get(at + '/slow', whole=0.4) == b'x' * 40 and len(seen) == 2, seen
try:
    S.prompt_get(at + '/gone'); raise SystemExit('a missing file was given')
except Exception as e:
    assert '404' in str(e) and len(seen) == 3
print('ok')
'''


def test_day_scenarios():
    env = {**os.environ, 'MDATA_GRID': 'eu', 'PYTHONPATH': str(TOOL)}
    r = subprocess.run([sys.executable, '-c', CODE], capture_output=True, text=True, env=env, cwd=TOOL)
    assert r.returncode == 0 and 'ok' in r.stdout, r.stderr[-800:]
