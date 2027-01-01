/* Long range, the polar vortex (15 Nov 2026; remade 26 Dec 2026 at the user's request: "make each Long Range forecast and
   model much much better"). Its strength is the westerly wind all the way round the Arctic at 60N and 10 hPa, about 30 km up.

   Since 1 Jan 2027 the forecast is ECMWF's, 100 members 46 days ahead (the user: "extend the polar vortex forecast as far as
   possible and use the ECMWF"; mdata/lr_ecvortex.py), with GEFS's mean beside it; without it the page is GEFS's, as before.

   The weeks are tiles, as in the other views; the week picked says in words how strong the vortex looks against normal,
   the chance that it breaks down (the winds reversed), and how often such forecasts have been right. The chart has what has
   been measured (GFS's analyses), the newest GFS run to 16 days, every member with their mean, and the
   1991-2020 normal; pointing at a line, or pressing on it, picks it out (the user's wish of 15 Nov 2026). GEFS keeps the
   vortex too strong: the server takes that out (tools/modeldata/mdata/lr_vortex.py). What is said is worked out in vortex.js. */
import React, { useMemo, useRef, useState } from 'react';
import { Map as MapIcon } from 'lucide-react';
import { ChartHead, Explainer } from './LrInfo';
import LrDownload from './LrDownload';
import { useWidth } from './MapViews';
import { WeekTiles, TrackRecord } from './WeeklyView';
import { weekLabel } from './weekly';
import { DAY, dayMs, fmtDay, issuedText, MON3, drawChart, chartWidth, CHART_H, diverging } from './lrCommon';
import { ready, shownOf, wind, normalAt, vortexWords, fiveWords, nowWords } from './vortex';

const FONT = 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
const ENS_C = '#2F7FE0', GEFS_C = '#0E9F8E', GFS_C = '#E8862A', REV_C = '#DC2626', PICK_C = '#9333EA';   // picked out: purple, apart from every other line
const TILE = diverging(['#F6C9A8', '#DD5A35', '#8E1B1B'], ['#BCD0F2', '#4A74CE', '#1E3A8A']);   // weaker: towards the red of a breakdown; stronger: blue
const FULL = 25;                                           // m/s from normal at a tile's full colour

const fmtWhen = (ms) => {
  const d = new Date(ms), day = d.toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
  return d.getUTCHours() ? `${day} ${String(d.getUTCHours()).padStart(2, '0')}:00 UTC` : day;
};
const tenth = (u) => `${Math.round(u * 10) < 0 ? '−' : ''}${Math.abs(u).toFixed(1)}`;
/* a line's value at a time, between its points (only to find which line is nearest the pointer) */
function valueAt(pts, ms) {
  if (!pts.length || ms < pts[0][0] || ms > pts[pts.length - 1][0]) return null;
  let i = 1;
  while (i < pts.length && pts[i][0] < ms) i++;
  if (i >= pts.length) return pts[pts.length - 1][1];
  const [a, ua] = pts[i - 1], [b, ub] = pts[i];
  return b === a ? ua : ua + ((ub - ua) * (ms - a)) / (b - a);
}
/* the line's own point nearest a time: what the label shows, so its numbers are always the line's */
function pointNear(pts, ms) {
  let best = null;
  for (const p of pts) if (!best || Math.abs(p[0] - ms) < Math.abs(best[0] - ms)) best = p;
  return best;
}
const runOf = (iso) => (iso ? ` ${iso.slice(8, 10)}/${iso.slice(5, 7)} ${iso.slice(11, 13)}Z` : '');

/* the forecast whose members are drawn: ECMWF's, GEFS's corrected ones, or, until the server has made those, GEFS's own */
export const ensOf = (v) => shownOf(v) || v?.gefs || {};
const isEc = (v) => ensOf(v).model === 'ECMWF';

/* Drawn as wide as the place it stands in (`width`, in pixels), so its lettering is 11 pixels at any width. Point at a line
   (or press on it, on a phone or tablet) to pick it out: that member's whole path in purple, the others faded, and a label
   with what it says that day, its lowest and highest, whether it reverses the winds, and the other lines on the same day. */
export function VortexChart({ v, t, width = 1000, touch, week, upto, exportMode }) {
  const W = width, H = exportMode ? CHART_H : Math.round(Math.max(290, Math.min(360, W * 0.5))), L = exportMode ? 44 : 30, R = 10, TOP = exportMode ? 24 : 20, B = exportMode ? 74 : 26;
  const now = useMemo(() => Date.now(), [v]);
  const back = W < 480 ? 30 : 60, g = ensOf(v), ec = isEc(v), gfs = v?.gfs;
  const series = useMemo(() => {
    const G = ensOf(v), O = isEc(v) ? v?.outlook : null, days = (G.days || []).map(dayMs), line = (m) => (m || []).map((u, i) => [days[i], u]).filter(([, u]) => u != null);
    return {
      an: (v?.analysis || []).map(([d, u]) => [dayMs(d), u]), gf: (v?.gfs?.points || []).map(([d, u]) => [dayMs(d), u]),
      days, members: (G.members || []).map(line), mean: line(G.mean), gefs: (O?.mean || []).map((u, i) => [dayMs(O.days[i]), u]).filter(([, u]) => u != null),
    };
  }, [v]);
  const x0 = now - back * DAY, x1 = Math.max(now + 16 * DAY, ...series.days, ...series.gf.map(([x]) => x));
  const normal = useMemo(() => {
    const out = [];
    if (v?.normal?.length) for (let ms = Math.ceil(x0 / DAY) * DAY; ms <= x1; ms += DAY) out.push([ms, normalAt(v.normal, ms)]);
    return out;
  }, [v, x0, x1]);
  const all = [...series.an.filter(([x]) => x >= x0), ...series.gf, ...series.mean, ...series.gefs, ...normal, ...series.members.flat()].map(([, u]) => u);
  const lo = Math.min(-10, ...all), hi = Math.max(40, ...all), step = hi - lo > 75 ? 20 : 10, yMin = Math.floor(lo / step) * step, yMax = Math.ceil(hi / step) * step;   // so that 0 is always a line of the scale
  const X = (ms) => L + ((ms - x0) / (x1 - x0)) * (W - L - R);
  const Y = (u) => TOP + ((yMax - u) / (yMax - yMin)) * (H - TOP - B);
  const cut = upto == null ? Infinity : upto;              // the downloads' frames: the forecasts drawn to this time
  const path = (pts, end = Infinity) => pts.filter(([x]) => x >= x0 && x <= Math.min(x1, end)).map(([x, u], i) => `${i ? 'L' : 'M'}${X(x).toFixed(1)},${Y(u).toFixed(1)}`).join('');
  const months = [];
  for (let m = new Date(x0), ms = Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1); ms < x1; ms = Date.UTC(new Date(ms).getUTCFullYear(), new Date(ms).getUTCMonth() + 1, 1)) months.push(ms);
  const ticks = [];
  for (let u = yMin; u <= yMax; u += step) ticks.push(u);

  const lines = useMemo(() => [
    ...series.members.map((pts, i) => ({ key: `m${i}`, kind: 'member', n: i + 1, pts, colour: PICK_C })),
    { key: 'mean', kind: 'mean', pts: series.mean, colour: ENS_C },
    ...(series.gefs.length ? [{ key: 'gefs', kind: 'gefs', pts: series.gefs, colour: GEFS_C }] : []),
    { key: 'gfs', kind: 'gfs', pts: series.gf, colour: GFS_C },
    { key: 'an', kind: 'an', pts: series.an, colour: t.ink },
    { key: 'normal', kind: 'normal', pts: normal, colour: t.ink2 },
  ], [series, normal, t]);
  const [pick, setPick] = useState(null);                   // { key, ms, u }: the line picked out and its own point
  const locate = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const sx = ((e.clientX - r.left) / r.width) * W, sy = ((e.clientY - r.top) / r.height) * H;
    if (sx < L - 6 || sx > W - R + 6 || sy < TOP - 10 || sy > H - B + 10) return null;
    const ms = x0 + ((Math.min(Math.max(sx, L), W - R) - L) / (W - L - R)) * (x1 - x0);
    let best = null;
    for (const ln of lines) {
      const u = valueAt(ln.pts, ms);
      if (u == null) continue;
      const d = Math.abs(Y(u) - sy);
      if (!best || d < best.d) best = { ln, d };
    }
    if (!best || best.d > (touch ? 44 : 26)) return null;   // a finger is wider than a pointer
    const p = pointNear(best.ln.pts, ms);
    return p ? { key: best.ln.key, ms: p[0], u: p[1] } : null;
  };
  const picked = pick ? lines.find((l) => l.key === pick.key) : null;
  const label = useMemo(() => {
    if (!picked) return null;
    const name = picked.kind === 'member' ? (ec ? `ECMWF member ${picked.n} of ${series.members.length}` : `GEFS member ${picked.n} of ${series.members.length}`)
      : picked.kind === 'mean' && ec ? 'ECMWF mean (the average of the members)'
        : picked.kind !== 'an' && picked.kind !== 'gfs' && picked.kind !== 'normal' ? 'GEFS mean (the average of the members)'
        : picked.kind === 'gfs' ? `GFS${runOf(gfs?.run)}`
          : picked.kind === 'an' ? 'Measured (GFS analysis)' : 'Normal (the 1991–2020 average)';
    const rows = [];
    if (['member', 'mean', 'gfs', 'gefs'].includes(picked.kind)) {
      const pts = picked.pts.filter(([x]) => x > now - DAY);
      if (pts.length) {
        const lo = pts.reduce((a, b) => (b[1] < a[1] ? b : a)), hi = pts.reduce((a, b) => (b[1] > a[1] ? b : a));
        rows.push(`Lowest ${tenth(lo[1])} m/s (${fmtDay(lo[0])}), highest ${tenth(hi[1])} (${fmtDay(hi[0])})`);
        const rev = pts.find(([, u]) => u < 0);
        rows.push(rev ? `Reverses the winds on ${fmtDay(rev[0])}` : `Keeps the winds westerly to ${fmtDay(pts[pts.length - 1][0])}`);
      }
    }
    const same = [['mean', ec ? 'ECMWF mean' : 'GEFS mean', series.mean], ['gefs', 'GEFS mean', series.gefs], ['gfs', 'GFS', series.gf], ['an', 'Measured', series.an], ['normal', 'Normal', normal]]
      .filter(([k]) => k !== picked.key)
      .map(([, l, pts]) => { const p = pts.find(([x]) => Math.abs(x - pick.ms) < 3600e3) || (l === 'Normal' ? pointNear(pts, pick.ms) : null); return p ? [l, tenth(p[1])] : null; })
      .filter(Boolean);
    return { name, when: fmtWhen(pick.ms), rows, same };
  }, [picked, pick, series, normal, gfs, now, ec]);

  const fade = picked?.kind === 'member', fs = exportMode ? 15 : 11, bottom = H - B, bg = t.light ? '#fff' : '#0E1624';
  const wx = week ? [X(Math.max(x0, dayMs(week.from.slice(0, 10)))), X(Math.min(x1, dayMs(week.to.slice(0, 10))))] : null;
  const keyItem = (x, label, el) => <g key={label}>{el(x)}<text x={x + 34} y={H - 13} fontSize={fs} fill={t.ink3}>{label}</text></g>;
  const dash = (c, w, d) => (x) => <line x1={x} x2={x + 26} y1={H - 18} y2={H - 18} stroke={c} strokeWidth={w} strokeDasharray={d} opacity={w < 2 ? 0.6 : 1} />;
  return (
    <div style={{ position: 'relative' }}>
      <svg viewBox={`0 0 ${W} ${H}`} width={exportMode ? W : undefined} height={exportMode ? H : undefined} fontFamily={FONT}
        style={exportMode ? undefined : { width: '100%', height: 'auto', display: 'block', touchAction: 'pan-y', cursor: 'crosshair', userSelect: 'none' }}
        role="img" aria-label="The westerly wind at 60 degrees north and 10 hPa: point at or press on a line to see what it says"
        onPointerDown={(e) => setPick(locate(e))}
        onPointerMove={(e) => { if (e.pointerType === 'mouse' || e.buttons) setPick(locate(e)); }}
        onPointerLeave={(e) => { if (e.pointerType === 'mouse') setPick(null); }}>
        {exportMode && <rect x={0} y={0} width={W} height={H} fill={bg} rx={12} />}
        {ticks.map((u) => (
          <g key={u}>
            {u !== 0 && <line x1={L} x2={W - R} y1={Y(u)} y2={Y(u)} stroke={t.line} />}
            <text x={L - 5} y={Y(u) + 4} textAnchor="end" fontSize={fs} fill={t.ink2}>{u < 0 ? `−${-u}` : u}</text>
          </g>
        ))}
        {months.map((ms) => (
          <g key={ms}>
            <line x1={X(ms)} x2={X(ms)} y1={TOP} y2={bottom} stroke={t.line} strokeDasharray="2 4" />
            <text x={X(ms) + 4} y={bottom + (exportMode ? 19 : 15)} fontSize={fs} fontWeight="650" fill={t.ink2}>{MON3[new Date(ms).getUTCMonth()]}</text>
          </g>
        ))}
        {/* below nought: the winds have reversed */}
        <rect x={L} y={Y(0)} width={W - L - R} height={Math.max(0, Y(yMin) - Y(0))} fill={REV_C} opacity={0.07} />
        {wx && <rect x={wx[0]} y={TOP + 1} width={Math.max(2, wx[1] - wx[0])} height={bottom - TOP - 2} fill={t.accent} fillOpacity={0.09} stroke={t.accent} strokeWidth={1.6} rx={3} />}
        <line x1={L} x2={W - R} y1={Y(0)} y2={Y(0)} stroke={REV_C} strokeWidth={1.5} strokeDasharray="6 4" />
        <text x={L + 6} y={bottom - (exportMode ? 10 : 7)} fontSize={fs} fontWeight="700" fill={REV_C} stroke={bg} strokeWidth={3} paintOrder="stroke" strokeLinejoin="round">Below 0: winds reversed, a breakdown</text>
        <path d={path(normal)} fill="none" stroke={t.ink2} strokeWidth={1.6} strokeDasharray="5 4" />
        {series.members.map((m, i) => <path key={i} d={path(m, cut)} fill="none" stroke={ENS_C} strokeWidth={1} opacity={(fade ? 0.5 : 1) * (ec ? 0.17 : 0.28)} />)}
        <path d={path(series.gefs, cut)} fill="none" stroke={GEFS_C} strokeWidth={2.2} opacity={fade ? 0.55 : 1} strokeLinejoin="round" />
        <path d={path(series.mean, cut)} fill="none" stroke={ENS_C} strokeWidth={3} opacity={fade ? 0.55 : 1} strokeLinejoin="round" />
        <path d={path(series.gf, cut)} fill="none" stroke={GFS_C} strokeWidth={2.2} opacity={fade ? 0.55 : 1} strokeLinejoin="round" />
        <path d={path(series.an)} fill="none" stroke={t.ink} strokeWidth={2.6} strokeLinejoin="round" />
        <line x1={X(now)} x2={X(now)} y1={TOP} y2={bottom} stroke={t.ink} strokeWidth={1} opacity={0.5} />
        <text x={X(now) - 5} y={TOP + (exportMode ? 14 : 10)} textAnchor="end" fontSize={fs} fontWeight="700" fill={t.ink}>Today</text>
        <text x={2} y={exportMode ? 15 : 11} fontSize={fs} fill={t.ink2}>m/s</text>
        {exportMode && [
          keyItem(L, 'Measured', dash(t.ink, 3)), keyItem(L + 125, 'GFS', dash(GFS_C, 3)), keyItem(L + 215, ec ? 'ECMWF members' : 'GEFS members', dash(ENS_C, 1.3)),
          keyItem(L + 385, 'Their mean', dash(ENS_C, 3.6)), keyItem(L + 520, 'Normal (1991–2020)', dash(t.ink2, 2, '5 4')), ec && series.gefs.length > 0 && keyItem(L + 715, 'GEFS mean', dash(GEFS_C, 3)),
        ]}
        {picked && !exportMode && (
          <g pointerEvents="none">
            <path d={path(picked.pts)} fill="none" stroke={picked.colour} strokeWidth={picked.kind === 'member' ? 2.8 : 4} strokeDasharray={picked.kind === 'normal' ? '5 4' : undefined} />
            <line x1={X(pick.ms)} x2={X(pick.ms)} y1={TOP} y2={bottom} stroke={picked.colour} strokeWidth={1} strokeDasharray="3 3" opacity={0.7} />
            <circle cx={X(pick.ms)} cy={Y(pick.u)} r={5} fill={picked.colour} stroke={bg} strokeWidth={2} />
          </g>
        )}
      </svg>
      {picked && label && !exportMode && (() => {
        const px = X(pick.ms) / W, py = Y(pick.u) / H;
        return (
          <div role="status" aria-live="polite" style={{
            position: 'absolute', pointerEvents: 'none', zIndex: 2,
            /* beside the point, on the side with more room; on a phone under the chart, so that the whole line can be seen */
            ...(W < 480 ? { left: 0, right: 0, top: 'calc(100% + 2px)' } : {
              width: 'max-content', maxWidth: 300, top: `${py * 100}%`, transform: `translateY(${py > 0.42 ? 'calc(-100% - 10px)' : '10px'})`,
              ...(px > 0.5 ? { right: `calc(${(1 - px) * 100}% + 12px)` } : { left: `calc(${px * 100}% + 12px)` }),
            }),
            ...t.glass, ...(W < 480 ? { background: t.solid } : {}), borderRadius: t.flat ? 10 : 14, padding: '8px 11px', fontSize: 12, lineHeight: 1.45, color: t.ink3,
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 800, color: t.ink, fontSize: 12.5 }}>
              <span style={{ width: 14, height: 3, borderRadius: 2, background: picked.colour, flexShrink: 0 }} />{label.name}
            </div>
            <div style={{ fontWeight: 750, color: t.ink }}><span>{label.when}</span>{': '}<span>{`${tenth(pick.u)} m/s`}</span></div>
            {label.rows.map((r) => <div key={r} style={{ fontWeight: 550 }}>{r}</div>)}
            {label.same.length > 0 && (
              <div style={{ marginTop: 3, color: t.ink2, fontSize: 11.5, display: 'flex', flexWrap: 'wrap', gap: '0 9px' }}>
                <span>The same day:</span>{label.same.map(([l, x]) => <span key={l} style={{ whiteSpace: 'nowrap' }}><span>{l}</span>{` ${x}`}</span>)}
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
}

const swatch = (c, { dash, thin, band } = {}) => (
  <svg width="26" height="12" aria-hidden="true">
    {band ? <rect x="1" y="1" width="24" height="10" rx="2" fill={c} opacity="0.25" stroke={c} strokeDasharray="3 2" />
      : <line x1="1" x2="25" y1="6" y2="6" stroke={c} strokeWidth={thin ? 1.2 : 2.8} strokeDasharray={dash ? '4 3' : undefined} opacity={thin ? 0.6 : 1} />}
  </svg>
);

function infoFor(t, v) {
  const O = shownOf(v), ec = isEc(v), n = ensOf(v).members?.length || 30, R = O?.record, S = R?.seen, F = R?.five, U = O?.uk;
  return [
    ['What it is', [
      'Every winter a ring of strong west-to-east winds forms 15 to 50 km above the Arctic, in the stratosphere, around a huge pool of very cold air over the pole. That is the stratospheric polar vortex. While it is strong it keeps the cold air locked up over the Arctic.',
      'Now and then it is knocked off the pole, stretched or split in two, and the air above the Arctic warms by tens of degrees in a few days: a sudden stratospheric warming. If the winds round the pole turn from westerly to easterly, the vortex has broken down. That happens in about 6 winters of 10.',
    ]],
    ['How to read it', [
      'Each tile is a week, with the wind expected round the Arctic. Red is a weaker vortex than normal, blue a stronger one. Pick a week for how sure that is: "almost certainly" is a chance of 95% or more, "very likely" 85%, "likely" 70%, "leaning" 58%.',
      'On the chart each line is the speed of the west-to-east wind all the way round the 60°N circle, about 30 km up (10 hPa), day by day; 10 m/s is 22 mph. Everything left of "Today" has happened; everything right of it is forecast.',
      [swatch(t.ink), 'What has been measured (the GFS model\'s analyses).'],
      [swatch(GFS_C), 'The newest GFS forecast, 16 days ahead.'],
      ec ? [swatch(ENS_C, { thin: true }), `Each of ECMWF's ${n} forecasts: the same model run ${n} times with slightly different starts, 46 days ahead. Where they fan out, the forecast is unsure; where they stay together, it is confident.`]
        : [swatch(ENS_C, { thin: true }), `Each of the ${n} GEFS ensemble members: the same model run ${n} times with slightly different starts, 35 days ahead. Where they fan out, the forecast is unsure; where they stay together, it is confident.`],
      [swatch(ENS_C), 'The average of the members.'],
      ec && v?.outlook?.mean && [swatch(GEFS_C), 'The average of NOAA\'s GEFS, 30 forecasts 35 days ahead, to compare.'],
      [swatch(t.ink2, { dash: true }), 'The normal for each date (the 1991–2020 average). Below it the vortex is weaker than usual, above it stronger.'],
      [swatch(REV_C, { band: true }), 'Below 0 the winds have reversed. From November to March that is a breakdown, also called a major warming.'],
      [swatch(PICK_C), 'Point at any line, or press on it on a phone or tablet, to pick it out: one member\'s whole path turns purple, with what it says that day.'],
    ]],
    ['Why it matters for the UK', [
      'What happens 30 km up can work its way down over the following weeks. After a breakdown, high pressure near Greenland or Scandinavia and winds from the north or east become more likely; after a strong vortex, westerly winds from the Atlantic do.',
      U && `It tilts the odds and no more. In the three weeks after a breakdown the chance of a very cold week in the next six has been ${U.after.cold}%; at the same time of year it is usually ${U.usual.cold}%. With a strong vortex it has been ${U.strong.cold}%. Not every breakdown reaches the ground.`,
    ]],
    ['How good it has been', [
      ec && `The chances are the share of ECMWF's ${n} forecasts, as they come. ECMWF does not give out its past forecasts of this wind, so they cannot be tested here yet. Each day's run is kept, so that they can be later.`,
      R && `Tested on ${R.starts} past forecasts, ${R.from.slice(0, 4)} to ${R.to.slice(0, 4)}: each winter was forecast by a version that had never seen it.`,
      R && 'The bars show how often the forecast had the vortex on the right side of normal for the week. The tick is what a guess would get: always picking the side that was the more common in recent years.',
      S && `Of the breakdowns in those winters it had given a chance of ${S.at}% or more to ${S.weeks[0][0]} of ${S.weeks[0][1]} a week ahead, ${S.weeks[1][0]} of ${S.weeks[1][1]} two weeks ahead and ${S.weeks[2][0]} of ${S.weeks[2][1]} three weeks ahead.`,
      F && `When it gave a breakdown within five weeks a chance of 50% or more, one came in ${F.high[1]} of ${F.high[0]} forecasts; when it gave under 10%, in ${F.low[1]} of ${F.low[0]}.`,
    ]],
    ['How it is made', [
      ec ? 'ECMWF, the European weather centre, runs its model 100 times a day out to 46 days. The lines are the ones of its own chart, read to 0.1 m/s.' : 'NOAA\'s GEFS makes 30 forecasts from slightly different starts, to 35 days. From the third week on it keeps the vortex too strong, by 3 to 4 m/s on average. That is measured on its past forecasts and taken out of every line, and what is left is believed only as far as it has come true before.',
      'The measured record since 1979 that it is held against, the normal and the usual chance of a breakdown are from NASA\'s MERRA-2, as given on its Ozone Watch pages.',
    ]],
  ].map(([h, items]) => [h, items.filter(Boolean)]);
}

function Key({ t, n, ec, gefs }) {
  const line = (c, { h = 3, dash, o = 1 } = {}) => <span aria-hidden="true" style={{ width: 20, height: 0, borderTop: `${h}px ${dash ? 'dashed' : 'solid'} ${c}`, opacity: o, flexShrink: 0 }} />;
  const items = [[line(t.ink), 'Measured'], [line(GFS_C), 'GFS'], [line(ENS_C, { h: 1.5, o: 0.7 }), ec ? `ECMWF members (${n})` : `GEFS members (${n})`], [line(ENS_C), 'Their mean'], ...(gefs ? [[line(GEFS_C), 'GEFS mean']] : []), [line(t.ink2, { h: 2, dash: true }), 'Normal (1991–2020)']];
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px 14px', margin: '6px 0 0' }}>
      {items.map(([el, label]) => <span key={label} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, fontWeight: 600, color: t.ink3 }}>{el}<span>{label}</span></span>)}
    </div>
  );
}

/* what has followed in the UK: after a breakdown, usually, and after a strong vortex */
function UkTable({ t, uk }) {
  if (!uk) return null;
  const cols = [['after', 'After a breakdown', REV_C], ['usual', 'Usually', t.ink2], ['strong', 'Strong vortex', '#4A74CE']];
  const rows = [['cold', 'A very cold week within six weeks'], ['cool', 'Colder than normal two to four weeks later']];
  return (
    <div style={{ marginTop: 16 }}>
      <div style={{ fontSize: 12.5, fontWeight: 800, color: t.ink, marginBottom: 6 }}>What has followed in the UK in winter</div>
      <div role="table" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.5fr) repeat(3, minmax(0, 1fr))', fontSize: 12, fontWeight: 650, color: t.ink3, lineHeight: 1.3 }}>
        <span role="columnheader" />
        {cols.map(([k, name, c]) => <span key={k} role="columnheader" style={{ padding: '6px 6px', fontWeight: 800, color: t.ink, borderBottom: `2.5px solid ${c}`, alignSelf: 'end' }}>{name}</span>)}
        {rows.map(([r, name], i) => (
          <React.Fragment key={r}>
            <span role="rowheader" style={{ padding: '7px 8px 7px 0', color: t.ink2, borderBottom: i ? 'none' : `1px solid ${t.line}` }}>{name}</span>
            {cols.map(([k]) => <span key={k} role="cell" style={{ padding: '7px 0 7px 6px', whiteSpace: 'nowrap', color: k === 'usual' ? t.ink2 : t.ink, borderBottom: i ? 'none' : `1px solid ${t.line}` }}>{`${Math.round(uk[k][r] / 10)} of 10`}</span>)}
          </React.Fragment>
        ))}
      </div>
      <p style={{ margin: '7px 0 0', fontSize: 11.5, lineHeight: 1.45, fontWeight: 600, color: t.ink2 }}>{`Central England's temperature after ${uk.after.n} breakdowns since ${uk.after.since} (from any day of the three weeks after each) and in ${uk.strong.n} weeks since ${uk.strong.since} with winds 10 m/s or more above normal. A very cold week is among the coldest tenth for its time of year.`}</p>
    </div>
  );
}

export function VortexView({ t, phone, touch, v, onMap }) {
  const [info, setInfo] = useState(false);
  const [w, setW] = useState(0);
  const chart = useRef(null), width = Math.max(260, useWidth(chart, phone ? 340 : 600));
  const g = ensOf(v), ec = isEc(v), good = ready(v), O = shownOf(v), weeks = good ? O.weeks : [], wk = weeks[w], n = g.members?.length || 0;
  const say = wk && vortexWords(wk, O.record), now = nowWords(v), all = good ? fiveWords(O.five) : null;
  const at = weeks.map((x, i) => ({ d: x, nothing: false, hit: O.record?.hit?.[i], base: O.record?.base?.[i] }));
  const gefsRun = ec ? v?.outlook?.run : g.run, runs = [v?.gfs?.run && `GFS${runOf(v.gfs.run)}`, gefsRun && `GEFS${runOf(gefsRun)}`].filter(Boolean).join(', ');
  const source = ec ? `ECMWF${runOf(g.run)}, extended range (CC BY 4.0). ${runs} (NOAA, via AWS); GEFS corrected on its past forecasts. Normal: MERRA-2 (NASA Ozone Watch).` : good ? `${runs} (NOAA, via AWS); GEFS corrected on its past forecasts. Normal: MERRA-2 (NASA Ozone Watch).` : `${runs} (NOAA, via AWS).`;
  const getSpec = () => {
    const days = g.days, k = days.length;
    const readout = (i) => {
      const m = g.mean?.[i], under = g.members.filter((x) => x[i] != null && x[i] < 0).length;
      return ec ? `${fmtDay(dayMs(days[i]))}: ECMWF mean ${m != null ? `${tenth(m)} m/s` : '–'}; ${under} of ${n} members with the winds reversed`
        : `${fmtDay(dayMs(days[i]))}: GEFS mean ${m != null ? `${tenth(m)} m/s` : '–'}; ${under} of ${n} members with the winds reversed`;
    };
    return {
      name: `Polar_vortex_${(g.run || '').slice(0, 10)}`, W: 1600, H: 1000, light: t.light, count: k, current: k - 1, delay: (i) => (i === k - 1 ? 2500 : 250),
      title: 'The polar vortex: the westerly wind at 60°N, 10 hPa', label: (i) => (ec && all && i === k - 1 ? all.split(': 8 in 10')[0].replace(/\.?$/, '.') : readout(i)), source, issued: issuedText(g.run ? g.run.replace('Z', ':00Z') : null),
      body: (ctx, i, b) => drawChart(ctx, b, <VortexChart v={v} t={t} upto={dayMs(days[i]) + 3600e3} width={chartWidth(b)} exportMode />),
    };
  };
  const act = { border: 'none', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 11px', borderRadius: t.flat ? 8 : 999,   // as the Download button beside it
    fontSize: 12.5, fontWeight: 750, background: t.track, color: t.ink, boxShadow: t.trackShadow, whiteSpace: 'nowrap' };
  const p = { margin: '4px 0 0', fontSize: 13, lineHeight: 1.45, fontWeight: 600, color: t.ink3 };
  const answer = say && (
    <div aria-live="polite">
      <div style={{ fontSize: 12, fontWeight: 750, color: t.ink2 }}>{weekLabel(wk)}</div>
      <div style={{ fontSize: phone ? 18 : 21, fontWeight: 850, lineHeight: 1.2, letterSpacing: '-0.01em', color: t.ink, margin: '3px 0 0' }}>{say.title}</div>
      <p style={p}>{say.chance}</p>
      <p style={{ ...p, color: t.ink }}>{say.breakdown}</p>
      {say.record && <p style={p}>{say.record}</p>}
    </div>
  );
  const uk = good && <UkTable t={t} uk={O.uk} />, under = !phone && width < 520;
  return (
    <div>
      <ChartHead t={t} phone={phone} title="The polar vortex" info infoOpen={info} onInfo={() => setInfo((x) => !x)}
        sub={ec ? 'How strong the winds round the Arctic look, about 30 km up, in each of the next six weeks, and the chance that they reverse: a breakdown.'
          : 'How strong the winds round the Arctic look, about 30 km up, in each of the next five weeks, and the chance that they reverse: a breakdown.'}
        right={<>
          {onMap && <button type="button" onClick={onMap} title="The 10 hPa winds on the map (GFS)" style={act}><MapIcon size={14} />See it on the map</button>}
          {g.days?.length > 0 && <LrDownload t={t} getSpec={getSpec} />}
        </>} />
      {info && <Explainer t={t} onClose={() => setInfo(false)} sections={infoFor(t, v)} />}
      {(all || now) && (
        <div style={{ margin: '0 0 10px', fontSize: 13.5, lineHeight: 1.45, fontWeight: 650, color: t.ink3 }}>
          {all && <p style={{ margin: 0, fontWeight: 800, color: t.ink }}>{all}</p>}
          {now && <p style={{ margin: 0 }}>{now}</p>}
        </div>
      )}
      {good ? <WeekTiles t={t} phone={phone} weeks={weeks} at={at} value={w} onChange={setW} col={(x) => TILE((x.u - x.normal) / FULL)} fmt={(x) => `${wind(x.u)} m/s`} />
        : <p style={{ ...p, margin: '0 0 8px' }}>The week-by-week outlook is being worked out from the newest GEFS run: back soon.</p>}
      <div style={{ display: 'grid', gap: phone ? 10 : 18, gridTemplateColumns: phone || !good ? '1fr' : 'minmax(0, 1.35fr) minmax(250px, 1fr)', alignItems: 'start' }}>
        {phone && answer}
        <div style={{ minWidth: 0 }}>
          <div ref={chart}><VortexChart v={v} t={t} width={width} touch={touch} week={wk} /></div>
          <Key t={t} n={n} ec={ec} gefs={ec && v?.outlook?.mean?.length > 0} />
          <p style={{ margin: '6px 0 0', fontSize: 12, fontWeight: 650, color: t.accent }}>{touch ? 'Press on any line to see what that member (or line) says.' : 'Point at any line to see what that member (or line) says.'}</p>
          {under && uk}
        </div>
        {good && (
          <div>
            {!phone && answer}
            {!under && uk}
            <TrackRecord t={t} weeks={weeks} at={at} title="How often past forecasts were right" />
          </div>
        )}
      </div>
      <p style={{ margin: '12px 0 0', fontSize: 11.5, lineHeight: 1.45, color: t.ink2 }}>{source}</p>
    </div>
  );
}
