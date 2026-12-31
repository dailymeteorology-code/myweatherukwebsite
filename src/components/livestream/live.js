/* The live weather the stream's pieces show, each fetched once however many show it (30 Dec 2026). */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { classify, skyNow, sunElevation, windyOf } from '@/lib/ukvLocation';
import { useNowAt } from '@/lib/location/nowAt';
import { reachesUk, stormAt, motion, change, toUk, miles } from '@/lib/stormTracker';
import { radarFrames, wantsBetween } from '@/lib/radarTimeline';
import { COLOURS } from '@/components/modeldata/StormModels';
import { nowMs, onClock, onNews } from './clock';

/* a feed: asked for while anything shows it, kept, asked again every `ms` */
function feed(url, ms, shape = (j) => j, news = null) {
  let snap = null, timer = null, off2 = null; const subs = new Set();
  const go = async () => { try { const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(25e3) }); if (r.ok) { snap = shape(await r.json()); subs.forEach((f) => f()); } } catch { /* the last answer stays */ } };
  const on = (f) => { subs.add(f); if (!timer) { go(); timer = setInterval(go, ms); off2 = news && onNews(news, go); } return () => { subs.delete(f); if (!subs.size) { clearInterval(timer); timer = null; off2?.(); off2 = null; } }; };
  const off = () => () => {};
  return (wants = true) => useSyncExternalStore(wants ? on : off, () => (wants ? snap : null));
}
const at = (x) => ({ ...x, ms: Date.parse(x.t) });
export const useStrikes = feed('/api/lightning/summary?uk=all', 20e3, (j) => (j.regions?.uk ? { ...j.regions.uk, from: j.binStart, mins: j.binMinutes } : null));
export const useRadarList = feed('/api/location/radar', 60e3, (j) => radarFrames(j, 'scope=uk', '&km=1').filter((f) => f.kind !== 'between' || wantsBetween()), 'radar');
const shorts = { ec: 'ECMWF', aifs: 'ECMWF AIFS', mo: 'Met Office', gfs: 'GFS', aigfs: 'AIGFS', icon: 'ICON', arpege: 'ARPEGE', gdps: 'GDPS', mwuk: 'MWUK' };
/* the newest track of every model, with how far each has been from the storm so far, the most accurate first */
export const useTracks = feed('/api/storm-tracker/models', 180e3, (j) => {
  const far = Object.fromEntries((j.score?.rows || []).map((r) => [r.id, r.km]));
  return j.models.filter((m) => m.runs?.length).map((m) => { const r = m.runs.reduce((a, b) => (Date.parse(b.run) > Date.parse(a.run) ? b : a)); return { id: m.id, name: shorts[m.id] || m.name, colour: COLOURS[m.id] || '#fff', off: far[m.id] == null ? null : Math.round(miles(far[m.id])), run: Date.parse(r.run), points: r.points.map(([t, lat, lon, hpa]) => ({ ms: Date.parse(t), lat, lon, hpa })) }; })
    .sort((a, b) => (a.off ?? 1e9) - (b.off ?? 1e9));
}, 'tracks');
/* the moment the map on show is at, for what stands beside it; null: now */
let air = null, leads = false, follows = false; const airs = new Set(), sky = typeof document !== 'undefined' && typeof BroadcastChannel === 'function' ? new BroadcastChannel('mwuk-live-air') : null;
const airIs = (ms) => { if (ms !== air) { air = ms; airs.forEach((f) => f()); } };
export const airAt = (ms) => { if (follows) return; leads = true; if (ms !== air) sky?.postMessage({ at: ms }); airIs(ms); };
/** The data screen goes by the time of the map on the other monitor, which is another window of this browser. */
export const followAir = () => { follows = true; sky?.postMessage('?'); };
/** The weather that takes the map from one scene to the next, frame by frame, so that the data screen has the same over it at the same moment. */
const seers = new Set(); export const tellWeather = (w) => sky?.postMessage({ weather: w }), onWeather = (f) => { seers.add(f); return () => seers.delete(f); };
if (sky) sky.onmessage = ({ data }) => { if (data === '?') { if (leads) sky.postMessage({ at: air }); } else if (follows && data) { if ('weather' in data) seers.forEach((f) => f(data.weather)); else airIs(data.at ?? null); } };
export const useAir = () => useSyncExternalStore((f) => { airs.add(f); return () => airs.delete(f); }, () => air);
export const useStormData = feed('/api/storm-tracker', 60e3, (j) => ({ ...j, track: j.track?.map(at), frames: j.frames?.map(at) }), 'storm');

export function useClock(ms = 1000) {
  const [now, set] = useState(() => nowMs());
  useEffect(() => { let t; const go = () => { set(nowMs()); t = setTimeout(go, ms - (nowMs() % ms) + 5); }; t = setTimeout(go, ms - (nowMs() % ms) + 5); const un = onClock(() => { clearTimeout(t); go(); }); return () => { un(); clearTimeout(t); }; }, [ms]);
  return now;
}
/** The storm now, in the numbers people ask for; null while there is none to follow. */
export function useStorm() {
  const d = useStormData(), now = useClock(60e3);
  return useMemo(() => {
    if (!d?.track?.length || d.state === 'over') return null;
    const here = stormAt(d.track, now);
    if (!here) return null;
    const go = motion(d.track, now), arrives = reachesUk(d.track);
    return { name: d.storm.name, here, go, change: change(d.track, now), away: miles(toUk(here)), arrives, gust: Math.max(...d.track.map((p) => p.gust || 0)), track: d.track, frames: d.frames };
  }, [d, now]);
}
export function skyOf(n, p) {
  if (!n || n.t2 == null) return null;
  const day = sunElevation(nowMs(), p.lat, p.lon) > -0.833, wx = skyNow(n, day);
  return { cond: classify(wx), day, windy: windyOf(wx), temp: Math.round(n.t2), feels: n.feels == null ? null : Math.round(n.feels), wind: Math.round(n.wind10 ?? 0), gust: Math.round(n.gust10 ?? 0), dir: n.wdir10 };
}
export function usePlaceNow(place) { const list = useMemo(() => (place?.lat != null ? [{ lat: place.lat, lon: place.lon }] : []), [place?.lat, place?.lon]); const [n] = useNowAt(list); return place ? skyOf(n, place) : null; }

export const CITIES = [['London', 51.507, -0.128], ['Birmingham', 52.48, -1.9], ['Manchester', 53.48, -2.24], ['Cardiff', 51.48, -3.18], ['Belfast', 54.6, -5.93], ['Edinburgh', 55.95, -3.19], ['Newcastle', 54.98, -1.61], ['Plymouth', 50.37, -4.14], ['Norwich', 52.63, 1.3], ['Inverness', 57.48, -4.22], ['Aberdeen', 57.15, -2.1], ['Leeds', 53.8, -1.55]].map(([name, lat, lon]) => ({ name, lat, lon }));
const NO = [];
export function useCities(wants = true) { const now = useNowAt(wants ? CITIES : NO); return useMemo(() => CITIES.map((c, i) => ({ ...c, now: skyOf(now[i], c) })).filter((c) => c.now), [now]); }

/* Luton stands for its part of the country, not Milton Keynes (31 Dec 2026, the user: "replace MK with Luton"), each town always with its own numbers */
const LEFT = new Set(['Milton Keynes', 'Bletchley', 'Wolverton', 'Newport Pagnell']);
let towns = null;
export function useTowns(wants = true) {
  const [t, set] = useState([]);
  useEffect(() => { if (!wants) return undefined; let on = true; towns ||= fetch('/geo/uk-ie-towns.json').then((r) => r.json()).then((j) => j.rows.filter((r) => !LEFT.has(r[0])).map(([name, lon, lat, n]) => ({ name, lon, lat, n }))).catch(() => { towns = null; return []; }); towns.then((x) => on && set(x)); return () => { on = false; }; }, [wants]);
  return t;
}
export function inside(ring, lat, lon) {
  let yes = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) { const [a, b] = ring[i], [c, d] = ring[j]; if (a > lat !== c > lat && lon < ((d - b) * (lat - a)) / (c - a) + b) yes = !yes; }
  return yes;
}
