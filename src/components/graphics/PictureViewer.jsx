/* A graphic opened large, over the page: two fingers, a double tap or the wheel come closer, a finger or the mouse moves it, and it
   can be saved or handed to the phone's own share sheet.

   live(width): the graphic as the page draws it, shown at once; make(): the finished picture (a blob), which takes a few seconds
   and then takes its place. A phone lets a page share only straight after a tap, so the picture is made first and shared then. */
import { useImmersive } from '@/components/app/immersive';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Loader2, Share2, X } from 'lucide-react';
import { saveBlob } from '@/components/graphics/outlookKit';

const CSS = `
.pv { position: fixed; inset: 0; z-index: 2147483000; display: flex; flex-direction: column; background: rgba(4,6,14,0.95); color: #f5f7fb;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, system-ui, sans-serif; overscroll-behavior: contain; }
.pv-stage { position: relative; flex: 1; min-height: 0; overflow: hidden; touch-action: none; cursor: zoom-in; }
.pv-stage.is-close { cursor: grab; }
.pv-stage.is-moving { cursor: grabbing; }
.pv-pic { position: absolute; left: 50%; top: 50%; transform-origin: 0 0; user-select: none; -webkit-user-select: none; }
.pv-pic img { display: block; width: 100%; height: 100%; -webkit-user-drag: none; }
.pv-bar { flex: none; display: flex; align-items: center; justify-content: center; gap: 10px; padding: 12px 16px calc(12px + env(safe-area-inset-bottom, 0px)); }
.pv-btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px; padding: 0 18px; border-radius: 12px; border: 1px solid rgba(255,255,255,0.18);
  background: rgba(255,255,255,0.08); color: inherit; font: inherit; font-size: .95rem; font-weight: 650; cursor: pointer; }
.pv-btn.is-main { background: #f5f7fb; color: #0b1220; border-color: #f5f7fb; }
.pv-btn:disabled { opacity: .55; cursor: default; }
.pv-btn svg { width: 18px; height: 18px; flex: none; }
.pv-btn:focus-visible, .pv-x:focus-visible { outline: 2px solid #0a84ff; outline-offset: 2px; }
.pv-x { position: absolute; z-index: 2; top: calc(10px + env(safe-area-inset-top, 0px)); right: 12px; width: 44px; height: 44px; display: inline-flex; align-items: center; justify-content: center;
  border-radius: 50%; border: 1px solid rgba(255,255,255,0.18); background: rgba(8,12,24,0.72); color: inherit; cursor: pointer; }
.pv-x svg { width: 20px; height: 20px; }
.pv-spin { animation: pv-spin 1s linear infinite; }
@keyframes pv-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .pv-spin { animation-duration: 3s; } }
`;
const MOST = 6;

export default function PictureViewer({ label, live, make, name, title, ratio, onClose }) {
  useImmersive(); // the phone's tab bar steps away meanwhile
  const [pic, setPic] = useState({ busy: true }), [box, setBox] = useState(null), [at, setAt] = useState({ k: 1, x: 0, y: 0 }), [moving, setMoving] = useState(false);
  const stage = useRef(null), shut = useRef(null), touch = useRef({ on: new Map(), tap: 0 });

  useEffect(() => {
    let there = true, url = null;
    make().then((blob) => { if (!there) return; url = URL.createObjectURL(blob); setPic({ url, file: new File([blob], name, { type: blob.type }) }); })
      .catch((e) => { console.warn('[graphic]', e?.message || e); if (there) setPic({ error: true }); });
    return () => { there = false; if (url) URL.revokeObjectURL(url); };
  }, []);                                                  // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const before = document.activeElement, key = (e) => { if (e.key === 'Escape') onClose(); };
    shut.current?.focus({ preventScroll: true });
    const was = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('keydown', key); document.body.style.overflow = was; before?.focus?.({ preventScroll: true }); };
  }, [onClose]);

  /* the largest the picture fits at */
  useEffect(() => {
    const el = stage.current;
    const measure = () => { const m = el.clientWidth < 640 ? 8 : 20, w = Math.min(el.clientWidth - 2 * m, (el.clientHeight - 2 * m) * ratio); setBox({ w, h: w / ratio }); };
    measure();
    const o = new ResizeObserver(measure);
    o.observe(el);
    return () => o.disconnect();
  }, [ratio]);

  /* moved no further than its edges; closer about the point (x, y) of the stage */
  const hold = (n) => {
    const el = stage.current, k = Math.max(1, Math.min(MOST, n.k)), X = Math.max(0, (box.w * k - el.clientWidth) / 2 + 24), Y = Math.max(0, (box.h * k - el.clientHeight) / 2 + 24);
    return k <= 1 ? { k: 1, x: 0, y: 0 } : { k, x: Math.max(-X, Math.min(X, n.x)), y: Math.max(-Y, Math.min(Y, n.y)) };
  };
  const place = (e) => { const r = stage.current.getBoundingClientRect(); return [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2]; };
  const closer = (f, [x, y], dx = 0, dy = 0) => setAt((a) => { const k = Math.max(1, Math.min(MOST, a.k * f)), g = k / a.k; return hold({ k, x: x - (x - a.x) * g + dx, y: y - (y - a.y) * g + dy }); });
  const middle = (m) => { const p = [...m.values()]; return p.length < 2 ? p[0] : [(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2]; };
  const apart = (m) => { const p = [...m.values()]; return Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]); };
  const down = (e) => {
    const t = touch.current;
    try { stage.current.setPointerCapture(e.pointerId); } catch { /* fine without */ }
    if (t.on.size >= 2) return;
    t.on.set(e.pointerId, place(e));
    if (t.on.size === 1) t.moved = 0;
    setMoving(true);
  };
  const move = (e) => {
    const t = touch.current;
    if (!t.on.has(e.pointerId)) return;
    const m0 = middle(t.on), d0 = t.on.size > 1 ? apart(t.on) : 0;
    t.on.set(e.pointerId, place(e));
    const m1 = middle(t.on), dx = m1[0] - m0[0], dy = m1[1] - m0[1];
    t.moved += Math.hypot(dx, dy) + (d0 ? 10 : 0);
    closer(d0 ? apart(t.on) / Math.max(1, d0) : 1, m1, dx, dy);
  };
  const up = (e) => {
    const t = touch.current;
    if (!t.on.delete(e.pointerId)) return;
    if (t.on.size) return;
    setMoving(false);
    if (e.type !== 'pointerup' || t.moved > 8) { t.tap = 0; return; }
    /* a tap: twice comes closer, or goes back; once beside the picture puts it away */
    const [x, y] = place(e), out = at.k === 1 && box && (Math.abs(x) > box.w / 2 || Math.abs(y) > box.h / 2), now = performance.now();
    if (out) { onClose(); return; }
    if (now - t.tap < 330) { t.tap = 0; if (at.k > 1) setAt({ k: 1, x: 0, y: 0 }); else closer(2.6, [x, y]); } else t.tap = now;
  };
  useEffect(() => {
    const el = stage.current;
    if (!box) return undefined;
    const wheel = (e) => { e.preventDefault(); closer(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) / 240), place(e)); };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [box]);                                               // eslint-disable-line react-hooks/exhaustive-deps

  const canShare = !!pic.file && typeof navigator.canShare === 'function' && navigator.canShare({ files: [pic.file] }) && window.matchMedia('(pointer: coarse)').matches;
  const share = async () => { try { await navigator.share({ files: [pic.file], title }); } catch { /* put away again */ } };
  const quiet = (e) => e.stopPropagation();                // the page's own swipes stay out of it
  return createPortal(
    <div className="pv" role="dialog" aria-modal="true" aria-label={label} onTouchStart={quiet} onTouchMove={quiet} onTouchEnd={quiet}>
      <style>{CSS}</style>
      <button ref={shut} type="button" className="pv-x" onClick={onClose} aria-label="Close"><X aria-hidden="true" /></button>
      <div ref={stage} className={`pv-stage${at.k > 1 ? ' is-close' : ''}${moving ? ' is-moving' : ''}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        {box && (
          <div className="pv-pic" style={{ width: box.w, height: box.h, transform: `translate(${at.x}px, ${at.y}px) scale(${at.k}) translate(-50%, -50%)`, transition: moving ? 'none' : 'transform .18s ease-out' }}>
            {pic.url ? <img src={pic.url} alt={label} draggable={false} /> : live(box.w)}
          </div>
        )}
      </div>
      <div className="pv-bar">
        {pic.error ? <span>The picture could not be made just now.</span>
          : pic.busy ? <button type="button" className="pv-btn" disabled><Loader2 className="pv-spin" aria-hidden="true" />Making the picture…</button>
            : (
              <>
                {canShare && <button type="button" className="pv-btn is-main" onClick={share}><Share2 aria-hidden="true" />Share</button>}
                <button type="button" className={`pv-btn${canShare ? '' : ' is-main'}`} onClick={() => saveBlob(pic.file, name)}><Download aria-hidden="true" />Save picture</button>
              </>
            )}
      </div>
    </div>, document.body);
}
