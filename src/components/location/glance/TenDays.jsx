/* The days, one line each (30 Dec 2026): the day, its sky, the whole 24 hours of it as one coloured strip (sunshine gold, cloud grey, night
   blue; what falls rises from the foot in its own colour, higher the harder it falls), its chance of rain, its low and its high. All of
   them stand on one phone screen under the 24 hours. A press opens the day. */
import React, { useMemo } from 'react';
import { Snowflake, Zap } from 'lucide-react';
import WxIcon from '@/components/location/WxIcon';
import { severityFill, warningName } from '@/components/location/LocationWarnings';
import { condLabel, dayWords, hourOf, isWet, onward, PRECIP_KINDS, rateOf, thunderRisk, ukDay, bandOf } from '@/lib/ukvLocation';
import { snowRiskLevel } from '@/lib/frostKey';
import { css, hex, mix } from '../scene/look';

const WEEKDAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' });
const GOLD = hex('#f7c04d'), CLOUD = hex('#7d8da3'), NIGHT = hex('#22355c'), DULL = hex('#46536b'), MURK = hex('#a9a7b8');
const skyOf = (h) => css(h.cond === 'fog' || h.cond === 'mist' ? mix(MURK, NIGHT, h.isDay ? 0 : 0.5) : h.isDay ? mix(GOLD, CLOUD, Math.max(0, Math.min(1, ((h.tcc ?? 60) - 15) / 70))) : mix(NIGHT, DULL, (h.tcc ?? 60) / 100));

/** the pieces of a day's strip: from and to as shares of the day */
export function piecesOf(full, day) {
  const out = [];
  full.forEach((h0, i) => {
    const h = onward(h0), n = full[i + 1], to = n ? n.t : h.t + 36e5;
    if (ukDay(h.t) !== day && ukDay(to - 1) !== day) return;
    const len = (to - h.t) / 864e5, startDay = ukDay(h.t) === day, minute = (hourOf(h.t) + (new Date(h.t).getMinutes() / 60)) / 24;
    const a = startDay ? minute : minute - 1, b = Math.min(1, a + len);
    if (b > 0 && a < 1) out.push({ a: Math.max(0, a), b, h, wet: isWet(h.cond) });
  });
  return out;
}
function Strip({ pieces, now }) {
  return (
    <svg className="lx-strip" viewBox="0 0 240 16" preserveAspectRatio="none" aria-hidden="true">
      <rect width="240" height="16" fill="#fff" opacity="0.06" />
      {pieces.map(({ a, b, h, wet }) => {
        const c = PRECIP_KINDS[h.kind] || PRECIP_KINDS.rain, tall = wet ? [7, 7, 11, 16][bandOf(rateOf(h))] : 0;
        return <React.Fragment key={h.t}><rect x={a * 240} width={(b - a) * 240 + 0.4} height="16" fill={wet ? css(h.isDay ? CLOUD : DULL) : skyOf(h)} />{wet && <rect x={a * 240} width={(b - a) * 240 + 0.4} y={16 - tall} height={tall} fill={c.bottom} />}</React.Fragment>;
      })}
      {now != null && <rect x={now * 240 - 1} width="2" height="16" fill="#fff" />}
    </svg>
  );
}

export default function TenDays({ model, T, selected, onDay, warnings = [] }) {
  const days = model.outlook?.days?.length ? model.outlook.days : model.days.filter((d) => d.hi != null);
  const strips = useMemo(() => days.map((d) => piecesOf(model.full, d.day)), [model, days]);
  if (!days.length) return null;
  const nowAt = (hourOf(Date.now()) + new Date().getMinutes() / 60) / 24;
  return (
    <section id="lw-card-days" className="lx-sec lx-days" aria-label={`${days.length}-day forecast`}>
      <div className="lx-dayhead" aria-hidden="true"><h2>{`${days.length} days`}</h2><span /><span className="lx-ticks"><i>00</i><i>06</i><i>12</i><i>18</i><i>24</i></span><span>Rain</span><span>Low</span><span>High</span></div>
      {days.map((d, i) => {
        const lead = d.dayPart || d.nightPart || d, day = !!d.dayPart || !d.nightPart, snowLevel = snowRiskLevel(d.frost?.risk), snowy = !!snowLevel || (d.frost?.p0 ?? 0) >= 20;
        const storm = thunderRisk(d.thunder), stormy = storm && storm.key !== 'TSTM', w = warnings.find((q) => (!q.startMs || ukDay(q.startMs) <= d.day) && (!q.endMs || (q.endMs > Date.now() && ukDay(q.endMs - 1) >= d.day)));
        const lo = d.lo ?? d.hi, hi = d.hi ?? d.lo, rain = d.pRain, deg = (c) => (c == null ? '' : `${Math.round(T(c))}°`);
        return (
          <button key={d.day} type="button" className={`lx-day${d.day === selected ? ' is-on' : ''}${d.likely ? ' is-far' : ''}`} onClick={() => onDay(d.day)} aria-haspopup="dialog"
            aria-label={`${d.label} ${d.date || ''}: ${d.dayPart || d.nightPart ? dayWords(d) : condLabel(lead.cond, day)}, ${rain != null ? `${rain}% chance of rain, ` : ''}high ${deg(hi)}, low ${deg(lo)}${w ? `, ${warningName(w)}` : ''}`}>
            <span className="lx-day-name">{w && <i style={{ background: severityFill(w.severity) }} />}{d.isToday ? 'Today' : WEEKDAY.format(new Date(`${d.day}T12:00:00Z`))}<small>{String(d.date || '').split(' ')[0]}</small></span>
            <WxIcon cond={lead.cond} day={day} windy={lead.windy} size={27} />
            <Strip pieces={strips[i]} now={d.isToday ? nowAt : null} />
            <span className={`lx-day-rain${(rain ?? 0) >= 40 ? ' is-wet' : ''}`}>{snowy ? <Snowflake size={11} strokeWidth={2.6} style={{ color: '#f0b6ee' }} /> : stormy ? <Zap size={11} fill="currentColor" style={{ color: storm.colour }} /> : null}{rain == null ? '' : `${rain}%`}</span>
            <span className="lx-day-lo">{deg(lo)}</span><span className="lx-day-hi">{deg(hi)}</span>
          </button>
        );
      })}
    </section>
  );
}
