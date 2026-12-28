/* Long range, the sea temperatures (10 Dec 2026; remade 26 Dec 2026 at the user's request: "make each Long Range forecast
   and model much much better"). Until now it stepped through maps of the models' plain average. The server now puts the
   months ahead together from the newest week measured, the models and the level of recent years, each believed as far as
   it has come true at that place and time of year (tools/modeldata/mdata/lr_sst.py).

   A sea is picked from the list, or any place on the map. The tiles are now and the next six months; the one picked says in
   words how much warmer or colder than normal it looks and how sure that is, with the water's own temperature, and the map
   shows either. The chart is the sea's year: measured, normal, and the forecast with how far off it may be. What is said is
   worked out in sea.js. */
import React, { useMemo, useRef, useState } from 'react';
import { ChartHead, Explainer, Choice } from './LrInfo';
import LrDownload from './LrDownload';
import { MapCanvas, HtmlKey, useWidth } from './MapViews';
import { WeekTiles, TrackRecord } from './WeeklyView';
import { DAY, MON3, PAL, dayMs, fmtDay, mix, drawKey, drawMap, gridValues, issuedText, loadOutlines, sampler, ymLong } from './lrCommon';
import { EIGHT, HALF, SEAS, diff, pointWords, readers, ready, seaOf, seaWords, stepLabel, steps } from './sea';

const FONT = 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
const LINE_C = '#2F7FE0', FULL = 3;                        // deg C from normal at the map's full colour
/* the water's own temperature, deg C */
const WATER = [[-2, '#2B2F77'], [2, '#3558AE'], [6, '#3F8FD0'], [9, '#4DB7CC'], [12, '#69C79F'], [15, '#B5D66F'], [18, '#F3CE55'], [22, '#EF9142'], [26, '#D5483B'], [30, '#8A1B3A']];
const waterCol = (v) => {
  let i = 0;
  while (i < WATER.length - 2 && v > WATER[i + 1][0]) i++;
  const [a, ca] = WATER[i], [b, cb] = WATER[i + 1];
  return mix(ca, cb, (v - a) / (b - a));
};
const diffCol = (v) => PAL.sst(v / FULL);
const KEYS = {
  diff: { from: -3, to: 3, colour: diffCol, labels: [[-3, '−3'], [-1.5, '−1.5'], [0, 'normal'], [1.5, '+1.5'], [3, '+3 °C']], title: 'Sea temperature against the 1991–2020 normal' },
  water: { from: 0, to: 30, colour: waterCol, labels: [[0, '0'], [5, '5'], [10, '10'], [15, '15'], [20, '20'], [25, '25'], [30, '30 °C']], title: 'The water’s temperature at the surface' },
};
const midOf = (ym) => Date.UTC(+ym.slice(0, 4), +ym.slice(4) - 1, 15), monthOf = (ym) => [Date.UTC(+ym.slice(0, 4), +ym.slice(4) - 1, 1), Date.UTC(+ym.slice(0, 4), +ym.slice(4), 1)];

function layerOf(s, f, show) {
  if (!f) return null;
  if (show === 'water') return { value: sampler(s.grid, f.b, s.abs[0], s.abs[1], 2), colour: waterCol, seaOnly: true };
  return { value: sampler(s.grid, f.a, s.range[0], s.range[1], 2), colour: diffCol, seaOnly: true };
}
/* lines of equal temperature, on the map of the water's own */
const linesOf = (s, f, show, view, light) => (show === 'water' && f ? [{ values: gridValues(s.grid, f.b, s.abs[0], s.abs[1]), grid: s.grid, step: view === 'ukseas' ? 1 : 2, seaOnly: true,
  colour: light ? '#1B2433' : '#101B2A', width: 1, label: (v) => `${v}` }] : []);

/* the sea's year. Drawn as wide as the place it stands in, so its lettering is 11 pixels at any width */
const span = (z, months, width) => {
  const last = dayMs(z.year[z.year.length - 1].day), end = months.length ? monthOf(months[months.length - 1].ym)[1] : last + 7 * DAY;
  return [Math.max(dayMs(z.year[0].day), last - (width < 480 ? 215 : 366) * DAY), end];
};
function SeaChart({ z, months, t, width, month, pick }) {
  const W = width, H = Math.round(Math.max(230, Math.min(300, W * 0.5))), L = 32, R = 10, TOP = 12, B = 26;
  const [x0, x1] = span(z, months, width);
  const weeks = z.year.map((p) => ({ x: dayMs(p.day), v: p.v })).filter((p) => p.x >= x0), last = weeks[weeks.length - 1];
  const normal = z.normal.map((p) => ({ x: dayMs(p.day), v: p.n })).filter((p) => p.x >= x0 && p.x <= x1);
  const line = [{ x: last.x, v: last.v, sd: 0 }, ...months.map((m) => ({ x: midOf(m.ym), v: m.v, sd: m.sd })).filter((p) => p.x > last.x)];
  const vals = [...weeks.map((p) => p.v), ...normal.map((p) => p.v), ...line.flatMap((p) => [p.v - EIGHT * p.sd, p.v + EIGHT * p.sd])];
  const least = Math.min(...vals), most = Math.max(...vals), by = most - least > 12 ? 4 : most - least > 5 ? 2 : 1;
  const lo = Math.floor((least - 0.15) / by) * by, hi = Math.ceil((most + 0.15) / by) * by;
  const X = (ms) => L + ((ms - x0) / (x1 - x0)) * (W - L - R), Y = (v) => TOP + ((hi - v) / (hi - lo)) * (H - TOP - B);
  const path = (pts) => pts.map(([x, v], i) => `${i ? 'L' : 'M'}${X(x).toFixed(1)},${Y(v).toFixed(1)}`).join('');
  const band = (k) => `${path(line.map((p) => [p.x, p.v + k * p.sd]))}${path([...line].reverse().map((p) => [p.x, p.v - k * p.sd])).replace('M', 'L')}Z`;
  const firsts = [];
  for (let d = new Date(x0), ms = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); ms < x1; ms = Date.UTC(new Date(ms).getUTCFullYear(), new Date(ms).getUTCMonth() + 1, 1)) firsts.push(ms);
  const fs = 11, every = Math.ceil(34 / ((W - L - R) / ((x1 - x0) / (30.4 * DAY)))), bottom = H - B, bg = t.light ? '#fff' : '#0E1624';
  const ticks = [];
  for (let v = lo; v <= hi; v += by) ticks.push(v);
  const box = month ? monthOf(month).map(X) : null;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} fontFamily={FONT} role="img" aria-label="The water’s temperature, measured and forecast, beside the normal"
      style={{ width: '100%', height: 'auto', display: 'block', touchAction: 'pan-y', userSelect: 'none' }}>
      {ticks.map((v) => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke={t.line} strokeWidth={1} />
          <text x={L - 6} y={Y(v) + 4} textAnchor="end" fontSize={fs} fill={t.ink2}>{`${v}`.replace('-', '−')}</text>
        </g>
      ))}
      {firsts.filter((ms) => new Date(ms).getUTCMonth() % every === 0).map((ms) => (
        <g key={ms}>
          <line x1={X(ms)} x2={X(ms)} y1={TOP} y2={bottom} stroke={t.line} strokeDasharray="2 4" />
          {X(ms) < W - R - 22 && <text x={X(ms) + 4} y={bottom + 15} fontSize={fs} fontWeight="650" fill={t.ink2}>{MON3[new Date(ms).getUTCMonth()]}</text>}
        </g>
      ))}
      {box && <rect x={box[0]} y={TOP + 1} width={Math.max(2, box[1] - box[0])} height={bottom - TOP - 2} fill={t.accent} fillOpacity={0.09} stroke={t.accent} strokeWidth={1.6} rx={3} />}
      <path d={path(normal.map((p) => [p.x, p.v]))} fill="none" stroke={t.ink2} strokeWidth={1.7} strokeDasharray="5 4" />
      <path d={band(EIGHT)} fill={LINE_C} opacity={0.17} />
      <path d={band(HALF)} fill={LINE_C} opacity={0.27} />
      <path d={path(line.map((p) => [p.x, p.v]))} fill="none" stroke={LINE_C} strokeWidth={2.8} strokeLinejoin="round" />
      <path d={path(weeks.map((p) => [p.x, p.v]))} fill="none" stroke={t.ink} strokeWidth={2.3} strokeLinejoin="round" />
      <line x1={X(last.x)} x2={X(last.x)} y1={TOP} y2={bottom} stroke={t.ink} opacity={0.4} />
      {pick && (
        <g>
          <line x1={X(pick.x)} x2={X(pick.x)} y1={TOP} y2={bottom} stroke={pick.kind === 'week' ? t.ink : LINE_C} strokeDasharray="3 3" />
          <circle cx={X(pick.x)} cy={Y(pick.v)} r={5} fill={pick.kind === 'week' ? t.ink : LINE_C} stroke={bg} strokeWidth={2} />
        </g>
      )}
    </svg>
  );
}

function Key({ t }) {
  const box = (o) => <span aria-hidden="true" style={{ width: 20, height: 11, borderRadius: 3, background: LINE_C, opacity: o, flexShrink: 0 }} />;
  const line = (c, dash) => <span aria-hidden="true" style={{ width: 20, height: 0, borderTop: `${dash ? 2 : 3}px ${dash ? 'dashed' : 'solid'} ${c}`, flexShrink: 0 }} />;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px 14px', margin: '6px 0 0' }}>
      {[[line(t.ink), 'Measured'], [line(t.ink2, true), 'Normal'], [line(LINE_C), 'Forecast'], [box(0.42), 'Inside half of the time'], [box(0.17), '8 times in 10']].map(([el, label]) => (
        <span key={label} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, fontWeight: 600, color: t.ink3 }}>{el}<span>{label}</span></span>
      ))}
    </div>
  );
}

function infoFor(s) {
  const R = s.record || {}, three = (a) => a.slice(0, 3).reduce((x, y) => x + y, 0) / 3;
  const better = R.miss?.length >= 3 && R.miss_models?.length >= 3 ? Math.round(100 * (1 - three(R.miss) / three(R.miss_models))) : 0;
  return [
    ['What it is', ['How warm the surface of the sea is, and how that compares with the 1991–2020 normal for the time of year, from the Arctic to the Canaries.']],
    ['How to read it', [
      'Pick a sea, or tap any place on the map. The tiles are now and the next six months: red is warmer than normal, blue colder.',
      'On the chart the line up to today is every week as measured, the blue line after it the forecast and the dashed line the normal. The true value has been inside the inner band half of the time, and inside the outer band 8 times in 10.',
      'The words say how sure it is: "almost certainly" is a chance of 95% or more, "very likely" 85%, "likely" 70%, "leaning" 58%.']],
    ['Why it matters for the UK', ['The sea is the UK’s storage heater. Warm seas round the coasts keep nights and winters milder, feed heavier showers and rain, and make snow near coasts less likely.',
      'The sea warms and cools slowly, so what it is like now still shows in it months later. That makes it easier to forecast than the weather above it.']],
    ['How good it has been', [
      R.starts > 0 && `Tested on ${R.starts} past forecasts since ${String(R.from).slice(0, 4)}: each year was forecast by a version that had never seen it.`,
      better > 0 && `Round the UK it was ${better}% closer over the first three months than the average of the models, which this page showed until December 2026.`,
      'The bars show how often the forecast was on the right side of normal in the sea picked. The tick is what a guess would get: always picking the side that was the more common in recent years.']],
    ['How it is made', [
      'It is put together from three things: the newest week measured, the average of the seasonal models, and how warm this sea has been in recent years at that time of year.',
      'How much each of them counts was measured on past forecasts, for every part of the sea and every month ahead.']],
  ].map(([h, items]) => [h, items.filter(Boolean)]);
}

export function SeaView({ t, phone, s }) {
  const [info, setInfo] = useState(false);
  const [w, setW] = useState(0);
  const [show, setShow] = useState('diff');
  const [view, setView] = useState('ukseas');
  const [place, setPlace] = useState({ id: 'uk' });
  const [pick, setPick] = useState(null);
  const chart = useRef(null), width = Math.max(260, useWidth(chart, phone ? 340 : 600));
  const good = ready(s);
  const st = useMemo(() => (good ? steps(s) : []), [good, s]);
  const R = useMemo(() => (good ? readers(s) : null), [good, s]);
  const z = useMemo(() => (good ? seaOf(s, R, place) : null), [good, s, R, place]);
  const i = Math.min(w, Math.max(0, st.length - 1)), f = st[i];
  const layer = useMemo(() => (good ? layerOf(s, f, show) : null), [good, s, f, show]);
  const lines = useMemo(() => (good ? linesOf(s, f, show, view, t.light) : []), [good, s, f, show, view, t.light]);
  const months = useMemo(() => (z ? st.slice(1).map((x, k) => z.at[k + 1] && { ym: x.month, v: z.at[k + 1].b, sd: z.at[k + 1].sd ?? 0 }).filter(Boolean) : []), [z, st]);
  if (!good) return <p style={{ fontSize: 13, color: t.ink2 }}>The sea temperatures are being worked out from the newest measurements: back soon.</p>;
  const K = KEYS[show], name = place.id === 'pt' ? `${place.lat.toFixed(1)}°N ${Math.abs(place.lon).toFixed(1)}°${place.lon < 0 ? 'W' : 'E'}` : SEAS[place.id];
  const say = seaWords(f, z?.at[i], z?.rank), tiles = st.map((x, k) => ({ ...x, week: k }));
  const at = st.map((x, k) => { const c = z?.at[k]; return c ? { d: show === 'water' ? c.b : c.v, nothing: false, hit: x.kind === 'fcst' ? c.hit : null, base: c.base } : null; });
  const newest = st[0], source = `Measured: NOAA OISST v2.1 (to ${fmtDay(dayMs(newest.to))}). Forecast: the NMME seasonal models (NOAA CPC), ${ymLong(s.init.slice(0, 6))} run, put together with the newest week and recent years. Against the 1991–2020 normal.`;
  const points = z ? [...z.year.map((p) => ({ kind: 'week', day: p.day, x: dayMs(p.day), v: p.v, n: p.n })), ...months.map((m) => ({ kind: 'month', ym: m.ym, x: midOf(m.ym), v: m.v, sd: m.sd }))] : [];
  const onMove = (ev) => {
    if (!z) return;
    const r = ev.currentTarget.getBoundingClientRect(), [x0, x1] = span(z, months, width);
    const ms = x0 + ((((ev.clientX - r.left) / r.width) * width - 32) / (width - 42)) * (x1 - x0);
    let best = null;
    for (const p of points) if (p.x >= x0 && (!best || Math.abs(p.x - ms) < Math.abs(best.x - ms))) best = p;
    setPick(best);
    if (ev.type === 'pointerdown' && best?.kind === 'month') setW(Math.max(0, st.findIndex((x) => x.month === best.ym)));
  };
  const all = s.frames, spot = place.id === 'pt' ? place : null;
  const getSpec = () => ({
    name: `Sea_temperatures_${newest.to}`, W: 1080, H: 1350, light: t.light, count: all.length, current: Math.max(0, all.indexOf(f)), delay: () => 1100,
    title: show === 'water' ? 'Sea temperatures' : 'Sea temperatures: difference from normal', label: (n) => stepLabel(all[n]), source, issued: issuedText(`${newest.to}T12:00:00Z`),
    body: async (ctx, n, b) => {
      await loadOutlines();
      const mapH = b.h - 90, mw = Math.min(b.w, mapH / 0.82);
      drawMap(ctx, b.x + (b.w - mw) / 2, b.y, mw, mapH, { view, light: t.light, layer: layerOf(s, all[n], show), lines: linesOf(s, all[n], show, view, t.light), place: spot, step: 2 });
      drawKey(ctx, b.x + b.w * 0.06, b.y + mapH + 38, b.w * 0.88, { ...K, light: t.light, h: 18 });
    },
  });
  const p = { margin: '4px 0 0', fontSize: 13, lineHeight: 1.45, fontWeight: 600, color: t.ink3 };
  const answer = (
    <div aria-live="polite">
      <div style={{ fontSize: 12, fontWeight: 750, color: t.ink2 }}><span>{name}</span>{' · '}<span>{stepLabel(f)}</span></div>
      <div style={{ fontSize: phone ? 18 : 21, fontWeight: 850, lineHeight: 1.2, letterSpacing: '-0.01em', color: t.ink, margin: '3px 0 0' }}>{say.title}</div>
      {say.lines.map((x) => <p key={x} style={p}>{x}</p>)}
    </div>
  );
  return (
    <div>
      <ChartHead t={t} phone={phone} title="Sea temperatures" info infoOpen={info} onInfo={() => setInfo((x) => !x)}
        sub="How warm the sea is now and in each of the next six months, against normal." right={<LrDownload t={t} getSpec={getSpec} />} />
      {info && <Explainer t={t} onClose={() => setInfo(false)} sections={infoFor(s)} />}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '4px 0 10px', flexWrap: 'wrap' }}>
        <select value={place.id} onChange={(e) => { setPlace({ id: e.target.value }); setPick(null); setView(['uk', 'north', 'channel', 'celtic', 'west'].includes(e.target.value) ? 'ukseas' : 'sst'); }} aria-label="Which sea"
          style={{ font: 'inherit', fontSize: 13, fontWeight: 700, padding: '6px 10px', borderRadius: t.flat ? 8 : 10, border: 'none', background: t.track, color: t.ink, maxWidth: '100%' }}>
          {place.id === 'pt' && <option value="pt">{name}</option>}
          {s.seas.filter((x) => SEAS[x.id]).map((x) => <option key={x.id} value={x.id}>{SEAS[x.id]}</option>)}
        </select>
        <span style={{ fontSize: 12, color: t.ink2 }}>or tap any place on the map</span>
      </div>
      <WeekTiles t={t} phone={phone} weeks={tiles} at={at} value={i} onChange={(k) => { setW(k); setPick(null); }} col={K.colour} fmt={(v) => (show === 'water' ? v.toFixed(1) : diff(v))}
        label="Which month" head={(x) => (x.kind === 'obs' ? 'Now' : MON3[+x.month.slice(4) - 1])} sub={(x) => (x.kind === 'obs' ? [fmtDay(dayMs(x.to))] : [x.month.slice(0, 4)])} />
      <div style={{ display: 'grid', gap: phone ? 10 : 18, gridTemplateColumns: phone ? '1fr' : 'minmax(0, 1.2fr) minmax(250px, 1fr)', alignItems: 'start' }}>
        {phone && answer}
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
            <Choice t={t} small label="Show" value={show} onChange={setShow} items={[['diff', 'Difference from normal'], ['water', 'Water temperature']]} />
            <Choice t={t} small label="Area" value={view} onChange={setView} items={[['ukseas', 'Round the UK'], ['sst', 'North Atlantic']]} />
          </div>
          <MapCanvas view={view} light={t.light} layer={layer} lines={lines} place={spot} onPick={(ll) => { setPlace({ id: 'pt', ...ll }); setPick(null); }} label={`Sea temperatures: ${stepLabel(f)}`} />
          <HtmlKey t={t} colour={K.colour} from={K.from} to={K.to} labels={K.labels} title={K.title} />
        </div>
        <div style={{ minWidth: 0 }}>
          {!phone && answer}
          {z && (
            <div style={{ marginTop: 14 }}>
              <div style={{ fontSize: 12.5, fontWeight: 800, color: t.ink, marginBottom: 4 }}>The water’s temperature, °C</div>
              <div ref={chart} onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={(ev) => { if (ev.pointerType === 'mouse') setPick(null); }} style={{ cursor: 'crosshair' }}>
                <SeaChart z={z} months={months} t={t} width={width} month={f.month} pick={pick} />
              </div>
              <Key t={t} />
              <p style={{ margin: '8px 0 0', fontSize: 12.5, fontWeight: 700, color: t.ink, minHeight: 18 }}>{pick ? pointWords(pick) : phone ? 'Press the chart for any week or month.' : 'Point at the chart for any week or month.'}</p>
            </div>
          )}
          <TrackRecord t={t} weeks={tiles} at={at} name={(x) => (x.month ? MON3[+x.month.slice(4) - 1] : '')} />
        </div>
      </div>
      <p style={{ margin: '12px 0 0', fontSize: 11.5, lineHeight: 1.45, color: t.ink2 }}>{source}</p>
    </div>
  );
}
