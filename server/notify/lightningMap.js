/* The lightning notification's little map (4 Dec 2026): a 720 x 360 PNG, the shape notification pictures are shown
   at, drawn here with no graphics library. Green land and blue sea from the site's own county shapes
   (public/geo/uk-ie-counties.json, with the countries round them), faint county lines, the person's circle with
   its radius written on it, their spot, and the strikes of the last 15 minutes, the newest brightest.

   The land is drawn at twice the size and shrunk (smooth edges), and kept for each spot and radius; the circle,
   the spot and the strikes go on top each time. */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GEO = path.join(HERE, '..', '..', 'public', 'geo', 'uk-ie-counties.json');
export const W = 720, H = 360;
const SEA = [167, 205, 236], LAND = [205, 229, 190], BORDER = [176, 204, 163], RING = [11, 61, 110];

/* every polygon as rings of [lon, lat], with its box */
let shapes = null;
function loadShapes() {
  if (shapes) return shapes;
  const j = JSON.parse(fs.readFileSync(GEO, 'utf8'));
  const polys = [...(j.areas || []).flatMap((a) => a.polys || []), ...Object.values(j.context || {}).flatMap((c) => (Array.isArray(c) ? c : [c])).flatMap((c) => c?.polys || [])];
  shapes = polys.map((rings) => {
    const rs = rings.map((flat) => { const r = []; for (let i = 0; i + 1 < flat.length; i += 2) r.push([flat[i], flat[i + 1]]); return r; });
    let w = 180, e = -180, s = 90, n = -90;
    for (const [x, y] of rs[0] || []) { if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y; }
    return { rs, box: [w, s, e, n] };
  });
  return shapes;
}

/* the view: kilometres east and north of the spot, scaled so the circle fills most of the height */
function viewOf(lat, lon, km) {
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180), ky = 110.57;
  const ppk = (H / 2) / (km * 1.3);
  return { lat, lon, kx, ky, ppk, x: (lo) => W / 2 + (lo - lon) * kx * ppk, y: (la) => H / 2 - (la - lat) * ky * ppk };
}

/* ── the land, at 2x, filled even-odd scanline by scanline, then shrunk ── */
const baseCache = new Map();
function base(lat, lon, km) {
  const key = `${lat.toFixed(2)},${lon.toFixed(2)},${km}`;
  if (baseCache.has(key)) return baseCache.get(key);
  const S = 2, w = W * S, h = H * S, v = viewOf(lat, lon, km);
  const land = new Uint8Array(w * h), edge = new Uint8Array(w * h);
  const halfLon = (W / 2 / v.ppk / v.kx) * 1.1, halfLat = (H / 2 / v.ppk / v.ky) * 1.1;
  for (const sh of loadShapes()) {
    const [bw, bs, be, bn] = sh.box;
    if (be < lon - halfLon || bw > lon + halfLon || bn < lat - halfLat || bs > lat + halfLat) continue;
    const rings = sh.rs.map((r) => r.map(([x, y]) => [v.x(x) * S, v.y(y) * S]));
    /* fill: for each pixel row, where the rings' edges cross it */
    let y0 = h, y1 = 0;
    for (const r of rings) for (const [, y] of r) { if (y < y0) y0 = y; if (y > y1) y1 = y; }
    for (let py = Math.max(0, Math.floor(y0)); py <= Math.min(h - 1, Math.ceil(y1)); py++) {
      const cy = py + 0.5, xs = [];
      for (const r of rings) {
        for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
          const [xi, yi] = r[i], [xj, yj] = r[j];
          if ((yi > cy) !== (yj > cy)) xs.push(xi + ((cy - yi) * (xj - xi)) / (yj - yi));
        }
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const a = Math.max(0, Math.ceil(xs[k] - 0.5)), b = Math.min(w - 1, Math.floor(xs[k + 1] - 0.5));
        for (let px = a; px <= b; px++) land[py * w + px] ^= 1;
      }
    }
    /* the edges, one pixel wide at 2x (half a pixel, faint, once shrunk) */
    for (const r of rings) {
      for (let i = 1; i < r.length; i++) {
        const [x0, yA] = r[i - 1], [x1, yB] = r[i];
        const steps = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(yB - yA)));
        for (let s = 0; s <= steps; s++) {
          const px = Math.round(x0 + ((x1 - x0) * s) / (steps || 1)), py = Math.round(yA + ((yB - yA) * s) / (steps || 1));
          if (px >= 0 && py >= 0 && px < w && py < h) edge[py * w + px] = 1;
        }
      }
    }
  }
  const rgb = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < S; dy++) {
        for (let dx = 0; dx < S; dx++) {
          const i = (y * S + dy) * w + x * S + dx;
          const c = edge[i] ? BORDER : land[i] ? LAND : SEA;
          r += c[0]; g += c[1]; b += c[2];
        }
      }
      const o = (y * W + x) * 3;
      rgb[o] = r / 4; rgb[o + 1] = g / 4; rgb[o + 2] = b / 4;
    }
  }
  if (baseCache.size > 60) baseCache.delete(baseCache.keys().next().value);
  baseCache.set(key, rgb);
  return rgb;
}

/* ── drawing on top: smooth discs and rings ── */
function blend(px, x, y, c, a) {
  if (x < 0 || y < 0 || x >= W || y >= H || a <= 0) return;
  const o = (y * W + x) * 3;
  for (let k = 0; k < 3; k++) px[o + k] = px[o + k] + (c[k] - px[o + k]) * Math.min(1, a);
}
function disc(px, cx, cy, r, c, a = 1) {
  for (let y = Math.floor(cy - r - 1); y <= Math.ceil(cy + r + 1); y++) {
    for (let x = Math.floor(cx - r - 1); x <= Math.ceil(cx + r + 1); x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      blend(px, x, y, c, a * Math.max(0, Math.min(1, r + 0.5 - d)));
    }
  }
}
function ring(px, cx, cy, r, width, c, a = 1, fill = null) {
  for (let y = Math.floor(cy - r - width); y <= Math.ceil(cy + r + width); y++) {
    for (let x = Math.floor(cx - r - width); x <= Math.ceil(cx + r + width); x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (fill && d < r) blend(px, x, y, fill[0], fill[1]);
      blend(px, x, y, c, a * Math.max(0, Math.min(1, width / 2 + 0.5 - Math.abs(d - r))));
    }
  }
}

/* a small 3 x 5 font for the radius ("20 km"), drawn at 3 pixels a dot on a white tab */
const GLYPH = {
  0: '111101101101111', 1: '010110010010111', 2: '111001111100111', 3: '111001111001111', 4: '101101111001001',
  5: '111100111001111', 6: '111100111101111', 7: '111001010010010', 8: '111101111101111', 9: '111101111001111',
  k: '100101110101101', m: '000111111101101', ' ': '000000000000000',
};
function label(px, text, cx, cy) {
  const dot = 3, gw = 3 * dot + dot, wpx = text.length * gw - dot, hpx = 5 * dot;
  const x0 = Math.round(cx - wpx / 2), y0 = Math.round(cy - hpx / 2);
  for (let y = y0 - 5; y < y0 + hpx + 5; y++) for (let x = x0 - 7; x < x0 + wpx + 7; x++) blend(px, x, y, [255, 255, 255], 0.92);
  [...text].forEach((ch, i) => {
    const g = GLYPH[ch] || GLYPH[' '];
    for (let r = 0; r < 5; r++) for (let c = 0; c < 3; c++) {
      if (g[r * 3 + c] !== '1') continue;
      for (let dy = 0; dy < dot; dy++) for (let dx = 0; dx < dot; dx++) blend(px, x0 + i * gw + c * dot + dx, y0 + r * dot + dy, RING, 1);
    }
  });
}

/* ── PNG ── */
function png(rgb) {
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) { raw[y * (W * 3 + 1)] = 0; Buffer.from(rgb.buffer, rgb.byteOffset + y * W * 3, W * 3).copy(raw, y * (W * 3 + 1) + 1); }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/** The picture: the spot, its circle of `km`, and strikes [{ lat, lon, t }] (ages from `now`). */
export function lightningMapPng({ lat, lon, km, strikes = [], now = Date.now() }) {
  const px = Uint8Array.from(base(lat, lon, km));
  const v = viewOf(lat, lon, km);
  const r = km * v.ppk;
  ring(px, W / 2, H / 2, r, 2.5, RING, 0.9, [[11, 61, 110], 0.07]);
  /* oldest first, so the newest are on top: red-brown, then orange, then yellow for the last five minutes */
  const sorted = [...strikes].sort((a, b) => a.t - b.t);
  for (const s of sorted) {
    const age = (now - s.t) / 60e3;
    const c = age <= 5 ? [255, 214, 0] : age <= 10 ? [255, 140, 0] : [192, 64, 43];
    const x = v.x(s.lon), y = v.y(s.lat);
    disc(px, x, y, age <= 5 ? 6 : 5, [40, 24, 0], 0.85);
    disc(px, x, y, age <= 5 ? 4.6 : 3.6, c, 1);
  }
  disc(px, W / 2, H / 2, 8, [255, 255, 255], 1);
  disc(px, W / 2, H / 2, 5.5, [11, 111, 194], 1);
  label(px, `${km} km`, W / 2, H / 2 - r - 1);
  return png(px);
}
