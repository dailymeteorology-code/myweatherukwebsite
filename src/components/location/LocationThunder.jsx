/* The thunderstorm risk at the place, hour by hour, from MyWeatherUK's own TCM NOVA model
   (server/novaPoint.js): its Hyper-Short nowcast for the next few hours, then its Main Run.

   A bar per hour for as far as it goes (two days until 30 Dec 2026, when its days went on without bars): as high as the chance of lightning within 25 miles in the
   three hours round its time, and in the colour of the risk level (Low to High: lib/stormRisk.js, the
   levels of the TCM NOVA maps, where the upper ones are for severe storms). Then each day's, at any
   time of it, and the source said plainly: NOVA's, not the Met Office's. */
import React, { useState } from 'react';
import { CloudLightning, Info, Zap } from 'lucide-react';
import { clockZone, THUNDER_LEVELS, stormHours, thunderOver, thunderRisk, riskOfThunder, hhmm, hourOf, ukDay, dayLabel } from '@/lib/ukvLocation';
import RiskSlider, { likeliest } from '@/components/location/RiskSlider';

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
  const [picked, setPicked] = useState(null);                            // the time the marker was put on; before that, the likeliest hour
  const [info, setInfo] = useState(false);
  if (!nova?.hours?.length) return null;
  const ahead = stormHours(model), hs = ahead;
  if (!hs.length) return null;
  const top = Math.max(20, ...hs.map((h) => h.p * 1.15));               // the scale, in per cent
  const step = top <= 24 ? 5 : top <= 48 ? 10 : 25, guides = [1, 2, 3, 4].map((k) => k * step).filter((v) => v < top * 0.97);
  /* each day as the list of the days has it, its night with it ("Today: low, tomorrow: marginal" stood here, today marginal and tomorrow
     nothing there: these were counted from midnight to midnight) */
  const byDay = (model.outlook?.days ? model.outlook.days.map((d) => ({ day: d.day, label: d.label, risk: d.thunder })) : model.days.map((d) => ({ day: d.day, label: d.label, risk: d.thunderPeak }))).filter((d) => d.risk);
  /* nothing in sight: only the sentence, as the snow card does (22 Dec 2026, the user: "have the Thunderstorm outlook
     show the same as the snow risk outlook ... if there is no risk") */
  if (!ahead.some(thunderRisk) && !byDay.some((d) => thunderRisk(d.risk))) {
    const days = Math.max(1, Math.round((ahead[ahead.length - 1].t - ahead[0].t) / 864e5));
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
  const at = Math.max(0, hs.findIndex((h) => h.t === picked) + 1 || likeliest(hs.map((h) => h.p)) + 1) - 1;
  const hh = hs[at], hlv = thunderRisk(hh), n = hs.length;
  /* a day's chip goes to its likeliest hour, where the bars reach it */
  const peakOf = (day) => { const inDay = hs.filter((h) => ukDay(h.t) === day); return inDay.length ? inDay[likeliest(inDay.map((h) => h.p))].t : null; };

  /* past two days the names of the days, each at its midday; else the hours */
  const long = n > 54, name = (t) => new Date(t).toLocaleDateString('en-GB', { weekday: 'short', timeZone: clockZone() });
  const ticks = hs.flatMap((h, k) => {
    if (k === 0) return long && hs.slice(1, 9).some((x) => hourOf(x.t) === 0) ? [] : [{ x: 0, label: 'Now' }];
    if (long) return hourOf(h.t) === 12 && k > 6 ? [{ x: (k + 0.5) / n, label: name(h.t) }] : [];
    return k % 6 ? [] : [{ x: (k + 0.5) / n, label: hourOf(h.t) === 0 ? name(h.t) : String(hourOf(h.t)).padStart(2, '0') }];
  });

  return (
    <div className="lw-glass lw-card lw-thunder">
      <div className="lw-title">
        <CloudLightning />Thunderstorm risk
        <span className="lw-nova-badge" title="MyWeatherUK's own thunderstorm model"><Zap size={11} strokeWidth={2.6} />TCM NOVA</span>
      </div>
      <p className="lw-summary lw-psum">{headline(hs, nova.day)}</p>
      <RiskSlider at={at} onAt={(k) => setPicked(hs[k].t)} top={top} guides={guides}
        label={`Thunderstorm risk each hour for the next ${hs.length} hours, from TCM NOVA. ${headline(hs, nova.day)}`}
        bars={hs.map((h, k) => {
          const lv = thunderRisk(h);
          return { key: h.t, from: k / n, to: (k + 1) / n, p: h.p, dry: !lv, colour: lv ? `linear-gradient(180deg, ${lv.colour}, ${lv.colour}aa)` : null };
        })}
        lines={hs.flatMap((h, k) => (k > 0 && hourOf(h.t) === 0 ? [k / n] : []))}
        ticks={ticks}
        read={{ when: when(hh.t), value: pct(hh.p), what: 'chance of lightning within 25 miles', level: hlv && { word: `${hlv.word} risk`, colour: hlv.colour },
          more: hh.s >= 1.5 ? `${pct(hh.s)} chance of severe storms` : hh.src === 'hyper' ? 'from Hyper-Short' : hh.src === 'blend' ? 'from Hyper-Short, handing over to TCM NOVA' : 'from TCM NOVA' }} />
      <p className="lw-pnote">The chance of lightning within 25 miles, in the three hours round each time.</p>
      {byDay.length > 1 && (
        <div className="lw-tdays" aria-label="The chance of lightning within 25 miles, each day">
          {byDay.map((d) => {
            const lv = thunderRisk(d.risk), peak = peakOf(d.day), Chip = peak == null ? 'span' : 'button';
            return (
              <Chip key={d.day} {...(peak == null ? {} : { type: 'button', onClick: () => setPicked(peak) })} className={`lw-day-fact${ukDay(hh.t) === d.day ? ' is-here' : ''}`} style={lv ? { boxShadow: `inset 0 0 0 1.5px ${lv.colour}` } : undefined}>
                <b>{d.label}</b>{lv ? <><i style={{ background: lv.colour }} />{lv.word} · {pct(d.risk.p)}</> : 'No risk'}
              </Chip>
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
          <p>Severe storms bring hail of 0.8 inches or more, damaging gusts or a tornado. Lightning alone, however likely, is never more than a slight risk.</p>
        </div>
      )}
    </div>
  );
}
