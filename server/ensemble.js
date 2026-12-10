/* Model Data's Ensemble view (9 Dec 2026, at the user's request: "see a ensembles individual runs on the map,
   have a full ensemble map like showing low pressure tracks ... spaghetti plots ... see the data in a graph as
   well on a new dedicated ensemble page ... also have a control run and a average show").

   The members themselves are the Chances view's frames (mdata/ens.py), read by the page as they are. Here:

   GET /api/modeldata/ens/tracks?ens=&run=            the run's Lows and Highs, every member's track of each
       (mdata/tracks.py, made from the members' sea-level pressure and kept beside it). While the pressure is
       still being made: { state: 'making', done, total }.
   GET /api/modeldata/ens/control/:ens/:run/:f/:step  the control run's frame of a field, one row in the
       members' format (mdata/ensctl.py); 202 while it is being made (asking starts it), 204 where there is none.
   GET /api/modeldata/ens/point?ens=&run=&f=&lat=&lon=  every member's value at a place through the run, with
       the control's, read from the frames already made (asking starts the field if it is not).

   One Python job at a time, and never one a second time while it runs: the tracks of a whole run take a minute
   or two on the server's two cores, then seconds for each batch of new steps (each step's centres are kept). */
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { promisify } from 'util';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { resolveEnsPython } from './pastFuture/index.js';
import { GRIDS, projection } from '../src/lib/modelGrids.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.resolve(HERE, '..', 'tools', 'modeldata');
const gunzip = promisify(zlib.gunzip);
const RUN_RE = /^\d{8}T\d{4}Z$/;
const FIELD_RE = /^[a-z0-9_]{2,20}$/;
const TRACKS_V = 2;                                 // mdata/tracks.py V
const CONTROL_IN_FRAME = new Set(['gefs']);         // its control is the members' first row
const HAS_CONTROL_FILE = new Set(['ecmwf_ens', 'aifs_ens']);

/* ── Python, one job at a time ─────────────────────────────────────────────────────────────────── */
const jobs = new Map();                             // key -> promise
const waiting = [];
let busy = false;
function pump() {
  if (busy || !waiting.length) return;
  busy = true;
  const { module, args, resolve } = waiting.shift();
  const py = resolveEnsPython();
  let out = '', err = '', child;
  const done = (j) => { busy = false; resolve(j); pump(); };
  try {
    child = spawn(py.cmd, ['-m', module, ...args], { cwd: TOOL, windowsHide: true,
      env: { ...process.env, ...py.env, PYTHONIOENCODING: 'utf-8', MDATA_GRID: 'eu', MDATA_LANE: 'background' } });
  } catch (e) { return done({ error: String(e.message || e) }); }
  const timer = setTimeout(() => child.kill(), 12 * 60e3);
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err = (err + d).slice(-1500); });
  child.on('error', (e) => { clearTimeout(timer); done({ error: String(e.message || e) }); });
  child.on('exit', () => {
    clearTimeout(timer);
    try { done(JSON.parse(out.trim().split('\n').pop() || '{}')); } catch { done({ error: err.slice(-300) || 'no answer' }); }
  });
}
/** Run a module once for a key (asked again while it runs, the same run answers). Never rejects. */
function once(key, module, args) {
  if (!jobs.has(key)) {
    const p = new Promise((resolve) => { waiting.push({ module, args, resolve }); pump(); })
      .then((j) => { if (j?.error) console.warn(`[ensemble] ${key}: ${j.error}`); return j; })
      .finally(() => jobs.delete(key));
    jobs.set(key, p);
  }
  return jobs.get(key);
}

const hits = new Map();
function limited(req, most = 40) {
  const ip = String(req.get('cf-connecting-ip') || req.get('x-forwarded-for') || req.ip || '').split(',')[0].trim();
  const now = Date.now();
  const a = (hits.get(ip) || []).filter((t) => now - t < 60e3);
  a.push(now);
  hits.set(ip, a);
  if (hits.size > 5000) hits.clear();
  return a.length > most;
}
const readJson = async (f) => { try { return JSON.parse(await fs.promises.readFile(f, 'utf8')); } catch { return null; } };
const runIso = (tag) => `${tag.slice(0, 4)}-${tag.slice(4, 6)}-${tag.slice(6, 8)}T${tag.slice(9, 11)}:${tag.slice(11, 13)}:00+00:00`;
const tagOf = (iso) => new Date(iso).toISOString().replace(/[-:]/g, '').slice(0, 13) + 'Z';

/** frameDir(model, runTag, field) and ensureJob(model, runTag, field) are Model Data's own (server/modelData.js);
    catalog() its catalogue as it stands. */
export function mountEnsemble(app, { frameDir, ensureJob, catalog }) {
  /* an ensemble, one of its runs and one of its fields, as the catalogue lists them */
  const known = (ens, run, f) => {
    if (!RUN_RE.test(String(run || '')) || (f != null && !FIELD_RE.test(String(f)))) return null;
    const e = (catalog()?.ensembles || []).find((x) => x.id === ens);
    if (!e || (f != null && !(e.fields || []).includes(f))) return null;
    const r = (e.runs || []).find((x) => tagOf(x.run) === run);
    return r ? { e, r } : null;
  };
  /* the field's frames: asked for (as someone looking at it) unless they are all made */
  const status = async (ens, run, f) => {
    const st = await readJson(path.join(frameDir(ens, run, f), 'status.json'));
    if (!st || st.state !== 'complete') { try { ensureJob(ens, run, f); } catch { /* the queue is full: the next ask tries again */ } }
    return st;
  };

  /* ── Lows and Highs ── */
  const built = new Map();                          // key -> the steps the kept file was made from
  app.get('/api/modeldata/ens/tracks', async (req, res) => {
    const ens = String(req.query.ens || ''), run = String(req.query.run || '');
    const k = known(ens, run, 'mslp');
    if (!k) return res.status(400).json({ error: 'That ensemble or run is not one the page can ask for.' });
    if (limited(req)) return res.status(429).json({ error: 'Too many asked for just now: try again in a minute.' });
    const dir = frameDir(ens, run, 'mslp');
    const st = await status(ens, run, 'mslp');
    const done = st?.done?.length || 0, total = st?.steps?.length || k.r.steps?.length || 0;
    res.set('Cache-Control', 'no-cache');
    if (done < 3) return res.json({ state: 'making', done, total });
    const file = path.join(dir, 'tracks.json.gz');
    const key = `tracks/${ens}/${run}`;
    let have = built.get(key);
    if (have == null) {
      try { const j = JSON.parse(await gunzip(await fs.promises.readFile(file))); have = j.v === TRACKS_V ? j.steps.length : 0; } catch { have = 0; }
      built.set(key, have);
      if (built.size > 200) built.delete(built.keys().next().value);
    }
    /* made again when the run is all in, or eight more steps have come since (two days of a run) */
    const stale = have < done && (st.state === 'complete' || done - have >= 8 || !have);
    if (stale) once(key, 'mdata.tracks', [ens, runIso(run)]).then((j) => { if (j?.ok) built.set(key, j.steps); });
    if (!have) return res.json({ state: 'making', done, total, tracking: true });
    try {
      const buf = await fs.promises.readFile(file);
      res.set({ 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'X-Ens-Steps': `${have}/${total}` });
      res.end(buf);
    } catch { res.json({ state: 'making', done, total, tracking: true }); }
  });

  /* ── the control run's frame ── */
  app.get('/api/modeldata/ens/control/:ens/:run/:f/:step', async (req, res) => {
    const { ens, run, f, step } = req.params;
    if (!/^\d{1,3}$/.test(step) || !known(ens, run, f)) return res.status(400).end();
    if (!HAS_CONTROL_FILE.has(ens)) return res.status(204).end();          // in the members' frame, or none
    const dir = frameDir(ens, run, f);
    try {
      const buf = await fs.promises.readFile(path.join(dir, `${step}.ctl`));
      res.set({ 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'gzip', 'Cache-Control': 'public, max-age=86400, immutable' });
      return res.end(buf);
    } catch { /* not made */ }
    res.set('Cache-Control', 'no-cache');
    if (fs.existsSync(path.join(dir, `${step}.noctl`))) return res.status(204).end();   // the control has no such step
    if (!fs.existsSync(path.join(dir, `${step}.bin`))) return res.status(204).end();   // the members are not made yet either
    once(`ctl/${ens}/${run}/${f}`, 'mdata.ensctl', [ens, runIso(run), f]);
    res.status(202).end();                                                             // being made: ask again shortly
  });

  /* ── every member at a place ── */
  const kept = new Map();                           // key -> { at, body }
  let reading = 0;
  app.get('/api/modeldata/ens/point', async (req, res) => {
    const ens = String(req.query.ens || ''), run = String(req.query.run || ''), f = String(req.query.f || '');
    const lat = Number(req.query.lat), lon = Number(req.query.lon);
    const k = known(ens, run, f);
    if (!k || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 89 || Math.abs(lon) > 180) {
      return res.status(400).json({ error: 'That place, ensemble or layer is not one the page can ask for.' });
    }
    if (limited(req)) return res.status(429).json({ error: 'Too many asked for just now: try again in a minute.' });
    const [gx, gy] = projection('eu').toGrid(lon, lat);
    if (gx < 0 || gy < 0 || gx >= GRIDS.eu.nx || gy >= GRIDS.eu.ny) return res.status(400).json({ error: 'That place is off this map.' });
    const dir = frameDir(ens, run, f);
    const st = await status(ens, run, f);
    const steps = [...(st?.done || [])].sort((a, b) => a - b);
    res.set('Cache-Control', 'no-cache');
    const total = st?.steps?.length || k.r.steps?.length || 0;
    if (!steps.length) return res.json({ state: 'making', done: 0, total });
    if (HAS_CONTROL_FILE.has(ens) && !fs.existsSync(path.join(dir, `${steps[0]}.ctl`)) && !fs.existsSync(path.join(dir, `${steps[0]}.noctl`))) {
      once(`ctl/${ens}/${run}/${f}`, 'mdata.ensctl', [ens, runIso(run), f]);
    }
    const key = `${ens}/${run}/${f}/${Math.floor(gx / 3)}/${Math.floor(gy / 3)}/${steps.length}`;
    const hit = kept.get(key);
    if (hit && Date.now() - hit.at < 10 * 60e3) return res.json(hit.body);
    if (reading >= 2) return res.status(503).json({ error: 'Busy reading another place: try again in a moment.' });
    reading += 1;
    try {
      const t0 = Date.parse(k.r.run);
      let members = null, n = 0;
      const control = [];
      let anyControl = false;
      const value = (head, q) => {
        if (q === 255) return null;
        const lo = Number(head.lo), hi = Number(head.hi), x = q / 254;
        const v = head.scale === 'sqrt' ? (Math.sqrt(Math.max(lo, 0)) + (Math.sqrt(hi) - Math.sqrt(Math.max(lo, 0))) * x) ** 2 : lo + (hi - lo) * x;
        return Math.round(v * 10) / 10;
      };
      const open = async (file) => {
        const raw = await gunzip(await fs.promises.readFile(file));
        const hn = raw.readUInt32LE(0), head = JSON.parse(raw.subarray(4, 4 + hn).toString());
        const kk = head.k || 3, i = Math.min(head.nx - 1, Math.floor(gx / kk)), j = Math.min(head.ny - 1, Math.floor(gy / kk));
        return { head, raw, at: (m) => raw[4 + hn + m * head.nx * head.ny + j * head.nx + i] };
      };
      const times = [], used = [];
      for (const s of steps) {                      // one at a time: each is 8 MB once unpacked
        let fr;
        try { fr = await open(path.join(dir, `${s}.bin`)); } catch { continue; }
        const inFrame = CONTROL_IN_FRAME.has(ens) ? 1 : 0;
        const count = fr.head.members - inFrame;
        if (!members) { n = count; members = Array.from({ length: n }, () => []); }
        for (let m = 0; m < n; m++) members[m].push(m < count ? value(fr.head, fr.at(m + inFrame)) : null);
        let c = inFrame ? value(fr.head, fr.at(0)) : null;
        if (!inFrame && HAS_CONTROL_FILE.has(ens)) {
          try { const cf = await open(path.join(dir, `${s}.ctl`)); c = value(cf.head, cf.at(0)); } catch { /* not made (yet) */ }
        }
        if (c != null) anyControl = true;
        control.push(c);
        times.push(t0 + s * 3600e3);
        used.push(s);
      }
      const body = { state: st.state === 'complete' ? 'complete' : 'partial', ens, run: k.r.run, f, lat, lon, steps: used, times,
        members: members || [], control: anyControl ? control : null, done: used.length, total };
      if (anyControl || !HAS_CONTROL_FILE.has(ens)) { kept.set(key, { at: Date.now(), body }); if (kept.size > 120) kept.delete(kept.keys().next().value); }
      res.json(body);
    } catch (e) {
      res.status(500).json({ error: `Could not read the members here (${String(e.message || e).slice(0, 120)}).` });
    } finally { reading -= 1; }
  });
}
