/* ════════════════════════════════════════════════════════════════════════════
   LOCATION WEATHER — the Met Office UKV forecast for one place, shaped for the page
   ────────────────────────────────────────────────────────────────────────────
   Every number comes from /api/location/forecast (server/locationWeather.js): the
   UKV 2 km model from the Met Office's AWS bucket, read at the place's grid cell,
   plus the 15-minute UKV + METAR analysis for "now" and the observed day so far.
   Nothing here fetches anything else; it only derives (feels-like, the weather
   type, sun and moon, summaries) from those numbers.

   UKV publishes most fields hourly to T+54 and three-hourly beyond (screen
   temperature stays hourly), so an hour can carry only a temperature: `full` marks
   the hours that have the whole picture.
   ════════════════════════════════════════════════════════════════════════════ */

import { RISKS, levelOfChances } from './stormRisk.js';
import { chanceIn, chanceOver } from './rainChance.js';
import { condLabel } from './condLabel.js';

export { condLabel };

const D = Math.PI / 180;

/* ── calendar and clock: UK time, and abroad the place's own ──────────────────
   Every day and time on the page goes through these. A place in the UK or Ireland is on UK time; one abroad (25 Dec 2026)
   is on its own clock, its Today running from its own midnight. The page says whose clock it is (`setClock`, the zone of the
   place it shows; nothing for the UK's); working out another place's forecast meanwhile (your places) borrows the clock for as
   long as that takes (`inZone`). */
const UK = 'Europe/London';
let zone = UK;
const FORMATS = new Map();
function fmt() {
  let f = FORMATS.get(zone);
  if (!f) {
    const of = (locale, o) => new Intl.DateTimeFormat(locale, { timeZone: zone, ...o });
    FORMATS.set(zone, f = { day: of('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }), hm: of('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
      h: of('en-GB', { hour: '2-digit', hourCycle: 'h23' }) });
  }
  return f;
}
export function setClock(z) {
  const was = zone;
  zone = z || UK;
  try { fmt(); } catch { zone = UK; }                        // a zone this browser has not heard of
  return was;
}
export function inZone(z, fn) {
  const was = setClock(z);
  try { return fn(); } finally { zone = was; }
}
/** The page's zone ("Europe/London", "Asia/Tokyo"), for a date format of one's own. */
export const clockZone = () => zone;
export const ukDay = (ms) => fmt().day.format(new Date(ms));
/** The hours from the one we are in onwards (it began within the last hour): at 21:44 the list
    starts at 21:00, shown as "Now", and 22:00 is next. Taking the nearest hour instead put 22:00
    under "Now" from half past, so the strip seemed an hour ahead of the clock. */
export const fromThisHour = (hours, nowMs = Date.now()) => hours.filter((h) => h.t > nowMs - 36e5);
export const hhmm = (ms) => fmt().hm.format(new Date(ms));
export const hourOf = (ms) => Number(fmt().h.format(new Date(ms)));
/** The full hour by the page's clock that a time lies in, and the next one (itself where it is one): India's lie on the half hours of ours. */
export const hourFrom = (ms) => ms - Number(hhmm(ms).slice(3)) * 60e3 - (ms % 60e3);
export const nextHourFrom = (ms) => { const h = hourFrom(ms); return h === ms ? ms : h + 36e5; };
/** How many minutes the page's clock is ahead of UTC at a time, and of the UK's. */
export const clockAhead = (ms) => Math.round((Date.parse(`${ukDay(ms)}T${hhmm(ms)}:00Z`) - Math.floor(ms / 60e3) * 60e3) / 60e3);
export const aheadOfUk = (ms = Date.now()) => clockAhead(ms) - inZone(null, () => clockAhead(ms));
/** "06:32 there, 9 hours ahead of the UK" */
export function timeThere(ms = Date.now()) {
  const m = aheadOfUk(ms), a = Math.abs(m), now = hhmm(ms);
  if (!m) return `${now} there, the same time as in the UK`;
  if (a === 60) return m > 0 ? `${now} there, 1 hour ahead of the UK` : `${now} there, 1 hour behind the UK`;
  const n = `${Math.floor(a / 60) || ''}${{ 15: '¼', 30: '½', 45: '¾' }[a % 60] || ''}`;
  return m > 0 ? `${now} there, ${n} hours ahead of the UK` : `${now} there, ${n} hours behind the UK`;
}
/** The moment a day's clock says `hour` (and `min`utes). */
export function atClock(day, hour, min = 0) {
  const guess = Date.parse(`${day}T${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}:00Z`);
  return guess - clockAhead(guess - clockAhead(guess) * 60e3) * 60e3;
}
export function dayLabel(day, today = ukDay(Date.now())) {
  if (day === today) return 'Today';
  const d = new Date(`${day}T12:00:00Z`);
  const t = new Date(`${today}T12:00:00Z`);
  if (Math.round((d - t) / 864e5) === 1) return 'Tomorrow';
  return d.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });
}
/** The rows of a comparison of places: the next `n` days of the calendar that any of their forecasts has, [{ day, label }]. "Today" and
    "Tomorrow" where they are the same day at every place; where one is a day on already (Tokyo, from three in the afternoon here), the
    weekdays. Named after the first place's days, "Today" stood over another's tomorrow until 27 Dec 2026. */
export function compareDays(models, n = 7) {
  const all = models.map((m) => m?.outlook?.days).filter((ds) => ds?.length);
  const named = (day) => new Set(all.map((ds) => ds.find((d) => d.day === day)?.label).filter(Boolean));
  const days = [...new Set(all.flatMap((ds) => ds.map((d) => d.day)))].sort().slice(0, n);
  const apart = days.some((day) => named(day).size > 1);
  return days.map((day) => ({ day, label: apart ? new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' }) : [...named(day)][0] }));
}
export const longDay = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

/* ── the sun (NOAA's algorithm) and the moon ────────────────────────────── */
function solar(ms) {
  const jd = ms / 864e5 + 2440587.5, t = (jd - 2451545) / 36525;
  const l0 = (280.46646 + t * (36000.76983 + 0.0003032 * t)) % 360;
  const m = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const c = Math.sin(m * D) * (1.914602 - t * (0.004817 + 0.000014 * t)) + Math.sin(2 * m * D) * (0.019993 - 0.000101 * t) + Math.sin(3 * m * D) * 0.000289;
  const lam = l0 + c - 0.00569 - 0.00478 * Math.sin((125.04 - 1934.136 * t) * D);
  const eps = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60 + 0.00256 * Math.cos((125.04 - 1934.136 * t) * D);
  const decl = Math.asin(Math.sin(eps * D) * Math.sin(lam * D));
  const y = Math.tan((eps * D) / 2) ** 2;
  const eqt = 4 * (y * Math.sin(2 * l0 * D) - 2 * e * Math.sin(m * D) + 4 * e * y * Math.sin(m * D) * Math.cos(2 * l0 * D)
    - 0.5 * y * y * Math.sin(4 * l0 * D) - 1.25 * e * e * Math.sin(2 * m * D)) / D;
  return { decl, eqt };
}
/** The sun's elevation (degrees) over a place at an instant. */
export function sunElevation(ms, lat, lon) {
  const { decl, eqt } = solar(ms);
  const d = new Date(ms);
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60;
  const ha = ((mins + eqt + 4 * lon) / 4 - 180) * D;
  return Math.asin(Math.sin(lat * D) * Math.sin(decl) + Math.cos(lat * D) * Math.cos(decl) * Math.cos(ha)) / D;
}
/** Sunrise, solar noon and sunset (ms) for a calendar day of the page's clock; null when the sun never crosses. */
export function sunTimes(day, lat, lon) {
  const noonUtc = Date.parse(`${day}T12:00:00Z`);
  const { decl, eqt } = solar(noonUtc);
  let noon = Date.parse(`${day}T00:00:00Z`) + (720 - 4 * lon - eqt) * 60e3;
  if (ukDay(noon) > day) noon -= 864e5; else if (ukDay(noon) < day) noon += 864e5;      // Samoa: a day ahead of its longitude
  const cosH = (Math.sin(-0.833 * D) - Math.sin(lat * D) * Math.sin(decl)) / (Math.cos(lat * D) * Math.cos(decl));
  if (cosH > 1 || cosH < -1) return { rise: null, set: null, noon, length: cosH < -1 ? 24 : 0 };
  const h = (Math.acos(cosH) / D) * 4 * 60e3;
  return { rise: noon - h, set: noon + h, noon, length: (2 * h) / 36e5 };
}
const MOON_NAMES = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];
/** The moon's phase (0 new … 0.5 full … 1), lit fraction and name. */
export function moonPhase(ms) {
  const p = ((((ms / 864e5 + 2440587.5) - 2451550.1) / 29.530588853) % 1 + 1) % 1;
  return { phase: p, lit: (1 - Math.cos(2 * Math.PI * p)) / 2, name: MOON_NAMES[Math.round(p * 8) % 8] };
}

/* ── derived quantities ──────────────────────────────────────────────────── */
/** Met Office-style feels-like: wind chill at 10 °C and below, apparent temperature at 26 °C and above. */
/* 9 Dec 2026 (the user: "the feels like is incorrect"): the Met Office's way (IMPROVER's feels-like temperature):
   wind chill up to 10 °C, Steadman's apparent temperature (humidity and wind) from 20 °C, and a straight blend of
   the two between. Before, it was wind chill to 10 °C and the air temperature itself from there to 26 °C, so a
   windy 10.0 °C felt like 6 °C and 10.1 °C like 10.1 °C. The same is in tools/modeldata/mdata/models.py _feels. */
export function feelsLike(t, td, mph) {
  if (t == null) return null;
  const v = (mph ?? 0) * 1.609344;                                  // km/h
  const p = Math.max(v, 4.8) ** 0.16;
  const chill = Math.min(13.12 + 0.6215 * t - 11.37 * p + 0.3965 * t * p, t);
  const e = td == null ? null : 6.105 * Math.exp((17.27 * td) / (237.7 + td));
  const apparent = e == null ? t : t + 0.33 * e - 0.7 * (v / 3.6) - 4;
  if (t <= 10) return chill;
  if (t >= 20) return apparent;
  const w = (t - 10) / 10;
  return (1 - w) * chill + w * apparent;
}
/* The UV index from a model's UV at the ground (W/m², close to the UV-B band), fitted to what a clear sky gives for the sun's
   height and the ozone of the season (Madronich 2007). The UKV: the UK on five days from May to October 2026 (at noon in June
   1.62 W/m², index 7.7). The Met Office Global, whose UV is about a fifth more: those days too, and 143,000 clear hours all over the
   world on 26 December (within 18 %). Until 25 December 2026 both were 5.5 times, a sixth too much in a British June. */
export const uvIndex = (uv, model) => (uv == null ? null : model === 'mo_global' ? 3.85 * Math.max(0, uv) ** 0.92 : 4.7 * Math.max(0, uv));
export const uvWord = (u) => (u == null ? '—' : u < 2.5 ? 'Low' : u < 5.5 ? 'Moderate' : u < 7.5 ? 'High' : u < 10.5 ? 'Very high' : 'Extreme');
export const visWord = (km) => (km == null ? '—' : km < 1 ? 'Very poor' : km < 4 ? 'Poor' : km < 10 ? 'Moderate' : km < 20 ? 'Good' : km < 40 ? 'Very good' : 'Excellent');
const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const compass = (deg) => (deg == null ? '' : COMPASS[Math.round(deg / 22.5) % 16]);
export function beaufort(mph) {
  const lim = [1, 3, 7, 12, 18, 24, 31, 38, 46, 54, 63, 72];
  const names = ['Calm', 'Light air', 'Light breeze', 'Gentle breeze', 'Moderate breeze', 'Fresh breeze', 'Strong breeze', 'Near gale', 'Gale', 'Strong gale', 'Storm', 'Violent storm', 'Hurricane force'];
  const f = lim.findIndex((x) => (mph ?? 0) < x);
  return { force: f < 0 ? 12 : f, name: names[f < 0 ? 12 : f] };
}

/* ── the weather type of an hour ─────────────────────────────────────────────
   From the model's own fields, in order of what matters most: thunder, then what
   is falling (type from the snow share, intensity from the hour's amount, showers
   when the cloud is broken; snow in a strong wind is a blizzard, rain at or below
   freezing is freezing rain, 16 mm/h and over is torrential), then fog, then a
   gale on a dry hour, heat, and the cloud. Day or night from the sun.

   Wind is also a mark on its own (windyOf): an hour can be "Rain" and windy, and its
   symbol then carries the wind. Speeds are mph, the page's unit. */
const RANK = {
  thunder: 9, thunderShowers: 9, blizzard: 8.5, hail: 8, heavySnow: 8, freezingRain: 7.5, torrentialRain: 7, snow: 7, sleet: 7, mix: 6.9, snowShowers: 7,
  heavyRain: 6, heavyShowers: 6, rain: 5, showers: 4, lightRain: 3, drizzle: 2,
  fog: 1.5, mist: 1, windy: 0.9, overcast: 0.8, cloudy: 0.6, mostlyCloudy: 0.5, partly: 0.4, mostlyClear: 0.2, hot: 0.1, clear: 0,
};
/* windy: a mean wind of 25 mph or gusts of 40 (Beaufort 6, near-gale gusts); a gale on a dry
   hour (35 mph, or gusts of 50) is the weather itself */
export const windyOf = (h) => (h?.gust ?? 0) >= 40 || (h?.wind ?? 0) >= 25;
const galeOf = (h) => (h?.gust ?? 0) >= 50 || (h?.wind ?? 0) >= 35;
const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);
/** /api/location/now's answer for a place, as classify and windyOf take an hour: the towns' tiles show the sky the place's own page shows. So it has
    the layers of the cloud where they are known (sun through thin high cloud), the hour's thunder and hail, and `day`: whether the sun is up there. */
export const skyNow = (n, day) => ({ tcc: n.tcc, lcc: n.lcc ?? null, mcc: n.mcc ?? null, precipRate: n.radar ?? 0, snowRate: (n.snow ?? 0) * (n.radar ?? 0), hailRate: n.hail ?? 0, pThunder: n.thunder ?? null,
  lightning: n.lightning ?? null, cape: n.cape ?? null, span: 0, wind: n.wind10, gust: n.gust10, t2: n.t2, vis: n.vis ?? null, fog: n.fog ?? null, measured: !n.forecast, isDay: day });
/* WHETHER AN HOUR IS A WET ONE (28 Dec 2026). By the maps: 0.1 mm or more just there. A trace of it in an hour that hardly any of the
   forecasts have rain in is not that hour's weather ("Drizzle, clearing by 07:00" stood over a 17 % chance, 26 Dec 2026); what the radar
   sees is. And by its chance: rain that all the forecasts have near by, each in another valley, is on the map only where the one drawn has
   it, and Stornoway had a dry symbol over 72 % and 0.4 mm. So an hour of MWUK's own counts as wet from an even chance on, and light rain on
   the map from a little less. Of 613,000 hours at 860 places in the UK (40 days, 7 to 24 hours ahead, by the radar) 58 % of the wet ones
   are then said to be, 51 before, and of all hours 12.5 % are wrong, 12.8 before; the same at 95 gauges in Germany and Sweden, where it
   finds the light snow. More hours are wet than are said to be, still (18 % against 15). A longer step has a chance of its own. */
const EVEN = 45, NEARLY = 35, SOME = 25;                     // %
const rateOnMap = (h) => (h.span > 0 && h.precip != null ? h.precip / h.span : h.precipRate ?? 0);
const ownHour = (h) => !!h.mwuk && (h.span === 1 || !!h.quarter) && !h.measured && !h.radar;
export const wetOnMap = (h) => (rateOnMap(h) >= 0.1 || (h.precipRate ?? 0) >= 0.2) && (h.measured || rateOnMap(h) >= 0.3 || (h.pRain ?? 100) >= (ownHour(h) ? NEARLY : SOME));
export const wetByChance = (h) => ownHour(h) && (h.pRain ?? 0) >= EVEN && !wetOnMap(h);
/* WHAT FALLS, by how much of it falls as snow (30 Dec 2026). The share of MWUK's hours is what nine models make of it together. From 30 to 70
   per cent was "rain and snow" or "sleet", which is where the models are when some have snow and others rain; what then comes is seldom
   sleet: 10 of 100 reports of Europe's airports between -1.5 and 4 degrees. Dunstable had "Sleet" for 1 January 2027 while most of the
   models, and everybody else, had snow. On 3,478 of those reports, 9 to 41 hours ahead, what falls is told rightly in 77 of 100 this way
   and was in 69; between 0 and 2.5 degrees in 65 instead of 48, and 84 of 100 hours of snow are said to be, instead of 60. */
const SNOW_FROM = 0.5, SLEET_FROM = 0.4;
export const fallsAs = (share) => ((share ?? 0) >= SNOW_FROM - 1e-6 ? 'snow' : (share ?? 0) >= SLEET_FROM - 1e-6 ? 'sleet' : 'rain');
export function classify(h) {
  const rate = rateOnMap(h), wet = wetOnMap(h) || wetByChance(h);
  const showery = (h.tcc ?? 100) < 85 || (h.cape ?? 0) >= 150, hard = rateSaid(h);                // (how hard: by the mm that stand beside it)
  const as = fallsAs(snowShareOf(h));
  if (wet && ((h.pThunder ?? 0) >= 30 || (h.lightning ?? 0) >= 0.01 || (h.lightning == null && (h.cape ?? 0) >= 600 && rate >= 1))) return showery && (h.tcc ?? 100) < 85 ? 'thunderShowers' : 'thunder';
  if (wet) {
    if ((h.hailRate ?? 0) >= 0.05) return 'hail';
    if (as === 'snow') {
      if (hard >= 0.7 && windyOf(h)) return 'blizzard';
      return hard >= 2 ? 'heavySnow' : showery && hard < 1 ? 'snowShowers' : 'snow';
    }
    if (as === 'sleet') return 'sleet';
    if (h.t2 != null && h.t2 <= 0) return 'freezingRain';
    if (hard >= 16) return 'torrentialRain';
    if (hard >= 4) return showery ? 'heavyShowers' : 'heavyRain';
    if (hard >= 1) return showery ? 'showers' : 'rain';
    if (hard >= 0.25) return showery ? 'showers' : 'lightRain';
    return showery ? 'showers' : 'drizzle';
  }
  if (h.vis != null ? h.vis < 1 || (h.fog ?? 0) >= 60 : (h.fog ?? 0) >= 60) return 'fog';     // abroad past two days the fog's own share alone
  if (h.vis != null && h.vis < 5) return 'mist';
  if (galeOf(h)) return 'windy';
  const c = h.tcc ?? 50;
  if (c < 40 && (h.t2 ?? 0) >= 27 && (h.isDay ?? (h.sun ?? 0) > 0)) return 'hot';
  /* six steps of cloud, the way the sky reads from the ground: sunny, mostly sunny, partly cloudy,
     mostly cloudy (breaks of sun), cloudy, overcast (a closed grey sheet) */
  if (c < 12) return 'clear';
  /* only high cloud (thin cirrus, the sun shining through) reads as mostly sunny, and all over the sky still as sun and cloud,
     where the layers are known: the observed "now" has the total alone. Of 54 times that the forecast had nothing but high cloud,
     over 85 % and more of the sky, the observers of 47 airports saw "broken" cloud up there in 37 and a closed sheet in none
     (27 Dec 2026; the page said "Overcast") */
  const thin = h.lcc != null && h.mcc != null && h.lcc + h.mcc < 20;
  if (c < 35 || (thin && c < 65)) return 'mostlyClear';
  if (c < 62 || thin) return 'partly';
  if (c < 85) return 'mostlyCloudy';
  if (c < 96) return 'cloudy';
  return 'overcast';
}
export const isWet = (k) => RANK[k] >= 2 && !['fog', 'mist'].includes(k);
/* Fog is patchy. An hour has it where MWUK's chance of it at the place is 18 in 100 or more (tools/modeldata/mdata/fog.py), which is as often
   as it comes, and that chance is seldom over 50. So under 40 at its likeliest the words say "Fog patches possible", from there on "Fog", and
   only then is it a whole day's weather. With no chance given (what is measured) it is there. */
export const fogLikely = (hs) => { const p = Math.max(-1, ...hs.map((h) => h.fog ?? -1)); return p < 0 || p >= 40; };
/** Steady snow cuts the view to a few hundred metres by itself; that is no fog ("Dense fog at first" stood over 21 cm of snow, Tromso,
    27 Dec 2026). */
export const snowsHard = (h) => ['snow', 'sleet', 'mix'].includes(h?.kind) && rateOf(h) >= 0.5;
/** Whether an hour, or now, is in fog: under a kilometre to see, be it dry or in the rain, but not what heavy snow takes of the view. */
export const inFog = (h) => h?.cond === 'fog' || ((h?.vis ?? 9) < 1 && !snowsHard(h));
/** An hour's weather, or now's, in words: fog that is no more than possible there is patches of it, as in every other line of the page. */
export const wxWords = (h, day = h.isDay, windy = h.windy) => condLabel(h.cond === 'fog' && !fogLikely([h]) ? 'fogPatches' : h.cond, day, windy);
/** What a time without a wet hour is, by its chance (%) of rain at any time of it: "dry" under 25 %, "mostly dry" under 45 %, and
    from there on "rain possible" (of 100 such times it rains in half) and from 70 % "rain likely", in the cold snow. The chance means what it says (rainChance.js),
    so the words go with it: "Cloudy and dry" stood beside 58 % (Kathmandu, 27 Dec 2026). `warmest`: its highest temperature. */
export const howDry = (chance, warmest) => ((chance ?? 0) < 25 ? 'dry' : chance < 45 ? 'mostly dry' : `${(warmest ?? 9) <= 1 ? 'snow' : 'rain'} ${chance < 70 ? 'possible' : 'likely'}`);
/** "42% chance of rain"; of snow where it is far too cold for anything else. (Nearer zero the chance of snow is MWUK FROST's to say.) */
export const chanceOf = (warmest, kind) => ((warmest ?? 9) <= -3 ? 'chance of snow' : ['snow', 'sleet', 'mix'].includes(kind) ? 'chance of rain or snow' : 'chance of rain');

/** A day that stays dry before a night that more likely than not does not. */
export const wetLater = (d) => !!d.dayPart && !!d.nightPart && !isWet(d.dayPart.cond) && isWet(d.nightPart.cond) && (d.nightPart.pRain ?? 0) >= 50;

/** A day of the outlook in words. Its chance of rain is that of the day and the night after it: where the day stays dry and the
    night more likely than not does not, the words say so ("Cloudy, rain later" over 100 %; it read "Cloudy" alone). And where neither
    is a wet one, but rain at some time of the two is as likely as not, they say that, from the same 45 % on as howDry ("Partly
    cloudy, rain possible" over 57 %; it read "Partly cloudy" alone up to 60). */
export function dayWords(d) {
  const a = d.dayPart, b = d.nightPart, lead = a || b || d, words = condLabel(lead.cond, !!a || !b, lead.windy);
  if (a && b && !isWet(a.cond) && !isWet(b.cond) && (d.pRain ?? 0) >= 45) return `${words}, ${howDry(d.pRain, d.hi)}`;
  if (!wetLater(d)) return words;
  return /^thunder/.test(b.cond) ? `${words}, storms later` : /snow|blizzard/i.test(b.cond) ? `${words}, snow later`
    : b.cond === 'sleet' ? `${words}, sleet later` : b.cond === 'mix' ? `${words}, rain and snow later` : `${words}, rain later`;
}

/* ── the freezing level as it reads at the place ──────────────────────────────
   The UKV's freezing level is the height above the ground of the 0 C level in the air. On a frosty
   night under milder air (an inversion) that level sits hundreds of metres up while the air at the
   ground is below freezing (Aviemore, 16 Nov 2026: -2.2 C with the freezing level at 315 m). Read at
   the place, the freezing level is then the ground itself: 0 m. The height the model gives is kept as
   warmAloft, where it is worth saying (100 m or more): air above freezing over freezing ground, the
   layer that turns rain into freezing rain. Air within 0.3 C of freezing counts as freezing: under
   such a layer the 2 m temperature flickers either side of 0, and the level with it, between the ground
   and hundreds of metres (Aviemore 16 Nov 22:00, +0.1 C: 400 m for one hour between hours at 0 m). */
const AT_FREEZING = 0.3;
export const freezeLevel = (t2, frz) => (t2 != null && t2 <= AT_FREEZING ? 0 : frz ?? null);
export const warmAloft = (t2, frz) => (t2 != null && t2 <= AT_FREEZING && (frz ?? 0) >= 100 ? frz : null);

/* ── the response -> hours and days ──────────────────────────────────────── */
export async function fetchLocation(params, signal, raw = false) {
  const key = placeKey(params);
  if (!raw) {                                                // asked for ahead (prefetchLocation): that answer
    const hit = MEM.get(key);
    if (hit && Date.now() - hit.at < 60e3) {
      MEM.delete(key);
      const body = await hit.promise;
      if (body && !body.code) { writeStore(key, body); return body; }
    }
  }
  const qs = new URLSearchParams();
  if (Number.isFinite(params.lat) && Number.isFinite(params.lon)) {
    qs.set('lat', params.lat.toFixed(4)); qs.set('lon', params.lon.toFixed(4));
    if (params.name) qs.set('name', params.name);
  } else qs.set('q', params.name || '');
  qs.set('world', '1');                                      // a place abroad too
  const r = await fetch(`/api/location/forecast?${qs}`, { signal });
  const body = await r.json().catch(() => null);
  if (!body) throw new Error('The forecast server did not answer. Try again in a moment.');
  if (!r.ok && !body.code) throw new Error(body.error || `The forecast could not be loaded (${r.status}).`);
  if (!raw && r.ok && !body.code) writeStore(key, body);
  return body;
}

/* ── TCM NOVA thunderstorm risk ─────────────────────────────────────────────
   MyWeatherUK's own thunderstorm model (server/novaPoint.js): the chance of lightning (`p`) and of severe storms (`s`)
   within 25 miles of the place in the three hours round each hour, in the levels the TCM NOVA maps use. */
/** From the lowest: RISKS of lib/stormRisk.js, the two darkest colours lightened for words on this page's dark glass. */
export const THUNDER_LEVELS = RISKS.map((l) => ({ ...l, colour: { MDT: '#f87171', HIGH: '#e07bf0' }[l.key] || l.colour }));
/** The level of an hour or a span ({ p, s } in per cent, as thunderOver gives them): { key, word, colour, means }, or null under
    3 %. Of the whole numbers the page shows. */
export const thunderRisk = (x) => {
  const l = x?.p == null ? null : levelOfChances(x.p, x.s);
  return l && THUNDER_LEVELS.find((q) => q.key === l.key);
};
/** Whether a span's storms are worth a sentence: lightning at 15 % or more, or a chance of severe storms. */
export const worthSaying = (x) => !!x && (x.p >= 15 || (x.s ?? 0) >= 5);
/** "A slight risk of thunderstorms", "An enhanced risk of thunderstorms": how a sentence on a level begins. */
export const riskOfThunder = (lv) => `${lv.key === 'ENH' ? 'An' : 'A'} ${lv.word.toLowerCase()} risk of thunderstorms`;
/** The chance (%) at any time in some of NOVA's hours, each of which says the chance in the three hours round it, and the
    likeliest of them: { p, s, t }, or null without any. Never below the likeliest hour, and made as the TCM page's whole-day
    maps are (lib/novaChance.js), so a day reads the same on both. s: that of severe storms, the share of the storms that are,
    the stormiest hours counting most. k: the server's `nova.day`. */
export function thunderOver(hours, k) {
  if (!hours.length) return null;
  const top = hours.reduce((a, b) => (b.p > a.p ? b : a));
  const of = (h) => -Math.log1p(-Math.min(h.p, 99.99) / 100), sum = hours.reduce((s, h) => s + of(h), 0), rate = k ? sum / 3 : 0;
  const p = rate > 1e-7 ? Math.max(top.p, -100 * Math.expm1(-Math.exp(k.a + k.b * Math.log(rate)))) : top.p;
  const share = sum > 1e-7 ? hours.reduce((s, h) => s + (of(h) * Math.min(h.s ?? 0, h.p)) / Math.max(h.p, 1e-6), 0) / sum : 0;
  return { t: top.t, p, s: Math.max(p * share, ...hours.map((h) => h.s ?? 0)) };
}

/** TCM NOVA's hours from now to a time. Each speaks of the hour and a half either side of it, so the one nearest to now is the first.
    Everything on the page that gives a storm's chance or its time counts these (until 28 Dec 2026 the line at the top had the hour just gone
    as well, the tile half of it and the words none, so they could name three times). */
export const stormHours = (model, nowMs = Date.now(), to = Infinity) => (model.nova?.hours || []).filter((h) => h.t > nowMs - 30 * 60e3 && h.t <= to);

/** Whether storms are in the forecast for the next 24 hours, for everything on the page that speaks of them: { risk, any, at }.
    `risk` is TCM NOVA's where its map reaches; past it, storms are where the forecast itself has thunder. Storm fuel alone (CAPE)
    makes no storm: Sydney's page said "storms are unlikely" and "large hail possible" on one screen (27 Dec 2026). */
export function stormsAhead(model, nowMs = Date.now()) {
  const soon = (h) => h.t > nowMs - 30 * 60e3 && h.t <= nowMs + 24 * 36e5;
  const risk = thunderOver(stormHours(model, nowMs, nowMs + 24 * 36e5), model.nova?.day);
  if (risk) return { risk, any: !!thunderRisk(risk), at: risk.t };
  const h = (model.full || []).find((x) => soon(x) && (x.cond === 'thunder' || x.cond === 'thunderShowers' || (x.pThunder ?? 0) >= 30));
  return { risk: null, any: !!h, at: h?.t ?? null };
}

/* ── the snow chance each hour: MyWeatherUK's snow conditions index ─────────────────────────────
   (tools/modeldata/mdata/derived.py snow_conditions: what snow needs coming together, something
   falling or about to and the temperatures right for it to settle as snow), in five steps and the
   colours of the user's own chart (15 Nov 2026). Shown as the "snow chance", the user's word. */
export const SNOW_CHANCE = [
  { level: 1, word: 'Very low', short: 'V low', colour: '#9ca3af', ink: '#0b1a2c' },
  { level: 2, word: 'Low', short: 'Low', colour: '#ffffff', ink: '#0b1a2c' },
  { level: 3, word: 'Moderate', short: 'Mod', colour: '#d9363e', ink: '#ffffff' },
  { level: 4, word: 'High', short: 'High', colour: '#8e3fbf', ink: '#ffffff' },
  { level: 5, word: 'Very high', short: 'V high', colour: '#7cc47f', ink: '#0b1a2c' },
];
/** The step for an index value (0 none .. 5 very high), or null. */
export const snowChance = (v) => (v == null || v < 0.5 ? null : SNOW_CHANCE[Math.min(5, Math.round(v)) - 1]);

/* ── what is falling: five kinds, each in its own colour ──────────────────────────────────────────
   By the share of it falling as snow (fallsAs, above, as MWUK's own map has it); 'mix' is a part of a day that has rain
   and then snow, or snow and then rain; rain at or below freezing, and the model's hail, are ice. */
export const PRECIP_KINDS = {
  rain: { name: 'Rain', top: '#7cc9ff', bottom: '#2a7fff' },
  mix: { name: 'Mix', long: 'Rain and snow mixed', top: '#d2c4ff', bottom: '#7c4dff' },
  sleet: { name: 'Sleet', long: 'Sleet (wet snow)', top: '#9af0dd', bottom: '#12b09a' },
  snow: { name: 'Snow', top: '#f8d2f4', bottom: '#c450cf' },
  ice: { name: 'Ice', long: 'Freezing rain or hail', top: '#ffcf9c', bottom: '#e5660e' },
};
export const KIND_KEYS = ['rain', 'mix', 'sleet', 'snow', 'ice'];
/** The kind for a share falling as snow (0-1), the temperature, and the model's hail rate. */
export function kindOf(share, t2, hail = 0, rate = 0) {
  if ((hail ?? 0) >= 0.1 && hail >= rate / 3) return 'ice';
  const as = fallsAs(share);
  return as !== 'rain' ? as : t2 != null && t2 <= 0 ? 'ice' : 'rain';
}
/** The share of an hour's precipitation falling as snow: by what the map has, or where that is a trace beside its amount by the amount (0.01
    of 0.03 mm made "Rain and snow" of Bergen's 3 degrees), else by its rates; one that is wet by its chance and has neither goes by the cold. */
export const snowShareOf = (h) => ((h.precip ?? 0) < 0.1 && (h.amount ?? 0) > (h.precip ?? 0) ? Math.min(1, (h.amountSnow ?? 0) / h.amount) : (h.precip ?? 0) > 0 && h.snow != null ? Math.min(1, h.snow / h.precip)
  : h.precipRate ? Math.min(1, (h.snowRate ?? 0) / h.precipRate) : wetByChance(h) && (h.t2 ?? 9) <= 0.5 ? 1 : 0);
/* HOW MUCH FALLS (28 Dec 2026). An hour has two numbers. `precip` is the rain MWUK's maps have over it: it says whether the hour is a wet
   one, and of what. `amount` is what the map of the running total adds over it, and that is the number to give, to add up and to call
   light or heavy. The maps are as sharp as rain is, so where the nine models agree on some rain in the day but not on when, every
   hour of them is dry, and "Showers, 93 %" stood over a day without an amount while the total had 3 mm (Inverness, 27 Dec 2026). So an
   hour at 40 % keeps the sky for its symbol and has its 0.2 mm. */
/** The mm that fall in an hour (or a longer step): what the running total adds, else what the maps have; `snowIn`: as snow (its water). */
export const amountOf = (h) => h.amount ?? h.precip ?? null;
export const snowIn = (h) => (h.amount != null ? h.amountSnow ?? 0 : h.snow ?? null);
/** The new snow (cm) that settles over some hours in a row: how far the models' own snow on the ground rises, where the place has it all
    through; else what falls, by as many cm for a mm of water as new snow lies (tools/modeldata/mdata/lying.py FRESH). */
export const FRESH_CM = 0.56;
export function newLying(hs) {
  const own = hs.length > 1 && hs.every((h) => h.snowDepth != null);
  if (!own) return FRESH_CM * hs.reduce((s, h) => s + (h.span > 0 ? snowIn(h) ?? 0 : 0), 0);
  let least = Infinity, most = 0;
  for (const h of hs) { least = Math.min(least, h.snowDepth); most = Math.max(most, h.snowDepth - least); }
  return most;
}
/** How hard it falls, mm/h: over an hour that the maps have rain in by its amount, so that the word goes with the mm beside it ("Drizzle"
    stood by 0.4 mm). Of 100 wet steps on 59 days of 2026 the radar had the word of the amount in 47 and that of the maps in 43, and one two
    steps harder or lighter in 5 against 10. Else the rate at that time. */
export const rateOf = (h) => (h.span > 0 && h.precip != null ? (h.precip > 0 ? h.amount ?? h.precip : 0) / h.span : h.precipRate ?? 0);
/** The same for the word: an hour that is wet by its chance has its amount alone to go by. */
export const rateSaid = (h) => (wetByChance(h) ? (amountOf(h) ?? 0) / (h.span || 0.25) : rateOf(h));
/** A wet spell by its hours: `usual`, what falls in most of it (the hour in the middle, by how hard it falls), and `peak`, its hardest
    hour (the first of them) where that is a step harder, else null. */
export function spellOf(hs) {
  const wet = hs.filter((h) => isWet(h.cond)).sort((a, b) => rateOf(a) - rateOf(b) || b.t - a.t), usual = wet[wet.length >> 1], peak = wet.at(-1);
  return { usual, peak: peak && bandOf(rateOf(peak)) > bandOf(rateOf(usual)) ? peak : null };
}
const sortOf = (cond) => (/snow|blizzard/i.test(cond) ? 'snow' : cond === 'sleet' || cond === 'mix' ? 'sleet' : cond === 'freezingRain' ? 'ice' : 'rain');
/** What a sentence calls a spell's hardest hour: "heaviest", or, where something else falls then than what the sentence began with (`named`),
    that: "Snow now, heaviest around 21:00" stood over 5 mm of rain (Aviemore, 28 Dec 2026). */
export const heaviestSaid = (h, named) => (sortOf(h.cond) === sortOf(named.cond) ? 'heaviest' : lower(condLabel(h.cond, h.isDay)));

/* AN HOUR AS IT IS NAMED (24 Dec 2026). The models give the rain that fell in the hour UP TO a time. Shown under that time it
   sat an hour late: the hourly strip's "14" had what falls from 13:00 to 14:00, while the rain card beside it (its columns named
   by their start) and an hour's own quarters had the hour that begins at 14:00. So everything that shows an hour by its name
   takes the rain, its chance and the weather of the step that begins there (`onward`); the temperature, the wind and the cloud are
   those at the time itself. */
export const beginsAt = (h) => h.t - (h.span > 0 ? h.span : 1) * 36e5;
export const onward = (h) => (h?.onward ? { ...h, ...h.onward } : h);
function giveOnward(list) {
  list.forEach((h, i) => {
    const n = list[i + 1];
    if (!n || !n.cond || !h.cond || beginsAt(n) > h.t) return;      // the last hour keeps its own
    h.onward = {
      span: n.span, precip: n.precip, amount: n.amount, amountSnow: n.amountSnow, precipRate: n.precipRate, snow: n.snow, snowRate: n.snowRate, hailRate: n.hailRate,
      pRain: n.pRain, snowCond: n.snowCond, kind: n.kind, likely: n.likely, to: n.t,
      cond: isWet(n.cond) ? n.cond : isWet(h.cond) ? drySky(h) : h.cond,
    };
  });
}

/* ── a place's forecast kept for a while and asked for ahead ─────────────────────────────────────
   A place opened again shows at once from what was last fetched (for up to 20 minutes, while the fresh
   one loads), and a suggestion the pointer rests on is fetched before it is clicked. */
const MEM = new Map();                                       // key -> { at, promise }
const CACHE_KEY = 'lw-forecast-cache-v2';
const placeKey = (p) => (Number.isFinite(p.lat) && Number.isFinite(p.lon) ? `${p.lat.toFixed(3)},${p.lon.toFixed(3)}` : `q:${(p.name || '').toLowerCase()}`);
function readStore() { try { return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}'); } catch { return {}; } }
function writeStore(key, body) {
  try {
    const all = readStore();
    all[key] = { at: Date.now(), body };
    const keys = Object.keys(all).sort((a, b) => all[b].at - all[a].at);
    for (const k of keys.slice(5)) delete all[k];            // the five places opened last
    localStorage.setItem(CACHE_KEY, JSON.stringify(all));
  } catch { /* storage full or blocked: only the cache is lost */ }
}
/** What was last fetched for a place, if it is under 20 minutes old. */
export function cachedLocation(p) {
  const hit = readStore()[placeKey(p)];
  return hit && Date.now() - hit.at < 20 * 60e3 ? hit.body : null;
}
/** What was last fetched for a place at any age, with when ({ body, at }): shown offline (Phase F). */
export function cachedLocationAny(p) {
  const hit = readStore()[placeKey(p)];
  return hit?.body?.location ? hit : null;
}
/** The place opened last on this device ({ name, lat, lon }), for the installed app's first screen. */
export function lastOpenedPlace() {
  const all = Object.values(readStore()).filter((x) => x?.body?.location);
  if (!all.length) return null;
  const { location: l } = all.sort((a, b) => b.at - a.at)[0].body;
  return { name: l.name, lat: l.lat, lon: l.lon };
}
/** Start fetching a place before it is picked (a suggestion hovered or focused). */
export function prefetchLocation(p) {
  const key = placeKey(p);
  const hit = MEM.get(key);
  if (hit && Date.now() - hit.at < 60e3) return;
  const promise = fetchLocation(p, undefined, true).catch(() => null);
  MEM.set(key, { at: Date.now(), promise });
  while (MEM.size > 12) MEM.delete(MEM.keys().next().value);
}

/* The observed hours at the place (9 Dec 2026): yesterday's and today's whole hours of the live analysis
   (server/locationWeather.js pastHoursAt), shaped like forecast hours so the charts draw them (dashed) and read
   them out. Their weather comes from what was seen: the radar's rain over the hour, the analysis' cloud,
   visibility and type (its weather code: 9 sleet, 10-12 snow, 13 thunder, 14 hail). */
function pastHours(list, lat, lon) {
  return (list || []).map((o) => {
    const rain = o.rain ?? 0, wx = o.wx == null ? null : Math.round(o.wx);
    const h = {
      t: o.t, obs: true, span: 1, day: ukDay(o.t), rainSaid: !!o.est,          // (its rain is the forecast's: the radar was down)
      t2: o.t2, td: o.td2, wind: o.wind, gust: o.gust, wdir: o.wdir, mslp: o.mslp, tcc: o.tcc, vis: o.vis,
      precip: rain, precipRate: rain,
      snowRate: wx >= 10 && wx <= 12 ? rain : wx === 9 ? rain * 0.6 : 0,
      snow: wx >= 10 && wx <= 12 ? rain : wx === 9 ? rain * 0.6 : 0,
      lightning: wx === 13 ? 1 : 0, hailRate: wx === 14 ? 0.1 : 0,
    };
    h.rh = h.t2 != null && h.td != null ? Math.min(100, 100 * Math.exp((17.625 * h.td) / (243.04 + h.td) - (17.625 * h.t2) / (243.04 + h.t2))) : null;
    h.feels = feelsLike(h.t2, h.td, h.wind);
    h.sun = sunElevation(o.t, lat, lon);
    h.isDay = h.sun > -0.833;
    h.cond = classify(h);
    h.windy = windyOf(h);
    h.kind = rain >= 0.05 ? kindOf(snowShareOf(h), h.t2, h.hailRate, rain) : null;
    return h;
  }).filter((h) => h.t2 != null);
}
/** Some hours of a day as a part of it (as partOfDay has them), from the day's own hours: what was observed, or a day with no outlook. */
export function partSeen(hours, from, to) {
  const hs = hours.filter((h) => h.t >= from && h.t <= to), fell = hs.filter((h) => h.span > 0 && h.t > from), v = (k) => hs.map((h) => h[k]).filter((x) => x != null), max = (l) => (l.length ? Math.max(...l) : null), min = (l) => (l.length ? Math.min(...l) : null);
  if (hs.filter((h) => h.t2 != null).length < 2) return null;
  const rain = fell.reduce((s, h) => s + (h.obs ? h.precip ?? 0 : amountOf(h) ?? 0), 0), wet = fell.filter((h) => isWet(h.cond)), most = wet.length && (rain >= 0.5 || wet.length >= 2) ? wet.reduce((a, b) => (RANK[b.cond] > RANK[a.cond] ? b : a)) : null;
  const strongest = hs.reduce((a, b) => ((b.wind ?? -1) > (a?.wind ?? -1) ? b : a), null), rh = v('rh'), pr = fell.filter((h) => h.pRain != null);
  return {
    from, to, hi: max(v('t2')), lo: min(v('t2')), cond: most ? most.cond : skyCond(hs), windy: hs.filter((h) => h.windy).length >= 2, rain, pRain: pr.length ? Math.round(chanceOver(pr.map((h) => ({ p: h.pRain, span: h.span })), 0)) : null,
    fallKind: most?.kind || null, snow: fell.reduce((s, h) => s + (snowIn(h) ?? 0), 0), cm: newLying(fell), wind: strongest?.wind ?? null, wdir: strongest?.wdir ?? null, gust: max(v('gust')), feelsLo: min(v('feels')), feelsHi: max(v('feels')), rh: rh.length ? rh.reduce((a, b) => a + b, 0) / rh.length : null, vis: min(v('vis')), thunder: null, frost: null,
  };
}
/* yesterday from its observed hours: its high and low, and the weather that mattered most in its daytime */
function pastDayOf(past, nowMs) {
  const day = ukDay(nowMs - 864e5);
  const hs = past.filter((h) => h.day === day);
  if (hs.length < 6) return null;
  const t = hs.map((h) => h.t2).filter((x) => x != null);
  const lit = hs.filter((h) => h.isDay);
  const pick = (lit.length ? lit : hs).reduce((a, b) => ((RANK[b.cond] ?? 0) > (RANK[a.cond] ?? 0) ? b : a));
  return { day, label: 'Yesterday', past: true, hi: Math.max(...t), lo: Math.min(...t), cond: pick.cond, windy: hs.some((h) => h.windy), hours: hs };
}
/* A DAY'S HIGH AND LOW (24 Dec 2026, the user: "it shows the low and high is 12C when the low is much lower, but
   sometimes the high is also wrong"): the highest and the lowest temperature between midnight and midnight, UK time, and
   when. Until then the high was the warmest of 06:00 to 18:00 and the low the coldest of the night AFTER, so a cold morning
   before a mild night was nobody's low (London on 24 December: 13 and 13, after a morning of 10), and a day at its warmest in
   the evening, as so often in winter, missed its high. They come from the very hours the page draws, so the strip, the
   day's chart and the numbers agree. Today: what was measured so far, and only the hours still to come from the forecast.

   `rangeOf(from, to)` -> { hi, lo, hiAt, loAt } or null. `seen` is the server's own highest and lowest since midnight
   (every quarter of an hour, so finer than the whole hours of `past`). */
export function rangeFinder({ hours, past = [], seen = null, now = null, nowMs = Date.now() }) {
  const measured = past.filter((h) => h.t2 != null && h.t <= nowMs);
  const had = new Set(measured.map((h) => Math.round(h.t / 36e5)));
  const midnight = atClock(ukDay(nowMs), 0);
  const allSeen = !!seen && seen.t2_max != null && (seen.analyses == null || seen.analyses >= 0.75 * ((nowMs - midnight) / 9e5));
  /* an hour gone counts as forecast only where nothing was measured */
  const list = hours.filter((h) => h.t > nowMs || !(had.has(Math.round(h.t / 36e5)) || (allSeen && h.t >= midnight)));
  return (from, to) => {
    let hi = null, lo = null;
    const take = (v, t) => {
      if (v == null || Number.isNaN(v)) return;
      if (!hi || v > hi.v) hi = { v, t };
      if (!lo || v < lo.v) lo = { v, t };
    };
    for (const h of measured) if (h.t >= from && h.t <= to) take(h.t2, h.t);
    if (seen && from <= midnight && to > nowMs) {
      const at = (v, pick) => { const hs = measured.filter((h) => h.t >= midnight); return hs.length ? hs.reduce((a, b) => (pick(b.t2, a.t2) ? b : a)).t : null; };
      if (seen.t2_max != null) take(seen.t2_max, at(seen.t2_max, (x, y) => x > y));
      if (seen.t2_min != null) take(seen.t2_min, at(seen.t2_min, (x, y) => x < y));
    }
    if (now?.t2 != null && nowMs >= from && nowMs <= to) take(now.t2, nowMs);
    for (const h of list) {
      if (h.t >= from && h.t <= to) take(h.t2, h.t);
      /* the Met Office Global's steps of three and six hours carry their own highest and lowest: the day's that holds
         the middle of the step */
      if (h.span > 1 && (h.tmax != null || h.tmin != null)) {
        const mid = h.t - (h.span * 36e5) / 2;
        if (mid >= from && mid < to) { take(h.tmax, mid); take(h.tmin, mid); }
      }
    }
    return hi ? { hi: hi.v, lo: lo.v, hiAt: hi.t, loAt: lo.t } : null;
  };
}
export const shape = (resp, nowMs = Date.now()) => inZone(resp.location.zone, () => shaped(resp, nowMs));
function shaped(resp, nowMs) {
  const { location: loc, forecast: fc, now: an, observed, nova } = resp;
  const { lat, lon } = loc;
  const V = fc.v;
  if (!fc.times.length) throw new Error('This forecast has no hours yet. Try again in a few minutes.');
  const at = (k, i) => (V[k] ? V[k][i] : null);
  const novaHours = (nova?.times || []).map((t, k) => ({ t, p: nova.p[k], s: nova.s?.[k] ?? 0, src: nova.src[k], nb: nova.nb_km[k] }));
  const novaAt = new Map(novaHours.map((h) => [h.t, h]));
  const left = leftOf(resp, nowMs);
  const hours = fc.times.map((t, i) => {
    const h = {
      t, i, day: ukDay(t), run: fc.src[i], span: fc.span[i],
      t2: at('t2', i), td: at('td2', i), rh: at('rh2', i), ground: at('tskin', i),
      wind: at('wind10', i), gust: at('gust10', i), wdir: at('wdir10', i), mslp: at('mslp', i),
      precipRate: at('precip_rate', i), precip: at('precip_step', i), snowRate: at('snow_rate', i), snow: at('snow_step', i),
      amount: at('precip_sum', i), amountSnow: at('snow_sum', i),
      hailRate: at('hail_rate', i), tcc: at('tcc', i), lcc: at('lcc', i), mcc: at('mcc', i), hcc: at('hcc', i),
      cloudBase: at('cloud_base', i), vis: at('vis', i), fog: at('fog', i), cape: at('cape_mu', i), lightning: at('lightning', i),
      frz: at('frz', i), snowLying: at('snow_swe', i), snowDepth: at('snow_depth', i), sw: at('sw_down', i),
      uvi: uvIndex(at('uv_down', i), fc.runs?.[fc.src[i]]?.model),
      pRain: left(t, fc.span[i], fc.p_rain[i]), pThunder: fc.p_thunder[i], nova: novaAt.get(t) ?? null, snowCond: at('snow_cond', i), mwuk: mwukHas(fc, t),
    };
    h.full = h.tcc != null && h.wind != null;
    h.feels = feelsLike(h.t2, h.td, h.wind);
    h.sun = sunElevation(t, lat, lon);
    h.isDay = h.sun > -0.833;
    h.cond = h.full ? classify(h) : null;
    if (h.full && wetByChance(h)) h.likely = true;
    h.windy = h.full && windyOf(h);
    h.kind = kindOf(snowShareOf(h), h.t2, h.hailRate, rateOf(h));
    return h;
  });
  /* a temperature-only hour borrows the look of the nearest full hour */
  const full = hours.filter((h) => h.full);
  const borrow = () => {
    for (const h of hours) {
      if (h.full) continue;
      let best = null;
      for (const f of full) if (!best || Math.abs(f.t - h.t) < Math.abs(best.t - h.t)) best = f;
      if (best) { h.cond = best.cond; h.windy = best.windy; }
    }
  };
  borrow();
  /* ...and its feels-like from the wind and dew point drawn between the full hours either side (past
     T+54 the UKV gives them every three hours, the temperature every hour): worked out as if calm, the
     feels-like line saw-toothed (-1.9 between hours of -3.9) */
  hours.forEach((h, i) => {
    if (h.full || h.t2 == null) return;
    let a = i - 1, b = i + 1;
    while (a >= 0 && !hours[a].full) a--;
    while (b < hours.length && !hours[b].full) b++;
    const A = hours[a], B = hours[b];
    if (!A && !B) return;
    const f = A && B ? (h.t - A.t) / (B.t - A.t) : 0;
    const mix = (k) => (A && B && A[k] != null && B[k] != null ? A[k] + (B[k] - A[k]) * f : (A || B)[k]);
    h.feels = feelsLike(h.t2, mix('td'), mix('wind'));
  });
  for (const h of hours) { h.freeze = freezeLevel(h.t2, h.frz); h.warmAloft = warmAloft(h.t2, h.frz); }

  const nowIdx = Math.max(0, hours.findIndex((h) => h.t >= nowMs - 30 * 60e3));
  const cur = hours[nowIdx] || hours[0];
  /* The hour we are in: `cur` is the nearest time, until half past the one before. What falls, how likely it is and its thunder are that hour's:
     where no radar sees the place, "now" had the rain of the hour that was over (28 Dec 2026). */
  const under = full.find((h) => h.t > nowMs && h.t - (h.span || 1) * 36e5 <= nowMs) || cur;
  const falls = Object.fromEntries(['span', 'precip', 'precipRate', 'amount', 'amountSnow', 'snow', 'snowRate', 'hailRate', 'pRain', 'pThunder', 'lightning', 'cape', 'mwuk'].map((k) => [k, under[k]]));
  const minutely = nextHour(resp.nowcast, under, nowMs);
  /* NOW: the 15-minute analysis where it has the field (it is UKV corrected by the latest
     station reports), the forecast hour otherwise; the radar, carried forward to this minute,
     decides whether it is raining and how hard */
  const radarRate = minutely?.mins[0]?.rate ?? an?.radar;
  const nowHour = {
    ...cur, ...falls,
    t2: an?.t2 ?? cur.t2, td: an?.td2 ?? cur.td, rh: an?.rh2 ?? cur.rh, wind: an?.wind10 ?? cur.wind,
    gust: an?.gust10 ?? cur.gust, wdir: an?.wdir10 ?? cur.wdir, mslp: an?.mslp ?? cur.mslp, tcc: an?.tcc ?? cur.tcc,
    /* the observed cloud has no layers: the forecast hour's would contradict it (an hour the UKV
       had cloudless read "Mostly clear" under the analysis' 64 %). Abroad it has them (server/worldNow.js). */
    ...(an?.tcc != null ? { lcc: an.lcc ?? null, mcc: an.mcc ?? null, hcc: an.hcc ?? null } : {}),
    /* the visibility the airports report now (the analysis, 4 Dec 2026), not the forecast hour's: the
       page read "Overcast" in fog at 350 m. With it the chance of fog now: 100 where an airport near by reports it, MWUK's own for the
       hour where only MWUK has it (server/locationWeather.js fogNow, 27 Dec 2026: Princetown read "Fog" with a chance of 32 in 100). */
    ...(an?.vis != null ? { vis: an.vis, fog: an.vis < 1 ? an.fog ?? 100 : null } : {}),
    ...(radarRate != null ? { precipRate: radarRate, span: 0, precip: null, amount: null, amountSnow: null } : {}),
    sun: sunElevation(nowMs, lat, lon), analysed: !!an, measured: radarRate != null, airports: an?.airports || null,
  };
  nowHour.isDay = nowHour.sun > -0.833;
  nowHour.feels = an?.feels ?? feelsLike(nowHour.t2, nowHour.td, nowHour.wind);
  /* what is falling now: the radar's type at this minute where it has one (the current-conditions
     analysis'), else the hour's own snow share, applied to the radar's rate */
  const kind0 = minutely?.mins[0]?.rate >= 0.1 ? minutely.mins[0].kind : null;
  if (radarRate != null) {
    const share = kind0 ? SNOW_IN[kind0] : resp.world && an?.snow != null ? an.snow : snowShareOf(under);
    nowHour.snowRate = radarRate * share;
    nowHour.snow = null;
  }
  nowHour.cond = classify(nowHour);
  nowHour.likely = wetByChance(nowHour) || undefined;          // (not the hour's, where the radar sees that it is dry)
  nowHour.windy = windyOf(nowHour);
  nowHour.kind = kind0 || kindOf(snowShareOf(nowHour), nowHour.t2, nowHour.hailRate, nowHour.precipRate ?? 0);
  nowHour.freeze = freezeLevel(nowHour.t2, cur.frz);
  nowHour.warmAloft = warmAloft(nowHour.t2, cur.frz);

  /* the days, Day and Night: the MWUK Mix, then the Met Office Global (outlookOf), from the UKV's own
     hours (for the UV), TCM NOVA, MWUK FROST and today so far */
  const novaModel = nova ? { ...nova, hours: novaHours } : null;
  let outlook = null;
  try { outlook = outlookOf(resp, { hours, nova: novaModel, frost: resp.frost || null, observed }, nowMs); } catch { outlook = null; }
  /* the hours a day is wet in by its chance alone (showLikeliest), in the hours' own list too */
  const likely = new Map((outlook?.steps || []).filter((s) => s.likely).map((s) => [s.t, s]));
  for (const h of full) if (likely.has(h.t) && !isWet(h.cond)) Object.assign(h, { cond: likely.get(h.t).cond, kind: likely.get(h.t).kind, likely: true });
  if (likely.size) borrow();
  /* The hours past the UKV's end (T+120): the outlook's own steps, three- and six-hourly from the Met
     Office Global, so the hourly strip and the detailed forecast reach the last day too (the user:
     "add Saturday"). Marked `ext`, with the model they came from. */
  const lastT = hours.length ? hours[hours.length - 1].t : 0;
  /* as far as the last day's night: the ensembles go on past the tenth day */
  const lastDay = outlook?.days.at(-1)?.day || null, extEnd = lastDay ? atClock(nextDay(lastDay), 6) : Infinity;
  const ext = (outlook?.steps || []).filter((x) => x.t > lastT && x.full && x.t <= extEnd).map((x) => ({
    ...x, i: -1, day: ukDay(x.t), run: null, ext: true, src: x.model, nova: novaAt.get(x.t) ?? null,
    pThunder: null, lightning: null, cloudBase: null, frz: null, freeze: null, warmAloft: null, snowLying: null,
  }));
  const allHours = [...hours, ...ext], allFull = [...full, ...ext];
  const past = pastHours(resp.past, lat, lon);
  giveOnward(allFull);
  giveOnward(past);
  /* every day's high and low, and its Day's and Night's, from these same hours */
  const rangeOf = rangeFinder({ hours: allHours, past, seen: observed, now: an?.t2 != null ? { t2: an.t2 } : null, nowMs });
  const dayRange = (day) => rangeOf(atClock(day, 0), atClock(nextDay(day), 0));
  for (const d of outlook?.days || []) {
    const r = dayRange(d.day);
    if (r) Object.assign(d, r);
    for (const p of [d.dayPart, d.nightPart]) {
      const q = p && rangeOf(p.start, p.to);
      if (q) Object.assign(p, q);
    }
  }

  /* days, by the place's clock */
  const today = ukDay(nowMs);
  const byDay = new Map();
  for (const h of allHours) {
    if (h.day < today) continue;
    if (!byDay.has(h.day)) byDay.set(h.day, []);
    byDay.get(h.day).push(h);
  }
  const days = [...byDay.entries()].map(([day, hs]) => {
    const isToday = day === today;
    const ahead = isToday ? hs.filter((h) => h.t >= nowMs - 60 * 60e3) : hs;
    const { hi = null, lo = null, hiAt = null, loAt = null } = dayRange(day) || {};
    const fullHs = hs.filter((h) => h.full);
    /* what falls in it, by the hours that each step covers: one that ends at midnight is the day's before (28 Dec 2026: with steps of three
       hours a day had the rain from 21:00 to 21:00), and of one that goes over midnight, in summer, each day has its part */
    const [d0, d1] = [atClock(day, 0), atClock(nextDay(day), 0)];
    const falls = allFull.map((h) => ({ h, part: h.span > 0 ? (Math.min(h.t, d1) - Math.max(h.t - h.span * 36e5, d0)) / (h.span * 36e5) : 0 })).filter((x) => x.part > 1e-6);
    const sum = (list, of) => list.reduce((s, { h, part }) => s + part * (of(h) ?? 0), 0);
    /* today: the radar's rain since midnight and the forecast for the hours still to come. The
       forecast's own total for the whole day counted the hours already gone as forecast, so a
       wet night under a dry morning still read as a rainy day. */
    const rainSoFar = isToday && observed?.precip_total != null ? observed.precip_total + past.reduce((s, h) => s + (h.rainSaid && h.day === today ? h.precip : 0), 0) : null;
    const toCome = rainSoFar != null ? falls.filter(({ h }) => h.t > nowMs) : falls;
    const rainAhead = rainSoFar != null ? sum(toCome, amountOf) : null;
    const rain = (rainSoFar ?? 0) + sum(toCome, amountOf);
    const snow = sum(falls, snowIn);
    const inHours = (rainSoFar ?? 0) + sum(toCome, (h) => h.precip);                // (what its wet hours have, for the day's symbol)
    const daylight = fullHs.filter((h) => h.isDay);
    const pool = (isToday ? ahead.filter((h) => h.full) : daylight.length ? daylight : fullHs);
    /* the day's weather: the most telling daytime hour once rain is worth a mention, else the cloud */
    let cond = 'cloudy';
    if (pool.length) {
      const wetHours = pool.filter((h) => isWet(h.cond));
      if (wetHours.length && (inHours >= 0.5 || wetHours.length >= 2)) cond = wetHours.reduce((a, b) => (RANK[b.cond] > RANK[a.cond] ? b : a)).cond;
      else {
        const dry = pool.filter((h) => !isWet(h.cond));
        const fogs = dry.filter((h) => h.cond === 'fog' && fogLikely([h])).length;
        const c = dry.reduce((s, h) => s + (h.tcc ?? 50), 0) / Math.max(1, dry.length);
        cond = fogs >= Math.max(2, dry.length / 2) ? 'fog' : c < 15 ? 'clear' : c < 38 ? 'mostlyClear' : c < 62 ? 'partly' : c < 82 ? 'mostlyCloudy' : c < 94 ? 'cloudy' : 'overcast';
        if (dry.filter((h) => h.cond === 'windy').length >= 2) cond = 'windy';
        else if (dry.filter((h) => h.cond === 'hot').length >= 2) cond = 'hot';
      }
    }
    const max = (k) => { const v = fullHs.map((h) => h[k]).filter((x) => x != null); return v.length ? Math.max(...v) : null; };
    const whole = (p) => (p == null ? null : Math.round(p));
    const strongest = fullHs.reduce((a, b) => ((b.wind ?? 0) > (a?.wind ?? -1) ? b : a), null);
    /* the day's thunderstorm risk: over its NOVA hours still to come (every hour of the day, the 3-hourly UKV hours too) */
    const dayNova = novaHours.filter((x) => ukDay(x.t) === day && x.t > nowMs - 30 * 60e3);
    const thunderPeak = thunderOver(dayNova, nova?.day);
    const windyHours = pool.filter((h) => h.windy).length;
    return {
      day, label: dayLabel(day, today), isToday, hi, lo, hiAt, loAt, cond, rain, rainSoFar, rainAhead, snow, windy: windyHours >= 2,
      pRain: whole(chanceOver(falls.filter(({ h }) => !isToday || h.t > nowMs).map(({ h, part }) => ({ p: part > 0.999 ? h.pRain : chanceIn(h.pRain, part), span: part * h.span })), (atClock(day, 12) - nowMs) / 864e5)), pThunder: max('pThunder'), thunderPeak, gust: max('gust'), wind: max('wind'), wdir: strongest?.wdir ?? null,
      uvi: max('uvi'), cape: max('cape'), sun: sunTimes(day, lat, lon), hours: hs,
      partial: hs.length && (hs[hs.length - 1].t - hs[0].t) < 18 * 36e5 && !isToday,
    };
  /* a day the forecast only touches (the last step at midnight) is no day to show */
  }).filter((d) => d.isToday || ((d.hours[d.hours.length - 1].t - d.hours[0].t) >= 6 * 36e5 && (!lastDay || d.day <= lastDay)));

  return {
    location: loc, hours: allHours, full: allFull, days, now: nowHour, nowIdx, observed, analysis: an, minutely,
    /* yesterday's observed day at the place (its high, for "colder than yesterday": Phase E) */
    yesterday: resp.yesterday || null,
    /* yesterday's and today's observed hours (dashed on the charts), and yesterday as a day the day view can
       step back to */
    past, pastDay: pastDayOf(past, nowMs),
    runs: fc.runs, cell: fc.cell, lat, lon, anchor: fc.anchor || null, outlook, world: !!resp.world, mwuk: !!fc.mwuk,
    /* every NOVA hour (not only the UKV's: hourly to the end of the Main Run) */
    nova: novaModel,
    /* the place's snow from MWUK FROST, MyWeatherUK's snow model (server/tcmFrost.js frostPoint) */
    frost: resp.frost || null,
    event: resp.event || null,                                 // the low Snow Watch follows, here (lib/location/event.js)
  };
}

/* ── the next hour, minute by minute (the radar nowcast) ────────────────────
   The server sends 90 minutes from when it was asked; the page re-derives every minute, so
   the hour shown always starts at this minute. Rain or snow from the hour's model snow share. */
/* rain bands, mm/h: light from 0.1, moderate from 1, heavy from 4 (as classify() words them) */
export const bandOf = (r) => (r == null || r < 0.1 ? 0 : r < 1 ? 1 : r < 4 ? 2 : 3);
/** The chance of rain (%) of a step: (its end, its hours, its own chance) => its own, but where the radar sees the place and we are in the
    step, that of what is left of it (28 Dec 2026): 100 while it rains, else the greatest of the radar's minutes until its end. A step's
    own counts what has fallen in it already: at ten to three "Now 90 %" would stand over a dry sky for the shower at five past two. (On
    36 days of 2026, for the last 30 to 45 minutes of an hour: where it says 45 % it rained in 41 of 100, 75 % in 70, 98 % in 96.) */
function leftOf({ nowcast: nc }, nowMs) {
  const start = Date.parse(nc?.start), from = Math.max(0, Math.floor((nowMs - start) / 60e3)), rate = nc?.rate || [];
  if (rate[from] == null || rate.length - from < 31) return (t, span, p) => p;             // (as nextHour: too old to say anything about the hour)
  return (t, span, p) => {
    if (p == null || t <= nowMs || t - (span || 1) * 36e5 > nowMs) return p;
    const left = nc.chance.slice(from, Math.max(from + 1, Math.ceil((t - start) / 60e3))).filter((c) => c != null);
    return rate[from] >= 0.1 ? 100 : left.length ? Math.max(...left) : p;
  };
}
function nextHour(nc, cur, nowMs) {
  if (!nc?.rate?.length) return null;
  const from = Math.max(0, Math.floor((nowMs - Date.parse(nc.start)) / 60e3));
  /* each minute's kind: the radar's type carried with the rain (server: 0 rain, 1 the sleet band, 2 snow, 3 ice); the hour's kind without one */
  const hourKind = (cur.precip ?? 0) > 0 || (cur.precipRate ?? 0) > 0 ? cur.kind : (cur.t2 ?? 9) <= 1 ? 'snow' : 'rain';
  const kindAt = (c) => (c == null ? hourKind : c === 0 ? 'rain' : c === 2 ? 'snow' : c === 3 ? 'ice' : 'sleet');
  const mins = [];
  for (let k = 0; k <= 90; k++) {
    const i = from + k;
    if (i >= nc.rate.length || nc.rate[i] == null) break;
    mins.push({ t: Date.parse(nc.start) + i * 60e3, rate: nc.rate[i], chance: nc.chance[i] ?? 0, kind: kindAt(nc.kind?.[i]) });
  }
  if (mins.length < 31) return null;                                // too stale to say anything about the hour
  /* the minutes after the hour shown are kept for the quarter hours (quartersOf) */
  const all = mins;
  const hour = all.slice(0, 61);
  const wetKinds = hour.filter((m) => m.rate >= 0.1).map((m) => m.kind);
  const main = wetKinds.length ? KIND_KEYS.reduce((a, b) => (wetKinds.filter((x) => x === b).length > wetKinds.filter((x) => x === a).length ? b : a)) : hourKind;
  return { mins: hour, all, kind: main, snow: ['snow', 'sleet'].includes(main), scan: Date.parse(nc.scan), motion: nc.motion };
}
export const wetMinute = (m) => m.rate >= 0.1 && m.chance >= 25;
/** One sentence for the next hour, e.g. "Heavy rain now, easing to rain in about 20 min and stopping in
    about 35 min." `nowLabel`: the hero's word for now when it is wet, so the two never disagree. */
const NOUN = { rain: 'rain', mix: 'rain and snow', sleet: 'sleet', snow: 'snow', ice: 'freezing rain' };
export function minutelyText(mm, nowLabel) {
  if (!mm) return '';
  const { mins } = mm;
  const noun = NOUN[mm.kind] || 'rain';
  const word = (b) => ['', `Light ${noun}`, noun.charAt(0).toUpperCase() + noun.slice(1), `Heavy ${noun}`][b];
  const inMin = (i) => `in about ${Math.max(1, Math.round(i))} min`;
  /* a change only counts once it lasts three minutes */
  const lasting = (i, test) => i + 3 <= mins.length && mins.slice(i, i + 3).every(test);
  const n = mins.length;
  const scan = (from) => {                                          // when it stops, and its heaviest minute before that
    let stop = -1, peak = from;
    for (let i = from + 1; i < n && stop < 0; i++) {
      if (lasting(i, (m) => !wetMinute(m))) stop = i;
      else if (mins[i].rate > mins[peak].rate) peak = i;
    }
    return { stop, peak };
  };
  /* the showers one after another within the hour: from the first one's start on, when the last of them stops (-1: not in this hour), and
     the heaviest minute of them all ("stopping in about 16 min" stood over a chart with a larger shower after it) */
  const showers = (from) => {
    const all = [];
    for (let a = from; a >= 0;) {
      const s = scan(a);
      all.push(s);
      a = -1;
      for (let i = s.stop + 1; s.stop > 0 && i < n && a < 0; i++) if (lasting(i, wetMinute)) a = i;
    }
    return { more: all.length > 1, stop: all[all.length - 1].stop, peak: all.reduce((p, s) => (mins[s.peak].rate > mins[p].rate ? s.peak : p), from) };
  };
  if (nowLabel || wetMinute(mins[0])) {
    const b0 = bandOf(mins[0].rate), all = showers(0);
    /* rain after the snow, or the other way round ("Snow now, on and off" stood over ten minutes of snow and then rain, Aviemore, 28 Dec 2026) */
    const other = mins.findIndex((_, i) => lasting(i, (m) => wetMinute(m) && m.kind !== mins[0].kind)), last = mins.findLast(wetMinute);
    if (other > 0 && last.kind !== mins[0].kind) {
      return `${nowLabel || word(b0)} now, turning to ${NOUN[mins[other].kind]} ${inMin(other)} and ${all.stop > 0 ? `stopping ${inMin(all.stop)}`
        : n > 55 ? 'carrying on for at least the next hour' : `carrying on for the next ${n - 1} min`}.`;
    }
    if (all.more) {
      return `${nowLabel || word(b0)} now, on and off${bandOf(mins[all.peak].rate) > Math.max(1, b0) ? `, heaviest ${inMin(all.peak)}`
        : all.stop > 0 ? `, stopping ${inMin(all.stop)}` : n > 55 ? ' for at least the next hour' : ` for the next ${n - 1} min`}.`;
    }
    const { stop, peak } = scan(0);
    let ease = -1;
    for (let i = 1; i < (stop < 0 ? n : stop) && ease < 0 && b0 > 1; i++) if (lasting(i, (m) => bandOf(m.rate) < b0)) ease = i;
    const mid = ease > 0 && (stop < 0 || stop - ease >= 5) ? `easing to ${lower(word(Math.max(1, bandOf(mins[ease].rate))))} ${inMin(ease)}`
      : bandOf(mins[peak].rate) > b0 ? `turning ${lower(word(bandOf(mins[peak].rate)))} ${inMin(peak)}` : '';
    const end = stop > 0 ? `stopping ${inMin(stop)}` : n > 55 ? 'carrying on for at least the next hour' : `carrying on for the next ${n - 1} min`;
    return `${nowLabel || word(b0)} now, ${mid ? `${mid} and ${end}` : end}.`;
  }
  let start = -1;
  for (let i = 1; i < n && start < 0; i++) if (lasting(i, wetMinute)) start = i;
  if (start < 0) return `No ${mm.snow ? 'snow' : 'rain'} expected in the next hour.`;
  const all = showers(start);
  if (mins.slice(start).some((m) => wetMinute(m) && m.kind !== mm.kind)) {         // more than one kind on the way
    const { stop } = scan(start);
    return `Precipitation starting ${inMin(start)}${all.more ? ', on and off' : stop > 0 ? `, stopping ${inMin(stop)}` : ''}: ${[...new Set(mins.slice(start).filter(wetMinute).map((m) => NOUN[m.kind]))].join(', then ')}.`;
  }
  const { stop, peak } = scan(start), first = Math.max(1, bandOf(mins[peak].rate));
  if (all.more) {
    return `${word(first)} starting ${inMin(start)}, on and off${bandOf(mins[all.peak].rate) > first ? `, heaviest ${inMin(all.peak)}`
      : all.stop > 0 ? `, stopping ${inMin(all.stop)}` : ' after that'}.`;
  }
  return `${word(first)} starting ${inMin(start)}${stop > 0 ? `, stopping ${inMin(stop)}` : ''}.`;
}

/* ── the quarter hours ─────────────────────────────────────────────────────────────────────────────
   Each of the next twelve hours opens into its quarters, 00, 15, 30 and 45. The model gives the hours:
   between them the temperature, wind, cloud and pressure are drawn straight from one hour to the next
   (the wind's direction through its components), and the precipitation falling in the hour (the next
   hour's amount, what falls in the hour up to it) is shared among its quarters by the model's rates at
   either end: what the maps have for whether they are wet, what the running total adds (amountOf) for their
   amounts and for how hard it falls, as for the hour (until 28 Dec 2026 a quarter said "Moderate" over 0 mm). While the radar carried forward reaches (the next hour and a half), each quarter's rain,
   its chance and what is falling are the radar's. Of the hour we are in, only the quarters still to
   begin are given. */
const QUARTER = 15 * 60e3;
const modeOf = (xs) => xs.reduce((a, b) => (xs.filter((x) => x === b).length > xs.filter((x) => x === a).length ? b : a), xs[0]);
const KIND_SHARE = { rain: 0, mix: 0.45, sleet: 0.45, snow: 1, ice: 0 };
export function quartersOf(model, h0, nowMs = Date.now()) {
  const list = model.full;
  const i = list.indexOf(h0);
  const h1 = list[i + 1];
  if (i < 0 || !h1 || h1.t - h0.t !== 36e5) return [];
  const lerp = (a, b, f) => (a == null ? b : b == null ? a : a + (b - a) * f);
  const amount = h1.span === 1 ? h1.precip : null, adds = h1.span === 1 ? h1.amount ?? null : null, likely = wetByChance(h1);
  const r0 = h0.precipRate ?? 0, r1 = h1.precipRate ?? 0;
  const mids = [0, 1, 2, 3].map((k) => Math.max(0, lerp(r0, r1, (k + 0.5) / 4)));
  const sum = mids.reduce((s, x) => s + x, 0);
  const share = snowShareOf(h1);
  const mins = model.minutely?.all || [];
  const uv = (h) => [-(h.wind ?? 0) * Math.sin((h.wdir ?? 0) * D), -(h.wind ?? 0) * Math.cos((h.wdir ?? 0) * D)];
  const [u0, v0] = uv(h0), [u1, v1] = uv(h1);
  const out = [];
  for (let k = 0; k < 4; k++) {
    const t = h0.t + k * QUARTER;
    if (t < nowMs) continue;                                       // begun already
    const f = k / 4, near = k < 2 ? h0 : h1;
    const part = sum > 0 ? mids[k] / sum : 0.25;
    const mm = amount == null ? mids[k] * 0.25 : amount * part;
    let rate = mm * 4, chance = h1.pRain, kind = null, radar = false;
    const seen = mins.filter((m) => m.t >= t && m.t < t + QUARTER);
    if (seen.length >= 14) {                                       // the radar reaches this quarter
      rate = seen.reduce((s, m) => s + m.rate, 0) / seen.length;
      chance = Math.max(...seen.map((m) => m.chance));
      const wet = seen.filter((m) => m.rate >= 0.1).map((m) => m.kind);
      kind = wet.length ? modeOf(wet) : null;
      radar = true;
    }
    const uu = lerp(u0, u1, f), vv = lerp(v0, v1, f);
    const q = {
      t, quarter: true, radar, span: 0, day: ukDay(t),
      t2: lerp(h0.t2, h1.t2, f), td: lerp(h0.td, h1.td, f), rh: lerp(h0.rh, h1.rh, f),
      wind: Math.hypot(uu, vv), gust: lerp(h0.gust, h1.gust, f), wdir: (((Math.atan2(-uu, -vv) / D) % 360) + 360) % 360,
      mslp: lerp(h0.mslp, h1.mslp, f), tcc: lerp(h0.tcc, h1.tcc, f), lcc: lerp(h0.lcc, h1.lcc, f), mcc: lerp(h0.mcc, h1.mcc, f),
      hcc: lerp(h0.hcc, h1.hcc, f), vis: lerp(h0.vis, h1.vis, f), fog: near.fog, cape: near.cape, lightning: near.lightning,
      precipRate: rate, precip: null, snowRate: rate * (kind ? KIND_SHARE[kind] : share), snow: null, hailRate: h1.hailRate,
      pRain: chance, pThunder: near.pThunder, nova: near.nova, snowCond: near.snowCond, mwuk: h1.mwuk, ...(likely && !radar ? { likely } : {}),
      ...(radar || adds == null ? {} : { span: 0.25, precip: mm, snow: mm * share, amount: adds * part, amountSnow: adds * part * share }),
    };
    q.feels = feelsLike(q.t2, q.td, q.wind);
    q.sun = sunElevation(t, model.lat, model.lon);
    q.isDay = q.sun > -0.833;
    q.cond = classify(q);
    q.windy = windyOf(q);
    q.kind = kind || kindOf(snowShareOf(q), q.t2, q.hailRate, rate);
    out.push(q);
  }
  return out;
}

/* ── the days: a Day (06:00-18:00) and a Night (18:00-06:00) for each ──────────────────────────────
   From the outlook (server/locationWeather.js outlookAt): MWUK for a week (since 26 Dec 2026, laid over the MWUK Mix of the
   UKV and ICON-EU and the Met Office Global, which give what it has not: server/mwukPlace.js; since 28 Dec 2026 over the
   Global for places in Europe too), as the hours are, so that a day and its hours tell one story; then ECMWF's ensembles. The temperatures (the day's high and
   low, the Day's high and the Night's low) are those of the hours the page draws: rangeFinder, above. Each part has its
   weather, its high or low, rain and its chance, what falls, wind and gusts, the snow from MWUK FROST, the
   thunderstorm risk from TCM NOVA, and (by day) the UV from the UKV. */
export const nextDay = (day) => new Date(Date.parse(`${day}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);
const SOURCE_NAMES = { consensus: 'MWUK', mix: 'MWUK SHORT', mo_global: 'Met Office Global', ukv: 'Met Office UKV', ECMWF: 'ECMWF, 50 forecasts' };
/* a moment MWUK's numbers are given for: its own steps, and the day past them in which its level fades out */
export const mwukHas = (fc, t) => !!fc.mwuk && t >= fc.mwuk.from && t <= fc.mwuk.to + 864e5;
export const sourceName = (m) => SOURCE_NAMES[m] || m;

/* THE DAYS PAST THE MET OFFICE GLOBAL'S END (25 Dec 2026, the user: "extend the location weather forecast to 10 days"): fifty
   forecasts of ECMWF's, of which the server gives the middle, the range most fall in and how many have rain (server/
   worldWeather.js). Rain there is counted over half a day at a time, its amount spread over it, so a step's own rate says
   little: the weather is wet once at least half of the forecasts have rain in that half-day, as much of it as the middle one
   has over all of it.
   The fifty can disagree on the air as much as on the rain: in Reykjavik the wet ones were mild and the dry ones cold, which
   read "Light rain" at -4°. Where the two do not go together it takes more of them to call it wet, and it is then either. */
const atOdds = (s) => s.t2 != null && (s.t2 <= 0 ? fallsAs(snowShareOf(s)) === 'rain' : s.t2 >= 5 && fallsAs(snowShareOf(s)) === 'snow');
export function likelyCond(s) {
  const broken = (s.tcc ?? 50) < 85, odd = atOdds(s);
  if ((s.pHalf ?? 0) >= (odd ? 65 : 50) && (s.precip ?? 0) > 0) {
    if (odd) return 'mix';
    const mm = (s.precip / s.span) * 12, as = fallsAs(snowShareOf(s));
    if (as === 'snow') return mm >= 8 ? 'heavySnow' : broken ? 'snowShowers' : 'snow';
    if (as === 'sleet') return 'sleet';
    return mm >= 12 ? (broken ? 'heavyShowers' : 'heavyRain') : broken ? 'showers' : mm >= 2 ? 'rain' : 'lightRain';
  }
  return drySky(s);
}
/** An hour's weather without what falls in it. */
export const drySky = (s) => classify({ ...s, precip: 0, precipRate: 0, snow: 0, snowRate: 0, hailRate: 0, pRain: 0 });

function skyCond(list) {
  const c = list.reduce((s, h) => s + (h.tcc ?? 50), 0) / Math.max(1, list.length);
  return c < 15 ? 'clear' : c < 38 ? 'mostlyClear' : c < 62 ? 'partly' : c < 82 ? 'mostlyCloudy' : c < 94 ? 'cloudy' : 'overcast';
}
/* MWUK FROST over a part: the highest chance of snow falling in its periods, and the snow expected to
   fall in it (the run's running total at its end less at its start) */
function frostOver(fr, from, to) {
  if (!fr?.steps?.length) return null;
  const run0 = Date.parse(fr.run);
  const ps = fr.steps.map((s) => ({ t: Date.parse(s.valid), chance: s.chance ?? 0, acc: s.acc_cm ?? 0, risk: s.risk ?? 0 }));
  const inside = ps.filter((p) => p.t > from && p.t <= to + 30 * 60e3);
  if (!inside.length || ps[ps.length - 1].t < to - 3 * 36e5) return null;
  const accAt = (t) => {
    if (t <= run0) return 0;
    let prev = { t: run0, acc: 0 };
    for (const p of ps) {
      if (p.t >= t) return prev.acc + (p.acc - prev.acc) * ((t - prev.t) / Math.max(1, p.t - prev.t));
      prev = p;
    }
    return prev.acc;
  };
  return { chance: Math.max(...inside.map((p) => p.chance)), cm: Math.max(0, accAt(to) - accAt(Math.max(from, run0))) };
}
function partOfDay(kind, from, to, ctx, start = from) {
  const { steps, base, nowMs } = ctx;
  const inst = steps.filter((s) => s.t >= from && s.t <= to);
  /* what falls: from the hour we are in, not the one just gone (at 14:58 "Drizzle, 80 %" stood over a dry evening for the hour to 14:00) */
  const amt = steps.filter((s) => s.t > Math.max(from, nowMs) && s.t <= to + 1);
  if (!amt.length && !inst.length) return null;
  const first = steps[0].t - (steps[0].span || 1) * 36e5, last = steps[steps.length - 1].t;
  const cover = (Math.min(to, last) - Math.max(from, first)) / (to - from);
  if (cover < 0.6) return null;
  const vals = (k) => inst.map((s) => s[k]).filter((v) => v != null);
  const max = (xs) => (xs.length ? Math.max(...xs) : null), min = (xs) => (xs.length ? Math.min(...xs) : null);
  const hi = max([...vals('t2'), ...amt.map((s) => s.tmax).filter((v) => v != null)]);
  const lo = min([...vals('t2'), ...amt.map((s) => s.tmin).filter((v) => v != null)]);
  const rain = amt.reduce((s, x) => s + (amountOf(x) ?? 0), 0);
  const snow = amt.reduce((s, x) => s + (snowIn(x) ?? 0), 0);
  const inHours = amt.reduce((s, x) => s + (x.precip ?? 0), 0);                    // (what its wet hours have, for the symbol)
  /* the chance of rain at any time of it: that of all its hours together (rainChance.js: more than the likeliest one's), and past two
     days ahead that over the half-day itself, in which ECMWF's forecasts have their say (server/worldWeather.js mixChances) */
  const long = to - from >= 9 * 36e5, halves = long ? amt.filter((s) => s.pHalf != null) : [];       // (an evening has its own hours' chance)
  const pAll = max([chanceOver(amt.filter((s) => !(long && s.pHalf != null)).map((s) => ({ p: s.pRain, span: s.span })), ((from + to) / 2 - nowMs) / 864e5),
    halves.length ? halves.reduce((s, x) => s + x.pHalf, 0) / halves.length : null].filter((v) => v != null)), pRain = pAll == null ? null : Math.round(pAll);
  const full = inst.filter((s) => s.cond);
  const wet = amt.filter((s) => s.cond && isWet(s.cond));
  const wetHours = wet.reduce((s, x) => s + (x.span || 1), 0);
  const kinds = amt.filter((s) => (s.amount != null ? s.amount > 0 : (s.precip ?? 0) >= 0.1));
  const byKind = {};
  for (const s of kinds) byKind[s.kind] = (byKind[s.kind] || 0) + amountOf(s);
  let fallKind = Object.keys(byKind).sort((a, b) => byKind[b] - byKind[a])[0] || null;
  /* Snow is what people look for. Where snow and sleet are the most of what falls, and snow falls for two hours or as 1 mm of water or more, the
     part is one of snow; and rain for the most part, but with a quarter or more of it as snow and an hour or more that has it, is rain and
     snow: "Rain" or "Sleet" alone leaves out what matters (Dunstable, 1 January 2027; 30 Dec 2026). */
  const white = wet.filter((s) => s.kind === 'snow'), whiteMm = byKind.snow || 0;
  if (fallKind === 'sleet' && (whiteMm >= 1 || white.reduce((s, x) => s + (x.span || 1), 0) >= 2) && whiteMm >= 0.2 * rain) fallKind = 'snow';
  const withSnow = fallKind === 'rain' && rain >= 0.5 && snow / rain >= 0.25 ? wet.filter((s) => FALLS[s.cond]) : [];
  if (withSnow.length) fallKind = 'mix';
  /* the part's weather: its most telling wet hour of what falls most (a night of sleet with an hour of
     snow said "Snow" over "0.7 mm, falling as sleet"), else the sky */
  let cond = full.length ? skyCond(full) : 'cloudy';
  const mostly = withSnow.length ? withSnow : wet.filter((s) => s.kind === fallKind);
  if (wet.length && (inHours >= 0.5 || wetHours >= 2)) cond = (mostly.length ? mostly : wet).reduce((a, b) => (RANK[b.cond] > RANK[a.cond] ? b : a)).cond;
  else if (full.filter((s) => s.cond === 'fog' && fogLikely([s])).length >= Math.max(1, full.length / 2)) cond = 'fog';
  else if (full.filter((s) => s.cond === 'windy').length >= 2) cond = 'windy';
  /* and so is whether it is wet: from a chance of 65 % on it is more likely than not a wet one, of two hours with rain or 0.5 mm (36 half-days
     in 100 have that chance and 37 are wet, 59 days of 2026 by the radar), and it says what falls, be it a single hour's ("Cloudy, 86 %"
     was no answer), or snow in the cold; past two days, where the one run has rain and few of the forecasts do, the sky. An even chance is
     enough where 1 mm or more is to fall ("Partly cloudy" stood beside 64 % and 1.4 mm): of the seventh day's wet half-days 67 in 100 are
     then told as wet, 59 without it, and as many of all are right (73; those same days). */
  if (!amt.some((s) => s.ens) && full.length) {
    const wetter = pRain >= 65 || (pRain >= 50 && rain >= 1);
    if (isWet(cond) && pRain < 45 && halves.length && halves.length === amt.length) cond = skyCond(full);
    else if (!isWet(cond) && wetter && wet.length) cond = wet.reduce((a, b) => (RANK[b.cond] > RANK[a.cond] ? b : a)).cond;
    else if (!isWet(cond) && wetter) {
      const cold = full.reduce((s, h) => s + h.t2, 0) / full.length <= 0.5, broken = full.reduce((s, h) => s + (h.tcc ?? 50), 0) / full.length < 85;
      cond = cold ? (broken ? 'snowShowers' : 'snow') : broken ? 'showers' : 'lightRain';
    }
  }
  if (withSnow.length && isWet(cond)) cond = 'mix';
  const strongest = inst.reduce((a, b) => ((b.wind ?? -1) > (a?.wind ?? -1) ? b : a), null);
  /* the UV from the UKV's own hours where they reach (the Mix has none), the Global's beyond */
  const uvH = (base.hours || []).filter((h) => h.t >= from && h.t <= to && h.uvi != null).map((h) => h.uvi);
  const uvi = kind === 'day' ? max(uvH.length ? uvH : vals('uvi')) : null;
  const rhs = vals('rh');
  const nova = stormHours(base, nowMs, to).filter((x) => x.t >= from);
  const thunder = thunderOver(nova, base.nova?.day);
  const sc = max(vals('snowCond'));
  return {
    kind, from, to, start, partial: cover < 0.95, hi, lo, cond, windy: inst.filter((s) => s.windy).length >= 2 || (strongest && windyOf(strongest)),
    rain, snow, cm: newLying(amt), pRain, fallKind, wind: strongest?.wind ?? null, wdir: strongest?.wdir ?? null, gust: max(vals('gust')),
    feelsLo: min(vals('feels')), feelsHi: max(vals('feels')), uvi, rh: rhs.length ? rhs.reduce((s, x) => s + x, 0) / rhs.length : null,
    rainTop: halves.length && halves.length === amt.length ? max(halves.map((s) => s.rainTop).filter((v) => v != null)) : null,
    vis: min(vals('vis')), snowCond: sc, thunder, frost: frostOver(base.frost, from, to),
    models: [...new Set([...inst, ...amt].map((s) => s.model).filter(Boolean))],
  };
}
/* what most of a day's rain and snow falls as: snow in either half is said, being what people look for */
const heaviestKind = (parts) => { const wet = parts.filter((p) => p.fallKind && p.rain >= 0.1); return wet.find((p) => p.fallKind === 'snow')?.fallKind ?? wet.sort((a, b) => b.rain - a.rain)[0]?.fallKind ?? null; };
/** The weather between two moments, as a part of a day has it ({ cond, hi, lo, pRain, gust… }); null where the forecast does not reach. */
export const weatherBetween = (model, from, to, nowMs = Date.now()) => (model.outlook?.steps?.length ? partOfDay('night', from, to, { steps: model.outlook.steps, base: model, nowMs }) : null);
/* A half-day can be wet by its chance alone, with no rain in any of its hours, mostly past two days ahead: "Showers, 73 %"
   stood over hours all dry, on 29 half-days of 132 (26 Dec 2026). No one of them is likelier wet than dry, the twelve together
   are. The likeliest of them then show what the half-day says, so that a day and its hours tell one story; what falls stays as it is. */
const FALLS = { snow: 'snow', snowShowers: 'snow', heavySnow: 'snow', sleet: 'sleet', mix: 'mix' };
function showLikeliest(steps, p) {
  if (!p || !isWet(p.cond)) return;
  const inside = steps.filter((s) => s.t > p.from && s.t <= p.to + 1 && s.full), top = Math.max(...inside.map((s) => s.pRain ?? 0));
  /* The ensembles' days have it the other way round: likelyCond makes every step of a wet half-day a wet one. With MWUK's own chance for
     each of them, those with little more than half of the likeliest's (17 % beside 34, 27 Dec 2026) show the sky; and a wet one with next
     to nothing falling in it is possible, not "Dry" under the word "Showers". */
  for (const s of inside) {
    if (!s.ens || !isWet(s.cond)) continue;
    if (s.ownRain && (s.pRain ?? 0) < 0.6 * top) s.cond = drySky(s);
    else if ((s.precip ?? 0) < 0.1) s.likely = true;
  }
  if (!inside.length || inside.some((s) => s.ens || isWet(s.cond))) return;
  for (const s of inside) if (top > 0 && (s.pRain ?? 0) >= 0.9 * top) Object.assign(s, { cond: p.cond, kind: FALLS[p.cond] || 'rain', likely: true });
}
const DAYS = 10;
/** Where a day's high and its low most likely fall ({ hi: [from, to], lo: [from, to], of: how many forecasts it is made from }), for a
    day that is mostly past the Global's end; else null. As wide as what came needed on eight days in ten (server/worldWeather.js settle). */
function likelyRange(steps, from, to) {
  const list = steps.filter((s) => s.ens && s.t - (s.span * 36e5) / 2 >= from && s.t - (s.span * 36e5) / 2 < to);
  if (list.reduce((s, x) => s + x.span, 0) < 15) return null;
  const top = (k) => Math.max(...list.map((s) => s[k] ?? -99)), low = (k) => Math.min(...list.map((s) => s[k] ?? 99));
  return { hi: [top('hiFrom'), top('hiTo')], lo: [low('loFrom'), low('loTo')], of: list[0].ens };
}
export function outlookOf(resp, base, nowMs = Date.now()) {
  const ol = resp.outlook;
  if (!ol?.times?.length) return null;
  const { lat, lon } = resp.location;
  const V = ol.v;
  const at = (k, i) => (V[k] ? V[k][i] ?? null : null);
  const left = leftOf(resp, nowMs);
  const steps = ol.times.map((t, i) => {
    const run = ol.runs[ol.src[i]] || {}, mwuk = run.model !== 'ECMWF' && mwukHas(ol, t);
    const s = {
      t, span: ol.span[i] || 1, mwuk, model: mwuk ? 'consensus' : run.model, t2: at('t2', i), tmax: at('tmax_step', i), tmin: at('tmin_step', i),
      td: at('td2', i), rh: at('rh2', i), ground: at('tskin', i), wind: at('wind10', i), gust: at('gust10', i), wdir: at('wdir10', i),
      mslp: at('mslp', i), precipRate: at('precip_rate', i), precip: at('precip_step', i), snowRate: at('snow_rate', i), snow: at('snow_step', i),
      amount: at('precip_sum', i), amountSnow: at('snow_sum', i),
      hailRate: at('hail_rate', i), tcc: at('tcc', i), lcc: at('lcc', i), mcc: at('mcc', i), hcc: at('hcc', i), vis: at('vis', i),
      fog: at('fog', i), uvi: uvIndex(at('uv_down', i), run.model), snowCond: at('snow_cond', i), snowDepth: at('snow_depth', i), pRain: left(t, ol.span[i], ol.p_rain?.[i] ?? null),
      sw: at('sw_down', i), cape: at('cape_mu', i), pHalf: at('p_rain12', i),
    };
    if (run.model === 'ECMWF') {
      Object.assign(s, { ens: run.members || 50, ownRain: t <= (ol.mwuk?.chanceTo ?? 0), rainTop: at('precip_hi', i),
        hiFrom: at('tmax_lo', i), hiTo: at('tmax_hi', i), loFrom: at('tmin_lo', i), loTo: at('tmin_hi', i) });
    }
    /* a field the Mix has no step amount for yet: its rate over the step */
    if (s.precip == null && s.precipRate != null) s.precip = s.precipRate * s.span;
    if (s.snow == null && s.precip != null) s.snow = s.precipRate ? s.precip * Math.min(1, (s.snowRate ?? 0) / s.precipRate) : 0;
    if (s.rh == null && s.t2 != null && s.td != null) s.rh = Math.min(100, 100 * Math.exp((17.625 * s.td) / (243.04 + s.td) - (17.625 * s.t2) / (243.04 + s.t2)));
    s.feels = feelsLike(s.t2, s.td, s.wind);
    s.sun = sunElevation(t, lat, lon);
    s.isDay = s.sun > -0.833;
    s.full = s.t2 != null && s.tcc != null;
    s.cond = s.full ? (s.ens ? likelyCond(s) : classify(s)) : null;
    if (s.full && wetByChance(s)) s.likely = true;
    s.windy = s.full && windyOf(s);
    s.kind = s.ens && atOdds(s) ? 'mix' : kindOf(snowShareOf(s), s.t2, s.hailRate, rateOf(s));
    return s;
  });
  const ctx = { steps, base, nowMs };
  const today = ukDay(nowMs), last = steps[steps.length - 1].t;
  const days = [];
  for (let day = today, n = 0; n < DAYS; day = nextDay(day), n++) {
    const d6 = atClock(day, 6), d18 = atClock(day, 18), n6 = atClock(nextDay(day), 6);
    if (d6 > last) break;
    const isToday = day === today;
    /* today's parts from now on (the hour we are in), the hours gone being observed */
    const dayPart = isToday && nowMs >= d18 ? null : partOfDay('day', isToday ? Math.max(d6, nowMs - 36e5) : d6, d18, ctx, d6);
    const nightPart = partOfDay('night', isToday ? Math.max(d18, nowMs - 36e5) : d18, n6, ctx, d18);
    if (!dayPart && !nightPart) continue;
    showLikeliest(steps, dayPart);
    showLikeliest(steps, nightPart);
    const fd = base.frost?.days?.find((x) => x.date === day) || null;
    const allNova = stormHours(base, nowMs, n6 - 1).filter((x) => x.t >= d6);
    const thunder = thunderOver(allNova, base.nova?.day);
    const parts = [dayPart, nightPart].filter(Boolean);
    days.push({
      day, isToday, label: dayLabel(day, today),
      date: new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }),
      dayPart, nightPart,
      hi: Math.max(...parts.map((p) => p.hi ?? -99)), lo: Math.min(...parts.map((p) => p.lo ?? 99)), hiAt: null, loAt: null,      // shape() puts the day's own here
      cond: (dayPart || nightPart).cond, windy: (dayPart || nightPart).windy,
      pRain: Math.round(chanceOver(parts.map((p) => ({ p: p.pRain ?? 0, span: 12 })), (d18 - nowMs) / 864e5)),
      rain: parts.reduce((s, p) => s + p.rain, 0), snow: parts.reduce((s, p) => s + p.snow, 0), cm: parts.reduce((s, p) => s + p.cm, 0), fallKind: heaviestKind(parts),
      frost: fd, thunder, sun: sunTimes(day, lat, lon), moon: moonPhase(d18 + 6 * 36e5),
      models: [...new Set(parts.flatMap((p) => p.models))],
      partial: parts.some((p) => p.partial) || (!nightPart && !isToday),
      likely: likelyRange(steps, atClock(day, 0), atClock(nextDay(day), 0)),
    });
  }
  return { days, steps, runs: ol.runs, anchor: ol.anchor || null };
}
/** A day's weather, high and low, as its card and its title give them: the outlook's Day part (its Night once the
    Day has gone), else the day's own from its hours (yesterday, or with no outlook). The heading over the day's
    graph read it from the hours alone, so "Overcast" could stand under a title saying "Rain". */
export function dayLead(model, d) {
  const od = model.outlook?.days?.find((x) => x.day === d.day), p = od ? od.dayPart || od.nightPart : d;
  return { cond: p.cond, windy: p.windy, isDay: od ? !!od.dayPart : true, hi: od?.hi ?? d.hi, lo: od?.lo ?? d.lo };
}

/* ── words ───────────────────────────────────────────────────────────────── */
/* When a time falls, as said from now: '' today, 'overnight', 'tomorrow morning', 'Sat'... */
function partOf(ms) {
  const label = dayLabel(ukDay(ms));
  if (label === 'Today') return '';
  if (label !== 'Tomorrow') return label;
  const h = hourOf(ms);
  return h < 6 ? 'overnight' : h < 12 ? 'tomorrow morning' : h < 18 ? 'tomorrow afternoon' : 'tomorrow evening';
}
const clock = (ms) => (hhmm(ms) === '00:00' ? 'midnight' : hhmm(ms));
const whenSaid = (ms) => (clock(ms) === 'midnight' || !partOf(ms) ? clock(ms) : `${clock(ms)} ${partOf(ms)}`);
/* "Drizzle from about 21:00, heaviest around midnight, clearing by 04:00 overnight": each time in
   turn, its part of the day said once, after the last time that shares it */
function sayTimes(bits) {
  return bits.map(([words, ms], i) => {
    const p = clock(ms) === 'midnight' ? '' : partOf(ms);
    const next = bits[i + 1] && partOf(bits[i + 1][1]);
    return `${words} ${clock(ms)}${p && p !== next ? ` ${p}` : ''}`;
  }).join(', ');
}
/** The rain the radar has on its way to a place that is dry now, where it arrives within the hour we are in: that hour as the radar has it,
    `begins` the time to five minutes; null without. The list of the hours starts at the next one, so its sentence had "Showers from about
    16:00" under the rain card's "Rain starting in about 14 min" (Inverness, 28 Dec 2026). */
const SNOW_IN = { rain: 0, mix: 0.45, sleet: 0.45, snow: 1, ice: 0 };
export function rainSoon(m) {
  const nowMs = Date.now(), end = nextHourFrom(nowMs), mins = m.minutely?.mins || [];
  if (isWet(m.now.cond)) return null;
  const i = mins.findIndex((x, k) => x.t < end && k + 3 <= mins.length && mins.slice(k, k + 3).every(wetMinute));        // three minutes running, as minutelyText counts it
  const h = i < 0 ? null : m.full.find((x) => x.t > nowMs && beginsAt(x) <= nowMs);
  if (!h) return null;
  const top = mins.filter((x, k) => k >= i && (k < i + 10 || x.t < end)).reduce((a, b) => (b.rate > a.rate ? b : a));
  const hour = { ...h, measured: true, likely: undefined, span: 0, precip: null, snow: null, amount: null, amountSnow: null, precipRate: top.rate, snowRate: top.rate * SNOW_IN[top.kind], kind: top.kind,
    begins: Math.max(Math.round(mins[i].t / 3e5), Math.ceil(nowMs / 3e5)) * 3e5 };
  return { ...hour, cond: classify(hour) };
}
/** The rain card's 12 hours in words. `hs`: its columns, the hour we are in first. With rain falling now, a later hour is only told of as the
    heaviest where it is heavier than now, and with none after it the words say so ("No rain in the next 12 hours." stood over a shower;
    "Heavy rain now, heaviest around 22:00" over a drizzle then). */
export function rainAheadText(m, hs) {
  const now = isWet(m.now.cond) ? `${condLabel(m.now.cond, true)} now` : null, soon = rainSoon(m), later = hs.slice(1).filter((h) => isWet(h.cond)), wet = soon ? [soon, ...later] : later;
  if (!wet.length) return now ? `${now}, then dry for the next 12 hours.` : 'No rain in the next 12 hours.';
  const first = wet[0], peak = wet.reduce((a, b) => (rateOf(b) > rateOf(a) ? b : a)), heavier = now ? rateOf(peak) > rateOf(m.now) : peak !== first;
  return `${now || `${condLabel(first.cond, first.isDay)} from about ${hhmm(first.begins ?? beginsAt(first))}`}${heavier ? `, ${heaviestSaid(peak, now ? m.now : first)} around ${hhmm(beginsAt(peak))}` : ''}.`;
}
const SUMMARY_H = 12;
/** One or two short sentences for the hourly card about the next 12 hours: the rain as it comes
    and goes (or the sky when it stays dry), then the one other thing most worth knowing in those
    hours (thunderstorms, strong gusts or frost). It used to cover 24 hours and dropped the day:
    "Drizzle likely from around 21:00, heaviest near 13:00. Gusts up to 47 mph." meant 13:00 and
    the gusts tomorrow afternoon. Every time it names now says which day it is on. */
/* a speed or an amount in the visitor's units, when the page passes its useUnits (U); else mph and mm */
const windSaid = (mph, U) => (U ? U.fmtWind(mph) : `${Math.round(mph)} mph`);
const rainSaid = (mm, U) => (U ? U.fmtRain(mm, mm >= 10 ? 0 : 1) : `${mm >= 10 ? Math.round(mm) : mm.toFixed(1)} mm`);

export function nextHoursText(m, U) {
  const nowMs = Date.now(), end = nowMs + SUMMARY_H * 36e5;
  const hs = m.full.filter((h) => h.t > nowMs && h.t <= end);
  if (!hs.length) return '';
  /* an hour's rain begins where the hour does (as on the rain card); the hour we are in is the radar's to speak for */
  const nextHour0 = nextHourFrom(nowMs), soon = rainSoon(m);
  if (soon) hs[0] = soon;
  const wet = hs.map((h) => isWet(h.cond));
  if (soon && soon.begins > nextHour0 - 15 * 60e3) wet[1] = true;       // from five to on: it goes on into the next hour
  const from = (h) => h.begins ?? Math.max(nextHour0, beginsAt(h));
  /* dry again: two dry hours in a row (or the last hour) */
  const dryFrom = (i) => { for (let k = i; k < hs.length; k++) if (!wet[k] && (k === hs.length - 1 || !wet[k + 1])) return k; return -1; };
  /* and wet again after that: "clearing by 19:00" alone read as the end of it, with more on the strip from 21:00 (Reykjavik, 27 Dec 2026) */
  const until = (k) => { const j = wet.indexOf(true, k); return [['clearing by', from(hs[k])], ...(j < 0 ? [] : [['then more from', from(hs[j])]])]; };
  let first;
  const how = howDry(chanceOver(hs.map((h) => ({ p: h.pRain, span: h.span }))), Math.max(...hs.map((h) => h.t2 ?? -99)));
  if (isWet(m.now.cond)) {
    const k = dryFrom(0), now = condLabel(m.now.cond, m.now.isDay), band = bandOf(rateOf(m.now));
    const spell = hs.slice(0, k < 0 ? hs.length : k), { usual, peak } = spellOf(spell), top = peak || usual;
    if (k >= 0) first = `${now}, ${sayTimes([...(top && bandOf(rateOf(top)) > band ? [[`${heaviestSaid(top, m.now)} around`, from(top)]] : []), ...until(k)])}.`;
    /* wet to the end of it: what falls in most of those hours, not what falls now ("Heavy rain for the next 12 hours" was one shower and
       3 mm in all of them, Fort William, 27 Dec 2026) */
    else if (band > bandOf(rateOf(top))) first = `${now} now, then ${lower(condLabel(usual.cond, usual.isDay))} for the next ${SUMMARY_H} hours.`;
    else first = `${condLabel(usual.cond, usual.isDay)} for the next ${SUMMARY_H} hours${peak ? `, ${sayTimes([[`${heaviestSaid(peak, usual)} around`, from(peak)]])}` : ''}.`;
  } else {
    const i0 = soon ? 0 : wet.findIndex((w, i) => w && hs[i].t > nextHour0);
    if (i0 >= 0) {
      const k = dryFrom(i0);
      const spell = hs.slice(i0, k < 0 ? hs.length : k);
      const peak = spell.reduce((a, b) => (rateOf(b) > rateOf(a) ? b : a));
      const start = spell[0];
      const bits = [[`${condLabel(start.cond, start.isDay)} from about`, from(start)]];
      if (peak !== start && bandOf(rateOf(peak)) > bandOf(rateOf(start))) bits.push([`${heaviestSaid(peak, start)} around`, from(peak)]);
      if (k >= 0) bits.push(...until(k));
      first = `${sayTimes(bits)}.`;
    } else {
      const c = hs.reduce((s, h) => s + (h.tcc ?? 50), 0) / hs.length;
      const night = hs.filter((h) => !h.isDay).length > hs.length / 2;
      const rest = /possible/.test(how) ? `, ${how}` : hs.filter((h) => h.cond === 'fog').length > 1 ? '' : c < 30 ? (night ? ' with clear skies' : ' with plenty of sunshine') : c > 85 ? ', staying cloudy' : c < 55 ? (night ? ' with clear spells' : ' with sunny spells') : '';
      first = how === 'dry' ? `Dry for the next ${SUMMARY_H} hours${rest}.` : how === 'rain likely' ? `Rain likely at some time in the next ${SUMMARY_H} hours.`
        : how === 'snow likely' ? `Snow likely at some time in the next ${SUMMARY_H} hours.` : `Mostly dry for the next ${SUMMARY_H} hours${rest}.`;
    }
  }
  /* one more thing, the most telling: thunderstorms (TCM NOVA), gusts, fog (two hours of it running), then frost */
  const storm = thunderOver(stormHours(m, nowMs, end), m.nova?.day);
  const gusty = hs.reduce((a, b) => ((b.gust ?? 0) > (a.gust ?? 0) ? b : a));
  const frost = hs.find((h) => (h.ground ?? 9) <= 0 || (h.t2 ?? 9) <= 0);
  const fog = hs.map((h) => h.cond === 'fog'), foggyNow = m.now.cond === 'fog';
  const clears = foggyNow ? hs.findIndex((h, i) => !inFog(h) && !inFog(hs[i + 1])) : -1;         // rain in it does not end it
  const comes = foggyNow ? -1 : hs.findIndex((h, i) => fog[i] && (fog[i + 1] || i === hs.length - 1));
  const maybe = foggyNow && !fogLikely([m.now, ...hs.slice(0, clears < 0 ? hs.length : clears).filter(inFog)]);
  let more = '';
  if (worthSaying(storm) && !first.startsWith('Thunder')) more = `${riskOfThunder(thunderRisk(storm))}, mainly around ${whenSaid(storm.t)}.`;
  else if ((gusty.gust ?? 0) >= 35) more = `Gusts up to ${windSaid(gusty.gust, U)} around ${whenSaid(gusty.t)}.`;
  else if (maybe) more = clears >= 0 ? `Fog patches possible until about ${whenSaid(hs[clears].t)}.` : 'Fog patches possible throughout.';
  else if (foggyNow) more = clears >= 0 ? `Fog clearing by about ${whenSaid(hs[clears].t)}.` : hs.every((h) => (h.t2 ?? 9) <= 0) ? 'Staying foggy and below freezing.' : 'Staying foggy.';
  else if (comes >= 0) more = `${(hs[comes].t2 ?? 9) <= 0 ? 'Freezing fog' : 'Fog'}${fogLikely(hs.filter((h, i) => fog[i])) ? '' : ' patches possible'} from about ${whenSaid(hs[comes].t)}.`;
  else if (hs.every((h) => (h.t2 ?? 9) <= 0)) more = hs.some((h) => h.t2 > -10) ? 'Staying below freezing.' : '';      // (in Siberia that is no news)
  else if ((hs[0].t2 ?? 9) <= 0) more = `Above freezing from about ${whenSaid(hs.find((h) => (h.t2 ?? -9) > 0)?.t ?? hs.at(-1).t)}.`;
  else if (frost) more = `${(frost.t2 ?? 9) <= 0 ? 'Freezing' : 'A ground frost'} by ${whenSaid(frost.t)}.`;
  return more ? `${first} ${more}` : first;
}

export function dayText(d, U) {
  const bits = [condLabel(d.cond, true, d.windy)];
  if (d.rainSoFar != null) {
    if (d.rainSoFar >= 0.2) bits.push(`${rainSaid(d.rainSoFar, U)} of rain so far`);
    if (d.rainAhead >= 0.2) bits.push(`${rainSaid(d.rainAhead, U)} more to come`);
  } else if (d.rain >= 0.2) bits.push(d.snow > d.rain / 2 ? `${rainSaid(d.rain, U)} of snow (water equivalent)` : `${rainSaid(d.rain, U)} of rain`);
  if ((d.gust ?? 0) >= 35) bits.push(`gusts ${windSaid(d.gust, U)}`);
  return bits.join(' · ');
}
