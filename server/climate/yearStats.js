/**
 * What a year was like at one place, from its days (2 Jan 2027): the counting behind year.js, with nothing of the network or the site in it.
 *
 * It is also the worker that counts the same for every town and village of the UK once, so that a place can be told how its year compares.
 */
import fs from 'node:fs';
import path from 'node:path';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { daysIn, grid, toGrid } from './field.js';

const VERSION = 2;                                           // raise when something is counted another way
const r1 = (x) => Math.round(x * 10) / 10;

/** The longest run of days in a row that pass `is`: { n, from, to }, or null. A day without a value ends it. */
export function longestRun(days, is) {
  let best = null, n = 0, from = null, was = null;
  for (const d of days) {
    const next = was && Date.parse(`${d[0]}T12:00Z`) - Date.parse(`${was}T12:00Z`) === 864e5;
    if (!is(d)) n = 0; else { if (!n || !next) { n = 0; from = d[0]; } n++; if (!best || n > best.n) best = { n, from, to: d[0] }; }
    was = d[0];
  }
  return best;
}
/** A year's days, [day, high, low, rain] each (null: not known), counted. The first of equals is kept. */
export function countDays(days) {
  const most = (k, sign = 1) => { let b = null; for (const d of days) if (d[k] != null && (!b || sign * d[k] > sign * b.v)) b = { day: d[0], v: d[k] }; return b; };
  const count = (is) => days.reduce((n, d) => n + (is(d) ? 1 : 0), 0);
  const wet = (d) => d[3] != null && d[3] >= 1, dry = (d) => d[3] != null && d[3] < 1;
  return {
    known: count((d) => d[1] != null && d[2] != null), knownRain: count((d) => d[3] != null),
    hottest: most(1), coldest: most(2, -1), warmNight: most(2), coldDay: most(1, -1), wettest: most(3),
    wet: count(wet), dry: count(dry), dryRun: longestRun(days, dry), wetRun: longestRun(days, wet),
    frosts: count((d) => d[2] != null && d[2] < 0), ice: count((d) => d[1] != null && d[1] < 0),
    over25: count((d) => d[1] != null && d[1] >= 25), over30: count((d) => d[1] != null && d[1] >= 30), tropical: count((d) => d[2] != null && d[2] >= 20),
  };
}

/* ── the squares ── */
let at = null;
/** The land square a point is in, or the nearest within 8 km: its number, or -1 (the sea, another country). */
export function squareAt(lat, lon) {
  const g = grid(), { gw, gh, head } = g;
  if (!at) { at = new Int32Array(gw * gh).fill(-1); g.idx.forEach((k, i) => { at[k] = i; }); }
  const [E, N] = toGrid(lat, lon), x = Math.floor((E - head.west) / head.cell), y = Math.floor((head.north - N) / head.cell);
  let best = -1, bd = 17;
  for (let dy = -4; dy <= 4; dy++) {
    for (let dx = -4; dx <= 4; dx++) {
      const X = x + dx, Y = y + dy, d = dx * dx + dy * dy;
      if (X < 0 || Y < 0 || X >= gw || Y >= gh || d >= bd) continue;
      if (at[Y * gw + X] >= 0) { best = at[Y * gw + X]; bd = d; }
    }
  }
  return best;
}

/* ── no day further out than its surroundings bear ──
   Between airports the day record is the model's own pattern moved to fit them, and beside a coast that can go wrong on the hottest days: what the
   sea breeze took off at the airport was put on in the town (34 degrees in Belfast on 25 June 2026, when no thermometer in Northern Ireland passed
   30.8). So a day's high may stand 4 degrees at most above what the nearest airports had, each moved by how the two places differ in an average
   month, and a night 5 below; the whole year through that touches one place in a hundred. And no place is hotter or colder than the most the Met
   Office measured anywhere in its country that year. */
const OVER = 4, UNDER = 5, REACH = 80;
/* 2026: Hartpury 13 August, Gogerddan 12 August, Castlederg 25 June; Marham 6 January (Met Office). Scotland's: none it has confirmed */
export const MOST = { 2026: { hi: { England: 38.2, Wales: 35.3, Northern_Ireland: 30.8 }, lo: { England: -12.5 } } };
const posts = new Map();
/** The airports of a year, each with its square and its row in the day record. */
export function postsOf(year) {
  if (!posts.has(year)) {
    let list = [];
    try { list = JSON.parse(fs.readFileSync(new URL(`./airports-${year}.json`, import.meta.url), 'utf8')).airports; } catch { /* none */ }
    posts.set(year, list.map((a) => { const i = squareAt(a.lat, a.lon); return { ...a, i, row: i < 0 ? -1 : grid().near[i] }; }));
  }
  return posts.get(year);
}
export const kmTo = (lat, lon, a) => Math.hypot((lat - a.lat) * 111.2, (lon - a.lon) * 111.2 * Math.cos((lat * Math.PI) / 180));
/** What a place's days are held against: { posts: [{ row, w }], i, hi, lo }. */
export function holdOf(lat, lon, i, year) {
  const near = postsOf(year).filter((a) => a.row >= 0).map((a) => ({ row: a.row, i: a.i, km: kmTo(lat, lon, a) })).filter((a) => a.km < REACH).sort((a, b) => a.km - b.km).slice(0, 4);
  const country = grid().head.countries[grid().country[i] - 1], most = MOST[year] || { hi: {}, lo: {} };
  return { i, near: near.map((a) => ({ ...a, w: 1 / (a.km + 8) ** 2 })), hi: most.hi[country] ?? 99, lo: most.lo[country] ?? -99 };
}
/** A day's [high, low] held to its surroundings. `at(row)` gives an airport's [high, low] of the day; m: the month, 0 to 11. */
export function hold(h, m, hi, lo, at) {
  const { normals } = grid();
  let a = 0, b = 0, wa = 0, wb = 0;
  for (const p of h.near) {
    const [x, y] = at(p.row);
    if (x != null) { a += p.w * (x + normals[1][m][h.i] - normals[1][m][p.i]); wa += p.w; }
    if (y != null) { b += p.w * (y + normals[2][m][h.i] - normals[2][m][p.i]); wb += p.w; }
  }
  const top = Math.min(h.hi, wa ? a / wa + OVER : 99), foot = Math.max(h.lo, wb ? b / wb - UNDER : -99);
  return [hi == null ? null : r1(Math.min(hi, top)), lo == null ? null : r1(Math.max(lo, foot))];
}

/* ── the months, held to the Met Office's figures (field.js keeps them on disk, one file a variable) ── */
function keptMonths(keepDir, v) {
  const fd = fs.openSync(path.join(keepDir, `months-${v}.bin`), 'r');
  const l = Buffer.alloc(4); fs.readSync(fd, l, 0, 4, 0);
  const h = Buffer.alloc(l.readUInt32LE(0)); fs.readSync(fd, h, 0, h.length, 4);
  return { fd, months: JSON.parse(h.toString('utf8')).months, from: 4 + h.length };
}
const NORMAL = { Tmean: 0, Tmax: 1, Tmin: 2, Rainfall: 3 };
/** A square's twelve months of a year: [{ value, normal, done }] with null for a month that is not there. `done`: the official figures are in. */
export function squareMonths(keepDir, v, year, i) {
  const { n, normals } = grid(), K = keptMonths(keepDir, v), b = Buffer.alloc(2);
  try {
    return Array.from({ length: 12 }, (_, m) => {
      const k = K.months.findIndex(([id]) => id === `${year}-${String(m + 1).padStart(2, '0')}`), normal = normals[NORMAL[v]][m][i];
      if (k < 0) return null;
      fs.readSync(K.fd, b, 0, 2, K.from + (k * n + i) * 2);
      const a = b.readInt16LE(0) / 1000;
      return { value: v === 'Rainfall' ? normal * a : normal + a, normal, done: K.months[k][1] };
    });
  } finally { fs.closeSync(K.fd); }
}
/** The year from its months: { value, normal }, by the days in them, or added up for rain; null unless all twelve are there. */
export function wholeYear(v, year, months) {
  if (months.some((x) => !x)) return null;
  const w = months.map((_, m) => (v === 'Rainfall' ? 1 : daysIn(year, m))), t = v === 'Rainfall' ? 1 : w.reduce((a, b) => a + b, 0);
  const of = (k) => months.reduce((s, x, m) => s + x[k] * w[m], 0) / t;
  return { value: of('value'), normal: of('normal') };
}

/**
 * A climate district's (0 to 9) year with the months the Met Office has not given yet put in from the squares: [12]. `official` is its own twelve.
 * What the squares' mean differs from the official figure in the other months is taken out, as unofficialFigures does for the nations.
 */
export function districtYear(keepDir, v, year, d, official) {
  const { n, normals, district } = grid(), K = keptMonths(keepDir, v), b = Buffer.alloc(n * 2), wet = v === 'Rainfall', off = [], own = [];
  try {
    for (let m = 0; m < 12; m++) {
      const k = K.months.findIndex(([id]) => id === `${year}-${String(m + 1).padStart(2, '0')}`), N = normals[NORMAL[v]][m];
      own.push(null);
      if (k < 0) continue;
      fs.readSync(K.fd, b, 0, b.length, K.from + k * b.length);
      let s = 0, q = 0;
      for (let i = 0; i < n; i++) if (district[i] === d + 1) { const a = b.readInt16LE(i * 2) / 1000; s += wet ? N[i] * a : N[i] + a; q++; }
      own[m] = s / q;
      if (official?.[m] != null) off.push(wet ? official[m] / own[m] : official[m] - own[m]);
    }
  } finally { fs.closeSync(K.fd); }
  const k = off.length ? off.reduce((x, y) => x + y, 0) / off.length : wet ? 1 : 0;
  return own.map((x, m) => official?.[m] ?? (x == null ? null : Math.round((wet ? x * k : x + k) * (wet ? 10 : 100)) / (wet ? 10 : 100)));
}

/* ── how the year compares with the rest of the UK's towns and villages ── */
export const RANKED = ['mean', 'rain', 'wet', 'dry', 'frosts', 'over25', 'hottest', 'coldest', 'wettest', 'span'];
/** One place's figures that are compared. */
export const figuresOf = (c, mean, rain, days = 365) => ({ mean, rain, ...(c.knownRain >= days - 6 ? { wet: c.wet, dry: c.dry, wettest: c.wettest?.v ?? null } : { wet: null, dry: null, wettest: null }), frosts: c.frosts, over25: c.over25, hottest: c.hottest?.v ?? null, coldest: c.coldest?.v ?? null,
  span: c.hottest && c.coldest ? r1(c.hottest.v - c.coldest.v) : null });
/** The share (0 to 1) of the towns below a value, those level with it counted half. `list` in order. */
export function shareBelow(list, v) {
  if (v == null || !list?.length) return null;
  const first = (is) => { let a = 0, b = list.length; while (a < b) { const m = (a + b) >> 1; if (is(list[m])) b = m; else a = m + 1; } return a; };
  return (first((x) => x >= v) + first((x) => x > v)) / 2 / list.length;
}
const townsFile = (keepDir, year) => path.join(keepDir, `towns-${year}.json`);
export function keptTowns(keepDir, year, key) {
  try { const j = JSON.parse(fs.readFileSync(townsFile(keepDir, year), 'utf8')); return j.version === VERSION && j.key === key ? j : null; } catch { return null; }
}
/** Every town's year, counted from the day record's files (read once each, a month at a time): { n, lists: { mean: [in order], … } }. */
export function countTowns({ recordDir, keepDir, year, key, towns }) {
  const g = grid(), list = [];
  for (const [lat, lon] of towns) { const i = squareAt(lat, lon), row = i < 0 ? -1 : g.near[i]; if (row >= 0) list.push({ i, row, days: [], hold: holdOf(lat, lon, i, year) }); }
  for (let m = 1; m <= 12; m++) {
    const b = fs.readFileSync(path.join(recordDir, `days-${year}-${String(m).padStart(2, '0')}.bin`)), k = b.readUInt32LE(0), h = JSON.parse(b.toString('utf8', 4, 4 + k)), F = h.fields.length, D = h.days.length;
    const col = ['tmax', 'tmin', 'rain'].map((f) => h.fields.indexOf(f));
    const v = (row, f, d) => { const q = b.readInt16LE(4 + k + (row * F * D + col[f] * D + d) * 2); return q === -32768 ? null : q / 10; };
    for (const t of list) {
      if (t.row >= h.cells) continue;
      h.days.forEach((day, d) => t.days.push([day, ...hold(t.hold, m - 1, v(t.row, 0, d), v(t.row, 1, d), (row) => [v(row, 0, d), v(row, 1, d)]), v(t.row, 2, d)]));
    }
  }
  /* the whole country's months, one after another, into one field for the year */
  const months = (v) => {
    const K = keptMonths(keepDir, v), b = Buffer.alloc(g.n * 2), sum = new Float64Array(g.n), wet = v === 'Rainfall';
    let days = 0;
    try {
      for (let m = 0; m < 12; m++) {
        const k = K.months.findIndex(([id]) => id === `${year}-${String(m + 1).padStart(2, '0')}`), N = g.normals[NORMAL[v]][m], w = wet ? 1 : daysIn(year, m);
        if (k < 0) return null;
        fs.readSync(K.fd, b, 0, b.length, K.from + k * b.length);
        for (let i = 0; i < g.n; i++) { const a = b.readInt16LE(i * 2) / 1000; sum[i] += w * (wet ? N[i] * a : N[i] + a); }
        days += w;
      }
    } finally { fs.closeSync(K.fd); }
    return wet ? sum : sum.map((x) => x / days);
  };
  const mean = months('Tmean'), rain = months('Rainfall'), lists = Object.fromEntries(RANKED.map((k) => [k, []]));
  for (const t of list) {
    const c = countDays(t.days), f = figuresOf(c, mean ? Math.round(mean[t.i] * 100) / 100 : null, rain ? Math.round(rain[t.i]) : null, t.days.length), whole = c.known >= t.days.length - 3;
    for (const k of RANKED) if (f[k] != null && whole) lists[k].push(f[k]);
  }
  for (const k of RANKED) lists[k].sort((a, b) => a - b);
  const out = { version: VERSION, key, year, n: list.length, lists };
  fs.mkdirSync(keepDir, { recursive: true });
  fs.writeFileSync(`${townsFile(keepDir, year)}.part`, JSON.stringify(out)); fs.renameSync(`${townsFile(keepDir, year)}.part`, townsFile(keepDir, year));
  return out;
}

if (!isMainThread && workerData?.yearTowns) parentPort.postMessage(countTowns(workerData.yearTowns));
