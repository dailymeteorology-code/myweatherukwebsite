/* What's new (9 Dec 2026, the user: "make it so that there is a apple like pop up for the update and everything
   which has been changed (list all the changes but keep it more broad). Also have it appear the first 3 times after
   the person comes onto the website the first time after the update").

   A card in the manner of an iPhone's "What's New" screen: a large title, the update's number, a short list of
   what changed (a coloured symbol, a bold line, a sentence), and one Continue button. It opens once a visit (a
   browser session), on the first three visits after the update reaches the reader, whichever page they arrive on;
   Continue, the cross or Escape puts it away for that visit. The counts are kept per update (KEY), so the next
   update's list shows three times again. Shown for UPDATE's whole series (1.12.###): the small fixes after it
   carry the same news. */
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './whats-new.css';
import { X, Globe, Clock, Map as MapIcon, Snowflake, CloudRain, Thermometer, History } from 'lucide-react';

const UPDATE = '1.13';
const KEY = `mwuk-whatsnew-${UPDATE}`;
const TIMES = 3;

/* 1.13 (25 Dec 2026): all that came out since 1.12's card of 22 Dec. The Graphic Studio's tools are the admins', so they are not
   listed. */
const ITEMS = [
  [Globe, '#ffd60a', 'Storms from the Atlantic to North Africa', 'TCM NOVA now covers all of Europe, the Atlantic and North Africa. It learned from 434 days of real lightning, and the lightning page shows North Africa too.'],
  [Clock, '#0a84ff', 'Hour by hour', 'The thunderstorm forecast is made again every hour. See each hour ahead, and every half hour of the next twelve.'],
  [MapIcon, '#ff9f0a', 'Outlooks for the UK and Europe', 'Thunderstorm and snow outlooks are now made whenever there is a risk: for the UK, and for the part of Europe where the weather is.'],
  [Snowflake, '#64d2ff', 'A new snow model', 'MWUK FROST is rebuilt and now covers all of Europe, ten days ahead, with truer amounts when it is close to freezing. Its page shows what snow needs, one map at a time.'],
  [CloudRain, '#5e5ce6', 'Rain where it really falls', 'MWUK and MWUK SHORT no longer show light rain almost everywhere, and both now cover all of Europe on Model Data. The radar’s look ahead uses MWUK SHORT.'],
  [Thermometer, '#ff375f', 'Truer days on Location Weather', 'The high and low of each day now run from midnight to midnight, and rain shows in the hour it falls.'],
  [History, '#30d158', 'Look back at earlier runs', 'Open an earlier run of the storm and snow models and see how the forecast changed. The storm risk levels now mean the same on every map.'],
];

function shouldShow() {
  try {
    if (new URLSearchParams(window.location.search).has('whatsnew')) return true;     // a link that opens it again
    if (!String(typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '').startsWith(`${UPDATE}.`)) return false;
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
    if (!shouldShow()) return undefined;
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
          <img src="/logo.png" alt="" className="wn-logo" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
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
