/**
 * How the outlooks the site makes by itself are kept (server/tcmOutlook.js: thunderstorms; server/snowOutlook.js: snow): a file a day with
 * every issue made for it, the archive's list, and the run last worked through.
 *
 * A day's outlook is renewed by every run that still covers at least half of that day; then it is final, and what was said two days before,
 * the day before and on the day are all kept. For the rest of the day the page shows a newer one (`now`), which the archive does not count.
 *
 * Files: <dir>/days/<date>.json, <dir>/index.json (the archive's list), <dir>/state.json.
 */
import path from 'node:path';
import { addDays, readJson, ukDate, writeFile } from './tools.js';

const SAFE_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** v: the form of an issue; another number makes the days still open again. A run is { id, made }: `made` changes when it is made again. */
export function keeper(dir, v) {
  const dayFile = (date) => path.join(dir, 'days', `${date}.json`), stateFile = path.join(dir, 'state.json'), indexFile = path.join(dir, 'index.json');
  const save = (date, f) => writeFile(dayFile(date), JSON.stringify(f));
  const from = (x, run) => x?.run_id === run.id && x.v === v && (x.run_made || null) === (run.made || null);
  const day = (date) => (SAFE_DAY.test(date) ? readJson(dayFile(date)) : null);
  const state = () => readJson(stateFile);
  /* what the page shows for a day: the newest one made for it */
  const current = (f) => {
    const leads = Object.keys(f?.issues || {}).map(Number).sort((a, b) => a - b), x = f?.now || (leads.length ? f.issues[String(leads[0])] : null);
    return x && { ...x, final: !!f.final };
  };
  return {
    day, state,
    /** Has this day an issue from this very run, in this very form? */
    has(date, run) { const f = day(date); return !!f && [...Object.values(f.issues), f.now].some((x) => from(x, run)); },
    /** No run covers half of the day any more: what was said last is final. */
    close(date) { const f = day(date); if (f && !f.final && Object.keys(f.issues).length) { f.final = true; save(date, f); } },
    /** An issue in its place of the three, or (`late`) as what the page shows for the rest of the day. */
    put(issue, late) {
      const { date } = issue, f = day(date) || { date, issues: {} };
      if (late) f.now = issue;
      else { f.issues[String(issue.lead_day)] = issue; delete f.now; f.final = false; }
      f.updated_utc = issue.made_utc;
      save(date, f);
    },
    /** A run worked through: its issues ([{ …, late }]) go into the archive's list. */
    done(run, issues, now) {
      const kept = issues.filter((i) => !i.late);
      if (kept.length) {
        const index = readJson(indexFile) || { days: {} };
        for (const i of kept) index.days[i.date] = { expected: i.expected, level: i.level, headline: i.headline, peak_pct: i.peak_pct, made_utc: i.made_utc, lead_day: i.lead_day };
        writeFile(indexFile, JSON.stringify(index));
      }
      writeFile(stateFile, JSON.stringify({ v, run_id: run.id, run_made: run.made || null, checked_utc: now.toISOString(), made: issues.length }));
    },
    did(run) { const s = state(); return s?.run_id === run.id && s.v === v && (s.run_made || null) === (run.made || null); },
    /** Today and the two days after it. */
    latest(now) { return [0, 1, 2].map((k) => { const date = addDays(ukDate(now), k); return current(readJson(dayFile(date))) || { date, missing: true }; }); },
    archive() { return Object.entries((readJson(indexFile) || { days: {} }).days).map(([date, x]) => ({ date, ...x })).sort((a, b) => (a.date < b.date ? 1 : -1)); },
  };
}

/** A look for a newer run: the newest one is worked through once, one at a time, and one that failed is tried again after five minutes.
    newest(): the run, or null; none: what to say then; build(id, { now }). */
export function watcher({ keep, newest, none, build, log, name }) {
  let busy = null, failed = null;
  return async function check(now = new Date()) {
    if (busy) return busy;
    const run = newest();
    if (!run) return { skipped: none };
    if (failed?.id === run.id && now - failed.at < 5 * 60e3) return { run_id: run.id, skipped: 'it failed a moment ago' };
    if (keep.did(run)) return { run_id: run.id, skipped: 'done already' };
    busy = build(run.id, { now }).catch((e) => { log(`[${name}] ${run.id}: ${e.message}`); failed = { id: run.id, at: now }; return { run_id: run.id, error: e.message }; }).finally(() => { busy = null; });
    return busy;
  };
}
