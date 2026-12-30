/* Storm tools for Location Weather (15 Nov 2026, Phase C): lightning near the place, the heavy rain
   coming its way, the AI lightning warning, the kind of storms the atmosphere favours and their hail,
   and what changed since the last run. The server gives the facts (server/locationWeather.js
   /api/location/lightning, /storm, /changes; /api/aiw/check); this puts them in plain words. */
import { amountOf, hhmm, snowIn, ukDay, dayLabel } from '../ukvLocation.js';
import { when } from './situations.js';

export const fetchJson = async (url, signal) => {
  const res = await fetch(url, { signal, headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};
export const lightningNear = (lat, lon, signal) => fetchJson(`/api/location/lightning?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`, signal);
export const stormNear = (lat, lon, signal) => fetchJson(`/api/location/storm?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`, signal);
export const aiwCheck = (lat, lon, signal) => fetchJson(`/api/aiw/check?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`, signal);
export const runChanges = (lat, lon, signal) => fetchJson(`/api/location/changes?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`, signal);

const COMPASS8 = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
export const dir8 = (deg) => COMPASS8[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

/* ── lightning: [minutes ago, km, bearing] within 60 km in the last hour ── */
export function lightningSummary(l) {
  const s = l?.strikes || [];
  if (!s.length) return null;
  const recent = s.filter((x) => x[0] <= 15), before = s.filter((x) => x[0] > 15 && x[0] <= 30);
  const near = recent.reduce((a, b) => (!a || b[1] < a[1] ? b : a), null);
  const median = (xs) => { const v = xs.map((x) => x[1]).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };
  const m1 = median(recent), m2 = median(before);
  const trend = recent.length >= 3 && before.length >= 3 ? (m1 < m2 - 3 ? 'closer' : m1 > m2 + 3 ? 'away' : 'steady') : null;
  return { total: l.total ?? s.length, last: s[0], near, recent: recent.length, before: before.length, trend, danger: !!near && near[1] <= 10 };
}

/* ── the storms the atmosphere favours (CAPE: the energy for them; deep wind shear: how organised they
   get) and the hail they could bring: what the updraught can grow (its energy, and wind shear to keep it going: without that
   no large hail), less what melts on the way down from a high freezing level. In warm, moist air stones of 1 to 2 cm melt
   too, so over Singapore there is none to speak of, whatever the energy ── */
export function stormType(cape, shearKmh) {
  if (cape == null || cape < 100 || shearKmh == null) return null;
  const kt = shearKmh / 1.852;
  if (kt >= 40 && cape >= 500) return { type: 'Supercells possible', words: 'strong wind shear could organise storms into long-lived, rotating cells' };
  if (kt >= 20) return { type: 'Clusters or lines of storms', words: 'moderate wind shear: storms in clusters or lines that last longer' };
  return { type: 'Short-lived storms', words: 'weak wind shear: single storms that grow and die away within an hour' };
}
const HAIL = ['Small hail, under 0.4 inches', 'Hail 0.4 to 0.8 inches', 'Large hail, 0.8 to 1.6 inches, possible', 'Very large hail, over 1.6 inches, possible'];
/** `frz`: the freezing level in metres; where the forecast has none (abroad) the temperature `t2` stands in, at 6 °C a kilometre. */
export function hailSize(cape, shearKmh, frz, t2 = null) {
  if (cape == null || cape < 150) return null;
  const kt = (shearKmh ?? 0) / 1.852, level = frz ?? (t2 == null ? 0 : t2 / 0.006);
  const energy = (cape < 400 ? 0 : cape < 1000 ? 1 : cape < 2000 ? 2 : 3) + (kt >= 40 && cape >= 800 ? 1 : 0);
  const aloft = Math.min(energy, kt >= 40 ? 3 : kt >= 20 ? 2 : 1);
  return HAIL[aloft - (level > 4500 ? 2 : level > 3500 ? 1 : 0)] ?? null;
}

/* ── what changed: the newest run against the one before, here, from now. `days` are the page's own (shape): a line that
   would give a day another high, low or total than the page does is not said (its warmest hour may be over already), and
   what has fallen so far today counts in both. ── */
const runLabel = (iso) => `${String(new Date(iso).getUTCHours()).padStart(2, '0')}Z`;
export function changeWords(ch, U, days = []) {
  if (!ch?.now?.length || !ch?.before?.length) return null;
  const prev = runLabel(ch.prev.run), cur = runLabel(ch.cur.run);
  const ofPage = new Map(days.map((d) => [d.day, d]));
  const whole = (c) => Math.round(U.temp(c)), agrees = (page, c) => page == null || whole(page) === whole(c);
  const items = [];
  const wet = (h) => (h.precip ?? 0) >= (h.span > 1 ? 0.5 : 0.2);
  const a = ch.now.find(wet), b = ch.before.find(wet);
  if (a && b && Math.abs(a.t - b.t) >= 2 * 36e5) items.push(`Rain now from about ${when(a.t)}, ${a.t > b.t ? 'later' : 'sooner'} than the ${prev} run's ${hhmm(b.t)}`);
  else if (a && !b) items.push(`Rain now in the forecast from about ${when(a.t)}; the ${prev} run had it dry`);
  else if (!a && b) items.push(`The rain the ${prev} run had from about ${when(b.t)} is no longer in the forecast`);
  /* the days' rain as the page adds it up; nothing is said of it where only one of the two runs has the amounts for that */
  const alike = ch.now.some((h) => h.amount != null) === ch.before.some((h) => h.amount != null);
  const byDay = (xs) => { const m = new Map(); for (const h of xs) { const d = ukDay(h.t); if (!m.has(d)) m.set(d, []); m.get(d).push(h); } return m; };
  const A = byDay(ch.now), B = byDay(ch.before);
  const deg = (c) => `${Math.round(U.temp(c))}${U.tempUnit}`;
  for (const [d, ha] of A) {
    const hb = B.get(d);
    if (!hb || ha.length < 6 || hb.length < 6) continue;
    const label = dayLabel(d), page = ofPage.get(d), soFar = page?.rainSoFar ?? 0;
    const max = (xs, k) => Math.max(...xs.map((h) => h[k] ?? -99));
    /* a step of several hours has its own highest and lowest, as on the page */
    const warmest = (xs) => Math.max(...xs.map((h) => Math.max(h.t2 ?? -99, h.span > 1 ? h.hi ?? -99 : -99)));
    const coldest = (xs) => Math.min(...xs.map((h) => Math.min(h.t2 ?? 99, h.span > 1 ? h.lo ?? 99 : 99)));
    const sum = (xs, of) => xs.reduce((s, h) => s + (of(h) ?? 0), 0);
    const hiA = warmest(ha), hiB = warmest(hb), loA = coldest(ha), loB = coldest(hb);
    if (Math.abs(hiA - hiB) >= 2 && agrees(page?.hi, hiA)) items.push(`${label}: ${hiA > hiB ? 'warmer' : 'colder'}, a high of ${deg(hiA)}, not ${deg(hiB)}`);
    else if (Math.abs(loA - loB) >= 2 && agrees(page?.lo, loA)) items.push(`${label}: ${loA > loB ? 'milder' : 'colder'} at its coldest, ${deg(loA)}, not ${deg(loB)}`);
    const rA = soFar + sum(ha, amountOf), rB = soFar + sum(hb, amountOf);
    if (alike && Math.abs(rA - rB) >= 4 && Math.max(rA, rB) >= 1.5 * Math.min(rA, rB) + 1) items.push(`${label}: ${rA > rB ? 'wetter' : 'drier'}, ${U.fmtRain(rA, 0)} of rain, not ${U.fmtRain(rB, 0)}`);
    const gA = max(ha, 'gust'), gB = max(hb, 'gust');
    if (Math.abs(gA - gB) >= 10) items.push(`${label}: ${gA > gB ? 'windier' : 'less windy'}, gusts to ${U.fmtWind(gA)}, not ${U.fmtWind(gB)}`);
    const sA = sum(ha, snowIn), sB = sum(hb, snowIn);
    if (alike && (sA >= 1) !== (sB >= 1)) items.push(sA >= 1 ? `${label}: snow now in the forecast` : `${label}: the snow the ${prev} run had is gone`);
  }
  return { model: ch.model || 'UKV', prev, cur, items: items.slice(0, 5) };
}
export { when };
