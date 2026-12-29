/* The two weeks ahead (Location Weather, 16 Nov 2026, Phase G): the days beyond the outlook as the US
   GEFS ensemble average sees them (/api/location/trend, built on the server from each new run), against
   the place's 1991-2020 normal for each date (the Met Office HadUK-Grid district, from the outside feeds).
   An average of 31 runs shows which way the weather leans, milder or colder than normal, not any one
   day's weather, and the card says so. */
import React, { useEffect, useMemo, useState } from 'react';
import { TrendingUp } from 'lucide-react';
import { useUnits } from '@/components/useUnits';
import { normalOn } from '@/lib/location/outside';

const SUMMER = new Set([4, 5, 6, 7, 8]);                       // May to September: "warmer", not "milder"
const dateWords = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const weekday = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });
const SPAN = 36;                                              // a bar's length (px) at 6 °C from normal, the most it is drawn

export default function TrendCard({ lat, lon, normal, fromDay }) {
  const U = useUnits();
  const [tr, setTr] = useState(null);
  useEffect(() => {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return undefined;
    let alive = true;
    const ac = new AbortController();
    const go = () => fetch(`/api/location/trend?lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}`, { signal: ac.signal })
      .then((r) => (r.ok ? r.json() : null)).then((x) => { if (alive) setTr(x && !x.none ? x : null); }).catch(() => {});
    setTr(null);
    go();
    const id = setInterval(go, 30 * 60e3);
    return () => { alive = false; ac.abort(); clearInterval(id); };
  }, [lat, lon]);

  const rows = useMemo(() => {
    if (!tr?.days?.length || !normal) return [];
    return tr.days.filter((d) => !fromDay || d.day > fromDay).map((d) => {
      const n = normalOn(normal, Date.parse(`${d.day}T12:00:00Z`));
      const nm = n ? (n.hi + n.lo) / 2 : null;
      return { ...d, normal: nm, anom: nm == null ? null : d.t - nm };
    }).filter((r) => r.anom != null).slice(0, 9);
  }, [tr, normal, fromDay]);
  if (rows.length < 4) return null;

  const diff = (d) => Math.round(U.isF ? (d * 9) / 5 : d) || 0;   // whole degrees (never "-0")
  const mean = rows.reduce((t, r) => t + r.anom, 0) / rows.length, far = Math.abs(mean);
  const warm = SUMMER.has(new Date(`${rows[0].day}T12:00:00Z`).getUTCMonth()) ? 'warmer' : 'milder';
  const lean = far < 1 ? 'close to normal for the time of year'
    : `${far >= 2.5 ? 'much ' : ''}${mean < 0 ? 'colder' : warm} than normal for the time of year, by about ${Math.abs(diff(mean))}°`;
  /* one column a day: a bar from the line of the normal, orange above it and blue below, with its degrees at its end */
  const long = rows.map((r) => (Math.max(-6, Math.min(6, r.anom)) / 6) * SPAN);
  const above = Math.max(8, ...long.map((h) => (h >= 0 ? h + 20 : 0))), below = Math.max(8, ...long.map((h) => (h < 0 ? 20 - h : 0)));
  return (
    <div className="lw-glass lw-card lw-trend">
      <div className="lw-title"><TrendingUp />The two weeks ahead<span className="lw-title-aside">GEFS ensemble average</span></div>
      <p className="lw-sit-head">{`From ${dateWords(rows[0].day)} it looks ${lean}.`}</p>
      <div className="lw-trend-days">
        <i style={{ top: above }} />
        {rows.map((r, n) => {
          const h = Math.max(2, Math.abs(long[n])), v = diff(r.anom);
          return (
            <div key={r.day}>
              <span className="lw-trend-bar" style={{ height: above + below }}>
                <i style={{ top: r.anom < 0 ? above : above - h, height: h, background: r.anom < 0 ? '#6ab0ff' : '#ff9a5c' }} />
                <b style={{ top: r.anom < 0 ? above + h + 2 : above - h - 18 }}>{`${v > 0 ? '+' : ''}${v}°`}</b>
              </span>
              <span>{weekday(r.day)}</span>
              <span>{Number(r.day.slice(8))}</span>
            </div>
          );
        })}
      </div>
      <p className="lw-sit-sub">
        <span>{`How far each day’s average temperature is from the 1991–2020 normal for ${normal.name}.`}</span>{' '}
        <span>{`The average of ${tr.members} runs of the US GEFS model: it shows which way the weather leans, not one day’s weather.`}</span>
      </p>
    </div>
  );
}
