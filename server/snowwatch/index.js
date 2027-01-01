/**
 * Snow Watch: the chance of each path of one low, from every open ensemble, and the wind and snow it would bring
 * (29 Dec 2026, at the user's request: "auto updating each time there is a new run available").
 *
 *   GET /api/snow-watch                   the newest graphic's numbers (engine.py's latest.json), the snow outlook of each day, the likely scenarios, and
 *                                         what is waited for
 *   GET /api/snow-watch/place?lat=&lon=   every forecast at one place of the British Isles
 *   GET /api/snow-watch/map/…             the detailed maps of the snow and the gusts (fine.js), and /api/snow-watch/at?lat=&lon= what they have for one spot
 *
 * Every three minutes each ensemble's centre is asked whether a newer run has reached the last hour the watch needs
 * (one small request a run). As soon as it has, that run is fetched and the low followed in all its members
 * (engine.py part), and all the ensembles are put together again (engine.py join): the page shows it from then on,
 * with nobody pressing anything. The snow outlook of each day and the likely scenarios are made from the same forecasts
 * (outlook.js, scenarios.js). One run at a time, at low priority, so the maps' own work goes first. What an engine makes is kept in a folder of its number (v3), so
 * that a newer one never reads an older one's.
 *
 * The event (its days, its paths, the runs it takes) is server/snowwatch/event.json. After its last run nothing more is
 * fetched, and the page says that the watch is over.
 *
 * An event of the kind "days" (1 Jan 2027, the user: "focused on the snow risk for Tomorrow and especially Sunday") follows no low: each of its `dates`
 * stands for itself. days.py and days_fine.py put those together in place of engine.py and fine.py, in a folder of their own (d3).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolvePython } from '../python.js';
import { dayOf, detailed } from './fine.js';
import { V as OUTLOOK, inThread as outlookOf } from './outlook.js';
import { V as SCENARIOS, inThread as scenariosOf } from './scenarios.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EVENT = JSON.parse(fs.readFileSync(path.join(HERE, 'event.json'), 'utf8'));
const DATA = process.env.SNOWWATCH_DIR
  || (process.env.PATTERNS_DIR ? path.join(path.dirname(process.env.PATTERNS_DIR), 'snowwatch') : fs.existsSync('D:/') ? 'D:/MyWeatherUK-data/snowwatch' : path.join(HERE, '..', 'data', 'snowwatch'));
const EVERY = 3 * 60e3;
const TIMEOUT = 40 * 60e3;
const HOUR = 3600e3;
const p2 = (n) => String(n).padStart(2, '0');
const p3 = (n) => String(n).padStart(3, '0');
const day = (t) => { const d = new Date(t); return `${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}`; };
const hh = (t) => p2(new Date(t).getUTCHours());
const iso = (t) => `${new Date(t).toISOString().slice(0, 16)}Z`;
const [RUN0, RUN1] = EVENT.runs.map(Date.parse);
const DAYS = EVENT.kind === 'days', ENGINE = DAYS ? 'days.py' : 'engine.py', FINER = DAYS ? 'days_fine.py' : 'fine.py';
const numberIn = (k, file) => Number(new RegExp(`^${k} = (\\d+)`, 'm').exec(fs.readFileSync(path.join(HERE, file), 'utf8'))[1]);
const V = numberIn('V', 'engine.py'), J = numberIn('J', ENGINE);    // what an older engine fetched is fetched again; what it only put together another way (J) is put together again
const DIR = path.join(DATA, `${DAYS ? 'd' : 'v'}${V}`);
const LAST = Math.max(...[EVENT.track, EVENT.totals].filter(Boolean).map((s) => Date.parse(s[1])));       // the last hour that a run must have reached

const GOOGLE = 'https://storage.googleapis.com/ecmwf-open-data', ECAWS = 'https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com';
const MOGREPS = 'https://met-office-global-ensemble-model-data.s3.eu-west-2.amazonaws.com/global-ensemble';
const DWD = 'https://opendata.dwd.de/weather/nwp/v1/m/icon-eu-eps/p';

/* the ensembles: how often they run, how long after its hour a run is usually here (for "expected"), and the files that are
   the last to arrive of what the watch needs. Each inner list is one file with its other addresses: any of them will do. */
export const ENSEMBLES = {
  icon: { name: 'DWD ICON-EPS', every: 6, usual: 4.0, last: (t, s) => [[`${DWD}/PMSL/r/${iso(t).slice(0, 13)}%3A00/e/40/s/PT${p3(s)}H00M.grib2`], [`${DWD}/VMAX_10M/r/${iso(t).slice(0, 13)}%3A00/e/40/s/PT${p3(s)}H00M.grib2`]] },
  gefs: { name: 'NOAA GEFS', every: 6, usual: 5.0, last: (t, s) => [['gep30', 'gep29'].map((m) => `https://noaa-gefs-pds.s3.amazonaws.com/gefs.${day(t)}/${hh(t)}/atmos/pgrb2sp25/${m}.t${hh(t)}z.pgrb2s.0p25.f${p3(s)}.idx`).slice(0, 1), [`https://noaa-gefs-pds.s3.amazonaws.com/gefs.${day(t)}/${hh(t)}/atmos/pgrb2sp25/gec00.t${hh(t)}z.pgrb2s.0p25.f${p3(s)}.idx`]] },
  aigefs: { name: 'NOAA AIGEFS', every: 6, usual: 4.5, last: (t, s) => [0, 30].map((m) => [`https://nomads.ncep.noaa.gov/pub/data/nccf/com/aigefs/prod/aigefs.${day(t)}/${hh(t)}/mem${p3(m)}/model/atmos/grib2/aigefs.t${hh(t)}z.sfc.f${p3(s)}.grib2`]) },
  geps: { name: 'Canadian GEPS', every: 12, usual: 6.0, last: (t, s) => ['PRMSL_MSL_0', 'ASNOW_SFC_0'].map((f) => [`https://dd.weather.gc.ca/${day(t)}/WXO-DD/ensemble/geps/grib2/raw/${hh(t)}/${p3(s)}/CMC_geps-raw_${f}_latlon0p5x0p5_${day(t)}${hh(t)}_P${p3(s)}_allmbrs.grib2`]) },
  aifs: { name: 'ECMWF AIFS ENS', every: 6, usual: 7.0, last: (t, s) => ['cf', 'pf'].map((k) => [GOOGLE, ECAWS].map((h) => `${h}/${day(t)}/${hh(t)}z/aifs-ens/0p25/enfo/${day(t)}${hh(t)}0000-${s}h-enfo-${k}.index`)) },
  ifs: { name: 'ECMWF ENS', every: 6, usual: 8.0, last: (t, s) => ['oper/@-oper-fc', 'enfo/@-enfo-ef'].map((k) => [GOOGLE, ECAWS].map((h) => `${h}/${day(t)}/${hh(t)}z/ifs/0p25/${k.replace('@', `${day(t)}${hh(t)}0000-${s}h`)}.index`)) },
  mogreps: { name: 'Met Office MOGREPS-G', every: 6, usual: 8.0, last: (t, s) => ['pressure_at_mean_sea_level', 'snowfall_accumulation-PT01H', 'wind_gust_at_10m_max-PT01H'].map((f) => { const d = new Date(t), v = new Date(t + s * HOUR); return [`${MOGREPS}/${d.getUTCFullYear()}/${p2(d.getUTCMonth() + 1)}/${p2(d.getUTCDate())}/T${hh(t)}00Z/${day(v)}T${hh(v)}00Z-PT${String(s).padStart(4, '0')}H00M-${f}.nc`]; }) },
};

const later = (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; };

/** The runs of an ensemble that the watch could take at a moment, the newest first: from the first the event allows, and none older than two days. */
export function runsOf(e, now, { first = RUN0, last = RUN1 } = {}) {
  const step = e.every * HOUR, out = [];
  for (let t = Math.floor(Math.min(now, last) / step) * step; t >= first && t > now - 48 * HOUR; t -= step) out.push(t);
  return out;
}

/* is a file there? true, false (the centre says it is not), or null (it could not be asked) */
async function there(url) {
  try {
    const r = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(15e3), headers: { 'User-Agent': 'weather-maps/1.0' } });
    return r.ok ? true : r.status === 404 || r.status === 403 ? false : null;
  } catch { return null; }
}
async function whole(files, ask = there) {
  for (const same of files) {
    let any = false;
    for (const u of same) if (await ask(u) === true) { any = true; break; }
    if (!any) return false;
  }
  return true;
}
/** The newest run of an ensemble that is newer than the one we have and has reached the last hour needed, or null. */
export async function newest(e, have, now, ask = there, span = {}) {
  for (const t of runsOf(e, now, span)) {
    if (have && t <= have) return null;
    if (now - t < (e.usual - 2.5) * HOUR) continue;                     // it has never been here so soon
    if (await whole(e.last(t, Math.round((LAST - t) / HOUR)), ask)) return t;
  }
  return null;
}

/* ── the work ── */
const state = { busy: null, since: null, failed: {}, lastError: null, lastJoin: null };
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const partOf = (id) => { const j = readJson(path.join(DIR, 'parts', `${id}.json`)); return j && j.event === EVENT.id && j.v === V ? j : null; };

function python(args, file = ENGINE) {
  return new Promise((done) => {
    const py = resolvePython();
    let out = '', err = '';
    const p = spawn(py.cmd, ['-X', 'utf8', '-B', path.join(HERE, file), ...args], { windowsHide: true, env: { ...process.env, ...py.env, OMP_NUM_THREADS: '1', OPENBLAS_NUM_THREADS: '1' } });
    try { os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not allowed here: no matter */ }
    const kill = setTimeout(() => { err = 'it took too long and was stopped'; p.kill(); }, TIMEOUT);
    p.stdout.on('data', (d) => { out = (out + d).slice(-4000); });
    p.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    p.on('error', (e) => { clearTimeout(kill); done({ code: 1, out, err: e.message }); });
    p.on('close', (code) => { clearTimeout(kill); done({ code, out: out.trim(), err: err.trim().split(/\r?\n/).pop() }); });
  });
}

async function join() {
  const r = await python(['join', DIR]);
  if (r.code === 0) { state.lastJoin = Date.now(); console.log(`  [snow watch] ${r.out}`); } else { state.lastError = `putting together: ${r.err}`; console.warn(`  [snow watch] ${state.lastError}`); }
  if (r.code === 0) await inWords();
  return r.code === 0;
}
/* what is said of the forecasts as they are now: the snow outlook of every day, and the likely scenarios */
const SAID = [
  { file: 'outlook.json', v: OUTLOOK, make: outlookOf, tell: (o) => `outlook: ${o.days.map((d) => `${d.date} ${d.expected ? d.level : 'nothing'}`).join(', ')}` },
  { file: 'scenarios.json', v: SCENARIOS, make: scenariosOf, needs: 'scenes', tell: (o) => `scenarios: ${o.list.map((s) => `${s.id} ${s.pct} %${s.trend ? ` ${s.trend}` : ''}`).join(', ')}` },
];
async function inWords() {
  const days = readJson(path.join(DIR, 'days.json'));
  if (!days || days.event !== EVENT.id) return;
  for (const { file, v, make, needs, tell } of SAID) {
    const f = path.join(DIR, file), had = readJson(f);
    if ((had?.v === v && had.updated === days.updated) || (needs && !days[needs])) continue;
    try {
      const o = await make(days);
      fs.writeFileSync(`${f}.tmp`, JSON.stringify(o));
      fs.renameSync(`${f}.tmp`, f);
      console.log(`  [snow watch] ${tell(o)}`);
    } catch (e) {
      state.lastError = `${file}: ${e.message}`;
      console.warn(`  [snow watch] ${state.lastError}`);
    }
  }
}

/* the detailed maps: the Met Office's UK ensemble, the UKV, ICON-EU and these ensembles on squares of 500 m */
const FINE = detailed({ dir: DIR, event: EVENT.id, first: RUN0, last: DAYS ? RUN1 - HOUR : RUN1, end: Date.parse(EVENT.totals[1]), places: EVENT.places, file: FINER, run: (args) => python(args, FINER), whole, state,
  say: (s, bad = false) => (bad ? console.warn : console.log)(`  [snow watch] ${s}`) });
/** What the detailed maps have for a place (the page of a place's weather asks too), or null where or while there is nothing. Of a watch of days: every day's
    numbers (`days`), and as its own those of the day that matters most there of the ones not over yet (fine.js, dayOf). */
export const snowWatchAt = async (lat, lon) => { try { const now = Date.now(), v = now < Date.parse(EVENT.ends) ? await FINE.at(lat, lon) : null; return v?.days ? dayOf(v, now) : v; } catch { return null; } };
export const WATCHED = { name: EVENT.name, from: Date.parse(EVENT.totals[0]), to: Date.parse(EVENT.totals[1]) };

let looking = false;
async function look() {
  if (looking) return;
  looking = true;
  try {
    const now = Date.now();
    for (const [id, e] of Object.entries(ENSEMBLES)) {
      if (DAYS && id === 'aigefs') continue;                             // it gives the lows alone, no snow
      const had = partOf(id);
      const t = await newest(e, had ? Date.parse(had.run) : 0, now);
      if (!t) continue;
      const key = `${id} ${iso(t)}`, bad = state.failed[key];
      if (bad && (bad.n >= 6 || now - bad.at < 9 * 60e3 * bad.n)) continue;      // it went wrong: again after a while, not for ever
      Object.assign(state, { busy: { id, run: iso(t) }, since: Date.now() });
      const r = await python(['part', DIR, id, iso(t)]);
      Object.assign(state, { busy: null, since: null });
      if (r.code === 0) {
        delete state.failed[key];
        console.log(`  [snow watch] ${e.name} ${iso(t)}: ${Math.round((Date.now() - now) / 1000)} s`);
        await join();
      } else {
        state.failed[key] = { n: (bad?.n || 0) + 1, at: Date.now() };
        state.lastError = `${e.name} ${iso(t)}: ${r.err}`;
        console.warn(`  [snow watch] ${state.lastError}`);
      }
    }
    if (readJson(path.join(DIR, 'latest.json'))?.j !== J && Object.keys(ENSEMBLES).some(partOf)) await join();      // none yet, or put together another way
    else await inWords();                                                // where it was not made with its numbers, or is made another way now
    await FINE.look(Date.now());
  } catch (e) {
    state.lastError = e.message;
    console.warn('  [snow watch]', e.message);
  } finally {
    looking = false;
  }
}

/* ── the answer ── */
const kept = {};                                                      // by file: { mtime, text, j }
/* a file of the engine's as it is now, read again when it has changed */
function fileOf(name) {
  const f = path.join(DIR, name);
  let st;
  try { st = fs.statSync(f); } catch { return null; }
  if (kept[name]?.mtime === st.mtimeMs) return kept[name];
  try {
    const text = fs.readFileSync(f, 'utf8'), j = JSON.parse(text);
    if (j.event?.id === EVENT.id || j.event === EVENT.id) kept[name] = { mtime: st.mtimeMs, text, j };
  } catch { /* being written: the last one serves */ }
  return kept[name] || null;
}
const latest = () => fileOf('latest.json');

/* ── one place ── */
/** Where a place is on the engine's cells: [[its row in the file, what it counts for]], or null when none is near. */
export function cellsRound({ grid: { lat0, lon0, d, ny, nx }, cells }, lat, lon) {
  const y = (lat0 - lat) / d, x = (lon - lon0) / d, j = Math.floor(y), i = Math.floor(x), out = [];
  for (const [jj, ii, w] of [[j, i, (1 - y + j) * (1 - x + i)], [j, i + 1, (1 - y + j) * (x - i)], [j + 1, i, (y - j) * (1 - x + i)], [j + 1, i + 1, (y - j) * (x - i)]]) {
    const k = w > 1e-9 && jj >= 0 && jj < ny && ii >= 0 && ii < nx ? cells.indexOf(jj * nx + ii) : -1;
    if (k >= 0) out.push([k, w]);
  }
  const sum = out.reduce((s, [, w]) => s + w, 0);
  return sum > 0.5 ? out.map(([k, w]) => [k, w / sum]) : null;       // more than half of it the sea of a map's edge: not on this map
}
/** Every forecast at a place, from the cells round it. `rows`: [{ w, a (Int16Array: forecast after forecast, the values of `of`) }]. Of a watch of days each day by itself. */
export function placeOf(meta, rows, lat, lon) {
  if (meta.dates) return { updated: meta.updated, lat, lon, days: meta.dates.map((date, d) => ({ date, ...placeIn({ ...meta, hours: meta.hours.slice(4 * d, 4 * d + 4) }, rows, d) })) };
  return { updated: meta.updated, lat, lon, ...placeIn(meta, rows) };
}
function placeIn(meta, rows, d = null) {
  const { of, forecasts: n } = meta, hours = d == null ? meta.hours.slice(0, -1) : meta.hours, from6 = d == null ? 0 : 4 * d, many = of.reduce((s, [, m]) => s + m, 0), at = {};
  let from = 0;
  for (const [k, m, one] of of) { at[k] = { from, m, one }; from += m; }
  const value = (k, f, q = 0) => {
    let s = 0;
    for (const { w, a } of rows) { const v = a[f * many + at[k].from + q]; if (v === -32768) return null; s += v * w; }
    return s * at[k].one;
  };
  const every = (k, put, q = 0) => Array.from({ length: n }, (_, f) => { const v = value(k, f, q); return v == null ? null : put(v); });
  const share = (a, yes) => { const got = a.filter((v) => v != null); return got.length ? Math.round((100 * got.filter(yes).length) / got.length) : null; };
  const tenth = (v) => Math.round(v * 10) / 10, middle = (a) => { const got = a.filter((v) => v != null).sort((p, q) => p - q); return got.length ? [0.1, 0.5, 0.9].map((q) => tenth(got[Math.round(q * (got.length - 1))])) : null; };
  const now = (a) => share(a, (v) => v >= 0.95), all = { snow: every('snow', tenth, d || 0), rain: every('rain', Math.round, d || 0), ice: every('ice', Math.round, d || 0), gust: every('gust', Math.round, d || 0) };
  return {
    ...all,
    /* the six hours one by one: in how many of the forecasts snow falls, rain falls, it is icy, or gusts reach 50 mph; and the temperature as they begin */
    six: hours.map((h, i) => [h, i + from6]).map(([h, q]) => ({ at: h, snow: share(every('fall', tenth, q), (v) => v >= 0.2), rain: share(every('rain6', tenth, q), (v) => v >= 0.5), ice: share(every('ice6', Math.round, q), (v) => v >= 1), gust: share(every('gust6', Math.round, q), (v) => v >= 50),
      lying: share(every('deep', tenth, d == null ? q + 1 : q), (v) => v >= 0.95), t: middle(every('t2', tenth, q)) })),
    /* the chance at every update: from the cells' own chances; the newest is the one above, so that both say the same */
    history: (meta.history || []).map((x) => ({ at: x.at, pct: x.at === meta.updated ? now(all.snow) : Math.round(rows.reduce((s, { w, k }) => s + (d == null ? x.cells : x.cells[d])[k] * w, 0)) })),
  };
}
/* the file is read where the place is, and nowhere else */
async function place(lat, lon) {
  const meta = fileOf('cells.json')?.j;
  if (!meta) return { status: 503, error: 'The forecasts are being put together: back in a few minutes.' };
  const round = cellsRound(meta, lat, lon);
  if (!round) return { status: 404, error: 'Snow Watch covers the UK and Ireland.' };
  const size = meta.forecasts * meta.of.reduce((s, [, m]) => s + m, 0), fh = await fs.promises.open(path.join(DIR, meta.file), 'r');
  try {
    const rows = await Promise.all(round.map(async ([k, w]) => { const b = Buffer.alloc(size * 2); await fh.read(b, 0, b.length, k * size * 2); return { k, w, a: new Int16Array(b.buffer, b.byteOffset, size) }; }));
    const body = placeOf(meta, rows, lat, lon), fine = await FINE.at(lat, lon).catch(() => null);
    return { status: 200, body: body.days ? { ...body, days: body.days.map((x) => ({ ...x, fine: fine?.days?.find((q) => q.date === x.date) || null })) } : { ...body, fine } };
  } finally { await fh.close(); }
}

/** What the page says about the next runs: which are being worked through, and when each is usually here. */
export function waiting(now, parts, busy, { first = RUN0, last = RUN1 } = {}) {
  const next = Object.entries(ENSEMBLES).filter(([id]) => !(DAYS && id === 'aigefs')).map(([id, e]) => {
    const had = parts[id] ? Date.parse(parts[id].run) : 0, step = e.every * HOUR;
    const t = had ? had + step : Math.floor(now / step) * step;
    const run = busy?.id === id ? Date.parse(busy.run) : t;
    return run > last || run < first ? null : { id, name: e.name, run: iso(run), at: iso(run + e.usual * HOUR), busy: busy?.id === id };
  }).filter(Boolean).sort((a, b) => b.busy - a.busy || Date.parse(a.at) - Date.parse(b.at));
  return { over: now > Date.parse(EVENT.ends), last: iso(last), next };
}

export const snowWatchHealth = () => ({ updated: latest()?.j.updated || null, busy: state.busy, error: state.lastError, ends: EVENT.ends, lastRun: EVENT.runs[1] });

let packed = { key: null, gz: null };                                // the answer, packed once a minute at most and not for every visitor
export function mountSnowWatch(app) {
  app.get('/api/snow-watch', async (req, res) => {
    const l = latest(), o = fileOf('outlook.json'), s = fileOf('scenarios.json'), key = `${l?.mtime} ${o?.mtime} ${s?.mtime} ${FINE.stamp()} ${state.busy?.id} ${state.busy?.run} ${Math.floor(Date.now() / 60e3)}`;
    if (packed.key !== key) {
      const parts = Object.fromEntries(Object.keys(ENSEMBLES).map((id) => [id, partOf(id)])), fine = await FINE.text().catch(() => 'null');
      packed = { key, gz: zlib.gzipSync(`{"wait":${JSON.stringify(waiting(Date.now(), parts, state.busy))},"watch":${l ? l.text : 'null'},"outlook":${o ? o.text : 'null'},"scenarios":${s ? s.text : 'null'},"fine":${fine}}`) };
    }
    res.set('Cache-Control', 'no-cache');
    res.set('Vary', 'Accept-Encoding');
    res.type('application/json');
    if (!/\bgzip\b/.test(req.get('accept-encoding') || '')) return res.send(zlib.gunzipSync(packed.gz).toString('utf8'));
    res.set('Content-Encoding', 'gzip');
    return res.send(packed.gz);
  });
  app.get('/api/snow-watch/map/:stamp/:layer', async (req, res) => {
    const { stamp, layer } = req.params;
    if (!/^\d{8}T\d{6}Z$/.test(stamp) || !/^[a-z_0-9]{1,20}$/.test(layer)) return res.status(400).json({ error: 'Which map?' });
    try {
      const gz = await FINE.layer(stamp, layer);
      if (!gz) return res.status(404).set('Cache-Control', 'no-store').json({ error: 'That map has been replaced by a newer one.' });
      res.set('Cache-Control', 'public, max-age=86400, immutable');
      res.set('Vary', 'Accept-Encoding');
      res.type('application/octet-stream');
      if (!/\bgzip\b/.test(req.get('accept-encoding') || '')) return res.send(zlib.gunzipSync(gz));
      res.set('Content-Encoding', 'gzip');
      return res.send(gz);
    } catch (e) {
      console.warn('  [snow watch] map:', e.message);
      return res.status(503).json({ error: 'The map could not be read just now.' });
    }
  });
  app.get('/api/snow-watch/at', async (req, res) => {
    const [lat, lon] = ['lat', 'lon'].map((k) => Number(String(req.query[k] ?? '').slice(0, 12) || NaN));
    res.set('Cache-Control', 'no-cache');
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return res.status(400).json({ error: 'Which place? lat and lon are needed.' });
    const v = await snowWatchAt(lat, lon);
    return v ? res.json(v) : res.status(404).json({ error: 'There is nothing for this place.' });
  });
  app.get('/api/snow-watch/place', async (req, res) => {
    const [lat, lon] = ['lat', 'lon'].map((k) => Number(String(req.query[k] ?? '').slice(0, 12) || NaN));
    res.set('Cache-Control', 'no-cache');
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return res.status(400).json({ error: 'Which place? lat and lon are needed.' });
    try {
      const r = await place(lat, lon);
      return res.status(r.status).json(r.body || { error: r.error });
    } catch (e) {
      console.warn('  [snow watch] place:', e.message);
      return res.status(503).json({ error: 'The forecasts are being put together: back in a few minutes.' });
    }
  });
  if (process.env.SNOWWATCH_OFF === '1') return;
  try { fs.mkdirSync(path.join(DIR, 'parts'), { recursive: true }); } catch (e) {        // no place for it: the site goes on without the watch
    state.lastError = e.message;
    console.warn('  [snow watch] off:', e.message);
    return;
  }
  later(function round() { look().finally(() => { if (Date.now() < LAST) later(round, EVERY); }); }, 60e3);
}
