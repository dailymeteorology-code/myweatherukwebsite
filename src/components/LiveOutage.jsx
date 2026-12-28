/* Over a live map whose feed has stopped (26 Dec 2026, the user, with the Met Office's radar down: "add an overlay to the radar and live data
   which shows the data for this specific thing is down"): what is down and since when, on a card at the top of the map. Closed, it stays as
   a small line, so that an old picture is never taken for the latest; a press on that opens it again. `health` is lib/liveHealth.js
   layerHealth's; `label` the live layer on show; `ahead`: the page has a forecast that goes on. The weather goes on without the radar,
   with the forecast's rain (state 'part'): it has the small line from the start, and so has a small map (`brief`). What was closed stays
   closed on every page until something new has stopped. */
import React, { useState } from 'react';
import { TriangleAlert, X } from 'lucide-react';
import { FEEDS, sinceWords } from '@/lib/liveHealth';
import './live-outage.css';

const last = { card: null, brief: null };                  // the notice pressed last, kept while the app is open

export default function LiveOutage({ health, label = null, ahead = false, brief = false, style = undefined }) {
  const { feed, at } = health, part = health.state === 'part', key = `${feed}/${at}/${part}`, kind = brief ? 'brief' : 'card';
  const [pressed, setPressed] = useState(last[kind]), small = (pressed === key) !== (part || brief);
  const press = () => { last[kind] = pressed === key ? null : key; setPressed(last[kind]); };
  const title = feed === 'radar' ? 'Radar data outage' : feed === 'sat' ? 'Satellite data outage' : 'Live data outage';
  const since = at == null ? null : sinceWords(at);
  const what = feed === 'sat' ? 'satellite pictures' : 'radar pictures';
  const says = !since ? { radar: 'There are no radar pictures at the moment.', sat: 'There are no satellite pictures at the moment.', now: 'There is no live data at the moment.' }[feed]
    : feed === 'now' ? `There has been no new live data since ${since}.` : `${FEEDS[feed].from} has sent no ${what} since ${since}.`;
  const back = feed === 'now' ? 'It will be back by itself as soon as new data comes in.' : ahead ? 'It will be back by itself as soon as new pictures come in. The forecast ahead still works.' : 'It will be back by itself as soon as new pictures come in.';
  return (
    <div className={`lo ${brief ? 'is-brief' : ''}`} style={style} role="status">
      {small ? (
        <button type="button" className="lo-line" onClick={press} title="What has happened?">
          <TriangleAlert aria-hidden="true" /><b>{title}</b>{part ? <span>Rain from the forecast</span> : since && <span>{`Last update: ${since}`}</span>}
        </button>
      ) : (
        <div className="lo-card">
          <button type="button" className="lo-x" onClick={press} aria-label="Close"><X /></button>
          <h2><TriangleAlert aria-hidden="true" /><span>{title}</span></h2>
          {label && feed !== 'radar' && <p className="lo-what">{label}</p>}
          <p>{says}</p>
          {part && <p>Until they are back, the rain on this map comes from the forecast. The rest of it is still live.</p>}
          <p>{back}</p>
          <p>Sorry for the trouble.</p>
        </div>
      )}
    </div>
  );
}
