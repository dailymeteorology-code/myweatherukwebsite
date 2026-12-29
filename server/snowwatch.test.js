/* Snow Watch: which run is taken, what is being waited for, and that the pictures count right (server/snowwatch, src/lib/snowWatch.js). */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ENSEMBLES, newest, runsOf, waiting } from './snowwatch/index.js';
import { KINDS, SURE, VOTES, chanceField, fieldAt, inOrder, lowAt, nearPlace, passing, piecesOf, reach, seatPlan, snowShare, stripOf, valueAt, voteLayout, voters, wayOf, yesOf } from '../src/lib/snowWatch.js';

const at = Date.parse, H = 3600e3, SPAN = { first: at('2026-12-28T00:00Z'), last: at('2027-01-01T12:00Z') };
const NOW = at('2026-12-29T19:40Z');

test('the runs it could take: the newest first, by the hours of the ensemble, none before the watch or over two days old', () => {
  const six = runsOf(ENSEMBLES.gefs, NOW, SPAN).map((t) => new Date(t).toISOString().slice(5, 13));
  assert.deepEqual(six.slice(0, 3), ['12-29T18', '12-29T12', '12-29T06']);
  assert.equal(six.at(-1), '12-28T00');
  assert.deepEqual(runsOf(ENSEMBLES.geps, NOW, SPAN).map((t) => new Date(t).getUTCHours()), [12, 0, 12, 0]);
  assert.ok(runsOf(ENSEMBLES.gefs, at('2027-01-03T00:00Z'), SPAN)[0] <= SPAN.last, 'nothing after its last run');
});

test('a run is taken once its last hour is there, one half there is not, and the one we have is not fetched again', async () => {
  const has = (run) => async (u) => u.includes(run);
  const e = { every: 6, usual: 5, last: (t) => [[`${new Date(t).toISOString().slice(0, 13)}/a`], [`${new Date(t).toISOString().slice(0, 13)}/b`, 'other/b']] };
  assert.equal(await newest(e, 0, NOW, has('2026-12-29T12'), SPAN), at('2026-12-29T12:00Z'));
  assert.equal(await newest(e, at('2026-12-29T12:00Z'), NOW, has('2026-12-29T12'), SPAN), null);
  assert.equal(await newest(e, at('2026-12-29T06:00Z'), NOW, async (u) => u === '2026-12-29T12/a', SPAN), null, 'half of it');
  assert.equal(await newest(e, 0, NOW, async (u) => u === '2026-12-29T12/a' || u === 'other/b', SPAN), at('2026-12-29T12:00Z'), 'another address serves as well');
  assert.equal(await newest(e, at('2026-12-29T06:00Z'), NOW, async () => null, SPAN), null, 'a centre that does not answer');
});

test('every ensemble names the files it waits for by the run and the hour', () => {
  for (const [id, e] of Object.entries(ENSEMBLES)) {
    const files = e.last(at('2026-12-30T00:00Z'), 72);
    assert.ok(files.length && files.flat().every((u) => /^https:\/\//.test(u) && !/undefined|NaN/.test(u)), id);
    assert.ok(files.flat().every((u) => /2026.?12.?30/.test(u)), id);
  }
});

test('what the page says about the next runs: what is being worked through first, then by the hour they are due', () => {
  const parts = Object.fromEntries(Object.keys(ENSEMBLES).map((id) => [id, { run: '2026-12-29T12:00Z' }]));
  const w = waiting(NOW, parts, { id: 'ifs', run: '2026-12-29T18:00Z' }, SPAN);
  assert.equal(w.over, false);
  assert.equal(w.next[0].id, 'ifs');
  assert.ok(w.next[0].busy);
  const rest = w.next.slice(1).map((n) => at(n.at));
  assert.deepEqual(rest, [...rest].sort((a, b) => a - b));
  assert.equal(w.next.find((n) => n.id === 'geps').run, '2026-12-30T00:00Z');
  assert.deepEqual(waiting(at('2027-01-05T00:00Z'), Object.fromEntries(Object.keys(ENSEMBLES).map((id) => [id, { run: '2027-01-01T12:00Z' }])), null, SPAN), { over: true, last: '2027-01-01T12:00Z', next: [] });
});

/* a small watch: a grid of 3 by 3, four forecasts */
const line = (s, lat, v, w, snow, more = {}) => ({ s, m: 1, p: lat == null ? 2 : lat < 50.5 ? 0 : 1, v, w, h: 0, e: 4, xy: [-20, lat ?? 50, -10, lat ?? 50, 0, lat ?? 50], low: 980, lat, at: 3, at_s: snow, at_r: [12, 3], at_i: [1, 0], at_g: null, ...more });
const WATCH = {
  event: { track: ['2026-12-31T00:00Z', '2027-01-02T00:00Z'], along: [{ name: 'Cherbourg', lat: 49.6 }, { name: 'Salisbury', lat: 51 }] },
  lines: [line('a', 51, 2, 0.8, [12, 9]), line('a', 50, 1, 0.3, [10, 0]), line('b', 51.2, 0, 0.05, [2, 0]), line('c', 49.8, -1, 0, null), line('b', null, 0, 0, [0, 0])],
  votes: { n: 4, seats: [1, 1, 2], pct: [25, 25, 50] },
  paths: [{ id: 'channel', name: 'Channel' }, { id: 'south', name: 'South' }, { id: 'none', name: 'None' }],
  grid: { lat0: 52, lon0: -3, d: 1, nx: 3, ny: 3, cells: [0, 4, 8] },
  moves: [{ lat: 50, snow: [0, 10, 20], gust: null }, { lat: 51, snow: [10, 30, 0], gust: null }],
  chance: { snow: [0, 40, 80], rain: null },
};

test('the vote: a seat for every forecast with snow of its own, the most snow first, none on another', () => {
  for (const n of [4, 31, 154, 212, 243, 400]) {
    const { at: seats, size } = seatPlan(n);
    assert.equal(seats.length, n);
    let near = 9;
    for (let i = 0; i < n; i += 1) for (let j = 0; j < i; j += 1) near = Math.min(near, Math.hypot(seats[i][0] - seats[j][0], seats[i][1] - seats[j][1]));
    if (n > 20) assert.ok(near > size * 1.9, `${n}: ${near} against ${size}`);
  }
  assert.deepEqual(voters(WATCH).map((l) => l.v), [2, 1, 0, 0]);
  const { seats, size } = voteLayout(WATCH, 400, 214);
  assert.ok(seats.every((s) => s.x >= size - 0.01 && s.x <= 400 - size + 0.01 && s.y >= 0 && s.y <= 214));
  assert.ok(seats[0].x < seats.at(-1).x);
  assert.equal(snowShare(WATCH.votes), 50);
  assert.equal(VOTES.length, WATCH.votes.pct.length);
});

test('where a low is at an hour: on its way between two positions, nowhere before its first and after its last', () => {
  assert.deepEqual(lowAt(WATCH.lines[0], 1), [-15, 51]);
  assert.equal(lowAt(WATCH.lines[0], -1), null);
  assert.equal(lowAt(WATCH.lines[0], 9), null);
});

test('the town strips: in the order of the lows, a yes from 1 cm, 10 mm, ice or 50 mph on, a model without snow left out', () => {
  const lines = inOrder(WATCH);
  assert.deepEqual(lines.map((l) => l.lat), [50, 51, 51.2, null]);
  assert.deepEqual(stripOf(lines, 'snow', 0).map((v) => Math.round(v * 10) / 10), [1, 1.2, 0.2, 0]);
  assert.equal(yesOf(stripOf(lines, 'snow', 0), 'snow'), 50);
  assert.equal(yesOf(stripOf(lines, 'snow', 1), 'snow'), 0, '0.9 cm is not yet the 0.95 that is rounded to 1');
  assert.equal(yesOf(stripOf(lines, 'rain', 0), 'rain'), 100);
  assert.equal(yesOf(stripOf(lines, 'ice', 1), 'ice'), 0);
  assert.equal(yesOf(stripOf(lines, 'gust', 0), 'gust'), null, 'nobody gives it');
  assert.deepEqual(piecesOf(WATCH, lines).map((p) => [p.id, p.n]), [['channel', 1], ['south', 2], ['none', 1]]);
});

test('move the low: the field between its two rows, nothing where too few forecasts go, the nearest place named', () => {
  assert.deepEqual([...fieldAt(WATCH, 'snow', 50.5)].filter((_, i) => i % 4 === 0), [5, 20, 10]);
  assert.deepEqual([...fieldAt(WATCH, 'snow', 51)].filter((_, i) => i % 4 === 0), [10, 30, 0]);
  assert.equal(fieldAt(WATCH, 'gust', 50.5), null);
  assert.deepEqual(reach(WATCH, 'snow'), [50, 51]);
  assert.equal(nearPlace(WATCH, 50.6), 'Salisbury');
  assert.equal(passing(WATCH, 51), 2);
  assert.equal(valueAt(WATCH.grid, fieldAt(WATCH, 'snow', 51), 51, -2, KINDS.snow.mul), 3);
  assert.equal(valueAt(WATCH.grid, fieldAt(WATCH, 'snow', 51), 60, -2), null, 'off the map');
});

test('the simple version: the chance on the grid, four words with their limits, the middle of the way with its hours', () => {
  assert.deepEqual([...chanceField(WATCH, 'snow')].filter((_, i) => i % 4 === 0), [0, 40, 80]);
  assert.equal(chanceField(WATCH, 'rain'), null);
  assert.equal(SURE.at.length, SURE.words.length);
  const way = wayOf(WATCH);
  assert.ok(way.length > 5);
  assert.ok(way.every((r) => r.lo <= r.mid && r.mid <= r.hi && r.lo >= 49.8 - 1e-6 && r.hi <= 51.2 + 1e-6));
  assert.ok(way.every((r, i) => !i || r.h >= way[i - 1].h), 'it goes on in time');
});

test('the event on file is whole: its days, the runs it takes, the places and the parts of the map', () => {
  const e = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'snowwatch', 'event.json'), 'utf8'));
  assert.ok(e.runs.map(at).every(Number.isFinite) && at(e.runs[0]) < at(e.runs[1]) && at(e.ends) > at(e.runs[1]));
  assert.ok(at(e.track[0]) < at(e.track[1]) && at(e.totals[0]) < at(e.totals[1]));
  assert.ok(e.places.length >= 10 && e.places.every(([n, la, lo]) => n && la > 49 && la < 61 && lo > -11 && lo < 3));
  assert.ok(e.paths.every((p) => p.id && p.name && p.short));
  const c = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'snowwatch', 'cells.json'), 'utf8'));
  assert.ok(c.south.length > 100 && c.isles.length > c.south.length);
});
