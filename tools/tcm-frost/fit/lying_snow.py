"""How new snow lies, settles and melts: the numbers of `GROUND`, `LIGHT` and `WARMTH` in frost/physics.py, from daily depths at stations.

    python lying_snow.py get 2023 2024 2025     GHCN-Daily (NOAA on AWS) by year, Europe's stations kept as the file streams past
    python lying_snow.py days                   one table of days: ghcn/days.npz (GHCN_STATIONS names NOAA's ghcnd-stations.txt)
    python lying_snow.py fit 1.2 1.8 2.5        GROUND for each spread of the ground's warmth, with scores on winters left out by LIGHT
    python lying_snow.py table                  the numbers in use: what they say and what came
"""
from __future__ import annotations

import os
import sys
import urllib.request
import zlib
from pathlib import Path

import numpy as np
from scipy.stats import norm

from reports import FIT

TOOLS = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(TOOLS / 'tcm-frost'), str(TOOLS / 'tcm-nova')]
from frost import physics as F                                      # noqa: E402

HERE = FIT / 'ghcn'
COUNTRIES = set(b'AU BE BK BO BU CY DA EI EN EZ FI FR GM GR HR HU IC IT LG LH LO LU MD MK NL NO PL PO RI RO RS SI SP SW SZ TU UK UP'.split())
READ = {b'SNWD': 0, b'PRCP': 1, b'TMAX': 2, b'TMIN': 3}
NAMES = ('r0', 'r1', 'rmin', 'rmax', 'k0', 'kt', 'kw', 'm0', 'm1', 'tm', 'warm', 'rain', 'wet')
LOW, HIGH = (0, .2, 2, 7, 0, 0, 0, 0, 0, -2, 0, 0, 0), (9, 5, 8, 16, .4, .4, .6, 6, 10, 1, 1.5, 6, 8)
# snow's share of what falls by the wet bulb, as the airports reported it (sleet a half)
WET_BULB = np.array([-3, -2.25, -1.75, -1.25, -.75, -.25, .25, .75, 1.25, 1.75, 2.25, 3, 4.])
SHARE = np.array([.985, .965, .951, .915, .843, .756, .495, .255, .105, .044, .021, .008, .003])


def get(years):
    HERE.mkdir(exist_ok=True)
    for y in years:
        r = urllib.request.urlopen(f'https://noaa-ghcn-pds.s3.amazonaws.com/csv.gz/by_year/{y}.csv.gz', timeout=60)
        z, left, ids, rows, parts = zlib.decompressobj(31), b'', {}, [], []
        while b := r.read(1 << 20):
            s = left + z.decompress(b)
            k = s.rfind(b'\n')
            left = s[k + 1:]
            for line in s[:k].split(b'\n'):
                if line[:2] in COUNTRIES:
                    p = line.split(b',')
                    if p[2] in READ and not p[5]:         # no quality flag
                        rows.append((ids.setdefault(p[0], len(ids)), int(p[1]), READ[p[2]], int(p[3])))
            if len(rows) > 200000:                        # as numbers they take a tenth of the memory
                parts.append(np.array(rows, np.int32))
                rows = []
        a = np.concatenate(parts + [np.array(rows, np.int32).reshape(-1, 4)])
        np.savez_compressed(HERE / f'{y}.npz', ids=np.array([i.decode() for i in ids]), a=a)
        print(y, len(a), 'values at', len(ids), 'stations', flush=True)


def days():
    names, parts = {}, []
    for f in sorted(HERE.glob('20*.npz')):
        z = np.load(f)
        parts.append(np.column_stack([np.array([names.setdefault(i, len(names)) for i in z['ids']])[z['a'][:, 0]], z['a'][:, 1:]]))
    a, ids = np.concatenate(parts), np.array(list(names))
    y, mo, d = a[:, 1] // 10000, a[:, 1] // 100 % 100, a[:, 1] % 100
    day = (np.array(y - 1970, 'datetime64[Y]').astype('datetime64[M]') + (mo - 1)).astype('datetime64[D]') + (d - 1)
    D = (day - np.datetime64('2022-12-31')).astype(int)
    ok = a[:, 2] < 4
    T = np.full((len(ids), D.max() + 2, 4), np.nan, np.float32)
    T[a[ok, 0], D[ok], a[ok, 2]] = a[ok, 3] / 10
    where = {line[:11]: (float(line[12:20]), float(line[21:30]), float(line[31:37])) for line in open(os.environ['GHCN_STATIONS'], encoding='latin-1')}
    np.savez_compressed(HERE / 'days.npz', ids=ids, geo=np.array([where.get(i, (np.nan,) * 3) for i in ids], float), snwd=T[..., 0], pr=T[..., 1], tx=T[..., 2], tn=T[..., 3])
    print(len(ids), 'stations', T.shape[1], 'days')


class Days:
    """Every day with snow on the ground before or after, or with rain or snow in the cold, at stations of five countries whose
    depths, rain and temperatures belong to the same day; eight steps of three hours each."""

    def __init__(self):
        z = np.load(HERE / 'days.npz')
        s = np.isin([i[:2] for i in z['ids']], ['GM', 'NO', 'SW', 'SZ', 'AU'])
        S, P, X, N = (z[k][s].astype(float) for k in ('snwd', 'pr', 'tx', 'tn'))
        n = S.shape[1]
        st, dd = np.meshgrid(np.arange(len(S)), np.arange(3, n - 1), indexing='ij')
        D0, D1, p, tx, a, b = S[:, 3:-1], S[:, 4:], P[:, 3:-1], X[:, 3:-1], N[:, 3:-1], N[:, 4:]
        with np.errstate(all='ignore'):
            tg = np.nanmean(np.stack([(X[:, 3 - k:-1 - k] + N[:, 3 - k:-1 - k]) / 2 for k in (1, 2, 3)]), 0)        # how warm the three days before were
            ok = (np.isfinite([D0, D1, p, tx, a, b, tg]).all(0) & (np.abs(D1 - D0) < 60) & (D0 < 150)
                  & ((D0 > 0) | (D1 > 0) | ((p >= .5) & (np.minimum(a, b) < 2.5))))
        self.before, self.after, self.p, self.tg, tx, a, b, dd = (v[ok] for v in (D0, D1, p, tg, tx, a, b, dd))
        when = np.datetime64('2022-12-31') + dd.astype('timedelta64[D]')
        self.doy = (when - when.astype('datetime64[Y]')).astype(int) + 1
        self.winter = when.astype('datetime64[Y]').astype(int) + 1970 + (self.doy > 200)
        la, dec = np.radians(z['geo'][s][st[ok], 0]), np.radians(-23.44 * np.cos(2 * np.pi * (self.doy + 10) / 365.25))
        self.t, self.sun = [], []
        for h in (7.5, 10.5, 13.5, 16.5, 19.5, 22.5, 25.5, 28.5):
            lo, f = (a, (1 - np.cos(np.pi * np.clip((h - 6) / 8, 0, 1))) / 2) if h <= 14 else (b, (1 + np.cos(np.pi * np.clip((h - 14) / 16, 0, 1))) / 2)
            self.t.append(lo + (tx - lo) * f)
            self.sun.append(np.clip(np.sin(la) * np.sin(dec) + np.cos(la) * np.cos(dec) * np.cos(np.radians(15 * (h % 24 - 12))), 0, 1))

    def part(self, j):
        o = object.__new__(Days)
        o.__dict__ = {k: [x[j] for x in v] if isinstance(v, list) else v[j] for k, v in self.__dict__.items()}
        return o


class Ground:
    """The forecast's own kernel (`step` in frost/physics.py) over the eight steps of every day, for any numbers and any voices."""

    def __init__(self, d):
        self.d, self.n = d, len(d.p)
        row = lambda a: np.ascontiguousarray(a, np.float32)[None]                                      # noqa: E731
        self.p, self.none, self.zero = row(np.maximum(d.p / 8, 1e-6)), row(np.full(self.n, np.nan)), np.zeros(self.n, np.float32)
        self.steps = [(row(np.interp(t - .8, WET_BULB, SHARE)), row(t), row(t - 1.6), row(sun)[0]) for t, sun in zip(d.t, d.sun)]
        self.tg, self.depth0 = row(d.tg)[0], row(d.before)[0]
        # what lies already: its water by the time of the winter and its depth
        self.water0 = row(d.before * np.clip(1.4 + .008 * np.minimum((d.doy - 305) % 365, 200) + .006 * np.minimum(d.before, 100), 1.2, 3.6))[0]

    def day_after(self, th, u, light, warmth):
        """The depth a day later (cm) for each voice: (voices, days)."""
        k, given = len(u), np.array([0, 1, 0, 0, 0, 0, 0, 0], np.float32)                              # the share of snow as given, no rule
        D, W = np.repeat(self.depth0[None], k, 0), np.repeat(self.water0[None], k, 0)
        waste, sums = [np.zeros((k, self.n), np.uint8) for _ in range(3)], np.zeros((8, self.n), np.float32)
        for own, t, td, sun in self.steps:
            F.step(self.p, own, t, td, self.none, *[self.zero] * 4, given, -given, False, 3., sun, u, light, warmth, k, .2, D, W, self.tg, *waste, sums,
                   self.zero.copy(), self.zero.copy(), np.array(th, np.float32), F.ICE)
        return D


def voices(light, warmth, n=(5, 5, 5)):
    """Voices spread evenly over all three traits: where they turn to snow, how light their snow is, how warm their ground is."""
    u, l, w = (a.ravel().astype(np.float32) for a in np.meshgrid(*[(np.arange(k) + .5) / k for k in n], indexing='ij'))
    li = np.exp(light * norm.ppf(l))
    return u, (li / li.mean()).astype(np.float32), (warmth * norm.ppf(w)).astype(np.float32)


def solve(d, warmth, evaluations=14):
    """The numbers that make the voices' average depth right. A day's weight hangs only on what was known before it, so that the
    average is not pulled down; days that begin on bare ground, the British case, count as much as all the others."""
    from scipy.optimize import least_squares
    g, v, bare = Ground(d), voices(0, warmth, (5, 1, 5)), d.before == 0
    w = np.sqrt(np.where(bare, .5 / bare.mean(), .5 / (1 - bare.mean()))) / (1 + .1 * d.before + .4 * np.minimum(d.p, 20))
    first = np.clip([F.GROUND[k] for k in NAMES], np.add(LOW, 1e-3), np.subtract(HIGH, 1e-3))
    return least_squares(lambda th: (g.day_after(th, *v).mean(0) - d.after) * w, first, bounds=(LOW, HIGH), x_scale=np.maximum(np.abs(first), .2), diff_step=.03, max_nfev=evaluations).x


def score(d, th, light, warmth):
    """How well the chances and the average come out: log scores (lower is better) of 1, 2, 5 and 10 cm on ground bare before, of 5, 10
    and 20 cm on lying snow, and how far off the average is."""
    D, y, bare = Ground(d).day_after(th, *voices(light, warmth)), d.after, (d.before == 0) & (d.p >= .5)
    log = lambda j, cm: -np.log(np.clip(np.where(y[j] >= cm, (D[:, j] >= cm).mean(0), (D[:, j] < cm).mean(0)), .01, .99)).mean()        # noqa: E731
    e, snow = D.mean(0) - y, ~(d.before == 0)
    return ('bare ' + ' '.join(f'{log(bare, cm):.4f}' for cm in (1, 2, 5, 10)) + f' said {(y + e)[bare].mean():.3f} came {y[bare].mean():.3f} rms {np.sqrt((e[bare] ** 2).mean()):.3f}'
            + ' | on snow ' + ' '.join(f'{log(snow, cm):.4f}' for cm in (5, 10, 20)) + f' off by {e[snow].mean():+.3f} rms {np.sqrt((e[snow] ** 2).mean()):.3f}')


def fit(warmths):
    d = Days()
    print(len(d.p), 'station days in the winters', dict(zip(*(v.tolist() for v in np.unique(d.winter, return_counts=True)))), flush=True)
    for warmth in warmths:
        for y in (2024, 2025):
            th, out = solve(d.part(d.winter != y), warmth), d.part(d.winter == y)
            for light in (.5, .65, .8, .95):
                print(f'winter {y} left out, warmth {warmth}, light {light}:', score(out, th, light, warmth), flush=True)
        th = solve(d, warmth)
        print(f'warmth {warmth}: GROUND', dict(zip(NAMES, np.round(th, 3).tolist())), flush=True)
    print('no change: rms', np.sqrt(((d.after - d.before)[d.before > 0] ** 2).mean()).round(3))


def table():
    """The numbers in use: what came where they said so much, by amount and by the day's temperature."""
    d = Days()
    D, y, bare = Ground(d).day_after([F.GROUND[k] for k in NAMES], *voices(F.LIGHT, F.WARMTH)), d.after, (d.before == 0) & (d.p >= .5)
    q, rule, t = D.mean(0), sum(d.p / 8 * F.phase(t - .8) for t in d.t), np.mean(d.t, 0)               # ten to one: the rule of thumb
    print('on bare ground, wet and cold:', int(bare.sum()), 'days')
    for a, b in ((0, .2), (.2, .5), (.5, 1), (1, 2), (2, 4), (4, 7), (7, 12), (12, 60)):
        m, r = bare & (q >= a) & (q < b), bare & (rule >= a) & (rule < b)
        print(f'  says {a} to {b} cm: came {y[m].mean():.2f} cm on {int(m.sum())} days | where 10:1 says so: came {y[r].mean():.2f} cm on {int(r.sum())}')
    for a, b in ((-8, -2), (-2, -.5), (-.5, .5), (.5, 1.5), (1.5, 3)):
        m, s = bare & (t >= a) & (t < b) & (d.p >= 3), (d.before > 0) & (t >= a) & (t < b)
        print(f'  {a} to {b} C: 3 mm or more on bare ground says {q[m].mean():.2f}, came {y[m].mean():.2f} cm ({int(m.sum())} days) | lying snow changes by {(q - d.before)[s].mean():+.2f}, did by {(y - d.before)[s].mean():+.2f} ({int(s.sum())})')
    for cm in (1, 2, 5, 10):
        p = (D[:, bare] >= cm).mean(0)
        print(f'  chance of {cm} cm, said and came:', ' '.join(f'{100 * p[m].mean():.0f}/{100 * (y[bare][m] >= cm).mean():.0f}' for m in ((p >= a) & (p < b) for a, b in ((0, .02), (.02, .1), (.1, .2), (.2, .4), (.4, .6), (.6, .8), (.8, 1.01))) if m.sum() > 20))


if __name__ == '__main__':
    {'get': lambda: get(sys.argv[2:]), 'days': days, 'fit': lambda: fit([float(x) for x in sys.argv[2:]] or [F.WARMTH]), 'table': table}[sys.argv[1]]()
