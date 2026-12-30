/* A followed storm's numbers (30 Dec 2026, components/modeldata/StormTracker.jsx): where it is at a moment, which way it goes, how far from the UK, and what is in the
   server's pictures of what is falling. Plain functions, so that they can be tested (server/stormTracker.test.js). */

const RAD = Math.PI / 180;
export const km = (a, b) => {
  const s = Math.sin(((b.lat - a.lat) * RAD) / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(((b.lon - a.lon) * RAD) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(s)));
};
export const miles = (d) => d / 1.609344;

/** The storm at a moment, on the straight way between two hours of its track; null outside it. */
export function stormAt(track, ms) {
  if (!track?.length || ms < track[0].ms || ms > track.at(-1).ms) return null;
  let k = track.findLastIndex((p) => p.ms <= ms);
  if (k === track.length - 1) return track[k];
  const a = track[k], b = track[k + 1], w = (ms - a.ms) / (b.ms - a.ms), mix = (q) => (a[q] == null || b[q] == null ? a[q] ?? b[q] : a[q] + (b[q] - a[q]) * w);
  return { ms, lat: mix('lat'), lon: mix('lon'), hpa: mix('hpa'), gust: mix('gust') };
}

const POINTS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
/** Its way over the three hours round a moment: { toward, kmh }; null where the track is too short. */
export function motion(track, ms, span = 1.5 * 36e5) {
  const a = stormAt(track, Math.max(ms - span, track[0].ms)), b = stormAt(track, Math.min(ms + span, track.at(-1).ms));
  if (!a || !b || b.ms - a.ms < 36e5) return null;
  const y = Math.sin((b.lon - a.lon) * RAD) * Math.cos(b.lat * RAD);
  const x = Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) - Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos((b.lon - a.lon) * RAD);
  return { toward: POINTS[Math.round(((Math.atan2(y, x) / RAD + 360) % 360) / 45) % 8], kmh: km(a, b) / ((b.ms - a.ms) / 36e5) };
}
/** How its pressure changes over the next six hours, in hPa; null at the end of the track. */
export function change(track, ms, span = 6 * 36e5) {
  const a = stormAt(track, ms), b = stormAt(track, ms + span);
  return a && b ? Math.round(b.hpa) - Math.round(a.hpa) : null;
}

/* the edge of the UK and a few places inside it, close enough together for a distance to the nearest ten miles */
const UK = [[49.9, -6.3], [50.07, -5.7], [50.2, -4.2], [50.3, -3.6], [50.55, -2.45], [50.6, -1.3], [50.75, 0.2], [51.13, 1.35], [51.7, 1], [52.5, 1.75], [52.95, 0.8], [53.4, 0.3], [54.1, -0.1], [54.6, -1],
  [55.4, -1.6], [56, -2.6], [56.3, -2.6], [57.2, -2.05], [57.65, -1.85], [57.7, -3.4], [58.6, -3.1], [59, -3], [60.3, -1.3], [60.8, -0.9], [58.6, -5], [58.2, -6.4], [57.6, -7.5], [56.9, -7.5], [57.3, -6.5],
  [56.5, -6.8], [55.8, -6.4], [55.3, -5.8], [55.2, -6.6], [55, -7.4], [54.45, -8.1], [54.2, -7.6], [54.3, -5.5], [54.6, -4.9], [54.1, -4.6], [53.9, -3], [53.3, -4.65], [52.8, -4.6], [51.9, -5.3], [51.6, -4.3],
  [51.4, -3.4], [51, -4.4], [50.5, -5], [51.5, -1], [52.5, -1.5], [52.3, -3.2], [53.5, -1.6], [55, -3], [56.5, -4.5], [57.5, -4.8], [51, -2.5], [52.4, -0.2], [54.4, -2.5]].map(([lat, lon]) => ({ lat, lon }));
export const toUk = (p) => Math.min(...UK.map((q) => km(p, q)));
/** When its centre is nearest to a place: { ms, km }. */
export function nearest(track, place) {
  let best = null;
  for (let ms = track[0].ms; ms <= track.at(-1).ms; ms += 9e5) { const d = km(stormAt(track, ms), place); if (!best || d < best.km) best = { ms, km: d }; }
  return best;
}
/** When its centre first comes within 25 miles of the UK, or null. */
export function reachesUk(track) {
  for (let ms = track[0].ms; ms <= track.at(-1).ms; ms += 9e5) if (miles(toUk(stormAt(track, ms))) < 25) return ms;
  return null;
}
/** A distance as it is said: to the mile when near, to the ten when far. */
export const round = (d) => (d < 20 ? Math.round(d) : d < 100 ? Math.round(d / 5) * 5 : Math.round(d / 10) * 10);

/** The steps of the time bar: every picture of the last `past` hours, then an hour at a time to where the isobars end. */
export function steps(frames, track, now, past = 6) {
  const f = (frames || []).filter((x) => x.ms > now - past * 36e5), end = f.at(-1)?.ms ?? now;
  const ahead = (track || []).filter((p) => p.lines && p.ms > Math.max(end, now)).map((p) => ({ ms: p.ms, kind: 'ahead' }));
  return [...f.map((x) => ({ ...x, kind: 'seen' })), ...ahead];
}
/** The isobars nearest to a moment: the hour's stamp and what they were made from. */
export function linesAt(track, ms) {
  let best = null;
  for (const p of track || []) if (p.lines && (!best || Math.abs(p.ms - ms) < Math.abs(best.ms - ms))) best = p;
  return best && Math.abs(best.ms - ms) <= 36e5 ? { stamp: `${new Date(best.ms).toISOString().slice(0, 13).replace(/-/g, '')}Z`, of: best.lines } : null;
}
export const stampOf = (ms) => new Date(ms).toISOString().slice(0, 16).replace(/[-:]/g, '');
