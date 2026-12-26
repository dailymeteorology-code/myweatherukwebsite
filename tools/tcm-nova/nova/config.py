"""TCM NOVA configuration: grids, schedules, model registry and the baseline weight table.

Everything a run needs to know that is not data lives here, so changing a schedule,
a horizon or a weight never means editing pipeline code.
"""
from __future__ import annotations

import os
from pathlib import Path

ENGINE_VERSION = 'nova-1.0.0'
HYPER_ENGINE_VERSION = 'nova-hyper-4.0.1'      # Hyper-Short 4 (hyper/engine4.py, 23 Dec 2026): whole showers, the rim of the radar, the storm chance as the Main Run means it; .1 (25 Dec): a storm's dangers by the air within 25 miles
ANALYSIS_VERSION = 'nova-obsan-3.0.0'

# Calibration era. Curves and NOVA-AI fitted on runs of the OLD engines must never be
# applied to the new ones: everything learned is stamped with CAL_ERA, only runs whose
# engine_version starts with CAL_ENGINES[product] are learned from, and live pairs from
# before CAL_SINCE are ignored. Until enough new-era days exist (calibrate.MIN_DAYS), the
# forecasts go out uncalibrated -- which the manifests say.
CAL_ERA = 'nova3-lightning'               # 22 Dec 2026: NOVA 3's equation (nova3.py), fitted to lightning; before it 'v5-lightning', curves on V5's probability
CAL_SINCE = '2026-12-23'                  # the first day whose Main Runs are NOVA 3's
CAL_ENGINES = {'main': 'nova-v5', 'hyper': 'nova-hyper-4', 'hindcast': 'nova-v5'}

ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parents[1]
# Everything bulky (runs, terrain, DEM tiles) lives on the external drive: C: is nearly full.
_EXT = Path('D:/TCM-NOVA')
DATA = Path(os.environ.get('NOVA_DATA', _EXT / 'data' if _EXT.parent.exists() else REPO / 'server' / 'data' / 'tcm-nova'))
CACHE = Path(os.environ.get('NOVA_CACHE', _EXT / 'cache' if _EXT.parent.exists() else ROOT / '.cache'))

TZ = 'Europe/London'

# ── grids ────────────────────────────────────────────────────────────────────
# British National Grid (EPSG:27700): metres, so grid spacing is a real 2 000 m /
# 1 500 m and cell edges are identical from cycle to cycle. Domain covers Great
# Britain AND Ireland (x from -230 km reaches Dunmore Head, -180 km) incl. Scilly, Shetland
# and the surrounding sea (cells over sea are kept: storms form there too). Grid names are
# unchanged so URLs stay stable; the terrain version records the extent.
# Europe (europe/, 22 Dec 2026) is on the EU's own equal-area map, EPSG:3035, at 10 km -- as fine as
# the finest model that covers most of it. Since 24 Dec 2026 it reaches from the middle of the Atlantic
# to the Urals and from Svalbard to the Sahel (wide10km): the first map (eu10km: Iceland to the Caucasus,
# Cyprus to the North Cape) is its columns 170 to 679, rows 220 to 639. The snow model still uses eu10km.
# Since 26 Dec 2026 it holds every place whose lightning the site shows, 46 W to 62 E and 13 to 75 N
# (storm10km): the central Atlantic had strikes on the map but no risk, for wide10km ends on a slant, at 28 W on
# 28 N. That map is its columns 240 to 919, rows 24 to 693, cell for cell (and every fourth cell is one of its fourth
# cells: nightly/days.py); more than 100 km from the box it stays empty (europe/areas.py).
GRIDS = {
    'gb2km':   {'crs': 'EPSG:27700', 'x0': -230000.0, 'y0': 0.0, 'dx': 2000.0, 'nx': 465, 'ny': 625},
    'gb1p5km': {'crs': 'EPSG:27700', 'x0': -230000.0, 'y0': 0.0, 'dx': 1500.0, 'nx': 620, 'ny': 834},
    'eu10km':  {'crs': 'EPSG:3035', 'x0': 2400000.0, 'y0': 1300000.0, 'dx': 10000.0, 'nx': 510, 'ny': 420},
    'wide10km': {'crs': 'EPSG:3035', 'x0': 700000.0, 'y0': -900000.0, 'dx': 10000.0, 'nx': 680, 'ny': 670},
    'storm10km': {'crs': 'EPSG:3035', 'x0': -1700000.0, 'y0': -1140000.0, 'dx': 10000.0, 'nx': 1172, 'ny': 756},
}
EUROPE_GRID = 'storm10km'

# ── products ─────────────────────────────────────────────────────────────────
MAIN = {
    'product': 'main',
    'name': 'TCM Main Run',
    'grid': 'gb2km',
    'cycles_local': ['03:00', '09:00', '15:00', '21:00'],      # Europe/London wall clock
    'horizon_h': int(os.environ.get('NOVA_MAIN_HORIZON_H', 96)),       # 4 days
    'step_h': 3,
    'method': 'deterministic multi-model blend + deterministic downscaling (no AI/ML)',
}
HYPER = {
    'product': 'hyper',
    'name': 'TCM Hyper-Short',
    'grid': 'gb1p5km',
    'every_minutes': 15,                      # a run for every radar picture (route_ci.py)
    'horizon_h': 24,
    'step_min': 15,
    'max_obs_age_min': 45,
    'min_radar_coverage': 0.6,
}

# ── pressure levels used for every vertically resolved diagnostic (hPa) ─────
LEVELS = [1000, 975, 950, 925, 900, 850, 800, 750, 700, 650, 600, 550, 500, 450, 400, 350, 300, 250, 200]

# ── model registry ──────────────────────────────────────────────────────────
# aws: where the data actually comes from. None = not published on AWS, so the
# source is ineligible (the user's rule: AWS only, never Open-Meteo) and its weight
# is renormalised away. family: models from one centre share errors and are capped.
MODELS = {
    'ukv':        dict(label='UKV deterministic',               family='metoffice', kind='det', res_km=2.0,  aws='met-office-atmospheric-model-data/uk-deterministic-2km', max_lead_h=120, profile=True),
    'mogreps_uk': dict(label='MOGREPS-UK ensemble',             family='metoffice', kind='ens', res_km=2.2,  aws=None, max_lead_h=126),
    'mo_global':  dict(label='Met Office Global deterministic', family='metoffice', kind='det', res_km=10.0, aws='met-office-atmospheric-model-data/global-deterministic-10km', max_lead_h=168, profile=True),
    'mogreps_g':  dict(label='MOGREPS-G ensemble',              family='metoffice', kind='ens', res_km=20.0, aws=None, max_lead_h=198),
    'ifs':        dict(label='ECMWF IFS HRES',                  family='ecmwf',     kind='det', res_km=9.0,  aws='ecmwf-forecasts/ifs/0p25/oper', max_lead_h=144, profile=True),
    'ifs_ens':    dict(label='ECMWF IFS ENS',                   family='ecmwf',     kind='ens', res_km=9.0,  aws='ecmwf-forecasts/ifs/0p25/enfo', max_lead_h=360, members=50),
    'aifs':       dict(label='ECMWF AIFS Single',               family='ecmwf',     kind='det', res_km=28.0, aws='ecmwf-forecasts/aifs-single/0p25/oper', max_lead_h=360, profile=True, ai=True),
    'aifs_ens':   dict(label='ECMWF AIFS ENS',                  family='ecmwf',     kind='ens', res_km=31.0, aws='ecmwf-forecasts/aifs-ens/0p25/enfo', max_lead_h=360, members=50, ai=True),
    'icon_eu':    dict(label='DWD ICON-EU deterministic',       family='dwd',       kind='det', res_km=6.5,  aws='opendata.dwd.de/weather/nwp/v1/m/icon-eu', max_lead_h=120, profile=True),
    'icon_d2':    dict(label='DWD ICON-D2 (convection-permitting)', family='dwd',     kind='det', res_km=2.2,  aws='opendata.dwd.de/weather/nwp/v1/m/icon-d2', max_lead_h=48, profile=True),
    'icon_eps':   dict(label='DWD ICON-EU-EPS (EU nest)',       family='dwd',       kind='ens', res_km=13.2, aws='opendata.dwd.de/weather/nwp/v1/m/icon-eu-eps', max_lead_h=120, members=40),
    'gfs':        dict(label='NOAA GFS deterministic',          family='noaa',      kind='det', res_km=13.0, aws='noaa-gfs-bdp-pds', max_lead_h=384, profile=True),
    'gefs':       dict(label='NOAA GEFS ensemble',              family='noaa',      kind='ens', res_km=25.0, aws='noaa-gefs-pds/pgrb2ap5', max_lead_h=384, members=30),
    'arpege':     dict(label='Météo-France ARPEGE',             family='mf',        kind='det', res_km=10.0, aws=None, max_lead_h=102),
    'pearp':      dict(label='Météo-France PEARP',              family='mf',        kind='ens', res_km=10.0, aws=None, max_lead_h=108),
}

# Baseline weights, % per lead window, exactly as supplied (provisional, expert-set,
# NOT accuracy claims). Rows sum to 100 per window before eligibility renormalisation.
WINDOWS = [(0, 6), (6, 24), (24, 72), (72, 120)]
BASELINE = {
    'ukv':        [20, 16, 4, 1],
    'mogreps_uk': [14, 12, 6, 4],
    'mo_global':  [2, 3, 6, 8],
    'mogreps_g':  [3, 4, 7, 9],
    'ifs':        [9, 10, 10, 9],
    'ifs_ens':    [14, 16, 18, 20],
    'aifs':       [1, 2, 3, 4],
    'aifs_ens':   [3, 5, 7, 8],
    'icon_eu':    [3, 4, 5, 6],
    'icon_d2':    [12, 10, 5, 0],      # added Oct 2026 (2.2 km, convection-permitting; to T+48 only),
                                       # its share taken from ICON-EU (which it nests in) and the non-AWS MOGREPS-UK/Meteo-France
    'icon_eps':   [7, 8, 7, 8],
    'gfs':        [2, 2, 5, 5],
    'gefs':       [5, 4, 8, 9],
    'arpege':     [2, 2, 5, 4],
    'pearp':      [3, 2, 4, 5],
}

# Initial-development family caps (fraction of the renormalised blend). Not a
# substitute for verification: they only stop one centre dominating while the
# skill record is too short to say whether its systems add independent information.
FAMILY_CAP = {'metoffice': 0.55, 'ecmwf': 0.55, 'noaa': 0.30, 'dwd': 0.30, 'mf': 0.30}

# Dynamic (skill-based) weighting: weight = baseline^(1-a) * skill^a, a = n/(n+N0).
SKILL_SHRINK_N0 = 20          # verified cycles before skill carries half the say
SKILL_MIN_SAMPLES = 3

# Hazard-specific emphasis on top of the lead-window weights (multipliers, renormalised).
HAZARD_EMPHASIS = {
    'initiation':  {'icon_eu': 1.1, 'ukv': 1.4, 'ifs_ens': 1.1, 'gefs': 0.8, 'aifs': 0.6, 'aifs_ens': 0.7},
    'precip':      {'ukv': 1.5, 'mo_global': 0.9, 'aifs': 0.7, 'aifs_ens': 0.7},
    'lightning':   {'ukv': 1.6, 'icon_eu': 1.3},        # explicit lightning (UKV) and LPI (ICON-EU)
    'hail':        {'ukv': 1.4, 'aifs': 0.5, 'aifs_ens': 0.5},
    'wind':        {'ukv': 1.2, 'ifs': 1.1},
    'supercell':   {'ifs': 1.1, 'ifs_ens': 1.2, 'aifs': 0.6},
    'environment': {},
}

UA = {'User-Agent': 'MyWeatherUK-TCM-NOVA/1.0 (+dailymeteorology)'}
