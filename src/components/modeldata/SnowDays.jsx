/* Snow Watch over chosen days (1 Jan 2027, the user: "make the full Snow Watch page focused on the snow risk for Tomorrow and especially Sunday"). The day is
   chosen once, at the top, and everything below is that day's alone: its map of 500 m squares, the regions from north to south with the hours in which
   it snows there, any place somebody looks for, the towns, each model by itself, the roads and the outlook. The numbers are made on the server
   (server/snowwatch/days.py and days_fine.py); a storm with a name has its own page (SnowWatch.jsx). Every amount of snow is the snow that lies. */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, Pause, Play } from 'lucide-react';
import { ChartHead, Choice, Explainer } from './longrange/LrInfo';
import { loadLogo } from './ensemble/save';
import { Canvas, Head, Save, fileStamp, pictureFile, useWidth } from './snowParts';
import { Key, Map_ as FineMap } from './SnowDetail';
import SnowOutlooks from './SnowOutlooks';
import SnowPlace, { usePlace } from './SnowPlace';
import { followed } from '@/components/StormTrackerLink';
import STORM from '../../../server/stormtracker/storm.json';
import { lazyPage } from '@/lib/lazyPage';
import { emptyCanvases } from '@/lib/fewPictures';
import { PLACES, fit, loadGround, loadLayer, toMap, within } from '@/lib/snowFine';
import { PARTS, PINK, SPLIT, amount, boxOf, byChance, bytesOf, chanceColour, dayAndMonth, drawMini, firstDay, hoursOf, inkOn, longDay, miniHeight, movedOf, overAt, regionsOf, runOn, weekday } from '@/lib/snowDays';
import { clock, runText, updatedText } from '@/lib/snowWatch';

/* a storm that is followed live keeps its tracker, at the end of the page and only when it is asked for (with its map library) */
const StormTracker = lazyPage(() => import('./StormTracker'), { fallback: <div style={{ height: 560 }} /> });
const VIEWS = [['snow', 'How much'], ['snow_most', 'Could reach'], ['snow_1', '1 cm chance'], ['snow_5', '5 cm chance'], ['snow_10', '10 cm chance'], ['fall', 'Hour by hour']];
const SAYS = { snow: 'The likeliest amount of new snow lying on the ground at its deepest, cm', snow_most: 'One forecast in ten has more than this, cm', snow_1: 'Chance of 1 cm of snow or more lying, %', snow_5: 'Chance of 5 cm of snow or more lying, %', snow_10: 'Chance of 10 cm of snow or more lying, %', fall: 'Chance that snow falls in these three hours, %' };
const SIMPLE = new Set(['snow', 'snow_1', 'fall']);

/* ── the day ── */
function DaySwitch({ t, phone, fine, value, onChange, dates, main }) {
  return (
    <div role="group" aria-label="Day" style={{ display: 'grid', gridTemplateColumns: dates.map((x) => `minmax(0, ${x === main ? 1.45 : 1}fr)`).join(' '), gap: phone ? 8 : 12 }}>
      {dates.map((date, i) => {
        const on = date === value, groups = byChance(regionsOf(fine.days[i]).filter((r) => r.id !== 'ireland')), top = groups.likely[0] || groups.possible[0] || groups.rest[0];
        return (
          <button key={date} type="button" aria-pressed={on} onClick={() => onChange(date)} style={{ border: 'none', cursor: 'pointer', textAlign: 'left', minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', justifyContent: 'flex-start', padding: phone ? '11px 13px 12px' : '14px 18px 15px', borderRadius: t.flat ? 12 : 20, color: on ? '#FFFFFF' : t.ink,
            background: on ? 'linear-gradient(135deg, #B4238E, #6B1A7E)' : t.track, boxShadow: on ? '0 8px 22px rgba(124,26,120,0.32)' : `inset 0 0 0 1.5px ${t.line}` }}>
            <b style={{ display: 'block', fontSize: (phone ? 20 : 26) * (date === main ? 1.18 : 1), fontWeight: 850, letterSpacing: '-0.025em', lineHeight: 1.1 }}>{weekday(date)}</b>
            <span style={{ display: 'block', fontSize: phone ? 12.5 : 14, fontWeight: 650, opacity: 0.88 }}>{Date.now() > overAt(date) ? 'This day is over' : dayAndMonth(date)}</span>
            <span style={{ display: 'flex', gap: '0 8px', alignItems: 'baseline', flexWrap: 'wrap', marginTop: phone ? 7 : 10, fontSize: phone ? 12.5 : 14, fontWeight: 700, lineHeight: 1.3 }}><span style={{ flexBasis: '100%', fontSize: 12, opacity: 0.85 }}>Highest chance</span><b style={{ fontSize: phone ? 17 : 20, fontWeight: 850, fontVariantNumeric: 'tabular-nums' }}>{`${top.chance}%`}</b><span>{top.name}</span></span>
          </button>
        );
      })}
    </div>
  );
}
/* names with their chance, in one run of words */
const Few = ({ t, list }) => <span style={{ fontSize: 13.5, lineHeight: 1.55, color: t.ink3 }}>{list.map(([name, p], i) => <React.Fragment key={name}>{i > 0 && ', '}<span style={{ whiteSpace: 'nowrap' }}><span>{name}</span> <b style={{ color: t.ink }}>{`${Math.round(p)}%`}</b></span></React.Fragment>)}</span>;
/* who can expect it, in three lines */
function Who({ t, phone, rows, go }) {
  const g = byChance(rows.filter((r) => r.id !== 'ireland'));
  const Line = ({ word, list, colour, sub, few }) => list.length > 0 && (
    <div style={{ display: 'grid', gridTemplateColumns: phone ? 'minmax(0, 1fr)' : '132px minmax(0, 1fr)', gap: phone ? 5 : 12, alignItems: 'baseline' }}>
      <span style={{ display: 'flex', gap: 7, alignItems: 'baseline' }}><i style={{ width: 11, height: 11, borderRadius: 6, background: colour, flexShrink: 0 }} /><b style={{ fontSize: 15, fontWeight: 850, color: t.ink }}>{word}</b>{phone && <span style={{ fontSize: 12, color: t.ink2 }}>{sub}</span>}</span>
      {phone && few ? <Few t={t} list={list.map((r) => [r.name, r.chance])} /> : <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{list.map((r) => (
        <button key={r.id} type="button" onClick={() => go(r.id)} style={{ border: 'none', cursor: 'pointer', display: 'inline-flex', gap: 6, alignItems: 'baseline', padding: '5px 10px', borderRadius: t.flat ? 8 : 999, background: t.track, color: t.ink, fontSize: 13.5, fontWeight: 700, lineHeight: 1.3, textAlign: 'left' }}><span>{r.name}</span><b style={{ fontWeight: 850, fontVariantNumeric: 'tabular-nums' }}>{`${r.chance}%`}</b></button>
      ))}</span>}
    </div>
  );
  return (
    <div style={{ display: 'grid', gap: phone ? 12 : 9 }}>
      <Line word="Likely" sub="60% or more" list={g.likely} colour={SPLIT[0][t.light ? 'light' : 'dark']} />
      <Line word="Possible" sub="25 to 60%" list={g.possible} colour={SPLIT[1][t.light ? 'light' : 'dark']} />
      <Line word="Less likely" sub="under 25%" few list={g.rest} colour={t.light ? '#A3B3C8' : '#5E718C'} />
      <p style={{ margin: 0, fontSize: 12, lineHeight: 1.45, color: t.ink2 }}>The chance that 1 cm of snow or more lies on at least a tenth of the region.</p>
    </div>
  );
}

/* ── the map ── */
function Hours({ t, phone, q, setQ, playing, setPlaying }) {
  return (
    <div style={{ display: 'flex', gap: 5, alignItems: 'stretch', marginTop: 9 }}>
      <button type="button" onClick={() => setPlaying((v) => !v)} aria-label={playing ? 'Pause' : 'Play'} style={{ border: 'none', cursor: 'pointer', width: 40, flexShrink: 0, minHeight: 38, display: 'grid', placeItems: 'center', borderRadius: t.flat ? 9 : 12, background: t.on, color: t.onInk || '#fff' }}>{playing ? <Pause size={17} /> : <Play size={17} />}</button>
      <div role="group" aria-label="Hours" style={{ flex: 1, minWidth: 0, display: 'grid', gridTemplateColumns: 'repeat(8, minmax(0, 1fr))', gap: 3 }}>
        {PARTS.map((p, i) => <button key={p} type="button" aria-pressed={i === q} aria-label={p} onClick={() => { setPlaying(false); setQ(i); }} style={{ border: 'none', cursor: 'pointer', minWidth: 0, minHeight: 38, padding: 0, borderRadius: t.flat ? 7 : 9, background: i === q ? '#A32588' : t.track, color: i === q ? '#fff' : t.ink3, fontSize: phone ? 12 : 13, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{phone ? p.slice(0, 2) : p}</button>)}
      </div>
    </div>
  );
}
function DayMap({ t, phone, fine, d, date, pin, simple, frame, setFrame, at, setAt, goRef }) {
  const [ref, W] = useWidth(), H = Math.round(W * (phone ? 1.22 : 1.28)), home = PLACES.all, [view, setView] = useState('snow'), [q, setQ] = useState(4), [playing, setPlaying] = useState(false), [hover, setHover] = useState(null), [big, setBig] = useState(false), [size, setSize] = useState([0, 0]);
  const now = frame || (W ? fit(W, H, home) : null), id = `d${d}_${view === 'fall' ? `fall_${q}` : view}`, views = VIEWS.filter(([v]) => !simple || SIMPLE.has(v)), title = view === 'fall' ? `${weekday(date)}, ${PARTS[q]}` : weekday(date);
  const put = useCallback((f) => setFrame((v) => { const from = v || fit(W, H, home); return typeof f === 'function' ? f(from) : f; }), [W, H, home, setFrame]);
  const last = useRef(0);
  useEffect(() => { if (W && last.current && last.current !== W) setFrame((v) => (v ? within({ ...v, m: (v.m * last.current) / W }, W, H) : v)); last.current = W; }, [W, H, setFrame]);
  useEffect(() => { if (simple && !SIMPLE.has(view)) setView('snow'); }, [simple, view]);
  useEffect(() => { if (view !== 'fall') setPlaying(false); }, [view]);
  useEffect(() => { if (!playing) return undefined; const timer = setTimeout(() => setQ((v) => (v + 1) % 8), 1500); return () => clearTimeout(timer); }, [playing, q]);
  goRef.current = (b) => { if (W) setFrame(within(fit(W, H, b), W, H)); };
  useEffect(() => {
    if (!big) return undefined;
    const fitIt = () => setSize([window.innerWidth, window.innerHeight]), esc = (e) => { if (e.key === 'Escape') setBig(false); }, was = document.body.style.overflow;
    fitIt(); window.addEventListener('resize', fitIt); window.addEventListener('keydown', esc); document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('resize', fitIt); window.removeEventListener('keydown', esc); document.body.style.overflow = was; };
  }, [big]);
  const hours = view === 'fall' && <Hours t={t} phone={phone} q={q} setQ={setQ} playing={playing} setPlaying={setPlaying} />;
  const all = { t, fine, id, pin, at, setAt, hover, setHover, home, watch: null };
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ marginBottom: 9 }}><Choice t={t} small label="What the map shows" value={view} onChange={setView} items={views} /></div>
      <div ref={ref}>{W > 0 && now && <FineMap {...all} W={W} H={H} view={now} setView={put} onBig={() => setBig(true)} label={`${longDay(date)}: ${SAYS[view]}`} />}</div>
      {hours}
      <Key t={t} id={id} />
      <p style={{ margin: '5px 0 0', fontSize: 12.5, lineHeight: 1.4, color: t.ink2 }}>{SAYS[view]}</p>
      {big && size[0] > 0 && createPortal(
        <div role="dialog" aria-modal="true" aria-label={title} style={{ position: 'fixed', inset: 0, zIndex: 4000, background: t.light ? '#D9E6F2' : '#0B1422' }}>
          <Whole {...all} size={size} from={now} title={title} sub={SAYS[view]} hours={hours} onClose={() => setBig(false)} />
        </div>, document.body)}
    </div>
  );
}
function Whole({ size: [W, H], from, title, sub, hours, onClose, ...all }) {
  const { t, home, id } = all, [view, set] = useState(() => within({ ...from, m: Math.min(fit(W, H, home).m, from.m) }, W, H));
  return (
    <>
      <FineMap {...all} W={W} H={H} view={view} setView={set} big onBig={onClose} label={title} />
      <div style={{ ...t.glass, position: 'absolute', left: 10, top: 'calc(10px + env(safe-area-inset-top))', width: Math.min(360, W - 78), boxSizing: 'border-box', borderRadius: t.flat ? 12 : 16, padding: '10px 13px 11px' }}>
        <b style={{ fontSize: 16, fontWeight: 850, color: t.ink }}>{title}</b>
        <span style={{ display: 'block', fontSize: 12.5, color: t.ink2, lineHeight: 1.35 }}>{sub}</span>
        <Key t={t} id={id} />
      </div>
      {hours && <div style={{ ...t.glass, position: 'absolute', left: 10, right: 10, maxWidth: 620, bottom: 'calc(10px + env(safe-area-inset-bottom))', borderRadius: t.flat ? 12 : 18, padding: '1px 10px 10px' }}>{hours}</div>}
    </>
  );
}

/* the eight parts of the day as cells in the colours of the chance */
function When({ t, when, tall = 20, label }) {
  return (
    <span role="img" aria-label={label} style={{ display: 'grid', gridTemplateColumns: 'repeat(8, minmax(0, 1fr))', gap: 2, width: '100%' }}>
      {when.map((p, i) => { const c = chanceColour(p ?? 0, t.light); return <i key={PARTS[i]} title={`${PARTS[i]}: ${p ?? 0}%`} style={{ height: tall, borderRadius: 4, background: c || t.track, display: 'grid', placeItems: 'center', fontStyle: 'normal', fontSize: 11, fontWeight: 800, color: c ? inkOn(c) : t.ink2, fontVariantNumeric: 'tabular-nums', overflow: 'hidden' }}>{tall >= 18 && p >= 10 ? Math.round(p) : ''}</i>; })}
    </span>
  );
}
/* one pressed spot of the map, on that day */
function Spot({ t, phone, at, date, onClear }) {
  const [got, setGot] = useState(null), key = `${at.lat} ${at.lon}`;
  useEffect(() => {
    const ac = new AbortController();
    fetch(`/api/snow-watch/at?lat=${at.lat.toFixed(4)}&lon=${at.lon.toFixed(4)}`, { signal: ac.signal, cache: 'no-store' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))).then((v) => setGot({ key, v })).catch(() => { if (!ac.signal.aborted) setGot({ key, err: true }); });
    return () => ac.abort();
  }, [key, at.lat, at.lon]);
  const v = got?.key === key ? got.v?.days?.find((x) => x.date === date) : null;
  return (
    <section aria-label="One spot" aria-live="polite" style={{ borderRadius: t.flat ? 12 : 18, background: t.track, padding: '13px 15px 15px' }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 8 }}>
        <b style={{ fontSize: 16, fontWeight: 850, color: t.ink }}>{at.near && at.near.km > 2.5 ? `${Math.round(at.near.km / 1.609)} miles from ${at.name}` : <span translate="no">{at.name}</span>}</b>
        <button type="button" onClick={onClear} style={{ border: 'none', background: 'none', cursor: 'pointer', padding: '4px 2px', fontSize: 12.5, fontWeight: 750, color: t.ink3, textDecoration: 'underline' }}>Clear</button>
      </div>
      {!v ? <p style={{ margin: 0, fontSize: 13, color: t.ink2 }}>{got?.err || got?.key === key ? 'The numbers for this spot could not be loaded.' : 'Reading the numbers…'}</p> : (
        <div style={{ display: 'grid', gridTemplateColumns: phone ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) minmax(0, 1fr)', gap: '12px 20px', alignItems: 'start' }}>
          <div>
            <b style={{ display: 'block', fontSize: 27, fontWeight: 850, letterSpacing: '-0.025em', lineHeight: 1.1, color: t.ink }}>{amount(v.snow)}</b>
            <span style={{ fontSize: 12.5, fontWeight: 650, color: t.ink3 }}>{v.most >= 0.1 ? `could reach ${v.most < 0.95 ? 'under 1' : Math.round(v.most)} cm` : 'in nearly every forecast'}</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'max-content minmax(0, 1fr) 38px', gap: '5px 9px', alignItems: 'center' }}>
            {[['1 cm', v.p1], ['5 cm', v.p5], ['10 cm', v.p10]].map(([n, p]) => (
              <React.Fragment key={n}><span style={{ fontSize: 12.5, fontWeight: 650, color: t.ink3 }}>{n}</span><span aria-hidden="true" style={{ height: 9, borderRadius: 5, background: t.light ? '#fff' : '#0C1421', overflow: 'hidden' }}><i style={{ display: 'block', height: '100%', width: `${p || 0}%`, background: PINK }} /></span><b style={{ fontSize: 13, color: t.ink, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{`${Math.round(p || 0)}%`}</b></React.Fragment>
            ))}
          </div>
          <div style={{ gridColumn: '1 / -1' }}><Scale t={t} /><When t={t} when={v.when} label="Chance that snow falls, every three hours" /></div>
        </div>
      )}
    </section>
  );
}
/* the hours over the cells: 0, 3, 6 … at the cells' left edges */
function Scale({ t }) { return <span aria-hidden="true" style={{ display: 'grid', gridTemplateColumns: 'repeat(8, minmax(0, 1fr))', gap: 2, marginBottom: 2, fontSize: 11, fontWeight: 700, color: t.ink2, fontVariantNumeric: 'tabular-nums' }}>{PARTS.map((p) => <i key={p} style={{ fontStyle: 'normal' }}>{p.slice(0, 2)}</i>)}</span>; }

/* ── region by region: from the north to the south, with the hours, so that the snow's way down the country can be seen ── */
function Regions({ t, phone, rows, fine, d, simple, go }) {
  const shade = (i) => SPLIT[i][t.light ? 'light' : 'dark'];
  const Split = ({ r }) => <span role="img" aria-label={SPLIT.map((s, i) => `${s.name} ${[r.most, r.parts, r.little][i]}%`).join(', ')} style={{ display: 'flex', gap: 2, height: 11, borderRadius: 6, overflow: 'hidden' }}>{[r.most, r.parts, r.little].map((n, i) => n > 0 && <i key={SPLIT[i].name} style={{ flex: `${n} 1 0`, background: shade(i) }} />)}</span>;
  const Depth = ({ r }) => {
    const Cm = ({ name, v }) => <span style={{ whiteSpace: 'nowrap' }}><span style={{ color: t.ink2, fontWeight: 600 }}>{name}</span> <b style={{ color: t.ink }}>{v < 0.1 ? 'none' : v < 0.95 ? 'under 1 cm' : `${Math.round(v)} cm`}</b></span>;
    return <span style={{ display: 'flex', gap: '0 12px', flexWrap: 'wrap', fontSize: 12.5, lineHeight: 1.4 }}>{r.low != null && <Cm name="Low ground" v={r.low} />}{r.high != null && <Cm name="Hills" v={r.high} />}</span>;
  };
  return (
    <div style={{ minWidth: 0 }}>
      <Head t={t} phone={phone} title="Region by region" sub={simple ? 'The chance of 1 cm of snow or more, from north to south' : 'From north to south, with the chance of snow falling in every three hours'} />
      <div style={{ display: 'flex', gap: '3px 14px', flexWrap: 'wrap', margin: '2px 0 10px' }}>{SPLIT.map((s, i) => <span key={s.name} style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 12, fontWeight: 700, color: t.ink3 }}><i style={{ width: 11, height: 11, borderRadius: 3, background: shade(i) }} />{s.name}</span>)}</div>
      <div style={{ display: 'grid' }}>
        {rows.map((r, n) => {
          const by = movedOf(fine.history, d, r.id, fine.updated);
          return (
            <button key={r.id} type="button" onClick={() => go(r.id)} style={{ border: 'none', borderTop: `1px solid ${t.line}`, background: 'none', cursor: 'pointer', textAlign: 'left', padding: '9px 0 10px', display: 'grid', gap: 5, minWidth: 0, color: t.ink }}>
              <span style={{ display: 'flex', gap: 10, alignItems: 'baseline' }}>
                <b style={{ flex: 1, minWidth: 0, fontSize: 14.5, fontWeight: 800, lineHeight: 1.25 }}>{r.name}</b>
                {by && !simple && <span style={{ fontSize: 12, fontWeight: 700, color: t.ink2, whiteSpace: 'nowrap' }}>{by.by > 0 ? `up ${by.by} since ${clock(by.at)}` : `down ${-by.by} since ${clock(by.at)}`}</span>}
                <b style={{ fontSize: 17, fontWeight: 850, fontVariantNumeric: 'tabular-nums' }}>{`${r.chance}%`}</b>
              </span>
              <Split r={r} />
              {!simple && <span style={{ display: 'block' }}>{n === 0 && <Scale t={t} />}<When t={t} when={r.when} tall={19} label={`${r.name}: chance of snow falling, every three hours`} /></span>}
              {!simple && <Depth r={r} />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ── each model by itself ── */
function Models({ t, phone, day, small }) {
  const [ref, W] = useWidth(), n = phone ? 2 : W > 900 ? 7 : W > 620 ? 4 : 3, w = Math.floor((W - (n - 1) * 12) / n), list = day.models;
  return (
    <div ref={ref} style={{ minWidth: 0 }}>
      <Head t={t} phone={phone} title="Each model by itself" sub="The chance of 1 cm of snow or more in each of them, %. Where the maps look alike, the models agree" />
      {W > 0 && <div style={{ display: 'grid', gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))`, gap: '16px 12px' }}>{list.map((m) => <Mini key={m.id} t={t} m={m} W={w} small={small} />)}</div>}
      <div style={{ maxWidth: 460 }}><Key t={t} id="snow_1" /></div>
    </div>
  );
}
function Mini({ t, m, W, small }) {
  const H = miniHeight(W), prepare = useMemo(() => async () => { const ground = await loadGround(), bytes = bytesOf(m.p); return (ctx) => drawMini(ctx, { W, H, bytes, small, ground, light: t.light }); }, [m.p, W, H, small, t.light]);
  return (
    <figure style={{ margin: 0, minWidth: 0 }}>
      <Canvas W={W} H={H} prepare={prepare} label={`${m.name}: chance of 1 cm of snow or more`} style={{ borderRadius: t.flat ? 8 : 14 }} />
      <figcaption style={{ marginTop: 5, lineHeight: 1.3 }}><b translate="no" style={{ display: 'block', fontSize: 13, fontWeight: 800, color: t.ink }}>{m.name}</b><span style={{ fontSize: 12, color: t.ink2 }}>{`${m.n} forecasts, ${runOn(m.run)}`}</span></figcaption>
    </figure>
  );
}

/* ── the towns and the roads ── */
function Towns({ t, phone, fine, watch, date, place, simple, go }) {
  const list = useMemo(() => {
    const all = watch.places.map((p) => ({ ...p, v: fine.towns[p.name]?.days.find((x) => x.date === date) })).filter((p) => p.v?.p1 != null && p.name !== place?.name);
    return all.sort((a, b) => b.v.p1 - a.v.p1 || b.v.most - a.v.most || a.name.localeCompare(b.name));
  }, [fine, watch, date, place]), main = list.filter((p) => p.v.p1 >= 5), rest = list.filter((p) => p.v.p1 < 5);
  return (
    <div>
      <Head t={t} phone={phone} title="Town by town" sub="The chance of 1 cm of snow or more, the likeliest first. Press one to see it on the map" />
      <div style={{ display: 'grid', gridTemplateColumns: phone ? 'minmax(0, 1fr)' : 'repeat(auto-fit, minmax(330px, 1fr))', gap: '0 34px' }}>
        {main.map(({ name, lat, lon, v }) => { const hours = v.p1 >= 10 ? hoursOf(v.when) : null; return (
          <button key={name} type="button" onClick={() => go(lat, lon, name)} style={{ border: 'none', borderTop: `1px solid ${t.line}`, background: 'none', cursor: 'pointer', textAlign: 'left', color: t.ink, padding: '8px 0', display: 'grid', gridTemplateColumns: '92px minmax(0, 1fr) 42px', gap: '2px 10px', alignItems: 'center', alignContent: 'start' }}>
            <b translate="no" style={{ fontSize: 14, fontWeight: 800 }}>{name}</b>
            <span aria-hidden="true" style={{ height: 10, borderRadius: 5, background: t.track, overflow: 'hidden' }}><i style={{ display: 'block', height: '100%', width: `${v.p1}%`, minWidth: v.p1 ? 3 : 0, borderRadius: 5, background: PINK }} /></span>
            <b style={{ fontSize: 14.5, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{`${Math.round(v.p1)}%`}</b>
            {!simple && v.most >= 0.5 && <span style={{ gridColumn: '2 / -1', fontSize: 12.5, color: t.ink2, lineHeight: 1.35 }}><span>{v.most < 0.95 ? 'Under 1 cm at most' : v.snow < 0.1 ? `Could reach ${Math.round(v.most)} cm` : `${amount(v.snow)}, could reach ${Math.round(v.most)} cm`}</span>{hours && <>{' · '}<span>{hours === 'All day' ? hours : `Most likely ${hours}`}</span></>}</span>}
          </button>
        ); })}
      </div>
      {rest.length > 0 && <p style={{ margin: 0, borderTop: main.length ? `1px solid ${t.line}` : 'none', padding: '10px 0 0' }}><b style={{ fontSize: 13.5, color: t.ink }}>Under 5%:</b>{' '}<Few t={t} list={rest.map((p) => [p.name, p.v.p1])} /></p>}
    </div>
  );
}
function Roads({ t, phone, day, go }) {
  const list = [...day.roads].sort((a, b) => b.cm - a.cm || b.p1 - a.p1).filter((r) => r.p1 >= 10).slice(0, 10);
  return (
    <div>
      <Head t={t} phone={phone} title="On the main roads" sub="The worst stretch of each road. Press one to see it on the map" />
      {list.length ? list.map((r) => (
        <button key={r.name} type="button" onClick={() => go(r.snow_at[1], r.snow_at[0], r.name)} style={{ width: '100%', display: 'grid', gridTemplateColumns: '64px minmax(0, 1fr) 42px', gap: 12, alignItems: 'center', border: 'none', borderTop: `1px solid ${t.line}`, background: 'none', cursor: 'pointer', padding: '8px 0', textAlign: 'left', color: t.ink }}>
          <b translate="no" style={{ fontSize: 12.5, fontWeight: 850, textAlign: 'center', padding: '2px 0', borderRadius: 5, background: /M/.test(r.name) ? '#1F56B5' : '#0E7A4B', color: '#fff' }}>{r.name}</b>
          <span style={{ fontSize: 13.5, fontWeight: 700 }}>{r.cm < 0.1 ? `Could reach ${r.most < 0.95 ? 'under 1' : Math.round(r.most)} cm` : `${amount(r.cm)}, could reach ${Math.max(1, Math.round(r.most))} cm`}</span>
          <b style={{ fontSize: 13.5, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{`${r.p1}%`}</b>
        </button>
      )) : <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5, color: t.ink2 }}>No main road is likely to have snow lying on this day.</p>}
    </div>
  );
}

function waitText(wait) {
  if (!wait) return '';
  if (wait.over || !wait.next.length) return 'The last forecasts are in.';
  const n = wait.next[0];
  if (n.busy) return `Being added now: ${n.name} ${runText(n.run)}`;
  return Date.parse(n.at) < Date.now() ? `Next in: ${n.name} ${runText(n.run)}, any time now` : `Next in: ${n.name} ${runText(n.run)}, usually about ${clock(n.at)}`;
}
const INFO = [
  ['What this is', ['Weather centres run each forecast many times over, every time from a slightly different start. This page counts what every one of those runs brings on Saturday and on Sunday, each day by itself. A new run is added by itself as soon as it is out.']],
  ['How to read it', ['Choose the day at the top: everything below it is for that day alone.',
    'The map: every square is 500 m wide. How much is the likeliest amount, and could reach is what one forecast in ten goes beyond. Hour by hour shows where snow falls in each three hours, whether or not it settles.',
    'Region by region: the bar shows in how many of the forecasts 1 cm of snow or more lies on at least half of the region, on at least a tenth of it, and on less. The cells are the chance that it snows there in each three hours. Low ground is below 150 m, hills are above 300 m.',
    'Each model by itself: where one map is pink and the others are not, only that model has the snow, and the chance is lower.',
    'Your place: search for a town, village or postcode. The drift stands every forecast in a row as a column of snow, and the flags show how deep it is in one forecast in ten, in four and in two.']],
  ['Where the chances come from', ['The Met Office’s 2 km ensemble counts for half, the UKV, ICON-EU and AROME for 15 parts in 100, and the global ensembles for 35. Those are first fitted to the height of the land, for hills are colder than the valleys below them.']],
  ['Good to know', ['Amounts of snow are the snow that lies on the ground, new on that day and at its deepest. Most of what falls just above 0 °C melts, so this is less than the snow that falls.',
    'Snow showers are small. One town can have several centimetres and the next one none, so look at the chance as well as at the amount.']],
];

export default function SnowDays({ t, phone, style, ask, onAsked, data, again, fine }) {
  const watch = data.watch, dates = watch.event.dates, [chosen, setDate] = useState(null), date = chosen || firstDay(watch.event), d = dates.indexOf(date);
  const [info, setInfo] = useState(false), [hot, setHot] = useState(null), [frame, setFrame] = useState(null), [at, setAt] = useState(null), goRef = useRef(() => {}), top = useRef(null);
  const [simple, setSimple] = useState(() => { try { return localStorage.getItem('snowwatch.simple') === '1'; } catch { return false; } });
  const plain = (v) => { setSimple(v === 'simple'); setHot(null); try { localStorage.setItem('snowwatch.simple', v === 'simple' ? '1' : '0'); } catch { /* not kept: no matter */ } };
  /* one place, on the day chosen: the page's watch and the server's numbers cut to it */
  const spot = usePlace(watch, again), ofDay = useMemo(() => ({ ...watch, event: { ...watch.event, name: longDay(date), days: longDay(date) }, sources: watch.sources.map((s) => ({ ...s, run: s.runs[d] || s.run, gives: s.runs[d] ? ['snow'] : [] })) }), [watch, date, d]);
  const own = useMemo(() => { const x = spot.got?.data?.days?.[d]; return { ...spot, got: spot.got && { ...spot.got, watch: ofDay, data: x ? { ...x, updated: spot.got.data.updated } : spot.got.data && null } }; }, [spot, ofDay, d]);   // eslint-disable-line react-hooks/exhaustive-deps
  const mine = spot.own && spot.got?.data ? spot.got.place : null, pin = useMemo(() => (mine ? { lat: mine.lat, lon: mine.lon, name: mine.name } : null), [mine?.lat, mine?.lon, mine?.name]);    // eslint-disable-line react-hooks/exhaustive-deps
  const day = fine?.days[d], rows = useMemo(() => (day ? regionsOf(day) : []), [day]), outlook = useMemo(() => data.outlook && { ...data.outlook, days: data.outlook.days.filter((x) => x.date === date) }, [data.outlook, date]);
  const page = useRef(null), [storm, setStorm] = useState(false);
  useEffect(() => { if (ask && followed()) setStorm(true); else if (ask) onAsked?.(); }, [ask]);       // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { const el = page.current; return () => emptyCanvases(el); }, []);
  const show = () => top.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  const region = (id) => { goRef.current(boxOf(id)); setAt(null); show(); };
  const near = (lat, lon, name) => { const [x, y] = toMap(lon, lat), r = 60000; goRef.current({ w: x - r, e: x + r, s: y - r, n: y + r }); setAt({ lat, lon, name, near: null }); show(); };
  /* no frosted glass and no more than one large map at a time: the page is long, and a phone's memory is not */
  const card = { ...t.glass, backdropFilter: 'none', WebkitBackdropFilter: 'none', background: t.light ? '#FAFCFF' : '#0C1421', borderRadius: t.flat ? 14 : 22, padding: phone ? '14px 14px 16px' : '16px 20px 20px', minWidth: 0 };
  const rule = { borderTop: `1px solid ${t.line}`, paddingTop: phone ? 16 : 18 }, two = { display: 'grid', gridTemplateColumns: phone ? 'minmax(0, 1fr)' : 'repeat(auto-fit, minmax(min(430px, 100%), 1fr))', gap: phone ? 24 : '26px 34px', alignItems: 'start' };
  const picture = async () => {
    const { DAYS_POSTER, drawDaysPoster } = await import('@/lib/snowDaysPoster'), [ground, logo, much, chance] = await Promise.all([loadGround(), loadLogo(), loadLayer(fine, `d${d}_snow`), loadLayer(fine, `d${d}_snow_1`)]);
    return [await pictureFile(DAYS_POSTER.W, DAYS_POSTER.H, async (ctx) => drawDaysPoster(ctx, { watch, fine, day, rows, ground, logo, much, chance, simple })), `MyWeatherUK_Snow_Watch_${weekday(date)}_${simple ? 'Simple_' : ''}${fileStamp(fine.updated)}.png`];
  };
  return (
    <div ref={page} className="md-noscroll" style={{ ...style, overflowY: 'auto', display: 'grid', gap: 10, alignContent: 'start', borderRadius: t.flat ? 0 : 24, background: t.light ? '#DDE7F2' : '#070C15' }}>
      <section style={{ ...card, maxWidth: 1240, width: '100%', justifySelf: 'center', boxSizing: 'border-box', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: phone ? 22 : 26 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: phone ? 14 : 16 }}>
          <div>
            <ChartHead t={t} phone={phone} title="Snow Watch" sub={`The snow risk for ${watch.event.days}`} info infoOpen={info} onInfo={() => setInfo((v) => !v)} right={<><Choice t={t} label="How much to show" value={simple ? 'simple' : 'full'} onChange={plain} items={[['full', 'Detailed'], ['simple', 'Simple']]} />{day && <Save t={t} make={picture} />}</>} />
            {info && <Explainer t={t} sections={INFO} onClose={() => setInfo(false)} />}
            <p style={{ margin: '4px 0 0', fontSize: 12.5, lineHeight: 1.45, color: t.ink2, display: 'flex', gap: '2px 14px', flexWrap: 'wrap' }}><b style={{ color: t.ink3 }}>{`Updated ${updatedText(fine && fine.updated > watch.updated ? fine.updated : watch.updated)}`}</b><span>{waitText(data.wait)}</span></p>
          </div>
          {day && <DaySwitch t={t} phone={phone} fine={fine} main={watch.event.main} value={date} onChange={(v) => { setDate(v); setAt(null); setHot(null); }} dates={dates} />}
          {day && <Who t={t} phone={phone} rows={rows} go={region} />}
        </div>
        {!day && <p style={{ margin: 0, fontSize: 13.5, color: t.ink2 }}>The detailed maps are being put together: back in a few minutes.</p>}
        {day && (
          <div ref={top} style={{ ...rule, display: 'grid', gridTemplateColumns: phone ? 'minmax(0, 1fr)' : 'repeat(auto-fit, minmax(min(430px, 100%), 1fr))', gap: phone ? 24 : '26px 34px', alignItems: 'start', scrollMarginTop: 8 }}>
            <div style={{ minWidth: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 14 }}>
              <div><Head t={t} phone={phone} title={longDay(date)} sub={phone ? 'Press a spot for its numbers. Zoom in with + or two fingers' : 'Drag to move, zoom with + or Ctrl and the wheel, press a spot for its numbers'} />
                <DayMap t={t} phone={phone} fine={fine} d={d} date={date} pin={pin} simple={simple} frame={frame} setFrame={setFrame} at={at} setAt={setAt} goRef={goRef} /></div>
              {at && <Spot t={t} phone={phone} at={at} date={date} onClear={() => setAt(null)} />}
              {!simple && !phone && <Roads t={t} phone={phone} day={day} go={near} />}
            </div>
            <Regions t={t} phone={phone} rows={rows} fine={fine} d={d} simple={simple} go={region} />
          </div>
        )}
        <div style={rule}><SnowPlace t={t} phone={phone} spot={own} watch={ofDay} kinds={ONLY} simple={simple} hot={hot} setHot={setHot} /></div>
        {day && !simple && <div style={rule}><Towns t={t} phone={phone} fine={fine} watch={watch} date={date} place={null} simple={simple} go={near} /></div>}
        {day && !simple && phone && <div style={rule}><Roads t={t} phone={phone} day={day} go={near} /></div>}
        {(outlook?.days.length > 0 || day) && <div style={{ ...rule, ...two }}>{outlook?.days.length > 0 && <SnowOutlooks t={t} phone={phone} outlook={outlook} />}{day && (simple ? <Towns t={t} phone fine={fine} watch={watch} date={date} place={null} simple={simple} go={near} /> : <Models t={t} phone={phone} day={day} small={fine.small} />)}</div>}
        {followed() && (
          <div style={rule}>
            {storm ? <StormTracker t={t} phone={phone} ask onAsked={onAsked} /> : <button type="button" onClick={() => setStorm(true)} style={{ border: 'none', cursor: 'pointer', display: 'inline-flex', gap: 6, alignItems: 'center', padding: '9px 14px', borderRadius: t.flat ? 9 : 999, background: t.track, color: t.ink, fontSize: 13.5, fontWeight: 750 }}>{`Follow ${STORM.name} live`}<ChevronRight size={15} aria-hidden="true" /></button>}
          </div>
        )}
        {day && (
          <div style={{ fontSize: 12, lineHeight: 1.5, color: t.ink2, borderTop: `1px solid ${t.line}`, paddingTop: 10 }}>
            <p style={{ margin: 0 }}>{`${day.forecasts} forecasts for ${longDay(date)}. Snow lying on the ground, new on that day.`}</p>
            <p style={{ margin: '4px 0 0' }}>Contains data from {[...day.sources, ...day.models.slice(1)].map((s, i) => <React.Fragment key={`${s.name}${s.run}`}>{i > 0 && ', '}<span style={{ whiteSpace: 'nowrap' }}>{s.name} {runOn(s.run)}</span></React.Fragment>)}</p>
          </div>
        )}
      </section>
    </div>
  );
}
const ONLY = ['snow'];
