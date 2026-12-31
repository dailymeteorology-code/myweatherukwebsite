/* The stream's themes (30 Dec 2026, the user: "themes for the stream which impact what you see around the whole thing, which is new years, Christmas and Easter
   with the additional theme (so I can have 2), being snow, snow storm, thunderstorm, severe winds"). A festive one dresses the border, a weather one blows
   through it; the middle, where the maps are, is left clear. Since 31 Dec 2026 (the user: "remove the effects … just have the standard overlay") nothing moves or falls: the
   border alone, and no year in it. */
import React, { useMemo } from 'react';
import { H, W } from './model';

const rnd = (seed) => { let s = seed * 7919 + 13; return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; };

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
  return (
    <svg className="ls-edge newyear" viewBox={`0 0 ${W} ${H}`}>
      <defs><linearGradient id="gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fff3c4" /><stop offset="0.35" stopColor="#e7b73c" /><stop offset="0.6" stopColor="#fff0b0" /><stop offset="1" stopColor="#b57e12" /></linearGradient></defs>
      {hung.map(([x, y, r, k], i) => <g key={i} className="ls-hang" style={{ transformOrigin: `${x}px -20px`, animationDelay: `${-i * 0.7}s` }}><path d={`M${x} -20V${y - r}`} stroke="#e7c873" strokeOpacity="0.75" strokeWidth="1.8" /><path d={star(x, y, r, k === 2 ? 4 : 5, k === 2 ? 0.28 : 0.42)} fill="url(#gold)" className={`ls-twinkle b${i % 5}`} /></g>)}
      {[[0, 1], [W, -1]].map(([x, s]) => <g key={x} fill="none" stroke="url(#gold)" strokeLinecap="round"><path d={`M${x} ${H - 210}C${x + s * 90} ${H - 180} ${x + s * 20} ${H - 90} ${x + s * 120} ${H - 70}S${x + s * 210} ${H - 6} ${x + s * 380} ${H - 24}S${x + s * 520} ${H + 10} ${x + s * 640} ${H - 8}`} strokeWidth="13" /><path d={`M${x} ${H - 130}C${x + s * 60} ${H - 150} ${x + s * 70} ${H - 30} ${x + s * 190} ${H - 44}S${x + s * 340} ${H + 4} ${x + s * 470} ${H - 12}`} strokeWidth="6" opacity="0.8" /></g>)}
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
  </div>);
}
