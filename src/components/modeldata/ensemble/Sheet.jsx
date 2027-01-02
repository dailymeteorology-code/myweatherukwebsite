import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

/* a panel rising from the bottom of the screen (phones), as Forecast's are: drag the handle down or tap outside to
   close. Drawn into the page's own frame, so it covers its top bar as theirs do. */
export default function Sheet({ t, host, title, onClose, children, tall }) {
  const [dy, setDy] = useState(0);
  const start = useRef(null);
  const down = (e) => { if (e.target.closest('button')) return; start.current = e.clientY; e.currentTarget.setPointerCapture?.(e.pointerId); };
  const move = (e) => { if (start.current != null) setDy(Math.max(0, e.clientY - start.current)); };
  const up = () => { if (start.current == null) return; start.current = null; if (dy > 70) onClose(); setDy(0); };
  const body = (
    <>
      <div onClick={onClose} style={{ position: 'absolute', inset: 0, zIndex: 44, background: 'rgba(2,6,14,0.45)' }} />
      <div role="dialog" aria-modal="true" aria-label={title} className="ensx-sheet" style={{ ...t.glass, backdropFilter: 'none', WebkitBackdropFilter: 'none', background: t.solid,
        maxHeight: tall ? '86%' : '64%', transform: `translateY(${dy}px)`, transition: start.current == null ? 'transform .2s ease' : 'none' }}>
        <div className="ensx-sheet-head" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          <i aria-hidden="true" />
          <div><span>{title}</span><button type="button" className="ensx-ib" aria-label="Close" title="Close" onClick={onClose}><X size={15} /></button></div>
        </div>
        <div className="ensx-sheet-body">{children}</div>
      </div>
    </>
  );
  return host ? createPortal(body, host) : body;
}
