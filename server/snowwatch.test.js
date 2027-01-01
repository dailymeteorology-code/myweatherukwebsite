/* Snow Watch: which run is taken, what is being waited for, and that the pictures count right (server/snowwatch, src/lib/snowWatch.js). */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ENSEMBLES, cellsRound, newest, placeOf, runsOf, waiting } from './snowwatch/index.js';
import { SQ as FINE_SQ, dayOf, daysOf, squareAt, ukLast, ukRuns, valuesOf } from './snowwatch/fine.js';
import { outlookOf } from './snowwatch/outlook.js';
import { scenariosOf, trendOf } from './snowwatch/scenarios.js';
import { SQ as PAGE_SQ, toLonLat, toMap } from '../src/lib/snowFine.js';
import { KINDS, SURE, VOTES, chanceAt, chanceField, fieldAt, inOrder, lowAt, nearPlace, passing, piecesOf, reach, seatPlan, snowShare, stripOf, townOrder, valueAt, voteLayout, voters, wayOf, withPlace, yesOf } from '../src/lib/snowWatch.js';
import { byChance, firstDay, hoursOf, movedOf, regionsOf } from '../src/lib/snowDays.js';
import { apart, bandsOf, columnAt, columnsOf, driftLayout, ifItSnows, modelsOf, reached, seriesOf, sureWord, wayWords, waysOf, windowLayout } from '../src/lib/snowPlace.js';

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

/* one place: what the server reads for it */
const GRID = { lat0: 52, lon0: -3, d: 1, ny: 3, nx: 3 };
test('the cells round a place: each by its nearness, the open sea of the edge left out, nothing for a place that is not on the map', () => {
  assert.deepEqual(cellsRound({ grid: GRID, cells: [0, 1, 3, 4] }, 51.5, -2.5), [[0, 0.25], [1, 0.25], [2, 0.25], [3, 0.25]]);
  assert.deepEqual(cellsRound({ grid: GRID, cells: [0, 1, 3, 4] }, 51, -2), [[3, 1]], 'on a cell itself');
  const [[k, w], ...rest] = cellsRound({ grid: GRID, cells: [0] }, 51.8, -2.9);
  assert.ok(k === 0 && Math.abs(w - 1) < 1e-9 && !rest.length, 'the one cell there is counts for all');
  assert.equal(cellsRound({ grid: GRID, cells: [0] }, 51.5, -2.5), null, 'three quarters of it are not on the map');
  assert.equal(cellsRound({ grid: GRID, cells: [0, 1, 3, 4] }, 10, 10), null);
});

test('a place: every forecast in its own unit, none for a model that does not give it, and the newest chance of its history the one its list gives', () => {
  const NONE = -32768, of = [['snow', 1, 0.01], ['rain', 1, 0.1], ['ice', 1, 1], ['gust', 1, 0.1], ['deep', 2, 0.1], ['fall', 1, 0.1], ['rain6', 1, 0.1], ['ice6', 1, 1], ['gust6', 1, 0.1], ['t2', 2, 0.1]];
  const many = of.reduce((s, [, m]) => s + m, 0), a = [120, 55, 1, 401, 0, 12, 3, 6, 1, 510, -10, 5], b = Array(many).fill(NONE), c = [40, 0, 0, 200, 0, 4, 0, 0, 0, 100, 30, 40];
  const meta = { updated: 'B', forecasts: 3, of, hours: ['2027-01-01T00:00Z', '2027-01-01T06:00Z'], history: [{ at: 'A', cells: [10, 30] }, { at: 'B', cells: [90, 90] }] };
  const p = placeOf(meta, [{ k: 0, w: 0.5, a: Int16Array.from([...a, ...b, ...c]) }, { k: 1, w: 0.5, a: Int16Array.from([...a, ...b, ...c]) }], 51, -2);
  assert.deepEqual([p.snow, p.rain, p.ice, p.gust], [[1.2, null, 0.4], [6, null, 0], [1, null, 0], [40, null, 20]]);
  assert.deepEqual(p.six, [{ at: '2027-01-01T00:00Z', snow: 50, rain: 50, ice: 50, gust: 50, lying: 50, t: [-1, 3, 3] }]);
  assert.deepEqual(p.history, [{ at: 'A', pct: 20 }, { at: 'B', pct: 50 }], 'the earlier one from the cells, the newest from the list above it');
});

test('a place somebody looks for joins the towns: in every strip, first in the list, and a town of the list is not there twice', () => {
  const watch = { ...WATCH, places: [{ name: 'London', lat: 51.51, lon: -0.13 }, { name: 'Bristol', lat: 51.45, lon: -2.59 }] }, p = { snow: [2, 0, null, 0.4, 1], rain: [1, 2, null, 4, 5], ice: [0, 1, null, 1, 0], gust: [null, null, null, null, null] };
  const more = withPlace(watch, { name: 'Brecon', lat: 51.95, lon: -3.39 }, p);
  assert.equal(more.places.length, 3);
  assert.deepEqual(more.lines.map((l) => l.at_s?.at(-1)), [20, 0, null, undefined, 10], 'a model without snow stays without it');
  assert.equal(yesOf(stripOf(inOrder(more), 'snow', 2), 'snow'), 67, 'two of the three that give it');
  assert.deepEqual([...more.places].sort((a, b) => townOrder(a, b, (q) => ({ London: 9, Bristol: 40, Brecon: 1 })[q.name])).map((q) => q.name), ['Brecon', 'Bristol', 'London']);
  const same = withPlace(watch, { name: 'Bristol', lat: 51.46, lon: -2.6 }, p);
  assert.deepEqual(same.places.map((q) => [q.name, !!q.mine]), [['London', false], ['Bristol', true]]);
});

/* ten forecasts of two ensembles at one place, 5 cm down to none, and one model without snow */
const HERE = { ...WATCH, edges: [50.5, 52], sources: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }], lines: Array.from({ length: 11 }, (_, i) => ({ s: i === 10 ? 2 : i % 2, m: i, p: i < 8 ? 1 : 0 })) };
const THERE = { snow: [5, 4, 3, 2, 1.5, 1, 0.9, 0, 0, 0, null], rain: [0, 1, 2, 3, 4, 5, 6, 9, 7, 8, null], ice: Array(11).fill(0), gust: Array(11).fill(null) };

test('one place: the columns of the drift, what a share of them reaches, and the most likely depth of those that have snow', () => {
  const cols = columnsOf(HERE, THERE);
  assert.equal(cols.length, 10, 'a model without snow has no column');
  assert.deepEqual(seriesOf(cols, 'snow'), [5, 4, 3, 2, 1.5, 1, 0.9, 0, 0, 0]);
  assert.deepEqual(seriesOf(cols, 'rain').slice(-3), [7, 8, 9], 'without snow, by the rain');
  assert.deepEqual([0.1, 0.25, 0.5].map((q) => reached(cols, q)), [5, 3, 1]);
  assert.deepEqual(ifItSnows(cols), [2, 4]);
  assert.equal(ifItSnows(cols.slice(3)), null, 'too few of them have any');
  assert.deepEqual([0, 9, 10, 38, 50, 90].map(sureWord), ['Unlikely', 'Unlikely', 'Small chance', 'Possible', 'Likely', 'Very likely']);
  assert.deepEqual(modelsOf(HERE, cols).map((s) => [s.id, s.yes, s.of, s.pct]), [['a', 3, 5, 60], ['b', 3, 5, 60]]);
});

test('one place: the ways of the low, no chance where hardly a forecast goes, and their words moved apart', () => {
  const ways = waysOf(HERE, columnsOf(HERE, THERE));
  assert.deepEqual(ways.map((w) => [w.id, w.yes, w.of, w.pct]), [['channel', 0, 2, null], ['south', 6, 8, 75], ['none', 0, 0, null]]);
  assert.deepEqual(ways.map(wayWords), ['Only 2 forecasts go there', '6 of 8 forecasts', 'No forecast goes there']);
  const bands = bandsOf(HERE, ways, { project: (lon, lat) => [0, (60 - lat) * 10] }, 120);
  assert.deepEqual(bands.map((b) => [b.way.id, b.y0, b.y1]), [['channel', 95, 120], ['south', 80, 95]], 'from its northern edge to its southern, the ones without a low left out');
  const y = apart([10, 100, 110, 115], 40, 20, 200);
  assert.ok(y.every((v, i) => !i || v - y[i - 1] >= 39.9) && y[0] >= 20 && y[3] <= 200, String(y));
  assert.deepEqual(apart([30, 90], 40, 0, 200), [30, 90], 'those with room stay where they are');
});

test('one place: the drift has a ruler that holds the deepest, its flags lie on no other, and a point of it finds its forecast', () => {
  const cols = columnsOf(HERE, THERE);
  for (const [W, H] of [[325, 228], [508, 262], [1936, 790]]) {
    const k = W > 1000 ? 2.5 : 1, l = driftLayout(cols, W, H, k);
    assert.ok(l.top >= 5 && l.yes === 6 && l.x0 < l.x1 && l.y0 < H);
    l.flags.forEach((f, i) => { assert.ok(f.y >= 0 && f.x + f.w <= W + 72 * k && f.cm >= 1); l.flags.slice(0, i).forEach((g) => assert.ok(f.x >= g.x + g.w || f.y >= g.y + g.h, `${W}: ${f.words} on ${g.words}`)); });
    assert.equal(columnAt(cols, l, l.x0 + 2.5 * l.wide), cols[2]);
    assert.equal(columnAt(cols, l, l.x1 + 5), null);
  }
  assert.equal(driftLayout(columnsOf(HERE, { ...THERE, snow: Array(11).fill(0) }), 325, 228).flags.length, 0, 'none where no snow lies');
  const six = Array.from({ length: 8 }, (_, i) => ({ at: new Date(at('2027-01-01T00:00Z') + 6 * H * i).toISOString() })), w = windowLayout(six, 325, 262, 1, 18);
  assert.ok(w.rows === 2 && w.panes.every((p) => p.x >= 0 && p.x + p.w <= 325.01 && p.y + p.h <= 262), 'two rows of four panes, all inside');
  assert.ok(w.panes[4].y > w.panes[0].y + w.panes[0].h + w.foot);
});

test('the snow outlook: a day with snow in some of the forecasts has its area, its level and the depth where it settles, a day without has none', () => {
  const own = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'snowwatch', 'cells.json'), 'utf8')).isles, grid = { lat0: 61.5, lon0: -12, d: 0.25, ny: 53, nx: 65 };
  const near = own.map((c) => Math.exp(-((((61.5 - 0.25 * Math.floor(c / 65)) - 52.2) / 0.9) ** 2) - ((((-12 + 0.25 * (c % 65)) + 3.5) / 0.9) ** 2)));      // Wales, and less and less round it
  const of = (most) => near.map((v) => Math.round(v * most)), none = own.map(() => 0);
  const six = (date, most) => [0, 6, 12, 18].map((h) => ({ at: `${date}T${String(h).padStart(2, '0')}:00Z`, fall: h === 6 ? of(most) : none, cm: h === 6 ? near.map((v) => (v * most) / 40) : none }));
  const day = (date, most) => ({ date, fall: of(most * 1.4), p0: of(most * 1.2), p1: of(most), p5: of(most / 4), p10: none, drift: none, cm: near.map((v) => (v * most) / 40), deep: near.map((v) => (most && v > 0.05 ? 3 : 0)), six: six(date, most) });
  const o = outlookOf({ event: 'x', updated: '2026-12-29T20:00Z', newest: '2026-12-29T12:00Z', n: 212, models: 6, grid, cells: own, days: [day('2027-01-01', 45), day('2027-01-02', 0)] });
  const [a, b] = o.days;
  assert.ok(a.expected && a.level && a.doc.areas.length, a.headline);
  assert.match(a.headline, /Wales/);
  assert.match(a.text, /If it settles, expect about 3 cm\./, a.text);
  assert.doesNotMatch(a.text, /is expected in most of that area/, 'the mean of all the forecasts is not what lies in those that have the snow');
  assert.deepEqual([a.doc.by, a.doc.forecasts, a.doc.models], ['watch', 212, 6]);
  assert.notEqual(a.doc.confidence, 'high', 'fewer than half of them have it');
  assert.deepEqual([b.expected, b.level, b.doc], [false, null, null]);
});

test('the scenarios: gaining and losing by more than chance, the snow by the names of its ground, each model counted', () => {
  assert.deepEqual([[52, 41], [31, 28], [17, 17], [8, 24], [10, 7], [10, 8], [30, null]].map(([a, b]) => trendOf(a, b)), ['gaining', 'steady', 'steady', 'losing', 'gaining', 'steady', null]);
  const own = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'snowwatch', 'cells.json'), 'utf8')).isles, grid = { lat0: 61.5, lon0: -12, d: 0.25, ny: 53, nx: 65 };
  const near = own.map((c) => Math.exp(-((((61.5 - 0.25 * Math.floor(c / 65)) - 52.3) / 0.7) ** 2) - ((((-12 + 0.25 * (c % 65)) + 3.6) / 0.8) ** 2)));      // Wales
  const scene = (id, p, n, pct, more) => ({ id, path: p, n, pct, by: [n, 0], at: '2027-01-01T09:20Z', hpa: 978, of: { snow: n, gust: n }, ...more });
  const days = { event: 'x', updated: '2026-12-30T10:00:00Z', grid, cells: own, scenes: { storm: ['2027-01-01T00:00Z', '2027-01-02T06:00Z'], was: { at: '2026-12-29T22:00:00Z', pct: [40, 60] }, sources: [{ id: 'ifs', n: 51 }, { id: 'gefs', n: 31 }],
    list: [scene('coast', 1, 41, 50, { snow: near.map((v) => Math.round(v * 90)), deep: near.map((v) => (v > 0.2 ? 3 : 0)), gust: near.map((v) => 30 + v * 32) }), scene('france', 0, 30, 37, { snow: own.map(() => 0), deep: own.map(() => 0) })] } };
  const [a, b] = scenariosOf(days).list;
  assert.deepEqual([a.was, a.trend, b.was, b.trend], [60, 'losing', 40, 'steady']);
  assert.match(a.words.snow, /^Snow likely in Wales\b.*\.$/);
  assert.equal(a.words.depth, 'About 3 cm where it settles.');
  assert.match(a.words.wind, /^Gusts of about 55 mph in Wales\.$/);
  assert.deepEqual([b.words.snow, b.words.depth, b.words.wind], ['Little or no snow in the UK and Ireland.', null, null], 'without gusts nothing is said of them');
  assert.deepEqual(a.by, [{ id: 'ifs', n: 41, of: 51 }, { id: 'gefs', n: 0, of: 31 }]);
});

const eventOf = (file) => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'snowwatch', file), 'utf8'));
test('the event on file is whole: its days, the runs it takes and its places', () => {
  const e = eventOf('event.json');
  assert.ok(e.runs.map(at).every(Number.isFinite) && at(e.runs[0]) < at(e.runs[1]) && at(e.ends) > at(e.runs[1]));
  assert.ok(e.places.length >= 10 && e.places.every(([n, la, lo]) => n && la > 49 && la < 61 && lo > -11 && lo < 3));
  assert.equal(new Set(e.places.map(([n]) => n)).size, e.places.length);
  if (e.kind !== 'days') return;
  assert.ok(e.dates.includes(e.main) && e.dates.every((d, i) => at(`${d}T00:00Z`) === at(e.totals[0]) + 24 * i * H) && at(e.totals[1]) === at(e.totals[0]) + 24 * e.dates.length * H, 'day after day, and the totals over just them');
});

test('a watch of days: each day has its own numbers, and a place speaks with the likeliest of the days left', () => {
  const layers = [0, 1].flatMap((day) => [['snow', 'cm'], ['snow_most', 'cm'], ['snow_1', '%'], ['snow_5', '%'], ['snow_10', '%'], ...Array.from({ length: 8 }, (_, q) => [`fall_${q}`, '%']), ['first', 'h'], ['last', 'h']].map(([id, unit]) => ({ id: `d${day}_${id}`, unit, day })));
  const meta = { updated: 'u', from_: '2027-01-02T00:00Z', cm: [0, 1, 2, 3], layers, days: [{ date: '2027-01-02' }, { date: '2027-01-03' }] };
  const v = daysOf(meta, [1, 2, 40, 5, 0, 0, 0, 0, 0, 30, 60, 10, 0, 255, 255, 2, 3, 40, 20, 5, 0, 10, 70, 80, 20, 0, 0, 0, 30, 39]);
  assert.deepEqual(v.days.map((d) => [d.date, d.snow, d.most, d.p1, d.from, d.to]), [['2027-01-02', 1, 2, 40, null, null], ['2027-01-03', 2, 3, 40, '2027-01-03T06:00:00.000Z', '2027-01-03T15:00:00.000Z']]);
  assert.deepEqual(v.days[1].when, [0, 10, 70, 80, 20, 0, 0, 0]);
  assert.equal(dayOf(v, at('2027-01-02T09:00Z')).date, '2027-01-03', 'alike: the later one');
  v.days[0].p1 = 60;
  assert.equal(dayOf(v, at('2027-01-02T09:00Z')).date, '2027-01-02');
  assert.equal(dayOf(v, at('2027-01-03T00:30Z')).date, '2027-01-03', 'a day that is over says nothing more');
  assert.equal(dayOf(v, at('2027-01-04T00:30Z')), null);
});

test('a watch of days: every forecast at a place, day by day', () => {
  const of = [['snow', 2, 0.01], ['rain', 2, 0.1], ['ice', 2, 1], ['gust', 2, 0.1], ['deep', 8, 0.1], ['fall', 8, 0.1], ['rain6', 8, 0.1], ['ice6', 8, 1], ['gust6', 8, 0.1], ['t2', 8, 0.1]], many = of.reduce((s, [, n]) => s + n, 0), a = new Int16Array(2 * many);
  const put = (f, k, i, v) => { let o = 0; for (const [id, n] of of) { if (id === k) { a[f * many + o + i] = v; return; } o += n; } };
  put(0, 'snow', 1, 320); put(0, 'fall', 6, 20); put(1, 'snow', 0, -32768);
  const dates = ['2027-01-02', '2027-01-03'], hours = Array.from({ length: 8 }, (_, k) => new Date(at('2027-01-02T00:00Z') + 6 * k * H).toISOString());
  const p = placeOf({ of, forecasts: 2, dates, hours, updated: 'u', history: [{ at: 'x', cells: [[10], [40]] }] }, [{ w: 1, k: 0, a }], 52, -1);
  assert.deepEqual(p.days.map((d) => d.date), dates);
  assert.deepEqual([p.days[0].snow, p.days[1].snow], [[0, null], [3.2, 0]], 'a forecast without that day has nothing for it');
  assert.equal(p.days[1].six.length, 4);
  assert.deepEqual(p.days[1].six.map((s) => s.snow), [0, 0, 50, 0]);
  assert.equal(p.days[1].six[0].at, hours[4]);
  assert.deepEqual(p.days.map((d) => d.history[0].pct), [10, 40]);
});

test('a watch of days on the page: the regions from north to south, how likely in words, the change, and the hours', () => {
  const day = { regions: [{ id: 'wales', pct: [5, 40, 55], when: [] }, { id: 'n-scotland', pct: [20, 60, 20], when: [] }, { id: 'southeast', pct: [0, 3, 97], when: [] }] }, rows = regionsOf(day), by = byChance(rows);
  assert.deepEqual(rows.map((r) => [r.id, r.chance]), [['n-scotland', 80], ['wales', 45], ['southeast', 3]]);
  assert.deepEqual([by.likely, by.possible, by.rest].map((l) => l.map((r) => r.id)), [['n-scotland'], ['wales'], ['southeast']]);
  const history = [['2027-01-01T06:00:00Z', [0, 20]], ['2027-01-01T14:00:00Z', [0, 30]], ['2027-01-01T18:00:00Z', [5, 40]]].map(([t, v]) => ({ at: t, days: [{ wales: v }] }));
  assert.deepEqual(movedOf(history, 0, 'wales', '2027-01-01T18:00:00Z'), { by: 25, at: '2027-01-01T06:00:00Z' });
  assert.equal(movedOf(history.slice(1), 0, 'wales', '2027-01-01T18:00:00Z'), null, 'nothing old enough to compare with');
  assert.equal(hoursOf([0, 10, 60, 70, 45, 10, 0, 0]), '06:00–15:00');
  assert.equal(hoursOf([5, 5, 5, 5, 5, 5, 5, 5]), null);
  assert.equal(hoursOf([50, 60, 60, 60, 60, 60, 60, 60]), 'All day');
  const e = { dates: ['2027-01-02', '2027-01-03'], main: '2027-01-03' };
  assert.deepEqual(['2027-01-01T20:00Z', '2027-01-02T12:00Z', '2027-01-04T02:00Z'].map((t) => firstDay(e, at(t))), Array(3).fill('2027-01-03'));
});

test('a storm’s event is whole: its days, its paths and the parts of the map', () => {
  const e = eventOf('storm-eric.json');
  assert.ok(at(e.track[0]) < at(e.track[1]) && at(e.totals[0]) < at(e.totals[1]));
  assert.ok(e.places.length >= 10 && e.places.every(([n, la, lo]) => n && la > 49 && la < 61 && lo > -11 && lo < 3));
  assert.ok(e.paths.every((p) => p.id && p.name && p.short));
  const edges = e.paths.slice(0, -1).map((p) => p.below);
  assert.ok(edges.every((v, i) => !i || v > edges[i - 1]) && !('below' in e.paths.at(-1)), 'the paths from south to north, and one for no low');
  assert.ok(e.storm.map(at).every((t) => (t - at(e.totals[0])) % (6 * H) === 0) && at(e.storm[0]) < at(e.storm[1]));
  const c = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'snowwatch', 'cells.json'), 'utf8'));
  assert.ok(c.south.length > 100 && c.isles.length > c.south.length);
});

/* ── the detailed maps (server/snowwatch/fine.js, src/lib/snowFine.js) ── */
test('the detailed maps: the runs of the Met Office’s ensemble reach the last hour, the newest first, and none is asked for before it can be whole', () => {
  const span = { first: at('2026-12-29T00:00Z'), last: at('2027-01-01T12:00Z'), end: at('2027-01-02T00:00Z') }, runs = ukRuns(at('2026-12-30T17:00Z'), span);
  assert.ok(runs.length > 3 && runs[0] < at('2026-12-30T16:00Z'), 'an hour that cannot be whole yet is left');
  runs.forEach((t, i) => { if (i) assert.equal(runs[i - 1] - t, H); });
  assert.equal(ukRuns(at('2026-12-20T17:00Z'), span).length, 0, 'nothing before the watch');
  for (const [u] of ukLast(at('2026-12-30T14:00Z'), span.end)) assert.match(u, /\/2026\/12\/30\/T1400Z\/20270102T0000Z-PT0058H00M-/);
});

test('the detailed maps: a place finds its own square of land, the sea has none, and the page and the server count the same squares', () => {
  const dunstable = squareAt(51.886, -0.521);
  assert.ok(dunstable > 0 && squareAt(51.9, -0.521) < dunstable, 'the squares further north come first');
  assert.ok(squareAt(50.371, -4.143) > dunstable, 'Plymouth lies further south');
  assert.equal(squareAt(54.5, 1.5), -1, 'the North Sea');
  assert.equal(squareAt(40.4, -3.7), -1, 'off the map');
  assert.deepEqual(FINE_SQ, PAGE_SQ);
  const [lon, lat] = toLonLat(...toMap(-0.521, 51.886));
  assert.ok(Math.abs(lon + 0.521) < 1e-4 && Math.abs(lat - 51.886) < 1e-4);
});

test('the detailed maps: a square’s numbers are read as they were written, and what is missing stays missing', () => {
  const layers = [['snow', 'cm'], ['snow_1', '%'], ['gust', 'mph'], ['storms', 'risk'], ['first', 'h'], ['last', 'h']].map(([id, unit]) => ({ id, unit }));
  const v = valuesOf({ updated: 'u', cm: [0, 0.5, 2.5], from_: '2027-01-01T00:00Z', layers }, [2, 32, 45, 36, 10, 255]);
  assert.deepEqual([v.snow, v.p1, v.gust, v.storm, v.from, v.to], [2.5, 32, 45, 1, '2027-01-01T10:00:00.000Z', null]);
  assert.equal(chanceAt({ fine: { p1: 31.6, g50: 12.2 } }, 'snow', [0, 0]), 32);
  assert.equal(chanceAt({ fine: { p1: 31.6, g50: 12.2 } }, 'gust', [0, 0]), 12);
  assert.equal(chanceAt({}, 'snow', [0, 5]), 50, 'without the detailed maps the forecasts are counted');
});
