/* The live tracker of a named storm (30 Dec 2026, the user: "add a live tracker of Storm Eric. It should follow the storm when it moves, with live
   satellite photos, updating in real time and the same with radar or precip overlay (depending where it is, if in radar range it uses radar)").

   One map that keeps the storm in its middle: Meteosat's picture of every ten minutes, what is falling (the Met Office's radar where it sees, the rate
   worked out from the satellite beyond it), the pressure lines, and the way the centre has come and is forecast to go. The bar at the bottom runs from
   the pictures of the last hours on into the forecast. Everything comes ready from the server (server/stormtracker); this asks once a minute.

   Since the same evening a part of Snow Watch, with a button that opens it over the whole screen (the user: "the storm tracker should be on the same page
   as the snow watch. But make it so you can expand the screen to go full screen to view it more up close"). In the page a finger on the map moves the
   page, two zoom, and a tap opens the full screen, where the map is dragged freely. */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import '@/lib/leafletFixes';
import 'leaflet/dist/leaflet.css';
import { CloudRain, Gauge, ImageDown, Layers, Loader2, LocateFixed, Maximize2, Minimize2, Pause, Play, Route, Satellite, Spline, X } from 'lucide-react';
import { useBackCloses } from '@/lib/appBack';
import { useSectionActive } from '@/components/app/sectionActive';
import { ChartHead } from './longrange/LrInfo';
import { useUnits } from '@/components/useUnits';
import { CanvasOverlay } from '@/lib/canvasOverlay';
import { emptyCanvases, fewPictures, meltEdges } from '@/lib/fewPictures';
import { pictureTurn } from '@/lib/pictureTurn';
import { localPlaces } from '@/lib/location/places';
import { familyColour, KIND_ORDER, RADAR_FAMILIES, radarTypeOf } from '@/lib/modelViewer';
import { loadOutlines } from '@/components/modeldata/longrange/lrCommon';
import { change, km, linesAt, miles, motion, nearest, reachesUk, round, stampOf, steps, stormAt, toUk } from '@/lib/stormTracker';
import StormPicture from './StormPicture';
import { world } from './stormShot';
import StormModels, { COLOURS, madeTimes, shortName, useForecasts } from './StormModels';
import '@/components/app/liquid-glass.css';
import './storm-tracker.css';

const API = '/api/storm-tracker';
const LABELS = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}';
const ZONE = { timeZone: 'Europe/London' };
const hhmm = (ms) => new Date(ms).toLocaleTimeString('en-GB', { ...ZONE, hour: '2-digit', minute: '2-digit' });
const dayOf = (ms) => new Date(ms).toLocaleDateString('en-GB', { ...ZONE, weekday: 'short', day: 'numeric', month: 'short' });
const when = (ms) => `${dayOf(ms)}, ${hhmm(ms)}`;
function ago(ms, now) {
  const m = Math.round((now - ms) / 6e4);
  if (m < -2) return m > -60 ? `in ${-m} min` : `in ${Math.floor(-m / 60)} h${-m % 60 >= 5 ? ` ${-m % 60} min` : ''}`;
  return m < 3 ? 'now' : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''} ago`;
}

const LAYERS = [
  { id: 'sat', name: 'Satellite', note: 'Meteosat, a new picture every 10 minutes', icon: Satellite },
  { id: 'rain', name: 'Rain and snow', note: 'Radar near the UK, satellite farther out', icon: CloudRain },
  { id: 'lines', name: 'Pressure lines', note: 'Isobars every 4 hPa', icon: Gauge },
  { id: 'path', name: 'The storm’s path', note: 'Where it has been and is forecast to go', icon: Route },
];
const KEPT = 'mwuk_storm_layers';
const firstLayers = () => { const on = { sat: true, rain: true, lines: true, path: true }; try { Object.assign(on, JSON.parse(localStorage.getItem(KEPT) || '{}')); } catch { /* storage blocked */ } return on; };

/* the codes of the rain's picture as colours: the radar's own on every map of the site */
let lut = null;
function colours() {
  if (lut) return lut;
  lut = new Uint32Array(256);
  for (let v = 1; v <= 252; v += 1) { const t = radarTypeOf(v), c = familyColour(t.family, t.rate); if (c) lut[v] = (Math.round(c[3] * 0.82) << 24) | (c[2] << 16) | (c[1] << 8) | c[0]; }
  return lut;
}
const KEY_LO = Math.log(0.1), KEY_HI = Math.log(32), CELLS = 24, TICKS = [0.5, 2, 8];
const Key = ({ radar }) => (
  <div className="st-key">
    <div className="st-key-body">
      {(radar ? KIND_ORDER : [0]).map((k) => (
        <React.Fragment key={k}>
          <b>{RADAR_FAMILIES[k].name}</b>
          <span className="st-key-bar">{Array.from({ length: CELLS }, (_, i) => { const c = familyColour(k, Math.exp(KEY_LO + ((i + 0.5) / CELLS) * (KEY_HI - KEY_LO))); return <i key={i} style={{ background: c ? `rgb(${c[0]},${c[1]},${c[2]})` : 'transparent' }} />; })}</span>
        </React.Fragment>
      ))}
      <em>mm/h</em>
      <span className="st-key-ticks">{TICKS.map((t) => <span key={t} style={{ left: `${((Math.log(t) - KEY_LO) / (KEY_HI - KEY_LO)) * 100}%` }}>{t}</span>)}</span>
    </div>
    <p>{radar ? 'Radar near the UK, a satellite estimate beyond it' : 'A satellite estimate: the storm is beyond the radar’s range'}</p>
  </div>
);

/* the pictures round the moment on show: the next steps of the bar are there at once, and no more are kept than that (lib/fewPictures.js) */
const pictures = fewPictures(L.Browser.mobile ? 7 : 12), image = (url, wide) => pictures.get(url, wide);
/* on a phone a satellite picture is half as large while they play, and whole again as they stop */
const PLAYED = L.Browser.mobile ? 1024 : 0;
/* one of its own, for the picture to save: it is drawn again and again while it is framed */
const own = (url) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('no picture')); i.src = url; });
/* asked for with the west side of its box: a picture that was taken again round another place is another picture */
const satUrl = (s) => `${API}/sat/${stampOf(s.ms)}.webp?w=${s.box[0]}`, rainUrl = (s) => `${API}/rain/${stampOf(s.ms)}.png?w=${s.box[0]}`;
const PICKED = 'mwuk_storm_models';
const firstPicked = () => { try { const l = JSON.parse(localStorage.getItem(PICKED) || '[]'); return Array.isArray(l) ? l.filter((x) => COLOURS[x]) : []; } catch { return []; } };
const boxOf = (b) => [[b[1], b[0]], [b[3], b[2]]];

/* ask: a link asked for the full screen (it is told once that it was heard) */
export default function StormTracker({ t, phone, ask, onAsked }) {
  const { units, fmtWind } = useUnits(), active = useSectionActive();
  const [full, setFull] = useState(false);
  const root = useRef(null), el = useRef(null), map = useRef(null), layer = useRef({});
  const [data, setData] = useState(null), [failed, setFailed] = useState(false), [now, setNow] = useState(Date.now());
  const [on, setOn] = useState(firstLayers), [open, setOpen] = useState(false);
  const [follow, setFollow] = useState(true), [play, setPlay] = useState(false);
  const [at, setAt] = useState(null);                    // the moment on show; null: the newest picture, and each newer one as it comes
  const [shown, setShown] = useState(null);              // the picture that is on the map
  useEffect(() => { try { localStorage.setItem(KEPT, JSON.stringify(on)); } catch { /* storage blocked */ } }, [on]);
  /* the models' own tracks: which are drawn, and of which run (their newest, or the one of a time gone by) */
  const forecasts = useForecasts(active), [picked, setPicked] = useState(firstPicked), [from, setFrom] = useState('new'), [choosing, setChoosing] = useState(false);
  useEffect(() => { try { localStorage.setItem(PICKED, JSON.stringify(picked)); } catch { /* storage blocked */ } }, [picked]);
  useEffect(() => { if (forecasts && from !== 'new' && !madeTimes(forecasts).includes(from)) setFrom('new'); }, [forecasts, from]);

  /* the credits and the button over the map stay clear of the panel */
  useEffect(() => {
    const e = root.current, dock = e.querySelector('.st-dock'), ro = new ResizeObserver(() => e.style.setProperty('--dock', `${dock.offsetHeight || 178}px`));
    ro.observe(dock);
    return () => ro.disconnect();
  }, []);

  /* ── the storm, once a minute ── */
  useEffect(() => {
    if (!active) return undefined;                       // another tab of the app is on show
    let alive = true;
    const look = () => { setNow(Date.now()); if (document.hidden) return; fetch(API, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status)))).then((j) => {
      if (!alive) return;
      const ms = (x) => ({ ...x, ms: Date.parse(x.t) });
      setData({ ...j, track: j.track?.map(ms), frames: j.frames?.map(ms) });
      setFailed(false);
    }).catch(() => alive && setFailed(true)); };
    look();
    const t = setInterval(look, 60e3), seen = () => { if (!document.hidden) look(); };
    document.addEventListener('visibilitychange', seen);
    return () => { alive = false; clearInterval(t); document.removeEventListener('visibilitychange', seen); };
  }, [active]);
  useEffect(() => { if (!active) { setPlay(false); pictures.clear(); } }, [active]);

  const track = data?.track, over = data?.state === 'over';
  const bar = useMemo(() => steps(data?.frames, track, over ? data.frames?.at(-1)?.ms : now), [data, track, over, now]);
  const last = bar.findLastIndex((s) => s.kind === 'seen');
  const idx = at == null ? last : Math.max(0, bar.reduce((b, s, i) => (Math.abs(s.ms - at) < Math.abs(bar[b].ms - at) ? i : b), 0));
  const step = bar[idx] || null, storm = useMemo(() => (track && step ? stormAt(track, step.ms) : null), [track, step]);
  const ahead = step?.kind === 'ahead';

  /* ── the map, made once ── */
  useEffect(() => {
    const m = L.map(el.current, { zoomControl: false, minZoom: 3.5, maxZoom: 9, zoomSnap: 0.25, attributionControl: true, scrollWheelZoom: false, dragging: !L.Browser.mobile, maxBounds: [[25, -95], [76, 50]] }).setView([55, -40], phone ? 4.25 : 5);
    if (import.meta.env.DEV) el.current.__map = m;
    m.attributionControl.setPrefix(false).addAttribution('satellite © EUMETSAT · radar © Met Office · names © Esri');
    L.control.zoom({ position: 'topright' }).addTo(m);
    for (const [name, z] of [['land', 205], ['sat', 210], ['coast', 260], ['rain', 300], ['lines', 420], ['models', 430], ['path', 440], ['names', 460], ['storm', 640]]) { const p = m.createPane(name); p.style.zIndex = z; p.style.pointerEvents = 'none'; }
    L.tileLayer(LABELS, { pane: 'names', opacity: 0.85, maxNativeZoom: 9 }).addTo(m);
    const none = [[54, -41], [55, -40]];
    const cv = document.createElement('canvas'); cv.width = 2; cv.height = 2;
    layer.current = { sat: pictureTurn(m, { pane: 'sat', melt: true }), cv, rain: new CanvasOverlay(cv, none, { pane: 'rain', opacity: 0, interactive: false }).addTo(m), lines: L.layerGroup().addTo(m), models: L.layerGroup().addTo(m), path: L.layerGroup().addTo(m), storm: L.marker([55, -40], { pane: 'storm', interactive: false, keyboard: false, opacity: 0, icon: L.divIcon({ className: 'st-eye', iconSize: [0, 0], html: '<i></i><span></span>' }) }).addTo(m) };
    map.current = m;
    m.on('dragstart', () => setFollow(false));
    if (L.Browser.mobile) m.on('click', () => setFull(true));
    let alive = true;
    loadOutlines().then((o) => {
      if (!alive) return;
      /* the land round the North Atlantic: its outline over the pictures, and dark ground under them for the forecast, which has none */
      const all = (o.land.features || [o.land]).flatMap((f) => (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates));
      const near = all.filter(([r]) => { const x = r.map((p) => p[0]), y = r.map((p) => p[1]); return Math.max(...x.slice(0, 5000)) > -100 && Math.min(...x.slice(0, 5000)) < 50 && Math.max(...y.slice(0, 5000)) > 24; });
      const land = { type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: near } };
      L.geoJSON(land, { pane: 'land', interactive: false, renderer: L.canvas({ pane: 'land', padding: 0.25 }), style: { stroke: false, fillColor: '#263449', fillOpacity: 1 } }).addTo(m);
      L.geoJSON(land, { pane: 'coast', interactive: false, renderer: L.canvas({ pane: 'coast', padding: 0.25 }), style: { color: 'rgba(255,255,255,0.62)', weight: 0.9, fill: false } }).addTo(m);
    }).catch(() => { /* the names and the pictures do without */ });
    const ro = new ResizeObserver(() => m.invalidateSize({ animate: false }));
    ro.observe(el.current);
    return () => { alive = false; ro.disconnect(); emptyCanvases(m.getContainer()); m.remove(); map.current = null; pictures.clear(); };
  }, []);

  /* ── the storm in the middle of what is free of the panels ── */
  const place = useCallback((p, animate) => {
    const m = map.current;
    if (!m || !p) return;
    const box = el.current.getBoundingClientRect(), dock = root.current.querySelector('.st-dock')?.getBoundingClientRect(), top = root.current.querySelector('.st-top')?.getBoundingClientRect();
    const low = dock ? Math.max(0, box.bottom - dock.top) : 0, high = top ? top.bottom - box.top : 0;
    const c = m.project([p.lat, p.lon]).add([0, (low - high) / 2]);
    m.panTo(m.unproject(c), animate ? { animate: true, duration: 0.5, easeLinearity: 0.5 } : { animate: false });
  }, []);
  /* its whole way at once, in what is free of the panels */
  const whole = () => {
    const m = map.current, box = el.current.getBoundingClientRect(), dock = full ? root.current.querySelector('.st-dock')?.getBoundingClientRect() : null;
    if (!m || !track) return;
    setFollow(false); setChoosing(false);
    m.fitBounds(L.latLngBounds(track.map((p) => [p.lat, p.lon])), { paddingTopLeft: [26, 60], paddingBottomRight: [26, dock ? Math.max(20, box.bottom - dock.top + 20) : 26], animate: true, duration: 0.6 });
  };
  const been = useRef(false), hold = useRef(null);
  hold.current = follow ? storm : null;
  useEffect(() => { const m = map.current, stay = () => { if (hold.current) place(hold.current, true); }; m.on('zoomend', stay); return () => { m.off('zoomend', stay); }; }, [place]);
  useEffect(() => {
    if (!follow || !storm) return;
    place(storm, been.current);
    been.current = true;
  }, [follow, storm, place]);

  /* ── the full screen: its element goes to the end of the app's root and back (a card that blurs what is behind it holds a fixed layer inside itself),
     closer in, and the map can be dragged there with one finger and zoomed with the wheel ── */
  useLayoutEffect(() => {
    const node = root.current, m = map.current;
    if (!full || !node?.parentNode || !m) return undefined;
    const spot = document.createComment('storm'), was = m.getZoom(), touch = L.Browser.mobile;
    const settle = (z) => { m.invalidateSize({ animate: false }); m.setZoom(z, { animate: false }); if (hold.current) place(hold.current, false); };
    node.parentNode.insertBefore(spot, node);
    (document.getElementById('root') || document.body).appendChild(node);
    document.documentElement.classList.add('st-open');
    m.dragging.enable(); m.scrollWheelZoom.enable();
    settle(Math.min(9, was + 1));
    const key = (e) => { if (e.key === 'Escape') setFull(false); };
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('keydown', key);
      document.documentElement.classList.remove('st-open');
      if (spot.parentNode) { spot.parentNode.insertBefore(node, spot); spot.remove(); }
      if (!map.current) return;
      if (touch) m.dragging.disable();
      m.scrollWheelZoom.disable();
      setFollow(true);                                     // back in the page: the storm in the middle again
      requestAnimationFrame(() => { if (map.current) settle(was); });
    };
  }, [full, place]);
  useBackCloses(full, () => setFull(false));
  useEffect(() => { if (ask) { setFull(true); onAsked?.(); } }, [ask]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── the pictures of the moment: the new one fades in over the old one, the rain changes with it ── */
  const turn = useRef(0);
  const satOn = on.sat && !ahead, rainOn = on.rain && !ahead;
  useEffect(() => {
    const l = layer.current, mine = (turn.current += 1);
    if (!step || !l.sat) return;
    if (ahead) { l.sat.hide(); l.rain.setOpacity(0); setShown(step.ms); return; }
    Promise.all([satOn ? image(satUrl(step), play ? PLAYED : 0) : null, rainOn && step.rain ? image(rainUrl(step)).catch(() => null) : null]).then(([sat, rain]) => {
      if (turn.current !== mine || !map.current) return;
      const b = boxOf(step.box);
      if (satOn) l.sat.show(`${satUrl(step)} ${sat.width}`, sat, b); else l.sat.hide();
      if (rain) {
        const half = play ? 2 : 1, W = Math.round((rain.naturalWidth || rain.width) / half), H = Math.round((rain.naturalHeight || rain.height) / half), { cv } = l;
        if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
        const g = cv.getContext('2d', { willReadFrequently: true });
        g.imageSmoothingEnabled = false; g.globalCompositeOperation = 'copy'; g.drawImage(rain, 0, 0, W, H);
        const d = g.getImageData(0, 0, W, H), px = new Uint32Array(d.data.buffer), c = colours();
        for (let i = 0; i < px.length; i += 1) px[i] = c[px[i] & 255];
        g.putImageData(d, 0, 0); meltEdges(g, W, H);
        l.rain.setBounds(b); l.rain.setOpacity(1);
      } else l.rain.setOpacity(0);
      setShown(step.ms);
    }).catch(() => { if (turn.current === mine) setShown(null); });
  }, [step?.ms, step?.box?.[0], step?.rain, satOn, rainOn, ahead, play]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── its marker, its path, the pressure lines ── */
  useEffect(() => {
    const l = layer.current;
    if (!storm || !l.storm) return;
    l.storm.setLatLng([storm.lat, storm.lon]).setOpacity(1);
    const e = l.storm.getElement()?.querySelector('span');
    if (e) e.textContent = `${Math.round(storm.hpa)}`;
  }, [storm]);
  useEffect(() => {
    const g = layer.current.path;
    if (!g) return;
    g.clearLayers();
    if (!on.path || !track || !storm) return;
    const here = [storm.lat, storm.lon], ll = (p) => [p.lat, p.lon], line = (pts, o) => { L.polyline(pts, { pane: 'path', color: 'rgba(4,10,20,0.6)', weight: 5.5, interactive: false }).addTo(g); L.polyline(pts, { pane: 'path', weight: 2.6, interactive: false, ...o }).addTo(g); };
    line([...track.filter((p) => p.ms < storm.ms).map(ll), here], { color: '#ffffff' });
    line([here, ...track.filter((p) => p.ms > storm.ms).map(ll)], { color: '#ffd23f', dashArray: '3 7' });
    for (const p of track) {
      const h = Number(new Date(p.ms).toLocaleTimeString('en-GB', { ...ZONE, hour: '2-digit' }));
      if (h % 6 || Math.abs(p.ms - storm.ms) < 2 * 36e5) continue;
      L.circleMarker(ll(p), { pane: 'path', radius: 4, weight: 2, color: '#0a1220', fillColor: p.ms < storm.ms ? '#fff' : '#ffd23f', fillOpacity: 1, interactive: false }).addTo(g);
      L.marker(ll(p), { pane: 'path', interactive: false, keyboard: false, icon: L.divIcon({ className: 'st-hour', iconSize: [0, 0], html: `<span>${h === 0 ? dayOf(p.ms).split(' ').slice(0, 2).join(' ').replace(',', '') : hhmm(p.ms)}</span>` }) }).addTo(g);
    }
  }, [track, storm, on.path]);
  /* the models that are picked: each its track, where it has the storm at the moment on show, and how far off that is */
  const drawn = useMemo(() => (forecasts?.models || []).filter((m) => picked.includes(m.id)).map((m) => {
    const r = from === 'new' ? m.runs.at(-1) : m.runs.find((x) => x.run === from);
    if (!r) return null;
    const p = step ? stormAt(r.points, step.ms) : null;
    return { id: m.id, name: shortName(m), points: r.points, p, off: p && storm && !ahead && step.ms - r.run >= 6 * 36e5 ? km(p, storm) : null };
  }).filter(Boolean), [forecasts, picked, from, step, storm, ahead]);
  useEffect(() => {
    const g = layer.current.models;
    if (!g) return;
    g.clearLayers();
    for (const d of drawn) {
      const c = COLOURS[d.id], pts = d.points.map((p) => [p.lat, p.lon]);
      L.polyline(pts, { pane: 'models', color: 'rgba(4,10,20,0.55)', weight: 5, interactive: false }).addTo(g);
      L.polyline(pts, { pane: 'models', color: c, weight: 2.6, interactive: false }).addTo(g);
      if (!d.p) continue;
      if (d.off > 25) L.polyline([[d.p.lat, d.p.lon], [storm.lat, storm.lon]], { pane: 'models', color: c, weight: 1.4, dashArray: '2 5', interactive: false }).addTo(g);
      L.circleMarker([d.p.lat, d.p.lon], { pane: 'models', radius: 6, weight: 2, color: '#0a1220', fillColor: c, fillOpacity: 1, interactive: false }).addTo(g);
    }
  }, [drawn, storm]);
  const lineKey = useMemo(() => (on.lines && step ? linesAt(track, step.ms) : null), [on.lines, step, track]);
  const kept = useRef(new Map());
  useEffect(() => {
    const g = layer.current.lines;
    if (!g) return undefined;
    if (!lineKey) { g.clearLayers(); return undefined; }
    let alive = true;
    const url = `${API}/lines/${lineKey.stamp}.json?of=${encodeURIComponent(lineKey.of)}`;
    if (!kept.current.has(url)) kept.current.set(url, fetch(url).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status)))).catch(() => { kept.current.delete(url); return null; }));
    kept.current.get(url).then((j) => {
      if (!alive || !j || !map.current) return;
      g.clearLayers();
      for (const [v, xy] of j.lines) {
        const pts = [];
        for (let i = 0; i < xy.length; i += 2) pts.push([xy[i + 1], xy[i]]);
        L.polyline(pts, { pane: 'lines', color: 'rgba(255,255,255,0.72)', weight: v % 20 === 0 ? 2 : 1.1, interactive: false, smoothFactor: 1.4 }).addTo(g);
        /* its value where the path has nothing to say */
        const free = [0.38, 0.6, 0.2, 0.8, 0.5, 0.1, 0.9].map((s) => pts[Math.floor(pts.length * s)]).find(([la, lo]) => !track.some((p) => Math.abs(p.lat - la) < 2.4 && Math.abs(p.lon - lo) < 3.6));
        if (pts.length > 16 && free) L.marker(free, { pane: 'lines', interactive: false, keyboard: false, icon: L.divIcon({ className: 'st-hpa', iconSize: [0, 0], html: `<span>${v}</span>` }) }).addTo(g);
      }
    });
    return () => { alive = false; };
  }, [lineKey?.stamp, lineKey?.of]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── playing: the pictures one after another, each waited for, a rest on the newest ── */
  useEffect(() => {
    if (!play || !step) return undefined;
    if (shown !== step.ms) return undefined;
    const next = ahead ? (idx + 1 < bar.length ? idx + 1 : 0) : idx + 1 <= last ? idx + 1 : 0;
    const t = setTimeout(() => setAt(bar[next].ms), idx === last ? 1500 : 420);
    for (let i = 1; i <= 2; i += 1) { const s = bar[idx + i]; if (s?.kind === 'seen') { if (on.sat) image(satUrl(s), PLAYED).catch(() => {}); if (on.rain && s.rain) image(rainUrl(s)).catch(() => {}); } }
    return () => clearTimeout(t);
  }, [play, shown, step, idx, bar, last, ahead, on.sat, on.rain]);
  const toggle = () => { if (play) { setPlay(false); if (idx === last) setAt(null); } else { if (idx >= last || ahead) setAt(bar[0].ms); setPlay(true); } };

  /* ── the bar: grabbed anywhere ── */
  const rail = useRef(null), held = useRef(null);
  const go = (i) => { setPlay(false); setAt(i === last ? null : bar[i].ms); };
  const span = bar.length > 1 ? bar.length - 1 : 1, share = (i) => (i / span) * 100;
  const pick = (x) => { const r = rail.current.getBoundingClientRect(); go(Math.round(Math.max(0, Math.min(1, (x - r.left) / r.width)) * span)); };
  const grip = {
    onPointerDown: (e) => { if (!bar.length || (e.pointerType === 'mouse' && e.button)) return; held.current = e.pointerId; try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* follows without */ } pick(e.clientX); },
    onPointerMove: (e) => { if (held.current === e.pointerId) pick(e.clientX); },
    onPointerUp: () => { held.current = null; }, onPointerCancel: () => { held.current = null; },
    onKeyDown: (e) => { const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key]; if (d) { e.preventDefault(); go(Math.max(0, Math.min(bar.length - 1, idx + d))); } }
  };

  /* ── what is said of it ── */
  const metric = units.windSpeed === 'kmh', far = (d) => (metric ? `${round(d)} km` : `${round(miles(d))} miles`);
  const facts = useMemo(() => {
    if (!storm) return null;
    const go6 = change(track, storm.ms), way = motion(track, storm.ms), d = toUk(storm);
    return { go6, way, d };
  }, [storm, track]);
  const home = useMemo(() => { try { return localPlaces().places.find((p) => p.label === 'home') || localPlaces().places[0] || null; } catch { return null; } }, []);
  const next = useMemo(() => {
    if (!track || over) return null;
    const n = home && nearest(track, home), first = reachesUk(track);
    return { near: n && n.km < 800 && n.ms > now ? n : null, first: first > now ? first : null };
  }, [track, home, now, over]);
  const loading = step && !ahead && shown !== step.ms;
  /* where the instruments round it put the centre, against the models' newest runs: said when it is ten miles or more (server/stormtracker/measured.py) */
  const north = over ? null : data?.measured?.north, aside = north == null || Math.abs(north) < 16 ? null
    : north < 0 ? `Its centre is ${far(-north)} farther south than the models had it` : `Its centre is ${far(north)} farther north than the models had it`;

  /* ── the screen as a picture: what is on it now, and the part of the map that is in view between the panels ── */
  const [picture, setPicture] = useState(null), closePicture = useCallback(() => setPicture(null), []);
  const take = async () => {
    const m = map.current, l = layer.current;
    if (!m || !storm || !facts) return;
    setPlay(false); setOpen(false); setChoosing(false);
    const b = el.current.getBoundingClientRect(), dock = full ? root.current.querySelector('.st-dock')?.getBoundingClientRect() : null, top = root.current.querySelector('.st-top')?.getBoundingClientRect();
    const y0 = full && top ? Math.max(0, top.bottom - b.top) : 0, y1 = dock ? Math.max(y0 + 60, dock.top - b.top) : b.height, corner = (x, y) => { const p = m.containerPointToLatLng([x, y]); return world(p.lat, p.lng); }, a = corner(0, y0), z = corner(b.width, y1);
    const url = lineKey && `${API}/lines/${lineKey.stamp}.json?of=${encodeURIComponent(lineKey.of)}`, [sat, lines] = await Promise.all([satOn ? own(satUrl(step)).catch(() => null) : null, url ? kept.current.get(url) : null]);
    let rain = null;
    if (rainOn && step.rain && shown === step.ms) { rain = document.createElement('canvas'); rain.width = l.cv.width; rain.height = l.cv.height; rain.getContext('2d').drawImage(l.cv, 0, 0); }
    const unit = metric ? 'km' : 'miles', first = !over && !ahead ? reachesUk(track) : null;
    setPicture({ seen: [a[0], a[1], z[0], z[1]], wide: b.width > y1 - y0, scene: {
      name: data.storm?.name || 'The storm', step, storm, track, on, sat, rain, lines: lines?.lines || null,
      rainKey: { colours: Array.from({ length: CELLS }, (_, i) => { const q = familyColour(0, Math.exp(KEY_LO + ((i + 0.5) / CELLS) * (KEY_HI - KEY_LO))); return q ? `rgb(${q[0]},${q[1]},${q[2]})` : 'transparent'; }), ticks: TICKS.map((v) => [v, (Math.log(v) - KEY_LO) / (KEY_HI - KEY_LO)]) },
      models: drawn.map((d) => ({ ...d, colour: COLOURS[d.id] })), off: (d) => `${Math.round(metric ? d : miles(d))} ${unit} off`,
      facts: [
        { name: 'Pressure', value: `${Math.round(storm.hpa)} hPa`, more: facts.go6 == null ? '' : facts.go6 === 0 ? 'steady for 6 h' : facts.go6 < 0 ? `down ${-facts.go6} in 6 h` : `up ${facts.go6} in 6 h` },
        { name: 'Moving', value: facts.way ? fmtWind(miles(facts.way.kmh)) : 'n/a', more: facts.way ? facts.way.toward : '' },
        { name: 'Strongest gusts', value: storm.gust == null ? 'n/a' : fmtWind(storm.gust), more: 'near the storm' },
        { name: 'From the UK', value: miles(facts.d) < 25 ? 'Here' : far(facts.d), more: miles(facts.d) < 25 ? 'over the UK' : 'from its centre' },
      ],
      note: first && first > step.ms ? `Its centre reaches the UK ${when(first)}` : '',
      credit: [sat && 'Satellite © EUMETSAT', rain && 'Rain: radar © Met Office near the UK, a satellite estimate beyond', 'Land: Natural Earth'].filter(Boolean).join(' · '),
    } });
  };
  const pane = forecasts && <StormModels data={forecasts} picked={picked} onPick={setPicked} from={from} onFrom={setFrom} metric={metric} onWhole={whole} />;
  const names = { mo: 'Met Office', ec: 'ECMWF', gfs: 'GFS', icon: 'ICON' };

  return (
    <div className="st-part">
      <ChartHead t={t} phone={phone} title="Live tracker" sub="The storm now, with satellite and rain" />
      <div ref={root} className={`st${full ? ' is-full' : ''}${t.flat ? ' is-flat' : ''}`} {...(full ? { role: 'dialog', 'aria-modal': true, 'aria-label': 'Live tracker, full screen' } : {})}>
        <div ref={el} className="st-map" aria-label={`Live map of ${data?.storm?.name || 'the storm'}`} />
        <div className="st-top">
          <img className="st-logo" src="/icons/logo-320.webp" alt="MyWeatherUK" draggable={false} />
          <div className="st-name">
            {full && <b className="lq-title">{data?.storm?.name || 'Live tracker'}</b>}
            <p className="lq-sub">{over ? 'The storm is over: its last pictures' : step ? (ahead ? (data.forecast ? `Forecast: ICON, ${hhmm(Date.parse(data.forecast.run))} run` : 'Forecast: pressure lines and centre') : idx === last && !play ? <><i className="st-live" />Live</> : 'Earlier pictures') : 'Live storm tracker'}</p>
          </div>
          <button type="button" className="lq lq-btn is-round" onClick={take} disabled={!storm} aria-haspopup="dialog" aria-label="Save picture" title="Save picture"><ImageDown /></button>
          <button type="button" className={`lq lq-btn is-round${open ? ' is-on' : ''}`} onClick={() => { setOpen((v) => !v); setChoosing(false); }} aria-expanded={open} aria-label="Map layers"><Layers /></button>
          <button type="button" className="lq lq-btn is-round" onClick={() => setFull((v) => !v)} aria-label={full ? 'Leave full screen' : 'Full screen'} title={full ? 'Leave full screen' : 'Full screen'}>{full ? <Minimize2 /> : <Maximize2 />}</button>
        </div>

        {(drawn.length > 0 || (full && forecasts)) && (
          <div className="st-left">
            {full && <button type="button" className={`lq lq-btn st-models-btn${choosing ? ' is-on' : ''}`} aria-expanded={choosing} onClick={() => { setChoosing((v) => !v); setOpen(false); }}><Spline /><span>Models</span></button>}
            {!(full && choosing) && drawn.length > 0 && (
              <ul className="st-drawn" aria-label="Model tracks on the map">
                {drawn.map((d) => <li key={d.id}><i style={{ background: COLOURS[d.id] }} /><b translate="no">{d.name}</b>{d.off != null && <span>{`${Math.round(metric ? d.off : miles(d.off))} ${metric ? 'km' : 'miles'} off`}</span>}</li>)}
              </ul>
            )}
          </div>
        )}
        {full && choosing && pane && (
          <div className="st-choose lq" role="dialog" aria-label="Models">
            <button type="button" className="st-choose-close" onClick={() => setChoosing(false)} aria-label="Close the models"><X /></button>
            {pane}
          </div>
        )}
        {open && (
          <div className="st-layers lq" role="dialog" aria-label="Map layers">
            <div className="st-layers-head"><b>Map layers</b><button type="button" onClick={() => setOpen(false)} aria-label="Close the layers"><X /></button></div>
            {LAYERS.map((l) => (
              <div key={l.id} className="st-layer">
                <span className="st-layer-icon" aria-hidden="true"><l.icon /></span>
                <span className="st-layer-text"><b>{l.name}</b><small>{l.note}</small></span>
                <button type="button" role="switch" aria-checked={!!on[l.id]} aria-label={l.name} className="lq-switch" onClick={() => setOn((o) => ({ ...o, [l.id]: !o[l.id] }))} />
              </div>
            ))}
            <p className="st-how">The centre comes from the air pressure measured by buoys, platforms and airports round the storm. Its forecast is the newest run of the German weather service’s ICON model. The satellite’s pictures reach us about 20 minutes after they are taken.</p>
            {data?.measured && <p className="st-how">{`Last measured at ${hhmm(Date.parse(data.measured.t))}, from ${data.measured.n} readings.`}</p>}
            {data?.models && <p className="st-how" translate="no">{[...data.models, ...(data.forecast ? [data.forecast] : [])].map((m) => `${names[m.id]} ${m.run.slice(11, 13)}Z`).join(' · ')}</p>}
          </div>
        )}
        {!open && !(full && choosing) && rainOn && step?.rain ? <Key radar={!!step.radar} /> : null}
        {!follow && storm && <button type="button" className="lq lq-btn st-follow" onClick={() => { setFollow(true); place(storm, true); }}><LocateFixed /><span>Follow the storm</span></button>}

        <div className="st-dock lq">
          {!data || !storm ? (
            <p className="st-wait">{failed && !data ? 'The tracker cannot be reached just now. It tries again every minute.' : data && !data.track ? 'The storm’s first positions are being worked out: back in a few minutes.' : data && !bar.length ? 'The first satellite pictures are on their way.' : <><Loader2 className="animate-spin" />Loading…</>}</p>
          ) : (
            <>
              <div className="st-facts">
                <div><small>Pressure</small><b>{`${Math.round(storm.hpa)} hPa`}</b><span>{facts.go6 == null ? '' : facts.go6 === 0 ? 'steady for 6 h' : facts.go6 < 0 ? `down ${-facts.go6} in 6 h` : `up ${facts.go6} in 6 h`}</span></div>
                <div><small>Moving</small><b>{facts.way ? fmtWind(miles(facts.way.kmh)) : 'n/a'}</b><span>{facts.way ? facts.way.toward : ''}</span></div>
                <div><small>Strongest gusts</small><b>{storm.gust == null ? 'n/a' : fmtWind(storm.gust)}</b><span>near the storm</span></div>
                <div><small>From the UK</small><b>{miles(facts.d) < 25 ? 'Here' : far(facts.d)}</b><span>{miles(facts.d) < 25 ? 'over the UK' : 'from its centre'}</span></div>
              </div>
              {(aside || (next && (next.first || next.near))) && (
                <p className="st-next">
                  {aside && <span className="st-aside">{aside}</span>}
                  {next?.first && <span>{`Its centre reaches the UK ${when(next.first)}`}</span>}
                  {next?.near && <span>{`Closest to ${home.name || home.label}: ${when(next.near.ms)}, ${far(next.near.km)}`}</span>}
                </p>
              )}
              <div className="st-now">
                <button type="button" className="st-play" onClick={toggle} disabled={last < 1} aria-label={play ? 'Pause' : 'Play'}>{play ? <Pause /> : <Play />}</button>
                <b>{hhmm(step.ms)}</b>
                <small>{loading && !play ? <><Loader2 className="animate-spin" />Loading</> : ahead ? `${dayOf(step.ms)} · ${ago(step.ms, now)}` : ago(step.ms, now)}</small>
                {(at != null || play) && <button type="button" className="st-tolive" onClick={() => { setPlay(false); setAt(null); setFollow(true); }}>{over ? 'Newest' : 'Live'}</button>}
              </div>
              <div className="st-track" role="slider" tabIndex={0} aria-label="Time" aria-valuemin={0} aria-valuemax={bar.length - 1} aria-valuenow={idx} aria-valuetext={when(step.ms)} {...grip}>
                <div ref={rail} className="st-rail" style={{ '--split': `${share(last)}%`, '--at': `${share(idx)}%` }}><i /><em /><span className={ahead ? 'is-ahead' : ''} /></div>
              </div>
              <div className="st-ends"><span>{bar[0] && hhmm(bar[0].ms)}</span><span>{bar.at(-1).kind === 'ahead' ? `Forecast to ${when(bar.at(-1).ms)}` : ''}</span></div>
            </>
          )}
        </div>
        {!full && pane}
      </div>
      {picture && <StormPicture {...picture} dark={!t.light} onClose={closePicture} />}
    </div>
  );
}
