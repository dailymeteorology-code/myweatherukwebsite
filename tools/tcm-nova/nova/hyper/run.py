"""TCM Hyper-Short run: for every radar picture, 1.5 km, the next 24 hours, starting from the newest one.

    python -m nova.hyper.run [--init 2026-10-18T16:00]

What each step does is written where it is done: engine4.py (the rain), chances.py (how likely), storms.py (the tracks),
ukv_rain.py and ukv_env.py (what the UKV gives), reel.py (the moving map). docs/HYPER_SHORT.md tells the whole of it, with
how well it does. Observations and the latest UKV only.
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import json
import time
import traceback
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import numpy as np
from pyproj import Transformer
from scipy import ndimage

from .. import chance as CH, dangers as DG, nova3 as N3, seen as SN, store
from ..config import ANALYSIS_VERSION, HYPER, HYPER_ENGINE_VERSION
from ..grid import Grid, coarsen_sampler
from ..io_aws import log
from ..nightly import force as NF
from . import chances as C, engine4 as E4, obs, reel, storms
from .ukv_env import ENV_FIELDS, GIVEN, UKVEnvironment
from .ukv_rain import UKVRain

LEADS = tuple(range(0, 361, 15)) + tuple(range(390, 721, 30)) + tuple(range(780, 1441, 60))      # 49 frames
AIR = tuple(range(0, 721, 60)) + (900, 1080, 1260, 1440)      # the frames that carry the state of the air (CAPE, shear ...)
SEEN = (60, 45, 30, 15)                                  # the radar pictures before the start that the moving map keeps
TO_UKV = (120, 240)                                      # minutes over which the chance of lightning close by passes to what NOVA makes of the latest UKV
MARGIN = 64                                              # cells (96 km) read beyond the map on every side, for the rain and the storms that move in
UNKNOWN = np.float32(0.005)                              # the chance of a storm where the UKV's air could not be had
UNAVAILABLE = {
    'the make-up of the clouds (ice, snow and hail in them)': 'the UKV does not publish it, and this model uses no other',
}


def snow_share(t2, td2):
    """How much of what falls is snow (0-1), from the wet-bulb temperature near the ground (t2, td2 in K)."""
    t = np.asarray(t2, np.float32) - 273.15
    td = np.minimum(np.asarray(td2, np.float32) - 273.15, t)
    rh = np.clip(100 * np.exp(17.625 * td / (243.04 + td) - 17.625 * t / (243.04 + t)), 5, 100)
    tw = (t * np.arctan(0.151977 * np.sqrt(rh + 8.313659)) + np.arctan(t + rh) - np.arctan(rh - 1.676331)
          + 0.00391838 * rh ** 1.5 * np.arctan(0.023101 * rh) - 4.686035)                          # Stull 2011
    return (1 / (1 + np.exp(np.clip((tw - SNOW_AT) / SNOW_OVER, -30, 30)))).astype(np.float32)


SNOW_AT, SNOW_OVER = 0.9, 0.35                           # C of wet bulb: half of it snow, and how sharply that changes


def how_much_snow(E, ukv, grid):
    """The share of the rain that falls as snow, everywhere (also where it is dry now: a shower may come): the UKV's own where
    it has rain or snow within some 10 km, which knows the air the flakes fall through, and the wet bulb's elsewhere."""
    s = snow_share(E['t2'], E['td2']) if E and 't2' in E else np.zeros(grid.shape, np.float32)
    s = np.nan_to_num(s)
    if ukv is None:
        return s
    wet = np.isfinite(ukv).astype(np.float32)
    g = lambda a: ndimage.gaussian_filter(a, 5000 / grid.dx)
    den = g(wet)
    w = np.clip(den / 0.15, 0, 1)
    return (w * g(np.nan_to_num(ukv)) / np.maximum(den, 1e-6) + (1 - w) * s).astype(np.float32)


def pictures(now, n=7, margin=MARGIN):
    """The newest radar pictures on the grid and `margin` cells round it, 15 minutes apart, oldest first, cleaned; one that is missing
    is all NaN. -> (their times, the pictures)"""
    grid = Grid.get(HYPER['grid']).wider(margin)
    got = {f['time']: f for f in obs.latest_radar(now, n=n, max_age_min=HYPER['max_obs_age_min'], gaps=True)}
    init = max(got)
    times = [init - timedelta(minutes=15 * k) for k in range(n - 1, -1, -1)]
    f = got[init]
    to_grid = coarsen_sampler(grid, f['projdef'], f['x'], f['y'])
    out, prev = [], None
    for t in times:
        if t not in got:
            out.append(np.full(grid.shape, np.nan, np.float32))
            continue
        r = got[t]['rate']
        r[r > 250] = np.nan                                              # no rain falls that hard here: an echo of something else
        prev = E4.clean_radar(to_grid(r), prev)
        out.append(prev)
    return times, out


def lightning(at, init):
    """What both networks heard in the three hours before the start and since (the site's own record), or the Met Office's own feed
    where that cannot be had. -> (as seen.before gives it, or None; whose; when that was last brought up to date)"""
    since = max(0.0, (at - init).total_seconds() / 60)
    s = SN.before(init, 'uk', extra_min=since)
    if s is not None:
        return s, 'Met Office and Blitzortung', at.isoformat()
    try:
        raw, update = obs.lightning(at, 75 + int(since))
    except Exception as e:
        log(f'lightning feed unavailable: {e}')
        return None, None, None
    return {'strikes': np.array([(t.timestamp(), la, lo) for t, la, lo in raw], np.float64).reshape(-1, 3), 'whole': False}, 'Met Office', update


def one(F, lead):
    """The rain at `lead` and how likely it is; what the threads work out."""
    rain, d = F.rain(lead, detail=True)
    d.update({k: C.chance(k, C.rain_inputs(d, rain, C.EVENTS[k]['mmh']), lead) for k in ('p_rain', 'p_heavy_rain')})
    return rain, d


def run(at=None):
    at = at or datetime.now(timezone.utc)
    grid, t0 = Grid.get(HYPER['grid']), time.time()
    store.set_status('hyper', state='collecting')
    # 1. what is seen: the last 90 minutes of radar, and the lightning of the last three hours
    times, past = pictures(at)
    init = times[-1]
    rid = store.run_id('hyper', init)
    if (store.DATA / 'hyper' / rid / 'manifest.json').exists():
        raise FileExistsError(f'{rid} already exists: no newer radar picture yet')
    store.set_status('hyper', state='analysing', run_id=rid, init_utc=init.isoformat())
    coverage = float(np.isfinite(past[-1][MARGIN:-MARGIN, MARGIN:-MARGIN]).mean())
    if coverage < HYPER['min_radar_coverage']:
        raise RuntimeError(f'radar covers only {coverage:.0%} of the domain')
    heard, network, lt_update = lightning(at, init)
    lt_ok = heard is not None
    to_xy, to_ll = (Transformer.from_crs(a, b, always_xy=True) for a, b in (('EPSG:4326', grid.crs), (grid.crs, 'EPSG:4326')))
    s = heard['strikes'] if lt_ok else np.zeros((0, 3))
    s = s[s[:, 0] >= init.timestamp() - 3600]
    x, y = to_xy.transform(s[:, 2], s[:, 1])
    rows = list(zip((init.timestamp() - s[:, 0]) / 60, (y - grid.y0) / grid.dx - 0.5, (x - grid.x0) / grid.dx - 0.5))
    here = sum(0 <= i <= grid.ny - 1 and 0 <= j <= grid.nx - 1 for _, i, j in rows)
    # 2. what the UKV says: the rain of its last four runs, its lightning, and the state of the air
    uk = UKVRain(init, grid, LEADS, margin=MARGIN)
    env = UKVEnvironment(init)
    # 3. how the rain moves, and how each UKV run has to be moved to lie on it
    F = E4.Forecast(past, uk.runs, dx_km=grid.dx / 1000, margin=MARGIN, seed=int(f'{init:%Y%m%d}'))
    past = [F.cut(p) for p in past]                                       # what follows is about the map itself
    strikes = C.Strikes(rows, F, grid.dx / 1000)
    speed = float(np.hypot(F.dy, F.dx_).mean() * grid.dx / 900)
    where = lambda i, j: to_ll.transform(grid.x0 + (j + 0.5) * grid.dx, grid.y0 + (i + 0.5) * grid.dx)
    tracks = storms.follow(F, past, rows, where, grid.dx / 1000)
    log(f"hyper {rid}: {len(uk.runs)} UKV runs, likeness to the radar {[f'{a:.2f}>{b:.2f}' for a, b in F.skill]}; {here} strikes, {len(tracks)} storms ({time.time() - t0:.0f} s)")
    analysis = {
        'version': ANALYSIS_VERSION, 'radar_times': [t.isoformat() for t, p in zip(times, past) if np.isfinite(p).any()],
        'radar_age_min': round((at - init).total_seconds() / 60, 1), 'radar_coverage': round(coverage, 3), 'mean_motion_ms': round(speed, 1),
        'ukv_runs': [{'cycle': c.isoformat(), 'like_radar_before': round(a, 3), 'like_radar_after': round(b, 3)} for c, (a, b) in zip((uk.cycles[k] for k in F.kept), F.skill)],
        'ukv_files_missing': uk.missing, 'lightning_feed': 'ok' if lt_ok else 'unavailable', 'lightning_strikes_60min': here, 'lightning_networks': network, 'lightning_last_update': lt_update,
    }
    fit, numbers = C.spec(), N3.combine_spec()['seen']
    manifest = {
        'name': HYPER['name'], 'engine_version': HYPER_ENGINE_VERSION, 'analysis_version': ANALYSIS_VERSION,
        'init_utc': init.isoformat(), 'init_local': init.astimezone(ZoneInfo('Europe/London')).strftime('%Y-%m-%d %H:%M %Z'),
        'grid': grid.meta(), 'resolution_m': grid.dx, 'horizon_h': 24, 'step_min': 15, 'reel': reel.meta(*grid.shape),
        'inputs': {'Radar': 'the pictures of the Met Office radar of the last hour and a half',
                   'Lightning': f'the strikes of the last hour ({network})' if network else 'not to be had for this run',
                   'UKV': 'the last four runs for rain and lightning, the newest also for the state of the air'},
        'nwp_inputs': ['ukv'] if uk.runs or env.run else [], 'ukv_cycle_utc': env.run.isoformat() if env.run else None, 'analysis': analysis, 'unavailable': UNAVAILABLE,
        'calibration': f"the chances of rain and of lightning close by are fitted on {fit['cases']['rain']} rainy and {fit['cases']['storms']} stormy situations since 2025 (radar and both lightning networks); the chance of a storm is TCM NOVA's",
        'events': C.EVENTS, 'storms': tracks, 'nightly': NF.note('hyper'),
        'chance': {'km': CH.KM, 'near_km': C.EVENTS['p_lightning']['km'], 'near_minutes': C.EVENTS['p_lightning']['min'], 'minutes': CH.MINUTES, 'day': N3.combine_spec().get('day'),
                   'means': 'The chance of lightning within 40 km (25 miles) of a place in the three hours round the time of the map. "Lightning": within 10 km and a quarter of an hour of that time. Only what is still to come when the run is made counts.'},
        # as the storm page prints it: plain words, translated sentence by sentence (tools/i18n/server-text.json)
        'method': ('The newest radar picture is carried along the way its rain has moved in the last hour and a half. The newest UKV run, with its rain moved to where the '
                   'radar shows it, takes over shower by shower between one and four hours ahead. Near the edge of what the radar sees, where it misses most of the rain, '
                   'the UKV fills in from the start. The chances of rain and of lightning close by come from how much of the ground round a place has rain or lightning in '
                   'the radar, in the strikes of the last hour and in the last four UKV runs. The chance of a storm is that of TCM NOVA on the newest UKV run, with the strikes '
                   'already seen carried on with the rain. Hail, gusts and tornadoes are the chance of a storm times the share of storms that bring them in such air. No other '
                   'model is used.'),
        'skill_horizon': f'after about {F.handover():.1f} hours as much of the rain comes from the UKV as from the radar',
    }
    writer = store.RunWriter('hyper', init, manifest)
    store.set_status('hyper', state='running', run_id=rid)
    acc, before, snow_max = np.zeros(grid.shape, np.float32), None, 0.0
    ms = grid.dx / 900                                                    # cells a quarter of an hour -> m/s
    valid = [init + timedelta(minutes=m) for m in LEADS]
    pool = cf.ThreadPoolExecutor(3)                                       # the rain of several times side by side: none waits for another
    made = pool.map(lambda lead: one(F, lead), LEADS)
    rain, d = next(made)
    first, whole = (F.dy, F.dx_), True
    for n, (lead, vt) in enumerate(zip(LEADS, valid)):
        air = lead in AIR
        if n + 1 < len(LEADS):
            nxt, d_nxt = next(made)
            whole = d_nxt['radar'] is not None or bool(d_nxt['runs'])     # neither radar nor UKV: the forecast ends here
            q = (LEADS[n + 1] - lead) / 15
            f = E4.fit_shift([rain], [nxt], levels=(32, 16, 8), win_km=(160, 90, 60), iters=(4, 4, 3), reg=0.05, first=(first[0] * q, first[1] * q), dx_km=grid.dx / 1000)
            flow = (f[0] / q, f[1] / q)
        E = env.at(vt, None if air else ('t2', 'td2', 'mu_cape', 'ukv_p_thunder', 'ukv_p_hail_any', *('given_' + k for k in GIVEN)))
        snow = how_much_snow(E, uk.snow.get(lead), grid)
        snow_max = max(snow_max, float(np.percentile(snow[rain >= 0.1], 99)) if (rain >= 0.1).any() else 0.0)
        hour = (vt - init.replace(minute=0, second=0, microsecond=0)).total_seconds() / 3600
        out = {'precip': rain, 'p_rain': d['p_rain'], 'p_heavy_rain': d['p_heavy_rain']}
        nova = E['ukv_p_thunder'] if E and 'ukv_p_thunder' in E else np.full(grid.shape, UNKNOWN)
        out['p_thunder'] = NF.trim('hyper', C.storm(nova, heard, init, lead, F, grid, numbers), lead / 60)
        x = C.thunder_inputs(F, d, lead, strikes, uk, hour, nova) if lead < TO_UKV[1] else None
        near = C.hand_over(C.chance('p_lightning', x, lead) if x is not None else None, C.close_by(out['p_thunder']), lead, TO_UKV)
        out['p_lightning'] = np.minimum(near, out['p_thunder'])
        if E and 'given_p_hail' in E:                                     # a storm's own dangers: the chance of one, times how many bring it in such air
            out.update({k: out['p_thunder'] * E['given_' + k] for k in GIVEN if k != 'p_hail_any'})
            out['p_severe'] = DG.severe(out).astype(np.float32)
        if E and 'given_p_hail_any' in E:                                 # soft hail comes from heavy showers without a flash, too; later on the UKV's own hail tells
            shower = np.maximum(out['p_thunder'], out['p_heavy_rain'] * DG.ramp(E['mu_cape'], 10, 100))
            late = np.nan_to_num(E.get('ukv_p_hail_any', np.float32(0))) * float(np.clip(lead / TO_UKV[1], 0, 1))
            out['p_hail_any'] = np.maximum(shower * E['given_p_hail_any'], late).astype(np.float32)
        if air and E:
            out.update({k: E[k] for k in ENV_FIELDS + ['t2', 'td2', 'u10', 'v10'] if k in E})
            out.update({k: E['ukv_' + k] for k in ('gust_max', 'p_initiation') if 'ukv_' + k in E})
        if lead:
            acc = acc + (rain + before) / 2 * (lead - LEADS[n - 1]) / 60
        before = rain
        pk = [k for k in out if k.startswith('p_')]
        writer.frame(lead, vt.isoformat(), dict(out, precip_accum=acc), {
            'checks': {'prob_out_of_range': int(sum(((out[k] < 0) | (out[k] > 1)).sum() for k in pk)),
                       'negative_precip': int((rain < 0).sum()), 'nan_frac_core': float(np.isnan(rain).mean())},
            'env_lead': min(AIR, key=lambda a: abs(a - lead)), 'confidence': F.trust(lead),
            'neighbourhood_km': C.EVENTS['p_thunder']['km'], 'window_min': C.EVENTS['p_thunder']['min'], 'nowcast_weight': round(d['share'], 3),
            'ukv_runs': len(d['runs']), 'ukv_environment': bool(E), 'calibrated': 'fitted to radar and lightning'})
        writer.packed(lead, 'reel', reel.pack(rain, snow, flow[1] * ms, flow[0] * ms), 'reel')
        if n == 0:                                                       # the radar before it, in the first frame's folder
            seen = []
            for m in SEEN:
                p = past[-1 - m // 15]
                if np.isfinite(p).any():
                    writer.packed(0, f'seen_{m}', reel.pack(np.nan_to_num(p), snow, F.dx_ * ms, F.dy * ms), 'reel')
                    seen.append({'lead_min': -m, 'valid': (init - timedelta(minutes=m)).isoformat(), 'field': f'seen_{m}'})
            writer.manifest['seen'] = seen
        if n + 1 < len(LEADS):
            rain, d, first = nxt, d_nxt, flow
        if not whole:
            pool.shutdown(cancel_futures=True)
            log(f'hyper: no UKV rain after T+{lead / 60:.2f} h, the forecast ends there')
            writer.manifest['horizon_h'] = lead // 60
            break
        if lead % 60 == 0:
            log(f"hyper T+{lead / 60:4.1f} h  radar's part {writer.manifest['frames'][-1]['nowcast_weight']:.2f}  UKV runs {len(d['runs'])}  storm {out['p_thunder'].max():.2f}  ({time.time() - t0:.0f} s)")
    writer.manifest['snow_max'] = round(snow_max, 2)
    store.set_status('hyper', state='validating', run_id=rid)
    fr = writer.manifest['frames']
    checks = [
        {'name': 'frames', 'ok': [f['lead_min'] for f in fr] == list(LEADS[:len(fr)]) and fr[-1]['lead_min'] >= 360, 'detail': f'{len(fr)} frames ({len(LEADS)} expected)'},
        {'name': 'grid', 'ok': grid.dx == 1500.0, 'detail': f'dx={grid.dx}'},
        {'name': 'ukv_runs', 'ok': True, 'detail': f'{len(uk.runs)} of 4 UKV runs, {uk.missing} files missing'},
        {'name': 'ukv_environment', 'ok': True, 'detail': f"{sum(1 for f in fr if f.get('ukv_environment'))}/{len(fr)} frames with UKV environment"},
        {'name': 'bounded', 'ok': all(f['checks']['prob_out_of_range'] == 0 and f['checks']['negative_precip'] == 0 and f['checks']['nan_frac_core'] == 0 for f in fr),
         'detail': 'p in [0,1], rain >= 0 and everywhere'},
        {'name': 'fresh_obs', 'ok': analysis['radar_age_min'] <= HYPER['max_obs_age_min'], 'detail': f"radar {analysis['radar_age_min']:.0f} min old"},
    ]
    writer.manifest['validation'] = checks
    writer.manifest['runtime_s'] = round(time.time() - t0)
    if not all(c['ok'] for c in checks):
        writer.abandon('; '.join(c['detail'] for c in checks if not c['ok']))
        store.set_status('hyper', state='failed', run_id=rid, detail=checks)
        return None
    status = 'published' if lt_ok and env.run and uk.runs and len(fr) == len(LEADS) else 'degraded'
    p = writer.publish(status)
    store.set_status('hyper', state=status, run_id=rid, last_published=rid)
    store.prune('hyper', keep=48)
    return p


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--init', help='start from the newest radar at this London time (default: now)')
    a = ap.parse_args()
    init = datetime.fromisoformat(a.init).replace(tzinfo=ZoneInfo('Europe/London')).astimezone(timezone.utc) if a.init else None
    try:
        from ..cloud import fetch_numbers
        fetch_numbers()
        p = run(init)
        print(json.dumps({'ok': bool(p), 'path': str(p) if p else None}))
    except FileExistsError as e:
        print(json.dumps({'ok': False, 'skipped': str(e)}))
    except Exception as e:
        traceback.print_exc()
        store.set_status('hyper', state='failed', detail=str(e))
        raise SystemExit(1)
