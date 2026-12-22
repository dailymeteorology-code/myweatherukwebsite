/**
 * The day record on the site (22 Dec 2026): every day's highest and lowest temperature and its rain at any
 * place in the UK and Ireland, from 1 January 2025 on, and the Met Office's monthly series back to 1884.
 *
 * tools/dayrecord/build.py makes a file a month on GitHub's servers (release `day-record`); this keeps them on
 * the data drive, opened out, so a place's month is one short read (the file is laid out cell by cell). Days the
 * record does not have yet (yesterday, today so far) come from the site's own observed archive.
 *
 *   GET /api/location/days?lat=&lon=[&from=][&to=]   { first, last, days: [[day, high, low, rain, partial?], ...] }
 *   GET /api/climate/days?area=East_Anglia[&from=][&to=]   the same for a country or a climate district: its average
 *   GET /api/climate/months?area=East_Anglia         { area, name, years: { 1884: { tmax: [12], tmin, rain } }, usual }
 *   GET /api/climate/areas                           the areas that has
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { releaseAssets } from './githubReleases.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DAYREC_DATA = process.env.DAYREC_DATA || (process.env.FROST_DATA ? path.join(path.dirname(process.env.FROST_DATA), 'dayrecord')
  : fs.existsSync('D:/') ? 'D:/MyWeatherUK-data/dayrecord' : path.join(HERE, 'data', 'dayrecord'));
const TAG = 'day-record';
const MONTH_RE = /^days-(\d{4}-\d{2})\.bin\.gz$/;
const gunzip = promisify(zlib.gunzip);
const MISSING = -32768;
export const FIRST_DAY = '2025-01-01';

export const ukDay = (t = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));
export const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`)) && addDays(s, 0) === s;

/* ── the files ── */
let cellRows = null;                                         // { at: grid index -> row of the record's cells, district: by row }
function cellsMap() {
  if (cellRows) return cellRows;
  try {
    const b = fs.readFileSync(path.join(DAYREC_DATA, 'cells.bin')), n = b.readUInt32LE(0), at = new Map();
    for (let i = 0; i < n; i++) at.set(b.readUInt32LE(4 + i * 4), i);
    cellRows = { at, district: b.subarray(4 + 5 * n, 4 + 6 * n) };
  } catch { /* none yet */ }
  return cellRows;
}
const heads = new Map();                                     // month -> { mtime, head, at }
function headOf(month) {
  const f = path.join(DAYREC_DATA, `days-${month}.bin`);
  let st;
  try { st = fs.statSync(f); } catch { return null; }
  const hit = heads.get(month);
  if (hit && hit.mtime === st.mtimeMs) return hit;
  const fd = fs.openSync(f, 'r');
  try {
    const n = Buffer.alloc(4);
    fs.readSync(fd, n, 0, 4, 0);
    const h = Buffer.alloc(n.readUInt32LE(0));
    fs.readSync(fd, h, 0, h.length, 4);
    const out = { mtime: st.mtimeMs, head: JSON.parse(h.toString('utf8')), at: 4 + h.length, file: f };
    heads.set(month, out);
    return out;
  } finally { fs.closeSync(fd); }
}
/** One place's days of a month: Map day -> [high, low, rain], null where the record has nothing. */
export function monthAt(month, row) {
  const m = headOf(month), out = new Map();
  if (!m || row == null || row >= m.head.cells) return out;
  const F = m.head.fields.length, N = m.head.days.length, buf = Buffer.alloc(F * N * 2);
  const fd = fs.openSync(m.file, 'r');
  try { fs.readSync(fd, buf, 0, buf.length, m.at + row * F * N * 2); } finally { fs.closeSync(fd); }
  m.head.days.forEach((day, k) => {
    const v = m.head.fields.map((_, f) => { const q = buf.readInt16LE((f * N + k) * 2); return q === MISSING ? null : Math.round(q) / 10; });
    out.set(day, v);
  });
  return out;
}
/** The nearest of the record's cells to a grid cell, within `far` cells (2 km each). */
export function rowNear(r, c, { nx = 1042, far = 2, ok = () => true } = {}) {
  const m = cellsMap();
  if (!m) return null;
  let best = null, bd = far * far + 1;
  for (let dr = -far; dr <= far; dr++) {
    for (let dc = -far; dc <= far; dc++) {
      const d = dr * dr + dc * dc;
      if (d >= bd) continue;
      const k = m.at.get((r + dr) * nx + c + dc);
      if (k != null && ok(k)) { best = k; bd = d; }
    }
  }
  return best;
}
/* the order of tools/dayrecord/make_cells.py's DISTRICTS */
const DISTRICTS = ['England_SE_and_Central_S', 'England_SW_and_S_Wales', 'East_Anglia', 'Midlands', 'England_E_and_NE', 'England_NW_and_N_Wales', 'Scotland_N', 'Scotland_E', 'Scotland_W', 'Northern_Ireland'];
/** The Met Office climate district a grid cell is in (or the nearest one, on the coast); null outside the UK. */
export function districtNear(r, c) {
  const row = rowNear(r, c, { far: 6, ok: (k) => cellRows.district[k] > 0 });
  return row == null ? null : DISTRICTS[cellRows.district[row] - 1];
}
/** An area's days from `from` to `to`, its average over the area: [[day, high, low, rain], ...]. */
export function areaDays(area, from, to) {
  const out = [];
  for (let mo = from.slice(0, 7); mo <= to.slice(0, 7); mo = addDays(`${mo}-28`, 5).slice(0, 7)) {
    const h = headOf(mo)?.head, a = h?.areas?.[area];
    if (a) h.days.forEach((d, k) => { if (d >= from && d <= to && a[k].some((x) => x != null)) out.push([d, ...a[k]]); });
  }
  return out;
}

/* ── the mirror ── */
const readStamp = async (f) => { try { return await fs.promises.readFile(f, 'utf8'); } catch { return null; } };
async function fetchFile(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'MyWeatherUK-site' }, signal: AbortSignal.timeout(180e3) });
  if (!r.ok) throw new Error(`${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}
let syncing = null;
export const syncDayRecord = () => { if (!syncing) syncing = syncOnce().finally(() => { syncing = null; }); return syncing; };
async function syncOnce() {
  const got = [];
  try {
    await fs.promises.mkdir(DAYREC_DATA, { recursive: true });
    const list = (await releaseAssets(TAG)).filter((a) => a.name === 'cells.bin.gz' || MONTH_RE.test(a.name))
      .sort((a, b) => (a.name === 'cells.bin.gz' ? -1 : b.name === 'cells.bin.gz' ? 1 : b.name.localeCompare(a.name)));
    for (const a of list) {
      const out = path.join(DAYREC_DATA, a.name.replace(/\.gz$/, '')), stamp = `${a.size}|${a.updated_at || ''}`;
      if (await readStamp(`${out}.stamp`) === stamp && fs.existsSync(out)) continue;
      const body = await gunzip(await fetchFile(a.browser_download_url));
      await fs.promises.writeFile(`${out}.part`, body);
      await fs.promises.rename(`${out}.part`, out);
      await fs.promises.writeFile(`${out}.stamp`, stamp);
      if (a.name === 'cells.bin.gz') cellRows = null;
      got.push(a.name);
    }
    if (got.length) console.log(`[days] ${got.length} files of the day record brought up to date`);
  } catch (e) { console.warn(`[days] sync: ${e.message}`); }
  return got;
}

/** A place's days from `from` to `to`. observed(day) gives [high, low, rain] from the site's own archive, or null. */
export function daysAt({ row, from, to, observed = () => null, today = ukDay() }) {
  const out = [];
  const months = new Map();
  for (let d = from; d <= to && d <= today; d = addDays(d, 1)) {
    const mo = d.slice(0, 7);
    if (!months.has(mo)) months.set(mo, monthAt(mo, row));
    let v = months.get(mo).get(d) || null;
    /* the site's own archive only where the record has nothing yet: reading its frames takes longer */
    if ((!v || v.every((x) => x == null)) && d >= '2026-10-20') v = observed(d) || v;
    if (v && v.some((x) => x != null)) out.push(d === today ? [d, ...v, 1] : [d, ...v]);
  }
  return out;
}

/* ── the Met Office's monthly series (HadUK-Grid areas, 1884 on; rain from 1836) ── */
export const AREAS = {
  UK: 'United Kingdom', England: 'England', Wales: 'Wales', Scotland: 'Scotland', Northern_Ireland: 'Northern Ireland',
  England_SE_and_Central_S: 'South-east and central southern England', England_SW_and_S_Wales: 'South-west England and south Wales',
  East_Anglia: 'East Anglia', Midlands: 'Midlands', England_E_and_NE: 'East and north-east England', England_NW_and_N_Wales: 'North-west England and north Wales',
  Scotland_N: 'Northern Scotland', Scotland_E: 'Eastern Scotland', Scotland_W: 'Western Scotland',
};
const VARS = { tmax: 'Tmax', tmin: 'Tmin', rain: 'Rainfall' };
/** "1884  8.4  8.2 ... 14.01" lines -> { 1884: [12 numbers or null] }. The columns are fixed: a month not in yet is blank. */
export function parseSeries(text) {
  const lines = text.split(/\r?\n/), h = lines.findIndex((l) => /^\s*year\s+jan/i.test(l));
  if (h < 0) return {};
  const ends = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].map((m) => lines[h].toLowerCase().indexOf(m) + 3);
  const out = {};
  for (const l of lines.slice(h + 1)) {
    const y = Number(l.slice(0, 4));
    if (!(y > 1800)) continue;
    out[y] = ends.map((e, k) => { const s = l.slice(k ? ends[k - 1] : 4, e).trim(); const v = Number(s); return s && Number.isFinite(v) ? v : null; });
  }
  return out;
}
/** The 1991-2020 average of each month. */
export function usualOf(years) {
  const of = (k) => Array.from({ length: 12 }, (_, m) => { let s = 0, n = 0; for (let y = 1991; y <= 2020; y++) { const v = years[y]?.[k]?.[m]; if (v != null) { s += v; n += 1; } } return n >= 25 ? Math.round((s / n) * 100) / 100 : null; });
  return { period: '1991–2020', tmax: of('tmax'), tmin: of('tmin'), rain: of('rain') };
}
const series = new Map();                                    // area -> { at, body }
const seriesFile = (area) => path.join(DAYREC_DATA, `months-${area}.json`);
export async function monthsOf(area) {
  const hit = series.get(area);
  if (hit && Date.now() - hit.at < 12 * 36e5) return hit.body;
  try {
    const got = await Promise.all(Object.values(VARS).map(async (v) => {
      const r = await fetch(`https://www.metoffice.gov.uk/pub/data/weather/uk/climate/datasets/${v}/date/${area}.txt`, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; weather site)' }, signal: AbortSignal.timeout(20e3) });
      if (!r.ok) throw new Error(`${r.status}`);
      return r.text();
    }));
    const [tmax, tmin, rain] = got.map(parseSeries);
    const years = {};
    for (const y of Object.keys(tmax)) if (tmin[y] && rain[y]) years[y] = { tmax: tmax[y], tmin: tmin[y], rain: rain[y] };
    if (Object.keys(years).length < 100) throw new Error('the series could not be read');
    const body = { area, name: AREAS[area], usual: usualOf(years), updated: (got[0].match(/Last updated\s+([^\n\r]+)/i) || [])[1]?.trim() || null, years };
    series.set(area, { at: Date.now(), body });
    fs.promises.mkdir(DAYREC_DATA, { recursive: true }).then(() => fs.promises.writeFile(seriesFile(area), JSON.stringify(body))).catch(() => {});
    return body;
  } catch (e) {                                               // the last copy kept, while their site is not answering
    const old = hit?.body || (() => { try { return JSON.parse(fs.readFileSync(seriesFile(area), 'utf8')); } catch { return null; } })();
    if (old) { series.set(area, { at: Date.now() - 11 * 36e5, body: old }); return old; }
    throw e;
  }
}

/** cellOf(lon, lat): the 2 km grid's [row, column]; observed(day, lat, lon): the site's own archive's day. */
export function mountDayRecord(app, { cellOf, observed = () => null, sync = true } = {}) {
  const kept = new Map();                                     // per cell and span, ten minutes
  app.get('/api/location/days', (req, res) => {
    const lat = Number(req.query.lat), lon = Number(req.query.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < 48 || lat > 62 || lon < -12 || lon > 4) return res.status(400).json({ error: 'lat and lon in the UK and Ireland, please' });
    const today = ukDay();
    let from = isDay(String(req.query.from || '')) ? String(req.query.from) : `${today.slice(0, 4)}-01-01`;
    let to = isDay(String(req.query.to || '')) ? String(req.query.to) : today;
    if (from < FIRST_DAY) from = FIRST_DAY;
    if (to > today) to = today;
    const [r, c] = cellOf(lon, lat), key = `${r},${c}|${from}|${to}`;
    const hit = kept.get(key);
    let body = hit && Date.now() - hit.at < 10 * 60e3 ? hit.body : null;
    if (!body) {
      const days = from <= to ? daysAt({ row: rowNear(r, c), from, to, observed: (d) => observed(d, lat, lon), today }) : [];
      body = { first: FIRST_DAY, today, from, to, area: districtNear(r, c), days };
      kept.set(key, { at: Date.now(), body });
      while (kept.size > 1500) kept.delete(kept.keys().next().value);
    }
    res.set('Cache-Control', 'public, max-age=300');
    return res.json(body);
  });
  app.get('/api/climate/days', (req, res) => {
    const area = String(req.query.area || 'UK'), today = ukDay();
    if (!AREAS[area]) return res.status(400).json({ error: 'No such area' });
    const from = isDay(String(req.query.from || '')) ? String(req.query.from) : `${today.slice(0, 4)}-01-01`, to = isDay(String(req.query.to || '')) ? String(req.query.to) : today;
    res.set('Cache-Control', 'public, max-age=300');
    return res.json({ first: FIRST_DAY, today, area, name: AREAS[area], days: from <= to ? areaDays(area, from < FIRST_DAY ? FIRST_DAY : from, to > today ? today : to) : [] });
  });
  app.get('/api/climate/areas', (req, res) => { res.set('Cache-Control', 'public, max-age=86400'); res.json(Object.entries(AREAS).map(([id, name]) => ({ id, name }))); });
  app.get('/api/climate/months', async (req, res) => {
    const area = String(req.query.area || 'UK');
    if (!AREAS[area]) return res.status(400).json({ error: 'No such area' });
    try {
      const body = await monthsOf(area);
      res.set('Cache-Control', 'public, max-age=3600');
      return res.json(body);
    } catch { return res.status(502).json({ error: 'The Met Office series is not answering. Try again in a few minutes.' }); }
  });
  if (sync) {
    setTimeout(syncDayRecord, 50e3).unref?.();
    setInterval(syncDayRecord, 20 * 60e3).unref?.();        // the list of releases is shared by every mirror: looking costs nothing extra
  }
}
