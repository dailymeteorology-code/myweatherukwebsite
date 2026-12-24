/* The runs of the storm models: which there are, and where each one's maps are read from (23 Dec 2026, the user: "make it so I
   can select past models, not only the current model").

   A model's newer runs are in its own store (/api/nova: a week of the Main Runs, for the UK and for Europe, and two days of
   Hyper-Short), every run there has been in the archive (/api/tcm-archive), with its main maps. Both answer the same questions
   at two addresses, so a run is opened by its name alone and read from wherever its manifest came from. */
import { RISK_DTYPE, fromByte } from './stormRisk.js';

const authHeaders = () => { try { const t = localStorage.getItem('base44_access_token'); return t ? { Authorization: `Bearer ${t}` } : {}; } catch { return {}; } };
export const novaFetch = (url) => fetch(url, { headers: authHeaders() });

/** The time a run was made for, from its name (main-20261223T0900Z), and a product's run of a time. */
export const timeOf = (id) => { const t = /-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})Z$/.exec(id || ''); return t ? Date.UTC(+t[1], t[2] - 1, +t[3], +t[4], +t[5]) : NaN; };
export const idAt = (product, t) => `${product}-${new Date(t).toISOString().slice(0, 16).replace(/[-:]/g, '')}Z`;

const lineOf = (r) => ({ id: r.run_id, at: timeOf(r.run_id), chance: !!r.chance });
async function lines(url) {
  const r = await novaFetch(url);
  if (r.status === 401 || r.status === 403) { const e = new Error('TCM NOVA is not open yet'); e.locked = true; throw e; }
  if (!r.ok) throw new Error('The runs could not be listed');
  return ((await r.json()).runs || []).map(lineOf).filter((x) => x.at).sort((a, b) => b.at - a.at);
}
/** A product's newer runs, newest first: [{ id, at (ms), chance (its numbers mean what novaChance.js says) }]. */
export const listRuns = (product) => lines(`/api/nova/${product}/runs`);
/** Every older run, from the archive. */
export const olderRuns = async (product, listed = []) => {
  const there = new Set(listed.map((r) => r.id)), oldest = Math.min(...listed.map((r) => r.at), Infinity);
  return (await lines(`/api/tcm-archive/${product}/runs?brief=1`)).filter((r) => !there.has(r.id) && r.at < oldest);
};

/* The day a run began in, whole (server/novaDay.js): the hours before the run was made come from the runs before it. That day's
   level and highest values are then the whole day's; `own` keeps what the run itself says of the rest of it. */
export const ofPages = (m) => (m.days?.some((d) => d.whole) ? { ...m, days: m.days.map((d) => (d.whole
  ? { ...d, level: d.whole.level, stats: { ...d.stats, ...d.whole.stats }, own: { level: d.level, stats: d.stats } } : d)) } : m);

/** The newest run of a product ('main', 'europe' or 'hyper'): its manifest. Throws { locked } when only admins may see it. */
export async function newestRun(product) {
  const r = await novaFetch(`/api/nova/${product}/latest`);
  if (r.status === 401 || r.status === 403) { const e = new Error(`${product === 'hyper' ? 'Hyper-Short' : 'TCM NOVA'} is not open yet`); e.locked = true; throw e; }
  if (!r.ok) throw new Error(product === 'europe' ? 'The first run for Europe is on its way' : `No ${product === 'hyper' ? 'Hyper-Short' : 'Main'} run yet`);
  return ofPages(await r.json());
}
/** A run by its name: its manifest, from the store or else the archive. */
export async function openRun(product, id) {
  for (const at of ['nova', 'tcm-archive']) {
    const r = await novaFetch(`/api/${at}/${product}/runs/${id}`);
    if (r.ok) return ofPages(await r.json());
    if (r.status !== 404) throw new Error('This run could not be read');
  }
  throw new Error('This run is no longer kept');
}
/** Whether two manifests are of the same run as it was published (a run made again keeps its name). */
export const sameRun = (a, b) => !!a && !!b && a.run_id === b.run_id && a.published_utc === b.published_utc;
export const runKey = (m) => (m ? `${m.run_id}|${m.published_utc || ''}` : '');

/** The address of one of a run's files: a field of a frame (`lead`, minutes) or of a whole day. A run made again has the same
    name, so when it was published is part of the address: a browser that kept the old file asks for the new one. The day the
    run began in is read whole where the server has it so; `own`: only what this run says of the rest of it. */
export function fieldUrl(m, field, { lead = null, day = null, own = false } = {}) {
  const v = Date.parse(m.published_utc || '') || 0, whole = day && !own && !m.archive ? m.days?.find((d) => d.date === day)?.whole?.stamp : null;
  const q = [v && `v=${Math.round(v / 1000).toString(36)}`, whole && `whole=${whole}`].filter(Boolean).join('&');
  return `/api/${m.archive ? 'tcm-archive' : 'nova'}/${m.product}/runs/${m.run_id}/${day ? `day/${day}` : `frame/${lead}`}/${field}${q ? `?${q}` : ''}`;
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
