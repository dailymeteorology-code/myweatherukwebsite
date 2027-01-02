/* The picture on each slide of MyWeather Wrapped. Every one is drawn from the place's own figures; only the rings, the wind and the glow are
   there for the look. What moves is moved by transforms alone, so that an old phone keeps up. */
import React, { useMemo } from 'react';
import { bathsOf } from '@/lib/yearWords';
import { LOOK, dayLines, rings } from './shape';

const INITIALS = [...'JFMAMJJASOND'], LENS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayOf = (iso) => Math.round((Date.parse(`${iso}T12:00Z`) - Date.parse(`${iso.slice(0, 4)}-01-01T12:00Z`)) / 864e5);
const Months = () => <div className="yw-months" aria-hidden="true">{INITIALS.map((m, i) => <i key={i} style={{ flex: LENS[i] }}>{m}</i>)}</div>;

/** The rings of a slide: two layers that turn against each other. */
export function Rings({ id }) {
  const { rings: cols, seed } = LOOK[id], d = useMemo(() => rings(seed, cols.length), [seed, cols.length]), half = 3;
  const layer = (from, to, name) => <svg className={`yw-ring ${name}`} viewBox="-500 -500 1000 1000" aria-hidden="true">{d.slice(from, to).map((p, k) => <path key={k} d={p} fill={cols[from + k]} />)}</svg>;
  return <div className="yw-rings">{layer(0, half, 'is-back')}{layer(half, cols.length, 'is-front')}</div>;
}

/* every day from its low to its high, in the colours of its warmth */
function Days({ d }) {
  const lines = useMemo(() => dayLines(d.daily), [d]), gap = window.innerWidth < 900 ? 0 : 0.12;      // a day is a pixel wide on a phone
  return (
    <div className="yw-strip is-days">
      <div className="yw-plot">
        <svg viewBox={`0 0 ${d.daily.length} 100`} preserveAspectRatio="none" aria-hidden="true">{lines.map((l) => <rect key={l.x} x={l.x + gap} y={l.top * 100} width={1 - 2 * gap} height={Math.max(0.8, (l.foot - l.top) * 100)} fill={l.colour} />)}</svg>
        <i className="yw-wipe" />
      </div>
      <Months />
    </div>
  );
}
/* the year's calendar, a dot for every day, the hot ones lit */
function Dots({ d, U }) {
  const at = []; let n = 0;
  LENS.forEach((len, m) => { for (let k = 0; k < len; k++) at.push([(m % 3) * 8.3 + (k % 7), Math.floor(m / 3) * 7 + 1.45 + Math.floor(k / 7), d.daily[n++]?.[0]]); });
  return (
    <div className="yw-dots">
      <svg viewBox="0 -0.2 23.6 27.7" aria-hidden="true">
        {SHORT.map((m, i) => <text key={m} x={(i % 3) * 8.3 + 0.06} y={Math.floor(i / 3) * 7 + 0.95} fontSize="1.1" fontWeight="800" fill="currentColor">{m}</text>)}
        {at.map(([x, y, hi], i) => <circle key={i} cx={x + 0.5} cy={y + 0.5} r={hi >= 25 ? 0.45 : 0.22} fill={hi >= 30 ? '#c4002f' : hi >= 25 ? '#ff5417' : 'rgba(60,28,0,0.34)'} />)}
      </svg>
      <p className="yw-key"><span><i style={{ background: '#ff5417' }} />{`${U.deg(25)} or more`}</span>{d.days.over30 > 0 && <span><i style={{ background: '#c4002f' }} />{`${U.deg(30)} or more`}</span>}</p>
    </div>
  );
}
/* each day's rain, hanging from the cloud's edge */
function Rain({ d }) {
  const gap = window.innerWidth < 900 ? 0 : 0.1, most = Math.max(...d.daily.map((x) => x[2] || 0), 1), run = d.days.dryRun?.n >= 24 ? d.days.dryRun : null, N = d.daily.length, a = run && dayOf(run.from), mid = run && ((a + run.n / 2) / N) * 100;
  return (
    <div className="yw-strip is-rain">
      <Months />
      <div className="yw-plot">
        <svg viewBox={`0 0 ${N} 100`} preserveAspectRatio="none" aria-hidden="true">{d.daily.map(([, , q], x) => (q >= 1 ? <rect key={x} x={x + gap} y="0" width={1 - 2 * gap} height={(q / most) * 100} fill={q >= most * 0.5 ? '#a6f7ff' : '#4fd6f3'} /> : null))}</svg>
        <i className="yw-wipe" />
        {run && <div className="yw-dry" style={{ left: `${(a / N) * 100}%`, width: `${(run.n / N) * 100}%` }}><i /></div>}
        {run && <span className="yw-dry-say" style={{ left: `${Math.max(16, Math.min(84, mid))}%` }}>{`${run.n} dry days`}</span>}
      </div>
    </div>
  );
}
/* the wettest day as baths, each of them full */
function Baths({ d }) {
  const n = bathsOf(d.days.wettest.v), wide = Math.ceil(Math.sqrt(n * 1.15)), rows = Math.ceil(n / wide);
  return (
    <div className="yw-baths">
      <svg viewBox={`0 0 ${wide * 30} ${rows * 27}`} aria-hidden="true">
        <defs><g id="yw-bath"><path d="M3.5 12.5h23v2.2c0 4.9-3.6 8.3-8.5 8.3h-6c-4.9 0-8.500-3.400-8.500-8.300z" fill="#1463e6" /><path d="M6.300 12.500V6.800a2.700 2.700 0 0 1 5.300-.7" fill="none" stroke="#04245c" strokeWidth="1.700" strokeLinecap="round" /><path d="M1.800 12.500h26.400M8 23l-1.200 2.100M22 23l1.200 2.100" fill="none" stroke="#04245c" strokeWidth="1.900" strokeLinecap="round" /></g></defs>
        {Array.from({ length: n }, (_, i) => <use key={i} href="#yw-bath" x={(i % wide) * 30} y={Math.floor(i / wide) * 27} />)}
      </svg>
    </div>
  );
}
/* streaks that curl at their ends: [from the top %, how long, how thick, seconds to cross, when] */
const STREAKS = [[2, 560, 15, 4.6, -2.9], [19, 380, 9, 3.4, -0.9], [33, 640, 18, 5.4, -4.1], [52, 420, 10, 3.8, -2.2], [66, 600, 15, 4.9, -0.6], [84, 340, 9, 3.2, -1.9]];
const Wind = () => (
  <div className="yw-wind" aria-hidden="true">
    {STREAKS.map(([y, l, w, t, from], k) => <i key={k} style={{ top: `${y}%`, animationDuration: `${t}s`, animationDelay: `${from}s`, '--at': `${[6, 44, -8, 52, 16, 60][k]}%` }}><svg width={l} height="120" viewBox={`0 0 ${l} 120`}><path d={k % 2 ? `M${w} 60H${l - 60}a24 24 0 1 1 -22 34` : `M${w} 60H${l - 60}a26 26 0 1 0 -24 -36`} fill="none" stroke="#fff" strokeOpacity={w > 12 ? 1 : 0.6} strokeWidth={w} strokeLinecap="round" /></svg></i>)}
  </div>
);
/* each year of the region's record against normal, this one last */
function Years({ d }) {
  const { each, since, normal } = d.temp.region, off = each.map((v) => (v == null ? null : v - normal)), top = Math.max(...off.map((v) => v ?? 0)), foot = Math.min(...off.map((v) => v ?? 0)), span = top - foot, n = each.length;
  return (
    <div className="yw-years">
      <svg viewBox={`0 0 ${n + 2} 100`} preserveAspectRatio="none" aria-hidden="true">
        {off.map((v, i) => { if (v == null) return null; const mine = i === n - 1, h = Math.max(0.6, (Math.abs(v) / span) * 100), y0 = (top / span) * 100; return <rect key={i} x={i + (mine ? 0.3 : 0.14)} width={mine ? 2.4 : 0.72} y={v > 0 ? y0 - h : y0} height={h} fill={mine ? '#ffd23e' : v > 0 ? '#ff8a8a' : '#c98bd0'} />; })}
      </svg>
      <p aria-hidden="true"><span>{since}</span><span className="is-now">{d.year}</span></p>
    </div>
  );
}
/* where the place stands among the UK's towns and villages */
function Scales({ d }) {
  const b = d.towns?.below, rows = b && [['Hot days', b.over25, '#ffd05a'], ['Wet days', b.wet, '#6fe3ff'], ['Frosts', b.frosts, '#ffffff']].filter((r) => r[1] != null);
  if (!rows) return null;
  return (
    <div className="yw-scales">
      <p><span>Fewest in the UK</span><span>Most in the UK</span></p>
      {rows.map(([name, s, c]) => <div key={name}><b>{name}</b><i><u style={{ left: `${s * 100}%`, background: c }} /></i></div>)}
    </div>
  );
}

/** The picture of a slide. `d`: the place's year, `U`: the reader's units. */
export default function Art({ id, d, U }) {
  return (
    <div className="yw-art">
      {LOOK[id].rings && <Rings id={id} />}
      {id === 'open' && <Days d={d} />}
      {id === 'summer' && <Dots d={d} U={U} />}
      {id === 'rain' && <Rain d={d} />}
      {id === 'wettest' && <Baths d={d} />}
      {id === 'wind' && <Wind />}
      {id === 'rank' && <Years d={d} />}
      {id === 'who' && <Scales d={d} />}
    </div>
  );
}
