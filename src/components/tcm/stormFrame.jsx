/* The frame of the TCM & MWUK page on computers and tablets (25 December 2026, the user: "Make the PC and tablet TCM page look less AI
   generated and be along the new style lines"): the flat look of the site's Model Data page. One bar across the top with the models,
   the area and the run; the map edge to edge with its layers in a plain list beside it; its key along its foot; the days and the hours
   under that; and what explains it all in plain sections below. No cards, no capsules, no gradients.

   It knows no model: pages/TCMNova.jsx (TCM NOVA and Hyper-Short), pages/TCMFrost.jsx (MWUK FROST) and pages/TCMOutlooksV3.jsx fill it in,
   and pages/TCMOutlooks.jsx says which of them is on show. Its look is storm-frame.css. Phones have components/tcm/TCMScreen.jsx. */
import { useImmersive } from '@/components/app/immersive';
import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import L from 'leaflet';
import '@/lib/leafletFixes';
import 'leaflet/dist/leaflet.css';
import { ChevronDown, ChevronLeft, ChevronRight, CloudLightning, CloudSnow, Maximize, Minus, Moon, Pause, Play, Plus, Sun, X } from 'lucide-react';
import { runWhen } from '@/lib/runWords';
import { AREAS } from '@/lib/stormArea';
import { STYLES, citiesFrom } from '@/lib/outlookPaint';
import { RunList } from '@/components/tcm/runList';
import './storm-frame.css';

export const MODELS = [
  { id: 'nova', name: 'TCM NOVA', what: 'Thunderstorms for the UK, Europe and North Africa, four days ahead', path: '/TCMNova' },
  { id: 'hyper', name: 'Hyper-Short', what: 'Rain and storms over the UK and Ireland, 24 hours ahead', path: '/TCMHyper' },
  { id: 'frost', name: 'MWUK FROST', what: 'Snow for the UK and Europe, ten days ahead', path: '/TCMFrost' },
  { id: 'v3', name: 'TCM V3', what: 'Thunderstorm risk areas, three days ahead', path: '/TCMOutlooks' },
];

/* light or dark: one switch for all four, kept for the next visit under the name TCM V3 has always kept it by */
const LOOK = 'tcm_light_mode_v2';
export function usePageLook() {
  const [dark, setDark] = useState(() => { try { return localStorage.getItem(LOOK) === 'false'; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem(LOOK, String(!dark)); } catch { /* blocked */ } }, [dark]);
  return [dark, setDark];
}
/** Which model is on show and how to go to another, and the look: { engine, setEngine, dark, setDark }. */
export const StormPage = createContext({ engine: 'nova', setEngine: () => {}, dark: false, setDark: () => {} });
export const useStormPage = () => useContext(StormPage);

/** The page: everything of a model goes in here. */
export function Frame({ children }) {
  const { dark } = useStormPage();
  return <div className={`sf${dark ? ' is-dark' : ''}`}>{children}</div>;
}

/* ── the bar ──────────────────────────────────────────────────────────────── */
/** The models, then what this one is asked for (`children`), then what can be done with it (`acts`). outlook: the 3-day outlook made from
    this model, 'storm' or 'snow', for the UK or for Europe (`europe`). */
export function Bar({ children, acts = null, outlook = null, europe = false }) {
  const { engine, setEngine, dark, setDark } = useStormPage(), where = europe ? '?area=europe' : '';
  return (
    <div className="sf-bar">
      <h1 className="sf-hidden">TCM & MWUK</h1>
      <div className="sf-tabs" role="tablist" aria-label="Model">
        {MODELS.map((m) => <button key={m.id} type="button" role="tab" aria-selected={engine === m.id} title={m.what} className={`sf-tab${engine === m.id ? ' is-on' : ''}`} onClick={() => setEngine(m.id)}>{m.name}</button>)}
      </div>
      <div className="sf-picks"><i className="sf-sep" aria-hidden="true" />{children}</div>
      <div className="sf-acts">
        {acts}
        {outlook && (
          <Link className="sf-act is-far" to={`${outlook === 'snow' ? '/SnowOutlook' : '/TCMOutlook'}${where}`} title={outlook === 'snow' ? 'Snow Outlook for the next three days, with a map on the days with a real chance' : 'Thunderstorm Outlook for the next three days, with a map on the days with a real chance'}>
            {outlook === 'snow' ? <CloudSnow aria-hidden="true" /> : <CloudLightning aria-hidden="true" />}<span>{outlook === 'snow' ? '3-day snow outlook' : '3-day storm outlook'}</span>
          </Link>
        )}
        <button type="button" className="sf-act" onClick={() => setDark((d) => !d)} aria-label={dark ? 'Light map' : 'Dark map'} title={dark ? 'Light map' : 'Dark map'}>{dark ? <Sun /> : <Moon />}</button>
      </div>
    </div>
  );
}
export const Sep = () => <i className="sf-sep" aria-hidden="true" />;
/** Something the page can do, in the bar: an icon with its word, pressed or not. */
export function Act({ icon: Icon, on = null, onClick, title, disabled = false, children }) {
  return <button type="button" className={`sf-act${on ? ' is-on' : ''}`} aria-pressed={on == null ? undefined : !!on} title={title} disabled={disabled} onClick={onClick}><Icon aria-hidden="true" /><span>{children}</span></button>;
}
/** The areas a model is made for (lib/stormArea.js). One alone is only its name. */
export function Areas({ areas, area, onPick }) {
  if (areas.length < 2) return <span className="sf-only">{areas[0].name}</span>;
  return (
    <div role="radiogroup" aria-label="Area" className="sf-areas">
      {areas.map((a) => <button key={a.id} type="button" role="radio" aria-checked={area === a.id} className={`sf-area${area === a.id ? ' is-on' : ''}`} onClick={() => onPick(a.id)}>{a.short || a.name}</button>)}
    </div>
  );
}
/** A choice behind a labelled field: what it is above what it holds now. children: (close) → the list. */
export function Field({ label, value, kind = '', list = false, children }) {
  const [open, setOpen] = useState(false), box = useRef(null), button = useRef(null);
  useImmersive(open); // the phone's tab bar steps away meanwhile
  useEffect(() => {
    if (!open) return undefined;
    const out = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    const key = (e) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('pointerdown', out); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', key); };
  }, [open]);
  return (
    <div ref={box} className={`sf-drop ${kind}`}>
      <button ref={button} type="button" className={`sf-field ${kind}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <small>{label}</small><span>{value}</span><ChevronDown aria-hidden="true" />
      </button>
      {open && <div className={`sf-pop${list ? ' is-list' : ''}`} role="dialog" aria-label={label}>{children(() => { setOpen(false); button.current?.focus(); })}</div>}
    </div>
  );
}
/** The run on show and the others there are (runList.jsx). at: when the run on show was made, for one that is not among `runs`. */
export function RunField({ runs, value = null, at: made = null, onPick, older = null, foot = null }) {
  const past = value != null && value !== runs[0]?.id, at = past ? runs.find((r) => r.id === value)?.at ?? made : runs[0]?.at;
  return (
    <Field label={past ? 'Earlier run' : 'Latest run'} value={at ? runWhen(at) : '…'} kind={past ? 'is-past' : ''}>
      {(close) => <RunList runs={runs} value={value} older={older} foot={foot} onPick={(id) => { onPick(id); close(); }} />}
    </Field>
  );
}

/* ── beside the map ───────────────────────────────────────────────────────── */
/** What the map shows: colour (a square of its level), head, when, and anything more as `children` (Say). */
export function Title({ colour = null, head, when, children }) {
  return (
    <div className="sf-title">
      <h2 className="sf-head">{colour && <i style={{ background: colour }} aria-hidden="true" />}<span>{head}</span></h2>
      {when && <p className="sf-when">{when}</p>}
      {children}
    </div>
  );
}
export const Say = ({ kind = '', children }) => <p className={`sf-say ${kind}`}>{children}</p>;
/** An earlier run is on show: which, and the way back. missing: the area that has no run of that time, so that its latest is on show. */
export function Past({ at, onLatest, missing = null }) {
  return (
    <p className="sf-past" role="status">
      <span>{missing ? `There is no run for ${missing} from ${runWhen(at)}. This is its latest.` : `Earlier run: ${runWhen(at)}`}</span>{' '}
      <button type="button" className="sf-link" onClick={onLatest}>{missing ? 'OK' : 'Back to the latest run'}</button>
    </p>
  );
}
/** The layers to pick from. groups: [{ name, fold, items: [{ key, label, value, colour }] }]; a folded one opens by itself while the layer
    on show is in it. */
export function Layers({ groups, current, onPick }) {
  return (
    <div className="sf-layers">
      {groups.filter((g) => g.items.length).map((g) => {
        const rows = g.items.map((x) => (
          <button key={x.key} type="button" className={`sf-layer${x.key === current ? ' is-on' : ''}`} aria-pressed={x.key === current} onClick={() => onPick(x.key)}>
            {'colour' in x && <i style={x.colour ? { background: x.colour } : undefined} aria-hidden="true" />}<span>{x.label}</span>{x.value != null && <b>{x.value}</b>}
          </button>
        ));
        return g.fold
          ? <details key={g.name} className="sf-group" open={g.items.some((x) => x.key === current)}><summary className="sf-group-name">{g.name}<ChevronDown aria-hidden="true" /></summary>{rows}</details>
          : <div key={g.name} className="sf-group" role="group" aria-label={g.name}><div className="sf-group-name">{g.name}</div>{rows}</div>;
      })}
    </div>
  );
}

/* ── the map ──────────────────────────────────────────────────────────────── */
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_';
/** The map itself, filling its box, as [the box's ref, the map's ref]. onMap: what the model does with it, once. area: where it opens; it
    stays there while the box changes its size until someone moves it. style: decides from which zoom the cities are named (outlookPaint.js). */
export function useStormMap(onMap, area = AREAS.uk, style = 'hires', dark = false) {
  const el = useRef(null), map = useRef(null), on = useRef(area), moved = useRef(false), cities = citiesFrom(style), grey = dark ? 'Dark_Gray' : 'Light_Gray';
  const show = (a) => {
    const m = map.current;
    /* the closer limit last: set first, it starts a zoom of its own, and Leaflet drops a view asked for meanwhile */
    m.setMinZoom(Math.min(m.getMinZoom(), a.minZoom));
    m.fitBounds(el.current.clientWidth > el.current.clientHeight ? a.across || a.view : a.view, { animate: false });
    m.setMinZoom(a.minZoom);
    moved.current = false;
  };
  useEffect(() => {
    const m = L.map(el.current, { zoomControl: false, attributionControl: true, minZoom: on.current.minZoom, maxZoom: 10, zoomSnap: 0.25, scrollWheelZoom: 'center' }).fitBounds(on.current.view);
    m.createPane('labels'); m.getPane('labels').style.zIndex = 650; m.getPane('labels').style.pointerEvents = 'none';
    map.current = m;
    const hand = () => { moved.current = true; };
    m.on('dragstart', hand); el.current.addEventListener('wheel', hand, { passive: true }); el.current.addEventListener('dblclick', hand);
    const ro = new ResizeObserver(() => { m.invalidateSize({ pan: false }); if (!moved.current) show(on.current); });
    ro.observe(el.current);
    onMap?.(m);
    return () => { ro.disconnect(); m.remove(); map.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = L.tileLayer(`${ESRI}${grey}_Base/MapServer/tile/{z}/{y}/{x}`, { attribution: '© Esri' }).addTo(map.current);
    return () => { t.remove(); };
  }, [grey]);
  useEffect(() => {
    const t = L.tileLayer(`${ESRI}${grey}_Reference/MapServer/tile/{z}/{y}/{x}`, { pane: 'labels', minZoom: cities }).addTo(map.current);
    return () => { t.remove(); };
  }, [grey, cities]);
  useEffect(() => { if (on.current !== area) { on.current = area; show(area); } }, [area]);
  return [el, map, { zoom: (d) => { moved.current = true; map.current.setZoom(map.current.getZoom() + d); }, whole: () => show(on.current) }];
}
/** Closer, further out, and the whole area again. go: what useStormMap gives third. */
export function ZoomStrip({ go }) {
  return (
    <div className="sf-zoom">
      <button type="button" className="sf-ib" aria-label="Zoom in" title="Zoom in" onClick={() => go.zoom(1)}><Plus /></button>
      <button type="button" className="sf-ib" aria-label="Zoom out" title="Zoom out" onClick={() => go.zoom(-1)}><Minus /></button>
      <button type="button" className="sf-ib" aria-label="Show the whole area" title="Show the whole area" onClick={go.whole}><Maximize /></button>
    </div>
  );
}
/** A place that was pressed, over the right of the map. */
export function Spot({ title, sub = null, onClose, className = '', children }) {
  return (
    <section className={`sf-spot ${className}`} aria-label={title}>
      <header><div><h2>{title}</h2>{sub && <p>{sub}</p>}</div><button type="button" className="sf-ib" onClick={onClose} aria-label="Close"><X /></button></header>
      <div>{children}</div>
    </section>
  );
}
/** The map's key. items: [{ label, css }] */
export function Key({ name, items, unit = null }) {
  return (
    <div className="sf-key">
      <b>{name}</b>
      {items.map((k) => <span key={k.label}><i style={{ background: k.css }} aria-hidden="true" />{k.label}</span>)}
      {unit && <small>{unit}</small>}
    </div>
  );
}
/** One of a few, side by side. items: [{ id, name, note }] */
export function Seg({ label, items, value, onPick, className = '' }) {
  return (
    <div role="radiogroup" aria-label={label} className={`sf-seg ${className}`}>
      {items.map((x) => <button key={x.id} type="button" role="radio" aria-checked={value === x.id} title={x.note} className={value === x.id ? 'is-on' : ''} onClick={() => onPick(x.id)}>{x.name}</button>)}
    </div>
  );
}
/** How the map is drawn: broad areas, the outlook's levels, or every cell (lib/outlookPaint.js). */
export const StyleSeg = ({ value, onPick }) => <Seg label="Style" className="is-right" items={STYLES} value={value} onPick={onPick} />;

/* ── the foot: the days and the times ─────────────────────────────────────── */
/** The days as tabs, each with its level. days: [{ key, label, word, colour, on }] */
export function Days({ days, onPick }) {
  const el = useRef(null), on = days.find((d) => d.on)?.key;
  /* on a narrow page the row moves by itself to the day on show */
  useEffect(() => { const b = el.current?.querySelector('.is-on'), r = el.current; if (b && r.scrollWidth > r.clientWidth) r.scrollTo({ left: b.offsetLeft - r.offsetLeft - (r.clientWidth - b.offsetWidth) / 2, behavior: 'smooth' }); }, [on]);
  return (
    <div ref={el} className={`sf-days${days.length > 6 ? ' is-many' : ''}`} role="group" aria-label="Forecast days">
      {days.map((d) => <button key={d.key} type="button" aria-pressed={!!d.on} className={`sf-day${d.on ? ' is-on' : ''}`} onClick={() => onPick(d)}><i style={{ background: d.colour }} aria-hidden="true" />{d.label}<small>{d.word}</small></button>)}
    </div>
  );
}
export function Steps({ playing, setPlaying, onPrev, onNext, back = 'Previous time', on = 'Next time' }) {
  return (
    <div className="sf-steps">
      {onPrev && <button type="button" className="sf-ib" onClick={onPrev} aria-label={back} title={back}><ChevronLeft /></button>}
      <button type="button" className="sf-play" onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause' : 'Play'}>{playing ? <Pause fill="currentColor" strokeWidth={1} /> : <Play fill="currentColor" strokeWidth={1} />}</button>
      {onNext && <button type="button" className="sf-ib" onClick={onNext} aria-label={on} title={on}><ChevronRight /></button>}
    </div>
  );
}
/** The time on show, at the end of its row. */
export const Now = ({ main, small }) => <div className="sf-now"><b>{main}</b><span>{small}</span></div>;

/** The times as a plain line with a handle, where they have no levels of their own to show. span: [first, last] of the times that are on show
    together (a whole day), which are marked instead. ticks: [{ i, text, strong }] */
export function Track({ count, index, onIndex, ticks = [], words = '', span = null }) {
  const el = useRef(null), held = useRef(null), at = (i) => `${count > 1 ? (i / (count - 1)) * 100 : 0}%`;
  const move = (x) => { const r = el.current.getBoundingClientRect(), i = Math.round(Math.max(0, Math.min(1, (x - r.left) / r.width)) * (count - 1)); if (span || i !== index) onIndex(i); };
  return (
    <div className="sf-track" role="slider" tabIndex={0} aria-label="Forecast time" aria-valuemin={0} aria-valuemax={count - 1} aria-valuenow={index} aria-valuetext={words}
      onPointerDown={(e) => { held.current = e.pointerId; try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* fine */ } move(e.clientX); }}
      onPointerMove={(e) => { if (held.current === e.pointerId) move(e.clientX); }} onPointerUp={() => { held.current = null; }} onPointerCancel={() => { held.current = null; }}
      onKeyDown={(e) => { const i = { ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1, ArrowUp: index + 1, Home: 0, End: count - 1 }[e.key]; if (i != null) { e.preventDefault(); onIndex(Math.max(0, Math.min(count - 1, i))); } }}>
      <div ref={el} className="sf-rail">{span ? <span style={{ left: at(span[0]), width: `calc(${at(span[1])} - ${at(span[0])})` }} /> : <><span style={{ width: at(index) }} /><i style={{ left: at(index) }} /></>}</div>
      <div className="sf-ticks" aria-hidden="true">{ticks.map((k) => <span key={k.i} className={k.strong ? 'is-day' : ''} style={{ left: at(k.i) }}>{k.text}</span>)}</div>
    </div>
  );
}

/* ── below the map ────────────────────────────────────────────────────────── */
/** What explains the map, a section at a time: their names stay in sight at the foot of the window and stick to its top further down.
    tabs: [[key, name]] */
export function More({ tabs, tab, setTab, children }) {
  const el = useRef(null);
  const open = (k) => { setTab(k); el.current.scrollIntoView({ behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); };
  return (
    <section ref={el} className="sf-more">
      <div className="sf-more-tabs" role="tablist" aria-label="About this model">
        {tabs.map(([k, name]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={`sf-tab${tab === k ? ' is-on' : ''}`} onClick={() => open(k)}>{name}</button>)}
      </div>
      <div className="sf-more-body" role="tabpanel">{children}</div>
    </section>
  );
}
