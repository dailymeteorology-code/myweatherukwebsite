/* The stream's music (31 Dec 2026, the user: "add a feature to play music, as if I am gone, why should it be silent"): what plays at a moment, worked out
   from the clock, so that the panel, the stream's window and OBS agree without a word between them. Nothing of the page in here (server/livestream.test.js).
   The pieces are MyWeatherUK's own, made by tools/livestream-music/make.py: no platform can claim them. */
import { nowMs } from './clock.js';
export const PIECES = [
  { id: 'first-light', title: 'First Light', mood: 'calm', secs: 246 }, { id: 'high-cloud', title: 'High Cloud', mood: 'calm', secs: 238.7 }, { id: 'soft-rain', title: 'Soft Rain', mood: 'calm', secs: 234.6 }, { id: 'harbour-lights', title: 'Harbour Lights', mood: 'steady', secs: 256.4 },
  { id: 'night-watch', title: 'Night Watch', mood: 'steady', secs: 217.2 }, { id: 'west-wind', title: 'West Wind', mood: 'steady', secs: 219.3 }, { id: 'the-front-moves-in', title: 'The Front Moves In', mood: 'dramatic', secs: 226 }, { id: 'eye-of-the-storm', title: 'Eye of the Storm', mood: 'dramatic', secs: 221.2 },
];
export const MOODS = [['calm', 'Calm'], ['steady', 'Steady'], ['dramatic', 'Dramatic']];
const LAP = 2.5;                                                // the next one starts this much before the last has died away
export const urlOf = (p) => p.url || `/music/${p.id}.mp3`;
/** Is it to be heard: 'away' (while the away mode runs, unless told otherwise), 'always' or 'off'. */
export const wantsMusic = (show) => { const w = show?.music?.when || 'away'; return w === 'always' || (w === 'away' && !!show?.away?.on); };
/** Every piece there is, the user's own last. */
export const allOf = (M = {}) => [...PIECES, ...Object.entries(M.own || {}).filter(([, o]) => o?.url && o.secs > 5).map(([id, o]) => ({ id, title: o.name || 'My music', mood: 'own', secs: o.secs, url: o.url }))];
export const listOf = (M = {}) => { const all = allOf(M), on = all.filter((p) => !M.off?.[p.id]); return on.length ? on : all; };
function shuffled(list, seed) {
  const a = [...list]; let s = (seed * 2654435761 + 12345) >>> 0;
  for (let i = a.length - 1; i > 0; i -= 1) { s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0; const j = s % (i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
/* one time through all of them, in an order of its own; never the same one twice running */
const mixed = (list, seed) => (list.length > 2 ? shuffled(list, seed) : [...list]);
function lapOf(M, n) {
  const list = listOf(M), first = list.find((p) => p.id === M.first), seed = Math.floor((Number(M.since) || 0) / 1000) % 1e6, lead = (k) => { const rest = first ? list.filter((p) => p !== first) : list; return first && k <= 0 ? [first, ...mixed(rest, seed)] : first && list.length < 3 ? [first, ...rest] : mixed(list, seed + k); };
  const a = lead(n); if (n > 0 && a.length > 2 && a[0].id === lead(n - 1).at(-1).id) [a[0], a[1]] = [a[1], a[0]];
  return a;
}
const slot = (p) => (p.secs - LAP) * 1000;
/** What plays now: { piece, at (seconds into it), start (ms), next }. */
export function playingNow(M = {}, now = nowMs()) {
  const list = listOf(M), all = list.reduce((s, p) => s + slot(p), 0), since = Number(M.since) || Math.floor(now / 864e5) * 864e5, gone = Math.max(0, now - since), n = Math.floor(gone / all), lap = lapOf(M, n); let left = gone - n * all;
  for (let i = 0; i < lap.length; i += 1) { if (left < slot(lap[i]) || i === lap.length - 1) return { piece: lap[i], at: left / 1000, start: Math.round(now - left), next: lap[i + 1] || lapOf(M, n + 1)[0] }; left -= slot(lap[i]); }
  return null;
}
/** Which window is heard: OBS while it has the stream, otherwise the stream's own window; the one that has been open longest. */
export function heardIn(who, me) {
  const all = [...who.filter((w) => (w.as === 'stage' && w.device !== 'data') || w.as === 'screen'), ...(me?.id ? [me] : [])], of = all.some((w) => w.as === 'screen') ? 'screen' : 'stage';
  return all.filter((w) => w.as === of).sort((a, b) => a.since - b.since || (a.id < b.id ? -1 : 1))[0]?.id || null;
}
/** The changes that put a piece on now. */
export const putOn = (id, now = nowMs()) => [[['music', 'first'], id], [['music', 'since'], now]];
/** The changes for another choice of pieces: the one that plays goes on, if it is still among them. */
export function keepOn(M, more, now = nowMs()) {
  const was = playingNow(M, now), then = { ...M, ...more }, still = listOf(then).some((p) => p.id === was.piece.id);
  return still ? [[['music', 'first'], was.piece.id], [['music', 'since'], was.start]] : putOn(was.next && listOf(then).some((p) => p.id === was.next.id) ? was.next.id : listOf(then)[0].id, now);
}
