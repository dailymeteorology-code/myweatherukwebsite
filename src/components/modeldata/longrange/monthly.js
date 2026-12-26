/* Long range, the next 30 days and the month ahead (26 Dec 2026): what the page says about a place, worked out from what
   the server sends (tools/modeldata/mdata/lr_month.py). Nothing here draws: it is kept apart so that it can be tested.

   Each variable of a period made this way (`made: 'days'`) has, besides the chances of its lowest and highest fifth:
     up       the chance that the period is above normal, %
     gain     how much better than expecting an average month of recent years the forecasts were, by place (0 = no better)
     record   the same forecasts' record for the UK and for Europe: { rpss, hit, guess, out, out_recent }, each year tested
              with a fit made without it */
import { sureness, NO_GAIN } from './weekly.js';

const SIDES = { t: ['warmer', 'colder'], p: ['wetter', 'drier'], w: ['windier', 'calmer'] };
const NAMES = { t: 'Temperature', p: 'Rain', w: 'Wind' };
const five = (v) => Math.round(v / 5) * 5;
const size = { t: (d) => `${d.toFixed(1)} °C`, p: (d) => `${five(d)}%`, w: (d) => `${Math.round(d)}%` };
const missed = { t: (x) => `${x.toFixed(1)} °C`, p: (x) => `${Math.round(x)}%`, w: (x) => `${Math.round(x)}%` };
const least = { t: 0.05, p: 2.5, w: 0.5 };                 // smaller than this rounds to nothing, and nothing is claimed

/* whose record a place goes by: the UK's (its regions and any point close by) or Europe's */
export const areaOf = (place) => (place?.lat == null || (place.lat > 49.5 && place.lat < 61 && place.lon > -11 && place.lon < 2) ? 'uk' : 'eu');

/* has the forecast shown nothing here? By the place's own record, or by its area's */
export function shownNothing(c, area) {
  const r = c?.record?.[area]?.rpss;
  return (c?.gain != null && c.gain < NO_GAIN) || (r != null && r < NO_GAIN);
}

/* one sentence: what the period looks like, and how sure that is */
export function monthSays(k, c) {
  const N = NAMES[k];
  if (!c) return `${N}: no forecast here`;
  if (c.nothing) return `${N}: no better than the average here, this far ahead`;
  const p = Math.max(c.up, 100 - c.up), s = sureness(p), d = Math.abs(c.anom ?? 0);
  if (!s || d < least[k]) return c.mid >= 70 ? `${N}: close to normal is most likely` : `${N}: no clear signal, it could go either way`;
  return `${s} ${SIDES[k][c.up >= 50 ? 0 : 1]} than normal, by about ${size[k](d)}`;
}

/* one line on how good such forecasts have been */
export function monthRecord(k, c, area) {
  const r = c?.record?.[area];
  if (!r) return null;
  const what = SIDES[k].join(' or '), ten = Math.round(r.hit / 10), guess = Math.round(r.guess / 10);
  const a = missed[k](r.out), b = missed[k](r.out_recent);
  // a gain that only the rounding would show is none
  if (c.nothing || ((a === b || r.out > 0.95 * r.out_recent) && ten <= guess)) return `Right about ${what} than normal in ${ten} of 10 past forecasts, about as often as a guess from recent years.`;
  return `Right about ${what} than normal in ${ten} of 10 past forecasts. Out by ${a} on average; a guess from recent years, by ${b}.`;
}

/* the skill of the chances (0 = no better than always giving the normal ones, 1 = perfect) as a level and a word */
export function skillLevel(r) {
  if (r == null) return { level: 0, word: 'Not tested yet' };
  const [level, word] = r <= 0.005 ? [1, 'Very low'] : r < 0.03 ? [2, 'Low'] : r < 0.08 ? [3, 'Modest'] : r < 0.15 ? [4, 'Fair'] : [5, 'Good'];
  return { level, word };
}

/* how much of the calendar month is known already: [label, days] in order, none that is empty */
export function knownDays(m) {
  if (!m?.days) return [];
  return [['Days gone', m.gone, 'gone'], ['In the two-week forecast', m.near, 'near'], ['In the five-week forecast', m.far, 'far'], ['Beyond any daily forecast', m.beyond, 'beyond']].filter((x) => x[1] > 0);
}

/* "The month, once it has begun", "…1 to 10 days before it", from the record's own ranges of days */
export function rangeLabel([a, b]) {
  return b <= 0 ? 'The month, once it has begun' : `The month, ${a} to ${b} days before it`;
}

/* the record as a table: a row for each outlook, a cell for each variable; cells { rpss, hit, guess } or null */
export function skillRows(sea, area) {
  const rows = [];
  const cell = (r) => (r?.[area] ? { ...r[area], none: r[area].rpss < NO_GAIN } : null);
  const each = (f) => Object.fromEntries(['t', 'p', 'w'].map((k) => [k, f(k)]));
  if (sea?.next30) rows.push({ id: 'next30', label: 'The next 30 days', ...each((k) => cell(sea.next30.vars?.[k]?.record)) });
  const rec = sea?.days?.record;
  (rec?.t || []).forEach((g, i) => rows.push({ id: `month${i}`, label: rangeLabel(g.days), ...each((k) => cell(rec[k]?.[i])) }));
  const V = sea?.verification?.vars, old = (k, per) => { const r = V?.[`${k}_${per}`]?.after?.[area === 'uk' ? 'uk' : 'europe']; return r ? { rpss: r.rpss, none: r.rpss < NO_GAIN } : null; };
  if (!rec && V) rows.push({ id: 'month', label: 'The month ahead', ...each((k) => old(k, 'month')) });
  if (V) rows.push({ id: 'season', label: 'The next three months', ...each((k) => old(k, 'season')) });
  return rows;
}

/* what the change of 26 Dec 2026 did for the calendar month, on the older outlook's own record: { label, uk: [before, now], eu, n } */
export function changeRows(sea) {
  const A = sea?.days?.against_old, out = [];
  for (const k of ['t', 'p']) {
    const all = A?.[k]?.[A[k].length - 1];                   // the last entry: whatever the days to the month
    if (all) out.push({ id: k, label: `${NAMES[k]}, the month ahead`, uk: all.uk, eu: all.eu, n: all.n });
  }
  return out;
}
