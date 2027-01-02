/* Model Data viewer engine: frames, colour scales, contours, overlays, the drawn scene and
   exports.

   Every model arrives on a display grid: the Met Office UKV grid (Lambert equal-area, 1042 x 970
   cells of exactly 2 km), the wider 8 km grid of the global models, or the live radar and satellite
   at 1 km (2084 x 1940). Layers are drawn from their values at the resolution of the screen, on the
   graphics card (lib/modelGL), so they are as sharp at 4K as at any zoom. "Pixels" shows the real
   cells of the UKV, radar and analysis as true squares; "Smooth" interpolates them. The global
   models' 8 km cells are not their real cells, so those are always interpolated.

   A graphic can be two windows in one frame with a white line between them (splitFrame,
   drawPanes), each on its own grid if it needs to be (withGrid). */
import { ICE_STEPS, RADAR_STEPS, SLEET_STEPS, SNOW_STEPS } from '@/lib/rainColours';
import { ukZone } from '@/lib/ukZone';
import { GRIDS, projection } from '@/lib/modelGrids';
import { AROUND, AROUND_BOX, aroundCities, aroundLines, aroundPic, reachesOut, ringOf } from '@/lib/modelAround';
import { drawDrawings } from '@/lib/mapDrawings';
import { CALC } from '@/lib/modelCalc';
import { canDrawCells, drawCells, lutSize } from '@/lib/modelGL';
import { dateTimeWords } from '@/lib/dateFmt';
import { GIFEncoder, quantize, applyPalette } from 'gifenc';
import { SNOW_RISK_LEVELS, SNOW_RISK_NAMES } from '@/lib/frostKey';
import { radarIn } from '@/lib/radarStart';
import { foldCells } from '@/lib/foldCells';
import { betweenTime } from '@/lib/radarTimeline';
import { CHANCE_TABLE, chanceBytes, countMembers, countTable, decodeTable } from '@/lib/chance';

export const API = '/api/modeldata';
/* bump when frames are re-made differently (v2: coarse models smooth, not blocks; v3: the global
   models moved to the wide grid, 26 Oct 2026, so their old UK-grid frames must not come from cache) */
const FRAME_V = 4;                                        // 4: the wide grid grew (15 Nov 2026)
/* and per layer, when one layer's frames change: ptype v2 (12 Nov 2026) carries its kind and strength */
/* the snow layers 2 (30 Dec 2026): what lies and settles, not all that falls (tools/modeldata/mdata/lying.py) */
const VAR_V = { ptype: 2, snow_cond: 2, rain_chance: 2, soil_m: 2, snow_acc: 2, snow_acc6: 2, snow_acc24: 2, snow_swe: 2, snow_24h: 2 };          // soil_m 2 (29 Dec 2026): the AIFS's is no longer dry along the coasts
/* and per model, when a model's frames change: AIFS v2 (13 Nov 2026) its precipitation no longer 1000x */
/* ICON-EU 2: its weather symbols and precipitation types remade with rounded edges (15 Nov 2026) */
/* GDPS 3: its rain rates no longer 1000x at most steps, its own type codes read right (15 Nov 2026) */
/* MWUK SHORT 2 (23 Dec 2026) and MWUK 2 (25 Dec 2026): their rain covers what the radar's does. MWUK 3 and MWUK Europe 2 (25 Dec 2026):
   its temperature, wind and pressure from what each model was measured to be worth (tools/modeldata/mdata/weights.py).
   MWUK 5 and MWUK Europe 4 (26 Dec 2026): running totals that go on where they were when one of its models ends.
   MWUK 6 and MWUK Europe 5 (27 Dec 2026): its visibility from how damp the models' air is, not the middle of theirs.
   MWUK 7 and MWUK Europe 6 (27 Dec 2026): its running totals day by day, each the middle of what its models have for that day.
   MWUK Europe 8 (28 Dec 2026): its temperature, wind and pressure around the UK's map from what each model is worth, too.
   MWUK SHORT 4 and MWUK SHORT Europe 3 (29 Dec 2026): the rain of its fourth and fifth day as wide as the radar's */
const MODEL_V = { aifs: 2, icon: 2, icon_europe: 2, gdps: 3, mix: 4, consensus: 8, consensus_eu: 8, mix_eu: 3 };

/* The display grid in use (lib/modelGrids): the UKV's 2 km grid or the global models' wide 8 km
   one. NX, NY, GRID and REGIONS are live bindings: setGrid() switches them for every importer. */
export let GRID = GRIDS.uk;
export let NX = GRID.nx;
export let NY = GRID.ny;

const UK_REGIONS = {
  ukv: { label: 'Whole UKV area', box: [0, 0, 1042, 970] },
  uk: { label: 'UK & Ireland', box: [273, 98, 756, 741] },
  england: { label: 'England & Wales', box: [457, 392, 738, 730] },
  scotland: { label: 'Scotland', box: [402, 112, 641, 468] },
  ireland: { label: 'Ireland', box: [294, 403, 491, 650] },
  south: { label: 'Southern England', box: [457, 575, 738, 730] },
  north: { label: 'Northern England', box: [536, 394, 673, 557] },
  wales: { label: 'Wales', box: [478, 527, 580, 652] },
  europe: { label: 'North-west Europe', box: [212, 86, 1024, 946] },
};
/* the wide grid's regions, as lon/lat boxes [west, south, east, north] turned into grid boxes */
const WIDE_REGIONS = {
  all: ['Whole map', null],
  europe: ['Europe', [-25, 34, 45, 71]],
  atlantic: ['North Atlantic', [-72, 30, 5, 66]],
  uk: ['UK & Ireland', [-11, 49.6, 2.2, 61]],
  nw: ['North-west Europe', [-16, 43, 16, 62]],
  scandinavia: ['Scandinavia & Iceland', [-25, 54, 32, 72]],
  iberia: ['Iberia & France', [-12, 35.5, 9, 51.5]],
  central: ['Central Europe', [2, 44, 26, 56]],
  east: ['Eastern Europe', [18, 42, 50, 62]],
  med: ['Mediterranean', [-7, 30, 36, 46.5]],
  africa: ['North Africa', [-18, 24, 32, 38]],
};
function wideRegions() {
  const p = projection('eu');
  const out = {};
  for (const [k, [label, ll]] of Object.entries(WIDE_REGIONS)) {
    if (!ll) { out[k] = { label, box: [0, 0, GRIDS.eu.nx, GRIDS.eu.ny] }; continue; }
    const [w, s, e, n] = ll;
    const pts = [];
    for (let i = 0; i <= 8; i++) for (const [lo, la] of [[w + (e - w) * (i / 8), s], [w + (e - w) * (i / 8), n], [w, s + (n - s) * (i / 8)], [e, s + (n - s) * (i / 8)]]) pts.push(p.toGrid(lo, la));
    out[k] = { label, box: [Math.min(...pts.map((q) => q[0])), Math.min(...pts.map((q) => q[1])), Math.max(...pts.map((q) => q[0])), Math.max(...pts.map((q) => q[1]))] };
  }
  return out;
}
export let REGIONS = UK_REGIONS;
/* each grid's static layers' version: a new number when a grid changes shape (the wide grid grew on
   15 Nov 2026), so no browser draws a day-old cached map on it */
const STATIC_V = { eu: 2 };
/** The static layer's URL on the grid in use. */
export const staticUrl = (file, grid = GRID.name) => `${API}/static/${grid === 'uk' ? '' : `${grid}/`}${file}`
  + (STATIC_V[grid] ? `${file.includes('?') ? '&' : '?'}g=${STATIC_V[grid]}` : '');

/** Switch the display grid (by name); returns whether it changed. Cheap: what is worked out per
    grid is kept per grid, so two windows on two grids can take turns on every draw. */
let wideCache = null;
export function setGrid(name) {
  const g = name === 'around' ? AROUND : GRIDS[name] || GRIDS.uk;            // (around: the map beyond the UK grid, lib/modelAround)
  if (g === GRID) return false;
  GRID = g; NX = g.nx; NY = g.ny;
  REGIONS = g.name !== 'eu' ? UK_REGIONS : (wideCache ||= wideRegions());
  BW = Math.round(NX * (g.bs || 2)); BH = Math.round(NY * (g.bs || 2));
  return true;
}
/** Run `fn` on another grid, and come back. */
export function withGrid(name, fn) {
  const was = GRID.name;
  if (was === name) return fn();
  setGrid(name);
  try { return fn(); } finally { setGrid(was); }
}
/** The same place and map scale on another grid. */
export function viewOnGrid(view, from, to) {
  if (from === to || !view) return view;
  const [lon, lat] = projection(from).fromGrid(view.cx, view.cy);
  const [cx, cy] = projection(to).toGrid(lon, lat);
  return { cx, cy, s: view.s * (GRIDS[to].dx / GRIDS[from].dx) };
}
/** Whether a frame is on the grid in use (frames made before the wide grid name none: the UK's). */
export const onGrid = (f) => !f || (f.head?.grid || 'uk') === GRID.name;

/* ── colour scales (our own) ──────────────────────────────────────────────── */
/* (the rain colours themselves are in lib/rainColours.js; light drizzle a little translucent, as in the graphics) */
const RADAR_STOPS = RADAR_STEPS.map(([v, c]) => [v, c, Math.round(255 * (v < 0.2 ? 0.78 : v < 0.6 ? 0.865 : 0.95))]);
const RADAR_KEY = { stops: RADAR_STOPS, floor: 0.05, discrete: true, keySteps: RADAR_STEPS.map(([v]) => v),
  ticks: [0.2, 0.6, 1, 1.4, 2.2, 3, 4, 6, 8, 10, 14, 20, 30] };
/* Precipitation by type and strength (tools/modeldata/mdata/derived.py typed_rate): every model's ptype
   and the radar's radar_type, one byte a cell: 0 dry, else 1 + 63 x kind + level; kind 0 rain, 1 sleet,
   2 snow, 3 ice, and level 0-62 the rate on a log scale from 0.05 to 128 mm/h. Four kinds, each with
   its own colours from light to heavy: rain the radar's, and since 15 Nov 2026 the STRATA motion
   graphics' scales for the rest (mwuk-graphics src/strata/palettes.ts, the user's choice): sleet
   turquoise, snow pink to purple, freezing rain and ice orange, told apart at a glance and none of them
   white, which vanished on the light map. */
const RT_LO = 0.05, RT_HI = 128, RT_LEVELS = 62;
/** A radar_type value as { family, rate } (null when dry). */
export function radarTypeOf(v) {
  const c = Math.round(v);
  if (!(c >= 1 && c <= 252)) return null;
  return { family: Math.floor((c - 1) / 63), rate: RT_LO * (RT_HI / RT_LO) ** (((c - 1) % 63) / RT_LEVELS) };
}
const rtAlpha = (v) => Math.round(255 * (v < 0.2 ? 0.8 : v < 0.6 ? 0.88 : 0.95));
const family = (steps) => ({ stops: steps.map(([v, c]) => [v, c, rtAlpha(v)]), floor: 0.05, discrete: true });
export const RADAR_FAMILIES = [
  { name: 'Rain', short: 'rain', scale: RADAR_KEY },
  { name: 'Sleet', short: 'sleet', scale: family(SLEET_STEPS) },
  { name: 'Snow', short: 'snow', scale: family(SNOW_STEPS) },
  { name: 'Ice', short: 'ice', scale: family(ICE_STEPS) },
];
/** The kinds in the order the keys list them. */
export const KIND_ORDER = [0, 2, 1, 3];                        // rain, snow, sleet, ice
/* ECMWF's type codes (now_ptype) to the kinds, as derived.py KIND_OF: wet snow is snow, rain and
   snow together sleet; freezing rain, ice pellets, freezing drizzle and hail ice */
export const PTYPE_FAMILY = { 1: 0, 11: 0, 7: 1, 5: 2, 6: 2, 3: 3, 8: 3, 10: 3, 12: 3 };
/** A rate's colour in a family (normal or pale, as the page has chosen). */
export const familyColour = (f, rate) => colourAt(RADAR_FAMILIES[f]?.scale || RADAR_KEY, rate);
/* the unit each kind is read in: rain in mm an hour; snow and sleet as cm of fresh snow an hour
   (10:1, so the number is the water's mm/h); ice (freezing rain) in inches an hour */
export const FAMILY_UNITS = { rain: 'mm/h', snow: 'cm/h', sleet: 'cm/h', ice: 'in/h' };
/** A rate (mm/h of water) in its kind's own unit: { value, unit, text }. */
export function familyRate(f, mmh) {
  const short = RADAR_FAMILIES[f]?.short || 'rain', unit = FAMILY_UNITS[short];
  const v = short === 'ice' ? mmh / 25.4 : mmh;
  const txt = short === 'ice' ? (v < 0.01 ? '<0.01' : v.toFixed(v < 0.1 ? 3 : 2)) : v < 10 ? v.toFixed(1) : String(Math.round(v));
  return { value: v, unit, text: `${txt} ${unit}` };
}
const RADAR_TYPE = {
  stops: RADAR_STOPS, floor: 0.5, discrete: true, ticks: [], families: RADAR_FAMILIES, order: KIND_ORDER,
  swatch: [25, 88, 151, 214],                                   // each family at 1 mm/h, for the colours' preview
  code: (v) => { const t = radarTypeOf(v); return t ? baseColour(RADAR_FAMILIES[t.family].scale, t.rate) : null; },
};
/* the same colours for simulated reflectivity: each rain rate as dBZ (Marshall-Palmer, Z = 200 R^1.6) */
const DBZ = (r) => Math.round(10 * Math.log10(200 * r ** 1.6) * 10) / 10;
const RAIN = [[0.1, '#a9d8f7', 150], [0.5, '#5aa7e8', 200], [1, '#2f6fd4', 215], [2, '#1d9f8e', 225], [4, '#6cc04a', 230],
  [8, '#efd23a', 235], [16, '#f08b2c', 240], [32, '#dc3a3a', 245], [64, '#a52284', 250], [100, '#f2e6ff', 255]];
const TOTAL = [[1, '#a9d8f7', 140], [2, '#5aa7e8', 190], [5, '#2f6fd4', 210], [10, '#1d9f8e', 220], [15, '#6cc04a', 228],
  [20, '#efd23a', 235], [30, '#f08b2c', 240], [50, '#dc3a3a', 245], [75, '#a52284', 250], [100, '#5b2a86', 250], [200, '#f2e6ff', 255]];
/* Temperature (3 Dec 2026, at the user's request: "make the colours ... much much better"): full-strength colours
   with a new hue every few degrees through the range the UK lives in, so a frosty glen, a mild coast and a warm
   city read apart at a glance: violet and indigo below -7, blues to freezing, cyan and teal to 4, greens to 10,
   yellow at 14, orange at 18, reds from 22, crimson to purple beyond 28. The pastel mid-tones it replaces turned
   a whole winter map one pale blue-green. */
const TEMP_RICH = [[-30, '#2B0A4F'], [-20, '#4A1A8C'], [-15, '#5A2FC4'], [-10, '#4646DE'], [-7, '#2F5FE6'], [-4, '#1F7FEA'],
  [-2, '#1E9BEB'], [0, '#22B5E6'], [2, '#27C9D2'], [4, '#22C3A4'], [6, '#27B872'], [8, '#55BF45'], [10, '#93CB2E'],
  [12, '#CDD625'], [14, '#F2D21F'], [16, '#F9B41F'], [18, '#F8941F'], [20, '#F3721F'], [22, '#EB5422'], [25, '#DD3528'],
  [28, '#C61F3F'], [32, '#A5176A'], [36, '#7D1583'], [40, '#521066']];
const TEMP = TEMP_RICH.map(([v, c]) => [v, c, 232]);
const WIND = [[5, '#1f4e79', 0], [10, '#2a8c99', 150], [20, '#3fb07a', 185], [30, '#a6cf3e', 200], [40, '#f2cf3a', 215],
  [50, '#f29233', 225], [60, '#e2523a', 235], [70, '#c2245a', 240], [85, '#8b2fb8', 245], [100, '#e9d7ff', 250]];
const CLOUD = [[5, '#ffffff', 0], [25, '#e9eef5', 70], [50, '#f4f7fb', 130], [75, '#fbfcfe', 185], [100, '#ffffff', 225]];
const CAPE = [[50, '#fff3b0', 0], [100, '#fff3b0', 140], [300, '#ffd166', 185], [600, '#f4a261', 205], [1000, '#e76f51', 220],
  [1500, '#d62828', 232], [2500, '#9d0208', 242], [4000, '#6a1b9a', 250]];
const PCT_DRY = [[0, '#8c5a2b', 200], [30, '#c99b54', 190], [60, '#9fce8a', 170], [80, '#4fa3c7', 190], [100, '#2a5fa8', 210]];
/* the deepest snow deep plum, not white (white vanished on the light map; STRATA SNOWACC_STEPS) */
const SNOW = [[0.1, '#dfe9f5', 120], [1, '#c3d3f2', 180], [3, '#9fb0ea', 210], [6, '#8a7fe0', 225], [12, '#a35ad2', 235],
  [25, '#e05cb4', 245], [50, '#8e1e6e', 250]];
const HEIGHT = [[0, '#5b2a86', 210], [300, '#3d5fd0', 200], [600, '#3d93d8', 190], [1000, '#6cc04a', 185],
  [1500, '#efd23a', 190], [2200, '#f08b2c', 200], [3000, '#dc3a3a', 210], [4000, '#f2e6ff', 220]];
/* visibility: each band its own colour, the thickest fog a strong blue, through cyan and green to a
   pale yellow at the edge of fog, then the map clearing in greys as it gets better (3 Dec 2026, the
   user: like the banded visibility maps on television "but have different colours") */
const VIS = [[0, '#2b3cff', 250], [0.2, '#1f7ff0', 246], [0.5, '#12bfd6', 240], [1, '#3fd98a', 232], [2, '#b9e86a', 220], [4, '#eeea9a', 196], [7, '#cfd3c4', 150],
  [10, '#b4bcc6', 110], [20, '#9aa5b3', 70], [40, '#9aa5b3', 30]];
/* the share of a grid box in fog: pale and cool where it is a small chance, through to hot where
   fog is all but certain, in steps of ten so the map can be read off the key */
/* ...drawn as the fog itself (3 Dec 2026, the user's reference: a white and grey fog map): nothing
   where there is none, a thin grey veil at a small share, thickening to white where the whole box is
   in fog. On the light map the same, in slate (LIGHT_SCALES below). */
const FOG_AREAS = [[5, '#9ea9b5', 0], [15, '#a9b3be', 84], [30, '#bcc5cf', 138], [50, '#d2d9e1', 186], [70, '#e6eaef', 220], [85, '#f4f6f8', 238], [100, '#ffffff', 250]];
const FOG_AREAS_LIGHT = [[5, '#ffffff', 0], [15, '#c3ccd6', 80], [30, '#a9b4c1', 130], [50, '#8d99a8', 176], [70, '#73808f', 210], [85, '#5d6a7a', 230], [100, '#4a5766', 244]];
/* visibility inside the fog, each band its own colour: the thicker the fog the hotter. What the fog
   areas don't cover is no data, and the top of the scale is clear, so fog thins away through these */
const FOG_VIS = [[0, '#2b3cff', 252], [50, '#2257f2', 250], [100, '#1f7ff0', 248], [150, '#18a3ea', 246], [200, '#12bfd6', 244], [300, '#14cfae', 240], [400, '#3fd98a', 236],
  [500, '#7fe070', 232], [750, '#b9e86a', 226], [1000, '#e2ec7c', 214], [2000, '#f4f1b8', 176], [5000, '#f4f1b8', 0]];
const RAD = [[0, '#0b1a2b', 0], [50, '#2a3a5c', 140], [200, '#7a4d8c', 180], [400, '#d9643a', 205], [700, '#f2c43a', 225], [1000, '#fff6c2', 240]];
const JET = [[60, '#5aa7e8', 0], [80, '#5aa7e8', 150], [100, '#2f6fd4', 190], [120, '#1d9f8e', 210], [140, '#efd23a', 225],
  [160, '#f08b2c', 235], [180, '#dc3a3a', 245], [210, '#a52284', 250], [250, '#f2e6ff', 255]];
const DIVERGE = (lo, hi) => [[lo, '#2b4fb3', 210], [lo / 2, '#5aa7e8', 170], [0, '#e8edf2', 40], [hi / 2, '#f08b2c', 190], [hi, '#c2245a', 220]];

const SCALES = {
  precip_rate: RADAR_KEY,
  rain_rate: RADAR_KEY,
  conv_rain: RADAR_KEY,
  precip_1h: RADAR_KEY,
  precip_total: { stops: TOTAL, floor: 1, discrete: true, ticks: [1, 2, 5, 10, 15, 20, 30, 50, 75, 100], contours: [5, 10, 20, 30, 50, 100], label: true },
  hail_rate: { stops: RAIN, floor: 0.05, discrete: true, ticks: [0.1, 0.5, 1, 2, 4, 8, 16] },
  refc: { stops: RADAR_STOPS.map(([v, c, a]) => [DBZ(v), c, a]), floor: DBZ(0.05), discrete: true,
    keySteps: RADAR_STEPS.map(([v]) => DBZ(v)), ticks: [0.2, 1, 3, 6, 10, 20, 40].map(DBZ) },
  radar: RADAR_KEY,
  radar_type: RADAR_TYPE,
  snow_rate: { stops: SNOW, floor: 0.1, discrete: true, ticks: [0.1, 1, 3, 6, 12, 25] },
  snow_1h: { stops: SNOW, floor: 0.1, discrete: true, ticks: [0.1, 1, 3, 6, 12, 25] },
  snow_total: { stops: SNOW, floor: 0.1, discrete: true, ticks: [0.1, 1, 3, 6, 12, 25, 50] },
  snow_swe: { stops: SNOW, floor: 0.5, discrete: true, ticks: [1, 3, 6, 12, 25, 50] },
  snow_depth: { stops: SNOW, floor: 0.5, discrete: true, ticks: [1, 3, 6, 12, 25, 50] },
  t2: { stops: TEMP, ticks: [-15, -8, -3, 0, 3, 6, 10, 14, 18, 22, 26, 30], zero: true },
  t2max: { stops: TEMP, ticks: [-15, -8, -3, 0, 3, 6, 10, 14, 18, 22, 26, 30], zero: true },
  t2min: { stops: TEMP, ticks: [-15, -8, -3, 0, 3, 6, 10, 14, 18, 22, 26, 30], zero: true },
  td2: { stops: TEMP, ticks: [-15, -8, -3, 0, 3, 6, 10, 14, 18, 22] },
  tskin: { stops: TEMP, ticks: [-15, -8, -3, 0, 3, 6, 10, 14, 18, 22, 26, 30], zero: true },
  feels: { stops: TEMP, ticks: [-15, -8, -3, 0, 3, 6, 10, 14, 18, 22, 26, 30], zero: true },
  t850: { stops: TEMP.map(([v, c, a]) => [v * 0.8 - 4, c, a]), ticks: [-20, -12, -6, -2, 0, 4, 8, 12, 16], zero: true },
  t500: { stops: TEMP.map(([v, c, a]) => [v * 1.1 - 32, c, a]), ticks: [-50, -42, -36, -30, -26, -20, -14] },
  wbpt850: { stops: TEMP.map(([v, c, a]) => [v * 0.7 + 2, c, a]), ticks: [-6, -2, 0, 2, 6, 10, 14, 18, 22] },
  rh2: { stops: PCT_DRY, ticks: [0, 20, 40, 60, 80, 100] },
  rh700: { stops: PCT_DRY, ticks: [0, 20, 40, 60, 80, 100] },
  wind10: { stops: WIND, floor: 5, ticks: [10, 20, 30, 40, 50, 60, 70, 85, 100] },
  gust10: { stops: WIND, floor: 5, ticks: [10, 20, 30, 40, 50, 60, 70, 85, 100] },
  gust_max: { stops: WIND, floor: 5, ticks: [10, 20, 30, 40, 50, 60, 70, 85, 100] },
  gust_peak: { stops: WIND, floor: 5, ticks: [10, 20, 30, 40, 50, 60, 70, 85, 100] },
  wind100: { stops: WIND, floor: 5, ticks: [10, 20, 30, 40, 50, 60, 70, 85, 100] },
  wind850: { stops: JET.map(([v, c, a]) => [v * 0.6, c, a]), ticks: [36, 48, 60, 72, 84, 96, 108, 126] },
  wind500: { stops: JET.map(([v, c, a]) => [v * 0.8, c, a]), ticks: [48, 64, 80, 96, 112, 128, 144, 168] },
  wind250: { stops: JET, ticks: [80, 100, 120, 140, 160, 180, 210, 250] },
  mslp: { stops: [[960, '#5b2a86', 150], [985, '#2f6fd4', 130], [1000, '#1d9f8e', 105], [1013, '#2a3a5c', 40], [1025, '#efd23a', 105], [1040, '#f08b2c', 140]],
    ticks: [960, 980, 1000, 1013, 1025, 1040], contours: 'every4', label: true, line: 'rgba(236,243,250,0.82)' },
  z500: { stops: [[500, '#5b2a86', 170], [520, '#3d5fd0', 160], [540, '#3d93d8', 150], [552, '#6cc04a', 150], [564, '#efd23a', 160], [576, '#f08b2c', 170], [588, '#dc3a3a', 180]],
    ticks: [504, 516, 528, 540, 552, 564, 576, 588], contours: 'every6', label: true, line: 'rgba(236,243,250,0.82)' },
  tcc: { stops: CLOUD, floor: 5, ticks: [10, 25, 50, 75, 100] },
  lcc: { stops: CLOUD, floor: 5, ticks: [10, 25, 50, 75, 100] },
  mcc: { stops: CLOUD, floor: 5, ticks: [10, 25, 50, 75, 100] },
  hcc: { stops: CLOUD, floor: 5, ticks: [10, 25, 50, 75, 100] },
  cloud_1000ft: { stops: CLOUD, floor: 5, ticks: [10, 25, 50, 75, 100] },
  fog: { stops: FOG_AREAS, floor: 5, ticks: [10, 25, 50, 75, 100] },
  fog_chance: { stops: FOG_AREAS, floor: 5, ticks: [10, 25, 50, 75, 100] },            // MWUK's chance of fog (mdata/fog.py)
  fog_vis: { stops: FOG_VIS, discrete: true, keySteps: [0, 50, 100, 150, 200, 300, 400, 500, 750, 1000, 2000], ticks: [0, 50, 100, 150, 200, 300, 400, 500, 750, 1000, 2000] },
  cloud_base: { stops: [[0, '#ffffff', 230], [150, '#e3e6ea', 200], [300, '#b8c4d6', 170], [600, '#8aa0c0', 140], [1200, '#5a7aa8', 100], [2500, '#3d5fd0', 60], [5000, '#2a3a5c', 0]],
    ticks: [0, 150, 300, 600, 1200, 2500] },
  vis: { stops: VIS, discrete: true, keySteps: [0, 0.2, 0.5, 1, 2, 4, 7, 10, 20, 40], ticks: [0, 0.2, 0.5, 1, 2, 4, 7, 10, 20, 40] },
  cape_mu: { stops: CAPE, floor: 50, ticks: [100, 300, 600, 1000, 1500, 2500, 4000] },
  cape_sb: { stops: CAPE, floor: 50, ticks: [100, 300, 600, 1000, 1500, 2500, 4000] },
  cape_ml: { stops: CAPE, floor: 50, ticks: [100, 300, 600, 1000, 1500, 2500, 4000] },
  cin_sb: { stops: [[-500, '#2a1f6b', 220], [-200, '#3d5fd0', 200], [-100, '#5aa7e8', 170], [-50, '#a9d8f7', 130], [-10, '#e8edf2', 0]], ticks: [-500, -200, -100, -50, -10] },
  cin_mu: { stops: [[-500, '#2a1f6b', 220], [-200, '#3d5fd0', 200], [-100, '#5aa7e8', 170], [-50, '#a9d8f7', 130], [-10, '#e8edf2', 0]], ticks: [-500, -200, -100, -50, -10] },
  li: { stops: [[-10, '#6a1b9a', 240], [-6, '#d62828', 230], [-3, '#f4a261', 210], [-1, '#ffd166', 170], [1, '#a9d8f7', 60], [5, '#2f6fd4', 120], [12, '#1f2f5c', 160]], ticks: [-8, -6, -3, -1, 0, 2, 5, 10] },
  srh3: { stops: [[50, '#a9d8f7', 0], [100, '#a9d8f7', 150], [200, '#efd23a', 200], [300, '#f08b2c', 220], [450, '#dc3a3a', 235], [600, '#a52284', 250]], ticks: [100, 200, 300, 450, 600] },
  lightning: { stops: [[0.005, '#fde68a', 160], [0.05, '#fbbf24', 210], [0.2, '#f97316', 230], [0.5, '#dc2626', 240], [1, '#a21caf', 250], [3, '#ffffff', 255]], floor: 0.005, discrete: true, ticks: [0.005, 0.05, 0.2, 0.5, 1, 3] },
  pw: { stops: [[5, '#8c5a2b', 170], [12, '#c99b54', 160], [18, '#9fce8a', 170], [25, '#4fa3c7', 190], [32, '#2f6fd4', 210], [40, '#5b2a86', 225], [50, '#e05cb4', 240]], ticks: [5, 12, 18, 25, 32, 40, 50] },
  frz: { stops: HEIGHT, ticks: [0, 300, 600, 1000, 1500, 2200, 3000, 4000] },
  wbfz: { stops: HEIGHT, ticks: [0, 300, 600, 1000, 1500, 2200, 3000, 4000] },
  trop_p: { stops: [[120, '#dc3a3a', 200], [200, '#f08b2c', 190], [280, '#efd23a', 180], [350, '#6cc04a', 180], [420, '#3d93d8', 190], [500, '#5b2a86', 210]], ticks: [150, 200, 250, 300, 350, 400, 450] },
  sw_down: { stops: RAD, ticks: [50, 200, 400, 700, 1000] },
  lw_down: { stops: [[200, '#1f2f5c', 180], [260, '#3d5fd0', 170], [300, '#5aa7e8', 160], [340, '#efd23a', 180], [380, '#f08b2c', 200], [420, '#dc3a3a', 220]], ticks: [220, 260, 300, 340, 380, 420] },
  uv_down: { stops: RAD.map(([v, c, a]) => [v / 550, c, a]), ticks: [0.1, 0.4, 0.8, 1.2, 1.6] },   // UKV/Global UV is ~UV-B: 0-2 W/m²
  shf: { stops: DIVERGE(-150, 450), ticks: [-150, -75, 0, 150, 300, 450] },
  windchill: { stops: TEMP, ticks: [-15, -8, -3, 0, 3, 6, 10, 14, 18, 22], zero: true },
  wdir10: { stops: [[0, '#000000', 0], [360, '#000000', 0]], ticks: [] },
  /* weather type: one colour per code (mdata/derived.py WX_NAMES) */
  wx: { stops: [[0, '#f6d860', 70], [1, '#cfdcea', 70], [2, '#aab8c8', 110], [3, '#8995a6', 140], [4, '#d8d2c4', 170], [5, '#a9d8f7', 170],
    [6, '#5aa7e8', 190], [7, '#2f6fd4', 210], [8, '#1d3fa8', 225], [9, '#9a8fe0', 210], [10, '#d9e4f7', 200], [11, '#b9c8f2', 215],
    [12, '#8a7fe0', 230], [13, '#f2a93a', 235], [14, '#e2322e', 240]], discrete: true, keySteps: [...Array(15).keys()],
  ticks: [0, 2, 4, 6, 8, 9, 11, 13], keyLabel: (v) => ['Clear', 'Part cloud', 'Cloudy', 'Overcast', 'Fog', 'Drizzle', 'Lt rain', 'Rain', 'Heavy', 'Sleet', 'Lt snow', 'Snow', 'Hvy snow', 'Thunder', 'Hail'][Math.round(v)] },
  /* sea state */
  swh: { stops: [[0.25, '#cfe8f7', 120], [0.5, '#9fd3ef', 160], [1, '#5aa7e8', 185], [2, '#2f6fd4', 205], [3, '#1d9f8e', 215], [4, '#6cc04a', 222],
    [5, '#efd23a', 230], [6, '#f08b2c', 236], [8, '#dc3a3a', 242], [10, '#a52284', 248], [14, '#f2e6ff', 252]], floor: 0.25, discrete: true,
  ticks: [0.5, 1, 2, 3, 4, 5, 6, 8, 10, 14], contours: [2, 4, 6, 8], label: true, line: 'rgba(236,243,250,0.75)' },
  mwp: { stops: [[2, '#1f2f5c', 150], [5, '#3d5fd0', 170], [8, '#3d93d8', 185], [11, '#6cc04a', 200], [14, '#efd23a', 215], [17, '#f08b2c', 225], [20, '#dc3a3a', 235]], ticks: [3, 5, 8, 11, 14, 17, 20] },
  pp1d: { stops: [[2, '#1f2f5c', 150], [5, '#3d5fd0', 170], [8, '#3d93d8', 185], [11, '#6cc04a', 200], [14, '#efd23a', 215], [17, '#f08b2c', 225], [22, '#dc3a3a', 235]], ticks: [3, 5, 8, 11, 14, 17, 22] },
  mwd: { stops: [[0, '#000000', 0], [360, '#000000', 0]], ticks: [] },
  dust_aod: { stops: [[0.02, '#e9e1c8', 0], [0.05, '#ecd9a6', 120], [0.1, '#e6c27a', 165], [0.2, '#d99a4a', 200], [0.4, '#b8662e', 225], [0.8, '#7a3a1c', 240]], floor: 0.02, ticks: [0.05, 0.1, 0.2, 0.4, 0.8] },
  pm10: { stops: [[10, '#7cc8a0', 0], [20, '#a6cf3e', 140], [40, '#efd23a', 180], [60, '#f08b2c', 205], [100, '#dc3a3a', 225], [180, '#a52284', 240]], floor: 10, ticks: [20, 40, 60, 100, 180] },
  /* the new models' own fields (15 Nov 2026: GDPS, ARPEGE, AROME, HARMONIE) */
  rain_total: { stops: TOTAL, floor: 1, discrete: true, ticks: [1, 2, 5, 10, 15, 20, 30, 50, 75, 100], contours: [5, 10, 20, 30, 50, 100], label: true },
  frzr_total: { stops: [[0.2, '#FFE2C4', 150], [1, '#FFB066', 195], [3, '#F77D1D', 215], [6, '#C95209', 230], [12, '#883506', 242], [25, '#4F1F04', 250]],
    floor: 0.2, discrete: true, ticks: [0.2, 1, 3, 6, 12, 25] },
  icep_total: { stops: [[0.2, '#FFE2C4', 150], [1, '#FFB066', 195], [3, '#F77D1D', 215], [6, '#C95209', 230], [12, '#883506', 242], [25, '#4F1F04', 250]],
    floor: 0.2, discrete: true, ticks: [0.2, 1, 3, 6, 12, 25] },
  tt: { stops: [[40, '#cfe8f7', 0], [44, '#9fd3ef', 150], [48, '#efd23a', 200], [52, '#f08b2c', 225], [56, '#dc3a3a', 240], [60, '#a52284', 250]],
    floor: 40, discrete: true, ticks: [40, 44, 48, 52, 56, 60] },
  showalter: { stops: [[-9, '#6a1b9a', 245], [-6, '#d62828', 235], [-3, '#f4a261', 215], [0, '#ffd166', 185], [3, '#a9d8f7', 70], [6, '#2f6fd4', 0]], ticks: [-9, -6, -3, 0, 3] },
  uv_index: { stops: [[0.5, '#4eb400', 120], [2.5, '#a0ce00', 170], [3, '#f7e400', 195], [5.5, '#f8b600', 205], [6, '#f88700', 215], [7.5, '#f85900', 222],
    [8, '#e82c0e', 228], [10.5, '#d8001d', 236], [11, '#b54cff', 242], [14, '#998cff', 248]], floor: 0.5, ticks: [1, 3, 6, 8, 11, 14] },
  /* layers made from other layers (tools/modeldata/mdata/recipes.py, 15 Nov 2026) */
  tw2: { stops: TEMP, ticks: [-15, -8, -3, 0, 3, 6, 10, 14, 18, 22, 26, 30], zero: true },
  humidex: { stops: TEMP, ticks: [-15, -8, -3, 0, 3, 6, 10, 14, 18, 22, 26, 30], zero: true },
  apparent: { stops: TEMP, ticks: [-15, -8, -3, 0, 3, 6, 10, 14, 18, 22, 26, 30], zero: true },
  td850: { stops: TEMP.map(([v, c, a]) => [v * 0.8 - 4, c, a]), ticks: [-20, -12, -6, -2, 0, 4, 8, 12, 16], zero: true },
  dpd2: { stops: [[0, '#2f6fd4', 205], [2, '#5aa7e8', 190], [5, '#a9d8f7', 160], [10, '#efd23a', 190], [15, '#f08b2c', 215], [25, '#dc3a3a', 235]], ticks: [0, 2, 5, 10, 15, 20, 25] },
  t2_change24: { stops: [[-15, '#1d3fa8', 240], [-8, '#2f6fd4', 222], [-3, '#a9d8f7', 175], [-0.5, '#eef4fb', 0], [0.5, '#fbeee4', 0], [3, '#f9c79a', 175],
    [8, '#e2523a', 222], [15, '#a52284', 240]], ticks: [-15, -8, -3, 0, 3, 8, 15] },
  inversion: { stops: [[-1, '#ffffff', 0], [0, '#fde68a', 110], [3, '#fbbf24', 180], [6, '#f97316', 212], [10, '#dc2626', 232], [15, '#7f1d1d', 245]], ticks: [0, 3, 6, 10, 15] },
  lcl: { stops: [[0, '#5f6b7d', 225], [300, '#8592a4', 205], [600, '#b3becb', 175], [1000, '#dde4ec', 120], [1500, '#eef2f6', 50], [2500, '#ffffff', 0]],
    ticks: [0, 300, 600, 1000, 1500, 2500] },
  precip_6h: { stops: TOTAL, floor: 1, discrete: true, ticks: [1, 2, 5, 10, 15, 20, 30, 50, 75, 100] },
  /* 3 Dec 2026: more windows of rain and snow, visibility in miles, the fog estimate and a few ingredients (mdata/recipes.py) */
  precip_3h: { stops: TOTAL, floor: 1, discrete: true, ticks: [1, 2, 5, 10, 15, 20, 30, 50, 75, 100] },
  precip_12h: { stops: TOTAL, floor: 1, discrete: true, ticks: [1, 2, 5, 10, 15, 20, 30, 50, 75, 100] },
  precip_48h: { stops: TOTAL, floor: 1, discrete: true, ticks: [1, 2, 5, 10, 15, 20, 30, 50, 75, 100], contours: [20, 50, 100], label: true },
  precip_72h: { stops: TOTAL, floor: 1, discrete: true, ticks: [1, 2, 5, 10, 15, 20, 30, 50, 75, 100], contours: [20, 50, 100], label: true },
  snow_acc6: { stops: SNOW, floor: 0.1, discrete: true, ticks: [0.1, 1, 3, 6, 12, 25, 50], contours: [1, 5, 10, 20], label: true },
  snow_acc24: { stops: SNOW, floor: 0.1, discrete: true, ticks: [0.1, 1, 3, 6, 12, 25, 50], contours: [1, 5, 10, 20], label: true },
  vis_mi: { stops: [[0, '#2b3cff', 250], [0.1, '#1f7ff0', 246], [0.25, '#12bfd6', 240], [0.5, '#3fd98a', 232], [1, '#b9e86a', 220], [2, '#eeea9a', 196], [4, '#cfd3c4', 150],
    [6, '#b4bcc6', 110], [10, '#9aa5b3', 70], [20, '#9aa5b3', 30]], discrete: true, keySteps: [0, 0.1, 0.25, 0.5, 1, 2, 4, 6, 10, 20], ticks: [0, 0.1, 0.25, 0.5, 1, 2, 4, 6, 10, 20] },
  fog_risk: { stops: [[1, '#9ea9b5', 0], [2.5, '#a9b3be', 96], [4, '#bcc5cf', 150], [6, '#d2d9e1', 196], [8, '#e9edf1', 228], [10, '#ffffff', 250]], floor: 1, ticks: [2, 4, 6, 8, 10] },
  t2_change3: { stops: [[-10, '#1d3fa8', 240], [-5, '#2f6fd4', 222], [-2, '#a9d8f7', 175], [-0.5, '#eef4fb', 0], [0.5, '#fbeee4', 0], [2, '#f9c79a', 175], [5, '#ec6a3a', 222], [10, '#a81d2c', 240]],
    ticks: [-10, -5, -2, 0, 2, 5, 10] },
  vpd: { stops: [[0, '#2a5fa8', 200], [0.2, '#4fa3c7', 185], [0.5, '#9fce8a', 170], [1, '#efd23a', 190], [1.8, '#f08b2c', 210], [3, '#dc3a3a', 228], [4.5, '#8c2a2a', 240]], ticks: [0.2, 0.5, 1, 1.8, 3, 4.5] },
  gust_factor: { stops: [[1.2, '#a9d8f7', 0], [1.5, '#a9d8f7', 130], [1.8, '#3fb07a', 180], [2.2, '#f2cf3a', 205], [2.8, '#f08b2c', 222], [3.5, '#dc3a3a', 236], [4.5, '#a52284', 246]],
    floor: 1.4, ticks: [1.5, 1.8, 2.2, 2.8, 3.5, 4.5] },
  mslp_tend6: { stops: [[-18, '#5b2a86', 240], [-10, '#2f6fd4', 222], [-4, '#a9d8f7', 170], [-1, '#eef4fb', 0], [1, '#fbeee4', 0], [4, '#f9c79a', 170], [10, '#ec6a3a', 222], [18, '#a81d2c', 240]],
    ticks: [-18, -10, -4, 0, 4, 10, 18] },
  wmaxshear: { stops: [[200, '#e0f3db', 0], [300, '#a8ddb5', 150], [500, '#fed976', 190], [800, '#fd8d3c', 212], [1100, '#e31a1c', 228], [1500, '#800026', 240]],
    floor: 250, ticks: [300, 500, 800, 1100, 1500] },
  precip_24h: { stops: TOTAL, floor: 1, discrete: true, ticks: [1, 2, 5, 10, 15, 20, 30, 50, 75, 100] },
  frost_risk: { stops: [[1, '#a9d8f7', 195], [2, '#5aa7e8', 222], [3, '#7b5cd6', 240]], floor: 1, discrete: true,
    keySteps: [1, 2, 3], ticks: [1, 2, 3], keyLabel: (v) => ['', 'Low', 'Moderate', 'High'][Math.round(v)] },
  ice_risk: { stops: [[1, '#cbd5e1', 195], [2, '#f59e0b', 225], [3, '#dc2626', 240]], floor: 1, discrete: true,
    keySteps: [1, 2, 3], ticks: [1, 2, 3], keyLabel: (v) => ['', 'Low', 'Moderate', 'High'][Math.round(v)] },
  beaufort: { stops: [[1, '#e0f2fe', 60], [2, '#bae6fd', 110], [3, '#7dd3fc', 150], [4, '#38bdf8', 175], [5, '#34d399', 190], [6, '#a3e635', 205],
    [7, '#facc15', 215], [8, '#fb923c', 225], [9, '#f97316', 232], [10, '#ef4444', 238], [11, '#be123c', 244], [12, '#7e22ce', 250]], floor: 1, discrete: true,
    keySteps: [...Array(12).keys()].map((k) => k + 1), ticks: [...Array(12).keys()].map((k) => k + 1),
    keyLabel: (v) => ['Calm', 'F1 light air', 'F2 light breeze', 'F3 gentle', 'F4 moderate', 'F5 fresh', 'F6 strong', 'F7 near gale', 'F8 gale', 'F9 severe gale',
      'F10 storm', 'F11 violent storm', 'F12 hurricane'][Math.round(v)] },
  sea_effect: { stops: [[10, '#e0f2fe', 0], [13, '#a5f3fc', 160], [16, '#67e8f9', 195], [20, '#a78bfa', 218], [25, '#7c3aed', 235], [30, '#4c1d95', 246]],
    floor: 10, ticks: [13, 16, 20, 25, 30] },
  wind_power: { stops: [[50, '#e0f2fe', 0], [200, '#93c5fd', 150], [500, '#3b82f6', 192], [1000, '#10b981', 212], [2000, '#f59e0b', 230], [4000, '#dc2626', 245]],
    floor: 50, ticks: [200, 500, 1000, 2000, 4000] },
  mslp_change24: { stops: [[-30, '#7f1d1d', 245], [-15, '#dc2626', 230], [-5, '#fca5a5', 175], [-1, '#fff', 0], [1, '#fff', 0], [5, '#93c5fd', 175],
    [15, '#2563eb', 230], [30, '#1e3a8a', 245]], ticks: [-30, -15, -5, 0, 5, 15, 30] },
  mslp_tend3: { stops: [[-10, '#7f1d1d', 245], [-5, '#dc2626', 230], [-2, '#fca5a5', 175], [-0.4, '#fff', 0], [0.4, '#fff', 0], [2, '#93c5fd', 175],
    [5, '#2563eb', 230], [10, '#1e3a8a', 245]], ticks: [-10, -5, -2, 0, 2, 5, 10] },
  thetae850: { stops: [[270, '#3b2a8f', 222], [280, '#3d5fd0', 212], [290, '#3d93d8', 202], [300, '#9fdfc6', 195], [310, '#e4e581', 205], [320, '#f19a48', 218],
    [330, '#e6683a', 230], [340, '#d03b34', 240], [350, '#a3163c', 246]], ticks: [280, 290, 300, 310, 320, 330, 340] },
  lapse85: { stops: [[3, '#2f6fd4', 0], [5, '#a9d8f7', 140], [6, '#efd23a', 192], [7, '#f08b2c', 216], [8, '#dc3a3a', 235], [9.5, '#a52284', 246]], ticks: [5, 6, 7, 8, 9.5] },
  lapse75: { stops: [[3, '#2f6fd4', 0], [5, '#a9d8f7', 140], [6, '#efd23a', 192], [7, '#f08b2c', 216], [8, '#dc3a3a', 235], [9.5, '#a52284', 246]], ticks: [5, 6, 7, 8, 9.5] },
  aod: { stops: [[0.05, '#e9e1c8', 0], [0.1, '#e9d9a8', 110], [0.2, '#e6c27a', 160], [0.4, '#d99a4a', 200], [0.7, '#b8662e', 225], [1.2, '#7a3a1c', 240]], floor: 0.05, ticks: [0.1, 0.2, 0.4, 0.7, 1.2] },
  pm25: { stops: [[5, '#7cc8a0', 0], [10, '#a6cf3e', 140], [20, '#efd23a', 180], [35, '#f08b2c', 205], [55, '#dc3a3a', 225], [100, '#a52284', 240]], floor: 5, ticks: [10, 20, 35, 55, 100] },
  /* added 26 Oct 2026 with the further fields of each model */
  rain_1h: RADAR_KEY,
  hail_1h: { stops: RAIN, floor: 0.05, discrete: true, ticks: [0.1, 0.5, 1, 2, 4, 8, 16] },
  conv_total: { stops: TOTAL, floor: 1, discrete: true, ticks: [1, 2, 5, 10, 15, 20, 30, 50, 75, 100], contours: [5, 10, 20, 50], label: true },
  /* precipitation type and strength, every model's (GFS's yes/no types and ECMWF's codes are turned into the four kinds) */
  ptype: RADAR_TYPE,
  frozen_pct: { stops: [[5, '#dfe9f5', 120], [25, '#b9c8f2', 170], [50, '#9a8fe0', 200], [75, '#8a7fe0', 220], [100, '#ffffff', 235]], floor: 5, ticks: [5, 25, 50, 75, 100] },
  snow_acc: { stops: SNOW.map(([v, c, a]) => [v, c, a]), floor: 0.1, discrete: true, ticks: [0.1, 1, 3, 6, 12, 25, 50], contours: [1, 5, 10, 20], label: true },
  /* added 13 Nov 2026 with AIFS's and the GEFS mean's further fields */
  snow_cover: { stops: [[5, '#c9d6e6', 90], [25, '#d9e4f2', 140], [50, '#e6eef8', 185], [75, '#f1f6fc', 215], [95, '#ffffff', 235]], floor: 5,
    ticks: [5, 25, 50, 75, 100] },
  soil_t: { stops: TEMP, ticks: [-10, -3, 0, 3, 6, 10, 14, 18, 22, 26, 30], zero: true },
  soil_m: { stops: [[5, '#8c5a2b', 200], [15, '#c99b54', 190], [25, '#d8c27a', 180], [35, '#9fce8a', 175], [45, '#4fa3c7', 195], [60, '#2a5fa8', 215],
    [80, '#1d3f80', 230]], ticks: [5, 15, 25, 35, 45, 60, 80] },
  /* added 15 Nov 2026 with DWD ICON-EU's further fields */
  sp: { stops: [[700, '#5b2a86', 200], [850, '#3d5fd0', 185], [950, '#3d93d8', 165], [990, '#6cc04a', 150], [1010, '#efd23a', 160], [1030, '#f08b2c', 180]],
    ticks: [700, 850, 950, 990, 1010, 1030] },
  q2: { stops: [[1, '#8c5a2b', 190], [3, '#c99b54', 180], [5, '#9fce8a', 175], [8, '#4fa3c7', 190], [12, '#2a5fa8', 210], [16, '#5b2a86', 225], [20, '#e05cb4', 240]],
    ticks: [1, 3, 5, 8, 12, 16, 20] },
  t2max6: { stops: TEMP, ticks: [-15, -8, -3, 0, 3, 6, 10, 14, 18, 22, 26, 30], zero: true },
  t2min6: { stops: TEMP, ticks: [-15, -8, -3, 0, 3, 6, 10, 14, 18, 22, 26, 30], zero: true },
  cape_con: { stops: CAPE, floor: 50, ticks: [100, 300, 600, 1000, 1500, 2500, 4000] },
  /* the lightning potential index (J/kg): where ICON's convection makes lightning likely, from about 1 */
  lpi: { stops: [[0.5, '#fde68a', 0], [1, '#fde68a', 160], [3, '#fbbf24', 200], [7, '#f97316', 225], [15, '#dc2626', 238], [30, '#a21caf', 248], [60, '#ffffff', 255]],
    floor: 0.5, discrete: true, ticks: [1, 3, 7, 15, 30, 60] },
  conv_base: { stops: [[0, '#ffffff', 230], [150, '#e3e6ea', 200], [300, '#b8c4d6', 170], [600, '#8aa0c0', 140], [1200, '#5a7aa8', 100], [2500, '#3d5fd0', 60], [5000, '#2a3a5c', 0]],
    ticks: [0, 150, 300, 600, 1200, 2500] },
  conv_top: { stops: [[1000, '#cfe3f7', 0], [2000, '#9fd3ef', 140], [4000, '#5aa7e8', 180], [6000, '#efd23a', 205], [8000, '#f08b2c', 222], [10000, '#dc3a3a', 235], [12000, '#a52284', 245]],
    ticks: [2000, 4000, 6000, 8000, 10000, 12000] },
  /* MET Norway MEPS (15 Nov 2026): the tops of all cloud, and its own lightning index */
  cloud_top: { stops: [[0, '#ffffff', 0], [1000, '#e3e6ea', 150], [2500, '#b8c4d6', 175], [4000, '#8aa0c0', 195], [6000, '#5a7aa8', 210], [8000, '#3d5fd0', 225], [10000, '#a52284', 240], [12000, '#dc3a3a', 250]],
    ticks: [1000, 2500, 4000, 6000, 8000, 10000, 12000] },
  lightning_index: { stops: [[0.5, '#fde68a', 150], [2, '#fbbf24', 200], [5, '#f97316', 225], [10, '#dc2626', 238], [20, '#a21caf', 248], [40, '#ffffff', 255]], floor: 0.5,
    ticks: [0.5, 2, 5, 10, 20, 40] },
  thermal_top: { stops: [[100, '#2a3a5c', 0], [300, '#3d5fd0', 150], [600, '#3d93d8', 170], [1000, '#6cc04a', 185], [1500, '#efd23a', 200], [2200, '#f08b2c', 215], [3000, '#dc3a3a', 230]],
    ticks: [300, 600, 1000, 1500, 2200, 3000] },
  snow_line: { stops: HEIGHT, ticks: [0, 300, 600, 1000, 1500, 2200, 3000, 4000] },
  cloud_water: { stops: [[0.01, '#e9eef5', 0], [0.05, '#e9eef5', 110], [0.1, '#cfdcea', 150], [0.25, '#a8bdd8', 180], [0.5, '#7f9cc8', 205], [1, '#5a7aa8', 220], [2, '#2a3a5c', 235]],
    floor: 0.01, ticks: [0.05, 0.1, 0.25, 0.5, 1, 2] },
  cloud_ice: { stops: [[0.005, '#eef4fb', 0], [0.02, '#dfe9f5', 120], [0.05, '#c3d3f2', 160], [0.1, '#9fb0ea', 190], [0.25, '#8a7fe0', 215], [0.5, '#a35ad2', 230], [1, '#e05cb4', 240]],
    floor: 0.005, ticks: [0.02, 0.05, 0.1, 0.25, 0.5, 1] },
  col_rain: { stops: [[0.01, '#a9d8f7', 0], [0.05, '#a9d8f7', 140], [0.1, '#5aa7e8', 180], [0.25, '#2f6fd4', 205], [0.5, '#1d9f8e', 220], [1, '#6cc04a', 230], [2, '#efd23a', 240], [4, '#dc3a3a', 250]],
    floor: 0.01, ticks: [0.05, 0.1, 0.25, 0.5, 1, 2, 4] },
  col_snow: { stops: [[0.01, '#dfe9f5', 0], [0.05, '#dfe9f5', 140], [0.1, '#c3d3f2', 180], [0.25, '#9fb0ea', 205], [0.5, '#8a7fe0', 220], [1, '#a35ad2', 232], [2, '#e05cb4', 242], [4, '#ffffff', 252]],
    floor: 0.01, ticks: [0.05, 0.1, 0.25, 0.5, 1, 2, 4] },
  /* ICON's own picture of the clouds as a satellite would see them: infrared (cold tops white, like
     a real infrared image) and water vapour (moist air white and blue, dry air dark and brown) */
  sim_ir: { stops: [[-70, '#ffffff', 245], [-55, '#e8edf4', 235], [-40, '#c3ccd8', 210], [-25, '#97a3b3', 170], [-10, '#6f7b8b', 110], [0, '#4a5563', 50], [15, '#2a313a', 0]],
    ticks: [-70, -55, -40, -25, -10, 0, 15] },
  sim_wv: { stops: [[-65, '#ffffff', 235], [-55, '#cfe3f7', 210], [-48, '#7fb6f0', 180], [-42, '#3d7fe0', 150], [-36, '#2a3a5c', 120], [-28, '#8c5a2b', 160], [-20, '#c99b54', 190]],
    ticks: [-65, -55, -48, -42, -36, -28, -20] },
  sw_diffuse: { stops: RAD, ticks: [0, 50, 100, 200, 300, 500] },
  lw_net: { stops: DIVERGE(-150, 50), ticks: [-150, -100, -50, 0, 25, 50] },
  albedo: { stops: [[5, '#1f2f5c', 0], [10, '#3d5fd0', 120], [20, '#6cc04a', 160], [35, '#cfe3f7', 190], [60, '#eef4fb', 220], [85, '#ffffff', 240]],
    ticks: [10, 20, 35, 60, 85] },
  runoff_total: { stops: TOTAL, floor: 1, discrete: true, ticks: [1, 2, 5, 10, 15, 20, 30, 50, 75, 100] },
  soil_t18: { stops: TEMP, ticks: [-3, 0, 3, 6, 10, 14, 18, 22, 26], zero: true },
  soil_t54: { stops: TEMP, ticks: [0, 3, 6, 10, 14, 18, 22, 26] },
  soil_t162: { stops: TEMP, ticks: [3, 6, 10, 14, 18, 22] },
  soil_m27: { stops: [[5, '#8c5a2b', 200], [15, '#c99b54', 190], [25, '#d8c27a', 180], [35, '#9fce8a', 175], [45, '#4fa3c7', 195], [60, '#2a5fa8', 215],
    [80, '#1d3f80', 230]], ticks: [5, 15, 25, 35, 45, 60, 80] },
  soil_m81: { stops: [[5, '#8c5a2b', 200], [15, '#c99b54', 190], [25, '#d8c27a', 180], [35, '#9fce8a', 175], [45, '#4fa3c7', 195], [60, '#2a5fa8', 215],
    [80, '#1d3f80', 230]], ticks: [5, 15, 25, 35, 45, 60, 80] },
  /* the model's own hills, smoothed to its 6.5 km grid (Ben Nevis is about 900 m in ICON-EU) */
  orog: { stops: [[0, '#2a5fa8', 0], [50, '#6cc04a', 150], [200, '#a6cf3e', 165], [400, '#efd23a', 180], [700, '#c99b54', 195], [1000, '#8c5a2b', 210], [1500, '#ffffff', 225]],
    ticks: [50, 200, 400, 700, 1000, 1500] },
  t300: { stops: TEMP.map(([v, c, a]) => [v * 0.8 - 52, c, a]), ticks: [-64, -58, -54, -50, -46, -40] },
  rh925: { stops: PCT_DRY, ticks: [0, 20, 40, 60, 80, 100] },
  rh500: { stops: PCT_DRY, ticks: [0, 20, 40, 60, 80, 100] },
  wind200: { stops: JET, ticks: [80, 100, 120, 140, 160, 180, 210, 250] },
  w500: { stops: [[-3, '#2b4fb3', 230], [-1.5, '#3d7fe0', 210], [-0.6, '#7fb6f0', 170], [-0.2, '#cfe3f7', 90], [0.2, '#ffffff', 0], [0.6, '#f6d3a3', 90], [1.5, '#f0a050', 170], [3, '#c2552a', 210]],
    ticks: [-3, -1.5, -0.6, 0, 0.6, 1.5, 3] },
  cloud850: { stops: CLOUD, floor: 5, ticks: [10, 25, 50, 75, 100] },
  cloud700: { stops: CLOUD, floor: 5, ticks: [10, 25, 50, 75, 100] },
  cloud500: { stops: CLOUD, floor: 5, ticks: [10, 25, 50, 75, 100] },
  cloud300: { stops: CLOUD, floor: 5, ticks: [10, 25, 50, 75, 100] },
  /* MWUK FROST, MyWeatherUK's snow model (lib/frostKey): its four risk levels, the chance of snow
     falling in each period, and the snow expected to fall, since the run began and in 24 hours */
  snow_risk: { stops: SNOW_RISK_LEVELS.map((l, i) => [l.level, l.colour, [150, 190, 215, 235][i]]), floor: 1, discrete: true,
    keySteps: [1, 2, 3, 4], ticks: [1, 2, 3, 4], keyLabel: (v) => SNOW_RISK_NAMES[Math.round(v)] },
  /* the snow risk as a conditions index (mdata/derived.py snow_conditions), in the colours of the user's
     chart: very low grey, low white, moderate red, high purple, very high green. Conditions, not a probability */
  snow_cond: { stops: [[1, '#9ca3af', 205], [2, '#ffffff', 232], [3, '#d9363e', 236], [4, '#8e3fbf', 240], [5, '#7cc47f', 244]], floor: 1, discrete: true,
    keySteps: [1, 2, 3, 4, 5], ticks: [1, 2, 3, 4, 5], keyLabel: (v) => ['', 'Very low', 'Low', 'Moderate', 'High', 'Very high'][Math.round(v)] },
  snow_chance: { stops: [[5, '#dfe9f5', 110], [10, '#c3d3f2', 150], [20, '#9fb0ea', 180], [30, '#7f9be6', 200], [40, '#8a7fe0', 212],
    [50, '#9a6ee0', 222], [60, '#a35ad2', 230], [70, '#c25ac8', 236], [80, '#e05cb4', 242], [90, '#ffffff', 250]], floor: 5, discrete: true,
  ticks: [5, 10, 20, 30, 40, 50, 60, 70, 80, 90] },
  snow_expected: { stops: SNOW, floor: 0.1, discrete: true, ticks: [0.1, 1, 3, 6, 12, 25, 50], contours: [1, 5, 10, 20], label: true },
  snow_24h: { stops: SNOW, floor: 0.1, discrete: true, ticks: [0.1, 1, 3, 6, 12, 25, 50], contours: [1, 5, 10, 20], label: true },
  t2max3: { stops: TEMP, ticks: [-15, -8, -3, 0, 3, 6, 10, 14, 18, 22, 26, 30], zero: true },
  t2min3: { stops: TEMP, ticks: [-15, -8, -3, 0, 3, 6, 10, 14, 18, 22, 26, 30], zero: true },
  t925: { stops: TEMP.map(([v, c, a]) => [v * 0.85 - 2, c, a]), ticks: [-20, -12, -6, -2, 0, 4, 8, 12, 16, 20], zero: true },
  t700: { stops: TEMP.map(([v, c, a]) => [v * 0.9 - 14, c, a]), ticks: [-36, -28, -22, -16, -12, -8, -4, 0, 4] },
  rh850: { stops: PCT_DRY, ticks: [0, 20, 40, 60, 80, 100] },
  z850: { stops: [[120, '#5b2a86', 170], [130, '#3d5fd0', 160], [140, '#3d93d8', 150], [146, '#6cc04a', 150], [152, '#efd23a', 160], [158, '#f08b2c', 170], [164, '#dc3a3a', 180]],
    ticks: [124, 130, 136, 142, 148, 154, 160], contours: 'every4', label: true, line: 'rgba(236,243,250,0.82)' },
  /* 1000-500 hPa thickness: 528 dam is the old rule of thumb for snow, so the colours turn there */
  thick: { stops: [[504, '#5b2a86', 175], [516, '#3d5fd0', 165], [522, '#3d93d8', 160], [528, '#bfe3f2', 150], [534, '#6cc04a', 150], [546, '#efd23a', 160],
    [558, '#f08b2c', 170], [570, '#dc3a3a', 180]], ticks: [510, 516, 522, 528, 534, 546, 558, 570], contours: 'every6', label: true, line: 'rgba(236,243,250,0.82)' },
  wind925: { stops: JET.map(([v, c, a]) => [v * 0.55, c, a]), ticks: [30, 40, 50, 60, 70, 80, 100] },
  wind700: { stops: JET.map(([v, c, a]) => [v * 0.7, c, a]), ticks: [40, 56, 70, 84, 98, 112, 126, 147] },
  wind300: { stops: JET, ticks: [80, 100, 120, 140, 160, 180, 210, 250] },
  w700: { stops: [[-3, '#2b4fb3', 230], [-1.5, '#3d7fe0', 210], [-0.6, '#7fb6f0', 170], [-0.2, '#cfe3f7', 90], [0.2, '#ffffff', 0], [0.6, '#f6d3a3', 90], [1.5, '#f0a050', 170], [3, '#c2552a', 210]],
    ticks: [-3, -1.5, -0.6, 0, 0.6, 1.5, 3] },
  vort500: { stops: [[-20, '#2b4fb3', 170], [-8, '#7fb6f0', 110], [0, '#ffffff', 0], [6, '#f6d3a3', 120], [12, '#f0a050', 170], [20, '#dc3a3a', 205], [35, '#a52284', 230]],
    ticks: [-20, -8, 0, 6, 12, 20, 35], contours: [10, 20, 30], line: 'rgba(236,243,250,0.7)' },
  trop_t: { stops: TEMP.map(([v, c, a]) => [v * 0.7 - 58, c, a]), ticks: [-75, -68, -62, -56, -50, -44] },
  /* the stratosphere (15 Nov 2026): the polar vortex at 10 hPa (about 30 km up) and 50 hPa (about 20 km) */
  z10hpa: { stops: [[2850, '#5b2a86', 175], [2900, '#3d5fd0', 165], [2950, '#3d93d8', 155], [3000, '#6cc04a', 150], [3050, '#efd23a', 160], [3100, '#f08b2c', 170], [3150, '#dc3a3a', 180]],
    ticks: [2900, 2950, 3000, 3050, 3100, 3150] },
  z50hpa: { stops: [[1950, '#5b2a86', 175], [1980, '#3d5fd0', 165], [2000, '#3d93d8', 155], [2020, '#6cc04a', 150], [2040, '#efd23a', 160], [2060, '#f08b2c', 170], [2080, '#dc3a3a', 180]],
    ticks: [1980, 2000, 2020, 2040, 2060, 2080] },
  t10hpa: { stops: TEMP.map(([v, c, a]) => [v * 1.2 - 55, c, a]), ticks: [-80, -70, -60, -50, -40, -30, -20] },
  t50hpa: { stops: TEMP.map(([v, c, a]) => [v * 0.5 - 62, c, a]), ticks: [-75, -70, -65, -60, -55, -50] },
  u10hpa: { stops: [[-40, '#7f1d1d', 240], [-20, '#dc2626', 225], [-5, '#fca5a5', 190], [0, '#ffffff', 110], [10, '#bae6fd', 165], [25, '#38bdf8', 200],
    [40, '#2563eb', 220], [60, '#4338ca', 235], [80, '#6b21a8', 245]], ticks: [-40, -20, 0, 20, 40, 60, 80] },
  /* K-index: above 20 thundery showers possible, above 30 likely, above 40 widespread */
  kindex: { stops: [[15, '#cfe8f7', 0], [20, '#9fd3ef', 150], [25, '#6cc04a', 190], [30, '#efd23a', 215], [35, '#f08b2c', 230], [40, '#dc3a3a', 242], [45, '#a52284', 250]],
    floor: 15, discrete: true, ticks: [15, 20, 25, 30, 35, 40, 45] },
  cin_ml: { stops: [[-500, '#2a1f6b', 220], [-200, '#3d5fd0', 200], [-100, '#5aa7e8', 170], [-50, '#a9d8f7', 130], [-10, '#e8edf2', 0]], ticks: [-500, -200, -100, -50, -10] },
  hpbl: { stops: [[100, '#2a3a5c', 120], [300, '#3d5fd0', 150], [600, '#3d93d8', 165], [1000, '#6cc04a', 180], [1500, '#efd23a', 195], [2200, '#f08b2c', 210], [3000, '#dc3a3a', 225]],
    ticks: [100, 300, 600, 1000, 1500, 2200, 3000] },
  conv_cloud: { stops: CLOUD, floor: 5, ticks: [10, 25, 50, 75, 100] },
  sw_direct: { stops: RAD, ticks: [0, 100, 300, 500, 700, 900] },
  lhf: { stops: DIVERGE(-100, 500), ticks: [-100, -50, 0, 100, 250, 500] },
  /* outgoing longwave: low values are cold, high cloud tops; drawn like an infrared picture */
  olr: { stops: [[100, '#ffffff', 245], [150, '#e8edf4', 225], [190, '#c3ccd8', 195], [220, '#97a3b3', 150], [250, '#6f7b8b', 90], [280, '#4a5563', 30], [310, '#2a313a', 0]],
    ticks: [100, 150, 190, 220, 250, 280, 310] },
  /* chance (%) from an ensemble: quiet below 5 %, warm from 50 % */
  prob: { stops: [[5, '#8fd0f5', 140], [10, '#56acec', 175], [20, '#2f80d8', 195], [30, '#1f9f8a', 205], [40, '#7cc243', 212],
    [50, '#efd23a', 222], [60, '#f3a43a', 230], [70, '#ea6a32', 236], [80, '#d93838', 242], [90, '#a3247e', 248]],
  floor: 5, discrete: true, ticks: [5, 10, 20, 30, 40, 50, 60, 70, 80, 90], contours: [20, 50, 80], label: true, line: 'rgba(236,243,250,0.85)', pct: true },
};
/* Fields that vary smoothly over the whole map have no edges of their own, so as a smooth blend of
   colours they look out of focus however finely they are drawn. Each is drawn in fine steps of its
   colours instead, at sensible values (a degree, 5 mph, 2 hPa), so its shape reads as sharply as
   the rain's. The values themselves are untouched: this is only how they are coloured. */
const BANDS = { t2: 1, t2max: 1, t2min: 1, t2max3: 1, t2min3: 1, td2: 1, tskin: 1, feels: 1, windchill: 1, t925: 1, t850: 1, t700: 1, t500: 2, wbpt850: 1, trop_t: 2,
  rh2: 5, rh700: 5, rh850: 5, wind10: 5, gust10: 5, gust_max: 5, gust_peak: 5, wind100: 5, wind925: 5, wind850: 10, wind700: 10, wind500: 10, wind300: 10, wind250: 10,
  mslp: 2, z500: 4, z850: 2, thick: 3, trop_p: 25, fog: 5, fog_chance: 5, fog_risk: 0.5, tcc: 10, lcc: 10, mcc: 10, hcc: 10, cloud_1000ft: 10, conv_cloud: 10, pw: 2, frz: 100, wbfz: 100, hpbl: 100,
  cape_mu: 100, cape_sb: 100, cape_ml: 100, cin_sb: 25, cin_mu: 25, cin_ml: 25, li: 1, srh3: 25, sw_down: 50, sw_direct: 50, lw_down: 10, uv_down: 0.1, shf: 25, lhf: 25,
  olr: 10, vort500: 2, w700: 0.25, mwp: 1, pp1d: 1, frozen_pct: 10,
  /* DWD ICON-EU's further fields (15 Nov 2026) */
  t2max6: 1, t2min6: 1, sp: 2, q2: 0.5, t300: 2, rh925: 5, rh500: 5, wind200: 10, w500: 0.25, cape_con: 100, snow_line: 100, thermal_top: 100,
  conv_top: 500, sim_ir: 2, sim_wv: 1, sw_diffuse: 25, lw_net: 10, albedo: 5, orog: 50, soil_t18: 1, soil_t54: 1, soil_t162: 1,
  cloud850: 10, cloud700: 10, cloud500: 10, cloud300: 10 };
/* Chances (15 Nov 2026): each kind of question in its own colours, as the STRATA graphics show them,
   instead of one rainbow for all. Snow in the snow-chance colours (STRATA CHANCE_STEPS, pale blue
   through violet to plum), rain in blues, wind in teals, frost in icy blues, warmth in ambers, storms
   from yellow to magenta, ice in oranges, the sky in slate greys. Ten steps of 10 %, the 50 % line drawn. */
const CHANCE_AT = [5, 10, 20, 30, 40, 50, 60, 70, 80, 90];
const CHANCE_A = [110, 150, 180, 198, 210, 220, 228, 234, 240, 246];
const chance = (cols) => ({ stops: cols.map((c, i) => [CHANCE_AT[i], c, CHANCE_A[i]]), floor: 5, discrete: true, ticks: CHANCE_AT, contours: [50], label: true,
  line: 'rgba(255,255,255,0.95)', pct: true });
const PROB_FAMILIES = {
  snow: ['#DFE9F5', '#C3D3F2', '#9FB0EA', '#7F9BE6', '#8A7FE0', '#9A6EE0', '#A35AD2', '#C25AC8', '#E05CB4', '#8E1E6E'],
  rain: ['#DBEAFE', '#BFDBFE', '#93C5FD', '#60A5FA', '#3B82F6', '#2563EB', '#1D4ED8', '#1E40AF', '#1E3A8A', '#172554'],
  wind: ['#CCFBF1', '#99F6E4', '#5EEAD4', '#2DD4BF', '#14B8A6', '#0D9488', '#0F766E', '#115E59', '#134E4A', '#042F2E'],
  cold: ['#E0F2FE', '#BAE6FD', '#7DD3FC', '#38BDF8', '#0EA5E9', '#0284C7', '#0369A1', '#075985', '#0C4A6E', '#082F49'],
  heat: ['#FEF3C7', '#FDE68A', '#FCD34D', '#FBBF24', '#F59E0B', '#F97316', '#EA580C', '#DC2626', '#B91C1C', '#7F1D1D'],
  storm: ['#FEF9C3', '#FEF08A', '#FDE047', '#FACC15', '#FB923C', '#F97316', '#EF4444', '#DC2626', '#A21CAF', '#701A75'],
  ice: ['#FFE2C4', '#FFCA95', '#FFB066', '#FF963B', '#F77D1D', '#E5660E', '#C95209', '#A84307', '#883506', '#6A2905'],
  sky: ['#F1F5F9', '#E2E8F0', '#CBD5E1', '#B6C2D2', '#94A3B8', '#7C8BA1', '#64748B', '#526079', '#475569', '#334155'],
};
for (const [k, cols] of Object.entries(PROB_FAMILIES)) SCALES[`prob_${k}`] = chance(cols);
/* the ensembles in Forecast mode (15 Nov 2026): their means use the field's own colours, the most
   extreme member too; the spread between the members goes from calm blue to an uncertain red */
const SPREAD = (top) => ({ stops: [[0, '#ffffff', 0], [top * 0.05, '#e0f2fe', 120], [top * 0.1, '#bae6fd', 160], [top * 0.2, '#7dd3fc', 190], [top * 0.3, '#38bdf8', 210],
  [top * 0.4, '#fbbf24', 225], [top * 0.6, '#f97316', 238], [top * 0.8, '#dc2626', 248], [top, '#7f1d1d', 255]],
ticks: [0.05, 0.1, 0.2, 0.3, 0.4, 0.6, 0.8].map((f) => +(top * f).toFixed(1)) });
Object.assign(SCALES, {
  t2_spread: SPREAD(10), mslp_spread: SPREAD(20),
  gust_ensmax: SCALES.gust10, precip_24h_ensmax: SCALES.precip_24h, runoff_24h: SCALES.precip_24h, snow_24h: SCALES.snow_acc, soil_m28: SCALES.soil_m,
});

/* On the light map (the STRATA look) white has nothing to stand out against: cloud is a cool grey
   veil, deeper where it is thicker; snow cover lilac; the simulated satellite and outgoing longwave
   pictures cover the map as a real satellite picture does (dark ground, white cloud tops). */
const CLOUD_LIGHT = [[5, '#ffffff', 0], [25, '#b9c4d0', 64], [50, '#a0adbc', 112], [75, '#8896a7', 160], [100, '#717f92', 200]];
const SAT_PICTURE = [[-70, '#ffffff', 255], [-55, '#e8edf4', 250], [-40, '#c3ccd8', 245], [-25, '#8e99a8', 240], [-10, '#5d6876', 236], [0, '#3c4552', 236], [15, '#2a313a', 236]];
const LIGHT_SCALES = {
  ...Object.fromEntries(['tcc', 'lcc', 'mcc', 'hcc', 'cloud_1000ft', 'conv_cloud', 'cloud850', 'cloud700', 'cloud500', 'cloud300']
    .map((k) => [k, { ...SCALES[k], stops: CLOUD_LIGHT }])),
  snow_cover: { ...SCALES.snow_cover, stops: [[5, '#e8e4f4', 90], [25, '#d6cdee', 140], [50, '#c3b5e6', 185], [75, '#ae9bdc', 215], [95, '#9a83d2', 235]] },
  fog: { ...SCALES.fog, stops: FOG_AREAS_LIGHT },
  fog_chance: { ...SCALES.fog_chance, stops: FOG_AREAS_LIGHT },
  fog_risk: { ...SCALES.fog_risk, stops: [[1, '#ffffff', 0], [2.5, '#c3ccd6', 90], [4, '#a9b4c1', 140], [6, '#8d99a8', 184], [8, '#6c7989', 216], [10, '#4a5766', 244]] },
  sim_ir: { ...SCALES.sim_ir, stops: SAT_PICTURE },
  olr: { ...SCALES.olr, stops: [[100, '#ffffff', 255], [150, '#e8edf4', 250], [190, '#c3ccd8', 245], [220, '#8e99a8', 240], [250, '#5d6876', 236], [280, '#3c4552', 236], [310, '#2a313a', 236]] },
};
/* ...and every temperature layer takes the MyWeatherUK graphics' temperature colours (mwuk-graphics
   core/tokens PALETTES.temperature): blues, teals and greens through the UK's usual 0-15 °C, where the
   dark map's pale mid-tones wash out on light land. Layers that shift the scale (850 hPa, 500 hPa…)
   keep their shift. */
const TEMP_MWUK = TEMP_RICH;                                  // the same colours on the light map, drawn solid (3 Dec 2026)
for (const [k, sc] of Object.entries(SCALES)) {
  const s = sc.stops;
  if (LIGHT_SCALES[k] || !Array.isArray(s) || s.length !== TEMP.length || s.some((x, i) => x[1] !== TEMP[i][1])) continue;
  const m = (s[1][0] - s[0][0]) / (TEMP[1][0] - TEMP[0][0]), o = s[0][0] - m * TEMP[0][0];
  LIGHT_SCALES[k] = { ...sc, stops: TEMP_MWUK.map(([v, c]) => [v * m + o, c, 246]) };
}
for (const [k, band] of Object.entries(BANDS)) { SCALES[k].band = band; if (LIGHT_SCALES[k]) LIGHT_SCALES[k].band = band; }

/* the map's tone ('light' for the Light map, 'dark' otherwise): drawScene sets it from the map style,
   and the page sets it for its previews, so every colour table knows which scales to use */
let TONE = 'dark';
export function setTone(t) { TONE = t === 'light' ? 'light' : 'dark'; }
/* how big the keys are drawn against the rest of the graphic: the page makes them bigger on phones,
   where at the graphic's own size their words would be ~5 px (its downloads match what it shows) */
let KEY_SCALE = 1, GRAPHIC = false;
/* `graphic`: the frame is a picture to download (1:1, 16:9, 9:16, 4:5). Its keys are small and narrow, and the source is stacked in the
   bottom right corner over the site's mark (2 Jan 2027, the user: the key "is still massive", the text "actually in the bottom right") */
export function setKeyScale(k, graphic = false) { KEY_SCALE = Math.max(0.5, Math.min(2, Number(k) || 1)); GRAPHIC = !!graphic; }
/* the keys on a soft fade up from the foot of the map instead of each on its own patch (17 Nov 2026, at the
   user's request, on phones: "the fade thing, not a box around it") */
let KEY_FADE = false;
export function setKeyFade(on) { KEY_FADE = !!on; }
/* the same for what is written on the map (31 Dec 2026, the user: "the overlay for grid values … tiny and hard to see"): place names, pressures,
   arrows and marks `k` times as large, and the value grid's numbers at a size of their own (in the graphic's unit; 0 = by its spacing, as on computers) */
let MAP_SCALE = 1, GRID_TEXT = 0;
export function setMapScale(k, grid = 0) { MAP_SCALE = Math.max(1, Math.min(2.4, Number(k) || 1)); GRID_TEXT = Math.max(0, Number(grid) || 0); }
export const toneOf = () => TONE;
/* what a cached colour table was made with: the colours chosen and the map's tone */
const palId = () => `${PALETTE}|${TONE}`;
/* MWUK's share of models giving rain (a chance, so the chances' colours), and the anomalies
   against 1991-2020 (two-way) (16 Nov 2026) */
SCALES.rain_agree = { ...SCALES.prob, ticks: [10, 25, 50, 75, 100] };
SCALES.rain_chance = SCALES.rain_agree;
SCALES.t850_anom = { stops: DIVERGE(-15, 15), ticks: [-15, -10, -5, 0, 5, 10, 15] };
SCALES.z500_anom = { stops: DIVERGE(-30, 30), ticks: [-30, -20, -10, 0, 10, 20, 30] };
SCALES.mslp_anom = { stops: DIVERGE(-30, 30), ticks: [-30, -20, -10, 0, 10, 20, 30] };
/* the storms' ingredients (16 Nov 2026): deep wind shear, the supercell composite and the energy-helicity index */
SCALES.shear6 = { stops: [[15, '#e6f5d0', 90], [20, '#c7e9c0', 130], [30, '#7fcdbb', 175], [40, '#41b6c4', 200], [50, '#2c7fb8', 215], [60, '#253494', 225], [80, '#7a0177', 235]], floor: 15, ticks: [20, 30, 40, 50, 60, 80] };
SCALES.scp = { stops: [[0.5, '#fff5b1', 120], [1, '#fed976', 170], [2, '#fd8d3c', 200], [4, '#e31a1c', 215], [8, '#800026', 230], [12, '#4a0040', 240]], floor: 0.5, ticks: [1, 2, 4, 8, 12] };
/* the night sky (16 Nov 2026): stargazing 0-10 (dark violet to bright), the aurora's chance (greens) */
SCALES.stargaze = { stops: [[1, '#1e1b4b', 80], [3, '#3730a3', 150], [5, '#6d28d9', 195], [7, '#a78bfa', 215], [9, '#e9d5ff', 230]], floor: 1, ticks: [2, 4, 6, 8, 10] };
SCALES.aurora = { stops: [[5, '#bbf7d0', 110], [20, '#4ade80', 170], [50, '#16a34a', 205], [80, '#15803d', 225], [100, '#a855f7', 235]], floor: 5, ticks: [10, 25, 50, 75, 100] };
SCALES.ehi3 = { stops: [[0.3, '#e0f3db', 110], [0.5, '#a8ddb5', 160], [1, '#fed976', 190], [2, '#fd8d3c', 210], [3, '#e31a1c', 225], [5, '#800026', 235]], floor: 0.3, ticks: [0.5, 1, 2, 3, 5] };
export const scaleFor = (key) => (TONE === 'light' && LIGHT_SCALES[key]) || SCALES[key] || { stops: TEMP, ticks: [] };
/** The chance colours for a kind of question: snow, rain, wind, cold, heat, storm, ice or sky. */
export const probScaleKey = (family) => (PROB_FAMILIES[family] ? `prob_${family}` : 'prob');
/** Does this scale paint the whole map nearly solid (temperature, wind, humidity…)? Rain and the like
    leave most of the map clear, and cloud and pressure are see-through already. */
export function coversMap(key) {
  const sc = scaleFor(key);
  return !sc.discrete && sc.stops.reduce((n, x) => n + (x[2] ?? 210), 0) / sc.stops.length >= 140;
}
/* the maps worth seeing through a layer: on these a whole-map layer is drawn this strong */
export const SEE_THROUGH = { satellite: 0.58, realtime: 0.58 };

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

/* Pale colours: every colour of every scale taken part of the way to white, for a softer chart,
   the steps between them kept. The Model Data page sets the choice while it is open and puts it back
   to normal when it closes, since other pages draw with these scales too. */
const PALE_MIX = 0.45;
let PALETTE = 'normal';
/** 'normal' or 'pale'. */
export function setPalette(p) { PALETTE = p === 'pale' ? 'pale' : 'normal'; }
const paled = (c) => [Math.round(c[0] + (255 - c[0]) * PALE_MIX), Math.round(c[1] + (255 - c[1]) * PALE_MIX), Math.round(c[2] + (255 - c[2]) * PALE_MIX), c[3]];
/** A layer's colours as a CSS gradient, normal or pale, for previews. */
export function scaleSwatch(key, pale) {
  const sc = scaleFor(key), steps = sc.swatch || sc.keySteps || sc.ticks || [];
  if (steps.length < 2) return null;
  const parts = steps.map((v, i) => {
    let c = baseColour({ ...sc, floor: null }, v);
    if (!c) return null;
    if (pale) c = paled(c);
    return `rgb(${c[0]},${c[1]},${c[2]}) ${((i / (steps.length - 1)) * 100).toFixed(1)}%`;
  }).filter(Boolean);
  return parts.length > 1 ? `linear-gradient(90deg, ${parts.join(', ')})` : null;
}
/** A layer's colours as a CSS gradient for the layer picker (lib components/modeldata/VariablePicker):
    in hard steps where the map is drawn in steps, smooth where it is smooth; precipitation by type
    as its kinds side by side. Null for a layer with no colour scale. */
export function scaleRamp(key) {
  const sc = scaleFor(key);
  const css = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;
  const stepped = (cols) => `linear-gradient(90deg, ${cols.map((c, i) => `${css(c)} ${((i / cols.length) * 100).toFixed(1)}%, ${css(c)} ${(((i + 1) / cols.length) * 100).toFixed(1)}%`).join(', ')})`;
  if (sc.families) {
    const fams = (sc.order || sc.families.map((_, i) => i)).map((i) => sc.families[i]);
    return stepped(fams.flatMap((f) => [0.3, 1.2, 4, 12].map((r) => colourAt({ ...f.scale, floor: null }, r)).filter(Boolean)));
  }
  const steps = sc.swatch || sc.keySteps || sc.ticks || [];
  if (steps.length < 2) return null;
  if (sc.discrete) {
    const cols = steps.map((v) => colourAt({ ...sc, floor: null }, v)).filter(Boolean);
    return cols.length > 1 ? stepped(cols) : null;
  }
  return scaleSwatch(key, PALETTE === 'pale');
}
/* On the light map a whole-map layer (temperature, wind, humidity…) is drawn nearly solid: at the
   dark map's 82 % the pale land shows through and every colour turns pastel. */
const solidCache = new WeakMap();
const solidOnLight = (sc) => {
  let s = solidCache.get(sc);
  if (s == null) { s = !sc.code && !sc.discrete && sc.stops.reduce((n, x) => n + (x[2] ?? 210), 0) / sc.stops.length >= 140; solidCache.set(sc, s); }
  return s;
};
/** A value's colour on a scale, in the colours chosen (null for none). */
export function colourAt(sc, v) {
  let c = baseColour(sc, v);
  if (c && TONE === 'light' && c[3] < 255 && solidOnLight(sc)) c = [c[0], c[1], c[2], Math.round(c[3] + (255 - c[3]) * 0.72)];
  return c && PALETTE === 'pale' ? paled(c) : c;
}

function baseColour(sc, v) {
  if (v == null || Number.isNaN(v)) return null;
  if (sc.code) return sc.code(v);                           // a coded layer reads its own values
  if (sc.band) v = (Math.floor(v / sc.band) + 0.5) * sc.band;
  if (sc.floor != null && v < sc.floor) return null;
  const s = sc.stops;
  if (v <= s[0][0]) return [...hex(s[0][1]), s[0][2] ?? 210];
  for (let i = 0; i < s.length - 1; i++) {
    const [a, ca, aa = 210] = s[i];
    const [b, cb, ab = 210] = s[i + 1];
    if (v < b) {
      if (sc.discrete) return [...hex(ca), aa];
      const t = (v - a) / (b - a);
      const A = hex(ca), B = hex(cb);
      return [0, 1, 2].map((k) => Math.round(A[k] + t * (B[k] - A[k]))).concat(Math.round(aa + t * (ab - aa)));
    }
  }
  const l = s[s.length - 1];
  return [...hex(l[1]), l[2] ?? 210];
}

/* ── frames ──────────────────────────────────────────────────────────────── */
/** A frame's address. `ask` { thr, dir } is a question put to an ensemble: the share of its members at or above (below) a threshold, which the
    server counts (server/chances.js): some kilobytes, where every member's values are megabytes. */
export const frameUrl = (model, runTag, v, step, ask = null) => {
  const radar = radarIn(model, runTag, v);
  return `${API}/frames/${model}/${runTag}/${v}/${step}?v=${FRAME_V}${VAR_V[v] ? `.${VAR_V[v]}` : ''}${MODEL_V[model] ? `.m${MODEL_V[model]}` : ''}${radar ? `.r${radar.stamp}` : ''}${
    ask ? `&thr=${ask.thr}&dir=${ask.dir}` : ''}`;
};

/** Layers brought in ahead of anyone choosing them (3 Dec 2026, "each variable should be pre loaded"). Once the
    layer on screen is all in, the page asks which of the run's other layers the server has made (asking starts
    nothing there) and fetches their frames quietly, two at a time: the hour on screen for each of them, most-used
    first, then the hours either side for the first few. A frame never changes, so the browser keeps it, and
    choosing that layer then draws from the browser's own copy instead of waiting on the network. `plan` is
    [[layer, [steps], question of an ensemble], ...] in the order wanted. Stops when `signal` does. */
export async function preloadFrames(model, runTag, plan, signal) {
  const urls = [];
  for (const [v, steps, ask] of plan) for (const s of steps) urls.push(frameUrl(model, runTag, v, s, ask));
  let i = 0;
  const lane = async () => {
    while (i < urls.length && !signal.aborted) {
      const u = urls[i++];
      try { const r = await fetch(u, { signal, priority: 'low' }); await r.arrayBuffer(); } catch { /* one that is not there yet, or the page moved on */ }
    }
  };
  await Promise.all([lane(), lane()]);
}

export async function loadFrame(model, runTag, v, step, signal, ask = null) {
  const r = await fetch(frameUrl(model, runTag, v, step, ask), { signal });
  if (!r.ok) throw new Error(`frame ${step}: ${r.status}`);
  const buf = await r.arrayBuffer();
  const n = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
  const q = new Uint8Array(buf, 4 + n, head.nx * head.ny * (head.prob ? 1 : head.members || 1));
  if (head.prob) return chanceFrame(head, q);
  const f = { head, q, table: decodeTable(head) };
  return ask ? probFrame(f, ask.thr, ask.dir) : f;                         // from a server that sends the members instead
}

export const runTag = (iso) => iso.replace(/[-:]/g, '').slice(0, 13) + 'Z';

/** Fetching a run's frames (16 Nov 2026, the first load's speed). They used to be asked for eight at
    a time: each eight waited for its slowest, then for another status check before the next eight
    began, and every frame that came in drew the page again, so a 5-day UKV run the server already had
    took ~8 s to come in on this PC. Here `size` are always on their way, the next one the nearest
    by `near` (read at every pick, so a drag along the timeline mid-load turns it round), and what
    arrives is handed on in one go at most every `every` ms; the step on screen (near 0) and the first
    frame at once. A frame that failed is dropped from the list, so the next add() asks again (three
    times at most). With `lead` the first goes alone, the others once it is in: for what may be asked anew at any moment (the Chances'
    slider). Returns { add(keys), left() how many are still to come, stop() }. */
export function framePool({ load, near, got, failed, size = 6, every = 120, lead = false }) {
  const known = new Set(), tries = new Map(), queue = [];
  let busy = 0, held = null, timer = 0, first = true, live = true;
  const flush = () => {
    timer = 0;
    const b = held;
    held = null;
    if (live && b) got(b);
  };
  const keep = (k, f) => {
    (held ||= {})[k] = f;
    if (first || near(k) === 0) { first = false; clearTimeout(timer); flush(); }
    else if (!timer) timer = setTimeout(flush, every);
  };
  const pump = () => {
    while (live && busy < (lead && first ? 1 : size) && queue.length) {
      let best = 0;
      for (let i = 1; i < queue.length; i++) if (near(queue[i]) < near(queue[best])) best = i;
      const k = queue.splice(best, 1)[0];
      busy++;
      Promise.resolve().then(() => load(k)).then((f) => { if (live) keep(k, f); }, (e) => {
        if (!live || e?.name === 'AbortError') return;
        const n = (tries.get(k) || 0) + 1;
        tries.set(k, n);
        if (n < 3) known.delete(k);
        failed?.(k, e);
      }).finally(() => { busy--; pump(); });
    }
  };
  return {
    add(keys) { for (const k of keys) if (!known.has(k)) { known.add(k); queue.push(k); } pump(); },
    left: () => queue.length + busy,
    stop() { live = false; queue.length = 0; clearTimeout(timer); held = null; },
  };
}

/* a chance (0-100 %) as a frame: its header says of what question (prob, thr, dir) */
const chanceFrame = (head, q) => ({ head, q, table: CHANCE_TABLE, nx: head.nx, ny: head.ny, k: head.k || 8, prob: true });
/** The chance that the value is past a threshold, from a frame with every ensemble member in it (lib/chance: the server's own sum). */
export function probFrame(ef, thr, dir) {
  const { nx, ny, members } = ef.head, sums = new Uint16Array(nx * ny);
  countMembers(ef.q, nx * ny, 0, members, countTable(ef.table, thr, dir), sums);
  return chanceFrame({ ...ef.head, prob: true, thr, dir }, chanceBytes(sums));
}

/* the frame's colours as an NX x NY canvas (one pixel per grid cell) */
export function frameCanvas(frame, varKey, cache) {
  if (!onGrid(frame)) return null;                       // a frame from the other grid, still on its way out
  if (frame.mix) return mixCanvas(frame, varKey, cache);
  const hit = cache?.get(frame);
  if (hit && hit.palette === palId()) return hit;
  if (frame.img) return imageCanvas(frame, varKey, cache);
  if (frame.nx && frame.k < 1) return fineCanvas(frame, varKey, cache);
  if (frame.nx) return coarseCanvas(frame, varKey, cache);
  const sc = scaleFor(varKey);
  const lut = new Uint8ClampedArray(256 * 4);
  for (let q = 0; q < 256; q++) {
    const c = colourAt(sc, frame.table[q]);
    if (c) lut.set(c, q * 4);
  }
  const cv = document.createElement('canvas');
  cv.width = NX; cv.height = NY;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(NX, NY);
  const d = new Uint32Array(img.data.buffer);
  const l32 = new Uint32Array(lut.buffer);
  const q = frame.q;
  for (let i = 0; i < q.length; i++) d[i] = l32[q[i]];
  ctx.putImageData(img, 0, 0);
  cv.palette = palId();
  if (cache) {
    cache.set(frame, cv);
    if (cache.size > 14) cache.delete(cache.keys().next().value);
  }
  return cv;
}

/* the colours along a frame's bytes, for lib/modelGL: every step of the scale at its real value */
function colourTable(frame, varKey) {
  const sc = scaleFor(varKey), t = frame.table, out = new Uint8Array(lutSize * 4);
  /* a coded layer's class is its own byte, never a value between two: the graphics card reads byte q
     at entry round(q x 2047/254), which sits a hair below q, and blending there drew every class
     (snow conditions, MWUK FROST's snow risk, the weather type) as the class below it */
  const exact = CODES.has(varKey) && !TYPED.has(varKey);
  for (let i = 0; i < lutSize; i++) {
    const b = (i / (lutSize - 1)) * 254, k = Math.min(253, Math.floor(b));
    const c = colourAt(sc, exact ? t[Math.round(b)] : t[k] + (t[k + 1] - t[k]) * (b - k));
    if (c) out.set(c, i * 4);
  }
  return out;
}
const CODES = new Set(['wx', 'ptype', 'radar_type', 'snow_risk', 'snow_cond', 'frost_risk', 'ice_risk', 'beaufort']);   // a code between two codes means nothing: never interpolated
/* ...except the precipitation types' kind-and-strength bytes, which the graphics card smooths within
   each kind (lib/modelGL typed) when Smooth is on */
const TYPED = new Set(['ptype', 'radar_type']);
/** A frame as something drawScene can lay on the map: drawn from its values on the graphics card, or
    (pictures, and browsers without WebGL 2) as a canvas, the frame's colours one pixel to a cell.
    The UK grid's cells are real, so they can be shown as they are; the wide grid's are not. */
export function fieldLayer(frame, varKey, smooth, colourCache, smoothCache, rainy) {
  if (!frame || !onGrid(frame)) return null;
  if (frame.q && !frame.mix && canDrawCells() && !(import.meta.env.DEV && window.__oldDraw)) {
    return { gl: true, frame, key: varKey, soft: !!scaleFor(varKey).band, typed: TYPED.has(varKey),
      nearest: (CODES.has(varKey) && !TYPED.has(varKey)) || (GRID.name === 'uk' && !frame.prob && !smooth) };
  }
  return smooth && rainy && !CODES.has(varKey) && scaleFor(varKey).discrete && frame.q && !frame.prob ? smoothCanvas(frame, varKey, smoothCache) : frameCanvas(frame, varKey, colourCache);
}

/* a picture part-way to the next one (lib/modelTween): the two dissolved exactly, each pixel a true
   mix of both (drawing one over the other would dim anything see-through mid-way) */
const mixes = new Map();
function mixCanvas(frame, varKey, cache) {
  const { a, b, t } = frame.mix;
  const A = frameCanvas(a, varKey, cache), B = frameCanvas(b, varKey, cache);
  if (!A || !B) return A || B;
  let cv = mixes.get(varKey);
  if (!cv || cv.width !== A.width || cv.height !== A.height) {
    cv = document.createElement('canvas');
    cv.width = A.width; cv.height = A.height;
    mixes.set(varKey, cv);
  }
  const x = cv.getContext('2d');
  x.globalCompositeOperation = 'copy';
  x.globalAlpha = 1 - t;
  x.drawImage(A, 0, 0);
  x.globalCompositeOperation = 'lighter';
  x.globalAlpha = t;
  x.drawImage(B, 0, 0, cv.width, cv.height);
  x.globalCompositeOperation = 'source-over';
  x.globalAlpha = 1;
  cv.dataK = A.dataK; cv.dataX0 = A.dataX0; cv.dataY0 = A.dataY0; cv.picture = A.picture;
  return cv;
}

/* a 1 km grid (live radar): every pixel its own colour, no resampling */
function fineCanvas(frame, varKey, cache) {
  const sc = scaleFor(varKey);
  const lut = new Uint32Array(256);
  for (let q = 0; q < 256; q++) {
    const c = colourAt(sc, frame.table[q]);
    if (c) lut[q] = (c[3] << 24) | (c[2] << 16) | (c[1] << 8) | c[0];
  }
  const cv = document.createElement('canvas');
  cv.width = frame.nx; cv.height = frame.ny;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(frame.nx, frame.ny);
  const d = new Uint32Array(img.data.buffer);
  const cells = frame.q;
  for (let i = 0; i < d.length; i++) d[i] = lut[cells[i]];
  ctx.putImageData(img, 0, 0);
  cv.dataK = frame.k;
  cv.palette = palId();
  if (cache) { cache.set(frame, cv); if (cache.size > 14) cache.delete(cache.keys().next().value); }
  return cv;
}

/* satellite pictures; infrared also as an enhanced cloud-top scale or as clouds over the map */
const IR_ENH = [[150, '#7fd8ff'], [168, '#3a8ff0'], [184, '#2a5bd0'], [196, '#36c26a'], [208, '#f3e23a'], [220, '#f59a2a'], [232, '#e2322e'], [243, '#b0208f'], [252, '#ffffff']];
function irEnhanced(g) {
  if (g < IR_ENH[0][0]) return [g, g, g, 255];
  for (let i = 0; i < IR_ENH.length - 1; i++) {
    const [a, ca] = IR_ENH[i], [b, cb] = IR_ENH[i + 1];
    if (g < b) { const t = (g - a) / (b - a), A = hex(ca), B = hex(cb); return [0, 1, 2].map((k) => Math.round(A[k] + t * (B[k] - A[k]))).concat(255); }
  }
  return [255, 255, 255, 255];
}
function imageCanvas(frame, varKey, cache) {
  const im = frame.img;
  const cv = document.createElement('canvas');
  cv.width = im.naturalWidth || im.width; cv.height = im.naturalHeight || im.height;
  const ctx = cv.getContext('2d', { willReadFrequently: varKey === 'sat_ir_enh' || varKey === 'sat_clouds' });
  ctx.drawImage(im, 0, 0);
  if (varKey === 'sat_ir_enh' || varKey === 'sat_clouds') {
    const id = ctx.getImageData(0, 0, cv.width, cv.height), d = id.data;
    const lut = new Uint8ClampedArray(256 * 4);
    for (let g = 0; g < 256; g++) {
      const c = varKey === 'sat_ir_enh' ? irEnhanced(g) : [244, 247, 250, Math.round(240 * (g < 92 ? 0 : g > 205 ? 1 : ((g - 92) / 113) ** 1.15))];
      lut.set(c, g * 4);
    }
    for (let p = 0; p < d.length; p += 4) { const o = d[p] * 4; d[p] = lut[o]; d[p + 1] = lut[o + 1]; d[p + 2] = lut[o + 2]; d[p + 3] = lut[o + 3]; }
    ctx.putImageData(id, 0, 0);
  }
  cv.dataK = frame.k || 0.5;
  cv.picture = true;
  cv.palette = palId();
  if (cache) { cache.set(frame, cv); if (cache.size > 10) cache.delete(cache.keys().next().value); }
  return cv;
}

/** One picture of a live layer: `t` its time (ISO), or for the radar the name of a picture worked out between two of its images
    (lib/radarTimeline), which says so in its head (`made`). */
export async function loadLive(product, t, ext, signal) {
  const between = betweenTime(t);
  const told = product === 'radar_type' ? '?v=2' : '';                       // (browsers were told to keep the kinds for a day until 1 Jan 2027: another address)
  const url = between ? `${API}/live/${product}_mid/${t}.${ext}${told}` : `${API}/live/${product}/${t.replace(/[-:]/g, '').slice(0, 13)}.${ext}${told}`;
  const valid = new Date(between ?? t).toISOString();
  if (ext === 'bin') {
    const f = await loadBin(url, signal, { valid, live: product });
    return f.nx && product.startsWith('radar') ? foldCells(f, f.nx, f.ny) : f;      // (4 MB each, and up to 145 of them)
  }
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
  return { head: { valid }, img, k: 0.5, live: product };
}

/* a gridded frame file: on the 2 km display grid (k = 1) it is an ordinary frame; on the 1 km
   grid it carries its own size and k */
async function loadBin(url, signal, extra = {}) {
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const buf = await r.arrayBuffer();
  const n = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
  const h = { ...head, ...(extra.valid ? { valid: extra.valid } : {}) };
  const f = { head: h, q: new Uint8Array(buf, 4 + n, head.nx * head.ny), table: decodeTable(head), live: extra.live };
  if (head.k && head.k !== 1) Object.assign(f, { nx: head.nx, ny: head.ny, k: head.k });
  return f;
}

/* one observed day's field (mdata/now.py), and its summary */
export const loadObserved = (day, name, signal) => loadBin(`${API}/observed/${day}/${name}.bin`, signal);

const UP = 4;
function coarseCanvas(frame, varKey, cache) {
  const sc = scaleFor(varKey);
  const { nx, ny } = frame;
  const W = nx * UP, H = ny * UP;
  const lut = [];
  for (let v = 0; v <= 1000; v++) lut.push(colourAt(sc, v / 10) || [0, 0, 0, 0]);
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(W, H);
  const d = img.data, q = frame.q, t = frame.table;
  const val = (i, j) => { const v = t[q[Math.min(ny - 1, Math.max(0, j)) * nx + Math.min(nx - 1, Math.max(0, i))]]; return Number.isNaN(v) ? 0 : v; };
  for (let y = 0; y < H; y++) {
    const fy = (y + 0.5) / UP - 0.5, j0 = Math.floor(fy), ty = fy - j0;
    for (let x = 0; x < W; x++) {
      const fx = (x + 0.5) / UP - 0.5, i0 = Math.floor(fx), tx = fx - i0;
      const v = (val(i0, j0) * (1 - tx) + val(i0 + 1, j0) * tx) * (1 - ty) + (val(i0, j0 + 1) * (1 - tx) + val(i0 + 1, j0 + 1) * tx) * ty;
      const c = lut[Math.max(0, Math.min(1000, Math.round(v * 10)))];
      const p = (y * W + x) * 4;
      d[p] = c[0]; d[p + 1] = c[1]; d[p + 2] = c[2]; d[p + 3] = c[3];
    }
  }
  ctx.putImageData(img, 0, 0);
  cv.dataK = (frame.k || 8) / UP;                       // display cells per canvas pixel
  cv.palette = palId();
  if (cache) {
    cache.set(frame, cv);
    if (cache.size > 14) cache.delete(cache.keys().next().value);
  }
  return cv;
}

/* ── the heavy sums (lib/modelCalc): contour lines, isobars, highs and lows ──
   On screen they run in a few workers, off the main thread: a layer asks for its frame's lines,
   gets them if they are ready, or null with the sum queued and `onReady` called when it is done
   (the page redraws). The steps ahead are queued the same way, behind anything for the map on
   screen, which takes the next free worker (the newest first). Exports ask for them directly
   and get them at once. Every answer is kept in the page's cache: Map(frame -> { key: answer }). */
const POOL = Math.max(1, Math.min(3, ((typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4) - 1));
let pool = null;                                        // [{ w, job }], or false without workers
const jobs = [];                                        // waiting: { kind, args, cache, frame, key, pend, max, urgent }
const AHEAD_MAX = 48;                                   // steps-ahead sums kept waiting at most
function getPool() {
  if (pool === null) {
    try {
      pool = Array.from({ length: POOL }, () => {
        const p = { w: new Worker(new URL('./modelCalc.js', import.meta.url), { type: 'module' }), job: null };
        p.w.onmessage = (e) => { const j = p.job; p.job = null; if (j && e.data.id === j.id) finish(j, e.data.out); pump(); };
        p.w.onerror = () => { const j = p.job; p.job = null; if (j) finish(j, CALC[j.kind](j.args(false))); pump(); };
        return p;
      });
    } catch { pool = false; }
  }
  return pool || null;
}
let calcSeq = 0;
function pump() {
  for (const p of pool || []) {
    if (p.job) continue;
    const j = jobs.shift();
    if (!j) return;
    if (j.cache.get(j.frame)?.[j.key] !== j.pend) { pump(); return; }   // let go meanwhile
    j.id = ++calcSeq;
    p.job = j;
    const a = j.args(true);                             // the frame's values copied only now, for the worker
    p.w.postMessage({ id: j.id, kind: j.kind, args: a }, [a.q.buffer, a.table.buffer]);
  }
}
const isPending = (v) => !!v && typeof v === 'object' && Array.isArray(v.waiters);
function keep(cache, frame, key, value, max) {
  cache.set(frame, { ...(cache.get(frame) || {}), [key]: value });
  if (cache.size > max) cache.delete(cache.keys().next().value);
}
function finish(j, out) {
  const was = j.cache.get(j.frame)?.[j.key];
  if (was !== j.pend) return;                           // answered already, or the frame was let go
  keep(j.cache, j.frame, j.key, out, j.max);
  was.waiters.forEach((fn) => fn());
}
/* the sum's arguments: with `copy`, the frame's values copied (the copy goes to a worker). The size
   is taken when the sum is asked for: by the time a worker is free the other window may be drawing
   on the other grid */
const sizeOf = (frame) => ({ W: frame.nx || NX, H: frame.ny || NY });
const fieldOf = (frame, copy, size) => ({ q: copy ? frame.q.slice() : frame.q, table: copy ? Float32Array.from(frame.table) : frame.table, ...size });
function calc(cache, frame, key, kind, args, { onReady, urgent = true, max = 40, sync = false } = {}) {
  const v = cache.get(frame)?.[key];
  if (v !== undefined && !isPending(v)) return v;
  if (sync || !getPool()) {
    const out = CALC[kind](args(false));
    if (isPending(v)) finish(v.job, out); else keep(cache, frame, key, out, max);
    return out;
  }
  if (isPending(v)) {
    if (onReady && !v.waiters.includes(onReady)) v.waiters.push(onReady);
    if (urgent && !v.job.urgent) {                      // now wanted on screen: to the front of the queue
      const i = jobs.indexOf(v.job);
      if (i >= 0) { jobs.splice(i, 1); jobs.unshift(v.job); }
      v.job.urgent = true;
    }
    return null;
  }
  const pend = { waiters: onReady ? [onReady] : [] };
  const j = { kind, args, cache, frame, key, pend, max, urgent };
  pend.job = j;
  keep(cache, frame, key, pend, max);
  if (urgent) jobs.unshift(j);
  else {
    jobs.push(j);
    const ahead = jobs.filter((x) => !x.urgent);
    if (ahead.length > AHEAD_MAX) {                     // the oldest of the steps ahead give way
      const old = ahead[0];
      jobs.splice(jobs.indexOf(old), 1);
      const e = { ...old.cache.get(old.frame) };
      if (e[old.key] === old.pend) { delete e[old.key]; old.cache.set(old.frame, e); }
    }
  }
  pump();
  return null;
}

/** Contour lines (grid coordinates), on a lightly smoothed half-resolution field. With `opts`
    { onReady, urgent } from the screen, worked out in the worker (null until ready). */
export function frameContours(frame, varKey, resKm, cache, opts) {
  const sc = scaleFor(varKey);
  if (!sc.contours || !onGrid(frame)) return null;
  const size = sizeOf(frame);
  const args = (copy) => ({
    ...fieldOf(frame, copy, size), coarse: frame.nx ? { nx: frame.nx, ny: frame.ny, K: frame.k || 8 } : null,
    thresholds: sc.contours, resKm, line: sc.line || 'rgba(8,14,24,0.8)', pct: !!sc.pct,
  });
  return calc(cache, frame, `c:${varKey}`, 'contours', args, { ...(opts || { sync: true }), max: 40 });
}

/* ── sea-level pressure over any layer: isobars, H and L symbols, the centres' pressures ──
   From the model's own MSLP frame (or the layer itself when it is MSLP). */
/** Isobars every `every` hPa (grid coordinates), on a lightly smoothed half-resolution field. */
export function pressureLines(frame, every, resKm, cache, opts) {
  if (!frame || !onGrid(frame) || frame.nx) return null;
  const size = sizeOf(frame), { dx } = GRID;
  const args = (copy) => ({ ...fieldOf(frame, copy, size), every, resKm, dx });
  return calc(cache, frame, `p:${every}`, 'isobars', args, { ...(opts || { sync: true }), max: 40 });
}

/** The lows and highs: [{ gx, gy, kind: 'L' | 'H', p }] (lib/modelCalc calcCentres). */
export function pressureCentres(frame, cache, opts) {
  if (!frame || !onGrid(frame) || frame.nx) return [];
  const size = sizeOf(frame), { dx } = GRID;
  const args = (copy) => ({ ...fieldOf(frame, copy, size), dx });
  return calc(cache, frame, 'hl', 'centres', args, { ...(opts || { sync: true }), max: 40 });
}

function drawPressure(ctx, P, X, Y, R, u, st, keep) {
  const light = st === MAP_STYLES.light;
  if (P.lines) {
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineWidth = 1.5 * u;
    ctx.strokeStyle = light ? 'rgba(24,34,48,0.72)' : 'rgba(250,252,255,0.8)';
    for (const c of P.lines) {
      ctx.beginPath();
      for (const ring of c.rings) ring.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))));
      ctx.stroke();
    }
    ctx.restore();
    drawContourLabels(ctx, P.lines, X, Y, R, u, st, keep);
  }
  if (!P.symbols && !P.centres) return;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const c of P.list || []) {
    const x = X(c.gx), y = Y(c.gy);
    if (x < R.x + 20 * u || y < R.y + 20 * u || x > R.x + R.w - 20 * u || y > R.y + R.h - 20 * u) continue;
    const col = c.kind === 'H' ? '#2f7cf6' : '#e5383b';
    if (P.symbols) {
      ctx.font = `900 ${34 * u}px ${FONT}`;
      ctx.lineWidth = 5 * u;
      ctx.strokeStyle = light ? 'rgba(255,255,255,0.92)' : 'rgba(6,10,18,0.85)';
      ctx.strokeText(c.kind, x, y);
      ctx.fillStyle = col;
      ctx.fillText(c.kind, x, y);
    }
    if (P.centres) {
      const dy = P.symbols ? 26 * u : 0;
      if (!P.symbols) {                                  // just the centre: a small cross
        ctx.strokeStyle = col; ctx.lineWidth = 2.4 * u;
        ctx.beginPath(); ctx.moveTo(x - 6 * u, y - 6 * u); ctx.lineTo(x + 6 * u, y + 6 * u); ctx.moveTo(x + 6 * u, y - 6 * u); ctx.lineTo(x - 6 * u, y + 6 * u); ctx.stroke();
      }
      ctx.font = `800 ${14 * u}px ${FONT}`;
      haloText(ctx, String(Math.round(c.p)), x, y + (P.symbols ? dy : 15 * u), st, 4 * u);
    }
  }
  ctx.restore();
}

/* ── map styles ──────────────────────────────────────────────────────────── */
/* realtime = the motion-graphics look: NASA Blue Marble by day, NASA Black Marble city lights
   (sodium gold) by night, lit by the real sun for each frame's valid time, with the blue hour
   and golden hour around the terminator. */
/* Light is the STRATA look of the motion graphics (15 Nov 2026): pale land lit by the real terrain, a
   soft sea deepening off the shelf (mdata/static.py strata_basemap), ink coastlines and names on white
   halos. `?v=` in the file name makes browsers fetch the new picture (the server ignores it). */
export const MAP_STYLES = {
  light: { label: 'Light', base: 'basemap_light.png?v=strata1', glass: 'light', coast: 'rgba(11,26,49,0.5)', border: 'rgba(11,26,49,0.32)', text: '#0B1A31', halo: 'rgba(255,255,255,0.94)', bg: '#9fbbd8' },
  dark: { label: 'Dark', base: 'basemap.png', glass: 'dark', coast: 'rgba(226,236,248,0.62)', border: 'rgba(226,236,248,0.42)', text: '#f2f6fb', halo: 'rgba(6,10,18,0.8)', bg: '#0e1b2a' },
  satellite: { label: 'Land photo', base: 'sat_day.jpg', detail: true, glass: 'dark', coast: 'rgba(255,255,255,0.5)', border: 'rgba(255,255,255,0.4)', text: '#ffffff', halo: 'rgba(0,0,0,0.75)', bg: '#06111f' },
  realtime: { label: 'Real-time', base: null, glass: 'dark', coast: 'rgba(255,255,255,0.45)', border: 'rgba(255,255,255,0.35)', text: '#ffffff', halo: 'rgba(0,0,0,0.75)', bg: '#050a14' },
};

const DEG = Math.PI / 180;
function sunAt(utcMs) {                      // NOAA solar position (as the motion graphics' core/sun.ts)
  const jd = utcMs / 86400000 + 2440587.5;
  const T = (jd - 2451545.0) / 36525;
  const L0 = ((280.46646 + T * (36000.76983 + T * 0.0003032)) % 360 + 360) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const Mr = M * DEG;
  const C = Math.sin(Mr) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * Mr) * (0.019993 - 0.000101 * T) + Math.sin(3 * Mr) * 0.000289;
  const omega = (125.04 - 1934.136 * T) * DEG;
  const lambda = (L0 + C - 0.00569 - 0.00478 * Math.sin(omega)) * DEG;
  const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const eps = (eps0 + 0.00256 * Math.cos(omega)) * DEG;
  const decl = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const y = Math.tan(eps / 2) ** 2;
  const L0r = L0 * DEG;
  const eqTime = (4 / DEG) * (y * Math.sin(2 * L0r) - 2 * e * Math.sin(Mr) + 4 * e * y * Math.sin(Mr) * Math.cos(2 * L0r) - 0.5 * y * y * Math.sin(4 * L0r) - 1.25 * e * e * Math.sin(2 * Mr));
  const d = new Date(utcMs);
  const utcMin = d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60;
  const subLon = ((-(utcMin - 720 + eqTime) / 4 + 540) % 360) - 180;
  return { dec: decl, subLon };
}

/* lon/lat of the basemap pixels (two to a grid cell), for the sunlight */
let BW = NX * 2, BH = NY * 2;                       // basemap pixels
const CS = 16;                                       // sun sampled every 16 px
const COARSE = {};
function coarseLonLat() {
  if (COARSE[GRID.name]) return COARSE[GRID.name];
  const cw = Math.ceil(BW / CS) + 1, ch = Math.ceil(BH / CS) + 1;
  const lon = new Float32Array(cw * ch), lat = new Float32Array(cw * ch);
  const P = projection(GRID);
  for (let j = 0; j < ch; j++) {
    for (let i = 0; i < cw; i++) {
      const [lo, la] = P.fromGrid((i * CS) / (GRID.bs || 2), (j * CS) / (GRID.bs || 2));
      lon[j * cw + i] = lo; lat[j * cw + i] = la;
    }
  }
  COARSE[GRID.name] = { cw, ch, lon, lat };
  return COARSE[GRID.name];
}

const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const pixCache = {};
function pixelsOf(img) {
  if (pixCache[img.src]) return pixCache[img.src];
  const c = document.createElement('canvas');
  c.width = BW; c.height = BH;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, BW, BH);
  return (pixCache[img.src] = x.getImageData(0, 0, BW, BH).data);
}

/* look-up tables: light by sun elevation (-20..40 deg in 0.1 deg steps) and the sodium-gold
   city glow by Black Marble radiance */
const EN = 601;
let LUTS = null;
function luts() {
  if (LUTS) return LUTS;
  const E = new Float32Array(EN * 7);
  for (let i = 0; i < EN; i++) {
    const e = -20 + i / 10;
    const gold = sstep(12, 1, e) * sstep(-3, 1, e);
    E.set([sstep(-7, 2, e), 0.6 + 0.4 * sstep(0, 28, e), gold, sstep(-12, -4, e) * sstep(3, -4, e), 1 - sstep(-8, -1, e),
      1 + 0.1 * gold, 1 - 0.07 * gold], i * 7);
  }
  const C = new Float32Array(256 * 4);
  for (let n = 0; n < 256; n++) {
    const city = Math.pow(Math.min(1, Math.max(0, (n / 255 - 0.085) / 0.915)), 1.45);
    const ci = Math.min(1.35, city * 1.5), core = sstep(0.75, 1.35, ci);
    C.set([255 * ci, (148 + 78 * core) * ci, (51 + 115 * core) * ci, 0], n * 4);
  }
  return (LUTS = { E, C });
}

/* The real-time basemap for one instant (cached per 10 minutes), blended on the GPU:
     out = night·(1 − day) + satellite·sunlight·day + blue-hour + city glow·dark
   The light terms only change slowly across the map (the sun's elevation, sampled every 16 px),
   so each is a tiny canvas the GPU stretches over the map; the per-pixel parts that never
   change (the moonlit night ground and the sodium-gold city glow from Black Marble) are made
   once. It used to be one JavaScript loop over 4 million pixels per time step. */
const RT_STATIC = {};
function rtStatic(night) {
  if (RT_STATIC[GRID.name]?.night === night) return RT_STATIC[GRID.name];
  const N = pixelsOf(night);
  const { C } = luts();
  const mk = () => { const c = document.createElement('canvas'); c.width = BW; c.height = BH; return c; };
  const base = mk(), glow = mk();
  const bi = base.getContext('2d').createImageData(BW, BH), gi = glow.getContext('2d').createImageData(BW, BH);
  const b = bi.data, g = gi.data;
  for (let p = 0; p < b.length; p += 4) {
    const n = N[p], moon = Math.min(1, n / 85), c = n * 4;
    b[p] = 7 + 12 * moon; b[p + 1] = 11 + 14 * moon; b[p + 2] = 22 + 18 * moon; b[p + 3] = 255;
    g[p] = C[c]; g[p + 1] = C[c + 1]; g[p + 2] = C[c + 2]; g[p + 3] = 255;
  }
  base.getContext('2d').putImageData(bi, 0, 0);
  glow.getContext('2d').putImageData(gi, 0, 0);
  const tmp = mk();
  return (RT_STATIC[GRID.name] = { night, base, glow, tmp });
}
const rtCache = new Map();
export function realtimeBasemap(day, night, utcMs) {
  const key = `${GRID.name}:${Math.round(utcMs / 600000)}`;
  if (rtCache.has(key)) return rtCache.get(key);
  const { cw, ch, lon, lat } = coarseLonLat();
  const sun = sunAt(utcMs);
  const sd = Math.sin(sun.dec), cd = Math.cos(sun.dec);
  const { E } = luts();
  // the four light fields at the coarse points
  const small = () => { const c = document.createElement('canvas'); c.width = cw; c.height = ch; const x = c.getContext('2d'); return [c, x, x.createImageData(cw, ch)]; };
  const [mulC, mulX, mul] = small(), [dayC, dayX, dayA] = small(), [blueC, blueX, blue] = small(), [darkC, darkX, darkA] = small();
  for (let k = 0; k < cw * ch; k++) {
    const phi = lat[k] * DEG, H = (lon[k] - sun.subLon) * DEG;
    const e = Math.asin(Math.sin(phi) * sd + Math.cos(phi) * cd * Math.cos(H)) / DEG;
    const q = Math.max(0, Math.min(EN - 1, Math.round((e + 20) * 10))) * 7, p = k * 4;
    const sunI = E[q + 1];
    mul.data[p] = Math.min(255, 255 * sunI * E[q + 5]); mul.data[p + 1] = Math.min(255, 255 * sunI * E[q + 6]);
    mul.data[p + 2] = 255 * sunI * (1 - 0.22 * E[q + 2]); mul.data[p + 3] = 255;
    dayA.data[p + 3] = 255 * E[q];
    blue.data[p] = 12.8 * E[q + 3]; blue.data[p + 1] = 13.2 * E[q + 3]; blue.data[p + 2] = 30.8 * E[q + 3]; blue.data[p + 3] = 255;
    darkA.data[p + 3] = 255 * E[q + 4];
  }
  mulX.putImageData(mul, 0, 0); dayX.putImageData(dayA, 0, 0); blueX.putImageData(blue, 0, 0); darkX.putImageData(darkA, 0, 0);
  const S = rtStatic(night);
  const out = document.createElement('canvas');
  out.width = BW; out.height = BH;
  const o = out.getContext('2d'), t = S.tmp.getContext('2d');
  const stretch = (ctx, c) => ctx.drawImage(c, -CS / 2, -CS / 2, cw * CS, ch * CS);      // coarse point k sits at k*CS
  o.imageSmoothingEnabled = true; t.imageSmoothingEnabled = true;
  o.drawImage(S.base, 0, 0);
  t.globalCompositeOperation = 'copy'; t.drawImage(day, 0, 0, BW, BH);
  t.globalCompositeOperation = 'multiply'; stretch(t, mulC);
  t.globalCompositeOperation = 'destination-in'; stretch(t, dayC);
  o.drawImage(S.tmp, 0, 0);                                    // satellite·sunlight over the night, by daylight
  o.globalCompositeOperation = 'lighter'; stretch(o, blueC);   // the blue hour
  t.globalCompositeOperation = 'copy'; t.drawImage(S.glow, 0, 0);
  t.globalCompositeOperation = 'destination-in'; stretch(t, darkC);
  o.drawImage(S.tmp, 0, 0);                                    // city lights, by darkness
  o.globalCompositeOperation = 'source-over'; t.globalCompositeOperation = 'source-over';
  out.utcMs = Math.round(utcMs / 600000) * 600000;
  rtCache.set(key, out);
  if (rtCache.size > 12) rtCache.delete(rtCache.keys().next().value);
  return out;
}

/* ── the Satellite map's detail as you zoom in (15 Nov 2026) ───────────────────────────────────────
   The map's own picture is NASA Blue Marble at 1 km (4 km on the wide grid). Closer in, NASA GIBS
   tiles (EPSG:4326 WMTS: keyless, open to browsers, public domain) are warped onto the grid: Blue
   Marble at 500 m, then the Landsat global annual mosaic (WELD, 30 m, 2000). Landsat's open sea is
   streaky, so it is laid only on the land and a little way out to sea (a mask made from the light
   map's land), and the sea stays Blue Marble. Tiles come in as they load; the page redraws then. */
const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best';
const SAT_LAYERS = [
  { maxZ: 7, url: (z, r, c) => `${GIBS}/BlueMarble_NextGeneration/default/500m/${z}/${r}/${c}.jpg` },
  { maxZ: 11, land: true, url: (z, r, c) => `${GIBS}/Landsat_WELD_CorrectedReflectance_TrueColor_Global_Annual/default/2000-12-01/31.25m/${z}/${r}/${c}.jpg` },
];
export const SAT_CREDIT = 'NASA Blue Marble; Landsat (NASA/USGS WELD) as you zoom in, via NASA GIBS';
const satTiles = new Map();
let satNotify = null, satRaf = 0;
/** Called (once a frame at most) when a satellite tile or the land mask arrives, so the page redraws. */
export function onSatTiles(cb) { satNotify = cb; }
const satChanged = () => { if (!satRaf && satNotify) satRaf = requestAnimationFrame(() => { satRaf = 0; satNotify?.(); }); };
function satTile(li, z, r, c, load = true) {
  const k = `${li}|${z}|${r}|${c}`;
  let t = satTiles.get(k);
  if (t) { satTiles.delete(k); satTiles.set(k, t); return t; }                    // most recently used last
  if (!load) return null;
  const img = new Image();
  img.crossOrigin = 'anonymous';                    // GIBS allows it: the canvas stays exportable
  t = { img, ok: false };
  img.onload = () => { t.ok = true; satChanged(); };
  img.onerror = () => { t.failed = true; };
  img.src = SAT_LAYERS[li].url(z, r, c);
  satTiles.set(k, t);
  if (satTiles.size > 700) satTiles.delete(satTiles.keys().next().value);
  return t;
}
/* where Landsat may go: the light map's land (its sea is blue, its land near-grey), a little wider,
   with a soft edge; made once a grid from the light basemap (2x the grid) */
const landMasks = {};
function landMask(grid) {
  if (grid in landMasks) return landMasks[grid];
  landMasks[grid] = null;
  const img = new Image();
  img.onload = () => {
    const w = img.naturalWidth, h = img.naturalHeight;
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const x = cv.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, w, h), p = d.data;
    for (let i = 0; i < p.length; i += 4) { const land = p[i + 2] - p[i] < 22; p[i] = p[i + 1] = p[i + 2] = 255; p[i + 3] = land ? 255 : 0; }
    x.putImageData(d, 0, 0);
    const out = document.createElement('canvas'); out.width = w; out.height = h;
    const o = out.getContext('2d');
    if (FILTER_OK) o.filter = 'blur(1.5px)';
    for (const [dx, dy] of [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2], [1.4, 1.4], [-1.4, 1.4], [1.4, -1.4], [-1.4, -1.4]]) o.drawImage(cv, dx, dy);
    landMasks[grid] = out;
    satChanged();
  };
  img.src = staticUrl('basemap_light.png?v=strata1', grid);
  return null;
}
let satSheet = null;
/* one tile (or the part of a coarser one that covers it) warped onto the grid: cut into n x n pieces,
   each placed by its projected corners, so the curve of the projection is followed */
function warpTile(dst, img, sx, sy, sw, sh, lonL, latT, span, n, toScr) {
  const g = [];
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) g.push(toScr(lonL + (span * j) / n, latT - (span * i) / n));
  const pw = sw / n, ph = sh / n, base = dst.getTransform();
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const tl = g[i * (n + 1) + j], tr = g[i * (n + 1) + j + 1], bl = g[(i + 1) * (n + 1) + j];
    const a = (tr[0] - tl[0]) / pw, b = (tr[1] - tl[1]) / pw, c = (bl[0] - tl[0]) / ph, d = (bl[1] - tl[1]) / ph;
    const px = sx + j * pw, py = sy + i * ph;
    dst.setTransform(base);
    dst.transform(a, b, c, d, tl[0] - a * px - c * py, tl[1] - b * px - d * py);
    dst.drawImage(img, px, py, pw, ph, px - 0.35, py - 0.35, pw + 0.7, ph + 0.7);   // a hair over, so no seams
  }
  dst.setTransform(base);
}
function drawSatDetail(ctx, clip, X, Y, s, ox, oy, cx, cy, fast) {
  const degPx = GRID.dx / s / 111320;                       // the view: degrees of latitude a canvas pixel
  const own = GRID.dx / 2 / 111320;                         // the map's own picture (2x the grid)
  let z = Math.ceil(Math.log2(0.5625 / degPx) - 0.25);
  if (0.5625 / 2 ** z > own / 1.5) return;                  // the picture is as sharp as the screen here
  z = Math.min(z, 11);
  const gx0 = Math.max(0, (clip.x - ox) / s + cx), gx1 = Math.min(NX, (clip.x + clip.w - ox) / s + cx);
  const gy0 = Math.max(0, (clip.y - oy) / s + cy), gy1 = Math.min(NY, (clip.y + clip.h - oy) / s + cy);
  if (gx1 <= gx0 || gy1 <= gy0) return;
  const P = projection(GRID);
  let lo0 = 999, lo1 = -999, la0 = 999, la1 = -999;
  for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) {
    if (i && i < 6 && j && j < 6) continue;                // the view's edge is enough
    const [lon, lat] = P.fromGrid(gx0 + ((gx1 - gx0) * i) / 6, gy0 + ((gy1 - gy0) * j) / 6);
    lo0 = Math.min(lo0, lon); lo1 = Math.max(lo1, lon); la0 = Math.min(la0, lat); la1 = Math.max(la1, lat);
  }
  let span, c0, c1, r0, r1;
  for (;;) {                                                 // at most ~90 tiles: coarser if more
    span = 288 / 2 ** z;
    c0 = Math.floor((lo0 + 180) / span); c1 = Math.floor((lo1 + 180) / span);
    r0 = Math.floor((90 - la1) / span); r1 = Math.floor((90 - la0) / span);
    if ((c1 - c0 + 1) * (r1 - r0 + 1) <= 90 || z <= 5) break;
    z--;
  }
  const li = z <= SAT_LAYERS[0].maxZ ? 0 : 1, L = SAT_LAYERS[li];
  let dst = ctx, offX = 0, offY = 0;
  if (L.land) {
    if (!landMask(GRID.name)) return;
    satSheet ||= document.createElement('canvas');
    if (satSheet.width < clip.w || satSheet.height < clip.h) { satSheet.width = Math.ceil(clip.w); satSheet.height = Math.ceil(clip.h); }
    dst = satSheet.getContext('2d');
    dst.setTransform(1, 0, 0, 1, 0, 0);
    dst.clearRect(0, 0, satSheet.width, satSheet.height);
    offX = clip.x; offY = clip.y;
  }
  dst.imageSmoothingEnabled = true;
  dst.imageSmoothingQuality = 'high';
  const toScr = (lon, lat) => { const [gx, gy] = P.toGrid(lon, lat); return [X(gx) - offX, Y(gy) - offY]; };
  const n = fast ? 2 : 4;
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      if (r < 0 || c < 0) continue;
      const lonL = -180 + c * span, latT = 90 - r * span;
      const t = satTile(li, z, r, c);
      if (t.ok) { warpTile(dst, t.img, 0, 0, 512, 512, lonL, latT, span, n, toScr); continue; }
      // still loading: the part of a coarser tile already here (this layer's, then Blue Marble's)
      for (let k = 1; k <= 4; k++) {
        const zz = z - k, lj = zz <= SAT_LAYERS[0].maxZ ? 0 : 1;
        if (zz < 0) break;
        const p = satTile(lj, zz, r >> k, c >> k, false);
        if (!p?.ok) continue;
        const size = 512 / 2 ** k;
        warpTile(dst, p.img, (c - ((c >> k) << k)) * size, (r - ((r >> k) << k)) * size, size, size, lonL, latT, span, Math.max(1, n >> 1), toScr);
        break;
      }
    }
  }
  if (dst !== ctx) {
    dst.globalCompositeOperation = 'destination-in';
    dst.drawImage(landMasks[GRID.name], X(0) - offX, Y(0) - offY, NX * s, NY * s);
    dst.globalCompositeOperation = 'source-over';
    ctx.drawImage(satSheet, 0, 0, clip.w, clip.h, clip.x, clip.y, clip.w, clip.h);
  }
}

/* Smaller copies of a big image (made once, with good downscaling), so drawing it zoomed
   out is a near-1:1 copy instead of a costly 'high quality' shrink of 4 million pixels. */
const pyrCache = new WeakMap();
function pyramid(img) {
  let L = pyrCache.get(img);
  if (L) return L;
  const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
  L = [{ src: img, w: w0 }];
  let prev = img, w = w0, h = h0;
  for (let k = 0; k < 3; k++) {
    w = Math.max(1, Math.round(w / 2)); h = Math.max(1, Math.round(h / 2));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const x = c.getContext('2d');
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    x.drawImage(prev, 0, 0, w, h);
    L.push({ src: c, w });
    prev = c;
  }
  pyrCache.set(img, L);
  return L;
}
function drawPyramid(ctx, img, x, y, w, h, coarse) {
  const L = pyramid(img), need = coarse ? w / 2 : w;
  let lv = L[0];
  for (const l of L) if (l.w >= need) lv = l;                 // the smallest copy still as wide as drawn
  ctx.imageSmoothingQuality = 'low';
  ctx.drawImage(lv.src, x, y, w, h);
  ctx.imageSmoothingQuality = 'high';
}

/* What lies beyond the UK grid (lib/modelAround.js): its picture for a map style, and its lines; null while they load,
   on the wide grid, and where the view does not reach the grid's rim. */
function beyond(L, gx0, gy0, gx1, gy1) {
  if (GRID.name !== 'uk' || !L.basemap || !reachesOut(gx0, gy0, gx1, gy1)) return null;
  const at = L.basemap.utcMs;
  let img;
  if (L.style === 'realtime' && at != null) {
    const day = aroundPic('photo', satChanged), night = aroundPic('lights', satChanged);
    img = day && night ? withGrid('around', () => realtimeBasemap(day, night, at)) : null;
  } else img = aroundPic(L.style === 'light' ? 'light' : L.style === 'satellite' || L.style === 'realtime' ? 'photo' : 'dark', satChanged);
  return { ring: img && ringOf(img), lines: L.lines ? aroundLines(satChanged) : null, cities: L.cities ? aroundCities(L.cities, satChanged) : null };
}

/* ── the scene: one renderer for the screen preview and every export ───────── */
export const fmtValue = (v, unit) => {
  if (v == null || Number.isNaN(v)) return '—';
  if (unit === '%') return v > 0 && v < 0.5 ? '<1%' : `${Math.round(v)}%`;           // a share or a chance: no more is known of it
  const a = Math.abs(v);
  const s = a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1).replace(/\.0$/, '') : a >= 1 || a === 0 ? v.toFixed(1) : String(Number(v.toPrecision(2)));
  return `${s}${unit ? ` ${unit}` : ''}`;
};

/* What a layer's values are called (29 Dec 2026). Most are their own number. Some are codes: a precipitation type holds its kind and its
   rate in one byte (radarTypeOf), a risk and a Beaufort force are levels with names, a weather type is a name, a direction a bearing.
   Whatever writes a value, compares values or draws them as a line asks here, so that a code is never taken for an amount. */
const RISKS = ['None', 'Low', 'Moderate', 'High'];
const LEVELS = { snow_risk: SNOW_RISK_NAMES, snow_cond: ['None', 'Very low', 'Low', 'Moderate', 'High', 'Very high'], frost_risk: RISKS, ice_risk: RISKS };
const POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
/** Layers whose values have no order, so neither a line through time nor a highest or a lowest: a weather type, a direction. */
export const UNORDERED = new Set(['wx', 'wdir10', 'mwd']);
/** Layers that are levels with names: the levels in between mean nothing. */
export const isLevelled = (key) => key === 'beaufort' || !!LEVELS[key];
/** Layers whose values are codes of any kind. */
export const isCoded = (key) => TYPED.has(key) || UNORDERED.has(key) || isLevelled(key);
/** A level's name ('None', 'Moderate', 'Force 5'); null for a layer that has none. */
export function levelName(v, key) {
  if (!Number.isFinite(v)) return null;
  const n = Math.round(v);
  return key === 'beaufort' ? (n ? `Force ${n}` : 'Calm') : LEVELS[key]?.[n] ?? null;
}
/** The number a value stands for, to compare or to draw: a precipitation type's rate (0 where dry), any other its own. */
export const amountOf = (v, key) => (TYPED.has(key) && Number.isFinite(v) ? radarTypeOf(v)?.rate ?? 0 : v);
/** The amount alone, for the ends of a line: '4.8 mm/h', 'Moderate', '12.5 °C'. */
export function amountText(v, key, unit) {
  if (!Number.isFinite(v)) return '—';
  if (TYPED.has(key)) { const t = radarTypeOf(v); return familyRate(t ? t.family : 0, t ? t.rate : 0).text; }
  return levelName(v, key) ?? fmtValue(v, unit);
}
/** The whole of it, as a place's reading: 'Rain · 4.8 mm/h', 'Moderate frost risk', 'from the SW · 230°'. */
export function pointText(v, key, unit) {
  if (!Number.isFinite(v)) return '—';
  if (key === 'wx') return WX_NAMES[Math.round(v)] ?? '—';
  if (LEVELS[key]) {
    const n = Math.round(v) ? levelName(v, key) ?? '—' : 'No';
    return key === 'snow_risk' ? `${n} risk of snow` : key === 'snow_cond' ? `${n} snow risk (conditions)` : `${n} ${key === 'frost_risk' ? 'frost' : 'ice'} risk`;
  }
  if (key === 'beaufort') return levelName(v, key);
  if (TYPED.has(key)) { const t = radarTypeOf(v); return t ? `${RADAR_FAMILIES[t.family].name} · ${familyRate(t.family, t.rate).text}` : 'Dry'; }
  if (key === 'wdir10' || key === 'mwd') return `from the ${POINTS[Math.round(v / 22.5) % 16]} · ${Math.round(v)}°`;
  return fmtValue(v, unit);
}
/** The lowest and highest of a layer's values, by what they stand for: { lo, hi } as they came (null when there is none). */
export function endsOf(values, key) {
  let lo = null, hi = null;
  for (const v of values) {
    const a = amountOf(v, key);
    if (!Number.isFinite(a)) continue;
    if (lo === null || a < amountOf(lo, key)) lo = v;
    if (hi === null || a > amountOf(hi, key)) hi = v;
  }
  return lo === null ? null : { lo, hi };
}
const timeFmt = (iso, opts) => dateTimeWords(iso, 'en-GB', { timeZone: 'Europe/London', ...opts });   // a kept formatter: drawn every frame
export const FONT = '"Inter", -apple-system, "SF Pro Display", "Segoe UI", system-ui, sans-serif';
/* the STRATA display face for headlines and big numbers (public/fonts, the motion graphics' own) */
export const DISPLAY = '"Inter Tight", "Inter", -apple-system, "SF Pro Display", "Segoe UI", system-ui, sans-serif';
/* STRATA ink and accent (mwuk-graphics src/strata/ui.ts LIGHT) */
export const INK = '#0B1A31';
export const ACCENT = '#0A6FDB';

/* rect = the graphic's frame on this canvas; view = { cx, cy, s }: the grid point at the
   frame's centre and canvas px per grid cell. Everything else scales with the frame
   (u = 1 at a 1080 px short side), so a PNG at any size is the preview, enlarged. A window of a
   two-window graphic takes the whole graphic's size as opts.u, so its type stays the same size. */
export function drawScene(ctx, rect, view, L, opts = {}) {
  const { cx, cy, s } = view;
  glassCheap = !!L.interacting;
  const u = opts.u ?? Math.min(rect.w, rect.h) / 1080;
  const ox = rect.x + rect.w / 2, oy = rect.y + rect.h / 2;
  const X = (gx) => (gx - cx) * s + ox;
  const Y = (gy) => (gy - cy) * s + oy;
  const st = MAP_STYLES[L.style] || MAP_STYLES.dark;
  setTone(st.glass);                                      // the colour scales for this map's tone
  const clip = opts.clip || rect;
  ctx.save();
  ctx.beginPath();
  if (opts.round) roundRect(ctx, clip.x, clip.y, clip.w, clip.h, opts.round); else ctx.rect(clip.x, clip.y, clip.w, clip.h);
  ctx.clip();
  ctx.fillStyle = st.bg;
  ctx.fillRect(clip.x, clip.y, clip.w, clip.h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (L.basemap) drawPyramid(ctx, L.basemap, X(0), Y(0), NX * s, NY * s, opts.coarse);
  if (L.basemap && st.detail && !opts.coarse) drawSatDetail(ctx, clip, X, Y, s, ox, oy, cx, cy, !!L.interacting);
  const put = (cv, smoothOn, alpha = 1) => {
    if (cv.gl) {
      const f = cv.frame, W = f.nx || f.head?.nx || NX, H = f.ny || f.head?.ny || NY, K = f.nx ? f.k || 1 : 1;
      const x0 = Math.floor(Math.max(clip.x, X(0))), y0 = Math.floor(Math.max(clip.y, Y(0)));
      const x1 = Math.ceil(Math.min(clip.x + clip.w, X(W * K))), y1 = Math.ceil(Math.min(clip.y + clip.h, Y(H * K)));
      if (x1 <= x0 || y1 <= y0) return;
      const w = x1 - x0, h = y1 - y0;
      /* on screen (opts.cache) a card still compiling its program is not waited for: this one draw
         goes the old way and the page draws again when it is ready (lib/modelGL warmCells); an
         export waits, so all its frames look alike */
      const out = drawCells({ frame: f, get q() { return f.q; }, W, H, K, lutKey: `${cv.key}|${palId()}|${f.prob ? 'chance' : `${f.head?.lo}|${f.head?.hi}|${f.head?.scale}`}`, lut: () => colourTable(f, cv.key),
        x: x0, y: y0, w, h, ox, oy, s, cx, cy, nearest: cv.nearest || opts.coarse, soft: cv.soft, typed: cv.typed, wait: !opts.cache });
      if (out) {
        ctx.imageSmoothingEnabled = false;
        ctx.globalAlpha = alpha;
        ctx.drawImage(out, 0, 0, w, h, x0, y0, w, h);
        ctx.globalAlpha = 1;
        ctx.imageSmoothingEnabled = true;
        return;
      }
      cv = frameCanvas(f, cv.key);                         // the graphics card went away: the old way
      if (!cv) return;
    }
    const dk = cv.dataK;
    const w = dk ? cv.width * dk * s : NX * s, h = dk ? cv.height * dk * s : NY * s;
    ctx.imageSmoothingEnabled = (dk && dk >= 1) || cv.picture ? true : !!smoothOn;   // pictures always blend; cells follow the toggle
    // 'high' quality only where a big grid is shrunk a lot for an export-quality look; else cheap
    ctx.imageSmoothingQuality = cv.picture && !opts.coarse ? 'high' : !opts.coarse && w < cv.width * 0.6 ? 'medium' : 'low';
    ctx.globalAlpha = alpha;
    ctx.drawImage(cv, X(cv.dataX0 || 0), Y(cv.dataY0 || 0), w, h);
    ctx.globalAlpha = 1;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
  };
  for (const e of L.under || []) put(e.canvas, L.smooth, e.alpha);          // the layers put under this one
  if (L.overlay?.canvas) put(L.overlay.canvas, true, L.overlay.alpha ?? 1);   // cloud under the rain
  if (L.data) {
    /* a picture of the whole earth over a map of the earth: bright clouds on the map beneath, the
       black of space gone (Screen), so satellite pictures sit on the Satellite and Real-time maps too */
    if (L.dataBlend) ctx.globalCompositeOperation = L.dataBlend;
    put(L.data, L.smooth, L.dataAlpha ?? 1);
    ctx.globalCompositeOperation = 'source-over';
  }
  for (const e of L.over || []) put(e.canvas, L.smooth, e.alpha);           // the layers put over it
  /* the grid box in view (2 km cells), for culling roads, grid and arrows */
  const gx0 = (clip.x - ox) / s + cx, gx1 = (clip.x + clip.w - ox) / s + cx;
  const gy0 = (clip.y - oy) / s + cy, gy1 = (clip.y + clip.h - oy) / s + cy;
  const Bd = beyond(L, gx0, gy0, gx1, gy1);
  const places = Bd?.cities || L.cities;
  if (Bd?.ring) {                                         // the map beyond the grid, the layer melting into it
    ctx.imageSmoothingQuality = 'medium';
    ctx.drawImage(Bd.ring, X(AROUND_BOX.x), Y(AROUND_BOX.y), AROUND_BOX.w * s, AROUND_BOX.h * s);
    ctx.imageSmoothingQuality = 'high';
  }
  /* the zoom as screen px per 2 km (the UK grid's cell), so roads and places come and go at the
     same map scale on either grid */
  const zk = (s / u) * (2000 / GRID.dx);
  /* Everything over the data. On screen (opts.cache) it is kept as pictures: roads and
     coastlines for the view, contours and the overlays for the view and what they show, so a
     redraw that changes neither copies them, and while the map is dragged or zoomed the last
     pictures move and scale with it (drawn afresh once it settles). Exports draw it all. */
  const layer = (name, deps, draw) => (opts.cache ? cachedLayer(ctx, name, deps, clip, view, ox, oy, st, L.interacting, draw) : draw(ctx));
  if (L.roads) layer('roads', [L.roads], (c) => drawRoads(c, L.roads, X, Y, gx0, gy0, gx1, gy1, zk, u, st));
  if (L.contours) {
    layer('contours', [L.contours, L.style], (c) => {
      c.lineJoin = 'round';
      c.lineWidth = 1.7 * u;
      for (const k of L.contours) {
        c.beginPath();
        for (const ring of k.rings) ring.forEach(([x, y], i) => (i ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y))));
        c.strokeStyle = L.style === 'light' && k.line.startsWith('rgba(236') ? 'rgba(30,42,58,0.7)' : k.line;
        c.stroke();
      }
    });
  }
  if (L.lines) {
    layer('lines', [L.lines, L.style, Bd?.lines], (c) => {
      if (Bd?.lines) {
        c.save();
        c.beginPath();
        c.rect(clip.x - 4, clip.y - 4, clip.w + 8, clip.h + 8);
        c.rect(X(0), Y(0), NX * s, NY * s);
        c.clip('evenodd');                                 // outside the grid only
        c.lineWidth = 1.5 * u;
        c.strokeStyle = st.coast;
        strokeLines(c, Bd.lines.coast, X, Y);
        c.setLineDash([6 * u, 4 * u]);
        c.strokeStyle = st.border;
        strokeLines(c, Bd.lines.border, X, Y);
        c.restore();
      }
      c.save();
      c.beginPath();
      c.rect(X(0), Y(0), NX * s, NY * s);                // the model domain only
      c.clip();
      c.lineWidth = 1.5 * u;
      c.strokeStyle = st.coast;
      strokeLines(c, L.lines.coast, X, Y);
      c.setLineDash([6 * u, 4 * u]);
      c.strokeStyle = st.border;
      strokeLines(c, L.lines.border, X, Y);
      c.restore();
    });
  }
  if (!Bd?.ring) edgeFade(ctx, X(0), Y(0), NX * s, NY * s, 30 * s, 8 * s, st.bg);
  const box = [Math.max(0, gx0), Math.max(0, gy0), Math.min(gx1, NX), Math.min(gy1, NY)];
  const G = L.grid, A = L.arrows, K = L.risk, P = L.pressure, T = L.star, Wx = L.wx, Wn = L.warnings;
  const labels = L.contours && L.contourLabels ? L.contours : null;
  const Hl = L.highlight, keep = L.cities || T || labels || P || G ? marksBox(rect, u, L.chrome, st) : null, over = L.chrome?.inset?.tools || [];   // (the source and the site's mark come last, over all)
  if (G?.frame || A?.frame || K?.areas?.length || Wn?.areas?.length || L.strikes?.length || labels || P || L.cities || T || Hl?.rings?.length) {
    layer('over', [G?.frame, G?.varKey, G?.unit, A?.frame, K?.areas, K?.alpha, Wn?.areas, Wn?.alpha, Wn?.look, Wn?.labels, L.strikes, L.strikesDaily, L.strikeStyle, labels, Hl?.rings,
      P?.lines, P?.list, P?.symbols, P?.centres, places, L.cityValues?.frame, L.cityValues?.varKey, L.cityValues?.unit, Wx?.frame, Wx?.utcMs, T?.frame, T?.varKey, T?.unit, T?.floor,
      T?.at?.gx, T?.at?.gy, T?.at?.v, T?.at?.place, !!L.chrome, L.chrome?.sub ? 1 : 0, (L.chrome?.extras || []).length, L.chrome?.brand, L.chrome?.time, L.chrome?.head, L.chrome?.inset?.top, L.chrome?.inset?.bottom, over.join(), keep?.join(), keep?.key?.join(), L.style, KEY_SCALE, KEY_FADE, MAP_SCALE, GRID_TEXT, G?.size], (c) => {
      const m = u * MAP_SCALE, towns = L.cities && [places, X, Y, rect, zk, m, st, L.chrome ? chromeTop(rect, u, L.chrome) : rect.y, L.chrome ? chromeFoot(u, L.chrome) : 0, Wx, L.cityValues, [...(keep ? [keep] : []), ...over]];
      const taken = (G?.frame || (A?.frame && L.chrome?.inset)) && [...(towns ? drawCities(c, ...towns, true) : []), ...(keep ? [keep, keep.key] : []), ...over,
        ...(L.chrome?.inset ? [[rect.x, rect.y, rect.x + rect.w, rect.y + L.chrome.inset.top]] : [])];
      const under = G?.frame ? drawValueGrid(c, G, X, Y, ...box, s, u, st, taken, rect) : null;
      if (A?.frame) drawArrows(c, A, X, Y, ...box, s, m, st, L.chrome?.inset ? taken : [], under);
      if (K?.areas?.length) drawRisk(c, K, X, Y, u);
      if (Wn?.areas?.length) drawWarnings(c, Wn, X, Y, u);
      if (Hl?.rings?.length) drawHighlight(c, Hl, X, Y, u);
      if (L.strikes?.length) drawStrikes(c, L.strikes, X, Y, m, L.strikesDaily, L.strikeStyle);
      if (labels) drawContourLabels(c, labels, X, Y, rect, m, st, keep);
      if (P) drawPressure(c, P, X, Y, rect, m, st, keep);
      if (towns) drawCities(c, ...towns);
      if (Wn?.areas?.length && Wn.labels) drawWarningLabels(c, Wn, X, Y, rect, m);
      if (T) {
        /* the highest value in view, kept clear of the title card and the key */
        const top = L.chrome ? chromeTop(rect, u, L.chrome) - rect.y + 10 * u : 20 * u, bot = L.chrome ? Math.max(chromeFoot(u, L.chrome), keep ? rect.y + rect.h - keep[1] + 24 * u : 0) : 20 * u;
        const hi = T.at || frameMax(T.frame, (rect.x + 20 * u - ox) / s + cx, (rect.y + top - oy) / s + cy,
          (rect.x + rect.w - 20 * u - ox) / s + cx, (rect.y + rect.h - bot - oy) / s + cy);
        if (hi && !(T.floor != null && hi.v < T.floor)) drawStar(c, X(hi.gx), Y(hi.gy), m, st, `${amountText(hi.v, T.varKey, T.unit)}${hi.place ? ` · ${hi.place}` : ''}`, rect);
      }
    });
  }
  if (L.drawings) {                                       // the admin's drawings (lib/mapDrawings): over all but the title and key
    const P = projection(GRID.name);
    drawDrawings(ctx, L.drawings.list, (lon, lat) => { const [gx, gy] = P.toGrid(lon, lat); return [X(gx), Y(gy)]; }, u, L.drawings.draft);
  }
  /* a caller's own drawing over the map, under the title and key (9 Dec 2026: the Ensemble view's tracks and
     spaghetti lines, components/modeldata/EnsembleView.jsx): grid units to screen with X and Y */
  if (L.extraDraw) L.extraDraw(ctx, { X, Y, u, s, st, rect, clip });
  if (L.chrome) drawChrome(ctx, rect, u, L.chrome, st);
  ctx.restore();
}

/** A two-window graphic in the frame R: the two windows, side by side ('cols') or stacked ('rows'),
    and the white line between them. */
export function splitFrame(R, split, u, at = 0.5) {
  const t = Math.max(2, Math.round(4 * u));
  if (split === 'swipe') {                               // both windows over the whole frame, the line where one gives way to the other
    const x = Math.round(R.x + R.w * Math.min(0.95, Math.max(0.05, at)) - t / 2);
    return { split, line: { x, y: R.y, w: t, h: R.h }, a: R, b: R };
  }
  if (split === 'rows') {
    const y = Math.round(R.y + (R.h - t) / 2);
    return { split, line: { x: R.x, y, w: R.w, h: t }, a: { x: R.x, y: R.y, w: R.w, h: y - R.y }, b: { x: R.x, y: y + t, w: R.w, h: R.y + R.h - y - t } };
  }
  const x = Math.round(R.x + (R.w - t) / 2);
  return { split, line: { x, y: R.y, w: t, h: R.h }, a: { x: R.x, y: R.y, w: x - R.x, h: R.h }, b: { x: x + t, y: R.y, w: R.x + R.w - x - t, h: R.h } };
}

/** Both windows of a graphic: S = { u, line, panes: [{ rect, view, L, grid }] }, each drawn on its
    own grid, the line over them. */
export function drawPanes(ctx, R, S, opts = {}) {
  ctx.save();
  if (opts.round) { roundRect(ctx, R.x, R.y, R.w, R.h, opts.round); ctx.clip(); }
  for (const p of S.panes) withGrid(p.grid, () => drawScene(ctx, p.rect, p.view, opts.interacting ? { ...p.L, interacting: true } : p.L, { cache: opts.cache, u: S.u, clip: p.clip }));
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(S.line.x, S.line.y, S.line.w, S.line.h);
  if (S.split === 'swipe') drawSwipe(ctx, R, S);
  ctx.restore();
}
/* the swipe's handle on its line, and which window is which on either side of it */
function drawSwipe(ctx, R, S) {
  const u = S.u, x = S.line.x + S.line.w / 2, y = R.y + R.h / 2, r = 17 * u;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 8 * u;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#0f1722';
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(x + s * 3 * u, y - 6 * u); ctx.lineTo(x + s * 10 * u, y); ctx.lineTo(x + s * 3 * u, y + 6 * u); ctx.closePath(); ctx.fill(); }
  ctx.font = `760 ${Math.round(12.5 * u)}px Inter, system-ui, sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  (S.labels || []).forEach((t, i) => {
    if (!t) return;
    const w = ctx.measureText(t).width + 16 * u, h = 24 * u, ty = y + r + 10 * u, tx = i ? x + 6 * u : x - 6 * u - w;
    ctx.beginPath();
    roundRect(ctx, tx, ty, w, h, h / 2);
    ctx.fillStyle = 'rgba(15,23,34,0.8)';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(t, tx + 8 * u, ty + h / 2 + 0.5);
  });
  ctx.restore();
}
/** A two-way scale for a difference (16 Nov 2026): red where the first window is higher, blue where the
    second is, white where they agree, over plus and minus `span` in the layer's unit. */
export function diffScaleKey(unit, span) {
  const s = Math.max(0.5, span), key = `diff|${unit}|${s}`;
  if (!SCALES[key]) SCALES[key] = { stops: DIVERGE(-s, s), ticks: [-s, -s / 2, 0, s / 2, s].map((v) => Math.round(v * 10) / 10) };
  return key;
}

/* the domain's edge melts into the background instead of ending in a hard line: over `f` at the sides, over the much
   shorter `g` at the top and the bottom */
function edgeFade(ctx, x, y, w, h, f, g, bg) {
  const c = hex(bg);
  const solid = `rgba(${c[0]},${c[1]},${c[2]},1)`, clear = `rgba(${c[0]},${c[1]},${c[2]},0)`;
  const band = (x0, y0, x1, y1, rx, ry, rw, rh) => {
    const gr = ctx.createLinearGradient(x0, y0, x1, y1);
    gr.addColorStop(0, solid);
    gr.addColorStop(1, clear);
    ctx.fillStyle = gr;
    ctx.fillRect(rx, ry, rw, rh);
  };
  band(x, 0, x + f, 0, x, y, f, h);
  band(x + w, 0, x + w - f, 0, x + w - f, y, f, h);
  band(0, y, 0, y + g, x, y, w, g);
  band(0, y + h, 0, y + h - g, x, y + h - g, w, g);
}

/* strikes = [[gx, gy, age minutes]] (a day's strikes have no age), every one a circle. By age the
   newest are white and largest, then yellow, orange and red as they get older; or all one colour.
   An outline (any colour) is optional. */
export const STRIKE_STYLE = { colour: 'age', fill: '#ffd21f', outline: true, outlineColour: '#1a0f00' };
const STRIKE_AGES = [[5, '255,255,255', 5.2], [15, '255,226,60', 4.4], [30, '255,150,40', 3.8], [Infinity, '235,70,50', 3.2]];
/* a county picked from the search (15 Nov 2026): lightly filled and outlined in green, on a white
   casing so it shows over any layer */
function drawHighlight(ctx, H, X, Y, u) {
  ctx.save();
  ctx.beginPath();
  for (const ring of H.rings) {
    ring.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))));
    ctx.closePath();
  }
  ctx.fillStyle = 'rgba(34,197,94,0.2)';
  ctx.fill('evenodd');
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(255,255,255,0.92)';
  ctx.lineWidth = Math.max(4, 6 * u);
  ctx.stroke();
  ctx.strokeStyle = '#16a34a';
  ctx.lineWidth = Math.max(2.2, 3.2 * u);
  ctx.stroke();
  ctx.restore();
}

function drawStrikes(ctx, strikes, X, Y, u, daily, sty = STRIKE_STYLE) {
  const one = sty.colour === 'one';
  const fill = one ? hex(sty.fill || STRIKE_STYLE.fill).join(',') : null;
  ctx.save();
  ctx.lineWidth = (daily ? 0.9 : 1.2) * u;
  ctx.strokeStyle = sty.outline ? sty.outlineColour || STRIKE_STYLE.outlineColour : 'transparent';
  for (const [gx, gy, age] of strikes) {
    const [, c, r] = daily ? [0, '255,196,40', 2.6] : STRIKE_AGES.find(([lim]) => age < lim);
    const x = X(gx), y = Y(gy);
    ctx.fillStyle = `rgba(${one ? fill : c},${daily || age < 30 ? 0.95 : 0.75})`;
    ctx.beginPath(); ctx.arc(x, y, r * u, 0, Math.PI * 2); ctx.fill();
    if (sty.outline) ctx.stroke();
  }
  ctx.restore();
}

/* a risk overlay: { alpha, areas: [{ colour, rings: [[[gx, gy]]], dash?, hatch?, alpha?, line?, label? }] },
   lowest level first, each area tinted and outlined in its level's colour; Severe areas hatched. A
   line area is an outline only (the snow overlay's amounts over its risk), labelled along itself. */
function drawRisk(ctx, risk, X, Y, u) {
  ctx.save();
  ctx.lineJoin = 'round';
  for (const ar of risk.areas) {
    const a = ar.alpha ?? risk.alpha ?? 0.85;
    if (ar.line) { drawRiskLine(ctx, ar, a, X, Y, u); continue; }
    ctx.beginPath();
    for (const ring of ar.rings) ring.forEach(([gx, gy], i) => (i ? ctx.lineTo(X(gx), Y(gy)) : ctx.moveTo(X(gx), Y(gy))));
    ctx.closePath();
    const c = hex(ar.colour).join(',');
    if (ar.hatch) {
      ctx.save();
      ctx.clip('evenodd');
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const ring of ar.rings) for (const [gx, gy] of ring) { const x = X(gx), y = Y(gy); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      const hh = y1 - y0;
      ctx.strokeStyle = `rgba(${c},${0.55 * a})`;
      ctx.lineWidth = 1.6 * u;
      ctx.beginPath();
      for (let d = x0 - hh; d < x1; d += 9 * u) { ctx.moveTo(d, y1); ctx.lineTo(d + hh, y0); }
      ctx.stroke();
      ctx.restore();
      ctx.beginPath();
      for (const ring of ar.rings) ring.forEach(([gx, gy], i) => (i ? ctx.lineTo(X(gx), Y(gy)) : ctx.moveTo(X(gx), Y(gy))));
      ctx.closePath();
    } else {
      ctx.fillStyle = `rgba(${c},${0.3 * a})`;
      ctx.fill('evenodd');
    }
    ctx.setLineDash(ar.dash ? [7 * u, 5 * u] : []);
    ctx.strokeStyle = `rgba(${c},${Math.min(1, a + 0.1)})`;
    ctx.lineWidth = 2.2 * u;
    ctx.stroke();
  }
  ctx.restore();
}
/* an outline with a dark edge under it (it reads over any layer), and its label at each ring's edge
   on the side the area asks for (labelAt 'e', 'n', 'w' or 's': nested lines label on different
   sides, so their labels never pile up), if the ring is big enough to carry one */
function drawRiskLine(ctx, ar, a, X, Y, u) {
  const c = hex(ar.colour).join(',');
  const path = new Path2D();
  for (const ring of ar.rings) {
    ring.forEach(([gx, gy], i) => (i ? path.lineTo(X(gx), Y(gy)) : path.moveTo(X(gx), Y(gy))));
    path.closePath();
  }
  ctx.save();
  ctx.setLineDash(ar.dash ? [7 * u, 5 * u] : []);
  ctx.strokeStyle = `rgba(8,14,24,${0.5 * a})`;
  ctx.lineWidth = 4 * u;
  ctx.stroke(path);
  ctx.strokeStyle = `rgba(${c},${Math.min(1, a + 0.1)})`;
  ctx.lineWidth = 1.8 * u;
  ctx.stroke(path);
  if (ar.label) {
    ctx.setLineDash([]);
    ctx.font = `800 ${12 * u}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3.6 * u;
    ctx.strokeStyle = `rgba(8,14,24,${0.75 * a})`;
    ctx.fillStyle = `rgba(${c},${Math.min(1, a + 0.1)})`;
    const side = ar.labelAt || 'e';
    for (const ring of ar.rings) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, at = null, best = -Infinity;
      for (const [gx, gy] of ring) {
        const x = X(gx), y = Y(gy);
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        const score = side === 'w' ? -x : side === 'n' ? -y : side === 's' ? y : x;
        if (score > best) { best = score; at = [x, y]; }
      }
      if (x1 - x0 < 46 * u && y1 - y0 < 46 * u) continue;
      ctx.strokeText(ar.label, at[0], at[1]);
      ctx.fillText(ar.label, at[0], at[1]);
    }
  }
  ctx.restore();
}

/* Met Office warnings: W = { alpha, look: 'fill' | 'line', labels, areas: [{ severity, colour, rings,
   label: [gx, gy], text, fade? }] }, Yellow first so Red ends up on top. The site's own warning
   colours; a dark line under the coloured one keeps the edge readable over any layer. */
export const WARN_COLOURS = { Yellow: '#ffe629', Amber: '#ff9b00', Red: '#d1063b' };
function drawWarnings(ctx, W, X, Y, u) {
  ctx.save();
  ctx.lineJoin = 'round';
  for (const ar of W.areas) {
    const a = (W.alpha ?? 0.85) * (ar.fade ?? 1);
    const c = hex(ar.colour).join(',');
    const path = new Path2D();
    for (const ring of ar.rings) {
      ring.forEach(([gx, gy], i) => (i ? path.lineTo(X(gx), Y(gy)) : path.moveTo(X(gx), Y(gy))));
      path.closePath();
    }
    if (W.look !== 'line') {
      ctx.fillStyle = `rgba(${c},${0.36 * a})`;
      ctx.fill(path, 'evenodd');
    }
    ctx.strokeStyle = `rgba(4,8,14,${0.6 * (ar.fade ?? 1)})`;
    ctx.lineWidth = 4.8 * u;
    ctx.stroke(path);
    ctx.strokeStyle = `rgba(${c},${Math.min(1, a + 0.15)})`;
    ctx.lineWidth = 2.6 * u;
    ctx.stroke(path);
  }
  ctx.restore();
}
/* what each area is, on the map: the Met Office's two-part tag */
function drawWarningLabels(ctx, W, X, Y, R, u) {
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = `800 ${14 * u}px ${FONT}`;
  const placed = [];
  const h = 26 * u, padX = 9 * u;
  for (const ar of [...W.areas].reverse()) {             // the most severe first
    if (!ar.label) continue;
    const a = ar.severity, b = ar.text, wa = ctx.measureText(a).width + 2 * padX, wb = ctx.measureText(b).width + 2 * padX;
    let x = X(ar.label[0]) - (wa + wb) / 2, y = Y(ar.label[1]) - h / 2;
    if (x + wa + wb < R.x + 8 * u || x > R.x + R.w - 8 * u || y + h < R.y || y > R.y + R.h) continue;
    x = Math.max(R.x + 8 * u, Math.min(R.x + R.w - wa - wb - 8 * u, x));
    while (placed.some((p) => x < p[0] + p[2] && x + wa + wb > p[0] && y < p[1] + h + 4 * u && y + h + 4 * u > p[1])) y += h + 6 * u;
    placed.push([x, y, wa + wb]);
    ctx.save();
    ctx.globalAlpha = ar.fade ?? 1;
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 8 * u;
    ctx.fillStyle = ar.colour;
    ctx.fillRect(x, y, wa, h);
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#2b2111';
    ctx.fillRect(x + wa, y, wb, h);
    ctx.fillStyle = a === 'Red' ? '#ffffff' : '#111111';
    ctx.fillText(a, x + padX, y + h / 2 + 1 * u);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(b, x + wa + padX, y + h / 2 + 1 * u);
    ctx.restore();
  }
  ctx.restore();
}

function strokeLines(ctx, lines, X, Y) {
  ctx.beginPath();
  for (const l of lines || []) {
    ctx.moveTo(X(l[0]), Y(l[1]));
    for (let i = 2; i < l.length; i += 2) ctx.lineTo(X(l[i]), Y(l[i + 1]));
  }
  ctx.stroke();
}

/* ── roads: the motion graphics' network (OpenStreetMap) and its look — blue motorways with a
   dark casing, warm A roads — gaining detail as you zoom: motorways always, trunk roads from
   about 2x, primary roads close in (mwuk-graphics core/tokens ROADS) ── */
const roadsP = {};
export function loadRoads(grid = GRID.name) {
  if (roadsP[grid]) return roadsP[grid];
  roadsP[grid] = Promise.all([fetch(staticUrl('roads.json', grid)).then((r) => r.json()), fetch(staticUrl('roads.bin', grid)).then((r) => r.arrayBuffer())])
    .then(([idx, buf]) => {
      const out = {};
      for (const [k, e] of Object.entries(idx.classes)) {
        const xy = new Int16Array(buf, e.xy[0], e.xy[1]), off = new Uint32Array(buf, e.off[0], e.off[1]);
        const n = off.length - 1, box = new Float32Array(n * 4), sc = 1 / idx.scale;
        for (let i = 0; i < n; i++) {
          let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
          for (let p = off[i]; p < off[i + 1]; p++) {
            const x = xy[2 * p] * sc, y = xy[2 * p + 1] * sc;
            if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
          }
          box.set([x0, y0, x1, y1], i * 4);
        }
        out[k] = { xy, off, box, sc };
      }
      return out;
    })
    .catch((e) => { delete roadsP[grid]; throw e; });
  return roadsP[grid];
}
const ROAD_STYLE = {
  motorway: { color: '#2F63D6', inZ: [0, 0], width: [1.5, 4.6], alpha: 0.95, casing: 1.1 },
  trunk: { color: '#C9A57E', inZ: [2.2, 4.4], width: [0.75, 3.2], alpha: 0.62, casing: 0.8 },
  primary: { color: '#C9A57E', inZ: [7.5, 15], width: [0.75, 2.9], alpha: 0.62, casing: 0 },
};
/* The on-screen map's layers kept as pictures (drawScene's opts.cache), one for each layer and
   frame on the canvas: copied while the view and what the layer shows are unchanged; while the
   map is being dragged or zoomed the last picture is moved and scaled with it instead, and it is
   drawn afresh once the map settles. `deps` are compared by identity. */
const layerCache = new Map();
function cachedLayer(ctx, name, deps, clip, view, ox, oy, st, interacting, draw) {
  const slot = [name, clip.x, clip.y, clip.w, clip.h, ox, oy, st.glass, ctx.canvas.width].join(',');
  const key = `${view.cx},${view.cy},${view.s}`;
  const hit = layerCache.get(slot);
  const same = hit && hit.deps.length === deps.length && hit.deps.every((d, i) => d === deps[i]);
  if (same && hit.key === key) { ctx.drawImage(hit.cv, clip.x, clip.y); return; }
  if (same && interacting) {
    const k = view.s / hit.view.s;
    const dx = (clip.x - ox) * k + ox + (hit.view.cx - view.cx) * view.s;
    const dy = (clip.y - oy) * k + oy + (hit.view.cy - view.cy) * view.s;
    ctx.drawImage(hit.cv, dx, dy, hit.cv.width * k, hit.cv.height * k);
    return;
  }
  const W = Math.max(1, Math.ceil(clip.w)), H = Math.max(1, Math.ceil(clip.h));
  const cv = hit && hit.cv.width === W && hit.cv.height === H ? hit.cv : document.createElement('canvas');
  if (cv !== hit?.cv) { cv.width = W; cv.height = H; }
  const c = cv.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, W, H);
  c.translate(-clip.x, -clip.y);
  draw(c);
  layerCache.delete(slot);
  layerCache.set(slot, { key, deps, view: { ...view }, cv });
  if (layerCache.size > 24) layerCache.delete(layerCache.keys().next().value);
  ctx.drawImage(cv, clip.x, clip.y);
}
function drawRoads(ctx, roads, X, Y, gx0, gy0, gx1, gy1, z, u, st) {
  const light = st.glass === 'light';
  for (const cls of ['primary', 'trunk', 'motorway']) {
    const S = ROAD_STYLE[cls];
    const vis = S.inZ[1] > S.inZ[0] ? Math.min(1, Math.max(0, (z - S.inZ[0]) / (S.inZ[1] - S.inZ[0]))) : 1;
    if (vis <= 0.02) continue;
    // the simplified national set until well zoomed in: canvas strokes tens of thousands of
    // full-detail A-road pieces in seconds (the films draw them on the GPU)
    const set = roads[`${cls}.${z >= (cls === 'motorway' ? 2.2 : cls === 'trunk' ? 14 : 26) ? 'fine' : 'coarse'}`] || roads[`${cls}.fine`];
    if (!set) continue;
    const t = Math.min(1, Math.max(0, Math.log10(z / 2) / 2));   // design width at z = 2 .. 200, as the films
    const w = (S.width[0] + (S.width[1] - S.width[0]) * t) * u;
    const path = new Path2D();
    const { xy, off, box, sc } = set;
    for (let i = 0, n = off.length - 1; i < n; i++) {
      if (box[i * 4 + 2] < gx0 || box[i * 4] > gx1 || box[i * 4 + 3] < gy0 || box[i * 4 + 1] > gy1) continue;
      const a = off[i];
      path.moveTo(X(xy[2 * a] * sc), Y(xy[2 * a + 1] * sc));
      for (let p = a + 1; p < off[i + 1]; p++) path.lineTo(X(xy[2 * p] * sc), Y(xy[2 * p + 1] * sc));
    }
    ctx.lineJoin = 'round'; ctx.lineCap = 'butt';
    if (S.casing) {
      ctx.globalAlpha = vis * (light ? 0.75 : 0.85);
      ctx.strokeStyle = light ? 'rgba(255,255,255,0.9)' : 'rgba(3,7,15,0.55)';
      ctx.lineWidth = w + 2 * S.casing * u;
      ctx.stroke(path);
    }
    ctx.globalAlpha = vis * S.alpha;
    ctx.strokeStyle = S.color;
    ctx.lineWidth = w;
    ctx.stroke(path);
    ctx.globalAlpha = 1;
  }
}

/* a frame's value at a grid point (2 km display cells), or NaN */
export function sampleFrame(f, gx, gy) {
  if (!f?.q) return NaN;
  const K = f.nx ? f.k || 1 : 1, W = f.nx || NX, H = f.ny || NY;
  const i = Math.floor(gx / K), j = Math.floor(gy / K);
  if (i < 0 || j < 0 || i >= W || j >= H) return NaN;
  return f.table[f.cellAt ? f.cellAt(i, j) : f.q[j * W + i]];
}

/* Smoothed radar and rain: the VALUES are interpolated (a light blur, then bicubic-like
   bilinear on a finer grid) and only then coloured, so the stepped palette keeps crisp
   bands with smooth edges instead of blurring one colour into the next. Only the part of
   the grid that has data is upsampled. */
export function smoothCanvas(frame, varKey, cache) {
  if (!onGrid(frame)) return null;
  const hit = cache?.get(frame);
  if (hit && hit.palette === palId()) return hit;
  const sc = scaleFor(varKey);
  const W = frame.nx || NX, H = frame.ny || NY, K = frame.nx ? frame.k || 1 : 1, q = frame.q;
  const lut = new Uint32Array(256);
  for (let v = 0; v < 255; v++) {
    const c = colourAt(sc, frame.table[v]);
    if (c) lut[v] = (c[3] << 24) | (c[2] << 16) | (c[1] << 8) | c[0];
  }
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let j = 0; j < H; j++) {
    const row = j * W;
    for (let i = 0; i < W; i++) if (lut[q[row + i]]) { if (i < x0) x0 = i; if (i > x1) x1 = i; if (j < y0) y0 = j; if (j > y1) y1 = j; }
  }
  const cv = document.createElement('canvas');
  if (x1 < 0) { cv.width = 1; cv.height = 1; cv.dataK = K; cv.dataX0 = 0; cv.dataY0 = 0; cv.palette = palId(); return cv; }
  x0 = Math.max(0, x0 - 3); y0 = Math.max(0, y0 - 3); x1 = Math.min(W - 1, x1 + 3); y1 = Math.min(H - 1, y1 + 3);
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1, F = K < 1 ? 2 : 3;
  // values in the encoded domain (monotonic in the value; no-data counts as dry), blurred [1 2 1]
  const a = new Float32Array(bw * bh), b = new Float32Array(bw * bh);
  for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) { const v = q[(y0 + j) * W + x0 + i]; a[j * bw + i] = v === 255 ? 0 : v; }
  for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) {
    const l = a[j * bw + Math.max(0, i - 1)], r = a[j * bw + Math.min(bw - 1, i + 1)];
    b[j * bw + i] = (l + 2 * a[j * bw + i] + r) / 4;
  }
  for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) {
    const u0 = b[Math.max(0, j - 1) * bw + i], d0 = b[Math.min(bh - 1, j + 1) * bw + i];
    a[j * bw + i] = Math.max((u0 + 2 * b[j * bw + i] + d0) / 4, 0.82 * q[(y0 + j) * W + x0 + i] * (q[(y0 + j) * W + x0 + i] !== 255));   // keep cores
  }
  const ow = bw * F, oh = bh * F;
  cv.width = ow; cv.height = oh;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(ow, oh);
  const d = new Uint32Array(img.data.buffer);
  for (let y = 0; y < oh; y++) {
    const fy = (y + 0.5) / F - 0.5, j0 = Math.max(0, Math.min(bh - 1, Math.floor(fy))), j1 = Math.min(bh - 1, j0 + 1), ty = Math.min(1, Math.max(0, fy - j0));
    for (let x = 0; x < ow; x++) {
      const fx = (x + 0.5) / F - 0.5, i0 = Math.max(0, Math.min(bw - 1, Math.floor(fx))), i1 = Math.min(bw - 1, i0 + 1), tx = Math.min(1, Math.max(0, fx - i0));
      const v = (a[j0 * bw + i0] * (1 - tx) + a[j0 * bw + i1] * tx) * (1 - ty) + (a[j1 * bw + i0] * (1 - tx) + a[j1 * bw + i1] * tx) * ty;
      d[y * ow + x] = lut[Math.min(254, Math.round(v))];
    }
  }
  ctx.putImageData(img, 0, 0);
  cv.dataK = K / F; cv.dataX0 = x0 * K; cv.dataY0 = y0 * K; cv.palette = palId();
  if (cache) { cache.set(frame, cv); if (cache.size > 6) cache.delete(cache.keys().next().value); }
  return cv;
}

/* ── a grid of values: numbers on a lattice tied to the map (it does not swim as you pan), each the
   layer's value at that point, formatted for that layer; no lines, small type, close together ── */
const NICE = [0.5, 1, 2, 3, 5, 10, 15, 20, 25, 50, 100, 200];
function gridLabel(v, varKey, unit) {
  if (v == null || Number.isNaN(v)) return null;
  const sc = scaleFor(varKey);
  if (varKey === 'wx') return ['Clear', 'Pt cloud', 'Cloudy', 'Dull', 'Fog', 'Drizzle', 'Lt rain', 'Rain', 'Heavy', 'Sleet', 'Lt snow', 'Snow', 'Hvy snow', 'Thunder', 'Hail'][Math.round(v)] ?? null;
  if (varKey === 'ptype' || varKey === 'radar_type') { const t = radarTypeOf(v); return t ? RADAR_FAMILIES[t.family].short : null; }
  if (varKey === 'snow_risk') return v >= 1 ? SNOW_RISK_LEVELS[Math.min(4, Math.round(v)) - 1].short : null;
  if (varKey === 'snow_cond') return v >= 1 ? ['', 'V low', 'Low', 'Mod', 'High', 'V high'][Math.min(5, Math.round(v))] : null;
  if (varKey === 'frost_risk' || varKey === 'ice_risk') return v >= 1 ? ['', 'Low', 'Mod', 'High'][Math.min(3, Math.round(v))] : null;
  if (varKey === 'beaufort') return v >= 1 ? `F${Math.round(v)}` : null;
  if (varKey === 'mwd' || varKey === 'wdir10') return ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][Math.round(v / 22.5) % 16];
  if (sc.floor != null && v < sc.floor) return null;
  if (unit === '°C') return `${Math.round(v)}°`;
  if (unit === '%' || unit === 'mph' || unit === 'hPa' || unit === 'J/kg' || unit === 'm' || unit === 'dam' || unit === 'W/m²') return String(Math.round(v));
  const a = Math.abs(v);
  return a >= 10 ? String(Math.round(v)) : a >= 1 ? v.toFixed(1).replace(/\.0$/, '') : v.toFixed(a >= 0.1 ? 1 : 2);
}
/* the value grid's spacings, in cells: finer steps than NICE, so it is a little closer together at every
   zoom rather than suddenly four times as dense at some */
const GRID_STEPS = [0.5, 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 75, 100, 125, 150, 200];
const WORDED = new Set(['wx', 'ptype', 'radar_type', 'snow_risk', 'snow_cond', 'frost_risk', 'ice_risk', 'mwd', 'wdir10']);
const GRID_SIZES = { s: 0.8, m: 1, l: 1.3 };
/* `taken`: the boxes of the place names (each has its own value beside it), kept clear of numbers */
/** The numbers on the map. Returns their step, and how far below a number an arrow stands clear of it. */
function drawValueGrid(ctx, G, X, Y, gx0, gy0, gx1, gy1, s, u, st, taken, R) {
  const f = G.frame;
  const minCell = f.nx && f.k < 1 ? 0.5 : 1;
  const k = GRID_SIZES[G.size] || 1, own = GRID_TEXT * k * (WORDED.has(G.varKey) ? 0.84 : 1), apart = own ? own * (WORDED.has(G.varKey) ? 4.6 : 3.5) : 60 * k;
  const g = GRID_STEPS.find((n) => n >= minCell && n * s >= apart * u) || 200;
  const i0 = Math.floor(gx0 / g), i1 = Math.ceil(gx1 / g), j0 = Math.floor(gy0 / g), j1 = Math.ceil(gy1 / g);
  ctx.save();
  const size = (own || Math.min(13 * k, Math.max(9.5 * k, g * s / 6 / u))) * u;
  ctx.font = `${own ? 800 : 700} ${size}px ${FONT}`;
  ctx.lineJoin = 'round';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let j = j0; j < j1; j++) {
    for (let i = i0; i < i1; i++) {
      const cx = (i + 0.5) * g, cy = (j + 0.5) * g;
      const t = gridLabel(sampleFrame(f, cx, cy), G.varKey, G.unit);
      if (!t) continue;
      const x = X(cx), y = Y(cy), w = ctx.measureText(t).width / 2 + size * 0.2, h = size * 0.6;
      if (x - w < R.x || x + w > R.x + R.w || y - h < R.y || y + h > R.y + R.h) continue;             // (none cut off by the map's edge)
      if (taken.some((b) => x - w < b[2] && x + w > b[0] && y - h < b[3] && y + h > b[1])) continue;
      haloText(ctx, t, x, y, st, own ? size * 0.3 : 3 * k * u);
    }
  }
  ctx.restore();
  return { g, drop: size * 0.72 + 9 * u };
}

/* ── wind arrows (direction the wind blows towards), turned for the grid's convergence ── */
function gridLonLat(gx, gy) { return projection(GRID).fromGrid(gx, gy); }
/** lon/lat -> the display grid in use (cells, gx east, gy south), as the frames are made. */
export function lonLatToGrid(lon, lat) { return projection(GRID).toGrid(lon, lat); }
function drawArrows(ctx, A, X, Y, gx0, gy0, gx1, gy1, s, u, st, taken = [], under = null) {
  const f = A.frame;
  const g = under?.g || NICE.find((n) => n >= 1 && n * s >= 58 * u) || 200;       // with the numbers on too: one below each number, never through it
  const len = Math.min(26, Math.max(15, g * s * 0.42 / u)) * u;
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (let j = Math.floor(gy0 / g); j <= Math.ceil(gy1 / g); j++) {
    for (let i = Math.floor(gx0 / g); i <= Math.ceil(gx1 / g); i++) {
      const cx = (i + 0.5) * g, cy = (j + 0.5) * g;
      const dir = sampleFrame(f, cx, cy);
      if (!Number.isFinite(dir)) continue;
      const [lon, lat] = gridLonLat(cx, cy);
      const conv = (lon + 2.5) * Math.sin(lat * DEG);
      const b = ((dir + 180 - conv) % 360) * DEG;           // towards, clockwise from map-up
      const dx = Math.sin(b) * len / 2, dy = -Math.cos(b) * len / 2;
      const x = X(cx), y = Y(cy) + (under?.drop || 0), r = len / 2;
      if (taken.some((b) => x - r < b[2] && x + r > b[0] && y - 6 * u < b[3] && y + 6 * u > b[1])) continue;   // (a phone's names, key and buttons stay clear)
      const head = () => {
        ctx.beginPath();
        ctx.moveTo(x - dx, y - dy); ctx.lineTo(x + dx, y + dy);
        const hb = 0.5, hl = len * 0.38;
        ctx.moveTo(x + dx, y + dy); ctx.lineTo(x + dx - hl * Math.sin(b - hb), y + dy + hl * Math.cos(b - hb));
        ctx.moveTo(x + dx, y + dy); ctx.lineTo(x + dx - hl * Math.sin(b + hb), y + dy + hl * Math.cos(b + hb));
      };
      head(); ctx.lineWidth = 4.2 * u; ctx.strokeStyle = st.halo; ctx.stroke();
      head(); ctx.lineWidth = 1.9 * u; ctx.strokeStyle = st.text; ctx.stroke();
    }
  }
  ctx.restore();
}

/* ── weather symbols. Codes are shared with the server (mdata/derived.py WX_NAMES). ── */
export const WX_NAMES = ['Clear', 'Partly cloudy', 'Cloudy', 'Overcast', 'Fog', 'Drizzle', 'Light rain', 'Rain', 'Heavy rain',
  'Sleet', 'Light snow', 'Snow', 'Heavy snow', 'Thunderstorm', 'Hail'];
function sunElev(lon, lat, utcMs) {
  const { dec, subLon } = sunAt(utcMs);
  const H = (lon - subLon) * DEG, la = lat * DEG;
  return Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(H)) / DEG;
}
function cloudShape(ctx, x, y, r) {
  ctx.beginPath();
  ctx.arc(x - r * 0.45, y + r * 0.1, r * 0.42, Math.PI * 0.5, Math.PI * 1.5);
  ctx.arc(x - r * 0.05, y - r * 0.2, r * 0.52, Math.PI * 1.05, Math.PI * 1.85);
  ctx.arc(x + r * 0.5, y + r * 0.08, r * 0.44, Math.PI * 1.4, Math.PI * 0.5);
  ctx.closePath();
}
function drawWxIcon(ctx, code, x, y, r, night, u) {
  const sunC = '#ffc93c', moonC = '#e8eefc', cloudC = code >= 5 || code === 3 ? '#c9d2de' : '#f4f7fb';
  const dark = code >= 7 || code === 13;
  ctx.save();
  ctx.lineCap = 'round';
  const orb = (ox, oy, rr) => {
    if (night) {                                     // a crescent: the disc, less a second disc
      ctx.save();
      ctx.beginPath(); ctx.arc(ox, oy, rr, 0, Math.PI * 2); ctx.clip();
      ctx.beginPath(); ctx.rect(ox - 2 * rr, oy - 2 * rr, 4 * rr, 4 * rr);
      ctx.arc(ox + rr * 0.45, oy - rr * 0.3, rr * 0.82, 0, Math.PI * 2, true);
      ctx.fillStyle = moonC; ctx.fill();
      ctx.restore();
    } else {
      ctx.strokeStyle = sunC; ctx.lineWidth = 1.6 * u;
      for (let k = 0; k < 8; k++) {
        const t = (k * Math.PI) / 4;
        ctx.beginPath(); ctx.moveTo(ox + Math.cos(t) * rr * 1.25, oy + Math.sin(t) * rr * 1.25); ctx.lineTo(ox + Math.cos(t) * rr * 1.6, oy + Math.sin(t) * rr * 1.6); ctx.stroke();
      }
      ctx.beginPath(); ctx.arc(ox, oy, rr, 0, Math.PI * 2); ctx.fillStyle = sunC; ctx.fill();
    }
  };
  const cloud = (cx, cy, rr, col) => {
    cloudShape(ctx, cx, cy, rr);
    ctx.fillStyle = col; ctx.fill();
    ctx.lineWidth = 1.1 * u; ctx.strokeStyle = 'rgba(20,30,45,0.35)'; ctx.stroke();
  };
  if (code === 0) orb(x, y, r * 0.55);
  else if (code === 1) { orb(x - r * 0.3, y - r * 0.3, r * 0.42); cloud(x + r * 0.12, y + r * 0.18, r * 0.78, '#f4f7fb'); }
  else if (code === 4) {
    ctx.strokeStyle = '#dfe6ee'; ctx.lineWidth = 2.2 * u;
    for (let k = -1; k <= 1; k++) { ctx.beginPath(); ctx.moveTo(x - r * 0.75 + (k === 0 ? r * 0.15 : 0), y + k * r * 0.38); ctx.lineTo(x + r * 0.75, y + k * r * 0.38); ctx.stroke(); }
  } else {
    cloud(x, y - r * 0.18, r * 0.95, dark ? '#9aa6b6' : cloudC);
    const by = y + r * 0.55;
    const drops = (n, col, len) => {
      ctx.strokeStyle = col; ctx.lineWidth = 1.9 * u;
      for (let k = 0; k < n; k++) { const dx = (k - (n - 1) / 2) * r * 0.42; ctx.beginPath(); ctx.moveTo(x + dx, by); ctx.lineTo(x + dx - r * 0.12, by + len); ctx.stroke(); }
    };
    const flakes = (n) => {
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.4 * u;
      for (let k = 0; k < n; k++) {
        const fx = x + (k - (n - 1) / 2) * r * 0.48, fy = by + r * 0.22, fr = r * 0.17;
        for (let a = 0; a < 3; a++) { const t = (a * Math.PI) / 3; ctx.beginPath(); ctx.moveTo(fx - Math.cos(t) * fr, fy - Math.sin(t) * fr); ctx.lineTo(fx + Math.cos(t) * fr, fy + Math.sin(t) * fr); ctx.stroke(); }
      }
    };
    if (code === 5) drops(3, '#9fd3ff', r * 0.18);
    else if (code === 6) drops(2, '#5fb4ff', r * 0.32);
    else if (code === 7) drops(3, '#3d9bff', r * 0.38);
    else if (code === 8) drops(4, '#2f7bff', r * 0.46);
    else if (code === 9) { drops(1, '#5fb4ff', r * 0.32); ctx.save(); ctx.translate(r * 0.3, 0); flakes(1); ctx.restore(); }
    else if (code === 10) flakes(2);
    else if (code === 11) flakes(3);
    else if (code === 12) flakes(4);
    else if (code === 13 || code === 14) {
      ctx.beginPath();
      ctx.moveTo(x + r * 0.08, by - r * 0.08); ctx.lineTo(x - r * 0.22, by + r * 0.34); ctx.lineTo(x + r * 0.02, by + r * 0.34); ctx.lineTo(x - r * 0.14, by + r * 0.66);
      ctx.lineTo(x + r * 0.3, by + r * 0.2); ctx.lineTo(x + r * 0.05, by + r * 0.2); ctx.lineTo(x + r * 0.22, by - r * 0.08); ctx.closePath();
      ctx.fillStyle = '#ffd23f'; ctx.fill(); ctx.lineWidth = 1 * u; ctx.strokeStyle = 'rgba(60,40,0,0.7)'; ctx.stroke();
      if (code === 14) { ctx.fillStyle = '#ffffff'; for (const dx of [-0.42, 0.5]) { ctx.beginPath(); ctx.arc(x + dx * r, by + r * 0.3, r * 0.1, 0, Math.PI * 2); ctx.fill(); } }
    }
  }
  ctx.restore();
}

/* where the field peaks inside a grid box: the highest value, and among equal highs the
   cell nearest their middle (so a flat-topped maximum gets its star in the middle of it) */
const maxCache = new WeakMap();
function frameMax(frame, gx0, gy0, gx1, gy1) {
  const K = frame.nx ? frame.k || 8 : 1, W = frame.nx || NX, Hh = frame.ny || NY;
  const x0 = Math.max(0, Math.floor(gx0 / K)), x1 = Math.min(W - 1, Math.ceil(gx1 / K) - 1);
  const y0 = Math.max(0, Math.floor(gy0 / K)), y1 = Math.min(Hh - 1, Math.ceil(gy1 / K) - 1);
  if (x1 <= x0 || y1 <= y0) return null;
  const k = `${x0},${y0},${x1},${y1}`;
  const c = maxCache.get(frame);
  if (c && c.k === k) return c.m;
  const q = frame.q;
  /* radar: a lone hot cell (the composite has some, 100+ mm/h with nothing around them) is not
     the heaviest rain; a peak needs at least three of its eight neighbours at half its level */
  const radar = frame.live === 'radar';
  const real = (x, y, v) => {
    if (!radar || x < 1 || y < 1 || x >= W - 1 || y >= Hh - 1) return true;
    let k = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const w = q[(y + dy) * W + x + dx];
      if ((dx || dy) && w !== 255 && w >= v * 0.7) k++;          // encoded sqrt: 0.7 ~ half the rate
    }
    return k >= 3;
  };
  let best = -1, n = 0, sx = 0, sy = 0;
  for (let y = y0; y <= y1; y++) {
    const row = y * W;
    for (let x = x0; x <= x1; x++) {
      const v = q[row + x];
      if (v === 255 || v < best) continue;
      if (!real(x, y, v)) continue;
      if (v > best) { best = v; n = 0; sx = 0; sy = 0; }
      n++; sx += x; sy += y;
    }
  }
  let m = null;
  if (best > 0) {
    const mx = sx / n, my = sy / n;
    let bd = Infinity, bx = 0, by = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (q[y * W + x] !== best) continue;
        const d = (x - mx) ** 2 + (y - my) ** 2;
        if (d < bd) { bd = d; bx = x; by = y; }
      }
    }
    m = { gx: (bx + 0.5) * K, gy: (by + 0.5) * K, v: frame.table[best] };
  }
  maxCache.set(frame, { k, m });
  return m;
}

function drawStar(ctx, x, y, u, st, label, R) {
  const r = 17 * u, ri = r * 0.45;
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? ri : r;
    i ? ctx.lineTo(x + rr * Math.cos(a), y + rr * Math.sin(a)) : ctx.moveTo(x + rr * Math.cos(a), y + rr * Math.sin(a));
  }
  ctx.closePath();
  ctx.shadowColor = 'rgba(255,200,40,0.85)';
  ctx.shadowBlur = 16 * u;
  const g = ctx.createRadialGradient(x, y - r * 0.3, 0, x, y, r);
  g.addColorStop(0, '#fff6c9');
  g.addColorStop(0.55, '#ffd23f');
  g.addColorStop(1, '#f5a300');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.lineWidth = 2.2 * u;
  ctx.strokeStyle = 'rgba(40,24,0,0.85)';
  ctx.stroke();
  ctx.restore();
  // the value on a STRATA tag beside the star (white plate, ink, a fine edge; flips left near the right edge)
  const th = themeOf(st);
  ctx.font = `680 ${17 * u}px ${DISPLAY}`;
  const tw = ctx.measureText(label).width;
  const w = tw + 24 * u, h = 32 * u;
  const right = x + r + 8 * u + w < R.x + R.w - 10 * u;
  const bx = right ? x + r + 8 * u : x - r - 8 * u - w, by = y - h / 2;
  ctx.save();
  ctx.shadowColor = th.shadow; ctx.shadowBlur = 12 * u; ctx.shadowOffsetY = 3 * u;
  roundRect(ctx, bx, by, w, h, h / 2); ctx.fillStyle = th.plate; ctx.fill();
  ctx.restore();
  ctx.lineWidth = Math.max(1, 1.1 * u); ctx.strokeStyle = th.stroke; roundRect(ctx, bx, by, w, h, h / 2); ctx.stroke();
  ctx.fillStyle = th.ink;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(label, bx + 12 * u, by + h / 2 + 1 * u);
  ctx.textBaseline = 'alphabetic';
}

function haloText(ctx, t, x, y, st, w) {
  ctx.lineWidth = w;
  ctx.strokeStyle = st.halo;
  ctx.strokeText(t, x, y);
  ctx.fillStyle = st.text;
  ctx.fillText(t, x, y);
}

function drawContourLabels(ctx, contours, X, Y, R, u, st, keep) {
  ctx.font = `700 ${15 * u}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const placed = [];
  for (const c of contours) {
    for (const ring of c.rings) {
      if (ring.length < 30) continue;
      for (let i = 10; i < ring.length; i += 140) {
        const x = X(ring[i][0]), y = Y(ring[i][1]);
        if (x < R.x + 40 * u || y < R.y + 170 * u || x > R.x + R.w - 40 * u || y > R.y + R.h - 140 * u) continue;
        if (keep && x > keep[0] - 24 * u && x < keep[2] + 24 * u && y > keep[1] - 10 * u && y < keep[3] + 10 * u) continue;
        if (placed.some(([px, py]) => Math.hypot(px - x, py - y) < 110 * u)) continue;
        placed.push([x, y]);
        haloText(ctx, (Number.isInteger(c.value) ? String(c.value) : c.value.toFixed(0)) + (c.pct ? '%' : ''), x, y, st, 4 * u);
      }
    }
  }
}

/* place labels; with `wx` (a weather-type frame and its time) each place gets its symbol
   above the name, the sun or the moon by the real sun at that place */
/* ── place names and weather symbols, as the STRATA graphics show them (15 Nov 2026): a dot in a
   white halo, the name in ink on a soft halo (the biggest places a little larger), and the website's
   own weather icons (public/icons/wx, the Location page's set) on a deep-navy badge above the place,
   which keeps the white clouds visible on the light map ── */
const WX_ICONS = ['clear', 'partly', 'cloudy', 'overcast', 'fog', 'drizzle', 'lightRain', 'rain', 'heavyRain', 'sleet', 'snow', 'snow', 'heavySnow', 'thunder', 'hail'];
const wxImgs = {};
let wxLoaded = null;
/** The page's redraw, called when a weather icon has arrived. */
export function onWxIcons(cb) { wxLoaded = cb; }
function wxImage(name) {
  if (typeof Image === 'undefined') return null;
  let im = wxImgs[name];
  if (!im) {
    im = wxImgs[name] = new Image();
    im.onload = () => wxLoaded?.();
    im.src = `/icons/wx/${name}.svg`;
  }
  return im.complete && im.naturalWidth ? im : null;
}
function wxBadge(ctx, code, cx, cy, r, night, u) {
  const im = wxImage(`${WX_ICONS[code] || 'cloudy'}${night ? '-night' : ''}`);
  ctx.save();
  const g = ctx.createLinearGradient(cx, cy - r, cx, cy + r);
  g.addColorStop(0, '#24467A');
  g.addColorStop(1, '#0F2342');
  ctx.shadowColor = 'rgba(11,26,49,0.3)'; ctx.shadowBlur = r * 0.32; ctx.shadowOffsetY = r * 0.1;
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = 'rgba(255,255,255,0.2)'; ctx.lineWidth = Math.max(1, r * 0.06); ctx.stroke();
  ctx.restore();
  if (im) { const s = r * 1.72; ctx.drawImage(im, cx - s / 2, cy - s / 2 + r * 0.04, s, s); }
  else drawWxIcon(ctx, code, cx, cy, r * 0.82, night, u);
}

/* a value beside a place's name, short enough to read in passing: "8°", "62%", "34", "1.2" (the key says the unit) */
function placeValue(v, unit) {
  if (!Number.isFinite(v)) return '';
  if (unit === '°C' || unit === '°') return `${Math.round(v) === 0 ? 0 : Math.round(v)}°`;
  if (unit === '%') return `${Math.round(v)}%`;
  const a = Math.abs(v);
  return a >= 10 ? String(Math.round(v)) : a >= 1 ? v.toFixed(1).replace(/\.0$/, '') : a >= 0.05 ? v.toFixed(1) : '';
}
/* `dry`: nothing is drawn, only the boxes the names will take are given back */
function drawCities(ctx, cities, X, Y, R, cellPx, u, st, top, footer, wx, vals, keep = [], dry = false) {
  /* by map scale (cellPx is screen px per 2 km on either grid), then the bigger places first
     and no label over another: the wide map has far more places than fit when zoomed out */
  const th = themeOf(st);
  const pxKm = cellPx / 2;
  /* ranks 1-3: the hand-picked cities; 4-9: the towns, villages and suburbs of Great Britain and
     Ireland by size (lib/modelPlaces), each zoom step letting in the next */
  const maxRank = pxKm > 18 ? 9 : pxKm > 12 ? 8 : pxKm > 8 ? 7 : pxKm > 5.5 ? 6 : pxKm > 3.8 ? 5 : pxKm > 2.6 ? 4
    : pxKm > 1.6 ? 3 : pxKm > 0.75 ? 2 : 1;
  const placed = [...keep];                                 // (no name under the source and the site's mark, or a phone's buttons)
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  for (const c of byRank(cities)) {
    if (c.rank > maxRank) break;
    const x = X(c.x), y = Y(c.y), big = c.rank === 1, minor = c.rank >= 4;
    if (x < R.x || x > R.x + R.w || y < R.y || y > R.y + R.h) continue;
    ctx.font = big ? `650 ${20 * u}px ${FONT}` : minor ? `${c.rank >= 7 ? 550 : 600} ${(c.rank >= 7 ? 15.5 : 17) * u}px ${FONT}` : `600 ${18.5 * u}px ${FONT}`;
    /* the layer's value here, after the name (3 Dec 2026): what the colours say, as a number */
    let val = '';
    if (vals?.frame && c.rank <= 6) {
      const v = sampleFrame(vals.frame, c.x, c.y);
      if (Number.isFinite(v) && (vals.floor == null || v >= vals.floor)) val = isLevelled(vals.varKey) ? gridLabel(v, vals.varKey) : placeValue(v, vals.unit);
    }
    const nameW = ctx.measureText(c.name).width;
    const tw = nameW + (val ? 7 * u + ctx.measureText(val).width * 1.12 : 0);
    if (x < R.x + 12 * u || y < top + (wx?.frame ? 52 : 16) * u || x + 14 * u + tw > R.x + R.w - 12 * u || y > R.y + R.h - footer) continue;
    const box = [x - 8 * u, y - (wx?.frame ? 50 : 14) * u, x + 16 * u + tw, y + 14 * u];
    if (placed.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
    placed.push(box);
    if (dry) continue;
    const code = wx?.frame ? sampleFrame(wx.frame, c.x, c.y) : NaN;
    if (Number.isFinite(code) && code >= 0 && code < WX_NAMES.length) {
      const [lon, lat] = gridLonLat(c.x, c.y);
      wxBadge(ctx, Math.round(code), x + 2 * u, y - 30 * u, 17 * u, sunElev(lon, lat, wx.utcMs) < -0.833, u);
    }
    const dot = c.rank >= 7 ? 0.75 : 1;
    ctx.beginPath(); ctx.arc(x, y, 5.6 * u * dot, 0, Math.PI * 2); ctx.fillStyle = th.halo; ctx.fill();
    ctx.beginPath(); ctx.arc(x, y, 3.3 * u * dot, 0, Math.PI * 2); ctx.fillStyle = th.ink; ctx.fill();
    inkText(ctx, c.name, x + 11 * u * dot, y + 0.5 * u, c.rank >= 7 ? th.sub : th.ink, th.halo, 4.6 * u);
    if (val) {
      const fnt = ctx.font;
      ctx.font = fnt.replace(/^\d+/, '800');
      inkText(ctx, val, x + 11 * u * dot + nameW + 7 * u, y + 0.5 * u, th.ink, th.halo, 4.6 * u);
      ctx.font = fnt;
    }
  }
  ctx.textBaseline = 'alphabetic';
  return placed.slice(keep.length);
}
/* the places in the order they are offered a spot: by rank, then the bigger first (sorted once a list) */
const rankedCache = new WeakMap();
function byRank(cities) {
  let r = rankedCache.get(cities);
  if (!r) { r = [...cities].sort((a, b) => a.rank - b.rank || (b.pop || 0) - (a.pop || 0)); rankedCache.set(cities, r); }
  return r;
}

/* frosted glass inside a canvas: the scene under the panel, blurred, then a tint, a top
   highlight and a hairline edge (Safari without canvas filters gets a stronger tint) */
const FILTER_OK = typeof document !== 'undefined' && 'filter' in (document.createElement('canvas').getContext('2d') || {});
let glassCheap = false;                                  // drawScene: the map is being dragged or zoomed
function glassPanel(ctx, x, y, w, h, r, u, theme) {
  const light = theme === 'light';
  const blur = FILTER_OK && !glassCheap;
  ctx.save();
  roundRect(ctx, x, y, w, h, r);
  ctx.clip();
  if (blur) {
    ctx.filter = `blur(${Math.round(18 * u)}px) saturate(160%)`;
    ctx.drawImage(ctx.canvas, x, y, w, h, x, y, w, h);
    ctx.filter = 'none';
  }
  ctx.fillStyle = light ? `rgba(255,255,255,${blur ? 0.5 : 0.78})` : `rgba(14,20,32,${blur ? 0.42 : 0.72})`;
  ctx.fillRect(x, y, w, h);
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, light ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.16)');
  g.addColorStop(0.45, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
  ctx.save();
  roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, r);
  const e = ctx.createLinearGradient(0, y, 0, y + h);
  e.addColorStop(0, light ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.42)');
  e.addColorStop(1, light ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.08)');
  ctx.strokeStyle = e;
  ctx.lineWidth = Math.max(1, 1.2 * u);
  ctx.stroke();
  ctx.restore();
}

/* ── the graphic's furniture, in the STRATA look of the motion graphics (15 Nov 2026) ─────────────
   As mwuk-graphics src/strata/ui.ts: words live in the sky, the data on the land.
     • only a trace of light (or, on the dark maps, dark) air behind the words at the top, each with a thin outline: no panel
     • one brand line: the logo, MyWeather and UK in the accent
     • the clock line, a little larger than the brand: the short date in the accent ("Thu 4 Dec"),
       the time on the 24-hour clock in ink
     • under it, smaller, the layer (and its unit), and one quiet line under that
     • the keys low on the left, straight on the map: a clear stepped bar in a thin casing, a tick and a number where
       each colour begins, the unit at its end (22 Dec 2026, at the user's request: "make the keys better and dial down
       on the white fading on the top and bottom"). The first key is headed by the model, its run and the lead time ("UKV 15Z  +14") as plain words:
       the layer is named at the top, so the key need not say it again
     • low on the right: where the data is from, and under it "VIA myweatheruk.com"
   (3 Dec 2026, at the user's request: the layer used to be the headline, the run a capsule top right.)
   In a two-window graphic each window is told which of the brand and the clock it carries
   (C.brand, C.time); both have their own headline, badge and key. */
const STRATA = {
  light: { ink: '#0B1A31', sub: 'rgba(11,26,49,0.84)', muted: 'rgba(11,26,49,0.64)', faint: 'rgba(11,26,49,0.4)', air: '236,242,249', halo: 'rgba(255,255,255,0.92)',
    plate: '#ffffff', stroke: 'rgba(11,26,49,0.14)', clearing: 'rgba(246,249,253,0.2)', casing: 'rgba(255,255,255,0.96)', shadow: 'rgba(11,26,49,0.22)', accent: ACCENT,
    ring: 'rgba(11,26,49,0.36)' },
  dark: { ink: '#F5F8FC', sub: 'rgba(236,242,250,0.86)', muted: 'rgba(228,236,247,0.74)', faint: 'rgba(228,236,247,0.46)', air: '6,10,20', halo: 'rgba(0,0,0,0.62)',
    plate: 'rgba(10,16,28,0.84)', stroke: 'rgba(255,255,255,0.2)', clearing: 'rgba(6,10,20,0.22)', casing: 'rgba(0,0,0,0.55)', shadow: 'rgba(0,0,0,0.4)', accent: '#56C8FF',
    ring: 'rgba(255,255,255,0.45)' },
};
const themeOf = (st) => STRATA[st.glass === 'light' ? 'light' : 'dark'];
const spacing = (ctx, px) => { if ('letterSpacing' in ctx) ctx.letterSpacing = `${px}px`; };

/* text with a soft halo, so small type reads over any weather */
function inkText(ctx, t, x, y, fill, halo, hw) {
  if (halo && hw > 0) { ctx.lineJoin = 'round'; ctx.lineWidth = hw; ctx.strokeStyle = halo; ctx.strokeText(t, x, y); }
  ctx.fillStyle = fill;
  ctx.fillText(t, x, y);
}
/* a feathered clearing behind small type on the map: blurred light (or dark) air, no edge */
function clearing(ctx, x, y, w, h, u, th) {
  if (KEY_FADE) return;
  ctx.save();
  if (FILTER_OK && !glassCheap) ctx.filter = `blur(${(14 * u).toFixed(1)}px)`;
  ctx.fillStyle = th.clearing;
  roundRect(ctx, x, y, w, h, 18 * u);
  ctx.fill();
  ctx.restore();
}

/* where each line of the words at the top sits (baselines), and where they end */
function headLayout(R, u, C) {
  const M = 40 * u;
  const brand = C.brand !== false, clock = C.time !== false;
  if (C.head === false) return { M, brandBase: null, clockBase: null, headBase: null, subBase: null, bottom: R.y + (C.inset?.top || 0) };
  let y = R.y + M + (C.inset?.top || 0);
  const brandBase = brand ? (y += 26 * u) : null;
  const clockBase = clock ? (y += (brand ? 46 : 28) * u) : null;
  const headBase = (y += (brand || clock ? 33 : 22) * u);
  const subBase = C.sub ? (y += 25 * u) : null;
  return { M, brandBase, clockBase, headBase, subBase, bottom: y + 14 * u };
}
/** Where the words at the top of a graphic end: places and the star keep below it. */
export function chromeTop(R, u, C) { return C ? headLayout(R, u, C).bottom : R.y; }

/* a row of the families' key, and of a key of named classes */
const FAM_ROW = 24, CAT_ROW = 28;
/* one key's height (the families' key is a row per kind) */
function keyHeight(K, u) {
  const sc = K.scale || {};
  if (sc.families) return 32 * u + familyGroups(sc).reduce((n, g) => n + g.fams.length * FAM_ROW * u + 27 * u, 0);
  if (isCatKey(sc)) return 26 * u + catRows(sc, u).length * CAT_ROW * u;
  return (sc.keySteps || sc.ticks || []).length > 1 ? 74 * u : 30 * u;
}

/* a key of named classes (the snow conditions index, MWUK FROST's snow risk, the weather type): a swatch
   and its name for every class, in rows that wrap, so every name shows (on one shared bar each class had
   66 units, and most of the names were dropped to stop them overlapping) */
const keyW = () => (GRAPHIC ? 430 : 620);
const isCatKey = (sc) => !!(sc.discrete && sc.keyLabel && (sc.keySteps || sc.ticks || []).length > 1);
let measureCtx = null;
function catRows(sc, u) {
  measureCtx ||= document.createElement('canvas').getContext('2d');
  measureCtx.font = `650 ${18 * u}px ${FONT}`;
  const sw = 22 * u, gap = 8 * u, pad = 20 * u, maxW = keyW() * u;
  const rows = [[]];
  let at = 0;
  for (const v of sc.keySteps || sc.ticks) {
    const txt = String(sc.keyLabel(v) || '');
    if (!txt) continue;
    const w = sw + gap + measureCtx.measureText(txt).width;
    if (at > 0 && at + w > maxW) { rows.push([]); at = 0; }
    rows[rows.length - 1].push({ v, txt, x: at, w });
    at += w + pad;
  }
  return rows;
}
function drawCatKey(ctx, R, u, K, foot, M, th) {
  const sc = K.scale, rows = catRows(sc, u), kh = keyHeight(K, u);
  const sw = 22 * u, sh = 15 * u, gap = 8 * u, rowH = CAT_ROW * u;
  ctx.font = `720 ${20 * u}px ${FONT}`;
  const headW = ctx.measureText(`${K.keyTitle || K.variable || ''}  ${K.unit || ''}`).width;
  const rowsW = Math.max(0, ...rows.map((r) => (r.length ? r[r.length - 1].x + r[r.length - 1].w : 0)));
  const w = Math.min(Math.min(R.w - 2 * M, keyW() * u), Math.max(rowsW, headW));
  const x = R.x + M, top = foot - kh, tb = top + 16 * u;
  clearing(ctx, x - 10 * u, top - 6 * u, w + 20 * u, kh + 12 * u, u, th);
  keyHead(ctx, K, x, tb, w, u, th);
  ctx.font = `650 ${18 * u}px ${FONT}`;
  rows.forEach((row, ri) => {
    const cy = tb + 24 * u + ri * rowH;
    for (const it of row) {
      const c = colourAt({ ...sc, floor: null }, it.v) || [120, 130, 140, 255], sx = x + it.x;
      casing(ctx, sx, cy - sh / 2, sw, sh, 3 * u, u, th);
      roundRect(ctx, sx, cy - sh / 2, sw, sh, 3 * u); ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`; ctx.fill();
      inkText(ctx, it.txt, sx + sw + gap, cy + 6.3 * u, th.ink, th.halo, 4 * u);
    }
  });
  return { h: kh, right: x + w };
}
/** How much of the foot of a graphic the keys take. */
export function chromeFoot(u, C) {
  if (!C) return 0;
  const uk = u * KEY_SCALE;                                 // the keys' own unit (bigger on phones)
  const inset = C.inset?.bottom || 0;                       // the app's floating bar below them
  if (C.warnList) return 160 * uk + inset;
  return 40 * u + inset + [C, ...(C.extras || [])].reduce((n, K) => n + keyHeight(K, uk) + 16 * uk, 0);
}

/* text cut to a width, with an ellipsis */
function fitText(ctx, t, w) {
  if (ctx.measureText(t).width <= w) return t;
  let n = t.length;
  while (n > 1 && ctx.measureText(`${t.slice(0, n).trimEnd()}…`).width > w) n--;
  return `${t.slice(0, n).trimEnd()}…`;
}

/* "myweatheruk.com" in the site's own round lettering (3 Dec 2026, the user: "have the myweatheruk.com text
   in a custom, round text"). Not a font: every letter is drawn here as one line of even weight with round ends,
   from circles, arches and straight stems on the same grid (the x-height is 1, the baseline 0), so it is the
   same on every device and in every export, and belongs to nobody else. "uk" takes the accent, as in the logo. */
const SITE = 'myweatheruk.com', MARK_W = 0.21, MARK_GAP = 0.34, PI = Math.PI;
const MARK = {
  m: [1.32, (c) => { c.moveTo(0, -1); c.lineTo(0, 0); c.moveTo(0, -0.67); c.arc(0.33, -0.67, 0.33, PI, 2 * PI); c.lineTo(0.66, 0); c.moveTo(0.66, -0.67); c.arc(0.99, -0.67, 0.33, PI, 2 * PI); c.lineTo(1.32, 0); }],
  y: [0.9, (c) => { c.moveTo(0, -1); c.lineTo(0, -0.45); c.arc(0.45, -0.45, 0.45, PI, 0, true); c.moveTo(0.9, -1); c.lineTo(0.9, 0.1); c.arc(0.5, 0.1, 0.4, 0, 0.78 * PI); }],
  w: [1.32, (c) => { c.moveTo(0, -1); c.lineTo(0, -0.33); c.arc(0.33, -0.33, 0.33, PI, 0, true); c.lineTo(0.66, -1); c.moveTo(0.66, -0.33); c.arc(0.99, -0.33, 0.33, PI, 0, true); c.lineTo(1.32, -1); }],
  e: [1, (c) => { c.moveTo(0.02, -0.5); c.lineTo(1, -0.5); c.arc(0.5, -0.5, 0.5, 0, 0.27 * PI, true); }],
  a: [1, (c) => { c.arc(0.5, -0.5, 0.5, 0, 2 * PI); c.moveTo(1, -1); c.lineTo(1, 0); }],
  t: [0.8, (c) => { c.moveTo(0.3, -1.36); c.lineTo(0.3, -0.3); c.arc(0.6, -0.3, 0.3, PI, 0.32 * PI, true); c.moveTo(0, -1); c.lineTo(0.7, -1); }],
  h: [0.9, (c) => { c.moveTo(0, -1.45); c.lineTo(0, 0); c.moveTo(0, -0.55); c.arc(0.45, -0.55, 0.45, PI, 2 * PI); c.lineTo(0.9, 0); }],
  r: [0.7, (c) => { c.moveTo(0, -1); c.lineTo(0, 0); c.moveTo(0, -0.55); c.arc(0.45, -0.55, 0.45, PI, 1.7 * PI); }],
  u: [0.9, (c) => { c.moveTo(0, -1); c.lineTo(0, -0.45); c.arc(0.45, -0.45, 0.45, PI, 0, true); c.moveTo(0.9, -1); c.lineTo(0.9, 0); }],
  k: [0.76, (c) => { c.moveTo(0, -1.45); c.lineTo(0, 0); c.moveTo(0.7, -1); c.lineTo(0, -0.4); c.moveTo(0.27, -0.63); c.lineTo(0.76, 0); }],
  c: [0.9, (c) => { c.arc(0.5, -0.5, 0.5, -0.27 * PI, 0.27 * PI, true); }],
  o: [1, (c) => { c.arc(0.5, -0.5, 0.5, 0, 2 * PI); }],
  '.': [0.22, null],
};
const siteMarkWidth = (X) => X * ([...SITE].reduce((n, ch) => n + MARK[ch][0], 0) + MARK_GAP * (SITE.length - 1));
function drawSiteMark(ctx, x, base, X, th, haloW) {
  const pass = (colourOf, lw) => {
    let at = 0;
    [...SITE].forEach((ch, i) => {
      ctx.save();
      ctx.translate(x + at * X, base);
      ctx.scale(X, X);
      ctx.beginPath();
      ctx.lineWidth = lw; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      if (MARK[ch][1]) { MARK[ch][1](ctx); ctx.strokeStyle = colourOf(i); ctx.stroke(); }
      else { ctx.arc(0.11, -0.03, lw * 0.7, 0, 2 * PI); ctx.fillStyle = colourOf(i); ctx.fill(); }   // the dot
      ctx.restore();
      at += MARK[ch][0] + MARK_GAP;
    });
  };
  if (th.halo && haloW > 0) pass(() => th.halo, MARK_W + haloW / X);
  pass((i) => (i === 9 || i === 10 ? th.accent : th.ink), MARK_W);
}

/* the model, its run and the lead time as plain words for the head of the first key ("UKV 15Z",
   "+14"; a live layer: "MET OFFICE RADAR", "LIVE"), when the words at the top are drawn */
function runTitleOf(C) {
  if (C.head === false || !C.badge) return null;
  const a = String(C.badge[0] || '').trim(), b = String(C.badge[1] || '').trim().replace(/^T\+/, '+');
  return a || b ? [a, b, String(C.badge[2] || '').trim()] : null;
}
/* a key's title row: the run's two parts in ink and the accent, or one title in ink; the unit over the end of the
   colours (`w` along), or after the title when there is no room there */
function keyHead(ctx, K, x, y, w, u, th) {
  const title = K.keyTitle || K.variable || '', big = `720 ${20 * u}px ${FONT}`, small = `650 ${16.5 * u}px ${FONT}`;
  ctx.font = small;
  const uw = K.unit ? ctx.measureText(K.unit).width : 0;
  ctx.font = big;
  const shown = fitText(ctx, title, Math.max(60 * u, w - (uw ? uw + 12 * u : 0))), [a, b, c] = K.runTitle && shown === K.keyTitle ? K.runTitle : [shown, ''];
  if (a) inkText(ctx, a, x, y, th.ink, th.halo, 4.5 * u);
  if (b) inkText(ctx, b, x + (a ? ctx.measureText(`${a}  `).width : 0), y, th.accent, th.halo, 4.5 * u);
  let tw = ctx.measureText(shown).width;
  if (c) {                                                 // what its first hours begin from, where there is room before the unit
    ctx.font = small;
    const cw = ctx.measureText(c).width;
    if (tw + 12 * u + cw + (uw ? uw + 14 * u : 0) <= w) { inkText(ctx, c, x + tw + 12 * u, y, th.sub, th.halo, 4 * u); tw += 12 * u + cw; }
  }
  if (uw) { ctx.font = small; inkText(ctx, K.unit, Math.max(x + tw + 9 * u, x + w - uw), y, th.sub, th.halo, 4 * u); }
}
/* the casing of a band of colours: a thin light (or dark) edge, and a fine line round that, so the palest and the
   deepest colours both end somewhere on any map */
function casing(ctx, x, y, w, h, r, u, th) {
  roundRect(ctx, x - 3 * u, y - 3 * u, w + 6 * u, h + 6 * u, r + 3 * u); ctx.fillStyle = th.stroke; ctx.fill();
  roundRect(ctx, x - 2 * u, y - 2 * u, w + 4 * u, h + 4 * u, r + 2 * u); ctx.fillStyle = th.casing; ctx.fill();
}
/* the numbers under a band: a tick where the colour begins and the number under it, none over another.
   list = [[text, x]]; they stay between x0 and x1 */
function keyNumbers(ctx, list, y, x0, x1, u, th) {
  ctx.font = `680 ${18 * u}px ${FONT}`;
  let last = -Infinity;
  for (const [t, at] of list) {
    const w = ctx.measureText(t).width, cx = Math.max(x0, Math.min(x1 - w, at - w / 2));
    if (cx < last + 7 * u) continue;
    last = cx + w;
    const tx = Math.max(x0 + u, Math.min(x1 - u, at));
    ctx.fillStyle = th.halo; ctx.fillRect(tx - 2 * u, y + 3 * u, 4 * u, 6 * u);
    ctx.fillStyle = th.sub; ctx.fillRect(tx - u, y + 2 * u, 2 * u, 6 * u);
    inkText(ctx, t, cx, y + 25 * u, th.ink, th.halo, 4 * u);
  }
}

function drawChrome(ctx, R, u, C, st) {
  const th = themeOf(st), H = headLayout(R, u, C), M = H.M, W = R.w - 2 * M;
  ctx.save();
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  spacing(ctx, 0);

  // ── the air behind the words ──
  if (C.head !== false) {
    const airTo = H.bottom + 20 * u;
    const g = ctx.createLinearGradient(0, R.y, 0, airTo);
    g.addColorStop(0, `rgba(${th.air},0.3)`);
    g.addColorStop(1, `rgba(${th.air},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(R.x, R.y, R.w, airTo - R.y);
  }

  // ── brand line: logo · MyWeather UK ──
  if (H.brandBase != null) {
    const ls = 36 * u, cy = H.brandBase - 10 * u;
    let x = R.x + M;
    if (C.logo) {
      ctx.save();
      ctx.beginPath(); ctx.arc(x + ls / 2, cy, ls / 2, 0, Math.PI * 2); ctx.clip();
      ctx.drawImage(C.logo, x, cy - ls / 2, ls, ls);
      ctx.restore();
      x += ls + 10 * u;
    }
    ctx.font = `760 ${29 * u}px ${DISPLAY}`;
    spacing(ctx, -0.012 * 29 * u);
    inkText(ctx, 'MyWeather', x, H.brandBase, th.ink, th.halo, 4 * u);
    x += ctx.measureText('MyWeather').width;
    inkText(ctx, 'UK', x, H.brandBase, th.accent, th.halo, 4 * u);
    spacing(ctx, 0);
  }
  const clockRoom = R.x + R.w - M;

  // ── clock: the day in the accent, the hour in ink ──
  if (H.clockBase != null && C.valid) {
    /* the short date, "Thu 4 Dec", then the time on the 24-hour clock */
    const day = `${timeFmt(C.valid, { weekday: 'short' })} ${timeFmt(C.valid, { day: 'numeric' })} ${timeFmt(C.valid, { month: 'short' }).slice(0, 3)}`;
    let x = R.x + M;
    ctx.save();
    ctx.beginPath(); ctx.rect(R.x, H.clockBase - 40 * u, clockRoom - R.x, 52 * u); ctx.clip();
    ctx.font = `700 ${32 * u}px ${DISPLAY}`;
    spacing(ctx, -0.012 * 32 * u);
    inkText(ctx, day, x, H.clockBase, th.accent, th.halo, 4 * u);
    x += ctx.measureText(day).width;
    if (!C.dayOnly) {
      x += 14 * u;
      ctx.font = `600 ${32 * u}px ${DISPLAY}`;
      const hm = timeFmt(C.valid, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      inkText(ctx, hm, x, H.clockBase, th.ink, th.halo, 4 * u);
      x += ctx.measureText(hm).width + 7 * u;
      spacing(ctx, 0);
      ctx.font = `620 ${16 * u}px ${FONT}`;
      inkText(ctx, ukZone(C.valid), x, H.clockBase, th.sub, th.halo, 3.5 * u);
    }
    spacing(ctx, 0);
    ctx.restore();
  }

  // ── the layer, smaller than the date, with its unit ──
  if (H.headBase != null) {
  const layer = `${C.variable || ''}${C.unit && !C.scale?.families && runTitleOf(C) ? ` (${C.unit})` : ''}`;
  ctx.font = `620 ${22 * u}px ${FONT}`;
  inkText(ctx, fitText(ctx, layer, W), R.x + M, H.headBase, th.sub, th.halo, 4 * u);
  if (C.sub && H.subBase != null) {
    ctx.font = `500 ${17 * u}px ${FONT}`;
    inkText(ctx, fitText(ctx, C.sub, W), R.x + M, H.subBase, th.sub, th.halo, 3.5 * u);
  }
  }

  // ── a word in the middle of a window with nothing to show yet, or nothing for this time ──
  if (C.notice) {
    ctx.font = `650 ${16 * u}px ${FONT}`;
    const w = Math.min(R.w - 2 * M, ctx.measureText(C.notice).width + 44 * u), h = 44 * u;
    const x = R.x + (R.w - w) / 2, y = R.y + (R.h - h) / 2;
    ctx.save();
    ctx.shadowColor = th.shadow; ctx.shadowBlur = 14 * u; ctx.shadowOffsetY = 3 * u;
    roundRect(ctx, x, y, w, h, h / 2); ctx.fillStyle = th.plate; ctx.fill();
    ctx.restore();
    ctx.lineWidth = Math.max(1, 1.1 * u); ctx.strokeStyle = th.stroke; roundRect(ctx, x, y, w, h, h / 2); ctx.stroke();
    ctx.fillStyle = th.ink;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, C.notice, w - 28 * u), x + w / 2, y + h / 2 + 1 * u);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  }

  // ── the keys (or a warnings window's list), low on the left; the source low on the right ──
  const footY = R.y + R.h - M - (C.inset?.bottom || 0);       // above the app's floating bar, if any
  if (KEY_FADE) {
    const uk = u * KEY_SCALE;                               // the keys' own unit (bigger on phones)
    /* one soft fade up from the foot behind all the keys, edge to edge, no box */
    const keysH = C.warnList ? 160 * uk : [C, ...(C.extras || [])].reduce((n, K) => n + keyHeight(K, uk) + 16 * uk, 0);
    const top = footY - keysH - 36 * u;
    const g2 = ctx.createLinearGradient(0, top, 0, R.y + R.h);
    g2.addColorStop(0, `rgba(${th.air},0)`);
    g2.addColorStop(1, `rgba(${th.air},0.24)`);
    ctx.fillStyle = g2;
    ctx.fillRect(R.x, top, R.w, R.y + R.h - top);
  }
  const marks = marksAt(ctx, R, u, C, drawKeys(ctx, R, u, lifted(C, marksBox(R, u, C, st)?.lift), M, th));
  if (marks) {
    const { source, via, base, right, sw, vw, viaW, X, k, lines, ks } = marks;
    if (lines) {                                            // a graphic's corner: short lines, one over the other, ending at its edge
      ctx.font = `600 ${14 * ks}px ${FONT}`;
      ctx.textAlign = 'right';
      lines.forEach((t, i) => inkText(ctx, t, right, base - (via ? MARK_UP * X + 11 * ks : 0) - (lines.length - 1 - i) * 18 * ks, th.muted, th.halo, 4 * ks));
      ctx.textAlign = 'left';
    } else if (source) {
      ctx.font = `600 ${14 * k}px ${FONT}`;
      inkText(ctx, fitText(ctx, source, W), Math.max(R.x + M, right - sw), via ? base - 25 * k : base, th.muted, th.halo, 4 * k);
    }
    if (via) {
      const x = Math.max(R.x + M, right - viaW);
      ctx.font = `700 ${13 * ks}px ${FONT}`;
      spacing(ctx, 0.08 * 13 * ks);
      if (vw) inkText(ctx, 'VIA', x, base, th.muted, th.halo, 4 * ks);
      spacing(ctx, 0);
      drawSiteMark(ctx, x + vw, base, X, th, 4 * k);
    }
  }
  ctx.restore();
}

/* the keys (or a warnings window's list), low on the left: where they end above and to the right */
function drawKeys(ctx, R, u, C, M, th) {
  const footY = R.y + R.h - M - (C.inset?.bottom || 0);       // above the app's floating bar, if any
  const uk = u * KEY_SCALE;                                   // the keys' own unit (bigger on phones)
  if (C.warnList) { const r = drawWarnKey(ctx, R, uk, C, M, th); return { footY, top: r.top, right: r.right }; }
  let foot = footY, right = R.x + M;
  /* the first key is headed by the run, in plain words, when the layer is named at the top */
  const run = runTitleOf(C);
  for (const K of [run ? { ...C, keyTitle: run.slice(0, 2).join('  ').trim(), runTitle: run } : C, ...(C.extras || [])]) {
    const k = drawKey(ctx, R, uk, K, foot, M, th);
    foot -= k.h + 16 * uk;
    right = Math.max(right, k.right);
  }
  return { footY, top: foot + 16 * uk, right };
}
/* words in lines no wider than `w`, broken at their dots where that is enough, else at a space */
function stacked(ctx, text, w) {
  const out = [];
  const fits = (t) => ctx.measureText(t).width <= w;
  for (const part of text.split(' · ')) {
    if (out.length && fits(`${out.at(-1)} · ${part}`)) { out[out.length - 1] += ` · ${part}`; continue; }
    let line = '';
    for (const word of part.split(/\s+/)) { if (line && !fits(`${line} ${word}`)) { out.push(line); line = word; } else line = line ? `${line} ${word}` : word; }
    out.push(line);
  }
  return out.map((t) => fitText(ctx, t, w));
}
const MARK_UP = 1.45;                                       // how high its tallest letters stand, in x-heights
/* low on the right, where the data is from and under it the site's own mark: beside the keys where there is room, else above them.
   `box` [left, top, right, bottom] is the ground they take */
function marksAt(ctx, R, u, C, keys) {
  const source = C.source || '', via = C.via !== false && C.head !== false && C.brand !== false;   // once a graphic: in the window with the brand
  if (!source && !via) return null;
  const k = u * MAP_SCALE, M = 40 * u, right = R.x + R.w - M, X = 9.6 * k;       // X: the lettering's x-height
  const ks = GRAPHIC ? u * (MAP_SCALE > 1 ? 1.2 : 0.9) : k;                      // the small words beside it
  ctx.font = `700 ${13 * ks}px ${FONT}`;
  spacing(ctx, 0.08 * 13 * ks);
  const vw = ctx.measureText('VIA').width + 8 * ks;
  spacing(ctx, 0);
  const viaW = via ? vw + siteMarkWidth(X) : 0;
  if (GRAPHIC) {
    /* always in the corner. Beside the keys where there is room, "VIA" on a line of its own if that is what it takes; else the keys stand above it (`lift`) */
    const site = via ? siteMarkWidth(X) : 0, room = right - keys.right - 24 * u, over = via && room < viaW, least = over ? site : viaW, beside = room >= Math.max(least, source ? 130 * u : 0);
    ctx.font = `600 ${14 * ks}px ${FONT}`;
    const lines = source ? stacked(ctx, source, Math.min(beside ? room : R.w - 2 * M, Math.max(viaW, 300 * u))) : [];
    if (over && beside) lines.push('VIA');
    const w = Math.max(beside ? least : viaW, 0, ...lines.map((t) => ctx.measureText(t).width)), base = R.y + R.h - M - (C.inset?.bottom || 0);
    const top = base - (via ? MARK_UP * X + 11 * ks : 0) - Math.max(0, lines.length - 1) * 18 * ks - 14 * ks;
    return { source, via, base, right, sw: w, vw: over && beside ? 0 : vw, viaW: over && beside ? site : viaW, X, k, ks, lines, lift: beside ? 0 : base - top + 14 * u, box: [right - w, top, right, base + 6 * k] };
  }
  ctx.font = `600 ${14 * k}px ${FONT}`;
  const sw = source ? Math.min(ctx.measureText(source).width, R.w - 2 * M) : 0, w = Math.max(sw, viaW);
  const base = right - w > keys.right + 20 * u ? keys.footY : keys.top - 14 * u;
  return { source, via, base, right, sw, vw, viaW, X, k, ks, box: [right - w, base - (source && via ? 25 : 0) * k - 14 * k, right, base + 6 * k] };
}
/* the keys' own chrome, standing `by` higher */
const lifted = (C, by) => (by ? { ...C, inset: { ...C.inset, bottom: (C.inset?.bottom || 0) + by } } : C);
/** The ground the source and the site's mark take in a graphic, for what is drawn before them (place names, labels, the star): worked out as
    they will be drawn, on a canvas nobody sees, and kept (every frame of a loop asks). */
const marksKept = new Map(), scaleIds = new WeakMap();
let scaleN = 0;
function marksBox(R, u, C, st) {
  if (!C) return null;
  const idOf = (s) => { if (!s) return 0; if (!scaleIds.has(s)) scaleIds.set(s, ++scaleN); return scaleIds.get(s); };
  const key = [R.x, R.y, R.w, R.h, u, KEY_SCALE, MAP_SCALE, st.glass, C.source, C.via, C.head, C.brand, C.badge, C.inset?.bottom, C.warnList?.length, GRAPHIC,
    ...[C, ...(C.extras || [])].map((K) => `${K.keyTitle}~${K.variable}~${K.unit}~${idOf(K.scale)}`)].join('|');
  if (!marksKept.has(key)) {
    measureCtx ||= document.createElement('canvas').getContext('2d');
    measureCtx.save();
    let keys = drawKeys(measureCtx, R, u, C, 40 * u, themeOf(st));
    const m = marksAt(measureCtx, R, u, C, keys), box = m && m.box.map(Math.round);
    if (m?.lift) { box.lift = m.lift; keys = drawKeys(measureCtx, R, u, lifted(C, m.lift), 40 * u, themeOf(st)); }
    if (box) box.key = [R.x, Math.round(keys.top - 8 * u), Math.round(keys.right + 14 * u), R.y + R.h];      // and the ground of the keys themselves
    measureCtx.restore();
    if (marksKept.size > 40) marksKept.delete(marksKept.keys().next().value);
    marksKept.set(key, box);
  }
  return marksKept.get(key);
}

/* a warnings window's key: what is in force, and when */
function drawWarnKey(ctx, R, u, C, M, th) {
  const list = C.warnList, shown = list.slice(0, list.length > 5 ? 4 : 5), more = list.length - shown.length;
  const rowH = 26 * u, rows = Math.max(1, shown.length) + (more ? 1 : 0);
  const w = Math.min(R.w - 2 * M, 560 * u), h = 30 * u + rows * rowH;
  const x = R.x + M, top = R.y + R.h - M - (C.inset?.bottom || 0) - h;
  clearing(ctx, x - 14 * u, top - 12 * u, w + 28 * u, h + 22 * u, u, th);
  ctx.font = `650 ${18 * u}px ${FONT}`;
  inkText(ctx, C.variable || 'Met Office warnings', x, top + 16 * u, th.ink, th.halo, 4 * u);
  if (C.credit) {
    ctx.font = `600 ${14 * u}px ${FONT}`;
    ctx.textAlign = 'right';
    inkText(ctx, C.credit, x + w, top + 16 * u, th.muted, th.halo, 4 * u);
    ctx.textAlign = 'left';
  }
  let y = top + 30 * u;
  if (!shown.length) {
    ctx.font = `600 ${16 * u}px ${FONT}`;
    inkText(ctx, 'No warnings in force at this time', x, y + 18 * u, th.ink, th.halo, 4 * u);
  }
  for (const wn of shown) {
    ctx.fillStyle = WARN_COLOURS[wn.severity];
    roundRect(ctx, x, y + 4 * u, 16 * u, 16 * u, 4 * u); ctx.fill();
    ctx.lineWidth = Math.max(1, u); ctx.strokeStyle = 'rgba(11,26,49,0.35)'; ctx.stroke();
    ctx.font = `650 ${16 * u}px ${FONT}`;
    inkText(ctx, fitText(ctx, `${wn.severity} · ${wn.type}`, w * 0.55), x + 26 * u, y + 18 * u, th.ink, th.halo, 4 * u);
    ctx.font = `600 ${14 * u}px ${FONT}`;
    ctx.textAlign = 'right';
    inkText(ctx, wn.when, x + w, y + 18 * u, th.muted, th.halo, 4 * u);
    ctx.textAlign = 'left';
    y += rowH;
  }
  if (more) {
    ctx.font = `600 ${14 * u}px ${FONT}`;
    inkText(ctx, `and ${more} more`, x + 26 * u, y + 18 * u, th.muted, th.halo, 4 * u);
  }
  return { top, right: x + w };
}

/* one layer's key, its foot at `foot`: { h, right } */
function drawKey(ctx, R, u, K, foot, M, th) {
  const sc = K.scale || {};
  if (sc.families) return drawFamiliesKey(ctx, R, u, K, foot, M, th);
  if (isCatKey(sc)) return drawCatKey(ctx, R, u, K, foot, M, th);
  const ticks = sc.ticks || [], steps = sc.keySteps || ticks, hasBar = steps.length > 1, kh = keyHeight(K, u);
  const maxW = Math.min(R.w - 2 * M, keyW() * u);
  const barW = hasBar ? Math.min(maxW, Math.max((GRAPHIC ? 320 : 400) * u, steps.length * (sc.keySteps ? 28 : GRAPHIC ? 46 : 62) * u)) : 0;
  ctx.font = `720 ${20 * u}px ${FONT}`;
  const w = Math.max(barW, Math.min(maxW, ctx.measureText(`${K.keyTitle || K.variable || ''}  ${K.unit || ''}`).width));
  const x = R.x + M, top = foot - kh, tb = top + 16 * u;
  clearing(ctx, x - 10 * u, top - 6 * u, w + 20 * u, kh + 12 * u, u, th);
  keyHead(ctx, K, x, tb, w, u, th);
  if (hasBar) {
    const by = tb + 13 * u, bh = 13 * u, n = steps.length, seg = barW / n;
    casing(ctx, x, by, barW, bh, 4 * u, u, th);
    ctx.save();
    roundRect(ctx, x, by, barW, bh, 4 * u);
    ctx.clip();
    if (sc.discrete) {
      for (let i = 0; i < n; i++) {
        const c = colourAt({ ...sc, floor: null }, steps[i]) || [120, 130, 140, 255];
        ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`;
        ctx.fillRect(x + i * seg, by, seg + 0.6, bh);
      }
    } else {
      const gr = ctx.createLinearGradient(x, 0, x + barW, 0);
      const fine = sc.band ? 240 : 24;
      for (let i = 0; i <= fine; i++) {
        const f = i / fine, pos = f * n - 0.5, k = Math.max(0, Math.min(n - 1, Math.floor(pos)));
        const t = Math.max(0, Math.min(1, pos - k));
        const v = k + 1 < n ? steps[k] + t * (steps[k + 1] - steps[k]) : steps[n - 1];
        const c = colourAt({ ...sc, floor: null }, v) || [120, 130, 140, 255];
        gr.addColorStop(f, `rgb(${c[0]},${c[1]},${c[2]})`);
      }
      ctx.fillStyle = gr;
      ctx.fillRect(x, by, barW, bh);
    }
    ctx.restore();
    const labelled = new Set(ticks.map((v) => +v));
    keyNumbers(ctx, steps.map((v, i) => [sc.keySteps && !labelled.has(+v) ? null : String(sc.keyLabel ? sc.keyLabel(v) : +(+v).toFixed(2)).replace(/^-/, '−'), x + (sc.discrete ? i : i + 0.5) * seg])
      .filter(([t]) => t != null), by + bh, x, x + barW, u, th);
  }
  return { h: kh, right: x + w };
}

/* a key of several kinds on one rate axis (precipitation by type): a stepped row of colours for each,
   labelled, the rates beneath on a log scale (STRATA UiPrecipKey) */
/* the kinds in key order, in runs that share a unit's ticks: rain (mm/h), snow and sleet (cm/h at
   10:1, the same numbers) together; ice (in/h) on its own ticks */
const unitGroup = (f) => (f.short === 'ice' ? 'in' : 'metric');
const GROUP_TICKS = { metric: [0.2, 1, 4, 10, 40], in: [0.01, 0.05, 0.2, 0.5, 1] };
function familyGroups(sc) {
  const all = sc.families, groups = [];
  for (const f of (sc.order || all.map((_, i) => i)).map((i) => all[i])) {
    const g = unitGroup(f);
    if (!groups.length || groups[groups.length - 1].g !== g) groups.push({ g, fams: [] });
    groups[groups.length - 1].fams.push(f);
  }
  return groups;
}
function drawFamiliesKey(ctx, R, u, K, foot, M, th) {
  const groups = familyGroups(K.scale), fams = groups.flatMap((g) => g.fams);
  const LO = 0.05, HI = 40, rowH = FAM_ROW * u, barH = 12 * u, kh = keyHeight(K, u);
  ctx.font = `700 ${18.5 * u}px ${FONT}`;
  const nameW = Math.max(...fams.map((f) => ctx.measureText(f.name).width));
  ctx.font = `620 ${15 * u}px ${FONT}`;
  const unitW = Math.max(...fams.map((f) => ctx.measureText(FAMILY_UNITS[f.short] || 'mm/h').width));
  const labW = nameW + 8 * u + unitW + 14 * u;
  const barW = Math.max(160 * u, Math.min(R.w - 2 * M - labW, (GRAPHIC ? 236 : 400) * u));
  const x = R.x + M, top = foot - kh, w = labW + barW, tb = top + 16 * u, bx = x + labW;
  clearing(ctx, x - 10 * u, top - 6 * u, w + 20 * u, kh + 12 * u, u, th);
  keyHead(ctx, { ...K, unit: '' }, x, tb, w, u, th);
  const xOf = (r) => bx + (Math.log(r / LO) / Math.log(HI / LO)) * barW;
  let y = tb + 9 * u;
  for (const gp of groups) {
    for (const f of gp.fams) {
      const yc = y + rowH / 2;
      ctx.font = `700 ${18.5 * u}px ${FONT}`;
      inkText(ctx, f.name, x, yc + 6.5 * u, th.ink, th.halo, 4.5 * u);
      ctx.font = `620 ${15 * u}px ${FONT}`;
      inkText(ctx, FAMILY_UNITS[f.short] || 'mm/h', x + nameW + 8 * u, yc + 6 * u, th.sub, th.halo, 4 * u);
      casing(ctx, bx, yc - barH / 2, barW, barH, 4 * u, u, th);
      ctx.save();
      roundRect(ctx, bx, yc - barH / 2, barW, barH, 4 * u);
      ctx.clip();
      const N = 140;
      for (let k = 0; k < N; k++) {
        const c = colourAt({ ...f.scale, floor: null }, LO * (HI / LO) ** ((k + 0.5) / N)) || [120, 130, 140, 255];
        ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`;
        ctx.fillRect(bx + (k / N) * barW, yc - barH / 2, barW / N + 0.6, barH);
      }
      ctx.restore();
      y += rowH;
    }
    /* this run's numbers, in its own unit (each row names its unit) */
    keyNumbers(ctx, GROUP_TICKS[gp.g].map((v) => [String(v), xOf(v * (gp.g === 'in' ? 25.4 : 1))]), y - rowH / 2 + barH / 2, bx, bx + barW, u, th);
    y += 27 * u;
  }
  return { h: kh, right: x + w };
}

function roundRect(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/* ── exports ─────────────────────────────────────────────────────────────── */
export function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/* a moment for the page between frames. Not a timer: those slow to one a second when the tab is in
   the background, and a long export would then take hours */
const breathe = () => new Promise((r) => {
  const c = new MessageChannel();
  c.port1.onmessage = () => { c.port1.close(); r(); };
  c.port2.postMessage(0);
});

/* the colours that fill whole areas of the sampled frames (a sea, a sector of a diagram, the steps of a key), the commonest first. A GIF
   keeps them as they are: `applyPalette` gives all shades within 8 of each other one number, that of the first it meets, and a pale area
   then came out in its neighbour's tint. shade: those within 8 of each other; a flat colour is more than half of its shade. */
const shade = (c) => ((c & 0xf8) << 7) | ((c >> 6) & 0x3e0) | ((c >> 19) & 0x1f);
function flatColours(px, most = 64, least = 0.002) {
  const all = new Uint32Array(px.buffer), n = new Map(), shades = new Uint32Array(32768);
  for (const c of all) { n.set(c, (n.get(c) || 0) + 1); shades[shade(c)]++; }
  return [...n].filter(([c, k]) => k >= least * all.length && k > shades[shade(c)] / 2).sort((a, b) => b[1] - a[1]).slice(0, most).map(([c]) => c);
}

/* render(i, ctx, W, H) draws frame i; delayOf(i) is how long it shows, in ms. One shared palette
   (sampled from several frames) keeps colours steady through the loop, and a pixel that has not
   changed since the last frame is written as see-through, the last frame showing through it: a
   map's coasts, places and key never change, which is most of the picture, so a smooth GIF of
   hundreds of frames stays a fraction of the size it would be. */
export async function makeGif({ count, W, H, delayOf, render, onProgress, cancelled }) {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const sampleIdx = [...new Set([0, Math.floor(count / 4), Math.floor(count / 2), Math.floor((3 * count) / 4), count - 1])];
  const parts = [];
  for (const i of sampleIdx) {
    await render(i, ctx, W, H);
    const d = ctx.getImageData(0, 0, W, H).data;
    const step = 4 * 7;
    const sub = new Uint8ClampedArray(Math.ceil(d.length / step) * 4);
    for (let k = 0, j = 0; k < d.length; k += step, j += 4) { sub[j] = d[k]; sub[j + 1] = d[k + 1]; sub[j + 2] = d[k + 2]; sub[j + 3] = 255; }
    parts.push(sub);
  }
  const all = new Uint8ClampedArray(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { all.set(p, o); o += p.length; }
  const flat = flatColours(all), own = new Int16Array(32768).fill(-1);
  flat.forEach((c, i) => { own[shade(c)] = i; });
  const colours = [...flat.map((c) => [c & 255, (c >> 8) & 255, (c >> 16) & 255]), ...quantize(all, 255 - flat.length)];
  const clear = colours.length;                          // the see-through entry
  const palette = [...colours, [0, 0, 0]];
  const gif = GIFEncoder();
  let last = null;
  for (let i = 0; i < count; i++) {
    if (cancelled?.()) return null;
    await render(i, ctx, W, H);
    const { data } = ctx.getImageData(0, 0, W, H);
    const now = applyPalette(data, colours), px = new Uint32Array(data.buffer);
    for (let p = 0; p < px.length; p++) { const k = own[shade(px[p])]; if (k >= 0) now[p] = k; }
    let index = now;
    if (last) {
      index = new Uint8Array(now.length);
      for (let p = 0; p < now.length; p++) index[p] = now[p] === last[p] ? clear : now[p];
    }
    gif.writeFrame(index, W, H, { palette: i === 0 ? palette : undefined, delay: delayOf(i), repeat: 0, transparent: i > 0, transparentIndex: clear, dispose: 1 });
    last = now;
    onProgress?.((i + 1) / count);
    await breathe();
  }
  gif.finish();
  return new Blob([gif.bytes()], { type: 'image/gif' });
}

/* the H.264 level that holds a picture this size at this rate (each: macroblocks a frame and a second) */
const AVC_LEVELS = [[0x1f, 3600, 108000], [0x20, 5120, 216000], [0x28, 8192, 245760], [0x2a, 8704, 522240], [0x32, 22080, 589824], [0x33, 36864, 983040], [0x34, 36864, 2073600], [0x3c, 139264, 4177920]];
function avcCodecs(W, H, fps) {
  const mbs = Math.ceil(W / 16) * Math.ceil(H / 16);
  const lv = (AVC_LEVELS.find(([, f, r]) => mbs <= f && mbs * fps <= r) || AVC_LEVELS[AVC_LEVELS.length - 1])[0].toString(16).padStart(2, '0');
  return [`avc1.6400${lv}`, `avc1.4d00${lv}`, `avc1.4200${lv}`];   // High, Main, Baseline
}
export const canMakeVideo = () => typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';

/* render(i, ctx, W, H) draws frame i of an MP4 at a steady `fps`: H.264 where the browser has it (it
   plays everywhere), else VP9 in the same file. The encoder works on its own thread; the loop only
   waits when it has fallen behind. `same(i)` says a frame repeats the one before, which is then
   not drawn again. */
export async function makeVideo({ count, W, H, fps, render, same, onProgress, cancelled }) {
  if (!canMakeVideo()) throw new Error('This browser cannot make video files. Chrome, Edge, Safari and recent Firefox can.');
  const { Muxer, ArrayBufferTarget } = await import('mp4-muxer');
  const bitrate = Math.round(Math.min(120e6, Math.max(10e6, W * H * fps * 0.36)));
  const base = { width: W, height: H, bitrate, framerate: fps, latencyMode: 'quality' };
  let config = null, kind = 'avc';
  for (const codec of avcCodecs(W, H, fps)) {
    const c = { ...base, codec, avc: { format: 'avc' } };
    if ((await VideoEncoder.isConfigSupported(c)).supported) { config = c; break; }
  }
  if (!config) {
    const c = { ...base, codec: 'vp09.00.51.08' };
    if ((await VideoEncoder.isConfigSupported(c)).supported) { config = c; kind = 'vp9'; }
  }
  if (!config) throw new Error(`This browser cannot encode video at ${W} x ${H}. Try a smaller size.`);
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({ target, fastStart: 'in-memory', firstTimestampBehavior: 'offset', video: { codec: kind, width: W, height: H, frameRate: fps } });
  let failed = null;
  const enc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => { failed = e; } });
  enc.configure(config);
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  const tick = 1e6 / fps;
  for (let i = 0; i < count; i++) {
    if (failed) throw failed;
    if (cancelled?.()) { enc.close(); return null; }
    if (!same?.(i)) await render(i, ctx, W, H);
    const vf = new VideoFrame(cv, { timestamp: Math.round(i * tick), duration: Math.round(tick) });
    enc.encode(vf, { keyFrame: i % (fps * 2) === 0 });
    vf.close();
    onProgress?.((i + 1) / count);
    /* the encoder's own signal, not a timer, so a tab left in the background keeps its pace */
    while (enc.encodeQueueSize > 6 && !failed) await new Promise((r) => { enc.addEventListener('dequeue', r, { once: true }); setTimeout(r, 1000); });
    await breathe();
  }
  await enc.flush();
  if (failed) throw failed;
  enc.close();
  muxer.finalize();
  return new Blob([target.buffer], { type: 'video/mp4' });
}
