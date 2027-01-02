/**
 * The UK's months and years as maps (2 Jan 2027): how warm, wet or sunny a month, a run of months or a whole year was,
 * on 2 km squares, with the UK's own figure and where it stands since records began. The squares: field.js.
 *
 *   GET /api/climate/map/about                          { Tmean: { first: '1884-01', official: '2026-11', last: '2026-12', own: { '2026-12': { UK: 6.74, … } } }, … }
 *   GET /api/climate/map/figures?from=2026-01&months=12 { own, Tmean: { UK: { value, normal, anom, rank, … }, England: … }, Rainfall: … }
 *   GET /api/climate/map?var=Tmean&from=2026-01&months=12   one file: a header's length (4 bytes), the header (JSON),
 *                                                       a bit for each square that is land, then the differences from
 *                                                       average and (temperatures, rain) the values, as steps from the
 *                                                       square before, in whole numbers of 1/scale
 *
 * A month the Met Office has not given its figures for yet comes from the site's own day record, and is marked `own`;
 * once the figures are out it follows them by itself.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { DAYREC_DATA } from '../dayRecord.js';
import { climate, stations, CLIMATE_VARS } from '../pastFuture/index.js';
import { MAP_VARS, SUMMED, COUNTRIES, grid, periodMonths, daysIn } from './field.js';

export const KEEP = process.env.CLIMATE_DATA || path.join(path.dirname(DAYREC_DATA), 'climate');
const id = (y, m) => `${y}-${String(m + 1).padStart(2, '0')}`;
const SEASON = { 11: 'win', 2: 'spr', 5: 'sum', 8: 'aut' };

/* ── the figures ── */
/** A period's own figure from a series { rows, seasons }: the Met Office's where it gives one, or worked out month by month. */
export function periodFigure(v, rows, seasons, y, m, n) {
  const months = periodMonths(y, m, n), got = months.map(([yy, mm]) => rows?.[yy]?.[mm]);
  if (got.some((x) => x == null)) return null;
  const given = n === 12 && m === 0 ? seasons?.[y]?.ann : n === 3 && SEASON[m] ? seasons?.[m === 11 ? y + 1 : y]?.[SEASON[m]] : null;
  if (given != null) return given;
  if (SUMMED.has(v)) return got.reduce((a, b) => a + b, 0);
  const d = months.map(([yy, mm]) => daysIn(yy, mm));
  return got.reduce((a, b, i) => a + b * d[i], 0) / d.reduce((a, b) => a + b, 0);
}
/** The period's figure, its 1991-2020 average, the difference and its place among all the years there are. */
export function standing(v, rows, seasons, y, m, n) {
  const value = periodFigure(v, rows, seasons, y, m, n);
  if (value == null) return null;
  const all = Object.keys(rows).map(Number).map((yy) => [yy, periodFigure(v, rows, seasons, yy, m, n)]).filter(([, x]) => x != null).sort((a, b) => a[0] - b[0]);
  const past = all.filter(([yy]) => yy >= 1991 && yy <= 2020).map(([, x]) => x), normal = past.length >= 20 ? past.reduce((a, b) => a + b, 0) / past.length : null;
  const high = normal == null || value >= normal, r = (x) => Math.round(x * 1000) / 1000, mine = r(value);
  const others = all.filter(([yy]) => yy !== y).map(([, x]) => r(x)), ahead = others.filter((x) => (high ? x > mine : x < mine)).length;
  const back = all.filter(([yy, x]) => yy < y && (high ? r(x) >= mine : r(x) <= mine)).pop();
  return { value: r(value), normal: normal == null ? null : r(normal), anom: normal == null ? null : MAP_VARS[v].ratio ? r(value / normal) : r(value - normal),
    high, rank: ahead + 1, joint: others.includes(mine), of: all.length, since: all[0][0], last: back ? back[0] : null };
}

/* ── the worker, one job at a time ── */
let line = Promise.resolve(), waiting = 0;
function work(job) {
  if (waiting >= 8) return Promise.reject(Object.assign(new Error('busy, try again in a moment'), { status: 503 }));
  waiting++;
  const mine = line.then(() => new Promise((ok, no) => {
    const w = new Worker(fileURLToPath(new URL('./field.js', import.meta.url)), { workerData: { climateMap: job } });
    w.once('message', ok); w.once('error', no); w.once('exit', (c) => c && no(new Error('the map could not be made')));
  })).finally(() => { waiting--; });
  line = mine.catch(() => {});
  return mine;
}
const stamp = () => { try { return fs.readdirSync(DAYREC_DATA).filter((f) => /^days-\d{4}-\d{2}\.bin$/.test(f)).map((f) => `${f}${Math.round(fs.statSync(path.join(DAYREC_DATA, f)).mtimeMs)}`).join(); } catch { return ''; } };

/* the series with the months the Met Office has still to give put in from the day record, kept until either changes */
const series = new Map();
export async function seriesOf(v) {
  const [c, st] = await Promise.all([climate(v), stations().catch(() => [])]), key = `${c.updated}|${st.length}|${MAP_VARS[v].normal == null ? '' : `${new Date().toISOString().slice(0, 7)}${stamp()}`}`;
  const hit = series.get(v);
  if (hit?.key === key) return hit.value;
  const src = { regions: c.regions, stations: st, recordDir: DAYREC_DATA, keepDir: KEEP };
  const value = (async () => {
    const own = MAP_VARS[v].normal == null ? {} : await work({ v, src, figures: true });
    const rows = Object.fromEntries(COUNTRIES.map((r) => [r, { ...c.regions[r] }]));
    for (const [k, q] of Object.entries(own)) for (const r of COUNTRIES) { const y = +k.slice(0, 4), a = [...(rows[r][y] || Array(12).fill(null))]; a[+k.slice(5) - 1] ??= q[r]; rows[r][y] = a; }
    for (const k of Object.keys(own)) if (c.regions.UK[+k.slice(0, 4)]?.[+k.slice(5) - 1] != null) delete own[k];
    return { key, src, rows, seasons: c.seasons || {}, own: Object.keys(own), given: own, updated: c.updated };
  })();
  series.set(v, { key, value });
  value.catch(() => series.delete(v));
  return value;
}
const ends = (rows) => { const ys = Object.keys(rows).map(Number).sort((a, b) => a - b), a = ys[0], z = ys.filter((y) => rows[y].some((x) => x != null)).pop(); return [id(a, rows[a].findIndex((x) => x != null)), id(z, rows[z].map((x) => x != null).lastIndexOf(true))]; };

/* ── the file ── */
const steps = (f, s) => { const o = new Int16Array(f.length); let was = 0; for (let i = 0; i < f.length; i++) { const q = Math.max(-16000, Math.min(16000, Math.round(f[i] * s))); o[i] = q - was; was = q; } return Buffer.from(o.buffer); };
export function pack(v, head, r) {
  const g = grid(), { ratio } = MAP_VARS[v], scale = { a: ratio ? 1000 : 100, actual: v === 'Rainfall' ? 2 : 100 }, bits = Buffer.alloc(Math.ceil((g.gw * g.gh) / 32) * 4);
  for (const k of g.idx) bits[k >> 3] |= 1 << (k & 7);
  const h = Buffer.from(JSON.stringify({ ...head, scale, n: g.n, grid: { gw: g.gw, gh: g.gh, west: g.head.west, north: g.head.north, cell: g.head.cell } })), pad = Buffer.alloc((4 - (h.length % 4)) % 4, 32), l = Buffer.alloc(4);
  l.writeUInt32LE(h.length + pad.length);
  return Buffer.concat([l, h, pad, bits, steps(r.a, scale.a), ...(r.actual ? [steps(r.actual, scale.actual)] : [])]);
}

const made = new Map();                                       // the last maps asked for, ready to send
async function mapOf(v, y, m, n) {
  const s = await seriesOf(v), key = `${v}|${y}|${m}|${n}|${s.key}`;
  if (made.has(key)) { const hit = made.get(key); made.delete(key); made.set(key, hit); return hit; }
  const places = Object.fromEntries(COUNTRIES.map((c) => [c, standing(v, s.rows[c], s.seasons[c], y, m, n)]));
  if (!places.UK) return null;
  const r = await work({ v, y, m, count: n, src: s.src });
  if (!r) return null;
  const own = periodMonths(y, m, n).map(([a, b]) => id(a, b)).filter((k) => s.own.includes(k));
  const head = { var: v, from: id(y, m), months: n, places, own, detail: r.from.every((x) => x !== 'official') ? 'record' : r.from.every((x) => x === 'official') ? 'official' : 'mixed', updated: s.updated };
  const out = zlib.gzipSync(pack(v, head, r), { level: 6 });
  made.set(key, out);
  while (made.size > 40) made.delete(made.keys().next().value);
  return out;
}

export function mountClimateMap(app, { warm = true } = {}) {
  /* the day record's months are worked out ahead of the first person who asks, one variable after another (a minute or so the first time) */
  if (warm) {
    const ahead = async () => { for (const v of ['Tmean', 'Rainfall', 'Tmax', 'Tmin']) await seriesOf(v).catch(() => {}); };
    setTimeout(ahead, 150e3).unref?.();
    setInterval(ahead, 6 * 3600e3).unref?.();
  }
  app.get('/api/climate/map/about', async (req, res) => {
    try {
      const out = {};
      for (const v of CLIMATE_VARS) { const s = await seriesOf(v), [first, last] = ends(s.rows.UK); out[v] = { first, last, official: ends(s.src.regions.UK)[1], own: s.given }; }
      res.set('Cache-Control', 'public, max-age=1800').json(out);
    } catch (e) { res.status(e.status || 502).json({ error: e.message }); }
  });
  const asked = (req) => { const q = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(req.query.from || '')), n = Number(req.query.months || 1); return q && Number.isInteger(n) && n >= 1 && n <= 12 ? [+q[1], +q[2] - 1, n] : null; };
  const WHAT = { error: 'from=2026-01 and months=1 to 12, please' };
  app.get('/api/climate/map/figures', async (req, res) => {
    const q = asked(req);
    if (!q) return res.status(400).json(WHAT);
    try {
      const out = { own: [] }, months = periodMonths(...q).map(([a, b]) => id(a, b));
      for (const v of CLIMATE_VARS) { const s = await seriesOf(v); out[v] = Object.fromEntries(COUNTRIES.map((c) => [c, standing(v, s.rows[c], s.seasons[c], ...q)])); out.own.push(...s.own.filter((k) => months.includes(k))); }
      out.own = [...new Set(out.own)];
      if (!CLIMATE_VARS.some((v) => out[v].UK)) return res.status(404).json({ error: 'The figures for that are not out yet.' });
      return res.set('Cache-Control', 'public, max-age=1800').json(out);
    } catch (e) { return res.status(e.status || 502).json({ error: e.message }); }
  });
  app.get('/api/climate/map', async (req, res) => {
    const v = CLIMATE_VARS.includes(req.query.var) ? req.query.var : 'Tmean', q = asked(req);
    if (!q) return res.status(400).json(WHAT);
    try {
      const b = await mapOf(v, ...q);
      if (!b) return res.status(404).json({ error: 'The figures for that are not out yet.' });
      res.set({ 'Content-Type': 'application/octet-stream', 'Cache-Control': 'public, max-age=1800', Vary: 'Accept-Encoding' });
      if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) return res.set('Content-Encoding', 'gzip').end(b);
      return res.end(zlib.gunzipSync(b));
    } catch (e) { return res.status(e.status || 502).json({ error: e.message }); }
  });
}
