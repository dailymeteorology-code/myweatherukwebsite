/* ════════════════════════════════════════════════════════════════════════════
   The Radar tab (17 Nov 2026, at the user's request: "the whole page should be the radar, with a key like on the
   Model Data page, and the past and the future with the UKV; a time slider that is really easy to move, clear
   whether it is live data or UKV future data").

   The map fills the screen. "Radar" is written on it, and beside it a Layers button of Liquid Glass turns on the
   rain radar, lightning, pressure lines and satellite. The Met Office's 1 km rain radar for the last three hours
   (every 15 minutes, and since 28 Dec 2026 a picture worked out for every five minutes between: lib/radarTimeline)
   and then the forecast's rain for up to nine hours ahead (every hour) are one timeline
   in a small glass dock above the tab bar: play, the time and which it is, and a thin slider you can grab anywhere,
   green for the radar and blue for the forecast with Now between them. The key sits small in the top right.

   Sharp and quick (17 Nov 2026, the user: "significantly faster, to a point it is basically instant", and "stopped
   at the current latest scan, it doesn't move unless the user wants to"): the frames come from radarFeed.js, which
   fetches the newest scan before the tab is first opened; each frame is drawn at 1200 px across from the 1 km radar
   (the forecast's own 2 km grid ahead) straight into one canvas on the map when it is shown, about 20 ms, with no
   picture files made. The tab opens paused on the newest scan, stays on the newest as new scans come in, and moves
   only when play is pressed or the slider is moved.

   The data are the Location page's radar (server/locationWeather.js /api/location/radar and its frames), and so
   is the forecast: MWUK SHORT's newest run since 23 Dec 2026 (the user: "make it so the MWUK SHORT model replaces
   the UKV model for the radar forecast"); pressure lines are drawn from that run's sea-level pressure
   (lib/modelViewer pressureLines); the satellite is EUMETSAT's Meteosat GeoColour picture (view.eumetsat.int, the
   newest).

   9 Dec 2026 (the user: "make the radar and everything much much higher quality when zooming in as it is quite
   poor", and "choose between seeing just rain rates or precipitation types on the radar"): zoomed in, the part
   of the map on show is drawn again at the screen's own pixels each time the map comes to rest (lib/radarSharp:
   smooth outlines and clean colour edges down to street level, where the one stretched picture was a blur), the
   map goes a level further in, and its coast and place names are drawn at a phone's full sharpness. The Layers
   panel has a two-way switch, "Rain, sleet & snow" (each kind in its own colours) or "Rain rate" (one scale
   for everything); it is kept with the visitor's other choices, and the key follows it.

   10 Dec 2026 (the 1.10 update; the user: "introduce storm chasing mode onto the radar ... it actually has
   navigation, with real time traffic and real time narration"): a Storm chase button opens chase/StormChase.jsx
   over this same map. In it the map follows you, the radar stays on the newest scan, the timeline, key and Layers
   step aside, and directions with live traffic, the storms round you and on your route, and a voice take over.

   A press anywhere on the map goes to onMapPress(lat, lon) (below): the place for the sounding viewer
   (src/components/sounding, built separately). It does nothing yet, and nothing in Storm chase, where pressing
   and holding the map picks where to go.
   ════════════════════════════════════════════════════════════════════════════ */
import { useImmersive } from '@/components/app/immersive';
import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import '@/lib/leafletFixes';
import 'leaflet/dist/leaflet.css';
import { Pause, Play, Layers, Loader2, X, CloudRain, Zap, Gauge, Satellite, ChevronDown, ChevronUp, Navigation2 } from 'lucide-react';
import { useTheme } from '@/components/ThemeContext';
import { usePreferences } from '@/lib/preferences';
import { SharpRadar } from '@/lib/radarSharp';
import { useSectionActive } from '@/components/app/sectionActive';
import { drawRadarFrame, laeaInverse, mercHeight, radarBox, UK_EDGE, UK_RADAR_VIEW } from '@/lib/ukRadar';
import { familyColour, KIND_ORDER, RADAR_FAMILIES, loadFrame, loadLive, pressureLines, withGrid } from '@/lib/modelViewer';
import { projection } from '@/lib/modelGrids';
import { localPlaces } from '@/lib/location/places';
import LiveOutage from '@/components/LiveOutage';
import { feedHealth } from '@/lib/liveHealth';
import { CanvasOverlay } from '@/lib/canvasOverlay';
import { frameNear, holdOf, lastSeen, radarPlaces } from '@/lib/radarTimeline';
import { loadRadar, subscribeRadar } from './radarFeed';
import './radar-screen.css';
import '@/components/app/liquid-glass.css';

/* Storm chase (10 Dec 2026): directions, live traffic and the storms round you, over this map; loaded when opened */
const StormChase = lazy(() => import('./chase/StormChase'));
const SoundingSheet = lazy(() => import('@/components/sounding/SoundingSheet'));   // the air above a pressed place, 2D and 3D (10 Dec 2026)

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas';
const BASEMAP = {
  dark: [`${ESRI}/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, `${ESRI}/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`],
  light: [`${ESRI}/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}`, `${ESRI}/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}`],
};
const SAT_WMS = 'https://view.eumetsat.int/geoserver/wms';
const FIT = [[49.8, -10.8], [59.3, 2.3]];
const W = 1200;                                  // each frame's picture, px across (about 1 km a pixel)
const OPACITY = 0.9;
/* a lightning strike's colour by age: white when new, through yellow and orange, to red after three hours */
const AGE = [[0, '#ffffff'], [20, '#fde047'], [60, '#fb923c'], [120, '#ef4444'], [180, '#991b1b']];
const ageColour = (mins) => (AGE.findLast(([m]) => mins >= m) || AGE[0])[1];
const rgb = (c) => (c ? `rgb(${c[0]},${c[1]},${c[2]})` : 'transparent');
const hhmm = (ms) => new Date(ms).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' });

/* the key's scale: every kind along the same log axis, 0.05 to 40 mm an hour */
const KEY_MIN = Math.log(0.05), KEY_MAX = Math.log(40);
const KEY_CELLS = 36;
const KEY_TICKS = [0.1, 0.5, 1, 2, 4, 8, 16, 32];
const keyRate = (i) => Math.exp(KEY_MIN + ((i + 0.5) / KEY_CELLS) * (KEY_MAX - KEY_MIN));
const keyPos = (r) => ((Math.log(r) - KEY_MIN) / (KEY_MAX - KEY_MIN)) * 100;

/* the key's rows, made the first time they are wanted (after the app has set its colours) and kept: drawn again
   with every change of the tab they cost 144 colour look-ups each time */
const keyRows = {};
const KEY_ROWS = (rate) => keyRows[rate ? 1 : 0] || (keyRows[rate ? 1 : 0] = (
  <>
    {(rate ? [0] : KIND_ORDER).map((k) => (
      <div key={k} className="rs-key-row">
        <b>{rate ? 'Rate' : RADAR_FAMILIES[k].name}</b>
        <span className="rs-key-bar">
          {Array.from({ length: KEY_CELLS }, (_, i) => <i key={i} style={{ background: rgb(familyColour(k, keyRate(i))) }} />)}
        </span>
      </div>
    ))}
    <div className="rs-key-ticks" aria-hidden="true">
      {KEY_TICKS.map((t) => <span key={t} style={{ left: `${keyPos(t)}%` }}>{t}</span>)}
    </div>
  </>
));

/* what can be on the map, and whether it is to start with */
const LAYERS = [
  { id: 'radar', name: 'Rain radar', note: 'Radar, then MWUK SHORT', icon: CloudRain, on: true },
  { id: 'lightning', name: 'Lightning', note: 'Strikes in the last 3 hours', icon: Zap, on: false },
  { id: 'pressure', name: 'Pressure lines', note: 'Isobars every 4 hPa', icon: Gauge, on: false },
  { id: 'satellite', name: 'Satellite', note: 'Meteosat, the newest picture', icon: Satellite, on: false },
];
const LAYERS_KEY = 'mwuk_radar_layers';
const readLayers = () => {
  const out = Object.fromEntries(LAYERS.map((l) => [l.id, l.on]));
  try { Object.assign(out, JSON.parse(localStorage.getItem(LAYERS_KEY) || '{}')); } catch { /* storage blocked */ }
  return out;
};

/* "now" (of the pictures, one every five minutes, only the nearest), "6 min ago", "in 2 h"; from an hour on to the nearest five minutes */
function relative(ms, now) {
  const min = Math.round((ms - now) / 6e4);
  if (Math.abs(min) < 3) return 'now';
  const a = Math.abs(min), r = Math.round(a / 5) * 5;
  const txt = r < 60 ? `${a} min` : `${Math.floor(r / 60)} h${r % 60 ? ` ${r % 60} min` : ''}`;
  return min < 0 ? `${txt} ago` : `in ${txt}`;
}

/* the newest radar scan that is ready to show (else the newest scan) */
function newestScan(frames) {
  let last = -1;
  for (let i = frames.length - 1; i >= 0; i--) {
    if (frames[i].kind !== 'radar') continue;
    if (frames[i].ready) return i;
    if (last < 0) last = i;
  }
  return last;
}

/* Where the map opens: the place the phone last gave here, else Home. Known at once, where the phone's own answer takes up to seconds and used to
   throw the map from the whole UK onto you after it had opened (1 Jan 2027). Kept in this browser only. */
const AT_KEY = 'mwuk_radar_at';
const isPlace = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
const homePlace = () => { try { const h = localPlaces().places.find((p) => p.label === 'home'); return h && isPlace([h.lat, h.lon]) ? [h.lat, h.lon] : null; } catch { return null; } };
const lastPlace = () => { try { const p = JSON.parse(localStorage.getItem(AT_KEY) || 'null'); return isPlace(p) ? p : null; } catch { return null; } };
const keepPlace = (p) => { try { if (p) localStorage.setItem(AT_KEY, JSON.stringify(p)); else localStorage.removeItem(AT_KEY); } catch { /* storage blocked */ } };
const NEAR_M = 15e3;                                      // a place this near the last is the same view: the dot moves, the map does not

/* the frame of a time, or the nearest to it */
const nearestFrame = (frames, at) => frames.reduce((best, fr, i) => (Math.abs(fr.valid - at) < Math.abs(frames[best].valid - at) ? i : best), 0);

export default function RadarScreen() {
  const { isDark } = useTheme();
  const active = useSectionActive();
  const rootRef = useRef(null), mapEl = useRef(null), mapRef = useRef(null);
  const overlay = useRef(null), canvasEl = useRef(null), pix = useRef(null), drawn = useRef('');
  const sharp = useRef(null), sharpKey = useRef('');
  /* what the colours show: each kind of precipitation in its own, or the rate alone (kept with the visitor's choices) */
  const { prefs, setPref } = usePreferences();
  const rateOnly = prefs.radar === 'rate';
  const boltLayer = useRef(null), satLayer = useRef(null), isoLayer = useRef(null);
  /* the frames (radarFeed.js): each { kind, valid, url, ready, crop, tcrop, run? } */
  const [feed, setFeed] = useState(null);
  useEffect(() => subscribeRadar(setFeed), []);
  const frames = feed?.frames || [];
  const state = feed?.state || 'loading', newest = feed?.newest ?? null;
  const fcRun = feed?.run || null;                        // { model, name, tag, runMs } of the forecast part
  const [idx, setIdx] = useState(-1);
  const [playing, setPlaying] = useState(false);
  /* on the newest scan until moved by hand; back on it when left there */
  const follow = useRef(true);
  const shownAt = useRef(null);                           // the time on show, kept when the frames change
  const [strikes, setStrikes] = useState(null);
  const [layers, setLayers] = useState(readLayers);
  const [layersOpen, setLayersOpen] = useState(false);
  useImmersive(layersOpen);                               // the phone's tab bar steps away while the menu is open
  /* Storm chase mode (chase/StormChase.jsx) */
  const [chase, setChase] = useState(false);
  const chaseRef = useRef(false);
  chaseRef.current = chase;
  /* a press on the map opens the sounding there (the air above it, 2D and 3D: components/sounding), for the time on show */
  const [sounding, setSounding] = useState(null);
  const onMapPress = (lat, lon) => setSounding({ lat, lon, t: shownAt.current || undefined });
  const onMapPressRef = useRef(onMapPress);
  onMapPressRef.current = onMapPress;
  useEffect(() => { try { localStorage.setItem(LAYERS_KEY, JSON.stringify(layers)); } catch { /* blocked */ } }, [layers]);
  const flip = (id) => setLayers((l) => ({ ...l, [id]: !l[id] }));
  const [keyOpen, setKeyOpen] = useState(() => { try { return localStorage.getItem('mwuk_radar_key') !== '0'; } catch { return true; } });
  useEffect(() => { try { localStorage.setItem('mwuk_radar_key', keyOpen ? '1' : '0'); } catch { /* blocked */ } }, [keyOpen]);
  const box = useMemo(() => radarBox(UK_RADAR_VIEW.lat, UK_RADAR_VIEW.lon, UK_RADAR_VIEW.halfKm), []);
  /* where you are (17 Nov 2026, at the user's request: "a red dot on the person's location, the radar slightly zoomed
     onto it"): the phone's own position when the app may already use it (it never asks here), else the place saved as
     Home on the home page */
  const [me, setMe] = useState(() => lastPlace() || homePlace());
  const meRef = useRef(null), framedAt = useRef(null);   // and the place the map was last put onto
  const movedRef = useRef(false);
  useEffect(() => {
    let alive = true;
    const fromHome = () => { if (alive) { keepPlace(null); setMe(homePlace()); } };
    const locate = () => navigator.geolocation.getCurrentPosition(
      (p) => { const at = [p.coords.latitude, p.coords.longitude]; if (alive && isPlace(at)) { keepPlace(at); setMe(at); } },
      (e) => { if (e?.code === 1) fromHome(); },           // may not be asked any more; an answer that did not come leaves the last one
      { maximumAge: 10 * 60e3, timeout: 12000, enableHighAccuracy: false });
    if (!navigator.geolocation) fromHome();
    /* in the iPhone app the app answers (its bridge); the page's own permission says "denied" there */
    else if (window.__mwukBridge) locate();
    else if (navigator.permissions?.query) navigator.permissions.query({ name: 'geolocation' }).then((st) => (st.state === 'granted' ? locate() : fromHome())).catch(fromHome);
    else fromHome();
    return () => { alive = false; };
  }, []);
  meRef.current = me;
  const bounds = useMemo(() => [[box.latMin, box.lonMin], [box.latMax, box.lonMax]], [box]);

  /* the screen's height: all of it below whatever sits above (the computer's site bar), measured while on show */
  const [topOffset, setTopOffset] = useState(0);
  useEffect(() => {
    const measure = () => {
      const el = rootRef.current;
      if (el && !el.closest('[data-off]')) setTopOffset(Math.max(0, Math.round(el.getBoundingClientRect().top + window.scrollY)));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [active]);

  /* the map, made once, with the canvas the radar is drawn into */
  const frameRef = useRef(null), activeRef = useRef(active);
  activeRef.current = active;
  useEffect(() => {
    const el = mapEl.current;
    const m = L.map(el, { zoomControl: false, attributionControl: true, minZoom: 5, maxZoom: 12, zoomSnap: 0.25 });
    if (import.meta.env.DEV) el.__map = m;
    m.attributionControl.setPrefix(false);
    L.control.zoom({ position: 'topright' }).addTo(m);
    m.createPane('sat'); m.getPane('sat').style.zIndex = 250;
    /* the rain: the stretched picture of the whole UK, and over it the sharp one of the part on show (which cuts
       its own hole in the first) */
    m.createPane('radar'); m.getPane('radar').style.zIndex = 300; m.getPane('radar').style.pointerEvents = 'none';
    m.createPane('radarSharp'); m.getPane('radarSharp').style.zIndex = 310; m.getPane('radarSharp').style.pointerEvents = 'none';
    m.createPane('isobars'); m.getPane('isobars').style.zIndex = 450; m.getPane('isobars').style.pointerEvents = 'none';
    m.createPane('labels'); m.getPane('labels').style.zIndex = 650; m.getPane('labels').style.pointerEvents = 'none';
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = mercHeight(box, W);
    canvasEl.current = cv;
    overlay.current = new CanvasOverlay(cv, bounds, { pane: 'radar', opacity: 0, interactive: false, className: 'rs-frame' }).addTo(m);
    sharp.current = new SharpRadar({ pane: 'radarSharp', clip: m.getPane('radar'), opacity: 0 }).addTo(m);
    mapRef.current = m;
    const frame = (glide = false) => {
      const r = rootRef.current?.getBoundingClientRect();
      const dock = rootRef.current?.querySelector('.rs-dock')?.getBoundingClientRect();
      const head = rootRef.current?.querySelector('.rs-top')?.getBoundingClientRect();
      const padTop = r && head ? head.bottom - r.top + 4 : 60;
      const padBottom = r && dock ? r.bottom - dock.top + 6 : 120;
      try {
        const at = meRef.current;
        if (at && at[0] > 49 && at[0] < 61.5 && at[1] > -11.5 && at[1] < 3) {
          framedAt.current = at;
          /* in the middle of the map you can see; moved there smoothly when someone is looking */
          const c = m.unproject(m.project(at, 7).add([0, (padBottom - padTop) / 2]), 7);
          m.setView(c, 7, { animate: glide && !!m._loaded });
        } else m.fitBounds(FIT, { animate: false, paddingTopLeft: [4, padTop], paddingBottomRight: [4, padBottom] });
      } catch { /* not laid out */ }
    };
    frameRef.current = frame;
    /* a press anywhere: onMapPress (not in Storm chase) */
    m.on('click', (e) => { if (!chaseRef.current) onMapPressRef.current(e.latlng.lat, e.latlng.lng); });
    const mine = () => { movedRef.current = true; };
    ['mousedown', 'touchstart', 'wheel'].forEach((ev) => el.addEventListener(ev, mine, { passive: true }));
    const ro = new ResizeObserver(() => { m.invalidateSize({ animate: false }); if (!movedRef.current && !chaseRef.current) frame(); });
    ro.observe(el);
    requestAnimationFrame(() => frame());
    return () => { ro.disconnect(); ['mousedown', 'touchstart', 'wheel'].forEach((ev) => el.removeEventListener(ev, mine)); m.remove(); mapRef.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* you: a red dot, and the map onto it (unless it has been moved by hand) */
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !me) return undefined;
    const dot = L.marker(me, { icon: L.divIcon({ className: 'rs-me', iconSize: [20, 20], html: '<i></i>' }), interactive: false, keyboard: false, zIndexOffset: 1000 }).addTo(m);
    const near = framedAt.current && m.distance(framedAt.current, me) < NEAR_M;
    if (!movedRef.current && !chaseRef.current && !near) frameRef.current?.(activeRef.current);
    return () => dot.remove();
  }, [me]);

  /* the base map and its place names, dark or light with the app (swapped whole: setUrl asks for tiles at a
     fractional zoom, which the tile server reads wrongly). Not in Storm chase (12 Dec 2026), which puts its own
     street-level map under the radar and takes it away again when it ends. */
  useEffect(() => {
    const m = mapRef.current;
    if (!m || chase) return undefined;
    const [base, labels] = BASEMAP[isDark ? 'dark' : 'light'];
    const t = [
      L.tileLayer(base, { detectRetina: true, maxNativeZoom: 15, attribution: '© Esri · weather data © Met Office and Deutscher Wetterdienst' }).addTo(m),
      L.tileLayer(labels, { pane: 'labels' }).addTo(m),
    ];
    return () => t.forEach((x) => x.remove());
  }, [isDark, chase]);

  /* the frames (radarFeed.js): everything the timeline needs whenever the tab comes on show (the newest scan is
     usually in already), and the list of scans read again every minute while it shows: there is a new picture every five */
  useEffect(() => {
    if (!active) return undefined;
    loadRadar();
    const t = setInterval(() => { if (document.visibilityState === 'visible') loadRadar(true); }, 60e3);
    return () => clearInterval(t);
  }, [active]);

  /* Which frame is on show as the frames change: the newest scan while following it (from the start, and whenever
     left on it), else the same time as before. Nothing moves on its own.
     Found in the same go as the new frames are taken in, never after they have been drawn (1 Jan 2027, the user: "the radar jitter when going onto
     the radar on mobile"): as the tab opens, pictures come in before the one on show, each moves it on by one, and its old number drew its
     neighbour's time first and its own straight after, over and over: 00:30, 00:25, 00:30, 00:20, 00:30. */
  const lastPast = frames.map((f) => f.kind).lastIndexOf('radar');
  const [placed, setPlaced] = useState(null);             // the frames the number on show belongs to
  if (feed !== placed) {
    setPlaced(feed);
    if (frames.length) setIdx(follow.current ? Math.max(0, newestScan(frames)) : nearestFrame(frames, shownAt.current));
  }
  useEffect(() => { if (frames[idx]) shownAt.current = frames[idx].valid; }, [idx, frames]);
  /* moved by hand: following the newest scan again only when left on it */
  const pick = (i, play = false) => {
    follow.current = !play && i === lastPast;
    setIdx(i);
  };
  /* in Storm chase the radar is always the newest scan (and stays on it as new ones come in) */
  useEffect(() => {
    if (!chase) return;
    setPlaying(false);
    follow.current = true;
    if (frames.length) setIdx(Math.max(0, newestScan(frames)));
  }, [chase]); // eslint-disable-line react-hooks/exhaustive-deps

  /* the frame on show, drawn into the map's canvas when it changes; while one is still on its way the last picture
     stays, faded, and the time says it is loading */
  const f = frames[idx];
  useEffect(() => {
    const ov = overlay.current, cv = canvasEl.current, sh = sharp.current;
    if (!ov || !cv) return;
    const fade = (o) => { ov.setOpacity(o); sh?.setOpacity(o); };
    if (!layers.radar && !chase) { fade(0); return; }
    if (!f?.ready) { fade(drawn.current ? OPACITY * 0.35 : 0); return; }
    const tcrop = rateOnly ? null : f.tcrop;
    const key = `${f.url}|${tcrop ? 1 : 0}`;
    if (drawn.current !== key) {
      const ctx = cv.getContext('2d');
      if (!pix.current) pix.current = ctx.createImageData(cv.width, cv.height);
      drawRadarFrame(pix.current, f.crop, box, tcrop, UK_EDGE);
      ctx.putImageData(pix.current, 0, 0);
      drawn.current = key;
    }
    if (sh && sharpKey.current !== key) { sh.setFrame(f.crop, tcrop); sharpKey.current = key; }
    fade(OPACITY);
  }, [f, layers.radar, box, rateOnly, chase]);

  /* playing (only when asked): a beat for a quarter of an hour of the radar (what is worked out between two scans shares it) or an
     hour of the forecast, a longer pause where the radar ends and at the end, each frame waited for if it is not in yet; it rests
     while another tab shows */
  const nextReady = frames.length > 1 && !!frames[(idx + 1) % frames.length]?.ready;
  useEffect(() => {
    if (!playing || !active || !nextReady) return undefined;   // a frame not in yet: comes round again when it is
    const t = setTimeout(() => setIdx((idx + 1) % frames.length), holdOf(frames, idx, 520, 1400));
    return () => clearTimeout(t);
  }, [playing, active, idx, frames, nextReady]);
  const togglePlay = () => {
    if (playing) { setPlaying(false); follow.current = idx === lastPast; return; }
    follow.current = false;
    if (idx >= frames.length - 1) setIdx(0);                // from the start again after the end
    setPlaying(true);
  };

  /* lightning: the Met Office's strikes of the last three hours, every two minutes while on */
  useEffect(() => {
    if (!layers.lightning || !active) { if (!layers.lightning) setStrikes(null); return undefined; }
    let alive = true;
    const load = () => fetch('/api/modeldata/live/lightning').then((r) => r.json()).then((j) => {
      if (!alive) return;
      const since = Date.now() - 3 * 36e5;
      setStrikes((j.strikes || []).filter((s) => s[0] >= since).map(([t, gx, gy]) => {
        const [slon, slat] = laeaInverse(gx * 2000 - 1159000, 903000 - gy * 2000);
        return [t, slat, slon];
      }));
    }).catch(() => { if (alive) setStrikes([]); });
    load();
    const t = setInterval(load, 120e3);
    return () => { alive = false; clearInterval(t); };
  }, [layers.lightning, active]);
  useEffect(() => {
    const m = mapRef.current;
    if (!m) return;
    if (boltLayer.current) { boltLayer.current.remove(); boltLayer.current = null; }
    if (!strikes?.length) return;
    const renderer = L.canvas({ padding: 0.2 });
    const now = Date.now();
    boltLayer.current = L.layerGroup(strikes.map(([t, la, lo]) => L.circleMarker([la, lo], {
      renderer, radius: 3, weight: 1, color: 'rgba(0,0,0,0.55)', fillColor: ageColour((now - t) / 60e3), fillOpacity: 0.95, interactive: false,
    }))).addTo(m);
  }, [strikes]);

  /* satellite: Meteosat's GeoColour picture from EUMETSAT, under the rain. The time of the newest picture is always asked for by name: without one
     the service gave some old picture (30 Dec 2026: a sunlit Atlantic at seven in the evening; the user: "it shows a pre made satellite photo but I
     want the live photo"). A new picture comes every ten minutes, and is looked for every two. */
  const [satTime, setSatTime] = useState(null);
  useEffect(() => {
    if (!layers.satellite || !active) return undefined;
    let alive = true;
    const look = () => fetch('/api/modeldata/live/catalog', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null))
      .then((c) => { const t = c?.products?.sat_geo?.times?.at(-1); if (alive && t) setSatTime(new Date(t).toISOString()); }).catch(() => {});
    look();
    const every = setInterval(look, 2 * 60e3);
    return () => { alive = false; clearInterval(every); };
  }, [layers.satellite, active]);
  useEffect(() => {
    const m = mapRef.current;
    if (!m) return undefined;
    if (!layers.satellite || !satTime) return undefined;
    const sat = L.tileLayer.wms(SAT_WMS, {
      layers: 'mtg_fd:rgb_geocolour', format: 'image/png', transparent: true, version: '1.3.0', pane: 'sat', opacity: 1, time: satTime,
      attribution: 'satellite © EUMETSAT',
    }).addTo(m);
    satLayer.current = sat;
    return () => { sat.remove(); satLayer.current = null; };
  }, [layers.satellite, satTime]);

  /* pressure lines: the isobars of the sea-level pressure at the time on show. For the radar's times, Model Data's
     15-minute analysis (the UKV corrected to the stations, made every 15 minutes, always there); ahead, the forecast
     run's own, which is asked for once while the lines are on and looked for again every 20 seconds until made. */
  const [mslNow, setMslNow] = useState(null);           // ms -> the analysis' own time
  const [fcMsl, setFcMsl] = useState(null);             // { tag, done: Set of the hours made }
  useEffect(() => {
    if (!layers.pressure || !active) return undefined;
    let alive = true, timer = null;
    fetch('/api/modeldata/live/catalog').then((r) => (r.ok ? r.json() : null)).then((c) => {
      const p = c?.products?.now_mslp;
      if (alive && p?.times) setMslNow(new Map(p.times.map((t) => [Date.parse(t), t])));
    }).catch(() => {});
    const look = async () => {
      if (!fcRun?.tag) return;
      const st = await fetch(`/api/modeldata/frames/${fcRun.model}/${fcRun.tag}/mslp/status?first=0`).then((x) => (x.ok ? x.json() : null)).catch(() => null);
      if (!alive) return;
      setFcMsl({ model: fcRun.model, tag: fcRun.tag, done: new Set(st?.done || []) });
      if (st?.state !== 'complete') timer = setTimeout(look, 20000);
    };
    look();
    return () => { alive = false; clearTimeout(timer); };
  }, [layers.pressure, active, fcRun?.model, fcRun?.tag]);
  const isoCache = useRef(new Map());                    // key -> lines (null while on its way)
  const isoFailed = useRef(new Set());
  /* a frame's pressure: its key, and how to fetch it */
  const isoFor = (fr) => {
    if (!fr) return null;
    if (fr.kind !== 'ahead') {
      /* the analysis at that time, else the nearest within 45 minutes (the newest scan is in before its analysis) */
      let at = mslNow?.get(fr.valid);
      if (!at && mslNow) { let best = 45 * 6e4 + 1; for (const [ms, iso] of mslNow) { const d = Math.abs(ms - fr.valid); if (d < best) { best = d; at = iso; } } }
      return at ? { key: `now/${at}`, load: () => loadLive('now_mslp', at, 'bin') } : null;
    }
    if (!fcMsl || !fcRun?.runMs || fcMsl.tag !== fcRun.tag) return null;
    const h = Math.round((fr.valid - fcRun.runMs) / 36e5);
    return fcMsl.done.has(h) ? { key: `${fcMsl.model}/${fcMsl.tag}/${h}`, load: () => loadFrame(fcMsl.model, fcMsl.tag, 'mslp', h) } : null;
  };
  const isoKey = layers.pressure ? isoFor(f)?.key || null : null;
  const [isoTick, setIsoTick] = useState(0);
  /* every frame's lines, fetched one after another in the background, the frame on show first; nothing is
     cancelled when the frame changes (playing changes it twice a second) */
  const isoBusy = useRef(false);
  const isoWant = useRef(() => []);
  isoWant.current = () => (layers.pressure ? [isoFor(frames[idx]), ...frames.map(isoFor)] : [])
    .filter((x) => x && !isoCache.current.has(x.key) && !isoFailed.current.has(x.key));
  useEffect(() => {
    if (!layers.pressure || isoBusy.current) return undefined;
    let alive = true;
    isoBusy.current = true;
    (async () => {
      try {
        for (let job = isoWant.current()[0]; alive && job; job = isoWant.current()[0]) {
          isoCache.current.set(job.key, null);
          try {
            const fr = await job.load();
            const lines = withGrid('uk', () => pressureLines(fr, 4, 2, new Map(), { sync: true })) || [];
            const P = projection('uk');
            isoCache.current.set(job.key, lines.map((c) => ({
              value: c.value,
              rings: c.rings.map((r) => r.map(([x, y]) => { const [lon, lat] = P.fromGrid(x, y); return [lat, lon]; })),
            })));
            if (alive) setIsoTick((n) => n + 1);
          } catch {
            isoCache.current.delete(job.key);
            isoFailed.current.add(job.key);
          }
        }
      } finally { isoBusy.current = false; }
    })();
    return () => { alive = false; };
  }, [layers.pressure, frames, mslNow, fcMsl, isoKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const m = mapRef.current;
    if (!m) return;
    if (isoLayer.current) { isoLayer.current.remove(); isoLayer.current = null; }
    const lines = isoKey ? isoCache.current.get(isoKey) : null;
    if (!layers.pressure || !lines?.length) return;
    const ink = isDark ? 'rgba(255,255,255,0.82)' : 'rgba(20,28,40,0.78)';
    const g = L.layerGroup();
    for (const c of lines) {
      let longest = null;
      for (const ring of c.rings) {
        if (ring.length < 2) continue;
        L.polyline(ring, { pane: 'isobars', color: ink, weight: 1.4, opacity: 1, interactive: false, smoothFactor: 1.2 }).addTo(g);
        if (!longest || ring.length > longest.length) longest = ring;
      }
      if (longest) {
        L.marker(longest[Math.floor(longest.length / 2)], { pane: 'isobars', interactive: false, keyboard: false,
          icon: L.divIcon({ className: 'rs-iso-label', iconSize: [0, 0], html: `<span>${Math.round(c.value)}</span>` }) }).addTo(g);
      }
    }
    g.addTo(m);
    isoLayer.current = g;
  }, [isoKey, isoTick, layers.pressure, isDark]);

  /* ── the slider: grab it anywhere and drag; a quarter of an hour of the radar and an hour of the forecast are equal shares of it ── */
  const track = useRef(null);
  const scrub = useRef(null);
  const n = frames.length;
  const places = useMemo(() => radarPlaces(frames), [frames]);
  const stepAt = (x) => {
    const r = track.current.getBoundingClientRect();
    return frameNear(places, (x - r.left) / r.width);
  };
  const onDown = (e) => {
    if (!n || (e.pointerType === 'mouse' && e.button !== 0)) return;
    scrub.current = e.pointerId;
    try { track.current.setPointerCapture(e.pointerId); } catch { /* follows without */ }
    setPlaying(false);
    pick(stepAt(e.clientX));
  };
  const onMove = (e) => { if (scrub.current === e.pointerId) pick(stepAt(e.clientX)); };
  const onUp = (e) => { if (scrub.current === e.pointerId) scrub.current = null; };
  const onKey = (e) => {
    const go = (i) => { e.preventDefault(); setPlaying(false); pick(Math.max(0, Math.min(n - 1, i))); };
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') go(idx - 1);
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') go(idx + 1);
    if (e.key === 'Home') go(0);
    if (e.key === 'End') go(n - 1);
  };

  const now = Date.now();
  const pct = (i) => (places[i] || 0) * 100;
  const seenTo = lastSeen(frames);
  const split = seenTo >= 0 ? pct(seenTo) : 100;         // where the radar ends and the forecast begins
  const isLive = !!f && f.kind !== 'ahead', isMade = f?.kind === 'between';      // of the radar; and worked out between two of its scans
  const health = { feed: 'radar', ...feedHealth('radar', newest, feed?.readAt || now) }, down = newest != null && health.state === 'down';     // is the Met Office's radar still coming?
  const runText = f?.run ? `${fcRun?.name || 'MWUK SHORT'} ${f.run.slice(9, 11)}Z` : '';

  return (
    /* touches are not stopped here: the map follows a pinch from the document (Leaflet's TouchZoom listens there) */
    <div ref={rootRef} className={`rs${isDark ? '' : ' is-light'}${chase ? ' is-chase' : ''}`} style={{ '--rs-top': `${topOffset}px` }}>
      <div ref={mapEl} className="rs-map" aria-label="Rain radar map of the UK and Ireland" />

      {/* "Radar" on the map, a word under it, and the layers in glass beside it */}
      <div className="rs-top">
        <div className="rs-heading">
          <h1 className="lq-title">Radar</h1>
          <p className="lq-sub">{state === 'none' ? 'Not available just now' : down ? 'No live radar · MWUK\u00a0SHORT\u00a0forecast' : fcRun?.model === 'ukv' ? 'Live radar · UKV forecast' : 'Live radar · MWUK\u00a0SHORT\u00a0forecast'}</p>
        </div>
        <button type="button" className="lq lq-btn rs-chase-btn" onClick={() => { setLayersOpen(false); setChase(true); }}>
          <Navigation2 aria-hidden="true" /><span>Storm chase</span>
        </button>
        <button type="button" className={`lq lq-btn is-round${layersOpen ? ' is-on' : ''}`} onClick={() => setLayersOpen((o) => !o)} aria-expanded={layersOpen} aria-label="Map layers">
          <Layers />
        </button>
      </div>

      {layersOpen && (
        <div className="rs-layers lq" role="dialog" aria-label="Map layers">
          <div className="rs-layers-head">
            <b>Map layers</b>
            <button type="button" onClick={() => setLayersOpen(false)} aria-label="Close the layers"><X /></button>
          </div>
          {LAYERS.map((l) => {
            const Icon = l.icon;
            return (
              <div key={l.id} className="rs-layer">
                <span className="rs-layer-icon" aria-hidden="true"><Icon /></span>
                <span className="rs-layer-text"><b>{l.name}</b><small>{l.id === 'satellite' && layers.satellite && satTime ? `Meteosat picture from ${hhmm(Date.parse(satTime))}` : l.id === 'lightning' && layers.lightning && strikes ? `${strikes.length.toLocaleString()} strikes in the last 3 hours` : l.note}</small></span>
                <button type="button" role="switch" aria-checked={!!layers[l.id]} aria-label={l.name} className="lq-switch" onClick={() => flip(l.id)} />
              </div>
            );
          })}
          {/* what the radar's colours show */}
          <small className="rs-mode-cap">Radar colours</small>
          <div className="rs-mode" role="group" aria-label="What the radar's colours show">
            <button type="button" aria-pressed={!rateOnly} onClick={() => setPref('radar', 'type')}>Rain, sleet &amp; snow</button>
            <button type="button" aria-pressed={rateOnly} onClick={() => setPref('radar', 'rate')}>Rain rate</button>
          </div>
          <p className="rs-every">The radar sends an image every 15 minutes. The ones marked “Estimated” are worked out between them, from the way the rain is moving.</p>
        </div>
      )}

      {/* the key, small in the top right corner: each kind on the same scale, light to heavy; folds to "Key" */}
      {!layersOpen && layers.radar && (
        <div className={`rs-key${keyOpen ? '' : ' is-closed'}`}>
          <button type="button" className="rs-key-head" onClick={() => setKeyOpen((o) => !o)} aria-expanded={keyOpen}>
            <span>{keyOpen ? 'mm/h' : 'Key'}</span>{keyOpen ? <ChevronUp /> : <ChevronDown />}
          </button>
          {keyOpen && (
            <div className="rs-key-body" data-tight="">
              {KEY_ROWS(rateOnly)}
            </div>
          )}
        </div>
      )}

      {/* the feed has stopped: said over its pictures, not over the forecast's */}
      {down && !chase && !layersOpen && layers.radar && (isLive || lastPast < 0) && <LiveOutage health={health} ahead={lastPast < n - 1} />}

      {/* the time, as little as it can be (17 Nov 2026, at the user's request): play, the time and how long ago (or
          ahead, and which model run) on the left, and the slider, green for the radar and blue for the forecast */}
      <div className="rs-dock lq">
        <div className="rs-now">
          <button type="button" className="rs-play" onClick={togglePlay} disabled={n < 2} aria-label={playing ? 'Pause' : 'Play'}>
            {playing && n > 1 ? <Pause /> : <Play />}
          </button>
          {f ? (
            <>
              <b className={`rs-time ${isLive ? 'is-live' : 'is-fc'}`}>{hhmm(f.valid)}</b>
              <small className="rs-rel">
                {f.ready ? <>{relative(f.valid, now)}{!isLive && runText ? ` · ${runText}` : ''}{isMade && !playing && <span className="rs-made">Estimated</span>}</> : <><Loader2 className="animate-spin" />Loading</>}
              </small>
            </>
          ) : (
            <span className="rs-loading">{state === 'none' ? 'No radar to show' : <><Loader2 className="animate-spin" />Loading…</>}</span>
          )}
        </div>
        <div ref={track} className="rs-track" role="slider" tabIndex={0} aria-label="Time"
          aria-valuemin={0} aria-valuemax={Math.max(0, n - 1)} aria-valuenow={idx}
          aria-valuetext={f ? `${isMade ? 'Estimated radar' : isLive ? 'Live radar' : 'Forecast'} · ${hhmm(f.valid)}` : 'Loading'}
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onKeyDown={onKey}
          style={{ '--rs-split': `${split}%`, '--rs-at': `${pct(idx)}%` }}>
          <div className="rs-rail">
            <span className="rs-rail-past" />
            <span className="rs-rail-fc" />
            {seenTo >= 0 && <i className="rs-tick is-now" style={{ left: `${split}%` }} />}
            {n > 0 && <span className={`rs-thumb ${isLive ? 'is-live' : 'is-fc'}${isMade ? ' is-made' : ''}`} />}
          </div>
        </div>
      </div>

      {chase && mapRef.current && (
        <Suspense fallback={null}>
          <StormChase map={mapRef.current} frames={frames} radarSince={down ? health.at : null} isDark={isDark} onEnd={() => setChase(false)} />
        </Suspense>
      )}
      {sounding && !chase && (
        <Suspense fallback={null}>
          <SoundingSheet {...sounding} onClose={() => setSounding(null)} />
        </Suspense>
      )}
    </div>
  );
}
