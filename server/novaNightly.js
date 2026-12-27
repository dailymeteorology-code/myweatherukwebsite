/**
 * TCM NOVA's nightly calibration: every night, on this server, the storm maps of the day that is over are put beside the
 * lightning that came, and the model's numbers learn from it (tools/tcm-nova/nova/nightly/). The runs made on GitHub ask
 * for the newest numbers here before they start.
 *
 * This file starts that job, starts it again when it failed or a night was missed, and serves what it wrote:
 *   /api/nova/nightly               the newest night in full, a line on each night before it, and how the job is doing
 *   /api/nova/nightly/night/:day    one night in full
 *   /api/nova/nightly/numbers       the numbers in force, for the runs
 *
 * Until 26 December 2026 this was a job on GitHub (nova.learn), which often came hours late.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MIN = 60e3;
const FIRST = '2026-12-24';                                // the first day with maps of the engines now in use
const CHECK_EVERY = 5 * MIN;
const AGAIN_AFTER = 45 * MIN;                              // a night that failed, or had no maps to look at yet
const STOP_AFTER = 40 * MIN;
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

/** The UK's date at an instant. */
const ukDate = (t) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);

/** The newest day whose night can be made: over in the UK, and the last map's hour and a half of lightning in. */
export function lastDay(now = Date.now()) {
  const d = ukDate(now - 95 * MIN);                        // the day that was running 95 minutes ago: the one before it is over
  return new Date(Date.parse(`${d}T12:00:00Z`) - 864e5).toISOString().slice(0, 10);
}

/** When the next night can be made. */
export function nextNight(now = Date.now()) {
  const was = lastDay(now);
  let t = Math.floor(now / (5 * MIN)) * 5 * MIN;
  while (lastDay(t) === was) t += 5 * MIN;
  return t;
}

/** What the list says of a night. */
export function lineOf(n) {
  const uk = n.uk || {}, best = (n.maps?.main?.struck || 0) ? n.maps.main.with_a_risk : null;
  const changed = Object.keys(uk.after || {}).filter((k) => uk.after[k] !== uk.before?.[k]).length
    + Object.values(n.trims || {}).reduce((s, t) => s + Object.keys(t.after || t.before || {}).filter((k) => (t.after?.[k] ?? null) !== (t.before?.[k] ?? null)).length, 0);
  const pick = (what, way) => n.scores?.[what]?.[way]?.[0] ?? null;
  return { day: n.day, made: n.made, use: uk.use || null, changed, strikes: n.lightning || null, seen: best,
    loss: Object.fromEntries(['uk', 'europe', 'hyper'].filter((k) => n.scores?.[k]).map((k) => [k, { first: pick(k, 'first'), learned: pick(k, 'learned') }])) };
}

export function mountNightly(app, { data, tool, python, port = process.env.PORT || 8787, schedule = true, start = spawn }) {
  const HOME = path.join(path.dirname(data), 'nightly'), NIGHTS = path.join(HOME, 'nights');
  const job = { running: null, tried: 0, ended: null, error: null };
  const lines = new Map();                                 // a night's line, for as long as its file stays the same

  const days = () => { try { return fs.readdirSync(NIGHTS).map((f) => f.slice(0, -5)).filter((d) => DAY.test(d)).sort().reverse(); } catch { return []; } };
  const night = (d) => readJson(path.join(NIGHTS, `${d}.json`));
  const line = (d) => {
    let stamp;
    try { const s = fs.statSync(path.join(NIGHTS, `${d}.json`)); stamp = `${s.mtimeMs}|${s.size}`; } catch { return null; }
    if (lines.get(d)?.stamp !== stamp) { const n = night(d); lines.set(d, { stamp, line: n && lineOf(n) }); }
    return lines.get(d).line;
  };

  function run(now) {
    fs.mkdirSync(HOME, { recursive: true });
    const log = path.join(HOME, 'job.log');
    try { if (fs.statSync(log).size > 1e6) fs.renameSync(log, `${log}.old`); } catch { /* the first night */ }
    const out = fs.createWriteStream(log, { flags: 'a' });
    out.on('error', (e) => console.warn(`[nova] the calibration's log: ${e.message}`));      // (a full disk, say: never the site's end)
    out.write(`\n=== ${new Date(now).toISOString()}\n`);
    const child = start(python, ['-W', 'ignore', '-m', 'nova.nightly'], { cwd: tool, windowsHide: true,
      env: { ...process.env, PYTHONPATH: tool, PYTHONDONTWRITEBYTECODE: '1', OPENBLAS_NUM_THREADS: '1', NOVA_DATA: data, NOVA_LIGHTNING: `http://127.0.0.1:${port}/api/lightning` } });
    Object.assign(job, { running: child, tried: now });
    try { os.setPriority(child.pid, 10); } catch { /* gone already, or not allowed: it runs like the rest */ }
    let last = '';
    child.stdout?.pipe(out, { end: false });
    child.stderr?.on('data', (b) => { out.write(b); last = (last + b).slice(-2000); });
    const stop = setTimeout(() => child.kill(), STOP_AFTER);
    stop.unref?.();
    const end = (error) => {
      if (job.running !== child) return;
      clearTimeout(stop);
      out.end(`=== ${error || 'done'}\n`);
      Object.assign(job, { running: null, ended: Date.now(), error });
      if (error) console.warn(`[nova] the nightly calibration failed: ${error}`);
      else console.log(`[nova] nightly calibration: ${days()[0] || 'no night yet'}`);
    };
    child.on('error', (e) => end(String(e.message || e)));
    child.on('exit', (code, signal) => end(code === 0 ? null : last.trim().split('\n').at(-1) || `stopped (${signal || code})`));
  }

  /** Starts the job when a night is due that is not here. */
  function check(now = Date.now()) {
    const d = lastDay(now);
    if (job.running || d < FIRST || now - job.tried < AGAIN_AFTER || fs.existsSync(path.join(NIGHTS, `${d}.json`))) return false;
    run(now);
    return true;
  }

  const state = (now = Date.now()) => {
    const newest = days()[0] || null, due = lastDay(now);
    return { newest, made: newest ? line(newest)?.made || null : null, due, waiting: !!(due >= FIRST && (!newest || newest < due)), running: !!job.running,
      failed: !!job.error, next: new Date(nextNight(now)).toISOString() };
  };

  app.get('/api/nova/nightly', (req, res) => {
    const all = days();
    res.set('Cache-Control', 'public, max-age=60');
    res.json({ ...state(), nights: all.map(line).filter(Boolean), latest: all.length ? night(all[0]) : null });
  });
  app.get('/api/nova/nightly/night/:day', (req, res) => {
    const n = DAY.test(req.params.day) ? night(req.params.day) : null;
    if (!n) return res.status(404).json({ error: 'no calibration for that day' });
    res.set('Cache-Control', 'public, max-age=300');
    return res.json(n);
  });
  app.get('/api/nova/nightly/numbers', (req, res) => {
    let text;
    try { text = fs.readFileSync(path.join(HOME, 'numbers.json')); } catch { return res.status(404).json({ error: 'no numbers yet' }); }
    res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
    return res.send(text);
  });

  if (schedule) {
    setTimeout(check, 2 * MIN).unref?.();                  // not while the site itself is starting
    setInterval(check, CHECK_EVERY).unref?.();
  }
  return { check, state };
}
