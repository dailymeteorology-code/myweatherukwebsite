"""What a storm could bring where it grows: of the storms in air like this, how many bring large hail, damaging gusts, a downburst,
a rotating updraught or a tornado. One set of equations for all of TCM NOVA (the UK run, Hyper-Short and Europe): each danger is
the chance of a storm times its share here.

Until December 2026 the UK run and Hyper-Short took these shares from V5, which gave hail of 2 cm to a third and more of the
showers of a cold December day. Large hail needs a strong updraught: weak instability cannot hold such stones up however strong
the wind shear, so its share now goes to nothing below about 100 J/kg. It needs moist air as well: polar air that freezes some
hundred metres up holds too little water for large stones, however unstable it is (POLAR, 25 December 2026: 466 J/kg off western
Scotland with the freezing level at 940 m had been given 2 cm hail in one storm of five). The shares follow published European studies (docs/EUROPE.md
names them); hail of any size is fitted to airport reports (europe/europe_index.json `hazards`). They are NOT fitted to reports of
large hail or damaging gusts: no open record of those covers Europe.

E, what each cell's air is like: mu_cape, ml_cape, dcape [J/kg], shear_01, shear_06 [m/s], srh_01, srh_03 [m2/s2], lapse_75 [K/km],
fzl, lcl_z [m above ground], u10, v10 and um, vm (the wind some 1.5 km up) and w700 [m/s]; wmaxshear and cape_03 if known. In place of the
winds and w700, `gust` [m/s], the gust a storm would bring, where it was worked out before.
"""
from __future__ import annotations

import numpy as np

SHARES = ('p_hail', 'p_hail_sig', 'p_wind_damaging', 'p_downburst', 'p_supercell', 'p_tornado_env')
POLAR = (800, 2200, 0.1)                                  # the freezing level [m] at and below which only this share of the large hail is left, and that from which all of it is


def sig(x):
    return 1 / (1 + np.exp(-np.clip(x, -30, 30)))


def ramp(x, a, b):
    t = np.clip((np.nan_to_num(x) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def given_storm(E):
    """The share of storms that bring each danger in such air (`SHARES`, 0-1), and `gust` [m/s], `hail_cm`, `scp`, `stp`."""
    n = {k: np.nan_to_num(v) for k, v in E.items()}
    cape, lapse, o = np.clip(n['mu_cape'], 0, None), n['lapse_75'], {}
    shear = np.clip(n['shear_06'], 0, None)
    wms = np.sqrt(np.clip(n['wmaxshear'], 0, None) if 'wmaxshear' in n else np.sqrt(2 * cape) * shear)     # updraught times shear
    warm = np.clip(n['fzl'] - 3200, 0, None) / 1000                                      # a high freezing level melts hail on its way down
    water = POLAR[2] + (1 - POLAR[2]) * ramp(n['fzl'], *POLAR[:2])                       # a very low one goes with air too dry to grow it large
    o['p_hail'] = sig(-6.7 + 0.18 * wms + 0.5 * (lapse - 6.5) - 0.9 * warm) * ramp(cape, 100, 1000) * water
    o['p_hail_sig'] = np.minimum(sig(-9.8 + 0.19 * wms + 0.5 * (lapse - 6.5) - 0.9 * warm) * ramp(cape, 400, 1800) * water, o['p_hail'])
    # gusts: the rain-cooled air coming down (DCAPE) with the wind it brings from higher up
    if 'gust' in n:
        o['gust'] = n['gust']
    else:
        down = 0.4 * np.sqrt(2 * np.clip(n['dcape'], 0, None))
        mean = np.hypot(0.5 * (n['u10'] + n['um']), 0.5 * (n['v10'] + n['vm']))
        o['gust'] = np.sqrt(down ** 2 + mean ** 2 + 0.25 * np.clip(n['w700'], 0, None) ** 2)
    o['p_wind_damaging'] = sig(-9.6 + 0.30 * o['gust'])
    o['p_downburst'] = ramp(n['dcape'], 400, 1200) * (0.35 + 0.65 * ramp(n['lcl_z'], 700, 2000)) * 0.6
    scp = np.clip(cape / 1000, 0, 4) * np.clip(n['srh_03'], 0, None) / 100 * np.clip((shear - 8) / 12, 0, 1.6)
    o['scp'] = np.clip(scp, 0, 20)
    stp = np.clip(n['ml_cape'] / 1500, 0, 3) * np.clip((2000 - n['lcl_z']) / 1000, 0, 1) * np.clip(n['srh_01'], 0, None) / 100 * np.clip(shear / 20, 0, 1.5)
    o['stp'] = np.clip(np.where(shear < 10, 0, stp), 0, 10)
    o['p_supercell'] = ramp(o['scp'], 0.3, 4) * 0.8
    # small, brief tornadoes also come from weak storms under turning, cloudy, windy skies: low cloud base, strong wind shear near the ground
    low = ramp(n['cape_03'], 5, 60) if 'cape_03' in n else ramp(n['ml_cape'], 25, 250)
    cool = ramp(n['shear_01'], 8, 18) * ramp(1200 - n['lcl_z'], 0, 700) * low
    o['p_tornado_env'] = np.clip(ramp(o['stp'], 0.15, 1.5) + 0.35 * cool, 0, 1) * 0.5
    # the largest stone the updraught could hold up, less what melts on the way down
    d0 = (0.5 * np.sqrt(2 * cape) / 9.0) ** 1.25 * (0.6 + 0.4 * ramp(shear, 10, 25))
    melt = 0.12 * np.clip(0.8 * n['fzl'] / 1000, 0, None) ** 1.6
    o['hail_cm'] = np.clip(d0 - melt * np.exp(-d0 / 3), 0, None) * (0.6 + 0.4 * ramp(lapse, 5.5, 7.5))
    return o


def any_hail(E, spec):
    """The share that brings hail of any size, soft winter hail included, at the place itself (spec: europe_index.json `hazards`)."""
    k = (spec or {}).get('any_hail')
    if k:
        return sig(k['c'] + sum(k['w'][n] * np.nan_to_num(E[n]) for n in k['w']))
    return np.clip(ramp(-E['t500'], 18, 32) * 0.35 * ramp(3200 - E['fzl'], 0, 2200), 0, 1)


def heavy_rain(p, wet, pw, rh_mid):
    """The chance of 10 mm or more in three hours: the share of ensemble members that bring it (`wet`; a map this coarse smears the heart of a
    shower out, so theirs is raised a little where storms are likely before it is counted), or the chance of a storm in air moist enough to
    rain hard, whichever is more."""
    return np.clip(np.maximum(np.nan_to_num(wet), p * ramp(pw, 28, 45) * ramp(rh_mid, 45, 75) * 0.6), 0, 1)


def severe(o):
    """The chance of at least one of the dangers, large hail, damaging gusts or (three in ten of its environment) a tornado."""
    return 1 - (1 - o['p_hail']) * (1 - o['p_wind_damaging']) * (1 - 0.3 * o['p_tornado_env'])


# the same ingredients under the names the UK products store them by
UK = {'mu_cape': 'mu_cape', 'ml_cape': 'ml_cape', 'dcape': 'dcape', 'shear_01': 'shear_0_1km', 'shear_06': 'shear_0_6km', 'srh_01': 'srh_0_1km', 'srh_03': 'srh_0_3km',
      'lapse_75': 'lapse_700_500', 'fzl': 'freezing_level', 'lcl_z': 'ml_lcl_z', 'u10': 'u10', 'v10': 'v10'}
STEER = ('steer_u', 'steer_v')                            # the mean wind between 850 and 500 hPa, some 3 km up
# and under those Europe's runs do
EUROPE = {'mu_cape': 'mu_cape', 'ml_cape': 'ml_cape', 'dcape': 'dcape', 'shear_01': 'shear_0_1km', 'shear_06': 'shear_0_6km', 'srh_01': 'srh_0_1km', 'srh_03': 'srh_0_3km',
          'lapse_75': 'lapse_700_500', 'fzl': 'freezing_height', 'lcl_z': 'cloud_base_height', 'wmaxshear': 'wmaxshear', 'cape_03': 'cape_0_3km', 'gust': 'storm_gust'}


def of_uk(fields):
    """given_storm() from the fields of a UK frame; None where one of the ingredients is not among them."""
    if any(b not in fields for b in (*UK.values(), *STEER)):
        return None
    E = {a: fields[b] for a, b in UK.items()}
    u, v = (np.nan_to_num(fields[k]) for k in STEER)
    E.update(um=0.8 * u, vm=0.8 * v, w700=np.hypot(u, v))                                # the wind at 850 hPa is some four fifths of it
    return given_storm(E)


def of_europe(fields):
    """given_storm() from the fields of a frame of Europe's; None where one of the ingredients is not among them."""
    return None if any(b not in fields for b in EUROPE.values()) else given_storm({a: fields[b] for a, b in EUROPE.items()})
