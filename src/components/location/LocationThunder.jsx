/* The thunderstorm risk at the place, hour by hour, from MyWeatherUK's own TCM NOVA model
   (server/novaPoint.js): its Hyper-Short nowcast for the next few hours, then its Main Run.

   A bar per hour for the next two days: as high as the chance of lightning within 25 miles in the
   three hours round its time, and in the colour of the risk level (Low to High: lib/stormRisk.js, the
   levels of the TCM NOVA maps, where the upper ones are for severe storms). Then each day's, at any
   time of it, and the source said plainly: NOVA's, not the Met Office's. */
import React, { useRef, useState } from 'react';
import { CloudLightning, Info, Zap } from 'lucide-react';
import { clockZone, THUNDER_LEVELS, thunderOver, thunderRisk, riskOfThunder, hhmm, hourOf, ukDay, dayLabel } from '@/lib/ukvLocation';

const runHour = (iso) => (iso ? `${String(new Date(iso).getUTCHours()).padStart(2, '0')}Z` : '');
const pct = (p) => (p < 1 ? '<1%' : `${Math.round(p)}%`);
/* "16:00", "16:00 tomorrow", "16:00 Sat" */
const when = (t) => {
  const label = dayLabel(ukDay(t));
  return label === 'Today' ? hhmm(t) : `${hhmm(t)} ${label === 'Tomorrow' ? 'tomorrow' : label}`;
};

/** One sentence for the next 24 hours. k: the server's `nova.day` (thunderOver). */
function headline(hs, k) {
  const next = hs.filter((h) => h.t <= Date.now() + 24 * 3600e3);
  if (!next.length) return '';
  const peak = thunderOver(next, k), lv = thunderRisk(peak);
  if (!lv) return 'No thunderstorms expected in the next 24 hours.';
  /* the spell round the likeliest hour: a small risk hours before or after it, with a gap between, is not part of it */
  const i = next.findIndex((h) => h.t === peak.t);
  let a = i, b = i;
  while (a > 0 && thunderRisk(next[a - 1])) a--;
  while (b < next.length - 1 && thunderRisk(next[b + 1])) b++;
  const from = next[a], to = next[b];
  /* "A slight risk of thunderstorms (16%) from about 10:00 to 14:00 tomorrow, mainly around 12:00.": the day said once */
  const sameDay = ukDay(from.t) === ukDay(to.t);
  const span = from.t === to.t ? `around ${when(peak.t)}`
    : sameDay ? `from about ${hhmm(from.t)} to ${when(to.t)}` : `from about ${when(from.t)} to ${when(to.t)}`;
  const peakAt = sameDay ? hhmm(peak.t) : when(peak.t);
  return `${riskOfThunder(lv)} (${pct(peak.p)}) ${span}${from.t === to.t || lv.key === 'TSTM' ? '' : `, mainly around ${peakAt}`}.`;
}

export default function LocationThunder({ model }) {
  const nova = model.nova;
  const [hover, setHover] = useState(null);
  const [info, setInfo] = useState(false);
  const barsRef = useRef(null);
  if (!nova?.hours?.length) return null;
  const start = Math.floor(Date.now() / 3600e3) * 3600e3;
  const hs = nova.hours.filter((h) => h.t >= start).slice(0, 48);
  if (!hs.length) return null;
  const top = Math.max(20, ...hs.map((h) => h.p * 1.15));               // the scale, in per cent
  const step = top <= 24 ? 5 : top <= 48 ? 10 : 25, guides = [1, 2, 3, 4].map((k) => k * step).filter((v) => v < top * 0.97);
  /* each day as the list of the days has it, its night with it ("Today: low, tomorrow: marginal" stood here, today marginal and tomorrow
     nothing there: these were counted from midnight to midnight) */
  const byDay = (model.outlook?.days ? model.outlook.days.map((d) => ({ day: d.day, label: d.label, risk: d.thunder })) : model.days.map((d) => ({ day: d.day, label: d.label, risk: d.thunderPeak }))).filter((d) => d.risk);
  /* nothing in sight: only the sentence, as the snow card does (22 Dec 2026, the user: "have the Thunderstorm outlook
     show the same as the snow risk outlook ... if there is no risk") */
  const ahead = nova.hours.filter((h) => h.t >= start);
  if (!ahead.some(thunderRisk) && !byDay.some((d) => thunderRisk(d.risk))) {
    const days = Math.max(1, Math.round((ahead[ahead.length - 1].t - start) / 864e5));
    return (
      <div className="lw-glass lw-card lw-thunder">
        <div className="lw-title">
          <CloudLightning />Thunderstorm risk
          <span className="lw-nova-badge" title="MyWeatherUK's own thunderstorm model"><Zap size={11} strokeWidth={2.6} />TCM NOVA</span>
        </div>
        <p className="lw-summary lw-psum">{days > 1 ? `No thunderstorms expected in the next ${['', '', 'two', 'three', 'four', 'five', 'six', 'seven'][days] || days} days.` : 'No thunderstorms expected in the next 24 hours.'}</p>
      </div>
    );
  }
  const pick = (e) => {
    const r = barsRef.current?.getBoundingClientRect();
    if (r) setHover(Math.max(0, Math.min(hs.length - 1, Math.floor(((e.clientX - r.left) / r.width) * hs.length))));
  };
  const hh = hover != null ? hs[hover] : null;
  const hlv = thunderRisk(hh);

  return (
    <div className="lw-glass lw-card lw-thunder">
      <div className="lw-title">
        <CloudLightning />Thunderstorm risk
        <span className="lw-nova-badge" title="MyWeatherUK's own thunderstorm model"><Zap size={11} strokeWidth={2.6} />TCM NOVA</span>
      </div>
      <p className="lw-summary lw-psum">{headline(hs, nova.day)}</p>
      <div className="lw-pchart lw-tchart" onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setHover(null)}
        role="img" aria-label={`Thunderstorm risk each hour for the next ${hs.length} hours, from TCM NOVA. ${headline(hs, nova.day)}`}>
        {guides.map((v) => (
          <React.Fragment key={v}>
            <i className="lw-pguide" style={{ bottom: `${(v / top) * 100}%` }} />
            <span className="lw-pband" style={{ bottom: `${(v / top) * 100}%` }}>{v}%</span>
          </React.Fragment>
        ))}
        <div className="lw-pbars lw-tbars" ref={barsRef}>
          {hs.map((h, k) => {
            const lv = thunderRisk(h);
            const newDay = k > 0 && hourOf(h.t) === 0;
            return (
              <i key={h.t} className={`${lv ? '' : 'is-dry'}${hover === k ? ' is-on' : ''}${newDay ? ' is-day' : ''}`}
                style={{ height: `${Math.max(lv ? 4 : 1.5, (h.p / top) * 100)}%`, ...(lv ? { background: `linear-gradient(180deg, ${lv.colour}, ${lv.colour}aa)` } : {}) }} />
            );
          })}
          {hover != null && <b className="lw-pcursor" style={{ left: `${((hover + 0.5) / hs.length) * 100}%` }} />}
        </div>
      </div>
      <div className="lw-paxis lw-taxis">
        {hs.map((h, k) => (k % 6 === 0 ? (
          <span key={h.t} style={{ left: `${((k + 0.5) / hs.length) * 100}%` }}>
            {k === 0 ? 'Now' : hourOf(h.t) === 0 ? new Date(h.t).toLocaleDateString('en-GB', { weekday: 'short', timeZone: clockZone() }) : String(hourOf(h.t)).padStart(2, '0')}
          </span>
        ) : null))}
      </div>
      <p className="lw-pnote">
        {hh ? <><b>{when(hh.t)}</b> · {pct(hh.p)} chance of lightning within 25 miles{hh.s >= 1.5 ? `, ${pct(hh.s)} of severe storms` : ''}{hlv ? ` · ${hlv.word} risk` : ''} · {hh.src === 'hyper' ? 'Hyper-Short nowcast' : hh.src === 'blend' ? 'nowcast handing over to the Main Run' : 'Main Run'}</>
          : 'The chance of lightning within 25 miles, in the three hours round each time.'}
      </p>
      {byDay.length > 1 && (
        <div className="lw-tdays" aria-label="The chance of lightning within 25 miles, each day">
          {byDay.map((d) => {
            const lv = thunderRisk(d.risk);
            return (
              <span key={d.day} className="lw-day-fact" style={lv ? { boxShadow: `inset 0 0 0 1.5px ${lv.colour}` } : undefined}>
                <b>{d.label}</b>{lv ? <><i style={{ background: lv.colour }} />{lv.word} · {pct(d.risk.p)}</> : 'No risk'}
              </span>
            );
          })}
        </div>
      )}
      <div className="lw-tlegend">
        {THUNDER_LEVELS.map((l) => <span key={l.key}><i style={{ background: l.colour }} />{l.word}</span>)}
        <button type="button" className="lw-tinfo" onClick={() => setInfo((v) => !v)} aria-expanded={info} aria-label="What the risk levels mean"><Info size={14} strokeWidth={2.4} /></button>
      </div>
      {info && (
        <div className="lw-tmeans">
          <dl>{THUNDER_LEVELS.map((l) => <div key={l.key}><dt><i style={{ background: l.colour }} />{l.word}</dt><dd>{l.means}</dd></div>)}</dl>
          <p>Severe storms bring hail of 2 cm or more, damaging gusts or a tornado. Lightning alone, however likely, is never more than a slight risk.</p>
        </div>
      )}
    </div>
  );
}
