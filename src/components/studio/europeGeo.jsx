/* The outlook graphics' map of Europe (24 Dec 2026, the user: "introduce a European graphic, but have it only show in the broad region
   where the thunderstorm event is happening, not to show the whole of Europe. This will also be done with my normal thunderstorm graphic").

   The same drawing space as the UK's map (studioGeo: Web Mercator, the map box's 0..1), carried on past its edges, so areas, arrows and
   labels are kept and drawn as they are there. A view is a box in longitude and latitude; it is laid into the part of the graphic right of
   the cards (lib/europeFrame), and the land goes on under them, fading out into the photo so that the words stay readable.

   The land (public/geo/europe-countries.json, Natural Earth 1:10m) comes as lines, each border once: a country's outline is its lines end
   to end, and both its neighbours share the one between them. The places are public/geo/europe-cities.json. */
import React, { useEffect, useId, useMemo, useState } from 'react';
import { ASPECT, WINDOW } from '@/lib/europeFrame';
import { BOX_H, BOX_W, PlaceMarks, latLonToBox, placeLabels } from '@/components/studio/studioGeo';

const W = 640, H = 760, LEFT = 190;                     // the graphic, and the left edge of its map box (graphics/outlookKit mapBox)
const [B0, T0] = latLonToBox(0, 0), [B1] = latLonToBox(0, 1), T1 = latLonToBox(45, 0)[1];
const DEG = B1 - B0;                                   // the box's width to a degree of longitude
/* the Mercator map's own degrees: as long everywhere as a degree of longitude */
export const merc = (lat) => (Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 180) / Math.PI;
export const unmerc = (m) => ((2 * Math.atan(Math.exp((m * Math.PI) / 180)) - Math.PI / 2) * 180) / Math.PI;
const DOWN = (T1 - T0) / merc(45);                      // its height to a degree of the Mercator map (north is up: less than nothing)

/* ── the land ─────────────────────────────────────────────────────────────────────────────────────────────────── */
let EUROPE = null, load = null;
function build(land, places) {
  const lines = land.arcs.map((a) => {
    const n = a.length / 2, x = new Float32Array(n), y = new Float32Array(n);
    let lon = 0, lat = 0;
    for (let i = 0; i < n; i += 1) { lon += a[2 * i]; lat += a[2 * i + 1]; x[i] = lon * land.scale; y[i] = merc(lat * land.scale); }
    return { x, y };
  });
  const uses = new Uint8Array(lines.length);
  const countries = land.countries.map((c) => ({
    name: c.name,
    polys: c.polys.map((rings) => {
      const box = [Infinity, Infinity, -Infinity, -Infinity];
      for (const n of rings[0]) { const l = lines[n < 0 ? ~n : n]; for (let i = 0; i < l.x.length; i += 1) { if (l.x[i] < box[0]) box[0] = l.x[i]; if (l.x[i] > box[2]) box[2] = l.x[i]; if (l.y[i] < box[1]) box[1] = l.y[i]; if (l.y[i] > box[3]) box[3] = l.y[i]; } }
      for (const r of rings) for (const n of r) uses[n < 0 ? ~n : n] += 1;
      return { rings, box };
    }),
  }));
  return {
    lines, uses, countries, byName: Object.fromEntries(countries.map((c) => [c.name, c])),
    cities: places.rows.map(([name, lon, lat, people, capital]) => ({ name, lon, lat, people, capital: !!capital })),
  };
}
export function loadEurope() {
  if (EUROPE) return Promise.resolve(EUROPE);
  const get = (f) => fetch(`/geo/${f}.json`).then((r) => { if (!r.ok) throw new Error(`${f} ${r.status}`); return r.json(); });
  load ||= Promise.all([get('europe-countries'), get('europe-cities')]).then(([a, b]) => (EUROPE = build(a, b))).catch((e) => { load = null; throw e; });
  return load;
}
export function useEurope(on = true) {
  const [d, setD] = useState(EUROPE);
  useEffect(() => { if (!on || d) return undefined; let live = true; loadEurope().then((x) => live && setD(x)).catch(() => {}); return () => { live = false; }; }, [d, on]);
  return d;
}

/** A ring's points, [longitude, Mercator latitude]: its lines end to end. */
export const ringOf = (data, ring) => ring.flatMap((n) => { const { x, y } = data.lines[n < 0 ? ~n : n], p = Array.from(x, (v, i) => [v, y[i]]); return n < 0 ? p.reverse() : p; });

/* even-odd over a country's rings: is a place in it? */
export const countryAt = (data, lon, lat) => countryAtMap(data, lon, merc(lat));
function countryAtMap(data, lon, m) {
  for (const c of data.countries) for (const { rings, box } of c.polys) {
    if (lon < box[0] || lon > box[2] || m < box[1] || m > box[3]) continue;
    let ins = false;
    for (const r of rings) for (const n of r) {
      const { x, y } = data.lines[n < 0 ? ~n : n];
      for (let i = 1; i < x.length; i += 1) if ((y[i] > m) !== (y[i - 1] > m) && lon < ((x[i - 1] - x[i]) * (m - y[i])) / (y[i - 1] - y[i]) + x[i]) ins = !ins;
    }
    if (ins) return c;
  }
  return null;
}

/* ── a view ───────────────────────────────────────────────────────────────────────────────────────────────────── */
/** The zoom that lays a box ([west, south, east, north]) into the part of the graphic a map of Europe is seen in, as studioGeo's viewZoom gives
    the UK's: k and cx, cy in the map box's 0..1. `top`: the map box's own (graphics/outlookKit). */
export function europeZoom(box, top = 20) {
  const [x0, y1] = latLonToBox(box[1], box[0]), [x1, y0] = latLonToBox(box[3], box[2]);
  const k = Math.min((WINDOW.x1 - WINDOW.x0) / ((x1 - x0) * BOX_W), (WINDOW.y1 - WINDOW.y0) / ((y1 - y0) * BOX_H));
  /* the box's middle goes to the middle of that part: on the graphic = LEFT + BOX_W (.5 + (x - cx) k) */
  const mx = ((WINDOW.x0 + WINDOW.x1) / 2 - LEFT) / BOX_W - 0.5, my = ((WINDOW.y0 + WINDOW.y1) / 2 - top) / BOX_H - 0.5;
  const cx = (x0 + x1) / 2 - mx / k, cy = (y0 + y1) / 2 - my / k;
  return { zoomed: true, europe: true, k, cx, cy, top, transform: `translate(${(BOX_W * (0.5 - cx * k)).toFixed(2)}px, ${(BOX_H * (0.5 - cy * k)).toFixed(2)}px) scale(${k.toFixed(4)})` };
}
/** A box in longitude and latitude made as wide as it is high in the graphic's own shape, with `room` round it. */
export function shaped([w, s, e, n], room = 0.08, least = 9) {
  const y0 = merc(s), y1 = merc(n), high = Math.max((y1 - y0) / (1 - 2 * room), (e - w) / (1 - 2 * room) / ASPECT, least), wide = high * ASPECT;
  const mx = (w + e) / 2, my = (y0 + y1) / 2;
  return [mx - wide / 2, unmerc(my - high / 2), mx + wide / 2, unmerc(my + high / 2)];
}
/* longitude and the Mercator map's degrees -> px on the graphic: x = a lon + b, y = c m + d */
const onGraphic = (z) => ({ a: BOX_W * z.k * DEG, b: LEFT + BOX_W * (0.5 + (B0 - z.cx) * z.k), c: BOX_H * z.k * DOWN, d: z.top + BOX_H * (0.5 + (T0 - z.cy) * z.k) });
/** (lon, lat) -> [x, y] px on the graphic. */
export function graphicPoint(z) { const { a, b, c, d } = onGraphic(z); return (lon, lat) => [a * lon + b, c * merc(lat) + d]; }
/** A point of the map box's 0..1 -> [x, y] px on the graphic, and back. */
export const onSheet = (z) => ([x, y]) => [LEFT + BOX_W * (0.5 + (x - z.cx) * z.k), z.top + BOX_H * (0.5 + (y - z.cy) * z.k)];
export const offSheet = (z) => ([X, Y]) => [z.cx + ((X - LEFT) / BOX_W - 0.5) / z.k, z.cy + ((Y - z.top) / BOX_H - 0.5) / z.k];

/* the lines in px, thinned to what shows; each on its own, so that neighbours still share theirs. Kept as long as its view is. */
const PATHS = new WeakMap();
export function landPaths(data, z) {
  let p = PATHS.get(z);
  if (!p) PATHS.set(z, (p = pathsOf(data, z)));
  return p;
}
function pathsOf(data, z, gap = 0.3) {
  const { a, b, c, d } = onGraphic(z), M = 60;
  const drawn = data.lines.map(({ x, y }) => {
    const P = [], n = x.length;
    let lx = a * x[0] + b, ly = c * y[0] + d;
    P.push([lx, ly]);
    for (let i = 1; i < n - 1; i += 1) { const X = a * x[i] + b, Y = c * y[i] + d; if ((X - lx) ** 2 + (Y - ly) ** 2 >= gap * gap) { P.push([X, Y]); lx = X; ly = Y; } }
    P.push([a * x[n - 1] + b, c * y[n - 1] + d]);
    return P;
  });
  const f = (v) => v.toFixed(1), text = (P, from) => { let s = ''; for (let i = from; i < P.length; i += 1) s += `${i ? 'L' : 'M'}${f(P[i][0])} ${f(P[i][1])}`; return s; };
  const seen = ([w, s, e, n]) => a * e + b > -M && a * w + b < W + M && c * n + d < H + M && c * s + d > -M && Math.max(a * (e - w), c * (s - n)) > 1.1;
  const land = {}, near = new Set();
  for (const q of data.countries) {
    let path = '';
    for (const { rings, box } of q.polys) {
      if (!seen(box)) continue;
      for (const r of rings) { path += `${r.map((n, i) => { const P = n < 0 ? [...drawn[~n]].reverse() : drawn[n]; return text(P, i ? 1 : 0); }).join('')}Z`; for (const n of r) near.add(n < 0 ? ~n : n); }
    }
    if (path) land[q.name] = path;
  }
  let border = '';
  for (const n of near) if (data.uses[n] > 1) border += text(drawn[n], 0);
  return { land, border };
}

/** The land of a view on the whole graphic: the countries in `marked` (names; none: all) white with a black coast, the others grey. */
export function EuropeLand({ data, zoom, marked = null, context = true }) {
  const uid = useId().replace(/:/g, '');
  const { land, border } = useMemo(() => (data && zoom ? landPaths(data, zoom) : { land: {}, border: '' }), [data, zoom]);
  const names = Object.keys(land), on = (n) => !marked || marked.has(n);
  const own = names.filter(on).map((n) => land[n]).join(''), rest = context ? names.filter((n) => !on(n)).map((n) => land[n]).join('') : '';
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, pointerEvents: 'none', zIndex: 2 }}>
      <defs>
        <filter id={`es${uid}`} x="-10%" y="-10%" width="120%" height="120%"><feDropShadow dx="0" dy="6" stdDeviation="10" floodColor="#000" floodOpacity="0.5" /></filter>
        <linearGradient id={`el${uid}`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2={H}><stop offset="0%" stopColor="#ffffff" /><stop offset="100%" stopColor="#eef2f7" /></linearGradient>
        <clipPath id={`eo${uid}`}><path d={own} clipRule="evenodd" /></clipPath>
        <Fading id={`em${uid}`} />
      </defs>
      <g mask={`url(#em${uid})`} fillRule="evenodd" strokeLinejoin="round">
        <path d={own} fill="none" stroke="#000" strokeWidth="2.6" filter={`url(#es${uid})`} />
        {rest && <path d={rest} fill="#666f80" stroke="#1f2633" strokeWidth="0.8" />}
        <path d={own} fill={`url(#el${uid})`} />
        {/* the borders: those of the chosen countries over their own land */}
        <path d={border} fill="none" stroke="#000" strokeOpacity="0.62" strokeWidth="1.1" clipPath={`url(#eo${uid})`} />
        <path d={rest ? border : ''} fill="none" stroke="#1f2633" strokeOpacity="0.7" strokeWidth="0.7" />
      </g>
    </svg>
  );
}
/** The land of a view as a clip path, so that what is drawn stops at the coast. */
export function EuropeClip({ id, data, zoom }) {
  const { land } = useMemo(() => (data && zoom ? landPaths(data, zoom) : { land: {} }), [data, zoom]);
  return <clipPath id={id}>{Object.keys(land).map((n) => <path key={n} d={land[n]} clipRule="evenodd" />)}</clipPath>;
}
/** The coasts and borders alone, heavier, for over a layer that would hide them (the lightning's dots). */
export function EuropeLines({ data, zoom, marked = null }) {
  const uid = useId().replace(/:/g, '');
  const { land, border } = useMemo(() => (data && zoom ? landPaths(data, zoom) : { land: {}, border: '' }), [data, zoom]);
  const own = Object.keys(land).filter((n) => !marked || marked.has(n)).map((n) => land[n]).join('');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, pointerEvents: 'none', zIndex: 4 }}>
      <defs><Fading id={`ln${uid}`} /></defs>
      <g mask={`url(#ln${uid})`} fill="none" stroke="#000" strokeOpacity="0.8" strokeWidth="1.1" strokeLinejoin="round"><path d={own} /><path d={border} strokeOpacity="0.45" strokeWidth="0.8" /></g>
    </svg>
  );
}
/** What a map of Europe is seen through: gone under the title, the cards and the footer, so what is written there stays readable. */
export function Fading({ id }) {
  const g = (name, at, stops) => <linearGradient id={`${id}${name}`} gradientUnits="userSpaceOnUse" {...at}>{stops.map(([o, a]) => <stop key={o} offset={o} stopColor="#000" stopOpacity={a} />)}</linearGradient>;
  return (
    <>
      {g('l', { x1: 120, y1: 0, x2: 232, y2: 0 }, [[0, 0.94], [0.5, 0.72], [1, 0]])}
      {g('t', { x1: 0, y1: 24, x2: 0, y2: 104 }, [[0, 0.94], [0.45, 0.74], [1, 0]])}
      {g('b', { x1: 0, y1: 716, x2: 0, y2: 664 }, [[0, 0.94], [0.5, 0.7], [1, 0]])}
      <radialGradient id={`${id}c`} gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="translate(170 60) scale(290 150)"><stop offset="0.62" stopColor="#000" stopOpacity="0.92" /><stop offset="1" stopColor="#000" stopOpacity="0" /></radialGradient>
      <mask id={id} maskUnits="userSpaceOnUse" x="0" y="0" width={W} height={H}>
        <rect width={W} height={H} fill="#fff" />
        {['l', 't', 'b', 'c'].map((n) => <rect key={n} width={W} height={H} fill={`url(#${id}${n})`} />)}
      </mask>
    </>
  );
}

/* the names of the countries, where one fits between its borders and clear of the places' names: { name, x, y, on } */
const SHORT = { 'United Kingdom': 'UK', 'Bosnia and Herzegovina': 'Bosnia', 'United Arab Emirates': 'UAE' };
const NAME = { size: 9.4, step: 6.9, high: 12, grid: 11 };
function countryNames(data, zoom, marked, taken) {
  const { a, b, c, d } = onGraphic(zoom), at = new Map(), G = NAME.grid, X0 = WINDOW.x0 + 10, Y0 = WINDOW.y0 - 36, nx = Math.floor((W - 12 - X0) / G), ny = Math.floor((WINDOW.y1 - 16 - Y0) / G), of = new Array(nx * ny).fill(null);
  for (let j = 0; j < ny; j += 1) for (let i = 0; i < nx; i += 1) {
    const x = X0 + i * G, y = Y0 + j * G;
    if (x < 400 && y < 176) continue;
    const q = countryAtMap(data, (x - b) / a, (y - d) / c)?.name;
    if (q) { of[j * nx + i] = q; if (!at.has(q)) at.set(q, []); at.get(q).push([i, j]); }
  }
  const out = [], boxes = taken.map((t) => t.box);
  for (const [name, cells] of [...at].sort((p, q) => q[1].length - p[1].length)) {
    const text = SHORT[name] || name, w = text.length * NAME.step + 6, h = NAME.high, mi = cells.reduce((s, q) => s + q[0], 0) / cells.length, mj = cells.reduce((s, q) => s + q[1], 0) / cells.length;
    let best = null;
    for (const [i, j] of cells) {
      const x = X0 + i * G, y = Y0 + j * G, box = { x1: x - w / 2, y1: y - h / 2, x2: x + w / 2, y2: y + h / 2 };
      if (box.x1 < X0 - 4 || box.x2 > W - 8 || (box.x1 < 400 && box.y1 < 172)) continue;
      const clear = Math.min(16, ...boxes.map((t) => Math.max(t.x1 - box.x2, box.x1 - t.x2, t.y1 - box.y2, box.y1 - t.y2)));
      if (clear < 3) continue;
      /* its own country under the whole name, and above and below it */
      const half = Math.ceil(w / 2 / G);
      let own = 0, all = 0;
      for (let r = -1; r <= 1; r += 1) for (let q = -half; q <= half; q += 1) { const s = r ? 1 : 3; all += s; if (i + q >= 0 && i + q < nx && j + r >= 0 && j + r < ny && of[(j + r) * nx + i + q] === name) own += s; }
      if (own / all < 0.72) continue;
      const score = clear - 1.8 * Math.hypot(i - mi, j - mj) + 40 * (own / all);
      if (!best || score > best.score) best = { score, x, y, box };
    }
    if (!best) continue;
    boxes.push(best.box);
    out.push({ name: text, x: best.x, y: best.y, on: !marked || marked.has(name) });
  }
  return out;
}

/** The places of a view, as on the UK's map, and the countries' names. `marked`: the countries whose places are named (of the others only the capital); `first`: places
    ({ name, lon, lat }) named before the others; `inside(lon, lat)`: those it is true for come sooner. */
export function EuropeLabels({ data, zoom, marked = null, first = null, inside = null, max = 24 }) {
  const { kept, names } = useMemo(() => {
    if (!data || !zoom) return { kept: [], names: [] };
    const at = graphicPoint(zoom), pool = [];
    for (const c of data.cities) {
      const [x, y] = at(c.lon, c.lat);
      if (x < WINDOW.x0 + 22 || x > WINDOW.x1 - 4 || y < WINDOW.y0 - 34 || y > WINDOW.y1 - 14) continue;
      if (x < 392 && y < 172) continue;                  // under the timeline
      const home = !marked || marked.has(countryAt(data, c.lon, c.lat)?.name);
      if (!home && !c.capital) continue;
      pool.push({ ...c, x, y, worth: (first || []).some((q) => q.name === c.name) ? 1e9 : c.people ** 0.5 * (c.capital ? 1.7 : 1) * (home ? 1 : 0.4) * (inside?.(c.lon, c.lat) ? 1.6 : 1) });
    }
    pool.sort((p, q) => q.worth - p.worth);
    const places = placeLabels(pool, { max, apart: 40, size: 10.2, wide: 0.6, room: 0.35, bounds: [WINDOW.x0, 100, W - 8, WINDOW.y1 + 6] });
    return { kept: places, names: countryNames(data, zoom, marked, places) };
  }, [data, zoom, marked, first, inside, max]);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, pointerEvents: 'none', zIndex: 4 }}>
      {names.map((q) => (
        <text key={q.name} x={q.x} y={q.y + 3.3} textAnchor="middle" fontSize={NAME.size} fontWeight={800} letterSpacing="0.13em" fontFamily="'Archivo','DM Sans',sans-serif"
          fill={q.on ? '#0f172a' : '#e2e8f0'} fillOpacity={q.on ? 0.52 : 0.6} style={{ textTransform: 'uppercase' }}>{q.name}</text>
      ))}
      <PlaceMarks kept={kept} s={10.2 / 7} />
    </svg>
  );
}
