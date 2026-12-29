/* ════════════════════════════════════════════════════════════════════════════
   Storm chase mode on the Radar (10 Dec 2026, the 1.10 update; the user: "introduce storm chasing mode onto the
   radar where the person is zoomed in, they choose the location they want to go to and it actually has
   navigation, with real time traffic and real time narration, make sure everything works perfectly and is
   accurate").

   Drawn over RadarScreen's own map (it is handed the Leaflet map and the radar frames). Pick where to go by
   searching (the site's own place search, /api/location/search) or by pressing and holding the map. The routes
   come from TomTom with live traffic (server/stormChase.js), drawn over the radar in the traffic's colours, with
   the time, distance and delay, the next turn in large type, a new route when you leave it, and the traffic
   refreshed every five minutes.

   12 Dec 2026 (the user: "make the voice more natural ... make the navigation bar disappear but have a arrow to
   open it and close it when needed. make the navigation options into a menu, and move the route time and etc to
   where the navigation is and move it up with a animation when the navigation menu is opened. Also make it so the
   person can choose between 3 routes ... make the route on the blue lines show traffic and have it be zoomed in
   by a lot and have a 3D motorway view and intersection view with the camera auto changing ... when you leave the
   default view you can press a button to return to it"):
     • the bottom is one panel: an arrow, the trip (arrive, time left, distance left, traffic delay), and under it
       the menu (where to, the routes, the storms, the voice, the map, end route), which opens with the arrow and
       pushes the trip up as it grows (a CSS grid row, so the trip bar rides on top of it; none of it moves for
       those who ask for less motion);
     • up to three routes (one request), drawn together, chosen by tapping a line or a card (time, distance,
       which road, traffic, and the storms on it); a new route later keeps to the kind chosen (the fastest, or
       the way you picked);
     • the chosen route coloured by TomTom's traffic sections over a darker casing (blue free, orange slow, red
       queue, dark red standstill or closed);
     • the driving camera (chase/chaseCamera.js): close, tilted and turned the way you are going, changing by
       itself for motorways, junctions and queues; a touch on the map flattens it to a free map with Re-centre;
     • a detailed street map under the radar while chasing (Esri World Street Map, to street level; darkened in
       dark mode), the radar's own map back when the mode ends;
     • the voice (lib/chaseNarrator) picks the device's most natural voice, can be changed in the menu, and says
       things the way a person would (lib/chaseNav), in miles and yards.

   The storms (lib/chaseStorm): the nearest heavy rain and lightning to you, which way and how fast the rain is
   moving (from the last 30 minutes of radar), whether the route ahead runs into heavy rain, possible hail or
   lightning in the next hour and when, and Met Office and MyWeatherUK lightning warnings on the route.

   With no TomTom key on the server the storms and the map still work, and directions say "Navigation isn't
   switched on yet". Nothing here stops a touch from reaching the map (Leaflet listens on the document).
   ════════════════════════════════════════════════════════════════════════════ */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  ArrowUp, ArrowUpLeft, ArrowUpRight, CornerUpLeft, CornerUpRight, Undo2, RotateCw, RotateCcw, Flag, Ship, Merge,
  Navigation2, LocateFixed, Search, X, Loader2, CloudLightning, CloudHail, CloudRain, TriangleAlert, ChevronUp, Volume2,
} from 'lucide-react';
import { laea, laeaInverse } from '@/lib/ukRadar';
import { mwuk } from '@/api/mwuk';
import { isWithdrawn, pointInGeometry } from '@/lib/warningRules';
import { createNarrator, voiceLabel } from '@/lib/chaseNarrator';
import {
  bearing, compass, SHORT, createTracker, prepareRoute, distText, durText, durSpoken, distSpoken, metres, routeAhead, sameWay,
  trafficSpeech, pointAt, snap, milesText, milesSpoken, timeSpoken, turnText, trafficRuns, routeVia, lanesFor,
  onMotorway, routeBearing, pickSimilar, sparedBy, ukRoads, warningSpeech,
} from '@/lib/chaseNav';
import { assess, trackMotion, motionText, heavyWord, routeRisk, HORIZON_S } from '@/lib/chaseStorm';
import { createCamera, cameraTarget, nextMode, queueAhead, wantedMode, junctionRange } from './chaseCamera';
import { mockRoutes, startSim } from './chaseDev';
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
/* the detailed street map while chasing (keyless; to street level in the UK) */
const STREET = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}';
const CREDIT = 'Map: Esri, HERE, Garmin, USGS, © OpenStreetMap contributors and the GIS User Community · radar © Met Office · lightning: Met Office and Blitzortung.org';
/* the route's colours, fill over casing: the route's own blue where traffic is free, then slow, queue, standstill */
const LINE = {
  light: { free: ['#2f7bff', '#1346a8'], slow: ['#ff9500', '#a65400'], queue: ['#e5322d', '#8a1210'], stopped: ['#8b0000', '#3a0000'], alt: ['#a7bfe8', '#5f80bd'] },
  dark: { free: ['#3d8bff', '#0b2f73'], slow: ['#ff9f0a', '#7a3d00'], queue: ['#ff453a', '#7d0f0a'], stopped: ['#a10f0f', '#2e0000'], alt: ['#5c76a3', '#1c2a44'] },
};
const minsText = (s) => (s < 90 ? 'now' : `in ${Math.round(s / 60)} min`);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const isMotorwayRoad = (r) => /^M\d|\(M\)/.test(r || '');
/* a value in the trip bar with its units small ("1 h 14 min" fits a phone's quarter width) */
const Units = ({ text }) => String(text).split(/(\+?\d[\d:.,]*)/).filter(Boolean).map((p, i) => (/^\+?\d/.test(p) ? p : <i key={i}>{p.trim() ? p : '\u2009'}</i>));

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

/* a road number on its sign's colours: motorways blue, A roads green with yellow, others white */
function Shield({ road }) {
  const cls = isMotorwayRoad(road) ? 'is-m' : /^A\d/.test(road) ? 'is-a' : 'is-b';
  return <span className={`sc-shield ${cls}`}>{road}</span>;
}
/* a lane's arrows, the ones to take lit (TomTom's lane directions) */
const LANE_ANGLE = { STRAIGHT: 0, SLIGHT_RIGHT: 40, RIGHT: 90, SHARP_RIGHT: 135, RIGHT_U_TURN: 175, SLIGHT_LEFT: -40, LEFT: -90, SHARP_LEFT: -135, LEFT_U_TURN: -175 };
function Lane({ lane }) {
  return (
    <span className={`sc-lane${lane.follow ? ' is-on' : ''}`}>
      <svg viewBox="-12 -12 24 24" aria-hidden="true">
        {(lane.dirs.length ? lane.dirs : ['STRAIGHT']).map((d) => {
          const a = ((LANE_ANGLE[d] ?? 0) * Math.PI) / 180;
          const ex = 8 * Math.sin(a), ey = 2 - 8 * Math.cos(a);
          const hx = Math.sin(a), hy = -Math.cos(a), px = -hy, py = hx;
          return (
            <g key={d} className={lane.follow === d ? 'is-follow' : ''}>
              <path d={`M0 11 L0 2 L${ex.toFixed(2)} ${ey.toFixed(2)}`} />
              <path d={`M${(ex - hx * 4 + px * 3.5).toFixed(2)} ${(ey - hy * 4 + py * 3.5).toFixed(2)} L${ex.toFixed(2)} ${ey.toFixed(2)} L${(ex - hx * 4 - px * 3.5).toFixed(2)} ${(ey - hy * 4 - py * 3.5).toFixed(2)}`} />
            </g>
          );
        })}
      </svg>
    </span>
  );
}
/* an on/off row in the menu */
function Toggle({ label, note, on, onChange, disabled = false }) {
  return (
    <div className={`sc-row${disabled ? ' is-off' : ''}`}>
      <span className="sc-row-text"><b>{label}</b>{note && <small>{note}</small>}</span>
      <button type="button" role="switch" aria-checked={!!on} aria-label={label} className="lq-switch" disabled={disabled} onClick={() => onChange(!on)} />
    </div>
  );
}

export default function StormChase({ map, frames, radarSince = null, isDark, onEnd }) {
  /* ── what the server can do ── */
  const [status, setStatus] = useState(null);           // { navigation, traffic, incidents }
  useEffect(() => {
    let alive = true;
    fetch('/api/chase/status').then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((j) => { if (alive) setStatus(j || { navigation: false }); });
    return () => { alive = false; };
  }, []);
  const navOn = !!status?.navigation;

  /* ── the visitor's choices ── */
  const [safetyOk, setSafetyOk] = useState(() => store.get('mwuk_chase_safety', '') === '1');
  const [muted, setMuted] = useState(() => store.get('mwuk_chase_muted', '') === '1');
  const [trafficOn, setTrafficOn] = useState(() => store.get('mwuk_chase_traffic', '1') === '1');
  const [incidentsOn, setIncidentsOn] = useState(() => store.get('mwuk_chase_incidents', '1') === '1');
  const [stormVoice, setStormVoice] = useState(() => store.get('mwuk_chase_stormvoice', '1') === '1');
  const [voiceUri, setVoiceUri] = useState(() => store.get('mwuk_chase_voice', ''));
  const [voices, setVoices] = useState([]);
  const [lastLine, setLastLine] = useState(null);       // what was last said, on screen too
  const mounted = useRef(false);                        // the narrator's news (voices come in late) only once on screen
  const narr = useMemo(() => createNarrator({ onLine: (l) => { if (mounted.current) setLastLine(l); }, onVoices: (v) => { if (mounted.current) setVoices(v); } }), []);
  useEffect(() => { mounted.current = true; setVoices(narr.voices()); return () => { mounted.current = false; narr.stop(); narr.destroy(); }; }, [narr]);
  useEffect(() => { narr.setMuted(muted); store.set('mwuk_chase_muted', muted ? '1' : '0'); }, [muted, narr]);
  useEffect(() => { narr.setVoice(voiceUri || null); store.set('mwuk_chase_voice', voiceUri || ''); }, [voiceUri, narr]);
  useEffect(() => { store.set('mwuk_chase_traffic', trafficOn ? '1' : '0'); }, [trafficOn]);
  useEffect(() => { store.set('mwuk_chase_incidents', incidentsOn ? '1' : '0'); }, [incidentsOn]);
  useEffect(() => { store.set('mwuk_chase_stormvoice', stormVoice ? '1' : '0'); }, [stormVoice]);
  /* less motion, when the device asks for it */
  const reducedRef = useRef(false);
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return undefined;
    const set = () => { reducedRef.current = mq.matches; };
    set();
    mq.addEventListener?.('change', set);
    return () => mq.removeEventListener?.('change', set);
  }, []);

  /* ── the screen kept awake while the mode is on (where the phone can) ── */
  useEffect(() => {
    let lock = null, alive = true;
    const get = async () => { try { if (alive && document.visibilityState === 'visible' && navigator.wakeLock) lock = await navigator.wakeLock.request('screen'); } catch { /* refused */ } };
    get();
    const back = () => { if (document.visibilityState === 'visible') get(); };
    document.addEventListener('visibilitychange', back);
    return () => { alive = false; document.removeEventListener('visibilitychange', back); lock?.release?.().catch(() => {}); };
  }, []);

  /* ── the map, deeper: to street level while chasing, on Esri's street map (the radar's own map is put back by
     RadarScreen when the mode ends) ── */
  useEffect(() => {
    const before = map.getMaxZoom();
    map.setMaxZoom(19);
    const t = L.tileLayer(STREET, { maxNativeZoom: 19, maxZoom: 19, className: 'sc-street', keepBuffer: 2, crossOrigin: true }).addTo(map);
    t.bringToBack();
    return () => { t.remove(); map.setMaxZoom(before); };
  }, [map]);

  /* the Radar never scrolled to the tilted map's far edges (overflow: clip in the CSS; this for older browsers) */
  useEffect(() => {
    const root = map.getContainer().parentElement;
    if (!root) return undefined;
    const back = () => { if (root.scrollTop || root.scrollLeft) { root.scrollTop = 0; root.scrollLeft = 0; } };
    root.addEventListener('scroll', back, { passive: true });
    back();
    return () => root.removeEventListener('scroll', back);
  }, [map]);

  /* ── where you are ── */
  const [fix, setFix] = useState(null);                 // { lat, lon, accuracy, speed, heading, t }
  const [geoErr, setGeoErr] = useState(null);
  const fixRef = useRef(null);
  const onFixRef = useRef(() => {});
  const qs = DEV ? new URLSearchParams(window.location.search) : null;
  const sim = DEV ? qs.get('chaseSim') : null;
  const mock = DEV ? qs.get('chaseMock') : null;
  useEffect(() => {
    if (sim) return undefined;                          // the development drive feeds the positions
    if (!navigator.geolocation) { setGeoErr('This device can’t share where it is.'); return undefined; }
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

  /* ── where you are going, and the routes ── */
  const [dest, setDest] = useState(null);               // { name, lat, lon }
  const [candidate, setCandidate] = useState(null);     // a point pressed on the map, waiting for Go
  const [routes, setRoutes] = useState([]);             // prepared (lib/chaseNav), the fastest first
  const [sel, setSel] = useState(0);                    // the one chosen
  const route = routes[sel] || null;
  const [routeErr, setRouteErr] = useState(null);
  const [loadingRoute, setLoadingRoute] = useState(false);
  const [started, setStarted] = useState(false);
  const [arrived, setArrived] = useState(false);
  const [prog, setProg] = useState(null);               // the tracker's last answer
  const [rerouting, setRerouting] = useState(false);
  const trackerRef = useRef(null), startedRef = useRef(false), destRef = useRef(null), routeRef = useRef(null);
  const lastReroute = useRef(0), lastTold = useRef(0), reroutingRef = useRef(false), arrivalRef = useRef(null), arrivalDone = useRef(false);
  const fastestRef = useRef(true);                      // the fastest was chosen (else keep to the way picked)
  startedRef.current = started; destRef.current = dest; routeRef.current = route;

  /* one request for directions: { ok, status, body } */
  const ask = useCallback(async (from, to) => {
    const q = new URLSearchParams({ from: `${from.lat.toFixed(5)},${from.lon.toFixed(5)}`, to: `${to.lat.toFixed(5)},${to.lon.toFixed(5)}` });
    if (Number.isFinite(from.heading) && from.speed > 3) q.set('heading', String(Math.round(from.heading) % 360));
    const r = await fetch(`/api/chase/route?${q}`);
    return { ok: r.ok, status: r.status, body: await r.json().catch(() => null) };
  }, []);
  /* the routes from here to there, each prepared, the fastest first (null when there are none) */
  const getRoutes = useCallback(async (from, to) => {
    try {
      let res = null;
      if (DEV && mock) {
        const body = await mockRoutes(from, to, (f, t) => ask(f, t).then((x) => (x.ok ? x.body : null)));
        if (body?.route) res = { ok: true, status: 200, body };
      }
      if (!res) res = await ask(from, to);
      const j = res.body;
      if (res.status === 503 && j?.navigation === false) { setStatus((s) => ({ ...(s || {}), navigation: false })); return null; }
      if (!res.ok || !j?.route) { setRouteErr(j?.message || 'Directions aren’t available just now.'); return null; }
      setRouteErr(null);
      return (j.routes?.length ? j.routes : [j.route]).map(prepareRoute);
    } catch {
      setRouteErr('Directions aren’t available just now. Check your signal.');
      return null;
    }
  }, [ask, mock]);

  /* routes taken on: a new tracker for the one chosen. Returns what it has to say of the turn coming up, to go with the news of the new route,
     or to be left out where you have been told of that turn already */
  const adopt = useCallback((list, i = 0) => {
    const pr = list[i];
    const tr = createTracker(pr);
    const first = startedRef.current && fixRef.current ? tr.update(fixRef.current).say : [];
    trackerRef.current = tr;
    routeRef.current = pr;
    setRoutes(list);
    setSel(i);
    arrivalRef.current = Date.now() + pr.timeS * 1000;
    return first;
  }, []);
  /* of fresh routes, the one that keeps to what was chosen: the fastest, or the way you picked (-1: none of them goes that way) */
  const keepChoice = (old, list) => (fastestRef.current || !old ? 0 : pickSimilar(old, list));

  /* the routes for a destination as soon as there is a position to start from */
  const hasFix = !!fix;
  useEffect(() => {
    if (!dest || !navOn || !hasFix || started) return undefined;
    let alive = true;
    setLoadingRoute(true);
    getRoutes(fixRef.current, dest).then((list) => { if (alive && list) { fastestRef.current = true; adopt(list, 0); } })
      .finally(() => { if (alive) setLoadingRoute(false); });
    return () => { alive = false; };
  }, [dest, navOn, hasFix, started, getRoutes, adopt]);
  const choose = (i) => { fastestRef.current = i === 0; setSel(i); routeRef.current = routes[i]; if (routes[i]) arrivalRef.current = Date.now() + routes[i].timeS * 1000; };

  const reroute = useCallback(async () => {
    const f = fixRef.current, d = destRef.current, old = routeRef.current;
    if (!f || !d || reroutingRef.current || Date.now() - lastReroute.current < 15000) return;
    lastReroute.current = Date.now();
    reroutingRef.current = true;
    setRerouting(true);
    const list = await getRoutes(f, d);
    reroutingRef.current = false;
    setRerouting(false);
    if (list && startedRef.current) {
      const i = keepChoice(old, list);
      if (i < 0) fastestRef.current = true;                 // the way you picked is behind you: the fastest from here
      const fresh = list[Math.max(0, i)], first = adopt(list, Math.max(0, i));
      /* with the next turn in one line, which would cut it off. Not said of the very way you were on (a poor signal had put you beside it), and
         once a minute at most (somebody looking for a parking space) */
      const news = Date.now() - lastTold.current >= 60e3 && !(old && sameWay(old, fresh, 2) > 0.99) ? ['Okay, I’ve found you a new route.'] : [];
      if (news.length) lastTold.current = Date.now();
      narr.say([...news, ...first].join(' '), { kind: first.length ? 'turn' : 'info', force: true });
    }
  }, [getRoutes, adopt, narr]); // eslint-disable-line react-hooks/exhaustive-deps

  /* live traffic: the routes asked for again every five minutes; a new way is taken and said, and new queues. The way you picked is kept to:
     when none of the new routes goes that way, you go on with it as it is */
  const refresh = useCallback(async () => {
    const f = fixRef.current, d = destRef.current, old = routeRef.current, tr = trackerRef.current;
    if (!f || !d || !old || reroutingRef.current) return;
    const list = await getRoutes(f, d);
    if (!list || !startedRef.current) return;
    const i = keepChoice(old, list);
    if (i < 0) return;
    const along = tr?.along ?? 0;
    /* a way that parts from yours only later on is a new way too, but the turns coming up are the ones you know */
    const known = sameWay(old, list[i], 15) >= 0.7, same = known && sameWay(old, list[i]) >= 0.9;
    const was = arrivalRef.current;
    const first = adopt(list, i);
    if (!same) {
      if (!known) first.forEach((s) => narr.say(s, { kind: 'turn', force: true }));      // before the news, which it would cut off
      const jam = sparedBy(list[i], old, along);
      if (jam || fastestRef.current) {
        narr.say(jam ? `${trafficSpeech(jam)} I’ve found you a quicker way.` : 'Traffic’s changed, so I’ve found you a quicker way.',
          { kind: 'traffic', key: `newroute:${Math.round(list[i].total / 500)}`, force: true });
      } else narr.say('Your route’s changed a little further on.', { kind: 'traffic', key: 'variant' });      // the way you picked, not quite as it was
    } else if (was && arrivalRef.current - was >= 5 * 60e3) {
      narr.say(`Traffic’s added about ${durSpoken((arrivalRef.current - was) / 1000)}. We should get there around ${timeSpoken(arrivalRef.current)}.`,
        { kind: 'traffic', key: `later:${Math.round(arrivalRef.current / 300e3)}` });
    }
  }, [getRoutes, adopt, narr]); // eslint-disable-line react-hooks/exhaustive-deps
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

  /* ── the panels: their elements, for working out the part of the map you can see ── */
  const topRef = useRef(null), panelRef = useRef(null), headRef = useRef(null), menuRef = useRef(null);
  const puckRef = useRef(null), skyRef = useRef(null), searchRef = useRef(null);
  const [menuOpen, setMenuOpen] = useState(true);
  /* the part of the map you can see, for the driving camera: on a phone between the turn and the trip bar (as it
     is with the menu shut); on a computer the whole map */
  const camLayout = useCallback(() => {
    const root = map.getContainer().parentElement || map.getContainer();
    const r = root.getBoundingClientRect();
    const W = r.width, H = r.height;
    if (W >= 768) return { W, H, visTop: 0, visBottom: H, pivot: [W / 2, H * 0.45] };
    const turn = topRef.current?.querySelector('.sc-turn')?.getBoundingClientRect();
    const tab = parseFloat(getComputedStyle(root).getPropertyValue('--rs-tabbar')) || 0;
    const head = headRef.current?.offsetHeight || 80;
    const visTop = turn ? Math.max(0, turn.bottom - r.top) : 96;
    const visBottom = Math.max(visTop + 200, H - tab - 8 - head - 30);
    return { W, H, visTop, visBottom, pivot: [W / 2, visTop + (visBottom - visTop) * 0.42] };
  }, [map]);

  /* ── the camera ── */
  const camRef = useRef(null);
  const modeRef = useRef(null);
  const [camMode, setCamMode] = useState('follow');
  const camModeRef = useRef('follow');
  const [tilted, setTilted] = useState(false);
  useEffect(() => {
    const paint = ({ puck, sky, tilt }) => {
      const p = puckRef.current, s = skyRef.current;
      if (p) {
        if (puck) { p.style.display = ''; p.style.transform = `translate(${puck.x.toFixed(1)}px, ${puck.y.toFixed(1)}px) rotate(${(puck.rot ?? 0).toFixed(1)}deg)`; } else p.style.display = 'none';
      }
      if (s) { s.style.height = `${Math.round(sky + 64)}px`; s.style.opacity = String(Math.min(1, tilt / 14)); }
    };
    const cam = createCamera(map, { layout: camLayout, reduced: () => reducedRef.current, onFrame: paint, onLeave: () => setTilted(false) });
    camRef.current = cam;
    /* the screen turned or resized: the tilted map laid out again for it (watched on the Radar itself, which
       changes size after the window says so) */
    const root = map.getContainer().parentElement;
    let last = '';
    const ro = typeof ResizeObserver === 'function' && root ? new ResizeObserver(() => {
      const r = root.getBoundingClientRect(), k = `${Math.round(r.width)}x${Math.round(r.height)}`;
      if (k !== last) { last = k; cam.relayout(); }
    }) : null;
    ro?.observe(root);
    const onResize = () => cam.relayout();
    window.addEventListener('resize', onResize);
    return () => { ro?.disconnect(); window.removeEventListener('resize', onResize); cam.destroy(); camRef.current = null; };
  }, [map, camLayout]);

  /* ── each position ── */
  const [follow, setFollow] = useState(true);
  const followRef = useRef(true);
  followRef.current = follow;
  const placedAt = useRef(0);                           // the map is gliding there until a second after
  const zoomNow = () => (Number.isFinite(map.getZoom()) ? map.getZoom() : CHASE_ZOOM);
  /* the middle of the part of the map you can see (the flat map): on a phone between the top and the panel; on
     a computer to the right of the panel */
  const visible = () => {
    const r = map.getContainer().getBoundingClientRect();
    const top = topRef.current?.firstElementChild?.getBoundingClientRect(), dock = panelRef.current?.getBoundingClientRect();
    if (r.width >= 768) {
      const left = dock ? Math.max(0, dock.right - r.left) : 0;
      return { r, x: (left + r.width) / 2, y: r.height / 2 };
    }
    return { r, x: r.width / 2, y: ((top ? Math.max(0, top.bottom - r.top) : 0) + (dock ? Math.min(r.height, dock.top - r.top) : r.height)) / 2 };
  };
  /* the flat map onto a point, in the middle of the part you can see */
  const place = useCallback((p, { animate = true, zoom = null } = {}) => {
    if (camRef.current?.state !== 'off') return;
    const { r, x, y } = visible();
    const z = Number.isFinite(zoom) ? zoom : zoomNow();
    if (!map._loaded || r.width < 2 || r.height < 2) { try { map.setView(p, z, { animate: false }); } catch { /* not laid out */ } return; }
    const c = map.unproject(map.project(L.latLng(p[0], p[1]), z).add([r.width / 2 - x, r.height / 2 - y]), z);
    if (!Number.isFinite(c.lat) || !Number.isFinite(c.lng)) return;
    placedAt.current = animate ? Date.now() : 0;
    map.setView(c, z, { animate, duration: 0.7, easeLinearity: 1 });
  }, [map]); // eslint-disable-line react-hooks/exhaustive-deps
  const firstPlace = useRef(false);
  onFixRef.current = (f) => {
    const before = fixRef.current;
    fixRef.current = f;
    setFix(f);
    const tr = trackerRef.current;
    let u = null;
    if (tr && startedRef.current && !arrivalDone.current) {
      u = tr.update(f);
      setProg(u);
      u.say.forEach((s) => narr.say(s, { kind: 'turn', force: true }));
      if (u.arrived) { arrivalDone.current = true; setArrived(true); }
      else if (u.offRoute) reroute();
    }
    /* the driving camera: the view for where you are, and the car's glide to its new place */
    const cam = camRef.current;
    if (cam?.mode3d && u && tr) {
      const pr = tr.route;
      const onRoute = u.off < 30;
      const car = onRoute ? pointAt(pr, u.along) : [f.lat, f.lon];
      const queue = queueAhead(u.trafficAhead);
      const want = wantedMode({ speed: f.speed, next: u.next, queue, motorway: onMotorway(pr, u.seg) || isMotorwayRoad(u.next?.x?.prevRoad) });
      modeRef.current = nextMode(modeRef.current, want, Date.now(), { next: u.next, queue });
      const mode = modeRef.current.mode;
      if (mode !== camModeRef.current) { camModeRef.current = mode; setCamMode(mode); }
      const lay = camLayout();
      const target = cameraTarget(mode, { pr, along: u.along, car, heading: f.heading, speed: f.speed, next: u.next, queue, visH: lay.visBottom - lay.visTop });
      const ms = before ? clamp(f.t - before.t, 250, 2500) : 1000;
      cam.update({ car, carHeading: onRoute ? (routeBearing(pr, u.along, 25) ?? f.heading) : f.heading, ms, target });
      return;
    }
    if (cam && cam.state !== 'off') return;
    /* the flat map with you: at once the first time, then only when you have drifted from the middle (the radar
       is drawn again only when the map moves) */
    if (!firstPlace.current) { firstPlace.current = true; place([f.lat, f.lon], { animate: false, zoom: Math.max(CHASE_ZOOM, zoomNow()) }); return; }
    if (followRef.current && Date.now() - placedAt.current > 1000 && !map._animatingZoom) {
      const v = visible();
      const pt = map.latLngToContainerPoint([f.lat, f.lon]);
      if (Math.hypot(pt.x - v.x, pt.y - v.y) > 30) place([f.lat, f.lon]);
    }
  };
  /* moved by hand: no longer following (on the flat map Leaflet says so; on the tilted one, which takes no
     touches, the first touch, click or wheel flattens it) */
  useEffect(() => {
    const stop = () => setFollow(false);
    const el = map.getContainer();
    const touch = () => { if (camRef.current?.mode3d) setFollow(false); };
    map.on('dragstart', stop);
    el.addEventListener('pointerdown', touch, { passive: true, capture: true });
    el.addEventListener('wheel', touch, { passive: true, capture: true });
    return () => { map.off('dragstart', stop); el.removeEventListener('pointerdown', touch, { capture: true }); el.removeEventListener('wheel', touch, { capture: true }); };
  }, [map]);
  /* into the driving view when driving and following; out of it (flat, north up) otherwise */
  const want3d = started && follow && !arrived && !!route && hasFix;
  useEffect(() => {
    const cam = camRef.current;
    if (!cam) return;
    if (want3d) {
      const f = fixRef.current, tr = trackerRef.current, pr = routeRef.current;
      const lay = camLayout();
      modeRef.current = null;
      const t = cameraTarget('follow', { pr, along: tr?.along ?? 0, car: [f.lat, f.lon], heading: f.heading, speed: f.speed, visH: lay.visBottom - lay.visTop });
      setTilted(true);
      cam.enter({ centre: [f.lat, f.lon], zoom: t.zoom });
    } else cam.leave();
  }, [want3d]); // eslint-disable-line react-hooks/exhaustive-deps
  const recentre = () => {
    setFollow(true);
    if (!(started && route && !arrived) && fixRef.current) place([fixRef.current.lat, fixRef.current.lon], { zoom: Math.max(zoomNow(), started ? 16 : CHASE_ZOOM - 1) });
  };
  /* arrived: the flat map on the destination, close */
  useEffect(() => {
    if (!arrived) return undefined;
    const t = setTimeout(() => { if (fixRef.current) place([fixRef.current.lat, fixRef.current.lon], { zoom: 16 }); }, 2200);
    return () => clearTimeout(t);
  }, [arrived]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── a destination by pressing and holding the map (or a right click on a computer); on the tilted map the
     place under the finger is worked out by the camera ── */
  useEffect(() => {
    const el = map.getContainer();
    let timer = null, startAt = null, lastPick = 0;
    const pick = (ll) => {
      if (!ll || Date.now() - lastPick < 1200) return;
      lastPick = Date.now();
      navigator.vibrate?.(15);
      setCandidate({ lat: ll.lat, lon: ll.lng, name: 'Point on the map' });
      setMenuOpen(true);
    };
    const under = (cx, cy) => {
      const r = (el.parentElement || el).getBoundingClientRect();
      try { return camRef.current ? camRef.current.screenToLatLng(cx - r.left, cy - r.top) : map.containerPointToLatLng([cx - r.left, cy - r.top]); } catch { return null; }
    };
    const clear = () => { clearTimeout(timer); timer = null; startAt = null; };
    const down = (e) => {
      if (e.touches.length !== 1) { clear(); return; }
      const t = e.touches[0];
      startAt = { x: t.clientX, y: t.clientY, ll: under(t.clientX, t.clientY) };
      clearTimeout(timer);
      timer = setTimeout(() => { if (startAt) pick(startAt.ll); clear(); }, 650);
    };
    const move = (e) => { if (startAt && e.touches[0] && Math.hypot(e.touches[0].clientX - startAt.x, e.touches[0].clientY - startAt.y) > 10) clear(); };
    const ctx = (e) => { e.preventDefault(); pick(under(e.clientX, e.clientY)); };
    el.addEventListener('touchstart', down, { passive: true });
    el.addEventListener('touchmove', move, { passive: true });
    el.addEventListener('touchend', clear, { passive: true });
    el.addEventListener('touchcancel', clear, { passive: true });
    el.addEventListener('contextmenu', ctx);
    return () => {
      clear();
      el.removeEventListener('touchstart', down); el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', clear); el.removeEventListener('touchcancel', clear);
      el.removeEventListener('contextmenu', ctx);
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
  const goTo = (p) => {
    setQ(''); setResults([]); setCandidate(null);
    setRoutes([]); setSel(0); setProg(null); setArrived(false); setStarted(false); arrivalDone.current = false; trackerRef.current = null; setRouteErr(null);
    setDest({ name: p.name, lat: p.lat, lon: p.lon, region: p.region || '' });
    setMenuOpen(true);
  };
  const start = () => {
    narr.unlock();
    const pr = routeRef.current;
    if (!pr) return;
    trackerRef.current = createTracker(pr);
    arrivalDone.current = false;
    setStarted(true);
    setFollow(true);
    setMenuOpen(false);
    const delay = pr.delayS || 0;
    narr.say(`Off we go to ${dest.name}. That’s ${distSpoken(pr.total)}, about ${durSpoken(pr.timeS)}.${delay >= 120 ? ` There’s about ${durSpoken(delay)} of traffic on the way.` : ''}`,
      { kind: 'info', force: true });
  };
  const endRoute = () => {
    narr.stop();
    setStarted(false); setDest(null); setRoutes([]); setSel(0); setProg(null); setArrived(false); setRouteErr(null);
    arrivalDone.current = false; trackerRef.current = null;
    setFollow(true);
    setMenuOpen(true);
  };

  /* ── the radar's scans, the rain's motion, lightning, warnings ── */
  /* `radarSince`: the radar has stopped, its last scan from then. That says nothing of the rain near you now, so nothing is worked out from it */
  const scans = useMemo(() => (radarSince != null ? [] : frames.filter((f) => f.kind === 'radar' && f.crop).map((f) => ({ crop: f.crop, tcrop: f.tcrop, valid: f.valid }))), [frames, radarSince]);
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
  const [strikesAt, setStrikesAt] = useState(null);   // when they were last read; 0 when they could not be: "none near you" is said only of strikes that were read
  useEffect(() => {
    let alive = true;
    const load = () => fetch(`/api/lightning/strikes?from=${Date.now() - 20 * 60e3}&uk=all`).then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (alive) { if (j) setStrikes((j.strikes || []).map(([t, la, lo]) => [t, la, lo])); setStrikesAt((was) => (j ? Date.now() : was ?? 0)); } })
      .catch(() => { if (alive) setStrikesAt((was) => was ?? 0); });
    load();
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 60e3);
    return () => { alive = false; clearInterval(t); };
  }, []);

  const [warnings, setWarnings] = useState({ met: [], aiw: [], read: null });
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const [met, aiw] = await Promise.all([
        mwuk.entities.CachedWarnings.list('-fetched_at', 1).then((r) => (Array.isArray(r?.[0]?.all_warnings) ? r[0].all_warnings : [])).catch(() => null),
        fetch('/api/aiw/active').then((r) => (r.ok ? r.json() : null)).then((j) => j && (j.items || []).filter((w) => !w.isTest && w.status === 'active'
          && (w.countryCodes || []).some((c) => ['GB', 'IE', 'IM', 'JE', 'GG'].includes(c)))).catch(() => null),
      ]);
      /* a read that fails leaves what is there */
      if (alive) setWarnings((was) => ({ met: met ? met.filter((w) => !isWithdrawn(w)) : was.met, aiw: aiw || was.aiw, read: !!met || !!was.read }));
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
  /* the storms on each route to choose from (before you set off) */
  const risks = useMemo(() => {
    const f = fixRef.current;
    if (started || !f || !newest || routes.length < 1) return [];
    return routes.map((pr) => routeRisk(assess({ scan: newest, motion, strikes, me: [f.lat, f.lon], ahead: routeAhead(pr, 0, { stepM: 1000, maxS: HORIZON_S }), now: Date.now(), proj }).route));
  }, [routes, newest, motion, strikes, tick, started]); // eslint-disable-line react-hooks/exhaustive-deps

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

  /* ── the storms, said when they matter (calm and clear; all of it can be turned off in the menu) ── */
  const hailSaid = useRef(null);
  useEffect(() => {
    if (!storm || !safetyOk || !stormVoice) return;
    const turnSoon = prog?.next && fix?.speed > 1 && prog.next.distM / Math.max(fix.speed, 5) < 25;
    const rt = started ? storm.route : (route ? null : storm.here);
    /* possible hail on the route: always said (cutting in), again if it comes 5 minutes nearer or after 10 minutes */
    const hail = rt?.hail;
    if (hail) {
      const h = hailSaid.current;
      if (!h || h.inS - hail.inS >= 300 || Date.now() - h.at > 10 * 60e3) {
        narr.say(hail.inS < 90
          ? `Possible hail ${started ? 'on the road ahead' : 'where you are'} now. Find somewhere safe to stop.`
          : `Possible hail ${started ? 'on your route' : 'heading your way'} in about ${durSpoken(hail.inS)}. If you can, find somewhere safe to stop before then.`,
        { kind: 'hazard', force: true });
        hailSaid.current = { inS: hail.inS, at: Date.now() };
      }
    } else hailSaid.current = null;
    if (turnSoon) return;
    const heavy = rt?.heavy;
    if (heavy && !hail) {
      const word = heavyWord(heavy.kind);
      narr.say(heavy.inS < 90
        ? `${word} ${started ? 'on the road ahead' : 'where you are'} now. Take it steady.`
        : started ? `${word} on your route in about ${durSpoken(heavy.inS)}.` : `${word} should reach you in about ${durSpoken(heavy.inS)}.`,
      { kind: 'route', key: `heavy:${started}:${Math.round(heavy.inS / 600)}` });
    }
    if (rt?.lightning) {
      narr.say(rt.lightning.inS < 90 ? 'There’s lightning close by.' : `Lightning ${started ? 'on your route' : 'could reach you'} in about ${durSpoken(rt.lightning.inS)}.`,
        { kind: 'route', key: `ltgroute:${Math.round(rt.lightning.inS / 600)}` });
    }
    const nl = storm.nearestLightning;
    if (nl && nl.ageMin <= 10) {
      const band = nl.distKm < 5 ? 5 : nl.distKm < 10 ? 10 : nl.distKm < 20 ? 20 : null;
      const mt = motionText(storm.motion);
      if (band) narr.say(`Lightning ${milesSpoken(nl.distKm * 1000)} to the ${nl.dir}${mt ? `, and the storms are ${mt}` : ''}.`, { kind: 'storm', key: `ltg:${band}` });
    }
    for (const w of warnOn) {
      narr.say(warningSpeech(w, started || !!route), { kind: 'storm', key: `warn:${w.id}` });
    }
  }, [storm, warnOn]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── on the map ── */
  useEffect(() => {
    const panes = [['chaseTraffic', 330], ['chaseRoute', 440], ['chaseAlt', 445], ['chaseMarks', 620]];
    for (const [p, z] of panes) if (!map.getPane(p)) { map.createPane(p); map.getPane(p).style.zIndex = z; map.getPane(p).style.pointerEvents = 'none'; }
    return undefined;
  }, [map]);
  /* live traffic: TomTom's flow tiles through our server, fresh every two minutes, on the flat map only (the
     driving view shows the traffic on the route itself; tiles of every street at street level would spend the
     day's allowance in an hour), and never finer than zoom 15 for the same reason */
  const [tileV, setTileV] = useState(() => Math.floor(Date.now() / 120e3));
  useEffect(() => { const t = setInterval(() => setTileV(Math.floor(Date.now() / 120e3)), 30e3); return () => clearInterval(t); }, []);
  const trafficLayer = useRef(null);
  useEffect(() => {
    if (!navOn || !trafficOn || tilted) return undefined;
    const t = L.tileLayer(`/api/chase/traffic/{z}/{x}/{y}.png?dark=${isDark ? 1 : 0}&v={v}`, {
      pane: 'chaseTraffic', minZoom: 7, maxNativeZoom: 15, tileSize: 256, opacity: 0.95, v: tileV, keepBuffer: 1, updateWhenIdle: true,
    }).addTo(map);
    trafficLayer.current = t;
    return () => { t.remove(); trafficLayer.current = null; };
  }, [map, navOn, trafficOn, isDark, tilted]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = trafficLayer.current; if (t && t.options.v !== tileV) { t.options.v = tileV; t.redraw(); } }, [tileV]);

  /* you on the flat map: an arrow the way you are going (a dot when still); on the tilted map the car is drawn
     upright over it (the puck) */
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

  /* the line's width for the zoom (wider close in, where the roads themselves are wide) */
  const [zoomKey, setZoomKey] = useState(() => Math.round(map.getZoom() || CHASE_ZOOM));
  useEffect(() => {
    const z = () => setZoomKey(Math.round(map.getZoom()));
    map.on('zoomend', z);
    return () => { map.off('zoomend', z); };
  }, [map]);
  /* the routes: the others (before you start) pale under the chosen one, each tappable; the chosen one in the
     traffic's colours over a darker casing, from where you are on */
  const seg = started && prog ? prog.seg || 0 : 0;
  const segKey = started ? Math.floor(seg / 3) : -1;
  useEffect(() => {
    if (!routes.length || !route) return undefined;
    const pal = LINE[isDark ? 'dark' : 'light'];
    const w = zoomKey >= 16 ? 13 : zoomKey >= 14 ? 10 : zoomKey >= 11 ? 8 : 6, cw = w + (zoomKey >= 14 ? 6 : 4);
    const g = L.layerGroup();
    const line = (pts, color, weight, extra = {}) => L.polyline(pts, { pane: 'chaseRoute', color, weight, opacity: 1, interactive: false, lineJoin: 'round', lineCap: 'round', ...extra }).addTo(g);
    if (!started) {
      routes.forEach((r, i) => {
        if (i === sel) return;
        line(r.points, pal.alt[1], cw);
        line(r.points, pal.alt[0], w);
        L.polyline(r.points, { pane: 'chaseAlt', color: '#000', opacity: 0, weight: Math.max(28, cw + 12), interactive: true, bubblingMouseEvents: false })
          .on('click', () => choose(i)).addTo(g);
      });
    }
    const from = started && prog ? Math.max(0, seg) : 0;
    const runs = trafficRuns(route, from);
    const slice = (r) => route.points.slice(r.from, r.to + 1);
    for (const r of runs) line(slice(r), pal[r.cls][1], cw);
    for (const r of runs) line(slice(r), pal[r.cls][0], w);
    /* a closure: white dashes along it too */
    for (const t of route.traffic || []) {
      if (t.kind !== 'closure' || t.to <= from) continue;
      line(route.points.slice(Math.max(t.from, from), t.to + 1), '#ffffff', Math.max(2, w * 0.3), { dashArray: '6 9', lineCap: 'butt' });
    }
    g.addTo(map);
    return () => g.remove();
  }, [routes, sel, segKey, map, isDark, started, zoomKey]); // eslint-disable-line react-hooks/exhaustive-deps
  /* new routes: all of them in view until you start */
  useEffect(() => {
    if (!routes.length || started || camRef.current?.state !== 'off') return;
    const r = map.getContainer().getBoundingClientRect();
    const top = topRef.current?.getBoundingClientRect(), dock = panelRef.current?.getBoundingClientRect();
    setFollow(false);
    const desk = r.width >= 768;
    try {
      map.fitBounds(L.latLngBounds(routes.flatMap((x) => [x.points[0], ...x.points.filter((_, i) => i % 8 === 0), x.points[x.points.length - 1]])), {
        paddingTopLeft: [desk && dock ? dock.right - r.left + 24 : 24, (top && top.height ? top.bottom - r.top : 60) + 16],
        paddingBottomRight: [24, (!desk && dock ? r.bottom - dock.top : 24) + 16], maxZoom: 14, animate: true,
      });
    } catch { /* not laid out */ }
  }, [routes]); // eslint-disable-line react-hooks/exhaustive-deps

  /* incidents near the route ahead (the next 40 km), every 10 minutes or 25 km, when wanted */
  const [incidents, setIncidents] = useState([]);
  const incAt = useRef({ t: 0, along: -1e9, key: '' });
  useEffect(() => {
    if (!route || !navOn || !incidentsOn) { setIncidents([]); return; }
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
  }, [route, alongKey, navOn, started, incidentsOn]); // eslint-disable-line react-hooks/exhaustive-deps
  /* only those close to the route */
  const nearRoute = useMemo(() => (route && incidentsOn ? incidents.filter((x) => (snap(route, x.at, 0)?.off ?? 1e9) < 300) : []), [incidents, route, incidentsOn]);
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
      icon: L.divIcon({ className: `sc-meet is-${meet.k}`, iconSize: [0, 0], html: `<span>${meet.inS < 90 ? 'Now' : `${Math.round(meet.inS / 60)} min`}</span>` }) }).addTo(map);
    return () => m.remove();
  }, [meetKey, map]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── the development drive (never in the build): see chaseDev.js ── */
  useEffect(() => {
    if (!DEV || !sim) return undefined;
    const stop = startSim({ mode: sim, feed: (f) => onFixRef.current(f), tracker: () => trackerRef.current, started: () => startedRef.current });
    const to = qs.get('chaseTo');
    if (to) {
      const [lat, lon] = to.split(',').map(Number);
      if (Number.isFinite(lat) && Number.isFinite(lon)) setTimeout(() => goTo({ name: qs.get('chaseToName') || 'Destination', lat, lon }), 300);
    }
    return stop;
  }, [sim]); // eslint-disable-line react-hooks/exhaustive-deps
  /* the storm results and the camera, for checking on the development preview */
  useEffect(() => { if (DEV) window.__chaseStorm = { storm, warnOn, motion, camMode: camModeRef.current, routes: routes.length, sel }; }, [storm, warnOn, motion, routes, sel, camMode]);

  /* the menu: kept out of reach of the keyboard and screen readers while shut */
  useEffect(() => { if (menuRef.current) menuRef.current.inert = !menuOpen; }, [menuOpen]);

  /* ── what is on the screen ── */
  const next = prog?.next;
  const remainingS = started && prog ? prog.remainingS : route?.timeS;
  const remainingM = started && prog ? prog.remainingM : route?.total;
  /* the traffic delay: TomTom's own total for the route before you set off (as on its card), then what is left ahead */
  const delayAhead = !route ? 0 : started && prog ? prog.trafficAhead.reduce((s, t) => s + (t.delayS || 0), 0) : (route.delayS || 0);
  const arriveAt = remainingS != null ? Date.now() + remainingS * 1000 : null;
  const destDir = dest && fix ? `${milesText(metres([fix.lat, fix.lon], [dest.lat, dest.lon]))} ${SHORT[compass(bearing([fix.lat, fix.lon], [dest.lat, dest.lon]))]}` : null;
  const candDir = candidate && fix ? `${milesText(metres([fix.lat, fix.lon], [candidate.lat, candidate.lon]))} ${compass(bearing([fix.lat, fix.lon], [candidate.lat, candidate.lon]))} of you` : null;
  const driving = started && route && !arrived;
  const turn = next ? turnText(next.x) : null;
  /* the junction card: the road, the junction or roundabout exit, the signs and the lanes, coming up to it */
  const jx = driving && next && (camMode === 'junction' || next.distM < Math.max(junctionRange(fix?.speed || 0), fix?.speed > 20 ? 1600 : 400)) ? next.x : null;
  const jLanes = jx ? lanesFor(route, jx) : null;
  const jRoads = jx ? ukRoads(jx.roads).slice(0, 2) : [];
  const jExit = jx && jx.exit && /EXIT/.test(jx.maneuver || '') ? String(jx.exit) : null;
  const showJunction = !!jx && (jRoads.length || jExit || jx.signpost || jLanes || jx.roundaboutExit);

  /* the one storm line that matters most, and the alert colour */
  const rt = storm ? ((started || route) ? storm.route : storm.here) : null;
  const where = (started || route) ? 'on your route' : 'reaching you';
  let alert = null;
  if (rt?.hail) alert = { k: 'hail', icon: CloudHail, text: `Possible hail ${where}`, when: rt.hail.inS };
  else if (rt?.heavy) alert = { k: 'heavy', icon: CloudRain, text: `${heavyWord(rt.heavy.kind)} ${where}`, when: rt.heavy.inS };
  else if (rt?.lightning) alert = { k: 'ltg', icon: CloudLightning, text: `Lightning ${where}`, when: rt.lightning.inS };
  else if (warnOn[0]) alert = { k: `warn-${warnOn[0].severity.toLowerCase()}`, icon: TriangleAlert, text: `${warnOn[0].severity} warning: ${warnOn[0].what}`, when: null };

  const strikesKnown = strikesAt > 0 && Date.now() - strikesAt < 5 * 60e3;
  const stormLine = !fix ? (geoErr || 'Finding where you are…')
    : storm?.nearestLightning ? `Lightning ${milesText(storm.nearestLightning.distKm * 1000)} ${SHORT[storm.nearestLightning.dir]}`
      : storm?.nearestHeavy ? `${heavyWord(storm.nearestHeavy.kind)} ${milesText(storm.nearestHeavy.distKm * 1000)} ${SHORT[storm.nearestHeavy.dir]}`
        : radarSince != null ? 'Radar outage: rain near you can’t be seen' : newest ? (strikesKnown || strikesAt == null ? 'No heavy rain or lightning within 40 miles' : 'No heavy rain within 40 miles; lightning not known') : 'Radar loading…';
  const stormRows = [];
  if (storm) {
    if (storm.nearestHeavy) stormRows.push(['Nearest heavy rain', `${heavyWord(storm.nearestHeavy.kind)} ${milesText(storm.nearestHeavy.distKm * 1000)} ${storm.nearestHeavy.dir}${storm.nearestHeavy.hail ? ', possible hail' : ''}`]);
    else if (newest || radarSince != null) stormRows.push(['Nearest heavy rain', newest ? 'None within 40 miles' : 'Not known: radar outage']);
    if (storm.nearestLightning) stormRows.push(['Nearest lightning', `${milesText(storm.nearestLightning.distKm * 1000)} ${storm.nearestLightning.dir}, ${Math.max(1, Math.round(storm.nearestLightning.ageMin))} min ago`]);
    else stormRows.push(['Nearest lightning', strikesKnown ? 'None within 40 miles in 10 min' : strikesAt == null ? 'Loading…' : 'Not known: lightning outage']);
    stormRows.push(['Rain moving', motion ? (motion.sure ? (motion.speed < 2.2 ? 'Barely moving' : `${compass(motion.toward)}, ${motion.mph} mph`) : 'Not clear yet') : newest ? 'Too little rain to follow' : radarSince != null ? 'Not known: radar outage' : '…']);
    if (rt?.hail) stormRows.push(['Possible hail', `${where}, ${minsText(rt.hail.inS)}${rt.hail.distM > 500 ? `, ${distText(rt.hail.distM)} ahead` : ''}`]);
    if (rt?.heavy) stormRows.push([heavyWord(rt.heavy.kind), `${where}, ${minsText(rt.heavy.inS)}${rt.heavy.distM > 500 ? `, ${distText(rt.heavy.distM)} ahead` : ''}`]);
    if (rt?.lightning) stormRows.push(['Lightning', `${where}, ${minsText(rt.lightning.inS)}`]);
    if (warnings.read === false) stormRows.push(['Weather warnings', 'Could not be loaded']);
    for (const w of warnOn) stormRows.push([`${w.severity} warning`, `${w.what} (${w.who})${w.inS > 90 ? `, in ${durText(w.inS)}` : ''}`]);
  }
  const radarAge = radarSince != null ? `Radar outage: the Met Office has sent nothing since ${hhmm(radarSince)}` : newest ? `Radar ${hhmm(newest.valid)} · looks ahead 1 hour` : 'Radar loading…';
  const credit = `${CREDIT}${navOn ? ' · traffic and directions © TomTom' : ''}`;
  const showRecentre = !follow && fix && (started || !route);
  const best = voices[0];

  return (
    <div className="sc" data-started={started ? '1' : '0'} data-tilted={tilted ? '1' : '0'}>
      {/* the sky beyond the tilted map, and you on it (both placed each frame by the camera) */}
      <div ref={skyRef} className="sc-sky" aria-hidden="true" />
      <div ref={puckRef} className="sc-puck" aria-hidden="true" style={{ display: 'none' }}><i /></div>

      {/* the top: the next turn while driving, the junction coming up, the storm alert */}
      <div ref={topRef} className="sc-top">
        {driving ? (
          <div className="sc-turn lq" role="status" aria-live="polite">
            {next ? (
              <>
                <span className="sc-turn-icon"><TurnIcon m={next.x.maneuver} /></span>
                <span className="sc-turn-text">
                  <b>{distText(next.distM)}</b>
                  <span>{rerouting ? 'Finding a new route…' : turn.main}</span>
                  {!rerouting && turn.sub && <small>{turn.sub}</small>}
                </span>
              </>
            ) : <span className="sc-turn-text"><b>Follow the route</b></span>}
          </div>
        ) : arrived ? (
          <div className="sc-turn lq is-arrived" role="status"><span className="sc-turn-icon"><Flag /></span><span className="sc-turn-text"><b>You’ve arrived</b><span>{dest?.name}</span></span></div>
        ) : null}
        {showJunction && !rerouting && (
          <div className="sc-junction lq" aria-label="Junction ahead">
            <div className="sc-junction-signs">
              {jExit && <span className="sc-shield is-j">J{jExit}</span>}
              {jRoads.map((r) => <Shield key={r} road={r} />)}
              {Number.isInteger(jx.roundaboutExit) && <span className="sc-rbt">{['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'][jx.roundaboutExit - 1] || jx.roundaboutExit} exit</span>}
              {jx.signpost && <span className="sc-sign">{jx.signpost.replace(/\//g, ' · ')}</span>}
            </div>
            {jLanes && <div className="sc-lanes" aria-label={`Lanes: use ${jLanes.filter((l) => l.follow).length} of ${jLanes.length}`}>{jLanes.map((l, i) => <Lane key={i} lane={l} />)}</div>}
          </div>
        )}
        {alert && (
          <button type="button" className={`sc-alert is-${alert.k}`} onClick={() => setMenuOpen(true)}>
            <alert.icon aria-hidden="true" />
            <span>{alert.text}{alert.when != null ? ` · ${minsText(alert.when)}` : ''}</span>
          </button>
        )}
        {lastLine && !muted && Date.now() - lastLine.at < 9000 && <p className="sc-said" aria-hidden="true">“{lastLine.text}”</p>}
      </div>
      {!started && (
        <button type="button" className="sc-leave lq" onClick={onEnd} aria-label="Leave storm chase"><X /></button>
      )}

      {/* the bottom: the arrow, the trip, and the menu under it (which pushes the trip up as it opens) */}
      <div ref={panelRef} className={`sc-panel lq${menuOpen ? ' is-open' : ''}`}>
        <div className="sc-above">
          <p className="sc-credit">{credit}</p>
          {showRecentre && (
            <button type="button" className="sc-recentre lq" onClick={recentre}><LocateFixed aria-hidden="true" /><span>Re-centre</span></button>
          )}
        </div>
        <div ref={headRef} className="sc-head">
          <button type="button" className="sc-handle" onClick={() => setMenuOpen((o) => !o)} aria-expanded={menuOpen} aria-controls="sc-menu"
            aria-label={menuOpen ? 'Close the navigation menu' : 'Open the navigation menu'}>
            <ChevronUp aria-hidden="true" />
          </button>
          {route ? (
            <div className="sc-trip" role="group" aria-label="Your trip">
              <span><b>{arriveAt ? hhmm(arriveAt) : '–'}</b><small>arrive</small></span>
              <span><b>{remainingS != null ? <Units text={durText(remainingS)} /> : '–'}</b><small>{started ? 'left' : 'time'}</small></span>
              <span><b>{remainingM != null ? <Units text={distText(remainingM)} /> : '–'}</b><small>{started ? 'to go' : 'distance'}</small></span>
              <span className={delayAhead >= 60 ? 'is-delay' : ''}><b>{delayAhead >= 60 ? <Units text={`+${durText(delayAhead)}`} /> : 'None'}</b><small>traffic delay</small></span>
            </div>
          ) : (
            <button type="button" className="sc-status" onClick={() => { setMenuOpen(true); setTimeout(() => searchRef.current?.focus(), 350); }}>
              <b>{dest ? dest.name : candidate ? 'Go to this point?' : 'Where to?'}</b>
              <small><CloudLightning aria-hidden="true" />{stormLine}</small>
            </button>
          )}
        </div>
        <div className="sc-menuwrap">
          <div ref={menuRef} id="sc-menu" className="sc-menu" role="region" aria-label="Navigation menu">
            <div className="sc-menu-in">
              {/* the routes to choose from */}
              {!started && routes.length > 0 && (
                <section className="sc-sec">
                  <h3 className="sc-h">{routes.length > 1 ? `${routes.length} routes` : 'Route'}</h3>
                  <div className="sc-routes" role="radiogroup" aria-label="Routes">
                    {routes.map((r, i) => {
                      const via = routeVia(r);
                      const risk = risks[i];
                      const slower = i > 0 ? r.timeS - routes[0].timeS : 0;
                      return (
                        <button key={`${i}|${r.total}`} type="button" role="radio" aria-checked={i === sel} className={`sc-route${i === sel ? ' is-on' : ''}`} onClick={() => choose(i)}>
                          <span className="sc-route-top"><b>{durText(r.timeS)}</b>{i === 0 ? <em>Fastest</em> : slower >= 60 ? <em className="is-slower">{durText(slower)} slower</em> : <em className="is-slower">About the same</em>}</span>
                          <span className="sc-route-line">{distText(r.total)}{via ? ` · via ${via}` : ''}</span>
                          <span className={`sc-route-line${r.delayS >= 60 ? ' is-delay' : ''}`}>{r.delayS >= 60 ? `+${durText(r.delayS)} in traffic` : 'No traffic delays'}</span>
                          {newest && <span className={`sc-risk is-${risk ? risk.k : 'none'}`}>{risk ? `${risk.text} ${minsText(risk.inS)}` : 'No storms seen on it'}</span>}
                        </button>
                      );
                    })}
                  </div>
                  {routes.length > 1 && <p className="sc-hint">Tap a route, or a line on the map.</p>}
                  {alert && <p className={`sc-warnline is-${alert.k}`}>{alert.text}{alert.when != null ? ` ${minsText(alert.when)}` : ''}. Check before you set off.</p>}
                  {nearRoute.length > 0 && <p className="sc-note">{nearRoute.length === 1 ? `1 incident on the way: ${nearRoute[0].text}${nearRoute[0].roads[0] ? ` (${nearRoute[0].roads[0]})` : ''}` : `${nearRoute.length} incidents on the way`}</p>}
                  <div className="sc-btns2">
                    <button type="button" className="sc-btn is-go" onClick={start}><Navigation2 />Start</button>
                    <button type="button" className="sc-btn" onClick={endRoute}>Cancel</button>
                  </div>
                </section>
              )}

              {/* where to */}
              {!started ? (
                <section className="sc-sec">
                  <h3 className="sc-h">Where to?</h3>
                  <div className="sc-search">
                    <Search aria-hidden="true" />
                    <input ref={searchRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder={dest ? dest.name : 'Search for a place'} aria-label="Search for where to go"
                      enterKeyHint="search" autoComplete="off" />
                    {searching && <Loader2 className="animate-spin" aria-hidden="true" />}
                    {q && <button type="button" className="sc-clear" onClick={() => setQ('')} aria-label="Clear the search"><X /></button>}
                  </div>
                  {results.length > 0 && (
                    <ul className="sc-results" role="listbox" aria-label="Places">
                      {results.map((p) => (
                        <li key={`${p.name}|${p.lat}|${p.lon}`}>
                          <button type="button" role="option" aria-selected="false" onClick={() => goTo(p)}><b>{p.name}</b><small>{p.region}</small></button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {!dest && !candidate && !results.length && <p className="sc-hint">Or press and hold the map to pick a point.</p>}
                  {candidate && !dest && (
                    <div className="sc-card">
                      <b>Go to this point?</b>
                      <small>{candDir || 'Waiting for your location'}</small>
                      <div className="sc-btns2">
                        <button type="button" className="sc-btn is-go" onClick={() => goTo(candidate)}>Go here</button>
                        <button type="button" className="sc-btn" onClick={() => setCandidate(null)}>Cancel</button>
                      </div>
                    </div>
                  )}
                  {dest && (
                    <div className="sc-card">
                      <b>{dest.name}</b>
                      <small>{[dest.region, destDir].filter(Boolean).join(' · ')}</small>
                      {!navOn && status && <p className="sc-off">Navigation isn’t switched on yet. The storms and the radar still follow you.</p>}
                      {navOn && loadingRoute && <p className="sc-note"><Loader2 className="animate-spin" /> Finding routes…</p>}
                      {navOn && !hasFix && <p className="sc-note">Waiting for your location…</p>}
                      {routeErr && <p className="sc-off">{routeErr}</p>}
                    </div>
                  )}
                </section>
              ) : (
                <section className="sc-sec">
                  <h3 className="sc-h">Your trip</h3>
                  <div className="sc-card">
                    <b>{arrived ? 'You’ve arrived at' : 'Going to'} {dest?.name}</b>
                    {route && <small>{[routeVia(route) && `via ${routeVia(route)}`, rerouting && 'finding a new route…'].filter(Boolean).join(' · ') || ' '}</small>}
                  </div>
                  <button type="button" className="sc-btn is-end is-wide" onClick={endRoute}><X /><span>{arrived ? 'Done' : 'End route'}</span></button>
                </section>
              )}

              {/* the storms */}
              <section className="sc-sec">
                <h3 className="sc-h">Storms</h3>
                <p className="sc-stormline"><CloudLightning aria-hidden="true" /><span>{stormLine}{fix && motion?.sure && motion.speed >= 2.2 ? ` · moving ${SHORT[compass(motion.toward)]} ${motion.mph} mph` : ''}</span></p>
                <div className="sc-storm" role="region" aria-label="Storms">
                  {stormRows.map(([k, v]) => <div key={k} className="sc-storm-row"><span>{k}</span><b>{v}</b></div>)}
                  <small className="sc-storm-foot">{radarAge}. A guide only: the radar can’t see hail itself.</small>
                </div>
              </section>

              {/* the voice */}
              <section className="sc-sec">
                <h3 className="sc-h">Voice</h3>
                <Toggle label="Voice directions" note={narr.available ? null : 'This device has no voice'} on={!muted && narr.available} onChange={(v) => setMuted(!v)} disabled={!narr.available} />
                <Toggle label="Spoken storm alerts" note="Hail, heavy rain, lightning and warnings" on={stormVoice} onChange={setStormVoice} />
                {voices.length > 0 && (
                  <div className="sc-voice">
                    <label htmlFor="sc-voice-pick">Voice</label>
                    <div className="sc-voice-row">
                      <select id="sc-voice-pick" value={voiceUri || ''} onChange={(e) => setVoiceUri(e.target.value)}>
                        <option value="">Best on this device{best ? ` (${voiceLabel(best)})` : ''}</option>
                        {voices.map((v) => <option key={v.voiceURI || v.name} value={v.voiceURI || v.name}>{voiceLabel(v)}</option>)}
                      </select>
                      <button type="button" className="sc-btn" onClick={() => narr.test()}><Volume2 /><span>Test</span></button>
                    </div>
                  </div>
                )}
              </section>

              {/* the map */}
              <section className="sc-sec">
                <h3 className="sc-h">Map</h3>
                <Toggle label="Live traffic on the map" note={navOn ? 'Every road, when the map is flat. The route always shows its own traffic.' : 'Not available yet'} on={trafficOn && navOn} onChange={setTrafficOn} disabled={!navOn} />
                <Toggle label="Incidents" note="Crashes, closures and roadworks near the route" on={incidentsOn && navOn} onChange={setIncidentsOn} disabled={!navOn} />
              </section>

              <button type="button" className="sc-btn is-wide" onClick={onEnd}><X /><span>Leave storm chase</span></button>
            </div>
          </div>
        </div>
      </div>

      {/* the one-time safety note */}
      {!safetyOk && (
        <div className="sc-safety" role="dialog" aria-modal="true" aria-labelledby="sc-safety-title">
          <div className="sc-safety-card">
            <h2 id="sc-safety-title">Before you set off</h2>
            <p><b>Never use your phone while you drive.</b> Let a passenger work it, or choose where you’re going before you set off and leave the phone in a holder. The voice tells you the turns and the storms.</p>
            <p>Storm information comes from the radar and lightning detectors. It’s a guide: it can miss hail, and storms change quickly. <b>Never drive into hail, flooding or lightning.</b> If you’re not sure, stop somewhere safe and wait.</p>
            <p>Follow the road signs and the law: directions and traffic can be wrong.</p>
            <button type="button" className="sc-btn is-go" onClick={() => { store.set('mwuk_chase_safety', '1'); setSafetyOk(true); }}>I understand</button>
          </div>
        </div>
      )}
    </div>
  );
}
