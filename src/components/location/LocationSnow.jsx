/* The snow risk at the place for the next ten days, from MyWeatherUK's own snow model, MWUK FROST
   (server/tcmFrost.js): every forecast of eleven models and ensembles brought down to 2 km and
   blended, run every six hours.

   A bar for each period (three hours for five days, then six), as tall as the chance of snow
   falling in it and coloured by the snow risk of the 24 hours to its end; then each day: its risk,
   the snow expected and the chance of a centimetre or more. Amounts are the new snow that settles
   in the day. Out of the snow season, with no snow anywhere in sight, the card stays away. */
import React, { useState } from 'react';
import { Snowflake } from 'lucide-react';
import { atClock, hhmm, ukDay, dayLabel } from '@/lib/ukvLocation';
import { SNOW_RISK_LEVELS, aChance, snowRiskLevel, cmText } from '@/lib/frostKey';
import { eventSay } from '@/lib/location/event';
import RiskSlider, { likeliest } from '@/components/location/RiskSlider';

const H = 3600e3;
const runHour = (iso) => (iso ? `${String(new Date(iso).getUTCHours()).padStart(2, '0')}Z` : '');
const pct = (p) => (p < 1 ? '<1%' : `${Math.round(p)}%`);
/* "Today", "Tomorrow", "Sat", and the date as well from a week out, where weekdays repeat */
function dayName(day, today) {
  const ahead = Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 864e5);
  const l = dayLabel(day, today);
  return ahead >= 6 ? `${l} ${Number(day.slice(8))}` : l;
}
/* "today", "tomorrow", "on Sunday", and "on Thursday 19th"-style from a week out, said in full */
const onDay = (day, today) => {
  const l = dayName(day, today);
  if (l === 'Today' || l === 'Tomorrow') return l.toLowerCase();
  const d = Number(day.slice(8));
  const th = d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th';
  const wd = new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
  return /\d/.test(l) ? `on ${wd} ${d}${th}` : `on ${wd}`;
};

/** One sentence for the ten days. */
function headline(days, today) {
  if (!days.length) return '';
  const worst = days.reduce((a, b) => (b.risk > a.risk || (b.risk === a.risk && b.p1 > a.p1) ? b : a));
  if (worst.risk >= 1) {
    const lv = snowRiskLevel(worst.risk);
    const others = days.filter((d) => d.risk >= 1 && d !== worst).length;
    const amount = worst.p1 >= 10 ? `${aChance(pct(worst.p1))} chance of 1 cm or more` : `${aChance(pct(worst.p0))} chance of a dusting`;
    const big = worst.p5 >= 10 ? `, ${pct(worst.p5)} of 5 cm` : '';
    const expect = worst.cm >= 0.2 ? ` (${cmText(worst.cm)} expected)` : '';
    return `A ${lv.name.toLowerCase()} risk of snow ${onDay(worst.date, today)}: ${amount}${big}${expect}.${others ? ` ${others === 1 ? 'One other day has' : `${others} other days have`} a risk too.` : ''}`;
  }
  const any = days.reduce((a, b) => (b.p0 > a.p0 ? b : a));
  return any.p0 >= 5 ? `Little chance of snow: at most ${pct(any.p0)} for a dusting ${onDay(any.date, today)}.` : 'No snow expected in the next ten days.';
}

export default function LocationSnow({ model }) {
  const fr = model.frost;
  const [picked, setPicked] = useState(null);                 // the end of the period the marker was put on; before that, the likeliest
  if (!fr?.steps?.length) return null;
  const now = Date.now(), today = ukDay(now);
  const run0 = Date.parse(fr.run);
  /* each period: from the step before (or the run's start) to its own time */
  const periods = fr.steps.map((s, k) => ({ ...s, t: Date.parse(s.valid), t0: k ? Date.parse(fr.steps[k - 1].valid) : run0 }))
    .filter((p) => p.t > now);
  const days = (fr.days || []).filter((d) => d.date >= today);
  const signal = days.some((d) => d.risk >= 1 || d.p0 >= 5) || periods.some((p) => p.chance >= 5);
  const month = Number(today.slice(5, 7));
  if (!periods.length || (!signal && month >= 5 && month <= 9)) return null;

  const t0 = Math.max(periods[0].t0, now), t1 = periods[periods.length - 1].t, span = t1 - t0;
  const top = Math.max(30, ...periods.map((p) => p.chance * 1.12));
  const at = Math.max(0, periods.findIndex((p) => p.t === picked) + 1 || likeliest(periods.map((p) => p.chance)) + 1) - 1;
  const hp = periods[at], hlv = snowRiskLevel(hp.risk);
  const x = (t) => (Math.min(Math.max(t, t0), t1) - t0) / span;
  /* a day's chip goes to its likeliest period */
  const peakOf = (day) => { const inDay = periods.filter((p) => ukDay((Math.max(p.t0, t0) + p.t) / 2) === day); return inDay.length ? inDay[likeliest(inDay.map((p) => p.chance))].t : null; };
  const ticks = [];
  for (let d = ukDay(t0 + 12 * H); ; ) {
    const at = atClock(d, 0);                                 // the place's midnight
    if (at > t1) break;
    if (at > t0 + 2 * H) ticks.push({ at, label: dayName(d, today) });
    d = new Date(Date.parse(`${d}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);
  }
  /* while Snow Watch follows a low, its finer numbers lead: one place never has two chances for the same snow */
  const ev = eventSay(model.event), head = ev?.snow && ev.day ? `${ev.title}${ev.days ? '' : ` ${onDay(ev.day, today)}`}. ${ev.more}, by Snow Watch.` : headline(days, today);

  return (
    <div className="lw-glass lw-card lw-snow">
      <div className="lw-title">
        <Snowflake />Snow risk
        <span className="lw-frost-badge" title="MyWeatherUK's own snow model"><Snowflake size={11} strokeWidth={2.6} />MWUK FROST</span>
      </div>
      <p className="lw-summary lw-psum">{head}</p>
      {signal && (
        <>
          <RiskSlider at={at} onAt={(k) => setPicked(periods[k].t)} top={top} guides={[25, 50, 75].filter((v) => v < top)}
            label={`The chance of snow falling here in each period for the next ten days, from MWUK FROST. ${head}`}
            bars={periods.map((p) => {
              const lv = snowRiskLevel(p.risk);
              return { key: p.lead, from: x(p.t0), to: x(p.t), p: p.chance, dry: p.chance < 1,
                colour: lv ? `linear-gradient(180deg, ${lv.colour}, ${lv.colour}99)` : p.chance >= 1 ? 'linear-gradient(180deg, #ffffff, #c9dbef)' : null };
            })}
            lines={ticks.map((d) => x(d.at))}
            ticks={[...(ticks.length && x(ticks[0].at) < 0.09 ? [] : [{ x: 0, label: 'Now' }]), ...ticks.flatMap((d, k) => (d.at + 12 * H > t1 ? [] : [{ x: x(d.at + 12 * H), label: d.label, odd: k % 2 }]))]}
            read={{ when: `${dayName(ukDay(hp.t0 + 60e3), today)} ${hhmm(Math.max(hp.t0, run0))}–${hhmm(hp.t)}`, value: pct(hp.chance), what: 'chance of snow falling',
              level: hlv && { word: `${hlv.name} risk`, colour: hlv.colour }, more: hp.acc_cm >= 0.2 ? `${cmText(hp.acc_cm)} expected by then` : '' }} />
        </>
      )}
      {days.length > 0 && signal && (
        <div className="lw-tdays lw-sdays" aria-label="Each day's snow">
          {days.map((d) => {
            const lv = snowRiskLevel(d.risk);
            const tip = `${dayName(d.date, today)}: ${lv ? `${lv.name} risk. ` : ''}${cmText(d.cm)} expected; chance of a dusting ${pct(d.p0)}, 1 cm ${pct(d.p1)}, 5 cm ${pct(d.p5)}, 10 cm ${pct(d.p10)}`;
            const peak = peakOf(d.date), Chip = peak == null ? 'span' : 'button', here = ukDay((Math.max(hp.t0, t0) + hp.t) / 2) === d.date;
            return (
              <Chip key={d.date} {...(peak == null ? {} : { type: 'button', onClick: () => setPicked(peak) })} className={`lw-day-fact${here ? ' is-here' : ''}`} title={tip} style={lv ? { boxShadow: `inset 0 0 0 1.5px ${lv.colour}` } : undefined}>
                <b>{dayName(d.date, today)}</b>
                {lv ? <><i style={{ background: lv.colour }} />{lv.name}{d.cm >= 0.2 ? ` · ${cmText(d.cm)}` : ''}</> : d.p0 >= 5 ? `${pct(d.p0)} chance` : 'None'}
              </Chip>
            );
          })}
        </div>
      )}
      {signal && (
        <div className="lw-tlegend">
          {[...SNOW_RISK_LEVELS].reverse().map((l) => <span key={l.level} title={`${l.rule} in 24 hours`}><i style={{ background: l.colour }} />{l.name}: {l.rule}</span>)}
        </div>
      )}
    </div>
  );
}
