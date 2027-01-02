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
   - the layers are a drop-down menu (LocationCharts.jsx LayerMenu).

   30 Dec 2026, made anew (the user: "Make the card when pressing on a day much much better"): the day's own sky moves over the head of it, with
   its name, its weather and its high and low; under it the days with their weather, the parts of the day side by side (glance/DayDetails.jsx),
   the graph, the sun and the moon. A press on a part shows that part's sky. */
import { useImmersive } from '@/components/app/immersive';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X, ChevronLeft, ChevronRight, Umbrella, Wind } from 'lucide-react';
import { useUnits } from '@/components/useUnits';
import Scene from '@/components/location/scene/Scene';
import { DaySky, DaySnow, DaySource, DaySure, DayWarnings, PartsTable, partsOf } from '@/components/location/glance/DayDetails';
import WxIcon from '@/components/location/WxIcon';
import LocationCharts from '@/components/location/LocationCharts';
import { fallText, inPart } from '@/lib/location/fall';
import { atClock, condLabel, dayLead, longDay } from '@/lib/ukvLocation';

const PHONE = '(max-width: 640px)';

export default function DayView({ model, day, onDay, onClose, T, layer = null, moves = true, event = null, warnings = [], onWarning }) {
  useImmersive(); // the phone's tab bar steps away meanwhile
  const U = useUnits();
  /* yesterday first, from what was observed (9 Dec 2026, the user: "also show the day before with observed data") */
  const days = model.pastDay ? [model.pastDay, ...model.days] : model.days;
  const i = days.findIndex((d) => d.day === day);
  const d = days[i];
  const [own, setOwn] = useState(layer || 'overview');
  useEffect(() => { if (layer) setOwn(layer); }, [layer]);
  const [part, setPart] = useState(null);                              // the part of the day whose sky is shown
  useEffect(() => { setPart(null); }, [day]);
  const od = d && !d.past ? model.outlook?.days?.find((x) => x.day === d.day) || null : null;
  const parts = useMemo(() => (d ? partsOf(model, d) : []), [model, d]);
  const seen = parts.find((x) => x.name === part) || null;
  /* its sky: at one o'clock, or half way through the part that was pressed */
  const sky = useMemo(() => {
    if (!d) return null;
    const l = dayLead(model, d), at = seen ? (seen.from + seen.to) / 2 : l.isDay ? atClock(d.day, 13) : atClock(d.day, 21), p = seen?.p || od?.[l.isDay ? 'dayPart' : 'nightPart'];
    const h = [...(d.hours || [])].filter((x) => x.tcc != null).sort((a, b) => Math.abs(a.t - at) - Math.abs(b.t - at))[0];
    return { cond: seen ? seen.p.cond : l.cond, at, cloud: h?.tcc ?? 60, high: h?.hcc, wind: p?.wind ?? h?.wind ?? 8, wdir: p?.wdir ?? h?.wdir ?? 240, rate: 0, snow: 0, vis: 20, lying: h?.snowLying ?? h?.snowDepth ?? 0 };
  }, [model, d, od, seen]);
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

  const lead = dayLead(model, d), { isDay, hi, lo } = lead;
  const deg = (c) => (c == null ? '—' : `${Math.round(T(c))}°`);

  /* the day's rain and strongest gust, as the ten-day list has them */
  const chance = d.past ? null : od?.pRain ?? d.pRain ?? null, rain = d.past ? d.hours.reduce((q, h) => q + (h.precip ?? 0), 0) : od?.rain ?? d.rain ?? 0;
  const main = parts.map((x) => x.p).filter((p) => p.rain >= 0.1).sort((a, b) => b.rain - a.rain)[0], all = (k) => parts.reduce((s, x) => s + (x.p[k] ?? 0), 0);
  const fell = inPart({ ...(od ?? { fallKind: main?.fallKind, snow: all('snow'), cm: all('cm') }), cond: main?.cond, rain });
  const gusts = parts.map((x) => x.p.gust).filter((x) => x != null), gust = gusts.length ? Math.max(...gusts) : null;

  /* on a phone: drag the handle or the header down to put the sheet away */
  const settle = (el) => { el.style.transition = 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)'; };
  const drag = {
    down: (e) => {
      const el = sheetRef.current;
      if (!el || !window.matchMedia?.(PHONE).matches || (e.pointerType === 'mouse' && e.button !== 0)) return;
      if (e.target.closest('button, a') || !e.target.closest('.lx-dc-hero')) return;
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
      swipe.current = e.touches.length === 1 && !e.target.closest?.('.lw-pick-list, .lw-psheet-wrap, .lw-dv-strip')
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
        <div className="lx-dc-hero">
          <Scene weather={sky} t={sky.at} lat={model.lat} lon={model.lon} moves={moves} horizon={0.8} />
          <div className="lw-sh-grab" aria-hidden="true"><i /></div>
          <button type="button" className="lw-icon-btn lx-dc-x" onClick={onClose} aria-label="Close"><X size={18} /></button>
          <div className="lx-dc-lead">
            <h3>{longDay(d.day)}</h3>
            <p>{seen ? <><b>{seen.name}</b><span>{condLabel(seen.p.cond, seen.isDay, seen.p.windy)}</span></> : <>{d.past && <b>Observed</b>}<span>{lead.cond ? condLabel(lead.cond, isDay, lead.windy) : ''}</span></>}</p>
          </div>
          <div className="lx-dc-temps"><strong>{deg(hi)}</strong><span>{deg(lo)}</span></div>
          <div className="lx-dc-chips">
            {(chance != null || rain >= 0.1) && <span><Umbrella size={14} />{[chance != null ? `${Math.round(chance)}%` : null, rain >= 0.1 ? fallText(fell, U) : null].filter(Boolean).join(' · ')}</span>}
            {gust != null && <span><Wind size={14} />{`gusts ${U.fmtWind(gust)}`}</span>}
          </div>
        </div>
        <div className="lw-dv-days lx-dc-days" role="group" aria-label="Day">
          <button type="button" className="lw-icon-btn" disabled={i <= 0} onClick={() => step(-1)} aria-label="The day before"><ChevronLeft size={16} /></button>
          <div className="lw-dv-strip" ref={stripRef}>
            {days.map((x) => {
              const l = dayLead(model, x);
              return (
                /* the weekday for today as well, lit: "Today" in French or German is too long a word for a pill */
                <button key={x.day} type="button" className={`lw-dv-day${x.label === 'Today' ? ' is-today' : ''}${x.past ? ' is-past' : ''}`} aria-pressed={x.day === day} title={longDay(x.day)} onClick={() => go(x.day)}>
                  <span>{short(x.day)}</span><b>{Number(x.day.slice(8))}</b>{l.cond && <WxIcon cond={l.cond} day={l.isDay} windy={l.windy} size={24} title={condLabel(l.cond, l.isDay, l.windy)} />}
                </button>
              );
            })}
          </div>
          <button type="button" className="lw-icon-btn" disabled={i >= days.length - 1} onClick={() => step(1)} aria-label="The day after"><ChevronRight size={16} /></button>
        </div>
        <div className="lw-sh-body lx-dc-body" ref={bodyRef}>
          <div className="lx-dc-top">{!d.past && <DayWarnings day={d.day} warnings={warnings} onWarning={onWarning} />}{!d.past && <DaySnow d={d} od={od} event={event} />}</div>
          <div className="lx-dc-box lx-dc-table"><PartsTable parts={parts} chosen={part} onChoose={setPart} noSnow={!!event?.snow && event.day === d.day} /></div>
          <div className="lx-dc-box lx-dc-graph"><h4>Hour by hour</h4><LocationCharts model={model} day={day} bare layer={own} onLayer={setOwn} /></div>
          <DaySure od={od} />
          <DaySky model={model} d={d} od={od} />
          <DaySource d={d} od={od} />
        </div>
      </div>
    </div>
  );
}
