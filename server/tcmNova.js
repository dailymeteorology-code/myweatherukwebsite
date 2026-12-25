/**
 * TCM NOVA — run scheduler and data API.
 *
 * Three products, kept apart end to end (separate directories, routes and jobs):
 *   main   TCM Main Run   2 km, 03/09/15/21 Europe/London, AWS multi-model blend
 *   europe TCM NOVA Europe  the whole continent on 10 km, at the Main Run's times, with an index of its own
 *   hyper  TCM Hyper-Short 1.5 km, for every radar picture (15 min), 24 h ahead: radar, lightning, latest UKV
 *
 * and beside the first two the runs made from them every hour, for every half hour and hour ahead (novaHours.js): mainh, europeh.
 * The pages ask for those with ?hourly on /latest and /runs, and get the full runs where there is none.
 *
 * The forecasts are made by the Python package in tools/tcm-nova; this file only
 * starts those jobs on the clock and serves what they have PUBLISHED. Data lives
 * on the external drive (D:/TCM-NOVA/data) unless NOVA_DATA says otherwise.
 *
 * Every data route names its product, and a run id is checked against that
 * product, so a Main Run frame can never be served as Hyper-Short or vice versa.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { requireAdmin } from './auth.js';
import { releaseAssets } from './githubReleases.js';
import { placeOf } from './hyperPlace.js';
import { wholeDays } from './novaDay.js';
import { FULL, HOURLY, joined, mapBetween } from './novaHours.js';
import { levelsOf, withLevels } from './novaLevels.js';
import { sendRisk, withRisk } from './novaRisk.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.resolve(here, '..', 'tools', 'tcm-nova');
const DATA = process.env.NOVA_DATA
  || (fs.existsSync('D:/') ? 'D:/TCM-NOVA/data' : path.join(here, 'data', 'tcm-nova'));
const PY = process.env.NOVA_PYTHON || (() => {
  const g = path.resolve(here, '..', '..', 'ukv-platform', '.venv', 'Scripts', 'python.exe');
  return fs.existsSync(g) ? g : 'python';
})();

export const PRODUCTS = {
  main: { module: 'nova.main_run', cycles: ['03:00', '09:00', '15:00', '21:00'], timeoutMin: 300 },
  europe: { module: 'nova.europe.run', cycles: ['03:00', '09:00', '15:00', '21:00'], timeoutMin: 300 },
  hyper: { module: 'nova.hyper.run', everyMinutes: 15, timeoutMin: 14, noInit: true },
  /* nightly learning: verify the day just ended, retrain weights, recalibrate, write the report */
  learning: { module: 'nova.learn', cycles: ['00:00'], timeoutMin: 240, noInit: true },
};
const SHOWN = ['main', 'europe', 'hyper', 'mainh', 'europeh'];           // the products with runs to show
const SAFE_ID = /^(mainh?|europeh?|hyper)-\d{8}T\d{4}Z$/;
const SAFE_DAY = /^\d{4}-\d{2}-\d{2}$/;
const SAFE_FIELD = /^[a-z0-9_]{1,40}$/;

/** JSON as Python writes it, where a number that is none is NaN or Infinity: null here (until 25 December 2026 one such
 *  number hid the learning's report of a whole day). */
export function parseJson(text) {
  try { return JSON.parse(text); } catch { return JSON.parse(text.replace(/"(?:[^"\\]|\\.)*"|-?\b(?:NaN|Infinity)\b/g, (x) => (x[0] === '"' ? x : 'null'))); }
}
const readJson = (f) => { try { return parseJson(fs.readFileSync(f, 'utf8')); } catch { return null; } };

/* ── schedule maths (exported for tests) ──────────────────────────────────── */

/** Wall-clock parts of a UTC instant in Europe/London. */
export function londonParts(d) {
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d);
  const g = (t) => Number(f.find((p) => p.type === t).value);
  return { y: g('year'), mo: g('month'), d: g('day'), h: g('hour'), mi: g('minute') };
}

/** Next Main Run initialisation strictly after `from` (Europe/London cycles, DST-safe:
 *  walk forward minute by minute in 15-minute steps and test the London wall clock). */
export function nextMainCycle(from = new Date(), cycles = PRODUCTS.main.cycles) {
  const want = new Set(cycles);
  let t = new Date(Math.floor(from.getTime() / 900000) * 900000 + 900000);
  for (let i = 0; i < 4 * 24 * 3; i += 1, t = new Date(t.getTime() + 900000)) {
    const p = londonParts(t);
    if (want.has(`${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}`)) return t;
  }
  return null;
}

/** The time of the next radar picture, which the next Hyper-Short run starts from. */
export function nextHyperCycle(from = new Date()) {
  const q = PRODUCTS.hyper.everyMinutes * 60000;
  return new Date(Math.floor(from.getTime() / q) * q + q);
}

/* ── job runner ───────────────────────────────────────────────────────────── */

const running = {};
function startJob(product, init) {
  if (running[product]) {
    console.warn(`[nova] ${product}: previous job still running — not starting an overlapping one`);
    return false;
  }
  const iso = init.toISOString().slice(0, 16);
  const local = londonParts(init);
  const localIso = `${local.y}-${String(local.mo).padStart(2, '0')}-${String(local.d).padStart(2, '0')}T${String(local.h).padStart(2, '0')}:${String(local.mi).padStart(2, '0')}`;
  const args = PRODUCTS[product].noInit ? ['-m', PRODUCTS[product].module] : ['-m', PRODUCTS[product].module, '--init', localIso];
  const child = spawn(PY, args, { cwd: TOOL, env: { ...process.env, PYTHONPATH: TOOL, NOVA_DATA: DATA }, windowsHide: true });
  running[product] = { pid: child.pid, init: iso, started: new Date().toISOString() };
  const logFile = path.join(DATA, product, 'job.log');
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const out = fs.createWriteStream(logFile, { flags: 'a' });
  out.write(`\n=== ${new Date().toISOString()} ${product} init ${localIso} (London)\n`);
  child.stdout.pipe(out, { end: false });
  child.stderr.pipe(out, { end: false });
  const killer = setTimeout(() => child.kill(), PRODUCTS[product].timeoutMin * 60000);
  child.on('exit', (code) => {
    clearTimeout(killer);
    out.end(`=== exit ${code}\n`);
    delete running[product];
    if (code !== 0) console.warn(`[nova] ${product} ${iso} exited ${code}`);
  });
  return true;
}

function scheduleLoop(product, nextFn) {
  const arm = () => {
    const at = nextFn(new Date());
    if (!at) return;
    setTimeout(() => { startJob(product, at); arm(); }, Math.max(1000, at - Date.now()));
  };
  arm();
}

/* ── data access ──────────────────────────────────────────────────────────── */

/* A run's line in the list, kept for as long as its manifest stays the same: a manifest is some 300 kB, and the list of
   runs to pick from holds a week of them. */
const lines = new Map();
function lineOf(product, id) {
  const file = path.join(DATA, product, id, 'manifest.json');
  let stamp;
  try { const s = fs.statSync(file); stamp = `${s.mtimeMs}|${s.size}`; } catch { lines.delete(id); return null; }
  if (lines.get(id)?.stamp === stamp) return lines.get(id).line;
  const m = readJson(file);
  const line = m && {
    run_id: id, product, status: m.status, init_utc: m.init_utc, init_local: m.init_local, published_utc: m.published_utc || null,
    horizon_h: m.horizon_h, resolution_m: m.resolution_m, frames: m.frames?.length || 0,
    chance: !!m.chance?.day,                                  // its chances are for within 40 km, and a day's for the whole day
  };
  if (line) lines.set(id, { stamp, line });
  return line;
}
function listRuns(product) {
  let names = [];
  try { names = fs.readdirSync(path.join(DATA, product)); } catch { return []; }
  const ids = names.filter((n) => SAFE_ID.test(n) && n.startsWith(product + '-')).sort().reverse(), there = new Set(ids);
  for (const id of lines.keys()) if (id.startsWith(product + '-') && !there.has(id)) lines.delete(id);
  return ids.map((id) => lineOf(product, id)).filter(Boolean);
}

/* manifests read lately: every map asked for looks into its run's, and they are some 300 kB each. Not to be written to. */
const manifests = new Map();
function manifest(product, id) {
  if (!SAFE_ID.test(id) || !id.startsWith(product + '-')) return null;
  const file = path.join(DATA, product, id, 'manifest.json');
  let stamp;
  try { const s = fs.statSync(file); stamp = `${s.mtimeMs}|${s.size}`; } catch { manifests.delete(id); return null; }
  let x = manifests.get(id);
  if (x?.stamp !== stamp) x = { stamp, m: readJson(file) };
  manifests.delete(id); manifests.set(id, x);
  while (manifests.size > 24) manifests.delete(manifests.keys().next().value);
  return x.m;
}
/** The full run an hourly one was made from (null: it is not here, or the run is a full one). */
const baseOf = (m) => (FULL[m.product] && m.base ? manifest(FULL[m.product], m.base.run_id) : null);
const usable = (r) => ['published', 'degraded'].includes(r.status);
const minuteOf = (id) => id.slice(id.indexOf('-') + 1);

/* the day a run began in, whole: the hours before it as the runs before it saw them (novaDay.js) */
const whole = wholeDays({
  rootOf: (product) => path.join(DATA, product),
  /* an hourly run's: the hourly ones before it, and the full ones where there was none */
  before: (m) => [...listRuns(m.product), ...(FULL[m.product] ? listRuns(FULL[m.product]) : [])].filter((r) => minuteOf(r.run_id) < minuteOf(m.run_id) && usable(r)).map((r) => r.run_id)
    .sort((a, b) => minuteOf(b).localeCompare(minuteOf(a)) || b.length - a.length),
  read: manifest,
  dayOf: londonDayBounds,
  dateOf: (ms) => { const p = londonParts(new Date(ms)); return `${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`; },
});
/** The whole of the day a run began in, for the outlooks: { date, note } or null (one maker for both, so no folder is written twice at once). */
export const wholeDayOf = (m, wait) => whole.of(m, wait);
/** A manifest as the pages read it: with the risk, and the whole of the day it began in (Hyper-Short looks a day ahead, and has none).
    An hourly run is one of the product it was made from, with its maps besides its own; `store`: where its files are asked for. */
async function forPages(product, m) {
  const dir = path.join(DATA, product, m.run_id);
  if (product === 'hyper') return withLevels(withRisk(m, dir), await levelsOf(m, dir));
  const [day, levels] = await Promise.all([whole.withWhole(m), levelsOf(m, dir)]), x = withLevels(withRisk(day, dir), levels);
  if (!FULL[product]) return x;
  const b = baseOf(m);
  return { ...joined(x, b && await whole.withWhole(b)), product: FULL[product], store: product };
}

/** For the status page (server/status.js): the newest published run of a product, and how the mirror is doing. */
export function novaHealth(product) {
  if (!SHOWN.includes(product)) return null;
  const latest = readJson(path.join(DATA, product, 'latest.json'));
  const m = latest && manifest(product, latest.run_id);
  return { run_id: m ? latest.run_id : null, init_utc: m?.init_utc || null, mode: MODE, sync: { last: syncState.last, error: syncState.error } };
}

/* ── cloud sync ────────────────────────────────────────────────────────────
   NOVA_MODE=cloud (default): GitHub Actions (.github/workflows/nova.yml) makes every run,
   so they continue with this PC off; this server only mirrors the published results into
   DATA every 10 minutes. NOVA_MODE=local: this PC runs the jobs itself (the old way). */
const REPO = process.env.NOVA_REPO || 'dailymeteorology-code/myweatherukwebsite';
const MODE = process.env.NOVA_MODE || 'cloud';
let syncState = { last: null, error: null, downloaded: [] };

/* Downloads stream to disk and archives unpack in a child process: run archives are tens
   of MB, and doing either synchronously froze the whole site for over a minute per sync.
   A download that stops receiving bytes for 90 s is abandoned rather than left hanging. */
async function fetchTo(url, file) {
  const ac = new AbortController();
  let stall = setTimeout(() => ac.abort(new Error(`stalled: ${path.basename(file)}`)), 90000);
  const alive = () => { clearTimeout(stall); stall = setTimeout(() => ac.abort(new Error(`stalled: ${path.basename(file)}`)), 90000); };
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'MyWeatherUK-NOVA' }, signal: ac.signal });
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    const { pipeline } = await import('node:stream/promises');
    const { Readable, Transform } = await import('node:stream');
    const tick = new Transform({ transform(chunk, _e, cb) { alive(); cb(null, chunk); } });
    await pipeline(Readable.fromWeb(r.body), tick, fs.createWriteStream(file + '.part'), { signal: ac.signal });
    await fs.promises.rename(file + '.part', file);
  } catch (e) {
    await fs.promises.rm(file + '.part', { force: true }).catch(() => {});
    throw e;
  } finally {
    clearTimeout(stall);
  }
}

function untar(tgz, dir) {
  return new Promise((resolve) => {
    const p = spawn('tar', ['-xzf', tgz, '-C', dir], { windowsHide: true });
    p.on('exit', (code) => resolve(code));
    p.on('error', () => resolve(1));
  });
}

/* A run is re-published under the same id when the engine changes and the cycle is re-run.
   Each download records the asset it came from; a local copy older than that (or, for copies
   made before the stamp existed, a manifest written well before the asset was uploaded) is
   replaced. */
const assetStamp = (a) => `${a.size}|${a.updated_at || ''}`;
function replaced(a, runDir) {
  try {
    return fs.readFileSync(path.join(runDir, '.release-asset'), 'utf8') !== assetStamp(a);
  } catch {
    const written = fs.statSync(path.join(runDir, 'manifest.json')).mtimeMs;
    return Date.parse(a.updated_at) - written > 15 * 60000;
  }
}

/* Only the newest runs are mirrored, newest first: a Hyper-Short archive is hundreds of MB,
   and after the site was offline overnight on 19-20 Oct the mirror spent the morning
   fetching every missed hour oldest-first, so the newest run never arrived. Older copies on
   D: beyond LOCAL_KEEP are removed (they stay in the GitHub release while it keeps them). */
const MIRROR_NEWEST = { main: 3, europe: 1, hyper: 1 };
const LOCAL_KEEP = { mainh: 26, europeh: 26, main: 28, europe: 16, hyper: 12 };   // a week of Main Runs, four days of Europe's (each some 400 MB): any of them can be picked on the page, with all its maps; three hours of Hyper-Short, and besides (below) one run an hour of two days
const HYPER_HOURS = 48;
let syncing = null;

export function syncFromGitHub() {
  if (!syncing) syncing = syncOnce().finally(() => { syncing = null; });   // never two at once
  return syncing;
}

/** The runs of a product to take off the drive, given the ids there are (exported for tests). */
export function oldRuns(product, ids) {
  const runs = [...ids].sort(), old = runs.slice(0, Math.max(0, runs.length - LOCAL_KEEP[product]));
  if (product !== 'hyper') return old;
  const firsts = new Map();                                  // the first run of each hour
  for (const n of runs) if (!firsts.has(n.slice(0, -3))) firsts.set(n.slice(0, -3), n);
  const keep = new Set([...firsts.values()].slice(-HYPER_HOURS));
  return old.filter((n) => !keep.has(n));
}

function pruneLocal(product) {
  const dir = path.join(DATA, product);
  const runs = fs.readdirSync(dir).filter((n) => SAFE_ID.test(n) && n.startsWith(`${product}-`));
  const latest = readJson(path.join(dir, 'latest.json'))?.run_id;
  for (const n of oldRuns(product, runs)) if (n !== latest) fs.rmSync(path.join(dir, n), { recursive: true, force: true });
}

/** Downloads one run's archive and puts it in its place; `stamp` says which upload it is (null: not known). */
async function bring(product, id, url, stamp) {
  const runDir = path.join(DATA, product, id);
  const tgz = path.join(DATA, '_dl', `${id}.tar.gz`);
  await fetchTo(url, tgz);
  /* unpack beside, then swap: a re-run must not leave the old engine's fields behind */
  const tmp = path.join(DATA, '_dl', `x-${id}`);
  await fs.promises.rm(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  const code = await untar(tgz, tmp);
  await fs.promises.rm(tgz, { force: true });
  const ok = code === 0 && fs.existsSync(path.join(tmp, id, 'manifest.json'));
  if (ok) {
    await fs.promises.rm(runDir, { recursive: true, force: true });
    await fs.promises.rename(path.join(tmp, id), runDir);
    if (stamp) fs.writeFileSync(path.join(runDir, '.release-asset'), stamp);
  }
  await fs.promises.rm(tmp, { recursive: true, force: true });
  return ok;
}

/* the newest whole run becomes the one the pages open; older ones make room */
function settle(product) {
  const dir = path.join(DATA, product);
  const runs = fs.readdirSync(dir).filter((n) => SAFE_ID.test(n) && fs.existsSync(path.join(dir, n, 'manifest.json'))).sort();
  const newest = runs.reverse().find((n) => { const m = manifest(product, n); return m && usable(m) && (!FULL[product] || baseOf(m)); });
  if (newest) fs.writeFileSync(path.join(dir, 'latest.json'), JSON.stringify({ run_id: newest }));
  pruneLocal(product);
}

/* what takes a while is made before anybody asks for it: the whole of the run's first day, and the level that names each of its times */
async function prepare(product, m) {
  if (!m) return;
  if (product !== 'hyper') await whole.of(m, 60000).catch(() => {});
  await levelsOf(m, path.join(DATA, product, m.run_id), 60000).catch(() => {});
}

/* A Hyper-Short run is made for every radar picture and is old within the hour, and one of the hourly runs every hour, so their
   notes are read every two minutes. Files of a release are fetched from github.com itself, which does not count against the
   hourly limit of GitHub's API. */
const QUICK = ['hyper', 'mainh', 'europeh'], CALLED = { hyper: 'Hyper-Short', mainh: 'hourly', europeh: 'hourly Europe' };
export function syncQuick() {
  if (!syncing) syncing = (async () => { for (const p of QUICK) await newestOf(p); })().finally(() => { syncing = null; });
  return syncing;
}
async function newestOf(product) {
  try {
    const from = (p) => `https://github.com/${REPO}/releases/download/nova-${p}`;
    const r = await fetch(`${from(product)}/latest.json`, { headers: { 'User-Agent': 'MyWeatherUK-NOVA' }, signal: AbortSignal.timeout(30000) });
    if (!r.ok) return;                                       // it is being replaced just now, or there is none yet
    const note = await r.json(), id = note.run_id, full = FULL[product];
    if (!SAFE_ID.test(id) || !id.startsWith(`${product}-`)) return;
    const here = manifest(product, id);
    if (here && (!full || !note.published || here.published_utc === note.published)) return;      // an hourly run made again, from a newer run or by a newer engine, keeps its name
    fs.mkdirSync(path.join(DATA, product), { recursive: true });
    /* the run it was made from has most of its maps: that one first */
    if (full && SAFE_ID.test(note.base) && note.base.startsWith(`${full}-`) && !manifest(full, note.base)) await bring(full, note.base, `${from(full)}/${note.base}.tar.gz`, null);
    if (!(await bring(product, id, `${from(product)}/${id}.tar.gz`, null))) return;
    settle(product);
    syncState = { ...syncState, downloaded: [id] };
    console.log(`[nova] new ${CALLED[product]} run: ${id}`);
    await prepare(product, manifest(product, id));
  } catch (e) {
    console.warn(`[nova] ${CALLED[product]}: ${e.message}`);        // the next look is two minutes away
  }
}

async function syncOnce() {
  const got = [];
  try {
    await fs.promises.rm(path.join(DATA, '_dl'), { recursive: true, force: true });   // leftovers of an interrupted sync
    for (const product of Object.keys(MIRROR_NEWEST)) {
      const dir = path.join(DATA, product);
      fs.mkdirSync(dir, { recursive: true });
      const assets = (await releaseAssets(`nova-${product}`))
        .filter((a) => a.name.endsWith('.tar.gz') && SAFE_ID.test(a.name.slice(0, -7)))
        .sort((a, b) => b.name.localeCompare(a.name))
        .slice(0, MIRROR_NEWEST[product]);
      for (const a of assets) {
        const id = a.name.slice(0, -7), runDir = path.join(dir, id);
        if (fs.existsSync(path.join(runDir, 'manifest.json')) && !replaced(a, runDir)) continue;
        if (await bring(product, id, a.browser_download_url, assetStamp(a))) got.push(id);
      }
      settle(product);
      const newest = product !== 'hyper' && manifest(product, readJson(path.join(dir, 'latest.json'))?.run_id || '');
      if (newest) await prepare(product, newest);
    }
    for (const a of await releaseAssets('nova-state')) {
      if (a.name.endsWith('.json') && a.name !== 'latest.json') await fetchTo(a.browser_download_url, path.join(DATA, a.name));
      if (a.name === 'reports.tar.gz') {
        const tgz = path.join(DATA, '_dl', a.name);
        await fetchTo(a.browser_download_url, tgz);
        fs.mkdirSync(path.join(DATA, 'learning'), { recursive: true });
        await untar(tgz, path.join(DATA, 'learning'));
        const days = fs.readdirSync(path.join(DATA, 'learning', 'reports')).filter((f) => f.endsWith('.json')).sort();
        if (days.length) fs.writeFileSync(path.join(DATA, 'learning', 'latest.json'), JSON.stringify({ day: days.at(-1).replace('.json', '') }));
      }
    }
    for (const a of await releaseAssets('nova-lightning')) {
      const f = path.join(DATA, 'lightning', a.name);
      if (/^\d{4}-\d{2}-\d{2}\.json$/.test(a.name) && (!fs.existsSync(f) || fs.statSync(f).size !== a.size)) await fetchTo(a.browser_download_url, f);
    }
    syncState = { last: new Date().toISOString(), error: null, downloaded: got };
    if (got.length) console.log(`[nova] synced from GitHub: ${got.join(', ')}`);
  } catch (e) {
    syncState = { ...syncState, last: new Date().toISOString(), error: String(e.message || e) };
    console.warn(`[nova] GitHub sync failed: ${e.message}`);
  }
}

/* ── lightning: every UK & Ireland strike for a UK calendar day ───────────────
   Met Office LEELA keeps 48 h, so the whole of "today" (and yesterday) is always
   available; older days come from the archive the GitHub workflow keeps (see
   .github/workflows/nova.yml) once it has been synced to DATA/lightning. */
const LEELA = 'https://data.consumer-digital.api.metoffice.gov.uk/v1/lightning';
const UKI = { s: 49.0, n: 61.5, w: -11.5, e: 2.5 };
let leelaCache = { at: 0, strikes: [] };

async function leelaStrikes() {
  if (Date.now() - leelaCache.at < 3 * 60000) return leelaCache.strikes;
  const get = async (q) => (await fetch(`${LEELA}?last-minutes=2880${q}`, { headers: { 'User-Agent': 'MyWeatherUK-TCM-NOVA' } })).json();
  const first = await get('');
  let all = first.lightning_strikes || [];
  for (const c of first.chunks || []) {
    try { all = all.concat((await get(`&chunk=${c.chunk}`)).lightning_strikes || []); } catch { /* skip a bad chunk */ }
  }
  const out = [];
  for (const s of all) {
    const [lon, lat] = s.coordinates || [];
    const t = Date.parse(s.strike_time);
    if (Number.isFinite(t) && lat >= UKI.s && lat <= UKI.n && lon >= UKI.w && lon <= UKI.e) out.push([t, +lat.toFixed(4), +lon.toFixed(4)]);
  }
  out.sort((a, b) => a[0] - b[0]);
  leelaCache = { at: Date.now(), strikes: out };
  return out;
}

function londonDayBounds(day) {
  // UTC instants of 00:00 and 24:00 Europe/London for YYYY-MM-DD (DST-safe)
  const guess = Date.parse(`${day}T00:00:00Z`);
  const off = (t) => { const p = londonParts(new Date(t)); return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi) - t; };
  const start = guess - off(guess);
  const end = Date.parse(`${day}T00:00:00Z`) + 86400000;
  return [start, end - off(end)];
}

export function mountTcmNova(app, { schedule = process.env.NOVA_SCHEDULE !== 'off', adminOnly = process.env.NOVA_ADMIN_ONLY === 'true' } = {}) {
  /* TCM NOVA is open to everyone (17 Nov 2026, at the user's request: "unlock the TCM NOVA page for all users").
     NOVA_ADMIN_ONLY=true in .env locks its data routes to admins again; the lightning feed is open either way. */
  if (adminOnly) {
    app.use('/api/nova', (req, res, next) => (req.path.startsWith('/lightning') ? next() : requireAdmin(req, res, next)));
  }
  app.get('/api/nova/lightning/day', async (req, res) => {
    const p = londonParts(new Date());
    const today = `${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
    const day = SAFE_DAY.test(req.query.date || '') ? req.query.date : today;
    const [t0, t1] = londonDayBounds(day);
    let strikes = [];
    let source = 'Met Office LEELA (48 h feed)';
    if (Date.now() - t0 < 47 * 3600000) {
      try { strikes = (await leelaStrikes()).filter((s) => s[0] >= t0 && s[0] < t1); } catch (e) { source = `LEELA unavailable (${e.message})`; }
    }
    if (!strikes.length) {
      const f = path.join(DATA, 'lightning', `${day}.json`);
      const arch = readJson(f);
      if (arch) { strikes = arch.strikes; source = 'NOVA lightning archive'; }
    }
    res.set('Cache-Control', 'public, max-age=120');
    res.json({ day, from: new Date(t0).toISOString(), to: new Date(t1).toISOString(), source, count: strikes.length,
      fields: ['time_ms', 'lat', 'lon'], strikes });
  });

  /* learning reports — registered before the /:product routes so 'learning' is not read as a product */
  app.get('/api/nova/learning/latest', (req, res) => {
    const l = readJson(path.join(DATA, 'learning', 'latest.json'));
    const r = l && readJson(path.join(DATA, 'learning', 'reports', `${l.day}.json`));
    if (!r) return res.status(404).json({ error: 'no learning report yet', status: readJson(path.join(DATA, 'learning', 'status.json')) });
    res.json(r);
  });
  app.get('/api/nova/learning/days', (req, res) => {
    let files = [];
    try { files = fs.readdirSync(path.join(DATA, 'learning', 'reports')); } catch { /* none yet */ }
    res.json({ days: files.map((f) => f.replace('.json', '')).filter((d) => SAFE_DAY.test(d)).sort().reverse() });
  });
  app.get('/api/nova/learning/report/:day', (req, res) => {
    if (!SAFE_DAY.test(req.params.day)) return res.status(400).end();
    const r = readJson(path.join(DATA, 'learning', 'reports', `${req.params.day}.json`));
    return r ? res.json(r) : res.status(404).json({ error: 'no report for that day' });
  });
  app.get('/api/nova/calibration', (req, res) => {
    res.json({ calibration: readJson(path.join(DATA, 'calibration.json')), skill: readJson(path.join(DATA, 'skill.json')) });
  });

  const prod = (req, res) => {
    const p = req.params.product;
    if (!SHOWN.includes(p)) { res.status(400).json({ error: `product must be one of ${SHOWN.join(', ')}` }); return null; }
    return p;
  };

  const hourlyOf = (req) => (req.query?.hourly === undefined ? null : HOURLY[req.params.product] || null);

  /* ?hourly: the runs made every hour too, each in place of a full one of the same time */
  app.get('/api/nova/:product/runs', (req, res) => {
    const p = prod(req, res); if (!p) return;
    const q = hourlyOf(req), full = listRuns(p), h = q ? listRuns(q).filter((r) => usable(r) && baseOf(manifest(q, r.run_id) || {})) : [];
    const there = new Set(h.map((r) => minuteOf(r.run_id)));
    res.json({ product: p, runs: [...h.map((r) => ({ ...r, product: p, hourly: true })), ...full.filter((r) => !there.has(minuteOf(r.run_id)))].sort((a, b) => minuteOf(b.run_id).localeCompare(minuteOf(a.run_id))) });
  });

  /* ?hourly: the newest of the runs made every hour, unless a full one was made for a later time */
  app.get('/api/nova/:product/latest', async (req, res) => {
    let p = prod(req, res); if (!p) return;
    const newest = (q) => { const l = readJson(path.join(DATA, q, 'latest.json')); return l && manifest(q, l.run_id); };
    let m = newest(p);
    const q = hourlyOf(req), h = q ? newest(q) : null;
    if (h && baseOf(h) && (!m || minuteOf(h.run_id) >= minuteOf(m.run_id))) { m = h; p = q; }
    if (!m) return res.status(404).json({ error: `no published ${p} run yet`, status: readJson(path.join(DATA, p, 'status.json')) });
    res.set('Cache-Control', 'no-cache');
    try { res.json(await forPages(p, m)); } catch (e) { res.status(500).json({ error: e.message }); }
  });

  app.get('/api/nova/:product/runs/:id', async (req, res) => {
    const p = prod(req, res); if (!p) return;
    const m = manifest(p, req.params.id);
    if (!m) return res.status(404).json({ error: 'no such run for this product' });
    try { return res.json(await forPages(p, m)); } catch (e) { return res.status(500).json({ error: e.message }); }
  });

  /* one field of one frame: raw zlib-compressed float16/int8, row 0 = south */
  app.get('/api/nova/:product/runs/:id/frame/:lead/:field', async (req, res) => {
    const p = prod(req, res); if (!p) return;
    const { id, lead, field } = req.params;
    const m = manifest(p, id);
    if (!m) return res.status(404).json({ error: 'no such run for this product' });
    const leadMin = Number(lead);
    if (!Number.isInteger(leadMin) || leadMin < 0 || leadMin > m.horizon_h * 60) {
      return res.status(416).json({ error: `lead outside this run's ${m.horizon_h} h horizon` });
    }
    const frame = m.frames.find((f) => f.lead_min === leadMin);
    if (!frame) return res.status(404).json({ error: 'no frame at that lead' });
    /* the risk levels, worked out from the chances (novaRisk.js) */
    if (field === 'risk' && !m.fields.risk) {
      return sendRisk(res, `${id}|${m.published_utc}`, 'public, max-age=86400, immutable', ...[leadMin, frame.env_lead].filter(Number.isInteger).map((l) => path.join(DATA, p, id, 'frames', String(l))),
        ...(m.chance?.three ? [{ three: m.chance.three, first: leadMin === 0 }] : []));
    }
    /* a map an hourly run has not got is the full run's, between its times */
    const b = SAFE_FIELD.test(field) && !m.fields[field] && baseOf(m);
    if (b && b.fields[field] && frame.base) {
      try {
        const x = await mapBetween({ key: `${id}|${m.published_utc}|${b.published_utc}`, dir: path.join(DATA, b.product, b.run_id), dtype: b.fields[field], field, frame, first: m.frames.find((f) => f.lead_min === 0) });
        if (!x) return res.status(404).json({ error: 'field not in this frame' });
        res.set({ 'Content-Type': 'application/octet-stream', 'X-Nova-Dtype': x.dtype, 'Cache-Control': 'public, max-age=86400, immutable' });
        return res.end(x.buf);
      } catch (e) { return res.status(500).json({ error: e.message }); }
    }
    if (!SAFE_FIELD.test(field) || !m.fields[field]) return res.status(404).json({ error: 'unknown field' });
    /* Hyper-Short keeps the state of the air by the hour, its rain by the quarter: a frame names the one that has its air (`env_lead`) */
    const at = (l) => path.join(DATA, p, id, 'frames', String(l), `${field}.bin`);
    const file = [leadMin, frame.env_lead].filter(Number.isInteger).map(at).find((f) => fs.existsSync(f));
    if (!file) return res.status(404).json({ error: 'field not in this frame' });
    res.set({ 'Content-Type': 'application/octet-stream', 'X-Nova-Dtype': m.fields[field], 'Cache-Control': 'public, max-age=86400, immutable' });
    fs.createReadStream(file).pipe(res);
  });

  /* the next hours at a place, from a Hyper-Short run (hyperPlace.js); 416 off the map */
  app.get('/api/nova/hyper/runs/:id/point', async (req, res) => {
    const m = manifest('hyper', req.params.id);
    if (!m) return res.status(404).json({ error: 'no such run for this product' });
    const lat = Number(req.query.lat), lon = Number(req.query.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || req.query.lat === '' || req.query.lon === '') return res.status(400).json({ error: 'give lat and lon' });
    try {
      const d = await placeOf(path.join(DATA, 'hyper', m.run_id), m, lat, lon);
      if (!d) return res.status(416).json({ error: 'off the map of this run' });
      res.set('Cache-Control', 'public, max-age=600');
      return res.json(d);
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  });

  /* a whole UK day of a run: the chance at any time of it, the highest value, the rain that falls. ?whole: of the day the run
     began in, the hours before it too, from the runs before it; without it, what the run itself says of the rest of that day */
  app.get('/api/nova/:product/runs/:id/day/:date/:field', async (req, res) => {
    let p = prod(req, res); if (!p) return;
    const { date, field } = req.params;
    let { id } = req.params, m = manifest(p, id);
    if (!m) return res.status(404).json({ error: 'no such run for this product' });
    let d = (m.days || []).find((x) => x.date === date);
    /* what an hourly run has not got of a day is the full run's */
    const b = d && field !== 'risk' && !d.fields.includes(field) ? baseOf(m) : null;
    if (b) { m = b; p = b.product; id = b.run_id; d = (m.days || []).find((x) => x.date === date); }
    if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(404).json({ error: 'no such day in this run' });
    if (req.query.whole && p !== 'hyper' && SAFE_FIELD.test(field)) {
      try {
        const x = await whole.field(m, date, field);
        if (x) {
          res.set({ 'Content-Type': 'application/octet-stream', 'X-Nova-Dtype': x.dtype, 'Cache-Control': 'public, max-age=86400, immutable' });
          return res.end(x.buf);
        }
      } catch (e) { console.warn(`[nova] the whole day of ${id}, ${field}: ${e.message}`); }                              // the run's own, then
    }
    if (field === 'risk' && !d.fields.includes('risk')) return sendRisk(res, `${id}|${m.published_utc}`, 'public, max-age=86400, immutable', path.join(DATA, p, id, 'days', date));
    if (!SAFE_FIELD.test(field) || !d.fields.includes(field)) return res.status(404).json({ error: 'field not summarised for this day' });
    const file = path.join(DATA, p, id, 'days', date, `${field}.bin`);
    if (!fs.existsSync(file)) return res.status(404).json({ error: 'missing' });
    res.set({ 'Content-Type': 'application/octet-stream', 'X-Nova-Dtype': d.dtypes?.[field] || 'float16', 'Cache-Control': 'public, max-age=86400, immutable' });
    fs.createReadStream(file).pipe(res);
  });

  app.get('/api/nova/:product/status', (req, res) => {
    const p = prod(req, res); if (!p) return;
    const st = readJson(path.join(DATA, p, 'status.json')) || {};
    /* the runs made every hour: the newest, and the hour the next one is for (this one, when it is not here yet) */
    const h = HOURLY[p] ? readJson(path.join(DATA, HOURLY[p], 'latest.json'))?.run_id || null : undefined, now = Math.floor(Date.now() / 36e5) * 36e5;
    const last = h ? Date.parse(manifest(HOURLY[p], h)?.init_utc) : NaN;
    res.json({
      ...st, product: p, running: running[p] || null, mode: MODE, sync: syncState,
      next_cycle_utc: (p === 'hyper' ? nextHyperCycle() : nextMainCycle())?.toISOString(),
      hourly: h, next_hour_utc: h ? new Date(last >= now ? now + 36e5 : now).toISOString() : undefined,
    });
  });

  app.get('/api/nova/terrain/:grid', (req, res) => {
    if (!/^gb(2km|1p5km)$/.test(req.params.grid)) return res.status(404).end();
    res.json(readJson(path.join(DATA, 'terrain', `${req.params.grid}-terrain-1.1.0.json`)) || {});
  });

  if (schedule && MODE === 'cloud') {
    syncFromGitHub();
    setInterval(syncFromGitHub, 10 * 60000);
    setInterval(syncQuick, 2 * 60000);
    console.log(`[nova] cloud mode: runs are made by GitHub Actions; mirroring ${REPO} releases into ${DATA} every 10 min`);
  } else if (schedule) {
    scheduleLoop('main', nextMainCycle);
    scheduleLoop('europe', nextMainCycle);
    scheduleLoop('hyper', nextHyperCycle);
    scheduleLoop('learning', (from) => nextMainCycle(from, PRODUCTS.learning.cycles));
    console.log(`[nova] scheduler armed: main next ${nextMainCycle()?.toISOString()}, hyper next ${nextHyperCycle()?.toISOString()}, learning next ${nextMainCycle(new Date(), PRODUCTS.learning.cycles)?.toISOString()} (data ${DATA})`);
  }
}
