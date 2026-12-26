/* The lightning archive's views: a strike is counted in every view it lies in, North Africa has its own, and days
   counted before it had one are counted again. Run: node --test server/lightning.test.js */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lightning-'));
process.env.LIGHTNING_DIR = dir;
process.env.NOVA_DATA = path.join(dir, 'nova');
const { createLightning } = await import('./lightning/index.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* noon, four days ago: before what is held in memory, so it is read from the archive's files */
const day = new Date(Date.now() - 4 * 86400e3).toISOString().slice(0, 10);
const noon = Date.parse(`${day}T12:00:00Z`);
const PLACES = [[52.6, 1.3], [30, 3], [41, -40], [0, 37], [36.8, 10.2]];           // Norwich, the Sahara, the Atlantic, Kenya, Tunis
fs.mkdirSync(path.join(dir, 'bz', day), { recursive: true });
/* each worked out by two computers, a hundredth of a degree apart: one alone would be left out (lightningPlaced.test.js) */
fs.writeFileSync(path.join(dir, 'bz', day, '12.csv'), PLACES.flatMap(([la, lo], i) => [`${noon + i * 60e3},${la},${lo}`, `${noon + i * 60e3 + 1},${la + 0.01},${lo}`]).join('\n'));
fs.writeFileSync(path.join(dir, 'days.json'), JSON.stringify({ [`${day}|bz`]: { day, uk: 1, europe: 2, world: 5, bzHours: 1 } }));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('a strike belongs to every view it lies in', () => {
  const L = createLightning();
  const n = (region) => L.collect(noon - 3600e3, noon + 3600e3, region, 'bz').total;
  assert.deepEqual(['uk', 'europe', 'nafrica', 'storm', 'world'].map(n), [2, 4, 4, 8, 10]);
  assert.equal(n('nowhere'), 2, 'a view it does not know is the UK');
});

test('days counted before North Africa had a view are counted again', async () => {
  const L = createLightning();
  assert.equal(L.dayTotals(day, 'bz').nafrica, undefined);
  for (let i = 0; i < 40 && L.dayTotals(day, 'bz').nafrica == null; i += 1) await wait(100);
  const { uk, europe, nafrica, world } = L.dayTotals(day, 'bz');
  assert.deepEqual({ uk, europe, nafrica, world }, { uk: 2, europe: 4, nafrica: 4, world: 10 });
  assert.equal('storm' in L.dayTotals(day, 'bz'), false, 'the storm model\'s area is not a view');
});
