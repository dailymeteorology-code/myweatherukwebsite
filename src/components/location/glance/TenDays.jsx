/* The days (30 Dec 2026, the user: "On the daily forecast just have the day, the weather that day and have the temp and the temp range bar"):
   one line each with nothing else on it. The bars share one scale, so that a warm day stands to the right of a cold one; further ahead
   the pale part is where most of the forecasts have the high and the low. A press opens the day (DayView.jsx). */
import React from 'react';
import { CalendarDays, ChevronRight } from 'lucide-react';
import WxIcon from '@/components/location/WxIcon';
import { tempColour } from '@/components/location/LocationCharts';
import { severityFill, warningName } from '@/components/location/LocationWarnings';
import { condLabel, dayWords, ukDay } from '@/lib/ukvLocation';

const WEEKDAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' });
/** the warning in force on a day, if there is one */
export const warningOn = (warnings, day) => warnings.find((q) => (!q.startMs || ukDay(q.startMs) <= day) && (!q.endMs || (q.endMs > Date.now() && ukDay(q.endMs - 1) >= day)));

export default function TenDays({ model, T, selected, onDay, warnings = [] }) {
  const days = model.outlook?.days?.length ? model.outlook.days : model.days.filter((d) => d.hi != null);
  if (!days.length) return null;
  const all = days.flatMap((d) => [d.lo, d.hi, d.likely?.lo[0], d.likely?.hi[1]]).filter((v) => v != null);
  const from = Math.min(...all), span = Math.max(1, Math.max(...all) - from), at = (v) => ((v - from) / span) * 100;
  const deg = (c) => (c == null ? '' : `${Math.round(T(c))}°`), now = model.now?.t2;
  return (
    <section id="lw-card-days" className="lw-glass lw-card lx-days" aria-label={`${days.length}-day forecast`}>
      <div className="lw-title"><CalendarDays />{`${days.length}-day forecast`}</div>
      {days.map((d) => {
        const lead = d.dayPart || d.nightPart || d, day = !!d.dayPart || !d.nightPart, w = warningOn(warnings, d.day);
        const lo = d.lo ?? d.hi, hi = d.hi ?? d.lo, words = d.dayPart || d.nightPart ? dayWords(d) : condLabel(lead.cond, day);
        const bar = (a, b) => ({ left: `${at(a)}%`, width: `${Math.max(3, at(b) - at(a))}%`, background: `linear-gradient(90deg, ${tempColour(a)}, ${tempColour(b)})` });
        return (
          <button key={d.day} type="button" className={`lx-day${d.day === selected ? ' is-on' : ''}`} onClick={() => onDay(d.day)} aria-haspopup="dialog"
            aria-label={`${d.label} ${d.date || ''}: ${words}, high ${deg(hi)}, low ${deg(lo)}${w ? `, ${warningName(w)}` : ''}`}>
            <span className="lx-day-name">{w && <i style={{ background: severityFill(w.severity) }} />}{d.isToday ? 'Today' : WEEKDAY.format(new Date(`${d.day}T12:00:00Z`))}<small>{String(d.date || '').split(' ')[0]}</small></span>
            <WxIcon cond={lead.cond} day={day} windy={lead.windy} size={32} />
            <span className="lx-day-say">{condLabel(lead.cond, day, lead.windy)}</span>
            <span className="lx-day-lo">{deg(lo)}</span>
            <span className="lx-bar">
              {d.likely && <i className="is-likely" style={bar(d.likely.lo[0], d.likely.hi[1])} />}
              {lo != null && <i style={bar(lo, hi)} />}
              {d.isToday && now != null && <em style={{ left: `${Math.min(100, Math.max(0, at(now)))}%` }} />}
            </span>
            <span className="lx-day-hi">{deg(hi)}</span>
            <ChevronRight className="lx-day-go" size={16} />
          </button>
        );
      })}
    </section>
  );
}
