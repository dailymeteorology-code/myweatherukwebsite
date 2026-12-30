/* Met Office warnings in force over the searched town (and the admin's own, e.g. wildfire).
 *
 * Sits directly above the forecast: a warning is the single most important thing on the page, so
 * it goes before the detail rather than after it. Each one is a card in its severity's colour:
 * the type's own symbol, the severity, when it runs, and a live line saying whether it is in force
 * now or how long until it starts. Tapped, it opens the map of the warned area with the place on it, one line,
 * when it starts and ends, and the way to the whole of it on the Warnings page (WarningPeek.jsx, 30 Dec 2026).
 *
 * The same warnings also run along the hourly forecast as bars over the hours they cover
 * (LocationForecast.jsx); tapping one of those shows the same few things in a small sheet (WarningOver below).
 */
import React, { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { warningSymbol } from '@/components/warnings/WarningSymbols';
import { spanWords } from '@/lib/warningRules';
import { AnimatePresence, motion } from 'framer-motion';
import WarningPeek, { WarningShort } from './WarningPeek';

/* the type's symbol (MyWeatherUK's own, warnings/WarningSymbols): the same one the bar on the hourly forecast carries */
export const warningIcon = (type) => warningSymbol(type);

/* Text on the severity colour. Dark on yellow and amber (white on orange is barely 3:1), white on
   red, which is a shade deeper than the map's red for the same reason. */
export const SEVERITY_INK = { Yellow: '#2a2000', Amber: '#2b1200', Red: '#ffffff' };
export const SEVERITY_FILL = { Yellow: '#facc15', Amber: '#f97316', Red: '#dc2626' };
export const severityFill = (s) => SEVERITY_FILL[s] || SEVERITY_FILL.Yellow;
export const severityInk = (s) => SEVERITY_INK[s] || SEVERITY_INK.Yellow;

export const warningName = (w) => `${w.severity} warning of ${String(w.type).toLowerCase()}`;

const rgba = (hex, a) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

const inWords = (ms) => {
  const min = Math.max(1, Math.round(ms / 60e3));
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  if (h < 36) return `${h} hour${h === 1 ? '' : 's'}`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'}`;
};

/** Where the warning stands now: { live, text }. */
export function warningStatus(w, now = Date.now()) {
  if (w.startMs && now < w.startMs) return { live: false, text: `Starts in ${inWords(w.startMs - now)}` };
  if (!w.endMs) return { live: true, text: 'In force now' };
  if (now < w.endMs) return { live: true, text: `In force now · ends in ${inWords(w.endMs - now)}` };
  return { live: false, text: 'Ended' };
}

/* its symbol, how serious, what of, when, and where it stands now */
function WarningHead({ warning: w, now }) {
  const fill = severityFill(w.severity), ink = severityInk(w.severity), Icon = warningIcon(w.type), status = warningStatus(w, now);
  return (
    <>
      <span className="lw-warn-icon" style={{ background: fill, color: ink }}><Icon size={22} strokeWidth={2.2} /></span>
      <span className="lw-warn-text">
        <span className="lw-warn-top">
          <b className="lw-warn-badge" style={{ background: fill, color: ink }}>{w.severity}</b>
          <span className="lw-warn-type">{`${w.type} warning`}</span>
        </span>
        <span className="lw-warn-when">{spanWords(w)}</span>
        <span className={`lw-warn-status${status.live ? ' is-live' : ''}`}>
          <i style={{ background: status.live ? fill : 'rgba(255,255,255,0.7)' }} />{status.text}
        </span>
      </span>
    </>
  );
}

function WarningCard({ warning: w, open, onToggle, now, place }) {
  const fill = severityFill(w.severity);
  return (
    <div id={`lw-warn-${w.id}`} className="lw-warn" style={{
      background: `linear-gradient(105deg, ${rgba(fill, 0.34)}, ${rgba(fill, 0.1)} 70%)`,
      borderColor: rgba(fill, 0.6),
      boxShadow: `inset 4px 0 0 ${fill}`,
    }}>
      <button type="button" className="lw-warn-head" onClick={onToggle} aria-expanded={open}>
        <WarningHead warning={w} now={now} />
        <ChevronDown className="lw-warn-chev" size={18} style={{ transform: open ? 'rotate(180deg)' : 'none' }} />
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            style={{ overflow: 'hidden' }}>
            <div className="lw-warn-body" style={{ borderTopColor: rgba(fill, 0.35), '--wk-sev': fill }}>
              <WarningShort warning={w} place={place} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** One warning in a small sheet over the page. */
export function WarningOver({ warning, place, onClose }) {
  return <WarningPeek warning={warning} place={place} fill={severityFill(warning.severity)} onClose={onClose} head={<WarningHead warning={warning} now={Date.now()} />} />;
}

export default function LocationWarnings({ warnings = [], openId = null, onToggle, place = null }) {
  /* the status lines count down, so the cards re-read the clock every minute */
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60e3);
    return () => clearInterval(id);
  }, []);
  if (!warnings.length) return null;
  return (
    <div className="lw-warns">
      {warnings.map((w) => (
        <WarningCard key={w.id} warning={w} now={now} place={place} open={openId === w.id} onToggle={() => onToggle?.(openId === w.id ? null : w.id)} />
      ))}
    </div>
  );
}
