/* ════════════════════════════════════════════════════════════════════════════
   TCM NOVA — the thunderstorm model page.
   ────────────────────────────────────────────────────────────────────────────
   Laid out like the TCM V3 page (header bar, hero risk banner, days + hazards
   on the left, tabbed map panel on the right) but every number comes from the
   NOVA runs served by server/tcmNova.js — nothing from Open-Meteo.

   Three products, never mixed:
     TCM Main Run    2 km, 03/09/15/21 UK time, AWS multi-model blend, for the UK and Ireland
     the same for Europe (`europe`), 10 km: an engine of its own (tools/tcm-nova/nova/europe/), picked with the area switch
     TCM Hyper-Short 1.5 km, a run for every radar picture, 24 h ahead: radar, lightning, the latest UKV
   Switching product changes the API path the page reads from, not just a label.
   The map timeline shows VALID times; the run on show is named apart from them
   ("Latest run: 15:00 today"), and a run still to come only under Run status.
   Any run there has been can be picked (components/tcm/runList.jsx, lib/novaRuns.js).
   The day or hour on the map, the layer and the run stay as they are when the run or
   the area is changed, where the other one has them.
   The page itself (header, days, columns, map) is components/tcm/novaShell.jsx,
   shared with MWUK FROST's view (TCMFrost.jsx).
   ════════════════════════════════════════════════════════════════════════════ */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import L from 'leaflet';
import { runWhen } from '@/lib/runWords';
import { SHADES, SPANS, paintStrikes, strikeWords } from '@/lib/stormStrikes';
import { useStormStrikes, useStrikeLayer } from '@/components/tcm/strikeOverlay';
import { AREAS, areaOf } from '@/lib/stormArea';
import { EUROPE_LAYERS, EUROPE_LAYER_GROUPS, INGREDIENTS } from '@/components/tcm/europeLayers';
import {
  HyperHow, HyperTrack, PlaceBars, PlayButton, barsOf, lookOf, placeWords, tracksNow, useHyperClock, useHyperMap, useHyperPlace, useHyperPlay, useHyperRead, useHyperWords, useStormTracks,
} from '@/components/tcm/hyperView';
import { momentsOf } from '@/lib/hyperRun';
import {
  T, MONO, card, pill, btn, SectionTitle, HeaderBar, runLine, DayTabs, HeadlineCard, Columns, DayList, LayerList, TabRow,
  WholeDayBar, TimeBar, useAreaMap, MAP_BOX, putOverlay,
} from '@/components/tcm/novaShell';
import { PastRun, RunButton } from '@/components/tcm/runList';
import { anyTime, isChance, meansDay } from '@/lib/novaChance';
import { frameNear, idAt, listRuns, newestRun, novaFetch, olderRuns, openRun, readField, runKey, sameRun, timeOf } from '@/lib/novaRuns';
import { LEVELS } from '@/lib/tcmApp';
import {
  CloudLightning, Zap, CloudRain, Wind, Tornado, Snowflake, AlertTriangle,
  Layers, Clock, Database, Activity, Map as MapIcon, Info, RefreshCw, TrendingUp,
  CalendarRange, Download, X, MapPin, Route, Loader2,
} from 'lucide-react';

const PRODUCTS = {
  main: { label: 'TCM Main Run', res: '2 km', area: 'uk', blurb: 'Four runs a day · 7 models at 2 km, with a low-CAPE lightning index and the UKV’s own lightning' },
  europe: { label: 'TCM Main Run', res: '10 km', area: 'europe', blurb: 'Four runs a day · five models and four ensembles, with the ground, the season and the usual lightning of every part of Europe' },
  hyper: { label: 'TCM Hyper-Short', res: '1.5 km', area: 'uk', blurb: 'A new run every 15 minutes · radar and lightning, handing over to the latest UKV · 24 hours ahead' },
};

/* hazards shown in the left column: field, label, icon */
const HAZARDS = [
  { f: 'p_thunder', label: 'Thunderstorm', icon: CloudLightning },
  { f: 'p_lightning', label: 'Lightning within 10 km', icon: Zap },
  { f: 'p_hail', label: 'Hail', icon: Snowflake },
  { f: 'p_wind_damaging', label: 'Damaging wind', icon: Wind },
  { f: 'p_supercell', label: 'Supercell', icon: Activity },
  { f: 'p_tornado_env', label: 'Tornado environment', icon: Tornado },
  { f: 'p_heavy_rain', label: 'Heavy rain', icon: CloudRain },
  { f: 'p_severe', label: 'Severe (any)', icon: AlertTriangle },
];

/* palettes: [value, rgba] stops; kind 'p' = probability 0..1 */
/* One continuous ramp with opacity that levels off: high values deepen in hue instead of
   turning into an opaque block, so the basemap and the surrounding bands stay readable and
   the top band blends out of the red rather than jumping to a flat purple. */
const PROB = [[0.02, [56, 189, 248, 0]], [0.05, [56, 189, 248, 95]], [0.15, [74, 222, 128, 135]], [0.3, [250, 204, 21, 155]],
  [0.45, [249, 115, 22, 168]], [0.6, [239, 68, 68, 176]], [0.75, [219, 39, 119, 182]], [0.9, [192, 38, 211, 186]]];
const LAYERS = {
  p_thunder: { label: 'Thunderstorm probability', unit: '%', stops: PROB, pct: true },
  p_lightning: { label: 'Lightning within 10 km', unit: '%', stops: PROB, pct: true },
  p_hail: { label: 'Hail ≥2 cm probability', unit: '%', stops: PROB, pct: true },
  p_hail_any: { label: 'Hail of any size, at the place', unit: '%', pct: true, stops: [[0.005, [186, 230, 253, 0]], [0.01, [125, 211, 252, 130]], [0.02, [59, 130, 246, 165]], [0.04, [99, 102, 241, 190]], [0.07, [168, 85, 247, 210]], [0.12, [219, 39, 119, 225]]] },
  p_hail_sig: { label: 'Large hail ≥4 cm probability', unit: '%', stops: PROB, pct: true },
  p_wind_damaging: { label: 'Damaging gust probability', unit: '%', stops: PROB, pct: true },
  p_downburst: { label: 'Downburst probability', unit: '%', stops: PROB, pct: true },
  p_supercell: { label: 'Supercell probability', unit: '%', stops: PROB, pct: true },
  p_tornado_env: { label: 'Tornado-environment probability', unit: '%', stops: PROB, pct: true },
  p_heavy_rain: { label: 'Heavy rain probability', unit: '%', stops: PROB, pct: true },
  p_training: { label: 'Cell-training probability', unit: '%', stops: PROB, pct: true },
  p_severe: { label: 'Severe-weather probability', unit: '%', stops: PROB, pct: true },
  p_initiation: { label: 'New storms: chance up since the time before', unit: '%', stops: PROB, pct: true },
  p_ci_orographic: { label: 'Orographic initiation (terrain part)', unit: '%', stops: PROB, pct: true },
  p_rain: { label: 'Chance of rain', unit: '%', stops: PROB, pct: true },
  precip: { label: 'Precipitation rate', unit: 'mm/h', stops: [[0.1, [147, 197, 253, 0]], [0.3, [96, 165, 250, 170]], [1, [37, 99, 235, 200]], [4, [250, 204, 21, 210]], [10, [249, 115, 22, 220]], [25, [220, 38, 38, 230]], [50, [168, 85, 247, 235]]] },
  precip_accum: { label: 'Accumulated precipitation', unit: 'mm', stops: [[0.5, [147, 197, 253, 0]], [2, [96, 165, 250, 160]], [10, [37, 99, 235, 195]], [25, [250, 204, 21, 205]], [50, [239, 68, 68, 220]], [100, [168, 85, 247, 230]]] },
  lightning_jump: { label: 'Lightning jump (rising flash rate)', unit: '/km²/h', stops: [[0.005, [250, 204, 21, 0]], [0.02, [250, 204, 21, 160]], [0.1, [249, 115, 22, 200]], [0.5, [220, 38, 38, 220]], [2, [168, 85, 247, 235]]] },
  flash_density: { label: 'Lightning flash density', unit: '/km²/h', stops: [[0.005, [250, 204, 21, 0]], [0.02, [250, 204, 21, 170]], [0.1, [249, 115, 22, 200]], [0.5, [220, 38, 38, 220]], [2, [168, 85, 247, 235]]] },
  hail_size_max_cm: { label: 'Max hail size estimate', unit: 'cm', stops: [[0.5, [125, 211, 252, 0]], [1, [125, 211, 252, 170]], [2, [250, 204, 21, 200]], [3, [249, 115, 22, 215]], [5, [220, 38, 38, 230]]] },
  gust_max: { label: 'Max gust estimate', unit: 'mph', mul: 2.237, stops: [[25, [148, 163, 184, 0]], [35, [125, 211, 252, 150]], [45, [250, 204, 21, 190]], [58, [249, 115, 22, 210]], [70, [220, 38, 38, 225]]] },
  mu_cape: { label: 'MUCAPE', unit: 'J/kg', stops: [[50, [254, 240, 138, 0]], [150, [254, 240, 138, 150]], [400, [251, 191, 36, 180]], [800, [249, 115, 22, 200]], [1500, [220, 38, 38, 215]], [2500, [168, 85, 247, 230]]] },
  ml_cin: { label: 'MLCIN', unit: 'J/kg', stops: [[-400, [30, 64, 175, 210]], [-200, [59, 130, 246, 180]], [-75, [147, 197, 253, 140]], [-25, [191, 219, 254, 60]], [-5, [255, 255, 255, 0]]] },
  dcape: { label: 'DCAPE', unit: 'J/kg', stops: [[200, [203, 213, 225, 0]], [400, [148, 163, 184, 150]], [700, [250, 204, 21, 190]], [1000, [249, 115, 22, 210]], [1400, [220, 38, 38, 225]]] },
  shear_0_6km: { label: '0–6 km bulk shear', unit: 'kt', mul: 1.944, stops: [[10, [203, 213, 225, 0]], [20, [125, 211, 252, 150]], [30, [74, 222, 128, 175]], [40, [250, 204, 21, 195]], [50, [249, 115, 22, 210]], [60, [220, 38, 38, 225]]] },
  srh_0_1km: { label: '0–1 km SRH', unit: 'm²/s²', stops: [[25, [203, 213, 225, 0]], [50, [125, 211, 252, 150]], [100, [250, 204, 21, 190]], [150, [249, 115, 22, 210]], [250, [220, 38, 38, 225]]] },
  scp: { label: 'Supercell composite', unit: '', stops: [[0.25, [203, 213, 225, 0]], [0.5, [125, 211, 252, 150]], [1, [250, 204, 21, 190]], [2, [249, 115, 22, 210]], [4, [220, 38, 38, 225]]] },
  stp: { label: 'Significant tornado parameter', unit: '', stops: [[0.1, [203, 213, 225, 0]], [0.3, [125, 211, 252, 150]], [0.6, [250, 204, 21, 190]], [1, [249, 115, 22, 210]], [2, [220, 38, 38, 225]]] },
  lapse_700_500: { label: '700–500 hPa lapse rate', unit: 'K/km', stops: [[5, [203, 213, 225, 0]], [6, [125, 211, 252, 140]], [6.5, [250, 204, 21, 180]], [7, [249, 115, 22, 205]], [8, [220, 38, 38, 225]]] },
  pw: { label: 'Precipitable water', unit: 'mm', stops: [[10, [203, 213, 225, 0]], [18, [125, 211, 252, 140]], [25, [74, 222, 128, 170]], [32, [250, 204, 21, 195]], [40, [220, 38, 38, 220]]] },
  wbz: { label: 'Wet-bulb zero height', unit: 'm', stops: [[500, [59, 130, 246, 160]], [1500, [125, 211, 252, 140]], [2500, [250, 204, 21, 150]], [3500, [249, 115, 22, 170]]] },
  w_oro: { label: 'Orographic ascent (terrain diag.)', unit: 'm/s', stops: [[-0.6, [59, 130, 246, 200]], [-0.15, [147, 197, 253, 120]], [-0.03, [255, 255, 255, 0]], [0.03, [255, 255, 255, 0]], [0.15, [250, 204, 21, 140]], [0.6, [220, 38, 38, 210]]] },
  windward_exposure: { label: 'Windward (+) / lee (−) exposure', unit: '', stops: [[-1, [59, 130, 246, 180]], [-0.2, [147, 197, 253, 80]], [0, [255, 255, 255, 0]], [0.2, [250, 204, 21, 80]], [1, [234, 88, 12, 190]]] },
  terrain_modulation: { label: 'Terrain modulation factor', unit: '×', stops: [[0.6, [59, 130, 246, 190]], [0.95, [147, 197, 253, 60]], [1, [255, 255, 255, 0]], [1.05, [250, 204, 21, 60]], [1.5, [234, 88, 12, 200]]] },
  uncertainty: { label: 'How far apart the models are', unit: '%', pct: true, stops: [[0.1, [74, 222, 128, 0]], [0.3, [250, 204, 21, 120]], [0.5, [249, 115, 22, 170]], [0.7, [220, 38, 38, 210]]] },
  confidence: { label: 'Forecast confidence', unit: '%', pct: true, stops: [[0, [239, 68, 68, 140]], [0.4, [250, 204, 21, 110]], [0.7, [74, 222, 128, 90]], [1, [74, 222, 128, 0]]] },
  qc_path: { label: 'Cloud liquid water path', unit: 'kg/m²', stops: [[0.01, [186, 230, 253, 0]], [0.05, [125, 211, 252, 150]], [0.2, [59, 130, 246, 185]], [0.5, [99, 102, 241, 205]], [1, [168, 85, 247, 220]], [2, [219, 39, 119, 230]]] },
  qi_path: { label: 'Cloud ice water path', unit: 'kg/m²', stops: [[0.01, [186, 230, 253, 0]], [0.05, [125, 211, 252, 150]], [0.2, [59, 130, 246, 185]], [0.5, [99, 102, 241, 205]], [1, [168, 85, 247, 220]], [2, [219, 39, 119, 230]]] },
  qg_path: { label: 'Graupel water path (GFS)', unit: 'kg/m²', stops: [[0.01, [186, 230, 253, 0]], [0.05, [125, 211, 252, 150]], [0.2, [59, 130, 246, 185]], [0.5, [99, 102, 241, 205]], [1, [168, 85, 247, 220]], [2, [219, 39, 119, 230]]] },
  qr_path: { label: 'Rain water path', unit: 'kg/m²', stops: [[0.01, [186, 230, 253, 0]], [0.05, [125, 211, 252, 150]], [0.2, [59, 130, 246, 185]], [0.5, [99, 102, 241, 205]], [1, [168, 85, 247, 220]], [2, [219, 39, 119, 230]]] },
  slw_max_gm3: { label: 'Max supercooled liquid water', unit: 'g/m³', stops: [[0.01, [186, 230, 253, 0]], [0.05, [125, 211, 252, 150]], [0.2, [59, 130, 246, 185]], [0.5, [99, 102, 241, 205]], [1, [168, 85, 247, 220]], [2, [219, 39, 119, 230]]] },
  droplet_re_um: { label: 'Cloud droplet effective radius (assumed Nd)', unit: 'µm', stops: [[4, [186, 230, 253, 120]], [8, [125, 211, 252, 160]], [12, [74, 222, 128, 180]], [16, [250, 204, 21, 200]], [22, [249, 115, 22, 215]]] },
  ice_re_um: { label: 'Ice effective radius', unit: 'µm', stops: [[10, [186, 230, 253, 120]], [25, [125, 211, 252, 160]], [40, [167, 139, 250, 190]], [60, [168, 85, 247, 215]]] },
  charging_index: { label: 'Graupel–ice charging index (relative)', unit: '', stops: [[0.5, [254, 240, 138, 0]], [2, [250, 204, 21, 160]], [8, [249, 115, 22, 200]], [20, [220, 38, 38, 225]]] },
  lpi: { label: 'ICON-EU lightning potential index', unit: 'J/kg', stops: [[0.5, [254, 240, 138, 0]], [1, [250, 204, 21, 160]], [4, [249, 115, 22, 200]], [10, [220, 38, 38, 225]]] },
  htop_con: { label: 'Convective cloud top (ICON-EU)', unit: 'm', stops: [[2000, [203, 213, 225, 110]], [5000, [125, 211, 252, 150]], [8000, [250, 204, 21, 190]], [11000, [220, 38, 38, 220]]] },
  p_thunder_uncal: { label: 'TCM V5’s own thunderstorm probability (before NOVA 3)', unit: '%', stops: PROB, pct: true },
  p_lowcape: { label: 'Low-CAPE lightning index', unit: '%', pct: true, stops: [[0.0005, [56, 189, 248, 0]], [0.002, [56, 189, 248, 95]], [0.006, [74, 222, 128, 135]], [0.015, [250, 204, 21, 155]], [0.04, [249, 115, 22, 168]], [0.1, [239, 68, 68, 176]], [0.25, [192, 38, 211, 186]]] },
  ukv_flash_share: { label: 'UKV lightning nearby (its last five runs)', unit: '%', pct: true, stops: [[0.002, [254, 240, 138, 0]], [0.01, [250, 204, 21, 150]], [0.04, [249, 115, 22, 185]], [0.12, [220, 38, 38, 210]], [0.3, [168, 85, 247, 225]]] },
  cape_cold: { label: 'CAPE in the cold part of the cloud (−10 to −30 °C)', unit: 'J/kg', stops: [[5, [254, 240, 138, 0]], [20, [254, 240, 138, 150]], [60, [251, 191, 36, 180]], [150, [249, 115, 22, 200]], [350, [220, 38, 38, 215]], [800, [168, 85, 247, 230]]] },
  sherb: { label: 'Severity if a storm forms, for weak-CAPE days (SHERB)', unit: '', stops: [[0.5, [148, 163, 184, 0]], [0.8, [125, 211, 252, 150]], [1, [250, 204, 21, 190]], [1.5, [249, 115, 22, 210]], [2.2, [220, 38, 38, 225]]] },
  t500: { label: 'Temperature about 5.5 km up (500 hPa)', unit: '°C', stops: [[-40, [126, 34, 206, 190]], [-35, [79, 70, 229, 175]], [-30, [59, 130, 246, 160]], [-25, [56, 189, 248, 140]], [-20, [110, 231, 183, 120]], [-10, [253, 224, 71, 110]]] },
  el_temp: { label: 'Temperature at the top of the showers', unit: '°C', stops: [[-60, [168, 85, 247, 220]], [-45, [220, 38, 38, 210]], [-33, [249, 115, 22, 190]], [-22, [250, 204, 21, 160]], [-12, [125, 211, 252, 110]], [-4, [148, 163, 184, 0]]] },
  conv_10m: { label: '10 m convergence', unit: '10⁻⁵/s', mul: 1e5, stops: [[0, [255, 255, 255, 0]], [3, [250, 204, 21, 140]], [8, [249, 115, 22, 200]], [15, [220, 38, 38, 220]]] },
};
/* Europe's own maps; a chance with no colours of its own has the ones every chance has */
for (const [k, l] of Object.entries(EUROPE_LAYERS)) LAYERS[k] = { stops: PROB, ...l };
const MAIN_LAYER_GROUPS = [
  ['Hazards', ['p_thunder', 'p_lightning', 'p_hail_any', 'p_hail', 'p_hail_sig', 'p_wind_damaging', 'p_downburst', 'p_supercell', 'p_tornado_env', 'p_heavy_rain', 'p_training', 'p_severe', 'p_initiation', 'uncertainty', 'confidence']],
  ['Estimates', ['precip', 'precip_accum', 'flash_density', 'hail_size_max_cm', 'gust_max']],
  ['Environment', ['mu_cape', 'ml_cin', 'dcape', 'shear_0_6km', 'srh_0_1km', 'sherb', 'scp', 'stp', 'lapse_700_500', 'pw', 'wbz', 'conv_10m']],
  ['Cloud microphysics', ['qc_path', 'qi_path', 'qr_path', 'qg_path', 'slw_max_gm3', 'droplet_re_um', 'ice_re_um', 'charging_index', 'lpi', 'htop_con']],
  ['Terrain diagnostics', ['w_oro', 'windward_exposure', 'p_ci_orographic', 'terrain_modulation']],
  ['How the thunder chance is made', ['p_lowcape', 'ukv_flash_share', 'cape_cold', 'el_temp', 't500', 'p_thunder_uncal']],
];
const HYPER_LAYER_GROUPS = [
  ['Rain', ['precip', 'p_rain', 'p_heavy_rain', 'precip_accum']],
  ['Storms', ['p_thunder', 'p_lightning', 'flash_density', 'lightning_jump']],
  ['UKV hazards', ['p_hail_any', 'p_hail', 'p_hail_sig', 'p_wind_damaging', 'p_downburst', 'p_supercell', 'p_tornado_env', 'p_severe', 'p_initiation', 'hail_size_max_cm', 'gust_max']],
  ['UKV environment', ['mu_cape', 'ml_cin', 'dcape', 'shear_0_6km', 'srh_0_1km', 'sherb', 'scp', 'stp', 'lapse_700_500', 'pw', 'wbz']],
];
/* Hyper-Short's own layers, drawn on the graphics card so they can play smoothly (components/tcm/hyperView.jsx); its other
   layers are pictures, as the Main Run's are */
const HYPER_DRAWN = { precip: 'rain', p_rain: 'p_rain', p_heavy_rain: 'p_heavy_rain', p_thunder: 'p_thunder', p_lightning: 'p_lightning', p_hail: 'p_hail', p_wind_damaging: 'p_wind_damaging' };
const NO_MOMENTS = [];
/* what the storm maps and Hyper-Short open on */
const FIRST_LAYER = { storm: 'p_thunder', hyper: 'precip' };
const HYPER_NAMES = { precip: 'Rain', p_rain: 'Chance of rain', p_heavy_rain: 'Chance of heavy rain within 10 km', precip_accum: 'Rain total' };
const GROUPS = { main: MAIN_LAYER_GROUPS, europe: EUROPE_LAYER_GROUPS, hyper: HYPER_LAYER_GROUPS };
/* fields whose worst value is the lowest: the whole-day maps of each product keep the same ones (nova/europe/run.py DAY_MIN) */
const LOWEST = { main: ['ml_cin'], hyper: ['ml_cin'], europe: ['ml_cin', 'mu_cin', 'lifted_index', 'el_temp', 't500', 'cloud_base_height', 'confidence'] };
/* what some layers were in runs made before 23 December 2026 (lib/novaChance.js) */
const V5_NAMES = { p_initiation: 'Initiation probability (V5 realisation stage)', uncertainty: 'Forecast uncertainty (TCM V5)', confidence: 'Forecast confidence (TCM V5, capped until calibrated)' };
const OLD_NAMES = { main: V5_NAMES, hyper: V5_NAMES, europe: { p_thunder: 'Thunderstorms within 25 km' } };
/* a layer as one product shows it: its name there, and whether low is what matters */
const layerOf = (product, k, old = false) => ({ ...LAYERS[k], label: (product === 'hyper' && HYPER_NAMES[k]) || (old && OLD_NAMES[product][k]) || LAYERS[k].label, low: LOWEST[product].includes(k) });

/* ── helpers ─────────────────────────────────────────────────────────────── */
const london = (iso, opts) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Europe/London', ...opts });
const hhmm = (iso) => london(iso, { hour: '2-digit', minute: '2-digit' });
const dayName = (iso) => london(iso, { weekday: 'short', day: 'numeric', month: 'short' });
const ukDay = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
const leadText = (m) => `T+${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/* the pixels of a picture of an area (uniform in Web Mercator) -> metres on the area's own map, worked out once for each */
const PIXELS = new Map();
function pixelsOf(area) {
  let p = PIXELS.get(area.id);
  if (p) return p;
  const merc = (lat) => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
  const [[south, west], [north, east]] = area.box, y0 = merc(south), y1 = merc(north);
  const W = area.wide, H = Math.round((W * (y1 - y0)) / (((east - west) * Math.PI) / 180));
  const xs = new Float64Array(W * H), ys = new Float64Array(W * H);
  for (let j = 0; j < H; j += 1) {
    const my = y1 - (j + 0.5) / H * (y1 - y0);
    const lat = (2 * Math.atan(Math.exp(my)) - Math.PI / 2) * 180 / Math.PI;
    for (let i = 0; i < W; i += 1) {
      const [x, y] = area.project(lat, west + (i + 0.5) / W * (east - west));
      xs[j * W + i] = x; ys[j * W + i] = y;
    }
  }
  p = { xs, ys, W, H };
  PIXELS.set(area.id, p);
  return p;
}

function colourAt(stops, v) {
  if (!Number.isFinite(v) || v < stops[0][0]) return null;
  for (let k = stops.length - 1; k >= 0; k -= 1) {
    if (v >= stops[k][0]) {
      if (k === stops.length - 1) return stops[k][1];
      const [a, ca] = stops[k], [b, cb] = stops[k + 1], t = (v - a) / (b - a);
      return ca.map((c, i) => c + (cb[i] - c) * t);
    }
  }
  return null;
}

/* The field as an image over its area's box. A layer with `step` is drawn as flat risk levels with a
   darker edge where a level meets a lower one, the way a forecaster's outlook looks. The picture fades out
   over the last 40 km of the model's area (9 Dec 2026; Europe: 80), so it never ends in a straight cut across the sea. */
function renderCanvas(data, grid, layer) {
  const area = areaOf(grid), { xs, ys, W: OUT_W, H: OUT_H } = pixelsOf(area);
  const cv = document.createElement('canvas');
  cv.width = OUT_W; cv.height = OUT_H;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(OUT_W, OUT_H);
  const mul = layer.mul || 1;
  const lv = layer.step ? new Int8Array(xs.length).fill(-1) : null;     // risk level per pixel
  for (let k = 0; k < xs.length; k += 1) {
    const fx = (xs[k] - grid.x0) / grid.dx_m - 0.5, fy = (ys[k] - grid.y0) / grid.dx_m - 0.5;
    const ix = Math.floor(fx), iy = Math.floor(fy);
    if (ix < 0 || iy < 0 || ix >= grid.nx - 1 || iy >= grid.ny - 1) continue;
    const fade = Math.min(1, (Math.min(fx, fy, grid.nx - 1 - fx, grid.ny - 1 - fy) * grid.dx_m) / area.rim);
    const tx = fx - ix, ty = fy - iy, i0 = iy * grid.nx + ix, i1 = i0 + grid.nx;
    const a = data[i0], b = data[i0 + 1], c2 = data[i1], d = data[i1 + 1];
    const v = Number.isFinite(a + b + c2 + d) ? (a * (1 - tx) + b * tx) * (1 - ty) + (c2 * (1 - tx) + d * tx) * ty
      : data[Math.round(fy) * grid.nx + Math.round(fx)];
    const sv = v * (layer.pct ? 1 : mul);
    if (lv) {
      if (fade >= 0.5) for (let q = 0; q < layer.stops.length && sv >= layer.stops[q][0]; q += 1) lv[k] = q;
      continue;
    }
    const c = colourAt(layer.stops, sv);
    if (!c) continue;
    img.data[k * 4] = c[0]; img.data[k * 4 + 1] = c[1]; img.data[k * 4 + 2] = c[2]; img.data[k * 4 + 3] = c[3] * fade;
  }
  if (lv) {
    const px = img.data;
    for (let k = 0; k < lv.length; k += 1) {
      const q = lv[k];
      if (q < 0) continue;
      const i = k % OUT_W;
      const edge = (i > 0 && lv[k - 1] < q) || (i < OUT_W - 1 && lv[k + 1] < q) || (k >= OUT_W && lv[k - OUT_W] < q) || (k + OUT_W < lv.length && lv[k + OUT_W] < q);
      const c = layer.stops[q][1], f = edge ? 0.62 : 1;
      px[k * 4] = c[0] * f; px[k * 4 + 1] = c[1] * f; px[k * 4 + 2] = c[2] * f; px[k * 4 + 3] = edge ? 235 : c[3];
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}
const renderField = (data, grid, layer) => renderCanvas(data, grid, layer).toDataURL();
/* a field ready to draw: counted if its layer counts (Europe's ingredients), softened the further ahead it is */
function toShow(data, grid, layer, leadH) {
  if (layer.of) return smoothGrid(Float32Array.from(data, layer.of), grid, 1);
  const soft = softenCells(leadH, grid);
  return soft ? smoothGrid(data, grid, soft) : data;
}

/* the risk level of a chance: of the whole per cent the page shows (`exact` where it shows decimals), so "5%" is never called
   less than the key's 5% */
function riskWord(chance, exact) {
  const p = exact ? chance : Math.round(chance * 100) / 100;
  if (p >= 0.6) return ['HIGH', '#a855f7'];
  if (p >= 0.45) return ['MDT', '#ef4444'];
  if (p >= 0.3) return ['ENH', '#f97316'];
  if (p >= 0.15) return ['SLGT', '#eab308'];
  if (p >= 0.05) return ['MRGL', '#22c55e'];
  if (p >= 0.02) return ['TSTM', '#38bdf8'];
  return ['No Risk', '#94a3b8'];
}

/* ── combining hours ─────────────────────────────────────────────────────── */
/* outlook risk levels: the riskWord bands as flat colours [from, rgba, name] */
const RISK_LEVELS = [[0.02, [56, 189, 248, 120], 'TSTM'], [0.05, [34, 197, 94, 140], 'MRGL'], [0.15, [234, 179, 8, 150], 'SLGT'],
  [0.3, [249, 115, 22, 160], 'ENH'], [0.45, [239, 68, 68, 165], 'MDT'], [0.6, [168, 85, 247, 170], 'HIGH']];

/* a chance in %, with its decimals where they are most of it */
const pctText = (v) => `${Number((v * 100).toFixed(v < 0.00995 ? 2 : v < 0.0995 ? 1 : 0))}%`;
const valueText = (v, layer) => {
  if (layer.pct) return layer.stops[0][0] < 0.015 ? pctText(v) : `${Math.round(v * 100)}%`;
  const x = v * (layer.mul || 1);
  return `${Math.abs(x) >= 100 ? Math.round(x).toLocaleString('en-GB') : (Math.abs(x) < 0.05 ? 0 : x).toFixed(1)} ${layer.unit}`.trim();
};
/* the words beside a colour of a key: a risk level's name, a count, or the value it starts at */
const keyText = (layer, [v, , name], i, from = '≥') => (name ? `${name} ${from}${Math.round(v * 100)}%` : layer.words ? layer.words[i]
  : layer.pct ? (layer.stops[0][0] < 0.015 ? pctText(v) : `${Math.round(v * 100)}%`) : `${v}${layer.unit && from ? ` ${layer.unit}` : ''}`);
const weekday = (iso) => london(iso, { weekday: 'short' });
const stamp = (iso) => london(iso, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).replace(/[^0-9A-Za-z]/g, '');
const fmtArea = (km2) => (km2 >= 1e6 ? `${(km2 / 1e6).toFixed(1)} million km²` : km2 >= 1e4 ? `${Math.round(km2 / 1000).toLocaleString()}k km²` : `${Math.round(km2).toLocaleString()} km²`);
const howText = (field, how, layer, any) => (field === 'precip_accum' ? 'Total that falls in the window'
  : how === 'mean' ? 'Average over the window' : any ? 'Chance at any time in the window'
    : layer.low ? 'Lowest at any time in the window' : `Highest ${layer.pct ? 'chance' : 'value'} at any time in the window`);

/* from slot i, every frame up to `hours` later */
function spanFrom(slots, i, hours) {
  const a = slots[Math.max(0, i)];
  if (!a) return { from: 0, to: 0 };
  const inside = slots.filter((x) => x.t >= a.t && x.t <= a.t + hours * 36e5);
  return { from: a.t, to: inside[inside.length - 1].t };
}

/* fields already fetched, most recently used last; about 60 MB of decoded fields at most */
const FIELD_CACHE = new Map();
function cachedField(manifest, lead, field) {
  const k = `${runKey(manifest)}|${lead}|${field}`;
  let p = FIELD_CACHE.get(k);
  if (p) { FIELD_CACHE.delete(k); FIELD_CACHE.set(k, p); return p; }
  p = readField(manifest, field, { lead });
  FIELD_CACHE.set(k, p);
  p.catch(() => FIELD_CACHE.delete(k));
  const cap = Math.max(12, Math.floor(60e6 / (4 * manifest.grid.nx * manifest.grid.ny)));
  while (FIELD_CACHE.size > cap) FIELD_CACHE.delete(FIELD_CACHE.keys().next().value);
  return p;
}

/* One field over a window of frames, cell by cell: the peak (and which frame it came in) or the
   average; for a chance (`any`) the chance at any time in the window, as the model makes a day's
   map from its hours (lib/novaChance.js), and the likeliest frame. Accumulated rain is the total
   that falls inside the window instead. */
async function combineFrames({ product, manifest, win, field, layer, how, any, alive, onProgress }) {
  const n = manifest.grid.nx * manifest.grid.ny;
  if (field === 'precip_accum') {
    /* the running total at the end less the total before the window: Main Run holds each frame's
       rate over its 3 h (the whole-day totals add the same way), Hyper-Short integrates between frames */
    const all = (manifest.frames || []).filter((f) => f.valid).sort((x, y) => x.lead_min - y.lead_min);
    const i0 = all.findIndex((f) => f.lead_min === win[0].lead_min);
    const base = product === 'hyper' && win.length > 1 ? win[0] : all[i0 - 1] || null;
    const [end, start] = await Promise.all([cachedField(manifest, win[win.length - 1].lead_min, field),
      base ? cachedField(manifest, base.lead_min, field) : null]);
    onProgress(win.length, win.length);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i += 1) out[i] = Math.max(0, end[i] - (start ? start[i] : 0));
    return { data: out, at: null };
  }
  const { low, of } = layer;
  const out = new Float32Array(n).fill(NaN);
  const cnt = how === 'mean' ? new Float32Array(n) : null;
  /* an average counts every frame by the time it stands for: Hyper-Short's are 15 minutes apart at first and an hour later on */
  const mins = win.map((f) => f.lead_min), last = mins.length - 1;
  const share = mins.map((_, j) => (product === 'hyper' && last > 0 ? (mins[Math.min(last, j + 1)] - mins[Math.max(0, j - 1)]) / 2 : 1));
  const at = cnt ? null : new Uint8Array(n).fill(255);
  const fold = (a, j) => {
    for (let i = 0; i < n; i += 1) {
      const v = of ? of(a[i]) : a[i];
      if (!Number.isFinite(v)) continue;
      if (cnt) { out[i] = (cnt[i] ? out[i] : 0) + v * share[j]; cnt[i] += share[j]; } else if (at[i] === 255 || (low ? v < out[i] : v > out[i]) || (v === out[i] && j < at[i])) { out[i] = v; at[i] = j; }
    }
  };
  let next = 0, done = 0;
  const worker = async () => {
    while (next < win.length && alive()) {
      const j = next; next += 1;
      const a = await cachedField(manifest, win[j].lead_min, field);
      if (!alive()) return;
      fold(a, j); done += 1; onProgress(done, win.length);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  if (cnt) for (let i = 0; i < n; i += 1) if (cnt[i]) out[i] /= cnt[i];
  if (!any || !alive()) return { data: out, at };
  /* the hours of one whole day: the run has its map already */
  const leads = win.map((f) => f.lead_min), whole = (manifest.days || []).find((d) => d.fields?.includes(field) && d.lead_min?.length === leads.length && d.lead_min.every((l, i) => l === leads[i]));
  return { data: whole ? await readField(manifest, field, { day: whole.date }) : await anyTime(manifest, field, leads, (l, f) => cachedField(manifest, l, f)), at };
}

/* Risk levels are smoothed over about 6 km before they are drawn, the way a drawn outlook is, so
   the 2 km speckle does not break the edges into fragments. A NaN-aware box blur, twice (close to
   a Gaussian); cells with no data stay empty. Only the picture: the numbers stay unsmoothed. */
function smoothGrid(data, grid, cells = null) {
  const { nx, ny } = grid, r = cells || Math.max(1, Math.round(6000 / grid.dx_m));
  let a = data;
  for (let pass = 0; pass < 2; pass += 1) {
    const h = new Float32Array(a.length), out = new Float32Array(a.length);
    for (let y = 0; y < ny; y += 1) {
      const o = y * nx;
      for (let x = 0; x < nx; x += 1) {
        let s = 0, c = 0;
        for (let k = Math.max(0, x - r), e = Math.min(nx - 1, x + r); k <= e; k += 1) { const v = a[o + k]; if (v === v) { s += v; c += 1; } }
        h[o + x] = c ? s / c : NaN;
      }
    }
    for (let x = 0; x < nx; x += 1) {
      for (let y = 0; y < ny; y += 1) {
        let s = 0, c = 0;
        for (let k = Math.max(0, y - r), e = Math.min(ny - 1, y + r); k <= e; k += 1) { const v = h[k * nx + x]; if (v === v) { s += v; c += 1; } }
        const i = y * nx + x;
        out[i] = c && data[i] === data[i] ? s / c : NaN;
      }
    }
    a = out;
  }
  return a;
}

/* The later days (9 Dec 2026, the user: "the slightly worse resolution days ... quite broken"). In the first day
   and a half most of the detail comes from the 2 km UKV; after that the picture leans more and more on the global
   models, whose cells are 10 to 28 km across, and their square edges showed through as blocks. A field that far
   ahead is drawn smoothed over about the width of those cells: nothing up to 30 hours ahead, rising to 12 km each
   way (two passes: close to a 40 km Gaussian) from 66 hours. Only the picture: the numbers stay as the model made
   them. Returns grid cells. */
const softenCells = (leadH, grid) => {
  const t = Math.max(0, Math.min(1, ((Number(leadH) || 0) - 30) / 36));
  return Math.round((t * 12000) / grid.dx_m);
};

/* the extreme anywhere on the map of a combined field, when it came, and the area at each risk level or above */
function windowStats(combo, layer) {
  const { data, at, times, grid } = combo;
  const { low } = layer;
  let best = NaN, bi = -1;
  const count = RISK_LEVELS.map(() => 0);
  for (let i = 0; i < data.length; i += 1) {
    const v = data[i];
    if (!Number.isFinite(v)) continue;
    if (bi < 0 || (low ? v < best : v > best)) { best = v; bi = i; }
    if (layer.pct) for (let q = RISK_LEVELS.length - 1; q >= 0; q -= 1) if (v >= RISK_LEVELS[q][0]) { count[q] += 1; break; }
  }
  for (let q = count.length - 2; q >= 0; q -= 1) count[q] += count[q + 1];          // this level or higher
  const cell = grid.cell_area_km2 || (grid.dx_m / 1000) ** 2;
  return { best: bi < 0 ? null : best, when: at && bi >= 0 && at[bi] !== 255 ? times[at[bi]] : null, areas: count.map((c) => c * cell) };
}

/* ── the combined window as a 1080×1920 image ────────────────────────────── */
const mercX = (lon) => (lon + 180) / 360;
const mercY = (lat) => (1 - Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) / Math.PI) / 2;      // 0 = top of the world
const loadImg = (src, cors) => new Promise((ok) => {
  const im = new Image();
  if (cors) im.crossOrigin = 'anonymous';
  im.onload = () => ok(im); im.onerror = () => ok(null);
  im.src = src;
});
const greyTile = (part, z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_${part}/MapServer/tile/${z}/${y}/${x}`;
const FONT = "Inter, 'Segoe UI', system-ui, sans-serif";

async function saveWindowPng({ overlay, area, title, lines, layer, strikes = null, strikeText = null, footer, file }) {
  const W = 1080, H = 1920, MY = 250, MH = 1450;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
  /* the map, full width: the area centred, grey base, the field, then place names */
  const [[south, west], [north, east]] = area.frame, [[boxS, boxW], [boxN, boxE]] = area.box;
  const bx0 = mercX(west), bx1 = mercX(east), by0 = mercY(north), by1 = mercY(south);
  const sc = Math.min(W / (bx1 - bx0), MH / (by1 - by0));                    // px per world unit
  const vx0 = (bx0 + bx1) / 2 - W / 2 / sc, vy0 = (by0 + by1) / 2 - MH / 2 / sc;
  const z = Math.min(9, Math.ceil(Math.log2(sc / 256))), n = 2 ** z, tp = sc / n;
  const X = (u) => (u - vx0) * sc, Y = (u) => MY + (u - vy0) * sc;
  const tiles = (part) => {
    const jobs = [];
    for (let ty = Math.floor(vy0 * n); ty < (vy0 + MH / sc) * n; ty += 1) {
      for (let tx = Math.floor(vx0 * n); tx < (vx0 + W / sc) * n; tx += 1) jobs.push(loadImg(greyTile(part, z, tx, ty), true).then((im) => ({ im, tx, ty })));
    }
    return Promise.all(jobs);
  };
  const [base, names, logo] = await Promise.all([tiles('Base'), tiles('Reference'), loadImg('/logo.png', false)]);
  const draw = (list) => list.forEach(({ im, tx, ty }) => { if (im) ctx.drawImage(im, X(tx / n), Y(ty / n), tp + 0.6, tp + 0.6); });
  ctx.save();
  ctx.beginPath(); ctx.rect(0, MY, W, MH); ctx.clip();
  ctx.fillStyle = '#e5e7eb'; ctx.fillRect(0, MY, W, MH);
  draw(base);
  ctx.globalAlpha = 0.85;
  ctx.drawImage(overlay, X(mercX(boxW)), Y(mercY(boxN)), (mercX(boxE) - mercX(boxW)) * sc, (mercY(boxS) - mercY(boxN)) * sc);
  ctx.globalAlpha = 1;
  if (strikes?.t.length) paintStrikes(ctx, strikes, { ax: sc, bx: -vx0 * sc, ay: sc, by: MY - vy0 * sc }, { W, H, k: 2.1 });
  draw(names);
  ctx.restore();
  /* the title, the window and how it was combined; the logo top right */
  let right = W - 56;
  if (logo) {
    const h = 112, w = Math.min(320, (h * logo.width) / logo.height);
    ctx.drawImage(logo, W - 56 - w, 58, w, (w * logo.height) / logo.width);
    right = W - 56 - w - 32;
  }
  const fit = (text, weight, size) => {
    let px = size;
    do { ctx.font = `${weight} ${px}px ${FONT}`; px -= 2; } while (ctx.measureText(text).width > right - 56 && px > 18);
  };
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#0f172a'; fit(title, 900, 60); ctx.fillText(title, 56, 118);
  ctx.fillStyle = '#334155'; fit(lines[0], 700, 34); ctx.fillText(lines[0], 56, 168);
  ctx.fillStyle = '#64748b'; fit(lines[1], 500, 27); ctx.fillText(lines[1], 56, 210);
  /* the key */
  const items = layer.stops.map((q, i) => [q[1], keyText(layer, q, i, '')]).filter(([c]) => c[3] > 0);
  ctx.fillStyle = '#0f172a'; ctx.font = `800 26px ${FONT}`;
  ctx.fillText(layer.step && layer.pct ? 'Risk level (chance at or above)' : `${layer.label}${!layer.pct && layer.unit ? ` (${layer.unit})` : ''}`, 56, MY + MH + 52);
  let kx = 56, ky = MY + MH + 76;
  ctx.font = `700 24px ${FONT}`;
  for (const [c, label] of items) {
    const w = 40 + 10 + ctx.measureText(label).width + 28;
    if (kx + w > W - 56) { kx = 56; ky += 42; }
    ctx.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},${Math.min(1, c[3] / 170)})`;
    ctx.fillRect(kx, ky, 40, 26);
    ctx.fillStyle = '#334155'; ctx.fillText(label, kx + 50, ky + 22);
    kx += w;
  }
  ctx.fillStyle = '#94a3b8'; ctx.font = `600 22px ${FONT}`;
  ctx.fillText(footer, 56, H - 34);
  if (strikes?.t.length && strikeText) { ctx.textAlign = 'right'; ctx.fillStyle = '#334155'; ctx.font = `700 24px ${FONT}`; ctx.fillText(`Lightning: ${strikeText.count} ${strikeText.when}`, W - 56, MY + MH + 52); ctx.textAlign = 'left'; }
  const blob = await new Promise((ok) => cv.toBlob(ok, 'image/png'));
  if (!blob) throw new Error('the image could not be made');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = file;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/* ── data hooks ──────────────────────────────────────────────────────────── */
/* A product's runs, newest first, the newest one's manifest and the job's status, read again every two minutes. What was read of
   the other products stays, so going back to one shows it at once. */
const NO_RUNS = [];
function useRuns(product) {
  const [got, setGot] = useState({});
  const load = useCallback(async () => {
    const [runs, latest, status] = await Promise.all([listRuns(product).catch(() => null), newestRun(product).catch(() => null),
      novaFetch(`/api/nova/${product}/status`).then((x) => (x.ok ? x.json() : null)).catch(() => null)]);
    setGot((g) => {
      const was = g[product] || {};
      return { ...g, [product]: { runs: runs || was.runs, latest: latest && !sameRun(latest, was.latest) ? latest : was.latest, status: status || was.status, read: true } };
    });
  }, [product]);
  useEffect(() => { load(); const t = setInterval(load, 120000); return () => clearInterval(t); }, [load]);
  const { runs = NO_RUNS, latest = null, status = null, read = false } = got[product] || {};
  return { runs, latest, status, read, reload: load };
}
/* A run that is not the latest, by its name (null: none wanted): { id, run }, { id, error }, or { id } while it is read. */
function useOldRun(product, id) {
  const [got, setGot] = useState(null);
  useEffect(() => {
    if (!id) return undefined;
    let alive = true;
    openRun(product, id).then((run) => alive && setGot({ id, run })).catch((e) => alive && setGot({ id, error: e.message || 'This run could not be read' }));
    return () => { alive = false; };
  }, [product, id]);
  return !id ? null : got?.id === id ? got : { id };
}

/* ── map ─────────────────────────────────────────────────────────────────── */
/* One frame (or one whole day) of one field. While hours are being combined (`combining`) it
   fetches nothing and shows `combined`, the field the page made, once it is ready. */
function NovaMap({ product, manifest, lead, day = null, layerKey, layer, onHover, strikes = null, combining = false, combined = null, busyText = null, leadH = 0, hyper = null }) {
  const overlay = useRef(null), dataRef = useRef(null), hy = useRef(null), pin = useRef(null);
  const drawn = hyper?.drawn && !combining ? hyper.drawn : null;           // which of Hyper-Short's own layers is on show
  hy.current = hyper;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [el, map] = useAreaMap((m) => m.on('click', (e) => hy.current?.onPick({ lat: e.latlng.lat, lon: e.latlng.lng })).on('mousemove', (e) => {
    if (hy.current?.drawn && !dataRef.current) {
      const { lat, lng: lon } = e.latlng, asked = hy.current.read;
      asked(lat, lon).then((q) => { if (hy.current?.read === asked) onHover(q ? { ...q, lat, lon } : null); });
      return;
    }
    const d = dataRef.current; if (!d) return;
    const [x, y] = areaOf(d.grid).project(e.latlng.lat, e.latlng.lng);
    const g = d.grid; const ix = Math.floor((x - g.x0) / g.dx_m), iy = Math.floor((y - g.y0) / g.dx_m);
    if (ix < 0 || iy < 0 || ix >= g.nx || iy >= g.ny) { onHover(null); return; }
    const i = iy * g.nx + ix;
    onHover({ v: d.data[i], lat: e.latlng.lat, lon: e.latlng.lng, when: d.at && d.at[i] !== 255 ? d.times[d.at[i]] : null });
  }), AREAS[PRODUCTS[product].area]);
  useStrikeLayer(map, strikes);
  const live = useHyperMap({ mapRef: map, on: !!drawn, run: hyper?.run, moments: hyper?.moments || NO_MOMENTS, layer: drawn || 'rain', style: 'levels', clock: hyper?.clock, playing: !!hyper?.playing });
  useHyperPlay({ clock: hyper?.clock, moments: hyper?.moments || NO_MOMENTS, playing: !!drawn && !!hyper?.playing, has: live.has });
  useStormTracks(map, hyper?.run, !!hyper?.tracks && !combining);
  /* the place that was clicked */
  const at = hyper?.pick;
  useEffect(() => {
    if (!map.current || !at) return undefined;
    pin.current = L.circleMarker([at.lat, at.lon], { radius: 7, color: '#0f172a', weight: 2.5, fillColor: '#fff', fillOpacity: 1, interactive: false, pane: 'markerPane' }).addTo(map.current);
    return () => { pin.current.remove(); };
  }, [at, map]);
  useEffect(() => {
    if (!drawn) return;
    overlay.current?.remove(); overlay.current = null; dataRef.current = null; setErr(null); setBusy(false);
  }, [drawn]);
  useEffect(() => {
    if (!combining || !combined || !map.current) return;
    dataRef.current = combined;
    putOverlay(overlay, map.current, renderField(combined.shown, combined.grid, combined.layer), areaOf(combined.grid).box);
  }, [combining, combined]);
  useEffect(() => {
    if (combining || drawn) { setBusy(false); setErr(null); return undefined; }
    if (!manifest || lead == null || manifest.product !== product) return undefined;   // a product switch, before its run arrives
    let alive = true;
    setBusy(true); setErr(null);
    readField(manifest, layerKey, day ? { day } : { lead }).then((data) => {
      if (!alive) return;
      dataRef.current = { data, grid: manifest.grid };
      putOverlay(overlay, map.current, renderField(toShow(data, manifest.grid, layer, leadH), manifest.grid, layer), areaOf(manifest.grid).box);
    }).catch((e) => { if (alive) { setErr(String(e.message || e)); if (overlay.current) { overlay.current.remove(); overlay.current = null; } dataRef.current = null; } })
      .finally(() => alive && setBusy(false));
    return () => { alive = false; };
  }, [product, manifest, lead, layerKey, layer, day, combining, leadH, drawn]);
  return (
    <div style={{ position: 'relative' }}>
      <div ref={el} style={MAP_BOX} />
      {(busyText || busy || (drawn && live.busy)) && <div style={{ position: 'absolute', top: 10, left: 54, zIndex: 700, ...pill('#fff', T.mid) }}>{busyText || 'Loading field…'}</div>}
      {drawn && !live.map && <div style={{ position: 'absolute', top: 10, left: 54, zIndex: 700, ...pill('#fef2f2', '#b91c1c') }}>This browser cannot draw this map (WebGL is off)</div>}
      {drawn && live.map && live.error && <div style={{ position: 'absolute', top: 10, left: 54, zIndex: 700, ...pill('#fef2f2', '#b91c1c') }}>This map could not be loaded</div>}
      {err && <div style={{ position: 'absolute', top: 10, left: 54, zIndex: 700, ...pill('#fef2f2', '#b91c1c') }}>Not in this run: {layer.label}</div>}
    </div>
  );
}

/* the key of a layer Hyper-Short draws itself: the same bands as its map */
function DrawnLegend({ layerKey, layer, run }) {
  const look = useMemo(() => lookOf(HYPER_DRAWN[layerKey], 'levels', run), [layerKey, run]);
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
      <span style={{ fontSize: '0.72rem', fontWeight: 800, color: T.text, marginRight: 4 }}>{layer.label}</span>
      {look.key.map((k) => (
        <span key={k.label} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.66rem', color: T.mid, fontFamily: MONO }}>
          <span style={{ width: 14, height: 10, borderRadius: 3, background: `rgb(${k.rgb.join(',')})` }} />{k.label}
        </span>
      ))}
      {look.unit && <span style={{ fontSize: '0.66rem', color: T.mid }}>{look.unit}</span>}
    </div>
  );
}

function Legend({ layer: l }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
      <span style={{ fontSize: '0.72rem', fontWeight: 800, color: T.text, marginRight: 4 }}>{l.label}</span>
      {l.stops.map((s, i) => [s[0], s[1], keyText(l, s, i)]).filter(([, c]) => c[3] > 0).map(([v, c, words]) => (
        <span key={v} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.66rem', color: T.mid, fontFamily: MONO }}>
          <span style={{ width: 14, height: 10, borderRadius: 3, background: `rgba(${c[0]},${c[1]},${c[2]},${Math.min(1, c[3] / 200)})` }} />
          {words}
        </span>
      ))}
    </div>
  );
}

/* ── page ────────────────────────────────────────────────────────────────── */
/* NOVA is open to everyone (17 Nov 2026, at the user's request): the UK and Ireland, and Europe since 22 Dec 2026. */
export default function TCMNova({ product }) {
  /* the product: the one the address asks for (/TCMHyper, or ?area=europe), or the one last looked at */
  const { search } = useLocation();
  const area = new URLSearchParams(search).get('area');
  return <NovaModel asked={product || (AREAS[area] ? (area === 'europe' ? 'europe' : 'main') : null)} />;
}

function NovaModel({ asked }) {
  const [product, setProductState] = useState(() => { if (asked) return asked; try { return PRODUCTS[localStorage.getItem('nova_product')] ? localStorage.getItem('nova_product') : 'main'; } catch { return 'main'; } });
  const setProduct = (p) => { setProductState(p); try { localStorage.setItem('nova_product', p); } catch { /* blocked */ } };
  useEffect(() => { if (asked) setProductState(asked); }, [asked]);
  const region = AREAS[PRODUCTS[product].area];
  const lastMain = useRef('main');                      // the Main Run goes back to the area it was last on
  if (product !== 'hyper') lastMain.current = product;
  const isHyper = product === 'hyper', kind = isHyper ? 'hyper' : 'storm';
  const { runs, latest, status, read, reload } = useRuns(product);
  /* the run picked, as the time it was made for, so that the other area shows its run of the same time; none: the latest is
     followed. The Main Run's and Hyper-Short's each stay picked while the other is looked at. */
  const [picked, setPicked] = useState({});
  const pickedAt = picked[kind] ?? null, wantId = pickedAt == null ? null : idAt(product, pickedAt);
  const old = useOldRun(product, wantId && wantId !== latest?.run_id && (runs.length || read) ? wantId : null);
  const kept = useRef(null);                            // while a picked run is being read, the one on show stays
  const manifest = old ? old.run || (old.error ? latest : kept.current?.product === product ? kept.current : null) : latest;
  kept.current = manifest;
  /* the time on the map (ms), the same from run to run and from area to area; null: the run's first */
  const [at, setAt] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [tab, setTab] = useState('map');
  /* the layer wanted on the storm maps and on Hyper-Short; a run without it shows its first until one has it again */
  const [wanted, setWanted] = useState(FIRST_LAYER);
  const layerKey = manifest?.fields && !manifest.fields[wanted[kind]] ? FIRST_LAYER[kind] : wanted[kind];
  const setLayerKey = (k) => setWanted((w) => ({ ...w, [kind]: k }));
  const [pick, setPick] = useState(null);              // Hyper-Short: the place clicked on the map
  const [tracks, setTracks] = useState(() => { try { return localStorage.getItem('nova_tracks') !== '0'; } catch { return true; } });
  useEffect(() => { try { localStorage.setItem('nova_tracks', tracks ? '1' : '0'); } catch { /* blocked */ } }, [tracks]);
  const [hover, setHover] = useState(null);
  const [showLightning, setShowLightning] = useState(() => { try { return localStorage.getItem('nova_lightning') === '1'; } catch { return false; } });
  const [strikeSpan, setStrikeSpan] = useState(() => { try { const v = localStorage.getItem('nova_strike_span'); return SPANS.some((s) => s.id === v) ? v : 'today'; } catch { return 'today'; } });
  /* Main Run: a day opens as its WHOLE-DAY risk (max over the day); 3-hourly frames are opt-in */
  const [threeHourly, setThreeHourly] = useState(() => { try { return localStorage.getItem('nova_3h') === '1'; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem('nova_3h', threeHourly ? '1' : '0'); } catch { /* blocked */ } }, [threeHourly]);
  useEffect(() => { try { localStorage.setItem('nova_lightning', showLightning ? '1' : '0'); localStorage.setItem('nova_strike_span', strikeSpan); } catch { /* blocked */ } }, [showLightning, strikeSpan]);
  /* combining hours: one map from a start time to an end time, which may be on another day */
  const [combine, setCombine] = useState(null);             // { from, to, how }: valid times (ms), or null when off
  const [combineStyle, setCombineStyle] = useState(() => { try { return localStorage.getItem('nova_combine_style') === 'shades' ? 'shades' : 'levels'; } catch { return 'levels'; } });
  useEffect(() => { try { localStorage.setItem('nova_combine_style', combineStyle); } catch { /* blocked */ } }, [combineStyle]);
  const [combo, setCombo] = useState(null);                  // the combined field
  const [comboProg, setComboProg] = useState(null);          // [frames done, of] while combining
  const [comboErr, setComboErr] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { setCombine(null); setPick(null); }, [kind]);
  useEffect(() => { setPlaying(false); setHover(null); }, [product]);
  useEffect(() => { if (product === 'europe') setTab((t) => (t === 'learning' ? 'map' : t)); }, [product]);      // its own learning is not nightly

  const frames = useMemo(() => (manifest?.frames || []).filter((f) => f.valid).sort((a, b) => a.lead_min - b.lead_min), [manifest]);
  /* Hyper-Short: one clock for its map, its slider and the words beside it; the frame on show follows it */
  const run = isHyper && manifest?.product === 'hyper' ? manifest : null;
  const moments = useMemo(() => (run ? momentsOf(run) : NO_MOMENTS), [run]);
  const clock = useHyperClock(moments), words = useHyperWords(clock, moments);
  const drawn = isHyper && !combine ? HYPER_DRAWN[layerKey] || null : null;
  const readAt = useHyperRead({ run, moments, layer: drawn || 'rain', clock });
  const place = useHyperPlace(run, pick);
  const idx = isHyper ? Math.max(0, frames.indexOf(words?.frame)) : frameNear(frames, at);
  const frame = frames[idx];
  const setIdx = (i) => { const f = frames[Math.max(0, Math.min(frames.length - 1, i))]; if (f) setAt(Date.parse(f.valid)); };
  const onward = useRef(null);
  onward.current = () => (isHyper ? clock.set(clock.pos >= moments.length - 1 ? 0 : Math.floor(clock.pos + 1e-6) + 1) : setIdx(idx + 1 < frames.length ? idx + 1 : 0));
  useEffect(() => {
    if (!playing || drawn) return undefined;
    const t = setInterval(() => onward.current(), 900);
    return () => clearInterval(t);
  }, [playing, drawn]);
  const next = () => setIdx(idx + 1);
  const prev = () => setIdx(idx - 1);
  /* another run: the day or the hour on the map stays */
  const pickRun = (id) => {
    if (!isHyper && frame) setAt(Date.parse(frame.valid));
    setPicked((x) => ({ ...x, [kind]: id == null ? null : timeOf(id) }));
  };
  const older = useCallback((listed) => olderRuns(product, listed), [product]);

  /* every frame's valid time, UK day and minute of the day (the combine pickers work in these) */
  const slots = useMemo(() => frames.map((f) => {
    const [h, mi] = london(f.valid, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).split(':').map(Number);
    return { f, t: Date.parse(f.valid), day: ukDay(f.valid), mins: h * 60 + mi };
  }), [frames]);
  const win = useMemo(() => (combine ? slots.filter((x) => x.t >= combine.from && x.t <= combine.to) : []), [slots, combine]);
  const winKey = win.map((x) => x.f.lead_min).join(',');
  const how = combine?.how || null;

  const groups = GROUPS[product], before = !!manifest && !meansDay(manifest);       // a run from before its chances meant what they do now
  const layer = useMemo(() => layerOf(product, layerKey, before), [product, layerKey, before]);
  const any = how === 'peak' && !before && isChance(layerKey);                     // the hours put together as a chance at any time in them

  /* day cards (Main): the highest thunderstorm chance anywhere on each UK calendar day, at any time of it */
  const days = useMemo(() => {
    const m = new Map();
    frames.forEach((f, i) => {
      const k = ukDay(f.valid), d = m.get(k) || { key: k, label: dayName(f.valid), first: i, max: 0 };
      d.max = Math.max(d.max, f.stats?.p_thunder?.max || 0);
      m.set(k, d);
    });
    if (meansDay(manifest)) for (const d of m.values()) d.max = manifest.days?.find((x) => x.date === d.key)?.stats?.p_thunder?.max ?? d.max;
    return [...m.values()];
  }, [frames, manifest]);
  const curDay = frame ? ukDay(frame.valid) : null;
  const dayMax = days.find((d) => d.key === curDay)?.max || 0;
  const dayMeta = frame ? (manifest?.days || []).find((d) => d.lead_min?.includes(frame.lead_min)) : null;
  const dayView = !isHyper && !threeHourly && !!dayMeta && dayMeta.fields.includes(layerKey);
  const fieldMax = (f, fr = frame) => {
    if (win.length) return win.reduce((m, x) => { const v = x.f.stats?.[f]?.max; return v == null ? m : Math.max(m ?? v, v); }, null);
    return (dayView && dayMeta?.stats?.[f] ? dayMeta.stats[f].max : fr?.stats?.[f]?.max) ?? null;
  };
  /* how far ahead the picture on show is (a whole day: the middle of it): later days are drawn smoother */
  const shownLeadH = isHyper ? 0 : dayView ? dayMeta.lead_min.reduce((x, y) => x + y, 0) / dayMeta.lead_min.length / 60 : (frame?.lead_h || 0);
  /* the lightning over the map: "the map's time" is the whole day, the combined hours, or half a step either side of a frame */
  const halfStep = frames.length > 1 ? ((frames[1].lead_min - frames[0].lead_min) / 2) * 60e3 : 0;
  const mapTime = win.length ? { from: win[0].t - halfStep, to: win[win.length - 1].t + halfStep }
    : isHyper ? (words ? { from: words.at - 7.5 * 60e3, to: words.at + 7.5 * 60e3 } : null)
    : dayView ? { day: dayMeta.date } : frame ? { from: Date.parse(frame.valid) - halfStep, to: Date.parse(frame.valid) + halfStep } : null;
  const strikes = useStormStrikes({ on: showLightning && tab === 'map', span: strikeSpan, map: mapTime, region: region.strikes });
  const strikeText = strikeWords(strikes, strikeSpan);
  const [word, colour] = riskWord(dayMeta?.stats?.p_thunder?.max ?? dayMax);
  const P = PRODUCTS[product];
  /* the run on show is the newest one published */
  const onLatest = !!manifest && manifest.run_id === latest?.run_id;
  const dayCards = days.map((d) => {
    const [w, c] = riskWord(d.max);
    return { ...d, word: w, colour: c, on: combine ? win.some((x) => x.day === d.key) : d.key === curDay };
  });
  const pickDay = (d) => { if (combine) dayWindow(d.key); else setIdx(d.first); };

  /* a newer run that no longer covers the window: start again from its first frame */
  useEffect(() => { if (combine && slots.length && !win.length) setCombine((c) => c && { ...c, ...spanFrom(slots, 0, 12) }); }, [combine, slots, win.length]);
  useEffect(() => {
    if (!how || !manifest || !winKey || manifest.product !== product) { setCombo(null); setComboProg(null); return undefined; }
    const list = winKey.split(',').map(Number).map((l) => manifest.frames.find((f) => f.lead_min === l)).filter(Boolean);
    let alive = true;
    setComboErr(null); setComboProg([0, list.length]);
    combineFrames({ product, manifest, win: list, field: layerKey, layer, how, any, alive: () => alive, onProgress: (d, n) => { if (alive) setComboProg([d, n]); } })
      .then((x) => { if (alive) setCombo({ ...x, grid: manifest.grid, times: list.map((f) => f.valid), field: layerKey, how, any }); })
      .catch((e) => { if (alive) { setCombo(null); setComboErr(`${layer.label} is missing from part of this window (${e.message || e}).`); } })
      .finally(() => { if (alive) setComboProg(null); });
    return () => { alive = false; };
  }, [product, manifest, layerKey, layer, how, any, winKey]);
  const comboLayer = useMemo(() => (combineStyle === 'levels' && layer.pct ? { ...layer, stops: RISK_LEVELS, step: true } : layer), [layer, combineStyle]);
  const combined = useMemo(() => (combo && combo.field === layerKey && combo.how === how
    ? { ...combo, layer: comboLayer, shown: comboLayer.step ? smoothGrid(combo.data, combo.grid) : combo.data } : null), [combo, comboLayer, layerKey, how]);
  const comboStats = useMemo(() => (combined ? windowStats(combined, layer) : null), [combined, layer]);
  /* open on the frame (or the whole day) being looked at, 12 hours long */
  const openCombine = () => {
    const d = dayView ? days.find((x) => x.key === curDay) : null;
    setCombine({ how: 'peak', ...spanFrom(slots, d ? d.first : Math.min(idx, slots.length - 1), 12) });
    setPlaying(false);
  };
  const dayWindow = (key) => {
    const xs = slots.filter((x) => x.day === key);
    if (xs.length) setCombine((c) => ({ ...c, from: xs[0].t, to: xs[xs.length - 1].t }));
  };
  const saveImage = async () => {
    if (!combined || !win.length) return;
    const a = win[0].f.valid, b = win[win.length - 1].f.valid;
    setSaving(true);
    try {
      await saveWindowPng({
        overlay: renderCanvas(combined.shown, combined.grid, combined.layer), area: areaOf(combined.grid),
        title: layerKey === 'p_thunder' ? 'THUNDERSTORM RISK' : layer.label.toUpperCase(),
        lines: [`${dayName(a)} ${hhmm(a)}  →  ${dayName(b)} ${hhmm(b)}${product === 'europe' ? '  (UK time)' : ''}`, howText(layerKey, how, layer, any)],
        layer: combined.layer, strikes: showLightning ? strikes : null, strikeText,
        footer: `TCM NOVA${product === 'europe' ? ' Europe' : ''} · ${P.label} · run made ${manifest.init_local}`,
        file: `nova-${product === 'europe' ? 'europe-' : ''}${layerKey}-${stamp(a)}-${stamp(b)}.png`,
      });
    } catch (e) {
      setComboErr(`The image could not be saved (${e.message || e}).`);
    } finally { setSaving(false); }
  };

  return (
    <div style={{ minHeight: '100vh', background: T.bg, color: T.text, fontFamily: 'inherit' }}>
      <HeaderBar icon={CloudLightning} title="TCM NOVA" status={runWord(manifest)} good={manifest?.status === 'published'} sub="MYWEATHERUK · THUNDERSTORM MODEL">
        {/* product selector */}
        <div role="tablist" aria-label="Forecast product" style={{ display: 'inline-flex', background: T.soft, border: `1px solid ${T.border}`, borderRadius: 12, padding: 3 }}>
          {[lastMain.current, 'hyper'].map((k) => (
            <button key={k} role="tab" aria-selected={product === k} onClick={() => setProduct(k)} type="button"
              style={{ border: 'none', cursor: 'pointer', borderRadius: 9, padding: '7px 14px', fontWeight: 800, fontSize: '0.74rem', fontFamily: 'inherit',
                background: product === k ? 'linear-gradient(135deg,#0ea5e9,#6366f1)' : 'transparent', color: product === k ? '#fff' : T.mid }}>
              {PRODUCTS[k].label} <span style={{ opacity: 0.75, fontWeight: 600 }}>· {PRODUCTS[k].res}</span>
            </button>
          ))}
        </div>
        {/* its area: Hyper-Short is made for the UK and Ireland alone */}
        {isHyper ? <span style={{ ...pill(T.soft, T.text) }}>{region.name}</span> : <AreaSwitch area={region.id} onPick={(a) => setProduct(a === 'europe' ? 'europe' : 'main')} />}
        <RunButton runs={runs} value={old && !old.error ? wantId : null} at={pickedAt} onPick={pickRun} older={older}
          foot={<Link to={`/TCMArchive?product=${product}`} className="rl-foot">Every run on a calendar</Link>} />
        <button type="button" onClick={reload} style={{ ...pill(T.soft, T.mid), cursor: 'pointer' }} title="Check for new runs" aria-label="Check for new runs"><RefreshCw style={{ width: 13, height: 13 }} /></button>
      </HeaderBar>

      {!isHyper && days.length > 0 && <DayTabs days={dayCards.slice(0, 4)} onPick={pickDay} />}
      <div style={{ maxWidth: 1360, margin: '0 auto', padding: '16px' }}>
        {old && !old.error && <PastRun at={pickedAt} onLatest={() => pickRun(null)} />}
        {old?.error && manifest && <PastRun at={pickedAt} onLatest={() => pickRun(null)} missing={region.name} />}
        <HeadlineCard icon={CloudLightning} colour={colour} eyebrow={`${region.name.toUpperCase()} · ${P.label.toUpperCase()} · ${frame ? dayName(frame.valid).toUpperCase() : '—'}`}
          title={dayMax >= 0.02 ? `${LEVELS.find((l) => l.code === word)?.name.replace('thunderstorms', '').trim() || word} thunderstorm risk` : 'No significant thunderstorm risk'}
          text={manifest ? <><b>{runLine(manifest.init_utc, onLatest)}</b> · {P.blurb}</> : 'Waiting for the first published run of this product.'}
          chip={word} value={Math.round(dayMax * 100)} unit="%" valueLabel={before ? 'HIGHEST CHANCE AT ONE TIME · DAY' : 'HIGHEST CHANCE ANYWHERE · DAY'} />

        <Columns
          left={(
            <>
              <div style={{ ...card, padding: 12 }}>
                <SectionTitle icon={isHyper ? MapPin : Clock} text={isHyper ? 'Rain at a place' : 'Forecast days'} />
                {isHyper ? <PlaceCard pick={pick} place={place} run={run} onClear={() => setPick(null)} /> : <DayList days={dayCards} onPick={pickDay} />}
              </div>
              <div style={{ ...card, padding: 12 }}>
                <SectionTitle icon={AlertTriangle} text={combine ? 'Hazards · highest at one time' : dayView ? 'Hazards · whole day' : 'Hazards · this frame'} />
                <LayerList current={layerKey} onPick={setLayerKey} items={HAZARDS.map(({ f, label, icon }) => {
                  const v = fieldMax(f);
                  return { key: f, label, icon, value: v == null ? null : Math.round(v * 100), share: v || 0, colour: riskWord(v || 0)[1] };
                })} />
              </div>
            </>
          )}
          right={(
            <>
            <TabRow tab={tab} setTab={setTab} tabs={[['map', 'Map', MapIcon], ['overview', 'Sources & method', Database], ['learning', 'Learning', TrendingUp], ['status', 'Run status', Activity]].filter(([k]) => k !== 'learning' || product !== 'europe')} />

            {!manifest && (
              <div style={{ ...card, padding: 28, textAlign: 'center', color: T.mid }}>
                {read && !old ? <Database style={{ width: 22, height: 22, color: T.sky, display: 'inline-block' }} /> : <Loader2 className="animate-spin" style={{ width: 22, height: 22, color: T.sky, display: 'inline-block' }} />}
                <div style={{ fontWeight: 800, color: T.text, marginTop: 8 }}>{!read || old ? 'Loading the run…' : product === 'europe' ? 'The first run for Europe is on its way' : `No published ${P.label} run yet`}</div>
                {read && !old && (
                  <div style={{ fontSize: '0.78rem', marginTop: 4 }}>
                    {status?.state ? `Current job: ${status.state}. ` : ''}{`Next run due ${status?.next_cycle_utc ? runWhen(status.next_cycle_utc) : '—'}, UK time.`}
                  </div>
                )}
              </div>
            )}

            {manifest && tab === 'map' && (
              <>
                <div style={{ ...card, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <Layers style={{ width: 15, height: 15, color: T.mid }} />
                    <select value={layerKey} onChange={(e) => setLayerKey(e.target.value)} aria-label="Map layer"
                      style={{ ...pill('#fff', T.text), padding: '7px 10px', cursor: 'pointer', fontFamily: 'inherit' }}>
                      {groups.map(([g, ks]) => [g, ks.filter((k) => manifest.fields?.[k])]).filter(([, ks]) => ks.length).map(([g, ks]) => (
                        <optgroup key={g} label={g}>{ks.map((k) => <option key={k} value={k}>{layerOf(product, k, before).label}</option>)}</optgroup>
                      ))}
                    </select>
                    <button type="button" onClick={() => setShowLightning((v) => !v)} aria-pressed={showLightning}
                      style={{ ...pill(showLightning ? '#fef9c3' : '#fff', showLightning ? '#854d0e' : T.mid), cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5,
                        borderColor: showLightning ? '#facc15' : T.border }}>
                      <Zap style={{ width: 13, height: 13 }} /> Lightning strikes
                    </button>
                    <button type="button" onClick={() => (combine ? setCombine(null) : openCombine())} aria-pressed={!!combine}
                      title="Combine the forecast from one time to another, across days if you like, into one map"
                      style={{ ...pill(combine ? '#e0f2fe' : '#fff', combine ? '#0369a1' : T.mid), cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5,
                        borderColor: combine ? '#7dd3fc' : T.border }}>
                      <CalendarRange style={{ width: 13, height: 13 }} /> Combine hours
                    </button>
                    {isHyper && run?.storms?.length > 0 && (
                      <button type="button" onClick={() => setTracks((v) => !v)} aria-pressed={tracks} title="Where each heavy shower or storm has come from, and where it should be in the next hour"
                        style={{ ...pill(tracks ? '#e0f2fe' : '#fff', tracks ? '#0369a1' : T.mid), cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5, borderColor: tracks ? '#7dd3fc' : T.border }}>
                        <Route style={{ width: 13, height: 13 }} /> Storm tracks
                      </button>
                    )}
                    {hover && Number.isFinite(hover.v) && (
                      <span style={{ ...pill(T.soft, T.text), fontFamily: MONO }}>
                        {combine && how === 'mean' && layerKey !== 'precip_accum' ? 'avg ' : ''}{layer.text ? (combine ? layer.counted : layer.text)(hover.v) : valueText(hover.v, layer)}{drawn === 'rain' && hover.v >= 0.1 && hover.snow > 0.25 ? (hover.snow > 0.7 ? ' snow' : ' sleet') : ''}{hover.when ? `${any ? ', likeliest about' : ' at'} ${weekday(hover.when)} ${hhmm(hover.when)}` : ''} · {hover.lat.toFixed(2)}, {hover.lon.toFixed(2)}
                      </span>
                    )}
                  </div>
                  {product === 'europe' && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: '0.72rem', color: T.mid }}>
                      <span style={{ fontWeight: 800, color: T.text }}>What a storm needs</span>
                      {INGREDIENTS.filter(([k]) => manifest.fields?.[k]).map(([k, name]) => (
                        <button key={k} type="button" onClick={() => setLayerKey(k)} aria-pressed={layerKey === k}
                          style={{ ...pill(layerKey === k ? '#fff7ed' : '#fff', layerKey === k ? '#c2410c' : T.mid), borderColor: layerKey === k ? '#fdba74' : T.border, cursor: 'pointer', fontFamily: 'inherit' }}>{name}</button>
                      ))}
                    </div>
                  )}
                  {drawn ? <DrawnLegend layerKey={layerKey} layer={layer} run={run} /> : <Legend layer={combine ? comboLayer : layer} />}
                  {!combine && drawn !== 'rain' && frame?.stats?.[layerKey] && frame.stats[layerKey].max != null && frame.stats[layerKey].max * (layer.pct ? 1 : (layer.mul || 1)) < layer.stops[0][0] && (
                    <div style={{ fontSize: '0.72rem', color: T.mid }}>
                      Nothing to show for this frame: {layer.pct ? `the highest value anywhere is ${Math.round((frame.stats[layerKey].max || 0) * 100)}%` : 'the field stays below the lowest colour band everywhere'}. The layer is working; there is simply no {layer.label.toLowerCase()} signal at this time.
                    </div>
                  )}
                  {showLightning && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.72rem', color: T.mid, flexWrap: 'wrap' }}>
                      <div role="radiogroup" aria-label="Which strikes" style={{ display: 'inline-flex', padding: 2, borderRadius: 10, background: T.soft, border: `1px solid ${T.border}` }}>
                        {SPANS.map((x) => (
                          <button key={x.id} type="button" role="radio" aria-checked={strikeSpan === x.id} onClick={() => setStrikeSpan(x.id)}
                            style={{ border: 0, borderRadius: 8, padding: '5px 11px', cursor: 'pointer', fontFamily: 'inherit', fontSize: '0.7rem', fontWeight: 750,
                              background: strikeSpan === x.id ? '#fff' : 'transparent', color: strikeSpan === x.id ? T.text : T.mid, boxShadow: strikeSpan === x.id ? '0 1px 3px rgba(15,23,42,0.16)' : 'none' }}>{x.name}</button>
                        ))}
                      </div>
                      <span role="status"><b style={{ color: T.text }}>{strikeText.count}</b> <span>{strikeText.when}</span></span>
                      {strikes?.t.length > 1 && (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <span>earliest</span>
                          {SHADES.map((c) => <i key={c} style={{ width: 11, height: 11, borderRadius: 3, background: c, border: '1px solid rgba(8,14,28,0.6)' }} />)}
                          <span>latest</span>
                        </span>
                      )}
                    </div>
                  )}
                </div>
                <div style={{ ...card, padding: 8, position: 'relative' }}>
                  <NovaMap product={product} manifest={manifest} lead={frame?.lead_min} day={dayView ? dayMeta.date : null} layerKey={layerKey} layer={layer} onHover={setHover}
                    strikes={strikes} combining={!!combine} combined={combined}
                    busyText={comboProg ? `Combining ${comboProg[0]} of ${comboProg[1]} frames…` : null} leadH={shownLeadH}
                    hyper={isHyper ? { run, moments, clock, playing, drawn, tracks: tracks && tracksNow(run, words), pick, onPick: setPick, read: readAt } : null} />
                </div>
                {/* timeline */}
                {!combine && !isHyper && manifest?.days?.length > 0 && (
                  <WholeDayBar title={dayView ? `${dayMeta.label} · whole day` : frame ? `${dayName(frame.valid)} ${hhmm(frame.valid)}` : '—'}
                    checked={threeHourly} onChange={(v) => { setThreeHourly(v); setPlaying(false); }} label="3-hourly view"
                    notes={(
                      <>
                        {dayView && <span style={{ ...pill(T.soft, T.mid) }}>{!before && isChance(layerKey) ? 'chance at any time of the day' : layer.low ? 'lowest value at any time of the day' : 'highest value at any time of the day'}{dayMeta.complete ? '' : ' (part day in this run)'}</span>}
                        {product === 'main' && shownLeadH > 30 && <span style={{ ...pill(T.soft, T.mid) }} title="Beyond about a day and a half the forecast comes mostly from models with 10 to 28 km cells, so the map is drawn smoothed. The numbers are unchanged.">broad areas only this far ahead</span>}
                        {!threeHourly && dayMeta && !dayMeta.fields.includes(layerKey) && <span style={{ ...pill('#fff7ed', '#c2410c') }}>this layer has no whole-day summary · showing {hhmm(frame.valid)}</span>}
                      </>
                    )} />
                )}
                {!combine && isHyper && words && (
                  <div style={{ ...card, padding: '12px 14px', color: T.text }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 900, fontSize: '1.1rem', fontVariantNumeric: 'tabular-nums' }}>{words.day} {words.time}</span>
                      <span style={{ ...pill(T.soft, T.mid) }}>{words.rel}</span>
                      <span style={{ ...pill(words.seen ? '#dcfce7' : '#eff6ff', words.seen ? '#15803d' : '#1d4ed8') }}>{words.seen ? 'Radar picture' : 'Forecast'}</span>
                      <span style={{ ...pill(onLatest ? '#dcfce7' : '#eef2ff', onLatest ? '#15803d' : '#4338ca'), marginLeft: 'auto' }}>{runLine(manifest.init_utc, onLatest)}</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 8 }}>
                      <PlayButton playing={playing} setPlaying={setPlaying} />
                      <HyperTrack clock={clock} moments={moments} words={words} onGrab={() => setPlaying(false)} />
                    </div>
                    {!words.seen && words.frame?.nowcast_weight != null && (
                      <div style={{ marginTop: 6, fontSize: '0.72rem', color: T.mid }}>
                        {words.frame.nowcast_weight >= 0.995 ? 'This picture comes from the radar.' : words.frame.nowcast_weight <= 0.005 ? 'This picture comes from the UKV.'
                          : <>About <b>{Math.round(words.frame.nowcast_weight * 100)}%</b> of this picture comes from the radar, the rest from the UKV.</>}
                      </div>
                    )}
                  </div>
                )}
                {!combine && !isHyper && (threeHourly || !manifest?.days?.length) && (
                <TimeBar title={frame ? `${dayName(frame.valid)} ${hhmm(frame.valid)}` : '—'} count={frames.length} index={idx} onIndex={setIdx}
                  playing={playing} setPlaying={setPlaying} onPrev={prev} onNext={next}
                  badges={(
                    <>
                      <span style={{ ...pill(T.soft, T.mid), fontFamily: MONO }}>valid · {frame ? leadText(frame.lead_min) : '—'}</span>
                      <span style={{ ...pill(onLatest ? '#dcfce7' : '#eef2ff', onLatest ? '#15803d' : '#4338ca'), marginLeft: 'auto' }}>{runLine(manifest.init_utc, onLatest)}</span>
                    </>
                  )}
                  ends={[frames[0] && `${hhmm(frames[0].valid)} T+0`, `every ${manifest.step_h} h to T+${manifest.horizon_h}`,
                    frames.length > 0 && `${dayName(frames[frames.length - 1].valid)} ${hhmm(frames[frames.length - 1].valid)}`]} />
                )}
                {combine && (
                  <CombinePanel slots={slots} days={days} combine={combine} setCombine={setCombine} win={win} stats={comboStats} prog={comboProg} err={comboErr}
                    layerKey={layerKey} layer={layer} any={any} softKm={Math.max(6, Math.round(manifest.grid.dx_m / 1000))} combineStyle={combineStyle} setCombineStyle={setCombineStyle} saving={saving} canSave={!!combined && !comboProg}
                    onSave={saveImage} onClose={() => setCombine(null)} dayTabs={!isHyper} />
                )}
                {isHyper && (
                  <details style={{ ...card, padding: '12px 14px', fontSize: '0.82rem', color: T.mid }}>
                    <summary style={{ cursor: 'pointer', fontWeight: 800, color: T.text }}>How Hyper-Short works</summary>
                    <div style={{ marginTop: 10, maxWidth: 760 }}><HyperHow /></div>
                  </details>
                )}
                {!isHyper && <ChanceNote manifest={manifest} product={product} leadH={frame?.lead_h || 0} />}
              </>
            )}

            {manifest && tab === 'overview' && <Overview manifest={manifest} frame={frame} product={product} />}
            {tab === 'status' && <StatusPanel manifest={manifest} status={status} latest={onLatest} />}
            {tab === 'learning' && product !== 'europe' && <LearningPanel />}
            </>
          )} />
      </div>
    </div>
  );
}
/* the Main Run's two areas */
function AreaSwitch({ area, onPick }) {
  return (
    <div role="radiogroup" aria-label="Area" style={{ display: 'inline-flex', background: T.soft, border: `1px solid ${T.border}`, borderRadius: 12, padding: 3 }}>
      {Object.values(AREAS).map((a) => (
        <button key={a.id} type="button" role="radio" aria-checked={area === a.id} onClick={() => onPick(a.id)}
          style={{ border: 'none', cursor: 'pointer', borderRadius: 9, padding: '7px 13px', fontWeight: 800, fontSize: '0.74rem', fontFamily: 'inherit',
            background: area === a.id ? '#0f172a' : 'transparent', color: area === a.id ? '#fff' : T.mid }}>{a.name}</button>
      ))}
    </div>
  );
}
/* what a chance on the map means: the same on the UK's map and on Europe's */
function ChanceNote({ manifest, product, leadH }) {
  const europe = product === 'europe';
  return (
    <div style={{ ...card, padding: 12, fontSize: '0.72rem', color: T.mid, lineHeight: 1.6, display: 'flex', gap: 8 }}>
      <Info style={{ width: 15, height: 15, flexShrink: 0, color: T.sky }} />
      {meansDay(manifest) ? (
        <span>
          <b>What the thunderstorm chance means:</b> the chance of lightning within 25 miles (40 km). On a whole-day map it is for any time of that day, on a 3-hourly map for the three hours around the time.
          It is checked against real lightning: 10% means it has happened about one time in ten. The first two maps also use the lightning seen just before the run.
          {europe ? ' Over the UK and Ireland this map shows the same as the UK’s own.' : ' In winter it says little beyond about two days ahead.'} Tornado layers show air that favours tornadoes, not a tornado forecast.{europe ? ' Times are UK time.' : ''}
        </span>
      ) : (
        <span>
          <b>This run was made before 23 December 2026,</b>
          {` when the thunderstorm chance changed. Its chances are for lightning within about ${europe ? 25 : Math.round(10 + 0.35 * leadH)} km in three hours, so they read lower than those of newer runs, whose chances are for within 40 km, at any time of the day on a whole-day map.`}
        </span>
      )}
    </div>
  );
}
/* Hyper-Short: the rain to come at the place clicked on the map */
function PlaceCard({ pick, place, run, onClear }) {
  if (run?.archive) return <div style={{ fontSize: '0.78rem', color: T.mid, lineHeight: 1.6, padding: '6px 4px 2px' }}>Of a run this old only the maps are kept.</div>;
  if (!pick) return <div style={{ fontSize: '0.78rem', color: T.mid, lineHeight: 1.6, padding: '6px 4px 2px' }}>Click anywhere on the map to see when rain is coming there.</div>;
  const peak = place?.t ? Math.max(0, ...place.p_thunder.filter((v, i) => v != null && place.t[i] > Date.now() - 9e5 && place.t[i] < Date.now() + 6 * 36e5)) : 0;
  return (
    <div style={{ padding: '6px 4px 2px', color: T.text }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontFamily: MONO, fontSize: '0.68rem', color: T.faint, marginRight: 'auto' }}>{Math.abs(pick.lat).toFixed(2)}°{pick.lat < 0 ? 'S' : 'N'} {Math.abs(pick.lon).toFixed(2)}°{pick.lon < 0 ? 'W' : 'E'}</span>
        <button type="button" onClick={onClear} aria-label="Close" style={{ ...btn, width: 26, height: 26, borderRadius: 8 }}><X style={{ width: 13, height: 13 }} /></button>
      </div>
      {!place ? <div style={{ fontSize: '0.78rem', color: T.mid }}>Loading…</div>
        : place.off ? <div style={{ fontSize: '0.78rem', color: T.mid }}>This place is off the map of Hyper-Short.</div>
          : place.error ? <div style={{ fontSize: '0.78rem', color: '#b91c1c' }}>This place could not be read.</div>
            : (
              <>
                <div style={{ fontWeight: 800, fontSize: '0.9rem', lineHeight: 1.35, margin: '2px 0 8px' }}>{placeWords(place)}</div>
                <PlaceBars d={place} />
                <div style={{ fontSize: '0.7rem', color: T.mid, marginTop: 6 }}>{barsOf(place).hours === 6 ? 'The next 6 hours. Taller is heavier, paler is less certain.' : 'The next 24 hours. Taller is heavier, paler is less certain.'}{peak >= 0.05 ? ` Chance of thunder within 15 km: up to ${Math.round(peak * 100)}%.` : ''}</div>
              </>
            )}
    </div>
  );
}

/* Combine hours: the start and the end (day and time), quick windows, how to combine, and what
   came out of it: the highest value, when it came and the area at each risk level. */
function CombinePanel({ slots, days, combine, setCombine, win, stats, prog, err, layerKey, layer, any, softKm, combineStyle, setCombineStyle, saving, canSave, onSave, onClose, dayTabs }) {
  if (!win.length) return null;
  const accum = layerKey === 'precip_accum';
  const a = win[0], b = win[win.length - 1];
  const setFrom = (t) => setCombine((c) => ({ ...c, from: t, to: Math.max(t, c.to) }));
  const setTo = (t) => setCombine((c) => ({ ...c, to: t, from: Math.min(t, c.from) }));
  /* a day's frame nearest a time of day, so changing the day keeps the hour */
  const near = (key, mins, minT = -Infinity) => slots.filter((x) => x.day === key && x.t >= minT)
    .reduce((best, x) => (!best || Math.abs(x.mins - mins) < Math.abs(best.mins - mins) ? x : best), null)?.t;
  const di = days.findIndex((d) => d.key === a.day);
  const d0 = days[di]?.key, d1 = days[di + 1]?.key;
  const span = (pred) => { const xs = slots.filter(pred); return xs.length ? { from: xs[0].t, to: xs[xs.length - 1].t } : null; };
  const presets = [
    ['Afternoon & evening', '12:00–00:00', span((x) => (x.day === d0 && x.mins >= 720) || (x.day === d1 && x.mins === 0))],
    ['Overnight', '18:00–06:00', span((x) => (x.day === d0 && x.mins >= 1080) || (x.day === d1 && x.mins <= 360))],
    ['Whole day', days[di]?.label || '', span((x) => x.day === d0)],
    ['Next 24 h', `from ${hhmm(a.f.valid)}`, span((x) => x.t >= a.t && x.t <= a.t + 864e5)],
  ];
  const sel = { ...pill('#fff', T.text), padding: '7px 10px', cursor: 'pointer', fontFamily: 'inherit', fontSize: '0.76rem' };
  const picker = (label, s, dayList, times, onPick, minT) => (
    <div role="group" aria-label={label} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <span style={{ fontSize: '0.6rem', fontWeight: 800, letterSpacing: '0.12em', color: T.faint, fontFamily: MONO, width: 34 }}>{label.toUpperCase()}</span>
      <select value={s.day} aria-label={`${label} day`} onChange={(e) => onPick(near(e.target.value, s.mins, minT))} style={sel}>
        {dayList.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}
      </select>
      <select value={s.t} aria-label={`${label} time`} onChange={(e) => onPick(Number(e.target.value))} style={{ ...sel, fontFamily: MONO }}>
        {times.map((x) => <option key={x.t} value={x.t}>{hhmm(x.f.valid)}</option>)}
      </select>
    </div>
  );
  const seg = (on) => ({ border: 'none', cursor: 'pointer', borderRadius: 8, padding: '6px 11px', fontWeight: 800, fontSize: '0.72rem', fontFamily: 'inherit',
    background: on ? '#0f172a' : 'transparent', color: on ? '#fff' : T.mid });
  const group = (aria, items, value, onPick) => (
    <div role="radiogroup" aria-label={aria} style={{ display: 'inline-flex', background: T.soft, border: `1px solid ${T.border}`, borderRadius: 10, padding: 2 }}>
      {items.map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={value === k} onClick={() => onPick(k)} style={seg(value === k)}>{l}</button>)}
    </div>
  );
  const hours = Math.round(((b.t - a.t) / 36e5) * 10) / 10;
  const best = stats?.best;
  const [word, colour] = layer.pct && best != null ? riskWord(best, layer.stops[0][0] < 0.015) : [null, T.text];
  const what = layerKey === 'p_thunder' ? 'thunderstorm risk' : layer.label.toLowerCase();
  return (
    <div style={{ ...card, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div style={{ flex: 1 }}><SectionTitle icon={CalendarRange} text="Combine hours" /></div>
        <button type="button" onClick={onSave} disabled={!canSave || saving} title="Save this window as a 1080×1920 image"
          style={{ ...pill('#fff', T.text), cursor: canSave && !saving ? 'pointer' : 'not-allowed', opacity: canSave ? 1 : 0.5, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <Download style={{ width: 13, height: 13 }} /> {saving ? 'Saving…' : 'Save image'}
        </button>
        <button type="button" onClick={onClose} aria-label="Stop combining hours" title="Back to single times" style={{ ...btn, width: 30, height: 30 }}><X style={{ width: 15, height: 15 }} /></button>
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        {picker('From', a, days, slots.filter((x) => x.day === a.day), setFrom, -Infinity)}
        <span style={{ color: T.faint, fontWeight: 900 }}>→</span>
        {picker('To', b, days.filter((d) => slots.some((x) => x.day === d.key && x.t >= a.t)), slots.filter((x) => x.day === b.day && x.t >= a.t), setTo, a.t)}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {presets.map(([l, sub, w]) => {
          const on = !!w && w.from === a.t && w.to === b.t;
          return (
            <button key={l} type="button" disabled={!w} onClick={() => setCombine((c) => ({ ...c, ...w }))} aria-pressed={on}
              style={{ ...pill(on ? '#0f172a' : '#fff', on ? '#fff' : T.text), cursor: w ? 'pointer' : 'not-allowed', opacity: w ? 1 : 0.45 }}>
              {l} <span style={{ fontWeight: 600, opacity: 0.7 }}>{sub}</span>
            </button>
          );
        })}
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        {accum ? <span style={{ ...pill(T.soft, T.mid) }}>Rain total in the window</span>
          : group('How to combine', [['peak', any ? 'At any time' : layer.low ? 'Lowest' : 'Peak'], ['mean', 'Average']], combine.how, (k) => setCombine((c) => ({ ...c, how: k })))}
        {layer.pct && group('Map style', [['levels', 'Risk levels'], ['shades', 'Shades']], combineStyle, setCombineStyle)}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ fontWeight: 900, fontSize: '0.95rem' }}>{dayName(a.f.valid)} {hhmm(a.f.valid)} → {dayName(b.f.valid)} {hhmm(b.f.valid)}</div>
        <span style={{ ...pill(T.soft, T.mid), fontFamily: MONO }}>{hours} h · {win.length} frame{win.length === 1 ? '' : 's'}</span>
        {prog && <span style={{ ...pill('#e0f2fe', '#0369a1'), fontFamily: MONO }}>combining {prog[0]}/{prog[1]}</span>}
      </div>
      {err && <div style={{ fontSize: '0.74rem', color: '#b91c1c' }}>{err}</div>}
      {!prog && best != null && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '10px 12px', borderRadius: 12, background: layer.pct ? `${colour}14` : T.soft, border: `1px solid ${T.border}` }}>
          {word && <span style={{ ...pill('#fff', colour), fontWeight: 900 }}>{word}</span>}
          <span style={{ fontFamily: MONO, fontWeight: 900, fontSize: '1.35rem' }}>{layer.counted ? layer.counted(best) : valueText(best, layer)}</span>
          <span style={{ fontSize: '0.78rem', color: T.mid }}>
            {accum ? 'the most rain anywhere in the window' : any ? 'the highest chance anywhere in the window' : `${combine.how === 'mean' ? 'highest average' : layer.low ? 'lowest' : 'highest'} ${what} in the window`}
            {stats.when ? <>, {any ? 'likeliest about' : 'at'} <b style={{ color: T.text }}>{dayName(stats.when)} {hhmm(stats.when)}</b></> : null}
          </span>
        </div>
      )}
      {!prog && layer.pct && stats && stats.areas.some((x) => x > 0) && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: '0.7rem', color: T.mid }}>
          <b style={{ color: T.text }}>Area at each level or above</b>
          {RISK_LEVELS.map(([, c, name], q) => stats.areas[q] > 0 && (
            <span key={name} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontFamily: MONO }}>
              <span style={{ width: 10, height: 10, borderRadius: 3, background: `rgb(${c[0]},${c[1]},${c[2]})` }} />{name} {fmtArea(stats.areas[q])}
            </span>
          ))}
        </div>
      )}
      <div style={{ fontSize: '0.7rem', color: T.mid, lineHeight: 1.55 }}>
        {accum ? 'The rain that falls between the first and the last time, from the run’s rain rate (Main Run frames hold for 3 h each).'
          : combine.how === 'mean'
            ? `Average: the mean of the ${win.length} frames at every point. It shows how long a risk lasts and always sits at or below the peak.`
            : any ? 'At any time: the chance at every point at any time in the window, worked out as the whole-day maps are. The longer the window, the higher it is. Hover the map for the chance at a point and its likeliest time.'
            : `Peak: the ${layer.low ? 'lowest' : 'highest'} value at every point at any one time in the window.${layer.pct ? ' The chance of a storm at some point in a long window is higher than any one time’s chance, so read a long window as a floor.' : ''} Hover the map for the value at a point and when it came.`}
        {combineStyle === 'levels' && layer.pct ? ` Risk levels are smoothed over about ${softKm} km like a drawn outlook; the numbers are not.` : ''}
        {dayTabs ? ' The days the window touches are highlighted above; click a day to combine all of it.' : ''}
      </div>
    </div>
  );
}
const SAY = { icon_eu: 'ICON-EU', ifs: 'ECMWF IFS', aifs: 'ECMWF AIFS', mo_global: 'Met Office Global', gfs: 'GFS', ifs_ens: 'ECMWF ensemble', icon_eps: 'ICON-EU ensemble', gefs: 'GFS ensemble', aifs_ens: 'ECMWF AIFS ensemble' };
function EuropeOverview({ manifest, frame }) {
  const at = (t) => t.slice(0, 16).replace('T', ' ');
  const row = (k, last) => {
    const s = manifest.sources[k];
    return (
      <tr key={k} style={{ borderTop: `1px solid ${T.border}` }}>
        <td>{s.label || SAY[k] || k}</td>
        <td style={{ fontFamily: MONO }}>{at(s.cycle_utc)}{s.then_utc && <div style={{ color: T.faint }}>then {at(s.then_utc)}</div>}</td>
        <td style={{ fontFamily: MONO, fontWeight: 800, color: T.text }}>{last}</td>
      </tr>
    );
  };
  const on = frame?.models || {}, ens = frame?.ensembles || {}, all = Object.values(on).reduce((a, b) => a + b, 0) || 1;
  const keys = Object.keys(manifest.sources || {}), missing = Object.entries(manifest.unavailable || {});
  const table = (head, body) => (
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.74rem' }}>
      <thead><tr style={{ textAlign: 'left', color: T.faint }}>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{body}</tbody>
    </table>
  );
  return (
    <>
      <h4 style={{ color: T.text, margin: '16px 0 4px' }}>Models whose air is taken apart</h4>
      {table(['Model', 'Run (UTC)', 'Share at this time'], keys.filter((k) => manifest.sources[k].kind !== 'ens').map((k) => row(k, on[k] != null ? `${Math.round((on[k] / all) * 100)}%` : '—')))}
      <h4 style={{ color: T.text, margin: '16px 0 4px' }}>Ensembles whose every member’s rain is counted</h4>
      {table(['Ensemble', 'Run (UTC)', 'Members at this time'], keys.filter((k) => manifest.sources[k].kind === 'ens').map((k) => row(k, ens[k] ?? '—')))}
      <p style={{ fontSize: '0.74rem' }}>At this time the ensembles make up {Math.round((frame?.ens_share || 0) * 100)}% of the chance, and more with every day ahead.</p>
      {missing.length > 0 && (
        <><h4 style={{ color: T.text, margin: '16px 0 4px' }}>Not used in this run</h4><ul style={{ marginTop: 0 }}>{missing.map(([k, why]) => <li key={k}><b>{SAY[k] || k}</b>: {why}</li>)}</ul></>
      )}
      {manifest.checked && <><h4 style={{ color: T.text, margin: '16px 0 4px' }}>How well it does</h4><p style={{ marginTop: 0 }}>{manifest.checked}</p></>}
    </>
  );
}
function Overview({ manifest, frame, product }) {
  const w = frame?.weights_environment;
  return (
    <div style={{ ...card, padding: 16, fontSize: '0.8rem', color: T.mid, lineHeight: 1.6 }}>
      <h3 style={{ margin: '0 0 6px', color: T.text }}>How this run was made</h3>
      <p style={{ marginTop: 0 }}>{manifest.method}</p>
      {product === 'europe' ? <EuropeOverview manifest={manifest} frame={frame} /> : product === 'main' ? (
        <>
          <h4 style={{ color: T.text, marginBottom: 4 }}>Models used</h4>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.74rem' }}>
            <thead><tr style={{ textAlign: 'left', color: T.faint }}><th>Model</th><th>Cycle (UTC)</th><th>Baseline %</th><th>Used % this frame</th></tr></thead>
            <tbody>
              {Object.entries(manifest.sources || {}).map(([k, s]) => (
                <tr key={k} style={{ borderTop: `1px solid ${T.border}` }}>
                  <td>{s.label}</td><td style={{ fontFamily: MONO }}>{s.cycle_utc.slice(0, 16).replace('T', ' ')}</td>
                  <td style={{ fontFamily: MONO }}>{w?.baseline?.[k] ?? '—'}</td><td style={{ fontFamily: MONO, fontWeight: 800, color: T.text }}>{w?.final?.[k] ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p style={{ fontSize: '0.72rem' }}>Lead window {w?.window}. Weights are the baseline table for this window, renormalised over the sources that are available and cover each cell,
            moved towards verified skill as the record grows, and capped per modelling centre so one family cannot dominate.</p>
          <h4 style={{ color: T.text, marginBottom: 4 }}>Not used in this run</h4>
          <ul style={{ marginTop: 0 }}>{Object.entries(manifest.unavailable || {}).map(([k, why]) => <li key={k}><b>{k}</b>: {why}</li>)}</ul>
        </>
      ) : (
        <>
          <h4 style={{ color: T.text, marginBottom: 4 }}>Inputs</h4>
          <p style={{ marginTop: 0 }}>Observations (radar, lightning) drive the first hours; the latest UKV run ({manifest.ukv_cycle_utc ? manifest.ukv_cycle_utc.slice(0, 16).replace('T', ' ') + ' UTC' : 'not available'}) supplies the 3-D environment and takes over with lead time. Nowcast weight this frame: {frame?.nowcast_weight != null ? Math.round(frame.nowcast_weight * 100) + '%' : '—'}.</p>
          <h4 style={{ color: T.text, marginBottom: 4 }}>Sources</h4>
          <ul style={{ marginTop: 0 }}>{Object.entries(manifest.inputs || {}).map(([k, v]) => <li key={k}><b>{k}</b>: {v}</li>)}</ul>
          <h4 style={{ color: T.text, marginBottom: 4 }}>Not produced by this engine yet</h4>
          <ul style={{ marginTop: 0 }}>{Object.entries(manifest.unavailable || {}).map(([k, why]) => <li key={k}><b>{k}</b>: {why}</li>)}</ul>
          <p><b>Skill horizon:</b> {manifest.skill_horizon}</p>
        </>
      )}
      <p style={{ fontSize: '0.72rem' }}>Grid {manifest.grid.crs} · {manifest.grid.dx_m} m · {manifest.grid.nx}×{manifest.grid.ny} · engine {manifest.engine_version} · calibration: {manifest.calibration}</p>
    </div>
  );
}

/** The word beside the model's name. A run that lost some of its maps says how many, in plain words. */
function runWord(m) {
  if (!m) return 'NO RUN';
  if (m.status !== 'degraded') return m.status.toUpperCase();
  const lost = (m.frames_expected || (m.product === 'main' ? m.horizon_h / 3 + 1 : 0)) - m.frames.length;
  return lost > 1 ? `${lost} MAPS MISSING` : 'MAPS MISSING';
}

function StatusPanel({ manifest, status, latest }) {
  return (
    <div style={{ ...card, padding: 16, fontSize: '0.78rem', color: T.mid, lineHeight: 1.6 }}>
      <h3 style={{ margin: '0 0 6px', color: T.text }}>Run status</h3>
      {manifest && (
        <>
          <div style={{ color: T.text, fontSize: '0.9rem', fontWeight: 800 }}>{runLine(manifest.init_utc, latest)}</div>
          <div>{manifest.run_id} · {manifest.status === 'degraded' ? 'with gaps' : manifest.status} · {manifest.frames.length} frames{manifest.runtime_s >= 60 ? ` · made in ${Math.round(manifest.runtime_s / 60)} min` : ''}</div>
        </>
      )}
      {/* the run still to come: on a line of its own, after the one on show */}
      <div style={{ marginTop: 8, paddingTop: 8, borderTop: `1px solid ${T.border}`, fontSize: '0.72rem', color: T.faint }}>
        Next run due {status?.next_cycle_utc ? runWhen(status.next_cycle_utc) : '—'}, UK time{status?.running ? ` · making a run since ${london(status.running.started, { hour: '2-digit', minute: '2-digit' })}` : ''}
      </div>
      {manifest && (
        <>
          {manifest.validation?.length > 0 && (
            <><h4 style={{ color: T.text, marginBottom: 4 }}>Validation</h4><ul style={{ marginTop: 0 }}>{manifest.validation.map((c) => <li key={c.name}>{c.ok ? '✔' : '✘'} {c.name}: {c.detail}</li>)}</ul></>
          )}
          {manifest.degraded_because?.length > 0 && (
            <><h4 style={{ color: '#b45309', marginBottom: 4 }}>What is missing</h4><ul style={{ marginTop: 0 }}>{manifest.degraded_because.map((d) => <li key={d}>{d}</li>)}</ul></>
          )}
        </>
      )}
      {status?.history?.length > 0 && (
        <><h4 style={{ color: T.text, marginBottom: 4 }}>Recent job history</h4>
          <ul style={{ marginTop: 0, fontFamily: MONO, fontSize: '0.68rem' }}>{status.history.slice(-10).reverse().map((h, i) => <li key={i}>{h.at?.slice(0, 16)} {h.state} {h.run_id || ''}</li>)}</ul></>
      )}
    </div>
  );
}

const WIN = { 0: '0–6 h', 1: '6–24 h', 2: '24–72 h', 3: '72–96 h' };
const pct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`);

function LearningPanel() {
  const [days, setDays] = useState([]);
  const [day, setDay] = useState(null);
  const [rep, setRep] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => { novaFetch('/api/nova/learning/days').then((r) => r.json()).then((d) => { setDays(d.days || []); setDay((d.days || [])[0] || null); }); }, []);
  useEffect(() => {
    if (!day) return;
    novaFetch(`/api/nova/learning/report/${day}`).then((r) => (r.ok ? r.json() : Promise.reject(r.status))).then(setRep).catch((e) => setErr(String(e)));
  }, [day]);
  return (
    <div style={{ ...card, padding: 16, fontSize: '0.78rem', color: T.mid, lineHeight: 1.6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <h3 style={{ margin: 0, color: T.text }}>Nightly learning</h3>
        <select value={day || ''} onChange={(e) => setDay(e.target.value)} aria-label="Learning day" style={{ ...pill(T.soft, T.text), padding: '6px 10px' }}>
          {days.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
        <span style={{ fontSize: '0.7rem' }}>Every night at 00:00 the day's runs are checked against radar and lightning, then the weights are retrained; the equation behind the thunderstorm probability is refitted against lightning and kept only when it does better.</span>
      </div>
      {!days.length && <p>No learning report yet — the first one is written at midnight.</p>}
      {err && <p>Could not load that report.</p>}
      {rep && (
        <>
          <h4 style={{ color: T.text, marginBottom: 4 }}>Analysis</h4>
          <p style={{ marginTop: 0, whiteSpace: 'pre-wrap', color: T.text }}>{rep.ai_analysis || rep.rule_based_analysis || 'Nothing to analyse for this day.'}</p>
          <p style={{ fontSize: '0.68rem', marginTop: -6 }}>{rep.ai_analysis ? 'Written by Claude from the verification numbers below — it cannot change model settings.' : 'Rule-based summary (' + rep.ai_analysis_status + ').'}</p>
          {Object.entries(rep.products || {}).map(([prod, r]) => (
            <div key={prod} style={{ marginTop: 12 }}>
              <h4 style={{ color: T.text, margin: '0 0 4px' }}>{prod === 'main' ? 'TCM Main Run' : 'TCM Hyper-Short'}</h4>
              {Object.keys(r.scores_by_window || {}).length === 0 ? <p style={{ margin: 0 }}>No frames from this product could be verified for this day.</p> : (
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.72rem', fontFamily: MONO }}>
                  <thead><tr style={{ textAlign: 'left', color: T.faint }}><th>Lead</th><th>Brier</th><th>BSS</th><th>Mean p</th><th>Observed</th><th>POD</th><th>FAR</th><th>CSI</th></tr></thead>
                  <tbody>{Object.entries(r.scores_by_window).map(([w, sc]) => (
                    <tr key={w} style={{ borderTop: `1px solid ${T.border}` }}>
                      <td>{WIN[w] || w}</td><td>{sc.brier.toFixed(4)}</td><td>{sc.bss == null ? '—' : sc.bss.toFixed(3)}</td>
                      <td>{pct(sc.mean_p)}</td><td>{pct(sc.event_rate)}</td><td>{pct(sc.pod)}</td><td>{pct(sc.far)}</td><td>{pct(sc.csi)}</td>
                    </tr>))}</tbody>
                </table>
              )}
              {r.diagnosis && Object.keys(r.diagnosis).length > 0 && (
                <div style={{ fontSize: '0.7rem', marginTop: 6 }}>
                  {Object.entries(r.diagnosis).map(([g, d]) => (
                    <div key={g}><b>{g.replace('_', ' ')}</b> ({d.n} cells): MUCAPE {d.mu_cape ?? '—'} J/kg · MLCIN {d.ml_cin ?? '—'} · 0–6 km shear {d.shear_0_6km ?? '—'} m/s · terrain ascent {d.w_oro ?? '—'} m/s · lead {d.lead_h ?? '—'} h</div>
                  ))}
                </div>
              )}
            </div>
          ))}
          <h4 style={{ color: T.text, marginBottom: 4 }}>What the model learned</h4>
          <ul style={{ marginTop: 0, fontSize: '0.72rem' }}>
            {typeof rep.calibration_update === 'object' && Object.entries(rep.calibration_update).map(([k, c]) => (
              <li key={k}>{k}: calibration {c.applied ? 'applied' : 'not applied'} ({c.n_days} days; {c.brier_test_in_force != null ? `Brier on the newest days ${c.brier_test_in_force?.toFixed?.(4) ?? '—'} → ${c.brier_test_new?.toFixed?.(4) ?? '—'}` : `cross-validated Brier ${c.brier_cv_raw?.toFixed?.(4) ?? '—'} → ${c.brier_cv_calibrated?.toFixed?.(4) ?? '—'}`})</li>
            ))}
            {typeof rep.skill_update === 'object' && Object.entries(rep.skill_update).map(([w, m]) => (
              <li key={w}>Model skill {WIN[w] || w}: {Object.entries(m).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(' · ')}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
