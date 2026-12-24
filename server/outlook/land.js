/**
 * The map under the outlooks the site makes by itself (server/tcmOutlook.js): the countries as polygons on any projection
 * (Natural Earth 1:10m, the world-atlas package the site already has), laid on a grid, and how far each cell is from land.
 */
import { createRequire } from 'node:module';
import { feature } from 'topojson-client';

const require = createRequire(import.meta.url);
let COUNTRIES = null;
/** Every country: [{ name, polys: [[ring, …holes]] }], rings of [lon, lat]. */
export function countries() {
  if (!COUNTRIES) {
    const topo = require('world-atlas/countries-10m.json');
    COUNTRIES = feature(topo, topo.objects.countries).features.map((f) => ({
      name: f.properties?.name, polys: f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates,
    }));
  }
  return COUNTRIES;
}
/** Those with land in a lon/lat box ({ w, s, e, n }), only that land, on a projection: project(lat, lon) -> [x, y] in km. */
export function landIn(box, project, keep = () => true) {
  const out = [];
  for (const c of countries()) {
    if (!keep(c.name)) continue;
    const polys = c.polys.filter(([ring]) => ring.some(([x, y]) => x >= box.w && x <= box.e && y >= box.s && y <= box.n))
      .map((rings) => rings.map((ring) => ring.map(([x, y]) => project(y, x))));
    if (polys.length) out.push({ name: c.name, polys });
  }
  return out;
}

/** Even-odd scanline fill of polygons (rings in cell units) onto a grid. */
export function rasterise(polys, nx, ny, value, into) {
  for (const rings of polys) {
    let lo = Infinity, hi = -Infinity;
    for (const [, y] of rings[0]) { if (y < lo) lo = y; if (y > hi) hi = y; }
    for (let r = Math.max(0, Math.floor(lo - 0.5)); r <= Math.min(ny - 1, Math.ceil(hi)); r += 1) {
      const yc = r + 0.5, xs = [];
      for (const ring of rings) {
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
          const [x1, y1] = ring[i], [x2, y2] = ring[j];
          if ((y1 > yc) !== (y2 > yc)) xs.push(x1 + ((yc - y1) * (x2 - x1)) / (y2 - y1));
        }
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        for (let c = Math.max(0, Math.ceil(xs[k] - 0.5)); c <= Math.min(nx - 1, Math.floor(xs[k + 1] - 0.5)); c += 1) into[r * nx + c] = value;
      }
    }
  }
}

/** How far each cell is from a marked cell, in cells, up to `cap` (two sweeps of a chamfer distance). */
export function distanceFrom(mask, nx, ny, cap) {
  const d = new Float32Array(nx * ny).fill(cap + 1);
  for (let i = 0; i < d.length; i += 1) if (mask[i]) d[i] = 0;
  const relax = (i, j, w) => { if (d[j] + w < d[i]) d[i] = d[j] + w; };
  for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) {
    const i = y * nx + x;
    if (x) relax(i, i - 1, 1); if (y) relax(i, i - nx, 1);
    if (x && y) relax(i, i - nx - 1, 1.414); if (y && x < nx - 1) relax(i, i - nx + 1, 1.414);
  }
  for (let y = ny - 1; y >= 0; y -= 1) for (let x = nx - 1; x >= 0; x -= 1) {
    const i = y * nx + x;
    if (x < nx - 1) relax(i, i + 1, 1); if (y < ny - 1) relax(i, i + nx, 1);
    if (x < nx - 1 && y < ny - 1) relax(i, i + nx + 1, 1.414); if (y < ny - 1 && x) relax(i, i + nx - 1, 1.414);
  }
  return d;
}
