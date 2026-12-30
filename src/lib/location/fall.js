/* What falls, in the unit people know it by (30 Dec 2026, the user: "it says snow and 12mm, it should be in cm, the same with sleet, hail should
   be in inch, and rain should be in mm"): rain and freezing rain in mm of water, snow and sleet in cm as they lie on the ground (never the
   water in them), hail in inches. Somebody who has chosen inches in the settings gets inches for all of them. */
import { FRESH_CM, amountOf, rateOf, snowIn, snowShareOf } from '../ukvLocation.js';

const WHITE = new Set(['snow', 'sleet']);
const deep = (cm, U) => (U.precipUnit === 'in' ? [(cm / 2.54).toFixed(1), 'in'] : [cm < 0.05 ? '0' : cm < 9.95 ? cm.toFixed(1).replace(/\.0$/, '') : String(Math.round(cm)), 'cm']);
const water = (mm, U) => (U.precipUnit === 'in' ? [(mm / 25.4).toFixed(2), 'in'] : [mm < 9.95 ? mm.toFixed(1) : String(Math.round(mm)), 'mm']);

/** [number, unit] of what fell: `kind` (PRECIP_KINDS), `cond` (hail is a kind of ice), `mm` of water in all and `cm` of new snow lying. */
export function fallen({ kind, cond, mm, cm }, U) {
  if (cond === 'hail') return [(mm / 25.4).toFixed(2), 'in'];
  return WHITE.has(kind) ? deep(cm, U) : water(mm, U);
}
/** The same in words. Rain that turns to snow, or the other way round, has both: "9 mm of rain, 1.5 cm of snow". */
export function fallText(x, U) {
  const rain = x.snow == null ? 0 : x.mm - x.snow;
  if (x.kind === 'mix' || (x.kind === 'snow' && rain >= Math.max(1, x.snow))) return `${water(rain, U).join(' ')} of rain, ${deep(x.cm, U).join(' ')} of snow`;
  return fallen(x, U).join(' ');
}
/** An hour (or a longer step): what falls in it, and how fast. */
export const inHour = (h) => ({ kind: h.kind, cond: h.cond, mm: amountOf(h) ?? 0, cm: FRESH_CM * (snowIn(h) ?? 0) });
export const perHour = (h, rate = rateOf(h)) => ({ kind: h.kind, cond: h.cond, mm: rate, cm: FRESH_CM * rate * snowShareOf(h) });
/** A day or a part of one: its own rain, snow (its water) and new snow lying. */
export const inPart = (p) => ({ kind: p.fallKind, cond: p.cond === 'hail' ? 'hail' : null, mm: p.rain ?? 0, snow: p.snow ?? null, cm: p.cm ?? FRESH_CM * (p.snow ?? 0) });
