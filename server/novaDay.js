/**
 * The day a TCM NOVA run began in, whole (24 Dec 2026; the user: "it is still missing out on quite a few lightning strikes").
 *
 * A run looks ahead from the time it was made: the one of 21:00 has three hours of its first day. Its map of that day, laid
 * under the strikes since midnight, seemed to have missed most of them. So for the pages the map of that day is put together
 * for all of it: the hours already gone as the newest run before each of them saw them, the rest from the run itself. Nothing is
 * changed with hindsight: every hour stays as it was forecast just before it came.
 *
 * Since that evening a run is made every hour besides (tools/tcm-nova/nova/hourly.py). Its day is put together the same way: of the
 * hours gone, each as the run made just before it had it, and of the full runs where there was none.
 *
 * It is made by the rules a run makes its own days by (src/lib/novaChance.js, tools/tcm-nova/nova/chance.py), once for a run, in
 * a thread of its own, and kept beside the run's own map of the day, which stays as it was:
 *
 *   <run>/days/<date>/whole/note.json, <field>.bin        the chances and the rain that falls
 *
 * The other fields (highest or lowest value of the day) are quick, and made when they are asked for. The storm outlooks read
 * the whole day too (tcmOutlook.js); the verification and the archive read the run's own: what it said of the hours to come.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { LOWEST, cellsOf } from '../src/lib/novaAreas.js';
import { anyTime, asThree, hoursOf, isChance, isHourly, reachOf } from '../src/lib/novaChance.js';
import { NAMES_DAY_KM2, PER_LEVEL, RISK_DTYPE, RISKS, riskOf, toByte } from '../src/lib/stormRisk.js';
import { byArea, levelOver } from './novaRisk.js';
import { decodeRaw } from './tcmArchive/grid.js';

const inflate = promisify(zlib.inflate), deflate = promisify(zlib.deflate);
const HOUR = 3600e3;
const productOf = (id) => id.split('-')[0];
/* (LOWEST: of these the lowest of the day counts;) these are the same all day; of these the time with the most of them together */
const STILL = new Set(['ground_height', 'ground_rough', 'coast_km', 'p_usual']);
const BITS = 'ingredients';

/** What the whole of `date` is made of, for a run that began within it: { parts: [{ run, lead, hours }], since (ms), runs };
    null when it began before the day did, or there is no earlier run to go by. day: its start and end (ms). earlier: the manifests
    of the runs before it, newest first. */
export function partsOf(m, [d0, d1], earlier) {
  const t0 = Date.parse(m.init_utc);
  if (!(t0 > d0) || !(t0 < d1) || !m.chance?.day || !m.fields?.p_thunder) return null;
  const parts = [], runs = [];
  const add = (r, from, to) => {
    /* of the half hours of an hourly run, those that have an hour each to themselves */
    const once = (f) => !isHourly(r) || f.lead_min % 60 === 30 || f.lead_min >= 60 * (r.half_hours_to_h || 0);
    const frames = (r.frames || []).filter(once).sort((a, b) => a.lead_min - b.lead_min), hours = hoursOf(frames.map((f) => Date.parse(f.valid)), from, to, reachOf(r));
    frames.forEach((f, i) => { if (hours[i] > 1e-9) parts.push({ run: r.run_id, lead: f.lead_min, hours: hours[i] }); });
  };
  const alike = (r) => r.chance?.day && r.grid && ['nx', 'ny', 'x0', 'y0', 'dx_m'].every((k) => r.grid[k] === m.grid[k]);
  let end = t0;
  for (const r of earlier) {
    const from = Date.parse(r.init_utc);
    if (end <= d0) break;
    if (!(from < end) || !(end - from < 72 * HOUR)) continue;
    if (!alike(r)) break;                                 // made for another map, or by another meaning: the day begins here
    add(r, Math.max(from, d0), end);
    runs.push(r);
    end = Math.max(from, d0);
  }
  if (!runs.length) return null;
  add(m, t0, d1);
  return { parts, runs, since: end };
}

/* ── half floats, the other way round ── */
const F32 = new Float32Array(1), U32 = new Uint32Array(F32.buffer);
export function toHalf(v) {
  F32[0] = v;
  const x = U32[0], s = (x >>> 16) & 0x8000, e = ((x >>> 23) & 255) - 112, m = x & 0x7fffff;
  if (e >= 31) return s | (v !== v ? 0x7e00 : 0x7c00);
  if (e > 0) return s | (((e << 10) | (m >> 13)) + ((m >> 12) & 1));
  if (e < -10) return s;
  const n = m | 0x800000, k = 14 - e;
  return s | ((n >> k) + ((n >> (k - 1)) & 1));
}
/** A map as the runs store theirs: deflated half floats, a value rounded to what it is good for. */
export async function pack(a, step = 0) {
  const u = new Uint16Array(a.length);
  for (let i = 0; i < a.length; i += 1) u[i] = toHalf(step ? Math.round(a[i] / step) * step : a[i]);
  return deflate(Buffer.from(u.buffer), { level: 6 });
}

/* roots: where the runs of each product are */
const fileOf = (roots, p, field) => path.join(roots[productOf(p.run)], p.run, 'frames', String(p.lead), `${field}.bin`);
async function mapOf(roots, p, field) {
  const f = fileOf(roots, p, field);
  return fs.existsSync(f) ? decodeRaw(await inflate(await fs.promises.readFile(f))) : null;
}

/* ── the making (in a thread of its own) ── */
async function make({ roots, threes, run, date, parts, fields, chance, all, cell, least, note, grid }) {
  const at = path.join(roots[productOf(run)], run, 'days', date, 'whole'), tmp = `${at}.${process.pid}.${Date.now()}`;
  await fs.promises.mkdir(tmp, { recursive: true });
  const ids = parts.map((_, i) => i), hours = parts.map((p) => p.hours), stats = {}, made = [];
  const where = grid && cellsOf(grid), areas = where && Object.fromEntries(where.names.map((a) => [a, {}]));       // (a map that is looked at by areas)
  let held = new Map();                                    // the maps of this field, and of the storms, which each hazard needs
  const hours1 = new Map();
  const get = async (i, f) => {
    const k = `${f}|${i}`;
    if (!held.has(k)) {
      if (f !== 'p_thunder') for (const q of held.keys()) if (!q.startsWith('p_thunder|') && !q.startsWith(`${f}|`)) held.delete(q);
      const a = await mapOf(roots, parts[i], f), hourly = threes[parts[i].run];
      if (!a) throw new Error(`${parts[i].run} has no ${f} at ${parts[i].lead} min`);
      if (hourly && f === 'p_thunder') hours1.set(i, a);                       // the hour's own chance, which its hazards are shares of
      held.set(k, hourly ? asThree(hourly, f, parts[i].lead === 0, a, hours1.get(i) || (await get(i, 'p_thunder'), hours1.get(i))) : a);
    }
    return held.get(k);
  };
  const keep = async (f, a, step) => {
    let hi = -Infinity, lo = Infinity;
    for (let i = 0; i < a.length; i += 1) { const v = a[i]; if (v > hi) hi = v; if (v < lo) lo = v; }
    stats[f] = { min: hi === -Infinity ? null : lo, max: hi === -Infinity ? null : hi };
    if (where) where.names.forEach((name, k) => {
      let top = -Infinity;
      for (let i = 0; i < a.length; i += 1) if ((where.bits[i] >> k) & 1 && a[i] > top) top = a[i];
      areas[name][f] = top === -Infinity ? null : Number(top.toPrecision(4));
    });
    await fs.promises.writeFile(path.join(tmp, `${f}.bin`), await pack(a, step));
    made.push(f);
  };
  const m = { chance: { day: chance.day }, fields: Object.fromEntries(all.map((f) => [f, 1])) };     // every map is a three-hour one by now
  let thunder = null, severe = null;
  for (const f of ['p_thunder', ...fields.filter((x) => isChance(x) && x !== 'p_thunder')]) {
    try {
      const a = await anyTime(m, f, ids, get, hours);
      if (f === 'p_thunder') thunder = a;
      if (f === 'p_severe') severe = a;
      await keep(f, a, 0.0005);
    } catch (e) { if (f === 'p_thunder') throw e; }        // a hazard one of the runs did not keep: the run's own stands
  }
  held = new Map(); hours1.clear();
  if (fields.includes('precip_accum')) {                   // the rain that falls: each time's rate over the hours it stands for
    try {
      let sum = null;
      for (const [i, p] of parts.entries()) {
        const a = await mapOf(roots, p, 'precip');
        if (!a) throw new Error('no rain');
        sum ||= new Float32Array(a.length);
        for (let q = 0; q < a.length; q += 1) if (a[q] > 0) sum[q] += a[q] * hours[i];
      }
      await keep('precip_accum', sum, 0.05);
    } catch { /* the run's own */ }
  }
  /* the risk: from the chance of lightning and that of severe storms, and the level that names the day */
  const risk = new Uint8Array(thunder.length), n = new Array(RISKS.length).fill(0);
  for (let i = 0; i < risk.length; i += 1) {
    risk[i] = toByte(thunder[i] === thunder[i] ? riskOf(thunder[i], severe && severe[i] > 0 ? severe[i] : 0) : NaN);
    if (risk[i] !== 255) for (let k = Math.min(RISKS.length, Math.floor(risk[i] / PER_LEVEL)); k > 0; k -= 1) n[k - 1] += 1;
  }
  await fs.promises.writeFile(path.join(tmp, 'risk.bin'), await deflate(risk, { level: 6 }));
  stats.risk = { max: riskOf(stats.p_thunder.max || 0, stats.p_severe?.max || 0) };
  if (where) for (const [a, c] of Object.entries(byArea(risk, where))) Object.assign(areas[a], { risk: riskOf(areas[a].p_thunder || 0, areas[a].p_severe || 0), level: levelOver(c, cell, least) });
  const out = { ...note, fields: ['risk', ...made], stats, level: levelOver(n, cell, least), ...(where && { areas }) };
  await fs.promises.writeFile(path.join(tmp, 'note.json'), JSON.stringify(out));
  await fs.promises.rm(at, { recursive: true, force: true });
  await fs.promises.rename(tmp, at);
  return out;
}
if (!isMainThread && workerData?.novaDay) {
  make(workerData.novaDay).then((note) => parentPort.postMessage({ note }), (e) => parentPort.postMessage({ error: e.message }));
}

/* ── the server's side ── */
/** rootOf(product): where its runs are; before(m): the names of the runs made before it that its day can be put together from, newest
    first; read(product, id): a run's manifest; dayOf(date): the start and end of a day of ours (ms); dateOf(ms): the day a time is in. */
export function wholeDays({ rootOf, before, read, dayOf, dateOf }) {
  const making = new Map(), failed = new Set();
  const readNote = (dir, date) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'days', date, 'whole', 'note.json'), 'utf8')); } catch { return null; } };

  /** The day `m` began in: { date, note }, made now if it has not been; null when it has none. Waits no longer than `wait` ms. */
  async function of(m, wait = 6000) {
    const date = dateOf(Date.parse(m.init_utc)), own = m.days?.find((d) => d.date === date), root = rootOf(m.product);
    if (!own) return null;
    const earlier = function* earlier() { for (const id of before(m)) { const r = read(productOf(id), id); if (r) yield r; } };
    const p = partsOf(m, dayOf(date), earlier());
    if (!p) return null;
    const stamp = [m, ...p.runs].map((r) => Math.round((Date.parse(r.published_utc || r.init_utc) || 0) / 1000).toString(36)).join('');
    const dir = path.join(root, m.run_id), there = readNote(dir, date), key = `${m.run_id}|${stamp}`;
    if (there?.stamp === stamp) return { date, note: there };
    if (failed.has(key)) return null;
    if (!making.has(key)) {
      const all = [m, ...p.runs];
      const job = {
        roots: Object.fromEntries(all.map((r) => [productOf(r.run_id), rootOf(productOf(r.run_id))])), threes: Object.fromEntries(all.filter((r) => r.chance.three).map((r) => [r.run_id, r.chance.three])),
        run: m.run_id, date, parts: p.parts, fields: own.fields.filter((f) => f !== 'risk'), all: Object.keys(m.fields), chance: m.chance,
        cell: m.grid.cell_area_km2 || (m.grid.dx_m / 1000) ** 2, least: NAMES_DAY_KM2[m.product] || 500,
        grid: own.areas ? m.grid : null,
        note: { stamp, since: new Date(p.since).toISOString(), runs: p.runs.map((r) => r.run_id), parts: p.parts },
      };
      making.set(key, new Promise((ok) => {
        const w = new Worker(fileURLToPath(import.meta.url), { workerData: { novaDay: job } });
        const end = (note, why) => { if (why) { failed.add(key); console.warn(`[nova] the whole day of ${m.run_id}: ${why}`); } making.delete(key); ok(note ? { date, note } : null); };
        w.once('message', (x) => end(x.note, x.error));
        w.once('error', (e) => end(null, e.message));
      }));
    }
    let t;
    const late = new Promise((ok) => { t = setTimeout(() => ok(null), wait); });
    try { return await Promise.race([making.get(key), late]); } finally { clearTimeout(t); }
  }

  /** A manifest as the pages read it: the day it began in has `whole`, what its whole map is known by. */
  async function withWhole(m, wait) {
    let x = null;
    try { x = await of(m, wait); } catch (e) { console.warn(`[nova] the whole day of ${m?.run_id}: ${e.message}`); }
    if (!x) return m;
    const { note } = x, own = m.days.find((d) => d.date === x.date), stats = { ...note.stats }, areas = note.areas && Object.fromEntries(Object.entries(note.areas).map(([a, v]) => [a, { ...v }]));
    /* the others need no map to be read: the highest of the day is the highest of its times */
    const at = new Map([m, ...note.runs.map((id) => read(productOf(id), id))].filter(Boolean).map((r) => [r.run_id, r]));
    for (const f of own.fields) {
      if (stats[f] || STILL.has(f) || f === BITS || f === 'x_usual') continue;
      const low = LOWEST.has(f), k = low ? 'min' : 'max';
      let v = own.stats?.[f]?.[k];
      if (v == null) continue;
      for (const p of note.parts) { const y = at.get(p.run)?.frames.find((q) => q.lead_min === p.lead)?.stats?.[f]?.[k]; if (y != null) v = low ? Math.min(v, y) : Math.max(v, y); }
      stats[f] = { ...own.stats[f], [k]: v };
      for (const [a, s] of Object.entries(areas || {})) {
        let w = own.areas?.[a]?.[f];
        if (w == null) continue;
        for (const p of note.parts) { const y = at.get(p.run)?.frames.find((q) => q.lead_min === p.lead)?.areas?.[a]?.[f]; if (y != null) w = low ? Math.min(w, y) : Math.max(w, y); }
        s[f] = w;
      }
    }
    const whole = { stamp: note.stamp, since: note.since, runs: note.runs, stats, level: note.level, ...(areas && { areas }) };
    return { ...m, days: m.days.map((d) => (d === own ? { ...d, whole } : d)) };
  }

  /** One field of the whole day, ready to send: { buf, dtype }; null when only the run's own is there. */
  async function field(m, date, name) {
    const root = rootOf(m.product), dir = path.join(root, m.run_id), note = readNote(dir, date), at = path.join(dir, 'days', date, 'whole'), file = path.join(at, `${name}.bin`);
    if (!note || STILL.has(name)) return null;
    if (note.fields.includes(name)) return { buf: await fs.promises.readFile(file), dtype: name === 'risk' ? RISK_DTYPE : 'float16' };
    if (isChance(name) || name === 'precip_accum') return null;
    const own = path.join(dir, 'days', date, `${name}.bin`), dtype = name === BITS ? 'int8' : 'float16';
    if (!fs.existsSync(own)) return null;
    if (fs.existsSync(file)) return { buf: await fs.promises.readFile(file), dtype };
    let out;
    if (name === 'x_usual') {                              // how many times the usual, by the whole day's chance
      const [p, u] = await Promise.all([decodeRaw(await inflate(await fs.promises.readFile(path.join(at, 'p_thunder.bin')))), decodeRaw(await inflate(await fs.promises.readFile(path.join(dir, 'days', date, 'p_usual.bin'))))]);
      out = p.map((v, i) => Math.min(60, Math.max(0, v / Math.max(u[i], 0.004))));
    } else {
      const raw = await inflate(await fs.promises.readFile(own)), low = LOWEST.has(name);
      out = dtype === 'int8' ? new Int8Array(raw.buffer, raw.byteOffset, raw.length).slice() : decodeRaw(raw);
      const count = (b) => (b & 1) + ((b >> 1) & 1) + ((b >> 2) & 1) + ((b >> 3) & 1);
      for (const p of note.parts.filter((x) => x.run !== m.run_id)) {
        const f = fileOf({ [productOf(p.run)]: rootOf(productOf(p.run)) }, p, name);
        if (!fs.existsSync(f)) continue;
        const r = await inflate(await fs.promises.readFile(f));
        if (dtype === 'int8') { const a = new Int8Array(r.buffer, r.byteOffset, r.length); for (let i = 0; i < out.length; i += 1) if (count(a[i]) > count(out[i])) out[i] = a[i]; continue; }
        const a = decodeRaw(r);
        for (let i = 0; i < out.length; i += 1) { const v = a[i]; if (v === v && (out[i] !== out[i] || (low ? v < out[i] : v > out[i]))) out[i] = v; }
      }
    }
    const buf = dtype === 'int8' ? await deflate(Buffer.from(out.buffer, out.byteOffset, out.byteLength), { level: 6 }) : await pack(out);
    await fs.promises.writeFile(file, buf).catch(() => { /* made again the next time */ });
    return { buf, dtype };
  }
  return { withWhole, field, of };
}
