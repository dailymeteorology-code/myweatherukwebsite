/* The Scenarios graphic, drawn on a canvas (29 Dec 2026): three ways a day could go, side by side (1920 x 1080) or one under the other
   (1080 x 1920). Each has its likelihood and rank on top, whether it gains, keeps or loses support, and a map of the UK with its own forecast: the
   day's rain and snow or its strongest gusts, with the figures at the towns, the low and the way it comes. Everything is in the graphic's own
   units; the caller scales the canvas. */
import { GRIDS, projection } from '../../lib/modelGrids.js';
import { rankNames, supportOf } from '../../lib/scenarioWords.js';

export const SIZES = { wide: [1920, 1080], tall: [1080, 1920] };
const FONT = "'MWUK Inter', 'Segoe UI', system-ui, sans-serif";
/** The graphic's own typeface, under a name of its own: a canvas draws with the next best where a font is not there yet. */
export async function loadFont() {
  if ([...document.fonts].some((f) => f.family.replace(/['"]/g, '') === 'MWUK Inter')) return;
  try { document.fonts.add(await new FontFace('MWUK Inter', "url('/fonts/inter-latin.woff2')", { weight: '100 900' }).load()); } catch { /* the next best then */ }
}
/* the relief picture (public/geo/relief-dark.webp) and the maps: equal-area round 53.5 N 3 W, metres */
const MAP = projection({ name: 'scenario', lat0: 53.5, lon0: -3, nx: 2050, ny: 1700, dx: 2000, x0: -2099000, yTop: 1799000 });
const RELIEF = { x0: -2100e3, yTop: 1800e3, dx: 2000 };
/* what a map shows: the middle, and how many metres from top to bottom at the least, and from side to side */
export const VIEWS = { uk: { label: 'UK', cx: -75e3, cy: 62e3, h: 1100e3, w: 850e3 }, far: { label: 'Atlantic and Europe', cx: -60e3, cy: 0, h: 1660e3, w: 1500e3 } };
export const LAYERS = { wet: 'Rain and snow', gust: 'Wind gusts' };
/* the bands of the maps: from this much on, this colour. Rain in mm and snow in cm over the day, gusts in mph */
const BANDS = {
  rain: [[2, '#8fd3ff'], [5, '#4aa8ff'], [10, '#1f6bef'], [20, '#1637a8'], [35, '#ffd23f']],
  snow: [[1, '#ffc2ec'], [3, '#f586dc'], [6, '#d14fd6'], [10, '#8b2fc9'], [20, '#4c1a8a']],
  gust: [[35, '#ffe27a'], [45, '#ffb52e'], [55, '#ff7a1f'], [65, '#e8312f'], [75, '#a3127a']],
};
const UNIT = { rain: 'mm', snow: 'cm', gust: 'mph' };
export const SUPPORT = { gaining: '#34d399', same: '#cbd5e1', losing: '#fb7a6b', none: '#94a3b8' };
const RANK = ['#ffffff', '#dbe6f5', '#b3c3da'];

const TOWNS = [['London', 51.5, -0.12], ['Birmingham', 52.48, -1.89], ['Cardiff', 51.48, -3.18], ['Belfast', 54.6, -5.93], ['Glasgow', 55.86, -4.25], ['Leeds', 53.8, -1.55], ['Plymouth', 50.37, -4.14], ['Norwich', 52.63, 1.3], ['Inverness', 57.48, -4.22],
  ['Newcastle', 54.98, -1.62], ['Dublin', 53.35, -6.26], ['Aberdeen', 57.15, -2.1], ['Paris', 48.86, 2.35], ['Amsterdam', 52.37, 4.9], ['Brest', 48.39, -4.49], ['Cork', 51.9, -8.47]];

/* ── the fields ── */
const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
/** A scenario's pressure (hPa) and the day's amounts (rain mm, snow cm, gusts mph), NaN where there is none. */
export function unpack(card) {
  const p = card.mslp ? new Int16Array(bytes(card.mslp).buffer) : null, a = card.amounts || {};
  const amount = (b, k) => b && Float32Array.from(bytes(b), (v) => (v === 255 ? NaN : v / k));
  return { mslp: p && Float32Array.from(p, (v) => (v === -32768 ? NaN : v / 10)), snow: amount(a.snow, 4), rain: amount(a.rain, 2), gust: amount(a.gust, 1) };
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

/* a map's frame: metres to the graphic's units inside the box */
function frame(view, box) {
  const k = Math.min(box.h / view.h, box.w / view.w);
  /* no wider or taller than the relief reaches */
  const m = Math.max(k, box.w / 4060e3, box.h / 3360e3);
  const half = [box.w / 2 / m, box.h / 2 / m];
  const cx = Math.max(-2090e3 + half[0], Math.min(1990e3 - half[0], view.cx)), cy = Math.max(-1590e3 + half[1], Math.min(1790e3 - half[1], view.cy));
  const xy = (x, y) => [box.x + box.w / 2 + (x - cx) * m, box.y + box.h / 2 - (y - cy) * m];
  return { m, xy, back: (px, py) => MAP.inv(cx + (px - box.x - box.w / 2) / m, cy - (py - box.y - box.h / 2) / m), to: (lon, lat) => xy(...MAP.fwd(lon, lat)) };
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

/* ── small helpers ── */
function rounded(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
const font = (ctx, weight, size) => { ctx.font = `${weight} ${size}px ${FONT}`; };
/** Text broken into lines no wider than `w`. */
export function wrapped(ctx, text, w) {
  const lines = [];
  for (const word of String(text || '').split(/\s+/).filter(Boolean)) {
    const last = lines[lines.length - 1];
    if (last != null && ctx.measureText(`${last} ${word}`).width <= w) lines[lines.length - 1] = `${last} ${word}`; else lines.push(word);
  }
  return lines;
}
/* the largest size, from `size` down to `least`, at which the text takes no more than `most` lines */
function fitted(ctx, text, weight, size, least, w, most) {
  for (let s = size; ; s -= 1) { font(ctx, weight, s); const lines = wrapped(ctx, text, w); if ((lines.length <= most && lines.every((l) => ctx.measureText(l).width <= w)) || s <= least) return { s, lines: lines.slice(0, most) }; }
}
const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/* a smooth line through points (Catmull-Rom), as many points */
function smooth(pts, n = 14) {
  if (pts.length < 3) return pts;
  const out = [];
  for (let i = 0; i < pts.length - 1; i += 1) {
    const [a, b, c, d] = [pts[i - 1] || pts[i], pts[i], pts[i + 1], pts[i + 2] || pts[i + 1]];
    for (let k = 0; k < n; k += 1) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map((q) => 0.5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t2 + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t3)));
    }
  }
  return [...out, pts[pts.length - 1]];
}
/** The mark of the support, drawn: an arrow up, an arrow down, or a level bar. */
function supportMark(ctx, id, x, y, r, colour, ink) {
  ctx.fillStyle = colour;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = ink;
  const s = r * 0.56;
  ctx.beginPath();
  if (id === 'gaining' || id === 'losing') {
    const u = id === 'gaining' ? -1 : 1;
    ctx.moveTo(x, y + u * s * 1.1); ctx.lineTo(x + s, y + u * s * 0.02); ctx.lineTo(x + s * 0.38, y + u * s * 0.02); ctx.lineTo(x + s * 0.38, y - u * s);
    ctx.lineTo(x - s * 0.38, y - u * s); ctx.lineTo(x - s * 0.38, y + u * s * 0.02); ctx.lineTo(x - s, y + u * s * 0.02); ctx.closePath();
  } else { ctx.rect(x - s, y - s * 0.62, s * 2, s * 0.42); ctx.rect(x - s, y + s * 0.2, s * 2, s * 0.42); }
  ctx.fill();
}

/* ── one map ── */
/** The countries' outlines (loadCountries) as rings of the map's own metres; those far from the British Isles are left out. */
export const landOf = (countries) => Object.values(countries).flat(2).filter((ring) => ring.some(([lon, lat]) => lon > -28 && lon < 26 && lat > 38 && lat < 68)).map((ring) => ring.map(([lon, lat]) => MAP.fwd(lon, lat)));
/* the land in the graphic's units, whole rings: to be filled and to be drawn round */
function landPath(land, fr, box) {
  const path = new Path2D(), far = 300;
  for (const ring of land) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, last = null, n = 0;
    const pts = ring.map((p) => fr.xy(p[0], p[1]));
    for (const [x, y] of pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < box.x - 10 || x0 > box.x + box.w + 10 || y1 < box.y - 10 || y0 > box.y + box.h + 10) continue;
    for (const q of pts) {
      const near = q[0] > box.x - far && q[0] < box.x + box.w + far && q[1] > box.y - far && q[1] < box.y + box.h + far;
      if (last && Math.hypot(q[0] - last[0], q[1] - last[1]) < (near ? 0.6 : 25)) continue;
      if (n) path.lineTo(...q); else path.moveTo(...q);
      n += 1; last = q;
    }
    path.closePath();
  }
  return path;
}
const drawn = new WeakMap();                      // a card's fields and lines, worked out once
function fieldsOf(card, grid) {
  let f = drawn.get(card);
  if (!f) { f = unpack(card); f.lines = f.mslp ? isobars(f.mslp, grid) : {}; drawn.set(card, f); }
  return f;
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const bandOf = (kind, v) => { let b = -1; BANDS[kind].forEach(([from], i) => { if (v >= from) b = i; }); return b; };
/** What a place gets in a scenario: { kind, v } (v rounded, as written on the map), null for next to nothing. Snow goes before rain: it is what matters. */
export function amountAt(fields, grid, layer, lon, lat) {
  const [i, j] = cellOf(grid, lon, lat), of = (k) => (fields[k] ? at(fields[k], grid, i, j) : NaN);
  if (layer === 'gust') { const v = of('gust'); return v === v ? { kind: 'gust', v: Math.round(v) } : null; }
  const s = of('snow'), r = Math.round(of('rain'));
  return s >= BANDS.snow[0][0] ? { kind: 'snow', v: Math.round(s) } : r >= 1 ? { kind: 'rain', v: r } : null;
}
/* the forecast as clear bands of colour, their edges softened by no more than a point */
function weather(fields, grid, layer, fr, box, sharp) {
  const step = 1 / sharp, w = Math.ceil(box.w * sharp), h = Math.ceil(box.h * sharp), c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d'), im = g.createImageData(w, h), kinds = layer === 'gust' ? ['gust'] : ['rain', 'snow'];
  const ramps = Object.fromEntries(kinds.map((k) => [k, BANDS[k].map(([, hex]) => rgb(hex))]));
  /* places to cells on a coarse net, between them by straight lines: the same to a tenth of a cell, and many times faster */
  const N = 24, nw = Math.ceil(w / N) + 1, nh = Math.ceil(h / N) + 1, net = [];
  for (let b = 0; b < nh; b += 1) for (let a = 0; a < nw; a += 1) net.push(cellOf(grid, ...fr.back(box.x + a * N * step, box.y + b * N * step)));
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const a = Math.floor(x / N), b = Math.floor(y / N), u = x / N - a, v = y / N - b, k = b * nw + a;
    const [p, q] = [0, 1].map((n) => (net[k][n] * (1 - u) + net[k + 1][n] * u) * (1 - v) + (net[k + nw][n] * (1 - u) + net[k + nw + 1][n] * u) * v);
    for (const kind of kinds) {
      if (!fields[kind]) continue;
      const n = bandOf(kind, at(fields[kind], grid, p, q));
      if (n < 0) continue;
      const o = (y * w + x) * 4, col = ramps[kind][n];
      im.data[o] = col[0]; im.data[o + 1] = col[1]; im.data[o + 2] = col[2]; im.data[o + 3] = 255;
    }
  }
  g.putImageData(im, 0, 0);
  return c;
}

function theL(ctx, x, y, size, alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; font(ctx, 900, size);
  ctx.shadowColor = 'rgba(255,40,50,0.95)'; ctx.shadowBlur = size * 0.5 * (ctx.getTransform().a || 1);
  ctx.fillStyle = '#ff3b46'; ctx.fillText('L', x, y); ctx.fillText('L', x, y);
  ctx.shadowBlur = 0; ctx.lineJoin = 'round'; ctx.lineWidth = size * 0.1; ctx.strokeStyle = '#4a060d'; ctx.strokeText('L', x, y);
  ctx.fillStyle = '#ff4651'; ctx.fillText('L', x, y);
  ctx.restore();
}

function relief(ctx, picture, fr) {
  const [x, y] = fr.xy(RELIEF.x0, RELIEF.yTop), k = RELIEF.dx * fr.m;
  ctx.imageSmoothingQuality = 'high'; ctx.drawImage(picture, x, y, picture.width * k, picture.height * k);
}
function drawMap(ctx, card, box, { data, view, layer, show, assets }) {
  const fr = frame(VIEWS[view] || VIEWS.uk, box), fields = fieldsOf(card, data.grid), taken = [], sharp = Math.min(2, ctx.getTransform().a || 1);
  ctx.save();
  ctx.beginPath(); ctx.rect(box.x, box.y, box.w, box.h); ctx.clip();
  const sea = ctx.createLinearGradient(0, box.y, 0, box.y + box.h); sea.addColorStop(0, '#12385f'); sea.addColorStop(1, '#0c2747');
  ctx.fillStyle = sea; ctx.fillRect(box.x, box.y, box.w, box.h);
  const land = assets.land ? landPath(assets.land, fr, box) : null, clouds = weather(fields, data.grid, layer, fr, box, sharp);
  /* over the sea the forecast is only hinted at: the land is what it is for */
  ctx.globalAlpha = 0.26; ctx.drawImage(clouds, box.x, box.y, box.w, box.h); ctx.globalAlpha = 1;
  if (land) {
    ctx.save(); ctx.clip(land, 'evenodd');
    ctx.fillStyle = '#566d60'; ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.drawImage(clouds, box.x, box.y, box.w, box.h);
    if (assets.relief) { ctx.globalCompositeOperation = 'soft-light'; ctx.globalAlpha = 0.45; relief(ctx, assets.relief, fr); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; }
    ctx.restore();
    ctx.lineJoin = 'round'; ctx.lineWidth = 3.4; ctx.strokeStyle = 'rgba(5,14,30,0.55)'; ctx.stroke(land);
    ctx.lineWidth = 1.6; ctx.strokeStyle = '#f4f8ff'; ctx.stroke(land);
  }
  if (show.isobars) {
    ctx.lineWidth = 1.6; ctx.strokeStyle = 'rgba(255,255,255,0.42)'; ctx.lineJoin = 'round';
    for (const lines of Object.values(fields.lines)) for (const line of lines) {
      ctx.beginPath();
      line.forEach(([i, j], n) => { const q = fr.to(...placeOf(data.grid, i, j)); if (n) ctx.lineTo(...q); else ctx.moveTo(...q); });
      ctx.stroke();
    }
  }
  /* the low, and the way it comes: a white line that grows towards its end, broken where the low stands */
  const inside = ([x, y], pad = 0) => x > box.x + pad && x < box.x + box.w - pad && y > box.y + pad && y < box.y + box.h - pad;
  const { low, track } = card, near = (p, q, r) => Math.hypot(p[0] - q[0], p[1] - q[1]) < r, EDGE = 26;
  const at0 = low && fr.to(low.lon, low.lat), seen = at0 && inside(at0, -12);
  const main = seen ? [Math.max(box.x + 36, Math.min(box.x + box.w - 36, at0[0])), Math.max(box.y + 40, Math.min(box.y + box.h - 40, at0[1]))] : at0;   // whole, right at the edge too
  /* its pressure stands under it, or over it where there is no room, or one of the largest cities, under it */
  const city = main && show.towns && TOWNS.slice(0, 6).map(([, la, lo]) => fr.to(lo, la)).filter((p) => Math.abs(p[0] - main[0]) < 80), free = (d) => main[1] + d * 74 > box.y && main[1] + d * 74 < box.y + box.h && !(city || []).some((p) => (p[1] - main[1]) * d > 0 && (p[1] - main[1]) * d < 100);
  const under = main && !free(1) && (free(-1) || main[1] + 74 > box.y + box.h) ? -53 : 50;
  if (low && show.track) {
    const curve = smooth(track.map((p) => fr.to(p.lon, p.lat))), from = curve.findIndex((p) => inside(p, EDGE));
    if (from >= 0) {
      const rest = curve.slice(from), end = rest.findIndex((p) => !inside(p, EDGE)), way = end < 0 ? rest : rest.slice(0, end), n = way.length;
      ctx.lineCap = 'round';
      const parts = [[]];                                                     // unbroken lengths
      way.forEach((p) => { if (seen && near(p, main, 58)) { if (parts[parts.length - 1].length) parts.push([]); } else parts[parts.length - 1].push(p); });
      const tip = way[n - 1], before = way[Math.max(0, n - 7)], headed = n > 7 && !(seen && near(tip, main, 80));
      for (const [colour, wide] of [['rgba(5,14,30,0.7)', 13], ['#ffffff', 7]]) {
        ctx.strokeStyle = colour; ctx.lineWidth = wide;
        for (const part of parts) if (part.length > 1) { ctx.beginPath(); part.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p))); ctx.stroke(); }
        if (headed) {
          const a = Math.atan2(tip[1] - before[1], tip[0] - before[0]), size = 25;
          ctx.fillStyle = colour; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(tip[0] + Math.cos(a) * size * 0.7, tip[1] + Math.sin(a) * size * 0.7);
          for (const turn of [2.4, -2.4]) ctx.lineTo(tip[0] + Math.cos(a + turn) * size, tip[1] + Math.sin(a + turn) * size);
          ctx.closePath(); if (wide > 7) ctx.stroke(); ctx.fill();
        }
      }
      if (headed) taken.push({ x: tip[0] - 24, y: tip[1] - 24, w: 48, h: 48 });               // the line itself may pass behind a town's figure
    }
  }
  if (seen) taken.push({ x: main[0] - 28, y: main[1] - (under < 0 ? 66 : 36), w: 56, h: 100 });
  let away = null;
  if (low && !seen) {                                                         // off this map: told at the edge, on the side it is on
    const x = Math.max(box.x + 48, Math.min(box.x + box.w - 48, main[0])), y = Math.max(box.y + 58, Math.min(box.y + box.h - 84, main[1]));
    away = { x, y, a: Math.atan2(main[1] - y, main[0] - x) };
    taken.push({ x: x - 44, y: y - 50, w: 88, h: 122 });
  }
  /* the forecast at the towns: the figure on its own colour, the name under it; one that would touch another stands a little aside, a line to its
     dot, or is left out */
  if (show.towns) {
    ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'; ctx.textAlign = 'center';
    const small = (VIEWS[view] || VIEWS.uk) === VIEWS.uk ? 1 : 0.84, fs = 23 * small, ns = 17 * small, chips = [];
    for (const [name, lat, lon] of TOWNS) {
      const [x, y] = fr.to(lon, lat), got = amountAt(fields, data.grid, layer, lon, lat);
      const say = got ? `${got.v} ${UNIT[got.kind]}` : layer === 'gust' ? '' : 'Dry';
      font(ctx, 850, fs); const pw = say ? ctx.measureText(say).width + 20 * small : 0;
      font(ctx, 750, ns); const nw = ctx.measureText(name).width, w = Math.max(pw, nw + 6), h = (say ? 54 : 22) * small;
      const spot = [[0, 0], [0, -h * 0.5], [0, h * 0.5], [w * 0.5, 0], [-w * 0.5, 0], [w * 0.55, -h * 0.5], [-w * 0.55, -h * 0.5], [w * 0.55, h * 0.5], [-w * 0.55, h * 0.5], [0, h * 0.8], [0, -h * 0.8], [w * 0.8, h * 0.3], [-w * 0.8, h * 0.3]]
        .map(([dx, dy]) => ({ x: x + dx - w / 2, y: y + dy - h / 2, w, h }))
        .find((q) => q.x > box.x + 6 && q.x + w < box.x + box.w - 6 && q.y > box.y + 6 && q.y + h < box.y + box.h - 6 && !taken.some((t) => hit(t, { x: q.x - 3, y: q.y - 3, w: w + 6, h: h + 6 })));
      if (!spot) continue;
      taken.push(spot); chips.push({ name, x, y, w, h, pw, got, say, spot });
    }
    for (const { x, y, w, h, spot } of chips) {
      if (x > spot.x - 2 && x < spot.x + w + 2 && y > spot.y - 2 && y < spot.y + h + 2) continue;
      const to = [spot.x + w / 2, spot.y + h * 0.3];
      for (const [colour, wide] of [['rgba(5,14,30,0.8)', 5], ['#ffffff', 2]]) { ctx.strokeStyle = colour; ctx.lineWidth = wide; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(...to); ctx.stroke(); ctx.fillStyle = colour; ctx.beginPath(); ctx.arc(x, y, wide > 2 ? 6.5 : 4.5, 0, Math.PI * 2); ctx.fill(); }
    }
    for (const { name, w, h, pw, got, say, spot } of chips) {
      const mid = spot.x + w / 2, n = got ? bandOf(got.kind, got.v) : -1, back = n >= 0 ? BANDS[got.kind][n][1] : '#2a3f5f', [cr, cg, cb] = rgb(back);
      if (say) {
        ctx.fillStyle = n < 0 ? 'rgba(220,232,250,0.75)' : 'rgba(5,14,30,0.8)'; rounded(ctx, mid - pw / 2 - 2.5, spot.y - 2.5, pw + 5, 30 * small + 5, 10); ctx.fill();
        ctx.fillStyle = back; rounded(ctx, mid - pw / 2, spot.y, pw, 30 * small, 8); ctx.fill();
        ctx.fillStyle = cr * 0.3 + cg * 0.59 + cb * 0.11 > 135 ? '#081225' : '#fff'; font(ctx, 850, fs); ctx.fillText(say, mid, spot.y + 16.5 * small);
      }
      font(ctx, 750, ns); ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(5,14,30,0.9)'; ctx.fillStyle = '#fff';
      ctx.strokeText(name, mid, spot.y + h - 9 * small); ctx.fillText(name, mid, spot.y + h - 9 * small);
    }
  }
  const depth = (x, y) => {
    font(ctx, 850, 24); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineWidth = 6; ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(5,14,30,0.9)'; ctx.fillStyle = '#fff';
    ctx.strokeText(String(low.p), x, y); ctx.fillText(String(low.p), x, y);
  };
  if (seen) { theL(ctx, main[0], main[1] + 4, 84); depth(main[0], main[1] + under); }
  if (away) {
    theL(ctx, away.x, away.y + 4, 66); depth(away.x, away.y + 46);
    const c = [away.x + Math.cos(away.a) * 36, away.y + Math.sin(away.a) * 36], tri = (n, k) => [c[0] + Math.cos(away.a + n) * k, c[1] + Math.sin(away.a + n) * k];
    ctx.fillStyle = '#ff4651'; ctx.beginPath(); ctx.moveTo(...tri(0, 11)); ctx.lineTo(...tri(2.3, 11)); ctx.lineTo(...tri(-2.3, 11)); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}

/* ── the whole graphic ── */
function header(ctx, W, { title, dateLine, assets, tall }) {
  const x = 40, y = tall ? 34 : 24, h = tall ? 116 : 100, logoW = tall ? 96 : 92;
  const maxW = W - x * 2 - logoW - (tall ? 60 : 640);
  let t = 52;
  for (; t > 28; t -= 1) { font(ctx, 850, t); if (ctx.measureText(title).width <= maxW) break; }
  const w = Math.min(maxW, ctx.measureText(title).width) + 60;
  const g = ctx.createLinearGradient(x, 0, x + w, 0); g.addColorStop(0, '#16294c'); g.addColorStop(1, '#0e1b35');
  rounded(ctx, x, y, w, h, 14); ctx.fillStyle = g; ctx.fill();
  ctx.save(); rounded(ctx, x, y, w, h, 14); ctx.clip(); ctx.fillStyle = '#ff3b46'; ctx.fillRect(x, y, 9, h); ctx.restore();
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = '#fff';
  font(ctx, 850, t); ctx.fillText(title, x + 32, y + (tall ? 58 : 50));
  font(ctx, 650, 27); ctx.fillStyle = '#b9c9e2'; ctx.fillText(dateLine, x + 33, y + (tall ? 95 : 85));
  if (assets.logo) ctx.drawImage(assets.logo, W - x - logoW, y + (h - logoW) / 2, logoW, logoW);
  return { right: x + w, bottom: y + h, mid: y + h / 2, logoX: W - x - logoW };
}
/* the key: a row of colours for each kind on the maps, the figure each begins at */
function key(ctx, x, y, w, layer) {
  const rows = layer === 'gust' ? [['Gusts', 'gust']] : [['Snow', 'snow'], ['Rain', 'rain']], name = 74, h = rows.length > 1 ? 30 : 38;
  rows.forEach(([label, kind], r) => {
    const top = y + r * (h + 8), n = BANDS[kind].length, cw = (w - name) / n;
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.fillStyle = '#fff'; font(ctx, 800, 22); ctx.fillText(label, x, top + h / 2 + 1);
    BANDS[kind].forEach(([from, hex], i) => {
      const [cr, cg, cb] = rgb(hex);
      ctx.fillStyle = hex; ctx.beginPath(); ctx.roundRect(x + name + i * cw, top, cw + (i < n - 1 ? 0.5 : 0), h, [i ? 0 : 8, i === n - 1 ? 8 : 0, i === n - 1 ? 8 : 0, i ? 0 : 8]); ctx.fill();
      ctx.textAlign = 'center'; ctx.fillStyle = cr * 0.3 + cg * 0.59 + cb * 0.11 > 135 ? '#081225' : '#fff'; font(ctx, 800, 19);
      ctx.fillText(`${from}${i === n - 1 ? '+' : ''}${i ? '' : ` ${UNIT[kind]}`}`, x + name + (i + 0.5) * cw, top + h / 2 + 1);
    });
  });
}
/* the likelihood: the rank in words, the share in large figures, and a bar as long as the share */
function likelihood(ctx, x, y, w, i, pcts, tall) {
  const col = RANK[i], name = rankNames(pcts)[i], pct = `${pcts[i]}%`, big = tall ? 96 : 84;
  font(ctx, 900, big);
  const pw = ctx.measureText(pct).width;
  let s = 44;
  for (; s > 24; s -= 1) { font(ctx, 900, s); if (ctx.measureText(name).width <= (tall ? w : w - pw - 18)) break; }
  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left'; ctx.fillStyle = col; ctx.fillText(name, x, y + (tall ? 44 : 58));
  ctx.textAlign = tall ? 'left' : 'right'; font(ctx, 900, big); ctx.fillStyle = i ? col : '#ffd54a'; ctx.fillText(pct, tall ? x - 4 : x + w, y + (tall ? 134 : 73));
  const by = y + (tall ? 152 : 88);
  ctx.fillStyle = 'rgba(255,255,255,0.16)'; rounded(ctx, x, by, w, 12, 6); ctx.fill();
  if (pcts[i] > 0) { ctx.fillStyle = i ? col : '#ffd54a'; rounded(ctx, x, by, Math.max(12, (w * pcts[i]) / 100), 12, 6); ctx.fill(); }
  return by + 12;
}
/* gaining, the same, losing: a full band of its colour, dark words on it */
function support(ctx, b, y, h, card, two) {
  const s = supportOf(card), x = b.x + 18;
  ctx.fillStyle = SUPPORT[s.id]; ctx.fillRect(b.x, y, b.w, h);
  ctx.fillStyle = '#081225'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  supportMark(ctx, s.id, x + 20, y + h / 2, 20, '#081225', SUPPORT[s.id]);
  ctx.fillStyle = '#081225'; font(ctx, 900, 30); ctx.fillText(s.label, x + 52, y + (two ? h * 0.34 : h / 2 + 1));
  const lw = ctx.measureText(s.label).width, room = b.x + b.w - 18 - (x + 52);
  let z = 21;
  for (; z > 14; z -= 0.5) { font(ctx, 700, z); if (ctx.measureText(s.detail).width <= (two ? room : room - lw - 14)) break; }
  ctx.textAlign = two ? 'left' : 'right'; ctx.fillText(s.detail, two ? x + 52 : b.x + b.w - 18, y + (two ? h * 0.72 : h / 2 + 1));
}
/* one size for the text of all three cards: the largest at which each fits */
function textSize(ctx, texts, w, h, tall) {
  for (let size = tall ? 28 : 25; size > 15; size -= 0.5) {
    if (texts.every(({ head, text }) => { const a = fitted(ctx, head, 850, 30, 23, w, tall ? 3 : 1); font(ctx, 550, size); return a.lines.length * a.s * 1.15 + 10 + wrapped(ctx, text, w).length * size * 1.25 <= h; })) return size;
  }
  return 15;
}
function words(ctx, x, y, w, h, head, text, size, tall) {
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  const a = fitted(ctx, head, 850, 30, 23, w, tall ? 3 : 1);
  ctx.fillStyle = '#fff'; font(ctx, 850, a.s); a.lines.forEach((l, i) => ctx.fillText(l, x, y + a.s + i * a.s * 1.15));
  const y2 = y + a.lines.length * a.s * 1.15 + 10;
  font(ctx, 550, size);
  const lines = wrapped(ctx, text, w).slice(0, Math.max(1, Math.floor((y + h - y2) / (size * 1.25) + 0.05)));
  ctx.fillStyle = '#dce7f6'; lines.forEach((l, i) => ctx.fillText(l, x, y2 + size + i * size * 1.25));
}

/** { data (the server's answer), title, dateLine, texts: [{ head, text }], source, layout, view, layer, show: { track, isobars, towns }, assets: { relief, logo, land } } */
export function drawScenarios(ctx, spec) {
  const { data, layout, texts, source, layer, assets } = spec, tall = layout === 'tall', [W, H] = SIZES[tall ? 'tall' : 'wide'];
  const bg = ctx.createLinearGradient(0, 0, W * 0.4, H); bg.addColorStop(0, '#0b1730'); bg.addColorStop(0.5, '#071022'); bg.addColorStop(1, '#040a17');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  const head = header(ctx, W, { ...spec, tall });
  if (tall) key(ctx, 40, head.bottom + 18, W - 80, layer); else if (head.logoX - head.right > 380) key(ctx, head.right + 34, head.mid - (layer === 'gust' ? 19 : 34), Math.min(620, head.logoX - head.right - 68), layer);
  const pcts = data.scenarios.map((s) => s.pct);
  const top = head.bottom + (tall ? (layer === 'gust' ? 74 : 104) : 18), bottom = H - (tall ? 92 : 48), gap = tall ? 18 : 22;
  data.scenarios.forEach((card, i) => {
    const b = tall ? { x: 40, y: top + (i * (bottom - top + gap)) / 3, w: W - 80, h: (bottom - top - gap * 2) / 3 }
      : { x: 40 + (i * (W - 80 + gap)) / 3, y: top, w: (W - 80 - gap * 2) / 3, h: bottom - top };
    ctx.save(); rounded(ctx, b.x, b.y, b.w, b.h, 20); ctx.clip();
    const g = ctx.createLinearGradient(0, b.y, 0, b.y + b.h); g.addColorStop(0, i ? '#1a2c4e' : '#1d4277'); g.addColorStop(1, i ? '#12203c' : '#152f58');
    ctx.fillStyle = g; ctx.fillRect(b.x, b.y, b.w, b.h);
    const pad = 22;
    if (tall) {
      const mw = Math.round(b.w * 0.58), tx = b.x + mw + pad, tw = b.w - mw - pad * 2;
      drawMap(ctx, card, { x: b.x, y: b.y, w: mw, h: b.h }, spec);
      const y1 = likelihood(ctx, tx, b.y + 14, tw, i, pcts, true) + 20;
      support(ctx, { x: b.x + mw, w: b.w - mw }, y1, 84, card, true);
      words(ctx, tx, y1 + 100, tw, b.y + b.h - y1 - 114, texts[i].head, texts[i].text, textSize(ctx, texts, tw, b.y + b.h - y1 - 114, true), true);
    } else {
      const y1 = likelihood(ctx, b.x + pad, b.y + 6, b.w - pad * 2, i, pcts, false) + 14, capH = 158, my = y1 + 54;
      support(ctx, b, y1, 54, card, false);
      drawMap(ctx, card, { x: b.x, y: my, w: b.w, h: b.y + b.h - capH - my }, spec);
      words(ctx, b.x + pad, b.y + b.h - capH + 10, b.w - pad * 2, capH - 22, texts[i].head, texts[i].text, textSize(ctx, texts, b.w - pad * 2, capH - 22, false), false);
    }
    ctx.restore();
    rounded(ctx, b.x + 1.5, b.y + 1.5, b.w - 3, b.h - 3, 18.5); ctx.lineWidth = i ? 2 : 5; ctx.strokeStyle = i ? 'rgba(190,210,240,0.35)' : '#ffd54a'; ctx.stroke();
  });
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = '#fff'; font(ctx, 800, 21);
  const fy = tall ? H - 54 : H - 16;
  ctx.fillText('MyWeatherUK', 40, fy);
  const lx = tall ? 40 : 40 + ctx.measureText('MyWeatherUK').width + 18, say = `${source}. Amounts: the middle forecast of each scenario, for the whole day. L: the low at midday.`;
  ctx.fillStyle = '#9fb1cb';
  let s = 19;
  const w = W - lx - 40, most = tall ? 2 : 1;
  for (; s > 12; s -= 0.5) { font(ctx, 500, s); if (wrapped(ctx, say, w).length <= most) break; }
  wrapped(ctx, say, w).slice(0, most).forEach((l, i) => ctx.fillText(l, lx, tall ? fy + 24 + i * 21 : fy));
}
