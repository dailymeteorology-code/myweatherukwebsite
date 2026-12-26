/* The areas the storm and snow models are made for, and how a place on the earth lands on each one's map (22 Dec 2026,
   the user: "fully expand TCM NOVA across the whole of Europe"). The UK and Ireland are on the British National Grid,
   Europe on ETRS89 / LAEA Europe (EPSG:3035); a run's manifest says which of them its maps are on. North Africa is the
   southern part of the storm model's map of Europe (24 Dec 2026; lib/novaAreas.js). */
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

/* and back: easting, northing (m) -> [lat, lon], the OS's own inverse */
const A = 6377563.396, B = 6356256.909, F0 = 0.9996012717, LAT0 = 49 * D, LON0 = -2 * D;
const N0 = -100000, E0 = 400000, E2 = 1 - (B * B) / (A * A), NN = (A - B) / (A + B);
function meridional(p) {
  const dp = p - LAT0, sp = p + LAT0, n = NN;
  return B * F0 * ((1 + n + 1.25 * n * n + 1.25 * n ** 3) * dp - (3 * n + 3 * n * n + 2.625 * n ** 3) * Math.sin(dp) * Math.cos(sp)
    + (1.875 * n * n + 1.875 * n ** 3) * Math.sin(2 * dp) * Math.cos(2 * sp) - (35 / 24) * n ** 3 * Math.sin(3 * dp) * Math.cos(3 * sp));
}
export function fromBNG(E, N) {
  let p = LAT0, M = 0;
  do { p = (N - N0 - M) / (A * F0) + p; M = meridional(p); } while (Math.abs(N - N0 - M) >= 0.01);
  const sp = Math.sin(p), cp = Math.cos(p), tp = Math.tan(p);
  const nu = A * F0 / Math.sqrt(1 - E2 * sp * sp), rho = A * F0 * (1 - E2) / (1 - E2 * sp * sp) ** 1.5, eta2 = nu / rho - 1;
  const VII = tp / (2 * rho * nu), VIII = tp / (24 * rho * nu ** 3) * (5 + 3 * tp * tp + eta2 - 9 * tp * tp * eta2), IX = tp / (720 * rho * nu ** 5) * (61 + 90 * tp * tp + 45 * tp ** 4);
  const X = 1 / (cp * nu), XI = 1 / (cp * 6 * nu ** 3) * (nu / rho + 2 * tp * tp), XII = 1 / (cp * 120 * nu ** 5) * (5 + 28 * tp * tp + 24 * tp ** 4);
  const XIIA = 1 / (cp * 5040 * nu ** 7) * (61 + 662 * tp * tp + 1320 * tp ** 4 + 720 * tp ** 6);
  const dE = E - E0;
  const lat = p - VII * dE ** 2 + VIII * dE ** 4 - IX * dE ** 6;
  const lon = LON0 + X * dE - XI * dE ** 3 + XII * dE ** 5 - XIIA * dE ** 7;
  return [lat / D, lon / D];
}

/* WGS84 lat/lon -> ETRS89 / LAEA Europe: equal areas about 52 N, 10 E, on the GRS80 ellipsoid */
const LAEA = (() => {
  const a = 6378137, f = 1 / 298.257222101, e2 = 2 * f - f * f, e = Math.sqrt(e2), p0 = 52 * D;
  const q = (s) => (1 - e2) * (s / (1 - e2 * s * s) - Math.log((1 - e * s) / (1 + e * s)) / (2 * e));
  const qp = q(1), b0 = Math.asin(q(Math.sin(p0)) / qp), R = a * Math.sqrt(qp / 2);
  return { e2, q, qp, R, sb: Math.sin(b0), cb: Math.cos(b0), k: (a * Math.cos(p0)) / Math.sqrt(1 - e2 * Math.sin(p0) ** 2) / (R * Math.cos(b0)) };
})();
export function toETRS(lat, lon) {
  const { q, qp, R, sb, cb, k } = LAEA, dl = (lon - 10) * D;
  const s = Math.max(-1, Math.min(1, q(Math.sin(lat * D)) / qp)), c = Math.sqrt(1 - s * s), cl = Math.cos(dl);
  const B = R * Math.sqrt(2 / (1 + sb * s + cb * c * cl));
  return [4321000 + B * k * c * Math.sin(dl), 3210000 + (B / k) * (cb * s - sb * c * cl)];
}

/* and back: x, y (m) -> [lat, lon] */
export function fromETRS(x, y) {
  const { e2, R, sb, cb, k } = LAEA, X = (x - 4321000) / k, Y = (y - 3210000) * k, r = Math.hypot(X, Y);
  if (r < 1e-6) return [52, 10];
  const C = 2 * Math.asin(Math.min(1, r / (2 * R))), sc = Math.sin(C), cc = Math.cos(C), b = Math.asin(cc * sb + (Y * sc * cb) / r);
  const lat = b + (e2 / 3 + (31 * e2 ** 2) / 180 + (517 * e2 ** 3) / 5040) * Math.sin(2 * b) + ((23 * e2 ** 2) / 360 + (251 * e2 ** 3) / 3780) * Math.sin(4 * b) + ((761 * e2 ** 3) / 45360) * Math.sin(6 * b);
  return [lat / D, 10 + Math.atan2(X * sc, r * cb * cc - Y * sb * sc) / D];
}

/* product: the storm model's runs that hold it; project: (lat, lon) -> [x, y] in metres on the area's map; back: the other way round; box: what a
   picture of the area covers, [[south, west], [north, east]]; view: what a map opens on, and across: the same on a map that is wider than it is high,
   where it is not the same; frame: what a saved picture shows; wide: a picture's width in pixels; rim: metres over which a field fades out at the edge of its map; strikes: the lightning archive's name for the area;
   ends: the latitude the model's map ends at on its south side, where the area reaches that far; short: its name on a button, and said:
   inside a sentence, where they are not the name itself; past: (lat, lon) -> how far a place is beyond what the model's map is filled for, as a share
   of the way it takes to fade out (below nothing inside it);
   holds: (lat, lon) -> whether a place on that map counts as the area's (the same limits as in tools/tcm-nova/nova/europe/areas.py) */
/* The storm model's map of Europe is as large as the box its lightning is shown in, and 100 km more all round (26 Dec 2026, the user: "fix
   the model so it works over the central Atlantic as it shows lightning there, but no risk areas"; tools/tcm-nova/nova/europe/areas.py).
   That box is no rectangle on the map's own projection, so its cells beyond are empty. */
const KM = 111.2, SHOWN = { south: 13, north: 75, west: -46, east: 62, rim: 100 };
const pastStorms = (lat, lon) => Math.max(SHOWN.south - lat, lat - SHOWN.north, (SHOWN.west - lon) * Math.cos(lat * D), (lon - SHOWN.east) * Math.cos(lat * D)) * KM / SHOWN.rim;
export const AREAS = {
  uk: { id: 'uk', product: 'main', name: 'UK & Ireland', holds: () => true, project: toBNG, back: fromBNG, box: [[49.5, -11.6], [61.2, 2.4]], view: [[50.0, -10.6], [58.9, 1.9]], across: [[49.6, -10.6], [61.0, 1.9]], frame: [[49.8, -10.7], [59.2, 2.1]], minZoom: 5, wide: 760, sharp: 1000, rim: 40e3, strikes: 'uk' },
  europe: { id: 'europe', product: 'europe', name: 'Europe', holds: (lat) => lat >= 34, project: toETRS, back: fromETRS, past: pastStorms, box: [[34, -45], [74.5, 60]], view: [[34.2, -11], [66.5, 33]], frame: [[35, -12], [67, 34]], minZoom: 3, wide: 1100, sharp: 1500, rim: 80e3, strikes: 'northern' },
  nafrica: { id: 'nafrica', product: 'europe', name: 'North Africa', holds: (lat, lon) => lat <= 37.6 && lon >= -26 && lon <= 40, project: toETRS, back: fromETRS,
    box: [[13, -26], [37.6, 40]], view: [[14.5, -18.5], [38, 37.5]], frame: [[13.5, -19], [38, 38]], minZoom: 3, wide: 1100, sharp: 1500, rim: 80e3, strikes: 'nafrica', ends: 13 },
  /* every area at once, as far as the storm model's map goes (25 Dec 2026, the user: "Add a ALL button, which has you see all the outlook
     areas and lightning"): its days and times go by the highest anywhere, and it opens with the lightning on */
  all: { id: 'all', product: 'europe', name: 'All areas', short: 'All', said: 'all areas', holds: () => true, project: toETRS, back: fromETRS,
    box: [[13, -46], [75, 62]], view: [[13.5, -46], [73, 52]], across: [[15.5, -46], [71.8, 52]], frame: [[13.5, -46], [72, 52]], minZoom: 2, wide: 1100, sharp: 1500, rim: 80e3, strikes: 'storm', ends: 13 },
};
/** Whether a spot on land is in the UK or Ireland, or on the islands about them: as far as Location Weather goes. The Continent's coasts
    are kept out by the sea between: the Strait of Dover, and the Channel west of it. */
export const inUkIreland = (lat, lon) => (lat >= 49.85 && lat <= 61 && lon >= -10.8 && lon <= 1.85 && !(lon > -1.2 && lat < 50.5) && !(lon > 1.45 && lat < 51.3))
  || (lat >= 49.1 && lat <= 49.8 && lon >= -2.8 && lon <= -1.98);

/** The areas there is a storm model for, and those there is a snow model for. */
export const STORM_AREAS = [AREAS.uk, AREAS.europe, AREAS.nafrica, AREAS.all], SNOW_AREAS = [AREAS.uk, AREAS.europe];
/** Where a grid's map is. One that is on neither of those projections brings its own `area` along (TCM V3's half degrees, MWUK FROST's 2 km). */
export const areaOf = (grid) => grid?.area || (grid?.crs === 'EPSG:3035' ? AREAS.europe : AREAS.uk);
/** The projection a run's grid is on. */
export const projectionOf = (grid) => areaOf(grid).project;
