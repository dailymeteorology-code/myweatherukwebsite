/* A phone's details in one look (30 Dec 2026): every measure as a small cell with its number and one word, three to a line, all of them on one
   screen; a press opens that measure hour by hour. (A computer keeps the larger tiles, LocationTiles.jsx.) */
import React from 'react';
import { useUnits } from '@/components/useUnits';
import { amountOf, compass, hhmm, inFog, moonPhase, newLying, sunTimes, ukDay, uvWord, visWord } from '@/lib/ukvLocation';
import { daqiWord } from '@/lib/location/outside';

export default function Numbers({ model, outside, onOpen }) {
  const U = useUnits(), n = model.now, at = model.at ?? Date.now(), deg = (c) => (c == null ? '—' : `${Math.round(U.temp(c))}°`);
  const day = model.full.filter((h) => h.t > at && h.t <= at + 24 * 36e5), cur = model.hours[model.nowIdx] || {}, lying = cur.snowDepth ?? 0;
  const uv = model.days[0]?.hours.filter((h) => h.uvi != null).reduce((a, b) => (b.uvi > (a?.uvi ?? -1) ? b : a), null);
  const sun = sunTimes(ukDay(at), model.lat, model.lon), moon = moonPhase(at), rain = day.reduce((s, h) => s + (h.span > 0 ? amountOf(h) ?? 0 : 0), 0), fresh = newLying(day);
  const later = model.full.find((h) => h.t >= at + 3 * 36e5), dp = later && n.mslp != null ? later.mslp - n.mslp : 0;
  const gust = day.reduce((a, b) => ((b.gust ?? 0) > (a?.gust ?? 0) ? b : a), null), air = outside?.air?.days?.find((d) => d.day >= ukDay(Date.now())), see = n.vis != null ? n : cur;
  const cm = (v) => (v >= 0.5 ? `${Math.round(v)} cm` : '0 cm');
  const cells = [
    ['Humidity', n.rh == null ? '—' : `${Math.round(n.rh)}%`, `Dew point ${deg(n.td)}`, 'humidity'],
    ['Pressure', n.mslp == null ? '—' : `${Math.round(n.mslp)}`, `hPa, ${dp >= 1 ? 'rising' : dp <= -1 ? 'falling' : 'steady'}`, 'pressure'],
    ['Visibility', see.vis == null ? '—' : `${see.vis >= 10 ? Math.round(see.vis) : see.vis.toFixed(1)} km`, inFog(see) ? 'Fog' : visWord(see.vis), 'fog'],
    ['Wind', U.fmtWind(n.wind), `From the ${compass(n.wdir) || '—'}`, 'wind'],
    ['Top gust, 24 h', gust?.gust == null ? '—' : U.fmtWind(gust.gust), gust ? `Around ${hhmm(gust.t)}` : '', 'wind'],
    ['Cloud', n.tcc == null ? '—' : `${Math.round(n.tcc)}%`, cur.cloudBase != null && (cur.tcc ?? 0) > 20 ? `Base ${Math.round(cur.cloudBase / 50) * 50} m` : 'Little low cloud', 'cloud'],
    ['Rain, 24 h', U.fmtRain(rain), model.observed?.precip_total != null ? `Today so far ${U.fmtRain(model.observed.precip_total)}` : '', 'rain'],
    ['New snow, 24 h', cm(fresh), lying >= 0.5 ? `${Math.round(lying)} cm lying now` : 'None lying now', 'snow'],
    model.world ? null : ['Freezing level', n.freeze == null ? '—' : n.freeze === 0 ? 'Ground' : `${Math.round(n.freeze / 10) * 10} m`, 'Above the ground', 'snow'],
    ['Sunrise', sun.rise ? hhmm(sun.rise) : '—', '', 'sun'],
    ['Sunset', sun.set ? hhmm(sun.set) : '—', '', 'sun'],
    ['UV today', uv ? `${Math.round(uv.uvi)}` : '0', uv && uv.uvi >= 0.5 ? `${uvWord(uv.uvi)}, ${hhmm(uv.t)}` : 'Low all day', 'sun'],
    ['Moon', `${Math.round(moon.lit * 100)}%`, moon.name, null],
    air ? ['Air quality', `${air.v} of 10`, daqiWord(air.v), null] : null,
    model.observed?.t2_max != null ? ['Today so far', `${deg(model.observed.t2_max)} / ${deg(model.observed.t2_min)}`, 'High and low', 'overview'] : null,
  ].filter(Boolean);
  return (
    <section className="lx-nums" aria-label="Details now">
      {cells.map(([name, v, note, layer]) => {
        const inner = <><span>{name}</span><b>{v}</b><small>{note}</small></>;
        return layer ? <button key={name} type="button" onClick={() => onOpen(layer)} aria-label={`${name}: ${v}${note ? `, ${note}` : ''}. Hour by hour`}>{inner}</button> : <div key={name}>{inner}</div>;
      })}
    </section>
  );
}
