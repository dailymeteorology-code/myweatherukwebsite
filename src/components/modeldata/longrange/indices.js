/* Long range, the NAO and the AO (26 Dec 2026): what the page says about each of the five weeks, worked out from what
   the server sends (tools/modeldata/mdata/lr_gefs.py). Nothing here draws: it is kept apart so that it can be tested.

   Each index has
     line     day by day from the run's own: [value, spread]
     weeks    { week, from, to, index, sd, up, nothing }: up is the chance that the week's mean is above zero, %;
              nothing: past forecasts that far ahead were no better than a guess from recent years
     record   { hit, base, ... } by week: how often past forecasts were on the right side of zero, %, each year tested
              with a fit made without it, and how often a guess from recent years was
     uk       by month: what clearly positive and clearly negative weeks have meant for the UK since 1990, as
              { weeks, t, p, w: [% of them above normal, mean difference] or null where nothing clear came of it } */
import { sureness, tens } from './weekly.js';
import { dayMs, fmtDayLong, sign } from './lrCommon.js';

export const HALF = 0.6745, EIGHT = 1.2816;                // how many spreads hold half of the cases, and 8 in 10

/* an index to one decimal, never "+0.0" */
export const one = (v) => sign((Math.sign(v) * Math.round(Math.abs(v) * 10)) / 10 || 0, 1);

export const ready = (d, k) => Array.isArray(d?.[k]?.line) && d[k].weeks?.length > 0;

/* how many days ahead the forecast has shown it is worth something */
export function daysGood(I) {
  let n = 0;
  while (n < I.weeks.length && I.weeks[n].index != null && !I.weeks[n].nothing) n++;
  return 7 * n;
}

/* which way a week goes: 'pos', 'neg', or null where there is no signal, or none to be had that far ahead */
export function sideOf(w) {
  if (w?.up == null || w.nothing || !sureness(Math.max(w.up, 100 - w.up))) return null;
  return w.up >= 50 ? 'pos' : 'neg';
}

/* what a week says, in plain words: { title, chance, record } (each a whole sentence, for the translations) */
export function indexWords(w, rec) {
  if (w?.index == null) return { title: 'This week is not in the newest run yet.', chance: null, record: null };
  const i = w.week - 1, ten = (x) => Math.round(x / 10), hit = rec?.hit?.[i], base = rec?.base?.[i];
  const same = base != null && (ten(hit) === ten(base) || (w.nothing && Math.abs(hit - base) < 8));
  const record = hit == null || base == null ? null
    : same ? `Right about positive or negative in ${tens(hit)} of 10 past weeks, about as often as a guess from recent years.`
      : `Right about positive or negative in ${tens(hit)} of 10 past weeks; a guess from recent years, in ${ten(base)}.`;
  if (w.nothing) return { title: 'No better than the average, this far ahead', chance: 'Past forecasts for this week ahead were not clearly better than expecting an average week, so none is given.', record };
  const up = w.up >= 50, p = Math.min(99, Math.round(Math.max(w.up, 100 - w.up))), s = sureness(p), word = up ? 'positive' : 'negative';
  return { title: s ? `${s} ${word}, around ${one(w.index)}` : 'No clear signal: it could go either way', chance: `The chance it is ${word}: ${p}%.`, record };
}

/* a day of the forecast, for the line under the chart */
export function dayWords(d, k, i) {
  const p = d[k].line[i];
  if (!p) return null;
  const day = fmtDayLong(dayMs(d.days[i]));
  if (i > daysGood(d[k])) return `${day}: no better than the average, this far ahead`;
  if (!p[1]) return `${day}: ${one(p[0])}, where the forecast starts`;
  return `${day}: around ${one(p[0])}; 8 times in 10 between ${one(p[0] - EIGHT * p[1])} and ${one(p[0] + EIGHT * p[1])}`;
}

/* what such weeks have meant for the UK at a time of year (month 1-12) */
const UK = { t: ['Temperature', 'warmer', 'colder'], p: ['Rain', 'wetter', 'drier'], w: ['Wind', 'windier', 'calmer'] };
export function ukRows(uk, month) {
  const m = uk?.[month];
  if (!m) return null;
  const say = (v, c) => (c ? `${UK[v][c[0] >= 50 ? 1 : 2]} in ${Math.round(Math.max(c[0], 100 - c[0]) / 10)} of 10` : 'no clear difference');
  return { weeks: { pos: m.pos.weeks, neg: m.neg.weeks }, rows: Object.keys(UK).map((v) => ({ v, name: UK[v][0], pos: say(v, m.pos[v]), neg: say(v, m.neg[v]), clear: { pos: !!m.pos[v], neg: !!m.neg[v] } })) };
}
