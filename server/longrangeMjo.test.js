/* What the MJO page says (src/components/modeldata/longrange/mjo.js): node --test server/longrangeMjo.test.js
   26 Dec 2026, the user: "Make each Long Range forecast and model much much better." */
import test from 'node:test';
import assert from 'node:assert/strict';
import { PLACES, ready, pct, placeOf, mjoWords, measuredWords, ukRows, inWinter, pathOf } from '../src/components/modeldata/longrange/mjo.js';

const record = { starts: 327, from: '2020-10-31', hit: [84, 64, 54, 45, 43], base: [41, 39, 40, 37, 41] };
const week = (n, p, top, usual = [39, 16.5, 13.9, 19.7, 11]) => ({ week: n, from: `2026-12-${26 + n - 1}T00:00Z`, to: '2027-01-02T00:00Z', at: [0.5, 0.6], p, usual, top });
const day = (iso, a, b) => [iso, a, b, 0, Math.hypot(a, b)];

test('ready only with the five chances', () => {
  assert.equal(ready({ gefs: { weeks: [week(1, [72, 0, 12, 16, 0], 0)], members: [[[0, 0]]] } }), true);
  assert.equal(ready({ gefs: { members: [[[0, 0]]], mean: [[0, 0]] } }), false);              // what the server sent before
  assert.equal(ready(undefined), false);
});

test('where an index is: weak inside the circle, or one quarter of the diagram', () => {
  assert.equal(placeOf(0.4, 0.5), 0);
  const at = { indian: [-0.5, -1.5, 0.5, -1.5], indonesia: [1.5, -0.5, 1.5, 0.5], wpac: [0.5, 1.5, -0.5, 1.5], west: [-1.5, 0.5, -1.5, -0.5] };
  for (const [id, [a, b, c, d]] of Object.entries(at)) for (const [x, y] of [[a, b], [c, d]]) assert.equal(PLACES[placeOf(x, y)].id, id);
});

test('a week in words: how sure, what is usual, the next most likely and the record', () => {
  assert.deepEqual(mjoWords(week(1, [72.4, 0, 11.5, 16.1, 0], 0), record), {
    title: 'Likely weak', chance: 'The chance is 72%. At this time of year it is usually 39%.', next: 'Next most likely: over the western Pacific, 16% (usually 20%).',
    record: 'The likeliest was right in 8 of 10 past forecasts this far ahead; a guess from recent years, in 4.' });
  assert.deepEqual(mjoWords(week(5, [33.6, 44, 13.5, 1.5, 7.4], 1), record), {
    title: 'Most likely over the Indian Ocean', chance: 'The chance is 44%. At this time of year it is usually 17%.', next: 'Next most likely: weak, 34% (usually 39%).',
    record: 'The likeliest was right in 4 of 10 past forecasts this far ahead, about as often as a guess from recent years.' });
  assert.equal(mjoWords(week(1, [1, 0.2, 1, 97.6, 0.2], 3)).title, 'Almost certainly over the western Pacific');
  assert.equal(mjoWords(week(1, [1, 0.2, 1, 97.6, 0.2], 3)).next, null);                      // nothing else worth naming
  assert.equal(mjoWords(week(2, [10, 0, 0, 2, 88], 4)).title, 'Very likely over the Americas and Africa');
  assert.equal(mjoWords(week(2, [10, 0, 0, 2, 88], 4)).record, null);
});

test('no chance is said to be nothing or certain', () => {
  assert.deepEqual([0.04, 0.99, 1.2, 98.9, 99.4].map(pct), ['under 1%', 'under 1%', '1%', '99%', 'over 99%']);
});

test('a measured day', () => {
  assert.equal(measuredWords(day('2026-12-14', 0.981, -2.797)), 'Measured on 14 Dec: over the Indian Ocean, strength 3.0.');
  assert.equal(measuredWords(day('2026-12-24', 0.421, -0.114)), 'Measured on 24 Dec: weak.');
  assert.equal(measuredWords(undefined), '');
});

test('the UK: only what is clear, the likelier way round, and in winter only', () => {
  const T = ukRows({ since: 1974, weeks: [199, 178, 217, 153], n: [null, 58, 42, 41], t: [59, null, 42, null] });
  assert.equal(T.weeks, 747);
  assert.deepEqual(T.rows.map((r) => [r.name, r.wind, r.temp]), [
    ['Indian Ocean', 'no clear link', 'warmer in 59 of 100'], ['Indonesia', 'stronger in 58 of 100', 'no clear link'],
    ['Western Pacific', 'weaker in 58 of 100', 'colder in 58 of 100'], ['Americas and Africa', 'weaker in 59 of 100', 'no clear link']]);
  assert.equal(ukRows(undefined), null);
  assert.deepEqual(['2026-10-28', '2026-10-30', '2027-03-27', '2027-03-30', '2027-07-01'].map((d) => inWinter({ from: `${d}T00:00Z` })), [false, true, true, false, false]);
});

test('the forecast goes on from the last day measured, week by week', () => {
  const days = Array.from({ length: 34 }, (_, i) => new Date(Date.UTC(2026, 11, 26 + i)).toISOString().slice(0, 10));
  const fc = { run: '2026-12-25T00:00Z', days, mean: days.map((_, i) => [i / 10, 0]), weeks: [1, 2, 3, 4, 5].map((n) => ({ week: n })) };
  const all = pathOf(fc, '2026-12-24'), late = pathOf(fc, '2026-12-28');
  assert.equal(all.length, 34);
  assert.deepEqual([0, 6, 7, 13, 14, 27, 28, 33].map((i) => all[i].week), [0, 0, 1, 1, 2, 3, 4, 4]);
  assert.equal(new Date(late[0].ms).toISOString().slice(0, 10), '2026-12-29');
  assert.equal(late[0].i, 3);
});
