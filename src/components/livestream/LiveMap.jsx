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
import { stampOf, stormAt } from '@/lib/stormTracker';
import { Shapes } from './Draw';
import { airAt, useClock, useStormData, useTowns, useTracks } from './live';
import { flowing, nearestTo, newest, pairAt, played, timeOf, wanted, warnKey, within } from './air';
import { glide, moving } from './glide';
import { CHANCES, chanceAt, pictureOf, stepOf, useFrost, wordsOf } from './frost';
import { BOX, GRID, KEY, paintSnow, snowAt, snowFrame, snowMix, useSnow } from './snow';
import { Flow, RAIN, SNOW, rainOf, snowOf } from './flow';
import { way } from './ways';
import { beside } from './side';
import { canTint, ground as layer } from './tiles';
import { drawIsobars, pressureAt } from './isobars';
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
  const got = loop.has(url) ? null : await beside('picture', { url, max: 1600 })?.catch(() => null); if (got) { if (loop.has(url)) got.close(); else loop.set(url, got); }
  if (!loop.has(url)) { const i = await image(url), w = Math.min(1600, i.naturalWidth), b = await createImageBitmap(i, { resizeWidth: w, resizeHeight: Math.round((i.naturalHeight * w) / i.naturalWidth), resizeQuality: 'medium' }); if (loop.has(url)) b.close(); else loop.set(url, b); }
  while (loop.size > 40) { const k = loop.keys().next().value; loop.get(k).close(); loop.delete(k); }
  return loop.get(url);
}
let warnedOutlines = new Map();
export const outlineFor = (w) => { const own = areaOf(w); if (own) return Promise.resolve(own); const names = placesNamed(w), key = names.join('|'); if (!warnedOutlines.has(key)) warnedOutlines.set(key, outlinesOf(names).catch(() => { warnedOutlines.delete(key); return null; })); return warnedOutlines.get(key); };

/* how wide some words are at the size of a town's sign */
let ruler = null; const widths = new Map(), wideAs = (t) => { if (!widths.has(t)) { if (widths.size > 4000) widths.clear(); widths.set(t, measured(t)); } return widths.get(t); }, measured = (t) => { if (!ruler) { ruler = document.createElement('canvas').getContext('2d'); ruler.font = `700 21px ${getComputedStyle(document.body).fontFamily}`; } return ruler.measureText(t).width; };

export default function LiveMap({ what, show, set, canMove, onReady }) {
  const el = useRef(null), map = useRef(null), put = useRef({}), [size, setSize] = useState([0, 0]), [, turn] = useState(0);
  const M = show.map || {}, on = M.layers || {}, storm = what === 'storm', view = M.view?.[what] || null, base = storm && !M.stormBase ? 'dark' : M.base || 'dark';
  const dz = size[0] ? Math.log2(Math.min(size[0] / 1920, size[1] / 1080)) : 0, busy = useRef(false), said = useRef(''), ready = useRef(onReady); ready.current = onReady;
  const now = useClock(30e3);

  /* a layer that moves on the graphics card, made when it is first wanted; false where the browser has none */
  const smooth = (k, pane) => { const p = put.current; if (!map.current) return true; p[k] ||= Flow.take(map.current, pane, () => turn((x) => x + 1)); return p[k].works; };

  useEffect(() => {
    const m = L.map(el.current, { zoomControl: false, attributionControl: false, zoomSnap: 0, zoomDelta: 0.5, wheelPxPerZoomLevel: 140, wheelDebounceTime: 16, zoomAnimation: false, fadeAnimation: true, minZoom: 2, maxZoom: 13, keyboard: false, doubleClickZoom: false, inertia: true, dragging: !!canMove, scrollWheelZoom: !!canMove, touchZoom: !!canMove, boxZoom: false }).setView([54.9, -4.2], 5);
    if (import.meta.env.DEV) el.current.__map = m;
    for (const [n, z] of [['sat', 210], ['snow', 306], ['risk', 272], ['radar', 300], ['radar2', 301], ['sat2', 215], ['warn', 320], ['iso', 420], ['roads', 330], ['track', 440], ['names', 460]]) { const p = m.createPane(n); p.style.zIndex = z; p.style.pointerEvents = 'none'; }
    map.current = m;
    let raf = 0; const draw = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; turn((x) => x + 1); }); };
    m.on('move zoom resize viewreset', draw);
    const me = { el: el.current, map: m, what }; MAPS.add(me);
    const ro = new ResizeObserver(() => { const e = el.current; if (!e) return; m.invalidateSize({ animate: false }); setSize([e.offsetWidth, e.offsetHeight]); });
    ro.observe(el.current);
    return () => { MAPS.delete(me); ro.disconnect(); cancelAnimationFrame(raf); put.current.rain?.remove(); put.current.snow?.remove(); m.remove(); map.current = null; put.current = {}; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── the ground and its names ── */
  useEffect(() => {
    const m = map.current, [ground, names] = BASES[base] || BASES.dark, told = () => ready.current?.();
    const a = layer(m, `${ESRI}/${ground}/MapServer/tile/{z}/{y}/{x}`, 'ground', base, { maxNativeZoom: base === 'photo' ? 17 : 14, className: 'ls-tile', keepBuffer: 3, load: told });
    const t = setTimeout(told, 1800);
    const b = on.names !== false && !on.risk ? layer(m, `${ESRI}/${names}/MapServer/tile/{z}/{y}/{x}`, 'names', base, { pane: 'names', maxNativeZoom: base === 'photo' ? 13 : 14, className: 'ls-tile' }) : null;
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
  /* (the panel's small map plays from scan to scan: what is worked out between them is not to be seen at its size) */
  const T = timeOf(M), few = T.mode === 'play' && size[0] < 900, seen = useMemo(() => radar.frames.filter((f) => f.ready && !(few && f.kind === 'between')), [radar.frames, few]);
  const sat = useMemo(() => { if (!storm) return []; const all = (data?.frames || []).filter((f) => f.ms > now - 6 * 36e5), wide = all.filter((f) => f.wide); return wide.length > 2 ? wide : all; }, [storm, data, now]), whole = sat.length > 0 && sat.every((f) => f.wide);
  /* pictures play once they are here, so that what is on the map is always the time it says */
  const [ripe, setRipe] = useState({}), satUrl = (f) => (whole ? `/api/storm-tracker/wide/${stampOf(f.ms)}.webp?w=${f.wide.join('_')}` : `/api/storm-tracker/sat/${stampOf(f.ms)}.webp?w=${f.box[0]}`);
  useEffect(() => { if (!storm || T.mode !== 'play') return undefined; let alive = true; (async () => { const have = {}; for (const f of [...sat].reverse()) { if (!alive) return; await unpacked(satUrl(f)).then(() => { have[f.ms] = true; }).catch(() => {}); } if (alive) setRipe(have); })(); return () => { alive = false; }; }, [storm, T.mode, whole, sat.length, sat.at(-1)?.ms]); // eslint-disable-line react-hooks/exhaustive-deps
  /* the storm's hours ahead have no picture: its isobars and its centre go on over the plain map */
  const ahead = useMemo(() => (storm ? (track || []).filter((p) => p.lines && p.ms > (sat.at(-1)?.ms ?? now)).map((p) => ({ kind: 'ahead', valid: p.ms })) : []), [storm, track, sat]); // eslint-disable-line react-hooks/exhaustive-deps
  /* the snow on the ground is known further ahead than the radar's own forecast: its hours go on over the plain map */
  const snowOn = !storm && !!on.snow, snow = useSnow(snowOn), snowAhead = useMemo(() => { const last = Math.max(now, ...seen.map((f) => f.valid)); return snowOn && seen.length ? snow.frames.filter((f) => f.ms > last).map((f) => ({ kind: 'ahead', valid: f.ms })) : []; }, [snowOn, snow, seen]); // eslint-disable-line react-hooks/exhaustive-deps
  const whenAll = Object.keys(ripe).length > 0;             // the loop begins once all of it is here; until then the newest picture stands
  const reel = useMemo(() => (storm ? [...sat.filter((f) => T.mode !== 'play' || ripe[f.ms] || (!whenAll && f === sat.at(-1))).map((f) => ({ ...f, kind: 'radar', valid: f.ms })), ...(T.mode === 'play' && (!whenAll || (T.to || 0) <= 0) ? [] : ahead)] : [...seen, ...snowAhead]), [storm, sat, ahead, seen, snowAhead, ripe, whenAll, T.mode, T.to]), farAhead = T.to >= 540 ? (storm ? 36 * 60 : on.snow ? 17 * 60 : T.to) : T.to;
  const list = useMemo(() => (T.mode === 'live' || !reel.length ? reel : played(reel, { ...T, to: farAhead }, nowMs())), [reel, T.mode, T.from, farAhead]); // eslint-disable-line react-hooks/exhaustive-deps
  const [flow, setFlow] = useState(null), plays = T.mode === 'play' && list.length > 1;
  /* the time runs on with every frame of the screen (on the panel's small map ten times a second) */
  useEffect(() => { if (!plays) { setFlow(null); return undefined; } let r, last = 0; const slow = size[0] < 900 ? 100 : 0, go = (t) => { r = requestAnimationFrame(go); if (t - last < slow) return; last = t; const f = flowing(list, T, nowMs()); setFlow((w) => (w && w.ms === f.ms && w.fade === f.fade ? w : f)); }; setFlow(flowing(list, T, nowMs())); r = requestAnimationFrame(go); return () => cancelAnimationFrame(r); }, [plays, T.speed, T.since, list, size[0] < 900]); // eslint-disable-line react-hooks/exhaustive-deps
  const moves = plays && flow, [at, part] = moves ? pairAt(list, flow.ms) : [0, 0], fade = moves ? flow.fade : 1;
  const step = !reel.length ? null : moves ? list[at] : T.mode === 'still' && T.at ? reel[nearestTo(reel, T.at)] : reel[newest(reel)];
  const frame = storm && (step?.kind === 'ahead' || (moves && part > 0.15 && list[at + 1].kind === 'ahead')) ? null : step, when = moves ? flow.ms : T.mode === 'live' || !step ? now : step.valid, said5 = Math.round(when / 3e5) * 3e5;
  useEffect(() => { if (size[0] < 900) return undefined; airAt(T.mode === 'live' ? null : said5); return () => airAt(null); }, [T.mode, said5, size[0]]);
  const solid = snowOn ? 0.34 : 0.86;                       // under the snow on the ground the rain stands back
  useEffect(() => {
    const m = map.current, p = put.current;
    /* the graphics card draws it, whether it plays or stands; the pictures below are for a browser without */
    if (!radarOn || smooth('rain', 'radar2')) { p.radar?.setOpacity(0); p.sharp?.setFrame(null); return; }
    if (!frame?.crop) { if (frame?.kind === 'ahead') { p.radar?.setOpacity(0); p.sharp?.setFrame(null); } return; }
    const box = p.box || (p.box = radarBox(UK_RADAR_VIEW.lat, UK_RADAR_VIEW.lon, UK_RADAR_VIEW.halfKm));
    if (!p.cv) { p.cv = document.createElement('canvas'); p.cv.width = 1300; p.cv.height = mercHeight(box, 1300); p.radar = new CanvasOverlay(p.cv, [[box.latMin, box.lonMin], [box.latMax, box.lonMax]], { pane: 'radar', opacity: 0.86, interactive: false }).addTo(m); p.g = p.cv.getContext('2d'); p.px = p.g.createImageData(p.cv.width, p.cv.height); }
    p.radar.setOpacity(solid);
    drawRadarFrame(p.px, frame.crop, box, frame.tcrop, UK_EDGE); p.g.putImageData(p.px, 0, 0);
    /* close up: drawn at the screen's own pixels over the stretched one, as on the Radar page (31 Dec 2026, the user: "very poor quality when zoomed in") */
    p.sharp ||= new SharpRadar({ pane: 'radar2', clip: m.getPane('radar'), opacity: 0.86, padding: 0.04, maxPixels: 4e6, quickPixels: 2.4e6 }).addTo(m);
    p.sharp.setOpacity(solid); p.sharp.setFrame(frame.crop, frame.tcrop);
  }, [radarOn, solid, put.current.rain?.works === false ? frame : 'card']); // eslint-disable-line react-hooks/exhaustive-deps
  /* playing: the rain goes along its way from one picture to the next (motion.js); a quarter of an hour of the radar has one way, whatever is worked out in it */
  const quarter = (t) => Math.floor(t / 9e5) * 9e5, wayOf = (A, B) => {
    if (!A || !B) return null; let a = A, b = B; if (B.kind !== 'ahead') { const x = list.findLast((f) => f.valid <= quarter(A.valid)) || list[0], y = list.find((f) => f.kind !== 'ahead' && f.valid >= quarter(A.valid) + 9e5), w = y ? x : list.findLast((f) => f.valid <= x.valid - 9e5); if (w && (y || x).valid > w.valid) { a = w; b = y || x; } }
    const of = a.crop && b.crop ? way(a.crop, b.crop, (b.valid - a.valid) / 36e5) : null; return of && { of, share: (B.valid - A.valid) / (b.valid - a.valid) };
  };
  useEffect(() => { if (plays && radarOn) for (let i = at; i < at + list.length - 1; i += 1) { const k = i % list.length; wayOf(list[k], list[k + 1]); } }, [plays, radarOn, list]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const p = put.current; if (!radarOn || !p.rain?.works) { p.rain?.hide(); return; }
    const a = moves ? list[at] : frame, b = moves && part > 0 ? list[at + 1] : null; if (!a?.crop) { if (moves || !a || a.kind === 'ahead') p.rain.hide(); return; }
    p.rain.show({ look: RAIN, a: rainOf(a), b: b?.crop ? rainOf(b) : null, u: part, way: b ? wayOf(a, b) : null, alpha: solid * fade * (b && !b.crop ? 1 - part : 1) });
  }); // eslint-disable-line react-hooks/exhaustive-deps

  /* the pictures of a loop are put on the card one by one before it comes to them */
  useEffect(() => {
    if (!plays || !radarOn) return undefined; let i = at, n = 0;
    const t = setInterval(() => { const f = put.current.rain; if (!f?.works || n > list.length) { clearInterval(t); return; } while (n <= list.length) { const x = list[i % list.length]; if (x.crop && f.ready(rainOf(x))) return; i += 1; n += 1; } }, 70);
    return () => clearInterval(t);
  }, [plays, radarOn, list]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── the satellite, the isobars and the track of the storm ── */
  useEffect(() => {
    const m = map.current, p = put.current;
    if (storm && !frame) p.sat?.hide();
    if (!storm || !frame?.box) return undefined;
    let alive = true;
    p.sat ||= pictureTurn(m, { pane: 'sat', className: 'ls-sat' });
    const url = satUrl(frame);
    const b = whole ? frame.wide : frame.box, on2 = (pic) => { if (alive && map.current) p.sat.show(`${url}${pic.close ? 'p' : ''}`, pic, [[b[1], b[0]], [b[3], b[2]]]); };
    if (T.mode === 'play' && loop.has(url)) on2(loop.get(url)); else (T.mode === 'play' ? unpacked(url) : image(url)).then(on2).catch(() => {});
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
  /* the isobars, drawn for the very moment that is on, between the two hours round it */
  const isoOn = !!((storm || on.isobars) && track), hours = useMemo(() => (track || []).filter((p) => p.lines), [track]), isoCv = useRef(null);
  useEffect(() => { if (!isoOn || !plays) return; const a = list[0].valid - 36e5, b = list.at(-1).valid + 36e5; hours.forEach((p) => { if (p.ms >= a && p.ms <= b) pressureAt(p); }); }, [isoOn, plays, hours, list]);
  const [, came] = useState(0), hA = isoOn ? hours.findLast((p) => p.ms <= when) : null, hB = isoOn ? hours.find((p) => p.ms > when) : null, near2 = [hA, hB].filter((p) => p && Math.abs(p.ms - when) < 36e5 + 1);
  useEffect(() => { let alive = true; for (const p of near2) { const e = pressureAt(p); if (!e.v) e.on.then(() => alive && came((x) => x + 1)); } return () => { alive = false; }; }, [near2.map((p) => `${p.ms}${p.lines}`).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  /* what stands on the map is worked out again when the map has moved or it has changed, not for every picture of the screen */
  const c0 = map.current?.getCenter(), sight = c0 ? `${c0.lat}|${c0.lng}|${map.current.getZoom()}|${size}` : '', isoWas = useRef('');
  useEffect(() => {
    const c = isoCv.current, mm = map.current; if (!c || !mm) return; c.style.opacity = fade;
    const key = `${sight}|${near2.map((p) => `${p.ms}${pressureAt(p).v ? 'y' : 'n'}`)}|${near2.length > 1 ? Math.round(when / 9e4) : ''}`; if (key === isoWas.current) return; isoWas.current = key;      // (a minute and a half: less than a point of the screen)
    if (c.width !== size[0] || c.height !== size[1]) { c.width = size[0]; c.height = size[1]; }
    const g = c.getContext('2d'); g.clearRect(0, 0, c.width, c.height); if (!near2.length || !size[0]) return;
    const [p, q] = near2, A = pressureAt(p).v, B = q && pressureAt(q).v; if (!A && !B) return; g.globalAlpha = 1;
    drawIsobars(g, mm, A || B, A && B ? B : null, A && B ? (when - p.ms) / (q.ms - p.ms) : 0, { alpha: 0.55, thick: size[0] < 900 ? 0.7 : 1 });
  });

  /* ── the warnings ── */
  const { mergedActive, mergedUpcoming } = useWarnings({ poll: 45e3 }), minute = Math.floor(now / 6e4), warns = useMemo(() => wanted([...mergedActive, ...mergedUpcoming], show.warn, now), [mergedActive, mergedUpcoming, show.warn, minute]); // eslint-disable-line react-hooks/exhaustive-deps
  const warnKeys = warns.map(warnKey).join('|'), press = canMove && !show.tool?.k, hadWarn = useRef(false), wantsWarn = useRef(false); wantsWarn.current = !!on.warnings;
  useEffect(() => {
    if (!on.warnings) return undefined;
    const m = map.current, g = L.layerGroup().addTo(m), pane = m.getPane('warn'); let alive = true;
    pane.classList.toggle('fresh', !hadWarn.current); hadWarn.current = true;
    /* one drawing for all of them, kept: one was left behind on the map by every warning that was read out, and each was moved along with it from then on */
    const render = put.current.warnings ||= L.svg({ pane: 'warn', padding: 0.5 });
    [...warns].sort((a, b) => rankOf(a) - rankOf(b)).forEach((w) => outlineFor(w).then((shapes) => { if (!alive || !shapes) return; const c = SEV[rankOf(w)] || SEV[1]; const key = warnKey(w), read = show.read === key; shapes.forEach((s) => { if (read) L.geoJSON(s, { pane: 'warn', renderer: render, interactive: false, style: { color: '#fff', weight: 9, opacity: 1, fill: false } }).addTo(g); const a = L.geoJSON(s, { pane: 'warn', renderer: render, interactive: !!press, style: { color: c, weight: read ? 5 : 3, opacity: 0.95, fillColor: c, fillOpacity: read ? 0.3 : 0.16 } }).addTo(g); if (press) a.on('click', () => set(['read'], read ? null : key)); }); }));
    return () => { alive = false; if (!map.current) return; if (wantsWarn.current) { g.remove(); return; } hadWarn.current = false; pane.classList.add('going'); setTimeout(() => { if (map.current) g.remove(); pane.classList.remove('going'); }, 480); };
  }, [on.warnings, warnKeys, show.read, press]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── the snow on the ground ── */
  const mixed = snowOn ? snowMix(snow, when) : null, lying = useMemo(() => (snowOn ? snowMix(snow, said5) : null), [snowOn, snow, said5]), towns = useTowns(snowOn), bySquare = snowOn && !smooth('snow', 'snow') ? snowFrame(snow, when) : null;
  useEffect(() => {
    const p = put.current; if (!bySquare) { p.snowOld?.setOpacity(0); return; }
    if (!p.snowOld) { p.snowCv = document.createElement('canvas'); paintSnow(p.snowCv, bySquare); p.snowOld = new CanvasOverlay(p.snowCv, BOX, { pane: 'snow', opacity: 0.92, interactive: false }).addTo(map.current); } else paintSnow(p.snowCv, bySquare);
    p.snowOld.setOpacity(0.92);
  }, [bySquare]);
  useEffect(() => { const p = put.current; if (!mixed || !p.snow?.works) { p.snow?.hide(); return; } p.snow.show({ look: SNOW, a: snowOf(mixed.a, GRID), b: mixed.b && snowOf(mixed.b, GRID), u: mixed.u, way: null, alpha: 0.92 * fade }); });
  const deep = useMemo(() => (lying ? towns.map((t) => ({ ...t, cm: Math.round(snowAt(lying, t.lat, t.lon) ?? 0) })).filter((t) => t.cm >= 1) : []), [lying, towns]);

  /* ── the chance of snow, with the towns' own numbers in place of the map's names ── */
  const riskOn = !storm && !!on.risk, risk = useFrost(riskOn), cities = useTowns(riskOn);
  useEffect(() => {
    const p = put.current; if (!risk) { p.risk?.setOpacity(0); return; }
    let alive = true;
    pictureOf(risk).then((pic) => {
      if (!alive || !map.current) return; p.riskCv ||= document.createElement('canvas');
      if (p.riskOf !== risk) { if (p.riskCv.width !== pic.width) { p.riskCv.width = pic.width; p.riskCv.height = pic.height; } const g = p.riskCv.getContext('2d'); g.clearRect(0, 0, pic.width, pic.height); g.drawImage(pic, 0, 0); p.riskOf = risk; }
      if (!p.risk) p.risk = new CanvasOverlay(p.riskCv, BOX, { pane: 'risk', opacity: 0.92, interactive: false }).addTo(map.current);
      p.risk.setOpacity(0.92);
    });
    return () => { alive = false; };
  }, [risk]);
  const odds = useMemo(() => (risk ? cities.filter(ofUk).map((t) => ({ ...t, p: chanceAt(risk, t.lat, t.lon)?.p })).filter((t) => t.p != null).sort((a, b) => b.n - a.n) : []), [risk, cities]);

  /* ── main roads ── */
  useEffect(() => {
    if (!on.roads) return undefined;
    const m = map.current, g = L.layerGroup().addTo(m), r = put.current.roads ||= L.canvas({ pane: 'roads', padding: 0.3 }); let alive = true;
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
  const m = map.current, dot = size[0] < 900 ? 0.62 : 1, dotsWas = useRef([]);
  useEffect(() => {
    const c = spark.current; if (!c || !m) return;
    const key = `${sight}|${Math.floor((T.mode === 'live' ? nowMs() : when) / 12e4)}`; if (key === dotsWas.current[0] && bolts.current === dotsWas.current[1]) return; dotsWas.current = [key, bolts.current];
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
  const shots = useMemo(() => { const shots = []; if (deep.length && m) for (const t of [...deep].sort((a, b) => (b.n || 0) - (a.n || 0))) { const [x, y] = to([t.lat, t.lon]); if (x > 40 && y > 40 && x < size[0] - 40 && y < size[1] - 40 && !shots.some((s) => Math.abs(s.x - x) < 104 && Math.abs(s.y - y) < 46)) shots.push({ x, y, cm: t.cm, name: t.name }); if (shots.length > 44) break; } return shots; }, [deep, sight]); // eslint-disable-line react-hooks/exhaustive-deps
  /* the largest towns first, none over another, and no more than leave the map to be seen */
  const far = want[2] < 7, signs = useMemo(() => { const signs = []; if (odds.length && m) for (const t of odds) { const [x, y] = to([t.lat, t.lon]), h = small ? 20 : 38, w = wideAs(`${t.name} ${t.p}%`) * (small ? 0.55 : 1) + (small ? 26 : 62), gap = small ? 6 : far ? 30 : 22; if (x > w / 2 + 12 && y > 30 && x < size[0] - w / 2 - 12 && y < size[1] - (small ? 14 : 90) && (small || x - w / 2 > 880 || y < size[1] - 400) && !signs.some((s) => Math.abs(s.x - x) < (s.w + w) / 2 + gap && Math.abs(s.y - y) < h + gap)) signs.push({ x, y, w, p: t.p, name: t.name }); if (signs.length >= (far ? 16 : 24)) break; } return signs; }, [odds, sight, far]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = moves ? said5 : step?.valid, fc = step?.kind === 'ahead' || (moves && part > 0 && list[at + 1].kind === 'ahead'), label = step && (radarOn || storm) ? `${fc ? 'Forecast' : storm ? 'Satellite' : 'Radar'} ${(storm || Math.abs(shown - now) > 6 * 36e5 ? DAYTIME : TIME).format(shown)}` : null;
  const bar = T.mode !== 'live' && list.length > 1 && M.bar !== false ? list : null, places = bar ? radarPlaces(bar) : [], on2 = bar ? (moves ? places[at] + ((places[at + 1] ?? places[at]) - places[at]) * part : places[Math.max(0, bar.indexOf(step))]) : 0, turnAt = bar ? places[newest(bar)] ?? 1 : 1;
  const grab = (e) => { if (!canMove || !bar || (e.type === 'pointermove' && !e.buttons)) return; const r = e.currentTarget.getBoundingClientRect(), x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), i = places.reduce((b, p, n) => (Math.abs(p - x) < Math.abs(places[b] - x) ? n : b), 0); set(['map', 'time'], { ...T, mode: 'still', at: bar[i].valid }); };
  return (
    <div className={`ls-map g-${base}${canTint ? '' : ' tints'}${canMove ? ' can' : ''}${show.phase === 'leave' ? ' leaving' : ''}`}>
      <div ref={el} className="ls-leaf" />
      <canvas ref={isoCv} className="ls-over" />
      <canvas ref={spark} className="ls-over" />
      {m && size[0] > 0 && (
        <svg className="ls-over" width={size[0]} height={size[1]} viewBox={`0 0 ${size[0]} ${size[1]}`}>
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
      {label && !small && M.stamp !== false && (<div className={`ls-stamp ls-fix${fc ? ' fc' : ''}`} data-at="tc tl tr bc" data-near="220"><p>{label}{!moves && step.kind === 'between' ? <i>Estimated</i> : null}</p>
        {bar && <div className="ls-time" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); grab(e); }} onPointerMove={grab}><span style={{ width: `${turnAt * 100}%` }} /><u style={{ left: `${turnAt * 100}%` }} /><b style={{ left: `${on2 * 100}%` }} /></div>}</div>)}
      {lying && !small && <div className="ls-key2 ls-fix" data-at="bl br tl tr"><p>Snow on the ground, {(lying.ms - now > 6 * 36e5 ? DAYTIME : TIME).format(Math.round(lying.ms / 3e5) * 3e5)}</p><div>{KEY.map((x) => <span key={x.v}><i style={{ background: `rgb(${x.c.slice(0, 3).join(',')})` }} />{x.v}</span>)}<em>cm</em></div><small>{snow.name}, from the run of {TIME.format(Date.parse(snow.run))}</small></div>}
      {signs.map((s) => { const c = stepOf(s.p); return <div key={s.name + s.x.toFixed(0)} className={`ls-odds${small ? ' small' : ''}${c ? '' : ' few'}`} style={{ left: s.x, top: s.y }}><i style={{ background: c ? `rgb(${c.c.slice(0, 3)})` : 'transparent' }} />{s.name}<b>{s.p < 1 ? '<1' : s.p}%</b></div>; })}
      {risk && !small && <div className="ls-key2 ls-fix odds" data-at="bl br tl tr"><p>{risk.watch ? `${wordsOf(risk).title} or more, ${risk.days}` : `Chance of snow until ${DAYTIME.format(risk.until)}`}</p><div>{CHANCES.map((x) => <span key={x.v}><i style={{ background: x.c }} />{x.v}</span>)}<em>%</em></div><small>{risk.watch ? `Snow Watch, from ${risk.members} forecasts, updated at ${TIME.format(risk.updated)}` : `The highest in any three hours. MWUK FROST, ${risk.members ? `${risk.members} forecasts, ` : ''}run of ${TIME.format(Date.parse(risk.run))}`}</small></div>}
      {ways.length > 0 && !small && !ranked && <div className="ls-key2 ls-fix ways" data-at="bl br tl tr"><p>Model tracks</p>{ways.map((w) => <span key={w.id}><i style={{ background: w.colour }} />{w.name}</span>)}</div>}
      {storm && data && !here && <div className="ls-nothing">No named storm to follow at the moment</div>}
      <div className="ls-credit">{storm ? 'Satellite © EUMETSAT · ' : radarOn ? `Radar © Met Office${moves ? ', the motion between its images worked out' : ''} · ` : ''}Map © Esri</div>
    </div>
  );
}
