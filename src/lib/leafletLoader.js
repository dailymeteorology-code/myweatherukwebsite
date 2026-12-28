/* The map library for the maps that ask for it only when they are drawn: the site's own copy, the one every other map has (28 Dec 2026).
   These used to fetch a second copy from unpkg.com, so there was no map when that site was slow or out of reach. `window.L` is set as
   well, for the few parts that look for it there. A failed load is forgotten, so the next map tries again. */
let pending = null;

export function ensureLeaflet() {
  pending ||= Promise.all([import('@/lib/leafletFixes'), import('leaflet/dist/leaflet.css')])
    .then(([m]) => { window.L ||= m.default; return m.default; })
    .catch((e) => { pending = null; throw e; });
  return pending;
}

export default ensureLeaflet;
