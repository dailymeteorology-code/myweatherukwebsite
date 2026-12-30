"""Every model the viewer shows, straight from the providers' AWS open-data buckets.

    Met Office UKV 2 km          s3://met-office-atmospheric-model-data/uk-deterministic-2km
    Met Office Global 10 km      s3://met-office-atmospheric-model-data/global-deterministic-10km
    ECMWF IFS 0.25 deg           s3://ecmwf-forecasts (ifs/0p25/oper)
    ECMWF AIFS 0.25 deg          s3://ecmwf-forecasts (aifs-single/0p25/oper)
    NOAA GFS 0.25 deg            s3://noaa-gfs-bdp-pds

No Open-Meteo, no third-party API. ECMWF's AWS copy throttles some objects to tens of
seconds per request, so ECMWF files are read from ECMWF's own Google Cloud copy of the same
open-data release first, with the AWS copy as the fallback.

Coarse models are put on the 2 km display grid with a clamped cubic (smooth, no overshoot);
UKV IS the display grid and is never resampled.
"""
from __future__ import annotations

import concurrent.futures as cf
import io
import os
import re
import threading
import time
import urllib.request
import weakref
from datetime import datetime, timedelta, timezone

import numpy as np

from .common import DATA, NC_LOCK, NX, NY, X0, DX, RUN_WINDOW_H, _replace, recent_runs, regular_frac, smooth_sample

from nova.io_aws import decode_grib, ecmwf_index, exists, fetch_ranges, get, open_nc   # noqa: E402
from nova.io_aws import _codes as _GRIB_LOCK                                           # noqa: E402  (ecCodes: one thread at a time)

MPH = 2.236936


class _HttpFile(io.RawIOBase):
    """A read-only file over HTTP byte ranges, kept in whole blocks, so h5py can read one level of
    a Met Office pressure-level file without the rest. Those files hold every level of the model
    (MO Global's 158-210 MB a step); a level is ~4 MB of 128x128 chunks. Finding them walks the
    chunk index, ~50 small reads scattered through the file one after another: those go over one
    kept-open connection in small blocks; the level's data, found, comes in a few large pieces at
    once (prefetch)."""
    BLOCK = 1 << 16

    def __init__(self, url):
        import urllib.parse
        u = urllib.parse.urlsplit(url)
        self.url, self.host, self.path = url, u.netloc, u.path + (f'?{u.query}' if u.query else '')
        self.pos, self.blocks, self.conn = 0, {}, None
        self.size = int(self._request('HEAD')[1]['Content-Length'])

    def _request(self, method, rng=None):
        import http.client
        import time
        for i in range(4):
            try:
                if self.conn is None:
                    self.conn = http.client.HTTPSConnection(self.host, timeout=60)
                h = {'User-Agent': 'MyWeatherUK-modeldata/1.0'}
                if rng:
                    h['Range'] = f'bytes={rng[0]}-{rng[1]}'
                self.conn.request(method, self.path, headers=h)
                r = self.conn.getresponse()
                data = r.read()
                if r.status not in (200, 206):
                    raise OSError(f'HTTP {r.status}')
                return data, r.headers
            except Exception:
                if self.conn is not None:
                    self.conn.close()
                self.conn = None
                if i == 3:
                    raise
                time.sleep(0.5 * (i + 1))

    def close(self):
        if self.conn is not None:
            self.conn.close()
            self.conn = None
        super().close()

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, off, whence=0):
        self.pos = off if whence == 0 else self.pos + off if whence == 1 else self.size + off
        return self.pos

    def _block(self, i):
        if i not in self.blocks:
            self.blocks[i] = self._request('GET', (i * self.BLOCK, min(self.size, (i + 1) * self.BLOCK) - 1))[0]
        return self.blocks[i]

    def prefetch(self, spans):
        """The blocks under [(offset, length)], fetched in pieces of up to 2 MB, in parallel."""
        want = sorted({b for off, n in spans for b in range(off // self.BLOCK, (off + n - 1) // self.BLOCK + 1)} - set(self.blocks))
        runs = []
        for b in want:
            if runs and b == runs[-1][1] + 1 and runs[-1][1] - runs[-1][0] < 31:
                runs[-1][1] = b
            else:
                runs.append([b, b])

        def one(r):
            a, z = r
            blob = get(self.url, (a * self.BLOCK, min(self.size, (z + 1) * self.BLOCK) - 1))
            return {b: blob[(b - a) * self.BLOCK:(b - a + 1) * self.BLOCK] for b in range(a, z + 1)}
        with cf.ThreadPoolExecutor(8) as ex:
            for d in ex.map(one, runs):
                self.blocks.update(d)

    def readinto(self, buf):
        n = min(len(buf), self.size - self.pos)
        if n <= 0:
            return 0
        out = bytearray()
        while len(out) < n:
            p = self.pos + len(out)
            i = p // self.BLOCK
            out += self._block(i)[p - i * self.BLOCK:p - i * self.BLOCK + n - len(out)]
        buf[:n] = out
        self.pos += n
        return n


# ── variables: one definition shared by every model ─────────────────────────
VARIABLES = {
    # precipitation
    'precip_rate':  dict(label='Precipitation rate', unit='mm/h', group='Precipitation', lo=0, hi=100, scale='sqrt'),
    'precip_1h':    dict(label='Precipitation (past hour)', unit='mm', group='Precipitation', lo=0, hi=100, scale='sqrt'),
    'precip_total': dict(label='Total precipitation', unit='mm', group='Precipitation', lo=0, hi=400, scale='sqrt'),
    # the amount since the run's previous step (1 h to T+54, 3 h beyond): exact per-step amounts for
    # the Location page, where differencing the byte-quantised running total would be too coarse
    'precip_step':  dict(label='Precipitation since the previous step', unit='mm', group='Precipitation', lo=0, hi=150, scale='sqrt'),
    'rain_rate':    dict(label='Rain rate', unit='mm/h', group='Precipitation', lo=0, hi=100, scale='sqrt'),
    'conv_rain':    dict(label='Convective rain rate', unit='mm/h', group='Precipitation', lo=0, hi=100, scale='sqrt'),
    'refc':         dict(label='Simulated radar (composite)', unit='dBZ', group='Precipitation', lo=-10, hi=75),
    'hail_rate':    dict(label='Hail fall rate', unit='mm/h', group='Precipitation', lo=0, hi=50, scale='sqrt'),
    # snow & ice
    'snow_rate':    dict(label='Snowfall rate (water equiv.)', unit='mm/h', group='Snow & ice', lo=0, hi=30, scale='sqrt'),
    'snow_1h':      dict(label='Snowfall (past hour, water equiv.)', unit='mm', group='Snow & ice', lo=0, hi=30, scale='sqrt'),
    'snow_total':   dict(label='Total snowfall (water equiv.)', unit='mm', group='Snow & ice', lo=0, hi=200, scale='sqrt'),
    'snow_step':    dict(label='Snowfall since the previous step (water equiv.)', unit='mm', group='Snow & ice', lo=0, hi=60, scale='sqrt'),
    'snow_swe':     dict(label='Lying snow (water equiv.)', unit='mm', group='Snow & ice', lo=0, hi=500, scale='sqrt'),
    'snow_depth':   dict(label='Snow depth', unit='cm', group='Snow & ice', lo=0, hi=300, scale='sqrt'),
    'frz':          dict(label='Freezing level', unit='m', group='Snow & ice', lo=0, hi=5000),
    'wbfz':         dict(label='Wet-bulb freezing level', unit='m', group='Snow & ice', lo=0, hi=5000),
    # temperature
    't2':           dict(label='Temperature (2 m)', unit='°C', group='Temperature', lo=-35, hi=45),
    't2max':        dict(label='Max temperature (past hour)', unit='°C', group='Temperature', lo=-35, hi=45),
    't2min':        dict(label='Min temperature (past hour)', unit='°C', group='Temperature', lo=-35, hi=45),
    'td2':          dict(label='Dew point (2 m)', unit='°C', group='Temperature', lo=-35, hi=35),
    'rh2':          dict(label='Relative humidity (2 m)', unit='%', group='Temperature', lo=0, hi=100),
    'tskin':        dict(label='Ground / sea surface temperature', unit='°C', group='Temperature', lo=-35, hi=50),
    'feels':        dict(label='Feels-like temperature', unit='°C', group='Temperature', lo=-45, hi=45),
    # wind & pressure
    'wind10':       dict(label='Wind speed (10 m)', unit='mph', group='Wind & pressure', lo=0, hi=150),
    'gust10':       dict(label='Wind gusts', unit='mph', group='Wind & pressure', lo=0, hi=150),
    'gust_max':     dict(label='Max gust (past hour)', unit='mph', group='Wind & pressure', lo=0, hi=150),
    # the strongest gust at each point from the start of the run to the step on screen (mdata/job.py)
    'gust_peak':    dict(label='Max gust so far (this run)', unit='mph', group='Wind & pressure', lo=0, hi=150),
    'wind100':      dict(label='Wind speed (100 m)', unit='mph', group='Wind & pressure', lo=0, hi=150),
    'mslp':         dict(label='Mean sea-level pressure', unit='hPa', group='Wind & pressure', lo=930, hi=1060),
    # cloud & visibility
    'tcc':          dict(label='Total cloud', unit='%', group='Cloud & visibility', lo=0, hi=100),
    'lcc':          dict(label='Low cloud', unit='%', group='Cloud & visibility', lo=0, hi=100),
    'mcc':          dict(label='Medium cloud', unit='%', group='Cloud & visibility', lo=0, hi=100),
    'hcc':          dict(label='High cloud', unit='%', group='Cloud & visibility', lo=0, hi=100),
    'cloud_1000ft': dict(label='Cloud below 1000 ft', unit='%', group='Cloud & visibility', lo=0, hi=100),
    'cloud_base':   dict(label='Cloud base height', unit='m', group='Cloud & visibility', lo=0, hi=5000, scale='sqrt'),
    'vis':          dict(label='Visibility', unit='km', group='Cloud & visibility', lo=0, hi=60, scale='sqrt'),
    'fog':          dict(label='Fog areas', unit='%', group='Cloud & visibility', lo=0, hi=100),
    # made from the two above (mdata/derived.py fog_visibility): the visibility, in the fog areas only
    'fog_vis':      dict(label='Visibility in fog', unit='m', group='Cloud & visibility', lo=0, hi=5000, scale='sqrt'),
    # convection
    'cape_mu':      dict(label='CAPE (most unstable)', unit='J/kg', group='Convection', lo=0, hi=5000, scale='sqrt'),
    'cape_sb':      dict(label='CAPE (surface)', unit='J/kg', group='Convection', lo=0, hi=5000, scale='sqrt'),
    'cape_ml':      dict(label='CAPE (mixed layer)', unit='J/kg', group='Convection', lo=0, hi=5000, scale='sqrt'),
    'cin_sb':       dict(label='CIN (surface)', unit='J/kg', group='Convection', lo=-800, hi=0),
    'cin_mu':       dict(label='CIN (most unstable)', unit='J/kg', group='Convection', lo=-800, hi=0),
    'li':           dict(label='Lifted index', unit='K', group='Convection', lo=-12, hi=15),
    'srh3':         dict(label='Storm-relative helicity 0-3 km', unit='m²/s²', group='Convection', lo=-100, hi=700),
    'shear6':       dict(label='Wind shear 0-5.5 km', unit='kt', group='Convection', lo=0, hi=120),
    'lightning':    dict(label='Lightning (past hour)', unit='flashes/km²', group='Convection', lo=0, hi=5, scale='sqrt'),
    'pw':           dict(label='Precipitable water', unit='mm', group='Convection', lo=0, hi=60),
    # upper air
    'wbpt850':      dict(label='Wet-bulb potential temperature 850 hPa', unit='°C', group='Upper air', lo=-10, hi=26),
    't850':         dict(label='Temperature 850 hPa', unit='°C', group='Upper air', lo=-35, hi=30),
    't500':         dict(label='Temperature 500 hPa', unit='°C', group='Upper air', lo=-55, hi=0),
    'z500':         dict(label='500 hPa height', unit='dam', group='Upper air', lo=470, hi=600),
    'rh700':        dict(label='Relative humidity 700 hPa', unit='%', group='Upper air', lo=0, hi=100),
    'wind850':      dict(label='Wind 850 hPa', unit='mph', group='Upper air', lo=0, hi=200),
    'wind500':      dict(label='Wind 500 hPa', unit='mph', group='Upper air', lo=0, hi=250),
    'wind250':      dict(label='Jet stream (250 hPa wind)', unit='mph', group='Upper air', lo=0, hi=280),
    'trop_p':       dict(label='Tropopause pressure', unit='hPa', group='Upper air', lo=80, hi=500),
    # radiation & surface
    'sw_down':      dict(label='Solar radiation (downward)', unit='W/m²', group='Radiation & surface', lo=0, hi=1100),
    'lw_down':      dict(label='Longwave radiation (downward)', unit='W/m²', group='Radiation & surface', lo=150, hi=480),
    # the Met Office UV flux is close to the UV-B band: about 0.3 W/m² at a clear October noon, ~1.5 in summer
    'uv_down':      dict(label='UV radiation (downward)', unit='W/m²', group='Radiation & surface', lo=0, hi=3, scale='sqrt'),
    'shf':          dict(label='Sensible heat flux', unit='W/m²', group='Radiation & surface', lo=-200, hi=600),
    # wind direction (drawn as arrows over any layer), wind chill and the weather type (symbols)
    'wdir10':       dict(label='Wind direction (10 m)', unit='°', group='Wind & pressure', lo=0, hi=360),
    'windchill':    dict(label='Wind chill', unit='°C', group='Temperature', lo=-45, hi=35),
    'wx':           dict(label='Weather type', unit='', group='Cloud & visibility', lo=0, hi=254),
    # sea state (ECMWF WAM, NOAA GFS-Wave)
    'swh':          dict(label='Wave height (significant)', unit='m', group='Sea & waves', lo=0, hi=20, scale='sqrt'),
    'mwp':          dict(label='Wave period (mean)', unit='s', group='Sea & waves', lo=0, hi=25),
    'pp1d':         dict(label='Wave period (peak)', unit='s', group='Sea & waves', lo=0, hi=30),
    'mwd':          dict(label='Wave direction', unit='°', group='Sea & waves', lo=0, hi=360),
    # added 26 Oct 2026: every further field each model publishes that makes a useful map
    'rain_1h':      dict(label='Rain (past hour)', unit='mm', group='Precipitation', lo=0, hi=100, scale='sqrt'),
    'hail_1h':      dict(label='Hail (past hour)', unit='mm', group='Precipitation', lo=0, hi=50, scale='sqrt'),
    'conv_total':   dict(label='Convective precipitation (total)', unit='mm', group='Precipitation', lo=0, hi=300, scale='sqrt'),
    # 0 none, 1 rain, 3 freezing rain, 5 snow, 6 wet snow, 7 rain and snow, 8 ice pellets, 12 freezing drizzle (ECMWF's codes)
    'ptype':        dict(label='Precipitation type', unit='mm/h', group='Precipitation', lo=0, hi=254),   # derived.typed_rate's bytes
    # TCM FROST's layers (tools/tcm-frost; its runs are mirrored, never made here)
    'snow_risk':     dict(label='Snow risk', unit='', group='Snow & ice', lo=0, hi=254),
    'snow_chance':   dict(label='Chance of snow', unit='%', group='Snow & ice', lo=0, hi=100),
    'snow_expected': dict(label='Snow expected', unit='cm', group='Snow & ice', lo=0, hi=150, scale='sqrt'),
    'snow_24h':      dict(label='Snow in the last 24 h', unit='cm', group='Snow & ice', lo=0, hi=100, scale='sqrt'),
    'frozen_pct':   dict(label='Share of precipitation falling frozen', unit='%', group='Snow & ice', lo=0, hi=100),
    # the new snow that settles, at its deepest since the run began (mdata/lying.py; all that falls at 10:1 until 30 Dec 2026)
    'snow_acc':     dict(label='New snow that settles', unit='cm', group='Snow & ice', lo=0, hi=200, scale='sqrt'),
    # added 13 Nov 2026 with AIFS's and the GEFS mean's further fields
    'snow_cover':   dict(label='Snow cover', unit='%', group='Snow & ice', lo=0, hi=100),
    'soil_t':       dict(label='Soil temperature (top layer)', unit='°C', group='Radiation & surface', lo=-30, hi=50),
    'soil_m':       dict(label='Soil moisture (top layer)', unit='%', group='Radiation & surface', lo=0, hi=100),
    't2max3':       dict(label='Max temperature (past 3 h)', unit='°C', group='Temperature', lo=-35, hi=45),
    't2min3':       dict(label='Min temperature (past 3 h)', unit='°C', group='Temperature', lo=-35, hi=45),
    't925':         dict(label='Temperature 925 hPa', unit='°C', group='Upper air', lo=-35, hi=35),
    't700':         dict(label='Temperature 700 hPa', unit='°C', group='Upper air', lo=-45, hi=20),
    'rh850':        dict(label='Relative humidity 850 hPa', unit='%', group='Upper air', lo=0, hi=100),
    'z850':         dict(label='850 hPa height', unit='dam', group='Upper air', lo=100, hi=170),
    'thick':        dict(label='1000-500 hPa thickness', unit='dam', group='Upper air', lo=480, hi=590),
    'wind925':      dict(label='Wind 925 hPa', unit='mph', group='Upper air', lo=0, hi=180),
    'wind700':      dict(label='Wind 700 hPa', unit='mph', group='Upper air', lo=0, hi=200),
    'wind300':      dict(label='Wind 300 hPa', unit='mph', group='Upper air', lo=0, hi=280),
    'w700':         dict(label='Vertical motion 700 hPa (negative = rising)', unit='Pa/s', group='Upper air', lo=-4, hi=4),
    'vort500':      dict(label='Relative vorticity 500 hPa', unit='10⁻⁵/s', group='Upper air', lo=-40, hi=60),
    'trop_t':       dict(label='Tropopause temperature', unit='°C', group='Upper air', lo=-85, hi=-30),
    'kindex':       dict(label='K-index (thunderstorm potential)', unit='°C', group='Convection', lo=-20, hi=50),
    'cin_ml':       dict(label='CIN (mixed layer)', unit='J/kg', group='Convection', lo=-800, hi=0),
    'hpbl':         dict(label='Boundary layer height', unit='m', group='Convection', lo=0, hi=4000, scale='sqrt'),
    'conv_cloud':   dict(label='Convective cloud', unit='%', group='Cloud & visibility', lo=0, hi=100),
    'sw_direct':    dict(label='Direct sunshine (radiation)', unit='W/m²', group='Radiation & surface', lo=0, hi=1100),
    'lhf':          dict(label='Latent heat flux (evaporation)', unit='W/m²', group='Radiation & surface', lo=-100, hi=600),
    'olr':          dict(label='Outgoing longwave (satellite-like cloud tops)', unit='W/m²', group='Radiation & surface', lo=80, hi=340),
    # added 15 Nov 2026 with DWD ICON-EU: every further field it publishes that makes a map
    'sp':           dict(label='Surface pressure', unit='hPa', group='Wind & pressure', lo=600, hi=1060),
    'q2':           dict(label='Specific humidity (2 m)', unit='g/kg', group='Temperature', lo=0, hi=25),
    't2max6':       dict(label='Max temperature (past 6 h)', unit='°C', group='Temperature', lo=-35, hi=45),
    't2min6':       dict(label='Min temperature (past 6 h)', unit='°C', group='Temperature', lo=-35, hi=45),
    'cape_con':     dict(label='CAPE (convection scheme)', unit='J/kg', group='Convection', lo=0, hi=5000, scale='sqrt'),
    'lpi':          dict(label='Lightning potential index', unit='J/kg', group='Convection', lo=0, hi=150, scale='sqrt'),
    'conv_base':    dict(label='Shower cloud base (above ground)', unit='m', group='Convection', lo=0, hi=5000, scale='sqrt'),
    'conv_top':     dict(label='Shower cloud tops (above sea level)', unit='m', group='Convection', lo=0, hi=15000),
    'thermal_top':  dict(label='Thermal tops (dry convection, above sea level)', unit='m', group='Convection', lo=0, hi=4000),
    'snow_line':    dict(label='Snow line (snowfall limit, above sea level)', unit='m', group='Snow & ice', lo=0, hi=4000),
    'cloud_water':  dict(label='Cloud water (whole column)', unit='kg/m²', group='Cloud & visibility', lo=0, hi=3, scale='sqrt'),
    'cloud_ice':    dict(label='Cloud ice (whole column)', unit='kg/m²', group='Cloud & visibility', lo=0, hi=1.5, scale='sqrt'),
    'col_rain':     dict(label='Rain in the air (whole column)', unit='kg/m²', group='Precipitation', lo=0, hi=5, scale='sqrt'),
    'col_snow':     dict(label='Snow in the air (whole column)', unit='kg/m²', group='Snow & ice', lo=0, hi=5, scale='sqrt'),
    'sim_ir':       dict(label='Simulated satellite: infrared (10.8 µm)', unit='°C', group='Cloud & visibility', lo=-90, hi=40),
    'sim_wv':       dict(label='Simulated satellite: water vapour (6.2 µm)', unit='°C', group='Cloud & visibility', lo=-80, hi=-5),
    'sw_diffuse':   dict(label='Diffuse solar radiation', unit='W/m²', group='Radiation & surface', lo=0, hi=700),
    'lw_net':       dict(label='Net longwave radiation (negative: heat lost)', unit='W/m²', group='Radiation & surface', lo=-250, hi=100),
    'albedo':       dict(label='Surface albedo (share of sunlight reflected)', unit='%', group='Radiation & surface', lo=0, hi=100),
    'runoff_total': dict(label='Water running off (since the run began)', unit='mm', group='Precipitation', lo=0, hi=300, scale='sqrt'),
    'soil_t18':     dict(label='Soil temperature (18 cm down)', unit='°C', group='Radiation & surface', lo=-30, hi=50),
    'soil_t54':     dict(label='Soil temperature (54 cm down)', unit='°C', group='Radiation & surface', lo=-30, hi=50),
    'soil_t162':    dict(label='Soil temperature (1.6 m down)', unit='°C', group='Radiation & surface', lo=-30, hi=50),
    'soil_m27':     dict(label='Soil moisture (9-27 cm)', unit='%', group='Radiation & surface', lo=0, hi=100),
    'soil_m28':     dict(label='Soil moisture (7-28 cm)', unit='%', group='Radiation & surface', lo=0, hi=100),   # ECMWF's second layer (29 Dec 2026)
    'soil_m81':     dict(label='Soil moisture (27-81 cm)', unit='%', group='Radiation & surface', lo=0, hi=100),
    'orog':         dict(label="Model's ground height", unit='m', group='Radiation & surface', lo=-450, hi=4500),
    't300':         dict(label='Temperature 300 hPa', unit='°C', group='Upper air', lo=-70, hi=-10),
    'rh925':        dict(label='Relative humidity 925 hPa', unit='%', group='Upper air', lo=0, hi=100),
    'rh500':        dict(label='Relative humidity 500 hPa', unit='%', group='Upper air', lo=0, hi=100),
    'wind200':      dict(label='Wind 200 hPa', unit='mph', group='Upper air', lo=0, hi=280),
    'w500':         dict(label='Vertical motion 500 hPa (negative = rising)', unit='Pa/s', group='Upper air', lo=-4, hi=4),
    'cloud850':     dict(label='Cloud at 850 hPa (about 1.5 km)', unit='%', group='Cloud & visibility', lo=0, hi=100),
    'cloud700':     dict(label='Cloud at 700 hPa (about 3 km)', unit='%', group='Cloud & visibility', lo=0, hi=100),
    'cloud500':     dict(label='Cloud at 500 hPa (about 5.5 km)', unit='%', group='Cloud & visibility', lo=0, hi=100),
    'cloud300':     dict(label='Cloud at 300 hPa (about 9 km)', unit='%', group='Cloud & visibility', lo=0, hi=100),
    # the snow risk as a conditions index, 0 none .. 5 very high (mdata/derived.py snow_conditions)
    'snow_cond':    dict(label='Snow risk (conditions index)', unit='', group='Snow & ice', lo=0, hi=254),
    # air quality (NOAA GEFS-Aerosols)
    'aod':          dict(label='Aerosol optical depth (all, 550 nm)', unit='', group='Air quality', lo=0, hi=4, scale='sqrt'),
    'dust_aod':     dict(label='Saharan dust (optical depth)', unit='', group='Air quality', lo=0, hi=4, scale='sqrt'),
    'pm25':         dict(label='PM2.5 (fine particles)', unit='µg/m³', group='Air quality', lo=0, hi=400, scale='sqrt'),
    'pm10':         dict(label='PM10 (coarse particles)', unit='µg/m³', group='Air quality', lo=0, hi=600, scale='sqrt'),
    # the new models' own fields (15 Nov 2026: GDPS, ARPEGE, AROME, HARMONIE)
    'rain_total':   dict(label='Total rain', unit='mm', group='Precipitation', lo=0, hi=400, scale='sqrt'),
    'frzr_total':   dict(label='Total freezing rain', unit='mm', group='Snow & ice', lo=0, hi=60, scale='sqrt'),
    'icep_total':   dict(label='Total ice pellets', unit='mm', group='Snow & ice', lo=0, hi=60, scale='sqrt'),
    'tt':           dict(label='Total totals index', unit='°C', group='Convection', lo=0, hi=75),
    'showalter':    dict(label='Showalter index', unit='°C', group='Convection', lo=-15, hi=25),
    'uv_index':     dict(label='UV index', unit='', group='Radiation & surface', lo=0, hi=16),
}

# accumulated-from-T+0 quantities and how they are built
ACCUM = {'precip_total', 'snow_total'}
STEP_VARS = {'precip_step', 'snow_step'}       # an amount over whatever span the step covers (1 or 3 h)


def _utc(s):
    return datetime.fromisoformat(s.replace('Z', '+00:00')).astimezone(timezone.utc)


def _feels(t, td, w_mph):
    """The Met Office's feels-like (IMPROVER): wind chill up to 10 C, Steadman's apparent temperature from 20 C,
    a straight blend between (9 Dec 2026; it was wind chill to 10 C and the bare air temperature from there to
    26 C, a jump of several degrees at 10 C). The same is in src/lib/ukvLocation.js feelsLike."""
    v = w_mph * 1.609344
    wc = 13.12 + 0.6215 * t - 11.37 * np.power(np.maximum(v, 4.8), 0.16) + 0.3965 * t * np.power(np.maximum(v, 4.8), 0.16)
    e = 6.105 * np.exp(17.27 * td / (237.7 + td))
    at = t + 0.33 * e - 0.70 * (v / 3.6) - 4.0
    w = np.clip((t - 10.0) / 10.0, 0.0, 1.0)
    return (1.0 - w) * np.minimum(wc, t) + w * at


def _windchill(t, w_mph):
    """Wind chill (JAG/TI, as the Met Office and NWS): 10 m wind in km/h, defined for T <= 10 C
    and wind above 4.8 km/h; elsewhere it is the air temperature."""
    v = w_mph * 1.609344
    p = np.power(np.maximum(v, 4.8), 0.16)
    wc = 13.12 + 0.6215 * t - 11.37 * p + 0.3965 * t * p
    return np.where((t <= 10) & (v > 4.8), np.minimum(wc, t), t)


def _wdir(u, v):
    """Meteorological direction (degrees the wind blows FROM) of earth-relative u, v."""
    with np.errstate(invalid='ignore'):
        return np.mod(np.degrees(np.arctan2(-u, -v)), 360.0)


_LAND = None


def _sea_only(a):
    """A wave field over the sea only. The smooth resampling of a 0.25-degree wave grid carries
    sea values up to a grid cell inland, so the display grid's land (Natural Earth) is blanked."""
    global _LAND
    if _LAND is None:
        from .common import STATIC
        try:
            _LAND = np.load(STATIC / 'land_mask.npy')
        except Exception:
            _LAND = np.zeros((NY, NX), bool)
    return np.where(_LAND, np.nan, a).astype(np.float32)


def _dewpoint(t, rh):
    """Dew point (C) from temperature (C) and relative humidity (%), Magnus."""
    g = np.log(np.clip(rh, 1, 100) / 100.0) + 17.625 * t / (243.04 + t)
    return 243.04 * g / (17.625 - g)


def _rh_from_q(t, q, p_hpa):
    """Relative humidity (%) from temperature (C) and specific humidity (kg/kg) at a pressure level."""
    e = q * p_hpa / (0.622 + 0.378 * q)
    return np.clip(100.0 * e / (6.112 * np.exp(17.67 * t / (t + 243.5))), 0, 100)


def _rh_ecmwf(t, q, p_hpa):
    """Relative humidity (%) as ECMWF gives it: against water above 0 C, against ice below -23 C, and between the two in between (IFS
    documentation, part IV). The IFS's own r at 500 hPa comes out of its t and q to 1.6; against water alone it reads 11 too low there."""
    liquid = np.clip((t + 23.0) / 23.0, 0, 1) ** 2
    es = liquid * 6.1121 * np.exp(17.502 * t / (t + 240.97)) + (1 - liquid) * 6.1121 * np.exp(22.587 * t / (t + 273.86))
    return np.clip(100.0 * q * p_hpa / (0.62198 + 0.37802 * q) / es, 0, 100)


def _kindex(t850, t700, t500, rh850, rh700):
    """K-index (C): (T850 - T500) + Td850 - (T700 - Td700), from temperatures (C) and humidities (%)."""
    return (t850 - t500) + _dewpoint(t850, rh850) - (t700 - _dewpoint(t700, rh700))


def _pct(a):
    """A fraction or a percentage, as a percentage."""
    return a * 100.0 if np.nanmax(a) <= 1.6 else a


# ── thermodynamics for what a model does not give itself (AIFS, the GEFS mean): the freezing
#    levels, the wet-bulb potential temperature, the lifted index and CAPE, from its pressure levels ──
def _es(t):
    """Saturation vapour pressure over water (hPa) at t (C): Bolton (1980)."""
    return 6.112 * np.exp(17.67 * t / (t + 243.5))


def _q_from_rh(t, rh, p_hpa):
    """Specific humidity (kg/kg) from temperature (C) and relative humidity (%) at a pressure."""
    e = np.clip(rh, 0, 100) / 100.0 * _es(t)
    return 0.622 * e / (p_hpa - 0.378 * e)


def _wet_bulb_rh(t, rh):
    """Wet-bulb temperature (C) from temperature (C) and relative humidity (%): Stull (2011)."""
    rh = np.clip(rh, 1, 100)
    return (t * np.arctan(0.151977 * np.sqrt(rh + 8.313659)) + np.arctan(t + rh) - np.arctan(rh - 1.676331)
            + 0.00391838 * rh ** 1.5 * np.arctan(0.023101 * rh) - 4.686035)


def _theta_e(tk, q, p_hpa):
    """Equivalent potential temperature (K): Bolton (1980) eq. 43, the condensation temperature by eq. 21."""
    q = np.clip(q, 1e-7, 0.05)
    e = np.maximum(q * p_hpa / (0.622 + 0.378 * q), 1e-4)
    r = q / (1 - q)
    tl = 2840.0 / (3.5 * np.log(tk) - np.log(e) - 4.805) + 55.0
    return tk * (1000.0 / p_hpa) ** (0.2854 * (1 - 0.28 * r)) * np.exp((3.376 / tl - 0.00254) * 1000.0 * r * (1 + 0.81 * r))


def _theta_w(te):
    """Wet-bulb potential temperature (C): where saturated air of this equivalent potential
    temperature (K) is at 1000 hPa, its temperature there."""
    return (_saturated_t(te, 1000.0) - 273.15).astype(np.float32)


_TSAT = np.arange(170.0, 335.0, 0.05)
_SAT = {}


def _saturated_t(te, p_hpa):
    """The temperature (K) of saturated air at p (a level) with equivalent potential temperature te:
    from a table of the saturated air's te against its temperature (it rises with it), made once a level."""
    tab = _SAT.get(p_hpa)
    if tab is None:
        es = _es(_TSAT - 273.15)
        tab = _SAT[p_hpa] = _theta_e(_TSAT, 0.622 * es / (p_hpa - 0.378 * es), float(p_hpa))
    return np.interp(te, tab, _TSAT)


def _parcel_t(th, te, p_hpa):
    """A lifted parcel's temperature (K) at a level: its dry adiabat (potential temperature th) below
    where it saturates, its moist adiabat (te) above, which is whichever of the two is warmer."""
    return np.maximum(th * (p_hpa / 1000.0) ** 0.2854, _saturated_t(te, p_hpa))


def _lifted_index(t2, td2, sp_hpa, t500):
    """Lifted index (K): the 500 hPa air less a surface parcel lifted to it (negative = unstable)."""
    q = _q_from_rh(t2, 100.0 * _es(td2) / _es(t2), sp_hpa)
    tk = t2 + 273.15
    return (t500 + 273.15) - _parcel_t(tk * (1000.0 / sp_hpa) ** 0.2854, _theta_e(tk, q, sp_hpa), 500.0)


def _cape_mu(levels, T, Q, sp_hpa, t2, td2):
    """Most-unstable CAPE (J/kg) from pressure levels. The parcel: the air of highest equivalent
    potential temperature of the surface and the levels up to 700 hPa above the ground. Lifted
    (dry adiabat to its condensation level, moist above), its virtual buoyancy against the levels'
    air is summed over the layers above it, the positive part only. T: level -> K, Q: level ->
    kg/kg (none above the levels given: dry)."""
    g, rd = 9.80665, 287.04
    tk = t2 + 273.15
    q0 = _q_from_rh(t2, 100.0 * _es(td2) / _es(t2), sp_hpa)
    p0, th, te, t0 = sp_hpa.astype(np.float64), tk * (1000.0 / sp_hpa) ** 0.2854, _theta_e(tk, q0, sp_hpa), tk
    for p in (1000, 925, 850, 700):
        if p not in Q:
            continue
        tep = _theta_e(T[p], Q[p], float(p))
        better = (p < sp_hpa - 5) & (tep > te)
        p0, te, q0, t0 = np.where(better, p, p0), np.where(better, tep, te), np.where(better, Q[p], q0), np.where(better, T[p], t0)
        th = np.where(better, T[p] * (1000.0 / p) ** 0.2854, th)
    cape = np.zeros(np.shape(sp_hpa), np.float64)
    lp, lb = p0.copy(), np.zeros_like(cape)
    ltv = t0 * (1 + 0.61 * q0)                       # the parcel starts as the air it is
    for p in levels:
        above = p < lp - 1
        tp = _parcel_t(th, te, float(p))
        es = _es(tp - 273.15)
        qp = np.minimum(q0, 0.622 * es / (p - 0.378 * es))
        tve = T[p] * (1 + 0.61 * Q.get(p, 0.0))
        b = (tp * (1 + 0.61 * qp) - tve) / tve
        dz = rd / g * 0.5 * (ltv + tve) * np.log(np.maximum(lp, p + 1e-3) / p)
        cape += np.where(above, g * np.maximum(0.5 * (lb + b), 0) * dz, 0.0)
        lp, lb, ltv = np.where(above, p, lp), np.where(above, b, lb), np.where(above, tve, ltv)
    return cape.astype(np.float32)


def _crossing(ts, zs):
    """The height (m above sea level) where a profile first falls through 0 C going up: ts, zs from
    the lowest level up (C, m); 0 where it is at or below freezing already at the lowest level."""
    out = np.where(ts[0] <= 0, 0.0, np.nan)
    done = ts[0] <= 0
    for k in range(len(ts) - 1):
        cross = ~done & (ts[k] > 0) & (ts[k + 1] <= 0)
        z = zs[k] + (zs[k + 1] - zs[k]) * ts[k] / np.maximum(ts[k] - ts[k + 1], 1e-6)
        out = np.where(cross, np.maximum(z, 0.0), out)
        done |= cross
    return out.astype(np.float32)


def _coriolis():
    """The Coriolis parameter (1/s) of every display cell."""
    from .common import lonlat
    return 2 * 7.2921e-5 * np.sin(np.radians(lonlat()[1]))


# ── Met Office (UKV, Global) ────────────────────────────────────────────────
MO_BUCKET = 'https://met-office-atmospheric-model-data.s3.eu-west-2.amazonaws.com'


def _s3_list(prefix, delimiter=None, start_after=None):
    out_k, out_p, token = [], [], None
    while True:
        q = f'{MO_BUCKET}/?list-type=2&prefix={prefix}'
        if delimiter:
            q += f'&delimiter={delimiter}'
        if start_after:
            q += f'&start-after={start_after}'
        if token:
            q += '&continuation-token=' + urllib.request.quote(token, safe='')
        txt = get(q, tries=3, timeout=60).decode()
        out_k += re.findall(r'<Key>([^<]+)</Key>', txt)
        out_p += re.findall(r'<Prefix>([^<]+)</Prefix>', txt)[1:] if delimiter else []
        m = re.search(r'<NextContinuationToken>([^<]+)</NextContinuationToken>', txt)
        if not m:
            return out_k, out_p
        token = m.group(1)


class MetOffice:
    model = ''
    files = {}
    pl_files = {}

    def runs(self, n=None):
        """Every run from the newest published back RUN_WINDOW_H hours (or the newest n)."""
        start = (datetime.now(timezone.utc) - timedelta(days=2)).strftime('%Y%m%d')
        _, pre = _s3_list(f'{self.model}/', '/', f'{self.model}/{start}')
        runs = sorted({_utc(p.split('/')[1]) for p in pre if re.match(r'.*/\d{8}T\d{4}Z/$', p)}, reverse=True)
        out = []
        for r in runs:
            if out and (len(out) >= n if n is not None else (out[0][0] - r).total_seconds() > RUN_WINDOW_H * 3600):
                break
            steps = self.steps(r)
            if steps:
                out.append((r, steps))
        # UKV reaches T+120 only from 03Z and 15Z: once those fall out of the newest n, keep the
        # newest of them listed anyway (marked `kept`), so the Location page always has days 3-5
        self.kept_runs = set()
        if self.id == 'ukv' and not any(max(s) >= 120 for _, s in out):
            listed = {r for r, _ in out}
            for r in runs:
                if r in listed or r.hour % 12 != 3:
                    continue
                steps = self.steps(r)
                if steps and max(steps) >= 120:
                    out.append((r, steps))
                    self.kept_runs.add(r)
                    break
        return out

    def steps(self, run):
        _, pre = _s3_list(f'{self.model}/{run:%Y%m%dT%H%MZ}/', '-')
        hrs = sorted({round((_utc(p.rsplit('/', 1)[1].rstrip('-')) - run).total_seconds() / 3600) for p in pre})
        return [h for h in hrs if h >= 0]

    def url(self, run, h, name):
        vt = run + timedelta(hours=h)
        return f'{MO_BUCKET}/{self.model}/{run:%Y%m%dT%H%MZ}/{vt:%Y%m%dT%H%MZ}-PT{h:04d}H00M-{name}.nc'

    def _read(self, run, h, name, level=None):
        a, units, geo = self._load(run, h, name, level)
        return self._to_display(a, geo), units

    def _levels(self, run, h, name, levels):
        """Some levels of a multi-level file, on the display grid: ([arrays], units). Only those
        levels' chunks are fetched (h5py finds them, they come in parallel, h5py decodes them)."""
        import h5py
        f = _HttpFile(self.url(run, h, name))
        with NC_LOCK:
            hf = h5py.File(f, 'r')
            ds = next(v for k, v in hf.items() if isinstance(v, h5py.Dataset) and v.ndim == 3 and k != 'flag')
            levs = np.asarray(hf['pressure' if 'pressure' in hf else 'height'][:], float)
            ks = [int(np.argmin(np.abs(levs - lv))) for lv in levels]
            cz, cy, cx = ds.chunks
            spans = []
            for k in ks:
                for j in range(0, ds.shape[1], cy):
                    for i in range(0, ds.shape[2], cx):
                        c = ds.id.get_chunk_info_by_coord((k - k % cz, j, i))
                        spans.append((c.byte_offset, c.size))
        f.prefetch(spans)
        with NC_LOCK:
            arrs = [np.asarray(ds[k], np.float32) for k in ks]
            units = ds.attrs.get('units', b'')
            units = units.decode() if isinstance(units, bytes) else str(units)
            if 'projection_x_coordinate' in hf:
                x, y = hf['projection_x_coordinate'][:], hf['projection_y_coordinate'][:]
                geo = ('laea', float(x[0]), float(x[1] - x[0]), float(y[0]), float(y[1] - y[0]), len(x), len(y))
            else:
                geo = ('ll', np.asarray(hf['latitude'][:], float), np.asarray(hf['longitude'][:], float))
            hf.close()
        f.close()
        return [self._to_display(a, geo) for a in arrs], units

    def _load(self, run, h, name, level=None):
        """The field on the model's own grid: (array, units, geometry)."""
        blob = get(self.url(run, h, name), tries=3, timeout=120)
        with NC_LOCK:
            ds = open_nc(blob)
            var = next(v for v in ds.variables.values() if v.ndim >= 2 and 'bnds' not in v.name)
            units = getattr(var, 'units', '')
            a = np.ma.filled(var[:].astype(np.float32), np.nan)
            if a.ndim == 3:
                levs = None
                for c in ('pressure', 'height'):
                    if c in ds.variables:
                        levs = np.asarray(ds.variables[c][:], float)
                k = int(np.argmin(np.abs(levs - level))) if levs is not None else 0
                a = a[k]
            geo = self._geo(ds)
            ds.close()
        return a, units, geo

    def _geo(self, ds):
        if 'projection_x_coordinate' in ds.variables:
            x = ds.variables['projection_x_coordinate'][:]
            y = ds.variables['projection_y_coordinate'][:]
            return ('laea', float(x[0]), float(x[1] - x[0]), float(y[0]), float(y[1] - y[0]), len(x), len(y))
        return ('ll', np.asarray(ds.variables['latitude'][:], float), np.asarray(ds.variables['longitude'][:], float))

    def _to_display(self, a, geo):
        if geo[0] == 'laea':
            _, x0, dx, y0, dy, nx, ny = geo
            if (nx, ny) == (NX, NY) and abs(x0 - X0) < 1 and abs(dx - DX) < 1:
                return (a[::-1] if dy > 0 else a).astype(np.float32)        # the UKV grid IS the display grid
            raise ValueError('unexpected UKV grid')
        _, lats, lons = geo
        key = (lats.size, lons.size, float(lats[0]), float(lons[0]))
        if getattr(self, '_ix_key', None) != key:
            self._ix = regular_frac(lats, lons)
            self._ix_key = key
        return smooth_sample(a, self._ix)              # coarse model: smooth, not blocks

    def field(self, run, h, var, prev_h):
        """-> float32 (NY, NX) in display units, plus the raw accumulation for running totals."""
        F = self.files
        if var in ('precip_total', 'precip_1h', 'snow_total', 'snow_1h', 'precip_step', 'snow_step'):
            stem = 'precipitation_accumulation' if var.startswith('precip') else 'snowfall_accumulation'
            if h == 0:
                return np.zeros((NY, NX), np.float32), 0
            # hourly accumulations to T+54, 3-hourly beyond (where only every third hour is published), and the Global's
            # 6-hourly from T+144 on (left out until 28 Dec 2026: its totals ended a day before the run did);
            # returns (mm, hours covered) so job.py can chain them into a running total
            if stem == 'snowfall_accumulation' and self.id == 'mo_global':
                # the Global publishes no snowfall amounts: the precipitation amount times the share
                # falling as snow at the step (its snowfall rate over its precipitation rate)
                amt, hours = self.field(run, h, var.replace('snow', 'precip'), prev_h)
                sr, _ = self._read(run, h, F['snow_rate'])
                pr, _ = self._read(run, h, F['precip_rate'])
                with np.errstate(invalid='ignore', divide='ignore'):
                    frac = np.where(pr > 1e-7, np.clip(sr / np.maximum(pr, 1e-9), 0, 1), 0)
                return (amt * frac).astype(np.float32), hours
            for hours in ((1,) if var.endswith('_1h') else (6,) if h > 144 else (1, 3)):
                try:
                    a, units = self._read(run, h, f'{stem}-PT{hours:02d}H')
                    return a * (1000.0 if units == 'm' else 1.0), hours
                except Exception:
                    continue
            raise FileNotFoundError(stem)
        if var == 'feels':
            t, _ = self._read(run, h, F['t2'])
            td, _ = self._read(run, h, F['td2'])
            w, _ = self._read(run, h, F['wind10'])
            return _feels(t - 273.15, td - 273.15, w * MPH)
        if var == 'windchill':
            t, _ = self._read(run, h, F['t2'])
            w, _ = self._read(run, h, F['wind10'])
            return _windchill(t - 273.15, w * MPH)
        if var == 'wdir10':
            # direction cannot be interpolated across north (359 -> 1): go through the wind's
            # components on the model grid, interpolate those, and take the direction after
            s, _, geo = self._load(run, h, F['wind10'])
            d, _, _ = self._load(run, h, 'wind_direction_at_10m')
            r = np.radians(d)
            return _wdir(self._to_display(-s * np.sin(r), geo), self._to_display(-s * np.cos(r), geo))
        if var == 'thick':
            (z5, z1), _ = self._levels(run, h, 'geopotential_height_on_pressure_levels', (50000.0, 100000.0))
            return (z5 - z1) / 10.0
        if var == 'kindex':
            (t8, t7, t5), _ = self._levels(run, h, 'temperature_on_pressure_levels', (85000.0, 70000.0, 50000.0))
            (r8, r7), _ = self._levels(run, h, 'relative_humidity_on_pressure_levels', (85000.0, 70000.0))
            return _kindex(t8 - 273.15, t7 - 273.15, t5 - 273.15, _pct(r8), _pct(r7))
        if var in self.pl_files:
            name, level = self.pl_files[var]
            (a,), units = self._levels(run, h, name, (level,))
            if units == 'K' or (var == 'wbpt850' and np.nanmean(a) > 150):
                return a - 273.15
            if name.startswith('geopotential'):
                return a / 10.0
            if name.startswith('relative_humidity'):
                return _pct(a)
            if name.startswith('wind_speed'):
                return a * MPH
            if name.startswith('wind_vertical'):
                return a * -8.86                   # m/s upward -> Pa/s (rising negative), at about 0.9 kg/m3
            return a
        a, units = self._read(run, h, F[var])
        if units == 'K':
            return a - 273.15
        if var in ('precip_rate', 'rain_rate', 'snow_rate', 'conv_rain', 'hail_rate'):
            return a * (3.6e6 if units == 'm s-1' else 3600.0)
        if units == 'Pa':
            return a / 100.0
        if var in ('wind10', 'gust10', 'gust_max'):
            return a * MPH
        if var in ('tcc', 'lcc', 'mcc', 'hcc', 'cloud_1000ft', 'fog', 'rh2', 'conv_cloud'):
            return a * 100.0 if np.nanmax(a) <= 1.6 else a
        if var == 'vis':
            return a / 1000.0
        if var == 'lightning':
            return a * 1e6
        if var == 'snow_swe':                      # metres of water, read as mm until 30 Dec 2026: next to nothing ever lay
            return a * (1000.0 if units == 'm' else 1.0)
        if var in ('cin_sb', 'cin_mu', 'cin_ml'):
            return -np.abs(a)
        return a


# pressure-level fields both Met Office models publish: (file name, level in Pa)
MO_PL = {
    't925': ('temperature_on_pressure_levels', 92500.0), 't850': ('temperature_on_pressure_levels', 85000.0),
    't700': ('temperature_on_pressure_levels', 70000.0), 't500': ('temperature_on_pressure_levels', 50000.0),
    'z850': ('geopotential_height_on_pressure_levels', 85000.0), 'z500': ('geopotential_height_on_pressure_levels', 50000.0),
    'rh850': ('relative_humidity_on_pressure_levels', 85000.0), 'rh700': ('relative_humidity_on_pressure_levels', 70000.0),
    'wind925': ('wind_speed_on_pressure_levels', 92500.0), 'wind850': ('wind_speed_on_pressure_levels', 85000.0),
    'wind700': ('wind_speed_on_pressure_levels', 70000.0), 'wind500': ('wind_speed_on_pressure_levels', 50000.0),
    'wind300': ('wind_speed_on_pressure_levels', 30000.0), 'wind250': ('wind_speed_on_pressure_levels', 25000.0),
    'wbpt850': ('wet_bulb_potential_temperature_on_pressure_levels', 85000.0),
}
MO_UPPER = ['t925', 't850', 't700', 't500', 'z850', 'z500', 'thick', 'rh850', 'rh700', 'wind925', 'wind850', 'wind700',
            'wind500', 'wind300', 'wind250', 'wbpt850', 'kindex']


class UKV(MetOffice):
    id, label, res_km, model = 'ukv', 'Met Office UKV', 2.0, 'uk-deterministic-2km'
    files = {
        'precip_rate': 'precipitation_rate', 'rain_rate': 'rainfall_rate', 'snow_rate': 'snowfall_rate',
        'hail_rate': 'hail_fall_rate', 't2': 'temperature_at_screen_level',
        't2max': 'temperature_at_screen_level_max-PT01H', 't2min': 'temperature_at_screen_level_min-PT01H',
        'td2': 'temperature_of_dew_point_at_screen_level', 'rh2': 'relative_humidity_at_screen_level',
        'tskin': 'temperature_at_surface', 'wind10': 'wind_speed_at_10m', 'gust10': 'wind_gust_at_10m',
        'gust_max': 'wind_gust_at_10m_max-PT01H', 'mslp': 'pressure_at_mean_sea_level',
        'tcc': 'cloud_amount_of_total_cloud', 'lcc': 'cloud_amount_of_low_cloud', 'mcc': 'cloud_amount_of_medium_cloud',
        'hcc': 'cloud_amount_of_high_cloud', 'cloud_1000ft': 'cloud_amount_below_1000ft_ASL',
        'cloud_base': 'height_AGL_at_cloud_base_where_cloud_cover_2p5_oktas', 'vis': 'visibility_at_screen_level',
        'fog': 'fog_fraction_at_screen_level', 'cape_mu': 'CAPE_most_unstable_below_500hPa', 'cape_sb': 'CAPE_surface',
        'lightning': 'lightning_flash_accumulation-PT01H', 'frz': 'height_AGL_at_freezing_level',
        'wbfz': 'height_AGL_at_wet_bulb_freezing_level', 'snow_swe': 'snow_depth_water_equivalent',
        'sw_down': 'radiation_flux_in_shortwave_total_downward_at_surface',
        'lw_down': 'radiation_flux_in_longwave_downward_at_surface', 'uv_down': 'radiation_flux_in_uv_downward_at_surface',
        'shf': 'sensible_heat_flux_at_surface', 'rain_1h': 'rainfall_accumulation-PT01H', 'hail_1h': 'hail_fall_accumulation-PT01H',
        'sw_direct': 'radiation_flux_in_shortwave_direct_downward_at_surface',
    }
    pl_files = dict(MO_PL, wind100=('wind_speed_on_height_levels', 100.0))
    variables = list(files) + ['precip_1h', 'precip_total', 'snow_1h', 'snow_total', 'snow_acc', 'snow_depth', 'feels', 'windchill', 'wdir10', 'wx',
                               'fog_vis', 'gust_peak', 'wind100', 'ptype'] + MO_UPPER


class MOGlobal(MetOffice):
    id, label, res_km, model = 'mo_global', 'Met Office Global', 10.0, 'global-deterministic-10km'
    files = {
        'precip_rate': 'precipitation_rate', 'rain_rate': 'rainfall_rate', 'snow_rate': 'snowfall_rate',
        'conv_rain': 'rainfall_rate_from_convection', 't2': 'temperature_at_screen_level',
        't2max': 'temperature_at_screen_level_max-PT01H', 't2min': 'temperature_at_screen_level_min-PT01H',
        'td2': 'temperature_of_dew_point_at_screen_level', 'rh2': 'relative_humidity_at_screen_level',
        'tskin': 'temperature_at_surface', 'wind10': 'wind_speed_at_10m', 'gust10': 'wind_gust_at_10m',
        'gust_max': 'wind_gust_at_10m_max-PT01H', 'mslp': 'pressure_at_mean_sea_level',
        'tcc': 'cloud_amount_of_total_cloud', 'lcc': 'cloud_amount_of_low_cloud', 'mcc': 'cloud_amount_of_medium_cloud',
        'hcc': 'cloud_amount_of_high_cloud', 'cloud_1000ft': 'cloud_amount_below_1000ft_ASL',
        'vis': 'visibility_at_screen_level', 'fog': 'fog_fraction_at_screen_level',
        'cape_mu': 'CAPE_most_unstable_below_500hPa', 'cape_sb': 'CAPE_surface', 'cape_ml': 'CAPE_mixed_layer_lowest_500m',
        'cin_sb': 'CIN_surface', 'cin_mu': 'CIN_most_unstable_below_500hPa', 'snow_swe': 'snow_depth_water_equivalent',
        'sw_down': 'radiation_flux_in_shortwave_total_downward_at_surface',
        'lw_down': 'radiation_flux_in_longwave_downward_at_surface', 'uv_down': 'radiation_flux_in_uv_downward_at_surface',
        'trop_p': 'pressure_at_tropopause', 'trop_t': 'temperature_at_tropopause', 'conv_cloud': 'cloud_amount_of_total_convective_cloud',
        'cin_ml': 'CIN_mixed_layer_lowest_500m', 'lhf': 'latent_heat_flux_at_surface_mean-PT01H', 'rain_1h': 'rainfall_accumulation-PT01H',
        'sw_direct': 'radiation_flux_in_shortwave_direct_downward_at_surface',
    }
    pl_files = dict(MO_PL, w700=('wind_vertical_velocity_on_pressure_levels', 70000.0))
    variables = list(files) + ['precip_1h', 'precip_total', 'snow_1h', 'snow_total', 'snow_acc', 'snow_depth', 'feels', 'windchill', 'wdir10', 'wx',
                               'fog_vis', 'gust_peak', 'w700', 'ptype'] + MO_UPPER


# ── ECMWF (IFS, AIFS) ───────────────────────────────────────────────────────
ECM_HOSTS = ('https://storage.googleapis.com/ecmwf-open-data', 'https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com')


class ECMWF:
    id, label, res_km = 'ifs', 'ECMWF IFS', 25.0
    MM = 1000.0                        # its precipitation and snowfall are metres of water: to mm (AIFS: kg m-2, mm already)
    path, stem = 'ifs/0p25/oper', 'oper-fc'
    cycles = (0, 6, 12, 18)
    SPEC = {
        't2': [('sfc', '2t')], 'td2': [('sfc', '2d')], 'tskin': [('sfc', 'skt')],
        'wind10': [('sfc', '10u'), ('sfc', '10v')], 'gust10': [('sfc', ('10fg3', '10fg6', '10fg'))],
        'wind100': [('sfc', '100u'), ('sfc', '100v')],
        'mslp': [('sfc', 'msl')], 'precip_total': [('sfc', 'tp')], 'precip_rate': [('sfc', 'tp')],
        'snow_total': [('sfc', 'sf')], 'tcc': [('sfc', 'tcc')], 'lcc': [('sfc', 'lcc')], 'mcc': [('sfc', 'mcc')],
        'hcc': [('sfc', 'hcc')], 'cape_mu': [('sfc', 'mucape')], 'pw': [('sfc', ('tcwv', 'tcw'))],
        'rh2': [('sfc', '2t'), ('sfc', '2d')], 'feels': [('sfc', '2t'), ('sfc', '2d'), ('sfc', '10u'), ('sfc', '10v')],
        't850': [('pl', 't', 850)], 't500': [('pl', 't', 500)], 'z500': [('pl', 'gh', 500)], 'rh700': [('pl', 'r', 700)],
        'wind850': [('pl', 'u', 850), ('pl', 'v', 850)], 'wind500': [('pl', 'u', 500), ('pl', 'v', 500)],
        'wind250': [('pl', 'u', 250), ('pl', 'v', 250)], 'sw_down': [('sfc', 'ssrd')], 'lw_down': [('sfc', 'strd')],
        'wdir10': [('sfc', '10u'), ('sfc', '10v')], 'windchill': [('sfc', '2t'), ('sfc', '10u'), ('sfc', '10v')],
        # the wave model (ECMWF WAM), a stream of its own beside the atmosphere
        'swh': [('sfc', 'swh')], 'mwp': [('sfc', 'mwp')], 'pp1d': [('sfc', 'pp1d')], 'mwd': [('sfc', 'mwd')],
        # added 26 Oct 2026
        'snow_swe': [('sfc', 'sd')], 'snow_depth': [('sfc', 'sd'), ('sfc', 'rsn')], 'ptype': [('sfc', 'ptype'), ('sfc', 'tp')],
        't2max3': [('sfc', 'mx2t3')], 't2min3': [('sfc', 'mn2t3')], 'conv_total': [('sfc', 'cp')], 'olr': [('sfc', 'ttr')],
        't925': [('pl', 't', 925)], 't700': [('pl', 't', 700)], 'rh850': [('pl', 'r', 850)], 'z850': [('pl', 'gh', 850)],
        'thick': [('pl', 'gh', 500), ('pl', 'gh', 1000)],
        'wind925': [('pl', 'u', 925), ('pl', 'v', 925)], 'wind700': [('pl', 'u', 700), ('pl', 'v', 700)],
        'wind300': [('pl', 'u', 300), ('pl', 'v', 300)], 'w700': [('pl', 'w', 700)], 'vort500': [('pl', 'vo', 500)],
        'kindex': [('pl', 't', 850), ('pl', 't', 700), ('pl', 't', 500), ('pl', 'r', 850), ('pl', 'r', 700)],
    }
    WAVE = {'swh', 'mwp', 'pp1d', 'mwd'}
    CATEGORY = {'ptype'}                 # codes, not amounts: sampled from the nearest cell, never blended
    variables = ['precip_rate', 'precip_total', 'conv_total', 'ptype', 'snow_total', 'snow_acc', 'snow_swe', 'snow_depth', 't2', 't2max3',
                 't2min3', 'td2', 'rh2', 'tskin', 'feels', 'windchill', 'wind10', 'wdir10', 'gust10', 'gust_peak', 'wind100', 'mslp', 'tcc',
                 'lcc', 'mcc', 'hcc', 'cape_mu', 'kindex', 'pw', 't925', 't850', 't700', 't500', 'z850', 'z500', 'thick', 'rh850', 'rh700',
                 'wind925', 'wind850', 'wind700', 'wind500', 'wind300', 'wind250', 'w700', 'vort500', 'sw_down', 'lw_down', 'olr', 'wx',
                 'swh', 'mwp', 'pp1d', 'mwd']

    def __init__(self):
        self._idx, self._host, self._ix = {}, {}, None

    def schedule(self, run):
        # ECMWF's open data (checked 16 Nov 2026): 00Z and 12Z to T+360 (3-hourly to 144, then 6-hourly),
        # 06Z and 18Z 3-hourly to T+144 (it was T+240 and T+90 here until 16 Nov 2026)
        long = run.hour in (0, 12)
        return list(range(0, 145, 3)) + list(range(150, 361, 6)) if long else list(range(0, 145, 3))

    def base(self, run, h, host, wave=False):
        path, stem = ('ifs/0p25/wave', 'wave-fc') if wave else (self.path, self.stem)
        return f'{host}/{run:%Y%m%d}/{run:%H}z/{path}/{run:%Y%m%d%H}0000-{h}h-{stem}'

    def _turns(self, run):
        """The seconds to wait before each try for a file (29 Dec 2026). ECMWF lets go of all of a run in the same minute, and Google's copy has
        its first step within seconds and its last two minutes later: the maps are begun with what is there, and wait for the rest as it
        comes. AWS's has all of it sooner, but refuses most questions for data (503 for 7 of 8 that day). An old run is asked for once."""
        return (0, 3, 5, 8, 12, 16, 20, 30) if datetime.now(timezone.utc) - run < timedelta(hours=9) else (0,)

    def index(self, run, h, wave=False):
        k, last, turns = (run, h, wave), None, self._turns(run)
        if k in self._idx:
            return self._idx[k]
        for wait in turns:
            time.sleep(wait)
            for host in ECM_HOSTS:
                try:
                    txt = get(self.base(run, h, host, wave) + '.index', tries=2 if len(turns) == 1 else 1, timeout=8).decode()
                    if txt.strip():
                        self._idx[k], self._host[k] = ecmwf_index(txt), host
                        return self._idx[k]
                except Exception as e:
                    last = e
        raise FileNotFoundError(f'{self.id} {run:%d%HZ} T+{h}: {last}')

    def _pieces(self, run, h, wave, ranges):
        """These parts of a step's file, from the copy its index came from, or else from the other: they are the same to the byte."""
        first, last = self._host[(run, h, wave)], None
        for wait in self._turns(run):
            time.sleep(wait)
            for host in (first, *(x for x in ECM_HOSTS if x != first)):
                try:
                    return fetch_ranges(self.base(run, h, host, wave) + '.grib2', ranges, gap=0, workers=12)
                except Exception as e:
                    last = e
        raise last

    def _has(self, run, h):
        return any(exists(self.base(run, h, host) + '.index') for host in ECM_HOSTS)

    def runs(self, n=None):
        return recent_runs(self._has, self.schedule, self.cycles, n=n)

    def _get(self, run, h, wants, wave=False, native=False):
        """Some fields of a step on the display grid, or each as its file has it: (values, GRIB header), on the model's own grid."""
        idx = self.index(run, h, wave)
        ranges, names = [], []
        for w in wants:
            lt, p = w[0], w[1]
            lev = str(w[2]) if len(w) > 2 else None
            ps = p if isinstance(p, tuple) else (p,)
            rec = next((r for pp in ps for r in idx if r.get('param') == pp and r.get('levtype') == lt
                        and (lev is None or str(r.get('levelist')) == lev)), None)
            if rec is None:
                raise KeyError(f'{w} not in {self.id} T+{h}')
            ranges.append((rec['_offset'], rec['_offset'] + rec['_length'] - 1, len(names)))
            names.append(w)
        blobs = self._pieces(run, h, wave, ranges)
        if native:
            return [decode_grib(blobs[i]) for i in range(len(names))]
        out = []
        for i in range(len(names)):
            a, meta = decode_grib(blobs[i])
            if names[i][1] == 'mwd':                       # a direction: interpolate its components
                r = np.radians(np.asarray(a, np.float32).reshape(meta['Nj'], meta['Ni']))
                out.append(_wdir(-self._to_display(np.sin(r).ravel(), meta), -self._to_display(np.cos(r).ravel(), meta)))
                continue
            out.append(self._to_display(a, meta, nearest=names[i][1] in ('ptype',)))
        return out

    def _nearest(self, a, meta):
        """A categorical field (precipitation type) on the display grid from its nearest cell."""
        from .common import regular_index
        lat1, lon1 = meta['latitudeOfFirstGridPointInDegrees'], meta['longitudeOfFirstGridPointInDegrees']
        dj, di = meta['jDirectionIncrementInDegrees'], meta['iDirectionIncrementInDegrees']
        lats = lat1 + np.arange(meta['Nj']) * (dj if meta['latitudeOfLastGridPointInDegrees'] > lat1 else -dj)
        lons = lon1 + np.arange(meta['Ni']) * di
        j, i, ok = regular_index(lats, lons)
        a = np.asarray(a, np.float32).reshape(meta['Nj'], meta['Ni'])
        return np.where(ok, a[j, i], np.nan).astype(np.float32)

    def _to_display(self, a, meta, nearest=False):
        if nearest:
            return ECMWF._nearest(self, a, meta)           # GFS borrows this method unbound
        key = (meta['Ni'], meta['Nj'], meta['latitudeOfFirstGridPointInDegrees'], meta['longitudeOfFirstGridPointInDegrees'])
        if self._ix is None or self._ix[0] != key:
            lat1, lon1 = meta['latitudeOfFirstGridPointInDegrees'], meta['longitudeOfFirstGridPointInDegrees']
            dj, di = meta['jDirectionIncrementInDegrees'], meta['iDirectionIncrementInDegrees']
            lat2 = meta['latitudeOfLastGridPointInDegrees']
            lats = lat1 + np.arange(meta['Nj']) * (dj if lat2 > lat1 else -dj)
            lons = lon1 + np.arange(meta['Ni']) * di
            self._ix = (key, regular_frac(lats, lons))
        a = np.asarray(a, np.float32).reshape(meta['Nj'], meta['Ni'])
        return smooth_sample(a, self._ix[1])           # coarse model: smooth, not blocks

    def field(self, run, h, var, prev_h, prev_raw=None):
        S = self.SPEC[var]
        A = self._get(run, h, S, wave=var in self.WAVE)
        if var in self.WAVE:
            return _sea_only(A[0])
        if var in ('t2', 'td2', 'tskin', 't850', 't500', 't925', 't700', 't2max3', 't2min3'):
            return A[0] - 273.15
        if var == 'wdir10':
            return _wdir(A[0], A[1])
        if var == 'windchill':
            return _windchill(A[0] - 273.15, np.hypot(A[1], A[2]) * MPH)
        if var in ('wind10', 'wind100', 'wind925', 'wind850', 'wind700', 'wind500', 'wind300', 'wind250'):
            return np.hypot(A[0], A[1]) * MPH
        if var in ('z850', 'thick'):
            return (A[0] - A[1]) / 10.0 if var == 'thick' else A[0] / 10.0
        if var == 'rh850':
            return _rh_from_q(A[0] - 273.15, A[1], 850.0) if len(A) == 2 else A[0]
        if var == 'kindex':
            t8, t7, t5 = (x - 273.15 for x in A[:3])
            r8, r7 = (_rh_from_q(t8, A[3], 850.0), _rh_from_q(t7, A[4], 700.0)) if S[3][1] == 'q' else (A[3], A[4])
            return _kindex(t8, t7, t5, r8, r7)
        if var == 'snow_swe':
            return A[0] * 1000.0
        if var == 'snow_depth':                    # metres of water / snow density (kg/m3) -> cm of snow
            with np.errstate(invalid='ignore', divide='ignore'):
                return np.where(A[0] > 0, A[0] * 1000.0 / np.maximum(A[1], 50.0) * 100.0, 0.0).astype(np.float32)
        if var == 'conv_total':
            return A[0] * self.MM
        if var == 'vort500':
            return A[0] * 1e5
        if var == 'olr':
            return -A[0]                             # upward thermal radiation: job.py differences the accumulation
        if var == 'ptype':
            # the type with the rate that fell since the step before (tp is the running total, in
            # metres): its kind and strength (derived.typed_rate)
            if not h or prev_h is None:
                return np.zeros_like(A[0])
            from .derived import typed_rate
            tp0 = self._get(run, prev_h, [('sfc', 'tp')])[0]
            rate = np.maximum(np.nan_to_num(A[1] - tp0), 0) * self.MM / (h - prev_h)
            return typed_rate(np.where(np.isfinite(A[1]), rate, np.nan), A[0])
        if var == 'w700':
            return A[0]
        if var == 'gust10':
            return A[0] * MPH
        if var == 'mslp':
            return A[0] / 100.0
        if var == 'z500':
            return A[0] / 10.0
        if var in ('precip_total', 'snow_total'):
            return A[0] * self.MM
        if var in ('tcc', 'lcc', 'mcc', 'hcc'):
            return A[0] * 100.0 if np.nanmax(A[0]) <= 1.01 else A[0]
        if var == 'rh2':
            t, td = A[0] - 273.15, A[1] - 273.15
            return 100 * np.exp(17.625 * td / (243.04 + td)) / np.exp(17.625 * t / (243.04 + t))
        if var == 'feels':
            return _feels(A[0] - 273.15, A[1] - 273.15, np.hypot(A[2], A[3]) * MPH)
        if var == 'precip_rate':
            return A[0] * self.MM                # mm since the start; job.py differences consecutive steps
        if var in ('sw_down', 'lw_down'):
            return A[0]                          # raw accumulation; job.py differences consecutive steps
        return A[0]


AIFS_T = (1000, 925, 850, 700, 600, 500, 400, 300, 250, 200)     # the levels CAPE is summed over
AIFS_Q = (1000, 925, 850, 700, 600, 500, 400)                     # moisture above 400 hPa is too little to matter
AIFS_Z = (1000, 925, 850, 700, 600, 500, 400)                     # the freezing levels' search
AIFS_WARM = (925, 850, 700)                                       # where a layer above 0 C lies when rain freezes at the ground


class AIFS(ECMWF):
    id, label, res_km = 'aifs', 'ECMWF AIFS (AI)', 25.0
    path = 'aifs-single/0p25/oper'
    MM = 1.0                           # AIFS writes precipitation in kg m-2, which is mm (13 Nov 2026: it was read as metres, 1000x)
    # the AI model gives specific humidity on pressure levels, not relative humidity
    SPEC = dict(ECMWF.SPEC, rh850=[('pl', 't', 850), ('pl', 'q', 850)],
                kindex=[('pl', 't', 850), ('pl', 't', 700), ('pl', 't', 500), ('pl', 'q', 850), ('pl', 'q', 700)],
                # added 13 Nov 2026: its rates by kind, the profiles' fields, its land surface
                rh700=[('pl', 't', 700), ('pl', 'q', 700)], wbpt850=[('pl', 't', 850), ('pl', 'q', 850)],
                snow_rate=[('sfc', 'sf')], rain_rate=[('sfc', 'tp'), ('sfc', 'sf')], conv_rain=[('sfc', 'cp')],
                frozen_pct=[('sfc', 'tp'), ('sfc', 'sf')],
                frz=[('pl', 't', p) for p in AIFS_Z] + [('pl', 'gh', p) for p in AIFS_Z],
                wbfz=[('pl', 't', p) for p in AIFS_Z] + [('pl', 'q', p) for p in AIFS_Z] + [('pl', 'gh', p) for p in AIFS_Z],
                li=[('sfc', '2t'), ('sfc', '2d'), ('sfc', 'sp'), ('pl', 't', 500)],
                cape_mu=[('sfc', '2t'), ('sfc', '2d'), ('sfc', 'sp')] + [('pl', 't', p) for p in AIFS_T] + [('pl', 'q', p) for p in AIFS_Q],
                snow_cover=[('sfc', 'fscov')], soil_t=[('sol', 'sot', 1)], soil_m=[('sol', 'vsw', 1)],
                # added 29 Dec 2026, the user: "make it so the ECMWF AIFS has precipitation type and any other missing variable": the rest of
                # what it publishes, and what the other models' maps are made from that it has too. It gives no gusts, visibility, depth of
                # lying snow, highest and lowest temperatures, heat fluxes or waves: those stay away
                rain_total=[('sfc', 'tp'), ('sfc', 'sf')], runoff_total=[('sfc', 'rowe')], sp=[('sfc', 'sp')], q2=[('sfc', '2d'), ('sfc', 'sp')],
                rh925=[('pl', 't', 925), ('pl', 'q', 925)], rh500=[('pl', 't', 500), ('pl', 'q', 500)],
                wind200=[('pl', 'u', 200), ('pl', 'v', 200)], vort500=[('pl', 'u', 500), ('pl', 'v', 500)],
                shear6=[('pl', 'u', 500), ('pl', 'v', 500), ('sfc', '10u'), ('sfc', '10v')],
                showalter=[('pl', 't', 850), ('pl', 'q', 850), ('pl', 't', 500)],
                soil_t18=[('sol', 'sot', 2)], soil_m28=[('sol', 'vsw', 2)])
    # pressure levels as they are: layer -> (field, hPa, added, times)
    LEVEL = {'t300': ('t', 300, -273.15, 1.0), 't50hpa': ('t', 50, -273.15, 1.0), 't10hpa': ('t', 10, -273.15, 1.0),
             'z50hpa': ('gh', 50, 0.0, 0.1), 'z10hpa': ('gh', 10, 0.0, 0.1), 'u10hpa': ('u', 10, 0.0, 1.0), 'w500': ('w', 500, 0.0, 1.0)}

    def __init__(self):
        super().__init__()
        self._lock, self._sums, self._still = threading.Lock(), weakref.WeakValueDictionary(), {}

    def schedule(self, run):
        return list(range(0, 361, 6))                      # every run to T+360 (it was T+240 here until 16 Nov 2026)

    variables = ['precip_rate', 'rain_rate', 'conv_rain', 'precip_total', 'rain_total', 'conv_total', 'ptype', 'runoff_total', 'snow_rate',
                 'frozen_pct', 'snow_total', 'snow_acc', 'snow_depth', 'snow_cover', 'frz', 'wbfz', 't2', 'td2', 'rh2', 'q2', 'tskin', 'feels', 'windchill',
                 'wind10', 'wdir10', 'wind100', 'mslp', 'sp', 'tcc', 'lcc', 'mcc', 'hcc', 'cape_mu', 'li', 'showalter', 'kindex', 'shear6', 'pw',
                 'wbpt850', 't925', 't850', 't700', 't500', 't300', 'z850', 'z500', 'thick', 'rh925', 'rh850', 'rh700', 'rh500', 'wind925',
                 'wind850', 'wind700', 'wind500', 'wind300', 'wind250', 'wind200', 'w700', 'w500', 'vort500', 'z10hpa', 't10hpa', 'u10hpa',
                 'z50hpa', 't50hpa', 'sw_down', 'lw_down', 'soil_t', 'soil_t18', 'soil_m', 'soil_m28', 'orog', 'wx']

    def _since_start(self, run, h):
        """Its precipitation and its snowfall since the run began (mm), to come. What fell in a step is two of these, its own less the
        step before's: shared by the steps being made at the same time, and forgotten with them."""
        with self._lock:
            got = self._sums.get((run, h))
            if got is not None:
                return got
            got = self._sums[(run, h)] = cf.Future()
        try:
            got.set_result([a * self.MM for a in self._get(run, h, [('sfc', 'tp'), ('sfc', 'sf')])])
        except Exception as e:                                            # noqa: BLE001  (for whoever waits for it: the next to ask tries again)
            with self._lock:
                self._sums.pop((run, h), None)
            got.set_exception(e)
        return got

    def _fell(self, run, h, prev_h):
        """What fell since the step before (mm), and how much of it (0-1) as the model's own snow."""
        now, was = self._since_start(run, h), self._since_start(run, prev_h)
        (tp, sf), (tp0, sf0) = now.result(), was.result()
        dp = np.maximum(tp - tp0, 0)
        return dp, np.clip(np.maximum(sf - sf0, 0) / np.maximum(dp, 1e-6), 0, 1)

    def _ptype(self, run, h, prev_h):
        """The kind and strength of what fell since the step before, by the model's own snowfall (the shares of derived.precip_type), from its
        own fields and not from the maps of its rates, so that the step on screen is there first. Ice is rain onto freezing ground, where
        its own profile has a layer above 0 C over it for the snow to have melted in."""
        from .derived import RT_LO, SLEET_SHARE, SNOW_SHARE, typed_rate
        dp, share = self._fell(run, h, prev_h)
        rate = dp / (h - prev_h)
        code = np.select([share >= SNOW_SHARE, share >= SLEET_SHARE], [5, 7], 1)
        ice = (code == 1) & (rate >= RT_LO)
        if ice.any():
            ice &= self._get(run, h, [('sfc', '2t')])[0] <= 273.15
        if ice.any():
            sp, *ts = self._get(run, h, [('sfc', 'sp')] + [('pl', 't', p) for p in AIFS_WARM])
            ice &= np.any([(sp > 100.0 * p) & (t > 273.15) for p, t in zip(AIFS_WARM, ts)], axis=0)
        return typed_rate(rate, np.where(ice, 3, code))

    def _soil_water(self, run, h, want):
        """How wet the soil is (0-1). The files give the mean over a cell with its water counted as dry, so that every coast looked like a desert
        (29 Dec 2026: 3 % at Brighton, 36 % ten miles inland): a cell that is part water takes the mean of the whole-land ones up to two cells
        away; an island without any, that of its own land (no more than its wettest kind of soil holds, 76.6 %); one too small to fill a cell, none."""
        a, meta = self._get(run, h, [want], native=True)[0]
        a, share = (np.reshape(x, (meta['Nj'], meta['Ni'])) for x in (a, self._fixed(run, ('sfc', 'lsm'))[0]))
        soil, whole = np.isfinite(a), np.isfinite(a) & (share >= 0.9)

        def about(x, k):                                                  # the sum over the cells up to k away
            for axis in (0, 1):
                x = sum(np.roll(x, j, axis) for j in range(-k, k + 1))
            return x
        n, land = about(whole.astype(np.float32), 2), about(np.where(soil, share, 0), 1)
        isle = np.where(land >= 1, np.minimum(about(np.where(soil, a, 0), 1) / np.maximum(land, 1), 0.766), np.nan)
        mean = np.where(n > 0, about(np.where(whole, a, 0), 2) / np.maximum(n, 1), isle)
        return self._to_display(np.where(soil & ~whole, mean, a), meta)

    def _fixed(self, run, want):
        """What never changes, from a run's first step: its hills, its share of land, or the soil's own land. (values, GRIB header) on its own grid."""
        if want not in self._still:
            self._still[want] = self._get(run, 0, [want], native=True)[0]
        return self._still[want]

    def field(self, run, h, var, prev_h, prev_raw=None):
        S = self.SPEC.get(var)
        if var in ('snow_rate', 'conv_rain'):
            return self._get(run, h, S)[0] * self.MM                      # mm since the start; job.py differences them
        if var in ('rain_rate', 'rain_total'):
            tp, sf = self._get(run, h, S)
            return (tp - sf) * self.MM if var == 'rain_rate' else np.maximum(tp - sf, 0) * self.MM
        if var == 'runoff_total':
            return self._get(run, h, S)[0] * self.MM
        if var == 'ptype':
            return self._ptype(run, h, prev_h) if h and prev_h is not None else np.zeros((NY, NX), np.float32)
        if var == 'frozen_pct':                                           # the snowfall's share of what fell since the step before
            if not h or prev_h is None:
                return np.full((NY, NX), np.nan, np.float32)
            dp, share = self._fell(run, h, prev_h)
            return np.where(dp >= 0.1, 100.0 * share, np.nan).astype(np.float32)
        if var in self.LEVEL:
            name, p, add, times = self.LEVEL[var]
            return (self._get(run, h, [('pl', name, p)])[0] + add) * times
        if var in ('rh700', 'wbpt850'):
            t, q = self._get(run, h, S)
            p = 700.0 if var == 'rh700' else 850.0
            return _rh_from_q(t - 273.15, q, p) if var == 'rh700' else _theta_w(_theta_e(t, q, p))
        if var in ('rh925', 'rh500'):
            t, q = self._get(run, h, S)
            return _rh_ecmwf(t - 273.15, q, float(var[2:]))
        if var == 'wind200':
            return np.hypot(*self._get(run, h, S)) * MPH
        if var == 'vort500':                                              # of its own winds, on its own grid
            from .models_more import _vort_ll
            (u, meta), (v, _) = self._get(run, h, S, native=True)
            u, v = (np.asarray(a, np.float32).reshape(meta['Nj'], meta['Ni']) for a in (u, v))
            return self._to_display(_vort_ll(u, v, meta), meta) * 1e5
        if var == 'shear6':                                               # knots: the 500 hPa wind less the 10 m wind, as GFS's
            u5, v5, u, v = self._get(run, h, S)
            return np.hypot(u5 - u, v5 - v) * 1.943844
        if var == 'showalter':                                            # the 500 hPa air less the 850 hPa air lifted to it
            t8, q8, t5 = self._get(run, h, S)
            return (t5 - _parcel_t(t8 * (1000.0 / 850.0) ** 0.2854, _theta_e(t8, q8, 850.0), 500.0)).astype(np.float32)
        if var in ('frz', 'wbfz'):
            A = self._get(run, h, S)
            n = len(AIFS_Z)
            ts = [a - 273.15 for a in A[:n]]
            if var == 'wbfz':
                ts = [_wet_bulb_rh(t, _rh_from_q(t, q, float(p))) for t, q, p in zip(ts, A[n:2 * n], AIFS_Z)]
            return _crossing(ts, A[-n:])
        if var == 'li':
            t2, td2, sp, t500 = self._get(run, h, S)
            return _lifted_index(t2 - 273.15, td2 - 273.15, sp / 100.0, t500 - 273.15).astype(np.float32)
        if var == 'cape_mu':
            A = self._get(run, h, S)
            nt = len(AIFS_T)
            T = dict(zip(AIFS_T, A[3:3 + nt]))
            Q = dict(zip(AIFS_Q, A[3 + nt:]))
            return _cape_mu(AIFS_T, T, Q, A[2] / 100.0, A[0] - 273.15, A[1] - 273.15)
        if var == 'snow_cover':
            a = self._get(run, h, S)[0]
            return np.clip(a * 100.0 if np.nanmax(a) <= 1.01 else a, 0, 100).astype(np.float32)
        if var == 'sp':
            return self._get(run, h, S)[0] / 100.0
        if var == 'q2':
            td2, sp = self._get(run, h, S)
            return (_q_from_rh(td2 - 273.15, 100.0, sp / 100.0) * 1000.0).astype(np.float32)
        if var == 'orog':
            z, meta = self._fixed(run, ('sfc', 'z'))
            return self._to_display(z, meta) / 9.80665
        if var == 'soil_t':
            return self._get(run, h, S)[0] - 273.15
        if var == 'soil_t18':                                             # the 7-28 cm layer, whose middle is 18 cm down; it has a value under the sea too
            a, meta = self._get(run, h, S, native=True)[0]
            soil = np.isfinite(self._fixed(run, ('sol', 'vsw', 1))[0])
            return self._to_display(np.where(soil, a, np.nan), meta) - 273.15
        if var in ('soil_m', 'soil_m28'):
            return np.clip(self._soil_water(run, h, S[0]) * 100.0, 0, 100).astype(np.float32)
        return super().field(run, h, var, prev_h, prev_raw)


# ── NOAA GFS ────────────────────────────────────────────────────────────────
GFS_BUCKET = 'https://noaa-gfs-bdp-pds.s3.amazonaws.com'


class GFS:
    id, label, res_km = 'gfs', 'NOAA GFS', 25.0
    SPEC = {
        't2': [('TMP', '2 m above ground')], 'td2': [('DPT', '2 m above ground')], 'rh2': [('RH', '2 m above ground')],
        'tskin': [('TMP', 'surface')], 'feels': [('APTMP', '2 m above ground')],
        'wind10': [('UGRD', '10 m above ground'), ('VGRD', '10 m above ground')], 'gust10': [('GUST', 'surface')],
        'wind100': [('UGRD', '100 m above ground'), ('VGRD', '100 m above ground')],
        'mslp': [('PRMSL', 'mean sea level')], 'precip_rate': [('PRATE', 'surface')],
        'precip_total': [('APCP', 'surface')], 'refc': [('REFC', 'entire atmosphere')],
        'tcc': [('TCDC', 'entire atmosphere')], 'lcc': [('LCDC', 'low cloud layer')], 'mcc': [('MCDC', 'middle cloud layer')],
        'hcc': [('HCDC', 'high cloud layer')], 'vis': [('VIS', 'surface')], 'cape_sb': [('CAPE', 'surface')],
        'cin_sb': [('CIN', 'surface')], 'li': [('LFTX', 'surface')], 'srh3': [('HLCY', '3000-0 m above ground')],
        'pw': [('PWAT', 'entire atmosphere (considered as a single layer)')], 'snow_depth': [('SNOD', 'surface')],
        'snow_swe': [('WEASD', 'surface')], 't850': [('TMP', '850 mb')], 't500': [('TMP', '500 mb')],
        'z500': [('HGT', '500 mb')], 'rh700': [('RH', '700 mb')],
        'wind850': [('UGRD', '850 mb'), ('VGRD', '850 mb')], 'wind500': [('UGRD', '500 mb'), ('VGRD', '500 mb')],
        'wind250': [('UGRD', '250 mb'), ('VGRD', '250 mb')], 'sw_down': [('DSWRF', 'surface')],
        'frz': [('HGT', '0C isotherm')], 'trop_p': [('PRES', 'tropopause')],
        # the stratosphere: the polar vortex at 10 hPa, and 50 hPa (15 Nov 2026)
        'z10hpa': [('HGT', '10 mb')], 't10hpa': [('TMP', '10 mb')], 'u10hpa': [('UGRD', '10 mb')],
        'z50hpa': [('HGT', '50 mb')], 't50hpa': [('TMP', '50 mb')],
        'wdir10': [('UGRD', '10 m above ground'), ('VGRD', '10 m above ground')],
        'windchill': [('TMP', '2 m above ground'), ('UGRD', '10 m above ground'), ('VGRD', '10 m above ground')],
        # NOAA GFS-Wave (WAVEWATCH III), its own file beside the atmosphere
        'swh': [('HTSGW', 'surface')], 'pp1d': [('PERPW', 'surface')], 'mwd': [('DIRPW', 'surface')],
        # added 26 Oct 2026
        'ptype': [('CRAIN', 'surface'), ('CSNOW', 'surface'), ('CFRZR', 'surface'), ('CICEP', 'surface'), ('PRATE', 'surface')],
        'frozen_pct': [('CPOFP', 'surface')], 'conv_total': [('ACPCP', 'surface')],
        'snow_total': [('APCP', 'surface'), ('CPOFP', 'surface')],
        'cape_mu': [('CAPE', '255-0 mb above ground')], 'cape_ml': [('CAPE', '90-0 mb above ground')],
        'cin_mu': [('CIN', '255-0 mb above ground')], 'cin_ml': [('CIN', '90-0 mb above ground')],
        'hpbl': [('HPBL', 'surface')], 'vort500': [('ABSV', '500 mb')], 'w700': [('VVEL', '700 mb')],
        't925': [('TMP', '925 mb')], 't700': [('TMP', '700 mb')], 'rh850': [('RH', '850 mb')], 'z850': [('HGT', '850 mb')],
        'thick': [('HGT', '500 mb'), ('HGT', '1000 mb')],
        'wind925': [('UGRD', '925 mb'), ('VGRD', '925 mb')], 'wind700': [('UGRD', '700 mb'), ('VGRD', '700 mb')],
        'wind300': [('UGRD', '300 mb'), ('VGRD', '300 mb')],
        'kindex': [('TMP', '850 mb'), ('TMP', '700 mb'), ('TMP', '500 mb'), ('RH', '850 mb'), ('RH', '700 mb')],
        'shf': [('SHTFL', 'surface')], 'lhf': [('LHTFL', 'surface')], 'lw_down': [('DLWRF', 'surface')],
        'olr': [('ULWRF', 'top of atmosphere')],
        # the deep shear for the storms' ingredients (16 Nov 2026): GFS's open files have no 0-6 km shear, so
        # the difference between the 500 hPa and the 10 m wind, about the lowest 5.5 km
        'shear6': [('UGRD', '500 mb'), ('VGRD', '500 mb'), ('UGRD', '10 m above ground'), ('VGRD', '10 m above ground')],
    }
    WAVE = {'swh', 'pp1d', 'mwd'}
    CATEGORY = {'CRAIN', 'CSNOW', 'CFRZR', 'CICEP'}
    variables = ['precip_rate', 'precip_total', 'conv_total', 'ptype', 'frozen_pct', 'refc', 'snow_total', 'snow_acc', 'snow_depth',
                 'snow_swe', 'frz', 't2', 'td2', 'rh2', 'tskin', 'feels', 'windchill', 'wind10', 'wdir10', 'gust10', 'gust_peak', 'wind100',
                 'mslp', 'tcc', 'lcc', 'mcc', 'hcc', 'vis', 'fog_vis', 'cape_sb', 'cape_ml', 'cape_mu', 'cin_sb', 'cin_ml', 'cin_mu', 'li', 'kindex',
                 'srh3', 'pw', 'hpbl', 't925', 't850', 't700', 't500', 'z850', 'z500', 'thick', 'rh850', 'rh700', 'wind925', 'wind850',
                 'wind700', 'wind500', 'wind300', 'wind250', 'w700', 'vort500', 'trop_p', 'sw_down', 'lw_down', 'olr', 'shf', 'lhf', 'wx',
                 'swh', 'pp1d', 'mwd', 'z10hpa', 't10hpa', 'u10hpa', 'z50hpa', 't50hpa', 'shear6']

    def __init__(self):
        self._idx, self._ix = {}, None

    def schedule(self, run):
        return list(range(0, 121)) + list(range(123, 385, 3))   # to T+384, 16 days (it was T+240 here until 16 Nov 2026)

    def url(self, run, h, wave=False):
        if wave:
            return f'{GFS_BUCKET}/gfs.{run:%Y%m%d}/{run:%H}/wave/gridded/gfswave.t{run:%H}z.global.0p25.f{h:03d}.grib2'
        return f'{GFS_BUCKET}/gfs.{run:%Y%m%d}/{run:%H}/atmos/gfs.t{run:%H}z.pgrb2.0p25.f{h:03d}'

    def runs(self, n=None):
        return recent_runs(lambda r, h: exists(self.url(r, h) + '.idx'), self.schedule, n=n)

    def index(self, run, h, wave=False):
        k = (run, h, wave)
        if k not in self._idx:
            lines = [l for l in get(self.url(run, h, wave) + '.idx', tries=3, timeout=60).decode().splitlines() if l.strip()]
            recs = []
            for i, l in enumerate(lines):
                p = l.split(':')
                end = int(lines[i + 1].split(':')[1]) - 1 if i + 1 < len(lines) else None
                recs.append({'var': p[3], 'level': p[4], 'desc': p[5] if len(p) > 5 else '', 'start': int(p[1]), 'end': end,
                             'extra': ':'.join(p[6:])})
            self._idx[k] = recs
        return self._idx[k]

    def _pick(self, recs, var, level):
        c = [r for r in recs if r['var'] == var and r['level'] == level]
        if not c:
            return None
        if var in ('APCP', 'ACPCP'):                       # the running total from T+0
            return next((r for r in c if r['desc'].startswith('0-')), c[-1])
        if var in ('PRATE', 'DSWRF', 'DLWRF', 'ULWRF', 'SHTFL', 'LHTFL'):    # instantaneous where published
            return next((r for r in c if 'ave' not in r['desc']), c[-1])
        return c[0]

    def field(self, run, h, var, prev_h, prev_raw=None):
        wave = var in self.WAVE
        recs = self.index(run, h, wave)
        wants = []
        for v, lev in self.SPEC[var]:
            r = self._pick(recs, v, lev)
            if r is None:
                raise KeyError(f'{v}:{lev} not in {self.id} T+{h}')
            wants.append((r['start'], r['end'], len(wants)))
        blobs = fetch_ranges(self.url(run, h, wave), wants, gap=0, workers=12)
        A = []
        for i in range(len(wants)):
            a, meta = decode_grib(blobs[i])
            if var == 'mwd':                               # a direction: interpolate its components
                r = np.radians(np.asarray(a, np.float32))
                A.append(_wdir(-ECMWF._to_display(self, np.sin(r), meta), -ECMWF._to_display(self, np.cos(r), meta)))
                continue
            A.append(ECMWF._to_display(self, a, meta, nearest=self.SPEC[var][i][0] in getattr(self, 'CATEGORY', ())))
        if wave:
            return _sea_only(A[0])
        if var == 'ptype':                                 # GFS's yes/no types as ECMWF's codes, with its rate
            from .derived import typed_rate
            rain, snow, frzr, icep = (np.nan_to_num(x) > 0.5 for x in A[:4])
            code = np.select([snow & rain, snow, icep, frzr, rain], [7, 5, 8, 3, 1], 0)
            return typed_rate(A[4] * 3600.0, code)
        if var == 'frozen_pct':                            # -50 where nothing falls
            return np.where(A[0] < 0, np.nan, A[0]).astype(np.float32)
        if var == 'snow_total':                            # chained by job.py: each step's new precipitation times its frozen share
            # only where most of it is frozen: CPOFP is noisy in light rain, and 10-30 % over a warm
            # sea, step after step, adds up to snow that is not there
            pct = np.clip(np.nan_to_num(A[1]), 0, 100)
            return {'apcp': A[0] if h else np.zeros_like(A[0]), 'frac': np.where(pct >= 50, pct / 100.0, 0.0)}
        if var in ('t2', 'td2', 'tskin', 'feels', 't850', 't500', 't925', 't700', 't2max3', 't2min3', 'soil_t', 't10hpa', 't50hpa'):
            return A[0] - 273.15
        if var in ('z10hpa', 'z50hpa'):                    # gpm -> dam
            return A[0] / 10.0
        if var == 'soil_m':
            return np.clip(A[0] * 100.0, 0, 100).astype(np.float32)
        if var == 'wdir10':
            return _wdir(A[0], A[1])
        if var == 'shear6':                                # knots: the 500 hPa wind less the 10 m wind
            return np.hypot(A[0] - A[2], A[1] - A[3]) * 1.943844
        if var == 'windchill':
            return _windchill(A[0] - 273.15, np.hypot(A[1], A[2]) * MPH)
        if var in ('wind10', 'wind100', 'wind925', 'wind850', 'wind700', 'wind500', 'wind300', 'wind250'):
            return np.hypot(A[0], A[1]) * MPH
        if var in ('z850', 'thick'):
            return (A[0] - A[1]) / 10.0 if var == 'thick' else A[0] / 10.0
        if var == 'kindex':
            return _kindex(A[0] - 273.15, A[1] - 273.15, A[2] - 273.15, A[3], A[4])
        if var == 'vort500':                               # absolute vorticity less the Coriolis parameter
            return (A[0] - _coriolis()) * 1e5
        if var == 'conv_total' and h == 0:
            return np.zeros((NY, NX), np.float32)
        if var == 'gust10':
            return A[0] * MPH
        if var in ('mslp', 'trop_p'):
            return A[0] / 100.0
        if var == 'precip_rate':
            return A[0] * 3600.0
        if var == 'z500':
            return A[0] / 10.0
        if var == 'vis':
            return A[0] / 1000.0
        if var == 'snow_depth':
            return A[0] * 100.0
        if var == 'precip_total' and h == 0:
            return np.zeros((NY, NX), np.float32)
        return A[0]


# ── NOAA GEFS ensemble mean, as a forecast model in its own right (0.5°, 16 days) ──────────
GEFS_BUCKET = 'https://noaa-gefs-pds.s3.amazonaws.com'


class GEFSMean(GFS):
    id, label, res_km = 'gefs_mean', 'NOAA GEFS (ensemble mean)', 50.0
    SPEC = {
        't2': [('TMP', '2 m above ground')], 'rh2': [('RH', '2 m above ground')],
        'td2': [('TMP', '2 m above ground'), ('RH', '2 m above ground')],
        'wind10': [('UGRD', '10 m above ground'), ('VGRD', '10 m above ground')],
        'wdir10': [('UGRD', '10 m above ground'), ('VGRD', '10 m above ground')],
        'windchill': [('TMP', '2 m above ground'), ('UGRD', '10 m above ground'), ('VGRD', '10 m above ground')],
        'feels': [('TMP', '2 m above ground'), ('RH', '2 m above ground'), ('UGRD', '10 m above ground'), ('VGRD', '10 m above ground')],
        'mslp': [('PRMSL', 'mean sea level')], 'precip_rate': [('APCP', 'surface')], 'tcc': [('TCDC', 'entire atmosphere')],
        'cape_mu': [('CAPE', '180-0 mb above ground')], 'pw': [('PWAT', 'entire atmosphere (considered as a single layer)')],
        'snow_depth': [('SNOD', 'surface')], 't850': [('TMP', '850 mb')], 't500': [('TMP', '500 mb')], 'z500': [('HGT', '500 mb')],
        'rh700': [('RH', '700 mb')], 'wind850': [('UGRD', '850 mb'), ('VGRD', '850 mb')],
        'wind500': [('UGRD', '500 mb'), ('VGRD', '500 mb')], 'wind250': [('UGRD', '250 mb'), ('VGRD', '250 mb')],
        'sw_down': [('DSWRF', 'surface')],
        # added 13 Nov 2026: the rest of what the mean's files have, and what can be made from it
        'precip_total': [('APCP', 'surface')], 'snow_total': [('APCP', 'surface'), ('CSNOW', 'surface'), ('CICEP', 'surface')],
        'ptype': [('CRAIN', 'surface'), ('CSNOW', 'surface'), ('CFRZR', 'surface'), ('CICEP', 'surface'), ('APCP', 'surface')],
        'frozen_pct': [('CRAIN', 'surface'), ('CSNOW', 'surface'), ('CFRZR', 'surface'), ('CICEP', 'surface')],
        't2max3': [('TMAX', '2 m above ground')], 't2min3': [('TMIN', '2 m above ground')],
        'cin_mu': [('CIN', '180-0 mb above ground')], 'snow_swe': [('WEASD', 'surface')],
        't925': [('TMP', '925 mb')], 't700': [('TMP', '700 mb')], 'rh850': [('RH', '850 mb')], 'z850': [('HGT', '850 mb')],
        'thick': [('HGT', '500 mb'), ('HGT', '1000 mb')],
        'wind925': [('UGRD', '925 mb'), ('VGRD', '925 mb')], 'wind700': [('UGRD', '700 mb'), ('VGRD', '700 mb')],
        'wind300': [('UGRD', '300 mb'), ('VGRD', '300 mb')],
        'kindex': [('TMP', '850 mb'), ('TMP', '700 mb'), ('TMP', '500 mb'), ('RH', '850 mb'), ('RH', '700 mb')],
        'wbpt850': [('TMP', '850 mb'), ('RH', '850 mb')],
        'frz': [('TMP', f'{p} mb') for p in (1000, 925, 850, 700, 500)] + [('HGT', f'{p} mb') for p in (1000, 925, 850, 700, 500)],
        'wbfz': [('TMP', f'{p} mb') for p in (1000, 925, 850, 700, 500)] + [('RH', f'{p} mb') for p in (1000, 925, 850, 700, 500)]
                + [('HGT', f'{p} mb') for p in (1000, 925, 850, 700, 500)],
        'li': [('TMP', '2 m above ground'), ('RH', '2 m above ground'), ('PRES', 'surface'), ('TMP', '500 mb')],
        'lw_down': [('DLWRF', 'surface')], 'olr': [('ULWRF', 'top of atmosphere')],
        'shf': [('SHTFL', 'surface')], 'lhf': [('LHTFL', 'surface')],
        'soil_t': [('TSOIL', '0-0.1 m below ground')], 'soil_m': [('SOILW', '0-0.1 m below ground')],
    }
    WAVE = set()
    CATEGORY = set()                   # the mean of the members' yes/no types is the share of members: smooth, not nearest
    variables = ['precip_rate', 'precip_total', 'ptype', 'frozen_pct', 'snow_total', 'snow_acc', 'snow_depth', 'snow_swe', 'frz', 'wbfz',
                 't2', 't2max3', 't2min3', 'td2', 'rh2', 'feels', 'windchill', 'wind10', 'wdir10', 'mslp', 'tcc', 'cape_mu', 'cin_mu', 'li',
                 'kindex', 'pw', 'wbpt850', 't925', 't850', 't700', 't500', 'z850', 'z500', 'thick', 'rh850', 'rh700', 'wind925', 'wind850',
                 'wind700', 'wind500', 'wind300', 'wind250', 'sw_down', 'lw_down', 'olr', 'shf', 'lhf', 'soil_t', 'soil_m', 'wx']

    def schedule(self, run):
        return list(range(0, 241, 3)) + list(range(246, 385, 6))

    def url(self, run, h, wave=False):
        return f'{GEFS_BUCKET}/gefs.{run:%Y%m%d}/{run:%H}/atmos/pgrb2ap5/geavg.t{run:%H}z.pgrb2a.0p50.f{h:03d}'

    def _recs(self, run, h, S):
        """The step's records of a SPEC, on the display grid (and the APCP record's description)."""
        recs = self.index(run, h)
        rr = [self._pick(recs, v, lev) for v, lev in S]
        if any(r is None for r in rr):
            raise KeyError(f'{[s for s, r in zip(S, rr) if r is None]} not in {self.id} T+{h}')
        blobs = fetch_ranges(self.url(run, h), [(r['start'], r['end'], i) for i, r in enumerate(rr)], gap=0, workers=8)
        return [ECMWF._to_display(self, *decode_grib(blobs[i])) for i in range(len(rr))], rr

    @staticmethod
    def _bucket(r):
        """An APCP record's hours: (from, to); GEFS buckets rain over 6 h (0-3, 0-6, 6-9, 6-12, ...)."""
        m = re.match(r'(\d+)-(\d+) hour', r['desc'])
        return (int(m.group(1)), int(m.group(2))) if m else None

    def field(self, run, h, var, prev_h, prev_raw=None):
        if var in ('precip_total', 'snow_total'):
            # chained by job.py (BUCKET_CHAIN): this step's bucket and its hours; the snow, its
            # frozen share (the share of members with snow or ice pellets)
            if h == 0:
                return {'bucket': np.zeros((NY, NX), np.float32), 'from': 0, 'to': 0}
            A, rr = self._recs(run, h, self.SPEC[var])
            b = self._bucket(rr[0])
            if b is None:
                raise KeyError(f'APCP at T+{h} has no hours')
            amt = np.maximum(A[0], 0)
            if var == 'snow_total':
                amt = amt * np.clip(np.nan_to_num(A[1]) + np.nan_to_num(A[2]), 0, 1)
            return {'bucket': amt, 'from': b[0], 'to': b[1]}
        if var in ('ptype', 'frozen_pct'):
            # the mean of the members' yes/no types: the share of members with rain, snow, freezing rain, ice pellets
            if h == 0:
                return np.zeros((NY, NX), np.float32) if var == 'ptype' else np.full((NY, NX), np.nan, np.float32)
            A, rr = self._recs(run, h, self.SPEC[var])
            fr, fs, fz, fi = (np.clip(np.nan_to_num(a), 0, 1) for a in A[:4])
            if var == 'frozen_pct':
                tot = fr + fs + fz + fi
                return np.where(tot >= 0.05, 100.0 * (fs + fi) / np.maximum(tot, 1e-6), np.nan).astype(np.float32)
            from .derived import typed_rate
            b = self._bucket(rr[4])
            rate = np.maximum(A[4], 0) / max((b[1] - b[0]) if b else 6, 1)
            share = fs / np.maximum(fr + fs, 1e-6)
            ice = fz + fi >= 0.4
            code = np.where(ice, np.where(fi > fz, 8, 3), np.select([share >= 0.7, share >= 0.3], [5, 7], 1))
            return typed_rate(rate, code)
        if var in ('wbpt850', 'frz', 'wbfz', 'li'):
            A, _ = self._recs(run, h, self.SPEC[var])
            if var == 'wbpt850':
                t = A[0] - 273.15
                return _theta_w(_theta_e(A[0], _q_from_rh(t, A[1], 850.0), 850.0))
            if var == 'li':
                t2 = A[0] - 273.15
                return _lifted_index(t2, _dewpoint(t2, A[1]), A[2] / 100.0, A[3] - 273.15).astype(np.float32)
            n = 5
            ts = [a - 273.15 for a in A[:n]]
            if var == 'wbfz':
                ts = [_wet_bulb_rh(t, rh) for t, rh in zip(ts, A[n:2 * n])]
            return _crossing(ts, A[-n:])
        if var == 'precip_rate':
            # GEFS buckets rain over 6 h (0-3, 0-6, 6-9, 6-12, ...): the mean rate over the bucket
            if h == 0:
                return np.zeros((NY, NX), np.float32)
            r = self._pick(self.index(run, h), 'APCP', 'surface')
            a, meta = decode_grib(fetch_ranges(self.url(run, h), [(r['start'], r['end'], 0)], gap=0, workers=2)[0])
            hrs = re.match(r'(\d+)-(\d+) hour', r['desc'])
            span = int(hrs.group(2)) - int(hrs.group(1)) if hrs else 6
            return ECMWF._to_display(self, a, meta) / max(span, 1)
        if var in ('td2', 'feels'):
            S = self.SPEC[var]
            recs = self.index(run, h)
            rr = [self._pick(recs, v, lev) for v, lev in S]
            blobs = fetch_ranges(self.url(run, h), [(r['start'], r['end'], i) for i, r in enumerate(rr)], gap=0, workers=4)
            A = [ECMWF._to_display(self, *decode_grib(blobs[i])) for i in range(len(rr))]
            t = A[0] - 273.15
            td = _dewpoint(t, A[1])
            return td if var == 'td2' else _feels(t, td, np.hypot(A[2], A[3]) * MPH)
        return super().field(run, h, var, prev_h, prev_raw)


# ── NOAA GEFS-Aerosols: dust, smoke and fine particles (0.25°, 5 days) ───────────────────
class GEFSAerosol(GFS):
    id, label, res_km = 'gefs_aer', 'NOAA GEFS-Aerosols', 25.0
    # (GRIB name, level, a phrase the record's extra fields must contain)
    PICK = {
        'aod': ('AOTK', 'entire atmosphere', 'aerosol=Total aerosol:aerosol_size <2e-05:aerosol_wavelength >=5.45e-07'),
        'dust_aod': ('AOTK', 'entire atmosphere', 'aerosol=Dust dry:aerosol_size <2e-05:aerosol_wavelength >=5.45e-07'),
        'pm25': ('PMTF', 'surface', 'aerosol=Total aerosol'),
        'pm10': ('PMTC', 'surface', 'aerosol=Total aerosol'),
    }
    WAVE = set()
    variables = ['aod', 'dust_aod', 'pm25', 'pm10']

    def schedule(self, run):
        return list(range(0, 121, 3))

    def url(self, run, h, wave=False):
        return f'{GEFS_BUCKET}/gefs.{run:%Y%m%d}/{run:%H}/chem/pgrb2ap25/gefs.chem.t{run:%H}z.a2d_0p25.f{h:03d}.grib2'

    def field(self, run, h, var, prev_h, prev_raw=None):
        name, lev, phrase = self.PICK[var]
        r = next((x for x in self.index(run, h) if x['var'] == name and x['level'] == lev and x['extra'].startswith(phrase)), None)
        if r is None:
            raise KeyError(f'{var} not in GEFS-Aerosols T+{h}')
        a, meta = decode_grib(fetch_ranges(self.url(run, h), [(r['start'], r['end'], 0)], gap=0, workers=2)[0])
        a = ECMWF._to_display(self, a, meta)
        return a                                     # PMTF/PMTC are published in micrograms/m3


# ── DWD ICON-EU (6.5 km) ─────────────────────────────────────────────────────────────────
# From DWD's own open-data server (not AWS, which does not carry ICON; the user's rule for such
# models is "anything except Open-Meteo"). One field a file (GRIB2, CCSDS packing; how it is laid
# out now is under "DWD's new layout" below). This reader works on a regular 0.0625° grid: 1377 x 657
# cells from 23.5 W to 62.5 E (the first longitude is 336.5) and from 29.5 N to 70.5 N, rows south to
# north. Runs every 3 hours: 00/06/12/18Z hourly to T+78 and 3-hourly to T+120, the others hourly to
# T+51 (to T+30 then 36/42/48 before 3 Dec 2026). DWD keeps about a day of runs. A file is the whole
# of Europe (about 1 MB), so no part of
# it can be read alone: every file fetched is kept on D: (icon_raw, pruned by catalog.py) and the
# other layers made from the same fields read it from there.
#
# Field meanings checked on the 06Z run of 15 Nov 2026: TMAX_2M/TMIN_2M are the extreme since the
# last 6-hourly reset (step ranges 6-7, 6-8 ... 6-12), so they are whole 6-hour values at T+6, 12 ...;
# VMAX_10M is the past hour's strongest gust at every step (80-81 at T+81); TOT_PREC, RAIN_*, SNOW_*
# and RUNOFF_* are totals since T+0; the A* radiation and heat fluxes are means since T+0, positive
# downwards; CEILING, HBAS_CON, HTOP_CON, HTOP_DC, HZEROCL and SNOWLMT are above sea level (CEILING
# sits ~150 m over the model's own hills under low cloud); MH is above the ground. Sentinels:
# -500 no convective cloud, CIN -999.9 no parcel, SNOWLMT 9999 none, CEILING ~16-20 km no ceiling.
#
# DWD's new layout (found 4 Dec 2026: ICON-EU had stood still on the site since the 3 Dec 03Z run, and
# MWUK SHORT with it). The old folders (/weather/nwp/icon-eu/grib/<HH>/<field>/...regular-lat-lon...bz2)
# are gone. A field is now at
#   /weather/nwp/v1/m/icon-eu/p/<FIELD>/r/<YYYY-MM-DD>T<HH>:00/s/PT<hhh>H00M.grib2
# with a level between the field and r/: lvt1/100/lv1/<Pa> for a pressure level (85000),
# lvt1/106/lv1/<m> for a soil depth (0.02). Fixed fields (HSURF, FR_LAND) are a run's PT000H00M. Files
# are plain GRIB2 (no bz2), and no longer on DWD's regular grid: one value for each of the model's own
# 768,608 triangles ('unstructured_grid'), whose centres are the fields CLAT and CLON. Each is put
# back on the regular 0.0625 degree grid the rest of this reader works on by taking, for every cell of
# that grid, the triangle whose centre is nearest (_icon_regular), so nothing downstream changed.
DWD_ICON = 'https://opendata.dwd.de/weather/nwp/v1/m/icon-eu/p'
ICON_NI, ICON_NJ, ICON_LAT0, ICON_LON0, ICON_D = 1377, 657, 29.5, 336.5, 0.0625
ICON_RAW = DATA / 'icon_raw'
_ICON_LIST = {'at': 0.0, 'runs': None}
_ICON_LIST_LOCK = threading.Lock()
_MONTHS = {m: i + 1 for i, m in enumerate(('Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'))}
_ICON_RUN = re.compile(r'href="(\d{4}-\d{2}-\d{2}T\d{2})(?:%3A|:)00/"')
_ICON_ROW = re.compile(r'href="PT(\d{3})H00M\.grib2">[^<]*</a>\s+(\d{2})-(\w{3})-(\d{4}) (\d{2}):(\d{2}):(\d{2})')


def _icon_url(run, step, name, kind='single-level', lev=None):
    """Where DWD keeps a field: `lev` is hPa for a pressure level and cm for a soil depth."""
    if kind == 'pressure-level':
        mid = f'/lvt1/100/lv1/{int(lev) * 100}'
    elif kind == 'soil-level':
        mid = f"/lvt1/106/lv1/{'0.0' if not lev else f'{lev / 100:g}'}"
    else:
        mid = ''
    return f'{DWD_ICON}/{name}{mid}/r/{run:%Y-%m-%dT%H}%3A00/s/PT{step:03d}H00M.grib2'


def _icon_cells(msg):
    """A GRIB message's values as they are stored, missing ones as NaN, and the id of the grid they
    are on (DWD's uuidOfHGrid; '' for a file on a regular grid)."""
    import eccodes
    with _GRIB_LOCK:
        h = eccodes.codes_new_from_message(msg)
        try:
            vals = eccodes.codes_get_values(h)
            if eccodes.codes_is_defined(h, 'missingValue') and eccodes.codes_get(h, 'bitmapPresent'):
                vals = np.where(vals == eccodes.codes_get(h, 'missingValue'), np.nan, vals)
            uuid = str(eccodes.codes_get(h, 'uuidOfHGrid')) if eccodes.codes_is_defined(h, 'uuidOfHGrid') else ''
        finally:
            eccodes.codes_release(h)
    return vals.astype(np.float32), uuid


_ICON_MAP = {}                      # a triangle grid's id -> for each cell of the regular grid, its nearest triangle (-1: none near)
_ICON_MAP_LOCK = threading.Lock()


def _icon_regular(vals, uuid, centres):
    """Triangle values onto the regular grid, (657, 1377), rows south to north. `centres` gives the
    triangles' (lat, lon) in degrees when the map for this grid has not been made yet; made once and
    kept in icon_raw (about 3 s to make, 3.6 MB)."""
    with _ICON_MAP_LOCK:
        idx = _ICON_MAP.get(uuid)
        if idx is None:
            f = ICON_RAW / f'regrid_{uuid or "grid"}_{vals.size}.npy'
            try:
                idx = np.load(f)
                if idx.shape != (ICON_NJ * ICON_NI,) or int(idx.max()) >= vals.size:
                    raise ValueError('not this grid')
            except Exception:
                from scipy.spatial import cKDTree
                clat, clon = centres()
                if clat.size != vals.size or clon.size != vals.size:
                    raise ValueError('ICON-EU: the grid of CLAT/CLON is not the field\'s')

                def unit(lat, lon):
                    la, lo = np.radians(lat.astype(np.float64)), np.radians(lon.astype(np.float64))
                    return np.stack([np.cos(la) * np.cos(lo), np.cos(la) * np.sin(lo), np.sin(la)], axis=-1)
                lat = ICON_LAT0 + ICON_D * np.arange(ICON_NJ)
                lon = (ICON_LON0 - 360.0) + ICON_D * np.arange(ICON_NI)
                glon, glat = np.meshgrid(lon, lat)
                dist, near = cKDTree(unit(clat, clon)).query(unit(glat.ravel(), glon.ravel()), workers=-1)
                idx = np.where(dist <= 12.0 / 6371.0, near, -1).astype(np.int32)       # no triangle within 12 km: nothing there
                try:
                    ICON_RAW.mkdir(parents=True, exist_ok=True)
                    tmp = f.with_name(f'{f.stem}.{os.getpid()}.tmp.npy')
                    np.save(tmp, idx)
                    _replace(tmp, f)
                except OSError:
                    pass                                          # not kept: made again by the next process
            _ICON_MAP[uuid] = idx
    out = vals[np.maximum(idx, 0)]
    if (idx < 0).any():
        out = np.where(idx < 0, np.float32(np.nan), out)
    return out.reshape(ICON_NJ, ICON_NI).astype(np.float32)


def _icon_listing():
    """Every ICON-EU run on DWD's server, newest first, with the steps it has published: those whose
    2 m temperature file is over two minutes old (a step's fields all arrive within about 30 s of
    each other). One listing a minute, shared by both ICON entries."""
    with _ICON_LIST_LOCK:
        if _ICON_LIST['runs'] is not None and time.time() - _ICON_LIST['at'] < 60:
            return _ICON_LIST['runs']
        now = datetime.now(timezone.utc)
        try:
            index = get(f'{DWD_ICON}/T_2M/r/', tries=3, timeout=30).decode('utf-8', 'replace')
        except Exception as e:
            raise OSError(f'DWD open data is not answering ({e})') from None
        names = sorted(set(_ICON_RUN.findall(index)))[-10:]
        if not names:
            raise OSError('DWD open data lists no ICON-EU run')

        def page(name):
            try:
                return get(f'{DWD_ICON}/T_2M/r/{name}%3A00/s/', tries=3, timeout=30).decode('utf-8', 'replace')
            except Exception:
                return ''
        with cf.ThreadPoolExecutor(8) as ex:
            pages = list(ex.map(page, names))
        runs = {}
        for name, txt in zip(names, pages):
            run = datetime.strptime(name, '%Y-%m-%dT%H').replace(tzinfo=timezone.utc)
            for m in _ICON_ROW.finditer(txt):
                at = datetime(int(m[4]), _MONTHS.get(m[3], 1), int(m[2]), int(m[5]), int(m[6]), int(m[7]), tzinfo=timezone.utc)
                if (now - at).total_seconds() >= 120:
                    runs.setdefault(run, set()).add(int(m[1]))
        if not any(pages):
            raise OSError('DWD open data is not answering')
        out = sorted(((r, sorted(s)) for r, s in runs.items() if 0 in s), reverse=True)
        _ICON_LIST.update(at=time.time(), runs=out)
        return out


GETTING_S = 90.0                              # a file another worker has been fetching for longer than this is fetched here as well


def _being_fetched(p, claim):
    """(the file, False) where the other map's worker had it or was fetching it just now; else (None, whether it is claimed for this one).

    Both maps of ICON-EU are made from the same files at the same time, by a worker each. On the evening of 29 Dec 2026 DWD's server gave
    0.2 to 0.4 MB/s a connection while the 18 UTC run came out, 3 to 5 s a file, and each file was asked for twice."""
    t0 = time.time()
    while time.time() - t0 < GETTING_S:
        try:
            p.parent.mkdir(parents=True, exist_ok=True)
            os.close(os.open(claim, os.O_CREAT | os.O_EXCL | os.O_WRONLY))
            held = True
        except FileExistsError:
            held = False
        except OSError:
            return None, False                                    # nothing can be kept here: fetched all the same
        try:
            blob = p.read_bytes()                                 # it came in between
            if held:
                claim.unlink(missing_ok=True)
            return blob, False
        except OSError:
            pass
        if held:
            return None, True
        try:
            if time.time() - claim.stat().st_mtime > GETTING_S:   # left behind by one that was stopped
                claim.unlink(missing_ok=True)
        except OSError:
            pass                                                  # done or given up this moment: looked at again
        time.sleep(0.1)
    return None, False


# ICON's present weather (WMO ww) -> the weather symbols' codes (derived.py WX_NAMES): 0 clear,
# 1 partly cloudy, 2 cloudy, 3 overcast, 4 fog, 5 drizzle, 6/7/8 light/moderate/heavy rain, 9 sleet,
# 10/11/12 light/moderate/heavy snow, 13 thunderstorm, 14 hail
WW_WX = {0: 0, 1: 1, 2: 2, 3: 3, 45: 4, 48: 4, 51: 5, 53: 5, 55: 5, 56: 5, 57: 5, 61: 6, 63: 7, 65: 8, 66: 6, 67: 7,
         68: 9, 69: 9, 71: 10, 73: 11, 75: 12, 77: 10, 80: 6, 81: 7, 82: 8, 83: 9, 84: 9, 85: 10, 86: 12, 95: 13, 96: 14, 99: 14}
# ww -> the precipitation types ECMWF codes (derived.typed_rate): only what ww alone can say; the
# rest is rain, sleet or snow by the share of the step's precipitation that fell as snow
WW_TYPE = {56: 12, 57: 12, 66: 3, 67: 3, 96: 10, 99: 10}
WW_PRECIP = {51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 68, 69, 71, 73, 75, 77, 80, 81, 82, 83, 84, 85, 86, 95, 96, 99}
_K = lambda a: a - 273.15                     # noqa: E731
_SAME = lambda a: a                           # noqa: E731

try:
    from numba import njit as _njit
except Exception:                             # no numba: ICON._vote falls back on numpy
    _njit = None
_vote_kernel = None
if _njit:
    @_njit(cache=True, nogil=True)
    def _vote_kernel(a, fj, fi):
        """For each display cell (fractional row fj, column fi in a), the code of the four cells round
        it with the most bilinear weight; NaN off the grid."""
        ny, nx = a.shape
        out = np.empty(fj.size, np.float32)
        for k in range(fj.size):
            y, x = fj[k], fi[k]
            if not (y >= 0.0 and y <= ny - 1 and x >= 0.0 and x <= nx - 1):
                out[k] = np.nan
                continue
            j0 = min(int(np.floor(y)), ny - 2)
            i0 = min(int(np.floor(x)), nx - 2)
            ty, tx = y - j0, x - i0
            c0, c1, c2, c3 = a[j0, i0], a[j0, i0 + 1], a[j0 + 1, i0], a[j0 + 1, i0 + 1]
            w0, w1, w2, w3 = (1 - ty) * (1 - tx), (1 - ty) * tx, ty * (1 - tx), ty * tx
            best, top = c0, -1.0
            for c in (c0, c1, c2, c3):
                s = (w0 if c0 == c else 0.0) + (w1 if c1 == c else 0.0) + (w2 if c2 == c else 0.0) + (w3 if c3 == c else 0.0)
                if s > top:
                    best, top = c, s
            out[k] = best
        return out


class ICON:
    id, label, res_km = 'icon', 'DWD ICON-EU', 6.5
    OWN_WX = True                             # its weather symbols come from its own present weather (job.py)
    # fields taken as they are, converted on the model's grid: key -> (DWD name, conversion)
    DIRECT = {
        't2': ('T_2M', _K), 'td2': ('TD_2M', _K), 'rh2': ('RELHUM_2M', _SAME), 'q2': ('QV_2M', lambda a: a * 1000.0),
        'tskin': ('T_G', _K), 'mslp': ('PMSL', lambda a: a / 100.0), 'sp': ('PS', lambda a: a / 100.0),
        'gust10': ('VMAX_10M', lambda a: a * MPH), 'tcc': ('CLCT', _SAME), 'lcc': ('CLCL', _SAME), 'mcc': ('CLCM', _SAME),
        'hcc': ('CLCH', _SAME), 'cape_ml': ('CAPE_ML', lambda a: np.maximum(a, 0)),
        'cape_con': ('CAPE_CON', lambda a: np.maximum(a, 0)), 'cin_ml': ('CIN_ML', lambda a: np.where(a < -900, np.nan, -np.abs(a))),
        'lpi': ('LPI_CON_MAX', lambda a: np.maximum(a, 0)), 'pw': ('TQV', _SAME), 'cloud_water': ('TQC', _SAME),
        'cloud_ice': ('TQI', _SAME), 'col_rain': ('TQR', _SAME), 'col_snow': ('TQS', _SAME), 'hpbl': ('MH', _SAME),
        'frz': ('HZEROCL', lambda a: np.maximum(a, 0)), 'snow_line': ('SNOWLMT', lambda a: np.where(a > 9000, np.nan, a)),
        'snow_depth': ('H_SNOW', lambda a: a * 100.0), 'snow_swe': ('W_SNOW', _SAME), 'albedo': ('ALB_RAD', _SAME),
        'sim_ir': ('SYNMSG_BT_CL_IR10.8', _K), 'sim_wv': ('SYNMSG_BT_CL_WV6.2', _K),
        'conv_top': ('HTOP_CON', lambda a: np.where(a < -400, np.nan, a)), 'precip_total': ('TOT_PREC', _SAME),
    }
    # totals since T+0 (several summed): the running totals as they are, the rates differenced in job.py
    TOTALS = {'snow_total': ('SNOW_GSP', 'SNOW_CON'), 'conv_total': ('RAIN_CON', 'SNOW_CON'), 'runoff_total': ('RUNOFF_S', 'RUNOFF_G'),
              'precip_rate': ('TOT_PREC',), 'rain_rate': ('RAIN_GSP', 'RAIN_CON'), 'snow_rate': ('SNOW_GSP', 'SNOW_CON'),
              'conv_rain': ('RAIN_CON',)}
    # means since T+0 (W/m2, positive downwards) -> energy since T+0 (J/m2), differenced in job.py into each step's mean; sign
    # turned for the outgoing ones (the upward heat fluxes, the longwave leaving the top of the atmosphere)
    MEANS = {'sw_down': (('ASWDIR_S', 'ASWDIFD_S'), 1), 'sw_direct': (('ASWDIR_S',), 1), 'sw_diffuse': (('ASWDIFD_S',), 1),
             'lw_net': (('ATHB_S',), 1), 'olr': (('ATHB_T',), -1), 'shf': (('ASHFL_S',), -1), 'lhf': (('ALHFL_S',), -1)}
    # pressure levels: key -> (DWD name, level hPa, conversion)
    LEVEL = {
        't925': ('T', 925, _K), 't850': ('T', 850, _K), 't700': ('T', 700, _K), 't500': ('T', 500, _K), 't300': ('T', 300, _K),
        'z850': ('FI', 850, lambda a: a / 98.0665), 'z500': ('FI', 500, lambda a: a / 98.0665),
        'rh925': ('RELHUM', 925, _SAME), 'rh850': ('RELHUM', 850, _SAME), 'rh700': ('RELHUM', 700, _SAME), 'rh500': ('RELHUM', 500, _SAME),
        'w700': ('OMEGA', 700, _SAME), 'w500': ('OMEGA', 500, _SAME),
        'cloud850': ('CLC', 850, _SAME), 'cloud700': ('CLC', 700, _SAME), 'cloud500': ('CLC', 500, _SAME), 'cloud300': ('CLC', 300, _SAME),
    }
    WINDS = {'wind925': 925, 'wind850': 850, 'wind700': 700, 'wind500': 500, 'wind300': 300, 'wind250': 250, 'wind200': 200}
    # soil temperature levels (cm) and moisture layers: key -> (layer tops, total depth in m)
    SOIL_T = {'soil_t': 2, 'soil_t18': 18, 'soil_t54': 54, 'soil_t162': 162}
    SOIL_M = {'soil_m': ((0, 1, 3), 0.09), 'soil_m27': ((9,), 0.18), 'soil_m81': ((27,), 0.54)}
    # (no visibility since 3 Dec 2026: DWD's new open data does not carry ICON-EU's VIS, so the layer and its
    # fog map are gone here, and the MWUK SHORT's visibility is the UKV's alone: mix.py)
    variables = [
        'precip_rate', 'rain_rate', 'conv_rain', 'precip_total', 'conv_total', 'ptype', 'col_rain', 'runoff_total',
        't2', 't2max6', 't2min6', 'td2', 'rh2', 'q2', 'tskin', 'feels', 'windchill',
        'wind10', 'wdir10', 'gust10', 'gust_peak', 'mslp', 'sp',
        'tcc', 'lcc', 'mcc', 'hcc', 'cloud850', 'cloud700', 'cloud500', 'cloud300', 'cloud_base', 'cloud_water',
        'cloud_ice', 'sim_ir', 'sim_wv', 'wx',
        'cape_ml', 'cape_con', 'cin_ml', 'li', 'kindex', 'lpi', 'conv_base', 'conv_top', 'thermal_top', 'pw', 'hpbl',
        'snow_rate', 'frozen_pct', 'snow_total', 'snow_acc', 'snow_depth', 'snow_swe', 'snow_line', 'frz', 'col_snow',
        'wbpt850', 't925', 't850', 't700', 't500', 't300', 'z850', 'z500', 'thick', 'rh925', 'rh850', 'rh700', 'rh500',
        'wind925', 'wind850', 'wind700', 'wind500', 'wind300', 'wind250', 'wind200', 'w700', 'w500', 'vort500',
        'sw_down', 'sw_direct', 'sw_diffuse', 'lw_net', 'olr', 'shf', 'lhf', 'albedo',
        'soil_t', 'soil_t18', 'soil_t54', 'soil_t162', 'soil_m', 'soil_m27', 'soil_m81', 'orog']

    def __init__(self):
        self._lock = threading.Lock()
        self._frac = None
        self._static = {}
        self._inflight = {}

    def schedule(self, run):
        return list(range(0, 79)) + list(range(81, 121, 3)) if run.hour % 6 == 0 else list(range(0, 52))

    def runs(self, n=None):
        out = []
        for r, steps in _icon_listing():
            if out and (len(out) >= n if n is not None else (out[0][0] - r).total_seconds() > RUN_WINDOW_H * 3600):
                break
            out.append((r, steps))
        return out

    # ── one field from DWD (or the copy kept on D:) ──
    def _msg(self, run, step, name, kind='single-level', lev=None):
        """A field's GRIB message. Fetched once: kept in icon_raw, and two threads wanting the same
        file at once share one download, as do the workers of the two maps (_being_fetched)."""
        if kind == 'time-invariant':
            p = ICON_RAW / f'static_{name}.grib2'                 # the model's hills and land never change
            url = _icon_url(run, 0, name)
        else:
            lv = f'{lev}_' if lev is not None else ''
            p = ICON_RAW / f'{run:%Y%m%d%H}' / f'{kind}_{step:03d}_{lv}{name}.grib2'
            url = _icon_url(run, step, name, kind, lev)
        try:
            return p.read_bytes()
        except OSError:
            pass
        with self._lock:
            ev = self._inflight.get(p)
            mine = ev is None
            if mine:
                ev = self._inflight[p] = threading.Event()
        if not mine:
            ev.wait(240)
            try:
                return p.read_bytes()
            except OSError:
                pass                                              # that fetch failed: try again here
        claim = p.with_name(f'{p.name}.getting')
        ours = False
        try:
            theirs, ours = _being_fetched(p, claim)
            if theirs is not None:
                return theirs
            blob = get(url, tries=4, timeout=120)
            try:
                p.parent.mkdir(parents=True, exist_ok=True)
                tmp = p.with_name(f'{p.name}.{os.getpid()}.{threading.get_ident()}.tmp')
                tmp.write_bytes(blob)
                _replace(tmp, p)
            except OSError:
                pass                                              # not kept: the next layer fetches it again
            return blob
        finally:
            if ours:
                try:
                    claim.unlink(missing_ok=True)
                except OSError:
                    pass
            if mine:
                with self._lock:
                    self._inflight.pop(p, None)
                ev.set()

    def _native(self, run, step, name, kind='single-level', lev=None):
        """A field on ICON's own grid, (657, 1377) float32, rows south to north."""
        vals, uuid = _icon_cells(self._msg(run, step, name, kind, lev))
        if vals.size == ICON_NJ * ICON_NI:                        # a file kept from before 3 Dec 2026: DWD's own regular grid
            return vals.reshape(ICON_NJ, ICON_NI)
        return _icon_regular(vals, uuid, lambda: (_icon_cells(self._msg(run, 0, 'CLAT', 'time-invariant'))[0],
                                                  _icon_cells(self._msg(run, 0, 'CLON', 'time-invariant'))[0]))

    def _const(self, run, name):
        """A time-invariant field (HSURF the model's ground height, FR_LAND its land share): any run's."""
        if name not in self._static:
            last = None
            for r in [run] + [x for x, _ in (_ICON_LIST['runs'] or []) if x != run]:
                try:
                    self._static[name] = self._native(r, 0, name, 'time-invariant')
                    break
                except Exception as e:
                    last = e
            else:
                raise FileNotFoundError(f'ICON-EU {name}: {last}')
        return self._static[name]

    # ── onto the display grid ──
    def _geo(self):
        with self._lock:
            if self._frac is None:
                lats = ICON_LAT0 + ICON_D * np.arange(ICON_NJ)
                lons = ICON_LON0 + ICON_D * np.arange(ICON_NI)
                fj, fi, _ = regular_frac(lats, lons)
                out = (fi < 0) | (fi > ICON_NI - 1) | (fj < 0) | (fj > ICON_NJ - 1)
                self._off = out.reshape(NY, NX)
                self._frac = (fj, fi, False)                     # a regional grid: never wraps round the globe
        return self._frac

    def _disp(self, a):
        """Smoothly onto the display grid (clamped cubic, as the other models); nothing outside ICON-EU's area."""
        out = smooth_sample(np.asarray(a, np.float32), self._geo())
        out[self._off] = np.nan
        return out

    def _vote(self, a):
        """A code field (present weather) onto the display grid. Codes are never blended: of the four
        ICON cells round each display cell, the code with the most (bilinear) weight wins, which
        rounds the edges between codes; taking the nearest cell drew 6.5 km blocks on the 2 km grid."""
        fj, fi, _ = self._geo()
        if _vote_kernel is not None:                              # compiled: ~1 s a frame in numpy on a busy PC
            return np.where(self._off, np.nan, _vote_kernel(np.ascontiguousarray(a, np.float32), fj, fi).reshape(NY, NX)).astype(np.float32)
        j0 = np.clip(np.floor(fj).astype(np.int64), 0, ICON_NJ - 2)
        i0 = np.clip(np.floor(fi).astype(np.int64), 0, ICON_NI - 2)
        ty, tx = np.clip(fj - j0, 0, 1), np.clip(fi - i0, 0, 1)
        a = np.asarray(a, np.float32)
        codes = (a[j0, i0], a[j0, i0 + 1], a[j0 + 1, i0], a[j0 + 1, i0 + 1])
        ws = ((1 - ty) * (1 - tx), (1 - ty) * tx, ty * (1 - tx), ty * tx)
        best, top = codes[0], np.full(fj.shape, -1.0)
        for c in codes:
            score = sum(np.where(c2 == c, w, 0.0) for c2, w in zip(codes, ws))
            take = score > top
            best, top = np.where(take, c, best), np.where(take, score, top)
        return np.where(self._off, np.nan, best.reshape(NY, NX)).astype(np.float32)

    def field(self, run, h, var, prev_h, prev_raw=None):
        F = lambda name, step=h: self._native(run, step, name)                         # noqa: E731
        P = lambda name, lev: self._native(run, h, name, 'pressure-level', lev)        # noqa: E731
        D = self._disp
        if var in self.DIRECT:
            name, conv = self.DIRECT[var]
            return D(conv(F(name)))
        if var in self.TOTALS:                                    # kg m-2 since T+0, which is mm
            return D(sum(F(n) for n in self.TOTALS[var]))
        if var in self.MEANS:
            names, sign = self.MEANS[var]
            return D(sign * sum(F(n) for n in names)) * (h * 3600.0)
        if var in self.LEVEL:
            name, lev, conv = self.LEVEL[var]
            return D(conv(P(name, lev)))
        if var in self.WINDS:
            lev = self.WINDS[var]
            return D(np.hypot(P('U', lev), P('V', lev)) * MPH)
        if var in ('wind10', 'wdir10', 'feels', 'windchill'):
            u, v = F('U_10M'), F('V_10M')
            if var == 'wdir10':                                   # a direction: from its components, sampled apart
                return _wdir(D(u), D(v))
            w = D(np.hypot(u, v) * MPH)
            if var == 'wind10':
                return w
            t = D(_K(F('T_2M')))
            return _windchill(t, w) if var == 'windchill' else _feels(t, D(_K(F('TD_2M'))), w)
        if var in ('t2max6', 't2min6'):                           # whole 6-hour extremes at T+6, 12, 18 ...
            if not h or h % 6:
                raise KeyError(f'{var} is a 6-hour value: none at T+{h}')
            return D(_K(F('TMAX_2M' if var == 't2max6' else 'TMIN_2M')))
        if var in ('cloud_base', 'conv_base', 'thermal_top', 'orog'):
            hs = self._const(run, 'HSURF')
            if var == 'orog':
                return D(hs)
            if var == 'cloud_base':                               # the ceiling (broken cloud or more), above the ground;
                a = F('CEILING')                                  # 'none' comes as ~15-20 km, so anything over 12 km is none
                return D(np.where(a >= 12000, np.nan, np.maximum(a - hs, 0)))
            if var == 'conv_base':
                a = F('HBAS_CON')
                return D(np.where(a < -400, np.nan, np.maximum(a - hs, 0)))
            a = F('HTOP_DC')                                      # 0 (or below the hills) where there are no thermals
            return D(np.where(a > hs + 20, a, np.nan))
        if var in self.SOIL_T or var in self.SOIL_M:
            land = self._const(run, 'FR_LAND') >= 0.5
            if var in self.SOIL_T:
                a = _K(self._native(run, h, 'T_SO', 'soil-level', self.SOIL_T[var]))
            else:                                                 # water in the layers (kg/m2) -> volumetric %
                tops, depth = self.SOIL_M[var]
                a = sum(self._native(run, h, 'W_SO', 'soil-level', t) for t in tops) / (depth * 10.0)
            return D(np.where(land, a, np.nan))
        if var == 'thick':
            return D((P('FI', 500) - P('FI', 1000)) / 98.0665)
        if var == 'vort500':
            return D(self._vorticity(P('U', 500), P('V', 500)) * 1e5)
        if var == 'wbpt850':
            t, rh = P('T', 850), P('RELHUM', 850)
            return D(_theta_w(_theta_e(t, _q_from_rh(t - 273.15, rh, 850.0), 850.0)))
        if var == 'kindex':
            return D(_kindex(_K(P('T', 850)), _K(P('T', 700)), _K(P('T', 500)), P('RELHUM', 850), P('RELHUM', 700)))
        if var == 'li':
            return D(_lifted_index(_K(F('T_2M')), _K(F('TD_2M')), F('PS') / 100.0, _K(P('T', 500))).astype(np.float32))
        if var == 'wx':
            # what falls (and fog, thunder) from ICON's present weather; the sky from its total cloud by
            # the thresholds every model's symbols use (derived.weather_type): ICON's own cloud classes
            # (ww 0-3) change from cell to cell in broken cloud and speckled the map
            ww = self._vote(F('WW'))
            lut = np.zeros(100, np.float32)
            for code, wx in WW_WX.items():
                lut[code] = wx
            ok = np.isfinite(ww)
            w = np.clip(np.nan_to_num(ww), 0, 99).astype(np.int64)
            c = np.nan_to_num(D(F('CLCT')))
            sky = np.select([c >= 87.5, c >= 55, c >= 20], [3, 2, 1], 0)
            return np.where(ok, np.where(w <= 3, sky, lut[w]), np.nan).astype(np.float32)
        if var in ('ptype', 'frozen_pct'):
            if not h or prev_h is None:
                return np.zeros((NY, NX), np.float32) if var == 'ptype' else np.full((NY, NX), np.nan, np.float32)
            dp = np.maximum(F('TOT_PREC') - F('TOT_PREC', prev_h), 0)
            ds = np.maximum(F('SNOW_GSP') + F('SNOW_CON') - F('SNOW_GSP', prev_h) - F('SNOW_CON', prev_h), 0)
            share = np.where(dp > 1e-6, np.clip(ds / np.maximum(dp, 1e-6), 0, 1), 0)
            if var == 'frozen_pct':
                return np.where(D(dp) >= 0.1, 100.0 * D(share), np.nan).astype(np.float32)
            from .derived import SLEET_SHARE, SNOW_SHARE, typed_rate
            share, rate = D(share), D(dp / (h - prev_h))
            code = np.select([share >= SNOW_SHARE, share >= SLEET_SHARE], [5, 7], 1)
            ww = np.nan_to_num(self._vote(F('WW')), nan=0).astype(np.int64)
            for w, c in WW_TYPE.items():                          # freezing drizzle and rain, hail: ww's own word
                code = np.where(ww == w, c, code)
            return typed_rate(rate, code)
        raise KeyError(f'{var} is not an ICON-EU layer')

    @staticmethod
    def _vorticity(u, v):
        """Relative vorticity (1/s) on the 0.0625° grid, lightly smoothed (one cell)."""
        from scipy import ndimage
        R, d = 6371000.0, np.radians(ICON_D)
        lat = np.radians(ICON_LAT0 + ICON_D * np.arange(ICON_NJ))[:, None]
        zeta = np.gradient(v, axis=1) / (R * np.cos(lat) * d) - np.gradient(u, axis=0) / (R * d) + u * np.tan(lat) / R
        return ndimage.gaussian_filter(zeta, 1.0)


class ICONEurope(ICON):
    """The same model on the wide grid (Europe, the eastern Atlantic, North Africa): ICON-EU's own
    area, nothing west of 23.5 W or north of 70.5 N. Its files are the UK view's, read from D:."""
    id, label = 'icon_europe', 'DWD ICON-EU (Europe)'


from .mix import MixModel                                    # noqa: E402  (MyWeatherUK's UKV + ICON-EU blend)
from .models_more import DIFFERENCED_MORE, MODELS_MORE, SOURCES_MORE, VARIABLES_MORE   # noqa: E402  (AIGFS, GDPS, MEPS...: 15 Nov 2026)
for _k, _v in VARIABLES_MORE.items():
    VARIABLES.setdefault(_k, _v)
MODELS = {m.id: m for m in (UKV(), MOGlobal(), ECMWF(), AIFS(), GFS(), GEFSMean(), GEFSAerosol(), ICON(), ICONEurope(), MixModel(), *MODELS_MORE)}
# the snow risk as a conditions index (mdata/derived.py), for the UKV, ICON-EU and the AIFS (the Mix lists its own)
from .derived import SNOW_COND_MADE                          # noqa: E402
UKV.variables = UKV.variables + ['snow_cond']
ICON.variables = ICON.variables + ['snow_cond']
AIFS.variables = AIFS.variables + ['snow_cond']              # 29 Dec 2026
UKV.made = ICON.made = {'snow_cond': SNOW_COND_MADE}
AIFS.made = {'snow_cond': SNOW_COND_MADE, 'soil_m': 2}       # its soil 2: no longer dry along every coast (29 Dec 2026: AIFS._soil_water)
ICONEurope.variables = ICON.variables
SOURCES = {
    'ukv': 'Met Office UKV 2 km — AWS open data (uk-deterministic-2km)',
    'mo_global': 'Met Office Global 10 km — AWS open data (global-deterministic-10km)',
    'ifs': "ECMWF IFS 0.25° — ECMWF open data (ECMWF's Google Cloud copy; the AWS copy as fallback)",
    'aifs': "ECMWF AIFS 0.25° — ECMWF open data (ECMWF's Google Cloud copy; the AWS copy as fallback)",
    'gfs': 'NOAA GFS 0.25° — AWS open data (noaa-gfs-bdp-pds); waves from GFS-Wave (WAVEWATCH III)',
    'gefs_mean': 'NOAA GEFS 0.5° ensemble mean of 31 members, to 16 days — AWS open data (noaa-gefs-pds)',
    'gefs_aer': 'NOAA GEFS-Aerosols 0.25°: dust, smoke, sea salt and fine particles — AWS open data (noaa-gefs-pds, chem)',
    'icon': 'DWD ICON-EU 0.0625° (6.5 km) — Source: Deutscher Wetterdienst (DWD open data, opendata.dwd.de)',
    'icon_europe': 'DWD ICON-EU 0.0625° (6.5 km), its whole area — Source: Deutscher Wetterdienst (DWD open data, opendata.dwd.de)',
    'mix': 'MWUK SHORT: MyWeatherUK blend of the Met Office UKV 2 km (AWS) and DWD ICON-EU 6.5 km (Deutscher Wetterdienst), on the UKV grid',
    **SOURCES_MORE,
}
# MWUK Consensus (mdata/consensus.py, 16 Nov 2026): the middle of nine models, on the UKV's grid
try:
    from .consensus import SOURCE_CONS, VARIABLES_CONS, ConsensusModel   # noqa: E402
    for _k, _v in VARIABLES_CONS.items():
        VARIABLES.setdefault(_k, _v)
    MODELS['consensus'] = ConsensusModel()
    SOURCES['consensus'] = SOURCE_CONS
except Exception:                                    # noqa: BLE001  (never at the cost of the other models)
    pass
# MWUK and MWUK SHORT over the whole of Europe (mdata/europe.py, 25 Dec 2026), on the wide grid
try:
    from .europe import SOURCE_CONS_EU, SOURCE_SHORT_EU, ConsensusEurope, ShortEurope   # noqa: E402
    MODELS['consensus_eu'] = ConsensusEurope()
    MODELS['mix_eu'] = ShortEurope()
    SOURCES['consensus_eu'], SOURCES['mix_eu'] = SOURCE_CONS_EU, SOURCE_SHORT_EU
except Exception:                                    # noqa: BLE001
    pass
# Storm replays (mdata/replays.py, 16 Nov 2026): the GFS runs from just before famous storms, from the archive
try:
    from .replays import SOURCE_REPLAY, Replay   # noqa: E402
    MODELS['replay'] = Replay()
    SOURCES['replay'] = SOURCE_REPLAY
except Exception:                                    # noqa: BLE001
    pass
# variables whose frames are differences of an accumulation between consecutive steps
DIFFERENCED = {('ifs', 'precip_rate'), ('aifs', 'precip_rate'), ('ifs', 'sw_down'), ('aifs', 'sw_down'),
               ('ifs', 'lw_down'), ('aifs', 'lw_down'), ('ifs', 'olr'),
               ('aifs', 'snow_rate'), ('aifs', 'rain_rate'), ('aifs', 'conv_rain')}
# ICON-EU: its rates from its totals since T+0, its radiation and heat fluxes from their means since T+0
DIFFERENCED |= {(m, v) for m in ('icon', 'icon_europe') for v in ('precip_rate', 'rain_rate', 'snow_rate', 'conv_rain', 'sw_down', 'sw_direct',
                                                                 'sw_diffuse', 'lw_net', 'olr', 'shf', 'lhf')}
DIFFERENCED |= DIFFERENCED_MORE                             # MEPS: its rates from its totals
# of those, the ones that are mm since the start, differenced into mm/h
RATE_DIFF = {'precip_rate', 'snow_rate', 'rain_rate', 'conv_rain'}
# running totals made in job.py from 6-hour buckets (the GEFS mean's APCP: 0-3, 0-6, 6-9, 6-12, ...)
BUCKET_CHAIN = {('gefs_mean', 'precip_total'), ('gefs_mean', 'snow_total')}
# a running snowfall total built in job.py from a running precipitation total and the frozen share
SNOW_CHAIN = {('gfs', 'snow_total')}
# made from another layer of the same run, step after step: the new snow that settles from the snow that lies (job.py `settled`)
ALIASES = {'snow_acc': 'snow_depth'}

# layers made from other layers (mdata/recipes.py, 15 Nov 2026): registered here, and given to every
# model whose own layers allow them (made in job.py from those layers' frames: no downloads)
from .recipes import RECIPES, add_recipes                    # noqa: E402
for _v, (_ins, _fn, _meta) in RECIPES.items():
    if _meta and _v not in VARIABLES:
        VARIABLES[_v] = _meta
RECIPE_ADDED = add_recipes(MODELS.values())

# the snow that lies and settles is made another way since 30 Dec 2026 (mdata/lying.py): the numbers of the plain models' layers (our own models
# have them in `made`)
from . import lying as _lying                                # noqa: E402
for _m in MODELS.values():
    if not isinstance(getattr(type(_m), 'made', None), property):
        _way = _lying.made(_m.id, _m.variables)
        if _way:
            _m.made = {**(getattr(_m, 'made', None) or {}), **_way}
