/**
 * The level of risk that names each time of a TCM NOVA run, for the row of hours under its map (24 December 2026).
 *
 * A time's highest value can be that of a single cell far out at sea. A day is named by a level that covers some ground
 * (src/lib/stormRisk.js NAMES_DAY_KM2), and so is a time here: a row of hours and the day above it then say the same. It takes every map
 * of a run to be read, so it is done once for each, in a thread of its own, and kept beside the run:
 *
 *   <run>/levels.json        { stamp: when the run was published, levels: { <lead in minutes>: 0 to 6 } }
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { NAMES_DAY_KM2 } from '../src/lib/stormRisk.js';
import { riskFrom } from './novaRisk.js';

function make({ dir, stamp, leads, cell, least }) {
  const levels = {};
  for (const [lead, hour] of leads) {
    let r = null;
    try { r = riskFrom(path.join(dir, 'frames', String(lead)), ...(hour ? [hour] : [])); } catch { /* a map that is not whole */ }
    if (r) levels[lead] = r.cells.filter((n) => n * cell >= least).length;
  }
  const out = { stamp, levels }, file = path.join(dir, 'levels.json');
  fs.writeFileSync(`${file}.part`, JSON.stringify(out));
  fs.renameSync(`${file}.part`, file);
  return out;
}
if (!isMainThread && workerData?.novaLevels) {
  try { parentPort.postMessage({ out: make(workerData.novaLevels) }); } catch (e) { parentPort.postMessage({ error: e.message }); }
}

const making = new Map(), failed = new Set(), read = new Map();
const kept = (dir, stamp) => {
  const k = `${dir}|${stamp}`;
  if (read.has(k)) return read.get(k);
  let x = null;
  try { x = JSON.parse(fs.readFileSync(path.join(dir, 'levels.json'), 'utf8')); } catch { /* not made yet */ }
  if (x?.stamp !== stamp) return null;
  read.set(k, x.levels);
  while (read.size > 24) read.delete(read.keys().next().value);
  return x.levels;
};

/** { <lead>: level } of the run in `dir`, made now if it has not been; null when that takes longer than `wait` ms. */
export async function levelsOf(m, dir, wait = 2500) {
  const stamp = m?.published_utc || '', key = `${dir}|${stamp}`;
  if (!m?.fields?.p_thunder || !m.frames?.length) return null;
  const there = kept(dir, stamp);
  if (there || failed.has(key)) return there;
  if (!making.has(key)) {
    const job = { dir, stamp, cell: m.grid?.cell_area_km2 || (m.grid?.dx_m / 1000) ** 2, least: NAMES_DAY_KM2[m.product] || 500,
      leads: m.frames.map((f) => [f.lead_min, m.chance?.three ? { three: m.chance.three, first: f.lead_min === 0 } : null]) };
    making.set(key, new Promise((ok) => {
      const w = new Worker(fileURLToPath(import.meta.url), { workerData: { novaLevels: job } });
      const end = (out, why) => { if (why) { failed.add(key); console.warn(`[nova] the levels of ${m.run_id}: ${why}`); } making.delete(key); ok(out?.levels || null); };
      w.once('message', (x) => end(x.out, x.error));
      w.once('error', (e) => end(null, e.message));
    }));
  }
  let t;
  const late = new Promise((ok) => { t = setTimeout(() => ok(null), wait); });
  try { return await Promise.race([making.get(key), late]); } finally { clearTimeout(t); }
}

/** A manifest with each time's level in it, where they are known. */
export const withLevels = (m, levels) => (levels ? { ...m, frames: m.frames.map((f) => (levels[f.lead_min] == null ? f : { ...f, level: levels[f.lead_min] })) } : m);
