/**
 * The run clock (26 Dec 2026, the user: "on the run status have a countdown and bar till the next run is finished and when the next one is
 * run. Also have the average run time for each model"): when each of our models last ran, when it runs next and how long that takes.
 *
 *   GET /api/runs   { now, models: [{ id, going, next, last, seconds, runs }] }
 *                   going, next: { run, start, ready }: the run's own time, when it was or will be started, when it should be on the site
 *                   seconds: how long a run takes to make, on average; runs: over how many
 *
 * All of it is measured. The storm and snow models are made on GitHub's servers, where a job asks about every nine minutes what is due and
 * starts it. It notes every ask and every start (starts.json in the releases nova-state and tcm-frost: tools/tcm-nova/route_ci.py,
 * tools/tcm-frost/frost/route.py), so the next start is known to within seconds. A run's own notes say when it was finished, and this server
 * when it was here. TCM V3 is started by the first of the same asks after 03:00 and 15:00 (.github/workflows/nova.yml). MWUK and MWUK SHORT
 * are made by this server itself (modelData.js), once the models they are made of are in: from then until their much-used layers are.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIN = 60e3, H = 3600e3;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = process.env.NOVA_REPO || 'dailymeteorology-code/myweatherukwebsite';
const NOTES = { nova: 'nova-state', frost: 'tcm-frost' };
const KEEP = 40, AVERAGE_OF = 20;

/* job: the work that makes it (the hourly runs of the UK and then of Europe are one job); move: how long a finished run takes to get here
   and be unpacked, until that has been measured; most: a start with nothing to show for it after this long came to nothing */
export const RUN_MODELS = {
  mainh: { job: 'hourly', move: 75e3, most: 25 * MIN },
  main: { job: 'main', move: 150e3, most: 45 * MIN },
  europeh: { job: 'hourly', move: 90e3, most: 25 * MIN },
  europe: { job: 'europe', move: 150e3, most: 65 * MIN },
  hyper: { job: 'hyper', move: 75e3, most: 25 * MIN },
  v3: { job: 'v3', move: 5 * MIN, most: 3 * H },
  frost: { job: 'uk', move: 120e3, most: 4 * H },
  frost_eu: { job: 'eu', move: 150e3, most: 4 * H },
  consensus: { job: 'consensus', move: 0, most: 5 * H },
  mix: { job: 'mix', move: 0, most: 5 * H },
};
const mean = (x) => x.reduce((a, b) => a + b, 0) / x.length;
const iso = (t) => (t == null ? null : new Date(t).toISOString());

/* ── what is known: asked { nova, frost }: [time]; starts { job }: [[run, started]]; runs { model }: [[run, made, here or null]], times in ms ── */
export const fresh = () => ({ asked: { nova: [], frost: [] }, starts: {}, runs: {} });
export function addStart(st, job, run, at) {
  if (!(run > 0 && at > 0)) return false;
  const rows = (st.starts[job] ||= []);
  if (rows.some(([, a]) => Math.abs(a - at) < 1000)) return false;
  rows.push([run, at]);
  rows.sort((a, b) => a[1] - b[1]);
  rows.splice(0, Math.max(0, rows.length - KEEP));
  return true;
}
export function addRun(st, model, run, made, here = null) {
  if (!(run > 0 && made > 0)) return false;
  const rows = (st.runs[model] ||= []), old = rows.find(([r, m]) => r === run && Math.abs(m - made) < 1000);
  if (old) { if (old[2] || !here) return false; old[2] = here; return true; }
  rows.push([run, made, here]);
  rows.sort((a, b) => a[1] - b[1]);
  rows.splice(0, Math.max(0, rows.length - KEEP));
  return true;
}
/** A note of the asks and starts (starts.json), taken in. */
export function takeNote(st, which, note) {
  let any = false;
  const asked = [...new Set([...st.asked[which], ...(note?.asked || []).map((x) => Date.parse(x)).filter(Number.isFinite)])].sort((a, b) => a - b).slice(-24);
  if (asked.at(-1) !== st.asked[which].at(-1)) any = true;
  st.asked[which] = asked;
  for (const job of which === 'nova' ? ['main', 'europe', 'hourly', 'hyper'] : ['uk', 'eu']) {
    for (const r of note?.[job] || []) if (addStart(st, job, Date.parse(r?.[0]), Date.parse(r?.[1]))) any = true;
  }
  if (which === 'nova' && asked.length) {                                // TCM V3's start is that of the first ask after its time
    const run = v3At(asked.at(-1)), at = asked.find((t) => t >= run);
    if (at - run < 30 * MIN && !(st.starts.v3 || []).some(([r]) => r === run) && addStart(st, 'v3', run, at)) any = true;
  }
  return any;
}

/* ── how long things take ── */
/** How long each of a model's last runs took to make, in ms: from the last start before it was finished. */
export function took(st, model) {
  const { job, most } = RUN_MODELS[model], starts = st.starts[job] || [];
  return (st.runs[model] || []).map(([, made]) => {
    const s = starts.filter(([, at]) => at < made).at(-1);
    return s && made - s[1] <= most ? made - s[1] : null;
  }).filter((x) => x != null).slice(-AVERAGE_OF);
}
/** From finished to on the site (a run fetched long after, when the site had been away, tells nothing). */
function moving(st, model) {
  const x = (st.runs[model] || []).filter(([, made, here]) => here && here - made < 30 * MIN).map(([, made, here]) => Math.max(0, here - made)).slice(-10);
  return x.length > 1 ? mean(x) : RUN_MODELS[model].move;
}

/* ── when the next is started ── */
/** When the job that starts the runs asks next what is due, at `t` or later. Each ask starts the wait for the next; one brought forward by a finished run is no part of the rhythm. */
export function nextAsk(asked, t) {
  const a = asked.slice(-10), last = a.at(-1), gaps = a.slice(1).map((x, i) => x - a[i]).filter((g) => g > 7 * MIN && g < 14 * MIN);
  const step = gaps.length ? mean(gaps) : 9.3 * MIN;
  if (!last || t - last > 45 * MIN) return t + step / 2;                 // no rhythm known: half a wait, on average
  return last + Math.max(1, Math.ceil((t - last) / step)) * step;
}
const ukHour = (t) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', hourCycle: 'h23' }).format(t));
const isMain = (t) => ukHour(t) % 6 === 3;                               // 03, 09, 15 and 21 by the UK's clock
const mainAt = (t) => { let h = Math.floor(t / H) * H; while (!isMain(h)) h -= H; return h; };
const mainAfter = (t) => { let h = Math.floor(t / H) * H + H; while (!isMain(h)) h += H; return h; };
const v3At = (t) => { let h = Math.floor(t / H) * H; while (ukHour(h) % 12 !== 3) h -= H; return h; };      // 03 and 15 by the UK's clock
const Q = 15 * MIN, PICTURE = 5.5 * MIN;                                 // a radar picture is there some five minutes after its time
const SOURCES = 8.5 * H;                                                 // MWUK FROST's sources are all in this long after a run's time (frost/route.py)
const AGAIN = 25e3;                                                      // a finished Main Run has the next ask come at once
const OWN = 3 * H;                                                       // MWUK's and MWUK SHORT's whole runs: every three hours

function nextStart(st, job, now) {
  const begun = (run) => (st.starts[job] || []).some(([r]) => r >= run);
  const ask = (which, t) => nextAsk(st.asked[which], Math.max(t, now));
  /* what is made from the UK's Main Run of the same time follows it */
  const afterMain = (run) => {
    const made = (st.runs.main || []).filter(([r]) => r === run).at(-1)?.[1], c = !made && clockOf(st, 'main', now);
    const of = made || [c.going, c.next].filter((x) => x?.run === run).map((x) => x.start + c.average)[0];
    return of + AGAIN > now ? of + AGAIN : made ? ask('nova', now) : now;
  };
  if (job === 'main' || job === 'europe') {
    const run = begun(mainAt(now)) ? mainAfter(now) : mainAt(now);
    return { run, start: job === 'main' ? ask('nova', run) : afterMain(run) };
  }
  if (job === 'hourly') {
    const h = Math.floor(now / H) * H, run = begun(h) ? h + H : h;
    return { run, start: isMain(run) ? afterMain(run) : ask('nova', run) };
  }
  if (job === 'hyper') {
    const last = Math.max(0, ...(st.starts.hyper || []).map(([r]) => r));
    for (let a = ask('nova', now), i = 0; i < 5; i += 1, a = nextAsk(st.asked.nova, a + 1000)) {
      const run = Math.floor((a - PICTURE) / Q) * Q;
      if (run > last) return { run, start: a };
    }
    return null;
  }
  if (job === 'v3') {
    const due = v3At(now), run = begun(due) || (st.runs.v3 || []).some(([r]) => r >= due) ? v3At(due + 14 * H) : due;
    return { run, start: ask('nova', run) };
  }
  if (job === 'uk' || job === 'eu') {
    const c = Math.floor((now - SOURCES) / (6 * H)) * 6 * H, run = begun(c) ? c + 6 * H : c;
    return { run, start: ask('frost', run + SOURCES) };
  }
  /* MWUK's: as long after its time as the runs of the same hours were before it */
  const rows = st.starts[job] || [];
  if (!rows.length) return null;
  let run = rows.at(-1)[0] + OWN;
  const lag = () => { const like = rows.filter(([r]) => (run - r) % (2 * OWN) === 0); return mean((like.length ? like : rows).slice(-6).map(([r, at]) => at - r)); };
  while (run + lag() + 2.5 * H < now) run += OWN;                        // one that never came
  return { run, start: Math.max(run + lag(), now) };
}

/** One model's clock. Times in ms; `ready` is null until a first run has been measured. */
export function clockOf(st, model, now) {
  const { job, most } = RUN_MODELS[model], all = took(st, model), average = all.length ? mean(all) : 0, move = moving(st, model);
  const runs = st.runs[model] || [], s = (st.starts[job] || []).at(-1), last = runs.at(-1);
  const until = (x) => x && { ...x, ready: all.length ? x.start + average + move : null };
  /* here: made since that start, or a run of that time is here already and is only being made once more, from newer data (Europe's hourly
     one after its full run; the UK's, of the same job, is not made again at all). What this server makes itself is here once it is made */
  const here = s && runs.some(([r, made, at]) => (made > s[1] || r >= s[0]) && (at || !RUN_MODELS[model].move));
  return {
    going: s && !here && now - s[1] < most ? until({ run: s[0], start: s[1] }) : null, next: until(nextStart(st, job, now)),
    last: last ? { run: last[0], here: last[2] || last[1] } : null, average, runs: all.length,
  };
}

/* ── kept on the drive ── */
let state = fresh(), file = null, saving = null;
const save = () => {
  if (!file || saving) return;
  saving = setTimeout(() => { saving = null; fs.promises.writeFile(file, JSON.stringify(state)).catch((e) => console.warn(`[runs] ${e.message}`)); }, 2000);
  saving.unref?.();
};
/** What is not known of a model yet, from the runs it begins with (runClock.first.json): all of it the first time, later a model that has
    come onto the clock since. What is known of the others stays as it is. */
export function beginWith(st, first) {
  let any = false;
  for (const [k, add] of [['starts', addStart], ['runs', addRun]]) {
    for (const [of, rows] of Object.entries(first[k])) if (!st[k][of]?.length) for (const [r, a] of rows) any = add(st, of, Date.parse(r), Date.parse(a)) || any;
  }
  return any;
}
/** Where it is kept. It begins with runs of December 2026, from GitHub's public record of the jobs. */
export function openClock(dir) {
  if (file) return;
  file = path.join(dir, 'run_clock.json');
  try { state = { ...fresh(), ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { /* the first time */ }
  try { if (beginWith(state, JSON.parse(fs.readFileSync(path.join(HERE, 'runClock.first.json'), 'utf8')))) save(); } catch (e) { console.warn(`[runs] ${e.message}`); }
}
/** A run of ours was started, or is here: `run` its own time, `made` when it was finished. */
export const runBegan = (job, run, at = Date.now()) => { if (addStart(state, job, run, at)) save(); };
export const runHere = (model, run, made, here = Date.now()) => { if (RUN_MODELS[model] && addRun(state, model, run, made, here)) save(); };
/** The models being made right now, out of these. */
export const beingMade = (models, now = Date.now()) => models.filter((m) => clockOf(state, m, now).going);
export const madeNow = (model, now = Date.now()) => clockOf(state, model, now).going?.run ?? null;

/** What the jobs on GitHub have noted since. A file of a release does not count against the hourly limit of GitHub's API. */
export async function readStarts(which) {
  try {
    const r = await fetch(`https://github.com/${REPO}/releases/download/${NOTES[which]}/starts.json`, { headers: { 'User-Agent': 'MyWeatherUK' }, signal: AbortSignal.timeout(20000) });
    if (r.ok && takeNote(state, which, await r.json())) save();          // not ok: it is being replaced just now
  } catch { /* the next look is a minute away */ }
}

/** The answer of /api/runs. */
export function runsNow(now = Date.now(), st = state) {
  const say = (x) => x && { run: iso(x.run), start: iso(x.start), ready: iso(x.ready) };
  return { now: iso(now), models: Object.keys(RUN_MODELS).map((id) => {
    const c = clockOf(st, id, now);
    return { id, going: say(c.going), next: say(c.next), last: c.last && { run: iso(c.last.run), here: iso(c.last.here) }, seconds: c.runs ? Math.round(c.average / 1000) : null, runs: c.runs };
  }) };
}
export function installRunClock(app) {
  app.get('/api/runs', (_req, res) => { res.set('Cache-Control', 'no-store'); res.json(runsNow()); });
}
