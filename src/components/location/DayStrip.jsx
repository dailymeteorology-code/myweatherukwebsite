/* Days side by side, sliding under a fixed marker (Location Weather, 22 Dec 2026, the user of the month's charts: "it
   is hard to swipe across and see all the data and you need to move your finger to where the bar is to see it, I dont
   want that").

   Nothing has to be pressed: each day has its numbers on it, and the day under the marker in the middle is read out
   above in full. A swipe anywhere on it moves through the days (the browser's own scrolling, so it carries on after the
   finger lifts and settles on a day). Where every day fits, as on a computer, nothing slides: the marker follows the
   pointer. The arrow keys and the two buttons work as well.

   rows: [{ day, tmax, tmin, rain, partial, n: { hi, lo } }], a day with nothing measured has nulls.
   usual(day): the average for a day outside the rows, so the dashed lines carry on past the newest one. */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useUnits } from '@/components/useUnits';
import { tempColour } from '@/components/location/LocationCharts';

export const RAIN = '#5aa9ff';
const T_TOP = 20, T_H = 112, R_TOP = T_TOP + T_H + 34, R_H = 58, LABEL_H = 34, H = R_TOP + R_H + LABEL_H;
const wd = (day, o) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' });

const rainText = (mm, U) => (U.precipUnit === 'in' ? (mm / 25.4).toFixed(2) : mm < 10 ? mm.toFixed(1) : String(Math.round(mm)));

export default function DayStrip({ rows, usual = null, wide = 34, small = false, startAt = null, label = 'Each day' }) {
  const U = useUnits();
  const box = useRef(null);
  const [boxW, setBoxW] = useState(0);
  const [at, setAt] = useState(rows.length - 1);              // the day under the marker
  const [over, setOver] = useState(null);                     // the day the pointer is on (a mouse)
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const fit = () => setBoxW(el.clientWidth);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const n = rows.length;
  const fits = boxW > 0 && n * wide <= boxW;
  const w = fits ? Math.min(boxW / n, small ? 40 : 64) : wide;
  const pad = fits ? Math.max(0, (boxW - n * w) / 2) : Math.max(0, boxW / 2 - w / 2);
  const width = n * w + 2 * pad;
  const X = (i) => pad + (i + 0.5) * w;

  /* the day under the marker, from how far it has been slid */
  const read = useCallback(() => {
    const el = box.current;
    if (el && !fits) setAt(Math.max(0, Math.min(n - 1, Math.round(el.scrollLeft / w))));
  }, [fits, n, w]);
  const slideTo = useCallback((i, smooth = true) => {
    const k = Math.max(0, Math.min(n - 1, i)), el = box.current;
    if (fits) setAt(k); else el?.scrollTo({ left: k * w, behavior: smooth ? 'smooth' : 'auto' });
  }, [fits, n, w]);
  /* opened on the newest day, or on the day asked for */
  const key = `${rows[0]?.day}|${n}|${startAt}|${boxW > 0}|${fits}`;
  useLayoutEffect(() => {
    if (!boxW) return;
    const k = startAt ? rows.findIndex((r) => r.day === startAt) : -1;
    slideTo(k >= 0 ? k : n - 1, false);
    if (k >= 0 || !fits) setAt(k >= 0 ? k : n - 1);
  }, [key]);                                                  // eslint-disable-line react-hooks/exhaustive-deps

  /* a mouse drags it along */
  const drag = useRef(null);
  const down = (e) => { if (e.pointerType === 'mouse' && !fits && e.button === 0) drag.current = { x: e.clientX, left: box.current.scrollLeft, moved: false }; };
  const move = (e) => {
    if (e.pointerType !== 'mouse') return;
    const d = drag.current;
    if (d) {
      if (Math.abs(e.clientX - d.x) > 4 && !d.moved) { d.moved = true; box.current.classList.add('is-dragged'); }
      if (d.moved) { box.current.scrollLeft = d.left - (e.clientX - d.x); setOver(null); }
      return;
    }
    const r = box.current.getBoundingClientRect();
    const i = Math.floor((e.clientX - r.left + box.current.scrollLeft - pad) / w);
    setOver(i >= 0 && i < n ? i : null);
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.moved) { box.current.classList.remove('is-dragged'); read(); slideTo(Math.round(box.current.scrollLeft / w)); }
  };
  useEffect(() => { window.addEventListener('pointerup', up); return () => window.removeEventListener('pointerup', up); });
  const click = (e) => {
    const r = box.current.getBoundingClientRect();
    const i = Math.floor((e.clientX - r.left + box.current.scrollLeft - pad) / w);
    if (i >= 0 && i < n) slideTo(i);
  };
  const keys = (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, PageUp: -7, PageDown: 7, Home: -1e4, End: 1e4 }[e.key];
    if (step) { e.preventDefault(); setOver(null); slideTo(at + step); }
  };

  const sc = useMemo(() => {
    const t = rows.flatMap((r) => [r.tmax, r.tmin, r.n?.hi, r.n?.lo]).filter((x) => x != null);
    const lo = Math.min(...t), hi = Math.max(...t), room = Math.max(6, hi - lo);
    return { lo, room, rain: Math.max(8, ...rows.map((r) => r.rain ?? 0)) };
  }, [rows]);
  const TY = (c) => T_TOP + (1 - (c - sc.lo) / sc.room) * T_H;
  /* the wettest day does not flatten the rest: heights go by the square root */
  const RH = (mm) => Math.sqrt(mm / sc.rain) * R_H;
  const i = over ?? Math.min(at, n - 1), r = rows[i] || rows[n - 1];
  const bar = Math.min(small ? 9 : 14, w * (small ? 0.62 : 0.42));
  /* the days before the first and after the last, as far as the strip shows them: their date and their average */
  const ghosts = useMemo(() => {
    if (fits || !boxW || !n) return [];
    const g = Math.ceil(pad / w), out = [], shift = (day, k) => new Date(Date.parse(`${day}T12:00:00Z`) + k * 864e5).toISOString().slice(0, 10);
    for (let k = 1; k <= g; k++) {
      const before = shift(rows[0].day, -k), after = shift(rows[n - 1].day, k);
      out.push({ j: -k, day: before, n: usual?.(before) }, { j: n - 1 + k, day: after, n: usual?.(after) });
    }
    return out.sort((p, q) => p.j - q.j);
  }, [fits, boxW, n, pad, w, rows, usual]);
  const line = useMemo(() => [...ghosts.filter((g) => g.j < 0), ...rows.map((q, j) => ({ j, n: q.n })), ...ghosts.filter((g) => g.j >= n)].filter((q) => q.n), [ghosts, rows, n]);
  const avg = (k) => line.map((q, m) => `${m ? 'L' : 'M'}${X(q.j) - (m ? 0 : w / 2)},${TY(q.n[k])}${m === line.length - 1 ? `L${X(q.j) + w / 2},${TY(q.n[k])}` : ''}`).join('');
  const months = useMemo(() => {
    const out = [];
    rows.forEach((q, j) => { if (!j || q.day.slice(0, 7) !== rows[j - 1].day.slice(0, 7)) out.push({ j, name: wd(q.day, { month: 'long' }), n: 1 }); else out[out.length - 1].n += 1; });
    return out;
  }, [rows]);

  return (
    <div className={`lw-dstrip${small ? ' is-small' : ''}`}>
      <div className="lw-dstrip-read" aria-live="polite">
        <div className="lw-dstrip-day"><b>{wd(r.day, { weekday: 'long' })}</b><span>{wd(r.day, { day: 'numeric', month: 'long' })}{r.partial ? ', so far' : ''}</span></div>
        <div className="lw-dstrip-num"><em>High</em><b>{r.tmax == null ? '–' : `${Math.round(U.temp(r.tmax))}°`}</b>{r.n && <small>usual {Math.round(U.temp(r.n.hi))}°</small>}</div>
        <div className="lw-dstrip-num"><em>Low</em><b>{r.tmin == null ? '–' : `${Math.round(U.temp(r.tmin))}°`}</b>{r.n && <small>usual {Math.round(U.temp(r.n.lo))}°</small>}</div>
        <div className="lw-dstrip-num is-rain"><em>Rain</em><b>{r.rain == null ? '–' : rainText(r.rain, U)}</b><small>{U.precipUnit}</small></div>
      </div>
      <div className="lw-dstrip-frame">
        <div ref={box} className={`lw-dstrip-scroll${fits ? ' is-fit' : ''}`} onScroll={read} onPointerDown={down} onPointerMove={move} onPointerLeave={() => setOver(null)}
          onClick={click} onKeyDown={keys} tabIndex={0} role="slider" aria-label={label} aria-valuemin={1} aria-valuemax={n} aria-valuenow={i + 1} aria-valuetext={`${wd(r.day, { weekday: 'long', day: 'numeric', month: 'long' })}`}>
          {boxW > 0 && (
            <div style={{ position: 'relative', width, height: H }}>
              {!fits && rows.map((q, j) => <i key={q.day} className="lw-dstrip-snap" style={{ left: X(j) }} />)}
              <svg width={width} height={H} aria-hidden="true">
                <rect className="lw-dstrip-on" x={X(i) - w / 2 + 1} y={2} width={Math.max(4, w - 2)} height={H - 4} rx={Math.min(10, w / 3)} />
                {months.length > 1 && months.map((m) => (m.j ? <line key={m.j} className="lw-dstrip-mline" x1={X(m.j) - w / 2} x2={X(m.j) - w / 2} y1={6} y2={H - 4} /> : null))}
                <path className="lw-dstrip-avg" d={avg('hi')} />
                <path className="lw-dstrip-avg is-lo" d={avg('lo')} />
                {rows.map((q, j) => {
                  const x = X(j), has = q.tmax != null && q.tmin != null, d = Number(q.day.slice(8));
                  const y1 = has ? TY(q.tmax) : 0, y2 = has ? TY(q.tmin) : 0;
                  return (
                    <g key={q.day} opacity={q.partial ? 0.72 : 1}>
                      {has && <rect x={x - bar / 2} y={y1} width={bar} height={Math.max(bar, y2 - y1)} rx={bar / 2} fill={`url(#lw-t-${Math.round(q.tmin)}-${Math.round(q.tmax)})`} />}
                      {has && !small && <text x={x} y={y1 - 6} className="lw-dstrip-hi">{Math.round(U.temp(q.tmax))}°</text>}
                      {has && !small && <text x={x} y={Math.max(y2, y1 + bar) + 13} className="lw-dstrip-lo">{Math.round(U.temp(q.tmin))}°</text>}
                      {(q.rain ?? 0) >= 0.1 && <rect x={x - bar / 2} y={R_TOP + R_H - RH(q.rain)} width={bar} height={Math.max(2, RH(q.rain))} rx={Math.min(3, bar / 3)} fill={RAIN} />}
                      {(q.rain ?? 0) >= 0.1 && !small && <text x={x} y={R_TOP + R_H - RH(q.rain) - 5} className="lw-dstrip-mm">{rainText(q.rain, U)}</text>}
                      {!small && <text x={x} y={H - 19} className="lw-dstrip-wd">{wd(q.day, { weekday: 'narrow' })}</text>}
                      {(!small || d === 1 || d % 5 === 0) && <text x={x} y={H - 5} className={`lw-dstrip-d${j === i ? ' is-on' : ''}`}>{d}</text>}
                    </g>
                  );
                })}
                {ghosts.map((g) => {
                  const d = Number(g.day.slice(8)), x = X(g.j);
                  return x > 0 && x < width ? (
                    <g key={g.day} className="lw-dstrip-ghost">
                      {!small && <text x={x} y={H - 19} className="lw-dstrip-wd">{wd(g.day, { weekday: 'narrow' })}</text>}
                      {(!small || d === 1 || d % 5 === 0) && <text x={x} y={H - 5} className="lw-dstrip-d">{d}</text>}
                    </g>
                  ) : null;
                })}
                <line className="lw-dstrip-base" x1={0} x2={width} y1={R_TOP + R_H + 0.5} y2={R_TOP + R_H + 0.5} />
                {months.length > 1 && months.map((m) => <text key={m.j} x={X(m.j) - w / 2 + 6} y={H - 19} className="lw-dstrip-month">{m.name}</text>)}
                <defs>
                  {[...new Set(rows.filter((q) => q.tmax != null && q.tmin != null).map((q) => `${Math.round(q.tmin)}|${Math.round(q.tmax)}`))].map((k) => {
                    const [a, b] = k.split('|').map(Number);
                    return <linearGradient key={k} id={`lw-t-${a}-${b}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={tempColour(b)} /><stop offset="1" stopColor={tempColour(a)} /></linearGradient>;
                  })}
                </defs>
              </svg>
            </div>
          )}
        </div>
        {!fits && boxW > 0 && (
          <>
            <button type="button" className="lw-dstrip-go is-l" onClick={() => slideTo(at - (small ? 30 : 7))} disabled={at === 0} aria-label={small ? 'A month back' : 'A week back'}><ChevronLeft size={18} /></button>
            <button type="button" className="lw-dstrip-go is-r" onClick={() => slideTo(at + (small ? 30 : 7))} disabled={at >= n - 1} aria-label={small ? 'A month on' : 'A week on'}><ChevronRight size={18} /></button>
          </>
        )}
      </div>
    </div>
  );
}
