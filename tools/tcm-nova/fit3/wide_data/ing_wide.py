"""The storm ingredients of every downloaded day on the wider lattice (141 x 211 points): ing/YYYYMMDD.npy, (4 times, ingredients, y, x) float16-safe
float32. Goes on until every day is there: python ing_wide.py THREADS [wait]"""
import sys, os, time, glob
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
import numpy as np, numba
numba.set_num_threads(int(sys.argv[1]))
from nova.europe import ingredients as I
D = 'D:/TCM-NOVA/wide/'
try:
    import ctypes; ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), 0x4000)
except Exception: pass
os.makedirs(D + 'ing', exist_ok=True)
t0, n = time.time(), 0


def one(f, o):
    z = np.load(f)
    a, N = z['a'], [str(k) for k in z['names']]
    out = np.empty((4, len(I.NAMES)) + a.shape[2:], np.float32)
    for t in range(4):
        g = lambda k: a[t, N.index(k)].reshape(-1)                                   # noqa: E731
        st = lambda p, L: np.stack([g(f'{p}{q}') for q in L])                        # noqa: E731
        out[t] = I.columns(st('t', I.LEV), st('rh', I.LEV), st('u', I.WLEV), st('v', I.WLEV), g('ps') / 100, g('t2'), g('d2'), g('skt'), g('u10'), g('v10'),
                           g('pr') * 3600).reshape((-1,) + a.shape[2:])
    np.save(o + '.tmp.npy', out)
    os.replace(o + '.tmp.npy', o)


while True:
    todo = [(f, D + 'ing/' + os.path.basename(f)[:8] + '.npy') for f in sorted(glob.glob(D + 'gfs/????????.npz'))]
    have = len(todo)
    todo = [(f, o) for f, o in todo if not os.path.exists(o)]
    for f, o in todo:
        try:
            one(f, o)
        except Exception as e:          # noqa: BLE001
            print('failed', f, type(e).__name__, e, flush=True)
            continue
        n += 1
        if n % 20 == 0:
            print(n, os.path.basename(f), round(time.time() - t0), 's', flush=True)
    if len(sys.argv) < 3 or have >= 434:
        break
    time.sleep(60)
print('finished', n, 'of', have, round(time.time() - t0), 's')
