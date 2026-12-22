/* ════════════════════════════════════════════════════════════════════════════
   A TCM Hyper-Short run for the screens that show it (22 Dec 2026): its moments, its rain ready for the graphics card, how
   the rain moves from one moment to the next, and the rain to come at a place.

   A run's moments are the radar pictures it started from and then the forecast, 15 minutes apart to begin with. Each has a
   `reel` (tools/tcm-nova/nova/hyper/reel.py): the rain as one byte a cell on a log scale, how much of it is snow, and the
   motion to the next moment on a coarse grid. Runs made before Hyper-Short 3 have none: theirs is put together here from
   their rain and their one motion. Row 0 is the south.
   ════════════════════════════════════════════════════════════════════════════ */
import { toBNG } from '@/lib/stormArea';

const authHeaders = () => { try { const t = localStorage.getItem('base44_access_token'); return t ? { Authorization: `Bearer ${t}` } : {}; } catch { return {}; } };
const get = (url) => fetch(url, { headers: authHeaders() });

/** The newest run, or an earlier one by its id. Throws { locked } when only admins may see it. */
export async function loadHyper(id = null) {
  const r = await get(id ? `/api/nova/hyper/runs/${id}` : '/api/nova/hyper/latest');
  if (r.status === 401 || r.status === 403) { const e = new Error('Hyper-Short is not open yet'); e.locked = true; throw e; }
  if (!r.ok) throw new Error('No Hyper-Short run yet');
  return r.json();
}

/* ── the moments of a run ─────────────────────────────────────────────────── */
/** Every moment, oldest first: the radar pictures the run started from (seen), then the forecast.
    { t (ms), lead (minutes from the start), seen, at (the frame its files are in), reel (its reel's name), frame } */
export function momentsOf(m) {
  if (!m) return [];
  const init = Date.parse(m.init_utc);
  const fc = (m.frames || []).filter((f) => f.valid).sort((a, b) => a.lead_min - b.lead_min)
    .map((f) => ({ t: Date.parse(f.valid), lead: f.lead_min, seen: f.lead_min === 0, at: f.lead_min, reel: 'reel', frame: f }));
  if (!fc.length) return [];
  const before = (m.seen || []).map((s) => ({ t: Date.parse(s.valid), lead: Math.round((Date.parse(s.valid) - init) / 60e3), seen: true, at: fc[0].at, reel: s.field, frame: null }))
    .filter((s) => s.t < fc[0].t);
  return [...before, ...fc].sort((a, b) => a.t - b.t);
}
/** The place of a time among the moments (a fraction between two of them), and the time of a place. */
export function posOf(moments, t) {
  if (!moments.length || t <= moments[0].t) return 0;
  for (let i = 1; i < moments.length; i++) if (t < moments[i].t) return i - 1 + (t - moments[i - 1].t) / (moments[i].t - moments[i - 1].t);
  return moments.length - 1;
}
export function timeAt(moments, pos) {
  if (!moments.length) return null;
  const i = Math.max(0, Math.min(moments.length - 1, Math.floor(pos))), j = Math.min(moments.length - 1, i + 1);
  return moments[i].t + (moments[j].t - moments[i].t) * (pos - i);
}

/* ── reading fields ───────────────────────────────────────────────────────── */
async function raw(m, lead, field) {
  const r = await get(`/api/nova/hyper/runs/${m.run_id}/frame/${lead}/${field}`);
  if (!r.ok) throw new Error(`${field}: ${r.status}`);
  return new Response(r.body.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
}
/* half floats, looked up: 65,536 of them once is quicker than working each cell out */
let HALF = null;
function half() {
  if (HALF) return HALF;
  HALF = new Float32Array(65536);
  for (let u = 0; u < 65536; u++) {
    const s = u & 0x8000 ? -1 : 1, e = (u >> 10) & 31, f = u & 1023;
    HALF[u] = e === 0 ? s * 2 ** -14 * (f / 1024) : e === 31 ? NaN : s * 2 ** (e - 15) * (1 + f / 1024);
  }
  return HALF;
}
const TOP = Math.log1p(1600);                                    // 160 mm/h is byte 255 (reel.py has the same)
/** A rain rate (mm/h) as a byte, and back. */
export const rainCode = (r) => (r > 0 ? Math.min(255, Math.round((Math.log1p(10 * r) / TOP) * 255)) : 0);
export const rateOf = (c) => Math.expm1((c / 255) * TOP) / 10;
let RAIN = null, SHARE = null;
const rainCodes = () => { if (!RAIN) { const h = half(); RAIN = Uint8Array.from({ length: 65536 }, (_, u) => rainCode(h[u])); } return RAIN; };
const shareCodes = () => { if (!SHARE) { const h = half(); SHARE = Uint8Array.from({ length: 65536 }, (_, u) => (h[u] > 0 ? Math.min(255, Math.round(h[u] * 255)) : 0)); } return SHARE; };

/* the one motion of a run made before Hyper-Short 3, on every 16th cell */
const oldFlow = new Map();
function flowOld(m) {
  if (!m.fields?.motion_u) return Promise.resolve(null);
  if (!oldFlow.has(m.run_id)) {
    oldFlow.clear();
    oldFlow.set(m.run_id, Promise.all(['motion_u', 'motion_v'].map((f) => raw(m, m.frames[0].lead_min, f))).then(([a, b]) => {
      const h = half(), u = new Uint16Array(a), v = new Uint16Array(b), { nx, ny } = m.grid, fnx = Math.ceil(nx / 16), fny = Math.ceil(ny / 16), uv = new Int8Array(fnx * fny * 2);
      const q = (x) => Math.max(-127, Math.min(127, Math.round((x || 0) * 2)));
      for (let j = 0; j < fny; j++) for (let i = 0; i < fnx; i++) {
        const k = Math.min(ny - 1, j * 16 + 8) * nx + Math.min(nx - 1, i * 16 + 8);
        uv[(j * fnx + i) * 2] = q(h[u[k]]); uv[(j * fnx + i) * 2 + 1] = q(h[v[k]]);
      }
      return { nx: fnx, ny: fny, uv };
    }));
  }
  return oldFlow.get(m.run_id);
}
/** A moment's rain for the graphics card, and how it moves to the next: { data: Uint8Array [rain, snow share] a cell,
    flow: { nx, ny, uv: Int8Array [east, north] in half metres a second } or null }. */
export async function rainOf(m, mo) {
  const n = m.grid.nx * m.grid.ny, data = new Uint8Array(n * 2);
  if (m.reel) {
    const b = new Uint8Array(await raw(m, mo.at, mo.reel)), { fnx, fny } = m.reel, k = fnx * fny, uv = new Int8Array(k * 2);
    for (let i = 0; i < n; i++) { data[i * 2] = b[i]; data[i * 2 + 1] = b[n + i]; }
    const s = new Int8Array(b.buffer, 2 * n);
    for (let i = 0; i < k; i++) { uv[i * 2] = s[i]; uv[i * 2 + 1] = s[k + i]; }
    return { data, flow: { nx: fnx, ny: fny, uv } };
  }
  const [r, flow] = await Promise.all([raw(m, mo.at, 'precip'), flowOld(m)]);
  const u = new Uint16Array(r), C = rainCodes();
  for (let i = 0; i < n; i++) data[i * 2] = C[u[i]];
  return { data, flow };
}
/** A chance (0-1) of a moment in the same form: the chance as a byte, 0 to 255. */
export async function chanceOf(m, mo, field) {
  const u = new Uint16Array(await raw(m, mo.at, field)), C = shareCodes(), data = new Uint8Array(u.length * 2);
  for (let i = 0; i < u.length; i++) data[i * 2] = C[u[i]];
  return { data, flow: null };
}

/* ── at a place ───────────────────────────────────────────────────────────── */
/** The cell a place is in: { i, j } (fractions), or null off the map. */
export function cellOf(grid, lat, lon) {
  const [x, y] = toBNG(lat, lon), i = (x - grid.x0) / grid.dx_m - 0.5, j = (y - grid.y0) / grid.dx_m - 0.5;
  return i < 0 || j < 0 || i > grid.nx - 1 || j > grid.ny - 1 ? null : { i, j };
}
/** The next hours at a place (server/tcmNova.js): { t: [ms], rain: [mm/h], snow, p_rain, p_thunder } or null off the map. */
export async function loadPlace(m, lat, lon) {
  const r = await get(`/api/nova/hyper/runs/${m.run_id}/point?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`);
  if (r.status === 416) return null;
  if (!r.ok) throw new Error('This place could not be read');
  return r.json();
}
/** What the coming hours bring, from [{ t, rate }]: { now, from, to, most, mostAt, total (mm) }. `wet` is the least that
    counts as rain; a dry gap of one moment is part of the same spell. */
export function spellOf(series, wet = 0.15) {
  if (!series.length) return null;
  const on = series.map((p) => p.rate >= wet), first = on.indexOf(true);
  let total = 0;
  for (let k = 1; k < series.length; k++) total += ((series[k].rate + series[k - 1].rate) / 2) * ((series[k].t - series[k - 1].t) / 36e5);
  if (first < 0) return { now: false, from: null, to: null, most: 0, mostAt: null, total };
  let last = first;
  while (last + 1 < on.length && (on[last + 1] || (last + 2 < on.length && on[last + 2]))) last += 1;
  let top = first;
  for (let k = first; k <= last; k++) if (series[k].rate > series[top].rate) top = k;
  return { now: on[0], from: series[first].t, to: last === series.length - 1 ? null : series[last + 1].t, most: series[top].rate, mostAt: series[top].t, total };
}
