/**
 * The map under the outlooks the site makes by itself (server/tcmOutlook.js): the countries as polygons on any projection
 * (Natural Earth 1:10m, the world-atlas package the site already has), to be laid on a grid (src/lib/landGrid.js).
 */
import { createRequire } from 'node:module';
import { feature } from 'topojson-client';

export { distanceFrom, rasterise } from '../../src/lib/landGrid.js';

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
