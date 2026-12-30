"""MWUK Mix: MyWeatherUK's blend of the Met Office UKV (2 km) and DWD ICON-EU (6.5 km), on the UKV's
own 2 km grid (15 Nov 2026, at the user's request: "the UKV and ICON combined into 1 model").

Runs. Each Mix run is a UKV run (every three hours; since 23 Dec 2026 the UKV's hourly ones to T+12 too:
the radar's forecast is this model's, and a fresher run places the rain a little better every hour), paired
with the newest ICON-EU main run (00/06/12/18Z, to T+120) at least three hours older than it.
ICON publishes about 3.5 hours after its time and the UKV about 2, so by the time a UKV run is listed
its partner is already complete, and the pair never changes afterwards. The Mix has the UKV run's
steps that the ICON run covers where both models give their own fields: hourly to T+54, then every
three hours (most UKV fields are three-hourly from there; ICON's are from T+78; the runs of both are
whole threes of hours apart, so the steps line up), never an hour made up by drawing between two.

Days three to five (29 Dec 2026, the user: "make the MWUK SHORT model longer so it covers 4-5 days").
The UKV goes to T+120 at 03Z and 15Z alone; its other three-hourly runs end at T+54, and until then so did
six of the eight here. Now where a run's own hours end, the UKV's newest long run before it goes on (`long`
in its pair, from the step after `to`): three to nine hours older, and always whole by the time the run is
listed. ICON-EU's is the run's own partner all the way. So every three-hourly run reaches T+111 to T+117,
with both models at every step; the hourly ones end at T+12, as the Met Office's do. Measured on 39 starts of
12 February to 17 December 2026, T+57 to T+111, the UKV's long run and the partner of its own time: against
181 weather stations the two together are 1.61 degrees out in temperature (the UKV alone 1.81, ICON-EU 1.75), 5.0
mph in wind (5.4, 5.5) and 2.1 hPa in pressure (2.3, 2.6), and half of each is the best share for all of them,
the rain's place too, or within a hundredth of it.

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
    either model alone. Those five days did not say enough of heavy rain: over 118 starts of 2026 (26 Dec), 3 to
    48 hours ahead, 1 mm/h covered 9 % more ground than the radar sees and 4 mm/h a quarter more; with tables made
    from all of them, tried on weeks not used for theirs, every rate from 0.1 to 4 mm/h covers the radar's to one
    part in a hundred. Past T+78 ICON's steps are three hours long and its mean round the moment is one of six
    hours: read by the same table it had light rain on a fifth more ground than the radar and a third of the heavy,
    so it has a table of its own there (`icon_3h`); the UKV's holds to the fifth day. What of it is snow is both
    models' share. The totals add up what falls between the steps,
    put together the same way (`amount`). In the hours about a run's listing the weather radar has its part in all
    of it (27 Dec 2026, mdata/ahead.py; the user's Radar page goes on with this model where its scans end): its
    newest image, carried on along its motion;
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

from . import ahead, rain as R
from .common import DATA, DX, FRAMES, read_frame

# fields both models have, blended directly (the others come from these: job.py derived/alias/peak)
BLEND = ['precip_rate', 'rain_rate', 'precip_total', 'snow_rate', 'snow_total', 'snow_swe', 'snow_depth', 'frz',
         't2', 'td2', 'rh2', 'tskin', 'feels', 'windchill', 'wind10', 'wdir10', 'gust10', 'mslp',
         'tcc', 'lcc', 'mcc', 'hcc', 'cloud_base', 'vis', 'kindex', 'wbpt850', 't925', 't850', 't700', 't500',
         'z850', 'z500', 'thick', 'rh850', 'rh700', 'wind925', 'wind850', 'wind700', 'wind500', 'wind300', 'wind250', 'sw_down']
RAIN = {'precip_rate', 'rain_rate', 'snow_rate'}           # made by `rain`, and so are the totals, step by step
TOTALS = {'precip_total': 'precip_step', 'snow_total': 'snow_step'}
RAIN_MADE = 4                                               # raised when the way the rain is made changes: MixModel.made
SHORTEST = 12                                               # a UKV run is a Mix run from this reach (hours)
OWN, LONGEST = 54, 120                                      # where the UKV's three-hourly runs end, and its long ones, 03Z and 15Z
# The rates of each model that come as often as the radar's RADAR (mm/h), 3 to 48 hours ahead: from 118 starts of
# 5 January to 22 December 2026 (ICON-EU, the mean of the hour before and the one after: 108 of them, from
# 10 February on; until 26 Dec its rows were of five wet December days, and gave it far too much heavy rain).
# Above the last, its ratio is held. 'icon_3h': where ICON-EU's steps are three hours long, from HOURLY_TO on (195 maps of the
# 39 starts of days three to five, the docstring: each half of them read by the other half's covers what the radar's does).
RADAR = R.RADAR
AS_OFTEN = {'ukv': (0.130, 0.180, 0.267, 0.575, 1.08, 2.10, 4.27, 8.50),
            'icon': (0.294, 0.342, 0.418, 0.640, 0.968, 1.55, 2.61, 4.41),
            'icon_3h': (0.360, 0.410, 0.480, 0.660, 0.910, 1.33, 2.00, 3.11)}
HOURLY_TO = 78                                              # of an ICON-EU run
# The same for what falls in an hour. A passing shower wets far more ground in an hour than it covers at any
# moment, and there the models are much nearer the radar (its scans of 3-4 and 22-23 December, carried from one
# to the next): only their drizzle is too much. Half-way between their own amounts and those that come as often
# as the radar's, which left four wet days a sixth too dry.
AS_OFTEN_HOUR = {'ukv': (0.076, 0.127, 0.228, 0.525, 1.0, 2.0, 4.0, 8.0),
                 'icon': (0.078, 0.134, 0.228, 0.485, 0.92, 1.85)}
SOURCES = ('ukv', 'icon')
LONE_KM, DAMP = 30.0, 1.5      # rain that only the radar has is of the kind the models have within so many km, else by the air: damp by so many degrees where only its temperature is known
# the UKV's alone: ICON-EU's visibility is no longer published (DWD's new open data, 3 Dec 2026)
UKV_ONLY = {'vis'}
_LOCK = threading.Lock()
_POOL = ThreadPoolExecutor(24, thread_name_prefix='mix-source')    # source layers being made here, all at once
_JOBS = {}                                                          # (model, run iso, var) -> its Future


def _utc(s):
    return datetime.fromisoformat(s.replace('Z', '+00:00')).astimezone(timezone.utc)


def pairs(ukv_runs, icon_runs, before=()):
    """The Mix runs from the catalogue's UKV and ICON entries: [{run, steps, complete, pair}]. `before`: the Mix runs as they were
    last listed: what a run goes on with past its own hours stays, though that is no longer among the UKV's runs itself."""
    mains = [(_utc(r['run']), r) for r in icon_runs if _utc(r['run']).hour % 6 == 0 and r.get('complete')]
    longs = [(_utc(r['run']), r) for r in ukv_runs if r.get('complete') and max(r.get('steps') or [0]) >= LONGEST]
    was = {r['run']: r for r in before if r['pair'].get('long')}
    out = []
    for u in ukv_runs:
        if not u.get('steps') or max(u['steps']) < SHORTEST or u.get('kept') and max(u['steps']) < LONGEST:
            continue
        ut = _utc(u['run'])
        partner = max((x for x in mains if x[0] <= ut - timedelta(hours=3)), key=lambda x: x[0], default=None)
        if partner is None:
            continue
        it, ir = partner
        top = it + timedelta(hours=max(ir['steps']))
        steps = [h for h in u['steps'] if (h <= OWN or h % 3 == 0) and ut + timedelta(hours=h) <= top]
        if not steps:
            continue
        pair = {'ukv': u['run'], 'icon': ir['run']}
        if u.get('complete') and OWN <= max(u['steps']) < LONGEST:       # whole, and its own hours end: the long one goes on
            same = was.get(u['run'])
            if same and same['pair']['icon'] == pair['icon']:
                pair, steps = same['pair'], same['steps']
            else:
                lt, lr = max((x for x in longs if timedelta(0) < ut - x[0] <= timedelta(hours=12)), key=lambda x: x[0], default=(ut, u))
                older = (ut - lt) // timedelta(hours=1)
                more = [x - older for x in lr['steps'] if x % 3 == 0 and x - older > steps[-1] and lt + timedelta(hours=x) <= top]
                if more:
                    pair, steps = dict(pair, long=lr['run'], to=steps[-1]), steps + more
        out.append({'run': u['run'], 'steps': steps, 'complete': bool(u.get('complete')), 'pair': pair,
                    **({'kept': True} if u.get('kept') else {})})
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
    """Two fields of rain as one (rain.pooled): `where` says where, a counts w and b the rest."""
    return R.pooled((a, b), (w, 1 - w), where)


def like_radar(a, src, often=AS_OFTEN):
    """A model's rates (mm/h) as the radar's that come as often; under the lowest, dry (rain.like_radar)."""
    return R.like_radar(a, often[src])


def rain(u, i, w, often=AS_OFTEN, placed=False, icon='icon'):
    """The two models' precipitation (mm/h; the UKV's at the moment, ICON-EU's mean about it) as one; `often`
    AS_OFTEN_HOUR for their means over the same hours, `icon` the table that ICON-EU's is read by (`reads`). `placed`: and
    where they put it (rain.where), for ahead.joined."""
    a = like_radar(u, 'ukv', often)
    if i is None or not np.isfinite(i).any():
        return (a, R.where([a], [1.0])) if placed else a
    b = like_radar(i, icon, often)
    p = pooled(a, b, w, R.where((u, i), (w, 1 - w)))
    return (p, R.where((a, b), (w, 1 - w))) if placed else p


def reads(lead):
    """The table for ICON-EU's mean about this hour of its run."""
    return 'icon_3h' if lead >= HOURLY_TO else 'icon'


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
        self._more, self._mlock = (None, None, []), threading.Lock()       # (_radar_in)
        self._rates = {}                                     # (run, step, the radar's image in it) -> all that falls: the last few such

    def runs(self, n=None):
        return []                         # listed by catalog.py mix_entry, from the UKV and ICON entries

    @property
    def made(self):
        """{layer: RAIN_MADE} for every layer the rain is in (recipes.made_of), none before 23 Dec 2026; and the snow
        conditions index's own number."""
        from . import lying
        from .derived import SNOW_COND_MADE
        from .recipes import made_of
        return made_of(self.variables, RAIN | set(TOTALS) | {'ptype', 'wx'}, RAIN_MADE) | {'snow_cond': SNOW_COND_MADE} | lying.made(self.id, self.variables)

    def entry(self, run, anew=False):
        """A Mix run's catalogue entry: the catalogue's own, or (before it lists the Mix) worked out from
        its UKV and ICON entries the same way. `anew`: as the catalogue has it by now (a run still arriving grows, and
        what it goes on with is only known once it is whole; a worker outlives that)."""
        key = run.isoformat()
        if anew or key not in self._pairs:
            cat = json.loads((DATA / 'catalog.json').read_text())
            by = {m['id']: m for m in cat['models']}
            runs = by['mix']['runs'] if 'mix' in by else pairs(by.get('ukv', {}).get('runs', []), by.get('icon', {}).get('runs', []))
            r = next((x for x in runs if _utc(x['run']) == run), None)
            if r is None:
                raise KeyError(f'MWUK Mix has no run {key}')
            self._pairs[key] = r
        return self._pairs[key]

    def at(self, run, h):
        """Where T+h comes from: (the UKV run, how many hours into it), (the ICON run, how many into that). The UKV's is the run's own,
        and past the last hour of that the long one that goes on."""
        p = self.entry(run)['pair']
        u, i = _utc(p['long'] if 'long' in p and h > p['to'] else p['ukv']), _utc(p['icon'])
        return (u, h + (run - u).total_seconds() / 3600), (i, h + (run - i).total_seconds() / 3600)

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
        if var in RAIN:                                      # (the temperature: _lone)
            return ['precip_rate'] if var == 'precip_rate' else ['precip_rate', 'snow_rate', 't2']
        if var in TOTALS:                                    # the UKV's amounts step by step, ICON's from its rates
            all_, snow = ('precip_step', 'snow_step') if src == 'ukv' else ('precip_rate', 'snow_rate')
            return [all_] if var == 'precip_total' else [all_, snow]
        return ['wind10', 'wdir10'] if var == 'wdir10' else [var]

    def prepare(self, run, var, first=None):
        """Start making both models' layers that this field needs and that are not complete (a run still
        arriving is topped up), all at once, each from the step on screen. Returns at once: each Mix
        step waits only for its own source frames (_frame)."""
        from .job import made_now, main as make_frames, steps_for
        p = self.entry(run, anew=True)['pair']
        if var == 'precip_total' and ahead.kept(run, ahead.SHORT):         # the radar's part in it is of the rate's maps: those too (_radar_in)
            self.prepare(run, 'precip_rate', first)
        sources = [('ukv', _utc(p['ukv']), first), ('icon', _utc(p['icon']), first)]
        if 'long' in p:                                      # wanted only where the run's own hours end: made from there on
            sources.append(('ukv', _utc(p['long']), max(int(first or 0), p['to'] + 3)))
        jobs = []
        for src, srun, at in sources:
            want = len(steps_for(src, srun))
            for v in self.inputs(var, src):
                st = FRAMES / src / f'{srun:%Y%m%dT%H%MZ}' / v / 'status.json'
                try:
                    s_ = json.loads(st.read_text())
                    done = s_.get('state') == 'complete' and len(s_.get('steps', [])) >= want and s_.get('made') == made_now(src, v)
                except Exception:
                    done = False
                if not done:
                    jobs.append((src, srun.isoformat(), v, None if at is None else int(at) + int((run - srun).total_seconds() // 3600)))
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
        """What falls at T+h, mm/h: all of it, or the snow or the rain of it; with the weather radar's part, in the hours that has one."""
        (u_run, lu), (i_run, li) = self.at(run, h)
        w, radar = rain_weight(h), ahead.tells(run, h, ahead.SHORT)
        u, i = self._frame('ukv', u_run, 'precip_rate', lu), self._about(i_run, 'precip_rate', li)
        p = self._rates.get((run, h, radar)) if radar else rain(u, i, w, icon=reads(li))
        if p is None:                                        # (kept: the snow of it and the rain of it are made right after it)
            p = ahead.joined(run, h, *rain(u, i, w, placed=True, icon=reads(li)), ahead.SHORT)
            with self._mlock:
                self._rates[run, h, radar] = p
                for k in list(self._rates)[:-9]:
                    del self._rates[k]
        if var == 'precip_rate':
            return p
        s = snow_part(u, self._frame('ukv', u_run, 'snow_rate', lu), i, self._about(i_run, 'snow_rate', li), w)
        if radar:
            s = self._lone(run, h, s, np.nan_to_num(p) > 0, np.maximum(np.nan_to_num(u), np.nan_to_num(i)) > 0)
        return p * (s if var == 'snow_rate' else 1 - s)

    def _lone(self, run, h, s, wet, theirs):
        """How much of it is snow (`s`) where only the radar has any (`wet`, and not `theirs`): what it is where the models have some,
        nearest to there, or further than LONE_KM from any by the air's wet bulb (as derived.weather_type)."""
        gap = wet & ~theirs
        if not gap.any():
            return s
        from scipy import ndimage
        s, far = s.copy(), np.ones(int(gap.sum()), bool)
        if theirs.any():
            away, (jj, ii) = ndimage.distance_transform_edt(~theirs, return_indices=True)
            s[gap], far = s[jj[gap], ii[gap]], away[gap] * DX / 1000.0 > LONE_KM
        tw = self._wet_bulb(run, h) if far.any() else None
        if tw is not None:
            by = np.clip((1.6 - tw[gap][far]) / 1.6, 0, 1)
            s[tuple(x[far] for x in np.nonzero(gap))] = np.where(np.isfinite(by), by, 0)
        return s

    def _wet_bulb(self, run, h):
        """The wet bulb at T+h, by the temperature and the dew point (where that is made: an hourly run has none), or None."""
        from .derived import wet_bulb

        def own(var):
            try:
                return self.field(run, h, var, None)
            except Exception:                                # noqa: BLE001: none made
                return None
        t = own('t2')
        td = None if t is None else own('td2')
        return None if t is None else wet_bulb(t, t - DAMP if td is None else td)

    def amount(self, run, h, prev_h, var):
        """What falls between two steps (mm of water): 'precip_step', or 'snow_step' the snow of it, put together as
        `fall` does. Where ICON's steps do not fill the hours (the edge of its run) the UKV's stands alone."""
        (u_run, lu), (i_run, li) = self.at(run, h)
        u = self._frame('ukv', u_run, 'precip_step', lu)
        if prev_h is None or h <= prev_h:
            return np.where(np.isfinite(u), 0, np.nan).astype(np.float32)
        span, off = h - prev_h, li - h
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
        return p * snow_part(u / span, self._frame('ukv', u_run, 'snow_step', lu) / span, i, si, w)

    # ── what the weather radar changes in the running total (mdata/ahead.py: `fell`) ──
    def uk_rate(self, run, h):
        return self.fall(run, h, 'precip_rate')

    def own_total(self, run, h, own=None):
        """The two models' own running total at T+h, kept for the next image in a run with the radar in it (ahead.own_total): `own`
        where it is at hand, else the amounts of its steps added up."""
        def added():
            steps = self.steps(run)
            i = steps.index(h)
            a = self.amount(run, h, steps[i - 1] if i else None, 'precip_step')
            return a + self.own_total(run, steps[i - 1]) if i else a
        return ahead.own_total(run, 'uk', self.made['precip_total'], h, added if own is None else lambda: own, ahead.SHORT)

    def radars(self, run, parts, had=()):
        """What the radar has changed in it by the end of each of the hours it is carried into (`parts`: ahead.fell; those of the
        first of them `had` already), in mm: there it grows by what falls between two maps of the rain instead of by the models' own."""
        out = list(had)
        for h, s, mm in parts[len(out):]:
            own = np.maximum(self.own_total(run, h) - self.own_total(run, h - 1), 0)
            out.append(((out[-1] if out else np.float32(0)) + np.nan_to_num(np.float32(s) * (np.float32(mm) - own))).astype(np.float32))
        return out                                           # (not rounded: at 10 mm half a hundredth less is a whole step less on the map)

    def _radar_in(self, run, h):
        """How many mm more or less there are by T+h with the radar: the same from the last hour that it is carried into on."""
        got = ahead.fell(run, lambda k: self.uk_rate(run, k), ahead.SHORT, self.steps(run)[-1])
        if got is None:
            return 0.0
        at, parts = got
        n = sum(k <= h for k, *_ in parts)
        with self._mlock:
            if self._more[:2] != (run, at):
                self._more = run, at, []
            if len(self._more[2]) < n:                       # (worked out up to here: the job adds the steps up in their order)
                self._more = run, at, self.radars(run, parts[:n], self._more[2])
            return self._more[2][n - 1] if n else 0.0

    def total(self, run, h, own=None):
        """The running total at T+h (`own`: the two models' own, where it is at hand), with what the radar changes in it."""
        own = self.own_total(run, h, own)
        return np.maximum(own + self._radar_in(run, h), 0).astype(np.float32) if h else own

    def falls(self, run, h, prev_h, var):
        """What falls between two steps, as `amount`, and as the running total grows."""
        a = self.amount(run, h, prev_h, var)
        return np.maximum(a + self._radar_in(run, h) - self._radar_in(run, prev_h), 0) if var == 'precip_step' and prev_h is not None else a

    def field(self, run, h, var, prev_h, prev_raw=None):
        if var in RAIN:
            return self.fall(run, h, var)
        if var in TOTALS:                                    # added up by job.py, step by step
            return self.amount(run, h, prev_h, TOTALS[var]), h - (prev_h if prev_h is not None else h)
        (u_run, lu), (i_run, li) = self.at(run, h)
        w = weight(h)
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
