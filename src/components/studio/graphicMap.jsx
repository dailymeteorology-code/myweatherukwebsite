/* The map of an outlook graphic drawn by hand (StormOutlookGraphicTool, SnowOutlookGraphicTool): the UK and Ireland, or a part of Europe
   (24 Dec 2026, the user: "introduce a European graphic, but have it only show in the broad region where the thunderstorm event is
   happening, not to show the whole of Europe, This will also be done with my normal thunderstorm graphic").

   The UK's is studioGeo's: its counties in a box right of the middle, zoomed to the chosen ones, and what is drawn on it in a layer in that
   box's 0..1000. Europe's is europeGeo's: the whole graphic is the map, faded out under the cards, and what is drawn on it is in the
   graphic's own px, as on the outlooks the site makes by itself. Points are kept in one space for both (the box's 0..1, Web Mercator), so
   a graphic can be taken from one map to the other and its areas stay on their ground.

   A European map is a `region` ('eu', one of EUROPE_VIEWS, or 'eu:own' with the names of its white countries in `areas`) and a `frame`,
   [west, south, east, north], when it is not the region's own: one fitted to the areas drawn, or moved by hand. */
import React, { useId, useMemo } from 'react';
import { DRAW_VB, GRAPHIC_H, GRAPHIC_W, SHEET_S, drawBox, drawZoomOf, pointInPolygon, pointsToPath, smoothPoints, thinPoints } from '@/components/graphics/outlookKit';
import { boxToLatLon, latLonToBox, resolveView, useCounties, viewZoom } from '@/components/studio/studioGeo';
import { Fading, europeZoom, graphicPoint, merc, offSheet, onSheet, ringOf, shaped, unmerc, useEurope } from '@/components/studio/europeGeo';
import { ASPECT, eventFrame, groundCounts, latitude } from '@/lib/europeFrame';
import { distanceFrom, rasterise } from '@/lib/landGrid';
import { fromETRS, toETRS } from '@/lib/stormArea';

export const MAP_TOP = 20;                              // the map box on the graphic (graphics/outlookKit mapBox), and Europe's on every graphic
const BORDER = 3;                                       // the graphic's own frame, which its layers lie inside

/* ── the parts of Europe to choose from ────────────────────────────────────────────────────────────────────────── */
export const isEurope = (region) => /^eu(:|$)/.test(region || '');
/** box: what is seen ([west, south, east, north]); lands: the countries in white, the others grey (none given: all white). */
export const EUROPE_VIEWS = [
  { id: 'eu', label: 'All of Europe', box: [-11, 34.5, 33, 70.5] },
  { id: 'eu:west', label: 'Western Europe', box: [-10.8, 42.2, 15.2, 58.9], lands: ['United Kingdom', 'Ireland', 'Isle of Man', 'Jersey', 'Guernsey', 'France', 'Belgium', 'Netherlands', 'Luxembourg', 'Germany', 'Switzerland', 'Liechtenstein'] },
  { id: 'eu:france', label: 'France & the Low Countries', box: [-5.4, 42.2, 9.8, 53.7], lands: ['France', 'Belgium', 'Netherlands', 'Luxembourg'] },
  { id: 'eu:iberia', label: 'Spain & Portugal', box: [-9.8, 35.8, 4.5, 43.9], lands: ['Spain', 'Portugal', 'Andorra'] },
  { id: 'eu:central', label: 'Central Europe', box: [5.8, 45.6, 24.3, 55], lands: ['Germany', 'Poland', 'Czechia', 'Slovakia', 'Austria', 'Switzerland', 'Liechtenstein', 'Hungary', 'Slovenia'] },
  { id: 'eu:italy', label: 'Italy & the Alps', box: [6, 36, 18.8, 48.2], lands: ['Italy', 'San Marino', 'Malta', 'Switzerland', 'Liechtenstein', 'Austria', 'Slovenia'] },
  { id: 'eu:balkans', label: 'The Balkans & Greece', box: [13.2, 34.7, 29.8, 48.4], lands: ['Slovenia', 'Croatia', 'Bosnia and Herzegovina', 'Serbia', 'Montenegro', 'Kosovo', 'Albania', 'North Macedonia', 'Bulgaria', 'Romania', 'Greece'] },
  { id: 'eu:north', label: 'Scandinavia & the Baltic', box: [4.2, 54, 31.6, 71.2], lands: ['Norway', 'Sweden', 'Finland', 'Denmark', 'Estonia', 'Latvia', 'Lithuania'] },
  { id: 'eu:east', label: 'Eastern Europe', box: [19.6, 43.6, 40.4, 59.8], lands: ['Belarus', 'Ukraine', 'Moldova', 'Romania', 'Estonia', 'Latvia', 'Lithuania'] },
  { id: 'eu:turkey', label: 'Turkey & the Levant', box: [25.4, 31, 45, 42.3], lands: ['Turkey', 'Cyprus', 'Syria', 'Lebanon', 'Israel', 'Palestine'] },
  { id: 'eu:wmed', label: 'Western Mediterranean', box: [-2.5, 35.2, 16.6, 45.4], lands: ['Spain', 'France', 'Andorra', 'Italy', 'San Marino', 'Algeria', 'Tunisia', 'Malta'] },
  { id: 'eu:africa', label: 'North Africa', box: [-13.4, 25.6, 26, 37.8], lands: ['Morocco', 'Western Sahara', 'Algeria', 'Tunisia', 'Libya'] },
];
const VIEW_OF = Object.fromEntries(EUROPE_VIEWS.map((v) => [v.id, v]));

/* the ground of some countries: each one's largest piece with those near it that are not specks (Spain without the Canaries) */
const areaOf = (data, rings) => {
  let s = 0;
  for (const n of rings[0]) { const { x, y } = data.lines[n < 0 ? ~n : n], f = n < 0 ? -1 : 1; for (let i = 1; i < x.length; i += 1) s += f * (x[i - 1] * y[i] - x[i] * y[i - 1]); }
  return Math.abs(s / 2);
};
export function boxOfLands(data, names) {
  let out = null;
  for (const name of names) {
    const polys = (data.byName[name]?.polys || []).map((p) => ({ box: p.box, a: areaOf(data, p.rings) })).sort((p, q) => q.a - p.a);
    if (!polys.length) continue;
    const [w, s, e, n] = polys[0].box;
    for (const { box: b, a } of polys) {
      if (a < 0.004 * polys[0].a || b[0] > e + 3.5 || b[2] < w - 3.5 || b[1] > n + 3.5 || b[3] < s - 3.5) continue;
      out = out ? [Math.min(out[0], b[0]), Math.min(out[1], b[1]), Math.max(out[2], b[2]), Math.max(out[3], b[3])] : b;
    }
  }
  return out && [out[0], unmerc(out[1]), out[2], unmerc(out[3])];
}

/* ── frames ────────────────────────────────────────────────────────────────────────────────────────────────────── */
/* the map there is: the land's own, less a little */
const EDGE = { w: -33, e: 65, s: merc(14), n: merc(73) };
const between = (v, lo, hi) => (lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)));
/** A frame `f` times as high, moved by `dx` of its width and `dy` of its height, kept on the map there is. */
export function reframe([w, s, e, n], { f = 1, dx = 0, dy = 0 } = {}) {
  const y0 = merc(s), y1 = merc(n), high = between((y1 - y0) * f, 7, Math.min(EDGE.n - EDGE.s, (EDGE.e - EDGE.w) / ASPECT)), wide = high * ASPECT;
  const x = between((w + e) / 2 + dx * wide, EDGE.w + wide / 2, EDGE.e - wide / 2), y = between((y0 + y1) / 2 + dy * high, EDGE.s + high / 2, EDGE.n - high / 2);
  return [x - wide / 2, unmerc(y - high / 2), x + wide / 2, unmerc(y + high / 2)];
}
/** What a region shows when it has no frame of its own. */
export function frameOfRegion(data, region, areas = []) {
  const own = VIEW_OF[region];
  if (own) return shaped(own.box, 0.02, 7);
  const box = data && areas.length ? boxOfLands(data, areas) : null;
  return box ? reframe(shaped(box, 0.06, 7)) : shaped(VIEW_OF.eu.box, 0.02, 7);
}

/* the ground under some areas on an equal-area map, as the storm model's own (LAEA): the highest level on each cell, and its country */
const CELL = 20;                                        // km
const LAID = new WeakMap();                             // the countries on that map, in cells: [{ box, rings }, …] of each
function laidOut(data) {
  if (!LAID.has(data)) LAID.set(data, data.countries.map((c) => c.polys.map((p) => {
    const rings = p.rings.map((r) => ringOf(data, r).map(([x, m]) => { const [e, n] = toETRS(unmerc(m), x); return [e / 1000 / CELL, n / 1000 / CELL]; })), xs = rings[0].map((q) => q[0]), ys = rings[0].map((q) => q[1]);
    return { rings, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
  })));
  return LAID.get(data);
}
function groundOf(data, areas, rank) {
  const flat = (p) => p.map(([x, y]) => { const [e, n] = toETRS(...boxToLatLon(x, y)); return [e / 1000 / CELL, n / 1000 / CELL]; });
  const laid = areas.map((s) => ({ level: rank(s.riskLevel), rings: [s.points, ...(s.holes || [])].map(flat) })).sort((p, q) => p.level - q.level);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const { rings } of laid) for (const [x, y] of rings[0]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  x0 = Math.floor(x0) - 4; y0 = Math.floor(y0) - 4;
  const nx = Math.ceil(x1) + 4 - x0, ny = Math.ceil(y1) + 4 - y0, n = nx * ny, at = (r) => r.map(([x, y]) => [x - x0, y - y0]);
  const risk = new Float32Array(n).fill(-1), country = new Int16Array(n), lon = new Float32Array(n), lat = new Float32Array(n);
  for (const { level, rings } of laid) rasterise([rings.map(at)], nx, ny, level, risk);
  for (let i = 0; i < n; i += 1) [lat[i], lon[i]] = fromETRS((x0 + (i % nx) + 0.5) * CELL * 1000, (y0 + Math.floor(i / nx) + 0.5) * CELL * 1000);
  laidOut(data).forEach((polys, i) => {
    const near = polys.filter(({ box: q }) => q[2] >= x0 && q[0] <= x0 + nx && q[3] >= y0 && q[1] <= y0 + ny);
    if (near.length) rasterise(near.map(({ rings }) => rings.map(at)), nx, ny, i + 1, country);
  });
  return { nx, ny, cell: CELL, lon, lat, land: country.map((q) => (q ? 1 : 0)), country, risk };
}
/** The frame round the event some areas make, by the rule of the outlooks the site makes by itself (lib/europeFrame eventFrame): the part of the
    map with the most of the highest levels' ground. The lowest level counts only where there is no other. rank(level): higher is more;
    counts: how much the ground of a country or the sea is worth (groundCounts, or snowCounts). */
export function frameOfAreas(data, shapes, rank, counts = groundCounts) {
  const areas = shapes.filter((s) => s.points?.length >= 3);
  if (!data || !areas.length) return null;
  const least = Math.min(...areas.map((s) => rank(s.riskLevel)), 0), more = areas.filter((s) => rank(s.riskLevel) > least), g = groundOf(data, more.length ? more : areas, rank);
  const off = distanceFrom(g.land, g.nx, g.ny, 8), here = g.risk.map((r) => (r >= 0 ? 1 : 0));
  const f = eventFrame(g, here, g.risk, (i) => counts(g.country[i] && data.countries[g.country[i] - 1].name, off[i] * CELL));
  if (!f) return null;
  const deg = 180 / Math.PI, x = f.mx * deg, half = (f.high * ASPECT * deg) / 2;
  return reframe([x - half, latitude(f.my - f.high / 2), x + half, latitude(f.my + f.high / 2)]);
}

/** Is a point (the box's 0..1) in a shape, and not in a gap of it? `drawn`: as its outline is drawn, rounded, not by its own points. */
export function inShape(pt, s, drawn = false) {
  const ring = (p) => (drawn ? smoothPoints(p, s.fine ? 0 : undefined) : p);
  return pointInPolygon(pt, ring(s.points)) && !(s.holes || []).some((h) => pointInPolygon(pt, ring(h)));
}
/** A shape moved by (dx, dy) of the box. */
export const moved = (s, dx, dy) => { const go = (p) => p.map(([x, y]) => [x + dx, y + dy]); return { ...s, points: go(s.points), ...(s.holes ? { holes: s.holes.map(go) } : {}) }; };

/** The names of the countries some areas lie on in a frame and some way round it, so that they stay white when it is moved: those with at
    least 600 km2 under them, or whose middle is where they are too small for that. */
export function landsUnder(data, [w, s, e, n], shapes) {
  const areas = shapes.filter((q) => q.points?.length >= 3);
  if (!data || !areas.length) return [];
  const g = groundOf(data, areas, () => 0), dx = 0.55 * (e - w), dy = 0.3 * (n - s), cells = new Uint32Array(data.countries.length + 1);
  const near = (lon, lat) => lon > w - dx && lon < e + dx && lat > s - dy && lat < n + dy;
  for (let i = 0; i < g.risk.length; i += 1) if (g.risk[i] >= 0 && near(g.lon[i], g.lat[i])) cells[g.country[i]] += 1;
  return data.countries.filter((c, i) => {
    if (cells[i + 1] * CELL * CELL >= 600) return true;
    const main = laidOut(data)[i].reduce((p, q) => ((q.box[2] - q.box[0]) * (q.box[3] - q.box[1]) > (p.box[2] - p.box[0]) * (p.box[3] - p.box[1]) ? q : p)).box;
    if ((main[2] - main[0]) * (main[3] - main[1]) * CELL * CELL > 20000) return false;
    const [lat, lon] = fromETRS(((main[0] + main[2]) / 2) * CELL * 1000, ((main[1] + main[3]) / 2) * CELL * 1000), p = latLonToBox(lat, lon);
    return near(lon, lat) && areas.some((q) => inShape(p, q));
  }).map((c) => c.name).sort();
}

/* ── the map ───────────────────────────────────────────────────────────────────────────────────────────────────── */
/** The map of a graphic:
      europe        whether it is Europe's
      counties, view, zoom   the UK's (studioGeo)
      data, zoom, frame, marked   Europe's: its land, its zoom, what it shows, its white countries (null: all)
      box           what is on screen ({ lonMin, latMin, lonMax, latMax }; null: all of the UK's map)
      label, unit   its name; how much larger a step on it is than on the whole UK's (a label's leader line, a copy's shift)
      s             the size of its lines (outlookKit RiskArea)
      at(pt)        a point (0..1 of the box) in the drawing layer's units; from(event place, the graphic's and the map box's rectangles)
      path(shape)   its outline, with its gaps. A shape that is `fine` has its points as far apart as they should be already
      drawn(points), draft(points)   a line just drawn by hand as a shape's points, and as an outline while it is drawn
   ukOnly: the radar's graphic, whose picture is the UK's alone. Of the UK's map only: `top`, where its box begins on the graphic, and
   `inset`, how much of its foot a zoomed view leaves free. */
export function useGraphicMap({ region, areas, frame = null, ukOnly = false, top = MAP_TOP, inset = 36 }) {
  const europe = isEurope(region) && !ukOnly, counties = useCounties(), data = useEurope(europe);
  return useMemo(() => {
    if (!europe) {
      const view = resolveView(counties, region, areas), regional = !!view && !view.whole, zoom = viewZoom(view, { bottomInset: regional ? inset : 0 });
      return {
        europe, counties, view, zoom, top, box: regional ? view.box : null, label: view?.label || 'UK & Ireland', unit: 1, s: 1, transform: drawZoomOf(zoom),
        at: ([x, y]) => [x * 1000, y * 1000],
        path: (s) => [s.points, ...(s.holes || [])].map((p) => pointsToPath(p, s.fine ? 0 : undefined)).join(''), drawn: (p) => ({ points: p }), draft: (p) => pointsToPath(p),
        from: (X, Y, g, rect) => {
          let x = (X - rect.left) / rect.width, y = (Y - rect.top) / rect.height;
          /* the map's layer is drawn zoomed (visible = 0.5 + (norm - centre) k) and the areas inside it, so the zoom is undone here */
          if (zoom.zoomed) { x = zoom.cx + (x - 0.5) / zoom.k; y = zoom.cy + (y - 0.5) / zoom.k; }
          return [x, y];
        },
      };
    }
    const own = VIEW_OF[region], shown = frame || frameOfRegion(data, region, areas), zoom = europeZoom(shown, MAP_TOP), at = onSheet(zoom), back = offSheet(zoom);
    const marked = own ? (own.lands ? new Set(own.lands) : null) : areas.length ? new Set(areas) : null;
    const line = (p) => pointsToPath(p.map((q) => at(q).map((v) => v / 1000)), 0);
    /* what a pointer adds between points 5 px apart is jitter */
    const thin = (p) => { const out = [p[0]]; let [lx, ly] = at(p[0]); for (const q of p) { const [x, y] = at(q); if (Math.hypot(x - lx, y - ly) >= 5) { out.push(q); lx = x; ly = y; } } return out; };
    return {
      europe, counties, view: null, data, zoom, frame: shown, marked, at, s: SHEET_S, unit: 1 / zoom.k,
      box: { lonMin: shown[0], latMin: shown[1], lonMax: shown[2], latMax: shown[3] },
      label: own?.label || (areas.length === 1 ? areas[0] : 'Part of Europe'),
      path: (s) => [s.points, ...(s.holes || [])].map((p) => line(s.fine ? p : thinPoints(p))).join(''), drawn: (p) => ({ points: thin(p), fine: true }), draft: (p) => line(thin(p)),
      from: (X, Y, g) => { const u = g.width / GRAPHIC_W; return back([(X - g.left) / u - BORDER, (Y - g.top) / u - BORDER]); },
    };
  }, [europe, counties, data, region, areas, frame, top, inset]);
}

/** A layer of the graphic that is drawn on: its children are in the units of `map.at`. On Europe's map only: `faded`, gone under the
    cards, as the land is (the UK's lies clear of them), and `over`, above the places' names and the dots of the lightning. */
export function DrawLayer({ map, faded = false, over = false, children }) {
  const uid = useId().replace(/:/g, '');
  if (!map.europe) {
    return <svg viewBox={DRAW_VB} preserveAspectRatio="none" style={{ ...drawBox(map.top), pointerEvents: 'none', zIndex: 3 }}><g transform={map.transform}>{children}</g></svg>;
  }
  return (
    <svg viewBox={`0 0 ${GRAPHIC_W} ${GRAPHIC_H}`} style={{ position: 'absolute', left: 0, top: 0, width: GRAPHIC_W, height: GRAPHIC_H, pointerEvents: 'none', zIndex: over ? 4 : 3 }}>
      {faded && <defs><Fading id={`dl${uid}`} /></defs>}
      <g mask={faded ? `url(#dl${uid})` : undefined}>{children}</g>
    </svg>
  );
}

/** Lightning on a map of Europe: a dot a strike, smaller the more there are, one at most to a px. */
export function EuropeStrikes({ map, strikes, color = '#ffffff', outline = false, outlineColor = '#000000' }) {
  const { fill, rim } = useMemo(() => {
    const at = graphicPoint(map.zoom), seen = new Uint8Array((GRAPHIC_W + 1) * (GRAPHIC_H + 1)), on = [];
    for (const { lat, lon } of strikes || []) {
      const [x, y] = at(lon, lat);
      if (x < 0 || y < 0 || x > GRAPHIC_W || y > GRAPHIC_H) continue;
      const i = Math.round(y) * (GRAPHIC_W + 1) + Math.round(x);
      if (!seen[i]) { seen[i] = 1; on.push([x, y]); }
    }
    const r = on.length > 12000 ? 1.1 : on.length > 3000 ? 1.5 : 2.1;
    const dots = (q) => on.map(([x, y]) => `M${(x - q).toFixed(1)},${y.toFixed(1)} a${q},${q} 0 1,0 ${2 * q},0 a${q},${q} 0 1,0 -${2 * q},0 `).join('');
    return { fill: dots(r), rim: outline ? dots(r + 0.9) : '' };
  }, [map.zoom, strikes, outline]);
  if (!fill) return null;
  return <DrawLayer map={map} faded over><g opacity={0.92}>{rim && <path d={rim} fill={outlineColor} />}<path d={fill} fill={color} /></g></DrawLayer>;
}

/** The rings of one level's areas as shapes: each outer ring with the gaps in it. rings: [[lon, lat], …], the gaps among them. */
export function shapesOfRings(rings) {
  const all = rings.map((r) => r.map(([lon, lat]) => latLonToBox(lat, lon))), size = (p) => Math.abs(p.reduce((s, [x, y], i) => { const q = p[i ? i - 1 : p.length - 1]; return s + q[0] * y - x * q[1]; }, 0));
  const over = all.map((p, i) => all.map((q, j) => j).filter((j) => j !== i && size(all[j]) > size(p) && pointInPolygon(p[0], all[j])));
  const outer = all.map((_, i) => i).filter((i) => over[i].length % 2 === 0);
  return outer.map((i) => {
    const holes = all.filter((_, j) => over[j].length === over[i].length + 1 && over[j].includes(i));
    return { points: all[i], fine: true, ...(holes.length ? { holes } : {}) };
  });
}
