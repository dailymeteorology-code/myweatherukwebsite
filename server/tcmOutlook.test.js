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
/** `p` within `r` km of (easting, northing) in km, nothing anywhere else. */
function storms(p, e, n, r) {
  const u = new Uint16Array(GRID.nx * GRID.ny), ex = Math.floor(Math.log2(p)), v = ((ex + 15) << 10) | Math.round((p / 2 ** ex - 1) * 1024);
  for (let j = 0; j < GRID.ny; j += 1) for (let i = 0; i < GRID.nx; i += 1) if (Math.hypot(i * 2 + 1 - 230 - e, j * 2 + 1 - n) < r) u[j * GRID.nx + i] = v;
  return zlib.deflateSync(Buffer.from(u.buffer));
}

/** A published Main Run with one whole day in it, and the outlook that reads it. `day` and `frame` (hours ahead): its maps. */
function world({ day = QUIET, frame = () => QUIET, chance = { km: 40, day: { thunder: { a: -0.18, b: 1.087 } } } } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'outlook-')), novaData = path.join(tmp, 'data'), dir = path.join(tmp, 'outlook');
  const rd = path.join(novaData, 'main', ID), leads = [9, 12, 15, 18, 21, 24, 27, 30].map((h) => h * 60);
  const put = (f, b) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b); };
  const publish = (hhmm) => put(path.join(rd, 'manifest.json'), JSON.stringify({
    run_id: ID, status: 'published', chance, init_utc: INIT, published_utc: at(hhmm).toISOString(), step_h: 3, grid: GRID,
    frames: leads.map((m) => ({ lead_min: m, valid: new Date(Date.parse(INIT) + m * 6e4).toISOString() })), days: [{ date: DAY, lead_min: leads, fields: ['p_thunder'] }],
  }));
  put(path.join(novaData, 'main', 'latest.json'), JSON.stringify({ run_id: ID }));
  put(path.join(rd, 'days', DAY, 'p_thunder.bin'), day);
  for (const m of leads) put(path.join(rd, 'frames', String(m), 'p_thunder.bin'), frame(m / 60));
  const file = path.join(dir, 'days', `${DAY}.json`);
  return {
    o: createOutlook({ novaData, dir }), publish, dir,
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

test('a real chance over land has its level, its words and its graphic', () => {
  const w = world({ day: storms(0.35, 450, 300, 90), frame: (h) => (h === 24 || h === 27 ? storms(0.2, 450, 300, 90) : QUIET) });
  w.publish('15:09');
  assert.equal(w.o.check(at('15:16')).made, 1);
  const i = w.issue();
  assert.equal(i.expected, true);
  assert.equal(i.level, 'medium');                                          // 30% and more; 15% is Low, 45% High
  assert.match(i.headline, /^Medium chance of thunderstorms: .*the Midlands/);
  assert.match(i.text, /The chance of lightning within 25 miles is up to about 35%/);
  assert.match(i.text, /mostly in the afternoon and in the evening/);       // 15:00 and 18:00
  assert.ok(i.area_km2.low > 15000 && i.area_km2.high === 0, JSON.stringify(i.area_km2));
  assert.match(fs.readFileSync(path.join(w.dir, 'graphics', i.graphic), 'utf8'), /^<svg/);
  /* 10% there is no more than an ordinary showery day: no outlook */
  const q = world({ day: storms(0.1, 450, 300, 90) });
  q.publish('15:09');
  q.o.check(at('15:16'));
  assert.equal(q.issue().expected, false);
  assert.equal(q.issue().graphic, null);
});

test('a run from before its day maps were the chance for the whole day makes no outlook', () => {
  const w = world({ day: storms(0.35, 450, 300, 90), chance: null });
  w.publish('15:09');
  assert.match(w.o.check(at('15:16')).skipped, /whole day/);
  assert.equal(w.o.latest(at('15:16')).waiting_for_model, true);
  assert.equal(fs.existsSync(path.join(w.dir, 'days')), false);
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
