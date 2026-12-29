/* Europe's countries as outlines in longitude and latitude, from the site's own file (public/geo/europe-countries.json: Natural Earth 1:10m,
   with every border kept once). A ring is its lines end to end, and a negative number is a line run backwards. */
let load = null;

/** The file as { country: polygons }, each polygon its rings of [lon, lat]: the outer one, then its holes. */
export function decodeCountries(land) {
  const lines = land.arcs.map((a) => {
    const out = [];
    for (let i = 0, lon = 0, lat = 0; i < a.length; i += 2) { lon += a[i]; lat += a[i + 1]; out.push([lon * land.scale, lat * land.scale]); }
    return out;
  });
  const ringOf = (ring) => ring.flatMap((n) => (n < 0 ? [...lines[~n]].reverse() : lines[n]));
  return Object.fromEntries(land.countries.map((c) => [c.name, c.polys.map((rings) => rings.map(ringOf))]));
}

export function loadCountries() {
  load ||= fetch('/geo/europe-countries.json')
    .then((r) => { if (!r.ok) throw new Error(`the country outlines: ${r.status}`); return r.json(); })
    .then(decodeCountries)
    .catch((e) => { load = null; throw e; });                          // asked again the next time
  return load;
}

/* the file asked for again until it is there: a map says that it is loading as long as it waits */
async function countriesAtLast() {
  for (let wait = 2000; ; wait = Math.min(30000, wait * 2)) {
    try { return await loadCountries(); } catch { await new Promise((r) => setTimeout(r, wait)); }
  }
}

/* a ring cut to a box, one side after the other (Sutherland-Hodgman) */
function cutRing(ring, { w, s, e, n }) {
  const across = (x) => (a, b) => [x, a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0])];
  const along = (y) => (a, b) => [a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]), y];
  let out = ring;
  for (const [inside, meet] of [[(p) => p[0] >= w, across(w)], [(p) => p[0] <= e, across(e)], [(p) => p[1] >= s, along(s)], [(p) => p[1] <= n, along(n)]]) {
    const from = out; out = [];
    from.forEach((p, i) => {
      const before = from[(i + from.length - 1) % from.length];
      if (inside(p) !== inside(before)) out.push(meet(before, p));
      if (inside(p)) out.push(p);
    });
  }
  return out;
}

/* the points a line needs to stay within `tol` of itself (Ramer-Douglas-Peucker), measured to the piece between two points and not to the line
   on through them: a ring's first and last are one point, or next to each other */
function thin(line, tol) {
  const keep = new Uint8Array(line.length), left = [[0, line.length - 1]];
  keep[0] = 1; keep[line.length - 1] = 1;
  while (left.length) {
    const [a, b] = left.pop(), [ax, ay] = line[a], dx = line[b][0] - ax, dy = line[b][1] - ay, len2 = dx * dx + dy * dy;
    let at = -1, most = tol;
    for (let i = a + 1; i < b; i += 1) {
      const px = line[i][0] - ax, py = line[i][1] - ay, t = len2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / len2)) : 0;
      const d = Math.hypot(px - t * dx, py - t * dy);
      if (d > most) { most = d; at = i; }
    }
    if (at > 0) { keep[at] = 1; left.push([a, at], [at, b]); }
  }
  return line.filter((_, i) => keep[i]);
}

/** The land a frame shows, one SVG path for each country that reaches into it, or for those in `names` alone. `project(lon, lat)` gives the
    frame's pixels and `box` ({ w, s, e, n }) is what it shows: the land is cut a degree outside it, where no cut edge can be seen. */
export async function landPaths({ project, box, names = null }) {
  const all = await countriesAtLast(), around = { w: box.w - 1, s: box.s - 1, e: box.e + 1, n: box.n + 1 }, out = [];
  for (const [name, polygons] of Object.entries(all)) {
    if (names && !names.includes(name)) continue;
    let d = '';
    for (const ring of polygons.flat()) {
      const cut = cutRing(ring, around);
      if (cut.length < 3) continue;
      const line = thin(cut.map(([lon, lat]) => project(lon, lat)), 0.25);                            // a quarter of a pixel
      if (line.length > 2) d += `M${line.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}Z`;
    }
    if (d) out.push(d);
  }
  return out;
}
