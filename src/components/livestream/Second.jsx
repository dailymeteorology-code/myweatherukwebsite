/* The data screen: the second of two monitors (31 Dec 2026, two.js). It has its own page for whatever the map on the other monitor is about, at the size of a
   whole screen, and goes by that map's clock: every number is the one of the moment it says. */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import WxIcon from '@/components/location/WxIcon';
import { useWarnings } from '@/hooks/useWarnings';
import { rankOf, spanWords } from '@/lib/warningRules';
import { miles, motion, reachesUk, round, stormAt, toUk } from '@/lib/stormTracker';
import { compass } from '@/lib/ukvLocation';
import { onWeather, useAir, useCities, useClock, useStorm, useStrikes, useTowns, useTracks } from './live';
import { saysOf, sees, wanted, warnKey } from './air';
import { chanceAt, useFrost } from './frost';
import { snowAt, snowMix, useSnow } from './snow';
import { TRANSITIONS, inPart, ofUk } from './model';
import { WARN_ICON, apart } from './Overlays';
import { Backdrop, Edge } from './Theme';
import { painter, sway } from './transitions';
import { crossed, phaseOf, secondOf } from './two';
import './live.css';
import './second.css';

const F = (o) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', ...o }), HM = F({ hour: '2-digit', minute: '2-digit' }), HMS = F({ hour: '2-digit', minute: '2-digit', second: '2-digit' }), DAY = F({ weekday: 'long', day: 'numeric', month: 'long' }), WHM = F({ weekday: 'short', hour: '2-digit', minute: '2-digit' });
/* from one time to another, the day said again where it is another one */
const span = (a, b) => `${WHM.format(a)} to ${(DAY.format(a) === DAY.format(b) ? HM : WHM).format(b)}`;
const HOUR = 36e5, mph = (k) => Math.round(k / 1.609344), rise = (i) => ({ animationDelay: `${120 + i * 45}ms` });
const Icon = ({ cond, day = true, size = 84 }) => <span className="ls-badge" style={{ width: size, height: size }}><WxIcon cond={cond} day={day} size={size * 0.78} /></span>;
const Head = ({ title, sub, icon }) => <header className="l2-head"><img src="/logo.png" alt="MyWeatherUK" />{icon}<div><h1>{title}</h1>{sub && <p>{sub}</p>}</div></header>;
const Clock = () => { const now = useClock(1000); return <div className="l2-clock"><b>{HMS.format(now)}</b><span>{DAY.format(now)}</span></div>; };
/* the moment the map is at, or now; and how it is said */
function useMoment() { const air = useAir(), now = useClock(60e3), at = air ?? Math.round(now / 6e4) * 6e4; return { at, now, says: Math.abs(at - now) < 8 * 6e4 ? `Now, ${HM.format(at)}` : at > now ? `Forecast, ${WHM.format(at)}` : `At ${HM.format(at)}` }; }

/* ── the storm ── */
/** The pressure at its centre, from a day ago to two days ahead, and where on it the map is. */
function Curve({ track, at, now, w = 1700, h }) {
  const L = 92, R = 30, T = 42, B = 46, list = track.filter((p) => p.ms >= now - 24 * HOUR && p.ms <= now + 48 * HOUR); if (list.length < 3) return null;
  const a = list[0].ms, b = list.at(-1).ms, lo = Math.floor((Math.min(...list.map((p) => p.hpa)) - 3) / 10) * 10, hi = Math.ceil((Math.max(...list.map((p) => p.hpa)) + 3) / 10) * 10, x = (ms) => L + ((ms - a) / (b - a)) * (w - L - R), y = (v) => T + ((hi - v) / (hi - lo)) * (h - T - B);
  const path = (l) => `M${l.map((p) => `${x(p.ms).toFixed(1)} ${y(p.hpa).toFixed(1)}`).join('L')}`, mid = stormAt(track, now), here = stormAt(track, Math.max(a, Math.min(b, at))), uk = reachesUk(track);
  const every = (hi - lo) / 10 > 5 ? 20 : 10, lines = []; for (let v = lo; v <= hi; v += every) lines.push(v); const hours = []; for (let t = Math.ceil(a / (6 * HOUR)) * 6 * HOUR; t <= b; t += 6 * HOUR) hours.push(t);
  const X = x(here.ms), said = Math.max(L + 80, Math.min(w - R - 80, X));
  return (<svg className="l2-curve" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={{ aspectRatio: `${w}/${h}` }}>
    {lines.map((v) => <g key={v}><line x1={L} x2={w - R} y1={y(v)} y2={y(v)} className="grid" /><text x={L - 14} y={y(v)} className="v">{v}</text></g>)}
    {hours.map((t) => <text key={t} x={x(t)} y={h - 10} className="t">{new Date(t).getUTCHours() % 12 === 0 || hours.length < 9 ? WHM.format(t) : HM.format(t)}</text>)}
    {uk != null && uk > a && uk < b && <g><line x1={x(uk)} x2={x(uk)} y1={T - 8} y2={h - B} className="uk" /><text x={x(uk) + 12} y={T + 18} className="ukt">Reaches the UK</text></g>}
    <path d={path([...list.filter((p) => p.ms < now), ...(mid ? [mid] : [])])} className="was" /><path d={path([...(mid ? [mid] : []), ...list.filter((p) => p.ms > now)])} className="will" />
    <line x1={X} x2={X} y1={T - 4} y2={h - B} className="at" /><circle cx={X} cy={y(here.hpa)} r="13" className="dot" /><text x={said} y={T - 14} className="says">{Math.round(here.hpa)} hPa</text>
  </svg>);
}
const Fact = ({ k, v, i }) => <div className="l2-fact" style={rise(i)}><span>{k}</span><b>{v}</b></div>;
function arrival(track, now) { const t = reachesUk(track); return t == null ? 'Forecast to miss it' : t > now + HOUR ? WHM.format(Math.round(t / HOUR) * HOUR) : t > now - HOUR ? 'Now' : 'Already has'; }
function Storm() {
  const s = useStorm(), { at, now, says } = useMoment(); if (!s) return <Cities />;
  const p = stormAt(s.track, at) || s.here, go = motion(s.track, p.ms), then = stormAt(s.track, p.ms + 6 * HOUR), change = then ? Math.round(then.hpa) - Math.round(p.hpa) : null, far = miles(toUk(p));
  return (<><Head title={s.name} sub={says} />
    <div className="l2-storm"><div className="l2-big"><b>{Math.round(p.hpa)}<small>hPa</small></b><span>Pressure at its centre</span></div>
      <div className="l2-facts"><Fact i={0} k="Moving" v={go ? `${go.toward}, ${mph(go.kmh)} mph` : 'Hardly at all'} /><Fact i={1} k="From the UK" v={far < 25 ? 'Over or beside it' : `${round(far)} miles`} /><Fact i={2} k="Six hours later" v={change == null ? 'Not known' : change < 0 ? `${-change} hPa deeper` : change > 0 ? `${change} hPa weaker` : 'The same depth'} />
        <Fact i={3} k="Reaches the UK" v={arrival(s.track, now)} /><Fact i={4} k="Strongest gusts then" v={p.gust > 0 ? `${Math.round(p.gust)} mph` : 'Not known'} /><Fact i={5} k="Strongest forecast" v={s.gust > 0 ? `${Math.round(s.gust)} mph` : 'Not known'} /></div></div>
    <section className="l2-plot"><h2>Pressure at its centre, hPa</h2><Curve track={s.track} at={at} now={now} h={430} /></section></>);
}
function Ahead() {
  const s = useStorm(), { at, now } = useMoment(); if (!s) return <Cities />;
  const list = []; for (let t = Math.ceil(now / (6 * HOUR)) * 6 * HOUR; list.length < 7; t += 6 * HOUR) { const p = stormAt(s.track, t); if (!p) break; list.push(p); }
  const near = list.reduce((b, p, i) => (Math.abs(p.ms - at) < Math.abs(list[b].ms - at) ? i : b), 0), on = at > now + 8 * 6e4 && list[near] && Math.abs(list[near].ms - at) <= 3 * HOUR ? near : -1;
  return (<><Head title={`Where ${s.name} goes next`} sub="Its centre, every six hours" />
    <div className="l2-steps">{list.map((p, i) => { const go = motion(s.track, p.ms), far = miles(toUk(p)); return <div key={p.ms} className={i === on ? 'on' : ''} style={rise(i)}><h3>{WHM.format(p.ms)}</h3><b>{Math.round(p.hpa)}<small>hPa</small></b><p>{far < 25 ? 'Over or beside the UK' : `${round(far)} miles from the UK`}</p><p>{p.gust > 0 ? `Gusts to ${Math.round(p.gust)} mph` : ''}</p><p>{go ? `Moving ${go.toward}` : ''}</p></div>; })}</div>
    <section className="l2-plot"><h2>Pressure at its centre, hPa</h2><Curve track={s.track} at={at} now={now} h={390} /></section></>);
}
function Models() {
  const all = useTracks(), s = useStorm(), now = useClock(60e3); if (!s || !all?.length) return <Storm />;
  const most = Math.max(1, ...all.map((m) => m.off || 0));
  return (<><Head title={`Which model has ${s.name} right?`} sub="How far each has been from the real centre so far, on average" />
    <div className="l2-table models"><div className="top"><span>Model</span><span>Miles off, on average</span><span>Centre now</span><span>Reaches the UK</span><span>Newest run</span></div>
      {all.slice(0, 10).map((m, i) => { const p = stormAt(m.points, now); return (<div key={m.id} style={rise(i)}><strong><i>{m.off == null ? '' : i + 1}</i><u style={{ background: m.colour }} />{m.name}</strong><span className="bar">{m.off == null ? <em>Too new to judge</em> : <><i style={{ width: `${(m.off / most) * 74}%`, background: m.colour }} /><b>{m.off}</b></>}</span><span>{p ? `${Math.round(p.hpa)} hPa` : ''}</span><span>{arrival(m.points, now)}</span><span>{WHM.format(m.run)}</span></div>); })}</div></>);
}

/* ── the warnings ── */
function useAllWarnings() { const { mergedActive, mergedUpcoming } = useWarnings({ poll: 60e3 }); return useMemo(() => [...mergedActive, ...mergedUpcoming], [mergedActive, mergedUpcoming]); }
const COLOURS = { 1: ['#facc15', '#2b2000'], 2: ['#f97316', '#fff'], 3: ['#dc2626', '#fff'] };
function Warning({ k, show, all }) {
  const w = all.find((x) => warnKey(x) === k), box = useRef(null), [px, setPx] = useState(40), said = w ? JSON.stringify(saysOf(w)) : '';
  useLayoutEffect(() => { setPx(40); }, [said]);
  /* as large as all of it fits on the one screen: what does not fit would stand in a third column */
  useLayoutEffect(() => { const b = box.current; if (b && px > 19 && (b.scrollWidth > b.clientWidth + 4 || b.scrollHeight > b.clientHeight + 4)) setPx(px - 1); }, [px, said]);
  if (!w) return <Warnings show={show} all={all} />;
  const [c, ink] = COLOURS[rankOf(w)] || COLOURS[1];
  return (<><header className="l2-warn" style={{ background: c, color: ink }}><Icon cond={WARN_ICON(w.type)} size={118} /><div><h1>{w.severity} warning of {String(w.type || '').toLowerCase()}</h1><p>{spanWords(w)}</p></div></header>
    <div ref={box} className="l2-says" style={{ fontSize: px }}>{saysOf(w).map(([h, p, li], i) => <div key={h || i} className={h ? undefined : 'lead'}>{h && <h3>{h}</h3>}{p.map((x) => <p key={x}>{x}</p>)}{li.length > 0 && <ul>{li.map((x) => <li key={x}>{x}</li>)}</ul>}</div>)}</div>
    <footer className="l2-foot">{w.isManual ? 'Issued by MyWeatherUK' : 'Issued by the Met Office'}</footer></>);
}
function Warnings({ show, all }) {
  const now = useClock(60e3), list = wanted(all, show.warn, now), n = [3, 2, 1].map((r) => list.filter((w) => rankOf(w) === r).length);
  return (<><Head title="Weather warnings" sub={list.length ? ['red', 'amber', 'yellow'].map((c, i) => (n[i] ? `${n[i]} ${c}` : null)).filter(Boolean).join(', ') : show.warn ? 'None of those chosen' : 'None in force'} />
    <div className={`l2-warns${list.length > 6 ? ' many' : ''}`}>{list.slice(0, 12).map((w, i) => { const [c, ink] = COLOURS[rankOf(w)] || COLOURS[1]; return <div key={warnKey(w)} style={{ ...rise(i), background: c, color: ink }}><Icon cond={WARN_ICON(w.type)} size={92} /><p><b>{w.severity} · {w.type}</b><span>{spanWords(w)}</span>{list.length < 6 && saysOf(w)[0]?.[1]?.[0] && <em>{saysOf(w)[0][1][0]}</em>}</p></div>; })}{!list.length && <p className="l2-none">No weather warnings to show</p>}</div></>);
}

/* ── the snow ── */
function Snow({ area, view }) {
  const s = useSnow(), all = useTowns(), storm = useStorm(), { at, now, says } = useMoment(), f = useMemo(() => snowMix(s, at), [s, at]), part = area === 'south';
  /* the towns with the most to come or lying, in the order of their most: the order stands while the clock runs */
  const top = useMemo(() => {
    const l = s.frames.filter((x) => x.ms >= now - HOUR); if (!l.length) return [];
    const list = all.filter((t) => (part ? ofUk(t) && inPart(t.lat, t.lon) : view ? sees(view, t.lat, t.lon) : ofUk(t))).map((t) => { let most = 0, when = null; for (const x of l) { const v = snowAt(x, t.lat, t.lon) ?? 0; if (v > most + 0.05) { most = v; when = x.ms; } } return { ...t, most: Math.round(most), when }; }).filter((t) => t.most >= 1).sort((a, b) => b.most - a.most || (b.n || 0) - (a.n || 0));
    return apart(list, 14).sort((a, b) => b.most - a.most || (b.n || 0) - (a.n || 0));
  }, [s, all, part, String(view), Math.floor(now / 6e5)]); // eslint-disable-line react-hooks/exhaustive-deps
  const most = Math.max(4, ...top.map((t) => t.most));
  return (<><Head title={part && storm ? `Snow from ${storm.name}` : 'Snow on the ground'} sub={f ? `The deepest it is forecast to lie. The bright part: ${says[0].toLowerCase()}${says.slice(1)}` : 'Being fetched'} />
    <div className={`l2-towns${top.length < 8 ? ' one' : ''}`}>{top.map((t, i) => { const cm = f ? Math.round(snowAt(f, t.lat, t.lon) ?? 0) : null; return (<div key={t.name + t.lat} style={rise(i)}><strong>{t.name}</strong><span className="bar"><i className="most" style={{ width: `${(t.most / most) * 100}%` }} /><i className="snow" style={{ width: `${(Math.min(cm || 0, most) / most) * 100}%` }} /></span><b>{t.most}<small>cm</small></b><em>{t.when ? `Deepest ${WHM.format(t.when)}. ` : ''}{cm == null ? '' : `${Math.abs(at - now) < 8 * 6e4 ? 'Now' : WHM.format(at)}: ${cm} cm`}</em></div>); })}{f && !top.length && <p className="l2-none">No snow of 1 cm or more in any town there</p>}</div>
    <footer className="l2-foot">{s.run ? `Snow lying, ${s.name}, from the run of ${HM.format(Date.parse(s.run))}` : ''}</footer></>);
}
function Odds({ area }) {
  const f = useFrost(), all = useTowns(), part = area === 'part';
  const top = useMemo(() => (f ? apart(all.filter((t) => ofUk(t) && (!part || inPart(t.lat, t.lon))).map((t) => ({ ...t, ...chanceAt(f, t.lat, t.lon) })).filter((t) => t.p >= 5 || (t.name === 'Luton' && t.p >= 1)).sort((a, b) => b.p - a.p || b.n - a.n), 14).sort((a, b) => b.p - a.p || b.n - a.n) : []), [f, all, part]);
  return (<><Head title={f?.watch ? 'Chance of 1 cm of snow or more' : 'Chance of snow'} sub={`${part ? 'The Midlands, the south and Wales' : 'Across the UK'}${f?.watch ? `, ${f.days}` : ', the next 24 hours'}`} />
    <div className={`l2-towns odds${top.length < 8 ? ' one' : ''}`}>{top.map((t, i) => <div key={t.name + t.lat} style={rise(i)}><strong>{t.name}</strong><span className="bar"><i className="snow" style={{ width: `${t.p}%` }} /></span><b>{t.p}<small>%</small></b><em>{t.ms ? span(t.start ?? t.ms - 3 * HOUR, t.ms) : ''}</em></div>)}{f && !top.length && <p className="l2-none">5% or more in no town</p>}</div>
    <footer className="l2-foot">{!f ? '' : f.watch ? `Snow Watch, from ${f.members} forecasts, updated at ${HM.format(f.updated)}` : `MWUK FROST, run of ${HM.format(Date.parse(f.run))}`}</footer></>);
}

/* ── the lightning, the winds, the cities ── */
function Lightning() {
  const s = useStrikes(); if (!s) return <Head title="Lightning" sub="Being fetched" />;
  const bins = s.bins || [], most = Math.max(4, ...bins), t0 = s.from, step = (s.mins || 15) * 6e4, W = 1700, H = 450, B = 46, w = W / Math.max(1, bins.length), marks = []; if (t0) for (let t = Math.ceil(t0 / (3 * HOUR)) * 3 * HOUR; t < t0 + bins.length * step; t += 3 * HOUR) marks.push(t);
  return (<><Head title="Lightning" sub="In and around the UK and Ireland" icon={<Icon cond="thunder" size={96} />} />
    <div className="l2-counts">{[['Last 15 minutes', s.last15], ['Last hour', s.lastHour], ['Today', s.today], ['Last 24 hours', s.last24]].map(([k, v], i) => <div key={k} style={rise(i)}><b>{Number(v || 0).toLocaleString('en-GB')}</b><span>{k}</span></div>)}</div>
    <section className="l2-plot"><h2>Strikes in every quarter of an hour</h2><svg className="l2-curve" viewBox={`0 0 ${W} ${H}`} style={{ aspectRatio: `${W}/${H}` }}>{bins.map((v, i) => { const h = v ? Math.max(4, (v / most) * (H - B - 44)) : 0; return <rect key={i} x={i * w + 1.5} width={w - 3} y={H - B - h} height={h} rx="3" className={i >= bins.length - 4 ? 'bolt new' : 'bolt'} />; })}<line x1="0" x2={W} y1={H - B + 1} y2={H - B + 1} className="grid" />{marks.map((t) => { const X = ((t - t0) / step) * w; return X > 60 && X < W - 60 ? <text key={t} x={X} y={H - 10} className="t">{HM.format(t)}</text> : null; })}{(() => { const i = bins.lastIndexOf(Math.max(...bins)); return bins[i] > 0 ? <text x={Math.max(60, Math.min(W - 60, (i + 0.5) * w))} y="26" className="says">{bins[i]}</text> : null; })()}</svg></section></>);
}
function Wind() {
  const all = useCities(), top = [...all].sort((a, b) => b.now.gust - a.now.gust), most = Math.max(40, ...top.map((c) => c.now.gust)), now = useClock(60e3);
  return (<><Head title="The strongest winds now" sub={`Gusts in the largest cities, ${HM.format(now)}`} />
    <div className="l2-towns wind">{top.map((c, i) => <div key={c.name} style={rise(i)}><strong><svg viewBox="-12 -12 24 24" width="40" height="40"><path d="M0-10L7 8 0 4-7 8Z" fill="currentColor" transform={`rotate(${(c.now.dir || 0) + 180})`} /></svg>{c.name}</strong><span className="bar"><i className={c.now.gust >= 60 ? 'gale' : c.now.gust >= 45 ? 'high' : 'wind'} style={{ width: `${(c.now.gust / most) * 100}%` }} /></span><b>{c.now.gust}<small>mph</small></b><em>{compass(c.now.dir)}, steady wind {c.now.wind} mph</em></div>)}</div></>);
}
function Cities() {
  const all = useCities(), now = useClock(60e3);
  return (<><Head title="The weather now" sub={`In the largest cities, ${HM.format(now)}`} />
    <div className="l2-cities">{all.map((c, i) => <div key={c.name} style={rise(i)}><Icon cond={c.now.cond} day={c.now.day} size={124} /><div><span>{c.name}</span><b>{c.now.temp}°</b><em>Gusts {c.now.gust} mph</em></div></div>)}</div></>);
}

/* what every page needs is kept here all the time, so that a page is whole the moment it comes on */
function useAll() { useStorm(); useTracks(); useStrikes(); useCities(); useTowns(); useSnow(); useFrost(); return useAllWarnings(); }
const PAGES = { storm: Storm, ahead: Ahead, models: Models, warning: Warning, warnings: Warnings, snow: ({ k, view }) => <Snow area={k} view={view} />, snowrisk: ({ k }) => <Odds area={k} />, lightning: Lightning, wind: Wind, cities: Cities };
export default function Second({ show }) {
  const all = useAll(), root = useRef(null), [k, setK] = useState(0.5), want = secondOf(show), id = `${want.page} ${want.key || ''}`, phase = phaseOf(show), [on, setOn] = useState({ ...want, id }), [out, setOut] = useState(false), cv = useRef(null), body = useRef(null), gone = useRef(0), live = useRef(show.live), over = useRef(null);
  useLayoutEffect(() => { const e = root.current, fit = () => setK(Math.min(e.clientWidth / 1920, e.clientHeight / 1080) || 0.1), eye = new ResizeObserver(fit); eye.observe(e); fit(); return () => eye.disconnect(); }, []);
  /* In step with the map on the other monitor (31 Dec 2026, the user: "make sure the transitions between parts are synced with both screens"). The old page goes
     when the map's cards go; while the map is on its way the new title stands alone; its numbers come when the map has arrived and says its own words. Where
     weather goes over the map the very same goes over this one, frame by frame, and the page changes under it at the moment the map does. */
  const hide = (v) => { if (v && !gone.current) gone.current = performance.now(); if (!v) gone.current = 0; setOut(v); };
  useEffect(() => { if (phase === 'leave' && id === on.id) hide(true); else if (id === on.id && gone.current) hide(false); }, [phase, id, on.id]);
  useEffect(() => {
    const from = live.current; live.current = show.live; if (id === on.id) return undefined;
    const swap = () => { setOn({ ...want, id }); hide(false); };
    if (crossed(show, from)) { over.current = swap; const t = setTimeout(swap, 5200); return () => { clearTimeout(t); over.current = null; }; }
    hide(true); const t = setTimeout(swap, Math.max(0, 420 - (performance.now() - gone.current))); return () => clearTimeout(t);
  }, [id, on.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let gl; const get = () => { if (gl === undefined && cv.current) gl = painter(cv.current); return gl && !gl.lost() ? gl : null; }, warm = setTimeout(() => TRANSITIONS.forEach((x) => ['flakes', 'strike', 'gust'].includes(x.id) && get()?.warm(x.n)), 1500), rest = () => { get()?.clear(); if (cv.current) cv.current.style.opacity = 0; if (body.current) { body.current.style.transform = ''; body.current.style.opacity = ''; } };
    let idle = null; const un = onWeather((w) => {
      clearTimeout(idle); if (!w) { rest(); return; } if (w.over) { over.current?.(); over.current = null; }
      const g = get(); if (g && w.n != null) { g.draw(w.n, w.P, w.T, w.seed); cv.current.style.opacity = 1; } else if (body.current) body.current.style.opacity = Math.abs(1 - 2 * w.P); if (body.current) body.current.style.transform = sway(w.id, w.P, w.T); idle = setTimeout(rest, 1500);
    });
    return () => { un(); clearTimeout(warm); clearTimeout(idle); };
  }, []);
  const theme = show.theme || {}, dressed = (theme.festive && theme.festive !== 'none') || (theme.weather && theme.weather !== 'none'), pad = !dressed || theme.edge === 'none' ? 0 : theme.edge === 'slim' ? 34 : 62, Page = PAGES[on.page] || Cities, look = theme.look === 'dark' ? 'dark' : 'light';
  return (<div className="ls-window" ref={root}><div className={`ls-stage l2 ${look}${pad ? ' dressed' : ''}`} style={{ width: 1920, height: 1080, transform: `translate(-50%,-50%) scale(${k})` }}>
    <Backdrop theme={theme} look={look} />
    <div className="ls-scenes l2-scene" ref={body} style={{ inset: pad, borderRadius: pad ? 26 : 0 }}><main key={on.id} className={`${out ? 'out' : ''}${phase === 'move' && on.id === id ? ' title' : ''}`}><Page k={on.key} view={on.id === id ? want.view : on.view} show={show} all={all} /></main>{on.page !== 'warning' && <Clock />}</div>
    {pad > 0 && <Edge theme={theme} calm />}
    <canvas ref={cv} className="ls-weather" width={1280} height={720} />
  </div></div>);
}
