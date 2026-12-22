/**
 * The TCM thunderstorm outlook (9 Dec 2026, the user: "add a outlook button on the TCM page to have a outlook for the
 * next 3 days (only actually create a graphic when there is a actual chance of thunderstorms), then add a archive
 * page for those outlooks for day by day").
 *
 * A new system of its own: it reads what TCM NOVA's Main Run has published and nothing else. It does not use the
 * drawn outlooks, the TCM Archive or the Graphic Studio, and it has no database, sign-in or Python of its own.
 *
 * ONCE PER MAIN RUN, for today and the two days after it (UK dates):
 *   1  the run's whole-day thunderstorm probability (the highest of its 3-hourly probabilities at each place,
 *      already checked against observed lightning by NOVA's calibration) is averaged to 4 km and smoothed;
 *   2  it is turned into the CHANCE OF LIGHTNING WITHIN 10 KM AT SOME TIME IN THE DAY (DAY_CURVES below: fitted on
 *      the archived runs against the Met Office lightning network, see tools/tcm-nova/CALIBRATION.md);
 *   3  three risk areas are drawn from it over land and the coasts: Low (from 5%), Medium (from 10%), High (from 20%);
 *   4  THERE IS A REAL CHANCE, AND A GRAPHIC IS MADE, when the Low area or higher covers at least MIN_AREA_KM2 of
 *      the UK and Ireland. Otherwise the day says "No thunderstorms expected" and no graphic exists for it.
 *
 * A day's outlook is renewed by every run that still covers at least half of that day; after that it is final. What
 * was said two days before, the day before and on the day are all kept, so the Outlook Archive can show each day
 * as it was forecast (days with nothing expected included).
 *
 * Only runs made with the lightning-checked calibration (manifest.calibration_era, set by nova/v5_run.py) are used:
 * the day curve belongs to that calibration, and the runs before it read several times too high.
 *
 * Files (never under the code): <dir>/days/<date>.json (every issue for that day), <dir>/graphics/<date>-d<n>.svg,
 * <dir>/index.json (the archive's list), <dir>/state.json (the run last worked through).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { contours } from 'd3-contour';
import { feature } from 'topojson-client';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

/* ── what the outlook means: the numbers below are the whole definition ────────────────────────────────────── */
/* whole-day probability on the map (highest 3-hourly value) -> chance of lightning within 10 km that day. One curve for
 * each way the maps have been calibrated (manifest.calibration_era); a run of any other kind is not used.
 * v5-lightning: fitted 9 Dec 2026 on 341 run-days (131 Main Runs, 18 Oct - 9 Dec) by tools/tcm-nova/calfit.py.
 * nova3-lightning: TCM NOVA 3, fitted 22 Dec 2026 by tools/tcm-nova/fit3 (see tools/tcm-nova/NOVA3.md).
 * Neither record has a well-sampled day above the curve's last point, so it is flat beyond it rather than guessed */
export const DAY_CURVES = {
  'nova3-lightning': { x: [0.0, 0.0009, 0.0035, 0.007, 0.0122, 0.0173, 0.0244, 0.0344, 0.0467, 0.0638, 0.086, 0.1158, 0.1658, 0.2408, 0.4114, 1.0], y: [0.0, 0.0009, 0.0029, 0.0061, 0.0112, 0.0177, 0.025, 0.0363, 0.0515, 0.0682, 0.0969, 0.1123, 0.2077, 0.3134, 0.3991, 0.3991] },
  'v5-lightning': { x: [0, 0.0017, 0.007, 0.0139, 0.0244, 0.0347, 0.0447, 0.0589, 0.0823, 0.1359, 1], y: [0, 0.0008, 0.0032, 0.0103, 0.0246, 0.0514, 0.0795, 0.0937, 0.1033, 0.1464, 0.1464] },
};
export const ERAS = Object.keys(DAY_CURVES);
export const LEVELS = [
  { id: 'low', from: 0.05, name: 'Low chance', colour: '#facc15', words: 'A few thunderstorms are possible' },
  { id: 'medium', from: 0.10, name: 'Medium chance', colour: '#fb923c', words: 'Scattered thunderstorms are possible' },
  { id: 'high', from: 0.20, name: 'High chance', colour: '#ef4444', words: 'Thunderstorms are likely' },
];
/* Low or higher over at least this much: a real chance. On the archive this gave 98 outlook days, 86 of them with
 * lightning over land (the day curve was fitted on the same days); 49 lightning days, mostly a few strikes, had none */
export const MIN_AREA_KM2 = 2000;
const LEVEL_MIN_KM2 = 400;                            // a level names the day only when it covers this much
const CELL_KM = 4;                                    // the outlook's own grid
const COAST_KM = 40;                                  // the risk areas reach this far out to sea, then fade over 40 km more
const TZ = 'Europe/London';

/* ── small tools ────────────────────────────────────────────────────────────────────────────────────────────── */
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
/* write beside, then swap in; a locked file (a synced or scanned folder) is written in place instead */
function writeFile(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try { fs.writeFileSync(tmp, body); fs.renameSync(tmp, file); } catch { try { fs.unlinkSync(tmp); } catch { /* none */ } fs.writeFileSync(file, body); }
}
const interp = (v, xs, ys) => {
  if (!(v > xs[0])) return ys[0];
  for (let i = 1; i < xs.length; i += 1) if (v <= xs[i]) return ys[i - 1] + ((ys[i] - ys[i - 1]) * (v - xs[i - 1])) / (xs[i] - xs[i - 1]);
  return ys[ys.length - 1];
};
export const dayChance = (p, era = ERAS[0]) => interp(p, DAY_CURVES[era].x, DAY_CURVES[era].y);
const ukDate = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const ukHour = (iso) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(new Date(iso)));
const addDays = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const longDay = (date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${date}T12:00:00Z`));
const madeWords = (iso) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
const listWords = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function f16(u) {
  const s = (u & 0x8000) ? -1 : 1, e = (u >> 10) & 0x1f, f = u & 0x3ff;
  if (e === 0) return s * 2 ** -14 * (f / 1024);
  if (e === 31) return f ? NaN : s * Infinity;
  return s * 2 ** (e - 15) * (1 + f / 1024);
}
/** One stored NOVA field (deflated float16, row 0 = south) as a Float32Array, or null. */
export function readField(file, n) {
  try {
    const buf = zlib.inflateSync(fs.readFileSync(file));
    if (buf.length !== n * 2) return null;
    const u = new Uint16Array(buf.buffer, buf.byteOffset, n), out = new Float32Array(n);
    for (let i = 0; i < n; i += 1) out[i] = f16(u[i]);
    return out;
  } catch { return null; }
}

/* WGS84 lat/lon -> British National Grid, km (transverse Mercator on Airy 1830, no datum shift: about 100 m out,
   far below the outlook's 4 km cells) */
export function toBNG(lat, lon) {
  const D = Math.PI / 180, a = 6377563.396, b = 6356256.909, F0 = 0.9996012717, lat0 = 49 * D, lon0 = -2 * D;
  const N0 = -100000, E0 = 400000, e2 = 1 - (b * b) / (a * a), n = (a - b) / (a + b);
  const p = lat * D, l = lon * D, sp = Math.sin(p), cp = Math.cos(p), tp = Math.tan(p);
  const nu = (a * F0) / Math.sqrt(1 - e2 * sp * sp), rho = (a * F0 * (1 - e2)) / (1 - e2 * sp * sp) ** 1.5, eta2 = nu / rho - 1;
  const dp = p - lat0, sp2 = p + lat0;
  const M = b * F0 * ((1 + n + 1.25 * n * n + 1.25 * n ** 3) * dp - (3 * n + 3 * n * n + 2.625 * n ** 3) * Math.sin(dp) * Math.cos(sp2)
    + (1.875 * n * n + 1.875 * n ** 3) * Math.sin(2 * dp) * Math.cos(2 * sp2) - (35 / 24) * n ** 3 * Math.sin(3 * dp) * Math.cos(3 * sp2));
  const I = M + N0, II = (nu / 2) * sp * cp, III = (nu / 24) * sp * cp ** 3 * (5 - tp * tp + 9 * eta2), IIIA = (nu / 720) * sp * cp ** 5 * (61 - 58 * tp * tp + tp ** 4);
  const IV = nu * cp, V = (nu / 6) * cp ** 3 * (nu / rho - tp * tp), VI = (nu / 120) * cp ** 5 * (5 - 18 * tp * tp + tp ** 4 + 14 * eta2 - 58 * tp * tp * eta2);
  const dl = l - lon0;
  return [(E0 + IV * dl + V * dl ** 3 + VI * dl ** 5) / 1000, (I + II * dl ** 2 + III * dl ** 4 + IIIA * dl ** 6) / 1000];
}

/* ── the map: countries from Natural Earth 1:10m (the world-atlas package the site already has), in grid km ──── */
const HOME = new Set(['United Kingdom', 'Ireland', 'Isle of Man', 'Jersey', 'Guernsey']);
const NEAR = new Set([...HOME, 'France', 'Belgium', 'Netherlands', 'Faroe Islands', 'Germany', 'Norway', 'Denmark']);
/* the island of Ireland, lon/lat (the same hand-placed outline NOVA's verification uses) */
const IRELAND = [[-10.9, 51.2], [-6.0, 51.85], [-5.95, 52.3], [-5.35, 54.0], [-5.35, 54.75], [-5.95, 55.3], [-7.3, 55.5], [-8.6, 55.3], [-10.6, 54.3], [-10.9, 51.2]];
/* England-Scotland and England-Wales borders in grid km (NOVA's own lines) */
const BORDER = [[-300, 520], [250, 540], [320, 567], [360, 600], [399, 653], [800, 653]];
const WALES_EAST = [[330, 160], [355, 200], [330, 250], [325, 300], [338, 360], [330, 395]];   // [easting, northing], south to north
const lineAt = (pts, v, by) => {            // a border's other coordinate at v (by 0: given easting -> northing; 1: given northing -> easting)
  const a = pts.map((p) => p[by]), b = pts.map((p) => p[1 - by]);
  return interp(v, a, b);
};
const TOWNS = [['London', 51.507, -0.128], ['Birmingham', 52.486, -1.89], ['Manchester', 53.48, -2.244], ['Leeds', 53.8, -1.549],
  ['Newcastle', 54.978, -1.617], ['Liverpool', 53.408, -2.991], ['Sheffield', 53.381, -1.47], ['Bristol', 51.454, -2.587],
  ['Cardiff', 51.481, -3.179], ['Swansea', 51.621, -3.943], ['Aberystwyth', 52.415, -4.083], ['Bangor', 53.228, -4.129],
  ['Plymouth', 50.375, -4.143], ['Exeter', 50.718, -3.533], ['Truro', 50.263, -5.051], ['Bournemouth', 50.719, -1.88],
  ['Southampton', 50.909, -1.404], ['Brighton', 50.822, -0.137], ['Dover', 51.128, 1.313], ['Oxford', 51.752, -1.258],
  ['Cambridge', 52.205, 0.119], ['Norwich', 52.63, 1.297], ['Ipswich', 52.057, 1.148], ['Nottingham', 52.954, -1.158],
  ['Lincoln', 53.23, -0.54], ['Hull', 53.745, -0.336], ['York', 53.96, -1.087], ['Carlisle', 54.892, -2.932],
  ['Edinburgh', 55.953, -3.188], ['Glasgow', 55.864, -4.252], ['Dundee', 56.462, -2.97], ['Aberdeen', 57.149, -2.094],
  ['Inverness', 57.478, -4.224], ['Fort William', 56.82, -5.105], ['Stornoway', 58.209, -6.389], ['Kirkwall', 58.981, -2.96],
  ['Lerwick', 60.155, -1.145], ['Dumfries', 55.07, -3.605], ['Belfast', 54.597, -5.93], ['Derry', 54.997, -7.309],
  ['Dublin', 53.35, -6.26], ['Cork', 51.898, -8.476], ['Galway', 53.271, -9.049], ['Limerick', 52.664, -8.623], ['Sligo', 54.277, -8.476],
  ['Waterford', 52.259, -7.11]].map(([name, lat, lon]) => ({ name, xy: toBNG(lat, lon) }));
const MAP_LABELS = new Set(['London', 'Birmingham', 'Manchester', 'Newcastle', 'Cardiff', 'Plymouth', 'Norwich', 'Edinburgh', 'Glasgow', 'Aberdeen', 'Inverness', 'Belfast', 'Dublin', 'Cork', 'Galway']);

let WORLD = null;
function world() {
  if (WORLD) return WORLD;
  const topo = require('world-atlas/countries-10m.json');
  const out = [];
  for (const f of feature(topo, topo.objects.countries).features) {
    const name = f.properties?.name;
    if (!NEAR.has(name)) continue;
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const poly of polys) {
      const [lon, lat] = poly[0][0];
      if (lon < -25 || lon > 12 || lat < 44 || lat > 66) continue;                 // overseas parts
      out.push({ name, home: HOME.has(name), rings: poly.map((ring) => ring.map(([x, y]) => toBNG(y, x))) });
    }
  }
  WORLD = out;
  return out;
}

/* even-odd scanline fill of polygons (rings in cell units) onto a grid */
function rasterise(polys, nx, ny, value, into) {
  for (const rings of polys) {
    let lo = Infinity, hi = -Infinity;
    for (const [, y] of rings[0]) { if (y < lo) lo = y; if (y > hi) hi = y; }
    for (let r = Math.max(0, Math.floor(lo - 0.5)); r <= Math.min(ny - 1, Math.ceil(hi)); r += 1) {
      const yc = r + 0.5, xs = [];
      for (const ring of rings) {
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
          const [x1, y1] = ring[i], [x2, y2] = ring[j];
          if ((y1 > yc) !== (y2 > yc)) xs.push(x1 + ((yc - y1) * (x2 - x1)) / (y2 - y1));
        }
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        for (let c = Math.max(0, Math.ceil(xs[k] - 0.5)); c <= Math.min(nx - 1, Math.floor(xs[k + 1] - 0.5)); c += 1) into[r * nx + c] = value;
      }
    }
  }
}
/* how far each cell is from a marked cell, in cells, up to `cap` (two sweeps of a chamfer distance) */
function distanceFrom(mask, nx, ny, cap) {
  const d = new Float32Array(nx * ny).fill(cap + 1);
  for (let i = 0; i < d.length; i += 1) if (mask[i]) d[i] = 0;
  const relax = (i, j, w) => { if (d[j] + w < d[i]) d[i] = d[j] + w; };
  for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) {
    const i = y * nx + x;
    if (x) relax(i, i - 1, 1); if (y) relax(i, i - nx, 1);
    if (x && y) relax(i, i - nx - 1, 1.414); if (y && x < nx - 1) relax(i, i - nx + 1, 1.414);
  }
  for (let y = ny - 1; y >= 0; y -= 1) for (let x = nx - 1; x >= 0; x -= 1) {
    const i = y * nx + x;
    if (x < nx - 1) relax(i, i + 1, 1); if (y < ny - 1) relax(i, i + nx, 1);
    if (x < nx - 1 && y < ny - 1) relax(i, i + nx + 1, 1.414); if (y < ny - 1 && x) relax(i, i + nx - 1, 1.414);
  }
  return d;
}

const REGION_NAMES = ['northern Scotland', 'southern Scotland', 'Northern Ireland', 'Ireland', 'north-west England', 'north-east England',
  'Wales', 'the Midlands', 'eastern England', 'south-west England', 'southern England', 'south-east England'];
const GROUPS = [['Scotland', [0, 1]], ['England', [4, 5, 7, 8, 9, 10, 11]], ['northern England', [4, 5]], ['southern England', [9, 10, 11]]];
function regionOf(e, n, island, republic) {
  if (island) return republic ? 3 : 2;
  if (n > lineAt(BORDER, e, 0)) return n >= 780 ? 0 : 1;
  if (n > 160 && n < 400 && e > 150 && e < lineAt(WALES_EAST, n, 1)) return 6;
  if (n >= 380) return e < 400 ? 4 : 5;
  if (n >= 240) return e < 500 ? 7 : 8;
  if (e >= 500) return n >= 220 ? 8 : 11;
  return e < 380 ? 9 : 10;
}

/* per model grid: the outlook grid's land, regions and how much of the field counts at each cell */
const GEO = new Map();
function geo(grid) {
  const key = `${grid.x0}|${grid.y0}|${grid.dx_m}|${grid.nx}|${grid.ny}`;
  if (GEO.has(key)) return GEO.get(key);
  const k = Math.max(1, Math.round((CELL_KM * 1000) / grid.dx_m));
  const nx = Math.floor(grid.nx / k), ny = Math.floor(grid.ny / k), cell = (grid.dx_m * k) / 1000;
  const x0 = grid.x0 / 1000, y0 = grid.y0 / 1000;
  const toCell = (rings) => rings.map((ring) => ring.map(([e, n]) => [(e - x0) / cell, (n - y0) / cell]));
  const land = new Uint8Array(nx * ny), eire = new Uint8Array(nx * ny), isle = new Uint8Array(nx * ny);
  rasterise(world().filter((c) => c.home).map((c) => toCell(c.rings)), nx, ny, 1, land);
  rasterise(world().filter((c) => c.name === 'Ireland').map((c) => toCell(c.rings)), nx, ny, 1, eire);
  rasterise([toCell([IRELAND.map(([lon, lat]) => toBNG(lat, lon))])], nx, ny, 1, isle);
  const region = new Int8Array(nx * ny).fill(-1);
  for (let r = 0; r < ny; r += 1) for (let c = 0; c < nx; c += 1) {
    const i = r * nx + c;
    if (land[i]) region[i] = regionOf(x0 + (c + 0.5) * cell, y0 + (r + 0.5) * cell, isle[i] === 1, eire[i] === 1);
  }
  const reach = COAST_KM / cell, d = distanceFrom(land, nx, ny, reach * 2 + 2);
  const weight = new Float32Array(nx * ny);                 // 1 over land and near coasts, fading to 0 further out
  for (let i = 0; i < weight.length; i += 1) weight[i] = Math.max(0, Math.min(1, (reach * 2 - d[i]) / reach));
  const g = { k, nx, ny, cell, x0, y0, land, region, weight, landCells: REGION_NAMES.map((_, q) => region.reduce((s, v) => s + (v === q), 0)) };
  GEO.set(key, g);
  return g;
}

/* a model field averaged onto the outlook grid (cells with no data left out) */
function coarsen(field, grid, g) {
  const out = new Float32Array(g.nx * g.ny);
  for (let r = 0; r < g.ny; r += 1) for (let c = 0; c < g.nx; c += 1) {
    let s = 0, n = 0;
    for (let dy = 0; dy < g.k; dy += 1) for (let dx = 0; dx < g.k; dx += 1) {
      const v = field[(r * g.k + dy) * grid.nx + c * g.k + dx];
      if (v === v) { s += v; n += 1; }
    }
    out[r * g.nx + c] = n ? s / n : 0;
  }
  return out;
}
function blur(a, nx, ny, r) {
  if (r < 1) return a;
  let cur = a;
  for (let pass = 0; pass < 2; pass += 1) {
    const h = new Float32Array(cur.length), out = new Float32Array(cur.length);
    for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) {
      let s = 0, n = 0;
      for (let q = Math.max(0, x - r), e = Math.min(nx - 1, x + r); q <= e; q += 1) { s += cur[y * nx + q]; n += 1; }
      h[y * nx + x] = s / n;
    }
    for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) {
      let s = 0, n = 0;
      for (let q = Math.max(0, y - r), e = Math.min(ny - 1, y + r); q <= e; q += 1) { s += h[q * nx + x]; n += 1; }
      out[y * nx + x] = s / n;
    }
    cur = out;
  }
  return cur;
}

/* ── one day of one run ─────────────────────────────────────────────────────────────────────────────────────── */
const PARTS = [[0, 6, 'overnight'], [6, 12, 'in the morning'], [12, 18, 'in the afternoon'], [18, 24, 'in the evening']];

/**
 * The outlook for one day from one run's whole-day field.
 * @param {Float32Array} field  the run's whole-day thunderstorm probability on its grid
 * @param {object} grid  manifest.grid
 * @param {object} o  { leadH: hours ahead of the middle of the day, frames: [{ valid, data }] for when in the day, era: the run's calibration }
 * @returns {object} { expected, level, chance (Float32Array on the outlook grid), geo, areas, ... }
 */
export function assess(field, grid, { leadH = 0, frames = [], era = ERAS[0] } = {}) {
  const g = geo(grid);
  /* smoothed over 8 km each way, and wider for the later days, whose detail is not real (as the TCM page draws them) */
  const soft = 2 + Math.round((Math.max(0, Math.min(1, (leadH - 30) / 36)) * 12) / g.cell);
  const p = blur(coarsen(field, grid, g), g.nx, g.ny, soft);
  const chance = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 1) chance[i] = dayChance(p[i], era) * g.weight[i];
  const km2 = g.cell * g.cell;
  const area = LEVELS.map((l) => { let n = 0; for (let i = 0; i < chance.length; i += 1) if (g.land[i] && chance[i] >= l.from) n += 1; return n * km2; });
  let peak = 0, at = -1;
  for (let i = 0; i < chance.length; i += 1) if (g.land[i] && chance[i] > peak) { peak = chance[i]; at = i; }
  const expected = area[0] >= MIN_AREA_KM2;
  let level = -1;
  LEVELS.forEach((_, q) => { if (area[q] >= (q ? LEVEL_MIN_KM2 : MIN_AREA_KM2)) level = q; });
  /* where: the share of each region inside the Low area or higher */
  const inLow = new Array(REGION_NAMES.length).fill(0), top = new Array(REGION_NAMES.length).fill(0);
  for (let i = 0; i < chance.length; i += 1) {
    const q = g.region[i];
    if (q < 0) continue;
    if (chance[i] >= LEVELS[0].from) inLow[q] += 1;
    if (chance[i] > top[q]) top[q] = chance[i];
  }
  const hit = REGION_NAMES.map((_, q) => inLow[q] * km2 >= 600 || inLow[q] / Math.max(1, g.landCells[q]) >= 0.2);
  let names = [];
  if (expected) {
    const used = new Set();
    if (hit.filter(Boolean).length >= 10) names = ['much of the UK and Ireland'];
    else {
      for (const [name, members] of GROUPS) {
        if (members.every((q) => hit[q] && !used.has(q))) { names.push([name, Math.max(...members.map((q) => top[q]))]); members.forEach((q) => used.add(q)); }
      }
      hit.forEach((h, q) => { if (h && !used.has(q)) names.push([REGION_NAMES[q], top[q]]); });
      names = names.sort((a, b) => b[1] - a[1]).map((x) => x[0]);
      if (!names.length && at >= 0) names = [REGION_NAMES[g.region[at]]];
      if (names.length > 4) names = [...names.slice(0, 3), 'other areas'];
    }
  }
  /* the town nearest the highest chance */
  let near = null;
  if (at >= 0) {
    const e = g.x0 + ((at % g.nx) + 0.5) * g.cell, n = g.y0 + (Math.floor(at / g.nx) + 0.5) * g.cell;
    let best = Infinity;
    for (const t of TOWNS) { const d = Math.hypot(t.xy[0] - e, t.xy[1] - n); if (d < best) { best = d; near = t.name; } }
    if (best > 90) near = null;
  }
  /* when: the parts of the day that hold most of the risk, from the 3-hourly frames inside the Low area */
  let timing = null;
  if (expected && frames.length) {
    const score = [0, 0, 0, 0];
    for (const fr of frames) {
      const h = ukHour(fr.valid), part = PARTS.findIndex(([a, b]) => h >= a && h < b);
      let s = 0;
      for (let r = 0; r < g.ny; r += 2) for (let c = 0; c < g.nx; c += 2) {
        if (chance[r * g.nx + c] < LEVELS[0].from) continue;
        const v = fr.data[(r * g.k) * grid.nx + c * g.k];
        if (v === v) s += v;
      }
      score[part] = Math.max(score[part], s);
    }
    const most = Math.max(...score);
    if (most > 0) {
      const on = score.map((s) => s >= 0.6 * most);
      const n = on.filter(Boolean).length;
      timing = n === 4 ? 'at any time of day' : n === 3 ? `through much of the day, least likely ${PARTS[on.indexOf(false)][2]}`
        : `mostly ${listWords(PARTS.filter((_, i) => on[i]).map((x) => x[2]))}`;
    }
  }
  return { expected, level, chance, geo: g, area, peak, near, names, timing, soft };
}

const pct = (c) => (c >= 0.095 ? Math.round(c * 20) * 5 : Math.max(1, Math.round(c * 100)));
function words(a) {
  if (!a.expected) return { headline: 'No thunderstorms expected', text: 'No thunderstorms expected.' };
  const L = LEVELS[a.level], where = listWords(a.names);
  const headline = `${L.name} of thunderstorms: ${where}`;
  const text = `${L.words} in ${where}${a.timing ? `, ${a.timing}` : ''}. The chance of lightning within 10 km is up to about ${pct(a.peak)}%${a.near ? `, highest near ${a.near}` : ''}.`
    + (a.level === 0 ? ' Most places will stay free of thunder.' : '');
  return { headline, text };
}

/* ── the graphic: one self-contained picture (SVG), 1080 x 1920 ─────────────────────────────────────────────── */
const W = 1080, H = 1920, VIEW = { e0: -262, e1: 698, nTop: 1238 };       // grid km shown across the picture
const SCALE = W / (VIEW.e1 - VIEW.e0), MAP_Y = 250;
const px = (e) => (e - VIEW.e0) * SCALE, py = (n) => MAP_Y + (VIEW.nTop - n) * SCALE;
let LOGO = null;
const logo = () => {
  if (LOGO == null) { try { LOGO = `data:image/png;base64,${fs.readFileSync(path.join(here, 'tcmOutlookLogo.png')).toString('base64')}`; } catch { LOGO = ''; } }
  return LOGO;
};
let LAND_PATHS = null;
function landPaths() {
  if (LAND_PATHS) return LAND_PATHS;
  const d = (c) => c.rings.map((ring) => {
    let s = '', last = null;
    for (const [e, n] of ring) {
      const x = Math.round(px(e) * 10) / 10, y = Math.round(py(n) * 10) / 10;
      if (last && Math.abs(x - last[0]) < 0.6 && Math.abs(y - last[1]) < 0.6) continue;      // closer than a pixel
      s += `${last ? 'L' : 'M'}${x} ${y}`; last = [x, y];
    }
    return `${s}Z`;
  }).join('');
  const seen = (c) => c.rings[0].some(([e, n]) => px(e) > -200 && px(e) < W + 200 && py(n) > -200 && py(n) < H + 200);
  LAND_PATHS = { home: world().filter((c) => c.home && seen(c)).map(d).join(''), other: world().filter((c) => !c.home && seen(c)).map(d).join('') };
  return LAND_PATHS;
}
function wrap(text, max) {
  const lines = [''];
  for (const w of text.split(/\s+/)) {
    if ((lines[lines.length - 1] + ' ' + w).trim().length > max) lines.push(w); else lines[lines.length - 1] = `${lines[lines.length - 1]} ${w}`.trim();
  }
  return lines;
}
export function graphic(a, { date, made, text }) {
  const g = a.geo, lp = landPaths();
  /* the risk areas: contours of the chance on the outlook grid, lowest first so the higher ones lie on top */
  const cs = contours().size([g.nx, g.ny]).thresholds(LEVELS.map((l) => l.from))(Array.from(a.chance));
  const gx = (c) => Math.round(px(g.x0 + c * g.cell) * 10) / 10, gy = (r) => Math.round(py(g.y0 + r * g.cell) * 10) / 10;
  const ringArea = (ring) => { let s = 0; for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) s += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]; return Math.abs(s / 2) * g.cell * g.cell; };
  const areas = cs.map((c, q) => {
    const d = c.coordinates.filter((poly) => ringArea(poly[0]) >= 250)
      .map((poly) => poly.map((ring) => `${ring.map(([x, y], i) => `${i ? 'L' : 'M'}${gx(x)} ${gy(y)}`).join('')}Z`).join('')).join('');
    return d ? `<path d="${d}" fill="${LEVELS[q].colour}" fill-opacity="${q ? 0.78 : 0.7}" fill-rule="evenodd" stroke="#0f172a" stroke-opacity="0.55" stroke-width="2.5" stroke-linejoin="round"/>` : '';
  }).join('');
  const towns = TOWNS.filter((t) => MAP_LABELS.has(t.name)).map((t) => {
    const x = px(t.xy[0]), y = py(t.xy[1]);
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5" fill="#fff" stroke="#0f172a" stroke-width="2"/>`
      + `<text x="${(x > W - 190 ? x - 11 : x + 11).toFixed(1)}" y="${(y + 8).toFixed(1)}"${x > W - 190 ? ' text-anchor="end"' : ''} font-size="25" font-weight="700" fill="#fff" stroke="#0f2a44" stroke-width="5" paint-order="stroke" stroke-linejoin="round">${xml(t.name)}</text>`;
  }).join('');
  const shown = LEVELS.filter((_, q) => a.area[q] >= (q ? LEVEL_MIN_KM2 : 1));
  const key = shown.map((l, i) => `<g transform="translate(${56 + i * 300} 1648)"><rect width="46" height="46" rx="10" fill="${l.colour}" stroke="#0f172a" stroke-opacity="0.5" stroke-width="2"/>`
    + `<text x="60" y="22" font-size="27" font-weight="800" fill="#fff">${xml(l.name)}</text><text x="60" y="48" font-size="21" font-weight="600" fill="#cfe3f5">${Math.round(l.from * 100)}% or more</text></g>`).join('');
  const lines = wrap(text, 58).slice(0, 4);
  const body = lines.map((l, i) => `<text x="56" y="${1756 + i * 38}" font-size="29" font-weight="600" fill="#fff">${xml(l)}</text>`).join('');
  const font = "Inter, 'Segoe UI', 'Helvetica Neue', Arial, sans-serif";
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${font}">`
    + '<defs><linearGradient id="sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0d4a7c"/><stop offset="1" stop-color="#0a3558"/></linearGradient>'
    + '<linearGradient id="top" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#062743" stop-opacity="0.96"/><stop offset="0.75" stop-color="#062743" stop-opacity="0.8"/><stop offset="1" stop-color="#062743" stop-opacity="0"/></linearGradient>'
    + '<linearGradient id="foot" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#062743" stop-opacity="0"/><stop offset="0.22" stop-color="#062743" stop-opacity="0.9"/><stop offset="1" stop-color="#062743" stop-opacity="0.97"/></linearGradient></defs>'
    + `<rect width="${W}" height="${H}" fill="url(#sea)"/>`
    + `<path d="${lp.other}" fill="#2f6f58" stroke="#0a3558" stroke-width="1"/>`
    + `<path d="${lp.home}" fill="#4f9d62" stroke="#0b3a5e" stroke-width="1.6" stroke-linejoin="round"/>`
    + areas + towns
    + `<rect width="${W}" height="300" fill="url(#top)"/>`
    + '<text x="56" y="92" font-size="30" font-weight="800" fill="#7dd3fc" letter-spacing="7">THUNDERSTORM OUTLOOK</text>'
    + `<text x="56" y="172" font-size="68" font-weight="900" fill="#fff">${xml(longDay(date))}</text>`
    + `<text x="56" y="222" font-size="25" font-weight="600" fill="#cfe3f5">Made ${xml(madeWords(made))} · TCM NOVA</text>`
    + `<rect y="1560" width="${W}" height="360" fill="url(#foot)"/>`
    + key + body
    + (logo() ? `<image x="${W - 56 - 118}" y="${H - 46 - 118}" width="118" height="118" href="${logo()}" xlink:href="${logo()}"/>` : '')
    + '</svg>';
}

/* ── making and keeping ─────────────────────────────────────────────────────────────────────────────────────── */
const SAFE_DAY = /^\d{4}-\d{2}-\d{2}$/;
const RUN_ID = /^main-\d{8}T\d{4}Z$/;

export function createOutlook({ novaData, dir, log = () => {} }) {
  const dayFile = (date) => path.join(dir, 'days', `${date}.json`);
  const graphicFile = (date, lead) => path.join(dir, 'graphics', `${date}-d${lead}.svg`);
  const newestRun = () => {
    const id = readJson(path.join(novaData, 'main', 'latest.json'))?.run_id;
    return RUN_ID.test(id || '') ? id : null;
  };

  /** Work a run through: today and the two days after it. Returns what it did, or why it did nothing. */
  function build(runId, { now = new Date(), force = false } = {}) {
    const rd = path.join(novaData, 'main', runId);
    const m = readJson(path.join(rd, 'manifest.json'));
    if (!m || (m.status !== 'published' && m.status !== 'degraded')) return { run_id: runId, skipped: 'the run is not published' };
    if (!ERAS.includes(m.calibration_era)) return { run_id: runId, skipped: 'made before the lightning-checked calibration' };
    const init = Date.parse(m.init_utc), n = m.grid.nx * m.grid.ny;
    const today = ukDate(now);
    const done = [];
    for (let k = 0; k < 3; k += 1) {
      const date = addDays(today, k);
      const dd = (m.days || []).find((d) => d.date === date);
      if (!dd || !dd.fields?.includes('p_thunder')) continue;
      const lead = Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${ukDate(new Date(init))}T12:00:00Z`)) / 864e5);
      if (lead < 0 || lead > 3) continue;
      const stepH = m.step_h || 3, covered = (dd.lead_min || []).length, full = Math.round(24 / stepH);
      const file = readJson(dayFile(date)) || { date, issues: {} };
      if (covered < full / 2) { if (!file.final && Object.keys(file.issues).length) { file.final = true; writeFile(dayFile(date), JSON.stringify(file)); } continue; }
      /* done from this very run already? One made before issues kept `run_made` counts if it is no older than the run */
      const fromThis = (x) => x.run_id === runId && (x.run_made ? x.run_made === m.published_utc : !m.published_utc || Date.parse(x.made_utc) >= Date.parse(m.published_utc));
      if (!force && Object.values(file.issues).some(fromThis)) continue;
      const field = readField(path.join(rd, 'days', date, 'p_thunder.bin'), n);
      if (!field) continue;
      const frames = [];
      for (const lm of dd.lead_min || []) {
        const fr = m.frames.find((f) => f.lead_min === lm);
        const data = fr?.valid ? readField(path.join(rd, 'frames', String(lm), 'p_thunder.bin'), n) : null;
        if (data) frames.push({ valid: fr.valid, data });
      }
      const leadH = (dd.lead_min || []).reduce((s, v) => s + v, 0) / Math.max(1, covered) / 60;
      const a = assess(field, m.grid, { leadH, frames, era: m.calibration_era });
      const w = words(a), made = now.toISOString();
      const issue = {
        date, lead_day: lead, run_id: runId, run_init_utc: m.init_utc, run_made: m.published_utc || null, made_utc: made, whole_day: covered >= full - 1,
        expected: a.expected, level: a.level >= 0 ? LEVELS[a.level].id : null, headline: w.headline, text: w.text,
        peak_pct: a.expected ? pct(a.peak) : Math.round(a.peak * 100), peak_near: a.near, areas: a.names, timing: a.timing,
        area_km2: Object.fromEntries(LEVELS.map((l, q) => [l.id, Math.round(a.area[q])])), graphic: null,
      };
      /* a graphic only when there is a real chance; a day that loses its chance loses that issue's graphic too */
      const gf = graphicFile(date, lead);
      if (a.expected) { writeFile(gf, graphic(a, { date, made, text: w.text })); issue.graphic = `${date}-d${lead}.svg`; }
      else { try { fs.unlinkSync(gf); } catch { /* there was none */ } }
      file.issues[String(lead)] = issue;
      file.final = false;
      file.updated_utc = made;
      writeFile(dayFile(date), JSON.stringify(file));
      done.push(issue);
    }
    if (done.length) {
      const index = readJson(path.join(dir, 'index.json')) || { days: {} };
      for (const i of done) index.days[i.date] = { expected: i.expected, level: i.level, headline: i.headline, peak_pct: i.peak_pct, made_utc: i.made_utc, lead_day: i.lead_day };
      writeFile(path.join(dir, 'index.json'), JSON.stringify(index));
    }
    writeFile(path.join(dir, 'state.json'), JSON.stringify({ run_id: runId, run_made: m.published_utc || null, checked_utc: now.toISOString(), made: done.length }));
    if (done.length) log(`[tcm-outlook] ${runId}: ${done.map((i) => `${i.date} ${i.expected ? i.level : 'nothing'}`).join(', ')}`);
    return { run_id: runId, made: done.length, days: done.map((i) => i.date) };
  }

  /** The newest run, when it has not been worked through yet. A run made again under the same id (a new engine re-runs
      the current cycle) counts as new: its manifest carries the time it was published. */
  function check(now = new Date()) {
    const id = newestRun();
    if (!id) return { skipped: 'no Main Run' };
    const state = readJson(path.join(dir, 'state.json'));
    if (state?.run_id === id && (state.run_made || null) === (readJson(path.join(novaData, 'main', id, 'manifest.json'))?.published_utc || null)) return { run_id: id, skipped: 'done already' };
    try { return build(id, { now }); } catch (e) { log(`[tcm-outlook] ${id}: ${e.message}`); return { run_id: id, error: e.message }; }
  }

  /* the newest issue kept for a day (the one made closest to it) */
  const current = (file) => {
    const leads = Object.keys(file?.issues || {}).map(Number).sort((a, b) => a - b);
    return leads.length ? { ...file.issues[String(leads[0])], final: !!file.final } : null;
  };
  function latest(now = new Date()) {
    const today = ukDate(now), days = [];
    for (let k = 0; k < 3; k += 1) {
      const date = addDays(today, k), cur = current(readJson(dayFile(date)));
      days.push(cur || { date, missing: true });
    }
    const state = readJson(path.join(dir, 'state.json'));
    const m = newestRun() ? readJson(path.join(novaData, 'main', newestRun(), 'manifest.json')) : null;
    return {
      days, run_id: state?.run_id || null, checked_utc: state?.checked_utc || null,
      waiting: days.every((d) => d.missing), waiting_for_model: !!m && !ERAS.includes(m.calibration_era),
      levels: LEVELS.map((l) => ({ id: l.id, name: l.name, from_pct: Math.round(l.from * 100), colour: l.colour })),
      rule: `A graphic is made when the Low area or higher (a ${Math.round(LEVELS[0].from * 100)}% or greater chance of lightning within 10 km at some time in the day) covers at least ${MIN_AREA_KM2.toLocaleString('en-GB')} km² of the UK and Ireland.`,
    };
  }
  function archive() {
    const index = readJson(path.join(dir, 'index.json')) || { days: {} };
    return Object.entries(index.days).map(([date, v]) => ({ date, ...v })).sort((a, b) => (a.date < b.date ? 1 : -1));
  }
  const day = (date) => (SAFE_DAY.test(date) ? readJson(dayFile(date)) : null);
  return { build, check, latest, archive, day, graphicFile };
}

/** Routes under /api/tcm-outlook. `schedule: false` (tests, the preview) makes nothing on a clock; `now` (tests) sets the clock. */
export function mountTcmOutlook(app, opts = {}) {
  const novaData = opts.novaData || process.env.NOVA_DATA || (fs.existsSync('D:/') ? 'D:/TCM-NOVA/data' : path.join(here, 'data', 'tcm-nova'));
  const dir = opts.dir || process.env.TCM_OUTLOOK_DIR || path.join(novaData, '..', 'outlook');
  const o = createOutlook({ novaData, dir, log: opts.log || console.log });
  const safe = (fn) => { try { return fn(); } catch (e) { return { error: e.message }; } };
  const clock = opts.now || (() => new Date());
  app.get('/api/tcm-outlook/latest', (req, res) => {
    safe(() => o.check(clock()));                                   // a run that arrived since the last look is worked through first
    res.set('Cache-Control', 'no-store');
    res.json(o.latest(clock()));
  });
  app.get('/api/tcm-outlook/days', (req, res) => { res.set('Cache-Control', 'no-store'); res.json({ days: o.archive() }); });
  app.get('/api/tcm-outlook/day/:date', (req, res) => {
    const d = o.day(req.params.date);
    if (!d) return res.status(404).json({ error: 'No outlook was made for that day' });
    res.set('Cache-Control', 'no-store');
    return res.json(d);
  });
  app.get('/api/tcm-outlook/graphic/:name', (req, res) => {
    const mt = /^(\d{4}-\d{2}-\d{2})-d([0-3])\.svg$/.exec(req.params.name);
    const f = mt && o.graphicFile(mt[1], mt[2]);
    if (!f || !fs.existsSync(f)) return res.status(404).json({ error: 'No graphic was made for that day' });
    res.set({ 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'no-cache' });
    return fs.createReadStream(f).pipe(res);
  });
  if (opts.schedule !== false) {
    setTimeout(() => safe(() => o.check(clock())), 20000).unref?.();
    setInterval(() => safe(() => o.check(clock())), 120000).unref?.();
  }
  return o;
}
