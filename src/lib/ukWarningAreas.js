/* ukWarningAreas: the outlines of the places a warning names.

   The Met Office's feed carries each warning's own outline, and that is what the maps draw. Two kinds have none: one of our own that names
   its places without a drawing, and the Met Office's when the feed was out of reach and they were read from its web page. A name is looked up
   in the site's own file first (countries, regions and counties: public/geo/uk-ie-counties.json) and only then among the councils, which the
   Met Office names too ("Falkirk", "Stirling"). Whole counties and councils, so always the right places and sometimes a little more: the maps
   draw them dashed or say so.

   Until 29 Dec 2026 only the councils were searched, and loosely: "Kent" was found nowhere, "Lincolnshire" was its two northern councils,
   and "Yorkshire" the East Riding alone. */
import { loadCountries } from './countryOutlines.js';

/* GB carries an England-only fallback; NI is separate */
const GB_SOURCES = [
  'https://raw.githubusercontent.com/martinjc/UK-GeoJSON/master/json/administrative/gb/topo_lad.json',
  'https://raw.githubusercontent.com/martinjc/UK-GeoJSON/master/json/administrative/eng/topo_lad.json',
];
const NI_SOURCE = 'https://raw.githubusercontent.com/martinjc/UK-GeoJSON/master/json/administrative/ni/topo_lgd.json';
const CACHE_KEY = 'uk_warning_areas_v1';

/* Every point is a rendering cost, so rings are thinned hard: 0.012 degrees is about a kilometre, and it takes the councils from megabytes
   to something localStorage accepts. */
const SIMPLIFY_TOL = 0.012;

/* ── names ──────────────────────────────────────────────────────────────── */

/** A name as it is compared, without case, punctuation and the words an office adds: "City of Edinburgh" and "Edinburgh, City of" agree. */
export function normaliseAreaName(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/\b(city|county|council|borough|district|the|of|and)\b/g, ' ')
    .replace(/[^a-z]+/g, '');
}

/* What people call places that the outlines have under other names: the old and the new names, the Met Office's own regions, and the
   everyday ones. Each is looked up again by the names beside it. */
const HUMBER = ['East Riding of Yorkshire', 'North Lincolnshire', 'North East Lincolnshire'];
const YORKSHIRE = ['North Yorkshire', 'West Yorkshire', 'South Yorkshire', 'East Riding of Yorkshire'];
const NORTH = ['North East England', 'North West England', ...YORKSHIRE], SOUTH = ['South West England', 'South East England', 'London'];
const NORTH_SCOTLAND = ['Highland', 'Western Isles', 'Orkney Islands', 'Shetland Islands'];
const MEANS = {
  yorkshire: YORKSHIRE, yorkshirehumber: [...new Set([...YORKSHIRE, ...HUMBER])], humber: HUMBER, humberside: HUMBER,
  sussex: ['East Sussex', 'West Sussex'], midlands: ['East Midlands', 'West Midlands'], eastanglia: ['Norfolk', 'Suffolk', 'Cambridgeshire'],
  cumberland: ['Cumbria'], westmorland: ['Cumbria'], westmorlandfurness: ['Cumbria'],
  northnorthamptonshire: ['Northamptonshire'], westnorthamptonshire: ['Northamptonshire'],
  northernengland: NORTH, northengland: NORTH, southernengland: SOUTH, southengland: SOUTH, easternengland: ['East of England'],
  southeast: ['South East England'], southwest: ['South West England'], northeast: ['North East England'], northwest: ['North West England'],
  londonsoutheastengland: ['London', 'South East England'],
  northwales: ['Gwynedd', 'Clwyd'], midwales: ['Powys'], westwales: ['Dyfed'], glamorgan: ['West Glamorgan', 'Mid Glamorgan', 'South Glamorgan'],
  southwales: ['West Glamorgan', 'Mid Glamorgan', 'South Glamorgan', 'Gwent'],
  highlands: ['Highland'], highlandseileansiar: ['Highland', 'Western Isles'],
  eileansiar: ['Western Isles'], naheileanansiar: ['Western Isles'], outerhebrides: ['Western Isles'],
  orkney: ['Orkney Islands'], shetland: ['Shetland Islands'], orkneyshetland: ['Orkney Islands', 'Shetland Islands'],
  northernscotland: NORTH_SCOTLAND, northscotland: NORTH_SCOTLAND, centraltaysidefife: ['Central', 'Tayside', 'Fife'],
  borders: ['Scottish Borders'], lothians: ['Lothian'], lothianborders: ['Lothian', 'Scottish Borders'], swscotland: ['Dumfries and Galloway'],
  swscotlandlothianborders: ['Dumfries and Galloway', 'Lothian', 'Scottish Borders'],
  derry: ['Londonderry'], ulster: ['Northern Ireland', 'Ulster (Republic)'], republicireland: ['Ireland'],
  greatbritain: ['England', 'Wales', 'Scotland'], channelislands: ['Jersey', 'Guernsey'],
};
const WHOLE_UK = /^(whole|all|entire)?(uk|unitedkingdom)$|^(nationwide|national)$/;

/** The site's own file as a book of outlines: name → polygons ([lon, lat] rings). A region goes before a county of the same name (the West
    Midlands), so that a warning rather covers too much than too little. */
export function bookOf(raw) {
  const pairs = (flat) => { const out = []; for (let i = 0; i < flat.length; i += 2) out.push([flat[i], flat[i + 1]]); return out; };
  const areas = raw.areas.map((a) => ({ ...a, polys: a.polys.map((rings) => rings.map(pairs)) }));
  const book = new Map(areas.map((a) => [normaliseAreaName(a.name), a.polys]));
  for (const level of ['group', 'country']) {
    for (const whole of new Set(areas.map((a) => a[level]))) book.set(normaliseAreaName(whole), areas.filter((a) => a[level] === whole).flatMap((a) => a.polys));
  }
  return book;
}

/**
 * The outlines of the places named, as GeoJSON: `shapes`, one for each place found; `unknown`, the names found nowhere; `short`, whether
 * any part of them is still missing. A council of exactly the name goes before those that only hold it ("Lincoln", not North Lincolnshire).
 */
export function lookUp(names, book, councils = []) {
  let short = false;
  const find = (name) => {
    const key = normaliseAreaName(name);
    if (MEANS[key]) return MEANS[key].flatMap(find);
    if (book.has(key)) return [{ type: 'MultiPolygon', coordinates: book.get(key) }];
    const is = councils.filter((c) => normaliseAreaName(c.name) === key);
    const like = is.length || key.length < 5 ? is : councils.filter((c) => { const n = normaliseAreaName(c.name); return n.includes(key) || (n.length > 4 && key.includes(n)); });
    if (!like.length) short = true;
    return like.map((c) => ({ type: 'MultiPolygon', coordinates: c.rings.map((ring) => [ring.map(([lat, lon]) => [lon, lat])]) }));
  };
  const shapes = [], unknown = [];
  for (const name of names) {
    const got = find(name);
    if (got.length) shapes.push(...got); else unknown.push(name);
  }
  return { shapes, unknown, short };
}

/* ── the councils ───────────────────────────────────────────────────────── */

/** Property that holds the area's name, across the three source schemas. */
const NAME_KEYS = ['LAD13NM', 'LAD16NM', 'LGDNAME', 'lad13nm', 'name', 'NAME'];

function nameOf(props) {
  if (!props) return null;
  for (const k of NAME_KEYS) if (props[k]) return String(props[k]);
  // Fall back to the first string property that looks like a name.
  for (const v of Object.values(props)) {
    if (typeof v === 'string' && v.length > 2 && !/^[A-Z]\d{8}$/.test(v)) return v;
  }
  return null;
}

/** Ramer-Douglas-Peucker on a lon/lat ring. */
function simplify(ring, tol) {
  if (ring.length < 5) return ring;
  const keep = new Array(ring.length).fill(false);
  keep[0] = keep[ring.length - 1] = true;
  const stack = [[0, ring.length - 1]];
  while (stack.length) {
    const [lo, hi] = stack.pop();
    if (hi - lo < 2) continue;
    const [ax, ay] = ring[lo], [bx, by] = ring[hi];
    const dx = bx - ax, dy = by - ay;
    const len = Math.hypot(dx, dy);
    let far = -1, farD = tol;
    for (let i = lo + 1; i < hi; i++) {
      const [px, py] = ring[i];
      // Closed rings make the baseline zero-length; fall back to radial
      // distance or the whole ring collapses to its two identical endpoints.
      const d = len < 1e-9
        ? Math.hypot(px - ax, py - ay)
        : Math.abs((px - ax) * dy - (py - ay) * dx) / len;
      if (d > farD) { farD = d; far = i; }
    }
    if (far > 0) { keep[far] = true; stack.push([lo, far], [far, hi]); }
  }
  return ring.filter((_, i) => keep[i]);
}

/**
 * Decode a quantised TopoJSON into named areas of Leaflet-ready rings.
 * Returns [{ name, rings: [[[lat, lng], ...], ...] }].
 */
function decode(topo) {
  const out = [];
  try {
    const t = topo?.transform;
    const obj = topo?.objects && Object.values(topo.objects)[0];
    if (!t || !obj || !Array.isArray(topo.arcs)) return out;
    const [sx, sy] = t.scale, [tx, ty] = t.translate;
    const arcs = topo.arcs.map((arc) => {
      let x = 0, y = 0; const pts = [];
      for (const [dx, dy] of arc) { x += dx; y += dy; pts.push([x * sx + tx, y * sy + ty]); }
      return pts;
    });
    const arcAt = (i) => (i >= 0 ? arcs[i] : arcs[~i].slice().reverse());

    for (const geom of (obj.geometries || [])) {
      const name = nameOf(geom.properties);
      if (!name) continue;
      const polys = geom.type === 'Polygon' ? [geom.arcs]
        : geom.type === 'MultiPolygon' ? geom.arcs : null;
      if (!polys) continue;
      const rings = [];
      for (const poly of polys) {
        for (const ring of poly) {
          const raw = [];
          ring.forEach((ai, k) => {
            const c = arcAt(ai);
            // Each arc repeats the previous arc's last point; drop it.
            for (let i = k > 0 ? 1 : 0; i < c.length; i++) raw.push(c[i]);
          });
          const thin = simplify(raw, SIMPLIFY_TOL);
          // Leaflet takes [lat, lng]; TopoJSON stores [lng, lat].
          if (thin.length > 3) rings.push(thin.map(([lng, lat]) => [+lat.toFixed(4), +lng.toFixed(4)]));
        }
      }
      if (rings.length) out.push({ name, rings });
    }
  } catch { /* malformed source — return whatever decoded */ }
  return out;
}

let councils = null;
/** Every council, decoded once and kept in the browser; asked again the next time where Great Britain's cannot be read. */
function loadCouncils() {
  councils ||= (async () => {
    try { const kept = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); if (kept?.length) return kept; } catch { /* nothing kept that can be read */ }
    const read = async (url) => {
      const r = await fetch(url), found = r.ok ? decode(await r.json()) : [];
      if (!found.length) throw new Error(`the councils: ${r.status}`);
      return found;
    };
    const gb = await read(GB_SOURCES[0]).catch(() => read(GB_SOURCES[1])), ni = await read(NI_SOURCE).catch(() => []);
    if (ni.length) try { localStorage.setItem(CACHE_KEY, JSON.stringify([...gb, ...ni])); } catch { /* no room */ }
    return [...gb, ...ni];
  })().catch((e) => { councils = null; throw e; });
  return councils;
}

/* ── what the pages ask ─────────────────────────────────────────────────── */

let places = null;
/** The site's own outlines: the `book` lookUp reads, and the `names` in it as people write them. */
export function loadPlaces() {
  places ||= fetch('/geo/uk-ie-counties.json')
    .then((r) => { if (!r.ok) throw new Error(`the counties: ${r.status}`); return r.json(); })
    .then((raw) => ({ book: bookOf(raw), names: [...new Set(raw.areas.flatMap((a) => (a.country === 'Crown Dependencies' ? [a.name] : [a.country, a.group, a.name])))].sort() }))
    .catch((e) => { places = null; throw e; });
  return places;
}

/** The places these names stand for: `shapes` and `unknown` as lookUp gives them; `unread` where a file they need could not be read. */
export async function findPlaces(names) {
  const own = await loadPlaces().catch(() => null), book = own?.book || new Map();
  const got = lookUp(names, book);
  if (!got.short) return { ...got, unread: false };
  const more = await loadCouncils().catch(() => null);
  return { ...(more ? lookUp(names, book, more) : got), unread: !own || !more };
}

/** The outlines of the places named, as GeoJSON. Null where it names none that is known, or the whole of the UK, and where one of them could
    not be looked up: then it counts for the whole of the UK, as a place too many is better than one left out. */
export async function outlinesOf(names) {
  const asked = (names || []).filter((n) => normaliseAreaName(n));
  if (!asked.length || asked.some(isWholeUk)) return null;
  const { shapes, unread } = await findPlaces(asked);
  return shapes.length && !unread ? shapes : null;
}
export const isWholeUk = (name) => WHOLE_UK.test(normaliseAreaName(name));

/** The area of a warning of our own without a drawing: the places it names, or the whole of the UK where it names none we know. */
export async function areaByName(names) {
  return (await outlinesOf(names)) || loadCountries().then((all) => [{ type: 'MultiPolygon', coordinates: all['United Kingdom'] }]).catch(() => null);
}
