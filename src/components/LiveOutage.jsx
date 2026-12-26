/* Over a live map whose feed has stopped (26 Dec 2026, the user, with the Met Office's radar down: "add an overlay to the radar and live data
   which shows the data for this specific thing is down"): what is down and since when, on a card at the top of the map. Closed, it stays as
   a small line, so that an old picture is never taken for the latest; a press on that opens it again. `health` is lib/liveHealth.js
   layerHealth's; `label` the live layer on show; `ahead`: the page has a forecast that goes on. */
import React, { useState } from 'react';
import { TriangleAlert, X } from 'lucide-react';
import { FEEDS, sinceWords } from '@/lib/liveHealth';
import './live-outage.css';

export default function LiveOutage({ health, label = null, ahead = false, style = undefined }) {
  const { feed, at } = health, key = `${feed}/${at}`;
  const [closed, setClosed] = useState(null);
  const title = feed === 'radar' ? 'Radar data outage' : feed === 'sat' ? 'Satellite data outage' : 'Live data outage';
  const since = at == null ? null : sinceWords(at);
  const what = feed === 'sat' ? 'satellite pictures' : 'radar pictures';
  /* the live conditions are worked out anew with every radar picture (tools/modeldata/mdata/now.py), so they stop with it */
  const says = !since ? { radar: 'There are no radar pictures at the moment.', sat: 'There are no satellite pictures at the moment.', now: 'There is no live data at the moment.' }[feed]
    : feed === 'now' ? `This map is made with the Met Office’s radar, which has sent nothing since ${since}.` : `${FEEDS[feed].from} has sent no ${what} since ${since}.`;
  return (
    <div className="lo" style={style} role="status">
      {closed === key ? (
        <button type="button" className="lo-line" onClick={() => setClosed(null)} title="What has happened?">
          <TriangleAlert aria-hidden="true" /><b>{title}</b>{since && <span>{`Last update: ${since}`}</span>}
        </button>
      ) : (
        <div className="lo-card">
          <button type="button" className="lo-x" onClick={() => setClosed(key)} aria-label="Close"><X /></button>
          <h2><TriangleAlert aria-hidden="true" /><span>{title}</span></h2>
          {label && feed !== 'radar' && <p className="lo-what">{label}</p>}
          <p>{says}</p>
          <p>{ahead ? 'It will be back by itself as soon as new pictures come in. The forecast ahead still works.' : 'It will be back by itself as soon as new pictures come in.'}</p>
          <p>Sorry for the trouble.</p>
        </div>
      )}
    </div>
  );
}
