/* "BST" or "GMT": the UK's clock at a moment, for the labels beside UK times.

   Worked out from the UK's offset from UTC at that moment, not from the browser's name for the zone:
   browsers differ (some call British winter time "GMT+0"), and the label has to change at exactly
   01:00 UTC on the last Sundays of March and October, whenever the page was opened. */
const LONDON = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });

/** The UK's offset from UTC (minutes) at a moment: 60 in summer, 0 in winter. */
export function ukOffset(d = new Date()) {
  const t = new Date(d);
  if (Number.isNaN(t.getTime())) return 0;
  const p = Object.fromEntries(LONDON.formatToParts(t).map((x) => [x.type, x.value]));
  const diff = (Number(p.hour) * 60 + Number(p.minute)) - (t.getUTCHours() * 60 + t.getUTCMinutes());
  return ((diff + 2160) % 1440) - 720;   // into -720..720 across midnight
}

/** 'BST' or 'GMT' at a moment (a Date, ms or ISO string; now by default). */
export const ukZone = (d = new Date()) => (ukOffset(d) === 60 ? 'BST' : 'GMT');

/* A date field (datetime-local) has no zone of its own: the browser reads and writes it by the clock of the computer it runs on. The admin's
   fields are the UK's clock wherever that computer is, and what is kept is the moment itself (ISO, UTC). */

/** A moment as a date field shows it, by the UK's clock: '2026-07-01T09:30' ('' where there is none). */
export function toUkInput(d) {
  const t = new Date(d);
  if (!d || Number.isNaN(t.getTime())) return '';
  return new Date(t.getTime() + ukOffset(t) * 60e3).toISOString().slice(0, 16);
}

/** What stands in a date field, meant by the UK's clock, as the moment it is (ISO); null where it is no date. */
export function fromUkInput(text) {
  const asUtc = Date.parse(`${text}Z`);
  if (!text || Number.isNaN(asUtc)) return null;
  const guess = asUtc - ukOffset(asUtc) * 60e3;                          // an hour out at most, on the night the clocks change
  return new Date(asUtc - ukOffset(guess) * 60e3).toISOString();
}
