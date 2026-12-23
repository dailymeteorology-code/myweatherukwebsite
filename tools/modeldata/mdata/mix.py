"""MWUK Mix: MyWeatherUK's blend of the Met Office UKV (2 km) and DWD ICON-EU (6.5 km), on the UKV's
own 2 km grid (15 Nov 2026, at the user's request: "the UKV and ICON combined into 1 model").

Runs. Each Mix run is a UKV run (every three hours to T+54, T+120 at 03Z and 15Z; since 23 Dec 2026 the
UKV's hourly ones to T+12 too: the radar's forecast is this model's, and a fresher run places the rain a
little better every hour), paired with the newest ICON-EU main run (00/06/12/18Z, to T+120) at least three
hours older than it.
ICON publishes about 3.5 hours after its time and the UKV about 2, so by the time a UKV run is listed
its partner is already complete, and the pair never changes afterwards. The Mix has the UKV run's
steps that the ICON run covers where both models give their own fields: hourly to T+54, then every
three hours (most UKV fields are three-hourly from there; ICON's are from T+78, and the long UKV
runs, 03Z and 15Z, pair with ICON runs three hours older, so the steps line up), never an hour made
up by drawing between two.

Making a layer. The source layers it needs that are not made yet are made here, all at once, each
starting from the step on screen; a Mix step is made as soon as its own source frames are written
(_frame waits for them), so the first frame shows in seconds, not once every source layer is done.

Steps. Each is made from the two models' own frames at the same valid time (both are on this grid):
  * most fields: a weighted mean, the UKV 60 % over the first day (it is the finer model, and the
    Met Office's own for the UK), easing to an even split by T+48;
  * rain, sleet and snow: `rain`, measured against the Met Office radar (23 Dec 2026; the user: "it shows
    constantly large area of light rain, which is simply not true"). Both models rain too lightly over too
    much ground, ICON-EU most: an hour's mean of rain that moves, and its showers are not real ones but a
    drizzle over wherever they may be. So each model's rates are first read as the radar's that come as often
    (AS_OFTEN; under the lowest it is dry), ICON's round the hour and not the hour before it; the two
    together say where (the mean of their log rain, the UKV three quarters of it on the first day); and the
    ground is given the rates the two have between them, the rain as wide as theirs on average. Until then
    it was as wide as the wider of the two, always ICON's: on 2-4 and 22-23 December 15.5 % of what
    the radar sees had rain here and 8.1 % on the radar, and of the heaviest rain (4 mm/h) a third was left;
    now 8.7 % and as much heavy rain as the radar, and the rain lies nearer to where it fell than in
    either model alone. What of it is snow is both models' share. The totals add up what falls between the
    steps, put together the same way (`amount`);
  * wind direction: from the blended components (each model's speed and direction);
  * ICON's freezing level is above sea level: brought to above the ground first, as the UKV's is.
Where one model has nothing at a cell (the edge of the ICON area, a cloud base where it has no cloud)
the other's value is used. The weather symbols, precipitation type, fog, gust peaks and snow depth
are then made from the Mix's own fields, as for every other model (mdata/job.py).

The snow conditions index is the exception: it is each model's own index (made from that model's
own fields, mdata/derived.py), probability matched (`matched`). Made from the blended fields, it
lost what either model alone shows: a model's heavier precipitation comes with its own colder air
beneath it, and with the two averaged, one model's rain over the other's milder air lifted nothing
(16 Nov 2026 21Z: ICON-EU's Low across the Midlands to East Anglia, gone from the Mix).
"""
from __future__ import annotations

import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import numpy as np

from .common import DATA, FRAMES, read_frame

# fields both models have, blended directly (the others come from these: job.py derived/alias/peak)
BLEND = ['precip_rate', 'rain_rate', 'precip_total', 'snow_rate', 'snow_total', 'snow_swe', 'frz',
         't2', 'td2', 'rh2', 'tskin', 'feels', 'windchill', 'wind10', 'wdir10', 'gust10', 'mslp',
         'tcc', 'lcc', 'mcc', 'hcc', 'cloud_base', 'vis', 'kindex', 'wbpt850', 't925', 't850', 't700', 't500',
         'z850', 'z500', 'thick', 'rh850', 'rh700', 'wind925', 'wind850', 'wind700', 'wind500', 'wind300', 'wind250', 'sw_down']
RAIN = {'precip_rate', 'rain_rate', 'snow_rate'}           # made by `rain`, and so are the totals, step by step
TOTALS = {'precip_total': 'precip_step', 'snow_total': 'snow_step'}
RAIN_MADE = 2                                               # raised when the way the rain is made changes: MixModel.made
SHORTEST = 12                                               # a UKV run is a Mix run from this reach (hours)
# The rates of each model that come as often as the radar's RADAR (mm/h). The UKV's: 97 rainy situations of
# January 2025 to December 2026 and every hour of 2-4 and 22-23 December 2026, half and half; ICON-EU's (the
# mean of the hour before and the one after): those five days. Above the last, its ratio is held.
RADAR = (0.05, 0.1, 0.2, 0.5, 1.0, 2.0, 4.0, 8.0)
AS_OFTEN = {'ukv': (0.137, 0.181, 0.295, 0.605, 1.12, 2.11, 4.07, 8.11),
            'icon': (0.274, 0.311, 0.378, 0.518, 0.72, 1.09)}
# The same for what falls in an hour. A passing shower wets far more ground in an hour than it covers at any
# moment, and there the models are much nearer the radar (its scans of 3-4 and 22-23 December, carried from one
# to the next): only their drizzle is too much. Half-way between their own amounts and those that come as often
# as the radar's, which left four wet days a sixth too dry.
AS_OFTEN_HOUR = {'ukv': (0.076, 0.127, 0.228, 0.525, 1.0, 2.0, 4.0, 8.0),
                 'icon': (0.078, 0.134, 0.228, 0.485, 0.92, 1.85)}
SOURCES = ('ukv', 'icon')
# the UKV's alone: ICON-EU's visibility is no longer published (DWD's new open data, 3 Dec 2026)
UKV_ONLY = {'vis'}
_LOCK = threading.Lock()
_POOL = ThreadPoolExecutor(24, thread_name_prefix='mix-source')    # source layers being made here, all at once
_JOBS = {}                                                          # (model, run iso, var) -> its Future


def _utc(s):
    return datetime.fromisoformat(s.replace('Z', '+00:00')).astimezone(timezone.utc)


def pairs(ukv_runs, icon_runs):
    """The Mix runs from the catalogue's UKV and ICON entries: [{run, steps, complete, pair}]."""
    mains = [(_utc(r['run']), r) for r in icon_runs if _utc(r['run']).hour % 6 == 0 and r.get('complete')]
    out = []
    for u in ukv_runs:
        if not u.get('steps') or max(u['steps']) < SHORTEST or u.get('kept') and max(u['steps']) < 120:
            continue
        ut = _utc(u['run'])
        partner = max((x for x in mains if x[0] <= ut - timedelta(hours=3)), key=lambda x: x[0], default=None)
        if partner is None:
            continue
        it, ir = partner
        top = it + timedelta(hours=max(ir['steps']))
        steps = [h for h in u['steps'] if (h <= 54 or h % 3 == 0) and ut + timedelta(hours=h) <= top]
        if steps:
            out.append({'run': u['run'], 'steps': steps, 'complete': bool(u.get('complete')),
                        'pair': {'ukv': u['run'], 'icon': ir['run']}, **({'kept': True} if u.get('kept') else {})})
    return out


def weight(h):
    """The UKV's share at lead h: 60 % to T+24, an even split from T+48."""
    return 0.6 if h <= 24 else 0.5 if h >= 48 else 0.6 - 0.1 * (h - 24) / 24


def rain_weight(h):
    """The UKV's share of the rain: three quarters to T+18, 60 % at T+36, half from T+54 on."""
    return float(np.interp(h, (18, 36, 54), (0.75, 0.6, 0.5)))


def matched(a, b, w):
    """Probability-matched blend, for an index: the weighted mean's pattern, carrying the weighted mean of the
    two fields' own distributions (their sorted values), rank for rank. It is as wide as the wider of the two
    and fainter than either: right for conditions, wrong for rain (`pooled`)."""
    m = np.where(np.isfinite(a) & np.isfinite(b), w * a + (1 - w) * b, np.where(np.isfinite(a), a, b))
    ok = np.isfinite(m)
    n = int(ok.sum())
    if n < 2:
        return m.astype(np.float32)
    q = np.linspace(0.0, 1.0, n)
    def quant(x):
        v = np.sort(x[np.isfinite(x)])
        return np.interp(q, np.linspace(0.0, 1.0, v.size), v) if v.size > 1 else np.full(n, v[0] if v.size else 0.0)
    target = w * quant(a) + (1 - w) * quant(b)
    out = m.copy()
    idx = np.flatnonzero(ok)
    out.flat[idx[np.argsort(m.flat[idx], kind='stable')]] = target
    return out.astype(np.float32)


def pooled(a, b, w, where):
    """Two fields of rain as one: `where` says where, and its ground is given the rates a and b have between
    them, each counting its share (a's w), the greatest first: the rain covers as much as it does in the two on
    average, and no rate is watered down. Dry where `where` is 0; NaN where neither model reaches."""
    ga, gb = np.isfinite(a), np.isfinite(b)
    ok = ga | gb
    n = int(ok.sum())
    out = np.where(ok, 0.0, np.nan).astype(np.float32)
    vals, share = [], []
    for x, g, s in ((a, ga, w), (b, gb, 1 - w)):
        v = x[g]
        s = s if ga.any() and gb.any() else 1.0
        if v.size and s > 0:
            v_wet = v[v > 0]
            vals.append(v_wet)
            share.append(np.full(v_wet.size, s * n / v.size))
    vals, share = np.concatenate(vals or [np.zeros(0)]), np.concatenate(share or [np.zeros(0)])
    idx = np.flatnonzero(ok & (np.nan_to_num(where) > 0))
    top = min(int(round(share.sum())), idx.size)
    if top < 1:
        return out
    o = np.argsort(-vals, kind='stable')
    target = np.interp(np.arange(top) + 0.5, np.cumsum(share[o]) - 0.5 * share[o], vals[o])
    z = where.flat[idx]
    if top < idx.size:
        k = np.argpartition(-z, top - 1)[:top]
        idx, z = idx[k], z[k]
    out.flat[idx[np.argsort(-z, kind='stable')]] = target
    return out


def like_radar(a, src, often=AS_OFTEN):
    """A model's rates (mm/h) as the radar's that come as often; under the lowest, dry (NaN kept)."""
    at = np.log(often[src])
    to = np.log(RADAR[:len(at)])
    out = np.where(np.isfinite(a), 0.0, np.nan).astype(np.float32)
    wet = np.nan_to_num(a) >= often[src][0]
    x = np.log(a[wet])
    out[wet] = np.exp(np.where(x > at[-1], x + to[-1] - at[-1], np.interp(x, at, to)))
    return out


def rain(u, i, w, often=AS_OFTEN):
    """The two models' precipitation (mm/h; the UKV's at the moment, ICON-EU's mean about it) as one; `often`
    AS_OFTEN_HOUR for their means over the same hours."""
    from scipy import ndimage
    log = lambda a: np.log1p(10.0 * np.clip(np.nan_to_num(a), 0, 200))            # noqa: E731
    if i is None or not np.isfinite(i).any():
        return like_radar(u, 'ukv', often)
    ga, gb = np.isfinite(u), np.isfinite(i)
    z = np.where(ga & gb, w * log(u) + (1 - w) * log(i), np.where(ga, log(u), log(i))).astype(np.float32)
    z += 0.03 * ndimage.gaussian_filter(z, 3.0) * (z > 0)                         # of two places alike, the one nearer to more
    return pooled(like_radar(u, 'ukv', often), like_radar(i, 'icon', often), w, z)


def snow_part(u, su, i, si, w):
    """How much of what falls is snow (0-1), from both models' precipitation and snow, each by its share."""
    p, s = w * np.nan_to_num(u), w * np.nan_to_num(su)
    if i is not None:
        p, s = p + (1 - w) * np.nan_to_num(i), s + (1 - w) * np.nan_to_num(si)
    return np.clip(s / np.maximum(p, 1e-6), 0, 1).astype(np.float32)


class MixModel:
    id, label, res_km = 'mix', 'MWUK SHORT', 2.0              # 4 Dec 2026: was 'MWUK Mix (UKV + ICON-EU)'
    variables = BLEND + ['ptype', 'wx', 'fog_vis', 'gust_peak', 'snow_acc', 'snow_cond']

    def __init__(self):
        self._pairs = {}
        self._isteps = {}
        self._orog = None

    def runs(self, n=None):
        return []                         # listed by catalog.py mix_entry, from the UKV and ICON entries

    @property
    def made(self):
        """{layer: RAIN_MADE} for every layer the rain is in, itself or by way of the layers it is made from. A
        layer's status.json carries the number; frames made under another (or none: before 23 Dec 2026) are
        thrown away and made again (mdata/job.py, server/modelData.js)."""
        from .models import ALIASES
        from .recipes import RECIPES, inputs_of
        rain = RAIN | set(TOTALS) | {'ptype', 'wx'}
        out = {}
        for v in self.variables:
            todo, seen = [v], set()
            while todo:
                x = todo.pop()
                if x in seen:
                    continue
                seen.add(x)
                if x in rain:
                    out[v] = RAIN_MADE
                    break
                todo += ([ALIASES[x]] if x in ALIASES else []) + (list(inputs_of(x)) if x in RECIPES else [])
        return out

    def entry(self, run):
        """A Mix run's catalogue entry: the catalogue's own, or (before it lists the Mix) worked out from
        its UKV and ICON entries the same way."""
        key = run.isoformat()
        if key not in self._pairs:
            cat = json.loads((DATA / 'catalog.json').read_text())
            by = {m['id']: m for m in cat['models']}
            runs = by['mix']['runs'] if 'mix' in by else pairs(by.get('ukv', {}).get('runs', []), by.get('icon', {}).get('runs', []))
            r = next((x for x in runs if _utc(x['run']) == run), None)
            if r is None:
                raise KeyError(f'MWUK Mix has no run {key}')
            self._pairs[key] = r
        return self._pairs[key]

    def pair(self, run):
        """The UKV and ICON runs behind a Mix run."""
        r = self.entry(run)
        return _utc(r['pair']['ukv']), _utc(r['pair']['icon'])

    def steps(self, run):
        return self.entry(run)['steps']

    @staticmethod
    def inputs(var, src='ukv'):
        """The fields of model `src` a Mix field is made from."""
        if var == 'snow_cond':
            from .derived import snow_cond_inputs
            from .models import MODELS
            return snow_cond_inputs(MODELS[src].variables)
        if var == 'frz' and src == 'icon':
            return ['frz', 'orog']
        if src == 'icon' and var in UKV_ONLY:
            return []
        if var in RAIN:
            return ['precip_rate'] if var == 'precip_rate' else ['precip_rate', 'snow_rate']
        if var in TOTALS:                                    # the UKV's amounts step by step, ICON's from its rates
            all_, snow = ('precip_step', 'snow_step') if src == 'ukv' else ('precip_rate', 'snow_rate')
            return [all_] if var == 'precip_total' else [all_, snow]
        return ['wind10', 'wdir10'] if var == 'wdir10' else [var]

    def prepare(self, run, var, first=None):
        """Start making both models' layers that this field needs and that are not complete (a run still
        arriving is topped up), all at once, each from the step on screen. Returns at once: each Mix
        step waits only for its own source frames (_frame)."""
        from .job import main as make_frames, steps_for
        u_run, i_run = self.pair(run)
        jobs = []
        for src, srun in (('ukv', u_run), ('icon', i_run)):
            want = len(steps_for(src, srun))
            for v in self.inputs(var, src):
                st = FRAMES / src / f'{srun:%Y%m%dT%H%MZ}' / v / 'status.json'
                try:
                    s_ = json.loads(st.read_text())
                    done = s_.get('state') == 'complete' and len(s_.get('steps', [])) >= want
                except Exception:
                    done = False
                if not done:
                    f = None if first is None else int(first) + (0 if src == 'ukv' else int((u_run - i_run).total_seconds() // 3600))
                    jobs.append((src, srun.isoformat(), v, f))
        each = max(3, min(16, 48 // max(1, len(jobs))))    # downloads in flight shared out: about 48 in all
        with _LOCK:
            for src, srun_s, v, f in jobs:
                key = (src, srun_s, v)
                if key not in _JOBS or _JOBS[key].done():
                    _JOBS[key] = _POOL.submit(make_frames, src, srun_s, v, f, each)

    @staticmethod
    def _await(src, srun, var, lead):
        """While this process is still making that source layer, wait for its frame at `lead` (it is
        written whole: write_frame renames it into place). Once the layer is done, what it made is used."""
        fut = _JOBS.get((src, srun.isoformat(), var))
        if fut is None:
            return
        p = FRAMES / src / f'{srun:%Y%m%dT%H%MZ}' / var / f'{int(round(lead))}.bin'
        while not fut.done() and not p.exists():
            time.sleep(0.2)

    @staticmethod
    def _read(p):
        """A frame, read again a moment later if it cannot be read whole: a frame the drive would not let
        be renamed into place is written where it stands (common._replace), and can be caught half-way
        (15 Nov 2026: three steps of a Mix layer lost while its source layers were being made)."""
        for i in range(6):
            try:
                return read_frame(p)[0]
            except Exception:
                if i == 5:
                    raise
                time.sleep(0.3 * (i + 1))

    def _frame(self, src, srun, var, lead):
        """A source frame at a lead (hours), linear in time between its steps where it has none there."""
        self._await(src, srun, var, lead)
        d = FRAMES / src / f'{srun:%Y%m%dT%H%MZ}' / var
        p = d / f'{int(round(lead))}.bin'
        if abs(lead - round(lead)) < 1e-6 and p.exists():
            return self._read(p)
        have = sorted(int(x.stem) for x in d.glob('*.bin') if x.stem.isdigit())
        lo = max((h for h in have if h <= lead), default=None)
        hi = min((h for h in have if h >= lead), default=None)
        if lo is None or hi is None:
            raise FileNotFoundError(f'{src} {var} has no frame near T+{lead}')
        a = self._read(d / f'{lo}.bin')
        if hi == lo or var in ('wdir10',):
            return a
        t = (lead - lo) / (hi - lo)
        return a + t * (self._read(d / f'{hi}.bin') - a)

    def _icon_steps(self, i_run):
        if i_run not in self._isteps:
            from .job import steps_for
            self._isteps[i_run] = sorted(steps_for('icon', i_run))
        return self._isteps[i_run]

    def _about(self, i_run, var, lead):
        """ICON-EU's mean rate about a moment: its rates are the mean since its step before, so that and the next."""
        a = self._frame('icon', i_run, var, lead)
        after = next((s for s in self._icon_steps(i_run) if s > lead + 1e-6), None)
        if after is None:
            return a
        try:
            return 0.5 * (a + self._frame('icon', i_run, var, after))
        except FileNotFoundError:
            return a

    def fall(self, run, h, var):
        """What falls at T+h, mm/h: all of it, or the snow or the rain of it."""
        u_run, i_run = self.pair(run)
        vt = run + timedelta(hours=h)
        lu, li = ((vt - r).total_seconds() / 3600 for r in (u_run, i_run))
        w = rain_weight(lu)
        u, i = self._frame('ukv', u_run, 'precip_rate', lu), self._about(i_run, 'precip_rate', li)
        p = rain(u, i, w)
        if var == 'precip_rate':
            return p
        s = snow_part(u, self._frame('ukv', u_run, 'snow_rate', lu), i, self._about(i_run, 'snow_rate', li), w)
        return p * (s if var == 'snow_rate' else 1 - s)

    def amount(self, run, h, prev_h, var):
        """What falls between two steps (mm of water): 'precip_step', or 'snow_step' the snow of it, put together as
        `fall` does. Where ICON's steps do not fill the hours (the edge of its run) the UKV's stands alone."""
        u_run, i_run = self.pair(run)
        u = self._frame('ukv', u_run, 'precip_step', h)
        if prev_h is None or h <= prev_h:
            return np.where(np.isfinite(u), 0, np.nan).astype(np.float32)
        span, off = h - prev_h, (u_run - i_run).total_seconds() / 3600
        steps = self._icon_steps(i_run)
        parts = [s for s in steps if prev_h + off < s <= h + off]
        before = {s: (steps[k - 1] if k else None) for k, s in enumerate(steps)}
        fills = parts and before[parts[0]] is not None and abs(before[parts[0]] - prev_h - off) < 1e-6 and abs(parts[-1] - h - off) < 1e-6

        def icon(v):
            try:
                return sum(self._frame('icon', i_run, v, s) * (s - before[s]) for s in parts) / span if fills else None
            except FileNotFoundError:
                return None
        w, i = rain_weight(h), icon('precip_rate')
        p = rain(u / span, i, w, AS_OFTEN_HOUR) * span
        if var == 'precip_step':
            return p
        si = icon('snow_rate') if i is not None else None
        if si is None:
            i = None
        return p * snow_part(u / span, self._frame('ukv', u_run, 'snow_step', h) / span, i, si, w)

    def field(self, run, h, var, prev_h, prev_raw=None):
        if var in RAIN:
            return self.fall(run, h, var)
        if var in TOTALS:                                    # added up by job.py, step by step
            return self.amount(run, h, prev_h, TOTALS[var]), h - (prev_h if prev_h is not None else h)
        u_run, i_run = self.pair(run)
        vt = run + timedelta(hours=h)
        lu = (vt - u_run).total_seconds() / 3600
        li = (vt - i_run).total_seconds() / 3600
        w = weight(lu)
        if var == 'wdir10':
            def comp(src, srun, lead):
                s = self._frame(src, srun, 'wind10', lead)
                d = np.radians(self._frame(src, srun, 'wdir10', lead))
                return -s * np.sin(d), -s * np.cos(d)
            (ua, va), (ub, vb) = comp('ukv', u_run, lu), comp('icon', i_run, li)
            uu, vv = self._mean(ua, ub, w), self._mean(va, vb, w)
            return np.mod(np.degrees(np.arctan2(-uu, -vv)), 360.0).astype(np.float32)
        if var == 'snow_cond':                               # each model's own index, matched (the docstring)
            from .common import DX
            from .derived import snow_cond_score, snow_cond_steps
            s_u = snow_cond_score({v: self._frame('ukv', u_run, v, lu) for v in self.inputs(var, 'ukv')}, DX / 1000.0)
            s_i = snow_cond_score({v: self._frame('icon', i_run, v, li) for v in self.inputs(var, 'icon')}, DX / 1000.0)
            return snow_cond_steps(matched(s_u, s_i, w))
        a = self._frame('ukv', u_run, var, lu)
        if var in UKV_ONLY:
            return np.asarray(a, np.float32)
        b = self._frame('icon', i_run, var, li)
        if var == 'frz':                                     # ICON's 0 C level is above sea level
            if self._orog is None:                           # its hills: the same in every frame (this step's comes first)
                self._orog = self._frame('icon', i_run, 'orog', li)
            b = np.maximum(b - np.nan_to_num(self._orog), 0)
        return self._mean(a, b, w)

    @staticmethod
    def _mean(a, b, w):
        both = np.isfinite(a) & np.isfinite(b)
        return np.where(both, w * a + (1 - w) * b, np.where(np.isfinite(a), a, b)).astype(np.float32)
