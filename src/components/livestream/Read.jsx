/* A weather warning read out in full on the stream (31 Dec 2026, the user: "I should be able to press on them to get the full description of it"): the
   Met Office's own words, as large as they fit; what does not fit moves up slowly, for those who watch. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import WxIcon from '@/components/location/WxIcon';
import { useWarnings } from '@/hooks/useWarnings';
import { areaOf, placesNamed, polygonsOf, rankOf, spanWords } from '@/lib/warningRules';
import { WARN_ICON } from './Overlays';
import { outlineFor } from './LiveMap';
import { viewOf, warnKey } from './air';

const lines = (t) => String(t || '').split(/\n+/).map((x) => x.trim()).filter(Boolean);
/** What a warning says, in its parts: [[heading or null, [paragraphs], [points]], …]. */
export function saysOf(w) {
  const expect = (Array.isArray(w.whatToExpect) ? w.whatToExpect : []).filter(Boolean), full = lines(w.furtherDetails), impacts = !expect.length && w.impacts && w.impacts !== w.description ? lines(w.impacts) : [], todo = lines(w.whatShouldIDo);
  const areas = (w.areas || []).filter((a) => a?.region), named = areas.length ? areas.map((a) => (a.authorities?.length ? `${a.region}: ${a.authorities.join(', ')}` : a.region)) : [placesNamed(w).join(', ')].filter(Boolean);
  return [w.description && [null, lines(w.description), []], (expect.length || impacts.length) && ['What to expect', impacts, expect], full.length && ['Further detail', full, []], todo.length && ['What to do', todo, []], named.length && ['Where', named, []]].filter(Boolean);
}
/** The map's view that has a warning's area in it, beside the words. */
export async function warnView(w) {
  const shapes = await outlineFor(w).catch(() => null), pts = []; for (const s of shapes || []) for (const f of s.features || [s]) for (const p of polygonsOf(f.geometry || f)) for (const [lon, lat] of p[0]) pts.push([lat, lon]);
  if (!pts.length) for (const p of polygonsOf(areaOf(w))) for (const [lon, lat] of p[0]) pts.push([lat, lon]);
  return pts.length ? viewOf(pts, { right: 800, left: 110, top: 150, bottom: 150 }) : null;
}

export default function Read({ show, set, canMove }) {
  const { mergedActive, mergedUpcoming } = useWarnings({ poll: 120e3 }), w = useMemo(() => (show.read ? [...mergedActive, ...mergedUpcoming].find((x) => warnKey(x) === show.read) : null), [show.read, mergedActive, mergedUpcoming]);
  const kept = useRef(w), [here, setHere] = useState(!!w), box = useRef(null), text = useRef(null), [px, setPx] = useState(30); if (w) kept.current = w;
  useEffect(() => { if (w) { setHere(true); setPx(30); return undefined; } const t = setTimeout(() => setHere(false), 420); return () => clearTimeout(t); }, [w]);
  /* as large as fits, never smaller than can be read on a phone; then it moves */
  useEffect(() => { const b = box.current; if (b && w && px > 23 && b.scrollHeight > b.clientHeight + 2) setPx(px - 1); }, [px, w, here]);
  useEffect(() => {
    const b = box.current; if (!b || !w) return undefined; b.scrollTop = 0; let raf = 0, last = 0, at = 0, rest = 5200, up = false;
    const go = (t) => { const dt = Math.min(60, t - (last || t)); last = t; const most = b.scrollHeight - b.clientHeight; if (most > 4) { if (rest > 0) { rest -= dt; if (rest <= 0 && up) { up = false; at = 0; b.scrollTo({ top: 0, behavior: 'smooth' }); rest = 5200; } } else { at += dt * 0.034; b.scrollTop = at; if (at >= most) { up = true; rest = 5200; } } } raf = requestAnimationFrame(go); };
    raf = requestAnimationFrame(go); return () => cancelAnimationFrame(raf);
  }, [w, px]);
  const v = w || kept.current; if (!here || !v) return null; const r = rankOf(v);
  return (<section className={`ls-read r${r}${w ? ' in' : ' out'}`}><header><span className="ls-badge"><WxIcon cond={WARN_ICON(v.type)} size={66} /></span><div><b>{v.severity} warning</b><span>{v.type}</span></div>{canMove && <button type="button" aria-label="Close the warning" onClick={() => set(['read'], null)}><X size={34} /></button>}</header>
    <p className="when">{spanWords(v)}</p>
    <div ref={box} className="ls-says" style={{ fontSize: px }}><div ref={text}>{saysOf(v).map(([h, p, li], i) => <div key={h || i} className={h ? undefined : 'lead'}>{h && <h3>{h}</h3>}{p.map((x) => <p key={x}>{x}</p>)}{li.length > 0 && <ul>{li.map((x) => <li key={x}>{x}</li>)}</ul>}</div>)}</div></div>
    <footer>{v.isManual ? 'Issued by MyWeatherUK' : 'Issued by the Met Office'}</footer></section>);
}
