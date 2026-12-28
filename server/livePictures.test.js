/* Which of the live maps a browser may keep (28 Dec 2026). Those made while the radar was missing are made again when its image comes in. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'live-'));
process.env.MODELDATA_DIR = DIR;
const { madeAgain } = await import('./modelData.js');

test('a map of now made without the radar is not kept, until it has been made with it', () => {
  assert.equal(madeAgain('20261228T1600'), false);                               // no maps of now yet
  const f = path.join(DIR, 'live', 'now_wx', 'index.json');
  let clock = 1767000000;
  const index = (j) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(j)); clock += 5; fs.utimesSync(f, clock, clock); };
  const times = ['2026-12-28T15:45:00+00:00', '2026-12-28T16:00:00+00:00'];
  index({ times, without_radar: [times[1]] });
  assert.deepEqual(['20261228T1545', '20261228T1600'].map(madeAgain), [false, true]);
  index({ times });
  assert.equal(madeAgain('20261228T1600'), false);
});
