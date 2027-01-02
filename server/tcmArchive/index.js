/**
 * TCM Archive — every TCM NOVA run, kept after the TCM page has moved on.
 *
 * The NOVA mirror (tcmNova.js) keeps about a week of Main Runs, for the UK and for Europe, and two
 * days of Hyper-Short whole. This keeps each published run (of Hyper-Short, made every quarter of
 * an hour, the first of each hour) for good, from the moment it is published, in its own folder on
 * the same drive. The TCM page's list of earlier runs goes on into these (src/lib/novaRuns.js):
 *
 *   D:/MyWeatherUK-data/tcm-archive/{main,europe,hyper}/<run id>/
 *     manifest.json            the run's manifest, trimmed to the fields kept here
 *     frames/<lead>/<field>.bin, days/<date>/<field>.bin, summary/max_<field>.bin
 *
 * Only the hazard fields (and a few ingredients for the Main Run) are kept: a whole Hyper-Short
 * run is over 100 MB, its hazards about half of that. The files are hard links to NOVA's own, so a run
 * costs nothing extra until NOVA deletes its copy, and then only what is kept here. When the
 * drive gets low the oldest Hyper-Short runs go first, then Europe's, then the oldest Main Runs.
 *
 * Runs are listed here once they are a day old. The archive also verifies each finished day: the
 * Main Run's whole-day thunderstorm risk against the strikes recorded that day (verify.js), and that
 * of the run for Europe (verifyEurope.js).
 *
 * The archive is open to everyone while TCM NOVA's own page stays admin-only, so a visitor only
 * ever gets what is no longer a forecast: runs a day old or more (the ones the TCM page has let
 * go), and of a younger run only its summary of a day that has already ended. Admins get all of it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { userFromRequest } from '../auth.js';
import { levelsOf, withLevels } from '../novaLevels.js';
import { riskFrom, sendRisk, withRisk } from '../novaRisk.js';
import { placeOf } from '../hyperPlace.js';
import { NAMES_DAY_KM2 } from '../../src/lib/stormRisk.js';
import { inArea } from '../../src/lib/novaAreas.js';
import { createVerifier } from './verify.js';
import { createEuropeVerifier } from './verifyEurope.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const NOVA = process.env.NOVA_DATA || (fs.existsSync('D:/') ? 'D:/TCM-NOVA/data' : path.join(here, '..', 'data', 'tcm-nova'));
export const ROOT = process.env.TCM_ARCHIVE || (fs.existsSync('D:/') ? 'D:/MyWeatherUK-data/tcm-archive' : path.join(here, '..', 'data', 'tcm-archive'));

const PRODUCTS = ['main', 'europe', 'hyper'];
const SAFE_ID = /^(main|europe|hyper)-\d{8}T\d{4}Z$/;
const SAFE_DAY = /^\d{4}-\d{2}-\d{2}$/;
const SAFE_MONTH = /^\d{4}-\d{2}$/;
const SAFE_FIELD = /^[a-z0-9_]{1,40}$/;
/** A run is listed in the archive once it is this old; the TCM page shows the younger ones. */
export const ARCHIVE_AGE_MS = 24 * 3600e3;
const PASS_MS = 10 * 60e3;
/* below this the oldest runs make room: an eighth of the drive, 120 GB of a big one. (It was 120 GB on any drive, more than
   the Oracle server has free at all: every run there would have gone at a month old.) */
export const leastFree = (total) => Math.min(120 * 2 ** 30, total / 8);

/* what is kept of each product */
export const KEEP = {
  main: ['p_thunder', 'p_lightning', 'p_hail_any', 'p_hail', 'p_hail_sig', 'p_wind_damaging', 'p_downburst', 'p_supercell',
    'p_tornado_env', 'p_heavy_rain', 'p_severe', 'p_initiation', 'uncertainty', 'confidence', 'flash_density', 'precip',
    'precip_accum', 'mu_cape', 'shear_0_6km', 'gust_max'],
  europe: ['p_thunder', 'p_lightning', 'p_hail_any', 'p_hail', 'p_hail_sig', 'p_wind_damaging', 'p_downburst', 'p_supercell',
    'p_tornado_env', 'p_heavy_rain', 'p_severe', 'p_initiation', 'uncertainty', 'confidence', 'flash_density', 'precip',
    'precip_accum', 'ingredients', 'mu_cape', 'shear_0_6km', 'gust_max'],
  /* `reel` and `seen_…` are its moving rain (nova/hyper/reel.py): some 4 MB a run, and the run plays as it did */
  hyper: ['p_thunder', 'p_lightning', 'p_hail', 'p_hail_sig', 'p_wind_damaging', 'p_tornado_env', 'p_heavy_rain',
    'p_severe', 'p_rain', 'precip', 'reel', 'seen_60', 'seen_45', 'seen_30', 'seen_15'],
};

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
/* The pass reads without blocking: the runs sit on an external hard drive that can take seconds a file
   when it is busy, and a synchronous read holds up every page of the site meanwhile (one pass of
   synchronous reads froze the site for 49 s on 12 Nov 2026). */
const readJsonAsync = async (f) => { try { return JSON.parse(await fs.promises.readFile(f, 'utf8')); } catch { return null; } };
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o && o[k] !== undefined).map((k) => [k, o[k]]));

/* ── London calendar days ── */
function londonParts(ms) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(ms));
  const g = (t) => Number(f.find((p) => p.type === t).value);
  return { y: g('year'), mo: g('month'), d: g('day'), h: g('hour'), mi: g('minute') };
}
export const londonDay = (ms) => { const p = londonParts(ms); return `${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`; };
/** UTC instants of 00:00 and 24:00 London time on a London day. */
export function londonDayBounds(day) {
  const start = (iso) => {
    const guess = Date.parse(`${iso}T00:00:00Z`);
    for (const back of [0, 1, 2]) {
      const t = guess - back * 3600e3;
      const p = londonParts(t);
      if (p.h === 0 && p.mi === 0) return t;
    }
    return guess;
  };
  const next = new Date(Date.parse(`${day}T12:00:00Z`) + 86400e3).toISOString().slice(0, 10);
  return [start(day), start(next)];
}

/* ── the archive on disk ── */

/** What identifies the published version of a source run (a re-run is published under the same id). */
async function sourceStamp(dir) {
  try { return await fs.promises.readFile(path.join(dir, '.release-asset'), 'utf8'); } catch { /* a local run */ }
  try { return `local|${(await fs.promises.stat(path.join(dir, 'manifest.json'))).mtimeMs}`; } catch { return null; }
}

/** Hard-link `from` to `to` (a copy where links are not possible); false when `from` is missing. */
async function place(from, to) {
  await fs.promises.mkdir(path.dirname(to), { recursive: true });
  try {
    await fs.promises.link(from, to);
  } catch (e) {
    if (e.code === 'ENOENT') return false;
    if (e.code === 'EEXIST') return true;
    try { await fs.promises.copyFile(from, to); } catch (e2) { if (e2.code === 'ENOENT') return false; throw e2; }
  }
  return true;
}

/** The run's manifest as the archive keeps it: only the kept fields, and where it came from. */
export function trimManifest(m, keep, stamp) {
  const own = (x) => (x.areas ? { areas: Object.fromEntries(Object.entries(x.areas).map(([k, a]) => [k, pick(a, keep)])) } : null);        // each area's highest values (src/lib/novaAreas.js)
  return {
    ...m,
    ...(m.reel && !keep.includes('reel') ? { reel: undefined, seen: undefined } : {}),
    fields: pick(m.fields, keep),
    frames: (m.frames || []).map((f) => ({ ...f, stats: pick(f.stats, keep), ...own(f) })),
    days: (m.days || []).map((d) => ({ ...d, fields: (d.fields || []).filter((x) => keep.includes(x)), stats: pick(d.stats, keep), ...own(d) })),
    archive: { stamp, archived_utc: new Date().toISOString(), fields: keep },
  };
}

/** The runs of a product to keep, given the ids there are and those already kept: all of the Main Runs, and of
    Hyper-Short the first of each hour (exported for tests). */
export function worthKeeping(product, ids, kept = []) {
  const runs = [...new Set(ids)].sort();
  if (product !== 'hyper') return runs;
  const hours = new Map();
  for (const n of [...kept].sort()) if (!hours.has(n.slice(0, -3))) hours.set(n.slice(0, -3), n);
  for (const n of runs) if (!hours.has(n.slice(0, -3))) hours.set(n.slice(0, -3), n);
  return runs.filter((n) => hours.get(n.slice(0, -3)) === n);
}

/** Keeps run `id` if it is published and not yet kept in this version; its trimmed manifest when it was. */
async function archiveRun(product, id) {
  const src = path.join(NOVA, product, id);
  /* the stamp first: a few bytes where a manifest is ~300 kB, and most passes find nothing new */
  const stamp = await sourceStamp(src);
  if (!stamp || stamps[product].get(id) === stamp) return null;
  const m = await readJsonAsync(path.join(src, 'manifest.json'));
  if (!m || !['published', 'degraded'].includes(m.status) || m.run_id !== id) return null;
  const dst = path.join(ROOT, product, id);
  const kept = await readJsonAsync(path.join(dst, 'manifest.json'));
  if (kept?.archive?.stamp === stamp) { remember(product, id, kept); return null; }

  const keep = KEEP[product].filter((f) => m.fields?.[f]);
  const tmp = path.join(ROOT, product, `.tmp-${id}`);
  await fs.promises.rm(tmp, { recursive: true, force: true });
  for (const f of m.frames || []) {
    for (const field of keep) await place(path.join(src, 'frames', String(f.lead_min), `${field}.bin`), path.join(tmp, 'frames', String(f.lead_min), `${field}.bin`));
  }
  for (const d of m.days || []) {
    if (!SAFE_DAY.test(d.date)) continue;
    for (const field of (d.fields || []).filter((x) => keep.includes(x))) {
      await place(path.join(src, 'days', d.date, `${field}.bin`), path.join(tmp, 'days', d.date, `${field}.bin`));
    }
  }
  for (const field of keep) await place(path.join(src, 'summary', `max_${field}.bin`), path.join(tmp, 'summary', `max_${field}.bin`));
  /* the mirror swaps a re-published run in whole; if that happened while we were reading, try again next time */
  if ((await sourceStamp(src)) !== stamp) { await fs.promises.rm(tmp, { recursive: true, force: true }); return null; }
  const trimmed = trimManifest(m, keep, stamp);
  await fs.promises.writeFile(path.join(tmp, 'manifest.json'), JSON.stringify(trimmed));
  await fs.promises.rm(dst, { recursive: true, force: true });
  await fs.promises.rename(tmp, dst);
  return trimmed;
}

/* ── the index: one line per archived run, kept in memory ── */
const index = { main: new Map(), europe: new Map(), hyper: new Map() };
/* which published version of each run is kept, so a pass need not read a manifest to know */
const stamps = { main: new Map(), europe: new Map(), hyper: new Map() };
let indexReady = Promise.resolve();

function summarise(run) {
  const m = inArea(run, 'europe');                 // of Europe's runs what they said for Europe, not for the Sahel
  const peak = (f) => Math.max(0, ...(m.frames || []).map((x) => x.stats?.[f]?.max ?? 0));
  return {
    run_id: m.run_id, product: m.product, status: m.status, engine_version: m.engine_version,
    init_utc: m.init_utc, init_local: m.init_local, horizon_h: m.horizon_h, frames: m.frames?.length || 0,
    resolution_m: m.resolution_m, chance: !!m.chance?.day, peak: { p_thunder: peak('p_thunder'), p_lightning: peak('p_lightning') },
    days: (m.days || []).map((d) => ({ date: d.date, complete: d.complete !== false, p_thunder: d.stats?.p_thunder?.max ?? null, p_lightning: d.stats?.p_lightning?.max ?? null, has_lightning: (d.fields || []).includes('p_lightning') })),
  };
}
/** Puts a kept run's manifest in the index (or takes the run out of it, for null). */
function remember(product, id, m) {
  if (m) { index[product].set(id, summarise(m)); stamps[product].set(id, m.archive?.stamp ?? null); }
  else { index[product].delete(id); stamps[product].delete(id); }
}
/* read in the background at start: the lists fill in over the first seconds */
async function loadIndex() {
  for (const product of PRODUCTS) {
    index[product].clear();
    stamps[product].clear();
    let names = [];
    try { names = await fs.promises.readdir(path.join(ROOT, product)); } catch { /* nothing yet */ }
    for (const n of names) {
      if (SAFE_ID.test(n) && n.startsWith(`${product}-`)) remember(product, n, await readJsonAsync(path.join(ROOT, product, n, 'manifest.json')));
    }
  }
}
const isOld = (r, now = Date.now()) => now - Date.parse(r.init_utc) >= ARCHIVE_AGE_MS;
/** The archive's runs of `product`, newest first; `all` includes those still on the TCM page. */
export function archivedRuns(product, { all = false } = {}) {
  const now = Date.now();
  return [...index[product].values()].filter((r) => all || isOld(r, now)).sort((a, b) => b.init_utc.localeCompare(a.init_utc));
}
export const archivedManifest = (product, id) => (SAFE_ID.test(id) && id.startsWith(`${product}-`) && index[product].has(id)
  ? readJson(path.join(ROOT, product, id, 'manifest.json')) : null);

/** The Main Run (or the run of another product) that forecast `day` a day ahead: the newest initialised before
    the day began with the whole day in it; failing that, the first one made on the day itself. */
export function dayAheadRun(day, product = 'main') {
  const [t0, t1] = londonDayBounds(day);
  const covering = archivedRuns(product, { all: true }).filter((r) => r.days.some((d) => d.date === day && d.has_lightning));
  const before = covering.find((r) => Date.parse(r.init_utc) <= t0 && r.days.find((d) => d.date === day).complete);
  if (before) return { run: before, same_day: false };
  const during = covering.filter((r) => Date.parse(r.init_utc) < t1).sort((a, b) => a.init_utc.localeCompare(b.init_utc))[0];
  return during ? { run: during, same_day: true } : null;
}

/* the risk level that names a day of a kept Main Run: worked out once, from its two maps */
const levels = new Map();
async function dayLevel(run, date) {
  const k = `${run.run_id}|${stamps.main.get(run.run_id)}|${date}`;
  if (!levels.has(k)) {
    let n = null;
    try {
      const r = riskFrom(path.join(ROOT, 'main', run.run_id, 'days', date));
      if (r) n = r.cells.filter((c) => (c * run.resolution_m ** 2) / 1e6 >= NAMES_DAY_KM2.main).length;
    } catch { /* not kept, or being replaced */ }
    levels.set(k, n);
    await new Promise((ok) => { setImmediate(ok); });          // a month of them would hold the site up
  }
  return levels.get(k);
}

/* ── housekeeping ── */
/** Whether a run is old enough to make room: over a month; when the drive is nearly full, ten days for the Hyper-Short
    (24 runs a day, some 40 GB a month). */
export const mayGo = (product, age, free, least) => age >= (product === 'hyper' && free < least / 2 ? 10 : 30) * 86400e3;
async function makeRoom() {
  let free, least;
  try { const s = await fs.promises.statfs(ROOT); free = s.bavail * s.bsize; least = leastFree(s.blocks * s.bsize); } catch { return; }
  for (const product of ['hyper', 'europe', 'main']) {
    const oldest = archivedRuns(product, { all: true }).reverse();
    while (free < least && oldest.length > 1) {
      const r = oldest.shift();
      if (!mayGo(product, Date.now() - Date.parse(r.init_utc), free, least)) break;
      await fs.promises.rm(path.join(ROOT, product, r.run_id), { recursive: true, force: true });
      remember(product, r.run_id, null);
      console.warn(`[tcm-archive] drive low: removed ${r.run_id}`);
      try { const s = await fs.promises.statfs(ROOT); free = s.bavail * s.bsize; } catch { return; }
    }
  }
}

let state = { last: null, error: null, added: 0, running: false };
let passing = null;
async function pass(verifiers) {
  state.running = true;
  let added = 0;
  try {
    await indexReady;
    for (const product of PRODUCTS) {
      await fs.promises.mkdir(path.join(ROOT, product), { recursive: true });
      let names = [];
      try { names = await fs.promises.readdir(path.join(NOVA, product)); } catch { continue; }
      const there = names.filter((n) => SAFE_ID.test(n) && n.startsWith(`${product}-`));
      for (const id of worthKeeping(product, there, index[product].keys())) {
        const kept = await archiveRun(product, id);
        if (kept) { remember(product, id, kept); added += 1; }
      }
      for (const n of await fs.promises.readdir(path.join(ROOT, product))) {
        if (n.startsWith('.tmp-')) await fs.promises.rm(path.join(ROOT, product, n), { recursive: true, force: true });
      }
    }
    await makeRoom();
    for (const v of verifiers) await v.warm();
    state = { last: new Date().toISOString(), error: null, added, running: false };
    if (added) console.log(`[tcm-archive] archived ${added} run${added > 1 ? 's' : ''}`);
  } catch (e) {
    state = { ...state, last: new Date().toISOString(), error: String(e.message || e), running: false };
    console.warn(`[tcm-archive] pass failed: ${e.message}`);
  }
}
const runPass = (verifiers) => { if (!passing) passing = pass(verifiers).finally(() => { passing = null; }); return passing; };

/* ── HTTP ── */
function sendBin(res, file, dtype) {
  if (!fs.existsSync(file)) return res.status(404).json({ error: 'not in the archive' });
  res.set({ 'Content-Type': 'application/octet-stream', 'X-Nova-Dtype': dtype || 'float16', 'Cache-Control': 'private, max-age=86400, immutable' });
  return fs.createReadStream(file).pipe(res);
}

export function mountTcmArchive(app, { lightning, schedule = true } = {}) {
  fs.mkdirSync(ROOT, { recursive: true });
  indexReady = loadIndex().catch((e) => console.warn(`[tcm-archive] could not read the archive: ${e.message}`));
  const verifier = createVerifier({ root: ROOT, lightning, dayAheadRun, archivedRuns, archivedManifest, londonDayBounds });
  const forEurope = createEuropeVerifier({ root: ROOT, lightning, dayAheadRun, archivedRuns, londonDayBounds });
  const verifiers = [verifier, forEurope];
  const isAdmin = (req) => userFromRequest(req)?.role === 'admin';
  /* a run a visitor may open: a day old, or anything for an admin */
  const openTo = (req, m) => !!m && (isOld(m) || isAdmin(req));

  const prod = (req, res) => {
    if (PRODUCTS.includes(req.params.product)) return req.params.product;
    res.status(400).json({ error: `product must be one of ${PRODUCTS.join(', ')}` });
    return null;
  };

  /* the runs kept are read from the disk at a start, which takes some seconds: an answer waits for it, or the pages said there was nothing there */
  app.use('/api/tcm-archive', (req, res, next) => { indexReady.then(() => next()); });

  app.get('/api/tcm-archive/status', async (req, res) => {
    let free = null;
    try { const s = await fs.promises.statfs(ROOT); free = s.bavail * s.bsize; } catch { /* unknown */ }
    const of = (p) => { const r = archivedRuns(p); return { runs: r.length, newest: r[0]?.init_utc || null, oldest: r.at(-1)?.init_utc || null }; };
    res.json({ age_h: ARCHIVE_AGE_MS / 3600e3, main: of('main'), europe: of('europe'), hyper: of('hyper'), free_gb: free == null ? null : Math.round(free / 2 ** 30), pass: state });
  });

  /* each London day of a month: how many runs were made, and how the day-ahead Main Run saw it */
  app.get('/api/tcm-archive/calendar', async (req, res) => {
    const month = SAFE_MONTH.test(req.query.month || '') ? req.query.month : londonDay(Date.now()).slice(0, 7);
    const days = new Map();
    for (const p of PRODUCTS) {
      for (const r of archivedRuns(p)) {
        const d = londonDay(Date.parse(r.init_utc));
        if (!d.startsWith(month)) continue;
        if (!days.has(d)) days.set(d, { date: d, main: 0, europe: 0, hyper: 0 });
        days.get(d)[p] += 1;
      }
    }
    for (const d of days.values()) {
      const da = dayAheadRun(d.date);
      const s = da?.run.days.find((x) => x.date === d.date);
      d.outlook = s ? { run_id: da.run.run_id, same_day: da.same_day, p_thunder: s.p_thunder, p_lightning: s.p_lightning, level: await dayLevel(da.run, d.date) } : null;
    }
    const all = new Set();
    for (const p of PRODUCTS) for (const r of archivedRuns(p)) all.add(londonDay(Date.parse(r.init_utc)).slice(0, 7));
    res.json({ month, months: [...all].sort().reverse(), days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)) });
  });

  app.get('/api/tcm-archive/:product/runs', (req, res) => {
    const p = prod(req, res); if (!p) return;
    let runs = archivedRuns(p);
    if (SAFE_DAY.test(req.query.date || '')) runs = runs.filter((r) => londonDay(Date.parse(r.init_utc)) === req.query.date);
    else if (SAFE_MONTH.test(req.query.month || '')) runs = runs.filter((r) => londonDay(Date.parse(r.init_utc)).startsWith(req.query.month));
    /* ?brief: only what a list to pick a run from needs (the whole of Hyper-Short's is some 140 kB) */
    if (req.query.brief != null) runs = runs.map((r) => pick(r, ['run_id', 'status', 'init_utc', 'chance']));
    res.json({ product: p, runs });
  });

  app.get('/api/tcm-archive/:product/runs/:id', async (req, res) => {
    const p = prod(req, res); if (!p) return;
    const m = archivedManifest(p, req.params.id);
    if (!openTo(req, m)) { res.status(404).json({ error: 'no such run in the archive' }); return; }
    const dir = path.join(ROOT, p, m.run_id), levels = await levelsOf(m, dir).catch(() => null);        // each time named as on the pages of the runs of today
    res.json(withLevels(withRisk(m, dir), levels));
  });

  /* a place in a Hyper-Short run, as /api/nova gives it for the runs of the last two days */
  app.get('/api/tcm-archive/hyper/runs/:id/point', async (req, res) => {
    const m = archivedManifest('hyper', req.params.id), lat = parseFloat(req.query.lat), lon = parseFloat(req.query.lon);
    if (!openTo(req, m)) return res.status(404).json({ error: 'no such run in the archive' });
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return res.status(400).json({ error: 'give lat and lon' });
    try {
      const d = await placeOf(path.join(ROOT, 'hyper', m.run_id), m, lat, lon);
      if (!d) return res.status(416).json({ error: 'off the map of this run' });
      res.set('Cache-Control', 'private, max-age=86400');
      return res.json(d);
    } catch (e) { return res.status(500).json({ error: e.message }); }
  });

  app.get('/api/tcm-archive/:product/runs/:id/frame/:lead/:field', (req, res) => {
    const p = prod(req, res); if (!p) return;
    const { id, lead, field } = req.params;
    const m = archivedManifest(p, id);
    if (!openTo(req, m)) return res.status(404).json({ error: 'no such run in the archive' });
    const at = m.frames.find((f) => String(f.lead_min) === lead);
    if (field === 'risk' && at && !m.fields.risk) return sendRisk(res, `${id}|${m.published_utc}`, 'private, max-age=86400, immutable', ...[at.lead_min, at.env_lead].filter(Number.isInteger).map((l) => path.join(ROOT, p, id, 'frames', String(l))));
    if (!SAFE_FIELD.test(field) || !m.fields[field] || !at) return res.status(404).json({ error: 'no such field or frame' });
    return sendBin(res, path.join(ROOT, p, id, 'frames', lead, `${field}.bin`), m.fields[field]);
  });

  app.get('/api/tcm-archive/:product/runs/:id/day/:date/:field', (req, res) => {
    const p = prod(req, res); if (!p) return;
    const { id, date, field } = req.params;
    const m = archivedManifest(p, id);
    const d = m?.days?.find((x) => x.date === date);
    const risk = field === 'risk' && d?.fields.includes('p_thunder') && !d.fields.includes('risk');
    if (!d || !SAFE_DAY.test(date) || !SAFE_FIELD.test(field) || !(risk || d.fields.includes(field))) return res.status(404).json({ error: 'no such day or field' });
    /* a younger run's day only once that day is over: what it said, not what is still to come */
    if (!openTo(req, m) && londonDayBounds(date)[1] > Date.now()) return res.status(404).json({ error: 'no such day or field' });
    if (risk) return sendRisk(res, `${id}|${m.published_utc}`, 'private, max-age=86400, immutable', path.join(ROOT, p, id, 'days', date));
    return sendBin(res, path.join(ROOT, p, id, 'days', date, `${field}.bin`), 'float16');
  });

  /* verification: every finished day, and one day in full; of the UK, or of Europe (?area=europe) */
  const ofEurope = (req) => req.query.area === 'europe';
  /* the day asked for, once it is over */
  const overDay = (req, res) => {
    const { date } = req.params;
    if (!SAFE_DAY.test(date)) res.status(400).json({ error: 'date must be YYYY-MM-DD' });
    else if (londonDayBounds(date)[1] > Date.now()) res.status(404).json({ error: 'that day has not finished' });
    else return date;
    return null;
  };
  const answer = (fn) => (req, res, next) => { fn(req, res).catch(next); };
  app.get('/api/tcm-archive/verification', answer(async (req, res) => {
    const days = ofEurope(req) ? await forEurope.list() : verifier.list();
    res.set('Cache-Control', 'no-cache');
    res.json({ days });
  }));
  app.get('/api/tcm-archive/verification/:date', answer(async (req, res) => {
    const date = overDay(req, res); if (!date) return undefined;
    const run = SAFE_ID.test(req.query.run || '') ? req.query.run : null;
    const v = ofEurope(req) ? await forEurope.day(date, run) : verifier.day(date, run);
    return v ? res.json(v) : res.status(404).json({ error: 'no run in the archive forecast that day' });
  }));
  /* the lightning of one of Europe's days as it is drawn (?size=small: on the day's card) */
  app.get('/api/tcm-archive/verification/:date/strikes', answer(async (req, res) => {
    const date = overDay(req, res); if (!date) return undefined;
    const s = ofEurope(req) ? await forEurope.strikes(date, req.query.size) : null;
    if (!s) return res.status(404).json({ error: 'no strikes kept for that day' });
    res.set({ 'Content-Type': 'application/octet-stream', 'Cache-Control': `private, max-age=${s.settled ? 86400 : 300}` });
    return res.end(s.buf);
  }));

  if (schedule) {
    setTimeout(() => runPass(verifiers), 20e3);
    setInterval(() => runPass(verifiers), PASS_MS);
    indexReady.then(() => console.log(`[tcm-archive] keeping TCM NOVA runs in ${ROOT} (${index.main.size} Main, ${index.europe.size} for Europe, ${index.hyper.size} Hyper-Short so far)`));
  }
  return { pass: () => runPass(verifiers) };
}
