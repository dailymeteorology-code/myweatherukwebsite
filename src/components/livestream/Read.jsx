/* A weather warning read out in full on the stream (31 Dec 2026, the user: "I should be able to press on them to get the full description of it"): the
   Met Office's own words, as large as they fit; what does not fit moves up at the pace it is read, and reaches its last line before the away mode goes on
   (the user: "the whole warning info shows before it moves onto the next one"). */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import WxIcon from '@/components/location/WxIcon';
import { useWarnings } from '@/hooks/useWarnings';
import { areaOf, polygonsOf, rankOf, spanWords } from '@/lib/warningRules';
import { WARN_ICON } from './Overlays';
import { outlineFor } from './LiveMap';
import { readSecs, saysOf, viewOf, warnKey } from './air';
import { nowMs } from './clock';

export { saysOf };
/** The map's view that has a warning's area in it, beside the words and, when one lies over the map, the camera. */
export async function warnView(w, cam = false, alone = false) {
  const shapes = await outlineFor(w).catch(() => null), pts = []; for (const s of shapes || []) for (const f of s.features || [s]) for (const p of polygonsOf(f.geometry || f)) for (const [lon, lat] of p[0]) pts.push([lat, lon]);
  if (!pts.length) for (const p of polygonsOf(areaOf(w))) for (const [lon, lat] of p[0]) pts.push([lat, lon]);
  return pts.length ? viewOf(pts, { right: alone ? 110 : 800, left: cam ? 440 : 110, top: 150, bottom: 150 }) : null;
}

export default function Read({ show, set, canMove }) {
  const { mergedActive, mergedUpcoming } = useWarnings({ poll: 120e3 }), w = useMemo(() => (show.read ? [...mergedActive, ...mergedUpcoming].find((x) => warnKey(x) === show.read) : null), [show.read, mergedActive, mergedUpcoming]);
  const kept = useRef(w), [here, setHere] = useState(!!w), box = useRef(null), text = useRef(null), [px, setPx] = useState(30); if (w) kept.current = w;
  const said = w ? JSON.stringify([show.read, saysOf(w)]) : '', secs = w ? readSecs(w) / (show.away?.on ? Number(show.away.pace) || 1 : 1) : 0;      // (the same words asked for again do not start afresh)
  useEffect(() => { if (said) { setHere(true); setPx(30); return undefined; } const t = setTimeout(() => setHere(false), 420); return () => clearTimeout(t); }, [said]);
  /* below what stands in its corner, such as the clock */
  const [top, setTop] = useState(84), panel = useRef(null);
  useLayoutEffect(() => {
    const e = panel.current, stage = e?.closest('.ls-stage'); if (!stage || !said) return; const S = stage.getBoundingClientRect(), k = S.width / 1920; let t = 84;
    for (const n of stage.querySelectorAll('.ls-laid:not(.t-frame):not(.t-ticker)')) { const b = n.getBoundingClientRect(), left = (b.left - S.left) / k, right = (b.right - S.left) / k, foot = (b.bottom - S.top) / k; if (b.width && right > 1176 && left < 1846 && foot < 420) t = Math.max(t, Math.round(foot + 18)); }
    if (t !== top) setTop(t);
  });
  /* as large as fits, never smaller than can be read on a phone; then it moves */
  useEffect(() => { const b = box.current; if (b && w && px > 25 && b.scrollHeight > b.clientHeight + 2) setPx(px - 1); }, [px, said, here]); // eslint-disable-line react-hooks/exhaustive-deps
  /* by the clock, so that a slow computer reaches the end in time too: the first lines stand still while they are read, then it moves, then the last ones stand */
  const began = useRef(0); useEffect(() => { began.current = nowMs(); }, [said]);
  useEffect(() => {
    const b = box.current; if (!b || !said) return undefined; let raf = 0;
    const go = () => {
      const most = b.scrollHeight - b.clientHeight, turn = secs + 4, at = ((nowMs() - began.current) / 1000) % (show.away?.on ? 1e9 : turn), v = (most + b.clientHeight) / secs, first = (0.42 * b.clientHeight) / v;
      if (most > 4) b.scrollTop = Math.max(0, Math.min(most, (at - first) * v)); raf = requestAnimationFrame(go);
    };
    raf = requestAnimationFrame(go); return () => cancelAnimationFrame(raf);
  }, [said, px, here, secs]); // eslint-disable-line react-hooks/exhaustive-deps
  const v = w || kept.current; if (!here || !v) return null; const r = rankOf(v);
  return (<section ref={panel} style={{ top }} className={`ls-read r${r}${w ? ' in' : ' out'}`}><header><span className="ls-badge"><WxIcon cond={WARN_ICON(v.type)} size={66} /></span><div><b>{v.severity} warning</b><span>{v.type}</span></div>{canMove && <button type="button" aria-label="Close the warning" onClick={() => set(['read'], null)}><X size={34} /></button>}</header>
    <p className="when">{spanWords(v)}</p>
    <div ref={box} className="ls-says" style={{ fontSize: px }}><div ref={text}>{saysOf(v).map(([h, p, li], i) => <div key={h || i} className={h ? undefined : 'lead'}>{h && <h3>{h}</h3>}{p.map((x) => <p key={x}>{x}</p>)}{li.length > 0 && <ul>{li.map((x) => <li key={x}>{x}</li>)}</ul>}</div>)}</div></div>
    <footer>{v.isManual ? 'Issued by MyWeatherUK' : 'Issued by the Met Office'}</footer></section>);
}
