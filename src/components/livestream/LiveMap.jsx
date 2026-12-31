/* The stream's map (30 Dec 2026): the Met Office radar with lightning and warnings, or the storm on its track with the satellite round it. What stands in a
   slot keeps the show's view whatever its size, and what is drawn on it is fixed to the ground. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import 'leaflet/dist/leaflet.css';
import 'leaflet';
import L from '@/lib/leafletFixes';
import { CanvasOverlay } from '@/lib/canvasOverlay';
import { UK_EDGE, UK_RADAR_VIEW, drawRadarFrame, mercHeight, radarBox } from '@/lib/ukRadar';
import { loadRadar, subscribeRadar } from '@/components/radar/radarFeed';
import { useWarnings } from '@/hooks/useWarnings';
import { areaOf, placesNamed, rankOf } from '@/lib/warningRules';
import { outlinesOf } from '@/lib/ukWarningAreas';
import { linesAt, stampOf, stormAt } from '@/lib/stormTracker';
import { Shapes } from './Draw';
import { useClock, useStormData } from './live';

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const BASES = { dark: ['Canvas/World_Dark_Gray_Base', 'Canvas/World_Dark_Gray_Reference'], light: ['Canvas/World_Light_Gray_Base', 'Canvas/World_Light_Gray_Reference'], photo: ['World_Imagery', 'Reference/World_Boundaries_and_Places'] };
const SEV = { 1: '#facc15', 2: '#f97316', 3: '#dc2626' };
const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
const DAYTIME = new Intl.DateTimeFormat('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
const EMPTY = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
/** The maps on show in this window, for the drawing to find the one under the pen. */
export const MAPS = new Set();

const pictures = new Map();
function image(url) {
  if (!pictures.has(url)) { const i = new Image(); i.src = url; pictures.set(url, i.decode().then(() => i).catch((e) => { pictures.delete(url); throw e; })); if (pictures.size > 90) pictures.delete(pictures.keys().next().value); }
  return pictures.get(url);
}
let warnedOutlines = new Map();
const outlineFor = (w) => { const own = areaOf(w); if (own) return Promise.resolve(own); const names = placesNamed(w), key = names.join('|'); if (!warnedOutlines.has(key)) warnedOutlines.set(key, outlinesOf(names).catch(() => { warnedOutlines.delete(key); return null; })); return warnedOutlines.get(key); };

export default function LiveMap({ what, show, set, canMove, onReady }) {
  const el = useRef(null), map = useRef(null), put = useRef({}), [size, setSize] = useState([0, 0]), [, turn] = useState(0);
  const M = show.map || {}, on = M.layers || {}, storm = what === 'storm', view = M.view?.[what] || null, base = storm && !M.stormBase ? 'dark' : M.base || 'dark';
  const dz = size[0] ? Math.log2(Math.min(size[0] / 1920, size[1] / 1080)) : 0, busy = useRef(false), said = useRef(''), ready = useRef(onReady); ready.current = onReady;
  const now = useClock(30e3);

  useEffect(() => {
    const m = L.map(el.current, { zoomControl: false, attributionControl: false, zoomSnap: 0, zoomDelta: 0.5, wheelPxPerZoomLevel: 140, wheelDebounceTime: 16, zoomAnimation: false, fadeAnimation: true, minZoom: 2, maxZoom: 13, keyboard: false, doubleClickZoom: false, inertia: true, dragging: !!canMove, scrollWheelZoom: !!canMove, touchZoom: !!canMove, boxZoom: false }).setView([54.9, -4.2], 5);
    if (import.meta.env.DEV) el.current.__map = m;
    for (const [n, z] of [['sat', 210], ['warn', 280], ['radar', 300], ['iso', 420], ['roads', 330], ['track', 440], ['names', 460]]) { const p = m.createPane(n); p.style.zIndex = z; p.style.pointerEvents = 'none'; }
    map.current = m;
    let raf = 0; const draw = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; turn((x) => x + 1); }); };
    m.on('move zoom resize viewreset', draw);
    const me = { el: el.current, map: m, what }; MAPS.add(me);
    const ro = new ResizeObserver(() => { const e = el.current; if (!e) return; m.invalidateSize({ animate: false }); setSize([e.offsetWidth, e.offsetHeight]); });
    ro.observe(el.current);
    return () => { MAPS.delete(me); ro.disconnect(); cancelAnimationFrame(raf); m.remove(); map.current = null; put.current = {}; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── the ground and its names ── */
  useEffect(() => {
    const m = map.current, [ground, names] = BASES[base] || BASES.dark, told = () => ready.current?.();
    const a = L.tileLayer(`${ESRI}/${ground}/MapServer/tile/{z}/{y}/{x}`, { maxNativeZoom: base === 'photo' ? 17 : 14, className: 'ls-tile', keepBuffer: 3 }).addTo(m);
    a.once('load', told);
    const t = setTimeout(told, 1800);
    const b = on.names !== false ? L.tileLayer(`${ESRI}/${names}/MapServer/tile/{z}/{y}/{x}`, { pane: 'names', maxNativeZoom: base === 'photo' ? 13 : 14, className: 'ls-tile' }).addTo(m) : null;
    return () => { clearTimeout(t); if (map.current) { a.remove(); b?.remove(); } };
  }, [base, on.names]);

  /* ── the view: the show's, whatever the size of the slot; moved here, it is everyone's ── */
  const data = useStormData(), track = data?.track, here = track ? stormAt(track, now) : null;
  const want = view || (storm ? (here ? [here.lat, here.lon, 5.4] : [55, -14, 4.6]) : [54.9, -4.2, 5.9]);
  const wantKey = `${want[0].toFixed(3)},${want[1].toFixed(3)},${want[2].toFixed(2)}`, first = useRef(true);
  useEffect(() => {
    const m = map.current;
    if (!m || !size[0]) return;
    if (said.current === wantKey && !first.current && !busy.current) { if (Math.abs(m.getZoom() - want[2] - dz) > 0.02) m.setView([want[0], want[1]], want[2] + dz, { animate: false }); return; }
    said.current = wantKey;
    if (first.current) { first.current = false; m.setView([want[0], want[1]], want[2] + dz, { animate: false }); return; }
    busy.current = true;
    m.flyTo([want[0], want[1]], want[2] + dz, { duration: 1.5, easeLinearity: 0.2 });
    m.once('moveend', () => { busy.current = false; });
  }, [wantKey, size[0], size[1]]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const m = map.current;
    if (!canMove) return undefined;
    let mine = false, last = 0;
    const begin = () => { m.stop(); busy.current = false; mine = true; };
    const tell = (end) => { if (!mine || busy.current) return; const t = performance.now(); if (!end && t - last < 110) return; last = t; const c = m.getCenter(), v = [+c.lat.toFixed(3), +c.lng.toFixed(3), +(m.getZoom() - dz).toFixed(2)], k = `${v[0].toFixed(3)},${v[1].toFixed(3)},${v[2].toFixed(2)}`; if (k !== said.current) { said.current = k; set(['map', 'view', what], v); } if (end) mine = false; };
    const mv = () => tell(false), done = () => tell(true), e = el.current;
    m.on('move', mv); m.on('moveend', done);
    e.addEventListener('pointerdown', begin, true); e.addEventListener('wheel', begin, { capture: true, passive: true });
    return () => { m.off('move', mv); m.off('moveend', done); e.removeEventListener('pointerdown', begin, true); e.removeEventListener('wheel', begin, { capture: true }); };
  }, [canMove, dz, what, set]);

  /* ── the radar ── */
  const [radar, setRadar] = useState({ frames: [] }), radarOn = !storm && on.radar !== false;
  useEffect(() => { if (!radarOn) return undefined; const un = subscribeRadar(setRadar); loadRadar(); const t = setInterval(() => loadRadar(), 60e3); return () => { un(); clearInterval(t); }; }, [radarOn]);
  const seen = useMemo(() => radar.frames.filter((f) => f.kind !== 'ahead' && f.ready), [radar.frames]);
  const sat = useMemo(() => (storm ? (data?.frames || []).filter((f) => f.ms > now - 6 * 36e5) : []), [storm, data, now]);
  const reel = storm ? sat : seen, [at, setAt] = useState(null);
  useEffect(() => { if (!M.play || reel.length < 2) { setAt(null); return undefined; } let i = 0, t; const go = () => { setAt(i); const end = i === reel.length - 1; i = end ? 0 : i + 1; t = setTimeout(go, end ? 2200 : 260); }; go(); return () => clearTimeout(t); }, [M.play, reel.length]);
  const frame = reel[at ?? reel.length - 1] || reel.at(-1) || null;
  useEffect(() => {
    const m = map.current, p = put.current;
    if (!radarOn) { p.radar?.setOpacity(0); return; }
    if (!frame?.crop) return;
    const box = p.box || (p.box = radarBox(UK_RADAR_VIEW.lat, UK_RADAR_VIEW.lon, UK_RADAR_VIEW.halfKm));
    if (!p.cv) { p.cv = document.createElement('canvas'); p.cv.width = 1300; p.cv.height = mercHeight(box, 1300); p.radar = new CanvasOverlay(p.cv, [[box.latMin, box.lonMin], [box.latMax, box.lonMax]], { pane: 'radar', opacity: 0.86, interactive: false }).addTo(m); p.g = p.cv.getContext('2d'); p.px = p.g.createImageData(p.cv.width, p.cv.height); }
    p.radar.setOpacity(0.86);
    drawRadarFrame(p.px, frame.crop, box, frame.tcrop, UK_EDGE); p.g.putImageData(p.px, 0, 0);
  }, [radarOn, frame]);

  /* ── the satellite, the isobars and the track of the storm ── */
  useEffect(() => {
    const m = map.current, p = put.current;
    if (!storm || !frame?.box) return undefined;
    let alive = true;
    if (!p.sat) { p.sat = [0, 1].map(() => L.imageOverlay(EMPTY, [[54, -41], [55, -40]], { pane: 'sat', opacity: 0, className: 'ls-sat' }).addTo(m)); p.front = 0; }
    const url = `/api/storm-tracker/sat/${stampOf(frame.ms)}.webp?w=${frame.box[0]}`;
    image(url).then(() => { if (!alive || !map.current) return; const next = p.sat[1 - p.front], old = p.sat[p.front], b = frame.box; next.setUrl(url); next.setBounds([[b[1], b[0]], [b[3], b[2]]]); next.setOpacity(1); next.bringToFront(); old.setOpacity(0); p.front = 1 - p.front; }).catch(() => {});
    if (M.play) sat.forEach((f) => image(`/api/storm-tracker/sat/${stampOf(f.ms)}.webp?w=${f.box[0]}`).catch(() => {}));
    return () => { alive = false; };
  }, [storm, frame, M.play]); // eslint-disable-line react-hooks/exhaustive-deps
  const iso = (storm || on.isobars) && track ? linesAt(track, now) : null, [lines, setLines] = useState(null);
  useEffect(() => { if (!iso) { setLines(null); return undefined; } let alive = true; fetch(`/api/storm-tracker/lines/${iso.stamp}.json?of=${encodeURIComponent(iso.of)}`).then((r) => (r.ok ? r.json() : null)).then((j) => alive && setLines(j?.lines || null)).catch(() => {}); return () => { alive = false; }; }, [iso?.stamp, iso?.of]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── the warnings ── */
  const { mergedActive, mergedUpcoming } = useWarnings({ poll: 120e3 }), warns = useMemo(() => [...mergedActive, ...mergedUpcoming], [mergedActive, mergedUpcoming]);
  const warnKey = warns.map((w) => w.id || `${w.type}${w.validFrom}`).join('|');
  useEffect(() => {
    if (!on.warnings) return undefined;
    const m = map.current, g = L.layerGroup().addTo(m); let alive = true;
    const render = L.svg({ pane: 'warn', padding: 0.5 });
    [...warns].sort((a, b) => rankOf(a) - rankOf(b)).forEach((w) => outlineFor(w).then((shapes) => { if (!alive || !shapes) return; const c = SEV[rankOf(w)] || SEV[1]; shapes.forEach((s) => L.geoJSON(s, { pane: 'warn', renderer: render, interactive: false, style: { color: c, weight: 3, opacity: 0.95, fillColor: c, fillOpacity: 0.16 } }).addTo(g)); }));
    return () => { alive = false; if (map.current) g.remove(); };
  }, [on.warnings, warnKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── main roads ── */
  useEffect(() => {
    if (!on.roads) return undefined;
    const m = map.current, g = L.layerGroup().addTo(m), r = L.canvas({ pane: 'roads', padding: 0.3 }); let alive = true;
    fetch('/geo/main-roads.json').then((x) => x.json()).then((j) => { if (!alive) return; for (const road of j.roads) { const p = []; for (let i = 0; i < road.line.length; i += 2) p.push([road.line[i + 1], road.line[i]]); const big = /^M\d|\(M\)/.test(road.name); L.polyline(p, { pane: 'roads', renderer: r, interactive: false, color: big ? '#3b82f6' : '#94a3b8', weight: big ? 2.4 : 1.2, opacity: 0.8 }).addTo(g); } }).catch(() => {});
    return () => { alive = false; if (map.current) g.remove(); };
  }, [on.roads]);

  /* ── lightning: the last hour, the newest brightest, each new one with a ring ── */
  const bolts = useRef([]), seq = useRef(0), spark = useRef(null), [rings, setRings] = useState([]);
  useEffect(() => {
    if (!on.lightning) { bolts.current = []; setRings([]); turn((x) => x + 1); return undefined; }
    let alive = true, t;
    const add = (a) => { const out = []; for (let i = 0; i + 3 < a.length; i += 4) out.push([a[i], a[i + 1], a[i + 2]]); return out; };
    const start = async () => { const n = Date.now(), j = await fetch(`/api/lightning/strikes?from=${n - 36e5}&to=${n + 6e4}&region=uk&uk=all`).then((r) => r.json()); if (!alive) return; bolts.current = add(j.strikes || []); seq.current = j.seq || 0; turn((x) => x + 1); };
    const go = async () => {
      try {
        if (!seq.current) await start(); else {
          const j = await fetch(`/api/lightning/live?after=${seq.current}&region=uk&uk=all`).then((r) => r.json()); if (!alive) return;
          if (j.reset) await start(); else { seq.current = j.seq; const fresh = add(j.strikes || []).filter((s) => s[0] > Date.now() - 3e5); const old = Date.now() - 36e5; bolts.current = bolts.current.filter((s) => s[0] > old).concat(fresh); if (fresh.length) { setRings(fresh.slice(-40).map((s, i) => ({ k: `${s[0]}${i}${j.seq}`, s }))); turn((x) => x + 1); } }
        }
      } catch { /* the next time */ }
      if (alive) t = setTimeout(go, 8000);
    };
    go();
    return () => { alive = false; clearTimeout(t); seq.current = 0; };
  }, [on.lightning]);
  const m = map.current, dot = size[0] < 900 ? 0.62 : 1;
  useEffect(() => {
    const c = spark.current; if (!c || !m) return;
    if (c.width !== size[0] || c.height !== size[1]) { c.width = size[0]; c.height = size[1]; }
    const g = c.getContext('2d'); g.clearRect(0, 0, c.width, c.height);
    for (const [ms, la, lo] of bolts.current) {
      const { x, y } = m.latLngToContainerPoint([la, lo]); if (x < -20 || y < -20 || x > c.width + 20 || y > c.height + 20) continue;
      const age = (Date.now() - ms) / 6e4, r = (age < 5 ? 7 : age < 15 ? 5.5 : 4) * dot;
      g.fillStyle = age < 5 ? '#ffffff' : age < 15 ? '#fde047' : age < 30 ? '#fb923c' : '#e11d48'; g.globalAlpha = age < 30 ? 1 : 0.75; g.strokeStyle = 'rgba(8,20,40,.75)'; g.lineWidth = 1.6 * dot;
      g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fill(); g.stroke();
    }
  });
  const to = (p) => { const q = m.latLngToContainerPoint([p[0], p[1]]); return [q.x, q.y]; };
  const showStorm = (storm || on.storm) && here && m, past = showStorm ? track.filter((p) => p.ms <= now) : [], next = showStorm ? track.filter((p) => p.ms > now) : [];
  const path = (list) => `M${list.map((p) => to([p.lat, p.lon]).map((x) => x.toFixed(1)).join(' ')).join('L')}`;
  const every = next.filter((p) => new Date(p.ms).getUTCHours() % 6 === 0), hp = showStorm ? to([here.lat, here.lon]) : null, small = size[0] < 900;
  const label = frame ? (storm ? `Satellite ${DAYTIME.format(frame.ms)}` : `Radar ${TIME.format(new Date(frame.valid))}`) : null;
  return (
    <div className={`ls-map g-${base}${canMove ? ' can' : ''}`}>
      <div ref={el} className="ls-leaf" />
      <canvas ref={spark} className="ls-over" />
      {m && size[0] > 0 && (
        <svg className="ls-over" width={size[0]} height={size[1]} viewBox={`0 0 ${size[0]} ${size[1]}`}>
          {lines && (storm || on.isobars) && lines.map(([v, xy], i) => { const p = []; for (let k = 0; k < xy.length; k += 2) p.push(to([xy[k + 1], xy[k]])); return <path key={i} d={`M${p.map((q) => `${q[0].toFixed(1)} ${q[1].toFixed(1)}`).join('L')}`} fill="none" stroke="#fff" strokeOpacity="0.55" strokeWidth={v % 20 === 0 ? 2.4 : 1.2} />; })}
          {showStorm && (<g className="ls-track">
            {past.length > 1 && <path d={path([...past, here])} fill="none" stroke="#fff" strokeOpacity="0.75" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />}
            {next.length > 0 && (<><path d={path([here, ...next])} fill="none" stroke="#0b2341" strokeOpacity="0.6" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" /><path d={path([here, ...next])} fill="none" stroke="#f472b6" strokeWidth="6" strokeDasharray="2 14" strokeLinecap="round" /></>)}
            {!small && every.map((p) => { const [x, y] = to([p.lat, p.lon]); if (Math.hypot(x - hp[0], y - hp[1]) < 90) return null; return <g key={p.ms}><circle cx={x} cy={y} r="8" fill="#fff" stroke="#0b2341" strokeWidth="3" /><text x={x} y={y + 34} className="ls-hour">{DAYTIME.format(p.ms)}</text></g>; })}
            <g transform={`translate(${hp[0]} ${hp[1]})`}><circle r="30" className="ls-ping" /><g className="ls-spin"><path d="M0-34A34 34 0 0 1 34 0A30 30 0 0 0 0-19ZM0 34A34 34 0 0 1-34 0A30 30 0 0 0 0 19Z" fill="#fff" stroke="#0b2341" strokeWidth="2" /></g><circle r="19" fill="#e11d48" stroke="#fff" strokeWidth="4" /></g>
            {!small && <g transform={`translate(${hp[0]} ${hp[1] - 60})`}><text className="ls-storm-name">{data.storm.name}</text><text className="ls-storm-hpa" y="-44">{Math.round(here.hpa)} hPa</text></g>}
          </g>)}
          {rings.map((r) => { const [x, y] = to([r.s[1], r.s[2]]); return <circle key={r.k} cx={x} cy={y} r="8" className="ls-ring" />; })}
          <Shapes all={show.draw?.map} to={to} size={small ? 0.6 : 1} />
        </svg>
      )}
      {label && !small && M.stamp !== false && <div className="ls-stamp">{label}{frame.kind === 'between' ? <i>Estimated</i> : null}</div>}
      {storm && data && !here && <div className="ls-nothing">No named storm to follow at the moment</div>}
      <div className="ls-credit">{storm ? 'Satellite © EUMETSAT · ' : 'Radar © Met Office · '}Map © Esri</div>
    </div>
  );
}
