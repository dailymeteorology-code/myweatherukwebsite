/* MWUK's rain begins from the radar and is made again as newer images come in (26 Dec 2026). A browser keeps a map frame for good, so a
   frame that was made again has to have another address, everywhere, and one that was not keeps its own. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { noteRadar, radarIn, radarSteps } from '../src/lib/radarStart.js';

process.env.MODELDATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-start-'));
const { withRadarStart } = await import('./modelData.js');

const models = [
  { id: 'ukv', runs: [{ run: '2026-12-26T12:00:00+00:00', steps: [0, 1] }] },
  { id: 'consensus', show: 'x', runs: [{ run: '2026-12-26T12:00:00+00:00', steps: [0, 1, 2] }, { run: '2026-12-26T09:00:00+00:00', steps: [0, 1, 2] }] },
];
const start = (at) => ({ consensus: { '20261226T1200Z': { at, to: 9, vars: ['precip_rate', 'precip_total', 'ptype'] } } });

test('the catalogue says which image a run of MWUK begins with, and nothing else in it changes', () => {
  const out = withRadarStart(models, start('2026-12-26T16:15:00+00:00'));
  assert.deepEqual(out[1].runs[0].radar, { at: '2026-12-26T16:15:00+00:00', to: 9, vars: ['precip_rate', 'precip_total', 'ptype'] });
  assert.equal(out[1].show, 'x');
  assert.deepEqual([out[0], out[1].runs[1]], [models[0], models[1].runs[1]]);
  assert.equal(models[1].runs[0].radar, undefined);                    // the catalogue in memory stays as it was read
  assert.deepEqual(withRadarStart(models, {}), models);
  assert.deepEqual(withRadarStart(undefined, {}), []);
});

test('a newer image gives the frames it changes another address, and only those', () => {
  noteRadar({ models: withRadarStart(models, start('2026-12-26T16:15:00+00:00')) });
  assert.equal(radarIn('consensus', '20261226T1200Z', 'precip_rate').stamp, '2612261615');
  noteRadar({ models: withRadarStart(models, start('2026-12-26T16:30:00+00:00')) });
  assert.equal(radarIn('consensus', '20261226T1200Z', 'precip_total').stamp, '2612261630');
  for (const [m, tag, v] of [['consensus', '20261226T1200Z', 't2'], ['consensus', '20261226T0900Z', 'precip_rate'], ['ukv', '20261226T1200Z', 'precip_rate']]) assert.equal(radarIn(m, tag, v), null);
});

test('an open map takes in the hours with the radar in them again, and the whole of a running total', () => {
  const r = { to: 3 }, steps = [0, 1, 2, 3, 4, 5, 6];
  assert.deepEqual(radarSteps(r, 'precip_rate', steps), [0, 1, 2, 3]);
  for (const v of ['ptype', 'ice_risk', 'rain_chance', 'snow_rate', 'rain_rate', 'wx']) assert.deepEqual(radarSteps(r, v, steps), [0, 1, 2, 3]);
  assert.deepEqual(radarSteps(r, 'precip_total', steps), steps);
});
