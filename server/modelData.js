/* Model Data viewer API: AWS model fields on two display grids: the UKV's own 2 km grid (UKV,
   and everything live and observed) and an 8 km grid from the US east coast to the Volga and
   from Svalbard to the Sahara (the global models and their ensembles, 26 Oct 2026).

   The Python side (tools/modeldata/mdata) does the fetching and gridding; this module
   serves what it makes, runs its jobs (low priority, two at a time) and keeps the run
   catalogue fresh.

     GET /api/modeldata/catalog                         models, runs, steps, variables
     GET /api/modeldata/static/:file                    basemap.png, lines.json, cities.json, grid.json (UK grid)
     GET /api/modeldata/static/eu/:file                 the same for the wide grid
     GET /api/modeldata/frames/:model/:run/:var/status  starts the job if needed; progress
     GET /api/modeldata/frames/:model/:run/:var/:step   one gzip frame (uint8 grid + JSON header)
         ?thr=50&dir=above                              of an ensemble: the share of its members past a threshold (chances.js)

   It also keeps the UKV "point cubes" the Location page reads (mdata/point.py, read by
   server/locationWeather.js): the frames of POINT_VARS are queued as ordinary background jobs,
   and once they are all made the cube is assembled.
*/
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import crypto from 'crypto';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import { resolveEnsPython } from './pastFuture/index.js';
import { FROST_RUNS } from './tcmFrost.js';
import { mountModelExtras } from './modelExtras.js';
import { mountPlaceFigures } from './placeFigures.js';
import { mountEnsemble } from './ensemble.js';
import { answerChance, chanceAsked, chanceMaker } from './chances.js';
import { createWorkers } from './mdWorkers.js';
import { runBegan, runHere } from './runClock.js';
import { createWatch, lagOf } from './runWatch.js';
import { isDirectLocalRequest } from './auth.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.resolve(HERE, '..', 'tools', 'modeldata');
const DATA = process.env.MODELDATA_DIR || (fs.existsSync('D:/') ? 'D:/MyWeatherUK-data/modeldata' : path.join(HERE, 'data', 'modeldata'));
export const MODELDATA_DIR = DATA;
const STATIC_FILES = new Set(['basemap.png', 'basemap_light.png', 'sat_day.jpg', 'night_lights.png', 'lines.json', 'cities.json', 'grid.json', 'roads.json', 'roads.bin']);
/* DWD ICON-EU (15 Nov 2026) twice: 'icon' on the UKV's 2 km grid, 'icon_europe' on the wide one;
   both read the same DWD files (mdata/models.py ICON keeps each on D: once fetched) */
const MODELS = new Set(['ukv', 'mo_global', 'ifs', 'aifs', 'gfs', 'gefs_mean', 'gefs_aer', 'frost', 'icon', 'icon_europe', 'mix',
  'aigfs', 'gdps', 'meps',               // 15 Nov 2026: NOAA AIGFS, ECCC GDPS, MET Norway MEPS (mdata/models_more.py)
  'ifs9',                                // ECMWF's IFS at its own 9 km, two hours before its open files (mdata/ifs9.py, 31 Dec 2026)
  'arpege', 'arome',                     // Météo-France ARPEGE (wide grid) and AROME (the UK's 2 km grid): mdata/mf.py
  'ecmwf_ensm', 'aifs_ensm',             // the ensembles' means in Forecast mode, from the Chances view's members (mdata/ensmean.py)
  'icon_epsm',                           // DWD ICON-EU-EPS's mean, 40 members over Europe (9 Dec 2026, mdata/ens_icon.py)
  'consensus',                           // MWUK Consensus, the middle of nine models (mdata/consensus.py, 16 Nov 2026)
  'consensus_eu', 'mix_eu',              // MWUK and MWUK SHORT over the whole of Europe, 10 km (mdata/europe.py, 25 Dec 2026)
  'replay']);                            // Storm replays: the GFS runs from just before famous storms (mdata/replays.py, 16 Nov 2026)
/* ICON's files are each the whole of Europe (~1 MB a field a step), so every layer of a run is
   ~5 GB: only the much-used layers are warmed for it; the rest are made when someone opens them */
const WARM_FIRST_ONLY = new Set(['icon', 'icon_europe', 'aigfs', 'gdps', 'meps', 'arpege', 'arome']);   // the new models too: the wide grid is bigger now
/* MWUK Mix (mdata/mix.py) is made from the UKV's and ICON's own frames when someone opens it: never warmed, so it
   never adds downloads of its own in the background */
const NO_WARM = new Set(['mix', 'aifs_ensm', 'icon_epsm', 'consensus', 'consensus_eu', 'mix_eu', 'replay']);   // the Consensus: nine models' layers a field, made only when opened   // the AIFS ensemble mean: 50 members a field, made only when opened
/* models warmed with only these layers (15 Nov 2026, "faster ECMWF ENS"): the ECMWF ENS mean's
   temperature and pressure, whose 50 members each (~1.5 GB a field a run) are fetched in the
   background as each run lands, so its first open is not a five-minute wait (the Chances view
   shares them). First of them its gusts (29 Dec 2026): the Chances view opens on the chance of 50 mph, and the first
   to look at a new run waited half a minute for one map and three minutes for all of them. And the GEFS mean's
   temperature, some 80 s a run: Location Weather's two weeks ahead are read from it (locationWeather.js buildTrend) */
const WARM_ONLY = { ecmwf_ensm: ['gust10', 't2', 'mslp'], gefs_mean: ['t2'] };
/* 29 Dec 2026, the user: "fix it so it all comes in faster and I am one of the first to get the model data onto the website". These were made
   only when MWUK asked for its members' layers, 1 to 3 1/2 hours after their runs were out (ICON-EU 85 minutes, ARPEGE 85 to 130, the
   Global 75, GDPS 200). MWUK needs these layers of theirs anyway: they are made as the runs come in, after the much-used ones of
   the UKV, ECMWF and GFS, so the maps are there an hour and more sooner and MWUK waits for less. */
const MEMBERS_FIRST = ['precip_rate', 't2', 'mslp', 'gust10', 'wind10', 'precip_total'];
for (const m of ['icon_europe', 'icon', 'arpege', 'mo_global', 'gdps', 'aigfs']) WARM_ONLY[m] = MEMBERS_FIRST;
/* and the kind of precipitation and the snowfall of those whose MWUK takes: its own new run makes them second and third (MWUK_FIRST), and that evening
   waited for the Global's and GDPS's, a minute and a half each */
for (const m of ['icon_europe', 'arpege', 'mo_global', 'gdps']) WARM_ONLY[m] = [...MEMBERS_FIRST, 'ptype', 'snow_total', 'snow_depth'];
/* ECMWF's 9 km run comes two hours before its open files, an hour of the forecast at a time: the much-used layers are made as it does, the rest when
   someone opens them (31 Dec 2026, the user: "It should come earlier") */
WARM_ONLY.ifs9 = [...MEMBERS_FIRST, 'ptype', 'snow_depth'];
/* ICON's kind of precipitation, snowfall and snow lying on both its maps: while a run comes out DWD's server gives a file every 3 to 5 s, so one of these
   was a wait of minutes for whoever opened it first that evening */
for (const m of ['icon', 'icon_europe']) WARM_ONLY[m] = [...MEMBERS_FIRST, 'ptype', 'snow_total', 'snow_depth'];
/* never made ahead: the AIFS's CAPE, worked out from 17 fields a step, took one of the server's two cores for three minutes */
const NOT_AHEAD = { aifs: ['cape_mu'] };
/** The layers of a model's run that are made first, before anyone asks for them. */
export const aheadLayers = (m) => (OWN_WARM[m.id] || WARM_ONLY[m.id] || PREFETCH).filter((v) => m.variables?.includes(v) && !NOT_AHEAD[m.id]?.includes(v));
/* the Storm replays' runs are fixed moments in the past: each storm's pressure and gusts are made once in
   the background (kept for good: mdata/catalog.py KEEP_ALL), so a storm opens at once; the rest when opened.
   Never a "next run" either. */
const STATIC_RUNS = new Set(['replay']);
const REPLAY_WARM = ['mslp', 'gust10', 'gust_peak'];
/* TCM FROST, MyWeatherUK's snow model: its runs come from its own mirror (server/tcmFrost.js),
   already made, on the 2 km grid; nothing is ever fetched for it here */
const MIRRORED = new Set(['frost']);
/* MWUK's and MWUK SHORT's own ensembles, ten forecasts each (2 Jan 2027, tools/modeldata/mdata/ens_own.py): made round MWUK's own frames over Europe,
   which are made first (the catalogue's `of` and `needs`) */
const OWN_ENS = { mwuk_ens: 'consensus_eu', short_ens: 'mix_eu' };
const OWN_ENS_WARM = ['t2', 'wind', 'precip_6h', 'mslp'];             // made ahead, for the run on show: what the line graphs open on and go to first
const ENS_MODELS = new Set(['ecmwf_ens', 'aifs_ens', 'gefs', 'icon_eps', ...Object.keys(OWN_ENS)]);   // icon_eps: DWD ICON-EU-EPS (9 Dec 2026)
/* each model's grid (mdata/common.py MODEL_GRID): its frames are kept apart, per grid */
export const gridOf = (model) => (model === 'ukv' || model === 'frost' || model === 'icon' || model === 'mix' || model === 'arome' || model === 'consensus' ? 'uk' : 'eu');
const GRIDS = new Set(['uk', 'eu']);
const RUN_RE = /^\d{8}T\d{4}Z$/;
const VAR_RE = /^[a-z0-9_]{2,20}$/;
/* Settings a host can change in its .env (17 Nov 2026, for the cloud server the site is moving to: 2 cores,
   12 GB). Unset, everything is as on the PC.
     MODELDATA_WORKERS_UK / _EU    workers a grid at most (2 / 2)
     MODELDATA_BG_WORKERS          of those, for the warming and the Location page's catching up (1)
     MODELDATA_HOT_MB              frames kept in memory, MB (400)
     MODELDATA_WARM                core | all | popular (PREFETCH + POPULAR + MWUK's own) | prefetch | off   (core)
     MODELDATA_MAX_USER_JOBS / _PREFETCH_JOBS / _POINT_JOBS   jobs at once per lane (4 / 2 / 2)
   and, read by each worker (tools/modeldata/mdata/worker.py), MDATA_SOFT_MB / MDATA_HARD_MB (1300 / 2400). */
const envInt = (name, dflt, min = 1) => {
  const v = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(v) ? Math.max(min, v) : dflt;
};
/* 3 Dec 2026, at the user's request ("make it so the server only fetches the data when needed than pre loading all
   the data ... but have popular models like the UKV, ECMWF and GFS with their popular variables pre loaded"): the
   default is now 'core'. Before anyone asks, only the much-used and popular layers (PREFETCH + POPULAR, 14) of the
   UKV, ECMWF and GFS are made, for the run on show; every other layer and every other model is fetched and made
   when someone opens it, the step on screen first. It used to be 'all': every layer of every run (the PC downloaded
   ~100 layers a model, round the clock, for layers nobody opened). */
const WARM = ['core', 'all', 'popular', 'prefetch', 'off'].includes(process.env.MODELDATA_WARM) ? process.env.MODELDATA_WARM : 'core';
/* ECMWF's AI model too since 29 Dec 2026: its runs are out two hours before those of the IFS */
const CORE_MODELS = new Set(['ukv', 'ifs', 'aifs', 'gfs']);
const MAX_USER_JOBS = envInt('MODELDATA_MAX_USER_JOBS', 4);   // what someone is waiting for
/* background warming: two at a time since the workers (17 Nov 2026). With one, and none at all while anyone
   waited, it never caught up: at 18:00 that day ECMWF's 00Z run had 0 of its 81 layers made, GFS's 12Z 3 of 102 */
const MAX_PREFETCH_JOBS = envInt('MODELDATA_MAX_PREFETCH_JOBS', 2);
/* downloads in flight per job: someone waiting gets the line; the warming and the Location page's
   catching up leave room for them (15 Nov 2026: three Location jobs and the warming, 16 downloads
   each, shared the 6 MB/s wireless link with the layer someone had asked for, and its first frame
   took 40-55 s) */
const THREADS = (p) => (p === true ? '4' : p === 'point' ? '6' : '16');
/* while someone waits for a layer's first frames, the background jobs pause before each download (mdata/job.py
   wait_turn), so the one being waited for has the whole connection; this file says so. Only for a layer's first
   BUSY_MS since 17 Nov 2026: someone's layer kept the warming paused for as long as it took, and on a busy day
   that was most of the day. */
const BUSY_FILE = path.join(DATA, '.user-busy');
const BUSY_MS = 20000;
let busyNow = null;
let busyTimer = null;
function markBusy() {
  const now = Date.now();
  const fresh = [...running.values()].filter((r) => !r.prefetch && now - r.started < BUSY_MS);
  const busy = queue.some((q) => !q.prefetch) || fresh.length > 0;
  clearTimeout(busyTimer);
  if (fresh.length) busyTimer = setTimeout(markBusy, BUSY_MS - (now - Math.max(...fresh.map((r) => r.started))) + 100);
  if (busy === busyNow) return;
  busyNow = busy;
  (busy ? fs.promises.writeFile(BUSY_FILE, String(Date.now())) : fs.promises.rm(BUSY_FILE, { force: true })).catch(() => {});
}
const MAX_POINT_JOBS = envInt('MODELDATA_MAX_POINT_JOBS', 2);   // the Location page's UKV frames: their own lane, not behind the warming,
                                        // so a new run is ready in minutes, not an hour

/* The Python that makes the frames, kept running (server/mdWorkers.js, tools/modeldata/mdata/worker.py; 17 Nov
   2026, the user: "the data loading needs to take sub 10 seconds max"). A job used to be a Python of its own,
   and on this PC each spent ~50 s starting before its first frame. One worker a grid is kept ready; up to two
   while there is work. The warming and the Location page's catching up use at most BG_WORKERS a grid, so
   someone opening a layer finds a worker free, or has one handed over within a step or two. Two a grid, one
   of them for the background, since the first evening live: four held ~1 GB each, and with the browser and
   the rest the PC (16 GB) had 26 GB in use, paged a thousand times a second and stood still for 5-20 s. */
const workers = createWorkers({
  python: resolveEnsPython, cwd: TOOL,
  /* MWUK's wide-grid members are asked for through this server (mdata/consensus.py _subjob), not made by a
     Python of their own */
  env: { MDATA_SERVER: `http://127.0.0.1:${Number(process.env.API_PORT || 8787)}` },
  keep: { uk: 1, eu: 1 }, max: { uk: envInt('MODELDATA_WORKERS_UK', 2), eu: envInt('MODELDATA_WORKERS_EU', 2) },
  onChange: () => pump(),
});
const BG_WORKERS = envInt('MODELDATA_BG_WORKERS', 1);
/* The layers someone is looking at: the page asks how a layer is coming on every second or so until it has it
   all (ModelData.jsx), so a layer nobody has asked about for WATCH_MS is no longer anyone's to wait for. Its job
   gives way like the warming's. */
const watched = new Map();             // key -> when its status was last asked for
const WATCH_MS = 15000;
const isWatched = (key) => Date.now() - (watched.get(key) || 0) < WATCH_MS;
const LIMIT = (p) => (p === 'point' ? MAX_POINT_JOBS : p ? MAX_PREFETCH_JOBS : MAX_USER_JOBS);
/* Our two models over the whole of Europe (25 Dec 2026, mdata/europe.py) work on the wide grid and wait for others
   there: their members' layers, asked of this server like MWUK's own. So they never have all of that grid's workers
   (the members would have none, and MWUK's neither), and are not counted among the background's: one that only waits
   must not keep out what it waits for. In the background each starts once its UK model's own layer of the run is
   made: that is the UK on its map. */
const WIDE_OWN = { consensus_eu: 'consensus', mix_eu: 'mix' };
const WIDE_AT_ONCE = Math.max(1, envInt('MODELDATA_WORKERS_EU', 2) - 1);
const modelOf = (key) => key.slice(0, key.indexOf('/'));

const running = new Map();            // key -> { worker, prefetch, killed, started }
const queue = [];                     // [{key, args, prefetch, rank, seq, at}]
let seq = 0;
/* the order jobs start in, within a lane: someone waiting first, then the Location page's, then the
   warming, the much-used layers before the popular ones before the rest (MWUK's own models, made from
   the others' layers, with the popular ones), the UKV a step ahead of the other models, and Met Office
   Global (whole-globe files, ~7 MB a field a step) after them all; newest run first */
/* The warming's order by model (3 Dec 2026, "each variable should be pre loaded"). Every model is warmed in
   full, and on this PC that is more than a day's work: the queue stood at 510 jobs, and the UKV's run of that
   morning had 13 of its 92 layers made by the evening, because the layers went model by model in no order of
   use. Now the model the page opens on comes first and a step ahead of the others: the UKV's much-used layers,
   then its popular ones and the other models' much-used, then the rest of the UKV with the others' popular
   ones, and only then the others' rest, each time in this order of use. */
const WARM_ORDER = ['ukv', 'mix', 'ifs', 'ifs9', 'gfs', 'aifs', 'consensus', 'mix_eu', 'consensus_eu', 'icon_europe', 'arome', 'icon', 'gdps', 'arpege', 'meps', 'aigfs'];
const warmOrder = (model) => { const i = WARM_ORDER.indexOf(model); return model === 'mo_global' ? 99 : i < 0 ? 50 : i; };
function rankOf(model, run, v, prefetch) {
  const lane = prefetch === true ? 2 : prefetch === 'point' ? 1 : 0;
  /* MWUK's own two wait for their members' layers anyway: their much-used go with the others' popular, their
     popular after */
  const place = MWUK_BOTH.has(model) ? MWUK_FIRST.indexOf(v) : -1;
  if (lane && place >= 0 && justIn(model, run)) return [1, 2 + (place + 1) / 100, warmOrder(model), -tagMs(run)];
  const use = OWN_WARM[model] ? (PREFETCH.includes(v) ? 2 : 3) : PREFETCH.includes(v) ? 1 : POPULAR.includes(v) ? 2 : 3;
  const tier = lane === 2 && use < 3 && justIn(model, run) ? (use === 1 ? NEW_TIER : 0) : model === WARM_ORDER[0] ? use - 1 : use;
  return [lane, tier, warmOrder(model), -tagMs(run)];
}
/* A run of the UKV, ECMWF or GFS that has just come in (29 Dec 2026): its much-used layers go before everything else in the background, what MWUK
   waits for too (hurry), and the job in their way stops between two of its steps for them (pump). ECMWF's 00 UTC run of that day had its
   seventh layer eleven minutes after the first question for it, among those of eight other models. */
const NEW_TIER = -2, NEW_MS = 2 * 3600e3;
const cameAt = (model, run) => { for (const [r, t] of Object.entries(arrivals[model] || {})) if (runTag(r) === run) return t; return 0; };
const justIn = (model, run) => (CORE_MODELS.has(model) || MWUK_BOTH.has(model)) && Date.now() - cameAt(model, run) < NEW_MS;
/* MWUK's own new run (the user, the same day: "make it as fast as possible"): these layers first and in this order, on the UK's map, and on Europe's as
   soon as the UK's of the same name is made. All in the Location page's lane, behind the UKV's and MWUK SHORT's there: that page needs some of them, and
   those went before the rest, so the snow of that day's 12 UTC run was made last, 25 minutes after its rain */
const MWUK_BOTH = new Set(['consensus', 'consensus_eu']);
const MWUK_FIRST = ['precip_rate', 'ptype', 'snow_depth', 'snow_acc', 'mslp', 't2', 'gust10', 'rain_chance', 'wind10', 'precip_total', 'snow_total'];
const before = (a, b) => {
  for (let i = 0; i < a.rank.length; i++) if (a.rank[i] !== b.rank[i]) return a.rank[i] - b.rank[i];
  return a.seq - b.seq;
};
let catalogBusy = false;

/* \`urgent\`: someone is waiting for it, so it runs at the computer's normal priority; everything
   else (the warming, the catalogue, the Location page's catching up) below it, so on a busy machine
   the layer being waited for is not starved (15 Nov 2026: at 100 % CPU a waited-for job took 16-32 s
   to its first frame, 5 s on its own) */
function python(args, onExit, extraEnv = {}, urgent = false) {
  const py = resolveEnsPython();
  const env = { ...process.env, ...py.env, PYTHONIOENCODING: 'utf-8', ...extraEnv };
  const child = spawn(py.cmd, ['-m', ...args], { cwd: TOOL, env, windowsHide: true });
  if (!urgent) try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not fatal */ }
  let err = '';
  child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
  child.on('exit', (code) => onExit?.(code, err));
  child.on('error', (e) => onExit?.(1, String(e)));
  return child;
}

/** A job of tools/modeldata for another part of the site, below normal priority: { code, err } when it ends. */
export const runPython = (args, env = {}) => new Promise((ok) => python(args, (code, err) => ok({ code, err: err || '' }), env));

const runIso = (tag) => `${tag.slice(0, 4)}-${tag.slice(4, 6)}-${tag.slice(6, 8)}T${tag.slice(9, 11)}:${tag.slice(11, 13)}Z`;
const framesRoot = (model) => path.join(DATA, gridOf(model) === 'uk' ? 'frames' : `frames_${gridOf(model)}`);
const frameDir = (model, run, v) => (model === 'frost' ? path.join(FROST_RUNS, run, v)
  : ENS_MODELS.has(model) ? path.join(framesRoot(model), 'ens', model, run, v) : path.join(framesRoot(model), model, run, v));
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
/* A picture worked out between the radar's images (tools/modeldata/mdata/between.py, 28 Dec 2026): its time, the minutes since the image
   before it and, unless it is that one carried on alone, the minutes to the one after. The same picture always has the same name. */
export const BETWEEN_RE = /^(\d{8}T\d{4})-(\d{1,2})(?:-(\d{1,2}))?[sc]?$/;
/* The maps of now that were made without the radar's image are made again when it comes in after all (mdata/now.py), so a browser
   does not keep those (28 Dec 2026). */
let bare = { at: null, of: new Set() };
export function madeAgain(stamp) {
  const f = path.join(DATA, 'live', 'now_wx', 'index.json');
  let at = 0;
  try { at = fs.statSync(f).mtimeMs; } catch { /* no maps of now here */ }
  if (at !== bare.at) bare = { at, of: new Set((readJson(f)?.without_radar || []).map((t) => t.replace(/[-:]/g, '').slice(0, 13))) };
  return bare.of.has(stamp);
}
/* The frames sit on an external hard drive that can take most of a second a file when it is busy;
   where files are read in bulk (every catalogue refresh reads ~30 status files) they are read
   without holding up the site (a bulk synchronous read froze it for 2 s on 12 Nov 2026). */
const readJsonAsync = async (f) => { try { return JSON.parse(await fs.promises.readFile(f, 'utf8')); } catch { return null; } };

/* Frames kept in memory (16 Nov 2026). While the warming catches up after the PC has been off, that
   drive took 0.3-1 s a frame: a run's 77 frames came in 30-90 s the first time anyone opened them, and
   in about a second once in memory. Every frame sent is kept, and the much-used layers (PREFETCH) are
   read in the moment a job finishes them, while Windows still has them in its file cache, so the first
   person to open one gets it from memory too. Up to HOT_MAX, least recently used out first; a layer's
   frames are forgotten whenever a job starts making it again. 900 MB until 17 Nov 2026, when the PC (16 GB,
   26 GB in use) was paging so hard that frames "in memory" came back from the page file. */
const HOT_MAX = envInt('MODELDATA_HOT_MB', 400, 0) * 1e6;
const hot = new Map();                                // frame file -> its bytes, least recently used first
let hotBytes = 0;
function hotGet(f) {
  const b = hot.get(f);
  if (b) { hot.delete(f); hot.set(f, b); }
  return b;
}
function hotPut(f, b) {
  const old = hot.get(f);
  if (old) { hot.delete(f); hotBytes -= old.length; }
  hot.set(f, b);
  hotBytes += b.length;
  while (hotBytes > HOT_MAX && hot.size > 1) { const [k, v] = hot.entries().next().value; hot.delete(k); hotBytes -= v.length; }
}
function hotForget(dir) {
  const within = dir + path.sep;
  for (const [k, v] of hot) if (k.startsWith(within)) { hot.delete(k); hotBytes -= v.length; }
}
async function hotLoad(dir) {
  const st = await readJsonAsync(path.join(dir, 'status.json'));
  for (const s of st?.done || []) {
    const f = path.join(dir, `${s}.bin`);
    if (hot.has(f)) continue;
    try { hotPut(f, await fs.promises.readFile(f)); } catch { /* not there after all */ }
  }
}

/* a job on a worker (server/mdWorkers.js): its frames are forgotten from memory (they may be made anew), and
   when it ends, the much-used layers are read into memory; one stopped for someone else's layer goes back in
   the queue as it was (frames kept), unless it is there already */
function startJob(job, w) {
  const [jm, jr, jv] = job.key.split('/');
  hotForget(frameDir(jm, jr, jv));
  const entry = { worker: w, prefetch: job.prefetch, killed: false, started: Date.now() };
  running.set(job.key, entry);
  workers.run(w, {
    module: ENS_MODELS.has(jm) ? 'mdata.ens' : 'mdata.job', argv: job.args, lane: job.prefetch ? 'background' : 'user',
    env: { MDATA_THREADS: THREADS(job.prefetch) },
  }, (code, err, info) => {
    if (running.get(job.key) === entry) running.delete(job.key);          // not the job started again in its place
    if (entry.killed || info.cancelled) {
      if (!queue.some((q) => q.key === job.key)) {
        queue.push({ ...job, prefetch: entry.prefetch, rank: rankOf(jm, jr, jv, entry.prefetch), seq: seq++, at: Date.now() });
      }
    } else if (code) console.warn(`[modeldata] job ${job.key} failed: ${err.split('\n').filter(Boolean).slice(-1)[0] || code}`);
    else if (PREFETCH.includes(jv) && !ENS_MODELS.has(jm)) {
      hotLoad(frameDir(jm, jr, jv)).catch(() => {});                                                       // much-used: into memory now
      showSoon();
    }
    pump();
  });
}

/* the least wanted of these workers' jobs stops between steps and goes back in the queue (the warming's first, then
   the Location page's catching up, then a layer nobody is looking at any more): false if none of them can */
function giveWay(among) {
  const keyOf = new Map([...running.entries()].map(([k, e]) => [e.worker, k]));
  const rank = (w) => {
    const k = keyOf.get(w);
    const e = k && running.get(k);
    if (!e || e.killed) return 9;
    return e.prefetch === true ? 1 : e.prefetch === 'point' ? 2 : !isWatched(k) ? 3 : 9;
  };
  if (among.some((w) => w.task.cancelling)) return true;                   // one is on its way out already
  const victim = among.map((w) => [rank(w), w]).filter(([r]) => r < 9).sort((a, b) => a[0] - b[0])[0]?.[1];
  if (!victim) return false;
  const e = running.get(keyOf.get(victim));
  if (e.prefetch === false) e.prefetch = true;                             // nobody's layer now: back as the warming's
  e.killed = true;
  workers.cancel(victim);
  return true;
}
/* A layer that stands still. On 26 Dec 2026 a job of MWUK's waited for itself for good (mdata/consensus.py _ptype), and
   everything on the UK's map waited behind it. One with nothing new for STILL_MS goes back in the queue, and a fresh
   worker takes over from its own, which may be stuck: with it the next job there would be too. */
const STILL_MS = 40 * 60e3;
async function watchJobs() {
  const now = Date.now();
  for (const [key, e] of [...running]) {
    if (e.killed || now - e.started < STILL_MS) continue;
    const st = await fs.promises.stat(path.join(frameDir(...key.split('/')), 'status.json')).catch(() => null);
    if ((st && now - st.mtimeMs < STILL_MS) || e.killed || running.get(key) !== e) continue;
    console.warn(`[modeldata] ${key} has stood still for ${Math.round((now - Math.max(e.started, st?.mtimeMs || 0)) / 60e3)} min: stopped, for a fresh worker`);
    e.killed = true;
    e.worker.tired = true;
    workers.cancel(e.worker);
  }
}
/* someone waits for a worker on this grid and none is free: the least wanted job there goes, or failing that another
   worker starts (~50 s, so a stop goes first) */
function makeRoom(grid) {
  if (!giveWay(workers.busy(grid))) workers.grow(grid);
}

function pump() {
  const count = (p) => [...running].filter(([k, r]) => r.prefetch === p && !WIDE_OWN[modelOf(k)]).length;
  /* someone's layer nobody is looking at any more (they moved on before it was made): it waits like the warming */
  const now = Date.now();
  for (const q of queue) {
    if (!q.prefetch && !isWatched(q.key) && now - (q.at || 0) > WATCH_MS) {
      q.prefetch = true;
      q.rank = rankOf(...q.key.split('/'), true);
    }
  }
  for (const [k, e] of running) if (e.prefetch === false && !isWatched(k) && now - e.started > WATCH_MS) e.prefetch = true;
  queue.sort(before);
  /* no new background job starts on a grid where someone is waiting for a worker */
  const waiting = new Set(queue.filter((q) => !q.prefetch && !running.has(q.key)).map((q) => gridOf(q.key.split('/')[0])));
  for (let i = 0; i < queue.length;) {
    const job = queue[i];
    const r = running.get(job.key);
    if (r) {
      if (r.killed) { i++; continue; }                                     // stopping, to be made again as this one
      queue.splice(i, 1);
      continue;
    }
    const model = modelOf(job.key), grid = gridOf(model), uk = WIDE_OWN[model];
    const more = job.prefetch === true && job.rank[1] === NEW_TIER ? 1 : 0;          // a run just in has two of its grid's workers for its much-used layers
    if ((!uk && count(job.prefetch) >= LIMIT(job.prefetch) + more) || (job.prefetch && waiting.has(grid))) { i++; continue; }
    const wide = [...running].filter(([k]) => WIDE_OWN[modelOf(k)]).map(([, e]) => e.worker);
    if (uk) {
      const own = uk + job.key.slice(model.length);
      if (job.prefetch && (running.has(own) || queue.some((q) => q.key === own))) { i++; continue; }
      if (wide.length >= WIDE_AT_ONCE) {
        if (!job.prefetch) giveWay(wide);
        i++;
        continue;
      }
    }
    let w = workers.idle(grid);
    const most = BG_WORKERS + more;
    if (w && job.prefetch && !uk && workers.busy(grid).filter((x) => x.task.lane === 'background' && !wide.includes(x)).length >= most) w = null;
    if (!w) {
      if (!job.prefetch) makeRoom(grid);
      else {
        if (more) {                                                        // the warming's other work gives way to it (never the Location page's, a person's, or MWUK's new run), our own over Europe first: mostly they wait for others
          const lesser = (k) => { const [lane, tier] = rankOf(...k.split('/'), true); return lane === 2 && tier !== NEW_TIER; };
          const theirs = new Map([...running].filter(([k, e]) => e.prefetch === true && lesser(k)).map(([k, e]) => [e.worker, WIDE_OWN[modelOf(k)] ? 0 : 1]));
          giveWay(workers.busy(grid).filter((x) => theirs.has(x)).sort((a, b) => theirs.get(a) - theirs.get(b)));
        }
        workers.grow(grid, most + (grid === 'eu' && (uk || wide.length) ? 1 : 0));
      }
      i++;
      continue;
    }
    queue.splice(i, 1);
    startJob(job, w);
  }
  markBusy();
}

/* `known`: the frames' status.json when the caller has already read it (null for none) */
function ensureJob(model, run, v, prefetch = false, first = null, known = undefined) {
  if (MIRRORED.has(model)) return;
  const key = `${model}/${run}/${v}`;
  const r = running.get(key);
  if (r) {
    /* someone now waits for what the background is making: it stops between steps and starts again as
       theirs, from the step on screen (the frames it has made are kept; in the background it went step by
       step from the first, below everything else) */
    if (!prefetch && r.prefetch && !r.killed) {
      r.killed = true;
      workers.cancel(r.worker);
      if (!queue.some((q) => q.key === key)) {
        queue.push({ key, args: [model, runIso(run), v, ...(first != null ? [String(first)] : [])], prefetch: false, rank: rankOf(model, run, v, false), seq: seq++, at: Date.now() });
      }
      pump();
    }
    return;
  }
  const queued = queue.find((q) => q.key === key);
  if (queued) {
    if (!prefetch && queued.prefetch) {                 // someone is now waiting for it
      queued.prefetch = false;
      queued.rank = rankOf(model, run, v, false);
      queued.at = Date.now();
      if (first != null) queued.args = [model, runIso(run), v, String(first)];
      pump();
    } else if (prefetch === 'point' && queued.prefetch === true) {
      queued.prefetch = 'point';                        // the Location page needs it: into its own lane
      queued.rank = rankOf(model, run, v, 'point');
      pump();
    }
    return;
  }
  const st = known !== undefined ? known : readJson(path.join(frameDir(model, run, v), 'status.json'));
  if (st?.state === 'complete' && !grown(model, run, st)) return;
  if (OWN_ENS[model] && !roundsOwn(model, run, v, prefetch, first)) return;
  queue.push({ key, args: [model, runIso(run), v, ...(first != null ? [String(first)] : [])], prefetch, rank: rankOf(model, run, v, prefetch), seq: seq++, at: Date.now() });
  pump();
}

/* The frames of MWUK that its own ten are made round: whether they are all there. Those that are not are asked for, and the ten with the next question
   (a page asks every few seconds, the warming with every catalogue); a job of the ten never waits for another one in a worker's place. */
function roundsOwn(model, run, v, prefetch, first) {
  const of = OWN_ENS[model], need = catalogNow()?.ensembles?.find((e) => e.id === model)?.needs?.[v] || [];
  const lacking = need.filter((layer) => {
    const st = readJson(path.join(frameDir(of, run, layer), 'status.json'));
    return !(st?.state === 'complete' && !grown(of, run, st));
  });
  for (const layer of lacking) ensureJob(of, run, layer, prefetch, first);
  return !lacking.length;
}

/* A layer one of our own models' background jobs is waiting for (bg=1: mdata/consensus.py _subjob). That job holds its
   grid's one background worker until the layer is there, so it goes ahead of the rest of the warming (26 Dec 2026: in
   the queue's own order three models' wind came six to nine minutes after MWUK had asked for it). */
function hurry(key) {
  const q = queue.find((x) => x.key === key);
  if (q?.prefetch !== true || q.rank[1] < 0) return;
  q.rank = [q.rank[0], -1, ...q.rank.slice(2)];
  pump();
}

/* variables whose frames are complete, with the steps they were complete for: the warming checks
   hundreds every catalogue refresh, and need read no file while a run has not grown */
const settled = new Map();
const stepsNow = (model, run) => {
  const m = [...(catalogNow()?.models || []), ...(catalogNow()?.ensembles || [])].find((x) => x.id === model);
  return m?.runs?.find((x) => x.run.replace(/[-:]/g, '').slice(0, 13) + 'Z' === run)?.steps.length ?? null;
};
/** Has the model such a layer, as the catalogue lists it? (Yes where there is no list to go by.) */
export const hasLayer = (cat, model, v) => {
  const m = [...(cat?.models || []), ...(cat?.ensembles || [])].find((x) => x.id === model), has = m?.variables || m?.fields;
  return !has?.length || has.includes(v);
};
/** ensureJob, reading the status file in the background first. */
async function ensureJobAsync(model, run, v, prefetch = false, first = null) {
  const key = `${model}/${run}/${v}`;
  if (running.has(key) || queue.some((q) => q.key === key)) return ensureJob(model, run, v, prefetch, first);
  const now = stepsNow(model, run);
  if (now != null && settled.get(key) >= now) return undefined;
  const st = await readJsonAsync(path.join(frameDir(model, run, v), 'status.json'));
  if (st?.state === 'complete' && !grown(model, run, st)) {
    if (prefetch === true && holeRetryDue(key, st, run)) return requeue(model, run, v);
    if (!lacks(st) || !holesLeft(key, run)) settled.set(key, st.steps?.length ?? 0);
  }
  return ensureJob(model, run, v, prefetch, first, st);
}

/* A finished layer's missing steps, tried again (4 Dec 2026, the user: "the ECMWF and GFS are not being pre
   loaded"). A job ends 'complete' whatever its downloads did, and only a run that had grown was ever topped up:
   ECMWF's 12Z rain stopped at T+186 that evening (27 steps refused by its bucket, "503 Service Unavailable",
   while the run was arriving) and GFS's lacked 8 steps its bucket had not listed yet, both for good. Making a
   layer again fetches only the steps it lacks, so each is asked for again after 10, 20, 40, 80, 160 and 240
   minutes, then left: a step a model never publishes (the UKV's hours between its 3-hourly ones past T+54) is a
   quick "not found" each time. Only for runs of the last day and a half; counted in memory, so afresh after a
   restart. */
const HOLE_WAITS = [10, 20, 40, 80, 160, 240].map((m) => m * 60e3);
const HOLE_RUN_MS = 36 * 3600e3;
const holes = new Map();                 // model/run/var -> { n, next }
const holeRunOk = (run) => Date.now() - Date.UTC(+run.slice(0, 4), +run.slice(4, 6) - 1, +run.slice(6, 8), +run.slice(9, 11)) < HOLE_RUN_MS;
const lacks = (st) => (st?.missing?.length || 0) > (st?.never || 0);     // some steps may still come (`never`: those the layer cannot have, mdata/job.py)
const holesLeft = (key, run) => holeRunOk(run) && (holes.get(key)?.n ?? 0) < HOLE_WAITS.length;
function holeRetryDue(key, st, run) {
  if (!lacks(st)) { holes.delete(key); return false; }
  if (!holeRunOk(run)) return false;
  const now = Date.now();
  let h = holes.get(key);
  if (!h) {
    h = { n: 0, next: ((st.started || 0) + (st.seconds || 0)) * 1000 + HOLE_WAITS[0] };   // from when it was last made
    holes.set(key, h);
    while (holes.size > 800) holes.delete(holes.keys().next().value);
  }
  if (h.n >= HOLE_WAITS.length || now < h.next) return false;
  h.n += 1;
  h.next = now + HOLE_WAITS[Math.min(h.n, HOLE_WAITS.length - 1)];
  return true;
}
/* a finished layer back in the queue, as the warming's (ensureJob leaves a finished layer alone) */
function requeue(model, run, v) {
  const key = `${model}/${run}/${v}`;
  if (MIRRORED.has(model) || running.has(key) || queue.some((q) => q.key === key)) return;
  settled.delete(key);
  queue.push({ key, args: [model, runIso(run), v], prefetch: true, rank: rankOf(model, run, v, true), seq: seq++, at: Date.now() });
  pump();
}

/* The run each much-used model opens on (4 Dec 2026, the same request). The page opened on a run as soon as most
   of it had been published, hours before any of its layers were made: for those hours every layer of ECMWF or
   GFS was a wait, as if nothing were ever made ahead. Now the run on show stays the one before until the new
   one's much-used layers are in (all but one of PREFETCH, most of their steps), three hours at the most; the
   new run is in the list all the while, marked as arriving. The catalogue carries it as the model's `show`. */
const shown = new Map();                 // model -> the run on show (its ISO time, as the catalogue has it)
const heldSince = new Map();             // model/run -> when the new run was first held back
const HOLD_MS = 3 * 3600e3;
const HOLD_OTHERS_MS = 3600e3;           // the models with only a few layers made ahead (WARM_ONLY): an hour at the most
async function runReady(m, r) {
  const tag = runTag(r.run);
  const vs = aheadLayers(m).filter((x) => PREFETCH.includes(x) && (!MWUK_BOTH.has(m.id) || MWUK_FIRST.includes(x)));
  const ok = await Promise.all(vs.map(async (v) => {
    if (settled.has(`${m.id}/${tag}/${v}`)) return true;
    const st = await readJsonAsync(path.join(frameDir(m.id, tag, v), 'status.json'));
    return (st?.done?.length || 0) >= 0.6 * r.steps.length;
  }));
  return ok.filter(Boolean).length >= Math.max(1, vs.length - 1);
}
async function pickShown(cat) {
  if (WARM === 'off') { shown.clear(); return; }
  for (const m of cat?.models || []) {
    if (!(CORE_MODELS.has(m.id) || OWN_WARM[m.id] || WARM_ONLY[m.id]) || !m.runs?.length) continue;
    const d = defaultRun(m);
    let show = d.run;
    const hk = `${m.id}/${d.run}`;
    const clocked = (m.id === 'consensus' || m.id === 'mix') && Date.parse(d.run);   // how long MWUK's own take, for the Run status (server/runClock.js)
    if (await runReady(m, d)) {
      if (clocked && heldSince.has(hk)) runHere(m.id, clocked, Date.now());
      heldSince.delete(hk);
    } else {
      if (!heldSince.has(hk)) {
        heldSince.set(hk, Date.now());
        while (heldSince.size > 40) heldSince.delete(heldSince.keys().next().value);
        if (clocked && shown.size) runBegan(m.id, clocked);                          // not of one found half made when the server starts
      }
      if (Date.now() - heldSince.get(hk) < (WARM_ONLY[m.id] ? HOLD_OTHERS_MS : HOLD_MS)) {
        const older = m.runs.filter((r) => !r.kept && Date.parse(r.run) < Date.parse(d.run) && farEnough(m, r, d.steps.length));
        let keep = older.find((r) => r.run === shown.get(m.id));
        if (!keep) for (const r of older.slice(0, 3)) if (await runReady(m, r)) { keep = r; break; }
        if (keep) show = keep.run;
      }
    }
    shown.set(m.id, show);
  }
}
/** The run one of MWUK's own ensembles opens on: the one MWUK over Europe does (its time, as the catalogue has it), or the newest listed. */
const ownShow = (e) => { const run = shown.get(OWN_ENS[e.id]); return e.runs?.some((r) => r.run === run) ? run : e.runs?.[0]?.run; };
/* looked at again as soon as a much-used layer is in, not with the next catalogue (29 Dec 2026) */
let showTimer = null;
function showSoon() {
  showTimer ||= setTimeout(() => { showTimer = null; pickShown(catalogNow()).catch(() => {}); }, 400);
  showTimer.unref?.();
}

/* has the run published more steps since this variable's frames were made? (a run reaches AWS
   step by step, so the first job of a fresh run is partial; it is topped up as steps arrive) */
let catCache = { at: 0, cat: null };
let catLoading = false;
function catalogNow() {
  if (Date.now() - catCache.at > 30000 && !catLoading) {
    if (!catCache.cat) catCache = { at: Date.now(), cat: readJson(path.join(DATA, 'catalog.json')) };   // the first time: wait for it
    else {                                                                                                // after that: refreshed in the background
      catLoading = true;
      readJsonAsync(path.join(DATA, 'catalog.json')).then((cat) => { if (cat) catCache = { at: Date.now(), cat }; }).finally(() => { catLoading = false; });
    }
  }
  return catCache.cat;
}
function grown(model, run, st) {
  if (outdated(model, st)) return true;
  const cat = catalogNow();
  const m = [...(cat?.models || []), ...(cat?.ensembles || [])].find((x) => x.id === model);
  const r = m?.runs?.find((x) => x.run.replace(/[-:]/g, '').slice(0, 13) + 'Z' === run);
  return !!r && Array.isArray(st.steps) && r.steps.length > st.steps.length;
}

/* Were these frames made another way than the layer is made now (23 Dec 2026: MWUK SHORT's rain, the catalogue's
   `made`; mdata/mix.py)? Then they are never shown: the layer reads as not made yet, and its job makes it again. */
export const madeOtherwise = (cat, model, st) => {
  const way = [cat?.models, cat?.ensembles].map((l) => l?.find((x) => x.id === model)).find(Boolean)?.made?.[st?.var];
  return way != null && !!st && st.made !== way;
};
const outdated = (model, st) => madeOtherwise(catalogNow(), model, st);

/* MWUK's rain begins from the radar (26 Dec 2026, mdata/ahead.py), and MWUK SHORT's (27 Dec): the newest image, moved along with the rain and
   joined to the models. As newer images come in, a run's frames that have the radar in them are made again, and radar_start.json, written last, says which:
     { consensus: { 20261226T1200Z: { at: the image's time, to: the last step with it, vars: [the layers made again] } }, consensus_eu, mix, mix_eu: { … } }
   A browser keeps a frame for good, so the catalogue carries this per run and the page puts the image's time into those frames' addresses. */
const RADAR_START = path.join(DATA, 'radar_start.json');
let radarStart = { raw: '', of: {} }, radarFirst = null;       // (radarFirst: the first reading after a start)
/** Read again; the frames of what changed are forgotten from memory first. True when something did. */
async function readRadarStart() {
  let raw, of;
  try { raw = await fs.promises.readFile(RADAR_START, 'utf8'); of = JSON.parse(raw) || {}; } catch { return false; }        // none yet, or half a file: as it was
  if (raw === radarStart.raw) return false;
  for (const [model, runs] of Object.entries(of)) {
    for (const [tag, r] of Object.entries(runs || {})) {
      if (RUN_RE.test(tag) && r?.at !== radarStart.of[model]?.[tag]?.at) for (const v of r?.vars || []) if (VAR_RE.test(v)) hotForget(frameDir(model, tag, v));
    }
  }
  radarStart = { raw, of };
  return true;
}
/** The catalogue with each run's radar start: `radar: { at, to, vars }`. */
export const withRadarStart = (models, of) => (models || []).map((m) => (!of?.[m.id] ? m
  : { ...m, runs: (m.runs || []).map((r) => { const s = of[m.id][runTag(r.run)]; return s ? { ...r, radar: { at: s.at, to: s.to, vars: s.vars || [] } } : r; }) }));
/* As soon as a newer image is in (27 Dec 2026, `newImage`) and every ten minutes: exit 0 at once when there is nothing to do. One at a
   time and never beside the catalogue, which reads and writes the same runs; one that is due while the catalogue is being made starts
   when that is done. */
let aheadBusy = false, aheadDue = false, imageSeen = null;
/** After every look at the radar: an image that had not come in before is carried on at once (while the last one still is, a minute later). */
async function newImage() {
  if (aheadBusy) return;
  const at = (await readJsonAsync(path.join(DATA, 'live', 'radar', 'index.json')))?.times?.at?.(-1);
  if (!at || at === imageSeen) return;
  imageSeen = at;
  refreshAhead();
}
function refreshAhead() {
  if (aheadBusy) return;
  if (catalogBusy) { aheadDue = true; return; }
  aheadDue = false;
  aheadBusy = true;
  let done = false;
  const child = python(['mdata.ahead'], async (code, err) => {
    if (done) return;
    done = true;
    clearTimeout(limit);
    aheadBusy = false;
    if (code) console.warn(`[modeldata] the radar in the first hours of MWUK and MWUK SHORT failed: ${err.split('\n').filter(Boolean).slice(-1)[0] || code}`);
    if (roundDue) refreshCatalog();                                      // the round that was left out for it, now and not with the next one
    if (await readRadarStart()) await refreshPoint(catalogNow());
  }, { MDATA_LANE: 'background' });
  const limit = setTimeout(() => {
    if (done) return;
    done = true;
    aheadBusy = false;
    console.warn('[modeldata] the radar in the first hours of MWUK and MWUK SHORT ran past 8 min: stopped');
    try { child.kill(); } catch { /* gone */ }
  }, 8 * 60 * 1000);
  limit.unref();
}

/* the run the page opens on: the newest run that reaches most of the way (UKV runs every hour, but only some go beyond T+12), or
   (29 Dec 2026) five days ahead, and the UKV's two days. ECMWF's 06 and 18 UTC runs end at T+144, 49 steps where the others have 85, and the
   UKV's three-hourly ones at T+54, 55 steps where two a day have 121: both just short of most of the way. The page never opened on one,
   and none of ECMWF's were made ahead: at 18:35 that day it opened the UKV on its 03 UTC run and ECMWF on its 00 UTC one. */
const FAR = 120, FAR_OF = { ukv: 48 };
const farEnough = (m, r, most) => r.steps.length >= 0.6 * most || Math.max(...r.steps) >= (FAR_OF[m.id] || FAR);
const longest = (runs) => Math.max(0, ...runs.map((r) => r.steps.length));
export function defaultRun(m) {
  const runs = m.runs.filter((r) => !r.kept);                      // a run kept only for its reach is never the default
  return runs.find((r) => farEnough(m, r, longest(runs))) || runs[0] || m.runs[0];
}
/** The run that is coming in: newer than the one the page opens on, and one it will open on once more of it is out, as it did on the last run of the same
    hour. GFS's files take an hour and three quarters to come: its first maps used to wait until 60 % of them were there. Or null.
    Where that run is gone, the one of twelve hours before tells as well: DWD takes the ICON run of the day before away within minutes of the new one's
    first hour, so nothing of ICON's 18 UTC run of 29 Dec 2026 was made from 20:41 until most of it was out, twenty minutes later (the user: "it is not
    loading in new data properly"), and it was so four times a day. */
export function comingRun(m) {
  const runs = m.runs.filter((r) => !r.kept), n = runs[0], hour = (r) => new Date(r.run).getUTCHours();
  if (!n || n.complete || n === defaultRun(m)) return null;
  const older = m.runs.slice(m.runs.indexOf(n) + 1);
  const last = older.find((r) => hour(r) === hour(n)) || older.find((r) => hour(r) % 12 === hour(n) % 12);
  return last && farEnough(m, last, longest(runs)) ? n : null;
}

/** ICON-EU's runs in between, to two days (03, 09, 15 and 21 UTC): the page opens on the long ones, so nothing of these was there for whoever picked the
    newest (29 Dec 2026). The newest one, whole or coming in, or null. */
const BETWEEN_TOO = new Set(['icon', 'icon_europe']);
export function shortRun(m) {
  const n = BETWEEN_TOO.has(m.id) ? m.runs.find((r) => !r.kept) : null;
  return n && n !== defaultRun(m) && n !== comingRun(m) ? n : null;
}

/* Warmed in the background (one job at a time) for each model's default run: these much-used layers
   as the run's steps reach AWS, and every other layer of the run as soon as it is fully published
   (catalog.complete), so a layer is there before anyone asks. A new default run takes over the
   queue; one that is no longer the default is dropped from it. */
const PREFETCH = ['precip_rate', 'precip_total', 't2', 'gust10', 'mslp', 'refc', 'cape_mu'];
/* next, for every model (the ones warmed with PREFETCH only too): the layers most opened after those (the jobs of
   16-17 Nov 2026, the Location page's own aside) */
const POPULAR = ['ptype', 'wind10', 't850', 'tcc', 'snow_depth', 'snow_acc', 'wx', 'td2'];
/* MWUK's own two models, MWUK (the consensus) and MWUK SHORT (the mix), are made from the other models' layers.
   17 Nov 2026: four layers of each were made ahead (before, none). 4 Dec 2026, the user: "make it so both the
   MWUK models are preloaded": now the same much-used and popular layers as the UKV, ECMWF and GFS (those each
   has: 12 of the 14), for the run on show, and like those three a new run is held back until its much-used
   layers are in (pickShown). The members' layers they are made from are fetched and made for them in the
   background (mdata/consensus.py, mdata/mix.py). */
const OWN_LAYERS = [...PREFETCH, ...POPULAR];
/* and over the whole of Europe: the same, but for the upper-air ones and the radar picture (25 Dec 2026) */
const WIDE_LAYERS = ['precip_rate', 'precip_total', 't2', 'gust10', 'mslp', 'ptype', 'wind10', 'tcc', 'snow_depth', 'snow_acc', 'wx'];
/* MWUK's chance of rain too (mdata/chance.py; after the rain, whose job counts the votes for it): every place shows it */
const withChance = (vs) => [...MWUK_FIRST, ...vs.filter((v) => !MWUK_FIRST.includes(v))];
/* (and MWUK Europe's dew point: with these the places there have it for their own, europePlaces) */
const OWN_WARM = { consensus: withChance(OWN_LAYERS), mix: OWN_LAYERS, consensus_eu: withChance(WIDE_LAYERS.flatMap((v) => (v === 't2' ? [v, 'td2'] : [v]))), mix_eu: WIDE_LAYERS };

/* Two lanes, each one job at a time: 'fast' (radar, lightning, the current-conditions analysis)
   and 'sat' (satellite imagery). Satellite catch-up after the PC has slept is long, and in one job
   it held the radar and "right now" on the night before for half an hour. */
const liveBusy = { fast: false, sat: false };
function refreshLive(lane) {
  if (liveBusy[lane]) return;
  liveBusy[lane] = true;
  python(['mdata.live', 'update', lane], (code, err) => {
    liveBusy[lane] = false;
    if (code) console.warn(`[modeldata] live ${lane} update failed: ${err.split('\n').filter(Boolean).slice(-1)[0] || code}`);
    if (lane === 'fast') newImage();
  });
}

/* When each run first showed up (15 Nov 2026, the next-run countdown): learned run by run as the
   catalogue lists them, so the page can say when the next run is due. Runs listed the first time the
   record is made are marked unknown (0), not "now", so they never skew how late runs usually land. */
const ARRIVALS_FILE = path.join(DATA, 'run_arrivals.json');
let arrivals = readJson(ARRIVALS_FILE) || {};
let lastNote = 0;
function noteArrivals(cat) {
  const now = Date.now();
  /* runs that turned up while the catalogue was not being watched (the server starting, or a gap of more
     than 15 minutes), and all but the newest of several turning up at once, have no known time (0) */
  const blind = !lastNote || now - lastNote > 15 * 60e3;
  lastNote = now;
  let changed = false;
  for (const m of [...(cat?.models || []), ...(cat?.ensembles || [])]) {
    if (STATIC_RUNS.has(m.id)) continue;
    const first = !arrivals[m.id];
    const seen = (arrivals[m.id] ||= {});
    const fresh = (m.runs || []).map((r) => r.run).filter((r) => seen[r] == null).sort();
    fresh.forEach((r, i) => { seen[r] = first || blind || i < fresh.length - 1 ? 0 : now; changed = true; });
    const keys = Object.keys(seen).sort();
    for (const k of keys.slice(0, Math.max(0, keys.length - 40))) { delete seen[k]; changed = true; }
  }
  if (changed) fs.promises.writeFile(ARRIVALS_FILE, JSON.stringify(arrivals)).catch(() => {});
}
const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
/* each model's next run: when it starts (its usual spacing after the last) and, once two arrivals
   have been seen, when it usually lands */
function nextRuns() {
  const out = {};
  for (const [id, seen] of Object.entries(arrivals)) {
    if (STATIC_RUNS.has(id)) continue;
    const runs = Object.keys(seen).sort();
    const times = runs.map((r) => Date.parse(r));
    const gaps = times.slice(1).map((t, i) => t - times[i]).filter((g) => g > 0);
    const every = median(gaps.slice(-8));                  // of the last ones: MWUK went from every six hours to every three on 26 Dec 2026
    if (!every) continue;
    /* as long as the runs of the same hour took (29 Dec 2026): ECMWF's 00 and 12 UTC runs take over an hour longer than its others */
    const next = times[times.length - 1] + every, lag = lagOf(seen, new Date(next).toISOString());
    out[id] = { next: new Date(next).toISOString(), every_h: every / 3600e3, due: lag ? new Date(next + lag.usual).toISOString() : null,
      latency_min: lag ? Math.round(lag.usual / 60e3) : null, seen: lag?.of || 0 };
  }
  return out;
}

/* Shared views (15 Nov 2026): the page posts a 1200 x 630 picture of its map with the view's address
   (?m=&r=&v=&t=&at=...); /m/<id> is a small page whose link preview (Open Graph and Twitter cards) is
   that picture and which sends a person on to the Model Data page as it was. Kept on D: under
   modeldata/shares, at most 3000 (the oldest go first); 20 an hour from one address, 400 a day in all. */
const SHARES = path.join(DATA, 'shares');
const SHARE_W = 1200, SHARE_H = 630;
const shareHits = new Map();
let shareDay = { day: '', n: 0 };
function shareLimited(ip) {
  const now = Date.now(), day = new Date().toISOString().slice(0, 10);
  if (shareDay.day !== day) shareDay = { day, n: 0 };
  if (shareDay.n >= 400) return true;
  const a = (shareHits.get(ip) || []).filter((t) => now - t < 3600e3);
  if (a.length >= 20) return true;
  a.push(now); shareHits.set(ip, a); shareDay.n += 1;
  if (shareHits.size > 5000) shareHits.clear();
  return false;
}
/* a JPEG's width and height (its first SOF marker), or null */
function jpegSize(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1], len = b.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
    i += 2 + len;
  }
  return null;
}
const escHtml = (x) => String(x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SAFE_Q = /^[A-Za-z0-9_.,:;~%=&+\-]*$/;
async function pruneShares() {
  try {
    const names = (await fs.promises.readdir(SHARES)).filter((n) => n.endsWith('.json'));
    if (names.length <= 3000) return;
    const st = await Promise.all(names.map(async (n) => [n, (await fs.promises.stat(path.join(SHARES, n))).mtimeMs]));
    st.sort((a, b) => a[1] - b[1]);
    for (const [n] of st.slice(0, names.length - 2500)) {
      const id = n.slice(0, -5);
      await fs.promises.rm(path.join(SHARES, n), { force: true });
      await fs.promises.rm(path.join(SHARES, `${id}.jpg`), { force: true });
    }
  } catch { /* nothing to prune */ }
}

/* Météo-France's files have no index: each new ARPEGE and AROME run's files are walked in the
   background as soon as they are listed (mdata/mf.py prewalk), one run at a time, so the first
   layer opened (ARPEGE's upper air took about 90 s) finds them ready (15 Nov 2026) */
const prewalked = new Set();
let prewalkBusy = false;
function prewalkMF(cat) {
  if (prewalkBusy) return;
  for (const id of ['arpege', 'arome']) {
    const m = cat?.models?.find((x) => x.id === id);
    const r = m?.runs?.[0];
    const k = r && `${id}/${r.run}/${r.steps?.length}`;            // walked again as a run's later files arrive
    if (!r || prewalked.has(k)) continue;
    prewalkBusy = true;
    prewalked.add(k);
    python(['mdata.mf', 'prewalk', id, r.run], (code, err) => {
      prewalkBusy = false;
      if (code) { prewalked.delete(k); console.warn(`[modeldata] ${id} prewalk failed: ${err.split('\n').filter(Boolean).slice(-1)[0] || code}`); }
    }, { MDATA_GRID: id === 'arome' ? 'uk' : 'eu', MDATA_LANE: 'background' });
    return;
  }
}

/* A run that is coming in is added to by the dozen steps, not at every round: some of its layers are worked out from all of its steps again each time.
   ICON's are not (mdata/job.py), and some eleven hours of it come out between two rounds: at every one. */
const DOZEN = 12, FEWER = { icon: 4, icon_europe: 4 };
export const enoughMore = (model, r, made) => r.steps.length - made >= (r.complete ? 1 : FEWER[model] || DOZEN);
async function worthMore(model, r, v) {
  const st = await readJsonAsync(path.join(frameDir(model, runTag(r.run), v), 'status.json'));
  return st?.state !== 'complete' || enoughMore(model, r, st.steps?.length || 0);
}

/* A run is out (server/runWatch.js): its model's runs are read again by themselves, in seconds, beside the radar's turn too; right after a round of all
   models when one is under way. */
const landed = new Set();
let roundDue = false;                                                // a round left out for the radar's turn, or for a listing of a few models' runs
function takeIn(models = []) {
  for (const m of models) landed.add(m);
  if (!landed.size || catalogBusy) return;
  const ids = [...landed];
  landed.clear();
  refreshCatalog(ids);
}
function refreshCatalog(only = null) {
  if (catalogBusy) { roundDue ||= !only && catalogBusy === 'some'; return; }
  if (aheadBusy && !only) { roundDue = true; return; }               // the radar's turn takes a minute or so: right after it, then
  if (!only) roundDue = false;
  if (aheadBusy && only?.includes('mix')) { only = only.filter((x) => x !== 'mix'); roundDue = true; }          // MWUK SHORT's run begins with the radar, whose turn it is: with the round right after it
  catalogBusy = only ? 'some' : 'all';
  /* a catalogue that hangs (it wrote catalog.json at 18:25 on 30 Nov 2026 and then sat for days, waiting on
     the network or the failing D: drive) held catalogBusy, so no new run was ever cubed for the Location
     page: one that runs past 8 minutes is stopped, and the next refresh starts afresh */
  let done = false;
  const child = python(['mdata.catalog', ...(only ? ['only', ...only] : [])], async (code, err) => {
    if (done) return;
    done = true;
    clearTimeout(limit);
    catalogBusy = false;
    if (code) { console.warn(`[modeldata] catalogue failed: ${err.slice(-300)}`); takeIn(); return; }
    try {
      const cat = await readJsonAsync(path.join(DATA, 'catalog.json'));
      if (cat) catCache = { at: Date.now(), cat };
      noteArrivals(cat);
      const warm = [];
      /* how much is made before anyone asks (MODELDATA_WARM): the popular layers of the UKV, ECMWF and GFS (core,
         the default); all of it; the much-used and popular layers and MWUK's own; the much-used only; or nothing */
      for (const m of WARM === 'off' ? [] : cat?.models || []) {
        if (MIRRORED.has(m.id) || (NO_WARM.has(m.id) && !(OWN_WARM[m.id] && WARM !== 'prefetch'))) continue;
        /* 'core': the UKV, ECMWF and GFS only (and the ECMWF ENS mean's two layers, a five-minute wait otherwise),
           and MWUK's own two models' much-used and popular layers (OWN_WARM). 4 Dec 2026, the user: MWUK "is taking extremely long
           times to load anything": under 'core' it was never made ahead, so its first open of a layer waited for
           nine members' whole runs of it, most of them fetched and made right then on the server's two cores. */
        if (WARM === 'core' && !CORE_MODELS.has(m.id) && !WARM_ONLY[m.id] && !OWN_WARM[m.id]) continue;
        const r = m.runs?.length ? defaultRun(m) : null;
        if (!r) continue;
        const tag = r.run.replace(/[-:]/g, '').replace(/\+0000$/, 'Z').slice(0, 13) + 'Z';
        const only = OWN_WARM[m.id] || WARM_ONLY[m.id];
        const first = aheadLayers(m);
        /* the run that is coming in: its much-used layers as its files come (29 Dec 2026). Not the totals of the Met Office's models, which are added up
           from every step again each time there is one more */
        const coming = OWN_WARM[m.id] ? null : comingRun(m) || shortRun(m);
        if (coming) for (const v of first) if (!(['precip_total', 'snow_total'].includes(v) && ['ukv', 'mo_global'].includes(m.id)) && await worthMore(m.id, coming, v)) warm.push([m.id, runTag(coming.run), v]);
        const popular = only || WARM === 'prefetch' ? [] : POPULAR.filter((x) => m.variables?.includes(x) && !first.includes(x));
        const rest = WARM === 'all' && r.complete && !WARM_FIRST_ONLY.has(m.id) && !only ? (m.variables || []).filter((x) => !first.includes(x) && !popular.includes(x)) : [];
        for (const v of [...first, ...popular, ...rest]) warm.push([m.id, tag, v]);
      }
      for (const e of WARM === 'off' ? [] : (cat?.ensembles || []).filter((x) => OWN_ENS[x.id])) {          // MWUK's own ten, of the run MWUK shows
        const r = ownShow(e);
        if (r) for (const f of OWN_ENS_WARM) if (e.fields.includes(f)) warm.push([e.id, runTag(r), f]);
      }
      for (const m of WARM === 'off' ? [] : (cat?.models || []).filter((x) => STATIC_RUNS.has(x.id))) {
        for (const r of m.runs || []) for (const v of REPLAY_WARM.filter((x) => m.variables?.includes(x))) warm.push([m.id, runTag(r.run), v]);
      }
      const firstOf = new Map(warm.map((w) => [w, { rank: rankOf(...w, true), seq: 0 }]));
      warm.sort((a, b) => before(firstOf.get(a), firstOf.get(b)));       // in the order they are to be made: the first to be queued takes a worker with nothing to do
      const wanted = new Set(warm.map(([mid, tag, v]) => `${mid}/${tag}/${v}`));
      for (let i = queue.length - 1; i >= 0; i--) if (queue[i].prefetch === true && !wanted.has(queue[i].key)) queue.splice(i, 1);
      for (const [mid, tag, v] of warm) await ensureJobAsync(mid, tag, v, true);
      await pickShown(cat).catch((e) => console.warn(`[modeldata] the run on show: ${e.message}`));
      prewalkMF(cat);
      await readRadarStart();                                            // a run made just now may have begun from the radar itself
      await refreshPoint(cat);
    } catch (e) {
      console.warn(`[modeldata] after the catalogue: ${e.message}`);
    }
    if (landed.size) takeIn();
    else if (aheadDue) refreshAhead();
    else if (roundDue) refreshCatalog();
  });
  const limit = setTimeout(() => {
    if (done) return;
    done = true;
    catalogBusy = false;
    console.warn('[modeldata] catalogue ran past 8 min: stopped');
    try { child.kill(); } catch { /* gone */ }
  }, 8 * 60 * 1000);
  limit.unref();
}

/* ── point cubes for the Location page ───────────────────────────────────── */
export const POINT_DIR = path.join(DATA, 'point');
/* must match mdata/point.py POINT_VARS */
const POINT_VARS = ['t2', 'td2', 'rh2', 'tskin', 'wind10', 'gust10', 'wdir10', 'mslp', 'precip_rate', 'precip_step',
  'snow_rate', 'snow_step', 'hail_rate', 'tcc', 'lcc', 'mcc', 'hcc', 'cloud_base', 'vis', 'fog', 'cape_mu', 'lightning',
  'frz', 'snow_swe', 'sw_down', 'uv_down'];
const runTag = (iso) => iso.replace(/[-:]/g, '').slice(0, 13) + 'Z';
const tagMs = (t) => Date.UTC(+t.slice(0, 4), +t.slice(4, 6) - 1, +t.slice(6, 8), +t.slice(9, 11), +t.slice(11, 13));
export function builtCubes() {
  try { return fs.readdirSync(POINT_DIR).filter((t) => RUN_RE.test(t) && fs.existsSync(path.join(POINT_DIR, t, 'manifest.json'))).sort(); } catch { return []; }
}
async function builtCubesAsync() {
  try {
    const names = (await fs.promises.readdir(POINT_DIR)).filter((t) => RUN_RE.test(t));
    const have = await Promise.all(names.map((t) => fs.promises.access(path.join(POINT_DIR, t, 'manifest.json')).then(() => true, () => false)));
    return names.filter((_, i) => have[i]).sort();
  } catch { return []; }
}

/* ── version 2 (15 Nov 2026, mdata/point.py cube2) ─────────────────────────────────────────────
   The Location page's hours from the UKV, its days from MWUK SHORT (the UKV and DWD ICON-EU), and the
   days beyond that from the Met Office Global: each a cube a place is read from in one go. MWUK's (26 Dec
   2026) is laid over all of them. The frames each needs are queued in the 'point' lane, then its cube is built, one at
   a time; so are MWUK's, for its newest run, since that evening: left to the warming, they waited behind the maps nobody
   had asked for, and the places had the run before an hour and a half after the maps had the new one. The Mix's
   step amounts are made by point.py from the UKV's and ICON's own (ICON's come with the Mix's rates),
   and the Global's few fields and steps (from T+90) are read by point.py itself. */
export const POINT2_DIR = path.join(DATA, 'point2');
const POINT2_VARS = {
  ukv: [...POINT_VARS, 'snow_cond', 'snow_depth'],
  mix: ['t2', 'td2', 'rh2', 'tskin', 'wind10', 'gust10', 'wdir10', 'mslp', 'precip_rate', 'snow_rate', 'tcc', 'lcc',
    'mcc', 'hcc', 'vis', 'sw_down', 'snow_cond', 'snow_depth'],
  mo_global: [],
  consensus: ['t2', 'td2', 'wind10', 'gust10', 'mslp', 'tcc', 'vis', 'fog_chance', 'snow_depth', 'precip_rate'],
};
const MWUK_ALSO = ['ptype', 'precip_total', 'rain_chance'];              // what its amounts and its chance are made from as well (point.py _mwuk_rain, _own_chance)
const SHARES_MADE = 1;                                                    // mdata/phase.py MADE: how its share of snow is made
const MWUK_TO = 168;                                                     // and SPECS.consensus.to_lead
const MOG_FROM = 90;                                                     // mdata/point.py SPECS.mo_global.from_lead
async function built2(model) {
  try {
    const dir = path.join(POINT2_DIR, model);
    const names = (await fs.promises.readdir(dir)).filter((t) => RUN_RE.test(t)).sort();
    const mans = await Promise.all(names.map((t) => readJsonAsync(path.join(dir, t, 'manifest.json'))));
    return names.map((t, i) => ({ tag: t, man: mans[i] })).filter((x) => x.man);
  } catch { return []; }
}
/* The runs to cube: the newest long one (the UKV's 03Z and 15Z to T+120, the Global's 00Z and 12Z to T+168; MWUK SHORT's
   three-hourly runs are all long ones since 29 Dec 2026, T+111 or more) and, for the UKV, the newest shorter one once it is
   three hours newer than that and than every cube built (topped up as it grows): so is MWUK SHORT's newest while it is still
   arriving. A place's first two days then come from a run at most about six hours old. */
export function targets2(cat, model, built) {
  const m = cat?.models?.find((x) => x.id === model);
  if (!m?.runs?.length) return [];
  const top = (r) => Math.max(...r.steps);
  if (model === 'consensus') return m.runs.filter((r) => top(r) >= 120 && !r.kept).slice(0, 2);      // the newest made whole: the one before it meanwhile
  const need = model === 'mix' ? 108 : model === 'mo_global' ? 168 : 120;          // (point.py LONG)
  const long = m.runs.find((r) => top(r) >= need && (model !== 'mo_global' || r.complete));
  if (model === 'mo_global') return long ? [long] : [];
  const short = m.runs.find((r) => top(r) >= 54 && !r.kept);
  const ref = Math.max(built.length ? tagMs(built[built.length - 1].tag) : 0, long ? tagMs(runTag(long.run)) : 0);
  const out = long ? [long] : [];
  if (short && short !== long && (tagMs(runTag(short.run)) - ref >= 3 * 3600e3 || built.some((x) => x.tag === runTag(short.run)))) out.unshift(short);
  return out;
}
/** The layers a run's cube is made from, each [model, layer, its run]. MWUK SHORT's step amounts are made from its UKV run's own (the same
    run, the same tag) and, past the hours of that, from the long run's that goes on (mdata/mix.py): those too. */
export const cubeNeeds = (model, r) => {
  const tag = runTag(r.run), from = model === 'mix' ? [tag, ...(r.pair?.long ? [runTag(r.pair.long)] : [])] : [];
  return [...POINT2_VARS[model].map((v) => [model, v, tag]), ...from.flatMap((t) => [['ukv', 'precip_step', t], ['ukv', 'snow_step', t]]),
    ...(model === 'consensus' ? MWUK_ALSO.map((v) => [model, v, tag]) : [])];
};
/* the version 1 cubes, once the page reads version 2: gone (each 0.5-1.2 GB) */
async function pruneLegacy() {
  if ((await built2('ukv')).length < 2) return;
  for (const t of await builtCubesAsync()) await fs.promises.rm(path.join(POINT_DIR, t), { recursive: true, force: true }).catch(() => {});
}

/* The radar's hours ahead (23 Dec 2026, the user: "make it so the MWUK SHORT model replaces the UKV model for the radar
   forecast"). MWUK SHORT has a run for each of the UKV's, every hour. The rain of its newest and what kind it is are made
   as soon as the run is listed, before anyone opens a radar (and the UKV's own kind beside them: the iPhone app draws the
   UKV ahead until its next version). */
const AHEAD_H = 9;
async function keepAhead(cat) {
  const r = cat?.models?.find((x) => x.id === 'mix')?.runs?.[0];
  if (!r) return;
  for (const [m, v] of [['mix', 'precip_rate'], ['mix', 'ptype'], ['ukv', 'ptype']]) await ensureJobAsync(m, runTag(r.run), v, 'point');
}
/** Which run the radar goes on with after `from` (ms): the newest whose rain is made for nearly all of the hours ahead,
    or the one with the most of them. `runs`: [{ run, steps }], newest first; `made(tag)`: a Set of the steps its rain is
    made for. { tag, runMs, steps } or null. */
export async function pickAhead(runs, made, from, hours = AHEAD_H) {
  let best = null;
  for (const r of runs.slice(0, 8)) {
    const runMs = Date.parse(r.run), tag = runTag(r.run);
    const want = r.steps.filter((h) => runMs + h * 3600e3 > from && runMs + h * 3600e3 <= from + hours * 3600e3);
    if (want.length < 3) continue;
    const done = await made(tag);
    const steps = want.filter((h) => done.has(h));
    if (steps.length >= 3 && steps.length > (best?.steps.length || 0)) best = { tag, runMs, steps };
    if (steps.length >= hours - 2) break;
  }
  return best;
}
const stepsMade = async (model, tag, v) => {
  const st = await readJsonAsync(path.join(frameDir(model, tag, v), 'status.json'));
  return new Set(st && !outdated(model, st) ? st.done || [] : []);
};
/** The radar's hours after its newest scan: { model, name, run, steps: [{ h, ms, typed, r }] } from MWUK SHORT, or null. Its first hours have
    the radar in them, and their maps are made again as newer images come in: `r` is the image's time in such an hour's (as lib/radarStart). */
export async function radarAhead(from, given = null) {
  await radarFirst;                                          // just started: which image is in which run is still being read
  const of = given || radarStart.of;
  const m = catalogNow()?.models?.find((x) => x.id === 'mix');
  const got = m && await pickAhead(m.runs || [], (tag) => stepsMade('mix', tag, 'precip_rate'), from);
  if (!got) return null;
  const typed = await stepsMade('mix', got.tag, 'ptype');
  const radar = of.mix?.[got.tag], r = radar?.at && runTag(radar.at).replace(/\D/g, '').slice(2);
  return { model: 'mix', name: m.label, run: got.tag, runMs: got.runMs, steps: got.steps.map((h) => ({ h, ms: got.runMs + h * 3600e3, typed: typed.has(h), ...(r && h <= radar.to ? { r } : {}) })) };
}

let pointBusy = false;
/* layers of a model's earlier runs still waiting in the Location page's lane: the warming's again, which drops what it no longer wants */
function letGo(model, tag) {
  for (const q of queue) {
    const [m, r, v] = q.key.split('/');
    if (m !== model || r === tag || q.prefetch !== 'point') continue;
    q.prefetch = true;
    q.rank = rankOf(m, r, v, true);
  }
}
/* MWUK Europe's cube, for the places there (28 Dec 2026, mdata/world.py mwuk; laid over the Met Office Global's by server/worldWeather.js):
   out of the maps that are made ahead anyway, once all of a run's are whole. Nothing is asked for here; it is looked at when there is no
   cube of the UK's to build, and those do not wait for it. */
const EUROPE_FROM = ['t2', 'td2', 'wind10', 'gust10', 'mslp', 'tcc', 'precip_rate', 'ptype', 'precip_total', 'rain_chance'];      // world.py MWUK_MAPS, MWUK_ALSO
/** The run to make it from now, or null: of the catalogue's MWUK Europe (`m`) the newest one out to five days whose maps are whole
    (`whole(tag)`), unless its cube is there (`have(tag)`: its manifest) out of maps made the way they are now. */
export async function europeDue(m, { have, whole }) {
  for (const r of m.runs.filter((x) => Math.max(...x.steps) >= 120 && !x.kept).slice(0, 2)) {
    const tag = runTag(r.run), man = await have(tag);
    if (man && man.steps.length >= r.steps.filter((h) => h <= MWUK_TO).length && EUROPE_FROM.every((v) => (man.made?.[v] ?? 0) === (m.made?.[v] ?? 0))) return null;
    if (await whole(tag)) return tag;
  }
  return null;
}
const europe = { busy: false, failed: null, at: 0 };
async function europePlaces(cat) {
  const m = cat?.models?.find((x) => x.id === 'consensus_eu');
  if (!m || europe.busy) return;
  const tag = await europeDue(m, {
    have: (t) => readJsonAsync(path.join(DATA, 'world', 'mwuk', t, 'manifest.json')),
    whole: async (t) => (await Promise.all(EUROPE_FROM.map((v) => readJsonAsync(path.join(frameDir('consensus_eu', t, v), 'status.json'))))).every((st) => st?.state === 'complete' && !grown('consensus_eu', t, st)),
  });
  if (!tag || europe.busy || (europe.failed === tag && Date.now() - europe.at < 30 * 60e3)) return;            // (tried a while ago: not over and over)
  europe.busy = true;
  python(['mdata.world', 'mwuk', runIso(tag)], (code, err) => {
    Object.assign(europe, { busy: false, failed: code ? tag : null, at: Date.now() });
    if (code) console.warn(`[modeldata] the places in Europe from ${tag} failed: ${err.split('\n').filter(Boolean).slice(-1)[0] || code}`);
  }, { MDATA_GRID: 'eu', MDATA_LANE: 'background' });
}
async function refreshPoint(cat) {
  await keepAhead(cat);
  for (const model of ['ukv', 'consensus', 'mix', 'mo_global']) {
    const built = await built2(model), runs = targets2(cat, model, built);
    if (model === 'consensus' && runs.length) letGo(model, runTag(runs[0].run));
    for (const r of runs) {
      const tag = runTag(r.run);
      const have = built.find((x) => x.tag === tag)?.man;
      if (model === 'consensus' && built.some((x) => x.tag > tag)) break;     // a newer one is there already
      const want = r.steps.filter((h) => (model === 'mo_global' ? h >= MOG_FROM : model !== 'consensus' || h <= MWUK_TO)).length;
      /* built, the run has not grown since, and every field is in it (a cube made by hand before its
         frames were all made had no rain amounts, so no chances: 30 Nov 2026) */
      const made = cat?.models?.find((x) => x.id === model)?.made;                            // (nor has the way its rain is made changed)
      const way = model === 'consensus' ? made && 1e9 * (made.vis || 0) + 1e8 * SHARES_MADE + 1000 * ((made.precip_rate || 0) + (made.rain_chance || 0)) + (made.precip_total || 0) : made?.precip_rate;
      if (have && have.steps.length >= want && POINT2_VARS[model].every((v) => have.vars?.[v]) && (way == null || have.made === way)) {
        if (model !== 'consensus') continue;
        /* up to date, but the radar in its first hours is older than the maps': those hours once more, beside the cube */
        const at = radarStart.of.consensus?.[tag]?.at;
        if (at && !pointBusy && Date.parse(at) > Date.parse((await readJsonAsync(path.join(POINT2_DIR, model, tag, 'radar.json')))?.at || have.radar?.at || 0)) {
          pointBusy = true;
          python(['mdata.point', 'radar', runIso(tag)], (code, err) => {
            pointBusy = false;
            if (code) console.warn(`[modeldata] the radar in the point cube of ${tag} failed: ${err.split('\n').filter(Boolean).slice(-1)[0] || code}`);
          }, { MDATA_GRID: 'uk', MDATA_LANE: 'background' });
          return;
        }
        break;
      }
      const need = cubeNeeds(model, r);
      const sts = await Promise.all(need.map(([m, v, t]) => readJsonAsync(path.join(frameDir(m, t, v), 'status.json'))));
      const ready = sts.every((st, i) => st?.state === 'complete' && !grown(need[i][0], need[i][2], st));
      if (!ready) { if (model !== 'consensus' || r === runs[0]) need.forEach(([m, v, t], i) => ensureJob(m, t, v, 'point', null, sts[i])); continue; }
      if (pointBusy) return;
      pointBusy = true;
      python(['mdata.point', 'cube2', model, runIso(tag)], (code, err) => {
        pointBusy = false;
        if (code) console.warn(`[modeldata] point cube ${model} ${tag} failed: ${err.split('\n').filter(Boolean).slice(-1)[0] || code}`);
        else if (model === 'ukv') pruneLegacy().catch(() => {});
      }, { MDATA_GRID: gridOf(model), MDATA_THREADS: '6', MDATA_LANE: 'background' });
      return;                                                              // one cube at a time
    }
  }
  await europePlaces(cat);
}

export function mountModelData(app) {
  fs.mkdirSync(DATA, { recursive: true });
  mountPlaceFigures(app, { DATA });                // the main figures at a place, from the map's own frames
  mountModelExtras(app, { DATA });                 // every model at a pin, soundings, cross-sections, the air's path, scenarios, roads (16 Nov 2026)
  mountEnsemble(app, { frameDir, ensureJob: (m, r, v) => ensureJob(m, r, v), catalog: catalogNow, defaultRun });   // the Ensemble view: Lows and Highs, the control run, every member at a place (9 Dec 2026)
  if (!fs.existsSync(path.join(DATA, 'static', 'sat_day.jpg'))) python(['mdata.static'], (c, e) => c && console.warn(`[modeldata] static build failed: ${e.slice(-300)}`));
  if (!fs.existsSync(path.join(DATA, 'static', 'eu', 'sat_day.jpg'))) {
    python(['mdata.static'], (c, e) => c && console.warn(`[modeldata] wide static build failed: ${e.slice(-300)}`), { MDATA_GRID: 'eu' });
  }
  workers.begin();                                 // one Python a grid kept ready for the layers (server/mdWorkers.js)
  /* what the workers are doing: for checking the loading (17 Nov 2026) */
  app.get('/api/modeldata/workers', (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.json({ workers: workers.stats(), running: [...running.entries()].map(([k, e]) => ({ key: k, lane: e.prefetch, for: Math.round((Date.now() - e.started) / 1000), stopping: e.killed })),
      queued: queue.length, waiting: queue.filter((q) => !q.prefetch).map((q) => q.key) });
  });
  /* MODELDATA_TEST=1: a copy of this module run beside the site on a copy of its data, to test the layers' jobs
     (17 Nov 2026): none of the site's own upkeep (catalogue, warming, live layers, long range) */
  let refreshLong = () => {};
  if (process.env.MODELDATA_TEST !== '1') {
    refreshCatalog();
    setInterval(() => refreshCatalog(), 3 * 60 * 1000).unref();      // every model's runs and steps
    /* and each model's new run within seconds (server/runWatch.js) */
    const listed = (id) => { const c = catalogNow(); return [...(c?.models || []), ...(c?.ensembles || [])].find((m) => m.id === id)?.runs?.map((r) => ({ run: r.run, to: r.steps?.at(-1) ?? -1 })) || []; };
    createWatch({ runsOf: listed, seenOf: (id) => arrivals[id] || {}, here: (models, run, to) => { console.log(`[modeldata] the ${new Date(run).getUTCHours()} UTC run of ${models[0]} is out to T+${to}`); takeIn(models); } }).begin();
    setInterval(() => watchJobs().catch(() => {}), 5 * 60 * 1000).unref();   // a layer that stands still
    radarFirst = readRadarStart();
    setInterval(refreshAhead, 10 * 60 * 1000).unref();       // MWUK's first hours from the newest radar image (and as soon as one is in)
    refreshLive('fast');
    setInterval(() => refreshLive('fast'), 60 * 1000).unref();       // radar, lightning, right now: within a minute of reaching AWS
    refreshLive('sat');
    setInterval(() => refreshLive('sat'), 3 * 60 * 1000).unref();    // satellite imagery

    /* Long range (15 Nov 2026): the stratospheric polar vortex and the MJO (mdata/longrange.py), made
       again every 6 hours; what does not change (past days, a GEFS run already read) is kept, not fetched */
    let longBusy = false;
    refreshLong = () => {
      if (longBusy) return;
      longBusy = true;
      python(['mdata.longrange'], (code, err) => {
        longBusy = false;
        if (code) console.warn(`[modeldata] long range failed: ${err.split('\n').filter(Boolean).slice(-1)[0] || code}`);
      }, { MDATA_GRID: 'eu', MDATA_LANE: 'background' });
    };
    setTimeout(refreshLong, 90 * 1000).unref();
    setInterval(refreshLong, 6 * 3600 * 1000).unref();
  }
  /* each model's next run and when it usually lands (the countdown beside the run) */
  /* a shared view: its picture and address in, its link out */
  app.post('/api/modeldata/share', async (req, res) => {
    const ip = String(req.get('cf-connecting-ip') || req.get('x-forwarded-for') || req.ip || '').split(',')[0].trim();
    if (shareLimited(ip)) return res.status(429).json({ error: 'Too many links made just now: try again in a while.' });
    const { img, q, title, desc } = req.body || {};
    const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(img || ''));
    if (!m) return res.status(400).json({ error: 'No picture came with it.' });
    const buf = Buffer.from(m[1], 'base64');
    const wh = jpegSize(buf);
    if (buf.length > 1.5e6 || !wh || wh[0] !== SHARE_W || wh[1] !== SHARE_H) return res.status(400).json({ error: 'That picture is not one the page makes.' });
    const query = String(q || '');
    if (query.length > 1500 || !SAFE_Q.test(query)) return res.status(400).json({ error: 'That address is not one the page makes.' });
    const id = crypto.randomBytes(6).toString('base64url');
    try {
      await fs.promises.mkdir(SHARES, { recursive: true });
      await fs.promises.writeFile(path.join(SHARES, `${id}.jpg`), buf);
      await fs.promises.writeFile(path.join(SHARES, `${id}.json`), JSON.stringify({
        q: query, title: String(title || 'Model Data').slice(0, 140), desc: String(desc || '').slice(0, 300), at: new Date().toISOString(),
      }));
    } catch { return res.status(500).json({ error: 'The link could not be saved.' }); }
    pruneShares();
    res.json({ id, url: `/m/${id}` });
  });
  app.get('/api/modeldata/share/:id.jpg', (req, res) => {
    const { id } = req.params;
    if (!/^[A-Za-z0-9_-]{6,16}$/.test(id)) return res.status(404).end();
    const f = path.join(SHARES, `${id}.jpg`);
    if (!fs.existsSync(f)) return res.status(404).end();
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.type('image/jpeg').sendFile(f);
  });
  app.get('/m/:id', (req, res) => {
    const { id } = req.params;
    const meta = /^[A-Za-z0-9_-]{6,16}$/.test(id) ? readJson(path.join(SHARES, `${id}.json`)) : null;
    if (!meta || !SAFE_Q.test(meta.q || '')) return res.redirect(302, '/ModelData');
    const proto = String(req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
    const host = String(req.get('x-forwarded-host') || req.get('host') || 'localhost:8787').split(',')[0].trim();
    const base = `${proto}://${host}`;
    const to = `/ModelData${meta.q ? `?${meta.q}` : ''}`;
    const img = `${base}/api/modeldata/share/${id}.jpg`;
    const t = escHtml(meta.title), d = escHtml(meta.desc || 'Weather model maps on MyWeatherUK');
    res.set('Cache-Control', 'public, max-age=600');
    res.type('html').send(`<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t} · MyWeatherUK</title>
<meta name="description" content="${d}">
<meta property="og:type" content="website"><meta property="og:site_name" content="MyWeatherUK">
<meta property="og:title" content="${t}"><meta property="og:description" content="${d}">
<meta property="og:url" content="${escHtml(`${base}/m/${id}`)}">
<meta property="og:image" content="${escHtml(img)}"><meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="${SHARE_W}"><meta property="og:image:height" content="${SHARE_H}">
<meta property="og:image:alt" content="${t}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${t}">
<meta name="twitter:description" content="${d}"><meta name="twitter:image" content="${escHtml(img)}">
<meta http-equiv="refresh" content="0; url=${escHtml(to)}">
</head><body style="font-family:system-ui,sans-serif"><p><a href="${escHtml(to)}">Open the map on MyWeatherUK</a></p>
<script>location.replace(${JSON.stringify(to)})</script></body></html>`);
  });

  app.get('/api/modeldata/nextruns', (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.json(nextRuns());
  });

  app.get('/api/modeldata/longrange', (req, res) => {
    const f = path.join(DATA, 'longrange.json');
    if (!fs.existsSync(f)) { refreshLong(); return res.status(503).json({ error: 'the long-range charts are being made, try again in a few minutes' }); }
    res.set('Cache-Control', 'no-cache');
    res.sendFile(f);
  });

  /* The catalogue from memory, compressed (3 Dec 2026): it was read off the data drive for every visitor, 80 kB
     as it stood, and while that drive was busy with frames it took 1.5-4.5 s to come. */
  let catWire = { cat: null, raw: null, gz: null, tag: '', show: '' };
  app.get('/api/modeldata/catalog', (req, res) => {
    const cat = catalogNow();
    if (!cat) return res.status(503).json({ error: 'catalogue is being built, try again in a minute' });
    const show = `${[...shown].join('|')}|${radarStart.raw}`;                     // the run each much-used model opens on (pickShown), and the radar in MWUK's first hours
    if (catWire.cat !== cat || catWire.show !== show) {
      const held = (m) => shown.has(m.id) && m.runs?.some((r) => r.run === shown.get(m.id));
      const raw = Buffer.from(JSON.stringify({ ...cat, ens_chances: true, models: withRadarStart(cat.models, radarStart.of).map((m) => (held(m) ? { ...m, show: shown.get(m.id) } : m)),
        ensembles: (cat.ensembles || []).map((e) => (OWN_ENS[e.id] ? { ...e, show: ownShow(e) } : e)) }));
      catWire = { cat, show, raw, gz: zlib.gzipSync(raw, { level: 6 }), tag: `"${crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16)}"` };
    }
    res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache', ETag: catWire.tag, Vary: 'Accept-Encoding' });
    if (req.headers['if-none-match'] === catWire.tag) return res.status(304).end();
    if (/\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) { res.set('Content-Encoding', 'gzip'); return res.end(catWire.gz); }
    res.end(catWire.raw);
  });

  /* Which of a run's layers are made (3 Dec 2026). The page asks this once the layer on screen is in, and brings
     the made ones into the browser ahead of anyone choosing them, so the next layer opens at once. Unlike a
     layer's status this starts no job: asking about every layer would queue every layer. */
  const madeCache = new Map();           // model/run -> { at, layers }
  app.get('/api/modeldata/made/:model/:run', async (req, res) => {
    const { model, run } = req.params;
    if (!(MODELS.has(model) || ENS_MODELS.has(model)) || !RUN_RE.test(run)) return res.status(400).json({ error: 'bad request' });
    const key = `${model}/${run}`;
    let c = madeCache.get(key);
    if (!c || Date.now() - c.at > 20000) {
      const dir = path.dirname(frameDir(model, run, 'x'));
      const names = (await fs.promises.readdir(dir).catch(() => [])).filter((n) => VAR_RE.test(n));
      const layers = {};
      await Promise.all(names.map(async (n) => {
        const st = await readJsonAsync(path.join(dir, n, 'status.json'));
        if (st?.done?.length && !outdated(model, st)) layers[n] = { done: st.done.length, complete: st.state === 'complete' && !grown(model, run, st) };
      }));
      c = { at: Date.now(), layers };
      madeCache.delete(key);
      madeCache.set(key, c);
      while (madeCache.size > 60) madeCache.delete(madeCache.keys().next().value);
    }
    res.set('Cache-Control', 'no-cache');
    res.json({ layers: c.layers });
  });

  app.get(['/api/modeldata/static/:file', '/api/modeldata/static/:grid/:file'], (req, res) => {
    const { grid, file } = req.params;
    if (!STATIC_FILES.has(file) || (grid && !GRIDS.has(grid))) return res.status(404).end();
    const f = path.join(DATA, 'static', ...(grid && grid !== 'uk' ? [grid] : []), file);
    if (!fs.existsSync(f)) return res.status(503).json({ error: 'map layers are being built' });
    res.set('Cache-Control', 'public, max-age=86400');
    res.sendFile(f);
  });

  const valid = (p) => (MODELS.has(p.model) || ENS_MODELS.has(p.model)) && RUN_RE.test(p.run) && VAR_RE.test(p.v);

  app.get('/api/modeldata/frames/:model/:run/:v/status', async (req, res) => {
    if (!valid(req.params)) return res.status(400).json({ error: 'bad request' });
    const { model, run, v } = req.params;
    const st = await readJsonAsync(path.join(frameDir(model, run, v), 'status.json'));
    /* only a run of the catalogue is made (or one that the site's own jobs ask for): a made-up one would get a folder, and the real runs
       be cleared away as older than it (28 Dec 2026) */
    if (stepsNow(model, run) == null && !isDirectLocalRequest(req)) {
      res.set('Cache-Control', 'no-cache');
      return st && !outdated(model, st) ? res.json(st) : res.status(404).json({ state: 'gone', done: [], missing: [], error: 'This run is not kept any more.' });
    }
    /* nor a layer the model does not have (29 Dec 2026: a page on snow depth that was turned to ARPEGE asked for ARPEGE's, and a worker looked for it in
       all 103 hours of the run) */
    if (!hasLayer(catalogNow(), model, v) && !isDirectLocalRequest(req)) {
      res.set('Cache-Control', 'no-cache');
      return res.status(404).json({ state: 'gone', done: [], missing: [], error: 'This model has no such layer.' });
    }
    const key = `${model}/${run}/${v}`;
    const first = /^\d{1,3}$/.test(String(req.query.first || '')) ? Number(req.query.first) : null;
    /* bg=1: MWUK's member layers asked for by its own background job (mdata/consensus.py _subjob), made as the
       warming's; otherwise someone is looking at this layer now */
    const bg = req.query.bg === '1';
    if (!bg) watched.set(key, Date.now());
    const r = running.get(key);
    /* not being made and not finished; or being made in the background while someone now waits for it */
    if (!st || (r ? !bg && r.prefetch && !r.killed : st.state !== 'complete' || grown(model, run, st))) ensureJob(model, run, v, bg, first, st);
    else if (!r && st.state === 'complete' && holeRetryDue(key, st, run)) requeue(model, run, v);   // its missing steps, tried again
    else if (first != null && st.state !== 'complete' && ENS_MODELS.has(model)) {
      /* a running ensemble job builds around where the viewer is now */
      fs.promises.writeFile(path.join(frameDir(model, run, v), 'focus.json'), JSON.stringify({ step: first })).catch(() => {});
    }
    if (bg) hurry(key);
    res.set('Cache-Control', 'no-cache');
    res.json(st && !outdated(model, st) ? { ...st, queued: queue.some((q) => q.key === key) } : { state: 'queued', done: [], missing: [] });
  });

  /* live layers: satellite images, radar frames, lightning */
  const BETWEEN = new Set(['radar_mid', 'radar_type_mid', 'now_ptype_mid']);     // the radar's pictures between its images (mdata/between.py)
  const LIVE_PRODUCTS = new Set(['sat_ir', 'sat_vis', 'sat_geo', 'sat_true', 'sat_fog', 'sat_wv', 'sat_airmass', 'sat_conv', 'sat_cth', 'radar',
    'now_t2', 'now_td2', 'now_rh2', 'now_wind10', 'now_wdir10', 'now_gust10', 'now_mslp', 'now_windchill', 'now_feels', 'now_tcc', 'now_vis', 'now_wx',
    'now_ptype', 'radar_type']);

  /* the radar's kinds are told again as the analysis comes in and when somebody reports what is falling: kept by a browser for two minutes only */
  const TOLD = 'public, max-age=120', TOLD_AGAIN = new Set(['now_ptype', 'radar_type']);

  /* observed days (mdata/now.py): each day's extremes, rainfall total and lightning, kept for good */
  const OBS_DIR = path.join(DATA, 'observed');
  const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
  const OBS_FILE_RE = /^(t2_max|t2_min|td2_max|td2_min|rh2_max|rh2_min|wind10_max|gust10_max|mslp_max|mslp_min|windchill_min|feels_max|feels_min|precip_total|rain_rate_max)\.bin$/;
  app.get('/api/modeldata/observed/days', (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.json(readJson(path.join(OBS_DIR, 'days.json')) || { days: [] });
  });
  app.get('/api/modeldata/observed/:day/:file', (req, res) => {
    const { day, file } = req.params;
    if (!DAY_RE.test(day)) return res.status(400).end();
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
    const cache = day < today ? 'public, max-age=3600' : 'no-cache';           // today's keep changing
    if (file === 'summary.json' || file === 'strikes.json') {
      const f = path.join(OBS_DIR, day, file);
      if (!fs.existsSync(f)) return res.status(404).end();
      res.set('Cache-Control', cache);
      return res.sendFile(f);
    }
    if (!OBS_FILE_RE.test(file)) return res.status(400).end();
    const f = path.join(OBS_DIR, day, file);
    if (!fs.existsSync(f)) return res.status(404).end();
    res.set({ 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'gzip', 'Cache-Control': cache });
    fs.createReadStream(f).pipe(res);
  });
  app.get('/api/modeldata/live/catalog', (req, res) => {
    const f = path.join(DATA, 'live', 'catalog.json');
    if (!fs.existsSync(f)) return res.status(503).json({ error: 'live layers are starting' });
    res.set('Cache-Control', 'no-cache');
    res.sendFile(f);
  });
  app.get('/api/modeldata/live/lightning', (req, res) => {
    const f = path.join(DATA, 'live', 'lightning.json');
    if (!fs.existsSync(f)) return res.json({ strikes: [] });
    res.set('Cache-Control', 'no-cache');
    res.sendFile(f);
  });
  /* A frame file as it is (gzip), opened without waiting on the disk (16 Nov 2026). Each frame used to
     be checked with existsSync first: on the busy D: drive that held the whole server up, so a run's
     frames came out ~0.6 s apart and every other request waited behind them. The headers that let a
     browser keep it go out only once the file has opened, so a missing frame is never kept as missing. */
  const IMMUTABLE = 'public, max-age=86400, immutable';
  const sendGz = (res, f, cache = IMMUTABLE) => {
    const s = fs.createReadStream(f);
    s.once('open', () => { res.set({ 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'gzip', 'Cache-Control': cache }); s.pipe(res); });
    s.once('error', (e) => { if (!res.headersSent) res.status(e.code === 'ENOENT' ? 404 : 500).end(); else res.destroy(e); });
  };
  app.get('/api/modeldata/live/:product/:time', (req, res) => {
    const { product, time } = req.params;
    const f = path.join(DATA, 'live', product, time);
    if (BETWEEN.has(product) && /\.bin$/.test(time) && BETWEEN_RE.test(time.slice(0, -4))) return sendGz(res, f, product === 'radar_mid' ? IMMUTABLE : TOLD);
    const m = /^(\d{8}T\d{4})\.(jpg|png|bin)$/.exec(time);
    if (!LIVE_PRODUCTS.has(product) || !m) return res.status(400).end();
    if (m[2] === 'bin') return sendGz(res, f, TOLD_AGAIN.has(product) ? TOLD : product.startsWith('now_') && madeAgain(m[1]) ? 'no-cache' : IMMUTABLE);
    res.sendFile(f, { headers: { 'Cache-Control': IMMUTABLE } }, (e) => { if (e && !res.headersSent) res.status(404).end(); });
  });

  const makeChance = chanceMaker();
  app.get('/api/modeldata/frames/:model/:run/:v/:step', (req, res) => {
    if (!valid(req.params) || !/^\d{1,3}$/.test(req.params.step)) return res.status(400).end();
    const { model, run, v, step } = req.params, ask = chanceAsked(req.query);
    if (ask === false || (ask && !ENS_MODELS.has(model))) return res.status(400).end();
    const f = path.join(frameDir(model, run, v), `${step}.bin`);
    const send = (b) => { res.set({ 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'gzip', 'Cache-Control': IMMUTABLE }); res.end(b); };
    if (ask) return void answerChance(res, f, ask, { kept: hotGet, keep: hotPut, make: makeChance, send });
    const b = hotGet(f);                                                   // kept in memory (hotPut)
    if (b) return send(b);
    fs.promises.readFile(f).then((buf) => { hotPut(f, buf); send(buf); }, (e) => res.status(e.code === 'ENOENT' ? 404 : 500).end());
  });
}
