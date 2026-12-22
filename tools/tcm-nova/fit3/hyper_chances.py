"""The equations of Hyper-Short 3's chances (nova/hyper/hyper3_chances.json), fitted on past situations.

    python hyper_chances.py read <worker> <workers>     the inputs and what happened, at a sample of places of every case
    python hyper_chances.py fit <out.json>              the equations, and how they do on cases they have not seen

The cases (D:/TCM-NOVA/hyper3, made by its getset.py and getstorm.py): the radar, and the UKV runs that were out by then, at
random rainy hours since January 2025 (`cases`), at hours with lightning since 20 October 2026, when the archive of strikes
begins, and at hours picked blindly since then (`storms`). Rain is fitted on the first and the last, lightning on those since
20 October, each case weighed by how many hours it stands for.
"""
import glob
import json
import os
import sys
import time
from datetime import datetime, timezone
from types import SimpleNamespace

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
D = os.environ.get('HYPER3', 'D:/TCM-NOVA/hyper3')
LEADS = [0, 15, 30, 45, 60, 90, 120, 180, 240, 300, 360]
LATE = [420, 480, 600, 720]                                # the UKV alone
N = 3000                                                  # places a case and lead
MMH = {'p_rain': 0.2, 'p_heavy_rain': 8.0}


def cases():
    """[(name, file, kind)]: kind 'random', 'storm' or 'blind'."""
    storm = set(json.load(open(f'{D}/storm_times.json')))
    out = [(os.path.basename(f)[:13], f, 'random') for f in sorted(glob.glob(f'{D}/cases/2*T????.npz'))]
    return out + [(os.path.basename(f)[:13], f, 'storm' if os.path.basename(f)[:13] in storm else 'blind') for f in sorted(glob.glob(f'{D}/storms/2*T????.npz'))]


MMH_FSS, KM_FSS = (0.2, 1.0, 4.0, 10.0), (0, 5, 15)


def fss_parts(f, o):
    """[rate][half width][4]: what the fractions skill score is made of, where the radar saw: the squared difference of the
    shares, the sum of their squares, the forecast's area and the radar's."""
    from scipy import ndimage
    seen = np.isfinite(o)
    out = np.zeros((len(MMH_FSS), len(KM_FSS), 4))
    for i, t in enumerate(MMH_FSS):
        a, b = ((f >= t) & seen).astype(np.float32), ((np.nan_to_num(o) >= t) & seen).astype(np.float32)
        for j, km in enumerate(KM_FSS):
            n = 2 * int(round(km / 1.5)) + 1
            p, q = (a, b) if n == 1 else (ndimage.uniform_filter(x, n, mode='constant') for x in (a, b))
            out[i, j] = ((p - q) ** 2).mean(), (p * p).mean() + (q * q).mean(), a.sum(), b.sum()
    return out


def read(w, W):
    import numba
    numba.set_num_threads(2)
    from scipy import ndimage
    from pyproj import Transformer
    from nova.grid import Grid
    from nova.hyper import chances as C, engine3 as E3
    from hyper_weights import make
    G = Grid.get('gb1p5km')
    s = np.array(json.load(open(f'{D}/strikes.json')))
    x, y = Transformer.from_crs('EPSG:4326', G.crs, always_xy=True).transform(s[:, 2], s[:, 1])
    si, sj, st = (y - G.y0) / G.dx - 0.5, (x - G.x0) / G.dx - 0.5, s[:, 0] / 1000
    on = (si > -20) & (si < G.ny + 19.4) & (sj > -20) & (sj < G.nx + 19.4)      # as far out as their whole cells go below
    si, sj, st = si[on], sj[on], st[on]
    T = time.time()
    for name, f, kind in cases()[w::W]:
        out = f'{D}/feat/{name}.npz'
        if os.path.exists(out):
            continue
        z = np.load(f)
        r = z['radar'].astype(np.float32)
        R = {int(l): r[i] for i, l in enumerate(z['lead'])}
        U = [{int(l): a.astype(np.float32) for l, a in zip(z[f'u{i}_lead'], z[f'u{i}'])} for i in range(4) if f'u{i}' in z.files]
        F = E3.Forecast([R[l] for l in range(-90, 1, 15)], U, fit=make([name]))       # weights that have not seen this case
        t0 = datetime.strptime(name, '%Y%m%dT%H%M').replace(tzinfo=timezone.utc).timestamp()
        e, uk, strikes = f'{D}/storms/env_{name}.npz', None, None
        if os.path.exists(e):
            q = np.load(e)
            uk = SimpleNamespace(cycles=[0, 1, 2, 3], flash={}, cape={})
            for k in q.files:
                a, i, h = k.split('|')
                if a == 'flash':
                    uk.flash[(int(i), int(h))] = q[k].astype(np.float32)
                else:
                    uk.cape[int(h)] = q[k].astype(np.float32)
            k = (st > t0 - 3600) & (st <= t0 + 300)
            strikes = C.Strikes(list(zip((t0 - st[k]) / 60, si[k], sj[k])), F)
        rng = np.random.default_rng(int(t0) % 2 ** 31)
        S = {}
        for lead in LEADS + LATE:
            rain, d = F.rain(lead, detail=True)
            if lead in R:                                 # rain, where the radar saw what happened
                o = R[lead]
                seen = np.flatnonzero(np.isfinite(o))
                S[f'fss|{lead}'] = np.stack([fss_parts(a, o) for a in (rain, E3.unlog(d['radar']) if d['radar'] is not None else rain)])
                S[f'like|{lead}'] = np.corrcoef(E3.lograin(rain).ravel()[seen], E3.lograin(o).ravel()[seen])[0, 1]
                o = np.nan_to_num(o)
                at = rng.choice(seen, N, replace=False)
                for nm, mmh in MMH.items():
                    X = C.rain_inputs(d, rain, mmh)
                    ev = o >= mmh if nm == 'p_rain' else C.disc(o >= mmh, 10)
                    S[f'{nm}|{lead}|x'] = np.stack([a.ravel()[at] for a in X], 1)
                    S[f'{nm}|{lead}|o'] = ev.ravel()[at]
            if uk is None or lead > 360:
                continue
            X = C.thunder_inputs(F, d, lead, strikes, uk, lead / 60)
            if X is None:
                continue
            for nm, km, mi in (('p_thunder', 15, 30), ('p_lightning', 10, 15)):
                m = np.zeros((G.ny + 40, G.nx + 40), bool)
                k = np.abs(st - (t0 + lead * 60)) <= mi * 60
                m[np.rint(si[k]).astype(int) + 20, np.rint(sj[k]).astype(int) + 20] = True
                ev = C.disc(m, km)[20:-20, 20:-20]
                hit, no = np.flatnonzero(ev), np.flatnonzero(~ev)
                # half the places where it struck near by, and a weight that puts that right
                a = rng.choice(hit, min(N // 2, hit.size), replace=False) if hit.size else hit
                b = rng.choice(no, N, replace=False)
                at = np.concatenate([a, b])
                S[f'{nm}|{lead}|x'] = np.stack([q.ravel()[at] for q in X], 1)
                S[f'{nm}|{lead}|o'] = ev.ravel()[at]
                S[f'{nm}|{lead}|w'] = np.concatenate([np.full(a.size, hit.size / max(a.size, 1)), np.full(b.size, no.size / b.size)]) / ev.size
        np.savez(out, kind=kind, **S)
        print(name, kind, 'strikes' if uk else '', f'{time.time() - T:.0f} s', flush=True)


# ── the equations ────────────────────────────────────────────────────────────────
INFLATE = {'p_rain': 40.0, 'p_heavy_rain': 40.0, 'p_thunder': 40.0, 'p_lightning': 40.0}      # neighbouring places tell the same story: this many count as one
# (200 and 800 did no better on the lightning of cases left out; nor did drawing the chances in by what those cases ask for)
FOLDS = 8


def loglik(b, A, o, w, ridge, prior, many):
    z = A @ b
    p = 1 / (1 + np.exp(-np.clip(z, -30, 30)))
    f = float((w * (np.logaddexp(0, z) - o * z)).sum()) / many + 0.5 * float((ridge * (b - prior) ** 2).sum())
    return f, A.T @ (w * (p - o)) / many + ridge * (b - prior)


def fit(X, o, w, prior=None, many=40.0, l2=2.0):
    """A logistic equation [constant, coefficients]. No coefficient below zero: more rain or lightning near by never makes any less
    likely, which also keeps inputs that go together from being played off against each other. `prior`: the equation of the lead
    before, to which this one is pulled, so that a chance does not jump from frame to frame."""
    from scipy.optimize import minimize
    m = np.average(X, axis=0, weights=w)
    s = np.sqrt(np.average((X - m) ** 2, axis=0, weights=w)) + 1e-3
    A = np.concatenate([np.ones((len(X), 1)), (X - m) / s], 1).astype(np.float64)
    p0 = np.clip(np.average(o, weights=w), 1e-6, 1 - 1e-6)
    lo = np.log(p0 / (1 - p0))
    b0 = np.r_[lo, np.zeros(X.shape[1])] if prior is None else np.r_[lo, prior[1:] * s]
    ridge = np.r_[1e-3, np.full(X.shape[1], l2)]
    r = minimize(loglik, np.r_[lo, np.maximum(b0[1:], 0.05)], args=(A, o.astype(np.float64), w, ridge, b0, many), jac=True, method='L-BFGS-B',
                 bounds=[(None, None)] + [(0, None)] * X.shape[1], options={'maxiter': 400})
    c = np.empty(len(r.x))
    c[1:] = r.x[1:] / s
    c[0] = r.x[0] - (c[1:] * m).sum()
    return c


def pred(c, X):
    return 1 / (1 + np.exp(-np.clip(c[0] + X @ c[1:], -14, 14)))


def auc(p, o, w):
    i = np.argsort(p, kind='stable')
    p, o, w = p[i], o[i], w[i]
    _, first = np.unique(p, return_index=True)
    hit, no = np.add.reduceat(w * o, first), np.add.reduceat(w * (1 - o), first)
    below = np.cumsum(no) - no
    return float((hit * (below + no / 2)).sum() / max(hit.sum() * no.sum(), 1e-12))


def score(p, o, w):
    """How much better than always saying the usual chance (log score and Brier score), how well it ranks, and its mean over what came."""
    r = np.average(o, weights=w)
    q = np.clip(p, 1e-6, 1 - 1e-6)
    ll = -np.average(o * np.log(q) + (1 - o) * np.log(1 - q), weights=w)
    base = -(r * np.log(r) + (1 - r) * np.log(1 - r))
    return {'log': 1 - ll / base, 'brier': 1 - np.average((p - o) ** 2, weights=w) / (r * (1 - r)), 'auc': auc(p, o, w), 'bias': float(np.average(p, weights=w) / r), 'rate': float(r)}


def days_apart(names):
    """Fold of each case; cases of one day, or the next, stay together."""
    from datetime import date
    out, last, k = {}, None, -1
    for n in sorted(names):
        d = date(int(n[:4]), int(n[4:6]), int(n[6:8])).toordinal()
        if last is None or d - last > 1:
            k += 1
        last = d
        out[n] = k % FOLDS
    return out


def struck_hours():
    """The hours since the epoch with three strikes or more over the area, and how many hours the archive covers."""
    s = np.array(json.load(open(f'{D}/strikes.json')))
    t, lat, lon = s[:, 0] / 3.6e6, s[:, 1], s[:, 2]
    on = (lat > 49.6) & (lat < 60.5) & (lon > -10.6) & (lon < 2.4)
    hours, n = np.unique(np.floor(t[on]), return_counts=True)
    return {int(h) for h in hours[n >= 3]}, float(t.max() - t.min())


def hours_each(kinds):
    """How many hours a case stands for: those of an hour with lightning share the hours that had some, the others the rest."""
    hours, every = struck_hours()
    storm = len(hours)
    a, b = sum(k == 'storm' for k in kinds), sum(k == 'blind' for k in kinds)
    return {'storm': storm / max(a, 1), 'blind': RAINY * (every - storm) / max(b, 1), 'random': 0.0}


RAINY = 0.55                                             # the part of all hours with rain enough to be picked


def main(out, names4=('p_rain', 'p_heavy_rain', 'p_thunder', 'p_lightning')):
    files = {os.path.basename(f)[:13]: np.load(f) for f in sorted(glob.glob(f'{D}/feat/2*.npz'))}
    names = list(files)
    kinds = {n: str(files[n]['kind']) for n in names}
    # a case of the random set that has its lightning files is a blind one
    for n in names:
        if kinds[n] == 'random' and f'p_thunder|0|x' in files[n].files:
            kinds[n] = 'blind'
    picked = dict(kinds)                                   # rain is fitted on every case that was not picked for its lightning
    hours = struck_hours()[0]
    for n in names:
        if kinds[n] == 'blind' and int(datetime.strptime(n, '%Y%m%dT%H%M').replace(tzinfo=timezone.utc).timestamp() // 3600) in hours:
            kinds[n] = 'storm'                            # picked blindly, but its hour had lightning
    fold = days_apart(names)
    each = hours_each(kinds.values())
    print(len(names), 'cases:', {k: sum(v == k for v in picked.values()) for k in ('random', 'storm', 'blind')}, 'by their own hour:', {k: sum(v == k for v in kinds.values()) for k in ('random', 'storm', 'blind')}, 'hours each', {k: round(v, 1) for k, v in each.items()})
    keep = json.load(open(out)) if os.path.exists(out) else {}
    spec = {'made': time.strftime('%Y-%m-%d'), 'cases': {'rain': sum(k != 'storm' for k in picked.values()), 'storms': sum(k != 'random' for k in kinds.values())},
            'from_nova3': keep.get('from_nova3') or {'km': [12, 14, 18], 'p_thunder': [0.497, 0.408, 0.28], 'p_lightning': [0.143, 0.118, 0.081]},
            **{k: v for k, v in keep.items() if k in INFLATE and k not in names4}}
    for nm in names4:
        rain = nm in MMH
        use = [n for n in names if (picked[n] != 'storm' if rain else kinds[n] != 'random')]

        def load(lead):
            X, o, w, g = [], [], [], []
            for n in use:
                z = files[n]
                if f'{nm}|{lead}|x' not in z.files:
                    continue
                x = z[f'{nm}|{lead}|x'].astype(np.float64)
                if not np.isfinite(x).all():
                    continue
                X.append(x)
                o.append(z[f'{nm}|{lead}|o'].astype(np.float64))
                a = np.full(len(x), 1.0 / len(x)) if rain else z[f'{nm}|{lead}|w'].astype(np.float64)
                w.append(a * (1.0 if rain else each[kinds[n]]))
                g.append(np.full(len(x), fold[n]))
            w = np.concatenate(w)
            X = np.concatenate(X)
            return X, np.concatenate(o), w * len(w) / w.sum(), np.concatenate(g)
        spec[nm] = {}
        for kind, leads in (('radar', LEADS + ([420] if rain else [])), ('ukv', [480, 600, 720] if rain else [])):
            coef, skill, prior, held = [], [], None, {}
            for lead in leads:
                X, o, w, g = load(lead)
                if len(set(g)) < FOLDS or o.sum() < 30:
                    raise SystemExit(f'{nm} {lead}: too little to fit')
                q = np.empty(len(o))
                for k in range(FOLDS):
                    c = fit(X[g != k], o[g != k], w[g != k], held.get(k), INFLATE[nm])
                    held[k] = c
                    q[g == k] = pred(c, X[g == k])
                prior = fit(X, o, w, prior, INFLATE[nm])
                z = score(q, o, w)
                coef.append([round(float(v), 4) for v in prior])
                skill.append({k: round(v, 4) for k, v in z.items()})
                print(f'{nm:13s} {lead:4d} min', ' '.join(f'{k} {v:.3f}' for k, v in z.items()), '|', ' '.join(f'{v:.2f}' for v in prior), flush=True)
            if leads:
                spec[nm][kind] = {'leads': leads, 'coef': coef}
                spec[nm].setdefault('checked', []).extend(dict(lead=l, **z) for l, z in zip(leads, skill))
        spec[nm]['skill'] = [z['brier'] for z in spec[nm]['checked']]
        if 'ukv' not in spec[nm]:
            spec[nm]['ukv'] = spec[nm]['radar']
    json.dump(spec, open(out, 'w'), indent=1)
    # how like the radar the forecast is, by lead: the honesty of the "how much to trust this" on the screens
    rows = {}
    for n in names:
        if picked[n] == 'storm':
            continue
        for k in files[n].files:
            if k.startswith('like|'):
                rows.setdefault(int(k[5:]), []).append(float(files[n][k]))
    print('likeness', {l: round(float(np.nanmean(v)), 3) for l, v in sorted(rows.items())})
    fs = {}
    for n in names:
        if picked[n] != 'storm':
            for k in files[n].files:
                if k.startswith('fss|'):
                    fs.setdefault(int(k[4:]), []).append(files[n][k])
    for i, t in enumerate(MMH_FSS):
        for j, km in enumerate(KM_FSS):
            v = {l: np.mean([a[:, i, j] for a in x], 0) for l, x in sorted(fs.items())}
            print(f'FSS {t} mm/h +-{km} km  new', ' '.join(f'{1 - a[0, 0] / max(a[0, 1], 1e-9):.3f}' for a in v.values()), '| radar alone', ' '.join(f'{1 - a[1, 0] / max(a[1, 1], 1e-9):.3f}' for a in v.values()))


if __name__ == '__main__':
    if sys.argv[1] == 'read':
        read(int(sys.argv[2]), int(sys.argv[3]))
    else:                                                # fit <out.json> [p_thunder,p_lightning]: these alone, the others stay as they are
        main(sys.argv[2], *([tuple(sys.argv[3].split(','))] if len(sys.argv) > 3 else []))
