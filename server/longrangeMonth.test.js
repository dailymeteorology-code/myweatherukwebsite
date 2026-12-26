/* What the 1-month outlook says (src/components/modeldata/longrange/monthly.js), worked out from what the server sends. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { areaOf, shownNothing, monthSays, monthRecord, skillLevel, knownDays, rangeLabel, skillRows, changeRows } from '../src/components/modeldata/longrange/monthly.js';
import { threeChances, anyGrey, NO_GAIN } from '../src/components/modeldata/longrange/weekly.js';

const rec = (uk, eu = uk) => ({ n: 183, uk, eu });
const R = { rpss: 0.37, recent: 0.19, hit: 81, guess: 80, out: 0.65, out_recent: 0.82 };

test('whose record a place goes by', () => {
  assert.equal(areaOf({ id: 'uk', name: 'the UK' }), 'uk');                       // a region has no point of its own
  assert.equal(areaOf({ lat: 51.5, lon: -0.1 }), 'uk');
  assert.equal(areaOf({ lat: 53.3, lon: -6.3 }), 'uk');                           // Dublin: nearer to the UK's record than to Europe's
  assert.equal(areaOf({ lat: 48.9, lon: 2.3 }), 'eu');
  assert.equal(areaOf({ lat: 60.4, lon: 5.3 }), 'eu');
});

test('no forecast is given where past ones were no better than the average, by the place or by its area', () => {
  assert.equal(shownNothing({ gain: 0.2, record: rec(R) }, 'uk'), false);
  assert.equal(shownNothing({ gain: 0, record: rec(R) }, 'uk'), true);
  assert.equal(shownNothing({ gain: 0.2, record: rec({ ...R, rpss: -0.008 }, R) }, 'uk'), true);
  assert.equal(shownNothing({ gain: 0.2, record: rec({ ...R, rpss: -0.008 }, R) }, 'eu'), false);
  assert.equal(shownNothing({ gain: null, record: null }, 'uk'), false);
  assert.equal(monthSays('p', { nothing: true, up: 80, anom: 30, mid: 60 }), 'Rain: no better than the average here, this far ahead');
});

test('the sentence says which way, how sure and how much, and claims nothing a number would not show', () => {
  assert.equal(monthSays('t', { up: 78, anom: 0.82, mid: 60 }), 'Likely warmer than normal, by about 0.8 °C');
  assert.equal(monthSays('t', { up: 3, anom: -2.14, mid: 30 }), 'Almost certainly colder than normal, by about 2.1 °C');
  assert.equal(monthSays('p', { up: 62, anom: 21, mid: 60 }), 'Leaning wetter than normal, by about 20%');
  assert.equal(monthSays('w', { up: 11, anom: -8.4, mid: 60 }), 'Very likely calmer than normal, by about 8%');
  assert.equal(monthSays('w', { up: 52, anom: 2, mid: 60 }), 'Wind: no clear signal, it could go either way');
  assert.equal(monthSays('t', { up: 53, anom: 0.1, mid: 75 }), 'Temperature: close to normal is most likely');
  assert.equal(monthSays('t', { up: 70, anom: 0.04, mid: 60 }), 'Temperature: no clear signal, it could go either way');   // it would read "by about 0.0 °C"
  assert.equal(monthSays('p', null), 'Rain: no forecast here');
});

test('the record names a gain only where there is one', () => {
  assert.equal(monthRecord('t', { record: rec(R) }, 'uk'), 'Right about warmer or colder than normal in 8 of 10 past forecasts. Out by 0.7 °C on average; a guess from recent years, by 0.8 °C.');
  const p = { rpss: 0.115, hit: 64, guess: 52, out: 29, out_recent: 33 };
  assert.equal(monthRecord('p', { record: rec(p) }, 'eu'), 'Right about wetter or drier than normal in 6 of 10 past forecasts. Out by 29% on average; a guess from recent years, by 33%.');
  // 0.83 against 0.85 would read "0.8 against 0.9": a gain that the rounding made
  assert.match(monthRecord('t', { record: rec({ rpss: 0.2, hit: 79, guess: 80, out: 0.83, out_recent: 0.85 }) }, 'uk'), /8 of 10 past forecasts, about as often as a guess from recent years\.$/);
  assert.match(monthRecord('w', { nothing: true, record: rec({ rpss: 0, hit: 53, guess: 61, out: 13, out_recent: 13 }) }, 'uk'), /5 of 10 past forecasts, about as often as a guess/);
  assert.equal(monthRecord('t', {}, 'uk'), null);
});

test('the levels, and the days of the month', () => {
  assert.deepEqual([null, -0.1, 0.02, 0.05, 0.1, 0.4].map((r) => skillLevel(r).word), ['Not tested yet', 'Very low', 'Low', 'Modest', 'Fair', 'Good']);
  assert.deepEqual(knownDays({ days: 31, gone: 0, near: 7, far: 21, beyond: 3 }).map(([, n, id]) => [id, n]), [['near', 7], ['far', 21], ['beyond', 3]]);
  assert.deepEqual(knownDays(undefined), []);
  assert.equal(rangeLabel([-7, 0]), 'The month, once it has begun');
  assert.equal(rangeLabel([1, 10]), 'The month, 1 to 10 days before it');
});

test('the three chances are whole fives, none under 5, and make 100', () => {
  assert.deepEqual(threeChances(4.6, 33.1), { lo: 5, mid: 60, hi: 35 });
  for (let a = 0; a <= 100; a += 3) for (let b = 0; a + b <= 100; b += 3) {
    const c = threeChances(a, b);
    assert.equal(c.lo + c.mid + c.hi, 100);
    for (const x of Object.values(c)) assert.ok(x >= 5 && x % 5 === 0, `${a} ${b} ${JSON.stringify(c)}`);
  }
});

test('the accuracy table: a row for each outlook, grey where it was no better, empty where it was never measured', () => {
  const V = { vars: { t_month: { after: { uk: { rpss: 0.033 }, europe: { rpss: 0.1 } } }, t_season: { after: { uk: { rpss: 0.059 }, europe: { rpss: 0.176 } } }, p_season: { after: { uk: { rpss: 0.001 }, europe: { rpss: 0.004 } } } } };
  const old = skillRows({ verification: V }, 'uk');                               // the data as it was before 26 December
  assert.deepEqual(old.map((r) => r.id), ['month', 'season']);
  assert.deepEqual([old[1].t.none, old[1].p.none, old[1].w], [false, true, null]);
  const g = (days, r) => ({ n: 60, days, uk: r, eu: r }), none = { ...R, rpss: -0.008 };
  const sea = {
    verification: V, next30: { vars: { t: { record: rec(R) }, p: { record: rec(none) } } },
    days: { record: { t: [g([-7, 0], R), g([1, 10], R)], p: [g([-7, 0], R), g([1, 10], none)] },
      against_old: { t: [{ days: [-7, 0], n: 43, uk: [0.1, 0.4], eu: [0.2, 0.4] }, { n: 184, uk: [0.119, 0.217], eu: [0.197, 0.29] }], p: [{ n: 184, uk: [0.005, 0.027], eu: [0.007, 0.071] }] } },
  };
  const rows = skillRows(sea, 'eu');
  assert.deepEqual(rows.map((r) => r.id), ['next30', 'month0', 'month1', 'season']);
  assert.deepEqual(rows.map((r) => [r.t.none, r.p.none]), [[false, true], [false, false], [false, true], [false, true]]);
  assert.equal(rows[3].t.rpss, 0.176);
  assert.deepEqual(changeRows(sea).map((r) => [r.id, r.n, ...r.uk]), [['t', 184, 0.119, 0.217], ['p', 184, 0.005, 0.027]]);      // the last entry: all of them
  assert.deepEqual(changeRows({ verification: V }), []);
  assert.deepEqual(skillRows(null, 'uk'), []);
});

test('the grey key is shown only when the map has grey in it', () => {
  const g = { lon0: -60, lat0: 75, d: 3, nx: 36, ny: 16 }, a = new Uint8Array(36 * 16).fill(100), b64 = () => Buffer.from(a).toString('base64');
  assert.ok(100 / 250 * 0.5 - 0.05 > NO_GAIN);
  const box = [-11, 3, 49, 61];
  assert.equal(anyGrey(g, b64(), [-0.05, 0.45], box), false);
  a[0] = 0;                                                                       // far from the UK
  assert.equal(anyGrey(g, b64(), [-0.05, 0.45], box), false);
  a[7 * 36 + 19] = 0;                                                             // 54N, 3W
  assert.equal(anyGrey(g, b64(), [-0.05, 0.45], box), true);
  assert.equal(anyGrey(undefined, undefined, [0, 1], box), false);
});
