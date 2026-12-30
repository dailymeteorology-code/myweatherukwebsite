/* The Scenarios graphic's drawing pad (30 Dec 2026, the user: "I should have also advanced and simple drawing and other tools as well"): one scenario's map, large,
   exactly as it stands in the picture, with the tools to draw on it by mouse, pen or finger. "Simple" has what most graphics need, "Advanced" adds the fronts, the
   isobars, more areas, drawing point by point, and every mark's colour, thickness, fill and order. What is drawn lives in src/lib/scenarioMarks.js. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Copy, CopyPlus, Eraser, FlipVertical2, Hand, Lock, LockOpen, MousePointer2, Redo2, Trash2, Undo2, X, ZoomIn, ZoomOut } from 'lucide-react';
import { AREAS, boxOf, isArea, isLine, isPoint, KINDS, markAt, moved, nameOf, newId, newMark, ovalOf, shapeOf, tidy, WAYS } from '@/lib/scenarioMarks';
import { Btn, Field, Seg, Swatches } from '@/components/studio/StudioUI';
import { drawMap, drawShare, frameOf, keepOf } from './scenarioDraw';

const SIMPLE = [['Low and wind', ['path', 'low', 'high', 'arrow']], ['Areas', ['snow1', 'snow2', 'rain', 'wind']], ['On the map', ['text', 'icon']]];
const ADVANCED = [['Low and wind', ['path', 'low', 'high', 'arrow', 'jet']], ['Fronts and pressure', ['cfront', 'wfront', 'ofront', 'sfront', 'trough', 'isobar', 'line']], ['Areas', Object.keys(AREAS)], ['On the map', ['text', 'value', 'icon']]];
export const ICONS = { clear: 'Sun', partly: 'Sunny spells', cloudy: 'Cloud', lightRain: 'Light rain', heavyRain: 'Heavy rain', showers: 'Showers', sleet: 'Sleet', snow: 'Snow', heavySnow: 'Heavy snow', blizzard: 'Blizzard', freezingRain: 'Freezing rain', hail: 'Hail', thunder: 'Thunder', fog: 'Fog', hot: 'Heat' };
const COLOURS = ['#ffffff', '#d6e4ff', '#38bdf8', '#3b9cff', '#1746c8', '#2dd4bf', '#4ade80', '#ffd43b', '#ff9f43', '#ff5d5d', '#c26bff', '#ff7ac8', '#a9b4c6', '#0b1428'];
const CSS = `
.scp { display: grid; grid-template-columns: minmax(230px, 300px) minmax(0, 1fr); gap: 14px; align-items: start; }
.scp-side { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.scp-tools { display: grid; grid-template-columns: repeat(auto-fill, minmax(122px, 1fr)); gap: 5px; }
.scp-tool { display: flex; align-items: center; gap: 8px; min-height: 36px; padding: 4px 8px; border-radius: 10px; border: 1px solid var(--sg-border2); background: var(--sg-surface2); color: var(--sg-mid); font: inherit; font-size: 12px; font-weight: 650; text-align: left; line-height: 1.15; cursor: pointer; }
.scp-tool:hover { color: var(--sg-text); border-color: var(--sg-border3); }
.scp-tool[aria-pressed='true'] { color: var(--sg-text); border-color: var(--sg-accent); background: color-mix(in srgb, var(--sg-accent) 16%, transparent); }
.scp-tool svg { flex-shrink: 0; }
.scp-map { position: relative; min-width: 0; display: flex; flex-direction: column; gap: 8px; align-items: center; }
.scp-map canvas { display: block; border-radius: 14px; touch-action: none; user-select: none; -webkit-user-select: none; box-shadow: 0 14px 40px rgba(0,0,0,.35); }
.scp-bar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; width: 100%; }
.scp-list { display: flex; flex-direction: column; gap: 4px; max-height: 230px; overflow-y: auto; }
.scp-item { display: flex; align-items: center; gap: 4px; border-radius: 10px; border: 1px solid var(--sg-border); background: var(--sg-surface2); padding: 2px 4px 2px 0; }
.scp-item.is-on { border-color: var(--sg-accent); }
.scp-item > button:first-child { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; min-height: 30px; padding: 0 8px; border: 0; background: none; color: inherit; font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
.scp-item > button:first-child span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.scp-item > button:not(:first-child) { display: grid; place-items: center; width: 26px; height: 26px; border: 0; border-radius: 7px; background: none; color: var(--sg-mid); cursor: pointer; }
.scp-item > button:not(:first-child):hover { color: var(--sg-text); background: var(--sg-field); }
.scp-item svg { width: 13px; height: 13px; flex-shrink: 0; }
.scp-range { display: flex; align-items: center; gap: 8px; } .scp-range input { flex: 1; min-width: 0; } .scp-range output { width: 42px; text-align: right; font-size: 11.5px; color: var(--sg-dim); font-variant-numeric: tabular-nums; }
.scp-icons { display: flex; flex-wrap: wrap; gap: 4px; } .scp-icons button { width: 38px; height: 38px; padding: 3px; border-radius: 10px; border: 1.5px solid var(--sg-border2); background: #12264a; cursor: pointer; } .scp-icons button[aria-pressed='true'] { border-color: var(--sg-accent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--sg-accent) 40%, transparent); } .scp-icons img { width: 100%; height: 100%; display: block; }
@container (max-width: 760px) { .scp { grid-template-columns: minmax(0, 1fr); } .scp-map { order: -1; } .scp-tools { grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); } }
`;

/* a small picture of the tool */
function Sign({ t }) {
  const c = KINDS[t][1], line = { fill: 'none', stroke: c, strokeWidth: 2.6, strokeLinecap: 'round', strokeLinejoin: 'round' };
  const edge = { stroke: 'var(--sg-border3)', strokeWidth: 1 };
  if (isArea(t)) return <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M4 7c1-4 7-5 10-3s4 6 2 9-7 5-10 3-3-5-2-9z" fill={c} {...edge} /></svg>;
  if (t === 'low' || t === 'high') return <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><text x="10" y="16" textAnchor="middle" fontSize="17" fontWeight="900" fill={c}>{t === 'low' ? 'L' : 'H'}</text></svg>;
  if (t === 'text' || t === 'value') return <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><rect x="1" y="4" width="18" height="12" rx="3" fill={t === 'text' ? '#0b1428' : c} {...edge} /><text x="10" y="13.4" textAnchor="middle" fontSize="9" fontWeight="800" fill={t === 'text' ? '#fff' : '#0b1428'}>{t === 'text' ? 'Aa' : '60'}</text></svg>;
  if (t === 'icon') return <img src="/icons/wx/snow.svg" width="20" height="20" alt="" style={{ background: '#12264a', borderRadius: 6 }} />;
  const teeth = { cfront: 'M4 11l2.5-6 2.5 5zM11 9l2.5-6 2.5 5z', wfront: 'M4 11a3 3 0 0 1 5.6-1.4zM11 9a3 3 0 0 1 5.6-1.4z', ofront: 'M4 11l2.5-6 2.5 5zM11 9a3 3 0 0 1 5.6-1.4z' }[t];
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      <path d={t === 'isobar' ? 'M2 14c5-9 11-9 16 0M5 17c3-5 7-5 10 0' : 'M2 14Q9 11 17 6'} {...line} stroke={['arrow', 'line', 'path', 'isobar'].includes(t) ? 'var(--sg-text)' : c} strokeWidth={t === 'jet' ? 5 : t === 'isobar' ? 1.6 : 2.6} strokeDasharray={t === 'trough' ? '3 4' : undefined} />
      {teeth && <path d={teeth} fill={c} transform="translate(0 1.5)" />}
      {t === 'sfront' && <><path d="M4 11.5l2.5-6 2.5 5z" fill="#4f8dff" transform="translate(0 1.5)" /><path d="M11 11.5a3 3 0 0 0 5.6-2.6z" fill="#ff5151" /></>}
      {['arrow', 'path', 'jet'].includes(t) && <path d="M12 3.5L18.5 5 15 11z" fill={t === 'jet' ? c : 'var(--sg-text)'} />}
      {t === 'path' && <circle cx="3.5" cy="14" r="3" fill="#ff4651" />}
    </svg>
  );
}
function Range({ label, value, min, max, step, onChange, say }) {
  return <div><span className="sg-label">{label}</span><div className="scp-range"><input type="range" className="sg-range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} /><output>{say(value)}</output></div></div>;
}
const typing = (el) => !!el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable);
const round = (p) => p.map((v) => Math.round(v * 1e3) / 1e3);

/** { place: the scenario's place in the picture (placesOf), card, scene, grid, spec, name, share, first, level, setLevel, onMarks(marks => marks), onCopyAll(mark),
      history: { undo, redo, canUndo, canRedo } } */
export default function ScenarioPad({ place, card, scene, grid, spec, name, share, first, level, setLevel, onMarks, onCopyAll, others, history }) {
  const { w: W, h: H } = place.map, marks = useMemo(() => card.marks || [], [card.marks]), full = level === 'advanced';
  const [tool, setTool] = useState('pick'), [chosen, setChosen] = useState(null), [styles, setStyles] = useState({});
  const [method, setMethod] = useState('free'), [smooth, setSmooth] = useState(1), [zoom, setZoom] = useState(1), [off, setOff] = useState([0, 0]);
  const [live, setLive] = useState(null), [room, setRoom] = useState(0);                            // live: what is being drawn, { t, pts } in the map's units
  const host = useRef(null), canvas = useRef(null), drag = useRef(null);
  const fr = useMemo(() => frameOf(spec.view, W, H), [spec.view, W, H]), mark = marks.find((m) => m.id === chosen) || null;
  const css = Math.max(120, Math.min(room, (Math.max(420, window.innerHeight * 0.76) * W) / H)), unit = (css / W) * zoom;    // screen pixels to a unit of the map
  const way = full ? method : 'free';

  useEffect(() => { const o = new ResizeObserver(([e]) => setRoom(e.contentRect.width)); o.observe(host.current); return () => o.disconnect(); }, []);
  useEffect(() => { setChosen(null); setLive(null); drag.current = null; }, [card.id]);
  useEffect(() => { if (!full && !SIMPLE.some(([, l]) => l.includes(tool)) && !['pick', 'rub'].includes(tool)) setTool('pick'); }, [full, tool]);

  const draft = useMemo(() => (live && live.pts.length ? newMark(live.t, live.pts.map((p) => fr.back(p[0], p[1])), styles[live.t]) : null), [live, fr, styles]);
  useEffect(() => {
    const c = canvas.current;
    if (!c || !room) return undefined;
    const id = requestAnimationFrame(() => {
      const k = Math.min(3, (css * (window.devicePixelRatio || 1)) / W), cw = Math.round(W * k), ch = Math.round(H * k);
      if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
      const ctx = c.getContext('2d'), z = k * zoom;
      ctx.setTransform(z, 0, 0, z, -off[0] * z, -off[1] * z);
      const at = { map: { x: 0, y: 0, w: W, h: H } };
      drawMap(ctx, { W, H, card, scene, grid, spec, k: place.k, keep: keepOf(place, name), extra: draft && (isPoint(draft.t) || draft.pts.length > (isArea(draft.t) ? 2 : 1)) ? draft : null });
      drawShare(ctx, at, card, name, share, first);
      const s = 1 / unit;
      const dot = ([x, y], r, fill) => { ctx.beginPath(); ctx.arc(x, y, r * s, 0, 2 * Math.PI); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = '#0b1428'; ctx.lineWidth = 1.5 * s; ctx.stroke(); };
      if (live) live.pts.forEach((p) => { if (live.steps) dot(p, 4.5, '#38bdf8'); });
      if (mark) {
        const line = shapeOf(mark, fr.to), pts = mark.pts.map((p) => fr.to(p[0], p[1]));
        ctx.save(); ctx.setLineDash([6 * s, 5 * s]); ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 1.8 * s; ctx.beginPath();
        if (isPoint(mark.t)) ctx.arc(pts[0][0], pts[0][1], 30 * place.k * mark.size, 0, 2 * Math.PI); else line.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
        ctx.stroke(); ctx.restore();
        if (!isPoint(mark.t) && !mark.lock && tool === 'pick') pts.forEach((p) => dot(p, 5.5, '#ffffff'));
      }
    });
    return () => cancelAnimationFrame(id);
  }, [W, H, card, scene, grid, spec, place, name, share, first, draft, live, mark, fr, css, room, zoom, off, unit, tool]);

  const where = (e) => { const r = canvas.current.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * (W / zoom) + off[0], ((e.clientY - r.top) / r.height) * (H / zoom) + off[1]]; };
  const change = useCallback((id, to) => onMarks((l) => l.map((m) => (m.id === id ? { ...m, ...(typeof to === 'function' ? to(m) : to) } : m))), [onMarks]);
  const drop = useCallback((id) => { onMarks((l) => l.filter((m) => m.id !== id || m.lock)); }, [onMarks]);
  const add = (t, pts) => { const m = newMark(t, pts.map((p) => round(fr.back(p[0], p[1]))), styles[t]); onMarks((l) => [...l, m]); setChosen(m.id); return m; };
  const finish = () => { if (live && live.steps && live.pts.length >= (isArea(live.t) ? 3 : 2)) { add(live.t, live.pts); } setLive(null); };
  const held = (p) => { const x = Math.max(0, Math.min(W - W / zoom, p[0])), y = Math.max(0, Math.min(H - H / zoom, p[1])); return [x, y]; };
  const zoomTo = (z) => { const n = Math.max(1, Math.min(6, z)), mid = [off[0] + W / zoom / 2, off[1] + H / zoom / 2]; setZoom(n); setOff([Math.max(0, Math.min(W - W / n, mid[0] - W / n / 2)), Math.max(0, Math.min(H - H / n, mid[1] - H / n / 2))]); if (n === 1 && tool === 'hand') setTool('pick'); };

  const rub = (p) => { const m = markAt(marks, p, fr.to, place.k, 10 / unit); if (m && !m.lock) { drop(m.id); if (m.id === chosen) setChosen(null); } };
  const down = (e) => {
    if (e.button > 0 || (drag.current && e.pointerId !== drag.current.by)) return;
    e.preventDefault(); canvas.current.setPointerCapture?.(e.pointerId); document.activeElement?.blur?.();
    const p = where(e), start = { by: e.pointerId, from: p, last: p };
    if (tool === 'hand') { drag.current = { ...start, do: 'hand', off, x: e.clientX, y: e.clientY }; return; }
    if (tool === 'rub') { drag.current = { ...start, do: 'rub' }; rub(p); return; }
    if (tool === 'pick') {
      const near = (e.pointerType === 'mouse' ? 10 : 20) / unit;
      if (mark && !mark.lock && !isPoint(mark.t)) {
        const i = mark.pts.findIndex((q) => { const [x, y] = fr.to(q[0], q[1]); return Math.hypot(x - p[0], y - p[1]) < near; });
        if (i >= 0) { drag.current = { ...start, do: 'point', i }; return; }
      }
      const m = markAt(marks, p, fr.to, place.k, near);
      setChosen(m ? m.id : null);
      if (m && !m.lock) drag.current = { ...start, do: 'move', id: m.id, was: m };
      return;
    }
    if (isPoint(tool)) { add(tool, [p]); setTool('pick'); return; }
    if (way === 'steps') {
      const pts = live?.steps ? live.pts : [], s = 12 / unit;
      if (pts.length > 2 && isArea(tool) && Math.hypot(pts[0][0] - p[0], pts[0][1] - p[1]) < s) { finish(); return; }
      if (pts.length && Math.hypot(pts[pts.length - 1][0] - p[0], pts[pts.length - 1][1] - p[1]) < s * 0.6) { if (pts.length > 1) finish(); return; }
      setLive({ t: tool, pts: [...pts, p], steps: true });
      return;
    }
    drag.current = { ...start, do: 'draw', pts: [p] }; setLive({ t: tool, pts: [p] }); setChosen(null);
  };
  const move = (e) => {
    const d = drag.current;
    if (!d || d.by !== e.pointerId) return;
    const p = where(e);
    if (d.do === 'hand') { const r = canvas.current.getBoundingClientRect(), z = W / zoom / r.width; setOff(held([d.off[0] - (e.clientX - d.x) * z, d.off[1] - (e.clientY - d.y) * z])); return; }
    if (d.do === 'rub') { rub(p); return; }
    if (d.do === 'point') { change(chosen, (m) => ({ pts: m.pts.map((q, i) => (i === d.i ? round(fr.back(p[0], p[1])) : q)) })); return; }
    if (d.do === 'move') { if (!d.on && Math.hypot(p[0] - d.from[0], p[1] - d.from[1]) * unit < 4) return; d.on = true; change(d.id, { pts: moved(d.was, p[0] - d.from[0], p[1] - d.from[1], fr.to, fr.back).pts.map(round) }); return; }
    const box = isArea(tool) && way === 'oval' ? ovalOf(d.from, p) : isArea(tool) && way === 'box' ? boxOf(d.from, p) : null;
    if (box) d.pts = box; else if (Math.hypot(p[0] - d.last[0], p[1] - d.last[1]) * unit > 2) { d.pts = [...d.pts, p]; d.last = p; } else return;
    setLive({ t: tool, pts: d.pts });
  };
  const up = (e) => {
    const d = drag.current;
    if (!d || d.by !== e.pointerId) return;
    drag.current = null;
    if (d.do !== 'draw') return;
    setLive(null);
    const xs = d.pts.map((p) => p[0]), ys = d.pts.map((p) => p[1]), wide = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * unit;
    if (e.type === 'pointercancel' || wide < 12) return;                                                                   // a tap, not a stroke
    const pts = way === 'oval' || way === 'box' ? d.pts : tidy(d.pts, { closed: isArea(tool), level: full ? smooth : 1 });
    if (pts.length >= (isArea(tool) ? 3 : 2)) add(tool, pts);
  };
  /* two clicks on a point take it out; two clicks on the line put one in */
  const twice = (e) => {
    if (way === 'steps' && live) { finish(); return; }
    if (tool !== 'pick' || !mark || mark.lock || isPoint(mark.t)) return;
    const p = where(e), near = 11 / unit, pts = mark.pts.map((q) => fr.to(q[0], q[1])), i = pts.findIndex((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < near);
    if (i >= 0) { if (pts.length > (isArea(mark.t) ? 3 : 2)) change(mark.id, { pts: mark.pts.filter((_, n) => n !== i) }); return; }
    const n = pts.length, ends = isArea(mark.t) ? n : n - 1;
    let best = -1, least = Infinity;
    for (let j = 0; j < ends; j += 1) { const a = pts[j], b = pts[(j + 1) % n], more = Math.hypot(a[0] - p[0], a[1] - p[1]) + Math.hypot(b[0] - p[0], b[1] - p[1]) - Math.hypot(a[0] - b[0], a[1] - b[1]); if (more < least) { least = more; best = j; } }
    if (best >= 0) change(mark.id, { pts: [...mark.pts.slice(0, best + 1), round(fr.back(p[0], p[1])), ...mark.pts.slice(best + 1)] });
  };
  const copyOf = (m) => { const c = { ...moved(m, 22, 22, fr.to, fr.back), id: newId(), lock: false }; onMarks((l) => [...l, c]); setChosen(c.id); };
  const order = (id, by) => onMarks((l) => { const i = l.findIndex((m) => m.id === id), j = i + by; if (i < 0 || j < 0 || j >= l.length) return l; const n = [...l]; [n[i], n[j]] = [n[j], n[i]]; return n; });

  const keys = useRef(null);
  keys.current = (e) => {
    if (typing(document.activeElement) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') { if (live) { setLive(null); drag.current = null; } else if (mark) setChosen(null); else setTool('pick'); } else if (e.key === 'Enter' && live?.steps) finish();
    else if ((e.key === 'Delete' || e.key === 'Backspace') && live?.steps) setLive(live.pts.length > 1 ? { ...live, pts: live.pts.slice(0, -1) } : null);
    else if ((e.key === 'Delete' || e.key === 'Backspace') && mark) { drop(mark.id); setChosen(null); } else if (e.key.startsWith('Arrow') && mark && !mark.lock) {
      const s = e.shiftKey ? 12 : 2, [x, y] = { ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, -s], ArrowDown: [0, s] }[e.key] || [0, 0]; change(mark.id, (m) => ({ pts: moved(m, x, y, fr.to, fr.back).pts }));
    } else return;
    e.preventDefault();
  };
  useEffect(() => { const f = (e) => keys.current(e); window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f); }, []);

  /* what the fields under "How it looks" change: the mark that is chosen, or else what the tool will draw next */
  const kind = mark ? mark.t : KINDS[tool] ? tool : null, look = mark || (kind ? newMark(kind, [], styles[kind]) : null);
  const set = (patch) => { if (mark) change(mark.id, patch); else setStyles((s) => ({ ...s, [kind]: { ...s[kind], ...patch } })); };
  const pick = (t) => { setLive(null); setTool(t); if (t !== 'pick') setChosen(null); };
  const hint = tool === 'hand' ? 'Drag the map to move it.' : tool === 'rub' ? 'Click or rub over what should go.' : tool === 'pick' ? (mark ? (isPoint(mark.t) ? 'Drag it to move it. Delete takes it away.' : 'Drag it, or a white point of it. Two clicks put a point in or take one out.') : marks.length ? 'Click something you drew to move or change it.' : 'Choose a tool, then draw on the map.')
    : isPoint(tool) ? 'Click where it should stand.' : way === 'steps' ? `Click point by point. ${isArea(tool) ? 'Click the first point' : 'Click the last point again'} or press Finish to end.` : isArea(tool) ? (way === 'free' ? 'Draw round the area in one go.' : 'Drag from corner to corner.') : 'Draw the line in one go, from where it starts to where it goes.';

  return (
    <div className="scp">
      <style>{CSS}</style>
      <div className="scp-side">
        <Seg value={level} onChange={setLevel} options={[['simple', 'Simple tools'], ['advanced', 'Advanced tools']]} />
        <div className="scp-tools">
          <button type="button" className="scp-tool" aria-pressed={tool === 'pick'} onClick={() => pick('pick')}><MousePointer2 size={18} />Move and change</button>
          <button type="button" className="scp-tool" aria-pressed={tool === 'rub'} onClick={() => pick('rub')}><Eraser size={18} />Rubber</button>
        </div>
        {(full ? ADVANCED : SIMPLE).map(([title, list]) => (
          <div key={title}><span className="sg-label">{title}</span>
            <div className="scp-tools">{list.map((t) => <button key={t} type="button" className="scp-tool" aria-pressed={tool === t} onClick={() => pick(t)}><Sign t={t} />{KINDS[t][0]}</button>)}</div>
          </div>
        ))}
        {tool === 'path' && (
          <Field label="Or a ready-made path"><select className="sg-input" value="" onChange={(e) => { const w = WAYS[Number(e.target.value)]; if (w) { const m = newMark('path', w[1], styles.path); onMarks((l) => [...l, m]); setChosen(m.id); setTool('pick'); } }}>
            <option value="">Choose one…</option>{WAYS.map(([n], i) => <option key={n} value={i}>{n}</option>)}</select></Field>
        )}
        {full && kind && !isPoint(kind) && !mark && (
          <div className="sg-panel">
            <div><span className="sg-label">How to draw</span><Seg value={way} onChange={(v) => { setLive(null); setMethod(v); }} options={[['free', 'Freehand'], ['steps', 'Point by point'], ...(isArea(kind) ? [['oval', 'Oval'], ['box', 'Box']] : [])]} /></div>
            {way === 'free' && <div><span className="sg-label">Smoothing</span><Seg value={smooth} onChange={setSmooth} options={[[0, 'As drawn'], [1, 'Smooth'], [2, 'Very smooth']]} /></div>}
          </div>
        )}
        {look && (mark || full) && (
          <div className="sg-panel">
            <div className="sg-row"><b style={{ flex: 1, fontSize: 13 }}>{KINDS[kind][0]}{mark ? '' : ': the next one'}</b>{mark && <Btn sm icon={X} aria-label="Leave it" onClick={() => setChosen(null)} />}</div>
            {kind === 'path' && <div className="sg-grid2"><Field label="Time where it starts"><input className="sg-input" value={look.from || ''} maxLength={24} placeholder="Thu 18:00" onChange={(e) => set({ from: e.target.value })} /></Field><Field label="Time further on"><input className="sg-input" value={look.to || ''} maxLength={24} placeholder="Fri 12:00" onChange={(e) => set({ to: e.target.value })} /></Field></div>}
            {mark && kind !== 'path' && <Field label={kind === 'text' || kind === 'value' ? 'Words' : isPoint(kind) ? 'Words under it' : 'Words on it'}><textarea className="sg-input" rows={kind === 'text' ? 2 : 1} value={mark.text || ''} maxLength={90} placeholder={kind === 'low' ? '979 hPa' : kind === 'isobar' ? '1000' : ''} onChange={(e) => set({ text: e.target.value })} /></Field>}
            {kind === 'icon' && <div className="scp-icons">{Object.entries(ICONS).map(([id, n]) => <button key={id} type="button" title={n} aria-label={n} aria-pressed={look.icon === id} onClick={() => set({ icon: id })}><img src={`/icons/wx/${id}.svg`} alt="" /></button>)}</div>}
            {(isPoint(kind) || look.text) && kind !== 'path' && <Range label="Size" value={look.size} min={0.5} max={2.5} step={0.1} onChange={(v) => set({ size: v })} say={(v) => `${Math.round(v * 100)}%`} />}
            {kind === 'path' && <Range label="How sure of the path" value={90 - (look.band === undefined ? 34 : look.band)} min={0} max={90} step={2} onChange={(v) => set({ band: 90 - v })} say={(v) => (v > 84 ? 'Sure' : v > 40 ? 'Fairly' : 'Unsure')} />}
            {full && kind === 'path' && <Range label="Where the second L stands" value={look.at === undefined ? 0.6 : look.at} min={0.1} max={0.95} step={0.05} onChange={(v) => set({ at: v })} say={(v) => `${Math.round(v * 100)}%`} />}
            {full && !['low', 'high', 'icon', 'sfront'].includes(kind) && <div><span className="sg-label">Colour</span><Swatches colors={COLOURS} value={look.c} onChange={(c) => set({ c })} custom /></div>}
            {full && isArea(kind) && <div><span className="sg-label">Fill</span><Seg value={look.fill} onChange={(v) => set({ fill: v })} options={[['solid', 'Solid'], ['soft', 'Soft edge'], ['hatch', 'Hatched']]} /></div>}
            {full && kind === 'text' && <div><span className="sg-label">Behind the words</span><Seg value={look.fill || 'plate'} onChange={(v) => set({ fill: v })} options={[['plate', 'Dark plate'], ['none', 'Nothing']]} /></div>}
            {full && <Range label="How strong" value={look.o} min={0.1} max={1} step={0.05} onChange={(v) => set({ o: v })} say={(v) => `${Math.round(v * 100)}%`} />}
            {full && !isPoint(kind) && <Range label="Thickness" value={look.w} min={0.4} max={3} step={0.1} onChange={(v) => set({ w: v })} say={(v) => `${Math.round(v * 100)}%`} />}
            <div className="sg-row">
              {kind.endsWith('front') && <Btn sm icon={FlipVertical2} on={!!look.flip} onClick={() => set({ flip: !look.flip })}>Other side</Btn>}
              {full && !isPoint(kind) && kind !== 'trough' && kind !== 'jet' && !kind.endsWith('front') && <Btn sm on={!!look.dash} onClick={() => set({ dash: !look.dash })}>Dashed</Btn>}
              {full && !isPoint(kind) && <Btn sm on={!!look.sharp} onClick={() => set({ sharp: !look.sharp })}>Straight edges</Btn>}
              {isArea(kind) && <Btn sm on={!!look.sea} onClick={() => set({ sea: !look.sea })}>Over the sea too</Btn>}
              {full && isLine(kind) && mark && <Btn sm onClick={() => set({ pts: [...mark.pts].reverse() })}>Turn round</Btn>}
              {mark && <Btn sm icon={Copy} onClick={() => copyOf(mark)}>Copy</Btn>}
              {mark && others > 0 && <Btn sm icon={CopyPlus} onClick={() => onCopyAll(mark)}>On every scenario</Btn>}
              {mark && <Btn sm danger icon={Trash2} disabled={mark.lock} onClick={() => { drop(mark.id); setChosen(null); }}>Delete</Btn>}
            </div>
            {full && !isPoint(kind) && kind !== 'line' && (
              <div className="sg-grid2"><Field label="Name in the key"><input className="sg-input" value={look.name || ''} maxLength={28} placeholder={KINDS[kind][0]} onChange={(e) => set({ name: e.target.value })} /></Field>
                <div><span className="sg-label">Key</span><Btn sm on={!look.noKey} onClick={() => set({ noKey: !look.noKey })}>{look.noKey ? 'Not in the key' : 'In the key'}</Btn></div></div>
            )}
          </div>
        )}
        {full && marks.length > 0 && (
          <div><span className="sg-label">Drawn on this map, the topmost first</span>
            <div className="scp-list">{[...marks].reverse().map((m) => (
              <div key={m.id} className={`scp-item${m.id === chosen ? ' is-on' : ''}`}>
                <button type="button" onClick={() => { setTool('pick'); setLive(null); setChosen(m.id); }}><Sign t={m.t} /><span>{m.text && (m.t === 'text' || m.t === 'value') ? m.text : nameOf(m)}</span></button>
                <button type="button" title="Forward" aria-label="Forward" onClick={() => order(m.id, 1)}><ArrowUp /></button>
                <button type="button" title="Back" aria-label="Back" onClick={() => order(m.id, -1)}><ArrowDown /></button>
                <button type="button" title={m.lock ? 'Let it be changed' : 'Hold it fast'} aria-label={m.lock ? 'Let it be changed' : 'Hold it fast'} aria-pressed={!!m.lock} onClick={() => change(m.id, { lock: !m.lock })}>{m.lock ? <Lock /> : <LockOpen />}</button>
                <button type="button" title="Delete" aria-label="Delete" onClick={() => { drop(m.id); if (chosen === m.id && !m.lock) setChosen(null); }}><Trash2 /></button>
              </div>
            ))}</div>
          </div>
        )}
      </div>
      <div className="scp-map" ref={host}>
        <div className="scp-bar">
          <Btn icon={Undo2} disabled={!history.canUndo} onClick={history.undo}>Undo</Btn>
          <Btn icon={Redo2} disabled={!history.canRedo} onClick={history.redo}>Redo</Btn>
          <Btn icon={Trash2} disabled={!marks.length} onClick={() => { onMarks((l) => l.filter((m) => m.lock)); setChosen(null); setLive(null); }}>Clear</Btn>
          {live?.steps && <Btn primary disabled={live.pts.length < (isArea(live.t) ? 3 : 2)} onClick={finish}>Finish</Btn>}
          <span className="sg-grow" />
          <Btn icon={ZoomOut} aria-label="Smaller" title="Smaller" disabled={zoom <= 1} onClick={() => zoomTo(zoom / 1.5)} />
          <Btn icon={ZoomIn} aria-label="Larger" title="Larger" disabled={zoom >= 6} onClick={() => zoomTo(zoom * 1.5)} />
          {zoom > 1 && <Btn icon={Hand} on={tool === 'hand'} aria-label="Move the map" title="Move the map" onClick={() => pick(tool === 'hand' ? 'pick' : 'hand')} />}
        </div>
        <canvas ref={canvas} style={{ width: css, height: (css * H) / W, cursor: tool === 'pick' ? 'default' : tool === 'hand' ? 'grab' : 'crosshair' }} role="img" aria-label="The map to draw on"
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={twice} onContextMenu={(e) => e.preventDefault()} />
        <p className="sg-note" role="status" style={{ width: '100%', textAlign: 'center' }}>{hint}</p>
      </div>
    </div>
  );
}
