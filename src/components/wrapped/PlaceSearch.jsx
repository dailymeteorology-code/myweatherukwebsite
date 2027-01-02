/* A place to look back at: a town, a village or a postcode of the UK, from the site's own place search (server/placeSearch.js). The list opens
   under the box, in the page itself. Used by MyWeather Wrapped and by the News story on 2026; each gives it its colours. */
import React, { useEffect, useId, useRef, useState } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import './place-search.css';

export default function PlaceSearch({ onPick, label = 'Search a town, village or postcode', busy = false }) {
  const [q, setQ] = useState(''), [hits, setHits] = useState(null), [at, setAt] = useState(0), [wait, setWait] = useState(false), id = useId(), box = useRef(null);
  useEffect(() => {
    const t = q.trim();
    if (t.length < 2) { setHits(null); setWait(false); return undefined; }
    const ac = new AbortController();
    setWait(true);
    const timer = setTimeout(async () => {
      try {
        const r = await fetch(`/api/location/search?q=${encodeURIComponent(t)}`, { signal: ac.signal });
        const all = r.ok ? (await r.json()).results || [] : [];
        setHits(all.filter((p) => !p.cc || p.cc === 'GB').slice(0, 6)); setAt(0); setWait(false);
      } catch { if (!ac.signal.aborted) { setHits([]); setWait(false); } }
    }, 170);
    return () => { clearTimeout(timer); ac.abort(); };
  }, [q]);
  const pick = (p) => { setQ(''); setHits(null); box.current?.blur(); onPick({ name: p.name, lat: p.lat, lon: p.lon }); };
  const key = (e) => {
    if (e.key === 'Escape' && q) { e.stopPropagation(); setQ(''); return; }
    if (!hits?.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt((k) => (k + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length); }
    if (e.key === 'Enter') { e.preventDefault(); pick(hits[at]); }
  };
  return (
    <div className="psx">
      <label className="psx-box">
        <Search aria-hidden="true" />
        <input ref={box} type="text" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={key} placeholder={label} aria-label={label} role="combobox" aria-expanded={!!hits?.length} aria-controls={id}
          aria-activedescendant={hits?.length ? `${id}-${at}` : undefined} autoComplete="off" spellCheck={false} enterKeyHint="search" />
        {wait || busy ? <Loader2 className="psx-spin" aria-hidden="true" /> : q && <button type="button" onClick={() => { setQ(''); box.current?.focus(); }} aria-label="Clear the search"><X /></button>}
      </label>
      {hits && (hits.length ? (
        <ul id={id} role="listbox" aria-label="Places">
          {hits.map((p, i) => <li key={`${p.lat}|${p.lon}|${p.name}`} id={`${id}-${i}`} role="option" aria-selected={i === at} onMouseEnter={() => setAt(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)}><b translate="no">{p.name}</b>{p.region && <span translate="no">{p.region}</span>}</li>)}
        </ul>
      ) : !wait && <p className="psx-none">No place in the UK matches that. Try the nearest town, or a postcode.</p>)}
    </div>
  );
}
