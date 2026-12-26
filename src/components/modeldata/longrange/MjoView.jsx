/* Long range, the MJO (15 Nov 2026; remade 26 Dec 2026 at the user's request: "make each Long Range forecast and model much
   much better"). Worked out by the server from NOAA GEFS, corrected on its own past forecasts
   (tools/modeldata/mdata/lr_mjo.py).

   The five weeks are tiles, as on the other pages: where the tropics' storms are the likeliest to be, and how likely that is.
   The week picked has all five chances with the usual ones beside them, what has followed in the UK, and how often such
   forecasts have been right. The diagram is the one forecasters use, with its four quarters named and coloured as the tiles:
   the measured path, every member of the forecast and the forecast itself. What is said is worked out in mjo.js. */
import React, { useMemo, useRef, useState } from 'react';
import { ChartHead, Explainer } from './LrInfo';
import LrDownload from './LrDownload';
import { useWidth } from './MapViews';
import { TrackRecord } from './WeeklyView';
import { weekDates, weekLabel } from './weekly';
import { dayMs, fmtDay, issuedText, drawChart } from './lrCommon';
import { PLACES, ready, pct, mjoWords, measuredWords, ukRows, inWinter, pathOf } from './mjo';

const FONT = 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
const LINE_C = '#2F7FE0';
const PHASE_AT = [202.5, 247.5, 292.5, 337.5, 22.5, 67.5, 112.5, 157.5];   // the middle of each phase's eighth, degrees from RMM1
const BACK = 40;                                           // the measured days drawn

/* where everything stands in a diagram S wide, with lettering fs high */
function layout(days, fc, S, fs = 11) {
  const M = fs * 2, C = S / 2, I = S - 2 * M;
  const tail = days.slice(-BACK), last = tail[tail.length - 1], path = pathOf(fc, last?.[0]);
  const far = fc.members.flatMap((m) => path.map((p) => Math.hypot(...m[p.i]))).sort((a, b) => a - b);
  const top = Math.max(1, ...tail.map((d) => d[4]), ...path.map((p) => Math.hypot(...p.z)), far[Math.floor(far.length * 0.98)] || 0);
  const max = Math.min(4.5, Math.max(2.5, Math.ceil(top * 2 + 0.2) / 2));   // a member far out runs off the edge
  const k = I / 2 / max;
  return { M, C, I, tail, last, path, max, k, P: ([a, b]) => [C + a * k, C - b * k] };
}

/* the diagram: its four quarters named outside it, so that no path crosses a name. It is drawn as large as the place it
   stands in (S, in pixels), so its lettering keeps its size */
function MjoDiagram({ days, fc, t, S, week, picked, fs = 11, clip = 'mjo-frame' }) {
  const { M, C, I, tail, last, path, max, k, P } = useMemo(() => layout(days, fc, S, fs), [days, fc, S, fs]);
  const line = (pts) => pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const from = last ? [P([last[1], last[2]])] : [];
  const inWeek = (w) => { const a = path.findIndex((p) => p.week === w); return a < 0 ? [] : path.filter((p, i) => p.week === w || i === a - 1); };
  const seg = inWeek(week), bg = t.light ? '#fff' : '#0E1624', soft = t.light ? 0.13 : 0.24;
  const a = M, z = S - M, corner = { 2: [[z, a], [z, z]], 3: [[a, a], [z, a]], 4: [[a, a], [a, z]], 1: [[a, z], [z, z]] };
  const number = (deg) => { const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180), r = (I / 2 - fs * 1.2) / Math.max(Math.abs(c), Math.abs(s)); return [C + c * r, C - s * r + fs * 0.36]; };
  const w = fs / 11, first = week === 0 && last ? [last[1], last[2]] : null;
  const segPts = [...(first ? [P(first)] : []), ...seg.map((p) => P(p.z))];
  const ends = seg.length ? [seg[0], seg[seg.length - 1]].filter((p, i) => i || week > 0) : [];
  const label = (() => {                                   // the week's dates, beside its part of the line, out from the middle
    if (!segPts.length) return null;
    const [x, y] = segPts[Math.floor(segPts.length / 2)], dx = x - C, dy = y - C, r = Math.hypot(dx, dy), ux = r > 6 ? dx / r : 0.7, uy = r > 6 ? dy / r : -0.7;
    return { x: x + ux * 13 * w, y: y + uy * 15 * w + 4 * w, anchor: ux > 0.4 ? 'start' : ux < -0.4 ? 'end' : 'middle' };
  })();
  const name = (n, extra) => <text key={n} textAnchor="middle" fontSize={fs} fill={t.ink2} {...extra}><tspan fontWeight="800" fill={t.ink}>{PLACES[n].name}</tspan></text>;
  return (
    <g fontFamily={FONT}>
      <defs><clipPath id={clip}><rect x={a} y={a} width={I} height={I} rx={6} /></clipPath></defs>
      <g clipPath={`url(#${clip})`}>
        {[1, 2, 3, 4].map((n) => <polygon key={n} points={line([[C, C], ...corner[n]])} fill={PLACES[n].colour} opacity={soft} />)}
        <line x1={a} y1={a} x2={z} y2={z} stroke={bg} strokeWidth={2 * w} />
        <line x1={a} y1={z} x2={z} y2={a} stroke={bg} strokeWidth={2 * w} />
        {[2, 3, 4].filter((r) => r < max * 1.4).map((r) => <circle key={r} cx={C} cy={C} r={r * k} fill="none" stroke={t.ink2} strokeWidth={0.8 * w} strokeDasharray="2 5" opacity={0.45} />)}
        <circle cx={C} cy={C} r={k} fill={bg} stroke={t.ink2} strokeWidth={1.2 * w} />
      </g>
      <rect x={a} y={a} width={I} height={I} rx={6} fill="none" stroke={t.line} />
      {PHASE_AT.map((deg, i) => { const [x, y] = number(deg); return <text key={i} x={x} y={y} textAnchor="middle" fontSize={fs} fontWeight="700" fill={t.ink2}>{i + 1}</text>; })}
      {name(3, { x: C, y: M - fs * 0.6 })}
      {name(1, { x: C, y: S - fs * 0.55 })}
      {name(4, { transform: `translate(${fs * 1.35} ${C}) rotate(-90)` })}
      {name(2, { transform: `translate(${S - fs * 0.55} ${C}) rotate(-90)` })}
      <g clipPath={`url(#${clip})`} strokeLinejoin="round" strokeLinecap="round" fill="none">
        {fc.members.map((m, i) => <polyline key={i} points={line([...from, ...path.map((p) => P(m[p.i]))])} stroke={LINE_C} strokeWidth={w} opacity={0.13} />)}
        {fc.members.map((m, i) => <polyline key={i} points={line([...(first ? [P(first)] : []), ...seg.map((p) => P(m[p.i]))])} stroke={LINE_C} strokeWidth={1.3 * w} opacity={t.light ? 0.42 : 0.5} />)}
        <polyline points={line(tail.map((d) => P([d[1], d[2]])))} stroke={t.ink} strokeWidth={2.1 * w} />
        <polyline points={line([...from, ...path.map((p) => P(p.z))])} stroke={bg} strokeWidth={5.4 * w} opacity={0.8} />
        <polyline points={line([...from, ...path.map((p) => P(p.z))])} stroke={LINE_C} strokeWidth={2.8 * w} opacity={0.75} />
        <polyline points={line(segPts)} stroke={LINE_C} strokeWidth={5 * w} />
      </g>
      {last && <circle cx={from[0][0]} cy={from[0][1]} r={5.5 * w} fill={t.ink} stroke={bg} strokeWidth={1.8 * w} />}
      {ends.map((p) => { const [x, y] = P(p.z); return <circle key={p.ms} cx={x} cy={y} r={4.2 * w} fill={LINE_C} stroke={bg} strokeWidth={1.6 * w} />; })}
      {picked && (() => { const [x, y] = P([picked[1], picked[2]]); return <circle cx={x} cy={y} r={5 * w} fill={bg} stroke={t.ink} strokeWidth={2 * w} />; })()}
      {label && <text x={label.x} y={label.y} textAnchor={label.anchor} fontSize={fs} fontWeight="800" fill={LINE_C} stroke={bg} strokeWidth={3.4 * w} paintOrder="stroke" strokeLinejoin="round">{weekDates(fc.weeks[week]).join('')}</text>}
    </g>
  );
}

/* the picture for a download: the diagram, and the five chances of the week under it */
function MjoPicture({ days, fc, t, week }) {
  const W = 1000, S = 760, H = S + 300, w = fc.weeks[week], order = [1, 2, 3, 4, 0], bg = t.light ? '#fff' : '#0E1624';
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} fontFamily={FONT}>
      <rect x={0} y={0} width={W} height={H} rx={14} fill={bg} />
      <g transform={`translate(${(W - S) / 2} 10)`}><MjoDiagram days={days} fc={fc} t={t} S={S} week={week} fs={21} clip="mjo-frame-x" /></g>
      {order.map((n, i) => {
        const y = S + 40 + i * 46, x0 = 300, x1 = 860;
        return (
          <g key={n}>
            <text x={x0 - 18} y={y + 22} textAnchor="end" fontSize={22} fontWeight={n === w.top ? 850 : 650} fill={t.ink}>{PLACES[n].name}</text>
            <rect x={x0} y={y + 3} width={x1 - x0} height={24} rx={6} fill={t.track} />
            <rect x={x0} y={y + 3} width={Math.max(4, ((x1 - x0) * w.p[n]) / 100)} height={24} rx={6} fill={PLACES[n].colour} />
            <rect x={x0 + ((x1 - x0) * w.usual[n]) / 100 - 2} y={y - 3} width={4} height={36} fill={t.ink} />
            <text x={x1 + 16} y={y + 23} fontSize={23} fontWeight="800" fill={t.ink}>{pct(w.p[n])}</text>
          </g>
        );
      })}
      <rect x={300} y={S + 40 + 5 * 46 + 1} width={4} height={18} fill={t.ink} />
      <text x={314} y={S + 40 + 5 * 46 + 17} fontSize={18} fontWeight="600" fill={t.ink2}>Usual at this time of year</text>
    </svg>
  );
}

/* the five weeks: the likeliest place on its own colour, with its chance. The tiles share their two rows, so that the colours start at one
   height though one week's dates or place take two lines */
function MjoTiles({ t, phone, weeks, value, onChange }) {
  return (
    <div role="group" aria-label="Which week" style={{ display: 'grid', gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))`, gridTemplateRows: 'auto auto', columnGap: phone ? 5 : 8, margin: '4px 0 12px' }}>
      {weeks.map((w, i) => {
        const on = i === value;
        return (
          <button key={w.week} type="button" aria-pressed={on} onClick={() => onChange(i)} style={{
            border: 'none', cursor: 'pointer', padding: 0, textAlign: 'center', overflow: 'hidden', borderRadius: t.flat ? 8 : 14, background: t.track, color: t.ink,
            display: 'grid', gridRow: 'span 2', gridTemplateRows: 'subgrid', boxShadow: on ? `0 0 0 2.5px ${t.accent}` : 'none',
          }}>
            <span style={{ padding: phone ? '7px 2px 5px' : '8px 6px 7px', minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: phone ? 11.5 : 13, fontWeight: 800 }}>{`Week ${w.week}`}</span>
              <span style={{ display: 'block', fontSize: phone ? 10.5 : 12, fontWeight: 600, color: t.ink2, lineHeight: 1.25, marginTop: 1 }}>{weekDates(w).map((d) => <span key={d} style={{ display: 'inline-block', whiteSpace: 'nowrap' }}>{d}</span>)}</span>
            </span>
            <span style={{ display: 'grid', alignContent: 'center', justifyItems: 'center', gap: 1, minHeight: phone ? 50 : 46, padding: phone ? '4px 2px 5px' : '5px 6px 6px', background: PLACES[w.top].colour, color: '#fff', minWidth: 0 }}>
              <span data-tight="" style={{ fontSize: phone ? 11 : 13, fontWeight: 750, lineHeight: 1.15, maxWidth: '100%', overflowWrap: 'anywhere' }}>{PLACES[w.top].name}</span>
              <span style={{ fontSize: phone ? 13 : 15, fontWeight: 850, lineHeight: 1.15 }}>{pct(w.p[w.top])}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/* the week's five chances; the small line is what is usual at that time of year */
function Chances({ t, w }) {
  return (
    <div style={{ marginTop: 14 }}>
      <div style={{ fontSize: 12.5, fontWeight: 800, color: t.ink, marginBottom: 7 }}>Where it may be that week</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr) auto', gap: '7px 10px', alignItems: 'center', fontSize: 12, fontWeight: 650, color: t.ink3 }}>
        {[1, 2, 3, 4, 0].map((n) => (
          <React.Fragment key={n}>
            <span style={{ color: n === w.top ? t.ink : t.ink3, fontWeight: n === w.top ? 800 : 650 }}>{PLACES[n].name}</span>
            <span aria-hidden="true" style={{ position: 'relative', height: 11, borderRadius: 3, background: t.track }}>
              <span style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${Math.max(0.8, w.p[n])}%`, borderRadius: 3, background: PLACES[n].colour }} />
              <span style={{ position: 'absolute', top: -2, bottom: -2, width: 2, marginLeft: -1, left: `${w.usual[n]}%`, background: t.ink }} />
            </span>
            <span style={{ whiteSpace: 'nowrap', textAlign: 'right', color: t.ink, fontWeight: 750 }}>{pct(w.p[n])}</span>
          </React.Fragment>
        ))}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginTop: 8, fontSize: 11.5, fontWeight: 600, color: t.ink2 }}>
        <span aria-hidden="true" style={{ width: 2, height: 13, flexShrink: 0, background: t.ink }} />
        <span>Usual at this time of year</span>
      </div>
    </div>
  );
}

/* what has followed in the UK one to two weeks later; the place that is the likeliest that week stands out */
function UkTable({ t, uk, w }) {
  const T = ukRows(uk);
  if (!T) return null;
  const title = <div style={{ fontSize: 12.5, fontWeight: 800, color: t.ink, marginBottom: 6 }}>What has followed in the UK one to two weeks later</div>;
  const small = { margin: '7px 0 0', fontSize: 11.5, lineHeight: 1.45, fontWeight: 600, color: t.ink2 };
  if (!inWinter(w)) return <div style={{ marginTop: 16 }}>{title}<p style={small}>From April to October nothing in the UK's weather has followed it clearly.</p></div>;
  const head = { padding: '6px 6px', fontWeight: 800, color: t.ink, borderBottom: `2px solid ${t.line}`, alignSelf: 'end' };
  return (
    <div style={{ marginTop: 16 }}>
      {title}
      <div role="table" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.05fr) minmax(0, 1fr) minmax(0, 1fr)', fontSize: 12, fontWeight: 650, color: t.ink3, lineHeight: 1.3 }}>
        <span role="columnheader" style={{ ...head, paddingLeft: 8 }}>Storms over</span>
        <span role="columnheader" style={head}>West winds</span>
        <span role="columnheader" style={head}>Temperature</span>
        {T.rows.map((r, i) => {
          const on = r.k === w.top, line = i < T.rows.length - 1 ? `1px solid ${t.line}` : 'none', bg = on ? `${PLACES[r.k].colour}26` : 'transparent';
          const cell = (clear) => ({ padding: '7px 6px', background: bg, borderBottom: line, color: clear ? t.ink : t.ink2, fontWeight: clear ? 750 : 600 });
          return (
            <React.Fragment key={r.k}>
              <span role="rowheader" style={{ padding: '7px 6px 7px 8px', background: bg, borderBottom: line, borderLeft: `4px solid ${PLACES[r.k].colour}`, color: t.ink, fontWeight: on ? 800 : 650 }}>{r.name}</span>
              <span role="cell" style={cell(r.clear[0])}>{r.wind}</span>
              <span role="cell" style={cell(r.clear[1])}>{r.temp}</span>
            </React.Fragment>
          );
        })}
      </div>
      <p style={small}>{`From ${T.weeks} weeks, November to March, since ${uk.since}, each against the usual for its time of year. 50 of 100 would be no link: it tilts the odds a little, no more.`}</p>
    </div>
  );
}

function Key({ t, n }) {
  const line = (c, h, o = 1) => <span aria-hidden="true" style={{ width: 20, height: h, borderRadius: 2, background: c, opacity: o, flexShrink: 0 }} />;
  const items = [[line(t.ink, 2.5), 'Measured, the past 40 days'], [line(LINE_C, 4), 'Forecast'], [line(LINE_C, 1.5, 0.6), `Its ${n} members`],
    [<span key="c" aria-hidden="true" style={{ width: 11, height: 11, borderRadius: 99, border: `1.4px solid ${t.ink2}`, flexShrink: 0 }} />, 'Inside the circle: weak']];
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px 14px', margin: '8px 0 0' }}>
      {items.map(([el, label]) => <span key={label} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, fontWeight: 600, color: t.ink3 }}>{el}<span>{label}</span></span>)}
    </div>
  );
}

const swatch = (c, thin) => <svg width="26" height="12" aria-hidden="true"><line x1="1" x2="25" y1="6" y2="6" stroke={c} strokeWidth={thin ? 1.2 : 3.2} opacity={thin ? 0.6 : 1} /></svg>;
const dot = (c) => <svg width="26" height="12" aria-hidden="true"><circle cx="13" cy="6" r={5} fill={c} /></svg>;
const tick = (c) => <svg width="26" height="12" aria-hidden="true"><rect x="12" y="0" width="2" height="12" fill={c} /></svg>;

function infoFor(t, fc) {
  const n = fc.members.length, R = fc.record, half = R?.honest?.find(([a]) => a >= 40 && a <= 60);
  return [
    ['What it is', [
      'The Madden–Julian Oscillation is a vast area of thunderstorms and heavy rain over the tropics, with a dry, settled area beside it, that drifts east round the globe every 30 to 60 days. As it moves it bends the jet streams thousands of miles away, the North Atlantic’s included.',
    ]],
    ['How to read it', [
      'Each tile is a week, with the place where the storms are the likeliest to be and the chance of it. "Weak" means that no clear area of storms stands out.',
      [tick(t.ink), 'The small line on each bar is the usual chance at that time of year. A bar well past it is a real signal.'],
      'On the diagram the middle is weak, and the further out, the stronger. The storms normally travel anticlockwise: Indian Ocean, Indonesia, western Pacific, then the Americas and Africa. The small numbers are the eight phases that forecasters use.',
      [swatch(t.ink), 'What has been measured over the past 40 days (the Bureau of Meteorology\'s index).'],
      [dot(t.ink), 'The latest day measured.'],
      [swatch(LINE_C), 'The forecast. The week you have picked is the thick part, with its dates. As the forecast grows less sure, the line is drawn in towards the middle.'],
      [swatch(LINE_C, true), `The ${n} members of NOAA's GEFS: the same model run ${n} times from slightly different starts. The wider they fan out, the less sure the forecast is.`],
    ]],
    ['Why it matters for the UK', [
      'In winter the storms bend the Atlantic\'s jet stream one to two weeks later. After they were over the western Pacific, west winds have been weaker and the UK colder than usual a little more often; after they were over the Indian Ocean, milder. It tilts the odds a little, no more.',
    ]],
    ['How good it has been', [
      R && `Tested on ${R.starts} past forecasts since ${R.from.slice(0, 4)}: each year was forecast by a version that had never seen it.`,
      'The bars show how often the likeliest of the five was right. The tick is what a guess would get: always picking the one that was the most common at that time of year in recent years.',
      half && `The chances are tested too: where one of about ${Math.round(half[0] / 10) * 10}% was given, it came true ${half[1]} times in 100.`,
    ]],
    ['How it is made', [
      'NOAA\'s GEFS forecasts the winds near the ground and high up, and the heat given off by the cloud tops, all the way round the tropics. They are put through the index that forecasters use (Wheeler and Hendon\'s RMM), whose patterns we rebuilt from the measurements of 1979 to 2001.',
      'As a run goes on, GEFS pulls the storms towards the western Pacific. That is measured on its past forecasts and taken out, and what is left is believed only as far as it has come true before.',
    ]],
  ].map(([h, items]) => [h, items.filter(Boolean)]);
}

export function MjoView({ t, phone, m }) {
  const [info, setInfo] = useState(false);
  const [w, setW] = useState(0);
  const [picked, setPicked] = useState(null);              // a measured day pointed at
  const chart = useRef(null), width = useWidth(chart, phone ? 340 : 440), S = Math.max(260, Math.min(width, 500));
  const days = useMemo(() => m?.days || [], [m]), fc = m?.gefs, last = days[days.length - 1];
  if (!ready(m)) return <p style={{ fontSize: 13, color: t.ink2 }}>The MJO forecast is being worked out from the newest GEFS run: back soon.</p>;
  const weeks = fc.weeks, i = Math.min(w, weeks.length - 1), wk = weeks[i], say = mjoWords(wk, fc.record);
  const at = weeks.map((x, n) => ({ nothing: x.nothing, hit: fc.record?.hit?.[n], base: fc.record?.base?.[n] }));
  const source = `NOAA GEFS ${fmtDay(dayMs(fc.run.slice(0, 10)))} 00Z run (${fc.members.length} members, via AWS), corrected on its past forecasts. Measured: the Bureau of Meteorology's RMM index.`;
  const getSpec = () => ({
    name: `MJO_${fc.run.slice(0, 10)}`, W: 1080, H: 1350, light: t.light, count: weeks.length, current: i, delay: () => 2200,
    title: 'The Madden–Julian Oscillation (MJO)', label: (n) => `${weekLabel(weeks[n])}: ${mjoWords(weeks[n]).title}`, source, issued: issuedText(fc.run.replace('Z', ':00Z')),
    body: (ctx, n, b) => drawChart(ctx, b, <MjoPicture days={days} fc={fc} t={t} week={n} />),
  });
  const p = { margin: '4px 0 0', fontSize: 13, lineHeight: 1.45, fontWeight: 600, color: t.ink3 };
  const answer = (
    <div aria-live="polite">
      <div style={{ fontSize: 12, fontWeight: 750, color: t.ink2 }}>{weekLabel(wk)}</div>
      <div style={{ fontSize: phone ? 18 : 21, fontWeight: 850, lineHeight: 1.2, letterSpacing: '-0.01em', color: t.ink, margin: '3px 0 0' }}>{say.title}</div>
      <p style={p}>{say.chance}</p>
      {say.next && <p style={p}>{say.next}</p>}
      {say.record && <p style={p}>{say.record}</p>}
    </div>
  );
  const uk = <UkTable t={t} uk={fc.uk} w={wk} />, chances = <Chances t={t} w={wk} />;
  return (
    <div>
      <ChartHead t={t} phone={phone} title="The Madden–Julian Oscillation (MJO)" info infoOpen={info} onInfo={() => setInfo((x) => !x)}
        sub="Where the tropics' great area of storms is the likeliest to be in each of the next five weeks. In winter it can tilt the UK's weather one to two weeks later." right={<LrDownload t={t} getSpec={getSpec} />} />
      {info && <Explainer t={t} onClose={() => setInfo(false)} sections={infoFor(t, fc)} />}
      <MjoTiles t={t} phone={phone} weeks={weeks} value={i} onChange={(n) => { setW(n); setPicked(null); }} />
      <div style={{ display: 'grid', gap: phone ? 14 : 22, gridTemplateColumns: phone ? '1fr' : 'minmax(0, 1fr) minmax(250px, 1.1fr)', alignItems: 'start' }}>
        {phone && <div>{answer}{chances}</div>}
        <div style={{ minWidth: 0 }} ref={chart}>
          <MjoChart days={days} fc={fc} t={t} S={S} week={i} picked={picked} onWeek={(n) => { setW(n); setPicked(null); }} onDay={setPicked} />
          <Key t={t} n={fc.members.length} />
          <p style={{ margin: '8px 0 0', fontSize: 12.5, fontWeight: 700, color: t.ink, minHeight: 18 }}>{measuredWords(picked || last)}</p>
        </div>
        <div>
          {!phone && answer}
          {!phone && chances}
          {uk}
          <TrackRecord t={t} weeks={weeks} at={at} title="How often the likeliest was right" />
        </div>
      </div>
      <p style={{ margin: '12px 0 0', fontSize: 11.5, lineHeight: 1.45, color: t.ink2 }}>{source}</p>
    </div>
  );
}

/* the diagram on the screen: point at (or press) the dark line for that day's measurement, or press the forecast for its week */
function MjoChart({ days, fc, t, S, week, picked, onWeek, onDay }) {
  const spots = useMemo(() => {
    const { tail, path, P } = layout(days, fc, S);
    return [...tail.map((d) => ({ xy: P([d[1], d[2]]), day: d })), ...path.map((p) => ({ xy: P(p.z), week: p.week }))];
  }, [days, fc, S]);
  const at = (e) => {
    const box = e.currentTarget.getBoundingClientRect(), x = ((e.clientX - box.left) / box.width) * S, y = ((e.clientY - box.top) / box.height) * S;
    let best = null;
    for (const s of spots) { const d = Math.hypot(s.xy[0] - x, s.xy[1] - y); if (d < 24 && (!best || d < best.d)) best = { d, s }; }
    return best?.s;
  };
  return (
    <svg viewBox={`0 0 ${S} ${S}`} style={{ width: '100%', maxWidth: S, height: 'auto', display: 'block', margin: '0 auto', touchAction: 'pan-y', userSelect: 'none', cursor: 'crosshair' }} role="img" aria-label="The MJO phase diagram"
      onPointerMove={(e) => { if (e.pointerType === 'mouse') onDay(at(e)?.day || null); }}
      onPointerDown={(e) => { const s = at(e); if (s?.day) onDay(s.day); else if (s) onWeek(s.week); }}
      onPointerLeave={(e) => { if (e.pointerType === 'mouse') onDay(null); }}>
      <MjoDiagram days={days} fc={fc} t={t} S={S} week={week} picked={picked} />
    </svg>
  );
}
