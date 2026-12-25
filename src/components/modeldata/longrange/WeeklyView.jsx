/* Long range: the five weeks ahead (10 Dec 2026; remade 25 Dec 2026 at the user's request: "make each Long Range forecast
   and model much much better"). Temperature, rain, pressure and the 500 hPa pattern, from NOAA GEFS and, for weeks 1 and
   2, ECMWF's ensemble, corrected on their own past forecasts (tools/modeldata/mdata/lr_weeks.py).

   The answer for a place comes first, in words: what the week looks like, how sure that is, and how often such forecasts
   have been right. The five weeks are tiles with the place's own numbers. The map draws nothing (grey) where past
   forecasts for that week ahead were no better than expecting an average week. What is said is worked out in weekly.js. */
import React, { useMemo, useState } from 'react';
import { ChartHead, Explainer, Choice } from './LrInfo';
import LrDownload from './LrDownload';
import { MapCanvas, HtmlKey } from './MapViews';
import { VARS, REGIONS, PlacePicker, boxesOf } from '@/components/modeldata/Seasonal';
import { gridValues, drawMap, drawKey, loadOutlines, PAL, VIEWS, rgb, fmtDay, dayMs, issuedText } from './lrCommon';
import { WEEK_VARS, NO_GAIN, hasChances, colourOf, weekLabel, weekDates, readers, anyNothing, weekAt, weekWords } from './weekly';

const NONE = 1e6;                                          // the map's value where the forecast has shown nothing
const LEAN = 0.8;                                          // the lean (chance of the high fifth less the low one) at full colour
const greyOf = (light) => (light ? [196, 201, 209] : [88, 97, 112]);
const inkOn = (c) => ((c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114) > 150 ? '#14202F' : '#FFFFFF');
const GREY_TEXT = 'No better than the average here';

function layerOf(R, k, mode, light) {
  const lean = mode === 'lean';
  if (!R?.d || (lean && !(R.lo && R.hi))) return null;
  const read = lean ? (la, lo) => { const a = R.lo(la, lo), b = R.hi(la, lo); return a == null || b == null ? null : (b - a) / 100; } : R.d;
  const col = lean ? (v) => PAL[k](v / LEAN) : colourOf(k), grey = greyOf(light);
  return {
    value: (la, lo) => { const v = read(la, lo); if (v == null) return null; const g = R.gain?.(la, lo); return g != null && g < NO_GAIN ? NONE : v; },
    colour: (v) => (v === NONE ? grey : col(v)),
  };
}
function linesOf(data, wk, k, light, R) {
  const abs = `${k}_abs`;
  if (!wk?.[abs]) return [];
  const [lo, hi] = data.ranges[abs];
  return [{ values: gridValues(data.grid, wk[abs], lo, hi), grid: data.grid, step: k === 'm' ? 4 : 6, colour: light ? '#1B2433' : '#F2F5FA', width: 1.1, label: (v) => `${Math.round(v)}`,
    hide: R?.gain ? (la, lo) => { const g = R.gain(la, lo); return g != null && g < NO_GAIN; } : null }];
}
function keyOf(k, mode) {
  const V = WEEK_VARS[k];
  if (mode !== 'lean') return { from: V.key[0][0], to: V.key[V.key.length - 1][0], labels: V.key, title: V.keyTitle, colour: colourOf(k) };
  const S = VARS[k];
  return { from: -LEAN, to: LEAN, labels: [[-LEAN, `${S.lo} more likely`], [0, 'no lean'], [LEAN, `${S.hi} more likely`]], title: `Which way ${S.name.toLowerCase()} leans`, colour: (v) => PAL[k](v / LEAN) };
}

const SUB = {
  t: 'How much warmer or colder than normal each of the next five weeks looks, and how sure that is.',
  p: 'How much wetter or drier than normal each of the next five weeks looks, and how sure that is.',
  m: 'Where pressure looks higher or lower than normal in each of the next five weeks, and how sure that is.',
  z: 'The shape of the jet stream in each of the next five weeks, against normal, and how sure that is.',
};
const WHAT = {
  t: 'How much warmer or colder than normal each of the next five weeks looks, from the Atlantic to eastern Europe, and how likely that is.',
  p: 'How much wetter or drier than normal each of the next five weeks looks, from the Atlantic to eastern Europe, and how likely that is.',
  m: 'Where pressure looks higher or lower than normal. Higher (orange) means more settled weather and, in winter, frost and fog; lower (blue) means more wind and rain. The lines are the week\'s average isobars: the wind blows along them, with low pressure on its left.',
  z: 'The shape of the jet stream about 5.5 km up. Ridges (orange) bring settled, often warm weather beneath; troughs (blue) bring cooler, showery or stormy weather. A ridge near Greenland or Scandinavia is the classic sign of a cold, blocked spell for the UK.',
};
const FIFTHS = {
  t: 'Cold is the coldest fifth of these weeks in 1991–2020 and mild the warmest fifth, so the normal chance of each is 20%.',
  p: 'Dry is the driest fifth of these weeks in 1991–2020 and wet the wettest fifth, so the normal chance of each is 20%. A normal week is a typical one: half were wetter, half drier.',
};

function infoFor(k, data) {
  const T = data.record?.tested?.[k], n = Object.values(T?.starts || {});
  return [
    ['What it is', [WHAT[k]]],
    ['How to read it', ['Each tile is a week, with what it looks like at your place. Pick one, and choose a region or tap the map.',
      'The words say how sure it is: "almost certainly" is a chance of 95% or more, "very likely" 85%, "likely" 70%, "leaning" 58%.',
      FIFTHS[k],
      'Grey on the map means that past forecasts for that week ahead were not clearly better there than expecting an average week, so nothing is drawn.']],
    data.record && ['How good it has been', [
      n.length > 0 && `Tested on ${Math.max(...n)} past forecasts since ${T.from.slice(0, 4)}, ${Math.min(...n)} of them for weeks 1 and 2: each year was forecast by a version that had never seen it.`,
      T?.honest && `The chances are tested too: when the forecast said ${T.honest[0]}%, it was right in ${T.honest[1]} of 100 weeks.`,
      'The bars show how often the forecast was on the right side of normal at your place. The tick is what a guess would get: always picking the side that was the more common in recent years.',
      'The nearer the bar ends to the tick, the less the forecast adds to that guess. Where it has added nothing clear, the week is grey.'].filter(Boolean)],
    ['How it is made', ['NOAA\'s GEFS makes 31 forecasts from slightly different starts, to 35 days. For weeks 1 and 2 ECMWF\'s 50 are added, because that has clearly beaten GEFS alone.',
      'They are not shown as they come. Each model drifts away from the real weather in its own way, by week and season: that is measured on its past forecasts and taken out. What is left is believed only as far as it has come true before: nearly all of it in week 1, less than half of it by week 5.',
      k === 't' && 'The climate has warmed since 1991–2020, so an ordinary week of recent years is already a little warmer than normal.'].filter(Boolean)],
    ['Why it matters for the UK', ['It bridges the gap between the 2-week forecast and the monthly outlook: if several weeks in a row lean the same way, that tilt is worth taking seriously.']],
  ].filter(Boolean);
}

/* the five weeks as tiles: the place's own number on the map's colour; the one picked is outlined */
function WeekTiles({ t, phone, k, weeks, at, value, onChange }) {
  const V = WEEK_VARS[k], col = colourOf(k), grey = greyOf(t.light);
  return (
    <div role="group" aria-label="Which week" style={{ display: 'grid', gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))`, gap: phone ? 5 : 8, margin: '4px 0 12px' }}>
      {weeks.map((w, i) => {
        const c = at[i], off = !c || c.nothing, bg = off ? grey : col(c.d), on = i === value;
        return (
          <button key={w.week} type="button" aria-pressed={on} onClick={() => onChange(i)} style={{
            border: 'none', cursor: 'pointer', padding: 0, textAlign: 'center', overflow: 'hidden', borderRadius: t.flat ? 8 : 14, background: t.track, color: t.ink,
            display: 'grid', gridTemplateRows: '1fr auto', boxShadow: on ? `0 0 0 2.5px ${t.accent}` : 'none',
          }}>
            <span style={{ padding: phone ? '7px 2px 5px' : '8px 6px 7px', minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: phone ? 11.5 : 13, fontWeight: 800 }}>{`Week ${w.week}`}</span>
              <span style={{ display: 'block', fontSize: phone ? 10.5 : 12, fontWeight: 600, color: t.ink2, lineHeight: 1.25, marginTop: 1 }}>{weekDates(w).map((d) => <span key={d} style={{ display: 'inline-block', whiteSpace: 'nowrap' }}>{d}</span>)}</span>
            </span>
            <span style={{ display: 'grid', placeItems: 'center', minHeight: phone ? 30 : 36, fontSize: phone ? 12.5 : 16, fontWeight: 850, background: rgb(bg), color: inkOn(bg), whiteSpace: 'nowrap' }}
              title={off ? GREY_TEXT : undefined}>{off ? '–' : V.fmt(c.d)}</span>
          </button>
        );
      })}
    </div>
  );
}

/* how often past forecasts for each week ahead were on the right side of normal at this place; the tick is a guess */
function TrackRecord({ t, weeks, at }) {
  if (!at.some((c) => c?.hit != null)) return null;
  const tick = { position: 'absolute', top: -2, bottom: -2, width: 2, marginLeft: -1, background: t.ink };
  return (
    <div style={{ marginTop: 16 }}>
      <div style={{ fontSize: 12.5, fontWeight: 800, color: t.ink, marginBottom: 7 }}>How often past forecasts were right here</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr) auto', gap: '7px 10px', alignItems: 'center', fontSize: 12, fontWeight: 650, color: t.ink3 }}>
        {weeks.map((w, i) => at[i]?.hit != null && (
          <React.Fragment key={w.week}>
            <span style={{ whiteSpace: 'nowrap' }}>{`Week ${w.week}`}</span>
            <span aria-hidden="true" style={{ position: 'relative', height: 9, borderRadius: 3, background: t.track }}>
              <span style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${at[i].hit}%`, borderRadius: 3, background: at[i].nothing ? rgb(greyOf(t.light)) : t.accent }} />
              {at[i].base != null && <span style={{ ...tick, left: `${at[i].base}%` }} />}
            </span>
            <span style={{ whiteSpace: 'nowrap' }}>{`${Math.round(at[i].hit / 10)} of 10`}</span>
          </React.Fragment>
        ))}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginTop: 8, fontSize: 11.5, fontWeight: 600, color: t.ink2 }}>
        <span aria-hidden="true" style={{ position: 'relative', width: 2, height: 13, flexShrink: 0, background: t.ink }} />
        <span>What a guess from recent years would get</span>
      </div>
    </div>
  );
}

function GreyKey({ t }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 7, margin: '6px auto 0', maxWidth: 560, fontSize: 11.5, fontWeight: 650, color: t.ink3 }}>
      <span aria-hidden="true" style={{ width: 20, height: 10, borderRadius: 3, flexShrink: 0, background: rgb(greyOf(t.light)) }} />
      <span>{GREY_TEXT}</span>
    </div>
  );
}

export function WeeklyMaps({ t, phone, data, varKey: k, place: placeIn, setPlace, places }) {
  const V = WEEK_VARS[k];
  const [w, setW] = useState(0);
  const [info, setInfo] = useState(false);
  const [mode, setMode] = useState('anom');
  const [view, setView] = useState(V.view);
  const place = placeIn || REGIONS[0];
  const weeks = data?.weeks || [];
  const i = Math.min(w, Math.max(0, weeks.length - 1));
  const R = useMemo(() => readers(data, k), [data, k]);
  const at = useMemo(() => R.map((r) => weekAt(r, place)), [R, place]);
  const chances = hasChances(k) && !!R[i]?.lo;
  const show = chances ? mode : 'anom';
  const layer = useMemo(() => layerOf(R[i], k, show, t.light), [R, i, k, show, t.light]);
  const lines = useMemo(() => linesOf(data, weeks[i], k, t.light, R[i]), [data, weeks, i, k, t.light, R]);
  if (!weeks.length) return <p style={{ fontSize: 13, color: t.ink2 }}>The weekly maps are being made from the newest GEFS run: back soon.</p>;
  const c = at[i], say = weekWords(k, c), K = keyOf(k, show), wk = weeks[i];
  const where = place.name === 'the UK' ? 'The whole UK' : place.name;
  const runMs = dayMs(data.run.slice(0, 10));
  const both = (data.used?.[0]?.[k] || []).includes('ecmwf'), late = data.run_late && data.run_late !== data.run ? dayMs(data.run_late.slice(0, 10)) : null;
  const source = `NOAA GEFS ${fmtDay(runMs)} 00Z run (31 members, via AWS${late ? `; weeks 3 to 5 from the ${fmtDay(late)} run` : ''})${both ? ', with ECMWF\'s ensemble (50 members) for weeks 1 and 2' : ''}${data.record ? ', corrected on their past forecasts. Normal: ERA5, 1991–2020.' : '. Normal: 1991–2020.'}`;
  const masked = (n) => anyNothing(data, k, n, VIEWS[view].box);
  const getSpec = () => ({
    name: `${V.name.replace(/[^A-Za-z0-9]+/g, '')}_weeks_${data.run.slice(0, 10)}`, W: 1080, H: 1350, light: t.light, count: weeks.length, current: i, delay: () => 2200,
    title: V.title, label: (n) => `${weekLabel(weeks[n])} · ${where}: ${weekWords(k, at[n]).title}`, source, issued: issuedText(data.run.replace('Z', ':00Z')),
    body: async (ctx, n, b) => {
      await loadOutlines();
      const L = layerOf(R[n], k, show, t.light);
      const mapH = b.h - 122, mw = Math.min(b.w, mapH / 0.82), x = b.x + b.w * 0.06, y = b.y + mapH + 38;
      drawMap(ctx, b.x + (b.w - mw) / 2, b.y, mw, mapH, { view, light: t.light, layer: L, lines: linesOf(data, weeks[n], k, t.light, R[n]), step: 2, place: place.id === 'pt' ? place : null });
      drawKey(ctx, x, y, b.w * 0.88, { ...K, light: t.light, h: 18 });
      if (masked(n)) {
        const fs = Math.round(b.w * 0.88 / 48);
        ctx.fillStyle = rgb(greyOf(t.light)); ctx.fillRect(x, y + 50, 34, 16);
        ctx.fillStyle = t.light ? '#24324A' : '#E3EAF4'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
        ctx.font = `650 ${fs}px system-ui, -apple-system, Segoe UI, sans-serif`; ctx.fillText(GREY_TEXT, x + 44, y + 58);
      }
    },
  });
  const p = { margin: '4px 0 0', fontSize: 13, lineHeight: 1.45, fontWeight: 600, color: t.ink3 };
  const answer = (
    <div aria-live="polite">
      <div style={{ fontSize: 12, fontWeight: 750, color: t.ink2 }}><span>{where}</span>{' · '}<span>{weekLabel(wk)}</span></div>
      <div style={{ fontSize: phone ? 18 : 21, fontWeight: 850, lineHeight: 1.2, letterSpacing: '-0.01em', color: t.ink, margin: '3px 0 0' }}>{say.title}</div>
      {say.chance && <p style={p}>{say.chance}</p>}
      {say.record && <p style={p}>{say.record}</p>}
    </div>
  );
  const boxes = chances && c?.boxes && !c.nothing ? (
    <div style={{ marginTop: 12 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 4 }}>
        {boxesOf(k, c.boxes).map((b) => (
          <div key={b.key} style={{ background: b.col[0], borderRadius: 8, textAlign: 'center', padding: '8px 4px', outline: b.most ? `2px solid ${b.col[1]}` : 'none', outlineOffset: -2 }}>
            <div style={{ fontSize: 20, fontWeight: 850, color: b.col[1] }}>{`${b.p}%`}</div>
            <div style={{ fontSize: 11, fontWeight: 800, color: b.col[1], textTransform: 'uppercase' }}>{b.word}</div>
            <div style={{ fontSize: 11, fontWeight: 650, color: '#333' }}>{`${b.r.toFixed(1)}× normal`}</div>
          </div>
        ))}
      </div>
    </div>
  ) : null;
  return (
    <div>
      <ChartHead t={t} phone={phone} title={V.title} info infoOpen={info} onInfo={() => setInfo((x) => !x)} sub={SUB[k]} right={<LrDownload t={t} getSpec={getSpec} />} />
      {info && <Explainer t={t} onClose={() => setInfo(false)} sections={infoFor(k, data)} />}
      <PlacePicker t={t} place={place} setPlace={setPlace} places={places} hint="or tap any place on the map" />
      <WeekTiles t={t} phone={phone} k={k} weeks={weeks} at={at} value={i} onChange={setW} />
      <div style={{ display: 'grid', gap: phone ? 10 : 16, gridTemplateColumns: phone ? '1fr' : 'minmax(0, 1.35fr) minmax(250px, 1fr)', alignItems: 'start' }}>
        {phone && answer}
        <div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
            {chances && <Choice t={t} small label="Show" value={show} onChange={setMode} items={[['anom', 'Difference from normal'], ['lean', 'Which way it leans']]} />}
            <Choice t={t} small label="Area" value={view} onChange={setView} items={[['uk', 'UK'], ['weu', 'Europe'], ['watl', 'Atlantic and Europe']]} />
          </div>
          {layer ? <MapCanvas view={view} light={t.light} layer={layer} lines={lines} place={place.id === 'pt' ? place : null} label={`${V.title}: ${weekLabel(wk)}`}
            onPick={(q) => setPlace?.({ id: 'pt', lat: q.lat, lon: q.lon, name: `${q.lat.toFixed(1)}°N ${Math.abs(q.lon).toFixed(1)}°${q.lon < 0 ? 'W' : 'E'}` })} />
            : <p style={{ fontSize: 13, color: t.ink2 }}>This week is not in the newest run yet.</p>}
          <HtmlKey t={t} {...K} />
          {masked(i) && <GreyKey t={t} />}
        </div>
        <div>
          {!phone && answer}
          {boxes}
          <TrackRecord t={t} weeks={weeks} at={at} />
        </div>
      </div>
      <p style={{ margin: '10px 0 0', fontSize: 11.5, lineHeight: 1.45, color: t.ink2 }}>{source}</p>
    </div>
  );
}
