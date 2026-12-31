/* The away mode at work (31 Dec 2026, the user: "add a mode where is just tracks storm Eric live and does stuff for me, so it is a mode for when I am away"):
   each window that shows the stream runs the round by itself, so it goes on with the panel closed and through the OBS link. What there is to show is looked at
   again at every step; the user's own scenes, overlays and map are not touched and are back the moment it is switched off. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useWarnings } from '@/hooks/useWarnings';
import { AHEAD, after, awayShow, crossOf, round, viewOf, wanted, warnKey } from './air';
import { moving } from './glide';
import { useCities, useClock, useStorm, useStrikes, useTowns, useTracks } from './live';
import { warnView } from './Read';
import { chanceAt, useFrost } from './frost';
import { inPart, ofUk } from './model';
import { snowAt, snowFrame, snowMix, useSnow } from './snow';
import { nowMs } from './clock';

export function useAway(show, cams, tellPart, two = false) {
  const on = !!show.away?.on, now = useClock(20e3), storm = useStorm(), tracks = useTracks(on), strikes = useStrikes(on), cities = useCities(on), snow = useSnow(on), frost = useFrost(on), towns = useTowns(on), { mergedActive, mergedUpcoming } = useWarnings({ poll: 45e3 });
  const warnings = useMemo(() => wanted([...mergedActive, ...mergedUpcoming], show.warn, now), [mergedActive, mergedUpcoming, show.warn, now]), [views, setViews] = useState({}), devices = Object.keys(cams || {}).filter((d) => cams[d]?.stream).sort();
  const keys = warnings.map(warnKey).join(), laid = Object.values(show.over || {}).some((o) => o?.type === 'cam' && o.on && (o.device === 'own' || devices.length > 0));
  useEffect(() => { if (!on) return undefined; let alive = true; warnings.forEach((w) => { const k = warnKey(w); if (!views[k] || views[k].cam !== laid || views[k].two !== two) warnView(w, laid, two).then((v) => { if (alive && v) setViews((s) => ({ ...s, [k]: Object.assign(v, { cam: laid, two }) })); }); }); return () => { alive = false; }; }, [on, keys, laid, two]); // eslint-disable-line react-hooks/exhaustive-deps
  /* where the lightning is: round the strikes of the last hour, asked for when there are some */
  const [bolts, setBolts] = useState(null), some = on && strikes?.lastHour > 0;
  useEffect(() => { if (!some) { setBolts(null); return undefined; } let alive = true; const go = () => { const n = nowMs(); fetch(`/api/lightning/strikes?from=${n - 36e5}&to=${n}&region=uk&uk=all`).then((r) => r.json()).then((j) => { const p = [], a = j.strikes || []; for (let i = 0; i + 3 < a.length; i += 4) p.push([a[i + 1], a[i + 2]]); if (alive && p.length) setBolts(viewOf(p, { left: 260, right: two ? 260 : 620, top: 220, bottom: 260, most: 7.6, least: 5.4 })); }).catch(() => {}); }; go(); const t = setInterval(go, 120e3); return () => { alive = false; clearInterval(t); }; }, [some, two]);
  const lying = useMemo(() => { const f = snowFrame(snow, now); return f ? towns.map((t) => [t.lat, t.lon, snowAt(f, t.lat, t.lon) ?? 0]).filter((t) => t[2] >= 0.5) : []; }, [snow, towns, now]);
  const odds = useMemo(() => { if (!frost) return null; let uk = 0, part2 = 0; for (const t of towns) { if (!ofUk(t)) continue; const c = chanceAt(frost, t.lat, t.lon)?.p || 0; uk = Math.max(uk, c); if (inPart(t.lat, t.lon)) part2 = Math.max(part2, c); } return { uk, part: part2, until: frost.until, days: frost.watch ? frost.days : null }; }, [frost, towns]);
  /* what is to come where the low comes in: the most new snow at a town of the Midlands, the south and Wales in the hours ahead, cm */
  const coming = useMemo(() => { const from = snowMix(snow, now), then = snow.frames.filter((f) => f.ms > now && f.ms <= now + (AHEAD + 1) * 36e5); return from && then.length ? Math.max(0, ...towns.filter((t) => inPart(t.lat, t.lon)).map((t) => Math.max(...then.map((f) => snowAt(f, t.lat, t.lon) ?? 0)) - (snowAt(from, t.lat, t.lon) ?? 0))) : 0; }, [snow, towns, now]);
  const W = { two, now, storm, odds, coming, models: tracks?.length || 0, warnings, strikes: strikes?.lastHour || 0, snow: Math.max(0, ...lying.map((t) => Math.round(t[2]))), gust: Math.max(0, ...cities.map((c) => c.now.gust || 0)), cams: devices.length, devices, views: { ...views, lightning: bolts, snow: lying.length ? viewOf(lying, { left: 220, right: two ? 220 : 700, top: 200, bottom: 260, most: 7.2, least: 5.75 }) : null } };
  const list = round(W, show.away?.skip, show.away?.pace), known = useRef({}); known.current = { W, list };
  /* a change goes in steps, one after the other: the old cards go, the camera moves, and only once all is still the new ones come and the time runs */
  const [part, setPart] = useState(null), was = useRef([]), side = useRef(''), how = show.away?.cross;
  const take = (q, n) => { const cross = n > 1 ? crossOf(q.part, how) : null; if (cross) side.current = side.current ? '' : '-b'; setPart({ ...q, cross, side: q.part === 'cameras' ? '' : side.current, n, phase: 'move', since: nowMs() + 6e4, ends: 0 }); };
  useEffect(() => { if (!on) { setPart(null); was.current = []; return undefined; } const t = setTimeout(() => { was.current = known.current.list; take(known.current.list[0], 1); }, 1500); return () => clearTimeout(t); }, [on]); // eslint-disable-line react-hooks/exhaustive-deps
  const n = part?.n, phase = part?.phase, leave = useRef(null); leave.current = () => setPart((p) => (p?.phase === 'say' ? { ...p, phase: 'leave' } : p));
  useEffect(() => {
    if (!n) return undefined;
    if (phase === 'leave') { const t = setTimeout(() => { const l = known.current.list, q = after(l, part.id, was.current); was.current = l; if (q.id === part.id) setPart({ ...part, phase: 'say', since: nowMs(), ends: nowMs() + part.secs * 1000 }); else take(q, n + 1); }, 620); return () => clearTimeout(t); }
    if (phase === 'say') { const t = setTimeout(() => leave.current(), part.secs * 1000); return () => clearTimeout(t); }
    const t0 = nowMs(), t = setInterval(() => { const d = nowMs() - t0; if (d < 1300 || (moving.size && d < 9000)) return; clearInterval(t); setPart((p) => ({ ...p, phase: 'say', since: nowMs(), ends: nowMs() + p.secs * 1000 })); }, 100);
    return () => clearInterval(t);
  }, [n, phase]); // eslint-disable-line react-hooks/exhaustive-deps
  /* "Next" on the panel */
  const next = Number(show.away?.next) || 0, had = useRef(next);
  useEffect(() => { if (next !== had.current) { had.current = next; leave.current(); } }, [next]);
  /* and for the data screen: which one, how far its change is, and what of the map is seen */
  useEffect(() => { tellPart?.(part ? { id: part.id, part: part.part, key: part.key || null, n: part.n, phase: part.phase, cross: part.cross || null, view: part.part === 'snow' && !part.key ? known.current.W.views.snow : null } : null); }, [part?.id, part?.n, part?.phase]); // eslint-disable-line react-hooks/exhaustive-deps
  /* the screen stays on */
  useEffect(() => { if (!on || !navigator.wakeLock) return undefined; let lock = null, alive = true; const get = () => { if (!document.hidden) navigator.wakeLock.request('screen').then((l) => { if (alive) lock = l; else l.release(); }).catch(() => {}); }; get(); document.addEventListener('visibilitychange', get); return () => { alive = false; document.removeEventListener('visibilitychange', get); lock?.release?.().catch(() => {}); }; }, [on]);
  if (!on || !part) return show;
  /* a part whose matter has gone meanwhile (the storm is over, a warning was withdrawn) gives way to the radar */
  const p = (['now', 'ahead', 'models', 'near'].includes(part.part) && !storm) || (part.part === 'warnings' && !warnings.some((w) => warnKey(w) === part.key)) ? { ...part, part: 'radar' } : part;
  return awayShow(show, p, W, (Number(show.cut) || 0) + part.n, part.since, { phase: part.phase, next: list.length > 1 ? after(list, part.id, was.current) : null, ends: part.ends });
}
