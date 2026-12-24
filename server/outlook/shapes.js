/**
 * A risk map as a forecaster would draw it (24 Dec 2026, the user: "with the risk areas being the same as on the outlook key and
 * the edges made slightly more broad as it is too pointy and stuff").
 *
 * A model's risk map has ragged edges, specks and gaps: every cell its own answer. An outlook is a few broad, rounded areas, one
 * inside the other. So each level's ground is taken, gaps in it are closed, it is drawn a little wider than it is and its narrow
 * parts wider still, its corners are rounded off, and what is only a speck is left out. The level itself is never changed: an area says SLGT because the model's
 * own map says Slight there.
 *
 * Grids here are plain: { nx, ny, cell (km), x0, y0 (km, the south-west corner) }, row 0 = south.
 */
import { contours } from 'd3-contour';
import { distanceFrom } from './land.js';

/** A model's field averaged onto the outlook's grid, k by k cells into one (those with no data left out; none at all: 0). The outlook's
    grid reaches `pad` cells beyond the model's on every side, with the value at its edge: areas are faded out over the sea there
    instead of ending in a straight cut. */
export function coarsen(field, nx0, g) {
  const { nx, ny, k, pad } = g, w = nx - 2 * pad, h = ny - 2 * pad, out = new Float32Array(nx * ny);
  for (let r = 0; r < h; r += 1) {
    for (let c = 0; c < w; c += 1) {
      let s = 0, n = 0;
      for (let dy = 0; dy < k; dy += 1) for (let dx = 0; dx < k; dx += 1) {
        const v = field[(r * k + dy) * nx0 + c * k + dx];
        if (v === v) { s += v; n += 1; }
      }
      out[(r + pad) * nx + c + pad] = n ? s / n : 0;
    }
    const o = (r + pad) * nx;
    out.fill(out[o + pad], o, o + pad);
    out.fill(out[o + pad + w - 1], o + pad + w, o + nx);
  }
  for (let r = 0; r < pad; r += 1) { out.copyWithin(r * nx, pad * nx, (pad + 1) * nx); out.copyWithin((ny - 1 - r) * nx, (ny - 1 - pad) * nx, (ny - pad) * nx); }
  return out;
}

/** A box average of radius r cells, twice over (close to a Gaussian). */
export function blur(a, nx, ny, r) {
  if (r < 1) return a;
  let cur = a;
  for (let pass = 0; pass < 2; pass += 1) {
    const h = new Float32Array(cur.length), out = new Float32Array(cur.length);
    for (let y = 0; y < ny; y += 1) {
      let s = 0, n = 0;
      const o = y * nx;
      for (let x = 0; x < Math.min(nx, r); x += 1) { s += cur[o + x]; n += 1; }
      for (let x = 0; x < nx; x += 1) {
        if (x + r < nx) { s += cur[o + x + r]; n += 1; }
        if (x - r - 1 >= 0) { s -= cur[o + x - r - 1]; n -= 1; }
        h[o + x] = s / n;
      }
    }
    for (let x = 0; x < nx; x += 1) {
      let s = 0, n = 0;
      for (let y = 0; y < Math.min(ny, r); y += 1) { s += h[y * nx + x]; n += 1; }
      for (let y = 0; y < ny; y += 1) {
        if (y + r < ny) { s += h[(y + r) * nx + x]; n += 1; }
        if (y - r - 1 >= 0) { s -= h[(y - r - 1) * nx + x]; n -= 1; }
        out[y * nx + x] = s / n;
      }
    }
    cur = out;
  }
  return cur;
}

/** The separate pieces of a mask (cells touching at a side or a corner): { of: Int32Array (0: none), sizes: [, cells of 1, …] }. */
export function pieces(mask, nx, ny) {
  const of = new Int32Array(nx * ny), sizes = [0], stack = [];
  for (let i = 0; i < mask.length; i += 1) {
    if (!mask[i] || of[i]) continue;
    const id = sizes.length;
    let n = 0;
    stack.push(i); of[i] = id;
    while (stack.length) {
      const j = stack.pop(), x = j % nx, y = (j - x) / nx;
      n += 1;
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
        const X = x + dx, Y = y + dy, q = Y * nx + X;
        if (X >= 0 && X < nx && Y >= 0 && Y < ny && mask[q] && !of[q]) { of[q] = id; stack.push(q); }
      }
    }
    sizes.push(n);
  }
  return { of, sizes };
}

const ringArea = (r) => { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i, i += 1) s += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]); return Math.abs(s / 2); };
/* a closed ring as points an even distance apart along it: what is left is its course, without the grid's own steps */
function evenly(ring, gap) {
  const P = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring : [...ring, ring[0]];
  const L = [0];
  for (let i = 1; i < P.length; i += 1) L.push(L[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
  const n = Math.max(10, Math.round(L[L.length - 1] / gap)), out = [];
  for (let k = 0, i = 1; k < n; k += 1) {
    const at = (L[L.length - 1] * k) / n;
    while (L[i] < at) i += 1;
    const f = (at - L[i - 1]) / Math.max(1e-9, L[i] - L[i - 1]);
    out.push([P[i - 1][0] + f * (P[i][0] - P[i - 1][0]), P[i - 1][1] + f * (P[i][1] - P[i - 1][1])]);
  }
  return out;
}

/** How broadly areas are drawn, in km: gaps up to twice `close` wide are filled, each area reaches `grow` further than the model's, a
    part of it less than twice `thin` wide is made `widen` wider on either side (a finger, not a spike), `round` is how far its corners are rounded, a higher level keeps `inside` clear of the edge of the one below; a level's ground
    under `least` km2 (lowest level first) is a speck; gaps inside an area are kept from `hole` km2; a point every `gap` km. */
export const BROAD = { close: 24, grow: 11, thin: 22, widen: 9, round: 20, inside: 8, least: [1200, 600, 500, 500, 500, 500], hole: 7500, gap: 13 };

/** The areas of a risk map (0 to 6.9: src/lib/stormRisk.js), lowest level first: [{ level (1 to 6), rings: [outer, …holes] }], points in km
    on the grid's own map; and `shape`: for each level the cells inside its areas (a Uint8Array, or null). */
export function drawAreas(risk, g, broad = BROAD) {
  const { nx, ny, cell } = g, n = nx * ny, km2 = cell * cell, C = broad.close / cell, G = broad.grow / cell;
  const shape = new Array(7).fill(null), areas = [];
  let above = null;                                        // the level over it, as drawn
  for (let q = 6; q >= 1; q -= 1) {
    const raw = new Uint8Array(n);
    let any = above != null;
    for (let i = 0; i < n; i += 1) if (risk[i] >= q - 1e-3) { raw[i] = 1; any = true; }
    if (!any) continue;
    /* joined over its gaps; then every joined piece with ground enough of its own, or a higher level inside it */
    const d = distanceFrom(raw, nx, ny, C + 2), near = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) near[i] = d[i] <= C ? 1 : 0;
    const p = pieces(near, nx, ny), ground = new Float64Array(p.sizes.length);
    for (let i = 0; i < n; i += 1) if (raw[i]) ground[p.of[i]] += km2;
    const off = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) off[i] = near[i] && ground[p.of[i]] >= broad.least[q - 1] ? 0 : 1;
    const back = distanceFrom(off, nx, ny, C + 2), m = new Float32Array(n);
    for (let i = 0; i < n; i += 1) if (back[i] > C - G) m[i] = 1;
    /* its narrow parts: those no disc of radius `thin` that fits inside it reaches */
    const out = new Uint8Array(n), core = new Uint8Array(n), narrow = new Uint8Array(n), T = broad.thin / cell, B = broad.widen / cell;
    for (let i = 0; i < n; i += 1) out[i] = m[i] ? 0 : 1;
    const deep = distanceFrom(out, nx, ny, T + 2);
    for (let i = 0; i < n; i += 1) core[i] = deep[i] >= T ? 1 : 0;
    const reach = distanceFrom(core, nx, ny, T + 2);
    let some = false;
    for (let i = 0; i < n; i += 1) if (m[i] && reach[i] > T + 0.5) { narrow[i] = 1; some = true; }
    if (some) { const w = distanceFrom(narrow, nx, ny, B + 2); for (let i = 0; i < n; i += 1) if (w[i] <= B) m[i] = 1; }
    if (above) { const a = distanceFrom(above, nx, ny, broad.inside / cell + 2); for (let i = 0; i < n; i += 1) if (a[i] <= broad.inside / cell) m[i] = 1; }
    const s = blur(m, nx, ny, Math.max(1, Math.round(broad.round / cell))), inside = new Uint8Array(n);
    some = false;
    /* rounding must not bring its edge inside the level above it */
    for (let i = 0; i < n; i += 1) { if (above && above[i] && s[i] < 0.62) s[i] = 0.62; if (s[i] >= 0.5) { inside[i] = 1; some = true; } }
    if (!some) continue;
    /* a rim of nothing round the grid, so an area at the map's edge is a closed, rounded one too */
    const W = nx + 2, H = ny + 2, v = new Array(W * H).fill(0);
    for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) v[(y + 1) * W + x + 1] = s[y * nx + x];
    const at = ([x, y]) => [g.x0 + (x - 1) * cell, g.y0 + (y - 1) * cell];
    for (const poly of contours().size([W, H]).smooth(true).contour(v, 0.5).coordinates) {
      if (ringArea(poly[0]) * km2 < broad.least[q - 1]) continue;
      areas.push({ level: q, rings: poly.filter((r, i) => !i || ringArea(r) * km2 >= broad.hole).map((r) => evenly(r.map(at), broad.gap)) });
    }
    shape[q] = inside;
    above = inside;
  }
  return { areas: areas.reverse(), shape };
}
