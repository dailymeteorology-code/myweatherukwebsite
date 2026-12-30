/* Snow Watch: the likely scenarios (29 Dec 2026, the user: "have a scenario graphic … in that style. It shows the 3 or more likely scenarios from all the
   main models"). A dark board with a map for each path the low could take, the most likely first; under it its support and whether that is growing, what it
   would bring, and how much of each model's forecasts takes it. Side by side on a computer, one under the other on a phone. The server sorts the forecasts and
   words them at each update (server/snowwatch/scenarios.js); the maps and the two pictures to download are in lib/snowScenes.js. */
import React, { useCallback } from 'react';
import { ArrowDown, ArrowUp, Minus } from 'lucide-react';
import { loadLogo } from './ensemble/save';
import { Canvas, Head, Save, fileStamp, pictureFile, useWidth } from './snowParts';
import { BOARDS, TREND, backers, crossDay, drawBoard, drawScene, groundOf, howMany, loadFont, rankText, wasText } from '@/lib/snowScenes';

const INK = '#FFFFFF', SOFT = 'rgba(222,232,250,0.86)', MARK = { gaining: ArrowUp, steady: Minus, losing: ArrowDown };

function Trend({ s, data }) {
  if (!s.trend) return null;
  const Icon = MARK[s.trend], q = TREND[s.trend];
  return (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', color: q.colour, fontWeight: 800, fontSize: 13, whiteSpace: 'nowrap' }}>
      <i aria-hidden="true" style={{ width: 18, height: 18, borderRadius: 9, background: q.colour, color: '#0A1426', display: 'grid', placeItems: 'center', flexShrink: 0 }}><Icon size={13} strokeWidth={3.4} /></i>{q.name}
    </span>
  );
}

/* how much of each model's own forecasts takes this path */
function Backers({ s, first, small }) {
  const of = backers(s);
  return (
    <div>
      <p style={{ margin: '0 0 6px', fontSize: 12, fontWeight: 700, color: SOFT }}>Share of each model’s forecasts</p>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${of.length}, minmax(0, 1fr))`, gap: 5 }}>
        {of.map((q) => (
          <div key={q.id} translate="no" aria-label={`${q.name.join(' ')} ${q.pct}%`} role="img" style={{ textAlign: 'center', minWidth: 0 }}>
            <b style={{ display: 'block', fontSize: 11.5, fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.02em' }}>{`${q.pct}%`}</b>
            <div style={{ height: 30, borderRadius: 4, background: 'rgba(255,255,255,0.13)', display: 'flex', alignItems: 'flex-end', overflow: 'hidden', margin: '2px 0 3px' }}><i style={{ width: '100%', height: `${Math.max(4, q.pct)}%`, background: first ? '#D6E6FF' : '#8FB4F2' }} /></div>
            {q.name.map((w) => <span key={w} style={{ display: 'block', fontSize: small ? 8.5 : 10, lineHeight: 1.15, fontWeight: 650, color: SOFT, letterSpacing: '-0.02em' }}>{w}</span>)}
          </div>
        ))}
      </div>
    </div>
  );
}

function Scene({ s, i, n, name, w, h, watch, data, simple }) {
  const draw = useCallback(async () => {
    const [ground] = await Promise.all([groundOf(w, h), loadFont()]);
    return (ctx) => drawScene(ctx, { W: w, H: h, scene: s, data, watch, ground, k: Math.max(0.86, Math.min(1.15, w / 400)), keep: [118, 104], simple });
  }, [w, h, s, data, watch, simple]);
  const { day, hour } = crossDay(s), was = wasText(s, data), first = i === 0, rank = rankText(i, n);
  return (
    <article style={{ borderRadius: 12, overflow: 'hidden', background: first ? 'linear-gradient(160deg, #1159C4, #0B3F92)' : '#1A2540', color: INK, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
      <div style={{ position: 'relative', height: h }}>
        <Canvas W={w} H={h} prepare={draw} label={`Map of scenario ${i + 1}`} />
        <p style={{ position: 'absolute', left: 13, top: 9, margin: 0, lineHeight: 1, textShadow: '0 1px 8px rgba(5,11,24,0.9)' }}>
          <b style={{ display: 'block', fontSize: 38, fontWeight: 850, letterSpacing: '-0.03em', fontVariantNumeric: 'tabular-nums' }}>{`${s.pct}%`}</b>
          <span style={{ display: 'block', fontSize: 12.5, fontWeight: 700, marginTop: 3 }}>of forecasts</span>
          {rank && <span style={{ display: 'inline-block', marginTop: 7, padding: '4px 9px', borderRadius: 99, fontSize: 12, fontWeight: 800, textShadow: 'none', background: first ? '#FFFFFF' : 'rgba(195,208,228,0.24)', color: first ? '#0B3F92' : INK }}>{rank}</span>}
        </p>
      </div>
      <div style={{ padding: '13px 14px 14px', display: 'flex', flexDirection: 'column', gap: 8, flex: 1 }}>
        <div style={{ display: 'flex', gap: '4px 10px', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
          <b style={{ fontSize: 14, fontWeight: 850, letterSpacing: '0.03em', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>{`Scenario ${i + 1}`}</b><Trend s={s} data={data} />
        </div>
        <div>
          <h4 style={{ margin: 0, fontSize: 16, fontWeight: 800, lineHeight: 1.25, letterSpacing: '-0.01em' }}>{name}</h4>
          <p style={{ margin: '3px 0 0', fontSize: 12.5, fontWeight: 600, color: SOFT, display: 'flex', gap: '0 10px', justifyContent: 'space-between', flexWrap: 'wrap' }}><span><span>{day}</span>, <span>{hour}</span></span>{was && <span>{was}</span>}</p>
        </div>
        <p style={{ margin: 0, fontSize: 13.5, fontWeight: 600, lineHeight: 1.45, flex: 1 }}>{(simple ? [s.words.snow] : [s.words.snow, s.words.depth, s.words.wind]).filter(Boolean).map((x) => <span key={x}>{x} </span>)}</p>
        {!simple && <Backers s={s} first={first} small={w < 300} />}
      </div>
    </article>
  );
}

export default function SnowScenes({ t, phone, watch, data, simple }) {
  const [ref, room] = useWidth(), n = data.list.length, pad = phone ? 10 : 14, gap = 12, cols = room >= n * 232 ? n : room >= 520 ? 2 : 1, w = Math.ceil((room - gap * (cols - 1)) / cols), h = Math.round(cols === 1 ? Math.min(330, w * 0.86) : Math.min(420, w * 1.2));
  const make = (shape) => async () => {
    const { W, H } = BOARDS[shape];
    return [await pictureFile(W * 2, H * 2, async (ctx) => { ctx.scale(2, 2); await drawBoard(ctx, { shape, data, watch, logo: await loadLogo(), simple }); }), `MyWeatherUK_Snow_Watch_Scenarios_${BOARDS[shape].name}_${simple ? 'Simple_' : ''}${fileStamp(data.updated)}.png`];
  };
  const names = Object.fromEntries(watch.paths.map((p) => [p.id, p.name]));
  return (
    <div>
      <Head t={t} phone={phone} title={`${howMany(n)} likely scenarios`} sub={`Where ${watch.event.name} goes in ${data.forecasts} forecasts from ${data.models} models, and the snow it would bring there`} />
      <div style={{ background: 'linear-gradient(170deg, #0A1430, #050A17)', borderRadius: t.flat ? 14 : 20, padding: pad, color: INK }}>
        <div ref={ref} style={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap }}>
          {room > 0 && data.list.map((s, i) => <Scene key={s.id} s={s} i={i} n={n} name={names[s.id]} w={w} h={h} watch={watch} data={data} simple={simple} />)}
        </div>
        <div style={{ display: 'flex', gap: '10px 18px', alignItems: 'center', flexWrap: 'wrap', margin: '12px 2px 0' }}>
          {[['Possible snow', 'rgba(214,228,255,0.62)'], ['Likely snow', '#FFFFFF']].map(([k, colour]) => <span key={k} style={{ display: 'inline-flex', gap: 7, alignItems: 'center', fontSize: 13, fontWeight: 800, whiteSpace: 'nowrap' }}><i aria-hidden="true" style={{ width: 16, height: 16, borderRadius: 4, background: colour, border: '1px solid rgba(255,255,255,0.9)', boxSizing: 'border-box' }} />{k}</span>)}
          <span style={{ flex: '1 1 260px', fontSize: 12.5, lineHeight: 1.45, color: SOFT }}>1 cm or more of new snow on the ground in at least 3 (possible) or 5 (likely) out of 10 of that scenario’s forecasts. UK and Ireland only.</span>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}><Save t={t} quiet name="Download wide" make={make('wide')} /><Save t={t} quiet name="Download tall" make={make('tall')} /></div>
    </div>
  );
}
