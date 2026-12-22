// node --test server/tcmOutlook.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createOutlook } from './tcmOutlook.js';

const GRID = { name: 'gb2km', x0: -230000, y0: 0, dx_m: 2000, nx: 465, ny: 625 };
const ID = 'main-20261222T1500Z', DAY = '2026-12-23', INIT = '2026-12-22T15:00:00+00:00';
const QUIET = zlib.deflateSync(Buffer.alloc(GRID.nx * GRID.ny * 2));      // no thunder anywhere, as float16
const at = (hhmm) => new Date(`2026-12-22T${hhmm}:00Z`);

/** A published Main Run with one whole day in it, and the outlook that reads it. */
function world() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'outlook-')), novaData = path.join(tmp, 'data'), dir = path.join(tmp, 'outlook');
  const rd = path.join(novaData, 'main', ID), leads = [9, 12, 15, 18, 21, 24, 27, 30].map((h) => h * 60);
  const put = (f, b) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b); };
  const publish = (hhmm) => put(path.join(rd, 'manifest.json'), JSON.stringify({
    run_id: ID, status: 'published', calibration_era: 'nova3-lightning', init_utc: INIT, published_utc: at(hhmm).toISOString(), step_h: 3, grid: GRID,
    frames: leads.map((m) => ({ lead_min: m, valid: new Date(Date.parse(INIT) + m * 6e4).toISOString() })), days: [{ date: DAY, lead_min: leads, fields: ['p_thunder'] }],
  }));
  put(path.join(novaData, 'main', 'latest.json'), JSON.stringify({ run_id: ID }));
  put(path.join(rd, 'days', DAY, 'p_thunder.bin'), QUIET);
  for (const m of leads) put(path.join(rd, 'frames', String(m), 'p_thunder.bin'), QUIET);
  const file = path.join(dir, 'days', `${DAY}.json`);
  return {
    o: createOutlook({ novaData, dir }), publish,
    issue: () => Object.values(JSON.parse(fs.readFileSync(file, 'utf8')).issues)[0],
    old: (hhmm) => put(file, JSON.stringify({ date: DAY, issues: { 1: { date: DAY, lead_day: 1, run_id: ID, made_utc: at(hhmm).toISOString(), headline: 'from the old engine' } } })),
  };
}

test('a run is worked through once, and again when it is published again under the same name', () => {
  const w = world();
  w.publish('15:09');
  assert.equal(w.o.check(at('15:16')).made, 1);
  assert.equal(w.issue().made_utc, at('15:16').toISOString());
  assert.equal(w.o.check(at('15:18')).skipped, 'done already');
  w.publish('15:40');                                                       // the same cycle on a new engine
  assert.equal(w.o.check(at('15:47')).made, 1);
  assert.equal(w.issue().made_utc, at('15:47').toISOString());
  assert.equal(w.o.check(at('15:49')).skipped, 'done already');
});

test('an outlook from before issues said which run they came from is made again only if the run is newer', () => {
  const w = world();
  w.old('15:16');
  w.publish('15:40');
  assert.equal(w.o.check(at('15:47')).made, 1);
  assert.notEqual(w.issue().headline, 'from the old engine');
  const v = world();
  v.old('15:16');
  v.publish('15:09');
  assert.equal(v.o.check(at('15:47')).made, 0);
  assert.equal(v.issue().headline, 'from the old engine');
});
