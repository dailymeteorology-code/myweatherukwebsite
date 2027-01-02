/* The Live Data page's own feeds (2 January 2027; the page: src/pages/LiveData.jsx).

     GET /api/livedata/index                            what there is: the radar's times, the satellite's newest pictures, the analyses of now
     GET /api/livedata/radar/:part/:name?km=&t=&flow=1  tiles of a radar picture (packs.js). part: frames, ahead or sum
     GET /api/livedata/phase/:stamp                     what falls where (rain .. snow, freezing rain)
     GET /api/livedata/satellite/:id/:stamp/:z/:x/:y    a piece of a satellite picture (satellite.js)
     GET /api/livedata/rain?lat=&lon=                   the radar at one place, a day back and the hours ahead

   The radar's pictures are made by tools/modeldata (python -m mdata.eradar), once a minute. */
import fs from 'node:fs';
import path from 'node:path';
import { projection } from '../../src/lib/modelGrids.js';
import { MODELDATA_DIR, runPython } from '../modelData.js';
import { cellOf, tilesOf } from './packs.js';
import { SATELLITE, allowed, satellite, stampMs } from './satellite.js';

const DIR = path.join(MODELDATA_DIR, 'live', 'eradar');
const STAMP = /^\d{8}T\d{4}$/, SUMS = new Set(['1h', '6h', '24h', 'day']);
const FOR_GOOD = 'public, max-age=86400, immutable', A_MOMENT = 'public, max-age=60';
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

let held = { at: 0, v: null };
/** The radar's index, read again at most every three seconds. */
function radarIndex() {
  if (Date.now() - held.at > 3000) held = { at: Date.now(), v: readJson(path.join(DIR, 'index.json')) || held.v };
  return held.v;
}

/** The rate a byte of a picture stands for, mm/h (null: no radar sees there). */
export function rateOf(byte, scale) {
  if (byte == null || byte === 255) return null;
  return byte ? scale.lo * Math.exp((Math.log(scale.hi / scale.lo) * (byte - 1)) / scale.steps) : 0;
}

export function mountLiveData(app, { run = runPython, every = 60e3, dir = path.join(MODELDATA_DIR, 'live', 'sat_tiles') } = {}) {
  const sat = satellite({ dir });
  app.get('/api/livedata/index', async (req, res) => {
    const radar = radarIndex(), times = await sat.newest().catch(() => ({}));
    const cat = readJson(path.join(MODELDATA_DIR, 'live', 'catalog.json')), now = {};
    for (const [id, p] of Object.entries(cat?.products || cat || {})) if (id.startsWith('now_') && Array.isArray(p?.times)) now[id] = p.times;
    res.set('Cache-Control', 'no-cache');
    res.json({ at: new Date().toISOString(), radar, now, satellite: Object.fromEntries(Object.entries(SATELLITE).filter(([id]) => times[id]).map(([id, s]) => [id, { last: times[id], step: s.step, zoom: s.zoom }])) });
  });

  const gzip = (res, b, cache) => { res.set({ 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'gzip', 'Cache-Control': cache }); res.end(b); };
  app.get('/api/livedata/radar/:part/:name', async (req, res) => {
    const { part, name } = req.params, km = Number(req.query.km), t = String(req.query.t || '').split(',').filter(Boolean).map(Number);
    if (!['frames', 'ahead', 'sum'].includes(part) || !(part === 'sum' ? SUMS.has(name) : STAMP.test(name)) || ![1, 2, 4].includes(km) || t.length > 80 || t.some((k) => !Number.isInteger(k))) return res.status(400).end();
    try {
      const b = await tilesOf(path.join(DIR, ...(part === 'frames' ? [] : [part]), `${name}.pk`), km, t, req.query.flow === '1');
      return b ? gzip(res, b, req.query.v ? FOR_GOOD : A_MOMENT) : res.status(404).end();
    } catch (e) {
      return res.status(e.code === 'ENOENT' ? 404 : 500).end();
    }
  });
  app.get('/api/livedata/phase/:stamp', async (req, res) => {
    if (!STAMP.test(req.params.stamp)) return res.status(400).end();
    try { return gzip(res, await fs.promises.readFile(path.join(DIR, 'phase', `${req.params.stamp}.gz`)), req.query.v ? FOR_GOOD : A_MOMENT); } catch { return res.status(404).end(); }
  });
  app.get('/api/livedata/satellite/:id/:stamp/:z/:x/:y', async (req, res) => {
    const { id, stamp } = req.params, [z, x, y] = [req.params.z, req.params.x, req.params.y].map(Number);
    if (!STAMP.test(stamp) || ![z, x, y].every(Number.isInteger) || !allowed(id, stamp, z, x, y)) return res.status(400).end();
    try {
      const b = await sat.tile(id, stamp, z, x, y);
      res.set({ 'Content-Type': SATELLITE[id].png ? 'image/png' : 'image/jpeg', 'Cache-Control': FOR_GOOD });
      return res.end(b);
    } catch (e) {
      return res.status(e.status || 502).end();
    }
  });
  app.get('/api/livedata/rain', async (req, res) => {
    const lat = Number(req.query.lat), lon = Number(req.query.lon), ix = radarIndex();
    if (!(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180) || req.query.lat == null || req.query.lon == null) return res.status(400).end();
    if (!ix?.frames?.length) return res.status(503).end();
    const [x, y] = placeOn(ix.grid, lon, lat);
    if (x < 0 || y < 0 || x >= ix.grid.nx || y >= ix.grid.ny) return res.json({ out: true, past: [], ahead: [] });
    const ask = async (list, sub, km) => {
      const out = [];
      for (let k = 0; k < list.length; k += 16) {
        out.push(...await Promise.all(list.slice(k, k + 16).map(async ([s]) => {
          const b = await cellOf(path.join(DIR, ...sub, `${s}.pk`), km, Math.floor(x / km), Math.floor(y / km)).catch(() => null), r = rateOf(b, ix.scale);
          return [stampMs(s), r == null ? null : Math.round(r * 100) / 100];
        })));
      }
      return out;
    };
    const past = await ask(ix.frames, [], 1), ahead = await ask(ix.ahead || [], ['ahead'], 2);
    res.set('Cache-Control', A_MOMENT);
    return res.json({ past, ahead });
  });

  /* the pictures: once a minute, one job at a time, below everything else; and the satellite's old pieces off the disk */
  if (every) {
    let busy = false;
    const go = async () => {
      if (busy) return;
      busy = true;
      const { code, err } = await run(['mdata.eradar', 'update']);
      busy = false;
      if (code) console.warn(`[livedata] the radar: ${err.split('\n').filter(Boolean).slice(-1)[0] || code}`);
    };
    setTimeout(go, 20e3).unref();
    setInterval(go, every).unref();
    setInterval(() => sat.tidy().catch(() => {}), 20 * 60e3).unref();
  }
  return { sat };
}

/** Where a place lies on the radar's grid: column and row, in km from its corner (fractions). */
export function placeOn(grid, lon, lat) {
  const g = { name: `radar:${grid.lat0}:${grid.lon0}`, lat0: grid.lat0, lon0: grid.lon0, nx: grid.nx, ny: grid.ny, dx: grid.dx, x0: grid.x0 + grid.dx / 2, yTop: grid.y_top - grid.dx / 2 };
  return projection(g).toGrid(lon, lat);
}
