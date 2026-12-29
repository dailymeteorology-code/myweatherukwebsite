/* Where a warning stands (17 Nov 2026, the Warnings tab): in force or still to come, whether the Met Office has
   changed it since it was first issued, and its area as GeoJSON polygons for a map. */
import { areaOf, isWithdrawn, spanOf } from '@/lib/warningRules';

export { areaOf };

/** 'upcoming' before it starts, 'inforce' while it runs, 'ended' after, or once it has been withdrawn. */
export function phaseOf(w, now = Date.now()) {
  const [from, to] = spanOf(w);
  if (to <= now || isWithdrawn(w)) return 'ended';
  return from > now ? 'upcoming' : 'inforce';
}

/** The midnight `n` calendar days on: not n × 24 h, which the clock change (a 23- or 25-hour day) throws off. */
export const daysOn = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** Is it in force at any point during that calendar day? One from 21:00 to 03:00 is on both; one without an end is on every day from its first. */
export function activeOn(w, day) {
  const [from, to] = spanOf(w);
  return from < daysOn(day, 1).getTime() && to > day.getTime();
}

/** Has the Met Office reissued it with changes? Its version goes 1.0, 2.0, 3.0… with each update, and an update
    carries the Met Office's own note of what changed. */
export function isUpdated(w) {
  const v = parseFloat(w?.warningVersion);
  return (Number.isFinite(v) && v > 1) || !!w?.updateDescription;
}

/** When it was last changed (the Met Office's modifiedDate), for an updated warning. */
export function updatedAt(w) {
  if (!isUpdated(w) || !w?.modifiedDate) return null;
  const d = new Date(w.modifiedDate);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** One warning's identity across refreshes and versions. */
export const warningKey = (w) => String(w?.warningId || w?.id || `${w?.type}|${w?.severity}|${w?.validFrom}|${w?.validTo}`);
