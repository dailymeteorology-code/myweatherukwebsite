/**
 * The risk levels of a TCM NOVA run as a map of their own (src/lib/stormRisk.js has the rule and what the levels mean).
 *
 * A run is stored as chances: of lightning (`p_thunder`) and of severe weather (`p_severe`). Its `risk` is worked out from
 * those two when it is asked for, so every run there is, the archive's oldest included, is shown by the same rule, and a page
 * loads one small map (a byte a cell) instead of two large ones. A run that brings a `risk` of its own is served as it is.
 *
 * A run made hour by hour (tools/tcm-nova/nova/hourly.py) says how likely lightning is in one hour, where the levels are told by the
 * chance in three: they are read from the three hours' chance that goes with the hour's (`chance.three`, src/lib/novaChance.js), and a
 * severe storm's with it. So a level on the map of an hour means what it means on every other.
 *
 * withRisk(manifest) adds it to a manifest as the pages read it: the field, its highest value for each time and day (the
 * highest of the two chances give exactly that), and for each day the level that names it: one that covers some ground
 * (NAMES_DAY_KM2), not a few cells. Europe's map is looked at by areas (src/lib/novaAreas.js), and each has its own.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { cellsOf } from '../src/lib/novaAreas.js';
import { threeHours } from '../src/lib/novaChance.js';
import { NAMES_DAY_KM2, PER_LEVEL, RISK_DTYPE, RISKS, ofLightning, ofSevere, riskOf, toByte } from '../src/lib/stormRisk.js';
import { halfOf } from './tcmArchive/grid.js';

/* what each stored half float comes to, as a byte of the risk: two look-ups and the higher of them is a cell's whole sum */
const table = (f) => { const t = new Uint8Array(65536); for (let u = 0; u < 65536; u += 1) t[u] = toByte(f(halfOf(u))); return t; };
let T = null;
const tables = () => T || (T = { p: table(ofLightning), s: table((v) => (v === v ? ofSevere(v) : 0)) });

/* the same for the times of an hourly run: each chance of lightning by its three hours', and how much more that is, which a severe
   storm's chance goes up by too */
const hourly = new Map();
function hourTables({ three, first }) {
  const k = JSON.stringify([three, first]);
  if (!hourly.has(k)) {
    const up = threeHours(three, first), more = new Float32Array(65536);
    const p = table((v) => (v === v ? ofLightning(up(v)) : NaN));
    for (let u = 0; u < 65536; u += 1) { const v = halfOf(u); more[u] = v > 0 && v <= 1 ? up(v) / v : 1; }
    hourly.set(k, { p, more });
  }
  return hourly.get(k);
}
const severeAt = (() => { let t = null; return (s) => { t ||= Uint8Array.from({ length: 4001 }, (_, i) => toByte(ofSevere(i / 4000))); return t[Math.round(Math.min(1, s) * 4000)]; }; })();

const words = (file) => { const b = zlib.inflateSync(fs.readFileSync(file)); return new Uint16Array(b.buffer, b.byteOffset, b.length >> 1); };
/** A count by level made into how many cells are at each level or above. */
const orAbove = (n) => { for (let q = RISKS.length - 1; q > 0; q -= 1) n[q] += n[q + 1]; return Array.from(n).slice(1); };
/** The same count for each of the areas of a map (src/lib/novaAreas.js cellsOf): { area: cells at each level or above }. */
export function byArea(bytes, { names, bits }) {
  const n = names.map(() => new Uint32Array(RISKS.length + 1));
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] < PER_LEVEL || bytes[i] === 255 || !bits[i]) continue;
    const q = Math.min(RISKS.length, Math.floor(bytes[i] / PER_LEVEL));
    for (let k = 0; k < names.length; k += 1) if ((bits[i] >> k) & 1) n[k][q] += 1;
  }
  return Object.fromEntries(names.map((a, k) => [a, orAbove(n[k])]));
}
/** The risk of a frame or a day from its folder(s) of stored fields: { bytes (Uint8Array, 255 off the map), cells: how many are at
    each level or above }, or null when the chance of lightning is not there. For a time of an hourly run the last of them is
    { three, first }: its numbers, and whether it is the run's own time. */
export function riskFrom(...dirs) {
  const hour = typeof dirs[dirs.length - 1] === 'object' ? dirs.pop() : null;
  const find = (f) => dirs.map((d) => path.join(d, `${f}.bin`)).find((x) => fs.existsSync(x));
  const a = find('p_thunder'), b = find('p_severe');
  if (!a) return null;
  const { p, s, more } = { ...tables(), ...(hour && hourTables(hour)) }, u = words(a), v = b ? words(b) : null, out = new Uint8Array(u.length), n = new Uint32Array(RISKS.length + 1);
  for (let i = 0; i < u.length; i += 1) {
    let r = p[u[i]];
    if (r !== 255 && v && s[v[i]]) { const q = more ? severeAt(halfOf(v[i]) * more[u[i]]) : s[v[i]]; if (q > r) r = q; }
    out[i] = r;
    if (r >= PER_LEVEL && r !== 255) n[Math.min(RISKS.length, Math.floor(r / PER_LEVEL))] += 1;
  }
  return { bytes: out, cells: orAbove(n) };
}
/** The level that covers at least so much ground, from the cells at each level or above. */
export const levelOver = (cells, cell, least) => cells.filter((n) => n * cell >= least).length;

/* maps made lately, ready to send: a few dozen kB each */
const made = new Map();
/** The same, deflated, kept while it is asked for: { buf, cells } or null. `key` names the run as it was published. The last of them may
    have `parts`, the areas of its map: { areas } then has the cells of each. */
export function riskMapOf(key, ...dirs) {
  const k = `${key}|${dirs[0]}`, parts = dirs[dirs.length - 1]?.parts || null;
  if (parts) dirs.pop();
  if (made.has(k) && (!parts || !made.get(k) || made.get(k).areas)) { const hit = made.get(k); made.delete(k); made.set(k, hit); return hit; }
  const r = riskFrom(...dirs);
  const got = r && { buf: zlib.deflateSync(r.bytes, { level: 6 }), cells: r.cells, ...(parts && { areas: byArea(r.bytes, parts) }) };
  made.set(k, got);
  while (made.size > 120) made.delete(made.keys().next().value);
  return got;
}
/** Sends it as the other fields are sent. */
export function sendRisk(res, key, cache, ...dirs) {
  let r = null;
  try { r = riskMapOf(key, ...dirs); } catch { /* a run being replaced just now */ }
  if (!r) return res.status(404).json({ error: 'no risk map for this time' });
  res.set({ 'Content-Type': 'application/octet-stream', 'X-Nova-Dtype': RISK_DTYPE, 'Cache-Control': cache });
  return res.end(r.buf);
}

const round = (x) => Math.round(x * 100) / 100;
/** A manifest with the risk in it. dir: where the run's `days` are, or null to leave the days' names out. */
export function withRisk(m, dir = null) {
  if (!m?.fields?.p_thunder || m.fields.risk) return m;
  const top = (s) => (s?.p_thunder?.max == null ? null : round(riskOf(s.p_thunder.max, s.p_severe?.max || 0)));
  const add = (s, r = top(s)) => (r == null ? s : { ...s, risk: { max: r } });
  /* and of each area of the map: { area: { field: its highest value } } */
  const each = (x, three = null, levels = null) => (!x.areas ? null : { areas: Object.fromEntries(Object.entries(x.areas).map(([k, a]) => {
    const t = three?.[k] || a;
    return [k, { ...a, ...(t.p_thunder != null && { risk: round(riskOf(t.p_thunder, t.p_severe || 0)) }), ...(levels && { level: levels[k] }) }];
  })) });
  const parts = m.days?.some((d) => d.areas) ? cellsOf(m.grid) : null;
  const cell = m.grid?.cell_area_km2 || (m.grid?.dx_m / 1000) ** 2, least = NAMES_DAY_KM2[m.product] || 500, key = `${m.run_id}|${m.published_utc || ''}`;
  return {
    ...m,
    fields: { risk: RISK_DTYPE, ...m.fields },
    /* (an hourly run gives the highest of the three hours' chances with each time: `three`) */
    frames: (m.frames || []).map((f) => ({ ...f, stats: f.three ? add(f.stats, round(riskOf(f.three.p_thunder, f.three.p_severe))) : add(f.stats), ...each(f, f.three_in) })),
    days: (m.days || []).map((d) => {
      if (!d.fields?.includes('p_thunder')) return d;
      let r = null;
      try { r = dir && riskMapOf(key, path.join(dir, 'days', d.date), ...(parts ? [{ parts }] : [])); } catch { /* its files are being replaced */ }
      const levels = r?.areas && Object.fromEntries(Object.entries(r.areas).map(([k, c]) => [k, levelOver(c, cell, least)]));
      return { ...d, fields: ['risk', ...d.fields], stats: add(d.stats), ...(r ? { level: levelOver(r.cells, cell, least) } : {}), ...each(d, null, levels) };
    }),
  };
}
