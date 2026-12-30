/* The skyline of a place: the hills somebody there has round them, for the picture behind the Location Weather page
   (src/components/location/scene). GET /api/location/skyline?lat=&lon=

   It looks from east through south to west, the half of the sky the sun and the moon cross, and gives for every degree how high the
   land stands above the eye, in hundredths of a degree, in four bands of distance: the near ground, the next rise, the hills behind it
   and the far ones. -999: there is only sea in that band. From the 500 m heights Snow Watch has (server/snowwatch/ground.npz: metres / 4,
   255 is sea), so it is there for the UK and Ireland; anywhere else the answer is null, and the picture makes gentle hills of its own. */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { projection } from '../src/lib/modelGrids.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NX = 1804, NY = 2704, D = 500, X0 = -567000, YT = 691000, SEA = 255;
export const FROM = 90, TO = 270, BANDS = [[600, 3000], [3000, 9000], [9000, 24000], [24000, 80000]];
const EYE = 18, ROUND = 2 * 6371000 * (7 / 6);                      // metres the eye is over the ground; the earth's curve, with the air's bending of light

let heights = null;
/* `height.npy` in the .npz (a zip): its own header, then the packed array */
function land() {
  if (heights) return heights;
  const b = fs.readFileSync(path.join(HERE, 'snowwatch', 'ground.npz')), at = b.indexOf('height.npy') - 30;
  const raw = zlib.inflateRawSync(b.subarray(at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28)));
  heights = raw.subarray(10 + raw.readUInt16LE(8));
  if (heights.length !== NX * NY) { const n = heights.length; heights = null; throw new Error(`the heights are ${n} squares`); }
  return heights;
}
const at = (h, i, j) => (i < 0 || j < 0 || i >= NX || j >= NY ? -1 : h[j * NX + i]);
/* metres at a point, between the four squares round it; null at sea or off the map */
function metres(h, x, y) {
  const u = (x - X0) / D - 0.5, v = (YT - y) / D - 0.5, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
  let sum = 0, w = 0;
  for (const [di, dj, k] of [[0, 0, (1 - a) * (1 - b)], [1, 0, a * (1 - b)], [0, 1, (1 - a) * b], [1, 1, a * b]]) {
    const q = at(h, i + di, j + dj);
    if (q >= 0 && q !== SEA) { sum += q * 4 * k; w += k; }
  }
  return w > 0.5 ? sum / w : null;
}

/** { ground, bands: [[…181], …4] } for a place, or null where there are no heights */
export function skylineAt(lat, lon) {
  const [x0, y0] = projection('uk').fwd(lon, lat), h = land();
  let here = metres(h, x0, y0);
  if (here == null) {                                               // on the shore: the nearest land
    for (let r = 1; r <= 6 && here == null; r += 1) for (let a = 0; a < 360 && here == null; a += 30) here = metres(h, x0 + r * D * Math.sin(a * Math.PI / 180), y0 + r * D * Math.cos(a * Math.PI / 180));
    if (here == null) return null;
  }
  const bands = BANDS.map(() => []);
  for (let az = FROM; az <= TO; az += 1) {
    const s = Math.sin(az * Math.PI / 180), c = Math.cos(az * Math.PI / 180);
    BANDS.forEach(([a, b], k) => {
      let top = -999, sea = 0, n = 0;
      for (let d = a; d < b; d += Math.max(250, d * 0.03)) {
        const m = metres(h, x0 + d * s, y0 + d * c);
        n += 1;
        if (m == null) { sea += 1; continue; }
        top = Math.max(top, Math.atan2(m - here - EYE - (d * d) / ROUND, d) * 18000 / Math.PI);
      }
      bands[k].push(sea > n * 0.85 ? -999 : Math.round(top));
    });
  }
  return { ground: Math.round(here), from: FROM, to: TO, bands };
}

export function registerSkyline(app) {
  const kept = new Map();
  app.get('/api/location/skyline', (req, res) => {
    const lat = Number(req.query.lat), lon = Number(req.query.lon);
    if (!req.query.lat || !req.query.lon || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return res.status(400).json({ error: 'lat and lon are needed' });
    const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
    if (!kept.has(key)) {
      let v = null;
      if (lat > 49 && lat < 61.5 && lon > -11.5 && lon < 3) try { v = skylineAt(Number(lat.toFixed(2)), Number(lon.toFixed(2))); } catch (e) { console.warn('[skyline]', e.message); return res.status(503).json({ error: 'not there just now' }); }
      kept.set(key, JSON.stringify(v));
      if (kept.size > 400) kept.delete(kept.keys().next().value);
    }
    res.set('Cache-Control', 'public, max-age=604800').type('json').send(kept.get(key));
  });
}
