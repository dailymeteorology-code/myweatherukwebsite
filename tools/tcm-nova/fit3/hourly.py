"""The numbers of the hours (nova/hourly.py; `hour` in nova3_combine.json), 24 December 2026.

    python hourly.py ukv   <folder>                 the UKV's runs between its three-hourly ones: their lightning to T+12, from AWS
    python hourly.py hours <folder> [part parts]    every hour of 93 archived Main Runs, every half hour of their first twelve
    python hourly.py seen  <folder> [part parts]    the twelve hours after each of them, as a forecast made at every full hour would have them
    python hourly.py fit   <folder> [hour.json]     the numbers, each week judged by those fitted without it

It goes on from within40.py: the same runs (19 October to 21 December 2026), the same strikes of both networks, the same signals
(WITHIN40/maps, px.npz, wind.npz), the UKV's three-hourly runs in D:/TCM-NOVA/winter/ukvC. The rows take some twenty minutes a part.

What was asked of them, and the answers, are in ../docs/HOUR_BY_HOUR.md.
"""
import concurrent.futures as cf
import glob
import json
import os
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
from pyproj import Transformer
from scipy import ndimage

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
import within40 as W                    # noqa: E402
from fitlib import expit                # noqa: E402
from nova import seen as SE             # noqa: E402

SPEC = json.loads((Path(__file__).resolve().parents[1] / 'nova' / 'nova3_combine.json').read_text(encoding='utf-8'))
UTC, NY, NX, PAD, EDGE = timezone.utc, W.NY, W.NX, W.PAD, 10
AROUND = ((-1, .5), (0, 1.), (1, 1.), (2, .5))                       # the UKV's hours round a time that its three hours are made of (nova/ukv_flash.py)
AHEAD = (0., .5, 1., 2., 3., 4., 5., 6., 8., 10., 12.)
OVER = 10.                                                          # from here on the strikes just seen say nothing any more
FILLS = .3                                                          # `any`: how soon it is full
LN2 = np.log(2)


# ── the UKV's hourly runs ────────────────────────────────────────────────────

def ukv(folder):
    import nova.io_aws as IO
    from nova import ukv_flash as UF
    IO.MIN_RATE = 2e4                                               # a home line
    os.makedirs(f'{folder}/uk1h', exist_ok=True)

    def one(c, h):
        vt = c + timedelta(hours=h)
        url = f'{IO.BUCKETS["mo"]}/uk-deterministic-2km/{c:%Y%m%dT%H%MZ}/{vt:%Y%m%dT%H%MZ}-PT{h:04d}H00M-{UF.NAME["flash"]}.nc'
        for _ in range(3):
            try:
                blob = IO.get(url, tries=2, timeout=40)
                with UF.NC_LOCK:
                    ds = IO.open_nc(blob)
                    a = np.ma.filled(next(v for v in ds.variables.values() if v.ndim == 2 and 'bnds' not in v.name)[:].astype(np.float32), 0.0)
                    ds.close()
                return UF.to_blocks(a * UF.SCALE['flash'], UF.FLOOR['flash'])
            except Exception:                                       # noqa: BLE001
                continue
        return None
    first, last = datetime(2026, 10, 18, 14, tzinfo=UTC), datetime(2026, 12, 22, 3, tzinfo=UTC)
    runs = [first + timedelta(hours=k) for k in range(int((last - first).total_seconds() // 3600) + 1)]
    with cf.ThreadPoolExecutor(16) as ex:
        for c in (c for c in runs if c.hour % 3 and not os.path.exists(f'{folder}/uk1h/{c:%Y%m%d%H}.npz')):
            a = np.full((12, UF.NY, UF.NX), np.nan, 'f2')
            for i, v in enumerate(ex.map(lambda h, c=c: one(c, h), range(1, 13))):
                if v is not None:
                    a[i] = v
            np.savez_compressed(f'{folder}/uk1h/{c:%Y%m%d%H}.npz', fa=a)


class Ukv:
    """The struck ground of a UKV run, hour by hour, on 8 km blocks."""

    def __init__(s, folder, keep, hours=54):
        s.folder, s.keep, s.n, s.have = folder, keep, hours, {}

    def hour(s, c, h):
        k = f'{c:%Y%m%d%H}'
        if k not in s.have:
            while len(s.have) >= s.keep:
                s.have.pop(next(iter(s.have)))
            f = f'{W.WINTER}ukvC/{k}.npz' if c.hour % 3 == 0 else f'{s.folder}/uk1h/{k}.npz'
            try:
                s.have[k] = np.nan_to_num(np.load(f)['fa'][:s.n].astype('f4'), nan=-1)
            except Exception:                                       # noqa: BLE001
                s.have[k] = None
        a = s.have[k]
        if a is None or not 1 <= h <= len(a) or a[h - 1].max() < 0:
            return None
        return np.maximum(a[h - 1], 0)

    def share(s, runs, t, window, least):
        """The runs' share of struck ground in a window of their hours round t, one run as good as another."""
        tot = n = 0
        for c in runs:
            a, w = 0, 0
            for dh, q in window:
                x = s.hour(c, int(round((t - c.timestamp()) / 3600 + dh)))
                if x is not None:
                    a, w = a + q * x, w + q
            if w >= least:
                tot, n = tot + a / w, n + 1
        return (tot / n if n else None), n


spread = lambda a, km: ndimage.gaussian_filter(a, km / W.CELL, mode='nearest')[EDGE:-EDGE, EDGE:-EDGE]                 # noqa: E731
grow = lambda a, e: np.log(e + a) - np.log(e)                                                                         # noqa: E731


# ── every hour of a run ──────────────────────────────────────────────────────

def hours(folder, part=0, parts=1):
    """x: the logit of the three hours' chance carried to that time; the UKV's lightning in that very hour (a) and in the three round it
    (b); how near the nearest strike came within half an hour of it."""
    os.makedirs(f'{folder}/rows', exist_ok=True)
    z = W.load('px.npz')
    lead, run, X, uk = z['lead'], z['run'], z['x'], Ukv(folder, 7)
    for ir, r in enumerate(np.unique(run)):
        f = f'{folder}/rows/{int(r)}_0.npz'
        if ir % parts != part or os.path.exists(f):
            continue
        T0 = datetime.fromtimestamp(r, UTC)
        u = (T0 - timedelta(hours=3)).replace(minute=0, second=0, microsecond=0)
        u = u.replace(hour=u.hour // 3 * 3)
        five, at = [u - timedelta(hours=3 * k) for k in range(5)], {int(h): i for h, i in zip(lead[run == r], np.flatnonzero(run == r))}
        R = {k: [] for k in ('x', 'a20', 'a80', 'b20', 'b80', 'near', 'lead', 'w')}
        for q, h in enumerate(sorted({float(h) for h in range(96)} | {.5 * k for k in range(25)})):
            l0 = min(3 * int(h // 3), 93)
            if l0 not in at or l0 + 3 not in at:
                continue
            g, t, full = (h - l0) / 3, r + 3600 * h, h == int(h)
            x = (1 - g) * X[at[l0]].astype('f4') + g * X[at[l0 + 3]].astype('f4')
            a, na = uk.share(five, t, ((0, .5), (1, .5)) if full else ((.5, 1.),), .74)
            b, nb = uk.share(five, t - (0 if full else 1800), AROUND, 2.2)
            none = np.full((NY, NX), np.nan, 'f4')
            v = {k: grow(spread(y, km), e) if na and nb else none for k, y, km, e in (('a20', a, 20, 1e-3), ('a80', a, 80, 3e-4), ('b20', b, 20, 1e-3), ('b80', b, 80, 3e-4))}
            v.update(x=x, near=W.dist(max(t - 1800, r), t + 1800))
            S = slice(q % 3, None, 3), slice(q // 3 % 3, None, 3)
            keep = (x[S] > -5.5) | (np.nan_to_num(v['a80'][S]) > .05) | (v['near'][S] <= 40)
            k = np.isfinite(x[S]) & (keep | (np.random.default_rng(int(r) % 1000000 + int(h * 2)).random(keep.shape) < 1 / 12))
            for n, y in v.items():
                R[n].append(y[S][k].astype('f2'))
            R['lead'].append(np.full(int(k.sum()), h, 'f4'))
            R['w'].append(np.where(keep[k], 1, 12).astype('i1'))
        np.savez(f, run=r, **{k: np.concatenate(v) for k, v in R.items()})
        print(ir, f'{T0:%d %b %HZ}', flush=True)


# ── a forecast at every full hour ────────────────────────────────────────────

def equation(z, i, lead, flash, ahead):
    """The logit of the three hours' chance with other lightning in it, `ahead` hours before its time."""
    m = SPEC['main']
    s = W.signals(z['low'][i], z['v5'][i], z['cape'][i], *flash, z['t500'][i], lead)
    x = m['const']
    for name, c in m['coef'].items():
        n = name.replace('flash20warm', 'fw20').replace('flash80warm', 'fw80')
        x = x + c * (s['fw20'] * ahead / 48 if n == 'fw20*lead' else W.product(s, n))
    t = m['top']
    return np.where(x > t['from'], t['from'] + t['slope'] * (x - t['from']), x).astype('f4')


def seen(folder, part=0, parts=1):
    """The three hours' chance with the UKV runs out by then: a = the five of the Main Run itself, b = the five newest three-hourly ones,
    d = those and the three newest hourly ones; and the lightning of the three hours before, carried on with the wind."""
    os.makedirs(f'{folder}/fresh2', exist_ok=True)
    spec, uk, wind = SPEC['seen'], Ukv(folder, 40, 36), np.load(W.DIR + 'wind.npz')
    t, sx, sy = W.strikes()
    back, inner, ages = Transformer.from_crs('EPSG:27700', 'EPSG:4326', always_xy=True), (slice(PAD, -PAD),) * 2, [-1e9] + spec['ages_min']

    def pooled(runs, vt):
        a, n = uk.share(runs, vt.timestamp(), AROUND, 1.5)
        return [spread(a, km) for km in (20, 80)] if n else [np.full((NY, NX), np.nan, 'f4')] * 2
    for ir, name in enumerate(sorted(glob.glob(W.DIR + 'maps/*.npz'))):
        if ir % parts != part:
            continue
        z = dict(np.load(name))
        r = float(z['init'])
        f, init = f'{folder}/fresh2/{int(r)}.npz', datetime.fromtimestamp(r, UTC)
        if os.path.exists(f) or f'{int(r)}_3.0' not in wind.files:
            continue
        w, at = wind[f'{int(r)}_3.0'], {int(round(float(h))): i for i, h in enumerate(z['lead'])}
        b0 = init - timedelta(hours=3)
        b0 = b0.replace(hour=b0.hour // 3 * 3, minute=0)
        own = [b0 - timedelta(hours=3 * k) for k in range(5)]
        XA = {h: equation(z, i, h, pooled(own, init + timedelta(hours=h)), h) for h, i in at.items() if h <= 27}
        R = {k: [] for k in ('a', 'b', 'd', 'fresh', 'near', 'wide', 'o', 'ahead', 'age', 'w')}
        for hh in range(12):
            t0, T0 = r + 3600 * hh, init + timedelta(hours=hh)
            n0 = T0 - timedelta(hours=4)                                           # a run is out a little over three hours after its time
            b1 = n0.replace(hour=n0.hour // 3 * 3)
            five = [b1 - timedelta(hours=3 * k) for k in range(5)]
            between = [c for c in (n0 - timedelta(hours=k) for k in range(9)) if c.hour % 3][:3]
            V = {'a': XA, 'b': {}, 'd': {}}
            for h, i in at.items():
                if hh - 3 < h <= hh + 15:
                    vt = init + timedelta(hours=h)
                    V['b'][h], V['d'][h] = (equation(z, i, h, pooled(q, vt), max(h - hh, 0)) for q in (five, five + between))
            s = (t >= t0 - 60 * ages[-1]) & (t < t0)
            ago, ax, ay = (t0 - t[s]) / 60, sx[s], sy[s]
            for q, h in enumerate(AHEAD):
                begins, ends, L = max(h - .5, 0), h + .5, hh + h
                l0 = 3 * int(L // 3)
                if any(k not in v for v in V.values() for k in (l0, l0 + 3)):
                    continue
                X = {k: v[l0] + (v[l0 + 3] - v[l0]) * (L - l0) / 3 for k, v in V.items()}
                px, py = ax, ay
                if s.any():
                    lo, la = back.transform(px, py)
                    where, dt = [np.clip((63 - la) / .5, 0, 32), np.clip((lo + 16) / .5, 0, 44)], 1800 * (begins + ends) + 60 * ago
                    px, py = (p + ndimage.map_coordinates(c.astype(float), where, order=1) * dt for p, c in ((px, w[0]), (py, w[1])))
                i, j = np.floor(py / 8000).astype(int) + PAD, np.floor((px + 230000) / 8000).astype(int) + PAD
                on = (i >= 0) & (j >= 0) & (i < NY + 2 * PAD) & (j < NX + 2 * PAD)

                def count(k):
                    g, m = np.zeros((NY + 2 * PAD, NX + 2 * PAD), np.float32), on & (ago > ages[k]) & (ago <= ages[k + 1])
                    g[i[m], j[m]] = 1
                    return g
                M = {k: v[inner] for k, v in SE.signs(count, spec).items()}
                o = W.dist(t0 + begins * 3600, t0 + ends * 3600) <= 40
                S = slice((q + hh) % 3, None, 3), slice((q + hh) // 3 % 3, None, 3)
                top = np.maximum.reduce([X[k][S] for k in X])
                keep = (M['wide'][S] > .07) | (top > -4.5) | o[S]
                k = np.isfinite(top) & (keep | (np.random.default_rng(int(r) % 99991 + 97 * hh + q).random(top.shape) < 1 / 12))
                for n, v in {**X, **M}.items():
                    R[n].append(v[S][k].astype('f2'))
                R['o'].append(o[S][k])
                R['ahead'].append(np.full(int(k.sum()), h, 'f2'))
                R['age'].append(np.full(int(k.sum()), hh, 'i1'))
                R['w'].append(np.where(keep[k], 1, 12).astype('i1'))
        if R['a']:
            np.savez(f, run=r, **{k: np.concatenate(v) for k, v in R.items()})
        print(ir, f'{init:%d %b %HZ}', flush=True)


# ── the numbers ──────────────────────────────────────────────────────────────

def _skill(p, o, w):
    r, q = np.average(o, weights=w), np.clip(p, 1e-6, 1 - 1e-6)
    return 1 + np.average(o * np.log(q) + (1 - o) * np.log(1 - q), weights=w) / -(r * np.log(r) + (1 - r) * np.log(1 - r))


def _read(files, names, share=1.):
    R, run = {k: [] for k in names}, []
    for f in sorted(files):
        with np.load(f) as z:
            q = slice(None) if share == 1 else np.random.default_rng(int(z['run']) % 99991).random(len(z['w'])) < share
            for k in names:
                R[k].append(z[k][q])
            run.append(np.full(len(R['w'][-1]), float(z['run'])))
    run = np.concatenate(run)
    return {k: np.concatenate(v) for k, v in R.items()}, ((run - run.min()) // (7 * 86400)).astype(int)


bend = lambda z, k0, s: np.where(z > k0, k0 + s * (z - k0), z)                                                        # noqa: E731


def one_hour(folder):
    """From the chance of three hours to that of one, and from within 40 km to within 10."""
    R, wk = _read(glob.glob(f'{folder}/rows/*_0.npz'), ('x', 'near', 'lead', 'w'), .35)
    x, w, lead = W.tempered(R['x'].astype('f4')), R['w'].astype(float), R['lead']
    o, o10, ok = R['near'] <= 40, R['near'] <= 10, lead >= .5                      # the hour round the run's own time is half over
    q, b = W.left_out(x[:, None], o, wk, use=ok, wt=w, l2=1., prior=np.r_[-1., 1.], inf=60.)
    print(f'\none hour from three: {b[0]:.3f} + {b[1]:.3f} x')
    for s in (1., .8, .7, .6, .55, .5, .4):
        print(f'   slope {s} above -1: log skill {_skill(expit(bend(q, -1, s))[ok], o[ok], w[ok]):.4f}')
    p = expit(bend(q, -1, .55))
    print('  ', W.score(p[ok], o[ok], w[ok]), '\n   said and came', W.said_came(p[ok], o[ok], w[ok]))
    for lo, hi in ((.5, 6), (6, 12), (12, 24), (24, 54), (54, 96)):
        m = (lead >= lo) & (lead <= hi)
        print(f'   {lo} to {hi} h', W.score(p[m], o[m], w[m]))
    z, b10 = W.left_out(W.logit(p, 1e-5)[:, None], o10, wk, use=ok, wt=w, l2=1., prior=np.r_[-1.2, 1.2], inf=60.)
    print(f'within 10 km: {b10[0]:.3f} + {b10[1]:.3f} z', W.score(expit(z)[ok], o10[ok], w[ok]))
    # does it matter whether the UKV has its lightning in that very hour?
    R, wk = _read(glob.glob(f'{folder}/rows/*_0.npz'), ('x', 'a20', 'a80', 'b20', 'b80', 'near', 'lead', 'w'), .35)
    m = (R['lead'] >= .5) & (R['lead'] <= 54) & np.isfinite(R['a20'])
    y, o, w = b[0] + b[1] * W.tempered(R['x'][m].astype('f4')), R['near'][m] <= 40, R['w'][m].astype(float)
    E = np.stack([y, (R['a20'] - R['b20'])[m], (R['a80'] - R['b80'])[m]], 1).astype('f4')
    e, c = W.left_out(E, o, wk[m], wt=w, l2=1., prior=np.r_[0., 1., 0., 0.], inf=60.)
    print(f'the UKV\'s own hour against the three round it, to 54 h: log skill {_skill(expit(y), o, w):.4f} without it, {_skill(expit(e), o, w):.4f} with it ({np.round(c, 3)})')
    return round(float(b[0]), 3), round(float(b[1]), 3), round(float(b10[0]), 3), round(float(b10[1]), 3)


NAMES = ('const', 'p', 'fresh', 'near', 'wide', 'low_near', 'low_wide', 'any', 'low_any')


def just_seen(folder, a, b, slope):
    """The strikes of the last three hours, for each time ahead."""
    R, wk = _read(glob.glob(f'{folder}/fresh2/*.npz'), ('a', 'b', 'd', 'fresh', 'near', 'wide', 'o', 'ahead', 'age', 'w'))
    t = {n: [] for n in ('ahead_h', 'top') + NAMES}
    for h in AHEAD:
        m = R['ahead'] == h
        x, F, N, D, w = (R[n][m].astype('f4') for n in ('d', 'fresh', 'near', 'wide', 'w'))
        o, w, k, half = R['o'][m], w.astype(float), wk[m], LN2 if h == 0 else 0
        y, low, full = a + b * x - half, np.clip((-2 - x) / 4, 0, 1), 1 - np.exp(-D / FILLS)
        alone = {n: _skill(expit(bend(a + b * R[n][m].astype('f4') - half, -1, slope)), o, w) for n in 'abd'}
        X = np.stack([y, F, N, D, low * N, low * D, full, low * full], 1)
        has = D > .07
        use = o | (has & (np.random.default_rng(2).random(len(o)) < .5)) | (np.random.default_rng(1).random(len(o)) < .12)
        q, c = W.left_out(X, o, k, use=use, wt=np.where(o, 1., np.where(has, 1 / .56, 1 / .12)) * w, l2=2., prior=np.r_[0, 1, np.zeros(7)], inf=40.)
        ls, top = max((_skill(expit(bend(q, -1, s)), o, w), s) for s in (1., .8, .7, .6, .5, .4))
        p = expit(bend(q, -1, top))
        print(f'\n{h:4.1f} h ahead, {len(o)} rows, {int(o.sum())} with lightning. Alone: ' + ', '.join(f'{n} {v:.4f}' for n, v in alone.items()) + f'; with the strikes {ls:.4f} (top {top})')
        print('     ', json.dumps({n: round(float(v), 3) for n, v in zip(NAMES, c)}))
        print('      alone', W.score(expit(bend(y, -1, slope)), o, w), '\n      strikes', W.score(p, o, w), '\n      said and came', W.said_came(p, o, w))
        if h < OVER:
            t['ahead_h'].append(h)
            t['top'].append(top)
            for n, v in zip(NAMES, c):
                t[n].append(round(float(v), 3))
    t['ahead_h'].append(OVER)
    for n in NAMES + ('top',):
        t[n].append({'p': 1, 'top': slope}.get(n, 0))
    return t


def fit(folder, out=None):
    a, b, a10, b10 = one_hour(folder)
    slope = .55
    t = just_seen(folder, a, b, slope)
    s = SPEC['seen']
    hour = {'what': 'the chance of one hour (nova/hourly.py): a + b * the logit of the three hours\' chance, rising by `slope` only above `from`; `within_10km`: from that of 40 km, in the '
                    'same hour; `any_hail_share`: how much of the UKV\'s three hours of hail an hour has; `ukv_hourly`: how many of the UKV\'s runs between its three-hourly ones count. `seen`: the '
                    'strikes of the last three hours, as in `seen` above, by the hours ahead, and between those by a straight line; `any` and `low_any`: whether there was lightning '
                    'about at all, 1 - exp(-wide / fills). Fitted by fit3/hourly.py on 93 runs of autumn 2026',
            'a': a, 'b': b, 'from': -1.0, 'slope': slope, 'within_10km': {'a': a10, 'b': b10}, 'any_hail_share': .4, 'ukv_hourly': 3,
            'seen': {**{k: s[k] for k in ('cell_km', 'ages_min', 'weights', 'spread_km', 'eps', 'low')}, 'fills': FILLS, 'top_from': -1.0, **t}}
    print('\n' + json.dumps(hour))
    if out:
        Path(out).write_text(json.dumps(hour), encoding='utf-8')


if __name__ == '__main__':
    t00, (what, where, *more) = time.time(), sys.argv[1:]
    {'ukv': ukv, 'hours': hours, 'seen': seen, 'fit': fit}[what](where, *(int(v) if v.isdigit() else v for v in more))
    print(f'finished {what}, {time.time() - t00:.0f} s')
