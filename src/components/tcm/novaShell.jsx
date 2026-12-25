/* The page the TCM NOVA view is laid out on, in pieces, so MWUK FROST's view is the same page with its own layers
   (17 Dec 2026, the user: FROST "as an option to select and have the view for it the same as on the TCM views"):
   the header bar with the run picker, the day tabs, the headline card, the days and layers down the left, the tabs
   over the right-hand column, the bars under the map, and the UK map itself. pages/TCMNova.jsx and
   pages/TCMFrost.jsx fill them in; nothing here knows either model. */
import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import '@/lib/leafletFixes';
import 'leaflet/dist/leaflet.css';
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { runWhen } from '@/lib/runWords';
import { AREAS } from '@/lib/stormArea';
import { STYLES, citiesFrom, styleOf } from '@/lib/outlookPaint';

/* ── look (V3 light card style) ───────────────────────────────────────────── */
export const T = {
  bg: '#eef2f7', card: '#ffffff', border: 'rgba(15,23,42,0.09)', text: '#0f172a', mid: '#475569',
  faint: '#94a3b8', sky: '#0284c7', orange: '#ea580c', soft: '#f8fafc',
};
export const MONO = "'DM Mono',ui-monospace,monospace";
export const card = { background: T.card, border: `1px solid ${T.border}`, borderRadius: 16, boxShadow: '0 1px 3px rgba(15,23,42,0.05)' };
export const pill = (bg, color) => ({ background: bg, color, border: `1px solid ${T.border}`, borderRadius: 99, padding: '4px 10px', fontSize: '0.7rem', fontWeight: 700 });
export const btn = { display: 'grid', placeItems: 'center', width: 34, height: 34, borderRadius: 10, border: `1px solid ${T.border}`, background: '#fff', cursor: 'pointer', color: T.text };
const WIDE = { maxWidth: 1360, margin: '0 auto' };

export function SectionTitle({ icon: Icon, text }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.62rem', fontWeight: 800, letterSpacing: '0.12em', textTransform: 'uppercase', color: T.faint, fontFamily: MONO, padding: '2px 4px' }}>
      <Icon style={{ width: 13, height: 13 }} />{text}
    </div>
  );
}

/* Docks under the site's own sticky nav (56 px on desktop) and stays beneath its menus (z 45); on phones the site has
   a floating menu button top-right, so the bar leaves room for it rather than sliding under it. */
export function HeaderBar({ icon: Icon, title, status, good, sub, children }) {
  return (
    <>
      <style>{`.nova-bar{position:sticky;top:56px;z-index:40}.nova-bar-inner{padding:10px 16px}
        @media (max-width:767px){.nova-bar{top:0}.nova-bar-inner{padding:10px 56px 10px 12px}}`}</style>
      <div className="nova-bar" style={{ background: 'rgba(255,255,255,0.94)', backdropFilter: 'blur(8px)', borderBottom: `1px solid ${T.border}` }}>
        <div className="nova-bar-inner" style={{ ...WIDE, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ width: 34, height: 34, borderRadius: 10, background: 'linear-gradient(135deg,#0ea5e9,#6366f1)', display: 'grid', placeItems: 'center' }}>
            <Icon style={{ width: 18, height: 18, color: '#fff' }} />
          </div>
          <div style={{ marginRight: 'auto' }}>
            <div style={{ fontWeight: 900, fontSize: '1rem', display: 'flex', alignItems: 'center', gap: 8 }}>
              {title}
              <span style={{ ...pill(good ? '#dcfce7' : '#fef3c7', good ? '#15803d' : '#b45309'), padding: '1px 8px', fontSize: '0.6rem' }}>{status}</span>
            </div>
            <div style={{ fontSize: '0.6rem', letterSpacing: '0.14em', color: T.faint, fontFamily: MONO }}>{sub}</div>
          </div>
          {children}
        </div>
      </div>
    </>
  );
}

/* "Latest run: 15:00 today", or which earlier run is on show */
export const runLine = (at, latest) => `${latest ? 'Latest run' : 'Earlier run'}: ${runWhen(at)}`;

/* the days across the top. days: [{ key, label, short, word, colour, on }] */
export function DayTabs({ days, onPick }) {
  const many = days.length > 5;
  return (
    <div style={{ background: '#fff', borderBottom: `1px solid ${T.border}` }}>
      <div role="tablist" aria-label="Forecast day" style={{ ...WIDE, padding: '8px 16px', display: 'flex', gap: 6, overflowX: 'auto' }}>
        {days.map((d, i) => (
          <button key={d.key} type="button" role="tab" aria-selected={d.on} onClick={() => onPick(d)}
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: many ? '7px 4px' : '7px 14px', flex: many ? '1 1 0' : undefined, minWidth: 0,
              borderRadius: 10, cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap',
              border: `1px solid ${d.on ? '#0f172a' : T.border}`, background: d.on ? '#0f172a' : T.soft, color: d.on ? '#fff' : T.text }}>
            {!many && <span style={{ fontFamily: MONO, fontSize: '0.62rem', opacity: 0.75 }}>DAY {i + 1}</span>}
            <span style={{ fontWeight: 800, fontSize: '0.8rem' }}>{many ? d.short : d.label}</span>
            <span style={{ width: 8, height: 8, borderRadius: 99, background: d.colour, flex: 'none' }} title={d.word} />
          </button>
        ))}
      </div>
    </div>
  );
}

/* the headline: the day's risk, the run it comes from, and the day's highest value */
export function HeadlineCard({ icon: Icon, colour, eyebrow, title, text, chip, value, unit, valueLabel }) {
  return (
    <div style={{ ...card, padding: '18px 22px', marginBottom: 16, background: `linear-gradient(120deg, ${colour}1f, #ffffff 60%)`, display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
      <div style={{ flex: 1, minWidth: 260 }}>
        <div style={{ fontSize: '0.66rem', fontFamily: MONO, letterSpacing: '0.12em', color: T.faint }}>{eyebrow}</div>
        <h1 style={{ margin: '4px 0 2px', fontSize: '1.9rem', fontWeight: 900, display: 'flex', alignItems: 'center', gap: 10 }}>
          <Icon style={{ color: colour, width: 28, height: 28 }} />
          {title}
        </h1>
        <div style={{ fontSize: '0.8rem', color: T.mid, lineHeight: 1.5 }}>{text}</div>
      </div>
      <div style={{ textAlign: 'center' }}>
        <div style={{ ...pill('#fff', colour), fontSize: '0.8rem', fontWeight: 900 }}>{chip}</div>
        <div style={{ fontSize: '2.2rem', fontWeight: 900, fontFamily: MONO, marginTop: 4 }}>{value}<span style={{ fontSize: '0.9rem', color: T.faint }}>{unit}</span></div>
        <div style={{ fontSize: '0.58rem', color: T.faint, letterSpacing: '0.12em' }}>{valueLabel}</div>
      </div>
    </div>
  );
}

/* the two columns: days and layers on the left, the map and its tabs on the right */
export function Columns({ left, right }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(240px, 300px) 1fr', gap: 16 }} className="nova-grid">
      {/* in one column the day tabs at the top are enough: a long list of days (.nova-long-days) would push the map away */}
      <style>{'@media (max-width: 900px){ .nova-grid{ grid-template-columns: 1fr !important; } .nova-long-days{ display: none; } }'}</style>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>{left}</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>{right}</div>
    </div>
  );
}

/* the days again, down the left, each with its risk in words */
export function DayList({ days, onPick }) {
  return days.map((d, i) => (
    <button key={d.key} type="button" onClick={() => onPick(d)} aria-pressed={d.on}
      style={{ display: 'flex', width: '100%', alignItems: 'center', gap: 10, padding: '9px 10px', marginTop: 6, borderRadius: 12, cursor: 'pointer', fontFamily: 'inherit',
        color: T.text, background: d.on ? '#f1f5f9' : '#fff', border: `1px solid ${d.on ? '#334155' : T.border}`, textAlign: 'left' }}>
      <span style={{ ...pill(T.soft, T.mid), fontFamily: MONO, fontSize: '0.6rem' }}>DAY {i + 1}</span>
      <span style={{ flex: 1, fontWeight: 800, fontSize: '0.82rem' }}>{d.label}</span>
      <span style={{ fontSize: '0.62rem', fontWeight: 800, color: d.ink || d.colour }}>{d.word}</span>
    </button>
  ));
}

/* what the map can show, each with its highest value. items: [{ key, label, icon, value, share, colour }] (value
   null: not in this run) */
export function LayerList({ items, current, onPick, valueWidth = 32, barWidth = 50 }) {
  return items.map(({ key, label, icon: Icon, value, share, colour }) => {
    const avail = value != null, on = current === key;
    return (
      <button key={key} type="button" disabled={!avail} onClick={() => onPick(key)} aria-pressed={on} title={avail ? '' : 'Not produced by this product'}
        style={{ display: 'flex', width: '100%', alignItems: 'center', gap: 10, padding: '9px 10px', marginTop: 6, borderRadius: 12, fontFamily: 'inherit',
          cursor: avail ? 'pointer' : 'not-allowed', opacity: avail ? 1 : 0.45, textAlign: 'left', color: T.text,
          background: on ? '#fff7ed' : '#fff', border: `1px solid ${on ? '#fdba74' : T.border}` }}>
        <Icon style={{ width: 16, height: 16, color: on ? T.orange : T.mid }} />
        <span style={{ flex: 1, fontWeight: 700, fontSize: '0.8rem' }}>{label}</span>
        <span style={{ width: barWidth, height: 5, borderRadius: 9, flex: 'none', background: '#e2e8f0', overflow: 'hidden' }}>
          <span style={{ display: 'block', height: '100%', width: `${Math.round(Math.max(0, Math.min(1, share || 0)) * 100)}%`, background: colour }} />
        </span>
        <span style={{ fontFamily: MONO, fontSize: '0.72rem', width: valueWidth, textAlign: 'right', whiteSpace: 'nowrap' }}>{avail ? value : '—'}</span>
      </button>
    );
  });
}

/* the tabs over the right-hand column. tabs: [[id, name, icon]] */
export function TabRow({ tabs, tab, setTab }) {
  return (
    <div role="tablist" aria-label="View" style={{ ...card, padding: 6, display: 'flex', gap: 4, flexWrap: 'wrap' }}>
      {tabs.map(([k, l, I]) => (
        <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '9px 14px', borderRadius: 11, cursor: 'pointer', fontFamily: 'inherit', fontWeight: 700, fontSize: '0.8rem',
            border: 'none', background: tab === k ? '#e0f2fe' : 'transparent', color: tab === k ? T.sky : T.mid }}>
          <I style={{ width: 14, height: 14 }} />{l}
        </button>
      ))}
    </div>
  );
}

/* under the map: what time is on show, and the switch between whole days and single times */
export function WholeDayBar({ title, notes, checked, onChange, label }) {
  return (
    <div style={{ ...card, padding: '10px 12px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
      <div style={{ fontWeight: 900, fontSize: '0.95rem' }}>{title}</div>
      {notes}
      <label style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: '0.78rem', fontWeight: 800, cursor: 'pointer' }}>
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ accentColor: T.sky }} />
        {label}
      </label>
    </div>
  );
}

/** One of a few, side by side. items: [{ id, name }] */
export function Switch({ label, items, value, onPick }) {
  return (
    <div role="radiogroup" aria-label={label} style={{ display: 'inline-flex', background: T.soft, border: `1px solid ${T.border}`, borderRadius: 11, padding: 3 }}>
      {items.map((x) => (
        <button key={x.id} type="button" role="radio" aria-checked={value === x.id} onClick={() => onPick(x.id)}
          style={{ border: 0, borderRadius: 8, padding: '7px 13px', cursor: 'pointer', fontFamily: 'inherit', fontSize: '0.78rem', fontWeight: 800, whiteSpace: 'nowrap',
            background: value === x.id ? '#0f172a' : 'transparent', color: value === x.id ? '#fff' : T.mid }}>{x.name}</button>
      ))}
    </div>
  );
}

/* single times: back, play, next, and a slider through the run */
export function TimeBar({ title, badges, count, index, onIndex, playing, setPlaying, onPrev, onNext, ends, children }) {
  return (
    <div style={{ ...card, padding: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" onClick={onPrev} aria-label="Previous time" style={btn}><ChevronLeft style={{ width: 16, height: 16 }} /></button>
        <button type="button" onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause' : 'Play'} style={btn}>
          {playing ? <Pause style={{ width: 16, height: 16 }} /> : <Play style={{ width: 16, height: 16 }} />}
        </button>
        <button type="button" onClick={onNext} aria-label="Next time" style={btn}><ChevronRight style={{ width: 16, height: 16 }} /></button>
        <div style={{ fontWeight: 900, fontSize: '0.95rem', marginLeft: 6 }}>{title}</div>
        {badges}
      </div>
      <input type="range" min={0} max={Math.max(count - 1, 0)} value={Math.max(0, Math.min(index, count - 1))} aria-label="Forecast time"
        onChange={(e) => onIndex(Number(e.target.value))} style={{ width: '100%', marginTop: 10, accentColor: T.sky }} />
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.62rem', color: T.faint, fontFamily: MONO }}>
        {ends.map((x, i) => <span key={i}>{x}</span>)}
      </div>
      {children}
    </div>
  );
}

/* ── the map ──────────────────────────────────────────────────────────────── */
/* the grey map with its place names over the field, opened on an area (lib/stormArea.js: the UK and Ireland, Europe
   or North Africa). `style`: how the field is drawn, which says how far out its cities are named. Returns [ref for the div, ref to
   the Leaflet map]; `onMap` gets the map once, when it is made */
export function useAreaMap(onMap, area = AREAS.uk, style = 'hires') {
  const el = useRef(null), map = useRef(null), on = useRef(area), cities = citiesFrom(style);
  useEffect(() => {
    if (map.current) return;
    const m = L.map(el.current, { zoomControl: true, attributionControl: true, minZoom: on.current.minZoom, maxZoom: 10, zoomSnap: 0.25, scrollWheelZoom: 'center' }).fitBounds(on.current.view);
    setTimeout(() => { try { m.invalidateSize(); m.fitBounds(on.current.view); } catch { /* the view was left */ } }, 250);
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', { attribution: '© Esri' }).addTo(m);
    m.createPane('labels'); m.getPane('labels').style.zIndex = 650; m.getPane('labels').style.pointerEvents = 'none';
    map.current = m;
    onMap?.(m);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}', { pane: 'labels', minZoom: cities }).addTo(map.current);
    return () => { t.remove(); };
  }, [cities]);
  /* the other area picked */
  useEffect(() => {
    if (!map.current || on.current === area) return;
    on.current = area;
    /* at once, and the closer limit last: set first, it starts a zoom of its own, and Leaflet drops a view asked for meanwhile */
    const m = map.current;
    m.setMinZoom(Math.min(m.getMinZoom(), area.minZoom));
    m.fitBounds(area.view, { animate: false });
    m.setMinZoom(area.minZoom);
  }, [area]);
  return [el, map];
}
/* isolation: Leaflet's panes use z-index up to 1000; keep them inside the map so they never cover the sticky bars */
export const MAP_BOX = { height: 'min(72vh, 760px)', minHeight: 460, borderRadius: 14, overflow: 'hidden', background: '#e5e7eb', isolation: 'isolate', zIndex: 0, position: 'relative' };

/* ── how the levels are drawn ─────────────────────────────────────────────── */
/** Broad, Outlook or High resolution (lib/outlookPaint.js), kept for the next visit and shared by the pages. */
export function useMapStyle() {
  const [style, setStyle] = useState(() => { try { return styleOf(localStorage.getItem('tcm_map_style')); } catch { return styleOf(); } });
  useEffect(() => { try { localStorage.setItem('tcm_map_style', style); } catch { /* blocked */ } }, [style]);
  return [style, setStyle];
}
export function StylePick({ value, onPick }) {
  return (
    <div role="radiogroup" aria-label="Style" style={{ display: 'inline-flex', background: T.soft, border: `1px solid ${T.border}`, borderRadius: 10, padding: 2 }}>
      {STYLES.map((s) => (
        <button key={s.id} type="button" role="radio" aria-checked={value === s.id} title={s.note} onClick={() => onPick(s.id)}
          style={{ border: 0, borderRadius: 8, padding: '5px 11px', cursor: 'pointer', fontFamily: 'inherit', fontSize: '0.72rem', fontWeight: 750,
            background: value === s.id ? '#fff' : 'transparent', color: value === s.id ? T.text : T.mid, boxShadow: value === s.id ? '0 1px 3px rgba(15,23,42,0.16)' : 'none' }}>{s.name}</button>
      ))}
    </div>
  );
}
/** The areas a model is made for (lib/stormArea.js STORM_AREAS, SNOW_AREAS). area: the id of the one on show. */
export function AreaSwitch({ areas, area, onPick }) {
  return (
    <div role="radiogroup" aria-label="Area" style={{ display: 'inline-flex', background: T.soft, border: `1px solid ${T.border}`, borderRadius: 12, padding: 3 }}>
      {areas.map((a) => (
        <button key={a.id} type="button" role="radio" aria-checked={area === a.id} onClick={() => onPick(a.id)}
          style={{ border: 'none', cursor: 'pointer', borderRadius: 9, padding: '7px 13px', fontWeight: 800, fontSize: '0.74rem', fontFamily: 'inherit',
            background: area === a.id ? '#0f172a' : 'transparent', color: area === a.id ? '#fff' : T.mid }}>{a.short || a.name}</button>
      ))}
    </div>
  );
}
/** What the map says under the mouse: on the map itself, bottom left, so nothing on the page moves when it comes and goes. */
export function UnderMouse({ children }) {
  return (
    <div style={{ position: 'absolute', left: 18, bottom: 18, zIndex: 700, pointerEvents: 'none', maxWidth: 'calc(100% - 220px)', background: 'rgba(255,255,255,0.96)', color: T.text, border: `1px solid ${T.border}`,
      borderRadius: 10, padding: '6px 11px', fontSize: '0.76rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums', boxShadow: '0 2px 10px rgba(15,23,42,0.14)' }}>{children}</div>
  );
}
/** A map's key. items: [{ label, css }] */
export function KeyRow({ name, items, unit = null }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 10px' }}>
      <span style={{ fontSize: '0.76rem', fontWeight: 800, color: T.text, marginRight: 2 }}>{name}</span>
      {items.map((k) => (
        <span key={k.label} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.72rem', fontWeight: 600, color: T.mid, fontVariantNumeric: 'tabular-nums' }}>
          <span style={{ width: 18, height: 11, borderRadius: 3, background: k.css }} />{k.label}
        </span>
      ))}
      {unit && <span style={{ fontSize: '0.72rem', color: T.mid }}>{unit}</span>}
    </div>
  );
}
