"""The equations of Hyper-Short 4's chances (nova/hyper/hyper4_chances.json), fitted on past situations.

    python hyper_chances.py read <worker> <workers>     the inputs and what happened, at a sample of places of every case
    python hyper_chances.py fit <out.json>              the equations, and how they do on cases they have not seen
    python hyper_chances.py storm                       how the chance of a storm does (it has no equation of its own here)

The cases (D:/TCM-NOVA/hyper3, made by its getset.py and getstorm.py): the radar, and the UKV runs that were out by then, at
random rainy hours since January 2025 (`cases`), at hours with lightning since 20 October 2026, when the archive of strikes
begins, and at hours picked blindly since then (`storms`). Rain is fitted on the first and the last, lightning on those since
20 October, each case weighed by how many hours it stands for. The strikes are those of both networks (strikes.json: [ms, lat, lon],
from the site's /api/lightning/strikes?uk=all). The chance of a storm that TCM NOVA gave then is that of its archived Main Runs, worked
out as today (px.npz, within40.py `chances`).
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
OUT = os.environ.get('HYPER4', 'D:/TCM-NOVA/hyper4')      # strikes.json, feat/
PX = os.environ.get('WITHIN40', 'D:/TCM-NOVA/winter/study/uk4') + '/px.npz'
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


class Nova:
    """The chance of a storm that the newest Main Run gave at any time, on Hyper-Short's grid."""

    def __init__(self, G):
        from nova.nova3 import combine_spec, settle
        q = np.load(PX)
        self.x, self.vt, self.run = settle(q['x'], combine_spec()['main']['top']), q['vt'], q['run']
        self.at = np.meshgrid((np.arange(G.ny) + .5) * G.dx / 8000 - .5, (np.arange(G.nx) + .5) * G.dx / 8000 - .5, indexing='ij')

    def __call__(self, t0, vt):
        """vt: s. The newest run out at t0 (an hour and a half after its start), between its two times round vt; None without one."""
        from scipy import ndimage
        r = self.run[(self.run <= t0 - 5400) & (self.run > t0 - 86400)]
        for run in np.unique(r)[::-1]:
            i = np.flatnonzero(self.run == run)
            a, b = i[self.vt[i] <= vt], i[self.vt[i] >= vt]
            if a.size and b.size:
                a, b = a[np.argmax(self.vt[a])], b[np.argmin(self.vt[b])]
                f = (vt - self.vt[a]) / (self.vt[b] - self.vt[a]) if b != a else 0
                z = ndimage.map_coordinates(self.x[a] * (1 - f) + self.x[b] * f, self.at, order=1, mode='nearest')
                return (1 / (1 + np.exp(-z))).astype(np.float32)
        return None


def read(w, W):
    from scipy import ndimage
    from pyproj import Transformer
    from nova import seen as SN
    from nova.grid import Grid
    from nova.nova3 import combine_spec
    from nova.hyper import chances as C, engine4 as E4
    G, G8 = Grid.get('gb1p5km'), Grid('gb8km', 'EPSG:27700', -230000.0, 0.0, 8000.0, 117, 157)
    nova, seen = Nova(G), combine_spec()['seen']
    s = np.array(json.load(open(f'{OUT}/strikes.json')))
    s = s[np.argsort(s[:, 0])]
    x, y = Transformer.from_crs('EPSG:4326', G.crs, always_xy=True).transform(s[:, 2], s[:, 1])
    raw, heard = np.stack([s[:, 0] / 1000, s[:, 1], s[:, 2]], 1), (s[0, 0] / 1000 + 3 * 3600, s[-1, 0] / 1000 - 9 * 3600)

    def within40(a, b):
        """On the 8 km cells: a strike within 40 km from a to b (s)."""
        k = (raw[:, 0] >= a) & (raw[:, 0] < b)
        n = np.ones((4 * (G8.ny + 16), 4 * (G8.nx + 16)), bool)
        i, j = np.floor(y[k] / 2000).astype(int) + 32, np.floor((x[k] + 230000) / 2000).astype(int) + 32
        ok = (i >= 0) & (j >= 0) & (i < n.shape[0]) & (j < n.shape[1])
        n[i[ok], j[ok]] = False
        d = ndimage.distance_transform_edt(n) * 2 if ok.any() else np.full(n.shape, np.inf)
        return d[32:4 * (G8.ny + 8):4, 32:4 * (G8.nx + 8):4] <= 40
    mid = (np.minimum(((np.arange(G8.ny) + .5) * 8000 / G.dx).astype(int), G.ny - 1), np.minimum(((np.arange(G8.nx) + .5) * 8000 / G.dx).astype(int), G.nx - 1))
    si, sj, st = (y - G.y0) / G.dx - 0.5, (x - G.x0) / G.dx - 0.5, s[:, 0] / 1000
    on = (si > -20) & (si < G.ny + 19.4) & (sj > -20) & (sj < G.nx + 19.4)      # as far out as their whole cells go below
    si, sj, st = si[on], sj[on], st[on]
    T = time.time()
    for name, f, kind in cases()[w::W]:
        out = f'{OUT}/feat/{name}.npz'
        if os.path.exists(out):
            continue
        z = np.load(f)
        r = z['radar'].astype(np.float32)
        R = {int(l): r[i] for i, l in enumerate(z['lead'])}
        U = [{int(l): a.astype(np.float32) for l, a in zip(z[f'u{i}_lead'], z[f'u{i}'])} for i in range(4) if f'u{i}' in z.files]
        t0 = datetime.strptime(name, '%Y%m%dT%H%M').replace(tzinfo=timezone.utc).timestamp()
        F = E4.Forecast([R[l] for l in range(-90, 1, 15)], U, seed=int(name[:8]))
        e, uk, strikes = f'{D}/storms/env_{name}.npz', None, None
        known = heard[0] <= t0 <= heard[1] and nova(t0, t0 + 6 * 3600) is not None
        if known and os.path.exists(e):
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
        if known:                                         # for the chance of a storm: on its own 8 km cells, with what the strikes seen say
            before = raw[(raw[:, 0] >= t0 - 3 * 3600) & (raw[:, 0] < t0)]
            u, v = (a[np.ix_(*mid)] * G.dx / 900 for a in (F.dx_, F.dy))
            init = datetime.fromtimestamp(t0, timezone.utc)
        rng = np.random.default_rng(int(t0) % 2 ** 31)
        S = {}
        for lead in LEADS + LATE:
            rain, d = F.rain(lead, detail=True)
            if lead in R:                                 # rain, where the radar saw what happened
                o = R[lead]
                at_seen = np.flatnonzero(np.isfinite(o))
                S[f'fss|{lead}'] = np.stack([fss_parts(a, o) for a in (rain, E4.unlog(d['radar']) if d['radar'] is not None else rain)])
                S[f'like|{lead}'] = np.corrcoef(E4.lograin(rain).ravel()[at_seen], E4.lograin(o).ravel()[at_seen])[0, 1]
                o = np.nan_to_num(o)
                at = rng.choice(at_seen, N, replace=False)
                for nm, mmh in MMH.items():
                    X = C.rain_inputs(d, rain, mmh)
                    ev = o >= mmh if nm == 'p_rain' else C.disc(o >= mmh, 10)
                    S[f'{nm}|{lead}|x'] = np.stack([a.ravel()[at] for a in X], 1)
                    S[f'{nm}|{lead}|o'] = ev.ravel()[at]
            if known and lead <= 360:
                p = nova(t0, t0 + 60 * lead)
                by = SN.numbers(seen, lead)
                M = SN.maps(before, init, lead / 60, G8, u, v, seen, by)
                heavy = C.share(d['radar'] >= float(np.log1p(80)), 40) if d['radar'] is not None else np.zeros(G.shape, np.float32)
                S[f'storm|{lead}'] = np.stack([C.log_odds(p)[np.ix_(*mid)], M['fresh'], M['near'], M['wide'], heavy[np.ix_(*mid)],
                                               within40(t0 + 60 * lead - 5400, t0 + 60 * lead + 5400), within40(max(t0, t0 + 60 * lead - 5400), t0 + 60 * lead + 5400)]).astype(np.float32)
            if uk is None or lead > 360:
                continue
            X = C.thunder_inputs(F, d, lead, strikes, uk, lead / 60, p)
            if X is None:
                continue
            for nm, km, mi in (('p_lightning', 10, 15),):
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
INFLATE = {'p_rain': 40.0, 'p_heavy_rain': 40.0, 'p_lightning': 40.0}      # neighbouring places tell the same story: this many count as one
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
    s = np.array(json.load(open(f'{OUT}/strikes.json')))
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


def sorted_out(files):
    """-> (what each case is by its own hour, how it was picked, its fold, how many hours one of each kind stands for)."""
    names = list(files)
    kinds = {n: str(files[n]['kind']) for n in names}
    for n in names:                                        # a case of the random set that has its lightning is a blind one
        if kinds[n] == 'random' and 'p_lightning|0|x' in files[n].files:
            kinds[n] = 'blind'
    picked = dict(kinds)                                   # rain is fitted on every case that was not picked for its lightning
    hours = struck_hours()[0]
    for n in names:
        if kinds[n] == 'blind' and int(datetime.strptime(n, '%Y%m%dT%H%M').replace(tzinfo=timezone.utc).timestamp() // 3600) in hours:
            kinds[n] = 'storm'                            # picked blindly, but its hour had lightning
    each = hours_each(kinds.values())
    print(len(names), 'cases:', {k: sum(v == k for v in picked.values()) for k in ('random', 'storm', 'blind')}, 'by their own hour:', {k: sum(v == k for v in kinds.values()) for k in ('random', 'storm', 'blind')}, 'hours each', {k: round(v, 1) for k, v in each.items()})
    return kinds, picked, days_apart(names), each


def storm():
    """The chance of a storm as Hyper-Short gives it (chances.storm) against TCM NOVA's alone, by lead; and whether how much heavy rain the
    radar shows near by, carried on, would add to it."""
    from nova import seen as SN
    from nova.nova3 import combine_spec
    seen = combine_spec()['seen']
    files = {os.path.basename(f)[:13]: np.load(f) for f in sorted(glob.glob(f'{OUT}/feat/2*.npz'))}
    kinds, _, fold, each = sorted_out(files)
    lo = lambda p: np.log(np.clip(p, 1e-6, 1 - 1e-6) / (1 - np.clip(p, 1e-6, 1 - 1e-6)))      # noqa: E731
    say = lambda s: f"log {s['log']:.3f} auc {s['auc']:.3f} said/came {s['bias']:.2f}"           # noqa: E731
    for lead in [x for x in LEADS if x <= 360]:
        P0, P1, O, W, H, G = [[] for _ in range(6)]
        for n, z in files.items():
            if f'storm|{lead}' not in z.files:
                continue
            p, fresh, near, wide, heavy, _, to_come = z[f'storm|{lead}']
            p = 1 / (1 + np.exp(np.log(999.0) - p))        # what chances.log_odds had made of it
            k = SN.numbers(seen, lead)
            q = SN.logit_of(lo(p), {'fresh': fresh, 'near': near, 'wide': wide}, k, seen)
            q = 1 / (1 + np.exp(-q))
            alone = 1 - (1 - p) ** (min(180, 90 + lead) / 180)                    # NOVA's is for all of the three hours, some of them over
            for a, b in zip((P0, P1, O, H, W, G), (alone, q, to_come, heavy, np.full(p.shape, each[kinds[n]] / p.size), np.full(p.shape, fold[n]))):
                a.append(np.asarray(b, np.float64).ravel())
        P0, P1, O, W, H, G = (np.concatenate(a) for a in (P0, P1, O, W, H, G))
        W *= len(W) / W.sum()
        X, r = np.stack([lo(P1), np.log1p(H / 0.002)], 1), np.empty(len(O))
        for f in np.unique(G):
            r[G == f] = pred(fit(X[G != f], O[G != f], W[G != f], None, 300.0), X[G == f])
        a = score(P0, O, W)
        print(f"T+{lead:3d} still to come {100 * a['rate']:4.1f} %  NOVA alone {say(a)} | with the strikes {say(score(P1, O, W))} | "
              f"and heavy rain, on days left out {say(score(r, O, W))}", flush=True)


def main(out, names4=('p_rain', 'p_heavy_rain', 'p_lightning')):
    files = {os.path.basename(f)[:13]: np.load(f) for f in sorted(glob.glob(f'{OUT}/feat/2*.npz'))}
    names = list(files)
    kinds, picked, _, each = sorted_out(files)
    keep = json.load(open(out)) if os.path.exists(out) else {}
    spec = {'made': time.strftime('%Y-%m-%d'), 'cases': {'rain': sum(k != 'storm' for k in picked.values()), 'storms': sum(k != 'random' for k in kinds.values())},
            'close_by': keep.get('close_by'),
            **{k: v for k, v in keep.items() if k in INFLATE and k not in names4}}
    for nm in names4:
        rain = nm in MMH
        use = [n for n in names if (picked[n] != 'storm' if rain else kinds[n] != 'random')]
        fold = days_apart(use)                                # (spread over the cases used: those with lightning lie close together)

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
        # the leads at which the carried radar still has a part, and those of the UKV alone: they have fewer inputs
        wide = {lead: next((files[n][f'{nm}|{lead}|x'].shape[1] for n in use if f'{nm}|{lead}|x' in files[n].files), 0) for lead in LEADS + ([420, 480, 600, 720] if rain else [])}
        most = max(wide.values())
        for kind, leads in (('radar', [x for x, k in wide.items() if k == most]), ('ukv', [x for x, k in wide.items() if 0 < k < most])):
            coef, skill, prior, held = [], [], None, {}
            for lead in leads:
                X, o, w, g = load(lead)
                if len(set(g)) < 5 or o.sum() < 30:
                    raise SystemExit(f'{nm} {lead}: too little to fit')
                q = np.empty(len(o))
                for k in sorted(set(g)):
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
        if nm == 'p_lightning':                            # and from the chance of a storm alone, for later on (chances.close_by)
            X, o, w, g = (np.concatenate(a) for a in zip(*(load(l) for l in LEADS if l >= 240)))
            c = fit(X[:, -1:], o, w, None, INFLATE[nm], l2=1e-3)
            spec['close_by'] = {'const': round(float(c[0]), 4), 'slope': round(float(c[1]), 4), 'checked': {k: round(v, 4) for k, v in score(pred(c, X[:, -1:]), o, w).items()}}
            print('close_by', spec['close_by'])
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
    elif sys.argv[1] == 'storm':
        storm()
    else:                                                # fit <out.json> [p_rain,p_lightning]: these alone, the others stay as they are
        main(sys.argv[2], *([tuple(sys.argv[3].split(','))] if len(sys.argv) > 3 else []))
