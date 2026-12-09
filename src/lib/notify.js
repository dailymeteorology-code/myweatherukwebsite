/* Notifications in this browser (4 Dec 2026): turning them on and off for this device, the person's choices, and
   telling the site where this device is (for "where I am"). The server side is server/notify; the notifications
   are shown by the service worker (public/sw.js).

   Works in Chrome, Edge and Firefox on computers and Android, Safari on a Mac, and on an iPhone or iPad only once
   MyWeatherUK has been added to the Home Screen and opened from there (Apple's rule). */
import { base44 } from '@/api/base44Client';

const HERE_KEY = 'mwuk_notify_here';            // '1': this device reports where it is

export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const permission = () => ('Notification' in window ? Notification.permission : 'unsupported');

/** "Chrome on Windows", "iPhone", ...: how a device is named in the list. */
export function deviceName() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (isIOS()) return 'iPad';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android phone' : 'Android tablet';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'Chromebook' : /Linux/.test(ua) ? 'Linux' : 'computer';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${br} on ${os}`;
}

export async function api(method, path, body) {
  const r = await fetch(`/api/notify/${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${base44.auth.getToken()}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'The site could not be reached. Try again in a moment.');
  return j;
}

const b64ToBytes = (s) => {
  const raw = atob((s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};
const sameKey = (a, b) => a && b && a.byteLength === b.byteLength && new Uint8Array(a).every((v, i) => v === b[i]);

async function registration() {
  const reg = (await navigator.serviceWorker.getRegistration('/')) || (await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }));
  await navigator.serviceWorker.ready;
  return reg;
}

/** This browser's push address, if it has one. */
export async function currentEndpoint() {
  if (!pushSupported()) return null;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    return (await reg?.pushManager.getSubscription())?.endpoint || null;
  } catch { return null; }
}

/** Ask for permission, subscribe, and add this device to the account. Returns the server's view. */
export async function enableHere() {
  if (!pushSupported()) throw new Error(isIOS() && !isStandalone()
    ? 'On an iPhone or iPad, add MyWeatherUK to your Home Screen first, then open it from there.'
    : 'This browser cannot show notifications from websites.');
  const p = await Notification.requestPermission();
  if (p !== 'granted') throw new Error(p === 'denied'
    ? 'Notifications are blocked for MyWeatherUK in this browser. Allow them in the browser\'s site settings, then try again.'
    : 'Notifications were not allowed.');
  const { publicKey } = await api('GET', 'key');
  const key = b64ToBytes(publicKey);
  const reg = await registration();
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub.options?.applicationServerKey, key)) { await sub.unsubscribe().catch(() => {}); sub = null; }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  return api('POST', 'devices', { subscription: sub.toJSON(), name: deviceName() });
}

/** Stop notifications on this browser. */
export async function disableHere() {
  const reg = pushSupported() ? await navigator.serviceWorker.getRegistration('/') : null;
  const sub = await reg?.pushManager.getSubscription();
  const endpoint = sub?.endpoint;
  await sub?.unsubscribe().catch(() => {});
  return endpoint ? api('POST', 'devices/remove', { endpoint }) : api('GET', 'me');
}

/* ── "where I am" ── */
export const reportsHere = () => { try { return localStorage.getItem(HERE_KEY) === '1'; } catch { return false; } };
export const setReportsHere = (on) => { try { if (on) localStorage.setItem(HERE_KEY, '1'); else localStorage.removeItem(HERE_KEY); } catch { /* private mode */ } };

/** Where this device is, asking for permission if `ask`. { lat, lon } or throws. */
export function position(ask = true) {
  return new Promise((ok, no) => {
    if (!navigator.geolocation) { no(new Error('This device cannot tell where it is.')); return; }
    const go = () => navigator.geolocation.getCurrentPosition(
      (p) => ok({ lat: p.coords.latitude, lon: p.coords.longitude }),
      (e) => no(new Error(e.code === 1 ? 'Location is not allowed for MyWeatherUK. Allow it in the browser\'s site settings, or choose a place instead.' : 'Where you are could not be found just now.')),
      { enableHighAccuracy: false, maximumAge: 10 * 60e3, timeout: 20e3 },
    );
    if (ask || !navigator.permissions?.query) { go(); return; }
    navigator.permissions.query({ name: 'geolocation' }).then((s) => (s.state === 'granted' ? go() : no(new Error('not allowed')))).catch(() => no(new Error('not allowed')));
  });
}

export async function sendHere(ask = false) {
  const p = await position(ask);
  return api('POST', 'here', p);
}

/* ── the warning sounds (9 Dec 2026) ──
   One alarm at three strengths, MyWeatherUK's own (public/sounds, made from plain tones): red the full alarm, amber
   a softer one, yellow a single quiet tone. The Notifications page plays them as a preview. When a warning arrives
   for someone who chose to have the sounds, the service worker asks one open MyWeatherUK page to play it, as a
   browser gives a website no say in the sound of the notification itself. */
export const WARNING_SOUNDS = { red: '/sounds/warning-red.mp3', amber: '/sounds/warning-amber.mp3', yellow: '/sounds/warning-yellow.mp3' };
let sounding = null;
export function stopWarningSound() {
  if (sounding) { try { sounding.pause(); } catch { /* already stopped */ } sounding = null; }
}
/** Play one ('red', 'amber' or 'yellow'). Resolves when it ends or is stopped; rejects if the browser will not play it. */
export function playWarningSound(name) {
  stopWarningSound();
  const src = WARNING_SOUNDS[name];
  if (!src || typeof Audio === 'undefined') return Promise.reject(new Error('This browser cannot play the sound.'));
  const a = new Audio(src);
  sounding = a;
  return new Promise((ok, no) => {
    a.addEventListener('ended', () => { if (sounding === a) sounding = null; ok(); });
    a.addEventListener('pause', () => ok());
    a.addEventListener('error', () => no(new Error('The sound could not be loaded.')));
    a.play().catch(() => no(new Error('The browser did not allow the sound. Tap the page once, then try again.')));
  });
}
/** Once, when the site starts: play a warning's sound when the service worker asks for it. */
export function listenForWarningSounds() {
  try {
    navigator.serviceWorker?.addEventListener('message', (e) => {
      if (e.data?.type === 'mwuk-warning-sound') playWarningSound(e.data.sound).catch(() => {});
    });
  } catch { /* no service workers here */ }
}
