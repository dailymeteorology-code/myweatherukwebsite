/* One storm run, looked at from one of its areas (24 Dec 2026, the user: "the outlook should be going out as far as the current Europe
   Lightning does, so it covers the whole of Europe and the Atlantic, Also add Northern Africa to the options").

   Europe's run is one map, from the Sahel to the Arctic and from the middle of the Atlantic to the Caspian Sea. The page shows it as Europe
   or as North Africa (lib/stormArea.js: what each `holds`), and what it says of a day or a time has to be that of the area on show: a storm
   over Chad does not make a day High for Europe. So a run keeps the highest value of every map for each of its areas (`areas`, next to the
   `stats` of the whole of it: tools/tcm-nova/nova/europe/areas.py), the server adds each one's risk and the level that names it
   (server/novaRisk.js), and `inArea` puts them in the place of the whole map's.

   Pages and the server use this file, so it imports nothing by '@/'. */
import { AREAS, fromETRS } from './stormArea.js';

/** Of these the lowest of a day or a map counts, and is what `areas` has. */
export const LOWEST = new Set(['ml_cin', 'mu_cin', 'lifted_index', 'el_temp', 't500', 'cloud_base_height', 'confidence']);
/** The areas a run's map is looked at by, where there is more than one. */
export const areasOf = (grid) => (grid?.crs === 'EPSG:3035' ? ['europe', 'nafrica'] : []);

const MADE = new Map(), NET = 10;
/** Which cells of a map are in each of its areas: { names, bits } (a bit for each name, row 0 = south), or null for a map that is one area. */
export function cellsOf(grid) {
  const names = areasOf(grid);
  if (!names.length) return null;
  const { nx, ny, x0, y0, dx_m: dx } = grid, key = `${x0}|${y0}|${dx}|${nx}|${ny}`;
  if (MADE.has(key)) return MADE.get(key);
  /* latitude and longitude at every tenth cell and a straight line between: nowhere more than a few hundred metres out */
  const w = Math.ceil(nx / NET) + 1, h = Math.ceil(ny / NET) + 1, la = new Float64Array(w * h), lo = new Float64Array(w * h), bits = new Uint8Array(nx * ny);
  for (let j = 0; j < h; j += 1) for (let i = 0; i < w; i += 1) [la[j * w + i], lo[j * w + i]] = fromETRS(x0 + (i * NET + 0.5) * dx, y0 + (j * NET + 0.5) * dx);
  const holds = names.map((n) => AREAS[n].holds);
  for (let y = 0, k = 0; y < ny; y += 1) {
    const j = Math.floor(y / NET), b = (y - j * NET) / NET;
    for (let x = 0; x < nx; x += 1, k += 1) {
      const i = Math.floor(x / NET), a = (x - i * NET) / NET, q = j * w + i, at = (g) => (g[q] * (1 - a) + g[q + 1] * a) * (1 - b) + (g[q + w] * (1 - a) + g[q + w + 1] * a) * b;
      const lat = at(la), lon = at(lo);
      for (let n = 0; n < holds.length; n += 1) if (holds[n](lat, lon)) bits[k] |= 1 << n;
    }
  }
  const made = { names, bits };
  MADE.set(key, made);
  while (MADE.size > 4) MADE.delete(MADE.keys().next().value);
  return made;
}
/** Whether a cell of a map is in an area: (i) → true or false; null when the area has all of the map. */
export function within(grid, area) {
  const c = cellsOf(grid), n = c ? c.names.indexOf(area) : -1;
  return n < 0 ? null : (i) => (c.bits[i] >> n) & 1;
}

/** Whether a run's map reaches over an area: those made until 24 December 2026 ended at the Mediterranean's southern coast. */
export function reachesArea(grid, on) {
  const area = on === 'all' ? 'nafrica' : on;                                         // all of them: the one that came last
  const { box: [[s, w], [n, e]], project } = AREAS[area], [x, y] = project((s + n) / 2, (w + e) / 2);
  return !areasOf(grid).includes(area) || (x > grid.x0 && y > grid.y0 && x < grid.x0 + grid.nx * grid.dx_m && y < grid.y0 + grid.ny * grid.dx_m);
}

/** Europe's own part of the storm model's map (metres, EPSG:3035): what the outlooks and the drawing tools look at, or a storm over Chad would
    be the event of the day. It is also the whole of the map the model had until then. */
export const EUROPE_PART = { x0: 2400000, y0: 1300000, nx: 510, ny: 420 };
/** A map down to a part of it: { grid, cut(field) }; the map as it is where that is the part, or does not hold it. */
export function partOf(grid, part) {
  const dx = grid.dx_m, x = part && Math.round((part.x0 - grid.x0) / dx), y = part && Math.round((part.y0 - grid.y0) / dx);
  if (!part || (!x && !y && grid.nx === part.nx && grid.ny === part.ny) || x < 0 || y < 0 || x + part.nx > grid.nx || y + part.ny > grid.ny) return { grid, cut: (a) => a };
  const { nx, ny } = part;
  return {
    grid: { ...grid, x0: grid.x0 + x * dx, y0: grid.y0 + y * dx, nx, ny },
    cut(a) {
      if (!a) return a;
      const out = new a.constructor(nx * ny);
      for (let r = 0; r < ny; r += 1) out.set(a.subarray((y + r) * grid.nx + x, (y + r) * grid.nx + x + nx), r * nx);
      return out;
    },
  };
}

const DONE = new WeakMap();
/** A run as one of its areas sees it: the highest values of every time and day, and the levels that name them, are the area's own. A run
    whose map is one area, or that was made before the areas were kept apart, comes back as it is. */
export function inArea(m, area) {
  if (!m?.frames?.some((f) => f.areas?.[area])) return m;
  if (!DONE.has(m)) DONE.set(m, {});
  const there = DONE.get(m);
  if (there[area]) return there[area];
  const one = (x) => {
    const a = x?.areas?.[area];
    if (!a) return x;
    const stats = { ...x.stats };
    for (const [f, v] of Object.entries(a)) if (f !== 'level') stats[f] = { ...stats[f], [LOWEST.has(f) ? 'min' : 'max']: v };
    return { ...x, stats, ...(a.level != null && { level: a.level }), ...(x.three_in?.[area] && { three: x.three_in[area] }) };
  };
  there[area] = { ...m, area, frames: m.frames.map(one), days: (m.days || []).map((d) => ({ ...one(d), ...(d.whole && { whole: one(d.whole) }), ...(d.own && { own: one(d.own) }) })) };
  return there[area];
}
