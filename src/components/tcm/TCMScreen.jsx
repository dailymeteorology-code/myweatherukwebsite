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
   how the model works and its earlier runs. Each model has its address (/TCMFrost, /TCMNova, /TCMOutlooks).
   ════════════════════════════════════════════════════════════════════════════ */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import '@/lib/leafletFixes';
import 'leaflet/dist/leaflet.css';
import { Layers, X, Loader2, Lock, Download, Star, Check, CloudLightning, ChevronRight } from 'lucide-react';
import { useTheme } from '@/components/ThemeContext';
import { useSectionActive } from '@/components/app/sectionActive';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useMember, signInHref } from '@/components/auth/AccountGate';
import { ACCOUNT_PAGES, apiNeedsAccount } from '@/lib/accountAccess';
import { useBackCloses } from '@/lib/appBack';
import { runWhen } from '@/lib/runWords';
import { snowRiskLevel } from '@/lib/frostKey';
import { LAYERS as SNOW_LAYERS, colourOf, frostField, frostPicture, keyOf, valueAt } from '@/components/frost/frostMap';
import { dayLong as longDay, hourText, runDays, useFrostPeaks, useFrostPlaces, useFrostPoint, useFrostRuns } from '@/components/frost/frostModel';
import { HowBody, PlacesList, PointBody, Sheet, SourcesList, pickSub, pickTitle } from '@/components/frost/frostParts';
import { LEVELS, V3_STARTS, NOVA_STARTS, V3_HAZARDS, NOVA_HAZARDS, STYLES, levelOf, loadV3, loadNova, novaField, novaAt, novaPicture, novaSoften } from '@/lib/tcmApp';
import './tcm-screen.css';
import '@/components/app/liquid-glass.css';

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas';
const BASEMAP = {
  dark: [`${ESRI}/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, `${ESRI}/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`],
  light: [`${ESRI}/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}`, `${ESRI}/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}`],
};
const UK = [[49.9, -10.6], [59.0, 2.0]];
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
/* the three models: each has its address, so a link, a notification or Back lands on the right one */
const MODELS = [
  { id: 'nova', name: 'TCM NOVA', path: '/TCMNova' },
  { id: 'v3', name: 'TCM V3', path: '/TCMOutlooks' },
  { id: 'frost', name: 'MWUK FROST', path: '/TCMFrost' },
];
const modelAt = (pathname) => (/^\/tcmfrost\/?$/i.test(pathname) ? 'frost' : /^\/tcm(nova|v5)\/?$/i.test(pathname) ? 'nova' : null);
const SNOW = Object.entries(SNOW_LAYERS).map(([id, l]) => ({ id, name: l.label }));
/* does a model ask for an account? (none since 9 Dec 2026: lib/accountAccess.js) */
const needsAccount = (id) => (id === 'nova' ? apiNeedsAccount('/api/nova/main/latest') : id === 'frost' && (!!ACCOUNT_PAGES.tcmfrost || apiNeedsAccount('/api/frost/runs')));
const PREF = 'mwuk_tcm_app';
const readPref = () => { try { return JSON.parse(localStorage.getItem(PREF) || '{}') || {}; } catch { return {}; } };

export default function TCMScreen() {
  const { isDark } = useTheme();
  const active = useSectionActive();
  const pref = useMemo(readPref, []);
  /* TCM NOVA to start with, every time (17 Nov 2026, at the user's request), for signed-in visitors; anyone else
     starts on TCM V3, the one TCM model open to everyone (3 Dec 2026, lib/accountAccess.js) */
  const { member, loading: authLoading } = useMember();
  const { pathname, key: visit } = useLocation();
  const navigate = useNavigate();
  const [engine, setEngine] = useState(() => modelAt(pathname) || 'nova');
  const chose = useRef(!!modelAt(pathname));
  /* an address that names a model shows it, whatever was on show before */
  useEffect(() => {
    const m = modelAt(pathname);
    if (!m) return;
    chose.current = true;
    if (m !== engine) { setEngine(m); setDayIdx(0); }
  }, [pathname, visit]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickModel = (m) => { chose.current = true; setEngine(m.id); setDayIdx(0); navigate(m.path, { replace: true }); };
  /* (9 Dec 2026: TCM NOVA is open to everyone again, so this only acts if lib/accountAccess.js locks it once more) */
  useEffect(() => { if (needsAccount('nova') && !authLoading && !member && !chose.current) setEngine('v3'); }, [authLoading, member]);
  const [v3Hazard, setV3Hazard] = useState(pref.v3Hazard || 'thunderstorm');
  const [novaHazard, setNovaHazard] = useState(pref.novaHazard || 'p_thunder');
  const [snowLayer, setSnowLayer] = useState(SNOW_LAYERS[pref.snowLayer] ? pref.snowLayer : 'risk');
  const [style, setStyle] = useState(pref.style === 'hires' ? 'hires' : 'outlook');
  const [starOn, setStarOn] = useState(!!pref.star);
  const [layersOpen, setLayersOpen] = useState(false);
  const [dayIdx, setDayIdx] = useState(0);
  const [lead, setLead] = useState(null);                // NOVA: a 3-hourly frame, or null for the whole day
  const [v3, setV3] = useState(null);
  const [nova, setNova] = useState(null);
  const [err, setErr] = useState({});
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(null);              // what is on the map: { key, max, data, grid }
  const [probe, setProbe] = useState(null);              // a tap: { lat, lon }
  const [saving, setSaving] = useState(false);
  useEffect(() => { try { localStorage.setItem(PREF, JSON.stringify({ v3Hazard, novaHazard, snowLayer, style, star: starOn })); } catch { /* blocked */ } }, [v3Hazard, novaHazard, snowLayer, style, starOn]);

  const rootRef = useRef(null), mapEl = useRef(null), mapRef = useRef(null), overlay = useRef(null);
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
    const m = L.map(el, { zoomControl: false, attributionControl: true, minZoom: 5, maxZoom: 10, zoomSnap: 0.25 });
    m.attributionControl.setPrefix(false);
    m.createPane('labels'); m.getPane('labels').style.zIndex = 650; m.getPane('labels').style.pointerEvents = 'none';
    overlay.current = L.imageOverlay('data:image/gif;base64,R0lGODlhAQABAAAAACw=', UK, { opacity: 0, interactive: false, className: 'tc-field' }).addTo(m);
    mapRef.current = m;
    const frame = () => {
      const r = rootRef.current?.getBoundingClientRect();
      const head = rootRef.current?.querySelector('.tc-engine')?.getBoundingClientRect();
      const dock = rootRef.current?.querySelector('.tc-dock')?.getBoundingClientRect();
      try { m.fitBounds(UK, { animate: false, paddingTopLeft: [4, r && head ? head.bottom - r.top + 2 : 120], paddingBottomRight: [4, r && dock ? r.bottom - dock.top + 4 : 160] }); } catch { /* not laid out */ }
    };
    let moved = false;
    const mine = () => { moved = true; };
    ['mousedown', 'touchstart', 'wheel'].forEach((ev) => el.addEventListener(ev, mine, { passive: true }));
    const ro = new ResizeObserver(() => { m.invalidateSize({ animate: false }); if (!moved) frame(); });
    ro.observe(el);
    requestAnimationFrame(frame);
    m.on('click', (e) => setProbe({ lat: e.latlng.lat, lon: e.latlng.lng }));
    return () => { ro.disconnect(); ['mousedown', 'touchstart', 'wheel'].forEach((ev) => el.removeEventListener(ev, mine)); m.remove(); mapRef.current = null; };
  }, []);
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
    if (engine !== 'v3' || (v3 && round === v3.round)) return undefined;
    let alive = true;
    loadV3().then((d) => { if (alive) { setV3({ ...d, round }); setErr((e) => ({ ...e, v3: null })); } })
      .catch((e) => { if (alive) setErr((x) => ({ ...x, v3: e.message || 'TCM V3 could not be read' })); });
    return () => { alive = false; };
  }, [engine, round]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (engine !== 'nova' || (nova && round === nova.round)) return undefined;
    let alive = true;
    loadNova('main').then((m) => { if (alive) { setNova({ ...m, round }); setErr((e) => ({ ...e, nova: null })); } })
      .catch((e) => { if (alive) setErr((x) => ({ ...x, nova: e.locked ? 'locked' : (e.message || 'TCM NOVA could not be read') })); });
    return () => { alive = false; };
  }, [engine, round]); // eslint-disable-line react-hooks/exhaustive-deps

  /* MWUK FROST: its runs (the last 48 hours), its ten days and each one's highest risk */
  const frostLocked = needsAccount('frost') && !member;
  const snow = useFrostRuns(active && engine === 'frost' && !frostLocked);
  const [snowTag, setSnowTag] = useState('');                 // an earlier run picked; '' the latest
  const snowRun = snow.runs?.length ? snow.runs.find((r) => r.tag === snowTag) || snow.runs[0] : null;
  const snowKey = snowRun ? `${snowRun.tag}|${snowRun.created}` : '';
  const snowDays = useMemo(() => runDays(snowRun), [snowKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const peaks = useFrostPeaks(engine === 'frost' ? snowRun : null, snowDays);
  const [sheet, setSheet] = useState(null);                  // 'places', 'how', or a spot { lat, lon, name? }: its ten days
  const spot = sheet?.lat != null ? sheet : null;
  const spotPoint = useFrostPoint(spot, snowRun);
  const places = useFrostPlaces(snowRun, sheet === 'places');
  const closeSheet = useCallback(() => setSheet(null), []);
  useBackCloses(!!sheet, closeSheet);
  useEffect(() => { if (!active || engine !== 'frost') setSheet(null); }, [active, engine]);   // the sheet is over the whole app: never left behind

  /* the days on offer, and the hours in the day on show (NOVA and FROST) */
  /* worked out when the model or the run changes, not at every drawing (each day's name is a date-format call) */
  const days = useMemo(() => (engine === 'v3'
    ? (v3?.days || []).map((d) => ({ key: d.date, label: dayWord(d.date), date: d.date }))
    : engine === 'frost' ? snowDays.map((d) => ({ ...d, key: d.date, lead: d.leads }))
    : (nova?.days || []).map((d) => ({ key: d.date, label: dayWord(d.date), date: d.date, lead: d.lead_min || [], fields: d.fields || [] }))), [engine, v3, nova, snowDays]);
  const dayI = Math.min(dayIdx, Math.max(0, days.length - 1));
  const day = days[dayI];
  const hours = !day ? [] : engine === 'nova' ? day.lead.map((lm) => ({ lead: lm, valid: nova.frames.find((x) => x.lead_min === lm)?.valid })).filter((h) => h.valid).map((h) => ({ ...h, text: hourOf(h.valid) }))
    : engine === 'frost' ? day.lead.map((l) => ({ lead: l, text: hourText(snowRun, l, day) })) : [];
  const allDay = engine === 'frost' || (engine === 'nova' && !!day?.fields?.includes(novaHazard));
  useEffect(() => { setLead(null); }, [engine, dayIdx]);
  /* NOVA: with no whole-day summary for this hazard, the day's first hour */
  const leadNow = engine !== 'v3' && day ? (hours.some((h) => h.lead === lead) ? lead : allDay ? null : hours[0]?.lead ?? 0) : null;

  /* the picture on the map: kept once made (key: everything it depends on) */
  const pics = useRef(new Map()), fields = useRef(new Map());
  const picKey = !day ? null : engine === 'v3'
    ? (v3 ? `v3|${v3.run}|${dayI}|${v3Hazard}|${style}` : null)
    : engine === 'frost' ? `frost|${snowKey}|${day.date}|${leadNow ?? 'day'}|${snowLayer}|${style}|${isDark ? 'dark' : 'light'}`
    : (nova ? `nova|${nova.run_id}|${day.date}|${leadNow ?? 'day'}|${novaHazard}|${style}` : null);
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
          const fk = `${nova.run_id}|${novaHazard}|${leadNow == null ? `day:${day.date}` : `lead:${leadNow}`}`;
          let data = fields.current.get(fk);
          if (!data) { data = await novaField('main', nova.run_id, novaHazard, leadNow == null ? { day: day.date } : { lead: leadNow }); fields.current.set(fk, data); }
          /* how far ahead this picture is (a whole day: the middle of it): the later days are drawn smoother */
          const leadH = (leadNow == null ? day.lead.reduce((x, y) => x + y, 0) / Math.max(1, day.lead.length) : leadNow) / 60;
          pic = { ...(await novaPicture(data, nova.grid, style, 760, novaSoften(leadH, nova.grid))), data, grid: nova.grid };
        }
        if (!alive) return;
        pics.current.set(picKey, pic);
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

  /* a tap: the level there */
  useEffect(() => { setProbe(null); }, [engine, v3Hazard, novaHazard]);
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
      if (!Number.isFinite(v)) return { text: 'Outside NOVA', value: '' };
      const q = levelOf(v, NOVA_STARTS);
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

  const [hazards, hazard, setHazard] = { v3: [V3_HAZARDS, v3Hazard, setV3Hazard], nova: [NOVA_HAZARDS, novaHazard, setNovaHazard], frost: [SNOW, snowLayer, setSnowLayer] }[engine];
  const hazardName = hazards.find((h) => h.id === hazard)?.name || '';
  const whenText = !day ? '' : `${dayLong(day.date)}${engine === 'v3' ? '' : leadNow == null ? ', all day' : `, ${hours.find((h) => h.lead === leadNow)?.text || ''}`}`;
  const modelName = MODELS.find((m) => m.id === engine).name;
  /* the run on show: the last one made, unless an earlier FROST run is picked */
  const runAt = engine === 'v3' ? v3?.run : engine === 'frost' ? snowRun?.run : nova?.init_utc;
  const runText = runAt ? `${engine === 'frost' && snowRun !== snow.runs[0] ? 'Earlier run' : 'Latest run'}: ${runWhen(runAt)}` : '';
  const error = engine === 'frost' ? (frostLocked && !authLoading ? 'locked' : err.frost || (!snowRun && (snow.error || (snow.runs && 'The first MWUK FROST run is on its way')))) : err[engine];
  const loading = !error && (engine === 'v3' ? !v3 : engine === 'frost' ? !snowRun : !nova);
  /* the key: the outlook's levels, or the snow layer's own steps */
  const keyItems = engine === 'frost' ? keyOf(snowLayer, !isDark) : LEVELS.map((l) => ({ label: l.code, rgb: l.rgb }));
  const keyUnit = engine === 'frost' ? SNOW_LAYERS[snowLayer].unit : null;

  /* ── the chart as a picture: the map as it is on screen, the field, the place names, a title and the key ── */
  const downloadChart = async () => {
    const box = mapEl.current?.getBoundingClientRect();
    if (!box || saving) return;
    setSaving(true);
    try {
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
      mapEl.current.querySelectorAll('.leaflet-labels-pane img.leaflet-tile').forEach((i) => draw(i));
      /* the title along the top, on a fade, and the key along the foot */
      const ink = isDark ? '#fff' : '#0b1220', air = isDark ? '6,10,20' : '236,242,249';
      let g = ctx.createLinearGradient(0, 0, 0, 120 * S);
      g.addColorStop(0, `rgba(${air},0.92)`); g.addColorStop(1, `rgba(${air},0)`);
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, 120 * S);
      ctx.fillStyle = ink; ctx.font = `800 ${26 * S}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
      ctx.fillText(modelName, 16 * S, 40 * S);
      ctx.font = `600 ${14 * S}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
      ctx.fillText(`${hazardName} · ${whenText}`, 16 * S, 62 * S);
      ctx.globalAlpha = 0.7; ctx.fillText(`Run made ${new Date(runAt).toLocaleString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', weekday: 'short', day: 'numeric', month: 'short' })} · MyWeatherUK`, 16 * S, 82 * S); ctx.globalAlpha = 1;
      g = ctx.createLinearGradient(0, H - 70 * S, 0, H);
      g.addColorStop(0, `rgba(${air},0)`); g.addColorStop(1, `rgba(${air},0.9)`);
      ctx.fillStyle = g; ctx.fillRect(0, H - 70 * S, W, 70 * S);
      let x = 16 * S;
      ctx.font = `700 ${12 * S}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
      for (const l of keyItems) {
        ctx.fillStyle = `rgb(${l.rgb.join(',')})`; ctx.fillRect(x, H - 30 * S, 18 * S, 10 * S);
        ctx.fillStyle = ink; ctx.fillText(l.label, x + 22 * S, H - 21 * S);
        x += (30 + ctx.measureText(l.label).width / S) * S;
      }
      if (keyUnit) ctx.fillText(keyUnit, x, H - 21 * S);
      const blob = await new Promise((ok) => cv.toBlob(ok, 'image/png'));
      if (!blob) throw new Error('The chart could not be made');
      const name = `tcm-${engine}-${hazard}-${day?.date || 'chart'}.png`;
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
  const pickHour = (x) => {
    const r = track.current.getBoundingClientRect(), n = hours.length;
    if (!n) return;
    const i = Math.max(0, Math.min(n - 1, Math.round(((x - r.left) / r.width) * (n - 1))));
    setLead(hours[i].lead);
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
          <p className="lq-sub tc-run">{runText}</p>
        </div>
        {/* the 3-day Thunderstorm Outlook (9 Dec 2026): a plain link, no touch handling */}
        <Link to="/TCMOutlook" className="lq lq-btn is-round" aria-label="Thunderstorm Outlook for the next three days" title="Thunderstorm Outlook">
          <CloudLightning />
        </Link>
        <button type="button" className="lq lq-btn is-round" onClick={downloadChart} disabled={saving || !picKey} aria-label="Download the chart">
          {saving ? <Loader2 className="animate-spin" /> : <Download />}
        </button>
        <button type="button" className={`lq lq-btn is-round${layersOpen ? ' is-on' : ''}`} onClick={() => setLayersOpen((o) => !o)} aria-expanded={layersOpen} aria-label="What to show">
          <Layers />
        </button>
      </div>
      {/* the model: NOVA, V3 or FROST */}
      <div className="tc-engine lq" role="tablist" aria-label="Model" style={{ '--tc-lens': `${MODELS.findIndex((m) => m.id === engine) * 100}%` }}>
        <span className="tc-engine-lens" aria-hidden="true" />
        {MODELS.map((m) => (
          <button key={m.id} type="button" role="tab" aria-selected={engine === m.id} className={engine === m.id ? 'is-on' : ''} onClick={() => pickModel(m)}>{m.name}</button>
        ))}
      </div>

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
          <span className="tc-layers-label">Style</span>
          <div className="tc-seg" role="radiogroup" aria-label="Style">
            {STYLES.map((st) => (
              <button key={st.id} type="button" role="radio" aria-checked={style === st.id} className={style === st.id ? 'is-on' : ''} onClick={() => setStyle(st.id)} title={st.note}>{st.name}</button>
            ))}
          </div>
          <div className="tc-switch-row">
            <Star aria-hidden="true" /><span>Highest risk</span>
            <button type="button" role="switch" aria-checked={starOn} aria-label="Mark the highest risk with a star" className="lq-switch" onClick={() => setStarOn((v) => !v)} />
          </div>
          {engine === 'frost' && (
            <>
              <span className="tc-layers-label">More from MWUK FROST</span>
              <div className="tc-layers-group">
                <button type="button" className="tc-layer" onClick={() => { setLayersOpen(false); setSheet('places'); }}>Snow by place<ChevronRight /></button>
                <button type="button" className="tc-layer" onClick={() => { setLayersOpen(false); setSheet('how'); }}>How it works<ChevronRight /></button>
              </div>
              {snow.runs?.length > 1 && (
                <label className="tc-run-row"><span>Run</span>
                  <select value={snowRun === snow.runs[0] ? '' : snowRun.tag} onChange={(e) => setSnowTag(e.target.value)} aria-label="MWUK FROST run">
                    <option value="">Latest: {runWhen(snow.runs[0].run)}</option>
                    {snow.runs.slice(1).map((r) => <option key={r.tag} value={r.tag}>Earlier: {runWhen(r.run)}</option>)}
                  </select>
                </label>
              )}
            </>
          )}
        </div>
      )}

      {/* the key: the outlook's levels, or the snow's */}
      {!layersOpen && (
        <div className="tc-key" aria-label="Key">
          {keyUnit && <em>{keyUnit}</em>}
          {keyItems.map((l) => <span key={l.label}><i style={{ background: `rgb(${l.rgb.join(',')})` }} />{l.label}</span>)}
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

      {(loading || error) && (
        <div className="tc-note lq" role="status">
          {error === 'locked'
            ? <><Lock />{modelName} needs a free account. <Link to={signInHref(MODELS.find((m) => m.id === engine).path)}>Sign in</Link></>
            : error ? <>{error}</> : <><Loader2 className="animate-spin" />Loading {modelName}…</>}
        </div>
      )}

      {/* the days, a lens sliding between them (FROST's ten: the weekday over the date, each with its risk's colour);
          the hours a slider under them */}
      <div className="tc-dock lq">
        <div className={`tc-days${engine === 'frost' ? ' is-many' : ''}`} role="tablist" aria-label="Day" style={{ '--tc-n': Math.max(1, days.length), '--tc-at': lensDays }}>
          {days.length > 0 && <span className="tc-days-lens" aria-hidden="true" />}
          {engine === 'frost' ? days.map((d, i) => {
            const pk = peaks[d.date], lv = pk && snowRiskLevel(pk.risk);
            return (
              <button key={d.key} type="button" role="tab" aria-selected={i === dayI} className={`tc-day${i === dayI ? ' is-on' : ''}`} onClick={() => setDayIdx(i)}
                aria-label={`${longDay(d.date)}: ${!pk ? 'reading its risk' : lv ? `${lv.name.toLowerCase()} snow risk somewhere` : 'no snow risk'}`}>
                <small>{new Date(`${d.date}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short' })}</small>{Number(d.date.slice(8))}
                <i style={{ background: lv ? lv.colour : undefined }} />
              </button>
            );
          }) : days.map((d, i) => (
            <button key={d.key} type="button" role="tab" aria-selected={i === dayI} className={`tc-day${i === dayI ? ' is-on' : ''}`} onClick={() => setDayIdx(i)}>{d.label}</button>
          ))}
        </div>
        {hours.length > 0 && (
          <div className="tc-time">
            {allDay && (
              <button type="button" className={`tc-allday${leadNow == null ? ' is-on' : ''}`} aria-pressed={leadNow == null} onClick={() => setLead(null)}>All day</button>
            )}
            <div ref={track} className={`tc-track${leadNow == null ? ' is-idle' : ''}`} role="slider" tabIndex={0} aria-label="Time"
              aria-valuemin={0} aria-valuemax={hours.length - 1} aria-valuenow={Math.max(0, hourIdx)}
              aria-valuetext={leadNow == null ? 'All day' : hours[Math.max(0, hourIdx)]?.text}
              onPointerDown={(e) => { scrub.current = e.pointerId; try { track.current.setPointerCapture(e.pointerId); } catch { /* fine */ } pickHour(e.clientX); }}
              onPointerMove={(e) => { if (scrub.current === e.pointerId) pickHour(e.clientX); }}
              onPointerUp={() => { scrub.current = null; }} onPointerCancel={() => { scrub.current = null; }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft' && hourIdx > 0) setLead(hours[hourIdx - 1].lead);
                if (e.key === 'ArrowRight') setLead(hours[Math.min(hours.length - 1, hourIdx + 1)].lead);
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

      {spot && <Sheet title={pickTitle(spot)} sub={pickSub(spot)} light={!isDark} onClose={closeSheet}><PointBody pick={spot} point={spotPoint} /></Sheet>}
      {sheet === 'places' && <Sheet title="Snow by place" sub={`MWUK FROST · ${runText}`} light={!isDark} onClose={closeSheet}><PlacesList rows={places} onPick={setSheet} /></Sheet>}
      {sheet === 'how' && <Sheet title="How MWUK FROST works" sub="MyWeatherUK’s own snow model" light={!isDark} onClose={closeSheet}><div className="fr-how"><HowBody run={snowRun} /><h3>What went into this run</h3><SourcesList run={snowRun} /></div></Sheet>}
    </div>
  );
}
