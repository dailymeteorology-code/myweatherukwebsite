/* Strikes that the network put in the wrong place (server/lightning/placed.js) are kept off the maps and out of the counts, and
   stay in the archive's files. Run: node --test server/lightningPlaced.test.js */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'placed-'));
process.env.LIGHTNING_DIR = dir;
process.env.NOVA_DATA = path.join(dir, 'nova');
const { createLightning } = await import('./lightning/index.js');
const { COMPANY_MS, Placed, placed } = await import('./lightning/placed.js');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const T = Date.parse('2026-12-26T22:00:00Z'), MIN = 60e3;
const stays = (list) => [...placed(list)].join('');
/** The strikes shown as `list` comes in, one by one, as "la,lo". */
const live = (list) => { const P = new Placed(); return list.map((s) => P.take(...s).map(([, la, lo]) => `${la},${lo}`)); };

test('the evening of 26 December: single places in the open sea, and one instant in four of them', () => {
  const sea = [
    [T + 1 * MIN, 42.28, -18.47], [T + 3 * MIN, 38.50, -19.62],
    [T + 3 * MIN + 24000, 37.91, -25.93], [T + 3 * MIN + 24003, 43.31, -18.32], [T + 3 * MIN + 24003, 43.26, -17.32], [T + 3 * MIN + 24005, 45.70, -11.62],
    [T + 6 * MIN + 33356, 45.21, -15.54], [T + 6 * MIN + 33357, 47.58, -12.04], [T + 6 * MIN + 33357, 46.70, -10.49], [T + 6 * MIN + 33357, 46.70, -10.48],     // the last place twice, but two others of that instant
    [T + 14 * MIN, 47.46, -13.79],
  ];
  assert.equal(stays(sea), '0'.repeat(sea.length));
  assert.deepEqual(live(sea).flat(), []);
});

test('a lone stroke that two computers agree on is real, and so is what falls round it', () => {
  const list = [[T, 49.45, -9.16], [T + 1, 49.43, -9.28], [T + 20 * MIN, 50.6, -6.2], [T + 80 * MIN, 47.2, -8.0]];
  assert.equal(stays(list), '1111');
  assert.equal(stays([...list, [T + 81 * MIN, 44.2, -14.0]]), '11110', '700 km away is no company');
  assert.equal(stays([...list, [T + 95 * MIN, 49.4, -9.0]]), '11110', 'later than an hour and a half: those between are no witnesses, one computer placed each');
});

test('one pair that agrees by chance is no proof for a field of single ones', () => {
  const pair = [[T, 43.76, -14.88], [T, 43.82, -15.06]], field = [[43, -15], [44.6, -15.2], [43.8, -13.8], [43.9, -16.3], [42.9, -16.4], [44.7, -13.7], [42.6, -13.6]].map(([la, lo], i) => [T - (60 - 8 * i) * MIN, la, lo]);
  assert.equal(stays([...field, ...pair]), '000000011');
  assert.equal(stays([...field.slice(0, 6), ...pair]), '11111111', 'as many as six of the rest to one');
  assert.deepEqual(live([...field, ...pair]).flat(), ['43.82,-15.06', '43.76,-14.88']);
});

test('a stroke in a storm with a second place far off: the storm keeps it, the far place goes', () => {
  const storm = [[T, 30.1, -40.2], [T + 1, 30.2, -40.3], [T + 5 * MIN, 30.1, -40.1], [T + 5 * MIN + 1, 30.1, -40.2]];
  const both = [...storm, [T + 7 * MIN, 30.15, -40.15], [T + 7 * MIN + 4, 41.2, -20.3]];
  assert.equal(stays(both), '111110');
  assert.equal(stays([...both, [T + 7 * MIN + 1, 30.2, -40.2], [T + 7 * MIN + 2, 30.1, -40.3]]), '11111011', 'three there, one far off');
});

test('a storm where only one computer listens: three close together, half an hour', () => {
  const sahara = [[T, 24.0, 5.0], [T + 6 * MIN, 24.1, 5.1], [T + 15 * MIN, 24.05, 5.2]];
  assert.equal(stays(sahara), '111');
  assert.equal(stays(sahara.slice(0, 2)), '00');
  assert.equal(stays([...sahara.slice(0, 2), [T + 6 * MIN + 1, 24.6, 5.6]]), '000', 'the same instant again is not a third');
  assert.deepEqual(live(sahara), [[], [], ['24.05,5.2', '24,5', '24.1,5.1']], 'the first two wait for the third');
});

test('outside the storm model\'s map, and in the Near East, every strike stays', () => {
  assert.equal(stays([[T, 25.1, -80.2], [T + 9 * MIN, -35.8, 158.0], [T, 40, 100], [T + 20 * MIN, 33.3, 44.4]]), '1111');
  assert.equal(stays([[T, 33.3, 28.9]]), '0');
  assert.deepEqual(live([[T, 25.1, -80.2]]), [['25.1,-80.2']]);
});

test('as they come in: a single one waits for its second place or for company, an hour and a half at most', () => {
  assert.deepEqual(live([[T, 51.2, 1.1], [T + 2, 51.21, 1.12], [T + MIN, 51.6, 1.9]]), [[], ['51.21,1.12', '51.2,1.1'], ['51.6,1.9']]);
  assert.deepEqual(live([[T, 51.2, 1.1], [T + 80 * MIN, 52.9, 0.4], [T + 80 * MIN + 1, 52.9, 0.5]]), [[], [], ['52.9,0.5', '51.2,1.1', '52.9,0.4']]);
  assert.deepEqual(live([[T, 51.2, 1.1], [T + 100 * MIN, 52.9, 0.4], [T + 100 * MIN + 1, 52.9, 0.5]]), [[], [], ['52.9,0.5', '52.9,0.4']]);
});

test('what was heard before a start counts for what comes after it', () => {
  const before = [[T, 48.1, -5.0], [T + 1, 48.1, -5.1], [T + 5 * MIN, 43.3, -18.3]];
  const P = new Placed();
  P.seed(before, placed(before));
  assert.equal(P.take(T + 9 * MIN, 48.9, -4.2).length, 1, 'company of the stroke before the start');
  assert.equal(P.take(T + 12 * MIN, 43.2, -18.2).length, 0);
  assert.deepEqual(P.take(T + 12 * MIN + 1, 43.21, -18.21).map((s) => s[1]), [43.21, 43.3, 43.2], 'and the one that waited is shown');
});

/* the archive's files, read again: noon, four days ago */
const day = new Date(Date.now() - 4 * 86400e3).toISOString().slice(0, 10), noon = Date.parse(`${day}T12:00:00Z`);

test('the archive keeps every strike and tells of those in the right place', () => {
  const at = path.join(dir, 'bz', day);
  fs.mkdirSync(at, { recursive: true });
  const rows = [[noon - 30 * MIN, 45.0, -9.0], [noon - 30 * MIN + 1, 45.0, -9.1], [noon + 10 * MIN, 45.9, -9.4], [noon + 12 * MIN, 39.7, -20.5], [noon + 7 * 60 * MIN, 45.9, -9.4]];
  for (const h of ['11', '12', '19']) fs.writeFileSync(path.join(at, `${h}.csv`), `${rows.filter((r) => new Date(r[0]).toISOString().slice(11, 13) === h).map((r) => r.join(',')).join('\n')}\n`);
  const L = createLightning();
  const got = (from, to) => { const { strikes } = L.collect(from, to, 'storm', 'bz'); return strikes.filter((x, i) => i % 4 === 1); };
  assert.deepEqual(got(noon - 60 * MIN, noon + 12 * 60 * MIN), [45, 45, 45.9]);
  assert.deepEqual(got(noon, noon + 60 * MIN), [45.9], 'an hour is told by what fell before it');
  assert.ok(COMPANY_MS >= 60 * MIN);
  assert.equal(L.dayTotals(day, 'bz').pending, true);
});

test('a day counted with the misplaced ones is counted again', async () => {
  fs.writeFileSync(path.join(dir, 'days.json'), JSON.stringify({ [`${day}|bz`]: { day, uk: 0, europe: 5, nafrica: 0, world: 5, bzHours: 3 } }));
  const L = createLightning();
  assert.equal(L.dayTotals(day, 'bz').world, 5);
  for (let i = 0; i < 40 && !L.dayTotals(day, 'bz').placed; i += 1) await new Promise((r) => { setTimeout(r, 100); });
  assert.equal(L.dayTotals(day, 'bz').world, 3);
});
