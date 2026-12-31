/* The window the storm's picture is framed and saved in (31 Dec 2026). It opens on what the tracker's screen shows; dragged, pinched or zoomed with the wheel, the
   picture is always exactly what is seen (stormShot.js draws both). */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Loader2, Minus, Moon, Plus, Sun, X } from 'lucide-react';
import { useBackCloses } from '@/lib/appBack';
import { SHAPES } from '@/components/warnings/warningImage';
import { boxOf, drawStorm, kept, ready, viewOf } from './stormShot';
import '@/components/warnings/save-picture.css';
import './storm-picture.css';

const KEY = 'mwuk_storm_picture';
const last = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };

/* scene: what is on the tracker (stormShot.js says how); seen: the box of the world its screen shows; wide: whether that screen is wider than it is high */
export default function StormPicture({ scene, seen, wide, dark, onClose }) {
  const [shape, setShape] = useState(wide ? 'wide' : 'tall'), [look, setLook] = useState(() => (last().look === 'dark' ? 'dark' : 'light')), [view, setView] = useState(() => viewOf(seen, wide ? 'wide' : 'tall'));
  const [kit, setKit] = useState(null), [state, setState] = useState('drawing'), box = useRef(null), cv = useRef(null), grab = useRef(new Map());
  useBackCloses(true, onClose);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify({ look })); } catch { /* storage blocked */ } }, [look]);
  useEffect(() => { let on = true; ready().then((k) => { if (on) { setKit(k); setState('ready'); } }).catch(() => on && setState('failed')); return () => { on = false; }; }, []);
  useEffect(() => { if (!kit) return undefined; const f = requestAnimationFrame(() => drawStorm(cv.current, scene, { shape, look, view }, kit)); return () => cancelAnimationFrame(f); }, [kit, scene, shape, look, view]);
  useEffect(() => {
    const before = document.activeElement, over = document.body.style.overflow;
    document.body.style.overflow = 'hidden'; box.current?.focus({ preventScroll: true });
    const key = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      if (e.key !== 'Tab') return;
      const all = [...box.current.querySelectorAll('button:not(:disabled),canvas')], to = e.shiftKey ? all[all.length - 1] : all[0], end = e.shiftKey ? all[0] : all[all.length - 1];
      if (document.activeElement === end || document.activeElement === box.current) { e.preventDefault(); to?.focus(); }
    };
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('keydown', key, true); document.body.style.overflow = over; before?.focus?.({ preventScroll: true }); };
  }, [onClose]);

  /* ── framing: the point under the finger stays under it. A point is told from the middle, in widths of the picture ── */
  const spot = useCallback((x, y) => { const r = cv.current.getBoundingClientRect(); return [(x - r.left - r.width / 2) / r.width, (y - r.top - r.height / 2) / r.width]; }, []);
  const touch = () => setState((s) => (s === 'saved' ? 'ready' : s));
  const move = useCallback((from, to, by) => { touch(); setView((v) => { const w = kept({ ...v, w: v.w / by }).w; return kept({ w, x: v.x + from[0] * v.w - to[0] * w, y: v.y + from[1] * v.w - to[1] * w }); }); }, []);
  const middle = () => { const p = [...grab.current.values()], n = p.length; return { at: [p.reduce((a, q) => a + q[0], 0) / n, p.reduce((a, q) => a + q[1], 0) / n], far: n > 1 ? Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]) : 0 }; };
  const hold = {
    onPointerDown: (e) => { if (e.pointerType === 'mouse' && e.button) return; try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* follows without */ } grab.current.set(e.pointerId, spot(e.clientX, e.clientY)); },
    onPointerMove: (e) => { if (!grab.current.has(e.pointerId)) return; const a = middle(); grab.current.set(e.pointerId, spot(e.clientX, e.clientY)); const b = middle(); move(a.at, b.at, a.far > 0.01 && b.far > 0.01 ? b.far / a.far : 1); },
    onPointerUp: (e) => grab.current.delete(e.pointerId), onPointerCancel: (e) => grab.current.delete(e.pointerId),
    onKeyDown: (e) => { const d = { ArrowLeft: [0.06, 0], ArrowRight: [-0.06, 0], ArrowUp: [0, 0.06], ArrowDown: [0, -0.06] }[e.key]; if (d) { e.preventDefault(); move([0, 0], d, 1); } else if (e.key === '+' || e.key === '=') move([0, 0], [0, 0], 1.3); else if (e.key === '-') move([0, 0], [0, 0], 1 / 1.3); },
  };
  useEffect(() => { const c = cv.current, wheel = (e) => { e.preventDefault(); const p = spot(e.clientX, e.clientY); move(p, p, Math.exp(-Math.max(-120, Math.min(120, e.deltaY * (e.deltaMode ? 30 : 1))) * 0.0022)); }; c.addEventListener('wheel', wheel, { passive: false }); return () => c.removeEventListener('wheel', wheel); }, [spot, move]);
  const turn = (s) => { touch(); setShape(s); if (s !== shape) setView((v) => kept({ ...v, w: v.w * (s === 'tall' ? 0.6 : 1 / 0.6) })); };

  const save = async () => {
    setState('saving');
    try {
      const [blob, { download }] = await Promise.all([new Promise((r) => cv.current.toBlob(r, 'image/jpeg', 0.94)), import('@/lib/modelViewer')]);
      if (!blob) throw new Error('no picture');
      download(blob, `MyWeatherUK ${scene.name} ${new Date(scene.step.ms).toISOString().slice(0, 16).replace('T', ' ').replace(':', '')}Z.jpg`);
      setState('saved');
    } catch { setState('failed'); }
  };
  const pick = (value, set) => ({ 'aria-pressed': value, className: value ? 'is-on' : '', onClick: set });
  return createPortal(
    <div className={`sp${dark ? ' is-dark' : ''}`} onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} className="sp-box" role="dialog" aria-modal="true" aria-label="Save the storm map as a picture" tabIndex={-1}>
        <header><b>Save picture</b><button type="button" className="sp-x" onClick={onClose} aria-label="Close"><X size={20} /></button></header>
        <div className={`sp-stage is-${shape}`}>
          <div className="sp-picture"><canvas ref={cv} className="spm" tabIndex={0} role="img" aria-label="The picture as it will be saved. Drag to move, pinch or scroll to zoom." {...hold} /></div>
          {state === 'drawing' && <span className="sp-note" role="status"><Loader2 className="animate-spin" size={22} /></span>}
          {state === 'failed' && <span className="sp-note" role="alert">The picture could not be made. Please try again.</span>}
        </div>
        <div className="sp-choose">
          <p className="spm-how">Drag the picture to move it, pinch or scroll to zoom.</p>
          <div className="spm-to"><button type="button" aria-label="Zoom out" onClick={() => move([0, 0], [0, 0], 1 / 1.4)}><Minus size={19} /></button><button type="button" onClick={() => { touch(); setView(viewOf(seen, shape)); }}>My screen</button><button type="button" onClick={() => { touch(); setView(viewOf(boxOf(scene.track), shape)); }}>Whole track</button><button type="button" aria-label="Zoom in" onClick={() => move([0, 0], [0, 0], 1.4)}><Plus size={19} /></button></div>
          <div className="sp-row" role="group" aria-label="Shape">
            {SHAPES.map((s) => <button key={s.id} type="button" {...pick(shape === s.id, () => turn(s.id))}><i className={`is-${s.id}`} aria-hidden="true" /><span><b>{s.name} <em>{s.size}</em></b><small>{s.use}</small></span></button>)}
          </div>
          <div className="sp-row" role="group" aria-label="Light or dark">
            <button type="button" {...pick(look === 'light', () => { touch(); setLook('light'); })}><Sun size={18} /><span><b>Light</b></span></button>
            <button type="button" {...pick(look === 'dark', () => { touch(); setLook('dark'); })}><Moon size={18} /><span><b>Dark</b></span></button>
          </div>
          <button type="button" className="sp-save" disabled={!kit || state === 'saving'} onClick={save}><Download size={18} />{state === 'saved' ? 'Saved. Save again' : 'Save picture'}</button>
        </div>
      </div>
    </div>, document.body);
}
