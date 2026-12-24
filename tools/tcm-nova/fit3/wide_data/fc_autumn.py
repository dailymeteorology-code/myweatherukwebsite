"""GFS forecasts of this autumn on the wide window, for setting the index against our own strikes: 00 UTC runs every second day from 19 October 2026,
every 6 hours to T+96, all the fields of gfs_wide.py; the rain (whole and convective) is that of the 3 hours before and the 3 after each time.
    python -u fc_autumn.py            -> aut/YYYYMMDD_LLL.npz (names, a: float32 (names + pr6, 141, 211)); goes on where it stopped"""
import sys, os, time, threading, numpy as np, concurrent.futures as cf
from datetime import datetime, timedelta
from pathlib import Path
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import eccodes
import gfs_wide as G
ONE = threading.Lock(); OUT = Path('D:/TCM-NOVA/wide/aut'); RAIN = {k: v for k, v in G.WANT.items() if v in ('pr', 'cpr')}; LAST = datetime(2026, 12, 24, 15)
def main():
    G.low(); eccodes.codes_get_api_version(); OUT.mkdir(exist_ok=True); t0 = time.time()
    runs = [datetime(2026, 10, 19) + timedelta(days=2 * i) for i in range(34)]
    jobs = [(r, l) for l in range(6, 97, 6) for r in runs if r + timedelta(hours=l) <= LAST and not (OUT / f'{r:%Y%m%d}_{l:03d}.npz').exists()]
    np.random.default_rng(3).shuffle(jobs); jobs = [(r, int(l)) for r, l in jobs]; print(len(jobs), 'times', flush=True)
    i, j = G.NAMES.index('pr'), G.NAMES.index('cpr')
    with cf.ThreadPoolExecutor(18) as ex, cf.ThreadPoolExecutor(3) as dx:
        def one(job):
            r, l = job; m, b, c = G.fetch(r, l, ex), G.fetch(r, l - 3, ex, RAIN), G.fetch(r, l + 3, ex, RAIN)
            if not m or len(m) < len(G.NAMES) - 8 or not b or not c: return job, False
            with ONE: a, b, c = G.decode(m), G.decode(b, ['pr', 'cpr']), G.decode(c, ['pr', 'cpr'])
            six = a[[i, j]].copy()
            for n, k in enumerate((i, j)): a[k] = .5 * (np.clip(2 * a[k] - b[n], 0, None) + c[n])          # the six-hour mean less its first half, and the next three hours
            o = OUT / f'{r:%Y%m%d}_{l:03d}.npz'; tmp = o.with_suffix('.part.npz')
            np.savez_compressed(tmp, a=np.concatenate([a, six]), names=np.array(G.NAMES + ['pr6', 'cpr6'])); os.replace(tmp, o); return job, True
        for n, (job, ok) in enumerate(dx.map(one, jobs)):
            if not ok: print('missing', job[0].date(), job[1], flush=True)
            if n % 20 == 0: print(n, job[0].date(), job[1], round(time.time() - t0), 's', flush=True)
    print('finished', round(time.time() - t0), 's', flush=True)
if __name__ == '__main__': main()
