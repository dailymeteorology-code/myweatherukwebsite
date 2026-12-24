/**
 * The snow outlooks the site makes by itself (24 Dec 2026, the user, of the automatic thunderstorm outlooks in the hand-made graphic and of
 * Europe's, which shows only the part the event is in: "Also do the same for Snow risk").
 *
 * ONCE PER RUN of MWUK FROST (tools/tcm-frost), for today and the two days after it, for the UK and Ireland and for Europe:
 *   1  each place's chances for the day (snow falling; 0.2, 1, 5 and 10 cm settling) become one of the six levels of the Snow Risk graphic's
 *      own key (LEVELS below). Today is the whole of today: the hours before the run come from the runs before it, each as it was forecast
 *      just before;
 *   2  the levels become a few broad, rounded areas (outlook/shapes.js), carried on over the sea near a coast, where the model is silent;
 *   3  the graphic's other parts are read from the same run: a level for every three hours, the hazards with their chances, how far the
 *      forecasts agree, and a few plain words;
 *   4  THERE IS A REAL CHANCE, AND A GRAPHIC IS MADE, by the rule in SNOW below. Otherwise the day has one line.
 *
 * In Europe there is snow somewhere on every winter's day, so ground counts by the people near it, and less the more usual snow is there at
 * that time of the year (FROST's own `usual`): the map goes where it is an event.
 *
 * What is kept is what a graphic shows (`doc`), drawn by the page in the hand-made graphic (src/components/graphics/OutlookGraphic.jsx).
 * How the days are kept: outlook/keep.js, in <FROST_DATA>/outlook/{uk,europe}.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { FROST_DATA, GRIDS, PARTS as STORE, cellOf, frostDays } from './tcmFrost.js';
import { COUNTS } from '../src/lib/europeFrame.js';
import { blur, drawAreas } from './outlook/shapes.js';
import { MAPS } from './outlook/maps.js';
import { countriesIn, euGeo, frameOf, lands, landsUnder, peopleNear } from './outlook/euPlaces.js';
import { ukGeo } from './outlook/ukPlaces.js';
import { HOUR, PARTS, addDays, fade, listWords, peakOver, readJson, timingOf, ukDate, ukTime, weekday } from './outlook/tools.js';
import { keeper, watcher } from './outlook/keep.js';

const gunzip = promisify(zlib.gunzip);
const V = 1;                                          // of the making: another number makes the days still open again

/* ── what the outlook means: the numbers below are the whole definition ────────────────────────────────────── */
/* the levels of the graphic's key (src/lib/graphicVariants.jsx, `risk`), and what each is in words. The words are the key's own meaning of
   it, not "low" or "high": MWUK FROST's map has names of its own for its four levels, and what it calls High is MOD on the graphic's key */
export const LEVELS = [['V LOW', 'Isolated snow'], ['LOW', 'Sleet or snow'], ['MRGL', 'Falling snow'], ['SLGT', 'Some snow settling'], ['MOD', 'Disruptive snow'], ['HIGH', 'Significant snow']];
/* a place's level is the highest its chances for the day reach; between these points it rises evenly, so that the areas' edges are smooth.
   3 to 6 are MWUK FROST's own four levels of risk (config.py, RISK_RULES), which it also gives ready made */
const STEPS = {
  fall: [[0.02, 0], [0.10, 1], [0.30, 2], [0.60, 3], [1, 3.4]],                // snow falling at some time of the day
  p0: [[0.02, 0], [0.10, 2], [0.25, 3], [0.70, 3.9]],                          // 0.2 cm settling
  p1: [[0.03, 2], [0.12, 3], [0.30, 4], [0.80, 4.9]],                          // 1 cm
  p5: [[0.03, 3], [0.12, 4], [0.30, 5], [0.70, 6], [0.95, 6.5]],               // 5 cm
  p10: [[0.03, 4], [0.12, 5], [0.30, 6], [0.70, 6.9]],                         // 10 cm
};
/* and what settles in three hours (cm), for the timeline */
const IN_THREE_HOURS = [[0, 0], [0.05, 2.5], [0.3, 4], [1.2, 5], [2.5, 6], [5, 6.9]];
const SNOW = {
  /* THE UK AND IRELAND: a graphic when falling snow (Marginal or higher) is likely enough over `km2` of ground below `low` metres, or sleet and
     snow (Low) over `wide` of it. Snow on the tops alone has its line in words: the Cairngorms have some on every third day of a year. */
  uk: { grid: { x0: -230000, y0: 0, dx_m: 2000, nx: 465, ny: 625 }, km2: 1000, wide: 5000, name: 500, low: 300, over: 11, sea: [20, 75], soft: 2 },
  /* EUROPE: Marginal or higher over `event` of land, a country's ground counting as the storms' does */
  europe: { grid: { x0: 2400000, y0: 1300000, dx_m: 10000, nx: 510, ny: 420 }, km2: 5000, event: 20000, name: 5000, low: 700, over: 6, sea: [50, 110], soft: 1 },
};
/* a hazard is on the graphic from this chance at its highest; falling snow always is */
const HAZARDS = [['snow', 'fall', 0], ['settle', 'p1', 0.10], ['heavysnow', 'p5', 0.05], ['blizzard', 'drift', 0.20], ['freezingrain', 'ice', 0.10]];
/* how far the forecasts agree on whether 1 cm settles (FROST's `agree`, 0 to 1), as the graphic's five steps */
const CONFIDENCE = [[0.8, 'very-high'], [0.6, 'high'], [0.4, 'medium'], [0.2, 'low'], [0, 'very-low']];
const USUAL = 45;                                     // % of days with snow falling at this time of year: "usual there"

const along = (steps, v) => {
  if (!(v > steps[0][0])) return steps[0][1];
  for (let i = 1; i < steps.length; i += 1) if (v <= steps[i][0]) return steps[i - 1][1] + ((steps[i][1] - steps[i - 1][1]) * (v - steps[i - 1][0])) / (steps[i][0] - steps[i - 1][0]);
  return steps[steps.length - 1][1];
};
/** A place's level for a day (0 to 6.9), from its chances (0 to 1; any may be missing) and FROST's own risk (0 to 4). */
export function levelOf(c) {
  let q = c.risk >= 1 ? c.risk + 2 : 0;
  for (const [k, steps] of Object.entries(STEPS)) if (c[k] > 0) q = Math.max(q, along(steps, c[k]));
  return q;
}

/* ── a run's maps on the outlook's own grid ──────────────────────────────────────────────────────────────── */
/* the same grids as the thunderstorm outlooks': 4 km on the British grid, 10 km on Europe's */
const geoOf = (region) => (region === 'europe' ? euGeo(SNOW.europe.grid) : ukGeo(SNOW.uk.grid, 4));
const partOf = (region) => (region === 'europe' ? 'eu' : 'uk');
const UNDER = new Map();
/* the four cells of FROST's map under each cell of the outlook's (-1: off the map) */
function cellsUnder(region) {
  if (UNDER.has(region)) return UNDER.get(region);
  const g = geoOf(region), part = partOf(region), F = GRIDS[part], q = g.cell / 4, t = new Int32Array(4 * g.nx * g.ny).fill(-1);
  for (let r = 0, k = 0; r < g.ny; r += 1) for (let c = 0; c < g.nx; c += 1) for (const [dx, dy] of [[-q, -q], [q, -q], [-q, q], [q, q]]) {
    const x = g.x0 + (c + 0.5) * g.cell + dx, y = g.y0 + (r + 0.5) * g.cell + dy;
    let p = null;
    if (region === 'europe') {                           // the same projection: EPSG:3035's own origin is at 4321, 3210 km
      p = [Math.round(((x - 4321) * 1000 - F.x0) / F.dx), Math.round((F.y_top - (y - 3210) * 1000) / F.dx)];
      if (p[0] < 0 || p[1] < 0 || p[0] >= F.nx || p[1] >= F.ny) p = null;
    } else { const [lon, lat] = g.lonLat(x, y); p = cellOf(part, lat, lon); }
    t[k] = p ? p[1] * F.nx + p[0] : -1;
    k += 1;
  }
  UNDER.set(region, t);
  return t;
}
const TABLES = new Map();
/* what each byte of a map stands for */
function values({ lo, hi, scale }) {
  const key = `${lo}|${hi}|${scale}`;
  if (!TABLES.has(key)) TABLES.set(key, Float32Array.from({ length: 256 }, (_, q) => (q === 255 ? NaN : scale === 'sqrt' ? (Math.sqrt(lo) + (q / 254) * (Math.sqrt(hi) - Math.sqrt(lo))) ** 2 : lo + (q / 254) * (hi - lo))));
  return TABLES.get(key);
}
/* a map's bytes averaged onto the outlook's grid, land cells only (NaN where there is none) */
function onto(bytes, table, under, times = 1) {
  const n = under.length / 4, out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    let s = 0, k = 0;
    for (let q = 4 * i; q < 4 * i + 4; q += 1) { const j = under[q]; if (j >= 0 && bytes[j] !== 255) { s += table[bytes[j]]; k += 1; } }
    out[i] = k ? (s / k) * times : NaN;
  }
  return out;
}
const dirOf = (region, tag) => path.join(STORE[partOf(region)].dir, tag);
async function frame(region, tag, v, lead, times = 1) {
  const raw = await gunzip(await fs.promises.readFile(path.join(dirOf(region, tag), v, `${lead}.bin`))), n = raw.readUInt32LE(0), head = JSON.parse(raw.toString('utf8', 4, 4 + n));
  return onto(raw.subarray(4 + n), values(head), cellsUnder(region), times);
}
/* the greater of two maps, NaN only where both are */
const most = (a, b) => { if (!a) return b; for (let i = 0; i < a.length; i += 1) if (b[i] > a[i] || a[i] !== a[i]) a[i] = b[i]; return a; };
const plus = (a, b) => { if (!a) return b; for (let i = 0; i < a.length; i += 1) if (b[i] === b[i]) a[i] = (a[i] === a[i] ? a[i] : 0) + b[i]; return a; };

let HEIGHT = null;
/* the ground's height (m) on the outlook's grid, from FROST's own */
function heights(region) {
  HEIGHT ||= {};
  if (!HEIGHT[region]) {
    const b = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'tools', 'tcm-frost', 'static', STORE[partOf(region)].dem)), start = 10 + b.readUInt16LE(8);
    const z = new Int16Array(b.buffer.slice(b.byteOffset + start, b.byteOffset + b.length)), under = cellsUnder(region), out = new Float32Array(under.length / 4);
    for (let i = 0; i < out.length; i += 1) { let s = 0, k = 0; for (let q = 4 * i; q < 4 * i + 4; q += 1) if (under[q] >= 0) { s += z[under[q]]; k += 1; } out[i] = k ? s / k : 0; }
    HEIGHT[region] = out;
  }
  return HEIGHT[region];
}

/** The periods of a UTC day in a run: [{ lead, before (the lead it follows), ms (its middle) }]. */
export function periodsOf(m, date, from = -Infinity) {
  const t0 = Date.parse(`${date}T00:00:00Z`), run = Date.parse(m.run), out = [];
  m.leads.forEach((lead, i) => {
    const end = run + lead * HOUR, before = i ? m.leads[i - 1] : 0, start = run + before * HOUR;
    if (start >= Math.max(t0, from) - 1 && end <= t0 + 24 * HOUR + 1) out.push({ lead, before, ms: (start + end) / 2, start, end });
  });
  return out;
}
/** Which earlier runs have the hours of a day before a run began, each the newest one that had begun: [{ tag, periods }]. runs: manifests by tag. */
export function hoursBefore(tag, date, runs) {
  const began = Date.parse(runs[tag].run), t0 = Date.parse(`${date}T00:00:00Z`), out = [];
  const older = Object.keys(runs).filter((t) => t < tag).sort().reverse();
  let until = began;                                     // the hours still wanted end here
  for (const t of older) {
    if (until <= t0) break;
    const p = periodsOf(runs[t], date).filter((x) => x.end <= until + 1);
    if (!p.length || Math.abs(p[p.length - 1].end - until) > 1) continue;
    const start = Math.max(t0, Date.parse(runs[t].run)), own = p.filter((x) => x.start >= start - 1);
    if (!own.length) continue;
    out.push({ tag: t, periods: own });
    until = own[0].start;
  }
  return { parts: out, whole: until <= t0 };
}

/* one day of a run on the outlook's grid */
async function dayOf({ region, tag, date, m, parts }) {
  const times = [], day = { fall: null, cm: null, drift: null, ice: null };
  const add = async (t, periods) => {
    const sum = new Map([[0, null]]);
    for (const p of periods) {
      const fall = await frame(region, t, 'snow_chance', p.lead, 0.01);
      for (const L of [p.before, p.lead]) if (!sum.has(L)) sum.set(L, await frame(region, t, 'snow_expected', L));
      const cm = Float32Array.from(sum.get(p.lead)), was = sum.get(p.before);
      if (was) for (let i = 0; i < cm.length; i += 1) cm[i] = Math.max(0, cm[i] - was[i]);
      times.push({ ms: p.ms, fall, cm });
      day.fall = most(day.fall, Float32Array.from(fall));
      day.cm = plus(day.cm, Float32Array.from(cm));
      day.drift = most(day.drift, await frame(region, t, 'drift', p.lead, 0.01));
      day.ice = most(day.ice, await frame(region, t, 'ice_chance', p.lead, 0.01));
    }
  };
  const own = periodsOf(m, date);
  if (!own.length) return null;
  /* the day's chances of amounts are every forecast's own total for it: FROST has worked them out for each land cell */
  const D = await frostDays(partOf(region), tag), d = D.days.indexOf(date);
  if (d < 0) return null;
  const cells = D.idx.length, no = new Int32Array(GRIDS[partOf(region)].nx * GRIDS[partOf(region)].ny).fill(-1);
  D.idx.forEach((k, i) => { no[k] = i; });
  const under = cellsUnder(region).map((j) => (j < 0 ? -1 : no[j]));
  for (const k of ['p0', 'p1', 'p5', 'p10', 'risk', 'usual']) day[k] = onto(D.vars[k].subarray(d * cells, (d + 1) * cells), values({ lo: 0, hi: 254 }), under, k[0] === 'p' ? 0.01 : 1);
  await add(tag, own);
  /* the hours before the run: what the runs before it said of them */
  for (const { tag: t, periods } of parts) {
    await add(t, periods);
    const last = periods[periods.length - 1].lead;
    day.risk = most(day.risk, await frame(region, t, 'snow_risk', last));
    day.p1 = most(day.p1, await frame(region, t, 'new_chance', last, 0.01));
  }
  day.agree = await frame(region, tag, 'agree', own[own.length - 1].lead, 0.01);
  times.sort((a, b) => a.ms - b.ms);
  return { region, date, day, times, leadH: (Date.parse(`${date}T12:00:00Z`) - Date.parse(m.run)) / HOUR };
}

/* ── one day ───────────────────────────────────────────────────────────────────────────────────────────── */
/* a map that has land only, carried on over the sea by its coasts' values (r cells, twice), 0 beyond */
function overSea(a, g, r) {
  const has = new Float32Array(a.length), v = new Float32Array(a.length);
  for (let i = 0; i < a.length; i += 1) if (a[i] === a[i]) { has[i] = 1; v[i] = a[i]; }
  const w = blur(has, g.nx, g.ny, r), s = blur(v, g.nx, g.ny, r), out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i += 1) out[i] = has[i] ? v[i] : w[i] > 1e-4 ? s[i] / w[i] : 0;
  return out;
}
/* where in Europe: snow troubles people, and little where it is usual. Ground counts by its country as for storms, by how near people live, and
   less the more usual snow is there: at 12 % of the days of this time of year half, at 24 % a fifth, at 48 % (the north of Sweden) a seventeenth */
function counts(g, usual) {
  const people = peopleNear(g), list = lands();
  return (i) => { const c = g.country[i]; return c ? ((COUNTS[list[c - 1].name] ?? 1) * (0.1 + 0.9 * people[i])) / (1 + ((usual[i] === usual[i] ? usual[i] : 30) / 12) ** 2) : g.off[i] <= 60 ? 0.05 : 0.01; };
}

/**
 * The outlook of one day.
 * @param {string} o.region  uk or europe
 * @param {object} o.day   maps on the outlook's grid (NaN: no land): fall, p0, p1, p5, p10, drift, ice, agree (0 to 1), risk (0 to 4), cm, usual (%)
 * @param {object[]} o.times  what the day is made of: [{ ms (the middle), fall, cm }]
 * @param {number} o.leadH  hours from the run to the middle of the day
 * @param {string} o.date
 */
export function assess({ region, day, times, leadH = 0, date }) {
  const S = SNOW[region], M = MAPS[region], g = geoOf(region), n = g.nx * g.ny, km2 = g.cell * g.cell, later = Math.max(0, Math.min(1, (leadH - 30) / 36)), z = heights(region);
  const own = new Float32Array(n);                         // each cell's level
  for (let i = 0; i < n; i += 1) own[i] = day.fall[i] === day.fall[i] ? levelOf({ fall: day.fall[i], p0: day.p0?.[i], p1: day.p1[i], p5: day.p5[i], p10: day.p10[i], risk: Math.floor(day.risk[i] + 0.25) }) : NaN;
  const R = blur(overSea(own, g, S.over), g.nx, g.ny, S.soft + Math.round((later * 8) / g.cell));
  for (let i = 0; i < n; i += 1) R[i] *= fade(g.off[i], S.sea[0], S.sea[1]);
  const { areas, shape } = drawAreas(R, g, M.broad);
  let view = region === 'europe' ? frameOf(g, shape, R, { from: 3, share: counts(g, day.usual), hold: 0.5, step: 0.2 }) : null, land = view ? g.land.map((v, i) => v & view.inside[i]) : g.land;
  const over = (s, low = false) => { let c = 0; if (s) for (let i = 0; i < n; i += 1) if (s[i] && land[i] && (!low || z[i] < S.low)) c += 1; return c * km2; };
  const ground = LEVELS.map((_, q) => over(shape[q + 1])), lowland = LEVELS.map((_, q) => over(shape[q + 1], true));
  let level = 0;
  ground.forEach((a, q) => { if (a >= S.name) level = q + 1; });
  const expected = S.event ? level >= 3 && ground[2] >= S.event : lowland[2] >= S.km2 || (level >= 2 && lowland[1] >= S.wide);
  if (!expected && view) { view = null; land = g.land; }
  /* the chance named, and where it is highest: of 1 cm where some is likely to settle, else of any falling */
  const deep = expected && level >= 4, by = deep ? day.p1 : day.fall;
  let peak = 0, at = -1;
  for (let i = 0; i < n; i += 1) if (land[i] && by[i] > peak) peak = by[i];
  for (let i = 0; i < n; i += 1) if (land[i] && by[i] > 0 && by[i] >= peak - 0.02 && (at < 0 || R[i] > R[at])) at = i;       // of much the same chances, the place of the highest risk
  const near = at >= 0 ? M.near(g.x0 + ((at % g.nx) + 0.5) * g.cell, g.y0 + (Math.floor(at / g.nx) + 0.5) * g.cell) : null;
  const highest = (a) => Math.min(99, Math.round(100 * peakOver(a, land, km2, M.peak)));
  const out = { region, expected, level: expected ? level : 0, tops: !expected && ground[2] >= S.name, ground, near, geo: g, deep, peak_pct: highest(day.fall), said_pct: highest(by) };
  if (!expected) return out;

  /* where: the ground of the highest level, and of the two below it */
  const main = new Uint8Array(n), wide = new Uint8Array(n), second = shape[Math.max(2, level - 2)] || shape[level];
  for (let i = 0; i < n; i += 1) { main[i] = shape[level][i] && land[i]; wide[i] = second[i] && land[i]; }
  const names = M.named(g, main, R), lower = level > 2 ? M.named(g, wide, R, names.used) : { words: [] };
  let on = null, beyond = [];
  if (view) {
    on = landsUnder(g, shape[2] || shape[level], view.box);
    const rest = new Uint8Array(n), seen = new Set([...names.used, ...(lower.used || [])]);
    let some = 0;
    for (let i = 0; i < n; i += 1) if (shape[4]?.[i] && g.land[i] && !view.inside[i]) { rest[i] = 1; some += km2; }
    if (some >= S.name) beyond = countriesIn(g, rest, R, seen).words.slice(0, 3);
  }

  /* the hazards inside the areas, over land; how far the forecasts agree there, the likeliest ground counting most; and how much */
  const inside = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) inside[i] = shape[Math.min(2, level)]?.[i] && land[i] ? 1 : 0;
  const hazards = [], top = {};
  for (const [id, f, least] of HAZARDS) {
    if (!day[f]) continue;
    top[id] = peakOver(day[f], inside, km2, M.peak);
    if (id === 'snow' || top[id] >= least) hazards.push({ id, pct: top[id] >= 0.955 ? '>95' : Math.max(1, Math.round(100 * top[id])) });
  }
  let s = 0, w = 0, u = 0, uw = 0, settles = 0, high = 0;
  const depths = [], low = [];
  for (let i = 0; i < n; i += 1) {
    if (inside[i] && day.p1[i] >= 0.3) { settles += 1; if (z[i] >= S.low) high += 1; }
    if (inside[i] && day.agree[i] === day.agree[i]) { const c = day.fall[i] || 0; s += day.agree[i] * c; w += c; }
    if (main[i] && day.cm[i] === day.cm[i]) { depths.push(day.cm[i]); if (z[i] < S.low) low.push(day.cm[i]); if (day.usual[i] === day.usual[i]) { u += day.usual[i]; uw += 1; } }
  }
  const middle = (a) => { a.sort((p, q) => p - q); return a.length ? a[a.length >> 1] : 0; };
  const amount = { typical: middle(low.length * km2 >= S.name / 2 ? low : depths), most: peakOver(day.cm, inside, km2, M.peak) };
  const confidence = w > 0 ? CONFIDENCE.find(([x]) => s / w >= x)[1] : null;

  /* when: a stamp every three hours from midnight to midnight. A three hours' own level is raised, place by place, until the day's highest is the
     day's; and it counts where a quarter as much ground has it as has the day's own level, so that a few mountains do not make a whole day of it */
  const each = times.map((t) => ({ ms: t.ms, fall: t.fall, cm: t.cm, q: Float32Array.from(t.fall, (c, i) => (c === c ? Math.max(along(STEPS.fall, c), along(IN_THREE_HOURS, t.cm[i])) : 0)) }));
  for (let i = 0; i < n; i += 1) { const top_ = Math.max(0, ...each.map((t) => t.q[i])); if (top_ > 0 && own[i] > top_) for (const t of each) t.q[i] *= own[i] / top_; }
  const levelAt = (t) => { let q = 0; for (let l = 1; l <= level; l += 1) { let c = 0; for (let i = 0; i < n; i += 1) if (land[i] && t.q[i] >= l) c += 1; if (c * km2 >= Math.max(S.name, 0.25 * ground[level - 1])) q = l; } return q; };
  const held = (t) => { let c = 0; for (let i = 0; i < n; i += 1) if (main[i] && t.fall[i] === t.fall[i]) c += deep ? t.cm[i] : t.fall[i]; return c; };
  const hours = [0, 3, 6, 9, 12, 15, 18, 21, 24], stamp = hours.map((h) => { const ms = ukTime(date, h), here = each.filter((t) => Math.abs(t.ms - ms) <= 1.75 * HOUR); return { q: here.length ? Math.max(...here.map(levelAt)) : 0, here }; });
  if (each.length && !stamp.some((x) => x.q === level)) stamp.reduce((a, b) => (Math.max(0, ...b.here.map(held)) > Math.max(0, ...a.here.map(held)) ? b : a)).q = level;     // the day's own level belongs to its snowiest hours
  const stamps = stamp.map((x, i) => ({ label: String(hours[i] % 24).padStart(2, '0'), day: weekday(addDays(date, hours[i] === 24 ? 1 : 0)), level: x.q ? LEVELS[x.q - 1][0] : null }));
  const timing = timingOf(PARTS.map(([a, b]) => { const t0 = ukTime(date, a), t1 = ukTime(date, b); return Math.max(0, ...each.filter((t) => t.ms >= t0 && t.ms < t1).map(held)); }));
  return { ...out, areas, view: view && { box: view.box, lands: on }, names: names.words, lower: lower.words, beyond, hazards, top, confidence, stamps, timing, amount, usual: uw ? u / uw : 0, settles: settles * km2 < 100 ? null : high >= 0.6 * settles ? 'high' : 'places' };
}

/** What the outlook says: { headline, text }. Each sentence stands alone, so the site's other languages can put it in theirs. */
export function words(a) {
  const pct = a.said_pct > 95 ? 'more than 95' : `up to ${a.said_pct}`, where = a.near ? `, highest near ${a.near.name}` : '';
  const chance = a.deep ? `The chance of 1 cm or more settling is ${pct}%${where}.` : `The chance of snow falling is ${pct}%${where}.`;
  if (!a.expected && a.region === 'europe') {
    return a.peak_pct >= 5 ? { headline: 'No larger area of snow expected', text: `No larger area of snow is expected in Europe. ${chance}` } : { headline: 'No snow expected', text: 'No snow expected.' };
  }
  if (!a.expected) {
    return a.tops ? { headline: 'Snow on high ground only', text: `Snow is expected on high ground only. ${chance}` }
      : a.peak_pct >= 5 ? { headline: 'Snow is unlikely', text: `Snow is unlikely. ${chance}` } : { headline: 'No snow expected', text: 'No snow expected.' };
  }
  /* drifting and freezing rain are on the graphic's list of hazards, with their chances */
  const { top } = a, say = a.level === 6 ? (top.heavysnow >= 0.695 ? 'Heavy, disruptive snow is likely' : 'Heavy, disruptive snow is possible') : a.level === 5 ? 'Disruptive snow is possible'
    : a.level === 4 ? (top.settle >= 0.595 ? 'Snow is likely to settle' : 'Some snow may settle') : a.level === 3 ? `${top.snow >= 0.595 ? 'Snow is likely to fall' : 'Snow may fall'}, ${a.settles === 'high' ? 'settling mainly on high ground' : a.settles ? 'settling in places' : 'but little will settle'}`
      : 'Some sleet or snow is possible';
  const typical = Math.round(a.amount.typical), most_ = Math.round(a.amount.most);
  const amount = !a.deep || most_ < 1 ? [] : typical < 1 ? [`Less than 1 cm is expected in most of that area, up to ${most_} cm in places.`]
    : most_ > typical + 1 ? [`About ${typical} cm is expected in most of that area, up to ${most_} cm in places.`] : [`About ${typical} cm is expected in most of that area.`];
  const text = [
    `${say}${a.timing ? `, ${a.timing}` : ''}.`,
    `Areas most at risk: ${listWords(a.names)}.`,
    ...(a.lower.length ? [`Lower risk: ${listWords(a.lower)}.`] : []),
    ...amount,
    chance,
    ...(a.region === 'europe' && a.usual >= USUAL ? ['Snow is usual there at this time of year.'] : []),
    ...(a.beyond?.length ? [`Also at risk, outside this map: ${listWords(a.beyond)}.`] : []),
  ].join(' ');
  return { headline: `${LEVELS[a.level - 1][1]}: ${listWords(a.names)}`, text };
}

/** What the graphic shows, for the page to draw (OutlookGraphic.jsx). */
export function docOf(a, { date, made, text }) {
  const at = (x) => Math.round(x * 1000) / 1000;
  let areas = a.areas.map((s) => ({ level: LEVELS[s.level - 1][0], rings: s.rings.map((r) => r.map(([x, y]) => a.geo.lonLat(x, y).map(at))) }));
  if (a.view) {                                              // those in or near the part of the map that is shown
    const [w, s, e, n] = a.view.box, dx = 0.6 * (e - w), dy = 0.4 * (n - s);
    areas = areas.filter(({ rings: [r] }) => r.some(([x]) => x > w - dx) && r.some(([x]) => x < e + dx) && r.some(([, y]) => y > s - dy) && r.some(([, y]) => y < n + dy));
  }
  return {
    v: V, kind: 'snow', region: a.region, date, issued: made, until: new Date(ukTime(addDays(date, 1), 0)).toISOString(), view: a.view || null, areas,
    stamps: a.stamps, hazards: a.hazards, confidence: a.confidence, near: a.near && { name: a.near.name, lon: a.near.lon, lat: a.near.lat }, text,
  };
}

/* ── making and keeping ─────────────────────────────────────────────────────────────────────────────────── */
/* what is said of each day of a run (in a thread of its own, so that nobody on the site waits for it) */
async function sayOf({ region, tag, days, made }) {
  const out = [], m = readJson(path.join(dirOf(region, tag), 'manifest.json'));
  for (const { date, parts } of days) {
    const x = await dayOf({ region, tag, date, m, parts });
    if (!x) continue;
    const a = assess(x), w = words(a);
    out.push({
      date, expected: a.expected, level: a.expected ? LEVELS[a.level - 1][0] : null, headline: w.headline, text: w.text, peak_pct: a.peak_pct, peak_near: a.near?.name || null,
      areas: a.names || [], timing: a.timing || null, area_km2: Object.fromEntries(LEVELS.map(([k], q) => [k, Math.round(a.ground[q])])), doc: a.expected ? docOf(a, { date, made, text: w.text }) : null,
    });
  }
  return out;
}
if (!isMainThread && workerData?.snowOutlook) {
  sayOf(workerData.snowOutlook).then((days) => parentPort.postMessage({ days }), (e) => parentPort.postMessage({ error: e.message }));
}
const inThread = (job) => new Promise((ok, no) => {
  const w = new Worker(fileURLToPath(import.meta.url), { workerData: { snowOutlook: job } });
  w.once('message', (x) => (x.error ? no(new Error(x.error)) : ok(x.days)));
  w.once('error', no);
  w.once('exit', () => no(new Error('the thread ended early')));
});

const TAG = /^\d{8}T\d{4}Z$/;
/** dir: where the outlooks are kept; region: uk or europe. The runs are those server/tcmFrost.js keeps. */
export function createSnowOutlook({ dir, region = 'uk', log = () => {} }) {
  const keep = keeper(dir, V), root = STORE[partOf(region)].dir;
  /* the runs on hand that have what an outlook needs, by tag (FROST 1's do not) */
  const manifests = () => {
    let names = [];
    try { names = fs.readdirSync(root).filter((x) => TAG.test(x)); } catch { /* none yet */ }
    return Object.fromEntries(names.map((t) => [t, readJson(path.join(root, t, 'manifest.json'))]).filter(([, m]) => m?.fields?.snow_chance && m.leads?.length));
  };
  const newest = () => { const runs = manifests(), tag = Object.keys(runs).sort().pop(); return tag ? { id: tag, made: runs[tag].created } : null; };

  /** Work a run through: today and the two days after it. Returns what it did, or why it did nothing. */
  async function build(tag, { now = new Date(), force = false } = {}) {
    const runs = manifests(), m = runs[tag];
    if (!m) return { run_id: tag, skipped: 'the run is not here' };
    const today = ukDate(now), made = now.toISOString(), todo = [], done = [], run = { id: tag, made: m.created };
    for (let k = 0; k < 3; k += 1) {
      const date = addDays(today, k), own = periodsOf(m, date), hours = own.reduce((s, p) => s + (p.end - p.start) / HOUR, 0);
      const lead = Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${ukDate(new Date(m.run))}T12:00:00Z`)) / 864e5);
      if (!hours || lead < 0 || lead > 3) continue;
      const late = hours < 12;
      if (late) keep.close(date);
      if (!force && keep.has(date, run)) continue;
      const { parts, whole } = hours < 23 && lead === 0 ? hoursBefore(tag, date, runs) : { parts: [], whole: hours >= 23 };
      if (late && !whole) continue;                         // a few hours are not a day
      todo.push({ date, lead, parts, late, whole_day: whole });
    }
    const said = todo.length ? await inThread({ region, tag, days: todo.map(({ date, parts }) => ({ date, parts })), made }) : [];
    for (const { date, lead, late, whole_day } of todo) {
      const x = said.find((s) => s.date === date);
      if (!x) continue;
      const issue = { v: V, lead_day: lead, run_id: tag, run_init_utc: m.run, run_made: m.created || null, made_utc: made, whole_day, ...x };
      keep.put(issue, late);
      done.push({ ...issue, late });
    }
    keep.done(run, done, now);
    if (done.length) log(`[snow-outlook] ${region} ${tag}: ${done.map((i) => `${i.date} ${i.expected ? i.level : 'nothing'}`).join(', ')}`);
    return { run_id: tag, made: done.length, days: done.map((i) => i.date) };
  }
  const check = watcher({ keep, newest, build, log, name: 'snow-outlook', none: 'no run of MWUK FROST yet' });
  function latest(now = new Date()) {
    const days = keep.latest(now), state = keep.state(), S = SNOW[region];
    return { days, run_id: state?.run_id || null, checked_utc: state?.checked_utc || null, region, waiting: days.every((d) => d.missing), from_km2: S.event || S.km2, wide_km2: S.wide || null, below_m: S.event ? null : S.low };
  }
  return { build, check, latest, archive: keep.archive, day: keep.day };
}

/** Routes under /api/snow-outlook. `schedule: false` (tests, the preview) makes nothing on a clock; `now` (tests) sets the clock. */
export function mountSnowOutlook(app, opts = {}) {
  const dir = opts.dir || path.join(FROST_DATA, 'outlook'), log = opts.log || console.log;
  const uk = createSnowOutlook({ dir: path.join(dir, 'uk'), log }), eu = createSnowOutlook({ dir: path.join(dir, 'europe'), region: 'europe', log });
  const of = (req) => (req.query?.region === 'europe' ? eu : uk), clock = opts.now || (() => new Date());
  const look = (x) => x.check(clock()).catch((e) => ({ error: e.message }));
  app.get('/api/snow-outlook/latest', async (req, res) => {
    /* a run that arrived since the last look is worked through first, unless that takes long */
    await Promise.race([look(of(req)), new Promise((ok) => { setTimeout(ok, opts.wait ?? 5000).unref?.(); })]);
    res.set('Cache-Control', 'no-store');
    res.json(of(req).latest(clock()));
  });
  app.get('/api/snow-outlook/days', (req, res) => { res.set('Cache-Control', 'no-store'); res.json({ days: of(req).archive() }); });
  app.get('/api/snow-outlook/day/:date', (req, res) => {
    const d = of(req).day(req.params.date);
    if (!d) return res.status(404).json({ error: 'No outlook was made for that day' });
    res.set('Cache-Control', 'no-store');
    return res.json(d);
  });
  if (opts.schedule !== false) {
    const both = () => look(uk).then(() => look(eu));
    setTimeout(both, 45000).unref?.();
    setInterval(both, 120000).unref?.();
  }
  return { uk, eu };
}
