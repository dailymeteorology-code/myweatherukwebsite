/* The event Snow Watch follows, at this place (30 Dec 2026): its snow and its gusts, the same numbers as on Snow Watch. */
import React from 'react';
import { ChevronRight, Snowflake } from 'lucide-react';
import { Link } from 'react-router-dom';
import StormTrackerLink from '@/components/StormTrackerLink';
import { eventSay } from '@/lib/location/event';

const Bars = ({ rows, colour, pct }) => (
  <div className="lx-ev-bars">
    {rows.map(([name, p]) => <React.Fragment key={name}><span>{name}</span><i><b style={{ width: `${p || 0}%`, background: colour }} /></i><em>{pct(p)}</em></React.Fragment>)}
  </div>
);
export default function EventCard({ event }) {
  const s = eventSay(event);
  if (!s) return null;
  const e = event;
  if (s.days) {
    return (
      <div id="lw-card-event" className="lw-glass lw-card lx-ev">
        <div className="lw-title"><Snowflake />{e.name}<span className="lw-title-aside">Snow Watch</span></div>
        <div className="lx-ev-grid">
          {s.days.map((x) => (
            <div key={x.date}>
              <span>{`${x.name}: chance of 1 cm of snow lying`}</span>
              <strong>{s.pct(x.p1)}</strong>
              <small>{x.snow >= 0.95 ? `best estimate ${Math.round(x.snow)} cm, could reach ${s.reach(x.most)} cm` : x.most >= 0.95 ? `could reach ${s.reach(x.most)} cm` : x.most >= 0.5 ? 'under 1 cm at most' : 'none in nearly every forecast'}</small>
              <Bars rows={[['5 cm', x.p5], ['10 cm', x.p10]]} colour="#c450cf" pct={s.pct} />
              {x.hours && x.p1 >= 10 && <small>{`Most likely ${x.hours}`}</small>}
            </div>
          ))}
        </div>
        <div className="lx-ev-ways"><Link className="lx-ev-go" to="/SnowWatch">Open Snow Watch<ChevronRight size={15} /></Link></div>
      </div>
    );
  }
  return (
    <div id="lw-card-event" className="lw-glass lw-card lx-ev">
      <div className="lw-title"><Snowflake />{e.name}<span className="lw-title-aside">Snow Watch</span></div>
      <div className="lx-ev-grid">
        <div>
          <span>Chance of 1 cm of snow lying</span>
          <strong>{s.pct(e.p1)}</strong>
          <small>{e.snow >= 0.95 ? `best estimate ${Math.round(e.snow)} cm, could reach ${s.reach(e.most)} cm` : e.most >= 0.1 ? `could reach ${s.reach(e.most)} cm` : 'none in nearly every forecast'}</small>
          <Bars rows={[['5 cm', e.p5], ['10 cm', e.p10]]} colour="#c450cf" pct={s.pct} />
        </div>
        <div>
          <span>Strongest gust</span>
          <strong>{`${Math.round(e.gust)} mph`}</strong>
          <small>{`could reach ${Math.round(e.gustMost)} mph`}</small>
          <Bars rows={[['50 mph', e.g50], ['60 mph', e.g60], ['70 mph', e.g70]]} colour="#f59e0b" pct={s.pct} />
        </div>
      </div>
      {s.hours && <p className="lw-sit-sub">{`If it snows, most likely ${s.hours}.`}</p>}
      <div className="lx-ev-ways">
        <StormTrackerLink className="lx-ev-go" />
        <Link className="lx-ev-go" to="/SnowWatch">Open Snow Watch<ChevronRight size={15} /></Link>
      </div>
    </div>
  );
}
