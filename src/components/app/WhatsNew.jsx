/* What's new (9 Dec 2026, the user: "make it so that there is a apple like pop up for the update and everything
   which has been changed (list all the changes but keep it more broad). Also have it appear the first 3 times after
   the person comes onto the website the first time after the update").

   A card in the manner of an iPhone's "What's New" screen: a large title, the update's number, a short list of
   what changed (a coloured symbol, a bold line, a sentence), and one Continue button. It opens once a visit (a
   browser session), on the first three visits after the update reaches the reader, whichever page they arrive on;
   Continue, the cross or Escape puts it away for that visit. The counts are kept per update (KEY), so the next
   update's list shows three times again. Shown from UPDATE on, whatever comes after it (until 27 Dec 2026 only in its
   own series, 1.13.###: with several updates a day nobody saw a card for long), until the next card is written. */
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { seen as wrapped } from '@/components/wrapped/when';
import './whats-new.css';
import { X, Globe, CloudRain, Umbrella, CloudFog, Map as MapIcon, MoonStar, CalendarDays, Timer } from 'lucide-react';

const UPDATE = '1.38';
const KEY = `mwuk-whatsnew-${UPDATE}`;
const TIMES = 3;

/* 1.38 (27 Dec 2026): all that came out since 1.13's card of 25 Dec. (28 Dec: MWUK across Europe, 1.45, and the showers in the chance of
   rain, 1.46. The same card: who has seen it is not shown it again for two sentences.) */
const ITEMS = [
  [Globe, '#0a84ff', 'Ten days, anywhere in the world', 'Search any town on Location Weather for ten days of weather in its own local time. In the UK and across Europe it now comes from MWUK, our own model.'],
  [CloudRain, '#5e5ce6', 'A forecast that begins from the radar', 'MWUK and MWUK SHORT take the newest radar picture and carry the rain on from there. MWUK now runs every three hours, with a map for each hour of the first two days.'],
  [Umbrella, '#64d2ff', 'A chance of rain that means what it says', 'It comes from nine models and the radar, and in the next hours it follows each shower. When it says 30%, it rains three times in ten, and it is the same number on every page.'],
  [CloudFog, '#a1a7b3', 'Fog and mist', 'MWUK finds far more of the fog than before, and has a new map of the chance of fog. A place’s page says when fog is likely.'],
  [MapIcon, '#ff9f0a', 'All storm areas on one map', 'Press All on TCM NOVA to see every outlook area together, with the lightning. The storm risk now reaches across the central Atlantic.'],
  [MoonStar, '#ffd60a', 'A storm model that learns every night', 'Each night TCM NOVA checks its maps against the real lightning and corrects itself. The nightly calibration says in plain words what it changed.'],
  [CalendarDays, '#ff375f', 'Long range, made anew', 'Outlooks for the weeks, the month and the three months ahead, with El Niño, the polar vortex and the sea temperatures. Each one says how good it has been.'],
  [Timer, '#30d158', 'When the next run comes', 'Run status counts down to each model’s next run and shows how long it takes. When the radar or another feed is down, the maps say so.'],
];

/* The update itself and every later one: its news stands until the next card takes its place. */
const number = (v) => { const [a, b] = String(v).split('.').map(Number); return a * 1000 + b; };

function shouldShow() {
  try {
    if (window.name === 'mwuk-on-air') return false;                                 // a page shown on the live stream
    if (new URLSearchParams(window.location.search).has('whatsnew')) return true;     // a link that opens it again
    if (!(number(typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '') >= number(UPDATE))) return false;
    if (sessionStorage.getItem(KEY)) return false;
    const n = Number(localStorage.getItem(KEY) || 0);
    return n < TIMES;
  } catch { return false; }
}
function noteShown() {
  try {
    sessionStorage.setItem(KEY, '1');
    localStorage.setItem(KEY, String(Number(localStorage.getItem(KEY) || 0) + 1));
  } catch { /* storage blocked: it shows each visit, which is better than never */ }
}

export default function WhatsNew() {
  const [open, setOpen] = useState(false);
  const btn = useRef(null);
  useEffect(() => {
    if (wrapped.now || !shouldShow()) return undefined;       // MyWeather Wrapped has this visit: its card comes with the next one
    const id = setTimeout(() => { setOpen(true); noteShown(); }, 900);     // after the page has drawn itself
    return () => clearTimeout(id);
  }, []);
  useEffect(() => {
    if (!open) return undefined;
    btn.current?.focus();
    const key = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open]);
  if (!open) return null;
  return createPortal(
    <div className="wn-wrap" onClick={() => setOpen(false)}>
      <div className="wn-card" role="dialog" aria-modal="true" aria-labelledby="wn-title" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="wn-x" onClick={() => setOpen(false)} aria-label="Close"><X size={16} /></button>
        <div className="wn-scroll">
          <img src="/icons/logo-320.webp" alt="" className="wn-logo" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
          <h2 id="wn-title">What&rsquo;s New in MyWeatherUK</h2>
          <p className="wn-ver">Version {typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : UPDATE}</p>
          <ul>
            {ITEMS.map(([Icon, colour, title, text]) => (
              <li key={title}>
                <span className="wn-ico" style={{ color: colour }}><Icon size={26} strokeWidth={2.1} /></span>
                <div><b>{title}</b><span>{text}</span></div>
              </li>
            ))}
          </ul>
        </div>
        <div className="wn-foot">
          <button ref={btn} type="button" className="wn-go" onClick={() => setOpen(false)}>Continue</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
