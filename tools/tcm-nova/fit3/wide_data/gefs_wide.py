"""The GEFS ensemble's rain round some of the times of aut/ (the 3 hours before and after), 31 members, on the wide window: gefs/YYYYMMDD_LLL.npz (r: float16 mm/h (31, 141, 211)).
    python -u gefs_wide.py            goes on where it stopped"""
import os, time, http.client as hc, numpy as np, concurrent.futures as cf, threading
from datetime import datetime, timedelta
from pathlib import Path
import eccodes as ec
try:
    import ctypes; ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), 0x4000)
except Exception: pass
D = Path('D:/TCM-NOVA/wide'); OUT = D / 'gefs'; OUT.mkdir(exist_ok=True); H = 'noaa-gefs-pds.s3.amazonaws.com'; TL = threading.local(); size = [0]; lock = threading.Lock()
ec.codes_get_api_version()
def get(path, rng=None):
    for t in range(6):
        try:
            c = getattr(TL, 'c', None)
            if c is None: c = TL.c = hc.HTTPConnection(H, timeout=40)
            c.request('GET', path, headers={'Range': f'bytes={rng[0]}-{rng[1]}'} if rng else {}); r = c.getresponse(); b = r.read()
            if r.status == 404: return None
            if r.status in (200, 206): size[0] += len(b); return b
            raise OSError(r.status)
        except Exception: TL.c = None; time.sleep(.5 + 2 * t)
def rain(run, m, f):
    u = f'/gefs.{run:%Y%m%d}/00/atmos/pgrb2ap5/ge{"c00" if m == 0 else f"p{m:02d}"}.t00z.pgrb2a.0p50.f{f:03d}'; x = get(u + '.idx')
    if not x: return None
    L = [l.split(':') for l in x.decode().strip().split('\n')]; i = next((k for k, l in enumerate(L) if l[3] == 'APCP'), None)
    if i is None: return None
    b = get(u, (int(L[i][1]), int(L[i + 1][1]) - 1 if i + 1 < len(L) else int(L[i][1]) + 10**6))
    if not b: return None
    with lock: h = ec.codes_new_from_message(b); v = ec.codes_get_values(h).reshape(361, 720); ec.codes_release(h)
    r = v[30:171]; return np.concatenate([r[:, -90:], r[:, :121]], 1).astype(np.float32)
def main():
    A = (6, 12, 24, 36, 48, 60, 72, 84, 96); runs = [datetime(2026, 10, 19) + timedelta(days=2 * i) for i in range(34)]
    jobs = [(r, A[(2 * i + j) % 9]) for i, r in enumerate(runs) for j in range(5)]
    jobs = [(r, l) for r, l in jobs if (D / f'aut/{r:%Y%m%d}_{l:03d}.npz').exists() and not (OUT / f'{r:%Y%m%d}_{l:03d}.npz').exists()]
    order = np.random.default_rng(4).permutation(len(jobs)); jobs = [jobs[k] for k in order]; print(len(jobs), 'times', flush=True); t0 = time.time()
    with cf.ThreadPoolExecutor(24) as ex:
        for k, (r, l) in enumerate(jobs):
            q = list(ex.map(lambda j: rain(r, *j), [(m, f) for m in range(31) for f in (l - 3, l, l + 3)]))
            # APCP starts again every six hours: at l = 6, 12 ... it is that of six hours, three hours before and after it that of three
            M = [(q[3 * m + 1] - q[3 * m] + q[3 * m + 2]) / 6 for m in range(31) if all(x is not None for x in q[3 * m:3 * m + 3])]
            if len(M) < 25: print('missing', r.date(), l, len(M), flush=True); continue
            np.savez_compressed(OUT / f'{r:%Y%m%d}_{l:03d}.part.npz', r=np.clip(np.stack(M), 0, None).astype(np.float16)); os.replace(OUT / f'{r:%Y%m%d}_{l:03d}.part.npz', OUT / f'{r:%Y%m%d}_{l:03d}.npz')
            if k % 10 == 0: print(k, r.date(), l, round(time.time() - t0), 's', round(size[0] / 1e6), 'MB', 'mean', round(float(np.mean(M)), 4), flush=True)
    print('finished', round(time.time() - t0), 's', flush=True)
main()
