/* Model Data: the point and column tools (16 Nov 2026, at the user's request: "every model at a pin",
   "Skew-T at a pin", "cross-section", "back-trajectories").

   GET /api/modeldata/point?v=t2&lat=&lon=[&models=ukv,gfs,...]   every model's newest run at a place,
       read from the frames already made (the layer's frames are not made here; a model whose layer
       is not made yet is listed as such)
   GET /api/modeldata/sounding?run=&step=&lat=&lon=                 GFS profile, its parcels and indices
   GET /api/modeldata/section?run=&step=&lat1=&lon1=&lat2=&lon2=    GFS cross-section along a line
   GET /api/modeldata/trajectory?run=&step=&lat=&lon=[&hours=72]    where the air came from (GFS)
   The last three run tools/modeldata/mdata/sounding.py (NOAA NOMADS, cached on D:), two at a time. */
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { promisify } from 'util';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { resolveEnsPython } from './pastFuture/index.js';
import { GRIDS } from '../src/lib/modelGrids.js';
import { createRoads } from './roads.js';
import { cellOf } from './placeFigures.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.resolve(HERE, '..', 'tools', 'modeldata');
const gunzip = promisify(zlib.gunzip);

/* ── Python tools, two at a time, each answer kept a while ──────────────────────────────────────── */
const queue = [];
let running = 0;
const cache = new Map();                           // key -> { at, body }
const CACHE_MS = 30 * 60e3;
function runTool(args, module = 'mdata.sounding', env = {}) {
  return new Promise((resolve, reject) => {
    queue.push({ args, module, env, resolve, reject });
    pump();
  });
}
function pump() {
  while (running < 2 && queue.length) {
    const { args, module, env, resolve, reject } = queue.shift();
    running += 1;
    const py = resolveEnsPython();
    const child = spawn(py.cmd, ['-m', module, ...args], { cwd: TOOL, env: { ...process.env, ...py.env, PYTHONIOENCODING: 'utf-8', ...env }, windowsHide: true });
    let out = '', err = '';
    const timer = setTimeout(() => child.kill(), 240e3);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err = (err + d).slice(-1500); });
    child.on('error', (e) => { clearTimeout(timer); running -= 1; reject(e); pump(); });
    child.on('exit', () => {
      clearTimeout(timer);
      running -= 1;
      try {
        const j = JSON.parse(out.trim().split('\n').pop() || '{}');
        if (j.error) reject(new Error(j.error)); else resolve(j);
      } catch { reject(new Error(err.slice(-300) || 'no answer')); }
      pump();
    });
  }
}
const hits = new Map();
function limited(req) {
  const ip = String(req.get('cf-connecting-ip') || req.get('x-forwarded-for') || req.ip || '').split(',')[0].trim();
  const now = Date.now();
  const a = (hits.get(ip) || []).filter((t) => now - t < 60e3);
  a.push(now);
  hits.set(ip, a);
  if (hits.size > 5000) hits.clear();
  return a.length > 30;
}
const num = (x, lo, hi) => { const v = Number(x); return Number.isFinite(v) && v >= lo && v <= hi ? v : null; };

export function mountModelExtras(app, { DATA }) {
  const catalog = () => { try { return JSON.parse(fs.readFileSync(path.join(DATA, 'catalog.json'), 'utf8')); } catch { return null; } };
  /* a GFS run the catalogue lists, and a step it has */
  const gfsRun = (run, step) => {
    const g = catalog()?.models?.find((m) => m.id === 'gfs');
    const r = g?.runs?.find((x) => Date.parse(x.run) === Date.parse(run));
    return r && r.steps.includes(step) ? r : null;
  };
  const tool = (name, argsOf, module, env) => async (req, res) => {
    if (limited(req)) return res.status(429).json({ error: 'Too many asked for just now: try again in a minute.' });
    const args = argsOf(req.query);
    if (!args) return res.status(400).json({ error: 'That place, line or time is not one the page can ask for.' });
    const key = `${name}|${args.join('|')}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return res.json(hit.body);
    try {
      const body = await runTool(module ? args : [name, ...args], module, env);
      cache.set(key, { at: Date.now(), body });
      if (cache.size > 300) cache.delete(cache.keys().next().value);
      res.set('Cache-Control', 'public, max-age=600');
      res.json(body);
    } catch (e) {
      res.status(502).json({ error: `NOAA's servers did not answer in time (${String(e.message || e).slice(0, 160)}).` });
    }
  };
  const runStep = (q) => {
    const step = num(q.step, 0, 384);
    return step == null || !gfsRun(q.run, step) ? null : [new Date(q.run).toISOString(), String(step)];
  };
  app.get('/api/modeldata/sounding', tool('profile', (q) => {
    const rs = runStep(q), lat = num(q.lat, -89, 89), lon = num(q.lon, -180, 180);
    return rs && lat != null && lon != null ? [...rs, lat.toFixed(2), lon.toFixed(2)] : null;
  }));
  app.get('/api/modeldata/section', tool('section', (q) => {
    const rs = runStep(q), p = [num(q.lat1, -89, 89), num(q.lon1, -180, 180), num(q.lat2, -89, 89), num(q.lon2, -180, 180)];
    if (!rs || p.some((x) => x == null)) return null;
    const km = Math.hypot((p[2] - p[0]) * 111, (p[3] - p[1]) * 111 * Math.cos((p[0] * Math.PI) / 180));
    return km < 20 || km > 4000 ? null : [...rs, ...p.map((x) => x.toFixed(2))];
  }));
  app.get('/api/modeldata/trajectory', tool('trajectory', (q) => {
    const rs = runStep(q), lat = num(q.lat, 20, 82), lon = num(q.lon, -90, 50), hours = num(q.hours ?? 72, 12, 120);
    return rs && lat != null && lon != null && hours != null ? [...rs, lat.toFixed(2), lon.toFixed(2), String(Math.round(hours / 3) * 3)] : null;
  }));

  /* the ways an ensemble's members split at a time ahead (mdata/scenarios.py) */
  app.get('/api/modeldata/scenarios', tool('scenarios', (q) => {
    const ens = catalog()?.ensembles?.find((m) => m.id === q.ens);
    const r = ens?.runs?.find((x) => Date.parse(x.run) === Date.parse(q.run));
    const step = num(q.step, 0, 840);
    return r && step != null && r.steps.includes(step) && (ens.fields || []).includes('mslp') ? [ens.id, new Date(q.run).toISOString(), String(step)] : null;
  }, 'mdata.scenarios', { MDATA_GRID: 'eu' }));

  /* ── a road by its number: the M6, the A9... (roads.js) ── */
  const { road, warm } = createRoads({ dir: path.join(DATA, 'roads') });
  const roadBusy = new Map();
  warm();

  app.get('/api/modeldata/road', async (req, res) => {
    const ref = String(req.query.ref || '').toUpperCase().replace(/\s+/g, '');
    if (!/^[AMN]\d{1,4}(\(M\))?$/.test(ref)) return res.status(400).json({ error: 'A road number is a letter and its number: M6, A9, A1(M), N7.' });
    if (limited(req)) return res.status(429).json({ error: 'Too many asked for just now: try again in a minute.' });
    try {
      if (!roadBusy.has(ref)) roadBusy.set(ref, road(ref).finally(() => setTimeout(() => roadBusy.delete(ref), 1000)));
      const body = await roadBusy.get(ref);
      if (!body) return res.status(404).json({ error: `No road numbered ${ref} in the UK or Ireland.` });
      res.set('Cache-Control', 'public, max-age=86400');
      res.json(body);
    } catch (e) {
      console.warn(`[roads] ${ref}: ${String(e.message || e).slice(0, 160)}`);
      res.status(502).json({ error: 'The road could not be fetched just now: try again in a minute.' });
    }
  });

  /* ── every model's newest run at a place ─────────────────────────────────────────────────────── */
  const values = new Map();                        // frame file -> its value at a cell
  const framesRoot = (grid) => path.join(DATA, grid === 'uk' ? 'frames' : `frames_${grid}`);
  async function at(file, j, i) {
    const key = `${file}|${j}|${i}`;
    if (values.has(key)) return values.get(key);
    const raw = await gunzip(await fs.promises.readFile(file));
    const n = raw.readUInt32LE(0);
    const h = JSON.parse(raw.subarray(4, 4 + n).toString('utf8'));
    let v = null;
    if (j >= 0 && i >= 0 && j < h.ny && i < h.nx) {
      const q = raw[4 + n + j * h.nx + i];
      if (q !== 255) {
        if (h.scale === 'sqrt') { const a = Math.sqrt(Math.max(h.lo, 0)), b = Math.sqrt(h.hi); v = (a + (q / 254) * (b - a)) ** 2; } else v = h.lo + (q / 254) * (h.hi - h.lo);
      }
    }
    values.set(key, v);
    if (values.size > 200000) values.clear();
    return v;
  }
  const SKIP = new Set(['frost', 'mix', 'consensus', 'mix_eu', 'consensus_eu', 'gefs_aer', 'ecmwf_ensm', 'aifs_ensm', 'icon_epsm', 'replay']);
  app.get('/api/modeldata/point', async (req, res) => {
    const v = String(req.query.v || '');
    const lat = num(req.query.lat, -89, 89), lon = num(req.query.lon, -180, 180);
    const cat = catalog();
    if (!cat || !/^[a-z0-9_]{1,40}$/.test(v) || lat == null || lon == null) return res.status(400).json({ error: 'That place or layer is not one the page can ask for.' });
    const want = req.query.models ? new Set(String(req.query.models).split(',')) : null;
    const out = [];
    for (const m of cat.models || []) {
      if (!m.runs?.length || !(m.variables || []).includes(v) || (want ? !want.has(m.id) : SKIP.has(m.id))) continue;
      const grid = m.grid || 'eu';
      if (!GRIDS[grid]) continue;
      const cell = cellOf(grid, lat, lon);              // the cell the map itself reads there (30 Dec 2026: rounded, it was often the next one)
      if (!cell) continue;
      const [i, j] = cell;
      const r = m.runs.find((rr) => !rr.kept && rr.complete) || m.runs[0];
      const tag = `${r.run.slice(0, 4)}${r.run.slice(5, 7)}${r.run.slice(8, 10)}T${r.run.slice(11, 13)}${r.run.slice(14, 16)}Z`;
      const dir = path.join(framesRoot(grid), m.id, tag, v);
      let done = [];
      try { done = JSON.parse(fs.readFileSync(path.join(dir, 'status.json'), 'utf8')).done || []; } catch { /* not made yet */ }
      const t0 = Date.parse(r.run);
      const series = (await Promise.all([...done].sort((a, b) => a - b).map(async (s) => {
        try { return [t0 + s * 3600e3, await at(path.join(dir, `${s}.bin`), j, i)]; } catch { return null; }
      }))).filter((p) => p && p[1] != null);
      out.push({ id: m.id, label: m.label, run: r.run, made: done.length > 0, values: series.map(([t, val]) => [t, Math.round(val * 100) / 100]) });
    }
    res.set('Cache-Control', 'no-cache');
    res.json({ v, lat, lon, unit: cat.variables?.[v]?.unit || '', label: cat.variables?.[v]?.label || v, models: out });
  });
}
