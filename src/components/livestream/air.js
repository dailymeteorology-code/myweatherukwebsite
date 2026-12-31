/* What is on the stream at a moment (31 Dec 2026, the user: "control the time and what plays on the live radar … control what warnings show … a mode where it
   just tracks storm Eric live and does stuff for me"). Plain functions with nothing of the page in them (server/livestream.test.js). */
import { stormAt, toUk, miles, reachesUk } from '../../lib/stormTracker.js';
import { lastSeen } from '../../lib/radarTimeline.js';
import { rankOf, spanOf } from '../../lib/warningRules.js';
import { AREAS, PART } from './model.js';
import { nowMs } from './clock.js';

/* ── the time ── */
const MIN = 60e3, HOUR = 60 * MIN;
/** What can play: the name, and from when to when, in minutes from now. */
export const SPANS = [['Last hour', -60, 0], ['Last 3 hours', -180, 0], ['Forecast', 0, 540], ['Radar and forecast', -180, 540]];
export const EARLIEST = -180, LATEST = 540;
/** The show's time, whatever was kept: { mode: live | play | still, at, from, to, speed }. */
export function timeOf(map) {
  const t = map?.time || {}, from = Number.isFinite(t.from) ? t.from : -180, to = Number.isFinite(t.to) ? t.to : 0;
  return { mode: ['play', 'still'].includes(t.mode) ? t.mode : 'live', at: Number(t.at) || null, from: Math.min(from, to - 5), to: Math.max(to, from + 5), speed: Number(t.speed) || 1, since: Number(t.since) || 0 };
}
/** The frames (each with its time, `valid`) that play. A span nothing falls in shows all there is. */
export function played(frames, T, now) {
  const got = frames.filter((f) => f.valid >= now + T.from * MIN - 8 * MIN && f.valid <= now + T.to * MIN + 8 * MIN);
  return got.length > 1 ? got : frames;
}
/* the time runs on without a step (31 Dec 2026, the user: "make it so the forecast on the livestream moves smoothly like in my motion graphics"): an hour of
   it takes 1.7 s, less where there is so much to come that a round would last longer than 26 s */
const HOUR_MS = 1700, ROUND = 26e3, SOFT = 700, TURN = 1100, END = 2200, FADE = 380;
/** The moment on show, by the clock, so that every window shows the same: { ms, fade }. It sets off and stops softly, waits where the radar ends and at the
    end, and goes back to the beginning while the weather is faded out. */
export function flowing(list, T, now) {
  const from = list[0].valid, end = list.at(-1).valid; if (list.length < 2 || now < T.since) return { ms: from, fade: 1 };
  const seen = list[lastSeen(list)]?.valid, legs = seen > from && seen < end ? [[from, seen], [seen, end]] : [[from, end]], per = Math.min(HOUR_MS, (ROUND * HOUR) / (end - from)) / (T.speed || 1), wait = 1 / Math.max(1, T.speed || 1);
  const parts = legs.flatMap(([a, b], i) => [[a, b, ((b - a) / HOUR) * per + SOFT], [b, b, (i === legs.length - 1 ? END : TURN) * wait]]), all = parts.reduce((n, p) => n + p[2], 0), at = (((now - T.since) % all) + all) % all;
  let left = at, ms = end; for (const [a, b, d] of parts) { if (left >= d) { left -= d; continue; } const r = Math.min(SOFT, d / 2), v = 1 / (d - r), x = left < r ? (v * left * left) / (2 * r) : left > d - r ? 1 - (v * (d - left) ** 2) / (2 * r) : v * (left - r / 2); ms = a + (b - a) * x; break; }
  return { ms, fade: Math.max(0, Math.min(1, now - T.since < FADE ? 1 : at / FADE, (all - at) / FADE)) };
}
/** The two pictures a moment lies between and how far it is from the one to the other: [i, u]. */
export function pairAt(list, ms) { let i = list.length - 1; while (i > 0 && list[i].valid > ms) i -= 1; const n = list[i + 1]; return [i, n && ms > list[i].valid ? Math.min(1, (ms - list[i].valid) / (n.valid - list[i].valid)) : 0]; }
/** The newest that has been seen: what "live" is. */
export const newest = (frames) => Math.max(0, lastSeen(frames));
export const nearestTo = (frames, ms) => frames.reduce((b, f, i) => (Math.abs(f.valid - ms) < Math.abs(frames[b].valid - ms) ? i : b), 0);

/* ── the warnings ── */
/** A warning's name in the show: short, and the same in every window. */
export function warnKey(w) {
  const s = String(w?.id || `${w?.type}|${w?.severity}|${w?.validFrom}|${w?.validTo}|${(w?.regions || []).slice(0, 3).join()}`); let h = 5381;
  for (let i = 0; i < s.length; i += 1) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return `w${h.toString(36)}`;
}
/** Those the show wants, the most serious first and then the soonest. W = { least: 1 | 2 | 3, when: all | now, off: { key: true } }. */
export function wanted(warnings, W = {}, now = nowMs()) {
  return warnings.filter((w) => rankOf(w) >= (W.least || 1) && spanOf(w)[1] > now && !(W.when === 'now' && spanOf(w)[0] > now) && !W.off?.[warnKey(w)]).sort((a, b) => rankOf(b) - rankOf(a) || spanOf(a)[0] - spanOf(b)[0]);
}

const lines = (t) => String(t || '').split(/\n+/).map((x) => x.trim()).filter(Boolean);
/** What a warning says, in its parts: [[heading or null, [paragraphs], [points]], …]. Not the list of its areas: the map beside it shows them
    (31 Dec 2026, the user: "remove the where part of the warnings"). */
export function saysOf(w) {
  const expect = (Array.isArray(w.whatToExpect) ? w.whatToExpect : []).filter(Boolean), full = lines(w.furtherDetails), impacts = !expect.length && w.impacts && w.impacts !== w.description ? lines(w.impacts) : [], todo = lines(w.whatShouldIDo);
  return [w.description && [null, lines(w.description), []], (expect.length || impacts.length) && ['What to expect', impacts, expect], full.length && ['Further detail', full, []], todo.length && ['What to do', todo, []]].filter(Boolean);
}
/** How long a warning's words take to read, in seconds: 220 words a minute, and a moment to find one's place. */
export const readSecs = (w) => Math.max(14, Math.round(saysOf(w).flat(2).filter(Boolean).join(' ').split(/\s+/).length / 3.7) + 4);

/* ── a view of the map that has these places in it: [lat, lon, zoom] for the 1920 by 1080 picture, with room kept free (px) at its sides ── */
const Y = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
export function viewOf(points, { left = 90, right = 90, top = 130, bottom = 130, most = 8.6, least = 3.6 } = {}) {
  const la = points.map((p) => p[0]), lo = points.map((p) => p[1]), a = Y(Math.min(...la)), b = Y(Math.max(...la)), w = Math.min(...lo), e = Math.max(...lo);
  const world = Math.min((1920 - left - right) / Math.max(1e-4, (e - w) / 360), (1080 - top - bottom) / Math.max(1e-4, (b - a) / (2 * Math.PI)));
  const z = Math.max(least, Math.min(most, Math.log2(world / 256))), px = 256 * 2 ** z, lon = (w + e) / 2 + (((right - left) / 2) / px) * 360, y = (a + b) / 2 - (((bottom - top) / 2) / px) * 2 * Math.PI;
  return [+((2 * Math.atan(Math.exp(y)) - Math.PI / 2) * (180 / Math.PI)).toFixed(3), +lon.toFixed(3), +z.toFixed(2)];
}

/** The same view, moved and brought nearer only as far as it takes for a w by h picture to lie inside a box [west, south, east, north]: nothing beside what there is. */
export function within([lat, lon, z], [west, south, east, north], w = 1920, h = 1080) {
  const a = Y(south), b = Y(north), z2 = Math.max(z, Math.log2((w * 360) / ((east - west) * 256)), Math.log2((h * 2 * Math.PI) / ((b - a) * 256))), px = 256 * 2 ** z2, x = (w / 2 / px) * 360, y = (h / 2 / px) * 2 * Math.PI, mid = (v, lo, hi) => (lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)));
  const to = mid(Y(lat), a + y, b - y);
  return [+((2 * Math.atan(Math.exp(to)) - Math.PI / 2) * (180 / Math.PI)).toFixed(3), +mid(lon, west + x, east - x).toFixed(3), Math.ceil(z2 * 100 - 1e-6) / 100];
}

/* ── the away mode: what comes on, one after another, from what there is to show ── */
export const PARTS = [
  ['now', 'The storm now'], ['ahead', 'Where it goes next'], ['models', 'Every model’s track'], ['radar', 'Radar and forecast'], ['near', 'Close to the storm, near the UK'],
  ['warnings', 'Each weather warning'], ['lightning', 'Lightning'], ['snowrisk', 'Chance of snow'], ['snow', 'Snow on the ground'], ['wind', 'Strongest winds'], ['cameras', 'Your cameras'],
];
const UK = [54.7, -4.2, 5.75];
/**
 * The round, from what there is now: [{ id, part, secs }]. W is what is known: { storm: { track, name } | null, models, warnings, strikes, snow (deepest at a town, cm),
 * odds: { uk, part, until } (the highest chance of snow at a town in the next 24 hours, %, and at one in the Midlands, the south and Wales),
 * gust (the strongest now, mph), cams (how many are connected) }; skip: { part: true } is what the user left out.
 */
export function round(W, skip = {}, pace = 1) {
  const now = W.now ?? nowMs(), here = W.storm ? stormAt(W.storm.track, now) : null, away = here ? miles(toUk(here)) : null, out = [], add = (part, secs, more) => { if (!skip[part]) out.push({ id: more?.key ? `${part}-${more.key}` : part, part, secs: secs / pace, ...more }); };
  if (here) { add('now', 36); add('ahead', 34); if (W.models) add('models', 32); if (away < 260) add('near', 40); }
  add('radar', 46);
  for (const w of (W.warnings || []).slice(0, 6)) add('warnings', readSecs(w) + 3, { key: warnKey(w) });      // each until it has been read to its end
  if (W.strikes > 0) add('lightning', 26);
  if (W.odds?.uk >= 5) add('snowrisk', 26, { key: 'uk' });
  if (W.odds?.part >= 5) add('snowrisk', 32, { key: 'part' });         // (from the whole UK the map goes closer to them)
  /* the snow lying: where it lies, and where the low brings it. Once the low is in, only there (31 Dec 2026, the user: "move to wales and southern England when
     the low arrives, as it is only focusing on Scotland") */
  const eta = W.storm ? reachesUk(W.storm.track) : null, isIn = eta != null && now > eta - 3 * HOUR && now < eta + 24 * HOUR;
  if (W.snow >= 1 && !isIn) add('snow', 34);
  if (isIn || W.coming >= 0.5) add('snow', 40, { key: 'south' });
  if (W.gust >= 35) add('wind', 24);
  for (let i = 0; i < Math.min(3, W.cams || 0); i += 1) add('cameras', 26, { key: String(i), cam: i });
  if (!out.length) out.push({ id: 'radar', part: 'radar', secs: 46 / pace });
  return out;
}
/** The one after `id` in a round that may have changed since. `was` is the round it was in. */
export function after(list, id, was = []) {
  const at = list.findIndex((p) => p.id === id);
  if (at >= 0) return list[(at + 1) % list.length];
  for (let i = was.findIndex((p) => p.id === id) + 1; i > 0 && i < was.length; i += 1) { const p = list.find((x) => x.id === was[i].id); if (p) return p; }
  return list[0];
}

const over = (type, x, y, hang, more) => ({ type, on: true, x, y, hang, s: 1, in: 'all', entrance: 'fade', ...more });
const HM = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' }), DHM = new Intl.DateTimeFormat('en-GB', { weekday: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
/** What stands on the stream during one part: { scene, slots, map, over, read }. The numbers are read at that moment. */
export function made(p, W, since) {
  const now = W.now ?? nowMs(), S = W.storm, here = S ? stormAt(S.track, now) : null, name = S?.name || '', play = (from, to, speed = 1) => ({ mode: 'play', from, to, speed, since }), layers = { radar: true, lightning: true, warnings: false, names: true, storm: !!here, isobars: false, snow: false, models: false, roads: false };
  const say = (title, text) => ({ words: over('headline', 3, 91.5, 'bl', { title, text, s: 0.8 }) }), side = (type, more) => (W.two ? {} : { side: over(type, 97, 50, 'cr', more) }), room = (px) => (W.two ? 110 : px);      // (with two monitors the numbers are on the other one)
  const eta = S ? reachesUk(S.track) : null, eta2 = eta == null ? 'forecast to miss the UK' : eta > now + 36e5 ? `reaches the UK ${DHM.format(Math.round(eta / 36e5) * 36e5)}` : eta > now - 36e5 ? 'reaching the UK now' : 'has reached the UK';
  const path = S ? S.track.filter((t) => t.ms >= now - 6 * HOUR && t.ms <= now + 66 * HOUR).map((t) => [t.lat, t.lon]) : [];
  const storm = (map, o) => ({ scene: 'storm', slots: { 0: { type: 'storm' } }, map: { layers, ...map }, over: o }), radar = (map, o, read = null) => ({ scene: 'radar', slots: { 0: { type: 'radar' } }, map: { base: 'dark', layers, ...map }, over: o, read });
  switch (p.part) {
    case 'now': return storm({ view: { storm: null }, time: play(-360, 0, 1.6) }, { ...say(`${name}, live`, here ? `${Math.round(here.hpa)} hPa at ${HM.format(now)}, ${eta2}` : ''), ...(W.two ? {} : { side: over('storm', 97.5, 5, 'tr') }) });
    case 'ahead': return storm({ view: { storm: viewOf(path, { right: 160, bottom: 260 }) }, time: play(0, 540, 1) }, { ...say(`Where ${name} goes next`, `${eta2[0].toUpperCase()}${eta2.slice(1)}`) });
    case 'models': return storm({ view: { storm: viewOf(path, { right: room(640), bottom: 240 }) }, time: { mode: 'live' }, layers: { ...layers, models: true } }, { ...say('Every model’s track', `${W.models} forecasts of the same storm`), ...side('models') });
    case 'near': return radar({ view: { radar: [here.lat, here.lon, 7] }, time: play(-120, 0, 1), layers: { ...layers, isobars: true } }, { ...say(`${name} on the radar`, here ? `${Math.round(here.hpa)} hPa, ${eta2}` : ''), ...side('storm') });
    case 'warnings': return radar({ view: { radar: W.views?.[p.key] || UK }, time: { mode: 'live' }, layers: { ...layers, warnings: true, storm: false } }, {}, p.key);
    case 'lightning': return radar({ view: { radar: W.views?.lightning || UK }, time: { mode: 'live' }, layers }, { ...say('Lightning now', 'Every strike of the last hour, the newest in white'), ...side('strikes') });
    case 'snowrisk': { const near = p.key === 'part', by = W.odds?.days ? `on ${W.odds.days}` : W.odds?.until ? `until ${DHM.format(W.odds.until)}` : 'over the next 24 hours'; return radar({ view: { radar: near ? viewOf(PART, { left: 70, right: room(620), top: 110, bottom: 190 }) : viewOf([[50, -7.8], [59.2, 1.8]], { left: 120, right: room(620), top: 90, bottom: 120 }) }, time: { mode: 'live' }, layers: { ...layers, radar: false, lightning: false, storm: false, risk: true } }, { ...say(W.odds?.days ? 'Chance of 1 cm of snow or more' : 'Chance of snow', near ? `The Midlands, the south and Wales, ${by}` : `Across the UK, ${by}`), ...side('odds', { area: AREAS[near ? 1 : 0] }) }); }
    case 'snow': if (p.key === 'south') return radar({ view: { radar: viewOf(PART, { left: 70, right: room(560), top: 110, bottom: 190 }) }, time: play(0, 540, 1), layers: { ...layers, snow: true } }, { ...say(name ? `Snow from ${name}` : 'Snow on the ground', 'Wales, the Midlands and southern England, over the next hours'), ...side('snow', { area: AREAS[1] }) });
      return radar({ view: { radar: W.views?.snow || UK }, time: play(0, 540, 0.8), layers: { ...layers, radar: true, snow: true, storm: false } }, { ...say('Snow on the ground', 'Now, and over the next hours'), ...side('snow', { view: W.views?.snow || null }) });
    case 'wind': return radar({ view: { radar: UK }, time: { mode: 'live' }, layers: { ...layers, isobars: !!here } }, { ...say('The strongest winds now', 'Gusts in the largest cities'), ...side('windiest') });
    case 'cameras': return { scene: `cam${p.cam}`, slots: { 0: { type: 'camera', device: W.devices?.[p.cam] || null } }, map: null, over: {} };
    default: return radar({ view: { radar: UK }, time: play(-180, 540, 1) }, { ...say('Radar and forecast', 'The last three hours, then the hours ahead') });
  }
}
/** The weather that brings a part on, where its matter is that weather; the others are glided to. */
export const crossOf = (part, how) => (how === 'smooth' ? null : { snow: 'flakes', lightning: 'strike', wind: 'gust' }[part] || null);
export const nameOf = (p) => (p ? (p.part === 'warnings' && 'Weather warning') || PARTS.find(([k]) => k === p.part)?.[1] || '' : '');
/* the camera over the map in the away mode: smaller, and from the lower left, where the words and the keys stand, to where the part's own map has sea: over the
   Atlantic when it is the whole UK, in the lower middle when it is closer or the storm's */
const LOW = ['now', 'ahead', 'models', 'snow'], dock = (o, p) => ({ mid: true, ...(p.part === 'warnings' || o.x >= 40 || o.y <= 45 ? {} : LOW.includes(p.part) || p.key === 'part' ? { x: 53, y: 91.5, hang: 'bc' } : { x: 4, y: 41, hang: 'cl' }) });
/** The show as it stands while the away mode runs one part: the user's own is left as it is, for when they are back. A change has three steps, `phase`:
    leave (the cards of the old part go), move (the camera, or one scene into the next) and say (the new cards come, and the time starts to run). */
export function awayShow(show, p, W, cut, since, { phase = 'say', next = null, ends = 0 } = {}) {
  const m = made(p, W, since), id = `away-${m.scene}${p.side || ''}`, says = phase === 'say', keep = Object.fromEntries(Object.entries(show.over || {}).filter(([, o]) => o && ['logo', 'live', 'clock', 'frame', 'qr', 'social', 'cam'].includes(o.type)).map(([k, o]) => [k, { ...o, in: 'all', ...(o.type === 'cam' ? dock(o, p) : {}) }]));
  const laid = says ? Object.fromEntries(Object.entries(m.over).map(([k, o]) => [`away-${p.part}-${k}`, { ...o, entrance: k === 'side' ? 'come2' : 'come1' }])) : {};
  return { ...show, live: id, cut, phase, trans: { pick: p.cross || 'glide', speed: 1 }, scenes: { ...show.scenes, [id]: { name: '', layout: 'full', slots: m.slots } }, order: [...(show.order || []), id], tool: null, draw: {}, aim: null, read: (says && m.read) || null,
    map: m.map ? { ...show.map, stamp: true, ...m.map, layers: { ...m.map.layers }, view: { ...show.map?.view, ...m.map.view } } : show.map,
    over: { ...keep, ...laid, 'away-ticker': over('ticker', 0, 100, 'bl', { tag: 'Latest', auto: true, text: '', entrance: 'slide', next: nameOf(next), from: since, ends }) } };
}

/** Whether a view of a full map (its middle and zoom, 1920 by 1080) has a place in it. */
export const sees = ([la, lo, z], lat, lon) => { const deg = 360 / (256 * 2 ** z); return Math.abs(lon - lo) < 940 * deg && Math.abs(lat - la) < 520 * deg * Math.cos((la * Math.PI) / 180); };

/** Up to this many hours ahead the snow on the ground is shown. */
export const AHEAD = 16;
/** The run whose snow is shown at a moment, of its runs, the newest first. */
export function pickRun(runs, now) {
  const whole = runs.filter((r) => r.complete !== false && r.steps?.length > 6 && Date.parse(r.run) <= now), far = runs.find((r) => r.steps?.length > 6 && Date.parse(r.run) <= now && Date.parse(r.run) + r.steps.at(-1) * HOUR >= now + AHEAD * HOUR);      // (one still coming in will do, once it reaches far enough)
  return far && (!whole[0] || Date.parse(whole[0].run) - Date.parse(far.run) <= 4 * HOUR) ? far : whole[0] || runs[0];
}
