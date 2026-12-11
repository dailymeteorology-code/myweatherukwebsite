/* Long range index charts (1.10 update, 10 Dec 2026): the NAO and AO forecasts (our own, from every GEFS member:
   tools/modeldata/mdata/lr_gefs.py) and the ENSO plume (every member of every NMME model's Nino 3.4: lr_drivers.py).
   Each chart takes `upto`: how many forecast steps to draw, so a download steps through them, and every frame's
   readout is the numbers of that frame's own day or month. */
import React, { useMemo, useState } from 'react';
import { ChartHead, Explainer, Choice } from './LrInfo';
import LrDownload from './LrDownload';
import { DAY, dayMs, fmtDay, fmtDayLong, issuedText, sign, ymLong, MON3, drawChart } from './lrCommon';

const FONT = 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
const MEAN_C = '#2F7FE0';
const POS_C = '#C8435F', NEG_C = '#3778BD';

/* ── NAO / AO ── */
const IDX = {
  nao: {
    name: 'NAO', long: 'North Atlantic Oscillation',
    pos: 'Positive: strong westerlies, mild, wet and windy', neg: 'Negative: blocked, colder and drier',
    info: (n, chk) => [
      ['What it is', ['The North Atlantic Oscillation is the see-saw of air pressure between Iceland and the Azores. When the Icelandic low is deep and the Azores high strong (positive NAO), a powerful jet stream drives Atlantic weather straight at the UK. When both are weak or reversed (negative NAO), the jet buckles and the westerlies stall.']],
      ['How to read it', [
        `The black line is the measured NAO of the past ${n.obs} days (NOAA's Climate Prediction Center). To the right, each faint line is one of the ${n.members} GEFS members, the bold blue line their average.`,
        'Above zero (red) is positive, below zero (blue) negative; beyond ±1 it is a strong signal. Where the members fan out the forecast is unsure: after about two weeks it usually is.',
        'Point at the chart, or press on a phone, for any day\'s numbers.',
      ]],
      ['Why it matters for the UK', ['In winter it is the single best guide to the UK\'s weather: a positive NAO brings mild, wet and windy spells, especially in the north and west; a negative NAO brings cold, drier and sometimes snowy spells, with winds from the north or east. In summer a positive NAO tends to mean more settled, warmer weather in the south.']],
      ['Where the forecast comes from', [
        'No forecasting centre publishes its NAO forecast as numbers anyone can use, so this one is worked out here: NOAA CPC\'s daily NAO is rebuilt from the day\'s mean-sea-level pressure over the northern hemisphere (fitted to 2001–2020 reanalysis days), then every GEFS member\'s pressure, day by day, is put through the same sum.',
        chk ? `Checked on ${chk.days} days it never saw (${chk.from.slice(0, 4)} to ${chk.to.slice(0, 4)}): it follows CPC's own index with a correlation of ${chk.r_check.toFixed(2)}.` : null,
      ]],
    ],
  },
  ao: {
    name: 'AO', long: 'Arctic Oscillation',
    pos: 'Positive: cold air locked in the Arctic, mild westerlies', neg: 'Negative: Arctic air spills south',
    info: (n, chk) => [
      ['What it is', ['The Arctic Oscillation is the see-saw of air pressure between the Arctic and the middle latitudes all the way round the hemisphere. It is closely tied to the polar vortex.']],
      ['How to read it', [
        `The black line is the measured AO of the past ${n.obs} days (NOAA CPC). To the right, each faint line is one of the ${n.members} GEFS members and the bold blue line their average. Above zero is positive, below zero negative; beyond ±2 it is a strong signal.`,
        'Point at the chart, or press on a phone, for any day\'s numbers.',
      ]],
      ['Why it matters for the UK', ['A positive AO keeps the coldest air bottled up over the Arctic and usually goes with mild, unsettled westerlies in the UK. A negative AO lets Arctic air leak south into North America, Europe or Asia; a strongly negative AO in winter raises the chance of cold spells in the UK, often after a sudden stratospheric warming.']],
      ['Where the forecast comes from', [
        'Worked out here: NOAA CPC\'s daily AO is rebuilt from the northern hemisphere\'s daily mean-sea-level pressure (fitted to 2001–2020 reanalysis days), and every GEFS member\'s pressure put through the same sum, day by day to 35 days.',
        chk ? `Checked on ${chk.days} days it never saw (${chk.from.slice(0, 4)} to ${chk.to.slice(0, 4)}): a correlation of ${chk.r_check.toFixed(2)} with CPC's own index.` : null,
      ]],
    ],
  },
};

function idxSeries(d, key) {
  const obs = (d?.observed?.[key] || []).slice(-60).map(([day, v]) => [dayMs(day), v]);
  const days = (d?.days || []).map(dayMs);
  const I = d?.[key] || {};
  const members = (I.members || []).map((m) => m.map((v, i) => [days[i], v]).filter(([, v]) => v != null));
  const mean = (I.mean || []).map((v, i) => [days[i], v]).filter(([, v]) => v != null);
  return { obs, days, members, mean };
}
function idxReadout(d, key, i) {
  const I = d?.[key];
  if (!I || i < 0 || i >= (d.days || []).length) return null;
  const col = I.members.map((m) => m[i]).filter((v) => v != null);
  const pos = col.filter((v) => v > 0).length;
  return `${fmtDayLong(dayMs(d.days[i]))}: average ${sign(I.mean[i], 2)}; ${pos} of ${col.length} members positive, ${col.length - pos} negative`;
}

export function IndexChart({ d, k, t, phone, upto, exportMode, pick: pickIn }) {
  const W = exportMode ? 1000 : phone ? 480 : 760, H = exportMode ? 560 : phone ? 330 : 330, L = 40, R = 14, TOP = 16, B = 30;
  const S = useMemo(() => idxSeries(d, k), [d, k]);
  const n = upto == null ? S.days.length : upto;
  const x0 = S.obs.length ? S.obs[0][0] : (S.days[0] || 0) - 60 * DAY;
  const x1 = S.days.length ? S.days[S.days.length - 1] : x0 + 95 * DAY;
  const shown = (pts) => pts.filter(([x]) => x <= (S.days[n - 1] ?? -Infinity));
  const vals = [...S.obs, ...S.mean, ...S.members.flat()].map(([, v]) => v);
  const lim = Math.max(3, Math.ceil(Math.max(...vals.map(Math.abs), 0)));
  const X = (ms) => L + ((ms - x0) / (x1 - x0)) * (W - L - R);
  const Y = (v) => TOP + ((lim - v) / (2 * lim)) * (H - TOP - B);
  const path = (pts) => pts.map(([x, v], i) => `${i ? 'L' : 'M'}${X(x).toFixed(1)},${Y(v).toFixed(1)}`).join('');
  const lastObs = S.obs[S.obs.length - 1];
  const join = (pts) => (lastObs && pts.length ? [lastObs, ...pts] : pts);
  const months = [];
  for (let dt = new Date(x0); dt.getTime() <= x1; dt = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 1))) {
    const ms = Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), 1);
    if (ms >= x0) months.push(ms);
  }
  const ticks = [];
  for (let v = -lim; v <= lim; v += lim > 4 ? 2 : 1) ticks.push(v);
  const bg = t.light ? '#fff' : '#0E1624';
  const pickI = pickIn ?? (upto != null ? n - 1 : null);
  const fs = exportMode ? 15 : 11;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={exportMode ? W : undefined} height={exportMode ? H : undefined} fontFamily={FONT}
      style={exportMode ? undefined : { width: '100%', height: 'auto', display: 'block', touchAction: 'pan-y', userSelect: 'none' }}>
      {exportMode && <rect x={0} y={0} width={W} height={H} fill={bg} rx={12} />}
      <rect x={L} y={TOP} width={W - L - R} height={Y(0) - TOP} fill={POS_C} opacity={0.06} />
      <rect x={L} y={Y(0)} width={W - L - R} height={H - B - Y(0)} fill={NEG_C} opacity={0.06} />
      {ticks.map((v) => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke={t.line} strokeWidth={v === 0 ? 0 : 1} />
          <text x={L - 6} y={Y(v) + 4} textAnchor="end" fontSize={fs} fill={t.ink2}>{v > 0 ? `+${v}` : v}</text>
        </g>
      ))}
      <line x1={L} x2={W - R} y1={Y(0)} y2={Y(0)} stroke={t.ink2} strokeWidth={1.4} />
      {months.map((ms) => (
        <g key={ms}>
          <line x1={X(ms)} x2={X(ms)} y1={TOP} y2={H - B} stroke={t.line} strokeDasharray="2 4" />
          <text x={X(ms) + 4} y={H - B + 18} fontSize={fs + 0.5} fontWeight="650" fill={t.ink2}>{MON3[new Date(ms).getUTCMonth()]}</text>
        </g>
      ))}
      <text x={L + 6} y={TOP + 14} fontSize={fs} fontWeight="700" fill={POS_C}>{IDX[k].pos}</text>
      <text x={L + 6} y={H - B - 8} fontSize={fs} fontWeight="700" fill={NEG_C}>{IDX[k].neg}</text>
      {S.members.map((m, i) => <path key={i} d={path(join(shown(m)))} fill="none" stroke={MEAN_C} strokeWidth={1} opacity={0.25} />)}
      <path d={path(join(shown(S.mean)))} fill="none" stroke={MEAN_C} strokeWidth={3} />
      <path d={path(S.obs)} fill="none" stroke={t.ink} strokeWidth={2.4} />
      {lastObs && <line x1={X(lastObs[0])} x2={X(lastObs[0])} y1={TOP} y2={H - B} stroke={t.ink} opacity={0.45} />}
      {lastObs && <text x={X(lastObs[0]) - 4} y={TOP + 30} textAnchor="end" fontSize={fs} fontWeight="700" fill={t.ink}>Measured</text>}
      {lastObs && <text x={X(lastObs[0]) + 4} y={TOP + 30} fontSize={fs} fontWeight="700" fill={MEAN_C}>GEFS forecast</text>}
      {pickI != null && S.days[pickI] != null && d[k].mean[pickI] != null && (
        <g>
          <line x1={X(S.days[pickI])} x2={X(S.days[pickI])} y1={TOP} y2={H - B} stroke={MEAN_C} strokeDasharray="3 3" />
          <circle cx={X(S.days[pickI])} cy={Y(d[k].mean[pickI])} r={5} fill={MEAN_C} stroke={bg} strokeWidth={2} />
        </g>
      )}
    </svg>
  );
}

export function IndexView({ t, phone, d, k }) {
  const [info, setInfo] = useState(false);
  const [pick, setPick] = useState(null);
  const I = IDX[k];
  if (!d?.[k]?.members?.length) return <p style={{ fontSize: 13, color: t.ink2 }}>The {I.name} forecast is being worked out from the newest GEFS run: back soon.</p>;
  const runMs = dayMs(d.run.slice(0, 10));
  const S = idxSeries(d, k);
  const source = `Forecast: worked out by MyWeatherUK from NOAA GEFS ${fmtDay(runMs)} 00Z (${S.members.length} members, via AWS). Measured: NOAA Climate Prediction Center's daily ${I.name}.`;
  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const f = (e.clientX - r.left) / r.width;
    const W = phone ? 480 : 760;
    const ms = S.obs[0][0] + ((f * W - 40) / (W - 54)) * (S.days[S.days.length - 1] - S.obs[0][0]);
    let best = 0;
    S.days.forEach((x, i) => { if (Math.abs(x - ms) < Math.abs(S.days[best] - ms)) best = i; });
    setPick(ms >= S.days[0] - DAY / 2 ? best : null);
  };
  const obsLast = S.obs[S.obs.length - 1];
  const getSpec = () => ({
    name: `${I.name}_forecast_${d.run.slice(0, 10)}`, W: 1600, H: 1000, light: t.light, count: S.days.length, current: S.days.length - 1,
    title: `${I.long} (${I.name}): forecast from every GEFS member`, label: (i) => idxReadout(d, k, i), source, issued: issuedText(d.run.replace('Z', ':00Z')),
    delay: (i) => (i < 14 ? 260 : 200),
    body: (ctx, i, b) => drawChart(ctx, b, <IndexChart d={d} k={k} t={t} upto={i + 1} exportMode />),
  });
  const ro = pick != null ? idxReadout(d, k, pick) : null;
  return (
    <div>
      <ChartHead t={t} phone={phone} title={`${I.long} (${I.name})`} info infoOpen={info} onInfo={() => setInfo((x) => !x)}
        sub={`The ${I.name} measured over the past ${S.obs.length} days and forecast by each of GEFS's ${S.members.length} members for the next ${S.days.length}.`}
        right={<LrDownload t={t} getSpec={getSpec} />} />
      {info && <Explainer t={t} onClose={() => setInfo(false)} sections={I.info({ obs: S.obs.length, members: S.members.length }, d[k].check)} />}
      <div onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={(e) => { if (e.pointerType === 'mouse') setPick(null); }} style={{ cursor: 'crosshair' }}>
        <IndexChart d={d} k={k} t={t} phone={phone} pick={pick} />
      </div>
      <p style={{ margin: '6px 0 2px', fontSize: 13, fontWeight: 700, color: t.ink, minHeight: 18 }}>
        {ro || (obsLast ? `Measured ${fmtDay(obsLast[0])}: ${sign(obsLast[1], 2)}. ${phone ? 'Press' : 'Point at'} the chart for any day's forecast.` : '')}
      </p>
      {[7, 14, 21, 28].map((day) => (day <= S.days.length ? <p key={day} style={{ margin: '1px 0', fontSize: 12.5, fontWeight: 600, color: t.ink3 }}>{idxReadout(d, k, day - 1)}</p> : null))}
      <p style={{ margin: '6px 0 0', fontSize: 11.5, color: t.ink2 }}>{source}</p>
    </div>
  );
}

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
export function EnsoChart({ e, t, phone, upto, exportMode }) {
  const W = exportMode ? 1000 : phone ? 480 : 760, H = exportMode ? 560 : 330, L = 44, R = 14, TOP = 16, B = 30;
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
      {all.map((ym, i) => (i % (all.length > 20 ? 3 : 2) === 0 ? <text key={ym} x={X(ym)} y={H - B + 18} textAnchor="middle" fontSize={fs} fill={t.ink2}>{`${MON3[+ym.slice(4) - 1]} ${ym.slice(2, 4)}`}</text> : null))}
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
      <EnsoChart e={e} t={t} phone={phone} />
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '8px 0 4px' }}>
        <Choice t={t} small label="Which month" value={sel} onChange={setM} items={e.months.map((ym, i) => [i, `${MON3[+ym.slice(4) - 1]} ${ym.slice(2, 4)}`])} />
      </div>
      <p style={{ margin: '4px 0 2px', fontSize: 13, fontWeight: 700, color: t.ink }}>{ensoReadout(e, sel)}</p>
      {lastObs && <p style={{ margin: '2px 0', fontSize: 12.5, fontWeight: 600, color: t.ink3 }}>Measured {ymLong(lastObs[0])}: {sign(lastObs[1], 2)} °C ({ensoWord(lastObs[1])}).</p>}
      <p style={{ margin: '6px 0 0', fontSize: 11.5, color: t.ink2 }}>{source}</p>
    </div>
  );
}
