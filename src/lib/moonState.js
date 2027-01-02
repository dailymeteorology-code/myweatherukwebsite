/* The Moon at a moment and from a place: where it stands, how much of it is lit and from where, and how it is turned (2 Jan 2027). Places and angles after
   Meeus, Astronomical Algorithms, chapters 47, 48 and 53 (server/moonsky.test.js). Its picture: components/location/scene/moon.js. */
const R = Math.PI / 180, sin = (d) => Math.sin(d * R), cos = (d) => Math.cos(d * R), turn = (d) => ((d % 360) + 360) % 360, half = (d) => turn(d + 180) - 180;
const asin = (x) => Math.asin(Math.max(-1, Math.min(1, x))) / R, atan2 = (a, b) => Math.atan2(a, b) / R;
const EPS = 23.4393;

/* [D, M, M', F, longitude (sine), distance (cosine)] */
const LR = [[0, 0, 1, 0, 6.288774, -20905.355], [2, 0, -1, 0, 1.274027, -3699.111], [2, 0, 0, 0, 0.658314, -2955.968], [0, 0, 2, 0, 0.213618, -569.925], [0, 1, 0, 0, -0.185116, 48.888], [0, 0, 0, 2, -0.114332, -3.149],
  [2, 0, -2, 0, 0.058793, 246.158], [2, -1, -1, 0, 0.057066, -152.138], [2, 0, 1, 0, 0.053322, -170.733], [2, -1, 0, 0, 0.045758, -204.586], [0, 1, -1, 0, -0.040923, -129.62], [1, 0, 0, 0, -0.03472, 108.743],
  [0, 1, 1, 0, -0.030383, 104.755], [2, 0, 0, -2, 0.015327, 10.321], [0, 0, 1, 2, -0.012528, 0], [0, 0, 1, -2, 0.01098, 79.661], [4, 0, -1, 0, 0.010675, -34.782], [0, 0, 3, 0, 0.010034, -23.21]];
const B = [[0, 0, 0, 1, 5.128122], [0, 0, 1, 1, 0.280602], [0, 0, 1, -1, 0.277693], [2, 0, 0, -1, 0.173237], [2, 0, -1, 1, 0.055413], [2, 0, -1, -1, 0.046271], [2, 0, 0, 1, 0.032573], [0, 0, 2, 1, 0.017198], [2, 0, 1, -1, 0.009266], [0, 0, 2, -1, 0.008822]];
const INCL = 1.54242;

/** the Moon and the Sun on the sky's own circle, in degrees: { lon, lat, dist (km), sun (its longitude), F, node } */
function ecliptic(ms) {
  const T = (ms / 864e5 + 2440587.5 + 69 / 86400 - 2451545) / 36525;
  const L = 218.3164477 + 481267.88123421 * T, D = 297.8501921 + 445267.1114034 * T, M = 357.5291092 + 35999.0502909 * T, N = 134.9633964 + 477198.8675055 * T, F = 93.272095 + 483202.0175233 * T;
  let lon = L, dist = 385000.56, lat = 0;
  for (const [d, m, n, f, l, r] of LR) { const a = d * D + m * M + n * N + f * F; lon += l * sin(a); dist += r * cos(a); }
  for (const [d, m, n, f, b] of B) lat += b * sin(d * D + m * M + n * N + f * F);
  const sun = 280.46646 + 36000.76983 * T + (1.914602 - 0.004817 * T) * sin(M) + 0.019993 * sin(2 * M) + 0.000289 * sin(3 * M);
  return { lon: turn(lon), lat, dist, sun: turn(sun), F, node: 125.0445479 - 1934.1362891 * T };
}
/* where on the Moon a direction (ecliptic) stands overhead: [longitude, latitude] */
function overhead(lon, lat, e) {
  const W = lon - e.node, A = atan2(sin(W) * cos(lat) * cos(INCL) - sin(lat) * sin(INCL), cos(W) * cos(lat));
  return [half(A - e.F), asin(-sin(W) * cos(lat) * sin(INCL) - sin(lat) * cos(INCL))];
}

/** The Moon at a moment from a place: { el, az (degrees, as seen from there), lit (0 to 1), phase (0 new, 0.5 full, 1), earth and sun (where on it each
    stands overhead: [longitude, latitude]), tilt (its north, degrees anticlockwise from straight up), dist (km) } */
export function moonState(ms, lat = 51.5, lon = 0) {
  const e = ecliptic(ms), d = ms / 864e5 - 10957.5;
  const ra = atan2(sin(e.lon) * cos(EPS) - (sin(e.lat) / cos(e.lat)) * sin(EPS), cos(e.lon)), dec = asin(sin(e.lat) * cos(EPS) + cos(e.lat) * sin(EPS) * sin(e.lon));
  const H = half(280.46062 + 360.98564737 * d + lon - ra), up = asin(sin(lat) * sin(dec) + cos(lat) * cos(dec) * cos(H));
  const az = turn(atan2(sin(H), cos(H) * sin(lat) - (sin(dec) / cos(dec)) * cos(lat)) + 180), el = up - asin(6378.14 / e.dist) * cos(up);
  const earth = overhead(e.lon, e.lat, e), far = e.dist / 149597870, sun = overhead(turn(e.sun + 180 + (far / R) * cos(e.lat) * sin(e.sun - e.lon)), far * e.lat, e);
  /* how its axis leans (position angle, from the sky's north towards the east), and how the sky's north leans there and then */
  const X = sin(INCL) * sin(e.node), Y = sin(INCL) * cos(e.node) * cos(EPS) - cos(INCL) * sin(EPS), axis = asin((Math.hypot(X, Y) * cos(ra - atan2(X, Y))) / cos(earth[1]));
  const lean = atan2(sin(H), (sin(lat) / cos(lat)) * cos(dec) - sin(dec) * cos(H));
  const gone = turn(e.lon - e.sun), apart = Math.acos(Math.max(-1, Math.min(1, cos(e.lat) * cos(e.lon - e.sun)))) / R, i = atan2(sin(apart), far - cos(apart));
  return { el, az, lit: (1 + cos(i)) / 2, phase: gone / 360, earth, sun, axis, tilt: half(axis - lean), dist: e.dist };
}
