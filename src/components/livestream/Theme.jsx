/* The stream's themes (30 Dec 2026, the user: "themes for the stream which impact what you see around the whole thing, which is new years, Christmas and Easter
   with the additional theme (so I can have 2), being snow, snow storm, thunderstorm, severe winds"). A festive one dresses the border, a weather one blows
   through it; the middle, where the maps are, is left nearly clear. */
import React, { useEffect, useMemo, useRef } from 'react';
import { H, W } from './model';

const rnd = (seed) => { let s = seed * 7919 + 13; return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; };
export const yearAhead = (now = new Date()) => (now.getMonth() > 5 ? now.getFullYear() + 1 : now.getFullYear());

/* ── behind the picture ── */
export function Backdrop({ theme, look }) {
  const { festive = 'none', weather = 'none' } = theme || {};
  return <div className={`ls-back f-${festive} w-${weather} ${look}`}><i /><i /><i /></div>;
}

/* ── Christmas: pine, baubles and a string of lights ── */
function Pine({ x0, y0, x1, y1, seed, deep = 46 }) {
  const paths = useMemo(() => {
    const r = rnd(seed), n = Math.round(Math.hypot(x1 - x0, y1 - y0) / 5), a = Math.atan2(y1 - y0, x1 - x0), out = ['', '', ''];
    for (let i = 0; i < n; i += 1) { const t = i / n, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t, s = i % 2 ? 1 : -1, b = a + s * (0.55 + r() * 0.75), l = deep * (0.55 + r() * 0.6) * (0.55 + 0.45 * Math.sin(Math.PI * Math.min(1, t * 1.3 + 0.1))); out[i % 3] += `M${x.toFixed(1)} ${y.toFixed(1)}q${(Math.cos(b) * l * 0.5).toFixed(1)} ${(Math.sin(b) * l * 0.5 + 3).toFixed(1)} ${(Math.cos(b) * l).toFixed(1)} ${(Math.sin(b) * l + 7).toFixed(1)}`; }
    return out;
  }, [x0, y0, x1, y1, seed, deep]);
  return <g fill="none" strokeLinecap="round" strokeWidth="5.5"><path d={paths[0]} stroke="#0d3b24" /><path d={paths[1]} stroke="#17603a" /><path d={paths[2]} stroke="#2c8a55" /></g>;
}
const Bauble = ({ x, y, r, c, id }) => (<g className="ls-hang" style={{ transformOrigin: `${x}px ${y - r * 2.4}px`, animationDelay: `${-(x % 7)}s` }}><path d={`M${x} ${y - r * 2.4}V${y - r}`} stroke="#d8b45a" strokeWidth="2.5" /><rect x={x - r * 0.22} y={y - r * 1.2} width={r * 0.44} height={r * 0.32} rx="3" fill="#d8b45a" /><circle cx={x} cy={y} r={r} fill={`url(#${id}-${c})`} /><ellipse cx={x - r * 0.34} cy={y - r * 0.4} rx={r * 0.24} ry={r * 0.15} fill="#fff" opacity="0.75" transform={`rotate(-35 ${x - r * 0.34} ${y - r * 0.4})`} /></g>);
function Christmas() {
  const bulbs = useMemo(() => {
    const out = [], c = ['#ff4d4d', '#ffd34d', '#4dd17a', '#4da9ff', '#ff8ad1'];
    const wave = (n, f) => { for (let i = 0; i <= n; i += 1) out.push([...f(i / n), c[out.length % 5]]); };
    wave(26, (t) => [130 + t * (W - 260), 40 + Math.abs(Math.sin(t * Math.PI * 6.5)) * 26]); wave(13, (t) => [W - 22 - Math.abs(Math.sin(t * Math.PI * 3.5)) * 16, 140 + t * (H - 280)]); wave(26, (t) => [W - 130 - t * (W - 260), H - 20 - Math.abs(Math.sin(t * Math.PI * 6.5)) * 14]); wave(13, (t) => [22 + Math.abs(Math.sin(t * Math.PI * 3.5)) * 16, H - 140 - t * (H - 280)]);
    return out;
  }, []);
  return (
    <svg className="ls-edge christmas" viewBox={`0 0 ${W} ${H}`}>
      <defs>{[['r', '#ff8b8b', '#c1121f', '#6a040f'], ['g', '#fff1b8', '#e0a526', '#8a5a00'], ['w', '#ffffff', '#dbe7f3', '#8fa8c2']].map(([k, a, b, c]) => <radialGradient key={k} id={`bb-${k}`} cx="0.35" cy="0.3" r="0.8"><stop offset="0" stopColor={a} /><stop offset="0.5" stopColor={b} /><stop offset="1" stopColor={c} /></radialGradient>)}</defs>
      <path d={`M${bulbs.map(([x, y]) => `${x.toFixed(0)} ${(y - 9).toFixed(0)}`).join('L')}Z`} fill="none" stroke="#0b2e1d" strokeWidth="3.5" />
      <Pine x0={-10} y0={16} x1={620} y1={6} seed={3} /><Pine x0={W + 10} y0={16} x1={W - 620} y1={6} seed={5} /><Pine x0={12} y0={-10} x1={8} y1={400} seed={7} deep={40} /><Pine x0={W - 12} y0={-10} x1={W - 8} y1={400} seed={9} deep={40} />
      <Pine x0={-10} y0={H - 14} x1={460} y1={H + 2} seed={11} deep={40} /><Pine x0={W + 10} y0={H - 14} x1={W - 460} y1={H + 2} seed={13} deep={40} /><Pine x0={0} y0={20} x1={150} y1={90} seed={15} deep={52} /><Pine x0={W} y0={20} x1={W - 150} y1={90} seed={17} deep={52} />
      {[[74, 128, 30, 'r'], [150, 104, 23, 'g'], [30, 214, 21, 'w'], [262, 88, 18, 'r'], [W - 74, 128, 30, 'g'], [W - 150, 104, 23, 'r'], [W - 30, 214, 21, 'w'], [W - 262, 88, 18, 'g']].map(([x, y, r, c]) => <Bauble key={x} x={x} y={y} r={r} c={c} id="bb" />)}
      {[[56, H - 34, 20, 'r'], [104, H - 22, 15, 'g'], [W - 56, H - 34, 20, 'g'], [W - 104, H - 22, 15, 'r']].map(([x, y, r, c]) => <circle key={x} cx={x} cy={y} r={r} fill={`url(#bb-${c})`} />)}
      {bulbs.map(([x, y, c], i) => <g key={i} className={`ls-bulb b${i % 5}`}><circle cx={x} cy={y} r="17" fill={c} opacity="0.28" /><ellipse cx={x} cy={y} rx="6.5" ry="9" fill={c} stroke="#fff" strokeOpacity="0.55" strokeWidth="1.4" /></g>)}
    </svg>
  );
}

/* ── New Year: stars on strings, gold ribbon and the year ── */
const star = (x, y, r, n = 5, k = 0.42) => `M${Array.from({ length: n * 2 }, (_, i) => { const a = (i / (n * 2)) * Math.PI * 2 - Math.PI / 2, q = i % 2 ? r * k : r; return `${(x + Math.cos(a) * q).toFixed(1)} ${(y + Math.sin(a) * q).toFixed(1)}`; }).join('L')}Z`;
function NewYear() {
  const hung = useMemo(() => { const r = rnd(21); return Array.from({ length: 22 }, (_, i) => { const t = i / 21, x = 40 + t * (W - 80), side = Math.abs(t - 0.5) * 2; return [x, 26 + side ** 2.2 * 150 + r() * 40, 9 + r() * 12 * (0.5 + side), i % 3]; }); }, []);
  const year = yearAhead();
  return (
    <svg className="ls-edge newyear" viewBox={`0 0 ${W} ${H}`}>
      <defs><linearGradient id="gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fff3c4" /><stop offset="0.35" stopColor="#e7b73c" /><stop offset="0.6" stopColor="#fff0b0" /><stop offset="1" stopColor="#b57e12" /></linearGradient></defs>
      {hung.map(([x, y, r, k], i) => <g key={i} className="ls-hang" style={{ transformOrigin: `${x}px -20px`, animationDelay: `${-i * 0.7}s` }}><path d={`M${x} -20V${y - r}`} stroke="#e7c873" strokeOpacity="0.75" strokeWidth="1.8" /><path d={star(x, y, r, k === 2 ? 4 : 5, k === 2 ? 0.28 : 0.42)} fill="url(#gold)" className={`ls-twinkle b${i % 5}`} /></g>)}
      {[[0, 1], [W, -1]].map(([x, s]) => <g key={x} fill="none" stroke="url(#gold)" strokeLinecap="round"><path d={`M${x} ${H - 210}C${x + s * 90} ${H - 180} ${x + s * 20} ${H - 90} ${x + s * 120} ${H - 70}S${x + s * 210} ${H - 6} ${x + s * 380} ${H - 24}S${x + s * 520} ${H + 10} ${x + s * 640} ${H - 8}`} strokeWidth="13" /><path d={`M${x} ${H - 130}C${x + s * 60} ${H - 150} ${x + s * 70} ${H - 30} ${x + s * 190} ${H - 44}S${x + s * 340} ${H + 4} ${x + s * 470} ${H - 12}`} strokeWidth="6" opacity="0.8" /></g>)}
      <g className="ls-year"><rect x={W / 2 - 104} y={H - 62} width="208" height="58" rx="29" fill="#0b1b3a" stroke="url(#gold)" strokeWidth="3" /><text x={W / 2} y={H - 31} textAnchor="middle" dominantBaseline="central" fill="url(#gold)">{year}</text></g>
    </svg>
  );
}

/* ── Easter: painted eggs in the grass, tulips and daffodils, blossom above ── */
const EGG = 'M0-1C.52-1 .8-.2 .8.25A.8.75 0 0 1-.8.25C-.8-.2-.52-1 0-1Z';
function Egg({ x, y, s, c, kind, turn = 0 }) {
  const [a, b, d] = c, id = `eg${x | 0}`;
  return (<g transform={`translate(${x} ${y}) rotate(${turn}) scale(${s})`}><clipPath id={id}><path d={EGG} /></clipPath><path d={EGG} fill={a} /><g clipPath={`url(#${id})`}>
    {kind === 0 && <><rect x="-1" y="-.42" width="2" height=".2" fill={b} /><path d="M-1 .02L-.75-.12-.5.02-.25-.12 0 .02 .25-.12 .5.02 .75-.12 1 .02V.18L.75.04 .5.18 .25.04 0 .18-.25.04-.5.18-.75.04-1 .18Z" fill={d} /><rect x="-1" y=".42" width="2" height=".2" fill={b} /></>}
    {kind === 1 && [[-0.4, -0.35], [0.3, -0.45], [0, 0], [-0.55, 0.2], [0.52, 0.12], [-0.2, 0.55], [0.35, 0.58], [0, -0.75]].map(([u, w], i) => <circle key={i} cx={u} cy={w} r=".13" fill={i % 2 ? b : d} />)}
    {kind === 2 && [-0.6, -0.2, 0.2, 0.6].map((w, i) => <path key={w} d={`M-1 ${w}Q-.5 ${w - 0.22} 0 ${w}T1 ${w}`} fill="none" stroke={i % 2 ? b : d} strokeWidth=".13" />)}
    <ellipse cx="-.32" cy="-.4" rx=".17" ry=".32" fill="#fff" opacity=".45" transform="rotate(18 -.32 -.4)" /></g></g>);
}
const Tulip = ({ x, y, h, c }) => (<g className="ls-stem" style={{ transformOrigin: `${x}px ${y}px`, animationDelay: `${-(x % 5)}s` }}><path d={`M${x} ${y}Q${x + 5} ${y - h / 2} ${x} ${y - h}`} stroke="#3c8f4a" strokeWidth="6" fill="none" /><path d={`M${x} ${y - 6}Q${x - 26} ${y - h * 0.4} ${x - 20} ${y - h * 0.68}Q${x - 6} ${y - h * 0.4} ${x} ${y - 6}`} fill="#4fae5c" /><path d={`M${x - 17} ${y - h - 26}Q${x - 9} ${y - h - 16} ${x - 6} ${y - h - 30}Q${x} ${y - h - 16} ${x + 6} ${y - h - 30}Q${x + 9} ${y - h - 16} ${x + 17} ${y - h - 26}Q${x + 22} ${y - h + 8} ${x} ${y - h + 8}Q${x - 22} ${y - h + 8} ${x - 17} ${y - h - 26}Z`} fill={c} /></g>);
const Daffodil = ({ x, y, h }) => (<g className="ls-stem" style={{ transformOrigin: `${x}px ${y}px`, animationDelay: `${-(x % 4)}s` }}><path d={`M${x} ${y}Q${x - 5} ${y - h / 2} ${x} ${y - h}`} stroke="#3c8f4a" strokeWidth="5" fill="none" />{[0, 60, 120, 180, 240, 300].map((a) => <ellipse key={a} cx={x} cy={y - h - 14} rx="8" ry="15" fill="#ffe566" transform={`rotate(${a} ${x} ${y - h})`} />)}<circle cx={x} cy={y - h} r="10" fill="#ff9f1c" /><circle cx={x} cy={y - h} r="5" fill="#e07a00" /></g>);
function Blossom({ flip }) {
  const spots = useMemo(() => { const r = rnd(31); return Array.from({ length: 34 }, () => { const t = r(); return [t * 520 + 10, 26 + Math.sin(t * 5) * 22 + r() * 54 * (1.1 - t) + 6, 9 + r() * 9, r() * 72]; }); }, []);
  return (<g transform={flip ? `translate(${W} 0) scale(-1 1)` : undefined}><path d="M-10 20Q150 74 300 34T560 22M-6 60Q54 130 40 260" fill="none" stroke="#7a4e36" strokeWidth="8" strokeLinecap="round" /><path className="ls-drop" d="M120 52Q170 104 150 150" fill="none" stroke="#7a4e36" strokeWidth="8" strokeLinecap="round" />
    {[...spots, [150, 128, 14, 10], [140, 152, 11, 40], [44, 190, 15, 20], [34, 232, 13, 50], [50, 262, 10, 5], [24, 150, 14, 33]].map(([x, y, r, a], i) => <g key={i} className={i === 34 || i === 35 ? 'ls-drop' : undefined} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${a.toFixed(0)})`}>{[0, 72, 144, 216, 288].map((k) => <ellipse key={k} cy={-r * 0.62} rx={r * 0.44} ry={r * 0.62} fill={i % 3 ? '#ffc9dd' : '#fff0f6'} transform={`rotate(${k})`} />)}<circle r={r * 0.26} fill="#e0527f" /></g>)}</g>);
}
function Easter() {
  const grass = useMemo(() => { const r = rnd(41), out = ['', '', '']; for (let i = 0; i < 620; i += 1) { const x = r() * W, side = Math.abs(x / W - 0.5) * 2, h = 16 + r() * 18 + side ** 2 * 34, l = (r() - 0.5) * 20; out[i % 3] += `M${x.toFixed(0)} ${H + 4}q${(l / 3).toFixed(1)} ${(-h * 0.6).toFixed(1)} ${l.toFixed(1)} ${(-h).toFixed(1)}`; } return out; }, []);
  const P = [['#ffd6e8', '#ff7eb6', '#fff'], ['#cdeafe', '#4aa8ff', '#fff'], ['#fff2b3', '#ffb703', '#ff7eb6'], ['#d9f5d0', '#59b75c', '#fff'], ['#e6d9ff', '#9b6bff', '#fff']];
  return (
    <svg className="ls-edge easter" viewBox={`0 0 ${W} ${H}`}>
      <Blossom /><Blossom flip />
      {[[36, 96, '#ff5d8f'], [188, 78, '#ffb703'], [W - 40, 100, '#9b6bff'], [W - 192, 76, '#ff5d8f'], [420, 40, '#ff8fab'], [W - 424, 40, '#ffb703']].map(([x, h, c]) => <Tulip key={x} x={x} y={H} h={h} c={c} />)}{[[112, 92], [262, 60], [W - 116, 94], [W - 266, 62], [560, 30], [W - 560, 30]].map(([x, h]) => <Daffodil key={x} x={x} y={H} h={h} />)}
      {[[76, 0, 34, 0, -12], [150, 1, 29, 1, 10], [226, 2, 25, 2, -8], [330, 3, 21, 0, 14], [500, 4, 18, 1, -10], [W - 76, 4, 34, 2, 12], [W - 152, 2, 29, 0, -10], [W - 228, 0, 25, 1, 8], [W - 332, 1, 21, 2, -14], [W - 500, 3, 18, 0, 10]].map(([x, p, s, k, t]) => <Egg key={x} x={x} y={H - s * 0.9 - 4} s={s} c={P[p]} kind={k} turn={t} />)}
      <g fill="none" strokeWidth="4.5" strokeLinecap="round"><path d={grass[0]} stroke="#2f7d3b" /><path d={grass[1]} stroke="#4aa355" /><path d={grass[2]} stroke="#7ccf6d" /></g>
    </svg>
  );
}

/* ── snow lying along the border, icicles, and the storm's cloud over the top ── */
function Lying({ deep, ice }) {
  const [low, cap, ices] = useMemo(() => {
    const r = rnd(51), hill = (n, h) => { let d = `M0 ${H}`; for (let i = 0; i <= n; i += 1) { const t = i / n, side = Math.abs(t - 0.5) * 2; d += `${i ? 'S' : 'L'}${i ? `${((t - 0.35 / n) * W).toFixed(0)} ${(H - h * (0.35 + side ** 2) - r() * h * 0.35).toFixed(0)} ` : ''}${(t * W).toFixed(0)} ${(H - h * (0.3 + 0.85 * side ** 2)).toFixed(0)}`; } return `${d}L${W} ${H}Z`; };
    let c = `M0 0H${W}V14`; for (let i = 0; i <= 34; i += 1) { const x = W - (i / 34) * W; c += `S${(x + 16).toFixed(0)} ${(16 + r() * 22 * (ice ? 1.5 : 1)).toFixed(0)} ${x.toFixed(0)} ${(12 + r() * 9).toFixed(0)}`; }
    const list = Array.from({ length: 46 }, () => { const x = r() * W, side = Math.abs(x / W - 0.5) * 2; return [x, 18 + r() * 50 * (0.35 + side), 5 + r() * 7]; });
    return [hill(18, deep), `${c}Z`, list];
  }, [deep, ice]);
  return (<svg className="ls-edge lying" viewBox={`0 0 ${W} ${H}`}><defs><linearGradient id="sn" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" /><stop offset="1" stopColor="#cfe0f2" /></linearGradient><linearGradient id="ic" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#f4faff" /><stop offset="1" stopColor="#a9d2f3" stopOpacity="0.75" /></linearGradient></defs>
    {ice && ices.map(([x, h, w], i) => <path key={i} d={`M${x - w} 8Q${x - w * 0.3} ${h * 0.7} ${x} ${8 + h}Q${x + w * 0.3} ${h * 0.7} ${x + w} 8Z`} fill="url(#ic)" />)}
    <path d={cap} fill="url(#sn)" /><path d={low} fill="url(#sn)" stroke="#fff" strokeWidth="3" /></svg>);
}
/* calm: the slim border, and any border while a page of the website is on air: it keeps to the rim, so that nothing hangs over the page's own words */
export function Edge({ theme, calm }) {
  const { festive = 'none', weather = 'none' } = theme || {};
  return (<div className={`ls-dress w-${weather}${calm ? ' calm' : ''}`}>
    {festive === 'christmas' && <Christmas />}{festive === 'easter' && <Easter />}
    {weather === 'snow' && <Lying deep={64} />}{weather === 'snowstorm' && <Lying deep={112} ice />}{festive === 'newyear' && <NewYear />}
    <Air theme={theme} />
  </div>);
}

/* ── what is in the air: snow, rain and lightning, leaves, fireworks. Thin over the middle, so that the maps stay readable ── */
function Air({ theme }) {
  const cv = useRef(null), { festive = 'none', weather = 'none', strength = 1 } = theme || {}, any = weather !== 'none' || festive === 'newyear';
  useEffect(() => {
    if (!any) return undefined;
    const c = cv.current, g = c.getContext('2d'), r = Math.random, N = Math.round, clear = (x, y) => { const d = Math.min(x, W - x, y, H - y); return d < 90 ? 1 : d < 330 ? 1 - ((d - 90) / 240) * 0.78 : 0.22; };
    const kinds = { snow: 190, snowstorm: 420, thunder: 330, wind: 90 }, n = N((kinds[weather] || 0) * strength), P = [];
    const born = (p, any0) => { const s = r(); Object.assign(p, { x: r() * W, y: any0 ? r() * H : -20, s, k: r() * 6.28, z: 0.4 + s * s }); if (weather === 'wind') { p.x = any0 ? r() * W : -60; p.y = r() * H; } if (weather === 'snowstorm' && !any0 && r() < 0.6) { p.x = -30; p.y = r() * H; } return p; };
    for (let i = 0; i < n; i += 1) P.push(born({}, true));
    const streaks = weather === 'wind' || weather === 'snowstorm' ? Array.from({ length: N(16 * strength) }, () => ({ x: r() * W * 1.4 - W * 0.4, y: r() * H, l: 200 + r() * 460, v: 1500 + r() * 1500, a: 0.1 + r() * 0.28, b: r() * 26 })) : [];
    let bolt = null, nextBolt = 1.2 + r() * 2, flash = 0; const sparks = []; let nextShell = 0.4, raf, last = performance.now(), t = 0;
    const dot = document.createElement('canvas'); dot.width = dot.height = 48; { const q = dot.getContext('2d'), h = q.createRadialGradient(24, 24, 0, 24, 24, 24); h.addColorStop(0, '#fff'); h.addColorStop(0.45, 'rgba(255,255,255,.9)'); h.addColorStop(1, 'rgba(255,255,255,0)'); q.fillStyle = h; q.fillRect(0, 0, 48, 48); }
    const makeBolt = () => { const left = r() < 0.5, x0 = left ? 30 + r() * 210 : W - 30 - r() * 210, main = [], arms = []; let x = x0, y = 0; while (y < H * (0.5 + r() * 0.5) && main.length < 60) { main.push([x, y]); y += 16 + r() * 26; x += (r() - 0.5) * 58; if (r() < 0.16) { const arm = [[x, y]]; let ax = x, ay = y; const s = r() < 0.5 ? -1 : 1; for (let i = 0; i < 4 + r() * 5; i += 1) { ax += s * (12 + r() * 26); ay += 12 + r() * 24; arm.push([ax, ay]); } arms.push(arm); } } return { main, arms, t: 0.42 }; };
    const line = (p, w, col) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); p.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke(); };
    const shell = () => { const side = r(), x = side < 0.4 ? 60 + r() * 330 : side < 0.8 ? W - 60 - r() * 330 : W * (0.25 + r() * 0.5), y = side < 0.8 ? 90 + r() * 340 : 40 + r() * 70, hue = [44, 44, 350, 200, 285, 140][Math.floor(r() * 6)], m = 70 + r() * 60, big = 150 + r() * 190; for (let i = 0; i < m; i += 1) { const a = (i / m) * 6.283 + r() * 0.1, v = big * (0.55 + r() * 0.5); sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, l: 1, d: 0.55 + r() * 0.3, h: hue + r() * 14, w: r() < 0.16 }); } };
    const go = (now) => {
      raf = requestAnimationFrame(go); const dt = Math.min(0.05, (now - last) / 1000); last = now; t += dt;
      g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, W, H);
      if (weather === 'snow' || weather === 'snowstorm') {
        const storm = weather === 'snowstorm', gust = storm ? 1 + 0.35 * Math.sin(t * 0.9) + 0.2 * Math.sin(t * 2.3) : 0;
        for (const p of P) { p.x += (storm ? 760 * gust * p.z : Math.sin(t * 0.8 + p.k) * 26 + 14) * dt; p.y += (storm ? 250 : 70) * (0.55 + p.z) * dt; if (p.y > H + 20 || p.x > W + 60) born(p); const q = (storm ? 3 : 4) + p.z * (storm ? 9 : 13); g.globalAlpha = clear(p.x, p.y) * (0.65 + 0.35 * p.s); if (storm) { g.save(); g.translate(p.x, p.y); g.rotate(0.32); g.drawImage(dot, -q * 2, -q / 2, q * 4, q); g.restore(); } else g.drawImage(dot, p.x - q / 2, p.y - q / 2, q, q); }
      } else if (weather === 'thunder') {
        g.lineCap = 'round'; g.strokeStyle = '#cfe3ff';
        for (const p of P) { const v = 1300 * (0.7 + p.z * 0.5); p.y += v * dt; p.x += v * 0.16 * dt; if (p.y > H + 30) born(p); const l = 22 + p.z * 34; g.globalAlpha = clear(p.x, p.y) * (0.24 + 0.4 * p.s); g.lineWidth = 1 + p.z * 1.4; g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x - l * 0.16, p.y - l); g.stroke(); }
        nextBolt -= dt; if (nextBolt < 0) { bolt = makeBolt(); flash = 0.55; nextBolt = (2.2 + r() * 6) / Math.max(0.4, strength); }
        flash = Math.max(0, flash - dt * 1.9);
        if (bolt) { bolt.t -= dt; const a = bolt.t > 0.3 ? 1 : Math.max(0, bolt.t / 0.3) * (0.6 + 0.4 * r()); if (bolt.t < 0) bolt = null; else { g.globalAlpha = a; g.lineJoin = 'round'; g.shadowColor = '#8fb8ff'; g.shadowBlur = 34; line(bolt.main, 6.5, '#e8f1ff'); bolt.arms.forEach((q) => line(q, 2.6, '#dbe8ff')); g.shadowBlur = 0; line(bolt.main, 2.6, '#fff'); } }
        if (flash > 0) { const f = g.createRadialGradient(W / 2, H / 2, 420, W / 2, H / 2, 1150); f.addColorStop(0, 'rgba(210,226,255,0)'); f.addColorStop(1, `rgba(214,228,255,${(flash * 0.85).toFixed(3)})`); g.globalAlpha = 1; g.fillStyle = f; g.fillRect(0, 0, W, H); }
      } else if (weather === 'wind') {
        const gust = 1 + 0.4 * Math.sin(t * 1.1) + 0.25 * Math.sin(t * 2.7);
        for (const p of P) { p.x += (620 + 620 * p.z) * gust * dt; p.y += Math.sin(t * 3 + p.k) * 90 * dt + 34 * dt; if (p.x > W + 60 || p.y > H + 60) born(p); const q = 9 + p.z * 13; g.globalAlpha = Math.min(1, clear(p.x, p.y) * 1.1); g.save(); g.translate(p.x, p.y); g.rotate(p.k + t * (3 + p.s * 7)); g.scale(1, 0.35 + 0.65 * Math.abs(Math.sin(t * 5 + p.k))); g.fillStyle = ['#b45309', '#d97706', '#92400e', '#ca8a04', '#7c2d12'][N(p.s * 4)]; g.beginPath(); g.moveTo(-q, 0); g.quadraticCurveTo(0, -q * 0.85, q, 0); g.quadraticCurveTo(0, q * 0.85, -q, 0); g.fill(); g.strokeStyle = 'rgba(60,25,5,.5)'; g.lineWidth = 1.4; g.beginPath(); g.moveTo(-q, 0); g.lineTo(q, 0); g.stroke(); g.restore(); }
      }
      if (streaks.length) { g.lineCap = 'round'; for (const s of streaks) { s.x += s.v * dt; if (s.x - s.l > W) { s.x = -r() * 700; s.y = r() * H; } const f = g.createLinearGradient(s.x - s.l, 0, s.x, 0); f.addColorStop(0, 'rgba(255,255,255,0)'); f.addColorStop(0.7, 'rgba(255,255,255,1)'); f.addColorStop(1, 'rgba(255,255,255,0)'); g.globalAlpha = s.a * clear(Math.max(0, Math.min(W, s.x - s.l / 2)), s.y) * 1.5; g.strokeStyle = f; g.lineWidth = 2.4; g.beginPath(); g.moveTo(s.x - s.l, s.y + s.b); g.quadraticCurveTo(s.x - s.l / 2, s.y - s.b, s.x, s.y + s.b * 0.4); g.stroke(); } }
      if (festive === 'newyear') {
        nextShell -= dt; if (nextShell < 0 && sparks.length < 700) { shell(); nextShell = 0.55 + r() * 1.5; }
        g.globalCompositeOperation = 'lighter';
        for (let i = sparks.length - 1; i >= 0; i -= 1) { const p = sparks[i]; p.l -= dt * p.d; if (p.l <= 0) { sparks.splice(i, 1); continue; } const x0 = p.x, y0 = p.y; p.vx *= 1 - 1.5 * dt; p.vy = p.vy * (1 - 1.5 * dt) + 70 * dt; p.x += p.vx * dt; p.y += p.vy * dt; g.globalAlpha = clear(p.x, p.y) * p.l * (p.w ? 0.5 + 0.5 * r() : 1); g.strokeStyle = `hsl(${p.h} 95% ${(55 + p.l * 30).toFixed(0)}%)`; g.lineWidth = 1.4 + p.l * 2.2; g.lineCap = 'round'; g.beginPath(); g.moveTo(x0 - p.vx * 0.045, y0 - p.vy * 0.045); g.lineTo(p.x, p.y); g.stroke(); }
      }
      g.globalAlpha = 1;
    };
    raf = requestAnimationFrame(go);
    return () => { cancelAnimationFrame(raf); g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, W, H); };
  }, [any, festive, weather, strength]);
  return any ? <canvas ref={cv} className="ls-air" width={W} height={H} /> : null;
}
