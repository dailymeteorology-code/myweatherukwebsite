/* The weather at any place on land in the world, for the Location page (25 Dec 2026, the user: "extend the location weather
   forecast to 10 days, make it so you can search any location in the world, but it has to be covered by a model from the
   location weather page").

   Read from the cubes tools/modeldata/mdata/world.py makes: <MODELDATA_DIR>/world/<kind>/<run>/, a place's forecast in one
   short read for each of the four grid cells round it.
     late   days 7 to 11, everywhere: ECMWF's two ensembles, fifty forecasts in all. The middle of them, the range most of
            them fall in, and how many of them bring rain

   The four cells are weighed by how near they are and by their land (a town on the coast is not given the sea's
   temperature), and their temperatures are brought from the model's ground to the place's own height. */
import fs from 'node:fs';
import path from 'node:path';
import { MODELDATA_DIR, runPython } from './modelData.js';

const WORLD = path.join(MODELDATA_DIR, 'world');
const RUN_RE = /^\d{8}T\d{4}Z$/;
const HOUR = 3600e3, LAPSE = 0.0065;
const readJson = async (f) => { try { return JSON.parse(await fs.promises.readFile(f, 'utf8')); } catch { return null; } };
const r2 = (v) => (v == null || Number.isNaN(v) ? null : Math.round(v * 100) / 100);

/* ── the cubes on hand ── */
/** What each byte of a variable stands for: a value, or for a temperature (`rel`) its height above the cell's base; 255 is none. */
export function lutOf(e) {
  const lo = e.scale === 'sqrt' ? Math.sqrt(Math.max(e.lo, 0)) : e.lo, hi = e.scale === 'sqrt' ? Math.sqrt(e.hi) : e.hi;
  return Float32Array.from({ length: 256 }, (_, q) => (q === 255 ? NaN : e.rel ? q * e.rel : e.scale === 'sqrt' ? (lo + (q / 254) * (hi - lo)) ** 2 : lo + (q / 254) * (hi - lo)));
}
const lists = new Map();                                     // kind -> { at, list }
/** The cubes of a kind, newest run first (looked at again every 20 s at most). */
export async function cubes3(kind, dir = path.join(WORLD, kind)) {
  const hit = lists.get(dir);
  if (hit && Date.now() - hit.at < 20e3) return hit.list;
  let names = [];
  try { names = (await fs.promises.readdir(dir)).filter((t) => RUN_RE.test(t)).sort().reverse(); } catch { /* none yet */ }
  const list = [];
  for (const tag of names) {
    const man = await readJson(path.join(dir, tag, 'manifest.json'));
    if (man?.version !== 3 || !man.steps?.length) continue;
    list.push(hit?.list.find((c) => c.tag === tag && c.man.built === man.built) || {
      kind, tag, man, dir: path.join(dir, tag), runMs: Date.parse(man.run), steps: man.steps, key: `${kind}:${tag}:${man.built}`,
      width: man.head + man.order.length * man.steps.length, lut: man.order.map((v) => lutOf(man.vars[v])),
      end: Date.parse(man.run) + man.steps.at(-1) * HOUR,
    });
  }
  lists.set(dir, { at: Date.now(), list });
  return list;
}

/** The four cells round a point: [{ row, col, w }], w adding to 1. Longitude goes round; past a pole there is no cell. */
export function cornersOf(g, lat, lon) {
  const y = (lat - g.lat0) / g.dlat, x = ((lon - g.lon0) / g.dlon + g.nx) % g.nx;
  const r = Math.floor(y), c = Math.floor(x), fy = y - r, fx = x - c;
  return [[0, 0, (1 - fy) * (1 - fx)], [0, 1, (1 - fy) * fx], [1, 0, fy * (1 - fx)], [1, 1, fy * fx]]
    .map(([a, b, w]) => ({ row: r + a, col: (c + b) % g.nx, w })).filter((k) => k.w > 1e-6 && k.row >= 0 && k.row < g.ny);
}
const readAt = async (fh, n, at) => { const b = Buffer.alloc(n), { bytesRead } = await fh.read(b, 0, n, at); return bytesRead === n ? b : null; };
/** A place's forecast out of a cube: { land, metres, v: { variable: [a value a step, NaN for none] } }, or null where the cube has
    nothing (open sea). `height`: the place's own, in metres, for its temperatures; without it they stay at the model's ground. */
export async function readPlace(cube, lat, lon, height = null) {
  const g = cube.man.grid, S = cube.steps.length, order = cube.man.order, H = cube.man.head;
  const [ix, body] = await Promise.all(['index.i32', 'cube.u8'].map((f) => fs.promises.open(path.join(cube.dir, f), 'r')));
  try {
    const got = (await Promise.all(cornersOf(g, lat, lon).map(async (k) => {
      const at = await readAt(ix, 4, 4 * (k.row * g.nx + k.col)), n = at ? at.readInt32LE(0) : -1;
      const b = n >= 0 ? await readAt(body, cube.width, n * cube.width) : null;
      return b && { b, land: b[1], metres: b.readInt16LE(2), base: b.readInt8(0), w: k.w * Math.max(0.03, (b[1] / 100) ** 2) };
    }))).filter(Boolean);
    if (!got.length) return null;
    const W = got.reduce((s, k) => s + k.w, 0), mean = (f) => got.reduce((s, k) => s + f(k) * k.w, 0) / W;
    const v = {};
    order.forEach((name, j) => {
      const rel = !!cube.man.vars[name].rel, turn = name === 'wdir10', lut = cube.lut[j];
      v[name] = cube.steps.map((_, i) => {
        let s = 0, w = 0, sn = 0, cs = 0;
        for (const k of got) {
          const x = lut[k.b[H + j * S + i]];
          if (Number.isNaN(x)) continue;
          w += k.w;
          if (turn) { sn += k.w * Math.sin((x * Math.PI) / 180); cs += k.w * Math.cos((x * Math.PI) / 180); }
          else s += k.w * (rel ? k.base + x + (height == null ? 0 : (k.metres - height) * LAPSE) : x);
        }
        return !w ? NaN : turn ? ((Math.atan2(sn, cs) * 180) / Math.PI + 360) % 360 : s / w;
      });
    });
    return { land: mean((k) => k.land), metres: Math.round(mean((k) => k.metres)), v };
  } finally { await Promise.all([ix.close(), body.close()]); }
}

/* ── six hours drawn as two times three ──────────────────────────────────────────────────────────── */
/** A temperature between two times six hours apart, a and b, that went as high as `max` and as low as `min` on the way: its value
    halfway, and the highest and lowest of each half. The curve is the parabola through both ends that just touches the extreme that
    lies further beyond them; with neither beyond them, a straight line. */
export function halfway(a, b, max, min) {
  const up = Math.max(0, max - Math.max(a, b)), down = Math.max(0, Math.min(a, b) - min);
  const by = (m, s) => {                                     // m: the extreme touched; s: 1 a high, -1 a low
    const p = Math.sqrt(Math.max(0, s * (m - a))), q = Math.sqrt(Math.max(0, s * (m - b)));
    return { mid: m - (s * (q - p) ** 2) / 4, first: p <= q };
  };
  const hi = by(max, 1), lo = by(min, -1), w = up + down;
  const mid = w < 0.15 ? (a + b) / 2 : Math.min(max, Math.max(min, (hi.mid * up + lo.mid * down) / w));
  return {
    mid,
    first: { max: hi.first ? max : Math.max(a, mid), min: lo.first ? min : Math.min(a, mid) },
    second: { max: hi.first ? Math.max(mid, b) : max, min: lo.first ? Math.min(mid, b) : min },
  };
}
const rhToTd = (t, rh) => { const g = Math.log(Math.max(rh, 1) / 100) + (17.625 * t) / (243.04 + t); return (243.04 * g) / (17.625 - g); };
const between = (a, b) => (Number.isNaN(a) ? b : Number.isNaN(b) ? a : (a + b) / 2);
function turnBetween(a, b) {
  if (Number.isNaN(a) || Number.isNaN(b)) return between(a, b);
  return (a + (((b - a + 540) % 360) - 180) / 2 + 360) % 360;
}
/** The late cube's six-hour steps (what readPlace gives) as steps of three hours, in the Location page's own names; what a step
    has no number for is null. The first of them only gives the next its beginning. */
export function lateSteps(cube, v) {
  const out = [];
  for (let i = 1; i < cube.steps.length; i++) {
    const t = cube.runMs + cube.steps[i] * HOUR;
    const T = halfway(v.t2[i - 1], v.t2[i], v.tmax_step[i], v.tmin_step[i]);
    const mm = v.precip_step[i] / 2, share = Math.min(100, v.snow_share[i]) / 100;
    for (const second of [false, true]) {
      const x = (name) => (second ? v[name][i] : between(v[name][i - 1], v[name][i]));
      const end = second ? T.second : T.first, t2 = second ? v.t2[i] : T.mid, rh = x('rh2');
      out.push({
        t: second ? t : t - 3 * HOUR, span: 3, t2, tmax_step: end.max, tmin_step: end.min,
        tmax_lo: end.max + v.tmax_lo[i] - v.tmax_step[i], tmax_hi: end.max + v.tmax_hi[i] - v.tmax_step[i],
        tmin_lo: end.min + v.tmin_lo[i] - v.tmin_step[i], tmin_hi: end.min + v.tmin_hi[i] - v.tmin_step[i],
        rh2: rh, td2: rhToTd(t2, rh), wind10: x('wind10'), gust10: v.gust10[i], wdir10: second ? v.wdir10[i] : turnBetween(v.wdir10[i - 1], v.wdir10[i]),
        tcc: x('tcc'), mslp: x('mslp'), precip_step: mm, precip_rate: mm / 3, snow_step: mm * share, snow_rate: (mm * share) / 3,
        p_rain: v.p_rain[i], p_rain12: v.p_rain12[i], precip_hi: v.precip_hi[i],
      });
    }
  }
  const whole = /^(p_rain|p_rain12|wdir10|rh2|tcc)$/;             // to the nearest whole number: no more is known of them
  return out.map((s) => Object.fromEntries(Object.entries(s).map(([k, x]) => [k, k === 't' || k === 'span' ? x : whole.test(k) && r2(x) != null ? Math.round(x) : r2(x)])));
}
/** Days 7 to 11 at a place: { run (as the outlook's runs are listed), steps } from the newest cube, or null without one or at sea. */
export async function lateAt(lat, lon, height = null) {
  const [cube] = await cubes3('late');
  if (!cube) return null;
  const at = await readPlace(cube, lat, lon, height);
  if (!at) return null;
  const { ifs, aifs } = cube.man.members;
  return { run: { model: 'ECMWF', tag: cube.tag, run: cube.man.run, built: cube.man.built, top: cube.steps.at(-1), members: ifs + aifs }, steps: lateSteps(cube, at.v), key: cube.key };
}
/** The outlook (locationWeather.js: { times, src, span, v, p_rain, p_thunder, runs, units }) carried on by the late steps after its
    last; the same outlook, changed. */
export function carryOn(out, late) {
  const from = out.times.length ? out.times.at(-1) : 0, more = (late?.steps || []).filter((s) => s.t > from + HOUR);
  if (!more.length) return out;
  /* the first step may begin before the outlook's end: only what falls after it counts */
  const n = out.times.length, src = out.runs.length;
  out.runs.push(late.run);
  const own = new Set(['t', 'span', 'p_rain', 'p_thunder']);
  for (const s of more) {
    for (const k of Object.keys(s)) if (!own.has(k)) out.v[k] ??= new Array(n).fill(null);
  }
  for (const s of more) {
    const begins = s.t - s.span * HOUR, part = begins < from ? (s.t - from) / (s.span * HOUR) : 1;
    out.times.push(s.t);
    out.src.push(src);
    out.span.push(part < 1 ? s.span * part : s.span);
    for (const k of Object.keys(out.v)) out.v[k].push((s[k] == null ? null : /^(precip_step|snow_step)$/.test(k) ? r2(s[k] * part) : s[k]));
    out.p_rain.push(s.p_rain ?? null);
    out.p_thunder.push(null);
  }
  return out;
}

/* ── making them: the newest 00Z and 12Z, as soon as both ensembles are out to the last step ── */
const ECM = 'https://storage.googleapis.com/ecmwf-open-data';
const LATE_LAST = 276, LATE_AFTER_H = 6.5;                   // world.py LATE_STEPS; the ensembles take about seven hours to come
const stamp = (d) => d.toISOString().slice(0, 13).replace(/[-T]/g, '');                       // YYYYMMDDHH
export const lateUrls = (run) => {
  const s = stamp(run), root = `${ECM}/${s.slice(0, 8)}/${s.slice(8)}z`;
  return [`${root}/ifs/0p25/enfo/${s}0000-${LATE_LAST}h-enfo-ef.index`, `${root}/aifs-ens/0p25/enfo/${s}0000-${LATE_LAST}h-enfo-pf.index`];
};
/** The 00Z and 12Z runs that could be whole by now, newest first, back as far as `newest` (ms), the run already made. */
export function dueRuns(now, newest = 0) {
  const out = [], d = new Date(now - LATE_AFTER_H * HOUR);
  d.setUTCHours(d.getUTCHours() < 12 ? 0 : 12, 0, 0, 0);
  for (let t = d.getTime(); t > newest && out.length < 3; t -= 12 * HOUR) out.push(new Date(t));
  return out;
}
const there = async (url) => { try { return (await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(20e3) })).ok; } catch { return false; } };
let making = false;
async function refreshLate() {
  if (making) return;
  making = true;
  try {
    const [have] = await cubes3('late');
    for (const run of dueRuns(Date.now(), have?.runMs || 0)) {
      if (!(await Promise.all(lateUrls(run).map(there))).every(Boolean)) continue;
      const t0 = Date.now();
      const { code, err } = await runPython(['mdata.world', 'late', run.toISOString()], { MDATA_LANE: 'background', MDATA_THREADS: '6' });
      if (code) console.warn(`[world] days 7 to 11 from ${stamp(run)}Z failed: ${err.split('\n').filter(Boolean).slice(-1)[0] || code}`);
      else console.log(`[world] days 7 to 11 made from ${stamp(run)}Z in ${Math.round((Date.now() - t0) / 1000)} s`);
      break;
    }
  } finally { making = false; }
}
/** Keep the cubes up to date (called once, by the server). */
export function startWorld() {
  if (process.env.MODELDATA_TEST === '1') return;
  setTimeout(refreshLate, 150e3).unref();
  setInterval(refreshLate, 10 * 60e3).unref();
}
