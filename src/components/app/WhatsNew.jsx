/* What's new (9 Dec 2026, the user: "make it so that there is a apple like pop up for the update and everything
   which has been changed (list all the changes but keep it more broad). Also have it appear the first 3 times after
   the person comes onto the website the first time after the update").

   A card in the manner of an iPhone's "What's New" screen: a large title, the update's number, a short list of
   what changed (a coloured symbol, a bold line, a sentence), and one Continue button. It opens once a visit (a
   browser session), on the first three visits after the update reaches the reader, whichever page they arrive on;
   Continue, the cross or Escape puts it away for that visit. The counts are kept per update (KEY), so the next
   update's list shows three times again. Shown for UPDATE's whole series (1.10.###): the small fixes after it
   carry the same news. */
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './whats-new.css';
import { X, Unlock, Layers, Radar, MapPin, Zap, BellRing, CloudRain, LayoutPanelTop, CalendarRange, Navigation, Box, Download } from 'lucide-react';

const UPDATE = '1.10';
/* 11 Dec 2026: the update grew (storm chase, the air above, long range, more ensembles), so its list shows three
   times again under a new count (the user: "do the same 3 thing as last time") */
const KEY = `mwuk-whatsnew-${UPDATE}-b`;
const TIMES = 3;

const ITEMS = [
  [Unlock, '#34c759', 'Everything open', 'No account needed to see the forecasts, the models or TCM. Signing in is only for your own settings and alerts.'],
  [Layers, '#5e5ce6', 'Ensembles', 'A new Ensembles page in Model Data: every member, the control run and the average, as maps and graphs for many measures (fog and snow depth too), the tracks of the lows and highs (spaghetti plots), and the most likely weather patterns day by day.'],
  [CalendarRange, '#30d158', 'Long range', 'More accurate one-month and three-month outlooks on clearer cards, and many more long-range maps and graphs to pick from one menu.'],
  [Navigation, '#ff375f', 'Storm chase', 'A new mode on the radar: directions with live traffic, and a spoken guide to your turns and to the storms around you and on your route.'],
  [Box, '#64d2ff', 'The air above', 'Press anywhere on the radar to see the air above that place, as a chart or as a 3D picture you can turn.'],
  [Radar, '#0a84ff', 'A sharper radar', 'Much crisper when you zoom in, a choice of rain rate or rain, sleet and snow (in one small menu), a slimmer timeline, and the thin dark line across the maps is gone.'],
  [MapPin, '#ff9f0a', 'Location Weather', 'A new day graph to slide along, with what was observed earlier shown dashed (today and yesterday), four views of the hours, this month against the average, and a truer "feels like".'],
  [Zap, '#ffd60a', 'TCM NOVA', 'Better thunderstorm forecasts that no longer run too high, smoother far-off days, and a three-day thunderstorm outlook with its own archive.'],
  [BellRing, '#ff453a', 'Warning alerts', 'Each warning now shows its own yellow, amber or red warning sign, rain and lightning their own symbols, with clearer wording, and you can send yourself a test of each.'],
  [CloudRain, '#64d2ff', 'Rain coming', 'When it is dry for the next hour but rain is due later, the rain panel opens on the next 12 hours; with no rain due it steps aside.'],
  [Download, '#ac8e68', 'Save and share', 'Save the new graphs and maps as a picture, an animated GIF or a video.'],
  [LayoutPanelTop, '#bf5af2', 'Tidier menus', 'The navigation bar tucks away while you choose a forecast, a measure, a layer or a download, and comes back when you are done.'],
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
