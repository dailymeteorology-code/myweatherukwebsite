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
import { X, Zap, CloudRain, CloudLightning, Wind, CalendarDays, Snowflake, Gauge } from 'lucide-react';

const UPDATE = '1.12';
const KEY = `mwuk-whatsnew-${UPDATE}`;
const TIMES = 3;

/* 1.12 (22 Dec 2026), with the two pages of 1.11, which came out the same day. The Graphic Studio's tools are the admins', so they
   are not listed. */
const ITEMS = [
  [Zap, '#ffd60a', 'TCM NOVA for all of Europe', 'The chance of thunderstorms up to four days ahead, from Iceland to Turkey, worked out for each region’s own hills, seas and seasons. See what a storm needs, one ingredient at a time.'],
  [CloudRain, '#64d2ff', 'A new Hyper-Short', 'Rain and storms for the next 24 hours, starting from the newest radar picture and made again several times an hour. It is now on phones too, on the TCM & MWUK page.'],
  [CloudLightning, '#ff9f0a', 'Lightning on the storm maps', 'Switch on lightning strikes to see where it has really struck, on top of the forecast.'],
  [Wind, '#5e5ce6', 'Truer hail and wind chances', 'Large hail and damaging gusts are now given only where a storm could really bring them, and TCM NOVA has the three German weather models back.'],
  [CalendarDays, '#ff375f', 'This month and this year', 'On Location Weather, see how warm, cold and wet every day and every month has been where you are, beside what is usual.'],
  [Snowflake, '#64d2ff', 'TCM & MWUK', 'Our snow model, MWUK FROST, now sits beside TCM NOVA and TCM V3 on one page, with the same maps, days and layers.'],
  [Gauge, '#30d158', 'Forecast confidence', 'A new graph on Weather Patterns shows how well all the weather models agree, day by day for two weeks: green when the forecast is surer than usual, red when it is less sure.'],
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
