/* The Verification pages' part of the TCM NOVA maps: a run kept in the archive (/api/tcm-archive), how the older ones are read, the
   lightning that came, and the words for days and times. What the layers are called and how they are drawn is the storm page's own
   (lib/stormLayers.js, lib/stormLooks.js, lib/outlookPaint.js). */
import { RISKS } from '@/lib/stormRisk';
import { RISK_LOOK, look, steps } from '@/lib/stormLooks';
import { novaAt, novaField, withRisk } from '@/lib/tcmApp';
import { runKey } from '@/lib/novaRuns';
import { within } from '@/lib/novaAreas';
import { authHeaders } from '@/lib/session';
import { HEAD, LAT, LON, columns, degrees, headOf } from './dayStrikes';

/* the session goes with every archive request: an admin also gets runs under a day old */
export async function archiveJson(url) {
  const r = await fetch(url, { headers: authHeaders() });
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json();
}

/* ── fields ── */
/** A run of the archive as the maps read it. */
export const archived = (product, m) => withRisk({ ...m, product, archive: m.archive || true });
const fieldCache = new Map();
/** One field of an archived run, at { lead } or a whole { day }: Float32Array, row 0 = south; the last few are kept. */
export function fetchField(run, field, at) {
  const k = `${runKey(run)}|${at.day || at.lead}|${field}`;
  if (fieldCache.has(k)) return fieldCache.get(k);
  const p = novaField(run, field, at);
  p.catch(() => fieldCache.delete(k));
  fieldCache.set(k, p);
  if (fieldCache.size > 24) fieldCache.delete(fieldCache.keys().next().value);
  return p;
}
/** The field's value at a point, or null off the map. */
export const valueAt = (data, grid, lat, lon) => { const v = novaAt(data, grid, lat, lon); return Number.isFinite(v) ? v : null; };

/** A map of Europe as far as it is checked (server/tcmArchive/verifyEurope.js): the cells south of 34 N, the Sahara's, say nothing. */
export function europeOnly(data, grid) {
  const is = within(grid, 'europe');
  return is ? data.map((v, i) => (is(i) ? v : NaN)) : data;
}

/* ── levels ── */
/** The risk's levels by their codes (TSTM … HIGH). */
export const LEVEL = Object.fromEntries(RISKS.map((r) => [r.key, r]));
/** A level's colour, or grey for none; `n`: its number, 1 to 6. */
export const levelNo = (n) => RISKS[n - 1] || null;
export const levelColour = (L, a = 1) => (L ? `rgba(${L.rgb.join(',')},${a})` : 'rgba(148,163,184,1)');
/* the maps made until 23 December 2026: the chance of lightning within 10 km, read against levels of its own (server/tcmArchive/verify.js) */
const OLD = look(steps([0.02, 0.05, 0.15, 0.3, 0.45, 0.6]), RISKS.map((r) => r.rgb), RISKS.map((r) => r.word), { id: 'old', names: RISKS.map((r) => r.name) });
/** The look a day's result is drawn in: the risk's, or for an older run its chance in the levels it had. */
export const checkedLook = (v) => (v.risk ? RISK_LOOK : OLD);

/* ── time ── */
export const london = (iso, opts) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Europe/London', ...opts });
export const hhmm = (iso) => london(iso, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export const dayLong = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
export const dayShort = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

/** Strikes from the lightning archive between two times (or on a day), over the UK & Ireland or Europe, as [t, lat, lon]. net:
    'all' the Met Office's and Blitzortung's, each strike once, 'mo' the Met Office's alone (it misses a good part of the UK's). */
export async function fetchStrikes(from, to, net = 'all', region = 'uk') {
  const q = typeof from === 'string' ? `day=${from}` : `from=${from}&to=${to}`;
  const r = await fetch(`/api/lightning/strikes?${q}&uk=${net}&region=${region}`);
  if (!r.ok) throw new Error(`${r.status}`);
  const j = await r.json();
  const out = [];
  for (let k = 0; k < j.strikes.length; k += 4) out.push([j.strikes[k], j.strikes[k + 1], j.strikes[k + 2]]);
  return { strikes: out, total: j.total, thinned: j.thinned };
}
/** The strikes of one of Europe's days to be drawn, [t, lat, lon] in the order they came, and how many there were: the day's own file, kept with its
    result. size: 'map', or 'small' for the day's card. */
export async function europeStrikes(date, size = 'map') {
  const r = await fetch(`/api/tcm-archive/verification/${date}/strikes?area=europe&size=${size}`, { headers: authHeaders() });
  if (!r.ok) throw new Error(`${r.status}`);
  const buf = await r.arrayBuffer(), h = headOf(new Uint8Array(buf));
  if (!h) throw new Error('the strikes could not be read');
  const s = columns(await new Response(new Blob([buf.slice(4 * HEAD)]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer(), h.n);
  return { strikes: Array.from(s.t, (t, i) => [t, degrees(s.la[i], LAT), degrees(s.lo[i], LON)]), total: h.of };
}
