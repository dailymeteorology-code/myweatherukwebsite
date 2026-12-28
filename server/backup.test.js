/* Which backups go: the newest twenty stay, and the last of each day for a month. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { toPrune } from './backup.js';

const at = (day, h) => `2026-${day}T${String(h).padStart(2, '0')}-00-00`;

test('a day of many updates does not push the days before it out', () => {
  const names = [...Array.from({ length: 24 }, (_, i) => at('12-28', 23 - i)), at('12-27', 20), at('12-27', 4), at('12-26', 9)];
  const gone = toPrune(names, 20, 30);
  assert.deepEqual(gone, [at('12-28', 3), at('12-28', 2), at('12-28', 1), at('12-28', 0), at('12-27', 4)]);
});

test('older than the month: gone; keep 0: all stay', () => {
  const names = Array.from({ length: 28 }, (_, i) => at(`11-${String(28 - i).padStart(2, '0')}`, 5));
  assert.deepEqual(toPrune(names, 2, 10), names.slice(10));
  assert.deepEqual(toPrune(names, 0, 10), []);
});
