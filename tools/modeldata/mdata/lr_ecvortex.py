"""The polar vortex as ECMWF sees it: 101 forecasts a day, 46 days ahead (1 Jan 2027, at the user's request: "extend the polar
vortex forecast as far as possible and use the ECMWF").

    python -m mdata.lr_ecvortex          what the newest run says, week by week

ECMWF's extended range reaches further than any other open forecast of the vortex (GEFS: 35 days, 30 members). Its numbers are
not open beyond day 15, but its chart is (charts.ecmwf.int, "Mean zonal wind at 10 hPa", CC BY 4.0), and the chart can be had as
a PDF, in which every line is drawn by its points. So nothing is read off a picture: the lines are the numbers, to 0.1 m/s.

    how the PDF is drawn     one filled shape for each member, made of the dashes of its line; then the 10th and 90th percentile and
                             the mean, and ECMWF's own normal with its 10th and 90th, each a line of a point a day, 46 days at
                             00 UTC from the day of the run
    the scale                the ticks stand at even steps and the dotted line at nought; how many m/s a tick is, is settled by
                             ECMWF's normal against ours (a wrong step would put it out by a factor of two)
    refused                  a chart that is not drawn like that: another number of lines or days, members that do not have the mean and
                             the percentiles that are drawn. The page then goes on with GEFS (mdata/lr_vortex.py)

What the page gets has the same shape as GEFS's outlook. The chances are the share of the 101 forecasts, as they come: ECMWF's past
forecasts of this wind are not open, so there is nothing to correct them by, and no record of hits is given. Each run is kept
(DATA/longrange/ecvortex), so that one can be made later.
"""
from __future__ import annotations

import json
import re
import sys
import time
import traceback
import zlib
from datetime import date, datetime, timedelta, timezone

import numpy as np

from .common import DATA
from .lr_http import Missing, get
from .lr_vortex import BREAKDOWN, normal, usual

API = 'https://charts.ecmwf.int/opencharts-api/v1'
CHART = 'extended-zonal-mean-zonal-wind'
STORE = DATA / 'longrange' / 'ecvortex'
POINTS = 46                                              # a run's days, its own first
LEAST = 90                                               # of the 101 members
OLD = 4                                                  # days: an older run is not used
PAUSE = 2.5                                              # seconds between two requests, as for the other charts
BLUE, RED, BLACK = (0.0, 0.0, 1.0), (1.0, 0.0, 0.0), (0.0, 0.0, 0.0)


class Changed(ValueError):
    """A chart that is not drawn as this file knows it."""


# ── the PDF ────────────────────────────────────────────────────────────────
TOKEN = re.compile(r'\((?:\\.|[^)])*\)|<<.*?>>|<[^>]*>|/\S+|-?\d*\.?\d+|[A-Za-z*]+|\[|\]', re.S)
NUMBER = re.compile(r'-?\d*\.?\d+')


def drawn(pdf):
    """Every shape of the page, in the order it is drawn: (colour, 'f' filled or 'S' a line, [its paths: (points, 2)])."""
    best = b''
    for m in re.finditer(rb'stream\r?\n(.*?)endstream', pdf, re.S):
        try:
            s = zlib.decompress(m.group(1))
        except zlib.error:
            continue
        best = max(best, s, key=len)
    at, colour, kept, paths, num, out = np.array([1, 0, 0, 1, 0, 0], float), None, [], [], [], []
    for tok in TOKEN.finditer(best.decode('latin1')):
        x = tok.group(0)
        if NUMBER.fullmatch(x):
            num.append(float(x))
            continue
        if x == 'q':
            kept.append((at, colour))
        elif x == 'Q':
            at, colour = kept.pop()
        elif x == 'cm':
            a, b, c, d, e, f = num[-6:]
            A, B, C, D, E, F = at
            at = np.array([a * A + b * C, a * B + b * D, c * A + d * C, c * B + d * D, e * A + f * C + E, e * B + f * D + F])
        elif x in ('RG', 'rg'):
            colour = tuple(num[-3:])
        elif x == 'm':
            paths.append([num[-2:]])
        elif x in ('l', 'c') and paths:
            paths[-1].append(num[-2:])
        elif x in ('f', 'f*', 'S', 'n'):
            if x != 'n' and paths:
                p = [np.array(q) for q in paths]
                out.append((colour, x[0], [np.c_[at[0] * q[:, 0] + at[2] * q[:, 1] + at[4], at[1] * q[:, 0] + at[3] * q[:, 1] + at[5]] for q in p]))
            paths = []
        num = []
    return out


def undash(paths, xs):
    """A member's line from its dashes: its height at each of `xs`, where the line may bend."""
    a, b = [], []
    for p in paths:
        p = p[:-1] if len(p) > 1 and np.allclose(p[0], p[-1]) else p
        if len(p) != 4:                                                      # a dash that goes round a bend
            continue
        side = np.hypot(*(np.roll(p, -1, 0) - p).T)
        k = 0 if side[0] + side[2] < side[1] + side[3] else 1               # the two short sides are the ends of the dash
        ends = (p[k] + p[k + 1]) / 2, (p[(k + 2) % 4] + p[(k + 3) % 4]) / 2
        q, r = sorted(ends, key=lambda e: e[0])
        a.append(q)
        b.append(r)
    a, b = np.array(a), np.array(b)
    n, tol = len(xs), 0.02 * (xs[1] - xs[0])
    left, right = np.full(n, np.nan), np.full(n, np.nan)                     # the height at each day by the piece before it and the one after
    for i in range(n - 1):
        k = (a[:, 0] > xs[i] - tol) & (b[:, 0] < xs[i + 1] + tol)
        if not k.any():
            continue
        px, py = np.r_[a[k, 0], b[k, 0]], np.r_[a[k, 1], b[k, 1]]
        if np.ptp(px) < 0.1 * (xs[1] - xs[0]):
            continue
        s, c = np.polyfit(px - xs[i], py, 1)
        right[i], left[i + 1] = c, c + s * (xs[i + 1] - xs[i])
    with np.errstate(all='ignore'):
        both = np.where(np.isfinite(left) & np.isfinite(right), (left + right) / 2, np.where(np.isfinite(left), left, right))
    return both, left - right


def read(pdf, run: date):
    """A chart -> {'run', 'members': (101, 46) m/s, 'mean', 'low', 'high': the lines drawn through them, 'usual': ECMWF's own normal}."""
    shapes = drawn(pdf)
    lines = [(c, p[0]) for c, k, p in shapes if k == 'S' and len(p) == 1]
    # a line's points, a day each, from the last to the first; one that lies straight between its neighbours is left out of the drawing
    wide = [(c, p[np.argsort(p[:, 0])]) for c, p in lines if POINTS // 2 < len(p) <= POINTS]
    if not wide:
        raise Changed('no line of a point a day')
    edge = wide[0][1][[0, -1], 0]
    xs = np.linspace(*edge, POINTS)
    gap = xs[1] - xs[0]
    long = [(c, np.c_[xs, np.interp(xs, p[:, 0], p[:, 1])]) for c, p in wide
            if abs(p[0, 0] - edge[0]) + abs(p[-1, 0] - edge[1]) < 0.1 and np.abs(p[:, 0] - xs[np.rint((p[:, 0] - xs[0]) / gap).astype(int).clip(0, POINTS - 1)]).max() < 0.02 * gap]
    blue = [p for c, p in long if c == BLUE]
    # the normal's own line has a black edge: the same line in black just before it (its percentiles have none, and run off the scale at times)
    red = [p for (b, q), (c, p) in zip(long, long[1:]) if c == RED and b == BLACK and np.allclose(p, q)]
    fans = [p for c, k, p in shapes if k == 'f' and c == BLUE and len(p) > POINTS]
    if len(blue) != 3 or len(red) != 1 or not LEAST <= len(fans) <= 110:
        raise Changed(f'{len(blue)} lines through the members, {len(red)} normals, {len(fans)} members')
    # the ticks of the scale: short lines that end at the left edge, and the dotted line at nought
    ticks = sorted(p[0, 1] for c, p in lines if len(p) == 2 and abs(p[0, 1] - p[1, 1]) < 1e-3 and p[:, 0].max() < xs[0] + 0.1 and p[:, 0].max() > xs[0] - 0.1 and np.ptp(p[:, 0]) < 10)
    dots = [np.concatenate(p) for c, k, p in shapes if k == 'f' and c == BLACK and len(p) > 100]
    dots = [d for d in dots if np.ptp(d[:, 1]) < 2 and np.ptp(d[:, 0]) > 0.9 * np.ptp(xs)]
    if len(ticks) < 4 or np.ptp(np.diff(ticks)) > 0.05 or len(dots) != 1:
        raise Changed(f'{len(ticks)} ticks and {len(dots)} lines at nought')
    nought, tick = float(np.mean(dots[0][:, 1])), float(np.mean(np.diff(ticks)))
    if min(abs(t - nought) for t in ticks) > 0.3:
        raise Changed('no tick at nought')
    at = lambda y: (np.asarray(y) - nought) / tick                           # noqa: E731  in ticks
    mid = red[0][:, 1]
    ours = np.array([normal(run + timedelta(days=i)) for i in range(POINTS)])
    out = {s: float(np.mean(np.abs(at(mid) * s - ours))) for s in (1, 2, 5, 10, 20)}
    step = min(out, key=out.get)
    if out[step] > 6 or sorted(out.values())[1] < 1.5 * out[step]:
        raise Changed(f'the steps of its scale are not clear: {out}')
    got = [undash(p, xs) for p in fans]
    members = at(np.array([g[0] for g in got])) * step
    bend = np.abs(np.array([g[1] for g in got])) * step / tick
    lo, md, hi = (at(p[:, 1]) * step for p in sorted(blue, key=lambda p: p[:, 1].mean()))
    # do the members have the mean and the percentiles that are drawn?
    holes = int((~np.isfinite(members)).sum())
    if holes:
        raise Changed(f'the members have {holes} holes')
    miss = float(np.abs(members.mean(0) - md).max())
    edges = max(float(np.abs(np.percentile(members, q, axis=0) - line).mean()) for q, line in ((10, lo), (90, hi)))
    if miss > 0.4 or edges > 1 or np.nanpercentile(bend, 99) > 0.6:
        raise Changed(f'the members do not add up: {miss:.1f} m/s from their mean, {edges:.1f} from the 10th and 90th percentile')
    return {'run': run, 'members': members, 'mean': md, 'low': lo, 'high': hi, 'usual': at(mid) * step, 'step': step, 'miss': miss}


# ── getting it ───────────────────────────────────────────────────────────────
def runs():
    """The days whose 00Z run has a chart, the newest first."""
    j = json.loads(get(f'{API}/schema/?product={CHART}', tries=3))
    p = next(q for q in j['paths'][f'/products/{CHART}/']['get']['parameters'] if q['name'] == 'base_time')
    return sorted({date.fromisoformat(x[:10]) for x in p['schema']['enum'] if 'T00' in x}, reverse=True)


def fetch(run: date):
    j = json.loads(get(f'{API}/products/{CHART}/?format=pdf&area=nh&base_time={run:%Y-%m-%d}T00:00:00Z', tries=3))
    url = j['data']['link']['href']
    if not url.startswith('https://charts.ecmwf.int/'):
        raise Changed(f'its chart is at {url[:80]}')
    time.sleep(PAUSE)
    return get(url, tries=3)


def _kept(run):
    try:
        with np.load(STORE / f'{run:%Y%m%d}.npz') as z:
            return {'run': run, **{k: z[k] for k in z.files}}
    except Exception:                                                        # noqa: BLE001  (not yet, or half written)
        return None


def newest(now: date | None = None):
    """The newest run there is, from what is kept or from ECMWF; None when the last one is older than OLD days."""
    now = now or datetime.now(timezone.utc).date()
    there = [now - timedelta(days=i) for i in range(OLD + 1)]
    if not _kept(now):
        try:
            there = [d for d in runs() if d in there]
        except Exception as e:                                               # noqa: BLE001  (their site is away: what is kept will do)
            print(f'lr_ecvortex: {type(e).__name__}: {e}'[:200], file=sys.stderr)
    for run in there:
        r = _kept(run)
        if r:
            return r
        if (now - run).days > 2 and any(_kept(d) for d in there):
            continue
        try:
            r = read(fetch(run), run)
        except (Missing, OSError, KeyError, ValueError) as e:
            print(f'lr_ecvortex: {run}: {type(e).__name__}: {e}'[:250], file=sys.stderr)
            time.sleep(PAUSE)
            continue
        STORE.mkdir(parents=True, exist_ok=True)
        np.savez_compressed(STORE / f'{run:%Y%m%d}.npz', **{k: np.asarray(v, np.float32) for k, v in r.items() if k != 'run'})
        return r
    return None


# ── what the page shows ──────────────────────────────────────────────────────────
def _pc(share):
    return round(100 * float(share), 1)


def outlook(r):
    """A run -> vortex.outlook, in the shape of GEFS's (mdata/lr_vortex.py), with what is ECMWF's own: `model`, `count`, and how many
    of the forecasts reverse."""
    run, u = r['run'], np.asarray(r['members'], float)[:, 1:]                # from the day after the run
    days = [run + timedelta(days=i) for i in range(1, u.shape[1] + 1)]
    n, weeks = len(u), []
    for k in range(u.shape[1] // 7):
        d, part = days[7 * k:7 * k + 7], u[:, 7 * k:7 * k + 7]
        mine, norm = part.mean(1), float(np.mean([normal(x) for x in d]))
        season, low = d[3].month in BREAKDOWN, int((part.min(1) < 0).sum())
        weeks.append({'week': k + 1, 'from': f'{d[0]}T00:00Z', 'to': f'{d[-1] + timedelta(days=1)}T00:00Z', 'u': round(float(mine.mean()), 1), 'normal': round(norm, 1),
                      'sd': round(float(mine.std()), 1), 'weaker': _pc((mine < norm).mean()), 'rev': _pc(low / n), 'below': low,
                      'usual': round(usual(d[3]), 1) if season else None, 'season': season})
    whole = None
    if all(d.month in BREAKDOWN for d in days) and r['mean'][0] >= 0:
        low = int((u.min(1) < 0).sum())
        # the days on which each of those first reverses: the middle one
        first = sorted(int(np.argmax(m < 0)) for m in u if (m < 0).any())
        whole = {'to': f'{days[-1] + timedelta(days=1)}T00:00Z', 'rev': _pc(low / n), 'below': low,
                 **({'when': [days[first[int(q * (len(first) - 1))]].isoformat() for q in (0.1, 0.5, 0.9)]} if len(first) >= 10 else {})}
    line = lambda a: [round(float(x), 1) for x in a]                         # noqa: E731
    from .lr_vortex import fit
    return {'model': 'ECMWF', 'run': f'{run}T00:00Z', 'fit': 'as it comes', 'count': n, 'days': [d.isoformat() for d in days], 'members': [line(m) for m in u],
            'mean': line(np.asarray(r['mean'])[1:]), 'weeks': weeks, 'five': whole, 'record': None, 'uk': fit()['uk']}


if __name__ == '__main__':
    try:
        got = newest()
        if not got:
            sys.exit('no chart of the last days')
        o = outlook(got)
        print('run', o['run'], o['count'], 'members, tick', got.get('step'), 'out by at most', round(float(got['miss']), 2))
        for w in o['weeks']:
            print(f"{w['from'][:10]}  {w['u']:6.1f} m/s  normal {w['normal']:5.1f}  sd {w['sd']:4.1f}  weaker {w['weaker']:5.1f}%  reversed {w['below']} ({w['rev']}%)  usual {w['usual']}%")
        print(o['five'])
    except Exception:
        traceback.print_exc()
        sys.exit(1)
