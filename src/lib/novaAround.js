/* The UK's storm map carried on past its edge (25 Dec 2026).

   The UK's run ends a little west of Ireland and Scotland, and on a wide screen its areas stopped there in a straight line. The run for
   Europe says the same over the UK, whose values it is given, and goes on across the Atlantic and the Continent. So the UK's map is laid
   into a larger one of the same projection: its own values inside, over all of Britain and Ireland, and Europe's beyond. */
import { AREAS, fromBNG, toETRS } from './stormArea.js';

const CELL = 4000, MORE = { west: 1000e3, east: 1000e3, south: 500e3, north: 400e3 };
/* The UKV's own map stands at a slant inside the UK's, whose west side has nothing for up to 28 km; Ireland begins 42 km in. Between the
   two its values pass into Europe's, which are means of the same ones. */
const OFF = { west: 28e3, east: 8e3, south: 8e3, north: 8e3 }, PASS = 14e3;
const AROUND = { ...AREAS.uk, rim: 200e3 };                              // it ends in a long fade, not in a line of its own
const NET = 8, PLANS = new Map();

/* The larger map for a pair of grids, worked out once: { grid, X, Y (where each cell lies on Europe's, in its cells), W (how much of a cell
   is the UK's), c0, r0 (the UK's first cell in it) } */
function planOf(uk, wide) {
  const key = [uk, wide].map((g) => [g.x0, g.y0, g.dx_m, g.nx, g.ny].join(' ')).join('|');
  if (PLANS.has(key)) return PLANS.get(key);
  const x0 = uk.x0 - MORE.west, y0 = uk.y0 - MORE.south, w = uk.nx * uk.dx_m, h = uk.ny * uk.dx_m;
  const nx = Math.ceil((w + MORE.west + MORE.east) / CELL), ny = Math.ceil((h + MORE.south + MORE.north) / CELL);
  /* the corners of a net of 32 km by the maps' own sums, the cells between them by straight lines */
  const cx = Math.ceil(nx / NET) + 1, cy = Math.ceil(ny / NET) + 1, A = new Float64Array(cx * cy), B = new Float64Array(cx * cy);
  for (let j = 0, k = 0; j < cy; j += 1) {
    for (let i = 0; i < cx; i += 1, k += 1) {
      const [a, b] = toETRS(...fromBNG(x0 + (i * NET + 0.5) * CELL, y0 + (j * NET + 0.5) * CELL));
      A[k] = (a - wide.x0) / wide.dx_m - 0.5; B[k] = (b - wide.y0) / wide.dx_m - 0.5;
    }
  }
  const X = new Float32Array(nx * ny), Y = new Float32Array(nx * ny), W = new Float32Array(nx * ny);
  const part = (d) => { const t = Math.max(0, Math.min(1, d / PASS)); return t * t * (3 - 2 * t); };
  for (let y = 0, o = 0; y < ny; y += 1) {
    const j = Math.floor(y / NET), v = y / NET - j, n = y0 + (y + 0.5) * CELL - uk.y0;
    for (let x = 0; x < nx; x += 1, o += 1) {
      const i = Math.floor(x / NET), u = x / NET - i, k = j * cx + i, on = (g) => (g[k] * (1 - u) + g[k + 1] * u) * (1 - v) + (g[k + cx] * (1 - u) + g[k + cx + 1] * u) * v;
      X[o] = on(A); Y[o] = on(B);
      const e = x0 + (x + 0.5) * CELL - uk.x0;
      W[o] = part(Math.min(e - OFF.west, w - e - OFF.east, n - OFF.south, h - n - OFF.north));
    }
  }
  const plan = { grid: { name: 'uk-around', crs: uk.crs, x0, y0, dx_m: CELL, nx, ny, cell_area_km2: (CELL / 1000) ** 2, area: AROUND }, X, Y, W, c0: MORE.west / uk.dx_m, r0: MORE.south / uk.dx_m, per: CELL / uk.dx_m };
  PLANS.set(key, plan);
  return plan;
}

/** A map of the UK's run laid into Europe's of the same time: { data, grid }, row 0 = south like every other. */
export function laidIn(raw, uk, wideRaw, wide) {
  const { grid, X, Y, W, c0, r0, per } = planOf(uk, wide), { nx, ny } = grid, data = new Float32Array(nx * ny);
  for (let y = 0, o = 0; y < ny; y += 1) {
    for (let x = 0; x < nx; x += 1, o += 1) {
      const w = W[o];
      let v = NaN, mine = NaN;
      if (w < 1) {
        const a = X[o], b = Y[o], i = Math.floor(a), j = Math.floor(b);
        if (i >= 0 && j >= 0 && i < wide.nx - 1 && j < wide.ny - 1) {
          const u = a - i, t = b - j, k = j * wide.nx + i;
          let s = 0, n = 0;
          for (let q = 0; q < 4; q += 1) { const z = wideRaw[k + (q & 1) + (q > 1 ? wide.nx : 0)], f = (q & 1 ? u : 1 - u) * (q > 1 ? t : 1 - t); if (z === z) { s += f * z; n += f; } }
          if (n > 0.25) v = s / n;
        }
      }
      if (w > 0) {
        const c = x * per - c0, r = y * per - r0;
        let s = 0, n = 0;
        for (let j = 0; j < per; j += 1) for (let i = 0; i < per; i += 1) if (c + i < uk.nx && r + j < uk.ny) { const z = raw[(r + j) * uk.nx + c + i]; if (z === z) { s += z; n += 1; } }
        if (n) mine = s / n;
      }
      data[o] = mine !== mine ? v : v !== v ? mine : w * mine + (1 - w) * v;
    }
  }
  return { data, grid };
}

/** What to draw of a map: carried on past the edge where it can be; in high resolution every cell of the UK's own. */
export const shownOf = (map, style) => (map.wide && style !== 'hires' ? map.wide : map);

/** Where a map of the UK's run is in Europe's: { day } or { lead }, or null when that run has none of the same time. */
export function twinOf(wide, run, field, { day = null, lead = null }) {
  if (!wide?.fields?.[field] || !!wide.chance !== !!run.chance) return null;
  if (day) return wide.days?.some((d) => d.date === day && d.fields?.includes(field)) ? { day } : null;
  const t = Date.parse(run.frames.find((f) => f.lead_min === lead)?.valid), f = wide.frames.find((x) => Date.parse(x.valid) === t);
  return f ? { lead: f.lead_min } : null;
}
