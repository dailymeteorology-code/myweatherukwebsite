/* Long range maps (1.10 update, 10 Dec 2026): the map every long-range view draws on (MapCanvas, HtmlKey) and the sea
   temperatures round the UK, observed week by week then forecast month by month by the NMME models. Drawn by lrCommon's
   drawMap, so the screen and the downloads are the same picture. The weeks ahead are in WeeklyView.jsx. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChartHead, Explainer } from './LrInfo';
import LrDownload from './LrDownload';
import { sampler, drawMap, drawKey, loadOutlines, projFor, PAL, rgb, fmtDay, dayMs, issuedText, sign, ymLong } from './lrCommon';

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
  const stops = [], words = labels.length === 3 && labels.every(([, txt]) => !/\d/.test(txt));
  for (let k = 0; k <= 12; k++) stops.push(`${rgb(colour(from + ((to - from) * k) / 12))} ${(k / 12) * 100}%`);
  return (
    <div style={{ margin: '8px auto 0', maxWidth: 560 }}>
      {title && <div style={{ fontSize: 11.5, fontWeight: 750, color: t.ink2, marginBottom: 3 }}>{title}</div>}
      <div style={{ height: 10, borderRadius: 99, background: `linear-gradient(90deg, ${stops.join(', ')})` }} />
      {words ? (                                            // words, not numbers: on a phone, and in the longer languages, they take two lines
        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 2fr', gap: 8, fontSize: 11.5, lineHeight: 1.3, fontWeight: 700, color: t.ink3, marginTop: 3 }}>
          {labels.map(([, txt], i) => <span key={txt} style={{ textAlign: ['left', 'center', 'right'][i] }}>{txt}</span>)}
        </div>
      ) : <div style={{ position: 'relative', height: 16, fontSize: 11.5, fontWeight: 700, color: t.ink3, marginTop: 2 }}>
        {labels.map(([v, txt]) => {
          const f = (v - from) / (to - from);
          return <span key={txt} style={{ position: 'absolute', left: `${f * 100}%`, transform: `translateX(${f < 0.08 ? '0' : f > 0.92 ? '-100%' : '-50%'})`, whiteSpace: 'nowrap' }}>{txt}</span>;
        })}
      </div>}
    </div>
  );
}

/* where past forecasts were no better than expecting the average, a map draws this grey and its key says so */
export const NOTHING = 1e6;                                // the layer's value there
export const GREY_TEXT = 'No better than the average here';
export const greyOf = (light) => (light ? [196, 201, 209] : [88, 97, 112]);
export function GreyKey({ t }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 7, margin: '6px auto 0', maxWidth: 560, fontSize: 11.5, fontWeight: 650, color: t.ink3 }}>
      <span aria-hidden="true" style={{ width: 20, height: 10, borderRadius: 3, flexShrink: 0, background: rgb(greyOf(t.light)) }} />
      <span>{GREY_TEXT}</span>
    </div>
  );
}
/* the same on a canvas: x, y its top left corner, w the width of the colour key above it */
export function drawGreyKey(ctx, x, y, w, light) {
  ctx.save();
  ctx.fillStyle = rgb(greyOf(light)); ctx.fillRect(x, y, 34, 16);
  ctx.fillStyle = light ? '#24324A' : '#E3EAF4'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  ctx.font = `650 ${Math.round(w / 48)}px system-ui, -apple-system, Segoe UI, sans-serif`; ctx.fillText(GREY_TEXT, x + 44, y + 8);
  ctx.restore();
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
