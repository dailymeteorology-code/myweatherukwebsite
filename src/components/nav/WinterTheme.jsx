/* The winter dress of the computer's top bar and of the site's name (3 Dec 2026, at the user's request: "on PC make
   the top navigation bar winter/ Christmas themed. The same with the MyWeatherUK text"; simplified the same day:
   "make the Christmas theme better as it seems off, just make it simpler").

     winter      1 December to the end of February: a calm winter-blue bar with a little snow falling in it
     Christmas   1 December to Twelfth Night (5 January): a small hat on the first letter of the name

   That is all of it: no lights, no drifts, no holly, and the name keeps its own plain letters. It turns itself on
   and off by the UK date, as the poppy does (BannerMarks.jsx), so nothing needs taking down. The hat is drawn for
   this site: no stock art. Nothing moves for a visitor who has asked for less motion. */
import React, { useMemo } from 'react';
import './winter.css';

const londonDate = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' });   // YYYY-MM-DD

/** Which dress the site is in today: { winter, christmas }. */
export function season(today = londonDate()) {
  const md = today.slice(5);                       // MM-DD
  const winter = md >= '12-01' || md < '03-01';
  const christmas = md >= '12-01' || md <= '01-05';
  return { winter, christmas };
}

/* the bar's own colours while it is in winter dress: one flat, quiet blue */
export function winterBar(isDark) {
  return isDark ? {
    bg: '#0b1b33',
    panel: 'rgba(9,22,42,0.985)',
    border: '1px solid rgba(160,200,255,0.14)',
    ink: '#eef6ff', sub: '#c7dbf3', faint: '#93b0d1', accent: '#7dd3fc',
    hover: 'rgba(160,200,255,0.14)',
  } : {
    bg: '#f1f7fd',
    panel: 'rgba(250,253,255,0.99)',
    border: '1px solid #cfe0f1',
    ink: '#0d2440', sub: '#2c4a6b', faint: '#55718f', accent: '#0b6fc2',
    hover: 'rgba(13,60,110,0.07)',
  };
}

/* ── the one drawing ──────────────────────────────────────────────────────── */

function SantaHat({ style }) {
  return (
    <svg viewBox="0 0 40 34" aria-hidden="true" style={{ display: 'block', ...style }}>
      <path d="M6.5 25 C8 12.5 16.5 3.2 26.8 4 C32 4.6 35.4 9 36.2 15.4 C33.4 12.2 30.2 11.2 27.2 12.2 C29.9 16 31 20.6 31 25 Z" fill="#d91f2e" />
      <rect x="3" y="22.6" width="31.4" height="8.6" rx="4.3" fill="#ffffff" stroke="#c9d9ea" strokeWidth="0.8" />
      <circle cx="36.3" cy="16.6" r="3.7" fill="#ffffff" stroke="#c9d9ea" strokeWidth="0.8" />
    </svg>
  );
}

/** The site's name in its winter dress: the name exactly as it is the rest of the year (its own colour, "UK" in the
 *  accent), and at Christmas a small hat on the first letter. Sizes follow the font size it is given (em), so the
 *  same mark serves the bar and the home page's title. `ink` and `accent` are the two colours, where the place it
 *  sits in does not already give them. */
export function FestiveWordmark({ name = 'MyWeatherUK', christmas, ink, accent, className, style }) {
  const uk = /UK$/.test(name) && name.length > 2;
  const head = uk ? name.slice(0, -2) : name;
  return (
    <span className={`wx-mark${className ? ` ${className}` : ''}`} translate="no" style={{ color: ink, ...style }}>
      {christmas && <SantaHat style={{ position: 'absolute', left: '-0.17em', top: '-0.3em', width: '0.74em', height: '0.63em', transform: 'rotate(-16deg)', pointerEvents: 'none' }} />}
      {head}{uk && <span style={{ color: accent || 'var(--accent-uk)' }}>UK</span>}
    </span>
  );
}

/** What the bar wears: a little snow falling inside it, and nothing else. It is decoration: it takes no clicks. */
export function WinterBarDecor({ isDark }) {
  const flakes = useMemo(() => Array.from({ length: 12 }, (_, i) => {
    const r = (n) => { const x = Math.sin((i + 1) * 12.9898 * n) * 43758.5453; return x - Math.floor(x); };
    /* spread evenly along the bar, each nudged a little, so they never bunch up */
    return { left: `${(((i + 0.2 + r(1) * 0.6) / 12) * 100).toFixed(2)}%`, size: 2 + r(2) * 1.6, dur: 9 + r(3) * 7, delay: -r(4) * 16, sway: (r(5) - 0.5) * 18, op: 0.35 + r(6) * 0.35 };
  }), []);
  return (
    <div className={`wx-decor ${isDark ? 'is-dark' : 'is-light'}`} aria-hidden="true">
      <span className="wx-fall">
        {flakes.map((f, i) => (
          <i key={i} style={{ left: f.left, width: f.size, height: f.size, opacity: f.op, animationDuration: `${f.dur}s`, animationDelay: `${f.delay}s`, '--sway': `${f.sway}px` }} />
        ))}
      </span>
    </div>
  );
}
