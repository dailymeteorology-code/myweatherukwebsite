/* Met Office rain radar: the 1 km composite from the AWS bucket for the past three hours (the
   same radar and the same colours as the Model Data page), then MWUK SHORT's rain for the
   next hours (the UKV's until 23 Dec 2026), played as one loop, with the Met Office's LEELA lightning on top if wanted.
   Each frame is coloured by what is falling, rain, snow, sleet or ice, each kind with its own
   colours from light to heavy (the radar's type from the current-conditions analysis, the
   forecast's from the model itself), and a key row for each.

     scope="point"  round a searched place (the Location page): a 400 km square at 1 km
     scope="uk"     the UK and Ireland (the home page): the radar coarsened to 2 km, keeping each
                    block's heaviest value so a small heavy shower still shows

   The server cuts each frame (server/locationWeather.js). Here each one is drawn once, pixel by
   pixel through the grid's ellipsoidal projection, into its own image over the map; playback only
   changes which image shows, so it never flickers. The map and its controls are one unit, dark, or
   light with `light` (the home page follows its own theme); the rain colours are the same in both.

   3 Dec 2026 (the user: "make the radar much better"): everything floats on the map. The time stands alone
   (no "Radar" beside it; a forecast frame still says so, since it is not what the radar saw). The timeline is
   a glass bar along the foot of the map; the key is a small panel that can be put away; lightning is a round
   button with a bolt on it; and a button opens the map over the whole screen, where it can be dragged and
   zoomed freely. Full screen moves the radar's own element to the end of the page and back (the cards it
   lives in blur what is behind them, and such a card holds a fixed layer inside itself).

   4 Dec 2026 (the user: "the exit full screen button doesnt work"): the element went to the end of the
   document, outside the app's own root, where none of its buttons could be pressed (React hears presses at
   the root). It now goes to the end of the root; the phone's or the browser's Back leaves full screen too;
   and the key is a third of the size.

   9 Dec 2026 (the user: "make the radar and everything much much higher quality when zooming in as it is quite
   poor", and "choose between seeing just rain rates or precipitation types on the radar"): each frame's picture
   was 840 px for 390 km and was stretched as the map was zoomed. The part of the map on show is now drawn again
   at the screen's own pixels whenever the map comes to rest (lib/radarSharp), over the stretched picture, and
   the map goes two levels further in. A two-way switch on the map, "Rain, sleet & snow" or "Rain rate", says
   what the colours show (each kind in its own colours, or one scale for everything); it is kept with the
   visitor's other choices and the key strip follows it. */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import '@/lib/leafletFixes';
import 'leaflet/dist/leaflet.css';
import { Pause, Play, Zap, Maximize2, Minimize2, List, Palette, Check } from 'lucide-react';
import {
  laeaInverse, mercHeight, paintRadarCrop, parseRadarCrop, radarBox, radarCropMapping, radarStamp, UK_EDGE, UK_RADAR_VIEW,
} from '@/lib/ukRadar';
import { familyColour, KIND_ORDER, RADAR_FAMILIES } from '@/lib/modelViewer';
import { hhmm } from '@/lib/ukvLocation';
import { useSectionActive } from '@/components/app/sectionActive';
import { useBackCloses } from '@/lib/appBack';
import { usePreferences } from '@/lib/preferences';
import { SharpRadar } from '@/lib/radarSharp';
import './location.css';

const VIEWS = {
  point: { halfKm: 195, outW: 840, zoom: 8, minZoom: 6, maxZoom: 12 },
  uk: { halfKm: UK_RADAR_VIEW.halfKm, outW: 820, minZoom: 5, maxZoom: 10, centre: [UK_RADAR_VIEW.lat, UK_RADAR_VIEW.lon], fit: [[49.8, -10.8], [59.3, 2.3]] },
};

/* a strike's colour by age: white when new, through yellow and orange, to red after three hours */
const AGE = [[0, '#ffffff'], [20, '#fde047'], [60, '#fb923c'], [120, '#ef4444'], [180, '#991b1b']];
const ageColour = (mins) => (AGE.findLast(([m]) => mins >= m) || AGE[0])[1];

/* Esri's plain canvas maps, dark or light to match the page; the place names sit above the rain */
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas';
const BASEMAP = {
  dark: [`${ESRI}/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, `${ESRI}/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`],
  light: [`${ESRI}/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}`, `${ESRI}/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}`],
};

/* the key: each kind's colours at these rates (mm/h), light to heavy, as one small bar */
const rgb = (c) => (c ? `rgb(${c[0]},${c[1]},${c[2]})` : 'transparent');
const STRENGTHS = [0.1, 0.4, 1, 2, 4, 8, 16, 32];
const bar = (colours) => `linear-gradient(90deg, ${colours.join(', ')})`;

const pinIcon = L.divIcon({ className: 'lw-pin', html: '<span class="lw-pin-dot"></span><span class="lw-pin-ring"></span>', iconSize: [22, 22], iconAnchor: [11, 11] });

/* fill (the app's Radar tab, 17 Nov 2026): the map takes all the height it is given, and a finger can move it (nothing
   under it to scroll) */
export default function LocationRadar({ lat, lon, scope = 'point', light = false, fill = false }) {
  const V = VIEWS[scope] || VIEWS.point;
  const uk = scope === 'uk';
  const cLat = uk ? V.centre[0] : lat, cLon = uk ? V.centre[1] : lon;
  const el = useRef(null), map = useRef(null), pin = useRef(null), layers = useRef([]), boltLayer = useRef(null);
  const root = useRef(null), sharp = useRef(null);
  /* what the colours show: each kind of precipitation in its own, or the rate alone (kept with the visitor's choices) */
  const { prefs, setPref } = usePreferences();
  const rateOnly = prefs.radar === 'rate';
  const [full, setFull] = useState(false);
  /* the key: open on a wide screen, put away on a narrow one, and as it was last left */
  const [keyOpen, setKeyOpen] = useState(() => {
    try { const v = localStorage.getItem('mwuk-radar-key'); if (v != null) return v === '1'; } catch { /* no storage */ }
    return typeof window !== 'undefined' && window.innerWidth >= 700;
  });
  /* what the colours show, in a small menu behind one button (10 Dec 2026, the user: the two buttons side by side
     "take up too much space") */
  const [modeOpen, setModeOpen] = useState(false);
  const modeRef = useRef(null);
  useEffect(() => {
    if (!modeOpen) return undefined;
    const away = (e) => { if (!modeRef.current?.contains(e.target)) setModeOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setModeOpen(false); } };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc, true); };
  }, [modeOpen]);
  const toggleKey = () => setKeyOpen((k) => { try { localStorage.setItem('mwuk-radar-key', k ? '0' : '1'); } catch { /* no storage */ } return !k; });
  const [frames, setFrames] = useState([]);
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [state, setState] = useState('loading');
  const [bolts, setBolts] = useState(false);
  const [strikes, setStrikes] = useState(null);
  const [round, setRound] = useState(0);
  const made = useRef([]);

  const box = useMemo(() => radarBox(cLat, cLon, V.halfKm), [cLat, cLon, V.halfKm]);

  /* the map, made once */
  useEffect(() => {
    const touch = L.Browser.mobile;
    const m = L.map(el.current, {
      zoomControl: false, attributionControl: true, minZoom: V.minZoom, maxZoom: V.maxZoom, zoomSnap: 0.5,
      dragging: fill || !touch, scrollWheelZoom: fill, doubleClickZoom: true, touchZoom: true,
    });
    L.control.zoom({ position: 'bottomright' }).addTo(m);
    m.createPane('labels');
    m.getPane('labels').style.zIndex = 650;
    m.getPane('labels').style.pointerEvents = 'none';
    /* the rain: each frame's stretched picture, and over them the sharp one of the part on show (which cuts its
       own hole in the pictures' pane); lightning and the pin stay above both */
    m.createPane('radar'); m.getPane('radar').style.zIndex = 350; m.getPane('radar').style.pointerEvents = 'none';
    m.createPane('radarSharp'); m.getPane('radarSharp').style.zIndex = 360; m.getPane('radarSharp').style.pointerEvents = 'none';
    sharp.current = new SharpRadar({ pane: 'radarSharp', clip: m.getPane('radar'), opacity: 0.88 }).addTo(m);
    if (import.meta.env.DEV) el.current.__map = m;
    if (scope === 'uk') m.fitBounds(V.fit, { animate: false });
    map.current = m;
    /* the box can change size after the map is made (the page still laying out, a phone turned):
       re-measure, and keep the UK framed until someone moves the map themselves */
    let moved = false;
    const mine = () => { moved = true; };
    ['mousedown', 'touchstart', 'wheel'].forEach((ev) => el.current.addEventListener(ev, mine, { passive: true }));
    const ro = new ResizeObserver(() => {
      m.invalidateSize({ animate: false });
      if (scope === 'uk' && !moved) m.fitBounds(V.fit, { animate: false });
    });
    ro.observe(el.current);
    return () => { ro.disconnect(); m.remove(); map.current = null; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* full screen: the radar's element goes to the end of the page (and back to its place after), the map can
     be dragged and zoomed with the wheel, and Escape leaves */
  useLayoutEffect(() => {
    const node = root.current, m = map.current;
    if (!full || !node || !node.parentNode) return undefined;
    const place = document.createComment('radar');
    node.parentNode.insertBefore(place, node);
    (document.getElementById('root') || document.body).appendChild(node);
    document.documentElement.classList.add('lw-radar-full');
    const touch = L.Browser.mobile;
    if (m) { m.dragging.enable(); m.scrollWheelZoom.enable(); m.setMinZoom(Math.max(4, V.minZoom - 1)); m.setMaxZoom(V.maxZoom + 1); m.invalidateSize({ animate: false }); }
    const onKey = (e) => { if (e.key === 'Escape') setFull(false); };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.documentElement.classList.remove('lw-radar-full');
      if (place.parentNode) { place.parentNode.insertBefore(node, place); place.remove(); }
      if (map.current) {
        const mm = map.current;
        if (!(fill || !touch)) mm.dragging.disable();
        if (!fill) mm.scrollWheelZoom.disable();
        mm.setMinZoom(V.minZoom); mm.setMaxZoom(V.maxZoom);
        mm.invalidateSize({ animate: false });
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [full]);

  useBackCloses(full, () => setFull(false));

  /* the base map, dark or light, and swapped whole when the page's theme changes. Not setUrl():
     its redraw asks for tiles at the map's fractional zoom ("tile/5.5/…"), which the tile server
     reads as zoom 5, so the UK's place on the map filled with tiles of India. */
  useEffect(() => {
    const m = map.current;
    if (!m) return undefined;
    const [baseUrl, labelUrl] = BASEMAP[light ? 'light' : 'dark'];
    const made = [
      L.tileLayer(baseUrl, { detectRetina: true, maxNativeZoom: 15, attribution: '© Esri · weather data © Met Office and Deutscher Wetterdienst' }).addTo(m),
      L.tileLayer(labelUrl, { pane: 'labels' }).addTo(m),
    ];
    return () => made.forEach((t) => t.remove());
  }, [light]);

  useEffect(() => {
    const m = map.current;
    if (!m || uk || !Number.isFinite(lat)) return;
    m.setView([lat, lon], V.zoom, { animate: false });
    if (pin.current) pin.current.setLatLng([lat, lon]);
    else pin.current = L.marker([lat, lon], { icon: pinIcon, interactive: false, keyboard: false }).addTo(m);
  }, [lat, lon, uk, V.zoom]);

  /* the frames: fetched four at a time, each drawn once into its own image layer. The newest radar
     scan is drawn first and shown on its own straight away, while the rest of the loop is drawn;
     on a refresh the old set stays up until the new one is ready, so the map never blanks. */
  useEffect(() => {
    const ac = new AbortController();
    const urls = [];
    let alive = true, first = null;
    if (!layers.current.length) setState('loading');
    (async () => {
      try {
        const index = await fetch('/api/location/radar', { signal: ac.signal }).then((r) => r.json());
        const at = uk ? 'scope=uk' : `lat=${cLat.toFixed(3)}&lon=${cLon.toFixed(3)}`;
        const typed = new Set(index.pastTyped || []);
        const list = [
          ...index.past.map((t) => ({
            kind: 'radar', valid: t, url: `/api/location/radar/frame?src=radar&t=${radarStamp(t)}&${at}`,
            typeUrl: typed.has(t) ? `/api/location/radar/frame?src=radar&t=${radarStamp(t)}&kind=type&${at}` : null,
          })),
          ...index.future.map((f) => ({
            kind: 'ahead', valid: f.valid, url: `/api/location/radar/frame?src=${f.src || 'ukv'}&run=${f.run}&h=${f.h}&${at}${f.r ? `&r=${f.r}` : ''}`,      // (r: radarFeed.js)
            typeUrl: f.typed ? `/api/location/radar/frame?src=${f.src || 'ukv'}&run=${f.run}&h=${f.h}&kind=type&${at}${f.r ? `&r=${f.r}` : ''}` : null,
          })),
        ];
        if (!list.length) { if (!layers.current.length) setState('none'); return; }
        const W = V.outW;
        const H = mercHeight(box, W);
        const maps = {};
        const out = new Array(list.length).fill(null);
        const newest = Math.max(0, index.past.length - 1);
        const order = [newest, ...list.keys()].filter((k, i) => i === 0 || k !== newest);
        let next = 0;
        const worker = async () => {
          while (next < order.length && alive) {
            const k = order[next++];
            try {
              const get = (u) => fetch(u, { signal: ac.signal }).then((r) => (r.ok ? r.arrayBuffer() : null));
              const [buf, tbuf] = await Promise.all([get(list[k].url), list[k].typeUrl ? get(list[k].typeUrl).catch(() => null) : null]);
              if (!buf || !alive) continue;
              const mapFor = (c) => {
                const key = `${c.head.x0}|${c.head.y0}|${c.head.dx}|${c.head.nx}|${c.head.ny}`;
                maps[key] = maps[key] || radarCropMapping(c.head, box, W, H);
                return maps[key];
              };
              const crop = parseRadarCrop(buf);
              const tcrop = tbuf ? parseRadarCrop(tbuf) : null;
              const url = await paintRadarCrop(crop, mapFor(crop), W, H, tcrop && !rateOnly ? { crop: tcrop, map: mapFor(tcrop) } : null, uk ? UK_EDGE : 0);
              urls.push(url);
              out[k] = { ...list[k], img: url, crop, tcrop };
              if (k === newest && alive && map.current && !layers.current.length) {
                first = L.imageOverlay(url, [[box.latMin, box.lonMin], [box.latMax, box.lonMax]], { pane: 'radar', opacity: 0.88, interactive: false }).addTo(map.current);
                setFrames([out[k]]); setIdx(0); setState('ready');
              }
            } catch { /* a missing frame is skipped */ }
          }
        };
        await Promise.all([worker(), worker(), worker(), worker()]);
        if (!alive || !map.current) return;
        if (first) { first.remove(); first = null; }
        const ok = out.filter(Boolean);
        if (!ok.length) { if (!layers.current.length) setState('none'); return; }
        const bounds = [[box.latMin, box.lonMin], [box.latMax, box.lonMax]];
        const lastPast = ok.map((f) => f.kind).lastIndexOf('radar');
        layers.current.forEach((l) => l.remove());
        made.current.forEach((u) => URL.revokeObjectURL(u));
        layers.current = ok.map((f, i) => L.imageOverlay(f.img, bounds, { pane: 'radar', opacity: i === Math.max(0, lastPast) ? 0.88 : 0, interactive: false }).addTo(map.current));
        made.current = urls.splice(0);
        setFrames(ok);
        setIdx(Math.max(0, lastPast));
        setState('ready');
      } catch (e) {
        if (alive && e?.name !== 'AbortError' && !layers.current.length) setState('none');
      }
    })();
    return () => {
      alive = false;
      ac.abort();
      if (first) first.remove();
      urls.forEach((u) => URL.revokeObjectURL(u));   // drawn for a set that never went up
    };
  }, [cLat, cLon, box, uk, V.outW, round, rateOnly]);

  /* a new radar scan lands every fifteen minutes: look again every five while the page is in view */
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') setRound((r) => r + 1); }, 5 * 60e3);
    return () => clearInterval(t);
  }, []);
  useEffect(() => () => {
    layers.current.forEach((l) => l.remove());
    made.current.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  /* lightning: the Met Office LEELA strikes of the last three hours, every two minutes while on */
  useEffect(() => {
    if (!bolts) { setStrikes(null); return undefined; }
    let alive = true;
    const load = () => fetch('/api/modeldata/live/lightning').then((r) => r.json()).then((j) => {
      if (!alive) return;
      const since = Date.now() - 3 * 36e5;
      setStrikes((j.strikes || []).filter((s) => s[0] >= since).map(([t, gx, gy]) => {
        const [slon, slat] = laeaInverse(gx * 2000 - 1159000, 903000 - gy * 2000);   // grid cell -> metres -> lon/lat
        return [t, slat, slon];
      }));
    }).catch(() => { if (alive) setStrikes([]); });
    load();
    const t = setInterval(load, 120e3);
    return () => { alive = false; clearInterval(t); };
  }, [bolts]);
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (boltLayer.current) { boltLayer.current.remove(); boltLayer.current = null; }
    if (!strikes?.length) return;
    const renderer = L.canvas({ padding: 0.2 });
    const now = Date.now();
    boltLayer.current = L.layerGroup(strikes.map(([t, la, lo]) => L.circleMarker([la, lo], {
      renderer, radius: 3, weight: 1, color: 'rgba(0,0,0,0.55)', fillColor: ageColour((now - t) / 60e3), fillOpacity: 0.95, interactive: false,
    }))).addTo(m);
  }, [strikes]);

  /* show one frame */
  useEffect(() => {
    layers.current.forEach((l, i) => l.setOpacity(i === idx ? 0.88 : 0));
    const fr = frames[idx];
    sharp.current?.setFrame(fr?.crop || null, rateOnly ? null : fr?.tcrop || null);
  }, [idx, frames, rateOnly]);

  /* play: a beat per frame, a longer pause on the newest radar and at the end */
  const lastPast = frames.map((f) => f.kind).lastIndexOf('radar');
  const shown = useSectionActive();                    // resting while another tab of the app is on show
  useEffect(() => {
    if (!playing || !shown || frames.length < 2) return undefined;
    const hold = idx === lastPast || idx === frames.length - 1 ? 1500 : 520;
    const t = setTimeout(() => setIdx((i) => (i + 1) % frames.length), hold);
    return () => clearTimeout(t);
  }, [playing, shown, idx, frames.length, lastPast]);

  const scrub = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (!frames.length || r.width <= 0) return;
    setPlaying(false);
    setIdx(Math.min(frames.length - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * frames.length))));
  };
  const f = frames[idx];
  const count = bolts && strikes ? strikes.length : null;
  return (
    /* the host keeps the radar's place on the page; the radar itself is the one element inside it, which
       full screen moves away and back */
    <div className={`lw-radar-host${fill ? ' is-fill' : ''}`}>
      <div ref={root} className={`lw-radar${uk ? ' is-uk' : ''}${light ? ' is-light' : ''}${fill ? ' is-fill' : ''}${full ? ' is-full' : ''}`}
        role={full ? 'dialog' : undefined} aria-modal={full ? 'true' : undefined} aria-label={full ? 'Rain radar, full screen' : undefined}>
        <div className="lw-radar-box">
          <div className="lw-radar-map" ref={el} />
          {state !== 'ready' && (
            <div className="lw-radar-note">{state === 'loading' ? 'Loading radar…' : 'Radar is not available right now.'}</div>
          )}
          {f && (
            <div className="lw-radar-time">
              {f.kind !== 'radar' && <span className="lw-tag is-fc">Forecast</span>}
              {hhmm(Date.parse(f.valid))}
            </div>
          )}
          {/* the buttons, down the right: lightning, the key, the colours, the whole screen */}
          <div className="lw-radar-tools">
            <button type="button" className={`lw-radar-btn is-round${bolts ? ' is-on' : ''}`} onClick={() => setBolts((b) => !b)} aria-pressed={bolts}
              aria-label={bolts ? 'Hide lightning strikes' : 'Show lightning strikes of the last three hours'} title="Lightning strikes in the last three hours">
              <Zap size={17} fill={bolts ? 'currentColor' : 'none'} />
              {count != null && <b className="lw-radar-count">{count > 999 ? `${Math.round(count / 100) / 10}k` : count}</b>}
            </button>
            <button type="button" className={`lw-radar-btn is-round${keyOpen ? ' is-lit' : ''}`} onClick={toggleKey} aria-pressed={keyOpen} aria-label={keyOpen ? 'Hide the key' : 'Show the key'} title="Key">
              <List size={17} />
            </button>
            <div className="lw-radar-modewrap" ref={modeRef}>
              <button type="button" className={`lw-radar-btn is-round${modeOpen ? ' is-lit' : ''}`} onClick={() => setModeOpen((o) => !o)}
                aria-haspopup="menu" aria-expanded={modeOpen} aria-label="Radar colours" title="Radar colours">
                <Palette size={16} />
              </button>
              {modeOpen && (
                <div className="lw-radar-menu" role="menu" aria-label="Radar colours">
                  <b>Radar colours</b>
                  {[['type', 'Rain, sleet & snow', 'Each kind in its own colour'], ['rate', 'Rain rate', 'How heavy, whatever is falling']].map(([v, name, say]) => {
                    const on = v === 'rate' ? rateOnly : !rateOnly;
                    return (
                      <button key={v} type="button" role="menuitemradio" aria-checked={on} className={on ? 'is-on' : ''}
                        onClick={() => { setPref('radar', v); setModeOpen(false); }}>
                        <span><strong>{name}</strong><small>{say}</small></span>
                        {on && <Check size={15} />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <button type="button" className="lw-radar-btn is-round" onClick={() => setFull((x) => !x)} aria-label={full ? 'Leave full screen' : 'Full screen'} title={full ? 'Leave full screen' : 'Full screen'}>
              {full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
          </div>
          {/* the key: one small strip on the map, a bar for each kind from light (left) to heavy (right); the key
              button puts it away (4 Dec 2026, the user: "way too big": it was a row of six blocks for each kind) */}
          {keyOpen && (
            <div className="lw-radar-key is-float" role="group" aria-label="Key">
              {(rateOnly ? [0] : KIND_ORDER).map((k) => (
                <span key={k} className={`lw-kind${rateOnly ? ' is-rate' : ''}`}>
                  <i style={{ background: bar(STRENGTHS.map((r) => rgb(familyColour(k, r)))) }} />
                  <b>{rateOnly ? 'Light to heavy' : RADAR_FAMILIES[k].name}</b>
                </span>
              ))}
              {bolts && <span className="lw-kind"><i style={{ background: bar(AGE.map(([, c]) => c)) }} /><b>Lightning</b></span>}
            </div>
          )}
          {/* the timeline, floating along the foot of the map */}
          <div className="lw-radar-dock">
            <button type="button" className="lw-radar-btn is-round" onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause radar' : 'Play radar'} disabled={frames.length < 2}>
              {playing ? <Pause size={15} /> : <Play size={15} />}
            </button>
            <div className="lw-radar-ticks" role="slider" aria-label="Radar time" aria-valuemin={0} aria-valuemax={Math.max(0, frames.length - 1)} aria-valuenow={idx}
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') { setPlaying(false); setIdx((i) => Math.min(frames.length - 1, i + 1)); }
                if (e.key === 'ArrowLeft') { setPlaying(false); setIdx((i) => Math.max(0, i - 1)); }
              }}
              onPointerDown={(e) => { e.currentTarget.setPointerCapture?.(e.pointerId); scrub(e); }}
              onPointerMove={(e) => { if (e.buttons || e.pointerType === 'touch') scrub(e); }}>
              {frames.map((fr, i) => (
                <i key={fr.valid + fr.kind}
                  className={`lw-tick ${fr.kind === 'radar' ? 'is-obs' : 'is-fc'}${i === idx ? ' is-on' : ''}${i === lastPast ? ' is-now' : ''}`} />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
