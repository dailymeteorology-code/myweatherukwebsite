/* The runs of the storm models: which there are, and where each one's maps are read from (23 Dec 2026, the user: "make it so I
   can select past models, not only the current model").

   A model's newer runs are in its own store (/api/nova: a week of the UK's Main Runs, four days of Europe's and two days of
   Hyper-Short), every run there has been in the archive (/api/tcm-archive), with its main maps. Both answer the same questions
   at two addresses, so a run is opened by the time it was made for and read from wherever its manifest came from.

   Since 24 December 2026 a run is made from the newest Main Run every hour, for every half hour of the next twelve and every hour
   after them (tools/tcm-nova/nova/hourly.py). `?hourly` asks for those too, one in place of a full run of the same time. Such a
   manifest names its own store (`store`: mainh, europeh) and reads like any other. */
import { reach } from './reach.js';
import { RISK_DTYPE, fromByte } from './stormRisk.js';

const authHeaders = () => { try { const t = localStorage.getItem('base44_access_token'); return t ? { Authorization: `Bearer ${t}` } : {}; } catch { return {}; } };
export const novaFetch = (url) => reach(url, { headers: authHeaders() });

/** The time a run was made for, from its name (main-20261223T0900Z), and a product's run of a time. */
export const timeOf = (id) => { const t = /-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})Z$/.exec(id || ''); return t ? Date.UTC(+t[1], t[2] - 1, +t[3], +t[4], +t[5]) : NaN; };
export const idAt = (product, t) => `${product}-${new Date(t).toISOString().slice(0, 16).replace(/[-:]/g, '')}Z`;

/* where the runs made every hour are kept */
const HOURLY = { main: 'mainh', europe: 'europeh' }, KEPT = 3 * 864e5;
const lineOf = (r) => ({ id: r.run_id, at: timeOf(r.run_id), chance: !!r.chance, published: r.published_utc || null });
async function lines(url) {
  const r = await novaFetch(url);
  if (r.status === 401 || r.status === 403) { const e = new Error('TCM NOVA is not open yet'); e.locked = true; throw e; }
  if (!r.ok) throw new Error('The runs could not be listed');
  return ((await r.json()).runs || []).map(lineOf).filter((x) => x.at).sort((a, b) => b.at - a.at);
}
/** A product's newer runs, newest first: [{ id, at (ms), chance (its numbers mean what novaChance.js says), published }]. */
export const listRuns = (product) => lines(`/api/nova/${product}/runs?hourly`);
/** Every older run, from the archive. */
export const olderRuns = async (product, listed = []) => {
  const oldest = Math.min(...listed.map((r) => r.at), Infinity);
  return (await lines(`/api/tcm-archive/${product}/runs?brief=1`)).filter((r) => r.at < oldest);
};

/* The day a run began in, whole (server/novaDay.js): the hours before the run was made come from the runs before it. That day's
   level and highest values are then the whole day's; `own` keeps what the run itself says of the rest of it. */
export const ofPages = (m) => (m.days?.some((d) => d.whole) ? { ...m, days: m.days.map((d) => (d.whole
  ? { ...d, level: d.whole.level, stats: { ...d.stats, ...d.whole.stats }, own: { level: d.level, stats: d.stats, areas: d.areas },
    ...(d.whole.areas && { areas: Object.fromEntries(Object.entries(d.whole.areas).map(([a, v]) => [a, { ...d.areas?.[a], ...v }])) }) } : d)) } : m);

/** The newest run of a product ('main', 'europe' or 'hyper'): its manifest. Throws { locked } when only admins may see it. */
export async function newestRun(product) {
  const r = await novaFetch(`/api/nova/${product}/latest?hourly`);
  if (r.status === 401 || r.status === 403) { const e = new Error(`${product === 'hyper' ? 'Hyper-Short' : 'TCM NOVA'} is not open yet`); e.locked = true; throw e; }
  if (!r.ok) throw new Error(r.status !== 404 ? 'This run could not be read' : product === 'europe' ? 'The first run for Europe is on its way' : `No ${product === 'hyper' ? 'Hyper-Short' : 'Main'} run yet`);
  return ofPages(await r.json());
}
/** Whether a run has the day it began in whole. The server puts that together just after the run has come in (server/novaDay.js). */
export const isWhole = (m) => !!m?.days?.some((d) => d.whole);
const AWAITED = 20 * 60e3;
/** A product's newest run, or null when `have`, read before, still is it: a small question before the whole of it is read again. A run
    read before its first day was whole is read once more when it is, or the page kept that day as it was until the next run.
    listed: a promise of the runs there are, where they are asked for anyway. */
export async function newerRun(product, have, listed = null) {
  const top = have && (await (listed || listRuns(product)).catch(() => null))?.[0];
  if (!top || top.id !== have.run_id || !top.published || top.published !== have.published_utc) return newestRun(product);
  if (product === 'hyper' || isWhole(have) || !(Date.now() - Date.parse(have.published_utc) < AWAITED)) return null;
  const again = await newestRun(product).catch(() => null);
  return isWhole(again) ? again : null;
}
/** The run a product made for a time (ms): its manifest, from the runs made every hour, the full ones or else the archive. */
export async function openRun(product, t) {
  const quick = Date.now() - t < KEPT ? HOURLY[product] : null, id = idAt(product, t);
  for (const at of [quick && `nova/${quick}/runs/${idAt(quick, t)}`, `nova/${product}/runs/${id}`, `tcm-archive/${product}/runs/${id}`].filter(Boolean)) {
    const r = await novaFetch(`/api/${at}`);
    if (r.ok) return ofPages(await r.json());
    if (r.status !== 404) throw new Error('This run could not be read');
  }
  throw new Error('This run is no longer kept');
}
/** Whether two manifests are of the same run as it was published (a run made again keeps its name). */
export const sameRun = (a, b) => !!a && !!b && a.run_id === b.run_id && a.published_utc === b.published_utc;
export const runKey = (m) => (m ? `${m.run_id}|${m.published_utc || ''}${isWhole(m) ? '|whole' : ''}` : '');

/** The address of one of a run's files: a field of a frame (`lead`, minutes) or of a whole day. A run made again has the same
    name, so when it was published is part of the address: a browser that kept the old file asks for the new one. The day the
    run began in is read whole where the server has it so; `own`: only what this run says of the rest of it. */
export function fieldUrl(m, field, { lead = null, day = null, own = false } = {}) {
  const v = Date.parse(m.published_utc || '') || 0, whole = day && !own && !m.archive ? m.days?.find((d) => d.date === day)?.whole?.stamp : null;
  const q = [v && `v=${Math.round(v / 1000).toString(36)}`, whole && `whole=${whole}`].filter(Boolean).join('&');
  return `/api/${m.archive ? 'tcm-archive' : 'nova'}/${m.store || m.product}/runs/${m.run_id}/${day ? `day/${day}` : `frame/${lead}`}/${field}${q ? `?${q}` : ''}`;
}
/** A file's bytes. */
export async function readRaw(m, field, at) {
  const r = await novaFetch(fieldUrl(m, field, at));
  if (!r.ok) throw new Error(`${field}: ${r.status}`);
  return { dtype: r.headers.get('X-Nova-Dtype'), buf: await new Response(r.body.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer() };
}
/* half floats, looked up: 65,536 of them once is quicker than working each cell out */
let HALF = null;
export function halves() {
  if (HALF) return HALF;
  HALF = new Float32Array(65536);
  for (let u = 0; u < 65536; u++) {
    const s = u & 0x8000 ? -1 : 1, e = (u >> 10) & 31, f = u & 1023;
    HALF[u] = e === 0 ? s * 2 ** -14 * (f / 1024) : e === 31 ? (f ? NaN : s * Infinity) : s * 2 ** (e - 15) * (1 + f / 1024);
  }
  return HALF;
}
/** A field as numbers: Float32Array, row 0 = south. */
export async function readField(m, field, at) {
  const { dtype, buf } = await readRaw(m, field, at);
  if (dtype === 'int8') return Float32Array.from(new Int8Array(buf));
  if (dtype === RISK_DTYPE) return Float32Array.from(new Uint8Array(buf), fromByte);
  const h = halves(), u = new Uint16Array(buf), out = new Float32Array(u.length);
  for (let i = 0; i < u.length; i++) out[i] = h[u[i]];
  return out;
}

/* The maps read lately, so that going back to one, or on to one that was asked for ahead, shows it at once: the newest of them, up to
   so many bytes in all. Each is known by its address, which has the run and when it was published in it. */
const HELD = new Map(), HOLD = 56e6;
let held = 0;
/** readField, kept. */
export function heldField(m, field, at) {
  const k = fieldUrl(m, field, at), there = HELD.get(k);
  if (there) { HELD.delete(k); HELD.set(k, there); return there.p; }
  const x = { size: 0, ready: false };
  const drop = () => { if (HELD.get(k) === x) { HELD.delete(k); held -= x.size; } };
  x.p = readField(m, field, at).then((a) => {
    if (HELD.get(k) === x) { x.ready = true; x.size = a.byteLength; held += x.size; }
    for (const [q, y] of HELD) { if (held <= HOLD || q === k) break; if (y.ready) { HELD.delete(q); held -= y.size; } }
    return a;
  }, (e) => { drop(); throw e; });
  HELD.set(k, x);
  return x.p;
}
/** Whether a map has been read already. */
export const isHeld = (m, field, at) => !!HELD.get(fieldUrl(m, field, at))?.ready;

/** The frame that has the chance of severe storms, and the state of the air, for the one at `lead` (minutes): Hyper-Short keeps
    them by the hour, its rain and lightning by the quarter. In the other models every frame has its own (theirs name the frame
    that keeps the ground, which is the same all through a run). */
export const airLead = (m, lead) => (m.product === 'hyper' ? m.frames?.find((f) => f.lead_min === lead)?.env_lead ?? lead : lead);

/** The frame of a run nearest a time (ms): its place in `frames`. With no time asked for, the one the clock is at (a run made
    last night opens on today); the first when the run does not reach the time. */
export function frameNear(frames, at, now = Date.now()) {
  if (!frames.length) return 0;
  const t = frames.map((f) => Date.parse(f.valid)), slack = 90 * 60e3, want = at ?? now;
  if (want < t[0] - slack || want > t[t.length - 1] + slack) return 0;
  if (at == null) return t.reduce((last, x, i) => (x <= now ? i : last), 0);
  return t.reduce((best, x, i) => (Math.abs(x - at) < Math.abs(t[best] - at) ? i : best), 0);
}

/* TCM Verification's headline (27 Dec 2026): what share of the strikes fell inside the risk areas. One average over every version of the
   model says little about any of them, so the days forecast by the version in use (that of the newest day) are counted by themselves, and
   the days of the versions before it apart. `seen`: how much of the area given any risk had lightning within `near` km (a wide risk area
   catches strikes easily). days: newest first, as /api/tcm-archive/verification gives them. */
export function tally(days) {
  const got = (days || []).filter((d) => !d.pending), of = (list) => {
    const read = list.filter((d) => d.strikes?.data), sum = (f) => read.reduce((s, d) => s + f(d), 0), strikes = sum((d) => d.strikes.on_grid);
    const share = (level) => (strikes ? sum((d) => d.levels[level].strikes) / strikes : null);
    const near = new Set(read.map((d) => d.near_km)).size === 1 ? read[0].near_km ?? null : null, area = sum((d) => d.levels[0].area_km2 || 0);
    const seen = near && area ? sum((d) => (d.levels[0].area_km2 || 0) * (d.levels[0].lit_frac || 0)) / area : null;
    return { days: list.length, lit: read.filter((d) => d.strikes.on_grid > 0).length, strikes, any: share(0), marginal: share(1), seen, near };
  };
  const version = got[0]?.run?.engine_version, mine = got.filter((d) => d.run?.engine_version === version);
  const now = of(mine), all = of(got);
  // a version so new that no lightning has come since: the total until it has
  return now.strikes && mine.length < got.length ? { all, now, since: mine[mine.length - 1].date, before: of(got.filter((d) => d.run?.engine_version !== version)) } : { all, now: all, since: null, before: null };
}
