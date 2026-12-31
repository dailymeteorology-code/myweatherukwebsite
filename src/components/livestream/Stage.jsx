/* The stream's picture (30 Dec 2026): 1920 by 1080, made smaller or larger to fit its window. Scenes lie under the theme's border, the overlays over both, and
   the weather that takes it from one scene to the next over everything. The control panel's window, an iPad's and this one all show the same show. */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import LiveMap, { MAPS } from './LiveMap';
import Overlays, { WARN_ICON, midnight, useLeft } from './Overlays';
import { Backdrop, Edge } from './Theme';
import { Shape, Shapes, under } from './Draw';
import WxIcon from '@/components/location/WxIcon';
import Read from './Read';
import { useWarnings } from '@/hooks/useWarnings';
import { rankOf, spanWords } from '@/lib/warningRules';
import { wanted, warnKey } from './air';
import { useAway } from './away';
import { useRoom } from './room';
import { H, TRANSITIONS, W, layoutOf, newId, showsIn, sitePath } from './model';
import { painter, sway } from './transitions';
import { moving } from './glide';
import './live.css';
import Music from './Player';

/* ── what stands in a slot ── */
const Note = ({ icon, children }) => <div className="ls-note"><img src="/logo.png" alt="" /><p>{children}</p>{icon}</div>;

function Camera({ stream, cam = {}, wait, tall, sound, onReady }) {
  const v = useRef(null), b = useRef(null), [shape, setShape] = useState(null), done = useRef(onReady); done.current = onReady;
  useEffect(() => {
    if (!stream) return undefined;
    const e = v.current; let alive = true;
    for (const x of [e, b.current]) if (x && x.srcObject !== stream) { x.srcObject = stream; x.play().catch(() => {}); }
    const size = () => { if (alive && e.videoWidth) { setShape(e.videoWidth / e.videoHeight); done.current?.(); } };
    e.addEventListener('resize', size); e.addEventListener('loadeddata', size); size();
    return () => { alive = false; e.removeEventListener('resize', size); e.removeEventListener('loadeddata', size); };
  }, [stream]);
  /* the sound may only be on once this window has been touched: it is tried again at each press */
  useEffect(() => { const e = v.current; if (!e) return undefined; e.muted = !sound; e.volume = Math.max(0, Math.min(1, cam.volume ?? 1)); if (!sound) return undefined; const go = () => e.play().catch(() => { e.muted = true; e.play().catch(() => {}); }); go(); const again = () => { e.muted = false; go(); }; window.addEventListener('pointerdown', again); return () => window.removeEventListener('pointerdown', again); }, [sound, cam.volume, stream]);
  const turn = cam.turn || 0, side = turn % 180 !== 0, ratio = shape ? (side ? 1 / shape : shape) : 1.78, whole = cam.fit === 'whole' || (cam.fit !== 'fill' && !tall && ratio < 1);
  const box = useRef(null), [dim, setDim] = useState([16, 9]);
  useEffect(() => { const ro = new ResizeObserver(() => box.current && setDim([box.current.offsetWidth, box.current.offsetHeight])); ro.observe(box.current); return () => ro.disconnect(); }, []);
  const size = side ? { width: dim[1], height: dim[0], left: (dim[0] - dim[1]) / 2, top: (dim[1] - dim[0]) / 2 } : { width: dim[0], height: dim[1], left: 0, top: 0 };
  return (<div className="ls-cam" ref={box}>
    {whole && <video ref={(e) => { b.current = e; if (e && stream && e.srcObject !== stream) { e.srcObject = stream; e.play().catch(() => {}); } }} muted playsInline autoPlay className="soft" />}
    <video ref={v} muted playsInline autoPlay style={{ ...size, objectFit: whole ? 'contain' : 'cover', transform: `rotate(${turn}deg) scale(${(cam.mirror ? -1 : 1) * (cam.zoom || 1)},${cam.zoom || 1})`, visibility: stream ? 'visible' : 'hidden' }} />
    {!stream && <Note>{wait}</Note>}
  </div>);
}

/* a page of the website: at the width of a computer or of a phone, made to fit; where it is gone and how far it is scrolled is the show's, so that every window has it */
const BARE = '.sticky.top-0[class~="md:block"],header.sticky[class~="md:hidden"],.app-tabbar,.atb,[data-app-tabbar]{display:none!important}html,body *{scrollbar-width:none}';
/* what scrolls: the page itself or, on a page that fills the window, the largest part of it that does */
const scroller = (w) => {
  const d = w.document, whole = d.scrollingElement || d.documentElement; if (whole.scrollHeight > w.innerHeight + 40) return whole;
  let best = null, size = w.innerWidth * w.innerHeight * 0.3;
  for (const e of d.querySelectorAll('main,div,section')) { if (e.scrollHeight <= e.clientHeight + 40 || e.clientWidth * e.clientHeight <= size) continue; if (/auto|scroll/.test(w.getComputedStyle(e).overflowY)) { best = e; size = e.clientWidth * e.clientHeight; } }
  return best || whole;
};
function Page({ slot, at, set, canMove, onReady }) {
  const box = useRef(null), fr = useRef(null), [dim, setDim] = useState(null), said = useRef(null), first = useRef(slot.path || '/'), held = useRef(0);
  useEffect(() => { const ro = new ResizeObserver(() => box.current && setDim([box.current.offsetWidth, box.current.offsetHeight])); ro.observe(box.current); return () => ro.disconnect(); }, []);
  const wide = slot.width === 'phone' ? 430 : slot.width === 'near' ? 1120 : slot.width === 'far' ? 1760 : dim && dim[0] < 720 ? 430 : 1440, k = dim ? dim[0] / wide : 1;
  const where = () => { const w = fr.current?.contentWindow; try { return w && w.location.origin === window.location.origin ? w : null; } catch { return null; } };
  const dress = () => { const w = where(); if (!w?.document?.head) return; let s = w.document.getElementById('ls-bare'); if (slot.menu) s?.remove(); else if (!s) { s = w.document.createElement('style'); s.id = 'ls-bare'; s.textContent = BARE; w.document.head.append(s); } };
  useEffect(() => { dress(); }); // eslint-disable-line react-hooks/exhaustive-deps
  /* the panel opened another page, or another window followed a link */
  useEffect(() => { const w = where(); if (!w || !slot.path || said.current === slot.path) return; said.current = slot.path; if (w.location.pathname + w.location.search + w.location.hash !== slot.path) { held.current = Date.now() + 1500; w.location.assign(slot.path); } }, [slot.path]);
  useEffect(() => { const w = where(); if (!w || slot.y == null) return; const e = scroller(w), y = (slot.y / 100) * Math.max(1, e.scrollHeight - e.clientHeight); if (Math.abs(e.scrollTop - y) > 6) { held.current = Date.now() + 900; e.scrollTo({ top: y, behavior: 'smooth' }); } }, [slot.y]);
  useEffect(() => {
    if (!canMove) return undefined;
    const t = setInterval(() => {
      const w = where(); if (!w || Date.now() < held.current || w.document.readyState === 'loading') return;
      dress();
      const p = w.location.pathname + w.location.search + w.location.hash, e = scroller(w), y = +Math.max(0, Math.min(100, (e.scrollTop / Math.max(1, e.scrollHeight - e.clientHeight)) * 100)).toFixed(1), ops = [];
      if (/^\/livestream/i.test(p)) { w.history.back(); return; }
      if (p !== 'blank' && p !== slot.path) { said.current = p; ops.push([[...at, 'path'], p]); }
      if (Math.abs(y - (slot.y || 0)) > 0.4) ops.push([[...at, 'y'], y]);
      if (ops.length) set(ops);
    }, 450);
    return () => clearInterval(t);
  });
  return (<div className="ls-page" ref={box}>{dim && <iframe ref={fr} title="Website" name="mwuk-on-air" src={first.current} style={{ width: wide, height: dim[1] / k, transform: `scale(${k})` }} onLoad={() => { dress(); setTimeout(() => onReady?.(), 700); }} />}</div>);
}

/* this computer's own screen or camera: only the window it was chosen in has it */
const own = { screen: null, webcam: null }, ownSubs = new Set();
const keepOwn = (k, s) => { own[k]?.getTracks().forEach((t) => t.stop()); own[k] = s; if (s) s.getVideoTracks()[0]?.addEventListener('ended', () => { if (own[k] === s) keepOwn(k, null); }); ownSubs.forEach((f) => f()); };
function Own({ kind, canMove, cam, tall, onReady }) {
  const s = useSyncExternalStore((f) => { ownSubs.add(f); return () => ownSubs.delete(f); }, () => own[kind]), [no, setNo] = useState(null);
  const pick = async () => { setNo(null); try { keepOwn(kind, kind === 'screen' ? await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: true }) : await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 } } })); } catch (e) { setNo(e?.name === 'NotAllowedError' ? 'Not allowed. Press again and choose Allow.' : 'It could not be opened.'); } };
  useEffect(() => { if (!s) onReady?.(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (s) return <Camera stream={s} cam={kind === 'screen' ? { fit: 'whole' } : cam} tall={tall} onReady={onReady} />;
  return <Note icon={canMove ? <button type="button" className="ls-pick" onClick={pick}>{kind === 'screen' ? 'Choose the window or screen' : "Turn on this computer's camera"}</button> : null}>{no || (kind === 'screen' ? "This computer's screen" : "This computer's camera")}</Note>;
}
function Title({ slot }) { return <div className="ls-title"><img src="/logo.png" alt="MyWeatherUK" /><h1>{slot.title || 'MyWeatherUK'}</h1>{slot.text && <p>{slot.text}</p>}</div>; }
function Count({ slot }) { const left = useLeft(slot.to || midnight()); return <div className="ls-title count"><p>{slot.title || 'Starting in'}</p>{left && (left.over ? <h1>{slot.text || 'Here we go'}</h1> : <h1 className="num">{left.days > 0 && <>{left.days}<small>{left.days === 1 ? 'day' : 'days'}</small></>}{left.text}</h1>)}</div>; }
function Warned({ show, set, canMove }) {
  const { mergedActive, mergedUpcoming } = useWarnings({ poll: 120e3 }), all = wanted([...mergedActive, ...mergedUpcoming], show.warn).slice(0, 6);
  return <div className="ls-warned"><h2>Weather warnings</h2>{all.length ? all.map((w) => <div key={warnKey(w)} className={`r${rankOf(w)}`} role={canMove ? 'button' : undefined} data-press={canMove ? '1' : undefined} onClick={canMove ? () => set(['read'], warnKey(w)) : undefined}><span className="ls-badge"><WxIcon cond={WARN_ICON(w.type)} size={58} /></span><p><b>{w.severity} · {w.type}</b><em>{spanWords(w)}</em></p></div>) : <p className="none">{show.warn ? 'No warnings to show' : 'No weather warnings in force'}</p>}</div>;
}

const Slot = React.memo(function Slot({ slot, i, scene, show, set, canMove, cams, nth, tall, sound, ready }) {
  const type = slot?.type || 'none', at = useMemo(() => ['scenes', scene, 'slots', String(i)], [scene, i]);
  useEffect(() => { if (['title', 'countdown', 'warnings', 'none', 'picture'].includes(type)) ready?.(i); }, [type]); // eslint-disable-line react-hooks/exhaustive-deps
  const ok = useCallback(() => ready?.(i), [ready, i]);
  if (type === 'camera') { const list = Object.keys(cams).sort(), d = slot.device || list[nth % Math.max(1, list.length)], c = cams[d]; return <Camera stream={c?.stream} cam={show.cams?.[d]} tall={tall} sound={sound && !!show.cams?.[d]?.sound} onReady={ok} wait={slot.device ? `Waiting for ${show.cams?.[d]?.name || 'the camera'}` : 'Waiting for a camera'} />; }
  if (type === 'page') return <Page slot={slot} at={at} set={set} canMove={canMove} onReady={ok} />;
  if (type === 'radar' || type === 'storm') return <LiveMap what={type} show={show} set={set} canMove={canMove} onReady={ok} />;
  if (type === 'screen' || type === 'webcam') return <Own kind={type} canMove={canMove} cam={slot} tall={tall} onReady={ok} />;
  if (type === 'picture') return slot.url ? <img className="ls-still" src={slot.url} alt="" style={{ objectFit: slot.fit === 'whole' ? 'contain' : 'cover' }} /> : <Note>No picture chosen yet</Note>;
  if (type === 'title') return <Title slot={slot} />;
  if (type === 'countdown') return <Count slot={slot} />;
  if (type === 'warnings') return <Warned show={show} set={set} canMove={canMove} />;
  return null;
});

function Scene({ id, show, set, canMove, cams, live, inner, onReady }) {
  const s = show.scenes?.[id], lay = layoutOf(s?.layout), n = lay.slots.length, waits = useRef(new Set()), done = useRef(false), told = useRef(onReady); told.current = onReady;
  const ready = useCallback((i) => { waits.current.add(i); if (!done.current && waits.current.size >= n) { done.current = true; told.current?.(id); } }, [id, n]);
  if (!s) return null;
  const G = n > 1 && !lay.over ? 14 : 0; let cam = 0;
  return lay.slots.map(([x, y, w, h], i) => {
    const slot = s.slots?.[i], k = i, nth = slot?.type === 'camera' && !slot.device ? cam++ : 0; // eslint-disable-line no-plusplus
    const l = x > 0 ? G / 2 : 0, t = y > 0 ? G / 2 : 0, r = x + w < 99.9 ? G / 2 : 0, b = y + h < 99.9 ? G / 2 : 0;
    const pw = (inner[0] * w) / 100, ph = (inner[1] * h) / 100, small = lay.over && i > 0 && !lay.clip;
    return (<div key={`${i}${slot?.type || ''}`} className={`ls-slot${small ? ' small' : ''}${lay.round?.includes(i) ? ' round' : ''}${n > 1 && !lay.over ? ' tile' : ''}`} style={{ left: `calc(${x}% + ${l}px)`, top: `calc(${y}% + ${t}px)`, width: `calc(${w}% - ${l + r}px)`, height: `calc(${h}% - ${t + b}px)`, clipPath: lay.clip?.[i], zIndex: i }}>
      <Slot slot={slot} i={k} scene={id} show={show} set={set} canMove={canMove} cams={cams} nth={nth} tall={ph > pw} sound={live} ready={ready} /></div>);
  });
}

/* ── drawing with the pen that the panel has picked ── */
function Pen({ show, set, k, root }) {
  const tool = show.tool, now = useRef(null), [mine, setMine] = useState(null), [area, setArea] = useState(null), [typing, setTyping] = useState(null), space = useRef(null);
  useEffect(() => { setArea(null); setTyping(null); }, [tool?.k]);
  const spot = (e) => { const r = root.current.getBoundingClientRect(); return [(e.clientX - r.left) / k, (e.clientY - r.top) / k]; };
  /* the map under the pen, if there is one that can be seen: the shape is fixed to the ground there */
  const find = (e) => { let best = null; for (const m of MAPS) { const r = m.el.getBoundingClientRect(), s = m.el.closest('.ls-scene'); if (s?.dataset.on === '1' && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom && (!best || r.width < best.r.width)) best = { m, r }; } if (!best) return { on: 'screen', from: (x) => { const [a, b] = spot(x); return [+((a / W) * 100).toFixed(2), +((b / H) * 100).toFixed(2)]; }, to: (p) => [(p[0] / 100) * W, (p[1] / 100) * H], off: [0, 0] };
    const { m } = best, off = () => { const q = m.el.getBoundingClientRect(), z = root.current.getBoundingClientRect(); return [(q.left - z.left) / k, (q.top - z.top) / k]; }, s = best.r.width / m.el.offsetWidth;
    return { on: 'map', from: (x) => { const q = m.el.getBoundingClientRect(), l = m.map.containerPointToLatLng([(x.clientX - q.left) / s, (x.clientY - q.top) / s]); return [+l.lat.toFixed(4), +l.lng.toFixed(4)]; }, to: (p) => { const q = m.map.latLngToContainerPoint([p[0], p[1]]), o = off(), z = s / k; return [q.x * z + o[0], q.y * z + o[1]]; } }; };
  const put = (o) => set(['draw', space.current.on, newId('d')], { ...o, by: Date.now() });
  const style = () => ({ k: tool.k, c: tool.c || '#ffffff', w: tool.w || 6 });
  const down = (e) => {
    if (e.button || !tool?.k) return;
    e.preventDefault(); e.currentTarget.setPointerCapture?.(e.pointerId);
    if (tool.k === 'rubber') { now.current = { rub: true }; rub(e); return; }
    if (tool.k === 'pointer') { now.current = { point: true }; aim(e); return; }
    if (tool.k === 'area') { if (!area) { space.current = find(e); setArea([space.current.from(e)]); return; } const p = space.current.to(area[0]), q = spot(e); if (area.length > 2 && Math.hypot(p[0] - q[0], p[1] - q[1]) < 34) { put({ ...style(), pts: area, done: true }); setArea(null); } else setArea([...area, space.current.from(e)]); return; }
    space.current = find(e);
    if (tool.k === 'mark') { put({ ...style(), m: tool.m || 'L', pts: [space.current.from(e)] }); return; }
    if (tool.k === 'words') { setTyping({ p: space.current.from(e), at: spot(e) }); return; }
    now.current = { pts: [space.current.from(e)], last: spot(e) }; setMine({ ...style(), pts: now.current.pts });
  };
  const rub = (e) => { const s = find(e), q = spot(e); for (const on of s.on === 'map' ? ['map', 'screen'] : ['screen']) { const all = show.draw?.[on], to = on === 'map' ? s.to : (p) => [(p[0] / 100) * W, (p[1] / 100) * H], id = under(all, to, q); if (id) { set(['draw', on, id], null); return; } } };
  const lastAim = useRef(0);
  const aim = (e) => { const t = performance.now(); if (t - lastAim.current < 35) return; lastAim.current = t; const [x, y] = spot(e); set(['aim'], { x: +x.toFixed(0), y: +y.toFixed(0), t: Date.now() }); };
  const move = (e) => {
    const g = now.current; if (!g) return; if (g.rub) { rub(e); return; } if (g.point) { aim(e); return; }
    const q = spot(e), p = space.current.from(e); if (['line', 'circle', 'box'].includes(tool.k)) g.pts = [g.pts[0], p]; else if (Math.hypot(q[0] - g.last[0], q[1] - g.last[1]) > 9 && g.pts.length < 600) { g.pts = [...g.pts, p]; g.last = q; } else return;
    setMine({ ...style(), pts: g.pts });
  };
  const up = () => { const g = now.current; now.current = null; if (g?.point) { set(['aim'], null); return; } if (g?.pts && (g.pts.length > 1 || tool.k === 'pen')) put({ ...style(), pts: g.pts }); setMine(null); };
  if (!tool?.k) return null;
  return (<>
    <svg className={`ls-pen t-${tool.k}`} viewBox={`0 0 ${W} ${H}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={() => { if (area?.length > 2) { put({ ...style(), pts: area, done: true }); setArea(null); } }} onContextMenu={(e) => e.preventDefault()}>
      <rect width={W} height={H} fill="transparent" />{mine && <Shape o={mine} to={space.current.to} />}{area && <Shape o={{ ...style(), pts: area }} to={space.current.to} />}
    </svg>
    {typing && <input autoFocus className="ls-typing" style={{ left: typing.at[0], top: typing.at[1], fontSize: 22 + (tool.w || 6) * 4 }} placeholder="Type, then Enter" onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') setTyping(null); if (e.key === 'Enter') { const t = e.currentTarget.value.trim(); if (t) put({ ...style(), t, pts: [typing.p] }); setTyping(null); } }} onBlur={(e) => { const t = e.currentTarget.value.trim(); if (t) put({ ...style(), t, pts: [typing.p] }); setTyping(null); }} />}
  </>);
}

const EDGES = { none: 0, slim: 34, wide: 62 };
const none = () => {};
export default function Stage({ show: own, set: tell, cams, canMove: may, sound = true, still = false, tellPart, music = false, onHeld }) {
  const show = useAway(own, cams, tellPart), away = show !== own, canMove = may && !away, set = away ? none : tell;
  const root = useRef(null), frame = useRef(null), cv = useRef(null), paint = useRef(undefined), [k, setK] = useState(0.5), [shown, setShown] = useState(show.live), [next, setNext] = useState(null), [under, setUnder] = useState(null), refs = useRef({}), run = useRef(null), readies = useRef(new Set());
  useLayoutEffect(() => { const e = root.current, fit = () => setK(Math.min(e.clientWidth / W, e.clientHeight / H) || 0.1), ro = new ResizeObserver(fit); ro.observe(e); fit(); return () => ro.disconnect(); }, []);
  useRoom(frame, k);
  /* a scene that is leaving stands as it was when it was on air: the show may already be about the next one */
  const last = useRef({}); if (show.scenes?.[show.live]) last.current = { ...Object.fromEntries([shown, under].filter((id) => last.current[id]).map((id) => [id, last.current[id]])), [show.live]: show }; const of = (id) => (id === show.live ? show : last.current[id] || show);
  const theme = show.theme || {}, dressed = (theme.festive && theme.festive !== 'none') || (theme.weather && theme.weather !== 'none'), edge = theme.edge === 'none' ? 0 : dressed ? EDGES[theme.edge || 'wide'] : 0;
  const lay = layoutOf(of(shown).scenes?.[shown]?.layout), pad = edge || (lay.slots.length > 1 && !lay.over ? 22 : 0), inner = [W - pad * 2, H - pad * 2];

  /* ── from one scene to the next ── */
  const list = useMemo(() => (show.order || []).filter((id) => show.scenes?.[id]), [show.order, show.scenes]);
  const live = show.scenes?.[show.live] ? show.live : list[0];
  useEffect(() => { if (still) return undefined; const t = setTimeout(() => { if (paint.current === undefined && cv.current) paint.current = painter(cv.current); const p = show.trans?.pick, all = TRANSITIONS.filter((x) => p === 'turns' || x.id === p); all.forEach((x) => paint.current?.warm(x.n)); }, 400); return () => clearTimeout(t); }, [show.trans?.pick, still]);
  const ready = useCallback((id) => { readies.current.add(id); }, []);
  const swap = useCallback((id) => { setShown(id); setNext(null); setUnder(null); }, []);
  useEffect(() => {
    if (!live || live === shown || run.current) return;
    const pick = show.trans?.pick || 'strike', cut = Number(show.cut) || 0, it = pick === 'turns' ? TRANSITIONS[cut % TRANSITIONS.length] : TRANSITIONS.find((x) => x.id === pick);
    if (still || pick === 'cut' || document.hidden || !of(shown).scenes?.[shown]) { swap(live); return; }
    readies.current.delete(live); setNext(live);
    /* one scene melts into the next: the old one stays whole underneath until the new one covers it, so nothing dark shows between them */
    if (pick === 'glide') {
      const from = shown, to = live, t0 = performance.now(), me = { raf: 0 }; run.current = me; moving.add(run); let on = 0;
      const look = (at) => {
        const e = refs.current[to];
        if (!on) { if (e) e.style.opacity = 0; if (e && (readies.current.has(to) || at - t0 > 3400)) { on = at; setUnder(from); setShown(to); } me.raf = requestAnimationFrame(look); return; }
        const p = Math.min(1, (at - on) / 1300); if (e) e.style.opacity = p < 1 ? p * p * (3 - 2 * p) : '';
        if (p < 1) { me.raf = requestAnimationFrame(look); return; }
        run.current = null; moving.delete(run); setNext(null); setUnder(null); setTick((x) => x + 1);
      };
      me.raf = requestAnimationFrame(look); return;
    }
    if (paint.current === undefined && cv.current) paint.current = painter(cv.current);
    const from = shown, to = live, gl = it && paint.current && !paint.current.lost() ? paint.current : null, secs = (it?.secs || 1.1) / (show.trans?.speed || 1), seed = ((cut * 0.6180339 + 0.31) % 1);
    const me = { P: 0, T: 0, last: performance.now(), held: 0, swapped: false, raf: 0 }; run.current = me; moving.add(run);
    const style = (id, t, o) => { const e = refs.current[id]; if (e) { e.style.transform = t || ''; e.style.opacity = o ?? ''; } };
    const step = (at) => {
      const dt = Math.min(0.08, (at - me.last) / 1000); me.last = at; me.T += dt;
      const wait = !me.swapped && me.P >= 0.499 && !readies.current.has(to) && me.held < 3.2;
      if (wait) me.held += dt; else me.P = Math.min(1, me.P + dt / secs);
      if (!me.swapped && me.P > 0.5 && !wait) { me.P = Math.max(0.5, Math.min(me.P, 0.52)); if (!me.told) { me.told = true; setShown(to); } if (refs.current[to]?.dataset.on === '1' || me.held > 3.6) { me.swapped = true; setNext(null); } }
      if (gl) { gl.draw(it.n, me.P, me.T, seed); cv.current.style.opacity = 1; if (me.P < 0.5) style(from, sway(it.id, me.P, me.T)); else { style(to, sway(it.id, me.P, me.T)); } } else { const o = me.P < 0.5 ? 1 - me.P * 2 : me.P * 2 - 1; style(me.P < 0.5 ? from : to, '', o); }
      if (me.P < 1) { me.raf = requestAnimationFrame(step); return; }
      gl?.clear(); cv.current.style.opacity = 0; style(to); style(from); run.current = null; moving.delete(run); setShown((s) => s); setTick((x) => x + 1);
    };
    me.raf = requestAnimationFrame(step);
  }); // looked at after every change: a scene asked for while one is on its way comes next
  const [, setTick] = useState(0);
  useEffect(() => () => { if (run.current) cancelAnimationFrame(run.current.raf); moving.delete(run); }, []);
  /* a window behind others is not drawn: the change is made at once */
  useEffect(() => { const h = () => { const r = run.current; if (document.hidden && r) { cancelAnimationFrame(r.raf); run.current = null; moving.delete(run); if (cv.current) { paint.current?.clear?.(); cv.current.style.opacity = 0; } Object.values(refs.current).forEach((e) => { if (e) { e.style.transform = ''; e.style.opacity = ''; } }); swap(show.live); } }; document.addEventListener('visibilitychange', h); return () => document.removeEventListener('visibilitychange', h); }, [show.live, swap]);

  const both = [...new Set([shown, next, under])].filter(Boolean).sort(), aim = show.aim && Date.now() - show.aim.t < 4000 ? show.aim : null;
  /* someone speaks: a camera whose sound is on, on air now (the same order as Slot's) */
  const talks = sound && (() => { let nth = 0; const s = of(shown).scenes?.[shown], list = Object.keys(cams || {}).sort(); return lay.slots.some((_, i) => { const q = s?.slots?.[i]; if (q?.type !== 'camera') return false; const d = q.device || list[nth++ % Math.max(1, list.length)]; return !!(cams?.[d]?.stream && show.cams?.[d]?.sound); }); })();
  return (
    <div className="ls-window" ref={root}>
      {!still && <Music show={own} mine={music} talks={talks} onHeld={onHeld} />}
      <div className={`ls-stage ${theme.look === 'dark' ? 'dark' : 'light'}${dressed ? ' dressed' : ''}`} data-phase={show.phase} ref={frame} style={{ width: W, height: H, transform: `translate(-50%,-50%) scale(${k})` }}>
        <Backdrop theme={theme} look={theme.look === 'dark' ? 'dark' : 'light'} />
        <div className="ls-scenes" style={{ inset: pad, borderRadius: pad ? 26 : 0 }}>
          {both.map((id) => <div key={id} className="ls-scene" data-on={id === shown ? '1' : '0'} ref={(e) => { refs.current[id] = e; }} style={{ visibility: id === shown || id === under ? 'visible' : 'hidden', zIndex: id === shown ? 1 : 0 }}><Scene id={id} show={of(id)} set={set} canMove={canMove} cams={cams} live={sound && id === shown} inner={inner} onReady={ready} /></div>)}
        </div>
        {!still && <Edge theme={theme} calm={theme.edge === 'slim' || lay.slots.some((_, i) => show.scenes?.[shown]?.slots?.[i]?.type === 'page')} />}
        <svg className="ls-drawn" viewBox={`0 0 ${W} ${H}`}><Shapes all={show.draw?.screen} to={(p) => [(p[0] / 100) * W, (p[1] / 100) * H]} />{aim && <g className="ls-aim"><circle cx={aim.x} cy={aim.y} r="26" /><circle cx={aim.x} cy={aim.y} r="9" /></g>}</svg>
        <Read show={show} set={set} canMove={canMove && !show.tool?.k} />
        <Overlays show={show} scene={shown} set={set} canMove={canMove && !show.tool?.k} k={k} />
        {canMove && <Pen show={show} set={set} k={k} root={frame} />}
        <canvas ref={cv} className="ls-weather" width={1280} height={720} />
      </div>
    </div>
  );
}
export { showsIn, sitePath };
