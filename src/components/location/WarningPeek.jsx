/* A warning on a place's page, in short (30 Dec 2026, the user: "make it so when pressing on the warning card it only shows the map, a short
   description, start and end time and then a button which says Further Detail, which takes the person to the warnings page with the warning open").
   The same few things wherever it is pressed: inside its card, and, from its bar on the hourly forecast or its chip on a day, in a small sheet. */
import { useImmersive } from '@/components/app/immersive';
import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { ArrowRight, X } from 'lucide-react';
import { ukZone } from '@/lib/ukZone';
import WarningAreaMap from './WarningAreaMap';
import './warning-peek.css';

const TZ = 'Europe/London';
const hm = (t) => new Date(t).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const dayOf = (t) => new Date(t).toLocaleDateString('en-GB', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' });
/* its first sentence, when there is no headline */
const short = (w) => (w.headline || String(w.description || '').match(/^.{0,240}?[.!?](?=\s|$)/s)?.[0] || '').trim();

export function WarningShort({ warning: w, place, onGo }) {
  const at = (t, name) => (
    <div className="wk-time"><small>{name}</small>{t ? <><b>{hm(t)}</b><span>{dayOf(t)}</span></> : <b className="is-open">Until further notice</b>}</div>
  );
  return (
    <div className="wk">
      {place && w.area?.length > 0 && <WarningAreaMap warning={{ polygons: w.area, severity: w.severity, type: w.type }} place={place} />}
      {short(w) && <p>{short(w)}</p>}
      <div className="wk-times">{at(w.startMs, 'Starts')}<i aria-hidden="true" />{at(w.endMs, 'Ends')}</div>
      {w.startMs && <small className="wk-zone">{`${w.isManual ? 'MyWeatherUK' : 'Met Office'} · Times in ${ukZone(w.startMs)}`}</small>}
      <Link className="wk-more" to={`/Warnings?w=${encodeURIComponent(w.id)}`} state={{ back: true }} onClick={onGo}>Further Detail<ArrowRight aria-hidden="true" /></Link>
    </div>
  );
}

/** The sheet over the page. `head`: the warning's own head (its symbol, colour, type and where it stands). */
export default function WarningPeek({ warning, place, head, fill, onClose }) {
  useImmersive(); // the phone's tab bar steps away meanwhile
  const box = useRef(null);
  useEffect(() => {
    const before = document.activeElement;
    box.current?.focus({ preventScroll: true });
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('keydown', key, true); before?.focus?.({ preventScroll: true }); };
  }, [onClose]);
  return createPortal(
    <div className="wk-over" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} className="wk-sheet" role="dialog" aria-modal="true" aria-label={`${warning.severity} warning: ${warning.type}`} tabIndex={-1} style={{ '--wk-sev': fill }}>
        <header>{head}<button type="button" onClick={onClose} aria-label="Close"><X /></button></header>
        <WarningShort warning={warning} place={place} onGo={onClose} />
      </div>
    </div>, document.body);
}
