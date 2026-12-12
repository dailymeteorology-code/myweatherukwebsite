/* ════════════════════════════════════════════════════════════════════════════
   Storm chase: directions with live traffic for the Radar page's Storm chase mode (10 Dec 2026, the 1.10 update;
   the user: "introduce storm chasing mode onto the radar ... it actually has navigation, with real time traffic and
   real time narration").

   Everything goes through TomTom (the user's choice, a free developer key). The key is read from the server's
   environment, TOMTOM_KEY, and NEVER leaves this file: it is not sent to the browser, logged, or put in any error.
   With no key the mode still works on the page (radar and storms) and every route here answers 503
   { navigation: false }, which the page shows as "Navigation isn't switched on yet".

     GET /api/chase/status                          is navigation on, and what is left of today's allowance
     GET /api/chase/route?from=lat,lon&to=lat,lon[&heading=deg]
                                                    TomTom Calculate Route (Routing API v1) with live traffic:
                                                    the line, the time and delay, en-GB turn instructions and the
                                                    traffic sections (queues, roadworks, closures) on the way;
                                                    since 12 Dec 2026 up to three routes (routes[], the fastest
                                                    first, also as `route`), with lane guidance and motorway
                                                    sections, still one call against the allowance
     GET /api/chase/traffic/{z}/{x}/{y}.png[?dark=1] TomTom Traffic Flow raster tiles (v4, relative0 styles)
     GET /api/chase/incidents?bbox=w,s,e,n           TomTom Traffic Incident Details (v5) in a box near the route

   The free plan is counted per month (docs.tomtom.com/pricing, read 10 Dec 2026): Routing 20,000 requests,
   Traffic raster tiles 200,000, Traffic Incident Details 2,500. Each is split into a daily allowance (env
   TOMTOM_ROUTE_DAY, TOMTOM_TILE_DAY, TOMTOM_INCIDENT_DAY; defaults 600 / 6,000 / 75, a little under a 31st), kept
   in a small file so a restart does not reset it. Answers are cached (a route 45 s, a tile 2 min, incidents
   5 min), identical requests in flight share one call, and each visitor (by IP) has their own limit.

   TomTom's terms ask for attribution: every answer carries "© TomTom" and the page shows it on the map whenever
   anything of TomTom's is on it.
   ════════════════════════════════════════════════════════════════════════════ */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

export const TOMTOM = 'https://api.tomtom.com';
export const ATTRIBUTION = '© TomTom';

/* Great Britain, Ireland, the Isle of Man and the Channel Islands, with a margin: routes and tiles outside are
   refused (the radar only covers these islands) */
export const AREA = { latMin: 49.0, latMax: 61.5, lonMin: -11.0, lonMax: 2.5 };
const inArea = (lat, lon) => lat >= AREA.latMin && lat <= AREA.latMax && lon >= AREA.lonMin && lon <= AREA.lonMax;

/* ── small helpers ─────────────────────────────────────────────────────── */

/** "lat,lon" -> { lat, lon } inside the area, else null. */
export function parsePoint(s) {
  const m = /^\s*(-?\d{1,2}(?:\.\d{1,8})?)\s*,\s*(-?\d{1,3}(?:\.\d{1,8})?)\s*$/.exec(String(s ?? ''));
  if (!m) return null;
  const lat = Number(m[1]), lon = Number(m[2]);
  return Number.isFinite(lat) && Number.isFinite(lon) && inArea(lat, lon) ? { lat, lon } : null;
}
const kmApart = (a, b) => {
  const R = 6371.0088, D = Math.PI / 180;
  const dLat = (b.lat - a.lat) * D, dLon = (b.lon - a.lon) * D;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * D) * Math.cos(b.lat * D) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
};
/* the key out of anything that might be shown or logged (an upstream URL in an error, say) */
export const redact = (s) => String(s ?? '').replace(/([?&](?:key|apiKey)=)[^&\s"']*/gi, '$1***');

/** the visitor's address: Caddy in front sets X-Forwarded-For (it drops one sent by the visitor) */
function clientIp(req) {
  const fwd = String(req.get?.('cf-connecting-ip') || req.get?.('x-forwarded-for') || '').split(',')[0].trim();
  return fwd || req.ip || req.socket?.remoteAddress || 'unknown';
}

/* a small cache with an age limit and a size limit (oldest out first) */
function ttlCache(max) {
  const m = new Map();
  return {
    get(k, now) { const e = m.get(k); if (!e) return undefined; if (now > e.until) { m.delete(k); return undefined; } return e.v; },
    set(k, v, ttl, now) { m.delete(k); m.set(k, { v, until: now + ttl }); while (m.size > max) m.delete(m.keys().next().value); },
    get size() { return m.size; },
    clear() { m.clear(); },
  };
}

/* a visitor's requests in a sliding window */
function rateLimiter(rules) {
  const hits = new Map();             // `${name}|${ip}` -> times
  return (name, ip, now) => {
    const { per10min, perDay } = rules[name];
    const k = `${name}|${ip}`;
    const a = (hits.get(k) || []).filter((t) => now - t < 86400e3);
    const recent = a.filter((t) => now - t < 600e3).length;
    if (recent >= per10min || a.length >= perDay) { hits.set(k, a); return false; }
    a.push(now);
    hits.set(k, a);
    if (hits.size > 20000) hits.clear();
    return true;
  };
}

/* today's allowance of each TomTom API (UTC days), kept on disk so a restart does not hand out a second one */
function dailyBudget(file, limits, now) {
  let state = { day: '', used: {} };
  try { state = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first run */ }
  let timer = null;
  const save = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      fs.promises.writeFile(file, JSON.stringify(state)).catch(() => {});
    }, 2000);
    timer.unref?.();
  };
  const roll = () => {
    const day = new Date(now()).toISOString().slice(0, 10);
    if (state.day !== day) state = { day, used: {} };
  };
  return {
    left(api) { roll(); return Math.max(0, limits[api] - (state.used[api] || 0)); },
    take(api) {
      roll();
      if ((state.used[api] || 0) >= limits[api]) return false;
      state.used[api] = (state.used[api] || 0) + 1;
      save();
      return true;
    },
    snapshot() { roll(); return Object.fromEntries(Object.keys(limits).map((a) => [a, { used: state.used[a] || 0, limit: limits[a] }])); },
    flush() { clearTimeout(timer); timer = null; try { fs.writeFileSync(file, JSON.stringify(state)); } catch { /* not writable */ } },
  };
}

/* ── TomTom requests, exactly as their documentation gives them ─────────── */

/** Calculate Route (Routing API, TomTom Maps, version 1): car, fastest, live traffic, en-GB text instructions,
    the full line, the traffic sections, and the travel time with and without traffic.
    12 Dec 2026 (the user: "make it so the person can choose between 3 routes"): up to two alternatives in the
    same request (maxAlternatives=2, still one call against the allowance), and the lane guidance and motorway
    sections for the junction view and the motorway camera (sectionType given once per kind, as TomTom takes a
    list). `extras: false` asks for exactly the 10 Dec request (traffic sections only), the fallback if TomTom
    ever refuses the extra section types. */
export const ROUTE_ALTERNATIVES = 2;
export function routeUrl(key, from, to, heading = null, { extras = true, alternatives = ROUTE_ALTERNATIVES } = {}) {
  const q = new URLSearchParams({
    key,
    traffic: 'true',
    travelMode: 'car',
    routeType: 'fastest',
    departAt: 'now',
    routeRepresentation: 'polyline',
    instructionsType: 'text',
    language: 'en-GB',
    computeTravelTimeFor: 'all',
    sectionType: 'traffic',
    maxAlternatives: String(alternatives),
  });
  if (extras) { q.append('sectionType', 'lanes'); q.append('sectionType', 'motorway'); }
  if (Number.isInteger(heading)) q.set('vehicleHeading', String(heading));
  const f = (p) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;
  return `${TOMTOM}/routing/1/calculateRoute/${f(from)}:${f(to)}/json?${q}`;
}

/** Traffic Flow raster tile (Traffic API, TomTom Maps, version 4): relative0 (light maps) or relative0-dark. */
export function flowTileUrl(key, z, x, y, dark = false) {
  const q = new URLSearchParams({ key, tileSize: '256' });
  return `${TOMTOM}/traffic/map/4/tile/flow/${dark ? 'relative0-dark' : 'relative0'}/${z}/${x}/${y}.png?${q}`;
}

/* only what the page uses of each incident */
export const INCIDENT_FIELDS = '{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description,code,iconCategory},startTime,endTime,from,to,length,delay,roadNumbers}}}';
/** Incident Details (Traffic API, TomTom Maps, version 5) in a box (minLon,minLat,maxLon,maxLat), happening now. */
export function incidentsUrl(key, box) {
  const q = new URLSearchParams({
    key,
    bbox: box.map((v) => v.toFixed(4)).join(','),
    fields: INCIDENT_FIELDS,
    language: 'en-GB',
    timeValidityFilter: 'present',
  });
  return `${TOMTOM}/traffic/services/5/incidentDetails?${q}`;
}

/* ── TomTom's answers, made small for a phone ──────────────────────────── */

const r5 = (v) => Math.round(v * 1e5) / 1e5;
const CATEGORY = { JAM: 'queue', ROAD_WORK: 'roadworks', ROAD_CLOSURE: 'closure', OTHER: 'other' };

const LANE_DIRS = new Set(['STRAIGHT', 'SLIGHT_RIGHT', 'RIGHT', 'SHARP_RIGHT', 'RIGHT_U_TURN', 'SLIGHT_LEFT', 'LEFT', 'SHARP_LEFT', 'LEFT_U_TURN']);

/** One route of a Calculate Route answer -> what the page needs (or null when it has no line). The repeated
    points TomTom sometimes sends are dropped, and every index into the line (instructions, sections) is moved
    to match, so a section still starts and ends where TomTom put it. */
export function compactOneRoute(r) {
  if (!r) return null;
  const points = [];
  const at = [];                                    // TomTom's point index -> ours
  for (const leg of r.legs || []) {
    for (const p of leg.points || []) {
      const q = [r5(p.latitude), r5(p.longitude)];
      const last = points[points.length - 1];
      if (!last || last[0] !== q[0] || last[1] !== q[1]) points.push(q);
      at.push(points.length - 1);
    }
  }
  if (points.length < 2) return null;
  const ix = (i) => (Number.isInteger(i) && i >= 0 ? at[Math.min(i, at.length - 1)] : null);
  const s = r.summary || {};
  const sections = r.sections || [];
  const traffic = sections.filter((x) => x.sectionType === 'TRAFFIC').map((x) => ({
    from: ix(x.startPointIndex),
    to: ix(x.endPointIndex),
    kind: CATEGORY[x.simpleCategory] || 'other',
    delayS: Math.max(0, Math.round(x.delayInSeconds || 0)),
    magnitude: Number.isInteger(x.magnitudeOfDelay) ? x.magnitudeOfDelay : 0,
    speedKmh: Number.isFinite(x.effectiveSpeedInKmh) ? x.effectiveSpeedInKmh : null,
  })).filter((x) => x.from != null && x.to != null);
  /* lane guidance: each lane's arrows, and the ones to be in (follow) */
  const lanes = sections.filter((x) => x.sectionType === 'LANES' && Array.isArray(x.lanes) && x.lanes.length).map((x) => ({
    from: ix(x.startPointIndex),
    to: ix(x.endPointIndex),
    lanes: x.lanes.slice(0, 12).map((l) => ({
      dirs: (Array.isArray(l?.directions) ? l.directions : []).filter((d) => LANE_DIRS.has(d)),
      follow: LANE_DIRS.has(l?.follow) ? l.follow : null,
    })),
  })).filter((x) => x.from != null && x.to != null);
  const motorway = sections.filter((x) => x.sectionType === 'MOTORWAY').map((x) => ({ from: ix(x.startPointIndex), to: ix(x.endPointIndex) }))
    .filter((x) => x.from != null && x.to != null);
  const instructions = (r.guidance?.instructions || []).map((x) => ({
    offsetM: Math.round(x.routeOffsetInMeters || 0),
    timeS: Math.round(x.travelTimeInSeconds || 0),
    at: x.point ? [r5(x.point.latitude), r5(x.point.longitude)] : null,
    index: ix(x.pointIndex),
    type: x.instructionType || null,
    maneuver: x.maneuver || null,
    message: String(x.message || '').replace(/<[^>]+>/g, '').trim(),
    street: x.street || null,
    roads: Array.isArray(x.roadNumbers) ? x.roadNumbers.slice(0, 3) : [],
    exit: x.exitNumber || null,
    roundaboutExit: x.roundaboutExitNumber || null,
    signpost: x.signpostText || null,
    side: x.drivingSide || null,
    junction: x.junctionType || null,
    angle: Number.isFinite(x.turnAngleInDecimalDegrees) ? x.turnAngleInDecimalDegrees : null,
  }));
  return {
    points,
    lengthM: Math.round(s.lengthInMeters || 0),
    timeS: Math.round(s.travelTimeInSeconds || 0),
    delayS: Math.round(s.trafficDelayInSeconds || 0),
    noTrafficS: Number.isFinite(s.noTrafficTravelTimeInSeconds) ? Math.round(s.noTrafficTravelTimeInSeconds) : null,
    departure: s.departureTime || null,
    arrival: s.arrivalTime || null,
    traffic,
    lanes,
    motorway,
    instructions,
  };
}

/** One Calculate Route answer -> its first route, as the page needs it (or null). */
export const compactRoute = (j, i = 0) => compactOneRoute(j?.routes?.[i]);

/** One Calculate Route answer -> all its routes (the fastest first, then up to two alternatives), each compact;
    an alternative TomTom sends with no line is left out. */
export function compactRoutes(j) {
  return (Array.isArray(j?.routes) ? j.routes : []).slice(0, 1 + ROUTE_ALTERNATIVES).map(compactOneRoute).filter(Boolean);
}

const ICON = { 0: 'Unknown', 1: 'Accident', 2: 'Fog', 3: 'Dangerous conditions', 4: 'Rain', 5: 'Ice', 6: 'Queue', 7: 'Lane closed', 8: 'Road closed', 9: 'Roadworks', 10: 'Wind', 11: 'Flooding', 14: 'Broken-down vehicle' };
/** One Incident Details answer -> a short list, each with a point to draw it at. */
export function compactIncidents(j) {
  return (j?.incidents || []).map((f) => {
    const p = f.properties || {};
    const g = f.geometry || {};
    const line = g.type === 'LineString' ? g.coordinates : g.type === 'Point' ? [g.coordinates] : [];
    if (!line.length) return null;
    const mid = line[Math.floor(line.length / 2)];
    return {
      id: String(p.id || ''),
      icon: Number.isInteger(p.iconCategory) ? p.iconCategory : 0,
      kind: ICON[p.iconCategory] || 'Incident',
      magnitude: Number.isInteger(p.magnitudeOfDelay) ? p.magnitudeOfDelay : 0,
      text: (p.events || []).map((e) => e.description).filter(Boolean).join(', ') || ICON[p.iconCategory] || 'Incident',
      from: p.from || null,
      to: p.to || null,
      roads: Array.isArray(p.roadNumbers) ? p.roadNumbers.slice(0, 3) : [],
      delayS: Number.isFinite(p.delay) ? Math.round(p.delay) : null,
      lengthM: Number.isFinite(p.length) ? Math.round(p.length) : null,
      at: [r5(mid[1]), r5(mid[0])],
      line: line.length > 1 ? line.filter((_, i) => i % Math.ceil(line.length / 60) === 0 || i === line.length - 1).map(([lo, la]) => [r5(la), r5(lo)]) : null,
    };
  }).filter(Boolean).slice(0, 150);
}

/* web-mercator tile numbers covering the area at a zoom */
function tileRange(z) {
  const n = 2 ** z;
  const tx = (lon) => Math.floor(((lon + 180) / 360) * n);
  const ty = (lat) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n); };
  return { x0: tx(AREA.lonMin), x1: tx(AREA.lonMax), y0: ty(AREA.latMax), y1: ty(AREA.latMin) };
}

/** A box asked for, snapped outward to a 0.1° grid (so neighbours share one answer) and kept under TomTom's
    10,000 km² (about 9,000 here, to be safe); null if not a box in the area. */
export function snapBox(s) {
  const v = String(s ?? '').split(',').map(Number);
  if (v.length !== 4 || v.some((x) => !Number.isFinite(x))) return null;
  let [w, so, e, n] = v;
  if (w >= e || so >= n) return null;
  w = Math.max(AREA.lonMin, Math.floor(w * 10) / 10); e = Math.min(AREA.lonMax, Math.ceil(e * 10) / 10);
  so = Math.max(AREA.latMin, Math.floor(so * 10) / 10); n = Math.min(AREA.latMax, Math.ceil(n * 10) / 10);
  if (w >= e || so >= n) return null;
  const area = (b) => (b[3] - b[1]) * 111.2 * (b[2] - b[0]) * 111.2 * Math.cos((((b[1] + b[3]) / 2) * Math.PI) / 180);
  let box = [w, so, e, n].map((x) => Math.round(x * 10) / 10);
  /* too big: the same middle, shrunk evenly */
  if (area(box) > 9000) {
    const k = Math.sqrt(9000 / area(box)) * 0.98;
    const cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2, hw = ((box[2] - box[0]) * k) / 2, hh = ((box[3] - box[1]) * k) / 2;
    box = [cx - hw, cy - hh, cx + hw, cy + hh].map((x) => Math.round(x * 1e4) / 1e4);
  }
  return box;
}

/* ── the routes ─────────────────────────────────────────────────────────── */

/* TomTom's 400s that are answers about the places (no road there, no way through), not about the request */
const ROUTE_ANSWERS = new Set(['MAP_MATCHING_FAILURE', 'NO_ROUTE_FOUND', 'CANNOT_RESTORE_BASEROUTE', 'BAD_INPUT_ROUTE_TOO_LONG']);

const intEnv = (env, k, d) => { const v = Number(env[k]); return Number.isFinite(v) && v >= 0 ? Math.floor(v) : d; };

/** The Storm chase routes on an Express router. Options (tests): env, fetchImpl, now, budgetFile. */
export function createStormChase({ env = process.env, fetchImpl = (...a) => fetch(...a), now = Date.now, budgetFile } = {}) {
  const keyOf = () => String(env.TOMTOM_KEY || '').trim();
  const budget = dailyBudget(
    budgetFile || env.CHASE_BUDGET_FILE || path.join(os.tmpdir(), 'mwuk-chase-budget.json'),
    { route: intEnv(env, 'TOMTOM_ROUTE_DAY', 600), tile: intEnv(env, 'TOMTOM_TILE_DAY', 6000), incident: intEnv(env, 'TOMTOM_INCIDENT_DAY', 75) },
    now,
  );
  const allowed = rateLimiter({
    route: { per10min: 20, perDay: 200 },
    tile: { per10min: 900, perDay: 8000 },
    incident: { per10min: 6, perDay: 40 },
  });
  const routes = ttlCache(400), tiles = ttlCache(3000), incidents = ttlCache(300);
  const inflight = new Map();
  let warned = 0;
  let extrasRefused = false;          // TomTom once refused the lane / motorway sections: asked without them since
  /* one call to TomTom at a time for the same thing; anything that goes wrong is told without the key */
  const once = (k, job) => {
    if (!inflight.has(k)) inflight.set(k, job().finally(() => inflight.delete(k)));
    return inflight.get(k);
  };
  const call = async (url, accept) => {
    const r = await fetchImpl(url, { headers: { accept }, signal: AbortSignal.timeout(12000) });
    return r;
  };
  const note = (what, e) => {
    if (now() - warned < 60e3) return;
    warned = now();
    console.warn(`[chase] ${what}: ${redact(e?.message || e)}`);
  };

  const router = express.Router();
  const off = (res) => res.status(503).set('Cache-Control', 'no-store').json({ navigation: false, error: 'off', message: "Navigation isn't switched on yet" });
  const busy = (res, msg = 'Too many requests just now. Try again in a few minutes.') => res.status(429).set('Cache-Control', 'no-store').json({ error: 'busy', message: msg });
  const spent = (res, what) => res.status(503).set('Cache-Control', 'no-store').json({ error: 'allowance', message: `Today's ${what} allowance is used up. It comes back at midnight (UTC).` });

  router.get('/status', (req, res) => {
    const on = !!keyOf();
    res.set('Cache-Control', 'no-store').json({
      navigation: on,
      traffic: on && budget.left('tile') > 0,
      incidents: on && budget.left('incident') > 0,
      routesLeft: on ? budget.left('route') : 0,
      attribution: on ? ATTRIBUTION : null,
    });
  });

  router.get('/route', async (req, res) => {
    const key = keyOf();
    if (!key) return off(res);
    const from = parsePoint(req.query.from), to = parsePoint(req.query.to);
    if (!from || !to) return res.status(400).json({ error: 'bad', message: 'Give from and to as lat,lon in the UK or Ireland.' });
    if (kmApart(from, to) < 0.05) return res.status(400).json({ error: 'here', message: "You're already there." });
    if (kmApart(from, to) > 1200) return res.status(400).json({ error: 'far', message: 'That is too far for one route.' });
    let heading = null;
    if (req.query.heading != null && req.query.heading !== '') {
      const h = Number(req.query.heading);
      if (!Number.isFinite(h) || h < 0 || h >= 360) return res.status(400).json({ error: 'bad', message: 'heading is 0 to 359' });
      heading = Math.round(h) % 360;
    }
    /* the same trip asked again within 45 s (a double tap, two tabs): the same answer, no new call */
    const ck = `${from.lat.toFixed(4)},${from.lon.toFixed(4)}|${to.lat.toFixed(4)},${to.lon.toFixed(4)}|${heading == null ? '-' : Math.round(heading / 30)}`;
    const hit = routes.get(ck, now());
    if (hit) return res.set('Cache-Control', 'no-store').json(hit);
    if (!allowed('route', clientIp(req), now())) return busy(res, 'Too many routes asked for just now. Try again in a few minutes.');
    try {
      const out = await once(`r|${ck}`, async () => {
        if (!budget.take('route')) return { spent: true };
        let r = await call(routeUrl(key, from, to, heading, { extras: !extrasRefused }), 'application/json');
        let j = await r.json().catch(() => null);
        /* TomTom refusing the request itself (400, not a place it cannot route): asked once more exactly as on
           10 Dec (traffic sections only), and the extras left off from then on, so directions never stop
           working for the sake of the lane arrows */
        if (r.status === 400 && !extrasRefused && !ROUTE_ANSWERS.has(j?.detailedError?.code || j?.error?.code || '') && budget.take('route')) {
          extrasRefused = true;
          note('route', 'TomTom refused the lane and motorway sections; asking without them from now on');
          r = await call(routeUrl(key, from, to, heading, { extras: false }), 'application/json');
          j = await r.json().catch(() => null);
        }
        if (!r.ok) {
          const code = j?.detailedError?.code || j?.error?.code || '';
          return { status: r.status, code };
        }
        const all = compactRoutes(j);
        if (!all.length) return { status: 404, code: 'NO_ROUTE_FOUND' };
        /* `route` (the fastest) stays for pages loaded before the alternatives came in */
        const body = { route: all[0], routes: all, fetchedAt: new Date(now()).toISOString(), attribution: ATTRIBUTION };
        routes.set(ck, body, 45e3, now());
        return { body };
      });
      if (out.spent) return spent(res, 'directions');
      if (out.body) return res.set('Cache-Control', 'no-store').json(out.body);
      if (out.code === 'MAP_MATCHING_FAILURE') return res.status(422).json({ error: 'road', message: 'There is no road near that place. Pick a point on a road.' });
      if (out.code === 'NO_ROUTE_FOUND' || out.status === 404) return res.status(404).json({ error: 'none', message: 'No route could be found there.' });
      if (out.status === 403) { note('route', `TomTom refused the key (${out.status})`); return off(res); }
      if (out.status === 429) return busy(res, 'Directions are busy just now. Try again in a minute.');
      note('route', `TomTom answered ${out.status} ${out.code}`);
      return res.status(502).json({ error: 'upstream', message: 'Directions are not available just now.' });
    } catch (e) {
      note('route', e);
      return res.status(502).json({ error: 'upstream', message: 'Directions are not available just now.' });
    }
  });

  /* empty tile: a 1x1 transparent PNG (shown when the allowance is spent or TomTom fails, so the map stays clean) */
  const EMPTY = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
  router.get('/traffic/:z/:x/:y.png', async (req, res) => {
    const key = keyOf();
    if (!key) return off(res);
    const z = Number(req.params.z), x = Number(req.params.x), y = Number(req.params.y);
    if (![z, x, y].every(Number.isInteger) || z < 5 || z > 18) return res.status(400).end();
    const t = tileRange(z);
    if (x < t.x0 || x > t.x1 || y < t.y0 || y > t.y1) return res.status(204).end();
    const dark = req.query.dark === '1';
    const ck = `${dark ? 'd' : 'l'}/${z}/${x}/${y}`;
    const send = (buf, age) => res.set({ 'Content-Type': 'image/png', 'Cache-Control': `public, max-age=${age}` }).send(buf);
    const hit = tiles.get(ck, now());
    if (hit) return send(hit, 60);
    if (!allowed('tile', clientIp(req), now())) return send(EMPTY, 30);
    try {
      const buf = await once(`t|${ck}`, async () => {
        if (!budget.take('tile')) return null;
        const r = await call(flowTileUrl(key, z, x, y, dark), 'image/png');
        if (!r.ok) { note('traffic tile', `TomTom answered ${r.status}`); return null; }
        const b = Buffer.from(await r.arrayBuffer());
        tiles.set(ck, b, 120e3, now());
        return b;
      });
      return buf ? send(buf, 60) : send(EMPTY, 30);
    } catch (e) {
      note('traffic tile', e);
      return send(EMPTY, 15);
    }
  });

  router.get('/incidents', async (req, res) => {
    const key = keyOf();
    if (!key) return off(res);
    const box = snapBox(req.query.bbox);
    if (!box) return res.status(400).json({ error: 'bad', message: 'Give bbox as minLon,minLat,maxLon,maxLat in the UK or Ireland.' });
    const ck = box.join(',');
    const hit = incidents.get(ck, now());
    if (hit) return res.set('Cache-Control', 'public, max-age=60').json(hit);
    /* incidents are a nice extra (the route's own traffic sections already show queues and closures): when the
       visitor or the day has had its share, an empty list that says so */
    const none = (why) => res.set('Cache-Control', 'no-store').json({ incidents: [], limited: why, attribution: ATTRIBUTION });
    if (!allowed('incident', clientIp(req), now())) return none('visitor');
    try {
      const out = await once(`i|${ck}`, async () => {
        if (!budget.take('incident')) return { limited: 'day' };
        const r = await call(incidentsUrl(key, box), 'application/json');
        if (!r.ok) { note('incidents', `TomTom answered ${r.status}`); return { limited: 'upstream' }; }
        const body = { incidents: compactIncidents(await r.json()), box, fetchedAt: new Date(now()).toISOString(), attribution: ATTRIBUTION };
        incidents.set(ck, body, 300e3, now());
        return { body };
      });
      return out.body ? res.set('Cache-Control', 'public, max-age=60').json(out.body) : none(out.limited);
    } catch (e) {
      note('incidents', e);
      return none('upstream');
    }
  });

  return { router, budget, caches: { routes, tiles, incidents } };
}

/** Mounted from server/index.js. */
export function mountStormChase(app, opts = {}) {
  const chase = createStormChase(opts);
  app.use('/api/chase', chase.router);
  process.once('exit', () => chase.budget.flush());
  return chase;
}
