/**
 * Snow Watch's detailed maps, on squares of 500 m (30 Dec 2026, at the user's request: "a detailed map for wind gust strengths and how much snow will fall"; "the
 * 1cm or more map is inaccurate"). fine.py makes them; here is when it does so, and what it made as the page and a place ask for it.
 *
 *   GET /api/snow-watch/map/<stamp>/<layer>   one layer, a byte for each land square (its unit and its steps are in `fine` of /api/snow-watch)
 *
 * The Met Office's UK ensemble has a new run every hour with three forecasts, whole about two and three quarter hours after its hour. The twelve newest
 * count. They are fetched one at a time in index.js's turn, and the maps are put together again after each new one.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { projection } from '../../src/lib/modelGrids.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), GEO = path.join(HERE, '..', '..', 'public', 'geo');
const HOUR = 3600e3, gzip = promisify(zlib.gzip);
const numberIn = (k, file) => Number(new RegExp(`^${k} = (\\d+)`, 'm').exec(fs.readFileSync(path.join(HERE, file), 'utf8'))[1]), RUNS = numberIn('RUNS', 'fine.py');
const BASE = 'https://met-office-uk-ensemble-model-data.s3.eu-west-2.amazonaws.com/uk-ensemble', REACH = 126 * HOUR, WHOLE = 2.6 * HOUR;
const FIELDS = ['snow_depth_water_equivalent', 'temperature_at_screen_level', 'wind_gust_at_10m_max-PT01H', 'snowfall_accumulation-PT01H'];
const tag = (t) => `${new Date(t).toISOString().slice(0, 16).replace(/[-:]/g, '')}Z`;
const iso = (t) => `${new Date(t).toISOString().slice(0, 16)}Z`;

/** The runs of the UK ensemble that count at a moment, the newest first: the last twelve that can be here and reach the end of the days counted. */
export function ukRuns(now, { first, last, end }) {
  const out = [];
  for (let t = Math.floor(Math.min(now - WHOLE, last) / HOUR) * HOUR; t >= first && t + REACH >= end && out.length < RUNS; t -= HOUR) out.push(t);
  return out;
}
/** The files of a run that are the last to come. */
export const ukLast = (t, end) => FIELDS.map((f) => [`${BASE}/${iso(t).slice(0, 10).replace(/-/g, '/')}/T${iso(t).slice(11, 13)}00Z/${tag(end)}-PT${String(Math.round((end - t) / HOUR)).padStart(4, '0')}H00M-${f}.nc`]);

/* ── the squares ── */
/* which of them are land: how many of sea, of land, of sea … in turn, row after row from the north-west (public/geo/isles-land.bin, as src/lib/snowFine.js) */
export const SQ = { x0: -567000, yt: 691000, nx: 1804, ny: 2704, d: 500 };
let land = null;
function squares() {
  if (land) return land;
  const b = fs.readFileSync(path.join(GEO, 'isles-land.bin')), runs = new Uint16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  const start = new Uint32Array(runs.length + 1), before = new Uint32Array(runs.length + 1);
  runs.forEach((n, i) => { start[i + 1] = start[i] + n; before[i + 1] = before[i] + (i % 2 ? n : 0); });
  land = { start, before, n: before.at(-1) };
  return land;
}
function numberOf(p) {
  const { start, before } = squares();
  let a = 0, b = start.length - 1;
  while (b - a > 1) { const m = (a + b) >> 1; if (start[m] <= p) a = m; else b = m; }
  return a % 2 ? before[a] + p - start[a] : -1;
}
/** The number in the file of the land square a place is on, or of the nearest within 3 km; -1 without one. */
export function squareAt(lat, lon) {
  const [x, y] = projection('uk').fwd(lon, lat), i0 = Math.floor((x - SQ.x0) / SQ.d), j0 = Math.floor((SQ.yt - y) / SQ.d);
  let best = -1, far = 1e9;
  for (let r = 0; r <= 6 && best < 0; r += 1) {
    for (let j = j0 - r; j <= j0 + r; j += 1) for (let i = i0 - r; i <= i0 + r; i += 1) {
      if (Math.max(Math.abs(i - i0), Math.abs(j - j0)) !== r || i < 0 || j < 0 || i >= SQ.nx || j >= SQ.ny) continue;
      const k = numberOf(j * SQ.nx + i), d = (i - i0) ** 2 + (j - j0) ** 2;
      if (k >= 0 && d < far) { best = k; far = d; }
    }
  }
  return best;
}

/** What the maps have at a square: its bytes, layer after layer, as numbers with their units taken off. */
export function valuesOf(meta, bytes) {
  const v = Object.fromEntries(meta.layers.map((l, i) => [l.id, bytes[i] === 255 ? null : l.unit === 'cm' ? meta.cm[bytes[i]] ?? null : l.unit === 'risk' ? bytes[i] / 36 : bytes[i]]));
  const t0 = Date.parse(meta.from_), at = (h) => (h == null ? null : new Date(t0 + h * HOUR).toISOString());
  return {
    updated: meta.updated, snow: v.snow, most: v.snow_most, p1: v.snow_1, p5: v.snow_5, p10: v.snow_10, gust: v.gust, gustMost: v.gust_most, g50: v.gust_50, g60: v.gust_60, g70: v.gust_70,
    from: at(v.first), to: at(v.last), storm: v.storms ?? null,
  };
}

/** The same of a watch of days (days_fine.py), whose layers are each day's own (d0_snow, d1_snow …): { updated, days: [{ date, snow, most, p1, p5, p10, from, to, when }] },
    `when` the chance that snow falls in each three hours of the day. */
export function daysOf(meta, bytes) {
  const t0 = Date.parse(meta.from_), at = (h) => (h == null ? null : new Date(t0 + h * HOUR).toISOString());
  return { updated: meta.updated, days: meta.days.map(({ date }, d) => {
    const v = {};
    meta.layers.forEach((l, i) => { if (l.day === d) v[l.id.slice(`d${d}_`.length)] = bytes[i] === 255 ? null : l.unit === 'cm' ? meta.cm[bytes[i]] ?? null : bytes[i]; });
    return { date, snow: v.snow, most: v.snow_most, p1: v.snow_1, p5: v.snow_5, p10: v.snow_10, from: at(v.first), to: at(v.last), when: Array.from({ length: 8 }, (_, q) => v[`fall_${q}`]) };
  }) };
}
/** Such a place with one day's numbers as its own: the likeliest of the days not over yet, the later of two that are alike. */
export function dayOf(v, now) {
  const left = v.days.filter((x) => now < Date.parse(`${x.date}T00:00:00Z`) + 24 * HOUR && x.p1 != null);
  const one = left.reduce((a, x) => (!a || x.p1 >= a.p1 ? x : a), null);
  return one ? { updated: v.updated, ...one, days: left } : null;
}

/** Everything about the detailed maps of one watch. `run(args)`: its engine with them (`file`: fine.py, or days_fine.py for a watch of days); `whole(files)`: are they all there? */
export function detailed({ dir, event, first, last, end, places, file: engine = 'fine.py', run, whole, state, say }) {
  const F = numberIn('F', engine), file = path.join(dir, 'fine.json'), uk = path.join(dir, 'uk'), failed = {};
  let had = null;
  /* its numbers as they are now; those of another event, or made another way, do not count */
  function meta() {
    let st;
    try { st = fs.statSync(file); } catch { return null; }
    if (had?.mtime === st.mtimeMs) return had.j;
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (j.event !== event || j.v !== F || !fs.existsSync(path.join(dir, j.file))) return had?.j || null;
      had = { mtime: st.mtimeMs, j, stamp: /^fine-(\w+)\.bin$/.exec(j.file)[1] };
    } catch { /* being written: the last one serves */ }
    return had?.j || null;
  }
  async function at(lat, lon) {
    const m = meta(), k = m ? squareAt(lat, lon) : -1;
    if (k < 0) return null;
    const fh = await fs.promises.open(path.join(dir, m.file), 'r'), n = squares().n, b = Buffer.alloc(m.layers.length);
    try { await Promise.all(m.layers.map((_, i) => fh.read(b, i, 1, i * n + k))); } finally { await fh.close(); }
    return m.kind === 'days' ? daysOf(m, b) : valuesOf(m, b);
  }
  /* what the page needs of it, with the towns' values */
  let page = { of: null, text: 'null' };
  async function text() {
    const m = meta();
    if (!m) return 'null';
    if (page.of !== had.stamp) {
      const towns = Object.fromEntries((await Promise.all(places.map(async ([name, lat, lon]) => [name, await at(lat, lon)]))).filter(([, v]) => v).map(([name, { updated, ...v }]) => [name, v]));
      page = { of: had.stamp, text: JSON.stringify({ stamp: had.stamp, ...m, file: undefined, towns }) };
    }
    return page.text;
  }
  const layers = new Map();                                          // the last ones asked for, packed
  async function layer(stamp, id) {
    const m = meta(), name = `fine-${stamp}.bin`, f = path.join(dir, name), i = m ? m.layers.findIndex((l) => l.id === id) : -1;
    if (i < 0 || !fs.existsSync(f)) return null;
    const key = `${stamp} ${id}`;
    if (!layers.has(key)) {
      layers.set(key, (async () => {
        const n = squares().n, b = Buffer.alloc(n), fh = await fs.promises.open(f, 'r');
        try { if ((await fh.read(b, 0, n, i * n)).bytesRead !== n) throw new Error('not whole'); } finally { await fh.close(); }
        return gzip(b, { level: 6 });
      })());
      layers.get(key).catch(() => layers.delete(key));
      while (layers.size > 24) layers.delete(layers.keys().next().value);
    }
    return layers.get(key);
  }

  const have = (t) => fs.existsSync(path.join(uk, `${tag(t)}.npz`));
  let since = 0;                                                     // runs fetched since the maps were put together
  /** A turn: the newest run of the UK ensemble that is missing, and the maps when they are due. */
  async function look(now) {
    const runs = ukRuns(now, { first, last, end }), missing = runs.filter((t) => !have(t) && !(failed[t] && (failed[t].n >= 5 || now - failed[t].at < 8 * 60e3 * failed[t].n)));
    let took = null;
    for (const t of missing) {
      if (!(await whole(ukLast(t, end)))) continue;
      Object.assign(state, { busy: { id: 'uk', run: iso(t) }, since: Date.now() });
      const r = await run(['part', dir, iso(t)]);
      Object.assign(state, { busy: null, since: null });
      if (r.code === 0) { delete failed[t]; since += 1; took = t; say(r.out); } else { failed[t] = { n: (failed[t]?.n || 0) + 1, at: Date.now() }; state.lastError = `MOGREPS-UK ${iso(t)}: ${r.err}`; say(state.lastError, true); }
      break;
    }
    const m = meta(), left = missing.filter((t) => t !== took).length, age = m ? now - Date.parse(m.updated) : Infinity;
    let newer = false;
    try { newer = fs.statSync(path.join(dir, 'latest.json')).mtimeMs > fs.statSync(file).mtimeMs; } catch { /* the one or the other is not there */ }
    /* put together: with a new run when no more are waiting (or after every fourth of them), and when a global ensemble came in and no run of the UK's did */
    if (!runs.some(have) || !((since && (!left || since >= 4 || !m)) || !m || (newer && age > 20 * 60e3))) return;
    const r = await run(['join', dir]);
    if (r.code === 0) { since = 0; say(r.out); } else { state.lastError = `the detailed maps: ${r.err}`; say(state.lastError, true); }
  }
  return { meta, at, text, layer, look, stamp: () => (meta() ? had.stamp : null) };
}
