/* The part of an outlook graphic (640 x 760) a map of Europe is seen in: right of the cards, under the timeline, above the footer. The
   server fits its frame round an event to this shape (server/outlook/euPlaces.js), the page lays the frame into it
   (components/studio/europeGeo.jsx), and the drawing tools in Admin fit theirs round the areas drawn (components/studio/graphicMap.jsx). */
export const WINDOW = { x0: 200, x1: 628, y0: 140, y1: 690 };
export const ASPECT = (WINDOW.x1 - WINDOW.x0) / (WINDOW.y1 - WINDOW.y0);
/** A frame round an event: the least and the most it shows from bottom to top (km), and the room it leaves on each side (a share). */
export const MIN_KM = 1050, MAX_KM = 2400, MARGIN = 0.17;

/* ── the event ─────────────────────────────────────────────────────────────────────────────────────────────── */
const HEIGHTS = [1050, 1300, 1600, 1950, 2400];       // km, from the closest view to the widest
const TOP_KM2 = 10000;
/** Ground far to the east or in the desert counts less than its size: a storm near Nizhny Novgorod is not Europe's main event while half of
    Germany and Poland has some. */
export const COUNTS = {
  Russia: 0.15, Kazakhstan: 0.1, Turkmenistan: 0.1, Uzbekistan: 0.1, Iran: 0.1, Iraq: 0.1, Kuwait: 0.1, 'Saudi Arabia': 0.1, Jordan: 0.3, Syria: 0.4, Lebanon: 0.6, Israel: 0.6, Palestine: 0.6,
  Georgia: 0.4, Armenia: 0.4, Azerbaijan: 0.3, Belarus: 0.7, Ukraine: 0.8, Turkey: 0.8, Egypt: 0.4, Libya: 0.3, Algeria: 0.5, Tunisia: 0.7, Morocco: 0.6, 'Western Sahara': 0.2, Greenland: 0.2,
};
const RAD = Math.PI / 180;
/** The Mercator map's own height of a latitude (radians), and back. */
export const mercator = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2)), latitude = (m) => (2 * Math.atan(Math.exp(m)) - Math.PI / 2) / RAD;

/** Where an event is seen best. `here`: the cells of a grid (on an equal-area map; nx, ny, cell in km, each cell's lon and lat, its land) that
    are the event; `risk`: a cell's risk in levels; share(i): how much of a cell's ground counts (COUNTS on land; the sea near a coast some, far
    out little). Ground is worth more the higher its risk is, against the event's highest (the one TOP_KM2 of ground reach): a level below it,
    `step` of it, a hundredth where nothing else is said. The smallest view that holds `hold` of what the widest could, closed in on all of it
    but the outermost 2 %: { mx, my, high }, its middle and height in the Mercator map's own units (radians), or null. */
export function eventFrame({ nx, ny, cell, lon, lat, land }, here, risk, share, { hold = 0.8, step = 0.01 } = {}) {
  const n = nx * ny, worth = new Float32Array(n), some = [];
  for (let i = 0; i < n; i += 1) if (here[i] && land[i]) some.push(i);
  if (!some.length) for (let i = 0; i < n; i += 1) if (here[i]) some.push(i);
  if (!some.length) return null;
  some.sort((a, b) => risk[b] - risk[a]);
  let top = risk[some[some.length - 1]], ground = 0;
  for (const i of some) { ground += share(i) * cell * cell; if (ground >= TOP_KM2) { top = risk[i]; break; } }
  for (let i = 0; i < n; i += 1) if (here[i]) worth[i] = step ** (top - Math.min(risk[i], top)) * share(i);
  const W = nx + 1, sum = new Float64Array(W * (ny + 1));
  for (let y = 0; y < ny; y += 1) { let row = 0; for (let x = 0; x < nx; x += 1) { row += worth[y * nx + x]; sum[(y + 1) * W + x + 1] = sum[y * W + x + 1] + row; } }
  const best = HEIGHTS.map((height) => {
    const h = Math.min(ny, Math.round(height / cell)), w = Math.min(nx, Math.round((height * ASPECT) / cell));
    let most = { s: -1 };
    for (let y = 0; y + h <= ny; y += 2) for (let x = 0; x + w <= nx; x += 2) {
      const s = sum[(y + h) * W + x + w] - sum[y * W + x + w] - sum[(y + h) * W + x] + sum[y * W + x];
      if (s > most.s) most = { s, x, y, w, h };
    }
    return most;
  });
  const pick = best.find((b) => b.s >= hold * best[best.length - 1].s), xs = [], ys = [];
  let total = 0;
  for (let y = pick.y; y < pick.y + pick.h; y += 1) for (let x = pick.x; x < pick.x + pick.w; x += 1) {
    const i = y * nx + x;
    if (!(worth[i] > 0)) continue;
    xs.push([lon[i] * RAD, worth[i]]); ys.push([mercator(lat[i]), worth[i]]); total += worth[i];
  }
  const ends = (a) => {                                    // all but the outermost 2 % of what counts
    a.sort((p, q) => p[0] - q[0]);
    let s = 0, lo = null, hi = null;
    for (const [q, w] of a) { s += w; if (lo === null && s >= 0.02 * total) lo = q; if (hi === null && s >= 0.98 * total) hi = q; }
    return [lo, hi];
  };
  const [x0, x1] = ends(xs), [y0, y1] = ends(ys), mx = (x0 + x1) / 2, my = (y0 + y1) / 2, unit = Math.cos(latitude(my) * RAD) * 6371;   // km to a unit of the map there
  return { mx, my, high: Math.max(MIN_KM / unit, Math.min(MAX_KM / unit, Math.max(y1 - y0, (x1 - x0) / ASPECT) / (1 - 2 * MARGIN))) };
}
/** How much a cell's ground counts: its country's (a name), else by how far out to sea it is (km). */
export const groundCounts = (country, off) => (country ? COUNTS[country] ?? 1 : off <= 60 ? 0.4 : 0.1);
/** The same for snow, which is less of an event the more usual it is: the days a year it has fallen on at the middle place of each country
    (April 2021 to December 2025, MWUK FROST's static/usual.npz), against 20. Without it every winter's map would be one of Norway. */
const SNOW_DAYS = {
  Iceland: 151, Greenland: 135, Norway: 132, Finland: 115, Russia: 97, Sweden: 92, Estonia: 81, Latvia: 74, Belarus: 63, Lithuania: 57, Armenia: 54, Switzerland: 52, Austria: 49, Georgia: 49, Ukraine: 42,
  Montenegro: 41, Czechia: 41, Slovakia: 39, Poland: 39, 'Bosnia and Herzegovina': 28, Kosovo: 27, Serbia: 26, Romania: 26, Turkey: 26, Germany: 24, Azerbaijan: 24, 'North Macedonia': 22, Iran: 22, Moldova: 22,
  Denmark: 21, Slovenia: 19, Bulgaria: 18, Luxembourg: 17, Hungary: 15, Croatia: 14, Belgium: 11, Albania: 11, Netherlands: 10, 'United Kingdom': 9, Greece: 8, Ireland: 6, France: 6, Lebanon: 4, Italy: 4, Spain: 2,
};
export const snowCounts = (country, off) => (country ? (COUNTS[country] ?? 1) / (1 + (SNOW_DAYS[country] ?? 0) / 20) : off <= 60 ? 0.1 : 0.02);
/** The same for wind: over the open sea and in the windiest places of the north there is a gale most weeks of a winter. */
const WINDY = { Greenland: 0.02, Iceland: 0.3, 'Faroe Islands': 0.3, Norway: 0.4 };
export const windCounts = (country, off) => (country ? WINDY[country] ?? COUNTS[country] ?? 1 : off <= 60 ? 0.15 : 0.02);
