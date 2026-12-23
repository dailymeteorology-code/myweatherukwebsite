/**
 * The risk levels of a TCM NOVA run as a map of their own (src/lib/stormRisk.js has the rule and what the levels mean).
 *
 * A run is stored as chances: of lightning (`p_thunder`) and of severe weather (`p_severe`). Its `risk` is worked out from
 * those two when it is asked for, so every run there is, the archive's oldest included, is shown by the same rule, and a page
 * loads one small map (a byte a cell) instead of two large ones. A run that brings a `risk` of its own is served as it is.
 *
 * withRisk(manifest) adds it to a manifest as the pages read it: the field, its highest value for each time and day (the
 * highest of the two chances give exactly that), and for each day the level that names it: one that covers some ground
 * (NAMES_DAY_KM2), not a few cells.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { NAMES_DAY_KM2, PER_LEVEL, RISK_DTYPE, RISKS, ofLightning, ofSevere, riskOf, toByte } from '../src/lib/stormRisk.js';
import { halfOf } from './tcmArchive/grid.js';

/* what each stored half float comes to, as a byte of the risk: two look-ups and the higher of them is a cell's whole sum */
const table = (f) => { const t = new Uint8Array(65536); for (let u = 0; u < 65536; u += 1) t[u] = toByte(f(halfOf(u))); return t; };
let T = null;
const tables = () => T || (T = { p: table(ofLightning), s: table((v) => (v === v ? ofSevere(v) : 0)) });

const words = (file) => { const b = zlib.inflateSync(fs.readFileSync(file)); return new Uint16Array(b.buffer, b.byteOffset, b.length >> 1); };
/** The risk of a frame or a day from its folder(s) of stored fields: { bytes (Uint8Array, 255 off the map), cells: how many are at
    each level or above }, or null when the chance of lightning is not there. */
export function riskFrom(...dirs) {
  const find = (f) => dirs.map((d) => path.join(d, `${f}.bin`)).find((x) => fs.existsSync(x));
  const a = find('p_thunder'), b = find('p_severe');
  if (!a) return null;
  const { p, s } = tables(), u = words(a), v = b ? words(b) : null, out = new Uint8Array(u.length), n = new Uint32Array(RISKS.length + 1);
  for (let i = 0; i < u.length; i += 1) {
    let r = p[u[i]];
    if (r !== 255 && v && s[v[i]] > r) r = s[v[i]];
    out[i] = r;
    if (r >= PER_LEVEL && r !== 255) n[Math.min(RISKS.length, Math.floor(r / PER_LEVEL))] += 1;
  }
  for (let q = RISKS.length - 1; q > 0; q -= 1) n[q] += n[q + 1];
  return { bytes: out, cells: Array.from(n).slice(1) };
}

/* maps made lately, ready to send: a few dozen kB each */
const made = new Map();
/** The same, deflated, kept while it is asked for: { buf, cells } or null. `key` names the run as it was published. */
export function riskMapOf(key, ...dirs) {
  const k = `${key}|${dirs[0]}`;
  if (made.has(k)) { const hit = made.get(k); made.delete(k); made.set(k, hit); return hit; }
  const r = riskFrom(...dirs);
  const got = r && { buf: zlib.deflateSync(r.bytes, { level: 6 }), cells: r.cells };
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
  const add = (s) => { const r = top(s); return r == null ? s : { ...s, risk: { max: r } }; };
  const cell = m.grid?.cell_area_km2 || (m.grid?.dx_m / 1000) ** 2, least = NAMES_DAY_KM2[m.product] || 500, key = `${m.run_id}|${m.published_utc || ''}`;
  return {
    ...m,
    fields: { risk: RISK_DTYPE, ...m.fields },
    frames: (m.frames || []).map((f) => ({ ...f, stats: add(f.stats) })),
    days: (m.days || []).map((d) => {
      if (!d.fields?.includes('p_thunder')) return d;
      let level = null;
      try { const r = dir && riskMapOf(key, path.join(dir, 'days', d.date)); if (r) level = r.cells.filter((n) => n * cell >= least).length; } catch { /* its files are being replaced */ }
      return { ...d, fields: ['risk', ...d.fields], stats: add(d.stats), ...(level == null ? {} : { level }) };
    }),
  };
}
