"""Probability calibration for TCM NOVA.

Since NOVA 3 (22 Dec 2026) the Main Run's thunder chance comes from nova3.py's equation, which is fitted to lightning
itself, and since Hyper-Short 4 (the 23rd) so does Hyper-Short's: the curves below are no longer applied to either. They stay as the
record of how 2.3 was made; `observed_events` and `rain_scores` are still at work every night (nova/nightly/).

    python -m nova.calibrate hindcast 2026-07-01 2026-10-15 --every 5     # build the sample
    python -m nova.calibrate fit                                            # fit + cross-validate

1. HINDCAST. NOVA's own Main Run is re-run for past initialisations from the archived
   AWS forecasts (UKV, MO Global, IFS, IFS ENS, AIFS, AIFS ENS, GFS, GEFS — DWD keeps
   only ~24 h online, so ICON is absent from hindcasts and that is recorded).
   Runs go to their own namespace (`hindcast/`), never mixed with live runs.
2. EVENTS (independent observations). A thunderstorm event at a cell/valid time is
   observed when, within the forecast's own neighbourhood radius and ±90 min:
     radar rain rate ≥ 25 mm/h (≈45 dBZ, the conventional convective-core threshold), or
     a lightning strike in the local archive.
   Radar cores are a PROXY for thunder (some heavy showers are not electrified); this is
   stated in the calibration record.
3. FIT. Pool-adjacent-violators (isotonic) reliability mapping p_raw -> observed frequency,
   per lead window, on a spatially thinned sample (every 4th cell each way, to reduce
   neighbour autocorrelation). Deterministic statistics, not machine learning of fields.
4. VALIDATION. Leave-one-day-out: each day's Brier score is computed with a mapping fitted
   on the other days. The mapping is only applied if it improves the cross-validated Brier
   score; otherwise the record says "not applied".

THE LIGHTNING CALIBRATION (era 'v5-lightning', 9 Dec 2026; replaces 2-4 above for the Main Run)
   Why: the published probabilities ran several times too high (the user: "predicting values way too
   high"). Checked against the Met Office lightning network over 131 archived Main Runs (18 Oct - 9 Dec):
   the 'v5' curves were fitted once, on 28 Oct from 8-9 October days, with radar cores >= 25 mm/h counted
   as thunder; the 24-72 h curve multiplied probabilities by 3-4 (and lifted 0.5% to 2.4%), and the
   nightly job that should have corrected it failed every night from then on (it ran out of memory
   on the NOVA-AI rows). The raw V5 probability itself runs high where instability is weak (MUCAPE
   under 100 J/kg: 4-12 times too high in the first two days) and at its top end, and a little low
   on day 4 where storms are well set up. See tools/tcm-nova/CALIBRATION.md for the numbers.
   What:
   - the event is LIGHTNING ONLY: a Met Office strike within the forecast's own neighbourhood
     (10 km + 0.35 km per hour ahead) within 90 minutes. Radar cores are no longer counted.
   - an isotonic curve per lead bucket (0-12, 12-24, 24-48, 48-72, 72+ h) for the cells where the
     instability is weak (MUCAPE under 100 J/kg); everywhere else the probability is left as V5 makes
     it. Tested on days the fit did not see, that was the only form that beat the raw probability in
     both tests (a held-out late-November/December spell, and leaving out each week in turn): full
     curves for every class learned October's relationships and under-forecast later on. Each curve
     is pinned at (0, 0), so a near-zero value can never be lifted, is flat beyond the highest
     well-sampled probability, and is shrunk towards no change while it has few lightning days.
     Curves are blended linearly in lead between the buckets' centres, so a field never jumps from
     one hour to the next (the old curves stopped dead at T+72).
   - fitted from per-day histograms (n, sum of p, events per probability bin), so the nightly refit
     is a few megabytes and leave-days-out tests are cheap.
   - shipped as nova/calibration_lightning.json (fitted by tools/tcm-nova/calfit.py on the archive,
     with its held-out test). The nightly job refits from its own lightning-only pairs and replaces
     the shipped curves only when its fit beats them on the most recent third of the days.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import numpy as np
from scipy import ndimage

from . import store
from .config import CAL_ENGINES, CAL_ERA, CAL_SINCE, DATA
from .grid import Grid, coarsen_sampler
from .hyper import obs
from .io_aws import log
from . import ai_cal
from .weights import WINDOWS, window_index

CAL_FILE = DATA / 'calibration.json'
SHIPPED_FILE = Path(__file__).with_name('calibration_lightning.json')
THIN = 4
MIN_DAYS = 8
CORE_MMH = 25.0
FORM = 'lightning-v1'
LEAD_BUCKETS = [(0, 12), (12, 24), (24, 48), (48, 72), (72, 1e9)]
LEAD_NODES = [6, 18, 36, 60, 84]                  # where each bucket's curve holds fully
CAPE_EDGES = [100.0, 300.0]                       # MUCAPE classes: under 100, 100-300, 300+ J/kg
KNOTS = [0, .001, .002, .005, .01, .015, .02, .03, .04, .05, .065, .08, .1, .125, .15, .2, .25, .3, .4, .5, .6, .75, 1.0]
MIN_BIN_N = 2000                                  # a probability bin thinner than this is pooled with the one below
TRUST_EVENT_DAYS = 6                              # lightning days before a curve is used at full strength
CURVE_CLASSES = (0,)                              # the MUCAPE classes that get a curve; the others stay raw
MIN_EVENT_DAYS = 6                                # lightning days before the nightly job may replace the shipped curves
LIVE_FORMAT = 'l1'                                # learning/pairs/<product>-<day>.l1.npz: lightning-only events
AI_MAX_ROWS = 1_500_000                           # NOVA-AI is trained on at most this many rows
EVENT_TEXT = 'a Met Office lightning strike within the forecast neighbourhood (10 km + 0.35 km per hour ahead), within 90 minutes'


def pav(x, y, w=None):
    """Isotonic regression by pool-adjacent-violators. Returns knots (x, fitted y)."""
    order = np.argsort(x)
    x, y = np.asarray(x, float)[order], np.asarray(y, float)[order]
    w = np.ones_like(y) if w is None else np.asarray(w, float)[order]
    blocks = [[y[i], w[i], x[i], x[i]] for i in range(len(y))]
    out = []
    for b in blocks:
        out.append(b)
        while len(out) > 1 and out[-2][0] > out[-1][0]:
            v2, w2, lo2, hi2 = out.pop()
            v1, w1, lo1, hi1 = out.pop()
            out.append([(v1 * w1 + v2 * w2) / (w1 + w2), w1 + w2, lo1, hi2])
    xs = np.array([(b[2] + b[3]) / 2 for b in out])
    ys = np.array([b[0] for b in out])
    return xs, ys


def binned(p, o, nbins=20):
    """Collapse a huge sample into bins (equal-width in p) before PAV."""
    idx = np.minimum((p * nbins).astype(int), nbins - 1)
    n = np.bincount(idx, minlength=nbins)
    pm = np.bincount(idx, p, minlength=nbins) / np.maximum(n, 1)
    om = np.bincount(idx, o, minlength=nbins) / np.maximum(n, 1)
    keep = n > 0
    return pm[keep], om[keep], n[keep]


def apply_curve(p, curve):
    if not curve or not curve.get('applied'):
        return p
    xs, ys = np.asarray(curve['x']), np.asarray(curve['y'])
    return np.interp(p, np.r_[0, xs, 1], np.r_[0, ys, ys[-1]]).astype(np.float32)


_CACHE = {}


def _era_file(path):
    try:
        d = json.loads(Path(path).read_text())
    except Exception:
        return {}
    return d if d.get('era') == CAL_ERA else {}          # curves of another era (old engines, old event) never apply


def spec_for(field):
    """The calibration in force for a field: the nightly fit when it was accepted, else the shipped one."""
    if 'cal' not in _CACHE:
        _CACHE['cal'], _CACHE['shipped'] = _era_file(CAL_FILE), _era_file(SHIPPED_FILE)
    s = _CACHE['cal'].get(field)
    if isinstance(s, dict) and s.get('form') == FORM and not s.get('applied'):
        s = None                                          # the nightly fit was not good enough: keep the shipped curves
    return s if s is not None else _CACHE['shipped'].get(field)


def calibrate_field(p, lead_h, field='p_thunder', cape=None):
    """Used by the Main Run: map a raw probability through the curve for its lead time (and, with the lightning
    calibration, its MUCAPE class: `cape` is the MUCAPE field in J/kg, or None)."""
    spec = spec_for(field)
    if not spec:
        return p, False
    if spec.get('form') == FORM:
        return apply_lightning(p, lead_h, cape, spec), True
    cur = spec.get(str(window_index(lead_h)))             # the older per-window form
    if cur is None and field == 'hyper_p_thunder':
        return p, False
    return apply_curve(p, cur), bool(cur and cur.get('applied'))


# ── the lightning calibration ────────────────────────────────────────────────────────────────────

def lead_bucket(lead_h):
    for i, (a, b) in enumerate(LEAD_BUCKETS):
        if a <= lead_h < b:
            return i
    return len(LEAD_BUCKETS) - 1


def cape_class(cape):
    """0, 1, 2 by CAPE_EDGES; -1 where unknown."""
    c = np.asarray(cape, np.float32)
    out = np.searchsorted(np.asarray(CAPE_EDGES, np.float32), np.nan_to_num(c, nan=0.0), side='right').astype(np.int8)
    out[~np.isfinite(c)] = -1
    return out


def hist_add(H, key, p, o):
    """Add (p, o) to the histogram H[key] = [n, sum p, events] over the KNOTS bins (NaN left out)."""
    p = np.asarray(p, np.float64).ravel()
    o = np.asarray(o).ravel()
    ok = np.isfinite(p)
    p, o = p[ok], o[ok].astype(np.float64)
    m = len(KNOTS) - 1
    k = np.clip(np.searchsorted(KNOTS, p, side='right') - 1, 0, m - 1)
    h = H.setdefault(key, np.zeros((3, m)))
    h[0] += np.bincount(k, minlength=m)
    h[1] += np.bincount(k, p, minlength=m)
    h[2] += np.bincount(k, o, minlength=m)
    return H


def curve_from_hist(h):
    """An isotonic curve on KNOTS from a histogram, through (0, 0), flat beyond the last well-sampled bin."""
    n, sp, ev = (np.asarray(a, np.float64) for a in h)
    pm, om, w = [], [], []
    an = asp = aev = 0.0
    for k in range(len(n) - 1, -1, -1):                   # pool thin bins downwards from the top
        an, asp, aev = an + n[k], asp + sp[k], aev + ev[k]
        if an >= MIN_BIN_N or (k == 0 and an > 0):
            pm.append(asp / an); om.append(aev / an); w.append(an)
            an = asp = aev = 0.0
    if not pm:
        return np.asarray(KNOTS, np.float64)
    xs, ys = pav(pm[::-1], om[::-1], w[::-1])
    return np.interp(KNOTS, np.r_[0.0, xs], np.r_[0.0, ys])


def fit_lightning(by_day, days=None):
    """by_day: {day: {(bucket, cape class): hist}}. Returns the calibration spec for those days."""
    days = sorted(by_day) if days is None else sorted(days)
    curves, stats = {}, {}
    for b in range(len(LEAD_BUCKETS)):
        tot, cls, ev_days = np.zeros((3, len(KNOTS) - 1)), {}, {}
        for d in days:
            for (bb, c), h in by_day.get(d, {}).items():
                if bb != b:
                    continue
                tot += h
                if c >= 0:
                    cls[c] = cls.get(c, 0) + h
                    if h[2].sum() > 0:
                        ev_days.setdefault(c, set()).add(d)
        all_days = {d for d in days if any(bb == b and h[2].sum() > 0 for (bb, _), h in by_day.get(d, {}).items())}
        if len(all_days) < 3:                             # no lightning to learn from: leave this lead alone
            curves[str(b)] = {'all': list(KNOTS)}
            stats[str(b)] = {'applied': False, 'lightning_days': len(all_days), 'n': int(tot[0].sum())}
            continue
        ident = np.asarray(KNOTS, np.float64)
        cur = {'all': list(KNOTS)}                        # unknown MUCAPE: left as it is
        for c in range(len(CAPE_EDGES) + 1):
            if c not in cls or c not in CURVE_CLASSES:
                cur[str(c)] = list(KNOTS)
                continue
            w = min(1.0, len(ev_days.get(c, ())) / TRUST_EVENT_DAYS)
            cur[str(c)] = (w * curve_from_hist(cls[c]) + (1 - w) * ident).round(5).tolist()
        curves[str(b)] = cur
        stats[str(b)] = {'applied': True, 'lightning_days': len(all_days), 'n': int(tot[0].sum()), 'events': int(tot[2].sum()),
                         'mean_p': float(tot[1].sum() / max(tot[0].sum(), 1)), 'event_rate': float(tot[2].sum() / max(tot[0].sum(), 1)),
                         'class_lightning_days': {str(c): len(v) for c, v in ev_days.items()}}
    return {'form': FORM, 'applied': True, 'knots': list(KNOTS), 'curve_classes': list(CURVE_CLASSES), 'lead_buckets': [list(x) for x in LEAD_BUCKETS[:-1]] + [[72, None]],
            'lead_nodes': LEAD_NODES, 'cape_edges': CAPE_EDGES, 'curves': curves, 'buckets': stats,
            'days': [days[0], days[-1]] if days else None, 'n_days': len(days)}


def apply_lightning(p, lead_h, cape, spec):
    """The spec's curves at this lead (two neighbouring buckets blended linearly) and MUCAPE class."""
    P = np.asarray(spec['knots'], np.float64)
    nodes = spec['lead_nodes']
    if lead_h <= nodes[0]:
        mix = [(0, 1.0)]
    elif lead_h >= nodes[-1]:
        mix = [(len(nodes) - 1, 1.0)]
    else:
        i = max(k for k in range(len(nodes)) if nodes[k] <= lead_h)
        f = (lead_h - nodes[i]) / (nodes[i + 1] - nodes[i])
        mix = [(i, 1 - f), (i + 1, f)]
    a = np.asarray(p, np.float32)
    cls = cape_class(cape) if cape is not None else None
    out = np.zeros(a.shape, np.float64)
    for b, w in mix:
        cur = spec['curves'][str(b)]
        r = np.interp(a, P, cur['all'])
        if cls is not None:
            for c in range(len(spec['cape_edges']) + 1):
                if str(c) in cur:
                    m = cls == c
                    r[m] = np.interp(a[m], P, cur[str(c)])
        out += w * r
    out[~np.isfinite(a)] = np.nan
    return np.clip(out, 0, 1).astype(np.float32)


def brier_from_hists(hists, spec=None):
    """Brier score of the raw forecast (spec None) or of a spec's curves, from histograms {(bucket, class): hist};
    each bin is mapped at its mean probability (the bins are narrow). Returns (brier, n)."""
    tot = n_all = 0.0
    for (b, c), (n, sp, ev) in hists.items():
        pm = np.where(n > 0, sp / np.maximum(n, 1), 0)
        if spec is None:
            f = pm
        else:
            cur = spec['curves'].get(str(b), {})
            y = cur.get(str(c), cur.get('all', KNOTS))
            f = np.interp(pm, spec['knots'], y)
        tot += float(np.sum(n * f * f - 2 * f * ev + ev))
        n_all += float(n.sum())
    return (tot / n_all if n_all else None), n_all


# ── hindcast ──────────────────────────────────────────────────────────────────

HINDCAST_LEADS = list(range(0, 25, 3)) + list(range(30, 97, 6))     # 3-hourly day 1, 6-hourly days 2-4


def hindcast(days, local_hour=9, horizon=96):
    from .main_run import run
    for d in days:
        init = datetime(d.year, d.month, d.day, local_hour, tzinfo=ZoneInfo('Europe/London')).astimezone(timezone.utc)
        try:
            run(init, horizon, product='hindcast', leads=[l for l in HINDCAST_LEADS if l <= horizon],
                sources=['ukv', 'mo_global', 'ifs', 'ifs_ens', 'aifs', 'aifs_ens', 'gfs', 'gefs'])
        except FileExistsError:
            log(f'hindcast {d}: exists')
        except Exception as e:
            log(f'hindcast {d} failed: {e}')


def observed_events(grid, vt, radius_cells, strikes, radar=True, window_min=90, since=None):
    """Radar cores (and archived lightning) within ±window_min (90; a Hyper-Short frame says its own), dilated by the
    neighbourhood; a strike beyond the edge of the map counts for the cells near it. radar=False: lightning only (the lightning
    calibration's event); None when there is no lightning record at all. since: only strikes from then on, for a run is no
    forecast of what was over when it was made. (To 23 December 2026 the map's own corner was forgotten here, and
    every strike stood 230 km too far west.)"""
    ev = np.zeros(grid.shape, bool)
    n_ok = 0
    window_min = int(window_min)
    for m in (range(-window_min, window_min + 1, 15) if radar else ()):
        t = vt + timedelta(minutes=m)
        try:
            r = obs.read_radar(t)
        except Exception:
            continue
        rr = coarsen_sampler(grid, r['projdef'], r['x'], r['y'])(np.where(r['rate'] > 250, np.nan, r['rate']))
        ev |= np.nan_to_num(rr) >= CORE_MMH
        n_ok += 1
    if strikes is not None and len(strikes):
        from pyproj import Transformer
        tr = Transformer.from_crs('EPSG:4326', grid.crs, always_xy=True)
        tt = strikes[:, 0]
        sel = np.abs(tt - vt.timestamp()) <= window_min * 60
        if since is not None:
            sel &= tt >= since.timestamp()
        if sel.any():
            x, y = tr.transform(strikes[sel, 2], strikes[sel, 1])
            m = max(1, int(radius_cells)) + 1                            # so many cells round the map
            ix, iy = (np.floor((c - c0) / grid.dx).astype(int) + m for c, c0 in ((x, grid.x0), (y, grid.y0)))
            wide = np.pad(ev, m)
            ok = (ix >= 0) & (ix < wide.shape[1]) & (iy >= 0) & (iy < wide.shape[0])
            wide[iy[ok], ix[ok]] = True
            if not radar:
                near = ndimage.distance_transform_edt(~wide) <= max(1, int(radius_cells)) + 1e-6 if wide.any() else wide
                return near[m:-m, m:-m]
            ev = wide[m:-m, m:-m]
    if radar and n_ok < min(5, 2 * (window_min // 15)):
        return None
    if not radar and strikes is None:
        return None
    if not ev.any():
        return ev
    return ndimage.distance_transform_edt(~ev) <= max(1, int(radius_cells)) + 1e-6


def local_strikes():
    """Archived strikes from the site's lightning archive (server/data/aiw/strikes)."""
    from .config import REPO
    rows = []
    for f in (REPO / 'server' / 'data' / 'aiw' / 'strikes').glob('*/*.csv'):
        try:
            a = np.loadtxt(f, delimiter=',', ndmin=2, usecols=(0, 1, 2))
            a = a[(a[:, 1] > 49) & (a[:, 1] < 61.5) & (a[:, 2] > -11) & (a[:, 2] < 3)]
            if a.size:
                a[:, 0] /= 1000.0
                rows.append(a)
        except Exception:
            pass
    for f in (DATA / 'lightning').glob('20??-??-??.json'):          # NOVA's own lightning archive (cloud)
        try:
            a = np.asarray(json.loads(f.read_text())['strikes'], float)
            if a.size:
                a[:, 0] /= 1000.0
                rows.append(a)
        except Exception:
            pass
    return np.concatenate(rows) if rows else None


def collect():
    """Hindcast (p_raw, event) pairs. Each run's pairs are computed once and cached under
    learning/pairs/, so the nightly refit does not re-read months of radar."""
    grid = Grid.get('gb2km')
    strikes = local_strikes()
    samples = {}
    cache_dir = DATA / 'learning' / 'pairs'
    cache_dir.mkdir(parents=True, exist_ok=True)
    static = static_thinned(grid)
    for rd in sorted((DATA / 'hindcast').glob('hindcast-*')):
        if rd.name.endswith('.partial') or not same_grid(rd, grid) or not engine_ok(rd, 'hindcast'):
            continue
        cf_ = cache_dir / f'{rd.name}.v2.npz'
        if cf_.exists():
            z = np.load(cf_)
            day = rd.name.split('-')[1][:8]
            for k in z.files:
                field, wi, i, kind = k.split('|')
                if kind == 'p':
                    samples.setdefault(field, {}).setdefault(wi, []).append((day, z[k], z[k[:-1] + 'o']))
                if kind == 'X' and field == 'p_thunder':
                    AI_ROWS.append((day, z[k], z[k[:-1] + 'o']))
            continue
        fresh = {}
        m = json.loads((rd / 'manifest.json').read_text())
        day = m['init_utc'][:10]
        for fr in m['frames']:
            if not fr.get('valid') or 'p_thunder_raw' not in m['fields']:
                continue
            vt = datetime.fromisoformat(fr['valid'])
            r = (10 + 0.35 * fr['lead_h']) * 1000 / grid.dx
            ev = observed_events(grid, vt, r, strikes)
            if ev is None:
                continue
            for field in ('p_thunder', 'p_lightning'):
                raw_name = 'p_thunder_uncal' if field == 'p_thunder' else 'p_lightning_uncal'
                name = raw_name if raw_name in m['fields'] else field
                p = store.read_frame('hindcast', rd.name, fr['lead_min'], name, grid.shape).astype(np.float32)
                pp, oo = p[::THIN, ::THIN].ravel(), ev[::THIN, ::THIN].ravel().astype(np.float32)
                ok = np.isfinite(pp)
                wi = str(window_index(fr['lead_h']))
                samples.setdefault(field, {}).setdefault(wi, []).append((day, pp[ok], oo[ok]))
                i = len(fresh) // 3
                fresh[f'{field}|{wi}|{i}|p'] = pp[ok]
                fresh[f'{field}|{wi}|{i}|o'] = oo[ok]
                if field == 'p_thunder':
                    env = {f: store.read_frame('hindcast', rd.name, fr['lead_min'], f, grid.shape).astype(np.float32)[::THIN, ::THIN].ravel()
                           for f in ai_cal.ENV_FIELDS if f in m['fields']}
                    X = ai_cal.features(pp, fr['lead_h'], env, static, 'main')[ok]
                    fresh[f'{field}|{wi}|{i}|X'] = X.astype(np.float16)
                    AI_ROWS.append((day, X, oo[ok]))
        np.savez_compressed(cf_, **fresh)
        log(f'collected {rd.name}')
    return samples


AI_ROWS = []          # (day, X, y) for NOVA-AI, filled by collect() and live_samples()


def engine_ok(rd, product):
    """Only runs of the current engines teach the calibration (see config.CAL_ENGINES)."""
    try:
        e = json.loads((rd / 'manifest.json').read_text()).get('engine_version') or ''
    except Exception:
        return False
    return e.startswith(CAL_ENGINES.get(product, '\0'))


def same_grid(rd, grid):
    try:
        g = json.loads((rd / 'manifest.json').read_text())['grid']
        return g['nx'] == grid.nx and g['ny'] == grid.ny and g['x0'] == grid.x0
    except Exception:
        return False


def static_thinned(grid):
    from . import terrain
    from .regions import region_map
    terr = terrain.load(grid.name)
    reg = region_map(grid, terr['land_frac'])
    st = ai_cal.static_fields(terr, reg)
    return {k: np.asarray(v)[::THIN, ::THIN].ravel() for k, v in st.items()}


def live_samples(days=60):
    """Lightning-only pairs stored by the nightly learning job (learn.py) for the last `days` days, as per-day
    histograms {field: {day: {(bucket, MUCAPE class): hist}}}. NOVA-AI rows (every 10th cell) go to AI_ROWS."""
    out = {}
    cut = (datetime.now(timezone.utc) - timedelta(days=days)).date().isoformat()
    files = sorted((DATA / 'learning' / 'pairs').glob(f'*-20??-??-??.{LIVE_FORMAT}.npz'))
    per_file = max(1, AI_MAX_ROWS // max(1, len(files)))
    rng = np.random.default_rng(7)
    for f in files:
        product, day = f.name.split('.')[0].split('-', 1)
        if day < cut or day < CAL_SINCE or product not in ('main', 'hyper'):
            continue
        field = 'p_thunder' if product == 'main' else 'hyper_p_thunder'
        z = np.load(f)
        H = out.setdefault(field, {}).setdefault(day, {})
        P, O = z['p'].astype(np.float32), z['o']
        C = z['c'].astype(np.float32) if 'c' in z.files else None
        for i, lead in enumerate(z['lead']):
            b = lead_bucket(float(lead))
            if C is None:
                hist_add(H, (b, -1), P[i], O[i])
                continue
            cl = cape_class(C[i])
            for c in (-1, 0, 1, 2):
                m = cl == c
                if m.any():
                    hist_add(H, (b, c), P[i][m], O[i][m])
        if 'X' in z.files:                                  # NOVA-AI: a capped random share, never the whole store
            X = z['X']
            Xa = X.reshape(-1, X.shape[-1]).astype(np.float32)
            ya = O[:, ::10][:, :X.shape[1]].reshape(-1).astype(np.float32)
            ok = np.isfinite(Xa).all(1)
            Xa, ya = Xa[ok], ya[ok]
            if len(ya) > per_file:
                k = rng.choice(len(ya), per_file, replace=False)
                Xa, ya = Xa[k], ya[k]
            AI_ROWS.append((day, Xa, ya))
    return out


WHOLE = 0.95                    # a model whose map covers less of ours than this is judged on its own part of it


def rain_scores(rain, cover, radar):
    """One time's rain of every model against the radar -> ({model: FSS} of those whose map covers ours, {model: (its FSS, the mean of
    theirs)} of the others, both on that model's own part alone). rain, cover: {model: (ny, nx)}; cover True where it has a map.
    Beyond its map a model says nothing, not "dry": ICON-D2's ends over south-east England, and until 25 December 2026 it was marked
    down for all the rain beyond, which halved its say 6 to 24 hours ahead. On its own part its rain was twice as good as the others'."""
    from .verify import fss

    def one(m, own):
        return fss(np.where(own, rain[m], 0), np.where(own, radar, 0), 1.0, 3)
    whole = [m for m in rain if cover[m].mean() >= WHOLE]
    part = {}
    for m in rain:
        if m not in whole:
            own, there = one(m, cover[m]), [x for x in (one(k, cover[m]) for k in whole) if x is not None]
            if own is not None and there:
                part[m] = (own, float(np.mean(there)))
    return {m: v for m, v in ((m, one(m, cover[m])) for m in whole) if v is not None}, part


def train_skill(products=('hindcast', 'main')):
    """Per-source FSS (radar, 1 mm/h, 30 km) by lead window from every stored run's
    saved source fields -> skill.json. This is what moves the dynamic model weights."""
    from .verify import COARSE, radar_on
    from .grid import block_mean
    from .weights import SKILL_FILE
    import zlib
    grid = Grid.get('gb2km')
    acc, parts = {}, {}
    radar_cache = {}

    def stored(f, shape):
        return np.frombuffer(zlib.decompress(f.read_bytes()), np.float16).astype(np.float32).reshape(shape)
    for prod in products:
        for rd in sorted((DATA / prod).glob(f'{prod}-*')):
            if rd.name.endswith('.partial') or not (rd / 'sources').exists():
                continue
            m = json.loads((rd / 'manifest.json').read_text())
            for fr in m['frames']:
                if not fr.get('valid'):
                    continue
                vt = datetime.fromisoformat(fr['valid'])
                if vt > datetime.now(timezone.utc) - timedelta(minutes=30):
                    continue
                if vt not in radar_cache:
                    try:
                        radar_cache[vt] = block_mean(np.nan_to_num(radar_on(grid, vt)), COARSE)
                    except Exception:
                        radar_cache[vt] = None
                oc = radar_cache[vt]
                if oc is None:
                    continue
                wi, rain, cover = str(window_index(fr['lead_h'])), {}, {}
                for f in (rd / 'sources' / str(fr['lead_min'])).glob('*.bin'):
                    if '.' in f.stem:                                   # a model's own chance of a storm (ukv.pthunder.bin) is no rain ...
                        continue
                    rain[f.stem] = stored(f, oc.shape)
                    own = f.with_name(f'{f.stem}.pthunder.bin')         # ... but says where its map ends: the rain is stored as 0 there
                    cover[f.stem] = np.isfinite(stored(own, oc.shape)) if own.exists() else np.ones(oc.shape, bool)
                full, some = rain_scores(rain, cover, oc)
                for k, v in full.items():
                    acc.setdefault(wi, {}).setdefault(k, []).append(v)
                for k, v in some.items():
                    parts.setdefault(wi, {}).setdefault(k, []).append(v)
            log(f'skill: {rd.name}')
    table = {wi: {m: {'n': len(v), 'fss': float(np.mean(v))} for m, v in d.items()} for wi, d in acc.items()}
    for wi, d in parts.items():                                         # as good, beside the others, as it was on its own part of the map
        level = np.mean([x['fss'] for x in table[wi].values()]) if wi in table else 0
        for m, v in d.items():
            own, there = np.sum(v, 0)
            if there > 0 and level > 0:
                table[wi][m] = {'n': len(v), 'fss': float(min(1, level * own / there))}
    skill = {'thunder': table,
             'trained_utc': datetime.now(timezone.utc).isoformat(), 'metric': 'FSS, radar >= 1 mm/h, 30 km neighbourhood'}
    store._write_json(SKILL_FILE, skill)
    return skill


def _shipped():
    return _era_file(SHIPPED_FILE)


def choose(field, by_day, reference):
    """Fit on the older two thirds of the days, test on the newest third against the curves in force (or the raw
    forecast). Accepted only when it is better there; then refitted on every day."""
    days = sorted(by_day)
    ev_days = [d for d in days if any(h[2].sum() > 0 for h in by_day[d].values())]
    rec = {'form': FORM, 'n_days': len(days), 'n_lightning_days': len(ev_days)}
    if len(ev_days) < MIN_EVENT_DAYS:
        return dict(rec, applied=False, why_not_applied=f'{len(ev_days)} days with lightning so far (need {MIN_EVENT_DAYS}); the shipped curves stay')
    cut = days[len(days) * 2 // 3]
    train, test = [d for d in days if d < cut], [d for d in days if d >= cut]
    trial = fit_lightning(by_day, train)
    th = {}
    for d in test:
        for k, h in by_day[d].items():
            th[k] = th.get(k, 0) + h
    b_new, n = brier_from_hists(th, trial)
    b_ref, _ = brier_from_hists(th, reference if reference and reference.get('form') == FORM else None)
    rec.update(test_days=[test[0], test[-1]], brier_test_new=b_new, brier_test_in_force=b_ref, n_test=int(n))
    if b_new is None or b_ref is None or b_new >= b_ref:
        return dict(rec, applied=False, why_not_applied='did not beat the curves in force on the newest days')
    out = fit_lightning(by_day)
    out.update({k: v for k, v in rec.items() if k not in out or k.startswith('brier') or k.startswith('test')})
    return out


def fit(live_days=60):
    """The nightly refit (learn.py): the lightning calibration from the last `live_days` days of lightning-only
    pairs, kept only when it beats the curves in force; NOVA-AI on a capped sample."""
    AI_ROWS.clear()
    hists = live_samples(live_days)
    shipped = _shipped()
    out = {'era': CAL_ERA, 'event_definition': EVENT_TEXT,
           'method': 'isotonic reliability curves per lead bucket and MUCAPE class from per-day histograms, through (0, 0), '
                     'blended in lead; accepted only when better than the curves in force on the newest third of the days',
           'fitted_utc': datetime.now(timezone.utc).isoformat(), 'thinning': THIN}
    for field, by_day in hists.items():
        cur = _era_file(CAL_FILE).get(field)
        ref = cur if isinstance(cur, dict) and cur.get('form') == FORM and cur.get('applied') else shipped.get(field)
        out[field] = choose(field, by_day, ref)
    AI_ROWS.clear()                                      # NOVA-AI is no longer trained: only the retired main_run.py ever applied it
    store._write_json(CAL_FILE, out)
    _CACHE.clear()
    return out


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('cmd', choices=['hindcast', 'fit', 'skill', 'train'])
    ap.add_argument('start', nargs='?')
    ap.add_argument('end', nargs='?')
    ap.add_argument('--every', type=int, default=4)
    a = ap.parse_args()
    if a.cmd == 'hindcast':
        d0, d1 = datetime.fromisoformat(a.start).date(), datetime.fromisoformat(a.end).date()
        days = [d0 + timedelta(days=i) for i in range(0, (d1 - d0).days + 1, a.every)]
        hindcast(days)
    elif a.cmd == 'skill':
        print(json.dumps(train_skill(), indent=1)[:3000])
    elif a.cmd == 'train':                                   # hindcast range -> skill -> calibration
        d0, d1 = datetime.fromisoformat(a.start).date(), datetime.fromisoformat(a.end).date()
        hindcast([d0 + timedelta(days=i) for i in range(0, (d1 - d0).days + 1, a.every)])
        train_skill()
        fit()
    else:
        r = fit()
        print(json.dumps({f: {k: v for k, v in d.items() if k not in ('curves',)} for f, d in r.items()
                          if isinstance(d, dict) and 'p_thunder' in f}, indent=1, default=str)[:4000])
