/* MWUK FROST's maps: its runs and frames from the site's own API, and a frame (or a whole day) of a layer made ready to be
   drawn as the storm models' maps are, so FROST's view is the same map as theirs (17 Dec 2026; it had a map of its own
   before). Computers: pages/TCMFrost.jsx. Phones: components/tcm/TCMScreen.jsx. What the layers are: frostLayers.js.

   Two regions (24 Dec 2026): the UK and Ireland on Model Data's 'uk' grid (Lambert equal-area, 2 km cells counted from the grid's
   north-west corner, cell i spanning [i, i+1]) and Europe at 5 km on the storm map's own ground (EPSG:3035). A run brings along the
   air over Europe at 10 km, which both regions show. On a light map the palest steps, and the white at the top, would be lost
   on the pale land, so that map has deeper ones in the same order. `light` says which: the key beside the map must ask for the same. */
import { projection } from '@/lib/modelGrids';
import { AREAS, fromETRS, toETRS } from '@/lib/stormArea';
import { ready } from '@/lib/outlookPaint';
import { reach } from '@/lib/reach';
import { look, scaleLook, steps } from '@/lib/stormLooks';
import { LAYERS, countOf } from './frostLayers';

export { LAYERS };
const H = 3600e3, P_UK = projection('uk');

/* the maps' grids. cell(lat, lon) -> [column, row] from the north-west corner; place(column, row) -> [lat, lon] */
const ofEurope = (id, nx, ny, dx) => ({ id, nx, ny, km2: (dx / 1000) ** 2, grid: { crs: 'EPSG:3035', x0: 2400000, y0: 1300000, dx_m: dx, nx, ny },
  cell: (lat, lon) => { const [x, y] = toETRS(lat, lon); return [(x - 2400000) / dx, ny - (y - 1300000) / dx]; }, place: (gx, gy) => fromETRS(2400000 + gx * dx, 1300000 + (ny - gy) * dx) });
const SHEETS = {
  uk: { id: 'uk', nx: 1042, ny: 970, km2: 4, grid: { crs: 'frost', area: { ...AREAS.uk, project: (lat, lon) => { const [x, y] = P_UK.toGrid(lon, lat); return [x * 2000, (970 - y) * 2000]; }, rim: 4e3 }, x0: 0, y0: 0, dx_m: 2000, nx: 1042, ny: 970 },
    cell: (lat, lon) => P_UK.toGrid(lon, lat), place: (gx, gy) => { const [lon, lat] = P_UK.fromGrid(gx, gy); return [lat, lon]; } },
  eu: ofEurope('eu', 1020, 840, 5000),
  air: ofEurope('air', 510, 420, 10000),
};
/* a region's own maps, and the ground (km²) a level needs to name a day there, as on the storm maps: one hill does not name a day */
const REGIONS = { uk: { sheet: 'uk', names: 500 }, europe: { sheet: 'eu', names: 2500 } };
const sheetOf = (region) => SHEETS[REGIONS[region].sheet];

/* ── data ── */
/** A region's runs, newest first, each knowing its region. */
export async function fetchRuns(region = 'uk') {
  const r = await reach(`/api/frost/runs${region === 'europe' ? '?region=eu' : ''}`, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`MWUK FROST: ${r.status}`);
  return ((await r.json()).runs || []).map((x) => ({ ...x, region }));
}
/** Runs of the first MWUK FROST (before 24 Dec 2026) had these four maps alone. */
const FIRST = new Set(['snow_risk', 'snow_chance', 'snow_24h', 'snow_expected']);
/* where a layer of a run is: the run's own maps, or those of the air it came with */
const sourceOf = (run, l) => (l.air ? run.air && { ...run.air, part: 'air' } : { ...run, part: REGIONS[run.region].sheet });
const leadsOf = (src, v) => (!src ? [] : !src.fields ? (FIRST.has(v) ? src.leads : []) : src.fields[v] === true ? src.leads : src.fields[v] || []);
/** Whether a run has a layer. */
export const inRun = (run, layer) => !!run && (LAYERS[layer].still ? !!run.fields : leadsOf(sourceOf(run, LAYERS[layer]), LAYERS[layer].v).length > 0);

const tableOf = ({ lo, hi, sq }) => {
  const f = sq ? Math.sqrt : (x) => x, a = f(Math.max(lo, sq ? 0 : -Infinity)), b = f(hi), t = new Float32Array(256);
  for (let k = 0; k < 255; k++) { const x = a + (k / 254) * (b - a); t[k] = sq ? x * x : x; }
  t[255] = NaN;
  return t;
};
const FRAMES = new Map();
let held = 0;                                             // cells kept, a byte each
/* one frame: { q (bytes, 255 no data), table (byte -> value), lo, hi, sq, sheet } */
function frame(src, v, lead) {
  const k = `${src.part}|${src.tag}|${src.created}|${v}|${lead}`;
  if (!FRAMES.has(k)) {
    const sheet = SHEETS[src.part], cells = sheet.nx * sheet.ny;
    const p = (async () => {
      const r = await reach(src.fields ? `/api/frost/frame/${src.part}/${src.tag}/${v}/${lead}?v=${Date.parse(src.created) / 1000 | 0}` : `/api/modeldata/frames/frost/${src.tag}/${v}/${lead}`);
      if (!r.ok) throw new Error(`frame ${v} T+${lead}: ${r.status}`);
      const buf = await r.arrayBuffer(), n = new DataView(buf).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
      if (head.nx !== sheet.nx || head.ny !== sheet.ny) throw new Error('This map could not be read');
      const scale = { lo: head.lo, hi: head.hi, sq: head.scale === 'sqrt' };
      return { q: new Uint8Array(buf, 4 + n, cells), table: tableOf(scale), ...scale, sheet };
    })();
    p.cells = cells; held += cells;
    FRAMES.set(k, p);
    p.catch(() => { if (FRAMES.delete(k)) held -= cells; });
    for (const [old, x] of FRAMES) { if (held <= 45e6 || FRAMES.size < 9) break; FRAMES.delete(old); held -= x.cells; }
  }
  return FRAMES.get(k);
}
/* a day made of its times, cell by cell. how: 'max', 'min', 'most' (the most ingredients), 'sum' or 'mean' */
function together(fs, how) {
  const [first] = fs, n = first.q.length;
  if (fs.length === 1) return first;
  if (how === 'sum' || how === 'mean') {
    const s = new Float32Array(n), c = new Uint8Array(n);
    for (const f of fs) for (let i = 0; i < n; i++) { const b = f.q[i]; if (b !== 255) { s[i] += f.table[b]; c[i] += 1; } }
    const scale = how === 'sum' ? { lo: first.lo, hi: first.hi * 3, sq: first.sq } : { lo: first.lo, hi: first.hi, sq: first.sq };
    const w = scale.sq ? Math.sqrt : (x) => x, a = w(scale.lo), k = 254 / (w(scale.hi) - a), q = new Uint8Array(n).fill(255);
    for (let i = 0; i < n; i++) if (c[i]) q[i] = Math.max(0, Math.min(254, Math.round((w(how === 'sum' ? s[i] : s[i] / c[i]) - a) * k)));
    return { q, table: tableOf(scale), ...scale, sheet: first.sheet };
  }
  const q = Uint8Array.from(first.q), rank = new Int16Array(256);          // a byte's place in the order asked for; none is below all
  for (let b = 0; b < 255; b++) rank[b] = how === 'min' ? 255 - b : how === 'most' ? 1 + countOf(first.table[b]) * 256 + b : b + 1;
  for (const f of fs.slice(1)) for (let i = 0; i < n; i++) if (rank[f.q[i]] > rank[q[i]]) q[i] = f.q[i];
  return { ...first, q };
}
const nearest = (leads, at, t) => leads.reduce((a, b) => (Math.abs(at(b) - t) < Math.abs(at(a) - t) ? b : a));
/** What is on show: a layer of a run at one time (`lead`), or for a whole day (from frostModel runDays). The air's maps are taken at the same
    hour of the clock: its run may be an earlier one. */
export async function frostField(run, layer, { lead = null, day = null }) {
  const l = LAYERS[layer];
  if (l.still) return loadTerrain(run.region).then((t) => t.field);
  const src = sourceOf(run, l), all = leadsOf(src, l.v), at = (L) => Date.parse(src.run) + L * H, on = (L) => Date.parse(run.run) + L * H;
  if (!all.length) throw new Error(`Not in this run: ${l.label}`);
  const one = (t, within) => { const L = nearest(all, at, t); if (Math.abs(at(L) - t) > within * H) throw new Error(`Not in this run: ${l.label}`); return frame(src, l.v, L); };
  if (l.day === 'noon') return one(day ? Date.parse(`${day.date}T12:00:00Z`) : on(lead), 30);              // the same all day: kept once a day
  if (!day) return one(on(lead), 3.1);
  if (l.day === 'end') return one(on(day.end), 3.1);
  const use = all.filter((L) => at(L) > on(day.from) + 1 && at(L) <= on(day.end) + 1);
  if (!use.length) throw new Error(`Not in this run: ${l.label}`);
  return together(await Promise.all(use.map((L) => frame(src, l.v, L))), l.day);
}
/* a field's value in a cell */
const valueIn = (f, i) => (f.a ? f.a[i] : f.table[f.q[i]]);
/** The highest value anywhere in a field, and where: { v, lat, lon } (v 0 where there is none). What the map's edge fades out is left out. */
export function highestIn(f) {
  const { nx, ny, grid, id } = f.sheet, r = id === 'uk' ? 0 : Math.round(AREAS.europe.rim / grid.dx_m / 2);
  let best = -Infinity, at = -1;
  for (let y = r; y < ny - r; y++) for (let x = r, i = y * nx + r; x < nx - r; x++, i++) { const v = valueIn(f, i); if (v > best) { best = v; at = i; } }
  if (at < 0) return { v: 0, lat: 0, lon: 0 };
  const [lat, lon] = f.sheet.place((at % nx) + 0.5, Math.floor(at / nx) + 0.5);
  return { v: best, lat, lon };
}
/** What a day's risk map comes to: { risk, spot, high }. `risk`: the highest level that enough ground has (REGIONS), which names the day as it
    does on the storm map; `spot`: the highest anywhere; `high`: is it found (nearly) only 500 m up or more?
    f: the day's risk; t: the ground's heights, or null. */
export function riskOver(f, t) {
  const least = REGIONS[f.sheet.id === 'eu' ? 'europe' : 'uk'].names;
  const n = new Array(5).fill(0), up = new Array(5).fill(0), level = Array.from(f.table, (v) => (v >= 0.5 ? Math.min(4, Math.round(v)) : 0));
  for (let i = 0; i < f.q.length; i++) {
    const lv = level[f.q[i]], high = lv > 0 && !!t && t.h[i] >= 500;
    for (let q = lv; q >= 1; q--) { n[q] += 1; if (high) up[q] += 1; }
  }
  let spot = 4, risk = 4;
  while (spot && !n[spot]) spot -= 1;
  while (risk && n[risk] * f.sheet.km2 < least) risk -= 1;
  const q = risk || spot;
  return { risk, spot, high: q > 0 && !!t && up[q] >= 0.9 * n[q] };
}
/* the cell of a map a place is in: its index into the grid, or -1 */
function cellAt(sheet, lat, lon) {
  const [gx, gy] = sheet.cell(lat, lon), x = Math.floor(gx), y = Math.floor(gy);
  return x < 0 || y < 0 || x >= sheet.nx || y >= sheet.ny ? -1 : y * sheet.nx + x;
}
/** A field's value at a place: null where it has none (most maps are of the land alone). */
export function valueAt(f, lat, lon) {
  const i = cellAt(f.sheet, lat, lon), v = i < 0 ? NaN : valueIn(f, i);
  return Number.isFinite(v) ? v : null;
}
const grounds = new Map();
/** A region's ground: { h (Int16Array, m, 0 at sea), field (to be drawn), at(lat, lon) }. */
export function loadTerrain(region = 'uk') {
  if (!grounds.has(region)) {
    const p = (async () => {
      const r = await reach(`/api/frost/terrain${region === 'europe' ? '?region=eu' : ''}`);
      if (!r.ok) throw new Error(`terrain: ${r.status}`);
      const buf = await r.arrayBuffer(), n = new DataView(buf).getUint32(0, true), sheet = sheetOf(region), h = new Int16Array(buf.slice(4 + n, 4 + n + 2 * sheet.nx * sheet.ny));
      return { h, field: { a: Float32Array.from(h, (z) => (z ? z : NaN)), sheet }, at: (lat, lon) => { const i = cellAt(sheet, lat, lon); return i < 0 ? 0 : h[i]; } };
    })();
    grounds.set(region, p);
    p.catch(() => grounds.delete(region));
  }
  return grounds.get(region);
}

/* ── drawn: as every storm map is (lib/outlookPaint.js, components/tcm/outlookLayer.js) ── */
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const stopsOf = (l, light) => l[light ? 'light' : 'dark'];
/* the hills hold much of the snow, on ground a few km across: less smoothing than a storm's chance has */
const SOFT = { uk: { broad: [18, 500], outlook: [2.6, 24], hires: [0, 0] }, eu: { broad: [40, 4000], outlook: [6, 150], hires: [0, 0] }, air: { broad: [40, 4000], outlook: [11, 1200], hires: [0, 0] } };
const LOOKS = new Map();
/** A layer's look (lib/stormLooks.js) on a dark map or on a light one, on one of the grids. */
export function snowLook(layer, light = false, sheet = 'uk') {
  const l = LAYERS[layer], id = l.smooth ? `snow-${layer}` : `snow-${layer}-${light ? 'light' : 'dark'}-${sheet}`;
  if (!LOOKS.has(id)) {
    let made;
    if (l.smooth) made = { ...scaleLook(l.stops, l.of), id };
    else {
      const stops = stopsOf(l, light), colours = stops.map((s) => hex(s[1])), strengths = stops.map((s) => s[2] / 255), more = { id, strengths, soft: SOFT[sheet] };
      /* a level or a kind, not an amount: half way between two cells it is the nearer one's, and it has no colours in between. Where nothing
         falls there is no kind at all, so that snow does not turn to rain along its edge */
      if (l.nearest) made = look((v) => (v !== v ? NaN : v >= 1 ? v + 0.5 : l.bare ? NaN : 0), colours, [], { ...more, colourAt: (x) => { const k = Math.min(colours.length, Math.floor(x)) - 1; return k < 0 ? null : [...colours[k], strengths[k] * 255]; } });
      else { const place = steps(stops.map((s) => (l.of ? s[0] - 0.5 : s[0]))); made = look(l.of ? (v) => place(l.of(v)) : place, colours, [], more); }
    }
    LOOKS.set(id, made);
  }
  return LOOKS.get(id);
}
/** A field made ready to be drawn, in one of the styles (lib/outlookPaint.js STYLES). */
export function frostReady(f, layer, { style = 'outlook', light = false } = {}) {
  const { nx, ny, grid, id } = f.sheet, raw = new Float32Array(nx * ny);
  for (let y = 0; y < ny; y++) for (let x = 0, i = y * nx, o = (ny - 1 - y) * nx; x < nx; x++, i++, o++) raw[o] = f.a ? f.a[i] : f.table[f.q[i]];      // row 0 = south
  return ready(raw, grid, snowLook(layer, light, id), { style });
}
/** A value's colour on a layer: [r, g, b], or null where it has none. */
export function colourOf(layer, v, light) {
  const l = LAYERS[layer];
  if (l.smooth) { const lk = snowLook(layer), c = lk.colourAt(lk.place(v)); return c && c[3] > 20 ? c.slice(0, 3).map(Math.round) : null; }
  const stops = stopsOf(l, light), x = l.of ? l.of(v) : v;
  let k = -1;
  while (k + 1 < stops.length && x >= stops[k + 1][0]) k++;
  return k < 0 ? null : hex(stops[k][1]);
}
const tidyNumber = (v) => String(v).replace('-', '−');
/** The layer's key: [{ label, rgb, a (how strongly it is painted, on a smooth scale) }], and the unit to write after them. */
export function keyOf(layer, light) {
  const l = LAYERS[layer];
  if (l.smooth) return l.stops.filter(([, c]) => c[3] > 0).map(([v, c]) => ({ label: tidyNumber(v), rgb: c.slice(0, 3), a: Math.min(1, c[3] / 190) }));
  const stops = stopsOf(l, light), key = l.key || (l.percent ? stops.filter((_, i) => stops.length < 8 || i % 2 === 0 || i === stops.length - 1).map(([v]) => [v, `${v}%`]) : stops.map(([v]) => [v, `${v}`]));
  return key.map(([v, label]) => { const s = stops.find(([x]) => x === v); return { label, rgb: hex(s[1]) }; });
}
/** What the key's numbers are in: nothing where each says it itself. */
export const unitOf = (layer) => LAYERS[layer].unit || null;
