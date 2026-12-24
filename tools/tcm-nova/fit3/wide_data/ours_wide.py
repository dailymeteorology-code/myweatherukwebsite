"""Our own record of strikes (Blitzortung everywhere, the Met Office's round the UK) for the wider area, 19 October to 23 December 2026:
ours/strikes.npz with t (s), lat, lon, src, sorted by time. The PC's copy up to 3 December, the live server's after that."""
import glob, os, numpy as np, time, warnings
warnings.simplefilter('ignore')
A, B = 'D:/MyWeatherUK-data/lightning/bz/', 'D:/TCM-NOVA/wide/ours/late/'
t0 = time.time()
out, days = [], sorted(set(os.listdir(A)) | set(os.listdir(B)))
for d in days:
    n = {}
    for root in (A, B):
        got = []
        for f in sorted(glob.glob(f'{root}{d}/*.csv')):
            raw = open(f).read()
            v = np.fromstring(raw.replace('\n', ',').rstrip(','), sep=',') if raw.count(',') == 2 * raw.count('\n') else np.zeros(1)
            if v.size % 3:                                      # a broken line somewhere: one by one
                v = np.array([[float(x) for x in l.split(',')] for l in raw.split('\n') if l.count(',') == 2 and all(l.split(','))]).ravel()
            got.append(v.reshape(-1, 3))
        n[root] = np.concatenate(got) if got else np.zeros((0, 3))
    a = max(n.values(), key=len)                                # the fuller of the two copies
    k = (a[:, 1] > 3) & (a[:, 1] < 78) & (a[:, 2] > -52) & (a[:, 2] < 65)
    print(d, 'PC', len(n[A]), 'server', len(n[B]), '| kept', int(k.sum()), 'hours with strikes', len(np.unique(a[:, 0] // 3600e3)), flush=True)
    out.append(a[k])
a = np.concatenate(out)
a = a[np.argsort(a[:, 0])]
np.savez_compressed('D:/TCM-NOVA/wide/ours/strikes.npz', t=a[:, 0] / 1000, lat=a[:, 1].astype('f4'), lon=a[:, 2].astype('f4'))
print(len(a), 'strikes', round(time.time() - t0), 's')
