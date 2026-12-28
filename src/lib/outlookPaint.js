/* The storm maps' drawing, the part that is not the screen's (23 Dec 2026, the user: "improve the quality of the outlooks as
   they are extremely blocky, when zoomed in or out" and "add a broader option").

   Until then a map was one picture a few hundred pixels wide, stretched by the browser at every zoom. Now a field is made ready
   once (`ready`) and its outlines are worked out at the pixels they are drawn on: by the graphics card on a map
   (components/tcm/outlookLayer.js) and by `paint` here, for a saved picture or a browser without one. Both give the same look.

   Every layer is drawn as one number, its place on the layer's own scale: 1 where the first level starts, 2 where the second
   does, and so on, evenly in between. A look (lib/stormLooks.js) says how a value becomes that number and which colour it has.

   Three styles:
     broad      wide, simple areas, as a forecaster sketches a day: patches that lie close together are drawn as one
     outlook    the levels with their outlines, lightly smoothed: a single cell's speckle is not a forecast
     hires      every cell, on a smooth scale of colours */
import { areaOf, projectionOf } from './stormArea.js';

export const STYLES = [
  { id: 'broad', name: 'Broad', note: 'Wide, simple areas' },
  { id: 'outlook', name: 'Outlook', note: 'Risk levels with their outlines' },
  { id: 'hires', name: 'High resolution', note: 'Every grid cell, a smooth scale' },
];
export const styleOf = (id) => (STYLES.some((s) => s.id === id) ? id : 'outlook');

/* Place names (25 Dec 2026). The grey map itself carries the countries', and the cities' lie over it on tiles of their own; zoomed out to a
   continent the two run into each other ("DENMARK" and "Copenhagen"). Where a style's areas let the map show through, the countries are
   enough until its tiles are of this zoom; a smooth scale covers them, and keeps its cities. */
export const citiesFrom = (style) => (style === 'hires' ? 0 : 5);

/* how far each style smooths (km, the width of a Gaussian) and the ground an area must cover to be drawn (km²), on a fine map and
   on one of 10 km cells */
const SMOOTH = { broad: { fine: [26, 2500], wide: [58, 16000] }, outlook: { fine: [6, 300], wide: [11, 1200] }, hires: { fine: [0, 0], wide: [0, 0] } };
/* Beyond a day and a half a forecast leans on global models with cells 10 to 28 km across, whose square edges showed through as
   blocks (9 Dec 2026): nothing more up to 30 hours ahead, rising to 16 km from 66. */
export const laterKm = (leadH) => 16 * Math.max(0, Math.min(1, ((Number(leadH) || 0) - 30) / 36));
const POWER = 4;                                        // broad: the mean leans towards the higher values, so patches join and none sinks away

/* The part of a field anything is drawn in, `more` cells wider on every side: most of a map is often empty, and everything below
   only works there. [from column, to, from row, to], or null */
function partOf(p, nx, ny, more) {
  let x0 = nx, x1 = -1, y0 = ny, y1 = -1;
  for (let y = 0, i = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1, i += 1) if (p[i] > 0) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : [Math.max(0, x0 - more), Math.min(nx, x1 + 1 + more), Math.max(0, y0 - more), Math.min(ny, y1 + 1 + more)];
}
/* three running means one after the other, across and down: close to a Gaussian `s` cells wide (box widths whose passes add up
   to s², Kovesi). Cells without data stay out of it */
function gauss(a, nx, ny, s) {
  const n = 3, lo = Math.max(1, 2 * Math.floor((Math.sqrt((12 * s * s) / n + 1) - 1) / 2) + 1), m = Math.max(0, Math.min(n, Math.round((12 * s * s - n * lo * lo - 4 * n * lo - 3 * n) / (-4 * lo - 4))));
  const part = s > 0.3 ? partOf(a, nx, ny, 3 * (lo + 2)) : null;
  if (!part) return a;
  const [x0, x1, y0, y1] = part, w = x1 - x0, h = y1 - y0, L = Math.max(w, h), sum = new Float64Array(L + 1), num = new Int32Array(L + 1);
  let cur = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) cur.set(a.subarray((y + y0) * nx + x0, (y + y0) * nx + x1), y * w);
  for (let pass = 0; pass < n; pass += 1) {
    const r = ((pass < m ? lo : lo + 2) - 1) / 2;
    if (r < 1) continue;
    for (let down = 0; down < 2; down += 1) {
      const len = down ? h : w, lines = down ? w : h, step = down ? w : 1, next = down ? 1 : w;
      for (let q = 0; q < lines; q += 1) {
        const o = q * next;
        for (let i = 0; i < len; i += 1) { const v = cur[o + i * step]; if (v === v) { sum[i + 1] = sum[i] + v; num[i + 1] = num[i] + 1; } else { sum[i + 1] = sum[i]; num[i + 1] = num[i]; } }
        for (let i = 0; i < len; i += 1) { const e = i + r + 1 < len ? i + r + 1 : len, b = i > r ? i - r : 0, k = num[e] - num[b]; out[o + i * step] = k ? (sum[e] - sum[b]) / k : NaN; }
      }
      [cur, out] = [out, cur];
    }
  }
  const all = Float32Array.from(a);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const i = (y + y0) * nx + x + x0; if (a[i] === a[i]) all[i] = cur[y * w + x]; }       // off the map stays off it
  return all;
}
/* Patches of a level too small to be drawn are taken down below it, holes too small are filled; `least`: in cells. A patch is
   walked from its first cell of a row; one that turns out large enough, or runs into one that did, is left as it is. So is one with
   nothing of the other kind beside it: a small island, with no data in the sea around it, is no hole in anything (28 Dec 2026: such
   islands were filled to the highest colour of the map, with no snow on them at all). */
function tidy(p, nx, ny, levels, least) {
  const part = least > 1 ? partOf(p, nx, ny, 1) : null;
  if (!part) return;
  const [x0, x1, y0, y1] = part, seen = new Uint8Array(p.length), stack = new Int32Array(4 * Math.ceil(least) + 8), mine = new Int32Array(Math.ceil(least) + 8);
  let top = 0;
  for (let i = 0; i < p.length; i += 1) if (p[i] > top) top = p[i];
  for (let q = 1; q <= Math.min(levels, Math.floor(top)); q += 1) {
    for (let over = 1; over >= 0; over -= 1) {
      seen.fill(0);
      const inside = (j) => (over ? p[j] >= q : p[j] < q);
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const i = y * nx + x;
          if (seen[i] || !inside(i) || (x > 0 && inside(i - 1))) continue;
          let depth = 0, n = 0, large = false, by = false;
          stack[depth++] = i; seen[i] = 1;
          while (depth && !large) {
            const k = stack[--depth], kx = k % nx;
            mine[n++] = k;
            if (n >= least || (!over && (!kx || kx === nx - 1 || k < nx || k >= p.length - nx))) { large = true; break; }
            for (let d = 0; d < 4; d += 1) {
              const j = d === 0 ? (kx ? k - 1 : -1) : d === 1 ? (kx < nx - 1 ? k + 1 : -1) : d === 2 ? k - nx : k + nx;
              if (j < 0 || j >= p.length) continue;
              if (!inside(j)) { if (p[j] === p[j]) by = true; continue; }
              if (seen[j] === 2) { large = true; break; }
              if (!seen[j]) { seen[j] = 1; stack[depth++] = j; }
            }
          }
          if (large || !by) { for (let k = 0; k < n; k += 1) seen[mine[k]] = 2; while (depth) seen[stack[--depth]] = 2; } else for (let k = 0; k < n; k += 1) p[mine[k]] = over ? q - 0.04 : q + 0.04;
        }
      }
    }
  }
}

/** A field made ready to be drawn: { p (Float32Array: each cell's place on the look's scale, NaN off the map), nx, ny, grid, look,
    style, max: { v, lat, lon } the highest value on the map and where }.
    raw: the values, row 0 = south; look: lib/stormLooks.js; leadH: how far ahead the map is. */
export function ready(raw, grid, look, { style = 'outlook', leadH = 0 } = {}) {
  const { nx, ny } = grid, km = grid.dx_m / 1000, way = look.smooth ? 'hires' : style, [width, ground] = look.soft?.[way] || SMOOTH[way][grid.dx_m > 5000 ? 'wide' : 'fine'];
  const s = Math.max(width, laterKm(leadH)) / km;
  let p = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) p[i] = look.place(raw[i]);
  if (style === 'broad' && !look.smooth) {
    for (let i = 0; i < p.length; i += 1) p[i] = p[i] > 0 ? p[i] ** POWER : p[i];
    p = gauss(p, nx, ny, s);
    for (let i = 0; i < p.length; i += 1) p[i] = p[i] > 0 ? p[i] ** (1 / POWER) : p[i];
  } else p = gauss(p, nx, ny, s);
  if (p.length !== raw.length) throw new Error('This map could not be read');
  if (style !== 'hires' && !look.smooth) tidy(p, nx, ny, look.colours.length, ground / (km * km));
  return { p, nx, ny, grid, look, style: look.smooth ? 'hires' : style };
}
/** The highest value of a field on its map and where: { v, lat, lon }, its rim left out; null when it has none. low: the lowest;
    inside: (cell) => whether it counts (lib/novaAreas.js `within`; null: every one does). */
export function peakOf(raw, grid, low = false, inside = null) {
  const { nx, ny } = grid, r = Math.round(areaOf(grid).rim / grid.dx_m / 2);
  let k = -1;
  for (let y = r; y < ny - r; y += 1) for (let x = r, i = y * nx + r; x < nx - r; x += 1, i += 1) if (raw[i] === raw[i] && (!inside || inside(i)) && (k < 0 || (low ? raw[i] < raw[k] : raw[i] > raw[k]))) k = i;
  if (k < 0) return null;
  const [lat, lon] = placeOn(grid, (k % nx) + 0.5, Math.floor(k / nx) + 0.5);
  return { v: raw[k], lat, lon };
}

/* ── where a grid's cells lie ─────────────────────────────────────────────────────────────────── */
const DEG = 1e-3;
/** The latitude and longitude of a point of a grid's map (metres), found from a place near it with a few steps of Newton's method. */
export function whereIs(project, E, N, near) {
  let [lat, lon] = near;
  for (let k = 0; k < 12; k += 1) {
    const [x, y] = project(lat, lon), [xa, ya] = project(lat + DEG, lon), [xo, yo] = project(lat, lon + DEG);
    const a = (xa - x) / DEG, b = (xo - x) / DEG, c = (ya - y) / DEG, d = (yo - y) / DEG, det = a * d - b * c, ex = E - x, ey = N - y;
    const da = (d * ex - b * ey) / det, dl = (a * ey - c * ex) / det;
    lat = Math.max(-85, Math.min(85, lat + Math.max(-12, Math.min(12, da)))); lon += Math.max(-20, Math.min(20, dl));
    if (Math.abs(ex) + Math.abs(ey) < 5) break;
  }
  return [lat, lon];
}
const middle = (grid) => { const [[s, w], [n, e]] = areaOf(grid).view; return [(s + n) / 2, (w + e) / 2]; };
/** The latitude and longitude of a place on a grid, in cells from its south-west corner. */
export const placeOn = (grid, i, j) => whereIs(projectionOf(grid), grid.x0 + i * grid.dx_m, grid.y0 + j * grid.dx_m, middle(grid));
/** The web map's own coordinates: 0 to 1 from its north-west corner. */
export const mercX = (lon) => lon / 360 + 0.5;
export const mercY = (lat) => 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI);
const latOf = (y) => (2 * Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) - Math.PI / 2) * (180 / Math.PI);
const NETS = new Map(), inside = () => -1;
export const NET_STEP = 5;                              // so many numbers a corner
/** A grid laid over the web map as a net of small triangles, worked out once: { P: x, y (from O), column, row, and how far past what the
    map is filled for (stormArea.js `past`), of every corner; I: the triangles, O }. */
export function netOf(grid) {
  const key = `${grid.crs}|${grid.x0}|${grid.y0}|${grid.dx_m}|${grid.nx}|${grid.ny}`;
  if (NETS.has(key)) return NETS.get(key);
  const K = grid.dx_m > 5000 ? 6 : 12, cx = Math.ceil(grid.nx / K), cy = Math.ceil(grid.ny / K), P = new Float32Array((cx + 1) * (cy + 1) * NET_STEP), project = projectionOf(grid), { past = inside } = areaOf(grid);
  const mid = middle(grid), O = [mercX(mid[1]), mercY(mid[0])];        // counted from a place on the map, so the numbers stay small and exact
  let row = mid;
  for (let j = 0; j <= cy; j += 1) {
    let at = row;
    for (let i = 0; i <= cx; i += 1) {
      const gi = Math.min(grid.nx, i * K), gj = Math.min(grid.ny, j * K), k = (j * (cx + 1) + i) * NET_STEP;
      at = whereIs(project, grid.x0 + gi * grid.dx_m, grid.y0 + gj * grid.dx_m, at);
      if (!i) row = at;
      P[k] = mercX(at[1]) - O[0]; P[k + 1] = mercY(at[0]) - O[1]; P[k + 2] = gi; P[k + 3] = gj; P[k + 4] = past(...at);
    }
  }
  const I = new Uint16Array(cx * cy * 6);
  for (let j = 0, k = 0; j < cy; j += 1) for (let i = 0; i < cx; i += 1) { const a = j * (cx + 1) + i; I.set([a, a + 1, a + cx + 1, a + 1, a + cx + 2, a + cx + 1], k); k += 6; }
  const net = { P, I, O };
  NETS.set(key, net);
  return net;
}

/* ── the picture without a graphics card ──────────────────────────────────────────────────────── */
/* the weights of the four cells about a point (a cubic B-spline): rounder than the cells, with no corner anywhere */
const W = new Float64Array(4);
const spline = (f) => { const g = 1 - f; W[0] = (g * g * g) / 6; W[1] = 2 / 3 - (f * f * (2 - f)) / 2; W[2] = 2 / 3 - (g * g * (1 + f)) / 2; W[3] = (f * f * f) / 6; };
export const LINE = 1.6, LINE_DARK = 0.55, LINE_ALPHA = 0.94;
/** How strongly a level is painted (0-1). */
export const strengthOf = (look, k) => look.strengths?.[k] ?? look.alpha;
/** A made-ready field as pixels: { data (RGBA, not premultiplied), W, H }.
    at: { x0, y0 (web map 0-1: the picture's north-west corner), scale (pixels to the web map's whole width) }; line: how wide. */
export function pixels(f, at, w, h, { line = LINE } = {}) {
  const { p, nx, ny, grid, look } = f, project = projectionOf(grid), rim = areaOf(grid).rim / grid.dx_m, flat = f.style !== 'hires', NET = 8;
  const nw = Math.ceil(w / NET) + 1, nh = Math.ceil(h / NET) + 1, gx = new Float64Array(nw * nh), gy = new Float64Array(nw * nh), go = new Float64Array(nw * nh), { past = inside } = areaOf(grid);
  for (let r = 0; r < nh; r += 1) {
    const lat = latOf(at.y0 + (r * NET + 0.5) / at.scale);
    for (let c = 0; c < nw; c += 1) {
      const lon = (at.x0 + (c * NET + 0.5) / at.scale - 0.5) * 360, [x, y] = project(lat, lon);
      go[r * nw + c] = past(lat, lon);
      gx[r * nw + c] = (x - grid.x0) / grid.dx_m; gy[r * nw + c] = (y - grid.y0) / grid.dx_m;
    }
  }
  const v = new Float32Array(w * h).fill(NaN), see = new Float32Array(w * h), data = new Uint8ClampedArray(w * h * 4);
  for (let py = 0; py < h; py += 1) {
    const r = Math.floor(py / NET), b = (py - r * NET) / NET;
    for (let px = 0; px < w; px += 1) {
      const c = Math.floor(px / NET), a = (px - c * NET) / NET, k = r * nw + c, on = (g) => (g[k] * (1 - a) + g[k + 1] * a) * (1 - b) + (g[k + nw] * (1 - a) + g[k + nw + 1] * a) * b;
      const x = on(gx), y = on(gy);
      if (!(x > 0 && y > 0 && x < nx && y < ny)) continue;
      const ix = Math.floor(x - 0.5), iy = Math.floor(y - 0.5);
      spline(x - 0.5 - ix); const a0 = W[0], a1 = W[1], a2 = W[2], a3 = W[3]; spline(y - 0.5 - iy);
      let s = 0, t = 0;
      for (let j = 0; j < 4; j += 1) {
        const yy = Math.max(0, Math.min(ny - 1, iy + j - 1)) * nx;
        for (let i = 0; i < 4; i += 1) {
          const q = p[yy + Math.max(0, Math.min(nx - 1, ix + i - 1))];
          if (q !== q) continue;
          const u = W[j] * (i === 0 ? a0 : i === 1 ? a1 : i === 2 ? a2 : a3);
          s += u * q; t += u;
        }
      }
      if (t < 0.25) continue;
      const o = py * w + px;
      v[o] = s / t; see[o] = Math.min(1, (t - 0.25) / 0.5) * Math.max(0, Math.min(1, Math.min(x, y, nx - x, ny - y) / rim)) * Math.max(0, Math.min(1, 1 - on(go)));
    }
  }
  const n = look.colours.length;
  for (let k = 0; k < v.length; k += 1) {
    if (!(see[k] > 0)) continue;
    const x = k % w, u = v[k], L = x ? v[k - 1] : NaN, R = x < w - 1 ? v[k + 1] : NaN, U = k >= w ? v[k - w] : NaN, D = k + w < v.length ? v[k + w] : NaN;
    if (!flat) {
      const c = look.colourAt(u);
      if (c) { data[k * 4] = c[0]; data[k * 4 + 1] = c[1]; data[k * 4 + 2] = c[2]; data[k * 4 + 3] = c[3] * see[k]; }
      continue;
    }
    if (u < 0.5) continue;
    const dx = L === L && R === R ? (R - L) / 2 : L === L ? u - L : R === R ? R - u : 0, dy = U === U && D === D ? (D - U) / 2 : U === U ? u - U : D === D ? D - u : 0;
    const g = Math.max(Math.hypot(dx, dy), 0.0015);
    let r = 0, gr = 0, bl = 0, al = 0;                                                    // premultiplied
    for (let q = 1; q <= n; q += 1) {
      const d = (u - q) / g, in_ = Math.max(0, Math.min(1, d + 0.5));
      if (in_ <= 0) break;
      const c = look.colours[q - 1], a = strengthOf(look, q - 1), edge = Math.max(0, Math.min(1, line - d + 0.5)), dark = 1 - (1 - LINE_DARK) * edge, ca = a + (LINE_ALPHA - a) * edge;
      r += (c[0] * dark * ca - r) * in_; gr += (c[1] * dark * ca - gr) * in_; bl += (c[2] * dark * ca - bl) * in_; al += (ca - al) * in_;
    }
    if (al > 0) { data[k * 4] = r / al; data[k * 4 + 1] = gr / al; data[k * 4 + 2] = bl / al; data[k * 4 + 3] = 255 * al * see[k]; }
  }
  return { data, W: w, H: h };
}
/** Where a picture `w` pixels wide of a box [[south, west], [north, east]] lies: { at, h }, for `pixels`. */
export function boxAt([[s, west], [n, east]], w) {
  const x0 = mercX(west), y0 = mercY(n), scale = w / (mercX(east) - x0);
  return { at: { x0, y0, scale }, h: Math.max(1, Math.round((mercY(s) - y0) * scale)) };
}
/** A made-ready field painted on a canvas of its own. */
export function paint(f, at, w, h, options) {
  const { data } = pixels(f, at, w, h, options), cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  cv.getContext('2d').putImageData(new ImageData(data, w, h), 0, 0);
  return cv;
}
