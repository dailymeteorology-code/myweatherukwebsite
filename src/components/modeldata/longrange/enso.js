/* Long range, El Nino and La Nina (26 Dec 2026): what the page says about each of the next eight months, worked out from
   what the server sends (tools/modeldata/mdata/lr_enso.py). Nothing here draws: it is kept apart so that it can be tested.

   drivers.enso.outlook has
     week      [day, value]: the newest week measured, deg C against 1991-2020, and weeks, the weeks before it
     so_far    { ym, v, weeks }: the month in progress as measured so far, or nothing
     months    { ym, v, sd, nino, nina, strong }: the value expected and its spread; the chances of El Nino (above +0.5) and
               La Nina (below -0.5), %; strong: the chance of a strong one (beyond 1.5) on the side expected
     record    { starts, from, to, hit, base, miss, miss_models, more, more_from, more_to }: by month ahead, how often past
               forecasts had the right one of the three, %, and how often "it stays as it is" would have been; and how far
               off they were, deg C, beside the models' own average
     uk        what such winters have meant for England since 1950
     top       the strongest events of the weekly record, which begins in `since` */
import { sureness, tens } from './weekly.js';
import { dayMs, fmtDay, sign, ymLong } from './lrCommon.js';

export const HALF = 0.6745, EIGHT = 1.2816;                // how many spreads hold half of the cases, and 8 in 10
export const ready = (e) => e?.outlook?.months?.length > 0 && e.outlook.week?.length === 2;
export const deg = (v) => sign((Math.sign(v) * Math.round(Math.abs(v) * 10)) / 10 || 0, 1);     // never "+0.0"
/* a chance in words that never claims more than it knows */
export const pct = (p) => (p < 1 ? 'under 1%' : p > 99 ? 'over 99%' : `${Math.round(p)}%`);

/* which of the three a value is */
export const sideOf = (v) => (v >= 0.5 ? 'nino' : v <= -0.5 ? 'nina' : 'none');
export const NAME = { nino: 'El Niño', nina: 'La Niña', none: 'neutral' };
export function strength(v) {
  const a = Math.abs(v), side = sideOf(v);
  return side === 'none' ? 'neutral' : `a ${a >= 1.95 ? 'very strong' : a >= 1.45 ? 'strong' : a >= 0.95 ? 'moderate' : 'weak'} ${NAME[side]}`;
}

/* the three chances of a month, %, together 100 */
export const chances = (m) => ({ nino: m.nino, none: Math.max(0, 100 - m.nino - m.nina), nina: m.nina });

/* what a month says: { title, range, strong, record } (each a whole sentence, for the translations) */
export function monthWords(m, rec, k) {
  const raw = chances(m);
  const top = Object.keys(raw).sort((a, b) => raw[b] - raw[a])[0], s = sureness(Math.min(99, Math.round(raw[top])));
  const hit = rec?.hit?.[k], base = rec?.base?.[k], ten = (x) => Math.round(x / 10), v = `${deg(m.v)}\u00a0°C`;
  return {
    title: s ? `${s} ${NAME[top]}, around ${v}` : `It could go either way, around ${v}`,
    range: `8 times in 10 between ${deg(m.v - EIGHT * m.sd)} and ${deg(m.v + EIGHT * m.sd)}\u00a0°C.`,
    strong: top !== 'none' && m.strong >= 5 ? `Chance of a strong ${NAME[top]}: ${pct(m.strong)}.` : null,
    record: hit == null || base == null ? null
      : ten(hit) === ten(base) ? `Right about El Niño, neutral or La Niña in ${tens(hit)} of 10 past forecasts, about as often as saying that it stays as it is.`
        : `Right about El Niño, neutral or La Niña in ${tens(hit)} of 10 past forecasts; saying that it stays as it is, in ${ten(base)}.`,
  };
}

/* where it stands: the newest week, and whether it is the strongest there has been */
export function nowWords(o) {
  const [day, v] = o.week, out = [`Measured in the week of ${fmtDay(dayMs(day))}: ${deg(v)} °C, ${strength(v)}.`];
  const best = o.top?.[0];
  if (best && dayMs(day) - dayMs(best.day) < 200 * 86400e3) out.push(`The strongest since weekly measurements began in ${o.since}.`);
  return out;
}

/* where it is going, in one sentence */
export function aheadWords(o) {
  const side = sideOf(o.week[1]), ms = o.months, last = ms[ms.length - 1];
  if (side === 'none') {
    const best = (k) => ms.reduce((a, b) => (b[k] > a[k] ? b : a)), up = best('nino'), down = best('nina');
    const m = up.nino >= down.nina ? up : down, k = m === up && up.nino >= down.nina ? 'nino' : 'nina';
    return m[k] >= 50 ? `${NAME[k]} is more likely than not by ${ymLong(ms.find((x) => x[k] >= 50).ym)}.` : `Neither El Niño nor La Niña is likely by ${ymLong(last.ym)}.`;
  }
  const end = ms.find((m) => m[side] < 50);
  return end ? `${NAME[side]} will most likely be over by ${ymLong(end.ym)}.` : `${NAME[side]} will most likely last to ${ymLong(last.ym)} at least.`;
}

/* a point of the chart, for the line under it */
export function pointWords(p) {
  if (p.kind === 'week') return `Measured in the week of ${fmtDay(dayMs(p.day))}: ${deg(p.v)} °C`;
  return `${ymLong(p.ym)}: around ${deg(p.v)} °C; 8 times in 10 between ${deg(p.v - EIGHT * p.sd)} and ${deg(p.v + EIGHT * p.sd)} °C`;
}

/* what such winters have meant for England: [{ name, nino, nina, clear }] */
const UK = { t: ['temperature', 'warmer', 'colder'], p: ['rain', 'wetter', 'drier'] }, WHEN = { nd: 'November and December', jm: 'January to March' };
export function ukRows(uk) {
  if (!uk?.rows) return null;
  const say = (v, c) => (c == null ? 'no clear difference' : `${UK[v][c >= 50 ? 1 : 2]} in ${Math.round(Math.max(c, 100 - c) / 10)} of 10 winters`);
  return uk.rows.map((r) => ({ key: r.when + r.v, name: `${WHEN[r.when]}: ${UK[r.v][0]}`, nino: say(r.v, r.nino), nina: say(r.v, r.nina), clear: { nino: r.nino != null, nina: r.nina != null } }));
}
