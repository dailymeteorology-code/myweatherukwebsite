/* Long range (1.10 update, 10 Dec 2026): the ENSO plume, every member of every NMME model's Nino 3.4 (lr_drivers.py).
   The chart takes `upto`: how many forecast steps to draw, so a download steps through them, and every frame's readout
   is the numbers of that frame's own month. (The NAO and AO were here too until 26 Dec 2026: IndexView.jsx.) */
import React, { useRef, useState } from 'react';
import { ChartHead, Explainer, Choice } from './LrInfo';
import { useWidth } from './MapViews';
import LrDownload from './LrDownload';
import { sign, ymLong, MON3, drawChart } from './lrCommon';

const FONT = 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
const POS_C = '#C8435F', NEG_C = '#3778BD';

/* ── ENSO plume ── */
const MODEL_C = ['#E8862A', '#2E9E6A', '#9333EA', '#D6465A', '#0EA5C6', '#8A6D3B', '#64748B'];
const ensoWord = (v) => (v >= 1.5 ? 'a strong El Niño' : v >= 0.5 ? 'El Niño' : v <= -1.5 ? 'a strong La Niña' : v <= -0.5 ? 'La Niña' : 'neutral');
function ensoReadout(e, i) {
  const ym = e.months[i];
  const v = e.mean[i];
  if (v == null) return null;
  const vals = e.models.flatMap((m) => (m.months.includes(ym) ? m.members.map((r) => r[m.months.indexOf(ym)]).filter((x) => x != null) : []));
  const warm = vals.filter((x) => x >= 0.5).length, cold = vals.filter((x) => x <= -0.5).length;
  return `${ymLong(ym)}: models' average ${sign(v, 1)} °C (${ensoWord(v)}); of ${vals.length} members, ${warm} El Niño, ${cold} La Niña, ${vals.length - warm - cold} neutral`;
}
/* drawn as wide as the place it stands in (`width`, in pixels), so its lettering is 11 pixels at any width */
export function EnsoChart({ e, t, width = 1000, upto, exportMode }) {
  const W = width, H = exportMode ? 560 : Math.round(Math.max(270, Math.min(350, W * 0.42))), L = exportMode ? 44 : 30, R = 14, TOP = 16, B = 30;
  const obs = (e.observed || []).map(([ym, v]) => [ym, v]);
  const all = [...new Set([...obs.map(([ym]) => ym), ...e.months])].sort();
  const n = upto == null ? e.months.length : upto;
  const X = (ym) => L + (all.indexOf(ym) / Math.max(1, all.length - 1)) * (W - L - R);
  const vals = [...obs.map(([, v]) => v), ...e.models.flatMap((m) => m.members.flat())].filter((v) => v != null);
  const lo = Math.min(-2, Math.floor(Math.min(...vals))), hi = Math.max(2, Math.ceil(Math.max(...vals)));
  const Y = (v) => TOP + ((hi - v) / (hi - lo)) * (H - TOP - B);
  const pathOf = (pts) => pts.map(([ym, v], i) => `${i ? 'L' : 'M'}${X(ym).toFixed(1)},${Y(v).toFixed(1)}`).join('');
  const cut = (ym) => e.months.indexOf(ym) < n;
  const lastObs = obs[obs.length - 1];
  const bg = t.light ? '#fff' : '#0E1624';
  const fs = exportMode ? 15 : 11;
  const ticks = [];
  for (let v = lo; v <= hi; v += 1) ticks.push(v);
  const every = Math.max(2, Math.ceil((exportMode ? 66 : 46) / (X(all[1]) - X(all[0]))));       // the months written: no two touching
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={exportMode ? W : undefined} height={exportMode ? H : undefined} fontFamily={FONT}
      style={exportMode ? undefined : { width: '100%', height: 'auto', display: 'block' }}>
      {exportMode && <rect x={0} y={0} width={W} height={H} fill={bg} rx={12} />}
      <rect x={L} y={Y(hi)} width={W - L - R} height={Y(0.5) - Y(hi)} fill={POS_C} opacity={0.07} />
      <rect x={L} y={Y(-0.5)} width={W - L - R} height={Y(lo) - Y(-0.5)} fill={NEG_C} opacity={0.07} />
      {ticks.map((v) => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke={t.line} />
          <text x={L - 6} y={Y(v) + 4} textAnchor="end" fontSize={fs} fill={t.ink2}>{v > 0 ? `+${v}` : v}</text>
        </g>
      ))}
      {[0.5, -0.5].map((v) => <line key={v} x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke={v > 0 ? POS_C : NEG_C} strokeDasharray="5 4" strokeWidth={1.3} />)}
      <text x={L + 6} y={Y(hi) + 14} fontSize={fs} fontWeight="700" fill={POS_C}>El Niño (above +0.5)</text>
      <text x={L + 6} y={Y(lo) - 6} fontSize={fs} fontWeight="700" fill={NEG_C}>La Niña (below −0.5)</text>
      {all.map((ym, i) => (i % every === 0 && X(ym) < W - R - 8 ? <text key={ym} x={X(ym)} y={H - B + 18} textAnchor="middle" fontSize={fs} fill={t.ink2}>{`${MON3[+ym.slice(4) - 1]} ${ym.slice(2, 4)}`}</text> : null))}
      {e.models.map((m, mi) => m.members.map((r, ri) => {
        const pts = r.map((v, i) => [m.months[i], v]).filter(([ym, v]) => v != null && cut(ym));
        return <path key={`${mi}-${ri}`} d={pathOf(pts)} fill="none" stroke={MODEL_C[mi % MODEL_C.length]} strokeWidth={0.9} opacity={0.32} />;
      }))}
      {e.models.map((m, mi) => {
        const pts = m.months.map((ym, i) => { const c = m.members.map((r) => r[i]).filter((v) => v != null); return [ym, c.length ? c.reduce((a, b) => a + b, 0) / c.length : null]; }).filter(([ym, v]) => v != null && cut(ym));
        return <path key={mi} d={pathOf(pts)} fill="none" stroke={MODEL_C[mi % MODEL_C.length]} strokeWidth={2} />;
      })}
      <path d={pathOf(e.months.map((ym, i) => [ym, e.mean[i]]).filter(([ym, v]) => v != null && cut(ym)))} fill="none" stroke={t.ink} strokeWidth={3.4} strokeDasharray="7 4" />
      <path d={pathOf(obs)} fill="none" stroke={t.ink} strokeWidth={3} />
      {obs.map(([ym, v]) => <circle key={ym} cx={X(ym)} cy={Y(v)} r={2.6} fill={t.ink} />)}
      {lastObs && <text x={X(lastObs[0]) - 6} y={Y(lastObs[1]) - 10} textAnchor="end" fontSize={fs} fontWeight="750" fill={t.ink}>{`Measured ${sign(lastObs[1], 1)}`}</text>}
      {upto != null && e.mean[n - 1] != null && <circle cx={X(e.months[n - 1])} cy={Y(e.mean[n - 1])} r={6} fill={t.ink} stroke={bg} strokeWidth={2} />}
    </svg>
  );
}

export function EnsoView({ t, phone, e }) {
  const [info, setInfo] = useState(false);
  const [m, setM] = useState(null);
  const chart = useRef(null), width = Math.max(260, useWidth(chart, phone ? 340 : 760));
  if (!e?.models?.length) return <p style={{ fontSize: 13, color: t.ink2 }}>The ENSO forecast is being read: back soon.</p>;
  const source = `Forecast: every member of the NMME seasonal models (NOAA CPC), ${ymLong(e.init.slice(0, 6))} run, against each model's 1991–2020 climate. Measured: NOAA CPC's OISST Niño 3.4 index.`;
  const lastObs = (e.observed || [])[(e.observed || []).length - 1];
  const sel = m ?? Math.min(2, e.months.length - 1);
  const getSpec = () => ({
    name: `ENSO_plume_${e.init.slice(0, 6)}`, W: 1600, H: 1000, light: t.light, count: e.months.length, current: e.months.length - 1,
    title: 'El Niño and La Niña: the NMME forecast for the Niño 3.4 sea temperature', label: (i) => ensoReadout(e, i), source, issued: ymLong(e.init.slice(0, 6)), delay: () => 900,
    body: (ctx, i, b) => drawChart(ctx, b, <EnsoChart e={e} t={t} upto={i + 1} exportMode />),
  });
  return (
    <div>
      <ChartHead t={t} phone={phone} title="El Niño and La Niña (ENSO)" info infoOpen={info} onInfo={() => setInfo((x) => !x)}
        sub="How much warmer or colder than normal the central Pacific (the Niño 3.4 area) is, measured and forecast by every member of the NMME seasonal models."
        right={<LrDownload t={t} getSpec={getSpec} />} />
      {info && <Explainer t={t} onClose={() => setInfo(false)} sections={[
        ['What it is', ['El Niño and La Niña are the warm and cold swings of the tropical Pacific Ocean that happen every few years. They are measured by the sea temperature in the Niño 3.4 area, along the equator south of Hawaii: half a degree or more above normal for several months is El Niño, half a degree or more below is La Niña.']],
        ['How to read it', ['The black line and dots are the measured monthly values; the dashed black line is the average of the models. Each colour is one model: its faint lines are its members, its bold line their average. Where they fan out the forecast is unsure. Forecasts made in winter and spring are often wrong about the next summer and autumn (the "spring barrier").',
          MODEL_C.length && e.models.map((mm, i) => [<svg width="22" height="8" key={i}><line x1="1" x2="21" y1="4" y2="4" stroke={MODEL_C[i % MODEL_C.length]} strokeWidth="2.6" /></svg>, `${mm.name}: ${mm.members.length} members`]),
        ].flat()],
        ['Why it matters for the UK', ['ENSO steers the weather of much of the world, but its pull on the UK is weak and indirect. A strong El Niño slightly raises the chance of a cold, blocked late winter in north-west Europe; La Niña slightly favours a milder, stormier early winter. It is one nudge among many, never a forecast on its own.']],
      ]} />}
      <div ref={chart}><EnsoChart e={e} t={t} width={width} /></div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '8px 0 4px' }}>
        <Choice t={t} small label="Which month" value={sel} onChange={setM} items={e.months.map((ym, i) => [i, `${MON3[+ym.slice(4) - 1]} ${ym.slice(2, 4)}`])} />
      </div>
      <p style={{ margin: '4px 0 2px', fontSize: 13, fontWeight: 700, color: t.ink }}>{ensoReadout(e, sel)}</p>
      {lastObs && <p style={{ margin: '2px 0', fontSize: 12.5, fontWeight: 600, color: t.ink3 }}>Measured {ymLong(lastObs[0])}: {sign(lastObs[1], 2)} °C ({ensoWord(lastObs[1])}).</p>}
      <p style={{ margin: '6px 0 0', fontSize: 11.5, color: t.ink2 }}>{source}</p>
    </div>
  );
}
