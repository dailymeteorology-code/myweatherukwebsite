/* Model Data's timeline, as the STRATA graphics show time (UiDays: a story-style progress bar of the
   days). The run's span is cut into days (hours for the live last few hours, months for a long
   observed record), each with its name over one slim line; what is behind the time on show is filled,
   and the dot is the end of that line. A tick marks every step (faint while it is still loading). A
   press or drag anywhere picks the nearest step, with the time it lands on above; while dragging, the
   dot is under the mouse or finger itself and settles on the step when let go (2 Jan 2027). */
import React, { useMemo, useRef, useState } from 'react';
import { dateWords, dateTimeWords, timeWords } from '@/lib/dateFmt';

const LONDON = 'Europe/London';
/* kept formatters (lib/dateFmt): a 5-day run is 480 quarter hours to sort into days, and a new
   formatter for each took ~150 ms as the page first loaded */
const dayKey = (ms) => dateWords(ms, 'en-CA', { timeZone: LONDON });
const hourKey = (ms) => dateTimeWords(ms, 'en-GB', { timeZone: LONDON, day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
const monthKey = (ms) => dateWords(ms, 'en-GB', { timeZone: LONDON, year: 'numeric', month: '2-digit' });

/* the pieces of [t0, t1]: where each London day (hour, month) starts and ends, and its label */
function segments(t0, t1, unit) {
  const out = [];
  const key = unit === 'hour' ? hourKey : unit === 'month' ? monthKey : dayKey;
  const label = unit === 'hour'
    ? (ms) => timeWords(ms, 'en-GB', { timeZone: LONDON, hour: '2-digit', minute: '2-digit' })
    : unit === 'month'
      ? (ms) => dateWords(ms, 'en-GB', { timeZone: LONDON, month: 'short' })
      : (ms) => dateWords(ms, 'en-GB', { timeZone: LONDON, weekday: 'short', day: 'numeric' });
  const stepMs = unit === 'hour' ? 15 * 60e3 : unit === 'month' ? 6 * 3600e3 : 15 * 60e3;
  let a = t0, k = key(t0);
  for (let t = t0 + stepMs; t <= t1 + stepMs; t += stepMs) {
    const tt = Math.min(t, t1);
    const kk = key(tt);
    if (kk !== k || t >= t1) {
      const b = t >= t1 && kk === k ? t1 : tt;
      out.push({ a, b, label: label(a + 1), key: k });
      a = b; k = kk;
      if (t >= t1) break;
    }
  }
  return out.filter((s) => s.b > s.a);
}

/**
 * times:  each step's time (ms), in order;  idx: the step on show;  onPick(i);  loaded(i) -> bool
 * label:  ms -> words for the tip;  minor(i) -> bool: a step between two others (a radar picture worked out), with a smaller mark
 */
export default function Timeline({ times, idx, onPick, loaded, label, minor = null }) {
  const ref = useRef(null);
  const held = useRef(null);                                    // the bar's place and size when a drag began
  const [tip, setTip] = useState(null);
  const [drag, setDrag] = useState(false);
  const t0 = times[0], t1 = times[times.length - 1], span = Math.max(1, (t1 ?? 0) - (t0 ?? 0));
  const unit = span <= 30 * 3600e3 ? 'hour' : span <= 21 * 864e5 ? 'day' : 'month';
  const segs = useMemo(() => (times.length > 1 ? segments(t0, t1, unit) : []), [t0, t1, unit, times.length]);
  if (times.length < 2) return <div className="mdt" />;
  const pos = (t) => ((t - t0) / span) * 100;
  const cur = Math.min(idx, times.length - 1);
  const now = times[cur];
  /* Only a step that has loaded can be picked (15 Nov 2026, at the user's request: "restricted to the
     loaded parts"): pointing past them lands on the nearest one that has, so the map never goes blank
     under a drag. During a drag the bar is measured once, where the drag began: measured afresh at
     every move, a time beside it growing a character (T+99 to T+100) narrowed the bar under the
     finger, the same place became another step, its time another width, and the screen jittered. */
  const nearest = (clientX, r = held.current || ref.current.getBoundingClientRect()) => {
    const f = Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width))), t = t0 + f * span;
    let best = -1;
    for (let i = 0; i < times.length; i++) {
      if (loaded(i) && (best < 0 || Math.abs(times[i] - t) < Math.abs(times[best] - t))) best = i;
    }
    if (best < 0) best = cur;                                    // nothing has loaded yet: stay
    return { i: best, x: ((times[best] - t0) / span) * 100, at: f * 100 };
  };
  const down = (e) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    held.current = ref.current.getBoundingClientRect();
    setDrag(true);
    const n = nearest(e.clientX);
    if (n.i !== cur) onPick(n.i);
    setTip(n);
  };
  const move = (e) => {
    const n = nearest(e.clientX);
    if (drag && n.i !== cur) onPick(n.i);
    setTip((o) => (o && o.i === n.i && (!drag || o.at === n.at) ? o : n));
  };
  const up = () => { setDrag(false); held.current = null; };
  /* the arrow keys, Home and End also go only to loaded steps */
  const loadedFrom = (from, dir) => { for (let i = from; i >= 0 && i < times.length; i += dir) if (loaded(i)) return i; return null; };
  /* where the steps grow further apart (hourly to every 3 hours, 3 to 6): a mark on the bar there
     (15 Nov 2026, at the user's request), and the tip says how far apart the steps are past it. Not on a bar of days, where
     a longer step is only a day that is missing (Observed said "96h" there) */
  const changes = [];
  let every = times.length > 1 ? times[1] - times[0] : 0;
  for (let i = 1; every < 23 * 3600e3 && i + 1 < times.length; i++) {
    const g = times[i + 1] - times[i];
    if (g >= 3600e3 && g > every * 1.5 && (i + 2 >= times.length || times[i + 2] - times[i + 1] >= g * 0.9)) { changes.push({ t: times[i], h: Math.round(g / 3600e3) }); every = g; }
  }
  const everyAt = (i) => { let h = null; for (const c of changes) if (times[i] > c.t) h = c.h; return h; };
  const tipText = (i) => { const h = everyAt(i); return `${label(times[i])}${h ? ` · every ${h} h` : ''}`; };
  /* a day on or back: the loaded step nearest the same time a day away (the page's buttons and Shift+arrows) */
  const dayFrom = (dir) => {
    const want = now + dir * 864e5;
    let best = null;
    for (let i = 0; i < times.length; i++) {
      if (!loaded(i) || (dir > 0 ? times[i] <= now : times[i] >= now)) continue;
      if (best == null || Math.abs(times[i] - want) < Math.abs(times[best] - want)) best = i;
    }
    return best;
  };
  /* with little room a label is left out rather than squeezed: where the segments are narrower than a
     label (ten days in a phone's bar), every second or third one is labelled instead */
  const width = ref.current?.clientWidth || 600;
  const gap = 4;
  const need = unit === 'hour' ? 44 : unit === 'day' ? 60 : 40;     // a label's width, and air before the next
  const stride = Math.max(1, Math.ceil(need / Math.max(1, width / Math.max(1, segs.length))));
  /* the first piece is seldom a whole one (from 05:45, say): with too little room before the next label the labels begin one piece on */
  const first = stride > 1 && segs[stride] && (pos(segs[stride].a) / 100) * width < need - 4 ? 1 : 0;
  return (
    <div className={`mdt${drag ? ' is-drag' : ''}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      onPointerLeave={() => { if (!drag) setTip(null); }} role="slider" aria-label="Time" aria-valuemin={0} aria-valuemax={times.length - 1} aria-valuenow={idx}
      aria-valuetext={label(now)} tabIndex={0}
      onKeyDown={(e) => {
        // handled here only: the page's own arrow keys would otherwise take a second step
        const day = e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') ? (e.key === 'ArrowRight' ? 1 : -1)
          : e.key === 'PageDown' ? 1 : e.key === 'PageUp' ? -1 : 0;
        const dirs = day ? null : { ArrowLeft: [cur - 1, -1], ArrowRight: [cur + 1, 1], Home: [0, 1], End: [times.length - 1, -1] }[e.key];
        if (!dirs && !day) return;
        e.preventDefault(); e.stopPropagation();
        const go = day ? dayFrom(day) : loadedFrom(...dirs);
        if (go != null && go !== cur) onPick(go);
      }}>
      <div ref={ref} className="mdt-in">
        {segs.map((s, k) => {
          const left = pos(s.a), w = pos(s.b) - left, on = now >= s.a && (now < s.b || (k === segs.length - 1 && now <= s.b));
          const px = (w / 100) * width, x0 = (left / 100) * width;
          const labelled = (stride === 1 ? px >= need - 12 : k >= first && (k - first) % stride === 0) && x0 + need - 12 <= width;
          return (
            <React.Fragment key={s.key}>
              {k > 0 && px >= 3 && <i className="mdt-day" style={{ left: `${left}%` }} />}
              {labelled && <span className={`mdt-lab${on ? ' is-on' : ''}`} style={{ left: k ? `calc(${left}% + 5px)` : 0 }}>{s.label}</span>}
            </React.Fragment>
          );
        })}
        {times.length <= 240 && times.map((t, i) => (minor?.(i)
          ? ((t - times[i - 1]) / span) * width >= 3 && <i key={t} className="mdt-tick is-minor" style={{ left: `calc(${pos(t)}% - 0.5px)` }} />      // (left out where there is no room)
          : <i key={t} className={`mdt-tick${loaded(i) ? '' : ' is-wait'}`} style={{ left: `calc(${pos(t)}% - 1px)` }} />))}
        {changes.map((c) => (
          <span key={c.t} className="mdt-every" style={{ left: `${pos(c.t)}%` }} title={`Every ${c.h} hours from ${label(c.t)}`}><b>{c.h}h</b></span>
        ))}
        {/* one line from the start to the dot, and the dot is the end of it: they cannot come apart (2 Jan 2027) */}
        <div className="mdt-track" />
        <div className="mdt-run" style={{ width: `${drag && tip ? tip.at : pos(now)}%` }}><span className="mdt-head" /></div>
        {tip && <span className="mdt-tip" style={{ left: `${drag ? tip.at : tip.x}%` }}>{tipText(tip.i)}</span>}
      </div>
    </div>
  );
}
