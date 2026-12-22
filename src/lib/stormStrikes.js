/* Lightning strikes over the storm models (22 Dec 2026, the user: "add a option to overlay Lightning strikes onto the
   Thunderstorm models"): what to ask the lightning archive for, and how the strikes are drawn. The React side and
   the map layer are in components/tcm/strikeOverlay.jsx.

   Three choices of time, in plain words:
     Map's time   the strikes of the time the map is for: a whole day, or a frame's own hours. A day or an hour still
                  to come has none yet, and says so.
     Last hour    the newest hour, kept up to date
     Today        since midnight, UK time, kept up to date
   A strike is a small bolt while there are few of them, and a dot when there are many. The newest are white and the
   earliest dark orange, each with a dark edge, so they show on any colour of risk. */
import { ukZone } from '@/lib/ukZone';

export const SPANS = [
  { id: 'map', name: 'Map’s time' },
  { id: 'hour', name: 'Last hour' },
  { id: 'today', name: 'Today' },
];
const HOUR = 36e5, TZ = 'Europe/London';
export const ukDay = (ms = Date.now()) => new Date(ms).toLocaleDateString('en-CA', { timeZone: TZ });

/** What to ask for. `map` is what the map on show stands for: { day: 'YYYY-MM-DD' } or { from, to } in ms.
    { key, query, live, hour, from, to } or { future: true }. */
export function strikeWindow(span, map, now = Date.now()) {
  const today = ukDay(now);
  if (span === 'hour') return { key: 'hour', query: `from=${now - HOUR}`, live: true, hour: true };
  if (span === 'today' || !map) return { key: `day|${today}`, query: `day=${today}`, live: true };
  if (map.day) return map.day > today ? { key: `day|${map.day}`, future: true } : { key: `day|${map.day}`, query: `day=${map.day}`, live: map.day === today };
  if (map.from > now) return { key: `at|${map.from}`, future: true };
  return { key: `at|${map.from}|${map.to}`, query: `from=${map.from}&to=${map.to}`, live: map.to > now - 10 * 60e3 };
}

/* ── the strikes, kept as columns: time, and the place as a fraction of the web map (0 to 1 from the west and the north) ── */
const D = Math.PI / 180;
const mx = (lon) => (lon + 180) / 360;
const my = (lat) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * D) / 2)) / Math.PI) / 2;
export const emptyStrikes = () => ({ t: [], x: [], y: [], from: 0, to: 0, total: 0 });
/** Add the archive's flat list [time, lat, lon, source, ...] to a set (in place); returns how many. */
export function addStrikes(S, flat, lo = -Infinity, hi = Infinity) {
  let n = 0;
  for (let i = 0; i + 3 < flat.length; i += 4) {
    if (flat[i] < lo || flat[i] > hi) continue;
    S.t.push(flat[i]); S.x.push(mx(flat[i + 2])); S.y.push(my(flat[i + 1])); n += 1;
  }
  return n;
}
/** Leave out the strikes before a time (the last hour moving on). */
export function dropBefore(S, t0) {
  let k = 0;
  for (let i = 0; i < S.t.length; i += 1) if (S.t[i] >= t0) { S.t[k] = S.t[i]; S.x[k] = S.x[i]; S.y[k] = S.y[i]; k += 1; }
  const gone = S.t.length - k;
  S.t.length = k; S.x.length = k; S.y.length = k;
  return gone;
}

/* earliest to latest */
export const SHADES = ['#9a3412', '#ea7a1a', '#ffc53d', '#fff3a3', '#ffffff'];
const EDGE = 'rgba(8,14,28,0.92)';
const BOLT = [[0.12, -0.5], [-0.3, 0.07], [-0.03, 0.07], [-0.12, 0.5], [0.3, -0.12], [0.03, -0.12]];

/* what is in view, sorted into shades, earliest first; `from` and `to` narrow it to a step of an animation */
function arrange(S, T, { W, H, k = 1, fill = null, from = -Infinity, to = Infinity }) {
  const n = S?.t?.length || 0, seen = [];
  let t0 = Infinity, t1 = -Infinity;
  for (let i = 0; i < n; i += 1) {
    if (S.t[i] < t0) t0 = S.t[i];
    if (S.t[i] > t1) t1 = S.t[i];
    if (S.t[i] < from || S.t[i] >= to) continue;
    const x = S.x[i] * T.ax + T.bx, y = S.y[i] * T.ay + T.by;
    if (x > -20 && y > -20 && x < W + 20 && y < H + 20) seen.push(i);
  }
  /* the shades run over the time asked for, not only over the strikes there were */
  const a = S?.from && S.from <= t0 ? S.from : t0, b = Math.max(a + 1, Math.max(t1, Math.min(Date.now(), S?.to || t1)));
  const shades = new Map();
  for (const i of seen) {
    const c = fill ? fill(S.t[i]) : SHADES[Math.min(SHADES.length - 1, Math.floor(((S.t[i] - a) / (b - a)) * SHADES.length))];
    if (!shades.has(c)) shades.set(c, []);
    shades.get(c).push(i);
  }
  const bolt = seen.length <= 120 ? 18 * k : seen.length <= 500 ? 12.5 * k : 0;
  return {
    n: seen.length, bolt, r: (seen.length > 6000 ? 1.8 : seen.length > 2000 ? 2.2 : 2.7) * k, line: (bolt ? 2.4 : seen.length > 2000 ? 0.9 : 1.6) * k,
    groups: (fill ? [...shades.keys()] : SHADES.filter((c) => shades.has(c))).map((c) => [c, shades.get(c)]),       // the newest on top
  };
}

/** Draw a set on a canvas. T turns a place into pixels: x = mx * T.ax + T.bx, y = my * T.ay + T.by. `k` scales the
    marks; `fill` (ms → a colour) and `edge` replace the usual ones. Returns how many were in view. */
export function paintStrikes(ctx, S, T, opts = {}) {
  const A = arrange(S, T, opts), edge = opts.edge === undefined ? EDGE : opts.edge;
  if (!A.n) return 0;
  ctx.save();
  ctx.lineJoin = 'round';
  for (const [c, list] of A.groups) {
    ctx.beginPath();
    for (const i of list) {
      const x = S.x[i] * T.ax + T.bx, y = S.y[i] * T.ay + T.by;
      if (A.bolt) { BOLT.forEach(([p, q], j) => (j ? ctx.lineTo(x + p * A.bolt, y + q * A.bolt) : ctx.moveTo(x + p * A.bolt, y + q * A.bolt))); ctx.closePath(); }
      else { ctx.moveTo(x + A.r, y); ctx.arc(x, y, A.r, 0, Math.PI * 2); }
    }
    if (edge) { ctx.strokeStyle = edge; ctx.lineWidth = A.line; ctx.stroke(); }
    ctx.fillStyle = c; ctx.fill();
  }
  ctx.restore();
  return A.n;
}
/** The same marks as SVG paths, for the maps drawn in SVG: [{ fill, d, line }], earliest first. */
export function strikePaths(S, T, opts = {}) {
  const A = arrange(S, T, opts), f = (v) => v.toFixed(1);
  return A.groups.map(([fill, list]) => ({ fill, line: A.line, d: list.map((i) => {
    const x = S.x[i] * T.ax + T.bx, y = S.y[i] * T.ay + T.by;
    return A.bolt ? `M${BOLT.map(([p, q]) => `${f(x + p * A.bolt)} ${f(y + q * A.bolt)}`).join('L')}Z`
      : `M${f(x - A.r)} ${f(y)}a${A.r} ${A.r} 0 1 0 ${2 * A.r} 0a${A.r} ${A.r} 0 1 0 ${-2 * A.r} 0Z`;
  }).join('') }));
}
/** T for a picture of a box of the web map: { lonMin, lonMax, latMin, latMax } filling W by H. */
export function boxTransform(b, W, H) {
  const ax = W / (mx(b.lonMax) - mx(b.lonMin)), ay = H / (my(b.latMin) - my(b.latMax));
  return { ax, bx: -mx(b.lonMin) * ax, ay, by: -my(b.latMax) * ay };
}
/** T from a function (lat, lon) → [x, y]. The far corners of the web map are used, so its rounding does not show. */
export function projectorTransform(project) {
  const [x0, y0] = project(85, -180), [x1, y1] = project(-85, 180), ax = x1 - x0, ay = (y1 - y0) / (my(-85) - my(85));
  return { ax, bx: x0, ay, by: y0 - my(85) * ay };
}

/** What is on the map, in words: { count, when }. */
const clock = (ms) => new Date(ms).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export function strikeWords(S, span) {
  if (!S) return { count: 'Reading the strikes…', when: '' };
  if (S.future) return { count: 'Still to come:', when: 'no strikes yet' };
  if (S.error) return { count: 'The strikes could not be read', when: '' };
  const n = S.total;
  const count = n === 0 ? 'No strikes' : n === 1 ? '1 strike' : `${n.toLocaleString('en-GB')} strikes`;
  if (span === 'hour') return { count, when: 'in the last hour' };
  if (span === 'today') return { count, when: 'since midnight' };
  if (S.day) return { count, when: S.day === ukDay() ? 'so far that day' : 'that day' };
  return { count, when: `${clock(S.from)} to ${clock(S.to)} ${ukZone(S.from)}` };
}
