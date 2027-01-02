/* ════════════════════════════════════════════════════════════════════════════
   The Warnings tab (17 Nov 2026, at the user's request: "make the warnings tab show the warning map, not the
   section"). The whole screen is the map of the UK with every warning in force or to come drawn as its real
   Met Office area, and everything else floats on it in glass:

     the header     the status, the warnings archive, and the two switches the user asked for, In force
                    and Upcoming, both on to start with (the severity and type filters and the map's names
                    sit behind Filters)
     the day strip  a week of days, each marked with its worst warning, raised clear of the tab bar
     the sheet      a warning, tapped: WarningSheet (up from the bottom on a phone, at the side on a
                    computer); drag it up for all of it, or down to put it away

   A day with nothing to show greys the map out, holds it still and says "No warnings in force" in the
   middle, with the days that do have a warning under it. The warnings are read every minute, and a
   warning the Met Office has updated says so on its name tag and at the top of its sheet.
   ════════════════════════════════════════════════════════════════════════════ */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import L from 'leaflet';
import '@/lib/leafletFixes';
import 'leaflet/dist/leaflet.css';
import { Check, CloudOff, History, SlidersHorizontal, Tag, MapPin, ChevronRight } from 'lucide-react';
import { useTheme } from '@/components/ThemeContext';
import { attachPlaceLabels, readPlaceLabelsOn, writePlaceLabelsOn } from '@/lib/placeLabels';
import { SEV_HEX, sevInkOn, insideGeometries } from '@/components/warnings/MetOfficeWarning';
import { activeOn, areaOf, daysOn, isUpdated, phaseOf, warningKey } from '@/components/warnings/warningState';
import WarningSheet from '@/components/warnings/WarningSheet';
import WarningPage from '@/components/warnings/WarningPage';
import WarningsArchiveModal from '@/components/warnings/WarningsArchiveModal';
import SavePicture from '@/components/warnings/SavePicture';
import { useLogo } from '@/components/MobileHeaderLogo';
import { useSectionActive } from '@/components/app/sectionActive';
import './warnings-screen.css';
import '@/components/app/liquid-glass.css';

const RANK = { Red: 3, Amber: 2, Yellow: 1 };
const SEV_ORDER = ['Red', 'Amber', 'Yellow'];
const UK = [[49.85, -8.65], [61.0, 2.05]];
const PHONE = '(max-width: 767.98px)';
const FADE = 340;                                 // ms a warning takes to go from the map (warnings-screen.css)
const onPhone = () => !!window.matchMedia?.(PHONE).matches;
const DAYS = 7;                                   // the Met Office warns up to a week ahead
const basemap = (dark) => `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_${dark ? 'Dark' : 'Light'}_Gray_Base/MapServer/tile/{z}/{y}/{x}`;

const midnight = () => { const x = new Date(); x.setHours(0, 0, 0, 0); return x; };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/* the name tag on a warning's area: [Yellow | Rain ›], with "Updated" on one the Met Office has changed */
function tagHtml(w) {
  const hex = SEV_HEX[w.severity] || SEV_HEX.Yellow;
  return '<div class="wm-tag" data-map-tag>'
    + `<span class="wm-tag-sev" style="background:${hex};color:${sevInkOn(w.severity)}">${esc(w.severity || 'Yellow')}</span>`
    + `<span class="wm-tag-type">${esc(w.type || 'Weather')}${isUpdated(w) ? '<em>Updated</em>' : ''}`
    + '<svg width="7" height="11" viewBox="0 0 8 12" aria-hidden="true"><path d="M1.5 1 L6.5 6 L1.5 11" stroke="currentColor" stroke-width="2" fill="none"/></svg></span></div>';
}
const longDate = (d) => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const shortDate = (d) => d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

/* `unread`: the list could not be read, which is not the same as no warnings */
export default function WarningsMapScreen({ warnings = [], loading = false, unread = false, banner = null }) {
  const { isDark } = useTheme();
  const rootRef = useRef(null);
  const mapEl = useRef(null);
  const topRef = useRef(null);
  const daysRef = useRef(null);
  const sheetRef = useRef(null);
  const mapRef = useRef(null);
  const tilesRef = useRef(null);
  const layersRef = useRef(new Map());              // warningKey -> { version, polys, tag }
  const labelsRef = useRef(null);
  const geomsRef = useRef([]);
  const fitRef = useRef({ key: '', target: UK, side: false });
  const movedRef = useRef(false);
  const framedRef = useRef(false);

  /* the screen's height: all of it below whatever sits above (the computer's site bar), measured while on show */
  const active = useSectionActive();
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

  /* the time, kept fresh: warnings start and end by themselves */
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(id); }, []);
  const today = new Date(now).toDateString();
  const days = useMemo(() => { const t = midnight(); return Array.from({ length: DAYS }, (_, i) => daysOn(t, i)); }, [today]);

  const [dayIdx, setDayIdx] = useState(0);
  const [showInForce, setShowInForce] = useState(true);
  const [showUpcoming, setShowUpcoming] = useState(true);
  const [sevFilter, setSevFilter] = useState([]);
  const [typeFilter, setTypeFilter] = useState([]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selectedKey, setSelectedKey] = useState(null);
  const [detent, setDetent] = useState('mid');      // the phone sheet: 'mid' or 'full'
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [labelsOn, setLabelsOn] = useState(readPlaceLabelsOn);
  const [namesOn, setNamesOn] = useState(() => { try { return localStorage.getItem('mwuk_warning_names') !== '0'; } catch { return true; } });
  useEffect(() => { writePlaceLabelsOn(labelsOn); labelsRef.current?.setVisible(labelsOn); }, [labelsOn]);
  useEffect(() => { try { localStorage.setItem('mwuk_warning_names', namesOn ? '1' : '0'); } catch { /* blocked */ } }, [namesOn]);

  /* ── the warnings ──────────────────────────────────────────────────────── */
  const mappable = useMemo(() => warnings
    .map((w) => { const area = areaOf(w); return area ? { ...w, polygons: area } : null; })
    .filter((w) => w && phaseOf(w, now) !== 'ended'), [warnings, now]);
  const shown = useMemo(() => mappable.filter((w) => (phaseOf(w, now) === 'inforce' ? showInForce : showUpcoming)
    && (!sevFilter.length || sevFilter.includes(w.severity))
    && (!typeFilter.length || typeFilter.includes(w.type))), [mappable, now, showInForce, showUpcoming, sevFilter, typeFilter]);
  const day = days[dayIdx];
  const forDay = useMemo(() => mappable.filter((w) => activeOn(w, day)), [mappable, day]);
  const visible = useMemo(() => shown.filter((w) => activeOn(w, day)), [shown, day]);
  const counts = useMemo(() => ({
    inforce: mappable.filter((w) => phaseOf(w, now) === 'inforce').length,
    upcoming: mappable.filter((w) => phaseOf(w, now) === 'upcoming').length,
  }), [mappable, now]);
  const types = useMemo(() => [...new Set(mappable.map((w) => w.type).filter(Boolean))].sort(), [mappable]);
  const dayPeak = useMemo(() => days.map((d) => {
    const on = shown.filter((w) => activeOn(w, d));
    return on.length ? on.reduce((b, w) => ((RANK[w.severity] || 1) > (RANK[b] || 1) ? w.severity : b), on[0].severity) : null;
  }), [shown, days]);
  /* the warning open in the sheet, by its id, so a new version of it replaces the old as it arrives */
  const selected = selectedKey ? mappable.find((w) => warningKey(w) === selectedKey) || null : null;
  useEffect(() => { if (selectedKey && !selected) setSelectedKey(null); }, [selectedKey, selected]);
  /* a warning by its address, /Warnings?w=its id (30 Dec 2026): on a phone it is a page of its own (WarningPage.jsx) and going back closes it; on a
     computer it opens in the sheet. A place's page links here with it ("Further Detail"). */
  const loc = useLocation(), nav = useNavigate(), asked = new URLSearchParams(loc.search).get('w');
  const byLink = asked ? warnings.find((w) => [w.warningId, w.id, warningKey(w)].some((x) => x != null && String(x) === asked)) || null : null;
  const paged = useMemo(() => (byLink ? { ...byLink, polygons: areaOf(byLink) || [] } : null), [byLink]);
  const linked = byLink ? warningKey(byLink) : null, [phone, setPhone] = useState(onPhone);
  useEffect(() => { const on = () => setPhone(onPhone()); window.addEventListener('resize', on); return () => window.removeEventListener('resize', on); }, []);
  useEffect(() => {
    if (!byLink) return;
    const i = days.findIndex((d) => activeOn(byLink, d));
    if (i >= 0) setDayIdx((now) => (activeOn(byLink, days[now]) ? now : i));
    if (!onPhone()) { setSelectedKey(linked); nav('/Warnings', { replace: true }); }
  }, [linked]); // eslint-disable-line react-hooks/exhaustive-deps
  const openWarning = (key) => { if (onPhone()) nav(`/Warnings?w=${encodeURIComponent(key)}`, { state: { back: true } }); else { setSelectedKey(key); setDetent('mid'); } };
  const openRef = useRef(openWarning);
  openRef.current = openWarning;
  const closePage = useCallback(() => { if (loc.state?.back) nav(-1); else nav('/Warnings', { replace: true }); }, [loc.state, nav]);
  /* another day: the open warning stays open if it is on that day too */
  useEffect(() => { setSelectedKey((k) => { const w = k && mappable.find((x) => warningKey(x) === k); return w && activeOn(w, day) ? k : null; }); }, [dayIdx]); // eslint-disable-line react-hooks/exhaustive-deps

  /* the days other than this one with something on them, for the empty screen */
  const others = useMemo(() => days.map((d, i) => ({ i, d, list: shown.filter((w) => activeOn(w, d)) })).filter((x) => x.i !== dayIdx && x.list.length), [days, shown, dayIdx]);
  const jumpTo = others.find((x) => x.i > dayIdx)?.i ?? others[others.length - 1]?.i ?? null;
  const othersText = (() => {
    if (!others.length) return '';
    const n = new Set(others.flatMap((x) => x.list.map(warningKey))).size;
    const names = others.length === 1 ? [longDate(others[0].d)] : others.map((x) => shortDate(x.d));
    const joined = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
    return `${n === 1 ? 'A warning has' : 'Warnings have'} been issued for ${joined}`;
  })();
  const empty = !loading && visible.length === 0;
  const hiddenHere = forDay.length - visible.length;    // on this day, but switched off

  /* ── framing ──────────────────────────────────────────────────────────── */
  /* clear of the glass: the header above, the day strip (or the sheet) below, the sheet at the side on a computer */
  const framing = (side) => {
    const root = rootRef.current?.getBoundingClientRect();
    if (!root) return { padding: [40, 40] };
    const topGap = Math.max(20, (topRef.current?.getBoundingClientRect().bottom ?? root.top) - root.top + 14);
    const phone = window.matchMedia?.(PHONE).matches;
    /* the sheet where it settles (offsetTop and offsetLeft ignore its sliding in) */
    const sheet = side ? sheetRef.current : null;
    if (sheet && phone) return { paddingTopLeft: [18, topGap], paddingBottomRight: [18, Math.max(40, root.height - sheet.offsetTop + 14)], maxZoom: 9 };
    const stripTop = daysRef.current?.getBoundingClientRect().top ?? root.bottom;
    const bottomGap = Math.max(20, root.bottom - stripTop + 14);
    if (sheet) return { paddingTopLeft: [24, topGap], paddingBottomRight: [Math.max(24, root.width - sheet.offsetLeft + 18), bottomGap], maxZoom: 9 };
    return { paddingTopLeft: [18, topGap], paddingBottomRight: [18, bottomGap] };
  };
  const frame = (force = false, glide = false) => {
    const map = mapRef.current;
    if (!map || (movedRef.current && !force)) return;
    /* not while the tab is kept out of sight (it has no size then, and a fit to nothing lands anywhere): the
       map is framed again the moment it has its size back */
    const box = mapEl.current?.getBoundingClientRect();
    if (!box || box.width < 2 || box.height < 2) return;
    const f = fitRef.current;
    const clear = framing(f.side);
    try { if (glide && map._loaded && framedRef.current) map.flyToBounds(f.target, { ...clear, duration: 0.75, easeLinearity: 0.35 }); else { map.stop(); map.fitBounds(f.target, { ...clear, animate: false }); } framedRef.current = true; } catch { /* not laid out yet */ }
  };

  /* ── the map, made once ────────────────────────────────────────────────── */
  useEffect(() => {
    const el = mapEl.current;
    if (!el || mapRef.current) return undefined;
    const map = L.map(el, { center: [54.6, -3.2], zoom: 5, zoomControl: false, attributionControl: false, zoomSnap: 0.25, minZoom: 4, maxZoom: 11 });
    tilesRef.current = L.tileLayer(basemap(isDark), { maxZoom: 12, detectRetina: true }).addTo(map);
    if (import.meta.env.DEV) el.__map = map;
    L.control.zoom({ position: 'bottomleft' }).addTo(map);
    mapRef.current = map;
    labelsRef.current = attachPlaceLabels(L, map, { dark: isDark, visible: labelsOn, extraTiers: 1, filter: (lat, lon) => insideGeometries(geomsRef.current, lat, lon) });
    /* the reader's own moves stop the re-framing until the warnings change */
    const mine = () => { movedRef.current = true; };
    ['mousedown', 'touchstart', 'wheel'].forEach((ev) => el.addEventListener(ev, mine, { passive: true }));
    const ro = new ResizeObserver(() => { map.invalidateSize({ animate: false }); frame(); });
    ro.observe(el);
    return () => {
      ro.disconnect();
      ['mousedown', 'touchstart', 'wheel'].forEach((ev) => el.removeEventListener(ev, mine));
      labelsRef.current?.remove?.();
      map.remove();
      mapRef.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* light or dark with the app */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    /* a new layer, never setUrl (9 Dec 2026, "for some reason we are over Turkey, not the UK"): redrawn in place,
       Leaflet asked for tiles at the map's own zoom, which rests between whole levels here ("tile/5.25/11/18"),
       and the tile server answered with the Black Sea. lib/leafletMend mends that in Leaflet itself as well. */
    if (tilesRef.current?._url !== basemap(isDark)) {
      if (tilesRef.current) map.removeLayer(tilesRef.current);
      tilesRef.current = L.tileLayer(basemap(isDark), { maxZoom: 12, detectRetina: true }).addTo(map);
    }
    labelsRef.current?.remove?.();
    labelsRef.current = attachPlaceLabels(L, map, { dark: isDark, visible: labelsOn, extraTiers: 1, filter: (lat, lon) => insideGeometries(geomsRef.current, lat, lon) });
  }, [isDark]); // eslint-disable-line react-hooks/exhaustive-deps

  /* an empty day holds the map still on the whole of the UK */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    ['dragging', 'touchZoom', 'doubleClickZoom', 'scrollWheelZoom', 'boxZoom', 'keyboard'].forEach((h) => { if (map[h]) (empty ? map[h].disable() : map[h].enable()); });
    /* and shows the whole of the UK, however it had been moved */
    if (empty) { fitRef.current = { ...fitRef.current, target: UK, side: false }; movedRef.current = false; requestAnimationFrame(() => frame(true, true)); }
  }, [empty]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── the warnings drawn ────────────────────────────────────────────────── */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    /* each warning keeps its shape and its tag while it stays on the map: what comes fades in, what goes fades out, so one day turns into the next
       (30 Dec 2026, the user: "add a smooth animation between days"). All of it was taken off and drawn again before, in one jump. */
    const have = layersRef.current, wanted = new Set(visible.map(warningKey));
    const leave = (layers) => { layers.forEach((l) => l.getElement?.()?.classList.add('is-leaving')); setTimeout(() => layers.forEach((l) => { try { l.remove(); } catch { /* gone */ } }), FADE); };
    [...have].forEach(([key, had]) => { if (!wanted.has(key)) { have.delete(key); leave([...had.polys, had.tag].filter(Boolean)); } });
    const ordered = [...visible].sort((a, b) => (RANK[a.severity] || 1) - (RANK[b.severity] || 1));   // the worst on top
    const drawn = [], picked = [];
    ordered.forEach((w) => {
      const key = warningKey(w), isSel = key === selectedKey, dim = selectedKey && !isSel, hex = SEV_HEX[w.severity] || SEV_HEX.Yellow;
      const look = { color: hex, fillColor: hex, weight: isSel ? 3 : 2, opacity: dim ? 0.5 : 1, fillOpacity: dim ? 0.14 : isSel ? 0.46 : 0.34 };
      const version = [w.severity, w.type, w.validFrom, w.validTo, w.warningVersion, w.modifiedDate, w.updated_date, isUpdated(w)].join('|');
      let had = have.get(key);
      if (had && had.version !== version) { leave([...had.polys, had.tag].filter(Boolean)); had = null; }
      if (had) had.polys.forEach((p) => { p.setStyle(look); p.bringToFront(); });
      else {
        had = { version, polys: [], tag: null };
        w.polygons.forEach((g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).forEach((rings) => {
          const poly = L.polygon(rings.map((r) => r.map(([lng, lat]) => [lat, lng])), { ...look, className: 'wm-area' }).addTo(map);
          poly.on('click', () => openRef.current(key));
          had.polys.push(poly);
        }));
        have.set(key, had);
      }
      drawn.push(...had.polys);
      if (isSel) picked.push(...had.polys);
      if (had.tag && !namesOn) { leave([had.tag]); had.tag = null; }
      if (had.tag) had.tag.setZIndexOffset(isSel ? 2000 : 1000);
      else if (namesOn && had.polys.length) {
        const size = (p) => { const b = p.getBounds(); return (b.getNorth() - b.getSouth()) * (b.getEast() - b.getWest()); };
        const biggest = had.polys.reduce((m, p) => (size(p) > size(m) ? p : m));
        let at;
        try { at = biggest.getCenter(); } catch { at = biggest.getBounds().getCenter(); }
        had.tag = L.marker(at, { icon: L.divIcon({ className: 'wm-tag-icon', iconSize: [0, 0], html: tagHtml(w) }), zIndexOffset: isSel ? 2000 : 1000, keyboard: false, title: `${w.severity} ${w.type} warning` }).addTo(map);
        had.tag.on('click', () => openRef.current(key));
      }
    });
    geomsRef.current = visible.flatMap((w) => w.polygons);
    labelsRef.current?.setFilter((lat, lon) => insideGeometries(geomsRef.current, lat, lon));

    /* framed again only when what is on the map changes (or a warning is opened), not on a redraw */
    const key = `${dayIdx}|${visible.map(warningKey).join(',')}|${selectedKey || ''}`;
    if (fitRef.current.key !== key) {
      let target = UK;
      if (picked.length) { try { target = L.featureGroup(picked).getBounds(); } catch { /* the UK */ } }
      else if (drawn.length) { try { target = L.featureGroup(drawn).getBounds(); } catch { /* the UK */ } }
      fitRef.current = { key, target, side: !!picked.length };
      movedRef.current = false;
      /* after the sheet has its size */
      requestAnimationFrame(() => frame(true, true));
    }
  }, [visible, selectedKey, namesOn, dayIdx]); // eslint-disable-line react-hooks/exhaustive-deps

  /* the sheet changing height moves the framing with it, once it has settled */
  useEffect(() => {
    if (!selected) return undefined;
    const t = setTimeout(() => frame(true), 340);
    return () => clearTimeout(t);
  }, [detent]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── the sheet on a phone: drag the handle or its head up for all of it, down to make it smaller or put it away ── */
  const drag = useRef(null);
  const sheetDrag = {
    down: (e) => {
      const el = sheetRef.current;
      if (!el || !window.matchMedia?.(PHONE).matches || (e.pointerType === 'mouse' && e.button !== 0)) return;
      if (e.target.closest('button, a, input, select, textarea') || !e.target.closest('.wm-grab, .ws-head, .ws-pills')) return;
      drag.current = { id: e.pointerId, y0: e.clientY, t0: performance.now(), dy: 0, h0: el.offsetHeight };
      try { el.setPointerCapture(e.pointerId); } catch { /* follows without */ }
      el.style.transition = 'none';
    },
    move: (e) => {
      const d = drag.current, el = sheetRef.current;
      if (!d || e.pointerId !== d.id || !el) return;
      d.dy = e.clientY - d.y0;
      if (d.dy < 0) { el.style.transform = ''; el.style.height = `${Math.min(d.h0 - d.dy, el.parentElement.clientHeight - 70)}px`; }
      else { el.style.height = ''; el.style.transform = `translateY(${d.dy}px)`; }
    },
    up: (e) => {
      const d = drag.current, el = sheetRef.current;
      if (!d || e.pointerId !== d.id || !el) return;
      drag.current = null;
      const speed = d.dy / Math.max(1, performance.now() - d.t0);
      el.style.transition = '';
      el.style.height = '';
      if (d.dy < -50 || speed < -0.5) { el.style.transform = ''; setDetent('full'); return; }
      if (d.dy > Math.min(120, d.h0 * 0.3) || speed > 0.6) {
        if (detent === 'full') { el.style.transform = ''; setDetent('mid'); return; }
        el.style.transform = `translateY(${d.h0 + 30}px)`;
        setTimeout(() => { setSelectedKey(null); if (sheetRef.current) sheetRef.current.style.transform = ''; }, 200);
        return;
      }
      el.style.transform = '';
    },
  };
  sheetDrag.cancel = sheetDrag.up;

  /* "Save picture": the warning as a picture to keep or share, wide or tall (components/warnings/SavePicture.jsx) */
  const logoUrl = useLogo();

  /* Escape closes the warning, then the filters */
  useEffect(() => {
    const onKey = (e) => { if (e.key !== 'Escape') return; if (selectedKey) setSelectedKey(null); else setFiltersOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedKey]);

  /* the mark behind the day on show slides to it */
  const thumbRef = useRef(null);
  useLayoutEffect(() => {
    const strip = daysRef.current, put = () => { const on = strip?.querySelector('.wm-day.is-on'), t = thumbRef.current; if (on && t) { t.style.width = `${on.offsetWidth}px`; t.style.transform = `translateX(${on.offsetLeft}px)`; } };
    put();
    if (!strip) return undefined;
    const ro = new ResizeObserver(put);
    ro.observe(strip);
    return () => ro.disconnect();
  }, [dayIdx, dayPeak]);

  const toggle = (list, set, v) => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  /* how many filters are narrowing the map (In force or Upcoming off counts as one each) */
  const extraFilters = sevFilter.length + typeFilter.length + (showInForce ? 0 : 1) + (showUpcoming ? 0 : 1);

  return (
    /* touches are not stopped here (they were for the pull-to-refresh, now gone): the map follows a pinch from the
       document, where Leaflet's TouchZoom listens */
    <div ref={rootRef} className={`wm${isDark ? '' : ' is-light'}${empty ? ' is-empty' : ''}${selected ? ' has-sheet' : ''}`} style={{ '--wm-top': `${topOffset}px` }}>
      <div ref={mapEl} className="wm-map" aria-label="Map of the UK's weather warnings" />

      {/* a day with nothing on it: the map greyed out and held still, and the news in the middle */}
      {empty && (
        <div className="wm-veil">
          <div className="wm-none" role="status">
            <span className={`wm-none-mark${unread ? ' is-unread' : ''}`} aria-hidden="true">{unread ? <CloudOff strokeWidth={2.2} /> : <Check strokeWidth={2.6} />}</span>
            <b>{hiddenHere > 0 ? 'Nothing to show' : unread ? 'The warnings could not be loaded' : 'No warnings in force'}</b>
            {hiddenHere > 0 && (
              <button type="button" className="wm-none-go" onClick={() => { setShowInForce(true); setShowUpcoming(true); setSevFilter([]); setTypeFilter([]); }}>
                {hiddenHere === 1 ? '1 warning is switched off here: show it' : `${hiddenHere} warnings are switched off here: show them`}
              </button>
            )}
            {hiddenHere === 0 && othersText && (
              <button type="button" className="wm-none-go" onClick={() => jumpTo != null && setDayIdx(jumpTo)}>
                {othersText}<ChevronRight aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* the header (17 Nov 2026, at the user's request): "Warnings" written on the map, and the filters and the
          archive beside it as two buttons of Liquid Glass; it goes while a warning's sheet is open */}
      <div ref={topRef} className="wm-top">
        <div className="wm-top-row">
          <h1 className="lq-title wm-h1">Warnings</h1>
          <button type="button" className={`lq lq-btn is-round${filtersOpen ? ' is-on' : ''}`} aria-expanded={filtersOpen}
            aria-label={extraFilters ? `Filters, ${extraFilters} on` : 'Filters'} onClick={() => setFiltersOpen((v) => !v)}>
            <SlidersHorizontal />{extraFilters > 0 && <span className="lq-badge">{extraFilters}</span>}
          </button>
          {mappable.length > 0 && <SavePicture className="lq lq-btn is-round" all={mappable} start={visible} dark={isDark} logoUrl={logoUrl} />}
          <button type="button" className="lq lq-btn" onClick={() => setArchiveOpen(true)} title="Every past warning" aria-label="Archive">
            <History /><span>Archive</span>
          </button>
        </div>
        {banner}
      </div>

      {filtersOpen && (
        <div className="wm-pop wm-glass is-strong" style={{ top: (topRef.current?.offsetTop || 0) + (topRef.current?.offsetHeight || 0) + 8 }}>
          {/* in force and upcoming, both on to start with */}
          <div className="wm-pop-row">
            <span className="wm-label">Show</span>
            <button type="button" className={`wm-switch${showInForce ? ' is-on' : ''}`} aria-pressed={showInForce} onClick={() => setShowInForce((v) => !v)}>
              <i className="is-inforce" />In force<em>{counts.inforce}</em>
            </button>
            <button type="button" className={`wm-switch${showUpcoming ? ' is-on' : ''}`} aria-pressed={showUpcoming} onClick={() => setShowUpcoming((v) => !v)}>
              <i className="is-upcoming" />Upcoming<em>{counts.upcoming}</em>
            </button>
          </div>
          <div className="wm-pop-row">
            <span className="wm-label">Severity</span>
            {SEV_ORDER.map((s) => (
              <button key={s} type="button" className="wm-chip" aria-pressed={sevFilter.includes(s)} onClick={() => toggle(sevFilter, setSevFilter, s)}>
                <i style={{ background: SEV_HEX[s] }} />{s}
              </button>
            ))}
          </div>
          <div className="wm-pop-row">
            <span className="wm-label">Type</span>
            {types.length === 0 && <span className="wm-soft">No warnings to filter</span>}
            {types.map((t) => <button key={t} type="button" className="wm-chip" aria-pressed={typeFilter.includes(t)} onClick={() => toggle(typeFilter, setTypeFilter, t)}>{t}</button>)}
          </div>
          <div className="wm-pop-row">
            <span className="wm-label">On the map</span>
            <button type="button" className="wm-chip" aria-pressed={namesOn} onClick={() => setNamesOn((v) => !v)}><Tag />Warning names</button>
            <button type="button" className="wm-chip" aria-pressed={labelsOn} onClick={() => setLabelsOn((v) => !v)}><MapPin />Places</button>
          </div>
          {extraFilters > 0 && <button type="button" className="wm-btn" style={{ alignSelf: 'flex-start' }} onClick={() => { setSevFilter([]); setTypeFilter([]); setShowInForce(true); setShowUpcoming(true); }}>Clear filters</button>}
        </div>
      )}

      {/* a week of days in one slim capsule, a dot in the colour of each day's worst warning */}
      <div ref={daysRef} className="wm-days lq" role="tablist" aria-label="Day">
        <i ref={thumbRef} className="wm-day-thumb" aria-hidden="true" />
        {days.map((d, i) => {
          const peak = dayPeak[i];
          return (
            <button key={i} type="button" role="tab" aria-selected={i === dayIdx} className={`wm-day${i === dayIdx ? ' is-on' : ''}`} onClick={() => setDayIdx(i)}
              aria-label={`${d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}${peak ? `, ${peak.toLowerCase()} warning` : ''}`}>
              {i === 0 ? 'Today' : d.toLocaleDateString('en-GB', { weekday: 'short' })}
              {peak && <i className="wm-day-dot" style={{ background: SEV_HEX[peak] }} />}
            </button>
          );
        })}
      </div>

      {/* the warning, in full */}
      {selected && (
        <div key={warningKey(selected)} ref={sheetRef} className={`wm-sheet wm-glass is-strong is-${detent}`}
          onPointerDown={sheetDrag.down} onPointerMove={sheetDrag.move} onPointerUp={sheetDrag.up} onPointerCancel={sheetDrag.cancel}>
          <div className="wm-grab" aria-hidden="true"><i /></div>
          <WarningSheet warning={selected} now={now} onClose={() => setSelectedKey(null)}
            actions={(
              <SavePicture className="wm-btn wm-icon" warning={selected} all={mappable} dark={isDark} logoUrl={logoUrl} />
            )} />
        </div>
      )}

      {active && phone && paged && <WarningPage warning={paged} all={mappable} dark={isDark} logoUrl={logoUrl} onClose={closePage} />}

      <WarningsArchiveModal isOpen={archiveOpen} onClose={() => setArchiveOpen(false)} />
    </div>
  );
}
