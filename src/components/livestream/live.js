/* The live weather the stream's pieces show, each fetched once however many show it (30 Dec 2026). */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { classify, skyNow, sunElevation, windyOf } from '@/lib/ukvLocation';
import { useNowAt } from '@/lib/location/nowAt';
import { reachesUk, stormAt, motion, change, toUk, miles } from '@/lib/stormTracker';

/* a feed: asked for while anything shows it, kept, asked again every `ms` */
function feed(url, ms, shape = (j) => j) {
  let snap = null, timer = null; const subs = new Set();
  const go = async () => { try { const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(25e3) }); if (r.ok) { snap = shape(await r.json()); subs.forEach((f) => f()); } } catch { /* the last answer stays */ } };
  const on = (f) => { subs.add(f); if (!timer) { go(); timer = setInterval(go, ms); } return () => { subs.delete(f); if (!subs.size) { clearInterval(timer); timer = null; } }; };
  return () => useSyncExternalStore(on, () => snap);
}
const at = (x) => ({ ...x, ms: Date.parse(x.t) });
export const useStrikes = feed('/api/lightning/summary?uk=all', 20e3, (j) => j.regions?.uk || null);
export const useStormData = feed('/api/storm-tracker', 60e3, (j) => ({ ...j, track: j.track?.map(at), frames: j.frames?.map(at) }));

export function useClock(ms = 1000) {
  const [now, set] = useState(() => Date.now());
  useEffect(() => { let t; const go = () => { set(Date.now()); t = setTimeout(go, ms - (Date.now() % ms) + 5); }; t = setTimeout(go, ms - (Date.now() % ms) + 5); return () => clearTimeout(t); }, [ms]);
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
  const day = sunElevation(Date.now(), p.lat, p.lon) > -0.833, wx = skyNow(n, day);
  return { cond: classify(wx), day, windy: windyOf(wx), temp: Math.round(n.t2), feels: n.feels == null ? null : Math.round(n.feels), wind: Math.round(n.wind10 ?? 0), gust: Math.round(n.gust10 ?? 0), dir: n.wdir10 };
}
export function usePlaceNow(place) { const list = useMemo(() => (place?.lat != null ? [{ lat: place.lat, lon: place.lon }] : []), [place?.lat, place?.lon]); const [n] = useNowAt(list); return place ? skyOf(n, place) : null; }

export const CITIES = [['London', 51.507, -0.128], ['Birmingham', 52.48, -1.9], ['Manchester', 53.48, -2.24], ['Cardiff', 51.48, -3.18], ['Belfast', 54.6, -5.93], ['Edinburgh', 55.95, -3.19], ['Newcastle', 54.98, -1.61], ['Plymouth', 50.37, -4.14], ['Norwich', 52.63, 1.3], ['Inverness', 57.48, -4.22], ['Aberdeen', 57.15, -2.1], ['Leeds', 53.8, -1.55]].map(([name, lat, lon]) => ({ name, lat, lon }));
export function useCities() { const now = useNowAt(CITIES); return useMemo(() => CITIES.map((c, i) => ({ ...c, now: skyOf(now[i], c) })).filter((c) => c.now), [now]); }

let towns = null;
export function useTowns() {
  const [t, set] = useState([]);
  useEffect(() => { let on = true; towns ||= fetch('/geo/uk-ie-towns.json').then((r) => r.json()).then((j) => j.rows.map(([name, lon, lat, n]) => ({ name, lon, lat, n }))).catch(() => { towns = null; return []; }); towns.then((x) => on && set(x)); return () => { on = false; }; }, []);
  return t;
}
export function inside(ring, lat, lon) {
  let yes = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) { const [a, b] = ring[i], [c, d] = ring[j]; if (a > lat !== c > lat && lon < ((d - b) * (lat - a)) / (c - a) + b) yes = !yes; }
  return yes;
}
