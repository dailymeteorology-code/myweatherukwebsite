/* A graph on a canvas as wide as its box (the drawing is ensemble/draw.js, the same as the downloads'): pointing
   at it reads a time, pressing it picks that time. Touch scrolls the page up and down as usual (pan-y). */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

export default function GraphCanvas({ height, draw, onHover, onPick, label, deps }) {
  const box = useRef(null), cv = useRef(null), geo = useRef(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const fit = () => setW(Math.round(el.clientWidth));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const c = cv.current;
    if (!c || !w) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    c.width = Math.round(w * dpr); c.height = Math.round(height * dpr);
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, height);
    geo.current = draw(ctx, { x: 0, y: 0, w, h: height }) || null;
  }, [w, height, ...deps]);   // eslint-disable-line react-hooks/exhaustive-deps
  const at = (e) => {
    const g = geo.current;
    if (!g?.index) return null;
    const r = e.currentTarget.getBoundingClientRect();
    return g.index(e.clientX - r.left);
  };
  return (
    <div ref={box} className="ensx-graph" style={{ height }}>
      <canvas ref={cv} role="img" aria-label={label} style={{ width: '100%', height }}
        onPointerMove={(e) => onHover?.(at(e))} onPointerLeave={() => onHover?.(null)} onClick={(e) => { const i = at(e); if (i != null) onPick?.(i); }} />
    </div>
  );
}
