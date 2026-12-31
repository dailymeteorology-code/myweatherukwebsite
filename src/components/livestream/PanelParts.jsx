/* The control panel's newer parts (31 Dec 2026): the time and what plays, the warnings, and the away mode. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Eye, EyeOff, Footprints, Pause, Play, Radio, SkipForward, Tv, X } from 'lucide-react';
import { useWarnings } from '@/hooks/useWarnings';
import { rankOf, spanOf, spanWords } from '@/lib/warningRules';
import { EARLIEST, LATEST, PARTS, SPANS, newest, played, playing, timeOf, warnKey, wanted } from './air';
import { useClock, useRadarList, useStorm } from './live';
import { saysOf, warnView } from './Read';

const MIN = 6e4, HM = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' }), DHM = new Intl.DateTimeFormat('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });

/* ── the time: one bar from three hours back to nine ahead. The knob is the moment on show, the two ends are what plays ── */
export function TimeControl({ show, set, storm }) {
  const T = timeOf(show.map), now = useClock(20e3), frames = useRadarList() || [], bar = useRef(null), drag = useRef(null), live = frames.length ? frames[newest(frames)].valid : now;
  const put = (more) => set(['map', 'time'], { ...T, ...more }), x = (m) => ((Math.max(EARLIEST, Math.min(LATEST, m)) - EARLIEST) / (LATEST - EARLIEST)) * 100, at = T.mode === 'still' && T.at ? T.at : live;
  const ahead = at > live + 7 * MIN, kind = frames.length ? frames.reduce((b, f) => (Math.abs(f.valid - at) < Math.abs(b.valid - at) ? f : b)) : null;
  const where = (e) => { const r = bar.current.getBoundingClientRect(); return EARLIEST + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (LATEST - EARLIEST); };
  const go = (e) => { const m = where(e), what = drag.current; if (what === 'from') put({ from: Math.min(Math.round(m / 15) * 15, T.to - 30) }); else if (what === 'to') put({ to: Math.max(Math.round(m / 15) * 15, T.from + 30) }); else { const t = now + m * MIN, f = frames.length ? frames.reduce((b, q) => (Math.abs(q.valid - t) < Math.abs(b.valid - t) ? q : b)).valid : t; if (T.mode !== 'still' || f !== T.at) put({ mode: 'still', at: f }); } };
  const down = (e) => { drag.current = e.target.dataset?.end || 'at'; e.currentTarget.setPointerCapture(e.pointerId); if (drag.current === 'at') go(e); };
  const shownNow = () => { const all = frames, l = played(all, T, Date.now()); return l[playing(l, T, Date.now())[0]]?.valid || live; };
  const step = (d) => { if (!frames.length) return; const i = frames.findIndex((f) => f.valid === kind.valid), n = frames[Math.max(0, Math.min(frames.length - 1, i + d))]; put({ mode: 'still', at: n.valid }); };
  const key = (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); step(e.key === 'ArrowLeft' ? -1 : 1); } };
  const span = SPANS.find(([, a, b]) => a === T.from && b === T.to)?.[0];
  return (<div className="lp-time"><header><button type="button" className="play" aria-label={T.mode === 'play' ? 'Pause' : 'Play'} onClick={() => put(T.mode === 'play' ? { mode: 'still', at: shownNow() } : { mode: 'play', since: Date.now() })}>{T.mode === 'play' ? <Pause size={20} /> : <Play size={20} />}</button>
      <p><b>{T.mode === 'play' ? 'Playing' : T.mode === 'live' ? 'Live' : (ahead ? DHM : HM).format(at)}</b><span>{T.mode === 'play' ? `${HM.format(now + T.from * MIN)} to ${HM.format(now + T.to * MIN)}` : T.mode === 'live' ? `${storm ? 'Now' : `Radar ${HM.format(live)}`}` : ahead ? 'Forecast' : kind?.kind === 'between' ? 'Radar, estimated' : 'Radar'}</span></p>
      <button type="button" className={`live${T.mode === 'live' ? ' on' : ''}`} aria-pressed={T.mode === 'live'} onClick={() => put({ mode: 'live' })}><Radio size={16} />Live</button></header>
    <div ref={bar} className="bar" role="slider" tabIndex={0} aria-label="Time on show" aria-valuemin={EARLIEST} aria-valuemax={LATEST} aria-valuenow={Math.round((at - now) / MIN)} aria-valuetext={DHM.format(at)} onKeyDown={key} onPointerDown={down} onPointerMove={(e) => { if (drag.current) go(e); }} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
      <i className="seen" style={{ width: `${x(0)}%` }} /><i className="fc" style={{ left: `${x(0)}%` }} /><i className="span" style={{ left: `${x(T.from)}%`, width: `${x(T.to) - x(T.from)}%` }} /><s data-end="from" style={{ left: `${x(T.from)}%` }} /><s data-end="to" style={{ left: `${x(T.to)}%` }} />{T.mode !== 'play' && <b style={{ left: `${x((at - now) / MIN)}%` }} />}</div>
    <div className="ends"><span>{HM.format(now + EARLIEST * MIN)}</span><span style={{ position: 'absolute', left: `${x(0)}%` }}>Now</span><span>{HM.format(now + LATEST * MIN)}</span></div>
    <h3>What plays</h3><div className="lp-chips small">{SPANS.map(([n, from, to]) => <button key={n} type="button" className={span === n ? 'on' : ''} aria-pressed={span === n} onClick={() => put({ from, to, mode: 'play', since: Date.now() })}>{n}</button>)}</div>
    <p className="lp-hint">Press the bar for one moment, or pull its two ends to choose what plays. Blue is the forecast.</p>
    <div className="lp-chips small">{[[0.5, 'Slow'], [1, 'Normal'], [2, 'Fast']].map(([v, n]) => <button key={v} type="button" className={T.speed === v ? 'on' : ''} aria-pressed={T.speed === v} onClick={() => put({ speed: v })}>{n}</button>)}</div>
  </div>);
}

/* ── the warnings: which of them the stream shows, everywhere on it, and each one's full words ── */
const DOT = { 1: '#facc15', 2: '#f97316', 3: '#dc2626' };
export function WarnTab({ show, set }) {
  const { mergedActive, mergedUpcoming } = useWarnings({ poll: 120e3 }), now = useClock(60e3), W = show.warn || {}, all = useMemo(() => wanted([...mergedActive, ...mergedUpcoming], {}, now), [mergedActive, mergedUpcoming, now]), [open, setOpen] = useState(null), on = show.map?.layers?.warnings;
  const seen = new Set(wanted(all, W, now).map(warnKey));
  const flip = (k, w) => { if (seen.has(k)) set(['warn', 'off', k], true); else { const ops = [[['warn', 'off', k], null]]; if (rankOf(w) < (W.least || 1)) ops.push([['warn', 'least'], rankOf(w)]); if (W.when === 'now' && spanOf(w)[0] > now) ops.push([['warn', 'when'], 'all']); set(ops); } };
  const read = async (w) => { const k = warnKey(w); if (show.read === k) { set(['read'], null); return; } const ops = [[['read'], k], [['map', 'layers', 'warnings'], true]], v = await warnView(w); if (v) ops.push([['map', 'view', 'radar'], v]); set(ops); };
  return (<section><button type="button" role="switch" aria-checked={!!on} className={`lp-switch${on ? ' on' : ''}`} onClick={() => set(['map', 'layers', 'warnings'], !on)}><span>Warnings on the radar map</span><i /></button>
    <h3>How serious</h3><div className="lp-chips small">{[[1, 'All'], [2, 'Amber and red'], [3, 'Red only']].map(([v, n]) => <button key={v} type="button" className={(W.least || 1) === v ? 'on' : ''} aria-pressed={(W.least || 1) === v} onClick={() => set(['warn', 'least'], v)}>{n}</button>)}</div>
    <h3>When</h3><div className="lp-chips small">{[['all', 'Now and later'], ['now', 'In force now']].map(([v, n]) => <button key={v} type="button" className={(W.when || 'all') === v ? 'on' : ''} aria-pressed={(W.when || 'all') === v} onClick={() => set(['warn', 'when'], v)}>{n}</button>)}</div>
    <h3>The warnings</h3>{!all.length && <p className="lp-hint">No weather warnings in force.</p>}
    <div className="lp-warns">{all.map((w) => { const k = warnKey(w), s = seen.has(k); return (<article key={k} className={s ? 'on' : ''}><div><button type="button" className="eye" role="switch" aria-checked={s} aria-label={s ? 'Leave it out of the stream' : 'Show it on the stream'} onClick={() => flip(k, w)}>{s ? <Eye size={18} /> : <EyeOff size={18} />}</button>
        <button type="button" className="name" aria-expanded={open === k} onClick={() => setOpen(open === k ? null : k)}><i style={{ background: DOT[rankOf(w)] }} /><p><b>{w.severity}: {w.type}</b><span>{spanWords(w)}</span></p><ChevronDown size={18} className={open === k ? 'up' : ''} /></button></div>
        <button type="button" className={`air${show.read === k ? ' on' : ''}`} onClick={() => read(w)}>{show.read === k ? <X size={16} /> : <Tv size={16} />}{show.read === k ? 'Take the full warning off the stream' : 'Full warning on the stream'}</button>
        {open === k && <div className="says">{saysOf(w).map(([h, p, li], i) => <div key={h || i}>{h && <h4>{h}</h4>}{p.map((x) => <p key={x}>{x}</p>)}{li.length > 0 && <ul>{li.map((x) => <li key={x}>{x}</li>)}</ul>}</div>)}</div>}</article>); })}</div>
    <p className="lp-hint">What is left out here is left out of the map, the cards and the ticker. A warning can also be pressed on the stream itself.</p></section>);
}

/* ── away ── */
export function Away({ show, set }) {
  const a = show.away || {}, storm = useStorm(), name = storm?.name || 'the storm', [more, setMore] = useState(false), on = !!a.on, skip = a.skip || {}, left = PARTS.filter(([k]) => !skip[k]);
  useEffect(() => { if (on) setMore(false); }, [on]);
  return (<div className={`lp-away${on ? ' on' : ''}`}><header><Footprints size={22} /><p><b>{on ? 'Away mode is on' : 'Away mode'}</b><span>{on ? PARTS.find(([k]) => k === a.part)?.[1] || 'Starting…' : `Follows ${name} and changes the scenes by itself`}</span></p>{on && <button type="button" className="next" onClick={() => set(['away', 'next'], (Number(a.next) || 0) + 1)}><SkipForward size={16} />Next</button>}</header>
    <div className="lp-two"><button type="button" className="go" onClick={() => set([[['away', 'on'], !on], [['read'], null]])}>{on ? "I'm back" : 'Start it'}</button><button type="button" aria-expanded={more} onClick={() => setMore(!more)}>What it shows</button></div>
    {more && <><div className="picks">{PARTS.map(([k, n]) => <button key={k} type="button" className={skip[k] ? '' : 'on'} aria-pressed={!skip[k]} disabled={!skip[k] && left.length < 2} onClick={() => set(['away', 'skip', k], skip[k] ? null : true)}>{n}</button>)}</div>
      <div className="lp-chips small">{[[0.7, 'Slow'], [1, 'Normal'], [1.5, 'Fast']].map(([v, n]) => <button key={v} type="button" className={(a.pace || 1) === v ? 'on' : ''} aria-pressed={(a.pace || 1) === v} onClick={() => set(['away', 'pace'], v)}>{n}</button>)}</div>
      <p className="lp-hint">Only what there is something of comes on: warnings while there are any, lightning while it strikes, snow while it lies. Keep the stream&apos;s window or OBS open; this panel can be closed. Your own scenes come back as you left them.</p></>}</div>);
}
