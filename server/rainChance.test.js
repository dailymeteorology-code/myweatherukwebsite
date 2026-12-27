/* The chance of rain of a longer time from that of its hours (src/lib/rainChance.js): node --test server/rainChance.test.js */
import test from 'node:test';
import assert from 'node:assert/strict';
import { chanceIn, chanceOver } from '../src/lib/rainChance.js';

const near = (a, b, e = 0.5) => assert.ok(Math.abs(a - b) <= e, `${a} is not ${b}`);
const hours = (...ps) => ps.map((p) => ({ p, span: 1 }));

test('one step has its own chance, none has none', () => {
  assert.equal(chanceOver([]), null);
  assert.equal(chanceOver([{ p: null, span: 1 }]), null);
  near(chanceOver(hours(37)), 37, 1e-9);
  near(chanceOver([{ p: null, span: 1 }, { p: 20, span: 3 }]), 20, 1e-9);
});

test('a day is likelier to see rain than its likeliest hour, and less so than if its hours knew nothing of one another', () => {
  for (const p of [1, 2, 5, 10, 20]) {
    const day = chanceOver(hours(...Array(24).fill(p))), alone = 100 * (1 - (1 - p / 100) ** 24);
    assert.ok(day > p && day < alone, `${p}: ${day}`);
  }
  near(chanceOver(hours(...Array(24).fill(5))), 50);
  near(chanceOver(hours(...Array(12).fill(10))), 51.7);
  near(chanceOver([{ p: 40, span: 12 }, { p: 40, span: 12 }]), 61.6);
});

test('never less than the likeliest of them, nor more than certain, whatever comes before or after', () => {
  const some = [0, 0.4, 3, 10, 25, 50, 75, 90, 99.5, 100];
  for (const a of some) for (const b of some) for (const c of some) for (const span of [1, 3, 6, 12]) for (const days of [0, 5, 9]) {
    const all = chanceOver([{ p: a, span }, { p: b, span }, { p: c, span }], days);
    assert.ok(all >= Math.min(Math.max(a, b, c), 99.9) - 1e-9 && all <= 100, `${a} ${b} ${c}, ${days} days ahead: ${all}`);
  }
});

test('further ahead the steps of a day are more alike, and rain at some time of it is less likely', () => {
  const day = (p, days) => chanceOver([{ p, span: 12 }, { p, span: 12 }], days);
  for (const p of [20, 40, 60, 80]) {
    assert.equal(day(p, 3.5), day(p));                                 // to the fourth day as today
    assert.ok(day(p, 6.5) < day(p) - 1 && day(p, 6.5) > day(p, 9.5) + 1, `${p}: ${day(p)} ${day(p, 6.5)} ${day(p, 9.5)}`);
    assert.equal(day(p, 9.5), day(p, 14));                             // from the tenth on all the same
  }
  near(day(40, 6.5), 59.2);
  near(day(40, 9.5), 56.8);
  /* the page has a step of six hours as two of three: the half-day is about the same out of either */
  for (const days of [7, 8.5, 10]) for (const p of [10, 25, 40, 55, 70, 85]) {
    const six = chanceOver([{ p, span: 6 }, { p, span: 6 }], days), three = chanceOver(Array(4).fill({ p: Math.round(chanceIn(p, 0.5)), span: 3 }), days);
    near(three, six, 3.2);
  }
});

test('an hour gone by that had rain settles it, a dry one leaves it to the others', () => {
  assert.equal(chanceOver(hours(100, 5, 5)), 100);
  assert.equal(chanceOver(hours(5, 100, 5)), 100);
  assert.equal(chanceOver(hours(0, 0, 0)), 0);
  near(chanceOver(hours(0, 0, 30)), 30, 1e-9);
});

test('a likelier hour does not make the day less likely (by more than the one after it is then likelier wet with it)', () => {
  for (let i = 0; i < 6; i++) {
    let was = -1;
    for (let p = 0; p <= 100; p += 2) {
      const day = chanceOver(hours(...[20, 45, 10, 60, 5, 30].map((x, k) => (k === i ? p : x))));
      assert.ok(day >= was - 1.5, `hour ${i} at ${p}: ${day} after ${was}`);
      was = day;
    }
  }
});

test('a part of a step has more than its share of the chance, and never more than all of it', () => {
  assert.equal(chanceIn(null, 0.5), null);
  near(chanceIn(24.2, 1 / 3), 12.2, 0.3);
  for (const p of [0, 5, 40, 80, 100]) {
    near(chanceIn(p, 1), Math.min(p, 99.9), 1e-9);
    assert.equal(chanceIn(p, 0), 0);
    for (const part of [1 / 6, 1 / 3, 1 / 2, 2 / 3]) assert.ok(chanceIn(p, part) <= p && chanceIn(p, part) >= Math.min(p, 99.9) * part - 1e-9);
  }
});
