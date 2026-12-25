/* The times of a storm run, under its map on a computer (24 December 2026, the user: "introduce a hour-cast for the model so you can
   see each individual hour and for the first 12 hours of the outlook have a 30 minute cast").

   A bar for every map there is, as high and of the colour of the risk that names it (`level`, the server's novaLevels.js: one that
   covers some ground, as a day's does), so the row shows at a glance when the storms are due. A press on a bar shows that time, a press
   on a day's name the whole of that day. Every bar is as wide as the next: the half hours of the first twelve get as much room as the
   hours after them.

   HourRow({ frames, index, whole, onTime, onDay }): frames in order, each { valid, level, stats }; index: the one on show; whole: the
   date of the day that is on show instead ('2026-12-25'), or null. Without onDay the days are named at their midnights alone, for a page
   that has them as tabs of its own. span: [first, last] of the times that are put together, and onSpan(first, last): then a drag along
   the row picks them. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RISKS } from '@/lib/stormRisk';
import './hour-row.css';

const TZ = 'Europe/London';
const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: TZ });
const CLOCK = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const NAMES = [new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }), new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' }),
  new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short' })];

/** The level that names a time: 0 (none) to 6. (A run without them, from the archive or an older server: that of its highest value.) */
export const levelOfTime = (f) => f.level ?? Math.min(RISKS.length, Math.floor((f.stats?.risk?.max || 0) + 1e-6));
/** The times as a row needs them: { t, day, clock ('18:30'), hour (0-23, of a full one), level }. */
export const timesOf = (frames) => frames.map((f) => {
  const d = new Date(f.valid), clock = CLOCK.format(d), [h, m] = clock.split(':').map(Number);
  return { t: d.getTime(), day: DAY.format(d), clock, hour: m === 0 ? h : null, level: levelOfTime(f) };
});
/** Which of the times have their hour written under them: the full hours of the finest of these steps that leaves `room` between two. */
export function labelled(times, width, room = 24) {
  const one = width / Math.max(1, times.length);
  for (const step of [1, 2, 3, 6, 12, 24]) {
    const at = times.flatMap((x, i) => (x.hour != null && x.hour % step === 0 ? [i] : []));
    /* the first hours may be finer than those after them: closest is what counts */
    if (at.every((i, k) => !k || (i - at[k - 1]) * one >= room)) return at;
  }
  return [];
}

function useWidth(ref) {
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

export function HourRow({ frames, index, whole = null, onTime, onDay = null, span = null, onSpan = null }) {
  const el = useRef(null), held = useRef(null), [over, setOver] = useState(null), [pull, setPull] = useState(null), width = useWidth(el);
  const times = useMemo(() => timesOf(frames), [frames]), n = times.length;
  const ticks = useMemo(() => labelled(times, width), [times, width]);
  const days = useMemo(() => {
    const out = [];
    times.forEach((x, i) => { const d = out[out.length - 1]; if (d?.key === x.day) d.n += 1; else out.push({ key: x.day, first: i, n: 1, t: x.t }); });
    return out;
  }, [times]);
  if (!n) return null;
  const at = (x) => { const r = el.current.getBoundingClientRect(); return Math.max(0, Math.min(n - 1, Math.floor(((x - r.left) / r.width) * n))); };
  const words = (i) => { const l = times[i].level; return l >= 1 ? `${RISKS[l - 1].word} risk` : 'No risk'; };
  const i = Math.max(0, Math.min(n - 1, index)), told = over ?? (whole || !onDay ? null : i);
  /* pull: where a drag for a span began and is now; it counts once it is let go */
  const some = whole || span, now = pull ? [Math.min(...pull), Math.max(...pull)] : span, inside = (k) => (now ? k >= now[0] && k <= now[1] : whole === times[k].day);
  const press = (k) => (onSpan ? setPull([k, k]) : onTime(k)), drag = (k) => { if (onSpan) setPull((p) => p && [p[0], k]); else if (k !== i) onTime(k); };
  const letGo = () => { held.current = null; if (pull) { onSpan(...now); setPull(null); } };
  return (
    <div className="hr">
      <div ref={el} className={`hr-row${some ? ' is-day' : ''}`} role="slider" tabIndex={0} aria-label="Forecast time" aria-valuemin={0} aria-valuemax={n - 1} aria-valuenow={i}
        aria-valuetext={`${NAMES[0].format(times[i].t)}, ${times[i].clock}: ${words(i)}`}
        onPointerDown={(e) => { if (e.button) return; held.current = e.pointerId; try { el.current.setPointerCapture(e.pointerId); } catch { /* fine */ } press(at(e.clientX)); }}
        onPointerMove={(e) => { const k = at(e.clientX); if (k !== over) { setOver(k); if (held.current === e.pointerId) drag(k); } }}
        onPointerUp={letGo} onPointerCancel={() => { held.current = null; setOver(null); setPull(null); }} onPointerLeave={() => setOver(null)}
        onKeyDown={(e) => {
          const k = { ArrowLeft: i - 1, ArrowDown: i - 1, ArrowRight: i + 1, ArrowUp: i + 1, Home: 0, End: n - 1 }[e.key];
          if (k != null && !onSpan) { e.preventDefault(); onTime(Math.max(0, Math.min(n - 1, k))); }
        }}>
        {times.map((x, k) => (
          <span key={x.t} className={`hr-time${k === i && !some ? ' is-on' : ''}${inside(k) ? ' is-in' : ''}${k && x.day !== times[k - 1].day ? ' is-new' : ''}`}>
            <i style={x.level >= 1 ? { height: `${22 + x.level * 13}%`, background: RISKS[x.level - 1].colour } : undefined} />
          </span>
        ))}
        {told != null && (
          <span className="hr-tip" style={{ left: `clamp(46px, ${((told + 0.5) / n) * 100}%, calc(100% - 46px))` }}><b>{times[told].clock}</b><span>{words(told)}</span></span>
        )}
      </div>
      <div className="hr-ticks" aria-hidden="true">
        {ticks.map((k) => { const day = !onDay && times[k].hour === 0; return <span key={k} className={k === i && !some ? 'is-on' : day ? 'is-day' : ''} style={{ left: `${((k + 0.5) / n) * 100}%` }}>{day ? NAMES[2].format(times[k].t) : times[k].clock.slice(0, 2)}</span>; })}
      </div>
      {onDay && <div className="hr-days">
        {days.map((d) => {
          const room = (width * d.n) / n, name = NAMES[room > 175 ? 0 : room > 84 ? 1 : 2].format(d.t);
          return <button key={d.key} type="button" aria-pressed={whole === d.key} className={whole === d.key ? 'is-on' : ''} style={{ flex: `${d.n} 1 0` }} title="Show the whole day" onClick={() => onDay(d.key)}>{room > 30 ? name : ''}</button>;
        })}
      </div>}
    </div>
  );
}
