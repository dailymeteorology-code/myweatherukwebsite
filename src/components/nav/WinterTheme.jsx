/* The winter dress of the computer's top bar and of the site's name (3 Dec 2026, at the user's request: "on PC make
   the top navigation bar winter/ Christmas themed. The same with the MyWeatherUK text").

     winter      1 December to the end of February: a night-sky bar, snow falling in it, a drift along its foot
     Christmas   1 December to Twelfth Night (5 January): a string of lights, a hat on the M, holly after the UK

   It turns itself on and off by the UK date, as the poppy does (BannerMarks.jsx), so nothing needs taking down.
   Everything here is drawn for this site: no stock art. Nothing moves for a visitor who has asked for less motion. */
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

/* the bar's own colours while it is in winter dress */
export function winterBar(isDark) {
  return isDark ? {
    bg: 'linear-gradient(180deg, #081425 0%, #0c1f3b 58%, #12305a 100%)',
    panel: 'rgba(9,22,42,0.985)',
    border: '1px solid rgba(160,200,255,0.16)',
    ink: '#eef6ff', sub: '#c7dbf3', faint: '#93b0d1', accent: '#7dd3fc',
    hover: 'rgba(160,200,255,0.14)',
  } : {
    bg: 'linear-gradient(180deg, #f7fbff 0%, #e9f3fd 55%, #d9e9fa 100%)',
    panel: 'rgba(250,253,255,0.99)',
    border: '1px solid #c5dbf1',
    ink: '#0d2440', sub: '#2c4a6b', faint: '#55718f', accent: '#0b6fc2',
    hover: 'rgba(13,60,110,0.07)',
  };
}

/* ── the drawings ─────────────────────────────────────────────────────────── */

function SantaHat({ size = 18, style }) {
  return (
    <svg width={typeof size === 'number' ? size : undefined} height={typeof size === 'number' ? size * 0.85 : undefined} viewBox="0 0 40 34" aria-hidden="true" style={{ display: 'block', ...style }}>
      <path d="M6.5 25 C8 12.5 16.5 3.2 26.8 4 C32 4.6 35.4 9 36.2 15.4 C33.4 12.2 30.2 11.2 27.2 12.2 C29.9 16 31 20.6 31 25 Z" fill="#d91f2e" />
      <path d="M6.5 25 C8 12.5 16.5 3.2 26.8 4 C20.6 7.4 15.8 14.6 14.4 25 Z" fill="#a80f1c" opacity="0.5" />
      <rect x="3" y="22.6" width="31.4" height="8.6" rx="4.3" fill="#ffffff" />
      <rect x="3" y="27.2" width="31.4" height="4" rx="2" fill="#d8e6f5" opacity="0.7" />
      <circle cx="36.3" cy="16.6" r="3.7" fill="#ffffff" />
    </svg>
  );
}

function Holly({ size = 18, style }) {
  const leaf = 'M1.5 10 C3.4 6.2 5.6 7.2 6.6 4 C8.6 6.2 10.6 5 12.8 2.8 C12.6 6 14.8 7 13.8 10 C14.8 13 12.6 14 12.8 17.2 C10.6 15 8.6 13.8 6.6 16 C5.6 12.8 3.4 13.8 1.5 10 Z';
  return (
    <svg width={typeof size === 'number' ? size * 1.4 : undefined} height={typeof size === 'number' ? size : undefined} viewBox="0 0 28 20" aria-hidden="true" style={{ display: 'block', ...style }}>
      <g transform="rotate(-14 14 10)">
        <path d={leaf} fill="#1f8a4c" />
        <path d="M2.6 10 L13 10" stroke="#136336" strokeWidth="0.9" strokeLinecap="round" />
      </g>
      <g transform="translate(28 0) scale(-1 1) rotate(-14 14 10)">
        <path d={leaf} fill="#27a35a" />
        <path d="M2.6 10 L13 10" stroke="#136336" strokeWidth="0.9" strokeLinecap="round" />
      </g>
      <circle cx="12.4" cy="8.6" r="2.5" fill="#e0182b" />
      <circle cx="16" cy="9.6" r="2.5" fill="#c81224" />
      <circle cx="13.8" cy="12.2" r="2.5" fill="#f0283a" />
      <circle cx="11.7" cy="7.8" r="0.8" fill="#ffd0d5" />
      <circle cx="13.1" cy="11.4" r="0.8" fill="#ffd0d5" />
    </svg>
  );
}

/** The site's name in its winter dress: frosted letters with snow lying on their tops, and at Christmas a hat on
 *  the first letter and holly after the last. Sizes follow the font size it is given (em), so the same mark serves
 *  the bar and the home page's title. `tone` is the surface it sits on. */
export function FestiveWordmark({ name = 'MyWeatherUK', isDark, christmas, className, style }) {
  const uk = /UK$/.test(name) && name.length > 2;
  const head = uk ? name.slice(0, -2) : name;
  return (
    <span className={`wx-mark ${isDark ? 'is-dark' : 'is-light'}${className ? ` ${className}` : ''}`} translate="no" style={style}>
      {christmas && <SantaHat size="0.86em" style={{ position: 'absolute', left: '-0.2em', top: '-0.36em', width: '0.86em', height: '0.73em', transform: 'rotate(-17deg)', zIndex: 2, pointerEvents: 'none' }} />}
      {/* the snow: the same letters in white, a touch higher, under the name, so only a rim along each top shows */}
      <span className="wx-mark-snow" aria-hidden="true">{name}</span>
      <span className="wx-mark-ink">{head}{uk && <span className="wx-mark-uk">UK</span>}</span>
      {christmas && <Holly size="0.62em" style={{ display: 'inline-block', width: '0.87em', height: '0.62em', marginLeft: '0.22em', verticalAlign: '0.02em' }} />}
    </span>
  );
}

const BULBS = ['#ff4d5e', '#ffc93c', '#3ddc84', '#4db8ff'];

/** What the bar wears: snow falling inside it, a drift lying along its foot with a few icicles, and at Christmas a
 *  string of lights along its top. All of it is decoration over the bar: it takes no clicks. */
export function WinterBarDecor({ isDark, christmas }) {
  const flakes = useMemo(() => Array.from({ length: 22 }, (_, i) => {
    const r = (n) => { const x = Math.sin((i + 1) * 12.9898 * n) * 43758.5453; return x - Math.floor(x); };
    return { left: `${(r(1) * 100).toFixed(2)}%`, size: 1.6 + r(2) * 2.2, dur: 5 + r(3) * 6, delay: -r(4) * 11, sway: (r(5) - 0.5) * 26, op: 0.45 + r(6) * 0.5 };
  }), []);
  const drift = useMemo(() => {
    /* one long drift, uneven like settled snow; the same curve tiles every 240 px */
    const W = 240; let d = `M0 10 L0 5.2`;
    const ys = [5.2, 2.6, 4.4, 1.8, 3.6, 2.2, 4.8, 2.9, 5.2];
    for (let i = 1; i < ys.length; i++) { const x0 = ((i - 1) * W) / 8, x1 = (i * W) / 8; d += ` C${(x0 + 11).toFixed(1)} ${ys[i - 1]} ${(x1 - 11).toFixed(1)} ${ys[i]} ${x1} ${ys[i]}`; }
    return `${d} L${W} 10 Z`;
  }, []);
  const snow = isDark ? '#ffffff' : '#ffffff';
  const shade = isDark ? '#b9d4f2' : '#9fc0e2';
  return (
    <div className={`wx-decor ${isDark ? 'is-dark' : 'is-light'}`} aria-hidden="true">
      {/* stars, on the night-sky bar only */}
      {isDark && <span className="wx-stars" />}
      <span className="wx-fall">
        {flakes.map((f, i) => (
          <i key={i} style={{ left: f.left, width: f.size, height: f.size, opacity: f.op, animationDuration: `${f.dur}s`, animationDelay: `${f.delay}s`, '--sway': `${f.sway}px` }} />
        ))}
      </span>
      {christmas && (
        <span className="wx-lights">
          {Array.from({ length: 64 }, (_, i) => {
            const c = BULBS[i % 4];
            return (
              <svg key={i} width="40" height="16.5" viewBox="0 0 46 19">
                <path d="M0 1.2 Q23 9.4 46 1.2" fill="none" stroke={isDark ? '#31445c' : '#4b6480'} strokeWidth="1.1" />
                <rect x="21.2" y="5" width="3.6" height="2.8" rx="0.8" fill={isDark ? '#5b7391' : '#4b6480'} />
                <circle className="wx-glow" cx="23" cy="11.6" r="6.4" fill={c} style={{ animationDelay: `${-(i % 4) * 0.7 - (i % 7) * 0.13}s` }} />
                <ellipse className="wx-bulb" cx="23" cy="11.6" rx="2.7" ry="3.7" fill={c} style={{ animationDelay: `${-(i % 4) * 0.7 - (i % 7) * 0.13}s` }} />
                <ellipse cx="22.1" cy="10.2" rx="0.8" ry="1.2" fill="#ffffff" opacity="0.7" />
              </svg>
            );
          })}
        </span>
      )}
      {/* the drift along the foot of the bar, and the icicles under it */}
      <svg className="wx-drift" width="100%" height="20" preserveAspectRatio="none">
        <defs>
          <pattern id="wx-drift-p" width="240" height="20" patternUnits="userSpaceOnUse">
            <path d={drift} fill={shade} transform="translate(0 1.4)" />
            <path d={drift} fill={snow} />
            <path d="M18 9.6 L20.6 9.6 L19.4 17 Z M61 9.6 L64.8 9.6 L63 19.4 Z M70 9.6 L72.4 9.6 L71.2 14.4 Z M118 9.6 L121 9.6 L119.6 16.2 Z M163 9.6 L166.8 9.6 L165 18.6 Z M171 9.6 L173.2 9.6 L172.2 13.6 Z M214 9.6 L216.8 9.6 L215.4 15.4 Z" fill={isDark ? '#dcebfb' : '#c4dcf3'} opacity="0.92" />
          </pattern>
        </defs>
        <rect width="100%" height="20" fill="url(#wx-drift-p)" />
      </svg>
    </div>
  );
}
