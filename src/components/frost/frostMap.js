/* MWUK FROST's maps: its runs and frames from the site's own API, and a frame (or a whole day) of a layer made ready to be
   drawn as the storm models' maps are, so FROST's view is the same map as theirs (17 Dec 2026; it had a map of its own
   before). Computers: pages/TCMFrost.jsx. Phones: components/tcm/TCMScreen.jsx.

   The snow model is made on Model Data's 'uk' grid (Lambert equal-area, 2 km cells counted from the grid's north-west
   corner, cell i spanning [i, i+1]). Its colours are lib/frostKey's and Model Data's own; on a light map the palest
   steps, and the white at the top, would be lost on the pale land, so that map has deeper ones in the same order.
   `light` says which: the key beside the map must ask for the same. */
import { SNOW_RISK_LEVELS, SNOW_RISK_NAMES, cmText } from '@/lib/frostKey';
import { projection } from '@/lib/modelGrids';
import { AREAS } from '@/lib/stormArea';
import { ready } from '@/lib/outlookPaint';
import { look, steps } from '@/lib/stormLooks';

export const NX = 1042, NY = 970;
const P_UK = projection('uk');

/* the four layers: which frames, and their steps [from, colour, opacity] on a dark map and on a light one */
const CM = [[0.1, '#dfe9f5', 130], [1, '#c3d3f2', 185], [3, '#9fb0ea', 212], [6, '#8a7fe0', 226], [12, '#a35ad2', 236], [25, '#e05cb4', 246], [50, '#ffffff', 255]];
const CM_LIGHT = [[0.1, '#b9d2f0', 215], [1, '#93b7ec', 225], [3, '#6f97e3', 232], [6, '#6f66d6', 238], [12, '#8f43c2', 242], [25, '#cf3a9e', 248], [50, '#6d0f45', 250]];
const CHANCE = [[5, '#dfe9f5', 115], [10, '#c3d3f2', 150], [20, '#9fb0ea', 180], [30, '#7f9be6', 200], [40, '#8a7fe0', 212], [50, '#9a6ee0', 222],
  [60, '#a35ad2', 230], [70, '#c25ac8', 236], [80, '#e05cb4', 242], [90, '#ffffff', 250]];
const CHANCE_LIGHT = [[5, '#c4daf3', 205], [10, '#a9c8f0', 215], [20, '#88aeea', 222], [30, '#6b93e2', 228], [40, '#6f76d9', 234], [50, '#7d5ccf', 238],
  [60, '#8f43c2', 242], [70, '#b23fb2', 246], [80, '#cf3a9e', 248], [90, '#6d0f45', 250]];
const RISK = (a) => SNOW_RISK_LEVELS.map((l, i) => [l.level, l.colour, a[i]]);
const pct = (v) => (v < 1 ? '<1%' : `${Math.round(v)}%`);
export const LAYERS = {
  risk: { label: 'Snow risk', v: 'snow_risk', dark: RISK([165, 200, 222, 238]), light: RISK([225, 232, 238, 244]), top: 4,
    text: (v) => `${SNOW_RISK_NAMES[Math.round(v)] === 'None' ? 'No' : SNOW_RISK_NAMES[Math.round(v)]} snow risk`, short: (v) => SNOW_RISK_NAMES[Math.round(v)],
    key: SNOW_RISK_LEVELS.map((l) => [l.level, l.name]), day: 'the risk over the whole day', what: 'the risk over the 24 hours to this time' },
  chance: { label: 'Chance of snow', v: 'snow_chance', dark: CHANCE, light: CHANCE_LIGHT, top: 100,
    text: (v) => `${pct(v)} chance of snow`, short: pct,
    key: CHANCE.filter((_, i) => i % 2 === 0 || i === CHANCE.length - 1).map(([v]) => [v, `${v}%`]), day: 'the highest chance in any one part of the day', what: 'the chance of snow falling in the hours to this time' },
  day: { label: 'Snow in 24 hours', v: 'snow_24h', dark: CM, light: CM_LIGHT, top: 50,
    text: (v) => (v < 0.2 ? 'No snow' : `${cmText(v)} of snow`), short: cmText,
    key: CM.map(([v]) => [v, `${v}`]), unit: 'cm', day: 'the new snow expected in the day', what: 'the new snow expected in the 24 hours to this time' },
  total: { label: 'Total snow', v: 'snow_expected', dark: CM, light: CM_LIGHT, top: 50,
    text: (v) => (v < 0.2 ? 'No snow' : `${cmText(v)} of snow`), short: cmText,
    key: CM.map(([v]) => [v, `${v}`]), unit: 'cm', day: 'the new snow expected from the start of the run to the end of the day', what: 'the new snow expected from the start of the run to this time' },
};
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const stepOf = (stops, v) => { let k = -1; while (k + 1 < stops.length && v >= stops[k + 1][0]) k++; return k; };
/** A value's colour on a layer, [r, g, b] or null below the first step. */
export function colourOf(layer, v, light) {
  const stops = LAYERS[layer][light ? 'light' : 'dark'], k = stepOf(stops, v);
  return k < 0 ? null : hex(stops[k][1]);
}
/** The layer's key: [{ label, rgb }]. */
export const keyOf = (layer, light) => LAYERS[layer].key.map(([v, label]) => ({ label, rgb: colourOf(layer, v, light) }));

/* ── data ── */
export async function fetchRuns() {
  const r = await fetch('/api/frost/runs', { cache: 'no-cache' });
  if (!r.ok) throw new Error(`MWUK FROST: ${r.status}`);
  return (await r.json()).runs || [];
}
const FRAMES = new Map();
/** One frame of a run: { q (bytes, 255 no data), table (byte -> value) }. Kept, a few dozen at most. */
export function frostFrame(tag, v, lead) {
  const k = `${tag}|${v}|${lead}`;
  if (!FRAMES.has(k)) {
    const p = (async () => {
      const r = await fetch(`/api/modeldata/frames/frost/${tag}/${v}/${lead}`);
      if (!r.ok) throw new Error(`frame ${v} T+${lead}: ${r.status}`);
      const buf = await r.arrayBuffer();
      const n = new DataView(buf).getUint32(0, true);
      const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
      const q = new Uint8Array(buf, 4 + n, head.nx * head.ny);
      const sq = head.scale === 'sqrt', f = sq ? Math.sqrt : (x) => x, lo = f(Math.max(head.lo, 0)), hi = f(head.hi);
      const table = new Float32Array(256);
      for (let b = 0; b < 255; b++) { const x = lo + (b / 254) * (hi - lo); table[b] = sq ? x * x : x; }
      table[255] = NaN;
      return { q, table };
    })();
    FRAMES.set(k, p);
    p.catch(() => FRAMES.delete(k));
    while (FRAMES.size > 60) FRAMES.delete(FRAMES.keys().next().value);
  }
  return FRAMES.get(k);
}
/** The highest of several frames of one layer, cell by cell. */
async function highestOf(tag, v, leads) {
  const fs = await Promise.all(leads.map((L) => frostFrame(tag, v, L)));
  if (fs.length === 1) return fs[0];
  const { table } = fs[0], q = Uint8Array.from(fs[0].q);
  for (const f of fs.slice(1)) {
    /* bytes mean the same in every frame of a layer; should two differ, the nearest byte of the first's scale */
    let to = null;
    if (f.table[254] !== table[254] || f.table[0] !== table[0]) {
      to = new Uint8Array(256);
      for (let b = 0, k = 0; b < 255; b++) { while (k < 254 && table[k] < f.table[b]) k++; to[b] = k; }
      to[255] = 255;
    }
    for (let i = 0; i < q.length; i++) {
      const b = to ? to[f.q[i]] : f.q[i];
      if (b !== 255 && (q[i] === 255 || b > q[i])) q[i] = b;
    }
  }
  return { q, table };
}
/** What is on show: a layer at one time (`lead`), or for a whole day (from frostModel runDays). */
export function frostField(tag, layer, { lead = null, day = null }) {
  const v = LAYERS[layer].v;
  if (day) return layer === 'chance' ? highestOf(tag, v, day.leads) : frostFrame(tag, v, day.end);
  return frostFrame(tag, v, lead);
}
/** The highest value anywhere in a field, and where: { v, lat, lon } (v 0 where there is none). */
export function highestIn(f) {
  let best = -1, at = -1;
  for (let i = 0; i < f.q.length; i++) { const b = f.q[i]; if (b !== 255 && b > best) { best = b; at = i; } }
  if (at < 0) return { v: 0, lat: 0, lon: 0 };
  const [lon, lat] = P_UK.fromGrid((at % NX) + 0.5, Math.floor(at / NX) + 0.5);
  return { v: f.table[best], lat, lon };
}
/** What a day's risk map comes to: { risk, spot, high }. `risk`: the highest level at least 500 km2 of ground has, which names the day as it
    does on the storm map (one hill does not name a day); `spot`: the highest anywhere; `high`: is it found (nearly) only 500 m up or more?
    f: the day's risk; t: the ground's heights, or null. */
const NAMES_KM2 = 500;
export function riskOver(f, t) {
  const n = new Array(5).fill(0), up = new Array(5).fill(0), level = Array.from(f.table, (v) => (v >= 0.5 ? Math.min(4, Math.round(v)) : 0));
  for (let i = 0; i < f.q.length; i++) {
    const lv = level[f.q[i]], high = lv > 0 && !!t && t.h[i] >= 500;
    for (let q = lv; q >= 1; q--) { n[q] += 1; if (high) up[q] += 1; }
  }
  let spot = 4, risk = 4;
  while (spot && !n[spot]) spot -= 1;
  while (risk && n[risk] * 4 < NAMES_KM2) risk -= 1;
  const q = risk || spot;
  return { risk, spot, high: q > 0 && !!t && up[q] >= 0.9 * n[q] };
}
/** The cell at a place: its index into the grid, or -1. */
export function cellAt(lat, lon) {
  const [gx, gy] = P_UK.toGrid(lon, lat), x = Math.floor(gx), y = Math.floor(gy);
  return x < 0 || y < 0 || x >= NX || y >= NY ? -1 : y * NX + x;
}
/** A field's value at a place: null off the model's land. */
export function valueAt(f, lat, lon) {
  const i = cellAt(lat, lon), b = i < 0 ? 255 : f.q[i];
  return b === 255 ? null : f.table[b];
}
let terrainP = null;
/** The ground: { nx, ny, h (Int16Array, m) }. */
export function loadTerrain() {
  terrainP ||= (async () => {
    const r = await fetch('/api/frost/terrain');
    if (!r.ok) throw new Error(`terrain: ${r.status}`);
    const buf = await r.arrayBuffer();
    const n = new DataView(buf).getUint32(0, true);
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
    return { ...head, h: new Int16Array(buf.slice(4 + n, 4 + n + 2 * head.nx * head.ny)) };
  })();
  terrainP.catch(() => { terrainP = null; });
  return terrainP;
}

/* ── drawn: as every storm map is (lib/outlookPaint.js, components/tcm/outlookLayer.js) ── */
const AREA = { ...AREAS.uk, project: (lat, lon) => { const [x, y] = P_UK.toGrid(lon, lat); return [x * 2000, (NY - y) * 2000]; }, rim: 4e3 };
const GRID = { crs: 'frost', area: AREA, x0: 0, y0: 0, dx_m: 2000, nx: NX, ny: NY };
/* the hills hold much of the snow, on ground a few km across: less smoothing than a storm's chance has */
const SOFT = { broad: [18, 500], outlook: [2.6, 24], hires: [0, 0] };
const LOOKS = new Map();
/** A layer's look (lib/stormLooks.js) on a dark map or on a light one. */
export function snowLook(layer, light = false) {
  const id = `snow-${layer}-${light ? 'light' : 'dark'}`;
  if (!LOOKS.has(id)) {
    const stops = LAYERS[layer][light ? 'light' : 'dark'], colours = stops.map((s) => hex(s[1])), strengths = stops.map((s) => s[2] / 255);
    const more = { id, strengths, soft: SOFT };
    /* the risk is a level, not an amount: half way between two cells it is the nearer one's, and it has no colours in between */
    if (layer === 'risk') LOOKS.set(id, look((v) => (v !== v ? NaN : v >= 1 ? v + 0.5 : 0), colours, [], { ...more, colourAt: (x) => { const k = Math.min(colours.length, Math.floor(x)) - 1; return k < 0 ? null : [...colours[k], strengths[k] * 255]; } }));
    else LOOKS.set(id, look(steps(stops.map((s) => s[0])), colours, [], more));
  }
  return LOOKS.get(id);
}
/** A field made ready to be drawn, in one of the styles (lib/outlookPaint.js STYLES). */
export function frostReady(f, layer, { style = 'outlook', light = false } = {}) {
  const raw = new Float32Array(NX * NY);
  for (let y = 0; y < NY; y++) for (let x = 0, i = y * NX, o = (NY - 1 - y) * NX; x < NX; x++, i++, o++) raw[o] = f.table[f.q[i]];      // row 0 = south
  return ready(raw, GRID, snowLook(layer, light), { style });
}
