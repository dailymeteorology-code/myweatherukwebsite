/* MyWeatherUK's service worker (Location Weather "Add to your home screen", 16 Nov 2026).

   Deliberately small: it answers two kinds of request and leaves every other one to the network.
     • Opening the Location Weather page (/LocationWeather..., and since 17 Nov 2026 "/" and /Home, where it is
       the home page): the network first, as without a worker;
       with no network, the copy of the page saved last time, so the installed app still opens offline
       (the page then shows the forecast it saved for the place, with its age).
     • The site's built scripts and styles (/assets/*.js, *.css): their names change with every build,
       so a saved copy is never out of date. Saved the first time they load, then served from the save;
       the oldest are dropped past 80.
   Registered by the Location page only (src/lib/location/app.js), in production builds.
   To retire it: replace this file with one that calls self.registration.unregister(). */
const SHELL = 'mwuk-shell-v1';
const ASSETS = 'mwuk-assets-v1';
const MAX_ASSETS = 80;
const PAGE = '/LocationWeather';
const isAsset = (path) => path.startsWith('/assets/') && /\.(js|css)$/.test(path);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    /* the page and the files it starts with, so the first visit already works offline */
    try {
      const res = await fetch(PAGE, { cache: 'no-store' });
      if (res.ok) {
        const html = await res.clone().text();
        await (await caches.open(SHELL)).put(PAGE, res);
        const files = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]);
        const c = await caches.open(ASSETS);
        await Promise.all(files.map((f) => c.add(f).catch(() => {})));
      }
    } catch { /* offline while installing: saved on the next visit */ }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('mwuk-') && k !== SHELL && k !== ASSETS) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate' && /^\/(?:locationweather|home)?\/?$/i.test(url.pathname)) event.respondWith(page(req));
  else if (isAsset(url.pathname)) event.respondWith(asset(req));
});

async function page(req) {
  try {
    const res = await fetch(req);
    if (res.status === 200) {
      const copy = res.clone();
      caches.open(SHELL).then((c) => c.put(PAGE, copy)).catch(() => {});
    }
    return res;
  } catch (err) {
    const saved = await (await caches.open(SHELL)).match(PAGE, { ignoreVary: true });
    if (saved) return saved;
    throw err;
  }
}

/* the saved copies are looked up by address alone: a module script asks with an Origin header and the
   server answers "Vary: Origin" (and "Vary: Accept-Encoding" when compressed), which would otherwise
   never match the copy saved at install; a hashed file is the same file whichever way it was asked for */
async function asset(req) {
  const c = await caches.open(ASSETS);
  const saved = await c.match(req, { ignoreVary: true });
  if (saved) return saved;
  const res = await fetch(req);
  if (res.status === 200 && res.type === 'basic') {
    await c.put(req, res.clone()).catch(() => {});
    trim(c);
  }
  return res;
}

async function trim(c) {
  const keys = await c.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_ASSETS))) await c.delete(k);
}

/* ── notifications (4 Dec 2026): the Notifications page subscribes this worker; the server (server/notify) sends
   the forecast at the person's times, rain starting and stopping, lightning nearby (with a small map) and Met
   Office warnings. Tapping one opens the page it is about, in an open MyWeatherUK tab when there is one. */
/* 9 Dec 2026: a warning shows a yellow, amber or red warning triangle in place of the logo, rain (sleet, snow,
   hail) and lightning their own symbols (public/notify), and a warning's own sound is played by an open
   MyWeatherUK page when the person chose to have the sounds (a browser gives a website no say in the sound of the
   notification itself: src/lib/notify.js plays it). */
const ICON = /^(warn-(yellow|amber|red)|wx-(rain|sleet|snow|hail|thunder))$/;
const BADGE = /^badge-(warn|rain|snow|lightning)$/;
const SOUND = /^(yellow|amber|red)$/;
self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = { title: 'MyWeatherUK', body: event.data ? event.data.text() : '' }; }
  const opts = {
    body: d.body || '',
    icon: ICON.test(d.icon) ? `/notify/${d.icon}.png` : '/logo.png',
    badge: BADGE.test(d.badge) ? `/notify/${d.badge}.png` : '/logo.png',
    tag: /^[\w-]{1,60}$/.test(d.tag || '') ? `mwuk-${d.tag}` : d.kind === 'daily' ? `mwuk-daily-${d.title || ''}` : `mwuk-${d.kind || 'note'}`,
    renotify: d.kind === 'lightning' || d.kind === 'precip' || d.kind === 'warning' || d.kind === 'test',
    requireInteraction: d.critical === true,
    timestamp: d.t || Date.now(),
    data: { url: d.url || '/' },
  };
  if (d.image) opts.image = d.image;
  event.waitUntil((async () => {
    await self.registration.showNotification(d.title || 'MyWeatherUK', opts);
    if (!SOUND.test(d.sound || '')) return;
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const tab = tabs.find((c) => c.focused) || tabs.find((c) => c.visibilityState === 'visible') || tabs[0];   // one page plays it, not every tab
    if (tab) tab.postMessage({ type: 'mwuk-warning-sound', sound: d.sound });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/', self.location.origin);
  if (url.origin !== self.location.origin) return;
  event.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const tab = tabs.find((c) => new URL(c.url).origin === self.location.origin);
    if (tab) {
      await tab.focus();
      if ('navigate' in tab) return tab.navigate(url.href).catch(() => self.clients.openWindow(url.href));
      return undefined;
    }
    return self.clients.openWindow(url.href);
  })());
});

/* the browser renewed its push address: tell the site, so notifications keep coming */
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    try {
      const old = event.oldSubscription;
      const key = old?.options?.applicationServerKey;
      const sub = event.newSubscription || (key ? await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }) : null);
      if (sub) await fetch('/api/notify/renew', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ old: old?.endpoint || null, subscription: sub.toJSON() }), credentials: 'include' });
    } catch { /* the page re-subscribes on the next visit */ }
  })());
});
