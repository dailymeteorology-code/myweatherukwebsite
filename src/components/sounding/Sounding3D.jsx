/* The 3-D sounding on screen (soundingGL.js draws it): a WebGL2 canvas with a 2-D canvas over it for the labels,
   drag to orbit, pinch or scroll to zoom, a slow turn by itself (not with reduced motion), paused while off screen.
   Its ref makes the exports: a PNG of the view, and a GIF or MP4 of one full turn, each with the logo, the place,
   the model and the time. */
import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { createScene, loadGround } from './soundingGL';
import { FONT, drawHeader, loadLogo, palette } from './skewtDraw';

function drawLabels(ctx, list, s, dark, W = Infinity) {
  ctx.save();
  ctx.lineJoin = 'round';
  for (const l of list) {
    ctx.font = `${l.weight} ${l.size * s}px ${FONT}`;
    ctx.textAlign = l.align;
    let x = l.x + (l.align === 'right' ? -7 * s : l.align === 'left' ? 7 * s : 0);
    const y = l.y + 4 * s, tw = ctx.measureText(l.text).width;
    /* kept inside the view */
    if (l.align === 'right') x = Math.max(tw + 5 * s, Math.min(W - 5 * s, x));
    else if (l.align === 'left') x = Math.max(5 * s, Math.min(W - tw - 5 * s, x));
    ctx.lineWidth = 3.2 * s; ctx.strokeStyle = dark ? 'rgba(3,8,18,0.82)' : 'rgba(255,255,255,0.9)';
    ctx.strokeText(l.text, x, y);
    ctx.fillStyle = l.colour; ctx.fillText(l.text, x, y);
  }
  ctx.restore();
}

export const LEGEND = (dark) => [
  [dark ? '#ff5a5f' : '#dc2626', 'Temperature', 'line'], [dark ? '#34d399' : '#059669', 'Dew point', 'line'], [dark ? '#f8fafc' : '#0b1a31', 'Rising air', 'dash'],
  [dark ? '#60a5fa' : '#1d4ed8', '0 °C level', 'ring'], [dark ? 'rgba(255,90,95,0.7)' : 'rgba(220,38,38,0.5)', 'Storm energy', 'fill'],
];

function drawLegend(ctx, W, H, s, dark) {
  const pal = palette(dark);
  const items = LEGEND(dark);
  ctx.save();
  ctx.font = `650 ${12.5 * s}px ${FONT}`;
  const widths = items.map(([, t]) => ctx.measureText(t).width + 30 * s);
  const total = widths.reduce((a, b) => a + b, 0) + 16 * s;
  let x = (W - total) / 2 + 8 * s;
  const y = H - 46 * s;
  ctx.fillStyle = dark ? 'rgba(6,12,24,0.66)' : 'rgba(255,255,255,0.8)';
  ctx.beginPath(); ctx.roundRect((W - total) / 2, y - 14 * s, total, 28 * s, 14 * s); ctx.fill();
  items.forEach(([c, t, kind], i) => {
    ctx.strokeStyle = c; ctx.fillStyle = c; ctx.lineWidth = 3 * s;
    if (kind === 'dash') ctx.setLineDash([4 * s, 3 * s]);
    if (kind === 'ring') { ctx.beginPath(); ctx.arc(x + 8 * s, y, 5 * s, 0, 7); ctx.stroke(); } else if (kind === 'fill') { ctx.fillRect(x, y - 5 * s, 16 * s, 10 * s); } else { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 16 * s, y); ctx.stroke(); }
    ctx.setLineDash([]);
    ctx.fillStyle = pal.ink; ctx.textAlign = 'left'; ctx.fillText(t, x + 22 * s, y + 4.5 * s);
    x += widths[i];
  });
  ctx.font = `${10.5 * s}px ${FONT}`; ctx.fillStyle = pal.ink3; ctx.textAlign = 'right';
  ctx.fillText('Arrows: the wind at each km, coloured by speed · Ground: Esri World Imagery, AWS Terrain Tiles · myweatheruk.com', W - 14 * s, H - 12 * s);
  ctx.restore();
}

const Sounding3D = forwardRef(function Sounding3D({ g, lat, lon, dark, phone, height, fmt, meta }, ref) {
  const wrap = useRef(null), cv = useRef(null), ov = useRef(null), sceneRef = useRef(null);
  const [failed, setFailed] = useState(false);
  const [hint, setHint] = useState(true);
  const fmtRef = useRef(fmt);
  fmtRef.current = fmt;

  /* the scene, made once */
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let scene = null;
    try { scene = createScene(cv.current, { dark, reducedMotion: reduced.matches, phone }); } catch (e) { console.warn('3D sounding:', e); scene = null; }
    if (!scene) { setFailed(true); return undefined; }
    sceneRef.current = scene;
    const onRM = () => scene.setReducedMotion(reduced.matches);
    reduced.addEventListener('change', onRM);
    const octx = ov.current.getContext('2d');
    const off = scene.onFrame((cam) => {
      const el = ov.current;
      if (!el) return;
      const { W, H, dpr } = scene.state;
      octx.setTransform(dpr, 0, 0, dpr, 0, 0);
      octx.clearRect(0, 0, W, H);
      drawLabels(octx, scene.labels(cam, W, H, fmtRef.current), 1, scene.state.dark, W);
    });
    const size = () => {
      const r = wrap.current.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, phone ? 1.75 : 2);
      scene.resize(r.width, r.height, dpr);
      ov.current.width = Math.round(r.width * dpr); ov.current.height = Math.round(r.height * dpr);
    };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(wrap.current);
    /* drawn only while on screen and the page is visible */
    let onScreen = true;
    const sync = () => (onScreen && !document.hidden ? scene.start() : scene.stop());
    const io = new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; sync(); });
    io.observe(wrap.current);
    document.addEventListener('visibilitychange', sync);
    const lost = (e) => { e.preventDefault(); setFailed(true); };
    cv.current.addEventListener('webglcontextlost', lost);
    sync();
    const c = cv.current;
    return () => {
      off(); ro.disconnect(); io.disconnect(); document.removeEventListener('visibilitychange', sync); reduced.removeEventListener('change', onRM);
      c.removeEventListener('webglcontextlost', lost);
      scene.destroy(); sceneRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { sceneRef.current?.setTheme(dark); }, [dark]);
  useEffect(() => { if (g) sceneRef.current?.setProfile(g, { animate: true }); }, [g, failed]);
  useEffect(() => {
    let live = true;
    sceneRef.current?.setGround(null);
    loadGround(lat, lon).then((gr) => { if (live && gr) sceneRef.current?.setGround(gr); });
    return () => { live = false; };
  }, [lat, lon, failed]);

  /* orbit, pinch and wheel: only on the 3-D view itself (the map's gestures elsewhere are left alone) */
  useEffect(() => {
    const el = cv.current;
    if (!el) return undefined;
    const pts = new Map();
    let pinch = 0;
    const down = (e) => {
      el.setPointerCapture?.(e.pointerId);
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      sceneRef.current?.setDragging(true);
      setHint(false);
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); }
    };
    const move = (e) => {
      const p = pts.get(e.pointerId);
      if (!p) return;
      const s = sceneRef.current;
      if (pts.size === 1) s?.orbit(e.clientX - p[0], e.clientY - p[1]);
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (pinch > 0) s?.zoomBy(pinch / d);
        pinch = d;
      }
    };
    const up = (e) => { pts.delete(e.pointerId); pinch = 0; if (!pts.size) sceneRef.current?.setDragging(false); };
    const wheel = (e) => { e.preventDefault(); sceneRef.current?.zoomBy(Math.exp(e.deltaY * 0.0012)); sceneRef.current?.poke(); setHint(false); };
    el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el.removeEventListener('pointerdown', down); el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); el.removeEventListener('wheel', wheel);
    };
  }, [failed]);

  /* exports */
  useImperativeHandle(ref, () => {
    const frameAt = (logo) => (ctx, W, H, yaw, t) => {
      const scene = sceneRef.current;
      const { cam, restore } = scene.renderAt(W, H, yaw, t);
      ctx.drawImage(scene.gl.canvas, 0, 0, W, H);
      restore();
      const s = W / 620;
      drawLabels(ctx, scene.labels(cam, W, H, fmtRef.current), s, scene.state.dark, W);
      const pal = palette(scene.state.dark);
      const grad = ctx.createLinearGradient(0, 0, 0, 120 * s);
      grad.addColorStop(0, scene.state.dark ? 'rgba(3,8,18,0.75)' : 'rgba(255,255,255,0.85)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad; ctx.fillRect(0, 0, W, 120 * s);
      drawHeader(ctx, W, meta, pal, logo, s * 0.9, true);
      drawLegend(ctx, W, H, s * 0.9, scene.state.dark);
    };
    const run = async (fn) => {
      const scene = sceneRef.current;
      if (!scene) throw new Error('The 3D view is not available in this browser.');
      scene.stop();
      try { return await fn(scene, frameAt(await loadLogo())); } finally { scene.start(); }
    };
    return {
      available: () => !!sceneRef.current,
      png: () => run(async (scene, frame) => {
        const W = 1440, H = 1440;
        const c = document.createElement('canvas'); c.width = W; c.height = H;
        frame(c.getContext('2d'), W, H, scene.yaw, scene.time);
        return new Promise((res) => c.toBlob(res, 'image/png'));
      }),
      gif: (onProgress, cancelled) => run(async (scene, frame) => {
        const { makeGif } = await import('@/lib/modelViewer');
        const count = 72, y0 = scene.yaw, t0 = scene.time;
        return makeGif({ count, W: 480, H: 480, delayOf: () => 65, onProgress, cancelled, render: (i, ctx, W, H) => frame(ctx, W, H, y0 + (i / count) * Math.PI * 2, t0 + i * 0.065) });
      }),
      mp4: (onProgress, cancelled) => run(async (scene, frame) => {
        const { makeVideo } = await import('@/lib/modelViewer');
        const fps = 30, count = fps * 12, y0 = scene.yaw, t0 = scene.time;
        return makeVideo({ count, W: 1080, H: 1080, fps, onProgress, cancelled, render: (i, ctx, W, H) => frame(ctx, W, H, y0 + (i / count) * Math.PI * 2, t0 + i / fps) });
      }),
    };
  }, [meta]);

  const pal = palette(dark);
  return (
    <div ref={wrap} style={{ position: 'relative', height, borderRadius: phone ? 16 : 10, overflow: 'hidden', background: dark ? '#060d1a' : '#e6eef7' }}>
      {failed ? (
        <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', padding: 24, textAlign: 'center', color: pal.ink2, fontSize: 13.5, lineHeight: 1.5 }}>
          This browser or device cannot draw the 3D view. The 2D chart shows everything the 3D view does.
        </div>
      ) : (
        <>
          <canvas ref={cv} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', touchAction: 'none', cursor: 'grab', display: 'block' }}
            aria-label="3D view of the air above the place: drag to turn, pinch or scroll to zoom" role="img" />
          <canvas ref={ov} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} />
          {hint && (
            <div style={{ position: 'absolute', left: '50%', bottom: 10, transform: 'translateX(-50%)', pointerEvents: 'none', fontSize: 11.5, fontWeight: 650,
              padding: '5px 11px', borderRadius: 999, background: dark ? 'rgba(6,12,24,0.7)' : 'rgba(255,255,255,0.85)', color: pal.ink2, whiteSpace: 'nowrap' }}>
              Drag to turn · {phone ? 'pinch' : 'scroll'} to zoom
            </div>
          )}
          <div style={{ position: 'absolute', right: 8, bottom: hint ? 38 : 6, fontSize: 9, color: pal.ink3, pointerEvents: 'none', transition: 'bottom .3s' }}>Ground: Esri, AWS Terrain Tiles</div>
        </>
      )}
    </div>
  );
});

export default Sounding3D;
