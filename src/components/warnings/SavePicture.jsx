/* "Save picture" of a warning (30 Dec 2026, at the user's request: "export the warning photos in a 9:16 format also, I can choose … choose if it
   exports in light or dark mode"). The button opens a small window: the shape, light or dark, and the picture itself as it will be saved, drawn
   again with every choice (warningImage.js). What was chosen last is there the next time.

   Several warnings in one picture (2 Jan 2027, at the user's request): with more than one in force or on the way (`all`), each is a button here, and
   the picture is of those that are on: a card for each, up to four, or all of them on one map, up to eight. Opened from a warning, that one is on; opened from the map, those on the map are (`start`). */
import { useImmersive } from '@/components/app/immersive';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Download, LayoutList, Loader2, Map as MapIcon, Moon, Sun, X } from 'lucide-react';
import { MOST, MOST_ON_MAP, SHAPES, drawWarningsPicture, inOrder, saveWarningPicture } from './warningImage';
import { warningSymbol } from './WarningSymbols';
import { warningKey } from './warningState';
import './save-picture.css';

const KEY = 'mwuk_warning_picture';
const last = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };

const at = (v, o) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', ...o }).format(new Date(v));
const hour = (v) => at(v, { hour: '2-digit', minute: '2-digit' }), day = (v) => at(v, { weekday: 'short' });
const spell = (w) => (!w.validFrom ? 'In force' : !w.validTo ? `From ${day(w.validFrom)} ${hour(w.validFrom)}`
  : `${day(w.validFrom)} ${hour(w.validFrom)} – ${day(w.validTo) === day(w.validFrom) ? '' : `${day(w.validTo)} `}${hour(w.validTo)}`);

function SaveWindow({ warning, all, start, dark, logoUrl, onClose }) {
  /* the warnings as they were when this opened: the page's own list is made again every minute */
  const [list] = useState(() => inOrder(warning && !all.some((w) => warningKey(w) === warningKey(warning)) ? [warning, ...all] : all));
  const [on, setOn] = useState(() => (warning ? [warningKey(warning)] : inOrder(start?.length ? start : list).slice(0, last().onMap ? MOST_ON_MAP : MOST).map(warningKey)));
  const [onMap, setOnMap] = useState(() => !!last().onMap), most = onMap ? MOST_ON_MAP : MOST;
  const chosen = useMemo(() => list.filter((w) => on.includes(warningKey(w))).slice(0, most), [list, on, most]);
  const lay = (v) => { setOnMap(v); if (!v) setOn(list.map(warningKey).filter((k) => on.includes(k)).slice(0, MOST)); };
  const turn = (key) => setOn((was) => (!was.includes(key) ? (was.length < most ? [...was, key] : was) : was.length > 1 ? was.filter((k) => k !== key) : was));
  const [shape, setShape] = useState(() => (last().shape === 'wide' ? 'wide' : 'tall')), [look, setLook] = useState(() => (last().look === 'dark' ? 'dark' : 'light'));
  const [picture, setPicture] = useState(null), [state, setState] = useState('drawing'), box = useRef(null), stage = useRef(null);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify({ shape, look, onMap })); } catch { /* storage blocked */ } }, [shape, look, onMap]);
  useEffect(() => {
    let gone = false;
    setState('drawing');
    drawWarningsPicture(chosen, { shape, look, logoUrl, onMap })
      .then((canvas) => { if (!gone) { setPicture(canvas); setState('ready'); } })
      .catch(() => { if (!gone) { setPicture(null); setState('failed'); } });
    return () => { gone = true; };
  }, [chosen, shape, look, logoUrl, onMap]);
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
    try { await saveWarningPicture(picture, chosen[0], { shape, look, count: chosen.length }); setState('saved'); } catch { setState('failed'); }
  };
  const pick = (value, set) => ({ 'aria-pressed': value, className: value ? 'is-on' : '', onClick: set });
  return createPortal(
    <div className={`sp${dark ? ' is-dark' : ''}`} onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} className="sp-box" role="dialog" aria-modal="true" aria-label="Save picture" tabIndex={-1}>
        <header><b>Save picture</b><button type="button" className="sp-x" onClick={onClose} aria-label="Close"><X size={20} /></button></header>
        <div className={`sp-stage is-${shape}`}>
          <div ref={stage} className="sp-picture" role="img" aria-label="The picture as it will be saved" />
          {state === 'drawing' && <span className="sp-note" role="status"><Loader2 className="animate-spin" size={22} /></span>}
          {state === 'failed' && <span className="sp-note" role="alert">The picture could not be made. Please try again.</span>}
        </div>
        <div className="sp-choose">
          {list.length > 1 && (
            <div className="sp-which">
              <p><b>Warnings in the picture</b><span>{list.length > most ? `${on.length} of ${most} at most` : `${on.length}/${list.length}`}</span></p>
              <div role="group" aria-label="Warnings in the picture">
                {list.map((w) => {
                  const key = warningKey(w), is = on.includes(key), Symbol = warningSymbol(w.type);
                  return (
                    <button key={key} type="button" aria-pressed={is} className={is ? 'is-on' : ''} disabled={!is && on.length >= most} onClick={() => turn(key)}>
                      <i className={`is-${String(w.severity || 'Yellow').toLowerCase()}`} aria-hidden="true"><Symbol /></i>
                      <span><b>{w.type}</b><small>{spell(w)}</small></span>
                      <em aria-hidden="true">{is && <Check size={13} strokeWidth={3.4} />}</em>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {chosen.length > 1 && (
            <div className="sp-row sp-lay" role="group" aria-label="How they are shown">
              <button type="button" {...pick(!onMap, () => lay(false))}><LayoutList size={18} /><span><b>A card each</b></span></button>
              <button type="button" {...pick(onMap, () => lay(true))}><MapIcon size={18} /><span><b>All on one map</b></span></button>
            </div>
          )}
          <div className="sp-row" role="group" aria-label="Shape">
            {SHAPES.map((s) => (
              <button key={s.id} type="button" {...pick(shape === s.id, () => setShape(s.id))}>
                <i className={`is-${s.id}`} aria-hidden="true" /><span><b>{s.name} <em>{s.size}</em></b><small>{s.use}</small></span>
              </button>
            ))}
          </div>
          <div className="sp-row is-plain" role="group" aria-label="Light or dark">
            <button type="button" {...pick(look === 'light', () => setLook('light'))}><Sun size={18} /><span><b>Light</b></span></button>
            <button type="button" {...pick(look === 'dark', () => setLook('dark'))}><Moon size={18} /><span><b>Dark</b></span></button>
          </div>
          <button type="button" className="sp-save" disabled={!picture || state === 'drawing' || state === 'saving'} onClick={save}><Download size={18} />{state === 'saved' ? 'Saved. Save again' : 'Save picture'}</button>
        </div>
      </div>
    </div>, document.body);
}

export default function SavePicture({ warning = null, all = [], start = null, dark, logoUrl, className, words }) {
  const [open, setOpen] = useState(false), close = useRef(() => setOpen(false)).current;
  useImmersive(open); // the phone's tab bar steps away meanwhile
  const mine = warning ? warningKey(warning) : '', says = warning ? 'Save this warning as a picture' : 'Save the warnings as a picture';
  useEffect(() => { setOpen(false); }, [mine]);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label={says} title={says}>
        <Download />{words && <span className="wg-txt">Save picture</span>}
      </button>
      {open && <SaveWindow warning={warning} all={all} start={start} dark={dark} logoUrl={logoUrl} onClose={close} />}
    </>
  );
}
