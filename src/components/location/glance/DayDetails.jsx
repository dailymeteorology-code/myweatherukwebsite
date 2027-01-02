/* A day in the day card (30 Dec 2026, the user: "Make the card when pressing on a day much much better"): its parts side by side in one
   table, each measure a row, so that the whole day is read at a glance; then its warnings, its sun and moon, and how sure it is.

   The parts are those of the date, midnight to midnight, as the day's high and low and the graph are; today has what is left of it and the
   night after. Where the forecast comes in steps too long for them (the ensembles' days), the Day and the Night as the ten-day list has them.
   Yesterday is told from what was observed. A press on a part shows its sky over the card. */
import React from 'react';
import { ArrowDown, Droplets, Eye, Snowflake, Thermometer, Waves, Umbrella, Wind, Zap } from 'lucide-react';
import { useUnits } from '@/components/useUnits';
import WxIcon from '@/components/location/WxIcon';
import { SunArc } from '@/components/location/LocationTiles';
import MoonPicture from '@/components/location/scene/MoonPicture';
import { severityFill, severityInk, warningIcon, warningName } from '@/components/location/LocationWarnings';
import { eventIn } from '@/lib/location/event';
import { cmText, snowRiskLevel } from '@/lib/frostKey';
import { fallen, inPart } from '@/lib/location/fall';
import { atClock, compass, condLabel, hhmm, moonPhase, nextDay, partSeen, sourceName, sunElevation, sunTimes, thunderRisk, ukDay, uvWord, visWord, weatherBetween } from '@/lib/ukvLocation';

const HOUR = 36e5;
const pct = (p) => (p == null ? '—' : p < 1 ? '<1%' : `${Math.round(p)}%`);
const KINDS = { snow: ['Snow', '#f3a6e4'], sleet: ['Sleet', '#5fe0d4'], mix: ['Rain and snow', '#f3a6e4'], ice: ['Freezing rain', '#ffb066'], hail: ['Hail', '#dfe8f2'] };

/** the parts of a day that the forecast tells apart: [{ name, from, to, p }] */
export function partsOf(model, d, nowMs = Date.now()) {
  const at = (h) => atClock(d.day, h), after = (h) => atClock(nextDay(d.day), h), od = d.past ? null : model.outlook?.days?.find((x) => x.day === d.day);
  const four = [['Night', at(0), at(6)], ['Morning', at(6), at(12)], ['Afternoon', at(12), at(18)], ['Evening', at(18), after(0)]];
  const of = (list) => list.map(([name, from, to, p]) => ({ name, from, to, p, isDay: sunElevation((from + to) / 2, model.lat, model.lon) > -0.833 }));
  if (od && !od.likely) {
    const spans = od.isToday ? [...four.filter(([, , to]) => to > nowMs + HOUR / 2), ['Overnight', after(0), after(6)]] : four;
    const got = spans.map(([name, from, to]) => { const cut = od.isToday && from < nowMs - HOUR; return [name, cut ? nowMs : from, to, weatherBetween(model, cut ? nowMs - HOUR : from, to, nowMs), cut]; });
    if (got.every(([, , , p, cut]) => p && (cut || !p.partial))) return of(got);
  }
  if (od) return [['Day', od.dayPart], ['Night', od.nightPart]].filter(([, p]) => p).map(([name, p]) => ({ name, from: p.from, to: p.to, p, isDay: name === 'Day' }));
  return of(four.map(([name, from, to]) => [name, from, to, partSeen(d.hours, from, to)]).filter(([, , , p]) => p));
}

const warningHours = (w, day) => {
  const s = w.startMs && ukDay(w.startMs) === day ? hhmm(w.startMs) : null, e = w.endMs && ukDay(w.endMs - 1) === day ? hhmm(w.endMs) : null;
  return s && e ? `${s}–${e}` : s ? `from ${s}` : e ? `until ${e}` : 'all day';
};

export function DayWarnings({ day, warnings, onWarning }) {
  const ws = warnings.filter((w) => (!w.startMs || ukDay(w.startMs) <= day) && (!w.endMs || ukDay(w.endMs - 1) >= day));
  return ws.map((w) => {
    const Icon = warningIcon(w.type);
    return (
      <button key={w.id} type="button" className="lx-dc-warn" onClick={() => onWarning(w.id)} style={{ '--sev': severityFill(w.severity) }}>
        <i style={{ background: severityFill(w.severity), color: severityInk(w.severity) }}><Icon size={16} strokeWidth={2.3} /></i><b>{warningName(w)}</b><span>{warningHours(w, day)}</span>
      </button>
    );
  });
}

/* the snow that can settle that day: the event Snow Watch follows where it touches the day, else MWUK FROST's */
export function DaySnow({ d, od, event }) {
  const ev = eventIn(event, atClock(d.day, 0), atClock(nextDay(d.day), 0)), lv = !ev && snowRiskLevel(od?.frost?.risk);
  if (ev) return <div className="lx-dc-snow"><Snowflake size={18} /><p><b>{ev.title}</b><span>{ev.more}</span></p><em>SNOW WATCH</em></div>;
  if (lv) return <div className="lx-dc-snow"><Snowflake size={18} style={{ color: lv.colour }} /><p><b>{`${lv.name} snow risk`}</b><span>{cmText(od.frost.cm)}</span></p><em>MWUK FROST</em></div>;
  return null;
}

export function PartsTable({ parts, chosen, onChoose, noSnow, nowMs = Date.now() }) {
  const U = useUnits(), T = (c) => (c == null ? '—' : `${Math.round(U.temp(c))}°`), any = (f) => parts.some(({ p }) => f(p));
  const row = (Icon, label, cell, by = null) => (
    <tr key={label}><th scope="row"><Icon size={15} aria-hidden="true" /><span>{label}</span>{by && <small>{by}</small>}</th>{parts.map((x) => <td key={x.name} className={chosen === x.name ? 'is-on' : undefined}>{cell(x.p, x)}</td>)}</tr>
  );
  return (
    <table className={`lx-dc-parts is-${parts.length}`}>
      <thead><tr>
        <td />
        {parts.map((x) => (
          <th key={x.name} scope="col" className={chosen === x.name ? 'is-on' : undefined}>
            <button type="button" aria-pressed={chosen === x.name} onClick={() => onChoose(chosen === x.name ? null : x.name)}>
              <b>{x.name}</b><small>{x.from <= nowMs && x.to > nowMs ? `now–${hhmm(x.to)}` : `${hhmm(x.from)}–${hhmm(x.to)}`}</small>
              <WxIcon cond={x.p.cond} day={x.isDay} windy={x.p.windy} size={40} title={condLabel(x.p.cond, x.isDay, x.p.windy)} />
              <strong>{T(x.p.hi)}</strong>{T(x.p.lo) !== T(x.p.hi) && <span>{T(x.p.lo)}</span>}
            </button>
          </th>
        ))}
      </tr></thead>
      <tbody>
        {any((p) => p.pRain != null || p.rain >= 0.1) && row(Umbrella, any((p) => p.rain >= 0.1 && ['snow', 'sleet', 'mix'].includes(p.fallKind)) ? 'Rain or snow' : 'Rain', (p) => {
          const kind = p.rain >= 0.1 ? KINDS[p.fallKind] : null;
          return <>{p.pRain != null && <b>{pct(p.pRain)}</b>}{p.rain < 0.1 ? <small>Dry</small> : p.fallKind === 'mix' ? <><small>{fallen({ mm: p.rain - (p.snow ?? 0) }, U).join(' ')}</small><small>{fallen({ ...inPart(p), kind: 'snow' }, U).join(' ')}</small></> : <small>{fallen(inPart(p), U).join(' ')}</small>}{kind && <small className="lx-dc-kind" style={{ color: kind[1] }}>{kind[0]}</small>}</>;
        })}
        {!noSnow && any((p) => p.frost && (p.frost.chance >= 5 || p.frost.cm >= 0.2)) && row(Snowflake, 'Snow chance', (p) => <b>{pct(p.frost?.chance)}</b>, 'MWUK FROST')}
        {any((p) => thunderRisk(p.thunder)) && row(Zap, 'Thunder', (p) => { const ts = thunderRisk(p.thunder); return ts ? <><b style={{ color: ts.colour }}>{pct(p.thunder.p)}</b><small>{ts.word}</small></> : <small>—</small>; }, 'TCM NOVA')}
        {row(Wind, 'Wind', (p) => (p.wind == null ? '—' : <><b className="lx-dc-wind">{p.wdir != null && <ArrowDown size={12} strokeWidth={2.8} style={{ transform: `rotate(${p.wdir}deg)` }} aria-label={compass(p.wdir)} />}{U.fmtWind(p.wind)}</b></>))}
        {any((p) => p.gust != null) && row(Waves, 'Gusts', (p) => <b className={p.gust >= 45 ? 'is-strong' : undefined}>{p.gust == null ? '—' : U.fmtWind(p.gust)}</b>)}
        {row(Thermometer, 'Feels like', (p, x) => <b>{T(x.isDay ? p.feelsHi : p.feelsLo)}</b>)}
        {any((p) => p.rh != null) && row(Droplets, 'Humidity', (p) => <b>{p.rh == null ? '—' : `${Math.round(p.rh)}%`}</b>)}
        {any((p) => p.vis != null && p.vis < 10) && row(Eye, 'Visibility', (p) => (p.vis == null ? '—' : <small className="is-word">{visWord(p.vis)}</small>))}
      </tbody>
    </table>
  );
}

/* where the high and the low most likely fall, a week and more ahead */
export function DaySure({ od }) {
  const U = useUnits(), r = od?.likely;
  if (!r) return null;
  const T = (c) => Math.round(U.temp(c));
  return (
    <div className="lx-dc-box lx-dc-sure">
      <h4>Less certain this far ahead</h4>
      <p><span>High</span><b>{`${T(r.hi[0])}° to ${T(r.hi[1])}°`}</b></p>
      <p><span>Low</span><b>{`${T(r.lo[0])}° to ${T(r.lo[1])}°`}</b></p>
    </div>
  );
}

export function DaySky({ model, d, od, nowMs = Date.now() }) {
  const sun = od?.sun || d.sun || sunTimes(d.day, model.lat, model.lon), moon = od?.moon || moonPhase(atClock(d.day, 23)), uvi = od?.dayPart?.uvi ?? d.uvi ?? null;
  const long = sun.rise && sun.set ? Math.round((sun.set - sun.rise) / 6e4) : null;
  return (
    <div className="lx-dc-box lx-dc-sky">
      {sun.rise && sun.set && (
        <div className="lx-dc-sun"><SunArc rise={sun.rise} set={sun.set} now={d.isToday ? nowMs : (sun.rise + sun.set) / 2} />
          <p><span>Sunrise</span><b>{hhmm(sun.rise)}</b></p><p><span>Sunset</span><b>{hhmm(sun.set)}</b></p><small>{`${Math.floor(long / 60)} h ${long % 60} min of daylight`}</small></div>
      )}
      <div className="lx-dc-moon"><MoonPicture t={atClock(d.day, 23)} lat={model.lat} lon={model.lon} size={88} style={{ margin: '0 auto 6px' }} /><b>{moon.name}</b></div>
      {uvi != null && <div className="lx-dc-uv"><span>UV index</span><strong>{Math.round(uvi)}</strong><b>{uvWord(uvi)}</b></div>}
    </div>
  );
}

export function DaySource({ d, od }) {
  const said = d.past ? 'Observed' : od ? od.models.map(sourceName).join(' + ') : null, part = od ? od.partial : d.partial;
  return said || part ? <p className="lx-dc-src">{said && <span>{said}</span>}{part && <span> · part of the day</span>}</p> : null;
}
