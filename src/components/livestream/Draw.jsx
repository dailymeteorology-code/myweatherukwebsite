/* Drawing on the stream (30 Dec 2026): on a map it is fixed to the ground and moves with it, elsewhere to the picture. A shape keeps its points as
   [lat, lon] or as hundredths of the frame; `to` turns one into the pixels it is drawn at. */
import React from 'react';
import WxIcon from '@/components/location/WxIcon';

export const TOOLS = [
  ['pen', 'Pen'], ['arrow', 'Arrow'], ['line', 'Line'], ['circle', 'Circle'], ['box', 'Box'], ['area', 'Area'], ['words', 'Words'], ['mark', 'Symbol'],
  ['cold', 'Cold front'], ['warm', 'Warm front'], ['occluded', 'Occluded front'], ['pointer', 'Pointer'], ['rubber', 'Rubber'],
];
export const MARKS = [['H', 'High'], ['L', 'Low'], ['snow', 'Snow'], ['heavySnow', 'Heavy snow'], ['sleet', 'Sleet'], ['rain', 'Rain'], ['heavyRain', 'Heavy rain'], ['thunder', 'Thunder'], ['windy', 'Wind'], ['fog', 'Fog'], ['hail', 'Hail'], ['clear', 'Sun'], ['pin', 'Pin']];
export const INKS = ['#ffffff', '#0b2341', '#e11d48', '#f59e0b', '#facc15', '#22c55e', '#0ea5e9', '#c026d3'];

const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** A soft line through the points. */
export function smooth(p) {
  if (p.length < 3) return `M${p.map((q) => q.map((x) => x.toFixed(1)).join(' ')).join('L')}`;
  let s = `M${p[0][0].toFixed(1)} ${p[0][1].toFixed(1)}`;
  for (let i = 1; i < p.length - 1; i += 1) { const m = [(p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2]; s += `Q${p[i][0].toFixed(1)} ${p[i][1].toFixed(1)} ${m[0].toFixed(1)} ${m[1].toFixed(1)}`; }
  return `${s}L${p.at(-1)[0].toFixed(1)} ${p.at(-1)[1].toFixed(1)}`;
}
/* evenly spaced points on the softened line, each with the way it goes there */
export function along(p, step) {
  const q = [];
  for (let i = 0; i < p.length - 1; i += 1) { const a = i ? [(p[i - 1][0] + p[i][0]) / 2, (p[i - 1][1] + p[i][1]) / 2] : p[0], b = i < p.length - 1 && i ? [(p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2] : p.length > 2 ? [(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2] : p[1]; for (let k = 0; k < 8; k += 1) { const t = k / 8, u = 1 - t, c = i ? p[i] : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; q.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]); } }
  q.push(p.at(-1));
  const out = []; let left = step / 2;
  for (let i = 1; i < q.length; i += 1) { let a = q[i - 1]; const b = q[i]; let n = d2(a, b); while (n >= left && n > 0) { const f = left / n; a = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]; out.push({ p: a, r: Math.atan2(b[1] - a[1], b[0] - a[0]) }); n = d2(a, b); left = step; } left -= n; }
  return out;
}
const dark = (c) => ['#0b2341', '#c026d3', '#e11d48'].includes(c);

function Front({ k, p, w }) {
  const s = 11 + w * 2.2, step = s * 3.4, main = k === 'cold' ? '#1d4ed8' : k === 'warm' ? '#dc2626' : '#9333ea';
  const teeth = along(p, step);
  return (<>
    <path d={smooth(p)} fill="none" stroke="#fff" strokeOpacity="0.9" strokeWidth={w + 7} strokeLinecap="round" />
    {teeth.map(({ p: [x, y], r }, i) => {
      const round = k === 'warm' || (k === 'occluded' && i % 2);
      const shape = round ? `M${-s} 0A${s} ${s} 0 0 1 ${s} 0Z` : `M${-s} 0L0 ${-s * 1.5}L${s} 0Z`;
      return <path key={i} d={shape} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${((r * 180) / Math.PI).toFixed(1)})`} fill={main} stroke="#fff" strokeWidth="2.5" strokeLinejoin="round" />;
    })}
    <path d={smooth(p)} fill="none" stroke={main} strokeWidth={w + 1.5} strokeLinecap="round" />
  </>);
}
export function Shape({ o, to, size = 1 }) {
  const p = (o.pts || []).filter(Boolean).map(to), w = (o.w || 6) * size, c = o.c || '#ffffff', edge = dark(c) ? '#ffffff' : '#0b2341';
  if (!p.length || p.some((q) => !Number.isFinite(q[0]) || !Number.isFinite(q[1]))) return null;
  const line = (d, more) => (<><path d={d} fill="none" stroke={edge} strokeOpacity="0.55" strokeWidth={w + 5} strokeLinecap="round" strokeLinejoin="round" /><path d={d} fill="none" stroke={c} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" {...more} /></>);
  if (o.k === 'mark') {
    const [x, y] = p[0], s = 30 + w * 5;
    if (o.m === 'H' || o.m === 'L') return <text x={x} y={y} className="ls-letter" fontSize={s * 1.5} fill={o.m === 'H' ? '#1d4ed8' : '#dc2626'} stroke="#fff" strokeWidth={s / 9} paintOrder="stroke" textAnchor="middle" dominantBaseline="central">{o.m}</text>;
    if (o.m === 'pin') return <path transform={`translate(${x} ${y}) scale(${s / 34})`} d="M0 0C-9-13-14-19-14-27a14 14 0 0 1 28 0C14-19 9-13 0 0ZM0-32a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11Z" fillRule="evenodd" fill={c} stroke={edge} strokeWidth="1.6" />;
    return (<g><circle cx={x} cy={y} r={s * 0.78} fill="#0f2f57" stroke="#fff" strokeWidth="3" /><foreignObject x={x - s * 0.56} y={y - s * 0.56} width={s * 1.12} height={s * 1.12}><WxIcon cond={o.m} size={s * 1.12} /></foreignObject></g>);
  }
  if (o.k === 'words') return <text x={p[0][0]} y={p[0][1]} className="ls-drawn-words" fontSize={22 + w * 4} fill={c} stroke={edge} strokeOpacity="0.85" strokeWidth={(22 + w * 4) / 6} paintOrder="stroke" textAnchor="middle" dominantBaseline="central">{o.t}</text>;
  if (p.length < 2) return <circle cx={p[0][0]} cy={p[0][1]} r={w} fill={c} stroke={edge} strokeOpacity="0.55" strokeWidth="2.5" />;
  if (['cold', 'warm', 'occluded'].includes(o.k)) return <Front k={o.k} p={p} w={w} />;
  if (o.k === 'circle') { const r = d2(p[0], p[1]); return (<><circle cx={p[0][0]} cy={p[0][1]} r={r} fill={c} fillOpacity="0.14" stroke={edge} strokeOpacity="0.5" strokeWidth={w + 5} /><circle cx={p[0][0]} cy={p[0][1]} r={r} fill="none" stroke={c} strokeWidth={w} /></>); }
  if (o.k === 'box') { const [a, b] = p, d = `M${a[0]} ${a[1]}H${b[0]}V${b[1]}H${a[0]}Z`; return (<><path d={d} fill={c} fillOpacity="0.14" />{line(d)}</>); }
  if (o.k === 'area') { const d = `M${p.map((q) => q.join(' ')).join('L')}${o.done ? 'Z' : ''}`; return (<><path d={d} fill={c} fillOpacity="0.2" />{line(d)}{!o.done && p.map((q, i) => <circle key={i} cx={q[0]} cy={q[1]} r={i ? 6 : 11} fill={c} stroke={edge} strokeWidth="2" />)}</>); }
  if (o.k === 'arrow') {
    const e = p.at(-1), len = p.reduce((s, q, i) => s + (i ? d2(p[i - 1], q) : 0), 0), s = Math.min(16 + w * 3.4, Math.max(14, len * 0.6));
    let i = p.length - 2; while (i > 0 && d2(p[i], e) < s) i -= 1;
    const r = Math.atan2(e[1] - p[i][1], e[0] - p[i][0]), neck = [e[0] - Math.cos(r) * s * 0.8, e[1] - Math.sin(r) * s * 0.8], body = [...p.slice(0, i + 1), neck];
    const head = [[0, 0], [-s, -s * 0.58], [-s * 0.78, 0], [-s, s * 0.58]].map(([x, y]) => `${(e[0] + x * Math.cos(r) - y * Math.sin(r)).toFixed(1)} ${(e[1] + x * Math.sin(r) + y * Math.cos(r)).toFixed(1)}`).join('L');
    return (<>{line(smooth(body))}<path d={`M${head}Z`} fill={c} stroke={edge} strokeOpacity="0.55" strokeWidth="2.5" strokeLinejoin="round" /></>);
  }
  return line(o.k === 'line' ? `M${p[0].join(' ')}L${p.at(-1).join(' ')}` : smooth(p));
}
export const Shapes = ({ all, to, size }) => Object.entries(all || {}).filter(([, o]) => o).sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, o]) => <Shape key={id} o={o} to={to} size={size} />);

/** The shape nearest to a point, for the rubber: its id, or null when none is within `reach` pixels. */
export function under(all, to, at, reach = 34) {
  let best = null, near = reach;
  for (const [id, o] of Object.entries(all || {})) {
    if (!o?.pts?.length) continue;
    const p = o.pts.filter(Boolean).map(to); let ring = p;
    if (o.k === 'circle' && p[1]) { const r = d2(p[0], p[1]); ring = Array.from({ length: 25 }, (_, i) => [p[0][0] + r * Math.cos((i / 24) * 6.2832), p[0][1] + r * Math.sin((i / 24) * 6.2832)]); }
    if (o.k === 'box' && p[1]) ring = [p[0], [p[1][0], p[0][1]], p[1], [p[0][0], p[1][1]], p[0]];
    if (o.k === 'area' && o.done) ring = [...p, p[0]];
    const extra = o.k === 'mark' || o.k === 'words' ? 30 : 0;
    ring.forEach((a, i) => { const b = ring[i + 1] || a, L = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2, t = L ? Math.max(0, Math.min(1, ((at[0] - a[0]) * (b[0] - a[0]) + (at[1] - a[1]) * (b[1] - a[1])) / L)) : 0, d = d2(at, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]) - extra; if (d < near) { near = d; best = id; } });
  }
  return best;
}
