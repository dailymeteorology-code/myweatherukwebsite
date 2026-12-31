/**
 * The storm tracker: where a named storm is, seen from above and by the radar, every ten minutes (30 Dec 2026, the user: "add a live tracker of Storm
 * Eric. It should follow the storm when it moves, with live satellite photos, updating in real time and the same with radar or precip overlay").
 *
 *   GET /api/storm-tracker                        the storm, its track (hour by hour, gone and to come) and the pictures there are
 *   GET /api/storm-tracker/sat/<time>.webp        the satellite's picture round the storm
 *   GET /api/storm-tracker/wide/<time>.webp       the same over the North Atlantic, the UK and Europe, for the last six hours
 *   GET /api/storm-tracker/rain/<time>.png        what is falling there (codes, see pictures.py)
 *   GET /api/storm-tracker/lines/<hour>.json      the isobars of an hour
 *   GET /api/storm-tracker/field/<hour>.json      the pressure they are drawn from, for a map on which they move
 *   GET /api/storm-tracker/models                 the storm's track in every run of nine models, and how far each has been from the real one (models.py)
 *
 * The place comes from the newest runs of the Met Office's, ECMWF's and NOAA's global models and the forecast from DWD's ICON (track.py), each looked for
 * every three minutes; the
 * instruments round the storm say where its centre really is (measured.py, every ten minutes: the models had it too far north on 31 Dec 2026); the
 * pictures are asked for as soon as the satellite's next one can be there (pictures.py). The storm is storm.json; when it is over nothing more is
 * fetched and the last days stay to be looked at.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolvePython } from '../python.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const STORM = JSON.parse(fs.readFileSync(path.join(HERE, 'storm.json'), 'utf8'));
const MODELDATA = process.env.MODELDATA_DIR || (fs.existsSync('D:/') ? 'D:/MyWeatherUK-data/modeldata' : path.join(HERE, '..', 'data', 'modeldata'));
const DIR = process.env.STORMTRACKER_DIR
  || (process.env.PATTERNS_DIR ? path.join(path.dirname(process.env.PATTERNS_DIR), 'stormtracker') : fs.existsSync('D:/') ? 'D:/MyWeatherUK-data/stormtracker' : path.join(HERE, '..', 'data', 'stormtracker'));
const MIN = 60e3, HOUR = 3600e3, FROM = Date.parse(STORM.from), UNTIL = Date.parse(STORM.until);
const p2 = (n) => String(n).padStart(2, '0'), pn = (n, k) => String(n).padStart(k, '0');
const iso = (t) => `${new Date(t).toISOString().slice(0, 16)}Z`, tight = (t) => iso(t).replace(/[-:]/g, '');
const day = (t) => iso(t).slice(0, 10).replace(/-/g, ''), hh = (t) => p2(new Date(t).getUTCHours());

/* the models, the one that is fetched soonest first: how long after its hour a run can be here at the soonest, and the file that is the last to come of what is wanted, at its addresses */
export const MODELS = {
  ec: { step: 3, soonest: 5.5, last: (t, h) => ['https://storage.googleapis.com/ecmwf-open-data', 'https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com']
    .map((b) => `${b}/${day(t)}/${hh(t)}z/ifs/0p25/oper/${day(t)}${hh(t)}0000-${h}h-oper-fc.index`) },
  gfs: { step: 1, soonest: 3, last: (t, h) => ['https://storage.googleapis.com/global-forecast-system', 'https://noaa-gfs-bdp-pds.s3.amazonaws.com']
    .map((b) => `${b}/gfs.${day(t)}/${hh(t)}/atmos/gfs.t${hh(t)}z.pgrb2.0p25.f${pn(h, 3)}.idx`) },
  mo: { step: 3, soonest: 2.5, last: (t, h) => [`https://met-office-atmospheric-model-data.s3.eu-west-2.amazonaws.com/global-deterministic-10km/${tight(t)}/${tight(t + h * HOUR)}-PT${pn(h, 4)}H00M-wind_gust_at_10m.nc`] },
  /* the forecast of the storm: its hours to come are this model's newest run (track.py) */
  icon: { step: 3, soonest: 2.5, last: (t, h) => [`https://opendata.dwd.de/weather/nwp/v1/m/icon/p/VMAX_10M/r/${iso(t).slice(0, 13)}%3A00/s/PT${pn(h, 3)}H00M.grib2`] }
};
/** The last hour of a run that is wanted: to the storm's end, three days at the most, on one of the model's steps. */
export const reach = (step, t, until = UNTIL) => Math.max(0, Math.floor(Math.min(72, (until - t) / HOUR) / step) * step);

async function there(url) {
  try { return (await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(15e3), headers: { 'User-Agent': 'weather-maps/1.0' } })).ok; } catch { return false; }
}
/** The newest run of a model that is whole and newer than the one there is, or null. */
export async function newer(m, had, now, ask = there, until = UNTIL) {
  for (let t = Math.floor(now / (6 * HOUR)) * 6 * HOUR; t > now - 24 * HOUR && t > had; t -= 6 * HOUR) {
    if (now - t < m.soonest * HOUR || t >= until - 9 * HOUR) continue;
    for (const u of m.last(t, reach(m.step, t, until))) if (await ask(u)) return t;
  }
  return null;
}

/* the forecasts that are held against the real track (models.py): the runs of 00 and 12 UTC since a day before the storm, and each model's newest.
   `last`: what comes last of what is wanted of a run, at its addresses, or files of Model Data's here */
const EC = ['https://storage.googleapis.com/ecmwf-open-data', 'https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com'];
const ecmwf = (kind) => (t, h) => EC.map((b) => `${b}/${day(t)}/${hh(t)}z/${kind}/0p25/oper/${day(t)}${hh(t)}0000-${h}h-oper-fc.index`);
const frames = (model) => (t, h) => Array.from({ length: Math.floor(h / 3) + 1 }, (_, k) => path.join(MODELDATA, 'frames_eu', model, tight(t), 'mslp', `${k * 3}.bin`));
export const FORECASTS = {
  mwuk: { step: 3, soonest: 3, files: frames('mix_eu') },
  ec: { step: 3, soonest: 5.5, last: ecmwf('ifs') },
  aifs: { step: 6, soonest: 5, last: ecmwf('aifs-single') },
  mo: { step: 3, soonest: 2.5, most: (t) => (new Date(t).getUTCHours() % 12 ? 66 : 102), last: (t, h) => [`https://met-office-atmospheric-model-data.s3.eu-west-2.amazonaws.com/global-deterministic-10km/${tight(t)}/${tight(t + h * HOUR)}-PT${pn(h, 4)}H00M-pressure_at_mean_sea_level.nc`] },
  gfs: { step: 3, soonest: 3, last: MODELS.gfs.last },
  aigfs: { step: 6, soonest: 3.5, last: (t, h) => [`https://nomads.ncep.noaa.gov/pub/data/nccf/com/aigfs/v1.1/aigfs.${day(t)}/${hh(t)}/model/atmos/grib2/aigfs.t${hh(t)}z.sfc.f${pn(h, 3)}.grib2.idx`] },
  icon: { step: 3, soonest: 2.5, last: (t, h) => [`https://opendata.dwd.de/weather/nwp/v1/m/icon/p/PMSL/r/${iso(t).slice(0, 13)}%3A00/s/PT${pn(h, 3)}H00M.grib2`], files: frames('icon_europe') },
  arpege: { step: 3, soonest: 3.5, last: (t, h) => [`https://meteofrance-pnt.s3.rbx.io.cloud.ovh.net/pnt/${iso(t).slice(0, 13)}:00:00Z/arpege/025/SP1/arpege__025__SP1__${h <= 24 ? '000H024H' : h <= 48 ? '025H048H' : h <= 72 ? '049H072H' : '073H102H'}__${iso(t).slice(0, 13)}:00:00Z.grib2`] },
  gdps: { step: 3, soonest: 4, every: 12, last: (t, h) => [`https://dd.weather.gc.ca/${day(t)}/WXO-DD/model_gdps/15km/${hh(t)}/${pn(h, 3)}/${day(t)}T${hh(t)}Z_MSC_GDPS_Pressure_MSL_LatLon0.15_PT${pn(h, 3)}H.grib2`] }
};
/** The last hour of a run that is held against the storm. */
export const farthest = (m, t, until = UNTIL) => Math.floor(Math.min(m.most?.(t) ?? 102, (until - t) / HOUR) / m.step) * m.step;
/** The runs of a model that are wanted and not here, the newest first: 00 and 12 UTC since a day before the storm's first hour, and of the others only one newer than all there is. */
export function wanted(m, have, now, from = FROM, until = UNTIL) {
  const out = [], top = Math.max(0, ...have);
  for (let t = Math.floor(now / (6 * HOUR)) * 6 * HOUR; t >= from - 30 * HOUR && t > now - 72 * HOUR; t -= 6 * HOUR) {
    const main = new Date(t).getUTCHours() % 12 === 0;
    if (have.includes(t) || now - t < m.soonest * HOUR || t > until - 9 * HOUR || (!main && (m.every === 12 || t < top || out.length))) continue;
    out.push(t);
  }
  return out;
}

/* ── the work ── */
const state = { failed: {}, error: null, joined: 0 };
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const say = (s, bad) => (bad ? console.warn : console.log)(`  [storm tracker] ${s}`);
function python(file, args, limit) {
  return new Promise((done) => {
    const py = resolvePython();
    let out = '', err = '';
    const p = spawn(py.cmd, ['-X', 'utf8', '-B', path.join(HERE, file), ...args], { windowsHide: true, env: { ...process.env, ...py.env, OMP_NUM_THREADS: '1', OPENBLAS_NUM_THREADS: '1' } });
    try { os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not allowed here: no matter */ }
    const kill = setTimeout(() => { err = 'it took too long and was stopped'; p.kill(); }, limit);
    p.stdout.on('data', (d) => { out = (out + d).slice(-4000); });
    p.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    p.on('error', (e) => { clearTimeout(kill); done({ ok: false, out, err: e.message }); });
    p.on('close', (code) => { clearTimeout(kill); done({ ok: code === 0, out: out.trim(), err: err.trim().split(/\r?\n/).pop() }); });
  });
}
const hadRun = (id) => {
  try { return Math.max(0, ...fs.readdirSync(path.join(DIR, 'runs')).filter((f) => f.startsWith(`${id}-`) && f.endsWith('.json')).map((f) => { const m = /-(\d{4})(\d\d)(\d\d)T(\d\d)Z/.exec(f); return Date.UTC(m[1], m[2] - 1, m[3], m[4]); })); } catch { return 0; }
};
async function join() {
  const r = await python('track.py', ['join', DIR], 5 * MIN);
  if (r.ok) state.joined = Math.floor(Date.now() / HOUR); else state.error = `track: ${r.err}`;
  say(r.ok ? r.out : state.error, !r.ok);
}
async function lookAtRuns() {
  if (!fs.existsSync(path.join(DIR, 'track.json')) && Object.keys(MODELS).some(hadRun)) await join();     // stopped half way last time: with what there is
  for (const [id, m] of Object.entries(MODELS)) {
    const now = Date.now(), t = await newer(m, hadRun(id), now);
    if (!t) continue;
    const key = `${id} ${iso(t)}`, bad = state.failed[key];
    if (bad && (bad.n >= 5 || now - bad.at < 5 * MIN * bad.n)) continue;                 // it went wrong: again after a while, not for ever
    const r = await python('track.py', ['run', DIR, id, iso(t)], 15 * MIN);
    if (r.ok) { delete state.failed[key]; say(`${r.out}, ${Math.round((Date.now() - now) / 1000)} s`); await join(); }
    else { state.failed[key] = { n: (bad?.n || 0) + 1, at: Date.now() }; state.error = `${key}: ${r.err}`; say(state.error, true); }
  }
  if (state.joined !== Math.floor(Date.now() / HOUR) && Object.keys(MODELS).some(hadRun)) await join();     // each hour: the isobars of one hour more
}
/* the readings of the buoys, platforms and airports round it: a new measured centre, a new track */
async function lookAtReadings() {
  if (!Object.keys(MODELS).some(hadRun)) return;
  const r = await python('measured.py', [DIR], 4 * MIN);
  if (r.err) say(`readings: ${r.err}`, true);
  if (!r.ok) return;                                                                   // the models' own places do until the next time
  const j = JSON.parse(r.out.split(/\r?\n/).pop());
  if (!j.new) return;
  say(`measured: ${j.last.lat} N ${j.last.lon} E at ${j.last.t}, ${j.last.n} readings, within ${j.last.room} km`);
  await join(); await judge();
}
/* the other models' forecasts, one run after another, and the reckoning after each; as time goes by it is made again each hour */
const runTimes = (sub, id) => {
  try { return fs.readdirSync(path.join(DIR, sub)).filter((f) => f.startsWith(`${id}-`) && f.endsWith('.json')).map((f) => { const m = /-(\d{4})(\d\d)(\d\d)T(\d\d)Z/.exec(f); return Date.UTC(m[1], m[2] - 1, m[3], m[4]); }); } catch { return []; }
};
async function judge() {
  const r = await python('models.py', ['join', DIR], 3 * MIN);
  if (r.ok) state.judged = Math.floor(Date.now() / HOUR); else state.error = `models: ${r.err}`;
  say(r.ok ? r.out : state.error, !r.ok);
}
async function lookAtForecasts() {
  if (!fs.existsSync(path.join(DIR, 'track.json'))) return;                             // first the storm itself
  let made = 0;
  for (const [id, m] of Object.entries(FORECASTS)) {
    for (const t of wanted(m, [...runTimes('models', id), ...runTimes('runs', id)], Date.now())) {
      const key = `models ${id} ${iso(t)}`, bad = state.failed[key], h = farthest(m, t);
      if (bad && (bad.n >= 4 || Date.now() - bad.at < 10 * MIN * bad.n)) continue;
      let ready = false;
      for (const u of m.last?.(t, h) || []) if (!ready) ready = await there(u);
      if (!ready && m.files) { const f = m.files(t, h); ready = f.filter((x) => fs.existsSync(x)).length > 0.9 * f.length; }
      if (!ready) continue;
      const now = Date.now(), r = await python('models.py', ['run', DIR, id, iso(t), MODELDATA], 6 * MIN);
      if (r.ok) { delete state.failed[key]; made += 1; say(`${r.out}, ${Math.round((Date.now() - now) / 1000)} s`); }
      else { state.failed[key] = { n: (bad?.n || 0) + 1, at: Date.now() }; say(`${key}: ${r.err}`, true); }
    }
    if (made) { made = 0; await judge(); }                                             // each model as soon as it is in
  }
  if (state.judged !== Math.floor(Date.now() / HOUR)) await judge();
}
/* the satellite's picture of a time is there about twenty minutes after it: asked for from then on, and at once while older ones are still to come */
let left = 1;
async function lookForPictures() {
  if (!fs.existsSync(path.join(DIR, 'track.json'))) return;
  const list = readJson(path.join(DIR, 'frames.json')) || [], end = list.at(-1);
  if (!left && end?.rain && Date.now() - Date.parse(end.t) < 27 * MIN) return;
  const r = await python('pictures.py', [DIR, path.join(MODELDATA, 'live'), '8'], 8 * MIN);
  if (!r.ok) { state.error = `pictures: ${r.err}`; say(state.error, true); return; }
  if (r.err) say(r.err, true);
  const j = JSON.parse(r.out.split(/\r?\n/).pop());
  left = j.left;
  if (j.made) say(`${j.made} pictures, the newest of ${j.newest}`);
}

/* ── the answer ── */
const cache = {};
function kept(name) {
  const f = path.join(DIR, name);
  let m;
  try { m = fs.statSync(f).mtimeMs; } catch { return null; }
  if (cache[name]?.m !== m) { const j = readJson(f); if (j) cache[name] = { m, j }; }
  return cache[name]?.j || null;
}
export function answer(track, frames, now = Date.now()) {
  if (track?.storm !== STORM.id) return { storm: { id: STORM.id, name: STORM.name }, state: now > UNTIL ? 'over' : 'soon', now };
  return {
    storm: { id: STORM.id, name: STORM.name, until: STORM.until }, state: now > UNTIL ? 'over' : 'live', now, updated: track.updated, models: track.models, measured: track.measured || null, forecast: track.forecast || null, track: track.track,
    frames: (frames || []).filter((f) => f.storm === STORM.id && f.sat).map(({ t, box, wide, rain, radar }) => ({ t, box, wide: wide || 0, rain, radar }))
  };
}
/** The models' tracks and their reckoning, of this storm only. */
export const forecasts = (j) => (j?.storm === STORM.id ? { updated: j.updated, models: j.models, score: j.score } : { models: [], score: null });
export const stormTrackerHealth = () => ({ on: Date.now() < UNTIL, updated: kept('track.json')?.updated || null, newest: kept('frames.json')?.at(-1)?.t || null, error: state.error });

export function mountStormTracker(app) {
  app.get('/api/storm-tracker', (req, res) => { res.set('Cache-Control', 'no-cache'); res.json(answer(kept('track.json'), kept('frames.json'))); });
  app.get('/api/storm-tracker/models', (req, res) => { res.set('Cache-Control', 'no-cache'); res.json(forecasts(kept('models.json'))); });
  const file = (re, dir, end) => (req, res) => {
    if (!re.test(req.params.name)) return res.status(400).json({ error: 'Which picture?' });
    return res.sendFile(path.join(DIR, dir, `${req.params.name}.${end}`), { maxAge: '7d', immutable: true, dotfiles: 'allow' }, (e) => { if (e && !res.headersSent) res.status(404).set('Cache-Control', 'no-store').json({ error: 'It is not kept any more.' }); });
  };
  app.get('/api/storm-tracker/sat/:name.webp', file(/^\d{8}T\d{4}$/, 'sat', 'webp'));
  app.get('/api/storm-tracker/wide/:name.webp', file(/^\d{8}T\d{4}$/, 'wide', 'webp'));
  app.get('/api/storm-tracker/rain/:name.png', file(/^\d{8}T\d{4}$/, 'rain', 'png'));
  app.get('/api/storm-tracker/field/:name.json', file(/^\d{8}T\d\dZ$/, 'fields', 'json'));
  app.get('/api/storm-tracker/lines/:name.json', file(/^\d{8}T\d\dZ$/, 'lines', 'json'));       // (asked for with ?of=, which changes with the runs they are made from)
  if (process.env.STORMTRACKER_OFF === '1' || Date.now() > UNTIL) return;
  try { fs.mkdirSync(DIR, { recursive: true }); } catch (e) { state.error = e.message; say(`off: ${e.message}`, true); return; }
  const every = (ms, first, job) => {
    const round = async () => {
      try { await job(); } catch (e) { state.error = e.message; say(e.message, true); }
      if (Date.now() < UNTIL) setTimeout(round, ms).unref?.();
    };
    setTimeout(round, first).unref?.();
  };
  if (Date.now() >= FROM - 6 * HOUR) { every(3 * MIN, 20e3, lookAtRuns); every(10 * MIN, 30e3, lookAtReadings); every(MIN, 40e3, lookForPictures); every(4 * MIN, 75e3, lookAtForecasts); }
}
