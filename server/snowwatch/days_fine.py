"""The detailed maps of a watch over chosen days (days.py), on squares of 500 m: fine.py's sister for 1 Jan 2027's "focused on the snow risk".

    python days_fine.py part <folder> <run>     three forecasts of the Met Office's UK ensemble: each day's new snow, and in which three hours it snows
    python days_fine.py join <folder>           all of them together: fine-<stamp>.bin and fine.json

Which forecasts count, and for how much, is as fine.py has it (WEIGHT), and so are the ways they are fitted to the land and put together. New here: every day has
its own maps (d0_…, d1_…), eight of them show where it snows in each three hours, the forecasts are counted region by region, and each model's own chance is kept
as a small map, so that one can see where they agree."""
import base64
import io
import json
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from scipy import ndimage as nd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import days as Y                                                   # noqa: E402
import engine as E                                                 # noqa: E402
import fine as Q                                                   # noqa: E402

F = 1                                                              # raised when a part or the maps are made another way
RUNS = 12                                                          # how many of the UK ensemble's hourly runs count
H, T0, T1 = E.H, E.T0, E.T1
REGIONS = np.load(E.HERE / 'regions.npz')
REGION, IDS = REGIONS['region'].ravel()[Q.CELL], [str(s) for s in REGIONS['ids']]
TALL = Q.TALL.ravel()[Q.CELL]
LOW, HIGH = TALL < 150, TALL >= 300                                # low ground and hills, in metres
SMALL = 5                                                          # squares of 2 km to one of a small map


# ── three forecasts of the UK ensemble ───────────────────────────────────────
def part(folder, run):
    import h5py
    t0 = time.time()
    base = f'{Q.BASE}{run:%Y/%m/%d}/T{run:%H}00Z/'
    lie, warm, fall = 'snow_depth_water_equivalent', 'temperature_at_screen_level', 'snowfall_accumulation-PT01H'
    days = [i for i, t in enumerate(Y.START) if run < t]           # the days that it has whole
    hours = [t + k * H for t in (Y.START[i] for i in days) for k in range(25)]
    jobs = [(t, f) for f in (lie, warm) for t in sorted(set(hours[::1])) if (t - T0) / H % 3 == 0] + [(t, fall) for t in sorted({t + k * H for t in (Y.START[i] for i in days) for k in range(1, 25)})]
    size = [0]

    def fetch(j):
        t, f = j
        raw = E.get(f'{base}{t:%Y%m%dT%H%M}Z-PT{int((t - run) / H):04d}H00M-{f}.nc')
        size[0] += len(raw)
        return raw

    def read(raw):
        with h5py.File(io.BytesIO(raw), 'r') as h:
            d = next(v for v in h.values() if getattr(v, 'ndim', 0) == 3)
            y = h['projection_y_coordinate'][:]
            J0, I0, NY, NX = Q.J0, Q.I0, Q.NY, Q.NX
            a = d[:, len(y) - J0 - NY:len(y) - J0, I0:I0 + NX][:, ::-1] if y[1] > y[0] else d[:, J0:J0 + NY, I0:I0 + NX]
            a = a.astype('f4')
            fill = d.attrs.get('_FillValue')
        if fill is not None:
            a[a == np.float32(np.ravel(fill)[0])] = np.nan
        return a.reshape(len(a), -1)[:, Q.CELL]

    water, t2, bits = {}, {}, None
    with ThreadPoolExecutor(12) as ex:
        for (t, f), raw in zip(jobs, ex.map(fetch, jobs)):
            a = read(raw)
            if f == lie:
                water[t] = np.maximum(np.nan_to_num(a), 0) * 1000
            elif f == warm:
                t2[t] = a - 273.15
            else:
                if bits is None:
                    bits = np.zeros((len(Y.START), *a.shape), 'u1')
                i = next(i for i in days if Y.START[i] < t <= Y.START[i] + 24 * H)
                k = (int((t - Y.START[i]) / H) - 1) // 3
                bits[i] |= np.where(a * 1000 >= .1, 1 << k, 0).astype('u1')        # a tenth of a mm of melted snow in the hour
    snow = np.full((len(Y.START), *next(iter(water.values())).shape), -1, 'i2')
    for i in days:                                                 # the new snow that lies at its deepest, as fine.py has it
        three = [Y.START[i] + 3 * k * H for k in range(9)]
        D = np.zeros_like(water[three[0]])
        low, new = np.zeros_like(D), np.zeros_like(D)
        for a, b in zip(three, three[1:]):
            was, now = water[a], water[b]
            D = np.where(now >= was, D + (now - was) * np.interp((t2[a] + t2[b]) / 2, *E.DENSE), D * now / np.maximum(was, 1e-6))
            low = np.minimum(low, D)
            new = np.maximum(new, D - low)
        snow[i] = np.clip(np.rint(new * 100), 0, 32000)
    d = Path(folder) / 'uk'
    d.mkdir(parents=True, exist_ok=True)

    def write(f):
        with open(f, 'wb') as fh:
            np.savez_compressed(fh, v=F, event=E.EVENT['id'], days=np.array(days), snow=snow, bits=bits)

    E.replace(d / f'{run:%Y%m%dT%H%MZ}.npz', write)
    # those that count for a day stay: the newest that had it whole
    have, keep = sorted(d.glob('*.npz'))[::-1], set()
    for t in Y.START:
        keep |= set([f for f in have if f.stem < f'{t:%Y%m%dT%H%MZ}'][:RUNS + 1])
    for f in have:
        if f not in keep:
            f.unlink(missing_ok=True)
    print(f'MOGREPS-UK {run:%Y-%m-%dT%HZ}: {snow.shape[1]} forecasts of {len(days)} days, {size[0] / 1e6:.0f} MB, {time.time() - t0:.0f} s', flush=True)


# ── a day's forecasts on the 2 km squares ────────────────────────────────────
def mogreps_uk(folder, i):
    S, B, runs = [], [], []
    for f in sorted((Path(folder) / 'uk').glob('*.npz'))[::-1]:
        try:
            with np.load(f) as z:
                if int(z['v']) != F or str(z['event']) != E.EVENT['id'] or i not in z['days']:
                    continue
                S.append(z['snow'][i] * np.float32(.01))
                B.append(z['bits'][i])
        except (OSError, ValueError, KeyError):
            continue
        runs.append(f'{f.stem[:4]}-{f.stem[4:6]}-{f.stem[6:8]}T{f.stem[9:11]}:00Z')
        if len(runs) == RUNS:
            break
    return (np.concatenate(S), np.concatenate(B), runs) if runs else None


def detailed(i):
    """The newest two runs of the UKV and ICON-EU, and AROME's newest, that have the day: [(name, run, snow)]."""
    root, out = os.environ.get('MODELDATA_DIR'), []
    if not root:
        return out
    sys.path.insert(0, str(E.HERE.parents[1] / 'tools' / 'modeldata'))
    from mdata.common import read_frame
    from mdata.models import MODELS
    a, b = Y.START[i], Y.START[i] + 24 * H
    for m, name, most in (('ukv', 'Met Office UKV', 2), ('icon', 'DWD ICON-EU', 2), ('arome', 'Météo-France AROME', 1)):
        n = 0
        for d in sorted(Path(root, 'frames', m).glob('*'))[::-1]:
            if n == most:
                break
            try:
                run = datetime.strptime(d.name, '%Y%m%dT%H%MZ').replace(tzinfo=timezone.utc)
            except ValueError:
                continue
            if run > a or (MODELS[m].made.get('snow_depth') and not Q._made_now(d, 'snow_depth', MODELS[m].made['snow_depth'])):
                continue
            steps = {t: p for p in Path(d, 'snow_depth').glob('*.bin') if a <= (t := run + int(p.stem) * H) <= b}
            if len(steps) < 8 or min(steps) > a + 3 * H or max(steps) < b - 3 * H:
                continue
            low = new = None
            for t in sorted(steps):
                v = np.nan_to_num(read_frame(steps[t])[0][Q.J0:Q.J0 + Q.NY, Q.I0:Q.I0 + Q.NX].ravel()[Q.CELL])
                low = v if low is None else np.minimum(low, v)
                new = v - low if new is None else np.maximum(new, v - low)
            out.append((name, f'{run:%Y-%m-%dT%H:%MZ}', new))
            n += 1
    return out


def coarse(folder, i):
    """The global ensembles, fitted to the height of the land: [(ensemble, run, snow)]."""
    LO, LA = (q.ravel()[Q.CELL] for q in Q._lonlat())
    out = []
    for ens in E.ENSEMBLES:
        q = Y.of_day(folder, ens, i)
        S = Q.fitted(ens, q[1], LA, LO) if q else None
        if S is not None:
            S = S[np.isfinite(S).all(1)]
        if S is not None and len(S):
            out.append((ens, q[0]['run'], S))
    return out


def spread_out(a, wide):
    """A chance of the 2 km squares smoothed over its neighbours on land and laid on the squares of 500 m (the hours: no height in it)."""
    c = Q.COVER.astype('f4')
    v = nd.gaussian_filter(Q.grid(a), wide) / np.maximum(nd.gaussian_filter(c, wide), 1e-3)
    j, i = np.nonzero(Q.LAND)
    return nd.map_coordinates(v, [(j - 1.5) / 4, (i - 1.5) / 4], order=1, mode='nearest')


def regions(w, snow, bits, best):
    """Region by region: in how many of the forecasts, in per cent, 1 cm or more lies on half of it or more, on a tenth or more, and on less; the best
    estimate's middle value on its low ground and on its hills; and for each three hours the share of the UK ensemble's forecasts in which it
    snows on a tenth of it or more."""
    out = []
    for k, r in enumerate(IDS, 1):
        at = REGION == k
        white = (snow[:, at] >= .95).mean(1)
        seats = [float(w[white >= .495].sum()), float(w[(white >= .095) & (white < .495)].sum()), float(w[white < .095].sum())]
        cm = lambda g: round(float(np.median(best[at & g])), 1) if (at & g).sum() >= 40 else None                         # noqa: E731
        when = [int(round(float(((bits[:, at] >> q & 1).mean(1) >= .095).mean() * 100))) for q in range(8)]
        out.append(dict(id=r, pct=E.share(seats), low=cm(LOW), high=cm(HIGH), most=round(float(np.quantile(best[at], .99)), 1), when=when))
    return out


def small(p):
    """A chance of the 2 km squares as a small map, a byte a square (255: sea)."""
    f = lambda a: a[:Q.NY // SMALL * SMALL, :Q.NX // SMALL * SMALL].reshape(Q.NY // SMALL, SMALL, -1, SMALL).sum((1, 3))      # noqa: E731
    n = f(Q.COVER.astype('f4'))
    return base64.b64encode(np.where(n >= 4, np.clip(np.rint(f(Q.grid(p)) / np.maximum(n, 1)), 0, 100), 255).astype('u1').tobytes()).decode()


def roads(snow, most, p1, at):
    """The worst five km in a row of every main road (fine.py roads), for the snow alone."""
    f, out = E.HERE.parents[1] / 'public' / 'geo' / 'main-roads.json', []
    if not f.exists():
        return out
    for r in json.loads(f.read_text(encoding='utf-8'))['roads']:
        p = np.array(r['line'], float).reshape(-1, 2)
        c = Q.square(p[:, 0], p[:, 1])
        p, c = p[c >= 0], c[c >= 0]
        if len(c) < 6:
            continue
        run = lambda a: np.array([a[i:i + 5].min() for i in range(len(a) - 4)])                                    # noqa: E731
        s, u, q = run(at[snow[c]]), run(at[most[c]]), run(p1[c].astype(float))
        i = int(np.argmax(s + q / 1000))
        if u[i] >= .45:
            out.append(dict(name=r['name'], cm=round(float(s[i]), 1), most=round(float(u[i]), 1), p1=int(q[i]), snow_at=[round(float(v), 3) for v in p[i + 2]]))
    return out


def one_day(folder, i):
    uk = mogreps_uk(folder, i)
    if not uk:
        raise SystemExit('no run of the UK ensemble yet')
    S, B, runs = uk
    more, big = detailed(i), coarse(folder, i)
    groups = {k: v for k, v in dict(mogreps_uk=[S], detailed=[q[2][None] for q in more], coarse=[q[2] for q in big]).items() if v}
    whole = sum(Q.WEIGHT[g] for g in groups)
    snow = np.concatenate([a for v in groups.values() for a in v])
    w = np.concatenate([np.full(len(a), Q.WEIGHT[g] / whole / len(v) / len(a)) for g, v in groups.items() for a in v]).astype('f4')
    w /= w.sum()
    two = dict(snow_most=Q.spread(w, snow, [.9])[0])
    two['snow'] = np.minimum(np.minimum(Q.matched(w, snow), two['snow_most']), Q.if_it_snows(w, snow))
    for k, least in ((1, .95), (5, 4.75), (10, 9.5)):
        two[f'snow_{k}'] = np.tensordot(w, (snow >= least).astype('f4'), 1) * 100
    layers, rows = [], []
    for k, unit in (('snow', 'cm'), ('snow_most', 'cm'), ('snow_1', '%'), ('snow_5', '%'), ('snow_10', '%')):
        v = Q.by_height(two[k], 1.2 if unit != '%' else 1.8)
        layers.append(dict(id=f'd{i}_{k}', unit=unit, day=i))
        rows.append(np.clip(np.rint(np.interp(v, Q.SNOW, np.arange(len(Q.SNOW))) if unit == 'cm' else v), 0, 200).astype('u1'))
    for q in range(8):
        layers.append(dict(id=f'd{i}_fall_{q}', unit='%', day=i))
        rows.append(np.clip(np.rint(spread_out((B >> q & 1).mean(0) * 100, 1.6)), 0, 100).astype('u1'))
    # from when to when: of the UK ensemble's forecasts with 1 cm or more, the middle one's; none where fewer than four have it
    has, on = (S >= .95) & (B > 0), np.stack([B >> q & 1 for q in range(8)]).astype(bool)
    n, jj, ii = has.sum(0), *np.nonzero(Q.LAND)
    for k, a in (('first', on.argmax(0) * 3), ('last', 24 - on[::-1].argmax(0) * 3)):
        v = np.where(has, a, np.nan).astype('f4')
        v[:, n == 0] = 0
        g = np.full(Q.NY * Q.NX, 255, 'u1')
        g[Q.CELL] = np.where(n >= 4, np.rint(np.nanmedian(v, 0) / 3) * 3 + 24 * i, 255)
        layers.append(dict(id=f'd{i}_{k}', unit='h', day=i))
        rows.append(g.reshape(Q.NY, Q.NX)[jj // 4, ii // 4])
    p1 = lambda a: (a >= .95).mean(0) * 100                                                                       # noqa: E731
    own = [dict(id='mogreps_uk', name='Met Office MOGREPS-UK', n=len(S), run=runs[0], p=small(p1(S)))] + [dict(id=e, name=E.ENSEMBLES[e][0], n=len(a), run=r, p=small(p1(a))) for e, r, a in big]
    return dict(date=Y.DATES[i], forecasts=len(snow), regions=regions(w, snow, B, two['snow']), roads=roads(rows[0], rows[1], rows[2], np.array(Q.SNOW)), models=own,
                sources=[dict(name='Met Office MOGREPS-UK', members=len(S), first=runs[-1], run=runs[0], km=2)] + [dict(name=n, run=r, members=1, km=7 if 'ICON' in n else 2) for n, r, _ in more]), layers, rows


def join(folder):
    t0, d = time.time(), Path(folder)
    stamp = f'{datetime.now(timezone.utc):%Y%m%dT%H%M%SZ}'
    now = f'{stamp[:4]}-{stamp[4:6]}-{stamp[6:8]}T{stamp[9:11]}:{stamp[11:13]}:{stamp[13:15]}Z'
    days, layers, rows = [], [], []
    for i in range(len(Y.DATES)):
        j, a, b = one_day(folder, i)
        days.append(j)
        layers += a
        rows += b
    past = []
    try:
        past = [x for x in json.loads((d / 'fine-history.json').read_text(encoding='utf-8')) if x['event'] == E.EVENT['id'] and x['v'] == F]
    except (OSError, ValueError, KeyError):
        pass
    past.append(dict(v=F, event=E.EVENT['id'], at=now, days=[{r['id']: r['pct'][:2] for r in x['regions']} for x in days]))
    past = past[-72:]
    meta = dict(v=F, event=E.EVENT['id'], kind='days', updated=now, file=f'fine-{stamp}.bin', from_=f'{T0:%Y-%m-%dT%H:%MZ}', layers=layers, cm=Q.SNOW, squares=dict(n=int(Q.LAND.sum()), two=len(Q.CELL)),
                forecasts=dict(snow=max(x['forecasts'] for x in days)), weight=Q.WEIGHT, days=days, small=dict(nx=Q.NX // SMALL, ny=Q.NY // SMALL, d=2000 * SMALL),
                history=[dict(at=x['at'], days=x['days']) for x in past[-30:]])
    E.replace(d / f'fine-{stamp}.bin', lambda f: f.write_bytes(b''.join(r.tobytes() for r in rows)))
    E.replace(d / 'fine.json', lambda f: f.write_text(json.dumps(meta, ensure_ascii=False, separators=(',', ':')), encoding='utf-8'))
    E.replace(d / 'fine-history.json', lambda f: f.write_text(json.dumps(past, separators=(',', ':')), encoding='utf-8'))
    for f in sorted(d.glob('fine-*.bin'), key=lambda f: f.stat().st_mtime)[:-3]:
        f.unlink(missing_ok=True)
    print('detailed maps: ' + '; '.join(f"{x['date']} {x['forecasts']} forecasts, {len(x['sources'])} detailed runs, {len(x['models']) - 1} ensembles" for x in days) + f'; {time.time() - t0:.0f} s', flush=True)


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    if sys.argv[1] == 'part':
        try:
            part(sys.argv[2], E.at(sys.argv[3]))
        except E.Gone as e:
            print(f'not there yet: {e}', file=sys.stderr)
            sys.exit(3)
    else:
        join(sys.argv[2])
