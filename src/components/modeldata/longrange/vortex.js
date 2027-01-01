/* Long range, the polar vortex (26 Dec 2026; ECMWF, six weeks, 1 Jan 2027): what the page says about each of the weeks, worked
   out from what the server sends (tools/modeldata/mdata/lr_ecvortex.py and lr_vortex.py). Nothing here draws: it is kept apart so that it can be tested.

   vortex.ecmwf is ECMWF's forecast, 46 days ahead, and what is shown when it is there; vortex.outlook is GEFS's, 35 days, which
   stands in when ECMWF's cannot be had. Both have
     run       the run it is made from; its weeks begin the day after
     days, members, mean      every member's wind at 60N and 10 hPa, m/s, day by day, GEFS's own drift taken out
     weeks     { week, from, to, u, normal, sd, weaker, rev, usual, season }: the wind expected and the normal, m/s; weaker the
               chance that the week is below normal, %; rev the chance that the winds are reversed at some time in the week and
               usual the same at that time of year, %; season: whether a reversal then is a breakdown (November to March)
     five      { to, rev, usual }: the chance of a breakdown at any time in the five weeks, and the usual one, %; nothing when
               the weeks reach out of the season or the winds are reversed already
     model, count     ECMWF's only: its name and how many forecasts it has. Its `five` is of all its 46 days and has { below, when }:
               how many of them reverse the winds, and the days by which a tenth, half and nine tenths of those have. No record
     record    { starts, from, to, hit, base, seen }: how often past forecasts were on the right side of normal, %, each winter
               tested with a fit made without it, and how often a guess from recent years was; seen: how early past
               breakdowns were seen
     uk        what has followed in the UK after a breakdown, usually, and after a strong vortex */
import { sureness, tens } from './weekly.js';
import { dayMs, fmtDay } from './lrCommon.js';

const NEAR = 3;                                            // m/s: closer to normal than this is "close to normal"
const whole = (o) => o?.weeks?.length > 0 && o.members?.length > 0;
/* the forecast the page shows: ECMWF's, or GEFS's, or none */
export const shownOf = (v) => (whole(v?.ecmwf) ? v.ecmwf : whole(v?.outlook) ? v.outlook : null);
export const ready = (v) => !!shownOf(v);
export const wind = (u) => `${u < 0 && Math.round(u) ? '−' : ''}${Math.abs(Math.round(u))}`;
/* a chance in words that never claims more than it knows: nothing is under 1% or over 99% */
export const pct = (p) => (p < 1 ? 'under 1%' : p > 99 ? 'over 99%' : `${Math.round(p)}%`);

/* the day of the year, from 0, for the normal's 365 values */
export const dayOfYear = (ms) => Math.floor((ms - Date.UTC(new Date(ms).getUTCFullYear(), 0, 1)) / 86400e3);
export const normalAt = (n, ms) => (n?.length ? n[Math.min(n.length - 1, dayOfYear(ms))] : null);

/* what a week says: { title, chance, breakdown, record } (each a whole sentence, for the translations; a number never ends up on
   another line than its unit) */
export function vortexWords(w, rec) {
  const ten = (x) => Math.round(x / 10), i = w.week - 1, hit = rec?.hit?.[i], base = rec?.base?.[i];
  const weak = w.weaker >= 50, p = Math.min(99, Math.round(Math.max(w.weaker, 100 - w.weaker))), s = sureness(p), near = Math.abs(w.u - w.normal) < NEAR;
  const title = near && w.sd < 6 ? `Close to normal, around ${wind(w.u)}\u00a0m/s`
    : s ? `${s} ${weak ? 'weaker' : 'stronger'} than normal, around ${wind(w.u)}\u00a0m/s` : 'No clear signal: it could go either way';
  return {
    title,
    chance: `Normal for the week is ${wind(w.normal)}\u00a0m/s. The chance it is ${weak ? 'weaker' : 'stronger'} than that: ${p}%.`,
    breakdown: w.season ? `Chance that the winds are reversed in the week: ${pct(w.rev)}. Usual at this time of year: ${pct(w.usual)}.`
      : 'The vortex fades every spring and forms again in autumn, so winds that reverse now are the season\'s and not a breakdown.',
    record: hit == null || base == null ? null
      : ten(hit) === ten(base) ? `Right about weaker or stronger than normal in ${tens(hit)} of 10 past weeks, about as often as a guess from recent years.`
        : `Right about weaker or stronger than normal in ${tens(hit)} of 10 past weeks; a guess from recent years, in ${ten(base)}.`,
  };
}

/* all the weeks in one or two sentences */
export function fiveWords(f) {
  const by = f && `Chance of a breakdown by ${fmtDay(dayMs(f.to.slice(0, 10)) - 86400e3)}: ${pct(f.rev)}.`;
  if (f?.usual == null) {
    const [a, b, c] = (f?.when || []).map((d) => fmtDay(dayMs(d)));
    return !f ? null : !f.when ? by : a === c ? `${by} Most likely around ${b}.` : `${by} Most likely around ${b}: 8 in 10 of the forecasts that have one put it between ${a} and ${c}.`;
  }
  return f ? `Chance of a breakdown by ${fmtDay(dayMs(f.to.slice(0, 10)) - 86400e3)}: ${pct(f.rev)}. Usual over five weeks at this time of year: ${pct(f.usual)}.` : null;
}

/* for the month's and the three months' outlook: what a breakdown that is likely would mean for the UK, or null when none is */
export function breakdownNews(v) {
  const o = shownOf(v), f = o?.five, uk = o?.uk;
  if (!f || f.rev < 60 || !uk) return null;
  const ten = (x) => Math.round(x / 10);
  return [`${o.model || 'GEFS'} gives a ${pct(f.rev)} chance that the winds high over the Arctic reverse by ${fmtDay(dayMs(f.to.slice(0, 10)) - 86400e3)}: a breakdown of the polar vortex.${f.when ? ` Most likely around ${fmtDay(dayMs(f.when[1]))}.` : ''}`,
    `After a breakdown the UK has had a very cold week within six weeks ${ten(uk.after.cold)} times in 10; usually it is ${ten(uk.usual.cold)} in 10. That is a tilt towards cold spells, not a promise: the month after a breakdown has been about 0.3 °C colder than it would have been on average.`];
}

/* where the vortex stands: the newest measured day against normal */
export function nowWords(v) {
  const last = v?.analysis?.[v.analysis.length - 1];
  if (!last) return null;
  const n = normalAt(v.normal, dayMs(last[0])), day = fmtDay(dayMs(last[0]));
  if (n == null) return `Measured on ${day}: ${wind(last[1])} m/s.`;
  const d = Math.round(last[1]) - Math.round(n);
  if (last[1] < 0) return `Measured on ${day}: ${wind(last[1])} m/s. The winds are reversed.`;
  return d === 0 ? `Measured on ${day}: ${wind(last[1])} m/s, the normal for the day.`
    : `Measured on ${day}: ${wind(last[1])} m/s, ${Math.abs(d)} ${d < 0 ? 'below' : 'above'} the normal for the day.`;
}
