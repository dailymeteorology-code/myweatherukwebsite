/* Model Data: the main figures of one model at one place and hour (30 Dec 2026, at the user's request: "search their exact location to
   get accurate figures for their location than having to guess by pressing around").

   Read from the very frames the map is drawn from, in the cell the place lies in, so the figures and the map can never differ. Nothing is made here:
   a layer that is not made for this run yet is named in `later` where the run is short enough to be made in a moment (the page asks for it, as if
   somebody had chosen it), and left out otherwise. */
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { promisify } from 'util';
import { GRIDS, projection } from '../src/lib/modelGrids.js';

const gunzip = promisify(zlib.gunzip);
/** In the order the page shows them. Snow is the snow lying, the model's own; a rate is for a model without a precipitation type. */
export const FIGURES = ['t2', 'ptype', 'precip_rate', 'rain_chance', 'precip_total', 'snow_depth', 'wind10', 'gust10', 'tcc', 'vis', 'mslp'];
const SHORT_RUN = 24;                              // steps: an hourly run of MWUK SHORT or the UKV, made in seconds

/** The cell of a grid a place lies in ([column, row]; a cell spans [i, i + 1], as the map counts them), or null outside it. */
export function cellOf(grid, lat, lon) {
  const g = GRIDS[grid];
  if (!g) return null;
  const [x, y] = projection(grid).toGrid(lon, lat);
  return x >= 0 && y >= 0 && x < g.nx && y < g.ny ? [Math.floor(x), Math.floor(y)] : null;
}

/** A frame's value at a cell of the map: null where it has none. */
export function valueIn(raw, [i, j]) {
  const n = raw.readUInt32LE(0), h = JSON.parse(raw.subarray(4, 4 + n).toString('utf8')), k = h.k || 1;
  const x = Math.floor((i + 0.5) / k), y = Math.floor((j + 0.5) / k);
  if (x >= h.nx || y >= h.ny) return null;
  const q = raw[4 + n + y * h.nx + x];
  if (q === 255) return null;
  if (h.scale === 'sqrt') { const a = Math.sqrt(Math.max(h.lo, 0)), b = Math.sqrt(h.hi); return (a + (q / 254) * (b - a)) ** 2; }
  return h.lo + (q / 254) * (h.hi - h.lo);
}

const tagOf = (run) => `${run.replace(/[-:]/g, '').slice(0, 13)}Z`;
const num = (x, lo, hi) => { const v = x === '' || x == null ? NaN : Number(x); return Number.isFinite(v) && v >= lo && v <= hi ? v : null; };

export function mountPlaceFigures(app, { DATA }) {
  let cat = null, readAt = 0;
  const catalog = async () => {
    if (!cat || Date.now() - readAt > 10000) { cat = JSON.parse(await fs.promises.readFile(path.join(DATA, 'catalog.json'), 'utf8')); readAt = Date.now(); }
    return cat;
  };
  const kept = new Map();                          // frame|cell -> its value
  const read = async (file, cell) => {
    const key = `${file}|${(await fs.promises.stat(file)).mtimeMs}|${cell}`;                       // a frame made anew is read anew
    if (!kept.has(key)) {
      const v = valueIn(await gunzip(await fs.promises.readFile(file)), cell);
      if (kept.size > 50000) kept.clear();
      kept.set(key, v);
    }
    return kept.get(key);
  };
  app.get('/api/modeldata/figures', async (req, res) => {
    const { model, run } = req.query, step = num(req.query.step, 0, 1200), lat = num(req.query.lat, -89, 89), lon = num(req.query.lon, -180, 180);
    try {
      const m = (await catalog()).models?.find((x) => x.id === model), r = m?.runs?.find((x) => tagOf(x.run) === run);
      if (!r || lat == null || lon == null || step == null || !r.steps?.includes(step)) return res.status(400).json({ error: 'That place, run or time is not one the page can ask for.' });
      const grid = m.grid || 'eu', cell = cellOf(grid, lat, lon), has = FIGURES.filter((v) => m.variables?.includes(v)), figures = {}, later = [];
      if (!cell) return res.json({ model, run, step, km: GRIDS[grid].dx / 1000, outside: true, figures, later });
      const dir = path.join(DATA, grid === 'uk' ? 'frames' : `frames_${grid}`, m.id, run);
      await Promise.all(has.map(async (v) => {
        try { const x = await read(path.join(dir, v, `${step}.bin`), cell); figures[v] = x == null ? null : Math.round(x * 1000) / 1000; } catch {
          const st = await fs.promises.readFile(path.join(dir, v, 'status.json'), 'utf8').then(JSON.parse, () => null);
          if (st?.state !== 'complete' && r.steps.length <= SHORT_RUN) later.push(v);
        }
      }));
      res.set('Cache-Control', later.length ? 'no-cache' : 'public, max-age=300');
      res.json({ model, run, step, km: GRIDS[grid].dx / 1000, figures, later: FIGURES.filter((v) => later.includes(v)) });
    } catch (e) {
      console.warn(`[figures] ${String(e.message || e).slice(0, 160)}`);
      res.status(503).json({ error: 'The figures could not be read just now.' });
    }
  });
}
