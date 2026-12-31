/* The stream's control panel (30 Dec 2026, the user: "a separate panel opens up (which is small and separate from the whole page …) so I can move it anywhere on
   my PC, with me being able to open any page on my website which loads onto the preview, change scenes, add, change or remove a overlay"). A small window of its
   own; opened on a phone or an iPad it does the same there. */
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowDown, ArrowUp, Camera, Check, Copy, Eraser, ExternalLink, Eye, EyeOff, Layers, LayoutGrid, Map as MapIcon, MonitorPlay, Music2, Palette, Pencil, PenLine, Plus, RefreshCw, Search, Trash2, TriangleAlert, Undo2, Volume2, VolumeX, X } from 'lucide-react';
import { mwuk } from '@/api/mwuk';
import { ENTRANCES, FESTIVE, LAYOUTS, MAP_VIEWS, OVERLAYS, PAGES, PLAIN, SOURCES, START, TRANSITIONS, WEATHER, layoutOf, newId, newOverlay, overlayOf, sitePath } from './model';
import { INKS, MARKS, TOOLS } from './Draw';
import { Qr } from './Overlays';
import { useStormData } from './live';
import { viewOf } from './air';
import { createReceiver } from './video';
import { Away, MusicTab, TimeControl, Two, WarnTab } from './PanelParts';
import { DATA } from './two';
import './panel.css';
import { nowMs } from './clock';

const Row = ({ label, children, wide }) => <label className={`lp-row${wide ? ' wide' : ''}`}><span>{label}</span>{children}</label>;
const Chips = ({ all, on, pick, small }) => <div className={`lp-chips${small ? ' small' : ''}`}>{all.map(([v, name]) => <button key={v} type="button" className={on === v ? 'on' : ''} aria-pressed={on === v} onClick={() => pick(v)}>{name}</button>)}</div>;
const Switch = ({ on, set, children }) => <button type="button" role="switch" aria-checked={!!on} className={`lp-switch${on ? ' on' : ''}`} onClick={() => set(!on)}><span>{children}</span><i /></button>;
const Slide = ({ label, v, min, max, step, set, say }) => <Row label={label} wide><input type="range" min={min} max={max} step={step} value={v} onChange={(e) => set(Number(e.target.value))} /><em>{say ? say(v) : v}</em></Row>;
/* a box to type in: what is typed goes out as it is typed, what comes in from elsewhere is shown while nobody types */
function Text({ v, set, long, hint, onEnter }) {
  const [t, setT] = useState(v || ''), busy = useRef(false);
  useEffect(() => { if (!busy.current) setT(v || ''); }, [v]);
  const p = { value: t, placeholder: hint, onFocus: () => { busy.current = true; }, onBlur: () => { busy.current = false; }, onChange: (e) => { setT(e.target.value); set?.(e.target.value); }, onKeyDown: (e) => { if (e.key === 'Enter' && onEnter) { e.preventDefault(); onEnter(e.target.value); } } };
  return long ? <textarea rows={3} {...p} /> : <input type="text" {...p} />;
}
function PlaceBox({ v, set, hint = 'Town or postcode' }) {
  const [q, setQ] = useState(''), [got, setGot] = useState([]);
  useEffect(() => { if (q.trim().length < 2) { setGot([]); return undefined; } const ac = new AbortController(), t = setTimeout(() => fetch(`/api/location/search?q=${encodeURIComponent(q.trim())}`, { signal: ac.signal }).then((r) => r.json()).then((j) => setGot(j.results || [])).catch(() => {}), 220); return () => { clearTimeout(t); ac.abort(); }; }, [q]);
  return (<div className="lp-place"><div><Search size={15} /><input type="text" value={q} placeholder={v?.name || hint} onChange={(e) => setQ(e.target.value)} /></div>{got.length > 0 && <ul>{got.slice(0, 6).map((p, i) => <li key={i}><button type="button" onClick={() => { set({ name: p.name, lat: p.lat, lon: p.lon }); setQ(''); setGot([]); }}><b>{p.name}</b>{(p.admin || p.county || p.region) && <span>{p.admin || p.county || p.region}</span>}</button></li>)}</ul>}</div>);
}
function PictureBox({ v, set }) {
  const [busy, setBusy] = useState(false), [no, setNo] = useState(null);
  const up = async (f) => { if (!f) return; setBusy(true); setNo(null); try { const r = await mwuk.uploadFile(f); set(r.file_url); } catch { setNo('The picture could not be sent. Try a smaller one.'); } setBusy(false); };
  return <div className="lp-pic">{v && <img src={v} alt="" />}<label className="lp-btn">{busy ? 'Sending…' : v ? 'Change the picture' : 'Choose a picture'}<input type="file" accept="image/*" hidden onChange={(e) => up(e.target.files?.[0])} /></label>{no && <p className="lp-no">{no}</p>}</div>;
}
const local = (iso) => { if (!iso) return ''; const d = new Date(iso); return Number.isNaN(+d) ? '' : new Date(+d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
const TimeBox = ({ v, set }) => <input type="datetime-local" value={local(v)} onChange={(e) => set(e.target.value ? new Date(e.target.value).toISOString() : '')} />;

/* a layout drawn small, with what stands in it */
const SRC = { camera: '#0ea5e9', page: '#0f2f57', radar: '#16a34a', storm: '#db2777', screen: '#7c3aed', webcam: '#0891b2', picture: '#d97706', title: '#64748b', countdown: '#b45309', warnings: '#eab308', none: '#cbd5e1' };
export function Mini({ layout, slots = {} }) {
  const l = layoutOf(layout);
  return <div className="lp-mini">{l.slots.map(([x, y, w, h], i) => <i key={i} style={{ left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${h}%`, background: SRC[slots[i]?.type || 'none'], clipPath: l.clip?.[i], borderRadius: l.round?.includes(i) ? '50%' : undefined, zIndex: i }} />)}</div>;
}

/* ── scenes ── */
function SlotForm({ slot, i, n, path, set, cams, names }) {
  const type = slot?.type || 'none', put = (k, v) => set([...path, k], v), go = (t) => { const p = sitePath(t, window.location.origin); if (p) set([[[...path, 'path'], p], [[...path, 'y'], 0]]); return !!p; };
  const [bad, setBad] = useState(false);
  return (<div className="lp-slot"><b>{n > 1 ? `Window ${i + 1}` : 'What it shows'}</b>
    <select value={type} onChange={(e) => set(path, { type: e.target.value, ...(e.target.value === 'page' ? { path: '/SnowWatch' } : e.target.value === 'title' ? { title: 'MyWeatherUK', text: '' } : {}) })}>{SOURCES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
    {type === 'camera' && <select value={slot.device || ''} onChange={(e) => put('device', e.target.value || null)}><option value="">Whichever is connected</option>{Object.entries(names).map(([d, x]) => <option key={d} value={d}>{x}{cams[d] ? '' : ' (not connected)'}</option>)}</select>}
    {type === 'page' && <><select value={PAGES.some(([, p]) => p === slot.path) ? slot.path : ''} onChange={(e) => e.target.value && go(e.target.value)}><option value="">Another page</option>{PAGES.map(([x, p]) => <option key={p} value={p}>{x}</option>)}</select><Text v={slot.path} hint="Address, then Enter" onEnter={(t) => setBad(!go(t))} />{bad && <p className="lp-no">Only pages of myweatheruk.com can be shown here.</p>}<Chips small all={[['auto', 'Fits by itself'], ['near', 'Larger'], ['far', 'Smaller'], ['phone', 'Phone']]} on={slot.width || 'auto'} pick={(v) => put('width', v)} /><Switch on={slot.menu} set={(v) => put('menu', v)}>Show the website&apos;s menu</Switch></>}
    {type === 'picture' && <><PictureBox v={slot.url} set={(v) => put('url', v)} /><Chips small all={[['fill', 'Fill'], ['whole', 'Whole picture']]} on={slot.fit || 'fill'} pick={(v) => put('fit', v)} /></>}
    {(type === 'title' || type === 'countdown') && <><Text v={slot.title} hint={type === 'title' ? 'Title' : 'Starting in'} set={(v) => put('title', v)} /><Text v={slot.text} hint={type === 'title' ? 'Line below' : 'When it reaches zero: Here we go'} set={(v) => put('text', v)} /></>}
    {type === 'countdown' && <TimeBox v={slot.to} set={(v) => put('to', v)} />}
    {type === 'webcam' && <Switch on={slot.mirror} set={(v) => put('mirror', v)}>Mirror it</Switch>}
    {(type === 'screen' || type === 'webcam') && <p className="lp-hint">Choose it in the stream&apos;s own window, on this computer. It shows there only, not through the OBS link.</p>}
  </div>);
}
function SceneForm({ id, show, set, close, cams, names }) {
  const s = show.scenes[id], order = show.order || [], at = order.indexOf(id), lay = layoutOf(s.layout), swap = (d) => { const o = [...order]; [o[at], o[at + d]] = [o[at + d], o[at]]; set(['order'], o); };
  return (<section className="lp-form"><header><button type="button" className="lp-back" onClick={close}><Check size={16} />Done</button><span>{show.live === id ? 'On air now: changes show at once' : 'Not on air'}</span></header>
    <Row label="Name"><Text v={s.name} set={(v) => set(['scenes', id, 'name'], v)} /></Row>
    <h3>Layout</h3><div className="lp-layouts">{LAYOUTS.map((l) => <button key={l.id} type="button" className={l.id === lay.id ? 'on' : ''} title={l.name} onClick={() => set(['scenes', id, 'layout'], l.id)}><Mini layout={l.id} slots={s.slots} /><span>{l.name}</span></button>)}</div>
    {lay.slots.map((_, i) => <SlotForm key={i} slot={s.slots?.[i]} i={i} n={lay.slots.length} path={['scenes', id, 'slots', String(i)]} set={set} cams={cams} names={names} />)}
    <footer><button type="button" disabled={at < 1} onClick={() => swap(-1)}><ArrowUp size={15} />Earlier</button><button type="button" disabled={at > order.length - 2} onClick={() => swap(1)}><ArrowDown size={15} />Later</button><button type="button" onClick={() => { const n = newId('s'); set([[['scenes', n], { ...structuredClone(s), name: `${s.name} 2` }], [['order'], [...order, n]]]); }}><Copy size={15} />Copy</button><button type="button" className="bad" disabled={order.length < 2 || show.live === id} onClick={() => { set([[['order'], order.filter((x) => x !== id)], [['scenes', id], null]]); close(); }}><Trash2 size={15} />Delete</button></footer>
  </section>);
}
function Scenes({ show, set, go, cams, names, who }) {
  const [edit, setEdit] = useState(null), [page, setPage] = useState(''), [bad, setBad] = useState(false), order = (show.order || []).filter((id) => show.scenes?.[id]);
  if (edit && show.scenes?.[edit]) return <SceneForm id={edit} show={show} set={set} close={() => setEdit(null)} cams={cams} names={names} />;
  /* a page goes where a page is on air; where there is none, to the first scene that has one, which goes on air */
  const open = (t) => {
    const p = sitePath(t, window.location.origin); setBad(!p); if (!p) return;
    const has = (id) => { const s = show.scenes[id], n = layoutOf(s?.layout).slots.length; for (let i = 0; i < n; i += 1) if (s.slots?.[i]?.type === 'page') return i; return -1; };
    let id = has(show.live) >= 0 ? show.live : order.find((x) => has(x) >= 0);
    if (!id) { id = newId('s'); set([[['scenes', id], { name: 'Website', layout: 'full', slots: { 0: { type: 'page', path: p } } }], [['order'], [...order, id]]]); go(id); return; }
    const i = has(id); set([[['scenes', id, 'slots', String(i), 'path'], p], [['scenes', id, 'slots', String(i), 'y'], 0]]); go(id);
  };
  const pick = show.trans?.pick || 'strike', groups = [...new Set(TRANSITIONS.map((t) => t.group))];
  return (<section><Away show={show} set={set} /><Two show={show} set={set} who={who} />
    <div className="lp-scenes">{order.map((id, i) => <div key={id} className={id === show.live ? 'on' : ''}><button type="button" className="go" onClick={() => go(id)} aria-pressed={id === show.live}><Mini layout={show.scenes[id].layout} slots={show.scenes[id].slots} /><span>{i < 9 && <kbd>{i + 1}</kbd>}{show.scenes[id].name}</span>{id === show.live && <em>On air</em>}</button><button type="button" className="edit" aria-label={`Change ${show.scenes[id].name}`} onClick={() => setEdit(id)}><Pencil size={14} /></button></div>)}
      <button type="button" className="add" onClick={() => { const id = newId('s'); set([[['scenes', id], { name: `Scene ${order.length + 1}`, layout: 'pipbr', slots: { 0: { type: 'radar' }, 1: { type: 'camera' } } }], [['order'], [...order, id]]]); setEdit(id); }}><Plus size={20} />New scene</button></div>
    <h3>Open a page of the website</h3>
    <div className="lp-pages">{PAGES.map(([n, p]) => <button key={p} type="button" onClick={() => open(p)}>{n}</button>)}</div>
    <form className="lp-open" onSubmit={(e) => { e.preventDefault(); open(page); }}><input type="text" value={page} placeholder="myweatheruk.com/…" onChange={(e) => setPage(e.target.value)} /><button type="submit">Open</button></form>{bad && <p className="lp-no">Only pages of myweatheruk.com can be shown here.</p>}
    <h3>Transition between scenes</h3>
    <div className="lp-trans">{groups.map((g) => <div key={g}><span>{g}</span>{TRANSITIONS.filter((t) => t.group === g).map((t) => <button key={t.id} type="button" className={pick === t.id ? 'on' : ''} aria-pressed={pick === t.id} onClick={() => set(['trans', 'pick'], t.id)}>{t.name}</button>)}</div>)}<div><span>Others</span>{PLAIN.map(([v, n]) => <button key={v} type="button" className={pick === v ? 'on' : ''} aria-pressed={pick === v} onClick={() => set(['trans', 'pick'], v)}>{n}</button>)}</div></div>
    <Chips small all={[[0.7, 'Slow'], [1, 'Normal'], [1.5, 'Fast']]} on={show.trans?.speed || 1} pick={(v) => set(['trans', 'speed'], v)} />
  </section>);
}

/* ── overlays ── */
const SPOTS = [['tl', 4, 6], ['tc', 50, 6], ['tr', 96, 6], ['cl', 4, 50], ['cc', 50, 50], ['cr', 96, 50], ['bl', 4, 94], ['bc', 50, 94], ['br', 96, 94]];
const CamPick = ({ v, set, names, cams, more }) => <select value={v || ''} onChange={(e) => set(e.target.value || null)}><option value="">Whichever is connected</option>{Object.entries(names).map(([d, x]) => <option key={d} value={d}>{x}{cams[d] ? '' : ' (not connected)'}</option>)}{more}</select>;
function OverForm({ id, show, set, close, names, cams }) {
  const o = show.over[id], def = overlayOf(o.type), put = (k, v) => set(['over', id, k], v);
  return (<section className="lp-form"><header><button type="button" className="lp-back" onClick={close}><Check size={16} />Done</button><span>{def.name}</span></header>
    <Switch on={o.on} set={(v) => put('on', v)}>On the stream</Switch>
    {def.f.map(([k, name, kind, more]) => (kind === 'yes' ? <Switch key={k} on={o[k]} set={(v) => put(k, v)}>{name}</Switch> : <Row key={k} label={name}>{kind === 'pick' ? <Chips small all={more.map((x) => [x, x])} on={o[k] || more[0]} pick={(v) => put(k, v)} /> : kind === 'cam' ? <CamPick v={o[k]} set={(v) => put(k, v)} names={names} cams={cams} more={<option value="own">This computer&apos;s camera</option>} /> : kind === 'place' ? <PlaceBox v={o[k]} set={(v) => put(k, v)} /> : kind === 'time' ? <TimeBox v={o[k]} set={(v) => put(k, v)} /> : kind === 'picture' ? <PictureBox v={o[k]} set={(v) => put(k, v)} /> : kind === 'colour' ? <input type="color" value={o[k] || '#0f2f57'} onChange={(e) => put(k, e.target.value)} /> : <Text v={o[k]} long={kind === 'long'} set={(v) => put(k, v)} />}</Row>))}
    {o.type === 'cam' && <p className="lp-hint">{o.device === 'own' ? "Turn it on in the stream's own window, on this computer, before you switch the away mode on. It does not show through the OBS link." : 'Connect the phone or iPad under Cameras. It stays on in the away mode, and moves aside while a warning is read.'}</p>}
    {o.type === 'logo' && <p className="lp-hint">It stands aside while a page of the website fills the picture.</p>}
    {o.type === 'towns' && <p className="lp-hint">Draw an area on the radar with the Area tool; its towns are listed here by themselves.</p>}
    {o.type === 'countdown' && !o.to && <p className="lp-hint">With no time chosen it counts down to midnight on New Year&apos;s Eve.</p>}
    {!def.fixed && <><h3>Where</h3><div className="lp-spots">{SPOTS.map(([h, x, y]) => <button key={h} type="button" aria-label={h} className={o.hang === h && Math.abs(o.x - x) < 0.5 && Math.abs(o.y - y) < 0.5 ? 'on' : ''} onClick={() => set([[['over', id, 'hang'], h], [['over', id, 'x'], x], [['over', id, 'y'], y]])} />)}</div><p className="lp-hint">Or drag it on the stream itself.</p><Slide label="Size" v={o.s || 1} min={0.4} max={2.2} step={0.05} set={(v) => put('s', v)} say={(v) => `${Math.round(v * 100)}%`} /></>}
    <h3>In which scenes</h3><Chips small all={[['all', 'All'], ...(show.order || []).filter((s) => show.scenes?.[s]).map((s) => [s, show.scenes[s].name])]} on={o.in || 'all'} pick={(v) => put('in', v)} />
    <footer><button type="button" className="bad" onClick={() => { set(['over', id], null); close(); }}><Trash2 size={15} />Remove</button></footer></section>);
}
function Over({ show, set, names, cams }) {
  const [edit, setEdit] = useState(null), [adding, setAdding] = useState(false), all = Object.entries(show.over || {}).filter(([, o]) => o && overlayOf(o.type));
  if (edit && show.over?.[edit]) return <OverForm id={edit} show={show} set={set} close={() => setEdit(null)} names={names} cams={cams} />;
  const add = (type) => { const id = newId('o'), o = { ...newOverlay(type), find: true }; set(['over', id], o); setAdding(false); if (overlayOf(type).f.length) setEdit(id); };
  if (adding) return (<section className="lp-form"><header><button type="button" className="lp-back" onClick={() => setAdding(false)}><X size={16} />Close</button><span>Press one to add it</span></header>{['Weather', 'Words', 'Stream'].map((g) => <div key={g}><h3>{g}</h3><div className="lp-adds">{OVERLAYS.filter((o) => o.group === g).map((o) => <button key={o.id} type="button" onClick={() => add(o.id)}><Plus size={14} />{o.name}</button>)}</div></div>)}</section>);
  const said = (o) => o.title || o.place?.name || o.tag || '';
  return (<section><button type="button" className="lp-main" onClick={() => setAdding(true)}><Plus size={18} />Add an overlay</button>
    <div className="lp-list">{all.map(([id, o]) => <div key={id} className={o.on ? 'on' : ''}><button type="button" className="eye" role="switch" aria-checked={!!o.on} aria-label={o.on ? 'Take it off' : 'Put it on'} onClick={() => set(['over', id, 'on'], !o.on)}>{o.on ? <Eye size={18} /> : <EyeOff size={18} />}</button><button type="button" className="name" onClick={() => setEdit(id)}><b>{overlayOf(o.type).name}</b>{said(o) && said(o) !== overlayOf(o.type).name && <span>{said(o)}</span>}</button><button type="button" aria-label="Remove" className="bin" onClick={() => set(['over', id], null)}><Trash2 size={16} /></button></div>)}</div>
    <h3>How they come and go</h3><Chips small all={ENTRANCES} on={show.entrance || 'frost'} pick={(v) => set(['entrance'], v)} /></section>);
}

/* ── the map and drawing ── */
function MapTab({ show, set }) {
  const m = show.map || {}, on = m.layers || {}, layer = (k, v) => set(['map', 'layers', k], v), live = show.scenes?.[show.live], n = layoutOf(live?.layout).slots.length, which = Array.from({ length: n }, (_, i) => live?.slots?.[i]?.type).includes('storm') && !Array.from({ length: n }, (_, i) => live?.slots?.[i]?.type).includes('radar') ? 'storm' : 'radar', [map, setMap] = useState(which), storm = useStormData();
  /* every track at once, with the whole way in view; off again, the map goes back to following the storm */
  const allTracks = () => { const path = (storm?.track || []).filter((p) => p.ms > nowMs() - 12 * 36e5).map((p) => [p.lat, p.lon]); set([[['map', 'layers', 'models'], !on.models], [['map', 'view', 'storm'], !on.models && path.length ? viewOf(path, { left: 330, right: 200, top: 170, bottom: 170 }) : null]]); };
  useEffect(() => setMap(which), [which]);
  return (<section><Chips all={[['radar', 'Radar map'], ['storm', 'Storm map']]} on={map} pick={setMap} />
    <TimeControl show={show} set={set} storm={map === 'storm'} />
    {map === 'storm' && <button type="button" className={`lp-main${on.models ? ' on' : ''}`} aria-pressed={!!on.models} onClick={allTracks}>{on.models ? 'Hide the model tracks' : "Show every model's track"}</button>}
    <h3>Go to</h3><div className="lp-chips small">{map === 'storm' && <button type="button" className={m.view?.storm ? '' : 'on'} onClick={() => set(['map', 'view', 'storm'], null)}>Follow the storm</button>}{MAP_VIEWS.map(([name, la, lo, z]) => <button key={name} type="button" onClick={() => set(['map', 'view', map], [la, lo, z])}>{name}</button>)}</div>
    <PlaceBox set={(p) => set(['map', 'view', map], [p.lat, p.lon, 9.6])} hint="Go to a town or postcode" /><p className="lp-hint">Or drag and scroll the map on the stream itself.</p>
    <h3>On the map</h3>{(map === 'radar' ? [['radar', 'Radar'], ['snow', 'Snow on the ground'], ['risk', 'Chance of snow, next 24 hours'], ['lightning', 'Lightning, last hour'], ['warnings', 'Weather warnings'], ['storm', 'Track of the storm'], ['models', "Every model's track"], ['isobars', 'Isobars round the storm'], ['roads', 'Main roads'], ['names', 'Place names']] : [['lightning', 'Lightning, last hour'], ['warnings', 'Weather warnings'], ['roads', 'Main roads'], ['names', 'Place names']]).map(([k, n2]) => <Switch key={k} on={k === 'names' || k === 'radar' ? on[k] !== false : on[k]} set={(v) => layer(k, v)}>{n2}</Switch>)}
    {map === 'radar' && <><h3>Ground</h3><Chips small all={[['dark', 'Dark'], ['light', 'Light'], ['photo', 'Satellite photo']]} on={m.base || 'dark'} pick={(v) => set(['map', 'base'], v)} /></>}
  </section>);
}
function DrawTab({ show, set }) {
  const t = show.tool || {}, put = (o) => set(['tool'], { c: '#ffffff', w: 6, m: 'L', ...t, ...o }), d = show.draw || {}, all = ['map', 'screen'].flatMap((on) => Object.entries(d[on] || {}).filter(([, o]) => o).map(([id, o]) => [on, id, o.by || 0])).sort((a, b) => a[2] - b[2]);
  return (<section><p className="lp-hint">Pick a tool, then draw on the stream&apos;s window, or on an iPad with the stream open. On a map it stays fixed to the ground.</p>
    <div className="lp-tools">{TOOLS.map(([k, n]) => <button key={k} type="button" className={t.k === k ? 'on' : ''} aria-pressed={t.k === k} onClick={() => put({ k: t.k === k ? null : k })}>{n}</button>)}</div>
    {t.k && <button type="button" className="lp-main" onClick={() => put({ k: null })}><Check size={18} />Stop drawing</button>}
    {t.k === 'mark' && <><h3>Symbol</h3><Chips small all={MARKS} on={t.m || 'L'} pick={(m) => put({ m })} /></>}
    <h3>Colour</h3><div className="lp-inks">{INKS.map((c) => <button key={c} type="button" aria-label={c} className={(t.c || '#ffffff') === c ? 'on' : ''} style={{ background: c }} onClick={() => put({ c })} />)}</div>
    <Slide label="Thickness" v={t.w || 6} min={3} max={18} step={1} set={(w) => put({ w })} />
    <div className="lp-two"><button type="button" disabled={!all.length} onClick={() => { const [on, id] = all.at(-1); set(['draw', on, id], null); }}><Undo2 size={16} />Undo</button><button type="button" disabled={!all.length} onClick={() => set(['draw'], {})}><Eraser size={16} />Clear all</button></div>
  </section>);
}

/* ── cameras and the way out ── */
const Tiny = ({ stream, cam = {} }) => { const v = useRef(null); useEffect(() => { if (v.current && v.current.srcObject !== stream) { v.current.srcObject = stream || null; v.current.play?.().catch(() => {}); } }, [stream]); return <video ref={v} muted playsInline autoPlay style={{ transform: `rotate(${cam.turn || 0}deg) scaleX(${cam.mirror ? -1 : 1})` }} />; };
function CopyLink({ text, children }) { const [ok, setOk] = useState(false); return <button type="button" className="lp-btn" onClick={async () => { try { await navigator.clipboard.writeText(text); } catch { const i = document.createElement('textarea'); i.value = text; document.body.append(i); i.select(); document.execCommand('copy'); i.remove(); } setOk(true); setTimeout(() => setOk(false), 1800); }}>{ok ? <Check size={15} /> : <Copy size={15} />}{ok ? 'Copied' : children}</button>; }
function Cams({ show, set, link, who, keys, renew, go }) {
  const rx = useMemo(() => createReceiver(link, false), [link]); useEffect(() => () => rx.stop(), [rx]);
  const got = useSyncExternalStore(rx.subscribe, rx.get), here = who.filter((w) => w.as === 'camera'), [sure, setSure] = useState(false), at = `${window.location.origin}/LiveStream`, cam = `${at}?camera=${keys.camera}`, out = `${at}?show=${keys.screen}`;
  return (<section>
    {here.map((w) => { const c = show.cams?.[w.device] || {}, laid = Object.entries(show.over || {}).find(([, o]) => o?.type === 'cam' && o.device === w.device), put = (k, v) => set(['cams', w.device, k], v); return (<article key={w.id} className="lp-cam"><div className="pic"><Tiny stream={got[w.device]?.stream} cam={c} />{!got[w.device]?.stream && <span>Connecting…</span>}</div><div className="more"><Text v={c.name || w.name || 'Phone'} set={(v) => put('name', v)} /><p>{[w.info?.w && w.info?.h ? `${w.info.w} × ${w.info.h}` : null, w.info?.battery != null ? `battery ${w.info.battery}%` : null].filter(Boolean).join(' · ')}</p>
      <div className="row"><button type="button" onClick={() => put('turn', ((c.turn || 0) + 90) % 360)}>Turn</button><button type="button" className={c.mirror ? 'on' : ''} onClick={() => put('mirror', !c.mirror)}>Mirror</button><button type="button" className={c.fit === 'fill' ? 'on' : ''} onClick={() => put('fit', c.fit === 'fill' ? null : 'fill')}>Fill</button><button type="button" className={c.sound ? 'on' : ''} aria-label="Sound" onClick={() => { put('sound', !c.sound); if (!c.sound) link.say(w.id, { mic: true }); }}>{c.sound ? <Volume2 size={15} /> : <VolumeX size={15} />}</button></div></div>
      {w.info?.lenses?.length > 1 && <Chips small all={w.info.lenses.map((l) => [l.id, l.name])} on={w.info.lens} pick={(id) => link.say(w.id, { lens: id })} />}
      <Slide label="Zoom" v={c.zoom || 1} min={1} max={4} step={0.1} set={(v) => put('zoom', v)} say={(v) => `${v.toFixed(1)}×`} />
      <button type="button" className="lp-btn full" onClick={() => { let id = (show.order || []).find((s) => show.scenes?.[s]?.layout === 'full' && show.scenes[s].slots?.[0]?.type === 'camera' && show.scenes[s].slots[0].device === w.device); if (!id) { id = newId('s'); set([[['scenes', id], { name: c.name || w.name || 'Camera', layout: 'full', slots: { 0: { type: 'camera', device: w.device } } }], [['order'], [...(show.order || []), id]]]); } go(id); }}><MonitorPlay size={15} />Whole screen</button>
      <button type="button" className={`lp-btn full${laid?.[1].on ? ' on' : ''}`} aria-pressed={!!laid?.[1].on} onClick={() => (laid ? set(['over', laid[0], 'on'], !laid[1].on) : set(['over', newId('o')], { ...newOverlay('cam'), device: w.device, find: true }))}><Layers size={15} />{laid?.[1].on ? 'Take it off the map' : 'Lay it over the map'}</button></article>); })}
    <h3>{here.length ? 'Add another iPhone or iPad' : 'Add an iPhone or iPad'}</h3><div className="lp-qr"><Qr text={cam} size={176} /><div><p>Point its camera at the code, open the link and press Start. Keep it on the same Wi-Fi as this computer.</p><CopyLink text={cam}>Copy the link</CopyLink></div></div>
    <h3>Send the stream to OBS</h3><p className="lp-hint">In OBS add a Browser source with this link, 1920 wide and 1080 high. Anyone with the link can see the stream&apos;s picture, so keep it to yourself.</p><CopyLink text={out}>Copy the OBS link</CopyLink>
    <h3>New links</h3>{sure ? <div className="lp-two"><button type="button" onClick={() => { renew(); setSure(false); }}><RefreshCw size={15} />Yes, change them</button><button type="button" onClick={() => setSure(false)}>Keep them</button></div> : <button type="button" className="lp-btn" onClick={() => setSure(true)}><RefreshCw size={15} />Change both links</button>}{sure && <p className="lp-hint">Phones and OBS then need the new ones.</p>}
  </section>);
}

/* ── the look ── */
function Look({ show, set }) {
  const t = show.theme || {}, put = (k, v) => set(['theme', k], v);
  return (<section><h3>Festive theme</h3><Chips all={FESTIVE} on={t.festive || 'none'} pick={(v) => put('festive', v)} /><h3>Weather theme</h3><Chips all={WEATHER} on={t.weather || 'none'} pick={(v) => put('weather', v)} /><p className="lp-hint">One of each can be on at the same time. Nothing moves in them.</p>
    <h3>Border</h3><Chips small all={[['wide', 'Wide'], ['slim', 'Slim'], ['none', 'None']]} on={t.edge || 'wide'} pick={(v) => put('edge', v)} />
    <h3>Overlays and cards</h3><Chips small all={[['light', 'Light'], ['dark', 'Dark']]} on={t.look || 'light'} pick={(v) => put('look', v)} /></section>);
}

const TABS = [['scenes', 'Scenes', LayoutGrid], ['over', 'Overlays', Layers], ['map', 'Map', MapIcon], ['warn', 'Warnings', TriangleAlert], ['draw', 'Draw', PenLine], ['cams', 'Cameras', Camera], ['music', 'Music', Music2], ['look', 'Look', Palette]];
export default function Panel({ link, snap, keys, renew, openStage }) {
  const { show, who, state } = snap, [tab, setTab] = useState('scenes'), set = link.set;
  const names = useMemo(() => { const n = {}; for (const [d, c] of Object.entries(show.cams || {})) if (c?.name) n[d] = c.name; for (const w of who) if (w.as === 'camera' && !n[w.device]) n[w.device] = w.name || 'Phone'; return n; }, [show.cams, who]), cams = useMemo(() => Object.fromEntries(who.filter((w) => w.as === 'camera').map((w) => [w.device, w])), [who]);
  const go = (id) => goLive(link, id), stage = who.some((w) => (w.as === 'stage' && w.device !== DATA) || w.as === 'screen');
  const P = { show, set, link, who, keys, renew, go, cams, names };
  return (<div className="lp"><header className="lp-top"><img src="/logo.png" alt="" /><b>Live stream</b><span className={state === 'on' ? (stage ? 'ok' : 'idle') : 'bad'}>{state !== 'on' ? 'Joining again…' : stage ? 'Connected' : 'Stream window closed'}</span>{!stage && <button type="button" onClick={openStage} aria-label="Open the stream's window"><ExternalLink size={16} /></button>}</header>
    <nav className="lp-tabs">{TABS.map(([k, n, Icon]) => <button key={k} type="button" className={tab === k ? 'on' : ''} aria-pressed={tab === k} onClick={() => setTab(k)}><Icon size={18} />{n}{k === 'cams' && Object.keys(cams).length > 0 && <i>{Object.keys(cams).length}</i>}{k === 'draw' && show.tool?.k && <i className="dot" />}</button>)}</nav>
    <main>{tab === 'scenes' && <Scenes {...P} />}{tab === 'over' && <Over {...P} />}{tab === 'map' && <MapTab {...P} />}{tab === 'warn' && <WarnTab {...P} />}{tab === 'draw' && <DrawTab {...P} />}{tab === 'cams' && <Cams {...P} />}{tab === 'music' && <MusicTab {...P} />}{tab === 'look' && <Look {...P} />}</main></div>);
}
/** A scene goes on air, with the next number for its transition. */
export function goLive(link, id) { const s = link.get().show; if (!s?.scenes?.[id]) return; const back = s.away?.on ? [[['away', 'on'], false], [['read'], null]] : []; if (s.live !== id) back.push([['cut'], (Number(s.cut) || 0) + 1], [['live'], id]); if (back.length) link.set(back); }
/** Keys 1 to 9 put the first nine scenes on air. */
export function useSceneKeys(link) {
  useEffect(() => { const k = (e) => { if (e.ctrlKey || e.metaKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(e.target?.tagName || '')) return; const n = Number(e.key); if (n >= 1 && n <= 9) { const s = link.get().show, id = (s?.order || []).filter((x) => s.scenes?.[x])[n - 1]; if (id) goLive(link, id); } }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [link]);
}
export const firstShow = () => structuredClone(START);
