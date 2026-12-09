/* The notifications engine (4 Dec 2026): once a minute it looks at everyone who has a device and a spot, and
   sends what they asked for:

     the forecast at their times     Morning 07:00, Afternoon 12:00, Evening 18:00, Overnight 21:00 (their own
                                     times), once a day each, from the same forecast as the Location Weather page
     rain, sleet or snow             every 5 minutes, from the radar nowcast: starting soon, stopping soon, or
                                     stopping and starting again (each of the three can be turned off)
     lightning                       every minute: strikes of the last 15 minutes inside their circle, with a
                                     small map of the circle; again after 30 minutes, or sooner if it comes to
                                     half the distance
     Met Office warnings             every 2 minutes: a warning at their level or above whose area covers their
                                     spot, and again when it is updated

   Rain and lightning wait out their quiet hours; the forecast they asked for and warnings do not. No one is sent
   more than 30 in a day. Devices whose browser or app says they are gone are forgotten.

   9 Dec 2026 (the user): each kind comes with its own picture in place of the logo (a yellow, amber or red warning
   triangle; a rain, sleet, snow or hail symbol; a lightning symbol), and a warning with its own sound, for those
   who chose to have the sounds (texts.js warningAlert says which). */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sendWebPush } from './webpush.js';
import { sendExpo } from './expo.js';
import { dailyText, precipEvent, precipText, lightningText, warningText, warningAlert, precipLook, LIGHTNING_LOOK, covers, levelOf, LEVEL } from './texts.js';

const TZ = 'Europe/London';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DAY_CAP = 30;
const SITE = () => (process.env.SITE_URL || 'https://myweatheruk.com').replace(/\/$/, '');

const parts = (ms) => {
  const o = {};
  for (const p of new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(ms))) o[p.type] = p.value;
  return { day: `${o.year}-${o.month}-${o.day}`, hm: `${o.hour === '24' ? '00' : o.hour}:${o.minute}` };
};
const mins = (hm) => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
export function inQuiet(q, hm) {
  if (!q?.on) return false;
  const t = mins(hm), a = mins(q.from), b = mins(q.to);
  return a <= b ? t >= a && t < b : t >= a || t < b;
}

const R = 6371;
const rad = (d) => (d * Math.PI) / 180;
export function distKm(lat1, lon1, lat2, lon2) {
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
export function bearing(lat1, lon1, lat2, lon2) {
  const y = Math.sin(rad(lon2 - lon1)) * Math.cos(rad(lat2));
  const x = Math.cos(rad(lat1)) * Math.sin(rad(lat2)) - Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(rad(lon2 - lon1));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/* the towns list the site already has, for "near Luton" and for naming a spot */
let towns = null;
export function nearestTown(lat, lon, maxKm = 12) {
  if (!towns) {
    try { towns = JSON.parse(fs.readFileSync(path.join(HERE, '..', '..', 'public', 'geo', 'uk-ie-towns.json'), 'utf8')).rows || []; } catch { towns = []; }
  }
  let best = null, bd = maxKm;
  for (const [name, lo, la] of towns) {
    if (Math.abs(la - lat) > 0.2 || Math.abs(lo - lon) > 0.35) continue;
    const d = distKm(lat, lon, la, lo);
    if (d < bd) { bd = d; best = name; }
  }
  return best;
}

/* An iPhone, iPad or Mac that gets its notifications through Safari always shows the site's own icon (Apple's
   rule: a website cannot change it), so there the picture goes in front of the title as a symbol instead. */
const SYMBOL = { 'warn-yellow': '⚠️', 'warn-amber': '⚠️', 'warn-red': '⚠️', 'wx-rain': '🌧️', 'wx-hail': '🌧️', 'wx-sleet': '🌨️', 'wx-snow': '🌨️', 'wx-thunder': '⚡' };
export const isApplePush = (endpoint) => { try { return /(^|\.)push\.apple\.com$/.test(new URL(endpoint).hostname); } catch { return false; } };
export const forApple = (data) => (SYMBOL[data.icon] && !String(data.title || '').startsWith(SYMBOL[data.icon]) ? { ...data, title: `${SYMBOL[data.icon]} ${data.title}` } : data);

/** The signature on a lightning-map link, so the picture can be fetched by the phone without signing in. */
export const mapSig = (keys, lat, lon, km, t) => crypto.createHmac('sha256', keys.imageKey).update(`${lat},${lon},${km},${t}`).digest('base64url').slice(0, 32);

export function createEngine({ store, keys, lightning = null, nowcastFor = null, db = null, port = Number(process.env.API_PORT || 8787) }) {
  const log = (m) => console.log(`[notify] ${m}`);

  /** Send to every device this person has. Returns how many took it. */
  async function send(uid, msg, { kind, ttl = 3600, urgency = 'normal', topic = null, cap = true, only = null } = {}) {
    const u = store.user(uid);
    const today = parts(Date.now()).day;
    if (u.state.count?.day !== today) u.state.count = { day: today, n: 0 };
    if (cap && u.state.count.n >= DAY_CAP) return 0;
    const data = { ...msg, kind, url: msg.url || '/LocationWeather', t: Date.now() };
    /* the warning sounds, and a warning's urgency with them, only for those who said yes to the sounds */
    if (u.prefs.sound?.on !== true) { delete data.sound; delete data.critical; }
    if (data.critical) urgency = 'high';
    let ok = 0;
    for (const dev of u.devices.filter((d) => !only || d.id === only)) {
      const r = dev.sub ? await sendWebPush(keys, dev.sub, isApplePush(dev.sub.endpoint) ? forApple(data) : data, { ttl, urgency, topic })
        : dev.token ? await sendExpo(dev.token, { ...data, image: data.image || (data.icon ? `${SITE()}/notify/${data.icon}.png` : null) }, { ttl, urgency }) : { gone: true };
      if (r.ok) { ok++; dev.last = new Date().toISOString(); dev.fails = 0; continue; }
      if (r.gone) { store.removeDevice(uid, dev.id); log(`device gone (${r.status || r.detail})`); continue; }
      dev.fails = (dev.fails || 0) + 1;
      log(`send failed (${r.status || ''} ${r.detail || ''})`);
    }
    if (ok) {
      u.state.count.n++;
      u.history.unshift({ t: Date.now(), kind, title: msg.title, body: msg.body });
      u.history = u.history.slice(0, 20);
    }
    store.save();
    return ok;
  }

  /* the page's own forecast for a spot (with a name, so it never asks the place search) */
  async function forecast(lat, lon, name) {
    const q = new URLSearchParams({ lat: String(lat), lon: String(lon), name: name || 'your spot' });
    const r = await fetch(`http://127.0.0.1:${port}/api/location/forecast?${q}`, { signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw new Error(`forecast ${r.status}`);
    const j = await r.json();
    if (!j.forecast) throw new Error(j.code || 'no forecast');
    return j;
  }

  const placeOf = (u) => ({ lat: u.prefs.place.lat, lon: u.prefs.place.lon, name: u.prefs.place.name || '' });

  /* ── the forecast at their times ── */
  async function daily(uid, now, p) {
    const u = store.user(uid);
    for (const s of u.prefs.daily) {
      if (!s.on) continue;
      const late = mins(p.hm) - mins(s.time);
      if (late < 0 || late > 4) continue;
      const key = `daily_${s.id}`;
      if (u.state[key] === p.day) continue;
      u.state[key] = p.day;                                       // once, even if the forecast cannot be had
      const pl = placeOf(u);
      try {
        const fc = await forecast(pl.lat, pl.lon, pl.name);
        const txt = dailyText(s.id, fc, now, pl.name);
        if (txt) await send(uid, txt, { kind: 'daily', ttl: 3 * 3600, topic: `daily-${s.id}`, cap: false });
      } catch (e) { log(`daily ${s.id}: ${e.message}`); }
    }
  }

  /* ── rain, sleet, snow ── */
  async function precip(uid, now, p, ncCache) {
    const u = store.user(uid);
    const pr = u.prefs.precip;
    if (!pr.on || !nowcastFor || inQuiet(u.prefs.quiet, p.hm)) return;
    const pl = placeOf(u);
    const key = `${pl.lat},${pl.lon}`;
    if (!ncCache.has(key)) ncCache.set(key, nowcastFor(pl.lat, pl.lon));
    const ev = precipEvent(ncCache.get(key), now, pr.ahead);
    if (!ev || !pr[ev.type]) return;
    const last = u.state.precip;
    if (last && last.type === ev.type && Math.abs(last.at - ev.at) <= 20 * 60e3 && now - last.sent < 90 * 60e3) return;
    if (last && ev.type === 'start' && last.type === 'restart' && Math.abs((last.back || 0) - ev.at) <= 20 * 60e3) return;   // already told it comes back
    u.state.precip = { type: ev.type, at: ev.at, back: ev.back || null, sent: now };
    await send(uid, { ...precipText(ev, now, pl.name), ...precipLook(ev.what) }, { kind: 'precip', ttl: Math.max(120, Math.round((ev.at - now) / 1000) + 600), urgency: 'high', topic: 'precip' });
  }

  /* ── lightning ── */
  async function strikesIn(uid, now, p, recent) {
    const u = store.user(uid);
    const lg = u.prefs.lightning;
    if (!lg.on || !recent.length || inQuiet(u.prefs.quiet, p.hm)) return;
    const pl = placeOf(u);
    const inside = [];
    for (const s of recent) {
      if (Math.abs(s.lat - pl.lat) > lg.km / 111 + 0.02) continue;
      const km = distKm(pl.lat, pl.lon, s.lat, s.lon);
      if (km <= lg.km) inside.push({ ...s, km, deg: bearing(pl.lat, pl.lon, s.lat, s.lon) });
    }
    if (!inside.length) return;
    inside.sort((a, b) => b.t - a.t);
    const nearest = Math.min(...inside.map((s) => s.km));
    const last = u.state.ltg;
    if (last && inside[0].t <= last.newest) return;                                   // nothing new since the last one
    if (last && now - last.sent < 30 * 60e3 && nearest > last.nearest / 2) return;
    const near = inside.reduce((a, s) => (s.km < a.km ? s : a), inside[0]);
    near.near = nearestTown(near.lat, near.lon);
    const msg = lightningText(inside, lg.km, now, pl.name);
    const t = Math.round(now / 1000);
    msg.image = `${SITE()}/api/notify/map.png?lat=${pl.lat}&lon=${pl.lon}&km=${lg.km}&t=${t}&s=${mapSig(keys, pl.lat, pl.lon, lg.km, t)}`;
    msg.url = '/Lightning';
    Object.assign(msg, LIGHTNING_LOOK);
    u.state.ltg = { sent: now, nearest, newest: inside[0].t };
    await send(uid, msg, { kind: 'lightning', ttl: 900, urgency: 'high', topic: 'lightning' });
  }

  /** The strikes of the 15 minutes before `now`: [{ t, lat, lon }]. */
  function recentStrikes(now) {
    if (!lightning) return [];
    try {
      const s = lightning.collect(now - 15 * 60e3, now + 60e3, 'uk', 'mo', 400000).strikes || [];
      const out = [];
      for (let i = 0; i + 2 < s.length; i += 4) if (s[i] >= now - 15 * 60e3) out.push({ t: s[i], lat: s[i + 1], lon: s[i + 2] });
      return out;
    } catch { return []; }
  }

  /* ── Met Office warnings ── */
  async function warnings(uid, now, list) {
    const u = store.user(uid);
    const wp = u.prefs.warnings;
    if (!wp.on) return;
    const pl = placeOf(u);
    const seen = u.state.warn || {};
    const next = {};
    for (const w of list) {
      const id = String(w.warningId || w.id || '');
      if (!id || levelOf(w) < LEVEL[wp.level]) continue;
      if (Date.parse(w.validTo) < now || /cancel/i.test(String(w.status || ''))) continue;
      if (!covers(w, pl.lon, pl.lat)) continue;
      const ver = String(w.warningVersion ?? w.version ?? '');
      next[id] = ver;
      if (seen[id] === ver) continue;
      const updated = id in seen;
      const { icon, badge, sound, critical } = warningAlert(w);
      await send(uid, { ...warningText(w, updated, now, pl.name), url: '/Warnings', icon, badge, sound, critical, tag: `w-${id.slice(0, 40)}` },
        { kind: 'warning', ttl: 6 * 3600, urgency: levelOf(w) >= 2 ? 'high' : 'normal', topic: `w${id}`, cap: false });
    }
    u.state.warn = next;
  }

  let running = false, ticks = 0;
  async function tick() {
    if (running) return;
    running = true;
    try {
      const now = Date.now(), p = parts(now);
      /* an account that has been deleted is forgotten here too */
      for (const id of store.ids()) if (db?.findUser && !db.findUser((x) => String(x.id) === id)) store.forgetUser(id);
      const ids = store.active();
      if (!ids.length) return;
      const doPrecip = ticks % 5 === 0, doWarn = ticks % 2 === 0;
      const recent = recentStrikes(now);
      const warnList = doWarn ? (db?.list('CachedWarnings')[0]?.all_warnings || []) : [];
      const ncCache = new Map();
      for (const uid of ids) {
        try {
          await daily(uid, now, p);
          if (doPrecip) await precip(uid, now, p, ncCache);
          await strikesIn(uid, now, p, recent);
          if (doWarn) await warnings(uid, now, warnList);
        } catch (e) { log(`${uid}: ${e.message}`); }
      }
    } finally { ticks++; running = false; }
  }

  return {
    send, forecast, tick, recentStrikes,
    start() {
      const first = setTimeout(() => { tick(); }, 20e3); first.unref?.();
      const every = setInterval(() => { tick(); }, 60e3); every.unref?.();
      log(`on: ${store.ids().length} people, ${store.active().length} with a device and a spot`);
    },
  };
}
