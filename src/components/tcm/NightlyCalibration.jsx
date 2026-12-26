/* TCM NOVA's nightly calibration (26 Dec 2026, the user: "make it so the text and everything is easy to understand, it shows clearly what it
   changed in the code/calibration"). One night at a time: how the day's maps did against the lightning, the numbers it changed as the lines
   of the file they stand in, what each does to a chance on the map, and whether the learning helps. On computers a section under the
   map (TCMNova.jsx), on phones a sheet (TCMScreen.jsx). Its words are made in lib/novaNightly.js from the night's own numbers. */
import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { novaFetch } from '@/lib/novaRuns';
import { runWhen } from '@/lib/runWords';
import { AUTUMN, PARTS, basis, casesOf, closest, figures, gains, headline, helps, longDay, numbersOf, partOf, percent, recordLines, shares, short, shortDay, sideOf, steps, tried } from '@/lib/novaNightly';
import './nightly.css';

const ask = (url) => novaFetch(url).then((r) => (r.ok ? r.json() : Promise.reject(new Error('The calibration could not be loaded.'))));
const Fold = ({ name, children }) => <details className="nc-fold"><summary>{name}<ChevronDown aria-hidden="true" /></summary>{children}</details>;
/* a chance before and after */
const Change = ({ before, after, same }) => (same ? <span className="nc-change"><b>{percent(after)}</b><small>no visible change</small></span>
  : <span className="nc-change"><i>{percent(before)}</i><ChevronRight aria-hidden="true" /><b>{percent(after)}</b></span>);

/* the nights to pick from, and one back or on */
function Nights({ nights, day, onDay }) {
  const at = nights.findIndex((n) => n.day === day), to = (k) => () => onDay(nights[k].day);
  return (
    <div className="nc-nights">
      <button type="button" onClick={to(at + 1)} disabled={at + 1 >= nights.length} aria-label="The night before"><ChevronLeft aria-hidden="true" /></button>
      <select value={day} onChange={(e) => onDay(e.target.value)} aria-label="Which day was checked">{nights.map((n) => <option key={n.day} value={n.day}>{shortDay(n.day)}</option>)}</select>
      <button type="button" onClick={to(at - 1)} disabled={at < 1} aria-label="The night after"><ChevronRight aria-hidden="true" /></button>
    </div>
  );
}

/* for each step of the chance: what the maps said (the mark) and how often lightning came (the bar) */
function Steps({ rows }) {
  return (
    <>
      <p className="nc-legend"><span><i className="is-came" />Lightning came</span><span><i className="is-said" />The maps said</span></p>
      <table className="nc-steps">
        <thead><tr><th>Chance on the map</th><th aria-hidden="true" /><th>Said</th><th>Came</th><th className="is-places">Places</th></tr></thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.name} className={s.few ? 'is-few' : ''}>
              <td>{s.name}</td>
              <td aria-hidden="true"><span className="nc-bar"><i style={{ width: `${s.came * 100}%` }} /><b style={{ left: `${s.said * 100}%` }} /></span></td>
              <td>{short(s.said)}</td><td className="is-main">{short(s.came)}</td><td className="is-places">{s.places}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

/* what each night or week gained: a bar above the line is less error than with the first numbers, one below it more */
function Gains({ rows, week }) {
  const top = Math.max(1, ...rows.map((r) => Math.abs(r.value))), few = rows.length <= 9;
  return (
    <div className="nc-gains">
      <div className="nc-axis"><p><span>Less error</span><span>More error</span></p>{week && <small>Week of</small>}</div>
      {rows.map((r, i) => {
        const h = `${(Math.abs(r.value) / top) * 37}%`, up = r.value >= 0, text = `${Math.abs(r.value).toFixed(1)}%`;
        return (
          <span key={r.name} title={week ? (up ? `Week of ${r.name}: ${text} less error` : `Week of ${r.name}: ${text} more error`) : up ? `${r.name}: ${text} less error` : `${r.name}: ${text} more error`}>
            <span className="nc-col">
              <i className={up ? 'is-up' : 'is-down'} style={up ? { bottom: '50%', height: h } : { top: '50%', height: h }} />
              {few && <b style={up ? { bottom: `calc(50% + ${h} + 3px)` } : { top: `calc(50% + ${h} + 3px)` }}>{text}</b>}
            </span>
            <small>{few || i === 0 || i === rows.length - 1 ? r.name : ''}</small>
          </span>
        );
      })}
    </div>
  );
}

/* a line of the file, as it was and as it is */
const Diff = ({ line, was, is }) => (
  <code className="nc-diff">
    {line != null && <small>{line}</small>}
    <span>{was != null && <span className="is-out"><i>−</i>{was}</span>}{is != null && <span className="is-in"><i>+</i>{is}</span>}</span>
  </code>
);
function NumberRow({ n }) {
  const Arrow = n.up ? ArrowUp : ArrowDown;
  return (
    <li>
      <div className="nc-num-name"><b><Arrow className={n.up ? 'is-up' : 'is-down'} aria-label={n.up ? 'Raised' : 'Lowered'} />{n.name}</b><span>{n.what}</span></div>
      <Diff line={n.line} was={n.was} is={n.is} />
      <div className="nc-num-does">{n.does && (n.does.same ? <span>Too little to see on a map.</span> : <><Change {...n.does} /><span>{`${n.does.name}, ${n.does.when}`}</span></>)}</div>
    </li>
  );
}

function What({ night, part, newest }) {
  const side = sideOf(night, part), all = numbersOf(night, part), clear = all.filter((n) => n.does && !n.does.same), small = all.filter((n) => !clear.includes(n)), marks = part === 'main' ? recordLines(night) : [];
  const trial = side.use === 'trial', cases = casesOf(night, part), moved = cases.some((c) => !c.same);
  return (
    <>
      <h3>What it changed in the code</h3>
      {!all.length ? <p>{trial ? 'Nothing yet. Hyper-Short goes on with the numbers it began with until the trial has shown that the learned ones are better.' : 'Nothing: every number stays as it was.'}</p> : (
        <>
          <p>{part === 'main' ? 'The chances for the UK and Ireland come from one equation with 14 numbers. They stand in one file, which every run reads before it starts. A higher number means higher chances wherever that ingredient is found.'
            : 'These few numbers raise, lower or sharpen the chances the model gives. They stand in one file, which every run reads before it starts.'}</p>
          <p className="nc-file"><code>numbers.json</code><span><i className="is-out">−</i>before</span><span><i className="is-in">+</i>now</span>{newest && <a href="/api/nova/nightly/numbers" target="_blank" rel="noreferrer">See the whole file</a>}</p>
          {clear.length > 0 && <ul className="nc-nums">{clear.map((n) => <NumberRow key={n.key} n={n} />)}</ul>}
          {small.length > 0 && (clear.length ? <Fold name={small.length === 1 ? '1 more number changed, too little to see on a map' : `${small.length} more numbers changed, too little to see on a map`}><ul className="nc-nums">{small.map((n) => <NumberRow key={n.key} n={n} />)}</ul></Fold>
            : <ul className="nc-nums">{small.map((n) => <NumberRow key={n.key} n={n} />)}</ul>)}
          {marks.length > 0 && (
            <Fold name={`${marks.length} more lines: how well each weather model’s rain has matched the radar`}>
              <ul className="nc-nums is-marks">{marks.map((l) => <li key={l.key}><div className="nc-num-name"><b>{l.name}</b><span>{l.what}</span></div><Diff {...l} /></li>)}</ul>
            </Fold>
          )}
        </>
      )}

      {cases.length > 0 && (moved || !trial) && (
        <>
          <h3>{trial ? 'What it has learned so far would do this to a forecast' : 'What that does to a forecast'}</h3>
          {!trial && <p>{part === 'main' ? 'The same weather, put through the equation with the old numbers and with the new ones.' : 'A chance the model gives, with the old numbers and with the new ones.'}</p>}
          {moved ? <ul className="nc-cases">{cases.map((c) => <li key={c.key}><span><b>{c.name}</b><small>{c.when}</small></span><Change {...c} /></li>)}</ul> : <p>Nothing you could see on a map.</p>}
        </>
      )}
    </>
  );
}

function Shares({ night }) {
  const rows = shares(night), best = closest(night);
  if (!rows.length) return null;
  return (
    <>
      <h3>How much each weather model counts</h3>
      <p>{'TCM NOVA blends several weather models. The closer a model’s rain has been to the radar’s, the more it counts.'}{best.length === 2 && <>{' '}<span>{`That day ${best[0]} and ${best[1]} came closest.`}</span></>}</p>
      <table className="nc-shares">
        <thead><tr><th>Weather model</th><th>12 hours ahead</th><th>1½ days ahead</th><th>3 days ahead</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}><td className="is-main">{r.name}</td>
              {r.at.map((x, i) => <td key={i}>{x.now == null ? <span className="is-none">–</span> : <><span className="nc-share"><i style={{ width: `${x.now}%` }} /></span><b>{`${x.now.toFixed(1)}%`}</b>{x.was != null && x.was !== x.now && <small>{`was ${x.was.toFixed(1)}%`}</small>}</>}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function Better({ night, nights, part }) {
  const record = gains(nights.filter((n) => n.day <= night.day), part), test = AUTUMN[part], other = part === 'main' ? tried(night) : [];
  return (
    <>
      <h3>Is it getting better?</h3>
      <p>{helps(night, part)}</p>
      {record.length >= 5 && <Gains rows={record.slice(-30)} />}
      {test && (
        <>
          <p>{`Before it was switched on, it was tried on ${test.days} days of this autumn, each day with only what the days before it had taught. The learned numbers made ${test.better}% less error, and were better in ${test.good} of ${test.weeks.length} weeks. The steps are small because one day says little.`}</p>
          <Gains week rows={test.weeks.map(([name, value]) => ({ name, value }))} />
        </>
      )}
      {other.length > 0 && <><p>Two other ways of learning run beside it every night. They are used only if they prove better.</p><ul className="nc-cases">{other.map((t) => <li key={t.key}><span><b>{t.name}</b></span><span className="nc-so">{t.so}</span></li>)}</ul></>}
    </>
  );
}

const How = () => (
  <Fold name="How the calibration works">
    <ul>
      <li>At 01:35 UK time, once the day is over and its lightning is in, the site’s own server takes every map that was made for that day, from every run.</li>
      <li>Each map is laid over the lightning two networks recorded. A place counts when lightning came within 25 miles, in the three hours around the map’s time.</li>
      <li>For the UK and Ireland, 14 numbers are worked out again from every day since 19 October 2026 together. After half a year a day counts half, so one odd day changes little.</li>
      <li>Europe and Hyper-Short have models of their own. For these it learns how far to raise, lower or sharpen the chances. In Europe it also learns this for North Africa, the Mediterranean and the north.</li>
      <li>One night may change a chance by a tenth at most: 40% can become 44%, but not 50%.</li>
      <li>Every day is first used as a test, with numbers that have not seen it. If the learned numbers have made over 1% more error in the last 30 days than the ones TCM NOVA began with, those come back.</li>
      <li>Every run that starts afterwards uses the new numbers. Runs already made stay as they are.</li>
    </ul>
  </Fold>
);

/** `product`: the model on the page, whose part is opened first. */
export default function NightlyCalibration({ product = 'main', heading = true }) {
  const [list, setList] = useState(null), [err, setErr] = useState(null), [again, setAgain] = useState(0);
  const [day, setDay] = useState(null), [got, setGot] = useState({});
  const [part, setPart] = useState(partOf(product));
  useEffect(() => { setPart(partOf(product)); }, [product]);
  useEffect(() => {
    let off = false;
    setErr(null);
    ask('/api/nova/nightly').then((x) => { if (off) return; setList(x); if (x.latest) { setGot((g) => ({ ...g, [x.latest.day]: x.latest })); setDay(x.latest.day); } }).catch((e) => { if (!off) setErr(e.message); });
    return () => { off = true; };
  }, [again]);
  const night = got[day];
  useEffect(() => {
    if (!day || night) return undefined;
    let off = false;
    setErr(null);
    ask(`/api/nova/nightly/night/${day}`).then((x) => { if (!off) setGot((g) => ({ ...g, [day]: x })); }).catch((e) => { if (!off) setErr(e.message); });
    return () => { off = true; };
  }, [day, night, again]);
  const said = useMemo(() => (night ? { top: headline(night, part), under: basis(night, part), figures: figures(night, part), steps: steps(night, part) } : null), [night, part]);
  const late = list?.running ? 'Last night’s calibration is being made now.' : list?.waiting && list.failed ? 'Last night’s calibration did not finish. It is tried again within the hour.' : null;

  return (
    <div className="nc">
      <header className="nc-head">
        <div>{heading && <h2>Nightly calibration</h2>}<p>Every night TCM NOVA compares the day’s storm maps with the lightning that really came, and adjusts its own numbers.</p></div>
        {day && list.nights.length > 0 && <Nights nights={list.nights} day={day} onDay={setDay} />}
      </header>
      {late && <p className="nc-late">{late}</p>}
      {err ? <p>{err} <button type="button" className="nc-again" onClick={() => setAgain((n) => n + 1)}>Try again</button></p>
        : !list || (day && !night) ? <p className="nc-wait"><Loader2 className="animate-spin" aria-hidden="true" />Loading…</p>
          : !night ? <p>The first calibration is made tonight at 01:35.</p> : (
            <>
              <div className="nc-parts" role="tablist" aria-label="Which model">{PARTS.map(([k, name]) => <button key={k} type="button" role="tab" aria-selected={part === k} className={part === k ? 'is-on' : ''} onClick={() => setPart(k)}>{name}</button>)}</div>
              <p className="nc-date"><b>{longDay(night.day)}</b><span>{`Calibrated ${runWhen(Date.parse(night.made))}`}</span></p>
              <p className="nc-lead">{said.top.map((x) => <span key={x}>{x} </span>)}</p>
              <p>{said.under.map((x) => <span key={x}>{x} </span>)}</p>
              {said.figures.length > 0 && <ul className="nc-figures">{said.figures.map((f) => <li key={f.text}><b>{f.value}</b><span>{f.text}</span></li>)}</ul>}
              {said.steps.length > 0 && <><h3>Did lightning come as often as the maps said?</h3><p>When the bar ends at the mark, the chance was right. A longer bar means the maps said too little, a shorter one too much.</p><Steps rows={said.steps} /></>}
              <What night={night} part={part} newest={night.day === list.newest} />
              {part === 'main' && <Shares night={night} />}
              <Better night={night} nights={list.nights} part={part} />
              <How />
            </>
          )}
    </div>
  );
}
