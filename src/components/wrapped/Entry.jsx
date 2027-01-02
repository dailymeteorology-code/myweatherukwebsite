/* The ways into MyWeather Wrapped: a button under the title of the computer's home page, and a card on a phone's Location Weather. Both go by
   themselves in the middle of February 2027 (when.js). */
import React, { useEffect, useState } from 'react';
import { Play } from 'lucide-react';
import { LOOK, rings } from './shape';
import { cardDue, onOpenWrapped, openWrapped, wasOpened } from './when';
import './entry.css';

const PATHS = rings(LOOK.ask.seed, 7);
const Mark = ({ className }) => <svg className={className} viewBox="-500 -500 1000 1000" aria-hidden="true">{PATHS.slice(1).map((d, k) => <path key={k} d={d} fill={LOOK.ask.rings[k + 1]} />)}</svg>;
/* the Republic of Ireland has no figures of this kind: nearly all of it lies west or south of these lines */
const inUK = (p) => !(p.lon < -5.9 && p.lat < 54) && !(p.lon < -8.2 && p.lat < 55.6);

export function WrappedButton() {
  if (!cardDue()) return null;
  return <button type="button" className="ywe-button" onClick={() => openWrapped()}><Mark className="ywe-mark" /><span>Your 2026 in weather</span></button>;
}
/** `place`: { lat, lon, name }. `first`: this is the spot above the forecast, which it leaves for the one below once it has been opened. */
export function WrappedCard({ place, first = false }) {
  const [seen, setSeen] = useState(wasOpened);
  useEffect(() => onOpenWrapped(() => setSeen(true)), []);
  if (!cardDue() || !inUK(place) || first === seen) return null;
  return (
    <button type="button" className="ywe-card" onClick={() => openWrapped({ lat: place.lat, lon: place.lon, name: place.name })}>
      <Mark className="ywe-rings" />
      <span className="ywe-kicker">MyWeather Wrapped</span>
      <b>{`${place.name} in 2026`}</b>
      <span className="ywe-go"><Play aria-hidden="true" /><span>Play</span></span>
    </button>
  );
}
