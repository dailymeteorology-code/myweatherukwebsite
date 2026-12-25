"""TCM NOVA's thunder chance as lightning within 40 km (25 miles) in three hours, and at any time of a day (23 December 2026).

Until then the equation spoke of 10 km + 0.35 km an hour ahead, was fitted to the Met Office network alone and read 1 to 4 % on days
with hundreds of strikes. This fits it again to both networks at one yardstick, the one the risk levels were made for, and works out
what goes with it: the chance within 10 km, the whole day's, and what the strikes seen just before a run add to its first two maps.

    WITHIN40=<folder> python within40.py rows | equation | maps | chances | near10 | days | misses | carry | seen_rows | seen 0 | seen 1

The folder starts with `strikes/<date>.json`, one file a day from the site's own record of both networks
(/api/lightning/strikes?day=<date>&region=uk&uk=all). The signals are those of the first fit, from D:/TCM-NOVA/winter: the joined table
of 93 archived Main Runs (c_all2.npz, build_c.py; t5rows.npy, t500_rows.py) and the pieces it was made from (fit-data/, ukvC/).
Every score is of weeks the numbers have not seen. What they print goes into nova/nova3_combine.json by hand: `main`, `top`,
`within_10km`, `day`, `seen`. The code that uses it: nova/nova3.py, chance.py, seen.py.
"""
import glob
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
from pyproj import Transformer
from scipy import ndimage

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
from fitlib import expit, fit  # noqa: E402
from nova import seen as SE  # noqa: E402

DIR = os.environ.get('WITHIN40', 'D:/TCM-NOVA/winter/study/uk4').rstrip('/') + '/'
WINTER = 'D:/TCM-NOVA/winter/'
LONDON = ZoneInfo('Europe/London')
NY, NX, CELL = 157, 117, 8.0                              # the 8 km lattice of the first fit, from (-230000, 0) on the British National Grid
PAD = 40
SIGNALS = ['low', 'low*cold', 'fw20', 'fw80', 'nouk', 'low*nouk', 'lead', 'low*lead', 'fw20*lead', 'v5', 'v5*lead', 'cape', 'cape*lead']
NAMES = {'fw20': 'flash20warm', 'fw80': 'flash80warm'}    # what nova3_combine.json calls them
# the equation before (engine nova-v5-3.1: every day of 2025, then autumn 2026), which the new one is pulled towards; without what it added
# for the hours ahead, since the yardstick no longer widens with them
BEFORE = {'const': -5.8739, 'low': 0.7061, 'low*cold': 0.6229, 'fw20': 0.2097, 'fw80': 0.4091, 'nouk': 0.5538, 'low*nouk': 0.1117,
          'fw20*lead': 0.1134, 'v5': 0.0406, 'v5*lead': 0.2498}
WIDER = 1.6                                               # ... raised by this much, for the wider yardstick
SHIFT, TOP, SLOPE = 0.25, -1.45, 0.6                      # what the whole maps asked for after the rows (`chances`): a little more, and less sure above 19 %
THIN = slice(None, None, 2)                               # neighbouring cells say the same twice
TO = Transformer.from_crs('EPSG:4326', 'EPSG:27700', always_xy=True)
_strikes = None


def say(b, names):
    return {'const': round(float(b[0]), 4), 'coef': {'*'.join(NAMES.get(q, q) for q in n.split('*')): round(float(c), 4) for n, c in zip(names, b[1:])}}


def load(name):
    with np.load(DIR + name) as z:
        return {k: z[k] for k in z.files}


def strikes():
    """Every strike of both networks, in order: time (s), x, y (m)."""
    global _strikes
    if _strikes is None:
        a = np.concatenate([np.array(json.load(open(f))['strikes'], float).reshape(-1, 4) for f in sorted(glob.glob(DIR + 'strikes/20??-??-??.json'))])
        a = a[np.argsort(a[:, 0])]
        _strikes = (a[:, 0] / 1000, *TO.transform(a[:, 2], a[:, 1]))
    return _strikes


def dist(t0, t1):
    """km from every cell of the map to the nearest strike of [t0, t1); inf without one."""
    t, x, y = strikes()
    a, b = np.searchsorted(t, [t0, t1])
    n = np.ones((4 * (NY + 16), 4 * (NX + 16)), bool)
    i, j = np.floor(y[a:b] / 2000).astype(int) + 32, np.floor((x[a:b] + 230000) / 2000).astype(int) + 32
    ok = (i >= 0) & (j >= 0) & (i < n.shape[0]) & (j < n.shape[1])
    n[i[ok], j[ok]] = False
    if n.all():
        return np.full((NY, NX), np.inf, np.float32)
    return (ndimage.distance_transform_edt(n) * 2)[32:4 * (NY + 8):4, 32:4 * (NX + 8):4].astype(np.float32)


# ── scores ───────────────────────────────────────────────────────────────────

def score(p, o, w=None):
    w = np.ones(len(p)) if w is None else w
    p, o = p.astype(float), o.astype(float)
    r = np.average(o, weights=w)
    q, base = np.clip(p, 1e-6, 1 - 1e-6), -(r * np.log(r) + (1 - r) * np.log(1 - r))
    i = np.argsort(p, kind='stable')
    yes, no = (w * o)[i], (w * (1 - o))[i]
    auc = (yes * (np.cumsum(no) - no / 2)).sum() / (yes.sum() * no.sum())
    return (f'came {100 * r:.2f} %, said/came {np.average(p, weights=w) / r:.2f}, AUC {auc:.3f}, Brier skill {1 - np.average((p - o) ** 2, weights=w) / (r * (1 - r)):+.3f}, '
            f'log skill {1 + np.average(o * np.log(q) + (1 - o) * np.log(1 - q), weights=w) / base:+.3f}')


def said_came(p, o, w=None, e=(0, .005, .02, .05, .1, .15, .2, .3, .4, .5, .6, .8, 1.01)):
    w, k = np.ones(len(p)) if w is None else w, np.digitize(p, e) - 1
    return '  '.join(f'{100 * np.average(p[s], weights=w[s]):.1f}->{100 * np.average(o[s], weights=w[s]):.1f}' for b in range(len(e) - 1) if (s := k == b).sum() > 60)


def weeks(vt, t0):
    return ((vt // 86400).astype(int) - int(t0 // 86400)) // 7


def left_out(X, o, week, use=None, **kw):
    """The chance of every row from an equation fitted without its week, and the equation from all of them."""
    use, p = np.ones(len(o), bool) if use is None else use, np.empty(len(o))
    wt = kw.pop('wt', None)
    for k in np.unique(week):
        tr = use & (week != k)
        b = fit(X[tr], o[tr].astype(float), wt=None if wt is None else wt[tr], **kw)
        p[week == k] = b[0] + X[week == k] @ b[1:]
    return p, fit(X[use], o[use].astype(float), wt=None if wt is None else wt[use], **kw)


# ── the equation ─────────────────────────────────────────────────────────────

def logit(p, lo=1e-4):
    p = np.clip(p, lo, 1 - lo)
    return np.log(p / (1 - p))


def signals(low, v5, cape, f20, f80, t500, lead):
    """The equation's signals by name, from the index (a logit), V5's chance, MUCAPE, the UKV's lightning at two spreads, T500 (C), hours ahead."""
    full = np.clip((np.where(np.isfinite(t500), t500, -25.) + 40) / 15, 0, 1)
    has = np.isfinite(f20)
    grown = lambda a, e: np.log(e + np.clip(np.nan_to_num(a), 0, None)) - np.log(e)      # noqa: E731
    return {'low': np.clip(np.nan_to_num(low, nan=-9.21), -9.21, 6) + 5, 'v5': logit(np.nan_to_num(v5)) + 5, 'cape': np.sqrt(np.clip(np.nan_to_num(cape), 0, None)) / 10,
            'lead': np.broadcast_to(np.asarray(lead, float) / 48, low.shape), 'nouk': (~has).astype(float), 'cold': (1 - full) * has,
            'fw20': grown(f20, 1e-3) * full, 'fw80': grown(f80, 3e-4) * full}


def product(s, name):
    a = 1.
    for q in name.split('*'):
        a = a * s[q]
    return a


def tempered(x):
    return np.where(x > TOP - SHIFT, TOP + SLOPE * (x - (TOP - SHIFT)), x + SHIFT)


def table():
    """The archived runs' cells: signals (n, 13), km to the nearest strike of the three hours round each, weight, week, lead."""
    r, near = load('c_all2.npz'), np.load(DIR + 'near.npy')
    with np.errstate(all='ignore'):
        u = np.nanmean(r['U'], 1)                         # the UKV's last five runs, spread over 8, 20, 40 and 80 km
    s = signals(r['low'], r['raw'], r['cape'], u[:, 1], u[:, 3], np.load(DIR + 't5rows.npy'), r['lead'])
    return np.stack([product(s, n) for n in SIGNALS], 1).astype('f4'), near, r['w'].astype(float), weeks(r['vt'], r['vt'].min()), r['lead']


def before():
    return np.r_[BEFORE['const'] + WIDER, [BEFORE.get(n, 0.) for n in SIGNALS]]


def rows():
    r = load('c_all2.npz')
    odd = np.round(r['lead'] / 3).astype(int) % 2         # a frame's cells are every other one of the lattice, starting one on in every second frame
    i, j = 2 * (r['cell'] // 59) + odd, 2 * (r['cell'] % 59) + odd
    ok, d = (i < NY) & (j < NX), np.full(len(i), np.inf, np.float32)
    for v in np.unique(r['vt']):
        m = ok & (r['vt'] == v)
        d[m] = dist(v - 5400, v + 5400)[i[m], j[m]]
    np.save(DIR + 'near.npy', d)
    print(len(strikes()[0]), 'strikes;', *(f'within {km} km {100 * np.average(d <= km, weights=r["w"]):.3f} %' for km in (10, 25, 40)))


def equation():
    X, near, w, wk, lead = table()
    o = near <= 40
    p, b = left_out(X, o, wk, wt=w, l2=3., prior=before(), inf=60.)
    p = expit(p)
    print('all    ', score(p, o, w), '\n        said->came', said_came(p, o, w))
    for a, z in ((0, 24), (24, 54), (54, 99)):
        m = (lead >= a) & (lead < z)
        print(f'{a}-{z} h', score(p[m], o[m], w[m]))
    b[0] += SHIFT
    print(json.dumps({'main': {**say(b, SIGNALS), 'top': {'from': TOP, 'slope': SLOPE}}}))


# ── whole maps ───────────────────────────────────────────────────────────────

def _hour(kind, run, lead, kept={}):                      # noqa: B006 (kept on purpose: a run's hours are asked for one after another)
    k = f'{run:%Y%m%d%H}'
    if k not in kept:
        if len(kept) > 12:
            kept.pop(next(iter(kept)))
        try:
            kept[k] = np.load(WINTER + f'ukvC/{k}.npz')['fa'].astype('f4')
        except Exception:
            kept[k] = None
    a = kept[k]
    return a[lead - 1] if a is not None and 1 <= lead <= 54 and np.isfinite(a[lead - 1]).any() else None


def _gfs(init):
    """The GFS a run had: (hours after its cycle, fields, the cycle)."""
    at = init - timedelta(hours=4)
    at = at.replace(hour=at.hour // 6 * 6, minute=0, second=0, microsecond=0)
    f = WINTER + f'fit-data/gfs26/{at:%Y%m%d%H}.npz'
    return (*(lambda g: (g['f'].astype(float), g['a']))(np.load(f)), at) if os.path.exists(f) else None


def _one_map(name):
    import gfs_get as G
    from combine import GI, GJ
    from nova import ukv_flash as UF
    if os.path.exists(DIR + 'maps/' + name):
        return
    z, q = np.load(WINTER + 'fit-data/pairs/' + name), np.load(WINTER + 'fit-data/c_all33/' + name)
    ix, init = q['idx'], datetime.fromisoformat(str(z['init'])).astimezone(timezone.utc)
    lag, inner, nothing = UF.Lagged(init), slice(UF.EX, -UF.EX), np.full((NY, NX), np.nan, 'f4')
    lag.hour = _hour
    hours, a, cyc = _gfs(init)
    t5 = a[:, G.NAMES.index('t500')].astype('f4')
    t5 = t5 - 273.15 if np.nanmean(t5) > 100 else t5
    out = {k: [] for k in ('v5', 'cape', 'f20', 'f80', 't500')}
    for i in ix:
        raw, cal, t = z['p_thunder_uncal'][i].astype('f4'), str(z['cal'][i]), float(z['vt'][i])
        out['v5'].append(raw if np.isfinite(raw).any() else z['p_thunder'][i].astype('f4') if 'uncal' in cal or not cal else nothing)
        out['cape'].append(z['mu_cape'][i].astype('f4'))
        s = lag.at('flash', datetime.fromtimestamp(t, timezone.utc))
        for km in (20, 80):
            out[f'f{km}'].append(UF.spread(s, km)[inner, inner] if any(x is not None for x in s) else nothing)
        h = np.clip((t - cyc.timestamp()) / 3600, hours[0], hours[-1])
        k = int(np.clip(np.searchsorted(hours, h) - 1, 0, len(hours) - 2))
        f = (h - hours[k]) / (hours[k + 1] - hours[k])
        out['t500'].append(ndimage.map_coordinates(t5[k] * (1 - f) + t5[k + 1] * f, [GI, GJ], order=1, mode='nearest'))
    np.savez(DIR + 'maps/' + name, low=q['full'].astype('f4'), lead=z['lead'][ix], vt=z['vt'][ix], init=init.timestamp(), **{k: np.array(v, 'f4') for k, v in out.items()})


def maps():
    import multiprocessing as mp
    os.makedirs(DIR + 'maps', exist_ok=True)
    names = sorted(os.path.basename(f) for f in glob.glob(WINTER + 'fit-data/c_all33/*.npz') if os.path.exists(WINTER + 'fit-data/pairs/' + os.path.basename(f)))
    with mp.Pool(2) as p:
        for n, _ in enumerate(p.imap(_one_map, names)):
            if n % 10 == 0:
                print(n, 'of', len(names), flush=True)


def chances():
    """px.npz: every archived run's chance as whole maps, each week by an equation that has not seen it. Then how sure it may be at the top."""
    X, near, w, wk, _ = table()
    o, prior, first = (near <= 40).astype(float), before(), load('c_all2.npz')['vt'].min()
    B = {int(k): fit(X[wk != k], o[wk != k], l2=3., prior=prior, wt=w[wk != k], inf=60.) for k in np.unique(wk)}
    B[-1] = fit(X, o, l2=3., prior=prior, wt=w, inf=60.)
    x, out = [], {k: [] for k in ('lead', 'vt', 'run')}
    for f in sorted(glob.glob(DIR + 'maps/*.npz')):
        z = dict(np.load(f))
        for i, (lead, vt) in enumerate(zip(z['lead'], z['vt'])):
            s, b = signals(z['low'][i], z['v5'][i], z['cape'][i], z['f20'][i], z['f80'][i], z['t500'][i], lead), B.get(int(weeks(vt, first)), B[-1])
            x.append((b[0] + sum(c * product(s, n) for n, c in zip(SIGNALS, b[1:]))).astype('f4'))
            for k, v in zip(out, (lead, vt, float(z['init']))):
                out[k].append(v)
    x, vt = np.stack(x), np.array(out['vt'])
    d = {v: dist(v - 5400, v + 5400) for v in np.unique(vt)}
    n = np.stack([d[v] for v in vt])
    np.savez(DIR + 'px.npz', x=x, near=n, **{k: np.array(v) for k, v in out.items()})
    y = (n <= 40)[:, THIN, THIN].ravel()
    for what, p in (('as it is', expit(x)), (f'{SHIFT} more, tempered above {100 * expit(TOP):.0f} %', expit(tempered(x)))):
        q = p[:, THIN, THIN].ravel()
        print(f'{what}: {score(q, y)}\n    said->came {said_came(q, y)}')


def near10():
    q = load('px.npz')
    x, y = tempered(q['x'])[:, THIN, THIN].ravel(), (q['near'] <= 10)[:, THIN, THIN].ravel()
    b = fit(x[:, None], y.astype(float), l2=1e-3, inf=60.)
    print(score(expit(b[0] + b[1] * x), y), json.dumps({'within_10km': {'a': round(b[0], 3), 'b': round(b[1], 3)}}))


# ── the whole day ────────────────────────────────────────────────────────────

def _day_fit(x, y):
    """a, b of 1 - exp(-exp(a) * rate ** b), x = log(rate), by Newton steps."""
    A, b = np.stack([np.ones(len(x)), x], 1), np.array([0., 1.])
    for _ in range(40):
        mu = np.exp(np.clip(A @ b, -30, 5))
        p = np.clip(-np.expm1(-mu), 1e-9, 1 - 1e-9)
        step = np.linalg.solve((A * ((mu * (1 - p)) ** 2 / (p * (1 - p)))[:, None]).T @ A, A.T @ (mu / p * (y - p)))
        b = b + step
        if np.abs(step).max() < 1e-6:
            break
    return b


def _days():
    """The whole days of the archived runs: the sum of their hours' rates, their likeliest three hours, km to the nearest strike, and the day itself."""
    q = load('px.npz')
    p, vt, run = expit(tempered(q['x'])), q['vt'], q['run']
    rate, D = -np.log1p(-np.clip(p, 0, .9999)), {k: [] for k in ('rate', 'top', 'near', 'week', 'day', 'ahead')}
    first, seen = datetime.fromtimestamp(vt.min(), LONDON).toordinal(), {}
    for r in np.unique(run):
        m = np.flatnonzero(run == r)
        for d in sorted({datetime.fromtimestamp(vt[i] + s, LONDON).date() for i in m for s in (-5100, 5100)}):
            a, e = (datetime(x.year, x.month, x.day, tzinfo=LONDON).timestamp() for x in (d, d + timedelta(days=1)))
            share = {i: h for i in m if (h := (min(vt[i] + 5400, e) - max(vt[i] - 5400, a)) / 10800) > 0}
            if sum(share.values()) * 3 < (e - a) / 3600 - .1:
                continue                                  # only days the run covers from end to end
            seen.setdefault(d, dist(a, e))
            for k, v in zip(D, (sum(h * rate[i] for i, h in share.items()), np.max([p[i] for i in share], 0), seen[d], (d.toordinal() - first) // 7,
                                d.toordinal(), d.toordinal() - datetime.fromtimestamp(r, LONDON).toordinal())):
                D[k].append(v)
    return {k: np.stack(v) for k, v in D.items()}


def days():
    D = _days()
    lx = np.log(np.clip(D['rate'][:, THIN, THIN], 1e-5, None))
    week = np.broadcast_to(D['week'][:, None, None], lx.shape).ravel()
    lx, top = lx.ravel(), D['top'][:, THIN, THIN].ravel()
    print(len(D['week']), 'days of runs')
    for name, km in (('thunder', 40), ('within_10km', 10)):
        y, q = (D['near'][:, THIN, THIN] <= km).ravel(), np.empty(len(lx))
        for k in np.unique(week):
            b = _day_fit(lx[week != k], y[week != k].astype(float))
            q[week == k] = -np.expm1(-np.exp(np.clip(b[0] + b[1] * lx[week == k], -30, 5)))
        b = _day_fit(lx, y.astype(float))
        print(f'{km} km in the day: {score(q, y)}\n    said->came {said_came(q, y)}')
        if km == 40:
            print(f'    its likeliest three hours alone: {score(top, y)}')
        print('   ', json.dumps({name: {'a': round(b[0], 3), 'b': round(b[1], 3)}}))


def misses():
    """How much lightning came where the map had said less than 3 %, counted three ways: every strike the same (a few big days have most of
    them), every map with five strikes or more the same, and every place the same that had lightning within 40 km."""
    def cells(t0, t1):
        t, x, y = strikes()
        a, b = np.searchsorted(t, [t0, t1])
        i, j = np.floor(y[a:b] / 8000).astype(int), np.floor((x[a:b] + 230000) / 8000).astype(int)
        ok = (i >= 0) & (j >= 0) & (i < NY) & (j < NX)
        return i[ok], j[ok]

    def say(name, maps, at, near):
        out = [m[c] < .03 for m, c in zip(maps, at)]
        each = [o.mean() for o in out if len(o) >= 5]
        print(f'{name}: of the strikes {100 * np.concatenate(out).mean():.1f} %, of a map\'s strikes {100 * np.mean(each):.1f} % ({len(each)} maps), of the places struck {100 * (maps[near <= 40] < .03).mean():.1f} %')

    q = load('px.npz')
    p, at = expit(tempered(q['x'])), {v: cells(v - 5400, v + 5400) for v in np.unique(q['vt'])}
    for a, z in ((0, 24), (24, 48), (48, 99)):
        m = np.flatnonzero((q['lead'] >= a) & (q['lead'] < z))
        say(f'three hours, {a} to {z} h ahead', p[m], [at[v] for v in q['vt'][m]], q['near'][m])
    D = _days()
    lx, y, chance = np.log(np.clip(D['rate'], 1e-5, None)), D['near'] <= 40, np.empty(D['rate'].shape)
    for k in np.unique(D['week']):
        o, thin = D['week'] != k, (slice(None), THIN, THIN)
        b = _day_fit(lx[o][thin].ravel(), y[o][thin].ravel().astype(float))
        chance[~o] = -np.expm1(-np.exp(np.clip(b[0] + b[1] * lx[~o], -30, 5)))
    at = {d: cells(*(datetime.fromordinal(d + n).replace(tzinfo=LONDON).timestamp() for n in (0, 1))) for d in np.unique(D['day'])}
    for a in np.unique(D['ahead']):
        m = np.flatnonzero(D['ahead'] == a)
        say(f'the whole day, {a} ahead', chance[m], [at[d] for d in D['day'][m]], D['near'][m])


# ── the strikes just seen ────────────────────────────────────────────────────

def carry():
    """The wind that moved each run's strikes: the mean of 10 m and 500 hPa in the GFS it had. Kept so `seen` need not open 93 forecasts again."""
    import gfs_get as G
    q, W = load('px.npz'), {}
    for r in np.unique(q['run']):
        g = _gfs(datetime.fromtimestamp(r, timezone.utc))
        for hours in (.75, 3.):
            if g:
                a = g[1][int(np.argmin(abs(g[0] - np.clip((r + hours * 1800 - g[2].timestamp()) / 3600, g[0][0], g[0][-1]))))]
                W[f'{int(r)}_{hours}'] = np.stack([.5 * (a[G.NAMES.index(c + '10')] + a[G.NAMES.index(c + '500')]) for c in 'uv']).astype('f4')
    np.savez(DIR + 'wind.npz', **W)
    print(len(W), 'winds')


HOURLY = range(0, 720, 60)                                 # minutes after a run that `seen_rows` looks from
_run = {}


def _seen_run(run):
    """One run's first twelve hours: every hour, the chance it gave, the strikes seen by then, and what came in the hour and a half after
    (0) and in the three hours after that (1). Every second cell."""
    if not _run:
        _run.update(q=load('px.npz'), wind=load('wind.npz'), spec=json.loads((Path(__file__).resolve().parents[1] / 'nova' / 'nova3_combine.json').read_text(encoding='utf-8'))['seen'])
    q, spec, w = _run['q'], _run['spec'], _run['wind'].get(f'{int(run)}_3.0')
    t, sx, sy = strikes()
    back, X, out = Transformer.from_crs('EPSG:27700', 'EPSG:4326', always_xy=True), {}, []
    for i in np.flatnonzero((q['run'] == run) & (q['lead'] <= 18)):
        X[q['lead'][i]] = tempered(q['x'][i][THIN, THIN])
    inner, ages = (slice(PAD, -PAD),) * 2, [-1e9] + spec['ages_min']
    for mins in HOURLY:
        t0 = run + 60 * mins
        m = (t >= t0 - 60 * ages[-1]) & (t < t0)
        for part, (carry, a, b) in enumerate(((.75, 0, 1.5), (3., 1.5, 4.5))):
            h = mins / 60 + carry if mins or part else 0.                                     # a run's first map is made for its own time
            l0 = 3 * int(h // 3)
            if l0 not in X or l0 + 3 not in X or w is None:
                continue
            x, px, py, ago = X[l0] + (X[l0 + 3] - X[l0]) * (h - l0) / 3, sx[m], sy[m], (t0 - t[m]) / 60
            if m.any():
                lo, la = back.transform(px, py)
                at, dt = [np.clip((63 - la) / .5, 0, 32), np.clip((lo + 16) / .5, 0, 44)], 3600 * carry + 60 * ago
                px, py = px + ndimage.map_coordinates(w[0].astype(float), at, order=1) * dt, py + ndimage.map_coordinates(w[1].astype(float), at, order=1) * dt
            i, j = np.floor(py / 8000).astype(int) + PAD, np.floor((px + 230000) / 8000).astype(int) + PAD
            on = (i >= 0) & (j >= 0) & (i < NY + 2 * PAD) & (j < NX + 2 * PAD)

            def count(k):
                g, s = np.zeros((NY + 2 * PAD, NX + 2 * PAD), np.float32), on & (ago > ages[k]) & (ago <= ages[k + 1])
                g[i[s], j[s]] = 1
                return g
            M = SE.signs(count, spec)
            out.append((part, x, *(M[n][inner][THIN, THIN] for n in ('fresh', 'near', 'wide')), dist(t0 + a * 3600, t0 + b * 3600)[THIN, THIN] <= 40))
    return run, out


def seen_rows():
    """Everything `seen` is fitted to -> seen_rows.npz."""
    from multiprocessing import Pool
    runs, F, week, part = np.unique(load('px.npz')['run']), [], [], []
    with Pool(4) as p:
        for run, out in p.imap(_seen_run, runs):
            for o in out:
                part.append(o[0]); F.append(np.stack(o[1:]).astype('f4')); week.append(weeks(run, runs[0]))
    np.savez_compressed(DIR + 'seen_rows.npz', part=np.array(part), week=np.array(week), F=np.stack(F).astype('f2'))


def seen(part):
    """0: the hour and a half to come; 1: the three hours after that. The equation of nova/seen.py (`logit_of`), scored on weeks left out."""
    spec, z = json.loads((Path(__file__).resolve().parents[1] / 'nova' / 'nova3_combine.json').read_text(encoding='utf-8'))['seen'], load('seen_rows.npz')
    F, top = z['F'][z['part'] == part].astype('f4'), {0: .6, 1: 1.}[part]
    week, F = np.repeat(z['week'][z['part'] == part], F[0, 0].size), np.moveaxis(F, 1, 0).reshape(5, -1)
    x, fresh, near, wide, y = F[0], F[1], F[2], F[3], F[4] > .5
    low = np.clip((spec['low']['from'] - x) / spec['low']['over'], 0, 1)
    X, names = np.stack([x, fresh, near, wide, low * near, low * wide], 1), ('const', 'p', 'fresh', 'near', 'wide', 'low_near', 'low_wide')
    has = wide > .07
    use = has | (np.random.default_rng(0).random(len(x)) < .12)                              # far from any strike the rows are all alike
    q, b = left_out(X, y, week, use=use, wt=np.where(has, 1., 1 / .12), l2=2., prior=np.r_[0, 1, np.zeros(5)], inf=40.)
    t = spec['top_from']
    p, alone = expit(np.where(q > t, t + top * (q - t), q)), expit(x - (np.log(2) if part == 0 else 0))
    print(f'part {part}, {(z["part"] == part).sum()} times: the forecast alone {score(alone, y)}\n     with the strikes {score(p, y)}\n    said->came {said_came(p, y)}')
    hot = fresh + near > 2 * np.log1p(.5 / spec['eps'])
    print('    close to a strike, by the chance alone:', '  '.join(f'<{hi:.0%} {p[m].mean():.0%}->{y[m].mean():.0%} ({m.sum()})' for lo, hi in ((0, .01), (.01, .03), (.03, .1), (.1, .3), (.3, 1)) if (m := hot & (alone >= lo) & (alone < hi)).sum() > 50))
    print('   ', json.dumps({str(3 * part): {'carry_h': (.75, 3)[part], **{k: round(float(v), 3) for k, v in zip(names, b)}, 'top': top}}))


if __name__ == '__main__':
    PARTS = {f.__name__: f for f in (rows, equation, maps, chances, near10, days, misses, carry, seen_rows)}
    part = sys.argv[1] if len(sys.argv) > 1 else ''
    if part == 'seen':
        seen(int(sys.argv[2]))
    elif part in PARTS:
        PARTS[part]()
    else:
        sys.exit(__doc__)
