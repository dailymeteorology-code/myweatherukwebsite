/* MWUK FROST's maps: its runs and frames from the site's own API, and a frame (or a whole day) of a layer drawn as a
   picture over a web map, the same box as TCM NOVA's pictures (lib/tcmApp.js NOVA_BOX), so FROST's view is the same
   map as the TCM models' (17 Dec 2026; it had a map of its own before). Computers: pages/TCMFrost.jsx. Phones:
   components/tcm/TCMScreen.jsx.

   The snow model is made on Model Data's 'uk' grid (Lambert equal-area, 2 km cells counted from the grid's north-west
   corner, cell i spanning [i, i+1]). Its colours are lib/frostKey's and Model Data's own; on a light map the palest
   steps, and the white at the top, would be lost on the pale land, so that map has deeper ones in the same order.
   `light` says which: the key beside the map must ask for the same. */
import { SNOW_RISK_LEVELS, SNOW_RISK_NAMES, cmText } from '@/lib/frostKey';
import { projection } from '@/lib/modelGrids';
import { NOVA_BOX } from '@/lib/tcmApp';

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
    key: CM.map(([v]) => [v, `${v}`]), unit: 'cm', day: 'the snow expected to fall in the day', what: 'the snow expected to fall in the 24 hours to this time' },
  total: { label: 'Total snow', v: 'snow_expected', dark: CM, light: CM_LIGHT, top: 50,
    text: (v) => (v < 0.2 ? 'No snow' : `${cmText(v)} of snow`), short: cmText,
    key: CM.map(([v]) => [v, `${v}`]), unit: 'cm', day: 'the snow expected to fall from the start of the run to the end of the day', what: 'the snow expected to fall from the start of the run to this time' },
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
/** Is the highest value of a field found (nearly) only on high ground, 500 m up or more? */
export function highOnly(f, t) {
  let best = -1, n = 0, high = 0;
  for (let i = 0; i < f.q.length; i++) if (f.q[i] !== 255 && f.q[i] > best) best = f.q[i];
  if (best <= 0) return false;
  for (let i = 0; i < f.q.length; i++) if (f.q[i] === best) { n += 1; if (t.h[i] >= 500) high += 1; }
  return high >= 0.9 * n;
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

/* ── the picture: a box in Web Mercator ── */
export const FROST_BOX = NOVA_BOX;
const D = Math.PI / 180, W = 1000;
const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * D) / 2));
/* each pixel's place on the grid, worked out once: every 8th goes through the projection and the ones between are
   drawn from those (it is smooth: a few metres off at most, against 2 km cells) */
let pixels = null;
function pixelGrid() {
  if (pixels) return pixels;
  const [[latS, lonW], [latN, lonE]] = FROST_BOX, yt = mercY(latN), yb = mercY(latS), NET = 8;
  const H = Math.round((W * (yt - yb)) / ((lonE - lonW) * D));
  const nw = Math.ceil(W / NET) + 1, nh = Math.ceil(H / NET) + 1, nx = new Float64Array(nw * nh), ny = new Float64Array(nw * nh);
  for (let r = 0; r < nh; r++) {
    const lat = (2 * Math.atan(Math.exp(yt - ((r * NET + 0.5) / H) * (yt - yb))) - Math.PI / 2) / D;
    for (let c = 0; c < nw; c++) { const g = P_UK.toGrid(lonW + ((c * NET + 0.5) / W) * (lonE - lonW), lat); nx[r * nw + c] = g[0]; ny[r * nw + c] = g[1]; }
  }
  const gx = new Float32Array(W * H), gy = new Float32Array(W * H);
  for (let py = 0; py < H; py++) {
    const r = Math.floor(py / NET), v = (py - r * NET) / NET;
    for (let px = 0; px < W; px++) {
      const c = Math.floor(px / NET), u = (px - c * NET) / NET, a = r * nw + c, b = a + nw, k = py * W + px;
      gx[k] = (nx[a] * (1 - u) + nx[a + 1] * u) * (1 - v) + (nx[b] * (1 - u) + nx[b + 1] * u) * v;
      gy[k] = (ny[a] * (1 - u) + ny[a + 1] * u) * (1 - v) + (ny[b] * (1 - u) + ny[b + 1] * u) * v;
    }
  }
  pixels = { H, gx, gy };
  return pixels;
}
const toUrl = (cv) => new Promise((ok) => cv.toBlob((b) => ok(b ? URL.createObjectURL(b) : cv.toDataURL()), 'image/png'));
/** A field as a picture over FROST_BOX, in one of the TCM page's two styles (lib/tcmApp.js STYLES): 'outlook', the
    steps drawn smoothly with a darker line where one meets a lower one; 'hires', every 2 km cell as it is.
    { url, box, max } */
export async function frostPicture(f, layer, { style = 'outlook', light = false } = {}) {
  const { H, gx, gy } = pixelGrid(), { q, table } = f;
  const stops = LAYERS[layer][light ? 'light' : 'dark'], rgb = stops.map((s) => hex(s[1])), cells = style === 'hires';
  /* the risk is a level, not an amount: between two cells it is the nearer one's, so one cell at Severe shows as Severe */
  const half = layer === 'risk' ? 0.5 : 1e-4;
  const lv = new Int8Array(W * H).fill(-2);                        // the step at each pixel: -1 below the first, -2 off the model
  for (let k = 0; k < lv.length; k++) {
    if (cells) {
      const x = Math.floor(gx[k]), y = Math.floor(gy[k]);
      if (x < 0 || y < 0 || x >= NX || y >= NY) continue;
      const b = q[y * NX + x];
      if (b !== 255) lv[k] = stepOf(stops, table[b]);
      continue;
    }
    const fx = gx[k] - 0.5, fy = gy[k] - 0.5, x = Math.floor(fx), y = Math.floor(fy);
    if (x < 0 || y < 0 || x >= NX - 1 || y >= NY - 1) continue;
    const i = y * NX + x, b0 = q[i], b1 = q[i + 1], b2 = q[i + NX], b3 = q[i + NX + 1];
    if (b0 === 255 && b1 === 255 && b2 === 255 && b3 === 255) continue;
    const tx = fx - x, ty = fy - y, w0 = (1 - tx) * (1 - ty), w1 = tx * (1 - ty), w2 = (1 - tx) * ty, w3 = tx * ty;
    let s = 0, w = 0;                                              // along the coast: from the land cells alone
    if (b0 !== 255) { s += table[b0] * w0; w += w0; }
    if (b1 !== 255) { s += table[b1] * w1; w += w1; }
    if (b2 !== 255) { s += table[b2] * w2; w += w2; }
    if (b3 !== 255) { s += table[b3] * w3; w += w3; }
    if (w >= 0.5) lv[k] = stepOf(stops, s / w + half);
  }
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d'), img = ctx.createImageData(W, H), px = img.data;
  const under = (k, l) => lv[k] > -2 && lv[k] < l;
  /* a speck a cell or two across is too small for a line round it: it would be all line */
  const broad = (k, l) => lv[k - 4] >= l || lv[k + 4] >= l || lv[k - 4 * W] >= l || lv[k + 4 * W] >= l;
  for (let k = 0; k < lv.length; k++) {
    const l = lv[k];
    if (l < 0) continue;
    const i = k % W, c = rgb[l];
    const edge = !cells && ((i > 0 && under(k - 1, l)) || (i < W - 1 && under(k + 1, l)) || (k >= W && under(k - W, l)) || (k + W < lv.length && under(k + W, l))) && broad(k, l);
    const m = edge ? 0.62 : 1;
    px[k * 4] = c[0] * m; px[k * 4 + 1] = c[1] * m; px[k * 4 + 2] = c[2] * m; px[k * 4 + 3] = edge ? 240 : stops[l][2];
  }
  ctx.putImageData(img, 0, 0);
  return { url: await toUrl(cv), box: FROST_BOX, max: highestIn(f) };
}
