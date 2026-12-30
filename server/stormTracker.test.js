import test from 'node:test';
import assert from 'node:assert/strict';
import { MODELS, answer, newer, reach, STORM } from './stormtracker/index.js';

const at = (s) => Date.parse(s);
const END = at('2027-01-03T00:00Z');
test('the last hour wanted of a run is on one of its steps, three days on at the most, and never past the storm', () => {
  assert.equal(reach(3, at('2026-12-30T12:00Z'), END), 72);
  assert.equal(reach(3, at('2027-01-01T12:00Z'), END), 36);
  assert.equal(reach(3, at('2027-01-01T12:00Z'), at('2027-01-02T01:00Z')), 12);
});
test('the addresses are those of the centres', () => {
  const t = at('2026-12-30T12:00Z');
  assert.ok(MODELS.mo.last(t, 72)[0].endsWith('/20261230T1200Z/20270102T1200Z-PT0072H00M-wind_gust_at_10m.nc'));
  assert.ok(MODELS.ec.last(t, 72)[0].endsWith('/20261230/12z/ifs/0p25/oper/20261230120000-72h-oper-fc.index'));
  assert.ok(MODELS.gfs.last(t, 72)[0].endsWith('/gfs.20261230/12/atmos/gfs.t12z.pgrb2.0p25.f072.idx'));
});
test('the newest whole run is taken, and none that is here already', async () => {
  const now = at('2026-12-30T21:00Z'), whole = async (u) => /12Z|t12z/.test(u) || /20261230T1200Z\//.test(u);
  assert.equal(await newer(MODELS.gfs, 0, now, whole, END), at('2026-12-30T12:00Z'));
  assert.equal(await newer(MODELS.gfs, at('2026-12-30T12:00Z'), now, whole, END), null);
  assert.equal(await newer(MODELS.gfs, 0, now, async () => false, END), null);
});
test('the answer: soon without a track, live with one, over at the end; no picture without its satellite', () => {
  const track = { storm: STORM.id, updated: 'x', models: [], track: [{ t: '2026-12-30T20:00Z', lat: 55, lon: -48 }] };
  const frames = [{ t: 'a', storm: STORM.id, sat: 1, rain: 0, radar: 0, box: [0, 0, 1, 1] }, { t: 'b', storm: STORM.id, sat: 0 }, { t: 'c', storm: 'other', sat: 1 }];
  assert.equal(answer(null, null, at('2026-12-30T21:00Z')).state, 'soon');
  const a = answer(track, frames, at('2026-12-30T21:00Z'));
  assert.equal(a.state, 'live');
  assert.deepEqual(a.frames.map((f) => f.t), ['a']);
  assert.equal(answer(track, frames, at('2027-01-05T00:00Z')).state, 'over');
});
