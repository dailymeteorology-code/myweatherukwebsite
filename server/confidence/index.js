/**
 * The Forecast Confidence Index: the run of confidence.py and the API the graph reads.
 *
 *   GET  /api/confidence          the last finished index, the run's status and when the next one is due
 *        ?issue=<id>              an earlier one (the last 60 are kept); an id from Weather Patterns works
 *                                 too: the index made nearest to that issue is given, if there is one
 *   POST /api/confidence/run      admins: work it out now
 *
 * It runs by itself after every Weather Patterns run (so the two never share the small server's
 * processor), and on start-up when the last one was missed. A run that fails is tried once more 20
 * minutes later, and the last good index stays up meanwhile.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { requireAdmin } from '../auth.js';
import { resolvePython } from '../python.js';
import { lastSlot, nextSlot, onPatternsFinished, patternsBusy } from '../patterns/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
/* beside the patterns' own data unless told otherwise, so a server that has that folder needs no new setting */
const PATTERNS = process.env.PATTERNS_DIR || (fs.existsSync('D:/') ? 'D:/MyWeatherUK-data/patterns' : path.join(HERE, '..', 'data', 'patterns'));
const PATTERNS_CACHE = process.env.PATTERNS_CACHE || (fs.existsSync('D:/') ? 'D:/MyWeatherUK-data/patterns-cache' : path.join(HERE, '..', 'data', 'patterns-cache'));
const DATA = process.env.CONFIDENCE_DIR || path.join(PATTERNS, 'confidence');
const CACHE = process.env.CONFIDENCE_CACHE || path.join(PATTERNS_CACHE, 'confidence');
const TIMEOUT = 60 * 60e3;
const RETRY = 20 * 60e3;

const status = { running: false, startedAt: null, stage: null, pct: 0, lastError: null, lastFinished: null, lastSeconds: null };
const later = (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); };

/* ── files ──────────────────────────────────────────────────────────────── */

const files = new Map();                                   // file -> { mtime, json, text }
function read(file) {
  let st;
  try { st = fs.statSync(file); } catch { return null; }
  const hit = files.get(file);
  if (hit?.mtime === st.mtimeMs) return hit;
  try {
    const text = fs.readFileSync(file, 'utf8');
    const entry = { mtime: st.mtimeMs, json: JSON.parse(text), text };
    files.set(file, entry);
    if (files.size > 8) files.delete(files.keys().next().value);
    return entry;
  } catch {
    return null;                                           // being written: the next request gets it
  }
}
const latest = () => read(path.join(DATA, 'latest.json'));
const ids = () => {
  try { return fs.readdirSync(path.join(DATA, 'issues')).filter((f) => /^\d{12}\.json$/.test(f)).map((f) => f.slice(0, 12)).sort(); } catch { return []; }
};
const at = (id) => Date.UTC(+id.slice(0, 4), +id.slice(4, 6) - 1, +id.slice(6, 8), +id.slice(8, 10), +id.slice(10, 12));
/** The index made with, or soonest after, the patterns issue `id`: within 3 hours, or none. */
function nearest(id) {
  const t = at(id), near = ids().map((x) => [Math.abs(at(x) - t), x]).sort((a, b) => a[0] - b[0])[0];
  return near && near[0] <= 3 * 3600e3 ? read(path.join(DATA, 'issues', `${near[1]}.json`)) : null;
}

/* ── the run ────────────────────────────────────────────────────────────── */

export function startConfidence(reason, retry = true) {
  if (status.running || patternsBusy()) return false;
  const py = resolvePython();
  Object.assign(status, { running: true, startedAt: new Date().toISOString(), stage: 'starting', pct: 0, lastError: null });
  console.log(`  [confidence] run started (${reason})`);
  fs.mkdirSync(DATA, { recursive: true });
  const t0 = Date.now();
  let buf = '', err = '', over = false;
  const p = spawn(py.cmd, [path.join(HERE, 'confidence.py'), DATA, CACHE], { windowsHide: true, env: { ...process.env, ...py.env } });
  try { os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not allowed here: no matter */ }
  const kill = setTimeout(() => { status.lastError = 'the run took too long and was stopped'; p.kill(); }, TIMEOUT);
  p.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      try {
        if (line.startsWith('@progress ')) { const j = JSON.parse(line.slice(10)); Object.assign(status, { stage: j.stage, pct: j.pct ?? status.pct }); }
        else if (line.startsWith('@error ')) status.lastError = JSON.parse(line.slice(7)).error;
      } catch { /* a torn line */ }
    }
  });
  p.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
  const done = (code) => {
    if (over) return;
    over = true;
    clearTimeout(kill);
    status.running = false;
    status.lastSeconds = Math.round((Date.now() - t0) / 1000);
    if (code === 0) {
      Object.assign(status, { lastFinished: new Date().toISOString(), stage: 'done', pct: 100 });
      console.log(`  [confidence] run finished in ${status.lastSeconds} s`);
    } else {
      status.lastError ||= err.trim().split(/\r?\n/).pop() || `exit ${code}`;
      console.warn(`  [confidence] run failed: ${status.lastError}`);
      if (retry) later(() => startConfidence('second try', false), RETRY);
    }
  };
  p.on('error', (e) => { status.lastError = `could not start Python (${e.message})`; done(1); });
  p.on('close', done);
  return true;
}

/* ── API ────────────────────────────────────────────────────────────────── */

export function mountConfidence(app) {
  app.get('/api/confidence', (req, res) => {
    const id = req.query.issue ? String(req.query.issue) : '';
    if (id && !/^\d{12}$/.test(id)) return res.status(400).json({ error: 'bad issue id' });
    const entry = id ? nearest(id) : latest();
    const meta = JSON.stringify({ status, last: latest()?.json.issued || null, next: nextSlot().toISOString(), issues: ids().reverse() });
    const body = `{"meta":${meta},"issue":${entry ? entry.text : 'null'}}`;
    res.set('Cache-Control', 'no-cache');
    res.type('application/json');
    if (!/\bgzip\b/.test(req.get('accept-encoding') || '')) return res.send(body);
    res.set('Content-Encoding', 'gzip');
    res.set('Vary', 'Accept-Encoding');
    return res.send(zlib.gzipSync(body));
  });

  app.post('/api/confidence/run', requireAdmin, (req, res) => {
    const started = startConfidence(`admin ${req.user?.email || ''}`.trim());
    res.json({ started, busy: !started && patternsBusy() ? 'Weather Patterns is being worked out: this follows it' : null, status });
  });

  onPatternsFinished(() => later(() => startConfidence('after Weather Patterns'), 5e3));
  /* start-up: the patterns' own catch-up begins after 90 s and brings this with it; when the patterns are up to
     date and this is not (a new feature, or a server stopped between the two), it runs on its own */
  later(() => {
    const l = latest()?.json;
    if (!l || new Date(l.issued) < lastSlot()) startConfidence(l ? 'missed run' : 'first run');
  }, 4 * 60e3);
}
