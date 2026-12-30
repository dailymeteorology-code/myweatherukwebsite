/* A day's high and low on the Location Weather page, and the hour its rain is shown under (24 Dec 2026).
   The user: "it shows the low and high is 12C when the low is much lower, but sometimes the high is also wrong". The day's low had been the
   coldest of the night after it and the high the warmest of 06:00 to 18:00; both are now those of midnight to midnight, UK time. The day in words and the days to plan for are here too (25 Dec 2026). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { hailSize } from '../src/lib/location/storm.js';
import { amountOf, newLying, bandOf, chanceOf, compareDays, dayText, howDry, quartersOf, rainAheadText, rateOf, shape, onward, nextHoursText, minutelyText, rainSoon, dayLead, isWet, likelyCond, classify, fogLikely, inFog, stormsAhead, wxWords } from '../src/lib/ukvLocation.js';
import { eventsAhead, fogSpells, nightSky, roadIce, snowSettle } from '../src/lib/location/situations.js';
import { writtenForecast, mattersToday } from '../src/lib/location/forecastText.js';
import { changeWords } from '../src/lib/location/storm.js';

const H = 36e5;
const series = (from, hours, f) => Array.from({ length: hours + 1 }, (_, i) => f(from + i * H, i));
/* a forecast every hour: t2(ms) and rain(ms) say the temperature at a time and what fell in the hour up to it */
function forecast(from, hours, t2, rain = () => 0) {
  const times = series(from, hours, (t) => t), of = (f) => times.map(f);
  return {
    times, src: times.map(() => 0), span: times.map((_, i) => (i ? 1 : 0)), p_rain: of((t) => (rain(t) > 0 ? 80 : 1)), p_thunder: of(() => 0),
    runs: [{ model: 'ukv', run: new Date(from).toISOString() }], cell: {},
    v: { t2: of(t2), td2: of((t) => t2(t) - 3), wind10: of(() => 8), gust10: of(() => 15), wdir10: of(() => 240), mslp: of(() => 1015),
      precip_rate: of(rain), precip_step: of(rain), snow_rate: of(() => 0), snow_step: of(() => 0), tcc: of(() => 90), vis: of(() => 20) },
  };
}
const place = { name: 'Here', lat: 51.5, lon: -0.1, country: 'GB' };
const answer = (more) => ({ location: place, now: null, nowcast: null, nova: null, frost: null, observed: null, past: [], yesterday: null, ...more });
const utc = (s) => Date.parse(`${s}:00Z`);

test('the next hour in words knows of every shower in it, not of the first alone', () => {
  /* minutes from now: the rate (mm/h) in each */
  const of = (...spells) => ({ kind: 'rain', mins: Array.from({ length: 61 }, (_, i) => {
    const s = spells.find(([a, b]) => i >= a && i < b);
    return { t: i * 60e3, rate: s ? s[2] : 0, chance: s ? 80 : 0, kind: s?.[3] || 'rain' };
  }) });
  assert.equal(minutelyText(of()), 'No rain expected in the next hour.');
  assert.equal(minutelyText(of([12, 16, 0.4])), 'Light rain starting in about 12 min, stopping in about 16 min.');
  assert.equal(minutelyText(of([12, 16, 0.4], [36, 50, 0.6])), 'Light rain starting in about 12 min, on and off, stopping in about 50 min.');
  assert.equal(minutelyText(of([12, 16, 0.4], [36, 50, 1.6])), 'Light rain starting in about 12 min, on and off, heaviest in about 36 min.');
  assert.equal(minutelyText(of([12, 16, 0.4], [40, 61, 0.6])), 'Light rain starting in about 12 min, on and off after that.');
  assert.equal(minutelyText(of([0, 8, 0.4])), 'Light rain now, stopping in about 8 min.');
  assert.equal(minutelyText(of([0, 8, 0.4], [20, 30, 0.5])), 'Light rain now, on and off, stopping in about 30 min.');
  assert.equal(minutelyText(of([0, 8, 0.4], [20, 30, 5])), 'Light rain now, on and off, heaviest in about 20 min.');
  assert.equal(minutelyText(of([0, 8, 0.4], [20, 61, 0.5]), 'Showers'), 'Showers now, on and off for at least the next hour.');
  assert.equal(minutelyText(of([0, 8, 0.4], [13, 14, 0.4])), 'Light rain now, stopping in about 8 min.');              // one wet minute is no shower
  assert.equal(minutelyText(of([5, 12, 0.4], [30, 45, 0.6, 'sleet'])), 'Precipitation starting in about 5 min, on and off: rain, then sleet.');
  /* a page left alone for a while knows less than an hour of it */
  const less = of([0, 8, 0.4], [20, 61, 0.5]);
  assert.equal(minutelyText({ ...less, mins: less.mins.slice(0, 41) }, 'Showers'), 'Showers now, on and off for the next 40 min.');
  /* snow that turns to rain within the hour (Aviemore, 28 Dec 2026) */
  const snowThen = (o) => ({ ...o, mins: o.mins.map((m, i) => ({ ...m, kind: i < 20 ? 'snow' : 'rain' })) });
  assert.equal(minutelyText(snowThen(of([0, 10, 0.4], [33, 61, 0.6])), 'Snow'), 'Snow now, turning to rain in about 33 min and carrying on for at least the next hour.');
  assert.equal(minutelyText(snowThen(of([0, 40, 0.4])), 'Snow'), 'Snow now, turning to rain in about 20 min and stopping in about 40 min.');
});

test('the 12 hours of the rain card in words: now, what comes after it, and only a heavier hour as the heaviest', () => {
  const nowMs = Math.floor(Date.now() / H) * H, at = (k, rate, cond) => ({ t: nowMs + (k + 1) * H, span: 1, precip: rate, precipRate: rate, cond: cond ?? (rate ? 'lightRain' : 'cloudy'), isDay: true });
  const hs = (rates) => Array.from({ length: 12 }, (_, k) => at(k, rates[k] ?? 0)), says = (now, rates) => rainAheadText({ now: { span: 0, precipRate: now, cond: now ? (now >= 4 ? 'heavyRain' : 'showers') : 'cloudy' }, full: [], minutely: null }, hs(rates));
  const clock = (k) => new Date(nowMs + k * H).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
  assert.equal(says(0, {}), 'No rain in the next 12 hours.');
  assert.equal(says(1, {}), 'Showers now, then dry for the next 12 hours.');
  assert.equal(says(6, { 5: 0.5 }), 'Heavy rain now.');
  assert.equal(says(1, { 5: 3 }), `Showers now, heaviest around ${clock(5)}.`);
  assert.equal(says(0, { 3: 0.4 }), `Light rain from about ${clock(3)}.`);
  assert.equal(says(0, { 3: 0.4, 6: 2 }), `Light rain from about ${clock(3)}, heaviest around ${clock(6)}.`);
  /* something else than now in its heaviest hour: that is named ("Snow now, heaviest around 21:00" was 5 mm of rain) */
  const now = { span: 0, precipRate: 0.1, cond: 'snow' }, rain = hs({}).map((h, k) => (k === 2 ? at(2, 5, 'heavyRain') : h)), snow = hs({}).map((h, k) => (k === 2 ? at(2, 3, 'heavySnow') : h));
  assert.equal(rainAheadText({ now, full: [], minutely: null }, rain), `Snow now, heavy rain around ${clock(2)}.`);
  assert.equal(rainAheadText({ now, full: [], minutely: null }, snow), `Snow now, heaviest around ${clock(2)}.`);
});

test('what changed since the last run never gives a day another number than the page', () => {
  const U = { temp: (c) => c, tempUnit: '°C', fmtRain: (mm) => `${Math.round(mm)} mm`, fmtWind: (v) => `${Math.round(v)} mph` };
  const from = Math.ceil(Date.now() / H) * H + 48 * H, day = new Date(from).toISOString().slice(0, 10), noon = Date.parse(`${day}T12:00:00Z`);
  const run = (t2, rain, more = {}) => Array.from({ length: 12 }, (_, i) => ({ t: noon + (i - 6) * H, t2: t2 - Math.abs(i - 6), precip: rain, snow: 0, gust: 20, span: 1, ...more }));
  const ch = (a, b) => ({ model: 'MWUK', cur: { run: '2026-12-26T15:00:00Z' }, prev: { run: '2026-12-26T12:00:00Z' }, now: a, before: b });
  const says = (c, page) => changeWords(c, U, page ? [{ day, ...page }] : []).items.map((s) => s.replace(/^[^:]+: /, ''));
  const c = ch(run(10, 1), run(7.4, 1));
  assert.equal(changeWords(c, U).model, 'MWUK');
  assert.deepEqual(says(c, { hi: 10.2, lo: 4, rainSoFar: null }), ['warmer, a high of 10°C, not 7°C']);
  assert.deepEqual(says(c, { hi: 12.6, lo: 4, rainSoFar: null }), ['milder at its coldest, 4°C, not 1°C']);   // it was 13 already
  assert.deepEqual(says(c, { hi: 12.6, lo: 1.2, rainSoFar: null }), []);                                  // and 1 this morning
  /* 12 mm to come and 3 fallen: the page's 15 */
  assert.deepEqual(says(ch(run(10, 1), run(10, 0.25)), { hi: 10, lo: 4, rainSoFar: 3 }), ['wetter, 15 mm of rain, not 6 mm']);
  /* the amounts the page adds up, where both runs have them; of two of which one has not, nothing is said */
  assert.deepEqual(says(ch(run(10, 0, { amount: 1 }), run(10, 0, { amount: 0.25 })), { hi: 10, lo: 4, rainSoFar: 3 }), ['wetter, 15 mm of rain, not 6 mm']);
  assert.deepEqual(says(ch(run(10, 0, { amount: 1 }), run(10, 0)), { hi: 10, lo: 4 }), []);
  /* a step of three hours with its own highest */
  assert.deepEqual(says(ch(run(10, 1, { span: 3, hi: 12 }), run(10, 1)), { hi: 12, lo: 4 }), ['warmer, a high of 12°C, not 10°C']);
});

test('a cold morning before a mild night is the day\'s low, and a warm evening its high', () => {
  /* 10 at dawn, 12 in the afternoon, 14 at 21:00, and no colder than 13 overnight */
  const pts = [[0, 11], [7, 10], [14, 12], [21, 14], [30, 13], [38, 13.5], [48, 9]];
  const day0 = utc('2026-12-26T00:00');
  const t2 = (t) => {
    const h = (t - day0) / H; let i = 0;
    while (i < pts.length - 2 && h > pts[i + 1][0]) i++;
    const [a, va] = pts[i], [b, vb] = pts[i + 1];
    return va + (vb - va) * Math.min(1, Math.max(0, (h - a) / (b - a)));
  };
  const fc = forecast(day0 - 24 * H, 72, t2);
  const m = shape(answer({ forecast: fc, outlook: { ...fc, runs: [{ model: 'mix' }] } }), day0 - 6 * H);
  const d = m.outlook.days.find((x) => x.day === '2026-12-26');
  assert.equal(d.hi, 14); assert.equal(d.lo, 10);
  assert.equal(new Date(d.hiAt).getUTCHours(), 21); assert.equal(new Date(d.loAt).getUTCHours(), 7);
  assert.equal(d.dayPart.hi.toFixed(2), '13.14');                     // 18:00, the end of the Day
  assert.equal(d.nightPart.lo, 13);                                   // the night after, on its own panel
  const u = m.days.find((x) => x.day === '2026-12-26');
  assert.deepEqual([u.hi, u.lo], [d.hi, d.lo]);                       // the same wherever the day is shown
});

test('today is what was measured so far and only the hours still to come from the forecast', () => {
  const day0 = utc('2026-12-24T00:00'), now = utc('2026-12-24T11:20');
  /* the forecast had this morning at 3, the thermometers never under 9.6 */
  const fc = forecast(day0, 60, (t) => (t < now ? 3 : 12));
  const past = series(day0, 11, (t, i) => ({ t, t2: 10 + (i === 5 ? -0.3 : 0), td2: 8, wind: 5, gust: 9, wdir: 200, mslp: 1015, tcc: 90, vis: 15, wx: 3, rain: 0 }));
  const seen = { day: '2026-12-24', analyses: 45, expected: 96, t2_max: 12.6, t2_min: 9.6 };
  const m = shape(answer({ forecast: fc, outlook: { ...fc, runs: [{ model: 'mix' }] }, past, observed: seen, now: { t2: 11.5 } }), now);
  const d = m.outlook.days[0];
  assert.equal(d.isToday, true);
  assert.deepEqual([d.hi, d.lo], [12.6, 9.6]);
  assert.equal(new Date(d.loAt).getUTCHours(), 5);
  assert.equal(d.dayPart.hi, 12);                                     // the Day from 06:00: no hotter than the forecast's 12
  /* nothing measured at all: the forecast's own hours have to do */
  const blind = shape(answer({ forecast: fc, outlook: { ...fc, runs: [{ model: 'mix' }] } }), now);
  assert.deepEqual([blind.outlook.days[0].hi, blind.outlook.days[0].lo], [12, 3]);
});

test('the clocks: a day begins and ends at midnight in the UK, 23 and 25 hours long at the changes', () => {
  /* the warmest hour is 23:00 UTC, which is midnight in summer time: the next day's */
  const at = utc('2026-07-10T23:00');
  const fc = forecast(utc('2026-07-10T00:00'), 72, (t) => (t === at ? 30 : 18));
  const m = shape(answer({ forecast: fc, outlook: { ...fc, runs: [{ model: 'mix' }] } }), utc('2026-07-10T05:00'));
  const hi = Object.fromEntries(m.days.map((d) => [d.day, d.hi]));
  assert.equal(hi['2026-07-11'], 30);
  const t2 = (t) => 10 + Math.abs(t - utc('2026-10-25T12:00')) / H / 10;
  const long = shape(answer({ forecast: forecast(utc('2026-10-24T12:00'), 60, t2) }), utc('2026-10-24T13:00'));
  const d = long.days.find((x) => x.day === '2026-10-25');            // 00:00 BST to midnight GMT: 25 hours
  assert.equal(d.hi.toFixed(1), '11.3'); assert.equal(new Date(d.hiAt).toISOString(), '2026-10-24T23:00:00.000Z');
});

test('a six-hour step of the Met Office Global gives its own highest and lowest to the day it lies in', () => {
  const start = utc('2026-12-24T00:00');
  const times = Array.from({ length: 20 }, (_, i) => start + (i + 1) * 6 * H);
  const flat = (v) => times.map(() => v);
  const ol = { times, src: flat(0), span: flat(6), p_rain: flat(10), runs: [{ model: 'mo_global' }],
    v: { t2: flat(8), td2: flat(5), wind10: flat(8), gust10: flat(15), wdir10: flat(200), mslp: flat(1010), tcc: flat(90), precip_rate: flat(0), precip_step: flat(0), snow_rate: flat(0), snow_step: flat(0), vis: flat(20),
      tmax_step: times.map((t) => (t === utc('2026-12-28T00:00') ? 11 : 8.5)), tmin_step: times.map((t) => (t === utc('2026-12-28T06:00') ? 2 : 7.5)) } };
  const m = shape(answer({ forecast: forecast(start, 30, () => 8), outlook: ol }), start + H);
  const of = (day) => { const d = m.outlook.days.find((x) => x.day === day); return [d.hi, d.lo]; };
  assert.deepEqual(of('2026-12-27'), [11, 7.5]);                      // 18:00 to midnight on the 27th
  assert.deepEqual(of('2026-12-28'), [8.5, 2]);                       // midnight to 06:00 on the 28th
});

test('an hour\'s rain is shown under the hour it falls in', (t) => {
  const now = utc('2026-12-24T11:20'), h12 = utc('2026-12-24T12:00');
  t.mock.timers.enable({ apis: ['Date'], now });
  /* rain in the hours up to 15:00 and 16:00, heavier in the second: it falls from 14:00 to 16:00 */
  const fc = forecast(utc('2026-12-24T06:00'), 48, () => 9, (x) => (x === h12 + 3 * H ? 0.8 : x === h12 + 4 * H ? 2.4 : 0));
  const m = shape(answer({ forecast: fc, now: { t2: 9, tcc: 90, vis: 20 } }), now);
  const at = (k) => onward(m.full.find((h) => h.t === h12 + k * H));
  assert.equal(at(1).precip, 0); assert.equal(at(2).precip, 0.8); assert.equal(at(3).precip, 2.4); assert.equal(at(4).precip, 0);
  assert.deepEqual([at(1), at(2), at(3), at(4)].map((h) => h.cond), ['cloudy', 'lightRain', 'rain', 'cloudy']);
  assert.equal(at(2).pRain, 80); assert.equal(at(4).pRain, 1);
  assert.equal(nextHoursText(m), 'Light rain from about 14:00, heaviest around 15:00, clearing by 16:00.');
});

test('rain that comes again is said to, not only to clear', (t) => {
  /* Reykjavik, 27 Dec 2026: "Rain and snow from about 18:00, clearing by 19:00." over a strip with more of it from 21:00 */
  const now = utc('2026-12-27T17:51');
  t.mock.timers.enable({ apis: ['Date'], now });
  const says = (...wet) => {
    const fc = forecast(utc('2026-12-27T00:00'), 72, () => 6, (x) => (wet.some(([a, b, r = 0.3]) => x > utc(a) && x <= utc(b)) ? wet.find(([a, b]) => x > utc(a) && x <= utc(b))[2] ?? 0.3 : 0));
    return nextHoursText(shape(answer({ forecast: fc, outlook: { ...fc, runs: [{ model: 'mix' }] } }), now));
  };
  const first = ['2026-12-27T18:00', '2026-12-27T19:00'];
  assert.equal(says(first), 'Light rain from about 18:00, clearing by 19:00.');
  assert.equal(says(first, ['2026-12-27T21:00', '2026-12-28T04:00']), 'Light rain from about 18:00, clearing by 19:00, then more from 21:00.');
  assert.equal(says(first, ['2026-12-28T03:00', '2026-12-28T04:00']), 'Light rain from about 18:00, clearing by 19:00, then more from 03:00 overnight.');
  /* an hour's gap is no clearing, and what comes after the twelve hours is not spoken of */
  assert.equal(says(first, ['2026-12-27T20:00', '2026-12-27T21:00']), 'Light rain from about 18:00, clearing by 21:00.');
  assert.equal(says(first, ['2026-12-28T06:00', '2026-12-28T09:00']), 'Light rain from about 18:00, clearing by 19:00.');
  /* raining now */
  assert.equal(says(['2026-12-27T12:00', '2026-12-27T19:00'], ['2026-12-27T22:00', '2026-12-27T23:00']), 'Light rain, clearing by 19:00, then more from 22:00.');
});

test('a hot day in words: one "and"', () => {
  const U = { temp: (c) => c, tempUnit: '°C', fmtRain: (mm) => `${mm} mm`, fmtWind: (v) => `${v} mph` };
  const from = utc('2026-07-20T00:00'), fc = forecast(from, 72, (x) => 24 + 9 * Math.sin(((x - utc('2026-07-20T09:00')) / (12 * H)) * Math.PI));
  fc.v.tcc = fc.v.tcc.map(() => 3);
  const m = shape(answer({ forecast: fc, outlook: { ...fc, runs: [{ model: 'mix' }] } }), from + 6 * H), real = Date.now;
  Date.now = () => from + 6 * H;
  try { assert.match(writtenForecast(m, U).find((p) => p.key === 'tomorrow').text, /^Hot, sunny and dry\. Highs of 33°C\./); } finally { Date.now = real; }
});

test('storms are spoken of where they are forecast, not for the fuel alone', () => {
  const now = utc('2026-12-27T18:10'), at = (h, x) => ({ t: utc('2026-12-27T18:00') + h * H, cond: 'clear', cape: 1700, pThunder: null, ...x });
  const calm = Array.from({ length: 48 }, (_, h) => at(h)), storm = calm.map((x, h) => (h === 9 ? { ...x, cond: 'thunder' } : x));
  assert.equal(stormsAhead({ full: calm }, now).any, false, 'fuel, and no storm in the forecast');
  assert.deepEqual(stormsAhead({ full: storm }, now), { risk: null, any: true, at: utc('2026-12-28T03:00') });
  assert.equal(stormsAhead({ full: calm.map((x, h) => (h === 30 ? { ...x, cond: 'thunder' } : x)) }, now).any, false, 'past the next 24 hours');
  /* where TCM NOVA reaches, its risk decides, whatever else the forecast has */
  const nova = (p) => ({ hours: calm.map((x) => ({ t: x.t, p, s: 0 })), day: null });
  assert.equal(stormsAhead({ full: storm, nova: nova(1) }, now).any, false);
  const some = stormsAhead({ full: calm, nova: nova(8) }, now);
  assert.equal(some.any, true); assert.equal(some.risk.p, 8);
});

test('hail: none large without wind shear, and none to speak of where it melts on the way down', () => {
  assert.equal(hailSize(3251, 16, null, 28), null, 'Singapore');
  assert.equal(hailSize(2500, 20, 3000), 'Hail 0.4 to 0.8 inches', 'much energy, no shear');
  assert.equal(hailSize(1200, 60, 3000), 'Large hail, 0.8 to 1.6 inches, possible');
  assert.equal(hailSize(2200, 90, 3000), 'Very large hail, over 1.6 inches, possible', 'supercells');
  assert.equal(hailSize(2200, 90, 3900), 'Large hail, 0.8 to 1.6 inches, possible', 'supercells in hot air');
  assert.equal(hailSize(300, 30, 1500), 'Small hail, under 0.4 inches', 'a cold April shower');
  assert.equal(hailSize(300, 30, 3800), null, 'a warm one');
  assert.equal(hailSize(100, 30, 1500), null);
});

test('abroad, thunder that comes after a start with showers is said, once', () => {
  const U = { temp: (c) => c, tempUnit: '°C', fmtRain: (mm) => `${mm} mm`, fmtWind: (v) => `${v} mph` };
  const from = utc('2026-07-20T00:00'), T = utc('2026-07-21T00:00');
  const words = (thunderFrom) => {
    const fc = forecast(from, 72, () => 28, (t) => (t > T + 9 * H && t <= T + 15 * H ? 1.5 : 0));
    fc.v.tcc = fc.v.tcc.map(() => 60);
    fc.v.cape_mu = fc.times.map((t) => (t > T + thunderFrom * H && t <= T + 15 * H ? 2000 : 0));
    const m = shape(answer({ world: true, forecast: fc, outlook: { ...fc, runs: [{ model: 'mo_global' }] } }), from + 6 * H), real = Date.now;
    Date.now = () => from + 6 * H;
    try { return writtenForecast(m, U).find((p) => p.key === 'tomorrow').text; } finally { Date.now = real; }
  };
  const late = words(12), early = words(8);
  assert.match(late, /howers|ain/); assert.match(late, /Thunderstorms possible around \d\d:\d\d\./, late);
  assert.equal((early.match(/hunder/g) || []).length, 1, early);
});

test('the words go with the chance of rain beside them, and with the cold', () => {
  const U = { temp: (c) => c, tempUnit: '°C', fmtRain: (mm) => `${mm} mm`, fmtWind: (v) => `${v} mph` };
  const from = utc('2026-01-20T00:00');
  const page = (p, t2, get, now = from + 6 * H) => {
    const fc = forecast(from, 72, t2);
    fc.p_rain = fc.times.map((t) => (typeof p === 'function' ? p((t / H) % 24) : p));
    const m = shape(answer({ forecast: fc, outlook: { ...fc, runs: [{ model: 'mix' }] } }), now), real = Date.now;
    Date.now = () => now;
    try { return get(m); } finally { Date.now = real; }
  };
  const said = (p, t2 = () => 8) => page(p, t2, (m) => [nextHoursText(m, U), writtenForecast(m, U).find((x) => x.key === 'tomorrow').text, Math.round(m.outlook.days[1].dayPart.pRain)]);
  for (const [p, first, words] of [[1, /^Dry for the next 12 hours, staying cloudy\./, /^Cloudy and dry\./], [6, /^Mostly dry for the next 12 hours, staying cloudy\./, /^Cloudy and mostly dry\./],
    [11, /^Mostly dry for the next 12 hours, rain possible\./, /^Cloudy, rain possible\./]]) {
    const [a, b, chance] = said(p);
    assert.match(a, first, `${chance} %`); assert.match(b, words, `${chance} %`);
    assert.equal(/and dry/.test(b), chance < 25); assert.equal(/possible/.test(b), chance >= 45);
  }
  assert.deepEqual([24, 25, 45, 69, 70, 99].map((c) => howDry(c, 8)), ['dry', 'mostly dry', 'rain possible', 'rain possible', 'rain likely', 'rain likely']);
  assert.equal(howDry(80, 0), 'snow likely');
  /* an afternoon and an evening, neither of them wet by itself, but the twelve hours of both most likely are */
  assert.match(page((h) => (h >= 12 ? 18 : 0), () => 8, (m) => nextHoursText(m, U), from + 12 * H), /^Rain likely at some time in the next 12 hours\./);
  assert.match(said(11, () => -2)[1], /^Cloudy, snow possible\. Highs of -2°C[^.]*\. Staying below freezing\./);
  const siberia = said(1, () => -40);
  assert.match(siberia[1], /^Cloudy and dry\. Highs of -40°C/); assert.doesNotMatch(siberia[1], /frosty start|Staying/);
  assert.match(said(1, (t) => ((t / H) % 24 < 8 ? -3 : 5))[1], /^A frosty start, then cloudy and dry\./, 'one that thaws');
  assert.equal(chanceOf(-20), 'chance of snow'); assert.equal(chanceOf(0), 'chance of rain'); assert.equal(howDry(null), 'dry');
});

test('heavy snow cuts the view, and is not told as fog', () => {
  const t0 = utc('2026-12-28T06:00'), hour = (h, x) => ({ t: t0 + h * H, span: 1, vis: 12, fog: 3, kind: 'rain', precip: 0, ...x });
  const night = (x) => ({ now: null, full: Array.from({ length: 24 }, (_, h) => hour(h, h >= 3 && h <= 9 ? { vis: 0.04, fog: 98, ...x } : {})) });
  assert.equal(fogSpells(night({ kind: 'snow', precip: 3 }), t0), null);
  assert.equal(fogSpells(night({ kind: 'snow', precip: 0.1 }), t0).spells[0].level, 2, 'a flake or two in fog');
  assert.equal(fogSpells(night({}), t0).spells[0].level, 2);
});

test('places side by side: "Today" only where it is the same day at each of them', () => {
  const of = (...days) => ({ outlook: { days: days.map(([day, label]) => ({ day, label })) } });
  const here = of(['2026-12-27', 'Today'], ['2026-12-28', 'Tomorrow'], ['2026-12-29', 'Tue']), tokyo = of(['2026-12-28', 'Today'], ['2026-12-29', 'Tomorrow'], ['2026-12-30', 'Wed']);
  assert.deepEqual(compareDays([here, null, here]).map((d) => d.label), ['Today', 'Tomorrow', 'Tue']);
  assert.deepEqual(compareDays([tokyo, here]), [{ day: '2026-12-27', label: 'Sun' }, { day: '2026-12-28', label: 'Mon' }, { day: '2026-12-29', label: 'Tue' }, { day: '2026-12-30', label: 'Wed' }]);
  assert.equal(compareDays([tokyo, here], 2).length, 2);
  assert.deepEqual(compareDays([null, { outlook: null }]), []);
});

test('fog that is there already is not told as still to come', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: utc('2026-12-26T21:46') });
  const U = { temp: (c) => c, tempUnit: '°C', fmtRain: (mm) => `${Math.round(mm)} mm`, fmtWind: (v) => `${Math.round(v)} mph` };
  const at = (vis, t2 = () => 2) => {
    const fc = forecast(utc('2026-12-26T00:00'), 72, t2);
    fc.v.vis = fc.times.map(vis);
    return shape(answer({ forecast: fc, outlook: { ...fc, runs: [{ model: 'mix' }] } }), Date.now());
  };
  const says = (m) => [nextHoursText(m), writtenForecast(m, U).find((p) => p.key === 'tonight').text, mattersToday(m, [], U).find((x) => x.kind === 'fog')?.sub];
  const three = utc('2026-12-27T03:00');
  assert.deepEqual(says(at(() => 0.1)), ['Dry for the next 12 hours. Staying foggy.', 'Foggy and dry. Lows of 2°C. Dense fog for the rest of the night.', 'now']);
  assert.deepEqual(says(at((x) => (x < three ? 0.5 : 9))), ['Dry for the next 12 hours. Fog clearing by about 03:00 overnight.', 'Foggy and dry. Lows of 2°C. Fog at first, clearing by 03:00.', 'now']);
  assert.deepEqual(says(at((x) => (x < three ? 9 : 0.1))), ['Dry for the next 12 hours. Fog from about 03:00 overnight.', 'Cloudy and dry. Lows of 2°C. Dense fog forming by 03:00.', 'from 03:00']);
  /* an hour of rain in the fog does not end it (New Delhi, 27 Dec 2026: 03:00 on the strip, 04:00 on the tile) */
  const rains = (x) => (x === utc('2026-12-26T23:00') ? 0.6 : 0), fc = forecast(utc('2026-12-26T00:00'), 72, () => 2, rains);
  fc.v.vis = fc.times.map((x) => (x < three ? 0.5 : 9));
  const wet = shape(answer({ forecast: fc, outlook: { ...fc, runs: [{ model: 'mix' }] } }), Date.now());
  assert.match(nextHoursText(wet), /Fog clearing by about 03:00 overnight\.$/); assert.ok(wet.full.some((h) => isWet(h.cond) && inFog(h)));
  assert.equal(nextHoursText(at(() => 0.1, () => -2)), 'Dry for the next 12 hours. Staying foggy and below freezing.');
  assert.equal(nextHoursText(at((x) => (x < three ? 9 : 0.1), (x) => (x < three ? 2 : -1))), 'Dry for the next 12 hours. Freezing fog from about 03:00 overnight.');
});

test('ice on the roads and the clearest of the night are told at their own hours, as the strip and the words have them', (t) => {
  const now = utc('2026-12-27T14:20'), from = utc('2026-12-27T20:00'), to = from + 3 * H;
  t.mock.timers.enable({ apis: ['Date'], now });
  const U = { temp: (c) => c, tempUnit: '°C', fmtRain: (mm) => `${mm} mm`, fmtWind: (v) => `${v} mph` };
  const at = (cold, cloudy = () => true) => {
    const fc = forecast(utc('2026-12-27T00:00'), 72, () => 2);
    Object.assign(fc.v, { td2: fc.times.map(() => 1.8), tskin: fc.times.map((x) => (cold(x) ? -1 : 2)), tcc: fc.times.map((x) => (cloudy(x) ? 90 : 5)) });
    return shape(answer({ forecast: fc, outlook: { ...fc, runs: [{ model: 'mix' }] } }), Date.now());
  };
  const chip = (m) => mattersToday(m, [], U).find((x) => x.kind === 'ice')?.sub;
  /* the ground is at or below freezing at 20, 21 and 22 o'clock: "20:00 to 21:00" stood over a strip with 21:00 to 22:00 (28 Dec 2026) */
  const m = at((x) => x >= from && x < to), ice = roadIce(m);
  assert.deepEqual(ice.cells.filter((c) => c.level).map((c) => c.t), [from, from + H, from + 2 * H]);
  assert.equal(ice.headline, 'Patches of frost or ice possible from 20:00 to 23:00');
  assert.equal(chip(m), 'from 20:00');
  /* there already: until when; and all the time */
  assert.deepEqual([roadIce(at((x) => x < to)).headline, chip(at((x) => x < to))], ['Patches of frost or ice possible until 23:00', 'now']);
  assert.equal(roadIce(at(() => true)).headline, 'Patches of frost or ice possible for at least the next 36 hours');
  assert.equal(roadIce(at(() => false)), null);
  /* clear at 20, 21 and 22 o'clock */
  const best = nightSky(at(() => false, (x) => !(x >= from && x < to)), null).nights[0].best;
  assert.deepEqual([best.from, best.to], [from, to]);
});

test('the chance of storms and their time are of the same hours in the line at the top, the tile and the words', (t) => {
  const U = { temp: (c) => c, tempUnit: '°C', fmtRain: (mm) => `${mm} mm`, fmtWind: (v) => `${v} mph` }, two = utc('2026-07-10T14:00');
  const at = (now) => {
    t.mock.timers.reset(); t.mock.timers.enable({ apis: ['Date'], now });
    const fc = forecast(utc('2026-07-10T00:00'), 72, () => 22), times = series(two - 2 * H, 40, (x) => x);
    const p = times.map((x) => (x === two ? 60 : x === two + H ? 45 : x === two + 2 * H ? 30 : 2));
    const m = shape(answer({ forecast: fc, outlook: { ...fc, runs: [{ model: 'mix' }] }, nova: { times, p, s: p.map(() => 0), src: p.map(() => 0), nb_km: p.map(() => 0) } }), now);
    return [mattersToday(m, [], U).find((x) => x.kind === 'thunder').sub, writtenForecast(m, U)[0].text.match(/mainly around ([\d:]+)/)?.[1], nextHoursText(m, U).match(/mainly around ([\d:]+)/)?.[1],
      new Date(stormsAhead(m, now).at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })];
  };
  /* 60 % at 15:00 UK time: it speaks of the hour and a half either side, so for half an hour more it is the nearest to now */
  for (const [now, hour] of [[two - 5 * 60e3, '15:00'], [two + 20 * 60e3, '15:00'], [two + 40 * 60e3, '16:00']]) assert.deepEqual(at(now), [`around ${hour}`, hour, hour, hour]);
});

test('heavy rain is named by the hour it falls in, as in the rain card, and not from the hour that has gone', (t) => {
  const U = { temp: (c) => c, tempUnit: '°C', fmtRain: (mm) => `${mm} mm`, fmtWind: (v) => `${v} mph` }, two = utc('2026-12-27T14:00');
  const says = (now, wet) => {
    t.mock.timers.reset(); t.mock.timers.enable({ apis: ['Date'], now });
    const fc = forecast(utc('2026-12-27T00:00'), 72, () => 8, (x) => (x === wet ? 6 : 0));
    return mattersToday(shape(answer({ forecast: fc, outlook: { ...fc, runs: [{ model: 'mix' }] } }), now), [], U).find((x) => x.kind === 'rain')?.sub;
  };
  assert.equal(says(two + 10 * 60e3, two + 4 * H), 'around 17:00');
  assert.equal(says(two + 10 * 60e3, two + H), 'now');
  assert.equal(says(two + 10 * 60e3, two), undefined);                       // it fell from one to two
});

test('what is left of a short winter day is told with its high, though most of it is dark', (t) => {
  const now = utc('2026-12-25T14:55');
  t.mock.timers.enable({ apis: ['Date'], now });
  const fc = forecast(utc('2026-12-25T00:00'), 72, (x) => 11 + 3 * Math.sin(((x - utc('2026-12-25T08:00')) / (12 * H)) * Math.PI));
  const m = shape(answer({ forecast: fc, outlook: { ...fc, runs: [{ model: 'mix' }] } }), now);
  const U = { temp: (c) => c, tempUnit: '°C', fmtRain: (v) => `${v} mm`, fmtWind: (v) => `${v} mph` };
  const [today, tonight] = writtenForecast(m, U);
  assert.equal(today.key, 'today'); assert.match(today.text, /Highs of 14°C\./); assert.doesNotMatch(today.text, /Lows/);
  assert.equal(tonight.key, 'tonight'); assert.match(tonight.text, /Lows of 8°C\./);
});

test('the heading over a day\'s graph gives the same weather as the day\'s title', () => {
  /* the hours stay dry where the day forecast has rain at midday: "Overcast" once stood under a title saying "Rain" */
  const from = utc('2026-12-25T00:00'), rain = (t) => (new Date(t).getUTCHours() === 12 ? 2 : 0);
  const m = shape(answer({ forecast: forecast(from, 96, () => 8), outlook: { ...forecast(from, 96, () => 8, rain), runs: [{ model: 'mix' }] } }), utc('2026-12-25T09:00'));
  const d = m.days.find((x) => x.day === '2026-12-26'), o = m.outlook.days.find((x) => x.day === d.day), lead = dayLead(m, d);
  assert.equal(isWet(d.cond), false); assert.equal(isWet(lead.cond), true); assert.equal(lead.cond, o.dayPart.cond); assert.equal(lead.isDay, true);
  /* once its Day has gone, its Night; and with no day forecast, the day's own hours */
  assert.deepEqual(dayLead({ outlook: { days: [{ ...o, dayPart: null }] } }, d), { cond: o.nightPart.cond, windy: o.nightPart.windy, isDay: false, hi: o.hi, lo: o.lo });
  assert.deepEqual(dayLead({ ...m, outlook: null }, d), { cond: d.cond, windy: d.windy, isDay: true, hi: d.hi, lo: d.lo });
});

test('fog that is no more than possible is said to be possible, and is no whole day\'s weather', () => {
  const U = { temp: (c) => c, tempUnit: '°', fmtRain: (mm) => `${mm} mm`, fmtWind: (v) => `${v} mph` };
  const from = utc('2026-12-27T12:00'), now = from + 6 * H, three = utc('2026-12-28T03:00');
  /* MWUK's own from 03:00 to 07:00: how far you can see goes with the chance (tools/modeldata/mdata/fog.py) */
  const at = (p, vis, to = three + 4 * H) => {
    const fc = forecast(from, 60, () => 4), foggy = (t) => t >= three && t <= to;
    fc.v.vis = fc.times.map((t) => (foggy(t) ? vis : 12)); fc.v.fog = fc.times.map((t) => (foggy(t) ? p : 3));
    return shape(answer({ forecast: fc, outlook: { ...fc, runs: [{ model: 'mix' }] } }), now);
  };
  const real = Date.now;
  Date.now = () => now;
  try {
    const says = (m) => [nextHoursText(m), writtenForecast(m, U).find((x) => x.key === 'tonight').text.split('. ').at(-1), mattersToday(m, [], U).find((x) => x.kind === 'fog'), fogSpells(m, now).headline];
    const [hours, night, chip, head] = says(at(25, 0.4));
    assert.equal(hours, 'Dry for the next 12 hours. Fog patches possible from about 03:00 overnight.');
    assert.equal(night, 'Fog patches possible from about 03:00.');
    assert.deepEqual([chip.label, chip.sub], ['Fog patches', 'possible from 03:00']);          // the same hour in every one of them
    assert.equal(head, 'Fog patches possible from 03:00 to 08:00 tomorrow, visibility down to 400 m');
    const sure = says(at(52, 0.1));
    assert.equal(sure[0], 'Dry for the next 12 hours. Fog from about 03:00 overnight.');
    assert.equal(sure[1], 'Dense fog forming by 03:00.');
    assert.deepEqual([sure[2].label, sure[2].sub], ['Dense fog', 'from 03:00']);
    assert.equal(sure[3], 'Dense fog from 03:00 to 08:00 tomorrow, visibility down to 100 m');
    /* there already, and with no end in the hours to come */
    const there = at(52, 0.4, three + 90 * H), mid = fogSpells(there, three + 2 * H);
    assert.equal(mid.headline, 'Fog for at least the next 36 hours, visibility down to 400 m');
    /* a whole day with a chance of 25 in 100 at every hour of it is not a day of fog; one with 50 is */
    const day = (p, vis) => at(p, vis, three + 24 * H).outlook.days[1].dayPart.cond;
    assert.deepEqual([day(25, 0.4), day(50, 0.1)], ['cloudy', 'fog']);
  } finally { Date.now = real; }
  assert.deepEqual([fogLikely([{ fog: 25 }, { fog: 41 }]), fogLikely([{ fog: 39 }]), fogLikely([{ fog: null }]), fogLikely([])], [true, false, true, true]);
});

test('fog now is told alike on every line of the page: seen by an airport near by, or only possible', () => {
  /* Princetown, 27 Dec 2026: MWUK had fog there with a chance of 32 in 100 and no airport near by reported any. The page read "Fog", "Fog
     clearing by about 21:00" and "Fog patches possible from about 19:00" */
  const U = { temp: (c) => c, tempUnit: '°', fmtRain: (mm) => `${mm} mm`, fmtWind: (v) => `${v} mph` };
  const from = utc('2026-12-27T12:00'), now = utc('2026-12-27T16:52'), five = utc('2026-12-27T17:00');
  const vis = [0.26, 0.24, 0.94, 0.96, 1.73], chance = [32, 31, 18, 18, 4];
  const at = (seen, km = vis, p = chance) => {
    const fc = forecast(from, 60, () => 9), k = (t) => (t - five) / H;
    fc.v.vis = fc.times.map((t) => km[k(t)] ?? 12); fc.v.fog = fc.times.map((t) => p[k(t)] ?? 1);
    return shape(answer({ forecast: fc, outlook: { ...fc, runs: [{ model: 'mix' }] }, now: { valid: new Date(now).toISOString(), t2: 9, tcc: 99, vis: 0.41, ...(seen == null ? {} : { fog: seen }) } }), now);
  };
  const real = Date.now;
  Date.now = () => now;
  try {
    const last = (m, key) => writtenForecast(m, U).find((x) => x.key === key).text.split(/(?<=\.) /).at(-1);
    const says = (m) => { const c = mattersToday(m, [], U).find((x) => x.kind === 'fog'); return [wxWords(m.now), nextHoursText(m).split('. ').at(-1), last(m, 'tonight'), c.label, c.sub, fogSpells(m).headline]; };
    assert.deepEqual(says(at(32)), ['Fog patches', 'Fog patches possible until about 21:00.', 'Fog patches possible until about 21:00.', 'Fog patches', 'possible now', 'Fog patches possible until 21:00, visibility down to 240 m']);
    const seen = ['Fog', 'Fog clearing by about 21:00.', 'Fog at first, clearing by 21:00.', 'Fog', 'now', 'Fog until 21:00, visibility down to 240 m'];
    assert.deepEqual(says(at(100)), seen);
    assert.deepEqual(says(at(null)), seen);                          // an answer from before it was given
    /* all night, and through the next day's morning */
    const long = Array.from({ length: 17 }, () => 0.5), all = at(32, long, long.map(() => 30));
    assert.deepEqual([nextHoursText(all), last(all, 'tonight'), last(all, 'tomorrow')],
      ['Dry for the next 12 hours. Fog patches possible throughout.', 'Fog patches possible all night.', 'Fog patches possible until about 10:00.']);
    const sure = at(100, long, long.map(() => 55));
    assert.deepEqual([last(sure, 'tonight'), last(sure, 'tomorrow')], ['Fog all night.', 'Fog at first, clearing by 10:00.']);
    /* an hour without in the middle of it is still the same spell, two are its end */
    assert.equal(fogSpells(at(32, [0.3, 0.3, 4, 0.3], [32, 32, 5, 32])).headline, 'Fog patches possible on and off until 21:00, visibility down to 300 m');
    assert.equal(fogSpells(at(32, [0.3, 0.3, 4, 4, 0.3], [32, 32, 5, 5, 32])).headline, 'Fog patches possible until 19:00, visibility down to 300 m');
  } finally { Date.now = real; }
});

test('a bank holiday moved from a weekend does not take the name of the day itself', () => {
  const now = utc('2026-12-25T09:00'), fc = forecast(utc('2026-12-25T00:00'), 192, () => 8);
  const m = shape(answer({ forecast: fc, outlook: { ...fc, runs: [{ model: 'mix' }] } }), now);
  const bank = { 'england-and-wales': { events: [{ title: 'Christmas Day', date: '2026-12-25', sub: false }, { title: 'Boxing Day', date: '2026-12-28', sub: true }, { title: 'New Year’s Day', date: '2027-01-01', sub: false }] } };
  assert.deepEqual(eventsAhead(m, bank, now).map((e) => [e.day, e.name]), [['2026-12-25', 'Christmas Day'], ['2026-12-26', 'Boxing Day'],
    ['2026-12-28', 'Boxing Day bank holiday'], ['2026-12-31', 'New Year’s Eve'], ['2027-01-01', 'New Year’s Day']]);
  assert.equal(eventsAhead(m, null, now)[1].name, 'Boxing Day');       // and without the government's list
});

test('a day to plan for has the high that the days\' list has, be it in the evening', () => {
  /* Paris, 1 January 2027: 8 by day and 9 at 19:30 */
  const now = utc('2026-12-29T09:00'), fc = forecast(utc('2026-12-29T00:00'), 144, (t) => (new Date(t).toISOString().startsWith('2027-01-01T20') ? 8.7 : 8.2));
  const m = shape(answer({ forecast: fc, outlook: { ...fc, runs: [{ model: 'mix' }] } }), now), ev = eventsAhead(m, null, now).find((e) => e.day === '2027-01-01');
  assert.equal(ev.hi, 8.7);
  assert.equal(ev.hi, m.outlook.days.find((d) => d.day === '2027-01-01').hi);
});

test('the rain of the hour just gone is not told as still to come today', () => {
  const day0 = utc('2026-12-26T00:00'), rain = (t) => (t === utc('2026-12-26T14:00') ? 0.8 : 0), fc = forecast(day0, 60, () => 8, rain);
  const at = (now) => shape(answer({ forecast: fc, outlook: { ...fc, runs: [{ model: 'mix' }] } }), utc(now)).outlook.days[0].dayPart;
  assert.deepEqual([at('2026-12-26T13:20').cond, at('2026-12-26T13:20').pRain], ['lightRain', 80]);     // it is falling: the hour to 14:00 (80 %, and 1 in each after it)
  const gone = at('2026-12-26T14:58');
  assert.deepEqual([gone.cond, gone.pRain, gone.rain], ['cloudy', 3, 0]);                                  // (1 % in each of the four hours left)
});

test('the hour we are in has the chance of what is left of it by the radar, the same number everywhere, and 100 while it rains', () => {
  /* Glasgow, 28 December 2026: 85 % under "Now" in the hourly list, 100 % in the bars below it */
  const day0 = utc('2026-12-26T00:00'), H15 = utc('2026-12-26T15:00'), fc = forecast(day0, 60, () => 8, (t) => (t === H15 ? 0.25 : 0)), now = utc('2026-12-26T14:50');
  const radar = (rate, chance, from = now) => ({ scan: new Date(from).toISOString(), start: new Date(from).toISOString(), step: 1, kind: Array(91).fill(null), motion: null,
    rate: Array.from({ length: 91 }, (_, i) => rate(i)), chance: Array.from({ length: 91 }, (_, i) => chance(i)) });
  const at = (nowcast) => {
    const m = shape(answer({ forecast: fc, outlook: { ...fc, runs: [{ model: 'mix' }] }, nowcast }), now), hour = (list) => list.find((h) => h.t === H15), half = m.outlook.days[0].dayPart;
    return { chances: [m.now, hour(m.full), hour(m.outlook.steps)].map((h) => h.pRain), half: [half.cond, half.pRain], now: m.now.cond, next: m.full.find((h) => h.t === H15 + H).pRain };
  };
  /* its shower fell at five past two: ten minutes are left, dry and hardly any chance in them; the shower of half past three is another hour's */
  assert.deepEqual(at(radar(() => 0, (i) => (i < 10 ? 6 + i : i > 35 ? 90 : 5))), { chances: [15, 15, 15], half: ['cloudy', 16], now: 'cloudy', next: 1 });
  assert.deepEqual(at(radar((i) => (i < 4 ? 1.2 : 0), (i) => (i < 4 ? 78 : 10))), { chances: [100, 100, 100], half: ['lightRain', 100], now: 'rain', next: 1 });
  /* without the radar, or with a picture too old to tell of the hour, the hour's own */
  for (const none of [null, radar(() => 0, () => 5, now - 75 * 6e4)]) assert.deepEqual(at(none).chances, [80, 80, 80]);
});

test('rain that the radar brings within the hour we are in begins then in every sentence', (t) => {
  /* Inverness, 28 December 2026: "Showers from about 16:00" under "Rain starting in about 14 min" */
  const day0 = utc('2026-12-26T00:00'), now = utc('2026-12-26T15:06'), U = { temp: (c) => c, tempUnit: '°C', fmtRain: (mm) => `${Math.round(mm)} mm`, fmtWind: (v) => `${Math.round(v)} mph` };
  t.mock.timers.enable({ apis: ['Date'], now });
  const at = (h) => utc(`2026-12-26T${h}:00`), iso = new Date(now).toISOString();
  const fc = (rain) => forecast(day0, 60, () => 8, (x) => (rain.includes(x) ? 0.6 : 0));
  const page = (wet, rain, kind = 0) => shape(answer({ forecast: fc(rain), outlook: { ...fc(rain), runs: [{ model: 'mix' }] },
    nowcast: { scan: iso, start: iso, step: 1, motion: null, kind: Array(91).fill(kind), rate: Array.from({ length: 91 }, (_, i) => (i >= wet[0] && i < wet[1] ? wet[2] : 0)), chance: Array.from({ length: 91 }, (_, i) => (i >= wet[0] && i < wet[1] ? 80 : 4)) } }), now);
  const says = (m) => [nextHoursText(m), writtenForecast(m, U)[0].text.split('. ')[0]];
  const m = page([14, 29, 0.6], [at('16'), at('17'), at('18')]);
  assert.equal(minutelyText(m.minutely), 'Light rain starting in about 14 min, stopping in about 29 min.');
  assert.deepEqual(says(m), ['Light rain from about 15:20, clearing by 18:00.', 'Cloudy, with light rain from about 15:20']);          // ("today" ends at 18:00)
  /* as hard as the radar has it, and over with the hour where the forecast has no more of it */
  assert.deepEqual(says(page([14, 29, 5], [])), ['Heavy rain from about 15:20, clearing by 16:00.', 'Cloudy, with heavy rain from about 15:20, clearing by 16:00']);
  assert.equal(nextHoursText(page([14, 29, 5], [at('19')])), 'Heavy rain from about 15:20, clearing by 16:00, then more from 18:00.');
  /* from five to four on, it goes on into the next hour */
  assert.equal(nextHoursText(page([49, 70, 0.6], [])), 'Light rain from about 15:55, clearing by 17:00.');
  assert.equal(nextHoursText(page([14, 29, 0.6], [], 2)), 'Snow from about 15:20, clearing by 16:00.');
  /* nothing in this hour (rain at five past four; one wet minute): the next hours' own, as before; and wet already: no beginning */
  assert.equal(nextHoursText(page([59, 80, 0.6], [at('17')])), 'Light rain from about 16:00, clearing by 17:00.');
  for (const none of [[59, 80, 0.6], [14, 15, 2], [0, 20, 0.6]]) assert.equal(rainSoon(page(none, [])), null);
});

test('a half-day wet by its chance alone: its likeliest hours show it, and one with rain in it stays as it is', () => {
  /* Edinburgh, the night of 29 December 2026: 73 % over the twelve hours, no rain in any of them */
  const t0 = utc('2026-12-26T00:00'), hour = Array.from({ length: 49 }, (_, i) => t0 + i * H), three = Array.from({ length: 24 }, (_, i) => t0 + 48 * H + (i + 1) * 3 * H);
  const times = [...hour, ...three], night = { '29T21': 55, '30T00': 56, '30T03': 50, '30T06': 51 }, name = (t) => new Date(t).toISOString().slice(8, 13);
  const rainAt = (t) => (name(t) === '30T12' ? 1.2 : 0), of = (f) => times.map(f);
  const fc = {
    times, src: of(() => 0), span: of((_, i) => (i === 0 ? 0 : i < 49 ? 1 : 3)), p_rain: of((t) => night[name(t)] ?? 20), p_thunder: of(() => 0), runs: [{ model: 'mix', run: new Date(t0).toISOString() }], cell: {},
    v: { t2: of(() => 7), td2: of(() => 5), wind10: of(() => 8), gust10: of(() => 15), wdir10: of(() => 240), mslp: of(() => 1005), tcc: of(() => 75), vis: of(() => 20),
      precip_rate: of((t) => rainAt(t) / 3), precip_step: of(rainAt), snow_rate: of(() => 0), snow_step: of(() => 0), p_rain12: of((t, i) => (i < 49 ? null : name(t) in night ? 73 : 62)) },
  };
  const m = shape(answer({ forecast: fc, outlook: fc }), t0 + 6 * H), tue = m.outlook.days.find((d) => d.day === '2026-12-29'), wed = m.outlook.days.find((d) => d.day === '2026-12-30');
  const at = (list, k) => list.find((h) => name(h.t) === k);
  assert.equal(tue.nightPart.cond, 'showers');
  for (const list of [m.outlook.steps, m.full]) {
    assert.deepEqual(Object.keys(night).map((k) => at(list, k).cond), ['showers', 'showers', 'mostlyCloudy', 'showers']);     // nine tenths of the likeliest or more
    assert.deepEqual(['30T09', '30T12', '30T15'].map((k) => at(list, k).cond), ['mostlyCloudy', 'showers', 'mostlyCloudy']);   // rain in the day itself: only where it is
    assert.equal(at(list, '30T00').precip, 0);                        // what falls is not made up
    assert.equal(at(list, '30T00').likely, true); assert.equal(at(list, '30T12').likely, undefined);
  }
  assert.equal(wed.dayPart.cond, 'showers');
  assert.equal(onward(at(m.full, '29T21')).likely, true);               // the hour shown at 21:00 is the one that begins there
});

test('a half-day with an even chance is wet where a millimetre or more is to fall in it', () => {
  /* Belfast, the night of 1 January 2027, from the page of 27 December: "Partly cloudy" beside 64 % and 1.4 mm */
  const t0 = utc('2026-12-27T00:00'), hour = Array.from({ length: 49 }, (_, i) => t0 + i * H), times = [...hour, ...Array.from({ length: 24 }, (_, i) => t0 + 48 * H + (i + 1) * 3 * H)];
  const night = (p, mm, t2 = 6, tcc = 60) => {
    const of = (f) => times.map(f), inIt = (t) => t > utc('2026-12-30T18:00') && t <= utc('2026-12-31T06:00');
    const fc = {
      times, src: of(() => 0), span: of((_, i) => (i === 0 ? 0 : i < 49 ? 1 : 3)), p_rain: of((t) => (inIt(t) ? p : 5)), p_thunder: of(() => 0), cell: {},
      runs: [{ model: 'mix', run: new Date(t0).toISOString() }, { model: 'consensus', run: new Date(t0).toISOString() }], mwuk: { ri: 1, from: t0, to: times.at(-1) },
      v: { t2: of(() => t2), td2: of(() => t2 - 3), wind10: of(() => 8), gust10: of(() => 15), wdir10: of(() => 240), mslp: of(() => 1005), tcc: of(() => tcc), vis: of(() => 20),
        precip_rate: of(() => 0), precip_step: of(() => 0), snow_rate: of(() => 0), snow_step: of(() => 0), precip_sum: of((t) => (inIt(t) ? mm / 4 : 0)), snow_sum: of(() => 0) },
    };
    const m = shape(answer({ forecast: fc, outlook: fc }), t0 + 6 * H), d = m.outlook.days.find((x) => x.day === '2026-12-30');
    return { p: d.nightPart, hours: m.outlook.steps.filter((s) => inIt(s.t)).map((s) => s.cond), day: d.dayPart };
  };
  const wet = night(20, 1.4), little = night(20, 0.8), few = night(12, 1.4), sure = night(30, 0.8);
  assert.ok(wet.p.pRain >= 50 && wet.p.pRain < 65, `${wet.p.pRain}`); assert.ok(few.p.pRain < 50); assert.ok(sure.p.pRain >= 65, `${sure.p.pRain}`);
  assert.deepEqual([wet, little, few, sure].map((x) => x.p.cond), ['showers', 'partly', 'partly', 'showers']);
  assert.deepEqual([night(20, 1.4, 6, 95).p.cond, night(20, 1.4, 0, 95).p.cond], ['lightRain', 'snow']);
  assert.deepEqual([wet.hours.every(isWet), little.hours.some(isWet), isWet(wet.day.cond)], [true, false, false]);      // its hours show it too, and the day before it stays dry
});

test('a day has the rain that the running total adds, and whether its hours are wet stays the maps\' to say', () => {
  /* Inverness, 31 December 2026, from the page of 27 December: 37 to 48 % in every three hours, every map of them dry, 3 mm in the total */
  const t0 = utc('2026-12-27T12:00'), hour = Array.from({ length: 49 }, (_, i) => t0 + i * H), three = Array.from({ length: 26 }, (_, i) => t0 + 48 * H + (i + 1) * 3 * H), times = [...hour, ...three];
  const of = (f) => times.map(f), day = (t) => t > utc('2026-12-31T06:00') && t <= utc('2027-01-01T06:00'), wet = (t) => t === utc('2026-12-30T12:00');
  const page = (t2, amounts = true) => {
    const mm = of((t) => (wet(t) ? 1.2 : 0)), adds = of((t) => (day(t) ? 0.4 : wet(t) ? 0.7 : 0)), snowy = t2 < 1 ? 1 : 0;
    const fc = {
      times, src: of(() => 0), span: of((_, i) => (i === 0 ? 0 : i < 49 ? 1 : 3)), p_rain: of((t) => (day(t) ? 42 : wet(t) ? 70 : 5)), p_thunder: of(() => 0), cell: {},
      runs: [{ model: 'mix', run: new Date(t0).toISOString() }, { model: 'consensus', run: new Date(t0).toISOString() }], mwuk: { ri: 1, from: t0, to: times.at(-1) },
      v: { t2: of(() => t2), td2: of(() => t2 - 1), tskin: of(() => t2 - 1), wind10: of(() => 8), gust10: of(() => 15), wdir10: of(() => 240), mslp: of(() => 1005), tcc: of(() => 90), vis: of(() => 20),
        precip_rate: mm.map((x) => x / 3), precip_step: mm, snow_rate: mm.map((x) => (snowy * x) / 3), snow_step: mm.map((x) => snowy * x), ...(amounts ? { precip_sum: adds, snow_sum: adds.map((x) => snowy * x) } : {}) },
    };
    const m = shape(answer({ forecast: fc, outlook: fc }), t0 + 6 * H), days = m.outlook.days;
    return { m, thu: days.find((d) => d.day === '2026-12-31'), wed: days.find((d) => d.day === '2026-12-30') };
  };
  const { m, thu, wed } = page(6), was = page(6, false);
  assert.ok(Math.abs(thu.rain - 3.2) < 1e-9, `${thu.rain}`);
  assert.equal(was.thu.rain, 0);
  assert.ok(Math.abs(wed.rain - 0.7) < 1e-9);                                    // less than the maps have, where the total says so
  for (const k of ['dayPart', 'nightPart']) assert.deepEqual([thu[k].cond, thu[k].pRain, isWet(wed[k].cond)], [was.thu[k].cond, was.thu[k].pRain, isWet(was.wed[k].cond)]);
  assert.deepEqual([was.wed.dayPart.cond, wed.dayPart.cond], ['lightRain', 'drizzle']);          // 0.7 mm in the three hours, not 1.2: the word goes with it
  assert.ok(thu.dayPart.rain > 1.5);
  assert.equal(thu.dayPart.fallKind, 'rain');
  const plain = (list) => JSON.parse(JSON.stringify(list, (k, x) => (/^amount/.test(k) ? undefined : x === 'drizzle' ? 'lightRain' : x)));
  assert.deepEqual(plain(m.full), plain(was.m.full));                             // the hours themselves: wet or not, kind and rate as they were
  const h = m.full.find((x) => day(x.t));
  assert.deepEqual([h.precip, amountOf(h), amountOf(onward(m.full[m.full.indexOf(h) - 1]))], [0, 0.4, 0.4]);
  const U = { temp: (c) => c, tempUnit: '°C', fmtRain: (mm, d = 1) => `${mm.toFixed(d)} mm`, fmtWind: (v) => `${Math.round(v)} mph` };
  assert.match(dayText(m.days.find((d) => d.day === '2026-12-31'), U), / · 2\.4 mm of rain$/);
  /* and as snow by the same share: 3 mm of water on frozen ground, though no hour of it is drawn as a snowy one */
  const cold = page(-1);
  assert.ok(Math.abs(cold.thu.snow - 3.2) < 1e-9);
  assert.equal(cold.thu.dayPart.fallKind, 'snow');
  assert.equal(cold.m.full.find((x) => day(x.t)).kind, 'snow');
  const settled = snowSettle({ ...cold.m, full: cold.m.full.filter((x) => x.t >= utc('2026-12-30T00:00')) }, utc('2026-12-30T06:00'));
  assert.ok(settled.depth > 1.5 && settled.depth < 2.5, `${settled.depth}`);          // (3.2 mm and what fell before it, as new snow lies)
  assert.equal(settled.own, false);
  /* the models' own snow on the ground, where the place has it: 1 cm there, down to 0.4, then up to 6 by the afternoon */
  const from = utc('2026-12-30T00:00'), lie = [1, 0.4, 0.4, 2, 6, 5];
  const full = cold.m.full.filter((x) => x.t > from && x.t <= from + 72 * 36e5).map((x, i) => ({ ...x, snowDepth: lie[Math.min(i, lie.length - 1)] }));
  const own = snowSettle({ ...cold.m, full }, from);
  assert.deepEqual([own.own, own.depth, own.at, own.lying, own.verdict], [true, 6, full[4].t, 1, 'Likely']);
  assert.ok(Math.abs(newLying(full) - 5.6) < 1e-9);
  assert.equal(snowSettle({ ...cold.m, full: full.map((x) => ({ ...x, snowDepth: 0 })) }, from).verdict, 'Unlikely', 'it falls, and none of it lies');
});

test('a spell of rain that does not end in the time spoken of is named by what falls in most of it', (t) => {
  /* Fort William, 27 Dec 2026: "Heavy rain for the next 12 hours" for the shower over it and 3 mm in all of them, and for the day after
     "Drizzle at times throughout, around 5.7 mm in all" */
  const now = utc('2026-12-27T22:10'), U = { temp: (c) => c, tempUnit: '°C', fmtRain: (mm, d = 1) => `${mm.toFixed(d)} mm`, fmtWind: (v) => `${Math.round(v)} mph` };
  t.mock.timers.enable({ apis: ['Date'], now });
  const says = (radar, rain) => {
    const fc = forecast(utc('2026-12-27T18:00'), 48, () => 7, rain), m = shape(answer({ forecast: fc, outlook: { ...fc, runs: [{ model: 'mix' }] }, now: { t2: 7, tcc: 100, vis: 8, radar } }), now);
    return [nextHoursText(m), ...writtenForecast(m, U).map((x) => x.text.split('. ')[0])];
  };
  assert.deepEqual(says(6, () => 0.2), ['Heavy rain now, then drizzle for the next 12 hours.', 'Heavy rain at first, then drizzle at times', 'Drizzle at times throughout, around 2.4 mm in all']);
  assert.deepEqual(says(0.2, (x) => (x === utc('2026-12-28T05:00') || x === utc('2026-12-28T14:00') ? 2.5 : 0.5)), ['Light rain for the next 12 hours, heaviest around 04:00 overnight.',
    'Light rain at times throughout, heaviest around 04:00, around 6.0 mm in all', 'Light rain at times throughout, heaviest around 13:00, around 8.0 mm in all']);
  assert.deepEqual(says(0.2, (x) => (x > utc('2026-12-28T03:00') ? 0 : x === utc('2026-12-28T01:00') ? 2.5 : 0.2)), ['Drizzle, heaviest around midnight, clearing by 03:00 overnight.',
    'Drizzle, heaviest around midnight, clearing by 03:00, then cloudy, around 3.3 mm in all', 'Cloudy and dry']);
});

test('the quarters of an hour share both its numbers: what the maps have for their weather, what the total adds for their amounts', () => {
  const t0 = utc('2026-12-30T00:00'), times = Array.from({ length: 30 }, (_, i) => t0 + i * H), of = (f) => times.map((_, i) => f(i));
  const drawn = { 13: 0.8, 14: 0.8 }, adds = { 11: 0.2, 13: 0.4, 14: 1.2 };
  const fc = {
    times, src: of(() => 0), span: of((i) => (i ? 1 : 0)), p_rain: of((i) => (drawn[i] ? 80 : 30)), p_thunder: of(() => 0), runs: [{ model: 'mix', run: new Date(t0).toISOString() }], cell: {},
    v: { t2: of(() => 8), td2: of(() => 6), wind10: of(() => 8), gust10: of(() => 15), wdir10: of(() => 240), mslp: of(() => 1005), tcc: of(() => 90), vis: of(() => 20),
      precip_rate: of((i) => (i === 13 ? 1.6 : 0)), precip_step: of((i) => drawn[i] ?? 0), snow_rate: of(() => 0), snow_step: of(() => 0), precip_sum: of((i) => adds[i] ?? 0), snow_sum: of(() => 0) },
  };
  const m = shape(answer({ forecast: fc, outlook: fc }), t0 + H), at = (i) => quartersOf(m, m.full.find((h) => h.t === t0 + (i - 1) * H), t0 + H);
  const sum = (qs, f) => Math.round(1000 * qs.reduce((s, q) => s + f(q), 0)) / 1000;
  assert.deepEqual([11, 13, 14].map((i) => [at(i).length, sum(at(i), amountOf), sum(at(i), (q) => q.precipRate / 4)]), [[4, 0.2, 0], [4, 0.4, 0.8], [4, 1.2, 0.8]]);
  assert.ok(at(11).every((q) => !isWet(q.cond)) && at(13).some((q) => isWet(q.cond)));
  /* and how hard by the amount beside it, as the hour does (28 Dec 2026: "Moderate" over 0 mm) */
  for (const i of [13, 14]) assert.ok(at(i).every((q) => Math.abs(rateOf(q) - 4 * amountOf(q)) < 1e-9), String(i));
  assert.deepEqual([...new Set(at(13).filter((q) => isWet(q.cond)).map((q) => bandOf(rateOf(q))))], [1]);
  delete fc.v.precip_sum;                                                        // a cube without the amounts: as it was, the rate for a quarter of an hour
  const was = shape(answer({ forecast: fc, outlook: fc }), t0 + H);
  assert.ok(quartersOf(was, was.full.find((h) => h.t === t0 + 12 * H), t0 + H).every((q) => amountOf(q) == null));
});

test('a day has the rain and the chance of its own hours, from midnight to midnight', () => {
  /* steps of three hours past two days: 2 mm from 21:00 to midnight on the 30th, 3 mm in the three hours after it */
  const t0 = utc('2026-12-27T00:00'), times = [...Array.from({ length: 49 }, (_, i) => t0 + i * H), ...Array.from({ length: 28 }, (_, i) => t0 + 48 * H + (i + 1) * 3 * H)];
  const page = (t0, times) => {
    const of = (f) => times.map(f), rain = (t) => (t === utc('2026-12-31T00:00') || t === utc('2027-07-02T00:00') ? 2 : t === utc('2026-12-31T03:00') ? 3 : 0);
    const fc = {
      times, src: of(() => 0), span: of((t, i) => (i ? (t - times[i - 1]) / H : 0)), p_rain: of((t) => (rain(t) ? 90 : 0)), p_thunder: of(() => 0), runs: [{ model: 'mix', run: new Date(t0).toISOString() }], cell: {},
      v: { t2: of(() => 8), td2: of(() => 6), wind10: of(() => 8), gust10: of(() => 15), wdir10: of(() => 240), mslp: of(() => 1005), tcc: of(() => 90), vis: of(() => 20),
        precip_rate: of((t) => rain(t) / 3), precip_step: of(rain), snow_rate: of(() => 0), snow_step: of(() => 0) },
    };
    return shape(answer({ forecast: fc, outlook: fc }), t0 + H).days;
  };
  const say = (days, d) => { const x = days.find((y) => y.day === d); return [Math.round(x.rain * 100) / 100, x.pRain]; };
  const winter = page(t0, times);
  assert.deepEqual(['2026-12-29', '2026-12-30', '2026-12-31'].map((d) => say(winter, d)), [[0, 0], [2, 90], [3, 90]]);
  /* in summer a step goes over midnight: two of its three hours are the first day's */
  const s0 = utc('2027-06-29T00:00'), summer = page(s0, Array.from({ length: 40 }, (_, i) => s0 + i * 3 * H));
  const [a, b] = [say(summer, '2027-07-01'), say(summer, '2027-07-02')];
  assert.deepEqual([a[0], b[0]], [1.33, 0.67]);
  assert.ok(a[1] > b[1] && a[1] < 90 && b[1] > 50, `${a[1]} ${b[1]}`);
});

test('the last days: of a wet half-day the likeliest hours are the wet ones, and one with next to nothing in it is possible', () => {
  /* Manchester, 4 January 2027, from the page of 27 December: 17, 28, 28 and 34 % in the four steps of a day at 55 % */
  const t0 = utc('2026-12-27T12:00'), first = Array.from({ length: 168 / 6 + 1 }, (_, i) => t0 + i * 6 * H), late = Array.from({ length: 16 }, (_, i) => t0 + 168 * H + (i + 1) * 3 * H), times = [...first, ...late];
  const day = { '04T09': [17, 0.06], '04T12': [28, 0.06], '04T15': [28, 0.07], '04T18': [34, 0.4] }, name = (t) => new Date(t).toISOString().slice(8, 13), of = (f) => times.map(f), at = (list, k) => list.find((h) => name(h.t) === k);
  const page = (chanceTo) => {
    const fc = {
      times, src: of((_, i) => (i < first.length ? 0 : 1)), span: of((_, i) => (i === 0 ? 0 : i < first.length ? 6 : 3)), p_rain: of((t) => day[name(t)]?.[0] ?? 8), p_thunder: of(() => null), cell: {},
      runs: [{ model: 'mo_global', run: new Date(t0).toISOString() }, { model: 'ECMWF', run: new Date(t0).toISOString(), members: 50 }], mwuk: { ri: 0, from: t0, to: t0 + 168 * H, chanceTo },
      v: { t2: of(() => 4), td2: of(() => 2), wind10: of(() => 8), gust10: of(() => 15), wdir10: of(() => 240), mslp: of(() => 1005), tcc: of(() => 70), vis: of(() => 20),
        precip_rate: of((t) => (day[name(t)]?.[1] ?? 0) / 3), precip_step: of((t) => day[name(t)]?.[1] ?? 0), snow_rate: of(() => 0), snow_step: of(() => 0), p_rain12: of((t) => (name(t) in day ? 55 : 15)) },
    };
    return shape(answer({ forecast: fc, outlook: fc }), t0 + H);
  };
  const m = page(t0 + 240 * H), mon = m.outlook.days.find((d) => d.day === '2027-01-04');
  assert.equal(mon.dayPart.cond, 'showers');
  for (const list of [m.outlook.steps, m.full]) {
    assert.deepEqual(Object.keys(day).map((k) => at(list, k).cond), ['mostlyCloudy', 'showers', 'showers', 'showers']);
    assert.deepEqual(Object.keys(day).map((k) => at(list, k).likely), [undefined, true, true, undefined]);          // 0.4 mm is an amount, 0.06 "possible" ("Dry" stood under "Showers")
  }
  assert.equal(at(m.outlook.steps, '04T21').cond, 'mostlyCloudy');
  /* with no chance of MWUK's own (abroad, or past its end) the half-day's stands for all of it: ECMWF's is counted over six hours */
  assert.deepEqual(Object.keys(day).map((k) => at(page(t0).outlook.steps, k).cond), Array(4).fill('showers'));
});

test('the far days: the weather goes with the temperature shown beside it', () => {
  const s = (more) => ({ t: 0, span: 3, t2: 6, tcc: 100, precip: 1, snow: 0, pHalf: 70, ens: 50, ...more });
  assert.equal(likelyCond(s()), 'rain');
  assert.equal(likelyCond(s({ pHalf: 49 })), 'overcast');
  assert.equal(likelyCond(s({ t2: -4, pHalf: 56 })), 'overcast', 'the wet forecasts mild, the dry ones cold: no "light rain" at -4');
  assert.equal(likelyCond(s({ t2: -4, pHalf: 75 })), 'mix');
  assert.equal(likelyCond(s({ t2: -4, snow: 1, pHalf: 56 })), 'snow');
  assert.equal(likelyCond(s({ t2: 7, snow: 0.8, pHalf: 56 })), 'overcast');
});

test('high cloud alone, however much of it, is sun and cloud and no grey sheet', () => {
  const sky = (lcc, mcc, hcc, tcc) => classify({ t2: 10, vis: 20, tcc, lcc, mcc, hcc });
  assert.deepEqual([sky(0, 0, 8, 8), sky(0, 0, 50, 50), sky(5, 5, 95, 96), sky(0, 0, 100, 100)], ['clear', 'mostlyClear', 'partly', 'partly']);
  assert.deepEqual([sky(30, 0, 95, 97), sky(0, 100, 0, 100), sky(null, null, null, 97)], ['overcast', 'overcast', 'overcast']);
});

test('a trace of rain that hardly any forecast has is not the hour\'s weather, but what the radar sees is', () => {
  const h = { span: 1, precip: 0.15, precipRate: 0, tcc: 90, t2: 7, isDay: false };
  assert.equal(classify({ ...h, pRain: 17 }), 'cloudy');
  assert.equal(classify({ ...h, pRain: 40 }), 'drizzle');
  assert.equal(classify({ ...h, pRain: null }), 'drizzle');
  assert.equal(classify({ ...h, precip: 1.4, pRain: 17 }), 'rain');
  assert.equal(classify({ ...h, span: 0, precip: null, precipRate: 0.25, pRain: 10, measured: true }), 'lightRain');
});

test('an hour of MWUK\'s own is wet from an even chance on, though the map has none just there', () => {
  /* Stornoway, 30 December 2026: a dry symbol over 72 % and 0.4 mm */
  const h = { span: 1, precip: 0, precipRate: 0, snow: 0, snowRate: 0, amount: 0.2, amountSnow: 0, tcc: 90, t2: 7, isDay: false, mwuk: true };
  assert.deepEqual([44, 45, 72].map((pRain) => classify({ ...h, pRain })), ['cloudy', 'drizzle', 'drizzle']);
  assert.equal(classify({ ...h, amount: 0.4, pRain: 72 }), 'lightRain');                                          // the word goes with its amount
  assert.equal(classify({ ...h, amount: 0.4, amountSnow: 0.4, t2: -2, pRain: 60 }), 'snow');
  assert.equal(classify({ ...h, amount: null, amountSnow: null, t2: -2, pRain: 60 }), 'snow');                    // with no amount the cold says what, and it is no freezing rain
  for (const other of [{ mwuk: false }, { span: 3 }, { measured: true }]) assert.equal(classify({ ...h, pRain: 72, ...other }), 'cloudy');
  /* light rain on the map takes a little less, more of it no chance at all */
  const light = { ...h, precip: 0.2 };
  assert.deepEqual([30, 36].map((pRain) => classify({ ...light, pRain })), ['cloudy', 'drizzle']);
  assert.equal(classify({ ...light, mwuk: false, pRain: 30 }), 'drizzle');
  assert.equal(classify({ ...light, precip: 0.5, amount: 0.3, pRain: 30 }), 'lightRain');
});

test('an hour wet by its chance: the hours, the days, its quarters and now tell the same, and the radar knows better', () => {
  const t0 = utc('2026-12-30T00:00'), times = Array.from({ length: 30 }, (_, i) => t0 + i * H), of = (f) => times.map((_, i) => f(i)), some = (i) => i === 10 || i === 13;                 // (the tenth ends at 10:00: at nine o'clock we are in it)
  const fc = {
    times, src: of(() => 0), span: of((i) => (i ? 1 : 0)), p_rain: of((i) => (some(i) ? 60 : 30)), p_thunder: of(() => 0), runs: [{ model: 'consensus', run: new Date(t0).toISOString() }], cell: {},
    mwuk: { from: t0, to: t0 + 29 * H },
    v: { t2: of(() => 8), td2: of(() => 6), wind10: of(() => 8), gust10: of(() => 15), wdir10: of(() => 240), mslp: of(() => 1005), tcc: of(() => 90), vis: of(() => 20), precip_rate: of(() => 0),
      precip_step: of(() => 0), snow_rate: of(() => 0), snow_step: of(() => 0), precip_sum: of((i) => (some(i) ? 0.2 : 0.1)), snow_sum: of(() => 0) },
  };
  const now = t0 + 9 * H, m = shape(answer({ forecast: fc, outlook: fc }), now), at = (list, i) => list.find((h) => h.t === t0 + i * H);
  for (const list of [m.full, m.outlook.steps]) assert.deepEqual([12, 13, 14].map((i) => [at(list, i).cond, at(list, i).likely]), [['cloudy', undefined], ['drizzle', true], ['cloudy', undefined]]);
  const qs = quartersOf(m, at(m.full, 12), now), dry = quartersOf(m, at(m.full, 13), now);
  assert.deepEqual(qs.map((q) => [q.cond, q.likely]), Array(4).fill(['drizzle', true]));
  assert.equal(Math.round(100 * qs.reduce((s, q) => s + amountOf(q), 0)), 20);
  assert.ok(dry.length === 4 && dry.every((q) => q.cond === 'cloudy' && !q.likely));
  assert.deepEqual([m.now.cond, m.now.likely], ['drizzle', true]);
  const seen = shape(answer({ forecast: fc, outlook: fc, now: { valid: new Date(now).toISOString(), t2: 8, td2: 6, tcc: 90, radar: 0 } }), now).now;
  assert.deepEqual([seen.cond, seen.likely], ['cloudy', undefined]);
});
