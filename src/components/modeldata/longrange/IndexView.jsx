/* Long range, the NAO and the AO (10 Dec 2026; remade 26 Dec 2026 at the user's request: "make each Long Range forecast
   and model much much better"). Worked out by the server from NOAA GEFS and ECMWF's ensemble, corrected on their own past
   forecasts (tools/modeldata/mdata/lr_gefs.py).

   The five weeks are tiles, as on the weekly maps; the week picked says in words what it looks like, how sure that is and
   how often such forecasts have been right. The chart has the measured index, the forecast and how far off it may be, and
   turns grey where past forecasts were no better than the average. Beside it, what such weeks have meant for the UK at this
   time of year. What is said is worked out in indices.js. */
import React, { useMemo, useRef, useState } from 'react';
import { ChartHead, Explainer } from './LrInfo';
import LrDownload from './LrDownload';
import { greyOf, useWidth } from './MapViews';
import { WeekTiles, TrackRecord } from './WeeklyView';
import { weekLabel } from './weekly';
import { DAY, dayMs, fmtDay, issuedText, MON3, drawChart, chartWidth, CHART_H, diverging, rgb } from './lrCommon';
import { HALF, EIGHT, one, ready, daysGood, sideOf, indexWords, dayWords, ukRows } from './indices';

const FONT = 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
const LINE_C = '#2F7FE0', POS_C = '#C8435F', NEG_C = '#3778BD';
const TILE = diverging(['#B9D2EC', '#3778BD', '#1D3F8A'], ['#F1BEC8', '#C8435F', '#7E1F38']);

const IDX = {
  nao: {
    name: 'NAO', long: 'North Atlantic Oscillation', full: 1.5,
    pos: 'Positive: strong westerlies', neg: 'Negative: weak westerlies', posShort: 'Strong westerlies', negShort: 'Weak westerlies',
    what: 'The North Atlantic Oscillation is the see-saw of air pressure between Iceland and the Azores. When the Icelandic low is deep and the Azores high strong (positive NAO), a powerful jet stream drives Atlantic weather straight at the UK. When both are weak or reversed (negative NAO), the jet buckles and the westerlies stall.',
    why: 'In winter it is the single best guide to the UK\'s weather: a positive NAO brings mild, wet and windy spells, especially in the north and west; a negative NAO brings cold, drier and sometimes snowy spells, with winds from the north or east. In summer a positive NAO tends to mean more settled, warmer weather in the south.',
    strong: 'Above zero is positive, below zero negative; beyond ±1 it is a strong signal.',
    how: 'No forecasting centre publishes its NAO forecast as numbers anyone can use, so this one is worked out here. NOAA CPC\'s daily NAO is rebuilt from the height of the 500 hPa level, about 5.5 km up, over the northern hemisphere, and the forecasts are put through the same sum.',
  },
  ao: {
    name: 'AO', long: 'Arctic Oscillation', full: 3,
    pos: 'Positive: Arctic air held back', neg: 'Negative: Arctic air let loose', posShort: 'Arctic air held back', negShort: 'Arctic air let loose',
    what: 'The Arctic Oscillation is the see-saw of air pressure between the Arctic and the middle latitudes all the way round the hemisphere. It is closely tied to the polar vortex.',
    why: 'A positive AO keeps the coldest air bottled up over the Arctic and usually goes with mild, unsettled westerlies in the UK. A negative AO lets Arctic air leak south into North America, Europe or Asia; a strongly negative AO in winter raises the chance of cold spells in the UK, often after a sudden stratospheric warming.',
    strong: 'Above zero is positive, below zero negative; beyond ±2 it is a strong signal.',
    how: 'No forecasting centre publishes its AO forecast as numbers anyone can use, so this one is worked out here. NOAA CPC\'s daily AO is rebuilt from the air pressure at sea level over the northern hemisphere, and the forecasts are put through the same sum.',
  },
};

function infoFor(k, I) {
  const X = IDX[k], R = I.record || {}, n = daysGood(I) / 7;
  return [
    ['What it is', [X.what]],
    ['How to read it', [X.strong,
      'Each tile is a week. Pick one for what it looks like and how sure that is: "almost certainly" is a chance of 95% or more, "very likely" 85%, "likely" 70%, "leaning" 58%.',
      'On the chart the line up to today is what has been measured (NOAA\'s Climate Prediction Center), and the blue line after it the forecast. The true value has been inside the inner band half of the time, and inside the outer band 8 times in 10.',
      n < I.weeks.length && 'The chart turns grey where past forecasts that far ahead were no better than the average of recent years. No forecast is given there.']],
    ['Why it matters for the UK', [X.why]],
    ['How good it has been', [
      R.starts > 0 && `Tested on ${R.starts} past forecasts since ${R.from.slice(0, 4)}: each year was forecast by a version that had never seen it.`,
      'The bars show how often the forecast had the right sign for the week. The tick is what a guess would get: always picking the sign that was the more common at that time of year in recent years.']],
    ['How it is made', [X.how,
      I.check && `On ${I.check.days.toLocaleString('en-GB')} days tested the same way, the sum follows the official index closely: a correlation of ${I.check.r.toFixed(2)}, where 1 is perfect.`,
      'The forecast is the average of NOAA\'s GEFS ensemble (31 members), with ECMWF\'s (50 members) over the North Atlantic and Europe for the first two weeks. The model\'s own drift, measured on its past forecasts, is taken out, and what is left is believed only as far as it has come true before.']],
  ].map(([h, items]) => [h, items.filter(Boolean)]);
}

/* the chart: the measured index, the forecast with its two bands, and grey where there is none to be had. It is drawn
   as wide as the place it stands in (`width`, in pixels), so its lettering is 11 pixels at any width */
const daysBack = (width) => (width < 480 ? 30 : 60);
export function IndexChart({ d, k, t, width = 1000, week, pick, exportMode }) {
  const back = daysBack(width);
  const W = width, H = exportMode ? CHART_H : Math.round(Math.max(280, Math.min(340, W * 0.46))), L = exportMode ? 48 : 32, R = 10, TOP = 12, B = exportMode ? 74 : 26;
  const I = d[k], X_ = IDX[k];
  const S = useMemo(() => {
    const days = d.days.map(dayMs);
    const obs = (d.observed?.[k] || []).map(([day, v]) => [dayMs(day), v]).filter(([x]) => x >= days[0] - back * DAY && x <= days[0]);
    const since = (I.since || []).map(([day, v]) => [dayMs(day), v]);
    const good = daysGood(I);
    const line = I.line.map((p, i) => (p ? { x: days[i], v: p[0], s: p[1], i } : null)).filter((p) => p && p.i <= good);
    return { days, obs, since, line, good };
  }, [d, k, I, back]);
  const { days, obs, since, line, good } = S;
  const x0 = days[0] - back * DAY, x1 = days[days.length - 1];
  const vals = [...obs.map(([, v]) => v), ...since.map(([, v]) => v), ...line.flatMap((p) => [p.v - EIGHT * p.s, p.v + EIGHT * p.s])];
  const lim = Math.max(2, Math.ceil(Math.max(0, ...vals.map(Math.abs)) - 0.05));
  const X = (ms) => L + ((ms - x0) / (x1 - x0)) * (W - L - R);
  const Y = (v) => TOP + ((lim - Math.max(-lim, Math.min(lim, v))) / (2 * lim)) * (H - TOP - B);
  const path = (pts) => pts.map(([x, v], i) => `${i ? 'L' : 'M'}${X(x).toFixed(1)},${Y(v).toFixed(1)}`).join('');
  const band = (z) => (line.length > 1 ? `${path(line.map((p) => [p.x, p.v + z * p.s]))}${path([...line].reverse().map((p) => [p.x, p.v - z * p.s])).replace('M', 'L')}Z` : '');
  const lastObs = obs[obs.length - 1];
  const start = [...(lastObs ? [lastObs] : []), ...since, ...line.map((p) => [p.x, p.v])];
  const months = [];
  for (let m = new Date(x0), ms = Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1); ms < x1; ms = Date.UTC(new Date(ms).getUTCFullYear(), new Date(ms).getUTCMonth() + 1, 1)) months.push(ms);
  const ticks = [];
  for (let v = -lim; v <= lim; v += lim > 3 ? 2 : 1) ticks.push(v);
  if (!ticks.includes(0)) ticks.push(0);
  const fs = exportMode ? 15 : 11, bg = t.light ? '#fff' : '#0E1624', bottom = H - B;
  const grey = rgb(greyOf(t.light)), gx = X(days[good]);
  const wx = week != null ? [X(days[7 * week]), X(days[Math.min(days.length - 1, 7 * week + 7)])] : null;
  const cut = lastObs ? X(lastObs[0]) : L;
  // the two names stand left of where the forecast begins; the sign can be read off the scale where there is no room for it
  const tight = cut - L < 165, halo = { stroke: bg, strokeWidth: 3, paintOrder: 'stroke', strokeLinejoin: 'round' };
  const keyItem = (x, label, el) => <g key={label}>{el(x)}<text x={x + 34} y={H - 13} fontSize={fs} fill={t.ink3}>{label}</text></g>;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={exportMode ? W : undefined} height={exportMode ? H : undefined} fontFamily={FONT} role="img" aria-label={`${X_.long} (${X_.name})`}
      style={exportMode ? undefined : { width: '100%', height: 'auto', display: 'block', touchAction: 'pan-y', userSelect: 'none' }}>
      {exportMode && <rect x={0} y={0} width={W} height={H} fill={bg} rx={12} />}
      <rect x={L} y={TOP} width={W - L - R} height={Y(0) - TOP} fill={POS_C} opacity={0.07} />
      <rect x={L} y={Y(0)} width={W - L - R} height={bottom - Y(0)} fill={NEG_C} opacity={0.07} />
      {good < days.length - 1 && <rect x={gx} y={TOP} width={X(x1) - gx} height={bottom - TOP} fill={grey} opacity={t.light ? 0.75 : 0.6} />}
      {ticks.filter((v) => v !== 0).map((v) => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke={t.line} />
          <text x={L - 6} y={Y(v) + 4} textAnchor="end" fontSize={fs} fill={t.ink2}>{v > 0 ? `+${v}` : `−${-v}`}</text>
        </g>
      ))}
      <text x={L - 6} y={Y(0) + 4} textAnchor="end" fontSize={fs} fill={t.ink2}>0</text>
      {months.map((ms) => (
        <g key={ms}>
          <line x1={X(ms)} x2={X(ms)} y1={TOP} y2={bottom} stroke={t.line} strokeDasharray="2 4" />
          <text x={X(ms) + 4} y={bottom + (exportMode ? 19 : 15)} fontSize={fs} fontWeight="650" fill={t.ink2}>{MON3[new Date(ms).getUTCMonth()]}</text>
        </g>
      ))}
      {wx && <rect x={wx[0]} y={TOP + 1} width={wx[1] - wx[0]} height={bottom - TOP - 2} fill={t.accent} fillOpacity={0.09} stroke={t.accent} strokeWidth={1.6} rx={3} />}
      <path d={band(EIGHT)} fill={LINE_C} opacity={0.17} />
      <path d={band(HALF)} fill={LINE_C} opacity={0.27} />
      <line x1={L} x2={W - R} y1={Y(0)} y2={Y(0)} stroke={t.ink2} strokeWidth={1.3} />
      <path d={path(start)} fill="none" stroke={LINE_C} strokeWidth={exportMode ? 3.6 : 2.8} strokeLinejoin="round" />
      <path d={path(obs)} fill="none" stroke={t.ink} strokeWidth={exportMode ? 3 : 2.3} strokeLinejoin="round" />
      <line x1={cut} x2={cut} y1={TOP} y2={bottom} stroke={t.ink} opacity={0.4} />
      <text x={L + 6} y={TOP + (exportMode ? 19 : 14)} fontSize={fs} fontWeight="700" {...halo} fill={POS_C}>{tight ? X_.posShort : X_.pos}</text>
      <text x={L + 6} y={bottom - 8} fontSize={fs} fontWeight="700" {...halo} fill={NEG_C}>{tight ? X_.negShort : X_.neg}</text>
      {pick != null && line.find((p) => p.i === pick) && (
        <g>
          <line x1={X(days[pick])} x2={X(days[pick])} y1={TOP} y2={bottom} stroke={LINE_C} strokeDasharray="3 3" />
          <circle cx={X(days[pick])} cy={Y(I.line[pick][0])} r={5} fill={LINE_C} stroke={bg} strokeWidth={2} />
        </g>
      )}
      {exportMode && [
        keyItem(L, 'Measured', (x) => <line x1={x} x2={x + 26} y1={H - 18} y2={H - 18} stroke={t.ink} strokeWidth={3} />),
        keyItem(L + 125, 'Forecast', (x) => <line x1={x} x2={x + 26} y1={H - 18} y2={H - 18} stroke={LINE_C} strokeWidth={3.6} />),
        keyItem(L + 245, 'Inside half of the time', (x) => <rect x={x} y={H - 26} width={26} height={16} fill={LINE_C} opacity={0.42} />),
        keyItem(L + 450, '8 times in 10', (x) => <rect x={x} y={H - 26} width={26} height={16} fill={LINE_C} opacity={0.17} />),
        good < days.length - 1 && keyItem(L + 600, 'No better than the average', (x) => <rect x={x} y={H - 26} width={26} height={16} fill={grey} />),
      ]}
    </svg>
  );
}

function Key({ t, grey }) {
  const box = (bg, o) => <span aria-hidden="true" style={{ width: 20, height: 11, borderRadius: 3, background: bg, opacity: o, flexShrink: 0 }} />;
  const line = (c) => <span aria-hidden="true" style={{ width: 20, height: 3, borderRadius: 2, background: c, flexShrink: 0 }} />;
  const items = [[line(t.ink), 'Measured'], [line(LINE_C), 'Forecast'], [box(LINE_C, 0.42), 'Inside half of the time'], [box(LINE_C, 0.17), '8 times in 10'], grey && [box(rgb(greyOf(t.light)), 1), 'No better than the average']].filter(Boolean);
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px 14px', margin: '6px 0 0' }}>
      {items.map(([el, label]) => <span key={label} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, fontWeight: 600, color: t.ink3 }}>{el}<span>{label}</span></span>)}
    </div>
  );
}

/* what clearly positive and clearly negative weeks have meant for the UK at this time of year; the side expected stands out */
function UkTable({ t, uk, month, side }) {
  const T = ukRows(uk, month);
  if (!T) return null;
  const head = { pos: ['Positive weeks', POS_C], neg: ['Negative weeks', NEG_C] };
  const cell = (s) => ({ padding: '6px 8px', background: side === s ? `${head[s][1]}22` : 'transparent', minWidth: 0 });
  return (
    <div style={{ marginTop: 16 }}>
      <div style={{ fontSize: 12.5, fontWeight: 800, color: t.ink, marginBottom: 6 }}>What it has meant for the UK at this time of year</div>
      <div role="table" style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr) minmax(0, 1fr)', fontSize: 12, fontWeight: 650, color: t.ink3, lineHeight: 1.3 }}>
        <span role="columnheader" />
        {['pos', 'neg'].map((s) => (
          <span key={s} role="columnheader" style={{ ...cell(s), borderRadius: '8px 8px 0 0', fontWeight: 800, color: t.ink, borderBottom: `2.5px solid ${head[s][1]}` }}>{head[s][0]}</span>
        ))}
        {T.rows.map((r, i) => (
          <React.Fragment key={r.v}>
            <span role="rowheader" style={{ padding: '6px 8px 6px 0', color: t.ink2, borderBottom: i < 2 ? `1px solid ${t.line}` : 'none' }}>{r.name}</span>
            {['pos', 'neg'].map((s) => (
              <span key={s} role="cell" style={{ ...cell(s), color: r.clear[s] ? t.ink : t.ink2, borderBottom: i < 2 ? `1px solid ${t.line}` : 'none', borderRadius: i === 2 ? '0 0 8px 8px' : 0 }}>{r[s]}</span>
            ))}
          </React.Fragment>
        ))}
      </div>
      <p style={{ margin: '7px 0 0', fontSize: 11.5, lineHeight: 1.45, fontWeight: 600, color: t.ink2 }}>{`From ${T.weeks.pos} clearly positive and ${T.weeks.neg} clearly negative weeks since 1990 (above +0.5 and below −0.5), against a usual week.`}</p>
    </div>
  );
}

export function IndexView({ t, phone, d, k }) {
  const [info, setInfo] = useState(false);
  const [w, setW] = useState(0);
  const [pick, setPick] = useState(null);
  const chart = useRef(null), width = Math.max(260, useWidth(chart, phone ? 340 : 600));
  const X = IDX[k];
  if (!ready(d, k)) return <p style={{ fontSize: 13, color: t.ink2 }}>{`The ${X.name} forecast is being worked out from the newest GEFS run: back soon.`}</p>;
  const I = d[k], weeks = I.weeks, wk = weeks[w], say = indexWords(wk, I.record), good = daysGood(I);
  const run = dayMs(d.run.slice(0, 10)), late = d.run_late && d.run_late !== d.run ? dayMs(d.run_late.slice(0, 10)) : null;
  const obs = d.observed?.[k] || [], last = obs[obs.length - 1];
  const source = `NOAA GEFS ${fmtDay(run)} 00Z run (31 members, via AWS${late ? `; weeks 3 to 5 from the ${fmtDay(late)} run` : ''})${d.ecmwf ? ', with ECMWF\'s ensemble (50 members) for weeks 1 and 2' : ''}, corrected on their past forecasts. Measured: NOAA Climate Prediction Center.`;
  const at = weeks.map((x, i) => ({ d: x.index, nothing: x.index == null || x.nothing, hit: I.record?.hit?.[i], base: I.record?.base?.[i] }));
  const onMove = (e) => {
    const box = e.currentTarget.getBoundingClientRect(), back = daysBack(width), days = d.days.map(dayMs);
    const ms = days[0] - back * DAY + ((((e.clientX - box.left) / box.width) * width - 32) / (width - 42)) * (days[days.length - 1] - days[0] + back * DAY);
    const i = Math.round((ms - days[0]) / DAY);
    setPick(i >= 0 && i < days.length ? i : null);
    if (e.type === 'pointerdown' && i > 0 && i < days.length) setW(Math.min(weeks.length - 1, Math.floor((i - 0.5) / 7)));
  };
  const getSpec = () => ({
    name: `${X.name}_forecast_${d.run.slice(0, 10)}`, W: 1600, H: 1000, light: t.light, count: weeks.length, current: w, delay: () => 2200,
    title: `${X.long} (${X.name})`, label: (n) => `${weekLabel(weeks[n])}: ${indexWords(weeks[n], I.record).title}`, source, issued: issuedText(d.run.replace('Z', ':00Z')),
    body: (ctx, n, b) => drawChart(ctx, b, <IndexChart d={d} k={k} t={t} week={n} width={chartWidth(b)} exportMode />),
  });
  const p = { margin: '4px 0 0', fontSize: 13, lineHeight: 1.45, fontWeight: 600, color: t.ink3 };
  const answer = (
    <div aria-live="polite">
      <div style={{ fontSize: 12, fontWeight: 750, color: t.ink2 }}>{weekLabel(wk)}</div>
      <div style={{ fontSize: phone ? 18 : 21, fontWeight: 850, lineHeight: 1.2, letterSpacing: '-0.01em', color: t.ink, margin: '3px 0 0' }}>{say.title}</div>
      {say.chance && <p style={p}>{say.chance}</p>}
      {say.record && <p style={p}>{say.record}</p>}
    </div>
  );
  const day = pick != null ? dayWords(d, k, pick) : null;
  const uk = <UkTable t={t} uk={I.uk} month={new Date(dayMs(wk.from.slice(0, 10)) + 3 * DAY).getUTCMonth() + 1} side={sideOf(wk)} />;
  const under = !phone && width < 520;                     // a tablet: the words beside the chart are longer than it, so the table goes under it
  return (
    <div>
      <ChartHead t={t} phone={phone} title={`${X.long} (${X.name})`} info infoOpen={info} onInfo={() => setInfo((x) => !x)}
        sub={`Whether the ${X.name} looks positive or negative in each of the next five weeks, and how sure that is.`} right={<LrDownload t={t} getSpec={getSpec} />} />
      {info && <Explainer t={t} onClose={() => setInfo(false)} sections={infoFor(k, I)} />}
      <WeekTiles t={t} phone={phone} weeks={weeks} at={at} value={w} onChange={(i) => { setW(i); setPick(null); }} col={(v) => TILE(v / X.full)} fmt={one} />
      <div style={{ display: 'grid', gap: phone ? 10 : 18, gridTemplateColumns: phone ? '1fr' : 'minmax(0, 1.35fr) minmax(250px, 1fr)', alignItems: 'start' }}>
        {phone && answer}
        <div style={{ minWidth: 0 }}>
          <div ref={chart} onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={(e) => { if (e.pointerType === 'mouse') setPick(null); }} style={{ cursor: 'crosshair' }}>
            <IndexChart d={d} k={k} t={t} width={width} week={w} pick={pick} />
          </div>
          <Key t={t} grey={good < d.days.length - 1} />
          <p style={{ margin: '8px 0 0', fontSize: 12.5, fontWeight: 700, color: t.ink, minHeight: 18 }}>
            {day || (last ? `Measured on ${fmtDay(dayMs(last[0]))}: ${one(last[1])}. ${phone ? 'Press' : 'Point at'} the chart for any day's forecast.` : '')}
          </p>
          {under && uk}
        </div>
        <div>
          {!phone && answer}
          {!under && uk}
          <TrackRecord t={t} weeks={weeks} at={at} title="How often past forecasts were right" />
        </div>
      </div>
      <p style={{ margin: '12px 0 0', fontSize: 11.5, lineHeight: 1.45, color: t.ink2 }}>{source}</p>
    </div>
  );
}
