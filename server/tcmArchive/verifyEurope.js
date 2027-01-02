/* TCM Verification for Europe (2 January 2027, the user: "Add Europe to the TCM verification page"): each finished day, the
   risk TCM NOVA's run for Europe gave it, against the lightning that came.

   The method is the UK's and so are the sums (verify.js `check`): the run made the evening before, each risk level's area, the strikes inside it
   and how much of it had lightning near by. What is Europe's own:

   - Europe is what the other pages call so (src/lib/stormArea.js): the run's map north of 34 N, with the Atlantic and the sea beside it. The Sahara and
     the Sahel south of it are on the same map and are left out, as they are when a day is named for Europe: few of the strikes there are heard.
   - The strikes are Blitzortung's, and round the UK and Ireland the Met Office's too, for every run: outside its own area the Met Office has none
     to check an older run by. The network hears well over Europe (12 W to 32 E) and less well over the far Atlantic, North Africa and east of the
     Black Sea (tools/tcm-nova/docs/EUROPE.md). Hours it was not listened to at all are counted (`gap_h`), and the page says so.
   - Of a run made during the day only what came after counts, whichever way its map was made. Runs from before 23 December 2026 are read against the
     levels they had (`wayOf`), as the UK's are.

   Nothing is worked out while a page waits for it. The strikes are asked for an hour at a time, with a rest in between; the sums are done in a thread
   of their own, one day after the other; and everything is kept in the archive's `verify` folder, beside the UK's results:

     <date>__europe-<run>.json      a settled day's result
     <date>__europe-strikes.bin     the day's strikes: Blitzortung's own files go after 45 days, and another run can still be checked
     <date>__europe-map.bin, -small.bin     the ones that are drawn: 20,000 at most on the day's map, 1,500 on its card, every place with lightning
                                    among them
                                    (what is in a .bin: src/components/verification/dayStrikes.js) */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { HEAD, LAT, LON, VERSION as PACKED, columns, degrees, headOf, number } from '../../src/components/verification/dayStrikes.js';
import { within } from '../../src/lib/novaAreas.js';
import { AREAS } from '../../src/lib/stormArea.js';
import { NAMES_DAY_KM2 } from '../../src/lib/stormRisk.js';
import { LEVELS, LIVE_MS, OLD_LEVELS, SETTLE_MS, check, levelsOf, wayOf } from './verify.js';

const VERSION = 1, HOUR = 3600e3, DAY = 24 * HOUR;
const { holds } = AREAS.europe;
/* the strikes kept: Europe's, and those just south of it, which still come near a place in it */
const BOX = { s: 33.5, n: 75, w: -46, e: 62 };
export const DRAWN = { map: 20000, small: 1500 };
const FILE = /^(\d{4}-\d{2}-\d{2})__europe-(strikes|map|small)\.bin$/;
const fileOf = (dir, date, kind) => path.join(dir, `${date}__europe-${kind}.bin`);

/* ── a day's strikes ── */
/** { t, la, lo }, as they are stored, as the bytes of a file. of: how many they were picked from. */
export function pack({ t, la, lo }, { of = t.length, gap = 0, settled = false } = {}) {
  const head = Buffer.from(Uint32Array.of(PACKED, t.length, of, gap, settled ? 1 : 0).buffer);
  return Buffer.concat([head, zlib.deflateSync(Buffer.concat([t, la, lo].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))))]);
}
/** A file's strikes: { t, la, lo, gap, settled }, or null. */
export function unpack(file) {
  let b;
  try { b = fs.readFileSync(file); } catch { return null; }
  const h = headOf(b);
  if (!h) return null;
  return { ...columns(Uint8Array.from(zlib.inflateSync(b.subarray(4 * HEAD))).buffer, h.n), gap: h.gap, settled: h.settled };
}
const only = ({ t, la, lo }, keep) => { const of = (a) => a.filter((_, i) => keep[i]); return { t: of(t), la: of(la), lo: of(lo) }; };
/** So many of a day's strikes at most, for a map: of each small square, and each third of the day, a few, spread over it, so that no place
    with lightning goes missing. The squares grow until there is one strike for each. */
export function thin(s, most) {
  const n = s.t.length, key = new Float64Array(n);
  if (n <= most) return s;
  for (let deg = 0.05; ; deg *= 1.5) {
    const count = new Map();
    for (let i = 0; i < n; i += 1) {
      key[i] = (Math.floor(s.la[i] / LAT.steps / deg) * 1e4 + Math.floor(s.lo[i] / LON.steps / deg)) * 4 + Math.floor((3 * s.t[i]) / (DAY + HOUR));
      count.set(key[i], (count.get(key[i]) || 0) + 1);
    }
    if (count.size > most) continue;
    const sizes = [...count.values()], sum = (cap) => sizes.reduce((a, c) => a + Math.min(c, cap), 0), met = new Map();
    let cap = 1;
    while (sum(cap + 1) <= most) cap += 1;
    return only(s, Uint8Array.from(key, (k) => {
      const c = count.get(k), j = met.get(k) || 0, few = Math.min(c, cap);
      met.set(k, j + 1);
      return Math.floor(((j + 1) * few) / c) > Math.floor((j * few) / c) ? 1 : 0;
    }));
  }
}

/* ── in the thread ── */
function write(file, data) { fs.writeFileSync(`${file}.part`, data); fs.renameSync(`${file}.part`, file); }
/** One day of one run. fresh: the day's strikes where they have just been gathered (they are stored first), or null for those on the disk. */
function work({ root, dir, date, runId, t0, t1, fresh }) {
  if (fresh) {
    const { gap, settled } = fresh, shown = only(fresh, Uint8Array.from(fresh.la, (v) => (holds(degrees(v, LAT)) ? 1 : 0)));
    for (const [kind, s] of [['small', thin(shown, DRAWN.small)], ['map', thin(shown, DRAWN.map)], ['strikes', fresh]]) write(fileOf(dir, date, kind), pack(s, { of: (kind === 'strikes' ? fresh : shown).t.length, gap, settled }));
  }
  const s = fresh || unpack(fileOf(dir, date, 'strikes'));
  if (!s) throw new Error('its strikes are not there');
  const m = JSON.parse(fs.readFileSync(path.join(root, 'europe', runId, 'manifest.json'), 'utf8')), g = m.grid;
  const d = m.days?.find((x) => x.date === date), way = wayOf(m), names = way.risk ? LEVELS : OLD_LEVELS;
  const reach = d?.fields?.includes(way.field) ? levelsOf(way, path.join(root, 'europe', runId, 'days', date)) : null;
  if (!reach) throw new Error('it has no map of the day');
  const from = Math.max(t0, Date.parse(m.init_utc)), flat = [];
  let total = 0;
  for (let i = 0; i < s.t.length; i += 1) {
    if (t0 + s.t[i] < from) continue;
    const lat = degrees(s.la[i], LAT);
    flat.push(t0 + s.t[i], lat, degrees(s.lo[i], LON));
    if (holds(lat)) total += 1;
  }
  const { on_grid, cellKm2, area, levels } = check(reach, g, names, flat, way.km, { place: holds, cell: within(g, 'europe'), step: 3 });
  /* the day's own level: the highest that covers some ground, as Europe's days are named everywhere */
  const named = area.filter((n) => n * cellKm2 >= NAMES_DAY_KM2.europe).length;
  const out = {
    v: VERSION, area: 'europe', date, final: s.settled, computed_utc: new Date().toISOString(),
    run: { run_id: runId, init_utc: m.init_utc, init_local: m.init_local, lead_h: Math.round((t0 - Date.parse(m.init_utc)) / HOUR), engine_version: m.engine_version, grid: g },
    strikes: { total, on_grid, data: s.gap < Math.round((t1 - t0) / HOUR), source: 'Met Office and Blitzortung', net: 'all', from_utc: from > t0 ? new Date(from).toISOString() : null, gap_h: s.gap },
    peak: { p: d.areas?.europe?.[way.field] ?? d.stats?.[way.field]?.max ?? 0, level: named ? names[named - 1].key : null },
    near_km: way.km, field: way.field, risk: !!way.risk, levels,
  };
  if (out.final) write(path.join(dir, `${date}__${runId}.json`), JSON.stringify(out));
  return out;
}
if (!isMainThread && workerData?.verifyEurope) {
  try { parentPort.postMessage({ out: work(workerData.verifyEurope) }); } catch (e) { parentPort.postMessage({ error: e.message }); }
}
const inThread = (job) => new Promise((ok, no) => {
  const w = new Worker(fileURLToPath(import.meta.url), { workerData: { verifyEurope: job } });
  w.once('message', (x) => (x.out ? ok(x.out) : no(new Error(x.error))));
  w.once('error', no);
  w.once('exit', () => no(new Error('the thread ended')));
});

/* ── on the server ── */
/** rest: how long the site has to itself after each hour of strikes, at least (ms); three times as long as the hour took to read, where that is more. */
export function createEuropeVerifier({ root, lightning, dayAheadRun, archivedRuns, londonDayBounds, rest = 40 }) {
  const dir = path.join(root, 'verify'), born = Date.now();
  fs.mkdirSync(dir, { recursive: true });
  const memo = new Map(), jobs = new Map(), failed = new Map(), queue = [];
  const keyOf = (date, runId) => `${date}|${runId}`;
  const isFresh = (r, ms = LIVE_MS) => !!r && (r.final || Date.now() - Date.parse(r.computed_utc) < ms);
  const hasFailed = (key) => failed.get(key) > Date.now() - HOUR;                 // tried again an hour later
  const runs = () => archivedRuns('europe', { all: true });

  /* A day's strikes from the lightning archive. It gives the whole world's: an hour without one anywhere is an hour nobody listened. */
  async function gather(t0, t1) {
    const t = [], la = [], lo = [];
    let gap = 0;
    for (let a = t0; a < t1; a += HOUR) {
      const began = Date.now();
      let got = [], heard = false;
      try { got = lightning.collect(a, Math.min(t1, a + HOUR), 'world', 'all', Infinity).strikes; } catch { /* not listening */ }
      for (let i = 0; i < got.length; i += 4) {
        if (got[i + 3] === 0) heard = true;
        const y = got[i + 1], x = got[i + 2];
        if (y >= BOX.s && y <= BOX.n && x >= BOX.w && x <= BOX.e) { t.push(Math.round(got[i] - t0)); la.push(number(y, LAT)); lo.push(number(x, LON)); }
      }
      if (!heard) gap += 1;
      await new Promise((ok) => { setTimeout(ok, rest && Math.max(rest, 3 * (Date.now() - began))); });
    }
    /* Settled three hours after the day, as the UK's. Hours that are missing may still come from the cloud's copy (server/lightning), which is asked
       for after a start: a day with such hours waits for it. */
    const now = Date.now(), settled = now > t1 + SETTLE_MS && (!gap || (now > t1 + DAY && now > born + HOUR));
    return { t: Uint32Array.from(t), la: Uint16Array.from(la), lo: Uint16Array.from(lo), gap, settled };
  }
  const gathered = new Map();                                                      // when an unsettled day's strikes were last asked for
  async function strikesOnDisk(date) {
    let f = null;
    try {
      f = await fs.promises.open(fileOf(dir, date, 'strikes'));
      const { buffer, bytesRead } = await f.read(Buffer.alloc(4 * HEAD), 0, 4 * HEAD, 0), h = headOf(buffer.subarray(0, bytesRead));
      return !!h && (h.settled || Date.now() - (gathered.get(date) || 0) < LIVE_MS / 2);
    } catch { return false; } finally { await f?.close(); }
  }
  async function make({ date, runId }) {
    const [t0, t1] = londonDayBounds(date), fresh = (await strikesOnDisk(date)) ? null : await gather(t0, t1);
    const r = await inThread({ root, dir, date, runId, t0, t1, fresh });
    if (fresh) gathered.set(date, Date.now());
    return r;
  }

  /* one after the other; what a reader waits for goes first */
  let busy = false;
  async function next() {
    if (busy) return;
    busy = true;
    while (queue.length) {
      const j = queue.shift();
      let r = null;
      try { r = await make(j); memo.set(j.key, r); failed.delete(j.key); } catch (e) { failed.set(j.key, Date.now()); console.warn(`[tcm-archive] ${j.date} could not be checked for Europe with ${j.runId}: ${e.message}`); }
      jobs.delete(j.key);
      j.end(r);
    }
    busy = false;
  }
  function want(date, runId, first = false) {
    const key = keyOf(date, runId);
    if (hasFailed(key)) return Promise.resolve(null);
    let j = jobs.get(key);
    if (!j) {
      j = { key, date, runId };
      j.done = new Promise((ok) => { j.end = ok; });
      jobs.set(key, j);
      queue.push(j);
    }
    if (first && queue.includes(j)) queue.unshift(...queue.splice(queue.indexOf(j), 1));
    next();
    return j.done;
  }
  /** A result there is already, or null. */
  async function stored(date, runId) {
    const key = keyOf(date, runId);
    if (memo.has(key)) return memo.get(key);
    let r = null;
    try { r = JSON.parse(await fs.promises.readFile(path.join(dir, `${date}__${runId}.json`), 'utf8')); } catch { return null; }
    if (r?.v !== VERSION || !r.final) return null;
    memo.set(key, r);
    return r;
  }
  /* every day that is over and that a run for Europe spoke of, newest first */
  function finishedDays() {
    const now = Date.now(), days = new Set();
    for (const r of runs()) for (const d of r.days) if (d.has_lightning) days.add(d.date);
    return [...days].filter((d) => londonDayBounds(d)[1] <= now).sort().reverse();
  }
  /* the strikes of days whose runs have gone from the archive are not needed any more */
  async function tidy(days) {
    const oldest = days[days.length - 1], long = new Date(Date.now() - 45 * DAY).toISOString().slice(0, 10);
    if (!oldest) return;
    for (const f of await fs.promises.readdir(dir)) { const d = FILE.exec(f)?.[1]; if (d && d < oldest && d < long) await fs.promises.rm(path.join(dir, f), { force: true }); }
  }

  return {
    /** Every finished day, newest first: its result, or { date, pending } while it is being worked out. */
    async list() {
      const out = [];
      for (const date of finishedDays()) {
        const da = dayAheadRun(date, 'europe'), id = da?.run.run_id, r = da && await stored(date, id);
        if (!da || (!r && hasFailed(keyOf(date, id)))) continue;
        if (!isFresh(r)) want(date, id);
        out.push(r ? { ...r, same_day: da.same_day } : { date, pending: true });
      }
      return out;
    },
    /** One day, from `runId` or the run of the evening before, with the runs that could be used instead. `pending` when it takes longer than
        `wait` ms to work out; null when there is no such day. */
    async day(date, runId = null, wait = 2500) {
      const covering = runs().filter((r) => r.days.some((d) => d.date === date && d.has_lightning)), da = dayAheadRun(date, 'europe');
      const use = (runId && covering.find((r) => r.run_id === runId)) || da?.run;
      if (!covering.length || !use) return null;
      let r = await stored(date, use.run_id);
      if (!isFresh(r)) {
        const made = want(date, use.run_id, true);
        if (!r) { let t; r = await Promise.race([made, new Promise((ok) => { t = setTimeout(() => ok(null), wait); })]); clearTimeout(t); }
      }
      if (!r && hasFailed(keyOf(date, use.run_id))) return null;
      return {
        ...(r || { date, pending: true }), same_day: Date.parse(use.init_utc) > londonDayBounds(date)[0], default_run: da?.run.run_id || null,
        choices: covering.map((c) => ({ run_id: c.run_id, init_utc: c.init_utc, init_local: c.init_local, complete: c.days.find((d) => d.date === date).complete })),
      };
    },
    /** The strikes to draw on a day's map or its card (`size`: map or small): { buf, settled }, or null. */
    async strikes(date, size = 'map') {
      try { const buf = await fs.promises.readFile(fileOf(dir, date, size === 'small' ? 'small' : 'map')); return { buf, settled: !!headOf(buf)?.settled }; } catch { return null; }
    },
    /** Works out every finished day that is not there yet, and one that is still settling once an hour. */
    async warm() {
      const days = finishedDays();
      for (const date of days) {
        const id = dayAheadRun(date, 'europe')?.run.run_id;
        if (id && !isFresh(await stored(date, id), HOUR)) await want(date, id);
      }
      await tidy(days);
    },
  };
}
