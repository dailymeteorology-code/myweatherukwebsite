/* The day view (Location Weather, 3 Dec 2026, the user: "pressing onto the day cards to show an hourly or 3
   hourly forecast, with them sliding their fingers or mouse, with them being able to select different data
   layers, with the normal being the weather symbols up top with the temperature in a smooth graph below it.
   So that means the detailed forecast is moved to the day overview").

   Opened by pressing a day in the 7-day forecast. One day at a time: the layers as chips (Overview first),
   the chart for the layer, read by sliding a finger or the mouse along it (LocationCharts.jsx draws it), and
   under it what the day card used to unfold: the Day and Night panels, warnings, sunrise and sunset
   (`children`, from the page). The arrows and the left and right keys step through the days; the layer stays
   as the day changes. A wide sheet on a computer; on a phone a sheet from the bottom that drags down to close.

   4 Dec 2026 (the user: "make it a drop down menu to select the variable, make it so the person can swipe left or
   right to the next day, fix the day pills as they are being cut off"):
   - the days are a strip that shows them all at once, each a small pill of its weekday and date (they were wide
     chips in a row that ran off the side, the one at the edge cut in half); with more days than fit, the strip
     scrolls and keeps the day on show in the middle;
   - a swipe left goes to the next day and a swipe right to the day before, anywhere on the sheet. On the chart a
     slow slide still reads the values (that is what a finger on it is for); a quick flick turns the day;
   - the layers are a drop-down menu (LocationCharts.jsx LayerMenu). */
import React, { useEffect, useRef, useState } from 'react';
import { X, ChevronLeft, ChevronRight } from 'lucide-react';
import WxIcon from '@/components/location/WxIcon';
import LocationCharts from '@/components/location/LocationCharts';
import { condLabel, longDay } from '@/lib/ukvLocation';

const PHONE = '(max-width: 640px)';

export default function DayView({ model, day, onDay, onClose, T, layer = null, children }) {
  /* yesterday first, from what was observed (9 Dec 2026, the user: "also show the day before with observed data") */
  const days = model.pastDay ? [model.pastDay, ...model.days] : model.days;
  const i = days.findIndex((d) => d.day === day);
  const d = days[i];
  const [own, setOwn] = useState(layer || 'overview');
  useEffect(() => { if (layer) setOwn(layer); }, [layer]);
  const sheetRef = useRef(null), dragRef = useRef(null);
  const bodyRef = useRef(null), stripRef = useRef(null), turn = useRef(0), swipe = useRef(null);
  /* to a day: the new one comes in from the side it lies on */
  const go = (key) => {
    const j = days.findIndex((x) => x.day === key);
    if (j < 0 || j === i) return;
    turn.current = j > i ? 1 : -1;
    onDay(key);
  };
  const step = (by) => { const x = days[i + by]; if (x) go(x.day); };
  useEffect(() => {
    const by = turn.current;
    turn.current = 0;
    stripRef.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ inline: 'center', block: 'nearest' });
    const el = bodyRef.current;
    if (!el || !by || !el.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    el.animate([{ opacity: 0, transform: `translateX(${by * 40}px)` }, { opacity: 1, transform: 'none' }], { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  }, [day]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      /* the chart keeps the arrow keys for itself while it has the focus */
      else if (e.target?.closest?.('.lw-chart')) return;
      else if (e.key === 'ArrowLeft' && i > 0) step(-1);
      else if (e.key === 'ArrowRight' && i >= 0 && i < days.length - 1) step(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i, days, onClose, onDay]);
  if (!d) return null;

  /* the outlook's day, where there is one: its Day part leads, as on the day card */
  const od = model.outlook?.days?.find((x) => x.day === day) || null;
  const lead = od ? (od.dayPart || od.nightPart) : d;
  const isDay = od ? !!od.dayPart : true;
  const hi = od?.hi ?? d.hi, lo = od?.lo ?? d.lo;
  const deg = (c) => (c == null ? '—' : `${Math.round(T(c))}°`);

  /* on a phone: drag the handle or the header down to put the sheet away */
  const settle = (el) => { el.style.transition = 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)'; };
  const drag = {
    down: (e) => {
      const el = sheetRef.current;
      if (!el || !window.matchMedia?.(PHONE).matches || (e.pointerType === 'mouse' && e.button !== 0)) return;
      if (e.target.closest('button, a') || !e.target.closest('.lw-sh-grab, .lw-sh-head')) return;
      dragRef.current = { id: e.pointerId, y0: e.clientY, t0: performance.now(), dy: 0 };
      try { el.setPointerCapture(e.pointerId); } catch { /* fine without */ }
      el.style.animation = 'none';
      el.style.transition = 'none';
    },
    move: (e) => {
      const g = dragRef.current;
      if (!g || e.pointerId !== g.id || !sheetRef.current) return;
      g.dy = Math.max(0, e.clientY - g.y0);
      sheetRef.current.style.transform = `translateY(${g.dy}px)`;
    },
    up: (e) => {
      const g = dragRef.current, el = sheetRef.current;
      if (!g || e.pointerId !== g.id || !el) return;
      dragRef.current = null;
      const speed = g.dy / Math.max(1, performance.now() - g.t0);
      settle(el);
      if (g.dy > Math.min(110, el.offsetHeight * 0.3) || (g.dy > 24 && speed > 0.5)) {
        el.style.transform = `translateY(${el.offsetHeight + 24}px)`;
        setTimeout(onClose, 200);
      } else el.style.transform = '';
    },
    cancel: () => { const el = sheetRef.current; dragRef.current = null; if (el) { settle(el); el.style.transform = ''; } },
  };

  /* a swipe sideways: one finger, mostly level, 56 px or more; on the chart only a flick (a slide reads it) */
  const touch = {
    start: (e) => {
      const t = e.touches[0];
      swipe.current = e.touches.length === 1 && !e.target.closest?.('.lw-pick-list, .lw-psheet-wrap')
        ? { x: t.clientX, y: t.clientY, t0: performance.now(), chart: !!e.target.closest?.('.lw-chart') } : null;
    },
    end: (e) => {
      const s = swipe.current, t = e.changedTouches?.[0];
      swipe.current = null;
      if (!s || !t || dragRef.current) return;
      const dx = t.clientX - s.x, dy = t.clientY - s.y;
      if (Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 1.8) return;
      if (s.chart && performance.now() - s.t0 > 320) return;
      step(dx < 0 ? 1 : -1);
    },
  };
  const short = (key) => new Date(`${key}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });

  return (
    /* touches stay in the sheet: the site's pull-to-refresh would take a drag down as a reload */
    <div className="lw-sh-wrap" onClick={onClose}
      onTouchStart={(e) => e.stopPropagation()} onTouchMove={(e) => e.stopPropagation()} onTouchEnd={(e) => e.stopPropagation()}>
      <div ref={sheetRef} className="lw-sh lw-glass lw-dayview" role="dialog" aria-modal="true" aria-label={`The forecast for ${longDay(d.day)}`}
        onClick={(e) => e.stopPropagation()} onTouchStart={touch.start} onTouchEnd={touch.end}
        onPointerDown={drag.down} onPointerMove={drag.move} onPointerUp={drag.up} onPointerCancel={drag.cancel}>
        <div className="lw-sh-grab" aria-hidden="true"><i /></div>
        <div className="lw-sh-head">
          {lead?.cond && <WxIcon cond={lead.cond} day={isDay} windy={lead.windy} size={44} title={condLabel(lead.cond, isDay, lead.windy)} />}
          <div className="lw-sh-when">
            <b>{longDay(d.day)}</b>
            <span>{d.past ? `Observed${lead?.cond ? ` · ${condLabel(lead.cond, isDay, lead.windy)}` : ''}` : lead?.cond ? condLabel(lead.cond, isDay, lead.windy) : ''}</span>
          </div>
          <div className="lw-sh-temp lw-dv-temp">{deg(hi)}<small>Low {deg(lo)}</small></div>
          <button type="button" className="lw-icon-btn" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        <div className="lw-sh-nav lw-dv-days" role="group" aria-label="Day">
          <button type="button" className="lw-icon-btn" disabled={i <= 0} onClick={() => step(-1)} aria-label="The day before"><ChevronLeft size={16} /></button>
          <div className="lw-dv-strip" ref={stripRef}>
            {days.map((x) => (
              /* the weekday for today as well, lit: "Today" in French or German is too long a word for a pill */
              <button key={x.day} type="button" className={`lw-dv-day${x.label === 'Today' ? ' is-today' : ''}${x.past ? ' is-past' : ''}`} aria-pressed={x.day === day} title={longDay(x.day)} onClick={() => go(x.day)}>
                <span>{short(x.day)}</span><b>{Number(x.day.slice(8))}</b>
              </button>
            ))}
          </div>
          <button type="button" className="lw-icon-btn" disabled={i >= days.length - 1} onClick={() => step(1)} aria-label="The day after"><ChevronRight size={16} /></button>
        </div>
        <div className="lw-sh-body lw-dv-body" ref={bodyRef}>
          <LocationCharts model={model} day={day} bare layer={own} onLayer={setOwn} />
          {children}
        </div>
      </div>
    </div>
  );
}
