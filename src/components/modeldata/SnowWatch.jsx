/* Snow Watch (29 Dec 2026, at the user's request: "all the needed ensemble data ... auto updating each time there is a new run available ...
   on the model data page under Snow Watch section", and the same evening: "try new formats and other ways of showing data ... think outside
   the box", "so I can select if I want to add rain and/or ice to the list on the graphic", "a button to simplify everything").

   One low, followed in every forecast of every open ensemble, in four pictures of our own: a vote, a swarm, a low to move, and a strip for
   every town. They hang together: the forecast under the pointer is brought forward in all of them, and the low that is moved marks its
   forecasts in the strips. "Simple" turns each of them into its plain version: three bands, one arrow, a map of the chance and a bar for
   every town. Between them, since the same evening, the likely scenarios (SnowScenes.jsx), the outlook of each day (SnowOutlooks.jsx) and any
   place somebody looks for (SnowPlace.jsx), which is then a town of the list and a pin on the maps too. The server makes the numbers again whenever an ensemble has a
   new run (server/snowwatch) and this page asks for the newest every two minutes. All the drawing is in lib/snowWatch.js and lib/snowPlace.js,
   the pictures to download included (snowPoster.js). Every amount of snow is the snow that lies. */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, Loader2, MapPin, Pause, Play, Plus } from 'lucide-react';
import { ChartHead, Choice, Explainer } from './longrange/LrInfo';
import { loadLogo } from './ensemble/save';
import { Canvas, Head, Save, Steps, Strip, fileStamp, pictureFile, sharp, useWidth } from './snowParts';
import { followed } from '@/components/StormTrackerLink';
import { emptyCanvases } from '@/lib/fewPictures';
import { lazyPage } from '@/lib/lazyPage';
import SnowDays from './SnowDays';
import SnowDetail from './SnowDetail';
import SnowOutlooks from './SnowOutlooks';
import SnowPlace, { usePlace } from './SnowPlace';
import SnowScenes from './SnowScenes';
import { useLanguage } from '@/lib/i18n';
import {
  KINDS, KIND_IDS, SURE, TALL, VOTES, chanceAt, chanceField, clock, dayMonth, dotAt, drawGround, drawHill, drawIsles, drawLows, drawVote, drawWay, fieldAt, glowOf, hillOf, hourText, inOrder, islesLand,
  islesProjection, look, nearPlace, passing, piecesOf, reach, runText, seatAt, snowShare, stripOf, sureScale, townOrder, updatedText, valueAt, voteColour, voteLayout, wayOf, wideLand, wideProjection, withPlace,
} from '@/lib/snowWatch';

const StormTracker = lazyPage(() => import('./StormTracker'), { fallback: <div style={{ height: 560 }} /> });   // (with its map library: only for those who open Snow Watch)
const EVERY = 120e3;
const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function useWatch() {
  const [data, setData] = useState(null), [fine, setFine] = useState(null), [err, setErr] = useState(null), now = useRef(() => {});
  useEffect(() => {
    let on = true, timer = null;
    const load = async () => {
      clearTimeout(timer);
      try {
        const r = await fetch('/api/snow-watch', { cache: 'no-store' });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = await r.json();
        if (on) { setData((was) => (was?.watch && j.watch && was.watch.updated === j.watch.updated ? { ...j, watch: was.watch, ...Object.fromEntries(['outlook', 'scenarios'].map((k) => [k, was[k]?.updated === j[k]?.updated ? was[k] : j[k]])) } : j)); setFine((f) => (f?.stamp === j.fine?.stamp ? f : j.fine || null)); setErr(null); }
      } catch (e) { if (on) setErr(`Snow Watch could not be loaded (${e.message}).`); }
      if (on) timer = setTimeout(() => (document.hidden ? null : load()), EVERY);
    };
    const back = () => { if (!document.hidden) load(); };
    now.current = load;
    load();
    document.addEventListener('visibilitychange', back);
    return () => { on = false; clearTimeout(timer); document.removeEventListener('visibilitychange', back); };
  }, []);
  const again = useCallback(() => now.current(), []);
  return [data, err, again, fine];
}

/* one forecast in words, by the pointer */
function Tip({ t, watch, line, x, y, W, H, extra }) {
  const s = watch.sources[line.s], w = 216;
  return (
    <div style={{ ...t.glass, position: 'absolute', zIndex: 3, pointerEvents: 'none', left: Math.max(4, Math.min(W - w - 4, x + 14)), top: Math.max(4, Math.min(H - 88, y + 14)), width: w, boxSizing: 'border-box', borderRadius: 9, padding: '8px 10px', fontSize: 12, lineHeight: 1.45, color: t.ink }}>
      <div style={{ fontWeight: 800, display: 'flex', gap: 6, alignItems: 'center' }}><i style={{ width: 10, height: 10, borderRadius: 5, background: voteColour(line.v, t.light), flexShrink: 0 }} />{`${s.name} ${runText(s.run)}`}</div>
      <div style={{ color: t.ink3 }}>{`Forecast ${line.m + 1} of ${s.members}`}</div>
      {extra ? <div style={{ color: t.ink3, fontWeight: 700 }}>{extra}</div> : line.v >= 0 && <div style={{ color: t.ink3 }}>{`Snow over ${line.w}% of the south`}</div>}
      <div style={{ color: t.ink3 }}>{line.lat == null ? 'Its low never crosses England' : `Its low passes near ${nearPlace(watch, line.lat)}`}</div>
    </div>
  );
}

/* 1. every forecast has a seat, coloured by how much of the south it turns white */
function Vote({ t, phone, watch, hot, setHot, simple }) {
  const [ref, width] = useWidth(), [at, setAt] = useState(null);
  const W = Math.min(width, 620), H = Math.round(W * 0.535);
  const draw = useMemo(() => () => (ctx) => drawVote(ctx, { W, H, watch, light: t.light, hot, simple, words: false }), [W, H, watch, t.light, hot, simple]), lay = useMemo(() => (W ? voteLayout(watch, W, H) : null), [watch, W, H]);
  const find = (e) => { if (simple) return; const r = e.currentTarget.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, s = seatAt(watch, W, H, x, y); setHot(s?.l || null); setAt(s ? { x, y } : null); };
  const off = () => { setHot(null); setAt(null); };
  return (
    <div ref={ref} style={{ minWidth: 0 }}>
      <Head t={t} phone={phone} title={simple ? 'Will it snow in the south?' : 'The vote'} sub={simple ? `${watch.votes.n} forecasts, ${watch.event.days}` : 'Every forecast has one seat'} />
      <div style={{ position: 'relative', width: W, margin: '0 auto' }}>
        {W > 0 && <Canvas W={W} H={H} prepare={draw} label={`${snowShare(watch.votes)}% of ${watch.votes.n} forecasts bring snow to the south`} style={{ touchAction: 'pan-y' }}
          onPointerMove={(e) => { if (e.pointerType === 'mouse') find(e); }} onPointerLeave={(e) => { if (e.pointerType === 'mouse') off(); }} onPointerUp={(e) => { if (e.pointerType !== 'mouse') find(e); }} />}
        {/* what it comes to, as words of the page: in the visitor's language, and large enough on a phone */}
        {lay && (
          <div aria-hidden="true" style={{ position: 'absolute', pointerEvents: 'none', left: lay.cx, bottom: H - lay.cy - lay.R * 0.05, transform: 'translateX(-50%)', width: lay.R * (simple ? 1.06 : 0.7), textAlign: 'center' }}>
            <div style={{ fontSize: lay.R * (simple ? 0.3 : 0.22), fontWeight: 850, letterSpacing: '-0.02em', lineHeight: 1, color: t.ink }}>{snowShare(watch.votes)}%</div>
            <div style={{ fontSize: Math.max(simple ? 12 : 10.5, lay.R * (simple ? 0.07 : 0.056)), fontWeight: 700, lineHeight: 1.2, marginTop: 2, textWrap: 'balance', color: t.ink2 }}>of forecasts bring snow to the south</div>
          </div>
        )}
        {at && hot && <Tip t={t} watch={watch} line={hot} x={at.x} y={at.y} W={W} H={H} />}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: phone ? 8 : 12, marginTop: 12 }}>
        {VOTES.map((q, i) => (
          <div key={q.v} style={{ borderTop: `5px solid ${voteColour(q.v, t.light)}`, paddingTop: 7, minWidth: 0 }}>
            <div style={{ fontSize: phone ? 21 : 25, fontWeight: 850, letterSpacing: '-0.02em', lineHeight: 1.05, color: t.ink }}>{watch.votes.pct[i]}%</div>
            <div style={{ fontSize: phone ? 12.5 : 13.5, fontWeight: 750, lineHeight: 1.25, marginTop: 3, color: t.ink }}>{q.name}</div>
            {!simple && <div style={{ fontSize: 12, color: t.ink2, marginTop: 1 }}>{`${watch.votes.seats[i]} seats`}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}

/* 2. all the lows, hour by hour */
function Swarm({ t, phone, watch, hot, setHot }) {
  const [ref, width] = useWidth();
  const H = Math.round(width * (phone ? 0.86 : 0.655)), span = (Date.parse(watch.event.track[1]) - Date.parse(watch.event.track[0])) / 3600e3;
  const mid = watch.crosses ? Math.round((Date.parse(watch.crosses.median) - Date.parse(watch.event.track[0])) / 3600e3) : span / 2;
  const view = useMemo(() => wideProjection(width || 1, H || 1, phone ? { w: -26, e: 7, s: 45.6, n: 61.4 } : undefined), [width, H, phone]);
  const canvas = useRef(null), ground = useRef(null), now = useRef(mid), slider = useRef(null), words = useRef(null), seen = useRef(true), hotRef = useRef(hot);
  const [play, setPlay] = useState(() => !still()), [at, setAt] = useState(null);
  const dot = phone ? 3.6 : 4.8;
  const paint = useCallback(() => {
    const cv = canvas.current;
    if (!cv || !ground.current) return;
    const r = sharp(), ctx = cv.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(ground.current, 0, 0); ctx.scale(r, r);
    drawLows(ctx, { W: width, H, watch, view, h: now.current, light: t.light, hot: hotRef.current, dot });
    if (slider.current) slider.current.value = String(now.current);
    if (words.current) words.current.textContent = hourText(watch, Math.round(now.current));
  }, [width, H, watch, view, t.light, dot]);
  useEffect(() => { hotRef.current = hot; paint(); }, [hot, paint]);
  /* the map that stands still, once for each size, theme and update */
  useEffect(() => {
    let on = true;
    if (!width) return undefined;
    ground.current = null;
    wideLand(width, H, view).then((land) => {
      if (!on || !canvas.current) return;
      const r = sharp(), cv = document.createElement('canvas');
      cv.width = Math.round(width * r); cv.height = Math.round(H * r);
      const ctx = cv.getContext('2d');
      ctx.scale(r, r);
      drawGround(ctx, { W: width, H, land, glow: glowOf(watch, width, H, view, t.light), light: t.light, dot });
      canvas.current.width = cv.width; canvas.current.height = cv.height;
      ground.current = cv;
      paint();
    }).catch(() => { /* drawn with the next update */ });
    return () => { on = false; if (ground.current) { ground.current.width = 0; ground.current = null; } };
  }, [width, H, view, watch, t.light, dot, paint]);
  /* it moves only while it can be seen */
  useEffect(() => {
    if (!canvas.current) return undefined;
    const o = new IntersectionObserver(([e]) => { seen.current = e.isIntersecting; }, { threshold: 0.2 });
    o.observe(canvas.current);
    return () => o.disconnect();
  }, []);
  useEffect(() => {
    if (!play) return undefined;
    let id = 0, last = 0;
    const step = (ms) => {
      id = requestAnimationFrame(step);
      if (!last || ms - last > 200) last = ms;
      if (ms - last < 30) return;
      if (seen.current) { now.current += ((ms - last) / 1000) * 5; if (now.current > span) now.current = 0; paint(); }
      last = ms;
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [play, paint, span]);
  const find = (e) => { const r = e.currentTarget.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, l = dotAt(watch, view, now.current, x, y, e.pointerType === 'mouse' ? 9 : 18); setHot(l); setAt(l ? { x, y } : null); };
  return (
    <div ref={ref} style={{ minWidth: 0 }}>
      <Head t={t} phone={phone} title="All the lows at once" sub="Each dot is the low in one forecast, in the colour of its vote" />
      <div style={{ position: 'relative', height: H, borderRadius: t.flat ? 10 : 16, overflow: 'hidden' }}>
        <canvas ref={canvas} role="img" aria-label="The low in every forecast, hour by hour" style={{ width, height: H, display: 'block', touchAction: 'pan-y' }}
          onPointerMove={(e) => { if (e.pointerType === 'mouse') find(e); }} onPointerLeave={(e) => { if (e.pointerType === 'mouse') { setHot(null); setAt(null); } }} onPointerUp={(e) => { if (e.pointerType !== 'mouse') find(e); }} />
        <div ref={words} style={{ position: 'absolute', left: 10, top: 10, padding: '5px 10px', borderRadius: 8, background: look(t.light).halo, color: look(t.light).ink, fontSize: phone ? 14 : 16, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{hourText(watch, mid)}</div>
        {at && hot && <Tip t={t} watch={watch} line={hot} x={at.x} y={at.y} W={width} H={H} />}
      </div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 8 }}>
        <button type="button" onClick={() => setPlay((v) => !v)} aria-label={play ? 'Pause' : 'Play'} title={play ? 'Pause' : 'Play'} style={{ border: 'none', cursor: 'pointer', width: 38, height: 38, borderRadius: t.flat ? 9 : 999, background: t.on, color: t.onInk, display: 'grid', placeItems: 'center', flexShrink: 0 }}>{play ? <Pause size={17} /> : <Play size={17} />}</button>
        <input ref={slider} type="range" min="0" max={span} step="0.25" defaultValue={mid} aria-label="The hour" onInput={(e) => { setPlay(false); now.current = Number(e.currentTarget.value); paint(); }} style={{ flex: 1, minWidth: 0, accentColor: t.accent }} />
      </div>
    </div>
  );
}

/* the same, plain: the band that holds 8 out of 10 lows, with the middle of it as an arrow */
function Way({ t, phone, watch }) {
  const [ref, W] = useWidth(), H = Math.round(W * (phone ? 0.86 : 0.655)), way = useMemo(() => wayOf(watch), [watch]), { lang } = useLanguage();
  const draw = useMemo(() => async () => {
    const view = wideProjection(W, H, phone ? { w: -26, e: 7, s: 45.6, n: 61.4 } : undefined), land = await wideLand(W, H, view);
    return (ctx) => drawWay(ctx, { W, H, watch, view, land, way, light: t.light, k: phone ? 0.92 : 1, lang: lang === 'en' ? 'en-GB' : lang });
  }, [W, H, watch, way, t.light, phone, lang]);
  return (
    <div ref={ref} style={{ minWidth: 0 }}>
      <Head t={t} phone={phone} title={`Where ${watch.event.name} goes`} sub="In 8 out of 10 forecasts it stays inside the pink band" />
      {W > 0 && <Canvas W={W} H={H} prepare={draw} label="The likeliest way of the low, with the hours along it" style={{ borderRadius: t.flat ? 10 : 16 }} />}
    </div>
  );
}

/* what is shown beside the snow */
function Kinds({ t, kinds, setKinds }) {
  return (
    <span role="group" aria-label="What to show" style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
      {KIND_IDS.map((k) => {
        const on = kinds.includes(k), fixed = k === 'snow', Mark = on ? Check : Plus;
        return (
          <button key={k} type="button" aria-pressed={on} disabled={fixed} onClick={() => setKinds((had) => KIND_IDS.filter((q) => (q === k ? !had.includes(q) : had.includes(q))))}
            style={{ border: `1.5px solid ${on ? KINDS[k].dot : t.line}`, cursor: fixed ? 'default' : 'pointer', display: 'inline-flex', gap: 5, alignItems: 'center', padding: '7px 12px 7px 9px', borderRadius: 999, background: on ? `${KINDS[k].dot}22` : 'transparent', color: t.ink, fontSize: 13, fontWeight: 750, opacity: 1 }}>
            <Mark size={15} color={KINDS[k].dot} strokeWidth={3} />{KINDS[k].name}
          </button>
        );
      })}
    </span>
  );
}

/* the British Isles with what one kind of weather brings where the low was put */
function Falls({ t, W, watch, kind, lat = null, mark = true, label }) {
  const H = Math.round(W * TALL);
  const field = useMemo(() => (lat == null ? chanceField(watch, kind) : fieldAt(watch, kind, lat)), [watch, kind, lat]), pin = useMemo(() => watch.places.find((p) => p.mine), [watch]);
  const prepare = useMemo(() => async () => {
    const view = islesProjection(W, H), land = await islesLand(W, H, view);
    return (ctx) => drawIsles(ctx, { W, H, watch, kind, a: field, land, light: t.light, view, lat, mark, pin, scale: lat == null ? sureScale(kind) : KINDS[kind] });
  }, [W, H, watch, kind, field, t.light, lat, mark, pin]);
  return (
    <div style={{ position: 'relative', width: W, height: H }}>
      <Canvas W={W} H={H} prepare={prepare} label={label} style={{ borderRadius: t.flat ? 10 : 14 }} />
      {!field && <div style={{ position: 'absolute', left: 8, right: 8, top: 10, textAlign: 'center', fontSize: 12.5, fontWeight: 700, color: t.ink }}>Too few forecasts take the low here</div>}
    </div>
  );
}

const MAP_TITLE = { snow: 'Snow lying, cm', rain: 'Rain, mm', ice: 'Chance of ice, %', gust: 'Highest gusts, mph' };
/* 3. the low can be put anywhere along its meridian, and the maps show what falls then */
function MoveLow({ t, phone, watch, kinds, lat, setLat }) {
  const [ref, width] = useWidth(), box = useRef(null);
  const side = Math.round(Math.min(phone ? 150 : 210, width * 0.4)), W = Math.max(0, Math.min(372, width - side)), H = Math.round(W * TALL), view = useMemo(() => islesProjection(W || 1, H || 1), [W, H]);
  const hill = useMemo(() => hillOf(watch), [watch]), [lo, hi] = reach(watch) || [48, 55];
  const slope = useMemo(() => () => (ctx) => drawHill(ctx, { W: side, H, watch, view, hill, light: t.light, lat, names: phone ? 78 : 96, k: 1 }), [side, H, watch, view, hill, t.light, lat, phone]);
  const put = (v) => setLat(Math.round(Math.max(lo, Math.min(hi, v)) * 20) / 20);
  const [mx, my] = view.project(watch.event.meridian, lat), others = kinds.filter((k) => k !== 'snow'), gap = 12, small = Math.floor((width - gap) / 2);
  const drag = (e) => { const r = box.current.getBoundingClientRect(); put(view.latOf(e.clientY - r.top)); };
  const key = (e) => { const d = { ArrowUp: 0.1, ArrowRight: 0.1, ArrowDown: -0.1, ArrowLeft: -0.1, PageUp: 0.5, PageDown: -0.5 }[e.key]; if (d) { e.preventDefault(); put(lat + d); } };
  const near = passing(watch, lat);
  return (
    <div ref={ref} style={{ minWidth: 0 }}>
      <Head t={t} phone={phone} title={`Move ${watch.event.name} yourself`} sub="Pull the L north or south and see what falls where" />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}><b style={{ fontSize: 12.5, color: t.ink }}>{MAP_TITLE.snow}</b><Steps t={t} kind="snow" /></div>
      {W > 0 && (
        <div ref={box} style={{ position: 'relative', display: 'flex', height: H, cursor: 'pointer' }} onClick={drag}>
          <Falls t={t} W={W} watch={watch} kind="snow" lat={lat} mark={false} label={`The snow with the low near ${nearPlace(watch, lat)}`} />
          <Canvas W={side} H={H} prepare={slope} label="How many forecasts take the low past each latitude" />
          <button type="button" role="slider" aria-label="The low" aria-orientation="vertical" aria-valuemin={lo} aria-valuemax={hi} aria-valuenow={lat} aria-valuetext={nearPlace(watch, lat)} title="Pull the low north or south"
            onKeyDown={key} onClick={(e) => e.stopPropagation()} onPointerDown={(e) => { e.preventDefault(); e.currentTarget.focus({ preventScroll: true }); e.currentTarget.setPointerCapture(e.pointerId); }}
            onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) drag(e); }}
            style={{ position: 'absolute', left: mx - 24, top: my - 30, width: 48, height: 60, border: 'none', background: 'none', padding: 0, cursor: 'grab', touchAction: 'none', display: 'grid', placeItems: 'center', color: look(t.light).low }}>
            <span aria-hidden="true" style={{ display: 'grid', justifyItems: 'center', lineHeight: 0, filter: `drop-shadow(0 0 2px ${look(t.light).lowInk})` }}>
              <svg width="16" height="9"><path d="M2 8 L8 2 L14 8" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
              <span style={{ width: 32, height: 32, margin: '3px 0', borderRadius: 999, background: look(t.light).low, color: look(t.light).lowInk, border: `2.5px solid ${look(t.light).lowInk}`, display: 'grid', placeItems: 'center', fontSize: 18, fontWeight: 850, lineHeight: 1 }}>L</span>
              <svg width="16" height="9"><path d="M2 1 L8 7 L14 1" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </span>
          </button>
        </div>
      )}
      <p style={{ margin: '9px 0 0', fontSize: 13.5, lineHeight: 1.45, color: t.ink3 }}><b style={{ color: t.ink }}>{`The low near ${nearPlace(watch, lat)}`}</b><br />{`${near} of ${watch.forecasts} forecasts pass within 30 miles of here`}</p>
      {others.length > 0 && small > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap, marginTop: 14 }}>
          {others.map((k) => (
            <div key={k} style={{ minWidth: 0 }}>
              <b style={{ display: 'block', fontSize: 12.5, color: t.ink, marginBottom: 5 }}>{MAP_TITLE[k]}</b>
              <Falls t={t} W={small} watch={watch} kind={k} lat={lat} label={`${MAP_TITLE[k]}, with the low near ${nearPlace(watch, lat)}`} />
              <div style={{ marginTop: 6 }}><Steps t={t} kind={k} /></div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* the same, plain: how likely each kind is, in four words */
const CHANCE_TITLE = { snow: 'Snow, 1 cm or more', rain: 'Rain, 10 mm or more', ice: 'Ice', gust: 'Gusts of 50 mph or more' };
function Likely({ t, phone, watch, kinds: all, fine }) {
  const kinds = fine ? all.filter((k) => k !== 'snow' && k !== 'gust') : all, [ref, width] = useWidth(), one = kinds.length === 1, gap = 12, W = one ? Math.min(phone ? width : 380, width) : Math.floor((width - gap) / 2);
  return (
    <div ref={ref} style={{ minWidth: 0 }}>
      <Head t={t} phone={phone} title="How likely is it?" sub={`All the forecasts together, ${watch.event.days}`} />
      <div style={{ display: 'grid', gridTemplateColumns: one ? '1fr' : '1fr 1fr', gap: `16px ${gap}px` }}>
        {W > 0 && kinds.map((k) => (
          <div key={k} style={{ minWidth: 0 }}>
            <b style={{ display: 'block', fontSize: 13.5, color: t.ink, marginBottom: 6 }}>{CHANCE_TITLE[k]}</b>
            <Falls t={t} W={W} watch={watch} kind={k} label={`The chance of this: ${CHANCE_TITLE[k]}`} />
            <div style={{ display: 'flex', gap: '3px 10px', flexWrap: 'wrap', marginTop: 7 }}>
              {SURE.words.map((s, i) => <span key={s} style={{ display: 'inline-flex', gap: 5, alignItems: 'center', fontSize: 12, fontWeight: 700, color: t.ink3 }}><i style={{ width: 15, height: 11, borderRadius: 3, background: KINDS[k][t.light ? 'light' : 'dark'][i] }} />{s}</span>)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

const show = (kind, v) => (v == null ? '' : kind === 'ice' ? `${Math.round(v)}%` : `${v > 0 && v < 1 && kind === 'snow' ? '<1' : Math.round(v)} ${KINDS[kind].unit}`);
const says = { snow: (v) => `${v} cm of snow`, rain: (v) => `${v} mm of rain`, ice: (v) => (v ? 'Ice' : 'No ice'), gust: (v) => `Gusts of ${v} mph` };
const Mine = () => <MapPin aria-label="The place you chose" size={13} style={{ display: 'inline', color: '#E11D48', marginRight: 3, verticalAlign: -2 }} />;
/* 4. a strip for every town with each forecast in it, from the lows that pass farthest south to those farthest north */
function Towns({ t, phone, watch, kinds, lat, hot, setHot, simple, fine }) {
  const [ref, width] = useWidth(), area = useRef(null), [at, setAt] = useState(null);
  const lines = useMemo(() => inOrder(watch), [watch]), pieces = useMemo(() => piecesOf(watch, lines), [watch, lines]), n = lines.length;
  const rows = useMemo(() => watch.places.map((p, i) => ({ ...p, i, of: Object.fromEntries(kinds.map((k) => { const values = stripOf(lines, k, i); return [k, { values, yes: chanceAt(p, k, values) }]; })) })).sort((a, b) => townOrder(a, b, (r) => r.of.snow.yes)), [watch, lines, kinds]);
  const here = useMemo(() => Object.fromEntries(kinds.map((k) => { const f = fieldAt(watch, k, lat); return [k, watch.places.map((p) => valueAt(watch.grid, f, p.lat, p.lon, KINDS[k].mul))]; })), [watch, kinds, lat]);
  const name = phone ? 0 : 96, chance = phone ? 0 : 52, value = phone || simple ? 0 : 58, bar = kinds.length === 1 ? (phone ? 20 : 22) : 14, wide = Math.max(1, width - name - chance - value - (phone ? 0 : simple ? 18 : 27));
  const a = lines.findIndex((l) => l.lat != null && Math.abs(l.lat - lat) <= 0.434), many = lines.filter((l) => l.lat != null && Math.abs(l.lat - lat) <= 0.434).length;
  const find = (e, row) => {
    if (simple) return;
    const r = e.currentTarget.getBoundingClientRect(), i = Math.floor(((e.clientX - r.left) / r.width) * n), k = kinds[Math.min(kinds.length - 1, Math.floor(((e.clientY - r.top) / r.height) * kinds.length))], l = lines[i], q = area.current.getBoundingClientRect();
    if (!l) return;
    const v = row.of[k].values[i];
    setHot(l); setAt({ x: e.clientX - q.left, y: e.clientY - q.top, extra: v == null ? `${row.name}: not given` : `${row.name}: ${says[k](k === 'snow' ? Math.round(v * 10) / 10 : v)}` });
  };
  const off = () => { setHot(null); setAt(null); };
  const grid = phone ? {} : { display: 'grid', gridTemplateColumns: `${name}px minmax(0, 1fr) ${chance}px${simple ? '' : ` ${value}px`}`, columnGap: 9, alignItems: 'center' };
  const small = { fontSize: 11.5, fontWeight: 700, color: t.ink2, lineHeight: 1.2 };
  return (
    <div ref={ref} style={{ minWidth: 0 }}>
      <Head t={t} phone={phone} title="Town by town" sub={simple ? 'How likely it is in each of them' : 'Every forecast is one thin line in each strip, from the lows that pass farthest south to those farthest north'} />
      <div style={{ display: 'flex', gap: '6px 18px', flexWrap: 'wrap', marginBottom: 10 }}>
        {simple ? kinds.map((k) => <span key={k} style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 12.5, fontWeight: 700, color: t.ink3 }}><i style={{ width: 11, height: 11, borderRadius: 6, background: KINDS[k].dot }} />{CHANCE_TITLE[k]}</span>) : kinds.map((k) => <span key={k} style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><b style={{ fontSize: 12.5, color: t.ink }}>{k === 'ice' ? 'Ice' : MAP_TITLE[k].replace('Highest gusts', 'Gusts')}</b>{k === 'ice' ? <i style={{ width: 15, height: 11, borderRadius: 3, background: KINDS.ice[t.light ? 'light' : 'dark'][t.light ? 2 : 3] }} /> : <Steps t={t} kind={k} />}</span>)}
      </div>
      <div ref={area} style={{ position: 'relative' }} onPointerLeave={(e) => { if (e.pointerType === 'mouse') off(); }}>
        {/* where the low passes, over the strips' own columns */}
        {!simple && <div style={{ ...grid, marginBottom: 6 }}>
          {!phone && <span style={small}>The low passes</span>}
          <div style={{ display: 'flex', height: 34 }}>
            {pieces.map((p) => (
              <span key={p.id} title={`${p.name}: ${Math.round((p.n / n) * 100)}%`} style={{ width: `${(p.n / n) * 100}%`, boxSizing: 'border-box', borderLeft: `2px solid ${t.ink3}`, paddingLeft: 5, overflow: 'hidden', whiteSpace: 'nowrap', fontSize: 11.5, lineHeight: 1.3, color: t.ink }}>
                {(p.n / n) * wide > 66 && <><b style={{ display: 'block' }}>{Math.round((p.n / n) * 100)}%</b><span data-tight="" style={{ display: 'block', color: t.ink2, overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.short || watch.paths.find((q) => q.id === p.id).short}</span></>}
              </span>
            ))}
          </div>
          {!phone && <span style={{ ...small, textAlign: 'right' }}>Chance</span>}
          {!phone && <span style={{ ...small, textAlign: 'right' }}>With the L there</span>}
        </div>}
        <div style={{ display: 'grid', gap: phone ? 9 : 8 }}>
          {rows.map((row) => (
            <div key={row.name} style={grid}>
              {phone ? (
                <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', marginBottom: 3 }}>
                  <b style={{ fontSize: 13.5, color: t.ink, flex: 1, minWidth: 0 }}>{row.mine && <Mine />}<span translate="no">{row.name}</span></b>
                  {kinds.map((k) => <span key={k} style={{ fontSize: 12.5, fontWeight: 800, color: t.ink, display: 'inline-flex', gap: 4, alignItems: 'center' }}><i style={{ width: 8, height: 8, borderRadius: 4, background: KINDS[k].dot }} />{row.of[k].yes == null ? '–' : `${row.of[k].yes}%`}</span>)}
                </div>
              ) : <b title={row.name} style={{ fontSize: 13, color: t.ink, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{row.mine && <Mine />}<span translate="no">{row.name}</span></b>}
              <div style={{ display: 'grid', gap: 2, touchAction: 'pan-y' }} onPointerMove={(e) => { if (e.pointerType === 'mouse') find(e, row); }} onPointerUp={(e) => { if (e.pointerType !== 'mouse') find(e, row); }}>
                {kinds.map((k) => (simple ? <span key={k} aria-hidden="true" style={{ height: bar, borderRadius: 4, background: t.track, overflow: 'hidden' }}><i style={{ display: 'block', height: '100%', width: `${row.of[k].yes || 0}%`, minWidth: row.of[k].yes ? 3 : 0, borderRadius: 4, background: KINDS[k].dot }} /></span> : <Strip key={k} t={t} values={row.of[k].values} kind={k} height={bar} label={`${row.name}: ${KINDS[k].yesText} in ${row.of[k].yes}% of the forecasts`} />))}
              </div>
              {!phone && <span style={{ display: 'grid', gap: 2 }}>{kinds.map((k) => <b key={k} style={{ height: bar, lineHeight: `${bar}px`, textAlign: 'right', fontSize: kinds.length > 1 ? 12.5 : 14, fontVariantNumeric: 'tabular-nums', color: t.ink }}>{row.of[k].yes == null ? '–' : `${row.of[k].yes}%`}</b>)}</span>}
              {!phone && !simple && <span style={{ display: 'grid', gap: 2 }}>{kinds.map((k) => <span key={k} style={{ height: bar, lineHeight: `${bar}px`, textAlign: 'right', fontSize: 12.5, fontWeight: 650, fontVariantNumeric: 'tabular-nums', color: t.ink3, whiteSpace: 'nowrap' }}>{show(k, here[k][row.i])}</span>)}</span>}
            </div>
          ))}
        </div>
        {/* the forecasts that take the low where it was put */}
        {!simple && many > 0 && <div aria-hidden="true" style={{ position: 'absolute', pointerEvents: 'none', top: 38, bottom: -4, left: name + (phone ? 0 : 9) + (a / n) * wide - 1, width: Math.max(3, (many / n) * wide) + 2, border: `2px solid ${look(t.light).low}`, borderRadius: 5, boxSizing: 'border-box' }} />}
        {!simple && hot?.at_s && <div aria-hidden="true" style={{ position: 'absolute', pointerEvents: 'none', top: 38, bottom: -4, left: name + (phone ? 0 : 9) + ((lines.indexOf(hot) + 0.5) / n) * wide - 1, width: 2, background: t.accent }} />}
        {at && hot && <Tip t={t} watch={watch} line={hot} x={at.x} y={at.y} W={width} H={area.current?.clientHeight || 400} extra={at.extra} />}
      </div>
      {!simple && <p style={{ margin: '9px 0 0', fontSize: 12, lineHeight: 1.45, color: t.ink2 }}>{`Chance: ${kinds.map((k) => ({ snow: 'snow of 1 cm or more', rain: 'rain of 10 mm or more', ice: 'ice', gust: 'gusts of 50 mph or more' }[k])).join(', ')}, ${watch.event.days}${fine ? '. For snow and gusts it comes from the detailed maps' : ''}. The frame marks the forecasts that take the low where you put the L.`}</p>}
    </div>
  );
}

/* 5. how the vote has changed with every update: a column an update */
function Trend({ t, phone, watch }) {
  const h = watch.history.slice(phone ? -14 : -40);
  if (h.length < 2) return null;
  return (
    <div>
      <Head t={t} phone={phone} title="How the vote has moved" sub="A column for every update, the newest at the right" />
      <div role="img" aria-label="The vote at every update" style={{ display: 'flex', gap: 4, height: 128, alignItems: 'stretch' }}>
        {h.map((r, i) => (
          <div key={r.at} title={`${updatedText(r.at)}: ${VOTES.map((q, k) => `${q.name} ${r.pct[k]}%`).join(', ')}`} style={{ flex: '1 1 0', maxWidth: 74, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
            {[2, 1, 0].map((k) => <span key={k} style={{ flex: `${Math.max(r.pct[k], 0.01)} 1 0`, background: voteColour(VOTES[k].v, t.light), borderRadius: 3, minHeight: 0, display: 'grid', placeItems: 'center', overflow: 'hidden', fontSize: 11.5, fontWeight: 800, color: k === 0 && t.light ? '#FFFFFF' : '#0B1A31' }}>{r.pct[k] > 12 && h.length < 16 ? `${r.pct[k]}%` : ''}</span>)}
            <span style={{ fontSize: 11, color: t.ink2, textAlign: 'center', whiteSpace: 'nowrap', overflow: 'hidden', height: 15 }}>{h.length < 12 || i % Math.ceil(h.length / 10) === 0 ? clock(r.at) : ''}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* what the watch waits for: the run being worked through, or the next one */
function waitText(wait) {
  if (!wait) return '';
  if (wait.over || !wait.next.length) return `This watch is over. Its last runs were those of ${runText(wait.last)} on ${dayMonth(wait.last)}.`;
  const n = wait.next[0];
  if (n.busy) return `Being added now: ${n.name} ${runText(n.run)}`;
  return Date.parse(n.at) < Date.now() ? `Next in: ${n.name} ${runText(n.run)}, any time now` : `Next in: ${n.name} ${runText(n.run)}, usually about ${clock(n.at)}`;
}
const hour = (iso) => clock(new Date(Math.round(Date.parse(iso) / 3600e3) * 3600e3).toISOString());
const whenText = ({ crosses: c, event }) => (c ? `${event.name} reaches England at about ${hour(c.median)} on ${dayMonth(c.median)}; in 8 out of 10 forecasts between ${hour(c.early)} and ${hour(c.late)}.` : '');

const INFO = [
  ['What this is', ['Weather centres run each forecast many times over, every time from a slightly different start. This page follows the same low in every one of those runs, from seven ensembles. A new run is added by itself as soon as it is out.']],
  ['How to read it', ['Snow and gusts in detail: every square is 500 m wide. The best estimate is the likeliest amount, and could reach is what one forecast in ten goes beyond. The chances count the Met Office’s 2 km ensemble most, then the UKV and ICON-EU, then the global ensembles, which are fitted to the height of the land. If the low goes over: the chance of 1 cm in the forecasts with that path alone.',
    'The vote: each seat is one forecast. The first group has 1 cm of snow or more lying on at least half of southern England and Wales, the second on at least a tenth of it, the third on less.',
    'The likely scenarios: the forecasts sorted by where their low crosses the country, the most likely path first. Each map shows the snow with the low on that path, its middle track as an arrow, and the band that 8 out of 10 of those forecasts keep to in red. Support is gaining or losing when the share has moved by 5 points or more since the update of about twelve hours before (3 for a small share). A path with fewer than 5 in 100 forecasts is only shown when there would be fewer than three.',
    'All the lows at once: each dot is the centre of the low in one forecast. Where the dots lie close together the forecasts agree.',
    'Move the low: the maps show the average of the forecasts that take it past that place. The hill beside the map shows how many do.',
    'Town by town: each strip holds every forecast, a thin line each. Grey means less than 1 cm. The chance beside it is the share of the forecasts with 1 cm or more.',
    'Your place: search for a town, village or postcode. The drift stands every forecast in a row as a column of snow, and the flags show how deep it is in one forecast in ten, in four and in two. In the window, the snow in each pane is as high as the chance that some falls in those six hours.',
    'The outlook: one graphic a day for the whole UK and Ireland, with the levels and colours of the Snow Outlook. It counts all the forecasts here, while the Snow Outlook comes from MWUK FROST.',
    'Simple turns each of these into its plain version, with the same numbers: three bands, one arrow, a map of the chance and a bar for every town. Small chance means 10 to 30 in 100, possible 30 to 50, likely 50 to 70 and very likely more.']],
  ['Why the path matters', ['Snow falls mostly on the cold, northern side of the low, rain on the mild southern side. So a shift of a hundred miles decides who gets snow, who gets rain and who gets neither.']],
  ['Good to know', ['Amounts of snow are the snow that lies on the ground, new in these days and at its deepest: each model’s own depth, or worked out from its snowfall and its temperature where it publishes no depth. Most of what falls just above 0 °C melts, so this is less than the snow that falls. The rain is all that falls but the snow.',
    'Ice means that the air is at 0 °C or below within 12 hours of rain, sleet or snow, looked at every six hours.', 'Not every ensemble gives snow and gusts: one without snow has no vote, and is a ring in the swarm.']],
];

/* a watch of chosen days has a page of its own (SnowDays.jsx); this is the one of a storm with a name */
export default function SnowWatch(props) {
  const got = useWatch(), [data, , again, fine] = got;
  return data?.watch?.kind === 'days' ? <SnowDays {...props} data={data} again={again} fine={fine?.kind === 'days' ? fine : null} /> : <StormWatch {...props} got={got} />;
}
function StormWatch({ t, phone, style, ask, onAsked, got: [data, err, again, fine] }) {
  const [info, setInfo] = useState(false), [kinds, setKinds] = useState(['snow']), [hot, setHot] = useState(null), [put, setPut] = useState(null);
  const [simple, setSimple] = useState(() => { try { return localStorage.getItem('snowwatch.simple') === '1'; } catch { return false; } });
  const plain = (v) => { setSimple(v === 'simple'); setHot(null); try { localStorage.setItem('snowwatch.simple', v === 'simple' ? '1' : '0'); } catch { /* not kept: no matter */ } };
  const spot = usePlace(data?.watch, again), mine = spot.own && spot.got?.data && spot.got.watch === data?.watch ? spot.got : null;
  /* with the place somebody looked for as one of its towns */
  const watch = useMemo(() => {
    if (!data?.watch) return data?.watch;
    const of = fine ? { ...data.watch, places: data.watch.places.map((p) => ({ ...p, fine: fine.towns[p.name] || null })) } : data.watch;
    return mine ? withPlace(of, mine.place, mine.data) : of;
  }, [data?.watch, mine, fine]);
  const lat = useMemo(() => { if (!watch) return null; const r = reach(watch) || [48, 55]; return Math.max(r[0], Math.min(r[1], put ?? Math.round((watch.crosses?.lat ?? 51) * 20) / 20)); }, [watch, put]);
  useEffect(() => { setHot(null); }, [watch]);
  const page = useRef(null);
  useLayoutEffect(() => { const el = page.current; return () => emptyCanvases(el); }, []);
  /* no frosted glass here: the page is many screens tall, and blurring what is behind all of it took more of a phone's memory than the rest of the site */
  const card = { ...t.glass, backdropFilter: 'none', WebkitBackdropFilter: 'none', background: t.light ? '#FAFCFF' : '#0C1421', borderRadius: t.flat ? 14 : 22, padding: phone ? '14px 14px 16px' : '16px 20px 20px', minWidth: 0 };
  const two = { display: 'grid', gridTemplateColumns: phone ? 'minmax(0, 1fr)' : 'repeat(auto-fit, minmax(min(430px, 100%), 1fr))', gap: phone ? 24 : '26px 34px', alignItems: 'start' };
  const picture = async () => {
    const { POSTER, drawPoster } = await import('@/lib/snowPoster');
    return [await pictureFile(POSTER.W, POSTER.H, async (ctx) => drawPoster(ctx, { watch, kinds, lat, simple, fine, logo: await loadLogo() })), `MyWeatherUK_Snow_Watch_${simple ? 'Simple_' : ''}${fileStamp(watch.updated)}.png`];
  };
  const rule = { borderTop: `1px solid ${t.line}`, paddingTop: phone ? 16 : 18 };
  const silent = watch?.sources.filter((s) => !s.gives.includes('snow')).map((s) => s.name) || [];
  return (
    <div ref={page} className="md-noscroll" style={{ ...style, overflowY: 'auto', display: 'grid', gap: 10, alignContent: 'start', borderRadius: t.flat ? 0 : 24,
      background: t.light ? '#DDE7F2' : '#070C15' }}>
      {!watch && (
        <div style={{ ...card, display: 'flex', gap: 10, alignItems: 'center', fontSize: 13, color: t.ink2 }}>
          {!err && <Loader2 className="animate-spin" style={{ width: 16, height: 16 }} />}{err || (data ? 'The forecasts are being put together: back in a few minutes.' : 'Loading Snow Watch…')}
        </div>
      )}
      {watch && (
        <section style={{ ...card, maxWidth: 1240, width: '100%', justifySelf: 'center', boxSizing: 'border-box', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: phone ? 24 : 28 }}>
          <div>
            <ChartHead t={t} phone={phone} title={`Snow Watch: ${watch.event.name}`} sub={whenText(watch)} info infoOpen={info} onInfo={() => setInfo((v) => !v)} right={<><Choice t={t} label="How much to show" value={simple ? 'simple' : 'full'} onChange={plain} items={[['full', 'Detailed'], ['simple', 'Simple']]} /><Save t={t} make={picture} /></>} />
            {info && <Explainer t={t} sections={INFO} onClose={() => setInfo(false)} />}
            <p style={{ margin: '4px 0 0', fontSize: 12.5, lineHeight: 1.45, color: t.ink2, display: 'flex', gap: '2px 14px', flexWrap: 'wrap' }}><b style={{ color: t.ink3 }}>{`Updated ${updatedText(watch.updated)}`}</b><span>{waitText(data.wait)}</span></p>
          </div>
          {followed() && <StormTracker t={t} phone={phone} ask={ask} onAsked={onAsked} />}
          {fine && <div style={followed() ? rule : undefined}><SnowDetail t={t} phone={phone} fine={fine} watch={watch} place={mine?.place || null} simple={simple} /></div>}
          <div style={fine ? { ...two, ...rule } : two}>
            <Vote t={t} phone={phone} watch={watch} hot={hot} setHot={setHot} simple={simple} />
            {simple ? <Way t={t} phone={phone} watch={watch} /> : <Swarm t={t} phone={phone} watch={watch} hot={hot} setHot={setHot} />}
          </div>
          {data.scenarios?.updated === watch.updated && data.scenarios.list.length > 0 && <div style={rule}><SnowScenes t={t} phone={phone} watch={watch} data={data.scenarios} simple={simple} /></div>}
          {data.outlook?.days?.length > 0 && <div style={rule}><SnowOutlooks t={t} phone={phone} outlook={data.outlook} /></div>}
          <div style={rule}>
            <div style={{ display: 'flex', gap: '8px 12px', alignItems: 'center', flexWrap: 'wrap', marginBottom: 18 }}><b style={{ fontSize: 13.5, color: t.ink }}>Show</b><Kinds t={t} kinds={kinds} setKinds={setKinds} /></div>
            <SnowPlace t={t} phone={phone} spot={spot} watch={watch} kinds={kinds} simple={simple} hot={hot} setHot={setHot} />
            <div style={{ ...two, ...rule, marginTop: phone ? 20 : 24 }}>
              {simple ? (!fine || kinds.some((k) => k === 'rain' || k === 'ice')) && <Likely t={t} phone={phone} watch={watch} kinds={kinds} fine={fine} /> : <MoveLow t={t} phone={phone} watch={watch} kinds={kinds} lat={lat} setLat={setPut} />}
              <Towns t={t} phone={phone} watch={watch} kinds={kinds} lat={lat} hot={hot} setHot={setHot} simple={simple} fine={fine} />
            </div>
          </div>
          {!simple && <Trend t={t} phone={phone} watch={watch} />}
          <div style={{ fontSize: 12, lineHeight: 1.5, color: t.ink2, borderTop: `1px solid ${t.line}`, paddingTop: 10 }}>
            <p style={{ margin: 0 }}>{`${watch.forecasts} forecasts for ${watch.event.days}.${silent.length ? ` ${silent.map((s) => `${s} gives no snow of its own, so it has no vote.`).join(' ')}` : ''}`}</p>
            <p style={{ margin: '4px 0 0' }}>Contains data from {watch.sources.map((s, i) => <React.Fragment key={s.id}>{i > 0 && ', '}<span style={{ whiteSpace: 'nowrap' }}>{s.name} {`${runText(s.run)}, ${dayMonth(s.run)}`}</span></React.Fragment>)}</p>
          </div>
        </section>
      )}
    </div>
  );
}
