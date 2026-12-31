/* Which model has the storm right (31 Dec 2026, the user: "make it so you can overlay a model/ models track to see which is the most accurate at the
   moment"). The models in the order of how far their forecast centres have been from the real one so far, all judged on the same runs and hours
   (server/stormtracker/models.py). Pressing one draws its track on the tracker's map: of its newest run, or of one made before the storm was where it is
   now, beside the way the storm really went. */
import React, { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { miles } from '@/lib/stormTracker';

const ZONE = { timeZone: 'Europe/London' };
export const COLOURS = { mwuk: '#ff5b52', ec: '#4da3ff', aifs: '#74e3ff', mo: '#8fdc4a', gfs: '#ff9a3d', aigfs: '#e2c39a', icon: '#c68dff', arpege: '#ff86cc', gdps: '#2fe0a5' };
const SHORT = { mwuk: 'MWUK', ec: 'ECMWF', aifs: 'ECMWF AIFS', mo: 'Met Office', gfs: 'GFS', aigfs: 'AIGFS', icon: 'ICON', arpege: 'ARPEGE', gdps: 'GDPS' };
export const shortName = (m) => SHORT[m.id] || m.name;
export const madeAt = (ms) => new Date(ms).toLocaleString('en-GB', { ...ZONE, weekday: 'short', hour: '2-digit', minute: '2-digit' }).replace(',', '');

/** The models' tracks and their reckoning, looked at every few minutes while the tracker is on show. */
export function useForecasts(active) {
  const [data, setData] = useState(null);
  useEffect(() => {
    if (!active) return undefined;
    let alive = true;
    const look = () => { if (!document.hidden) fetch('/api/storm-tracker/models', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status)))).then((j) => {
      if (alive) setData({ ...j, models: j.models.map((m) => ({ ...m, runs: m.runs.map((r) => ({ run: Date.parse(r.run), points: r.points.map(([t, lat, lon, hpa]) => ({ ms: Date.parse(t), lat, lon, hpa })) })) })) });
    }).catch(() => { /* the tracker does without; asked again */ }); };
    look();
    const t = setInterval(look, 3 * 60e3);
    return () => { alive = false; clearInterval(t); };
  }, [active]);
  return data?.models?.length ? data : null;
}

/** The runs to choose from: those that have been held against the storm, the newest first. */
export const madeTimes = (data) => [...(data?.score?.runs || [])].map((r) => Date.parse(r)).sort((a, b) => b - a);

export default function StormModels({ data, picked, onPick, from, onFrom, metric, onWhole }) {
  const rows = data.score?.rows || [], unit = metric ? 'km' : 'miles', far = (km) => Math.round(metric ? km : miles(km));
  const of = Object.fromEntries(data.models.map((m) => [m.id, m])), judged = rows.filter((r) => of[r.id]);
  const rest = data.models.filter((m) => !judged.some((r) => r.id === m.id));
  const most = Math.max(1, ...judged.map((r) => r.km)), has = (m) => from === 'new' || m.runs.some((r) => r.run === from);
  const flip = (id) => onPick((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
  const row = (m, r, i) => {
    const on = picked.includes(m.id);
    return (
      <li key={m.id}>
        <button type="button" className={`sm-row${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => flip(m.id)} style={{ '--c': COLOURS[m.id] || '#fff' }}>
          <span className="sm-rank">{r ? i + 1 : ''}</span>
          <span className="sm-tick" aria-hidden="true">{on && <Check />}</span>
          <span className="sm-name" translate="no">{m.name}</span>
          {!has(m) ? <span className="sm-none">No forecast from then</span> : r ? <span className="sm-far"><b>{far(r.km)}</b>{` ${unit} off`}</span> : <span className="sm-none">Too new to judge</span>}
          {r && <span className="sm-bar" aria-hidden="true"><i style={{ width: `${(r.km / most) * 100}%` }} /></span>}
        </button>
      </li>
    );
  };
  return (
    <div className="sm">
      <h3>Which model has it right?</h3>
      <p className="sm-lede">{judged.length
        ? <>{'Most accurate so far: '}<b translate="no">{of[judged[0].id].name}</b>{`. How far each forecast’s centre has been from the real one, on average. Press a model to draw its track.`}</>
        : 'The first forecasts are being compared with the storm. Press a model to draw its track.'}</p>
      <div className="sm-from" role="group" aria-label="Forecast made">
        <small>Forecast made</small>
        <span>
          <button type="button" aria-pressed={from === 'new'} onClick={() => onFrom('new')}>Newest</button>
          {madeTimes(data).map((r) => <button key={r} type="button" aria-pressed={from === r} onClick={() => onFrom(r)}>{madeAt(r)}</button>)}
        </span>
      </div>
      <ol>{judged.map((r, i) => row(of[r.id], r, i))}{rest.map((m) => row(m, null, 0))}</ol>
      <div className="sm-all">
        <button type="button" onClick={() => { onPick(data.models.map((m) => m.id)); onWhole(); }}>Show all</button>
        <button type="button" onClick={() => onPick(judged.slice(0, 3).map((r) => r.id))} disabled={!judged.length}>Best three</button>
        <button type="button" onClick={() => onPick([])} disabled={!picked.length}>Hide all</button>
      </div>
      {data.score && <p className="sm-how">{`Every model is judged on the same ${data.score.n} forecast positions, from ${madeAt(Date.parse(data.score.start))} to ${madeAt(Date.parse(data.score.end))}. The real position comes from the air pressure measured by buoys, platforms and airports round the storm, and where there were too few of them from the first hours of the other models’ newest runs.`}</p>}
    </div>
  );
}
