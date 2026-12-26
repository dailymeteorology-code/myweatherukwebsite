/**
 * MWUK FROST on the site: MyWeatherUK's snow model (tools/tcm-frost), which runs on GitHub's servers
 * every six hours and publishes each run as Release assets (tcm-frost) in three parts: the UK and
 * Ireland at 2 km (uk), Europe at 5 km (eu) and the air over both at 10 km (air: how cold, how moist
 * and how much it is lifted). This mirrors the newest runs of each and serves them:
 *
 *   GET /api/frost/runs[?region=eu]              the runs on hand, newest first, each with its layers and
 *                                                the run of the air that goes with it
 *   GET /api/frost/frame/:part/:tag/:v/:lead     one map (gzip: u32 head length, JSON head, a byte a cell)
 *   GET /api/frost/point?lat=&lon=[&region=][&run=TAG]
 *                                                a place's whole forecast: chance, risk and snow expected,
 *                                                what lies, period by period, and each day
 *   GET /api/frost/terrain[?region=eu]           the height of every cell
 *
 * Model Data shows the UK's runs as a model of its own ('frost': server/modelData.js reads the frames
 * from here), and the Location page shows a place's snow risk (frostPoint).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { releaseAssets } from './githubReleases.js';
import { madeNow, readStarts, runHere } from './runClock.js';

const inflate = promisify(zlib.inflate), gunzip = promisify(zlib.gunzip), gzip = promisify(zlib.gzip);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const STATIC = path.join(HERE, '..', 'tools', 'tcm-frost', 'static');
export const FROST_DATA = process.env.FROST_DATA || (fs.existsSync('D:/') ? 'D:/MyWeatherUK-data/frost' : path.join(process.cwd(), 'server', 'data', 'frost'));
/* the parts: where each is kept, and for how long (tools/tcm-frost/frost/config.py KEEP_H). The newest run of a part
   stays however old it is */
export const PARTS = {
  uk: { dir: path.join(FROST_DATA, 'runs'), keepH: 48, dem: 'dem2km.npy' },
  eu: { dir: path.join(FROST_DATA, 'runs-eu'), keepH: 24, dem: 'dem5km_eu.npy' },
  air: { dir: path.join(FROST_DATA, 'runs-air'), keepH: 24 },
};
export const FROST_RUNS = PARTS.uk.dir;
const TAG_RE = /^\d{8}T\d{4}Z$/;
const VAR_RE = /^[a-z0-9_]{2,20}$/;
const ASSET_RE = /^frost-(?:(eu|air)-)?(\d{10})\.tar\.gz$/;
const RISK_NAMES = ['None', 'Low', 'Moderate', 'High', 'Severe'];
const H = 3600e3;

const tagMs = (t) => Date.UTC(+t.slice(0, 4), +t.slice(4, 6) - 1, +t.slice(6, 8), +t.slice(9, 11), +t.slice(11, 13));
const readJson = async (f) => { try { return JSON.parse(await fs.promises.readFile(f, 'utf8')); } catch { return null; } };
const tagsIn = async (part) => { try { return (await fs.promises.readdir(PARTS[part].dir)).filter((x) => TAG_RE.test(x)).sort().reverse(); } catch { return []; } };
/** What an asset of the release holds: { part, tag }, or null. */
export function assetOf(name) {
  const m = ASSET_RE.exec(name || '');
  return m && { part: m[1] || 'uk', tag: `${m[2].slice(0, 8)}T${m[2].slice(8, 10)}00Z` };
}
/** Which runs of a part are past their time: older than it keeps them, the newest never. */
export const pastTime = (part, tags, now = Date.now()) => [...tags].sort().reverse().slice(1).filter((t) => tagMs(t) < now - PARTS[part].keepH * H);

/* ── the runs on hand ── */
const lists = {};                                         // part -> { at, list }
/* the layers of a run as the page needs them: true where a layer has every time of the run, else its own times */
const fieldsOf = (m) => m.fields && Object.fromEntries(Object.entries(m.fields).map(([v, leads]) => [v, leads.length === m.leads.length ? true : leads]));
async function listOf(part) {
  if (Date.now() - (lists[part]?.at || 0) < 30000) return lists[part].list;
  const list = [];
  for (const n of await tagsIn(part)) {
    const m = await readJson(path.join(PARTS[part].dir, n, 'manifest.json'));
    if (!m) continue;
    const fields = fieldsOf(m);
    list.push(part === 'air' ? { tag: n, run: m.run, created: m.created, leads: m.leads, fields, grid: m.grid, sources: m.sources }
      : { tag: n, run: m.run, created: m.created, engine: m.engine, members: m.members, sources: m.sources, days: m.days, leads: m.leads,
        ...(fields && { fields, grid: m.grid, began: m.began }) });
  }
  lists[part] = { at: Date.now(), list };
  return list;
}
/** A region's runs, newest first, each with the air of the same time, or of the run before while that is still to come. */
export async function frostRuns(region = 'uk') {
  const [runs, air] = await Promise.all([listOf(region === 'eu' ? 'eu' : 'uk'), listOf('air')]);
  return runs.map((r) => {
    const a = r.fields && air.find((x) => x.tag <= r.tag && tagMs(r.tag) - tagMs(x.tag) <= 12 * H);
    return a ? { ...r, air: a } : r;
  });
}

/* ── the mirror ── */
async function fetchTo(url, file) {
  const ac = new AbortController();
  let stall = setTimeout(() => ac.abort(new Error('stalled')), 90000);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'MyWeatherUK-FROST' }, signal: ac.signal });
    if (!r.ok) throw new Error(`${r.status}`);
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    const { pipeline } = await import('node:stream/promises');
    const { Readable, Transform } = await import('node:stream');
    const tick = new Transform({ transform(chunk, _e, cb) { clearTimeout(stall); stall = setTimeout(() => ac.abort(new Error('stalled')), 90000); cb(null, chunk); } });
    await pipeline(Readable.fromWeb(r.body), tick, fs.createWriteStream(file + '.part'), { signal: ac.signal });
    await fs.promises.rename(file + '.part', file);
  } finally {
    clearTimeout(stall);
    await fs.promises.rm(file + '.part', { force: true }).catch(() => {});
  }
}
const untar = (tgz, dir) => new Promise((ok) => {
  const p = spawn('tar', ['-xzf', tgz, '-C', dir], { windowsHide: true });
  p.on('exit', (code) => ok(code));
  p.on('error', () => ok(1));
});
const stampOf = (a) => `${a.size}|${a.updated_at || ''}`;

let syncing = null;
export const syncFrost = (fresh = false) => { if (!syncing) syncing = syncOnce(fresh).finally(() => { syncing = null; }); return syncing; };
/* While a run is being made its file is looked for every minute, so that it is here soon after it is finished (26 Dec 2026, with the
   countdown of the Run status page). The file's name is known, and asking for it does not count against GitHub's hourly limit. */
const ON_CLOCK = { uk: 'frost', eu: 'frost_eu' };
async function everyMinute() {
  await readStarts('frost');
  for (const [part, model] of Object.entries(ON_CLOCK)) {
    const run = madeNow(model), at = run && new Date(run).toISOString().replace(/[-:]/g, '');
    if (!run || fs.existsSync(path.join(PARTS[part].dir, `${at.slice(0, 13)}Z`, 'manifest.json'))) continue;      // one that is made again waits for the next look at them all
    const name = `frost-${part === 'uk' ? '' : `${part}-`}${at.slice(0, 11).replace('T', '')}.tar.gz`;
    try {
      const r = await fetch(`https://github.com/${process.env.NOVA_REPO || 'dailymeteorology-code/myweatherukwebsite'}/releases/download/tcm-frost/${name}`,
        { method: 'HEAD', headers: { 'User-Agent': 'MyWeatherUK-FROST' }, signal: AbortSignal.timeout(20000) });
      if (r.ok) { await syncFrost(true); return; }
    } catch { /* the next look is a minute away */ }
  }
}
async function syncOnce(fresh) {
  const got = [];
  try {
    const dl = path.join(FROST_DATA, '_dl'), now = Date.now();
    await fs.promises.rm(dl, { recursive: true, force: true });
    for (const p of Object.values(PARTS)) await fs.promises.mkdir(p.dir, { recursive: true });
    const assets = (await releaseAssets('tcm-frost', fresh)).map((a) => ({ a, ...assetOf(a.name) })).filter((x) => x.tag)
      .filter((x) => tagMs(x.tag) >= now - PARTS[x.part].keepH * H)
      .sort((x, y) => y.tag.localeCompare(x.tag) || Object.keys(PARTS).indexOf(x.part) - Object.keys(PARTS).indexOf(y.part));   // newest first
    for (const { a, part, tag } of assets) {
      const dir = path.join(PARTS[part].dir, tag);
      let stamp = null;
      try { stamp = await fs.promises.readFile(path.join(dir, '.release-asset'), 'utf8'); } catch { /* not here */ }
      if (stamp === stampOf(a)) continue;
      const tgz = path.join(dl, a.name), tmp = path.join(dl, `x-${part}-${tag}`);
      try {
        await fetchTo(a.browser_download_url, tgz);
        await fs.promises.mkdir(tmp, { recursive: true });
        const code = await untar(tgz, tmp);
        if (code === 0 && fs.existsSync(path.join(tmp, tag, 'manifest.json'))) {
          await fs.promises.writeFile(path.join(tmp, tag, '.release-asset'), stampOf(a));
          await fs.promises.rm(dir, { recursive: true, force: true });
          await fs.promises.rename(path.join(tmp, tag), dir);
          got.push(part === 'uk' ? tag : `${part} ${tag}`);
          if (ON_CLOCK[part]) runHere(ON_CLOCK[part], tagMs(tag), Date.parse(a.updated_at));
          forget(part, tag);
        }
      } catch (e) {
        console.warn(`[frost] ${a.name}: ${e.message}`);                    // the others need not wait for it
      }
      await fs.promises.rm(tmp, { recursive: true, force: true });
      await fs.promises.rm(tgz, { force: true });
    }
    for (const part of Object.keys(PARTS)) {
      for (const n of pastTime(part, await tagsIn(part), now)) { await fs.promises.rm(path.join(PARTS[part].dir, n), { recursive: true, force: true }); forget(part, n); }
    }
    if (got.length) console.log(`[frost] mirrored ${got.join(', ')}`);
  } catch (e) {
    console.warn(`[frost] sync: ${e.message}`);
  }
}
function forget(part, tag) {
  delete lists[part];
  for (const m of [places, blocks]) for (const k of m.keys()) if (k.startsWith(`${part}|${tag}`)) m.delete(k);
}

/* ── the maps: Lambert azimuthal equal-area on WGS84, a place on the earth to a cell ── */
const DEG = Math.PI / 180;
const A = 6378137, FL = 1 / 298.257223563, E2 = FL * (2 - FL), E = Math.sqrt(E2);
const qf = (s) => (1 - E2) * (s / (1 - E2 * s * s) - (1 / (2 * E)) * Math.log((1 - E * s) / (1 + E * s)));
const QP = qf(1), RQ = A * Math.sqrt(QP / 2);
export const GRIDS = {
  uk: { lat0: 54.9, lon0: -2.5, nx: 1042, ny: 970, dx: 2000, x0: -1158000, y_top: 902000 },
  eu: { lat0: 52, lon0: 10, nx: 1020, ny: 840, dx: 5000, x0: -1918500, y_top: 2287500 },
};
for (const g of Object.values(GRIDS)) {
  g.B1 = Math.asin(qf(Math.sin(g.lat0 * DEG)) / QP);
  g.D = (A * Math.cos(g.lat0 * DEG) / Math.sqrt(1 - E2 * Math.sin(g.lat0 * DEG) ** 2)) / (RQ * Math.cos(g.B1));
}
/** The cell a place is in, as [column, row] of a region's map (x0 and y_top are the first cell's middle), or null off it. */
export function cellOf(region, lat, lon) {
  const g = GRIDS[region], b = Math.asin(qf(Math.sin(lat * DEG)) / QP), dl = (lon - g.lon0) * DEG;
  const bb = RQ * Math.sqrt(2 / (1 + Math.sin(g.B1) * Math.sin(b) + Math.cos(g.B1) * Math.cos(b) * Math.cos(dl)));
  const x = bb * g.D * Math.cos(b) * Math.sin(dl), y = (bb / g.D) * (Math.cos(g.B1) * Math.sin(b) - Math.sin(g.B1) * Math.cos(b) * Math.cos(dl));
  const col = Math.round((x - g.x0) / g.dx), row = Math.round((g.y_top - y) / g.dx);
  return row >= 0 && row < g.ny && col >= 0 && col < g.nx ? [col, row] : null;
}
/* the cell itself, then its neighbours, nearest first: a coastal place just off the land takes the nearest land within two cells */
const NEAR = [];
for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) if (x * x + y * y <= 4) NEAR.push([x, y]);
NEAR.sort((a, b) => a[0] ** 2 + a[1] ** 2 - b[0] ** 2 - b[1] ** 2);
function nearestLand(region, lat, lon, find) {
  const c = cellOf(region, lat, lon), g = GRIDS[region];
  if (!c) return -1;
  for (const [dx, dy] of NEAR) {
    const x = c[0] + dx, y = c[1] + dy;
    const i = x < 0 || y < 0 || x >= g.nx || y >= g.ny ? -1 : find(y * g.nx + x);
    if (i >= 0) return i;
  }
  return -1;
}

/* ── a place's forecast ── */
/* bytes back to values, as the frames encode them */
const decode = ({ lo, hi, scale }, q) => (q === 255 ? null : scale === 'sqrt' ? (Math.sqrt(lo) + (q / 254) * (Math.sqrt(hi) - Math.sqrt(lo))) ** 2 : lo + (q / 254) * (hi - lo));
const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
const r0 = (v) => (v == null ? null : Math.round(v));
const kept = (m, k, make, most) => {                      // made once, the most lately used few kept
  let p = m.get(k);
  if (p) { m.delete(k); m.set(k, p); return p; }
  p = make().catch((e) => { m.delete(k); throw e; });
  m.set(k, p);
  while (m.size > most) m.delete(m.keys().next().value);
  return p;
};
const places = new Map(), blocks = new Map();

/* _place.bin (tools/tcm-frost/frost/output.py): the head and the cells' list are read once, then only the block a place is in */
const openPlace = (part, tag) => kept(places, `${part}|${tag}`, async () => {
  const file = path.join(PARTS[part].dir, tag, '_place.bin'), fh = await fs.promises.open(file, 'r');
  try {
    const a = Buffer.alloc(8);
    await fh.read(a, 0, 8, 0);
    if (a.toString('latin1', 0, 4) !== 'FRP2') throw new Error('not a place file');
    const n = a.readUInt32LE(4), h = Buffer.alloc(n);
    await fh.read(h, 0, n, 8);
    const head = JSON.parse(h.toString('utf8')), z = Buffer.alloc(head.idx_bytes);
    await fh.read(z, 0, z.length, 8 + n);
    const raw = await inflate(z), idx = new Uint32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + 4 * head.cells));
    const find = (k) => { let lo = 0, hi = idx.length - 1; while (lo <= hi) { const m = (lo + hi) >> 1; if (idx[m] === k) return m; if (idx[m] < k) lo = m + 1; else hi = m - 1; } return -1; };
    return { file, head, idx, find, at: 8 + n + head.idx_bytes };
  } finally { await fh.close(); }
}, 6);
const blockOf = (P, part, tag, b) => kept(blocks, `${part}|${tag}|${b}`, async () => {
  const [off, len] = P.head.blocks[b], z = Buffer.alloc(len), fh = await fs.promises.open(P.file, 'r');
  try { await fh.read(z, 0, len, P.at + off); } finally { await fh.close(); }
  return inflate(z);
}, 10);

async function placeOf(part, run, lat, lon) {
  const P = await openPlace(part, run.tag), { head } = P;
  const i = nearestLand(part, lat, lon, P.find);
  if (i < 0) return null;
  const b = Math.floor(i / head.block), j = i - b * head.block, m = Math.min(head.block, head.cells - b * head.block);
  const buf = await blockOf(P, part, run.tag, b), nL = head.leads.length, nD = head.days.length, D0 = head.series.length * nL * m;
  const at = (v, L) => { const s = head.series.indexOf(v); return s < 0 ? null : decode(head.enc[v], buf[(s * nL + L) * m + j]); };
  const dayAt = (v, d) => { const s = head.day_vars.indexOf(v); return s < 0 ? null : buf[D0 + (s * nD + d) * m + j]; };
  return {
    steps: head.leads.map((lead, L) => ({ lead, valid: head.valid[L], acc_cm: r1(at('snow_expected', L)), chance: r0(at('snow_chance', L)), risk: at('snow_risk', L),
      lying: r1(at('snow_lying', L)), lying_chance: r0(at('lying_chance', L)), ice: r0(at('ice_chance', L)), kind: at('kind', L), line: r0(at('snow_line', L)), t2: r1(at('t2', L)), drift: r0(at('drift', L)) })),
    days: head.days.map((date, d) => {
      const risk = dayAt('risk', d);
      return { date, cm: r1(decode(head.enc.snow_24h, dayAt('cm', d))), p0: dayAt('p0', d), p1: dayAt('p1', d), p5: dayAt('p5', d), p10: dayAt('p10', d), risk, riskName: RISK_NAMES[risk],
        lying: r1(decode(head.enc.snow_lying, dayAt('lying', d))), usual: dayAt('usual', d) };
    }),
  };
}
/** Every land cell's days in a run, as the outlooks need them (server/snowOutlook.js): { days: [dates], idx: the cells, vars: { cm, p0, p1, p5,
    p10, risk, lying, usual: a byte for every day and cell (day after day) }, enc }. */
export async function frostDays(part, tag) {
  const file = path.join(PARTS[part].dir, tag, '_place.bin'), P = await openPlace(part, tag), { head } = P, n = head.cells, nD = head.days.length;
  const vars = Object.fromEntries(head.day_vars.map((v) => [v, new Uint8Array(nD * n)])), fh = await fs.promises.open(file, 'r');
  try {
    for (let b = 0, a = 0; a < n; b += 1, a += head.block) {
      const [off, len] = head.blocks[b], z = Buffer.alloc(len), m = Math.min(head.block, n - a);
      await fh.read(z, 0, len, P.at + off);
      const raw = await inflate(z);
      let o = head.series.length * head.leads.length * m;
      for (const v of head.day_vars) for (let d = 0; d < nD; d += 1, o += m) vars[v].set(raw.subarray(o, o + m), d * n + a);
    }
  } finally { await fh.close(); }
  return { days: head.days, idx: P.idx, vars, enc: head.enc };
}
/* the runs made before 23 December 2026 have a single cube of every place instead (_point.bin); gone from the site two days later */
const oldCube = (tag) => kept(places, `uk|${tag}|old`, async () => {
  const raw = await gunzip(await fs.promises.readFile(path.join(FROST_RUNS, tag, '_point.bin')));
  const n = raw.readUInt32LE(0), head = JSON.parse(raw.subarray(4, 4 + n).toString('utf8'));
  let o = 4 + n;
  const at = new Map();
  for (let i = 0; i < head.cells; i++) at.set(raw.readUInt32LE(o + 4 * i), i);
  o += 4 * head.cells;
  const days = o + head.cells * head.leads.length * 3;
  return { head, at, raw, series: o, days };
}, 6);
async function oldPlaceOf(run, lat, lon) {
  const { head, at, raw, series, days } = await oldCube(run.tag), L = head.leads.length, D = head.days.length;
  const i = nearestLand('uk', lat, lon, (k) => at.get(k) ?? -1);
  if (i < 0) return null;
  return {
    steps: head.leads.map((lead, j) => { const o = series + (i * L + j) * 3; return { lead, valid: head.valid[j], acc_cm: r1(decode(head.enc.snow_expected || head.enc.snow_acc, raw[o])), chance: raw[o + 1], risk: raw[o + 2] }; }),
    days: head.days.map((date, j) => { const o = days + (i * D + j) * 6; return { date, cm: r1(decode(head.enc.snow_24h, raw[o])), p0: raw[o + 1], p1: raw[o + 2], p5: raw[o + 3], p10: raw[o + 4], risk: raw[o + 5], riskName: RISK_NAMES[raw[o + 5]] }; }),
  };
}

/** A place's snow forecast from a run (the newest by default); null where it has none. With no region asked for it is the UK
    and Ireland's at 2 km where that covers the place, else Europe's. */
export async function frostPoint(lat, lon, tag = null, region = null) {
  for (const part of region ? [region] : ['uk', 'eu']) {
    const runs = await listOf(part), run = tag ? runs.find((r) => r.tag === tag) : runs[0];
    if (!run) continue;
    const p = run.fields ? await placeOf(part, run, lat, lon) : await oldPlaceOf(run, lat, lon);
    if (p) return { run: run.run, tag: run.tag, region: part, created: run.created, members: run.members, engine: run.engine, ...p };
  }
  return null;
}

/* ── the ground: every cell's height (the model's own, tools/tcm-frost/static), read once and kept, gzip:
   [u32 head length][head JSON {nx, ny}][int16 heights] ── */
async function readNpy(file) {
  const b = await fs.promises.readFile(file);
  const major = b[6], start = major === 1 ? 10 : 12;
  const hl = major === 1 ? b.readUInt16LE(8) : b.readUInt32LE(8);
  const header = b.subarray(start, start + hl).toString('latin1');
  const shape = (/'shape':\s*\(([^)]*)\)/.exec(header)?.[1] || '').split(',').map((s) => s.trim()).filter(Boolean).map(Number);
  return { descr: /'descr':\s*'([^']+)'/.exec(header)?.[1], shape, data: b.subarray(start + hl) };
}
const dems = new Map();
/** The height of the ground (m) at a place: the UK and Ireland's map at 2 km where it covers it, else Europe's at 5 km; null off both. */
export async function groundAt(lat, lon) {
  for (const region of ['uk', 'eu']) {
    const c = cellOf(region, lat, lon);
    if (!c) continue;
    const dem = await kept(dems, region, () => readNpy(path.join(STATIC, PARTS[region].dem)), 2);
    return dem.data.readInt16LE(2 * (c[1] * GRIDS[region].nx + c[0]));
  }
  return null;
}
const grounds = new Map();
const terrain = (region) => kept(grounds, region, async () => {
  const dem = await readNpy(path.join(STATIC, PARTS[region].dem)), [ny, nx] = dem.shape;
  if (dem.descr !== '<i2' || nx !== GRIDS[region].nx || ny !== GRIDS[region].ny) throw new Error(`terrain: unexpected ${dem.descr} ${dem.shape}`);
  const head = Buffer.from(JSON.stringify({ nx, ny })), len = Buffer.alloc(4);
  len.writeUInt32LE(head.length);
  return gzip(Buffer.concat([len, head, dem.data.subarray(0, 2 * nx * ny)]));
}, 2);

export function mountTcmFrost(app) {
  for (const p of Object.values(PARTS)) fs.mkdirSync(p.dir, { recursive: true });
  setTimeout(syncFrost, 30e3).unref?.();
  setInterval(() => syncFrost(), 10 * 60e3).unref?.();
  setInterval(everyMinute, 60e3).unref?.();
  const regionOf = (q) => (q === 'eu' ? 'eu' : 'uk');
  app.get('/api/frost/terrain', async (req, res) => {
    try {
      const gz = await terrain(regionOf(req.query.region));
      res.set({ 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'gzip', 'Cache-Control': 'public, max-age=86400' });
      res.end(gz);
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });
  app.get('/api/frost/runs', async (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.json({ runs: await frostRuns(regionOf(req.query.region)) });
  });
  /* a map as it is on the disk; its address carries when the run was made (?v=), so a browser may keep it */
  app.get('/api/frost/frame/:part/:tag/:v/:lead', (req, res) => {
    const { part, tag, v, lead } = req.params;
    if (!Object.hasOwn(PARTS, part) || !TAG_RE.test(tag) || !VAR_RE.test(v) || !/^\d{1,3}$/.test(lead)) return res.status(400).end();
    const s = fs.createReadStream(path.join(PARTS[part].dir, tag, v, `${lead}.bin`));
    s.once('open', () => { res.set({ 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'gzip', 'Cache-Control': 'public, max-age=86400, immutable' }); s.pipe(res); });
    s.once('error', (e) => { if (!res.headersSent) res.status(e.code === 'ENOENT' ? 404 : 500).end(); else res.destroy(e); });
    return undefined;
  });
  app.get('/api/frost/point', async (req, res) => {
    const lat = Number(req.query.lat), lon = Number(req.query.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return res.status(400).json({ error: 'lat and lon' });
    const tag = TAG_RE.test(String(req.query.run || '')) ? String(req.query.run) : null;
    try {
      const p = await frostPoint(lat, lon, tag, req.query.region ? regionOf(req.query.region) : null);
      res.set('Cache-Control', 'no-cache');
      return p ? res.json(p) : res.status(404).json({ error: 'no MWUK FROST forecast here yet' });
    } catch (e) {
      return res.status(503).json({ error: `MWUK FROST: ${e.message}` });
    }
  });
}
