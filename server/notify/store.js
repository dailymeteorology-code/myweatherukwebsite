/* Who gets which notifications (4 Dec 2026): each signed-in person's choices, their devices, and what has been
   sent (so nothing is sent twice). Kept in DATA/notify.json, apart from the site database on purpose: the
   database's entities can be reached through the general data API, and these hold push addresses and where
   people are. Written a moment after a change (atomic: a new file, then renamed over the old).

   A person's spot is kept to two decimal places (about a kilometre), never finer. */
import fs from 'node:fs';
import path from 'node:path';

export const SLOTS = [
  { id: 'morning', name: 'Morning', time: '07:00', on: true },
  { id: 'afternoon', name: 'Afternoon', time: '12:00', on: false },
  { id: 'evening', name: 'Evening', time: '18:00', on: false },
  { id: 'overnight', name: 'Overnight', time: '21:00', on: false },
];

export const DEFAULT_PREFS = {
  place: { mode: 'here', lat: null, lon: null, name: '', at: null },   // 'here': where this person's device last was
  daily: SLOTS.map(({ id, time, on }) => ({ id, time, on })),
  precip: { on: true, start: true, stop: true, restart: true, ahead: 30 },
  lightning: { on: true, km: 20 },
  warnings: { on: true, level: 'yellow' },
  quiet: { on: true, from: '22:00', to: '07:00' },                     // no rain or lightning alerts in these hours
  sound: { on: null },                                                 // the warning sounds: null until the person chooses yes or no
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const UK = { s: 49.0, n: 61.5, w: -11.5, e: 2.5 };                     // the forecasts cover the UK and Ireland
const num = (v) => (typeof v === 'number' ? v : Number.parseFloat(v));
const round2 = (v) => Math.round(v * 100) / 100;
export const inUK = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && lat >= UK.s && lat <= UK.n && lon >= UK.w && lon <= UK.e;

/** A person's choices, checked and filled in from the defaults; anything not understood is the default. */
export function cleanPrefs(p = {}, old = DEFAULT_PREFS) {
  const o = { ...DEFAULT_PREFS, ...old };
  const out = structuredClone(o);
  if (p.place && typeof p.place === 'object') {
    const mode = p.place.mode === 'place' ? 'place' : 'here';
    const lat = num(p.place.lat), lon = num(p.place.lon);
    if (mode === 'place' && inUK(lat, lon)) {
      out.place = { mode, lat: round2(lat), lon: round2(lon), name: String(p.place.name || '').slice(0, 80), at: new Date().toISOString() };
    } else if (mode === 'here') {
      out.place = o.place.mode === 'here' ? o.place : { mode, lat: null, lon: null, name: '', at: null };
    }
  }
  if (Array.isArray(p.daily)) {
    out.daily = SLOTS.map(({ id, time, on }) => {
      const s = p.daily.find((x) => x?.id === id) || o.daily.find((x) => x.id === id) || { time, on };
      return { id, time: TIME.test(s.time) ? s.time : time, on: !!s.on };
    });
  }
  if (p.precip && typeof p.precip === 'object') {
    const a = Number(p.precip.ahead);
    out.precip = { on: !!p.precip.on, start: !!p.precip.start, stop: !!p.precip.stop, restart: !!p.precip.restart, ahead: [15, 30, 60].includes(a) ? a : 30 };
  }
  if (p.lightning && typeof p.lightning === 'object') {
    const km = Math.round(num(p.lightning.km));
    out.lightning = { on: !!p.lightning.on, km: Number.isFinite(km) ? Math.min(100, Math.max(5, km)) : 20 };
  }
  if (p.warnings && typeof p.warnings === 'object') {
    out.warnings = { on: !!p.warnings.on, level: ['yellow', 'amber', 'red'].includes(p.warnings.level) ? p.warnings.level : 'yellow' };
  }
  if (p.quiet && typeof p.quiet === 'object') {
    out.quiet = { on: !!p.quiet.on, from: TIME.test(p.quiet.from) ? p.quiet.from : '22:00', to: TIME.test(p.quiet.to) ? p.quiet.to : '07:00' };
  }
  if (p.sound && typeof p.sound === 'object') out.sound = { on: p.sound.on === true ? true : p.sound.on === false ? false : null };
  return out;
}

export function createStore(dir) {
  const file = path.join(dir, 'notify.json');
  let data = { users: {} };
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); if (!data.users) data.users = {}; } catch { /* first start */ }
  let timer = null;
  const save = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        fs.mkdirSync(dir, { recursive: true });
        const tmp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
        fs.renameSync(tmp, file);
      } catch (e) { console.warn(`[notify] could not save: ${e.message}`); }
    }, 1500);
    timer.unref?.();
  };
  const user = (id) => {
    if (!data.users[id]) data.users[id] = { prefs: structuredClone(DEFAULT_PREFS), devices: [], state: {}, history: [] };
    const u = data.users[id];
    u.prefs = cleanPrefs(u.prefs || {}, DEFAULT_PREFS);
    u.devices ||= []; u.state ||= {}; u.history ||= [];
    return u;
  };
  return {
    file,
    user,
    has: (id) => !!data.users[id],
    ids: () => Object.keys(data.users),
    /* the people who could be sent anything: a device, and a spot */
    active() {
      return Object.entries(data.users).filter(([, u]) => u.devices?.length && Number.isFinite(u.prefs?.place?.lat)).map(([id]) => id);
    },
    /** A device for this person; the same device (push address or app token) leaves anyone else who had it. */
    addDevice(id, dev) {
      const same = (d) => (dev.endpoint && d.endpoint === dev.endpoint) || (dev.token && d.token === dev.token);
      for (const [uid, u] of Object.entries(data.users)) if (uid !== id) u.devices = (u.devices || []).filter((d) => !same(d));
      const u = user(id);
      const had = u.devices.find(same);
      if (had) Object.assign(had, dev, { id: had.id });
      else u.devices.push({ ...dev, id: Math.random().toString(36).slice(2, 10), added: new Date().toISOString() });
      u.devices = u.devices.slice(-10);
      save();
      return had || u.devices.at(-1);
    },
    removeDevice(id, match) {
      const u = data.users[id];
      if (!u) return false;
      const n = u.devices.length;
      u.devices = u.devices.filter((d) => !(d.id === match || (match && (d.endpoint === match || d.token === match))));
      if (u.devices.length !== n) save();
      return u.devices.length !== n;
    },
    /** A browser's push address was renewed: whoever had the old one gets the new one (the old address is the
        proof, as only that browser and this site know it). */
    renew(oldEndpoint, sub) {
      for (const u of Object.values(data.users)) {
        const d = (u.devices || []).find((x) => x.endpoint && x.endpoint === oldEndpoint);
        if (d) { d.sub = sub; d.endpoint = sub.endpoint; save(); return true; }
      }
      return false;
    },
    forgetUser(id) { if (data.users[id]) { delete data.users[id]; save(); } },
    save,
  };
}
