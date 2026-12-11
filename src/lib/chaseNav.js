/* ════════════════════════════════════════════════════════════════════════════
   Storm chase navigation (10 Dec 2026): where you are on a TomTom route, the next turn and when to say it, the
   time left, the traffic ahead, and whether you have left the route. Plain functions with no page or map in
   them, so they are tested on their own (node). Points are [lat, lon]; distances metres; times seconds.

   A route is server/stormChase.js compactRoute(): { points, lengthM, timeS, delayS, traffic[], instructions[] }.
   ════════════════════════════════════════════════════════════════════════════ */
const R = 6371008.8;
const D = Math.PI / 180;

/** metres between two [lat, lon] */
export function metres(a, b) {
  const dLat = (b[0] - a[0]) * D, dLon = (b[1] - a[1]) * D;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * D) * Math.cos(b[0] * D) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
/** the compass bearing from a to b, 0-360 (0 north, 90 east) */
export function bearing(a, b) {
  const y = Math.sin((b[1] - a[1]) * D) * Math.cos(b[0] * D);
  const x = Math.cos(a[0] * D) * Math.sin(b[0] * D) - Math.sin(a[0] * D) * Math.cos(b[0] * D) * Math.cos((b[1] - a[1]) * D);
  return (Math.atan2(y, x) / D + 360) % 360;
}
/** the point `m` metres from p on a bearing */
export function destination(p, deg, m) {
  const d = m / R, t = deg * D, la = p[0] * D, lo = p[1] * D;
  const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(t));
  const lo2 = lo + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
  return [la2 / D, ((lo2 / D + 540) % 360) - 180];
}
const WORDS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
/** 'north-west' for 315 */
export const compass = (deg) => WORDS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
export const SHORT = { north: 'N', 'north-east': 'NE', east: 'E', 'south-east': 'SE', south: 'S', 'south-west': 'SW', west: 'W', 'north-west': 'NW' };

/* ── words and numbers ─────────────────────────────────────────────────── */

/** a distance to read: "350 m", "1.2 km", "14 km" */
export function distText(m) {
  if (!Number.isFinite(m)) return '';
  if (m < 1000) return `${m < 200 ? Math.max(10, Math.round(m / 10) * 10) : Math.round(m / 50) * 50} m`;
  if (m < 9950) return `${(Math.round(m / 100) / 10).toFixed(1)} km`;
  return `${Math.round(m / 1000)} km`;
}
/** a distance to say: "400 metres", "1.5 kilometres", "2 kilometres" */
export function distSpoken(m) {
  if (m < 1000) return `${m < 200 ? Math.max(10, Math.round(m / 10) * 10) : Math.round(m / 50) * 50} metres`;
  const k = m < 9950 ? Math.round(m / 100) / 10 : Math.round(m / 1000);
  return `${k} ${k === 1 ? 'kilometre' : 'kilometres'}`;
}
/** "8 min", "1 h 05 min" */
export function durText(s) {
  const m = Math.max(0, Math.round(s / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}
/** "8 minutes", "1 hour 5 minutes" */
export function durSpoken(s) {
  const m = Math.max(1, Math.round(s / 60));
  const h = Math.floor(m / 60), r = m % 60;
  const mins = (n) => `${n} ${n === 1 ? 'minute' : 'minutes'}`;
  return h ? `${h} ${h === 1 ? 'hour' : 'hours'}${r ? ` ${mins(r)}` : ''}` : mins(m);
}
/** metres a second -> mph, to the nearest 5 (never shown as more precise than the radar can tell) */
export const mph5 = (ms) => Math.max(5, Math.round((ms * 2.236936) / 5) * 5);

/* ── a route made ready to follow ──────────────────────────────────────── */

/** The route with its running distance (cum), the time at each instruction, and its length as drawn. */
export function prepareRoute(route) {
  const pts = route.points;
  const cum = new Float64Array(pts.length);
  for (let i = 1; i < pts.length; i++) cum[i] = cum[i - 1] + metres(pts[i - 1], pts[i]);
  const total = cum[pts.length - 1];
  /* each instruction's place along the line as drawn: its point index when given (TomTom's offsets are along
     its own line, which this is), else its offset */
  const instructions = (route.instructions || []).map((x, k) => ({
    ...x, k, alongM: Number.isInteger(x.index) && x.index < pts.length ? cum[x.index] : Math.min(total, x.offsetM || 0),
  }));
  /* time along the route: TomTom's own times at each instruction, straight between them */
  const tab = [[0, 0]];
  for (const x of instructions) if (x.alongM > tab[tab.length - 1][0] && x.timeS >= tab[tab.length - 1][1]) tab.push([x.alongM, x.timeS]);
  if (tab[tab.length - 1][0] < total) tab.push([total, Math.max(route.timeS || 0, tab[tab.length - 1][1])]);
  return { ...route, cum, total, instructions, timeTab: tab };
}

/** seconds from the start to `along` metres, as TomTom's live-traffic times have it */
export function timeAt(pr, along) {
  const t = pr.timeTab;
  if (along <= 0) return 0;
  for (let i = 1; i < t.length; i++) {
    if (along <= t[i][0]) {
      const f = (along - t[i - 1][0]) / Math.max(1e-6, t[i][0] - t[i - 1][0]);
      return t[i - 1][1] + f * (t[i][1] - t[i - 1][1]);
    }
  }
  return t[t.length - 1][1];
}

/** the point `along` metres down the route */
export function pointAt(pr, along) {
  const { points: p, cum } = pr;
  if (along <= 0) return p[0];
  if (along >= pr.total) return p[p.length - 1];
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= along) lo = mid; else hi = mid; }
  const f = (along - cum[lo]) / Math.max(1e-6, cum[hi] - cum[lo]);
  return [p[lo][0] + (p[hi][0] - p[lo][0]) * f, p[lo][1] + (p[hi][1] - p[lo][1]) * f];
}

/* the nearest point of segment a-b to p, on a flat local map (fine over a few km): fraction and metres off */
function onSegment(p, a, b) {
  const kx = Math.cos(p[0] * D) * R * D, ky = R * D;
  const ax = (a[1] - p[1]) * kx, ay = (a[0] - p[0]) * ky, bx = (b[1] - p[1]) * kx, by = (b[0] - p[0]) * ky;
  const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
  const f = L2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0;
  return { f, off: Math.hypot(ax + dx * f, ay + dy * f) };
}

/** Where p is on the route: { along, off (metres from the line), seg }, looked for near `hint` (the last
    segment) first, and along the whole route when not found there. */
export function snap(pr, p, hint = 0) {
  const pts = pr.points, n = pts.length - 1;
  let best = null;
  const scan = (from, to) => {
    for (let i = Math.max(0, from); i < Math.min(n, to); i++) {
      const s = onSegment(p, pts[i], pts[i + 1]);
      if (!best || s.off < best.off) best = { seg: i, off: s.off, along: pr.cum[i] + s.f * (pr.cum[i + 1] - pr.cum[i]) };
    }
  };
  scan(hint - 3, hint + 400);
  if (!best || best.off > 60) scan(0, n);
  return best;
}

/* ── the turns, and when to say them ───────────────────────────────────── */

const ARRIVE = /^ARRIVE/;
const firstLower = (s) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
/** what to say for a turn: in `m` metres, or now (m null) */
export function turnSpeech(x, m = null) {
  const side = x.maneuver === 'ARRIVE_LEFT' ? ', on the left' : x.maneuver === 'ARRIVE_RIGHT' ? ', on the right' : '';
  if (ARRIVE.test(x.maneuver || '') || x.type === 'LOCATION_ARRIVAL') {
    return m == null ? `You have arrived at your destination${side}.` : `In ${distSpoken(m)}, you will reach your destination${side}.`;
  }
  const msg = (x.message || '').replace(/\s+/g, ' ').trim().replace(/\.$/, '') || 'Continue';
  return m == null ? `${msg}.` : `In ${distSpoken(m)}, ${firstLower(msg)}.`;
}
/** the road a point of the route is on: the road named by the last instruction before it */
export function roadAt(pr, index) {
  let road = null;
  for (const x of pr.instructions) {
    if (Number.isInteger(x.index) && x.index > index) break;
    if (x.roads?.length || x.street) road = x.roads?.[0] || x.street;
  }
  return road;
}

/* when each turn is said: further ahead the faster you go; once each */
function stagesFor(speed) {
  const fast = speed > 20, mid = speed > 12;     // m/s: about 45 and 27 mph
  return [
    ...(fast ? [{ id: 'far', at: 2000 }] : mid ? [{ id: 'far', at: 1000 }] : []),
    { id: 'prep', at: fast ? 800 : 400 },
    { id: 'now', at: Math.max(60, speed * 6) },
  ];
}

/** Following a route: feed it each position; it says where you are and what to say now.
    update({ lat, lon, speed (m/s), accuracy (m), t (ms) }) -> {
      along, off, remainingM, remainingS, next: { x, distM } | null, say: [text], offRoute, arrived, trafficAhead } */
export function createTracker(route, { now = Date.now } = {}) {
  const pr = route.cum ? route : prepareRoute(route);
  let seg = 0, lastAlong = null, offSince = null, offCount = 0, maxAlong = 0, arrived = false;
  const said = new Set();
  const last = pr.instructions[pr.instructions.length - 1];
  const dest = pr.points[pr.points.length - 1];
  return {
    route: pr,
    said,
    update(fix) {
      const p = [fix.lat, fix.lon];
      const s = snap(pr, p, seg);
      seg = s.seg;
      const speed = Number.isFinite(fix.speed) && fix.speed >= 0 ? fix.speed : 0;
      /* off the route: far from the line on three fixes in a row over at least 6 s, or going back along it */
      const limit = Math.max(35, Math.min(90, (fix.accuracy || 20) * 1.5));
      const t = fix.t || now();
      if (s.off > limit) { offCount++; offSince = offSince ?? t; } else { offCount = 0; offSince = null; }
      maxAlong = Math.max(maxAlong, s.along);
      const backwards = maxAlong - s.along > 150 && s.off < limit;
      const offRoute = !arrived && ((offCount >= 3 && t - offSince >= 6000) || backwards);
      const along = s.along;
      lastAlong = along;
      const remainingM = Math.max(0, pr.total - along);
      const remainingS = Math.max(0, timeAt(pr, pr.total) - timeAt(pr, along));
      /* the next instruction ahead (the start's "leave from..." is never the next one) */
      const nextX = pr.instructions.find((x) => x.alongM > along + 3 && x.maneuver !== 'DEPART' && x.type !== 'LOCATION_DEPARTURE') || null;
      const next = nextX ? { x: nextX, distM: nextX.alongM - along } : null;
      const say = [];
      if (!arrived && (metres(p, dest) < 35 || (remainingM < 30 && s.off < limit))) {
        arrived = true;
        if (!said.has(`${last?.k}:now`)) { said.add(`${last?.k}:now`); say.push(turnSpeech(last || { maneuver: 'ARRIVE' })); }
      } else if (next && !offRoute) {
        /* the stage reached last; any earlier one not said is passed over (never two at once) */
        const st = stagesFor(speed).filter((g) => next.distM <= g.at);
        const g = st[st.length - 1];
        if (g && !said.has(`${next.x.k}:${g.id}`)) {
          st.forEach((q) => said.add(`${next.x.k}:${q.id}`));
          say.push(turnSpeech(next.x, g.id === 'now' ? null : next.distM));
        }
      }
      return { along, seg: s.seg, off: s.off, remainingM, remainingS, next, say, offRoute, arrived, trafficAhead: trafficAhead(pr, along) };
    },
    get along() { return lastAlong; },
  };
}

/** The queues, roadworks and closures still ahead on the route, nearest first:
    [{ kind, delayS, magnitude, distM (to its start), lengthM, road, from, to }] */
export function trafficAhead(pr, along) {
  return (pr.traffic || [])
    .filter((t) => Number.isInteger(t.to) && t.to < pr.cum.length && pr.cum[t.to] > along)
    .map((t) => ({ ...t, distM: Math.max(0, pr.cum[t.from] - along), lengthM: pr.cum[t.to] - pr.cum[t.from], road: roadAt(pr, t.from) }))
    .sort((a, b) => a.distM - b.distM);
}

/** what to say of a queue, roadworks or a closure ahead */
export function trafficSpeech(t) {
  const on = t.road ? ` on the ${t.road}` : '';
  if (t.kind === 'closure') return `Road closed ahead${on}.`;
  const what = t.kind === 'roadworks' ? 'Roadworks' : 'Queue';
  return `${what} ahead${on}, ${durSpoken(t.delayS)} delay.`;
}

/** How much of route b's first `km` follows route a (0-1): to tell a new way from the same way re-timed. */
export function sameWay(a, b, km = 15) {
  const pa = a.cum ? a : prepareRoute(a), pb = b.cum ? b : prepareRoute(b);
  let n = 0, on = 0, hint = 0;
  for (let d = 0; d <= Math.min(km * 1000, pb.total); d += 250) {
    const s = snap(pa, pointAt(pb, d), hint);
    hint = s.seg;
    n++;
    if (s.off < 40) on++;
  }
  return n ? on / n : 1;
}

/** Points down the route every `stepM` metres from `along`, each with the seconds until you reach it, as far as
    `maxS` seconds ahead: [{ lat, lon, inS, distM, index }] (for the storm check). */
export function routeAhead(pr, along, { stepM = 1000, maxS = 3600 } = {}) {
  const t0 = timeAt(pr, along);
  const out = [];
  for (let d = along; d <= pr.total + 1; d += stepM) {
    const at = Math.min(d, pr.total);
    const inS = timeAt(pr, at) - t0;
    if (inS > maxS) break;
    const [lat, lon] = pointAt(pr, at);
    out.push({ lat, lon, inS, distM: at - along });
    if (at >= pr.total) break;
  }
  return out;
}
