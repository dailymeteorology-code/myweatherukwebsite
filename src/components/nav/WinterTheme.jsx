/* The winter dress of the computer's top bar (3 Dec 2026, at the user's request; simplified the same day: "just make it simpler"): from 1 December to
   the end of February a calm winter-blue bar with a little snow falling in it. That is all of it. The Christmas part of it, a small hat on the first
   letter of the site's name until Twelfth Night, was taken out on 2 Jan 2027 (the user: "remove the Christmas theme … but keep the winter theme").
   It turns itself on and off by the UK date, as the poppy does (BannerMarks.jsx), so nothing needs taking down. Nothing moves for a visitor who has
   asked for less motion. */
import React, { useMemo } from 'react';
import './winter.css';

const londonDate = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' });   // YYYY-MM-DD

/** Is the site in its winter dress today? */
export function isWinter(today = londonDate()) {
  const md = today.slice(5);                       // MM-DD
  return md >= '12-01' || md < '03-01';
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

/** The site's name in its winter dress: exactly as it is the rest of the year (its own colour, "UK" in the accent). `ink` and `accent` are the two
 *  colours, where the place it sits in does not already give them. */
export function WinterWordmark({ name = 'MyWeatherUK', ink, accent, style }) {
  const uk = /UK$/.test(name) && name.length > 2, head = uk ? name.slice(0, -2) : name;
  return <span className="wx-mark" translate="no" style={{ color: ink, ...style }}>{head}{uk && <span style={{ color: accent || 'var(--accent-uk)' }}>UK</span>}</span>;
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
