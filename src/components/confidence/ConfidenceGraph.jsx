/* The Forecast Confidence graph: how well all the models and their ensembles agree, day by day.

   One line over the next 14 days from 0 (the models say quite different things) to 100 (they all agree).
   Where it is above what is usual that many days ahead it is green, below it red, the colour changing at the
   very point the lines cross; the average itself is the calm dashed line. A tap, a hover or the arrow keys
   pick a day: its number, how it compares, and what the issues before this one said about the same day.

   The data is /api/confidence (server/confidence), which works it out after every Weather Patterns run. */
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Info, X } from 'lucide-react';
import { confidenceSentence, levelOf, longDay, splitAtAverage, sampleCurve, stateOf } from './confidenceCurve';

const day = (iso, o) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', ...o });
const ukWhen = (iso) => {
  const d = new Date(iso), f = (o) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', ...o }).format(d);
  return `${f({ weekday: 'long', day: 'numeric', month: 'long' })}, ${f({ hour: '2-digit', minute: '2-digit' })}`;
};

/** The latest index (or the one of `issueId`), looked for again every few minutes. */
export function useConfidence(issueId = '') {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const last = useRef('');
  useEffect(() => {
    const ac = new AbortController();
    last.current = '';
    const get = () => fetch(`/api/confidence${issueId ? `?issue=${issueId}` : ''}`, { signal: ac.signal })
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.text(); })
      .then((t) => { if (t !== last.current) { last.current = t; setState({ data: JSON.parse(t), error: null, loading: false }); } })
      .catch((e) => { if (e.name !== 'AbortError') setState((s) => ({ ...s, error: e.message, loading: false })); });
    get();
    const t = setInterval(() => { if (!document.hidden) get(); }, 4 * 60e3);
    return () => { ac.abort(); clearInterval(t); };
  }, [issueId]);
  return state;
}

const pathOf = (pts, X, Y) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${X(x).toFixed(1)} ${Y(y).toFixed(1)}`).join('');

function Graph({ days, sel, onSel, narrow }) {
  const W = narrow ? 360 : 1000, H = narrow ? 260 : 330;
  const M = narrow ? { l: 30, r: 12, t: 14, b: 42 } : { l: 44, r: 20, t: 16, b: 46 };
  const N = days.length;
  const X = (i) => M.l + ((W - M.l - M.r) * i) / (N - 1), Y = (v) => M.t + (H - M.t - M.b) * (1 - v / 100);
  const parts = useMemo(() => splitAtAverage(days.map((d) => d.index), days.map((d) => d.average)), [days]);
  const avg = useMemo(() => sampleCurve(days.map((d) => d.average)), [days]);
  const svg = useRef(null);
  const pick = (e) => {
    const r = svg.current.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * W;
    onSel(Math.max(0, Math.min(N - 1, Math.round(((x - M.l) / (W - M.l - M.r)) * (N - 1)))));
  };
  const key = (e) => {
    const k = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (k) { e.preventDefault(); onSel(Math.max(0, Math.min(N - 1, sel + k))); }
  };
  const s = days[sel], up = s.index >= s.average;
  return (
    <svg ref={svg} className="fc-svg" viewBox={`0 0 ${W} ${H}`} role="slider" tabIndex={0} aria-label="Day of the forecast"
      aria-valuemin={1} aria-valuemax={N} aria-valuenow={sel + 1}
      aria-valuetext={`${longDay(s.date)}: ${Math.round(s.index)} out of 100, average ${Math.round(s.average)}`}
      onPointerMove={(e) => { if (e.pointerType === 'mouse') pick(e); }} onPointerDown={pick} onKeyDown={key}>
      {[0, 25, 50, 75, 100].map((v) => (
        <g key={v}>
          <line x1={M.l} x2={W - M.r} y1={Y(v)} y2={Y(v)} className="fc-grid" />
          <text x={M.l - 8} y={Y(v)} className="fc-y" textAnchor="end" dominantBaseline="central">{v}</text>
        </g>
      ))}
      {parts.map((p, i) => <path key={`a${i}`} d={`${pathOf([...p.line, ...p.base.slice().reverse()], X, Y)}Z`} className={p.above ? 'fc-area-up' : 'fc-area-down'} />)}
      <path d={pathOf(avg, X, Y)} className="fc-avg" />
      {parts.map((p, i) => <path key={`l${i}`} d={pathOf(p.line, X, Y)} className={p.above ? 'fc-line-up' : 'fc-line-down'} />)}
      <line x1={X(sel)} x2={X(sel)} y1={M.t} y2={H - M.b} className="fc-cursor" />
      {days.map((d, i) => (
        <g key={d.date}>
          {i !== sel && <circle cx={X(i)} cy={Y(d.index)} r={narrow ? 2.6 : 4} className={d.index >= d.average ? 'fc-dot-up' : 'fc-dot-down'} />}
          {(!narrow || i % 2 === 0 || i === sel) && !(narrow && i !== sel && Math.abs(i - sel) === 1) && (
            <text x={X(i)} y={H - M.b + (narrow ? 17 : 20)} textAnchor="middle" className={`fc-x${i === sel ? ' is-sel' : ''}`}>
              {day(d.date, { weekday: 'short' })}
              <tspan x={X(i)} dy={narrow ? 13 : 16} className="fc-x2">{day(d.date, { day: 'numeric' })}</tspan>
            </text>
          )}
        </g>
      ))}
      <circle cx={X(sel)} cy={Y(s.average)} r={narrow ? 3 : 4} className="fc-avg-dot" />
      <circle cx={X(sel)} cy={Y(s.index)} r={narrow ? 6 : 8} className={`fc-sel ${up ? 'fc-dot-up' : 'fc-dot-down'}`} />
    </svg>
  );
}

/* what the issues before this one said about the same day: a small line, oldest on the left */
function Earlier({ issue, date }) {
  const pts = useMemo(() => {
    const out = [];
    for (const e of issue.earlier || []) {
      const k = Math.round((Date.parse(date) - Date.parse(e.first)) / 864e5);
      if (k >= 0 && k < e.index.length) out.push({ issued: e.issued, v: e.index[k], a: e.average[k] });
    }
    const now = issue.days.find((d) => d.date === date);
    if (now) out.push({ issued: issue.issued, v: now.index, a: now.average });
    return out.slice(-8);
  }, [issue, date]);
  if (pts.length < 2) return <p className="fc-note">Earlier issues are shown here from the next issue on.</p>;
  const W = 260, H = 58, X = (i) => 10 + ((W - 20) * i) / (pts.length - 1);
  const lo = Math.min(...pts.map((p) => p.v)) - 6, hi = Math.max(...pts.map((p) => p.v)) + 6, Y = (v) => 8 + (H - 16) * (1 - (v - lo) / (hi - lo));
  const name = (p) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short' }).format(new Date(p.issued));
  return (
    <div className="fc-earlier">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={pts.map((p) => `${name(p)}: ${Math.round(p.v)}`).join(', ')}>
        <path d={pathOf(pts.map((p, i) => [i, p.v]), X, Y)} className="fc-mini" />
        {pts.map((p, i) => <circle key={p.issued} cx={X(i)} cy={Y(p.v)} r={i === pts.length - 1 ? 5 : 3.5} className={p.v >= p.a ? 'fc-dot-up' : 'fc-dot-down'} />)}
      </svg>
      <div className="fc-mini-x">{pts.map((p) => <span key={p.issued}><b>{Math.round(p.v)}</b>{name(p)}</span>)}</div>
    </div>
  );
}

function Explainer({ issue, onClose }) {
  const a = issue.average;
  return (
    <div className="fc-info" role="note">
      <button type="button" className="fc-x-btn" onClick={onClose} aria-label="Close"><X size={16} /></button>
      <h4>What it is</h4>
      <p>One number a day for how well every forecast model, and every run of their ensembles, agrees about the UK and Ireland. 100 means they all say the same. 0 means they differ as much as two days picked at random at this time of year. It compares the pressure pattern, the height of the air above us and the warmth of the air mass.</p>
      <h4>How to read it</h4>
      <p>The line falls to the right because the future is always less certain. The dashed line is how certain the forecast usually is that many days ahead.</p>
      <ul>
        <li><i className="fc-sw fc-sw-up" /> Green: the models agree more than usual for that far ahead.</li>
        <li><i className="fc-sw fc-sw-down" /> Red: they agree less than usual.</li>
        <li><i className="fc-sw fc-sw-avg" /> Dashed: the average.</li>
      </ul>
      <h4>Why it matters</h4>
      <p>When it is green, the outlook for that day is less likely to change. When it is red, the details could change a lot, so check again before making plans. It says how sure the forecast is, not whether the weather will be good or bad.</p>
      <h4>Does it work?</h4>
      <p>It was checked on 133 past forecasts. For the first eight days, days above average turned out about a quarter closer to what happened than days below it. After about day 10 it says little, because every forecast is unsure by then.</p>
      <h4>Where the numbers come from</h4>
      <p>{issue.runs} runs from {issue.centres} forecast centres: {issue.models.map((m) => `${m.name}${m.runs > 1 ? ` (${m.runs})` : ''}`).join(', ')}. Each centre counts the same, however many runs it has. Models that do not reach the later days drop out of them. The average comes from {a.issues} past forecasts and is added to with every issue.</p>
      <p className="fc-src">Data: {issue.source}.</p>
    </div>
  );
}

/** The whole panel: the sentence, the graph, the chosen day and its past. `narrow` is measured, not assumed. */
export default function ConfidencePanel({ data, error, isDark, isOld = false }) {
  const issue = data?.issue;
  const [sel, setSel] = useState(4);
  const [info, setInfo] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const box = useRef(null), id = useId();
  useEffect(() => {
    if (!box.current || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([e]) => setNarrow(e.contentRect.width < 620));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  const days = issue?.days, k = days ? Math.min(sel, days.length - 1) : 0, d = days?.[k];
  const diff = d ? Math.round(d.index) - Math.round(d.average) : 0;
  return (
    <section ref={box} className={`fc${isDark ? '' : ' fc-light'}`} aria-labelledby={id}>
      <style>{CSS}</style>
      <header className="fc-head">
        <h2 id={id}>Forecast confidence</h2>
        {issue && <button type="button" className="fc-i" onClick={() => setInfo((v) => !v)} aria-expanded={info} aria-label="What is this?"><Info size={17} /></button>}
        {issue && <span className="fc-when">{isOld ? 'Run' : 'Last run'}: <b>{ukWhen(issue.issued)}</b></span>}
      </header>
      {!issue && <p className="fc-empty">{error ? 'The confidence graph could not be loaded.' : data ? 'The first confidence graph is being worked out.' : 'Loading the confidence graph…'}</p>}
      {issue && (
        <>
          <p className="fc-sum">{confidenceSentence(days)}</p>
          {info && <Explainer issue={issue} onClose={() => setInfo(false)} />}
          <div className="fc-body">
            <div className="fc-plot">
              <div className="fc-ends"><span>Models agree</span></div>
              <Graph days={days} sel={k} onSel={setSel} narrow={narrow} />
              <div className="fc-key">
                <span><i className="fc-sw fc-sw-up" />Above average</span>
                <span><i className="fc-sw fc-sw-down" />Below average</span>
                <span><i className="fc-sw fc-sw-avg" />Average</span>
              </div>
            </div>
            <aside className="fc-day" aria-live="polite">
              <span className="fc-day-name">{longDay(d.date)}</span>
              <span className="fc-day-v"><b>{Math.round(d.index)}</b><em>out of 100</em></span>
              <span className={`fc-day-d is-${stateOf(d)}`}>
                {diff > 0 ? `▲ ${diff} above average` : diff < 0 ? `▼ ${-diff} below average` : 'On the average'}
              </span>
              <span className="fc-day-l">{`${levelOf(d.index)} confidence · average ${Math.round(d.average)} · ${d.runs} runs`}</span>
              <span className="fc-day-h">What each issue said about this day</span>
              <Earlier issue={issue} date={d.date} />
            </aside>
          </div>
        </>
      )}
    </section>
  );
}

const CSS = `
.fc { --fc-up: #35c487; --fc-down: #f2706b; --fc-ink: #f2f6fc; --fc-ink2: #a9b8cc; --fc-ink3: #8595ab; --fc-rule: rgba(255,255,255,.09); --fc-avg: #b8c4d4; --fc-bg: #070c16;
  container-type: inline-size; color: var(--fc-ink); }
.fc.fc-light { --fc-up: #12915a; --fc-down: #d0413c; --fc-ink: #0b1220; --fc-ink2: #475a71; --fc-ink3: #64758a; --fc-rule: rgba(15,23,42,.1); --fc-avg: #55677e; --fc-bg: #ffffff; }
.fc-head { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; }
.fc-head h2 { margin: 0; font-size: clamp(1.25rem, 2.4vw, 1.6rem); font-weight: 700; letter-spacing: -.025em; }
.fc-i { display: grid; place-items: center; width: 32px; height: 32px; padding: 0; border: 0; border-radius: 50%; background: none; color: var(--fc-ink2); cursor: pointer; }
.fc-i:hover, .fc-i[aria-expanded='true'] { color: var(--fc-ink); background: var(--fc-rule); }
.fc-when { margin-left: auto; font-size: .84rem; color: var(--fc-ink2); }
.fc-when b { font-weight: 650; color: var(--fc-ink); }
.fc-sum { margin: 6px 0 14px; max-width: 70ch; font-size: clamp(.98rem, 1.5vw, 1.08rem); line-height: 1.5; color: var(--fc-ink2); }
.fc-empty { margin: 10px 0 0; color: var(--fc-ink2); }
.fc-body { display: grid; grid-template-columns: minmax(0, 1fr) 280px; gap: 12px 28px; align-items: start; }
.fc-ends { padding-left: 44px; font-size: .74rem; color: var(--fc-ink3); }
.fc-svg { display: block; width: 100%; height: auto; cursor: crosshair; touch-action: pan-y; outline: none; border-radius: 10px; }
.fc-svg:focus-visible { box-shadow: 0 0 0 2px #56b6f5; }
.fc-grid { stroke: var(--fc-rule); stroke-width: 1; }
.fc-y { font-size: 12px; fill: var(--fc-ink3); }
.fc-x { font-size: 13px; font-weight: 600; fill: var(--fc-ink2); }
.fc-x.is-sel { fill: var(--fc-ink); font-weight: 750; }
.fc-x2 { font-weight: 500; }
.fc-area-up { fill: var(--fc-up); opacity: .2; } .fc-area-down { fill: var(--fc-down); opacity: .22; }
.fc-line-up, .fc-line-down { fill: none; stroke-width: 3.4; stroke-linecap: round; stroke-linejoin: round; }
.fc-line-up { stroke: var(--fc-up); } .fc-line-down { stroke: var(--fc-down); }
.fc-avg { fill: none; stroke: var(--fc-avg); stroke-width: 1.8; stroke-dasharray: 5 5; }
.fc-cursor { stroke: var(--fc-ink3); stroke-width: 1; opacity: .55; }
.fc-dot-up { fill: var(--fc-up); } .fc-dot-down { fill: var(--fc-down); } .fc-avg-dot { fill: var(--fc-avg); }
.fc-sel { stroke: var(--fc-bg); stroke-width: 2.5; }
.fc-key { display: flex; flex-wrap: wrap; gap: 4px 18px; margin: 6px 0 0 44px; font-size: .8rem; color: var(--fc-ink2); }
.fc-key span { display: inline-flex; align-items: center; gap: 7px; }
.fc-sw { display: inline-block; flex: 0 0 18px; width: 18px; height: 4px; border-radius: 3px; vertical-align: middle; }
.fc-sw-up { background: var(--fc-up); } .fc-sw-down { background: var(--fc-down); }
.fc-sw-avg { height: 0; border-radius: 0; border-top: 2px dashed var(--fc-avg); }
.fc-day { display: flex; flex-direction: column; gap: 2px; padding: 2px 0 0 24px; border-left: 1px solid var(--fc-rule); }
.fc-day-name { font-size: .95rem; font-weight: 650; }
.fc-day-v { display: flex; align-items: baseline; gap: 8px; }
.fc-day-v b { font-size: 2.9rem; font-weight: 750; letter-spacing: -.045em; line-height: 1.1; }
.fc-day-v em { font-style: normal; font-size: .84rem; color: var(--fc-ink2); }
.fc-day-d { font-size: .95rem; font-weight: 700; }
.fc-day-d.is-up { color: var(--fc-up); } .fc-day-d.is-down { color: var(--fc-down); } .fc-day-d.is-same { color: var(--fc-ink2); }
.fc-day-l { font-size: .82rem; color: var(--fc-ink2); }
.fc-day-h { margin-top: 14px; font-size: .8rem; font-weight: 650; color: var(--fc-ink2); }
.fc-note { margin: 4px 0 0; font-size: .8rem; color: var(--fc-ink3); }
.fc-earlier svg { display: block; width: 100%; height: auto; }
.fc-mini { fill: none; stroke: var(--fc-avg); stroke-width: 1.8; }
.fc-mini-x { display: flex; justify-content: space-between; font-size: .7rem; color: var(--fc-ink3); }
.fc-mini-x span { display: flex; flex-direction: column; align-items: center; min-width: 22px; }
.fc-mini-x b { font-size: .8rem; font-weight: 700; color: var(--fc-ink); font-variant-numeric: tabular-nums; }
.fc-info { position: relative; margin: 0 0 18px; padding: 14px 48px 14px 18px; border-left: 3px solid #56b6f5; background: var(--fc-rule); border-radius: 0 12px 12px 0; font-size: .92rem; line-height: 1.55; color: var(--fc-ink2); }
.fc-info h4 { margin: 12px 0 2px; font-size: .95rem; font-weight: 700; color: var(--fc-ink); }
.fc-info h4:first-of-type { margin-top: 0; }
.fc-info p, .fc-info ul { margin: 0; max-width: 84ch; }
.fc-info ul { padding: 4px 0 0; list-style: none; }
.fc-info li .fc-sw { margin-right: 8px; }
.fc-src { margin-top: 8px !important; font-size: .78rem; }
.fc-x-btn { position: absolute; top: 8px; right: 8px; display: grid; place-items: center; width: 32px; height: 32px; padding: 0; border: 0; border-radius: 50%; background: none; color: var(--fc-ink2); cursor: pointer; }
@container (max-width: 860px) {
  .fc-body { grid-template-columns: minmax(0, 1fr); }
  .fc-day { padding: 12px 0 0; border-left: 0; border-top: 1px solid var(--fc-rule); }
}
@container (max-width: 620px) {
  .fc-when { flex: 1 0 100%; margin: 0; }
  .fc-ends { padding-left: 30px; } .fc-key { margin-left: 0; gap: 4px 14px; }
  .fc-y { font-size: 11px; } .fc-x { font-size: 11.5px; } .fc-line-up, .fc-line-down { stroke-width: 2.8; }
}
`;
