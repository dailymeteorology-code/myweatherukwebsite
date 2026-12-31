/* The stream's map (30 Dec 2026): the Met Office radar with lightning and warnings, or the storm on its track with the satellite round it. What stands in a
   slot keeps the show's view whatever its size, and what is drawn on it is fixed to the ground. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import 'leaflet/dist/leaflet.css';
import 'leaflet';
import L from '@/lib/leafletFixes';
import { CanvasOverlay } from '@/lib/canvasOverlay';
import { SharpRadar } from '@/lib/radarSharp';
import { pictureTurn } from '@/lib/pictureTurn';
import { UK_EDGE, UK_RADAR_VIEW, drawRadarFrame, mercHeight, radarBox } from '@/lib/ukRadar';
import { loadRadar, subscribeRadar } from '@/components/radar/radarFeed';
import { useWarnings } from '@/hooks/useWarnings';
import { areaOf, placesNamed, rankOf } from '@/lib/warningRules';
import { radarPlaces } from '@/lib/radarTimeline';
import { outlinesOf } from '@/lib/ukWarningAreas';
import { linesAt, stampOf, stormAt } from '@/lib/stormTracker';
import { Shapes } from './Draw';
import { airAt, useClock, useStormData, useTowns, useTracks } from './live';
import { nearestTo, newest, played, playing, timeOf, wanted, warnKey, within } from './air';
import { glide, moving } from './glide';
import { CHANCES, chanceAt, paintChance, stepOf, useFrost } from './frost';
import { BOX, KEY, paintSnow, snowAt, snowFrame, useSnow } from './snow';
import { nowMs, onNews } from './clock';
import { ofUk } from './model';

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const BASES = { dark: ['Canvas/World_Dark_Gray_Base', 'Canvas/World_Dark_Gray_Reference'], light: ['Canvas/World_Light_Gray_Base', 'Canvas/World_Light_Gray_Reference'], photo: ['World_Imagery', 'Reference/World_Boundaries_and_Places'] };
const SEV = { 1: '#facc15', 2: '#f97316', 3: '#dc2626' };
const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
const DAYTIME = new Intl.DateTimeFormat('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
/** The maps on show in this window, for the drawing to find the one under the pen. */
export const MAPS = new Set();

const pictures = new Map();
function image(url) {
  if (!pictures.has(url)) { const i = new Image(); i.src = url; pictures.set(url, i.decode().then(() => i).catch((e) => { pictures.delete(url); throw e; })); if (pictures.size > 90) pictures.delete(pictures.keys().next().value); }
  return pictures.get(url);
}
/* the satellite's pictures of a loop, unpacked beforehand and no larger than the screen shows them: five million points take longer to unpack than a
   picture stands, and the loop then ran on without any */
const loop = new Map();
async function unpacked(url) {
  if (!loop.has(url)) { const i = await image(url), w = Math.min(1600, i.naturalWidth), b = await createImageBitmap(i, { resizeWidth: w, resizeHeight: Math.round((i.naturalHeight * w) / i.naturalWidth), resizeQuality: 'medium' }); if (loop.has(url)) b.close(); else loop.set(url, b); while (loop.size > 40) { const k = loop.keys().next().value; loop.get(k).close(); loop.delete(k); } }
  return loop.get(url);
}
let warnedOutlines = new Map();
export const outlineFor = (w) => { const own = areaOf(w); if (own) return Promise.resolve(own); const names = placesNamed(w), key = names.join('|'); if (!warnedOutlines.has(key)) warnedOutlines.set(key, outlinesOf(names).catch(() => { warnedOutlines.delete(key); return null; })); return warnedOutlines.get(key); };

/* how wide some words are at the size of a town's sign */
let ruler = null; const wideAs = (t) => { if (!ruler) { ruler = document.createElement('canvas').getContext('2d'); ruler.font = `700 21px ${getComputedStyle(document.body).fontFamily}`; } return ruler.measureText(t).width; };

export default function LiveMap({ what, show, set, canMove, onReady }) {
  const el = useRef(null), map = useRef(null), put = useRef({}), [size, setSize] = useState([0, 0]), [, turn] = useState(0);
  const M = show.map || {}, on = M.layers || {}, storm = what === 'storm', view = M.view?.[what] || null, base = storm && !M.stormBase ? 'dark' : M.base || 'dark';
  const dz = size[0] ? Math.log2(Math.min(size[0] / 1920, size[1] / 1080)) : 0, busy = useRef(false), said = useRef(''), ready = useRef(onReady); ready.current = onReady;
  const now = useClock(30e3);

  useEffect(() => {
    const m = L.map(el.current, { zoomControl: false, attributionControl: false, zoomSnap: 0, zoomDelta: 0.5, wheelPxPerZoomLevel: 140, wheelDebounceTime: 16, zoomAnimation: false, fadeAnimation: true, minZoom: 2, maxZoom: 13, keyboard: false, doubleClickZoom: false, inertia: true, dragging: !!canMove, scrollWheelZoom: !!canMove, touchZoom: !!canMove, boxZoom: false }).setView([54.9, -4.2], 5);
    if (import.meta.env.DEV) el.current.__map = m;
    for (const [n, z] of [['sat', 210], ['snow', 270], ['risk', 272], ['radar', 300], ['radar2', 301], ['sat2', 215], ['warn', 320], ['iso', 420], ['roads', 330], ['track', 440], ['names', 460]]) { const p = m.createPane(n); p.style.zIndex = z; p.style.pointerEvents = 'none'; }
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
    const b = on.names !== false && !on.risk ? L.tileLayer(`${ESRI}/${names}/MapServer/tile/{z}/{y}/{x}`, { pane: 'names', maxNativeZoom: base === 'photo' ? 13 : 14, className: 'ls-tile' }).addTo(m) : null;
    return () => { clearTimeout(t); if (map.current) { a.remove(); b?.remove(); } };
  }, [base, on.names, on.risk]);

  /* ── the view: the show's, whatever the size of the slot; moved here, it is everyone's ── */
  const data = useStormData(), track = data?.track, here = track ? stormAt(track, now) : null;
  const sees = storm ? data?.frames?.findLast?.((f) => f.wide)?.wide || null : null, asked = view || (storm ? (here ? [here.lat, here.lon, 5.4] : [55, -14, 4.6]) : [54.9, -4.2, 5.9]);
  /* the storm's map keeps to where the satellite's picture is, so that the whole of it is filled */
  const want = sees && size[0] ? within(asked, sees, size[0] / 2 ** dz, size[1] / 2 ** dz) : asked;
  const wantKey = `${want[0].toFixed(3)},${want[1].toFixed(3)},${want[2].toFixed(2)}`, first = useRef(true), off = useRef(null);
  useEffect(() => () => off.current?.(), []);
  useEffect(() => {
    const m = map.current;
    if (!m || !size[0]) return;
    if (said.current === wantKey && !first.current && !busy.current) { if (Math.abs(m.getZoom() - want[2] - dz) > 0.02) m.setView([want[0], want[1]], want[2] + dz, { animate: false }); return; }
    said.current = wantKey;
    const secs = show.phase ? 2.8 : 1.5, go = (s) => { busy.current = true; off.current = glide(m, [want[0], want[1]], want[2] + dz, s, () => { busy.current = false; }); };
    if (first.current) {
      first.current = false;
      /* taking over from another map: opened on what that one shows, and off to its own view once it can be seen */
      const from = show.trans?.pick === 'glide' && [...MAPS].find((x) => x.map !== m && x.el.offsetWidth === size[0] && x.el.closest('.ls-scene')?.dataset.on === '1');
      if (!from) { m.setView([want[0], want[1]], want[2] + dz, { animate: false }); return; }
      m.setView(from.map.getCenter(), from.map.getZoom(), { animate: false }); busy.current = true;
      const me = {}; moving.add(me); let n = 0; const t = setInterval(() => { n += 1; if (el.current?.closest('.ls-scene')?.dataset.on !== '1' && n < 60) return; clearInterval(t); setTimeout(() => { moving.delete(me); if (map.current) go(3); }, 450); }, 100);
      off.current = () => { clearInterval(t); moving.delete(me); }; return;
    }
    off.current?.(); go(secs);
  }, [wantKey, size[0], size[1]]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const m = map.current;
    if (!canMove) return undefined;
    let mine = false, last = 0;
    const begin = () => { off.current?.(); m.stop(); busy.current = false; mine = true; };
    const tell = (end) => { if (!mine || busy.current) return; const t = performance.now(); if (!end && t - last < 110) return; last = t; const c = m.getCenter(), v = [+c.lat.toFixed(3), +c.lng.toFixed(3), +(m.getZoom() - dz).toFixed(2)], k = `${v[0].toFixed(3)},${v[1].toFixed(3)},${v[2].toFixed(2)}`; if (k !== said.current) { said.current = k; set(['map', 'view', what], v); } if (end) mine = false; };
    const mv = () => tell(false), done = () => tell(true), e = el.current;
    m.on('move', mv); m.on('moveend', done);
    e.addEventListener('pointerdown', begin, true); e.addEventListener('wheel', begin, { capture: true, passive: true });
    return () => { m.off('move', mv); m.off('moveend', done); e.removeEventListener('pointerdown', begin, true); e.removeEventListener('wheel', begin, { capture: true }); };
  }, [canMove, dz, what, set]);

  useEffect(() => {
    const m = map.current; if (!m || !size[0] || !sees) return undefined;
    m.setMinZoom(Math.max(2, within([54, 0, 2], sees, size[0], size[1])[2] - 0.02)); m.options.maxBoundsViscosity = 1; m.setMaxBounds([[sees[1] - 0.2, sees[0] - 0.2], [sees[3] + 0.2, sees[2] + 0.2]]);
    return () => { if (map.current) { m.setMaxBounds(null); m.setMinZoom(2); } };
  }, [sees?.join(), size[0], size[1]]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── the radar ── */
  const [radar, setRadar] = useState({ frames: [] }), radarOn = !storm && on.radar !== false;
  useEffect(() => { if (!radarOn) return undefined; const un = subscribeRadar(setRadar); loadRadar(); const t = setInterval(() => loadRadar(true), 60e3), un2 = onNews('radar', () => loadRadar(true)); return () => { un(); un2(); clearInterval(t); }; }, [radarOn]);
  const seen = useMemo(() => radar.frames.filter((f) => f.ready), [radar.frames]), T = timeOf(M);
  const sat = useMemo(() => { if (!storm) return []; const all = (data?.frames || []).filter((f) => f.ms > now - 6 * 36e5), wide = all.filter((f) => f.wide); return wide.length > 2 ? wide : all; }, [storm, data, now]), whole = sat.length > 0 && sat.every((f) => f.wide);
  /* pictures play once they are here, so that what is on the map is always the time it says */
  const [ripe, setRipe] = useState({}), satUrl = (f) => (whole ? `/api/storm-tracker/wide/${stampOf(f.ms)}.webp?w=${f.wide.join('_')}` : `/api/storm-tracker/sat/${stampOf(f.ms)}.webp?w=${f.box[0]}`);
  useEffect(() => { if (!storm || T.mode !== 'play') return undefined; let alive = true; (async () => { const have = {}; for (const f of [...sat].reverse()) { if (!alive) return; await unpacked(satUrl(f)).then(() => { have[f.ms] = true; }).catch(() => {}); } if (alive) setRipe(have); })(); return () => { alive = false; }; }, [storm, T.mode, whole, sat.length, sat.at(-1)?.ms]); // eslint-disable-line react-hooks/exhaustive-deps
  /* the storm's hours ahead have no picture: its isobars and its centre go on over the plain map */
  const ahead = useMemo(() => (storm ? (track || []).filter((p) => p.lines && p.ms > (sat.at(-1)?.ms ?? now)).map((p) => ({ kind: 'ahead', valid: p.ms })) : []), [storm, track, sat]); // eslint-disable-line react-hooks/exhaustive-deps
  const whenAll = Object.keys(ripe).length > 0;             // the loop begins once all of it is here; until then the newest picture stands
  const reel = useMemo(() => (storm ? [...sat.filter((f) => T.mode !== 'play' || ripe[f.ms] || (!whenAll && f === sat.at(-1))).map((f) => ({ ...f, kind: 'radar', valid: f.ms })), ...(T.mode === 'play' && (!whenAll || (T.to || 0) <= 0) ? [] : ahead)] : seen), [storm, sat, ahead, seen, ripe, whenAll, T.mode, T.to]), farAhead = storm && T.to >= 540 ? 36 * 60 : T.to;
  const list = useMemo(() => (T.mode === 'live' || !reel.length ? reel : played(reel, { ...T, to: farAhead }, nowMs())), [reel, T.mode, T.from, farAhead]); // eslint-disable-line react-hooks/exhaustive-deps
  const [at, setAt] = useState(null);
  useEffect(() => { if (T.mode !== 'play' || list.length < 2) { setAt(null); return undefined; } let t; const go = () => { const [i, left] = playing(list, T, nowMs()); setAt(i); t = setTimeout(go, Math.max(40, left)); }; go(); return () => clearTimeout(t); }, [T.mode, T.speed, T.since, list]); // eslint-disable-line react-hooks/exhaustive-deps
  const step = !reel.length ? null : T.mode === 'play' && at != null ? list[at] || list.at(-1) : T.mode === 'still' && T.at ? reel[nearestTo(reel, T.at)] : reel[newest(reel)];
  const frame = storm && step?.kind === 'ahead' ? null : step, when = T.mode === 'live' || !step ? now : step.valid;
  useEffect(() => { if (size[0] < 900) return undefined; airAt(T.mode === 'live' ? null : when); return () => airAt(null); }, [T.mode, when, size[0]]);
  useEffect(() => {
    const m = map.current, p = put.current;
    if (!radarOn) { p.radar?.setOpacity(0); p.sharp?.setFrame(null); return; }
    if (!frame?.crop) return;
    const box = p.box || (p.box = radarBox(UK_RADAR_VIEW.lat, UK_RADAR_VIEW.lon, UK_RADAR_VIEW.halfKm));
    if (!p.cv) { p.cv = document.createElement('canvas'); p.cv.width = 1300; p.cv.height = mercHeight(box, 1300); p.radar = new CanvasOverlay(p.cv, [[box.latMin, box.lonMin], [box.latMax, box.lonMax]], { pane: 'radar', opacity: 0.86, interactive: false }).addTo(m); p.g = p.cv.getContext('2d'); p.px = p.g.createImageData(p.cv.width, p.cv.height); }
    p.radar.setOpacity(0.86);
    drawRadarFrame(p.px, frame.crop, box, frame.tcrop, UK_EDGE); p.g.putImageData(p.px, 0, 0);
    /* close up: drawn at the screen's own pixels over the stretched one, as on the Radar page (31 Dec 2026, the user: "very poor quality when zoomed in") */
    p.sharp ||= new SharpRadar({ pane: 'radar2', clip: m.getPane('radar'), opacity: 0.86, padding: 0.04, maxPixels: 4e6, quickPixels: 2.4e6 }).addTo(m);
    p.sharp.setFrame(frame.crop, frame.tcrop);
  }, [radarOn, frame]);

  /* ── the satellite, the isobars and the track of the storm ── */
  useEffect(() => {
    const m = map.current, p = put.current;
    if (storm && !frame) p.sat?.hide();
    if (!storm || !frame?.box) return undefined;
    let alive = true;
    p.sat ||= pictureTurn(m, { pane: 'sat', className: 'ls-sat' });
    const url = satUrl(frame);
    const b = whole ? frame.wide : frame.box, on2 = (pic) => { if (alive && map.current) p.sat.show(`${url}${pic.close ? 'p' : ''}`, pic, [[b[1], b[0]], [b[3], b[2]]]); };
    if (T.mode === 'play' && loop.has(url)) on2(loop.get(url)); else image(url).then(on2).catch(() => {});
    return () => { alive = false; };
  }, [storm, frame?.ms, T.mode, whole]); // eslint-disable-line react-hooks/exhaustive-deps
  /* close up and not playing: the satellite's own detail, from EUMETSAT's map service, of the very same time */
  const near = storm && T.mode !== 'play' && frame?.ms && (want[2] + dz) > 5.7 ? new Date(frame.ms).toISOString() : null;
  useEffect(() => {
    if (!near) return undefined;
    const t = L.tileLayer.wms('https://view.eumetsat.int/geoserver/wms', { layers: 'mtg_fd:rgb_geocolour', format: 'image/jpeg', version: '1.3.0', pane: 'sat2', tileSize: 512, time: near, className: 'ls-tile ls-wms' }), pane = map.current.getPane('sat2');
    /* all of it at once, when the last piece is here: no squares coming in one after the other */
    pane.style.transition = 'none'; pane.style.opacity = 0; t.once('load', () => { pane.style.transition = 'opacity .8s linear'; pane.style.opacity = 1; }); t.addTo(map.current);
    return () => { if (map.current) t.remove(); };
  }, [near]);
  const iso = (storm || on.isobars) && track ? linesAt(track, when) : null, [lines, setLines] = useState(null);
  useEffect(() => { if (!iso) { setLines(null); return undefined; } let alive = true; fetch(`/api/storm-tracker/lines/${iso.stamp}.json?of=${encodeURIComponent(iso.of)}`).then((r) => (r.ok ? r.json() : null)).then((j) => alive && setLines(j?.lines || null)).catch(() => {}); return () => { alive = false; }; }, [iso?.stamp, iso?.of]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── the warnings ── */
  const { mergedActive, mergedUpcoming } = useWarnings({ poll: 45e3 }), minute = Math.floor(now / 6e4), warns = useMemo(() => wanted([...mergedActive, ...mergedUpcoming], show.warn, now), [mergedActive, mergedUpcoming, show.warn, minute]); // eslint-disable-line react-hooks/exhaustive-deps
  const warnKeys = warns.map(warnKey).join('|'), press = canMove && !show.tool?.k, hadWarn = useRef(false), wantsWarn = useRef(false); wantsWarn.current = !!on.warnings;
  useEffect(() => {
    if (!on.warnings) return undefined;
    const m = map.current, g = L.layerGroup().addTo(m), pane = m.getPane('warn'); let alive = true;
    pane.classList.toggle('fresh', !hadWarn.current); hadWarn.current = true;
    const render = L.svg({ pane: 'warn', padding: 0.5 });
    [...warns].sort((a, b) => rankOf(a) - rankOf(b)).forEach((w) => outlineFor(w).then((shapes) => { if (!alive || !shapes) return; const c = SEV[rankOf(w)] || SEV[1]; const key = warnKey(w), read = show.read === key; shapes.forEach((s) => { if (read) L.geoJSON(s, { pane: 'warn', renderer: render, interactive: false, style: { color: '#fff', weight: 9, opacity: 1, fill: false } }).addTo(g); const a = L.geoJSON(s, { pane: 'warn', renderer: render, interactive: !!press, style: { color: c, weight: read ? 5 : 3, opacity: 0.95, fillColor: c, fillOpacity: read ? 0.3 : 0.16 } }).addTo(g); if (press) a.on('click', () => set(['read'], read ? null : key)); }); }));
    return () => { alive = false; if (!map.current) return; if (wantsWarn.current) { g.remove(); return; } hadWarn.current = false; pane.classList.add('going'); setTimeout(() => { if (map.current) g.remove(); pane.classList.remove('going'); }, 480); };
  }, [on.warnings, warnKeys, show.read, press]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── the snow on the ground ── */
  const snowOn = !storm && !!on.snow, snow = useSnow(snowOn), lying = snowOn ? snowFrame(snow, when) : null, towns = useTowns(snowOn);
  useEffect(() => {
    const p = put.current; if (!lying) { p.snow?.setOpacity(0); return; }
    if (!p.snow) { p.snowCv = document.createElement('canvas'); paintSnow(p.snowCv, lying); p.snow = new CanvasOverlay(p.snowCv, BOX, { pane: 'snow', opacity: 0.92, interactive: false }).addTo(map.current); } else paintSnow(p.snowCv, lying);
    p.snow.setOpacity(0.92);
  }, [lying]);
  const deep = useMemo(() => (lying ? towns.map((t) => ({ ...t, cm: Math.round(snowAt(lying, t.lat, t.lon) ?? 0) })).filter((t) => t.cm >= 1) : []), [lying, towns]);

  /* ── the chance of snow, with the towns' own numbers in place of the map's names ── */
  const riskOn = !storm && !!on.risk, risk = useFrost(riskOn), cities = useTowns(riskOn);
  useEffect(() => {
    const p = put.current; if (!risk) { p.risk?.setOpacity(0); return; }
    if (p.riskOf !== risk) { p.riskCv ||= document.createElement('canvas'); paintChance(p.riskCv, risk); p.riskOf = risk; }
    if (!p.risk) p.risk = new CanvasOverlay(p.riskCv, BOX, { pane: 'risk', opacity: 0.92, interactive: false }).addTo(map.current);
    p.risk.setOpacity(0.92);
  }, [risk]);
  const odds = useMemo(() => (risk ? cities.filter(ofUk).map((t) => ({ ...t, p: chanceAt(risk, t.lat, t.lon)?.p })).filter((t) => t.p != null).sort((a, b) => b.n - a.n) : []), [risk, cities]);

  /* ── main roads ── */
  useEffect(() => {
    if (!on.roads) return undefined;
    const m = map.current, g = L.layerGroup().addTo(m), r = L.canvas({ pane: 'roads', padding: 0.3 }); let alive = true;
    fetch('/geo/main-roads.json').then((x) => x.json()).then((j) => { if (!alive) return; for (const road of j.roads) { const p = []; for (let i = 0; i < road.line.length; i += 2) p.push([road.line[i + 1], road.line[i]]); const big = /^M\d|\(M\)/.test(road.name); L.polyline(p, { pane: 'roads', renderer: r, interactive: false, color: big ? '#3b82f6' : '#94a3b8', weight: big ? 2.4 : 1.2, opacity: 0.8 }).addTo(g); } }).catch(() => {});
    return () => { alive = false; if (map.current) g.remove(); };
  }, [on.roads]);

  /* ── lightning: the last hour, the newest brightest, each new one with a ring ── */
  const live = useRef(true); live.current = T.mode === 'live';
  const bolts = useRef([]), seq = useRef(0), spark = useRef(null), [rings, setRings] = useState([]);
  useEffect(() => {
    if (!on.lightning) { bolts.current = []; setRings([]); turn((x) => x + 1); return undefined; }
    let alive = true, t;
    const add = (a) => { const out = []; for (let i = 0; i + 3 < a.length; i += 4) out.push([a[i], a[i + 1], a[i + 2]]); return out; };
    const start = async () => { const n = nowMs(), j = await fetch(`/api/lightning/strikes?from=${n - 4 * 36e5}&to=${n + 6e4}&region=uk&uk=all`).then((r) => r.json()); if (!alive) return; bolts.current = add(j.strikes || []); seq.current = j.seq || 0; turn((x) => x + 1); };
    const go = async () => {
      try {
        if (!seq.current) await start(); else {
          const j = await fetch(`/api/lightning/live?after=${seq.current}&region=uk&uk=all`).then((r) => r.json()); if (!alive) return;
          if (j.reset) await start(); else { seq.current = j.seq; const fresh = add(j.strikes || []).filter((s) => s[0] > nowMs() - 3e5); const old = nowMs() - 4 * 36e5; bolts.current = bolts.current.filter((s) => s[0] > old).concat(fresh); if (fresh.length && live.current) { setRings(fresh.slice(-40).map((s, i) => ({ k: `${s[0]}${i}${j.seq}`, s }))); turn((x) => x + 1); } }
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
    const clock = T.mode === 'live' ? nowMs() : when; if (clock > nowMs() + 6e5) return;      // none are known of the hours ahead
    for (const [ms, la, lo] of bolts.current) {
      if (ms > clock + 3e5 || ms < clock - 36e5) continue;
      const { x, y } = m.latLngToContainerPoint([la, lo]); if (x < -20 || y < -20 || x > c.width + 20 || y > c.height + 20) continue;
      const age = Math.max(0, clock - ms) / 6e4, r = (age < 5 ? 4 : age < 15 ? 3.4 : 2.8) * dot;
      g.fillStyle = age < 5 ? '#ffffff' : age < 15 ? '#fde047' : age < 30 ? '#fb923c' : '#e11d48'; g.globalAlpha = age < 30 ? 1 : 0.75; g.strokeStyle = 'rgba(8,20,40,.75)'; g.lineWidth = 1.2 * dot;
      g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fill(); g.stroke();
    }
  });
  const to = (p) => { const q = m.latLngToContainerPoint([p[0], p[1]]); return [q.x, q.y]; };
  const spot = track ? stormAt(track, when) : null, showStorm = (storm || on.storm) && spot && m, past = showStorm ? track.filter((p) => p.ms <= when) : [], next = showStorm ? track.filter((p) => p.ms > when) : [];
  const tracks = useTracks(!!on.models), ways = on.models && tracks && m ? tracks : [], ranked = Object.values(show.over || {}).some((o) => o?.on && o.type === 'models');
  const path = (list) => `M${list.map((p) => to([p.lat, p.lon]).map((x) => x.toFixed(1)).join(' ')).join('L')}`;
  const every = next.filter((p) => new Date(p.ms).getUTCHours() % 6 === 0), hp = showStorm ? to([spot.lat, spot.lon]) : null, small = size[0] < 900;
  const shots = []; if (deep.length && m) for (const t of [...deep].sort((a, b) => (b.n || 0) - (a.n || 0))) { const [x, y] = to([t.lat, t.lon]); if (x > 40 && y > 40 && x < size[0] - 40 && y < size[1] - 40 && !shots.some((s) => Math.abs(s.x - x) < 104 && Math.abs(s.y - y) < 46)) shots.push({ x, y, cm: t.cm, name: t.name }); if (shots.length > 44) break; }
  /* the largest towns first, none over another, and no more than leave the map to be seen */
  const signs = [], far = want[2] < 7; if (odds.length && m) for (const t of odds) { const [x, y] = to([t.lat, t.lon]), h = small ? 20 : 38, w = wideAs(`${t.name} ${t.p}%`) * (small ? 0.55 : 1) + (small ? 26 : 62), gap = small ? 6 : far ? 30 : 22; if (x > w / 2 + 12 && y > 30 && x < size[0] - w / 2 - 12 && y < size[1] - (small ? 14 : 90) && (small || x - w / 2 > 610 || y < size[1] - 400) && !signs.some((s) => Math.abs(s.x - x) < (s.w + w) / 2 + gap && Math.abs(s.y - y) < h + gap)) signs.push({ x, y, w, p: t.p, name: t.name }); if (signs.length >= (far ? 16 : 24)) break; }
  const fc = step?.kind === 'ahead', label = step && (radarOn || storm) ? `${fc ? 'Forecast' : storm ? 'Satellite' : 'Radar'} ${(storm || Math.abs(step.valid - now) > 6 * 36e5 ? DAYTIME : TIME).format(step.valid)}` : null;
  const bar = T.mode !== 'live' && list.length > 1 && M.bar !== false ? list : null, places = bar ? radarPlaces(bar) : [], on2 = bar ? Math.max(0, bar.indexOf(step)) : 0, turnAt = bar ? places[newest(bar)] ?? 1 : 1;
  const grab = (e) => { if (!canMove || !bar || (e.type === 'pointermove' && !e.buttons)) return; const r = e.currentTarget.getBoundingClientRect(), x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), i = places.reduce((b, p, n) => (Math.abs(p - x) < Math.abs(places[b] - x) ? n : b), 0); set(['map', 'time'], { ...T, mode: 'still', at: bar[i].valid }); };
  return (
    <div className={`ls-map g-${base}${canMove ? ' can' : ''}${show.phase === 'leave' ? ' leaving' : ''}`}>
      <div ref={el} className="ls-leaf" />
      <canvas ref={spark} className="ls-over" />
      {m && size[0] > 0 && (
        <svg className="ls-over" width={size[0]} height={size[1]} viewBox={`0 0 ${size[0]} ${size[1]}`}>
          {lines && (storm || on.isobars) && lines.map(([v, xy], i) => { const p = []; for (let k = 0; k < xy.length; k += 2) p.push(to([xy[k + 1], xy[k]])); return <path key={i} d={`M${p.map((q) => `${q[0].toFixed(1)} ${q[1].toFixed(1)}`).join('L')}`} fill="none" stroke="#fff" strokeOpacity="0.55" strokeWidth={v % 20 === 0 ? 2.4 : 1.2} />; })}
          {ways.map((w) => <g key={w.id} className="ls-way"><path pathLength="1" className="draws" d={path(w.points)} stroke="#081528" strokeOpacity="0.28" strokeWidth={small ? 4 : 7.5} /><path pathLength="1" className="draws" d={path(w.points)} stroke={w.colour} strokeWidth={small ? 2.4 : 4.5} /></g>)}
          {shots.map((s) => <g key={s.name + s.x.toFixed(0)} className="ls-cm" transform={`translate(${s.x.toFixed(1)} ${s.y.toFixed(1)})`}><rect x={-37} y="-17" width="74" height="34" rx="17" /><text>{s.cm} cm</text></g>)}
          {showStorm && (<g className="ls-track">
            {past.length > 1 && <path d={path([...past, spot])} fill="none" stroke="#fff" strokeOpacity="0.75" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />}
            {next.length > 0 && (<><path d={path([spot, ...next])} fill="none" stroke="#0b2341" strokeOpacity="0.6" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" /><path d={path([spot, ...next])} fill="none" stroke="#f472b6" strokeWidth="6" strokeDasharray="2 14" strokeLinecap="round" /></>)}
            {!small && every.map((p) => { const [x, y] = to([p.lat, p.lon]); if (Math.hypot(x - hp[0], y - hp[1]) < 90) return null; return <g key={p.ms}><circle cx={x} cy={y} r="8" fill="#fff" stroke="#0b2341" strokeWidth="3" /><text x={x} y={y + 34} className="ls-hour">{DAYTIME.format(p.ms)}</text></g>; })}
            <g transform={`translate(${hp[0]} ${hp[1]})`}><circle r="30" className="ls-ping" /><g className="ls-spin"><path d="M0-34A34 34 0 0 1 34 0A30 30 0 0 0 0-19ZM0 34A34 34 0 0 1-34 0A30 30 0 0 0 0 19Z" fill="#fff" stroke="#0b2341" strokeWidth="2" /></g><circle r="19" fill="#e11d48" stroke="#fff" strokeWidth="4" /></g>
            {!small && <g transform={`translate(${hp[0]} ${hp[1] - 60})`}><text className="ls-storm-name">{data.storm.name}</text><text className="ls-storm-hpa" y="-44">{Math.round(spot.hpa)} hPa</text></g>}
          </g>)}
          {rings.map((r) => { const [x, y] = to([r.s[1], r.s[2]]); return <circle key={r.k} cx={x} cy={y} r="5" className="ls-ring" />; })}
          <Shapes all={show.draw?.map} to={to} size={small ? 0.6 : 1} />
        </svg>
      )}
      {label && !small && M.stamp !== false && (<div className={`ls-stamp ls-fix${fc ? ' fc' : ''}`} data-at="tc tl tr bc" data-near="220"><p>{label}{step.kind === 'between' ? <i>Estimated</i> : null}</p>
        {bar && <div className="ls-time" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); grab(e); }} onPointerMove={grab}><span style={{ width: `${turnAt * 100}%` }} /><u style={{ left: `${turnAt * 100}%` }} /><b style={{ left: `${places[on2] * 100}%` }} /></div>}</div>)}
      {lying && !small && <div className="ls-key2 ls-fix" data-at="bl br tl tr"><p>Snow on the ground, {TIME.format(lying.ms)}</p><div>{KEY.map((x) => <span key={x.v}><i style={{ background: `rgb(${x.c.slice(0, 3).join(',')})` }} />{x.v}</span>)}<em>cm</em></div><small>MWUK SHORT, from the run of {TIME.format(Date.parse(snow.run))}</small></div>}
      {signs.map((s) => { const c = stepOf(s.p); return <div key={s.name + s.x.toFixed(0)} className={`ls-odds${small ? ' small' : ''}${c ? '' : ' few'}`} style={{ left: s.x, top: s.y }}><i style={{ background: c ? `rgb(${c.c.slice(0, 3)})` : 'transparent' }} />{s.name}<b>{s.p < 1 ? '<1' : s.p}%</b></div>; })}
      {risk && !small && <div className="ls-key2 ls-fix odds" data-at="bl br tl tr"><p>Chance of snow until {DAYTIME.format(risk.until)}</p><div>{CHANCES.map((x) => <span key={x.v}><i style={{ background: x.c }} />{x.v}</span>)}<em>%</em></div><small>The highest in any three hours. MWUK FROST, {risk.members ? `${risk.members} forecasts, ` : ''}run of {TIME.format(Date.parse(risk.run))}</small></div>}
      {ways.length > 0 && !small && !ranked && <div className="ls-key2 ls-fix ways" data-at="bl br tl tr"><p>Model tracks</p>{ways.map((w) => <span key={w.id}><i style={{ background: w.colour }} />{w.name}</span>)}</div>}
      {storm && data && !here && <div className="ls-nothing">No named storm to follow at the moment</div>}
      <div className="ls-credit">{storm ? 'Satellite © EUMETSAT · ' : radarOn ? 'Radar © Met Office · ' : ''}Map © Esri</div>
    </div>
  );
}
