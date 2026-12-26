/* Long range, the MJO (26 Dec 2026): what the page says about each of the five weeks, worked out from what the server
   sends (tools/modeldata/mdata/lr_mjo.py). Nothing here draws: it is kept apart so that it can be tested.

   mjo.days     what has been measured, the Bureau of Meteorology's index: [day, RMM1, RMM2, phase, amplitude]
   mjo.gefs     days, members, mean: the index forecast day by day, [RMM1, RMM2], with GEFS's own drift taken out
     weeks      { week, from, to, at, p, usual, top }: p the five chances in the order of PLACES, %, usual the same at that time
                of year, top the likeliest
     record     { starts, from, to, hit, base, honest }: how often the likeliest of the five was right, %, each year tested with
                a fit made without it, and how often a guess from recent years was; honest: [chance given, how often it came, cases]
     uk         { since, weeks, n, t }: for each of the four places, how often one to two weeks later, November to March, the NAO
                (n) and the temperature (t) were above the usual for the time of year, %; nothing where no link is clear */
import { tens } from './weekly.js';
import { dayMs, fmtDay } from './lrCommon.js';

export const PLACES = [
  { id: 'weak', name: 'Weak', colour: '#5F6B7C' },
  { id: 'indian', name: 'Indian Ocean', colour: '#17807E', phases: '2–3' },
  { id: 'indonesia', name: 'Indonesia', colour: '#4F7C1C', phases: '4–5' },
  { id: 'wpac', name: 'Western Pacific', colour: '#B5600F', phases: '6–7' },
  { id: 'west', name: 'Americas and Africa', colour: '#7F57C2', phases: '8–1' },
];
const OVER = ['weak', 'over the Indian Ocean', 'over Indonesia', 'over the western Pacific', 'over the Americas and Africa'];

export const ready = (m) => m?.gefs?.weeks?.length > 0 && m.gefs.members?.length > 0;
/* a chance in words that never claims more than it knows */
export const pct = (p) => (p < 1 ? 'under 1%' : p > 99 ? 'over 99%' : `${Math.round(p)}%`);
/* which of the five an index is: weak inside the circle, or the quarter of the diagram it lies in */
export function placeOf(r1, r2) {
  if (Math.hypot(r1, r2) < 1) return 0;
  const phase = (Math.floor(((Math.atan2(r2, r1) * 180) / Math.PI + 180) / 45) % 8) + 1;
  return phase === 1 || phase === 8 ? 4 : Math.floor(phase / 2);
}

/* the likeliest of the five, in words; it has no "leaning": with five to choose from the likeliest may have a chance of 40% */
const sure = (p) => (p >= 95 ? 'Almost certainly' : p >= 85 ? 'Very likely' : p >= 70 ? 'Likely' : 'Most likely');

/* what a week says: { title, chance, next, record }, each a whole sentence, for the translations */
export function mjoWords(w, record) {
  const k = w.top, i = w.week - 1;
  const second = w.p.map((p, n) => [p, n]).filter(([, n]) => n !== k).sort((a, b) => b[0] - a[0])[0];
  const hit = record?.hit?.[i], base = record?.base?.[i];
  return {
    title: `${sure(w.p[k])} ${OVER[k]}`,
    chance: `The chance is ${pct(w.p[k])}. At this time of year it is usually ${pct(w.usual[k])}.`,
    next: second[0] >= 10 ? `Next most likely: ${OVER[second[1]]}, ${pct(second[0])} (usually ${pct(w.usual[second[1]])}).` : null,
    record: hit == null ? null
      : tens(hit) === tens(base) ? `The likeliest was right in ${tens(hit)} of 10 past forecasts this far ahead, about as often as a guess from recent years.`
        : `The likeliest was right in ${tens(hit)} of 10 past forecasts this far ahead; a guess from recent years, in ${tens(base)}.`,
  };
}

/* a measured day in words */
export function measuredWords(d) {
  if (!d) return '';
  const k = placeOf(d[1], d[2]), day = fmtDay(dayMs(d[0]));
  return k ? `Measured on ${day}: ${OVER[k]}, strength ${d[4].toFixed(1)}.` : `Measured on ${day}: weak.`;
}

/* what has followed in the UK, November to March; nothing for a week in the rest of the year */
export function ukRows(uk) {
  if (!uk?.weeks) return null;
  const cell = (v, up, down) => (v == null ? 'no clear link' : v >= 50 ? `${up} in ${v} of 100` : `${down} in ${100 - v} of 100`);
  return {
    weeks: uk.weeks.reduce((a, b) => a + b, 0),
    rows: PLACES.slice(1).map((P, i) => ({ k: i + 1, name: P.name, wind: cell(uk.n?.[i], 'stronger', 'weaker'), temp: cell(uk.t?.[i], 'warmer', 'colder'), clear: [uk.n?.[i] != null, uk.t?.[i] != null] })),
  };
}
export const inWinter = (w) => { const m = new Date(dayMs(w.from.slice(0, 10)) + 3 * 86400e3).getUTCMonth(); return m >= 10 || m <= 2; };

/* the forecast's days after the last one measured, week by week: { ms, z: [RMM1, RMM2], week, i } */
export function pathOf(fc, last) {
  const run = dayMs(fc.run.slice(0, 10)), n = fc.weeks.length;
  return fc.days.map((d, i) => ({ ms: dayMs(d), z: fc.mean[i], week: Math.min(n - 1, Math.floor((dayMs(d) - run - 864e5) / (7 * 864e5))), i }))
    .filter((p) => !last || p.ms > dayMs(last));
}
