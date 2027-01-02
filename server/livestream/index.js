/**
 * The live stream (30 Dec 2026, the user: "fully rework the livestream page … connect my iphones and ipads camera to the stream … switch scene with a press
 * of a button … a separate panel … change scenes, add, change or remove a overlay").
 *
 * The show (its scenes, overlays, drawings, theme) is one object, kept here. The stream's window, the control panel and an iPad beside them each hold a copy
 * and change it a value at a time; what one changes the others are told at once. A phone that films joins with a link of its own, which can do nothing but
 * offer its picture. The picture itself never comes here: the server only introduces the phone to the stream's window, and the two talk to each other.
 *
 *   GET  /api/livestream/keys        admin: the links' keys { hub, screen, camera }
 *   POST /api/livestream/keys/new    admin: new keys for the camera and screen links; the old links stop working
 *   GET  /api/livestream/live        ?key=&as=stage|panel|screen|camera&device=&name=   everything as it happens (server-sent events)
 *   POST /api/livestream/op          { id, pass, ops: [{ n, p: [path], v }] }            change the show (a hub key's holders only)
 *   POST /api/livestream/say         { id, pass, to, data }                             a word to one other (the video's introductions)
 *   POST /api/livestream/me          { id, pass, info }                                 what a phone says of itself (its name, lens, battery)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireAdmin } from '../auth.js';
import { clientIp, limited } from '../entityAccess.js';
import { createNews } from './news.js';
import { withoutStorm } from '../../src/components/livestream/model.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = process.env.LIVESTREAM_DIR
  || (process.env.PATTERNS_DIR ? path.join(path.dirname(process.env.PATTERNS_DIR), 'livestream') : fs.existsSync('D:/') ? 'D:/MyWeatherUK-data/livestream' : path.join(HERE, '..', 'data', 'livestream'));
const CALL = 25e3, SILENT = 80e3;                              // how often each window is called, and how long it may be silent
const MOST = { camera: 12, screen: 8, stage: 8, panel: 8 }, SHOW_MAX = 3e6, SEGMENT = /^[\w-]{1,48}$/, BANNED = new Set(['__proto__', 'constructor', 'prototype']);
const DOES = { hub: ['stage', 'panel'], screen: ['screen'], camera: ['camera'] };
const key = () => crypto.randomBytes(12).toString('base64url');
const words = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** One value put at its place in the show (null takes it away). False where the place is not one. */
export function put(show, p, v) {
  if (!Array.isArray(p) || !p.length || p.length > 9 || !p.every((s) => SEGMENT.test(String(s)) && !BANNED.has(String(s)))) return false;
  let at = show;
  for (const s of p.slice(0, -1)) {
    if (at[s] == null || typeof at[s] !== 'object') { if (v == null) return true; at[s] = {}; }
    at = at[s];
  }
  const last = p.at(-1);
  if (v == null) { if (Array.isArray(at)) return false; delete at[last]; } else if (Array.isArray(at) && !(Number(last) >= 0 && Number(last) < 64)) return false; else at[last] = v;
  return true;
}

export function createLivestream({ dir = DIR, now = Date.now, site = () => null } = {}) {
  const file = path.join(dir, 'show.json');
  let kept = {};
  try { kept = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { /* the first time */ }
  const keys = { hub: kept.keys?.hub || key(), screen: kept.keys?.screen || key(), camera: kept.keys?.camera || key() };
  let show = withoutStorm(kept.show && typeof kept.show === 'object' ? kept.show : {}), size = JSON.stringify(show).length, timer = null;
  const all = new Map();                                      // id -> { id, pass, as, device, name, info, send, end }

  function save() {
    timer = null;
    try {
      const body = JSON.stringify({ keys, show });
      size = body.length;
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      try { fs.writeFileSync(tmp, body); fs.renameSync(tmp, file); } catch { fs.writeFileSync(file, body); try { fs.unlinkSync(tmp); } catch { /* not made */ } }
    } catch (e) { console.warn('  [live stream] the show could not be kept:', e.message); }
  }
  const later = () => { if (!timer) { timer = setTimeout(save, 1500); timer.unref?.(); } };
  if (!kept.keys) later();

  const seen = (c) => ({ id: c.id, as: c.as, device: c.device, name: c.name, info: c.info, since: c.since });
  const tell = (c, what) => { try { c.send(what); } catch { leave(c.id); } };
  /* a phone hears of the windows that may ask for its picture, never of another phone; the show is not its business */
  const mayHear = (c, of) => c.as !== 'camera' || of.as !== 'camera';
  const others = (c) => [...all.values()].filter((o) => o !== c && mayHear(c, o)).map((o) => (c.as === 'camera' ? { id: o.id, as: o.as } : seen(o)));
  const roll = (about) => { for (const c of all.values()) if (!about || mayHear(c, about)) tell(c, { k: 'who', who: others(c) }); };

  /* a window that was closed may leave its line behind (a phone out of its Wi-Fi, a proxy that keeps it): one that has not answered for a while is let go */
  function sweep() { let any = false; for (const c of [...all.values()]) if (now() - c.heard > SILENT) { all.delete(c.id); c.end?.(); any = true; } if (any) roll(); return any; }
  function call() { sweep(); for (const c of [...all.values()]) tell(c, { k: 'here', now: now(), ...(site() ? { site: site() } : {}) }); }
  function join({ as, device, name, send, end }) {
    /* the same phone back again (it slept, or its page was read again): its old line is let go */
    if (as === 'camera' && device) for (const c of all.values()) if (c.as === 'camera' && c.device === device) { all.delete(c.id); c.end?.(); }
    sweep();
    if ([...all.values()].filter((c) => c.as === as).length >= MOST[as]) return null;
    const c = { id: key(), pass: key(), as, device: words(device, 40), name: words(name, 40), info: {}, since: now(), heard: now(), send, end };
    all.set(c.id, c);
    tell(c, { k: 'hello', id: c.id, pass: c.pass, now: now(), ...(site() ? { site: site() } : {}), who: others(c), ...(as === 'camera' ? {} : { show }) });
    roll(c);
    return c;
  }
  function leave(id) { const c = all.get(id); if (!c) return; all.delete(id); roll(c); }
  const from = (b) => { const c = all.get(String(b?.id || '')); if (!c || c.pass !== b.pass) return null; c.heard = now(); return c; };

  function change(c, ops) {
    if (!DOES.hub.includes(c.as) || !Array.isArray(ops) || ops.length > 200) return 400;
    if (size > SHOW_MAX && ops.some((o) => o?.v != null)) return 413;
    const done = ops.filter((o) => o && put(show, o.p, o.v)).map((o) => ({ n: words(o.n, 60), p: o.p, v: o.v ?? null }));
    if (!done.length) return 400;
    size += JSON.stringify(done).length; later();
    for (const o of all.values()) if (o !== c && o.as !== 'camera') tell(o, { k: 'op', ops: done });
    return 200;
  }
  function pass(c, to, data) {
    const t = all.get(String(to || ''));
    if (!t) return 404;
    if (c.as === 'camera' && !mayHear(c, t)) return 403;      // a phone answers the windows and no other phone
    if (c.as === 'screen' && t.as !== 'camera') return 403;
    tell(t, { k: 'say', from: c.id, as: c.as, device: c.device, data });
    return 200;
  }
  function about(c, info) {
    if (c.as !== 'camera' || !info || typeof info !== 'object') return 400;
    c.name = words(info.name ?? c.name, 40);
    c.info = Object.fromEntries(['lens', 'lenses', 'battery', 'w', 'h', 'mic', 'kind', 'shows'].filter((k) => info[k] != null).map((k) => [k, k === 'lenses' ? (Array.isArray(info[k]) ? info[k] : []).slice(0, 8).map((l) => ({ id: words(l?.id, 200), name: words(l?.name, 40) }))
      : typeof info[k] === 'number' ? info[k] : typeof info[k] === 'boolean' ? info[k] : words(info[k], 200)]));
    roll(c);
    return 200;
  }
  const news = (of) => { for (const c of all.values()) if (c.as !== 'camera') tell(c, { k: 'news', of }); };
  function renew() {
    keys.screen = key(); keys.camera = key(); save();
    for (const c of [...all.values()]) if (c.as === 'camera' || c.as === 'screen') { tell(c, { k: 'over' }); all.delete(c.id); c.end?.(); }
    roll();
    return { ...keys };
  }
  const roleOf = (k) => Object.keys(keys).find((r) => { const a = Buffer.from(keys[r]), b = Buffer.from(String(k || '')); return a.length === b.length && crypto.timingSafeEqual(a, b); }) || null;
  return { keys: () => ({ ...keys }), renew, call, join, leave, from, change, pass, about, roleOf, may: (k, as) => !!DOES[roleOf(k)]?.includes(as), show: () => show, count: () => all.size, watched: () => [...all.values()].some((c) => c.as !== 'camera'), news, save };
}

/* which build of the site is being given out: the name of its main script */
const PAGE = path.join(HERE, '..', '..', 'dist', 'index.html'); let page = { m: 0, v: null };
function build() { try { const m = fs.statSync(PAGE).mtimeMs; if (m !== page.m) page = { m, v: /assets\/index-[\w-]+\.js/.exec(fs.readFileSync(PAGE, 'utf8'))?.[0] || page.v }; } catch { /* being built */ } return page.v; }

export function mountLivestream(app, opts = {}) {
  const L = createLivestream({ site: build, ...opts });
  setInterval(L.call, CALL).unref?.();
  const own = opts.own || `http://127.0.0.1:${process.env.API_PORT || 8787}`;
  const news = createNews({ read: (u) => fetch(own + u, { signal: AbortSignal.timeout(9e3) }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status)))), tell: L.news, open: L.watched });
  setInterval(news.tick, 1000).unref?.();
  app.get('/api/livestream/keys', requireAdmin, (req, res) => res.set('Cache-Control', 'no-store').json(L.keys()));
  app.post('/api/livestream/keys/new', requireAdmin, (req, res) => res.set('Cache-Control', 'no-store').json(L.renew()));
  app.get('/api/livestream/live', (req, res) => {
    const as = String(req.query.as || '');
    if (!L.may(req.query.key, as)) {
      if (limited('livestream', clientIp(req), 60, 10 * 60e3)) return res.status(429).json({ error: 'Too many tries. Please wait a few minutes.' });
      return res.status(403).json({ error: 'This link does not work any more. Ask for a new one.' });
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    const c = L.join({ as, device: req.query.device, name: req.query.name, send: (o) => res.write(`data: ${JSON.stringify(o)}\n\n`), end: () => res.end() });
    if (!c) { res.write(`data: ${JSON.stringify({ k: 'full' })}\n\n`); return res.end(); }
    const beat = setInterval(() => { try { res.write(': still here\n\n'); } catch { /* closing */ } }, 15e3);
    req.on('close', () => { clearInterval(beat); L.leave(c.id); });
    return undefined;
  });
  const by = (f) => (req, res) => {
    const c = L.from(req.body);
    if (!c) return res.status(410).json({ error: 'Not connected' });      // the page joins again
    const code = f(c, req.body);
    return res.status(code).json(code === 200 ? { ok: true } : { error: 'Not done' });
  };
  app.post('/api/livestream/here', by(() => 200));
  app.post('/api/livestream/bye', by((c) => { L.leave(c.id); c.end?.(); return 200; }));
  app.post('/api/livestream/op', by((c, b) => L.change(c, b.ops)));
  app.post('/api/livestream/say', by((c, b) => L.pass(c, b.to, b.data)));
  app.post('/api/livestream/me', by((c, b) => L.about(c, b.info)));
  return L;
}
