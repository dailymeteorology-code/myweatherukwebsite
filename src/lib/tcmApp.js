/* The TCM & MWUK tab's data (17 Nov 2026, the app redesign: "the map should be the centre of the whole thing ... make the
   load time of the data as fast as possible"). Two storm models, each in one small download:

     TCM V3     a published run as one 0.5° grid of scores (RiskGridCache "tcm_uk_latest", ~380 KB), three days of
                thunderstorm, hail, tornado and lightning scores. The old page fetched every run ever kept (about 15 MB,
                twice, and again every minute) before it drew a thing.
     TCM NOVA   a run's manifest and then one map at a time, a whole day's or an hour's, on the British National Grid at
                2 km or on Europe's own 10 km map (lib/stormArea.js).

   How a map is drawn is in lib/outlookPaint.js, its colours and key in lib/stormLooks.js. */
import { AREAS, projectionOf } from '@/lib/stormArea';
import { airLead, heldField, isHeld, newerRun, newestRun, openRun } from '@/lib/novaRuns';
import { reach } from '@/lib/reach';
import { V3_LOOK } from '@/lib/stormLooks';
import { RISKS, riskMap, riskOf } from '@/lib/stormRisk';

/* ── TCM V3 ───────────────────────────────────────────────────────────────────────────────────── */
export const V3_HAZARDS = [
  { id: 'thunderstorm', name: 'Thunderstorms' },
  { id: 'lightning', name: 'Lightning' },
  { id: 'hail', name: 'Hail' },
  { id: 'tornado', name: 'Tornado' },
];

/* the level of a place on the risk's scale: 0 (none) to 6 */
const levelNo = (r) => Math.min(RISKS.length, Math.floor(r + 1e-6)) || 0;
/** V3's runs, newest first: [{ id (its key), at }]. */
export async function listV3(region = 'uk') {
  const r = await fetch(`/api/tcm-v3/runs?region=${region}`);
  if (!r.ok) throw new Error('The runs could not be listed');
  return ((await r.json()).runs || []).map((x) => ({ id: x.key, at: Date.parse(x.run) })).filter((x) => x.at);
}
/* its map is latitude and longitude as they are: metres of a degree, so that it is drawn as any other grid */
const DEGREE = 111195, PLAIN = { ...AREAS.uk, project: (lat, lon) => [lon * DEGREE, lat * DEGREE], rim: 60e3 };
/** A run as it is stored, by its key; null when there is none under it. A connection that is lost throws (lib/reach.js): the site's own reader of records
    answers it with an empty list, and the page then said that there was no run (28 Dec 2026). */
export async function v3Row(key) {
  const r = await reach(`/api/entities/RiskGridCache?${new URLSearchParams({ q: JSON.stringify({ cache_key: key }), sort: '-generated_at', limit: '1' })}`);
  if (!r.ok) throw new Error('TCM V3 could not be read');
  const g = (await r.json())?.[0]?.grid_data;
  return g?.grid?.length ? g : null;
}
/** The newest V3 run, or an earlier one by its key (v3Of). */
export async function loadV3(key = null) {
  const g = await v3Row(key || 'tcm_uk_latest');
  if (!g) throw new Error(key ? 'This run is no longer kept' : 'No TCM V3 run has been published yet');
  return v3Of(g);
}
/** A V3 run as it is stored, as maps: { run, builtAt, models (what it was made from), runStartMs, days, summary, grid, field(day, hazard): its scores (0-100), row 0 =
    south, at(lat, lon, day, hazard), scoreOf(day, hazard): the day's score, nameOf(day, hazard): its level (0-6), near(lat, lon): the model's
    point there } */
export function v3Of(g) {
  const step = g.gridStep || 0.5;
  const lats = g.grid.map((p) => p.lat), lons = g.grid.map((p) => p.lon);
  const lat0 = Math.min(...lats), lon0 = Math.min(...lons);
  const ny = Math.round((Math.max(...lats) - lat0) / step) + 1, nx = Math.round((Math.max(...lons) - lon0) / step) + 1;
  const index = new Map(g.grid.map((p) => [Math.round((p.lat - lat0) / step) * nx + Math.round((p.lon - lon0) / step), p]));
  const nDays = Math.max(1, g.daysAvailable || g.grid[0]?.perDay?.length || 1);
  const runStartMs = g.runStartMs || Date.parse(g.run) || Date.now();
  /* each day's map of a hazard (no point: 0) */
  const fields = new Map();
  const field = (day, hazard) => {
    const id = `${day}|${hazard}`;
    if (fields.has(id)) return fields.get(id);
    const out = new Float32Array(nx * ny);
    for (const [k, p] of index) out[k] = Number(p.perDay?.[day]?.scores?.[hazard]) || 0;
    fields.set(id, out);
    return out;
  };
  /* a day's score: the highest that more than one of the model's points has (they are some 40 km apart, and one alone is too small to
     be drawn); its name is that score's level */
  const scoreOf = (d, hazard = 'thunderstorm') => { let a = 0, b = 0; for (const v of field(d, hazard)) if (v > a) { b = a; a = v; } else if (v > b) b = v; return b; };
  const nameOf = (d, hazard) => levelNo(V3_LOOK.place(scoreOf(d, hazard)));
  /* the model's point nearest a place, if there is one within its spacing */
  const near = (lat, lon) => index.get(Math.round((lat - lat0) / step) * nx + Math.round((lon - lon0) / step)) || null;
  const days = Array.from({ length: nDays }, (_, d) => {
    const t = new Date(runStartMs); t.setUTCHours(0, 0, 0, 0); t.setUTCDate(t.getUTCDate() + d);
    return { i: d, date: t.toISOString().slice(0, 10), ms: t.getTime(), level: nameOf(d) };
  });
  const grid = { crs: 'lonlat', area: PLAIN, x0: (lon0 - step / 2) * DEGREE, y0: (lat0 - step / 2) * DEGREE, dx_m: step * DEGREE, nx, ny };
  return { run: g.run, builtAt: g.builtAt, models: g.models || [], runStartMs, days, summary: g.summary || [], grid, field, scoreOf, nameOf, near, at: (lat, lon, day, hazard) => novaAt(field(day, hazard), grid, lat, lon) };
}

/* ── TCM NOVA ─────────────────────────────────────────────────────────────────────────────────── */
/* the risk first, in its levels; then the chance of each thing by itself, in per cent */
export const NOVA_HAZARDS = [
  { id: 'risk', name: 'Thunderstorm risk' },
  { id: 'p_thunder', name: 'Lightning within 25 miles' },
  { id: 'p_lightning', name: 'Lightning within 6 miles' },
  { id: 'p_severe', name: 'Any severe weather' },
  { id: 'p_hail_any', name: 'Hail of any size' },
  { id: 'p_hail', name: 'Hail, 2 cm or more' },
  { id: 'p_wind_damaging', name: 'Damaging gusts' },
  { id: 'p_heavy_rain', name: 'Heavy rain' },
  { id: 'p_supercell', name: 'Supercells' },
  { id: 'p_tornado_env', name: 'Tornado set-up' },
];

/* A run without a map of the risk (its server is older than this page): the page works it out from the two chances */
const MADE = 'made here';
const topRisk = (s) => riskOf(s?.p_thunder?.max || 0, s?.p_severe?.max || 0);
const withTop = (s) => (s?.p_thunder?.max == null ? s : { ...s, risk: { max: topRisk(s) } });
export const withRisk = (m) => (m.fields?.risk || !m.fields?.p_thunder ? m : { ...m, fields: { risk: MADE, ...m.fields },
  frames: (m.frames || []).map((f) => ({ ...f, stats: withTop(f.stats) })),
  days: (m.days || []).map((d) => (d.fields?.includes('p_thunder') ? { ...d, fields: ['risk', ...d.fields], stats: withTop(d.stats), level: levelNo(topRisk(d.stats)) } : d)) });
/** A run of a product ('main', 'europe' or 'hyper'): its manifest; the newest, or the one of an earlier time (ms). Throws
    { locked } when only admins may see it. */
export const loadNova = async (product = 'main', t = null) => withRisk(await (t ? openRun(product, t) : newestRun(product)));
/** The newest run of a product again, or null while `have` still is it. */
export const newerNova = async (product, have) => { const m = await newerRun(product, have); return m && withRisk(m); };
/** One map of a run (a frame at `lead` minutes, or a whole `day`'s): Float32Array, row 0 = south. Those read lately are kept. */
export const novaField = async (run, field, at) => (field !== 'risk' || (run.fields?.risk && run.fields.risk !== MADE) ? heldField(run, field, at) : riskMap(...await chancesOf(run, at)));
/** The two chances the risk is made of: [of lightning, of severe weather or null]. (Hyper-Short's severe chances are by the hour.) */
export function chancesOf(run, at) {
  return Promise.all([heldField(run, 'p_thunder', at), run.fields?.p_severe ? heldField(run, 'p_severe', at.lead == null ? at : { lead: airLead(run, at.lead) }) : null]);
}
/** Whether a time's map can be shown at once; and the maps of the times that may be wanted next, read quietly one after the other (a
    promise; `alive` says whether they still are). */
export const hasField = (run, field, lead) => (run.fields?.[field] === MADE ? isHeld(run, 'p_thunder', { lead }) : isHeld(run, field, { lead }));
export async function readAhead(run, field, leads, alive) {
  for (const lead of leads) {
    if (!alive()) return;
    if (!hasField(run, field, lead)) await novaField(run, field, { lead }).catch(() => { /* asked for again when it is wanted */ });
  }
}
/** A map's value at a place (between its cells; NaN where it has none). */
export function novaAt(data, grid, lat, lon) {
  const [x, y] = projectionOf(grid)(lat, lon);
  const fx = (x - grid.x0) / grid.dx_m - 0.5, fy = (y - grid.y0) / grid.dx_m - 0.5;
  const ix = Math.floor(fx), iy = Math.floor(fy);
  if (ix < 0 || iy < 0 || ix >= grid.nx - 1 || iy >= grid.ny - 1) return NaN;
  const tx = fx - ix, ty = fy - iy, i0 = iy * grid.nx + ix, i1 = i0 + grid.nx;
  const a = data[i0], b = data[i0 + 1], c = data[i1], d = data[i1 + 1];
  if (!Number.isFinite(a + b + c + d)) return data[Math.round(fy) * grid.nx + Math.round(fx)];
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}
