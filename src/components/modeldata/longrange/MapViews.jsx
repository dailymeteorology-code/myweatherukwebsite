/* Long range maps (1.10 update, 10 Dec 2026): the weeks ahead from NOAA GEFS's 35-day run (temperature, rain,
   pressure, the 500 hPa pattern) and the sea temperatures round the UK, observed week by week then forecast month
   by month by the NMME models. Drawn by lrCommon's drawMap, so the screen and the downloads are the same picture. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChartHead, Explainer, Choice } from './LrInfo';
import LrDownload from './LrDownload';
import {
  sampler, gridValues, drawMap, drawKey, loadOutlines, projFor, PAL, rgb, fmtDay, dayMs, issuedText, sign, ymLong,
} from './lrCommon';

/* the width a chart has to fill */
export function useWidth(ref, fallback = 600) {
  const [w, setW] = useState(fallback);
  useEffect(() => {
    if (!ref.current) return undefined;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

/* a map on the screen: draws itself again when anything it shows changes; a tap picks a place */
export function MapCanvas({ view, light, layer, lines, place, onPick, aspect = 0.82, maxW = 760, label }) {
  const box = useRef(null);
  const cv = useRef(null);
  const width = useWidth(box);
  const [o, setO] = useState(0);
  useEffect(() => { loadOutlines().then(() => setO((x) => x + 1)).catch(() => {}); }, []);
  const W = Math.max(260, Math.min(maxW, width)), H = Math.round(W * aspect);
  const proj = useMemo(() => projFor(view, W, H), [view, W, H]);
  useEffect(() => {
    const c = cv.current;
    if (!c) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = W * dpr; c.height = H * dpr;
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawMap(ctx, 0, 0, W, H, { view, light, layer, lines, place, proj, step: 3 });
  }, [view, light, layer, lines, place, W, H, proj, o]);
  const pick = (e) => {
    if (!onPick) return;
    const r = cv.current.getBoundingClientRect();
    const ll = proj.invert([((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H]);
    if (ll) onPick({ lat: +ll[1].toFixed(2), lon: +ll[0].toFixed(2) });
  };
  return (
    <div ref={box} style={{ width: '100%' }}>
      <canvas ref={cv} onClick={pick} role="img" aria-label={label}
        style={{ width: '100%', maxWidth: W, aspectRatio: `${W} / ${H}`, borderRadius: 12, cursor: onPick ? 'crosshair' : 'default', display: 'block', margin: '0 auto' }} />
    </div>
  );
}

export function HtmlKey({ t, colour, from, to, labels, title }) {
  const stops = [];
  for (let k = 0; k <= 12; k++) stops.push(`${rgb(colour(from + ((to - from) * k) / 12))} ${(k / 12) * 100}%`);
  return (
    <div style={{ margin: '8px auto 0', maxWidth: 560 }}>
      {title && <div style={{ fontSize: 11.5, fontWeight: 750, color: t.ink2, marginBottom: 3 }}>{title}</div>}
      <div style={{ height: 10, borderRadius: 99, background: `linear-gradient(90deg, ${stops.join(', ')})` }} />
      <div style={{ position: 'relative', height: 16, fontSize: 11.5, fontWeight: 700, color: t.ink3, marginTop: 2 }}>
        {labels.map(([v, txt]) => {
          const f = (v - from) / (to - from);
          return <span key={txt} style={{ position: 'absolute', left: `${f * 100}%`, transform: `translateX(${f < 0.08 ? '0' : f > 0.92 ? '-100%' : '-50%'})`, whiteSpace: 'nowrap' }}>{txt}</span>;
        })}
      </div>
    </div>
  );
}

/* ── the weeks ahead (GEFS) ── */
export const WEEK_VARS = {
  t: { name: 'Temperature', title: 'Temperature, week by week', unit: '°C', span: 5, pal: PAL.t, fmt: (v) => `${sign(v)} °C`,
    key: [[-5, '−5'], [-2.5, '−2.5'], [0, 'normal'], [2.5, '+2.5'], [5, '+5 °C']], keyTitle: 'Difference from the 1991–2020 normal for the week' },
  p: { name: 'Rain and snow', title: 'Rain and snow, week by week', unit: '%', span: 150, pal: (f) => PAL.p(f), fmt: (v) => `${Math.round(100 + v)}% of normal`,
    key: [[-100, 'none'], [-50, 'half'], [0, 'normal'], [75, '1¾×'], [150, '2½×']], keyTitle: 'Precipitation as a share of the normal for the week',
    scale: (v) => (v < 0 ? v / 100 : v / 150) },
  m: { name: 'Pressure', title: 'Pressure, week by week', unit: 'hPa', span: 15, pal: PAL.m, fmt: (v) => `${sign(v)} hPa`,
    key: [[-15, '−15'], [-7.5, '−7.5'], [0, 'normal'], [7.5, '+7.5'], [15, '+15 hPa']], keyTitle: 'Mean-sea-level pressure against normal (lines: the week\'s isobars, every 4 hPa)' },
  z: { name: '500 hPa pattern', title: 'The jet-stream pattern (500 hPa), week by week', unit: 'dam', span: 20, pal: PAL.z, fmt: (v) => `${sign(v)} dam`,
    key: [[-20, '−20'], [-10, '−10'], [0, 'normal'], [10, '+10'], [20, '+20 dam']], keyTitle: 'Height of the 500 hPa level against normal (lines: its height, every 6 dam)' },
};
const weekLabel = (w) => `Week ${w.week}: ${fmtDay(dayMs(w.from.slice(0, 10)))}–${fmtDay(dayMs(w.to.slice(0, 10)) - 86400e3)}`;

function weekLayer(wk, k, rng, grid) {
  const V = WEEK_VARS[k];
  const s = sampler(grid, wk[k], rng[k][0], rng[k][1], 1);
  const f = V.scale || ((v) => v / V.span);
  return { value: s, colour: (v) => V.pal(f(v)) };
}
function weekLines(wk, k, rng, grid, light) {
  const absKey = k === 'm' ? 'm_abs' : k === 'z' ? 'z_abs' : null;
  if (!absKey || !wk[absKey]) return [];
  const [lo, hi] = rng[absKey];
  return [{ values: gridValues(grid, wk[absKey], lo, hi), grid, step: k === 'm' ? 4 : 6, colour: light ? '#1B2433' : '#F2F5FA', width: 1.1, label: (v) => `${Math.round(v)}` }];
}

const WEEK_INFO = {
  t: 'whether each week looks warmer or colder than normal for the time of year',
  p: 'whether each week looks wetter or drier than normal: 100% is a normal week\'s rain and snow, 200% twice that',
  m: 'where pressure is higher or lower than normal each week. Higher than normal (orange) means more settled weather and, in winter, frost and fog; lower (blue) means more wind and rain. The lines are the week\'s average isobars: the wind blows along them, with low pressure on its left',
  z: 'the shape of the jet stream about 5.5 km up. Ridges (orange) bring settled, often warm weather beneath; troughs (blue) bring cooler, showery or stormy weather. A ridge near Greenland or Scandinavia is the classic sign of a cold, blocked spell for the UK',
};

export function WeeklyMaps({ t, phone, data, varKey }) {
  const [w, setW] = useState(0);
  const [info, setInfo] = useState(false);
  const [pt, setPt] = useState(null);
  const V = WEEK_VARS[varKey];
  const weeks = data?.weeks || [];
  const wk = weeks[Math.min(w, weeks.length - 1)];
  const grid = data?.grid, rng = data?.ranges;
  const layer = useMemo(() => (wk?.[varKey] ? weekLayer(wk, varKey, rng, grid) : null), [wk, varKey, rng, grid]);
  const lines = useMemo(() => (wk ? weekLines(wk, varKey, rng, grid, t.light) : []), [wk, varKey, rng, grid, t.light]);
  if (!data || !wk) return <p style={{ fontSize: 13, color: t.ink2 }}>The weekly maps are being made from the newest GEFS run: back soon.</p>;
  const runMs = dayMs(data.run.slice(0, 10));
  const at = pt && layer ? layer.value(pt.lat, pt.lon) : null;
  const source = `NOAA GEFS ${fmtDay(runMs)} 00Z run (31 members to 35 days, via AWS); normal 1991–2020: NCEP/NCAR reanalysis${varKey === 'p' ? ', precipitation GPCP' : ''} (NOAA PSL).`;
  const getSpec = () => ({
    name: `${V.name.replace(/[^A-Za-z0-9]+/g, '')}_weeks_${data.run.slice(0, 10)}`, W: 1080, H: 1350, light: t.light, count: weeks.length, current: w,
    title: V.title, label: (i) => `${weekLabel(weeks[i])} · from GEFS ${fmtDay(runMs)}`, source, issued: issuedText(data.run.replace('Z', ':00Z')), delay: () => 1300,
    body: async (ctx, i, b) => {
      await loadOutlines();
      const L = weekLayer(weeks[i], varKey, rng, grid);
      const mapH = b.h - 90;
      const mw = Math.min(b.w, mapH / 0.82);
      drawMap(ctx, b.x + (b.w - mw) / 2, b.y, mw, mapH, { view: 'atl', light: t.light, layer: L, lines: weekLines(weeks[i], varKey, rng, grid, t.light), step: 2 });
      drawKey(ctx, b.x + b.w * 0.06, b.y + mapH + 38, b.w * 0.88, { colour: (v) => L.colour(v), from: V.key[0][0], to: V.key[V.key.length - 1][0], labels: V.key, title: V.keyTitle, light: t.light, h: 18 });
    },
  });
  return (
    <div>
      <ChartHead t={t} phone={phone} title={V.title} info infoOpen={info} onInfo={() => setInfo((x) => !x)}
        sub={`The average of NOAA GEFS's 31 members, each week of the next five, against the normal for those days.`}
        right={<LrDownload t={t} getSpec={getSpec} />} />
      {info && <Explainer t={t} onClose={() => setInfo(false)} sections={[
        ['What it is', [`NOAA's GEFS ensemble is run every day to 35 days ahead, 31 times from slightly different starts. This map is the average of all 31, week by week, and shows ${WEEK_INFO[varKey]}.`]],
        ['How to read it', ['Pick a week. The stronger the colour, the further from normal. Week 1 is usually close to what happens; by weeks 3 to 5 only broad patterns have any skill, and the average of the members is pulled towards normal where they disagree, so pale colours there mean "uncertain", not "average".',
          'Tap anywhere for the number at that place.']],
        ['Why it matters for the UK', ['It bridges the gap between the 2-week forecast and the monthly outlook: if several weeks in a row lean the same way, that tilt is worth taking seriously.']],
        ['Where it comes from', [`GEFS ${fmtDay(runMs)} 00Z, read directly from NOAA's open data on AWS. The normal is the 1991–2020 average for the same days (NCEP/NCAR reanalysis${varKey === 'p' ? '; for rain and snow, the GPCP satellite and rain-gauge record' : ''}). GEFS's fields are first averaged to the normal's own 2.5-degree scale, so mountains and coasts the model sees more sharply are not mistaken for anomalies.`]],
      ]} />}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '6px 0 8px' }}>
        <Choice t={t} label="Which week" value={w} onChange={setW} small={phone} items={weeks.map((x, i) => [i, phone ? `Wk ${x.week}` : weekLabel(x)])} />
      </div>
      {phone && <div style={{ fontSize: 13, fontWeight: 750, color: t.ink, margin: '0 0 6px' }}>{weekLabel(wk)}</div>}
      {layer ? <MapCanvas view="atl" light={t.light} layer={layer} lines={lines} place={pt} onPick={setPt} label={`${V.title}: ${weekLabel(wk)}`} />
        : <p style={{ fontSize: 13, color: t.ink2 }}>This week is not in the newest run yet.</p>}
      <HtmlKey t={t} colour={(v) => (V.scale ? V.pal(V.scale(v)) : V.pal(v / V.span))} from={V.key[0][0]} to={V.key[V.key.length - 1][0]} labels={V.key} title={V.keyTitle} />
      <p style={{ margin: '8px 0 0', fontSize: 13, fontWeight: 650, color: t.ink3, minHeight: 18 }}>
        {pt ? (at == null ? 'No value there.' : `At ${pt.lat.toFixed(1)}°N ${Math.abs(pt.lon).toFixed(1)}°${pt.lon < 0 ? 'W' : 'E'}, ${weekLabel(wk)}: ${V.fmt(at)}`) : 'Tap the map for the number at any place.'}
      </p>
      <p style={{ margin: '4px 0 0', fontSize: 11.5, color: t.ink2 }}>{source}</p>
    </div>
  );
}

/* ── the sea temperatures ── */
const sstLabel = (f) => (f.kind === 'obs' ? `Observed, ${fmtDay(dayMs(f.from))}–${fmtDay(dayMs(f.to))}` : `Forecast, ${ymLong(f.month)} (NMME average)`);
const SST_KEY = [[-3, '−3'], [-1.5, '−1.5'], [0, 'normal'], [1.5, '+1.5'], [3, '+3 °C']];
export function SstMaps({ t, phone, data }) {
  const frames = data?.frames || [];
  const lastObs = Math.max(0, frames.map((f) => f.kind).lastIndexOf('obs'));
  const [i, setI] = useState(null);
  const [info, setInfo] = useState(false);
  const [pt, setPt] = useState(null);
  const k = i == null ? lastObs : Math.min(i, frames.length - 1);
  const f = frames[k];
  const layerOf = (fr) => ({ value: sampler(data.grid, fr.a, data.range[0], data.range[1], 2), colour: (v) => PAL.sst(v / 3), seaOnly: true });
  const layer = useMemo(() => (f ? layerOf(f) : null), [f]);            // eslint-disable-line react-hooks/exhaustive-deps
  if (!f) return <p style={{ fontSize: 13, color: t.ink2 }}>The sea temperatures are being read: back soon.</p>;
  const at = pt && layer ? layer.value(pt.lat, pt.lon) : null;
  const source = 'Observed: NOAA OISST v2.1 daily analyses (NOAA PSL). Forecast: the average of the NMME models (NOAA CPC). Against the 1991–2020 normal.';
  const getSpec = () => ({
    name: `Sea_temperatures_${frames[frames.length - 1]?.month || ''}`, W: 1080, H: 1350, light: t.light, count: frames.length, current: k,
    title: 'Sea temperatures round the UK: difference from normal', label: (n) => sstLabel(frames[n]), source, issued: issuedText(new Date().toISOString()), delay: () => 1000,
    body: async (ctx, n, b) => {
      await loadOutlines();
      const mapH = b.h - 90;
      const mw = Math.min(b.w, mapH / 0.82);
      drawMap(ctx, b.x + (b.w - mw) / 2, b.y, mw, mapH, { view: 'sst', light: t.light, layer: layerOf(frames[n]), step: 2 });
      drawKey(ctx, b.x + b.w * 0.06, b.y + mapH + 38, b.w * 0.88, { colour: (v) => PAL.sst(v / 3), from: -3, to: 3, labels: SST_KEY, title: 'Sea-surface temperature against the 1991–2020 normal', light: t.light, h: 18 });
    },
  });
  return (
    <div>
      <ChartHead t={t} phone={phone} title="Sea temperatures round the UK" info infoOpen={info} onInfo={() => setInfo((x) => !x)}
        sub="The past eight weeks as measured, then the next months as the NMME seasonal models forecast them."
        right={<LrDownload t={t} getSpec={getSpec} />} />
      {info && <Explainer t={t} onClose={() => setInfo(false)} sections={[
        ['What it is', ['How much warmer or colder than normal the surface of the sea is, across the North Atlantic, the North Sea and the Mediterranean’s western end.']],
        ['How to read it', ['Red is warmer than the 1991–2020 normal, blue colder. Step through the weeks to see how it has changed, then on into the forecast months. Tap anywhere for the number.']],
        ['Why it matters for the UK', ['The sea is the UK’s storage heater. Warm seas around the coasts keep nights and winters milder, feed heavier showers and rain, and make snow near coasts less likely; a cold patch south of Greenland is often linked with a stronger jet stream heading for the UK. Sea temperatures change slowly, which is why they are one of the few things that give long-range forecasts any skill.']],
      ]} />}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '6px 0 8px', alignItems: 'center' }}>
        <select value={k} onChange={(e) => setI(+e.target.value)} aria-label="Which week or month"
          style={{ font: 'inherit', fontSize: 13, fontWeight: 700, padding: '7px 10px', borderRadius: t.flat ? 8 : 12, border: 'none', background: t.track, color: t.ink }}>
          {frames.map((fr, n) => <option key={n} value={n}>{sstLabel(fr)}</option>)}
        </select>
      </div>
      <MapCanvas view="sst" light={t.light} layer={layer} place={pt} onPick={setPt} label={`Sea temperatures: ${sstLabel(f)}`} />
      <HtmlKey t={t} colour={(v) => PAL.sst(v / 3)} from={-3} to={3} labels={SST_KEY} title="Sea-surface temperature against the 1991–2020 normal" />
      <p style={{ margin: '8px 0 0', fontSize: 13, fontWeight: 650, color: t.ink3, minHeight: 18 }}>
        {pt ? (at == null ? 'Land, or no value there.' : `At ${pt.lat.toFixed(1)}°N ${Math.abs(pt.lon).toFixed(1)}°${pt.lon < 0 ? 'W' : 'E'}: ${sign(at)} °C (${sstLabel(f)})`) : 'Tap the sea for the number at any place.'}
      </p>
      <p style={{ margin: '4px 0 0', fontSize: 11.5, color: t.ink2 }}>{source}</p>
    </div>
  );
}
