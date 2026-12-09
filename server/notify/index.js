/* Notifications on computers and phones (4 Dec 2026): the routes behind the Notifications page, and the engine
   that sends them (engine.js). Everything here is for signed-in people only, and changes need the account's own
   sign-in (the bearer token, as the site's other changes do).

     GET    /api/notify/key               the site's public push key (for the browser to subscribe with)
     GET    /api/notify/me                this person's choices, devices and recent notifications
     PUT    /api/notify/prefs             change their choices
     POST   /api/notify/devices           add this browser (a Web Push subscription) or the app (an Expo token)
     POST   /api/notify/devices/remove    take this browser or app off (by its address or token)
     DELETE /api/notify/devices/:id       take any of their devices off
     POST   /api/notify/renew             the browser renewed its push address (from the service worker)
     POST   /api/notify/here              where this device is now (when they chose "where I am")
     POST   /api/notify/test              send one now: hello, the forecast, what a lightning alert looks like, or a
                                          made-up yellow, amber or red warning (to see its picture and hear its sound)
     GET    /api/notify/map.png           the lightning map (signed link from a notification, or signed in)

   Kept in DATA/notify (notify.json and vapid.json, never in git). */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import db from '../db.js';
import { userFromRequest } from '../auth.js';
import { accountOf } from '../accountGate.js';
import { loadKeys, cleanSubscription } from './webpush.js';
import { validExpoToken } from './expo.js';
import { createStore, cleanPrefs, inUK, SLOTS } from './store.js';
import { createEngine, nearestTown, mapSig } from './engine.js';
import { dailyText, precipEvent, precipText, warningText, warningAlert, precipLook, LIGHTNING_LOOK, covers } from './texts.js';
import { lightningMapPng } from './lightningMap.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = process.env.NOTIFY_DIR || path.join(HERE, '..', 'data', 'notify');
const round2 = (v) => Math.round(v * 100) / 100;

/* a few requests a minute per person is plenty for this page */
const hits = new Map();
function limited(key, n, perMs) {
  const now = Date.now();
  const l = (hits.get(key) || []).filter((t) => now - t < perMs);
  if (l.length >= n) { hits.set(key, l); return true; }
  l.push(now); hits.set(key, l);
  if (hits.size > 5000) hits.clear();
  return false;
}

export function mountNotify(app, { lightning = null, nowcastFor = null } = {}) {
  let keys;
  try { keys = loadKeys(DIR); } catch (e) { console.warn(`[notify] off: ${e.message}`); return null; }
  const store = createStore(DIR);
  const engine = createEngine({ store, keys, lightning, nowcastFor, db });

  const who = (req, res) => {
    const u = userFromRequest(req);
    if (!u) { res.status(401).json({ error: 'Sign in to set up notifications.' }); return null; }
    if (limited(`u${u.id}`, 60, 60e3)) { res.status(429).json({ error: 'Too many changes at once. Try again in a minute.' }); return null; }
    return u;
  };
  const view = (u) => {
    const x = store.user(u.id);
    return {
      prefs: x.prefs,
      slots: SLOTS.map(({ id, name }) => ({ id, name })),
      devices: x.devices.map((d) => ({ id: d.id, kind: d.sub ? 'web' : 'app', name: d.name || '', added: d.added, last: d.last || null, endpoint: d.sub?.endpoint || null, token: d.token || null })),
      history: x.history,
    };
  };

  app.get('/api/notify/key', (req, res) => { res.set('Cache-Control', 'public, max-age=3600'); res.json({ publicKey: keys.publicKey }); });

  app.get('/api/notify/me', (req, res) => {
    const u = who(req, res);
    if (!u) return undefined;
    res.set('Cache-Control', 'no-store');
    return res.json(view(u));
  });

  app.put('/api/notify/prefs', (req, res) => {
    const u = who(req, res);
    if (!u) return undefined;
    const x = store.user(u.id);
    const body = req.body || {};
    if (body.place?.mode === 'place' && !inUK(Number(body.place.lat), Number(body.place.lon))) {
      return res.status(400).json({ error: 'Notifications cover the UK and Ireland. Pick a place there.' });
    }
    x.prefs = cleanPrefs(body, x.prefs);
    store.save();
    return res.json(view(u));
  });

  app.post('/api/notify/devices', (req, res) => {
    const u = who(req, res);
    if (!u) return undefined;
    const b = req.body || {};
    const name = String(b.name || '').replace(/[^\w .,()+/-]/g, '').slice(0, 60);
    let dev;
    if (b.subscription) {
      const sub = cleanSubscription(b.subscription);
      if (!sub) return res.status(400).json({ error: 'This browser gave a push address the site does not recognise.' });
      dev = { sub, endpoint: sub.endpoint, name };
    } else if (validExpoToken(b.token)) {
      dev = { token: b.token, name: name || 'MyWeatherUK app' };
    } else return res.status(400).json({ error: 'No device to add.' });
    const d = store.addDevice(u.id, dev);
    return res.json({ ...view(u), device: d.id });
  });

  /* from the service worker, when the browser renews its push address (public/sw.js) */
  app.post('/api/notify/renew', (req, res) => {
    if (limited(`r${req.ip}`, 10, 60e3)) return res.status(429).end();
    const sub = cleanSubscription(req.body?.subscription);
    const old = String(req.body?.old || '');
    if (!sub || !old) return res.status(400).end();
    return res.json({ ok: store.renew(old, sub) });
  });

  app.post('/api/notify/devices/remove', (req, res) => {
    const u = who(req, res);
    if (!u) return undefined;
    const m = String(req.body?.endpoint || req.body?.token || '');
    if (m) store.removeDevice(u.id, m);
    return res.json(view(u));
  });

  app.delete('/api/notify/devices/:id', (req, res) => {
    const u = who(req, res);
    if (!u) return undefined;
    store.removeDevice(u.id, String(req.params.id));
    return res.json(view(u));
  });

  app.post('/api/notify/here', (req, res) => {
    const u = who(req, res);
    if (!u) return undefined;
    const x = store.user(u.id);
    const lat = Number(req.body?.lat), lon = Number(req.body?.lon);
    if (x.prefs.place.mode !== 'here') return res.json({ place: x.prefs.place, ignored: true });
    if (!inUK(lat, lon)) return res.json({ place: x.prefs.place, outside: true });
    const la = round2(lat), lo = round2(lon);
    x.prefs.place = { mode: 'here', lat: la, lon: lo, name: nearestTown(la, lo, 12) || x.prefs.place.name || '', at: new Date().toISOString() };
    store.save();
    return res.json({ place: x.prefs.place });
  });

  /* a test, now. Everyone: hello, the forecast, what a lightning alert looks like, and a made-up warning of each
     level (9 Dec 2026, the user: "they can send a test or preview the sound as well"). The admin (4 Dec 2026, "when
     I am logged in as the admin I can send a test notification to my phone"): every kind, to one device they pick. */
  const SAMPLE = {
    yellow: { severity: 'Yellow', type: 'Rain', description: 'Heavy rain may bring some flooding and travel disruption.' },
    amber: { severity: 'Amber', type: 'Ice', description: 'Freezing rain and ice are likely to make roads and pavements dangerous.' },
    red: { severity: 'Red', type: 'Wind', description: 'Extremely strong winds are expected, with a danger to life from flying debris.' },
  };
  const SITE = () => (process.env.SITE_URL || 'https://myweatheruk.com').replace(/\/$/, '');
  const mapLink = (pl, km) => { const t = Math.round(Date.now() / 1000); return `${SITE()}/api/notify/map.png?lat=${pl.lat}&lon=${pl.lon}&km=${km}&t=${t}&s=${mapSig(keys, pl.lat, pl.lon, km, t)}`; };
  app.post('/api/notify/test', async (req, res) => {
    const u = who(req, res);
    if (!u) return undefined;
    const admin = u.role === 'admin';
    if (limited(`t${u.id}`, admin ? 30 : 12, 10 * 60e3)) return res.status(429).json({ error: 'That is enough tests for now. Try again in a few minutes.' });
    const x = store.user(u.id);
    const only = admin && req.body?.device ? String(req.body.device) : null;
    if (!x.devices.length) return res.status(400).json({ error: 'Turn notifications on for this device first.' });
    if (only && !x.devices.some((d) => d.id === only)) return res.status(400).json({ error: 'That device is no longer on your account.' });
    const kind = String(req.body?.kind || 'hello');
    const levels = ['warning-yellow', 'warning-amber', 'warning-red'];
    const allowed = admin ? ['hello', 'daily', 'precip', 'lightning', 'warning', ...levels] : ['hello', 'daily', 'lightning', ...levels];
    if (!allowed.includes(kind)) return res.status(403).json({ error: 'That test is for the admin.' });
    const pl = x.prefs.place;
    if (kind !== 'hello' && !levels.includes(kind) && !Number.isFinite(pl.lat)) return res.status(400).json({ error: 'Choose where your notifications are for first.' });
    const now = Date.now();
    let msg, opts = {};
    try {
      if (kind === 'daily') {
        const fc = await engine.forecast(pl.lat, pl.lon, pl.name);
        const h = Number(new Date(now).toLocaleString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', hour12: false }));
        msg = dailyText(h < 11 ? 'morning' : h < 16 ? 'afternoon' : h < 20 ? 'evening' : 'overnight', fc, now, pl.name);
        if (!msg) return res.status(503).json({ error: 'The forecast is being prepared. Try again in a few minutes.' });
      } else if (kind === 'lightning') {
        msg = {
          title: `Lightning alerts look like this${pl.name ? ` · ${pl.name}` : ''}`,
          body: `A test: you will be told when lightning strikes within ${x.prefs.lightning.km} km of your spot, with a map of your circle like this one.`,
          image: mapLink(pl, x.prefs.lightning.km), url: '/Lightning', ...LIGHTNING_LOOK,
        };
        opts = { urgency: 'high' };
      } else if (kind === 'precip') {
        /* the real radar nowcast when it has something to say, a made-up one otherwise */
        const ev = (nowcastFor && precipEvent(nowcastFor(pl.lat, pl.lon), now, 60)) || { type: 'start', at: now + 12 * 60e3, end: now + 47 * 60e3, peak: 1.2, what: 'rain' };
        const t = precipText(ev, now, pl.name);
        msg = { title: `Test: ${t.title}`, body: t.body, ...precipLook(ev.what) };
        opts = { urgency: 'high' };
      } else if (kind === 'warning') {
        const list = db.list('CachedWarnings')[0]?.all_warnings || [];
        const w = list.find((v) => covers(v, pl.lon, pl.lat)) || list[0]
          || { severity: 'Yellow', type: 'Rain', validFrom: new Date(now + 3 * 3600e3).toISOString(), validTo: new Date(now + 18 * 3600e3).toISOString(), whatToExpect: ['Spray and flooding could make journeys longer.'] };
        const t = warningText(w, false, now, pl.name);
        const { icon, badge, sound, critical } = warningAlert(w);
        msg = { title: `Test: ${t.title}`, body: t.body, url: '/Warnings', icon, badge, sound, critical, tag: 'test-warning' };
      } else if (levels.includes(kind)) {
        const w = { ...SAMPLE[kind.slice(8)], validFrom: new Date(now + 3 * 3600e3).toISOString(), validTo: new Date(now + 9 * 3600e3).toISOString() };
        const t = warningText(w, false, now, pl.name || '');
        const { icon, badge, sound, critical } = warningAlert(w);
        msg = { title: `Test: ${t.title}`, body: `This is only a test, not a real warning. ${t.body}`, url: '/Notifications', icon, badge, sound, critical, tag: `test-${kind}` };
      } else {
        msg = { title: 'Notifications are on', body: 'MyWeatherUK can send notifications to this device. You can change what you get on the Notifications page.', url: '/Notifications' };
      }
    } catch (e) {
      return res.status(503).json({ error: 'The forecast could not be read just now. Try again in a few minutes.' });
    }
    const n = await engine.send(u.id, msg, { kind: 'test', ttl: 600, cap: false, only, ...opts });
    return res.json({ ...view(u), sent: n });
  });

  /* the lightning map: a notification's own signed link (no sign-in on a lock screen), or the page's preview */
  const pngCache = new Map();
  app.get('/api/notify/map.png', (req, res) => {
    const lat = round2(Number(req.query.lat)), lon = round2(Number(req.query.lon));
    const km = Math.round(Number(req.query.km)), t = Math.round(Number(req.query.t));
    if (!inUK(lat, lon) || !(km >= 5 && km <= 100)) return res.status(400).end();
    const signed = Number.isFinite(t) && String(req.query.s || '') === mapSig(keys, lat, lon, km, t) && Math.abs(Date.now() / 1000 - t) < 3 * 86400;
    if (!signed && !accountOf(req)) return res.status(401).end();
    const key = `${lat},${lon},${km},${signed ? t : `now${Math.floor(Date.now() / 60e3)}`}`;
    if (!pngCache.has(key)) {
      if (limited(`m${req.ip}`, 30, 60e3)) return res.status(429).end();
      const at = signed ? t * 1000 : Date.now();
      let strikes = [];
      if (lightning) {
        try {
          const s = lightning.collect(at - 15 * 60e3, at + 1000, 'uk', 'mo', 400000).strikes || [];
          for (let i = 0; i + 2 < s.length; i += 4) if (s[i] >= at - 15 * 60e3 && s[i] <= at) strikes.push({ t: s[i], lat: s[i + 1], lon: s[i + 2] });
        } catch { strikes = []; }
      }
      pngCache.set(key, lightningMapPng({ lat, lon, km, strikes, now: at }));
      if (pngCache.size > 200) pngCache.delete(pngCache.keys().next().value);
    }
    res.set({ 'Content-Type': 'image/png', 'Cache-Control': signed ? 'public, max-age=604800, immutable' : 'private, max-age=60' });
    return res.end(pngCache.get(key));
  });

  engine.start();
  return { store, engine };
}
