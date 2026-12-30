/* The Scenarios graphic, drawn on a canvas. Since 30 Dec 2026 in the manner of Snow Watch's likely scenarios (src/lib/snowScenes.js; the user: "make the
   scenario graphic in the admin page more like the one on the snow watch page"): a dark board with a map for each way it could go, the likeliest in blue,
   its share over the map, and under it its support, what it brings and how much of each model takes it. One to six of them, side by side (1920 x 1080) or
   one under the other (1080 x 1920). The maps carry the models' forecast, what is drawn by hand (src/lib/scenarioMarks.js), or both. Everything is in the
   graphic's own units; the caller scales the canvas. */
import { contours } from 'd3-contour';
import { projection } from '../../lib/modelGrids.js';
import { drawAreas, drawMarks, drawPath, curve, keyOf, isLine } from '../../lib/scenarioMarks.js';
import { rankNames } from '../../lib/scenarioWords.js';

export const SIZES = { wide: [1920, 1080], tall: [1080, 1920] };
const FONT = "'MWUK Inter', 'Segoe UI', system-ui, sans-serif", NIGHT = 'rgba(5,11,24,0.82)';
/** The graphic's own typeface, under a name of its own: a canvas draws with the next best where a font is not there yet. */
export async function loadFont() {
  if ([...document.fonts].some((f) => f.family.replace(/['"]/g, '') === 'MWUK Inter')) return;
  try { document.fonts.add(await new FontFace('MWUK Inter', "url('/fonts/inter-latin.woff2')", { weight: '100 900' }).load()); } catch { /* the next best then */ }
}
/* the relief picture (public/geo/relief-dark.webp) and the maps: equal-area round 53.5 N 3 W, metres */
const MAP = projection({ name: 'scenario', lat0: 53.5, lon0: -3, nx: 2050, ny: 1700, dx: 2000, x0: -2099000, yTop: 1799000 });
const RELIEF = { x0: -2100e3, yTop: 1800e3, dx: 2000 };
/* what a map shows: the middle, and how many metres from top to bottom at the least, and from side to side */
export const VIEWS = {
  uk: { label: 'UK and Ireland', cx: -85e3, cy: 90e3, h: 1420e3, w: 980e3 }, south: { label: 'England and Wales', cx: 0, cy: -95e3, h: 720e3, w: 600e3 }, north: { label: 'Scotland', cx: -70e3, cy: 395e3, h: 640e3, w: 500e3 },
  far: { label: 'Atlantic and Europe', cx: -60e3, cy: 0, h: 1660e3, w: 1500e3 },
};
export const LAYERS = { snow: 'Snow', wet: 'Snow and rain', gust: 'Wind gusts' };
/* from this much on, this colour. Rain in mm over the day, gusts in mph. Snow is told by how sure it is, as on Snow Watch: in 3 and in 5 out of 10 */
const BANDS = { rain: [[2, '#8fd3ff'], [5, '#4aa8ff'], [10, '#1f6bef'], [20, '#1637a8'], [35, '#ffd23f']], gust: [[35, '#ffe27a'], [45, '#ffb52e'], [55, '#ff7a1f'], [65, '#e8312f'], [75, '#a3127a']] };
export const SURE = [[30, 'Possible snow', 'rgba(214,228,255,0.50)'], [50, 'Likely snow', 'rgba(255,255,255,0.72)']];
const UNIT = { rain: 'mm', gust: 'mph' };
export const TREND = { gaining: '#4ADE9B', same: '#C3D0E4', losing: '#FF8F80' };

const TOWNS = [['London', 51.507, -0.128], ['Dublin', 53.35, -6.26], ['Glasgow', 55.861, -4.25], ['Birmingham', 52.48, -1.89], ['Cardiff', 51.482, -3.179], ['Belfast', 54.597, -5.93], ['Leeds', 53.8, -1.549], ['Plymouth', 50.376, -4.143],
  ['Inverness', 57.478, -4.225], ['Norwich', 52.63, 1.297], ['Newcastle', 54.978, -1.612], ['Paris', 48.857, 2.352], ['Aberdeen', 57.15, -2.1], ['Cork', 51.898, -8.475], ['Brest', 48.39, -4.486], ['Southampton', 50.91, -1.404], ['Amsterdam', 52.37, 4.9], ['Brussels', 50.85, 4.35]];

/* ── the models' fields ── */
const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
/** A scenario's pressure (hPa), the day's amounts (rain mm, gusts mph) and in how many of a hundred of its forecasts snow falls (1 cm or more), NaN where
    there is none. An answer from before 30 Dec 2026 has the middle forecast's snow instead: a centimetre of that is snow in half of them. */
export function unpack(card) {
  const p = card.mslp ? new Int16Array(bytes(card.mslp).buffer) : null, a = card.amounts || {};
  const amount = (b, k) => b && Float32Array.from(bytes(b), (v) => (v === 255 ? NaN : v / k));
  return { mslp: p && Float32Array.from(p, (v) => (v === -32768 ? NaN : v / 10)), snow: a.snowy ? amount(a.snowy, 1) : a.snow ? amount(a.snow, 4).map((v) => (v >= 1 ? 50 : v === v ? 0 : NaN)) : a.snow, rain: amount(a.rain, 2), gust: amount(a.gust, 1) };
}
/* the data's own grid is cut from Model Data's wide one: places to its cells */
const eu = projection('eu');
const cellOf = (g, lon, lat) => { const [x, y] = eu.fwd(lon, lat); return [(x - g.x0) / g.dx, (g.yTop - y) / g.dx]; };
const placeOf = (g, i, j) => eu.inv(g.x0 + i * g.dx, g.yTop - j * g.dx);
function at(f, g, i, j) {
  const a = Math.floor(i), b = Math.floor(j);
  if (a < 0 || b < 0 || a >= g.nx - 1 || b >= g.ny - 1) return NaN;
  const u = i - a, v = j - b, k = b * g.nx + a;
  return (f[k] * (1 - u) + f[k + 1] * u) * (1 - v) + (f[k + g.nx] * (1 - u) + f[k + g.nx + 1] * u) * v;
}
/** What a town's name is given on a map of this layer: { v, unit } (v rounded, as written), null for next to nothing. */
export function amountAt(fields, grid, layer, lon, lat) {
  const [i, j] = cellOf(grid, lon, lat), of = (k) => (fields[k] ? Math.round(at(fields[k], grid, i, j)) : NaN);
  if (layer === 'gust') { const v = of('gust'); return v === v ? { v, unit: ' mph' } : null; }
  if (layer === 'snow') { const v = of('snow'); return v >= 5 ? { v, unit: '%' } : null; }
  const v = of('rain');
  return v >= 1 ? { v, unit: ' mm' } : null;
}

/** Lines of equal pressure over the data's grid (marching squares), joined end to end: { hPa: [[ [i, j], … ], …] } in cells. */
export function isobars(f, g, every = 4) {
  const out = {};
  let lo = Infinity, hi = -Infinity;
  for (const v of f) if (v === v) { if (v < lo) lo = v; if (v > hi) hi = v; }
  for (let p = Math.ceil(lo / every) * every; p <= hi; p += every) {
    const ends = new Map(), segs = [];
    const key = (q) => `${q[0].toFixed(3)},${q[1].toFixed(3)}`;
    for (let j = 0; j < g.ny - 1; j += 1) for (let i = 0; i < g.nx - 1; i += 1) {
      const k = j * g.nx + i, a = f[k] - p, b = f[k + 1] - p, c = f[k + g.nx + 1] - p, d = f[k + g.nx] - p;
      if (!(a === a && b === b && c === c && d === d)) continue;
      const cut = [];
      if ((a < 0) !== (b < 0)) cut.push([i + a / (a - b), j]);
      if ((b < 0) !== (c < 0)) cut.push([i + 1, j + b / (b - c)]);
      if ((d < 0) !== (c < 0)) cut.push([i + d / (d - c), j + 1]);
      if ((a < 0) !== (d < 0)) cut.push([i, j + a / (a - d)]);
      for (let n = 0; n + 1 < cut.length; n += 2) segs.push([cut[n], cut[n + 1]]);
    }
    segs.forEach((s, n) => s.forEach((q) => { const e = key(q); ends.set(e, [...(ends.get(e) || []), n]); }));
    const used = new Set(), lines = [];
    const grow = (line, tail) => {
      for (;;) {
        const q = tail ? line[line.length - 1] : line[0], n = (ends.get(key(q)) || []).find((x) => !used.has(x));
        if (n == null) return;
        used.add(n);
        const next = key(segs[n][0]) === key(q) ? segs[n][1] : segs[n][0];
        if (tail) line.push(next); else line.unshift(next);
      }
    };
    segs.forEach((s, n) => { if (used.has(n)) return; used.add(n); const line = [...s]; grow(line, true); grow(line, false); if (line.length > 5) lines.push(line); });
    if (lines.length) out[p] = lines;
  }
  return out;
}

/* ── the maps ── */
/* a map's frame: metres to the graphic's units inside a box W by H */
export function frameOf(view, W, H) {
  const v = VIEWS[view] || VIEWS.uk, m = Math.max(Math.min(H / v.h, W / v.w), W / 4060e3, H / 3360e3);          // no wider or taller than the relief reaches
  const half = [W / 2 / m, H / 2 / m], cx = Math.max(-2090e3 + half[0], Math.min(1990e3 - half[0], v.cx)), cy = Math.max(-1590e3 + half[1], Math.min(1790e3 - half[1], v.cy));
  const xy = (x, y) => [W / 2 + (x - cx) * m, H / 2 - (y - cy) * m];
  return { key: `${view}|${Math.round(W)}|${Math.round(H)}`, m, xy, back: (px, py) => MAP.inv(cx + (px - W / 2) / m, cy - (py - H / 2) / m), to: (lon, lat) => xy(...MAP.fwd(lon, lat)) };
}
/** The countries' outlines (loadCountries) as rings of the map's own metres: { all, ours }; those far from the British Isles are left out. */
export function landOf(countries) {
  const rings = (names) => Object.entries(countries).filter(([n]) => !names || names.includes(n)).flatMap(([, polys]) => polys.flat()).filter((ring) => ring.some(([lon, lat]) => lon > -28 && lon < 26 && lat > 38 && lat < 68)).map((ring) => ring.map(([lon, lat]) => MAP.fwd(lon, lat)));
  return { all: rings(null), ours: rings(['United Kingdom', 'Ireland', 'Isle of Man']), paths: new Map() };
}
function pathOf(rings, fr, W, H) {
  const path = new Path2D(), far = 300;
  for (const ring of rings) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, last = null, n = 0;
    const pts = ring.map((p) => fr.xy(p[0], p[1]));
    for (const [x, y] of pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < -10 || x0 > W + 10 || y1 < -10 || y0 > H + 10) continue;
    for (const q of pts) {
      const near = q[0] > -far && q[0] < W + far && q[1] > -far && q[1] < H + far;
      if (last && Math.hypot(q[0] - last[0], q[1] - last[1]) < (near ? 0.6 : 25)) continue;
      if (n) path.lineTo(...q); else path.moveTo(...q);
      n += 1; last = q;
    }
    path.closePath();
  }
  return path;
}
/* the outlines on a map of this size, kept: a drawing pad asks for them sixty times a second */
function landPaths(land, fr, W, H) {
  let got = land.paths.get(fr.key);
  if (!got) { got = { all: pathOf(land.all, fr, W, H), ours: pathOf(land.ours, fr, W, H) }; land.paths.set(fr.key, got); if (land.paths.size > 16) land.paths.delete(land.paths.keys().next().value); }
  return got;
}
const kept = new WeakMap();                        // a scenario's fields, lines and areas, worked out once
function fieldsOf(card, grid) {
  let f = kept.get(card);
  if (!f) { f = unpack(card); f.lines = f.mslp ? isobars(f.mslp, grid) : {}; f.paths = new Map(); kept.set(card, f); }
  return f;
}
const FINE = 4;                                    // the data's cells are 30 km: the areas' edges are drawn from a net four times as fine
function finer(f, g) {
  const nx = (g.nx - 1) * FINE + 1, ny = (g.ny - 1) * FINE + 1, out = new Float32Array(nx * ny), soft = new Float32Array(g.nx * g.ny);
  /* a little evened out first, so that an edge does not show the cells */
  for (let j = 0; j < g.ny; j += 1) for (let i = 0; i < g.nx; i += 1) {
    let s = 0, w = 0;
    for (let b = -1; b <= 1; b += 1) for (let a = -1; a <= 1; a += 1) { const v = i + a >= 0 && j + b >= 0 && i + a < g.nx && j + b < g.ny ? f[(j + b) * g.nx + i + a] : NaN, q = (a ? 1 : 4) * (b ? 1 : 4); if (v === v) { s += v * q; w += q; } }
    soft[j * g.nx + i] = w ? s / w : 0;
  }
  for (let j = 0; j < ny; j += 1) for (let i = 0; i < nx; i += 1) { const v = at(soft, g, Math.min(i / FINE, g.nx - 1.001), Math.min(j / FINE, g.ny - 1.001)); out[j * nx + i] = v === v ? v : 0; }
  return { nx, ny, f: out };
}
/* the areas where a field reaches each of the steps, as paths on this map */
function areasOf(fields, grid, kind, steps, fr) {
  const id = `${kind}|${fr.key}`;
  let got = fields.paths.get(id);
  if (got) return got;
  fields.fine ||= {}; const g = (fields.fine[kind] ||= finer(fields[kind], grid));
  got = contours().size([g.nx, g.ny]).thresholds(steps)(g.f).map((c) => {
    const path = new Path2D();
    for (const poly of c.coordinates) for (const ring of poly) { ring.forEach(([x, y], i) => { const q = fr.to(...placeOf(grid, (x - 0.5) / FINE, (y - 0.5) / FINE)); if (i) path.lineTo(...q); else path.moveTo(...q); }); path.closePath(); }
    return path;
  });
  fields.paths.set(id, got); if (fields.paths.size > 24) fields.paths.delete(fields.paths.keys().next().value);
  return got;
}
const meet = (a, b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
const clock = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });

/** One scenario's map. { W, H, card (what the editor holds), scene (the models' scenario under it, or null), grid, spec, k (size of the marks: 1 on a map 430 wide),
    keep: the corner [w, h] at the top left left free, extra: a mark that is being drawn } */
export function drawMap(ctx, { W, H, card, scene, grid, spec, k = 1, keep = [0, 0], extra = null }) {
  const { view, layer, show, assets } = spec, fr = frameOf(view, W, H), marks = extra ? [...(card.marks || []), extra] : card.marks || [], taken = [[0, 0, keep[0], keep[1]]];
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
  ctx.fillStyle = '#081222'; ctx.fillRect(0, 0, W, H);
  if (assets.relief) { const [x, y] = fr.xy(RELIEF.x0, RELIEF.yTop), z = RELIEF.dx * fr.m; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(assets.relief, x, y, assets.relief.width * z, assets.relief.height * z); }
  const land = assets.land ? landPaths(assets.land, fr, W, H) : null, fields = scene ? fieldsOf(scene, grid) : null;
  if (land) { ctx.fillStyle = assets.relief ? 'rgba(126,152,196,0.20)' : '#3A4860'; ctx.fill(land.ours, 'evenodd'); }
  if (fields && show.model !== false) {
    const lay = (paths, colours, sea, line) => {
      if (sea) { ctx.save(); ctx.globalAlpha = sea; paths.forEach((p, i) => { ctx.fillStyle = colours[i]; ctx.fill(p, 'evenodd'); }); ctx.restore(); }
      if (!land) return;
      ctx.save(); ctx.clip(land.all, 'evenodd');
      paths.forEach((p, i) => { ctx.fillStyle = colours[i]; ctx.fill(p, 'evenodd'); if (line && !i) { ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 1.3 * k; ctx.stroke(p); } });
      ctx.restore();
    };
    for (const kind of layer === 'gust' ? ['gust'] : layer === 'wet' ? ['rain'] : []) if (fields[kind]) { ctx.save(); ctx.globalAlpha = 0.86; lay(areasOf(fields, grid, kind, BANDS[kind].map((b) => b[0]), fr), BANDS[kind].map((b) => b[1]), 0.2, false); ctx.restore(); }
    if (layer !== 'gust' && fields.snow) lay(areasOf(fields, grid, 'snow', SURE.map((s) => s[0]), fr), SURE.map((s) => s[2]), 0, true);
  }
  drawAreas(ctx, marks, { to: fr.to, k, land: land?.all });
  if (land) {
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(190,206,232,0.34)'; ctx.lineWidth = 0.7 * k; ctx.stroke(land.all);
    ctx.strokeStyle = 'rgba(226,236,252,0.78)'; ctx.lineWidth = 0.95 * k; ctx.stroke(land.ours);
  }
  if (fields && show.isobars) {
    ctx.lineWidth = 1.1 * k; ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.lineJoin = 'round';
    for (const lines of Object.values(fields.lines)) for (const line of lines) { ctx.beginPath(); line.forEach(([i, j], n) => { const q = fr.to(...placeOf(grid, i, j)); if (n) ctx.lineTo(...q); else ctx.moveTo(...q); }); ctx.stroke(); }
  }
  /* the models' own low: its way over the day before and the day itself, with the hour where it comes in and where it stands at midday */
  if (scene?.low && show.track) {
    const pts = scene.track.map((p) => fr.to(p.lon, p.lat)), clear = ([x, y]) => x > 26 * k && x < W - 26 * k && y > 24 * k && y < H - 24 * k && !(x < keep[0] + 22 * k && y < keep[1] + 26 * k);
    const line = curve(pts, { step: 5 }), from = line.findIndex(clear), rest = from < 0 ? [] : line.slice(from), end = rest.findIndex((p) => !clear(p)), way = end < 0 ? rest : rest.slice(0, end);
    if (way.length > 8) {
      const near = (p, on = way) => on.reduce((b, q, i) => (Math.hypot(q[0] - p[0], q[1] - p[1]) < Math.hypot(on[b][0] - p[0], on[b][1] - p[1]) ? i : b), 0);
      /* the hour the line comes in: by how far along it is between the two known places on either side */
      const known = pts.map((p) => near(p, line)), seg = Math.max(1, known.findIndex((q) => q >= from)), [a, b] = [known[seg - 1], known[seg]], f = b > a ? Math.max(0, Math.min(1, (from - a) / (b - a))) : 0;
      const [t0, t1] = [seg - 1, seg].map((q) => Date.parse(scene.track[q].at)), when = new Date(Math.round((t0 + f * (t1 - t0)) / 3600e3) * 3600e3).toISOString();
      const mid = near(pts[scene.low.i]), seen = clear(pts[scene.low.i]) && mid > 6;
      drawPath(ctx, way, { times: [clock(when), clock(scene.track[scene.low.i].at)], at: seen ? mid / (way.length - 1) : null, k, W, H, taken });
    }
  }
  const icons = assets.icons || {};
  drawMarks(ctx, marks, { to: fr.to, k, W, H, taken, icons });
  /* towns, as many as have room: beside their dot, over it or under it */
  if (show.towns) {
    let n = 0;
    for (const [name, lat, lon] of TOWNS) {
      if (n >= 12) break;
      const [x, y] = fr.to(lon, lat), z = 12.5 * k, dot = [x - 4 * k, y - 4 * k, 8 * k, 8 * k];
      if (x < 8 * k || x > W - 8 * k || y < 8 * k || y > H - 8 * k || taken.some((q) => meet(dot, q))) continue;
      const got = fields && show.figures && show.model !== false ? amountAt(fields, grid, layer, lon, lat) : null, say = got ? `${name} ${got.v}${got.unit}` : name;
      ctx.font = `650 ${z}px ${FONT}`;
      const w = ctx.measureText(say).width, spots = [[x + 6 * k, y + z * 0.36], [x - 6 * k - w, y + z * 0.36], [x - w / 2, y - 7 * k], [x - w / 2, y + z + 5 * k]];
      const spot = spots.find(([a, b]) => a > 3 * k && a + w < W - 3 * k && b - z > 0 && b < H - 4 * k && !taken.some((q) => meet([a - 2 * k, b - z, w + 4 * k, z * 1.3], q)));
      if (!spot) continue;
      ctx.beginPath(); ctx.arc(x, y, 2.6 * k, 0, 2 * Math.PI); ctx.fillStyle = '#FFFFFF'; ctx.fill(); ctx.strokeStyle = NIGHT; ctx.lineWidth = 1.2 * k; ctx.stroke();
      put(ctx, say, spot[0], spot[1], { size: z, weight: 650, halo: 'rgba(5,11,24,0.78)' });
      taken.push([spot[0] - 2 * k, spot[1] - z, w + 4 * k, z * 1.3], dot);
      n += 1;
    }
  }
  ctx.restore();
}

/* ── words ── */
const PANEL = '#1A2540', FIRST = ['#1159C4', '#0B3F92'], SOFT = 'rgba(222,232,250,0.84)';
function put(ctx, s, x, y, { size, weight = 600, colour = '#fff', align = 'left', width = null, halo = null }) {
  let z = size;
  ctx.save();
  ctx.textAlign = align; ctx.textBaseline = 'alphabetic'; ctx.font = `${weight} ${z}px ${FONT}`;
  while (width && z > 9 && ctx.measureText(s).width > width) { z -= 0.5; ctx.font = `${weight} ${z}px ${FONT}`; }
  if (halo) { ctx.lineJoin = 'round'; ctx.strokeStyle = halo; ctx.lineWidth = z * 0.26; ctx.strokeText(s, x, y); }
  ctx.fillStyle = colour; ctx.fillText(s, x, y);
  const w = ctx.measureText(s).width;
  ctx.restore();
  return w;
}
const box = (ctx, x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };
/** Text broken into lines no wider than `w`. */
export function wrapped(ctx, text, w) {
  const lines = [];
  for (const word of String(text || '').split(/[ \n\t]+/).filter(Boolean)) {
    const last = lines[lines.length - 1];
    if (last != null && ctx.measureText(`${last} ${word}`).width <= w) lines[lines.length - 1] = `${last} ${word}`; else lines.push(word);
  }
  return lines;
}
/** The mark of the support: an arrow up, an arrow down, or a level bar. */
function trendMark(ctx, id, x, y, r) {
  const s = r * 0.62;
  ctx.save();
  ctx.fillStyle = TREND[id]; ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); ctx.fill();
  ctx.strokeStyle = '#0A1426'; ctx.lineWidth = r * 0.3; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.beginPath();
  if (id === 'same') { ctx.moveTo(x - s, y); ctx.lineTo(x + s, y); } else { const u = id === 'gaining' ? -1 : 1; ctx.moveTo(x, y - u * s); ctx.lineTo(x, y + u * s); ctx.moveTo(x - s * 0.72, y + u * s * 0.28); ctx.lineTo(x, y + u * s); ctx.lineTo(x + s * 0.72, y + u * s * 0.28); }
  ctx.stroke();
  ctx.restore();
}
const MODEL = { ecmwf_ens: ['ECMWF'], aifs_ens: ['ECMWF', 'AI'], gefs: ['GFS'], icon_eps: ['ICON'] };
export const TREND_NAME = { gaining: 'Gaining support', same: 'Steady support', losing: 'Losing support' };

/* what is said of a scenario, in a box: its number and its support, its name and its hour, what it brings, and each model's share */
function panel(ctx, { x, y, w, h, card, i, first, scene, simple }) {
  const big = h > 400, small = h < 300, pad = big ? 24 : 20, right = x + w - pad, left = x + pad, inner = w - 2 * pad;
  let to = y + (big ? 46 : small ? 34 : 40);
  const said = put(ctx, `SCENARIO ${i + 1}`, left, to, { size: small ? 21 : 25, weight: 850, width: inner });
  if (TREND[card.trend]) {
    const z = small ? 16.5 : 19;
    ctx.font = `750 ${z}px ${FONT}`;
    const wide = ctx.measureText(TREND_NAME[card.trend]).width, x0 = Math.max(left + said + 40, right - wide);
    put(ctx, TREND_NAME[card.trend], x0, to - 2, { size: z, weight: 750, colour: TREND[card.trend], width: right - x0 });
    trendMark(ctx, card.trend, x0 - 16, to - 8.5, 10.5);
  }
  if (card.name) { to += big ? 42 : small ? 30 : 34; put(ctx, card.name, left, to, { size: big ? 31 : small ? 21 : 24, weight: 750, width: inner }); }
  if (card.when || card.was) {
    to += big ? 33 : small ? 23 : 27;
    ctx.font = `600 17.5px ${FONT}`;
    const room = card.when && card.was ? ctx.measureText(card.when).width + ctx.measureText(card.was).width + 16 : 0, z = room > inner ? (17.5 * inner) / room : 17.5;
    if (card.when) put(ctx, card.when, left, to, { size: z, weight: 600, colour: SOFT, width: inner });
    if (card.was) put(ctx, card.was, right, to, { size: z, weight: 600, colour: SOFT, align: 'right' });
  }
  const of = scene && !simple && !small ? Object.entries(scene.by).filter(([id, b]) => MODEL[id] && b.of) : [], tall = big ? 58 : 40, bars = of.length > 1 ? tall + 52 : 0, room = y + h - pad - bars - to - 14;
  /* the sentences: as large as they fit; each on a line of its own where there is height */
  const parts = (big ? String(card.text || '').split(/(?<=[.!?])\s+/) : [String(card.text || '')]).filter(Boolean).map((s) => s.replace(/(\d) (cm|mm|mph|hPa)/g, '$1\u00a0$2')), gap = big ? 9 : 0;
  let z = big ? 30 : simple ? 23 : 19.5, lines;
  for (; ; z -= 0.5) { ctx.font = `600 ${z}px ${FONT}`; lines = parts.map((s) => wrapped(ctx, s, inner)); if (lines.flat().length * z * 1.3 + gap * Math.max(0, parts.length - 1) <= room || z <= 12.5) break; }
  let ly = to + (big ? 20 : 13) + z * 0.95;
  lines.forEach((part) => { part.forEach((l) => { if (ly < y + h - pad - bars + 8) put(ctx, l, left, ly, { size: z, weight: 600 }); ly += z * 1.3; }); ly += gap; });
  if (!bars) return;
  const step = inner / of.length, base = y + h - pad - 26;
  of.forEach(([id, b], n) => {
    const pct = Math.round((100 * b.now) / b.of), bx = left + n * step + 3, bw = step - 6, up = Math.max(2, (tall * pct) / 100);
    ctx.fillStyle = 'rgba(255,255,255,0.13)'; box(ctx, bx, base - tall, bw, tall, 5); ctx.fill();
    ctx.save(); box(ctx, bx, base - tall, bw, tall, 5); ctx.clip(); ctx.fillStyle = first ? '#D6E6FF' : '#8FB4F2'; ctx.fillRect(bx, base - up, bw, up); ctx.restore();
    put(ctx, `${pct}%`, bx + bw / 2, base - tall - 5, { size: 14.5, weight: 750, align: 'center' });
    MODEL[id].forEach((s, j) => put(ctx, s, bx + bw / 2, base + 14 + j * 13, { size: 12.5, weight: 650, colour: SOFT, align: 'center', width: step - 2 }));
  });
}

/* ── the board ── */
const PAD = { wide: 44, tall: 40 }, TOP = { wide: 182, tall: 306 }, FOOT = { wide: 54, tall: 92 };
/** What the boxes hold: 'bare' when no scenario has words of its own (only its number), and the maps take their room. */
export const fullness = (cards, simple) => (cards.every((c) => !c.name && !c.when && !c.was && !c.text && !TREND[c.trend]) ? 'bare' : simple);
/** Where each of n scenarios stands: [{ x, y, w, h, map: { x, y, w, h }, panel: { … } }], and k, the size of the marks on their maps. */
export function placesOf(shape, n, simple = false) {
  const [W, H] = SIZES[shape], tall = shape === 'tall', pad = PAD[shape], gap = tall ? 20 : 22, cols = tall ? (n > 5 ? 2 : 1) : n > 5 ? 3 : n, rows = Math.ceil(n / cols), w = (W - 2 * pad - gap * (cols - 1)) / cols, h = (H - FOOT[shape] - TOP[shape] - gap * (rows - 1)) / rows;
  const bare = simple === 'bare', side = !bare && (tall ? n > 1 && cols === 1 : n < 3 || n > 5);                                                // the map beside its words, or over them
  return Array.from({ length: n }, (_, i) => {
    const x = pad + (i % cols) * (w + gap), y = TOP[shape] + Math.floor(i / cols) * (h + gap), mw = Math.round(side ? w * (n === 1 ? 0.56 : n === 2 && !tall ? 0.56 : 0.46) : w), mh = Math.round(side ? h : bare ? h - 62 : tall ? h * (n === 1 ? 0.66 : 0.56) : h - (simple ? 232 : 322));
    const map = { x, y, w: mw, h: mh }, k = Math.min(1.7, side ? Math.max(0.72, mh / (tall ? 400 : 520)) : Math.max(0.72, mw / 430));
    return { x, y, w, h, k: Math.min(k, mw / 330), map, panel: side ? { x: x + mw, y, w: w - mw, h } : { x, y: y + mh, w, h: h - mh } };
  });
}
/** The corner of a map that the share stands in. */
const cornerOf = (p) => ({ size: p.map.h < 300 || p.map.w < 330 ? 46 : 58 });
export function drawShare(ctx, p, card, name, words, first) {
  const { x, y } = p.map, z = cornerOf(p).size, s = z / 58;
  put(ctx, `${card.pct}%`, x + 18, y + 4 + z, { size: z, weight: 850, halo: 'rgba(5,11,24,0.6)' });
  put(ctx, words, x + 20, y + 4 + z + 24 * s, { size: 18 * s, weight: 650, halo: 'rgba(5,11,24,0.6)' });
  if (!name) return;
  ctx.font = `800 ${17 * s}px ${FONT}`;
  const rw = ctx.measureText(name).width + 20 * s, ry = y + 4 + z + 36 * s;
  ctx.fillStyle = first ? '#FFFFFF' : 'rgba(58,72,104,0.94)'; box(ctx, x + 18, ry, rw, 27 * s, 13.5 * s); ctx.fill();
  put(ctx, name, x + 18 + 10 * s, ry + 19 * s, { size: 17 * s, weight: 800, colour: first ? '#0B3F92' : '#FFFFFF' });
}
export const keepOf = (p, name) => { const s = cornerOf(p).size / 58; return [(name ? 176 : 150) * s, (name ? 132 : 96) * s]; };
/** Which scenarios are the likeliest (they stand in blue), and what each is called. */
export const ranksOf = (cards) => { const pcts = cards.map((c) => c.pct), most = Math.max(...pcts); return { names: rankNames(pcts), first: pcts.map((p) => p === most && pcts.filter((q) => q === most).length === 1) }; };

/* the key: the models' colours for the layer, and what is drawn by hand */
function key(ctx, x, y, w, rowsMost, { spec, onModels, cards }) {
  const { layer, show } = spec, items = [];
  if (onModels && show.model !== false) {
    if (layer !== 'gust') SURE.forEach(([, name], i) => items.push({ name, fill: i ? '#FFFFFF' : 'rgba(214,228,255,0.62)' }));
    if (layer !== 'snow') { const kind = layer === 'gust' ? 'gust' : 'rain'; items.push({ name: kind === 'gust' ? 'Gusts' : 'Rain', scale: BANDS[kind], unit: UNIT[kind] }); }
  }
  keyOf(cards.flatMap((c) => c.marks || [])).forEach((q) => { if (!items.some((i) => i.name === q.name)) items.push({ name: q.name, mark: q }); });
  let z = 23, rows;
  const widthOf = (q) => { ctx.font = `800 ${z}px ${FONT}`; const t = ctx.measureText(q.name).width; return q.scale ? t + 14 + q.scale.length * z * 2 : t + z * (q.mark && isLine(q.mark.t) ? 2.5 : 1.6); };
  for (; ; z -= 1) { rows = [[]]; let at = 0; for (const q of items) { const l = widthOf(q) + z * 1.2; if (at + l - z * 1.2 > w && rows[rows.length - 1].length) { rows.push([]); at = 0; } rows[rows.length - 1].push(q); at += l; } if (rows.length <= rowsMost || z <= 14) break; }
  const line = z * 1.55;
  rows.slice(0, rowsMost).forEach((row, r) => {
    let at = x; const top = y + r * line, s = z * 1.12;
    for (const q of row) {
      if (q.scale) {
        const t = put(ctx, q.name, at, top + z * 0.92, { size: z, weight: 800 }) + 14, cw = z * 2;
        q.scale.forEach(([v, c], i) => { ctx.fillStyle = c; box(ctx, at + t + i * cw, top, cw, s, [i ? 0 : 6, i === q.scale.length - 1 ? 6 : 0, i === q.scale.length - 1 ? 6 : 0, i ? 0 : 6]); ctx.fill(); put(ctx, `${v}${i ? '' : ` ${q.unit}`}`, at + t + (i + 0.5) * cw, top + z * 0.82, { size: z * 0.66, weight: 800, align: 'center', width: cw - 4, colour: [1, 3, 5].reduce((a, n, m) => a + parseInt(c.slice(n, n + 2), 16) * [0.3, 0.59, 0.11][m], 0) > 140 ? '#081225' : '#fff' }); });
      } else if (q.mark && isLine(q.mark.t)) {
        const cx = [[at + z * 0.15, top + s * 0.62], [at + z * (q.mark.t === 'jet' ? 1.2 : ['path', 'arrow'].includes(q.mark.t) ? 1.35 : 2), top + s * 0.62]];
        ctx.save(); drawMarks(ctx, [{ ...q.mark, w: 0.7, size: 1, pts: cx, sharp: true, at: null, band: 0 }], { to: (a, b) => [a, b], k: z / 32, W: 1e5, H: 1e5 }); ctx.restore();
        put(ctx, q.name, at + z * 2.4, top + z * 0.92, { size: z, weight: 800 });
      } else {
        ctx.save(); ctx.globalAlpha = q.mark ? Math.min(1, q.mark.o + 0.15) : 1; ctx.fillStyle = q.fill || q.mark.c; box(ctx, at, top, s, s, 5); ctx.fill(); ctx.globalAlpha = 1; ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 1.5; ctx.stroke(); ctx.restore();
        put(ctx, q.name, at + z * 1.55, top + z * 0.92, { size: z, weight: 800 });
      }
      at += widthOf(q) + z * 1.2;
    }
  });
  return items.length ? Math.min(rowsMost, rows.length) * line : 0;
}

/** { cards: [{ pct, name, when, was, trend, text, marks, base }], data (the server's answer or null), title, sub, source, share (what a share is of), note, layout, view,
    layer, show: { model, track, isobars, towns, figures }, simple, assets: { relief, logo, land, icons } } */
export function drawScenarios(ctx, spec) {
  const { cards, data, layout, simple, assets, title, sub, source, note, share } = spec, tall = layout === 'tall', [W, H] = SIZES[tall ? 'tall' : 'wide'], pad = PAD[layout], n = cards.length;
  const bg = ctx.createLinearGradient(0, 0, W * 0.4, H); bg.addColorStop(0, '#0A1430'); bg.addColorStop(1, '#050A17');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

  /* whose it is, what it is, and the key */
  const { logo } = assets, lh = tall ? 128 : 124, lw = logo ? (logo.width / logo.height) * lh : 0, ty = tall ? 56 : 32, tw = tall ? W - 2 * pad - lw - 28 : 960, th = lh;
  if (logo) { ctx.imageSmoothingQuality = 'high'; ctx.drawImage(logo, W - pad - lw, ty, lw, lh); }
  ctx.fillStyle = '#16203A'; box(ctx, pad, ty, tw, th, 14); ctx.fill();
  ctx.fillStyle = '#FFC53D'; box(ctx, pad + 20, ty + 22, 9, th - 44, 4); ctx.fill();
  put(ctx, title, pad + 48, ty + th / 2 + (sub ? -2 : 18), { size: 50, weight: 850, width: tw - 72 });
  if (sub) put(ctx, sub, pad + 48, ty + th / 2 + 38, { size: 27, weight: 550, colour: SOFT, width: tw - 72 });
  const kx = tall ? pad : pad + tw + 40, ky = tall ? ty + th + 20 : ty + 4, kw = tall ? W - 2 * pad : W - pad - lw - 40 - kx, onModels = !!data && cards.some((c) => c.base != null);
  const used = key(ctx, kx, ky, kw, tall ? 2 : 3, { spec, onModels, cards });
  if (note) {
    const room = tall ? TOP.tall - ky - used - 12 : ty + th - ky - used; let z = 18, lines;
    for (; ; z -= 0.5) { ctx.font = `550 ${z}px ${FONT}`; lines = wrapped(ctx, note, kw); if (lines.length * z * 1.3 <= room || z <= 12) break; }
    lines.slice(0, Math.max(0, Math.floor(room / (z * 1.3)))).forEach((l, i) => put(ctx, l, kx, ky + used + z + 2 + i * z * 1.3, { size: z, weight: 550, colour: SOFT }));
  }

  const { names, first } = ranksOf(cards);
  placesOf(layout, n, fullness(cards, simple)).forEach((p, i) => {
    const card = cards[i], scene = data && card.base != null ? data.scenarios[card.base] : null, q = p.panel, keep = keepOf(p, names[i]);
    ctx.save();
    box(ctx, p.x, p.y, p.w, p.h, 16); ctx.clip();
    ctx.save(); ctx.translate(p.map.x, p.map.y); drawMap(ctx, { W: p.map.w, H: p.map.h, card, scene, grid: data?.grid, spec, k: p.k, keep }); ctx.restore();
    if (!first[i]) ctx.fillStyle = PANEL; else { const g = ctx.createLinearGradient(q.x, q.y, q.x + q.w * 0.3, q.y + q.h); g.addColorStop(0, FIRST[0]); g.addColorStop(1, FIRST[1]); ctx.fillStyle = g; }
    ctx.fillRect(q.x, q.y, q.w, q.h);
    drawShare(ctx, p, card, names[i], share, first[i]);
    panel(ctx, { ...q, card, i, first: first[i], scene: spec.bars ? scene : null, simple });
    ctx.restore();
  });

  const site = 'myweatheruk.com', sw = put(ctx, site, W - pad, H - (tall ? 36 : 20), { size: 27, weight: 850, colour: '#7DBBFF', align: 'right' });
  let z = 16, lines;
  for (; ; z -= 0.5) { ctx.font = `550 ${z}px ${FONT}`; lines = wrapped(ctx, source, W - 2 * pad - sw - 40); if (lines.length <= (tall ? 3 : 1) || z <= 11) break; }
  lines.slice(0, 3).forEach((l, i) => put(ctx, l, pad, H - (tall ? 62 : 22) + i * 20, { size: z, weight: 550, colour: SOFT }));
}
