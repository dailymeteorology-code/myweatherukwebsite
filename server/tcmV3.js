/**
 * TCM V3 — AWS runs made on GitHub (.github/workflows/tcm-v3.yml), mirrored here.
 *
 * Every 10 minutes this pulls the `tcm-v3` release; when a new run appears it
 *   - keeps the full payload on disk and serves it at /api/tcm-v3/latest (the V3 page's
 *     "Run Model"/due-check path reads this — Open-Meteo is no longer used), and
 *   - upserts the RiskGridCache rows V3's own saveTCMRunToDB produced on GitHub, so every
 *     visitor's normal DB read shows the new run even if no admin opens the page.
 *
 * /api/tcm-v3/runs names the runs there are without their maps: a run is some 440 kB, so reading
 * the rows themselves to list them was 55 MB for everyone who opened the V3 page (23 Dec 2026).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { db } from './db.js';
import { isDirectLocalRequest, userFromRequest } from './auth.js';
import { visibleRows } from './entityAccess.js';
import { releaseAssets } from './githubReleases.js';
import { runHere } from './runClock.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = process.env.NOVA_REPO || 'dailymeteorology-code/myweatherukwebsite';
const DIR = process.env.TCM_V3_DATA || (fs.existsSync('D:/') ? 'D:/TCM-NOVA/tcm-v3' : path.join(here, 'data', 'tcm-v3'));
let state = { last: null, error: null, run: null };

const assets = () => releaseAssets('tcm-v3');

/* a run's time, when it was finished and when it was here, for the countdown (runClock.js) */
const clocked = (p, here) => runHere('v3', Date.parse(p.run), Number(p.builtAt), here);
/* the run kept on disk: after a restart nothing has been synced yet, and the status (and the Status
   page, which read it as "no forecast") must still say which run the site holds */
function diskRun() {
  try {
    const f = path.join(DIR, 'latest.json'), p = JSON.parse(fs.readFileSync(f, 'utf8'));
    clocked(p, fs.statSync(f).mtimeMs);
    return p.run || null;
  } catch { return null; }
}

async function download(a) {
  const r = await fetch(a.browser_download_url, { headers: { 'User-Agent': 'MyWeatherUK-TCM-V3' } });
  if (!r.ok) throw new Error(`${a.name}: ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

function upsertRows(rows) {
  for (const row of rows) {
    if (/^tcm_[a-z]{2}_archive_/.test(row.cache_key || '')) continue;   // the same run a second time, half a megabyte (28 Dec 2026)
    const { id, ...rest } = row;          // ids are GitHub-side stand-ins; the local DB assigns its own
    const existing = db.list('RiskGridCache', { query: { cache_key: rest.cache_key }, limit: 1 })?.[0];
    if (existing) db.update('RiskGridCache', existing.id, rest);
    else db.create('RiskGridCache', rest);
  }
}

export async function syncTcmV3() {
  try {
    const list = await assets();
    const pay = list.find((a) => a.name === 'payload.json.gz');
    const rowsA = list.find((a) => a.name === 'db-rows.json.gz');
    if (!pay || !rowsA) { state = { ...state, last: new Date().toISOString(), error: 'no run published yet' }; return; }
    const marker = path.join(DIR, 'synced.json');
    const prev = fs.existsSync(marker) ? JSON.parse(fs.readFileSync(marker, 'utf8')) : {};
    if (prev.updated_at === pay.updated_at) { state = { ...state, last: new Date().toISOString(), error: null }; return; }
    fs.mkdirSync(DIR, { recursive: true });
    const payload = zlib.gunzipSync(await download(pay));
    const rows = JSON.parse(zlib.gunzipSync(await download(rowsA)).toString());
    fs.writeFileSync(path.join(DIR, 'latest.json'), payload);
    upsertRows(rows);
    fs.writeFileSync(marker, JSON.stringify({ updated_at: pay.updated_at, rows: rows.map((r) => r.cache_key) }));
    const p = JSON.parse(payload.toString()), { run } = p;
    clocked(p, Date.now());
    state = { last: new Date().toISOString(), error: null, run };
    console.log(`[tcm-v3] synced AWS run ${run} (${rows.length} DB rows)`);
  } catch (e) {
    state = { ...state, last: new Date().toISOString(), error: String(e.message || e) };
    console.warn(`[tcm-v3] sync failed: ${e.message}`);
  }
}

/** The V3 runs of a region among the database's rows, newest first, one line a run without its map: its newest copy (each
    run is kept under its hour and again as a snapshot), and the ids of all its copies. */
export function runLines(rows, region = 'uk') {
  const runs = new Map();
  for (const r of rows) {
    const key = r.cache_key || '', g = r.grid_data, at = Date.parse(g?.run || '');
    if (!key.startsWith(`tcm_${region}_`) || key.endsWith('_latest') || !Number.isFinite(at) || !g.grid?.length) continue;
    const was = runs.get(at), line = { key, id: r.id, run: new Date(at).toISOString(), made: r.generated_at, points: r.diagnostics?.points || g.grid.length, source: g.source || null, days: g.daysAvailable || null };
    runs.set(at, { ...(was && was.made > line.made ? was : line), ids: [...(was?.ids || []), r.id] });
  }
  return [...runs.entries()].sort((a, b) => b[0] - a[0]).map(([, line]) => line);
}

export function mountTcmV3(app, { sync = true } = {}) {
  if (!state.run) state = { ...state, run: diskRun() };
  const regionOf = (req) => (/^[a-z]{2}$/.test(req.query.region || '') ? req.query.region : 'uk');
  app.get('/api/tcm-v3/runs', (req, res) => {
    const region = regionOf(req);
    res.set('Cache-Control', 'no-cache');
    res.json({ region, runs: runLines(visibleRows('RiskGridCache', db.list('RiskGridCache'), userFromRequest(req)), region) });
  });
  /* the outlooks an admin drew by hand, without the runs that sit in the same collection */
  app.get('/api/tcm-v3/drawn', (req, res) => {
    const start = `tcm_drawn_${regionOf(req)}_`, rows = db.list('RiskGridCache', { sort: '-generated_at' }).filter((r) => r.cache_key?.startsWith(start) && !r.cache_key.endsWith('_latest'));
    res.set('Cache-Control', 'no-cache');
    res.json(visibleRows('RiskGridCache', rows, userFromRequest(req)));
  });
  app.get('/api/tcm-v3/latest', (req, res) => {
    const f = path.join(DIR, 'latest.json');
    if (!fs.existsSync(f)) return res.status(404).json({ error: 'no TCM V3 AWS run synced yet', sync: state });
    res.set('Cache-Control', 'no-cache');
    res.type('application/json').send(fs.readFileSync(f));
  });
  /* Install a run built on this PC (tools/tcm-v3/publish-local.mjs). Goes through this
     server so the in-memory DB stays authoritative; only accepted from this machine. */
  app.post('/api/tcm-v3/install-local', (req, res) => {
    if (!isDirectLocalRequest(req)) return res.status(403).json({ error: 'local only' });
    const dir = String(req.query.dir || '');
    try {
      const payload = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'payload.json.gz')));
      const rows = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, 'db-rows.json.gz'))).toString());
      fs.mkdirSync(DIR, { recursive: true });
      fs.writeFileSync(path.join(DIR, 'latest.json'), payload);
      upsertRows(rows);
      state = { ...state, run: JSON.parse(payload.toString()).run, last: new Date().toISOString(), error: null };
      res.json({ ok: true, rows: rows.map((r) => r.cache_key) });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  app.get('/api/tcm-v3/status', (req, res) => res.json({ ...state, schedule: '03:00 and 15:00 Europe/London, GitHub Actions, AWS data' }));
  if (sync) {
    syncTcmV3();
    setInterval(syncTcmV3, 10 * 60000);
  }
}
