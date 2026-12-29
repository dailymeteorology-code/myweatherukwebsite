/* The rules every page shares about weather warnings (29 Dec 2026): which of them stand, how their types are compared, whether a place lies
   inside one, and when a warning of our own takes over from one of the Met Office's. Plain functions without imports, so that the server and
   its tests read them too.

   Each page had its own copy before. The Met Office's feed says ISSUED for a warning that stands, the place pages and Storm Chase looked
   for "active", and so left out every one it issued. */

export const SEV_RANK = { Yellow: 1, Amber: 2, Red: 3 };

/** 1 for yellow, 2 for amber, 3 for red, however it is written; 0 for anything else. */
export const rankOf = (w) => ({ yellow: 1, amber: 2, red: 3 })[String(w?.severity ?? '').trim().toLowerCase()] || 0;

/** The type as it is compared: the Met Office's feed says "Thunderstorm" one day and "Thunderstorms" the next. */
export const warningKind = (w) => String(w?.type || '').trim().toLowerCase().replace(/s$/, '');

/** Taken back before its time. Whatever else its status says (ISSUED, or nothing at all), a warning stands. */
export const isWithdrawn = (w) => /cancel|withdraw/i.test(String(w?.status ?? ''));

/* ── where ─────────────────────────────────────────────────────────────── */

/** Ray casting on one ring of [lon, lat] pairs. */
function inRing(ring, lat, lon) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The polygons of a GeoJSON geometry, each a list of rings: the outer one, then its holes. */
export const polygonsOf = (g) => (g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : []).filter((p) => p?.[0]?.length >= 3);

/** Inside a GeoJSON Polygon or MultiPolygon: within an outer ring and outside every hole of it. */
export function pointInGeometry(geometry, lat, lon) {
  return polygonsOf(geometry).some((rings) => inRing(rings[0], lat, lon) && !rings.slice(1).some((hole) => inRing(hole, lat, lon)));
}

/** The area somebody drew by hand for a warning of our own ([lat, lon] rings), as GeoJSON; null where there is none. */
export function drawnArea(w) {
  const drawn = (Array.isArray(w?.area_drawing) ? w.area_drawing : [])
    .map((s) => (s?.latLngs || []).filter((p) => Array.isArray(p) && p.length === 2))
    .filter((ring) => ring.length >= 3)
    .map((ring) => ({ type: 'Polygon', coordinates: [ring.map(([lat, lng]) => [lng, lat])] }));
  return drawn.length ? drawn : null;
}

/** A warning's area as a list of GeoJSON Polygon/MultiPolygon geometries, or null when it has none to draw. The Met Office's carry theirs as
    `polygons` or `geometry`; our own are drawn by hand. */
export function areaOf(w) {
  if (Array.isArray(w?.polygons) && w.polygons.length) return w.polygons;
  if (polygonsOf(w?.geometry).length) return [w.geometry];
  return drawnArea(w);
}

/** The places a warning names, for when it has no outline: the councils where they are listed region by region (the region itself where it has
    none), our own names, else the regions of its headline. */
export function placesNamed(w) {
  const listed = (Array.isArray(w?.areas) ? w.areas : []).flatMap((a) => (typeof a === 'string' ? a : a?.authorities?.length ? a.authorities : a?.region || []));
  return [...new Set(listed.length ? listed : Array.isArray(w?.regions) ? w.regions : w?.region ? [w.region] : [])];
}

/** Inside any of these GeoJSON Polygon or MultiPolygon geometries? */
export const insideGeometries = (geoms, lat, lon) => (geoms || []).some((g) => pointInGeometry(g, lat, lon));

/** The part of `area` (0 to 1) that lies inside `by`, from a grid of points laid over it. */
function shareInside(area, by, n = 28) {
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  for (const g of area) for (const [outer] of polygonsOf(g)) for (const [x, y] of outer) {
    west = Math.min(west, x); east = Math.max(east, x); south = Math.min(south, y); north = Math.max(north, y);
  }
  let all = 0, both = 0;
  for (let i = 0; i < n; i += 1) for (let j = 0; j < n; j += 1) {
    const lon = west + ((east - west) * (i + 0.5)) / n, lat = south + ((north - south) * (j + 0.5)) / n;
    if (!insideGeometries(area, lat, lon)) continue;
    all += 1;
    if (insideGeometries(by, lat, lon)) both += 1;
  }
  return all ? both / all : 0;
}

/* ── when ──────────────────────────────────────────────────────────────── */

const ms = (v) => { const t = v ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : null; };

/** From when to when it runs (ms); open at an end that is not given. */
export const spanOf = (w) => [ms(w?.validFrom ?? w?.valid_from) ?? -Infinity, ms(w?.validTo ?? w?.valid_to) ?? Infinity];

const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/London' });
const HM = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });

/** The same in words, by the UK's clock: "Fri 23 Oct, 10:00 – 21:00", or "Fri 23 Oct, 18:00 – Sat 24 Oct, 06:00" across midnight. One of
    our own may have no end yet. */
export function spanWords(w) {
  const [from, to] = spanOf(w), at = (t) => `${DAY.format(t)}, ${HM.format(t)}`;
  if (!Number.isFinite(from) || !Number.isFinite(to)) return Number.isFinite(from) ? `${at(from)} onwards` : Number.isFinite(to) ? `Until ${at(to)}` : 'Until further notice';
  return DAY.format(from) === DAY.format(to - 1) ? `${at(from)} – ${HM.format(to)}` : `${at(from)} – ${at(to)}`;
}

/* ── ours and theirs ───────────────────────────────────────────────────── */

const HOUR = 3600e3;
const plain = (s) => String(s || '').trim().toLowerCase();

/**
 * Does a warning of our own take over from this one of the Met Office's?
 *
 * We take one of theirs, draw its area more closely and publish it as ours; theirs is then left out, so that the same warning is not told
 * twice. It is left out only where ours says at least as much: the same kind, as serious or more, for all that is left of its time, over most
 * of its area. A second warning elsewhere, a more serious one, or one the Met Office has since made longer stays in view.
 */
export function takesOver(own, met, now = Date.now()) {
  const ours = drawnArea(own);
  if (!ours || isWithdrawn(own) || warningKind(own) !== warningKind(met) || rankOf(own) < rankOf(met)) return false;
  const [a0, a1] = spanOf(own), [b0, b1] = spanOf(met);
  if (a0 > Math.max(b0, now) + HOUR || a1 < b1 - HOUR) return false;
  const theirs = areaOf(met);
  if (theirs) return shareInside(theirs, ours) >= 0.5;
  /* read from the web page instead of the feed, theirs has no outline: the areas it names */
  const named = new Set([...(own?.regions || []), ...(own?.areas || [])].map(plain)), listed = (Array.isArray(met?.regions) ? met.regions : []).map(plain);
  return listed.length > 0 && listed.filter((n) => named.has(n)).length * 2 >= listed.length;
}

/** The Met Office's warnings that stand and that none of our own takes over from. */
export const stillTheirs = (met, own = [], now = Date.now()) => met.filter((m) => !isWithdrawn(m) && !own.some((o) => takesOver(o, m, now)));
