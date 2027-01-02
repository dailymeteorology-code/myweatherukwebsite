/* The satellite's pictures at the detail they are taken in, for wherever a map is (2 January 2027, the user: "make it so when you zoom in on like satellite it
   is still high resolution as you can barely see anything when zooming in").

   The site's own satellite layers are one picture of the UK at 1 km. Here the map's own pieces (Web Mercator, 512 pixels) are asked of EUMETSAT's public
   map service (EUMETView) at the zoom they are looked at, and kept for a day, so that a piece is fetched there once however many look at it. */
import fs from 'node:fs';
import path from 'node:path';

const WMS = 'https://view.eumetsat.int/geoserver/wms';
const W = 20037508.342789244;
/* id: EUMETView's layer, minutes between pictures, the deepest zoom that still shows more, picture or png (see-through) */
export const SATELLITE = {
  geocolour: { layer: 'mtg_fd:rgb_geocolour', step: 10, zoom: 7 },
  detail: { layer: 'mtg_fd:vis06_hrfi', step: 10, zoom: 8 },                     // half a kilometre: the sharpest there is, by day
  truecolour: { layer: 'mtg_fd:rgb_truecolour', step: 10, zoom: 7 },
  infrared: { layer: 'mtg_fd:ir105_hrfi', step: 10, zoom: 7 },
  cloudtype: { layer: 'mtg_fd:rgb_cloudtype', step: 10, zoom: 7 },
  cloudphase: { layer: 'mtg_fd:rgb_cloudphase', step: 10, zoom: 7 },
  fog: { layer: 'mtg_fd:rgb_fog', step: 10, zoom: 7 },
  snow: { layer: 'mtg_fd:rgb_snow', step: 10, zoom: 7 },
  dust: { layer: 'mtg_fd:rgb_dust', step: 10, zoom: 7 },
  fires: { layer: 'mtg_fd:rgb_firetemperature', step: 10, zoom: 7 },
  flashes: { layer: 'mtg_fd:li_afa', step: 5, zoom: 6, png: true },               // the lightning imager: where flashes lit up the clouds
  watervapour: { layer: 'msg_fes:wv062', step: 15, zoom: 6 },
  airmass: { layer: 'msg_fes:rgb_airmass', step: 15, zoom: 6 },
  convection: { layer: 'msg_fes:rgb_convection', step: 15, zoom: 6 },
  cloudtops: { layer: 'msg_fes:cth', step: 15, zoom: 6, png: true },
};
/* the one of the day from a satellite that passes over: 300 m, once a day (Sentinel-3); its time is the day's last pass */
const KEEP_MS = 26 * 3600e3, MOST_BYTES = 900e6, AT_ONCE = 10, WAITING = 400;

export const stampMs = (s) => { const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)$/.exec(s); return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]) : NaN; };
export const stampOf = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').slice(0, 13);

/** What the pieces of a picture of the world may be asked for: within Europe, the Atlantic, North Africa and the Middle East. */
export function allowed(id, stamp, z, x, y, now = Date.now()) {
  const s = SATELLITE[id], t = stampMs(stamp), n = 2 ** z;
  if (!s || !Number.isFinite(t) || t % (s.step * 60e3) || t > now || t < now - KEEP_MS) return false;
  if (!(z >= 1 && z <= s.zoom) || x < 0 || y < 0 || x >= n || y >= n) return false;
  const lon0 = (x / n) * 360 - 180, lon1 = ((x + 1) / n) * 360 - 180, lat = (v) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * v) / n))) * 180) / Math.PI;
  return lon1 > -75 && lon0 < 75 && lat(y) > 5 && lat(y + 1) < 76;
}

export function satellite({ dir, fetcher = fetch, log = console }) {
  let busy = 0, last = { at: 0, times: null }, asking = null;
  const waiting = [], flying = new Map(), none = new Map();
  const slot = () => new Promise((ok, no) => {
    if (busy < AT_ONCE) { busy++; return ok(); }
    if (waiting.length >= WAITING) return no(Object.assign(new Error('too many at once'), { status: 503 }));
    return waiting.push(ok);
  });
  const free = () => { const next = waiting.shift(); if (next) next(); else busy--; };
  const fileOf = (id, stamp, z, x, y) => path.join(dir, stamp, `${id}_${z}_${x}_${y}.${SATELLITE[id].png ? 'png' : 'jpg'}`);

  async function get(id, stamp, z, x, y) {
    const s = SATELLITE[id], f = fileOf(id, stamp, z, x, y), side = (2 * W) / 2 ** z;
    await slot();
    try {
      const q = new URLSearchParams({ service: 'WMS', version: '1.3.0', request: 'GetMap', layers: s.layer, styles: '', crs: 'EPSG:3857', width: 512, height: 512,
        bbox: [-W + x * side, W - (y + 1) * side, -W + (x + 1) * side, W - y * side].join(','), format: s.png ? 'image/png' : 'image/jpeg',
        ...(s.png ? { transparent: 'true' } : {}), time: new Date(stampMs(stamp)).toISOString() });
      const r = await fetcher(`${WMS}?${q}`, { signal: AbortSignal.timeout(20e3) });
      if (!r.ok || !/^image\//.test(r.headers.get('content-type') || '')) throw Object.assign(new Error(`no picture (${r.status})`), { status: 404 });
      const b = Buffer.from(await r.arrayBuffer());
      await fs.promises.mkdir(path.dirname(f), { recursive: true });
      const tmp = `${f}.${process.pid}.${Math.random().toString(36).slice(2)}`;
      await fs.promises.writeFile(tmp, b);
      await fs.promises.rename(tmp, f).catch(async () => { await fs.promises.writeFile(f, b); await fs.promises.unlink(tmp).catch(() => {}); });
      return b;
    } finally {
      free();
    }
  }
  /** The bytes of a piece, from the disk or from EUMETView; throws { status }. */
  async function tile(id, stamp, z, x, y) {
    const key = `${id}/${stamp}/${z}/${x}/${y}`;
    try { return await fs.promises.readFile(fileOf(id, stamp, z, x, y)); } catch { /* not kept yet */ }
    if ((none.get(key) || 0) > Date.now()) throw Object.assign(new Error('no picture'), { status: 404 });
    if (!flying.has(key)) {
      flying.set(key, get(id, stamp, z, x, y).catch((e) => { if (none.size > 4000) none.clear(); if (e.status !== 503) none.set(key, Date.now() + 90e3); throw e; }).finally(() => flying.delete(key)));
    }
    return flying.get(key);
  }
  /** The time of each layer's newest picture { id: stamp }, asked for at most every 100 seconds. */
  async function newest() {
    if (Date.now() - last.at < 100e3 && last.times) return last.times;
    asking ??= (async () => {
      try {
        const r = await fetcher(`${WMS}?service=WMS&version=1.3.0&request=GetCapabilities`, { signal: AbortSignal.timeout(25e3) });
        const times = timesIn(await r.text());
        if (Object.keys(times).length) last = { at: Date.now(), times: { ...last.times, ...times } };
      } catch (e) {
        log.warn(`[livedata] the satellite's list: ${e.message}`);
        last.at = Date.now() - 70e3;
      } finally { asking = null; }
    })();
    if (!last.times) await asking;
    return last.times || {};
  }
  /** What is too old, or more than there is room for, from the disk. */
  async function tidy(now = Date.now()) {
    let all = [];
    for (const d of await fs.promises.readdir(dir).catch(() => [])) {
      const t = stampMs(d), p = path.join(dir, d);
      if (!Number.isFinite(t)) continue;
      if (t < now - KEEP_MS) { await fs.promises.rm(p, { recursive: true, force: true }).catch(() => {}); continue; }
      let size = 0;
      for (const f of await fs.promises.readdir(p).catch(() => [])) size += (await fs.promises.stat(path.join(p, f)).catch(() => ({ size: 0 }))).size;
      all.push({ t, p, size });
    }
    all = all.sort((a, b) => b.t - a.t);
    let sum = 0;
    for (const a of all) { sum += a.size; if (sum > MOST_BYTES) await fs.promises.rm(a.p, { recursive: true, force: true }).catch(() => {}); }
    return sum;
  }
  return { tile, newest, tidy };
}

/** The newest time of each of our layers in the service's own description of itself. */
export function timesIn(xml) {
  const out = {};
  for (const [id, s] of Object.entries(SATELLITE)) {
    const a = xml.indexOf(`<Name>${s.layer}</Name>`);
    if (a < 0) continue;
    const b = xml.indexOf('</Layer>', a), m = /<Dimension name="time"[^>]*>([\s\S]*?)<\/Dimension>/.exec(xml.slice(a, b < 0 ? a + 8000 : b));
    const t = m && Date.parse(m[1].trim().split(',').pop().split('/')[1] || m[1].trim().split(',').pop());
    if (t) out[id] = stampOf(t);
  }
  return out;
}
