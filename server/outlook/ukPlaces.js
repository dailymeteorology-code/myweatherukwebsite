/**
 * Where in the UK and Ireland (the outlooks' words, server/tcmOutlook.js): the land of a model's grid, the region each of its
 * cells is in, the regions a risk covers in words, and the town nearest a place. Places are in km on the British National Grid.
 */
import { toBNG, fromBNG } from '../../src/lib/stormArea.js';
import { distanceFrom, landIn, rasterise } from './land.js';

const HOME = new Set(['United Kingdom', 'Ireland', 'Isle of Man', 'Jersey', 'Guernsey']);
const km = (lat, lon) => { const [e, n] = toBNG(lat, lon); return [e / 1000, n / 1000]; };
/* the island of Ireland, lon/lat (the same hand-placed outline NOVA's verification uses) */
const IRELAND = [[-10.9, 51.2], [-6.0, 51.85], [-5.95, 52.3], [-5.35, 54.0], [-5.35, 54.75], [-5.95, 55.3], [-7.3, 55.5], [-8.6, 55.3], [-10.6, 54.3], [-10.9, 51.2]];
/* England-Scotland and England-Wales borders in grid km (NOVA's own lines) */
const BORDER = [[-300, 520], [250, 540], [320, 567], [360, 600], [399, 653], [800, 653]];
const WALES_EAST = [[330, 160], [355, 200], [330, 250], [325, 300], [338, 360], [330, 395]];   // [easting, northing], south to north
const interp = (v, xs, ys) => {
  if (!(v > xs[0])) return ys[0];
  for (let i = 1; i < xs.length; i += 1) if (v <= xs[i]) return ys[i - 1] + ((ys[i] - ys[i - 1]) * (v - xs[i - 1])) / (xs[i] - xs[i - 1]);
  return ys[ys.length - 1];
};
const lineAt = (pts, v, by) => interp(v, pts.map((p) => p[by]), pts.map((p) => p[1 - by]));   // a border's other coordinate (by 0: easting -> northing)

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
  ['Waterford', 52.259, -7.11], ['Westport', 53.8, -9.52], ['Tralee', 52.27, -9.7], ['Letterkenny', 54.95, -7.73], ['Athlone', 53.42, -7.94], ['Wexford', 52.337, -6.463],
  ['Omagh', 54.6, -7.3], ['Douglas', 54.15, -4.48], ['Oban', 56.413, -5.472], ['Wick', 58.44, -3.09], ['Portree', 57.413, -6.196], ['Ullapool', 57.895, -5.16],
  ['Pitlochry', 56.704, -3.73], ['Berwick', 55.77, -2.005], ['Middlesbrough', 54.574, -1.235], ['Scarborough', 54.28, -0.4], ['Blackpool', 53.814, -3.05], ['Kendal', 54.328, -2.746],
  ['Stoke-on-Trent', 53.003, -2.18], ['Shrewsbury', 52.708, -2.754], ['Hereford', 52.056, -2.716], ['Leicester', 52.637, -1.14], ['Peterborough', 52.573, -0.24], ['Northampton', 52.24, -0.9],
  ['Reading', 51.454, -0.973], ['Swindon', 51.558, -1.782], ['Barnstaple', 51.08, -4.06], ['Penzance', 50.118, -5.537], ['Weymouth', 50.614, -2.457], ['Southend', 51.54, 0.71],
  ['Haverfordwest', 51.802, -4.969], ['Builth Wells', 52.149, -3.404], ['St Helier', 49.187, -2.107]].map(([name, lat, lon]) => ({ name, lat, lon, at: km(lat, lon) }));

export const REGIONS = ['northern Scotland', 'southern Scotland', 'Northern Ireland', 'Ireland', 'north-west England', 'north-east England',
  'Wales', 'the Midlands', 'eastern England', 'south-west England', 'central southern England', 'south-east England'];
export const GROUPS = [['Scotland', [0, 1]], ['England', [4, 5, 7, 8, 9, 10, 11]], ['northern England', [4, 5]], ['southern England', [9, 10, 11]]];
function regionOf(e, n, island, republic) {
  if (island) return republic ? 3 : 2;
  if (n > lineAt(BORDER, e, 0)) return n >= 780 ? 0 : 1;
  if (n > 160 && n < 400 && e > 150 && e < lineAt(WALES_EAST, n, 1)) return 6;
  if (n >= 380) return e < 400 ? 4 : 5;
  if (n >= 240) return e < 500 ? 7 : 8;
  if (e >= 500) return n >= 220 ? 8 : 11;
  return e < 380 ? 9 : 10;
}

const GEO = new Map();
/** The outlook's own grid over a model's (`cell` km, a whole number of its cells; `pad` more of them on every side): its size and corner
    in km, its land, the region of each cell of it (-1: none), how far each cell is from the two main islands and those round them (km, up to 160) and `lonLat(x, y)` for a
    place on it. */
export function ukGeo(grid, cell = 4) {
  const key = `${grid.x0}|${grid.y0}|${grid.dx_m}|${grid.nx}|${grid.ny}|${cell}`;
  if (GEO.has(key)) return GEO.get(key);
  const k = Math.max(1, Math.round((cell * 1000) / grid.dx_m)), size = (grid.dx_m * k) / 1000, pad = Math.ceil(150 / size);
  const nx = Math.floor(grid.nx / k) + 2 * pad, ny = Math.floor(grid.ny / k) + 2 * pad;
  const g = { k, nx, ny, pad, cell: size, x0: grid.x0 / 1000 - pad * size, y0: grid.y0 / 1000 - pad * size };
  const toCell = (ring) => ring.map(([e, n]) => [(e - g.x0) / g.cell, (n - g.y0) / g.cell]);
  const all = landIn({ w: -14, s: 48, e: 4, n: 62 }, km, (name) => HOME.has(name));
  const fill = (cs) => { const m = new Uint8Array(nx * ny); for (const c of cs) rasterise(c.polys.map((p) => p.map(toCell)), nx, ny, 1, m); return m; };
  const land = fill(all), eire = fill(all.filter((c) => c.name === 'Ireland')), isle = new Uint8Array(nx * ny), isles = fill(all.filter((c) => c.name !== 'Jersey' && c.name !== 'Guernsey'));
  rasterise([[toCell(IRELAND.map(([lon, lat]) => km(lat, lon)))]], nx, ny, 1, isle);
  const region = new Int8Array(nx * ny).fill(-1), landCells = new Array(REGIONS.length).fill(0);
  for (let r = 0; r < ny; r += 1) for (let c = 0; c < nx; c += 1) {
    const i = r * nx + c;
    if (land[i]) { region[i] = regionOf(g.x0 + (c + 0.5) * g.cell, g.y0 + (r + 0.5) * g.cell, isle[i] === 1, eire[i] === 1); landCells[region[i]] += 1; }
  }
  /* the Channel Islands lie so near to France that areas would run far into it on their account */
  const off = distanceFrom(isles, nx, ny, 160 / g.cell).map((d) => d * g.cell);
  Object.assign(g, { land, region, landCells, off, lonLat: (x, y) => { const [lat, lon] = fromBNG(x * 1000, y * 1000); return [lon, lat]; } });
  GEO.set(key, g);
  return g;
}

/** The regions that have a real part of their ground in `mask` (600 km2, or a fifth of them): { words: in words, the one with the highest
    `by` first (where none has, the region of the highest cell), used: which regions those are }. Those of `without` are left out. */
export function regionsIn(g, mask, by, without = new Set()) {
  const km2 = g.cell * g.cell, inside = new Array(REGIONS.length).fill(0), top = new Array(REGIONS.length).fill(0);
  let peak = 0, at = -1;
  for (let i = 0; i < mask.length; i += 1) {
    const q = g.region[i];
    if (q < 0 || !mask[i] || without.has(q)) continue;
    inside[q] += 1;
    if (by[i] > top[q]) top[q] = by[i];
    if (by[i] > peak) { peak = by[i]; at = i; }
  }
  const hit = REGIONS.map((_, q) => inside[q] * km2 >= 600 || inside[q] / Math.max(1, g.landCells[q]) >= 0.2);
  if (hit.filter(Boolean).length >= 10) return { words: ['much of the UK and Ireland'], used: new Set(REGIONS.keys()) };
  const used = new Set(), names = [];
  for (const [name, members] of GROUPS) if (members.every((q) => hit[q] && !used.has(q))) { names.push([name, Math.max(...members.map((q) => top[q]))]); members.forEach((q) => used.add(q)); }
  hit.forEach((h, q) => { if (h && !used.has(q)) names.push([REGIONS[q], top[q]]); });
  const out = names.sort((a, b) => b[1] - a[1]).map((x) => x[0]);
  if (!out.length && at >= 0) return { words: [REGIONS[g.region[at]]], used: new Set([g.region[at]]) };
  return { words: out.length > 4 ? [...out.slice(0, 3), 'other areas'] : out, used: new Set([...hit.keys()].filter((q) => hit[q])) };
}

/** The town nearest a place (km), { name, lat, lon }, when there is one within 90 km. */
export function townNear(x, y) {
  let best = 90, town = null;
  for (const t of TOWNS) { const d = Math.hypot(t.at[0] - x, t.at[1] - y); if (d < best) { best = d; town = t; } }
  return town;
}
