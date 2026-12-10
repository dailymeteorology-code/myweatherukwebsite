/* This month so far (Location Weather, 9 Dec 2026, the user: "make it so I can view the current month stats for
   rain and temperature compared to average day by day").

   Each day of the month so far at the place, from MyWeatherUK's observed archive (/api/location/month: the live
   analysis' highs and lows, the radar's rain), against the Met Office's 1991-2020 average for the place's climate
   district (the page's outside feeds). Two small charts: each day's high and low as a bar in its temperature
   colours, with the average high and low as dashed lines; and each day's rain as a bar, with the month's total so
   far climbing against the average total by that date. Pressing (or hovering on) a day reads it out. */
import React, { useEffect, useMemo, useState } from 'react';
import { CalendarRange } from 'lucide-react';
import { useUnits } from '@/components/useUnits';
import { normalOn } from '@/lib/location/outside';
import { tempColour } from '@/components/location/LocationCharts';

const W = 320, H = 118, PL = 30, PR = 8, PT = 8, PB = 16;
const dayWords = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

export default function MonthCard({ lat, lon, normal }) {
  const U = useUnits();
  const [m, setM] = useState(null);
  const [pick, setPick] = useState(null);
  useEffect(() => {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return undefined;
    let alive = true;
    const ac = new AbortController();
    const go = () => fetch(`/api/location/month?lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}`, { signal: ac.signal })
      .then((r) => (r.ok ? r.json() : null)).then((x) => { if (alive) setM(x); }).catch(() => {});
    setM(null);
    go();
    const id = setInterval(go, 30 * 60e3);
    return () => { alive = false; ac.abort(); clearInterval(id); };
  }, [lat, lon]);

  const v = useMemo(() => {
    if (!m?.days?.length || !normal?.tmax) return null;
    const [y, mo] = m.month.split('-').map(Number);
    const len = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    const rows = m.days.map((d) => ({ ...d, n: normalOn(normal, Date.parse(`${d.day}T12:00:00Z`)), date: Number(d.day.slice(8)) }));
    const whole = rows.filter((r) => !r.partial);
    if (whole.length < 2) return null;
    /* the average rain a day: the month's average total spread over its days */
    const rainDay = rows[0].n?.rain != null ? rows[0].n.rain / len : null;
    const total = rows.reduce((s, r) => s + (r.rain ?? 0), 0);
    const lastDate = rows[rows.length - 1].date;
    const normalSoFar = rainDay != null ? rainDay * lastDate : null;
    const meanOf = (f) => { const x = whole.map(f).filter((z) => z != null); return x.length ? x.reduce((s, z) => s + z, 0) / x.length : null; };
    const anom = meanOf((r) => (r.tmax != null && r.tmin != null && r.n ? (r.tmax + r.tmin) / 2 - (r.n.hi + r.n.lo) / 2 : null));
    return { rows, len, rainDay, total, normalSoFar, anom, lastDate };
  }, [m, normal]);
  if (!v) return null;

  const { rows, len } = v;
  const X = (date) => PL + ((date - 0.5) / len) * (W - PL - PR);
  const bw = Math.max(2, ((W - PL - PR) / len) * 0.62);
  /* temperatures */
  const tv = rows.flatMap((r) => [r.tmax, r.tmin, r.n?.hi, r.n?.lo]).filter((x) => x != null).map(U.temp);
  const tlo = Math.floor(Math.min(...tv)) - 1, thi = Math.ceil(Math.max(...tv)) + 1;
  const TY = (t) => PT + (1 - (U.temp(t) - tlo) / (thi - tlo)) * (H - PT - PB);
  const tTicks = [tlo + 1, Math.round((tlo + thi) / 2), thi - 1];
  /* rain: the bars on the left scale, the running totals on their own */
  const rmax = Math.max(1, ...rows.map((r) => r.rain ?? 0), (v.rainDay ?? 0) * 2);
  const cmax = Math.max(1, v.total, (v.rainDay ?? 0) * v.lastDate) * 1.1;
  const RY = (r) => PT + (1 - r / rmax) * (H - PT - PB);
  const CY = (c) => PT + (1 - c / cmax) * (H - PT - PB);
  let run = 0;
  const cum = rows.map((r) => { run += r.rain ?? 0; return [X(r.date), CY(run)]; });
  const avgLine = v.rainDay != null ? `M${X(0.5)},${CY(0)}L${X(v.lastDate)},${CY(v.rainDay * v.lastDate)}` : null;
  const at = pick != null ? rows.find((r) => r.date === pick) : null;
  const hit = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * W;
    const date = Math.round(((x - PL) / (W - PL - PR)) * len + 0.5);
    setPick(rows.some((r) => r.date === date) ? date : null);
  };
  const pct = v.normalSoFar ? Math.round((v.total / v.normalSoFar) * 100) : null;
  const deg = (c) => `${Math.round(U.temp(c))}°`;
  const monthName = new Date(`${rows[0].day}T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
  const anomWords = v.anom == null ? '' : Math.abs(v.anom) < 0.5 ? 'about average' : `${Math.abs(Math.round(U.isF ? v.anom * 1.8 : v.anom * 10) / (U.isF ? 1 : 10))}° ${v.anom > 0 ? 'above' : 'below'} average`;

  return (
    <div id="lw-card-month" className="lw-glass lw-card lw-month">
      <div className="lw-title"><CalendarRange />{monthName} so far<span className="lw-title-aside">against the {normal.period || '1991–2020'} average</span></div>
      <div className="lw-month-sum">
        <span><b>{anomWords}</b> on the days so far</span>
        <span><b>{U.fmtRain(v.total, 0)}</b> of rain{pct != null ? `, ${pct}% of the usual by now (${U.fmtRain(v.normalSoFar, 0)})` : ''}</span>
      </div>
      <div className="lw-month-read" aria-live="polite">
        {at ? (
          <><b>{dayWords(at.day)}{at.partial ? ' (so far)' : ''}</b> · high {at.tmax != null ? deg(at.tmax) : '—'}, low {at.tmin != null ? deg(at.tmin) : '—'}
            {at.n ? <> (average {deg(at.n.hi)} / {deg(at.n.lo)})</> : null} · rain {at.rain != null ? U.fmtRain(at.rain) : '—'}</>
        ) : 'Press a day to read it.'}
      </div>
      <svg className="lw-month-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Each day's high and low against the average"
        onPointerMove={hit} onPointerDown={hit} onPointerLeave={() => setPick(null)}>
        {tTicks.map((t) => <text key={t} x={PL - 5} y={PT + (1 - (t - tlo) / (thi - tlo)) * (H - PT - PB) + 3.5} textAnchor="end">{t}°</text>)}
        <path d={rows.filter((r) => r.n).map((r, i) => `${i ? 'L' : 'M'}${X(r.date - 0.5)},${TY(r.n.hi)}L${X(r.date + 0.5)},${TY(r.n.hi)}`).join('')} className="lw-month-norm hi" />
        <path d={rows.filter((r) => r.n).map((r, i) => `${i ? 'L' : 'M'}${X(r.date - 0.5)},${TY(r.n.lo)}L${X(r.date + 0.5)},${TY(r.n.lo)}`).join('')} className="lw-month-norm lo" />
        {rows.map((r) => (r.tmax != null && r.tmin != null ? (
          <rect key={r.day} x={X(r.date) - bw / 2} y={TY(r.tmax)} width={bw} height={Math.max(2, TY(r.tmin) - TY(r.tmax))} rx={bw / 2}
            fill={tempColour((r.tmax + r.tmin) / 2)} opacity={pick != null && pick !== r.date ? 0.45 : r.partial ? 0.6 : 1} />
        ) : null))}
        {[1, 8, 15, 22, 29].filter((d) => d <= len).map((d) => <text key={d} x={X(d)} y={H - 3} textAnchor="middle">{d}</text>)}
      </svg>
      <div className="lw-legend"><span><i style={{ background: 'linear-gradient(90deg,#4fc8f0,#f2d43c,#ff7a2f)' }} />High to low each day</span><span><i className="lw-month-dash" />Average high and low</span></div>
      <svg className="lw-month-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Each day's rain and the month's total against the average"
        onPointerMove={hit} onPointerDown={hit} onPointerLeave={() => setPick(null)}>
        {[0, rmax / 2, rmax].map((r) => <text key={r} x={PL - 5} y={RY(r) + 3.5} textAnchor="end">{U.precipUnit === 'in' ? (r / 25.4).toFixed(1) : Math.round(r)}</text>)}
        {rows.map((r) => ((r.rain ?? 0) > 0.05 ? (
          <rect key={r.day} x={X(r.date) - bw / 2} y={RY(r.rain)} width={bw} height={Math.max(1.5, RY(0) - RY(r.rain))} rx="1.5"
            fill="#4ea3ff" opacity={pick != null && pick !== r.date ? 0.45 : r.partial ? 0.6 : 1} />
        ) : null))}
        {avgLine && <path d={avgLine} className="lw-month-norm cum" />}
        <path d={`M${X(0.5)},${CY(0)}${cum.map(([x, y]) => `L${x},${y}`).join('')}`} className="lw-month-cum" />
        {[1, 8, 15, 22, 29].filter((d) => d <= len).map((d) => <text key={d} x={X(d)} y={H - 3} textAnchor="middle">{d}</text>)}
      </svg>
      <div className="lw-legend"><span><i style={{ background: '#4ea3ff' }} />Rain each day ({U.precipUnit})</span><span><i style={{ background: '#ffffff' }} />Total so far</span><span><i className="lw-month-dash" />Average total by then</span></div>
      <div className="lw-mini" style={{ marginTop: 6 }}>Observed by MyWeatherUK (the live analysis and the radar). Averages: the Met Office’s {normal.period || '1991–2020'} figures for {normal.name}.</div>
    </div>
  );
}
