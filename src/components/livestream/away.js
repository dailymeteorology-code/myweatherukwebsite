/* The away mode at work (31 Dec 2026, the user: "add a mode where is just tracks storm Eric live and does stuff for me, so it is a mode for when I am away"):
   each window that shows the stream runs the round by itself, so it goes on with the panel closed and through the OBS link. What there is to show is looked at
   again at every step; the user's own scenes, overlays and map are not touched and are back the moment it is switched off. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useWarnings } from '@/hooks/useWarnings';
import { after, awayShow, round, viewOf, wanted, warnKey } from './air';
import { useCities, useClock, useStorm, useStrikes, useTowns, useTracks } from './live';
import { warnView } from './Read';
import { snowAt, snowFrame, useSnow } from './snow';

export function useAway(show, cams, tellPart) {
  const on = !!show.away?.on, now = useClock(20e3), storm = useStorm(), tracks = useTracks(on), strikes = useStrikes(on), cities = useCities(on), snow = useSnow(on), towns = useTowns(on), { mergedActive, mergedUpcoming } = useWarnings({ poll: 120e3 });
  const warnings = useMemo(() => wanted([...mergedActive, ...mergedUpcoming], show.warn, now), [mergedActive, mergedUpcoming, show.warn, now]), [views, setViews] = useState({}), devices = Object.keys(cams || {}).filter((d) => cams[d]?.stream).sort();
  const keys = warnings.map(warnKey).join();
  useEffect(() => { if (!on) return undefined; let alive = true; warnings.forEach((w) => { const k = warnKey(w); if (!views[k]) warnView(w).then((v) => { if (alive && v) setViews((s) => ({ ...s, [k]: v })); }); }); return () => { alive = false; }; }, [on, keys]); // eslint-disable-line react-hooks/exhaustive-deps
  /* where the lightning is: round the strikes of the last hour, asked for when there are some */
  const [bolts, setBolts] = useState(null), some = on && strikes?.lastHour > 0;
  useEffect(() => { if (!some) { setBolts(null); return undefined; } let alive = true; const go = () => { const n = Date.now(); fetch(`/api/lightning/strikes?from=${n - 36e5}&to=${n}&region=uk&uk=all`).then((r) => r.json()).then((j) => { const p = [], a = j.strikes || []; for (let i = 0; i + 3 < a.length; i += 4) p.push([a[i + 1], a[i + 2]]); if (alive && p.length) setBolts(viewOf(p, { left: 260, right: 620, top: 220, bottom: 260, most: 7.6, least: 5.4 })); }).catch(() => {}); }; go(); const t = setInterval(go, 120e3); return () => { alive = false; clearInterval(t); }; }, [some]);
  const lying = useMemo(() => { const f = snowFrame(snow, now); return f ? towns.map((t) => [t.lat, t.lon, snowAt(f, t.lat, t.lon) ?? 0]).filter((t) => t[2] >= 0.5) : []; }, [snow, towns, now]);
  const W = { now, storm, models: tracks?.length || 0, warnings, strikes: strikes?.lastHour || 0, snow: Math.max(0, ...lying.map((t) => Math.round(t[2]))), gust: Math.max(0, ...cities.map((c) => c.now.gust || 0)), cams: devices.length, devices, views: { ...views, lightning: bolts, snow: lying.length ? viewOf(lying, { left: 220, right: 700, top: 200, bottom: 260, most: 7.2, least: 5.75 }) : null } };
  const list = round(W, show.away?.skip, show.away?.pace), known = useRef({}); known.current = { W, list };
  const [part, setPart] = useState(null), cut = useRef(Number(show.cut) || 0), was = useRef([]), base = useRef({});
  /* on: from the start of the round. The first storm figures may take a moment: they are waited for a little */
  useEffect(() => { if (!on) { setPart(null); return undefined; } const t = setTimeout(() => setPart((p) => p || { ...known.current.list[0], n: 1, since: Date.now() }), 1500); return () => clearTimeout(t); }, [on]);
  const go = useRef(null); go.current = () => setPart((p) => { const l = known.current.list, q = after(l, p?.id, was.current); was.current = l; return { ...q, n: (p?.n || 0) + 1, since: Date.now() }; });
  useEffect(() => { if (!part) return undefined; if (!was.current.length) was.current = known.current.list; const t = setTimeout(() => go.current(), part.secs * 1000); return () => clearTimeout(t); }, [part?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  /* "Next" on the panel */
  const next = Number(show.away?.next) || 0, had = useRef(next);
  useEffect(() => { if (next !== had.current) { had.current = next; if (part) go.current(); } }, [next]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { tellPart?.(part?.part || null); }, [part?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  /* the screen stays on */
  useEffect(() => { if (!on || !navigator.wakeLock) return undefined; let lock = null, alive = true; const get = () => { if (!document.hidden) navigator.wakeLock.request('screen').then((l) => { if (alive) lock = l; else l.release(); }).catch(() => {}); }; get(); document.addEventListener('visibilitychange', get); return () => { alive = false; document.removeEventListener('visibilitychange', get); lock?.release?.().catch(() => {}); }; }, [on]);
  if (!on || !part) return show;
  const id = `${part.part.startsWith('cam') ? part.id : ['now', 'ahead', 'models'].includes(part.part) ? 'storm' : 'radar'}`;
  if (base.current.id !== id) { cut.current += 1; base.current = { id }; }
  /* a part whose matter has gone meanwhile (the storm is over, a warning was withdrawn) gives way to the radar */
  const p = (['now', 'ahead', 'models', 'near'].includes(part.part) && !storm) || (part.part === 'warnings' && !warnings.some((w) => warnKey(w) === part.key)) ? { ...part, part: 'radar' } : part;
  return awayShow(show, p, W, cut.current, part.since);
}
