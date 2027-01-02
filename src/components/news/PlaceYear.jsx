/* Your place in 2026: a look back at the year for any place in the UK, inside the News story of the year (2 Jan 2027, the user: "make it so on
   the article you just made, the person can search up their location, to get a custom look back at the year"). Shown by the story's id, after
   its first paragraphs (components/news/ArticleBody.jsx), so nothing in the story's text has to change for it.

   The figures: GET /api/climate/year (server/climate/year.js), from the site's own record of each day and the Met Office's monthly figures.
   Their words: lib/yearWords.js. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LocateFixed, Play } from 'lucide-react';
import { useUnits } from '@/components/useUnits';
import { dayLong, dayShort, monthName, notes, stoodOut, unitsFor, yearSaid } from '@/lib/yearWords';
import PlaceSearch from '@/components/wrapped/PlaceSearch';
import { heat } from '@/components/wrapped/shape';
import { READY, openWrapped } from '@/components/wrapped/when';
import { fetchYear, known, locate, troubleOf } from '@/components/wrapped/year';
import './place-year.css';

const INITIALS = [...'JFMAMJJASOND'];

/* each month's average high and low on what is normal for it, its rain under that */
function Months({ d, U }) {
  const M = d.months, hi = Math.max(...M.flatMap((m) => [m.hi, m.hiN])) + 1, lo = Math.min(...M.flatMap((m) => [m.lo, m.loN])) - 1, wet = Math.max(...M.flatMap((m) => [m.rain, m.rainN]));
  const top = (v) => `${((hi - v) / (hi - lo)) * 100}%`, tall = (a, b) => `${((a - b) / (hi - lo)) * 100}%`, n = (v) => U.deg(v).replace(/°.$/, ''), mm = (v) => U.mm(v).replace(/\D+$/, ''), inch = /in$/.test(U.mm(1));
  return (
    <figure className="py-chart">
      <h3>Month by month</h3>
      <p className="py-key"><span><i className="is-now" />{`2026, average high and low in ${U.deg(1).slice(-2)}`}</span><span><i className="is-usual" />Normal</span></p>
      <div className="py-temps" role="img" aria-label={M.map((m, i) => `${monthName(i)}: ${U.deg(m.hi)} and ${U.deg(m.lo)}, normally ${U.deg(m.hiN)} and ${U.deg(m.loN)}`).join('. ')}>
        {M.map((m, i) => (
          <div key={i} aria-hidden="true">
            <i className="is-usual" style={{ top: top(m.hiN), height: tall(m.hiN, m.loN) }} />
            <i className="is-now" style={{ top: top(m.hi), height: tall(m.hi, m.lo), background: `linear-gradient(${heat(m.hi)}, ${heat(m.lo)})` }} />
            <b style={{ top: top(Math.max(m.hi, m.hiN)) }}>{n(m.hi)}</b><u style={{ top: top(Math.min(m.lo, m.loN)) }}>{n(m.lo)}</u>
          </div>
        ))}
      </div>
      <div className="py-names" aria-hidden="true">{INITIALS.map((x, i) => <span key={i}>{x}</span>)}</div>
      <p className="py-key"><span><i className="is-rain" />{inch ? 'Rain in inches' : 'Rain in mm'}</span><span><i className="is-line" />Normal</span></p>
      <div className="py-rain" role="img" aria-label={M.map((m, i) => `${monthName(i)}: ${U.mm(m.rain)} of rain, normally ${U.mm(m.rainN)}`).join('. ')}>
        {M.map((m, i) => <div key={i} aria-hidden="true"><i style={{ height: `${(m.rain / wet) * 100}%` }} /><u style={{ bottom: `${(m.rainN / wet) * 100}%` }} /><b style={{ bottom: `${(Math.max(m.rain, m.rainN) / wet) * 100}%` }}>{mm(m.rain)}</b></div>)}
      </div>
    </figure>
  );
}

function rows(d, U) {
  const c = d.days, out = [];
  out.push(['Warmest day', U.deg(c.hottest.v), dayLong(c.hottest.day)], ['Coldest night', U.deg(c.coldest.v), dayLong(c.coldest.day)]);
  if (c.wettest) out.push(['Wettest day', U.mm(c.wettest.v), dayLong(c.wettest.day)]);
  out.push([`Days of ${U.deg(25)} or more`, String(c.over25), c.over30 ? `${c.over30} of ${U.deg(30)} or more` : '']);
  out.push(['Nights with a frost', String(c.frosts), c.ice === 1 ? 'One day stayed below freezing' : c.ice ? `${c.ice} days stayed below freezing` : '']);
  if (c.wet != null) out.push(['Wet days', String(c.wet), 'With 1 mm of rain or more']);
  if (d.sun?.best) out.push(['Sunniest month', monthName(d.sun.best.m), `${Math.round(d.sun.best.h)} hours, the average of ${d.areaName}`]);
  if (d.wind) out.push(['Strongest gust', U.wind(d.wind.mph), `${d.wind.storm ? `Storm ${d.wind.storm}, ${dayShort(d.wind.day)}` : dayShort(d.wind.day)}. Reported at ${d.wind.airport}.`]);
  if (d.snow && d.snow.km <= 40) out.push(['Days with snow falling', String(d.snow.days), `At ${d.snow.airport}, some of it only a flurry`]);
  return out;
}

export default function PlaceYear() {
  const { units } = useUnits(), U = useMemo(() => unitsFor(units), [units]), [d, setD] = useState(null), [busy, setBusy] = useState(false), [note, setNote] = useState(''), job = useRef(null), here = useMemo(known, []);
  const show = useCallback(async (find) => {
    job.current?.abort();
    const ac = new AbortController();
    job.current = ac; setBusy(true); setNote('');
    try { const p = await find(), y = await fetchYear(p, ac.signal); if (!ac.signal.aborted) setD(y); } catch (e) { if (!ac.signal.aborted) setNote(troubleOf(e)); } finally { if (!ac.signal.aborted) setBusy(false); }
  }, []);
  /* the place this browser knows is there at once */
  useEffect(() => { if (here) show(async () => here); return () => job.current?.abort(); }, [here, show]);
  const said = d && yearSaid(d, U);
  return (
    <section className="py" id="your-place" aria-labelledby="py-title" aria-busy={busy}>
      <h2 id="py-title">Your place in 2026</h2>
      <p className="py-lead">Search for your town, village or postcode to see what the year was like there.</p>
      <div className="py-find">
        <PlaceSearch onPick={(p) => show(async () => p)} busy={busy} />
        <button type="button" onClick={() => show(locate)} disabled={busy}><LocateFixed /><span>Use my location</span></button>
      </div>
      {note && <p className="py-note" role="alert">{note}</p>}
      {d && (
        <div className="py-out" aria-live="polite">
          <h3 className="py-name" translate="no">{d.name}</h3>
          <p className="py-said">{said[0]}</p>
          <p className="py-said">{said[1]}</p>
          <dl>{rows(d, U).map(([k, v, more]) => <div key={k}><dt>{k}</dt><dd><b>{v}</b>{more && <span>{more}</span>}</dd></div>)}</dl>
          <Months d={d} U={U} />
          <h3>What stood out</h3>
          <ul>{stoodOut(d, U).map((t) => <li key={t}>{t}</li>)}</ul>
          {READY && <button type="button" className="py-play" onClick={() => openWrapped({ name: d.name, lat: d.lat, lon: d.lon })}><Play /><span>Play it as MyWeather Wrapped</span></button>}
          {notes(d).map((t) => <p key={t} className="py-small">{t}</p>)}
        </div>
      )}
    </section>
  );
}
