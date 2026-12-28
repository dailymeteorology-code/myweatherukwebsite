/* Long range, El Nino and La Nina (10 Dec 2026; remade 26 Dec 2026 at the user's request: "make each Long Range forecast
   and model much much better"). Until now it showed the plain average of the seasonal models, which do not all start from
   the sea as it is. The server now puts the forecast together from the newest week measured, the models and what has
   usually followed (tools/modeldata/mdata/lr_enso.py).

   The next eight months are tiles, as the weeks are in the other views; the month picked says in words how sure it is, with
   the chances of El Nino, neither and La Nina, and how often such forecasts have been right. The chart has every week
   measured, the forecast and how far off it may be. What is said is worked out in enso.js. */
import React, { useMemo, useRef, useState } from 'react';
import { ChartHead, Explainer } from './LrInfo';
import LrDownload from './LrDownload';
import { useWidth } from './MapViews';
import { WeekTiles, TrackRecord } from './WeeklyView';
import { DAY, dayMs, issuedText, MON3, ymLong, drawChart, chartWidth, CHART_H, diverging } from './lrCommon';
import { HALF, EIGHT, ready, deg, pct, sideOf, chances, monthWords, nowWords, aheadWords, pointWords, ukRows } from './enso';

const FONT = 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
const LINE_C = '#2F7FE0', WARM = '#C8435F', COLD = '#3778BD';
const TILE = diverging(['#B9D2EC', '#3778BD', '#1D3F8A'], ['#F1BEC8', '#C8435F', '#7E1F38']);
const FULL = 3;                                            // deg C from normal at a tile's full colour
const midOf = (ym) => Date.UTC(+ym.slice(0, 4), +ym.slice(4) - 1, 15), monthOf = (ym) => [Date.UTC(+ym.slice(0, 4), +ym.slice(4) - 1, 1), Date.UTC(+ym.slice(0, 4), +ym.slice(4), 1)];

/* Drawn as wide as the place it stands in (`width`, in pixels), so its lettering is 11 pixels at any width */
const span = (o, width) => {
  const last = dayMs(o.week[0]), end = monthOf(o.months[o.months.length - 1].ym)[1];
  return [last - (width < 480 ? 150 : 400) * DAY, end];
};
export function EnsoChart({ o, t, width = 1000, month, pick, exportMode }) {
  const W = width, H = exportMode ? CHART_H : Math.round(Math.max(280, Math.min(350, W * 0.5))), L = exportMode ? 48 : 32, R = 10, TOP = 12, B = exportMode ? 74 : 26;
  const [x0, x1] = span(o, exportMode ? 1000 : width);
  const weeks = o.weeks.map(([d, v]) => ({ kind: 'week', day: d, x: dayMs(d), v })).filter((p) => p.x >= x0);
  const line = [{ x: dayMs(o.week[0]), v: o.week[1], sd: 0 }, ...o.months.map((m) => ({ x: midOf(m.ym), v: m.v, sd: m.sd })).filter((p) => p.x > dayMs(o.week[0]))];
  const vals = [...weeks.map((p) => p.v), ...line.flatMap((p) => [p.v - EIGHT * p.sd, p.v + EIGHT * p.sd])];
  const lo = Math.min(-1, Math.floor(Math.min(...vals) - 0.05)), hi = Math.max(1, Math.ceil(Math.max(...vals) + 0.05));
  const X = (ms) => L + ((ms - x0) / (x1 - x0)) * (W - L - R), Y = (v) => TOP + ((hi - v) / (hi - lo)) * (H - TOP - B);
  const path = (pts) => pts.map(([x, v], i) => `${i ? 'L' : 'M'}${X(x).toFixed(1)},${Y(v).toFixed(1)}`).join('');
  const band = (z) => `${path(line.map((p) => [p.x, p.v + z * p.sd]))}${path([...line].reverse().map((p) => [p.x, p.v - z * p.sd])).replace('M', 'L')}Z`;
  const months = [];
  for (let d = new Date(x0), ms = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); ms < x1; ms = Date.UTC(new Date(ms).getUTCFullYear(), new Date(ms).getUTCMonth() + 1, 1)) months.push(ms);
  const fs = exportMode ? 15 : 11, every = Math.ceil((exportMode ? 48 : 34) / ((W - L - R) / ((x1 - x0) / (30.4 * DAY)))), bottom = H - B, bg = t.light ? '#fff' : '#0E1624';
  const named = months.filter((ms) => (new Date(ms).getUTCMonth() % every) === 0);
  const ticks = [];
  for (let v = lo; v <= hi; v++) ticks.push(v);
  const box = month != null ? monthOf(o.months[month].ym).map(X) : null;
  const warmTop = Y(hi), coldTop = Y(-0.5), last = weeks[weeks.length - 1];
  /* each of the two names stands as far left as the lines leave it room, and where none is left, where they come least near it */
  const reach = [...weeks.map((p) => [X(p.x), Y(p.v), Y(p.v)]), ...line.map((p) => [X(p.x), Y(p.v + EIGHT * p.sd), Y(p.v - EIGHT * p.sd)])];
  const name = (text, y, side) => {
    const w = text.length * fs * 0.62, gap = (x) => {
      let g = Infinity;
      for (let i = 1; i < reach.length; i++) {
        const a = reach[i - 1], b = reach[i];
        for (const q of [x - 6, x + w + 6].map((e) => Math.max(a[0], Math.min(b[0], e)))) {
          if (q < x - 6 || q > x + w + 6) continue;
          const at = a[side] + (b[side] - a[side]) * (b[0] > a[0] ? (q - a[0]) / (b[0] - a[0]) : 0);
          g = Math.min(g, side === 1 ? at - (y + 0.3 * fs) : y - 0.85 * fs - at);
        }
      }
      return g;
    };
    const at = [];
    for (let x = L + 6; x + w <= W - R - 6 || !at.length; x += 8) at.push([x, gap(x)]);
    return { x: (at.find((c) => c[1] >= 5) || at.reduce((m, c) => (c[1] > m[1] ? c : m)))[0], y };
  };
  const halo = { fontSize: fs, fontWeight: 700, stroke: bg, strokeWidth: 3, paintOrder: 'stroke', strokeLinejoin: 'round' };
  const keyItem = (x, label, el) => <g key={label}>{el(x)}<text x={x + 34} y={H - 13} fontSize={fs} fill={t.ink3}>{label}</text></g>;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={exportMode ? W : undefined} height={exportMode ? H : undefined} fontFamily={FONT} role="img" aria-label="The sea temperature in the central Pacific, measured and forecast"
      style={exportMode ? undefined : { width: '100%', height: 'auto', display: 'block', touchAction: 'pan-y', userSelect: 'none' }}>
      {exportMode && <rect x={0} y={0} width={W} height={H} fill={bg} rx={12} />}
      <rect x={L} y={warmTop} width={W - L - R} height={Y(0.5) - warmTop} fill={WARM} opacity={0.07} />
      <rect x={L} y={coldTop} width={W - L - R} height={bottom - coldTop} fill={COLD} opacity={0.07} />
      {ticks.map((v) => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke={v ? t.line : t.ink2} strokeWidth={v ? 1 : 1.3} />
          <text x={L - 6} y={Y(v) + 4} textAnchor="end" fontSize={fs} fill={t.ink2}>{v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '0'}</text>
        </g>
      ))}
      {[[0.5, WARM], [-0.5, COLD]].map(([v, c]) => <line key={v} x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke={c} strokeDasharray="5 4" strokeWidth={1.3} />)}
      {named.map((ms) => (
        <g key={ms}>
          <line x1={X(ms)} x2={X(ms)} y1={TOP} y2={bottom} stroke={t.line} strokeDasharray="2 4" />
          {X(ms) < W - R - 22 && <text x={X(ms) + 4} y={bottom + (exportMode ? 19 : 15)} fontSize={fs} fontWeight="650" fill={t.ink2}>{MON3[new Date(ms).getUTCMonth()]}</text>}
        </g>
      ))}
      {box && <rect x={box[0]} y={TOP + 1} width={Math.max(2, box[1] - box[0])} height={bottom - TOP - 2} fill={t.accent} fillOpacity={0.09} stroke={t.accent} strokeWidth={1.6} rx={3} />}
      <path d={band(EIGHT)} fill={LINE_C} opacity={0.17} />
      <path d={band(HALF)} fill={LINE_C} opacity={0.27} />
      <path d={path(line.map((p) => [p.x, p.v]))} fill="none" stroke={LINE_C} strokeWidth={exportMode ? 3.6 : 2.8} strokeLinejoin="round" />
      <path d={path(weeks.map((p) => [p.x, p.v]))} fill="none" stroke={t.ink} strokeWidth={exportMode ? 3 : 2.3} strokeLinejoin="round" />
      <line x1={X(last.x)} x2={X(last.x)} y1={TOP} y2={bottom} stroke={t.ink} opacity={0.4} />
      <text {...name('El Niño (above +0.5)', TOP + (exportMode ? 19 : 14), 1)} {...halo} fill={WARM}>El Niño (above +0.5)</text>
      <text {...name('La Niña (below −0.5)', bottom - 8, 2)} {...halo} fill={COLD}>La Niña (below −0.5)</text>
      {pick && (
        <g>
          <line x1={X(pick.x)} x2={X(pick.x)} y1={TOP} y2={bottom} stroke={pick.kind === 'week' ? t.ink : LINE_C} strokeDasharray="3 3" />
          <circle cx={X(pick.x)} cy={Y(pick.v)} r={5} fill={pick.kind === 'week' ? t.ink : LINE_C} stroke={bg} strokeWidth={2} />
        </g>
      )}
      {exportMode && [
        keyItem(L, 'Measured', (x) => <line x1={x} x2={x + 26} y1={H - 18} y2={H - 18} stroke={t.ink} strokeWidth={3} />),
        keyItem(L + 125, 'Forecast', (x) => <line x1={x} x2={x + 26} y1={H - 18} y2={H - 18} stroke={LINE_C} strokeWidth={3.6} />),
        keyItem(L + 245, 'Inside half of the time', (x) => <rect x={x} y={H - 26} width={26} height={16} fill={LINE_C} opacity={0.42} />),
        keyItem(L + 450, '8 times in 10', (x) => <rect x={x} y={H - 26} width={26} height={16} fill={LINE_C} opacity={0.17} />),
      ]}
    </svg>
  );
}

function Key({ t }) {
  const box = (o) => <span aria-hidden="true" style={{ width: 20, height: 11, borderRadius: 3, background: LINE_C, opacity: o, flexShrink: 0 }} />;
  const line = (c) => <span aria-hidden="true" style={{ width: 20, height: 3, borderRadius: 2, background: c, flexShrink: 0 }} />;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px 14px', margin: '6px 0 0' }}>
      {[[line(t.ink), 'Measured'], [line(LINE_C), 'Forecast'], [box(0.42), 'Inside half of the time'], [box(0.17), '8 times in 10']].map(([el, label]) => (
        <span key={label} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, fontWeight: 600, color: t.ink3 }}>{el}<span>{label}</span></span>
      ))}
    </div>
  );
}

/* the month's three chances: a bar each, so that none is lost when it is small */
function Chances({ t, m }) {
  const c = chances(m), rows = [['El Niño', c.nino, WARM], ['Neutral', c.none, t.light ? '#8A94A6' : '#8896AC'], ['La Niña', c.nina, COLD]];
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr) auto', gap: '6px 10px', alignItems: 'center', margin: '10px 0 2px', fontSize: 12.5, fontWeight: 700, color: t.ink3 }}>
      {rows.map(([name, p, col]) => (
        <React.Fragment key={name}>
          <span style={{ whiteSpace: 'nowrap' }}>{name}</span>
          <span aria-hidden="true" style={{ height: 11, borderRadius: 3, background: t.track, overflow: 'hidden' }}><span style={{ display: 'block', height: '100%', width: `${p}%`, background: col }} /></span>
          <span style={{ whiteSpace: 'nowrap', textAlign: 'right', color: t.ink }}>{pct(p)}</span>
        </React.Fragment>
      ))}
    </div>
  );
}

/* what such winters have meant for England; the side it is on now stands out */
function UkTable({ t, uk, side }) {
  const rows = ukRows(uk);
  if (!rows) return null;
  const head = { nino: ['El Niño winters', WARM], nina: ['La Niña winters', COLD] };
  const cell = (s) => ({ padding: '6px 8px', background: side === s ? `${head[s][1]}22` : 'transparent', minWidth: 0 });
  return (
    <div style={{ marginTop: 16 }}>
      <div style={{ fontSize: 12.5, fontWeight: 800, color: t.ink, marginBottom: 6 }}>What such winters have meant for the UK</div>
      <div role="table" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.2fr) minmax(0, 1fr) minmax(0, 1fr)', fontSize: 12, fontWeight: 650, color: t.ink3, lineHeight: 1.3 }}>
        <span role="columnheader" />
        {['nino', 'nina'].map((s) => <span key={s} role="columnheader" style={{ ...cell(s), borderRadius: '8px 8px 0 0', fontWeight: 800, color: t.ink, borderBottom: `2.5px solid ${head[s][1]}` }}>{head[s][0]}</span>)}
        {rows.map((r, i) => (
          <React.Fragment key={r.key}>
            <span role="rowheader" style={{ padding: '6px 8px 6px 0', color: t.ink2, borderBottom: i < rows.length - 1 ? `1px solid ${t.line}` : 'none' }}>{r.name}</span>
            {['nino', 'nina'].map((s) => (
              <span key={s} role="cell" style={{ ...cell(s), color: r.clear[s] ? t.ink : t.ink2, borderBottom: i < rows.length - 1 ? `1px solid ${t.line}` : 'none', borderRadius: i === rows.length - 1 ? '0 0 8px 8px' : 0 }}>{r[s]}</span>
            ))}
          </React.Fragment>
        ))}
      </div>
      <p style={{ margin: '7px 0 0', fontSize: 11.5, lineHeight: 1.45, fontWeight: 600, color: t.ink2 }}>{`From ${uk.nino} El Niño and ${uk.nina} La Niña winters since ${uk.since}, against what was usual at the time. Central England temperature and England and Wales rain (Met Office).`}</p>
    </div>
  );
}

/* the strongest events of the weekly record, the highest week of each */
function Strongest({ t, top, since }) {
  if (!top?.length) return null;
  const warm = top[0].v > 0, max = Math.max(...top.map((e) => Math.abs(e.v)));
  return (
    <div style={{ marginTop: 16 }}>
      <div style={{ fontSize: 12.5, fontWeight: 800, color: t.ink, marginBottom: 7 }}>{warm ? `The strongest El Niños since ${since}` : `The strongest La Niñas since ${since}`}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr) auto', gap: '7px 10px', alignItems: 'center', fontSize: 12, fontWeight: 650, color: t.ink3 }}>
        {top.map((e) => (
          <React.Fragment key={e.years}>
            <span style={{ whiteSpace: 'nowrap' }} translate="no">{e.years}</span>
            <span aria-hidden="true" style={{ height: 9, borderRadius: 3, background: t.track, overflow: 'hidden' }}><span style={{ display: 'block', height: '100%', width: `${(Math.abs(e.v) / max) * 100}%`, borderRadius: 3, background: warm ? WARM : COLD }} /></span>
            <span style={{ whiteSpace: 'nowrap', color: t.ink }}>{`${deg(e.v)} °C`}</span>
          </React.Fragment>
        ))}
      </div>
      <p style={{ margin: '7px 0 0', fontSize: 11.5, lineHeight: 1.45, fontWeight: 600, color: t.ink2 }}>{warm ? 'The warmest week of each, against the 1991–2020 normal.' : 'The coldest week of each, against the 1991–2020 normal.'}</p>
    </div>
  );
}

function infoFor(e) {
  const o = e.outlook, R = o.record || {}, four = (a) => a.slice(0, 4).reduce((x, y) => x + y, 0) / 4;
  const better = R.miss?.length >= 4 ? Math.round(100 * (1 - four(R.miss) / four(R.miss_models))) : 0;
  return [
    ['What it is', ['El Niño and La Niña are the warm and cold swings of the tropical Pacific Ocean that come every few years. They are measured by the sea temperature along the equator south of Hawaii, the Niño 3.4 area. Half a degree or more above normal is El Niño, half a degree or more below is La Niña. From 1.5 °C it is strong, from 2 °C very strong.']],
    ['How to read it', [
      'Each tile is a month: red is warmer than normal, blue colder. Pick a month for the chances of El Niño, La Niña and neither.',
      'On the chart the line up to today is every week as measured, and the blue line after it the forecast. The true value has been inside the inner band half of the time, and inside the outer band 8 times in 10.',
      'The words say how sure it is: "almost certainly" is a chance of 95% or more, "very likely" 85%, "likely" 70%, "leaning" 58%.']],
    ['Why it matters for the UK', [
      'It moves the weather of much of the world, but its pull on the UK is weak. El Niño winters have more often started mild and wet, in November and December. For January to March the record since 1950 shows no clear difference.']],
    ['How good it has been', [
      R.starts > 0 && `Tested on ${R.starts + R.more} past forecasts since ${R.more_from}: each year was forecast by a version that had never seen it.`,
      better > 0 && `Over the first four months it was ${better}% closer to what was measured than the average of the models, which this page showed until December 2026.`,
      'The bars show how often the forecast had the right one of the three. The tick is what you would get by saying that it stays as it is.']],
    ['How it is made', [
      'It is put together from three things: the newest week measured, the average of all the seasonal models, and what has usually followed such a week at that time of year.',
      'The models do not all start from the sea as it is, and they keep El Niño and La Niña too strong for too long. Both are measured on their past forecasts and taken out.',
      `The models this month: ${e.models.map((m) => `${m.name} (${m.members.length})`).join(', ')}. In brackets, how many forecasts each has made.`]],
  ].map(([h, items]) => [h, items.filter(Boolean)]);
}

export function EnsoView({ t, phone, e }) {
  const [info, setInfo] = useState(false);
  const [w, setW] = useState(0);
  const [pick, setPick] = useState(null);
  const chart = useRef(null), width = Math.max(260, useWidth(chart, phone ? 340 : 600));
  const good = ready(e), o = e?.outlook;
  const points = useMemo(() => (good ? [...o.weeks.map(([d, v]) => ({ kind: 'week', day: d, x: dayMs(d), v })), ...o.months.map((m, i) => ({ kind: 'month', i, ym: m.ym, x: midOf(m.ym), v: m.v, sd: m.sd })).filter((p) => p.x > dayMs(o.week[0]))] : []), [good, o]);
  if (!good) return <p style={{ fontSize: 13, color: t.ink2 }}>The El Niño forecast is being worked out from the newest measurements: back soon.</p>;
  const months = o.months.map((m, i) => ({ ...m, week: i + 1 })), at0 = Math.min(w, months.length - 1), m = months[at0];
  const lead = (x) => (+x.ym.slice(0, 4) - +e.init.slice(0, 4)) * 12 + +x.ym.slice(4) - +e.init.slice(4, 6) - 1;       // which month ahead of the models' start month, for the record
  const say = monthWords(m, o.record, lead(m)), at = months.map((x) => ({ d: x.v, nothing: false, hit: o.record?.hit?.[lead(x)], base: o.record?.base?.[lead(x)] }));
  const source = `Measured: NOAA CPC's weekly Niño 3.4 index, to ${ymLong(o.week[0].slice(0, 7).replace('-', ''))}. Forecast: the NMME seasonal models (NOAA CPC), ${ymLong(e.init.slice(0, 6))} run, corrected on their past forecasts. Against the 1991–2020 normal.`;
  const onMove = (ev) => {
    const r = ev.currentTarget.getBoundingClientRect(), [x0, x1] = span(o, width);
    const ms = x0 + ((((ev.clientX - r.left) / r.width) * width - 32) / (width - 42)) * (x1 - x0);
    let best = null;
    for (const p of points) if (p.x >= x0 && (!best || Math.abs(p.x - ms) < Math.abs(best.x - ms))) best = p;
    setPick(best);
    if (ev.type === 'pointerdown' && best?.kind === 'month') setW(best.i);
  };
  const getSpec = () => ({
    name: `El_Nino_forecast_${o.week[0]}`, W: 1600, H: 1000, light: t.light, count: months.length, current: at0, delay: () => 1800,
    title: 'El Niño and La Niña: the sea temperature in the central Pacific', label: (i) => `${ymLong(months[i].ym)}: ${monthWords(months[i], o.record, lead(months[i])).title}`, source, issued: issuedText(`${o.week[0]}T00:00:00Z`),
    body: (ctx, i, b) => drawChart(ctx, b, <EnsoChart o={o} t={t} month={i} width={chartWidth(b)} exportMode />),
  });
  const p = { margin: '4px 0 0', fontSize: 13, lineHeight: 1.45, fontWeight: 600, color: t.ink3 };
  const answer = (
    <div aria-live="polite">
      <div style={{ fontSize: 12, fontWeight: 750, color: t.ink2 }}>{ymLong(m.ym)}</div>
      <div style={{ fontSize: phone ? 18 : 21, fontWeight: 850, lineHeight: 1.2, letterSpacing: '-0.01em', color: t.ink, margin: '3px 0 0' }}>{say.title}</div>
      <Chances t={t} m={m} />
      <p style={p}>{say.range}</p>
      {say.strong && <p style={p}>{say.strong}</p>}
      {say.record && <p style={p}>{say.record}</p>}
    </div>
  );
  const uk = <UkTable t={t} uk={o.uk} side={sideOf(o.week[1])} />, strongest = <Strongest t={t} top={o.top} since={o.since} />, under = !phone && width < 520;
  return (
    <div>
      <ChartHead t={t} phone={phone} title="El Niño and La Niña (ENSO)" info infoOpen={info} onInfo={() => setInfo((x) => !x)}
        sub="How warm the central Pacific looks in each of the next eight months, and the chance of El Niño or La Niña." right={<LrDownload t={t} getSpec={getSpec} />} />
      {info && <Explainer t={t} onClose={() => setInfo(false)} sections={infoFor(e)} />}
      <div style={{ margin: '0 0 10px', fontSize: 13.5, lineHeight: 1.45, fontWeight: 650, color: t.ink3 }}>
        <p style={{ margin: 0, fontWeight: 800, color: t.ink }}>{aheadWords(o)}</p>
        <p style={{ margin: 0 }}>{nowWords(o).map((s, i) => <span key={s}>{i ? ' ' : ''}<span>{s}</span></span>)}</p>
      </div>
      <WeekTiles t={t} phone={phone} weeks={months} at={at} value={at0} onChange={(i) => { setW(i); setPick(null); }} col={(v) => TILE(v / FULL)} fmt={deg}
        label="Which month" head={(x) => MON3[+x.ym.slice(4) - 1]} sub={(x) => [x.ym.slice(0, 4)]} />
      <div style={{ display: 'grid', gap: phone ? 10 : 18, gridTemplateColumns: phone ? '1fr' : 'minmax(0, 1.35fr) minmax(250px, 1fr)', alignItems: 'start' }}>
        {phone && answer}
        <div style={{ minWidth: 0 }}>
          <div ref={chart} onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={(ev) => { if (ev.pointerType === 'mouse') setPick(null); }} style={{ cursor: 'crosshair' }}>
            <EnsoChart o={o} t={t} width={width} month={at0} pick={pick} />
          </div>
          <Key t={t} />
          <p style={{ margin: '8px 0 0', fontSize: 12.5, fontWeight: 700, color: t.ink, minHeight: 18 }}>{pick ? pointWords(pick) : phone ? 'Press the chart for any week or month.' : 'Point at the chart for any week or month.'}</p>
          {!phone && !under && strongest}
          {under && uk}
        </div>
        <div>
          {!phone && answer}
          {!under && uk}
          {(phone || under) && strongest}
          <TrackRecord t={t} weeks={months} at={at} title="How often past forecasts were right" name={(x) => MON3[+x.ym.slice(4) - 1]} guess={'What saying "it stays as it is" would get'} />
        </div>
      </div>
      <p style={{ margin: '12px 0 0', fontSize: 11.5, lineHeight: 1.45, color: t.ink2 }}>{source}</p>
    </div>
  );
}
