/* Find a place on the Model Data map, and read the model there (30 Dec 2026, at the user's request: "Make it so the person on the model data page can
   search their exact location to get accurate figures for their location than having to guess by pressing around").

   - PlaceFinder: the search over the map: a town, a village, a whole postcode, or where the visitor is. The page puts its pin exactly there. Places
     found before, and the ones starred on a pin, are offered as soon as the field is opened.
   - useFigures and Figures: the model's main figures at the pin for the hour on show, read from the frames the map is drawn from
     (server/placeFigures.js), so they always agree with the map. */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, LocateFixed, MapPin, Search, Star, X } from 'lucide-react';
import { API, FONT, pointText } from '@/lib/modelViewer';

const KEEP = 'md-found-places';
const read = () => { try { const l = JSON.parse(localStorage.getItem(KEEP) || '[]'); return Array.isArray(l) ? l.filter((p) => p?.name && Number.isFinite(p.lat) && Number.isFinite(p.lon)).slice(0, 5) : []; } catch { return []; } };
const same = (a, b) => Math.hypot(a.lat - b.lat, a.lon - b.lon) < 0.005;

export function PlaceFinder({ t, phone, tight, saved = [], note, onPick, style }) {
  const [open, setOpen] = useState(!phone), [q, setQ] = useState(''), [hits, setHits] = useState(null), [dead, setDead] = useState(false), [busy, setBusy] = useState(false);
  const [list, setList] = useState(false), [cursor, setCursor] = useState(0), [found, setFound] = useState(read), [geo, setGeo] = useState(null);
  const box = useRef(null), field = useRef(null), s = q.trim();
  useEffect(() => { setOpen(!phone); setList(false); }, [phone]);
  useEffect(() => {
    if (s.length < 2) { setHits(null); setBusy(false); return undefined; }
    const ac = new AbortController(), timer = setTimeout(async () => {
      try {
        const r = await fetch(`/api/location/search?q=${encodeURIComponent(s)}&world=1`, { signal: ac.signal });
        if (!r.ok) throw new Error(`the search answered ${r.status}`);
        const j = (await r.json()).results || [];
        if (!ac.signal.aborted) { setHits(j); setDead(false); setCursor(0); setBusy(false); }
      } catch { if (!ac.signal.aborted) { setHits([]); setDead(true); setBusy(false); } }
    }, 160);
    setBusy(true);
    return () => { clearTimeout(timer); ac.abort(); };
  }, [s]);
  const shut = useCallback(() => { setList(false); setGeo(null); if (phone) { setOpen(false); setQ(''); } }, [phone]);
  useEffect(() => {
    if (!list) return undefined;
    const off = (e) => { if (!box.current?.contains(e.target)) shut(); };
    document.addEventListener('pointerdown', off, true);
    return () => document.removeEventListener('pointerdown', off, true);
  }, [list, shut]);
  const take = (p, keep = true) => {
    if (keep) setFound((l) => { const n = [p, ...l.filter((x) => !same(x, p))].slice(0, 5); try { localStorage.setItem(KEEP, JSON.stringify(n)); } catch { /* not kept: no matter */ } return n; });
    setQ(''); setHits(null); field.current?.blur(); shut(); onPick(p);
  };
  const locate = () => {
    if (!navigator.geolocation) { setGeo('no'); return; }
    setGeo('busy');
    navigator.geolocation.getCurrentPosition((p) => take({ name: 'Your location', region: '', lat: Math.round(p.coords.latitude * 1000) / 1000, lon: Math.round(p.coords.longitude * 1000) / 1000 }, false),
      () => setGeo('no'), { timeout: 12000, maximumAge: 300000 });
  };
  const typed = s.length >= 2, mine = saved.map((p) => ({ ...p, star: true })), before = [...mine, ...found.filter((p) => !mine.some((x) => same(x, p)))].slice(0, 7);
  const rows = typed ? hits || [] : before;
  const key = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); field.current?.blur(); shut(); return; }
    if (!rows.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => (c + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length); }
    if (e.key === 'Enter' && (typed ? hits : list)) { e.preventDefault(); take(rows[Math.min(cursor, rows.length - 1)]); }
  };
  const round = t.flat ? 10 : 999, face = { ...t.glass, borderRadius: round, boxSizing: 'border-box' };
  if (!open) {
    return (
      <div style={style}>
        <button type="button" className="md-over" onClick={() => { setOpen(true); setList(true); setTimeout(() => field.current?.focus(), 0); }}
          style={{ ...face, border: 'none', cursor: 'pointer', height: tight ? 54 : 46, ...(tight ? { width: 54, padding: 0, justifyContent: 'center' } : { padding: '0 16px 0 13px' }), display: 'flex', alignItems: 'center', gap: 8, color: t.ink, fontFamily: FONT, fontSize: 15, fontWeight: 700 }} aria-label="Find a place">
          <Search aria-hidden="true" size={tight ? 21 : 18} />{!tight && 'Find a place'}
        </button>
        {note && <Note t={t}>{note}</Note>}
      </div>
    );
  }
  const row = (on) => ({ display: 'flex', alignItems: 'center', gap: 9, width: '100%', textAlign: 'left', border: 'none', cursor: 'pointer', borderRadius: t.flat ? 7 : 12, padding: phone ? '12px 10px' : '8px 10px',
    background: on ? t.track : 'none', color: t.ink, fontFamily: FONT, fontSize: phone ? 15.5 : 14, fontWeight: 700, lineHeight: 1.3 });
  return (
    <div ref={box} style={phone ? { ...style, right: 8 } : style}>
      <div style={{ ...face, display: 'flex', gap: 8, alignItems: 'center', height: phone ? 48 : 44, padding: phone ? '0 4px 0 13px' : '0 12px' }}>
        <Search aria-hidden="true" size={17} style={{ color: t.ink2, flexShrink: 0 }} />
        <input ref={field} type="text" value={q} onChange={(e) => { setQ(e.target.value); setList(true); }} onKeyDown={key} onFocus={() => { setList(true); setCursor(0); }}
          placeholder={phone ? 'Town, village or postcode' : 'Find your town, village or postcode'} aria-label="Find a place on the map" role="combobox" aria-expanded={list} aria-controls="md-places" autoComplete="off" spellCheck={false} enterKeyHint="search"
          style={{ flex: 1, minWidth: 0, border: 'none', outline: 'none', background: 'none', color: t.ink, fontFamily: FONT, fontSize: phone ? 16 : 14, fontWeight: 600, padding: 0 }} />
        {busy && typed ? <Loader2 className="animate-spin" size={16} style={{ color: t.ink2, flexShrink: 0 }} />
          : (q || phone) && <button type="button" onClick={() => { if (q) { setQ(''); field.current?.focus(); } else shut(); }} aria-label={q ? 'Clear search' : 'Close'}
            style={{ border: 'none', background: 'none', ...(phone ? { width: 42, height: 42, padding: 0, placeItems: 'center' } : { padding: 6, margin: -6 }), cursor: 'pointer', color: t.ink2, display: 'grid' }}><X size={phone ? 20 : 16} /></button>}
      </div>
      {note && !list && <Note t={t}>{note}</Note>}
      {list && (
        <div id="md-places" role="listbox" aria-label="Places" style={{ marginTop: 6, maxHeight: 330, overflowY: 'auto', borderRadius: t.flat ? 10 : 20, padding: 5, background: t.light ? '#FFFFFF' : '#152034',
          boxShadow: `0 0 0 1px ${t.line}, 0 14px 34px rgba(4,12,28,0.28)` }}>
          {!typed && (
            <button type="button" onClick={locate} style={row(false)}>
              {geo === 'busy' ? <Loader2 className="animate-spin" size={16} style={{ color: t.accent, flexShrink: 0 }} /> : <LocateFixed aria-hidden="true" size={16} style={{ color: t.accent, flexShrink: 0 }} />}
              <span>Use my location</span>
            </button>
          )}
          {!typed && geo === 'no' && <p style={{ margin: 0, padding: '2px 10px 8px', fontSize: 12.5, lineHeight: 1.45, color: t.ink2 }}>Your device did not share where it is. Type your town or postcode instead.</p>}
          {rows.map((h, i) => (
            <button key={`${h.name}${h.lat}${h.lon}`} type="button" role="option" aria-selected={i === cursor} onClick={() => take({ name: h.name, region: h.region || '', lat: h.lat, lon: h.lon }, !h.star)} onPointerMove={() => setCursor(i)} style={row(i === cursor)}>
              {h.star ? <Star aria-hidden="true" size={15} fill="#f59e0b" style={{ color: '#d97706', flexShrink: 0 }} /> : <MapPin aria-hidden="true" size={15} style={{ color: t.ink2, flexShrink: 0 }} />}
              <span style={{ minWidth: 0 }}><span translate="no">{h.name}</span>{h.region && <span translate="no" style={{ display: 'block', fontSize: phone ? 13 : 12, fontWeight: 550, color: t.ink2 }}>{h.region}</span>}</span>
            </button>
          ))}
          {typed && hits && !hits.length && <p style={{ margin: 0, padding: '9px 10px', fontSize: 13, lineHeight: 1.45, color: t.ink2 }}>{dead ? 'The place search is not answering. Try again in a moment.' : 'No place has this name. Try a nearby town or a postcode.'}</p>}
        </div>
      )}
    </div>
  );
}
const Note = ({ t, children }) => <div role="status" style={{ ...t.glass, borderRadius: t.flat ? 10 : 16, marginTop: 6, padding: '9px 12px', fontSize: 12.5, fontWeight: 600, lineHeight: 1.45, color: t.ink }}>{children}</div>;

/* ── the figures at a place ───────────────────────────────────────────────────────────────────────── */
const TRIES = 20;
/** `at`: { model, run (as in the frames' addresses), step, lat, lon }, or null. Gives { step, km, figures, later } of what was asked last, or null. */
export function useFigures(at) {
  const [got, setGot] = useState(null);
  const base = at ? `model=${at.model}&run=${at.run}&lat=${at.lat.toFixed(4)}&lon=${at.lon.toFixed(4)}` : null, step = at?.step;
  useEffect(() => {
    if (!base || step == null) { setGot(null); return undefined; }
    const ac = new AbortController(), q = new URLSearchParams(base);
    let timer = 0, tries = 0;
    const load = async () => {
      try {
        const r = await fetch(`${API}/figures?${base}&step=${step}`, { signal: ac.signal });
        if (r.status === 400) { setGot({ base, step, none: true }); return; }
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = await r.json();
        if (ac.signal.aborted) return;
        tries += 1;
        const more = j.later.length > 0 && tries < TRIES;
        setGot({ ...j, base, later: more ? j.later : [] });
        if (more) {                                          // one at a time, this hour of it first
          fetch(`${API}/frames/${q.get('model')}/${q.get('run')}/${j.later[0]}/status?first=${step}&bg=1`, { signal: ac.signal }).catch(() => {});
          timer = setTimeout(load, 3000);
        }
      } catch { if (!ac.signal.aborted && (tries += 1) < 4) timer = setTimeout(load, 4000); }
    };
    timer = setTimeout(load, 60);                          // a timeline being dragged asks only where it rests
    return () => { ac.abort(); clearTimeout(timer); };
  }, [base, step]);
  return got && got.base === base ? got : null;
}

const NAMES = { t2: 'Temperature', ptype: 'Falling now', precip_rate: 'Falling now', rain_chance: 'Chance of rain', precip_total: 'Total so far', snow_depth: 'Snow lying', wind10: 'Wind', gust10: 'Gusts', tcc: 'Cloud', vis: 'Visibility', mslp: 'Pressure' };
/* a figure in words: temperatures to a tenth; of snow falling only that it falls, as its rate in cm would be a conversion, not the model's own */
const say = (k, v, unit) => { if (k === 't2') return `${v.toFixed(1).replace(/^-0\.0$/, '0.0')} °C`; const s = pointText(v, k, unit); return k === 'ptype' && /cm\/h/.test(s) ? s.split(' · ')[0] : s; };
/** The tiles under the pin's main value: the hour's figures, without the layer the map already shows. */
export function Figures({ t, phone, got, step, shown, units }) {
  if (!got || got.none) return null;
  if (got.outside) return null;
  const f = got.figures, now = got.step === step;            // while the timeline moves on, a dash rather than the hour before
  const list = Object.keys(NAMES).filter((k) => k !== shown && (f[k] != null || got.later.includes(k)) && !(k === 'precip_rate' && (f.ptype != null || shown === 'ptype')));
  if (!list.length) return null;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: phone ? 'repeat(3, minmax(0, 1fr))' : 'repeat(2, minmax(0, 1fr))', gap: '6px 10px', padding: '7px 0 2px', borderTop: `1px solid ${t.line}` }}>
      {list.map((k) => (
        <div key={k} style={{ minWidth: 0 }}>
          <div style={{ fontSize: phone ? 12.5 : 11, lineHeight: 1.3, color: t.ink2 }}>{NAMES[k]}</div>
          <div style={{ fontSize: phone ? 14.5 : 13, lineHeight: 1.3, fontWeight: 750, color: t.ink, fontVariantNumeric: 'tabular-nums' }}>{f[k] == null ? <Loader2 className="animate-spin" size={12} style={{ color: t.ink2 }} /> : now ? say(k, f[k], units?.[k]?.unit) : '–'}</div>
        </div>
      ))}
    </div>
  );
}
