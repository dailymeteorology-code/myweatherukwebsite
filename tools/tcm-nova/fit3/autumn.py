"""What the autumn's runs knew of the UK equation's numbers, as one small table for the nightly learning (nova/nightly/learn.py).

    python autumn.py            -> ../nova/nightly/autumn.json

The table is the information (the second derivative of the loss) of the 433,795 rows the shipped numbers were fitted on, at those numbers, with
sixty neighbouring places and hours counted as one. To be made again whenever nova3_combine.json gets new numbers for `main`."""
import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from nova import nova3 as N3                               # noqa: E402
from nova.nightly import force, learn                      # noqa: E402

UK4 = Path('D:/TCM-NOVA/winter/study/uk4')


def main():
    spec = N3.shipped_spec()
    z = np.load(UK4 / 'c_all2.npz')
    with np.errstate(all='ignore'):
        import warnings
        warnings.simplefilter('ignore')
        U = np.nanmean(z['U'], 1)
    names = list(spec['main']['coef'])
    X = learn.signals({'low': N3.expit(z['low']), 'v5': z['raw'], 'cape': z['cape'], 't500': np.load(UK4 / 't5rows.npy'), 'near': U[:, 1], 'wide': U[:, 3], 'lead': z['lead']}, spec)
    w, vt, o = z['w'].astype(float), z['vt'], np.load(UK4 / 'near.npy') <= 40
    b, top = learn.vector(spec), spec['main']['top']
    x = b[0] + X @ b[1:]
    p, s = N3.expit(N3.settle(x, top)), np.where(x > top['from'], top['slope'], 1.0)
    X1 = np.c_[np.ones(len(X)), X]
    H = (X1 * (w * p * (1 - p) * s ** 2)[:, None]).T @ X1 / learn.CLUSTER
    days = len(np.unique(vt // 86400))
    out = {'base': force.base_of(spec), 'names': ['const', *names], 'rows': len(o), 'runs': len(np.unique(z['run'])), 'days': days,
           'per_day': round(float(w.sum() / learn.CLUSTER / days), 1), 'said': round(float(np.average(p, weights=w)), 5), 'came': round(float(np.average(o, weights=w)), 5),
           'H': [[float(f'{v:.6g}') for v in r] for r in H]}
    learn.AUTUMN.write_text(json.dumps(out, separators=(',', ':')) + '\n')
    print({k: v for k, v in out.items() if k != 'H'})
    print('sure to within', dict(zip(out['names'], np.sqrt(np.diag(np.linalg.inv(H))).round(3))))


if __name__ == '__main__':
    main()
