/* The detailed charts on the Location page: one UK calendar day at a time, ten measures, every
   one straight from the UKV hours (src/lib/ukvLocation.js). Smooth monotone curves (no
   overshoot past the data), a "now" line on today, and a read-out that follows the pointer or a
   finger to the minute: the values are read off the same curves the chart draws, a dot marks
   each line at that moment, and the arrow keys step through the day a quarter of an hour at a
   time. Beyond T+54 UKV is three-hourly for most fields, so those curves simply have fewer
   points; temperature stays hourly. */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useUnits } from '@/components/useUnits';
import {
  ChartSpline, Check, CloudRain, Wind, Thermometer, CloudFog, Cloud, Droplets, Gauge, Sun, CloudLightning, Snowflake,
} from 'lucide-react';
import { fallen, inHour } from '@/lib/location/fall';
import { amountOf, atClock, isWet, beginsAt, compass, condLabel, dayLead, drySky, hhmm, hourOf, longDay, uvWord, visWord, PRECIP_KINDS, KIND_KEYS, SNOW_CHANCE, snowChance, onward, fogLikely, wxWords } from '@/lib/ukvLocation';
import WxIcon from '@/components/location/WxIcon';

/* ── temperature colours (shared with the day rows) ── */
const T_STOPS = [[-10, [155, 183, 255]], [-2, [111, 182, 255]], [3, [79, 200, 240]], [8, [77, 212, 180]], [12, [139, 219, 91]], [16, [242, 212, 60]], [20, [255, 170, 51]], [25, [255, 122, 47]], [30, [255, 77, 58]]];
export function tempColour(t) {
  if (t == null) return '#ffffff';
  if (t <= T_STOPS[0][0]) return `rgb(${T_STOPS[0][1]})`;
  for (let i = 1; i < T_STOPS.length; i++) {
    if (t <= T_STOPS[i][0]) {
      const [a, ca] = T_STOPS[i - 1], [b, cb] = T_STOPS[i], f = (t - a) / (b - a);
      return `rgb(${ca.map((c, k) => Math.round(c + f * (cb[k] - c))).join(',')})`;
    }
  }
  return `rgb(${T_STOPS[T_STOPS.length - 1][1]})`;
}

const nextDay = (day) => new Date(Date.parse(`${day}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);

/* ── the curves: monotone cubics (Fritsch-Carlson), smooth and never overshooting the data ──
   The tangents are shared by the drawing and by curveAt, so a value read off at any moment is
   exactly where the drawn line is. */
function tangents(pts) {
  const n = pts.length, m = [], t = new Array(n);
  for (let i = 0; i < n - 1; i++) m.push((pts[i + 1][1] - pts[i][1]) / (pts[i + 1][0] - pts[i][0] || 1));
  t[0] = m[0]; t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
    const a = t[i] / m[i], b = t[i + 1] / m[i], s = a * a + b * b;
    if (s > 9) { const k = 3 / Math.sqrt(s); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i]; }
  }
  return t;
}
function smooth(pts) {
  const n = pts.length;
  if (n < 2) return n ? `M${pts[0][0]},${pts[0][1]}` : '';
  const t = tangents(pts);
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const dx = (pts[i + 1][0] - pts[i][0]) / 3;
    d += `C${(pts[i][0] + dx).toFixed(1)},${(pts[i][1] + t[i] * dx).toFixed(1)},${(pts[i + 1][0] - dx).toFixed(1)},${(pts[i + 1][1] - t[i + 1] * dx).toFixed(1)},${pts[i + 1][0].toFixed(1)},${pts[i + 1][1].toFixed(1)}`;
  }
  return d;
}
/** the curve through pts (sorted by x, no gaps) at x; null outside it */
function curveAt(pts, x) {
  const n = pts.length;
  if (!n || x < pts[0][0] || x > pts[n - 1][0]) return null;
  if (n === 1) return pts[0][1];
  let i = 0;
  while (i < n - 2 && x > pts[i + 1][0]) i++;
  const t = tangents(pts);
  const h = pts[i + 1][0] - pts[i][0] || 1, s = (x - pts[i][0]) / h;
  const h00 = 2 * s ** 3 - 3 * s ** 2 + 1, h10 = s ** 3 - 2 * s ** 2 + s, h01 = -2 * s ** 3 + 3 * s ** 2, h11 = s ** 3 - s ** 2;
  return h00 * pts[i][1] + h10 * h * t[i] + h01 * pts[i + 1][1] + h11 * h * t[i + 1];
}
/* split a series at its gaps */
const runs = (pts) => pts.reduce((acc, p) => { if (p[1] == null) acc.push([]); else acc[acc.length - 1].push(p); return acc; }, [[]]).filter((r) => r.length);
/** a series' value at time t, off the drawn curve (the run of data t falls in) */
const seriesAt = (pts, t) => { for (const r of runs(pts)) { const v = curveAt(r, t); if (v != null) return v; } return null; };

function domain(vals, { min = null, max = null, span = 1, pad = 0.08 } = {}) {
  const v = vals.filter((x) => x != null && Number.isFinite(x));
  let lo = v.length ? Math.min(...v) : 0, hi = v.length ? Math.max(...v) : 1;
  if (min != null) lo = Math.min(lo, min);
  if (max != null) hi = Math.max(hi, max);
  if (hi - lo < span) { const c = (hi + lo) / 2; lo = c - span / 2; hi = c + span / 2; }
  /* a short range widened about its middle must not cross a floor or ceiling (9 Dec 2026: the freezing level's
     axis went to -200 m and the rain's below 0 when the day's values all sat near the floor) */
  if (min != null && lo < min) { hi += min - lo; lo = min; }
  if (max != null && hi > max) { lo = Math.max(min ?? -Infinity, lo - (hi - max)); hi = max; }
  const p = (hi - lo) * pad;
  lo = min != null && lo >= min ? Math.max(min, lo - p) : lo - p;
  hi += p;
  const every = (step) => { const out = []; for (let x = Math.ceil(lo / step) * step; x <= hi + 1e-9; x += step) out.push(Math.round(x * 1000) / 1000); return out; };
  /* three numbers at least: a day from 2 to 8 degrees had "5" alone beside it (28 Dec 2026) */
  const ticks = every(niceStep((hi - lo) / 3));
  return { lo, hi, ticks: ticks.length > 2 ? ticks : every(niceStep((hi - lo) / 5)) };
}
function niceStep(raw) {
  const p = 10 ** Math.floor(Math.log10(raw || 1)), f = raw / p;
  return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
}

/* The layers of the day view (DayView.jsx, 3 Dec 2026: "pressing onto the day cards ... being able to select
   different data layers, with the normal being the weather symbols up top with the temperature in a smooth
   graph below it"). Overview first; fog is a layer of its own (the user: "have it as a layer in day to day"). */
const METRICS = [
  ['overview', 'Overview', ChartSpline], ['rain', 'Rain', CloudRain], ['wind', 'Wind', Wind], ['temp', 'Feels like', Thermometer], ['fog', 'Fog', CloudFog],
  ['cloud', 'Cloud', Cloud], ['humidity', 'Humidity', Droplets], ['pressure', 'Pressure', Gauge], ['sun', 'Sun & UV', Sun],
  ['thunder', 'Thunder', CloudLightning], ['snow', 'Snow & ice', Snowflake],
];

/* What the chart shows (9 Dec 2026, the user: "make the variable selection on the day overview an icon of the
   variable they chose, and when pressing on it the apple like selection thing pops up"): one round button with
   the symbol of what is on show; pressing it brings up a sheet of every choice, each a tile with its symbol, the
   one on show lit. On a phone the sheet rises from the bottom; on a computer it sits in the middle. A press on
   the dimmed page, Done, or Escape puts it away (Escape stops there, so it does not also close the day view).
   The sheet is drawn on the page itself (a portal): inside the day view's sliding sheet a fixed layer would be
   held to that sheet. Its clicks are stopped at the sheet, or they would reach the day view's dimmed page and
   close the day as well. */
function LayerMenu({ value, onChange }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [open]);
  const cur = METRICS.find(([k]) => k === value) || METRICS[0];
  const Now = cur[2];
  return (
    <>
      <button type="button" className="lw-pick-ico" aria-haspopup="dialog" aria-expanded={open} aria-label={`Showing ${cur[1]}. Choose what to show`} title={cur[1]} onClick={() => setOpen(true)}>
        <Now size={18} aria-hidden="true" />
      </button>
      {open && createPortal(
        <div className="lw-psheet-wrap" onClick={(e) => { e.stopPropagation(); setOpen(false); }}
          onTouchStart={(e) => e.stopPropagation()} onTouchEnd={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
          <div className="lw-psheet" role="dialog" aria-modal="true" aria-label="What to show" onClick={(e) => e.stopPropagation()}>
            <div className="lw-psheet-grab" aria-hidden="true"><i /></div>
            <div className="lw-psheet-head"><b>Show on the graph</b><button type="button" onClick={() => setOpen(false)}>Done</button></div>
            <div className="lw-psheet-grid" role="listbox" aria-label="What to show">
              {METRICS.map(([k, l, Icon]) => (
                <button key={k} type="button" role="option" aria-selected={k === value} className="lw-psheet-item" onClick={() => { onChange(k); setOpen(false); }}>
                  <span className="lw-psheet-ico"><Icon size={20} aria-hidden="true" /></span><span>{l}</span>
                  {k === value && <Check size={13} strokeWidth={3} className="lw-psheet-tick" aria-hidden="true" />}
                </button>
              ))}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
const ICON = 30;                                         // a weather symbol in the overview's band
const SPANS = { 2: 'two', 3: 'three', 6: 'six' };        // the hours of a step, in words
/* a step wet by its chance, or its half-day's, with no rain on the map (ukvLocation.js wetByChance, showLikeliest) */
const POSSIBLE = { rain: 'Rain possible', mix: 'Rain or snow possible', sleet: 'Sleet possible', snow: 'Snow possible' };
/* the layers whose line is dashed where it was observed (in the others a dashed line is another measure) */
/* what each graph is drawn from: a day that has gone has only what was measured, and says so where that is nothing */
const NEEDS = { rain: ['precip'], wind: ['wind'], cloud: ['tcc', 'lcc'], fog: ['vis', 'fog'], humidity: ['rh'], pressure: ['mslp'], sun: ['sw', 'uvi'], thunder: ['cape', 'pThunder'], snow: ['freeze', 'ground', 'snowCond'] };
const DASHED = ['overview', 'temp', 'wind', 'humidity', 'pressure'];

/* The hours, each with the rain, its chance and the weather of the step that begins there, as an hour is named all over the
   site (`onward`, src/lib/ukvLocation.js). The last hour observed has none of its own to go on to: it takes the forecast's
   first. Where an hour is missing, what fell until the next one's step is not known (only the sky is), and that step is put in
   where it begins. */
const sky = (h) => (isWet(h.cond) ? drySky(h) : h.cond);
const stepsOf = (hours) => hours.flatMap((h, i) => {
  const n = hours[i + 1];
  if (n && beginsAt(n) > h.t) return [{ ...h, precip: null, amount: null, pRain: null, cond: sky(h) }, { ...n, t: beginsAt(n) }];
  if (!h.obs || h.onward || !n?.cond || n.obs || !h.cond) return [onward(h)];
  return [{ ...h, span: n.span, precip: n.precip, amount: n.amount, pRain: n.pRain, kind: n.kind, likely: n.likely, cond: isWet(n.cond) ? n.cond : sky(h) }];
});

const STEP = 15 * 60e3;                                  // the arrow keys move a quarter of an hour
const ARROW_GAP = 26;                                    // px between wind arrows

/* `band`: a strip above the plot for the wind's arrows, so no line can run through them.
   `range`: the times there is data for (the read-out stays inside it). */
/* `head`: what sits above the graph while nobody is reading it (now, or the day). While a finger or the mouse is
   on the graph, the read-out of that moment takes its place and slides along with it (9 Dec 2026, the user: "when
   you press and drag, the weather and variable for the hour shows above the graph sliding with the mouse or
   finger"). */
function Plot({ width, x0, x1, nowMs, left, right, items, range, tip, head = null, band = 0, icons = null, height = 200 }) {
  const H = height + band, PL = 34, PR = right && !right.hidden ? 38 : 10, PT = 12 + band, PB = 24;
  const iw = Math.max(10, width - PL - PR), ih = H - PT - PB;
  const X = (t) => PL + ((t - x0) / (x1 - x0)) * iw;
  const Y = (v, ax = left) => PT + (1 - (v - ax.lo) / (ax.hi - ax.lo)) * ih;
  const [hover, setHover] = useState(null);
  const box = useRef(null);
  const clip = useMemo(() => `lwclip${Math.random().toString(36).slice(2)}`, []);
  /* read to the day's last minute: at midnight begins the next day's first hour, whose symbol and bar are not here */
  const lo = Math.max(x0, range[0]), hi = Math.max(lo, Math.min(x1, range[1]) - 60e3);
  const clampT = (t) => Math.min(hi, Math.max(lo, t));
  /* any moment, not only the whole hours: to the minute, read off the curves */
  const onMove = (e) => {
    const r = box.current.getBoundingClientRect();
    const t = x0 + ((e.clientX - r.left - PL) / iw) * (x1 - x0);
    setHover(Math.round(clampT(t) / 60e3) * 60e3);
  };
  const onKey = (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const base = hover ?? clampT(nowMs > lo && nowMs < hi ? nowMs : lo);
    const next = Math.round(base / STEP) * STEP + (e.key === 'ArrowRight' ? STEP : -STEP);
    setHover(clampT(next));
  };
  const hx = hover != null ? X(hover) : null;
  const read = useRef(null);
  /* the read-out centred on the moment, kept inside the graph's width */
  useLayoutEffect(() => {
    const el = read.current;
    if (!el || hx == null) return;
    el.style.left = `${Math.max(0, Math.min(width - el.offsetWidth, hx - el.offsetWidth / 2))}px`;
  });
  /* every third hour of the clock, read from the time itself: the day the clocks go back has 25
     hours (and the day they go forward 23), so counting from midnight would mislabel them */
  const xTicks = [];
  for (let t = x0; t <= x1; t += 36e5) if (hourOf(t) % 3 === 0) xTicks.push(t);
  return (
    <>
    <div className="lw-read">
      {hover != null ? <div ref={read} className="lw-read-tip">{tip(hover)}</div> : head}
    </div>
    <div className={`lw-chart${hover != null ? ' is-reading' : ''}`} ref={box} tabIndex={0} role="group" aria-label="Chart. Move along it, or use the left and right arrow keys, to read the values."
      onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)} onKeyDown={onKey} onBlur={() => setHover(null)}>
      <svg width={width} height={H} aria-hidden="true">
        <defs><clipPath id={clip}><rect x={PL} y={0} width={iw} height={H} /></clipPath></defs>
        {band > 0 && <line x1={PL} x2={PL + iw} y1={PT - 4} y2={PT - 4} stroke="rgba(255,255,255,0.08)" />}
        {left.ticks.map((v) => (
          <g key={`l${v}`}>
            {!left.noGrid && <line x1={PL} x2={PL + iw} y1={Y(v)} y2={Y(v)} stroke="rgba(255,255,255,0.1)" />}
            <text x={PL - 6} y={Y(v) + 4} textAnchor="end">{left.fmt(v)}</text>
          </g>
        ))}
        {right && !right.hidden && right.ticks.map((v) => <text key={`r${v}`} x={PL + iw + 6} y={Y(v, right) + 4}>{right.fmt(v)}</text>)}
        {xTicks.map((t, i) => (
          <text key={t} x={X(t)} y={H - 6} textAnchor={i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}>{String(hourOf(t)).padStart(2, '0')}</text>
        ))}
        <g clipPath={`url(#${clip})`}>
          {items.map((it, k) => {
            const ax = it.axis === 'right' ? right : left;
            if (it.type === 'strips') {
              const rowH = ih / it.rows.length;
              return (
                <g key={k}>
                  {it.rows.map((row, ri) => row.cells.map(([a, b, alpha]) => (
                    <rect key={`${ri}-${a}`} x={X(a)} y={PT + ri * rowH + 2} width={Math.max(1, X(b) - X(a) + 0.5)} height={rowH - 4} rx="3" fill={row.colour} opacity={alpha} />
                  )))}
                </g>
              );
            }
            if (it.type === 'bars') {
              return <g key={k}>{it.bars.map(([a, b, v, c]) => (v > 0 ? <rect key={a} x={X(a) + 0.8} y={Y(v, ax)} width={Math.max(1.5, X(b) - X(a) - 1.6)} height={Math.max(0, Y(ax.lo, ax) - Y(v, ax))} rx="2" fill={c} opacity={hover != null && !(hover >= a && hover < b) ? 0.55 : 1} /> : null))}</g>;
            }
            if (it.type === 'cells') {
              /* in the band above the plot: each hour's cell in its colour (the snow chance) */
              return <g key={k}>{it.cells.map(([a, b, c]) => <rect key={a} x={X(a) + 0.5} y={5} width={Math.max(1.5, X(b) - X(a) - 1)} height={Math.max(6, band - 13)} rx="3" fill={c} />)}</g>;
            }
            if (it.type === 'arrows') {
              /* in their own strip, as many as fit without crowding */
              let last = -Infinity;
              return (
                <g key={k}>{it.pts.map(([t, deg, sp]) => {
                  const x = X(t);
                  if (deg == null || x - last < ARROW_GAP) return null;
                  last = x;
                  const s = 0.8 + Math.min(1, (sp ?? 0) / 40) * 0.45;          // a stronger wind, a bigger arrow
                  return (
                    <g key={t} transform={`translate(${x} ${12 + band / 2 - 2}) rotate(${deg + 180}) scale(${s})`}>
                      <path d="M0 -6.5 L3 4 L0 2 L-3 4 Z" fill="rgba(255,255,255,0.88)" />
                    </g>
                  );
                })}</g>
              );
            }
            if (it.type === 'reach') {
              /* how high and how low it may well be through the day: a soft band whose edges go up and down with the temperature, each with
                 its name at its highest or its lowest */
              const P = (list) => smooth(list.map(([t, v]) => [X(t), Y(v, ax)])), at = (list, sign) => list.filter(([t]) => t >= x0 && t <= x1).reduce((a, b) => (sign * b[1] > sign * a[1] ? b : a));
              const name = (list, words, sign, colour) => { const [t, v] = at(list, sign); return <text x={Math.max(PL + 52, Math.min(PL + iw - 52, X(t)))} y={Y(v, ax) - 7 * sign + (sign < 0 ? 9 : 0)} textAnchor="middle" style={{ fill: colour }}>{words}</text>; };
              return (
                <g key={k} className="lw-level">
                  <path d={`${P(it.top)}L${P([...it.low].reverse()).slice(1)}Z`} fill="rgba(255,255,255,0.08)" />
                  <path d={P(it.top)} fill="none" stroke="#ffb37a" strokeWidth="1.8" strokeDasharray="6 5" strokeLinecap="round" /><path d={P(it.low)} fill="none" stroke="#8fd0ff" strokeWidth="1.8" strokeDasharray="6 5" strokeLinecap="round" />
                  {name(it.top, it.words[0], 1, '#ffb37a')}{name(it.low, it.words[1], -1, '#8fd0ff')}
                </g>
              );
            }
            const segs = runs(it.pts.map(([t, v]) => [X(t), v == null ? null : Y(v, ax)]));
            if (it.type === 'area') {
              return (
                <g key={k}>
                  <defs>
                    <linearGradient id={`${clip}a${k}`} x1="0" x2="0" y1={PT} y2={PT + ih} gradientUnits="userSpaceOnUse">
                      <stop offset="0" stopColor={it.colour} stopOpacity={it.opacity ?? 0.5} />
                      <stop offset="1" stopColor={it.colour} stopOpacity="0.02" />
                    </linearGradient>
                  </defs>
                  {segs.map((s, i) => <path key={i} d={`${smooth(s)}L${s[s.length - 1][0]},${PT + ih}L${s[0][0]},${PT + ih}Z`} fill={`url(#${clip}a${k})`} />)}
                </g>
              );
            }
            let stroke = it.colour;
            let grad = null;
            if (it.gradient) {
              const id = `${clip}g${k}`;
              const stops = [];
              for (let v = Math.floor(ax.lo); v <= Math.ceil(ax.hi); v += Math.max(1, Math.round((ax.hi - ax.lo) / 8))) stops.unshift(v);       // from the top down: in any other order the line has one colour
              grad = (
                <linearGradient id={id} x1="0" x2="0" y1={PT} y2={PT + ih} gradientUnits="userSpaceOnUse">
                  {stops.map((v) => <stop key={v} offset={Math.min(1, Math.max(0, (ax.hi - v) / (ax.hi - ax.lo)))} stopColor={it.gradient(v)} />)}
                </linearGradient>
              );
              stroke = `url(#${id})`;
            }
            return (
              <g key={k}>
                {grad && <defs>{grad}</defs>}
                {segs.map((s, i) => <path key={i} d={smooth(s)} fill="none" stroke={stroke} strokeWidth={it.width ?? 2.5} strokeDasharray={it.dash} strokeLinecap="round" strokeLinejoin="round" />)}
              </g>
            );
          })}
          {nowMs != null && nowMs > x0 && nowMs < x1 && (
            <g>
              <line x1={X(nowMs)} x2={X(nowMs)} y1={PT} y2={PT + ih} stroke="rgba(255,255,255,0.5)" strokeDasharray="2 3" />
              <rect x={PL} y={PT} width={X(nowMs) - PL} height={ih} fill="rgba(0,0,0,0.12)" />
            </g>
          )}
        </g>
        {hx != null && (
          <g>
            <line x1={hx} x2={hx} y1={PT} y2={PT + ih} stroke="rgba(255,255,255,0.75)" />
            {/* where each line is at that moment */}
            {items.filter((it) => it.type === 'line' && !it.noDot).map((it, k) => {
              const ax = it.axis === 'right' ? right : left;
              const v = seriesAt(it.pts, hover);
              if (v == null) return null;
              const c = it.gradient ? it.gradient(v) : it.colour;
              return <circle key={k} cx={hx} cy={Y(v, ax)} r="4.2" fill={c} stroke="rgba(8,14,24,0.85)" strokeWidth="2" />;
            })}
          </g>
        )}
      </svg>
      {/* the weather symbols, in the band above the plot */}
      {icons && icons.map(([t, cond, isDay, windy, sub, words]) => (
        <span key={t} className="lw-chart-icon" style={{ left: X(t) - ICON / 2, top: 0, width: ICON }}>
          <WxIcon cond={cond} day={isDay} windy={windy} size={ICON} title={words} />
          {sub ? <small>{sub}</small> : null}
        </span>
      ))}
    </div>
    </>
  );
}

/* `day` (a date) and `bare`: the day view's use, one day, no card round it and no day chips. `layer` /
   `onLayer`: the layer on show, when the parent keeps it (so it stays as the day is changed). */
export default function LocationCharts({ model, dayIdx = 0, onDay, day: dayKey = null, bare = false, layer = null, onLayer = null }) {
  const U = useUnits();
  const [own, setOwn] = useState('overview');
  const metric = layer || own;
  const setMetric = (k) => { setOwn(k); onLayer?.(k); };
  const wrap = useRef(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const day = dayKey ? (model.days.find((d) => d.day === dayKey) || (model.pastDay?.day === dayKey ? model.pastDay : null)) : model.days[Math.min(dayIdx, model.days.length - 1)];
  if (!day || !model.hours.length) return null;
  const gone = day === model.pastDay;
  const x0 = atClock(day.day, 0), x1 = atClock(nextDay(day.day), 0);
  const near = (h) => h.t >= x0 - 3 * 36e5 && h.t <= x1 + 3 * 36e5;
  const nowMs = Date.now();
  /* What was observed before now (9 Dec 2026, the user: "make past times show as a dashed line and the dashed
     line should show observed data and weather ... the whole entire day, not only from where the model starts").
     Before now the hours are the observed ones (model.past), drawn dashed; from now on the forecast, solid. The
     forecast keeps its last hour before now, so its line starts where the observed one ends. */
  const obs = (model.past || []).filter((h) => near(h) && h.t <= nowMs);
  const obsEnd = obs.length ? obs[obs.length - 1].t : -Infinity;
  const fcHours = model.hours.filter(near);
  const hs = obs.length ? [...obs, ...fcHours.filter((h) => h.t > obsEnd)] : fcHours;
  const fs = hs.filter((h) => h.full || h.obs);
  /* the kinds that fall during the day itself, not in the hours either side of it that carry the curves to its edges */
  const falls = fs.filter((h) => h.span > 0 && amountOf(h) >= 0.05 && h.t > x0 && beginsAt(h) < x1);
  const kinds = KIND_KEYS.filter((k) => falls.some((h) => h.kind === k));
  /* a series drawn in two parts: dashed through the observed hours, solid through the forecast */
  const split = (it, list, f) => {
    const o = list.filter((h) => h.obs), c = list.filter((h) => !h.obs);
    const join = o.length && c.length ? [o[o.length - 1]] : [];
    return [
      ...(o.length > 1 ? [{ ...it, pts: o.map((h) => [h.t, f(h)]), dash: '4 5', past: true }] : []),
      { ...it, pts: [...join, ...c].map((h) => [h.t, f(h)]) },
    ];
  };
  const T = U.temp;
  const deg = (v) => (v == null ? '—' : `${Math.round(v)}°`);
  const rnd = (v, d = 0) => (v == null ? '—' : d ? v.toFixed(d) : Math.round(v));
  /* a field at any moment, off its curve (`list`: the hours it is drawn from) */
  const v = (k, t, list = fs, f = (x) => x) => seriesAt(list.map((h) => [h.t, h[k] == null ? null : f(h[k])]), t);
  /* the hour nearest a moment, for what is neither a curve nor a step's (the wind's direction, the cloud base) */
  const hourAt = (t, list = fs) => (list.length ? list.reduce((best, h) => (Math.abs(h.t - t) < Math.abs(best.t - t) ? h : best), list[0]) : {});
  const range = [Math.max(x0, (hs[0]?.t ?? x0)), Math.min(x1, (hs[hs.length - 1]?.t ?? x1))];
  /* the weather symbol only with the Overview (the user: "have the weather symbol only show on the overview
     variable, on no other"), which hands over the step the moment falls in (`h`) */
  const tipHead = (t, h = null) => (
    <div className="lw-tip-head">
      <b>{hhmm(t)}</b>{t < obsEnd && <em className="lw-tip-obs">{obs.find((h) => h.t >= t)?.rainSaid ? 'Observed, rain from the forecast' : 'Observed'}</em>}
      {h?.cond && <><WxIcon cond={h.cond} day={h.isDay} windy={h.windy} size={22} /><span>{wxWords(h)}</span></>}
    </div>
  );
  /* above the graph, top left: the temperature and weather now (the user, 9 Dec 2026), or on another day its
     weather, high and low, the same as in the day's title */
  const today = nowMs >= x0 && nowMs < x1 && model.now?.t2 != null, lead = dayLead(model, day);
  const head = today ? (
    <div className="lw-read-now">
      <WxIcon cond={model.now.cond} day={model.now.isDay} windy={model.now.windy} size={34} title={wxWords(model.now)} />
      <b>{deg(T(model.now.t2))}</b>
      <span><em>Now</em>{wxWords(model.now)}</span>
    </div>
  ) : (
    <div className="lw-read-now">
      {lead.cond && <WxIcon cond={lead.cond} day={lead.isDay} windy={lead.windy} size={34} title={condLabel(lead.cond, lead.isDay, lead.windy)} />}
      <b>{deg(lead.hi == null ? null : T(lead.hi))}</b>
      <span><em>{lead.lo != null ? `Low ${deg(T(lead.lo))}` : 'High'}</em>{lead.cond ? condLabel(lead.cond, lead.isDay, lead.windy) : ''}</span>
    </div>
  );

  /* the longer range days have a range for their high and their low (ukvLocation.js likelyRange): the warmest and the coldest the day may well
     be, as dashed lines that rise and fall with its temperature (30 Dec 2026, the user: "Don't have the range in a straight line, it should be
     like an actual day temp range so it moves like an actual temp"). At the day's warmest they stand at the range of its high, at its coldest
     at that of its low, and in between by how far the temperature is from one to the other. */
  const likely = model.outlook?.days?.find((d) => d.day === day.day)?.likely, inIt = hs.filter((h) => h.t2 != null && h.t >= x0 && h.t <= x1).map((h) => h.t2);
  const reach = likely && inIt.length > 2 ? (() => {
    const [cold, warm] = [Math.min(...inIt), Math.max(...inIt)], part = (v) => (warm > cold ? Math.max(-0.1, Math.min(1.1, (v - cold) / (warm - cold))) : 0.5);
    const edge = (k) => hs.filter((h) => h.t2 != null).map((h) => { const v = likely.lo[k] + part(h.t2) * (likely.hi[k] - likely.lo[k]); return [h.t, T(k ? Math.max(v, h.t2) : Math.min(v, h.t2))]; });
    return [{ type: 'reach', low: edge(0), top: edge(1), words: [`Possible high ${deg(T(likely.hi[1]))}`, `Possible low ${deg(T(likely.lo[0]))}`] }];
  })() : [];
  let plot = null, legend = [], note = null;
  const has = (...ks) => fs.some((h) => ks.some((k) => h[k] != null)), missing = gone && NEEDS[metric] && !has(...NEEDS[metric]);
  if (missing) note = 'This was not measured at this place on this day.';
  else if (metric === 'overview') {
    /* The day at a glance: the weather symbols along the top (every hour where there is room, every two or
       three where there is not), the temperature as one smooth line under them with its value at each symbol,
       and along the foot what falls, each bar in the colour of its kind (PRECIP_KINDS, as on the precipitation
       card). */
    const inDay = fs.filter((h) => h.t >= x0 && h.t <= x1);
    const perHour = Math.max(1, (width - 44) / 24);
    const gap = Math.min(...inDay.slice(1).map((h, i) => (h.t - inDay[i].t) / 36e5), 6) || 1;      // 1 while hourly, 3 or 6 further ahead
    const every = Math.max(gap, [1, 2, 3, 6].find((n) => n * perHour >= ICON + 6) || 6);
    /* Each symbol is the hour nearest its place on the clock. In summer time the three-hourly steps fall at 01, 04, 07, so
       with only the hours that divide by three, the days further ahead had no symbol at all (25 Dec 2026). */
    const steps = stepsOf(fs), ahead = steps.filter((h) => h.cond && h.t >= x0 && h.t < x1);
    const marks = [];
    for (let s = x0; s < x1; s += 36e5) {
      if (hourOf(s) % every) continue;
      const h = ahead.find((x) => Math.abs(x.t - s) < every * 18e5 && !ahead.some((y) => Math.abs(y.t - s) < Math.abs(x.t - s)));
      if (h && !marks.includes(h)) marks.push(h);
    }
    const tPts = hs.filter((h) => h.t2 != null).map((h) => [h.t, T(h.t2)]);
    const left = domain([...tPts.map((p) => p[1]), ...reach.flatMap((x) => [...x.low, ...x.top].map((q) => q[1]))], { span: 6, pad: 0.22 });
    left.fmt = (x) => `${Math.round(x)}°`;
    const bars = fs.filter((h) => h.span > 0 && amountOf(h) >= 0.05).map((h) => [h.t - h.span * 36e5, h.t, amountOf(h) / h.span, (PRECIP_KINDS[h.kind] || PRECIP_KINDS.rain).bottom]);
    /* the bars keep to the lower third: a heavy hour (4 mm) reaches a third of the way up */
    const right = { lo: 0, hi: Math.max(4, ...bars.map((b) => b[2])) * 3, ticks: [], fmt: () => '', hidden: true };
    plot = {
      left, right, band: ICON + 22, height: 190,
      icons: marks.map((h) => [h.t, h.cond, h.isDay, h.windy, h.pRain != null && h.pRain >= 20 && isWet(h.cond) ? `${h.pRain}%` : '', wxWords(h)]),
      items: [
        { type: 'bars', axis: 'right', bars },
        { type: 'area', pts: tPts, colour: '#ffffff', opacity: 0.1 },
        ...reach,
        ...split({ type: 'line', gradient: (x) => tempColour(U.isF ? ((x - 32) * 5) / 9 : x), width: 3.4 }, hs.filter((h) => h.t2 != null), (h) => T(h.t2)),
      ],
      tip: (t) => {
        /* The weather, the rain and its chance all of the step the moment falls in, the one its symbol and its bar show (the
           words and the chance had been the nearest hour's: at 15:05, "Overcast, 2.5 mm of rain, chance 0%"; 25 Dec 2026). */
        const h = steps.filter((x) => x.t <= t).at(-1) ?? steps[0] ?? {}, gust = v('gust', t);
        const what = (PRECIP_KINDS[h.kind] || PRECIP_KINDS.rain).name.toLowerCase();
        return (
          <>{tipHead(t, h)}
            <div>Temperature <b>{deg(v('t2', t, hs, T))}</b> · feels {deg(v('feels', t, hs.filter((x) => x.feels != null), T))}</div>
            {amountOf(h) != null && <div>{amountOf(h) >= 0.05 ? <><b>{fallen(inHour(h), U).join(' ')}</b> {`of ${what}`}{h.span > 1 ? ` in ${SPANS[h.span] ?? h.span} hours` : ''}</> : h.likely ? POSSIBLE[h.kind] : isWet(h.cond) ? `A trace of ${what}` : 'Dry'}{h.pRain != null ? ` · chance ${h.pRain}%` : ''}</div>}
            <div>Wind {U.fmtWind(v('wind', t))} {compass(hourAt(t).wdir)}{gust != null ? `, gusts ${U.fmtWind(gust)}` : ''}</div>
          </>
        );
      },
    };
    legend = [['Temperature', 'linear-gradient(90deg,#4fc8f0,#f2d43c,#ff7a2f)'], ...kinds.map((k) => [PRECIP_KINDS[k].name, PRECIP_KINDS[k].bottom])];
    if (every > 1 || gap > 1) note = gap > 1 ? `Every ${gap === 6 ? 'six' : 'three'} hours this far ahead.` : `A symbol every ${every === 2 ? 'two' : every === 3 ? 'three' : 'six'} hours; slide along the chart for every hour.`;
  } else if (metric === 'fog') {
    /* fog as a layer of its own: the chance of fog as an area, and how far you can see as a line */
    const fg = fs.filter((h) => h.fog != null).map((h) => [h.t, h.fog]);
    const vs = fs.filter((h) => h.vis != null).map((h) => [h.t, Math.min(20, h.vis)]);
    const left = { lo: 0, hi: 100, ticks: [0, 25, 50, 75, 100], fmt: (x) => `${x}%` };
    const right = { lo: 0, hi: 20, ticks: [0, 5, 10, 15, 20], fmt: (x) => `${x}` };
    /* the spells of it within the day (a night of fog had been given from the evening before) */
    const seen = fs.filter((h) => h.vis != null), dense = seen.filter((h) => h.vis < 1 && h.t >= x0 && h.t < x1);
    const spells = [];
    for (const h of dense) {
      const to = Math.min(x1, seen.find((x) => x.t > h.t)?.t ?? h.t + 36e5), was = spells.at(-1);
      if (was?.[1] === h.t) was[1] = to;
      else spells.push([h.t, to]);
    }
    plot = {
      left, right,
      items: [
        { type: 'area', pts: fg, colour: '#cfd6df', opacity: 0.6 }, { type: 'line', pts: fg, colour: '#e6ebf1', width: 2.2 },
        { type: 'line', axis: 'right', pts: vs, colour: '#ffd166', width: 2.2, dash: '5 4' },
      ],
      tip: (t) => { const vis = v('vis', t), fog = v('fog', t); return <>{tipHead(t)}{fg.length > 0 && <div>Fog chance <b>{fog == null ? '—' : `${Math.round(Math.max(0, fog))}%`}</b></div>}<div>Visibility {vis == null ? '—' : vis < 1 ? `${Math.round(vis * 100) * 10} m` : `${vis >= 10 ? Math.round(vis) : vis.toFixed(1)} km`} · {visWord(vis)}</div></>; },
    };
    legend = [...(fg.length ? [['Chance of fog', '#e6ebf1']] : []), ...(vs.length ? [['Visibility (km, right; top 20)', '#ffd166']] : [])];
    if (!fg.length) Object.assign(plot, { left: { ...left, ticks: [], noGrid: true } });
    note = dense.length ? `${fogLikely(dense) ? 'Fog' : 'Fog patches possible'} (under 1 km) ${spells.map(([a, b]) => `${hhmm(a)}–${hhmm(b)}`).join(', ')}${dense.some((h) => h.vis < 0.2) ? ', dense at times (under 200 m)' : ''}.`
      : gone ? 'No fog was measured at this place on this day.' : fg.length ? 'No fog expected at this place on this day.' : 'No fog forecast this far ahead.';
  } else if (metric === 'temp') {
    const left = domain([...hs.flatMap((h) => [T(h.t2), T(h.feels), T(h.td)]), ...reach.flatMap((x) => [...x.low, ...x.top].map((q) => q[1]))], { span: 6 });
    left.fmt = (x) => `${Math.round(x)}°`;
    plot = {
      left,
      items: [
        ...reach,
        /* past T+54 the dew point is three-hourly: drawn through the hours that have it, not broken up */
        { type: 'line', pts: hs.filter((h) => h.td != null).map((h) => [h.t, T(h.td)]), colour: '#7fe0cf', width: 1.6 },
        { type: 'line', pts: hs.filter((h) => h.feels != null).map((h) => [h.t, T(h.feels)]), colour: 'rgba(255,255,255,0.75)', width: 1.8, dash: '4 4' },
        ...split({ type: 'line', gradient: (x) => tempColour(U.isF ? ((x - 32) * 5) / 9 : x), width: 3.2 }, hs, (h) => T(h.t2)),
      ],
      tip: (t) => <>{tipHead(t)}<div>Temperature <b>{deg(v('t2', t, hs, T))}</b></div><div>Feels like {deg(v('feels', t, hs.filter((h) => h.feels != null), T))}</div><div>Dew point {deg(v('td', t, hs.filter((h) => h.td != null), T))}</div></>,
    };
    legend = [['Temperature', 'linear-gradient(90deg,#4fc8f0,#f2d43c,#ff7a2f)'], ['Feels like', 'rgba(255,255,255,0.75)'], ['Dew point', '#7fe0cf']];
  } else if (metric === 'rain') {
    /* each bar in the colour of what is falling (PRECIP_KINDS, as on the precipitation card) */
    const bars = fs.filter((h) => h.span > 0).map((h) => [h.t - h.span * 36e5, h.t, Number(fallen(inHour(h), U)[0]) / h.span, (PRECIP_KINDS[h.kind] || PRECIP_KINDS.rain).bottom]);
    const left = domain(bars.map((b) => b[2]), { min: 0, span: U.precipUnit === 'in' ? 0.04 : 1 });
    left.fmt = (x) => (x ? `${x}` : '0');
    const right = { lo: 0, hi: 100, ticks: [0, 50, 100], fmt: (x) => `${x}%` }, chance = has('pRain');
    plot = {
      left, ...(chance ? { right } : {}),
      items: [{ type: 'bars', bars }, ...(chance ? [{ type: 'line', axis: 'right', pts: fs.map((h) => [h.t, h.pRain]), colour: '#9fd8ff', width: 1.6, dash: '3 3' }] : [])],
      tip: (t) => {
        const h = fs.find((x) => x.span > 0 && t >= x.t - x.span * 36e5 && t < x.t) || hourAt(t);
        return (
          <>{tipHead(t)}
            <div><b>{fallen(inHour(h), U).join(' ')}</b> {h.span > 1 ? `in the ${h.span === 6 ? 'six' : 'three'} hours to ${hhmm(h.t)}` : `in the hour to ${hhmm(h.t)}`}{amountOf(h) >= 0.05 ? ` · ${(PRECIP_KINDS[h.kind] || PRECIP_KINDS.rain).long || (PRECIP_KINDS[h.kind] || PRECIP_KINDS.rain).name}` : ''}</div>
            {chance && <div>Chance of rain {rnd(v('pRain', t))}%</div>}
          </>
        );
      },
    };
    legend = [...(kinds.length ? kinds : ['rain']).map((k) => [`${PRECIP_KINDS[k].name} (${U.precipUnit === 'in' ? 'in' : k === 'snow' || k === 'sleet' ? 'cm' : 'mm'} per hour)`, PRECIP_KINDS[k].bottom]), ...(chance ? [['Chance of rain', '#9fd8ff']] : [])];
    const each = Math.max(1, ...fs.map((h) => h.span || 1));             // what one point of the dashed line stands for
    note = !chance ? `Bars show what falls each hour, coloured by what it is: ${U.precipUnit === 'in' ? 'in inches, snow and sleet as they lie on the ground' : 'rain in mm, snow and sleet in cm as they lie on the ground'}.` : `Bars show what falls each hour, coloured by what it is: ${U.precipUnit === 'in' ? 'in inches, snow and sleet as they lie on the ground' : 'rain in mm, snow and sleet in cm as they lie on the ground'}; three- and six-hour totals further ahead are spread over their hours. The dashed line is the chance of 0.1 mm or more in ${each > 1 ? `each ${each} hours` : 'the hour'}, just enough to wet the ground: at 30% it rains about 3 times in 10.`;
  } else if (metric === 'wind') {
    const left = domain(fs.flatMap((h) => [U.windSpeed(h.wind), U.windSpeed(h.gust)]), { min: 0, span: 10 });
    left.fmt = (x) => `${x}`;
    plot = {
      left, band: 26,
      items: [
        { type: 'area', pts: fs.map((h) => [h.t, U.windSpeed(h.wind)]), colour: '#8fd3ff', opacity: 0.55 },
        ...split({ type: 'line', colour: '#8fd3ff', width: 2.4 }, fs, (h) => U.windSpeed(h.wind)),
        { type: 'line', pts: fs.map((h) => [h.t, U.windSpeed(h.gust)]), colour: '#ffffff', width: 1.8, dash: '5 4' },
        { type: 'arrows', pts: fs.map((h) => [h.t, h.wdir, h.wind]) },
      ],
      tip: (t) => { const h = hourAt(t); return <>{tipHead(t)}<div>Wind <b>{U.fmtWind(v('wind', t))}</b> from the {compass(h.wdir)}</div><div>Gusts {U.fmtWind(v('gust', t))}</div></>; },
    };
    legend = [[`Wind (${U.windUnit})`, '#8fd3ff'], ['Gusts', '#ffffff'], ['Direction (arrows, top)', 'rgba(255,255,255,0.88)']];
  } else if (metric === 'cloud') {
    /* the rows named down the left, where a value axis would be; the observed hours have the total alone */
    const layered = fs.some((h) => h.lcc != null || h.mcc != null || h.hcc != null);
    const cs = layered ? fs.filter((h) => !h.obs) : fs;
    const cells = (k) => cs.map((h, i) => [h.t - (i ? (h.t - cs[i - 1].t) / 2 : 18e5), h.t + (i < cs.length - 1 ? (cs[i + 1].t - h.t) / 2 : 18e5), Math.min(1, (h[k] ?? 0) / 100)]);
    const left = layered ? { lo: 0, hi: 3, ticks: [0.5, 1.5, 2.5], noGrid: true, fmt: (x) => ({ 2.5: 'High', 1.5: 'Mid', 0.5: 'Low' }[x]) }
      : { lo: 0, hi: 1, ticks: [0.5], noGrid: true, fmt: () => 'Total' };
    plot = {
      left,
      items: [{ type: 'strips', rows: layered ? [{ label: 'High', colour: '#dfe8f3', cells: cells('hcc') }, { label: 'Middle', colour: '#c4d1df', cells: cells('mcc') }, { label: 'Low', colour: '#aebccb', cells: cells('lcc') }]
        : [{ label: 'Total', colour: '#c4d1df', cells: cells('tcc') }] }],
      tip: (t) => { const h = hourAt(t); return <>{tipHead(t)}<div>Total <b>{rnd(v('tcc', t))}%</b></div>{layered && <div>High {rnd(v('hcc', t))}% · middle {rnd(v('mcc', t))}% · low {rnd(v('lcc', t))}%</div>}{h.cloudBase != null && <div>Cloud base {Math.round(h.cloudBase / 10) * 10} m</div>}</>; },
    };
    legend = layered ? [['High cloud', '#dfe8f3'], ['Middle', '#c4d1df'], ['Low', '#aebccb']] : [['Total cloud', '#c4d1df']];
    note = layered ? 'Each row is a layer of the sky; the brighter the block, the more of that layer is covered.' : 'The brighter the block, the more of the sky is covered.';
  } else if (metric === 'humidity') {
    const left = { lo: 0, hi: 100, ticks: [0, 25, 50, 75, 100], fmt: (x) => `${x}%` };
    plot = {
      left,
      items: [{ type: 'area', pts: fs.filter((h) => h.rh != null).map((h) => [h.t, h.rh]), colour: '#7cc4ff', opacity: 0.4 }, ...split({ type: 'line', colour: '#7cc4ff', width: 2.6 }, fs.filter((h) => h.rh != null), (h) => h.rh)],
      tip: (t) => <>{tipHead(t)}<div>Humidity <b>{rnd(v('rh', t))}%</b></div><div>Dew point {deg(v('td', t, fs, T))}</div></>,
    };
    legend = [['Relative humidity', '#7cc4ff']];
  } else if (metric === 'pressure') {
    const left = domain(fs.map((h) => h.mslp), { span: 6 });
    left.fmt = (x) => `${Math.round(x)}`;
    plot = {
      left,
      items: split({ type: 'line', colour: '#c9b8ff', width: 2.8 }, fs.filter((h) => h.mslp != null), (h) => h.mslp),
      tip: (t) => <>{tipHead(t)}<div>Pressure <b>{rnd(v('mslp', t))} hPa</b></div></>,
    };
    legend = [['Mean sea-level pressure (hPa)', '#c9b8ff']];
  } else if (metric === 'sun') {
    const left = domain(fs.map((h) => h.sw), { min: 0, span: 100 });
    left.fmt = (x) => `${x}`;
    /* the UV as high as the tropics' where it is; abroad there is no sunshine power, and the UV stands alone on the left */
    const power = fs.some((h) => h.sw != null), top = Math.max(8, 2 * Math.ceil(Math.max(0, ...fs.map((h) => h.uvi ?? 0)) / 2)), step = top > 10 ? 4 : 2;
    const right = { lo: 0, hi: top, ticks: Array.from({ length: Math.floor(top / step) + 1 }, (_, i) => i * step), fmt: (x) => `${x}` };
    plot = !power ? {
      left: right,
      items: [{ type: 'area', pts: fs.filter((h) => h.uvi != null).map((h) => [h.t, h.uvi]), colour: '#ff9f5a', opacity: 0.45 }, { type: 'line', pts: fs.filter((h) => h.uvi != null).map((h) => [h.t, h.uvi]), colour: '#ff9f5a', width: 2.2 }],
      tip: (t) => { const uv = v('uvi', t); return <>{tipHead(t)}<div>UV index <b>{rnd(uv == null ? null : Math.max(0, uv))}</b> · {uvWord(uv)}</div></>; },
    } : {
      left, right,
      items: [{ type: 'area', pts: fs.filter((h) => h.sw != null).map((h) => [h.t, h.sw]), colour: '#ffd36b', opacity: 0.55 }, { type: 'line', pts: fs.filter((h) => h.sw != null).map((h) => [h.t, h.sw]), colour: '#ffd36b', width: 2 }, { type: 'line', axis: 'right', pts: fs.filter((h) => h.uvi != null).map((h) => [h.t, h.uvi]), colour: '#ff9f5a', width: 2.2, dash: '4 3' }],
      tip: (t) => { const uv = v('uvi', t); return <>{tipHead(t)}<div>Sunshine power <b>{rnd(Math.max(0, v('sw', t) ?? 0))} W/m²</b></div><div>UV index {rnd(uv == null ? null : Math.max(0, uv))} · {uvWord(uv)}</div></>; },
    };
    legend = power ? [['Solar radiation (W/m²)', '#ffd36b'], ['UV index (right)', '#ff9f5a']] : [['UV index', '#ff9f5a']];
  } else if (metric === 'thunder') {
    const bars = fs.filter((h, i) => i > 0).map((h, i) => [fs[i].t, h.t, h.cape ?? 0, '#ffb547']);
    const left = domain(bars.map((b) => b[2]), { min: 0, span: 200 });
    left.fmt = (x) => `${x}`;
    /* the thunderstorm risk is TCM NOVA's, every hour (the UKV's lightning chance where NOVA has none) */
    const nova = (model.nova?.hours || []).filter(near).map((x) => [x.t, x.p]);
    const pts = nova.length ? nova : fs.map((h) => [h.t, h.pThunder]), risk = pts.some((p) => p[1] != null);       // abroad, past TCM NOVA's reach: the storm fuel alone
    const hi = Math.max(20, ...pts.map((p) => (p[1] ?? 0) * 1.2));
    const right = { lo: 0, hi, ticks: [0, Math.round(hi / 2), Math.round(hi)], fmt: (x) => `${x}%` };
    plot = {
      left, ...(risk ? { right } : {}),
      items: [{ type: 'bars', bars }, ...(risk ? [{ type: 'line', axis: 'right', pts, colour: '#ffe066', width: 2.2 }] : [])],
      tip: (t) => {
        const p = seriesAt(pts, t);
        return <>{tipHead(t)}<div>CAPE <b>{rnd(v('cape', t))} J/kg</b></div>
          <div>{!risk ? null : p == null ? 'Thunderstorm risk: not forecast this far ahead' : nova.length ? `Thunderstorm risk ${Math.round(Math.max(0, p))}% (TCM NOVA)` : `Lightning within 16 km ${Math.round(Math.max(0, p))}%`}</div></>;
      },
    };
    legend = [['CAPE (storm fuel, J/kg)', '#ffb547'], ...(risk ? [[nova.length ? 'Thunderstorm risk, TCM NOVA (right)' : 'Chance of lightning (right)', '#ffe066']] : [])];
    note = nova.length ? (model.world ? 'Thunderstorm risk from MyWeatherUK’s TCM NOVA Europe, four days ahead; storm fuel from the Met Office Global.'
      : 'Thunderstorm risk from MyWeatherUK’s TCM NOVA, four days ahead; storm fuel from the UKV.')
      : model.world ? 'Storm fuel is the energy thunderstorms can grow from: over 1000 J/kg is a lot, but it takes a trigger to set them off.'
        : 'UKV forecasts lightning to T+54; beyond that only the storm fuel (CAPE) is shown.';
  } else if (metric === 'snow') {
    /* The freezing level read at the place: 0 m, the ground, whenever the air there is at or below
       freezing. The UKV's own 0 C height stays a few hundred metres up on a frosty night under milder air
       (Aviemore, 16 Nov 2026: -2 C with it at 315 m), shown dashed as milder air aloft. Temperatures on
       the right; along the top, each hour's snow chance (MyWeatherUK's snow conditions index). */
    const fz = fs.filter((h) => h.freeze != null);
    const left = domain(fz.flatMap((h) => [h.freeze, h.warmAloft]), { min: 0, span: 500 });
    left.fmt = (x) => `${x}`;
    const right = domain(hs.flatMap((h) => [T(h.ground), T(h.t2)]), { span: 6 });
    right.fmt = (x) => `${Math.round(x)}°`;
    const cells = fs.map((h, i) => {
      const sc = snowChance(h.snowCond);
      return sc ? [h.t - (i ? (h.t - fs[i - 1].t) / 2 : 18e5), h.t + (i < fs.length - 1 ? (fs[i + 1].t - h.t) / 2 : 18e5), sc.colour] : null;
    }).filter(Boolean);
    const anyWarm = fs.some((h) => h.warmAloft != null);
    plot = {
      left, right, band: cells.length ? 22 : 0,
      items: [
        ...(cells.length ? [{ type: 'cells', cells }] : []),
        { type: 'area', pts: fz.map((h) => [h.t, h.freeze]), colour: '#9fd8ff', opacity: 0.35 },
        { type: 'line', pts: fz.map((h) => [h.t, h.freeze]), colour: '#9fd8ff', width: 2.4 },
        ...(anyWarm ? [{ type: 'line', pts: fs.map((h) => [h.t, h.warmAloft]), colour: '#ffb37a', width: 1.8, dash: '5 4', noDot: true }] : []),
        { type: 'line', axis: 'right', pts: hs.filter((h) => h.t2 != null).map((h) => [h.t, T(h.t2)]), colour: '#ffffff', width: 1.6 },
        { type: 'line', axis: 'right', pts: fs.filter((h) => h.ground != null).map((h) => [h.t, T(h.ground)]), colour: '#f0f6ff', width: 1.6, dash: '4 3' },
      ],
      tip: (t) => {
        const h = hourAt(t), sc = snowChance(h.snowCond), t2 = v('t2', t, hs.filter((x) => x.t2 != null)), frz = v('freeze', t, fz);
        return (
          <>{tipHead(t)}
            <div>Freezing level <b>{h.freeze === 0 ? 'at the ground' : frz == null ? '—' : `${Math.round(Math.max(0, frz) / 10) * 10} m`}</b></div>
            {h.warmAloft != null && <div>Milder air above, freezing again by about {Math.round(h.warmAloft / 10) * 10} m</div>}
            <div>Air {deg(t2 == null ? null : T(t2))} · ground {deg(v('ground', t, fs.filter((x) => x.ground != null), T))}</div>
            {sc && <div>Snow chance <b>{sc.word}</b></div>}
            {(h.snowDepth ?? 0) >= 0.5 && <div>Lying snow about {Math.round(h.snowDepth)} cm</div>}
          </>
        );
      },
    };
    legend = [...(fz.length ? [['Freezing level (m)', '#9fd8ff']] : []), ...(anyWarm ? [['Milder air aloft: freezing again by (m)', '#ffb37a']] : []), ['Air temperature (right)', '#ffffff'], ['Ground (right)', '#f0f6ff'],
      ...(cells.length ? [['Snow chance (top): very low to very high', `linear-gradient(90deg,${SNOW_CHANCE.map((x) => x.colour).join(',')})`]] : [])];
    if (fz.length) note = 'The freezing level is measured from the ground: when the air at the ground is at (or within a few tenths of) 0 °C, it is the ground itself. The dashed line shows milder air above freezing ground, where rain can fall and freeze.';
  }
  if (plot && reach.length && ['overview', 'temp'].includes(metric)) legend.push(['Dashed: the possible high and low', 'repeating-linear-gradient(90deg,#ffb37a 0 5px,transparent 5px 8px,#8fd0ff 8px 13px,transparent 13px 16px)']);
  if (plot && obsEnd > x0 && DASHED.includes(metric)) legend.push(['Dashed: observed', 'repeating-linear-gradient(90deg,rgba(255,255,255,0.85) 0 4px,transparent 4px 8px)']);
  /* a day past the UKV (the outlook's Met Office Global): three- and six-hourly, with fewer measures */
  const itsOwn = hs.filter((h) => h.t > x0 && h.t <= x1), ext = itsOwn.filter((h) => h.ext);       // not the hours either side, which carry the curves to its edges
  if (ext.length && ext.every((h) => h.ens)) note = `The middle of ECMWF's ${ext[0].ens} forecasts, every three hours. The weather is less certain this far ahead, and there are fewer measures.`;
  else if (ext.length && model.world) note = note || 'Every three or six hours this far ahead.';
  else if (ext.length && !note) note = 'Every three or six hours this far ahead, with fewer measures.';
  else if (ext.length && !/this far ahead/.test(note)) note += ext.length === itsOwn.length ? ' Every three or six hours this far ahead.' : ' Later on, every three or six hours.';

  return (
    <div className={bare ? 'lw-daycharts' : 'lw-glass lw-card'}>
      {!bare && <div className="lw-title"><ChartSpline />Detailed forecast<span className="lw-title-aside">{longDay(day.day)}</span></div>}
      {!bare && (
        <div className="lw-chips is-wrap" role="group" aria-label="Day" style={{ marginBottom: 8 }}>
          {model.days.map((d, i) => <button key={d.day} type="button" className="lw-chip" aria-pressed={i === dayIdx} onClick={() => onDay(i)}>{d.label}</button>)}
        </div>
      )}
      <div className="lw-graph" ref={wrap}>
        <div className="lw-graph-pick"><LayerMenu value={metric} onChange={setMetric} /></div>
        {plot ? <Plot key={`${metric}${day.day}`} width={width} x0={x0} x1={x1} nowMs={nowMs} range={range} head={head} {...plot} />
          : <><div className="lw-read">{head}</div><p className="lw-nograph">{note}</p></>}
      </div>
      <div className="lw-legend">{legend.map(([l, c]) => <span key={l}><i style={{ background: c }} />{l}</span>)}</div>
      {note && plot && <div className="lw-mini" style={{ marginTop: 6 }}>{note}</div>}
    </div>
  );
}
