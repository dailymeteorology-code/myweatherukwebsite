/**
 * Small tools the outlooks the site makes by itself share (server/tcmOutlook.js: thunderstorms; server/snowOutlook.js: snow): files, UK dates
 * and times, and what is read off a map.
 */
import fs from 'node:fs';
import path from 'node:path';

export const HOUR = 3600e3;
const TZ = 'Europe/London';

export const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
/** Written beside, then swapped in; a locked file (a synced or scanned folder) is written in place instead. */
export function writeFile(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try { fs.writeFileSync(tmp, body); fs.renameSync(tmp, file); } catch { try { fs.unlinkSync(tmp); } catch { /* none */ } fs.writeFileSync(file, body); }
}

const F_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const F_WALL = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const F_DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short' });
export const ukDate = (d) => F_DATE.format(d);
export const addDays = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
export const weekday = (date) => F_DAY.format(new Date(`${date}T12:00:00Z`));
/** The moment (ms) the UK's clocks show `hour` on `date`. */
export function ukTime(date, hour) {
  const want = Date.parse(`${date}T00:00:00Z`) + hour * HOUR;
  const shown = (t) => { const p = Object.fromEntries(F_WALL.formatToParts(new Date(t)).map((x) => [x.type, x.value])); return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute); };
  const t = want - (shown(want) - want);
  return t - (shown(t) - want);
}
export const listWords = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);

/** What the highest `km2` of ground in a mask reaches. */
export function peakOver(a, mask, cellKm2, km2) {
  const v = [];
  for (let i = 0; i < a.length; i += 1) if (mask[i] && a[i] > 0) v.push(a[i]);
  if (!v.length) return 0;
  v.sort((x, y) => y - x);
  return v[Math.min(v.length - 1, Math.max(0, Math.ceil(km2 / cellKm2) - 1))];
}
/** Falling from 1 at `a` to 0 at `b`. */
export const fade = (d, a, b) => Math.max(0, Math.min(1, (b - d) / (b - a)));

/* ── when, in words ── */
export const PARTS = [[0, 6, 'in the early hours'], [6, 12, 'in the morning'], [12, 18, 'in the afternoon'], [18, 24, 'in the evening']];
const PAIRS = { '0,1': 'mostly overnight and in the morning', '1,2': 'mostly in the morning and afternoon', '2,3': 'mostly in the afternoon and evening',
  '0,2': 'mostly in the early hours and in the afternoon', '0,3': 'mostly in the early hours and in the evening', '1,3': 'mostly in the morning and in the evening' };
/** The parts of the day that hold most of it, from how much is in each of the four (PARTS); null where there is none. */
export function timingOf(score) {
  const most = Math.max(...score), on = score.map((s, i) => (s >= 0.6 * most ? i : -1)).filter((i) => i >= 0);
  return !(most > 0) ? null : on.length === 4 ? 'at any time of the day'
    : on.length === 3 ? `through much of the day, least likely ${PARTS[score.findIndex((s) => s < 0.6 * most)][2]}`
      : on.length === 2 ? PAIRS[on.join(',')] : `mostly ${PARTS[on[0]][2]}`;
}
