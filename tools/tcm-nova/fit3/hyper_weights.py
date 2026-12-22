"""The weights of Hyper-Short 3's blend (nova/hyper/hyper3_fit.json), from the cases' moments (hyper_moments.py).

    python hyper_weights.py <out.json>

For every lead and every piece by size: the least-squares weights of the radar carried forward, the newest UKV run moved to
where the radar shows its rain to be, and the mean of its last four runs, that come nearest to what the radar then saw; each
case counting the same, a little ridge, smoothed over the leads. Tried and left out, as they did not help on cases left out:
weights that follow how well the UKV matches the radar now, or how predictable the rain has been; the growth of the last half
hour carried on; the run most like the radar in place of the newest; the UKV's rain carried along by the radar's motion.
"""
import glob
import json
import os
import sys

import numpy as np

D = os.environ.get('HYPER3', 'D:/TCM-NOVA/hyper3')
LEADS = [15, 30, 45, 60, 90, 120, 180, 240, 300, 360]
FIRST = ['truth', 'radar', 'radar grown', 'newest', 'newest moved', 'most alike', 'mean', 'carried']      # the order in the files of the first fit
USED = ['truth', 'radar', 'newest moved', 'mean']         # hyper_moments.NAMES
# the UKV's rain rates and the rates the radar has as often, over the same land and hours (59 cases; the two halves of them agree)
UKV_RATES = [[0, .1, .2, .5, 1, 2, 4, 8, 16, 32, 160], [0, .05, .16, .45, .86, 1.67, 3.39, 6.75, 13.9, 28.6, 140]]


def make(leave=(), ridge=0.02):
    """The fit from every case but those named."""
    fs = [f for f in sorted(glob.glob(f'{D}/res/st_*.npz')) if not any(x in f for x in leave)]
    M = []
    for f in fs:
        z = np.load(f)
        k = [list(z['names'] if 'names' in z.files else FIRST).index(n) for n in USED]
        M.append(z['M'][:, :, k][:, :, :, k])
    M = np.stack(M)                                                      # [case][lead][piece][ingredient][ingredient]
    v = np.nansum(M[:, :, :, 0, 0], 2, keepdims=True)[..., None, None]
    S = np.nanmean(M / v, 0)
    X = [1, 2, 3]                                                        # the radar, the newest run moved, the mean
    W = np.zeros((len(LEADS), 7, 3))
    for i in range(len(LEADS)):
        for k in range(7):
            A = S[i, k][np.ix_(X, X)]
            W[i, k] = np.clip(np.linalg.solve(A + ridge * np.trace(A) / 3 * np.eye(3), S[i, k][X, 0]), 1e-4, None)
    Z = W.copy()
    Z[1:-1] = 0.25 * W[:-2] + 0.5 * W[1:-1] + 0.25 * W[2:]
    return dict(leads=LEADS, weights=[[[round(float(x), 4) for x in b] for b in a] for a in Z], radar_until=480,
                decisive=[4, 4, 4, 2.5, 1.5, 1, 1], one_run_below=3, ukv_from=[15, 45], ukv_rates=UKV_RATES, cases=len(fs))


if __name__ == '__main__':
    json.dump(make(), open(sys.argv[1], 'w'), indent=1)
