/* "Save picture" of a warning (30 Dec 2026, at the user's request: "export the warning photos in a 9:16 format also, I can choose … choose if it
   exports in light or dark mode"). The button opens a small window: the shape, light or dark, and the picture itself as it will be saved, drawn
   again with every choice (warningImage.js). What was chosen last is there the next time. */
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Loader2, Moon, Sun, X } from 'lucide-react';
import { SHAPES, drawWarningPicture, saveWarningPicture } from './warningImage';
import './save-picture.css';

const KEY = 'mwuk_warning_picture';
const last = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };

function SaveWindow({ warning, dark, logoUrl, onClose }) {
  const [shape, setShape] = useState(() => (last().shape === 'wide' ? 'wide' : 'tall')), [look, setLook] = useState(() => (last().look === 'dark' ? 'dark' : 'light'));
  const [picture, setPicture] = useState(null), [state, setState] = useState('drawing'), box = useRef(null), stage = useRef(null);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify({ shape, look })); } catch { /* storage blocked */ } }, [shape, look]);
  useEffect(() => {
    let gone = false;
    setState('drawing');
    drawWarningPicture(warning, { shape, look, logoUrl })
      .then((canvas) => { if (!gone) { setPicture(canvas); setState('ready'); } })
      .catch(() => { if (!gone) { setPicture(null); setState('failed'); } });
    return () => { gone = true; };
  }, [warning, shape, look, logoUrl]);
  /* the drawn canvas itself is the preview: what is seen is what is saved */
  useEffect(() => { const el = stage.current; if (!el) return; el.replaceChildren(...(picture ? [picture] : [])); }, [picture]);
  useEffect(() => {
    const before = document.activeElement, over = document.body.style.overflow;
    document.body.style.overflow = 'hidden'; box.current?.focus({ preventScroll: true });
    const key = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      if (e.key !== 'Tab') return;
      const all = [...box.current.querySelectorAll('button:not(:disabled)')], to = e.shiftKey ? all[all.length - 1] : all[0], end = e.shiftKey ? all[0] : all[all.length - 1];
      if (document.activeElement === end || document.activeElement === box.current) { e.preventDefault(); to?.focus(); }
    };
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('keydown', key, true); document.body.style.overflow = over; before?.focus?.({ preventScroll: true }); };
  }, [onClose]);
  const save = async () => {
    setState('saving');
    try { await saveWarningPicture(picture, warning, { shape, look }); setState('saved'); } catch { setState('failed'); }
  };
  const pick = (value, set) => ({ 'aria-pressed': value, className: value ? 'is-on' : '', onClick: set });
  return createPortal(
    <div className={`sp${dark ? ' is-dark' : ''}`} onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} className="sp-box" role="dialog" aria-modal="true" aria-label="Save this warning as a picture" tabIndex={-1}>
        <header><b>Save picture</b><button type="button" className="sp-x" onClick={onClose} aria-label="Close"><X size={20} /></button></header>
        <div className={`sp-stage is-${shape}`}>
          <div ref={stage} className="sp-picture" role="img" aria-label="The picture as it will be saved" />
          {state === 'drawing' && <span className="sp-note" role="status"><Loader2 className="animate-spin" size={22} /></span>}
          {state === 'failed' && <span className="sp-note" role="alert">The picture could not be made. Please try again.</span>}
        </div>
        <div className="sp-choose">
          <div className="sp-row" role="group" aria-label="Shape">
            {SHAPES.map((s) => (
              <button key={s.id} type="button" {...pick(shape === s.id, () => setShape(s.id))}>
                <i className={`is-${s.id}`} aria-hidden="true" /><span><b>{s.name} <em>{s.size}</em></b><small>{s.use}</small></span>
              </button>
            ))}
          </div>
          <div className="sp-row" role="group" aria-label="Light or dark">
            <button type="button" {...pick(look === 'light', () => setLook('light'))}><Sun size={18} /><span><b>Light</b></span></button>
            <button type="button" {...pick(look === 'dark', () => setLook('dark'))}><Moon size={18} /><span><b>Dark</b></span></button>
          </div>
          <button type="button" className="sp-save" disabled={!picture || state === 'drawing' || state === 'saving'} onClick={save}><Download size={18} />{state === 'saved' ? 'Saved. Save again' : 'Save picture'}</button>
        </div>
      </div>
    </div>, document.body);
}

export default function SavePicture({ warning, dark, logoUrl, className, words }) {
  const [open, setOpen] = useState(false), close = useRef(() => setOpen(false)).current;
  useEffect(() => { setOpen(false); }, [warning]);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label="Save this warning as a picture" title="Save this warning as a picture">
        <Download />{words && <span className="wg-txt">Save picture</span>}
      </button>
      {open && <SaveWindow warning={warning} dark={dark} logoUrl={logoUrl} onClose={close} />}
    </>
  );
}
