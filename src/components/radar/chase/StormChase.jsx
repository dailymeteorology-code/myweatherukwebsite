/* ════════════════════════════════════════════════════════════════════════════
   Storm chase mode on the Radar (10 Dec 2026, the 1.10 update; the user: "introduce storm chasing mode onto the
   radar where the person is zoomed in, they choose the location they want to go to and it actually has
   navigation, with real time traffic and real time narration, make sure everything works perfectly and is
   accurate").

   Drawn over RadarScreen's own map (it is handed the Leaflet map and the radar frames). The map follows you,
   zoomed in, with Recentre when you move it yourself. Pick where to go by searching (the site's own place search,
   /api/location/search) or by pressing and holding the map. The route comes from TomTom with live traffic
   (server/stormChase.js), drawn over the radar in the traffic's colours, with the time, distance and delay, the
   next turn in large type, a new route when you leave it, and the traffic refreshed every five minutes.

   The storms (lib/chaseStorm): the nearest heavy rain and lightning to you, which way and how fast the rain is
   moving (from the last 30 minutes of radar), whether the route ahead runs into heavy rain, possible hail or
   lightning in the next hour and when, and Met Office and MyWeatherUK lightning warnings on the route. A voice
   (lib/chaseNarrator) says the turns, the traffic and the storms that matter, and can be muted.

   With no TomTom key on the server the storms and the map still work, and directions say "Navigation isn't
   switched on yet". Nothing here stops a touch from reaching the map (Leaflet listens on the document).
   ════════════════════════════════════════════════════════════════════════════ */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  ArrowUp, ArrowUpLeft, ArrowUpRight, CornerUpLeft, CornerUpRight, Undo2, RotateCw, RotateCcw, Flag, Ship, Merge,
  Navigation2, LocateFixed, Volume2, VolumeX, TrafficCone, Search, X, Loader2, CloudLightning, CloudHail, CloudRain, TriangleAlert, ChevronDown, ChevronUp,
} from 'lucide-react';
import { laea, laeaInverse } from '@/lib/ukRadar';
import { base44 } from '@/api/base44Client';
import { pointInGeometry } from '@/lib/locationWarnings';
import { createNarrator } from '@/lib/chaseNarrator';
import {
  bearing, compass, SHORT, createTracker, prepareRoute, distText, durText, durSpoken, distSpoken, metres, routeAhead, sameWay,
  trafficSpeech, trafficAhead, pointAt, destination, snap,
} from '@/lib/chaseNav';
import { assess, trackMotion, motionText, heavyWord, HORIZON_S } from '@/lib/chaseStorm';
import './storm-chase.css';

const proj = Object.assign((lon, lat) => laea(lon, lat), { inverse: laeaInverse });
const DEV = import.meta.env.DEV;
const hhmm = (ms) => new Date(ms).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' });
const store = {
  get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* blocked */ } },
};
const CHASE_ZOOM = 11;
const REFRESH_MS = 5 * 60e3;                 // live traffic: the route asked for again this often while driving
const SEVERITY_RANK = { Yellow: 1, Amber: 2, Red: 3 };
const TRAFFIC_COLOUR = ['#f5b301', '#f5b301', '#ff7a1a', '#e5322d', '#7a0a0a'];   // by TomTom's magnitudeOfDelay
const kmText = (km) => (km < 1 ? 'under 1 km' : `${Math.round(km)} km`);
const minsText = (s) => (s < 90 ? 'now' : `${Math.round(s / 60)} min`);

/* the turn's picture: TomTom's manoeuvre codes */
function TurnIcon({ m }) {
  const I = {
    TURN_LEFT: CornerUpLeft, SHARP_LEFT: CornerUpLeft, TURN_RIGHT: CornerUpRight, SHARP_RIGHT: CornerUpRight,
    KEEP_LEFT: ArrowUpLeft, BEAR_LEFT: ArrowUpLeft, MOTORWAY_EXIT_LEFT: ArrowUpLeft, KEEP_RIGHT: ArrowUpRight, BEAR_RIGHT: ArrowUpRight,
    MOTORWAY_EXIT_RIGHT: ArrowUpRight, TAKE_EXIT: ArrowUpLeft, MAKE_UTURN: Undo2, TRY_MAKE_UTURN: Undo2,
    ROUNDABOUT_RIGHT: RotateCw, ROUNDABOUT_LEFT: RotateCw, ROUNDABOUT_CROSS: RotateCw, ROUNDABOUT_BACK: RotateCcw,
    ARRIVE: Flag, ARRIVE_LEFT: Flag, ARRIVE_RIGHT: Flag, WAYPOINT_REACHED: Flag, TAKE_FERRY: Ship,
    ENTER_MOTORWAY: Merge, ENTER_FREEWAY: Merge, ENTER_HIGHWAY: Merge, ENTRANCE_RAMP: Merge,
  }[m] || ArrowUp;
  return <I aria-hidden="true" />;
}

export default function StormChase({ map, frames, isDark, onEnd }) {
  /* ── what the server can do ── */
  const [status, setStatus] = useState(null);           // { navigation, traffic, incidents }
  useEffect(() => {
    let alive = true;
    fetch('/api/chase/status').then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((j) => { if (alive) setStatus(j || { navigation: false }); });
    return () => { alive = false; };
  }, []);
  const navOn = !!status?.navigation;

  const [safetyOk, setSafetyOk] = useState(() => store.get('mwuk_chase_safety', '') === '1');
  const [muted, setMuted] = useState(() => store.get('mwuk_chase_muted', '') === '1');
  const [trafficOn, setTrafficOn] = useState(() => store.get('mwuk_chase_traffic', '1') === '1');
  const [stormOpen, setStormOpen] = useState(false);
  const [lastLine, setLastLine] = useState(null);       // what was last said, on screen too
  const narr = useMemo(() => createNarrator({ onLine: (l) => setLastLine(l) }), []);
  useEffect(() => { narr.setMuted(muted); store.set('mwuk_chase_muted', muted ? '1' : '0'); }, [muted, narr]);
  useEffect(() => { store.set('mwuk_chase_traffic', trafficOn ? '1' : '0'); }, [trafficOn]);
  useEffect(() => () => narr.stop(), [narr]);

  /* ── the screen kept awake while the mode is on (where the phone can) ── */
  useEffect(() => {
    let lock = null, alive = true;
    const get = async () => { try { if (alive && document.visibilityState === 'visible' && navigator.wakeLock) lock = await navigator.wakeLock.request('screen'); } catch { /* refused */ } };
    get();
    const back = () => { if (document.visibilityState === 'visible') get(); };
    document.addEventListener('visibilitychange', back);
    return () => { alive = false; document.removeEventListener('visibilitychange', back); lock?.release?.().catch(() => {}); };
  }, []);

  /* ── where you are ── */
  const [fix, setFix] = useState(null);                 // { lat, lon, accuracy, speed, heading, t }
  const [geoErr, setGeoErr] = useState(null);
  const fixRef = useRef(null);
  const onFixRef = useRef(() => {});
  const sim = DEV ? new URLSearchParams(window.location.search).get('chaseSim') : null;
  useEffect(() => {
    if (sim) return undefined;                          // the development drive feeds the positions
    if (!navigator.geolocation) { setGeoErr('This device cannot share where it is.'); return undefined; }
    let last = null;
    const id = navigator.geolocation.watchPosition((p) => {
      const c = p.coords, here = [c.latitude, c.longitude], t = p.timestamp || Date.now();
      let speed = Number.isFinite(c.speed) && c.speed >= 0 ? c.speed : null;
      let heading = Number.isFinite(c.heading) && (speed == null || speed > 1) ? c.heading : null;
      if (last && metres(last.p, here) > 8) {
        if (heading == null) heading = bearing(last.p, here);
        if (speed == null) speed = metres(last.p, here) / Math.max(1, (t - last.t) / 1000);
      }
      if (!last || metres(last.p, here) > 8) last = { p: here, t };
      setGeoErr(null);
      onFixRef.current({ lat: here[0], lon: here[1], accuracy: c.accuracy, speed: speed ?? 0, heading, t });
    }, (e) => {
      if (e.code === 1) setGeoErr(window.__mwukBridge
        ? 'Location is off for MyWeatherUK. Turn it on in Settings › MyWeatherUK › Location.'
        : 'Your location is blocked. Allow this site to use it to be followed on the map.');
      else setGeoErr('Finding where you are…');
    }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
    return () => navigator.geolocation.clearWatch(id);
  }, [sim]);

  /* ── where you are going, and the route ── */
  const [dest, setDest] = useState(null);               // { name, lat, lon }
  const [candidate, setCandidate] = useState(null);     // a point pressed on the map, waiting for Go
  const [route, setRoute] = useState(null);             // prepared (lib/chaseNav)
  const [routeErr, setRouteErr] = useState(null);
  const [loadingRoute, setLoadingRoute] = useState(false);
  const [started, setStarted] = useState(false);
  const [arrived, setArrived] = useState(false);
  const [prog, setProg] = useState(null);               // the tracker's last answer
  const [rerouting, setRerouting] = useState(false);
  const trackerRef = useRef(null), startedRef = useRef(false), destRef = useRef(null), routeRef = useRef(null);
  const lastReroute = useRef(0), reroutingRef = useRef(false), arrivalRef = useRef(null), arrivalDone = useRef(false);
  startedRef.current = started; destRef.current = dest; routeRef.current = route;

  const getRoute = useCallback(async (from, to) => {
    const q = new URLSearchParams({ from: `${from.lat.toFixed(5)},${from.lon.toFixed(5)}`, to: `${to.lat.toFixed(5)},${to.lon.toFixed(5)}` });
    if (Number.isFinite(from.heading) && from.speed > 3) q.set('heading', String(Math.round(from.heading) % 360));
    try {
      const r = await fetch(`/api/chase/route?${q}`);
      const j = await r.json().catch(() => null);
      if (r.status === 503 && j?.navigation === false) { setStatus((s) => ({ ...(s || {}), navigation: false })); return null; }
      if (!r.ok || !j?.route) { setRouteErr(j?.message || 'Directions are not available just now.'); return null; }
      setRouteErr(null);
      return prepareRoute(j.route);
    } catch {
      setRouteErr('Directions are not available just now. Check your signal.');
      return null;
    }
  }, []);

  /* a route taken on: a new tracker; `quiet` skips saying the turn you were already told about */
  const adopt = useCallback((pr, quiet = false) => {
    const tr = createTracker(pr);
    if (quiet && fixRef.current) tr.update(fixRef.current);
    trackerRef.current = tr;
    setRoute(pr);
    arrivalRef.current = Date.now() + pr.timeS * 1000;
  }, []);

  /* the route for a destination as soon as there is a position to start from */
  const hasFix = !!fix;
  useEffect(() => {
    if (!dest || !navOn || !hasFix || started) return undefined;
    let alive = true;
    setLoadingRoute(true);
    getRoute(fixRef.current, dest).then((pr) => { if (alive && pr) adopt(pr); }).finally(() => { if (alive) setLoadingRoute(false); });
    return () => { alive = false; };
  }, [dest, navOn, hasFix, started, getRoute, adopt]);

  const reroute = useCallback(async () => {
    const f = fixRef.current, d = destRef.current;
    if (!f || !d || reroutingRef.current || Date.now() - lastReroute.current < 15000) return;
    lastReroute.current = Date.now();
    reroutingRef.current = true;
    setRerouting(true);
    const pr = await getRoute(f, d);
    reroutingRef.current = false;
    setRerouting(false);
    if (pr && startedRef.current) adopt(pr);
  }, [getRoute, adopt]);

  /* live traffic: the route asked for again every five minutes; a new way is taken and said, and new queues */
  const refresh = useCallback(async () => {
    const f = fixRef.current, d = destRef.current, old = routeRef.current, tr = trackerRef.current;
    if (!f || !d || !old || reroutingRef.current) return;
    const pr = await getRoute(f, d);
    if (!pr || !startedRef.current) return;
    const along = tr?.along ?? 0;
    const same = sameWay(old, pr) >= 0.7;
    const was = arrivalRef.current;
    adopt(pr, same);
    if (!same) {
      const jam = trafficAhead(old, along).find((t) => t.distM < 40e3 && (t.kind === 'closure' || t.delayS >= 120));
      narr.say(jam ? `${trafficSpeech(jam).replace(/\.$/, '')}; new route found.` : 'Traffic has changed. New route found.', { kind: 'traffic', key: `newroute:${Math.round(pr.total / 500)}`, force: true });
    } else if (was && arrivalRef.current - was >= 5 * 60e3) {
      narr.say(`Traffic has added ${durSpoken((arrivalRef.current - was) / 1000)}. Arriving at ${hhmm(arrivalRef.current)}.`, { kind: 'traffic', key: `later:${Math.round(arrivalRef.current / 300e3)}` });
    }
  }, [getRoute, adopt, narr]);
  useEffect(() => {
    if (!started || arrived) return undefined;
    const t = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, REFRESH_MS);
    return () => clearInterval(t);
  }, [started, arrived, refresh]);

  /* queues, roadworks and closures on the route ahead (within 40 km), each said once, when the voice is free */
  useEffect(() => {
    if (!started || !prog?.trafficAhead?.length) return;
    const t = prog.trafficAhead.find((x) => x.distM < 40e3 && (x.kind === 'closure' || x.delayS >= 120));
    if (!t) return;
    if (prog.next && prog.next.distM < 1200) return;      // a turn is close: later
    narr.say(trafficSpeech(t), { kind: 'traffic', key: `jam:${t.road || ''}:${t.kind}:${Math.round(t.delayS / 180)}` });
  }, [prog, started, narr]);

  /* ── each position ── */
  const [follow, setFollow] = useState(true);
  const followRef = useRef(true);
  followRef.current = follow;
  const topRef = useRef(null), dockRef = useRef(null);
  const placedAt = useRef(0);                           // the map is gliding there until a second after
  const zoomNow = () => (Number.isFinite(map.getZoom()) ? map.getZoom() : CHASE_ZOOM);
  /* the middle of the part of the map you can see: on a phone between the banner and the dock; on a computer
     to the right of the panels */
  const visible = () => {
    const r = map.getContainer().getBoundingClientRect();
    const top = topRef.current?.firstElementChild?.getBoundingClientRect(), dock = dockRef.current?.getBoundingClientRect();
    if (r.width >= 768) {
      const left = dock ? Math.max(0, dock.right - r.left) : 0;
      return { r, x: (left + r.width) / 2, y: r.height / 2 };
    }
    return { r, x: r.width / 2, y: ((top ? Math.max(0, top.bottom - r.top) : 0) + (dock ? Math.min(r.height, dock.top - r.top) : r.height)) / 2 };
  };
  /* the map onto a point, in the middle of the part you can see */
  const place = useCallback((p, { animate = true, zoom = null } = {}) => {
    const { r, x, y } = visible();
    const z = Number.isFinite(zoom) ? zoom : zoomNow();
    /* a map not laid out yet (no size, no view): straight onto the point */
    if (!map._loaded || r.width < 2 || r.height < 2) { try { map.setView(p, z, { animate: false }); } catch { /* not laid out */ } return; }
    const c = map.unproject(map.project(L.latLng(p[0], p[1]), z).add([r.width / 2 - x, r.height / 2 - y]), z);
    if (!Number.isFinite(c.lat) || !Number.isFinite(c.lng)) return;
    placedAt.current = animate ? Date.now() : 0;
    map.setView(c, z, { animate, duration: 0.7, easeLinearity: 1 });
  }, [map]); // eslint-disable-line react-hooks/exhaustive-deps
  const firstPlace = useRef(false);
  onFixRef.current = (f) => {
    fixRef.current = f;
    setFix(f);
    const tr = trackerRef.current;
    if (tr && startedRef.current && !arrivalDone.current) {
      const u = tr.update(f);
      setProg(u);
      u.say.forEach((s) => narr.say(s, { kind: 'turn', force: true }));
      if (u.arrived) { arrivalDone.current = true; setArrived(true); }
      else if (u.offRoute) reroute();
    }
    /* the map with you: at once the first time, then only when you have drifted from the middle (the radar is
       drawn again only when the map moves) */
    if (!firstPlace.current) { firstPlace.current = true; place([f.lat, f.lon], { animate: false, zoom: Math.max(CHASE_ZOOM, zoomNow()) }); return; }
    if (followRef.current && Date.now() - placedAt.current > 1000 && !map._animatingZoom) {
      const v = visible();
      const pt = map.latLngToContainerPoint([f.lat, f.lon]);
      if (Math.hypot(pt.x - v.x, pt.y - v.y) > 30) place([f.lat, f.lon]);
    }
  };
  useEffect(() => {
    const stop = () => setFollow(false);
    map.on('dragstart', stop);
    return () => { map.off('dragstart', stop); };
  }, [map]);
  /* the dock's height, for what sits just above it (Recentre, the map's credits) */
  useEffect(() => {
    const el = dockRef.current, root = el?.closest('.rs');
    if (!el || !root) return undefined;
    const ro = new ResizeObserver(() => root.style.setProperty('--sc-dock-h', `${Math.round(el.getBoundingClientRect().height)}px`));
    ro.observe(el);
    return () => { ro.disconnect(); root.style.removeProperty('--sc-dock-h'); };
  }, []);
  const recentre = () => { setFollow(true); if (fixRef.current) place([fixRef.current.lat, fixRef.current.lon], { zoom: Math.max(zoomNow(), CHASE_ZOOM - 1) }); };

  /* ── a destination by pressing and holding the map (or a right click on a computer) ── */
  useEffect(() => {
    const el = map.getContainer();
    let timer = null, start = null, lastPick = 0;
    const pick = (ll) => {
      if (Date.now() - lastPick < 1200) return;
      lastPick = Date.now();
      navigator.vibrate?.(15);
      setCandidate({ lat: ll.lat, lon: ll.lng, name: 'Point on the map' });
    };
    const clear = () => { clearTimeout(timer); timer = null; start = null; };
    const down = (e) => {
      if (e.touches.length !== 1) { clear(); return; }
      const t = e.touches[0];
      start = [t.clientX, t.clientY];
      clearTimeout(timer);
      timer = setTimeout(() => {
        const r = el.getBoundingClientRect();
        if (start) pick(map.containerPointToLatLng([start[0] - r.left, start[1] - r.top]));
        clear();
      }, 650);
    };
    const move = (e) => { if (start && e.touches[0] && Math.hypot(e.touches[0].clientX - start[0], e.touches[0].clientY - start[1]) > 10) clear(); };
    const ctx = (e) => pick(e.latlng);
    el.addEventListener('touchstart', down, { passive: true });
    el.addEventListener('touchmove', move, { passive: true });
    el.addEventListener('touchend', clear, { passive: true });
    el.addEventListener('touchcancel', clear, { passive: true });
    map.on('contextmenu', ctx);
    return () => {
      clear();
      el.removeEventListener('touchstart', down); el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', clear); el.removeEventListener('touchcancel', clear);
      map.off('contextmenu', ctx);
    };
  }, [map]);

  /* ── search ── */
  const [q, setQ] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    const s = q.trim();
    if (s.length < 2) { setResults([]); return undefined; }
    const ac = new AbortController();
    const t = setTimeout(() => {
      setSearching(true);
      fetch(`/api/location/search?q=${encodeURIComponent(s)}`, { signal: ac.signal }).then((r) => r.json())
        .then((j) => setResults((j.results || []).filter((p) => ['GB', 'IE', 'IM', 'JE', 'GG'].includes(p.cc) || !p.cc).slice(0, 6)))
        .catch(() => {}).finally(() => setSearching(false));
    }, 250);
    return () => { clearTimeout(t); ac.abort(); };
  }, [q]);
  const choose = (p) => {
    setQ(''); setResults([]); setCandidate(null);
    setRoute(null); setProg(null); setArrived(false); setStarted(false); arrivalDone.current = false; trackerRef.current = null; setRouteErr(null);
    setDest({ name: p.name, lat: p.lat, lon: p.lon, region: p.region || '' });
  };
  const start = () => {
    narr.unlock();
    setStarted(true);
    setFollow(true);
    if (fixRef.current) place([fixRef.current.lat, fixRef.current.lon], { zoom: Math.max(zoomNow(), CHASE_ZOOM) });
    const pr = routeRef.current;
    if (pr) {
      trackerRef.current = createTracker(pr);
      narr.say(`Heading to ${dest.name}. ${distSpoken(pr.total)}, about ${durSpoken(pr.timeS)}.`, { kind: 'info', force: true });
    }
  };
  const endRoute = () => {
    narr.stop();
    setStarted(false); setDest(null); setRoute(null); setProg(null); setArrived(false); setRouteErr(null);
    arrivalDone.current = false; trackerRef.current = null;
  };

  /* ── the radar's scans, the rain's motion, lightning, warnings ── */
  const scans = useMemo(() => frames.filter((f) => f.kind === 'radar' && f.crop).map((f) => ({ crop: f.crop, tcrop: f.tcrop, valid: f.valid })), [frames]);
  const newest = scans[scans.length - 1] || null;
  const [motion, setMotion] = useState(null);
  const motionAt = fix ? `${(Math.round(fix.lat * 3) / 3).toFixed(2)},${(Math.round(fix.lon * 3) / 3).toFixed(2)}` : null;
  useEffect(() => {
    if (!newest || !motionAt) return undefined;
    const t = setTimeout(() => {
      const f = fixRef.current;
      if (f) setMotion(trackMotion(scans, proj, f.lat, f.lon));
    }, 60);
    return () => clearTimeout(t);
  }, [newest?.valid, motionAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const [strikes, setStrikes] = useState([]);
  useEffect(() => {
    let alive = true;
    const load = () => fetch(`/api/lightning/strikes?from=${Date.now() - 20 * 60e3}&uk=all`).then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (alive && j) setStrikes((j.strikes || []).map(([t, la, lo]) => [t, la, lo])); }).catch(() => {});
    load();
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 60e3);
    return () => { alive = false; clearInterval(t); };
  }, []);

  const [warnings, setWarnings] = useState({ met: [], aiw: [] });
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const [met, aiw] = await Promise.all([
        base44.entities.CachedWarnings.list('-fetched_at', 1).then((r) => (Array.isArray(r?.[0]?.all_warnings) ? r[0].all_warnings : [])).catch(() => []),
        fetch('/api/aiw/active').then((r) => (r.ok ? r.json() : null)).then((j) => (j?.items || []).filter((w) => !w.isTest && w.status === 'active'
          && (w.countryCodes || []).some((c) => ['GB', 'IE', 'IM', 'JE', 'GG'].includes(c)))).catch(() => []),
      ]);
      if (alive) setWarnings({ met: met.filter((w) => (w.status ?? 'active') === 'active'), aiw });
    };
    load();
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 5 * 60e3);
    return () => { alive = false; clearInterval(t); };
  }, []);

  /* everything worked out again every 20 s, and as you move on (each half km) */
  const [tick, setTick] = useState(0);
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 20e3); return () => clearInterval(t); }, []);
  const alongKey = started && prog ? Math.round(prog.along / 500) : -1;
  const fixKey = fix ? `${fix.lat.toFixed(2)},${fix.lon.toFixed(2)}` : '';
  const storm = useMemo(() => {
    const f = fixRef.current;
    if (!f) return null;
    const pr = routeRef.current;
    const along = started && trackerRef.current?.along != null ? trackerRef.current.along : 0;
    const ahead = pr ? routeAhead(pr, along, { stepM: 1000, maxS: HORIZON_S }) : null;
    return assess({ scan: newest, motion, strikes, me: [f.lat, f.lon], ahead, now: Date.now(), proj });
  }, [newest, motion, strikes, route, alongKey, fixKey, tick, started]); // eslint-disable-line react-hooks/exhaustive-deps

  /* warnings on the route (or where you are) while you will be on it */
  const warnOn = useMemo(() => {
    const f = fixRef.current;
    if (!f) return [];
    const now = Date.now();
    const pr = route;
    const along = started && trackerRef.current?.along != null ? trackerRef.current.along : 0;
    const pts = pr ? routeAhead(pr, along, { stepM: 2000, maxS: 6 * 3600 }) : [{ lat: f.lat, lon: f.lon, inS: 0 }];
    const out = [];
    for (const w of warnings.met) {
      const from = w.validFrom ? Date.parse(w.validFrom) : 0, to = w.validTo ? Date.parse(w.validTo) : Infinity;
      const p = pts.find((s) => now + s.inS * 1000 >= from && now + s.inS * 1000 <= to && (w.polygons || []).some((g) => pointInGeometry(g, s.lat, s.lon)));
      if (p) out.push({ id: `met:${w.id || `${w.type}-${w.severity}-${w.validFrom}`}`, severity: w.severity || 'Yellow', what: String(w.type || 'weather').toLowerCase(), who: 'Met Office', inS: p.inS });
    }
    for (const w of warnings.aiw) {
      const p = pts.find((s) => s.inS * 1000 + now <= (w.expiresAt || Infinity) && pointInGeometry(w.geometry, s.lat, s.lon));
      if (p) out.push({ id: `aiw:${w.id}`, severity: w.severity === 'red' ? 'Red' : w.severity === 'amber' ? 'Amber' : 'Yellow', what: 'lightning', who: 'MyWeatherUK', inS: p.inS });
    }
    return out.sort((a, b) => (SEVERITY_RANK[b.severity] || 0) - (SEVERITY_RANK[a.severity] || 0));
  }, [warnings, route, alongKey, fixKey, started]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── the storms, said when they matter ── */
  const hailSaid = useRef(null);
  useEffect(() => {
    if (!storm || !safetyOk) return;
    const turnSoon = prog?.next && fix?.speed > 1 && prog.next.distM / Math.max(fix.speed, 5) < 25;
    const rt = started ? storm.route : (route ? null : storm.here);
    /* possible hail on the route: always said (cutting in), again if it comes 5 minutes nearer or after 10 minutes */
    const hail = rt?.hail;
    if (hail) {
      const h = hailSaid.current;
      if (!h || h.inS - hail.inS >= 300 || Date.now() - h.at > 10 * 60e3) {
        const where = started ? 'on your route' : 'where you are';
        narr.say(`Possible hail ${where} ${hail.inS < 90 ? 'now' : `in about ${durSpoken(hail.inS)}`}. Find somewhere safe to stop before it reaches you.`, { kind: 'hazard', force: true });
        hailSaid.current = { inS: hail.inS, at: Date.now() };
      }
    } else hailSaid.current = null;
    if (turnSoon) return;
    const heavy = rt?.heavy;
    if (heavy && !hail) {
      const word = heavyWord(heavy.kind);
      const where = started ? 'on your route' : 'reaching you';
      narr.say(heavy.inS < 90 ? `${word} ${started ? 'on your route' : 'where you are'} now.` : `${word} ${where} in about ${durSpoken(heavy.inS)}.`,
        { kind: 'route', key: `heavy:${started}:${Math.round(heavy.inS / 600)}` });
    }
    if (rt?.lightning) {
      narr.say(rt.lightning.inS < 90 ? 'Lightning close to you now.' : `Lightning ${started ? 'on your route' : 'reaching you'} in about ${durSpoken(rt.lightning.inS)}.`,
        { kind: 'route', key: `ltgroute:${Math.round(rt.lightning.inS / 600)}` });
    }
    const nl = storm.nearestLightning;
    if (nl && nl.ageMin <= 10) {
      const band = nl.distKm < 5 ? 5 : nl.distKm < 10 ? 10 : nl.distKm < 20 ? 20 : null;
      const mt = motionText(storm.motion);
      if (band) narr.say(`Lightning ${Math.max(1, Math.round(nl.distKm))} ${Math.round(nl.distKm) === 1 ? 'kilometre' : 'kilometres'} ${nl.dir}${mt ? `, ${mt}` : ''}.`, { kind: 'storm', key: `ltg:${band}` });
    }
    for (const w of warnOn) {
      narr.say(`${w.severity} warning for ${w.what} ${started ? 'on your route' : 'where you are'}.`, { kind: 'storm', key: `warn:${w.id}` });
    }
  }, [storm, warnOn]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── on the map ── */
  useEffect(() => {
    const panes = [['chaseTraffic', 330], ['chaseRoute', 440], ['chaseMarks', 620]];
    for (const [p, z] of panes) if (!map.getPane(p)) { map.createPane(p); map.getPane(p).style.zIndex = z; map.getPane(p).style.pointerEvents = 'none'; }
    return undefined;
  }, [map]);
  /* TomTom's attribution whenever anything of theirs is on the map */
  const tomtomShown = navOn && (trafficOn || !!route);
  useEffect(() => {
    if (!tomtomShown) return undefined;
    const txt = 'Traffic and directions © TomTom';
    map.attributionControl?.addAttribution(txt);
    return () => map.attributionControl?.removeAttribution(txt);
  }, [map, tomtomShown]);
  /* live traffic: TomTom's flow tiles through our server, fresh every two minutes */
  const [tileV, setTileV] = useState(() => Math.floor(Date.now() / 120e3));
  useEffect(() => { const t = setInterval(() => setTileV(Math.floor(Date.now() / 120e3)), 30e3); return () => clearInterval(t); }, []);
  const trafficLayer = useRef(null);
  useEffect(() => {
    if (!navOn || !trafficOn) return undefined;
    const t = L.tileLayer(`/api/chase/traffic/{z}/{x}/{y}.png?dark=${isDark ? 1 : 0}&v={v}`, {
      pane: 'chaseTraffic', minZoom: 7, maxNativeZoom: 18, tileSize: 256, opacity: 0.95, v: tileV, keepBuffer: 1, updateWhenIdle: true,
    }).addTo(map);
    trafficLayer.current = t;
    return () => { t.remove(); trafficLayer.current = null; };
  }, [map, navOn, trafficOn, isDark]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = trafficLayer.current; if (t && t.options.v !== tileV) { t.options.v = tileV; t.redraw(); } }, [tileV]);

  /* you: an arrow the way you are going (a dot when still) */
  const meMarker = useRef(null);
  useEffect(() => {
    if (!fix) return;
    const moving = Number.isFinite(fix.heading) && fix.speed > 1;
    const html = moving ? `<i class="sc-me-arrow" style="transform:rotate(${Math.round(fix.heading)}deg)"></i>` : '<i class="sc-me-dot"></i>';
    if (!meMarker.current) {
      meMarker.current = L.marker([fix.lat, fix.lon], { pane: 'chaseMarks', interactive: false, keyboard: false, icon: L.divIcon({ className: 'sc-me', iconSize: [34, 34], html }) }).addTo(map);
    } else {
      meMarker.current.setLatLng([fix.lat, fix.lon]);
      const el = meMarker.current.getElement();
      if (el && el.innerHTML !== html) el.innerHTML = html;
    }
  }, [fix, map]);
  useEffect(() => () => { meMarker.current?.remove(); meMarker.current = null; }, []);

  /* the destination */
  useEffect(() => {
    const p = dest || candidate;
    if (!p) return undefined;
    const m = L.marker([p.lat, p.lon], { pane: 'chaseMarks', interactive: false, keyboard: false,
      icon: L.divIcon({ className: `sc-dest${dest ? '' : ' is-candidate'}`, iconSize: [30, 38], iconAnchor: [15, 36], html: '<i></i>' }) }).addTo(map);
    return () => m.remove();
  }, [dest, candidate, map]);

  /* the route still ahead, in the traffic's colours where there is a queue, roadworks or a closure */
  const seg = started && prog ? prog.seg || 0 : 0;
  const segKey = started ? Math.floor(seg / 3) : -1;
  useEffect(() => {
    if (!route) return undefined;
    const from = started && prog ? Math.max(0, seg) : 0;
    const pts = route.points.slice(from);
    if (started && fix) pts.unshift([fix.lat, fix.lon]);
    const g = L.layerGroup();
    const casing = isDark ? 'rgba(10,14,22,0.85)' : 'rgba(255,255,255,0.95)';
    L.polyline(pts, { pane: 'chaseRoute', color: casing, weight: 11, opacity: 1, interactive: false, lineJoin: 'round', lineCap: 'round' }).addTo(g);
    L.polyline(pts, { pane: 'chaseRoute', color: '#2f7bff', weight: 7, opacity: 1, interactive: false, lineJoin: 'round', lineCap: 'round' }).addTo(g);
    for (const t of route.traffic || []) {
      if (t.to <= from) continue;
      const part = route.points.slice(Math.max(t.from, from), t.to + 1);
      if (part.length < 2) continue;
      L.polyline(part, { pane: 'chaseRoute', color: t.kind === 'closure' ? TRAFFIC_COLOUR[4] : TRAFFIC_COLOUR[Math.min(4, t.magnitude || 1)], weight: 7, opacity: 1,
        dashArray: t.kind === 'closure' ? '6 6' : null, interactive: false, lineCap: 'round' }).addTo(g);
    }
    g.addTo(map);
    return () => g.remove();
  }, [route, segKey, map, isDark, started]); // eslint-disable-line react-hooks/exhaustive-deps
  /* a new route: the whole of it in view until you start */
  useEffect(() => {
    if (!route || started) return;
    const r = map.getContainer().getBoundingClientRect();
    const top = topRef.current?.firstElementChild?.getBoundingClientRect(), dock = dockRef.current?.getBoundingClientRect();
    setFollow(false);
    try {
      map.fitBounds(L.latLngBounds(route.points), {
        paddingTopLeft: [24, (top ? top.bottom - r.top : 80) + 16], paddingBottomRight: [24, (dock ? r.bottom - dock.top : 200) + 16], maxZoom: 12, animate: true,
      });
    } catch { /* not laid out */ }
  }, [route]); // eslint-disable-line react-hooks/exhaustive-deps

  /* incidents near the route ahead (the next 40 km), every 10 minutes or 25 km */
  const [incidents, setIncidents] = useState([]);
  const incAt = useRef({ t: 0, along: -1e9, key: '' });
  useEffect(() => {
    if (!route || !navOn) { setIncidents([]); return; }
    const along = started && trackerRef.current?.along != null ? trackerRef.current.along : 0;
    const key = `${route.points.length}|${route.total}`;
    const last = incAt.current;
    if (last.key === key && Date.now() - last.t < 10 * 60e3 && Math.abs(along - last.along) < 25e3) return;
    incAt.current = { t: Date.now(), along, key };
    const pts = [];
    for (let d = along; d <= Math.min(route.total, along + 40e3); d += 1000) pts.push(pointAt(route, d));
    if (pts.length < 2) return;
    const lats = pts.map((p) => p[0]), lons = pts.map((p) => p[1]);
    const box = [Math.min(...lons) - 0.03, Math.min(...lats) - 0.02, Math.max(...lons) + 0.03, Math.max(...lats) + 0.02];
    fetch(`/api/chase/incidents?bbox=${box.map((v) => v.toFixed(4)).join(',')}`).then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (j?.incidents) setIncidents(j.incidents); }).catch(() => {});
  }, [route, alongKey, navOn, started]); // eslint-disable-line react-hooks/exhaustive-deps
  /* only those close to the route */
  const nearRoute = useMemo(() => (route ? incidents.filter((x) => (snap(route, x.at, 0)?.off ?? 1e9) < 300) : []), [incidents, route]);
  useEffect(() => {
    if (!nearRoute.length) return undefined;
    const g = L.layerGroup(nearRoute.map((x) => L.marker(x.at, { pane: 'chaseMarks', interactive: false, keyboard: false,
      icon: L.divIcon({ className: `sc-inc${x.icon === 8 ? ' is-closed' : x.icon === 1 ? ' is-crash' : ''}`, iconSize: [22, 22], html: `<b>${x.icon === 8 ? '×' : '!'}</b>` }) }))).addTo(map);
    return () => g.remove();
  }, [nearRoute, map]);

  /* lightning of the last 15 minutes, and where a storm meets the route */
  useEffect(() => {
    const now = Date.now();
    const recent = strikes.filter(([t]) => now - t <= 15 * 60e3);
    if (!recent.length) return undefined;
    const renderer = L.canvas({ padding: 0.2, pane: 'chaseMarks' });
    const g = L.layerGroup(recent.map(([t, la, lo]) => L.circleMarker([la, lo], { renderer, radius: 4, weight: 1.5, color: '#3b2a00',
      fillColor: now - t < 5 * 60e3 ? '#ffffff' : '#ffd400', fillOpacity: 1, interactive: false }))).addTo(map);
    return () => g.remove();
  }, [strikes, map, tick]);
  const meet = storm && (started || route) ? (storm.route.hail ? { ...storm.route.hail, k: 'hail' } : storm.route.heavy ? { ...storm.route.heavy, k: 'heavy' } : storm.route.lightning ? { ...storm.route.lightning, k: 'ltg' } : null) : null;
  const meetKey = meet ? `${meet.k}|${meet.lat.toFixed(3)}|${meet.lon.toFixed(3)}|${Math.round(meet.inS / 60)}` : '';
  useEffect(() => {
    if (!meet) return undefined;
    const m = L.marker([meet.lat, meet.lon], { pane: 'chaseMarks', interactive: false, keyboard: false,
      icon: L.divIcon({ className: `sc-meet is-${meet.k}`, iconSize: [0, 0], html: `<span>${minsText(meet.inS)}</span>` }) }).addTo(map);
    return () => m.remove();
  }, [meetKey, map]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── the development drive: ?chaseSim=drive|detour[&chaseFrom=lat,lon][&chaseSpeed=m/s] (never in the build) ── */
  useEffect(() => {
    if (!DEV || !sim) return undefined;
    const qs = new URLSearchParams(window.location.search);
    const from = (qs.get('chaseFrom') || '51.8859,-0.5209').split(',').map(Number);
    const speed = Number(qs.get('chaseSpeed')) || 25;
    let pos = [from[0], from[1]], along = 0, ticks = 0, detour = 0, routeSeen = null, heading = 0;
    const feed = (p, sp, hd) => onFixRef.current({ lat: p[0], lon: p[1], accuracy: 8, speed: sp, heading: hd, t: Date.now() });
    feed(pos, 0, null);
    const timer = setInterval(() => {
      const tr = trackerRef.current;
      if (!startedRef.current || !tr) { feed(pos, 0, null); return; }
      if (tr.route !== routeSeen) { routeSeen = tr.route; along = Math.max(0, snap(tr.route, pos, 0)?.along || 0); }
      ticks++;
      if (sim === 'detour' && ticks >= 30 && detour < 14) {
        /* a wrong turn: off at a right angle for 14 s */
        detour++;
        heading = (heading + (detour === 1 ? 90 : 0)) % 360;
        pos = destination(pos, heading, Math.min(speed, 15));
        feed(pos, Math.min(speed, 15), heading);
        return;
      }
      along = Math.min(tr.route.total, along + speed);
      const p = pointAt(tr.route, along);
      heading = metres(pos, p) > 1 ? bearing(pos, p) : heading;
      pos = p;
      feed(pos, speed, heading);
    }, 1000);
    window.__chase = {
      spoken: () => window.__chaseSpoken || [],
      state: () => ({ fix: fixRef.current, started: startedRef.current, route: routeRef.current && { km: routeRef.current.total / 1000, timeS: routeRef.current.timeS }, along: trackerRef.current?.along }),
      setFix: (lat, lon) => { pos = [lat, lon]; feed(pos, 0, null); },
    };
    return () => { clearInterval(timer); delete window.__chase; };
  }, [sim]);
  /* the storm results, for checking on the development preview */
  useEffect(() => { if (DEV) window.__chaseStorm = { storm, warnOn, motion }; }, [storm, warnOn, motion]);

  /* ── what is on the screen ── */
  const next = prog?.next;
  const remainingS = started && prog ? prog.remainingS : route?.timeS;
  const remainingM = started && prog ? prog.remainingM : route?.total;
  const delayAhead = route ? (started && prog ? prog.trafficAhead : trafficAhead(route, 0)).reduce((s, t) => s + (t.delayS || 0), 0) : 0;
  const arriveAt = remainingS != null ? Date.now() + remainingS * 1000 : null;
  const destDir = dest && fix ? `${kmText(metres([fix.lat, fix.lon], [dest.lat, dest.lon]) / 1000)} ${SHORT[compass(bearing([fix.lat, fix.lon], [dest.lat, dest.lon]))]}` : null;
  const candDir = candidate && fix ? `${kmText(metres([fix.lat, fix.lon], [candidate.lat, candidate.lon]) / 1000)} ${compass(bearing([fix.lat, fix.lon], [candidate.lat, candidate.lon]))} of you` : null;

  /* the one storm line that matters most, and the alert colour */
  const rt = storm ? ((started || route) ? storm.route : storm.here) : null;
  const where = (started || route) ? 'on your route' : 'reaching you';
  let alert = null;
  if (rt?.hail) alert = { k: 'hail', icon: CloudHail, text: `Possible hail ${where}`, when: rt.hail.inS };
  else if (rt?.heavy) alert = { k: 'heavy', icon: CloudRain, text: `${heavyWord(rt.heavy.kind)} ${where}`, when: rt.heavy.inS };
  else if (rt?.lightning) alert = { k: 'ltg', icon: CloudLightning, text: `Lightning ${where}`, when: rt.lightning.inS };
  else if (warnOn[0]) alert = { k: `warn-${warnOn[0].severity.toLowerCase()}`, icon: TriangleAlert, text: `${warnOn[0].severity} warning: ${warnOn[0].what}`, when: null };

  const stormRows = [];
  if (storm) {
    if (storm.nearestHeavy) stormRows.push(['Nearest heavy rain', `${heavyWord(storm.nearestHeavy.kind)} ${kmText(storm.nearestHeavy.distKm)} ${storm.nearestHeavy.dir}${storm.nearestHeavy.hail ? ', possible hail' : ''}`]);
    else if (newest) stormRows.push(['Nearest heavy rain', 'None within 60 km']);
    if (storm.nearestLightning) stormRows.push(['Nearest lightning', `${kmText(storm.nearestLightning.distKm)} ${storm.nearestLightning.dir}, ${Math.max(1, Math.round(storm.nearestLightning.ageMin))} min ago`]);
    else stormRows.push(['Nearest lightning', 'None within 60 km in 10 min']);
    stormRows.push(['Rain moving', motion ? (motion.sure ? (motion.speed < 2.2 ? 'Barely moving' : `${compass(motion.toward)}, ${motion.mph} mph`) : 'Not clear yet') : newest ? 'Too little rain to follow' : '…']);
    if (rt?.hail) stormRows.push(['Possible hail', `${where}, ${minsText(rt.hail.inS)}${rt.hail.distM > 500 ? `, ${distText(rt.hail.distM)} ahead` : ''}`]);
    if (rt?.heavy) stormRows.push([heavyWord(rt.heavy.kind), `${where}, ${minsText(rt.heavy.inS)}${rt.heavy.distM > 500 ? `, ${distText(rt.heavy.distM)} ahead` : ''}`]);
    if (rt?.lightning) stormRows.push(['Lightning', `${where}, ${minsText(rt.lightning.inS)}`]);
    for (const w of warnOn) stormRows.push([`${w.severity} warning`, `${w.what} (${w.who})${w.inS > 90 ? `, in ${durText(w.inS)}` : ''}`]);
  }
  const radarAge = newest ? `Radar ${hhmm(newest.valid)} · looks ahead 1 hour` : 'Radar loading…';

  return (
    <div className="sc" data-started={started ? '1' : '0'}>
      {/* the top: the next turn while driving; else where to */}
      <div ref={topRef} className="sc-top">
        {started && route && !arrived ? (
          <div className="sc-turn lq" role="status" aria-live="polite">
            {next ? (
              <>
                <span className="sc-turn-icon"><TurnIcon m={next.x.maneuver} /></span>
                <span className="sc-turn-text">
                  <b>{distText(next.distM)}</b>
                  <span>{rerouting ? 'Finding a new route…' : (next.x.message || 'Continue')}</span>
                </span>
              </>
            ) : <span className="sc-turn-text"><b>Follow the route</b></span>}
          </div>
        ) : arrived ? (
          <div className="sc-turn lq is-arrived" role="status"><span className="sc-turn-icon"><Flag /></span><span className="sc-turn-text"><b>You have arrived</b><span>{dest?.name}</span></span></div>
        ) : (
          <div className="sc-search lq">
            <Search aria-hidden="true" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={dest ? dest.name : 'Where to?'} aria-label="Search for where to go" enterKeyHint="search"
              autoComplete="off" />
            {searching && <Loader2 className="animate-spin" aria-hidden="true" />}
            <button type="button" className="sc-close" onClick={onEnd} aria-label="Leave storm chase"><X /></button>
          </div>
        )}
        {!started && results.length > 0 && (
          <ul className="sc-results lq" role="listbox" aria-label="Places">
            {results.map((p) => (
              <li key={`${p.name}|${p.lat}|${p.lon}`}>
                <button type="button" role="option" aria-selected="false" onClick={() => choose(p)}>
                  <b>{p.name}</b><small>{p.region}</small>
                </button>
              </li>
            ))}
          </ul>
        )}
        {!started && !dest && !candidate && !results.length && <p className="sc-hint">or press and hold on the map</p>}
        {alert && (
          <button type="button" className={`sc-alert is-${alert.k}`} onClick={() => setStormOpen(true)}>
            <alert.icon aria-hidden="true" />
            <span>{alert.text}{alert.when != null ? ` · ${minsText(alert.when)}` : ''}</span>
          </button>
        )}
      </div>

      {!follow && fix && (started || !route) && (
        <button type="button" className="sc-recentre lq" onClick={recentre} aria-label="Recentre on me"><LocateFixed /><span>Recentre</span></button>
      )}

      {/* the bottom: the trip, the storms, and the buttons */}
      <div ref={dockRef} className="sc-dock lq">
        {candidate && !dest && (
          <div className="sc-sheet">
            <b>Go to this point?</b>
            <small>{candDir || 'Waiting for your location'}</small>
            <div className="sc-sheet-btns">
              <button type="button" className="sc-btn is-go" onClick={() => choose(candidate)}>Go here</button>
              <button type="button" className="sc-btn" onClick={() => setCandidate(null)}>Cancel</button>
            </div>
          </div>
        )}
        {dest && !started && (
          <div className="sc-sheet">
            <b>{dest.name}</b>
            <small>{[dest.region, destDir].filter(Boolean).join(' · ')}</small>
            {!navOn && status && <p className="sc-off">Navigation isn't switched on yet. The storms and the radar still follow you.</p>}
            {navOn && loadingRoute && <p className="sc-note"><Loader2 className="animate-spin" /> Finding the route…</p>}
            {navOn && !hasFix && <p className="sc-note">Waiting for your location…</p>}
            {routeErr && <p className="sc-off">{routeErr}</p>}
            {route && (
              <div className="sc-trip">
                <span><b>{durText(route.timeS)}</b><small>time</small></span>
                <span><b>{distText(route.total)}</b><small>distance</small></span>
                <span><b>{hhmm(Date.now() + route.timeS * 1000)}</b><small>arrive</small></span>
                <span className={delayAhead >= 60 ? 'is-delay' : ''}><b>{delayAhead >= 60 ? `+${durText(delayAhead)}` : 'None'}</b><small>traffic delay</small></span>
              </div>
            )}
            {route && alert && <p className={`sc-warnline is-${alert.k}`}>{alert.text}{alert.when != null ? ` in ${minsText(alert.when)}` : ''}. Check before you set off.</p>}
            {route && nearRoute.length > 0 && <p className="sc-note">{nearRoute.length === 1 ? `1 incident on the way: ${nearRoute[0].text}${nearRoute[0].roads[0] ? ` (${nearRoute[0].roads[0]})` : ''}` : `${nearRoute.length} incidents on the way`}</p>}
            <div className="sc-sheet-btns">
              {route && <button type="button" className="sc-btn is-go" onClick={start}><Navigation2 />Start</button>}
              <button type="button" className="sc-btn" onClick={endRoute}>Cancel</button>
            </div>
          </div>
        )}
        {started && route && (
          <div className="sc-trip is-driving">
            <span><b>{arriveAt ? hhmm(arriveAt) : '–'}</b><small>arrive</small></span>
            <span><b>{remainingS != null ? durText(remainingS) : '–'}</b><small>left</small></span>
            <span><b>{remainingM != null ? distText(remainingM) : '–'}</b><small>to go</small></span>
            <span className={delayAhead >= 60 ? 'is-delay' : ''}><b>{delayAhead >= 60 ? `+${durText(delayAhead)}` : 'None'}</b><small>traffic delay</small></span>
          </div>
        )}
        {/* the storms in one line; more when opened */}
        <button type="button" className="sc-storm-line" onClick={() => setStormOpen((o) => !o)} aria-expanded={stormOpen}>
          <CloudLightning aria-hidden="true" />
          <span>
            {!fix ? (geoErr || 'Finding where you are…')
              : storm?.nearestLightning ? `Lightning ${kmText(storm.nearestLightning.distKm)} ${SHORT[storm.nearestLightning.dir]}`
                : storm?.nearestHeavy ? `${heavyWord(storm.nearestHeavy.kind)} ${kmText(storm.nearestHeavy.distKm)} ${SHORT[storm.nearestHeavy.dir]}`
                  : newest ? 'No heavy rain or lightning within 60 km' : 'Radar loading…'}
            {fix && motion?.sure && motion.speed >= 2.2 ? ` · moving ${SHORT[compass(motion.toward)]} ${motion.mph} mph` : ''}
          </span>
          {stormOpen ? <ChevronDown aria-hidden="true" /> : <ChevronUp aria-hidden="true" />}
        </button>
        {stormOpen && (
          <div className="sc-storm" role="region" aria-label="Storms">
            {stormRows.map(([k, v]) => <div key={k} className="sc-storm-row"><span>{k}</span><b>{v}</b></div>)}
            <small className="sc-storm-foot">{radarAge}. A guide only: the radar cannot see hail itself.</small>
          </div>
        )}
        {lastLine && !muted && Date.now() - lastLine.at < 12000 && <p className="sc-said" aria-hidden="true">“{lastLine.text}”</p>}
        <div className="sc-btns">
          <button type="button" className="sc-btn" onClick={() => setMuted((m) => !m)} aria-pressed={muted} aria-label={muted ? 'Voice off' : 'Voice on'}>
            {muted ? <VolumeX /> : <Volume2 />}<span>{muted ? 'Voice off' : 'Voice on'}</span>
          </button>
          <button type="button" className="sc-btn" onClick={() => setTrafficOn((t) => !t)} aria-pressed={trafficOn} disabled={!navOn}>
            <TrafficCone /><span>{trafficOn && navOn ? 'Traffic on' : 'Traffic off'}</span>
          </button>
          {started ? (
            <button type="button" className="sc-btn is-end" onClick={endRoute}><X /><span>End route</span></button>
          ) : (
            <button type="button" className="sc-btn is-end" onClick={onEnd}><X /><span>Exit</span></button>
          )}
        </div>
      </div>

      {/* the one-time safety note */}
      {!safetyOk && (
        <div className="sc-safety" role="dialog" aria-modal="true" aria-labelledby="sc-safety-title">
          <div className="sc-safety-card">
            <h2 id="sc-safety-title">Before you set off</h2>
            <p><b>Never use your phone while you drive.</b> Let a passenger work it, or choose where you are going before you set off and leave the phone in a holder. The voice tells you the turns and the storms.</p>
            <p>Storm information comes from the radar and lightning detectors. It is a guide: it can miss hail and storms change quickly. <b>Never drive into hail, flooding or lightning.</b> If you are not sure, stop somewhere safe and wait.</p>
            <p>Follow the road signs and the law: directions and traffic can be wrong.</p>
            <button type="button" className="sc-btn is-go" onClick={() => { store.set('mwuk_chase_safety', '1'); setSafetyOk(true); }}>I understand</button>
          </div>
        </div>
      )}
    </div>
  );
}
