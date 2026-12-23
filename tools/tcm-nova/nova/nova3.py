"""TCM NOVA 3: the thunderstorm probability, rebuilt for low-CAPE weather (17 Dec 2026).

The V5 engines judge a storm by CAPE, so in winter they either miss cold-air thunder or warn over wide areas that stay
quiet, and nothing in them reads the lightning the weather models forecast themselves. NOVA 3 keeps V5's chain for what
it does well (organisation, hail, wind, the severe hazards) and works out the headline probability again:

  1  THE LOW-CAPE INDEX, for every model with a profile. nova/lowcape.py gives the electrification ingredients; a small
     network turns them into the chance of lightning. It was trained on GFS against the WWLLN lightning record over the
     UK and its seas (Kaplan & Lau 2021, CC BY 4.0), season by season, and tested only on seasons it had not seen.
  2  EXPLICIT LIGHTNING. The UKV forecasts flashes from its own ice and graupel (to T+54). Its last five runs' flashes are
     spread over the distances showers are misplaced by. It makes too few in shallow cold showers, so it counts for less,
     and the index for more, the colder it is at 500 hPa.
  3  THE COMBINATION. One logistic equation joins the low-CAPE index, the UKV's lightning, V5's probability, the CAPE and how
     far ahead it is, fitted on archived NOVA runs against the strikes that came. Its answer is already a checked
     probability, so no calibration curve comes after it.

Since 23 December 2026 the chance is that of lightning within 40 km in the three hours round the time, however far ahead (chance.py
says why), and it is fitted to both networks, the Met Office's and Blitzortung: each misses a quarter of the places the other finds.
Hyper-Short's surroundings (`ukv`) keep the earlier meaning, 10 km and 0.35 km more for every hour ahead, which its own numbers are
fitted to.

Everything fitted is in nova3_index.json and nova3_combine.json, written by tools/tcm-nova/fit3/, with the tests.
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from scipy import ndimage

from . import chance as CH
from . import dangers as DG
from . import lowcape as LC
from .config import CAL_ERA, DATA, LEVELS, MODELS

HERE = Path(__file__).resolve().parent
INDEX_FILE = HERE / 'nova3_index.json'
COMBINE_FILE = HERE / 'nova3_combine.json'
LIVE_FILE = DATA / 'nova3_combine.json'          # the nightly refit's numbers (nova3_learn.py), when they did better
STRIDE = 4                      # the index is worked out every 8 km: its ingredients are no finer than that
SMOOTH_KM = 20.0                # a fine model's fields are averaged to this scale first (the index was trained on 0.5 deg)
LOW_FLOOR = -9.21               # the index below 0.01% says "no" and nothing finer
SQRT = {'cape', 'cape_cold'}
LOG = {'precip', 'cprecip'}
_C = {}


def _load(path):
    if path not in _C:
        try:
            _C[path] = json.loads(Path(path).read_text())
        except Exception:
            _C[path] = None
    return _C[path]


def shipped_spec():
    s = _load(COMBINE_FILE)
    return s if s and s.get('era') == CAL_ERA else None


def combine_spec():
    """The equation in force: the nightly refit's where there is one of this era and form, else the shipped one."""
    base, live = shipped_spec(), _load(LIVE_FILE)
    if base and live and live.get('era') == CAL_ERA and live.get('form') == base.get('form'):
        return live
    return base


def ready():
    """Both fitted files are here and of the calibration era in force."""
    return bool(_load(INDEX_FILE)) and bool(combine_spec())


def transform(F, names):
    """features_of -> the network's inputs, before scaling. F (len(NAMES_ALL), N) -> (N, len(names))."""
    out = []
    for n in names:
        a = F[NAMES_ALL.index(n)]
        out.append(np.sqrt(np.clip(a, 0, None)) if n in SQRT else np.log(0.02 + np.clip(a, 0, None)) if n in LOG else a)
    return np.stack(out, -1)


def index_logit(F, spec=None):
    """The low-CAPE index as a logit, for columns F (len(NAMES), N). The mean of the trained networks."""
    spec = spec or _load(INDEX_FILE)
    X = transform(F, spec['names'])
    tot = 0.0
    for net in spec['nets']:                                                # each has its own scaling
        a = np.nan_to_num((np.clip(X, net['lo'], net['hi']) - np.asarray(net['mean'])) / np.asarray(net['std']), nan=0.0)
        for i, (W, b) in enumerate(zip(net['W'], net['b'])):
            a = a @ np.asarray(W) + np.asarray(b)
            if i < len(net['W']) - 1:
                a = np.tanh(a)
        tot = tot + a[:, 0]
    return tot / len(spec['nets'])


def expit(x):
    return 1 / (1 + np.exp(-np.clip(x, -30, 30)))


def logit(p, lo=1e-5):
    p = np.clip(p, lo, 1 - lo)
    return np.log(p / (1 - p))


def nan_gauss(a, sigma):
    ok = np.isfinite(a)
    w = ndimage.gaussian_filter(ok.astype(np.float32), sigma, mode='nearest')
    v = ndimage.gaussian_filter(np.where(ok, a, 0).astype(np.float32), sigma, mode='nearest')
    return np.where(w > 0.2, v / np.maximum(w, 1e-6), np.nan)


def _coarse(a, res_km, dx_km, rain=False):
    """Every STRIDE-th cell; fine models (and all rain rates) averaged to about the index's own scale first."""
    if res_km < 10 or rain:
        a = nan_gauss(np.asarray(a, np.float32), SMOOTH_KM / dx_km / 2)
    return np.asarray(a, np.float32)[::STRIDE, ::STRIDE]


INPUTS = tuple(f't{p}' for p in LC.STD) + tuple(f'rh{p}' for p in LC.STD) + ('ps', 't2', 'td2', 'skt', 'u10', 'v10', 'u500', 'v500', 'precip')


def model_inputs(key, f, h_mean, dx_km, skt=None):
    """One model's frame (v5_blend.Blender.at) -> what the index is worked out from, on the coarse grid: (len(INPUTS), ny, nx), NaN
    where the model does not cover the cell. None where it lacks a field the index cannot do without."""
    pl, s = f['pl'], f['sfc']
    if not all(k in s for k in ('t2', 'td2', 'mslp', 'precip')):
        return None
    res = MODELS[key]['res_km']
    g = lambda a, **k: _coarse(a, res, dx_km, **k)                          # noqa: E731
    t2, td2, mslp, h = g(s['t2']), g(s['td2']), g(s['mslp']) / 100, np.asarray(h_mean, np.float32)[::STRIDE, ::STRIDE]
    ps = mslp * np.exp(-9.80665 * np.maximum(h, 0) / (287.04 * (t2 + 0.00325 * np.maximum(h, 0))))
    ix = [LEVELS.index(p) for p in LC.STD]
    T = np.stack([g(pl['t'][i]) for i in ix])
    q = np.stack([g(pl['q'][i]) for i in ix])
    P = np.asarray(LC.STD, np.float32)[:, None, None]
    RH = np.clip(100 * (q * P / (0.622 + 0.378 * q)) / LC.th.es_hpa(T), 1, 100)
    # a level under the ground (or missing at the bottom of a model) takes the level above it: the parcel never uses it
    for i in range(len(ix) - 2, -1, -1):
        T[i] = np.where(np.isfinite(T[i]), T[i], T[i + 1])
        RH[i] = np.where(np.isfinite(RH[i]), RH[i], RH[i + 1])
    k5 = LEVELS.index(500)
    z = np.zeros_like(t2)
    sk = s.get('skt', skt)
    sk = t2 if sk is None else g(sk)
    pr = np.clip(g(s['precip'], rain=True), 0, None)
    out = np.concatenate([T, RH, np.stack([ps, t2, td2, np.where(np.isfinite(sk), sk, t2), g(s['u10']) if 'u10' in s else z,
                                           g(s['v10']) if 'v10' in s else z, g(pl['u'][k5]), g(pl['v'][k5]), pr])]).astype(np.float32)
    bad = ~np.isfinite(t2) | ~np.isfinite(T[LC.STD.index(850)]) | ~np.isfinite(pr)
    if 'valid' in f:
        bad |= ~np.asarray(f['valid'], bool)[::STRIDE, ::STRIDE]
    out[:, bad] = np.nan
    return out


def sherb(I):
    """How severe a storm could be where CAPE is small and the wind strong (winter squall lines): SHERBE of Sherburn & Parker
    (2014, Weather and Forecasting 29), shear / 27 m/s x lapse rate 0-3 km / 5.2 x lapse rate 700-500 hPa / 5.6 (K/km), with the
    500 hPa to 10 m wind difference as the shear. Around 1 and over, damaging gusts or a brief tornado become possible IF a
    storm forms. From their sample of the south-eastern United States; not checked here, so it is a layer, not a probability."""
    g = lambda k: I[INPUTS.index(k)]                                        # noqa: E731
    p = [925, 850, 700, 600, 500]
    zs, ts = [np.zeros_like(g('t2'))], [g('t2')]
    pb = g('ps')
    for q in p:                                                              # heights above the ground, level by level (levels below it add nothing)
        t = g(f't{q}')
        dz = 29.27 * 0.5 * (t + ts[-1]) * np.log(np.maximum(pb, q) / q)
        zs.append(zs[-1] + dz)
        ts.append(np.where(dz > 0, t, ts[-1]))
        pb = np.minimum(pb, q)
    t3 = np.full_like(ts[0], np.nan)
    for a in range(len(p)):
        w = (3000 - zs[a]) / np.maximum(zs[a + 1] - zs[a], 1)
        t3 = np.where((zs[a] <= 3000) & (zs[a + 1] > 3000), ts[a] + w * (ts[a + 1] - ts[a]), t3)
    lr03 = (g('t2') - t3) / 3.0
    lr75 = (ts[3] - ts[5]) / np.maximum((zs[5] - zs[3]) / 1000, 0.5)
    shear = np.hypot(g('u500') - g('u10'), g('v500') - g('v10'))
    return np.clip(shear / 27.0, 0, None) * np.clip(lr03 / 5.2, 0, None) * np.clip(lr75 / 5.6, 0, None)


def features_of(I):
    """INPUTS (len(INPUTS), ...) -> lowcape.features (len(NAMES), ...), then the profile itself for the names that ask for it."""
    n = len(LC.STD)
    X = I.reshape(I.shape[0], -1)
    a = {k: X[INPUTS.index(k)] for k in INPUTS[2 * n:]}
    F = LC.features(LC.STD, X[:n], X[n:2 * n], a['ps'], a['t2'], a['td2'], a['skt'], a['u10'], a['v10'], a['u500'], a['v500'],
                    a['precip'], np.zeros_like(a['precip']))
    F[:, ~np.isfinite(a['t2'])] = np.nan
    return np.concatenate([F, X[:2 * n]]).reshape((len(NAMES_ALL),) + I.shape[1:])


NAMES_ALL = LC.NAMES + INPUTS[:2 * len(LC.STD)]


def model_features(key, f, h_mean, dx_km, skt=None):
    I = model_inputs(key, f, h_mean, dx_km, skt)
    return None if I is None else features_of(I)


def low_cape(got, weights, h_mean, dx_km, log=print, each=None):
    """Every model's low-CAPE index, pooled with the run's own model weights. {key: frame}, {key: scalar weight} ->
    {'p_lowcape', 'cape_cold', 'el_temp', 'sherb', 't500' (C), 'rh_mid' (%, 3 to 5 km up)} on the full grid, and the models used.
    each: a dict to be filled with every model's own index, {key: map}."""
    shape = np.shape(h_mean)
    skts = [f['sfc']['skt'] for f in got.values() if 'skt' in f.get('sfc', {})]
    skt = np.nanmean(np.stack(skts), 0) if skts else None                    # models without a surface temperature borrow it
    num = den = cc = el = sv = t5 = rh = 0.0
    used, own = [], {}
    for k, f in got.items():
        w = float(weights.get(k, 0))
        if 'pl' not in f or w <= 0:
            continue
        try:
            I = model_inputs(k, f, h_mean, dx_km, skt)
            F = None if I is None else features_of(I)
        except Exception as e:                                               # one model failing must not lose the frame
            log(f'  nova3 {k}: {type(e).__name__}: {e}')
            continue
        if F is None:
            continue
        ok = np.isfinite(F[0])
        p = np.where(ok, expit(index_logit(F.reshape(F.shape[0], -1)).reshape(ok.shape)), 0)
        num = num + w * p; den = den + w * ok
        cc = cc + w * np.where(ok, F[LC.NAMES.index('cape_cold')], 0); el = el + w * np.where(ok, F[LC.NAMES.index('el_t')], 0)
        sv = sv + w * np.nan_to_num(np.where(ok, sherb(I), 0)); t5 = t5 + w * np.where(ok, I[INPUTS.index('t500')] - 273.15, 0)
        rh = rh + w * np.where(ok, 0.5 * (I[INPUTS.index('rh700')] + I[INPUTS.index('rh600')]), 0)
        used.append(k)
        own[k] = np.where(ok, p, np.nan)
    if not used:
        return None, []
    out = {n: np.where(den > 0, a / np.maximum(den, 1e-9), np.nan) for n, a in (('p_lowcape', num), ('cape_cold', cc), ('el_temp', el), ('sherb', sv), ('t500', t5), ('rh_mid', rh))}
    at = np.meshgrid(np.arange(shape[0]) / STRIDE, np.arange(shape[1]) / STRIDE, indexing='ij')
    zoom = lambda a: ndimage.map_coordinates(np.nan_to_num(a), at, order=1, mode='nearest').astype(np.float32)           # noqa: E731
    if each is not None:
        off = lambda a: ndimage.map_coordinates(np.isnan(a).astype(np.float32), at, order=1, mode='nearest') > 0.5       # noqa: E731
        each.update({k: np.where(off(a), np.nan, zoom(a)).astype(np.float32) for k, a in own.items()})
    return {n: zoom(a) for n, a in out.items()}, used


# ── step 2 and 3: the UKV's own lightning, and the one equation ────────────────────────────────────

def signals(spec, *, lead_h, low, v5=None, cape=None, flash=None, hail=None, t500=None):
    """The equation's inputs on one grid, by the names nova3_combine.json uses. `flash` and `hail` are
    {sigma_km: share} fields already spread out (ukv_flash.spread), or None where no UKV run reaches this hour. t500 (C)
    decides how much the UKV's lightning counts: spec['cold_air']."""
    shape = np.shape(low)
    e = spec['floors']
    lg = lambda a, f: np.log(f + np.clip(np.nan_to_num(a), 0, None)) - np.log(f)                     # noqa: E731
    S = {'low': np.clip(np.nan_to_num(low, nan=LOW_FLOOR), LOW_FLOOR, 6) + 5.0,
         'lead': np.broadcast_to(np.asarray(lead_h, np.float32) / 48.0, shape),
         'nouk': np.full(shape, 0.0 if flash else 1.0, np.float32)}
    if v5 is not None:
        S['v5'] = logit(np.nan_to_num(v5), 1e-4) + 5.0
    if cape is not None:
        S['cape'] = np.sqrt(np.clip(np.nan_to_num(cape), 0, None)) / 10.0
    for name, fields in (('flash', flash), ('hail', hail)):
        for sg in spec['sigmas_km'][name]:
            S[f'{name}{sg}'] = lg(fields[sg], e[str(sg)]) if fields else np.zeros(shape, np.float32)
    if t500 is not None and spec.get('cold_air'):
        a, b = spec['cold_air']['t500']                                       # C: nothing at a, in full from b
        full = np.clip((np.nan_to_num(np.asarray(t500, np.float32), nan=b) - a) / (b - a), 0, 1)
    else:
        full = np.ones(shape, np.float32)
    S['cold'] = (1 - full) * (1 - S['nouk'])
    for sg in spec['sigmas_km']['flash']:
        S[f'flash{sg}warm'] = S[f'flash{sg}'] * full
    return S


def equation(S, part):
    """const + the sum of coefficient x signal; 'a*b' is the product of two signals."""
    x = part['const']
    for name, c in part['coef'].items():
        a = 1.0
        for q in name.split('*'):
            a = a * S[q]
        x = x + c * a
    return x


def settle(x, top):
    """The equation is too sure of itself on the stormiest days: from `from` on, its logit climbs at `slope` only."""
    return np.where(x > top['from'], top['from'] + top['slope'] * (x - top['from']), x) if top else x


def thunder(S, spec, part='main'):
    return expit(settle(equation(S, spec[part]), spec[part].get('top'))).astype(np.float32)


def flash_fields(shares_of, spec, grid):
    """The UKV's lightning and hail round one hour, pooled over its runs and spread, on a BNG grid. shares_of(kind) gives each
    run's shares on ukv_flash's blocks, newest first, None where a run does not reach. (flash, hail, how many runs)."""
    from . import ukv_flash as UF
    out, n = {}, 0
    for kind in ('flash', 'hail'):
        if not spec['sigmas_km'][kind]:
            out[kind] = {}
            continue
        shares = shares_of(kind)
        got = [a for a in shares if a is not None]
        if kind == 'flash':
            n = len(got)
        out[kind] = {sg: UF.to_grid(UF.spread(shares, sg, spec.get('half_life_h')), grid.x0, grid.y0, grid.dx, grid.shape)
                     for sg in spec['sigmas_km'][kind]} if got else None
    if out['flash'] is None:                                                # lightning is the signal: without it, no UKV at all
        out['hail'] = None
    return out['flash'], out['hail'], n


def lightning_10km(p, lead_h, spec, part='main'):
    """The chance of lightning within 10 km from the chance within the map's own distance: how much rarer the smaller target is,
    measured on the same record (the busier it is, the less so; for `ukv`, whose distance grows with the lead, by the lead)."""
    t = spec[part]['within_10km']
    if 'share' in t:
        return (p * np.interp(lead_h, t['lead_h'], t['share'])).astype(np.float32)
    return np.where(p > 0, np.minimum(expit(t['a'] + t['b'] * logit(p, 1e-6)), p), 0).astype(np.float32)


def any_hail(shares_of, vt, grid):
    """The chance of hail of any size at each place (soft winter hail included), from the UKV's own hail in its runs, checked against
    airport reports. None outside the months it was checked for, or where no UKV run reaches. Not nested under the thunder
    chance: most winter hail comes without a flash. (V5's `p_hail` is hail of 2 cm or more, a summer matter.)"""
    from . import ukv_flash as UF
    t = (combine_spec() or {}).get('any_hail')
    if not t or vt.month not in t['months']:
        return None
    a = UF.spread(shares_of('hail'), t['sigma_km'])
    if a is None:
        return None
    x = t['const'] + t['slope'] * (np.log(t['floor'] + a) - np.log(t['floor']))
    return UF.to_grid(expit(x), grid.x0, grid.y0, grid.dx, grid.shape)


def core_share(p_lowcape):
    """How much of very heavy radar rain (25 mm/h or more) is thundery in air like this: next to none in frontal rain over the
    hills in winter, about half in the most unstable air. Measured on the radar and the lightning network."""
    t = (combine_spec() or {}).get('radar_core')
    return np.interp(np.nan_to_num(p_lowcape), t['index'], t['share']).astype(np.float32) if t else 0.5


HAZARDS = ('p_hail', 'p_hail_sig', 'p_wind_damaging', 'p_downburst', 'p_tornado_env', 'p_heavy_rain', 'p_severe')


def nest_hazards(fields, p_new, p_old, wet=None):
    """What a storm could bring: the new chance of one, times how many bring it in air like this (dangers.py). Heavy rain as on Europe's
    map where the ensembles' share `wet` is known; else V5's own share is kept, and so is all of it in a frame without the ingredients
    (V5 gives large hail to far too many winter showers)."""
    G = DG.of_uk(fields)
    if G:
        fields.update({k: np.clip(p_new * G[k], 0, 1).astype(np.float32) for k in HAZARDS if k in G and k in fields})
        fields['p_severe'] = DG.severe(fields).astype(np.float32)
        if wet is not None:                                                  # the whole Main Run: the storm's own numbers too, as on Europe's map
            fields['p_supercell'] = (p_new * G['p_supercell']).astype(np.float32)
            fields.update({k: np.asarray(G[k], np.float32) for k in ('scp', 'stp')})
            fields['hail_size_max_cm'] = np.where(p_new > 0.05, G['hail_cm'], 0).astype(np.float32)
    rain = wet is not None and 'pw' in fields and 'rh_mid' in fields
    if rain:
        fields['p_heavy_rain'] = DG.heavy_rain(p_new, wet, fields['pw'], fields['rh_mid']).astype(np.float32)
    scale = np.where(p_old > 1e-4, p_new / np.maximum(p_old, 1e-4), 0.0)
    for k in () if G and rain else ('p_heavy_rain',) if G else HAZARDS:
        if k in fields:
            fields[k] = np.clip(np.minimum(np.nan_to_num(fields[k]) * scale, p_new), 0, 1).astype(np.float32)
    return fields


def apply(fields, lead_h, shares_of, grid, part='main', each=None, wet=None, seen=None):
    """NOVA 3 on one frame's fields (BNG grid): replaces the thunder, lightning and hazard probabilities. shares_of: see flash_fields,
    or None without the UKV. each: {model: (its own index, V5's chance from it alone)}, for how far apart the models are; wet: a function
    giving the share of ensemble members with heavy rain, for a chance of a storm; seen: what the strikes before the run make of a chance
    (seen.chance), for its first maps. Returns (fields, how it was made) or, where the low-CAPE index is missing, the fields untouched and None."""
    spec = combine_spec()
    if not ready() or 'p_lowcape' not in fields:
        return fields, None
    flash, hail, n = flash_fields(shares_of, spec, grid) if shares_of else (None, None, 0)
    v5 = fields['p_thunder']
    S = signals(spec, lead_h=lead_h, low=logit(fields['p_lowcape'], 1e-6), v5=v5, cape=fields.get('mu_cape'), flash=flash, hail=hail,
                t500=fields.get('t500'))
    p = thunder(S, spec, part)
    ok = np.where(np.isfinite(v5), p, 0)
    ok, near = seen(ok) if seen else (ok, lightning_10km(ok, lead_h, spec, part))
    fields = nest_hazards(dict(fields), ok, np.nan_to_num(v5), wet(ok) if wet else None)
    fields['p_thunder_uncal'] = v5
    fields['p_thunder'] = ok.astype(np.float32)
    fields['p_lightning'] = near
    if each:                                                                # what the equation says of each model by itself
        own = []
        for a, b in each.values():
            q = thunder(dict(S, low=np.clip(logit(np.nan_to_num(a), 1e-6), LOW_FLOOR, 6) + 5.0, v5=logit(np.nan_to_num(b), 1e-4) + 5.0), spec, part)
            own.append(np.where(np.isfinite(a) & np.isfinite(b), seen(q)[0] if seen else q, np.nan))
        fields['uncertainty'], fields['confidence'] = CH.agreement(own, lead_h)
    if part == 'main':
        from .europe.index import strikes_of_uk
        dens = strikes_of_uk(fields)
        if dens is not None:
            fields['flash_density'] = (CH.within_25km(ok, near) * dens / 3).astype(np.float32)          # strikes for each km2 and hour
    if flash:                                                               # kept for the page, and for the nightly refit
        near, wide = spec['sigmas_km']['flash'][0], spec['sigmas_km']['flash'][-1]
        fields['ukv_flash_share'], fields['ukv_flash_wide'] = flash[near], flash[wide]
    return fields, {'engine': 'TCM NOVA 3', 'ukv_lightning_runs': n}
