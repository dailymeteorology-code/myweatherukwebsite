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
/* 12 Dec 2026 (the user: "make the voice more natural as it sounds too AI"): the road's own units, as UK signs
   and sat-navs use them, on the screen and in the voice alike: yards close to, then miles. */

const YD = 1.0936133, MI = 1609.344;
/** a distance to read: "300 yd", "0.4 mi", "1.2 mi", "14 mi" */
export function distText(m) {
  if (!Number.isFinite(m)) return '';
  const yd = m * YD;
  if (yd < 500) return `${yd < 200 ? Math.max(10, Math.round(yd / 10) * 10) : Math.round(yd / 50) * 50} yd`;
  const mi = m / MI;
  if (mi < 9.95) return `${(Math.round(mi * 10) / 10).toFixed(1)} mi`;
  return `${Math.round(mi)} mi`;
}
/** a distance to say, as a UK sat-nav says it: "300 yards", "a quarter of a mile", "half a mile", "a mile",
    "a mile and a half", "12 miles" */
export function distSpoken(m) {
  const yd = m * YD, mi = m / MI;
  if (yd < 400) return `${Math.max(50, Math.round(yd / 50) * 50)} yards`;
  if (mi < 0.375) return 'a quarter of a mile';
  if (mi < 0.625) return 'half a mile';
  if (mi < 0.875) return 'three quarters of a mile';
  if (mi < 1.25) return 'a mile';
  if (mi < 1.75) return 'a mile and a half';
  return `${Math.round(mi)} miles`;
}
/** miles to read, for distances that are only roughly known (a storm): "under 1 mi", "12 mi" */
export const milesText = (m) => (m < MI ? 'under 1 mi' : `${Math.round(m / MI)} mi`);
/** miles to say, roughly: "about a mile", "about 12 miles" */
export const milesSpoken = (m) => { const n = Math.max(1, Math.round(m / MI)); return n === 1 ? 'about a mile' : `about ${n} miles`; };
/** "8 min", "1 h 05 min" */
export function durText(s) {
  const m = Math.max(0, Math.round(s / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}
/** "a minute", "8 minutes", "an hour", "an hour and 5 minutes", "2 hours and 10 minutes" */
export function durSpoken(s) {
  const m = Math.max(1, Math.round(s / 60));
  const h = Math.floor(m / 60), r = m % 60;
  const mins = (n) => (n === 1 ? 'a minute' : `${n} minutes`);
  if (!h) return mins(m);
  return `${h === 1 ? 'an hour' : `${h} hours`}${r ? ` and ${mins(r)}` : ''}`;
}
/** a clock time to say, the way people say it: "2:35 pm", "9 o'clock" is left to the voice as "9:00 am" */
export function timeSpoken(ms, tz = 'Europe/London') {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true })
    .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p.hour}:${p.minute} ${String(p.dayPeriod || '').toLowerCase().replace(/\./g, '')}`.trim();
}
/** metres a second -> mph, to the nearest 5 (never shown as more precise than the radar can tell) */
export const mph5 = (ms) => Math.max(5, Math.round((ms * 2.236936) / 5) * 5);

/* ── a route made ready to follow ──────────────────────────────────────── */

/** The route with its running distance (cum), the time at each instruction, and its length as drawn. TomTom can tell of the arrival twice, at
    the street and at its end: only the last one counts. */
export function prepareRoute(route) {
  const pts = route.points;
  const cum = new Float64Array(pts.length);
  for (let i = 1; i < pts.length; i++) cum[i] = cum[i - 1] + metres(pts[i - 1], pts[i]);
  const total = cum[pts.length - 1];
  /* each instruction's place along the line as drawn: its point index when given (TomTom's offsets are along
     its own line, which this is), else its offset */
  let onRoad = null;
  const all = route.instructions || [], end = all.map(isArrival).lastIndexOf(true);
  const instructions = all.filter((x, i) => i === end || !isArrival(x)).map((x, k) => {
    const out = { ...x, k, prevRoad: onRoad, alongM: Number.isInteger(x.index) && x.index < pts.length ? cum[x.index] : Math.min(total, x.offsetM || 0) };
    const r = (x.roads || []).find((n) => n && !/^E\s?\d/.test(n));
    if (r) onRoad = r;
    return out;
  });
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

/* the nearest point of segment a-b to p, on a flat local map (fine over a few km): fraction and metres off, and the segment itself in metres
   east and north */
function onSegment(p, a, b) {
  const kx = Math.cos(p[0] * D) * R * D, ky = R * D;
  const ax = (a[1] - p[1]) * kx, ay = (a[0] - p[0]) * ky, bx = (b[1] - p[1]) * kx, by = (b[0] - p[0]) * ky;
  const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
  const f = L2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0;
  return { f, off: Math.hypot(ax + dx * f, ay + dy * f), dx, dy };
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

/* Where somebody driving the route is on it, looked for between `from` and `to` metres along. A route can pass close by itself (one-way streets
   round a block, the road out and the road back side by side), and the nearest stretch is then not always the right one: a stretch that runs
   against the way you are going counts as 60 m further off, and one that is not where you should be by now (`expect`) as 1 m for every 20.
   (Until 29 Dec 2026 the nearest of the next 400 points was taken: it could be a mile further on, and coming back from there looked like
   having turned round, so a new route was found for somebody who had never left the old one.) */
function whereOn(pr, p, { from = 0, to = pr.total, heading = null, expect = null } = {}) {
  const { points: pts, cum } = pr, n = pts.length - 1;
  const hx = heading == null ? 0 : Math.sin(heading * D), hy = heading == null ? 0 : Math.cos(heading * D);
  let lo = 0, hi = n;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= from) lo = mid; else hi = mid; }
  let best = null, least = Infinity;
  for (let i = lo; i < n && cum[i] <= to; i++) {
    const { f, off, dx, dy } = onSegment(p, pts[i], pts[i + 1]);
    const along = cum[i] + f * (cum[i + 1] - cum[i]);
    const cost = off + (dx * hx + dy * hy < -0.2 * Math.hypot(dx, dy) ? 60 : 0) + (expect == null ? 0 : Math.abs(along - expect) / 20);
    if (cost < least) { least = cost; best = { seg: i, off, along }; }
  }
  return best;
}

/* ── the turns, and when to say them ───────────────────────────────────── */
/* 12 Dec 2026 (the user: the voice "sounds too AI"): the words are made here from TomTom's own parts of each
   instruction (the manoeuvre, the road numbers, the junction, the roundabout exit, the signs), as a person in
   the passenger seat would say them: "In half a mile, at junction 27, take the exit onto the M621 towards
   Leeds." / "Now, turn left onto Cooper Street." / "At the roundabout, take the third exit. Then keep left."
   Short sentences, contractions, the road's own units, and the same sentence not said twice running (the
   tracker turns through a few ways of saying the same thing). TomTom's message is used only for a manoeuvre
   not known here. */

const ARRIVE = /^ARRIVE/;
const isArrival = (x) => ARRIVE.test(x.maneuver || '') || x.type === 'LOCATION_ARRIVAL';
const ORDINAL = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const firstLower = (s) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
/** the UK's own road numbers (the European E-numbers TomTom adds are not on the signs here) */
export const ukRoads = (roads) => (roads || []).filter((r) => r && !/^E\s?\d/.test(r));
/** a road number as it is said: "A1(M)" is "the A1 M" */
const roadSay = (r) => r.replace(/\s*\(M\)/, ' M');
/** the signs' places: "Leeds/Bradford" -> "Leeds and Bradford" */
export function signText(x) {
  const parts = String(x?.signpost || '').split(/[/;,]/).map((t) => t.trim()).filter(Boolean);
  return parts.length ? parts.slice(0, 2).join(' and ') : '';
}
/** is this instruction only telling you to carry on (not a manoeuvre to prompt for)? */
export function isInfo(pr, x) {
  if (!x) return true;
  if (x.maneuver === 'FOLLOW' || x.type === 'DIRECTION_INFO' || x.maneuver === 'DEPART' || x.type === 'LOCATION_DEPARTURE') return true;
  /* "Take the M60 motorway" just after "Turn right onto the M60", or straight on along the same road */
  const prev = pr?.instructions?.[x.k - 1];
  const road = ukRoads(x.roads)[0];
  if (prev && road && ukRoads(prev.roads)[0] === road && (x.alongM ?? 0) - (prev.alongM ?? 0) < 2500
    && /^(ENTER_MOTORWAY|ENTER_FREEWAY|ENTER_HIGHWAY|STRAIGHT)$/.test(x.maneuver || '')) return true;
  return false;
}

/** A manoeuvre in parts: lead ("at junction 27, " / "at the roundabout, "), act ("take the exit"), onto
    (" onto the M621"), toward (" towards Leeds"). spoken: road numbers as said aloud. */
export function turnParts(x, { spoken = true } = {}) {
  const m = x?.maneuver || '';
  const road = ukRoads(x?.roads)[0];
  const roadName = road ? `the ${spoken ? roadSay(road) : road}` : null;
  const onto = roadName ? ` onto ${roadName}` : x?.street ? ` onto ${x.street}` : '';
  const sign = signText(x);
  const toward = sign ? ` towards ${sign}` : '';
  const ord = Number.isInteger(x?.roundaboutExit) && x.roundaboutExit >= 1 && x.roundaboutExit <= 10 ? ORDINAL[x.roundaboutExit - 1] : null;
  const exitNo = x?.exit ? String(x.exit).trim() : '';
  switch (m) {
    case 'TURN_LEFT': return { lead: '', act: 'turn left', onto, toward };
    case 'TURN_RIGHT': return { lead: '', act: 'turn right', onto, toward };
    case 'SHARP_LEFT': return { lead: '', act: 'turn sharp left', onto, toward };
    case 'SHARP_RIGHT': return { lead: '', act: 'turn sharp right', onto, toward };
    case 'BEAR_LEFT': return { lead: '', act: 'bear left', onto, toward };
    case 'BEAR_RIGHT': return { lead: '', act: 'bear right', onto, toward };
    case 'KEEP_LEFT': case 'KEEP_RIGHT': {
      const act = m === 'KEEP_LEFT' ? 'keep left' : 'keep right';
      /* the same road on: "keep left to stay on the M62" */
      return road && road === x.prevRoad ? { lead: '', act: `${act} to stay on ${roadName}`, onto: '', toward } : { lead: '', act, onto, toward };
    }
    case 'STRAIGHT':
      return road ? { lead: '', act: `keep straight on for ${roadName}`, onto: '', toward } : { lead: '', act: 'go straight on', onto: x?.street ? ` into ${x.street}` : '', toward };
    case 'MAKE_UTURN': case 'TRY_MAKE_UTURN': return { lead: '', act: "turn round when it's safe", onto: '', toward: '' };
    case 'ENTER_MOTORWAY': case 'ENTER_FREEWAY': case 'ENTER_HIGHWAY':
      return { lead: '', act: roadName ? `join ${roadName}` : 'join the motorway', onto: '', toward };
    case 'ENTRANCE_RAMP': return { lead: '', act: 'take the slip road', onto, toward };
    case 'TAKE_EXIT': case 'MOTORWAY_EXIT_LEFT': case 'MOTORWAY_EXIT_RIGHT':
      return { lead: exitNo ? `at junction ${exitNo}, ` : '', act: 'take the exit', onto, toward };
    case 'ROUNDABOUT_CROSS':
      return { lead: 'at the roundabout, ', act: ord ? `take the ${ord} exit` : 'go straight over', onto, toward };
    case 'ROUNDABOUT_RIGHT': case 'ROUNDABOUT_LEFT':
      return { lead: 'at the roundabout, ', act: ord ? `take the ${ord} exit` : `take the exit on the ${m === 'ROUNDABOUT_RIGHT' ? 'right' : 'left'}`, onto, toward };
    case 'ROUNDABOUT_BACK': return { lead: 'at the roundabout, ', act: 'go all the way round', onto, toward };
    case 'SWITCH_PARALLEL_ROAD': return { lead: '', act: 'move over to the parallel road', onto: '', toward };
    case 'SWITCH_MAIN_ROAD': return { lead: '', act: 'move over to the main road', onto: '', toward };
    case 'TAKE_FERRY': return { lead: '', act: 'take the ferry', onto: '', toward };
    case 'FOLLOW': return { lead: '', act: roadName ? `stay on ${roadName}` : 'carry on', onto: '', toward };
    default: {
      const msg = String(x?.message || '').replace(/\s+/g, ' ').trim().replace(/\.$/, '');
      return { lead: '', act: msg ? firstLower(msg) : 'carry on', onto: '', toward: '' };
    }
  }
}
/** the manoeuvre as words on the screen: "Take exit 27", "Turn left", "At the roundabout, take the 3rd exit" */
export function turnText(x) {
  if (!x) return { main: 'Follow the route', sub: '' };
  if (ARRIVE.test(x.maneuver || '') || x.type === 'LOCATION_ARRIVAL') {
    const side = x.maneuver === 'ARRIVE_LEFT' ? 'on the left' : x.maneuver === 'ARRIVE_RIGHT' ? 'on the right' : '';
    return { main: 'Arrive', sub: side ? `Your destination is ${side}` : (x.street || '') };
  }
  const p = turnParts(x, { spoken: false });
  const exitNo = x.exit ? String(x.exit).trim() : '';
  let main = cap(`${p.lead}${p.act}`);
  if (/^(TAKE_EXIT|MOTORWAY_EXIT_LEFT|MOTORWAY_EXIT_RIGHT)$/.test(x.maneuver || '') && exitNo) main = `Take exit ${exitNo}`;
  if (Number.isInteger(x.roundaboutExit) && /^ROUNDABOUT/.test(x.maneuver || '')) main = `Roundabout: ${ORDINAL[x.roundaboutExit - 1] || `exit ${x.roundaboutExit}`} exit`;
  const sub = `${p.onto.replace(/^ onto /, 'onto ')}${p.toward ? `${p.onto ? ',' : ''}${p.toward}` : ''}`.trim();
  return { main, sub: sub ? cap(sub) : '' };
}

/** What to say for a turn: in `m` metres (an early prompt) or now (m null). variant: which of a few ways of
    saying it (so the same sentence is not said twice running); then: the next manoeuvre when it comes straight
    after this one ("Then keep left."); far: the first, furthest prompt ("In about a mile, ..."). */
export function turnSpeech(x, m = null, { variant = 0, then = null, far = false } = {}) {
  const side = x.maneuver === 'ARRIVE_LEFT' ? 'left' : x.maneuver === 'ARRIVE_RIGHT' ? 'right' : '';
  if (ARRIVE.test(x.maneuver || '') || x.type === 'LOCATION_ARRIVAL') {
    if (m != null) return `In ${distSpoken(m)}, you'll reach your destination${side ? `, on the ${side}` : ''}.`;
    const said = [
      `You've arrived.${side ? ` Your destination's on the ${side}.` : ''}`,
      `You're here.${side ? ` It's on the ${side}.` : ''}`,
    ];
    return said[variant % said.length];
  }
  const p = turnParts(x);
  const thenText = then ? ` ${thenSpeech(then)}` : '';
  if (m != null) {
    const d = distSpoken(m);
    return `In ${far && variant % 2 ? 'about ' : ''}${d}, ${p.lead}${p.act}${p.onto}${p.toward}.${thenText}`;
  }
  /* now: the junction number is no longer news at the junction itself */
  const lead = /^at junction/.test(p.lead) ? '' : p.lead;
  const rest = `${p.onto}${p.toward}.`;
  const forms = lead ? [
    `Now, ${lead}${p.act}${rest}`,
    `${cap(lead)}${p.act}${rest}`,
    `Here's the roundabout. ${cap(p.act)}${rest}`,
  ] : [
    `Now, ${p.act}${rest}`,
    `${cap(p.act)}${rest}`,
    `${cap(p.act)}${p.act.split(' ').length <= 2 ? ' here' : ''}${rest}`,
  ];
  return `${forms[variant % forms.length]}${thenText}`;
}
/** the short "then" sentence for a manoeuvre straight after another: "Then turn right." */
export function thenSpeech(x) {
  if (ARRIVE.test(x.maneuver || '') || x.type === 'LOCATION_ARRIVAL') return "Then you'll be there.";
  const p = turnParts(x);
  return `Then ${p.lead}${p.act}.`;
}
/** "Stay on the M62 towards Leeds for 22 miles." */
export function followSpeech(x, m) {
  const road = ukRoads(x?.roads)[0];
  const sign = signText(x);
  if (!road) return null;
  return `Stay on the ${roadSay(road)}${sign ? ` towards ${sign}` : ''} for ${m >= 1.75 * MI ? 'the next ' : ''}${distSpoken(m)}.`;
}

/** the road a point of the route is on: the road named by the last instruction before it */
export function roadAt(pr, index) {
  let road = null;
  for (const x of pr.instructions) {
    if (Number.isInteger(x.index) && x.index > index) break;
    const r = ukRoads(x.roads)[0];
    if (r || x.street) road = r || x.street;
  }
  return road;
}

/* when each turn is said: further ahead the faster you go; once each */
function stagesFor(speed) {
  const fast = speed > 20, mid = speed > 12;     // m/s: about 45 and 27 mph
  return [
    ...(fast ? [{ id: 'far', at: 1650 }] : mid ? [{ id: 'far', at: 1000 }] : []),
    { id: 'prep', at: fast ? 820 : mid ? 420 : 260 },
    { id: 'now', at: Math.max(60, speed * 6) },
  ];
}

/** Following a route: feed it each position; it says where you are and what to say now.
    update({ lat, lon, speed (m/s), heading (degrees or null), accuracy (m), t (ms) }) -> {
      along, off, remainingM, remainingS, next: { x, distM } | null, say: [text], offRoute, arrived, trafficAhead } */
export function createTracker(route, { now = Date.now } = {}) {
  const pr = route.cum ? route : prepareRoute(route);
  let was = null, elsewhere = false, lastAlong = null, offSince = null, offCount = 0, maxAlong = 0, arrived = false, prompts = 0;
  const said = new Set();
  const last = pr.instructions[pr.instructions.length - 1];
  const dest = pr.points[pr.points.length - 1];
  const turns = pr.instructions.filter((x) => !isInfo(pr, x));
  return {
    route: pr,
    said,
    update(fix) {
      const p = [fix.lat, fix.lon];
      const speed = Number.isFinite(fix.speed) && fix.speed >= 0 ? fix.speed : 0;
      /* on from where you were: as far as you have come since, or a little more or less */
      const here = lastAlong ?? 0, went = was ? metres(was, p) : 0, heading = speed > 2 && Number.isFinite(fix.heading) ? fix.heading : null;
      let s = whereOn(pr, p, { from: here - 200, to: here + 300 + went * 1.6, heading, expect: here + went });
      /* not there: perhaps on another part of the route (a short cut). Believed the second time, as a single position can be far out */
      if (s.off > 60) {
        const other = whereOn(pr, p, { heading }), on = other.off <= 60;
        if (on && (elsewhere || !was)) s = other;
        elsewhere = on;
      } else elsewhere = false;
      was = p;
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
      /* the next manoeuvre ahead (the start's "leave from..." and the "follow the M62" notes are never it) */
      const ni = turns.findIndex((x) => x.alongM > along + 3);
      const nextX = ni >= 0 ? turns[ni] : null;
      const next = nextX ? { x: nextX, distM: nextX.alongM - along } : null;
      const say = [];
      if (!arrived && (metres(p, dest) < 35 || (remainingM < 30 && s.off < limit))) {
        arrived = true;
        if (!said.has(`${last?.k}:now`)) { said.add(`${last?.k}:now`); say.push(turnSpeech(last || { maneuver: 'ARRIVE' }, null, { variant: prompts++ })); }
      } else if (next && !offRoute) {
        /* the stage reached last; any earlier one not said is passed over (never two at once) */
        const st = stagesFor(speed).filter((g) => next.distM <= g.at);
        const g = st[st.length - 1];
        if (g && !said.has(`${next.x.k}:${g.id}`)) {
          st.forEach((q) => said.add(`${next.x.k}:${q.id}`));
          /* the one after, when it comes within 200 m of this one: "Then keep left." */
          const after = turns[ni + 1];
          const then = g.id !== 'far' && after && after.alongM - nextX.alongM < 200 ? after : null;
          say.push(turnSpeech(next.x, g.id === 'now' ? null : next.distM, { variant: prompts++, then, far: g.id === 'far' }));
        } else if (!g) {
          /* a long way to the next turn: a "stay on the M62" note, once, as you pass it */
          const f = pr.instructions.find((x) => (x.maneuver === 'FOLLOW' || x.type === 'DIRECTION_INFO') && x.alongM <= along + 20 && x.alongM > along - 400 && !said.has(`${x.k}:follow`));
          if (f) {
            said.add(`${f.k}:follow`);
            const line = next.distM > 4000 ? followSpeech(f, next.distM) : null;
            if (line) say.push(line);
          }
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

/** what to say of a queue, roadworks or a closure ahead: "There's a queue on the M62 in about 3 miles. It's
    adding about 8 minutes." */
export function trafficSpeech(t) {
  const road = t.road ? (/^[ABM]\d/.test(t.road) ? `the ${roadSay(t.road)}` : t.road) : null;
  const where = t.distM > 800 ? ` in ${distSpoken(t.distM).replace(/^a /, 'about a ').replace(/^(\d)/, 'about $1')}` : ' just ahead';
  if (t.kind === 'closure') return road ? `Heads up, ${road} is closed${where}.` : `Heads up, there's a road closure${where}.`;
  const what = t.kind === 'roadworks' ? 'There are roadworks' : "There's a queue";
  const delay = t.delayS >= 60 ? ` ${t.kind === 'roadworks' ? "They're" : "It's"} adding about ${durSpoken(t.delayS)}.` : '';
  return `${what}${road ? ` on ${road}` : ''}${where}.${delay}`;
}

/** what to say of a weather warning: "There's an amber warning for wind on your route." */
export function warningSpeech(w, onRoute) {
  const where = onRoute ? 'on your route' : 'where you are';
  return w.severity === 'Amber' ? `There’s an amber warning for ${w.what} ${where}.` : `There’s a ${w.severity.toLowerCase()} warning for ${w.what} ${where}.`;
}

/** How a stretch of the route's traffic is drawn: free (the route's own blue), slow (orange), queue (red),
    stopped (standstill or closed: dark red). By TomTom's speed in the queue first, then its delay and size. */
export function trafficClass(t) {
  if (!t) return 'free';
  if (t.kind === 'closure') return 'stopped';
  if (Number.isFinite(t.speedKmh) && t.speedKmh < 10 && t.delayS > 0) return 'stopped';
  if (t.magnitude === 3 || (Number.isFinite(t.speedKmh) && t.speedKmh < 30 && t.delayS >= 30)) return 'queue';
  if (t.delayS > 0 || t.magnitude === 1 || t.magnitude === 2) return 'slow';
  return 'free';                              // roadworks with no delay (magnitude 4, "undefined") stay blue
}
/** The route from point index `from` on, in runs of one traffic colour: [{ from, to, cls }] (indices into
    points, each run sharing its end point with the next). */
export function trafficRuns(pr, from = 0) {
  const n = pr.points.length;
  const cls = new Array(n).fill('free');
  const rank = { free: 0, slow: 1, queue: 2, stopped: 3 };
  for (const t of pr.traffic || []) {
    const c = trafficClass(t);
    if (c === 'free') continue;
    for (let i = Math.max(0, t.from); i < Math.min(n - 1, t.to); i++) if (rank[c] > rank[cls[i]]) cls[i] = c;
  }
  const runs = [];
  for (let i = Math.max(0, from); i < n - 1; i++) {
    const r = runs[runs.length - 1];
    if (r && r.cls === cls[i]) r.to = i + 1; else runs.push({ from: i, to: i + 1, cls: cls[i] });
  }
  return runs;
}

/** The road most of the route is on, for telling routes apart: "M62" (else the longest named street). */
export function routeVia(pr) {
  const len = new Map();
  const ins = pr.instructions || [];
  for (let k = 0; k < ins.length; k++) {
    const x = ins[k], road = ukRoads(x.roads)[0] || null;
    if (!road) continue;
    const end = ins[k + 1] ? ins[k + 1].alongM : pr.total;
    len.set(road, (len.get(road) || 0) + Math.max(0, end - x.alongM));
  }
  let best = null;
  for (const [r, l] of len) if (!best || l > best[1]) best = [r, l];
  return best ? best[0] : null;
}

/** The lane guidance for a manoeuvre: the lanes section that ends at (or just before) it, else null:
    [{ dirs: ['STRAIGHT', 'SLIGHT_LEFT'], follow: 'SLIGHT_LEFT' | null }] */
export function lanesFor(pr, x) {
  if (!x || !Number.isInteger(x.index) || !pr.lanes?.length) return null;
  let best = null;
  for (const l of pr.lanes) {
    if (l.to > x.index + 3 || x.index - l.to > 25) continue;
    if (pr.cum && pr.cum[x.index] - pr.cum[Math.min(l.to, pr.cum.length - 1)] > 600) continue;
    if (!best || l.to > best.to) best = l;
  }
  return best && best.lanes.some((l) => l.dirs.length) ? best.lanes : null;
}

/** Is point index i on a motorway section? */
export const onMotorway = (pr, i) => (pr.motorway || []).some((s) => i >= s.from && i < s.to);

/** The route's direction at `along` (over the next stretch, so a wobble of the line does not swing it). */
export function routeBearing(pr, along, ahead = 60) {
  const a = pointAt(pr, Math.max(0, along - 10)), b = pointAt(pr, Math.min(pr.total, along + ahead));
  return metres(a, b) > 2 ? bearing(a, b) : null;
}


/* (p) -> is the route within `m` metres of p? Its stretches are filed by squares of some 500 m, each in every square it comes that near to, so
   a point is held against the few in its own square: going along all of a long route for every point of another takes seconds. */
function nearLine(pr, m) {
  const LAT = 0.005, LON = 0.008, { points: pts, cum } = pr, squares = new Map();
  const key = (y, x) => y * 1e5 + x, dLat = m / (R * D);
  for (let i = 0; i < pts.length - 1; i++) {
    const [a, b] = [pts[i], pts[i + 1]], parts = Math.max(1, Math.ceil((cum[i + 1] - cum[i]) / 400)), dLon = dLat / Math.cos(a[0] * D);
    for (let k = 0; k < parts; k++) {
      const la = [a[0] + ((b[0] - a[0]) * k) / parts, a[0] + ((b[0] - a[0]) * (k + 1)) / parts];
      const lo = [a[1] + ((b[1] - a[1]) * k) / parts, a[1] + ((b[1] - a[1]) * (k + 1)) / parts];
      for (let y = Math.floor((Math.min(...la) - dLat) / LAT); y <= Math.floor((Math.max(...la) + dLat) / LAT); y++) {
        for (let x = Math.floor((Math.min(...lo) - dLon) / LON); x <= Math.floor((Math.max(...lo) + dLon) / LON); x++) {
          const at = squares.get(key(y, x));
          if (!at) squares.set(key(y, x), [i]); else if (at[at.length - 1] !== i) at.push(i);
        }
      }
    }
  }
  return (p) => (squares.get(key(Math.floor(p[0] / LAT), Math.floor(p[1] / LON))) || []).some((i) => onSegment(p, pts[i], pts[i + 1]).off < m);
}

/** How much of route b, or of its first `km`, runs on route a (0-1): to tell a new way from the same way re-timed. */
export function sameWay(a, b, km = Infinity) {
  const pa = a.cum ? a : prepareRoute(a), pb = b.cum ? b : prepareRoute(b), onA = nearLine(pa, 40);
  let n = 0, on = 0;
  for (let d = 0; d <= Math.min(km * 1000, pb.total); d += 250) { n++; if (onA(pointAt(pb, d))) on++; }
  return n ? on / n : 1;
}

/** Of fresh routes (each prepared), the one that keeps to the way chosen before; the faster (the earlier) of two that keep to it alike; -1 when
    none of them goes that way. All of each route is looked at: two ways can run together for a hundred miles before they part. */
export function pickSimilar(old, list) {
  if (!old || !list?.length) return 0;
  const on = list.map((r) => sameWay(old, r)), most = Math.max(...on);
  return most >= 0.7 ? on.findIndex((x) => x > most - 0.02) : -1;      // (other ways share half of it at most, the same one asked for again 85 % or more)
}

/** What a new route spares you: the first closure, or queue of two minutes or more, in the old one's next 40 km that the new one does not go
    through; or null. */
export function sparedBy(fresh, old, along) {
  const on = nearLine(fresh, 40);
  return trafficAhead(old, along).find((t) => t.distM < 40e3 && (t.kind === 'closure' || t.delayS >= 120) && !on(old.points[(t.from + t.to) >> 1])) || null;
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
