/**
 * The thunderstorm outlooks the site makes by itself (9 Dec 2026, the user: "add a outlook button on the TCM page to have a outlook
 * for the next 3 days (only actually create a graphic when there is a actual chance of thunderstorms), then add a archive page for
 * those outlooks for day by day"; 24 Dec 2026: "make it so the auto Thunderstorm outlooks are made with the same graphic as the
 * normal hand made ones on the admin page, with the risk areas being the same as on the outlook key and the edges made slightly
 * more broad").
 *
 * ONCE PER MAIN RUN of TCM NOVA, for today and the two days after it (UK dates):
 *   1  the run's own risk levels for the whole day (src/lib/stormRisk.js: TSTM to HIGH, the levels of the graphic's key and of the
 *      TCM page) become a few broad, rounded areas (outlook/shapes.js). Today is the whole of today: the hours before the run come
 *      from the runs before them, each as it was forecast just before (novaDay.js);
 *   2  the graphic's other parts are read from the same maps: the timeline (a level for every three hours), the hazards with their
 *      chances, how sure the models are, and a few plain words;
 *   3  THERE IS A REAL CHANCE, AND A GRAPHIC IS MADE, when the chance of lightning within 25 miles or the risk is high enough over enough
 *      land (outlook/maps.js has the rule and how it did). Otherwise the day has one line.
 * The maps are read and the areas drawn in a thread of their own, so nobody on the site waits for them.
 *
 * EUROPE has the same outlooks from its own run (24 Dec 2026, the user: "introduce a European graphic, but have it only show in the broad
 * region where the thunderstorm event is happening"): the main event of each day, the part of the map it is in, in words by country.
 *
 * What is kept is not a picture but what it shows (`doc`): the page draws it with the pieces of the hand-made graphic
 * (src/components/graphics/OutlookGraphic.jsx), at any size. The outlooks from before 24 December 2026 keep their SVG pictures.
 *
 * A day's outlook is renewed by every run that still covers at least half of that day; then it is final, and what was said two days
 * before, the day before and on the day are all kept for the Outlook Archive (days with nothing expected included). For the rest of
 * the day the page shows a newer one (`now`), which the archive does not count.
 *
 * Files (never under the code): <dir>/days/<date>.json (every issue for that day), <dir>/graphics/<date>-d<n>.svg (the old
 * pictures), <dir>/index.json (the archive's list), <dir>/state.json (the run last worked through); Europe's in <dir>/europe/.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { RISKS, fromByte } from '../src/lib/stormRisk.js';
import { decodeRaw } from './tcmArchive/grid.js';
import { riskFrom } from './novaRisk.js';
import { blur, coarsen, drawAreas } from './outlook/shapes.js';
import { MAPS } from './outlook/maps.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const inflate = promisify(zlib.inflate);

/* ── what the outlook means: the numbers below are the whole definition ────────────────────────────────────── */
/* A run whose day maps are the chance at any time in the day, within 40 km (25 miles). */
export const usable = (m) => !!m?.chance?.day;
/* A real chance: outlook/maps.js. */
export const GRAPHIC_FROM = MAPS.uk.from;
export const MIN_AREA_KM2 = MAPS.uk.km2;
/* a hazard is on the graphic from this chance at its highest; lightning always is. Of the storms in air that could make a tornado three
 * in ten are counted as one, as the model's own chance of severe storms counts them (tools/tcm-nova/nova/dangers.py) */
const HAZARDS = [['lightning', 'p_thunder', 0], ['hail', 'p_hail', 0.05], ['wind', 'p_wind_damaging', 0.05], ['rain', 'p_heavy_rain', 0.10], ['tornado', 'p_tornado_env', 0.01, 0.3], ['severe', 'p_severe', 0.15]];
/* the run's own measure of how far its models agree, as the graphic's five steps */
const CONFIDENCE = [[0.85, 'very-high'], [0.75, 'high'], [0.62, 'medium'], [0.5, 'low'], [0, 'very-low']];
const V = 2;                                          // of the making: another number makes the days still open again
const TZ = 'Europe/London', HOUR = 3600e3;

/* ── small tools ────────────────────────────────────────────────────────────────────────────────────────────── */
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
/* write beside, then swap in; a locked file (a synced or scanned folder) is written in place instead */
function writeFile(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try { fs.writeFileSync(tmp, body); fs.renameSync(tmp, file); } catch { try { fs.unlinkSync(tmp); } catch { /* none */ } fs.writeFileSync(file, body); }
}
const F_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const F_WALL = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const ukDate = (d) => F_DATE.format(d);
const addDays = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const weekday = (date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short' }).format(new Date(`${date}T12:00:00Z`));
/** The moment (ms) the UK's clocks show `hour` on `date`. */
export function ukTime(date, hour) {
  const want = Date.parse(`${date}T00:00:00Z`) + hour * HOUR;
  const shown = (t) => { const p = Object.fromEntries(F_WALL.formatToParts(new Date(t)).map((x) => [x.type, x.value])); return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute); };
  const t = want - (shown(want) - want);
  return t - (shown(t) - want);
}
const listWords = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);

/** One stored field (deflated float16, row 0 = south) from the first of the folders that has it, or null. */
async function fieldFrom(name, ...dirs) {
  for (const d of dirs) {
    const f = path.join(d, `${name}.bin`);
    if (fs.existsSync(f)) return decodeRaw(await inflate(await fs.promises.readFile(f)));
  }
  return null;
}
/** The risk (0 to 6.9; 0 off the map) of a day or a time from its folders, or null. */
const OF_BYTE = Float32Array.from({ length: 256 }, (_, b) => (b === 255 ? 0 : fromByte(b)));
function riskOfDir(...dirs) {
  const r = riskFrom(...dirs);
  if (!r) return null;
  const out = new Float32Array(r.bytes.length);
  for (let i = 0; i < out.length; i += 1) out[i] = OF_BYTE[r.bytes[i]];
  return out;
}

/* the highest of each k by k cells */
function highest(field, nx0, ny0, k) {
  const nx = Math.floor(nx0 / k), ny = Math.floor(ny0 / k), out = new Float32Array(nx * ny);
  for (let r = 0; r < ny; r += 1) for (let c = 0; c < nx; c += 1) {
    let m = 0;
    for (let dy = 0; dy < k; dy += 1) for (let dx = 0; dx < k; dx += 1) { const v = field[(r * k + dy) * nx0 + c * k + dx]; if (v > m) m = v; }
    out[r * nx + c] = m;
  }
  return out;
}
/* what the highest `km2` of ground in a mask reaches */
function peakOver(a, mask, cellKm2, km2) {
  const v = [];
  for (let i = 0; i < a.length; i += 1) if (mask[i] && a[i] > 0) v.push(a[i]);
  if (!v.length) return 0;
  v.sort((x, y) => y - x);
  return v[Math.min(v.length - 1, Math.max(0, Math.ceil(km2 / cellKm2) - 1))];
}
/* falling from 1 at `a` to 0 at `b` */
const fade = (d, a, b) => Math.max(0, Math.min(1, (b - d) / (b - a)));

/* ── one day of one run ─────────────────────────────────────────────────────────────────────────────────────── */
const PARTS = [[0, 6, 'in the early hours'], [6, 12, 'in the morning'], [12, 18, 'in the afternoon'], [18, 24, 'in the evening']];
const PAIRS = { '0,1': 'mostly overnight and in the morning', '1,2': 'mostly in the morning and afternoon', '2,3': 'mostly in the afternoon and evening',
  '0,2': 'mostly in the early hours and in the afternoon', '0,3': 'mostly in the early hours and in the evening', '1,3': 'mostly in the morning and in the evening' };

/**
 * The outlook of one day.
 * @param {object} o.grid  the run's grid (manifest.grid)
 * @param {Float32Array} o.risk     the day's risk, 0 to 6.9
 * @param {Float32Array} o.chance   the day's chance of lightning within 25 miles
 * @param {object} o.maps   the day's other maps by name (the hazards' chances, `confidence`), any of them missing
 * @param {object[]} o.times  the times the day is made of: [{ ms, risk, chance }]
 * @param {number} o.leadH  hours from the run to the middle of the day
 * @param {string} o.date   the UK date
 * @param {string} o.region  uk or europe (outlook/maps.js)
 */
export function assess({ grid, risk, chance, maps = {}, times = [], leadH = 0, date, region = 'uk' }) {
  const M = MAPS[region], g = M.geo(grid), n = g.nx * g.ny, km2 = g.cell * g.cell, later = Math.max(0, Math.min(1, (leadH - 30) / 36));
  /* smoothed a little, and more for the later days, whose detail is not real (as the TCM page draws them) */
  const R = blur(coarsen(risk, grid.nx, g), g.nx, g.ny, M.soft[0] + Math.round((later * 8) / g.cell));
  const P = blur(coarsen(chance, grid.nx, g), g.nx, g.ny, M.soft[1] + Math.round((later * 12) / g.cell));
  for (let i = 0; i < n; i += 1) { R[i] *= fade(g.off[i], M.sea[0], M.sea[1]); P[i] *= fade(g.off[i], M.coast, 2 * M.coast); }
  const { areas, shape } = drawAreas(R, g, M.broad);
  /* the part of the map it is about: all of the UK's, of Europe's the part the main event is in */
  let view = M.frame ? M.frame(g, shape, R) : null, land = view ? g.land.map((v, i) => v & view.inside[i]) : g.land;
  const coast = new Uint8Array(n);
  let area = 0;
  for (let i = 0; i < n; i += 1) {
    coast[i] = g.off[i] <= M.shore && (!view || view.inside[i]) ? 1 : 0;
    if (land[i] && P[i] >= M.from) area += km2;
  }
  /* the level that names the day, and the ground on land each has */
  const ground = RISKS.map((_, q) => { const s = shape[q + 1]; let c = 0; if (s) for (let i = 0; i < n; i += 1) if (s[i] && land[i]) c += 1; return c * km2; });
  let level = 0;
  ground.forEach((a, q) => { if (a >= M.km2) level = q + 1; });
  const expected = M.event ? level >= M.level && ground[M.level - 1] >= M.event : level >= M.level && (area >= M.km2 || level >= 2);
  if (!expected && view) { view = null; land = g.land; }              // no event: the highest chance anywhere on the map
  let peak = 0, at = -1;
  for (let i = 0; i < n; i += 1) if (land[i] && P[i] > peak) { peak = P[i]; at = i; }
  const near = at >= 0 ? M.near(g.x0 + ((at % g.nx) + 0.5) * g.cell, g.y0 + (Math.floor(at / g.nx) + 0.5) * g.cell) : null;
  const out = { region, expected, level: expected ? level : 0, area, ground, near, geo: g, peak_pct: Math.min(99, Math.round(100 * peakOver(P, land, km2, M.peak))) };
  if (!expected) return out;

  /* where: the ground of the highest level; where that is the lowest, the part of it with a real chance */
  const main = new Uint8Array(n), wide = new Uint8Array(n), from = Math.min(M.from, 0.6 * peak);
  for (let i = 0; i < n; i += 1) { wide[i] = land[i] && P[i] >= from ? 1 : 0; main[i] = level >= 2 ? shape[level][i] && land[i] : wide[i]; }
  const names = M.named(g, main, P), lower = level >= 2 ? M.named(g, wide, P, names.used) : { words: [] };
  /* Europe: which countries the drawn areas lie on, and where else on the map there is a Marginal or higher risk */
  let lands = null, beyond = [];
  if (view) {
    lands = M.lands(g, shape[1], view.box);
    const rest = new Uint8Array(n), seen = new Set([...names.used, ...(lower.used || [])]);
    let some = 0;
    for (let i = 0; i < n; i += 1) if (shape[2]?.[i] && g.land[i] && !view.inside[i]) { rest[i] = 1; some += km2; }
    if (some >= M.km2) beyond = M.named(g, rest, R, seen).words.slice(0, 3);
  }

  /* the hazards inside the areas, over land and the coasts */
  const inside = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) inside[i] = shape[1]?.[i] && coast[i] ? 1 : 0;
  const hazards = [], top = {};
  for (const [id, f, least, share = 1] of HAZARDS) {
    const a = id === 'lightning' ? P : maps[f] && coarsen(maps[f], grid.nx, g);
    if (!a) continue;
    top[id] = id === 'lightning' ? out.peak_pct / 100 : share * peakOver(a, inside, km2, M.peak);
    if (id === 'lightning' || top[id] >= least) hazards.push({ id, pct: top[id] >= 0.955 ? '>95' : Math.max(1, Math.round(100 * top[id])) });
  }
  /* how sure: the models' agreement over the areas, the likeliest ground counting most */
  let confidence = null;
  if (maps.confidence) {
    const c = coarsen(maps.confidence, grid.nx, g);
    let s = 0, w = 0;
    for (let i = 0; i < n; i += 1) if (inside[i] && c[i] > 0) { s += c[i] * P[i]; w += P[i]; }
    if (w > 0) confidence = CONFIDENCE.find(([x]) => s / w >= x)[1];
  }

  /* when: a stamp every three hours from midnight to midnight, on ground some 8 to 10 km wide */
  const b = M.block, k = b * g.k, nx = Math.floor(grid.nx / k), ny = Math.floor(grid.ny / k), cell8 = (b * g.cell) ** 2, land8 = new Uint8Array(nx * ny), main8 = new Uint8Array(nx * ny);
  for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) for (let q = 0; q < b * b; q += 1) {
    const i = (b * y + g.pad + Math.floor(q / b)) * g.nx + b * x + g.pad + (q % b);
    if (land[i]) land8[y * nx + x] = 1;
    if (main[i]) main8[y * nx + x] = 1;
  }
  const day = highest(risk, grid.nx, grid.ny, k), each = times.map((t) => ({ ms: t.ms, risk: highest(t.risk, grid.nx, grid.ny, k), chance: highest(t.chance, grid.nx, grid.ny, k) }));
  /* the chance over a day is above that of any three hours of it: its hours are raised, place by place, until the highest is the day's */
  for (let i = 0; i < day.length; i += 1) {
    const most = Math.max(0, ...each.map((t) => t.risk[i]));
    if (most > 0 && day[i] > most) for (const t of each) t.risk[i] *= day[i] / most;
  }
  const levelAt = (t) => { let q = 0; for (let l = 1; l <= level; l += 1) { let c = 0; for (let i = 0; i < land8.length; i += 1) if (land8[i] && t.risk[i] >= l) c += 1; if (c * cell8 >= (view ? M.km2 / 2 : M.km2)) q = l; } return q; };
  const hours = [0, 3, 6, 9, 12, 15, 18, 21, 24], stamp = hours.map((h) => {
    const ms = ukTime(date, h), on = each.filter((t) => Math.abs(t.ms - ms) <= 90 * 60e3);
    return { ms, q: on.length ? Math.max(...on.map(levelAt)) : 0, on };
  });
  if (each.length && !stamp.some((s) => s.q === level)) {     // the day's own level belongs to its likeliest hours
    const sum = (s) => Math.max(0, ...s.on.map((t) => t.risk.reduce((a, v, i) => a + (main8[i] ? v : 0), 0)));
    stamp.reduce((a, b) => (sum(b) > sum(a) ? b : a)).q = level;
  }
  const stamps = stamp.map((s, i) => ({ label: String(hours[i] % 24).padStart(2, '0'), day: weekday(addDays(date, hours[i] === 24 ? 1 : 0)), level: s.q ? RISKS[s.q - 1].key : null }));
  /* and in words: the parts of the day that hold most of it */
  const score = PARTS.map(([a, b]) => Math.max(0, ...stamp.filter((_, i) => hours[i] >= a && hours[i] < b).flatMap((s) => s.on.map((t) => t.chance.reduce((q, v, i) => q + (main8[i] ? v : 0), 0)))));
  const most = Math.max(...score), on = score.map((s, i) => (s >= 0.6 * most ? i : -1)).filter((i) => i >= 0);
  const timing = !(most > 0) ? null : on.length === 4 ? 'at any time of the day'
    : on.length === 3 ? `through much of the day, least likely ${PARTS[score.findIndex((s) => s < 0.6 * most)][2]}`
      : on.length === 2 ? PAIRS[on.join(',')] : `mostly ${PARTS[on[0]][2]}`;

  return { ...out, areas, view: view && { box: view.box, lands }, names: names.words, lower: lower.words, beyond, hazards, top, confidence, stamps, timing };
}

/** What the outlook says: { headline, text }. Each sentence stands alone, so the site's other languages can put it in theirs. */
export function words(a) {
  const chance = `The chance of lightning within 25 miles is ${a.peak_pct > 95 ? 'more than 95' : `up to ${a.peak_pct}`}%${a.near ? `, highest near ${a.near.name}` : ''}.`;
  if (!a.expected && a.region === 'europe') {
    return { headline: 'No larger area of thunderstorms expected', text: `No larger area of thunderstorms is expected in Europe. ${chance}` };
  }
  if (!a.expected) {
    return a.peak_pct >= 3 ? { headline: 'Thunderstorms are unlikely', text: `Thunderstorms are unlikely. ${chance}` } : { headline: 'No thunderstorms expected', text: 'No thunderstorms expected.' };
  }
  const L = a.top.lightning, S = a.top.severe || 0, say = a.level === 6 ? 'A major outbreak of severe thunderstorms is possible' : a.level === 5 ? 'Severe thunderstorms are likely'
    : a.level === 4 ? 'Severe thunderstorms are possible in several places' : L >= 0.795 ? 'Thunderstorms are very likely' : L >= 0.395 ? 'Thunderstorms are fairly likely'
      : L >= 0.195 ? 'A few thunderstorms are possible' : 'An isolated thunderstorm is possible';
  const text = [
    `${say}${a.timing ? `, ${a.timing}` : ''}.`,
    `Areas most at risk: ${listWords(a.names)}.`,
    ...(a.lower.length ? [`Lower risk: ${listWords(a.lower)}.`] : []),
    chance,
    ...(a.level >= 4 ? [] : S >= 0.15 ? ['Some storms could be severe.'] : S >= 0.05 ? ['One or two storms could be severe.'] : a.level === 1 ? ['Most places will stay free of thunder.'] : []),
    ...(a.beyond?.length ? [`Also at risk, outside this map: ${listWords(a.beyond)}.`] : []),
  ].join(' ');
  return { headline: `${RISKS[a.level - 1].word} risk of thunderstorms: ${listWords(a.names)}`, text };
}

/** What the graphic shows, for the page to draw (OutlookGraphic.jsx). */
export function docOf(a, { date, made, text }) {
  const at = (x) => Math.round(x * 1000) / 1000;
  let areas = a.areas.map((s) => ({ level: RISKS[s.level - 1].key, rings: s.rings.map((r) => r.map(([x, y]) => a.geo.lonLat(x, y).map(at))) }));
  if (a.view) {                                              // those in or near the part of the map that is shown
    const [w, s, e, n] = a.view.box, dx = 0.6 * (e - w), dy = 0.4 * (n - s);
    areas = areas.filter(({ rings: [r] }) => r.some(([x]) => x > w - dx) && r.some(([x]) => x < e + dx) && r.some(([, y]) => y > s - dy) && r.some(([, y]) => y < n + dy));
  }
  return {
    v: V, kind: 'storm', region: a.region, date, issued: made, until: new Date(ukTime(addDays(date, 1), 0)).toISOString(), view: a.view || null, areas,
    stamps: a.stamps, hazards: a.hazards, confidence: a.confidence, near: a.near && { name: a.near.name, lon: a.near.lon, lat: a.near.lat }, text,
  };
}

/* ── making and keeping ─────────────────────────────────────────────────────────────────────────────────────── */
const SAFE_DAY = /^\d{4}-\d{2}-\d{2}$/;
const RUN_ID = /^(?:main|europe)-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})Z$/;
const initOf = (id) => { const p = RUN_ID.exec(id); return p ? Date.UTC(+p[1], p[2] - 1, +p[3], +p[4], +p[5]) : NaN; };

/* one day of a run, read from its files: what `assess` needs, or null */
async function dayOf(runs, m, date, note) {
  const own = path.join(runs, m.run_id, 'days', date), dirs = note ? [path.join(own, 'whole'), own] : [own];
  const risk = riskOfDir(...dirs), chance = await fieldFrom('p_thunder', ...dirs);
  if (!risk || !chance) return null;
  const maps = {};
  for (const f of [...HAZARDS.slice(1).map((h) => h[1]), 'confidence']) maps[f] = await fieldFrom(f, ...dirs);
  /* the times it is made of: of the hours before the run, the runs' before it */
  const d0 = ukTime(date, 0) - 60e3, d1 = ukTime(date, 24) + 60e3;
  const list = note ? note.parts.map((p) => ({ ms: initOf(p.run) + p.lead * 60e3, dir: path.join(runs, p.run, 'frames', String(p.lead)) }))
    : m.frames.filter((f) => f.valid).map((f) => ({ ms: Date.parse(f.valid), dir: path.join(runs, m.run_id, 'frames', String(f.lead_min)) }));
  const times = [];
  for (const t of list) {
    if (!(t.ms >= d0 && t.ms <= d1)) continue;
    const r = riskOfDir(t.dir), c = await fieldFrom('p_thunder', t.dir);
    if (r && c) times.push({ ms: t.ms, risk: r, chance: c });
  }
  return { grid: m.grid, risk, chance, maps, times, date, leadH: (ukTime(date, 12) - Date.parse(m.init_utc)) / HOUR };
}
/* what is said of each day of a run: [{ date, expected, … }] (in a thread of its own) */
async function sayOf({ region, runs, m, days, made }) {
  const out = [];
  for (const { date, note } of days) {
    const x = await dayOf(runs, m, date, note);
    if (!x) continue;
    const a = assess({ ...x, region }), w = words(a);
    out.push({
      date, expected: a.expected, level: a.expected ? RISKS[a.level - 1].key : null, headline: w.headline, text: w.text, peak_pct: a.peak_pct, peak_near: a.near?.name || null,
      areas: a.names || [], timing: a.timing || null, area_km2: Object.fromEntries(RISKS.map((r, q) => [r.key, Math.round(a.ground[q])])),
      doc: a.expected ? docOf(a, { date, made, text: w.text }) : null,
    });
  }
  return out;
}
if (!isMainThread && workerData?.tcmOutlook) {
  sayOf(workerData.tcmOutlook).then((days) => parentPort.postMessage({ days }), (e) => parentPort.postMessage({ error: e.message }));
}
const inThread = (job) => new Promise((ok, no) => {
  const w = new Worker(fileURLToPath(import.meta.url), { workerData: { tcmOutlook: job } });
  w.once('message', (x) => (x.error ? no(new Error(x.error)) : ok(x.days)));
  w.once('error', no);
  w.once('exit', () => no(new Error('the thread ended early')));
});

/** novaData: the storm model's runs; dir: where the outlooks are kept; whole(m, wait): the whole of the day a run began in
    ({ date, note }, novaDay.js), or null; region: uk or europe (outlook/maps.js). */
export function createOutlook({ novaData, dir, whole = async () => null, log = () => {}, region = 'uk' }) {
  const M = MAPS[region], runs = path.join(novaData, M.product), mine = (id) => RUN_ID.test(id || '') && id.startsWith(`${M.product}-`);
  const dayFile = (date) => path.join(dir, 'days', `${date}.json`);
  const graphicFile = (date, lead) => path.join(dir, 'graphics', `${date}-d${lead}.svg`);
  const newestRun = () => {
    const id = readJson(path.join(runs, 'latest.json'))?.run_id;
    return mine(id) ? id : null;
  };

  /** Work a run through: today and the two days after it. Returns what it did, or why it did nothing. */
  async function build(runId, { now = new Date(), force = false } = {}) {
    const m = readJson(path.join(runs, runId, 'manifest.json'));
    if (!m || (m.status !== 'published' && m.status !== 'degraded')) return { run_id: runId, skipped: 'the run is not published' };
    if (!usable(m)) return { run_id: runId, skipped: 'made before a day map was the chance for the whole day' };
    m.product = M.product;
    const init = Date.parse(m.init_utc), today = ukDate(now), made = now.toISOString(), todo = [], done = [];
    for (let k = 0; k < 3; k += 1) {
      const date = addDays(today, k), dd = (m.days || []).find((d) => d.date === date);
      if (!dd || !dd.fields?.includes('p_thunder')) continue;
      const lead = Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${ukDate(new Date(init))}T12:00:00Z`)) / 864e5);
      if (lead < 0 || lead > 3) continue;
      const covered = (dd.lead_min || []).length, full = Math.round(24 / (m.step_h || 3)), late = covered < full / 2;
      const file = readJson(dayFile(date)) || { date, issues: {} };
      if (late && !file.final && Object.keys(file.issues).length) { file.final = true; writeFile(dayFile(date), JSON.stringify(file)); }
      /* done from this very run already, in this very form? */
      const fromThis = (x) => x?.run_id === runId && x.v === V && (x.run_made || null) === (m.published_utc || null);
      if (!force && [...Object.values(file.issues), file.now].some(fromThis)) continue;
      let note = null;
      if (lead === 0) { try { const w = await whole(m, 60000); note = w?.date === date ? w.note : null; } catch (e) { log(`[tcm-outlook] the whole of ${date}: ${e.message}`); } }
      if (late && !note) continue;                          // a few hours are not a day
      todo.push({ date, lead, note, late, whole_day: !!note || covered >= full - 1 });
    }
    const slim = { run_id: runId, grid: m.grid, init_utc: m.init_utc, frames: m.frames.map((f) => ({ valid: f.valid, lead_min: f.lead_min })) };
    const said = todo.length ? await inThread({ region, runs, m: slim, days: todo.map(({ date, note }) => ({ date, note: note && { parts: note.parts } })), made }) : [];
    for (const { date, lead, late, whole_day } of todo) {
      const x = said.find((s) => s.date === date);
      if (!x) continue;
      const file = readJson(dayFile(date)) || { date, issues: {} };
      const issue = { v: V, lead_day: lead, run_id: runId, run_init_utc: m.init_utc, run_made: m.published_utc || null, made_utc: made, whole_day, ...x, graphic: null };
      if (late) file.now = issue;
      else {
        file.issues[String(lead)] = issue;
        delete file.now;
        file.final = false;
        try { fs.unlinkSync(graphicFile(date, lead)); } catch { /* it had no picture of the old kind */ }
      }
      file.updated_utc = made;
      writeFile(dayFile(date), JSON.stringify(file));
      done.push({ ...issue, late });
    }
    const kept = done.filter((i) => !i.late);
    if (kept.length) {
      const index = readJson(path.join(dir, 'index.json')) || { days: {} };
      for (const i of kept) index.days[i.date] = { expected: i.expected, level: i.level, headline: i.headline, peak_pct: i.peak_pct, made_utc: i.made_utc, lead_day: i.lead_day };
      writeFile(path.join(dir, 'index.json'), JSON.stringify(index));
    }
    writeFile(path.join(dir, 'state.json'), JSON.stringify({ v: V, run_id: runId, run_made: m.published_utc || null, checked_utc: now.toISOString(), made: done.length }));
    if (done.length) log(`[tcm-outlook] ${runId}: ${done.map((i) => `${i.date} ${i.expected ? i.level : 'nothing'}`).join(', ')}`);
    return { run_id: runId, made: done.length, days: done.map((i) => i.date) };
  }

  /** The newest run, when it has not been worked through yet. A run made again under the same id (a new engine re-runs
      the current cycle) counts as new: its manifest carries the time it was published. One at a time. */
  let busy = null, failed = null;
  async function check(now = new Date()) {
    if (busy) return busy;
    const id = newestRun();
    if (!id) return { skipped: 'no Main Run' };
    if (failed?.id === id && now - failed.at < 5 * 60e3) return { run_id: id, skipped: 'it failed a moment ago' };
    const state = readJson(path.join(dir, 'state.json'));
    if (state?.run_id === id && state.v === V && (state.run_made || null) === (readJson(path.join(runs, id, 'manifest.json'))?.published_utc || null)) return { run_id: id, skipped: 'done already' };
    busy = build(id, { now }).catch((e) => { log(`[tcm-outlook] ${id}: ${e.message}`); failed = { id, at: now }; return { run_id: id, error: e.message }; }).finally(() => { busy = null; });
    return busy;
  }

  /* what the page shows for a day: the newest one made for it */
  const current = (file) => {
    const leads = Object.keys(file?.issues || {}).map(Number).sort((a, b) => a - b);
    const x = file?.now || (leads.length ? file.issues[String(leads[0])] : null);
    return x && { ...x, final: !!file.final };
  };
  function latest(now = new Date()) {
    const today = ukDate(now), days = [];
    for (let k = 0; k < 3; k += 1) {
      const date = addDays(today, k), cur = current(readJson(dayFile(date)));
      days.push(cur || { date, missing: true });
    }
    const state = readJson(path.join(dir, 'state.json'));
    const m = newestRun() ? readJson(path.join(runs, newestRun(), 'manifest.json')) : null;
    return {
      days, run_id: state?.run_id || null, checked_utc: state?.checked_utc || null,
      region, waiting: days.every((d) => d.missing), waiting_for_model: !!m && !usable(m), from_pct: Math.round(M.from * 100), from_km2: M.event || M.km2,
    };
  }
  function archive() {
    const index = readJson(path.join(dir, 'index.json')) || { days: {} };
    return Object.entries(index.days).map(([date, v]) => ({ date, ...v })).sort((a, b) => (a.date < b.date ? 1 : -1));
  }
  const day = (date) => (SAFE_DAY.test(date) ? readJson(dayFile(date)) : null);
  return { build, check, latest, archive, day, graphicFile };
}

/** Routes under /api/tcm-outlook. `schedule: false` (tests, the preview) makes nothing on a clock; `now` (tests) sets the clock. */
export function mountTcmOutlook(app, opts = {}) {
  const novaData = opts.novaData || process.env.NOVA_DATA || (fs.existsSync('D:/') ? 'D:/TCM-NOVA/data' : path.join(here, 'data', 'tcm-nova'));
  const dir = opts.dir || process.env.TCM_OUTLOOK_DIR || path.join(novaData, '..', 'outlook');
  const given = { novaData, whole: opts.whole, log: opts.log || console.log };
  const o = createOutlook({ ...given, dir }), eu = createOutlook({ ...given, dir: path.join(dir, 'europe'), region: 'europe' });
  const of = (req) => (req.query?.region === 'europe' ? eu : o);
  const clock = opts.now || (() => new Date());
  const look = (x) => x.check(clock()).catch((e) => ({ error: e.message }));
  app.get('/api/tcm-outlook/latest', async (req, res) => {
    /* a run that arrived since the last look is worked through first, unless that takes long */
    await Promise.race([look(of(req)), new Promise((ok) => { setTimeout(ok, opts.wait ?? 5000).unref?.(); })]);
    res.set('Cache-Control', 'no-store');
    res.json(of(req).latest(clock()));
  });
  app.get('/api/tcm-outlook/days', (req, res) => { res.set('Cache-Control', 'no-store'); res.json({ days: of(req).archive() }); });
  app.get('/api/tcm-outlook/day/:date', (req, res) => {
    const d = of(req).day(req.params.date);
    if (!d) return res.status(404).json({ error: 'No outlook was made for that day' });
    res.set('Cache-Control', 'no-store');
    return res.json(d);
  });
  app.get('/api/tcm-outlook/graphic/:name', (req, res) => {
    const mt = /^(\d{4}-\d{2}-\d{2})-d([0-3])\.svg$/.exec(req.params.name);
    const f = mt && o.graphicFile(mt[1], mt[2]);
    if (!f || !fs.existsSync(f)) return res.status(404).json({ error: 'No graphic was made for that day' });
    res.set({ 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'no-cache' });
    return fs.createReadStream(f).pipe(res);
  });
  if (opts.schedule !== false) {
    const both = () => look(o).then(() => look(eu));
    setTimeout(both, 20000).unref?.();
    setInterval(both, 120000).unref?.();
  }
  return o;
}
