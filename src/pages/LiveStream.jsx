/* The live stream (built anew on 30 Dec 2026; the pieces are in components/livestream, the server's part in server/livestream).
     /LiveStream                the stream's own window: the picture, and the small control panel that opens beside it (admin)
     /LiveStream?panel=1        the control panel, in a window of its own, on a phone or on an iPad (admin)
     /LiveStream?screen=data    the numbers that belong to the map, for a second monitor (admin)
     /LiveStream?show=<key>     the picture alone, for OBS
     /LiveStream?camera=<key>   an iPhone or iPad that films */
import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import AdminOnlyRoute from '@/components/AdminOnlyRoute';
import { createLink, useLink } from '@/components/livestream/link';
import { createReceiver } from '@/components/livestream/video';
import { layoutOf } from '@/components/livestream/model';
import { heardIn } from '@/components/livestream/music';
import { DATA, dataOpen, onlyOne, openAlone, openData, standsAt, takePlace } from '@/components/livestream/two';
import { followAir } from '@/components/livestream/live';
import '@/components/livestream/live.css';

const Stage = lazy(() => import('@/components/livestream/Stage'));
const Second = lazy(() => import('@/components/livestream/Second'));
const Phone = lazy(() => import('@/components/livestream/Phone'));
const panelParts = () => import('@/components/livestream/Panel');
const Panel = lazy(panelParts);

const Wait = ({ children }) => <div className="ls-wait"><img src="/logo.png" alt="MyWeatherUK" /><p>{children}</p></div>;
class Safe extends React.Component {
  state = { no: null };
  static getDerivedStateFromError(no) { return { no }; }
  componentDidCatch(e) { console.error('[live stream]', e); this.t = setTimeout(() => this.setState({ no: null }), 2500); }
  componentWillUnmount() { clearTimeout(this.t); }
  render() { return this.state.no ? <Wait>One moment…</Wait> : this.props.children; }
}
const useCams = (link, full) => { const rx = useMemo(() => createReceiver(link, full), [link, full]); useEffect(() => () => rx.stop(), [rx]); return useSyncExternalStore(rx.subscribe, rx.get); };
const useMade = (as, key, device = null) => { const link = useMemo(() => (key ? createLink({ as, key, device }) : null), [as, key, device]); useEffect(() => () => link?.stop(), [link]); return link; };

/* the music is heard in one window only, however many show the stream */
const useHeard = (as, snap) => heardIn(snap.who, { id: snap.me, as, since: snap.since }) === snap.me && !!snap.me;

/* the phones are told when they are on air, for the red light on their screen */
function useTally(link, snap) {
  const last = useRef(new Map());
  useEffect(() => {
    const s = snap.show?.scenes?.[snap.show.live], n = layoutOf(s?.layout).slots.length, list = snap.who.filter((w) => w.as === 'camera'), order = list.map((w) => w.device).sort(), on = new Set(); let k = 0;
    for (let i = 0; i < n; i += 1) { const q = s?.slots?.[i]; if (q?.type === 'camera') on.add(q.device || order[k++ % Math.max(1, order.length)]); } // eslint-disable-line no-plusplus
    for (const o of Object.values(snap.show?.over || {})) if (o?.type === 'cam' && o.on && (o.in === 'all' || !o.in || o.in === snap.show.live)) on.add(o.device || order[0]);
    for (const w of list) { const a = on.has(w.device); if (last.current.get(w.id) !== a) { last.current.set(w.id, a); link.say(w.id, { air: a }); } }
  }, [link, snap.show, snap.who]);
}

function Output({ showKey }) {
  const link = useMade('screen', showKey), snap = useLink(link), cams = useCams(link, true), music = useHeard('screen', snap);
  useEffect(() => { document.documentElement.style.background = '#0a1526'; }, []);
  if (snap.state === 'over') return <Wait>This link has been changed. Copy the new one from the control panel.</Wait>;
  if (!snap.show?.scenes) return <Wait>Joining the stream…</Wait>;
  return <div className="ls-page-root"><Stage show={snap.show} set={() => {}} cams={cams} canMove={false} music={music} /></div>;
}

const popup = () => openAlone('/LiveStream?panel=1&own=1', `,popup=yes,width=440,height=820,left=${Math.max(0, window.screenX + window.outerWidth - 470)},top=${window.screenY + 70}`);
function Studio({ keys }) {
  const link = useMade('stage', keys.hub), snap = useLink(link), cams = useCams(link, true), [ask, setAsk] = useState(false), [bar, setBar] = useState(false), t = useRef(null), pip = useRef(null), panel = snap.who.some((w) => w.as === 'panel'), music = useHeard('stage', snap);
  if (import.meta.env.DEV) window.__live = link;             // for trying things by hand, on a computer that builds the site only
  useTally(link, snap);
  useEffect(() => { let off = () => {}; panelParts().then((m) => { if (snap.state === 'on' && !link.get().show?.scenes) link.set(Object.entries(m.firstShow()).map(([k, v]) => [[k], v])); }); return () => off(); }, [link, snap.state]);
  useEffect(() => { const k = (e) => { if (/INPUT|TEXTAREA|SELECT/.test(e.target?.tagName || '')) return; if (e.key === 'f' || e.key === 'F') full(); if (e.key === 'Escape' && link.get().show?.tool?.k) link.set(['tool', 'k'], null); const n = Number(e.key); if (n >= 1 && n <= 9 && !e.ctrlKey && !e.metaKey && !e.altKey) panelParts().then((m) => { const s = link.get().show, id = (s?.order || []).filter((x) => s.scenes?.[x])[n - 1]; if (id) m.goLive(link, id); }); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [link]);
  /* the panel opens by itself; a browser that wants a press first gets one: a press anywhere */
  const tried = useRef(false), touch = useMemo(() => window.matchMedia('(pointer: coarse)').matches, []);
  useEffect(() => { if (snap.state !== 'on' || tried.current) return; tried.current = true; if (snap.who.some((w) => w.as === 'panel') || touch) return; popup(); setTimeout(() => { if (!link.get().who.some((w) => w.as === 'panel')) setAsk(true); }, 7000); }, [snap.state]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (panel) setAsk(false); }, [panel]);
  const full = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())?.catch?.(() => {});
  /* always on top of the other windows: Chrome and Edge can keep a small window there */
  const top = async () => { try { const w = await window.documentPictureInPicture.requestWindow({ width: 420, height: 760 }); pip.current = w; w.document.body.style.margin = '0'; const f = w.document.createElement('iframe'); f.src = `${window.location.origin}/LiveStream?panel=1`; f.allow = 'clipboard-write; window-management'; f.style.cssText = 'border:0;width:100vw;height:100vh;display:block'; w.document.body.append(f); } catch { popup(); } };
  const tellPart = useCallback((p) => { const a = link.get().show?.away || {}; if ((a.part || null) !== (p?.part || null) || `${a.now?.n} ${a.now?.id} ${a.now?.phase}` !== `${p?.n} ${p?.id} ${p?.phase}`) link.set([[['away', 'part'], p?.part || null], [['away', 'now'], p]]); }, [link]);
  /* two monitors: while the data screen is open this is the map's, otherwise the whole picture */
  const two = !!snap.show?.two?.on && dataOpen(snap.who);
  useEffect(() => { standsAt(); const t = setInterval(standsAt, 4000); return () => clearInterval(t); }, []);
  /* a browser plays nothing before the first press on its page: the panel says so */
  const held = useCallback((v) => { if (!!link.get().show?.music?.held !== v) link.set(['music', 'held'], v || null); }, [link]);
  const move = (e) => { if (e.clientY < 90) { setBar(true); clearTimeout(t.current); t.current = setTimeout(() => setBar(false), 2600); } };
  if (snap.state === 'full') return <Wait>The stream is open in too many windows. Close one and read this page again.</Wait>;
  if (!snap.show?.scenes) return <Wait>Opening the stream…</Wait>;
  return (<div className="ls-page-root" onPointerMove={move}>
    <Stage show={snap.show} set={link.set} cams={cams} canMove tellPart={tellPart} music={music} onHeld={held} two={two} />
    <div className={`ls-bar${bar ? ' on' : ''}`}><button type="button" onClick={popup}>Control panel</button>{'documentPictureInPicture' in window && <button type="button" onClick={top}>Panel on top of everything</button>}<button type="button" onClick={() => { standsAt(); if (!snap.show.two?.on) link.set(['two', 'on'], true); openData(); }}>Two monitors</button><button type="button" onClick={full}>Full screen</button></div>
    {ask && <button type="button" className="ls-ask" onClick={() => { setAsk(false); popup(); }}><div><h2>Open the control panel</h2><p>It is a small window of its own, to put anywhere on your screen. To have it open by itself, allow pop-ups for myweatheruk.com.</p><span className="go">Open it</span></div></button>}
  </div>);
}
/* the second monitor's window; when the panel goes back to one monitor it closes itself */
function Data({ keys }) {
  const link = useMade('stage', keys.hub, DATA), snap = useLink(link), [bar, setBar] = useState(true), t = useRef(null), was = useRef(false), on = !!snap.show?.two?.on, [idle, setIdle] = useState(false);
  const full = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())?.catch?.(() => {});
  const move = () => { setBar(true); clearTimeout(t.current); t.current = setTimeout(() => setBar(false), 2600); };
  useEffect(() => { const a = onlyOne('data'), b = takePlace(); return () => { a(); b(); }; }, []);
  useEffect(() => { followAir(); document.title = 'Live stream, data screen'; document.documentElement.style.background = '#0a1526'; t.current = setTimeout(() => setBar(false), 9000); const k = (e) => { if (e.key === 'f' || e.key === 'F') full(); }; window.addEventListener('keydown', k); return () => { window.removeEventListener('keydown', k); clearTimeout(t.current); }; }, []);
  useEffect(() => { if (snap.state !== 'on' || !snap.show) return; if (on) { was.current = true; setIdle(false); } else if (was.current) { window.close(); setIdle(true); } else { was.current = true; link.set(['two', 'on'], true); } }, [on, snap.state]); // eslint-disable-line react-hooks/exhaustive-deps
  if (snap.state === 'full') return <Wait>The stream is open in too many windows. Close one and read this page again.</Wait>;
  if (!snap.show?.scenes) return <Wait>Opening the data screen…</Wait>;
  if (idle) return <Wait>Two monitors is switched off. This window can be closed.</Wait>;
  return (<div className="ls-page-root" style={{ cursor: bar ? undefined : 'none' }} onPointerMove={move} onDoubleClick={full}><Second show={snap.show} /><div className={`ls-bar${bar ? ' on' : ''}`}><button type="button" onClick={full}>Full screen</button></div></div>);
}
function PanelPage({ keys, renew }) {
  const link = useMade('panel', keys.hub), snap = useLink(link);
  useEffect(() => onlyOne('panel'), []);
  useEffect(() => { document.title = 'Live stream control'; const k = (e) => { if (e.ctrlKey || e.metaKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(e.target?.tagName || '')) return; const n = Number(e.key); if (n >= 1 && n <= 9) panelParts().then((m) => { const s = link.get().show, id = (s?.order || []).filter((x) => s.scenes?.[x])[n - 1]; if (id) m.goLive(link, id); }); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [link]);
  useEffect(() => { if (snap.state === 'on' && !link.get().show?.scenes) panelParts().then((m) => link.set(Object.entries(m.firstShow()).map(([k, v]) => [[k], v]))); }, [link, snap.state]);
  if (snap.state === 'full') return <Wait>The control panel is open in too many windows. Close one and read this page again.</Wait>;
  if (!snap.show?.scenes) return <Wait>Opening the control panel…</Wait>;
  return <Panel link={link} snap={snap} keys={keys} renew={renew} openStage={() => openAlone('/LiveStream')} />;
}
function Signed({ panel, data }) {
  const [keys, setKeys] = useState(null), [no, setNo] = useState(false);
  const read = useCallback((how) => fetch(`/api/livestream/keys${how ? '/new' : ''}`, { method: how ? 'POST' : 'GET' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status)))).then((k) => { setKeys((was) => (was && was.hub === k.hub ? { ...k } : k)); setNo(false); }).catch(() => setNo(true)), []);
  useEffect(() => { read(); }, [read]);
  useEffect(() => { if (!no) return undefined; const t = setTimeout(() => read(), 4000); return () => clearTimeout(t); }, [no, read]);
  if (!keys) return <Wait>{no ? 'The server is not answering. Trying again…' : 'Opening the stream…'}</Wait>;
  return panel ? <PanelPage keys={keys} renew={() => read(true)} /> : data ? <Data keys={keys} /> : <Studio keys={keys} />;
}

export default function LiveStream() {
  const { search } = useLocation(), q = useMemo(() => new URLSearchParams(search), [search]);
  const show = q.get('show'), cam = q.get('camera');
  return <Safe><Suspense fallback={<Wait>One moment…</Wait>}>{cam ? <Phone camKey={cam} /> : show ? <Output showKey={show} /> : <AdminOnlyRoute><Signed panel={q.has('panel')} data={q.get('screen') === DATA} /></AdminOnlyRoute>}</Suspense></Safe>;
}
