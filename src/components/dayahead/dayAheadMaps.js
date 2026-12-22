/* Day Ahead graphic: what its maps are made of. The land as masks at a map's size, a model field in flat colours, the
   pressure chart (isobars, highs and lows) and the day's key ranges. A map `P` gives its size and its way between
   pixels and the UK grid's plane in km (dayAheadDraw panelsOf). */
import { contours } from 'd3-contour';
import { kmToGrid, toKm } from './dayAheadData';

const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

/* ── the land ──────────────────────────────────────────────────────────────────────────── */
/** The counties (studioGeo loadCounties) as rings in km, and the rest of Europe beside them. */
export function buildLand(counties) {
  const km = (polys) => polys.map((p) => p.map((r) => r.map(([lo, la]) => toKm(lo, la))));
  return { home: counties.areas.map((a) => km(a.polys)), rest: counties.context.map((c) => km(c.polys)) };
}
/** At a map's size: the UK and Ireland filled, their coast as a line (the counties' borders inside it taken out),
    and the rest filled. */
export function landLayers(land, P) {
  const path = (polys) => {
    const d = new Path2D();
    for (const poly of polys) for (const ring of poly) {
      let lx = 0, ly = 0, n = 0;
      for (const [kx, ky] of ring) {
        const x = P.X(kx), y = P.Y(ky);
        if (n && Math.abs(x - lx) + Math.abs(y - ly) < 0.5) continue;
        if (n) d.lineTo(x, y); else d.moveTo(x, y);
        lx = x; ly = y; n++;
      }
      d.closePath();
    }
    return d;
  };
  const home = land.home.map(path), rest = land.rest.map(path);
  const draw = (list, fill, wide) => {
    const c = canvas(P.w, P.h), g = c.getContext('2d');
    g.lineJoin = 'round'; g.lineWidth = wide;
    for (const d of list) { if (fill) g.fill(d, 'evenodd'); g.stroke(d); }
    return c;
  };
  const fill = draw(home, true, 0.7), line = draw(home, false, 2.8), g = line.getContext('2d');
  g.globalCompositeOperation = 'destination-out';
  g.drawImage(fill, 0, 0);
  return { fill, line, rest: draw(rest, true, 0.7) };
}
/** A mask in one colour. */
export function tinted(mask, colour) {
  const c = canvas(mask.width, mask.height), g = c.getContext('2d');
  g.drawImage(mask, 0, 0);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = colour; g.fillRect(0, 0, c.width, c.height);
  return c;
}

/* ── a field in colours ────────────────────────────────────────────────────────────────── */
/* a field between its four nearest cell centres: for the colours only, never for a number that is written */
function between(a, nx, ny, gx, gy) {
  const x = gx - 0.5, y = gy - 0.5, i = Math.max(0, Math.min(nx - 2, Math.floor(x))), j = Math.max(0, Math.min(ny - 2, Math.floor(y)));
  const fx = Math.max(0, Math.min(1, x - i)), fy = Math.max(0, Math.min(1, y - j)), o = j * nx + i;
  return (a[o] * (1 - fx) + a[o + 1] * fx) * (1 - fy) + (a[o + nx] * (1 - fx) + a[o + nx + 1] * fx) * fy;
}
export function fieldCanvas(D, values, colour, P) {
  const c = canvas(P.w, P.h), g = c.getContext('2d'), im = g.createImageData(P.w, P.h), d = new Uint32Array(im.data.buffer);
  const { nx, ny, grid } = D.head, at = kmToGrid(grid), seen = new Map();
  for (let y = 0, o = 0; y < P.h; y++) {
    for (let x = 0; x < P.w; x++, o++) {
      const [gx, gy] = at(...P.inv(x + 0.5, y + 0.5));
      if (gx < 0 || gy < 0 || gx >= nx || gy >= ny) continue;
      const v = between(values, nx, ny, gx, gy);
      if (Number.isNaN(v)) continue;
      const step = Math.floor(v);                          // the colours change on whole numbers
      let col = seen.get(step);
      if (col === undefined) { const q = colour(step); col = q ? (255 << 24 | q[2] << 16 | q[1] << 8 | q[0]) >>> 0 : 0; seen.set(step, col); }
      d[o] = col;
    }
  }
  g.putImageData(im, 0, 0);
  return c;
}

/* ── pressure ──────────────────────────────────────────────────────────────────────────── */
const LAT = { x0: -1000, y1: 900, n: 8, w: 216, h: 232 };     // the chart's own lattice, 8 km cells, well past the maps' edges

/** The chart's isobars, every 4 hPa (lines in km), and its highs and lows. The frames hold pressure to about half a
    hectopascal, so it is averaged over 8 km cells and smoothed over some 40 km before the lines go through it. */
export function pressureChart(D) {
  const { nx, ny, grid } = D.head, at = kmToGrid(grid), { w, h, n, x0, y1 } = LAT, f = D.press, uk = grid === 'uk';
  const one = (gx, gy) => { const i = Math.floor(gx), j = Math.floor(gy); return i < 0 || j < 0 || i >= nx || j >= ny ? NaN : f.table[f.q[j * nx + i]]; };
  const all = uk ? null : Float32Array.from(f.q, (q) => f.table[q]);
  let a = new Float64Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const [gx, gy] = at(x0 + (i + 0.5) * n, y1 - (j + 0.5) * n);
    if (!uk) { a[j * w + i] = gx < 0 || gy < 0 || gx >= nx || gy >= ny ? NaN : between(all, nx, ny, gx, gy); continue; }
    let s = 0, k = 0;
    for (let b = -2; b < 2; b++) for (let c = -2; c < 2; c++) { const v = one(gx + c + 0.5, gy + b + 0.5); if (!Number.isNaN(v)) { s += v; k++; } }
    a[j * w + i] = k ? s / k : NaN;
  }
  const ok = Uint8Array.from(a, (v) => (Number.isNaN(v) ? 0 : 1));
  const R = uk ? 2 : 1;
  const run = (from, sx, sy, len, rows) => {
    const to = new Float64Array(from.length);
    for (let q = 0; q < rows; q++) for (let p = 0; p < len; p++) {
      let s = 0, k = 0;
      for (let z = Math.max(0, p - R); z <= Math.min(len - 1, p + R); z++) { const v = from[q * sy + z * sx]; if (!Number.isNaN(v)) { s += v; k++; } }
      to[q * sy + p * sx] = k ? s / k : NaN;
    }
    return to;
  };
  for (let i = 0; i < 3; i++) a = run(run(a, 1, w, w, h), w, 1, h, w);

  let lo = Infinity, hi = -Infinity;
  for (const v of a) if (!Number.isNaN(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const levels = [];
  for (let v = Math.ceil(lo / 4) * 4; v <= hi; v += 4) levels.push(v);
  /* d3 closes a line round the edge of the data, which means nothing on the map: it stops there instead */
  const edge = (x, y) => {
    if (x < 1 || y < 1 || x > w - 1 || y > h - 1) return true;
    const i = Math.floor(x), j = Math.floor(y);
    for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) { const p = (j + b) * w + i + c; if (p >= 0 && p < ok.length && !ok[p]) return true; }
    return false;
  };
  const lines = contours().size([w, h]).smooth(true).thresholds(levels)(Array.from(a, (v) => (Number.isNaN(v) ? lo - 50 : v))).map((c) => {
    const parts = [];
    for (const poly of c.coordinates) for (const ring of poly) {
      const open = ring.findIndex(([x, y]) => edge(x, y)), pts = open < 0 ? ring : [...ring.slice(open), ...ring.slice(1, open + 1)];
      let cur = [];
      const end = () => { if (cur.length > 3) parts.push(cur); cur = []; };
      for (const [x, y] of pts) { if (edge(x, y)) end(); else cur.push([x0 + x * n, y1 - y * n]); }
      end();
    }
    return { value: c.value, parts };
  });

  /* the centres: the lowest (highest) point within 280 km, and at least 1.5 hPa beyond what is round it */
  const centres = [], rad = Math.round(280 / n);
  for (let j = 3; j < h - 3; j++) for (let i = 3; i < w - 3; i++) {
    const v = a[j * w + i];
    if (!ok[j * w + i]) continue;
    let mn = true, mx = true, s = 0, k = 0, cut = false;
    for (let b = -rad; b <= rad && (mn || mx); b += 2) for (let c = -rad; c <= rad; c += 2) {
      const d = Math.hypot(b, c), J = j + b, I = i + c;
      if (!d || d > rad) continue;
      const z = J < 0 || I < 0 || J >= h || I >= w ? NaN : a[J * w + I];
      if (Number.isNaN(z)) { if (d < rad * 0.4) cut = true; continue; }
      if (z < v) mn = false;
      if (z > v) mx = false;
      if (d > rad * 0.8) { s += z; k++; }
    }
    if (cut || !(mn || mx) || !k || Math.abs(s / k - v) < 1.5) continue;
    const km = [x0 + (i + 0.5) * n, y1 - (j + 0.5) * n];
    if (centres.some((c) => Math.hypot(c.km[0] - km[0], c.km[1] - km[1]) < 120)) continue;
    /* its pressure is the model's own, from the cells near it, not the smoothed copy's */
    const [gx, gy] = at(...km), r = uk ? 10 : 2;
    let p = NaN;
    for (let b = -r; b <= r; b++) for (let c = -r; c <= r; c++) { const z = one(gx + c, gy + b); if (!Number.isNaN(z) && (Number.isNaN(p) || (mn ? z < p : z > p))) p = z; }
    centres.push({ kind: mn ? 'L' : 'H', km, p });
  }
  return { lines, centres };
}

/* ── the keys ──────────────────────────────────────────────────────────────────────────── */
/** The day's own key ranges, the same on every part: temperature to the whole degree over the land (at least 8
    degrees), gusts up to the next 10 mph (at least 40). */
export function keyRanges(day, P, landMask) {
  let lo = Infinity, hi = -Infinity, g = 0;
  const px = landMask.getContext('2d').getImageData(0, 0, P.w, P.h).data;
  for (const D of day) {
    const at = kmToGrid(D.head.grid), { nx, ny } = D.head;
    for (let y = 2; y < P.h; y += 3) for (let x = 2; x < P.w; x += 3) {
      const [gx, gy] = at(...P.inv(x, y)), i = Math.floor(gx), j = Math.floor(gy);
      if (i < 0 || j < 0 || i >= nx || j >= ny) continue;
      const q = D.gust[j * nx + i];
      if (q > g) g = q;
      if (px[(y * P.w + x) * 4 + 3] < 200) continue;
      const v = D.temp[j * nx + i];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  let a = Math.floor(lo), b = Math.ceil(hi);
  while (b - a < 8) { b++; if (b - a < 8) a--; }
  return { temp: [a, b], gust: Math.max(40, Math.ceil((g + 0.01) / 10) * 10) };
}
