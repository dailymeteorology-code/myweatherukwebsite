/* The event Snow Watch follows, for one place (30 Dec 2026): the detailed maps' own numbers (server/snowwatch, in the page's forecast as
   `event`), so that a place reads the same here as on Snow Watch. */
import { hhmm, ukDay } from '../ukvLocation.js';

const pct = (p) => (p == null ? '—' : p < 1 ? 'under 1%' : `${Math.round(p)}%`);
const reach = (cm) => (cm < 0.95 ? 'under 1' : Math.round(cm));

/** What to say of it here, or null when neither its snow nor its gusts matter at the place (or it is over). */
export function eventSay(e, nowMs = Date.now()) {
  if (!e || nowMs >= e.to) return null;
  const snow = (e.p1 ?? 0) >= 10, gusts = (e.g50 ?? 0) >= 30;
  if (!snow && !gusts) return null;
  const from = e.first ? Date.parse(e.first) : null, till = e.last ? Date.parse(e.last) : null;
  return {
    snow, gusts, from, till,
    hours: from && till ? `${hhmm(from)}–${hhmm(till)}` : null,
    day: from ? ukDay(from) : null,
    title: snow ? `${e.name}: ${pct(e.p1)} chance of 1 cm of snow` : `${e.name}: ${pct(e.g50)} chance of 50 mph gusts`,
    more: snow ? (e.most >= 0.95 ? `Could reach ${reach(e.most)} cm` : 'A thin cover at most') : `Could reach ${Math.round(e.gustMost)} mph`,
    p1: e.p1, pct, reach,
  };
}
/** Its snow within a part of a day (from, to): the event's hours touch it, and its own chance takes the place of the snow model's there. */
export const eventIn = (say, from, to) => (say?.snow && say.from != null && say.from < to && say.till > from ? say : null);
