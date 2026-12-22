/**
 * Weather Patterns: the daily run of engine.py and the API the page reads.
 *
 *   GET  /api/patterns            the issue to show, the run's status and when the next one is due.
 *                                 While a run is going and has finished at least one week, the new
 *                                 issue is shown as it builds (its unfinished week flagged); a run
 *                                 that fails leaves the last good issue in place.
 *        ?issue=<id>              an earlier issue (the last 60 are kept)
 *   GET  /api/patterns/land       the land-sea mask the maps are drawn from
 *   POST /api/patterns/run        admins: start a run now
 *
 * The run starts twice a day, at 12:00 UK time (the models' midnight runs) and 21:30 (their midday
 * runs), and on start-up when the last one was missed. The engine writes its files itself (see
 * engine.py); this side only starts it, follows its progress lines and serves the files, gzipped.
 * The Forecast Confidence Index (server/confidence) follows every run: onPatternsFinished.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { requireAdmin } from '../auth.js';
import { resolvePython } from '../python.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = process.env.PATTERNS_DIR || (fs.existsSync('D:/') ? 'D:/MyWeatherUK-data/patterns' : path.join(HERE, '..', 'data', 'patterns'));
const CACHE = process.env.PATTERNS_CACHE || (fs.existsSync('D:/') ? 'D:/MyWeatherUK-data/patterns-cache' : path.join(HERE, '..', 'data', 'patterns-cache'));
/* the engine's own version: an issue made by another one is replaced as soon as the server starts */
const ENGINE = (() => { try { return /^ENGINE = '([^']+)'/m.exec(fs.readFileSync(path.join(HERE, 'engine.py'), 'utf8'))?.[1] || null; } catch { return null; } })();
const RUN_TIMES = [[12, 0], [21, 30]];      // UK time: the 00 and the 12 UTC ensembles are out by then, summer and winter
const TIMEOUT = 75 * 60e3;
const ID_RE = /^\d{12}$/;

/* ── UK time ────────────────────────────────────────────────────────────── */

function ukParts(d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute };
}
/** The instant of hh:mm UK time on a UK calendar day (the offset is found by trying both). */
function ukInstant(y, m, d, hh, mm) {
  for (const off of [0, 1]) {
    const t = new Date(Date.UTC(y, m - 1, d, hh - off, mm));
    const p = ukParts(t);
    if (p.h === hh && p.d === d) return t;
  }
  return new Date(Date.UTC(y, m - 1, d, hh, mm));
}
/** The most recent run time at or before `now`, and the next one after it. */
function slots(now = new Date()) {
  const all = [];
  for (const k of [-1, 0, 1]) {
    const p = ukParts(new Date(now.getTime() + k * 86400e3));
    for (const [h, m] of RUN_TIMES) all.push(ukInstant(p.y, p.m, p.d, h, m));
  }
  all.sort((x, y) => x - y);
  return { last: all.filter((t) => t <= now).pop(), next: all.find((t) => t > now) };
}
export const lastSlot = () => slots().last;
export const nextSlot = () => slots().next;

/* ── files ──────────────────────────────────────────────────────────────── */

const cache = new Map();                    // file -> { mtime, json, gz }
function readIssue(file) {
  let st;
  try { st = fs.statSync(file); } catch { return null; }
  const hit = cache.get(file);
  if (hit && hit.mtime === st.mtimeMs) return hit;
  try {
    const text = fs.readFileSync(file, 'utf8');
    const json = JSON.parse(text);
    const entry = { mtime: st.mtimeMs, json, text };
    cache.set(file, entry);
    if (cache.size > 12) cache.delete(cache.keys().next().value);
    return entry;
  } catch {
    return null;                            // half-written by another process: try again next time
  }
}
function issueList() {
  try {
    return fs.readdirSync(path.join(DATA, 'issues')).filter((f) => /^\d{12}\.json$/.test(f)).sort().reverse()
      .map((f) => f.slice(0, 12));
  } catch {
    return [];
  }
}

/* ── the run ────────────────────────────────────────────────────────────── */

const status = { running: false, startedAt: null, stage: null, week: null, pct: 0, lastError: null, lastFinished: null, lastSeconds: null };
let timer = null;
const followers = [];                       // called after every run, finished or failed
export const patternsBusy = () => status.running;
export const onPatternsFinished = (fn) => { followers.push(fn); };

function startRun(reason) {
  if (status.running) return false;
  const py = resolvePython();
  Object.assign(status, { running: true, startedAt: new Date().toISOString(), stage: 'starting', week: null, pct: 0, lastError: null });
  console.log(`  [patterns] run started (${reason})`);
  fs.mkdirSync(DATA, { recursive: true });
  const p = spawn(py.cmd, [path.join(HERE, 'engine.py'), DATA, CACHE], { windowsHide: true, env: { ...process.env, ...py.env } });
  try { os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not allowed here: no matter */ }
  let buf = '', err = '', over = false;
  const t0 = Date.now();
  const kill = setTimeout(() => { status.lastError = 'the run took too long and was stopped'; p.kill(); }, TIMEOUT);
  p.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line.startsWith('@progress ')) {
        try { const j = JSON.parse(line.slice(10)); Object.assign(status, { stage: j.stage, week: j.week ?? status.week, pct: j.pct ?? status.pct }); } catch { /* a torn line */ }
      } else if (line.startsWith('@error ')) {
        try { status.lastError = JSON.parse(line.slice(7)).error; } catch { status.lastError = line.slice(7); }
      }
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
      status.lastFinished = new Date().toISOString();
      status.stage = 'done';
      status.pct = 100;
      console.log(`  [patterns] run finished in ${status.lastSeconds} s`);
    } else {
      status.lastError ||= (err.trim().split(/\r?\n/).pop() || `exit ${code}`);
      console.warn(`  [patterns] run failed: ${status.lastError}`);
      // the half-built issue is not shown once its run has died
      try { fs.renameSync(path.join(DATA, 'building.json'), path.join(DATA, 'failed.json')); } catch { /* none */ }
    }
    for (const fn of followers) try { fn(code === 0); } catch (e) { console.warn(`  [patterns] ${e.message}`); }
  };
  p.on('error', (e) => { status.lastError = `could not start Python (${e.message}); set PATTERNS_PYTHON`; done(1); });
  p.on('close', (code) => done(code));
  return true;
}

function schedule() {
  clearTimeout(timer);
  const { next } = slots();
  timer = setTimeout(() => { startRun('daily run'); schedule(); }, Math.max(1000, next - Date.now()));
  timer.unref?.();
}

/** On start-up: run soon if the last run time has no issue (the server was off then), or if the outlook was made by an
    older engine (the site has just been updated). */
function catchUp() {
  const latest = readIssue(path.join(DATA, 'latest.json'))?.json;
  const { last } = slots();
  const updated = !!latest && !!ENGINE && latest.engine !== ENGINE;
  if (!latest || updated || new Date(latest.issued) < last) {
    const t = setTimeout(() => startRun(!latest ? 'first run' : updated ? 'the engine was updated' : 'missed run'), 90e3);
    t.unref?.();
  }
}

/* ── API ────────────────────────────────────────────────────────────────── */

function send(req, res, body) {
  res.set('Cache-Control', 'no-cache');
  res.type('application/json');
  if (/\bgzip\b/.test(req.get('accept-encoding') || '')) {
    res.set('Content-Encoding', 'gzip');
    res.set('Vary', 'Accept-Encoding');
    return res.send(zlib.gzipSync(body, { level: 6 }));
  }
  return res.send(body);
}

export function mountPatterns(app) {
  app.get('/api/patterns', (req, res) => {
    const { next } = slots();
    const issues = issueList();
    let entry = null;
    if (req.query.issue) {
      if (!ID_RE.test(String(req.query.issue))) return res.status(400).json({ error: 'bad issue id' });
      entry = readIssue(path.join(DATA, 'issues', `${req.query.issue}.json`));
      if (!entry) return res.status(404).json({ error: 'no such issue' });
    } else {
      const latest = readIssue(path.join(DATA, 'latest.json'));
      const building = status.running ? readIssue(path.join(DATA, 'building.json')) : null;
      entry = building?.json.weeks?.length && (!latest || building.json.issued > latest.json.issued) ? building : latest;
    }
    const meta = JSON.stringify({
      status: { ...status }, last: readIssue(path.join(DATA, 'latest.json'))?.json.issued || null, next: next.toISOString(), issues,
    });
    const body = entry ? `{"meta":${meta},"issue":${entry.text}}` : `{"meta":${meta},"issue":null}`;
    return send(req, res, body);
  });

  app.get('/api/patterns/land', (req, res) => {
    const land = readIssue(path.join(DATA, 'land.json'));
    if (!land) return res.status(404).json({ error: 'the map is not ready yet' });
    res.set('Cache-Control', 'public, max-age=86400');
    res.type('application/json');
    if (/\bgzip\b/.test(req.get('accept-encoding') || '')) {
      land.gz ||= zlib.gzipSync(land.text);
      res.set('Content-Encoding', 'gzip');
      res.set('Vary', 'Accept-Encoding');
      return res.send(land.gz);
    }
    return res.send(land.text);
  });

  app.post('/api/patterns/run', requireAdmin, (req, res) => {
    const started = startRun(`admin ${req.user?.email || ''}`.trim());
    res.json({ started, status });
  });

  schedule();
  catchUp();
}
