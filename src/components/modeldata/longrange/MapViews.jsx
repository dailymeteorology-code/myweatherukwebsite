/* Long range maps (1.10 update, 10 Dec 2026): the map every long-range view draws on (MapCanvas, HtmlKey, GreyKey). Drawn by
   lrCommon's drawMap, so the screen and the downloads are the same picture. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { drawMap, getOutlines, loadOutlines, projFor, rgb } from './lrCommon';
import { showsGrey } from './weekly';

/* the width a chart has to fill */
export function useWidth(ref, fallback = 600) {
  const [w, setW] = useState(fallback);
  useEffect(() => {
    if (!ref.current) return undefined;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

/* a map on the screen: draws itself again when anything it shows changes; a tap picks a place */
/* the coasts and borders, once they are in */
function useOutlines() {
  const [o, setO] = useState(getOutlines);
  useEffect(() => { let on = true; loadOutlines().then((x) => { if (on) setO(x); }).catch(() => {}); return () => { on = false; }; }, []);
  return o;
}
/** Whether the map on show has grey in it, which its key then names (weekly.js showsGrey). */
export function useGrey(view, layer, aspect) {
  const o = useOutlines();
  return useMemo(() => showsGrey(view, layer, aspect), [view, layer, aspect, o]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function MapCanvas({ view, light, layer, lines, place, onPick, aspect = 0.82, maxW = 760, label }) {
  const box = useRef(null);
  const cv = useRef(null);
  const width = useWidth(box);
  const o = useOutlines();
  const W = Math.max(260, Math.min(maxW, width)), H = Math.round(W * aspect);
  const proj = useMemo(() => projFor(view, W, H), [view, W, H]);
  useEffect(() => {
    const c = cv.current;
    if (!c) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = W * dpr; c.height = H * dpr;
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawMap(ctx, 0, 0, W, H, { view, light, layer, lines, place, proj, step: 3 });
  }, [view, light, layer, lines, place, W, H, proj, o]);
  const pick = (e) => {
    if (!onPick) return;
    const r = cv.current.getBoundingClientRect();
    const ll = proj.invert([((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H]);
    if (ll) onPick({ lat: +ll[1].toFixed(2), lon: +ll[0].toFixed(2) });
  };
  return (
    <div ref={box} style={{ width: '100%' }}>
      <canvas ref={cv} onClick={pick} role="img" aria-label={label}
        style={{ width: '100%', maxWidth: W, aspectRatio: `${W} / ${H}`, borderRadius: 12, cursor: onPick ? 'crosshair' : 'default', display: 'block', margin: '0 auto' }} />
    </div>
  );
}

export function HtmlKey({ t, colour, from, to, labels, title }) {
  const stops = [], words = labels.length === 3 && labels.every(([, txt]) => !/\d/.test(txt));
  for (let k = 0; k <= 12; k++) stops.push(`${rgb(colour(from + ((to - from) * k) / 12))} ${(k / 12) * 100}%`);
  return (
    <div style={{ margin: '8px auto 0', maxWidth: 560 }}>
      {title && <div style={{ fontSize: 11.5, fontWeight: 750, color: t.ink2, marginBottom: 3 }}>{title}</div>}
      <div style={{ height: 10, borderRadius: 99, background: `linear-gradient(90deg, ${stops.join(', ')})` }} />
      {words ? (                                            // words, not numbers: on a phone, and in the longer languages, they take two lines
        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 2fr', gap: 8, fontSize: 11.5, lineHeight: 1.3, fontWeight: 700, color: t.ink3, marginTop: 3 }}>
          {labels.map(([, txt], i) => <span key={txt} style={{ textAlign: ['left', 'center', 'right'][i] }}>{txt}</span>)}
        </div>
      ) : <div style={{ position: 'relative', height: 16, fontSize: 11.5, fontWeight: 700, color: t.ink3, marginTop: 2 }}>
        {labels.map(([v, txt]) => {
          const f = (v - from) / (to - from);
          return <span key={txt} style={{ position: 'absolute', left: `${f * 100}%`, transform: `translateX(${f < 0.08 ? '0' : f > 0.92 ? '-100%' : '-50%'})`, whiteSpace: 'nowrap' }}>{txt}</span>;
        })}
      </div>}
    </div>
  );
}

/* where past forecasts were no better than expecting the average (weekly.js NOTHING, showsGrey), a map draws this grey and its key says so */
export const GREY_TEXT = 'No better than the average here';
export const greyOf = (light) => (light ? [196, 201, 209] : [88, 97, 112]);
export function GreyKey({ t }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 7, margin: '6px auto 0', maxWidth: 560, fontSize: 11.5, fontWeight: 650, color: t.ink3 }}>
      <span aria-hidden="true" style={{ width: 20, height: 10, borderRadius: 3, flexShrink: 0, background: rgb(greyOf(t.light)) }} />
      <span>{GREY_TEXT}</span>
    </div>
  );
}
/* the same on a canvas: x, y its top left corner, w the width of the colour key above it */
export function drawGreyKey(ctx, x, y, w, light) {
  ctx.save();
  ctx.fillStyle = rgb(greyOf(light)); ctx.fillRect(x, y, 34, 16);
  ctx.fillStyle = light ? '#24324A' : '#E3EAF4'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  ctx.font = `650 ${Math.round(w / 48)}px system-ui, -apple-system, Segoe UI, sans-serif`; ctx.fillText(GREY_TEXT, x + 44, y + 8);
  ctx.restore();
}
