/* The next 24 hours on one chart as wide as the screen (30 Dec 2026, "everything at a glimpse"): nothing to swipe. Four views named in plain
   words; a finger or the pointer along it reads out any hour, and a tap opens everything about that hour (HourSheet.jsx). An hour by its
   name has the temperature at that time and what falls in the hour after it (ukvLocation.js onward), as everywhere on the page. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useUnits } from '@/components/useUnits';
import WxIcon from '@/components/location/WxIcon';
import { severityFill } from '@/components/location/LocationWarnings';
import { compass, fromThisHour, hhmm, hourOf, onward, PRECIP_KINDS, rateOf, wxWords } from '@/lib/ukvLocation';

const VIEWS = [['weather', 'Weather'], ['rain', 'Rain'], ['wind', 'Wind'], ['pressure', 'Pressure']];
const H = 36e5, PAD = 20;

export function useWidth(ref, first = 360) {
  const [w, setW] = useState(first);
  useEffect(() => {
    if (!ref.current) return undefined;
    const ro = new ResizeObserver(([e]) => { if (e.contentRect.width) setW(e.contentRect.width); });
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}
/* a smooth line through the points that never swings past them */
function curve(p) {
  if (p.length < 2) return '';
  let d = `M${p[0][0].toFixed(1)} ${p[0][1].toFixed(1)}`;
  const s = p.slice(1).map((q, i) => (q[1] - p[i][1]) / (q[0] - p[i][0] || 1)), m = p.map((_, i) => (i === 0 ? s[0] : i === p.length - 1 ? s[i - 1] : s[i - 1] * s[i] <= 0 ? 0 : (2 * s[i - 1] * s[i]) / (s[i - 1] + s[i])));
  for (let i = 1; i < p.length; i += 1) { const h = (p[i][0] - p[i - 1][0]) / 3; d += `C${(p[i - 1][0] + h).toFixed(1)} ${(p[i - 1][1] + m[i - 1] * h).toFixed(1)} ${(p[i][0] - h).toFixed(1)} ${(p[i][1] - m[i] * h).toFixed(1)} ${p[i][0].toFixed(1)} ${p[i][1].toFixed(1)}`; }
  return d;
}

export default function DayChart({ model, T, warnings = [], onHour, tall = false }) {
  const U = useUnits(), ref = useRef(null), W = useWidth(ref);
  const [view, setView] = useState('weather'), [at, setAt] = useState(null);
  const press = useRef(null);
  const hs = useMemo(() => {
    const all = fromThisHour(model.full), end = (all[0]?.t ?? 0) + 24 * H;
    return all.filter((h) => h.t <= end).map((h, i) => (i ? onward(h) : { ...onward(h), ...model.now, t: h.t, span: 0, pRain: onward(h).pRain, now: true }));
  }, [model]);
  if (hs.length < 3) return null;
  const t0 = hs[0].t, t1 = t0 + 24 * H, x = (t) => PAD + ((t - t0) / (t1 - t0)) * (W - 2 * PAD);
  const k = tall ? 1.32 : 1, top = 26, lineA = top + 18, lineB = 26 + 56 * k, barB = lineB + 33 * k, axis = barB + 15, foot = axis + 14, full = foot + 4;
  const every = W > 620 ? 2 : 3, marks = hs.filter((h) => Math.round((h.t - t0) / H) % every === 0 && h.t < t1 + 1), step = ((W - 2 * PAD) / 24);
  const big = view === 'rain', val = { weather: (h) => (h.t2 == null ? null : T(h.t2)), wind: (h) => U.windSpeed(h.wind ?? null), pressure: (h) => h.mslp ?? null, rain: () => null }[view];
  const vs = hs.map((h) => val(h)), gs = view === 'wind' ? hs.map((h) => U.windSpeed(h.gust ?? null)) : [], real = [...vs, ...gs].filter(Number.isFinite);
  const lo = view === 'wind' ? 0 : Math.min(...real), hi = Math.max(...real), floor = view === 'weather' ? lineB : barB - 6;
  const y = (v) => floor - ((v - lo) / Math.max(view === 'pressure' ? 6 : view === 'wind' ? 20 : 4, hi - lo)) * (floor - lineA);
  const pts = hs.map((h, i) => [x(h.t), y(vs[i])]).filter((p) => Number.isFinite(p[1])), gp = gs.length ? hs.map((h, i) => [x(h.t), y(gs[i])]).filter((p) => Number.isFinite(p[1])) : [];
  const bars = hs.filter((h) => h.t < t1).map((h) => ({ h, r: rateOf(h.now ? { ...h, precip: null } : h) })).filter((b) => b.r >= 0.05);
  const barH = (r) => Math.min(1, Math.sqrt(r / 8)) * (big ? barB - lineA : 31 * k) + 2;
  const suns = model.days.filter((d) => d.sun?.rise && d.sun?.set).map((d) => [Math.max(t0, d.sun.rise), Math.min(t1, d.sun.set)]).filter(([a, b]) => b > a);
  const deg = (c) => (c == null ? '—' : `${Math.round(T(c))}°`), h = at == null ? null : hs[at];
  const pick = (e) => {
    const b = ref.current.getBoundingClientRect(), t = t0 + ((e.clientX - b.left - PAD) / (b.width - 2 * PAD)) * (t1 - t0);
    let best = 0;
    hs.forEach((q, i) => { if (Math.abs(q.t - t) < Math.abs(hs[best].t - t)) best = i; });
    setAt(best);
    return best;
  };
  const rain = h && rateOf(h.now ? { ...h, precip: null } : h) >= 0.05 ? U.fmtRate(rateOf(h.now ? { ...h, precip: null } : h)) : null;
  const said = h && [view !== 'wind' && view !== 'pressure' && deg(h.t2), view === 'wind' ? `${U.fmtWind(h.wind)}, gusts ${U.fmtWind(h.gust)}, from the ${compass(h.wdir)}` : view === 'pressure' ? `${Math.round(h.mslp)} hPa` : wxWords(h), view !== 'wind' && view !== 'pressure' && rain, view !== 'wind' && view !== 'pressure' && h.pRain != null && `${h.pRain}%`].filter(Boolean);
  return (
    <section id="lw-card-hourly" className="lx-sec lx-chart" aria-label="The next 24 hours">
      <div className="lx-sechead">
        {h ? <p className="lx-read" aria-live="polite"><b>{h.now ? 'Now' : hhmm(h.t)}</b>{said.join(' · ')}</p> : (
          <>
            <h2>24 hours</h2>
            <div className="lx-words" role="group" aria-label="What the chart shows">
              {VIEWS.map(([key, name]) => <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}>{name}</button>)}
            </div>
          </>
        )}
      </div>
      <div ref={ref} className="lx-plot" style={{ height: full }} role="img" aria-label={hs.filter((_, i) => i % 3 === 0).map((q) => `${q.now ? 'Now' : hhmm(q.t)}: ${deg(q.t2)}, ${wxWords(q)}`).join('. ')}
        onPointerDown={(e) => { press.current = { x: e.clientX, y: e.clientY, t: Date.now() }; pick(e); }}
        onPointerMove={(e) => { if (e.pointerType === 'mouse' || press.current) pick(e); }}
        onPointerUp={(e) => { const p = press.current; press.current = null; if (p && Date.now() - p.t < 350 && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 8) onHour?.(hs[pick(e)].t); if (e.pointerType !== 'mouse') setAt(null); }}
        onPointerCancel={() => { press.current = null; setAt(null); }} onPointerLeave={() => { press.current = null; setAt(null); }}>
        <svg width={W} height={full} aria-hidden="true">
          <defs>
            <linearGradient id="lx-temp" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffd08a" stopOpacity="0.3" /><stop offset="1" stopColor="#ffd08a" stopOpacity="0" /></linearGradient>
            {Object.entries(PRECIP_KINDS).map(([key, c]) => <linearGradient key={key} id={`lx-${key}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={c.top} /><stop offset="1" stopColor={c.bottom} /></linearGradient>)}
          </defs>
          {suns.map(([a, b]) => <rect key={a} x={x(a)} y={0} width={x(b) - x(a)} height={barB} rx="6" fill="#fff" opacity="0.045" />)}
          {marks.map((q) => <line key={q.t} x1={x(q.t)} x2={x(q.t)} y1={top} y2={barB} stroke="#fff" strokeOpacity="0.055" />)}
          <line x1={PAD} x2={W - PAD} y1={barB + 0.5} y2={barB + 0.5} stroke="#fff" strokeOpacity="0.2" />
          {(view === 'weather' || big) && bars.map(({ h: q, r }) => <rect key={q.t} x={x(q.t) + 1} y={barB - barH(r)} width={Math.max(2, step * (q.now ? 1 : q.span || 1) - 2)} height={barH(r)} rx="2" fill={`url(#lx-${q.kind || 'rain'})`} />)}
          {big && !bars.length && <text x={W / 2} y={(lineA + barB) / 2} textAnchor="middle" className="lx-none">No rain in the next 24 hours</text>}
          {warnings.filter((w) => (w.startMs ?? 0) < t1 && (w.endMs ?? Infinity) > t0).reverse().map((w) => {
            const a = x(Math.max(t0, w.startMs ?? 0)), b = x(Math.min(t1, w.endMs ?? Infinity));
            return <rect key={w.id} x={a} y={barB + 2} width={Math.max(3, b - a)} height="3" rx="1.5" fill={severityFill(w.severity)} />;
          })}
          {view === 'weather' && pts.length > 1 && <path d={`${curve(pts)}L${pts.at(-1)[0]} ${lineB + 16}L${pts[0][0]} ${lineB + 16}Z`} fill="url(#lx-temp)" />}
          {gp.length > 1 && <path d={curve(gp)} fill="none" stroke="#ff9d7a" strokeWidth="2.2" strokeLinecap="round" />}
          {pts.length > 1 && <path d={curve(pts)} fill="none" stroke={view === 'weather' ? '#ffd08a' : view === 'wind' ? '#8fd0ff' : '#d8c7ff'} strokeWidth="2.4" strokeLinecap="round" />}
          {marks.map((q) => {
            const i = hs.indexOf(q), v = vs[i], g = gs[i], px = x(q.t);
            return (
              <g key={q.t}>
                {view === 'weather' && v != null && <text x={px} y={y(v) - 7} textAnchor="middle" className="lx-val">{Math.round(v)}°</text>}
                {view === 'wind' && g != null && <text x={px} y={y(g) - 7} textAnchor="middle" className="lx-val">{Math.round(g)}</text>}
                {view === 'wind' && q.wdir != null && <g transform={`translate(${px} 11) rotate(${(q.wdir + 180) % 360})`}><path d="M0 -7L4.6 5.4L0 2.6L-4.6 5.4Z" fill="#fff" opacity="0.85" /></g>}
                {view === 'pressure' && v != null && <text x={px} y={y(v) - 8} textAnchor="middle" className="lx-val is-small">{Math.round(v)}</text>}
                <text x={px} y={axis} textAnchor="middle" className={`lx-hour${q.now ? ' is-now' : ''}`}>{q.now ? 'Now' : String(hourOf(q.t)).padStart(2, '0')}</text>
                {(view === 'weather' || big) && q.t < t1 && (q.pRain ?? 0) >= 10 && <text x={px} y={foot} textAnchor="middle" className="lx-pc">{q.pRain}%</text>}
              </g>
            );
          })}
          {h && <line x1={x(h.t)} x2={x(h.t)} y1={0} y2={barB} stroke="#fff" strokeOpacity="0.8" strokeWidth="1.5" />}
          {h && Number.isFinite(vs[at]) && <circle cx={x(h.t)} cy={y(vs[at])} r="4.5" fill="#fff" />}
        </svg>
        {(view === 'weather' || big) && marks.map((q) => <span key={q.t} className="lx-ico" style={{ left: x(q.t) }}><WxIcon cond={q.cond} day={q.isDay} windy={q.windy} size={26} /></span>)}
        {view === 'wind' && <p className="lx-key"><i style={{ background: '#ff9d7a' }} />Gusts<i style={{ background: '#8fd0ff' }} />Wind, {U.windUnit}</p>}
        {view === 'pressure' && <p className="lx-key"><i style={{ background: '#d8c7ff' }} />Pressure, hPa</p>}
      </div>
    </section>
  );
}
