/* The bars of the thunderstorm and the snow risk, read by sliding (30 Dec 2026, the user: "make it much easier to swipe through the
   risks on the Thunderstorm and snow risk charts"). They were read by a finger held on a bar a few pixels wide, with the words under
   the finger's hand, and a quick slide turned to the next card instead.

   Now a finger anywhere on the chart or on its times moves the marker, at any speed, and it stays where it is left; what it stands
   on is said large above the bars; ‹ and › go one bar at a time, and so do the arrow keys. It begins on the likeliest time. The card
   itself is changed by the names above it, or by a swipe anywhere but on the chart (SwipeCards.jsx).

   bars: [{ key, from, to (0 to 1 across), p (per cent), colour (or null), dry }]; at, onAt: the bar the marker is
   on; read: { when, value, what, level: { word, colour }, more }; ticks: [{ x, label, odd }]; lines: [x], the days' beginnings. */
import React, { useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

/** The bar the marker begins on: the likeliest, the first of them. */
export const likeliest = (ps) => ps.reduce((best, p, i) => (p > ps[best] ? i : best), 0);

export default function RiskSlider({ bars, top, guides, at, onAt, read, ticks, lines = [], label, className = '' }) {
  const box = useRef(null);
  const held = useRef(null);                                     // the finger or the mouse that is on it
  const n = bars.length, bar = bars[at];
  const to = (k) => onAt(Math.max(0, Math.min(n - 1, k)));
  const pick = (e) => {
    const r = box.current?.getBoundingClientRect();
    if (!r?.width) return;
    const x = (e.clientX - r.left) / r.width, k = bars.findIndex((b) => b.to > x);
    to(k < 0 ? n - 1 : k);
  };
  const down = (e) => {
    if (e.button > 0) return;
    held.current = e.pointerId;
    e.currentTarget.setPointerCapture?.(e.pointerId);            // it goes on being read when the finger slides off the chart
    pick(e);
  };
  const move = (e) => { if (held.current === e.pointerId || (held.current == null && e.pointerType === 'mouse')) pick(e); };
  const up = () => { held.current = null; };
  const key = (e) => {
    const next = { ArrowLeft: at - 1, ArrowDown: at - 1, ArrowRight: at + 1, ArrowUp: at + 1, PageDown: at - 6, PageUp: at + 6, Home: 0, End: n - 1 }[e.key];
    if (next == null) return;
    e.preventDefault();
    to(next);
  };
  const mid = (bar.from + bar.to) / 2;
  return (
    <div className={`lw-risk ${className}`}>
      <div className="lw-rread">
        <button type="button" aria-label="Earlier" disabled={at === 0} onClick={() => to(at - 1)}><ChevronLeft size={20} strokeWidth={2.4} aria-hidden="true" /></button>
        <div>
          <span className="lw-rwhen">{read.when}</span>
          <span className="lw-rval"><b>{read.value}</b> <span>{read.what}</span></span>
          <span className="lw-rmore">{read.level && <em><i style={{ background: read.level.colour }} />{read.level.word}</em>}{read.more && <span>{read.more}</span>}</span>
        </div>
        <button type="button" aria-label="Later" disabled={at === n - 1} onClick={() => to(at + 1)}><ChevronRight size={20} strokeWidth={2.4} aria-hidden="true" /></button>
      </div>
      <div className="lw-rtouch" role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={n - 1} aria-valuenow={at}
        aria-valuetext={`${read.when}: ${read.value} ${read.what}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key}>
        <div className="lw-pchart lw-rchart">
          {guides.map((v) => (
            <React.Fragment key={v}>
              <i className="lw-pguide" style={{ bottom: `${(v / top) * 100}%` }} />
              <span className="lw-pband" style={{ bottom: `${(v / top) * 100}%` }}>{v}%</span>
            </React.Fragment>
          ))}
          <div className={`lw-pbars lw-rbars${n > 70 ? ' is-many' : ''}`} ref={box}>
            {bars.map((b, k) => (
              <i key={b.key} className={`${b.dry ? 'is-dry' : ''}${k === at ? ' is-on' : ''}`}
                style={{ flex: `${b.to - b.from} 1 0`, height: `${Math.max(b.dry ? 1.5 : 4, (b.p / top) * 100)}%`, ...(b.colour ? { background: b.colour } : {}) }} />
            ))}
            {lines.map((x) => <b key={x} className="lw-sday" style={{ left: `${x * 100}%` }} />)}
            <b className="lw-rmark" style={{ left: `${mid * 100}%` }} />
          </div>
        </div>
        <div className="lw-paxis lw-saxis lw-raxis">
          {ticks.map((x) => <span key={x.x} className={x.odd ? 'is-odd' : undefined} style={{ left: `${x.x * 100}%`, ...(x.x === 0 ? { transform: 'none' } : {}) }}>{x.label}</span>)}
        </div>
      </div>
    </div>
  );
}
