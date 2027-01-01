/* What the 1-month and the 3-month outlook say (src/components/modeldata/longrange/monthly.js), worked out from what the server sends. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { areaOf, shownNothing, leansOneWay, sideOf, monthSays, monthRecord, seasonSignals, longTest, skillLevel, knownDays, rangeLabel, seasonLabel, skillRows, changeRows, daysOf, spells, halves } from '../src/components/modeldata/longrange/monthly.js';
import { threeChances, showsGrey, NOTHING } from '../src/components/modeldata/longrange/weekly.js';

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
  assert.equal(shownNothing({ gain: 0.2, record: rec({ ...R, rpss: 0.02, sure: false }, { ...R, sure: true }) }, 'uk'), true);       // a gain that could be luck
  assert.equal(shownNothing({ gain: 0.2, record: rec({ ...R, rpss: 0.02, sure: false }, { ...R, sure: true }) }, 'eu'), false);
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

test('the amount is given only where the sentence says which way', () => {
  for (const [k, c] of [['t', { up: 78, anom: 0.82, mid: 60 }], ['w', { up: 52, anom: 1, mid: 60 }], ['t', { up: 53, anom: 0.1, mid: 75 }], ['p', { nothing: true, up: 80, anom: 30 }], ['w', { up: 11, anom: -8.4, mid: 60 }]]) {
    assert.equal(leansOneWay(k, c), monthSays(k, c).includes(' than normal, by about '), `${k} ${JSON.stringify(c)}`);
  }
  assert.equal(leansOneWay('t', null), false);
});

test('nothing further down the page leans where the answer at the top does not', () => {
  const none = { days: true, up: 55, anom: 4, mid: 60 }, wet = { days: true, up: 64, anom: 14, mid: 65 }, dry = { days: true, up: 30, anom: -14, mid: 65 };
  assert.equal(sideOf('p', none, 'hi'), 'mid');                 // "no clear signal", though a wet season has a chance of 25%
  assert.equal(sideOf('p', none, 'both'), 'both');
  assert.deepEqual(['hi', 'mid', 'both'].map((x) => sideOf('p', wet, x)), ['hi', 'hi', 'hi']);
  assert.equal(sideOf('p', dry, 'mid'), 'lo');
  // a tile gives the chance of that side as well ("Wet 25%"): it has to be above the normal one
  assert.deepEqual(['hi', 'mid', 'both', 'lo'].map((x) => sideOf('p', wet, x, true)), ['hi', 'mid', 'hi', 'mid']);
  assert.equal(sideOf('p', none, 'hi', true), 'mid');
  // a period not made from its days has no such answer: as its chances lean
  assert.deepEqual([sideOf('p', { up: 55, anom: 4, mid: 60 }, 'hi'), sideOf('p', null, 'mid')], ['hi', 'mid']);
});

test('the record names a gain only where there is one', () => {
  assert.equal(monthRecord('t', { record: rec(R) }, 'uk'), 'Right about warmer or colder than normal in 8 of 10 past forecasts. Out by 0.7 °C on average; a guess from recent years, by 0.8 °C.');
  const p = { rpss: 0.115, hit: 64, guess: 52, out: 29, out_recent: 33 };
  assert.equal(monthRecord('p', { record: rec(p) }, 'eu'), 'Right about wetter or drier than normal in 6 of 10 past forecasts. Out by 29% on average; a guess from recent years, by 33%.');
  // 0.83 against 0.85 would read "0.8 against 0.9": a gain that the rounding made
  assert.match(monthRecord('t', { record: rec({ rpss: 0.2, hit: 79, guess: 80, out: 0.83, out_recent: 0.85 }) }, 'uk'), /8 of 10 past forecasts, about as often as a guess from recent years\.$/);
  assert.match(monthRecord('w', { nothing: true, record: rec({ rpss: 0, hit: 53, guess: 61, out: 13, out_recent: 13 }) }, 'uk'), /5 of 10 past forecasts, about as often as a guess/);
  assert.equal(monthRecord('t', {}, 'uk'), null);
  // out by as much as the guess, but more often on the right side: only what is better is said
  assert.equal(monthRecord('w', { record: rec({ rpss: 0.037, hit: 59, guess: 52, out: 7, out_recent: 7 }) }, 'uk'), 'Right about windier or calmer than normal in 6 of 10 past forecasts; a guess from recent years, in 5 of 10.');
});

test('the three months name what they rest on, the strongest first', () => {
  const at = (parts, x = {}) => ({ up: 70, mid: 60, anom: 1, parts, ...x });
  assert.deepEqual(seasonSignals({ t: at({ warming: 0.58, first: -0.3 }), p: at({ first: 13.4 }), w: at({ first: -6.6 }) }, 'January'), [
    'What is known of January: +15% rain over the three months', 'What is known of January: −7% wind over the three months',
    'The warming climate: +0.6 °C against the 1991–2020 normal', 'What is known of January: −0.3 °C over the three months']);
  // what hardly moves it is no signal, and a weather for which no forecast is given has no say
  assert.deepEqual(seasonSignals({ t: at({ warming: 0.58, first: -0.01 }), p: at({ first: 13 }, { nothing: true }), w: at({ first: 1 }) }, 'May'), ['The warming climate: +0.6 °C against the 1991–2020 normal']);
  assert.deepEqual(seasonSignals({ t: at({ warming: 0.05 }), p: null, w: at({}) }, 'May'), []);
  assert.deepEqual(seasonSignals({}, 'May'), []);
});

test('the longer test of the temperature, in two sentences', () => {
  const s = longTest({ from: '2011', n: 180, uk: { old: 0.03, new: 0.175, recent: 0.041 }, eu: { old: 0.141, new: 0.14, recent: 0.079 } });
  assert.equal(s.length, 2);
  assert.match(s[0], /since 2011, each time knowing only the years before\. For the UK it was 18% better than the normal chances; a guess from recent years was 4% better, and this outlook as it was before 26 December 2026 was 3% better\.$/);
  assert.equal(s[1], 'For Europe as a whole it was 14% better, against 8% for a guess from recent years and 14% for the outlook as it was.');
  assert.deepEqual([longTest(undefined), longTest({ uk: { new: 0 } })], [[], []]);
});

test('the levels, and the days of the month', () => {
  assert.deepEqual([null, -0.1, 0.02, 0.05, 0.1, 0.4].map((r) => skillLevel(r).word), ['Not tested yet', 'Very low', 'Low', 'Modest', 'Fair', 'Good']);
  assert.deepEqual(knownDays({ days: 31, gone: 0, near: 7, far: 21, beyond: 3 }).map(([, n, id]) => [id, n]), [['near', 7], ['far', 21], ['beyond', 3]]);
  assert.deepEqual(knownDays(undefined), []);
  assert.equal(rangeLabel([-7, 0]), 'The month, once it has begun');
  assert.equal(rangeLabel([1, 10]), 'The month, 1 to 10 days before it');
  assert.deepEqual([[-7, 0], [11, 24]].map(seasonLabel), ['The three months, once begun', 'The three months, 11 to 24 days before']);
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
  // the three months with their own record: it takes the place of the older one
  const luck = { ...R, rpss: 0.02, sure: false };
  sea.three = { record: { t: [g([-7, 0], R), g([1, 10], R)], p: [g([-7, 0], R), g([1, 10], luck)], w: [g([-7, 0], R), g([1, 10], R)] },
    later: { t: [g(null, R), g(null, R)], p: [g(null, none), g(null, none)], w: [g(null, none), g(null, none)] }, against_old: { t: [{ n: 179, uk: [0.111, 0.391], eu: [0.235, 0.301] }], p: [{ n: 168, uk: [0.004, 0.015], eu: [0.002, 0.022] }], w: [] } };
  const now = skillRows(sea, 'uk');
  assert.deepEqual(now.map((r) => r.id), ['next30', 'month0', 'month1', 'season0', 'season1', 'later']);
  assert.deepEqual(now.slice(3).map((r) => [r.t.none, r.p.none, r.w.none]), [[false, false, false], [false, true, false], [false, true, true]]);
  assert.deepEqual(changeRows(sea).map((r) => [r.id, r.label, r.n]), [['t', 'Temperature, the month ahead', 184], ['p', 'Rain, the month ahead', 184], ['st', 'Temperature, the three months', 179], ['sp', 'Rain, the three months', 168]]);
});

test('the grey key is shown only when the map has grey in it, its corners too', () => {
  const on = (grey, aspect = 1) => showsGrey('uk', { value: (la, lo) => (grey(la, lo) ? NOTHING : 1) }, aspect);
  assert.equal(on(() => false), false);
  assert.equal(on((la, lo) => lo > 20), false);                                   // far from the UK
  assert.equal(on((la, lo) => la < 55 && lo > -3), true);
  assert.equal(on((la, lo) => lo > 6), true);                                     // the square map of the UK goes on past the box it must show, to 2.6E
  assert.equal(on((la, lo) => lo > 6, 1.6), false);                               // a tall one does not
  assert.equal(on((la, lo) => Math.hypot(la - 54, lo + 2) < 0.2), false);         // a point of it is no patch
  assert.equal(showsGrey('uk', null), false);
  /* a map drawn on the land alone: grey over the sea is not on it */
  const land = { value: () => NOTHING, landOnly: true };
  assert.deepEqual([() => false, () => true, (x, y) => x > 20 && y > 20, null].map((of) => showsGrey('uk', land, 1, () => of)), [false, true, true, true]);
});

/* 1 Jan 2027, the user: "January looks to be a quite cold month and it says only 5% chance": the 5% was of a month among the coldest fifth */
const D = (d) => Date.parse(`2027-01-${String(d).padStart(2, '0')}T00:00Z`);
test('the days of a period are found in the server\'s, whatever day those begin on', () => {
  const daily = { from: '2026-12-30', t: ['a', 'b', 'c', 'd', 'e'] }, at = (b) => (b === 'd' ? null : b.charCodeAt(0));
  assert.deepEqual(daysOf(daily, '2027-01-01', '2027-01-09', at), [[D(1), 99], [D(3), 101]]);      // a day without a value is left out
  assert.deepEqual(daysOf(null, '2027-01-01', '2027-01-09', at), []);
});

test('the cold and the mild stretch are named with their days and their mean', () => {
  const days = [-2, -2, -3, -1, 2.5, 0.2, -0.6, 1, 1, 1, 1].map((v, i) => [D(i + 1), v]);
  const s = spells(days);
  assert.deepEqual(s.lo, [D(1), D(4), -2]);
  assert.deepEqual(s.hi, [D(8), D(11), 1]);
  assert.deepEqual(spells([[D(1), 0.3], [D(2), -0.4]]), { lo: null, hi: null });                  // near normal: nothing to name
  assert.deepEqual(spells([[D(1), -2], [D(5), -2]]).lo, [D(1), D(1), -2]);                         // not across days that are missing
});

test('the chance of each side of normal adds up, and is never none or all', () => {
  assert.equal(halves('t', { up: 80.4 }), 'Colder than normal: 20%. Warmer: 80%.');
  assert.equal(halves('w', { up: 99.9 }), 'Calmer than normal: 1%. Windier: 99%.');
  assert.equal(halves('p', { up: 60, nothing: true }), null);
  assert.equal(halves('p', { lo: 20, hi: 30 }), null);
});
