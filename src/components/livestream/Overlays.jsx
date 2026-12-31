/* What can be laid over the stream (30 Dec 2026). Each is a small plate in the site's look; the ones about the weather read the site's own live figures and stay
   away while they have none. An overlay comes and goes with the entrance the panel has picked. */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import WxIcon from '@/components/location/WxIcon';
import { useWarnings } from '@/hooks/useWarnings';
import { rankOf, spanWords } from '@/lib/warningRules';
import { RADAR_FAMILIES } from '@/lib/modelViewer';
import { compass, sunTimes, ukDay, hhmm } from '@/lib/ukvLocation';
import { round } from '@/lib/stormTracker';
import { inside, useAir, useCities, useClock, usePlaceNow, useStorm, useStrikes, useTowns, useTracks } from './live';
import { sees, wanted, warnKey } from './air';
import { chanceAt, useFrost } from './frost';
import { snowAt, snowMix, useSnow } from './snow';
import { AREAS, H, W, inPart, ofUk, showsIn } from './model';
import { qr } from './qr';
import { Camera, Own, useOwn } from './Camera';
import { nowMs } from './clock';

const FMT = (o) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', ...o });
const HMS = FMT({ hour: '2-digit', minute: '2-digit', second: '2-digit' }), HM = FMT({ hour: '2-digit', minute: '2-digit' }), DAY = FMT({ weekday: 'long', day: 'numeric', month: 'long' }), WHEN = FMT({ weekday: 'long', hour: '2-digit', minute: '2-digit' });
const linesOf = (t) => String(t || '').split('\n').map((x) => x.trim()).filter(Boolean);
export const WARN_ICON = (t) => { const k = String(t || '').toLowerCase(); return /thunder/.test(k) ? 'thunder' : /snow/.test(k) ? 'heavySnow' : /ice/.test(k) ? 'freezingRain' : /rain/.test(k) ? 'heavyRain' : /wind/.test(k) ? 'windy' : /fog/.test(k) ? 'fog' : /heat/.test(k) ? 'hot' : 'overcast'; };
const Badge = ({ cond, day = true, size = 58 }) => <span className="ls-badge" style={{ width: size, height: size }}><WxIcon cond={cond} day={day} size={size * 0.78} /></span>;

export function useLeft(to) {
  const now = useClock(1000), ms = Date.parse(to) - now;
  if (!Number.isFinite(ms)) return null;
  const s = Math.max(0, Math.ceil(ms / 1000)), d = Math.floor(s / 86400), two = (x) => String(x).padStart(2, '0');
  return { over: ms <= 0, days: d, text: `${s >= 3600 ? `${two(Math.floor((s % 86400) / 3600))}:` : ''}${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}` };
}
/** The next midnight of a New Year, for a countdown that was given no time. */
export const midnight = () => { const n = new Date(nowMs()), y = n.getMonth() > 5 ? n.getFullYear() + 1 : n.getFullYear(); return new Date(y, 0, 1).toISOString(); };

const Two = ({ o, kind }) => <div className={`ls-card ${kind}`}><b>{o.title}</b>{o.text && <span>{o.text}</span>}</div>;
const List = ({ o, mark }) => (<div className="ls-card list"><b>{o.title}</b><ol>{linesOf(o.text).slice(0, 8).map((x, i) => <li key={i}><i>{mark ? i + 1 : ''}</i>{x}</li>)}</ol></div>);

/* the warnings that the show wants (the panel's Warnings), and the time by the minute for those that begin or end */
function useWanted(show) {
  const { mergedActive, mergedUpcoming } = useWarnings({ poll: 120e3 }), now = useClock(60e3);
  return useMemo(() => wanted([...mergedActive, ...mergedUpcoming], show?.warn, now), [mergedActive, mergedUpcoming, show?.warn, now]);
}
function Ticker({ o, show }) {
  const warns = useWanted(show), s = useStrikes(), storm = useStorm(), box = useRef(null), [secs, setSecs] = useState(40);
  const items = useMemo(() => {
    const own = linesOf(o.text);
    if (!o.auto) return own;
    const auto = [];
    if (storm) auto.push(`${storm.name}: ${Math.round(storm.here.hpa)} hPa${storm.go ? `, moving ${storm.go.toward} at ${Math.round(storm.go.kmh / 1.609)} mph` : ''}`);
    for (const w of warns.slice(0, 12)) auto.push(`${w.severity} warning of ${String(w.type || '').toLowerCase()}: ${spanWords(w)}`);
    if (s) auto.push(`Lightning in and around the UK and Ireland: ${s.lastHour} in the last hour, ${s.today} today`);
    if (!warns.length && !show?.warn) auto.push('No weather warnings in force');
    return [...own, ...auto];
  }, [o.text, o.auto, warns, s?.lastHour, s?.today, storm]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = items.join('|');
  useEffect(() => { if (box.current) setSecs(Math.max(14, box.current.scrollWidth / 2 / 110)); }, [key]);
  return (<div className="ls-ticker"><strong>{o.tag || 'Latest'}</strong><div><p ref={box} style={{ animationDuration: `${secs}s` }}>{[0, 1].map((k) => <span key={k} aria-hidden={k === 1}>{items.map((x, i) => <em key={i}>{x}</em>)}</span>)}</p></div>
    {o.next && <div className="next">{o.ends > 0 && <i key={o.ends} style={{ animationDuration: `${o.ends - o.from}ms`, animationDelay: `${Math.min(0, o.from - nowMs())}ms` }} />}<small>Next</small><b>{o.next}</b></div>}</div>);
}
function Clock({ o }) { const now = useClock(1000); return <div className="ls-card clock"><b>{(o.secs ? HMS : HM).format(now)}</b>{o.day && <span>{DAY.format(now)}</span>}</div>; }
function Countdown({ o }) { const left = useLeft(o.to || midnight()); if (!left) return null; return <div className="ls-card countdown"><span>{o.title}</span><b>{left.days > 0 ? <>{left.days}<small>{left.days === 1 ? 'day' : 'days'}</small></> : null}{left.text}</b></div>; }
function Social({ o }) {
  const all = linesOf(o.text), now = useClock(1000), x = all[Math.floor(now / 6000) % Math.max(1, all.length)] || '', [a, ...b] = x.split(':');
  return <div className="ls-card social" key={x}><span>{b.length ? a : 'Follow'}</span><b>{b.length ? b.join(':').trim() : a}</b></div>;
}
export function Qr({ text, size = 190 }) {
  const g = useMemo(() => { try { return qr(text || ' '); } catch { return null; } }, [text]);
  if (!g) return null;
  const n = g.length; let d = ''; g.forEach((r, y) => r.forEach((q, x) => { if (q) d += `M${x} ${y}h1v1h-1z`; }));
  return <svg viewBox={`-3 -3 ${n + 6} ${n + 6}`} width={size} height={size} shapeRendering="crispEdges" className="ls-qr"><rect x="-3" y="-3" width={n + 6} height={n + 6} fill="#fff" /><path d={d} fill="#0b2341" /></svg>;
}
function WarnCount({ show }) {
  const all = useWanted(show), n = [3, 2, 1].map((r) => all.filter((w) => rankOf(w) === r).length);
  return <div className="ls-card counts"><span>Weather warnings</span><p>{[['Red', '#dc2626'], ['Amber', '#f97316'], ['Yellow', '#facc15']].map(([k, c], i) => <i key={k} className={n[i] ? '' : 'nil'}><em style={{ background: c, color: i === 2 ? '#3b2a00' : '#fff' }}>{n[i]}</em>{k}</i>)}</p></div>;
}
function WarnCard({ o, show, set, canMove }) {
  const all = useWanted(show), now = useClock(1000);
  if (!all.length) return <div className="ls-card"><b>{show?.warn ? 'No warnings to show' : 'No weather warnings in force'}</b></div>;
  const w = all[o.which === 'Most serious' ? 0 : Math.floor(now / 9000) % all.length], r = rankOf(w);
  return (<div className={`ls-card warn r${r}`} key={w.id || spanWords(w) + w.type} role={canMove ? 'button' : undefined} data-press={canMove ? '1' : undefined} onClick={canMove ? () => set(['read'], warnKey(w)) : undefined}><header><Badge cond={WARN_ICON(w.type)} size={70} /><div><b>{w.severity} warning</b><span>{w.type}</span></div></header><p>{spanWords(w)}</p>{all.length > 1 && o.which !== 'Most serious' && <footer>{all.map((x, i) => <i key={i} className={x === w ? 'on' : ''} />)}</footer>}</div>);
}
function Strikes() {
  const s = useStrikes(), last = useRef(null), [hit, setHit] = useState(0);
  useEffect(() => { if (s?.newest && last.current && s.newest > last.current) setHit((x) => x + 1); if (s?.newest) last.current = s.newest; }, [s?.newest]);
  if (!s) return null;
  return <div className="ls-card strikes"><Badge key={hit} cond="thunder" size={76} /><div><span>Lightning strikes today</span><b>{s.today.toLocaleString('en-GB')}</b><em>{s.lastHour.toLocaleString('en-GB')} in the last hour, in and around the UK and Ireland</em></div></div>;
}
function Place({ o }) {
  const n = usePlaceNow(o.place);
  if (!n) return null;
  return <div className="ls-card place"><Badge cond={n.cond} day={n.day} size={92} /><div><span>{o.place.name}</span><b>{n.temp}°</b></div><dl>{n.feels != null && <><dt>Feels like</dt><dd>{n.feels}°</dd></>}<dt>Wind</dt><dd>{n.wind} mph</dd><dt>Gusts</dt><dd>{n.gust} mph</dd></dl></div>;
}
function Cities({ o }) {
  const all = useCities(); if (!all.length) return null; const wind = o.shows === 'Wind gusts';
  return <div className="ls-card cities">{all.slice(0, 10).map((c) => <div key={c.name}><span>{c.name}</span>{wind ? <svg viewBox="-12 -12 24 24" width="40" height="40"><path d="M0-10L7 8 0 4-7 8Z" fill="currentColor" transform={`rotate(${(c.now.dir || 0) + 180})`} /></svg> : <Badge cond={c.now.cond} day={c.now.day} size={52} />}<b>{wind ? c.now.gust : `${c.now.temp}°`}{wind && <small>mph</small>}</b></div>)}</div>;
}
function Board({ what }) {
  const all = useCities(); if (!all.length) return null; const w = what === 'windiest', top = [...all].sort((a, b) => (w ? b.now.gust - a.now.gust : a.now.temp - b.now.temp)).slice(0, 6), most = Math.max(...top.map((c) => c.now.gust), 1);
  return <div className="ls-card board"><b>{w ? 'Windiest cities now' : 'Coldest cities now'}</b>{top.map((c) => <p key={c.name}><span>{c.name}</span>{w && <i style={{ width: `${(c.now.gust / most) * 150}px` }} />}<em>{w ? `${c.now.gust} mph` : `${c.now.temp}°`}</em></p>)}</div>;
}
function Gust({ o }) {
  const n = usePlaceNow(o.place); if (!n) return null; const f = Math.min(1, n.gust / 100), a = (x) => Math.PI * (0.8 + 1.4 * x), P = (x, r) => `${(100 + Math.cos(a(x)) * r).toFixed(1)} ${(100 + Math.sin(a(x)) * r).toFixed(1)}`, arc = (u, v) => `M${P(u, 78)}A78 78 0 ${v - u > 0.714 ? 1 : 0} 1 ${P(v, 78)}`;
  return <div className="ls-card gust"><span>{o.place.name}</span><svg viewBox="0 0 200 170" width="250"><path d={arc(0, 1)} className="rail" /><path d={arc(0, Math.max(0.01, f))} stroke={n.gust >= 70 ? '#dc2626' : n.gust >= 50 ? '#f97316' : n.gust >= 35 ? '#eab308' : '#0ea5e9'} /><path d="M100 46L107 62 100 58 93 62Z" transform={`rotate(${(n.dir || 0) + 180} 100 100)`} className="dir" /><text x="100" y="104">{n.gust}</text><text x="100" y="130" className="u">mph gusts</text><text x="100" y="158" className="u">Wind {n.wind} mph {compass(n.dir)}</text></svg></div>;
}
function StormFacts() {
  const s = useStorm(); if (!s) return null;
  return <div className="ls-card facts"><b>{s.name}</b><dl><dt>Central pressure</dt><dd>{Math.round(s.here.hpa)} hPa</dd>{s.go && <><dt>Moving</dt><dd>{s.go.toward}, {Math.round(s.go.kmh / 1.609)} mph</dd></>}{s.change != null && <><dt>Next six hours</dt><dd>{s.change < 0 ? `${-s.change} hPa deeper` : s.change > 0 ? `${s.change} hPa weaker` : 'Holding steady'}</dd></>}<dt>From the UK</dt><dd>{s.away < 25 ? 'Over or beside it' : `${round(s.away)} miles`}</dd>{s.gust > 0 && <><dt>Strongest gust forecast</dt><dd>{Math.round(s.gust)} mph</dd></>}</dl></div>;
}
function StormEta() {
  const s = useStorm(), now = useClock(60e3); if (!s) return null; const h = s.arrives ? (s.arrives - now) / 36e5 : null;
  return <div className="ls-card eta"><span>{s.name}</span><b>{h == null ? 'Forecast to miss the UK' : h > 1 ? `Reaches the UK in about ${Math.round(h)} hours` : h > -1 ? 'Reaching the UK now' : s.away < 60 ? 'Over the UK' : 'Has crossed the UK'}</b>{h > 1 && <em>Around {WHEN.format(Math.round(s.arrives / 36e5) * 36e5)}</em>}</div>;
}
function Sun({ o }) {
  const now = useClock(60e3), t = o.place?.lat != null ? sunTimes(ukDay(now), o.place.lat, o.place.lon) : null; if (!t?.rise || !t?.set) return null;
  return <div className="ls-card sun"><span>{o.place.name}</span><p><Badge cond="sunrise" size={64} /><b>{hhmm(+t.rise)}</b><Badge cond="sunset" size={64} /><b>{hhmm(+t.set)}</b></p></div>;
}
function Key() {
  const css = (c) => (Array.isArray(c) ? `rgb(${c.slice(0, 3).join(',')})` : c);
  return <div className="ls-card key"><span>Radar: light to heavy</span>{RADAR_FAMILIES.filter((f) => f.short !== 'ice').map((f) => { const st = (f.scale.stops || []).map((s) => css(s[1])).filter(Boolean); return <p key={f.name}><em>{f.name}</em><i style={{ background: `linear-gradient(90deg,${st.join(',')})` }} /></p>; })}</div>;
}
function Snow({ o }) {
  const s = useSnow(), all = useTowns(), air = useAir(), now = useClock(60e3), at = air ?? Math.round(now / 3e5) * 3e5, f = useMemo(() => snowMix(s, at), [s, at]), part = o.area === AREAS[1];
  const top = useMemo(() => (f ? all.filter((t) => (part ? inPart(t.lat, t.lon) : !o.view || sees(o.view, t.lat, t.lon))).map((t) => ({ ...t, cm: Math.round(snowAt(f, t.lat, t.lon) ?? 0) })).filter((t) => t.cm >= 1).sort((a, b) => b.cm - a.cm || (b.n || 0) - (a.n || 0)).slice(0, 8) : []), [f, all, part, o.view]);
  if (!f || !all.length) return null; const most = Math.max(5, top[0]?.cm || 0);
  return <div className="ls-card board snow"><b>Snow on the ground</b><span>Towns, {f.ms > now + 36e5 ? 'forecast for ' : ''}{HM.format(Math.round(f.ms / 3e5) * 3e5)}</span>{top.length ? top.map((t) => <p key={t.name + t.lat}><span>{t.name}</span><i style={{ width: `${(t.cm / most) * 150}px` }} /><em>{t.cm} cm</em></p>) : <p className="none">None of 1 cm or more in any town</p>}</div>;
}
function Models() {
  const all = useTracks(), s = useStorm(); if (!all?.length) return null; const j = all.filter((m) => m.off != null), most = Math.max(1, ...j.map((m) => m.off));
  return <div className="ls-card board models"><b>Which model has {s?.name || 'it'} right?</b><span>How far each has been from the real centre, on average</span>{all.map((m, i) => <p key={m.id}><strong>{m.off == null ? '' : i + 1}</strong><u style={{ background: m.colour }} /><span>{m.name}</span>{m.off == null ? <small>too new to judge</small> : <><i style={{ width: `${(m.off / most) * 110}px`, background: m.colour }} /><em>{m.off} miles</em></>}</p>)}</div>;
}
/* the towns likeliest to see snow in the next 24 hours, each with its likeliest three hours */
const H3 = new Intl.DateTimeFormat('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
/* seven of them, none next door to another that is on the list already; Luton always, in its place by its own chance */
export function apart(list, n = 7) { const out = [], own = list.find((t) => t.name === 'Luton'); for (const t of list) { if (!out.some((x) => Math.hypot((x.lat - t.lat) * 69, (x.lon - t.lon) * 42) < 14)) out.push(t); if (out.length >= n) break; } if (own && !out.includes(own)) out.splice(n - 1, out.length, own); return out; }
function Odds({ o }) {
  const f = useFrost(), all = useTowns(), part = o.area === AREAS[1];
  const top = useMemo(() => (f ? apart(all.filter((t) => ofUk(t) && (!part || inPart(t.lat, t.lon))).map((t) => ({ ...t, ...chanceAt(f, t.lat, t.lon) })).filter((t) => t.p >= 5 || (t.name === 'Luton' && t.p >= 1)).sort((a, b) => b.p - a.p || b.n - a.n)) : []), [f, all, part]);
  if (!f) return null;
  return <div className="ls-card board odds"><b>Most likely to {f.watch ? 'have snow settle' : 'see snow'}</b><span>{f.watch ? `Chance of 1 cm or more, ${f.days}` : 'Towns, the highest chance in three hours'}</span>{top.length ? top.map((t) => <p key={t.name + t.lat}><span>{t.name}<small>{t.ms ? `${H3.format(t.start ?? t.ms - 3 * 36e5)} to ${HM.format(t.ms)}` : ''}</small></span><i style={{ width: `${t.p * 1.2}px` }} /><em>{t.p}%</em></p>) : <p className="none">5% or more in no town</p>}</div>;
}

/* the camera outside, laid over the map (31 Dec 2026, the user: "add a option to overlay my camera of outside onto this as well"): a phone's or this
   computer's, the away mode's too. It is left out while the very same camera fills the scene. */
const deviceOf = (o, cams) => o.device || Object.keys(cams || {}).sort()[0] || null;
const filled = (show, scene, cams) => Object.values(show.scenes?.[scene]?.slots || {}).filter((s) => s?.type === 'camera').map((s) => deviceOf(s, cams));
/** The phones whose picture lies over a scene now. */
export const camsOver = (show, scene, cams) => Object.values(show.over || {}).filter((o) => o?.type === 'cam' && o.device !== 'own' && showsIn(o, scene)).map((o) => deviceOf(o, cams)).filter((d) => cams?.[d] && !filled(show, scene, cams).includes(d));
function Cam({ o, show, canMove, cams, sound, scene }) {
  const mine = useOwn('webcam'), own = o.device === 'own', d = own ? null : deviceOf(o, cams), got = own ? mine : cams?.[d]?.stream;
  if ((!got && !canMove) || (!own && filled(show, scene, cams).includes(d))) return null;
  return (<div className={`ls-cambox ${(o.shape || 'Wide').toLowerCase()}${show.read ? ' small' : o.mid ? ' mid' : ''}`}><div className="pic">{own ? <Own kind="webcam" canMove={canMove} cam={{ fit: 'fill' }} /> : <Camera stream={got} cam={{ fit: 'fill', ...show.cams?.[d] }} sound={sound && !!show.cams?.[d]?.sound} wait={o.device ? `Waiting for ${show.cams?.[d]?.name || 'the camera'}` : 'Waiting for a camera'} />}</div>{o.title && <p><i />{o.title}</p>}</div>);
}
function Towns({ o, show }) {
  const all = useTowns(), areas = Object.values(show.draw?.map || {}).filter((s) => s?.k === 'area' && s.done), key = JSON.stringify(areas.map((a) => a.pts));
  /* the biggest first; what lies within 13 miles of one already named (the boroughs of London) is left out */
  const got = useMemo(() => all.filter((t) => areas.some((a) => inside(a.pts, t.lat, t.lon))).sort((a, b) => (b.n || 0) - (a.n || 0)).reduce((l, t) => (l.length < 14 && !l.some((o) => Math.hypot((o.lat - t.lat) * 69, (o.lon - t.lon) * 42) < 13) ? [...l, t] : l), []), [all, key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!got.length) return null;
  return <div className="ls-card list towns"><b>{o.title}</b><ul>{got.map((t) => <li key={t.name + t.lat}>{t.name}</li>)}</ul></div>;
}
const KINDS = {
  headline: ({ o }) => <Two o={o} kind="headline" />, nametag: ({ o }) => <Two o={o} kind="nametag" />, breaking: ({ o }) => <div className="ls-breaking"><strong>{o.tag || 'Breaking'}</strong><p>{o.title}</p></div>, ticker: Ticker,
  location: ({ o }) => <div className="ls-card location"><svg viewBox="-16 -36 32 38" width="34"><path d="M0 0C-9-13-14-19-14-27a14 14 0 0 1 28 0C14-19 9-13 0 0ZM0-32a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11Z" fillRule="evenodd" fill="#e11d48" transform="translate(0 4)" /></svg><div><b>{o.title}</b>{o.text && <span>{o.text}</span>}</div></div>,
  points: ({ o }) => <List o={o} />, upnext: ({ o }) => <List o={o} mark />, comment: ({ o }) => <div className="ls-card comment"><span>{o.title}<em>{o.from}</em></span><p>{o.text}</p></div>, words: ({ o }) => <div className="ls-words">{o.title}</div>,
  live: ({ o }) => <div className="ls-live"><i />{o.title || 'Live'}</div>, logo: () => <img className="ls-logo" src="/logo.png" alt="MyWeatherUK" />, clock: Clock, countdown: Countdown, social: Social,
  qr: ({ o }) => <div className="ls-card qr"><Qr text={o.link} />{o.title && <span>{o.title}</span>}</div>, picture: ({ o }) => (o.url ? <img className="ls-pic" src={o.url} alt="" /> : null), frame: ({ o }) => <div className="ls-frame" style={{ borderColor: o.colour || '#0f2f57' }} />,
  warncount: WarnCount, warncard: WarnCard, strikes: Strikes, place: Place, cities: Cities, gust: Gust, windiest: () => <Board what="windiest" />, coldest: () => <Board what="coldest" />, storm: StormFacts, stormeta: StormEta, sun: Sun, key: Key, towns: Towns, snow: Snow, odds: Odds, models: Models, cam: Cam,
};
const HANG = { t: 0, c: 50, b: 100, l: 0, r: 100 };

/** Where an overlay stands clear of all the others, the time on the map and a warning read out: null while its own place is free, else [x, y, hang]:
    down its own side first, then the others. */
function spotFor(e, o, k, stage, only = null) {
  const all = e.parentElement;
  const at = stage.getBoundingClientRect(), rect = (n) => { const r = n.getBoundingClientRect(); return [(r.left - at.left) / k, (r.top - at.top) / k, (r.right - at.left) / k, (r.bottom - at.top) / k]; };
  const there = [...all.children].filter((n) => n !== e && !n.classList.contains('t-frame') && (!only || only(n))).concat([...stage.querySelectorAll('.ls-scene[data-on="1"] .ls-stamp, .ls-read')]).map(rect), s = o.s || 1, w = e.offsetWidth * s, h = e.offsetHeight * s;
  const box = (x, y, hang) => { const a = hang === 'cc' ? 'cc' : hang, l = (x / 100) * W - (w * (HANG[a[1]] ?? 0)) / 100, u = (y / 100) * H - (h * (HANG[a[0]] ?? 0)) / 100; return [l, u, l + w, u + h]; }, free = (b) => b[0] >= 0 && b[1] >= 0 && b[2] <= W && b[3] <= H && !there.some((r) => b[0] < r[2] + 16 && b[2] > r[0] - 16 && b[1] < r[3] + 16 && b[3] > r[1] - 16);
  if (free(box(o.x, o.y, o.hang))) return null;
  const side = o.x < 34 ? 'l' : o.x > 66 ? 'r' : 'c', X = { l: 4, c: 50, r: 96 }, down = o.hang?.[0] !== 'b', ys = Array.from({ length: 45 }, (_, i) => 6 + i * 2);
  for (const c of [side, 'r', 'l', 'c']) for (const y of down ? ys : ys.map((v) => 100 - v)) { const g = `${down ? 't' : 'b'}${c}`; if (free(box(X[c], y, g))) return [X[c], y, g]; }
  return null;
}
/* one overlay: it stays a moment after it is taken away, for its way out */
function Laid({ id, o, on, how, show, canMove, set, k, cams, sound, scene }) {
  const [here, setHere] = useState(on), kept = useRef(o), el = useRef(null), grip = useRef(null);
  if (o) kept.current = o;
  useEffect(() => { if (on) { setHere(true); return undefined; } const t = setTimeout(() => setHere(false), 1050); return () => clearTimeout(t); }, [on]);
  /* a new one looks for a place where nothing stands yet, now that its size is known: its own place first, then down that side, then the others */
  useEffect(() => {
    if (!on || !o?.find || !canMove) return undefined;
    let was = '', same = 0, tries = 0, t = null;             // looked at once its size stands still: some grow when their numbers arrive
    const look = () => {
      const now = `${el.current?.offsetWidth}x${el.current?.offsetHeight}`; same = now === was ? same + 1 : 0; was = now; tries += 1;
      if (same < 4 && tries < 24) { t = setTimeout(look, 130); return; }
      const e = el.current, stage = e?.closest('.ls-stage'); if (!stage) return;
      const got = spotFor(e, o, k, stage), ops = [[['over', id, 'find'], null]]; if (got) ops.push([['over', id, 'x'], got[0]], [['over', id, 'y'], got[1]], [['over', id, 'hang'], got[2]]);
      set(ops);
    };
    t = setTimeout(look, 60);
    return () => clearTimeout(t);
  }, [on, o?.find]); // eslint-disable-line react-hooks/exhaustive-deps
  /* the away mode's own cards make room for what the user has put there, such as the clock (the user: "move the storm Eric info card so it doesnt cover the
     current time"): in each window for itself, before it is painted, and again when a card grows */
  const [spot, setSpot] = useState(null), clear = useRef(null), away = id.startsWith('away-'), own = on && ((away && o?.type !== 'ticker') || (o?.type === 'cam' && !!show.read));      // (the camera makes room for a warning that is read)
  clear.current = () => { const e = el.current, stage = e?.closest('.ls-stage'); if (!stage) return; const got = own ? spotFor(e, o, k, stage, away ? null : (n) => !n.dataset.away || n.classList.contains('t-ticker')) : null; setSpot((was) => (String(was) === String(got) ? was : got)); };
  useLayoutEffect(() => { clear.current(); });
  useEffect(() => { if (o?.type !== 'cam') return undefined; const t = setTimeout(() => clear.current(), 700); return () => clearTimeout(t); }, [show.read, o?.type]);      // (once the warning stands still)
  useEffect(() => { if (!own || !here || !el.current) return undefined; const eye = new ResizeObserver(() => clear.current()); eye.observe(el.current); return () => eye.disconnect(); }, [own, here]);
  const it = spot && kept.current ? { ...kept.current, x: spot[0], y: spot[1], hang: spot[2] } : kept.current, Kind = KINDS[it?.type];
  if (!here || !Kind) return null;
  const fixed = it.type === 'ticker' || it.type === 'frame', [v, h] = it.hang === 'cc' ? ['c', 'c'] : [it.hang?.[0] || 't', it.hang?.[1] || 'l'], ox = HANG[h] ?? 0, oy = HANG[v] ?? 0;
  const down = (e) => { if (!canMove || fixed || e.button) return; e.preventDefault(); e.stopPropagation(); grip.current = [e.clientX, e.clientY, it.x, it.y]; };
  const move = (e) => { const g = grip.current; if (!g || (!g.far && Math.hypot(e.clientX - g[0], e.clientY - g[1]) < 5)) return; if (!g.far) { g.far = true; e.currentTarget.setPointerCapture(e.pointerId); } const x = Math.max(0, Math.min(100, g[2] + ((e.clientX - g[0]) / k / W) * 100)), y = Math.max(0, Math.min(100, g[3] + ((e.clientY - g[1]) / k / H) * 100)); set([[['over', id, 'x'], +x.toFixed(2)], [['over', id, 'y'], +y.toFixed(2)]]); };
  const wheel = (e) => { if (canMove && !fixed) set(['over', id, 's'], +Math.max(0.4, Math.min(2.6, (it.s || 1) * (e.deltaY < 0 ? 1.05 : 0.952))).toFixed(3)); };
  return (<div ref={el} data-away={away ? '1' : undefined} className={`ls-laid ${canMove && !fixed ? 'can' : ''} t-${it.type}`} style={fixed ? { left: 0, right: 0, bottom: 0, ...(it.type === 'frame' ? { top: 0 } : {}) } : { left: `${it.x}%`, top: `${it.y}%`, transform: `translate(-${ox}%,-${oy}%) scale(${it.s || 1})`, transformOrigin: `${ox}% ${oy}%` }} onPointerDown={down} onPointerMove={move} onPointerUp={() => { grip.current = null; }} onPointerCancel={() => { grip.current = null; }} onWheel={wheel}>
    <div className={`ls-come c-${it.entrance || how} ${on ? 'in' : 'out'}`}><Kind o={it} show={show} set={set} canMove={canMove} cams={cams} sound={sound} scene={scene} /></div></div>);
}
export default function Overlays({ show, scene, set, canMove, k, cams, sound }) {
  /* the logo stands aside while a page of the website fills the picture: it would lie on the page's own title */
  const over = show.over || {}, seen = useRef(new Map()), at = show.scenes?.[scene], paged = (at?.layout || 'full') === 'full' && at?.slots?.[0]?.type === 'page';
  for (const [id, o] of Object.entries(over)) if (o) seen.current.set(id, true);
  return <div className="ls-overs">{[...seen.current.keys()].map((id) => <Laid key={id} id={id} o={over[id]} on={showsIn(over[id], scene) && !(paged && over[id].type === 'logo')} how={show.entrance || 'frost'} show={show} set={set} canMove={canMove} k={k} cams={cams} sound={sound} scene={scene} />)}</div>;
}
