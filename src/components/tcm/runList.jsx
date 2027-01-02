/* Picking one of a model's runs (23 Dec 2026, the user: "make it so I can select past models, not only the current model"): the
   same list on computers, in a panel under the run button, and on phones, in a sheet (TCMScreen). The latest run first, then a
   row a day with the time of each. It knows no model: runs are [{ id, at }], newest first; `value` is the one on show, null
   while the latest is followed; `older` (if there is an archive) gives the runs from before these. */
import { useImmersive } from '@/components/app/immersive';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, History, Loader2 } from 'lucide-react';
import { runWhen } from '@/lib/runWords';
import './run-list.css';

const TZ = 'Europe/London';
const ukDay = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: TZ });
const clock = (t) => new Date(t).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const nameOf = (day) => {
  const today = ukDay(Date.now());
  if (day === today) return 'Today';
  if (day === ukDay(Date.parse(`${today}T12:00:00Z`) - 864e5)) return 'Yesterday';
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
};
function byDay(runs) {
  const days = new Map();
  for (const r of runs) { const d = ukDay(r.at); if (!days.has(d)) days.set(d, []); days.get(d).push(r); }
  return [...days];
}

/* one day's runs. A day of many (Hyper-Short's) from the archive is folded until it is opened */
function Day({ day, runs, on, newest, onPick, fold }) {
  const times = (
    <div className="rl-times">
      {runs.map((r) => (
        <button key={r.id} type="button" className={`rl-time${r.id === on ? ' is-on' : ''}`} aria-pressed={r.id === on} aria-label={runWhen(r.at)}
          onClick={() => onPick(r.id === newest ? null : r.id)}>{clock(r.at)}</button>
      ))}
    </div>
  );
  if (fold) return <details className="rl-day is-folded"><summary><b>{nameOf(day)}</b><small>{runs.length} runs</small><ChevronDown aria-hidden="true" /></summary>{times}</details>;
  return <div className={`rl-day${runs.length > 5 ? ' is-many' : ''}`}><b>{nameOf(day)}</b>{times}</div>;
}

export function RunList({ runs, value = null, onPick, older = null, foot = null }) {
  const newest = runs[0]?.id ?? null, on = value ?? newest;
  const [past, setPast] = useState(null);                       // the archive's: null until asked for, then { runs, error }
  const ask = useCallback(() => {
    setPast({});
    older(runs).then((x) => setPast({ runs: x })).catch((e) => setPast({ error: e.message || 'The older runs could not be listed' }));
  }, [older, runs]);
  /* the run on show is one of them: they are listed without asking */
  const hidden = !!older && value != null && !!runs.length && !runs.some((r) => r.id === value);
  useEffect(() => { if (hidden && !past) ask(); }, [hidden, past, ask]);
  const days = useMemo(() => byDay([...runs, ...(past?.runs || [])]), [runs, past]), near = useMemo(() => new Set(runs.map((r) => ukDay(r.at))), [runs]);
  if (!runs.length) return <p className="rl-none">No runs yet.</p>;
  return (
    <div className="rl">
      <button type="button" className={`rl-latest${on === newest ? ' is-on' : ''}`} aria-pressed={on === newest} onClick={() => onPick(null)}>
        <span><b>Latest run</b><small>{runWhen(runs[0].at)}</small></span>{on === newest && <Check aria-hidden="true" />}
      </button>
      {days.map(([day, list]) => <Day key={day} day={day} runs={list} on={on} newest={newest} onPick={onPick} fold={!near.has(day) && list.length > 5 && !list.some((r) => r.id === on)} />)}
      {older && !past && <button type="button" className="rl-more" onClick={ask}><History aria-hidden="true" />Older runs</button>}
      {past && !past.runs && !past.error && <p className="rl-none"><Loader2 className="animate-spin" aria-hidden="true" />Loading…</p>}
      {past?.error && <p className="rl-none">{past.error}</p>}
      {past?.runs && !past.runs.length && <p className="rl-none">There are no older runs.</p>}
      {past?.runs && foot}
    </div>
  );
}

/** The run on show as a button, and the list in a panel under it: for the header of a computer's page. `at`: when the run on
    show was made, for one that is not among `runs`. */
export function RunButton({ runs, value = null, at: made = null, onPick, older = null, foot = null }) {
  const [open, setOpen] = useState(false);
  useImmersive(open); // the phone's tab bar steps away meanwhile
  const box = useRef(null), button = useRef(null);
  const past = value != null && value !== runs[0]?.id, at = past ? runs.find((r) => r.id === value)?.at ?? made : runs[0]?.at;
  useEffect(() => {
    if (!open) return undefined;
    const out = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    const key = (e) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('pointerdown', out); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', key); };
  }, [open]);
  return (
    <div ref={box} className="rl-box">
      <button ref={button} type="button" className={`rl-button${past ? ' is-past' : ''}`} aria-haspopup="dialog" aria-expanded={open} title="Pick a run" onClick={() => setOpen((o) => !o)}>
        <span>{past ? (at ? `Earlier run: ${runWhen(at)}` : 'Earlier run') : at ? `Latest run: ${runWhen(at)}` : 'Latest run'}</span><ChevronDown aria-hidden="true" />
      </button>
      {open && (
        <div className="rl-panel" role="dialog" aria-label="Model run">
          <RunList runs={runs} value={value} older={older} foot={foot} onPick={(id) => { onPick(id); setOpen(false); button.current?.focus(); }} />
        </div>
      )}
    </div>
  );
}

/** Over a page that shows a run other than the latest: which, and the way back. `missing`: the area that has no run of that time,
    so that its latest is on show instead. */
export function PastRun({ at, onLatest, missing = null }) {
  return (
    <div className="rl-past" role="status">
      <History aria-hidden="true" />
      <span>{missing ? `There is no run for ${missing} from ${runWhen(at)}. This is its latest.` : <b>{`Earlier run: ${runWhen(at)}`}</b>}</span>
      <button type="button" onClick={onLatest}>{missing ? 'OK' : 'Back to the latest run'}</button>
    </div>
  );
}
