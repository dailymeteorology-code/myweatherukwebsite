/* Location Weather API: one place's weather from the Met Office UKV 2 km model on AWS.

   The forecast is read from the point cubes server/modelData.js keeps (mdata/point.py): each
   cube holds a whole UKV run restacked so a place's forecast is one small read per variable.
   The freshest cube gives the first two days and the newest T+120 cube the rest. Current
   conditions are the 15-minute UKV + METAR analysis (mdata/now.py), "today so far" is the
   observed day it keeps, and the radar is the Met Office composite from the AWS bucket.

     GET /api/location/forecast?lat=&lon=[&name=]  or  ?q=     everything the page shows, with the
                                                                radar nowcast minute by minute for 90 minutes
     GET /api/location/search?q=                                place suggestions as you type (server/placeSearch.js)
     GET /api/location/now?p=lat,lon|lat,lon…                   now at up to 12 places (the landing cards)
     GET /api/location/radar                                    past radar times, the pictures worked out between them
                                                                (`between`), the next hours' rain (MWUK SHORT's)
     GET /api/location/radar/frame?src=radar&t=YYYYmmddTHHMM&lat=&lon=       (t: a radar time's stamp, or a `t` of `between`)
     GET /api/location/radar/frame?src=mix|ukv&run=YYYYmmddTHHMMZ&h=N&lat=&lon=
                                                                a 400 km crop round the place, gzip
     GET /api/location/lightning?lat=&lon=                      strikes within 60 km in the last hour
     GET /api/location/storm?lat=&lon=                          the nearest heavy cell coming this way (radar), and
                                                                the storm environment now (CAPE, shear: AIW's GFS)
     GET /api/location/changes?lat=&lon=                        the newest UKV run against the one before, here
*/
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { BETWEEN_RE, MODELDATA_DIR, POINT_DIR, builtCubes, radarAhead } from './modelData.js';
import { homeKm, reverseName, searchPlaces } from './placeSearch.js';
import { countryOf, nearestPlace, readPlaces, sightAt } from './worldPlaces.js';
import { novaThunderAt, novaWideAt } from './novaPoint.js';
import { accountOf } from './accountGate.js';
import { apiNeedsAccount } from '../src/lib/accountAccess.js';
import { frostPoint, groundAt } from './tcmFrost.js';
import { snowWatchAt, WATCHED } from './snowwatch/index.js';
import { abroadAt, carryOn, cubes3, lateAt, mixChances, startWorld } from './worldWeather.js';
import { fogHeld, laterMwuk, laterOf, layMwuk, snowFits } from './mwukPlace.js';
import { haversineKm, bearingDeg, kmPerDegLon } from './aiw/geometry.js';
import { envPeek } from './aiw/env.js';
import { mountOutside } from './location/outside.js';
import { mountDayRecord } from './dayRecord.js';
import { projection } from '../src/lib/modelGrids.js';
import { mwukHas, rateSaid, snowShareOf, wetByChance, wetOnMap } from '../src/lib/ukvLocation.js';

const LIVE = path.join(MODELDATA_DIR, 'live');
const OBS = path.join(MODELDATA_DIR, 'observed');
const FRAMES = path.join(MODELDATA_DIR, 'frames');
/* the UK, the Crown Dependencies and Ireland: the part of the UKV domain the page offers */
const COUNTRIES = new Set(['GB', 'IM', 'JE', 'GG', 'IE']);
const RUN_RE = /^\d{8}T\d{4}Z$/;
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

/* ── the display grid: Lambert azimuthal equal-area on WGS84, centred 54.9N 2.5W ──
   Ellipsoidal, as pyproj does it (src/lib/ukRadar.jsx has the same, checked to 0.1 m). */
const D = Math.PI / 180;
const A = 6378137, FL = 1 / 298.257223563, E2 = FL * (2 - FL), E = Math.sqrt(E2);
const qf = (s) => (1 - E2) * (s / (1 - E2 * s * s) - (1 / (2 * E)) * Math.log((1 - E * s) / (1 + E * s)));
const QP = qf(1), RQ = A * Math.sqrt(QP / 2);
const PHI1 = 54.9 * D, LAM0 = -2.5 * D;
const B1 = Math.asin(qf(Math.sin(PHI1)) / QP);
const DD = (A * Math.cos(PHI1) / Math.sqrt(1 - E2 * Math.sin(PHI1) ** 2)) / (RQ * Math.cos(B1));
function laea(lon, lat) {
  const b = Math.asin(qf(Math.sin(lat * D)) / QP);
  const dl = lon * D - LAM0;
  const bb = RQ * Math.sqrt(2 / (1 + Math.sin(B1) * Math.sin(b) + Math.cos(B1) * Math.cos(b) * Math.cos(dl)));
  return [bb * DD * Math.cos(b) * Math.sin(dl), (bb / DD) * (Math.cos(B1) * Math.sin(b) - Math.sin(B1) * Math.cos(b) * Math.cos(dl))];
}
/* the grid's outer edge; a cell of size dx is centred dx/2 inside it (2 km frames, 1 km radar) */
const EDGE_X = -1159000, EDGE_Y = 903000;
export function cellOf(lon, lat, dx) {
  const [x, y] = laea(lon, lat);
  return [Math.round((EDGE_Y - y) / dx - 0.5), Math.round((x - EDGE_X) / dx - 0.5)];
}

/* a frame's bytes -> value: linear or square-root scale, 255 = no data */
function decoder({ lo, hi, scale }) {
  if (scale === 'sqrt') {
    const a = Math.sqrt(Math.max(lo, 0)), b = Math.sqrt(hi);
    return (q) => (q === 255 ? null : (a + (q / 254) * (b - a)) ** 2);
  }
  return (q) => (q === 255 ? null : lo + (q / 254) * (hi - lo));
}
const r2 = (v) => (v == null ? null : Math.round(v * 100) / 100);

/* ── whole frames (now analysis, observed day, radar, UKV rain), decoded once and kept ── */
const frameCache = new Map();
/* a place's radar loop alone asks for ~95 frames (the rain and its type: the past every five minutes since 28 Dec 2026, and the next
   hours), and the page's own ~25 (now, today so far, the newest scans) are kept warm beside them */
const FRAME_CACHE = 150;                                    // 100 until 28 Dec 2026, 80 until 3 Dec: yesterday's ten observed frames are kept warm too
function parseFrame(raw) {
  const n = raw.readUInt32LE(0);
  const head = JSON.parse(raw.subarray(4, 4 + n).toString('utf8'));
  const dec = decoder(head);
  const lut = Float32Array.from({ length: 256 }, (_, q) => (q === 255 ? NaN : dec(q)));
  return { head, q: raw.subarray(4 + n, 4 + n + head.nx * head.ny), nx: head.nx, ny: head.ny, dx: 2000 * (head.k ?? 1), dec, lut };
}
function keep(key, f) {
  frameCache.set(key, f);
  while (frameCache.size > FRAME_CACHE) frameCache.delete(frameCache.keys().next().value);
  return f;
}
/* When a frame's file was written, looked at once every 45 s at most (3 Dec 2026). A forecast for a place asks
   after some forty frames (now, the radar, today so far and yesterday), and each look at the data drive, an
   external one, took 20-700 ms while layers were being made on it: a place nobody had opened in the last
   minutes took 2-7 s to answer, most of it these looks, and the whole site stood still for each. */
const fileDates = new Map();                                 // file -> { at, ms } (ms null: not there)
function dateOf(file) {
  const hit = fileDates.get(file);
  if (hit && Date.now() - hit.at < 45e3) return hit.ms;      // the background looks every 30 s (warmLive)
  let ms = null;
  try { ms = fs.statSync(file).mtimeMs; } catch { /* not there */ }
  noteDate(file, ms);
  return ms;
}
function noteDate(file, ms) {
  fileDates.delete(file);
  fileDates.set(file, { at: Date.now(), ms });
  while (fileDates.size > 600) fileDates.delete(fileDates.keys().next().value);
}
function frameAt(file) {
  const ms = dateOf(file);
  if (ms == null) return null;
  const st = { mtimeMs: ms };
  const key = `${file}|${st.mtimeMs}`;
  const hit = frameCache.get(key);
  if (hit) { frameCache.delete(key); frameCache.set(key, hit); return hit; }
  try { return keep(key, parseFrame(zlib.gunzipSync(fs.readFileSync(file)))); } catch { return null; }
}
/* The same without holding up the site: the frames are on an external drive that can take most of a
   second a file when busy, and a page's radar loop asks for dozens of them at once. */
const gunzip = (buf) => new Promise((ok, no) => zlib.gunzip(buf, (e, r) => (e ? no(e) : ok(r))));
async function frameAtAsync(file) {
  let st;
  try { st = await fs.promises.stat(file); } catch { noteDate(file, null); return null; }
  noteDate(file, st.mtimeMs);                                // the background's look serves the pages' (dateOf)
  const key = `${file}|${st.mtimeMs}`;
  const hit = frameCache.get(key);
  if (hit) { frameCache.delete(key); frameCache.set(key, hit); return hit; }
  try { return keep(key, parseFrame(await gunzip(await fs.promises.readFile(file)))); } catch { return null; }
}
function sample(f, lon, lat) {
  if (!f) return null;
  const [r, c] = cellOf(lon, lat, f.dx);
  return r < 0 || c < 0 || r >= f.ny || c >= f.nx ? null : f.dec(f.q[r * f.nx + c]);
}

/* ── the forecast from the point cubes ─────────────────────────────────────── */
let cubeList = { key: '', list: [] };
function cubes() {
  const tags = builtCubes();
  const key = tags.join(',');
  if (key !== cubeList.key) {
    cubeList = {
      key,
      list: tags.map((tag) => {
        const man = readJson(path.join(POINT_DIR, tag, 'manifest.json'));
        return man && { tag, man, dir: path.join(POINT_DIR, tag), runMs: Date.parse(man.run), dec: Object.fromEntries(Object.entries(man.vars).map(([v, e]) => [v, decoder(e)])) };
      }).filter(Boolean).reverse(),                                     // newest first
    };
  }
  return cubeList.list;
}
/* each listed cell's whole row of one variable */
function readRows(c, v, cells) {
  const n = c.man.steps.length;
  const fd = fs.openSync(path.join(c.dir, `${v}.u8`), 'r');
  try {
    return cells.map((k) => { const b = Buffer.alloc(n, 255); if (k >= 0) fs.readSync(fd, b, 0, n, k * n); return b; });
  } finally { fs.closeSync(fd); }
}
const disc = (R) => {
  const out = [];
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) if (dx * dx + dy * dy <= R * R) out.push([dy, dx]);
  return out;
};
/* the neighbourhoods behind the chances: rain within 10 km, lightning within 16 km of the place */
const NB_RAIN = disc(5), NB_THUNDER = disc(8);
/* Cloud is the sky over the place, not one 2 km cell: cloud at 1-2 km is seen tens of km away,
   and the UKV's single cell flicks between 0 and 100 % from hour to hour (Dunstable, 22 Oct
   2026: 54, 21, 48, 0, 100 % from 14:00). So cloud is the mean within 8 km. */
const NB_SKY = disc(4), SKY_VARS = new Set(['tcc', 'lcc', 'mcc', 'hcc']);

function forecastAt(lat, lon) {
  const list = cubes();
  if (!list.length) return { error: 'warming' };
  const primary = list[0];
  const long = list.find((c) => Math.max(...c.man.steps) >= 120);
  const [row, col] = cellOf(lon, lat, 2000);
  const inCube = (m, r, c) => r >= m.r0 && c >= m.c0 && r < m.r0 + m.nr && c < m.c0 + m.nc;
  if (!inCube(primary.man, row, col)) return { error: 'outside' };
  const tOf = (c, h) => c.runMs + h * 3600e3;
  const pm = primary.man;
  const pStart = tOf(primary, pm.steps[0]), pEnd = tOf(primary, pm.steps[pm.steps.length - 1]);
  /* the freshest run where it reaches, the run before it for today's earlier hours, and the
     newest T+120 run beyond the freshest run's end */
  const prev = list.find((c) => c !== primary && c.runMs < primary.runMs);
  const segs = [];
  if (prev) segs.push([prev, (t) => t < pStart]);
  segs.push([primary, () => true]);
  if (long && long !== primary) segs.push([long, (t) => t > pEnd]);

  const vars = Object.keys(pm.vars);
  const out = { times: [], src: [], span: [], v: Object.fromEntries(vars.map((v) => [v, []])), p_rain: [], p_thunder: [] };
  const runs = [];
  for (const [c, keep] of segs) {
    const m = c.man;
    if (!inCube(m, row, col)) continue;
    const cell = (dy, dx) => (inCube(m, row + dy, col + dx) ? (row + dy - m.r0) * m.nc + (col + dx - m.c0) : -1);
    const centre = cell(0, 0);
    const rows = Object.fromEntries(vars.filter((v) => m.vars[v] && !SKY_VARS.has(v)).map((v) => [v, readRows(c, v, [centre])[0]]));
    const sky = Object.fromEntries(vars.filter((v) => m.vars[v] && SKY_VARS.has(v)).map((v) => [v, readRows(c, v, NB_SKY.map(([a, b]) => cell(a, b)))]));
    const skyMean = (v, i) => {
      let s = 0, n = 0;
      for (const b of sky[v]) { const x = c.dec[v](b[i]); if (x != null) { s += x; n++; } }
      return n ? s / n : null;
    };
    const rainNb = m.vars.precip_step ? readRows(c, 'precip_step', NB_RAIN.map(([a, b]) => cell(a, b))) : [];
    const boltNb = m.vars.lightning ? readRows(c, 'lightning', NB_THUNDER.map(([a, b]) => cell(a, b))) : [];
    const rainSteps = m.vars.precip_step?.steps || [];
    let ri = runs.findIndex((r) => r.tag === c.tag);
    if (ri < 0) { runs.push({ tag: c.tag, run: m.run, built: m.built, top: Math.max(...m.steps) }); ri = runs.length - 1; }
    const chance = (nb, dec, thr, i) => {
      let n = 0, hit = 0;
      for (const b of nb) { const v = dec(b[i]); if (v != null) { n++; if (v >= thr) hit++; } }
      return n ? Math.round((hit / n) * 100) : null;
    };
    m.steps.forEach((h, i) => {
      const t = tOf(c, h);
      if (!keep(t)) return;
      out.times.push(t);
      out.src.push(ri);
      const k = rainSteps.indexOf(h);
      out.span.push(k > 0 ? h - rainSteps[k - 1] : k === 0 ? 0 : null);  // hours the step's rain amount covers
      for (const v of vars) out.v[v].push(rows[v] ? r2(c.dec[v](rows[v][i])) : sky[v] ? r2(skyMean(v, i)) : null);
      out.p_rain.push(rainNb.length ? chance(rainNb, c.dec.precip_step, 0.1, i) : null);
      out.p_thunder.push(boltNb.length ? chance(boltNb, c.dec.lightning, 0.01, i) : null);
    });
  }
  const [x, y] = laea(lon, lat);
  return { ...out, runs, units: Object.fromEntries(vars.map((v) => [v, pm.vars[v].unit])), cell: { row, col, offset_km: Math.round(Math.hypot(x - (EDGE_X + (col + 0.5) * 2000), y - (EDGE_Y - (row + 0.5) * 2000)) / 100) / 10 } };
}

/* ── version 2 cubes (mdata/point.py cube2, 15 Nov 2026): a place in one read a cube ──────────────
   A place's first load used to read ~500 scattered rows of the cubes above (a row a variable, and
   50-200 cells round it for its chances and its sky): 1.6-2.6 s on the external drive. A v2 cube
   keeps each cell's whole forecast as one block, [var][step], with the chances and the sky already
   worked out, so a place is one small read from each cube, and none of it holds up the site.
     ukv        the hours (as above, plus the snow conditions index)
     mix        the days: the MWUK Mix of the UKV and DWD ICON-EU (mdata/mix.py)
     mo_global  the days beyond the Mix: the Met Office Global, from T+90
     consensus  MWUK, laid over the hours and the days alike for all it gives (mwukPlace.js, 26 Dec 2026) */
const POINT2 = path.join(MODELDATA_DIR, 'point2');
const readJsonAsync = async (f) => { try { return JSON.parse(await fs.promises.readFile(f, 'utf8')); } catch { return null; } };
/* the Lambert azimuthal equal-area grid of a cube (the UKV's, or the global models' wide one) */
const projs = new Map();
function projOf(g) {
  const key = `${g.lat0},${g.lon0}`;
  if (!projs.has(key)) {
    const p1 = g.lat0 * D, l0 = g.lon0 * D;
    const b1 = Math.asin(qf(Math.sin(p1)) / QP);
    const dd = (A * Math.cos(p1) / Math.sqrt(1 - E2 * Math.sin(p1) ** 2)) / (RQ * Math.cos(b1));
    projs.set(key, (lon, lat) => {
      const b = Math.asin(qf(Math.sin(lat * D)) / QP);
      const dl = lon * D - l0;
      const bb = RQ * Math.sqrt(2 / (1 + Math.sin(b1) * Math.sin(b) + Math.cos(b1) * Math.cos(b) * Math.cos(dl)));
      return [bb * dd * Math.cos(b) * Math.sin(dl), (bb / dd) * (Math.cos(b1) * Math.sin(b) - Math.sin(b1) * Math.cos(b) * Math.cos(dl))];
    });
  }
  return projs.get(key);
}
/* (row, col) of the grid cell a place is in, and how far the cell's centre is (km) */
function cellIn(g, lon, lat) {
  const [x, y] = projOf(g)(lon, lat);
  const row = Math.round((g.y_top + g.dx / 2 - y) / g.dx - 0.5), col = Math.round((x - (g.x0 - g.dx / 2)) / g.dx - 0.5);
  return { row, col, km: Math.round(Math.hypot(x - (g.x0 + col * g.dx), y - (g.y_top - row * g.dx)) / 100) / 10 };
}
const lutOf = (e) => { const dec = decoder(e); return Float32Array.from({ length: 256 }, (_, q) => (q === 255 ? NaN : dec(q))); };
const lists2 = new Map();                                                    // model -> { at, list }
function cubeOf(model, tag, man, radar = null) {
  const runMs = Date.parse(man.run);
  const steps = man.steps;
  return {
    model, tag, man, runMs, steps, dir: path.join(POINT2, model, tag),
    lut: Object.fromEntries(Object.entries(man.vars).map(([v, e]) => [v, lutOf(e)])),
    idx: Object.fromEntries(man.order.map((v, i) => [v, i])),
    width: man.order.length * steps.length,
    start: runMs + steps[0] * 3600e3, end: runMs + steps[steps.length - 1] * 3600e3, top: Math.max(...steps),
    radar, key: `${model}:${tag}:${man.built}${radar ? `:${radar.at}` : ''}`,
  };
}
/* MWUK's first hours, joined to a newer radar image since the cube was built (mdata/point.py radar_part): a small file beside it,
   [cell][field][step], which radar.json names. Null without one, or when its steps are not the cube's own first ones. */
export async function radarOf(dir, man) {
  const r = await readJsonAsync(path.join(dir, 'radar.json'));
  return r && /^radar-\w+\.u8$/.test(r.file) && r.steps?.length && r.steps.every((h, i) => h === man.steps[i]) ? r : null;
}
/** A place's block of a cube with those hours put in. */
export async function withRadar(c, k, buf) {
  if (!c.radar) return buf;
  const { order, steps, file } = c.radar, w = order.length * steps.length;
  try {
    const fh = await fs.promises.open(path.join(c.dir, file), 'r');
    try {
      const b = Buffer.alloc(w), { bytesRead } = await fh.read(b, 0, w, k * w);
      if (bytesRead === w) order.forEach((v, j) => { if (c.idx[v] != null) b.copy(buf, c.idx[v] * c.steps.length, j * steps.length, (j + 1) * steps.length); });
    } finally {
      await fh.close();
    }
  } catch { /* gone, for a newer one: the cube's own hours until the listing is looked at again */ }
  return buf;
}
/** The v2 cubes of a model, newest run first (the listing is looked at again every 20 s at most). */
const listing2 = new Map();                                                  // model -> the listing under way
function cubes2(model, fresh = false) {
  const hit = lists2.get(model);
  if (hit && !fresh && Date.now() - hit.at < 20e3) return Promise.resolve(hit.list);
  /* an older listing answers at once while the new one is read (3 Dec 2026: a listing reads every cube's
     manifest off the data drive, 1-3 s when it is busy, and each place asked for three of them) */
  let p = listing2.get(model);
  if (!p) {
    p = list2(model).finally(() => listing2.delete(model));
    listing2.set(model, p);
  }
  return hit && !fresh ? Promise.resolve(hit.list) : p;
}
async function list2(model) {
  const hit = lists2.get(model);
  let names = [];
  try { names = (await fs.promises.readdir(path.join(POINT2, model))).filter((t) => RUN_RE.test(t)).sort().reverse(); } catch { /* none yet */ }
  const list = [];
  for (const tag of names) {
    const man = await readJsonAsync(path.join(POINT2, model, tag, 'manifest.json'));
    if (man?.version !== 2 || !man.steps?.length) continue;
    const radar = model === 'consensus' ? await radarOf(path.join(POINT2, model, tag), man) : null;
    const old = hit?.list.find((c) => c.tag === tag && c.man.built === man.built && c.radar?.at === radar?.at);
    list.push(old || cubeOf(model, tag, man, radar));
  }
  lists2.set(model, { at: Date.now(), list });
  return list;
}

/* ── the cubes' copy on a faster drive (3 Dec 2026) ─────────────────────────────────────────────────
   A place's forecast is one small read out of each of up to six cubes, each up to 1.3 GB, wherever the place's
   cell falls in it. On the data drive (an external hard disk, busy with the layers being made) each such read
   took 20-700 ms. With LOCATION_FAST_DIR naming a folder on a faster drive (an SSD), the cubes the page reads
   from are copied there as they are built, one at a time and only while that drive keeps FAST_SPARE free, and
   read from there: under a millisecond a read. The copies of cubes no longer read are deleted. Without the
   setting, or until a copy is whole, the cubes are read where they are. */
const FAST = process.env.LOCATION_FAST_DIR ? path.resolve(process.env.LOCATION_FAST_DIR, 'point2') : null;
const FAST_SPARE = (Number(process.env.LOCATION_FAST_SPARE_GB) || 10) * 1e9;
const fastReady = new Map();                                 // a cube's key -> its copy's path
let fastBusy = false, fastSaid = '';
const fastName = (c) => `${c.model}-${c.tag}-${String(c.man.built).replace(/[^0-9A-Za-z]/g, '')}.u8`;
const sizeOfCube = (c) => c.man.nr * c.man.nc * c.width;
/* the cubes hoursAt and outlookAt read from, the most wanted first */
async function cubesRead() {
  const [u, x, g, w] = await Promise.all([cubes2('ukv'), cubes2('mix'), cubes2('mo_global'), cubes2('consensus')]);
  const out = [];
  const add = (c) => { if (c && !out.includes(c)) out.push(c); };
  add(u[0]); add(w[0]); add(x[0]); add(g[0]);
  add(u.find((c) => c !== u[0] && c.runMs < u[0].runMs)); add(u.find((c) => c.top >= 120));
  add(x.find((c) => c.top >= 100));
  return out;
}
async function syncFast() {
  if (!FAST || fastBusy) return;
  fastBusy = true;
  try {
    await fs.promises.mkdir(FAST, { recursive: true });
    const want = await cubesRead();
    const names = new Map(want.map((c) => [fastName(c), c]));
    for (const n of await fs.promises.readdir(FAST)) {
      const c = names.get(n);
      if (c) {
        const st = await fs.promises.stat(path.join(FAST, n)).catch(() => null);
        if (st?.size === sizeOfCube(c)) fastReady.set(c.key, path.join(FAST, n));
        continue;
      }
      for (const [k, p] of fastReady) if (p === path.join(FAST, n)) fastReady.delete(k);
      await fs.promises.rm(path.join(FAST, n), { force: true }).catch(() => {});     // a cube no longer read, or a copy cut short
    }
    for (const c of want) {
      if (fastReady.has(c.key)) continue;
      const size = sizeOfCube(c);
      const room = await fs.promises.statfs(FAST).then((v) => v.bavail * v.bsize, () => 0);
      if (room < size + FAST_SPARE) {
        const say = `[location] no room on ${FAST} for a copy of the ${c.model} ${c.tag} cube (${(room / 1e9).toFixed(1)} GB free)`;
        if (say !== fastSaid) { fastSaid = say; console.warn(say); }
        continue;
      }
      const to = path.join(FAST, fastName(c)), part = `${to}.part`;
      try {
        await fs.promises.copyFile(path.join(c.dir, 'cube.u8'), part);
        if ((await fs.promises.stat(part)).size !== size) throw new Error('the cube changed while it was copied');
        await fs.promises.rename(part, to);
        fastReady.set(c.key, to);
        console.log(`[location] ${c.model} ${c.tag} cube copied to ${FAST} (${(size / 1e6).toFixed(0)} MB)`);
      } catch (e) {
        await fs.promises.rm(part, { force: true }).catch(() => {});
        console.warn(`[location] ${c.model} ${c.tag} cube not copied: ${e.message}`);
      }
    }
  } catch (e) {
    console.warn(`[location] the cubes' fast copy: ${e.message}`);
  } finally {
    fastBusy = false;
  }
}
if (FAST) {
  setTimeout(syncFast, 20e3).unref?.();
  setInterval(syncFast, 2 * 60e3).unref?.();
}
/* one cell's block of a cube ([var][step] bytes), or null outside it; a cube rebuilt since it was
   listed (its size no longer matches) is listed again */
async function readBlock(c, row, col) {
  const m = c.man;
  if (row < m.r0 || col < m.c0 || row >= m.r0 + m.nr || col >= m.c0 + m.nc) return null;
  const k = (row - m.r0) * m.nc + (col - m.c0);
  const fast = fastReady.get(c.key);                         // its copy on the faster drive, checked whole when made
  if (fast) {
    try {
      const fh = await fs.promises.open(fast, 'r');
      try {
        const buf = Buffer.alloc(c.width);
        const { bytesRead } = await fh.read(buf, 0, c.width, k * c.width);
        if (bytesRead === c.width) return withRadar(c, k, buf);
      } finally {
        await fh.close();
      }
    } catch { /* the copy has gone: read the cube itself */ }
    fastReady.delete(c.key);
  }
  const fh = await fs.promises.open(path.join(c.dir, 'cube.u8'), 'r');
  try {
    const st = await fh.stat();
    if (st.size !== m.nr * m.nc * c.width) { lists2.delete(c.model); return null; }
    const buf = Buffer.alloc(c.width);
    const { bytesRead } = await fh.read(buf, 0, c.width, k * c.width);
    return bytesRead === c.width ? withRadar(c, k, buf) : null;
  } finally {
    await fh.close();
  }
}
/* A forecast from layers of cubes: [{ c, keep(t) }], the first the most wanted. Each step a layer
   keeps becomes one time; `span` is the hours its amounts cover. The chances come out of `v`. */
async function layered(layers, lat, lon) {
  const vars = [...new Set(layers.flatMap(({ c }) => c.man.order))];
  const blocks = await Promise.all(layers.map(({ c }) => { const at = cellIn(c.man.grid, lon, lat); return readBlock(c, at.row, at.col).catch(() => null); }));
  const rows = [], runs = [];
  layers.forEach(({ c, keep }, j) => {
    const b = blocks[j];
    if (!b) return;
    const S = c.steps.length, ri = runs.length;
    runs.push({ model: c.model, tag: c.tag, run: c.man.run, built: c.man.built, top: c.top, ...(c.man.pair ? { pair: c.man.pair } : {}) });
    c.steps.forEach((h, i) => {
      const t = c.runMs + h * 3600e3;
      if (!keep(t)) return;
      const vals = vars.map((v) => {
        const k = c.idx[v];
        if (k == null) return null;
        const x = c.lut[v][b[k * S + i]];
        return Number.isNaN(x) ? null : r2(x);
      });
      rows.push({ t, ri, span: c.man.spans ? c.man.spans[i] : i ? h - c.steps[i - 1] : null, vals });
    });
  });
  rows.sort((a, b) => a.t - b.t);
  const v = Object.fromEntries(vars.map((x, k) => [x, rows.map((r) => r.vals[k])]));
  const { p_rain: pr, p_thunder: pt, ...rest } = v;
  const units = {};
  for (const { c } of layers) for (const [x, e] of Object.entries(c.man.vars)) units[x] ??= e.unit;
  return {
    times: rows.map((r) => r.t), src: rows.map((r) => r.ri), span: rows.map((r) => r.span), v: rest,
    p_rain: pr || rows.map(() => null), p_thunder: pt || rows.map(() => null), runs, units,
  };
}
/** MWUK's own at a place, from the newest of its cubes (as layered gives a forecast), and its chance of rain past that (`later`), or null. */
async function mwukAt(lat, lon) {
  const [c] = await cubes2('consensus');
  const out = c && await layered([{ c, keep: () => true }], lat, lon);
  return out?.times.length ? { ...out, later: await laterOf(c, cellIn(c.man.grid, lon, lat)) } : null;
}
/** The hours (UKV, as forecastAt above, from the v2 cubes; `mw`: MWUK's, laid over them): null when there are none yet. */
async function hoursAt(lat, lon, mw) {
  const list = await cubes2('ukv');
  if (!list.length) return null;
  const primary = list[0];
  const at = cellIn(primary.man.grid, lon, lat);
  const m = primary.man;
  if (at.row < m.r0 || at.col < m.c0 || at.row >= m.r0 + m.nr || at.col >= m.c0 + m.nc) return { error: 'outside' };
  const long = list.find((c) => c.top >= 120);
  const prev = list.find((c) => c !== primary && c.runMs < primary.runMs);
  const layers = [{ c: primary, keep: () => true }];
  if (prev && prev === long) layers.push({ c: prev, keep: (t) => t < primary.start || t > primary.end });   // one run both ways
  else {
    if (prev) layers.push({ c: prev, keep: (t) => t < primary.start });
    if (long && long !== primary) layers.push({ c: long, keep: (t) => t > primary.end });
  }
  const out = await layered(layers, lat, lon);
  if (!out.times.length) return null;
  return { ...snowFits(layMwuk(out, mw)), cell: { row: at.row, col: at.col, offset_km: at.km } };
}
/** The days: the freshest MWUK SHORT, the newest long one round and beyond it (T+111 or more), then the Met Office Global, MWUK's own
    (`mw`) laid over them all, then ECMWF's ensembles to the tenth day and past it (`days`: worldWeather.js, 25 Dec 2026).
    With no Mix yet, the UKV stands in for it (runs[].model says which). */
async function outlookAt(lat, lon, days, mw) {
  let mix = await cubes2('mix');
  if (!mix.length) mix = await cubes2('ukv');
  const mog = await cubes2('mo_global');
  const fresh = mix[0], long = mix.find((c) => c.top >= 100);
  const layers = [];
  if (fresh) layers.push({ c: fresh, keep: () => true });
  if (long && long !== fresh) layers.push({ c: long, keep: (t) => t < fresh.start || t > fresh.end });
  const end = Math.max(fresh?.end ?? 0, long?.end ?? 0);
  if (mog[0]) layers.push({ c: mog[0], keep: (t) => t > end });
  if (!layers.length) return null;
  const out = await layered(layers, lat, lon);
  if (!out.times.length) return null;
  return mixChances(laterMwuk(carryOn(snowFits(layMwuk(out, mw)), days), mw), days?.chances, lon);
}
/* Each cell's hours and days, kept until a cube is rebuilt: a place opened again (or a neighbour in
   the same 2 km cell) is answered without touching the drive. */
const pointCache = new Map();
async function pointAt(lat, lon) {
  const [u, x, g, w, l] = await Promise.all([cubes2('ukv'), cubes2('mix'), cubes2('mo_global'), cubes2('consensus'), cubes3('late')]);
  if (!u.length) return null;
  const at = cellIn(u[0].man.grid, lon, lat);
  const key = `${at.row},${at.col}|${[...u, ...x, ...g, ...w.slice(0, 1), ...l.slice(0, 1)].map((c) => c.key).join(',')}`;
  let hit = pointCache.get(key);
  if (!hit) {
    hit = (async () => {
      const days = await groundAt(lat, lon).catch(() => null).then((m) => lateAt(lat, lon, m, { warm: true })).catch(() => null);
      const mw = await mwukAt(lat, lon).catch(() => null);
      const [hours, ol] = await Promise.all([hoursAt(lat, lon, mw), outlookAt(lat, lon, days, mw).catch(() => null)]);
      return { fc: hours && !hours.error ? mixChances(hours, days?.chances, lon) : hours, ol };
    })();
    pointCache.set(key, hit);
    hit.catch(() => pointCache.delete(key));
    while (pointCache.size > 400) pointCache.delete(pointCache.keys().next().value);
  }
  const { fc, ol } = await hit;
  if (!fc) return null;
  /* each answer gets its own copy: anchoring to now changes the numbers */
  const out = { fc: structuredClone(fc), ol: ol ? structuredClone(ol) : null };
  if (!out.fc.error) out.fc.cell = { ...out.fc.cell, offset_km: at.km };
  return out;
}

/* ── the next hour and a half, minute by minute: the radar carried forward ──────
   The Met Office composite comes every 15 minutes and reaches AWS 10 minutes after its time, so
   the newest scan is 10 to 25 minutes old: read as "now" it lags a downpour by that much (21 Oct
   2026: a road flooding while the page still said "Rain"). Instead the rain is followed. The last
   three scans round the place are matched (at 4 km over 240 km, then at 2 km) to find how far the
   rain moved in each 15 minutes, and the newest scan is carried on by that motion: the rain at
   the place at any minute is what the scan holds upwind of it, by the motion times the time
   since the scan. A position is less certain the further it is carried, so the read is a
   Gaussian round that point that widens with the lead, giving the expected rate (mm/h) and the
   chance of rain (the weighted share of the read that is raining). */
const NC_MINUTES = 90, NC_MAX_LEAD = 120, NC_MAX_AGE = 45;                    // minutes
const NC_WET = Math.round((Math.sqrt(0.1) / Math.sqrt(128)) * 254);          // 0.1 mm/h in the radar's square-root steps
const radarFile = (t) => path.join(LIVE, 'radar', `${stampOf(t)}.bin`);

/* the square round (row, col), `half` 1 km cells each way, as k x k blocks: each block's mean in
   the radar's own square-root steps (so one downpour does not drown the pattern), NaN off the radar */
function blocks(f, row, col, half, k) {
  const n = Math.floor((2 * half + 1) / k);
  const r0 = row - Math.floor((n * k) / 2), c0 = col - Math.floor((n * k) / 2);
  const g = new Float32Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let s = 0, m = 0;
      for (let a = 0; a < k; a++) {
        const r = r0 + i * k + a;
        if (r < 0 || r >= f.ny) continue;
        const o = r * f.nx;
        for (let b = 0; b < k; b++) {
          const c = c0 + j * k + b;
          if (c < 0 || c >= f.nx) continue;
          const q = f.q[o + c];
          if (q !== 255) { s += q; m++; }
        }
      }
      g[i * n + j] = m ? s / m : NaN;
    }
  }
  return { g, n };
}
/* how well the newer grid matches the older one moved by (dy, dx) blocks: the correlation */
function corr(A, B, n, dy, dx) {
  let N = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  for (let i = Math.max(0, dy); i < Math.min(n, n + dy); i++) {
    for (let j = Math.max(0, dx); j < Math.min(n, n + dx); j++) {
      const a = A[i * n + j], b = B[(i - dy) * n + (j - dx)];
      if (Number.isNaN(a) || Number.isNaN(b)) continue;
      N++; sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b;
    }
  }
  if (N < n * n * 0.25) return -1;
  const va = saa - (sa * sa) / N, vb = sbb - (sb * sb) / N;
  return va > 0 && vb > 0 ? (sab - (sa * sb) / N) / Math.sqrt(va * vb) : -1;
}
/* the best shift within `reach` of (cy, cx), to a fraction of a block (a parabola through the peak) */
function bestShift(A, B, n, reach, cy = 0, cx = 0) {
  const w = 2 * reach + 1, R = new Float32Array(w * w);
  let bi = 0;
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) { R[y * w + x] = corr(A, B, n, cy - reach + y, cx - reach + x); if (R[y * w + x] > R[bi]) bi = y * w + x; }
  const by = Math.floor(bi / w), bx = bi % w, c = R[bi];
  const vertex = (m, p) => { const d = m - 2 * c + p; return m > -1 && p > -1 && d < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (m - p)) / d)) : 0; };
  const fy = by > 0 && by < w - 1 ? vertex(R[(by - 1) * w + bx], R[(by + 1) * w + bx]) : 0;
  const fx = bx > 0 && bx < w - 1 ? vertex(R[by * w + bx - 1], R[by * w + bx + 1]) : 0;
  return { r: c, dy: cy - reach + by + fy, dx: cx - reach + bx + fx };
}
/* how the rain moved between two scans round a cell, in 1 km cells a minute (rows run south) */
function motionBetween(fNew, fOld, row, col, minutes) {
  const A4 = blocks(fNew, row, col, 120, 4), B4 = blocks(fOld, row, col, 120, 4);
  let wet = 0;
  for (const v of A4.g) if (v >= NC_WET) wet++;
  if (wet < A4.n * A4.n * 0.004) return null;                                // too little rain round here to follow
  const coarse = bestShift(A4.g, B4.g, A4.n, Math.ceil((9 * minutes) / 15));   // up to 36 km in 15 minutes
  if (coarse.r < 0.3) return null;
  const A2 = blocks(fNew, row, col, 80, 2), B2 = blocks(fOld, row, col, 80, 2);
  const fine = bestShift(A2.g, B2.g, A2.n, 2, Math.round(coarse.dy * 2), Math.round(coarse.dx * 2));
  const m = fine.r >= coarse.r - 0.05 ? { r: fine.r, dy: fine.dy * 2, dx: fine.dx * 2 } : { r: coarse.r, dy: coarse.dy * 4, dx: coarse.dx * 4 };
  return { r: m.r, vr: m.dy / minutes, vc: m.dx / minutes };
}
const motionCache = new Map();
/* the motion round a cell from the newest scans: both pairs, the newer counting double */
function motionAt(times, row, col) {
  const key = `${times.at(-1)}|${Math.round(row / 40)}|${Math.round(col / 40)}`;
  if (motionCache.has(key)) return motionCache.get(key);
  const fs3 = times.slice(-3).reverse().map((t) => ({ t: Date.parse(t), f: frameAt(radarFile(t)) }));
  const pairs = [];
  for (let k = 0; k + 1 < fs3.length; k++) {
    const [a, b] = [fs3[k], fs3[k + 1]];
    const min = (a.t - b.t) / 60e3;
    if (!a.f || !b.f || min <= 0 || min > 30) continue;
    const m = motionBetween(a.f, b.f, row, col, min);
    if (m) pairs.push({ ...m, w: m.r * (k ? 1 : 2) });
  }
  const W = pairs.reduce((s, p) => s + p.w, 0);
  const mv = W ? { vr: pairs.reduce((s, p) => s + p.vr * p.w, 0) / W, vc: pairs.reduce((s, p) => s + p.vc * p.w, 0) / W, r: Math.max(...pairs.map((p) => p.r)) } : null;
  motionCache.set(key, mv);
  while (motionCache.size > 400) motionCache.delete(motionCache.keys().next().value);
  return mv;
}
/* the live products' indexes (radar, now_ptype), re-read in the background (warmLive) rather than on
   every page: the drive can take most of a second for a file when it is busy */
const liveIdx = new Map();
function liveIndex(name) {
  const hit = liveIdx.get(name);
  if (hit && Date.now() - hit.at < 90e3) return hit.v;
  const v = readJson(path.join(LIVE, name, 'index.json'));
  liveIdx.set(name, { at: Date.now(), v });
  return v;
}
/* the newest analysed precipitation type at or before a radar scan, within half an hour of it */
function typedNear(scanMs) {
  const times = liveIndex('now_ptype')?.times || [];
  for (let i = times.length - 1; i >= 0; i--) {
    const t = Date.parse(times[i]);
    if (t > scanMs + 60e3) continue;
    if (scanMs - t > 30 * 60e3) break;
    const f = frameAt(path.join(LIVE, 'now_ptype', `${stampOf(times[i])}.bin`));
    return f ? { ...f, valid: times[i] } : null;
  }
  return null;
}
/* The chance that it is raining at a minute (28 Dec 2026): how much of the ground has 0.1 mm/h or more about where its rain comes from in
   the scan, as far about it as the radar carried on is wrong by then: 0.25 km for every minute since the scan (a Gaussian's sd). Until
   then it was looked at as closely as the rate, 3 km an hour on, and was far too sure. On 70 days of 2026, 14 km apart:
                               15 min   30    45    60    75    90 after the scan
     skill (Brier), before       .691  .556  .467  .391  .346  .297
     now                         .738  .630  .562  .508  .473  .438
   and an hour on, where it says 65 % it is raining 62 times in 100 (41 before), where it says 97 % 93 times (79 where it said 99). */
const NC_SPREAD = 0.25, NC_SPREAD_MAX = 30;                                      // km a minute, km
export function minuteChance(f, row, col, lead) {
  const km = f.dx / 1000, sig = Math.max(1, Math.min(NC_SPREAD_MAX, NC_SPREAD * lead)) / km;
  const by = Math.max(1, Math.floor(sig / 3)), n = Math.ceil((2.5 * sig) / by);     // a look at every third of the width is enough
  let all = 0, wet = 0;
  for (let i = -n; i <= n; i++) {
    const r = Math.round(row + i * by);
    if (r < 0 || r >= f.ny) continue;
    for (let j = -n; j <= n; j++) {
      const c = Math.round(col + j * by);
      if (c < 0 || c >= f.nx) continue;
      const v = f.lut[f.q[r * f.nx + c]];
      if (Number.isNaN(v)) continue;
      const w = Math.exp(-((r - row) ** 2 + (c - col) ** 2) / (2 * sig * sig));
      all += w;
      if (v >= 0.1) wet += w;
    }
  }
  return all ? Math.round((100 * wet) / all) : null;
}
function nowcastAt(lat, lon) {
  const times = liveIndex('radar')?.times || [];
  const t0 = times.at(-1);
  if (!t0 || Date.now() - Date.parse(t0) > NC_MAX_AGE * 60e3) return null;
  const f = frameAt(radarFile(t0));
  if (!f) return null;
  const [row, col] = cellOf(lon, lat, f.dx);
  if (row < 0 || col < 0 || row >= f.ny || col >= f.nx || f.q[row * f.nx + col] === 255) return null;
  const mv = motionAt(times, row, col);
  const vr = mv?.vr ?? 0, vc = mv?.vc ?? 0;
  const start = Math.floor(Date.now() / 60e3) * 60e3, scan = Date.parse(t0);
  const rate = [], chance = [], kind = [];
  /* what is falling, carried with the rain: the current-conditions analysis' type (mdata/now.py
     now_ptype, 2 km: 0 rain, 1 sleet, 2 snow, 3 ice) where the rain over the place will have come from */
  const typed = typedNear(scan);
  const kindAt = (sr, sc) => {
    if (!typed) return null;
    const r2k = Math.floor(((sr + 0.5) * f.dx) / typed.dx), c2k = Math.floor(((sc + 0.5) * f.dx) / typed.dx);
    const n = [0, 0, 0, 0];
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const r = r2k + dr, c = c2k + dc;
        if (r < 0 || c < 0 || r >= typed.ny || c >= typed.nx) continue;
        const q = typed.q[r * typed.nx + c];
        if (q >= 1 && q <= 252) n[Math.floor((q - 1) / 63)] += dr || dc ? 1 : 3;     // the cell itself counts most
      }
    }
    const best = n.indexOf(Math.max(...n));
    return n[best] > 0 ? best : null;
  };
  for (let m = 0; m <= NC_MINUTES; m++) {
    const lead = (start + m * 60e3 - scan) / 60e3;
    if (lead > NC_MAX_LEAD) break;
    /* where the rain over the place at this minute is in the scan, and how hard it falls: what is there, a
       Gaussian of 0.7 km at the scan, about 3 km an hour on (wider when the motion is unknown) */
    const sr = row - vr * lead, sc = col - vc * lead;
    const sig = 0.7 + (mv ? 0.035 : 0.06) * lead, reach = Math.ceil(sig * 2);
    let sw = 0, sv = 0;
    for (let r = Math.floor(sr) - reach; r <= Math.ceil(sr) + reach; r++) {
      if (r < 0 || r >= f.ny) continue;
      for (let c = Math.floor(sc) - reach; c <= Math.ceil(sc) + reach; c++) {
        if (c < 0 || c >= f.nx) continue;
        const v = f.lut[f.q[r * f.nx + c]];
        if (Number.isNaN(v)) continue;
        const d2 = (r - sr) ** 2 + (c - sc) ** 2;
        if (d2 > 4 * sig * sig) continue;
        const w = Math.exp(-d2 / (2 * sig * sig));
        sw += w; sv += w * v;
      }
    }
    rate.push(sw ? r2(sv / sw) : null);
    chance.push(sw ? minuteChance(f, sr, sc, lead) : null);
    kind.push(sw && sv / sw >= 0.05 ? kindAt(sr, sc) : null);
  }
  /* the motion for the page's words: speed and the compass direction it is heading */
  const kmh = mv ? Math.hypot(vr, vc) * 60 * (f.dx / 1000) : null;
  return {
    scan: t0, start: new Date(start).toISOString(), step: 1, rate, chance, kind, typed: typed?.valid ?? null,
    motion: mv ? { kmh: Math.round(kmh), towards: Math.round(((Math.atan2(vc, -vr) * 180) / Math.PI + 360) % 360) } : null,
  };
}

const tryNowcast = (lat, lon) => { try { return nowcastAt(lat, lon); } catch { return null; } };   // never costs the page its forecast
/* the same nowcast for the rain notifications (server/notify) */
export const nowcastFor = tryNowcast;

/* ── now and today so far ──────────────────────────────────────────────────── */
const NOW_VARS = ['t2', 'td2', 'rh2', 'wind10', 'wdir10', 'gust10', 'mslp', 'feels', 'windchill', 'tcc', 'vis'];
const stampOf = (iso) => iso.replace(/[-:]/g, '').slice(0, 13);              // 2026-10-20T17:15 -> 20261020T1715
let liveCat = { at: 0, v: null };
const liveCatalog = () => {
  if (Date.now() - liveCat.at > 90e3) liveCat = { at: Date.now(), v: readJson(path.join(LIVE, 'catalog.json')) };
  return liveCat.v;
};
/* Kept warm in the background, so a page never waits on the drive for them: the newest analysis,
   radar scans and type, and today's observed frames, re-read every 30 s (cached while unchanged). */
async function warmLive() {
  try {
    const cat = await readJsonAsync(path.join(LIVE, 'catalog.json'));
    if (cat) liveCat = { at: Date.now(), v: cat };
    for (const name of ['radar', 'now_ptype', 'radar_mid']) {
      const v = await readJsonAsync(path.join(LIVE, name, 'index.json'));
      if (v) liveIdx.set(name, { at: Date.now(), v });
    }
    for (const v of NOW_VARS) {
      const t = cat?.products?.[`now_${v}`]?.times?.at(-1);
      if (t) await frameAtAsync(path.join(LIVE, `now_${v}`, `${stampOf(t)}.bin`));
    }
    for (const t of (liveIdx.get('radar')?.v?.times || []).slice(-3)) await frameAtAsync(radarFile(t));
    const pt = liveIdx.get('now_ptype')?.v?.times?.at(-1);
    if (pt) await frameAtAsync(path.join(LIVE, 'now_ptype', `${stampOf(pt)}.bin`));
    const day = londonDay();
    for (const f of OBS_FIELDS) await frameAtAsync(path.join(OBS, day, `${f}.bin`));
    /* yesterday's too (the page's "against yesterday"): they never change, so once in memory they are only
       looked at again, and no place's forecast waits on the drive for them */
    const yday = londonDay(new Date(Date.now() - 864e5));
    for (const f of OBS_FIELDS) await frameAtAsync(path.join(OBS, yday, `${f}.bin`));
    await Promise.all(['ukv', 'mix', 'mo_global'].map((m) => cubes2(m, true)));
    await frostPoint(52.5, -1.5).catch(() => null);             // a new TCM FROST run's point cube, inflated before anyone asks
  } catch { /* the next round */ }
}
/** The radar's type at a minute (the nowcast's `kind`: 0 rain, 1 the sleet band, 2 snow, 3 ice) as the share of it that is snow, as the
    place's page has it (ukvLocation.js SNOW_IN); null where it has none. */
export const typeShare = (type) => (type == null ? null : type === 2 ? 1 : type === 1 ? 0.45 : 0);
function nowAt(lat, lon, nc = tryNowcast(lat, lon)) {
  const cat = liveCatalog();
  const out = {};
  let valid = null;
  for (const v of NOW_VARS) {
    const t = cat?.products?.[`now_${v}`]?.times?.at(-1);
    if (!t) continue;
    const val = sample(frameAt(path.join(LIVE, `now_${v}`, `${stampOf(t)}.bin`)), lon, lat);
    if (val == null) continue;
    out[v] = r2(val);
    valid = valid && valid > t ? valid : t;
  }
  /* Only what is current counts as "now". After the PC had slept, the page showed last night's
     analysis as this morning's weather ("cloudy" in heavy rain): an analysis over 90 minutes old is
     dropped, so the page uses the forecast hour, and so is a radar scan over 45 minutes old. */
  const age = (t) => Date.now() - Date.parse(t);
  if (valid && age(valid) > 90 * 60e3) { for (const k of Object.keys(out)) delete out[k]; valid = null; }
  /* is it raining there now: the radar carried forward to this minute (above), or failing that
     the newest scan at the place */
  if (nc?.rate[0] != null) {
    out.radar = nc.rate[0]; out.radar_valid = nc.start; out.radar_scan = nc.scan;
    out.type = nc.kind?.[0] ?? null;
    out.snow = typeShare(out.type);                                      // how much of it is snow, where the radar's type is known
  } else {
    const rt = liveIndex('radar')?.times?.at(-1);
    if (rt && age(rt) <= NC_MAX_AGE * 60e3) {
      const rain = sample(frameAt(radarFile(rt)), lon, lat);
      if (rain != null) { out.radar = r2(rain); out.radar_valid = rt; out.radar_scan = rt; }
    }
  }
  if (valid) return { valid, ...out };
  return out.radar != null ? out : null;
}
/* What the forecast has for this moment, in nowAt's words, as the place's own page takes it (ukvLocation.js shaped): its hour nearest now, and what
   falls, with its thunder, in the hour we are in: whether that is a wet one by the page's own rule (wetOnMap, wetByChance). For places abroad, and
   here while there is no analysis: on 26 Dec 2026 the Met Office's radar stopped, and with it every town's "Right now". */
export function hourNow(fc, nowMs = Date.now()) {
  const i = fc?.times ? fc.times.findIndex((t) => t >= nowMs - 30 * 60e3) : -1;
  if (i < 0) return null;
  const in_ = fc.times.findIndex((t, k) => t > nowMs && t - (fc.span?.[k] || 1) * 36e5 <= nowMs), j = in_ < 0 ? i : in_;
  const at = (k) => fc.v[k]?.[i] ?? null, falls = (k) => fc.v[k]?.[j] ?? null;
  const h = { span: fc.span?.[j] ?? 0, precip: falls('precip_step'), precipRate: falls('precip_rate'), snow: falls('snow_step'), snowRate: falls('snow_rate'), amount: falls('precip_sum'),
    amountSnow: falls('snow_sum'), pRain: fc.p_rain?.[j] ?? null, t2: falls('t2'), mwuk: mwukHas(fc, fc.times[j]) };
  return {
    valid: new Date(fc.times[i]).toISOString(), forecast: true, t2: at('t2'), td2: at('td2'), rh2: at('rh2'), wind10: at('wind10'), wdir10: at('wdir10'), gust10: at('gust10'),
    mslp: at('mslp'), tcc: at('tcc'), lcc: at('lcc'), mcc: at('mcc'), hcc: at('hcc'), vis: at('vis'), fog: at('fog'),
    radar: wetOnMap(h) || wetByChance(h) ? r2(Math.max(rateSaid(h), 0.1)) : 0, snow: r2(snowShareOf(h)),
    thunder: fc.p_thunder?.[j] ?? null, lightning: falls('lightning'), cape: falls('cape_mu'), hail: falls('hail_rate'),
  };
}
/** What is observed now (nowAt) with the forecast's hour (hourNow) for what is not. */
const UNSEEN = ['thunder', 'lightning', 'cape', 'hail'];
export const withHour = (n, h) => (!h ? n : { ...(n?.t2 == null ? h : Object.fromEntries(UNSEEN.filter((k) => h[k] != null).map((k) => [k, h[k]]))), ...n, radar: n?.radar ?? h.radar, snow: typeShare(n?.type) ?? n?.snow ?? h.snow });
/* Fog now (27 Dec 2026). The analysis has it round about an airport that reports it, and also where MWUK has it and nobody looks: that was
   there in 36 cases of 100 (tools/modeldata/mdata/now.py analyse_vis). So with the visibility under 1 km goes the chance of fog: 100 where an
   airport within 20 km reports it, on ground no more than 120 m above the place's or 250 m below it (the same cloud, as the reports are
   spread there), else what MWUK gives the hour, and the page says "Fog" or "Fog patches" by it. */
export async function fogSeen(lat, lon) {
  const t = liveCatalog()?.products?.now_vis?.times?.at(-1), list = t && frameAt(path.join(LIVE, 'now_vis', `${stampOf(t)}.bin`))?.head.fog;
  if (!Array.isArray(list)) return true;                    // an analysis from before they were noted: as it was
  const near = list.filter(([la, lo]) => haversineKm(lat, lon, la, lo) <= 20), z = near.length ? await groundAt(lat, lon).catch(() => null) : null;
  return near.some(([, , up]) => z == null || up == null || (z - up <= 250 && up - z <= 120));
}
const fogNow = async (now, fc, lat, lon) => (now?.vis < 1 ? { ...now, fog: (await fogSeen(lat, lon)) ? 100 : hourNow(fc)?.fog ?? null } : now);
/* ── the forecast held to what is observed now ─────────────────────────────────
   A model run starts the hours ahead with its own error at the start of them. At 18:00 on 22 Oct
   2026 the UKV had Dunstable cloudless an hour before its front's cloud arrived, while that cloud
   was already overhead. So the analysis' difference from the forecast at the analysis time is
   carried into the hours after it, fading with the lead: cloud (a timing error) within about two
   hours, wind three, temperature five, dew point six, pressure twelve. [e-folding hours, the
   largest difference believed]. The past hours are left as forecast.

   Visibility is held the same way, as a ratio (4 Dec 2026): fog the airports report now, which the
   run did not have, is still there in the next hour or two, fading back to the forecast within about
   three (VIS_EFOLD_H). MWUK's chance of fog goes with it (27 Dec 2026, mwukPlace.js fogHeld). */
const VIS_EFOLD_H = 3, VIS_MOST = Math.log(200);
const ANCHOR = { tcc: [2, 100], wind10: [3, 15], gust10: [3, 20], t2: [5, 5], td2: [6, 5], mslp: [12, 6] };
const rhOf = (t, td) => Math.min(100, 100 * Math.exp((17.625 * td) / (243.04 + td) - (17.625 * t) / (243.04 + t)));
function anchorToNow(fc, now) {
  const t0 = now?.valid ? Date.parse(now.valid) : NaN;
  const T = fc.times;
  const k = T.findIndex((t) => t >= t0);
  if (!Number.isFinite(t0) || k < 0 || (k === 0 && T[0] !== t0)) return null;
  const at0 = (arr) => {
    if (T[k] === t0) return arr[k];
    const a = arr[k - 1], b = arr[k];
    return a == null || b == null ? null : a + (b - a) * ((t0 - T[k - 1]) / (T[k] - T[k - 1]));
  };
  const deltas = {};
  const before = { tcc: fc.v.tcc?.slice() };
  for (const [v, [tau, lim]] of Object.entries(ANCHOR)) {
    const arr = fc.v[v], ob = now[v];
    if (!arr || ob == null) continue;
    const f0 = at0(arr);
    if (f0 == null) continue;
    const d = Math.max(-lim, Math.min(lim, ob - f0));
    deltas[v] = r2(d);
    for (let i = k; i < T.length; i++) {
      if (T[i] > t0 && arr[i] != null) arr[i] = r2(arr[i] + d * Math.exp(-(T[i] - t0) / (tau * 3600e3)));
    }
  }
  if (fc.v.vis && now.vis != null) {
    const f0 = at0(fc.v.vis);
    if (f0 != null) {
      /* a report says no more than "10 km or more", so only the part under 10 km is compared */
      const d = Math.max(-VIS_MOST, Math.min(VIS_MOST, Math.log(Math.max(0.03, Math.min(now.vis, 10)) / Math.max(0.03, Math.min(f0, 10)))));
      deltas.vis_ratio = r2(Math.exp(d));
      for (let i = k; i < T.length; i++) {
        if (!(T[i] > t0) || fc.v.vis[i] == null) continue;
        const was = fc.v.vis[i];
        fc.v.vis[i] = r2(Math.max(0.03, was * Math.exp(d * Math.exp(-(T[i] - t0) / (VIS_EFOLD_H * 3600e3)))));
        if (fc.mwuk?.fog && T[i] <= fc.mwuk.to && fc.v.fog?.[i] != null) fc.v.fog[i] = fogHeld(fc.v.fog[i], was, fc.v.vis[i], (T[i] - t0) / 3600e3);
      }
    }
  }
  /* keep the hours consistent: cloud 0-100 with its layers following it (cloud added has no known
     height, so it counts as middle cloud; cloud taken away comes off every layer alike), winds
     and gusts, dew point under the temperature, and the humidity from the two */
  const V = fc.v;
  for (let i = k; i < T.length; i++) {
    if (T[i] <= t0) continue;
    if (V.tcc?.[i] != null) {
      const was = before.tcc[i], c = Math.max(0, Math.min(100, V.tcc[i]));
      V.tcc[i] = r2(c);
      if (was != null && c > was && V.mcc) V.mcc[i] = r2(Math.min(100, (V.mcc[i] ?? 0) + (c - was)));
      else if (was > 0 && c < was) for (const L of ['lcc', 'mcc', 'hcc']) if (V[L]?.[i] != null) V[L][i] = r2(V[L][i] * (c / was));
    }
    if (V.wind10?.[i] != null) V.wind10[i] = Math.max(0, V.wind10[i]);
    if (V.gust10?.[i] != null) V.gust10[i] = Math.max(V.gust10[i], V.wind10?.[i] ?? 0);
    if (V.td2?.[i] != null && V.t2?.[i] != null) {
      V.td2[i] = Math.min(V.td2[i], V.t2[i]);
      if (V.rh2) V.rh2[i] = r2(rhOf(V.t2[i], V.td2[i]));
    }
  }
  return { valid: now.valid, deltas, efold_h: Object.fromEntries(Object.entries(ANCHOR).map(([v, [tau]]) => [v, tau])) };
}

const OBS_FIELDS = ['t2_max', 't2_min', 'precip_total', 'gust10_max', 'wind10_max', 'rain_rate_max', 'feels_min', 'feels_max', 'rh2_min', 'td2_max'];
const londonDay = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
/* a day's observed extremes at the place (today's so far, by default; yesterday's whole day for
   "warmer than yesterday", Phase E) */
/* a day's summary, kept: a minute for today (it grows every 15 minutes), half an hour for a day gone by */
const obsSums = new Map();                                   // day -> { at, sum }
function obsSummary(day) {
  const hit = obsSums.get(day);
  if (hit && Date.now() - hit.at < (day === londonDay() ? 60e3 : 30 * 60e3)) return hit.sum;
  const sum = readJson(path.join(OBS, day, 'summary.json'));
  obsSums.set(day, { at: Date.now(), sum });
  while (obsSums.size > 40) obsSums.delete(obsSums.keys().next().value);
  return sum;
}
/* ── the observed hours (9 Dec 2026): yesterday's and today's, each whole hour of the live analysis ──
   tools/modeldata/mdata/obshours.py keeps them a day to a file, a place's day in one short read
   (observed/<day>/hours.bin, laid out [row][col][field][slot]). The page draws them dashed before now. */
const hoursMeta = new Map();                                 // day -> { at, v }
function hoursOf(day) {
  const hit = hoursMeta.get(day);
  if (hit && Date.now() - hit.at < 60e3) return hit.v;
  let v = null;
  try { v = JSON.parse(fs.readFileSync(path.join(OBS, day, 'hours.json'), 'utf8')); } catch { /* none yet */ }
  hoursMeta.set(day, { at: Date.now(), v });
  while (hoursMeta.size > 8) hoursMeta.delete(hoursMeta.keys().next().value);
  return v;
}
function pastHoursAt(lat, lon) {
  const out = [];
  const now = Date.now();
  for (const day of [londonDay(new Date(now - 864e5)), londonDay()]) {
    const m = hoursOf(day);
    if (!m?.have?.length) continue;
    const [r, c] = cellOf(lon, lat, 2000);
    if (r < 0 || c < 0 || r >= m.ny || c >= m.nx) continue;
    const F = m.fields.length, S = m.slots;
    const buf = Buffer.alloc(F * S);
    let fd;
    try {
      fd = fs.openSync(path.join(OBS, day, 'hours.bin'), 'r');
      fs.readSync(fd, buf, 0, F * S, (r * m.nx + c) * F * S);
    } catch { continue; } finally { if (fd != null) try { fs.closeSync(fd); } catch { /* closed */ } }
    const dec = m.fields.map(([, lo, hi, scale]) => decoder({ lo, hi, scale }));
    const t0 = Date.parse(m.start);
    for (const slot of m.have) {
      const t = t0 + slot * 36e5;
      if (t > now) continue;
      const h = { t };
      m.fields.forEach(([name], k) => { h[name] = r2(dec[k](buf[k * S + slot])); });
      if (m.without_radar?.includes(slot)) h.est = true;                       // its rain is the forecast's: the radar was down
      if (h.t2 != null) out.push(h);
    }
  }
  return out.sort((a, b) => a.t - b.t);
}
function observedAt(lat, lon, day = londonDay()) {
  const sum = obsSummary(day);
  if (!sum) return null;
  const out = { day, updated: sum.updated, analyses: sum.analyses, expected: sum.expected };
  for (const f of OBS_FIELDS) out[f] = r2(sample(frameAt(path.join(OBS, day, `${f}.bin`)), lon, lat));
  return out;
}

/* ── the two weeks ahead (Phase G): the US GEFS ensemble average's temperature, days 5 to 16 ───────
   The Model Data page keeps the GEFS mean's 2 m temperature to T+384 on the wide grid
   (frames_eu/gefs_mean/<run>/t2). Reading sixty of its frames for each place would take seconds on a
   busy drive, so once a run reaches T+360 its daily means are worked out in the background for a
   0.25-degree grid over the UK and Ireland, one frame at a time and outside the frame cache (the live
   frames stay cached); a place then reads its nearest point. */
const GEFS_MEAN = path.join(MODELDATA_DIR, 'frames_eu', 'gefs_mean');
const TREND_BOX = { lat0: 49.5, lat1: 61.25, lon0: -11.25, lon1: 2.5, step: 0.25 };
const trend = { run: null, data: null, building: false };
async function buildTrend() {
  if (trend.building) return;
  let runs;
  try { runs = (await fs.promises.readdir(GEFS_MEAN)).filter((r) => /^\d{8}T\d{4}Z$/.test(r)).sort().reverse(); } catch { return; }
  for (const run of runs) {
    if (run === trend.run) return;                                   // the newest that reaches is built
    const dir = path.join(GEFS_MEAN, run, 't2');
    let files;
    try { files = await fs.promises.readdir(dir); } catch { continue; }
    const steps = files.filter((f) => /^\d+\.bin$/.test(f)).map((f) => Number(f.slice(0, -4))).sort((a, b) => a - b);
    if (!steps.length || steps[steps.length - 1] < 360) continue;     // not to day 15 yet: try the run before
    trend.building = true;
    try {
      const EU = projection('eu');
      const t0 = Date.parse(`${run.slice(0, 4)}-${run.slice(4, 6)}-${run.slice(6, 8)}T${run.slice(9, 11)}:${run.slice(11, 13)}:00Z`);
      const B = TREND_BOX;
      const nLat = Math.round((B.lat1 - B.lat0) / B.step) + 1, nLon = Math.round((B.lon1 - B.lon0) / B.step) + 1;
      const idx = new Int32Array(nLat * nLon);
      for (let i = 0; i < nLat; i++) {
        for (let j = 0; j < nLon; j++) {
          const [gx, gy] = EU.toGrid(B.lon0 + j * B.step, B.lat0 + i * B.step);
          idx[i * nLon + j] = Math.floor(gy) * EU.grid.nx + Math.floor(gx);
        }
      }
      const days = new Map();
      for (const h of steps) {
        if (h < 96) continue;
        let f;
        try { f = parseFrame(await gunzip(await fs.promises.readFile(path.join(dir, `${h}.bin`)))); } catch { continue; }
        if (f.nx !== EU.grid.nx) continue;
        const day = londonDay(new Date(t0 + h * 36e5));
        let a = days.get(day);
        if (!a) days.set(day, (a = { s: new Float32Array(idx.length), n: new Uint8Array(idx.length) }));
        for (let k = 0; k < idx.length; k++) {
          const v = f.lut[f.q[idx[k]]];
          if (Number.isFinite(v)) { a.s[k] += v; a.n[k] += 1; }
        }
        await new Promise((r) => setImmediate(r));                   // the server's other work goes between frames
      }
      trend.data = {
        run: new Date(t0).toISOString(), box: { ...B, nLat, nLon },
        days: [...days.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))
          .map(([day, a]) => ({ day, t: Array.from(a.s, (s, k) => (a.n[k] >= 3 ? Math.round((s / a.n[k]) * 10) / 10 : null)) })),
      };
      trend.run = run;
    } finally { trend.building = false; }
    return;
  }
}
/** The GEFS ensemble average's daily mean temperature at a place: { model, members, run, days: [{ day, t }] }. */
function trendAt(lat, lon) {
  const d = trend.data;
  if (!d) return null;
  const B = d.box;
  const i = Math.round((lat - B.lat0) / B.step), j = Math.round((lon - B.lon0) / B.step);
  if (i < 0 || j < 0 || i >= B.nLat || j >= B.nLon) return null;
  const k = i * B.nLon + j;
  return { model: 'GEFS', members: 31, run: d.run, days: d.days.map((x) => ({ day: x.day, t: x.t[k] })).filter((x) => x.t != null) };
}

/* ── radar ─────────────────────────────────────────────────────────────────── */
const HALF_KM = 200;                                                         // a place's crop reaches 200 km each way
/* the home page's UK-wide radar: the UK and Ireland, at 2 km (1 km radar coarsened) */
const UK_VIEW = { lat: 54.8, lon: -4.0, halfKm: 700, km: 2 };
/** The pictures worked out for the five minutes between these radar images, and on from the newest of them until the next is in
    (mdata/between.py, 28 Dec 2026): { t: its name (the frame's address), valid, from, to: the images it is made from (`to` null: from
    the one alone, carried on) }. Never a time that has an image. */
export function betweenImages(names, images) {
  const real = new Set(images.map((t) => Date.parse(t))), first = Math.min(...real);
  const iso = (ms) => `${new Date(ms).toISOString().slice(0, 19)}+00:00`;
  return (names || []).map((t) => {
    const m = BETWEEN_RE.exec(t);
    if (!m) return null;
    const ms = Date.UTC(+t.slice(0, 4), +t.slice(4, 6) - 1, +t.slice(6, 8), +t.slice(9, 11), +t.slice(11, 13));
    return ms > first && !real.has(ms) ? { ms, t, valid: iso(ms), from: iso(ms - m[2] * 6e4), to: m[3] ? iso(ms + m[3] * 6e4) : null } : null;
  }).filter(Boolean).sort((a, b) => a.ms - b.ms).map(({ ms, ...x }) => x);
}
async function radarIndex() {
  const radar = liveIndex('radar')?.times || [];
  const past = radar.slice(-12);                                             // the last three hours, every 15 min
  /* which of them have their precipitation type (mdata/now.py now_ptype) */
  const typed = new Set(liveIndex('now_ptype')?.times || []);
  const pastTyped = past.filter((t) => typed.has(t)), between = betweenImages(liveIndex('radar_mid')?.names, past);
  /* when each one's kinds were told: they are told again as the analysis comes in, and when somebody reports what is falling
     (mdata/now.py told_since), and their address has to change with them, since browsers keep a picture for a day */
  const told = {};
  await Promise.all([...pastTyped.map((t) => ['now_ptype', stampOf(t)]), ...between.map((b) => ['now_ptype_mid', b.t])].map(async ([layer, t]) => {
    try { told[t] = Math.round((await fs.promises.stat(path.join(LIVE, layer, `${t}.bin`))).mtimeMs / 1000).toString(36); } catch { /* not there: without */ }
  }));
  const seen = { past, pastTyped, between, told };
  /* the next hours: MWUK SHORT's newest run with its rain made (server/modelData.js radarAhead). Should it have none, or
     nothing newer than six hours (ICON-EU not arriving), the newest UKV cube's run, and the page says so */
  const from = past.length ? Date.parse(past[past.length - 1]) : Date.now();
  const short = await radarAhead(from).catch(() => null);
  const forecast = (model, name, run, runMs, steps) => ({
    ...seen,
    forecast: { model, name, run, init: new Date(runMs).toISOString() },
    future: steps.map(({ h, ms, typed: kind, r }) => ({ src: model, run, h, valid: new Date(ms).toISOString(), typed: kind, ...(r ? { r } : {}) })),   // (r: the radar image in it, for its address)
  });
  if (short && from - short.runMs <= 6 * 3600e3) return forecast(short.model, short.name, short.run, short.runMs, short.steps);
  const c = (await cubes2('ukv'))[0] || cubes()[0];
  if (c && (!short || c.runMs > short.runMs)) {
    const done = new Set((await readJsonAsync(path.join(FRAMES, 'ukv', c.tag, 'precip_rate', 'status.json')))?.done || []);
    const types = new Set((await readJsonAsync(path.join(FRAMES, 'ukv', c.tag, 'ptype', 'status.json')))?.done || []);
    const steps = c.man.steps.map((h) => ({ h, ms: c.runMs + h * 3600e3, typed: types.has(h) })).filter(({ h, ms }) => ms > from && ms <= from + 9 * 3600e3 && done.has(h));
    if (steps.length) return forecast('ukv', 'UKV', c.tag, c.runMs, steps);
  }
  if (short) return forecast(short.model, short.name, short.run, short.runMs, short.steps);
  return { ...seen, forecast: null, future: [] };
}
/* asked for by every visitor's radar about once a minute: worked out once in 15 seconds */
let radarList = { at: 0, p: null };
function radarNow() {
  if (!radarList.p || Date.now() - radarList.at > 15e3) {
    const p = radarIndex();
    radarList = { at: Date.now(), p };
    p.catch(() => { if (radarList.p === p) radarList = { at: 0, p: null }; });
  }
  return radarList.p;
}
/* A square of a frame round a point, optionally coarsened: each `step` x `step` block keeps its
   strongest value (so a small heavy shower survives), and 255 (no data) only where all of it is. */
function cropFrame(f, lat, lon, halfKm = HALF_KM, step = 1) {
  if (!f) return null;
  const half = Math.round((halfKm * 1000) / f.dx);
  const [row, col] = cellOf(lon, lat, f.dx);
  const r0 = Math.max(0, row - half), c0 = Math.max(0, col - half);
  const r1 = Math.min(f.ny, row + half + 1), c1 = Math.min(f.nx, col + half + 1);
  if (r1 <= r0 || c1 <= c0) return null;
  const nx = Math.floor((c1 - c0) / step), ny = Math.floor((r1 - r0) / step);
  const body = Buffer.alloc(nx * ny);
  if (step === 1) {
    for (let r = 0; r < ny; r++) f.q.copy(body, r * nx, (r0 + r) * f.nx + c0, (r0 + r) * f.nx + c0 + nx);
  } else {
    for (let r = 0; r < ny; r++) {
      for (let c = 0; c < nx; c++) {
        let best = -1;
        for (let dr = 0; dr < step; dr++) {
          const o = (r0 + r * step + dr) * f.nx + c0 + c * step;
          for (let dc = 0; dc < step; dc++) { const v = f.q[o + dc]; if (v !== 255 && v > best) best = v; }
        }
        body[r * nx + c] = best < 0 ? 255 : best;
      }
    }
  }
  const dx = f.dx * step;
  const head = Buffer.from(JSON.stringify({
    valid: f.head.valid, lo: f.head.lo, hi: f.head.hi, scale: f.head.scale || 'lin', dx, nx, ny,
    /* centre of the crop's first (north-west) cell, a coarsened cell being the middle of its block */
    x0: EDGE_X + c0 * f.dx + dx / 2, y0: EDGE_Y - r0 * f.dx - dx / 2,
  }));
  const len = Buffer.alloc(4);
  len.writeUInt32LE(head.length);
  return zlib.gzipSync(Buffer.concat([len, head, body]), { level: 5 });
}

/* The pictures of the whole of the UK are the same for everyone, so each is cut once and kept (28 Dec 2026: with those between the
   radar's images a loop has three times as many, and each took the server some 30 ms for every visitor). */
const UK_CUTS = 320;
const ukCuts = new Map();                                    // the file, when it was written and the cells' size -> its answer
async function ukCut(file, km) {
  let st;
  try { st = await fs.promises.stat(file); } catch { return null; }
  const key = `${file}|${st.mtimeMs}|${km}`;
  let p = ukCuts.get(key);
  ukCuts.delete(key);
  if (!p) p = frameAtAsync(file).then((f) => cropFrame(f, UK_VIEW.lat, UK_VIEW.lon, UK_VIEW.halfKm, Math.max(1, Math.round((km * 1000) / (f?.dx || 2000))))).catch(() => null);
  ukCuts.set(key, p);
  while (ukCuts.size > UK_CUTS) ukCuts.delete(ukCuts.keys().next().value);
  const body = await p;
  if (!body && ukCuts.get(key) === p) ukCuts.delete(key);
  return body;
}

/* ── storm tools (Location Weather, 15 Nov 2026) ─────────────────────────────────────────────────── */

/* The nearest heavy cell coming this way: from the newest radar scan and the rain's own motion round
   the place (motionAt, as the nowcast), walk upwind from the place up to 150 km, across a band 8 km
   either side; the first cell of heavy rain (4 mm/h and over, the page's "heavy") is the one coming.
   It arrives at its distance over the motion's speed, less the scan's age. One local motion and no
   growth or decay, so an estimate for the next hour or two. */
const HEAVY = 4;
function stormArrival(lat, lon) {
  const times = liveIndex('radar')?.times || [];
  const t0 = times.at(-1);
  if (!t0 || Date.now() - Date.parse(t0) > NC_MAX_AGE * 60e3) return null;
  const f = frameAt(radarFile(t0));
  if (!f) return null;
  const [row, col] = cellOf(lon, lat, f.dx);
  if (row < 0 || col < 0 || row >= f.ny || col >= f.nx || f.q[row * f.nx + col] === 255) return null;
  const at = (r, c) => { const R = Math.round(r), C = Math.round(c); return R < 0 || C < 0 || R >= f.ny || C >= f.nx ? NaN : f.lut[f.q[R * f.nx + C]]; };
  const scan = Date.parse(t0), ageMin = (Date.now() - scan) / 60e3;
  const here = at(row, col);
  const mv = motionAt(times, row, col);
  const speed = mv ? Math.hypot(mv.vr, mv.vc) : 0;                     // km a minute (1 km cells)
  if (!mv || speed < 0.05) return { scan: t0, motion: null, here: Number.isNaN(here) ? null : r2(here), cell: null };
  const ur = -mv.vr / speed, uc = -mv.vc / speed;                      // upwind, rows running south
  let hit = null;
  for (let d = 0; d <= 150 && !hit; d++) {
    let best = null;
    for (let s = -8; s <= 8; s++) {
      const v = at(row + ur * d - uc * s, col + uc * d + ur * s);
      if (v >= HEAVY && (!best || v > best.v)) best = { v, s };
    }
    if (best) hit = { km: d, rate: best.v };
  }
  /* compass bearings: where the rain comes from, and where it goes */
  const from = Math.round(((Math.atan2(uc, -ur) * 180) / Math.PI + 360) % 360);
  return {
    scan: t0, here: Number.isNaN(here) ? null : r2(here),
    motion: { kmh: Math.round(speed * 60), from, towards: (from + 180) % 360 },
    cell: hit ? { km: hit.km, rate: r2(hit.rate), etaMin: Math.round(hit.km / speed - ageMin) } : null,
  };
}

/* Lightning near a place: every strike in the last hour within 60 km (the Met Office over the UK and
   Ireland, Blitzortung beyond: server/lightning), as [minutes ago, km, bearing]. The last hour is
   collected once every 30 s for every place, then cut to each. */
const ltgHour = {};                                          // by the feed's area: the UK's, and for places abroad the whole world's
function strikesNear(lightning, lat, lon, km = 60) {
  const now = Date.now(), area = lat > 49 && lat < 61.3 && lon > -12.5 && lon < 3.5 ? 'uk' : 'world';
  if (!(now - ltgHour[area]?.at <= 30e3)) {
    let strikes = [];
    try { strikes = lightning.collect(now - 3600e3, now + 60e3, area, 'mo', 400000).strikes || []; } catch { strikes = []; }
    ltgHour[area] = { at: now, strikes };
  }
  const s = ltgHour[area].strikes, dLat = km / 111.32 + 0.02, dLon = km / kmPerDegLon(lat) + 0.02;
  const out = [];
  for (let i = 0; i + 2 < s.length; i += 4) {
    const la = s[i + 1], lo = s[i + 2];
    if (Math.abs(la - lat) > dLat || Math.abs(lo - lon) > dLon) continue;
    const d = haversineKm(lat, lon, la, lo);
    if (d > km) continue;
    out.push([Math.round((now - s[i]) / 6e3) / 10, Math.round(d * 10) / 10, Math.round(bearingDeg(lat, lon, la, lo))]);
  }
  out.sort((a, b) => a[0] - b[0]);
  return { now, km, strikes: out.slice(0, 1500), total: out.length };
}

/* What changed: the page's hours against the ones the run before gave, over the hours both still cover
   from now (the first time rain or snow comes, each day's high and low, the rain, the strongest gust).
   The page puts it in words. Its hours come from MWUK, so it is MWUK's two newest runs, each laid over the
   same finer hours (26 Dec 2026: until then the UKV's, whose "a high of 10, not 8" could stand over a day
   the page gave 9); the UKV's where there are not two of MWUK's. */
const changing = (x, to) => {
  const now = Date.now();
  return x.times.map((t, i) => ({ t, t2: x.v.t2?.[i] ?? null, hi: x.v.tmax_step?.[i] ?? null, lo: x.v.tmin_step?.[i] ?? null, precip: x.v.precip_step?.[i] ?? null, snow: x.v.snow_step?.[i] ?? null, amount: x.v.precip_sum?.[i] ?? null, amountSnow: x.v.snow_sum?.[i] ?? null, gust: x.v.gust10?.[i] ?? null, span: x.span[i] }))
    .filter((h) => h.t > now && h.t <= to);
};
async function changesAt(lat, lon) {
  const own = (await cubes2('consensus')).slice(0, 2);
  if (own.length === 2) {
    const [a, b] = await Promise.all(own.map(async (c) => {
      const mw = await layered([{ c, keep: () => true }], lat, lon);
      return mw?.times.length ? hoursAt(lat, lon, mw) : null;
    }));
    if (a?.mwuk && b?.mwuk) {
      const [cur, prev] = own, end = Math.min(a.mwuk.to, b.mwuk.to, a.times[a.times.length - 1]);
      return { model: 'MWUK', cur: { run: cur.man.run, tag: cur.tag }, prev: { run: prev.man.run, tag: prev.tag }, end, now: changing(a, end), before: changing(b, end) };
    }
  }
  const list = await cubes2('ukv');
  if (list.length < 2) return null;
  const [cur, prev] = list;
  const [a, b] = await Promise.all([layered([{ c: cur, keep: () => true }], lat, lon), layered([{ c: prev, keep: () => true }], lat, lon)]);
  if (!a?.times?.length || !b?.times?.length) return null;
  const end = Math.min(cur.end, prev.end);
  return { model: 'UKV', cur: { run: cur.man.run, tag: cur.tag }, prev: { run: prev.man.run, tag: prev.tag }, end, now: changing(a, end), before: changing(b, end) };
}

/* JSON, gzipped when the browser takes it (a forecast is ~60 kB, ~12 kB gzipped: on a phone's
   connection most of the wait was the download) */
const gzipAsync = (buf) => new Promise((ok, no) => zlib.gzip(buf, { level: 6 }, (e, r) => (e ? no(e) : ok(r))));
async function sendJson(req, res, obj) {
  const body = Buffer.from(JSON.stringify(obj));
  res.set('Content-Type', 'application/json; charset=utf-8');
  res.set('Vary', 'Accept-Encoding');
  if (body.length > 1400 && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
    try {
      const gz = await gzipAsync(body);
      res.set('Content-Encoding', 'gzip');
      return res.end(gz);
    } catch { /* plain, below */ }
  }
  return res.end(body);
}

/* `lightning`: the lightning archive (server/lightning, index.js), for the strikes near a place */
export function mountLocationWeather(app, { lightning = null } = {}) {
  /* floods, health alerts, air quality, the tide and the normals (location/outside.js, Phase E) */
  mountOutside(app);
  startWorld();                                                              // the days past the Met Office Global's end
  const point = (req, res) => {
    const lat = Number(req.query.lat), lon = Number(req.query.lon);
    if (!(Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) { res.status(400).json({ error: 'lat and lon are needed' }); return null; }
    return { lat, lon };
  };
  app.get('/api/location/lightning', (req, res) => {
    const p = point(req, res);
    if (!p) return undefined;
    if (!lightning) return res.status(503).json({ error: 'The lightning archive is not running' });
    res.set('Cache-Control', 'no-cache');
    return sendJson(req, res, strikesNear(lightning, p.lat, p.lon));
  });
  app.get('/api/location/storm', (req, res) => {
    const p = point(req, res);
    if (!p) return undefined;
    let cell = null, env = null;
    try { cell = stormArrival(p.lat, p.lon); } catch { cell = null; }
    try { env = envPeek(p.lat, p.lon); } catch { env = null; }
    res.set('Cache-Control', 'no-cache');
    return sendJson(req, res, { radar: cell, env });
  });
  app.get('/api/location/changes', async (req, res) => {
    const p = point(req, res);
    if (!p) return undefined;
    try {
      const out = await changesAt(p.lat, p.lon);
      res.set('Cache-Control', 'public, max-age=300');
      return sendJson(req, res, out || { none: true });
    } catch (e) { return res.status(500).json({ error: e.message }); }
  });
  /* the two weeks ahead (Phase G): the GEFS ensemble average, built in the background from each new run */
  /* Every day at the place since 1 January 2025 (22 Dec 2026): the day record (dayRecord.js), and for the days it does
     not have yet the site's own observed archive, whose frames are read straight from the drive, outside the frame
     cache (the live frames stay in it). The averages come with the page's own normals (/api/location/outside). */
  const readObs = (day, f, lat, lon) => {
    try { return r2(sample(parseFrame(zlib.gunzipSync(fs.readFileSync(path.join(OBS, day, `${f}.bin`)))), lon, lat)); } catch { return null; }
  };
  mountDayRecord(app, {
    cellOf: (lon, lat) => cellOf(lon, lat, 2000),
    observed: (day, lat, lon) => {
      const s = obsSummary(day);
      /* a day the site watched for less than three quarters of has no true highest or lowest (today is so far) */
      if (!s || (day !== londonDay() && s.expected && s.analyses < 0.75 * s.expected)) return null;
      return [readObs(day, 't2_max', lat, lon), readObs(day, 't2_min', lat, lon), readObs(day, 'precip_total', lat, lon)];
    },
  });
  app.get('/api/location/trend', (req, res) => {
    const p = point(req, res);
    if (!p) return undefined;
    res.set('Cache-Control', 'public, max-age=900');
    return sendJson(req, res, trendAt(p.lat, p.lon) || { none: true });
  });
  setTimeout(() => { buildTrend().catch(() => {}); }, 45e3).unref?.();
  setInterval(() => { buildTrend().catch(() => {}); }, 30 * 60e3).unref?.();

  /* inflate each new NOVA run's frames before anyone asks (the first place after a run costs ~1 s) */
  const warm = () => { try { novaThunderAt(52.5, -1.5); } catch { /* no NOVA yet */ } };
  setTimeout(warm, 5e3).unref?.();
  setTimeout(() => readPlaces().catch((e) => console.warn(`[world] the places could not be read: ${e.message}`)), 25e3).unref?.();
  setInterval(warm, 5 * 60e3).unref?.();
  setTimeout(warmLive, 3e3).unref?.();
  setInterval(warmLive, 30e3).unref?.();

  /* The place abroad a point is at ({ name, cc, zone, metres, km, … }), or null at home: the UK and Ireland, and the sea nearer to
     them than to anywhere else. Nowhere abroad is within 10 km of one of our own places. */
  const placeAbroad = async (lat, lon) => {
    const home = homeKm(lat, lon);
    if (home < 10) return null;
    await readPlaces();
    const p = nearestPlace(lat, lon);
    return p && p.km < home && !['IM', 'JE', 'GG'].includes(p.cc) ? p : null;
  };
  /* how high a place abroad is: a summit's own height, or the nearest place's where that is where we are */
  const heightAbroad = (lat, lon, far) => sightAt(lat, lon)?.metres ?? (far.km < 3 ? far.metres : null);
  /* A PLACE ABROAD (25 Dec 2026, the user: "make it so you can search any location in the world, but it has to be covered by a model
     from the location weather page"): the Met Office Global for seven days and ECMWF's fifty forecasts to the tenth and past it
     (worldWeather.js), TCM NOVA Europe and MWUK FROST where they reach, at the place's own height and on its own clock. Its `now`
     is the forecast held to the airports round it (worldNow.js), or none where there is no airport. What only the UK has (its
     radar, the day record) is left out: `world` tells the page so. */
  const sendAbroad = async (req, res, { lat, lon, name, far, novaOpen, member }) => {
    const sight = sightAt(lat, lon), height = heightAbroad(lat, lon, far);
    const [got, nova, frost] = await Promise.all([abroadAt(lat, lon, { height, zone: far.zone || 'UTC' }),
      novaOpen ? novaWideAt(lat, lon).catch(() => null) : null, member ? frostPoint(lat, lon).catch(() => null) : null]);
    if (got?.sea) return res.json({ code: 'OUTSIDE_UK', sea: true, resolvedName: name });
    if (!got) return res.status(503).json({ error: 'The forecast for the rest of the world is being prepared. Try again in a few minutes.' });
    res.set('Cache-Control', 'no-cache');
    return sendJson(req, res, {
      location: { name, lat, lon, country: far.cc, region: far.km < 25 ? far.region : countryOf(far.cc), zone: far.zone, metres: height,
        ...(sight?.kind === 'mountain' && height - got.ground > 250 ? { summit: height } : {}) }, world: true,
      forecast: got.forecast, outlook: got.outlook, now: got.now || null, nowcast: null, nova, frost, observed: null, past: [], yesterday: null, generated: new Date().toISOString(),
    });
  };

  app.get('/api/location/forecast', async (req, res) => {
    let lat = Number(req.query.lat), lon = Number(req.query.lon);
    let name = String(req.query.name || '').trim().slice(0, 80);
    const q = String(req.query.q || '').trim().slice(0, 80), world = req.query.world === '1';     // `world`: the page can show a place abroad
    let country = null, far = null;
    try {
      if (!(Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) {
        if (!q) return res.status(400).json({ error: 'Search for a town, city or postcode.' });
        /* typed and entered without picking a suggestion: the best suggestion, the same engine */
        const best = (await searchPlaces(q, 1, world))[0] || (world ? null : (await searchPlaces(q, 1, true))[0]);
        if (!best) return res.status(404).json({ error: `Could not find "${q}". Try a nearby town or postcode.` });
        lat = best.lat; lon = best.lon; country = best.cc; name = best.name;
      } else if (!name && !(world && (far = await placeAbroad(lat, lon)))) {
        const r = await reverseName(lat, lon);
        name = r.name || `${lat.toFixed(3)}, ${lon.toFixed(3)}`;
        country = r.countryCode;
      }
    } catch {
      return res.status(502).json({ error: 'The place search is not answering. Try again in a moment.' });
    }
    /* TCM NOVA's thunder and TCM FROST's snow follow src/lib/accountAccess.js: open to everyone since 9 Dec 2026
       (the user: "remove the thing that you need to log in to see stuff"), for signed-in visitors again if listed there */
    const signedIn = (p) => !apiNeedsAccount(p) || !!accountOf(req);
    const member = signedIn('/api/frost/'), novaOpen = signedIn('/api/nova/');
    if (world) {
      try {
        far ??= await placeAbroad(lat, lon);
        if (far) return await sendAbroad(req, res, { lat, lon, name: name || (far.km < 25 ? far.name : `${lat.toFixed(3)}, ${lon.toFixed(3)}`), far, novaOpen, member });
      } catch { return res.status(502).json({ error: 'The forecast could not be read. Try again in a moment.' }); }
    } else if (country && !COUNTRIES.has(country)) return res.json({ code: 'OUTSIDE_UK', resolvedCountry: country, resolvedName: name });
    /* the hours and days from the v2 cubes, at once with TCM FROST's snow; the v1 cubes while there
       are no v2 ones yet */
    const eventP = snowWatchAt(lat, lon);
    const frostP = member ? frostPoint(lat, lon).catch(() => null) : Promise.resolve(null);   // TCM FROST's snow: never costs the page its forecast
    let fc, outlook = null;
    try {
      const pt = await pointAt(lat, lon);
      if (pt?.fc) { fc = pt.fc; outlook = pt.ol; } else fc = forecastAt(lat, lon);
    } catch {
      try { fc = forecastAt(lat, lon); } catch { fc = { error: 'read' }; }
    }
    if (fc.error === 'outside') return res.json({ code: 'OUTSIDE_UK', resolvedName: name });
    if (fc.error) return res.status(503).json({ error: 'The Met Office UKV forecast is being prepared. Try again in a few minutes.' });
    const nc = tryNowcast(lat, lon);                                         // null: the newest scan and the hourly forecast
    let now = nowAt(lat, lon, nc);
    try { fc.anchor = anchorToNow(fc, now); } catch { fc.anchor = null; }
    try { now = await fogNow(now, fc, lat, lon); } catch { /* as measured */ }
    if (outlook) { try { outlook.anchor = anchorToNow(outlook, now); } catch { outlook.anchor = null; } }
    let nova = null;
    if (novaOpen) { try { nova = novaThunderAt(lat, lon); } catch { nova = null; } }           // likewise
    const frost = await frostP, ev = await eventP, event = ev && { ...ev, first: ev.from, last: ev.to, ...WATCHED };      // the low Snow Watch follows, at this place
    res.set('Cache-Control', 'no-cache');
    return sendJson(req, res, { location: { name, lat, lon, country }, event, forecast: fc, outlook, now, nowcast: nc, nova, frost, observed: observedAt(lat, lon), past: (() => { try { return pastHoursAt(lat, lon); } catch { return []; } })(), yesterday: observedAt(lat, lon, londonDay(new Date(Date.now() - 864e5))), generated: new Date().toISOString() });
  });

  app.get('/api/location/search', async (req, res) => {
    const q = String(req.query.q || '').slice(0, 60), world = req.query.world === '1';
    try {
      if (world) await readPlaces().catch(() => {});         // read already, but for the first moments after a start
      res.set('Cache-Control', 'public, max-age=3600');
      res.json({ results: await searchPlaces(q, 8, world) });
    } catch {
      res.json({ results: [] });
    }
  });

  /* Now at up to twelve places (your places, the search page's cities). Abroad it is what the page itself shows there: the forecast's
     hour nearest now, and what the airports round it say of this minute. */
  const nowAbroad = async (lat, lon) => {
    const far = await placeAbroad(lat, lon);
    if (!far) return null;
    const got = await abroadAt(lat, lon, { height: heightAbroad(lat, lon, far), zone: far.zone || 'UTC' }), h = hourNow(got?.forecast);
    return h && { ...h, ...got.now, world: true };
  };
  /* here: what is observed now, and the forecast's hour where there is none, or where it rains (for its type, where the radar has none, and
     its thunder); its rain where there is no radar (28 Dec 2026: with that down, or out of its sight, every town was dry) */
  const nowHere = async (lat, lon) => {
    const n = nowAt(lat, lon), blind = n?.t2 == null;
    if (!blind && n.radar != null && !(n.vis < 1) && n.radar < 0.1) return n;
    const fc = (await pointAt(lat, lon).catch(() => null))?.fc;
    return fogNow(withHour(n, hourNow(fc)), fc, lat, lon);
  };
  app.get('/api/location/now', async (req, res) => {
    const pts = String(req.query.p || '').split('|').slice(0, 12).map((x) => x.split(',').map(Number))
      .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
    res.set('Cache-Control', 'public, max-age=300');
    res.json({ places: await Promise.all(pts.map(async ([lat, lon]) => (await nowAbroad(lat, lon).catch(() => null)) || nowHere(lat, lon))) });
  });

  app.get('/api/location/radar', async (req, res) => {
    res.set('Cache-Control', 'no-cache');
    try { res.json(await radarNow()); } catch { res.json({ past: [], pastTyped: [], between: [], forecast: null, future: [] }); }
  });

  /* kind=type: the precipitation type at the same time (2 km ECMWF codes): the analysis's for the
     radar (now_ptype), the model's own for its rain (ptype): src=mix is MWUK SHORT, src=ukv the UKV */
  app.get('/api/location/radar/frame', async (req, res) => {
    const lat = Number(req.query.lat), lon = Number(req.query.lon);
    if (req.query.scope !== 'uk' && (!Number.isFinite(lat) || !Number.isFinite(lon))) return res.status(400).end();
    const type = req.query.kind === 'type';
    const t = String(req.query.t), layer = type ? 'now_ptype' : 'radar';
    let file;
    if (req.query.src === 'radar' && /^\d{8}T\d{4}$/.test(t)) file = path.join(LIVE, layer, `${t}.bin`);
    else if (req.query.src === 'radar' && BETWEEN_RE.test(t)) file = path.join(LIVE, `${layer}_mid`, `${t}.bin`);
    else if (['mix', 'ukv'].includes(req.query.src) && RUN_RE.test(String(req.query.run)) && /^\d{1,3}$/.test(String(req.query.h))) {
      file = path.join(FRAMES, req.query.src, String(req.query.run), type ? 'ptype' : 'precip_rate', `${req.query.h}.bin`);
    } else return res.status(400).end();
    const uk = req.query.scope === 'uk';
    /* km=1: the radar at its own 1 km over the whole of the UK (the app's Radar tab, 17 Nov 2026: "significantly
       better quality"); the home page keeps the lighter 2 km */
    const km = req.query.km === '1' ? 1 : UK_VIEW.km;
    const body = uk ? await ukCut(file, km) : cropFrame(await frameAtAsync(file), lat, lon);
    if (!body) return res.status(404).end();
    /* an hour of MWUK SHORT's that has the radar in it is made again as newer images come in, and its address says which it has (r=);
       asked for without (the iPhone app's builds before 28 Dec 2026), it is kept for ten minutes only */
    const lasts = req.query.src === 'mix' ? /^\d{10}$/.test(String(req.query.r)) : req.query.src !== 'radar' || !type || /^[0-9a-z]{5,8}$/.test(String(req.query.v));
    res.set({ 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'gzip', 'Cache-Control': lasts ? 'public, max-age=86400, immutable' : `public, max-age=${req.query.src === 'mix' ? 600 : 60}` });
    res.end(body);
  });
}
