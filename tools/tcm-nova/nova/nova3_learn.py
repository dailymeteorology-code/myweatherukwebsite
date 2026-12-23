"""TCM NOVA 3 learns from its own forecasts, every night.

learn.py stores, for the day that has just ended, a sample of the cells of every Main Run frame that covered it: what
the equation read there (the low-CAPE index, the UKV's lightning, V5's chance, MUCAPE, how far ahead) and whether either
network, the Met Office's or Blitzortung, recorded lightning within 40 km of the cell and 90 minutes of the time (chance.py).
All the cells with lightning are kept, and one in seventeen of the others, weighted to stand for the rest: about a megabyte a day.
A day on which only one network could be read teaches nothing: it would make the forecast too low.

refit() then fits the equation again on the last 90 days. It starts from the shipped numbers (which rest on all of
2025 as well) and is pulled back towards them, so a quiet month cannot make it forget storms. The new numbers replace
the ones in force only if, fitted on the older two thirds of the days, they do better on the newest third.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import numpy as np

from . import nova3 as N3
from .calibrate import THIN
from .config import CAL_ERA, DATA
from .io_aws import log

TAG = 'n4'                            # learning/pairs/main-<day>.n4.npz (n3, to 23 December 2026: within 10 km + 0.35 km an hour, Met Office network alone)
KEEP = 0.06                           # the share of cells without lightning that is kept
FIELDS = {'low': 'p_lowcape', 'v5': 'p_thunder_uncal', 'cape': 'mu_cape', 't500': 't500', 'f_near': 'ukv_flash_share',
          'f_wide': 'ukv_flash_wide'}
MIN_DAYS, MIN_LIGHTNING_DAYS = 21, 8
CLUSTER = 60.0                        # neighbouring cells and hours are not independent: the sample counts for 1/60 of its size
PULL = 3.0                            # how firmly each number is held to the shipped one
MAX_ROWS = 4_000_000
PAIRS = DATA / 'learning' / 'pairs'


def sample(read, lead_h, event, rng):
    """read(field) -> that field of one frame, or None. `event`: the lightning mask. Rows for one frame, or None."""
    a = {k: read(f) for k, f in FIELDS.items()}
    if a['low'] is None or a['v5'] is None:
        return None
    t = lambda x: np.asarray(x, np.float32)[::THIN, ::THIN].ravel()                                   # noqa: E731
    o = np.asarray(event, bool)[::THIN, ::THIN].ravel()
    low, v5 = t(a['low']), t(a['v5'])
    ok = np.isfinite(low) & np.isfinite(v5) & (o | (rng.random(o.size) < KEEP))
    if not ok.any():
        return None
    out = {'o': o[ok], 'low': low[ok], 'v5': v5[ok], 'lead': np.full(int(ok.sum()), lead_h, np.float32),
           'cape': np.nan_to_num(t(a['cape'])[ok]) if a['cape'] is not None else np.zeros(int(ok.sum()), np.float32)}
    for k in ('f_near', 'f_wide', 't500'):
        out[k] = t(a[k])[ok] if a[k] is not None else np.full(int(ok.sum()), np.nan, np.float32)       # NaN: no UKV run reached it
    return out


def store(day, rows):
    """All of a day's frames -> its file."""
    rows = [r for r in rows if r]
    if not rows:
        return None
    PAIRS.mkdir(parents=True, exist_ok=True)
    f = PAIRS / f'main-{day}.{TAG}.npz'
    np.savez_compressed(f, era=CAL_ERA, **{k: np.concatenate([r[k] for r in rows]).astype(bool if k == 'o' else np.float16 if k in ('cape', 't500') else np.float32)
                                           for k in rows[0]})
    return f


def load(days):
    cut = (datetime.now(timezone.utc) - timedelta(days=days)).date().isoformat()
    files = [f for f in sorted(PAIRS.glob(f'main-20??-??-??.{TAG}.npz')) if f.name[5:15] >= cut]
    out, rng = {}, np.random.default_rng(3)
    for i, f in enumerate(files):
        z = np.load(f)
        if str(z['era']) != CAL_ERA:
            continue
        k = np.ones(len(z['o']), bool)
        lim = MAX_ROWS // max(1, len(files))
        if len(k) > lim:                                                       # lightning is never dropped
            share = lim / len(k)
            k = z['o'] | (rng.random(len(k)) < share)
        else:
            share = 1.0
        for name in ('o', 'low', 'v5', 'cape', 'lead', 'f_near', 'f_wide', 't500'):
            out.setdefault(name, []).append(z[name][k])
        out.setdefault('w', []).append(np.where(z['o'][k], 1.0, 1.0 / (KEEP * share)))
        out.setdefault('day', []).append(np.full(int(k.sum()), int(f.name[5:15].replace('-', ''))))
    return {k: np.concatenate(v) for k, v in out.items()} if out else None


def design(R, spec, names):
    """The equation's terms for the stored rows, through the live code (nova3.signals)."""
    near, wide = spec['sigmas_km']['flash'][0], spec['sigmas_km']['flash'][-1]
    has = np.isfinite(R['f_near'])
    S = N3.signals(spec, lead_h=R['lead'], low=N3.logit(R['low'], 1e-6), v5=R['v5'], cape=R['cape'],
                   flash={near: np.nan_to_num(R['f_near']), wide: np.nan_to_num(R['f_wide'])}, hail=None, t500=R['t500'])
    S['nouk'] = (~has).astype(np.float32)
    S['cold'] = S['cold'] * has                                                # it is about the UKV's part, where there is one
    X = np.empty((len(has), len(names)), np.float64)
    for j, n in enumerate(names):
        a = 1.0
        for q in n.split('*'):
            a = a * S[q]
        X[:, j] = a
    return X


def _loss(b, X, o, w, top=None):
    z = N3.settle(b[0] + X @ b[1:], top)
    return w * (np.logaddexp(0, z) - o * z)


def fit(X, o, w, prior, pull=PULL, iters=60, top=None):
    """Penalised logistic regression, each Newton step halved until the loss falls (so it cannot run away). top: the knee above which
    the equation's logit climbs more slowly (nova3.settle), kept as it is."""
    X1 = np.c_[np.ones(len(X)), X]
    b, D = prior.astype(float).copy(), np.r_[0.05, np.full(X.shape[1], pull)]
    total = lambda q: _loss(q, X, o, w, top).sum() / CLUSTER + 0.5 * (D * (q - prior) ** 2).sum()      # noqa: E731
    f = total(b)
    for _ in range(iters):
        z = X1 @ b
        p, s1 = N3.expit(N3.settle(z, top)), np.where(z > top['from'], top['slope'], 1.0) if top else 1.0
        g = X1.T @ (w * (p - o) * s1) / CLUSTER + D * (b - prior)
        H = (X1 * (w * p * (1 - p) * s1 ** 2)[:, None]).T @ X1 / CLUSTER + np.diag(D)
        s, a = np.linalg.solve(H, g), 1.0
        while a > 1e-6 and total(b - a * s) > f:
            a /= 2
        b = b - a * s
        f2 = total(b)
        if f - f2 < 1e-7 * max(1.0, abs(f)):
            break
        f = f2
    return b


def refit(days=90):
    """The nightly refit. Returns a record for the report; writes DATA/nova3_combine.json when the new numbers are better."""
    shipped, force = N3.shipped_spec(), N3.combine_spec()
    R = load(days)
    if R is None or not shipped:
        return {'applied': False, 'n_days': 0, 'why_not_applied': 'no days stored yet; the shipped equation stays'}
    ds = np.unique(R['day'])
    lit = np.unique(R['day'][R['o']])
    rec = {'n_days': int(len(ds)), 'n_lightning_days': int(len(lit))}
    if len(ds) < MIN_DAYS or len(lit) < MIN_LIGHTNING_DAYS:
        return dict(rec, applied=False, why_not_applied=f'{len(ds)} days, {len(lit)} with lightning, so far (needs {MIN_DAYS} and {MIN_LIGHTNING_DAYS}); the shipped equation stays')
    names = list(shipped['main']['coef'])
    vec = lambda s: np.r_[s['main']['const'], [s['main']['coef'].get(n, 0.0) for n in names]]            # noqa: E731
    X, o, w = design(R, shipped, names), R['o'].astype(float), R['w']
    cut, top = ds[len(ds) * 2 // 3], shipped['main'].get('top')
    old, new = R['day'] < cut, R['day'] >= cut
    trial = fit(X[old], o[old], w[old], vec(shipped), top=top)
    score = lambda b: float(_loss(b, X[new], o[new], w[new], top).sum() / w[new].sum())                 # noqa: E731
    a, b = score(trial), score(vec(force))
    brier = lambda q: float((w[new] * (N3.expit(N3.settle(q[0] + X[new] @ q[1:], top)) - o[new]) ** 2).sum() / w[new].sum())  # noqa: E731
    rec.update(test_days=[int(ds[ds >= cut][0]), int(ds[-1])], loss_test_new=a, loss_test_in_force=b, brier_test_new=brier(trial), brier_test_in_force=brier(vec(force)))
    if not a < b * 0.998:
        return dict(rec, applied=False, why_not_applied='not better than the numbers in force on the newest days')
    out = fit(X, o, w, vec(shipped), top=top)
    spec = dict(shipped, main=dict(shipped['main'], const=round(float(out[0]), 5), coef={n: round(float(c), 5) for n, c in zip(names, out[1:])}),
                fitted={'on': [int(ds[0]), int(ds[-1])], 'utc': datetime.now(timezone.utc).isoformat(), **rec})
    from .store import _write_json
    _write_json(N3.LIVE_FILE, spec)
    N3._C.clear()
    log(f'nova3: new equation from {len(ds)} days, loss {b:.6f} -> {a:.6f}')
    return dict(rec, applied=True)
