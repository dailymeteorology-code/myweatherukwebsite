import test from 'node:test';
import assert from 'node:assert/strict';
import { Rise, SNOW_FIRST, SNOW_MODELS, atStamps, blend, whileFalling, depthSteps, runsFor, runsOfModels, says, sixHourly, windows } from '../src/lib/snowBlend.js';

const H = 3600e3, t = (s) => Date.parse(s), F = (...x) => Float32Array.from(x);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-5, `${a} is not ${b}`);

test('ICON, ECMWF and GFS are the models it begins with, each with an ensemble', () => {
  assert.deepEqual(SNOW_FIRST, ['icon', 'ecmwf', 'gfs']);
  for (const id of SNOW_FIRST) assert.ok(SNOW_MODELS.find((m) => m.id === id).ens);
});

test('the runs a combined forecast is made of, in words', () => {
  const run = (d, h) => `2026-12-${d}T${h}:00:00+00:00`;
  assert.deepEqual(runsOfModels([
    { name: 'ICON', main: run(31, 18), ens: run(31, 18) }, { name: 'ECMWF', main: run(31, 18), ens: run(31, 12) },
    { name: 'GFS', main: '2027-01-01T00:00:00+00:00', ens: run(31, 18) }, { name: 'UKV', main: run(31, 21), ens: null }, { name: 'AIFS', main: null, ens: run(31, 12) }, { name: 'GDPS', main: null, ens: null },
  ]), ['ICON Thu 18Z', 'ECMWF Thu 18Z (ensemble 12Z)', 'GFS Fri 00Z (ensemble Thu 18Z)', 'UKV Thu 21Z', 'AIFS ensemble Thu 12Z']);
});

test('snow that comes after a thaw is counted, old snow is not', () => {
  const r = new Rise(3);
  for (const d of [F(5, 20, NaN), F(1, 18, NaN), F(4, 19, NaN), F(2, 17, NaN)]) r.add(d);
  assert.deepEqual([...r.most], [3, 1, NaN]);
});

test('days of snow add up to any period', () => {
  /* a run with 1 cm in its first hour, 2 in its second...: all of it up to h is h(h+1)/2 */
  const upTo = (h) => (h * (h + 1)) / 2, day = (h) => upTo(h) - upTo(Math.max(0, h - 24));
  for (const [a, b] of [[0, 6], [0, 24], [36, 60], [30, 48], [12, 84], [6, 120]]) {
    near(windows(a, b).reduce((s, [h, w]) => s + w * day(h), 0), upTo(b) - upTo(a));
  }
  assert.deepEqual(windows(36, 60), [[60, 1]]);
});

test('a run that holds the whole period comes before a newer one that began inside it', () => {
  const steps = Array.from({ length: 121 }, (_, i) => i);
  const src = [{ id: 'fine', at: [0, 12], runs: [{ run: '2026-12-31T06:00:00Z', steps }, { run: '2026-12-31T00:00:00Z', steps }] }, { id: 'main', runs: [{ run: '2026-12-31T06:00:00Z', steps }, { run: '2026-12-31T00:00:00Z', steps }] }];
  const day = runsFor(src, t('2027-01-01T00:00Z'), t('2027-01-02T00:00Z'));
  assert.deepEqual(day.map((r) => `${r.id} ${r.run.slice(11, 13)} ${r.first}-${r.last}`), ['main 06 18-42', 'fine 00 24-48', 'main 00 24-48']);
  const today = runsFor(src, t('2026-12-31T00:00Z'), t('2027-01-01T00:00Z'));
  assert.equal(`${today[0].id} ${today[0].run.slice(11, 13)}`, 'fine 00');
  assert.equal(today.at(-1).whole, false);
  assert.deepEqual(runsFor(src, t('2027-01-10T00:00Z'), t('2027-01-11T00:00Z')), []);
});

test('the times it reads: three-hourly over two days, six-hourly beyond', () => {
  const steps = Array.from({ length: 121 }, (_, i) => i);
  assert.deepEqual(depthSteps({ steps, first: 18, last: 30 }), [18, 21, 24, 27, 30]);
  assert.equal(depthSteps({ steps, first: 0, last: 120 }).length, 21);
  assert.deepEqual(sixHourly(t('2027-01-01T01:00Z'), t('2027-01-01T02:00Z')), [t('2027-01-01T00:00Z'), t('2027-01-01T06:00Z')]);
  assert.equal(sixHourly(0, 24 * H)[1], 24 * H);
});

test('every model has the same say, however many members it has', () => {
  const w = says([{ main: 1, members: 40 }, { main: 1, members: 0 }, { main: 0, members: 10 }]);
  for (const [i, n] of [[0, 40], [1, 0], [2, 10]]) near(w[i].main + n * w[i].member, 1 / 3);
  near(w[0].main, 0.25 / 3);
});

test('the middle and the average of the forecasts', () => {
  const three = [F(0, 4, NaN), F(3, 4, NaN), F(9, 10, 6)].map((data) => ({ data, say: 1 / 3 }));
  assert.deepEqual([...blend(three)], [3, 4, 6]);
  near(blend(three, 'average')[0], 4);
  assert.deepEqual([...blend([{ data: F(2), say: 0.5 }, { data: F(6), say: 0.5 }])], [4]);
  /* one model's many members do not outvote another's one run */
  const many = Array.from({ length: 40 }, () => ({ data: F(0), say: 0.5 / 40 }));
  assert.deepEqual([...blend([...many, { data: F(8), say: 0.5 }])], [4]);
  assert.ok(Number.isNaN(blend([{ data: F(NaN), say: 1 }])[0]));
});

test('the timeline climbs while snow falls and is empty when it is dry', () => {
  /* three readings at two places: snow in the first two at one, in the last at the other */
  const one = { say: 1, sum: [F(2, 0), F(5, 0), F(5, 1)], fell: [F(2, 0), F(3, 0), F(0, 1)] };
  const v = whileFalling([one]);
  assert.deepEqual(v.map((x) => [...x]), [[2, 0], [5, 0], [0, 1]]);
  assert.deepEqual(atStamps([0, 6, 12, 18], v, [0, 3, 6, 9, 12, 15, 18, 21]), [0, 1, 2, 3.5, 5, 0.5, 1, 0]);
  /* one place is too little ground when two are asked for */
  assert.deepEqual(atStamps([0, 6, 12, 18], v, [6, 12], 2), [0, 0]);
});

test('the chance on the timeline: how many forecasts have reached the amount', () => {
  const f = (cm) => ({ say: 0.1, sum: [F(cm)], fell: [F(cm)] }), ten = [6, 6, 0, 0, 0, 0, 0, 0, 0, 0].map(f);
  near(whileFalling(ten, { chance: 5 })[0][0], 0.2);
  assert.equal(whileFalling(ten)[0][0], 0);                                    // the middle of them has none
});
