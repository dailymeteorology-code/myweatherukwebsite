/* The chance of rain of a longer time, from that of its hours (26 Dec 2026).

   MWUK's `rain_chance` (tools/modeldata/mdata/chance.py) says of every step how likely it is that 0.1 mm or more falls in it. A day
   is likelier to see rain than any of its hours: on 59 days of 2026, at 49,900 places and days that the radar sees well, it rained on
   64 in 100, and the likeliest hour had 35 % on average. Nor is it as likely as if its hours had nothing to do with one another (73 %):
   after a dry one the next is likelier dry as well. `chanceOver` says 64 %, and it means it: of the days it gives 20 to 30 % it rained
   on 25 in 100, of 40 to 50 % on 50, of 70 to 80 % on 77, of 90 % and more on 98. Brier skill .545, the likeliest hour's .026; of half
   a day .517 and .239.

   For the server (mwukPlace.js, worldWeather.js) and the page (ukvLocation.js) alike, so that a chance is the same number wherever it
   stands. */

/** How alike two steps are, one after the other, beyond what the forecast knows of each (0: no more than two throws of a die): by the
    hours of the longer, the two chances, and how many days ahead they are. The less a forecast knows of a day, the more both its halves
    are wet or dry together: so it goes evenly from one number on the fourth day to another on the tenth. The hours' is of the first two
    days; the others are of the 4th, 7th and 10th day after 59 starts of 2026, with the chance as it is made since 28 Dec 2026. Said and
    came, in 100: of half-days 49 and 49, 45 and 44, 46 and 46; of days 65 and 66, 60 and 59, 62 and 62. (With the numbers until then,
    for half-days 47, 42 and 44, for days 62, 55 and 56.) ECMWF's own forecasts, that a place abroad has its chance from, have the
    halves of a day as much alike: by 0 on the fourth day, 0.2 on the seventh and 0.3 on the tenth. */
const alike = (hours, a, b, days) => {
  if (hours < 2) return 0.45;
  const [near, far] = hours < 5 ? [0.25, 0.45] : hours < 9 ? [0.1, 0.4] : [0.1, 0.3];
  return near + (far - near) * Math.min(1, Math.max(0, (days - 3.5) / 6)) + 0.3 * Math.max(0, 1 - 5 * Math.sqrt(a * b));
};

/** The chance (%) that it rains at some time in steps one after another, [{ p: a step's chance in %, span: its hours }], so many `days`
    ahead (their middle); null where none of them has one. Never less than the likeliest step's. */
export function chanceOver(steps, days = 0) {
  let dry = null, was = 0, before = 1;
  for (const { p, span } of steps) {
    if (p == null) continue;
    const x = Math.min(Math.max(p, 0), 99.9) / 100, hours = span || 1;
    if (dry == null) dry = 1 - x;
    else {
      const now = x - alike(Math.max(hours, before), x, was, days) * Math.sqrt((x * (1 - x) * was) / (1 - was));     // that it rains now, if it was dry in the step before
      dry *= 1 - Math.max(now, (x - was) / (1 - was), 0);
    }
    was = x;
    before = hours;
  }
  return dry == null ? null : dry < 0.0011 ? 100 : 100 * (1 - dry);
}

/** The chance (%) that a part of a step has of the whole step's, `part` between 0 and 1. (Of the times of three hours that had rain, one of
    the hours had it in 59 of 100, not in 33; of those of six in 42. On the same days: said 14.2 % for one hour of three, came 14.3 %.) */
export const chanceIn = (p, part) => (p == null ? null : 100 * (1 - (1 - Math.min(Math.max(p, 0), 99.9) / 100) ** (Math.min(Math.max(part, 0), 1) ** 0.7)));
