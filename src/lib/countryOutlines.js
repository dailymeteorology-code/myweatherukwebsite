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
