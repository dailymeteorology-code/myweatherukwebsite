/* The chance of snow over the next 24 hours (31 Dec 2026, the user: "add a auto play layer which shows the percentage risk of snow across the UK, then zooming
   into the midlands, south and wales (together)"): MWUK FROST's own, the share of all its forecasts with snow falling (0.2 cm or more) in each three hours.
   Of every 2 km square the highest of those three-hour chances, and when it is. Asked for while something shows it, again when a new run is in. */
import { useSyncExternalStore } from 'react';
import { LAYERS } from '@/components/frost/frostLayers';
import { nowMs, onNews } from './clock';
import { paintGrid, squareAt } from './snow';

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
/** The highest of some frames in every square: { p: the chance in %, 255 outside; at: which frame it is }. */
export function highest(frames) {
  const n = frames[0].q.length, p = new Uint8Array(n).fill(255), at = new Uint8Array(n);
  frames.forEach((f, k) => { const w = f.root ? Math.sqrt : (x) => x, a = w(f.lo), d = (w(f.hi) - a) / 254, t = new Uint8Array(256); for (let i = 0; i < 255; i += 1) { const x = a + i * d; t[i] = Math.max(0, Math.min(100, Math.round(f.root ? x * x : x))); }
    for (let i = 0; i < n; i += 1) { const c = f.q[i]; if (c !== 255 && (p[i] === 255 || t[c] > p[i])) { p[i] = t[c]; at[i] = k; } } });
  return { p, at };
}
/** The hours of a run that end in the next 24: [[lead, ms], …]. */
export const hoursOf = (run, now) => { const ms = Date.parse(run.run); return run.leads.map((l) => [l, ms + l * HOUR]).filter(([, t]) => t > now && t <= now + DAY); };
async function look() {
  clearTimeout(timer); timer = null; if (busy || !subs.size) return; busy = true; let wait = 5 * 60e3;
  try {
    const j = await fetch('/api/frost/runs', { cache: 'no-store', signal: AbortSignal.timeout(25e3) }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status)))), now = nowMs();
    const run = (j.runs || []).filter((r) => r.leads?.length).sort((a, b) => Date.parse(b.run) - Date.parse(a.run))[0], hours = run ? hoursOf(run, now) : [], key = run && `${run.tag}|${run.created}|${hours.map((h) => h[0])}`;
    if (hours.length < 4) { if (snap) { snap = null; subs.forEach((f) => f()); } } else if (key !== snap?.key) {
      const got = []; for (const [l] of hours) got.push(await frame(run, l));
      snap = { key, run: run.run, members: run.members, times: hours.map((h) => h[1]), until: hours.at(-1)[1], ...highest(got) }; subs.forEach((f) => f());
    }
  } catch { wait = 20e3; }
  busy = false; if (subs.size) timer = setTimeout(look, wait);
}
onNews('frost', () => { if (subs.size) look(); });
const join = (f) => { subs.add(f); if (!timer && !busy) look(); return () => { subs.delete(f); if (!subs.size) { clearTimeout(timer); timer = null; } }; }, apart = () => () => {}, now = () => snap, none = () => null;
export const useFrost = (on = true) => useSyncExternalStore(on ? join : apart, on ? now : none);
/** The chance at a place, %, and the end of its three hours; null outside the squares. */
export function chanceAt(f, lat, lon) { const i = f ? squareAt(lat, lon) : -1; return i < 0 || f.p[i] === 255 ? null : { p: f.p[i], ms: f.times[f.at[i]] }; }

const STEPS = LAYERS.chance.dark.map(([v, c, a]) => ({ v, c: [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)).concat(a) }));
export const CHANCES = STEPS.map((s) => ({ v: s.v, c: `rgb(${s.c.slice(0, 3)})` }));
export const stepOf = (p) => STEPS.findLast((s) => p >= s.v) || null;
export const paintChance = (cv, f) => paintGrid(cv, 1900, f.p, (v) => stepOf(v)?.c || null);
