/* The live stream's windows and what they share (30 Dec 2026, server/livestream). Each window (the stream itself, the control panel, an iPad) holds a copy of
   the show; set() changes a value here at once, tells this browser's other windows directly, and the server, which tells everyone else. */
import { useSyncExternalStore } from 'react';
import { clockIs, tellNews } from './clock';
import { withoutStorm } from './model';

const API = '/api/livestream';
const post = (what, body) => fetch(`${API}/${what}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const DEVICE = 'mwuk-live-device';
export function deviceId() {
  try {
    let d = localStorage.getItem(DEVICE);
    if (!d) { d = Math.random().toString(36).slice(2, 12); localStorage.setItem(DEVICE, d); }
    return d;
  } catch { return Math.random().toString(36).slice(2, 12); }
}

/* a new show in which only the way to the changed value is new, so that what did not change is not drawn again */
function changed(obj, p, v, i = 0) {
  const k = p[i], was = obj && typeof obj === 'object' ? obj : {};
  if (i === p.length - 1) {
    if (Array.isArray(was)) { const a = [...was]; if (v == null) a[k] = null; else a[k] = v; return a; }
    if (v == null) { if (!(k in was)) return was; const { [k]: _, ...rest } = was; return rest; }
    return { ...was, [k]: v };
  }
  if (Array.isArray(was)) { const a = [...was]; a[k] = changed(was[k], p, v, i + 1); return a; }
  return { ...was, [k]: changed(was[k], p, v, i + 1) };
}

export function createLink({ as, key, name = '', device = null }) {
  let snap = { state: 'joining', show: null, who: [], me: null, since: 0, clock: 0 }, source = null, pass = null, stopped = false, wait = 800, n = 0, queue = new Map(), timer = null, sending = false;
  const subs = new Set(), ears = new Set(), mine = Math.random().toString(36).slice(2, 8), heard = new Set();
  const tell = (more) => { snap = { ...snap, ...more }; subs.forEach((f) => f()); };
  const wire = as !== 'camera' && typeof BroadcastChannel === 'function' ? new BroadcastChannel('mwuk-live-show') : null;

  /* one window's change, heard twice (from the window beside it and from the server), is taken once */
  function take(ops) {
    let show = snap.show || {};
    let any = false;
    for (const o of ops) {
      if (o.n && heard.has(o.n)) continue;
      if (o.n) { heard.add(o.n); if (heard.size > 4000) heard.delete(heard.values().next().value); }
      const id = o.p.join('/');
      if (queue.has(id)) continue;                            // changed here since: ours is the newer
      show = changed(show, o.p, o.v); any = true;
    }
    if (any) tell({ show });
  }
  if (wire) wire.onmessage = (e) => { if (snap.show && Array.isArray(e.data)) take(e.data); };

  async function flush() {
    timer = null;
    if (!queue.size || sending || !snap.me) return;
    const ops = [...queue.values()]; queue = new Map(); sending = true;
    try {
      const r = await post('op', { id: snap.me, pass, ops });
      if (r.status === 410) { for (const o of ops) if (!queue.has(o.p.join('/'))) queue.set(o.p.join('/'), o); join(); }
    } catch { for (const o of ops) if (!queue.has(o.p.join('/'))) queue.set(o.p.join('/'), o); }
    sending = false;
    if (queue.size && !timer) timer = setTimeout(flush, 400);
  }
  /** Change values: set(['live'], 'radar') or set([[path, value], …]). null takes a value away. */
  function set(a, b) {
    const list = Array.isArray(a[0]) ? a : [[a, b]], ops = list.map(([p, v]) => ({ n: `${mine}${(n += 1)}`, p: p.map(String), v: v ?? null }));
    let show = snap.show || {};
    for (const o of ops) {
      heard.add(o.n); show = changed(show, o.p, o.v);
      const id = o.p.join('/');
      for (const q of queue.keys()) if (q.startsWith(`${id}/`)) queue.delete(q);     // a part of what is put whole now
      queue.delete(id); queue.set(id, o);
    }
    tell({ show });
    wire?.postMessage(ops);
    if (!timer) timer = setTimeout(flush, 45);
  }

  let again = null, met = false, site = null, due = false;
  /* the picture in OBS takes a new version of the site by itself, between two moves of the camera; a window with someone at it is left alone */
  function renew(v) { if (!site) { site = v; return; } if (v === site || due || as !== 'screen' || !window.obsstudio) return; due = true; const t = setInterval(() => { if (document.querySelector('.ls-stage')?.dataset.phase !== 'move') { clearInterval(t); window.location.reload(); } }, 1000); }
  function join() {
    clearTimeout(again);
    source?.close();
    if (stopped) return;
    const q = new URLSearchParams({ key: key || '', as, device: device || deviceId(), name });
    source = new EventSource(`${API}/live?${q}`);
    let greeted = false;
    source.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.now) clockIs(m.now);
      if (m.site) renew(m.site);
      if (m.k === 'hello') {
        if (met) tellNews(); met = true;                      // back again: whatever came in meanwhile
        greeted = true; wait = 800; pass = m.pass;
        tell({ state: 'on', me: m.id, since: m.now, who: m.who, clock: m.now - Date.now(), ...(m.show ? { show: withoutStorm([...queue.values()].reduce((s, o) => changed(s, o.p, o.v), m.show)) } : {}) });
        ears.forEach((f) => f({ k: 'hello' }));
        if (queue.size) flush();
      } else if (m.k === 'op') take(m.ops);
      else if (m.k === 'news') tellNews(m.of);
      else if (m.k === 'who') tell({ who: m.who });
      else if (m.k === 'say') ears.forEach((f) => f(m));
      else if (m.k === 'here') post('here', { id: snap.me, pass }).catch(() => {});
      else if (m.k === 'over') { stopped = true; source.close(); tell({ state: 'over' }); }
      else if (m.k === 'full') { stopped = true; source.close(); tell({ state: 'full' }); }
    };
    source.onerror = () => {
      source.close();
      if (stopped) return;
      /* refused, or the line dropped: asked for again, more and more slowly; EventSource does not say which, so a first refusal is looked into */
      if (!greeted && snap.state === 'joining') fetch(`${API}/live?${q}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(2500) }).then((r) => { if (r.status === 403) { stopped = true; tell({ state: 'over' }); } r.body?.cancel?.(); }).catch(() => {});
      tell({ state: snap.state === 'joining' ? 'joining' : 'lost' });
      again = setTimeout(join, wait); wait = Math.min(8000, wait * 1.6);
    };
  }
  join();
  const back = () => { if (!document.hidden && snap.state === 'lost') { wait = 800; join(); } };
  document.addEventListener('visibilitychange', back);
  window.addEventListener('online', back);
  /* closed or left: the others hear of it at once; brought back from the browser's memory it joins again */
  const bye = () => { if (snap.me && pass) navigator.sendBeacon?.(`${API}/bye`, new Blob([JSON.stringify({ id: snap.me, pass })], { type: 'application/json' })); };
  const again2 = (e) => { if (e.persisted && !stopped) { wait = 800; join(); } };
  window.addEventListener('pagehide', bye); window.addEventListener('pageshow', again2);
  return {
    get: () => snap, subscribe: (f) => { subs.add(f); return () => subs.delete(f); }, set,
    say: (to, data) => post('say', { id: snap.me, pass, to, data }).catch(() => {}),
    about: (info) => snap.me && post('me', { id: snap.me, pass, info }).catch(() => {}),
    hear: (f) => { ears.add(f); return () => ears.delete(f); },
    stop: () => { if (!stopped) bye(); stopped = true; window.removeEventListener('pagehide', bye); window.removeEventListener('pageshow', again2); clearTimeout(again); source?.close(); wire?.close(); document.removeEventListener('visibilitychange', back); window.removeEventListener('online', back); },
  };
}
export const useLink = (link) => useSyncExternalStore(link.subscribe, link.get);
