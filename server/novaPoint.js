/* TCM NOVA's thunderstorm risk at one place, hour by hour, for the Location page.

   NOVA (server/tcmNova.js runs or mirrors it into D:/TCM-NOVA/data) has two products:
   - the Hyper-Short: for every radar picture, 24 h ahead at 1.5 km. The radar and the lightning
     carried forward, handed over to the latest UKV as that fades (gone by about 7 h);
   - the Main Run: four times a day, 96 h in 3-hour frames at 2 km, seven models through TCM V5.
   So an hour takes the Hyper-Short up to 4 h ahead, the Main Run from 7 h, and a blend between,
   moving from one to the other. A Main Run hour between two frames lies on the line between them.

   The chance here is that of lightning within 40 km (25 miles) of the place in the three hours round
   the hour, as on the TCM page (23 Dec 2026). A run whose manifest has `chance` says just that, and
   the value is the mean of the 3 x 3 cells round the place. A Hyper-Short from before version 4 (without
   `chance`) speaks of 15 km and half an hour either side, so an hour takes the ground within 40 km in
   three of its frames, those of the hour before, the hour itself and the hour after (`threeHours`).

   `s` is the chance of a severe storm there in the same three hours (hail of 2 cm or more, damaging gusts, a
   tornado). The levels of the risk are made of the two together: src/lib/stormRisk.js.

   This reads NOVA's files directly, so /api/nova stays admin-only. Fields are zlib-compressed
   float16 on the British National Grid (lower-left corner at x0, y0; row 0 = south). */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { toETRS } from '../src/lib/stormArea.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA = process.env.NOVA_DATA || (fs.existsSync('D:/') ? 'D:/TCM-NOVA/data' : path.join(here, 'data', 'tcm-nova'));
const HOUR = 3600e3;
const HYPER_ONLY_H = 4, MAIN_ONLY_H = 7;                // the hand-over, hours after the Hyper-Short's start
const HYPER_STALE_H = 3, MAIN_STALE_H = 18;              // older runs than this are left out
const KM = 40;                                           // lightning within this of the place
const DAY = { a: -0.18, b: 1.087 };                      // from hours to a day: a Main Run's `chance.day.thunder`, where it has none
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

/* ── British National Grid (Airy 1830 transverse Mercator; WGS84 taken as OSGB36, ~100 m out,
   far below the cells) ── */
const D = Math.PI / 180;
const A = 6377563.396, B = 6356256.909, F0 = 0.9996012717, LAT0 = 49 * D, LON0 = -2 * D;
const N0 = -100000, E0 = 400000, E2 = 1 - (B * B) / (A * A), NN = (A - B) / (A + B);
function meridional(p) {
  const dp = p - LAT0, sp = p + LAT0, n = NN;
  return B * F0 * ((1 + n + 1.25 * n * n + 1.25 * n ** 3) * dp - (3 * n + 3 * n * n + 2.625 * n ** 3) * Math.sin(dp) * Math.cos(sp)
    + (1.875 * n * n + 1.875 * n ** 3) * Math.sin(2 * dp) * Math.cos(2 * sp) - (35 / 24) * n ** 3 * Math.sin(3 * dp) * Math.cos(3 * sp));
}
/** [lat, lon] degrees -> BNG [easting, northing] m (the Ordnance Survey's forward formulae). */
export function toBNG(lat, lon) {
  const p = lat * D, sp = Math.sin(p), cp = Math.cos(p), tp = Math.tan(p);
  const nu = (A * F0) / Math.sqrt(1 - E2 * sp * sp), rho = (A * F0 * (1 - E2)) / (1 - E2 * sp * sp) ** 1.5, eta2 = nu / rho - 1;
  const I = meridional(p) + N0, II = (nu / 2) * sp * cp, III = (nu / 24) * sp * cp ** 3 * (5 - tp * tp + 9 * eta2);
  const IIIA = (nu / 720) * sp * cp ** 5 * (61 - 58 * tp * tp + tp ** 4);
  const IV = nu * cp, V = (nu / 6) * cp ** 3 * (nu / rho - tp * tp), VI = (nu / 120) * cp ** 5 * (5 - 18 * tp * tp + tp ** 4 + 14 * eta2 - 58 * tp * tp * eta2);
  const dl = lon * D - LON0;
  return [E0 + IV * dl + V * dl ** 3 + VI * dl ** 5, I + II * dl ** 2 + III * dl ** 4 + IIIA * dl ** 6];
}

function f16(u) {
  const s = u & 0x8000 ? -1 : 1, e = (u >> 10) & 0x1f, f = u & 0x3ff;
  if (e === 0) return s * 2 ** -14 * (f / 1024);
  if (e === 31) return f ? NaN : s * Infinity;
  return s * 2 ** (e - 15) * (1 + f / 1024);
}

/* the newest published run of a product, with its manifest. A run made again under the same id (a new engine
   re-runs the current cycle) is a different run here: `stamp`, its manifest's time, is part of every key below */
const runCache = new Map();
function latest(product) {
  const id = readJson(path.join(DATA, product, 'latest.json'))?.run_id;
  if (!id || !/^[a-z]+-\d{8}T\d{4}Z$/.test(id)) return null;
  const file = path.join(DATA, product, id, 'manifest.json');
  let stamp;
  try { stamp = fs.statSync(file).mtimeMs; } catch { return null; }
  const hit = runCache.get(product);
  if (hit?.id !== id || hit.stamp !== stamp) {
    const m = readJson(file);
    if (!m?.frames?.length || !m.grid) return null;
    runCache.set(product, { id, m, stamp, init: Date.parse(m.init_utc) });
  }
  return runCache.get(product);
}

/* frames, inflated once and kept (a Hyper-Short field is 1 MB, a Main Run field 0.6 MB) */
const frames = new Map();
function field(product, run, leadMin, name) {
  const file = path.join(DATA, product, run.id, 'frames', String(leadMin), `${name}.bin`), key = `${run.stamp}|${file}`;
  if (frames.has(key)) { const b = frames.get(key); frames.delete(key); frames.set(key, b); return b; }
  let buf = null;
  try { buf = zlib.inflateSync(fs.readFileSync(file)); } catch { buf = null; }
  frames.set(key, buf);
  while (frames.size > 90) frames.delete(frames.keys().next().value);
  return buf;
}
/* the mean of the 3 x 3 cells round (i, j) (or of the cell alone, r = 0), NaN left out */
function at(buf, g, i, j, r = 1) {
  if (!buf) return null;
  let s = 0, n = 0;
  for (let dj = -r; dj <= r; dj++) {
    for (let di = -r; di <= r; di++) {
      const x = i + di, y = j + dj;
      if (x < 0 || y < 0 || x >= g.nx || y >= g.ny) continue;
      const v = f16(buf.readUInt16LE((y * g.nx + x) * 2));
      if (v === v) { s += v; n++; }
    }
  }
  return n ? s / n : null;
}

/* the mean of -log(1 - chance) over the ground within KM of (i, j), a cell every 9 km or so, NaN left out */
function rateAround(buf, g, i, j) {
  if (!buf) return null;
  const step = Math.max(1, Math.round(9000 / g.dx_m)), r = Math.floor((KM * 1000) / g.dx_m / step);
  let s = 0, n = 0;
  for (let b = -r; b <= r; b++) {
    for (let a = -r; a <= r; a++) {
      const x = i + a * step, y = j + b * step;
      if (Math.hypot(a, b) * step * g.dx_m > KM * 1000 || x < 0 || y < 0 || x >= g.nx || y >= g.ny) continue;
      const v = f16(buf.readUInt16LE((y * g.nx + x) * 2));
      if (v === v) { s -= Math.log1p(-Math.min(0.999, Math.max(0, v))); n++; }
    }
  }
  return n ? s / n : null;
}

/* one product's chances at the place, frame by frame: [{ t, p, s, nb }], or [{ t, rate }] for threeHours */
function series(run, lat, lon) {
  const g = run.m.grid, product = run.m.product || (run.id.startsWith('hyper') ? 'hyper' : 'main'), wide = product === 'hyper' && !run.m.chance;
  const [E, N] = toBNG(lat, lon);
  const i = Math.floor((E - g.x0) / g.dx_m), j = Math.floor((N - g.y0) / g.dx_m);
  if (i < 0 || j < 0 || i >= g.nx || j >= g.ny) return null;
  const out = [];
  for (const f of run.m.frames) {
    const buf = field(product, run, f.lead_min, 'p_thunder'), v = wide ? rateAround(buf, g, i, j) : at(buf, g, i, j);
    if (v == null) continue;
    if (wide) { out.push({ t: Date.parse(f.valid), rate: v }); continue; }
    const severe = at(field(product, run, f.lead_min, 'p_severe'), g, i, j) ?? (f.env_lead == null ? null : at(field(product, run, f.env_lead, 'p_severe'), g, i, j));
    out.push({ t: Date.parse(f.valid), p: v, s: Math.min(v, severe ?? 0), nb: run.m.chance ? KM : f.neighbourhood_km ?? 10 + 0.35 * (f.lead_h ?? f.lead_min / 60) });
  }
  return out.length ? out : null;
}

/** The Hyper-Short's chance made that of lightning within 40 km in the three hours round `t`, from what it says of the ground
    there in the hour before, at and after. The ground within 40 km of lightning in three hours is 8.7 times that within
    15 km in one, and the Met Office's strikes, which its chances were fitted to, are 1.6 times too few: both counted on the
    55,664 strikes of the two networks from 18 October to 23 December 2026. Exported for tests. */
const WIDER = 8.7 * 1.6;
export function threeHours(frames, t) {
  const near = (at) => {
    const f = frames.reduce((a, b) => (Math.abs(b.t - at) < Math.abs(a.t - at) ? b : a));
    return Math.abs(f.t - at) <= 30 * 60e3 ? f : null;
  };
  const mid = near(t);
  if (!mid) return null;
  if (mid.p != null) return { t, p: mid.p, s: mid.s, nb: mid.nb };   // a run that says it itself
  const all = [...new Set([near(t - HOUR), mid, near(t + HOUR)].filter(Boolean))];
  return { t, p: -Math.expm1((-WIDER * all.reduce((s, f) => s + f.rate, 0)) / all.length), nb: KM };
}

const pointCache = new Map();
/** The thunderstorm risk at a place for every hour from the start of this hour to the end of
    the Main Run: { times, p and s (0-100: lightning, severe storms), src ('hyper' | 'blend' | 'main'), nb_km, day (how a span's hours make one
    chance: src/lib/ukvLocation.js thunderOver), runs } or null. */
export function novaThunderAt(lat, lon) {
  const now = Date.now();
  let hyper = latest('hyper'), main = latest('main');
  if (hyper && now - hyper.init > HYPER_STALE_H * HOUR) hyper = null;
  if (main && now - main.init > MAIN_STALE_H * HOUR) main = null;
  if (!hyper && !main) return null;
  const key = `${hyper?.id}|${hyper?.stamp}|${main?.id}|${main?.stamp}|${lat.toFixed(2)}|${lon.toFixed(2)}`;
  if (pointCache.has(key)) return pointCache.get(key);

  const H = hyper && series(hyper, lat, lon), M = main && series(main, lat, lon);
  const hyperAt = (t) => (H ? threeHours(H, t) : null);
  const mainAt = (t) => {
    if (!M) return null;
    const k = M.findIndex((f) => f.t >= t);
    if (k < 0) return null;
    if (M[k].t === t || k === 0) return M[k].t - t <= 90 * 60e3 ? M[k] : null;
    const a = M[k - 1], b = M[k], w = (t - a.t) / (b.t - a.t);
    return { t, p: a.p + (b.p - a.p) * w, s: a.s + (b.s - a.s) * w, nb: a.nb + (b.nb - a.nb) * w };
  };
  const out = { times: [], p: [], s: [], src: [], nb_km: [] }, percent = (x) => Math.round(Math.min(1, Math.max(0, x)) * 1000) / 10;
  const start = Math.floor(now / HOUR) * HOUR;
  const end = Math.max(M?.at(-1)?.t ?? 0, H?.at(-1)?.t ?? 0);
  for (let t = start; t <= end; t += HOUR) {
    const h = hyperAt(t), m = mainAt(t);
    const lead = hyper ? (t - hyper.init) / HOUR : Infinity;
    const wh = !h ? 0 : !m ? 1 : lead <= HYPER_ONLY_H ? 1 : lead >= MAIN_ONLY_H ? 0 : (MAIN_ONLY_H - lead) / (MAIN_ONLY_H - HYPER_ONLY_H);
    if (!h && !m) continue;
    const p = wh * (h?.p ?? 0) + (1 - wh) * (m?.p ?? 0);
    /* a Hyper-Short whose chance is only converted (threeHours) says too little of storms that are yet to form: on 22 and 23
       December 2026 some three times too little. Until its runs say what their chance means, it never takes the Main Run's down. */
    const own = wh > 0 && m && !hyper.m.chance && m.p > p;
    out.times.push(t);
    out.p.push(percent(own ? m.p : p));
    out.s.push(percent(own ? m.s : wh * (h?.s ?? m?.s ?? 0) + (1 - wh) * (m?.s ?? 0)));      // a converted Hyper-Short has none: the Main Run's
    out.src.push(own || wh === 0 ? 'main' : wh === 1 ? 'hyper' : 'blend');
    out.nb_km.push(Math.round(own ? m.nb : wh * (h?.nb ?? 0) + (1 - wh) * (m?.nb ?? 0)));
  }
  const res = out.times.length ? {
    ...out, day: main?.m.chance?.day?.thunder || DAY,
    runs: {
      hyper: hyper && H ? { run: hyper.m.init_utc, engine: hyper.m.engine_version } : null,
      main: main && M ? { run: main.m.init_utc, engine: main.m.engine_version } : null,
    },
    calibrated: [hyper?.m, main?.m].some((m) => m && !/uncal/i.test(String(m.calibration ?? 'uncalibrated'))),
  } : null;
  pointCache.set(key, res);
  while (pointCache.size > 500) pointCache.delete(pointCache.keys().next().value);
  return res;
}

/* ── abroad: TCM NOVA Europe ── */
const inflate = promisify(zlib.inflate);
const wideCache = new Map();
async function wideHours(run, lat, lon) {
  const g = run.m.grid, [E, N] = toETRS(lat, lon), i = Math.floor((E - g.x0) / g.dx_m), j = Math.floor((N - g.y0) / g.dx_m);
  if (!(i >= 0 && j >= 0 && i < g.nx && j < g.ny)) return null;
  const read = async (f, name) => {
    try { return await inflate(await fs.promises.readFile(path.join(DATA, 'europe', run.id, 'frames', String(f.lead_min), `${name}.bin`))); } catch { return null; }
  };
  const list = [];
  for (const f of run.m.frames) {                            // one after another: the site goes on between them
    const [a, b] = await Promise.all([read(f, 'p_thunder'), read(f, 'p_severe')]), p = at(a, g, i, j, 0);
    if (p != null) list.push({ t: Date.parse(f.valid), p, s: Math.min(p, at(b, g, i, j, 0) ?? 0) });
  }
  if (!list.length) return null;
  const out = { times: [], p: [], s: [], src: [], nb_km: [] }, percent = (x) => Math.round(Math.min(1, Math.max(0, x)) * 1000) / 10;
  for (let t = list[0].t, k = 0; t <= list.at(-1).t; t += HOUR) {
    while (k < list.length - 2 && list[k + 1].t < t) k++;
    const u = list[k], v = list[Math.min(k + 1, list.length - 1)], w = v.t > u.t ? Math.min(1, (t - u.t) / (v.t - u.t)) : 0;
    out.times.push(t); out.p.push(percent(u.p + (v.p - u.p) * w)); out.s.push(percent(u.s + (v.s - u.s) * w));
    out.src.push('main'); out.nb_km.push(KM);
  }
  return out;
}
/** As novaThunderAt, for a place abroad: from TCM NOVA Europe's newest run (Europe, North Africa and the sea round them, every three
    hours at 10 km, an hour between two of them on the line between), or null where it does not reach. */
export async function novaWideAt(lat, lon) {
  const run = latest('europe'), now = Date.now();
  if (!run || !run.m.chance || run.m.grid.crs !== 'EPSG:3035' || now - run.init > MAIN_STALE_H * HOUR) return null;
  const key = `${run.id}|${run.stamp}|${lat.toFixed(2)}|${lon.toFixed(2)}`;
  if (!wideCache.has(key)) {
    const all = wideHours(run, lat, lon);
    wideCache.set(key, all);
    all.catch(() => wideCache.delete(key));
    while (wideCache.size > 200) wideCache.delete(wideCache.keys().next().value);
  }
  const all = await wideCache.get(key);
  if (!all) return null;
  const from = all.times.findIndex((t) => t >= Math.floor(now / HOUR) * HOUR);
  if (from < 0) return null;
  return {
    ...Object.fromEntries(Object.entries(all).map(([k, xs]) => [k, xs.slice(from)])), day: run.m.chance?.day?.thunder || DAY,
    runs: { hyper: null, main: { run: run.m.init_utc, engine: run.m.engine_version } }, calibrated: !/uncal/i.test(String(run.m.calibration ?? 'uncalibrated')),
  };
}
