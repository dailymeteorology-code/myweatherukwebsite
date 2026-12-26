/* Run status: the countdown to the next run, its bar, and how long every model's runs take (26 Dec 2026). On computers under the map of the
   TCM & MWUK page (TCMNova.jsx, TCMFrost.jsx), on phones a sheet (TCMScreen.jsx). The times are the server's own (server/runClock.js),
   asked again every twenty seconds; the seconds in between are counted here, by the server's clock. */
import React, { useEffect, useRef, useState } from 'react';
import { useSectionActive } from '@/components/app/sectionActive';
import { runWhen } from '@/lib/runWords';
import { RUN_NAMES, clockNow, leftWords, tookWords } from '@/lib/runClock';
import './run-clock.css';

const hm = (ms) => new Date(ms).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' });
/* "19:05", or with its day when that is not today */
const at = (ms, now) => runWhen(ms, now).replace(/ today$/, '');

function useRunClock() {
  const active = useSectionActive(), [got, setGot] = useState(null), [failed, setFailed] = useState(false), [now, setNow] = useState(() => Date.now()), off = useRef(0);
  useEffect(() => {
    if (!active) return undefined;
    let gone = false;
    const ask = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const r = await fetch('/api/runs', { cache: 'no-store' });
        if (!r.ok) throw new Error(String(r.status));
        const j = await r.json();
        if (gone || !Array.isArray(j.models)) return;
        off.current = Date.parse(j.now) - Date.now();
        setGot(j.models); setFailed(false); setNow(Date.now() + off.current);
      } catch { if (!gone) setFailed(true); }
    };
    ask();
    const every = setInterval(ask, 20000), tick = setInterval(() => setNow(Date.now() + off.current), 1000);
    document.addEventListener('visibilitychange', ask);
    return () => { gone = true; clearInterval(every); clearInterval(tick); document.removeEventListener('visibilitychange', ask); };
  }, [active]);
  return { models: got, failed: failed && !got, now };
}

const Fact = ({ name, value, under, big = false }) => <div className={big ? 'is-big' : ''}><dt>{name}</dt><dd>{value}</dd><small>{under}</small></div>;

export default function RunClock({ ids, onNew = null }) {
  const { models, failed, now } = useRunClock();
  const on = clockNow(models, ids, now), here = on?.last ?? 0, was = useRef(null);
  /* a run has come in while this was open: the page asks for it at once */
  useEffect(() => {
    if (was.current && here > was.current) onNew?.();
    if (here) was.current = here;
  }, [here]);                                                          // eslint-disable-line react-hooks/exhaustive-deps
  if (!models) return <p className="rc-none">{failed ? 'The times of the runs could not be loaded.' : 'Loading…'}</p>;
  const left = (t) => (t > now + 1000 ? leftWords(t - now) : 'Any moment now');
  const starts = on && (on.going ? on.after : on.start), pct = on ? Math.round((on.waited + on.made) * 50) : 0;
  return (
    <div className="rc">
      {on && (
        <>
          <p className="rc-run"><b>{`${hm(on.run)} run`}</b><span className={on.going ? 'is-going' : ''}>{on.going ? 'Being made now' : 'Waiting to start'}</span></p>
          <dl className="rc-facts">
            <Fact big name={on.going ? 'This run is finished in' : 'Next run is finished in'} value={on.ready ? left(on.ready) : '—'} under={on.ready ? `at about ${at(on.ready, now)}` : 'Not measured yet'} />
            <Fact name="Next run starts in" value={starts ? left(starts) : '—'} under={starts ? `at about ${at(starts, now)}` : ''} />
            <Fact name="Average run time" value={tookWords(on.seconds) || '—'} under={on.runs ? `over the last ${on.runs} runs` : 'Not measured yet'} />
          </dl>
          <div className="rc-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="From the last run to the end of the next">
            <i><em style={{ width: `${on.waited * 100}%` }} /></i><i className="is-made"><em style={{ width: `${on.made * 100}%` }} /></i>
          </div>
          <div className="rc-marks">
            <span><small>Last run finished</small>{on.last ? at(on.last, now) : '—'}</span>
            <span><small>{on.going ? 'Started' : 'Starts'}</small>{at(on.start, now)}</span>
            <span><small>Finished about</small>{on.ready ? at(on.ready, now) : '—'}</span>
          </div>
        </>
      )}
      <h3>Every model’s runs</h3>
      <table className="rc-all">
        <thead><tr><th>Model</th><th>Next run starts</th><th>Finished about</th><th>Average run time</th></tr></thead>
        <tbody>
          {models.filter((m) => RUN_NAMES[m.id]).map((m) => {
            const x = m.going || m.next, start = x && Date.parse(x.start), ready = x?.ready && Date.parse(x.ready);
            return (
              <tr key={m.id} className={ids.includes(m.id) ? 'is-on' : ''}>
                <td><b>{RUN_NAMES[m.id][0]}</b><small>{RUN_NAMES[m.id][1]}</small></td>
                <td>{m.going ? <span className="is-going">Being made now</span> : <><small className="rc-th">Next run starts</small> {!start ? '—' : start > now + 1000 ? at(start, now) : 'Any moment now'}</>}</td>
                <td>{ready && ready <= now ? 'Any moment now' : <><small className="rc-th">Finished about</small> {ready ? at(ready, now) : '—'}</>}</td>
                <td className="is-took">{tookWords(m.seconds) || 'Not measured yet'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="rc-note">A run’s time is from its start until it is finished, on average over the last twenty. Its maps are on the site a minute or two later, and the countdown is to that. All times are UK time.</p>
    </div>
  );
}
