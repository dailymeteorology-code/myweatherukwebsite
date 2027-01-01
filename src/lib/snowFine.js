/* Snow Watch's detailed maps (30 Dec 2026, at the user's request: "a detailed map for wind gust strengths and how much snow will fall ... very detailed
   and you are able to zoom in and out"). The numbers are server/snowwatch/fine.py's, a byte for each of the 1.3 million squares of 500 m that are land in the UK
   and Ireland, a layer at a time. The squares and everything drawn over them (coast, counties, roads, towns, the low's way) are in one projection,
   the UKV's, so the map is painted pixel by pixel for the frame on screen: its edges stay sharp however far it is zoomed. */
import { FONT, box, drawPin, look, text, wayOf } from './snowWatch.js';

/* ── the projection: Lambert's equal-area one on WGS84 round 54.9 N, 2.5 W, in metres (as server/locationWeather.js) ── */
const D = Math.PI / 180, A = 6378137, FL = 1 / 298.257223563, E2 = FL * (2 - FL), EC = Math.sqrt(E2);
const qf = (s) => (1 - E2) * (s / (1 - E2 * s * s) - (1 / (2 * EC)) * Math.log((1 - EC * s) / (1 + EC * s)));
const QP = qf(1), RQ = A * Math.sqrt(QP / 2), PHI = 54.9 * D, LAM = -2.5 * D, B1 = Math.asin(qf(Math.sin(PHI)) / QP);
const DD = (A * Math.cos(PHI) / Math.sqrt(1 - E2 * Math.sin(PHI) ** 2)) / (RQ * Math.cos(B1)), S1 = Math.sin(B1), C1 = Math.cos(B1);
export function toMap(lon, lat) {
  const b = Math.asin(qf(Math.sin(lat * D)) / QP), dl = lon * D - LAM, c = Math.cos(b), s = Math.sin(b), bb = RQ * Math.sqrt(2 / (1 + S1 * s + C1 * c * Math.cos(dl)));
  return [bb * DD * c * Math.sin(dl), (bb / DD) * (C1 * s - S1 * c * Math.cos(dl))];
}
export function toLonLat(x, y) {
  const p = Math.hypot(x / DD, y * DD);
  if (p < 1e-6) return [-2.5, 54.9];
  const c = 2 * Math.asin(p / (2 * RQ)), sc = Math.sin(c), cc = Math.cos(c), be = Math.asin(cc * S1 + (DD * y * sc * C1) / p);
  const lon = LAM + Math.atan2(x * sc, DD * p * C1 * cc - DD * DD * y * S1 * sc);
  const e4 = E2 * E2, e6 = e4 * E2;
  const lat = be + (E2 / 3 + (31 * e4) / 180 + (517 * e6) / 5040) * Math.sin(2 * be) + ((23 * e4) / 360 + (251 * e6) / 3780) * Math.sin(4 * be) + ((761 * e6) / 45360) * Math.sin(6 * be);
  return [lon / D, lat / D];
}

/* the squares: their west and north edge, how many, and how large (ground.npz) */
export const SQ = { x0: -567000, yt: 691000, nx: 1804, ny: 2704, d: 500 };

/* ── what the maps show ── */
const PINK = { light: ['#FCE4F2', '#F8C6E4', '#F09FD2', '#E273BF', '#C94BAE', '#A82F9C', '#822187', '#5C176E', '#3A0C50'], dark: ['#4A2A4A', '#6B3767', '#8F4685', '#B457A2', '#D46FBC', '#EC91D1', '#F8B4E2', '#FDD3EF', '#FFF0FA'] };
const WIND = { light: ['#E4F3EC', '#C3E6DA', '#93D3C4', '#5DB8B0', '#2F97A0', '#1D748E', '#1B5279', '#1C355F', '#170F3D'], dark: ['#173A3B', '#1C5353', '#23716F', '#2F918B', '#46B1A5', '#73CDBC', '#A3E3D1', '#CDF3E6', '#F2FFFA'] };
const CHANCE = [5, 10, 20, 30, 40, 50, 60, 70, 80];
export const THEMES = {
  snow: { name: 'Snow', dot: '#D649AE', colours: PINK, unit: 'cm', at: [0.3, 1, 2, 3, 5, 7, 10, 15, 25],
    views: [['snow', 'Best estimate', 'New snow lying on the ground at its deepest, cm'], ['snow_most', 'Could reach', 'One forecast in ten has more than this, cm'], ['snow_1', 'Chance of 1 cm', 'Chance of 1 cm of snow or more lying, %'], ['snow_5', 'Chance of 5 cm', 'Chance of 5 cm of snow or more lying, %'], ['snow_10', 'Chance of 10 cm', 'Chance of 10 cm of snow or more lying, %']] },
  gust: { name: 'Wind gusts', dot: '#1D8E94', colours: WIND, unit: 'mph', at: [30, 35, 40, 45, 50, 55, 60, 70, 80],
    views: [['gust', 'Best estimate', 'Strongest gusts, mph'], ['gust_most', 'Could reach', 'One forecast in ten has more than this, mph'], ['gust_50', 'Chance of 50 mph', 'Chance of gusts of 50 mph or more, %'], ['gust_60', 'Chance of 60 mph', 'Chance of gusts of 60 mph or more, %'], ['gust_70', 'Chance of 70 mph', 'Chance of gusts of 70 mph or more, %']] },
};
/* the thunderstorm outlook's own levels and colours (lib/stormRisk.js), 36 to a level */
export const STORMS = { at: [1, 2, 3, 4, 5, 6], words: ['Low', 'Marginal', 'Slight', 'Enhanced', 'Moderate', 'High'], colours: ['#7DD3FC', '#4ADE80', '#FACC15', '#FB923C', '#EF4444', '#C026D3'] };
/* (a watch of days has each day's own layers: d0_snow, d1_snow_5 …) */
export const isChance = (id) => /_\d+$|^way_/.test(id);
export const themeOf = (id) => (id === 'storms' ? 'storms' : id.startsWith('gust') ? 'gust' : 'snow');
/** The steps and colours a layer is drawn in. */
export function scaleOf(id, light) {
  if (id === 'storms') return { at: STORMS.at, colours: STORMS.colours, words: STORMS.words, unit: '' };
  const t = THEMES[themeOf(id)];
  return { at: isChance(id) ? CHANCE : t.at, colours: t.colours[light ? 'light' : 'dark'], unit: isChance(id) ? '%' : t.unit };
}
/** A value in words, as a town or the pointer has it. */
export function valueText(id, v, unit = true) {
  if (v == null) return '';
  if (isChance(id)) return v < 1 ? (unit ? '0%' : '0') : `${Math.round(v)}${unit ? '%' : ''}`;
  if (id.startsWith('gust')) return `${Math.round(v)}${unit ? ' mph' : ''}`;
  if (id === 'storms') return v >= 1 ? STORMS.words[Math.min(5, Math.floor(v) - 1)] : 'None';
  const s = v < 0.1 ? '0' : v < 0.95 ? '<1' : String(Math.round(v));
  return unit ? `${s} cm` : s;
}

/* ── what is fetched, once each ── */
let groundP = null;
/** Which squares are land, and the number of each in the server's file; the relief; coast and counties; towns; roads. */
export function loadGround() {
  groundP ||= (async () => {
    const json = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(`${u}: ${r.status}`); return r.json(); });
    const [runs, relief, counties, towns, roads] = await Promise.all([
      fetch('/geo/isles-land.bin').then((r) => { if (!r.ok) throw new Error(`the land: ${r.status}`); return r.arrayBuffer(); }).then((b) => new Uint16Array(b)),
      new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => no(new Error('the relief')); im.src = '/geo/isles-relief.webp'; }),
      json('/geo/uk-ie-counties.json'), json('/geo/uk-ie-towns.json'), json('/geo/main-roads.json')]);
    const flat = (ring) => { const a = new Float32Array(ring.length); for (let i = 0; i < ring.length; i += 2) { const [x, y] = toMap(ring[i], ring[i + 1]); a[i] = x; a[i + 1] = y; } return a; };
    const cv = document.createElement('canvas'); cv.width = SQ.nx; cv.height = SQ.ny;
    const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(relief, 0, 0);
    const px = g.getImageData(0, 0, SQ.nx, SQ.ny).data, shade = new Uint8Array(SQ.nx * SQ.ny);
    for (let i = 0; i < shade.length; i += 1) shade[i] = px[4 * i];
    cv.width = 0;
    return {
      runs, shade,
      counties: counties.areas.flatMap((a) => a.polys.flat().map((r) => ({ line: flat(r), box: boxOf(flat(r)) }))),
      around: Object.values(counties.context).filter((c) => /^(FRA|BEL|NLD)/.test(c.id)).flatMap((c) => c.polys.flat().map(flat)),
      towns: towns.rows.map(([name, lon, lat, pop]) => { const [x, y] = toMap(lon, lat); return { name, x, y, pop }; }).sort((a, b) => b.pop - a.pop),
      roads: roads.roads.filter((r) => /^M\d|\(M\)$/.test(r.name)).map((r) => ({ name: r.name, line: flat(r.line) })), mains: roads.roads.filter((r) => !/^M\d|\(M\)$/.test(r.name)).map((r) => ({ name: r.name, line: flat(r.line) })),
    };
  })().catch((e) => { groundP = null; throw e; });
  return groundP;
}
function boxOf(a) { let w = 1e9, e = -1e9, s = 1e9, n = -1e9; for (let i = 0; i < a.length; i += 2) { w = Math.min(w, a[i]); e = Math.max(e, a[i]); s = Math.min(s, a[i + 1]); n = Math.max(n, a[i + 1]); } return { w, e, s, n }; }

const kept = new Map();
/** A layer as values on all the squares (NaN over the sea). The last few are kept, each of them twenty megabytes. */
export function loadLayer(fine, id) {
  const key = `${fine.stamp} ${id}`;
  if (kept.has(key)) { const p = kept.get(key); kept.delete(key); kept.set(key, p); return p; }
  const p = Promise.all([loadGround(), fetch(`/api/snow-watch/map/${fine.stamp}/${id}`).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.arrayBuffer(); })]).then(([ground, b]) => {
    const raw = new Uint8Array(b), unit = fine.layers.find((l) => l.id === id).unit, of = new Float32Array(256).fill(NaN), out = new Float32Array(SQ.nx * SQ.ny).fill(NaN);
    for (let i = 0; i < 255; i += 1) of[i] = unit === 'cm' ? fine.cm[i] ?? NaN : unit === 'risk' ? i / 36 : i;
    let at = 0, k = 0;
    ground.runs.forEach((n, i) => { if (i % 2) for (let j = 0; j < n; j += 1) { out[at + j] = of[raw[k]]; k += 1; } at += n; });
    return out;
  }).catch((e) => { kept.delete(key); throw e; });
  kept.set(key, p);
  while (kept.size > (globalThis.innerWidth < 768 ? 2 : 4)) kept.delete(kept.keys().next().value);
  return p;
}
/** The value of a layer at a place of the map: the square it is on, or the nearest land within 3 km. */
export function valueAtMap(a, x, y) {
  const i0 = Math.floor((x - SQ.x0) / SQ.d), j0 = Math.floor((SQ.yt - y) / SQ.d);
  for (let r = 0; r <= 6; r += 1) {
    let sum = 0, n = 0;
    for (let j = j0 - r; j <= j0 + r; j += 1) for (let i = i0 - r; i <= i0 + r; i += 1) {
      if (Math.max(Math.abs(i - i0), Math.abs(j - j0)) !== r || i < 0 || j < 0 || i >= SQ.nx || j >= SQ.ny) continue;
      const v = a[j * SQ.nx + i];
      if (v === v) { sum += v; n += 1; }
    }
    if (n) return sum / n;
  }
  return null;
}

/* ── the frame: its middle (m) and how many metres a pixel is ── */
export const PLACES = { south: { w: -330000, e: 312000, s: -562000, n: -60000 }, all: { w: -545000, e: 322000, s: -640000, n: 678000 } };
export function fit(W, H, b) { const m = Math.max((b.e - b.w) / W, (b.n - b.s) / H); return { x: (b.w + b.e) / 2, y: (b.n + b.s) / 2, m }; }
export const NEAREST = 60;                                           // metres a pixel, at the most
/** A frame kept within the maps' squares and between the whole map and `NEAREST`. */
export function within(v, W, H) {
  const far = fit(W, H, PLACES.all).m, m = Math.max(NEAREST, Math.min(far, v.m)), b = PLACES.all, hold = (c, lo, hi, half) => (hi - lo <= 2 * half ? (lo + hi) / 2 : Math.max(lo + half, Math.min(hi - half, c)));
  return { m, x: hold(v.x, b.w, b.e, (W * m) / 2), y: hold(v.y, b.s, b.n, (H * m) / 2) };
}
const rgb = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));

/** The field and the relief, painted into a picture of W x H pixels for a frame. */
export function paint(W, H, v, { a, shade, scale, light }) {
  const im = new ImageData(W, H), out = new Uint32Array(im.data.buffer), { nx, ny, d } = SQ, step = v.m / d;
  const c = look(light), land = rgb(c.land), cols = scale.colours.map(rgb), at = scale.at, n = at.length, depth = light ? 0.62 : 0.8;
  const gx = (v.x - (W / 2) * v.m - SQ.x0) / d - 0.5 + step / 2, gy = (SQ.yt - v.y - (H / 2) * v.m) / d - 0.5 + step / 2;
  for (let q = 0, p = 0; q < H; q += 1) {
    const y = gy + q * step, j = Math.floor(y), fy = y - j;
    for (let r = 0; r < W; r += 1, p += 1) {
      const x = gx + r * step, i = Math.floor(x);
      if (i < 0 || j < 0 || i >= nx - 1 || j >= ny - 1) continue;
      const fx = x - i, k = j * nx + i, w0 = (1 - fx) * (1 - fy), w1 = fx * (1 - fy), w2 = (1 - fx) * fy, w3 = fx * fy;
      let val = 0, w = 0;
      if (a) {                                                       // between the squares that are land
        const v0 = a[k], v1 = a[k + 1], v2 = a[k + nx], v3 = a[k + nx + 1];
        if (v0 === v0) { val += v0 * w0; w += w0; }
        if (v1 === v1) { val += v1 * w1; w += w1; }
        if (v2 === v2) { val += v2 * w2; w += w2; }
        if (v3 === v3) { val += v3 * w3; w += w3; }
        val = w > 0 ? val / w : 0;
      }
      let t = 0;
      while (t < n && val >= at[t] - 1e-6) t += 1;
      const col = t ? cols[t - 1] : land, s = shade[k] * w0 + shade[k + 1] * w1 + shade[k + nx] * w2 + shade[k + nx + 1] * w3;
      const f = 1 + ((s - 128) / 128) * depth, u = (z) => { const e = z * f; return e > 255 ? 255 : e; };
      out[p] = 0xff000000 | (u(col[2]) << 16) | (u(col[1]) << 8) | u(col[0]);
    }
  }
  return im;
}

const trace = (ctx, a, X, Y, close) => { ctx.moveTo(X(a[0]), Y(a[1])); for (let i = 2; i < a.length; i += 2) ctx.lineTo(X(a[i]), Y(a[i + 1])); if (close) ctx.closePath(); };
/* how many people a town needs to be named, by how far in the map is */
const least = (m) => (m > 900 ? 250000 : m > 600 ? 120000 : m > 400 ? 60000 : m > 250 ? 25000 : m > 140 ? 9000 : 0);

/** The whole map in a box of W x H: the sea, the field on the land with its relief, the coast, the roads, the low's way, the towns with their values, a pin.
    `keep`: boxes where no word goes (the buttons over it); `q`: how fine the field is painted (pixels of it to one of the box), `size`: how large the words are, `values`: a number by each town. */
export function drawFine(ctx, { W, H, view: v, a, id, ground, light = true, q = 1, size = 1, watch = null, pin = null, roads = true, values = true, names = null, keep = [] }) {
  const c = look(light), scale = scaleOf(id, light), X = (x) => W / 2 + (x - v.x) / v.m, Y = (y) => H / 2 - (y - v.y) / v.m;
  const seen = (b) => X(b.e) > 0 && X(b.w) < W && Y(b.s) > 0 && Y(b.n) < H;
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
  ctx.fillStyle = c.sea; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = c.plain; ctx.strokeStyle = c.coast; ctx.lineWidth = 0.7 * size; ctx.lineJoin = 'round';
  ctx.beginPath(); for (const r of ground.around) trace(ctx, r, X, Y, true); ctx.fill();
  const here = ground.counties.filter((r) => seen(r.box)), all = new Path2D();
  for (const r of here) trace(all, r.line, X, Y, true);
  const w = Math.max(1, Math.round(W * q)), h = Math.max(1, Math.round(H * q)), cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  cv.getContext('2d').putImageData(paint(w, h, { ...v, m: (v.m * W) / w }, { a, shade: ground.shade, scale, light }), 0, 0);
  ctx.save(); ctx.clip(all, 'nonzero'); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(cv, 0, 0, W, H); ctx.restore(); cv.width = 0;
  ctx.globalAlpha = 0.4; ctx.lineWidth = 0.55 * size; ctx.stroke(all); ctx.globalAlpha = 1;                      // the counties, faint; the coast is theirs too

  const taken = [...keep], free = (x0, y0, x1, y1) => { if (x0 < 3 || y0 < 3 || x1 > W - 3 || y1 > H - 3) return false; for (const t of taken) if (x0 < t[2] && x1 > t[0] && y0 < t[3] && y1 > t[1]) return false; taken.push([x0, y0, x1, y1]); return true; };
  if (roads && v.m < 700) {
    const ink = light ? '#1F56B5' : '#7FB0FF', under = light ? 'rgba(255,255,255,0.85)' : 'rgba(8,14,26,0.8)', wide = (v.m < 220 ? 2.6 : 1.7) * size;
    const line = (list, colour, lw) => { ctx.beginPath(); for (const r of list) trace(ctx, r.line, X, Y); ctx.strokeStyle = under; ctx.lineWidth = lw + 1.8 * size; ctx.stroke(); ctx.strokeStyle = colour; ctx.lineWidth = lw; ctx.stroke(); };
    ctx.lineCap = 'round';
    if (v.m < 330) line(ground.mains, light ? '#6B7687' : '#A3AEBF', wide * 0.55);
    line(ground.roads, ink, wide);
  }
  if (watch) drawWayLine(ctx, watch, X, Y, { W, H, size, light, free });
  /* the towns, the largest first, each only where its name has room; the chosen place before them */
  const z = 11.5 * size, least_ = names ?? least(v.m);
  ctx.textBaseline = 'alphabetic';
  if (pin) { const [mx, my] = toMap(pin.lon, pin.lat), x = X(mx), y = Y(my); if (x > 0 && x < W && y > 0 && y < H) { taken.push([x - 9 * size, y - 26 * size, x + 9 * size, y + 1]); drawPin(ctx, x, y, 7 * size, light); town(ctx, { name: pin.name, x: mx, y: my }, 1); } }
  const [lx, ly] = toMap(-0.128, 51.507);
  for (const t of ground.towns) { if (t.pop < least_) break; if (v.m > 130 && ((t.name !== 'London' && Math.hypot(t.x - lx, t.y - ly) < 24000) || t.name === 'Milton Keynes')) continue;      // a borough before its city: only from close by
    if (!pin || t.name !== pin.name) town(ctx, t); }
  function town(g, t, own = 0) {
    const x = X(t.x), y = Y(t.y);
    if (x < 6 || x > W - 6 || y < 6 || y > H - 6) return;
    const s = z * (own || t.pop > 300000 ? 1.12 : t.pop > 80000 ? 1 : 0.92), worth = values && a ? valueAtMap(a, t.x, t.y) : null, val = worth == null || (!isChance(id) && ((/^(?:d\d_)?snow/.test(id) && worth < 0.1) || (id === 'storms' && worth < 1))) ? '' : valueText(id, worth, false);      // (no snow: the name alone)
    g.font = `750 ${s}px ${FONT}`;
    const tw = g.measureText(t.name).width; g.font = `850 ${s * 1.08}px ${FONT}`;
    const vw = val ? g.measureText(val).width : 0, half = Math.max(tw, vw) / 2 + 2, tall = s * (val ? 2.25 : 1.1);
    /* under its dot, or over it */
    const below = free(x - half, y + 2, x + half, y + 5 * size + tall), above = !below && !own && free(x - half, y - 5 * size - tall, x + half, y - 2);
    /* or beside it, where that is all there is room for */
    const side = below || above || own ? 0 : [1, -1].find((d) => free(d > 0 ? x + 4 * size : x - 4 * size - 2 * half, y - tall / 2, d > 0 ? x + 4 * size + 2 * half : x - 4 * size, y + tall / 2)) || 0;
    if (!below && !above && !own && !side) return;
    const top = side ? y - tall / 2 : above ? y - 5 * size - tall : y + 4 * size, mid = x + side * (half + 5 * size);
    if (!own) { g.beginPath(); g.arc(x, y, 2.1 * size, 0, 7); g.fillStyle = c.ink; g.fill(); g.strokeStyle = c.halo; g.lineWidth = 1.2 * size; g.stroke(); }
    text(g, t.name, mid, top + s * 0.9, { size: s, weight: 750, colour: c.ink, align: 'center', halo: c.halo });
    if (val) text(g, val, mid, top + s * 2.05, { size: s * 1.08, weight: 850, colour: c.ink, align: 'center', halo: c.halo });
  }
  if (roads && v.m < 700) shields(ctx, ground.roads, X, Y, { W, H, size, free });
  ctx.restore();
}
/* the motorways' numbers, on their lines where there is room */
function shields(ctx, roads, X, Y, { W, H, size, free }) {
  const s = 9.5 * size;
  ctx.font = `800 ${s}px ${FONT}`;
  for (const r of roads) {
    const n = r.line.length / 2, w = ctx.measureText(r.name).width + 7 * size, h = s + 5 * size;
    for (const f of [0.5, 0.25, 0.75, 0.38, 0.62, 0.12, 0.88]) {
      const k = Math.floor(n * f), x = X(r.line[2 * k]), y = Y(r.line[2 * k + 1]);
      if (x < 0 || y < 0 || x > W || y > H || !free(x - w / 2 - 2, y - h / 2 - 2, x + w / 2 + 2, y + h / 2 + 2)) continue;
      ctx.fillStyle = '#1F56B5'; box(ctx, x - w / 2, y - h / 2, w, h, 3 * size); ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = size; ctx.stroke();
      text(ctx, r.name, x, y + s * 0.36, { size: s, weight: 800, colour: '#fff', align: 'center' });
      break;
    }
  }
}
/* the likeliest way of the low, with the hours along it */
function drawWayLine(ctx, watch, X, Y, { W, H, size, light, free }) {
  const way = wayOf(watch).map((r) => { const [x, y] = toMap(r.lon, r.mid); return [X(x), Y(y), r.h]; });
  if (way.length < 4) return;
  const ink = light ? '#0B1A31' : '#F2F6FB', under = light ? 'rgba(255,255,255,0.9)' : 'rgba(8,14,26,0.85)';
  const go = () => { ctx.beginPath(); way.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke(); };
  ctx.lineCap = 'butt'; ctx.strokeStyle = under; ctx.lineWidth = 4.6 * size; go();
  ctx.strokeStyle = ink; ctx.lineWidth = 2.1 * size; ctx.setLineDash([8 * size, 5 * size]); go(); ctx.setLineDash([]);
  const t0 = Date.parse(watch.event.track[0]), s = 10.5 * size;
  for (let i = 1; i < way.length; i += 1) {
    const [x0, y0, h0] = way[i - 1], [x1, y1, h1] = way[i], k = Math.ceil(h0 / 3) * 3;
    if (!(h1 > h0 && k <= h1)) continue;
    const f = (k - h0) / (h1 - h0), x = x0 + f * (x1 - x0), y = y0 + f * (y1 - y0);
    if (x < 16 || x > W - 16 || y < 16 || y > H - 16) continue;
    ctx.beginPath(); ctx.arc(x, y, 8.5 * size, 0, 7); ctx.fillStyle = '#D92D3A'; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.6 * size; ctx.stroke();
    text(ctx, 'L', x, y + 4 * size, { size: 11.5 * size, weight: 900, colour: '#fff', align: 'center' });
    const hour = new Date(t0 + k * 3600e3).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' });
    free(x - 10 * size, y - 10 * size, x + 10 * size, y + 10 * size);
    if (free(x - 17 * size, y - 11 * size - s, x + 17 * size, y - 10 * size)) text(ctx, hour, x, y - 12 * size, { size: s, weight: 800, colour: ink, align: 'center', halo: under });
  }
}
