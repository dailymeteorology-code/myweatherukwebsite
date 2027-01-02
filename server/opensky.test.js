/* Where the moon stands on Location Weather's page (src/components/location/scene/openSky.js). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { nearestOpen } from '../src/components/location/scene/openSky.js';

const phone = { W: 390, H: 844, low: 650 }, cards = [{ l: 10, t: 6, r: 380, b: 50 }, { l: 18, t: 100, r: 270, b: 162 }, { l: 12, t: 182, r: 183, b: 222 }, { l: 12, t: 240, r: 378, b: 840 }];
const clears = ([x, y], r) => cards.every((q) => Math.hypot(Math.max(q.l - x, 0, x - q.r), Math.max(q.t - y, 0, y - q.b)) >= r - 0.01);

test('the moon keeps its true place where nothing covers it', () => {
  assert.deepEqual(nearestOpen([], [200, 300], 30, phone), [200, 300]);
  assert.deepEqual(nearestOpen(cards, [330, 120], 30, phone), [330, 120]);
});

test('behind a card it stands at the nearest open place, touching nothing', () => {
  const at = nearestOpen(cards, [257, 400], 30, phone);
  assert.ok(at && clears(at, 30), String(at));
  assert.ok(at[1] < 240 && at[0] > 183);
});

test('a page with no room leaves it alone', () => assert.equal(nearestOpen([{ l: 0, t: 0, r: 390, b: 844 }], [200, 300], 30, phone), null));
