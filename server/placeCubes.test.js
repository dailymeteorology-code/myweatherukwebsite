/* Which runs a place's hours and days are read from, and which layers those are made from (server/modelData.js targets2, cubeNeeds). */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.MODELDATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cubes-'));
const { cubeNeeds, targets2 } = await import('./modelData.js');

const DAY = '2026-12-29';
const iso = (h) => new Date(Date.parse(`${DAY}T00:00:00Z`) + h * 3600e3).toISOString().replace('.000Z', '+00:00');
const tag = (h) => iso(h).replace(/[-:]/g, '').slice(0, 13) + 'Z';
const range = (a, b, by = 1) => Array.from({ length: Math.floor((b - a) / by) + 1 }, (_, i) => a + i * by);
const run = (h, top, more = {}) => ({ run: iso(h), steps: top > 54 ? [...range(0, 54), ...range(57, top, 3)] : range(0, top), complete: true, ...more });
const tags = (runs) => runs.map((r) => r.run);
const cat = (id, runs) => ({ models: [{ id, runs }] });
const built = (...hs) => hs.map((h) => ({ tag: tag(h) }));

test('MWUK SHORT: every three-hourly run is a long one, and the newest is the only one wanted', () => {
  const runs = [run(13, 12), run(12, 111, { pair: { ukv: iso(12), icon: iso(6), long: iso(3), to: 54 } }), run(11, 12), run(9, 114), run(6, 114), run(3, 117)];
  assert.deepEqual(tags(targets2(cat('mix', runs), 'mix', built(9))), [iso(12)]);
  /* the next one, as far as it has come: beside the newest that goes all the way */
  const arriving = [run(15, 54, { complete: false }), ...runs];
  assert.deepEqual(tags(targets2(cat('mix', arriving), 'mix', built(9, 12))), [iso(15), iso(12)]);
  assert.deepEqual(tags(targets2(cat('mix', [run(15, 40, { complete: false }), ...runs]), 'mix', built(12))), [iso(12)]);
});

test('the UKV: the newest long run and the newest of the others', () => {
  const runs = [run(13, 12), run(12, 54), run(9, 54), run(6, 54), run(3, 120)];
  assert.deepEqual(tags(targets2(cat('ukv', runs), 'ukv', built(3, 9))), [iso(12), iso(3)]);
  assert.deepEqual(tags(targets2(cat('ukv', runs), 'ukv', built(3, 12))), [iso(12), iso(3)]);
});

test('MWUK SHORT\'s amounts want the UKV\'s: its own run\'s, and those of the long one that goes on', () => {
  const amounts = (r) => cubeNeeds('mix', r).filter(([m]) => m === 'ukv');
  assert.deepEqual(amounts(run(3, 117, { pair: { ukv: iso(3), icon: iso(0) } })), [['ukv', 'precip_step', tag(3)], ['ukv', 'snow_step', tag(3)]]);
  assert.deepEqual(amounts(run(12, 111, { pair: { ukv: iso(12), icon: iso(6), long: iso(3), to: 54 } })),
    [['ukv', 'precip_step', tag(12)], ['ukv', 'snow_step', tag(12)], ['ukv', 'precip_step', tag(3)], ['ukv', 'snow_step', tag(3)]]);
  const own = cubeNeeds('mix', run(12, 111, { pair: { long: iso(3) } })).filter(([m]) => m === 'mix');
  assert.ok(own.length > 10 && own.every(([, , t]) => t === tag(12)));
  assert.ok(cubeNeeds('ukv', run(12, 54)).every(([m, , t]) => m === 'ukv' && t === tag(12)));
  assert.ok(cubeNeeds('consensus', run(12, 168)).some(([, v]) => v === 'rain_chance'));
});

test.after(() => fs.rmSync(process.env.MODELDATA_DIR, { recursive: true, force: true }));
