/* A place's own look back at 2026: counting its days, what is held back, and the words made of them. node --test server/climate/year.test.js */
import test from 'node:test';
import assert from 'node:assert/strict';
import { countDays, figuresOf, hold, holdOf, kmTo, longestRun, postsOf, shareBelow, squareAt } from './yearStats.js';
import { nearestAirport, stormOn } from './year.js';
import { bathsOf, cardOf, character, notes, rankWords, slidesOf, stoodOut, unitsFor, yearSaid } from '../../src/lib/yearWords.js';

const day = (n) => new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10);

test('the longest run of days, and the first of two as long', () => {
  const D = Array.from({ length: 10 }, (_, k) => [day(k), 5, 1, [0, 3, 0, 0, 0, 2, 0, 0, 0, 4][k]]);
  const run = longestRun(D, ([, , , q]) => q < 1);
  assert.deepEqual([run.n, run.from, run.to], [3, day(2), day(4)]);
});

test('a day without a reading is counted as neither wet nor dry, and ends a dry spell', () => {
  const c = countDays([[day(0), 26, 12, 0], [day(1), 31, 21, null], [day(2), 24.9, -0.1, 12.4], [day(3), -1, -6, 0.9]]);
  assert.equal(c.over25, 2); assert.equal(c.over30, 1); assert.equal(c.tropical, 1); assert.equal(c.frosts, 2); assert.equal(c.ice, 1);
  assert.equal(c.wet, 1); assert.equal(c.dry, 2); assert.equal(c.knownRain, 3); assert.equal(c.known, 4);
  assert.deepEqual(c.hottest, { day: day(1), v: 31 }); assert.deepEqual(c.coldest, { day: day(3), v: -6 }); assert.deepEqual(c.wettest, { day: day(2), v: 12.4 });
  assert.equal(c.dryRun.n, 1);
});

test('no count of wet days for a place the radar does not reach', () => {
  const c = countDays(Array.from({ length: 365 }, (_, k) => [day(k), 10, 4, null])), f = figuresOf(c, 8.4, 1185, 365);
  assert.equal(f.wet, null); assert.equal(f.dry, null); assert.equal(f.wettest, null); assert.equal(f.rain, 1185); assert.equal(f.frosts, 0);
});

test('a share of towns: those below, and half of those level', () => {
  assert.equal(shareBelow([1, 2, 3, 4], 5), 1); assert.equal(shareBelow([1, 2, 3, 4], 0), 0); assert.equal(shareBelow([2, 2, 2, 2], 2), 0.5);
});

test('a coastal town beside an airport with a sea breeze does not get the heat put on twice', () => {
  const i = squareAt(54.597, -5.93), h = holdOf(54.597, -5.93, i, 2026);
  assert.ok(h.near.length >= 2); assert.equal(h.hi, 30.8);
  const [hi] = hold(h, 5, 34.1, 15, () => [24, 14]);
  assert.ok(hi < 30 && hi > 27, String(hi));                         // the airports' 24, the places' own difference, and 4 at most
  assert.equal(hold(h, 5, 24.5, 15, () => [24, 14])[0], 24.5);       // an ordinary day is left as it is
  assert.equal(hold(h, 5, null, null, () => [null, null])[0], null);
  assert.ok(hold(h, 0, 5, -14, () => [5, -3])[1] >= -9);
});

test('no English place hotter than the hottest measured', () => {
  const at = [51.9, -2.27], h = holdOf(...at, squareAt(...at), 2026);
  assert.equal(hold(h, 7, 39.4, 20, () => [38, 20])[0], 38.2);
});

test('the airport near by, and none where there is none', () => {
  const list = postsOf(2026), gusts = (a) => !!a.gust;
  assert.equal(nearestAirport(list, 51.886, -0.521, gusts).name, 'Luton Airport'); assert.equal(nearestAirport(list, 56.8, 3, gusts), null);
  assert.ok(postsOf(2026).length > 50);
  assert.ok(Math.abs(kmTo(51.5, 0, { lat: 51.6, lon: 0 }) - 11.1) < 0.1);
  assert.equal(stormOn('2026-10-24'), 'Boelo'); assert.equal(stormOn('2026-07-24'), null);
});

const M = (off) => Array.from({ length: 12 }, () => ({ mean: 10 + off, normal: 10, off, hi: 14, lo: 6, hiN: 13, loN: 6, rain: 50, rainN: 50 }));
const place = (more = {}) => ({ name: 'Testham', year: 2026, areaName: 'Midlands', own: ['2026-12'], temp: { mean: 11, normal: 10, off: 1, region: { high: true, rank: 1, joint: false, of: 143, since: 1884, value: 11, normal: 10 } }, rain: { total: 600, normal: 600, share: 1 },
  sun: { best: { m: 6, h: 250 } }, months: M(1), wind: null, snow: null, towns: { n: 3000, below: { over25: 0.5, wet: 0.5, frosts: 0.5, span: 0.5, mean: 0.5, hottest: 0.4 } },
  days: { hottest: { day: '2026-07-01', v: 30.6 }, coldest: { day: '2026-01-06', v: -5.2 }, warmNight: { day: '2026-07-02', v: 18 }, wettest: { day: '2026-06-02', v: 30 }, wet: 110, dry: 255, dryRun: { n: 20, from: '2026-07-01', to: '2026-07-20' }, wetRun: { n: 3 }, frosts: 20, ice: 0, over25: 12, over30: 1, tropical: 0 }, daily: [], ...more });
const C = unitsFor();

test('the slides: seven to ten, the place first and the card last', () => {
  const ids = slidesOf(place(), C).map((s) => s.id);
  assert.deepEqual(ids, ['open', 'hot', 'summer', 'cold', 'rain', 'wettest', 'rank', 'who', 'end']);
});

test('what a place had none of is left out, and the card still has its six figures', () => {
  const p = place(), d = { ...p, days: { ...p.days, over25: 0, over30: 0, wet: null, dry: null, wettest: null, dryRun: null, wetRun: null } }, ids = slidesOf(d, C).map((s) => s.id);
  assert.ok(!ids.includes('summer') && !ids.includes('rain') && !ids.includes('wettest')); assert.ok(ids.length >= 6);
  assert.ok(cardOf({ ...d, wind: { airport: 'X', km: 5, mph: 60, day: '2026-03-24', storm: null } }, C).length >= 6);
  for (const s of slidesOf(d, C)) assert.ok(!/undefined|null|NaN/.test(Object.values(s).join(' ')), s.id);
  assert.ok(!/undefined|null|NaN/.test([...stoodOut(d, C, 9), ...yearSaid(d, C), ...notes(d)].join(' ')));
});

test('the words say the numbers', () => {
  const d = place();
  assert.equal(yearSaid(d, C)[0], 'The average temperature was 11.0°C, 1.0°C warmer than normal.');
  assert.match(yearSaid(place({ temp: { ...d.temp, off: -0.4 } }), C)[0], /0\.4°C colder than normal/);
  assert.match(yearSaid(d, unitsFor({ temperature: 'fahrenheit' }))[0], /51\.8°F, 1\.8°F warmer/);
  assert.equal(rankWords(d).big, 'The warmest');
  assert.equal(rankWords(place({ temp: { ...d.temp, region: { ...d.temp.region, rank: 3 } } })).big, 'Third warmest');
  assert.equal(rankWords(place({ temp: { ...d.temp, region: { ...d.temp.region, rank: 40 } } })).big, '40 of 143');
  assert.equal(bathsOf(1), 2); assert.equal(C.deg(-0.3), '0°C'); assert.equal(C.deg(-5.2), '−5°C');
});

test('the sort of year: only what stands well out, and nothing until the towns are counted', () => {
  const d = place();
  assert.equal(character({ ...d, towns: null }), null); assert.equal(character(d).key, 'middle');
  const wet = character({ ...d, towns: { n: 3000, below: { ...d.towns.below, wet: 0.96 } } });
  assert.equal(wet.key, 'puddle'); assert.match(wet.text, /96%/);
  assert.match(character({ ...d, towns: { n: 3000, below: { ...d.towns.below, over25: 1 } } }).text, /99%/);      // never "more than 100%"
});

test('provisional for as long as a month is our own', () => {
  assert.match(notes(place())[1], /^December is provisional/); assert.equal(notes(place({ own: [] })).length, 1);
});
