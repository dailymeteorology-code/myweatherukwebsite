/* The event Snow Watch follows, for one place (30 Dec 2026): the detailed maps' own numbers (server/snowwatch, in the page's forecast as
   `event`), so that a place reads the same here as on Snow Watch. */
import { hhmm, ukDay } from '../ukvLocation.js';

const pct = (p) => (p == null ? '—' : p < 1 ? 'under 1%' : `${Math.round(p)}%`);
const reach = (cm) => (cm < 0.95 ? 'under 1' : Math.round(cm));

/* a watch of days: each of them by itself, and of their hours with snow the unbroken ones round the likeliest (as lib/snowDays.js has them) */
const noon = (date) => Date.parse(`${date}T12:00:00Z`);
function dayly(x) {
  const top = Math.max(...x.when), k = x.when.indexOf(top), ok = (q) => q >= 0 && q < 8 && x.when[q] >= 0.6 * top; let a = k, b = k;
  while (ok(a - 1)) a -= 1;
  while (ok(b + 1)) b += 1;
  const t0 = Date.parse(`${x.date}T00:00:00Z`);
  return { ...x, day: ukDay(noon(x.date)), name: new Date(noon(x.date)).toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'long' }), hours: top >= 15 && !(a === 0 && b === 7) ? `${hhmm(t0 + 3 * a * 36e5)}–${hhmm(t0 + 3 * (b + 1) * 36e5)}` : null, from: t0, till: t0 + 24 * 36e5 };
}
/** What to say of it here, or null when neither its snow nor its gusts matter at the place (or it is over). */
export function eventSay(e, nowMs = Date.now()) {
  if (!e || nowMs >= e.to) return null;
  if (e.days) {
    const days = e.days.filter((x) => x.p1 != null && nowMs < Date.parse(`${x.date}T00:00:00Z`) + 24 * 36e5).map(dayly), one = days.reduce((a, x) => (!a || x.p1 >= a.p1 ? x : a), null);
    if (!one || one.p1 < 10) return null;
    return { snow: true, gusts: false, days, from: one.from, till: one.till, hours: one.hours, day: one.day, title: `${one.name}: ${pct(one.p1)} chance of 1 cm of snow`, more: one.most >= 0.95 ? `Could reach ${reach(one.most)} cm` : 'A thin cover at most', p1: one.p1, pct, reach };
  }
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
/* (of a watch of days the day itself, where its own chance is worth a word) */
export const eventIn = (say, from, to) => (say?.days ? say.days.filter((x) => x.p1 >= 10 && x.from < to && x.till > from).map((x) => ({ ...say, ...x, snow: true, title: `${x.name}: ${pct(x.p1)} chance of 1 cm of snow`, more: x.most >= 0.95 ? `Could reach ${reach(x.most)} cm` : 'A thin cover at most' }))[0] || null : say?.snow && say.from != null && say.from < to && say.till > from ? say : null);
