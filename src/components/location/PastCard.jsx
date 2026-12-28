/* This month and this year at the place, against the average (Location Weather, 22 Dec 2026, the user: "improve the
   this month as it is hard to swipe across and see all the data ... add a This Year part where you can see month by
   month in the graphs and be able to expand it to see day by day for the month you select or for all months").

   This month: every day so far on one strip that slides under a marker (DayStrip.jsx).
   This year: the twelve months, each with its average high and low and its rain against the usual; a month pressed opens
   its days under them, and "Every day" opens the whole year's. The year before can be looked at the same way.

   The days are MyWeatherUK's own record (server/dayRecord.js: the Met Office 2 km analysis corrected by the airports,
   and the radar's rain); the averages are the Met Office's 1991-2020 figures for the place's part of the country. */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CalendarRange, CloudRain, Thermometer, X } from 'lucide-react';
import { useUnits } from '@/components/useUnits';
import { normalOn } from '@/lib/location/outside';
import { tempColour } from '@/components/location/LocationCharts';
import DayStrip, { RAIN } from '@/components/location/DayStrip';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const lenOf = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);

/** Days -> a month's figures against its average over the same days. */
export function monthStats(rows, y, m) {
  const len = lenOf(y, m), full = rows.filter((r) => !r.partial);
  const hi = full.filter((r) => r.tmax != null), lo = full.filter((r) => r.tmin != null), wet = rows.filter((r) => r.rain != null);
  const nd = rows.filter((r) => r.n), rainDay = nd[0]?.n.rain != null ? nd[0].n.rain / len : null;
  const temp = full.filter((r) => r.tmax != null && r.tmin != null && r.n);
  return {
    m, len, days: rows.length, whole: rows.length >= len - 1 && !rows.some((r) => r.partial),
    hi: mean(hi.map((r) => r.tmax)), lo: mean(lo.map((r) => r.tmin)), nHi: mean(nd.map((r) => r.n.hi)), nLo: mean(nd.map((r) => r.n.lo)),
    rain: wet.length ? wet.reduce((s, r) => s + r.rain, 0) : null, nRain: rainDay != null ? rainDay * wet.length : null, usual: rainDay != null ? rainDay * len : null,
    off: temp.length ? mean(temp.map((r) => (r.tmax + r.tmin) / 2 - (r.n.hi + r.n.lo) / 2)) : null, tempDays: temp.length,
  };
}

/* over: a year that is done; none: a place without rain figures (out of the radars' reach, as Shetland is) */
function Summary({ off, rain, nRain, usual, usualWords, U, over = false, none = false }) {
  const deg = off == null ? null : Math.abs(U.isF ? off * 1.8 : off);
  const pct = nRain ? Math.round((rain / nRain) * 100) : null;
  const span = usual ? Math.max(usual, rain || 0) : null;
  return (
    <div className="lw-past-sum">
      <div>
        <Thermometer size={16} />
        <p>{off == null ? 'No temperatures yet' : deg < 0.25 ? <b>About average</b> : <><b>{off > 0 ? `${deg.toFixed(1)}° above average` : `${deg.toFixed(1)}° below average`}</b>{' '}{over ? 'over the year' : 'over the days so far'}</>}</p>
      </div>
      <div>
        <CloudRain size={16} />
        <p>{rain == null ? (none ? 'No rain figures for this place' : 'No rain figures yet') : <><b>{U.fmtRain(rain, 0)}</b> of rain{pct != null ? <>, <b>{pct}%</b>{' '}{over ? 'of the usual' : 'of the usual by now'}</> : null}</>}</p>
      </div>
      {span && rain != null && (
        <div className="lw-past-bar" role="img" aria-label={over ? `${U.fmtRain(rain, 0)} of rain; usually ${U.fmtRain(usual, 0)}` : `${U.fmtRain(rain, 0)} of rain so far; usually ${U.fmtRain(nRain, 0)} by now and ${U.fmtRain(usual, 0)} in all`}>
          <i style={{ width: `${(rain / span) * 100}%` }} />
          <b style={{ left: `${Math.min(100, (nRain / span) * 100)}%` }} />
          {!over && <span>Usual by now {U.fmtRain(nRain, 0)}</span>}<span>{usualWords} {U.fmtRain(usual, 0)}</span>
        </div>
      )}
    </div>
  );
}

/* the twelve months: highs and lows, and the rain, each with its average as a line across the month. Drawn at the
   card's own size, so its figures are as easy to read on a phone as on a computer. */
const T0 = 24, TH = 132, R0 = T0 + TH + 40, RH = 66;
function MonthBars({ stats, open, onOpen, U, none }) {
  const MH = none ? R0 + 8 : R0 + RH + 24;                    // no row for the rain where there is none to show
  const box = useRef(null);
  const [W, setW] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const fit = () => setW(el.clientWidth);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const w = W / 12, bar = Math.min(16, w * 0.46);
  const t = stats.flatMap((s) => (s ? [s.hi, s.lo, s.nHi, s.nLo] : [])).filter((x) => x != null);
  const lo = Math.min(...t), room = Math.max(8, Math.max(...t) - lo), top = Math.max(20, ...stats.flatMap((s) => (s ? [s.rain ?? 0, s.nRain ?? 0] : []))) * 1.05;
  const TY = (c) => T0 + (1 - (c - lo) / room) * TH, RY = (mm) => R0 + (1 - mm / top) * RH;
  const dash = (x, y, cls = '') => <line className={`lw-past-usual${cls}`} x1={x - w * 0.4} x2={x + w * 0.4} y1={y} y2={y} />;
  return (
    <div className="lw-past-months" ref={box} style={{ height: MH }}>
      {W > 0 && (
        <svg width={W} height={MH} aria-hidden="true">
          <defs>{stats.map((s, i) => (s?.hi != null && s.lo != null ? (
            <linearGradient key={i} id={`lw-ym-${i}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={tempColour(s.hi)} /><stop offset="1" stopColor={tempColour(s.lo)} /></linearGradient>) : null))}</defs>
          {stats.map((s, i) => {
            const x = (i + 0.5) * w;
            return (
              <g key={i} opacity={s ? 1 : 0.4}>
                {open === i && <rect className="lw-dstrip-on" x={x - w / 2 + 1} y={1} width={w - 2} height={MH - 2} rx={9} />}
                {s?.hi != null && s.lo != null && (
                  <>
                    <rect x={x - bar / 2} y={TY(s.hi)} width={bar} height={Math.max(bar, TY(s.lo) - TY(s.hi))} rx={bar / 2} fill={`url(#lw-ym-${i})`} />
                    {s.nHi != null && dash(x, TY(s.nHi))}
                    {s.nLo != null && dash(x, TY(s.nLo), ' is-lo')}
                    <text x={x} y={Math.min(TY(s.hi), s.nHi != null ? TY(s.nHi) : 1e3) - 6} className="lw-past-hi">{Math.round(U.temp(s.hi))}°</text>
                    <text x={x} y={Math.max(TY(s.hi) + bar, TY(s.lo), s.nLo != null ? TY(s.nLo) : 0) + 14} className="lw-past-lo">{Math.round(U.temp(s.lo))}°</text>
                  </>
                )}
                {s?.rain != null && (
                  <>
                    <rect x={x - bar / 2} y={RY(s.rain)} width={bar} height={Math.max(2, R0 + RH - RY(s.rain))} rx={3} fill={RAIN} />
                    {s.nRain != null && dash(x, RY(s.nRain))}
                    <text x={x} y={Math.min(RY(s.rain), RY(s.nRain ?? 0)) - 5} className="lw-past-mm">{U.precipUnit === 'in' ? (s.rain / 25.4).toFixed(1) : Math.round(s.rain)}</text>
                  </>
                )}
                <text x={x} y={MH - 6} className={`lw-past-m${open === i ? ' is-on' : ''}`}>{MONTHS[i].slice(0, 3)}</text>
              </g>
            );
          })}
          {!none && <line className="lw-dstrip-base" x1={0} x2={W} y1={R0 + RH + 0.5} y2={R0 + RH + 0.5} />}
        </svg>
      )}
      <div className="lw-past-hits">
        {stats.map((s, i) => (
          <button key={i} type="button" disabled={!s} aria-pressed={open === i} onClick={() => onOpen(open === i ? null : i)}
            aria-label={s ? `${MONTHS[i]}: average high ${Math.round(U.temp(s.hi))}°, average low ${Math.round(U.temp(s.lo))}°${s.rain == null ? '' : `, ${U.fmtRain(s.rain, 0)} of rain`}. Open its days` : `${MONTHS[i]}: nothing yet`} />
        ))}
      </div>
    </div>
  );
}

export default function PastCard({ lat, lon, normal }) {
  const U = useUnits();
  const [got, setGot] = useState({});                        // year -> { today, days }
  const [tab, setTab] = useState('month');
  const [year, setYear] = useState(null);                    // null: this year
  const [open, setOpen] = useState(null);                    // the month opened, or 'all'
  const now = got.now;
  const thisYear = now ? Number(now.today.slice(0, 4)) : new Date().getFullYear();
  const y = year ?? thisYear;

  useEffect(() => {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return undefined;
    const ac = new AbortController();
    const go = () => fetch(`/api/location/days?lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}`, { signal: ac.signal })
      .then((r) => (r.ok ? r.json() : null)).then((x) => { if (x?.days) setGot((g) => ({ ...g, now: x })); }).catch(() => {});
    setGot({});
    setYear(null);
    go();
    const id = setInterval(go, 30 * 60e3);
    return () => { ac.abort(); clearInterval(id); };
  }, [lat, lon]);
  useEffect(() => {
    if (y === thisYear || got[y]) return undefined;
    const ac = new AbortController();
    fetch(`/api/location/days?lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}&from=${y}-01-01&to=${y}-12-31`, { signal: ac.signal })
      .then((r) => (r.ok ? r.json() : null)).then((x) => { if (x?.days) setGot((g) => ({ ...g, [y]: x })); }).catch(() => {});
    return () => ac.abort();
  }, [y, thisYear, lat, lon, got]);

  const src = y === thisYear ? now : got[y];
  const usual = useCallback((day) => normalOn(normal, Date.parse(`${day}T12:00:00Z`)), [normal]);
  const rows = useMemo(() => (src?.days || []).map(([day, tmax, tmin, rain, partial]) => ({ day, tmax, tmin, rain, partial: !!partial, n: usual(day) })), [src, usual]);
  const byMonth = useMemo(() => {
    const out = Array.from({ length: 12 }, () => []);
    rows.forEach((r) => out[Number(r.day.slice(5, 7)) - 1].push(r));
    return out;
  }, [rows]);
  /* a month is drawn once it has five days or is the month we are in */
  const stats = useMemo(() => byMonth.map((r, m) => (r.length >= 5 || (r.length && r.some((q) => q.partial)) ? monthStats(r, y, m) : null)), [byMonth, y]);
  if (!now || !now.days.length || !normal?.tmax) return null;

  const mNow = Number(now.today.slice(5, 7)) - 1;
  const monthRows = tab === 'month' && y === thisYear ? byMonth[mNow] : null;
  const kept = stats.filter(Boolean);
  const sum = (k) => kept.reduce((s, x) => s + (x[k] ?? 0), 0);
  const td = kept.reduce((s, x) => s + x.tempDays, 0);
  const yearOff = td ? kept.reduce((s, x) => s + (x.off ?? 0) * x.tempDays, 0) / td : null;
  const usualYear = normal.rain ? normal.rain.reduce((s, x) => s + x, 0) : null;
  const pick = (t) => { setTab(t); if (t === 'month') { setYear(null); setOpen(null); } };
  const openRows = open === 'all' ? rows : open != null ? byMonth[open] : null;
  const name = normal.name, none = rows.length > 6 && rows.every((r) => r.rain == null);

  return (
    <div id="lw-card-month" className="lw-glass lw-card lw-past">
      <div className="lw-title"><CalendarRange />{tab === 'month' ? MONTHS[mNow] : y}
        <span className="lw-seg lw-seg-sm lw-title-aside" role="group" aria-label="This month or this year">
          <button type="button" aria-pressed={tab === 'month'} onClick={() => pick('month')}>This month</button>
          <button type="button" aria-pressed={tab === 'year'} onClick={() => pick('year')}>This year</button>
        </span>
      </div>
      {tab === 'month' && monthRows?.length > 0 && (() => {
        const s = monthStats(monthRows, thisYear, mNow);
        return (
          <>
            <Summary off={s.off} rain={s.rain} nRain={s.nRain} usual={s.usual} usualWords={`Usual for ${MONTHS[mNow]}`} U={U} none={none} />
            <DayStrip rows={monthRows} usual={usual} label={`Each day of ${MONTHS[mNow]}`} />
          </>
        );
      })()}
      {tab === 'year' && (
        <>
          <div className="lw-past-years" role="group" aria-label="Year">
            {Array.from({ length: thisYear - 2024 }, (_, k) => thisYear - k).map((v) => (
              <button key={v} type="button" className="lw-chip" aria-pressed={v === y} onClick={() => { setYear(v === thisYear ? null : v); setOpen(null); }}>{v}</button>
            ))}
          </div>
          {!src ? <p className="lw-past-wait">Loading {y}…</p> : (
            <>
              <Summary off={yearOff} rain={kept.some((s) => s.rain != null) ? sum('rain') : null} nRain={sum('nRain')} usual={usualYear} usualWords="Usual for a year" U={U} over={y !== thisYear} none={none} />
              <MonthBars stats={stats} open={open === 'all' ? null : open} onOpen={setOpen} U={U} none={none} />
              <div className="lw-legend"><span><i style={{ background: 'linear-gradient(90deg,#4fc8f0,#f2d43c,#ff7a2f)' }} />Average high to low</span>{!none && <span><i style={{ background: RAIN }} />Rain ({U.precipUnit})</span>}<span><i className="lw-month-dash" />Usual</span></div>
              <div className="lw-past-act">
                <span>{open == null ? 'Press a month to see its days.' : open === 'all' ? `Every day of ${y}` : `${MONTHS[open]}, day by day`}</span>
                {open !== 'all' && <button type="button" className="lw-chip" onClick={() => setOpen('all')}>Every day</button>}
                {open != null && <button type="button" className="lw-chip is-x" onClick={() => setOpen(null)} aria-label="Close the days"><X size={15} /></button>}
              </div>
              {openRows?.length > 0 && <DayStrip key={`${y}|${open}`} rows={openRows} usual={usual} small={open === 'all'} wide={open === 'all' ? 13 : 34}
                startAt={open === 'all' ? null : openRows.some((r) => r.partial) || (y === thisYear && open === mNow) ? null : openRows[0].day} label={open === 'all' ? `Every day of ${y}` : `Each day of ${MONTHS[open]}`} />}
            </>
          )}
        </>
      )}
      <p className="lw-past-src">{`Measured by MyWeatherUK: the Met Office 2 km analysis corrected by airport reports, and the radar’s rain. The dashed line is the Met Office’s ${normal.period || '1991–2020'} average for ${name}.`}</p>
    </div>
  );
}
