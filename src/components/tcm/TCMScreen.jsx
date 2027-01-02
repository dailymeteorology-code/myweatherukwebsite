/* ════════════════════════════════════════════════════════════════════════════
   The TCM & MWUK tab on a phone (17 Nov 2026, at the user's request: "make the TCM page significantly more mobile friendly
   and much easier to navigate; the map should be the centre of the whole thing; you shouldn't need to scroll").

   Laid out afresh on 23 Dec 2026 (the user: "optimize the UI layout for Mobile as it is quite cramped and it is too much").
   Only three things lie on the map now:
     the capsule, top left    which model, which map and which run are on show. A press opens "What to show", the one sheet
                              every choice is made in: the model, the area, the map, its style, the lightning, the run
     the lightning button     top right: the strikes over the storm models, on or off
     the dock, at the foot    the key, the days (each with the colour of its risk) and the hours, or Hyper-Short's player
   A tap on the map is answered on a card just above the dock.

   The models: TCM NOVA (to start with), TCM Hyper-Short (the rain moves on the map, so its dock is a player: hyperView.jsx), MWUK
   FROST (the snow model, with a spot's ten days and snow by place) and TCM V3. Each is one small download (lib/tcmApp.js,
   components/frost), keeps every map it has read, and has an address of its own (/TCMNova, /TCMHyper, /TCMFrost, /TCMOutlooks).
   A model made for more than one area (AREAS_OF) has them in the sheet: the UK and Ireland a run of its own on its own map,
   Europe another, which is looked at as North Africa too (lib/novaAreas.js). The maps
   are drawn on the graphics card in one of three styles, as fine zoomed in as out (outlookLayer.js).

   Any of a model's runs can be picked (runList.jsx). The day, the hour and the map on show stay as they are when the run, the
   area or the model is changed, where the other one has them.

   TCM NOVA is made again every hour, for every half hour of the next twelve and every hour after them (24 Dec 2026): the slider's
   own rail has the colour of the risk at each time of the day, and a step for each.
   ════════════════════════════════════════════════════════════════════════════ */
import { useImmersive } from '@/components/app/immersive';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import L from 'leaflet';
import '@/lib/leafletFixes';
import 'leaflet/dist/leaflet.css';
import { X, Loader2, Lock, Download, Star, Check, CloudLightning, CloudSnow, ChevronDown, ChevronRight, History, Info, MapPin, Route, SlidersHorizontal, Timer, Zap } from 'lucide-react';
import { useTheme } from '@/components/ThemeContext';
import { useSectionActive } from '@/components/app/sectionActive';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useMember, signInHref } from '@/components/auth/AccountGate';
import { ACCOUNT_PAGES, apiNeedsAccount } from '@/lib/accountAccess';
import { useBackCloses } from '@/lib/appBack';
import { runWhen } from '@/lib/runWords';
import { snowRiskLevel } from '@/lib/frostKey';
import { LAYERS as SNOW_LAYERS, colourOf, frostField, frostReady, highestIn, inRun, keyOf, unitOf, valueAt } from '@/components/frost/frostMap';
import { GROUPS as SNOW_GROUPS, valueText as snowText } from '@/components/frost/frostLayers';
import { dayLong as longDay, hourText, keyOfRun, runDays, useFrostPeaks, useFrostPlaces, useFrostPoint, useFrostRuns, validOf } from '@/components/frost/frostModel';
import { HowBody, PlacesList, PointBody, Sheet, SourcesList, pickSub, pickTitle } from '@/components/frost/frostParts';
import { HyperHow, HyperTrack, PlaceBars, PlayButton, hyperLayers, placeWords, tracksNow, useHyperClock, useHyperMap, useHyperPlace, useHyperPlay, useHyperRead, useHyperRun, useHyperWords, useStormTracks } from '@/components/tcm/hyperView';
import { showOn } from '@/components/tcm/outlookLayer';
import { SPANS, strikeWords } from '@/lib/stormStrikes';
import { useStormStrikes, useStrikeLayer } from '@/components/tcm/strikeOverlay';
import { RunList } from '@/components/tcm/runList';
import NightlyCalibration from '@/components/tcm/NightlyCalibration';
import RunClock from '@/components/tcm/RunClock';
import { clocksOf } from '@/lib/runClock';
import { KeyWords, about } from '@/components/tcm/riskWords';
import { labelled, levelOfTime } from '@/components/tcm/hourRow';
import { idAt, listRuns, olderRuns, runKey, timeOf } from '@/lib/novaRuns';
import { AGAIN } from '@/lib/reach';
import { isHourly, meansDay, reachOf, threeHours } from '@/lib/novaChance';
import { V3_HAZARDS, NOVA_HAZARDS, listV3, loadV3, loadNova, newerNova, chancesOf, novaField, novaAt, readAhead } from '@/lib/tcmApp';
import { STYLES, citiesFrom, peakOf, ready, styleOf } from '@/lib/outlookPaint';
import { V3_LOOK, lookOfChance } from '@/lib/stormLooks';
import { RISKS, inPct, levelOfChances, levelOfRisk } from '@/lib/stormRisk';
import { AREAS, SNOW_AREAS, STORM_AREAS } from '@/lib/stormArea';
import { inArea, reachesArea, within } from '@/lib/novaAreas';
import './tcm-screen.css';
import '@/components/app/liquid-glass.css';

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas';
const BASEMAP = {
  dark: [`${ESRI}/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, `${ESRI}/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`],
  light: [`${ESRI}/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}`, `${ESRI}/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}`],
};
const VIEWS = { uk: [[49.9, -10.6], [59.0, 2.0]] };                            // the others: their own (lib/stormArea.js)
/* the models with a run for more areas than the UK and Ireland, and which */
const AREAS_OF = { nova: STORM_AREAS, frost: SNOW_AREAS };
const TZ = 'Europe/London';
const ukToday = (at = Date.now()) => new Date(at).toLocaleDateString('en-CA', { timeZone: TZ });
/* 'Today' or the weekday, by the UK's calendar (a run's first day can be yesterday) */
const dayWord = (dateStr) => (dateStr === ukToday() ? 'Today' : new Date(`${dateStr}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: TZ, weekday: 'short' }));
const dayLong = (dateStr) => new Date(`${dateStr}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' });
const hourOf = (iso) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
/* the models: each has its address, so a link, a notification or Back lands on the right one */
const MODELS = [
  { id: 'nova', name: 'TCM NOVA', what: 'Thunderstorms, four days', path: '/TCMNova' },
  { id: 'hyper', name: 'Hyper-Short', what: 'Rain and storms, 24 hours', path: '/TCMHyper' },
  { id: 'frost', name: 'MWUK FROST', what: 'Snow, ten days', path: '/TCMFrost' },
  { id: 'v3', name: 'TCM V3', what: 'Thunderstorms, three days', path: '/TCMOutlooks' },
];
const modelAt = (pathname) => (/^\/tcmfrost\/?$/i.test(pathname) ? 'frost' : /^\/tcmhyper\/?$/i.test(pathname) ? 'hyper' : /^\/tcm(nova|v5)\/?$/i.test(pathname) ? 'nova' : null);
/* does a model ask for an account? (none since 9 Dec 2026: lib/accountAccess.js) */
const needsAccount = (id) => (id === 'nova' ? apiNeedsAccount('/api/nova/main/latest') : id === 'hyper' ? apiNeedsAccount('/api/nova/hyper/latest') : id === 'frost' && (!!ACCOUNT_PAGES.tcmfrost || apiNeedsAccount('/api/frost/runs')));
/* keep the last `n` of what a Map holds: maps of run after run add up */
const trim = (map, n) => { for (const [k] of [...map].slice(0, Math.max(0, map.size - n))) map.delete(k); };
/* a chance in whole per cent; under one, said so */
const pct = (v) => (v > 0 && v < 0.005 ? 'under 1%' : inPct(v));

const PREF = 'mwuk_tcm_app';
/* what was looked at last. Until 23 December 2026 the first map was the chance of lightning, in the risk's colours: whoever had
   that one gets the risk */
const readPref = () => { try { const p = JSON.parse(localStorage.getItem(PREF) || '{}') || {}; if (!(p.v >= 2) && p.novaHazard === 'p_thunder') p.novaHazard = 'risk'; return p; } catch { return {}; } };

/* the key: a colour a step, the names in the middle of theirs, the numbers where theirs starts */
function Key({ items, unit, onPress }) {
  const named = !items.some((k) => /\d/.test(k.label));
  return (
    <button type="button" className={`tc-key${named ? ' is-named' : ''}`} onClick={onPress} aria-label="What the colours mean">
      <span className="tc-key-row">{items.map((k) => <span key={k.label}><i style={{ background: `rgba(${k.rgb.join(',')},${k.a ?? 1})` }} />{k.label}</span>)}</span>
      {unit && <em>{unit}</em>}
      <Info aria-hidden="true" />
    </button>
  );
}

/* "What to show": the lower part of the screen, the map still in sight above it. A press on the map closes it */
function Choices({ light, onClose, children }) {
  useImmersive(); // the phone's tab bar steps away meanwhile
  useEffect(() => {
    const key = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  return createPortal(
    <div className={`tc-choose${light ? ' is-light' : ''}`} role="dialog" aria-modal="true" aria-label="What to show">
      <div className="tc-choose-back" onClick={onClose} />
      <div className="tc-choose-sheet">
        <header><h2>What to show</h2><button type="button" onClick={onClose} aria-label="Close"><X /></button></header>
        <div className="tc-choose-body">{children}</div>
      </div>
    </div>, document.body);
}
const Group = ({ name, children }) => <section className="tc-group"><h3>{name}</h3>{children}</section>;
/* one of a few, side by side */
const Pick = ({ label, items, value, onPick }) => (
  <div className="tc-seg" role="radiogroup" aria-label={label} style={{ '--n': items.length }}>
    {items.map((x) => <button key={x.id} type="button" role="radio" aria-checked={value === x.id} className={value === x.id ? 'is-on' : ''} onClick={() => onPick(x.id)}>{x.name}</button>)}
  </div>
);
const Row = ({ icon: Icon, name, note, children, ...more }) => {
  const Tag = more.onClick ? 'button' : 'div';
  return <Tag {...(Tag === 'button' ? { type: 'button' } : null)} className="tc-row" {...more}><Icon aria-hidden="true" /><span>{name}{note && <small>{note}</small>}</span>{children || <ChevronRight className="tc-row-go" aria-hidden="true" />}</Tag>;
};

export default function TCMScreen() {
  const { isDark } = useTheme();
  const active = useSectionActive();
  const pref = useMemo(readPref, []);
  /* TCM NOVA to start with, every time (17 Nov 2026, at the user's request) */
  const { member, loading: authLoading } = useMember();
  const { pathname, search, key: visit } = useLocation();
  const navigate = useNavigate();
  const [engine, setEngine] = useState(() => modelAt(pathname) || 'nova');
  const chose = useRef(!!modelAt(pathname));
  /* an address that names a model shows it, whatever was on show before */
  useEffect(() => {
    const m = modelAt(pathname);
    if (!m) return;
    chose.current = true;
    if (m !== engine) setEngine(m);
  }, [pathname, visit]); // eslint-disable-line react-hooks/exhaustive-deps
  /* (9 Dec 2026: TCM NOVA is open to everyone again, so this only acts if lib/accountAccess.js locks it once more) */
  useEffect(() => { if (needsAccount('nova') && !authLoading && !member && !chose.current) setEngine('v3'); }, [authLoading, member]);
  /* the area: the one the address asks for (?area=europe), or the one last looked at */
  const [area, setArea] = useState(() => { const a = new URLSearchParams(search).get('area'); return AREAS[a] ? a : AREAS[pref.area] ? pref.area : 'uk'; });
  useEffect(() => { const a = new URLSearchParams(search).get('area'); if (AREAS[a]) setArea(a); }, [search, visit]);
  /* (North Africa has no snow model: Europe's then) */
  const areaNow = !AREAS_OF[engine] ? 'uk' : AREAS_OF[engine].includes(AREAS[area]) ? area : 'europe';
  const product = AREAS[areaNow].product;
  const [v3Hazard, setV3Hazard] = useState(pref.v3Hazard || 'thunderstorm');
  const [novaPick, setNovaHazard] = useState(pref.novaHazard || 'risk');
  const [snowPick, setSnowLayer] = useState(SNOW_LAYERS[pref.snowLayer] ? pref.snowLayer : 'risk');
  const [hyperLayer, setHyperLayer] = useState(pref.hyperLayer || 'rain');
  const [tracksOn, setTracksOn] = useState(pref.tracks !== false);                                 // Hyper-Short's storm tracks
  const [playing, setPlaying] = useState(false);
  const [style, setStyle] = useState(styleOf(pref.style));
  const [starOn, setStarOn] = useState(!!pref.star);
  /* lightning over the storm models: off until it is asked for, and over all the areas at once on until it is not wanted */
  const [strikesFor, setStrikesFor] = useState({ one: !!pref.strikes, all: pref.strikesAll !== false });
  const strikesOf = engine === 'nova' && areaNow === 'all' ? 'all' : 'one', strikesOn = strikesFor[strikesOf], setStrikesOn = (f) => setStrikesFor((s) => ({ ...s, [strikesOf]: f(s[strikesOf]) }));
  const [strikeSpan, setStrikeSpan] = useState(SPANS.some((s) => s.id === pref.strikeSpan) ? pref.strikeSpan : 'today');
  const [date, setDate] = useState(null);                // the day on show ('2026-12-24'); null: today
  const [hour, setHour] = useState(null);                // NOVA and FROST: a time of that day (ms), or null for the whole of it
  /* an earlier run picked, for each model: NOVA's (either area) and Hyper-Short's as the time it was made for, V3's as its key,
     FROST's as its tag; none: the latest is followed */
  const [picked, setPicked] = useState({});
  const [v3s, setV3s] = useState({});                    // TCM V3's runs read so far, by key ('latest': the newest)
  const v3 = v3s[picked.v3 || 'latest'] || null;
  const [novas, setNovas] = useState({});                // TCM NOVA's newest runs: { main, europe } (Europe's has North Africa in it)
  const [olds, setOlds] = useState({});                  // and the earlier ones opened, by id: the manifest, or { error }
  const askedId = picked.nova ? idAt(product, picked.nova) : null, oldId = askedId && picked.nova !== timeOf(novas[product]?.run_id) && !olds[askedId]?.error ? askedId : null;
  const lastNova = useRef(null);                         // while an earlier run is being read, the one on show stays
  const novaRun = (oldId ? olds[oldId] || (lastNova.current?.product === product ? lastNova.current : null) : novas[product]) || null;
  lastNova.current = novaRun;
  /* and as the area on show sees it: its own highest values and levels (lib/novaAreas.js) */
  const nova = inArea(novaRun, areaNow);
  /* the maps this run has: hail of any size is only made from October to April, supercells only for Europe */
  const novaChoices = useMemo(() => NOVA_HAZARDS.filter((h) => !nova?.fields || h.id in nova.fields), [nova]);
  const novaHazard = novaChoices.some((h) => h.id === novaPick) ? novaPick : novaChoices[0]?.id || 'risk';
  const [err, setErr] = useState({});
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(null);              // what is on the map: { key, field, raw, grid, snow, max }
  const [probe, setProbe] = useState(null);              // a tap: { lat, lon }
  const [saving, setSaving] = useState(false);
  useEffect(() => { try { localStorage.setItem(PREF, JSON.stringify({ v: 2, area, v3Hazard, novaHazard: novaPick, snowLayer: snowPick, hyperLayer, tracks: tracksOn, style, star: starOn, strikes: strikesFor.one, strikesAll: strikesFor.all, strikeSpan })); } catch { /* blocked */ } }, [area, v3Hazard, novaPick, snowPick, hyperLayer, tracksOn, style, starOn, strikesFor, strikeSpan]);

  /* the sheet every choice is made in, and the ones that open from it: 'runs', 'places', 'how', 'hyper', 'key', or a spot
     { lat, lon, name? }: its ten days. One entry in the phone's history for whichever is open: Back closes it */
  const [choosing, setChoosing] = useState(false);
  const [sheet, setSheet] = useState(null);
  const closeAll = useCallback(() => { setChoosing(false); setSheet(null); }, []);
  useBackCloses(choosing || !!sheet, closeAll);
  useEffect(() => { setSheet(null); }, [active, engine]);   // a sheet is over the whole app: never left behind
  useEffect(() => { if (!active) setChoosing(false); }, [active]);
  const openSheet = (s) => { setChoosing(false); setSheet(s); };
  /* another address from a sheet: once the sheet's own entry in the history has been taken back (lib/appBack.js) */
  const leaveTo = (path, how) => {
    let gone = false;
    const go = () => { if (gone) return; gone = true; window.removeEventListener('popstate', go); navigate(path, how); };
    window.addEventListener('popstate', go);
    setTimeout(go, 300);
    closeAll();
  };
  const pickModel = (m) => { if (m.id === engine) { closeAll(); return; } chose.current = true; setEngine(m.id); leaveTo(m.path, { replace: true }); };

  const rootRef = useRef(null), mapEl = useRef(null), mapRef = useRef(null), layer = useRef(null), dock = useRef(null), card = useRef(null);
  const view = useRef({ area: areaNow, moved: false, fit: null });          // the area on show, and whether a visitor has moved the map
  /* the screen's height: all of it below whatever sits above, measured while on show; and how much of its foot the dock takes */
  const [topOffset, setTopOffset] = useState(0);
  useEffect(() => {
    const measure = () => {
      const el = rootRef.current;
      if (!el || el.closest('[data-off]')) return;
      const r = el.getBoundingClientRect(), d = dock.current?.getBoundingClientRect();
      setTopOffset(Math.max(0, Math.round(r.top + window.scrollY)));
      if (d?.height) el.style.setProperty('--tc-dock', `${Math.round(r.bottom - d.top)}px`);
    };
    measure();
    window.addEventListener('resize', measure);
    const ro = new ResizeObserver(measure);
    if (dock.current) ro.observe(dock.current);
    return () => { window.removeEventListener('resize', measure); ro.disconnect(); };
  }, [active]);

  /* the map, made once */
  useEffect(() => {
    const el = mapEl.current;
    const m = L.map(el, { zoomControl: false, attributionControl: true, minZoom: AREAS[view.current.area].minZoom, maxZoom: 10, zoomSnap: 0.25 });
    m.attributionControl.setPrefix(false);
    m.createPane('labels'); m.getPane('labels').style.zIndex = 650; m.getPane('labels').style.pointerEvents = 'none';
    mapRef.current = m;
    const frame = () => {
      const r = rootRef.current?.getBoundingClientRect(), a = view.current.area;
      const head = rootRef.current?.querySelector('.tc-cap')?.getBoundingClientRect(), foot = dock.current?.getBoundingClientRect();
      const under = r && foot ? r.bottom - foot.top + 4 : 200;
      try {
        m.fitBounds(VIEWS[a] || AREAS[a].view, { animate: false, paddingTopLeft: [4, r && head ? head.bottom - r.top + 2 : 80], paddingBottomRight: [4, under] });
        /* an area the model's map ends south of: its southern edge at the foot of what can be seen, not Africa beyond it */
        const south = AREAS[a].ends && m.latLngToContainerPoint([AREAS[a].ends, 10]).y - (m.getSize().y - under);
        if (south < 0) m.panBy([0, south], { animate: false });
      } catch { /* not laid out */ }
    };
    view.current.fit = frame;
    const mine = () => { view.current.moved = true; };
    ['mousedown', 'touchstart', 'wheel'].forEach((ev) => el.addEventListener(ev, mine, { passive: true }));
    const ro = new ResizeObserver(() => { m.invalidateSize({ animate: false }); if (!view.current.moved) frame(); });
    ro.observe(el); if (dock.current) ro.observe(dock.current);
    requestAnimationFrame(frame);
    m.on('click', (e) => setProbe({ lat: e.latlng.lat, lon: e.latlng.lng }));
    return () => { ro.disconnect(); ['mousedown', 'touchstart', 'wheel'].forEach((ev) => el.removeEventListener(ev, mine)); m.remove(); mapRef.current = null; layer.current = null; };
  }, []);
  /* the other area: its own view, and how far out the map goes */
  useEffect(() => {
    const v = view.current, m = mapRef.current;
    if (!m || v.area === areaNow) return;
    v.area = areaNow; v.moved = false;
    /* the closer limit last: set first, it starts a zoom of its own that ends after the view is set and undoes it */
    const min = AREAS[areaNow].minZoom;
    requestAnimationFrame(() => { m.setMinZoom(Math.min(m.getMinZoom(), min)); v.fit?.(); m.setMinZoom(min); });
  }, [areaNow]);
  /* the base map (its tiles open to a picture: the saved map draws them) */
  useEffect(() => {
    const m = mapRef.current;
    if (!m) return undefined;
    const t = L.tileLayer(BASEMAP[isDark ? 'dark' : 'light'][0], { attribution: '© Esri · TCM © MyWeatherUK', crossOrigin: 'anonymous' }).addTo(m);
    return () => t.remove();
  }, [isDark]);
  /* and its cities */
  const cities = citiesFrom(style);
  useEffect(() => {
    const m = mapRef.current;
    if (!m) return undefined;
    const t = L.tileLayer(BASEMAP[isDark ? 'dark' : 'light'][1], { pane: 'labels', crossOrigin: 'anonymous', minZoom: cities }).addTo(m);
    return () => t.remove();
  }, [isDark, cities]);

  /* the models: each read once when first wanted, and looked for again while the tab is on show: TCM NOVA, of which there is a new
     run every hour, every three minutes, the others every ten */
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!active) return undefined;
    const t = setInterval(() => { if (document.visibilityState === 'visible') setRound((r) => r + 1); }, (engine === 'nova' ? 3 : 10) * 60e3);
    return () => clearInterval(t);
  }, [active, engine]);
  useEffect(() => {
    if (engine !== 'v3' || (v3 && (picked.v3 || round === v3.round))) return undefined;
    let alive = true, again;
    loadV3(picked.v3).then((d) => { if (alive) { setV3s((x) => ({ ...x, [picked.v3 || 'latest']: { ...d, round } })); setErr((e) => ({ ...e, v3: null })); } })
      .catch((e) => {
        if (!alive) return;
        if (e.lost) again = setTimeout(() => setRound((r) => r + 1), AGAIN);
        if (!e.lost || !v3) setErr((x) => ({ ...x, v3: e.message || 'TCM V3 could not be read' }));
      });
    return () => { alive = false; clearTimeout(again); };
  }, [engine, round, picked.v3]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (engine !== 'nova' || (novas[product] && round === novas[product].round)) return undefined;
    let alive = true, again;
    const have = novas[product];
    (have ? newerNova(product, have) : loadNova(product)).then((m) => { if (alive) { setNovas((x) => ({ ...x, [product]: { ...(m || have), round } })); setErr((e) => ({ ...e, nova: null })); } })
      .catch((e) => {
        if (!alive) return;
        if (e.lost) again = setTimeout(() => setRound((r) => r + 1), AGAIN);
        /* with a run on show a lost connection is no news: what was read of it is still there */
        if (!e.lost || !have) setErr((x) => ({ ...x, nova: e.locked ? 'locked' : (e.message || 'TCM NOVA could not be read') }));
      });
    return () => { alive = false; clearTimeout(again); };
  }, [engine, round, product]); // eslint-disable-line react-hooks/exhaustive-deps
  /* an earlier run of TCM NOVA: where the area has none of that time, its latest stays on show */
  useEffect(() => {
    if (engine !== 'nova' || !oldId || olds[oldId]) return undefined;
    let alive = true;
    loadNova(product, picked.nova).then((m) => alive && setOlds((x) => ({ ...x, [oldId]: m }))).catch((e) => alive && setOlds((x) => ({ ...x, [oldId]: { error: e.message || 'This run could not be read' } })));
    return () => { alive = false; };
  }, [engine, product, oldId]); // eslint-disable-line react-hooks/exhaustive-deps

  /* MWUK FROST: its runs, its ten days and each one's highest risk */
  const frostLocked = needsAccount('frost') && !member;
  const snow = useFrostRuns(active && engine === 'frost' && !frostLocked, areaNow);
  const snowRun = snow.runs?.length ? snow.runs.find((r) => r.tag === picked.frost) || snow.runs[0] : null;
  const snowOld = !!snowRun && snowRun !== snow.runs[0];
  const snowKey = keyOfRun(snowRun);
  /* the maps this run has, the main ones first: runs made before 24 December 2026 have four */
  const snowGroups = useMemo(() => SNOW_GROUPS.map(([name, keys]) => [name, keys.filter((k) => !snowRun || inRun(snowRun, k)).map((id) => ({ id, name: SNOW_LAYERS[id].label }))]).filter(([, l]) => l.length), [snowKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const snowLayer = !snowRun || inRun(snowRun, snowPick) ? snowPick : 'risk';
  const snowDays = useMemo(() => runDays(snowRun, snowOld), [snowKey, snowOld]); // eslint-disable-line react-hooks/exhaustive-deps
  const peaks = useFrostPeaks(engine === 'frost' ? snowRun : null, snowDays);
  const spot = sheet?.lat != null ? sheet : null;
  const spotPoint = useFrostPoint(spot, snowRun);
  const places = useFrostPlaces(snowRun, sheet === 'places');
  /* the runs to pick from: looked up when the list is opened */
  const listOf = engine === 'nova' ? product : engine;
  const [lists, setLists] = useState({});
  useEffect(() => {
    if (sheet !== 'runs' || engine === 'frost') return undefined;
    let alive = true;
    (engine === 'v3' ? listV3() : listRuns(listOf)).then((runs) => alive && setLists((x) => ({ ...x, [listOf]: { runs } })))
      .catch((e) => alive && setLists((x) => ({ ...x, [listOf]: { runs: x[listOf]?.runs, error: e.message } })));
    return () => { alive = false; };
  }, [sheet, engine, listOf]);
  const choices = engine === 'frost' ? { runs: (snow.runs || []).map((r) => ({ id: r.tag, at: Date.parse(r.run) })) } : lists[listOf] || {};
  const older = useCallback((listed) => olderRuns(listOf, listed), [listOf]);
  const pickRun = (id) => { if (day) setDate(day.key); setPicked((x) => ({ ...x, [engine]: id == null ? null : engine === 'nova' || engine === 'hyper' ? timeOf(id) : id })); setSheet(null); };

  /* Hyper-Short: its run, the clock that says which of its moments is on show, and the map that listens to it */
  const isHyper = engine === 'hyper';
  const hyper = useHyperRun(isHyper && active, picked.hyper || null);
  const clock = useHyperClock(hyper.moments);
  const hyperAt = useHyperWords(clock, hyper.moments);
  const hyperChoices = useMemo(() => hyperLayers(hyper.run), [hyper.run]);
  const hyperShown = hyperChoices.some((l) => l.id === hyperLayer) ? hyperLayer : 'rain';
  const hyperMap = useHyperMap({ mapRef, on: isHyper, run: hyper.run, moments: hyper.moments, layer: hyperShown, style, clock, playing });
  useHyperPlay({ clock, moments: hyper.moments, playing: playing && isHyper && active, has: hyperMap.has });
  useStormTracks(mapRef, hyper.run, isHyper && tracksOn && tracksNow(hyper.run, hyperAt));
  const hyperPlace = useHyperPlace(isHyper ? hyper.run : null, probe);
  useEffect(() => { if (!isHyper) setPlaying(false); }, [isHyper]);
  /* a chance or the risk where the map was tapped, at the time on show */
  const readHyper = useHyperRead({ run: hyper.run, moments: hyper.moments, layer: hyperShown, clock });
  const [hyperHere, setHyperHere] = useState(null);
  useEffect(() => {
    setHyperHere(null);
    if (!isHyper || !probe || hyperShown === 'rain') return undefined;
    let alive = true;
    readHyper(probe.lat, probe.lon).then((v) => alive && setHyperHere(v)).catch(() => {});
    return () => { alive = false; };
  }, [isHyper, probe, hyperShown, hyperAt?.i, readHyper]);

  /* the days on offer, and the hours in the day on show (NOVA and FROST); level: how high the day's risk is, 0 to 6 */
  const days = useMemo(() => (engine === 'hyper' ? [] : engine === 'v3'
    ? (v3?.days || []).map((d) => ({ key: d.date, date: d.date, level: d.level }))
    : engine === 'frost' ? snowDays.map((d) => ({ ...d, key: d.date, lead: d.leads }))
    : (nova?.days || []).map((d) => ({ key: d.date, date: d.date, level: d.level, lead: d.lead_min || [], fields: d.fields || [] }))), [engine, v3, nova, snowDays]);
  /* the day on show; one this run does not reach: its last, one before it (or no day picked, and the run is over): its first */
  const dayAt = days.findIndex((d) => d.key === (date ?? ukToday()));
  const dayI = dayAt >= 0 ? dayAt : date && days.length && date > days[days.length - 1].key ? days.length - 1 : 0;
  const day = days[dayI];
  const pickDay = (d) => { setDate(d.key); setHour(null); };
  const hours = useMemo(() => (!day ? [] : engine === 'nova' ? day.lead.map((lm) => nova.frames.find((x) => x.lead_min === lm)).filter((f) => f?.valid).map((f) => ({ lead: f.lead_min, valid: f.valid, t: Date.parse(f.valid), text: hourOf(f.valid), level: levelOfTime(f) }))
    : engine === 'frost' ? day.lead.map((l) => ({ lead: l, t: validOf(snowRun, l), text: hourText(snowRun, l, day) })) : []), [engine, day, nova, snowRun]);
  /* which of them have their hour written under the slider, some 250 px long: every one, or every third where there is one an hour */
  const ticks = useMemo(() => labelled(hours.map((h) => ({ hour: h.text.endsWith(':00') ? Number(h.text.slice(0, 2)) : null })), 250, 26), [hours]);
  const allDay = engine === 'frost' || (engine === 'nova' && !!day?.fields?.includes(novaHazard));
  /* a time that is not one of the day's: the whole day; NOVA, with no whole-day map for this hazard: the day's first hour */
  const leadNow = engine !== 'v3' && day ? (hours.find((h) => h.t === hour)?.lead ?? (allDay ? null : hours[0]?.lead ?? 0)) : null;

  /* the map: read, made ready to be drawn (lib/outlookPaint.js) and kept, so going back to one is instant. `what`: the run and
     the layer, less the time and the style; while another time or style of the same is on its way, the one on show stays */
  const made = useRef(new Map()), last = useRef(''), scrub = useRef(null), [tries, setTries] = useState(0);
  const what = !day ? null : engine === 'v3' ? (v3 ? `v3|${v3.run}|${v3Hazard}` : null) : engine === 'frost' ? `frost|${snowKey}|${snowLayer}` : nova ? `nova|${areaNow}|${runKey(nova)}|${novaHazard}` : null;
  const whatDrawn = engine === 'frost' ? (isDark ? 'dark' : 'light') : '';
  const picKey = what && `${what}|${day.date}|${leadNow ?? 'day'}|${style}|${whatDrawn}`;
  useEffect(() => {
    if (last.current !== what) { showOn(layer, mapRef.current, null); setShown(null); last.current = what; }        // nothing of another model or map under this one's name
    if (!picKey) return undefined;
    let alive = true, again;
    const show = (x) => { showOn(layer, mapRef.current, x.field); setShown({ key: picKey, ...x }); };
    const kept = made.current.get(picKey);
    /* the times that may be next: an hour's map is a few kB */
    const ahead = () => { if (engine === 'nova' && leadNow != null) { const i = hours.findIndex((h) => h.lead === leadNow); readAhead(nova, novaHazard, [1, 2, 3, -1, 4].map((k) => hours[i + k]?.lead).filter((l) => l != null), () => alive); } };
    if (kept) { show(kept); ahead(); return () => { alive = false; }; }
    const slow = setTimeout(() => setBusy(true), 220);                                     // one that is there at once needs no word about it
    (async () => {
      if (scrub.current != null) await new Promise((r) => { setTimeout(r, 70); });         // a finger passing over a time does not ask for its map
      if (!alive) return;
      try {
        let x;
        if (engine === 'v3') {
          const raw = v3.field(dayI, v3Hazard);
          x = { raw, grid: v3.grid, max: peakOf(raw, v3.grid), field: ready(raw, v3.grid, V3_LOOK, { style }) };
        } else if (engine === 'frost') {
          const f = await frostField(snowRun, snowLayer, leadNow == null ? { day } : { lead: leadNow });
          x = { snow: f, max: SNOW_LAYERS[snowLayer].low || SNOW_LAYERS[snowLayer].bare ? null : highestIn(f), field: frostReady(f, snowLayer, { style, light: !isDark }) };
        } else {
          const raw = await novaField(nova, novaHazard, leadNow == null ? { day: day.date } : { lead: leadNow });
          if (!alive) return;
          /* how far ahead this map is (a whole day: the middle of it): the later days are drawn smoother */
          const leadH = (leadNow == null ? day.lead.reduce((p, q) => p + q, 0) / Math.max(1, day.lead.length) : leadNow) / 60;
          x = { raw, grid: nova.grid, max: peakOf(raw, nova.grid, false, within(nova.grid, areaNow)), field: ready(raw, nova.grid, lookOfChance(novaHazard), { style, leadH }) };
        }
        if (!alive) return;
        made.current.set(picKey, x);
        trim(made.current, engine === 'frost' ? 10 : Math.min(30, Math.floor(60e6 / (8 * x.grid.nx * x.grid.ny))));                // Europe's are larger
        show(x); ahead();
        setErr((e) => (e[engine] ? { ...e, [engine]: null } : e));
      } catch (e) {
        if (!alive) return;
        if (e.lost) again = setTimeout(() => setTries((n) => n + 1), AGAIN);
        showOn(layer, mapRef.current, null); setShown(null);                               // the time before it does not stay under this one's name
        setErr((o) => ({ ...o, [engine]: e.message || 'The map could not be drawn' }));
      } finally { if (alive) { clearTimeout(slow); setBusy(false); } }
    })();
    return () => { alive = false; clearTimeout(slow); clearTimeout(again); };
  }, [picKey, tries]); // eslint-disable-line react-hooks/exhaustive-deps
  const onShow = shown?.key === picKey ? shown : null;
  /* a map with nothing on it says so: it is not one that failed to load */
  const blank = useMemo(() => { if (!onShow || isHyper || (engine === 'frost' && SNOW_LAYERS[snowLayer].smooth)) return null; for (const v of onShow.field.p) if (v >= 1) return null; return leadNow == null ? 'day' : 'time'; }, [onShow, isHyper]); // eslint-disable-line react-hooks/exhaustive-deps
  const blankWords = !blank ? null : engine === 'frost' && !['risk', 'chance', 'day', 'total', 'falling', 'lying'].includes(snowLayer) ? (blank === 'day' ? 'Nothing to show this day' : 'Nothing to show at this time') : engine === 'frost' ? (snowLayer === 'risk' ? (blank === 'day' ? 'No snow risk this day' : 'No snow risk at this time') : blank === 'day' ? 'No snow this day' : 'No snow at this time')
    : engine === 'v3' || novaHazard === 'risk' ? (blank === 'day' ? 'No thunderstorm risk this day' : 'No thunderstorm risk at this time') : blank === 'day' ? 'Nothing to show this day' : 'Nothing to show at this time';

  /* the star on the highest risk */
  const starMarker = useRef(null);
  useEffect(() => {
    const m = mapRef.current;
    if (starMarker.current) { starMarker.current.remove(); starMarker.current = null; }
    const mx = onShow?.max;
    if (!m || !starOn || isHyper || !mx || !(mx.v > 0)) return undefined;
    const val = engine === 'v3' ? `${Math.round(mx.v)}/100` : engine === 'frost' ? SNOW_LAYERS[snowLayer].short(mx.v) : novaHazard === 'risk' ? levelOfRisk(mx.v)?.word : pct(mx.v);
    if (!val || val === 'none') return undefined;                     // so little snow that it reads "none"
    starMarker.current = L.marker([mx.lat, mx.lon], {
      icon: L.divIcon({ className: 'tc-star', iconSize: [0, 0], html: `<span><svg viewBox="0 0 24 24" width="18" height="18"><path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z" fill="#ffd60a" stroke="#1c1300" stroke-width="1.4" stroke-linejoin="round"/></svg><b>${val}</b></span>` }),
      interactive: false, keyboard: false, zIndexOffset: 2000,
    }).addTo(m);
    /* never half under the buttons, the dock or a tap's answer: it comes back when the map is moved */
    const clear = () => {
      const tag = starMarker.current?.getElement()?.firstElementChild, a = tag?.getBoundingClientRect(), root = m.getContainer().parentElement;
      if (a) tag.style.visibility = [...(root?.querySelectorAll('.tc-top button, .tc-top .tc-chip, .tc-dock, .tc-card') || [])].some((el) => { const b = el.getBoundingClientRect(); return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom; }) ? 'hidden' : '';
    };
    clear(); m.on('moveend', clear);
    return () => m.off('moveend', clear);
  }, [onShow, starOn, engine, probe]); // eslint-disable-line react-hooks/exhaustive-deps

  /* the strikes over it: those of the time the map is for (a day, or so long either side of a time as its map speaks for: of a run
     made every hour half an hour, and nothing from before it was made), the last hour's, or today's */
  const frameAt = leadNow == null ? null : hours.find((h) => h.lead === leadNow)?.valid || null;
  const hyperNow = isHyper ? hyperAt?.at : null, reach = engine === 'nova' && nova ? reachOf(nova) : 90, before = engine === 'nova' && isHourly(nova) && leadNow === 0 ? 0 : reach;
  const mapTime = useMemo(() => (hyperNow ? { from: hyperNow - 450e3, to: hyperNow + 450e3 } : !day ? null : frameAt ? { from: Date.parse(frameAt) - before * 60e3, to: Date.parse(frameAt) + reach * 60e3 } : { day: day.date }), [day?.date, frameAt, hyperNow, reach, before]); // eslint-disable-line react-hooks/exhaustive-deps
  const canStrike = engine !== 'frost';
  const strikes = useStormStrikes({ on: strikesOn && active && canStrike, span: strikeSpan, map: mapTime, region: AREAS[areaNow].strikes });
  useStrikeLayer(mapRef, strikes);
  const strikeText = strikeWords(strikes, strikeSpan);

  /* a tap: what the map says there. The risk is told with the two chances it is made of */
  useEffect(() => { setProbe(null); }, [engine, areaNow]);
  const [here, setHere] = useState(null);                // { key, p, s }: the two chances where the map was tapped
  const hereKey = probe && engine === 'nova' && nova && day && novaHazard === 'risk' ? `${runKey(nova)}|${day.date}|${leadNow ?? 'day'}|${probe.lat}|${probe.lon}` : '';
  useEffect(() => {
    if (!hereKey) return undefined;
    let alive = true;
    chancesOf(nova, leadNow == null ? { day: day.date } : { lead: leadNow })
      .then(([p, s]) => { if (alive) setHere({ key: hereKey, p: novaAt(p, nova.grid, probe.lat, probe.lon), s: s ? novaAt(s, nova.grid, probe.lat, probe.lon) : 0 }); })
      .catch(() => { if (alive) setHere({ key: hereKey, p: NaN, s: 0 }); });
    return () => { alive = false; };
  }, [hereKey]); // eslint-disable-line react-hooks/exhaustive-deps
  /* three: on the map of an hour, what turns its chance into that of the three hours round it, by which its risk is told */
  const riskWords = (p, s, three = null) => {
    const q = three && p > 0 ? three(p) : p, t = q === p ? s || 0 : Math.min(1, ((s || 0) * q) / p), lv = levelOfChances(q * 100, t * 100);
    const more = !three ? (t >= 0.005 ? `Lightning ${pct(q)}, severe storms ${pct(t)}` : `Lightning ${pct(q)}`)
      : `Lightning ${pct(p)} in the hour, ${pct(q)} in three hours${t >= 0.005 ? `. Severe storms ${pct(t)} in three hours` : ''}`;
    return { colour: lv?.colour, text: lv ? `${lv.word} risk` : 'No risk', more };
  };
  const rgbText = (c) => (c ? `rgb(${c.join(',')})` : null);
  const colourIn = (look, v) => { const k = Math.min(look.colours.length, Math.floor(look.place(v) + 1e-6)); return k >= 1 ? rgbText(look.colours[k - 1]) : null; };
  const answer = (() => {
    if (!probe) return null;
    if (engine === 'v3' && v3) {
      const v = v3.at(probe.lat, probe.lon, dayI, v3Hazard), lv = levelOfRisk(V3_LOOK.place(v));
      return Number.isFinite(v) ? { colour: lv?.colour, text: lv ? `${lv.word} risk` : 'No risk', more: `A score of ${Math.round(v)} out of 100` } : { text: 'Off this map' };
    }
    if (engine === 'frost' && onShow?.snow) {
      const v = valueAt(onShow.snow, probe.lat, probe.lon);
      return v == null ? { text: SNOW_LAYERS[snowLayer].air || SNOW_LAYERS[snowLayer].bare ? 'Nothing here' : 'Tap on land' } : { colour: rgbText(colourOf(snowLayer, v, !isDark)), text: snowText(snowLayer, v), land: true };
    }
    if (engine === 'nova' && onShow?.raw) {
      const v = novaAt(onShow.raw, onShow.grid, probe.lat, probe.lon);
      if (!Number.isFinite(v)) return { text: 'Off this map' };
      if (novaHazard !== 'risk') return { colour: colourIn(lookOfChance(novaHazard), v), text: pct(v), more: about(engine, novaHazard) };
      if (here?.key !== hereKey) return { text: 'Reading…' };
      return Number.isFinite(here.p) ? riskWords(here.p, here.s, isHourly(nova) && leadNow != null ? threeHours(nova.chance.three, leadNow === 0) : null) : { text: 'Off this map' };
    }
    if (isHyper && hyperPlace) {
      const base = { text: hyperPlace.off ? 'Off this map' : hyperPlace.error ? 'This place could not be read' : placeWords(hyperPlace), bars: hyperPlace.t ? hyperPlace : null };
      if (hyperShown === 'rain' || !hyperHere || !base.bars) return base;
      const w = hyperShown === 'risk' ? riskWords(hyperHere.p, hyperHere.s) : { colour: colourIn(lookOfChance(hyperShown), hyperHere.v), text: `${hyperChoices.find((l) => l.id === hyperShown).name}: ${pct(hyperHere.v)}` };
      return { ...w, more: `${w.more ? `${w.more}. ` : ''}${base.text}`, bars: base.bars };
    }
    return isHyper && hyper.run ? { text: 'Reading…' } : null;
  })();
  const probeMarker = useRef(null);
  useEffect(() => {
    const m = mapRef.current;
    if (probeMarker.current) { probeMarker.current.remove(); probeMarker.current = null; }
    if (!m || !probe) return;
    probeMarker.current = L.marker([probe.lat, probe.lon], { icon: L.divIcon({ className: 'tc-pin', iconSize: [16, 16], html: '<i></i>' }), interactive: false, keyboard: false }).addTo(m);
  }, [probe]);
  /* a place low on the map would lie under its own card: the map moves up a little */
  const answered = !!answer;
  useEffect(() => {
    const m = mapRef.current, c = card.current?.getBoundingClientRect(), r = mapEl.current?.getBoundingClientRect();
    if (!m || !probe || !c || !r) return;
    const under = m.latLngToContainerPoint([probe.lat, probe.lon]).y - (c.top - r.top - 26);
    if (under > 0) { view.current.moved = true; m.panBy([0, under], { duration: 0.3 }); }
  }, [probe, answered, !!answer?.bars]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── in words ── */
  const model = MODELS.find((m) => m.id === engine), itsAreas = AREAS_OF[engine];
  const [maps, map, setMap] = { v3: [V3_HAZARDS, v3Hazard, setV3Hazard], nova: [novaChoices, novaHazard, setNovaHazard], hyper: [hyperChoices, hyperShown, setHyperLayer], frost: [snowGroups.flatMap(([, l]) => l), snowLayer, setSnowLayer] }[engine];
  const mapName = maps.find((h) => h.id === map)?.name || '';
  const mapButton = (h) => <button key={h.id} type="button" role="radio" aria-checked={h.id === map} className={`tc-map-pick${h.id === map ? ' is-on' : ''}`} onClick={() => { setMap(h.id); closeAll(); }}><span>{h.name}</span>{h.id === map && <Check aria-hidden="true" />}</button>;
  const whenText = isHyper ? (hyperAt ? `${hyperAt.day} ${hyperAt.time}` : '') : !day ? '' : `${dayLong(day.date)}${engine === 'v3' ? '' : leadNow == null ? ', all day' : `, ${hours.find((h) => h.lead === leadNow)?.text || ''}`}`;
  const modelName = `${model.name}${areaNow === 'uk' ? '' : ` ${AREAS[areaNow].name}`}`;
  /* the run on show: the last one made, unless an earlier one is picked */
  const runAt = isHyper ? hyper.run?.init_utc : engine === 'v3' ? v3?.run : engine === 'frost' ? snowRun?.run : nova?.init_utc;
  const past = engine === 'nova' ? !!oldId && !!novaRun && novaRun === olds[oldId] : engine === 'frost' ? snowOld : !!picked[engine];
  const runWords = !runAt ? '' : Date.now() - Date.parse(runAt) < 864e5 ? `${hourOf(runAt)} run` : `Run of ${runWhen(runAt)}`;
  const error = isHyper ? hyper.error || hyperMap.error || (hyper.run && !hyperMap.map && hyperShown === 'rain' && 'This browser cannot draw the moving map') : engine === 'frost' ? (frostLocked && !authLoading ? 'locked' : err.frost || (!snowRun && (snow.error || (snow.runs && 'The first MWUK FROST run is on its way')))) : err[engine];
  const loading = !error && (isHyper ? !hyper.run : engine === 'v3' ? !v3 : engine === 'frost' ? !snowRun : !nova);
  /* the key: the levels, the chances in per cent, or the snow's and the rain's own steps */
  const look = isHyper ? hyperMap.look : engine === 'frost' ? { key: keyOf(snowLayer, !isDark), unit: unitOf(snowLayer) } : engine === 'v3' ? V3_LOOK : lookOfChance(novaHazard);
  const keyItems = look.key, working = isHyper ? !!hyper.run && hyperMap.busy : busy;
  const runOld = engine === 'nova' && !!nova && !meansDay(nova);
  const canSave = !saving && (isHyper ? !!hyper.run && !hyperMap.busy : !!onShow) && !(strikesOn && canStrike && !strikes);

  /* ── the map as a picture: as it is on screen, with the place names, a title and the key ── */
  const saveMap = async () => {
    const box = mapEl.current?.getBoundingClientRect();
    if (!box || saving) return;
    setSaving(true);
    try {
      const S = Math.min(2, window.devicePixelRatio || 1), W = Math.round(box.width * S), H = Math.round(box.height * S);
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const ctx = cv.getContext('2d');
      ctx.fillStyle = isDark ? '#222327' : '#d0cfd3'; ctx.fillRect(0, 0, W, H);
      const place = (el) => { const r = el.getBoundingClientRect(); return [(r.left - box.left) * S, (r.top - box.top) * S, r.width * S, r.height * S]; };
      const draw = (img) => {
        if (!img.complete || !img.naturalWidth) return;
        ctx.globalAlpha = Number(getComputedStyle(img).opacity) || 1;
        try { ctx.drawImage(img, ...place(img)); } catch { /* not drawable */ }
        ctx.globalAlpha = 1;
      };
      mapEl.current.querySelectorAll('.leaflet-tile-pane img.leaflet-tile').forEach(draw);
      mapEl.current.querySelectorAll('canvas.outlook-gl, canvas.rain-gl, canvas.sx-strikes').forEach((c) => { if (c.width) ctx.drawImage(c, ...place(c)); });
      mapEl.current.querySelectorAll('.leaflet-labels-pane img.leaflet-tile').forEach(draw);
      /* the title along the top and the key along the foot, each outlined on only a trace of a fade (22 Dec 2026) */
      const write = (t, x, y) => { ctx.save(); ctx.lineJoin = 'round'; ctx.lineWidth = 3.4 * S; ctx.strokeStyle = isDark ? 'rgba(6,10,20,0.85)' : 'rgba(255,255,255,0.9)'; ctx.strokeText(t, x, y); ctx.restore(); ctx.fillText(t, x, y); };
      const ink = isDark ? '#fff' : '#0b1220', air = isDark ? '6,10,20' : '236,242,249', face = '-apple-system, BlinkMacSystemFont, Inter, sans-serif';
      let g = ctx.createLinearGradient(0, 0, 0, 120 * S);
      g.addColorStop(0, `rgba(${air},0.4)`); g.addColorStop(1, `rgba(${air},0)`);
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, 120 * S);
      ctx.fillStyle = ink; ctx.font = `800 ${26 * S}px ${face}`;
      write(modelName, 16 * S, 40 * S);
      ctx.font = `600 ${14 * S}px ${face}`;
      write(`${mapName} · ${whenText}`, 16 * S, 62 * S);
      ctx.globalAlpha = 0.85; write(`Run made ${new Date(runAt).toLocaleString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', weekday: 'short', day: 'numeric', month: 'short' })} · MyWeatherUK`, 16 * S, 82 * S); ctx.globalAlpha = 1;
      g = ctx.createLinearGradient(0, H - 70 * S, 0, H);
      g.addColorStop(0, `rgba(${air},0)`); g.addColorStop(1, `rgba(${air},0.35)`);
      ctx.fillStyle = g; ctx.fillRect(0, H - 70 * S, W, 70 * S);
      /* the key as it is on the screen: a colour a step, its words under it */
      const named = !keyItems.some((k) => /\d/.test(k.label)), left = 16 * S, wide = W - 2 * left - (look.unit ? 40 * S : 0), one = Math.min(wide / keyItems.length, 84 * S);
      ctx.font = `700 ${11 * S}px ${face}`;
      keyItems.forEach((k, i) => {
        const x = left + i * one;
        ctx.fillStyle = `rgb(${k.rgb.join(',')})`; ctx.fillRect(x, H - 38 * S, one - 2 * S, 8 * S);
        ctx.fillStyle = ink; ctx.textAlign = named ? 'center' : 'left'; write(k.label, named ? x + one / 2 : x, H - 16 * S);
      });
      ctx.textAlign = 'left';
      if (look.unit) write(look.unit, left + keyItems.length * one + 6 * S, H - 30 * S);
      if (strikes?.t.length) write(`Lightning: ${strikeText.count} ${strikeText.when}`, left, H - 48 * S);         // on a line of its own, over the key
      const blob = await new Promise((ok) => cv.toBlob(ok, 'image/png'));
      if (!blob) throw new Error('The map could not be saved');
      const name = `tcm-${engine}${areaNow === 'uk' ? '' : `-${areaNow}`}-${map}-${isHyper ? `${whenText.replace(/\W+/g, '-').toLowerCase()}` : day?.date || 'map'}.png`;
      const file = new File([blob], name, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: `${modelName}: ${mapName}` }).catch(() => {});
      else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
    } catch (e) {
      setErr((x) => ({ ...x, [engine]: e.message || 'The map could not be saved' }));
    } finally { setSaving(false); }
  };

  /* ── the hours: a slider you can drag, one step a frame ── */
  const track = useRef(null);
  const hourIdx = leadNow == null ? -1 : hours.findIndex((h) => h.lead === leadNow);
  const along = (i) => (hours.length < 2 ? 0 : (i / (hours.length - 1)) * 100), risky = engine === 'nova' && hours.length > 1;
  const goHour = (i) => { setDate(day.key); setHour(hours[i].t); };
  const pickHour = (x) => {
    const r = track.current.getBoundingClientRect(), n = hours.length;
    if (!n) return;
    const i = Math.max(0, Math.min(n - 1, Math.round(((x - r.left) / r.width) * (n - 1))));
    goHour(i);
  };
  const dayRisk = (d) => {
    if (engine !== 'frost') { const lv = d.level >= 1 ? RISKS[d.level - 1] : null; return { colour: lv?.colour, words: d.level == null ? '' : lv ? `${lv.word} thunderstorm risk somewhere` : 'No thunderstorm risk' }; }
    const pk = peaks[d.date], lv = pk && snowRiskLevel(pk.risk);
    return { colour: lv?.colour, words: !pk ? 'reading its risk' : lv ? `${lv.name} snow risk somewhere` : pk.spot ? 'No wider snow risk' : 'No snow risk' };
  };
  const many = days.length > 6;

  return (
    /* touches are not stopped here: the map follows a pinch from the document (Leaflet's TouchZoom listens there),
       and stopping them on the way left two fingers doing nothing (17 Nov 2026, the user: "zoom in and out with my
       fingers on the radar and on TCM") */
    <div ref={rootRef} className={`tc${isDark ? '' : ' is-light'}`} style={{ '--tc-top': `${topOffset}px` }}>
      <div ref={mapEl} className="tc-map" aria-label={`Map of ${modelName}: ${mapName}`} />
      <h1 className="sr-only">TCM & MWUK</h1>

      <div className="tc-top">
        <button type="button" className="tc-cap lq" onClick={() => setChoosing(true)} aria-haspopup="dialog" aria-expanded={choosing} title="What to show">
          <span className="tc-cap-words">
            <span><b>{model.name}</b>{itsAreas && <em>{AREAS[areaNow].name}</em>}</span>
            <small><span>{mapName}</span>{runWords && !past && <><i aria-hidden="true">·</i><span>{runWords}</span></>}</small>
          </span>
          <ChevronDown aria-hidden="true" />
        </button>
        {canStrike && (
          <button type="button" className={`lq lq-btn is-round${strikesOn ? ' is-on' : ''}`} aria-pressed={strikesOn} onClick={() => setStrikesOn((v) => !v)} aria-label="Show lightning strikes on the map" title="Lightning strikes"><Zap /></button>
        )}
        {/* under it: an earlier run, with the way back to the latest; and how many strikes there are */}
        <div className="tc-chips">
          {past && <span className="tc-chip is-past lq"><button type="button" onClick={() => openSheet('runs')} aria-haspopup="dialog">{`Earlier run: ${runWhen(runAt)}`}</button><button type="button" onClick={() => pickRun(null)} aria-label="Back to the latest run"><X aria-hidden="true" /></button></span>}
          {strikesOn && canStrike && <button type="button" className="tc-chip lq" onClick={() => setChoosing(true)} role="status"><Zap aria-hidden="true" /><b>{strikeText.count}</b>{strikeText.when && <span>{strikeText.when}</span>}</button>}
          {blankWords && !busy && <span className="tc-chip is-word lq" role="status">{blankWords}</span>}
        </div>
      </div>

      {/* the run picked was not made for this area too: a passing word, and its latest on show */}
      {engine === 'nova' && nova && olds[askedId]?.error && (
        <div key={askedId} className="tc-note lq is-passing" role="status">{`There is no run for ${AREAS[areaNow].said || AREAS[areaNow].name} from ${runWhen(picked.nova)}. This is its latest.`}</div>
      )}
      {engine === 'nova' && nova && !reachesArea(nova.grid, areaNow) && (
        <div key={`${nova.run_id}|${areaNow}`} className="tc-note lq is-passing" role="status">This run’s map ends at the Mediterranean coast. Newer runs reach all of North Africa.</div>
      )}
      {past && runOld && (
        <div key={nova.run_id} className="tc-note lq is-passing" role="status">Made before 23 December 2026: its chances read lower than those of newer runs.</div>
      )}
      {(loading || error) && (
        <div className="tc-note lq" role="status">
          {error === 'locked'
            ? <><Lock />{`${modelName} needs a free account.`} <Link to={signInHref(model.path)}>Sign in</Link></>
            : error ? <>{error}</> : <><Loader2 className="animate-spin" />{`Loading ${modelName}…`}</>}
        </div>
      )}

      {/* what a tap found */}
      {probe && answer && (
        <div ref={card} className="tc-card lq" role="status">
          <i style={{ background: answer.colour || 'transparent' }} className={answer.colour ? '' : 'is-none'} />
          <div><b>{answer.text}</b>{answer.more && <small>{answer.more}</small>}</div>
          {answer.land && <button type="button" className="tc-card-go" onClick={() => openSheet({ lat: probe.lat, lon: probe.lon })}>Ten days<ChevronRight /></button>}
          <button type="button" className="tc-card-x" onClick={() => setProbe(null)} aria-label="Close"><X /></button>
          {answer.bars && <PlaceBars d={answer.bars} />}
        </div>
      )}

      {/* the dock: the key, the days with a lens sliding between them, and the hours as a slider; Hyper-Short's player */}
      <div ref={dock} className={`tc-dock lq${working ? ' is-busy' : ''}`}>
        <Key items={keyItems} unit={look.unit} onPress={() => openSheet('key')} />
        {isHyper ? (
          <div className="tc-player">
            <PlayButton playing={playing} setPlaying={setPlaying} />
            <div className="tc-player-main">
              <div className="tc-player-line"><b>{hyperAt?.time || '--:--'}</b><span>{hyperAt ? `${hyperAt.day}, ${hyperAt.rel}` : ''}</span><em>{hyperAt ? (hyperAt.seen ? 'Radar' : 'Forecast') : ''}</em></div>
              <HyperTrack clock={clock} moments={hyper.moments} words={hyperAt} onGrab={() => setPlaying(false)} />
            </div>
          </div>
        ) : (
          <>
            <div className={`tc-days${many ? ' is-many' : ''}`} role="tablist" aria-label="Day" style={{ '--tc-n': Math.max(1, days.length), '--tc-at': days.length ? `${(dayI / days.length) * 100}%` : '0%' }}>
              {days.length > 0 && <span className="tc-days-lens" aria-hidden="true" />}
              {days.map((d, i) => {
                const r = dayRisk(d), noon = new Date(`${d.date}T12:00:00Z`), num = Number(d.date.slice(8)), word = dayWord(d.date);
                return (
                  <button key={d.key} type="button" role="tab" aria-selected={i === dayI} className={`tc-day${i === dayI ? ' is-on' : ''}`} onClick={() => pickDay(d)} aria-label={`${longDay(d.date)}${r.words ? `: ${r.words}` : ''}`}>
                    {many ? <><small>{noon.toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short' })}</small>{num}</> : <span data-tight>{word === 'Today' ? word : `${word} ${num}`}</span>}
                    <i style={{ background: r.colour }} />
                  </button>
                );
              })}
            </div>
            {hours.length > 0 && (
              <div className="tc-time">
                {allDay && (
                  <button type="button" className={`tc-allday${leadNow == null ? ' is-on' : ''}`} aria-pressed={leadNow == null} onClick={() => setHour(null)}>All day</button>
                )}
                <div ref={track} className={`tc-track${leadNow == null ? ' is-idle' : ''}`} role="slider" tabIndex={0} aria-label="Time"
                  aria-valuemin={0} aria-valuemax={hours.length - 1} aria-valuenow={Math.max(0, hourIdx)}
                  aria-valuetext={leadNow == null ? 'All day' : `${hours[Math.max(0, hourIdx)]?.text}${risky ? `: ${hours[hourIdx]?.level >= 1 ? `${RISKS[hours[hourIdx].level - 1].word} risk` : 'No risk'}` : ''}`}
                  onPointerDown={(e) => { scrub.current = e.pointerId; try { track.current.setPointerCapture(e.pointerId); } catch { /* fine */ } pickHour(e.clientX); }}
                  onPointerMove={(e) => { if (scrub.current === e.pointerId) pickHour(e.clientX); }}
                  onPointerUp={() => { scrub.current = null; }} onPointerCancel={() => { scrub.current = null; }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowLeft' && hourIdx > 0) goHour(hourIdx - 1);
                    if (e.key === 'ArrowRight') goHour(Math.min(hours.length - 1, hourIdx + 1));
                  }}
                  style={{ '--tc-pos': `${along(Math.max(0, hourIdx))}%` }}>
                  {/* TCM NOVA's: each time's piece of it in the colour of its risk; the snow model's: a dot a time */}
                  <div className={`tc-rail${risky ? ' is-risk' : ''}`}>
                    {risky ? <div className="tc-rail-risk">{hours.map((h, i) => <i key={h.lead} style={{ left: `${along(i - 0.5)}%`, width: `${along(1)}%`, background: h.level >= 1 ? RISKS[h.level - 1].colour : undefined }} />)}</div>
                      : hours.map((h, i) => <i key={h.lead} style={{ left: `${along(i)}%` }} />)}
                    {leadNow != null && <span className="tc-thumb" />}
                  </div>
                  <div className="tc-ticks" aria-hidden="true">
                    {ticks.filter((i) => hourIdx < 0 || (i !== hourIdx && Math.abs(along(i) - along(hourIdx)) >= 13)).map((i) => <span key={hours[i].lead} style={{ left: `${along(i)}%` }}>{hours[i].text.slice(0, 2)}</span>)}
                    {hourIdx >= 0 && <span className="is-on" style={{ left: `clamp(9px, ${along(hourIdx)}%, calc(100% - 9px))` }}>{hours[hourIdx].text}</span>}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* every choice in one place. A model, an area or a map picked closes it: there it is */}
      {choosing && (
        <Choices light={!isDark} onClose={closeAll}>
          <Group name="Model">
            <div className="tc-tiles" role="radiogroup" aria-label="Model">
              {MODELS.map((m) => <button key={m.id} type="button" role="radio" aria-checked={engine === m.id} className={`tc-tile${engine === m.id ? ' is-on' : ''}`} onClick={() => pickModel(m)}><b>{m.name}</b><small>{m.what}</small></button>)}
            </div>
          </Group>
          {itsAreas && <Group name="Area"><Pick label="Area" items={itsAreas.map((a) => ({ id: a.id, name: a.short || a.name }))} value={areaNow} onPick={(a) => { setArea(a); closeAll(); }} /></Group>}
          <Group name="Map">
            <div className="tc-maps" role="radiogroup" aria-label="Map">
              {(engine === 'frost' ? snowGroups[0]?.[1] || [] : maps).map(mapButton)}
            </div>
            {/* the snow model's other maps, folded away until they are wanted */}
            {engine === 'frost' && snowGroups.length > 1 && (
              <details className="tc-more" open={!snowGroups[0][1].some((h) => h.id === map)}>
                <summary><span>More maps<small>What falls, and why: cold, moisture, lift, wind</small></span><ChevronDown aria-hidden="true" /></summary>
                {snowGroups.slice(1).map(([name, list]) => <div key={name}><h4>{name}</h4><div className="tc-maps" role="radiogroup" aria-label={name}>{list.map(mapButton)}</div></div>)}
              </details>
            )}
          </Group>
          {!(isHyper && hyperShown === 'rain') && (
            <Group name="Style">
              <Pick label="Style" items={STYLES} value={style} onPick={setStyle} />
              <p className="tc-hint">{STYLES.find((s) => s.id === style).note}</p>
            </Group>
          )}
          <Group name="On the map">
            <div className="tc-rows">
              {canStrike && (
                <>
                  <Row icon={Zap} name="Lightning strikes" note={strikesOn ? `${strikeText.count} ${strikeText.when}`.trim() : null}><button type="button" role="switch" aria-checked={strikesOn} aria-label="Show lightning strikes on the map" className="lq-switch" onClick={() => setStrikesOn((v) => !v)} /></Row>
                  {strikesOn && <div className="tc-row-under"><Pick label="Which strikes" items={SPANS} value={strikeSpan} onPick={setStrikeSpan} /></div>}
                </>
              )}
              {isHyper ? hyper.run?.storms && <Row icon={Route} name="Storm tracks"><button type="button" role="switch" aria-checked={tracksOn} aria-label="Show where each storm is heading" className="lq-switch" onClick={() => setTracksOn((v) => !v)} /></Row>
                : <Row icon={Star} name="Highest risk"><button type="button" role="switch" aria-checked={starOn} aria-label="Mark the highest risk with a star" className="lq-switch" onClick={() => setStarOn((v) => !v)} /></Row>}
            </div>
          </Group>
          <Group name="More">
            <div className="tc-rows">
              {runAt && <Row icon={History} name="Model run" note={`${past ? 'Earlier run' : 'Latest run'}: ${runWhen(runAt)}`} onClick={() => openSheet('runs')} />}
              <Row icon={Timer} name="Run status" note="When the next run is finished, and how long each takes" onClick={() => openSheet('status')} />
              <Row icon={Info} name="What the colours mean" onClick={() => openSheet('key')} />
              {engine === 'frost' && <Row icon={MapPin} name="Snow by place" onClick={() => openSheet('places')} />}
              {(isHyper || engine === 'frost') && <Row icon={Info} name="How it works" onClick={() => openSheet(isHyper ? 'hyper' : 'how')} />}
              {(engine === 'nova' || isHyper) && <Row icon={SlidersHorizontal} name="Nightly calibration" note="What last night changed, and whether it helps" onClick={() => openSheet('nightly')} />}
              <Row icon={saving ? Loader2 : Download} name="Save this map" onClick={() => { closeAll(); saveMap(); }} disabled={!canSave} />
              {areaNow !== 'nafrica' && (
                <Row icon={engine === 'frost' ? CloudSnow : CloudLightning} name={engine === 'frost' ? 'Snow Outlook' : 'Thunderstorm Outlook'} note="Our forecast for the next three days"
                  onClick={() => leaveTo(`/${engine === 'frost' ? 'SnowOutlook' : 'TCMOutlook'}${areaNow === 'uk' ? '' : '?area=europe'}`)} />
              )}
            </div>
          </Group>
        </Choices>
      )}

      {sheet === 'runs' && (
        <Sheet title="Model runs" sub={modelName} light={!isDark} onClose={closeAll}>
          {choices.runs ? <RunList runs={choices.runs} value={past ? (engine === 'nova' ? choices.runs.find((r) => r.at === picked.nova)?.id ?? oldId : isHyper ? hyper.run?.run_id : picked[engine]) : null} onPick={pickRun} older={engine === 'nova' || isHyper ? older : null} />
            : <p className="rl-none">{choices.error || <><Loader2 className="animate-spin" />Loading…</>}</p>}
        </Sheet>
      )}
      {sheet === 'key' && <Sheet title={mapName} sub={modelName} light={!isDark} onClose={closeAll}><KeyWords engine={engine} layer={map} run={isHyper ? hyper.run : nova} items={keyItems} /></Sheet>}
      {spot && <Sheet title={pickTitle(spot)} sub={pickSub(spot)} light={!isDark} onClose={closeAll}><PointBody pick={spot} point={spotPoint} europe={areaNow === 'europe'} /></Sheet>}
      {sheet === 'places' && <Sheet title="Snow by place" sub={`MWUK FROST · ${past ? 'Earlier run' : 'Latest run'}: ${runWhen(runAt)}`} light={!isDark} onClose={closeAll}><PlacesList rows={places} onPick={setSheet} /></Sheet>}
      {sheet === 'hyper' && <Sheet title="How Hyper-Short works" sub="TCM Hyper-Short · the next 24 hours" light={!isDark} onClose={closeAll}><HyperHow run={hyper.run} /></Sheet>}
      {sheet === 'nightly' && <Sheet title="Nightly calibration" sub="TCM NOVA" light={!isDark} onClose={closeAll}><NightlyCalibration product={isHyper ? 'hyper' : areaNow === 'uk' ? 'main' : 'europe'} heading={false} /></Sheet>}
      {sheet === 'status' && <Sheet title="Run status" sub={modelName} light={!isDark} onClose={closeAll}><RunClock ids={clocksOf(isHyper ? 'hyper' : engine, areaNow === 'uk')} onNew={() => setRound((r) => r + 1)} /></Sheet>}
      {sheet === 'how' && <Sheet title="How MWUK FROST works" sub="MyWeatherUK’s own snow model" light={!isDark} onClose={closeAll}><div className="fr-how"><HowBody run={snowRun} /><h3>What went into this run</h3><SourcesList run={snowRun} /></div></Sheet>}
    </div>
  );
}
