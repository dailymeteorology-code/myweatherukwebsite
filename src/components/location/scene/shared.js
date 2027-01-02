/* One engine for all the small skies of a page (2 Jan 2027): the home page's city cards and the sky preview's list. A browser allows only some
   sixteen drawings on the graphics chip at once, so none of them has its own: each is drawn here in its turn and copied to where it is shown. */
import { facing, lookOf } from './look';
import { leafOf, motion, skyNumbers } from './frame';
import { makeEngine } from './engine';
import { madeUp, ridgeMap } from './land';
import { moonImage, moonMaps, moonState } from './moon';

let tool = null, queue = Promise.resolve();
const ready = () => (tool ||= (async () => { const canvas = document.createElement('canvas'), engine = await makeEngine(canvas).catch(() => null); return engine && { canvas, engine }; })());

/** a small sky of its own: `draw(weather, t, to)` copies it to the canvas `to`; null where the sky cannot be drawn. `room`: [left, right, top, bottom] as
    parts of the picture, where nothing covers it: a moon that is up stands there */
export async function smallSky({ lat = 52, lon = -1, hz = 0.74, wide = 110, seed = 5, room = null } = {}) {
  const t0 = await ready();
  if (!t0) return null;
  const view = t0.engine.view(), go = motion(20 + ((Math.abs(lat * 7.3 + lon * 3.1)) % 40)); let moonOf = null, cur = null, of = null;
  view.land(ridgeMap(madeUp(lat, lon), seed), 1024);
  return {
    async moon(weather, t) {
      const m = moonState(t, lat, lon), l = lookOf(weather, t, lat, lon), key = Math.round(t / 36e5);
      if (moonOf === key || m.el < -1 || l.day > 0.97 || l.cover > 0.985) return;
      moonOf = key;
      await moonMaps().then((maps) => view.moon(moonImage(m, maps, 128))).catch(() => {});
    },
    /** `dt`: how long since the picture before (s), 0 for a still one */
    draw(weather, t, to, dt = 0) {
      if (t0.engine.lost) return false;
      const W = to.width, H = to.height, c = t0.canvas, first = cur == null || !dt;
      if (of !== weather) { of = weather; cur = lookOf(weather, t, lat, lon); }
      if (c.width < W || c.height < H) { c.width = Math.max(c.width, W); c.height = Math.max(c.height, H); }
      go.step(cur, first ? 0.02 : Math.min(0.12, dt), W, H);
      const px = Math.max(0.7, H / 230), n = skyNumbers(cur, go, { W, H, hz, view: facing(cur, wide), wide, px, less: 1.5, summer: leafOf(t, lat) });
      if (room && n.MUP > 0) n.MOON = [Math.max(room[0], Math.min(room[1], n.MOON[0])), 1 - Math.max(room[2], Math.min(room[3] + (1 - n.MUP) * (hz - room[3]), 1 - n.MOON[1]))];
      if (!view.draw(n, { W, H, share: 0.62, steps: first ? 16 : 10, times: first ? 10 : 1, clouds: true })) return false;
      to.getContext('2d').drawImage(c, 0, c.height - H, W, H, 0, 0, W, H);
      return true;
    },
    end() { view.end(); },
  };
}

/** small pictures of skies, drawn one after another: [address of the picture, or null] for each weather */
export function stills(weathers, t, { W = 208, H = 116, lat = 52, lon = -1 } = {}) {
  const work = async () => {
    const sky = await smallSky({ lat, lon });
    if (!sky) return weathers.map(() => null);
    const out = document.createElement('canvas'), got = [], d = Math.min(2, window.devicePixelRatio || 1); out.width = Math.round(W * d); out.height = Math.round(H * d);
    for (const w of weathers) { await sky.moon(w, t); got.push(sky.draw(w, t, out) ? out.toDataURL('image/jpeg', 0.86) : null); }
    sky.end();
    return got;
  };
  return (queue = queue.then(work, work));
}

/* ── the cards: still pictures, and the one under the pointer moves (2 Jan 2027, the user: "fix the lag as it is so bad on PC": fifteen of them moving at once
   took the whole of a good graphics card) ── */
const cards = new Set(); let raf = 0;
function run(now) {
  raf = 0;
  const c = [...cards].find((x) => x.over && x.seen && x.sky);
  if (!c || document.hidden) return;
  raf = requestAnimationFrame(run);
  if (now - c.at > 33) c.draw(now);
}
/* the stills are drawn one at a time, when the page has nothing else to do, never in one go */
const waiting = []; let busy = false;
const quiet = (f) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(f, { timeout: 900 }) : setTimeout(f, 60));
function next() {
  const job = waiting.shift();
  if (!job) { busy = false; return; }
  busy = true;
  quiet(async () => { try { await job(); } catch { /* that card keeps its plain sky */ } setTimeout(next, 45); });
}
export function inTurn(job) { if (!waiting.includes(job)) waiting.push(job); if (!busy) next(); }
export const wakeCards = () => { if (!raf && !document.hidden) raf = requestAnimationFrame(run); };
export function addCard(c) { cards.add(c); wakeCards(); return () => cards.delete(c); }
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', wakeCards);
