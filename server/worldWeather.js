/* The weather at any place on land in the world, for the Location page (25 Dec 2026, the user: "extend the location weather
   forecast to 10 days, make it so you can search any location in the world, but it has to be covered by a model from the
   location weather page").

   Read from the cubes tools/modeldata/mdata/world.py makes: <MODELDATA_DIR>/world/<kind>/<run>/, a place's forecast in one
   short read for each of the four grid cells round it.
     near   the first seven days: the Met Office Global, 10 km, every hour to T+54, then every three and every six. What the
            page shows of a place outside the UK and Ireland, which have finer models of their own (locationWeather.js)
     ai     the same days in ECMWF's AI model, every six hours, a new run four times a day: a second opinion the Met Office
            Global's temperature, dew point, wind and pressure are drawn towards (leanOn, 27 Dec 2026)
     late   days 7 to 11, everywhere: ECMWF's two ensembles, fifty forecasts in all. The middle of them, the range most of
            them fall in, and how many of them bring rain; that last one from the first day on
     mwuk   MWUK Europe (28 Dec 2026): MyWeatherUK's own model of all the others, from Iceland to the Urals and Crete to the North
            Cape. There it is laid over the first seven days as MWUK is over the UK's (mwukPlace.js layMwuk: temperature, dew
            point, wind, gusts, pressure, cloud, the rain with its chance and its snow), so that a place says what the "MWUK,
            Europe" map does; how far you can see, fog, the wind's direction, UV and storm fuel stay the Met Office Global's.
            Without its cube a page is what it was. Against that page: at 47 airports of the continent, 36 start times of 2026, 6 to 120
            hours ahead, the temperature is 4 % nearer, the dew point 4, wind 3, gusts 14, pressure 9 and cloud 11; at 95 rain gauges of
            Germany and Sweden, 118 start times, 3 to 48 hours ahead, 43 % of the wet hours shown are not (0.2 mm or more) instead of 57,
            with 59 % of such hours seen instead of 66, and the chance's Brier skill is .37 instead of .30

   The four cells are weighed by how near they are and by their land (a town on the coast is not given the sea's
   temperature), and their temperatures are brought from the model's ground to the place's own height. The hours round now
   are then held to what the airports round the place report (worldNow.js). */
import fs from 'node:fs';
import path from 'node:path';
import { MODELDATA_DIR, runPython } from './modelData.js';
import { sunElevation } from '../src/lib/ukvLocation.js';
import { chanceIn, chanceOver } from '../src/lib/rainChance.js';
import { projection } from '../src/lib/modelGrids.js';
import { laterMwuk, layMwuk, layersTo } from './mwukPlace.js';
import { airportsAt, holdTo, nowOf, reportsAt, startReports } from './worldNow.js';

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
    let width = man.head;                                    // a variable's steps are the cube's, or its own where it names them
    const cols = man.order.map((name) => { const e = man.vars[name], steps = e.steps || man.steps, at = width; width += steps.length; return { name, at, steps, rel: !!e.rel, lut: lutOf(e) }; });
    list.push(hit?.list.find((c) => c.tag === tag && c.man.built === man.built) || {
      kind, tag, man, dir: path.join(dir, tag), runMs: Date.parse(man.run), steps: man.steps, key: `${kind}:${tag}:${man.built}`,
      width, cols, end: Date.parse(man.run) + man.steps.at(-1) * HOUR,
    });
  }
  lists.set(dir, { at: Date.now(), list });
  return list;
}

/** The four cells round a point: [{ row, col, w }], w adding to 1. Longitude goes round; past a pole there is no cell. (A map's own grid,
    `proj`, MWUK Europe's, has edges all round.) */
export function cornersOf(g, lat, lon) {
  const at = g.proj ? projection(g.name).toGrid(lon, lat).map((k) => k - 0.5) : null;
  const y = at ? at[1] : (lat - g.lat0) / g.dlat, x = at ? at[0] : ((lon - g.lon0) / g.dlon + g.nx) % g.nx;
  const r = Math.floor(y), c = Math.floor(x), fy = y - r, fx = x - c;
  return [[0, 0, (1 - fy) * (1 - fx)], [0, 1, (1 - fy) * fx], [1, 0, fy * (1 - fx)], [1, 1, fy * fx]]
    .map(([a, b, w]) => ({ row: r + a, col: at ? c + b : (c + b) % g.nx, w })).filter((k) => k.w > 1e-6 && k.row >= 0 && k.row < g.ny && k.col >= 0 && k.col < g.nx);
}
const readAt = async (fh, n, at) => { const b = Buffer.alloc(n), { bytesRead } = await fh.read(b, 0, n, at); return bytesRead === n ? b : null; };
/** A place's forecast out of a cube: { land, metres, v: { variable: [a value for each of its steps, NaN for none] } }, or null where
    the cube has nothing (open sea). `height`: the place's own, in metres, for its temperatures; without it they stay at the model's
    ground. */
export async function readPlace(cube, lat, lon, height = null) {
  const g = cube.man.grid;
  const files = await Promise.allSettled(['index.i32', 'cube.u8'].map((f) => fs.promises.open(path.join(cube.dir, f), 'r'))), [ix, body] = files.map((f) => f.value);
  try {
    const gone = files.find((f) => f.reason);                // (a cube cleared away since it was listed: the one that did open is closed again)
    if (gone) throw gone.reason;
    const got = (await Promise.all(cornersOf(g, lat, lon).map(async (k) => {
      const at = await readAt(ix, 4, 4 * (k.row * g.nx + k.col)), n = at ? at.readInt32LE(0) : -1;
      const b = n >= 0 ? await readAt(body, cube.width, n * cube.width) : null;
      return b && { b, land: b[1], metres: b.readInt16LE(2), base: b.readInt8(0), w: k.w * Math.max(0.03, (b[1] / 100) ** 2) };
    }))).filter(Boolean);
    if (!got.length) return null;
    const W = got.reduce((s, k) => s + k.w, 0), mean = (f) => got.reduce((s, k) => s + f(k) * k.w, 0) / W;
    const v = {};
    cube.cols.forEach(({ name, at, steps, rel, lut }) => {
      const turn = name === 'wdir10';
      v[name] = steps.map((_, i) => {
        let s = 0, w = 0, sn = 0, cs = 0;
        for (const k of got) {
          const x = lut[k.b[at + i]];
          if (Number.isNaN(x)) continue;
          w += k.w;
          if (turn) { sn += k.w * Math.sin((x * Math.PI) / 180); cs += k.w * Math.cos((x * Math.PI) / 180); }
          else s += k.w * (rel ? k.base + x + (height == null ? 0 : (k.metres - height) * LAPSE) : x);
        }
        return !w ? NaN : turn ? ((Math.atan2(sn, cs) * 180) / Math.PI + 360) % 360 : s / w;
      });
    });
    return { land: mean((k) => k.land), metres: Math.round(mean((k) => k.metres)), v };
  } finally { await Promise.all([ix?.close(), body?.close()]); }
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
const tdToRh = (t, td) => Math.min(100, 100 * Math.exp((17.625 * td) / (243.04 + td) - (17.625 * t) / (243.04 + t)));
const between = (a, b) => (Number.isNaN(a) ? b : Number.isNaN(b) ? a : (a + b) / 2);
function turnBetween(a, b) {
  if (Number.isNaN(a) || Number.isNaN(b)) return between(a, b);
  return (a + (((b - a + 540) % 360) - 180) / 2 + 360) % 360;
}
/** The late cube's six-hour steps (what readPlace gives) as steps of three hours, in the Location page's own names; what a step
    has no number for is null. The first of them only gives the next its beginning. The chance of rain is that of the three hours, less
    than how many of the forecasts have rain in the six (59 starts of 2026 in the UK: on the seventh day those are 40 % and it rained
    in 23 of 100 three hours, Brier skill -.08; the chance is 29 %, .10. On the tenth 41 and 28 %, 25 came, -.12 and .04). */
export function lateSteps(cube, v) {
  const out = [], rain = cube.man?.vars?.p_rain?.steps || cube.steps, at = cube.steps.map((h) => rain.indexOf(h));     // the chances' own steps
  for (let i = 1; i < cube.steps.length; i++) {
    const t = cube.runMs + cube.steps[i] * HOUR;
    const T = halfway(v.t2[i - 1], v.t2[i], v.tmax_step[i], v.tmin_step[i]);
    const mm = v.precip_step[i] / 2, share = Math.min(100, v.snow_share[i]) / 100;
    const adds = v.precip_sum && { precip_sum: v.precip_sum[i] / 2, snow_sum: (v.precip_sum[i] / 2) * share };      // the amount, where the cube has one (mwukPlace.js says why there are two)
    for (const second of [false, true]) {
      const x = (name) => (second ? v[name][i] : between(v[name][i - 1], v[name][i]));
      const end = second ? T.second : T.first, t2 = second ? v.t2[i] : T.mid, rh = x('rh2');
      out.push({
        t: second ? t : t - 3 * HOUR, span: 3, t2, tmax_step: end.max, tmin_step: end.min,
        tmax_lo: end.max + v.tmax_lo[i] - v.tmax_step[i], tmax_hi: end.max + v.tmax_hi[i] - v.tmax_step[i],
        tmin_lo: end.min + v.tmin_lo[i] - v.tmin_step[i], tmin_hi: end.min + v.tmin_hi[i] - v.tmin_step[i],
        rh2: rh, td2: rhToTd(t2, rh), wind10: x('wind10'), gust10: v.gust10[i], wdir10: second ? v.wdir10[i] : turnBetween(v.wdir10[i - 1], v.wdir10[i]),
        tcc: x('tcc'), mslp: x('mslp'), precip_step: mm, precip_rate: mm / 3, snow_step: mm * share, snow_rate: (mm * share) / 3,
        ...adds, p_rain: chanceIn(v.p_rain[at[i]], 0.5), p_rain12: v.p_rain12[at[i]], precip_hi: v.precip_hi[i],
      });
    }
  }
  const whole = /^(p_rain|p_rain12|wdir10|rh2|tcc)$/;             // to the nearest whole number: no more is known of them
  return out.map((s) => Object.fromEntries(Object.entries(s).map(([k, x]) => [k, k === 't' || k === 'span' ? x : whole.test(k) && r2(x) != null ? Math.round(x) : r2(x)])));
}
/* The late days' usual error, taken off (26 Dec 2026). Forty runs of December 2025 to December 2026 beside what came at 67 places of
   the UK and Ireland on the eighth day: the middle of the fifty forecasts had the day's high 1.5 °C too low (a square of 25 km, often
   part sea, warms less by day than a town), a little more in summer, and the low right on the whole. What came fell inside the range
   eight in ten of them give on 56 days of 100 for the high and on 59 for the low. Tried on months left out of it, the highs' mean
   error goes from 2.13 to 1.79 °C, and ranges this much wider hold 81 and 80 days of 100. */
const WIDER = { hi: 1.5, lo: 1.7 };
const dayWarmer = (t) => 1.5 + 0.4 * Math.cos((2 * Math.PI * (t / (24 * HOUR) - 195)) / 365.25);
/** The late steps with that error taken off: the highs up (`warm`: in the UK and Ireland, where it was measured), the ranges wider. A
    step warms by as much of it as it stands between the lowest and the highest of the twelve hours round it, so the lows stay. */
export function settle(steps, warm = true) {
  return steps.map((s) => {
    const near = steps.filter((x) => Math.abs(x.t - s.t) <= 12 * HOUR && x.tmax_step != null && x.tmin_step != null);
    if (!near.length || s.t2 == null || s.tmax_step == null || s.tmin_step == null) return s;
    const hi = Math.max(...near.map((x) => x.tmax_step)), lo = Math.min(...near.map((x) => x.tmin_step));
    const to = (T) => (warm ? T + dayWarmer(s.t) * Math.max(0, Math.min(1, (T - lo) / Math.max(1, hi - lo))) : T);
    const t2 = to(s.t2), max = to(s.tmax_step), min = to(s.tmin_step), wide = (mid, x, was, f) => (x == null ? null : r2(mid + (x - was) * f));
    return {
      ...s, t2: r2(t2), tmax_step: r2(max), tmin_step: r2(min), rh2: s.td2 == null ? s.rh2 : Math.round(tdToRh(t2, s.td2)),
      tmax_lo: wide(max, s.tmax_lo, s.tmax_step, WIDER.hi), tmax_hi: wide(max, s.tmax_hi, s.tmax_step, WIDER.hi),
      tmin_lo: wide(min, s.tmin_lo, s.tmin_step, WIDER.lo), tmin_hi: wide(min, s.tmin_hi, s.tmin_step, WIDER.lo),
    };
  });
}
/** How many of ECMWF's forecasts have rain in each six hours and in the half-day (06 to 18, 18 to 06 by the sun) those belong to, from
    the first on: [{ t (their end), p6, p12 }], in per cent. */
export function chancesOf(cube, v) {
  return (cube.man?.vars?.p_rain?.steps || cube.steps).map((h, i) => ({ t: cube.runMs + h * HOUR, p6: v.p_rain[i], p12: v.p_rain12[i] })).filter((c) => c.p6 >= 0);
}
/** Days 7 to 11 at a place: { run (as the outlook's runs are listed), steps, chances } from the newest cube, or null without one or at sea.
    `warm`: a place of the UK or Ireland (settle). */
export async function lateAt(lat, lon, height = null, { warm = false } = {}) {
  const [cube] = await cubes3('late');
  if (!cube) return null;
  const at = await readPlace(cube, lat, lon, height);
  if (!at) return null;
  const { ifs, aifs } = cube.man.members;
  return { run: { model: 'ECMWF', tag: cube.tag, run: cube.man.run, built: cube.man.built, top: cube.steps.at(-1), members: ifs + aifs }, steps: settle(lateSteps(cube, at.v), warm), chances: chancesOf(cube, at.v), key: cube.key };
}
const AMOUNT = /^(precip|snow)_(step|sum)$/;                 // what falls over a step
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
    for (const k of Object.keys(out.v)) out.v[k].push((s[k] == null ? null : AMOUNT.test(k) ? r2(s[k] * part) : s[k]));
    out.p_rain.push(s.p_rain ?? null);
    out.p_thunder.push(null);
  }
  return out;
}

/* ── the chance of rain: one run's, and the ensembles' ────────────────────────────────────────────
   A single run says how much of the ground near a place has rain, which reads 0 or 100 far too often some days ahead: on day 6 it
   is one of many ways the weather could go. ECMWF's forecasts (30 of them before day 7) say in how many it rains. The run keeps its
   say while it is fresh, and which of the hours are the wet ones; how sure that is comes more and more from the ensembles. */
const SPLIT = 54;                                            // hours: past this a run's own chance counts for less than a third
export const ownWeight = (lead) => (lead <= SPLIT ? 0.6 - (0.27 * Math.max(0, lead)) / SPLIT : 0.33 - 0.18 * Math.min(1, (lead - SPLIT) / 90));
/** Which half-day (06 to 18 or 18 to 06, by the sun) a time falls in, as a number: world.py day_parity. */
export const halfDay = (t, lon) => { const odd = ((Math.round((6 - lon / 15) / 6) % 2) + 2) % 2; return Math.floor((t - odd * 6 * HOUR) / (12 * HOUR)); };
/** An outlook's chances of rain (`p_rain`, and `v.p_rain12` of the half-day) with the ensembles' (chancesOf) in them, from `after`
    hours into each run on; the same outlook, changed. */
export function mixChances(out, chances, lon, after = SPLIT) {
  if (!chances?.length) return out;
  const byEnd = new Map(chances.map((c) => [c.t, c])), n = out.times.length;
  const mid = out.times.map((t, i) => t - ((out.span[i] || 1) * HOUR) / 2);
  const six = mid.map((m) => Math.ceil(m / (6 * HOUR)) * 6 * HOUR), half = mid.map((m) => halfDay(m, lon));
  const own = out.p_rain.slice(), top6 = new Map(), steps12 = new Map();
  for (let i = 0; i < n; i++) {
    if (own[i] == null) continue;
    top6.set(six[i], Math.max(top6.get(six[i]) || 0, own[i]));
    steps12.set(half[i], [...(steps12.get(half[i]) || []), { p: own[i], span: out.span[i] || 1 }]);
  }
  const of12 = (i, p) => { (out.v.p_rain12 ??= new Array(n).fill(null))[i] = Math.round(p); };
  /* the half-day's chance out of its steps', so many days after the run began (one number for all of its steps) */
  const over12 = (i, from) => chanceOver(steps12.get(half[i]), (mid[half.indexOf(half[i])] - from) / (24 * HOUR));
  for (let i = 0; i < n; i++) {
    const run = out.runs[out.src[i]], t = out.times[i], lead = (t - Date.parse(run?.run)) / HOUR, e = byEnd.get(six[i]);
    if (own[i] == null || !(lead > after)) continue;
    /* in the UK, from MWUK's first step to its last (and past its cube, mwukPlace.js laterMwuk), its own chance alone (27 Dec 2026): it
       counts the votes of nine models and means what it says, and ECMWF's forecasts are in it already past two days (mdata/chance.py).
       Weighed with them once more it is the worse, and the place would have another number than MWUK's map. */
    if (out.mwuk && t > out.mwuk.from && t <= Math.max(out.mwuk.to, out.mwuk.chanceTo || 0)) {
      if (lead > SPLIT) of12(i, over12(i, out.mwuk.from));
      continue;
    }
    if (!e || run.members) continue;
    const span = out.span[i] || 1, w = ownWeight(lead), top = top6.get(six[i]);
    /* of six hours with rain in them, a part of them has it less often than all six: three hours least where the run has it dry; one hour
       half as often, whichever of the six it is, for the run has its say in `own` (27 Dec 2026: at 47 airports of the continent, hours 7
       to 12 and 31 to 36 of 28 starts, the number found on other weeks than those it is tried on, an hour is said 11.8 % and 12.4 came,
       Brier skill .345; .4 to all of it by the run's own said 14.5 %, .285) */
    const share = span >= 6 ? 1 : span >= 3 ? 0.65 + 0.35 * (top >= 5 ? own[i] / top : 0.5) : 0.5;
    out.p_rain[i] = Math.round(w * own[i] + (1 - w) * e.p6 * share);
    if (lead > SPLIT && e.p12 >= 0) of12(i, w * over12(i, Date.parse(run.run)) + (1 - w) * e.p12);
  }
  return out;
}

/* ── the first seven days, anywhere ── */
/** How much of what falls is snow, 0 to 1, from the air it falls through at the ground: T in °C, humidity in %. Fitted to 17.8 million
    reports of rain and snow all over the Northern Hemisphere (Jennings and others, Nature Communications 9, 1148, 2018): half and half
    at 0.7 °C in damp air, at 4 °C in air half dry. The last tenth at either end is all of the one. */
export function snowShare(t, rh) {
  const p = 1 / (1 + Math.exp(-10.04 + 1.41 * t + 0.09 * (Number.isNaN(rh) ? 85 : rh)));
  return p < 0.1 || Number.isNaN(p) ? 0 : p > 0.9 ? 1 : p;
}
/* the sun's strength as the UV sees it: what an hour between two of the model's UVs is drawn by */
const sunny = (t, lat, lon) => Math.max(0, Math.sin((sunElevation(t, lat, lon) * Math.PI) / 180)) ** 2.2;
/** A smooth curve through temperatures at `hs` hours, as a function of the hour: what they do between, peaks included. */
export function curve(hs, ts) {
  const slope = hs.map((_, i) => { const a = Math.max(0, i - 1), b = Math.min(hs.length - 1, i + 1); return b > a ? (ts[b] - ts[a]) / (hs[b] - hs[a]) : 0; });
  return (h) => {
    let i = 0;
    while (i < hs.length - 2 && h > hs[i + 1]) i++;
    const d = hs[i + 1] - hs[i], f = (h - hs[i]) / d, f2 = f * f, f3 = f2 * f;
    return (2 * f3 - 3 * f2 + 1) * ts[i] + (f3 - 2 * f2 + f) * d * slope[i] + (-2 * f3 + 3 * f2) * ts[i + 1] + (f3 - f2) * d * slope[i + 1];
  };
}
/** The near cube's steps at a place (readPlace's `v`) in the Location page's own names: [{ t, span, … }]. What the cube keeps every
    three hours is drawn between them for the hours. */
export function nearSteps(cube, v, lat, lon) {
  const S = cube.steps, spans = cube.man.spans, T = curve(S, v.t2);
  const own = Object.fromEntries(cube.cols.map((c) => [c.name, c.steps]));
  const between2 = (name, h) => {                            // [the values either side, how far between]
    const hs = own[name], x = v[name], k = hs.indexOf(h);
    if (k >= 0) return [x[k], x[k], 0];
    const b = hs.findIndex((s) => s > h);
    return b < 1 ? [NaN, NaN, 0] : [x[b - 1], x[b], (h - hs[b - 1]) / (hs[b] - hs[b - 1]), hs[b - 1], hs[b]];
  };
  const mix = (a, b, f) => (Number.isNaN(a) ? b : Number.isNaN(b) ? a : a + (b - a) * f);
  const at = (name, h) => (own[name] ? mix(...between2(name, h)) : NaN);
  return S.map((h, i) => {
    const t = cube.runMs + h * HOUR, span = spans[i] || null, t2 = v.t2[i], rh2 = at('rh2', h), mm = v.precip_step[i];
    const share = snowShare(t2, rh2);
    const [d0, d1, f] = between2('wdir10', h), [u0, u1, uf, ua, ub] = between2('uv_down', h);
    let uv = mix(u0, u1, uf);
    if (ua != null && !Number.isNaN(uv)) {                   // between two of its hours the UV goes as the sun does
      const w0 = sunny(cube.runMs + ua * HOUR, lat, lon), w1 = sunny(cube.runMs + ub * HOUR, lat, lon), w = sunny(t, lat, lon);
      const r0 = w0 > 0.01 ? u0 / w0 : NaN, r1 = w1 > 0.01 ? u1 / w1 : NaN, r = mix(r0, r1, uf);
      uv = Number.isNaN(r) ? uv : w * r;
    }
    let hi = NaN, lo = NaN;                                  // a step of three hours: the curve's own highest and lowest in it
    const six = own.tmax_step ? own.tmax_step.indexOf(h) : -1;
    if (six >= 0) { hi = v.tmax_step[six]; lo = v.tmin_step[six]; }
    else if (span > 1) for (let x = h - span; x <= h + 1e-6; x += 0.25) { const y = T(x); hi = Number.isNaN(hi) ? y : Math.max(hi, y); lo = Number.isNaN(lo) ? y : Math.min(lo, y); }
    const row = {
      t2, tmax_step: hi, tmin_step: lo, td2: rhToTd(t2, rh2), rh2, wind10: at('wind10', h), gust10: at('gust10', h),
      wdir10: Number.isNaN(d0) || Number.isNaN(d1) ? mix(d0, d1, f) : (d0 + (((d1 - d0 + 540) % 360) - 180) * f + 360) % 360,
      mslp: at('mslp', h), tcc: v.tcc[i], lcc: at('lcc', h), mcc: at('mcc', h), hcc: at('hcc', h), vis: at('vis', h), fog: at('fog', h),
      uv_down: uv, cape_mu: at('cape_mu', h), precip_step: span ? mm : NaN, precip_rate: span ? mm / span : NaN,
      snow_step: span ? mm * share : NaN, snow_rate: span ? (mm * share) / span : NaN, p_rain: span ? v.p_rain[i] : NaN,
    };
    const whole = /^(p_rain|wdir10|rh2|tcc|lcc|mcc|hcc|fog)$/;
    return { t, span, ...Object.fromEntries(Object.entries(row).map(([k, x]) => [k, Number.isNaN(x) ? null : whole.test(k) ? Math.round(x) : r2(x)])) };
  });
}
const UNITS = { t2: '°C', td2: '°C', tmax_step: '°C', tmin_step: '°C', rh2: '%', tcc: '%', lcc: '%', mcc: '%', hcc: '%', fog: '%', wind10: 'mph', gust10: 'mph', wdir10: '°',
  mslp: 'hPa', vis: 'km', uv_down: 'W/m²', cape_mu: 'J/kg', precip_step: 'mm', precip_rate: 'mm/h', snow_step: 'mm', snow_rate: 'mm/h', precip_sum: 'mm', snow_sum: 'mm' };
/* a list of steps, [{ t, span, ri, … }], as the Location page takes a forecast (locationWeather.js layered) */
function listed(rows, runs) {
  const names = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((k) => !['t', 'span', 'ri', 'p_rain'].includes(k));
  return {
    times: rows.map((r) => r.t), src: rows.map((r) => r.ri), span: rows.map((r) => r.span), v: Object.fromEntries(names.map((k) => [k, rows.map((r) => r[k] ?? null)])),
    p_rain: rows.map((r) => r.p_rain ?? null), p_thunder: rows.map(() => null), runs, units: UNITS,
  };
}
/** The first seven days at a place from the newest near cube, and the hours before it from the older ones, or null: { out (as layered
    gives a forecast), key }. `sea`: there are cubes, but none has anything here. */
export async function nearAt(lat, lon, height = null) {
  const list = await cubes3('near');
  if (!list.length) return null;
  const [ai, ...got] = await Promise.all([aiAt(lat, lon, height).catch(() => null), ...list.map((c) => readPlace(c, lat, lon, height).catch(() => null))]);
  if (!got[0]) return { sea: true };
  const rows = [], runs = [];
  list.forEach((c, j) => {
    if (!got[j]) return;
    const ri = runs.length;
    runs.push({ model: 'mo_global', tag: c.tag, run: c.man.run, built: c.man.built, top: c.steps.at(-1) });
    /* an older run up to where the newer begins: that one's first time has no rain yet, being where its amounts start */
    for (const s of nearSteps(c, leanOn(c, got[j].v, ai), lat, lon)) if (!j || s.t <= list[j - 1].runMs) rows.push({ ...s, ri });
  });
  const seen = new Set();
  const kept = rows.sort((a, b) => a.t - b.t || (b.span || 0) - (a.span || 0)).filter((r) => !seen.has(r.t) && seen.add(r.t));
  return { out: listed(kept, runs), key: list.map((c) => c.key).join(','), ground: got[0].metres };
}
/** Steps moved on by `minutes` (under an hour), so that they fall on the hours of a clock that is half an hour from UTC's (India's):
    values between the two steps round the new time, amounts shared the same way. The last step has none after it, and goes. */
export function moveOn(out, minutes) {
  if (!minutes) return out;
  const n = out.times.length - 1, part = (i) => (minutes * 60e3) / (out.times[i + 1] - out.times[i]);
  const hold = /^(tmax_|tmin_|precip_hi)/;
  const draw = (xs, k) => Array.from({ length: n }, (_, i) => {
    const a = xs[i], b = xs[i + 1], f = part(i);
    if (a == null || b == null) return a ?? b;
    if (hold.test(k)) return f < 0.5 ? a : b;
    if (k === 'wdir10') return Math.round((a + (((b - a + 540) % 360) - 180) * f + 360) % 360);
    /* a step's amount is over its own span: what is left of it, and the start of the next's */
    return r2(AMOUNT.test(k) ? a * (1 - (minutes / 60) / (out.span[i] || 1)) + b * ((minutes / 60) / (out.span[i + 1] || 1)) : a + (b - a) * f);
  });
  const whole = (xs) => xs.map((x) => (x == null ? null : Math.round(x)));
  return {
    ...out, times: out.times.slice(0, n).map((t) => t + minutes * 60e3), src: out.src.slice(0, n), span: out.span.slice(0, n),
    v: Object.fromEntries(Object.entries(out.v).map(([k, xs]) => [k, /^(p_rain12|rh2|tcc|lcc|mcc|hcc|fog)$/.test(k) ? whole(draw(xs, k)) : draw(xs, k)])),
    p_rain: whole(draw(out.p_rain, 'p_rain')), p_thunder: out.p_thunder.slice(0, n),
  };
}
/** How many minutes a zone's clock is ahead of UTC at a time. */
export function aheadOf(zone, t) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
    .formatToParts(new Date(t)).map((x) => [x.type, Number(x.value)]));
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(t / 60e3) * 60e3) / 60e3);
}
/* ── a second opinion ──────────────────────────────────────────────────────────────────────────────
   On 27 Dec 2026 the pages of New York, Chicago and Los Angeles were 3 to 4 °C too cold: the Met Office Global is, on a sunny winter
   afternoon over North America. So its values are drawn towards ECMWF's AI model's (tools/modeldata/mdata/world.py ai). Twenty runs of
   2026 at 73 airports outside Europe, to the sixth day: the temperature's mean error goes from 1.60 to 1.23 °C (less at 72 of the
   airports and in all of the runs), misses of more than 4 °C from 65 to 26 in 1,000; the dew point's from 1.83 to 1.47 °C. */
export const LEAN = { t2: 0.65, td2: 0.65, wind10: 0.5, mslp: 0.7 };
const AI_FRESH = 12, AI_STALE = 48;                          // hours older than the run it is a second opinion on: full say, and none
/** ECMWF's AI model at a place: { run (ms, the newest), at: [{ t, t2, td2, wind10, wdir10, mslp }] by time, each from the newest run that has
    that time }, or null without one. */
export async function aiAt(lat, lon, height = null, list = null) {
  list ??= await cubes3('ai');
  const got = await Promise.all(list.map((c) => readPlace(c, lat, lon, height).catch(() => null)));
  const by = new Map();
  list.forEach((c, j) => got[j] && c.steps.forEach((h, i) => {
    const t = c.runMs + h * HOUR;
    if (!by.has(t)) by.set(t, { t, ...Object.fromEntries(Object.entries(got[j].v).map(([k, xs]) => [k, xs[i]])) });
  }));
  return by.size ? { run: list[0].runMs, at: [...by.values()].sort((a, b) => a.t - b.t) } : null;
}
/** The near cube's values at a place (`v`, as readPlace gives them) drawn towards the AI model's (aiAt): what the two differ by at the AI
    model's own hours, on a line between them, let go in the day after its last. New arrays; `v` stays. */
export function leanOn(cube, v, ai, lean = LEAN) {
  const say = ai ? 1 - Math.max(0, Math.min(1, ((cube.runMs - ai.run) / HOUR - AI_FRESH) / (AI_STALE - AI_FRESH))) : 0;
  if (!(say > 0)) return v;
  const own = Object.fromEntries(cube.cols.map((c) => [c.name, c.steps]));
  const line = (hs, xs) => (h) => {                          // a value on the line between two steps, NaN outside them
    const i = hs.findIndex((s) => s >= h);
    if (i < 0 || (i === 0 && hs[0] !== h)) return NaN;
    return hs[i] === h ? xs[i] : xs[i - 1] + ((xs[i] - xs[i - 1]) * (h - hs[i - 1])) / (hs[i] - hs[i - 1]);
  };
  const hours = ai.at.map((a) => (a.t - cube.runMs) / HOUR);
  const apart = (f) => {
    const at = ai.at.map((a, i) => [hours[i], f(a, hours[i])]).filter(([, d]) => Number.isFinite(d));
    const on = line(at.map(([h]) => h), at.map(([, d]) => d)), first = at[0], last = at.at(-1);
    return (h) => {
      if (!at.length) return 0;
      const end = h < first[0] ? first : h > last[0] ? last : null;
      return end ? end[1] * Math.max(0, 1 - Math.abs(h - end[0]) / 24) : on(h);
    };
  };
  const T = line(own.t2, v.t2), RH = line(own.rh2, v.rh2), W = line(own.wind10, v.wind10), P = line(own.mslp, v.mslp);
  const td = (h) => rhToTd(T(h), RH(h)), out = { ...v };
  const dT = apart((a, h) => a.t2 - T(h)), dD = apart((a, h) => a.td2 - td(h)), dW = apart((a, h) => a.wind10 - W(h)), dP = apart((a, h) => a.mslp - P(h));
  const t2 = (h) => T(h) + say * lean.t2 * dT(h);
  out.t2 = own.t2.map(t2);
  /* the highest and lowest of six hours go with the middle of them, and never fall short of the ends */
  for (const [k, pick] of [['tmax_step', Math.max], ['tmin_step', Math.min]]) {
    if (own[k]) out[k] = own[k].map((h, i) => { const x = v[k][i] + say * lean.t2 * dT(h - 3), ends = [t2(h - 6), t2(h)].filter(Number.isFinite); return Number.isNaN(x) ? x : pick(x, ...ends); });
  }
  out.rh2 = own.rh2.map((h, i) => { const t = t2(h), d = td(h) + say * lean.td2 * dD(h); return Number.isFinite(t) && Number.isFinite(d) ? tdToRh(t, Math.min(d, t)) : v.rh2[i]; });
  const wind = (h) => Math.max(0, W(h) + say * lean.wind10 * dW(h));
  out.wind10 = own.wind10.map(wind);
  if (own.gust10) {                                          // the gusts as the wind: as many times more or less, but no wild multiples of a breeze
    out.gust10 = own.gust10.map((h, i) => { const a = W(h), b = wind(h); return Number.isFinite(a) && Number.isFinite(b) ? Math.max(b, v.gust10[i] * Math.max(0.6, Math.min(1.6, (b + 2) / (a + 2)))) : v.gust10[i]; });
  }
  if (own.wdir10) {
    const rad = Math.PI / 180, U = line(hours, ai.at.map((a) => a.wind10 * Math.sin(a.wdir10 * rad))), V = line(hours, ai.at.map((a) => a.wind10 * Math.cos(a.wdir10 * rad))), w = say * lean.wind10;
    out.wdir10 = own.wdir10.map((h, i) => {
      const s = W(h), d = v.wdir10[i], u = U(h), n = V(h);
      if (![s, d, u, n].every(Number.isFinite)) return d;
      const e = (1 - w) * s * Math.sin(d * rad) + w * u, c = (1 - w) * s * Math.cos(d * rad) + w * n;
      return Math.hypot(e, c) < 0.5 ? d : (Math.atan2(e, c) / rad + 360) % 360;
    });
  }
  out.mslp = own.mslp.map((h, i) => { const x = v.mslp[i] + say * lean.mslp * dP(h); return Number.isFinite(x) ? x : v.mslp[i]; });
  return out;
}
/* ── MWUK's own, in Europe ─────────────────────────────────────────────────────────────────────── */
const MWUK_OLD = 12;                                         // hours older than the Met Office Global's newest run: no longer laid over it (it has a run every three)
/** The cube of MWUK Europe to lay over the Met Office Global's newest (`near`), or null. */
const mwukCube = async (near) => (await cubes3('mwuk')).find((c) => near && near.runMs - c.runMs <= MWUK_OLD * HOUR) || null;
/** MWUK Europe at a place out of that cube, as layMwuk takes it, or null where it has nothing (at sea, and outside the part of the world it
    was measured in: tools/modeldata/mdata/world.py MWUK_BOX). */
export async function mwukThere(cube, lat, lon, height = null) {
  const at = cube && await readPlace(cube, lat, lon, height);
  if (!at) return null;
  const time = (h) => cube.runMs + h * HOUR, { p_rain: chance, ...v } = at.v, n = cube.steps.length, rain = cube.man.vars.p_rain.steps || cube.steps;
  const p = chance.map((x) => (Number.isNaN(x) ? null : Math.round(x)));
  return {
    times: cube.steps.map(time), v: Object.fromEntries(Object.entries(v).map(([k, xs]) => [k, xs.map(r2)])), p_rain: p.slice(0, n),
    later: rain.slice(n).map((h, i) => ({ from: time(rain[n + i - 1]), t: time(h), p: p[n + i] })).filter((s) => s.p != null),
    runs: [{ model: 'consensus_eu', tag: cube.tag, run: cube.man.run, built: cube.man.built, top: cube.steps.at(-1) }],
  };
}
/** A forecast's values at one time (`f`, as soonAt has them) with MWUK Europe's (`mw`) laid over them, as layMwuk has them on the page. */
function mwukThen(f, mw, t) {
  const i = mw ? mw.times.findIndex((x) => x >= t) : -1;
  if (i < 0 || (i === 0 && mw.times[0] !== t)) return f;
  const out = { ...f };
  for (const k of ['t2', 'td2', 'wind10', 'gust10', 'mslp', 'tcc']) {
    const a = mw.v[k]?.[Math.max(i - 1, 0)], b = mw.v[k]?.[i];
    if (a != null && b != null) out[k] = mw.times[i] === t ? b : a + ((b - a) * (t - mw.times[i - 1])) / (mw.times[i] - mw.times[i - 1]);
  }
  if (out.t2 != null && out.td2 != null) out.td2 = Math.min(out.t2, out.td2);
  if (out.tcc !== f.tcc && f.lcc != null) [out.lcc, out.mcc, out.hcc] = layersTo([f.lcc, f.mcc ?? 0, f.hcc ?? 0], f.tcc, out.tcc);
  return out;
}
/** The Met Office Global sees less far, and has its fog, in its own rain and snow too. Where MWUK has it dry then (`out`: its page laid over
    the Global's, `base`), that goes with it, and no fog is said for it: of the Global's wet hours with under a kilometre to see 6 in 100 had
    as little at the airports of Europe on 27 December 2026, of its dry ones 48. (Oslo's page read "Fog" for the Global's snow.) */
export function murkGone(out, base) {
  if (out === base) return out;
  const at = new Map(base.times.map((t, i) => [t, i]));
  const falls = (f, i) => i != null && ((f.v.precip_step?.[i] ?? 0) >= 0.1 * (f.span[i] || 1) || (f.v.precip_rate?.[i] ?? 0) >= 0.1);
  const gone = out.times.map((t, i) => falls(base, at.get(t)) && !falls(out, i)), v = { ...out.v };
  if (v.vis) v.vis = v.vis.map((km, i) => (gone[i] && km < 1 ? null : km));
  if (v.fog) v.fog = v.fog.map((p, i) => (gone[i] ? null : p));
  return { ...out, v };
}
/* ── held to the airports ──────────────────────────────────────────────────────────────────────── */
const kept = (map, key, most, make) => {                     // a promise kept by its key, the oldest let go
  let hit = map.get(key);
  if (!hit) {
    map.set(key, (hit = make()));
    hit.catch(() => map.delete(key));
    while (map.size > most) map.delete(map.keys().next().value);
  }
  return hit;
};
const thenCache = new Map(), heldCache = new Map(), abroadCache = new Map();
/** The forecast's own values at an airport (worldNow.js: { id, lat, lon, z, t }) at the time of its report, as a place there would have them
    before it is held to any: read from the newest near cube, a fifth of the work of a place's whole forecast, and MWUK Europe's (`own`). */
export const soonAt = (cube, aiKey, own = null) => (o) => kept(thenCache, `${o.id}|${o.t}|${cube.key}|${aiKey}|${own?.key}`, 6000, async () => {
  const [at, ai, mw] = await Promise.all([readPlace(cube, o.lat, o.lon, o.z), aiAt(o.lat, o.lon, o.z).catch(() => null), mwukThere(own, o.lat, o.lon, o.z).catch(() => null)]);
  if (!at) return null;
  const v = leanOn(cube, at.v, ai), h = (o.t - cube.runMs) / HOUR, f = {};
  for (const { name, steps } of cube.cols) {
    const i = steps.findIndex((s) => s >= h);
    if (i < 1 && steps[0] !== h) continue;
    const x = steps[i] === h ? v[name][i] : v[name][i - 1] + ((v[name][i] - v[name][i - 1]) * (h - steps[i - 1])) / (steps[i] - steps[i - 1]);
    if (Number.isFinite(x)) f[name] = x;
  }
  if (f.t2 != null && f.rh2 != null) f.td2 = rhToTd(f.t2, f.rh2);
  return mwukThen(f, mw, o.t);
});
/** The forecast of a place outside the UK and Ireland: { forecast (the hours: to 54 ahead), outlook (every step, ten days and more),
    ground (how high the model's own land is there, m) } as the Location page takes them; { sea: true } where no model has anything; null before the first cube is made. */
export async function abroadAt(lat, lon, { height = null, zone = 'UTC' } = {}) {
  const [near, late, ai] = await Promise.all([cubes3('near'), cubes3('late'), cubes3('ai')]);
  if (!near.length) return null;
  const own = await mwukCube(near[0]);
  const key = `${lat.toFixed(3)},${lon.toFixed(3)},${height},${zone}|${[...near, ...late.slice(0, 1), ...ai.slice(0, 1), ...(own ? [own] : [])].map((c) => c.key).join(',')}`;
  const base = await kept(abroadCache, key, 200, async () => {
    const [a, mw] = await Promise.all([nearAt(lat, lon, height), mwukThere(own, lat, lon, height).catch(() => null)]);
    if (!a?.out) return a;
    const days = await lateAt(lat, lon, height).catch(() => null);
    const out = mixChances(laterMwuk(carryOn(murkGone(layMwuk(a.out, mw), a.out), days), mw), days?.chances, lon, 0);
    return { out: moveOn(out, (60 - (((aheadOf(zone, Date.now()) % 60) + 60) % 60)) % 60), ground: a.ground };
  });
  if (!base?.out) return base;
  const held = await kept(heldCache, `${key}|${reportsAt()}`, 300, () => airportsAt(lat, lon, height ?? base.ground, soonAt(near[0], ai[0]?.key, own))).catch(() => null);
  const out = holdTo(base.out, held, snowShare);
  const end = near[0].runMs + 54.5 * HOUR, n = out.times.filter((t) => t <= end).length, cut = (xs) => xs.slice(0, n);
  const hours = { ...out, times: cut(out.times), src: cut(out.src), span: cut(out.span), v: Object.fromEntries(Object.entries(out.v).map(([k, xs]) => [k, cut(xs)])),
    p_rain: cut(out.p_rain), p_thunder: cut(out.p_thunder) };
  return { forecast: hours, outlook: out, ground: base.ground, now: nowOf(out, held, snowShare) };
}

/* ── making them: each the newest 00Z and 12Z, as soon as it is out to its last step ── */
const ECM = 'https://storage.googleapis.com/ecmwf-open-data', MO = 'https://met-office-atmospheric-model-data.s3.eu-west-2.amazonaws.com/global-deterministic-10km';
const LATE_LAST = 276, NEAR_LAST = 168;                      // world.py LATE_STEPS, NEAR_STEPS
const AI_LAST = 168;                                         // AI_STEPS
const AFTER_H = { near: 6.2, late: 6.5, ai: 5.3 };           // the hours a run takes to come
const stamp = (d) => d.toISOString().slice(0, 13).replace(/[-T]/g, '');                       // YYYYMMDDHH
export const lateUrls = (run) => {
  const s = stamp(run), root = `${ECM}/${s.slice(0, 8)}/${s.slice(8)}z`;
  return [`${root}/ifs/0p25/enfo/${s}0000-${LATE_LAST}h-enfo-ef.index`, `${root}/aifs-ens/0p25/enfo/${s}0000-${LATE_LAST}h-enfo-pf.index`];
};
export const nearUrls = (run) => {
  const tag = (d) => `${d.toISOString().slice(0, 13).replace(/-/g, '')}00Z`, end = `${MO}/${tag(run)}/${tag(new Date(run.getTime() + NEAR_LAST * HOUR))}-PT0${NEAR_LAST}H00M`;
  return ['temperature_at_screen_level', 'precipitation_accumulation-PT06H', 'wind_speed_at_10m', 'pressure_at_mean_sea_level'].map((n) => `${end}-${n}.nc`);
};
export const aiUrls = (run) => { const s = stamp(run); return [`${ECM}/${s.slice(0, 8)}/${s.slice(8)}z/aifs-single/0p25/oper/${s}0000-${AI_LAST}h-oper-fc.index`]; };
/** The runs that could be whole by now, one `every` so many hours (00Z and 12Z, or all four), newest first, back as far as `newest` (ms),
    the run already made. */
export function dueRuns(now, newest = 0, after = AFTER_H.late, every = 12) {
  const out = [], d = new Date(now - after * HOUR);
  d.setUTCHours(Math.floor(d.getUTCHours() / every) * every, 0, 0, 0);
  for (let t = d.getTime(); t > newest && out.length < 3; t -= every * HOUR) out.push(new Date(t));
  return out;
}
const there = async (url) => { try { return (await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(20e3) })).ok; } catch { return false; } };
const KINDS = { ai: { urls: aiUrls, called: 'the second opinion', every: 6 }, near: { urls: nearUrls, called: 'days 1 to 7' }, late: { urls: lateUrls, called: 'days 7 to 11' } };
let making = false;
async function refresh() {
  if (making) return;
  making = true;
  try {
    for (const [kind, { urls, called, every }] of Object.entries(KINDS)) {
      const [have] = await cubes3(kind);
      for (const run of dueRuns(Date.now(), have?.runMs || 0, AFTER_H[kind], every)) {
        if (!(await Promise.all(urls(run).map(there))).every(Boolean)) continue;
        const t0 = Date.now();
        const { code, err } = await runPython(['mdata.world', kind, run.toISOString()], { MDATA_LANE: 'background', MDATA_THREADS: '6' });
        if (code) console.warn(`[world] ${called} from ${stamp(run)}Z failed: ${err.split('\n').filter(Boolean).slice(-1)[0] || code}`);
        else console.log(`[world] ${called} made from ${stamp(run)}Z in ${Math.round((Date.now() - t0) / 1000)} s`);
        break;
      }
    }
  } finally { making = false; }
}
/** Keep the cubes up to date (called once, by the server). */
export function startWorld() {
  if (process.env.MODELDATA_TEST === '1') return;
  startReports();
  setTimeout(refresh, 150e3).unref();
  setInterval(refresh, 10 * 60e3).unref();
}
