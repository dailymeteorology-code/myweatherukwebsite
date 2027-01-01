/* Snow Watch's detailed maps (30 Dec 2026, the user: "add a detailed map for wind gust strengths and how much snow will fall ... very detailed and you are able to
   zoom in and out"). Squares of 500 m, made on the server (server/snowwatch/fine.py) and drawn by lib/snowFine.js. The snow and the wind stand side by side
   and move together; on a phone one at a time. A press anywhere gives the numbers of that spot. "Simple" keeps the best estimate and one chance. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Maximize2, Minimize2, Minus, Plus, RotateCcw } from 'lucide-react';
import { Choice } from './longrange/LrInfo';
import { loadLogo } from './ensemble/save';
import { Head, Save, fileStamp, pictureFile, sharp, useWidth } from './snowParts';
import { PLACES, THEMES, drawFine, fit, loadGround, loadLayer, scaleOf, themeOf, toLonLat, toMap, valueAtMap, valueText, within } from '@/lib/snowFine';
import { FINE_POSTER, drawFinePoster } from '@/lib/snowFinePoster';
import { clock, dayMonth, runText } from '@/lib/snowWatch';

const VIEWS = {
  snow: [['snow', 'Best estimate'], ['snow_most', 'Could reach'], ['snow_1', '1 cm chance'], ['snow_5', '5 cm chance'], ['snow_10', '10 cm chance']],
  gust: [['gust', 'Best estimate'], ['gust_most', 'Could reach'], ['gust_50', '50 mph chance'], ['gust_60', '60 mph chance'], ['gust_70', '70 mph chance']],
};
const SIMPLE = new Set(['snow', 'snow_1', 'gust', 'gust_50']);
const NAMES = { snow: 'Snow', gust: 'Wind gusts', storms: 'Thunderstorms' };
const says = (id) => (id === 'storms' ? 'Risk of thunderstorms on the day, from TCM NOVA' : id.startsWith('way_') ? 'Chance of 1 cm of snow or more if the low goes this way' : THEMES[themeOf(id)].views.find((v) => v[0] === id)?.[2] || '');

/* the ground and one layer, whenever they are there; the layer shown before stays until the new one has come */
function useLayer(fine, id) {
  const [got, setGot] = useState({});
  useEffect(() => {
    let on = true, timer = null, tries = 0;
    const go = () => Promise.all([loadGround(), loadLayer(fine, id)]).then(([ground, a]) => { if (on) setGot({ ground, a, id }); }).catch(() => {
      tries += 1;
      if (on && tries < 4) timer = setTimeout(go, 2500 * tries); else if (on) setGot((g) => ({ ...g, err: true }));
    });
    go();
    return () => { on = false; clearTimeout(timer); };
  }, [fine, id]);
  return got;
}

/* the colours with their numbers, under a map */
export function Key({ t, id }) {
  const s = scaleOf(id, t.light);
  return (
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(${s.at.length}, minmax(0, 1fr))`, gap: 2, marginTop: 7 }}>
      {s.at.map((v, i) => (
        <span key={v} style={{ fontSize: s.words ? 11 : 12, fontWeight: 700, color: t.ink3, fontVariantNumeric: 'tabular-nums', lineHeight: 1.3, minWidth: 0 }}>
          <i style={{ display: 'block', height: 10, borderRadius: i === 0 ? '5px 2px 2px 5px' : i === s.at.length - 1 ? '2px 5px 5px 2px' : 2, background: s.colours[i], marginBottom: 3 }} />
          <span data-tight="" style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.words ? s.words[i] : `${v < 1 ? '<1' : v}${i === s.at.length - 1 ? '+' : ''}`}</span>
        </span>
      ))}
    </div>
  );
}

const round = (t, on) => ({ border: 'none', cursor: on ? 'pointer' : 'default', width: 38, height: 38, display: 'grid', placeItems: 'center', borderRadius: t.flat ? 9 : 999, background: t.light ? 'rgba(255,255,255,0.95)' : 'rgba(20,30,48,0.95)', color: t.ink, opacity: on ? 1 : 0.45, boxShadow: '0 1px 5px rgba(4,12,28,0.35)' });

/* one map. The frame is the parent's, so that two of them move as one */
export function Map_({ t, W, H, fine, id, view, setView, watch, pin, at, setAt, hover, setHover, home, big, onBig, label }) {
  const { ground, a, id: drawn, err } = useLayer(fine, id), canvas = useRef(null), soon = useRef(0), late = useRef(0), touch = useRef(new Map()), moved = useRef(0), was = useRef(view);
  was.current = view;
  const inside = Math.max(fit(W, H, home).m, 1), zoomed = view.m < inside * 0.92;
  const spot = at || pin;
  const paint = useCallback((quick) => {
    const cv = canvas.current;
    if (!cv || !ground || !W) return;
    const r = quick ? 1 : sharp(), w = Math.round(W * r), h = Math.round(H * r), ctx = cv.getContext('2d');
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    ctx.setTransform(r, 0, 0, r, 0, 0);
    drawFine(ctx, { W, H, view, a, id: drawn, ground, light: t.light, q: quick ? 0.5 : Math.min(2, r), size: W < 480 ? 0.95 : 1.06, watch, pin: spot, values: true, keep: [[W - 56, 0, W, 196], ...(big ? [[0, 0, Math.min(384, W - 60), 124]] : [])] });
  }, [W, H, ground, a, drawn, view, t.light, watch, spot, big]);
  /* while it moves: at once and roughly; when it rests: as sharp as the screen */
  useEffect(() => {
    cancelAnimationFrame(soon.current); clearTimeout(late.current);
    soon.current = requestAnimationFrame(() => paint(true));
    late.current = setTimeout(() => paint(false), 110);
    return () => { cancelAnimationFrame(soon.current); clearTimeout(late.current); };
  }, [paint]);
  const where = (e) => { const r = canvas.current.getBoundingClientRect(), v = was.current; return [v.x + (e.clientX - r.left - W / 2) * v.m, v.y - (e.clientY - r.top - H / 2) * v.m, e.clientX - r.left, e.clientY - r.top]; };
  const zoom = useCallback((f, px = W / 2, py = H / 2) => setView((v) => { const next = within({ ...v, m: v.m / f }, W, H), k = v.m - next.m; return within({ m: next.m, x: v.x + (px - W / 2) * k, y: v.y - (py - H / 2) * k }, W, H); }), [W, H, setView]);
  /* Ctrl and the wheel (or two fingers on a touchpad) zoom; the wheel alone goes on moving the page */
  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return undefined;
    const wheel = (e) => { if (!e.ctrlKey && !e.metaKey && !big) return; e.preventDefault(); const r = cv.getBoundingClientRect(); zoom(Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * (e.ctrlKey && Math.abs(e.deltaY) < 30 ? 0.01 : 0.0025)), e.clientX - r.left, e.clientY - r.top); };
    cv.addEventListener('wheel', wheel, { passive: false });
    return () => cv.removeEventListener('wheel', wheel);
  }, [zoom, big]);
  const down = (e) => { if (e.button) return; touch.current.set(e.pointerId, [e.clientX, e.clientY]); if (touch.current.size === 1) moved.current = 0; if (e.pointerType === 'mouse' || zoomed || big) e.currentTarget.setPointerCapture?.(e.pointerId); };
  const move = (e) => {
    const p = touch.current.get(e.pointerId);
    if (!p) { if (e.pointerType === 'mouse') { const [x, y] = where(e); setHover([x, y]); } return; }
    const all = touch.current, dx = e.clientX - p[0], dy = e.clientY - p[1];
    if (all.size === 1) {
      moved.current += Math.abs(dx) + Math.abs(dy);
      if (e.pointerType === 'mouse' || zoomed || big) setView((v) => within({ ...v, x: v.x - dx * v.m, y: v.y + dy * v.m }, W, H));
    } else if (all.size === 2) {
      moved.current = 99;
      const [q] = [...all].filter(([k]) => k !== e.pointerId).map(([, v]) => v), r = canvas.current.getBoundingClientRect();
      const d0 = Math.hypot(p[0] - q[0], p[1] - q[1]), d1 = Math.hypot(e.clientX - q[0], e.clientY - q[1]);
      if (d0 > 8) zoom(d1 / d0, (e.clientX + q[0]) / 2 - r.left, (e.clientY + q[1]) / 2 - r.top);
      setView((v) => within({ ...v, x: v.x - (dx / 2) * v.m, y: v.y + (dy / 2) * v.m }, W, H));
    }
    all.set(e.pointerId, [e.clientX, e.clientY]);
    if (hover) setHover(null);
  };
  const up = (e) => {
    const had = touch.current.delete(e.pointerId);
    if (!had || e.type !== 'pointerup' || touch.current.size || moved.current > 7 || !a) return;
    const [x, y] = where(e);
    if (valueAtMap(a, x, y) == null) return;                         // the sea
    const [lon, lat] = toLonLat(x, y), near = nearest(ground, x, y);
    setAt({ lat, lon, name: near ? near.name : '', near });
  };
  const key = (e) => {
    const s = 60 * view.m, d = { ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, s], ArrowDown: [0, -s] }[e.key];
    if (d) { e.preventDefault(); setView((v) => within({ ...v, x: v.x + d[0], y: v.y + d[1] }, W, H)); }
    if (e.key === '+' || e.key === '=') zoom(1.5); if (e.key === '-') zoom(1 / 1.5);
  };
  const h = hover && a ? { x: W / 2 + (hover[0] - view.x) / view.m, y: H / 2 - (hover[1] - view.y) / view.m, v: valueAtMap(a, hover[0], hover[1]) } : null;
  return (
    <div style={{ position: 'relative', width: W, height: H, borderRadius: big ? 0 : t.flat ? 10 : 16, overflow: 'hidden', background: t.light ? '#D9E6F2' : '#0B1422' }}>
      <canvas ref={canvas} role="img" tabIndex={0} aria-label={label} style={{ width: W, height: H, display: 'block', cursor: 'crosshair', touchAction: zoomed || big ? 'none' : 'pan-y', userSelect: 'none', WebkitUserSelect: 'none' }}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={(e) => { if (e.pointerType === 'mouse') setHover(null); }} onKeyDown={key} />
      {(!ground || drawn !== id) && <div role="status" style={{ position: 'absolute', left: 10, top: 10, ...round(t, true), width: 'auto', padding: '0 12px', display: 'flex', gap: 8, alignItems: 'center', fontSize: 12.5, fontWeight: 700 }}>{err ? 'This map could not be loaded.' : <><Loader2 className="animate-spin" size={15} />Loading the map…</>}</div>}
      {h && h.v != null && h.x > 0 && h.x < W && h.y > 0 && h.y < H && (
        <div aria-hidden="true" style={{ position: 'absolute', pointerEvents: 'none', left: h.x, top: h.y }}>
          <i style={{ position: 'absolute', left: -5, top: -5, width: 10, height: 10, boxSizing: 'border-box', borderRadius: 9, border: `2px solid ${t.light ? '#0B1A31' : '#fff'}`, background: t.light ? '#fff' : '#0B1A31' }} />
          <b style={{ position: 'absolute', [h.x > W - 90 ? 'right' : 'left']: 11, top: h.y > 40 ? -34 : 10, padding: '4px 9px', borderRadius: 8, whiteSpace: 'nowrap', fontSize: 14, fontWeight: 850, background: t.light ? '#0B1A31' : '#fff', color: t.light ? '#fff' : '#0B1A31' }}>{valueText(drawn, h.v)}</b>
        </div>
      )}
      <div style={{ position: 'absolute', right: 9, top: 9, display: 'grid', gap: 7 }}>
        <button type="button" onClick={() => zoom(1.7)} aria-label="Zoom in" title="Zoom in" style={round(t, true)}><Plus size={19} /></button>
        <button type="button" onClick={() => zoom(1 / 1.7)} aria-label="Zoom out" title="Zoom out" style={round(t, true)}><Minus size={19} /></button>
        <button type="button" onClick={() => setView(fit(W, H, home))} aria-label="Whole map" title="Whole map" style={round(t, true)}><RotateCcw size={17} /></button>
        <button type="button" onClick={onBig} aria-label={big ? 'Close the full screen' : 'Full screen'} title={big ? 'Close the full screen' : 'Full screen'} style={round(t, true)}>{big ? <Minimize2 size={17} /> : <Maximize2 size={17} />}</button>
      </div>
    </div>
  );
}
/* the town a spot is near: the closest one, with small ones only where they are really close */
function nearest(ground, x, y) {
  let best = null, far = Infinity;
  for (const p of ground.towns) { const d = Math.hypot(p.x - x, p.y - y); if (d < far) { far = d; best = p; } }
  return best && far < 60000 ? { name: best.name, km: far / 1000 } : null;
}

/* the numbers of one spot */
const about = (cm) => (cm == null ? '–' : cm < 0.1 ? 'None' : cm < 0.95 ? 'Under 1 cm' : `${Math.round(cm)} cm`);
const chance = (v) => (v == null ? '–' : v < 1 ? '0%' : `${Math.round(v)}%`);
/* whole hours, as the forecasts have them */
const span = (v) => (v.from && v.to ? `${clock(v.from)}–${clock(v.to)}` : null);
function Spot({ t, phone, at, own, onClear }) {
  const [got, setGot] = useState(null), key = `${at.lat} ${at.lon}`;
  useEffect(() => {
    const ac = new AbortController();
    fetch(`/api/snow-watch/at?lat=${at.lat.toFixed(4)}&lon=${at.lon.toFixed(4)}`, { signal: ac.signal, cache: 'no-store' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))).then((v) => setGot({ key, v })).catch(() => { if (!ac.signal.aborted) setGot({ key, err: true }); });
    return () => ac.abort();
  }, [key, at.lat, at.lon]);
  const v = got?.key === key ? got.v : null, hours = v && v.p1 >= 10 ? span(v) : null;
  const Bars = ({ rows, colour }) => (
    <div style={{ display: 'grid', gridTemplateColumns: 'max-content minmax(0, 1fr) 38px', gap: '5px 9px', alignItems: 'center' }}>
      {rows.map(([name, p]) => (
        <React.Fragment key={name}>
          <span style={{ fontSize: 12.5, fontWeight: 650, color: t.ink3 }}>{name}</span>
          <span aria-hidden="true" style={{ height: 9, borderRadius: 5, background: t.track, overflow: 'hidden' }}><i style={{ display: 'block', height: '100%', borderRadius: 5, width: `${p || 0}%`, background: colour }} /></span>
          <b style={{ fontSize: 13, color: t.ink, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{chance(p)}</b>
        </React.Fragment>
      ))}
    </div>
  );
  const Big = ({ name, value, sub }) => (
    <div style={{ minWidth: 0 }}>
      <span style={{ display: 'block', fontSize: 12.5, fontWeight: 700, color: t.ink2 }}>{name}</span>
      <b style={{ display: 'block', fontSize: phone ? 25 : 29, fontWeight: 850, letterSpacing: '-0.025em', lineHeight: 1.12, color: t.ink, fontVariantNumeric: 'tabular-nums' }}>{value}</b>
      <span style={{ display: 'block', fontSize: 12.5, fontWeight: 650, color: t.ink3 }}>{sub}</span>
    </div>
  );
  return (
    <section aria-label="One spot" aria-live="polite" style={{ marginTop: 14, borderRadius: t.flat ? 12 : 18, background: t.track, padding: phone ? '13px 14px 15px' : '15px 18px 17px' }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 10 }}>
        <b style={{ fontSize: 16, fontWeight: 850, letterSpacing: '-0.01em', color: t.ink }}>{at.near && at.near.km > 2.5 ? `${Math.round(at.near.km / 1.609)} miles from ${at.name}` : <span translate="no">{at.name}</span>}</b>
        {!own && <button type="button" onClick={onClear} style={{ border: 'none', background: 'none', cursor: 'pointer', padding: '4px 2px', fontSize: 12.5, fontWeight: 750, color: t.ink3, textDecoration: 'underline' }}>Clear</button>}
      </div>
      {!v ? <p style={{ margin: 0, fontSize: 13, color: t.ink2 }}>{got?.err ? 'The numbers for this spot could not be loaded.' : 'Reading the numbers…'}</p> : (
        <div style={{ display: 'grid', gridTemplateColumns: phone ? '1fr 1fr' : 'auto minmax(170px, 1fr) auto minmax(170px, 1fr)', gap: phone ? '14px 18px' : '14px 26px', alignItems: 'center' }}>
          <Big name="Snow lying" value={about(v.snow)} sub={v.most >= 0.1 ? `could reach ${v.most < 0.95 ? 'under 1' : Math.round(v.most)} cm` : 'in nearly every forecast'} />
          {phone && <Big name="Strongest gust" value={`${Math.round(v.gust)} mph`} sub={`could reach ${Math.round(v.gustMost)} mph`} />}
          <Bars rows={[['1 cm', v.p1], ['5 cm', v.p5], ['10 cm', v.p10]]} colour={THEMES.snow.dot} />
          {!phone && <Big name="Strongest gust" value={`${Math.round(v.gust)} mph`} sub={`could reach ${Math.round(v.gustMost)} mph`} />}
          <Bars rows={[['50 mph', v.g50], ['60 mph', v.g60], ['70 mph', v.g70]]} colour={THEMES.gust.dot} />
          {(hours || v.storm >= 1) && (
            <p style={{ gridColumn: '1 / -1', margin: 0, fontSize: 13, lineHeight: 1.45, color: t.ink3 }}>
              {hours && <span>{`If it snows, most likely between ${hours} on ${dayMonth(v.from)}.`}</span>}{hours && v.storm >= 1 ? ' ' : ''}{v.storm >= 1 && <span>{`Thunderstorm risk: ${valueText('storms', v.storm)}.`}</span>}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/* the main roads with the most snow and the strongest gusts; a press goes there */
function Roads({ t, phone, fine, go }) {
  const snow = fine.roads.filter((r) => r.cm >= 0.45).sort((a, b) => b.cm - a.cm || b.p1 - a.p1).slice(0, 6), gust = [...fine.roads].sort((a, b) => b.mph - a.mph || b.mph_most - a.mph_most).slice(0, 6);
  const List = ({ title, rows, value, sub, at, share }) => (
    <div style={{ minWidth: 0 }}>
      <b style={{ display: 'block', fontSize: 13.5, color: t.ink, marginBottom: 6 }}>{title}</b>
      <div style={{ display: 'grid', gap: 1 }}>
        {rows.length ? rows.map((r) => (
          <button key={r.name} type="button" onClick={() => go(r[at])} style={{ display: 'grid', gridTemplateColumns: '64px minmax(0, 1fr) auto', gap: 10, alignItems: 'center', border: 'none', borderTop: `1px solid ${t.line}`, background: 'none', cursor: 'pointer', padding: '7px 0', textAlign: 'left', color: t.ink }}>
            <b translate="no" style={{ fontSize: 12.5, fontWeight: 850, textAlign: 'center', padding: '2px 0', borderRadius: 5, background: /M/.test(r.name) ? '#1F56B5' : '#0E7A4B', color: '#fff' }}>{r.name}</b>
            <span aria-hidden="true" style={{ height: 8, borderRadius: 4, background: t.track, overflow: 'hidden' }}><i style={{ display: 'block', height: '100%', borderRadius: 4, width: `${share(r)}%`, background: at === 'snow_at' ? THEMES.snow.dot : THEMES.gust.dot }} /></span>
            <span style={{ fontSize: 13, fontWeight: 750, textAlign: 'right', whiteSpace: 'nowrap' }}>{value(r)}<span style={{ color: t.ink2, fontWeight: 600 }}>{sub(r)}</span></span>
          </button>
        )) : <p style={{ margin: 0, fontSize: 13, color: t.ink2 }}>No main road has snow settling in the best estimate.</p>}
      </div>
    </div>
  );
  const top = Math.max(1, ...snow.map((r) => r.most));
  return (
    <div style={{ marginTop: 20 }}>
      <Head t={t} phone={phone} title="On the main roads" sub="The worst stretch of each road. Press one to see it on the map" />
      <div style={{ display: 'grid', gridTemplateColumns: phone ? 'minmax(0, 1fr)' : 'repeat(2, minmax(0, 1fr))', gap: phone ? 18 : 34 }}>
        <List title="Most snow" rows={snow} at="snow_at" share={(r) => (100 * r.cm) / top} value={(r) => about(r.cm)} sub={(r) => `, up to ${about(r.most)}`} />
        <List title="Strongest gusts" rows={gust} at="gust_at" share={(r) => Math.min(100, r.mph)} value={(r) => `${r.mph} mph`} sub={(r) => `, up to ${r.mph_most}`} />
      </div>
    </div>
  );
}

export default function SnowDetail({ t, phone, fine, watch, place, simple }) {
  const [ref, width] = useWidth(), [ids, setIds] = useState({ snow: 'snow', other: 'gust' }), [one, setOne] = useState('snow'), [big, setBig] = useState(null), [at, setAt] = useState(null), [hover, setHover] = useState(null), [size, setSize] = useState([0, 0]);
  const two = width >= 760, W = Math.floor(two ? (width - 22) / 2 : width), H = Math.round(W * (phone ? 1.02 : 0.86)), home = PLACES.south;
  const [view, setView] = useState(null), now = view || (W ? fit(W, H, home) : null);
  const put = useCallback((f) => setView((v) => { const from = v || fit(W, H, home); return typeof f === 'function' ? f(from) : f; }), [W, H, home]);
  /* a new width keeps the middle and shows as much as before */
  const last = useRef(0);
  useEffect(() => { if (W && last.current && last.current !== W) setView((v) => (v ? within({ ...v, m: (v.m * last.current) / W }, W, H) : v)); last.current = W; }, [W, H]);
  useEffect(() => { if (simple) setIds((v) => ({ snow: SIMPLE.has(v.snow) ? v.snow : 'snow', other: SIMPLE.has(v.other) ? v.other : 'gust' })); }, [simple]);
  useEffect(() => { setAt(null); }, [place?.name, place?.lat]);
  useEffect(() => {
    if (!big) return undefined;
    const fitIt = () => setSize([window.innerWidth, window.innerHeight]), esc = (e) => { if (e.key === 'Escape') setBig(null); };
    fitIt(); window.addEventListener('resize', fitIt); window.addEventListener('keydown', esc);
    const was = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('resize', fitIt); window.removeEventListener('keydown', esc); document.body.style.overflow = was; };
  }, [big]);
  const pin = useMemo(() => (place ? { lat: place.lat, lon: place.lon, name: place.name } : null), [place]);
  const has = (id) => fine.layers.some((l) => l.id === id), storms = has('storms'), ways = watch.paths.filter((p) => has(`way_${p.id}`));
  const go = ([lon, lat]) => { const [x, y] = toMap(lon, lat); put(within({ x, y, m: Math.min(200, fit(W, H, home).m) }, W, H)); setAt({ lat, lon, name: '', near: null }); loadGround().then((g) => { const n = nearest(g, x, y); if (n) setAt({ lat, lon, name: n.name, near: n }); }); ref.top?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }); };
  const top = useRef(null); ref.top = top.current;
  const picture = async () => {
    const list = [ids.snow, ids.other], [ground, logo, ...layers] = await Promise.all([loadGround(), loadLogo(), ...list.map((id) => loadLayer(fine, id))]);
    return [await pictureFile(FINE_POSTER.W, FINE_POSTER.H, async (ctx) => drawFinePoster(ctx, { watch, fine, maps: list.map((id, i) => ({ id, a: layers[i], title: titleOf(id), sub: says(id) })), ground, view: { ...now, W, H }, pin: at || pin, logo, light: t.light })), `MyWeatherUK_Snow_and_Gusts_${fileStamp(fine.updated)}.png`];
  };
  const titleOf = (id) => { const w = watch.paths.find((p) => `way_${p.id}` === id); return w ? w.name : NAMES[themeOf(id)]; };
  const slot = (k) => {
    const id = ids[k], theme = themeOf(id), list = (VIEWS[theme] || []).filter(([v]) => !simple || SIMPLE.has(v));
    return (
      <div key={k} style={{ minWidth: 0 }}>
        {two && <div style={{ display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'space-between', minHeight: 32, marginBottom: 7 }}>
          <b style={{ fontSize: 15, fontWeight: 850, color: t.ink, display: 'inline-flex', gap: 7, alignItems: 'center' }}><i style={{ width: 11, height: 11, borderRadius: 6, background: theme === 'storms' ? '#FB923C' : THEMES[theme].dot }} />{titleOf(id)}</b>
          {k === 'other' && storms && !simple && <Choice t={t} small label="Which map" value={theme} onChange={(v) => setIds((q) => ({ ...q, other: v }))} items={[['gust', NAMES.gust], ['storms', NAMES.storms]]} />}
        </div>}
        <div style={{ marginBottom: 8 }}><Choice t={t} small label={`${NAMES[theme]}: what to show`} value={id} onChange={(v) => setIds((q) => ({ ...q, [k]: v }))} items={list.length ? list : [['storms', 'Highest risk of the day']]} /></div>
        {W > 0 && now && <Map_ t={t} W={W} H={H} fine={fine} id={id} view={now} setView={put} watch={watch} pin={pin} at={at} setAt={setAt} hover={hover} setHover={setHover} home={home} onBig={() => setBig(k)} label={`${titleOf(id)}: ${says(id)}`} />}
        <Key t={t} id={id} />
        <p style={{ margin: '5px 0 0', fontSize: 12.5, lineHeight: 1.4, color: t.ink2 }}>{says(id)}</p>
        {k === 'snow' && !simple && ways.length > 1 && (
          <div style={{ marginTop: 9, display: 'flex', gap: '5px 8px', alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: t.ink3 }}>If the low goes over</span>
            <Choice t={t} small label="If the low goes over" value={id} onChange={(v) => setIds((q) => ({ ...q, snow: q.snow === v ? 'snow' : v }))} items={ways.map((p) => [`way_${p.id}`, p.short || p.name])} />
          </div>
        )}
      </div>
    );
  };
  const uk = fine.sources[0], spot = at || (pin ? { ...pin, near: null } : null);
  return (
    <section ref={top} aria-label="Snow and gusts in detail">
      <Head t={t} phone={phone} title="Snow and gusts in detail" sub={phone ? 'Press a spot for its numbers. Zoom in with + or two fingers' : 'Squares of 500 m. Drag to move, zoom with + or Ctrl and the wheel, press a spot for its numbers'} right={now && <Save t={t} quiet make={picture} />} />
      <div ref={ref}>
        {!two && width > 0 && <div style={{ marginBottom: 9 }}><Choice t={t} label="Which map" value={one} onChange={(v) => { setOne(v); if (v !== 'snow') setIds((q) => ({ ...q, other: v === themeOf(q.other) ? q.other : v })); }} items={[['snow', NAMES.snow], ['gust', NAMES.gust], ...(storms && !simple ? [['storms', NAMES.storms]] : [])]} /></div>}
        <div style={{ display: 'grid', gridTemplateColumns: two ? 'repeat(2, minmax(0, 1fr))' : 'minmax(0, 1fr)', gap: 22, alignItems: 'start' }}>{two ? [slot('snow'), slot('other')] : slot(one === 'snow' ? 'snow' : 'other')}</div>
      </div>
      {spot && <Spot t={t} phone={phone} at={spot} own={!at} onClear={() => setAt(null)} />}
      {!simple && fine.roads.length > 0 && <Roads t={t} phone={phone} fine={fine} go={go} />}
      <p style={{ margin: '12px 0 0', fontSize: 12, lineHeight: 1.45, color: t.ink2 }}>{`${fine.forecasts.snow} forecasts, ${uk.members} of them from the Met Office's 2 km ensemble (${runText(uk.first)} to ${runText(uk.run)}), with the ${fine.sources.slice(1).map((s) => s.name.replace(/^(Met Office|DWD|Météo-France) /, '')).filter((s, i, a) => a.indexOf(s) === i).join(', ')} and the global ensembles.`}</p>
      {big && size[0] > 0 && createPortal(
        <div role="dialog" aria-modal="true" aria-label={titleOf(ids[big])} style={{ position: 'fixed', inset: 0, zIndex: 4000, background: t.light ? '#D9E6F2' : '#0B1422' }}>
          <Big_ t={t} size={size} fine={fine} id={ids[big]} from={now} watch={watch} pin={pin} at={at} setAt={setAt} onClose={() => setBig(null)} title={titleOf(ids[big])} sub={says(ids[big])} />
        </div>, document.body)}
    </section>
  );
}
/* one map over the whole screen, with its key and the spot's numbers on it */
function Big_({ t, size: [W, H], fine, id, from, watch, pin, at, setAt, onClose, title, sub }) {
  const home = PLACES.south, [view, set] = useState(() => { const f = fit(W, H, home); return within({ ...from, m: Math.min(f.m, from.m) }, W, H); }), [hover, setHover] = useState(null);
  return (
    <>
      <Map_ t={t} W={W} H={H} fine={fine} id={id} view={view} setView={set} watch={watch} pin={pin} at={at} setAt={setAt} hover={hover} setHover={setHover} home={home} big onBig={onClose} label={title} />
      <div style={{ ...t.glass, position: 'absolute', left: 10, top: 'calc(10px + env(safe-area-inset-top))', width: Math.min(360, W - 78), boxSizing: 'border-box', borderRadius: t.flat ? 12 : 16, padding: '10px 13px 11px' }}>
        <b style={{ fontSize: 16, fontWeight: 850, color: t.ink }}>{title}</b>
        <span style={{ display: 'block', fontSize: 12.5, color: t.ink2, lineHeight: 1.35 }}>{sub}</span>
        <Key t={t} id={id} />
      </div>
      {at && <div style={{ ...t.glass, position: 'absolute', left: 10, right: W > 900 ? 'auto' : 10, width: W > 900 ? 760 : 'auto', bottom: 'calc(10px + env(safe-area-inset-bottom))', borderRadius: t.flat ? 12 : 18 }}><div style={{ marginTop: -14 }}><Spot t={t} phone={W < 700} at={at} own={false} onClear={() => setAt(null)} /></div></div>}
    </>
  );
}
