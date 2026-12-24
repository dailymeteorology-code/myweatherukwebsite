"""MWUK FROST settings: the two maps, the lead times, the models and their weights, the thresholds."""
from __future__ import annotations

import os
from pathlib import Path

ENGINE = 'mwuk-frost-2.0.0'
HERE = Path(__file__).resolve().parent
STATIC = HERE.parent / 'static'
DATA = Path(os.environ.get('FROST_DATA') or ('D:/MyWeatherUK-data/frost' if Path('D:/').exists() else '/tmp/frost'))

# The maps, each Lambert azimuthal equal-area, row 0 = north, x0 and y_top the centre of the first cell. The UK's is Model Data's
# 2 km grid (the UKV's own), so the site shows it as it is; Europe's is TCM NOVA's box halved to 5 km (its projection is EPSG:3035).
GRIDS = {
    'uk': dict(name='uk', lat0=54.9, lon0=-2.5, nx=1042, ny=970, dx=2000.0, x0=-1158000.0, y_top=902000.0),
    'eu': dict(name='frost_eu', lat0=52.0, lon0=10.0, nx=1020, ny=840, dx=5000.0, x0=-1918500.0, y_top=2287500.0),
}
AIR = 'eu10km'                                     # the air's own maps (fronts, fields aloft): TCM NOVA's 10 km map of Europe
REGIONS = ('uk', 'eu', 'air')
ASSET = {'uk': 'frost-', 'eu': 'frost-eu-', 'air': 'frost-air-'}


def proj(region):
    g = GRIDS[region]
    return f"+proj=laea +lat_0={g['lat0']} +lon_0={g['lon0']} +x_0=0 +y_0=0 +ellps=WGS84 +units=m +no_defs"


CYCLES = (0, 6, 12, 18)
HORIZON_H = 240                                    # ten days
# the output steps: every 3 h for five days, every 6 h to ten (what the ensembles publish)
LEADS = list(range(3, 121, 3)) + list(range(126, HORIZON_H + 1, 6))
KEEP_H = {'uk': 48, 'eu': 24, 'air': 24}           # how many hours of runs the site keeps
# runs published before this (UTC) are made again by the cloud, newest first, while they are still
# kept: move it on when an engine change should redo the runs already on the site
REBUILD_BEFORE = '2026-12-24T17:30:00Z'            # 2.0.0

# Each model: its resolution (for its ground), its weight by lead time as (lead h, weight per RUN or MEMBER) knots, linear between,
# and which of the fitted rain-or-snow rules reads it (frost.physics). A judgement from published scores, not fitted. The UKV's last
# four runs count, a run three hours older 0.87 times as much: together they carry the first two days in Britain and Ireland.
# `spread` is how far (km) a shower may be from where the model has it, at the start and two days ahead. `fade`: over how many km from
# the edge of its own map a model that covers only part of ours comes to count fully.
SOURCES = {
    'ukv':       dict(kind='det', res_km=2.0,  label='Met Office UKV 2 km',        w=[(0, 6.3), (24, 5.4), (54, 2.7), (120, 1.2)], rule='ukv', spread=(6, 30), fade=60),
    'icon_d2':   dict(kind='det', res_km=2.2,  label='DWD ICON-D2 2 km',           w=[(0, 8.0), (24, 7.0), (48, 4.0)], rule='ifs', spread=(6, 30), fade=120),
    'icon_eu':   dict(kind='det', res_km=6.5,  label='DWD ICON-EU 6.5 km',         w=[(0, 4.0), (72, 3.0), (120, 2.0)], rule='ifs', spread=(8, 40), fade=200),
    'mo_global': dict(kind='det', res_km=10.0, label='Met Office Global 10 km',    w=[(0, 3.0), (72, 3.0), (168, 2.0)], rule='ifs', spread=(8, 40)),
    'ifs':       dict(kind='det', res_km=12.0, label='ECMWF IFS 9 km (0.25°)',     w=[(0, 4.0), (240, 3.0)], rule='ifs', spread=(10, 45)),
    'aifs':      dict(kind='det', res_km=25.0, label='ECMWF AIFS (0.25°)',         w=[(0, 2.5), (240, 2.5)], rule='ifs', spread=(0, 0)),
    'gfs':       dict(kind='det', res_km=25.0, label='NOAA GFS (0.25°)',           w=[(0, 2.0), (240, 1.5)], rule='gfs', spread=(10, 45)),
    'ifs_ens':   dict(kind='ens', res_km=18.0, label='ECMWF IFS ENS, 50 members',  w=[(0, 0.25), (240, 0.30)], rule='ifs', spread=(0, 0)),
    'icon_eps':  dict(kind='ens', res_km=20.0, label='DWD ICON-EU-EPS, 40 members', w=[(0, 0.18), (120, 0.18)], rule='ifs', spread=(0, 0), fade=200),
    'aifs_ens':  dict(kind='ens', res_km=28.0, label='ECMWF AIFS ENS, 50 members', w=[(0, 0.18), (240, 0.25)], rule='ifs', spread=(0, 0)),
    'gefs':      dict(kind='ens', res_km=50.0, label='NOAA GEFS, 30 members',      w=[(0, 0.12), (240, 0.18)], rule='gefs', spread=(0, 0)),
}
LAG_PENALTY = 0.75                                 # a run 6 h older than the cycle counts this much
LAGGED = {'ukv': (0, 3, 6, 9)}                     # hours before the cycle: runs that all count
# Runs that stop short (the 06Z and 18Z runs: IFS at 90 h, IFS ENS at 144 h, the Met Office Global at 69 h; ICON-EU's of 03Z...
# at 48 h): the newest run at these hours that reaches further carries the model on from where the short one stops
LONG = {'mo_global': (0, 12), 'ifs': (0, 12), 'ifs_ens': (0, 12)}
# One run of a model cannot say how sure it is of rain or snow where it is near freezing. The rule gives that as a chance; each run is
# therefore reckoned as several, from the one that turns to snow most readily to the last to do so, and an ensemble's members share
# the same spread out between them (frost.physics.voices).
COPIES = {'uk': 5, 'eu': 3}

# what counts
CHANCE_CM = 0.2                                    # snow falling in a period: at least this much
LYING_CM = 1.0                                     # a covering
RISK_RULES = [                                     # (level, [(cm settling in 24 h, chance at least), ...]): any one holds
    (4, [(10.0, 0.30), (5.0, 0.70)]),              # severe
    (3, [(5.0, 0.30), (2.0, 0.65)]),               # high
    (2, [(1.0, 0.30), (2.0, 0.15)]),               # moderate
    (1, [(0.2, 0.25)]),                            # low
]
RISK_NAMES = ['None', 'Low', 'Moderate', 'High', 'Severe']
DAY_THRESHOLDS = (0.2, 1.0, 5.0, 10.0)             # each day's chance of at least this much (cm)

# frame encodings (Model Data's format: one byte a cell, 255 no data)
CM = dict(lo=0, hi=150, scale='sqrt')
ENC = {
    'snow_chance':   dict(lo=0, hi=100),                 # % chance of snow falling in the period
    'snow_risk':     dict(lo=0, hi=254),                 # 0-4: the byte is the level
    'snow_24h':      dict(lo=0, hi=100, scale='sqrt'),   # cm settling in the 24 h to this time
    'snow_expected': CM,                                 # cm settling since the run began
    'snow_period':   dict(lo=0, hi=60, scale='sqrt'),    # cm falling in the period
    'snow_lying':    dict(lo=0, hi=400, scale='sqrt'),   # cm on the ground at this time
    'lying_chance':  dict(lo=0, hi=100),                 # % chance of at least 1 cm on the ground
    'new_chance':    dict(lo=0, hi=100),                 # % chance that 1 cm or more settles in 24 h
    'agree':         dict(lo=0, hi=100),                 # how far the runs agree on that
    'kind':          dict(lo=0, hi=254),                 # 0 dry, 1 rain, 2 sleet, 3 snow, 4 freezing rain
    'snow_share':    dict(lo=0, hi=100),                 # % of what falls that is snow
    'ice_chance':    dict(lo=0, hi=100),                 # % chance of freezing rain in the period
    'wet':           dict(lo=0, hi=100, scale='sqrt'),   # mm of rain or melted snow in the period
    't2':            dict(lo=-40, hi=45),                # C at the real ground
    'wet_bulb':      dict(lo=-40, hi=35),                # C
    'ground_t':      dict(lo=-25, hi=35),                # C, the top of the soil
    'snow_line':     dict(lo=0, hi=4000),                # m above the sea: rain below, snow above
    'wind':          dict(lo=0, hi=45),                  # m/s at 10 m, the period's mean
    'drift':         dict(lo=0, hi=100),                 # % chance that lying snow is blown about
    'fluff':         dict(lo=0, hi=1.524),               # cm of falling snow a millimetre of water makes: 0.7 wet and heavy, 1.4 powdery
    'usual_snow':    dict(lo=0, hi=100),                 # % of days at this time of year with snow falling here
}
