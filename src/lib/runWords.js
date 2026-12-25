/* When a model run was made, in words, by the UK's clock: "15:00 today", "21:00 yesterday", "15:00 Mon 14 Dec".

   The TCM & MWUK page says which run is on show the same way for every model (17 Dec 2026, the user: "have it be
   marked as the last model run not the next"): `Latest run: 15:00 today`. A run still to come is only ever written
   apart from it, as "Next run due". */
const TZ = 'Europe/London';
const ukDay = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: TZ });

/** "Latest run: 15:00 today", or which earlier run is on show. */
export const runLine = (at, latest) => `${latest ? 'Latest run' : 'Earlier run'}: ${runWhen(at)}`;

export function runWhen(at, now = Date.now()) {
  const ms = at instanceof Date ? at.getTime() : typeof at === 'number' ? at : Date.parse(at);
  if (!Number.isFinite(ms)) return '';
  const time = new Date(ms).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
  const day = ukDay(ms), noon = Date.parse(`${ukDay(now)}T12:00:00Z`);
  if (day === ukDay(now)) return `${time} today`;
  if (day === ukDay(noon - 864e5)) return `${time} yesterday`;
  if (day === ukDay(noon + 864e5)) return `${time} tomorrow`;
  return `${time} ${new Date(ms).toLocaleDateString('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' })}`;
}
