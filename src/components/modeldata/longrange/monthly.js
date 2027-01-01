/* Long range, the next 30 days, the month ahead and the three months (26 Dec 2026): what the page says about a place, worked
   out from what the server sends (tools/modeldata/mdata/lr_month.py and lr_season.py). Nothing here draws: it is kept apart
   so that it can be tested.

   Each variable of a period made this way (`made: 'days'`) has, besides the chances of its lowest and highest fifth:
     up       the chance that the period is above normal, %
     gain     how much better than expecting an average month of recent years the forecasts were, by place (0 = no better)
     record   the same forecasts' record for the UK and for Europe: { rpss, hit, guess, out, out_recent }, each year tested
              with a fit made without it; `sure: false` where what they gained could be luck
     parts    the three months only: what the difference from normal is made of, `warming` and `first` (the first month) */
import { sureness, NO_GAIN } from './weekly.js';
import { sign } from './lrCommon.js';

const SIDES = { t: ['warmer', 'colder'], p: ['wetter', 'drier'], w: ['windier', 'calmer'] };
const NAMES = { t: 'Temperature', p: 'Rain', w: 'Wind' };
const five = (v) => Math.round(v / 5) * 5;
const size = { t: (d) => `${d.toFixed(1)} °C`, p: (d) => `${five(d)}%`, w: (d) => `${Math.round(d)}%` };
const missed = { t: (x) => `${x.toFixed(1)} °C`, p: (x) => `${Math.round(x)}%`, w: (x) => `${Math.round(x)}%` };
const least = { t: 0.05, p: 2.5, w: 0.5 };                 // smaller than this rounds to nothing, and nothing is claimed

/* whose record a place goes by: the UK's (its regions and any point close by) or Europe's */
export const areaOf = (place) => (place?.lat == null || (place.lat > 49.5 && place.lat < 61 && place.lon > -11 && place.lon < 2) ? 'uk' : 'eu');

/* has the forecast shown nothing here? By the place's own record, or by its area's */
const noBetter = (r) => r?.rpss != null && (r.rpss < NO_GAIN || r.sure === false);
export function shownNothing(c, area) {
  return (c?.gain != null && c.gain < NO_GAIN) || noBetter(c?.record?.[area]);
}

/* does it lean one way? A number is given only where it does: beside "no clear signal" it would read as one */
export const leansOneWay = (k, c) => !!c && !c.nothing && !!sureness(Math.max(c.up, 100 - c.up)) && Math.abs(c.anom ?? 0) >= least[k];

/* which side the words further down the page lean to, and with `twice` the small tiles too: never one that the answer at the top does
   not give. chance: the side that the chances of the two outer fifths lean to ('hi', 'lo', 'both', 'mid'), which is all that a period
   not made from its days has. For a tile ("Wet 25%") that chance has to be above the normal one as well */
export function sideOf(k, c, chance, twice) {
  if (!c?.days) return chance;
  const says = !leansOneWay(k, c) ? null : c.up >= 50 ? 'hi' : 'lo';
  if (twice) return says && (chance === says || chance === 'both') ? says : 'mid';
  return says || (chance === 'both' ? 'both' : 'mid');
}

/* one sentence: what the period looks like, and how sure that is */
export function monthSays(k, c) {
  const N = NAMES[k];
  if (!c) return `${N}: no forecast here`;
  if (c.nothing) return `${N}: no better than the average here, this far ahead`;
  if (!leansOneWay(k, c)) return c.mid >= 70 ? `${N}: close to normal is most likely` : `${N}: no clear signal, it could go either way`;
  return `${sureness(Math.max(c.up, 100 - c.up))} ${SIDES[k][c.up >= 50 ? 0 : 1]} than normal, by about ${size[k](Math.abs(c.anom))}`;
}

/* one line on how good such forecasts have been */
export function monthRecord(k, c, area) {
  const r = c?.record?.[area];
  if (!r) return null;
  const what = SIDES[k].join(' or '), ten = Math.round(r.hit / 10), guess = Math.round(r.guess / 10);
  const a = missed[k](r.out), b = missed[k](r.out_recent);
  // a gain that only the rounding would show is none
  if (c.nothing || ((a === b || r.out > 0.95 * r.out_recent) && ten <= guess)) return `Right about ${what} than normal in ${ten} of 10 past forecasts, about as often as a guess from recent years.`;
  // out by as much as the guess, but more often on the right side
  if (a === b && ten > guess) return `Right about ${what} than normal in ${ten} of 10 past forecasts; a guess from recent years, in ${guess} of 10.`;
  return `Right about ${what} than normal in ${ten} of 10 past forecasts. Out by ${a} on average; a guess from recent years, by ${b}.`;
}

/* what the three months rest on at a place, the strongest first: how far the climate has warmed there, and what is known of
   the first month. ch: { t, p, w } as chancesAt gives them; a weather for which no forecast is given has no say, and what
   moves the outlook by less than a seventh of the usual difference from year to year is not called a signal */
const USUAL = { t: 0.8, p: 18, w: 9 };                     // how much a season in the UK differs from year to year: °C, %, %
export function seasonSignals(ch, first) {
  const say = { t: (d) => `What is known of ${first}: ${sign(d)} °C over the three months`, p: (d) => `What is known of ${first}: ${sign(five(d), 0)}% rain over the three months`,
    w: (d) => `What is known of ${first}: ${sign(Math.round(d), 0)}% wind over the three months` };
  const out = [];
  for (const [k, n] of [['t', 'warming'], ['t', 'first'], ['p', 'first'], ['w', 'first']]) {
    const d = ch?.[k]?.nothing ? null : ch?.[k]?.parts?.[n], big = Math.abs(d ?? 0) / USUAL[k];
    if (big >= 1 / 7) out.push([big, n === 'warming' ? `The warming climate: ${sign(d)} °C against the 1991–2020 normal` : say[k](d)]);
  }
  return out.sort((a, b) => b[0] - a[0]).map((x) => x[1]);
}

/* the longer test of the three months' temperature, { from, uk: { new, old, recent }, eu }, as two sentences */
const per = (x) => `${Math.round(100 * x) || 0}%`;
export function longTest(L) {
  if (L?.uk?.old == null) return [];
  return [`Temperature was also tested on every month since ${L.from}, each time knowing only the years before. For the UK it was ${per(L.uk.new)} better than the normal chances; a guess from recent years was ${per(L.uk.recent)} better, and this outlook as it was before 26 December 2026 was ${per(L.uk.old)} better.`,
    `For Europe as a whole it was ${per(L.eu.new)} better, against ${per(L.eu.recent)} for a guess from recent years and ${per(L.eu.old)} for the outlook as it was.`];
}

/* each day of a period as the page's bars have it: [[day ms, degrees from normal]], from the server's `daily`. at: (base64) => the
   value at the place, or null */
export function daysOf(daily, from, to, at) {
  const t0 = Date.parse(`${daily?.from}T00:00Z`), out = [];
  for (let ms = Date.parse(`${from}T00:00Z`); ms <= Date.parse(`${to}T00:00Z`); ms += 864e5) {
    const b = daily?.t?.[Math.round((ms - t0) / 864e5)], v = b ? at(b) : null;
    if (v != null) out.push([ms, v]);
  }
  return out;
}

/* the coldest and the mildest stretch of the bars, to be named: the longest-lasting side of normal at least half a degree away
   -> { lo: [first, last, mean] or null, hi } */
export function spells(days, least = 0.5) {
  const out = { lo: null, hi: null }, size = { lo: 0, hi: 0 };
  for (let i = 0; i < days.length;) {
    const s = days[i][1] <= -least ? 'lo' : days[i][1] >= least ? 'hi' : null;
    let j = i;
    while (s && j + 1 < days.length && days[j + 1][0] - days[j][0] < 1.5 * 864e5 && (s === 'lo' ? days[j + 1][1] <= -least : days[j + 1][1] >= least)) j++;
    if (s) {
      const sum = days.slice(i, j + 1).reduce((a, d) => a + Math.abs(d[1]), 0);
      if (sum > size[s]) { size[s] = sum; out[s] = [days[i][0], days[j][0], (s === 'lo' ? -1 : 1) * (sum / (j - i + 1))]; }
    }
    i = j + 1;
  }
  return out;
}

/* the chance of the colder (drier, calmer) side of normal, and of the other, to the whole per cent; never none or all */
export function halves(k, c) {
  if (c?.up == null || c.nothing) return null;
  const hi = Math.min(99, Math.max(1, Math.round(c.up)));
  return `${SIDES[k][1][0].toUpperCase()}${SIDES[k][1].slice(1)} than normal: ${100 - hi}%. ${SIDES[k][0][0].toUpperCase()}${SIDES[k][0].slice(1)}: ${hi}%.`;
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

/* the same for the three months */
export function seasonLabel([a, b]) {
  return b <= 0 ? 'The three months, once begun' : `The three months, ${a} to ${b} days before`;
}

/* the record as a table: a row for each outlook, a cell for each variable; cells { rpss, hit, guess } or null */
export function skillRows(sea, area) {
  const rows = [];
  const cell = (r) => (r?.[area] ? { ...r[area], none: noBetter(r[area]) } : null);
  const each = (f) => Object.fromEntries(['t', 'p', 'w'].map((k) => [k, f(k)]));
  if (sea?.next30) rows.push({ id: 'next30', label: 'The next 30 days', ...each((k) => cell(sea.next30.vars?.[k]?.record)) });
  const rec = sea?.days?.record;
  (rec?.t || []).forEach((g, i) => rows.push({ id: `month${i}`, label: rangeLabel(g.days), ...each((k) => cell(rec[k]?.[i])) }));
  const V = sea?.verification?.vars, old = (k, per) => { const r = V?.[`${k}_${per}`]?.after?.[area === 'uk' ? 'uk' : 'europe']; return r ? { rpss: r.rpss, none: r.rpss < NO_GAIN } : null; };
  if (!rec && V) rows.push({ id: 'month', label: 'The month ahead', ...each((k) => old(k, 'month')) });
  const T = sea?.three;
  (T?.record?.t || []).forEach((g, i) => rows.push({ id: `season${i}`, label: seasonLabel(g.days), ...each((k) => cell(T.record[k]?.[i])) }));
  if (T?.later) rows.push({ id: 'later', label: 'The second or third month on its own', ...each((k) => cell(T.later[k]?.[0])) });
  if (!T && V) rows.push({ id: 'season', label: 'The next three months', ...each((k) => old(k, 'season')) });
  return rows;
}

/* what the changes of 26 Dec 2026 did for the same past forecasts, the month's and the three months':
   { label, uk: [before, now], eu, n }; the wind had no record before */
export function changeRows(sea) {
  const out = [];
  for (const [A, id, what] of [[sea?.days?.against_old, '', 'the month ahead'], [sea?.three?.against_old, 's', 'the three months']]) {
    for (const k of ['t', 'p']) {
      const all = A?.[k]?.[A[k].length - 1];                 // the last entry: whatever the days to the month
      if (all) out.push({ id: id + k, label: `${NAMES[k]}, ${what}`, uk: all.uk, eu: all.eu, n: all.n });
    }
  }
  return out;
}
