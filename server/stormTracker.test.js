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

/* ── the page's numbers (src/lib/stormTracker.js) ── */
const S = await import('../src/lib/stormTracker.js');
const track = [[0, 55, -48, 1010], [3, 55, -40, 1006], [6, 54, -20, 1000], [9, 52, -6, 990], [12, 51, 1, 980]].map(([h, lat, lon, hpa]) => ({ ms: at('2026-12-31T00:00Z') + h * 36e5, lat, lon, hpa, gust: 50, lines: h < 9 ? 'a' : null }));
test('the storm between two hours of its track, and nothing outside it', () => {
  const p = S.stormAt(track, track[0].ms + 1.5 * 36e5);
  assert.deepEqual([p.lat, p.lon, p.hpa], [55, -44, 1008]);
  assert.equal(S.stormAt(track, track[0].ms - 1), null);
  assert.equal(S.stormAt(track, track.at(-1).ms).lon, 1);
});
test('its way, its change and its nearest place', () => {
  const m = S.motion(track, track[1].ms);
  assert.equal(m.toward, 'east');
  assert.ok(m.kmh > 200 && m.kmh < 350);
  assert.equal(S.change(track, track[0].ms), -10);
  assert.equal(S.change(track, track.at(-1).ms), null);
  const n = S.nearest(track, { lat: 51.886, lon: -0.521 });
  assert.ok(n.km < 100 && n.ms > track[3].ms);
  assert.ok(S.reachesUk(track) > track[2].ms && S.reachesUk(track) <= track[4].ms);
  assert.ok(S.toUk({ lat: 55, lon: -48 }) > 2300 && S.toUk({ lat: 52.5, lon: -1.5 }) < 5);
});
test('the time bar: the pictures, then the hours that have isobars', () => {
  const now = track[1].ms, s = S.steps([{ ms: now - 24e5 }, { ms: now - 7 * 36e5 }], track, now);
  assert.deepEqual(s.map((x) => x.kind), ['seen', 'ahead']);
  assert.deepEqual(S.linesAt(track, now + 6e5), { stamp: '20261231T03Z', of: 'a' });
  assert.equal(S.linesAt(track, track.at(-1).ms), null);
  assert.equal(S.stampOf(now), '20261231T0300');
});
