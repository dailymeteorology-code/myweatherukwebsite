/**
 * Where in Europe (the outlooks' words and the part of the map they show, server/tcmOutlook.js): the country of each cell of a model's
 * grid, the parts of countries a risk covers in words, the place nearest its highest chance, and the frame round the main event (24 Dec
 * 2026, the user: "introduce a European graphic, but have it only show in the broad region where the thunderstorm event is happening").
 *
 * Countries and places are the ones the graphic itself is drawn with (public/geo/europe-countries.json, europe-cities.json). Places are in
 * km on ETRS89 / LAEA Europe, the storm model's own map.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromETRS, toETRS } from '../../src/lib/stormArea.js';
import { ASPECT, eventFrame, groundCounts, latitude as back, mercator } from '../../src/lib/europeFrame.js';
import { distanceFrom, rasterise } from '../../src/lib/landGrid.js';

const GEO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'geo');
const read = (f) => JSON.parse(fs.readFileSync(path.join(GEO, f), 'utf8'));
const km = (lat, lon) => { const [x, y] = toETRS(lat, lon); return [x / 1000, y / 1000]; };
const RAD = Math.PI / 180;

let LANDS = null, PLACES = null;
/** Every country on the graphic's map: [{ name, polys: [[ring, …holes]] }], rings of [lon, lat]. */
export function lands() {
  if (!LANDS) {
    const j = read('europe-countries.json');
    const lines = j.arcs.map((a) => { let x = 0, y = 0; const out = []; for (let i = 0; i < a.length; i += 2) { x += a[i]; y += a[i + 1]; out.push([x * j.scale, y * j.scale]); } return out; });
    const ring = (r) => r.flatMap((n, i) => { const l = n >= 0 ? lines[n] : [...lines[~n]].reverse(); return i ? l.slice(1) : l; });
    LANDS = j.countries.map((c) => ({ name: c.name, polys: c.polys.map((p) => p.map(ring)) }));
  }
  return LANDS;
}
function places() {
  PLACES ||= read('europe-cities.json').rows.map(([name, lon, lat, people]) => ({ name, lat, lon, people, at: km(lat, lon) }));
  return PLACES;
}

/* how a country is called in a sentence, where that is not its name */
const SAY = { 'United Kingdom': 'the UK', Netherlands: 'the Netherlands', 'Bosnia and Herzegovina': 'Bosnia', 'United Arab Emirates': 'the UAE', 'Faroe Islands': 'the Faroe Islands', 'Isle of Man': 'the Isle of Man' };
const PARTS_FROM_KM2 = 60000;                         // a smaller country is named whole
/* the direction of (x, y) from a country's middle: one word, or two where it is about as much one as the other */
function way(x, y) {
  const ns = y > 0 ? 'north' : 'south', ew = x > 0 ? 'east' : 'west', X = Math.abs(x), Y = Math.abs(y);
  return Math.min(X, Y) >= 0.58 * Math.max(X, Y) ? `${ns}-${ew}` : Y > X ? ns : ew;
}

/* each country's ground, middle and reach (degrees; longitudes as wide as they are there), all of it, also what is off the model's map */
let SPAN = null;
function spans() {
  if (SPAN) return SPAN;
  const step = 0.25, w = -45, s = 9, nx = 900, ny = 292, of = new Int16Array(nx * ny);
  lands().forEach((c, i) => rasterise(c.polys.map((p) => p.map((r) => r.map(([x, y]) => [(x - w) / step, (y - s) / step]))), nx, ny, i + 1, of));
  const sum = lands().map(() => ({ n: 0, x: 0, y: 0 }));
  const each = (f) => { for (let r = 0; r < ny; r += 1) { const lat = s + (r + 0.5) * step, c = Math.cos(lat * RAD); for (let q = 0; q < nx; q += 1) { const i = of[r * nx + q]; if (i) f(sum[i - 1], w + (q + 0.5) * step, lat, c); } } };
  each((t, lon, lat, c) => { t.n += c; t.x += lon * c; t.y += lat * c; });
  for (const t of sum) { t.x /= t.n || 1; t.y /= t.n || 1; t.sx = 0; t.sy = 0; }
  each((t, lon, lat, c) => { t.sx += c * ((lon - t.x) * c) ** 2; t.sy += c * (lat - t.y) ** 2; });
  SPAN = sum.map((t) => ({ km2: t.n * (step * 111.2) ** 2, x: t.x, y: t.y, sx: Math.sqrt(t.sx / (t.n || 1)) || 0.1, sy: Math.sqrt(t.sy / (t.n || 1)) || 0.1 }));
  return SPAN;
}

const MADE = new Map();
/** The outlook's own grid over a model's on EPSG:3035: its size and corner in km, its land, the country of each cell (0: none, else its
    number in lands() + 1), how far each cell is from land (km, up to 400), its latitude and longitude, and `lonLat(x, y)`. */
export function euGeo(grid) {
  const key = `${grid.x0}|${grid.y0}|${grid.dx_m}|${grid.nx}|${grid.ny}`;
  if (MADE.has(key)) return MADE.get(key);
  const { nx, ny } = grid, cell = grid.dx_m / 1000, g = { k: 1, nx, ny, pad: 0, cell, x0: grid.x0 / 1000, y0: grid.y0 / 1000 };
  const country = new Int16Array(nx * ny), land = new Uint8Array(nx * ny), lat = new Float32Array(nx * ny), lon = new Float32Array(nx * ny);
  const list = lands(), sahara = list.findIndex((c) => c.name === 'Western Sahara') + 1, morocco = list.findIndex((c) => c.name === 'Morocco') + 1;
  list.forEach((c, i) => rasterise(c.polys.map((p) => p.map((r) => r.map(([x, y]) => { const [e, n] = km(y, x); return [(e - g.x0) / cell, (n - g.y0) / cell]; }))), nx, ny, i + 1, country));
  for (let r = 0; r < ny; r += 1) for (let c = 0; c < nx; c += 1) {
    const i = r * nx + c, [a, b] = fromETRS(grid.x0 + (c + 0.5) * grid.dx_m, grid.y0 + (r + 0.5) * grid.dx_m);
    lat[i] = a; lon[i] = b;
    if (country[i] === morocco && a < 27.667) country[i] = sahara;       // the source has only its eastern strip apart
    land[i] = country[i] ? 1 : 0;
  }
  const off = distanceFrom(land, nx, ny, 400 / cell).map((d) => d * cell);
  Object.assign(g, { country, land, lat, lon, off, lonLat: (x, y) => { const [a, b] = fromETRS(x * 1000, y * 1000); return [b, a]; } });
  MADE.set(key, g);
  return g;
}

/** The countries that have a real part of their ground in `mask` (2,500 km2, or a fifth of them; the smallest, such as Liechtenstein, only where
    there is no other and none has been named), a larger one with the part of it where it is not the whole: { words: in words, the one with most of `by` first, used:
    the names of those in the words }. Those of `without` are left out. */
export function countriesIn(g, mask, by, without = new Set()) {
  const km2 = g.cell * g.cell, list = lands(), span = spans(), hit = new Map();
  for (let i = 0; i < mask.length; i += 1) {
    const q = g.country[i];
    if (!mask[i] || !q || without.has(list[q - 1].name)) continue;
    let h = hit.get(q);
    if (!h) { h = { q, n: 0, by: 0, x: 0, y: 0, xx: 0, yy: 0 }; hit.set(q, h); }
    const s = span[q - 1], x = ((g.lon[i] - s.x) * Math.cos(g.lat[i] * RAD)) / s.sx, y = (g.lat[i] - s.y) / s.sy;
    h.n += 1; h.by += by[i]; h.x += x; h.y += y; h.xx += x * x; h.yy += y * y;
  }
  const all = [...hit.values()].sort((a, b) => b.by - a.by), enough = all.filter((h) => { const own = span[h.q - 1].km2; return h.n * km2 >= 2500 || (own >= 1000 && h.n * km2 >= 0.2 * own); });
  const said = enough.length || without.size ? enough : all.slice(0, 1), named = said.map((h) => {
    const s = span[h.q - 1], name = list[h.q - 1].name, say = SAY[name] || name, x = h.x / h.n, y = h.y / h.n;
    if (s.km2 < PARTS_FROM_KM2) return say;
    /* the map has only the west of these two */
    if (name === 'Russia' || name === 'Kazakhstan') return `${say} (${name === 'Russia' && s.y + y * s.sy < 51 ? 'south-west' : 'west'})`;
    if (h.n * km2 >= 0.5 * s.km2) return say;
    if (Math.sqrt(Math.max(0, h.xx / h.n - x * x) + Math.max(0, h.yy / h.n - y * y)) >= 1.15) return say;      // here and there all over it
    if (Math.hypot(x, y) < 0.45) return `${say} (centre)`;
    return `${say} (${way(x, y)})`;
  });
  return { words: named.length > 5 ? [...named.slice(0, 4), 'other countries'] : named, used: new Set(said.map((h) => list[h.q - 1].name)) };
}

/** The names of the countries an area (a mask) lies on in a part of the map ([west, south, east, north]) and some way round it, by at least a
    few cells or a twentieth of the country. */
export function landsUnder(g, mask, [w, s, e, n_]) {
  const km2 = g.cell * g.cell, n = new Map(), list = lands(), span = spans(), dx = 0.55 * (e - w), dy = 0.3 * (n_ - s);
  for (let i = 0; i < mask.length; i += 1) {
    if (mask[i] && g.country[i] && g.lon[i] > w - dx && g.lon[i] < e + dx && g.lat[i] > s - dy && g.lat[i] < n_ + dy) n.set(g.country[i], (n.get(g.country[i]) || 0) + km2);
  }
  return [...n].filter(([q, a]) => a >= 600 || a >= 0.05 * span[q - 1].km2).map(([q]) => list[q - 1].name).sort();
}

const PEOPLE = new Map();
/** How much people's country each cell is: 1 near a city of 100,000 or several towns, falling off over some 60 km, 0 far from any. */
export function peopleNear(g) {
  if (PEOPLE.has(g)) return PEOPLE.get(g);
  const out = new Float32Array(g.nx * g.ny), far = 180, S = 2 * 60 * 60;
  for (const p of places()) {
    const w = Math.min(1, Math.sqrt(p.people / 100)), x = (p.at[0] - g.x0) / g.cell - 0.5, y = (p.at[1] - g.y0) / g.cell - 0.5, r = far / g.cell;
    for (let j = Math.max(0, Math.ceil(y - r)); j <= Math.min(g.ny - 1, y + r); j += 1) for (let i = Math.max(0, Math.ceil(x - r)); i <= Math.min(g.nx - 1, x + r); i += 1) {
      out[j * g.nx + i] += w * Math.exp(-(((i - x) ** 2 + (j - y) ** 2) * g.cell * g.cell) / S);
    }
  }
  for (let i = 0; i < out.length; i += 1) out[i] = Math.min(1, out[i]);
  PEOPLE.set(g, out);
  return out;
}

/** The place nearest a spot (km), { name, lat, lon }: a town of some size within 70 km, else any within 280 km. */
export function placeNear(x, y) {
  const near = (most, people) => { let best = most, out = null; for (const p of places()) { if (p.people < people) continue; const d = Math.hypot(p.at[0] - x, p.at[1] - y); if (d < best) { best = d; out = p; } } return out; };
  return near(70, 90) || near(280, 0);
}

/* ── the frame ──────────────────────────────────────────────────────────────────────────────────────────────── */
/** The part of the map the main event is in. On a summer's day half of Europe has some risk, so ground counts by how near it is to the day's
    highest risk (the one TOP_KM2 of ground reach): a level below it, a hundredth; and by where it is (COUNTS). The smallest frame that holds
    most of what the widest could, fitted to what counts in it. shape: the cells of each level's areas (outlook/shapes.js); risk: 0 to 6.9;
    from: the lowest level that is part of an event (2 is a thunderstorm's Marginal); share(i): how much a cell's ground counts, where that
    is not as for storms; hold, step: how much of what the widest view could hold is enough, and what a level less is worth (eventFrame).
    { box: [west, south, east, north], inside: a mask of its cells }, or null where there is no such area. */
export function frameOf(g, shape, risk, { from = 2, share = null, hold, step } = {}) {
  const { nx, ny } = g, n = nx * ny, here = shape[from];
  if (!here) return null;
  const names = lands(), f = eventFrame(g, here, risk, share || ((i) => groundCounts(g.country[i] && names[g.country[i] - 1].name, g.off[i])), { hold, step });
  if (!f) return null;
  const { mx, my, high } = f;
  /* moved, where it would reach past the model's own map, back onto it */
  const wide = high * ASPECT, side = (cells, of, lo, hi, best) => { let q = null; for (const i of cells) if (of[i] >= lo && of[i] <= hi) q = q === null ? best[0][i] : best[1](q, best[0][i]); return q; };
  const row = (y) => Array.from({ length: nx }, (_, x) => y * nx + x), col = (x) => Array.from({ length: ny }, (_, y) => y * nx + x);
  let cx = mx, cy = my;
  const lonOf = () => [(cx - wide / 2) / RAD, (cx + wide / 2) / RAD], latOf = () => [back(cy - high / 2), back(cy + high / 2)];
  const south = side(row(0), g.lon, ...lonOf(), [g.lat, Math.max]), north = side(row(ny - 1), g.lon, ...lonOf(), [g.lat, Math.min]);
  if (north !== null && latOf()[1] > north) cy = mercator(north) - high / 2;
  if (south !== null && latOf()[0] < south) cy = mercator(south) + high / 2;
  const west = side(col(0), g.lat, ...latOf(), [g.lon, Math.max]), east = side(col(nx - 1), g.lat, ...latOf(), [g.lon, Math.min]);
  if (east !== null && lonOf()[1] > east) cx = east * RAD - wide / 2;
  if (west !== null && lonOf()[0] < west) cx = west * RAD + wide / 2;
  const [[lon0, lon1], [lat0, lat1]] = [lonOf(), latOf()], box = [lon0, lat0, lon1, lat1], inside = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) inside[i] = g.lon[i] >= box[0] && g.lon[i] <= box[2] && g.lat[i] >= box[1] && g.lat[i] <= box[3] ? 1 : 0;
  return { box: box.map((q) => Math.round(q * 1000) / 1000), inside };
}
