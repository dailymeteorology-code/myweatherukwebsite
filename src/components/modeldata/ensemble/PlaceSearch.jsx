/* Choosing the line graph's place (2 Jan 2027): a town, a village or a postcode anywhere on the map, where the visitor is, or one of their own places.
   The list stands in the panel it is in: nothing opens over anything. */
import React, { useEffect, useRef, useState } from 'react';
import { Loader2, LocateFixed, MapPin, Search, Star, X } from 'lucide-react';
import { localPlaces, placeWith } from '@/lib/location/places';
import { lastOpenedPlace } from '@/lib/ukvLocation';

const KEEP = 'ens.place', FOUND = 'md-found-places';
const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
const good = (p) => (p && Number.isFinite(p.lat) && Number.isFinite(p.lon) ? { name: p.name || 'Your location', region: p.region || '', lat: p.lat, lon: p.lon } : null);
const same = (a, b) => Math.hypot(a.lat - b.lat, a.lon - b.lon) < 0.01;
/** The place the graph opens on: the one chosen here last, else the visitor's home or first place, else where the site last showed them the weather, else London. */
export function firstPlace() {
  const mine = localPlaces();
  return good(read(KEEP)) || good(placeWith(mine, 'home') || mine.places[0]) || good(read('lw-last-here')) || good(lastOpenedPlace()) || { name: 'London', region: '', lat: 51.507, lon: -0.128 };
}
export const keepPlace = (p) => { try { localStorage.setItem(KEEP, JSON.stringify(p)); } catch { /* not kept: no matter */ } };

export default function PlaceSearch({ place, onPick, focus }) {
  const [q, setQ] = useState(''), [hits, setHits] = useState(null), [dead, setDead] = useState(false), [geo, setGeo] = useState(null);
  const field = useRef(null), s = q.trim(), typed = s.length >= 2;
  useEffect(() => { if (focus) field.current?.focus(); }, [focus]);
  useEffect(() => {
    if (!typed) { setHits(null); return undefined; }
    const ac = new AbortController(), timer = setTimeout(async () => {
      try {
        const r = await fetch(`/api/location/search?q=${encodeURIComponent(s)}&world=1`, { signal: ac.signal });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = await r.json();
        if (!ac.signal.aborted) { setHits(j.results || []); setDead(false); }
      } catch { if (!ac.signal.aborted) { setHits([]); setDead(true); } }
    }, 170);
    return () => { clearTimeout(timer); ac.abort(); };
  }, [s, typed]);
  const locate = () => {
    if (!navigator.geolocation) { setGeo('no'); return; }
    setGeo('busy');
    navigator.geolocation.getCurrentPosition((p) => onPick({ name: 'Your location', region: '', lat: Math.round(p.coords.latitude * 1000) / 1000, lon: Math.round(p.coords.longitude * 1000) / 1000 }),
      () => setGeo('no'), { timeout: 12000, maximumAge: 300000 });
  };
  const mine = localPlaces().places.map((p) => ({ ...p, star: true })), found = (Array.isArray(read(FOUND)) ? read(FOUND) : []).filter(good).filter((p) => !mine.some((x) => same(x, p)));
  const rows = typed ? hits || [] : [...mine, ...found].slice(0, 8);
  return (
    <div className="lgx-places">
      <div className="lgx-search">
        <Search size={17} aria-hidden="true" />
        <input ref={field} type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Town, village or postcode" aria-label="Find a place" autoComplete="off" spellCheck={false}
          onKeyDown={(e) => { if (e.key === 'Enter' && rows[0]) { e.preventDefault(); onPick(good(rows[0])); } }} />
        {typed && !hits && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
        {q && hits && <button type="button" aria-label="Clear search" onClick={() => { setQ(''); field.current?.focus(); }}><X size={17} /></button>}
      </div>
      {!typed && (
        <button type="button" className="lgx-place" onClick={locate}>
          {geo === 'busy' ? <Loader2 size={17} className="animate-spin" aria-hidden="true" /> : <LocateFixed size={17} aria-hidden="true" style={{ color: 'var(--md-accent)' }} />}<span><b>Use my location</b></span>
        </button>
      )}
      {!typed && geo === 'no' && <p className="lgx-note">Your device did not share where it is. Type your town or postcode instead.</p>}
      {rows.map((h) => (
        <button key={`${h.name}${h.lat}${h.lon}`} type="button" className={`lgx-place${same(h, place) ? ' is-on' : ''}`} onClick={() => onPick(good(h))}>
          {h.star ? <Star size={16} fill="#f59e0b" style={{ color: '#d97706' }} aria-hidden="true" /> : <MapPin size={16} aria-hidden="true" />}
          <span><b translate="no">{h.name}</b>{h.region && <small translate="no">{h.region}</small>}</span>
        </button>
      ))}
      {typed && hits && !hits.length && <p className="lgx-note">{dead ? 'The place search is not answering. Try again in a moment.' : 'No place has this name. Try a nearby town or a postcode.'}</p>}
    </div>
  );
}
