/* A place's year in words (2 Jan 2027): what the News story's "your place" and MyWeather Wrapped say about the figures of /api/climate/year
   (server/climate/year.js). Plain JavaScript, no React: node tests read it too (server/climate/yearWords.test.js).

   Every sentence is one the numbers bear out on their own. Degrees of a single day are whole: they are for a 2 km square, not a thermometer. */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (m) => MONTHS[m];
const at = (day) => new Date(`${day}T12:00:00Z`);
export const dayLong = (day) => at(day).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
export const dayShort = (day) => at(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const minus = (s) => String(s).replace(/^-/, '−');
const RANKS = ['', '', 'Second warmest', 'Third warmest', 'Fourth warmest', 'Fifth warmest', 'Sixth warmest', 'Seventh warmest', 'Eighth warmest', 'Ninth warmest', 'Tenth warmest'];

/** The reader's units: { deg(c), degOne(c), off(c), mm(v), wind(mph), far(km) }. `units` as lib/preferences has them; degrees Celsius, mm and mph without. */
export function unitsFor(units = {}) {
  const F = units.temperature === 'fahrenheit', inch = units.precipitation === 'inches', W = { kmh: ['km/h', 1.609344], knots: ['kt', 0.868976], ms: ['m/s', 0.44704] }[units.windSpeed] || ['mph', 1];
  const t = (c) => (F ? (c * 9) / 5 + 32 : c), u = F ? '°F' : '°C', zero = (s) => (Number(s) === 0 ? s.replace('-', '') : s);
  return {
    deg: (c) => `${minus(zero(t(c).toFixed(0)))}${u}`, degOne: (c) => `${minus(zero(t(c).toFixed(1)))}${u}`, off: (c) => `${Math.abs(F ? c * 1.8 : c).toFixed(1)}${u}`,
    mm: (v) => (inch ? `${(v / 25.4).toFixed(v < 254 ? 1 : 0)} in` : `${Math.round(v).toLocaleString('en-GB')} mm`),
    wind: (v) => `${Math.round(v * W[1])} ${W[0]}`, far: (km) => (W[0] === 'mph' ? (Math.round(km / 1.609) === 1 ? '1 mile' : `${Math.round(km / 1.609)} miles`) : `${km} km`),
  };
}

/* ── the sort of year it was ── */
/* { key, name, high: what it had more of, low: … } by what stands furthest from the middle of the UK's towns and villages */
const KINDS = {
  sun: { name: 'The Sun Chaser', k: 'over25', up: true }, cool: { name: 'The Cool Head', k: 'over25', up: false },
  ice: { name: 'The Ice Scraper', k: 'frosts', up: true }, mild: { name: 'The Frost Dodger', k: 'frosts', up: false },
  puddle: { name: 'The Puddle Jumper', k: 'wet', up: true }, dry: { name: 'The Umbrella Forgetter', k: 'wet', up: false },
  ride: { name: 'The Rollercoaster', k: 'span', up: true }, steady: { name: 'The Steady One', k: 'span', up: false },
  warm: { name: 'The Heat Keeper', k: 'mean', up: true }, hardy: { name: 'The Hardy One', k: 'mean', up: false },
};
const pc = (x) => Math.max(1, Math.min(99, Math.floor(x * 100 + 1e-9)));
function why(key, share, d, U) {
  const n = pc(KINDS[key].up ? share : 1 - share), c = d.days;
  switch (key) {
    case 'sun': return `${c.over25} days reached ${U.deg(25)}. That is more than in ${n}% of the UK’s towns and villages.`;
    case 'cool': return c.over25 ? `Fewer days reached ${U.deg(25)} than in ${n}% of the UK’s towns and villages.` : `No day reached ${U.deg(25)}, while most of the UK had weeks of them.`;
    case 'ice': return `${c.frosts} nights brought a frost. That is more than in ${n}% of the UK’s towns and villages.`;
    case 'mild': return c.frosts ? `There were fewer frosts than in ${n}% of the UK’s towns and villages.` : 'There was no frost all year.';
    case 'puddle': return `There were more wet days than in ${n}% of the UK’s towns and villages.`;
    case 'dry': return `There were fewer wet days than in ${n}% of the UK’s towns and villages.`;
    case 'ride': return `The gap between the hottest day and the coldest night was bigger than in ${n}% of the UK’s towns and villages.`;
    case 'steady': return `The gap between the hottest day and the coldest night was smaller than in ${n}% of the UK’s towns and villages.`;
    case 'warm': return `The year was warmer than in ${n}% of the UK’s towns and villages.`;
    default: return `The year was colder than in ${n}% of the UK’s towns and villages.`;
  }
}
/** { key, name, text } or null while the towns have not been counted. */
export function character(d, U = unitsFor()) {
  const b = d.towns?.below;
  if (!b) return null;
  let best = null;
  for (const [key, q] of Object.entries(KINDS)) {
    const s = b[q.k];
    if (s == null) continue;
    const far = q.up ? s : 1 - s;
    if (far >= 0.78 && (!best || far > best.far + 1e-9)) best = { key, far, share: s };
  }
  if (!best) return { key: 'middle', name: 'The All-Rounder', text: 'Hot days, wet days and frosts were all close to the middle of the UK’s towns and villages.' };
  return { key: best.key, name: KINDS[best.key].name, text: why(best.key, best.share, d, U) };
}

/* ── where the year stands ── */
/** { big, text } for the region's year, e.g. { big: 'Warmest', text: 'The warmest year in East Anglia since records began in 1884.' } */
export function rankWords(d) {
  const r = d.temp.region;
  if (!r || !r.high) return null;
  if (r.rank === 1) return { big: r.joint ? 'Joint warmest' : 'The warmest', text: `year in ${d.areaName} since records began in ${r.since}.`, said: r.joint ? `It was the joint warmest year in ${d.areaName} since records began in ${r.since}.` : `It was the warmest year in ${d.areaName} since records began in ${r.since}.` };
  if (r.rank <= 10) return { big: RANKS[r.rank], text: `year in ${d.areaName} since records began in ${r.since}.`, said: `${RANKS[r.rank]} year in ${d.areaName} since records began in ${r.since}.` };
  return { big: `${r.rank} of ${r.of}`, text: `Of the ${r.of} years on record in ${d.areaName}, only ${r.rank - 1} were warmer.`, said: null };
}

/* the rain of one day as something to picture: a tennis court (23.77 x 10.97 m) and baths of 150 litres */
export const COURT = 23.77 * 10.97;
export const bathsOf = (mm) => Math.max(1, Math.round((mm * COURT) / 150));

/** What stood out, most telling first: up to `most` sentences. */
export function stoodOut(d, U, most = 5) {
  const c = d.days, out = [], rank = rankWords(d), M = d.months, warm = M.filter((m) => m.off > 0).length;
  if (rank?.said) out.push(rank.said);
  const far = M.map((m, k) => ({ ...m, k })).reduce((a, b) => (Math.abs(b.off) > Math.abs(a.off) ? b : a));
  out.push(far.off > 0 ? `${warm} of the 12 months were warmer than normal. ${MONTHS[far.k]} stood out most, at ${U.off(far.off)} warmer.` : `${warm} of the 12 months were warmer than normal. ${MONTHS[far.k]} stood out most, at ${U.off(far.off)} colder.`);
  if (c.dryRun?.n >= 14) out.push(`From ${dayShort(c.dryRun.from)} to ${dayShort(c.dryRun.to)} no day had as much as 1 mm of rain. That is ${c.dryRun.n} days in a row.`);
  const share = M.map((m, k) => ({ k, rain: m.rain, s: m.rainN > 0 ? m.rain / m.rainN : 1 })), dry = share.reduce((a, b) => (b.s < a.s ? b : a)), wet = share.reduce((a, b) => (b.s > a.s ? b : a));
  if (dry.s <= 0.3) out.push(dry.rain < 1 ? `${MONTHS[dry.k]} was the driest month for the time of year, with less than 1 mm of rain.` : `${MONTHS[dry.k]} was the driest month for the time of year: ${U.mm(dry.rain)} of rain, ${Math.round(dry.s * 100)}% of normal.`);
  if (wet.s >= 1.5) out.push(`${MONTHS[wet.k]} was the wettest for the time of year: ${U.mm(wet.rain)}, ${Math.round(wet.s * 100)}% of normal.`);
  if (c.tropical > 0) out.push(c.tropical === 1 ? `One night stayed above ${U.deg(20)}, a tropical night.` : `${c.tropical} nights stayed above ${U.deg(20)}, which makes them tropical nights.`);
  if (c.wetRun?.n >= 10) out.push(`There was rain on every day from ${dayShort(c.wetRun.from)} to ${dayShort(c.wetRun.to)}.`);
  const k = character(d, U);
  if (k && k.key !== 'middle') out.push(k.text);
  return out.slice(0, most);
}
/** The year in two sentences. */
export function yearSaid(d, U) {
  const t = d.temp.off, r = Math.round(d.rain.share * 100);
  return [Math.abs(t) < 0.05 ? `The average temperature was ${U.degOne(d.temp.mean)}, as normal.` : t > 0 ? `The average temperature was ${U.degOne(d.temp.mean)}, ${U.off(t)} warmer than normal.` : `The average temperature was ${U.degOne(d.temp.mean)}, ${U.off(t)} colder than normal.`,
    `${U.mm(d.rain.total)} of rain fell, ${r}% of normal.`];
}
/** Where the figures come from and what is provisional. */
export function notes(d) {
  const out = ['For the 2 km square the place is in: daily figures from MyWeatherUK’s record, monthly ones held to the Met Office’s. Normal is the average of 1991 to 2020.'];
  if (d.own.length) out.push(d.own.length === 1 ? `${MONTHS[+d.own[0].slice(5) - 1]} is provisional until the Met Office publishes its figures. This page then follows by itself.` : 'The latest months are provisional until the Met Office publishes its figures. This page then follows by itself.');
  return out;
}

/* ── MyWeather Wrapped: one idea a slide ── */
/** [{ id, kicker, big, text, more }], the last one the summary. What a place has nothing of (days of 25 degrees, a wind report near by) is left out. */
export function slidesOf(d, U) {
  const c = d.days, out = [], b = d.towns?.below || {}, rank = rankWords(d), who = character(d, U), place = d.name;
  out.push({ id: 'open', kicker: 'Your 2026 in weather', big: place, text: yearSaid(d, U)[0], more: 'Each line is a day, from its lowest temperature to its highest.' });
  if (c.hottest) out.push({ id: 'hot', kicker: 'Your hottest day', big: U.deg(c.hottest.v), text: dayLong(c.hottest.day), more: b.hottest >= 0.5 ? `Hotter than it got in ${pc(b.hottest)}% of the UK’s towns and villages.` : '' });
  if (c.over25 > 0) out.push({ id: 'summer', kicker: 'Your summer days', big: String(c.over25), text: c.over25 === 1 ? `day of ${U.deg(25)} or more` : `days of ${U.deg(25)} or more`, more: c.over30 > 1 ? `${c.over30} of them reached ${U.deg(30)}.` : c.over30 === 1 ? `One of them reached ${U.deg(30)}.` : '' });
  if (c.coldest) out.push({ id: 'cold', kicker: 'Your coldest night', big: U.deg(c.coldest.v), text: dayLong(c.coldest.day), more: c.frosts > 1 ? `One of ${c.frosts} nights with a frost.` : c.frosts === 1 ? 'The only frost of the year.' : 'There was no frost all year.' });
  if (c.wet != null) out.push({ id: 'rain', kicker: 'Your wet days', big: String(c.wet), text: 'days with at least 1 mm of rain', more: c.dryRun?.n >= 5 ? `The longest dry spell ran from ${dayShort(c.dryRun.from)} to ${dayShort(c.dryRun.to)}.` : '' });
  if (c.wettest) out.push({ id: 'wettest', kicker: 'Your wettest day', big: U.mm(c.wettest.v), text: dayLong(c.wettest.day), more: `On a tennis court, that is enough rain to fill ${bathsOf(c.wettest.v)} baths.` });
  if (d.wind) out.push({ id: 'wind', kicker: 'Your strongest gust', big: U.wind(d.wind.mph), text: d.wind.storm ? `Storm ${d.wind.storm}, ${dayLong(d.wind.day)}` : dayLong(d.wind.day), more: d.wind.km < 2 ? `Reported at ${d.wind.airport}.` : `Reported at ${d.wind.airport}, ${U.far(d.wind.km)} away.` });
  if (rank) out.push({ id: 'rank', kicker: 'Where 2026 stands', big: rank.big, text: rank.text, more: 'Each line is a year: up for warmer than normal, down for colder.' });
  if (who) out.push({ id: 'who', kicker: 'Your year was', big: who.name, text: who.text, more: '' });
  out.push({ id: 'end', kicker: 'Your 2026, wrapped', big: place, text: '', more: '' });
  return out;
}
/** The figures on the last card: [[words, value, detail]]. */
export function cardOf(d, U) {
  const c = d.days;
  return [
    ['Hottest day', U.deg(c.hottest.v), dayShort(c.hottest.day)], ['Coldest night', U.deg(c.coldest.v), dayShort(c.coldest.day)],
    ...(c.over25 > 0 ? [[`Days of ${U.deg(25)} or more`, String(c.over25), c.over30 ? `${c.over30} reached ${U.deg(30)}` : '']] : []), ['Nights with a frost', String(c.frosts), 'over the year'],
    ...(c.wet != null ? [['Wet days', String(c.wet), 'with 1 mm or more'], ['Wettest day', U.mm(c.wettest.v), dayShort(c.wettest.day)]] : [['Warmest night', U.deg(c.warmNight.v), dayShort(c.warmNight.day)], ['Rain in the year', U.mm(d.rain.total), `${Math.round(d.rain.share * 100)}% of normal`]]),
    ...(d.wind ? [['Strongest gust', U.wind(d.wind.mph), d.wind.storm ? `Storm ${d.wind.storm}, ${dayShort(d.wind.day)}` : dayShort(d.wind.day)]] : []),
  ];
}
