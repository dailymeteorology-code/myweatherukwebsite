/* The areas the storm and snow models are made for, and how a place on the earth lands on each one's map (22 Dec 2026,
   the user: "fully expand TCM NOVA across the whole of Europe"). The UK and Ireland are on the British National Grid,
   Europe on ETRS89 / LAEA Europe (EPSG:3035); a run's manifest says which of them its maps are on. */
const D = Math.PI / 180;

/* WGS84 lat/lon -> British National Grid (transverse Mercator on Airy 1830, no datum shift: ~100 m off, far below
   the 2 km cells) */
export function toBNG(lat, lon) {
  const a = 6377563.396, b = 6356256.909, F0 = 0.9996012717, lat0 = 49 * D, lon0 = -2 * D;
  const N0 = -100000, E0 = 400000, e2 = 1 - (b * b) / (a * a), n = (a - b) / (a + b);
  const p = lat * D, l = lon * D;
  const sp = Math.sin(p), cp = Math.cos(p), tp = Math.tan(p);
  const nu = (a * F0) / Math.sqrt(1 - e2 * sp * sp), rho = (a * F0 * (1 - e2)) / (1 - e2 * sp * sp) ** 1.5, eta2 = nu / rho - 1;
  const dp = p - lat0, sp2 = p + lat0;
  const M = b * F0 * ((1 + n + 1.25 * n * n + 1.25 * n ** 3) * dp - (3 * n + 3 * n * n + 2.625 * n ** 3) * Math.sin(dp) * Math.cos(sp2)
    + (1.875 * n * n + 1.875 * n ** 3) * Math.sin(2 * dp) * Math.cos(2 * sp2) - (35 / 24) * n ** 3 * Math.sin(3 * dp) * Math.cos(3 * sp2));
  const I = M + N0, II = (nu / 2) * sp * cp, III = (nu / 24) * sp * cp ** 3 * (5 - tp * tp + 9 * eta2), IIIA = (nu / 720) * sp * cp ** 5 * (61 - 58 * tp * tp + tp ** 4);
  const IV = nu * cp, V = (nu / 6) * cp ** 3 * (nu / rho - tp * tp), VI = (nu / 120) * cp ** 5 * (5 - 18 * tp * tp + tp ** 4 + 14 * eta2 - 58 * tp * tp * eta2);
  const dl = l - lon0;
  return [E0 + IV * dl + V * dl ** 3 + VI * dl ** 5, I + II * dl ** 2 + III * dl ** 4 + IIIA * dl ** 6];
}

/* WGS84 lat/lon -> ETRS89 / LAEA Europe: equal areas about 52 N, 10 E, on the GRS80 ellipsoid */
const LAEA = (() => {
  const a = 6378137, f = 1 / 298.257222101, e2 = 2 * f - f * f, e = Math.sqrt(e2), p0 = 52 * D;
  const q = (s) => (1 - e2) * (s / (1 - e2 * s * s) - Math.log((1 - e * s) / (1 + e * s)) / (2 * e));
  const qp = q(1), b0 = Math.asin(q(Math.sin(p0)) / qp), R = a * Math.sqrt(qp / 2);
  return { q, qp, R, sb: Math.sin(b0), cb: Math.cos(b0), k: (a * Math.cos(p0)) / Math.sqrt(1 - e2 * Math.sin(p0) ** 2) / (R * Math.cos(b0)) };
})();
export function toETRS(lat, lon) {
  const { q, qp, R, sb, cb, k } = LAEA, dl = (lon - 10) * D;
  const s = Math.max(-1, Math.min(1, q(Math.sin(lat * D)) / qp)), c = Math.sqrt(1 - s * s), cl = Math.cos(dl);
  const B = R * Math.sqrt(2 / (1 + sb * s + cb * c * cl));
  return [4321000 + B * k * c * Math.sin(dl), 3210000 + (B / k) * (cb * s - sb * c * cl)];
}

/* project: (lat, lon) -> [x, y] in metres on the area's map; box: what a picture of the area covers, [[south, west], [north,
   east]]; view: what a map opens on; frame: what a saved picture shows; wide: a picture's width in pixels; rim: metres over
   which a field fades out at the edge of its map; strikes: the lightning archive's name for the area */
export const AREAS = {
  uk: { id: 'uk', name: 'UK & Ireland', project: toBNG, box: [[49.5, -11.6], [61.2, 2.4]], view: [[50.0, -10.6], [58.9, 1.9]], frame: [[49.8, -10.7], [59.2, 2.1]], minZoom: 5, wide: 760, sharp: 1000, rim: 40e3, strikes: 'uk' },
  europe: { id: 'europe', name: 'Europe', project: toETRS, box: [[33.6, -26], [71.8, 46]], view: [[34.2, -11], [66.5, 33]], frame: [[35, -12], [67, 34]], minZoom: 3, wide: 1100, sharp: 1500, rim: 80e3, strikes: 'europe' },
};
/** Where a grid's map is. One that is on neither of those projections brings its own `area` along (TCM V3's half degrees, MWUK FROST's 2 km). */
export const areaOf = (grid) => grid?.area || (grid?.crs === 'EPSG:3035' ? AREAS.europe : AREAS.uk);
/** The projection a run's grid is on. */
export const projectionOf = (grid) => areaOf(grid).project;
