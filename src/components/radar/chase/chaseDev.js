/* ════════════════════════════════════════════════════════════════════════════
   Storm chase, for the development preview only (12 Dec 2026). Everything here is called only behind
   import.meta.env.DEV in StormChase.jsx, so none of it is in the site's build and no visitor can turn it on.

   ?chaseSim=drive | detour     drive the chosen route with no GPS (the preview cannot share a location):
     &chaseFrom=lat,lon         where you start (default Dunstable)
     &chaseTo=lat,lon           a destination picked at once
     &chaseSpeedup=4            the drive this many times faster than real (the speeds shown stay real)
     &chaseAt=km                start this far along the route
   ?chaseMock=3                 up to three routes even before the server sends alternatives: the real route
                                from the server, and two more made of two real routes each through a point to
                                either side of the straight line (so they follow real roads), with a queue
                                added on the fastest and lane arrows at its exits if it has none of its own.
                                Five route requests the first time a trip is asked for, then kept for the visit.
   window.__chase in the console: state(), spoken(), jump(km), setFix(lat, lon), speedup(n).
   ════════════════════════════════════════════════════════════════════════════ */
import { bearing, destination, metres, pointAt, snap, timeAt } from '@/lib/chaseNav';

const ARRIVE = /^ARRIVE|^WAYPOINT/;

/* two compact routes end to end (b starting where a ends), every index into b moved on */
function stitch(a, b) {
  const n = a.points.length;
  const skip = metres(a.points[n - 1], b.points[0]) < 5 ? 1 : 0;
  const off = (i) => (Number.isInteger(i) ? i + n - skip : i);
  const shiftAll = (list) => (list || []).map((s) => ({ ...s, from: off(s.from), to: off(s.to) }));
  return {
    points: a.points.concat(b.points.slice(skip)),
    lengthM: a.lengthM + b.lengthM,
    timeS: a.timeS + b.timeS,
    delayS: (a.delayS || 0) + (b.delayS || 0),
    noTrafficS: (a.noTrafficS || 0) + (b.noTrafficS || 0),
    traffic: [...(a.traffic || []), ...shiftAll(b.traffic)],
    lanes: [...(a.lanes || []), ...shiftAll(b.lanes)],
    motorway: [...(a.motorway || []), ...shiftAll(b.motorway)],
    instructions: [
      ...a.instructions.filter((x) => !ARRIVE.test(x.maneuver || '') && x.type !== 'LOCATION_ARRIVAL'),
      ...b.instructions.filter((x) => x.maneuver !== 'DEPART' && x.type !== 'LOCATION_DEPARTURE')
        .map((x) => ({ ...x, index: off(x.index), offsetM: x.offsetM + a.lengthM, timeS: x.timeS + a.timeS })),
    ],
  };
}

/* distances along a compact route's points */
const cumOf = (pts) => { const c = [0]; for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + metres(pts[i - 1], pts[i])); return c; };
const indexAt = (cum, m) => { let i = 0; while (i < cum.length - 1 && cum[i] < m) i++; return i; };

/* things the preview should show even when the day's roads are quiet: a queue, lane arrows, motorway stretches */
function dressUp(r) {
  const cum = cumOf(r.points), total = cum[cum.length - 1];
  const out = { ...r };
  /* a queue to see the traffic view by, when the route has none of its own past the first 30% */
  const late = indexAt(cum, total * 0.3);
  if (!(r.traffic || []).some((t) => t.delayS >= 120 && t.to > late)) {
    const a = indexAt(cum, total * 0.45), b = indexAt(cum, total * 0.45 + 2200);
    if (b > a) {
      out.traffic = [...(r.traffic || []), { from: a, to: b, kind: 'queue', delayS: 420, magnitude: 3, speedKmh: 14, mock: true }];
      out.delayS = (r.delayS || 0) + 420; out.timeS = r.timeS + 420;      // the totals agree with it
    }
  }
  if (!(r.lanes || []).length) {
    out.lanes = [];
    for (const x of r.instructions) {
      if (!Number.isInteger(x.index) || x.index < 3) continue;
      const from = Math.max(0, x.index - 3);
      if (/TAKE_EXIT|MOTORWAY_EXIT_LEFT/.test(x.maneuver || '')) {
        out.lanes.push({ from, to: x.index, lanes: [{ dirs: ['SLIGHT_LEFT'], follow: 'SLIGHT_LEFT' }, { dirs: ['STRAIGHT', 'SLIGHT_LEFT'], follow: 'SLIGHT_LEFT' }, { dirs: ['STRAIGHT'], follow: null }, { dirs: ['STRAIGHT'], follow: null }] });
      } else if (x.maneuver === 'KEEP_RIGHT') {
        out.lanes.push({ from, to: x.index, lanes: [{ dirs: ['SLIGHT_LEFT'], follow: null }, { dirs: ['STRAIGHT'], follow: 'STRAIGHT' }, { dirs: ['STRAIGHT', 'SLIGHT_RIGHT'], follow: 'STRAIGHT' }] });
      } else if (x.maneuver === 'TURN_RIGHT' || x.maneuver === 'TURN_LEFT') {
        const right = x.maneuver === 'TURN_RIGHT';
        out.lanes.push({ from, to: x.index, lanes: [{ dirs: ['LEFT', 'STRAIGHT'], follow: right ? null : 'LEFT' }, { dirs: ['RIGHT'], follow: right ? 'RIGHT' : null }] });
      }
    }
  }
  if (!(r.motorway || []).length) {
    out.motorway = [];
    let open = null;
    for (const x of r.instructions) {
      const m = (x.roads || []).some((n) => /^M\d|\(M\)/.test(n));
      if (m && open == null && Number.isInteger(x.index)) open = x.index;
      else if (!m && open != null && Number.isInteger(x.index)) { out.motorway.push({ from: open, to: x.index }); open = null; }
    }
  }
  return out;
}

const mocks = new Map();
/** The server's answer with up to three routes (see the top). get(from, to) -> the /api/chase/route body. */
export async function mockRoutes(from, to, get) {
  const key = `${to.lat.toFixed(3)},${to.lon.toFixed(3)}`;
  const hit = mocks.get(key);
  /* kept for the visit; a re-route from far off the first one asks again */
  if (hit && metres([from.lat, from.lon], hit.from) < 3000) return hit.body;
  const main = await get(from, to);
  if (!main?.route) return main;
  const list = [...(main.routes || [main.route])];
  const a = [from.lat, from.lon], b = [to.lat, to.lon];
  const d = metres(a, b), brg = bearing(a, b);
  const mid = destination(a, brg, d / 2);
  for (const side of [90, 270]) {
    if (list.length >= 3) break;
    const x = destination(mid, (brg + side) % 360, Math.max(4000, d * 0.16));
    const p = { lat: x[0], lon: x[1] };
    const one = await get(from, p), two = one?.route ? await get(p, to) : null;
    if (one?.route && two?.route) list.push(stitch(one.route, two.route));
  }
  const routes = [dressUp(list[0]), ...list.slice(1).sort((x, y) => x.timeS - y.timeS).map((r) => ({ ...r, lanes: r.lanes || [], motorway: r.motorway || [] }))].slice(0, 3);
  const body = { ...main, route: routes[0], routes, mock: true };
  mocks.set(key, { from: a, body });
  return body;
}

/** The development drive. feed(fix) gives a position; tracker() the route being followed; started() whether the
    drive has begun. Returns a stop function. */
export function startSim({ mode, feed, tracker, started }) {
  const qs = new URLSearchParams(window.location.search);
  const from = (qs.get('chaseFrom') || '51.8859,-0.5209').split(',').map(Number);
  let speedup = Math.max(0.25, Number(qs.get('chaseSpeedup')) || 1);
  const startKm = Number(qs.get('chaseAt')) || 0;
  let pos = [from[0], from[1]], along = 0, ticks = 0, detour = 0, routeSeen = null, heading = 0, jumped = false;
  const fix = (p, sp, hd) => feed({ lat: p[0], lon: p[1], accuracy: 8, speed: sp, heading: hd, t: Date.now() });
  fix(pos, 0, null);
  /* the route's own speed where you are (TomTom's times between its instructions, traffic included) */
  const speedAt = (pr, d) => {
    const dt = timeAt(pr, Math.min(pr.total, d + 400)) - timeAt(pr, d);
    return Math.max(3, Math.min(36, dt > 0 ? Math.min(pr.total - d, 400) / dt : 13));
  };
  const timer = setInterval(() => {
    const tr = tracker();
    if (!started() || !tr) { fix(pos, 0, null); return; }
    if (tr.route !== routeSeen) {
      routeSeen = tr.route;
      along = Math.max(0, snap(tr.route, pos, 0)?.along || 0);
      if (!jumped && startKm > 0) { along = Math.min(tr.route.total - 50, startKm * 1000); jumped = true; }
    }
    ticks++;
    if (mode === 'detour' && ticks >= 30 && detour < 14) {
      /* a wrong turn: off at a right angle for 14 s */
      detour++;
      heading = (heading + (detour === 1 ? 90 : 0)) % 360;
      pos = destination(pos, heading, 12 * speedup);
      fix(pos, 12, heading);
      return;
    }
    const sp = speedAt(tr.route, along);
    along = Math.min(tr.route.total, along + sp * speedup);
    const p = pointAt(tr.route, along);
    heading = metres(pos, p) > 1 ? bearing(pos, p) : heading;
    pos = p;
    fix(pos, sp, heading);
  }, 1000);
  window.__chase = {
    spoken: () => window.__chaseSpoken || [],
    state: () => ({ pos, along, speedup, started: started(), route: tracker()?.route && { km: tracker().route.total / 1000 } }),
    setFix: (lat, lon) => { pos = [lat, lon]; fix(pos, 0, null); },
    jump: (km) => { const tr = tracker(); if (tr) { along = Math.max(0, Math.min(tr.route.total - 20, km * 1000)); pos = pointAt(tr.route, along); } },
    speedup: (n) => { speedup = Math.max(0.25, Number(n) || 1); },
  };
  return () => { clearInterval(timer); delete window.__chase; };
}
