/* Any place in the world on the Location Weather page (25 Dec 2026, the user: "make it so you can search any location in the world"): its search,
   its own clock, its sun, and the words of its days. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { nearestPlace, placesReady, readPlaces, searchWorld, sightAt } from './worldPlaces.js';
import { atClock, clockZone, dayWords, hhmm, hourFrom, inZone, nextHourFrom, nextHoursText, setClock, shape, sunTimes, timeThere, ukDay, uvIndex, weatherBetween, wetLater } from '../src/lib/ukvLocation.js';

const H = 36e5, utc = (s) => Date.parse(`${s}:00Z`);
const first = (q) => searchWorld(q)[0];

test('nothing is found before the places are read, and no search waits for it', async () => {
  assert.equal(placesReady(), false);
  assert.deepEqual(searchWorld('tokyo'), []);
  await readPlaces();
  assert.equal(placesReady(), true);
});

test('a place by the start of its name, by another of its names, and by where it is', () => {
  assert.deepEqual([first('tokyo').name, first('tokyo').cc, first('tokyo').zone], ['Tokyo', 'JP', 'Asia/Tokyo']);
  assert.equal(first('barcel').name, 'Barcelona');
  assert.equal(first('são paulo').cc, 'BR'); assert.equal(first('sao paulo').cc, 'BR');
  assert.equal(first('köln').name, first('cologne').name);
  assert.equal(first('bombay').name, 'Mumbai');
  assert.match(first('paris texas').region, /Texas, United States/);
  assert.match(first('valencia, spain').region, /Spain/);
  assert.equal(first('barcelna').name, 'Barcelona');                                        // a letter missed
  assert.deepEqual(searchWorld('x'), []);
});

test('the place meant comes first: the larger, and its own name before a former one', () => {
  assert.equal(first('venice').cc, 'IT'); assert.equal(first('rome').cc, 'IT'); assert.equal(first('valencia').cc, 'ES'); assert.equal(first('perth').cc, 'AU');
  const mel = searchWorld('mel').map((p) => p.name);
  assert.ok(mel.indexOf('Melbourne') < mel.indexOf('Melitopol') || !mel.includes('Melitopol'), mel.join());
  assert.ok(!searchWorld('par', 6).some((p) => /^Paris \d/.test(p.name)), 'no districts of Paris before they are asked for');
  assert.ok(searchWorld('paris 1').some((p) => /^Paris 1/.test(p.name)));
});

test('an island, a country or a region is answered with its larger towns, a mountain or an airport with itself', () => {
  const top = (q) => searchWorld(q)[0];
  assert.match(`${top('majorca').name}, ${top('majorca').region}`, /^Palma.*, Majorca, Spain$/);
  assert.match(top('mallorca').region, /^Mallorca, Spain$/);                                 // by the name that was typed
  assert.equal(top('cyprus').name, 'Nicosia'); assert.equal(top('spain').name, 'Madrid'); assert.equal(top('jamaica').name, 'Kingston');
  assert.equal(top('cyprus').region, 'Cyprus');
  for (const [q, cc] of [['lanzarote', 'ES'], ['santorini', 'GR'], ['crete', 'GR'], ['sicily', 'IT'], ['tuscany', 'IT'], ['algarve', 'PT'], ['florida', 'US'], ['bali', 'ID'], ['malta', 'MT'], ['the maldives', 'MV'], ['barbados', 'BB'], ['isle of wight', 'GB'], ['cornwall', 'GB']]) {
    assert.equal(top(q)?.cc, cc, `${q}: ${top(q)?.name}, ${top(q)?.region}`);
  }
  const everest = top('everest');
  assert.equal(everest.kind, 'mountain'); assert.ok(everest.metres > 7000, `${everest.metres}`);
  assert.equal(top('mont blanc').kind, 'mountain');
  assert.equal(top('heathrow airport').kind, 'airport');
  assert.equal(top('barcelona').name, 'Barcelona'); assert.equal(searchWorld('barcelona').filter((p) => /Barcelona, Spain/.test(p.region)).length, 0);
  assert.equal(top('new york').name, 'New York');
});

test('the islands round Britain, and a place by the island it is on', () => {
  const names = (q) => searchWorld(q).map((p) => p.name);
  assert.deepEqual(names('isle of man').slice(0, 2), ['Douglas', 'Ramsey']);
  assert.equal(searchWorld('jersey')[0].cc, 'JE'); assert.equal(nearestPlace(49.187, -2.107).cc, 'JE');
  assert.equal(names('malta')[0], 'Valletta');                                               // the capital, though others are larger
  assert.ok(names('mull').includes('Mull')); assert.ok(!names('mull').includes('London') && !names('bath').includes('London'), 'an islet is not the island it lies beside');
  assert.ok(!names('york').includes('Leeds'), 'York is not Yorkshire'); assert.ok(names('yorkshire').includes('Leeds'));
  assert.deepEqual(names('usa').slice(0, 2), ['Washington D.C.', 'New York']); assert.ok(!names('usa').includes('Brooklyn'));
  for (const q of ['oia santorini', 'oia, santorini']) assert.equal(searchWorld(q)[0].cc, 'GR', q);
});

test('a landmark by the name it goes by, unless another of its names was typed', () => {
  assert.deepEqual(['eiffel', 'eiffelturm', 'vesuv', 'lake gard', 'gardasee'].map((q) => first(q).name), ['Eiffel Tower', 'Eiffelturm', 'Vesuvius', 'Lake Garda', 'Gardasee']);
  assert.deepEqual(['majorca', 'mallorca'].map((q) => first(q).region), ['Majorca, Spain', 'Mallorca, Spain']);
});

test('what the site\'s Chinese readers type, in simplified characters', () => {
  for (const [q, cc] of [['东京', 'JP'], ['伦敦', 'GB'], ['巴黎', 'FR'], ['西班牙', 'ES'], ['普吉岛', 'TH'], ['马略卡岛', 'ES']]) assert.equal(searchWorld(q)[0]?.cc, cc, q);
});

test('a summit has its own height', () => {
  const everest = searchWorld('everest')[0];
  assert.deepEqual([sightAt(everest.lat, everest.lon).kind, sightAt(everest.lat, everest.lon).metres], ['mountain', everest.metres]);
  assert.equal(sightAt(51.5074, -0.1278)?.kind === 'mountain', false);
});

test('the place nearest a point: its name, its country, its clock', () => {
  assert.equal(nearestPlace(40.7, -74).zone, 'America/New_York');
  assert.equal(nearestPlace(-16.5, 179.99).cc, 'FJ');
  const far = nearestPlace(-17.3, -178.5);                                                   // across the date line from most of Fiji
  assert.ok(far.km < 400, `${far.name} ${far.km}`);
  assert.ok(nearestPlace(89.9, 0).km > 500);
});

test('the page\'s clock is the place\'s', () => {
  assert.equal(clockZone(), 'Europe/London');
  const t = utc('2026-12-25T22:00');
  inZone('Asia/Tokyo', () => { assert.equal(ukDay(t), '2026-12-26'); assert.equal(hhmm(t), '07:00'); assert.equal(timeThere(t), '07:00 there, 9 hours ahead of the UK'); });
  inZone('Asia/Kolkata', () => { assert.equal(timeThere(t), '03:30 there, 5½ hours ahead of the UK'); assert.equal(atClock('2026-12-26', 6), utc('2026-12-26T00:30')); });
  inZone('Europe/Paris', () => assert.equal(timeThere(t), '23:00 there, 1 hour ahead of the UK'));
  inZone('Africa/Accra', () => assert.equal(timeThere(t), '22:00 there, the same time as in the UK'));
  inZone('Asia/Kathmandu', () => assert.equal(timeThere(t), '03:45 there, 5¾ hours ahead of the UK'));
  /* the day the clocks go back in New York: 1 November */
  inZone('America/New_York', () => { assert.equal(atClock('2026-11-01', 0), utc('2026-11-01T04:00')); assert.equal(atClock('2026-11-01', 12), utc('2026-11-01T17:00')); });
  setClock('Mars/Olympus'); assert.equal(clockZone(), 'Europe/London');                      // a zone that is none
  setClock(null);
});

test('the full hours are the place\'s own, India\'s on the half hours of ours', (t) => {
  const at = utc('2026-12-27T21:14') + 5e3;                                                  // 02:44 in Delhi
  assert.deepEqual([hourFrom(at), nextHourFrom(at)].map((x) => new Date(x).toISOString().slice(11, 16)), ['21:00', '22:00']);
  inZone('Asia/Kolkata', () => {
    assert.deepEqual([hourFrom(at), nextHourFrom(at)].map(hhmm), ['02:00', '03:00']);
    assert.equal(nextHourFrom(utc('2026-12-27T21:30')), utc('2026-12-27T21:30'));
  });
  /* showers from three o'clock there: the hour up to 04:00 is wet (they stood "from about 03:30" beside a rain card with 03:00) */
  t.mock.timers.enable({ apis: ['Date'], now: at });
  const page = abroad(() => 15, (x) => (x > utc('2026-12-27T21:00') && x < utc('2026-12-28T04:00') ? 0.6 : 0));
  page.location.zone = 'Asia/Kolkata';
  for (const l of [page.forecast, page.outlook]) l.times = l.times.map((x) => x + 30 * 60e3);
  const m = shape(page, at);
  inZone('Asia/Kolkata', () => assert.match(nextHoursText(m), /from about 03:00/));
});

test('sunrise and sunset belong to the place\'s own day, however far east or west', () => {
  for (const [zone, lat, lon] of [['Pacific/Apia', -13.8, -171.8], ['Pacific/Kiritimati', 1.9, -157.4], ['Pacific/Honolulu', 21.3, -157.9], ['Asia/Tokyo', 35.7, 139.7], ['Pacific/Auckland', -36.8, 174.8], ['Europe/London', 51.5, -0.1]]) {
    inZone(zone, () => {
      const s = sunTimes('2026-12-26', lat, lon);
      assert.equal(ukDay(s.rise), '2026-12-26', `${zone} rise`); assert.equal(ukDay(s.set), '2026-12-26', `${zone} set`);
      assert.ok(s.rise < s.noon && s.noon < s.set);
    });
  }
  assert.equal(inZone('Arctic/Longyearbyen', () => sunTimes('2026-12-26', 78.2, 15.6)).rise, null);
});

test('the UV index from each model\'s own UV', () => {
  assert.equal(uvIndex(null), null); assert.equal(uvIndex(0), 0);
  assert.ok(Math.abs(uvIndex(3.2, 'mo_global') - 11.2) < 0.3);                              // a clear noon in Sydney's December
  assert.ok(Math.abs(uvIndex(1.5, 'ukv') - 7.05) < 0.01);                                   // and in a British June
});

test('a day whose rain comes in the night says so', () => {
  const day = (cond, night, p) => ({ dayPart: { cond }, nightPart: { cond: night, pRain: p } });
  assert.equal(dayWords(day('cloudy', 'rain', 79)), 'Cloudy, rain later');
  assert.equal(dayWords(day('mostlyCloudy', 'snowShowers', 91)), 'Mostly cloudy, snow later');
  assert.deepEqual(['sleet', 'mix'].map((k) => dayWords(day('cloudy', k, 91))), ['Cloudy, sleet later', 'Cloudy, rain and snow later']);
  assert.equal(dayWords(day('clear', 'thunderShowers', 60)), 'Sunny, storms later');
  assert.equal(dayWords(day('cloudy', 'rain', 40)), 'Cloudy');
  /* side by side with other places, such a night has its own symbol beside the day's; a wet day needs none */
  assert.deepEqual([day('cloudy', 'rain', 79), day('cloudy', 'rain', 40), day('rain', 'rain', 90), { dayPart: null, nightPart: { cond: 'rain', pRain: 90 } }].map(wetLater), [true, false, false, false]);
  assert.equal(dayWords(day('rain', 'rain', 90)), 'Rain');
  assert.equal(dayWords({ dayPart: null, nightPart: { cond: 'clear' } }), 'Clear');
  /* neither half a wet one, but rain at some time of the two likely */
  assert.equal(dayWords({ ...day('partly', 'cloudy', 52), pRain: 74, hi: 6 }), 'Partly cloudy, rain likely');
  /* from the chance on from which the words of the page say it too (howDry) */
  assert.deepEqual([44, 45, 69, 70].map((pRain) => dayWords({ ...day('partly', 'cloudy', 30), pRain, hi: 6 })), ['Partly cloudy', 'Partly cloudy, rain possible', 'Partly cloudy, rain possible', 'Partly cloudy, rain likely']);
  assert.equal(dayWords({ ...day('partly', 'cloudy', 52), pRain: 74, hi: 0 }), 'Partly cloudy, snow likely');
  assert.equal(dayWords({ ...day('partly', 'cloudy', 30), pRain: 40, hi: 6 }), 'Partly cloudy');
});

/* a place abroad: hourly to 54 hours, then three- and six-hourly, on the clock of New York */
function abroad(t2, rain = () => 0, chance = (t) => (rain(t) > 0 ? 90 : 5)) {
  const from = utc('2026-12-26T00:00'), hs = [...Array.from({ length: 55 }, (_, i) => i), ...Array.from({ length: 30 }, (_, i) => 57 + 3 * i), ...Array.from({ length: 4 }, (_, i) => 150 + 6 * i)];
  const times = hs.map((h) => from + h * H), span = hs.map((h, i) => (i ? h - hs[i - 1] : null)), of = (f) => times.map(f);
  const list = (n) => ({
    times: times.slice(0, n), src: times.slice(0, n).map(() => 0), span: span.slice(0, n), p_rain: of(chance).slice(0, n), p_thunder: of(() => null).slice(0, n),
    runs: [{ model: 'mo_global', run: new Date(from).toISOString() }], units: {}, cell: {},
    v: Object.fromEntries(Object.entries({ t2: of(t2), td2: of((t) => t2(t) - 3), rh2: of(() => 70), wind10: of(() => 8), gust10: of(() => 15), wdir10: of(() => 240), mslp: of(() => 1015),
      precip_rate: of(rain), precip_step: of((t, i) => rain(t) * (span[i] || 0)), snow_rate: of(() => 0), snow_step: of(() => 0), tcc: of(() => 60), vis: of(() => 20) }).map(([k, xs]) => [k, xs.slice(0, n)])),
  });
  return { location: { name: 'New York', lat: 40.7, lon: -74, country: 'US', region: 'United States', zone: 'America/New_York', metres: 10 }, world: true, forecast: list(55), outlook: list(times.length),
    now: null, nowcast: null, nova: null, frost: null, observed: null, past: [], yesterday: null };
}

test('what the airports round a place abroad report is its present, whatever the forecast\'s hour has', () => {
  const at = utc('2026-12-26T15:10'), said = { valid: new Date(at).toISOString(), t2: -4.2, td2: -5, rh2: 94, wind10: 12, gust10: 20, wdir10: 40, mslp: 1002, tcc: 100, lcc: 100, mcc: 20, hcc: 0, vis: 6, fog: 0, radar: 0.6, snow: 1, airports: { n: 8, km: 14 } };
  const page = (now) => shape({ ...abroad(() => 1), now }, at).now;
  const snow = page(said);
  assert.deepEqual([snow.t2, snow.rh, snow.cond, snow.airports.km], [-4.2, 94, 'snow', 14]);  // the hour is dry: what falls is what they report
  assert.equal(page({ ...said, radar: 0, snow: 0 }).cond, 'overcast');
  /* with its layers: high cloud alone is not a grey day, as it is not in the hours */
  assert.equal(page({ ...said, radar: 0, snow: 0, tcc: 96, lcc: 3, mcc: 0, hcc: 95, vis: 10 }).cond, 'partly');
  assert.equal(page(null).airports, null); assert.equal(page(null).t2, 1);
});

test('a place abroad has its days by its own midnight, and its evening\'s weather from the evening', () => {
  /* a warm hour at 23:00 of the 26th there (04:00 UTC on the 27th) belongs to the 26th */
  const peak = utc('2026-12-27T04:00'), now = utc('2026-12-26T15:00');
  const m = shape(abroad((t) => (t === peak ? 12 : 5)), now);
  const days = m.outlook.days.map((d) => [d.day, d.hi]);
  assert.deepEqual(days[0], ['2026-12-26', 12]);
  assert.ok(days[1][1] < 12);
  assert.equal(clockZone(), 'Europe/London', 'and the page\'s clock is put back');
  /* rain at three in the morning does not make the evening before it wet */
  const wet = utc('2026-12-28T09:00'), m2 = shape(abroad(() => 5, (t) => (Math.abs(t - wet) <= H ? 3 : 0)), now);
  inZone('America/New_York', () => {
    const evening = weatherBetween(m2, atClock('2026-12-27', 18), atClock('2026-12-28', 0), now);
    assert.ok(evening.pRain < 20, `${evening.pRain}`); assert.ok(!/rain|shower/i.test(evening.cond), evening.cond);
  });
});
