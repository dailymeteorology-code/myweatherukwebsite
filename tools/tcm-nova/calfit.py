"""Fit TCM NOVA's lightning calibration on archived Main Runs, test it on days it did not see, and fit the 3-day
outlook's day curve (9 Dec 2026).

    python calfit.py PAIRS_DIR EXTRA_DIR [--split 2026-11-16] [--write]

PAIRS_DIR holds one npz per archived run (made by the pair builder kept beside the archive copy): every 4th cell of
every 3-hourly frame, the probability as issued ('p'), the raw probability where the run kept it ('u'), whether the
Met Office network recorded lightning within the forecast neighbourhood (10 km + 0.35 km per hour ahead) and 90
minutes ('o'), 'lead', valid time 'vt', whether a curve had been applied ('cal'); and per whole day the day's
issued peak ('day_p') against lightning within 10 km that day ('day_o'). EXTRA_DIR holds the same cells' MUCAPE ('c').

Where a run did not keep the raw field, it is recovered from the issued one: frames with no curve applied ARE raw;
frames through the frozen 24-72 h curve of 28 Oct are inverted (exact below its 43% ceiling); anything else is left
out. The fit uses valid days before --split, the test the days from it on. --write refits on every day and writes
nova/calibration_lightning.json (with the test's numbers) and prints the outlook's day curve.
"""
import argparse
import glob
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from nova import calibrate as C            # noqa: E402
from nova.config import CAL_ERA            # noqa: E402

NY, NX, THIN = 625, 465, 4
SY, SX = -(-NY // THIN), -(-NX // THIN)
FROZEN = {'x': [0, 0.0051, 0.067, 0.1176, 0.1935], 'y': [0, 0.024, 0.2063, 0.2703, 0.4286]}
FROZEN_FROM = datetime(2026, 10, 28, 18, tzinfo=timezone.utc).timestamp()
BANDS = [(0, 24), (24, 48), (48, 72), (72, 97)]
DAY_KNOTS = [0, .005, .01, .02, .03, .04, .05, .07, .1, .14, .2, .3, .5, 1.0]


class Acc:
    def __init__(self):
        self.v = np.zeros(5)                      # n, sum f, sum f^2, sum f*o, sum o

    def add(self, f, o):
        ok = np.isfinite(f)
        f, o = f[ok].astype(np.float64), o[ok].astype(np.float64)
        self.v += [f.size, f.sum(), (f * f).sum(), (f * o).sum(), o.sum()]

    def line(self):
        n, sf, sf2, sfo, so = self.v
        if not n:
            return 'no data'
        rate, bs = so / n, (sf2 - 2 * sfo + so) / n
        ref = rate * (1 - rate)
        return (f'mean forecast {sf / n * 100:6.3f}%  observed {rate * 100:6.3f}%  ratio {sf / n / rate if rate else float("nan"):5.2f}  '
                f'Brier {bs:.6f}  BSS {1 - bs / ref if ref else float("nan"):+.3f}')


def raw_of(z, i, init):
    p, u = z['p'][i].astype(np.float32), z['u'][i].astype(np.float32)
    lead = float(z['lead'][i])
    if np.isfinite(u).any():
        return u
    if not z['cal'][i]:
        return p
    if init >= FROZEN_FROM and 24 <= lead < 72:
        return np.where(p >= 0.4285, np.nan, np.interp(p, FROZEN['y'], FROZEN['x'])).astype(np.float32)
    return None


def load(pairs, extra):
    runs = []
    for f in sorted(glob.glob(str(Path(pairs) / 'main-*.npz'))):
        z = dict(np.load(f))
        x = Path(extra) / Path(f).name
        z['c'] = np.load(x)['c'].astype(np.float32) if x.exists() else np.full(z['p'].shape, np.nan, np.float32)
        z['init_ts'] = datetime.fromisoformat(str(z['init'])).timestamp()
        z['name'] = Path(f).stem
        runs.append(z)
    return runs


def day_of(ts):
    return datetime.fromtimestamp(float(ts), timezone.utc).strftime('%Y-%m-%d')


def histograms(runs, with_cape=True):
    by_day = {}
    for z in runs:
        for i, lead in enumerate(z['lead']):
            r = raw_of(z, i, z['init_ts'])
            if r is None:
                continue
            H = by_day.setdefault(day_of(z['vt'][i]), {})
            b = C.lead_bucket(float(lead))
            if not with_cape:
                C.hist_add(H, (b, -1), r, z['o'][i])
                continue
            cl = C.cape_class(z['c'][i])
            for c in (-1, 0, 1, 2):
                m = cl == c
                if m.any():
                    C.hist_add(H, (b, c), r[m], z['o'][i][m])
    return by_day


def blur(a):
    """Box blur of one thinned cell (8 km) each way, twice: about what the outlook's own smoothing does."""
    g = a.reshape(SY, SX)
    for _ in range(2):
        p = np.pad(g, 1, mode='edge')
        g = sum(p[dy:dy + SY, dx:dx + SX] for dy in range(3) for dx in range(3)) / 9
    return g.ravel()


def day_fields(z, spec):
    """Per UTC day of this run: the day's peak of the calibrated probability (every frame of the day needed)."""
    out = {}
    by = {}
    for i, vt in enumerate(z['vt']):
        by.setdefault(day_of(vt), []).append(i)
    dates = [str(d) for d in z['day_dates']]
    for d, idx in by.items():
        if d not in dates or len(idx) < 8:
            continue
        mx = None
        for i in idx:
            r = raw_of(z, i, z['init_ts'])
            if r is None:
                mx = None
                break
            f = C.apply_lightning(r, float(z['lead'][i]), z['c'][i], spec) if spec else r
            mx = f if mx is None else np.fmax(mx, f)
        if mx is not None:
            j = dates.index(d)
            out[d] = (mx, z['day_p'][j].astype(np.float32), z['day_o'][j], int(z['day_n'][j]), float(np.mean(z['lead'][idx])))
    return out


WORDS = [(0.02, 'TSTM'), (0.05, 'MRGL'), (0.15, 'SLGT'), (0.30, 'ENH'), (0.45, 'MDT'), (0.60, 'HIGH')]


def words_table(rows, label):
    tab = {w: [0, 0] for _, w in WORDS}
    quiet = []
    for f, o, n in rows:
        lv = np.full(f.shape, -1)
        for q, (t, _) in enumerate(WORDS):
            lv[f >= t] = q
        for q, (_, w) in enumerate(WORDS):
            s = lv == q
            tab[w][0] += int(s.sum()); tab[w][1] += int(o[s].sum())
        if n == 0:
            quiet.append(((f >= 0.02).mean(), (f >= 0.05).mean(), float(np.nanmax(f))))
    q = np.array(quiet) if quiet else np.zeros((0, 3))
    print(f'  {label}: ' + '  '.join(f'{w} {v[1] / v[0] * 100:.1f}% of {v[0]:,}' for w, v in tab.items() if v[0]))
    if len(q):
        print(f'     {len(q)} run-days with no lightning anywhere: map at TSTM or above {q[:, 0].mean() * 100:.1f}%, '
              f'MRGL or above {q[:, 1].mean() * 100:.2f}%, peak {q[:, 2].mean() * 100:.1f}% on average (highest {q[:, 2].max() * 100:.0f}%)')


def evaluate(runs, test_days, specs, regions=None):
    acc = {}
    def A(*k):
        return acc.setdefault(k, Acc())
    for z in runs:
        for i, lead in enumerate(z['lead']):
            d = day_of(z['vt'][i])
            if d not in test_days:
                continue
            r = raw_of(z, i, z['init_ts'])
            if r is None:
                continue
            o, lead = z['o'][i], float(lead)
            band = next(k for k, (a, b) in enumerate(BANDS) if a <= lead < b)
            cl = C.cape_class(z['c'][i])
            fs = {'issued': z['p'][i].astype(np.float32), 'raw': r}
            for name, sp in specs.items():
                fs[name] = C.apply_lightning(r, lead, z['c'][i] if sp.get('use_cape', True) else None, sp)
            for name, f in fs.items():
                A(name, 'all').add(f, o)
                A(name, 'band', band).add(f, o)
                A(name, 'month', d[:7]).add(f, o)
                for c in (0, 1, 2):
                    A(name, 'cape', c).add(f[cl == c], o[cl == c])
                if regions is not None:
                    for ri, rn in enumerate(regions[1]):
                        A(name, 'region', rn).add(f[regions[0] == ri], o[regions[0] == ri])
    return acc


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('pairs'); ap.add_argument('extra')
    ap.add_argument('--split', default='2026-11-16')
    ap.add_argument('--write', action='store_true')
    a = ap.parse_args()
    runs = load(a.pairs, a.extra)
    hc, hn = histograms(runs, True), histograms(runs, False)
    days = sorted(hc)
    train, test = [d for d in days if d < a.split], [d for d in days if d >= a.split]
    ev = lambda H, ds: sum(1 for d in ds if any(h[2].sum() > 0 for h in H[d].values()))
    print(f'{len(runs)} runs; {len(days)} valid days ({days[0]} to {days[-1]}); fit on {len(train)} days '
          f'({ev(hc, train)} with lightning), test on {len(test)} days ({ev(hc, test)} with lightning)')
    fit_c = C.fit_lightning(hc, train)
    try:
        from nova.regions import region_map, REGIONS
        from nova.grid import Grid
        t = np.load('D:/TCM-NOVA/data/terrain/gb2km-terrain-1.1.0.npz')
        regions = (region_map(Grid.get('gb2km'), t['land_frac'])[::THIN, ::THIN].ravel(), REGIONS)
    except Exception:
        regions = None
    acc = evaluate(runs, set(test), {'new': fit_c}, regions)
    names = ['issued', 'raw', 'new']
    print('\n=== HELD-OUT DAYS: thunderstorm probability against lightning within the neighbourhood, 90 min ===')
    for g, keys in (('all', [()]), ('band', [(k,) for k in range(4)]), ('month', sorted({k[2:] for k in acc if k[1] == 'month'})),
                    ('cape', [(c,) for c in range(3)]), ('region', sorted({k[2:] for k in acc if k[1] == 'region'}))):
        for k in keys:
            lab = {'band': lambda k: f'lead {BANDS[k[0]][0]}-{BANDS[k[0]][1]} h', 'cape': lambda k: ['MUCAPE <100', 'MUCAPE 100-300', 'MUCAPE 300+'][k[0]]}.get(g, lambda k: ' '.join(map(str, k)) or 'all')(k)
            print(f'-- {lab}')
            for nm in names:
                if (nm, g, *k) in acc:
                    print(f'   {nm:<20} {acc[(nm, g, *k)].line()}')
    # whole days on the held-out days: the page's risk words
    print('\n=== HELD-OUT DAYS: the page\'s whole-day risk words against lightning within 10 km that day ===')
    rows_old, rows_new = [], []
    for z in runs:
        for d, (f, fold, o, n, _) in day_fields(z, fit_c).items():
            if d in test:
                rows_new.append((f, o, n)); rows_old.append((fold, o, n))
    rows_raw = []
    for z in runs:
        for d, (f, _, o, n, _) in day_fields(z, None).items():
            if d in test:
                rows_raw.append((f, o, n))
    words_table(rows_old, 'as issued'); words_table(rows_raw, 'raw'); words_table(rows_new, 'new calibration')
    # the outlook's day curve: blurred whole-day peak of the calibrated probability -> lightning within 10 km that day
    final = C.fit_lightning(hc) if a.write else fit_c
    dd = {'train': [], 'test': []}
    for z in runs:
        for d, (f, _, o, n, lead) in day_fields(z, final if a.write else fit_c).items():
            dd['test' if d in test else 'train'].append((blur(np.nan_to_num(f)), o))
    def day_hist(rows):
        h = np.zeros((3, len(DAY_KNOTS) - 1))
        for f, o in rows:
            k = np.clip(np.searchsorted(DAY_KNOTS, f, side='right') - 1, 0, len(DAY_KNOTS) - 2)
            m = len(DAY_KNOTS) - 1
            h[0] += np.bincount(k, minlength=m); h[1] += np.bincount(k, f, minlength=m); h[2] += np.bincount(k, o.astype(float), minlength=m)
        return h
    for part in ('train', 'test'):
        h = day_hist(dd[part])
        print(f'\n=== whole-day peak (calibrated, smoothed) -> lightning within 10 km that day, {part} days ===')
        print('   ' + '  '.join(f'{h[1][k] / h[0][k] * 100:.1f}%->{h[2][k] / h[0][k] * 100:.1f}% ({int(h[0][k]):,})' for k in range(len(h[0])) if h[0][k]))
    if a.write:
        h = day_hist(dd['train'] + dd['test'])
        keep = h[0] >= 300
        xs, ys = C.pav(h[1][keep] / h[0][keep], h[2][keep] / h[0][keep], h[0][keep])
        print('\nday curve (all days): x', np.r_[0, xs].round(4).tolist(), 'y', np.r_[0, ys].round(4).tolist())
        tot = lambda nm: acc[(nm, 'all')].v
        final.update({'era': None, 'fitted_on': [days[0], days[-1]], 'runs': len(runs),
                      'event': C.EVENT_TEXT,
                      'held_out_test': {'fit_days': [train[0], train[-1]], 'test_days': [test[0], test[-1]],
                                        **{nm: acc[(nm, 'all')].line() for nm in names}}})
        out = {'era': CAL_ERA, 'event_definition': C.EVENT_TEXT, 'fitted_utc': datetime.now(timezone.utc).isoformat(),
               'method': 'tools/tcm-nova/calfit.py on archived Main Runs against the Met Office lightning network',
               'p_thunder': {k: v for k, v in final.items() if k != 'era'}}
        (HERE / 'nova' / 'calibration_lightning.json').write_text(json.dumps(out, indent=1))
        print('written', HERE / 'nova' / 'calibration_lightning.json')


if __name__ == '__main__':
    main()
