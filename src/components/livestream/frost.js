/* The chance of snow over the next 24 hours (31 Dec 2026, the user: "add a auto play layer which shows the percentage risk of snow across the UK, then zooming
   into the midlands, south and wales (together)"): MWUK FROST's own, the share of all its forecasts with snow falling (0.2 cm or more) in each three hours.
   Of every 2 km square the highest of those three-hour chances, and when it is. Asked for while something shows it, again when a new run is in.

   While Snow Watch follows a storm its chance is shown instead (31 Dec 2026, the user: "the snow chance and risks are still not updated, even though it
   changed"): MWUK FROST has a run every six hours, which is eight hours old when it comes, and Snow Watch puts some 250 forecasts together anew every hour,
   from runs three hours old. It is another question, 1 cm or more of new snow lying over the days it counts, and says so wherever it stands. */
import { useSyncExternalStore } from 'react';
import { LAYERS } from '@/components/frost/frostLayers';
import { nowMs, onNews } from './clock';
import { squareAt as fineAt } from '@/lib/snowLand';
import { GRID, gridRows, squareAt } from './snow';
import { inTurns } from './side';

const HOUR = 36e5, V = 'snow_chance', DAY = 24 * HOUR;
let snap = null, timer = null, busy = false; const subs = new Set(), kept = new Map();
async function frame(run, lead) {
  const k = `${run.tag}|${run.created}|${lead}`;
  if (!kept.has(k)) {
    const r = await fetch(`/api/frost/frame/uk/${run.tag}/${V}/${lead}?v=${(Date.parse(run.created) / 1000) | 0}`, { signal: AbortSignal.timeout(25e3) }); if (!r.ok) throw new Error(r.status);
    const b = await r.arrayBuffer(), n = new DataView(b).getUint32(0, true), h = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, n)));
    kept.set(k, { q: new Uint8Array(b, 4 + n, h.nx * h.ny), lo: h.lo, hi: h.hi, root: h.scale === 'sqrt' }); while (kept.size > 12) kept.delete(kept.keys().next().value);
  }
  return kept.get(k);
}
/** What it is the chance of, in the words that stand with it. */
export const wordsOf = (f) => (f?.watch ? { title: 'Chance of 1 cm of snow', by: `${f.days}` } : { title: 'Chance of snow' });
/** The highest of some frames in every square: { p: the chance in %, 255 outside; at: which frame it is }. */
export function highest(frames) {
  const n = frames[0].q.length, p = new Uint8Array(n).fill(255), at = new Uint8Array(n);
  frames.forEach((f, k) => { const w = f.root ? Math.sqrt : (x) => x, a = w(f.lo), d = (w(f.hi) - a) / 254, t = new Uint8Array(256); for (let i = 0; i < 255; i += 1) { const x = a + i * d; t[i] = Math.max(0, Math.min(100, Math.round(f.root ? x * x : x))); }
    for (let i = 0; i < n; i += 1) { const c = f.q[i]; if (c !== 255 && (p[i] === 255 || t[c] > p[i])) { p[i] = t[c]; at[i] = k; } } });
  return { p, at };
}
/** The hours of a run that end in the next 24: [[lead, ms], …]. */
export const hoursOf = (run, now) => { const ms = Date.parse(run.run); return run.leads.map((l) => [l, ms + l * HOUR]).filter(([, t]) => t > now && t <= now + DAY); };
/* Snow Watch's chance of 1 cm or more, and the hours in which it falls: a byte for each square of 500 m that is land */
let land = null; const FROM = 8 * HOUR;
const bytes = (u) => fetch(u, { signal: AbortSignal.timeout(25e3) }).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))));
async function watched(now) {
  const j = await fetch('/api/snow-watch', { cache: 'no-cache', signal: AbortSignal.timeout(25e3) }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status)))), f = j.fine, ends = Date.parse(j.watch?.event?.ends);
  if (!f?.stamp || !(ends > now) || now - Date.parse(f.updated) > FROM) return null;
  /* a watch of chosen days (1 Jan 2027): the day it is, while that is one of them, or else the day the watch is for */
  const today = new Date(now).toISOString().slice(0, 10), d = f.kind === 'days' ? Math.max(0, f.days.findIndex((x) => x.date === (f.days.some((y) => y.date === today) ? today : j.watch.event.main))) : -1, on = d >= 0 ? `d${d}_` : '';
  const days = d >= 0 ? new Date(`${f.days[d].date}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'long', day: 'numeric', month: 'long' }) : j.watch.event.days;
  const key = `watch ${f.stamp} ${on}`; if (snap?.key === key) return snap;
  land ||= await bytes('/geo/isles-land.bin').then((b) => new Uint16Array(b)); const [p1, first, last] = await Promise.all(['snow_1', 'first', 'last'].map((id) => bytes(`/api/snow-watch/map/${f.stamp}/${on}${id}`).then((b) => new Uint8Array(b))));
  return { key, watch: true, name: j.watch.event.name, days, updated: Date.parse(f.updated), members: (d >= 0 ? f.days[d].forecasts : f.forecasts?.snow) || null, from: Date.parse(f.from_), until: ends, fine: { land, p1, first, last }, p: await inTurns(onGrid(land, p1)) };
}
/* the land squares of 500 m as the mean of each 2 km square; 255 where there is no land. Over a million of them: a piece at a time */
function* onGrid(runs, v) {
  const sum = new Float32Array(GRID.nx * GRID.ny), n = new Uint8Array(sum.length), out = new Uint8Array(sum.length).fill(255); let at = 0, k = 0, r = 0;
  for (const m of runs) { if (r % 2) for (let i = 0; i < m; i += 1, k += 1) { if (k % 8192 === 0) yield; if (v[k] === 255) continue; const [x, y] = fineAt.metres(at + i), c = Math.floor((x - GRID.x0) / GRID.d + 0.5), q = Math.floor((GRID.yt - y) / GRID.d + 0.5); if (c < 0 || q < 0 || c >= GRID.nx || q >= GRID.ny) continue; sum[q * GRID.nx + c] += v[k]; n[q * GRID.nx + c] += 1; } at += m; r += 1; }
  for (let i = 0; i < out.length; i += 1) if (n[i]) out[i] = Math.round(sum[i] / n[i]);
  return out;
}
async function look() {
  clearTimeout(timer); timer = null; if (busy || !subs.size) return; busy = true; let wait = 5 * 60e3;
  try {
    const w = await watched(nowMs()).catch(() => null); if (w) { if (w !== snap) { snap = w; subs.forEach((f) => f()); } busy = false; if (subs.size) timer = setTimeout(look, wait); return; }
    const j = await fetch('/api/frost/runs', { cache: 'no-store', signal: AbortSignal.timeout(25e3) }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status)))), now = nowMs();
    const run = (j.runs || []).filter((r) => r.leads?.length).sort((a, b) => Date.parse(b.run) - Date.parse(a.run))[0], hours = run ? hoursOf(run, now) : [], key = run && `${run.tag}|${run.created}|${hours.map((h) => h[0])}`;
    if (hours.length < 4) { if (snap) { snap = null; subs.forEach((f) => f()); } } else if (key !== snap?.key) {
      const got = []; for (const [l] of hours) got.push(await frame(run, l));
      snap = { key, run: run.run, members: run.members, times: hours.map((h) => h[1]), until: hours.at(-1)[1], ...highest(got) }; subs.forEach((f) => f());
    }
  } catch { wait = 20e3; }
  busy = false; if (subs.size) timer = setTimeout(look, wait);
}
for (const n of ['frost', 'watch']) onNews(n, () => { if (subs.size) look(); });
const join = (f) => { subs.add(f); if (!timer && !busy) look(); return () => { subs.delete(f); if (!subs.size) { clearTimeout(timer); timer = null; } }; }, apart = () => () => {}, now = () => snap, none = () => null;
export const useFrost = (on = true) => useSyncExternalStore(on ? join : apart, on ? now : none);
/** The chance at a place, %, and the end of its three hours (or, from Snow Watch, from when to when it falls); null outside the squares. */
export function chanceAt(f, lat, lon) {
  if (f?.watch) { const { land: l, p1, first, last } = f.fine, k = fineAt(l, lat, lon); if (k < 0 || p1[k] === 255) return null; return { p: p1[k], ms: last[k] === 255 ? null : f.from + last[k] * HOUR, start: first[k] === 255 ? null : f.from + first[k] * HOUR }; }
  const i = f ? squareAt(lat, lon) : -1; return i < 0 || f.p[i] === 255 ? null : { p: f.p[i], ms: f.times[f.at[i]] }; }

const STEPS = LAYERS.chance.dark.map(([v, c, a]) => ({ v, c: [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)).concat(a) }));
export const CHANCES = STEPS.map((s) => ({ v: s.v, c: `rgb(${s.c.slice(0, 3)})` }));
export const stepOf = (p) => STEPS.findLast((s) => p >= s.v) || null;
const painted = new WeakMap();
/** The picture of a chance, made once however many maps show it, a few rows at a time. */
export function pictureOf(f) { if (!painted.has(f)) { const cv = document.createElement('canvas'); painted.set(f, inTurns(gridRows(cv, 1900, f.p, (v) => stepOf(v)?.c || null)).then(() => cv)); } return painted.get(f); }
