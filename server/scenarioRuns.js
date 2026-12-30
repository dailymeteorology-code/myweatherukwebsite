/* The Scenarios graphic's ways a day could go (29 Dec 2026; two to five of them since 30 Dec), for the admin's Graphic Studio.

     GET /api/pastfuture/scenarios?day=2027-01-01&from=all|ecmwf_ens|aifs_ens|gefs|icon_eps[&n=2-5][&again=1]     (admin)

   { state: 'ready', ...the answer } or { state: 'making', done, total, what } while tools/modeldata/mdata/day_scenarios.py works it out (the page asks
   again every two seconds), or { state: 'failed', error }. The first time for a day takes a few minutes, as the members of two runs of every ensemble
   are read; what was read is kept, so the next question about that day takes seconds. One at a time: the server has two cores.
   An answer stands for half an hour; `again` asks for a new one when it is more than two minutes old. */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'tools', 'modeldata');
export const SCENARIO_FROM = ['all', 'ecmwf_ens', 'aifs_ens', 'gefs', 'icon_eps'];
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const AHEAD_DAYS = 16;

/** The question as asked, or null when it cannot be one: a day from today to sixteen days ahead, and one of the ensembles or all. */
export function scenarioAsked({ day, from = 'all', n = '3' } = {}, now = Date.now()) {
  if (typeof day !== 'string' || !DAY_RE.test(day) || !SCENARIO_FROM.includes(from) || typeof n !== 'string' || !/^[2-5]$/.test(n)) return null;
  const t = Date.parse(`${day}T00:00:00Z`), today = Math.floor(now / 864e5) * 864e5;
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== day || t < today || t > today + AHEAD_DAYS * 864e5) return null;
  return { day, from, n: Number(n) };
}

/* the Python, its progress lines given to `tell` */
function runTool({ day, from, n }, tell, python) {
  return new Promise((done, fail) => {
    const py = python();
    const p = spawn(py.cmd, ['-m', 'mdata.day_scenarios', day, from, String(n)], { cwd: TOOL, windowsHide: true,
      env: { ...process.env, ...py.env, MDATA_GRID: 'eu', PYTHONIOENCODING: 'utf-8', OMP_NUM_THREADS: '1', OPENBLAS_NUM_THREADS: '1' } });
    let out = '', err = '', part = '';
    const timer = setTimeout(() => p.kill(), 40 * 60e3);   // all four take a quarter of an hour or more on a busy server; what is read is kept, so another go carries on
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => {
      const lines = (part + d).split('\n');
      part = lines.pop();
      for (const l of lines) {
        const m = /^P (\d+) (\d+) (.*)/.exec(l);
        if (m) tell({ done: +m[1], total: +m[2], what: m[3].trim() }); else err = `${err}${l}\n`.slice(-1500);
      }
    });
    p.on('error', (e) => { clearTimeout(timer); fail(new Error(`Python could not be started (${e.message})`)); });
    p.on('close', () => {
      clearTimeout(timer);
      let j = null;
      try { j = JSON.parse(out.trim().split('\n').pop()); } catch { /* said below */ }
      if (j?.scenarios) return done(j);
      if (!j?.error) console.warn(`[scenarios] ${day} ${from}: ${err.trim().slice(-400)}`);
      return fail(new Error(j?.error || 'The scenarios could not be worked out just now. Try again in a few minutes.'));
    });
  });
}

/** Keeps the answers and does the work one at a time. ask(question, again) gives what the page is told. */
export function scenarioKeeper({ run, now = Date.now, stands = 30 * 60e3, atOnce = 2 * 60e3 }) {
  const kept = new Map(), jobs = new Map();
  let line = Promise.resolve();
  return function ask(q, again = false) {
    const key = `${q.day}/${q.from}/${q.n}`, job = jobs.get(key), had = kept.get(key);
    if (job) return { state: 'making', ...job };
    if (had?.error) { kept.delete(key); return { state: 'failed', error: had.error }; }              // told once: the next question tries again
    if (had && now() - had.at < (again ? atOnce : stands)) return { state: 'ready', ...had.answer };
    const mine = { done: 0, total: 0, what: jobs.size ? 'Waiting for the one before' : 'Looking for the newest runs' };
    jobs.set(key, mine);
    line = line.then(() => run(q, (p) => Object.assign(mine, p)))
      .then((answer) => kept.set(key, { at: now(), answer }), (e) => kept.set(key, { at: now(), error: e.message }))
      .then(() => { jobs.delete(key); while (kept.size > 12) kept.delete(kept.keys().next().value); });
    return { state: 'making', ...mine };
  };
}

export function mountScenarioRuns(app, { requireAdmin, python }) {
  const ask = scenarioKeeper({ run: (q, tell) => runTool(q, tell, python) });
  app.get('/api/pastfuture/scenarios', requireAdmin, (req, res) => {
    const q = scenarioAsked(req.query);
    res.set('Cache-Control', 'no-store');
    if (!q) return res.status(400).json({ error: 'Pick a day from today to 16 days ahead.' });
    return res.json(ask(q, req.query.again === '1'));
  });
}
