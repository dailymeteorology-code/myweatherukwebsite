"""What hyper_weights.py needs of every case of hyper_cases.py: for each lead and each piece by size, how what fell goes with
each ingredient (their covariances, over the ground the radar saw).

    python hyper_moments.py <worker> <workers>
"""
import glob
import os
import sys
import time

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from nova.hyper import engine3 as E

D = os.environ.get('HYPER3', 'D:/TCM-NOVA/hyper3')
LEADS = [15, 30, 45, 60, 90, 120, 180, 240, 300, 360]
NAMES = ['truth', 'radar', 'newest', 'newest moved', 'most alike', 'mean']      # what fell; the radar carried; the UKV's newest run, before and after it is moved; the run most like the radar; the mean of the runs


def load(f):
    z = np.load(f)
    runs = [{int(l): a.astype(np.float32) for l, a in zip(z[f'u{i}_lead'], z[f'u{i}'])} for i in range(4) if f'u{i}' in z.files]
    return dict(zip((int(l) for l in z['lead']), z['radar'].astype(np.float32))), [u for u in runs if all(l in u for l in (-60, -30, 0))]


def moments(radar, runs):
    F = E.Forecast([radar[l] for l in range(-90, 1, 15)], runs)
    seen, best = np.isfinite(radar[0]).astype(np.float32), int(np.argmax([s[1] for s in F.skill]))
    M = np.full((len(LEADS), 7, len(NAMES), len(NAMES)), np.nan)
    for i, lead in enumerate(LEADS):
        fields = dict(F.ukv(lead))
        if lead not in radar or not fields:
            continue
        py, px = F.dep[lead // E.STEP - 1]
        there = (E.sample(seen, py, px, 0.0) > 0.98) & np.isfinite(radar[lead])
        new = fields[min(fields)]
        like = fields.get(best, new)
        mean = sum(F.wt[k] * a for k, a in fields.items()) / sum(F.wt[k] for k in fields)
        truth = np.where(np.isfinite(radar[lead]), E.lograin(radar[lead]), like).astype(np.float32)
        S = [E.split(a if n == 0 else np.where(there, a, truth).astype(np.float32))
             for n, a in enumerate((truth, E.sample(F.now, py, px, 0.0), E.lograin(runs[min(fields)][lead]), new, like, mean))]
        for k in range(7):
            X = np.stack([s[k][there][::3] for s in S]).astype(np.float64)
            X -= X.mean(1, keepdims=True)
            M[i, k] = X @ X.T / X.shape[1]
    return M, np.array(F.skill)


if __name__ == '__main__':
    w, W, T = int(sys.argv[1]), int(sys.argv[2]), time.time()
    os.makedirs(f'{D}/res', exist_ok=True)
    for f in sorted(glob.glob(f'{D}/cases/2*T????.npz'))[w::W]:
        o = f'{D}/res/st_{os.path.basename(f)[:13]}.npz'
        if not os.path.exists(o):
            M, skill = moments(*load(f))
            np.savez(o, M=M, sc=skill, names=np.array(NAMES))
            print(os.path.basename(f)[:13], f'{time.time() - T:.0f} s', flush=True)
