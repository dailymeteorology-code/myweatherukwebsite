/* What falls in the unit people know it by (src/lib/location/fall.js): rain in mm, snow and sleet in cm lying, hail in inches. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fallText, fallen, inHour, perHour } from '../src/lib/location/fall.js';

const U = { precipUnit: 'mm' }, IN = { precipUnit: 'in' };
test('each kind has its own unit', () => {
  assert.deepEqual(fallen({ kind: 'rain', mm: 12.3, cm: 0 }, U), ['12', 'mm']);
  assert.deepEqual(fallen({ kind: 'snow', mm: 12, cm: 6.72 }, U), ['6.7', 'cm']);
  assert.deepEqual(fallen({ kind: 'sleet', mm: 3, cm: 0.02 }, U), ['0', 'cm']);
  assert.deepEqual(fallen({ kind: 'ice', mm: 1.2, cm: 0 }, U), ['1.2', 'mm']);
  assert.deepEqual(fallen({ kind: 'ice', cond: 'hail', mm: 5.08, cm: 0 }, U), ['0.20', 'in']);
  assert.deepEqual(fallen({ kind: 'snow', mm: 12, cm: 5.08 }, IN), ['2.0', 'in']);
});
test('rain that turns to snow has both', () => {
  assert.equal(fallText({ kind: 'snow', mm: 10, snow: 2, cm: 1.3 }, U), '8.0 mm of rain, 1.3 cm of snow');
  assert.equal(fallText({ kind: 'snow', mm: 5, snow: 4.8, cm: 3 }, U), '3 cm');
});
test('an hour of snow is never given in mm', () => {
  const h = { kind: 'snow', t2: 0, span: 1, precip: 2, snow: 2, amount: 2, amountSnow: 2 };
  assert.deepEqual(fallen(inHour(h), U), ['1.1', 'cm']);
  assert.deepEqual(fallen(perHour(h), U), ['1.1', 'cm']);
});
