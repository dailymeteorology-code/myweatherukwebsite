/* ════════════════════════════════════════════════════════════════════════════
   The TCM & MWUK tab on a phone (17 Nov 2026, at the user's request: "make the TCM page significantly more mobile friendly
   and much easier to navigate; the map should be the centre of the whole thing; you shouldn't need to scroll ...
   unlock TCM NOVA for all users ... liquid glass and apple like, something like the Model Data page ... the globe
   removed, UK only ... the load time as fast as possible"; then "load onto TCM NOVA, the high resolution and the
   stroke one, download the chart, the highest risk point with a star, and the day and time selection much better
   and smoother").

   The map fills the screen. "TCM & MWUK" is written on it with what is on show under it and the run it is from, a
   glass switch picks TCM NOVA (to start with), TCM V3 or, since 17 Dec 2026, MWUK FROST, and two glass buttons: Download (the chart as a picture) and Layers (the hazard, the style
   - the outlook's levels with their strokes, or high resolution - and the star on the highest risk). The days are a
   glass strip with a lens that slides between them; NOVA's hours are a slider under them. Each model is one small
   download (lib/tcmApp.js); every field and picture is kept once made, so going back to one is instant.

   MWUK FROST, the snow model, had a page of its own; here it is the same screen with its own layers, its ten days in
   the dock and its frames from components/frost. A tap also opens the spot's ten days, and Layers has snow by place,
   how the model works and its earlier runs. Each model has its address (/TCMFrost, /TCMNova, /TCMHyper, /TCMOutlooks).

   TCM Hyper-Short, the next 24 hours, is the fourth (22 Dec 2026): the rain moves on the map, so its dock has a play
   button and one slider over every moment instead of days (hyperView.jsx).

   A model made for the whole of Europe too (AREA_MODELS) has a second switch under the first: UK & Ireland or Europe
   (22 Dec 2026). Europe is a run of its own, on its own map (lib/stormArea.js).

   Any of a model's runs can be picked (23 Dec 2026, the user: "make it so I can select past models, not only the current
   model"): the line that names the run opens the list (runList.jsx). The day, the hour and the layer on show stay as they are
   when the run, the area or the model is changed, where the other one has them.
   ════════════════════════════════════════════════════════════════════════════ */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import '@/lib/leafletFixes';
import 'leaflet/dist/leaflet.css';
import { Layers, X, Loader2, Lock, Download, Star, Check, CloudLightning, ChevronDown, ChevronRight, Route, Zap } from 'lucide-react';
import { useTheme } from '@/components/ThemeContext';
import { useSectionActive } from '@/components/app/sectionActive';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useMember, signInHref } from '@/components/auth/AccountGate';
import { ACCOUNT_PAGES, apiNeedsAccount } from '@/lib/accountAccess';
import { useBackCloses } from '@/lib/appBack';
import { runWhen } from '@/lib/runWords';
import { snowRiskLevel } from '@/lib/frostKey';
import { LAYERS as SNOW_LAYERS, colourOf, frostField, frostPicture, keyOf, valueAt } from '@/components/frost/frostMap';
import { dayLong as longDay, hourText, runDays, useFrostPeaks, useFrostPlaces, useFrostPoint, useFrostRuns, validOf } from '@/components/frost/frostModel';
import { HowBody, PlacesList, PointBody, Sheet, SourcesList, pickSub, pickTitle } from '@/components/frost/frostParts';
import { HyperHow, HyperTrack, PlaceBars, PlayButton, hyperLayers, placeWords, tracksNow, useHyperClock, useHyperMap, useHyperPlace, useHyperPlay, useHyperRun, useHyperWords, useStormTracks } from '@/components/tcm/hyperView';
import { SPANS, strikeWords } from '@/lib/stormStrikes';
import { useStormStrikes, useStrikeLayer } from '@/components/tcm/strikeOverlay';
import { RunList } from '@/components/tcm/runList';
import { idAt, listRuns, olderRuns, runKey, timeOf } from '@/lib/novaRuns';
import { meansDay } from '@/lib/novaChance';
import { LEVELS, V3_STARTS, NOVA_STARTS, V3_HAZARDS, NOVA_HAZARDS, STYLES, levelOf, listV3, loadV3, loadNova, novaField, novaAt, novaPicture, novaSoften } from '@/lib/tcmApp';
import { AREAS } from '@/lib/stormArea';
import './tcm-screen.css';
import '@/components/app/liquid-glass.css';

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas';
const BASEMAP = {
  dark: [`${ESRI}/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, `${ESRI}/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`],
  light: [`${ESRI}/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}`, `${ESRI}/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}`],
};
const VIEWS = { uk: [[49.9, -10.6], [59.0, 2.0]], europe: AREAS.europe.view };
/* the models with a run for the whole of Europe beside the UK's */
const AREA_MODELS = ['nova'];
const TZ = 'Europe/London';
/* 'Today', 'Tmrw' or the weekday, by the UK's calendar (a run's first day can be yesterday) */
const dayWord = (dateStr) => {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: TZ });
  const tomorrow = new Date(Date.now() + 864e5).toLocaleDateString('en-CA', { timeZone: TZ });
  if (dateStr === today) return 'Today';
  if (dateStr === tomorrow) return 'Tmrw';
  return new Date(`${dateStr}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: TZ, weekday: 'short' });
};
const dayLong = (dateStr) => new Date(`${dateStr}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' });
const hourOf = (iso) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
/* the models: each has its address, so a link, a notification or Back lands on the right one */
const MODELS = [
  { id: 'nova', name: 'TCM NOVA', path: '/TCMNova' },
  { id: 'hyper', name: 'Hyper-Short', path: '/TCMHyper' },
  { id: 'v3', name: 'TCM V3', path: '/TCMOutlooks' },
  { id: 'frost', name: 'MWUK FROST', path: '/TCMFrost' },
];
const modelAt = (pathname) => (/^\/tcmfrost\/?$/i.test(pathname) ? 'frost' : /^\/tcmhyper\/?$/i.test(pathname) ? 'hyper' : /^\/tcm(nova|v5)\/?$/i.test(pathname) ? 'nova' : null);
const SNOW = Object.entries(SNOW_LAYERS).map(([id, l]) => ({ id, name: l.label }));
/* does a model ask for an account? (none since 9 Dec 2026: lib/accountAccess.js) */
const needsAccount = (id) => (id === 'nova' ? apiNeedsAccount('/api/nova/main/latest') : id === 'hyper' ? apiNeedsAccount('/api/nova/hyper/latest') : id === 'frost' && (!!ACCOUNT_PAGES.tcmfrost || apiNeedsAccount('/api/frost/runs')));
/* keep the last `n` of what a Map holds: maps of run after run add up */
const trim = (map, n, drop = null) => { for (const [k, v] of [...map].slice(0, Math.max(0, map.size - n))) { map.delete(k); drop?.(v); } };
const PREF = 'mwuk_tcm_app';
const readPref = () => { try { return JSON.parse(localStorage.getItem(PREF) || '{}') || {}; } catch { return {}; } };

export default function TCMScreen() {
  const { isDark } = useTheme();
  const active = useSectionActive();
  const pref = useMemo(readPref, []);
  /* TCM NOVA to start with, every time (17 Nov 2026, at the user's request), for signed-in visitors; anyone else
     starts on TCM V3, the one TCM model open to everyone (3 Dec 2026, lib/accountAccess.js) */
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
  const pickModel = (m) => { chose.current = true; setEngine(m.id); navigate(m.path, { replace: true }); };
  /* (9 Dec 2026: TCM NOVA is open to everyone again, so this only acts if lib/accountAccess.js locks it once more) */
  useEffect(() => { if (needsAccount('nova') && !authLoading && !member && !chose.current) setEngine('v3'); }, [authLoading, member]);
  /* the area: the one the address asks for (?area=europe), or the one last looked at */
  const [area, setArea] = useState(() => { const a = new URLSearchParams(search).get('area'); return AREAS[a] ? a : AREAS[pref.area] ? pref.area : 'uk'; });
  useEffect(() => { const a = new URLSearchParams(search).get('area'); if (AREAS[a]) setArea(a); }, [search, visit]);
  const areaNow = AREA_MODELS.includes(engine) ? area : 'uk';
  const product = areaNow === 'europe' ? 'europe' : 'main';
  const [v3Hazard, setV3Hazard] = useState(pref.v3Hazard || 'thunderstorm');
  const [novaPick, setNovaHazard] = useState(pref.novaHazard || 'p_thunder');
  const [snowLayer, setSnowLayer] = useState(SNOW_LAYERS[pref.snowLayer] ? pref.snowLayer : 'risk');
  const [hyperLayer, setHyperLayer] = useState(pref.hyperLayer || 'rain');
  const [tracksOn, setTracksOn] = useState(pref.tracks !== false);                                 // Hyper-Short's storm tracks
  const [playing, setPlaying] = useState(false);
  const [style, setStyle] = useState(pref.style === 'hires' ? 'hires' : 'outlook');
  const [starOn, setStarOn] = useState(!!pref.star);
  const [strikesOn, setStrikesOn] = useState(!!pref.strikes);                                       // lightning over the storm models
  const [strikeSpan, setStrikeSpan] = useState(SPANS.some((s) => s.id === pref.strikeSpan) ? pref.strikeSpan : 'today');
  const [layersOpen, setLayersOpen] = useState(false);
  const [date, setDate] = useState(null);                // the day on show ('2026-12-24'); null: today
  const [hour, setHour] = useState(null);                // NOVA and FROST: a time of that day (ms), or null for the whole of it
  /* an earlier run picked, for each model: NOVA's (either area) and Hyper-Short's as the time it was made for, V3's as its key,
     FROST's as its tag; none: the latest is followed */
  const [picked, setPicked] = useState({});
  const [v3s, setV3s] = useState({});                    // TCM V3's runs read so far, by key ('latest': the newest)
  const v3 = v3s[picked.v3 || 'latest'] || null;
  const [novas, setNovas] = useState({});                // TCM NOVA's newest runs: { main, europe }
  const [olds, setOlds] = useState({});                  // and the earlier ones opened, by id: the manifest, or { error }
  const askedId = picked.nova ? idAt(product, picked.nova) : null, oldId = askedId && askedId !== novas[product]?.run_id && !olds[askedId]?.error ? askedId : null;
  const lastNova = useRef(null);                         // while an earlier run is being read, the one on show stays
  const nova = (oldId ? olds[oldId] || (lastNova.current?.product === product ? lastNova.current : null) : novas[product]) || null;
  lastNova.current = nova;
  /* the layers this run has: hail of any size is only made from October to April, supercells only for Europe */
  const novaChoices = useMemo(() => NOVA_HAZARDS.filter((h) => !nova?.fields || h.id in nova.fields), [nova]);
  const novaHazard = novaChoices.some((h) => h.id === novaPick) ? novaPick : 'p_thunder';
  const [err, setErr] = useState({});
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(null);              // what is on the map: { key, max, data, grid }
  const [probe, setProbe] = useState(null);              // a tap: { lat, lon }
  const [saving, setSaving] = useState(false);
  useEffect(() => { try { localStorage.setItem(PREF, JSON.stringify({ area, v3Hazard, novaHazard: novaPick, snowLayer, hyperLayer, tracks: tracksOn, style, star: starOn, strikes: strikesOn, strikeSpan })); } catch { /* blocked */ } }, [area, v3Hazard, novaPick, snowLayer, hyperLayer, tracksOn, style, starOn, strikesOn, strikeSpan]);

  const rootRef = useRef(null), mapEl = useRef(null), mapRef = useRef(null), overlay = useRef(null);
  const view = useRef({ area: areaNow, moved: false, fit: null });          // the area on show, and whether a visitor has moved the map
  /* the screen's height: all of it below whatever sits above, measured while on show */
  const [topOffset, setTopOffset] = useState(0);
  useEffect(() => {
    const measure = () => { const el = rootRef.current; if (el && !el.closest('[data-off]')) setTopOffset(Math.max(0, Math.round(el.getBoundingClientRect().top + window.scrollY))); };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [active]);

  /* the map, made once */
  useEffect(() => {
    const el = mapEl.current;
    const m = L.map(el, { zoomControl: false, attributionControl: true, minZoom: AREAS[view.current.area].minZoom, maxZoom: 10, zoomSnap: 0.25 });
    m.attributionControl.setPrefix(false);
    m.createPane('labels'); m.getPane('labels').style.zIndex = 650; m.getPane('labels').style.pointerEvents = 'none';
    overlay.current = L.imageOverlay('data:image/gif;base64,R0lGODlhAQABAAAAACw=', VIEWS.uk, { opacity: 0, interactive: false, className: 'tc-field' }).addTo(m);
    mapRef.current = m;
    const frame = () => {
      const r = rootRef.current?.getBoundingClientRect();
      const head = (rootRef.current?.querySelector('.tc-area') || rootRef.current?.querySelector('.tc-engine'))?.getBoundingClientRect();
      const dock = rootRef.current?.querySelector('.tc-dock')?.getBoundingClientRect();
      try { m.fitBounds(VIEWS[view.current.area], { animate: false, paddingTopLeft: [4, r && head ? head.bottom - r.top + 2 : 120], paddingBottomRight: [4, r && dock ? r.bottom - dock.top + 4 : 160] }); } catch { /* not laid out */ }
    };
    view.current.fit = frame;
    const mine = () => { view.current.moved = true; };
    ['mousedown', 'touchstart', 'wheel'].forEach((ev) => el.addEventListener(ev, mine, { passive: true }));
    const ro = new ResizeObserver(() => { m.invalidateSize({ animate: false }); if (!view.current.moved) frame(); });
    ro.observe(el);
    requestAnimationFrame(frame);
    m.on('click', (e) => setProbe({ lat: e.latlng.lat, lon: e.latlng.lng }));
    return () => { ro.disconnect(); ['mousedown', 'touchstart', 'wheel'].forEach((ev) => el.removeEventListener(ev, mine)); m.remove(); mapRef.current = null; };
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
  /* the base map (its tiles open to a picture: the downloaded chart draws them) */
  useEffect(() => {
    const m = mapRef.current;
    if (!m) return undefined;
    const [base, labels] = BASEMAP[isDark ? 'dark' : 'light'];
    const t = [
      L.tileLayer(base, { attribution: '© Esri · TCM © MyWeatherUK', crossOrigin: 'anonymous' }).addTo(m),
      L.tileLayer(labels, { pane: 'labels', crossOrigin: 'anonymous' }).addTo(m),
    ];
    return () => t.forEach((x) => x.remove());
  }, [isDark]);

  /* the models: each read once when first wanted, and again every ten minutes while the tab is on show */
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!active) return undefined;
    const t = setInterval(() => { if (document.visibilityState === 'visible') setRound((r) => r + 1); }, 10 * 60e3);
    return () => clearInterval(t);
  }, [active]);
  useEffect(() => {
    if (engine !== 'v3' || (v3 && (picked.v3 || round === v3.round))) return undefined;
    let alive = true;
    loadV3(picked.v3).then((d) => { if (alive) { setV3s((x) => ({ ...x, [picked.v3 || 'latest']: { ...d, round } })); setErr((e) => ({ ...e, v3: null })); } })
      .catch((e) => { if (alive) setErr((x) => ({ ...x, v3: e.message || 'TCM V3 could not be read' })); });
    return () => { alive = false; };
  }, [engine, round, picked.v3]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (engine !== 'nova' || (novas[product] && round === novas[product].round)) return undefined;
    let alive = true;
    loadNova(product).then((m) => { if (alive) { setNovas((x) => ({ ...x, [product]: { ...m, round } })); setErr((e) => ({ ...e, nova: null })); } })
      .catch((e) => { if (alive) setErr((x) => ({ ...x, nova: e.locked ? 'locked' : (e.message || 'TCM NOVA could not be read') })); });
    return () => { alive = false; };
  }, [engine, round, product]); // eslint-disable-line react-hooks/exhaustive-deps
  /* an earlier run of TCM NOVA: where the area has none of that time, its latest stays on show */
  useEffect(() => {
    if (engine !== 'nova' || !oldId || olds[oldId]) return undefined;
    let alive = true;
    loadNova(product, oldId).then((m) => alive && setOlds((x) => ({ ...x, [oldId]: m }))).catch((e) => alive && setOlds((x) => ({ ...x, [oldId]: { error: e.message || 'This run could not be read' } })));
    return () => { alive = false; };
  }, [engine, product, oldId]); // eslint-disable-line react-hooks/exhaustive-deps

  /* MWUK FROST: its runs (the last 48 hours), its ten days and each one's highest risk */
  const frostLocked = needsAccount('frost') && !member;
  const snow = useFrostRuns(active && engine === 'frost' && !frostLocked);
  const snowRun = snow.runs?.length ? snow.runs.find((r) => r.tag === picked.frost) || snow.runs[0] : null;
  const snowOld = !!snowRun && snowRun !== snow.runs[0];
  const snowKey = snowRun ? `${snowRun.tag}|${snowRun.created}` : '';
  const snowDays = useMemo(() => runDays(snowRun, snowOld), [snowKey, snowOld]); // eslint-disable-line react-hooks/exhaustive-deps
  const peaks = useFrostPeaks(engine === 'frost' ? snowRun : null, snowDays);
  const [sheet, setSheet] = useState(null);                  // 'runs', 'places', 'how', 'hyper', or a spot { lat, lon, name? }: its ten days
  const spot = sheet?.lat != null ? sheet : null;
  const spotPoint = useFrostPoint(spot, snowRun);
  const places = useFrostPlaces(snowRun, sheet === 'places');
  const closeSheet = useCallback(() => setSheet(null), []);
  useBackCloses(!!sheet, closeSheet);
  useEffect(() => { setSheet(null); }, [active, engine]);   // the sheet is over the whole app: never left behind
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
  const hyper = useHyperRun(isHyper && active, picked.hyper ? idAt('hyper', picked.hyper) : null);
  const clock = useHyperClock(hyper.moments);
  const hyperAt = useHyperWords(clock, hyper.moments);
  const hyperChoices = useMemo(() => hyperLayers(hyper.run), [hyper.run]);
  const hyperShown = hyperChoices.some((l) => l.id === hyperLayer) ? hyperLayer : 'rain';
  const hyperMap = useHyperMap({ mapRef, on: isHyper, run: hyper.run, moments: hyper.moments, layer: hyperShown, style, clock, playing });
  useHyperPlay({ clock, moments: hyper.moments, playing: playing && isHyper && active, has: hyperMap.has });
  useStormTracks(mapRef, hyper.run, isHyper && tracksOn && tracksNow(hyper.run, hyperAt));
  const hyperPlace = useHyperPlace(isHyper ? hyper.run : null, probe);
  useEffect(() => { if (!isHyper) setPlaying(false); }, [isHyper]);

  /* the days on offer, and the hours in the day on show (NOVA and FROST) */
  /* worked out when the model or the run changes, not at every drawing (each day's name is a date-format call) */
  const days = useMemo(() => (engine === 'hyper' ? [] : engine === 'v3'
    ? (v3?.days || []).map((d) => ({ key: d.date, label: dayWord(d.date), date: d.date }))
    : engine === 'frost' ? snowDays.map((d) => ({ ...d, key: d.date, lead: d.leads }))
    : (nova?.days || []).map((d) => ({ key: d.date, label: dayWord(d.date), date: d.date, lead: d.lead_min || [], fields: d.fields || [] }))), [engine, v3, nova, snowDays]);
  /* the day on show; one this run does not reach: its last, one before it (or no day picked, and the run is over): its first */
  const dayAt = days.findIndex((d) => d.key === (date ?? new Date().toLocaleDateString('en-CA', { timeZone: TZ })));
  const dayI = dayAt >= 0 ? dayAt : date && days.length && date > days[days.length - 1].key ? days.length - 1 : 0;
  const day = days[dayI];
  const pickDay = (d) => { setDate(d.key); setHour(null); };
  const hours = !day ? [] : engine === 'nova' ? day.lead.map((lm) => ({ lead: lm, valid: nova.frames.find((x) => x.lead_min === lm)?.valid })).filter((h) => h.valid).map((h) => ({ ...h, t: Date.parse(h.valid), text: hourOf(h.valid) }))
    : engine === 'frost' ? day.lead.map((l) => ({ lead: l, t: validOf(snowRun, l), text: hourText(snowRun, l, day) })) : [];
  const allDay = engine === 'frost' || (engine === 'nova' && !!day?.fields?.includes(novaHazard));
  /* a time that is not one of the day's: the whole day; NOVA, with no whole-day map for this hazard: the day's first hour */
  const leadNow = engine !== 'v3' && day ? (hours.find((h) => h.t === hour)?.lead ?? (allDay ? null : hours[0]?.lead ?? 0)) : null;

  /* the picture on the map: kept once made (key: everything it depends on) */
  const pics = useRef(new Map()), fields = useRef(new Map());
  const picKey = !day ? null : engine === 'v3'
    ? (v3 ? `v3|${v3.run}|${dayI}|${v3Hazard}|${style}` : null)
    : engine === 'frost' ? `frost|${snowKey}|${day.date}|${leadNow ?? 'day'}|${snowLayer}|${style}|${isDark ? 'dark' : 'light'}`
    : (nova ? `nova|${runKey(nova)}|${day.date}|${leadNow ?? 'day'}|${novaHazard}|${style}` : null);
  useEffect(() => {
    const ov = overlay.current;
    if (!ov || !picKey) return undefined;
    let alive = true;
    const show = (pic) => {
      ov.setBounds(L.latLngBounds(pic.box));
      if (ov._url === pic.url) { ov.setOpacity(0.88); }
      else { ov.once('load', () => { if (alive) ov.setOpacity(0.88); }); ov.setUrl(pic.url); }
      setShown({ key: picKey, max: pic.max, data: pic.data || null, grid: pic.grid || null, snow: pic.snow || null });
    };
    const kept = pics.current.get(picKey);
    if (kept) { show(kept); return undefined; }
    setBusy(true);
    (async () => {
      try {
        let pic;
        if (engine === 'v3') pic = await v3.picture(dayI, v3Hazard, style);
        else if (engine === 'frost') {
          const f = await frostField(snowRun.tag, snowLayer, leadNow == null ? { day } : { lead: leadNow });
          pic = { ...(await frostPicture(f, snowLayer, { style, light: !isDark })), snow: f };
          /* ten days of four layers: the last few dozen pictures are kept, not every one */
          const mine = [...pics.current.keys()].filter((k) => k.startsWith('frost|'));
          for (const k of mine.slice(0, Math.max(0, mine.length - 23))) { const u = pics.current.get(k).url; pics.current.delete(k); if (ov._url !== u) URL.revokeObjectURL(u); }
        }
        else {
          const fk = `${runKey(nova)}|${novaHazard}|${leadNow == null ? `day:${day.date}` : `lead:${leadNow}`}`;
          let data = fields.current.get(fk);
          if (!data) { data = await novaField(nova, novaHazard, leadNow == null ? { day: day.date } : { lead: leadNow }); fields.current.set(fk, data); trim(fields.current, 36); }
          /* how far ahead this picture is (a whole day: the middle of it): the later days are drawn smoother */
          const leadH = (leadNow == null ? day.lead.reduce((x, y) => x + y, 0) / Math.max(1, day.lead.length) : leadNow) / 60;
          pic = { ...(await novaPicture(data, nova.grid, style, novaSoften(leadH, nova.grid))), data, grid: nova.grid };
        }
        if (!alive) return;
        pics.current.set(picKey, pic);
        trim(pics.current, 48, (old) => { if (old.url !== pic.url && ov._url !== old.url) URL.revokeObjectURL(old.url); });
        show(pic);
      } catch (e) {
        if (alive) setErr((x) => ({ ...x, [engine]: e.message || 'The map could not be drawn' }));
      } finally { if (alive) setBusy(false); }
    })();
    return () => { alive = false; };
  }, [picKey]); // eslint-disable-line react-hooks/exhaustive-deps
  /* a model not loaded yet shows nothing of the other's */
  useEffect(() => { if (!picKey) { overlay.current?.setOpacity(0); setShown(null); } }, [picKey]);

  /* the star on the highest risk */
  const starMarker = useRef(null);
  useEffect(() => {
    const m = mapRef.current;
    if (starMarker.current) { starMarker.current.remove(); starMarker.current = null; }
    const mx = shown?.max;
    if (!m || !starOn || !mx || !(mx.v > 0)) return;
    const val = engine === 'v3' ? `${Math.round(mx.v)}/100` : engine === 'frost' ? SNOW_LAYERS[snowLayer].short(mx.v) : `${Math.round(mx.v * 100)}%`;
    starMarker.current = L.marker([mx.lat, mx.lon], {
      icon: L.divIcon({ className: 'tc-star', iconSize: [0, 0], html: `<span><svg viewBox="0 0 24 24" width="18" height="18"><path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z" fill="#ffd60a" stroke="#1c1300" stroke-width="1.4" stroke-linejoin="round"/></svg><b>${val}</b></span>` }),
      interactive: false, keyboard: false, zIndexOffset: 2000,
    }).addTo(m);
  }, [shown, starOn, engine]); // eslint-disable-line react-hooks/exhaustive-deps

  /* the strikes over it: those of the time the map is for (a day, or the hour and a half either side of a frame),
     the last hour's, or today's */
  const frameAt = leadNow == null ? null : hours.find((h) => h.lead === leadNow)?.valid || null;
  const hyperNow = isHyper ? hyperAt?.at : null;
  const mapTime = useMemo(() => (hyperNow ? { from: hyperNow - 450e3, to: hyperNow + 450e3 } : !day ? null : frameAt ? { from: Date.parse(frameAt) - 90 * 60e3, to: Date.parse(frameAt) + 90 * 60e3 } : { day: day.date }), [day?.date, frameAt, hyperNow]); // eslint-disable-line react-hooks/exhaustive-deps
  const strikes = useStormStrikes({ on: strikesOn && active && engine !== 'frost', span: strikeSpan, map: mapTime, region: AREAS[areaNow].strikes });
  useStrikeLayer(mapRef, strikes);
  const strikeText = strikeWords(strikes, strikeSpan);

  /* a tap: the level there */
  useEffect(() => { setProbe(null); }, [engine, areaNow, v3Hazard, novaHazard]);
  const probeText = (() => {
    if (!probe) return null;
    if (engine === 'v3' && v3) {
      const v = v3.at(probe.lat, probe.lon, dayI, v3Hazard);
      const q = levelOf(v, V3_STARTS);
      return { rgb: LEVELS[q]?.rgb, text: q >= 0 ? `${LEVELS[q].name} (${LEVELS[q].code})` : 'No risk', value: `${Math.round(v)}/100` };
    }
    if (engine === 'frost' && shown?.snow) {
      const v = valueAt(shown.snow, probe.lat, probe.lon);
      return v == null ? { text: 'Tap on land', value: '' } : { rgb: colourOf(snowLayer, v, !isDark), text: SNOW_LAYERS[snowLayer].text(v), value: '', land: true };
    }
    if (engine === 'nova' && shown?.data) {
      const v = novaAt(shown.data, shown.grid, probe.lat, probe.lon);
      if (!Number.isFinite(v)) return { text: areaNow === 'europe' ? 'Off this map' : 'Outside NOVA', value: '' };
      const q = levelOf(Math.round(v * 100) / 100, NOVA_STARTS);               // the level of the number that is shown
      return { rgb: LEVELS[q]?.rgb, text: q >= 0 ? `${LEVELS[q].name} (${LEVELS[q].code})` : 'No risk', value: `${Math.round(v * 100)}%` };
    }
    return null;
  })();
  const probeMarker = useRef(null);
  useEffect(() => {
    const m = mapRef.current;
    if (probeMarker.current) { probeMarker.current.remove(); probeMarker.current = null; }
    if (!m || !probe) return;
    probeMarker.current = L.marker([probe.lat, probe.lon], { icon: L.divIcon({ className: 'tc-pin', iconSize: [16, 16], html: '<i></i>' }), interactive: false, keyboard: false }).addTo(m);
  }, [probe]);

  const [hazards, hazard, setHazard] = { v3: [V3_HAZARDS, v3Hazard, setV3Hazard], nova: [novaChoices, novaHazard, setNovaHazard], hyper: [hyperChoices, hyperShown, setHyperLayer], frost: [SNOW, snowLayer, setSnowLayer] }[engine];
  const hazardName = hazards.find((h) => h.id === hazard)?.name || '';
  const whenText = isHyper ? (hyperAt ? `${hyperAt.day} ${hyperAt.time}` : '') : !day ? '' : `${dayLong(day.date)}${engine === 'v3' ? '' : leadNow == null ? ', all day' : `, ${hours.find((h) => h.lead === leadNow)?.text || ''}`}`;
  const modelName = `${MODELS.find((m) => m.id === engine).name}${areaNow === 'europe' ? ' Europe' : ''}`;
  /* the run on show: the last one made, unless an earlier one is picked */
  const runAt = isHyper ? hyper.run?.init_utc : engine === 'v3' ? v3?.run : engine === 'frost' ? snowRun?.run : nova?.init_utc;
  const past = engine === 'nova' ? !!oldId && nova?.run_id === oldId : engine === 'frost' ? snowOld : !!picked[engine];
  const runText = runAt ? `${past ? 'Earlier run' : 'Latest run'}: ${runWhen(runAt)}` : '';
  const error = isHyper ? hyper.error || hyperMap.error || (hyper.run && !hyperMap.map && 'This browser cannot draw the moving map') : engine === 'frost' ? (frostLocked && !authLoading ? 'locked' : err.frost || (!snowRun && (snow.error || (snow.runs && 'The first MWUK FROST run is on its way')))) : err[engine];
  const loading = !error && (isHyper ? !hyper.run : engine === 'v3' ? !v3 : engine === 'frost' ? !snowRun : !nova);
  /* the key: the outlook's levels, or the snow layer's own steps */
  const keyItems = isHyper ? hyperMap.look.key : engine === 'frost' ? keyOf(snowLayer, !isDark) : LEVELS.map((l) => ({ label: l.code, rgb: l.rgb }));
  const keyUnit = isHyper ? hyperMap.look.unit : engine === 'frost' ? SNOW_LAYERS[snowLayer].unit : null;

  /* ── the chart as a picture: the map as it is on screen, the field, the place names, a title and the key ── */
  const downloadChart = async () => {
    const box = mapEl.current?.getBoundingClientRect();
    if (!box || saving) return;
    setSaving(true);
    try {
      /* the risk's own picture first: a chart saved before it had drawn would look like no risk at all */
      await Promise.all([...mapEl.current.querySelectorAll('img.tc-field')].map((i) => i.decode().catch(() => {})));
      const S = Math.min(2, window.devicePixelRatio || 1), W = Math.round(box.width * S), H = Math.round(box.height * S);
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const ctx = cv.getContext('2d');
      ctx.fillStyle = isDark ? '#222327' : '#d0cfd3'; ctx.fillRect(0, 0, W, H);
      const draw = (img, alpha = 1) => {
        if (!img.complete || !img.naturalWidth) return;
        const r = img.getBoundingClientRect();
        ctx.globalAlpha = alpha * (Number(getComputedStyle(img).opacity) || 1);
        try { ctx.drawImage(img, (r.left - box.left) * S, (r.top - box.top) * S, r.width * S, r.height * S); } catch { /* not drawable */ }
        ctx.globalAlpha = 1;
      };
      mapEl.current.querySelectorAll('.leaflet-tile-pane img.leaflet-tile').forEach((i) => draw(i));
      mapEl.current.querySelectorAll('.leaflet-overlay-pane img.tc-field').forEach((i) => draw(i));
      mapEl.current.querySelectorAll('canvas.rain-gl, canvas.sx-strikes').forEach((c) => { const r = c.getBoundingClientRect(); if (c.width) ctx.drawImage(c, (r.left - box.left) * S, (r.top - box.top) * S, r.width * S, r.height * S); });
      mapEl.current.querySelectorAll('.leaflet-labels-pane img.leaflet-tile').forEach((i) => draw(i));
      /* the title along the top and the key along the foot, each outlined on only a trace of a fade (22 Dec 2026) */
      const write = (t, x, y) => { ctx.save(); ctx.lineJoin = 'round'; ctx.lineWidth = 3.4 * S; ctx.strokeStyle = isDark ? 'rgba(6,10,20,0.85)' : 'rgba(255,255,255,0.9)'; ctx.strokeText(t, x, y); ctx.restore(); ctx.fillText(t, x, y); };
      const ink = isDark ? '#fff' : '#0b1220', air = isDark ? '6,10,20' : '236,242,249';
      let g = ctx.createLinearGradient(0, 0, 0, 120 * S);
      g.addColorStop(0, `rgba(${air},0.4)`); g.addColorStop(1, `rgba(${air},0)`);
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, 120 * S);
      ctx.fillStyle = ink; ctx.font = `800 ${26 * S}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
      write(modelName, 16 * S, 40 * S);
      ctx.font = `600 ${14 * S}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
      write(`${hazardName} · ${whenText}`, 16 * S, 62 * S);
      ctx.globalAlpha = 0.85; write(`Run made ${new Date(runAt).toLocaleString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', weekday: 'short', day: 'numeric', month: 'short' })} · MyWeatherUK`, 16 * S, 82 * S); ctx.globalAlpha = 1;
      g = ctx.createLinearGradient(0, H - 70 * S, 0, H);
      g.addColorStop(0, `rgba(${air},0)`); g.addColorStop(1, `rgba(${air},0.35)`);
      ctx.fillStyle = g; ctx.fillRect(0, H - 70 * S, W, 70 * S);
      let x = 16 * S;
      ctx.font = `700 ${12 * S}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
      for (const l of keyItems) {
        ctx.fillStyle = `rgb(${l.rgb.join(',')})`; ctx.fillRect(x, H - 30 * S, 18 * S, 10 * S);
        ctx.fillStyle = ink; write(l.label, x + 22 * S, H - 21 * S);
        x += (30 + ctx.measureText(l.label).width / S) * S;
      }
      if (keyUnit) write(keyUnit, x, H - 21 * S);
      if (strikes?.t.length) write(`Lightning: ${strikeText.count} ${strikeText.when}`, 16 * S, H - 44 * S);      // on a line of its own, over the key
      const blob = await new Promise((ok) => cv.toBlob(ok, 'image/png'));
      if (!blob) throw new Error('The chart could not be made');
      const name = `tcm-${engine}${areaNow === 'europe' ? '-europe' : ''}-${hazard}-${isHyper ? `${whenText.replace(/\W+/g, '-').toLowerCase()}` : day?.date || 'chart'}.png`;
      const file = new File([blob], name, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: `${modelName}: ${hazardName}` }).catch(() => {});
      else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
    } catch (e) {
      setErr((x) => ({ ...x, [engine]: e.message || 'The chart could not be made' }));
    } finally { setSaving(false); }
  };

  /* ── the hours: a slider you can drag, one step a frame ── */
  const track = useRef(null), scrub = useRef(null);
  const hourIdx = leadNow == null ? -1 : hours.findIndex((h) => h.lead === leadNow);
  const goHour = (i) => { setDate(day.key); setHour(hours[i].t); };
  const pickHour = (x) => {
    const r = track.current.getBoundingClientRect(), n = hours.length;
    if (!n) return;
    const i = Math.max(0, Math.min(n - 1, Math.round(((x - r.left) / r.width) * (n - 1))));
    goHour(i);
  };
  const lensDays = days.length ? `${(dayI / days.length) * 100}%` : '0%';

  return (
    /* touches are not stopped here: the map follows a pinch from the document (Leaflet's TouchZoom listens there),
       and stopping them on the way left two fingers doing nothing (17 Nov 2026, the user: "zoom in and out with my
       fingers on the radar and on TCM") */
    <div ref={rootRef} className={`tc${isDark ? '' : ' is-light'}`} style={{ '--tc-top': `${topOffset}px` }}>
      <div ref={mapEl} className="tc-map" aria-label={`Map of ${modelName}: ${hazardName}`} />

      <div className="tc-top">
        <div className="tc-heading">
          <h1 className="lq-title">TCM & MWUK</h1>
          <p className="lq-sub">{runAt ? hazardName : modelName}</p>
          <div className="tc-run">
            {runText && <button type="button" className={`tc-run-pick${past ? ' is-past' : ''}`} onClick={() => { setLayersOpen(false); setSheet('runs'); }} aria-haspopup="dialog" title="Pick a run"><span>{runText}</span><ChevronDown aria-hidden="true" /></button>}
            {past && <button type="button" className="tc-run-back" onClick={() => pickRun(null)} aria-label="Back to the latest run"><X aria-hidden="true" /></button>}
          </div>
        </div>
        {/* the 3-day Thunderstorm Outlook (9 Dec 2026): a plain link, no touch handling */}
        <Link to="/TCMOutlook" className="lq lq-btn is-round" aria-label="Thunderstorm Outlook for the next three days" title="Thunderstorm Outlook">
          <CloudLightning />
        </Link>
        <button type="button" className="lq lq-btn is-round" onClick={downloadChart} disabled={saving || (isHyper ? !hyper.run || hyperMap.busy : !picKey || shown?.key !== picKey) || (strikesOn && engine !== 'frost' && !strikes)} aria-label="Download the chart">
          {saving ? <Loader2 className="animate-spin" /> : <Download />}
        </button>
        <button type="button" className={`lq lq-btn is-round${layersOpen ? ' is-on' : ''}`} onClick={() => setLayersOpen((o) => !o)} aria-expanded={layersOpen} aria-label="What to show">
          <Layers />
        </button>
      </div>
      {/* the model: NOVA, Hyper-Short, V3 or FROST */}
      <div className="tc-engine lq" role="tablist" aria-label="Model" style={{ '--tc-lens': `${MODELS.findIndex((m) => m.id === engine) * 100}%` }}>
        <span className="tc-engine-lens" aria-hidden="true" />
        {MODELS.map((m) => (
          <button key={m.id} type="button" role="tab" aria-selected={engine === m.id} className={engine === m.id ? 'is-on' : ''} onClick={() => pickModel(m)}>{m.name}</button>
        ))}
      </div>

      {/* the area, for a model made for both */}
      {AREA_MODELS.includes(engine) && (
        <div className="tc-area lq" role="radiogroup" aria-label="Area">
          {Object.values(AREAS).map((a) => (
            <button key={a.id} type="button" role="radio" aria-checked={areaNow === a.id} className={areaNow === a.id ? 'is-on' : ''} onClick={() => setArea(a.id)}>{a.name}</button>
          ))}
        </div>
      )}

      {layersOpen && (
        <div className="tc-layers lq" role="dialog" aria-label="What to show">
          <div className="tc-layers-head"><b>Show</b><button type="button" onClick={() => setLayersOpen(false)} aria-label="Close"><X /></button></div>
          <div className="tc-layers-group">
            {hazards.map((h) => (
              <button key={h.id} type="button" className={`tc-layer${h.id === hazard ? ' is-on' : ''}`} aria-pressed={h.id === hazard}
                onClick={() => setHazard(h.id)}>
                {h.name}{h.id === hazard && <Check />}
              </button>
            ))}
          </div>
          {!(isHyper && hyperShown === 'rain') && (
            <>
              <span className="tc-layers-label">Style</span>
              <div className="tc-seg" role="radiogroup" aria-label="Style">
                {STYLES.map((st) => (
                  <button key={st.id} type="button" role="radio" aria-checked={style === st.id} className={style === st.id ? 'is-on' : ''} onClick={() => setStyle(st.id)} title={st.note}>{st.name}</button>
                ))}
              </div>
            </>
          )}
          {isHyper ? hyper.run?.storms && (
            <div className="tc-switch-row">
              <Route aria-hidden="true" /><span>Storm tracks</span>
              <button type="button" role="switch" aria-checked={tracksOn} aria-label="Show where each storm is heading" className="lq-switch" onClick={() => setTracksOn((v) => !v)} />
            </div>
          ) : (
            <div className="tc-switch-row">
              <Star aria-hidden="true" /><span>Highest risk</span>
              <button type="button" role="switch" aria-checked={starOn} aria-label="Mark the highest risk with a star" className="lq-switch" onClick={() => setStarOn((v) => !v)} />
            </div>
          )}
          {engine !== 'frost' && (
            <>
              <div className="tc-switch-row">
                <Zap aria-hidden="true" /><span>Lightning strikes</span>
                <button type="button" role="switch" aria-checked={strikesOn} aria-label="Show lightning strikes on the map" className="lq-switch" onClick={() => setStrikesOn((v) => !v)} />
              </div>
              {strikesOn && (
                <>
                  <div className="tc-seg is-three" role="radiogroup" aria-label="Which strikes">
                    {SPANS.map((s) => (
                      <button key={s.id} type="button" role="radio" aria-checked={strikeSpan === s.id} className={strikeSpan === s.id ? 'is-on' : ''} onClick={() => setStrikeSpan(s.id)}>{s.name}</button>
                    ))}
                  </div>
                  <p className="tc-strike-words" role="status"><b>{strikeText.count}</b> <span>{strikeText.when}</span></p>
                </>
              )}
            </>
          )}
          <span className="tc-layers-label">{`More from ${MODELS.find((m) => m.id === engine).name}`}</span>
          <div className="tc-layers-group">
            {runAt && <button type="button" className="tc-layer" onClick={() => { setLayersOpen(false); setSheet('runs'); }}><span className="tc-layer-two">Model run<small>{runWhen(runAt)}</small></span><ChevronRight /></button>}
            {engine === 'frost' && <button type="button" className="tc-layer" onClick={() => { setLayersOpen(false); setSheet('places'); }}>Snow by place<ChevronRight /></button>}
            {(isHyper || engine === 'frost') && <button type="button" className="tc-layer" onClick={() => { setLayersOpen(false); setSheet(isHyper ? 'hyper' : 'how'); }}>How it works<ChevronRight /></button>}
          </div>
          {engine === 'nova' && nova && (
            <p className="tc-means">
              {meansDay(nova) ? 'Thunderstorms: the chance of lightning within 25 miles, at any time of the day or in the three hours around the time.'
                : areaNow === 'europe' ? 'This run was made before 23 December 2026. Its chances are for within about 25 km in three hours, so they read lower than those of newer runs.'
                  : 'This run was made before 23 December 2026. Its chances are for within about 10 km in three hours, so they read lower than those of newer runs.'}
            </p>
          )}
        </div>
      )}

      {/* the key: the outlook's levels, or the snow's */}
      {!layersOpen && (
        <div className="tc-key" aria-label="Key">
          {keyUnit && <em>{keyUnit}</em>}
          {keyItems.map((l) => <span key={l.label}><i style={{ background: `rgb(${l.rgb.join(',')})` }} />{l.label}</span>)}
          {strikes && !strikes.error && <span className="tc-key-strikes" title={`${strikeText.count} ${strikeText.when}`}><Zap aria-hidden="true" />{strikes.future ? 0 : strikes.total.toLocaleString('en-GB')}</span>}
        </div>
      )}

      {/* what a tap found */}
      {probe && probeText && (
        <div className="tc-probe lq" role="status">
          <i style={{ background: probeText.rgb ? `rgb(${probeText.rgb.join(',')})` : 'transparent' }} />
          <b>{probeText.text}</b>{probeText.value && <small>{probeText.value}</small>}
          {probeText.land && <button type="button" className="tc-probe-go" onClick={() => setSheet({ lat: probe.lat, lon: probe.lon })}>Ten days<ChevronRight /></button>}
          <button type="button" onClick={() => setProbe(null)} aria-label="Close"><X /></button>
        </div>
      )}

      {/* Hyper-Short: the rain to come where the map was tapped */}
      {isHyper && probe && hyperPlace && (
        <div className="tc-place lq" role="status">
          <button type="button" onClick={() => setProbe(null)} aria-label="Close"><X /></button>
          <b>{hyperPlace.off ? 'Outside Hyper-Short' : hyperPlace.error ? 'This place could not be read' : placeWords(hyperPlace)}</b>
          {hyperPlace.t && <PlaceBars d={hyperPlace} />}
        </div>
      )}

      {/* the run picked was not made for this area too: a passing word, and its latest on show */}
      {engine === 'nova' && nova && olds[askedId]?.error && (
        <div key={askedId} className="tc-note lq is-passing" role="status">{`There is no run for ${AREAS[areaNow].name} from ${runWhen(picked.nova)}. This is its latest.`}</div>
      )}
      {past && engine === 'nova' && nova && !meansDay(nova) && (
        <div key={nova.run_id} className="tc-note lq is-passing" role="status">Made before 23 December 2026: its chances read lower than those of newer runs.</div>
      )}
      {(loading || error) && (
        <div className="tc-note lq" role="status">
          {error === 'locked'
            ? <><Lock />{modelName} needs a free account. <Link to={signInHref(MODELS.find((m) => m.id === engine).path)}>Sign in</Link></>
            : error ? <>{error}</> : <><Loader2 className="animate-spin" />Loading {modelName}…</>}
        </div>
      )}

      {/* the days, a lens sliding between them (FROST's ten: the weekday over the date, each with its risk's colour);
          the hours a slider under them */}
      {isHyper ? (
        <div className="tc-dock tc-hyper lq">
          <PlayButton playing={playing} setPlaying={setPlaying} />
          <div className="tc-hyper-main">
            <div className="tc-hyper-line"><b>{hyperAt?.time || '--:--'}</b><span>{hyperAt ? `${hyperAt.day}, ${hyperAt.rel}` : ''}</span><em>{hyperAt ? (hyperAt.seen ? 'Radar' : 'Forecast') : ''}</em></div>
            <HyperTrack clock={clock} moments={hyper.moments} words={hyperAt} onGrab={() => setPlaying(false)} />
          </div>
          {hyper.run && hyperMap.busy && <Loader2 className="tc-busy animate-spin" aria-hidden="true" />}
        </div>
      ) : (
      <div className="tc-dock lq">
        <div className={`tc-days${engine === 'frost' ? ' is-many' : ''}`} role="tablist" aria-label="Day" style={{ '--tc-n': Math.max(1, days.length), '--tc-at': lensDays }}>
          {days.length > 0 && <span className="tc-days-lens" aria-hidden="true" />}
          {engine === 'frost' ? days.map((d, i) => {
            const pk = peaks[d.date], lv = pk && snowRiskLevel(pk.risk);
            return (
              <button key={d.key} type="button" role="tab" aria-selected={i === dayI} className={`tc-day${i === dayI ? ' is-on' : ''}`} onClick={() => pickDay(d)}
                aria-label={`${longDay(d.date)}: ${!pk ? 'reading its risk' : lv ? `${lv.name.toLowerCase()} snow risk somewhere` : 'no snow risk'}`}>
                <small>{new Date(`${d.date}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short' })}</small>{Number(d.date.slice(8))}
                <i style={{ background: lv ? lv.colour : undefined }} />
              </button>
            );
          }) : days.map((d, i) => (
            <button key={d.key} type="button" role="tab" aria-selected={i === dayI} className={`tc-day${i === dayI ? ' is-on' : ''}`} onClick={() => pickDay(d)}>{d.label}</button>
          ))}
        </div>
        {hours.length > 0 && (
          <div className="tc-time">
            {allDay && (
              <button type="button" className={`tc-allday${leadNow == null ? ' is-on' : ''}`} aria-pressed={leadNow == null} onClick={() => setHour(null)}>All day</button>
            )}
            <div ref={track} className={`tc-track${leadNow == null ? ' is-idle' : ''}`} role="slider" tabIndex={0} aria-label="Time"
              aria-valuemin={0} aria-valuemax={hours.length - 1} aria-valuenow={Math.max(0, hourIdx)}
              aria-valuetext={leadNow == null ? 'All day' : hours[Math.max(0, hourIdx)]?.text}
              onPointerDown={(e) => { scrub.current = e.pointerId; try { track.current.setPointerCapture(e.pointerId); } catch { /* fine */ } pickHour(e.clientX); }}
              onPointerMove={(e) => { if (scrub.current === e.pointerId) pickHour(e.clientX); }}
              onPointerUp={() => { scrub.current = null; }} onPointerCancel={() => { scrub.current = null; }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft' && hourIdx > 0) goHour(hourIdx - 1);
                if (e.key === 'ArrowRight') goHour(Math.min(hours.length - 1, hourIdx + 1));
              }}
              style={{ '--tc-pos': `${hours.length < 2 ? 0 : (Math.max(0, hourIdx) / (hours.length - 1)) * 100}%` }}>
              <div className="tc-rail">
                {hours.map((h, i) => <i key={h.lead} style={{ left: `${hours.length < 2 ? 0 : (i / (hours.length - 1)) * 100}%` }} />)}
                {leadNow != null && <span className="tc-thumb" />}
              </div>
              <div className="tc-ticks" aria-hidden="true">
                {hours.map((h, i) => <span key={h.lead} className={i === hourIdx ? 'is-on' : ''} style={{ left: `${hours.length < 2 ? 0 : (i / (hours.length - 1)) * 100}%` }}>{h.text.slice(0, 2)}</span>)}
              </div>
            </div>
          </div>
        )}
        {busy && <Loader2 className="tc-busy animate-spin" aria-hidden="true" />}
      </div>
      )}

      {sheet === 'runs' && (
        <Sheet title="Model runs" sub={modelName} light={!isDark} onClose={closeSheet}>
          {choices.runs ? <RunList runs={choices.runs} value={past ? (engine === 'nova' ? oldId : isHyper ? hyper.run?.run_id : picked[engine]) : null} onPick={pickRun} older={engine === 'nova' || isHyper ? older : null} />
            : <p className="rl-none">{choices.error || <><Loader2 className="animate-spin" />Loading…</>}</p>}
        </Sheet>
      )}
      {spot && <Sheet title={pickTitle(spot)} sub={pickSub(spot)} light={!isDark} onClose={closeSheet}><PointBody pick={spot} point={spotPoint} /></Sheet>}
      {sheet === 'places' && <Sheet title="Snow by place" sub={`MWUK FROST · ${runText}`} light={!isDark} onClose={closeSheet}><PlacesList rows={places} onPick={setSheet} /></Sheet>}
      {sheet === 'hyper' && <Sheet title="How Hyper-Short works" sub="TCM Hyper-Short · the next 24 hours" light={!isDark} onClose={closeSheet}><HyperHow /></Sheet>}
      {sheet === 'how' && <Sheet title="How MWUK FROST works" sub="MyWeatherUK’s own snow model" light={!isDark} onClose={closeSheet}><div className="fr-how"><HowBody run={snowRun} /><h3>What went into this run</h3><SourcesList run={snowRun} /></div></Sheet>}
    </div>
  );
}
