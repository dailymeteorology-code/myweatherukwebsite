/* The Scenarios graphic: the question, the keeping of answers, and the words on the cards (29 Dec 2026). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { scenarioAsked, scenarioKeeper } from './scenarioRuns.js';
import { dayWords, effectWords, rankNames, sourceWords, supportOf, trackWords, whenWords } from '../src/lib/scenarioWords.js';
import { amountAt, isobars, unpack } from '../src/components/scenario/scenarioDraw.js';

const GRID = { x0: -1935000, yTop: 2145000, dx: 30000, nx: 147, ny: 123 };
const NOW = Date.parse('2026-12-29T20:00:00Z');

test('a question is a real day within reach and one of the ensembles, or all', () => {
  assert.deepEqual(scenarioAsked({ day: '2027-01-01' }, NOW), { day: '2027-01-01', from: 'all', n: 3 });
  assert.deepEqual(scenarioAsked({ day: '2026-12-29', from: 'gefs', n: '5' }, NOW), { day: '2026-12-29', from: 'gefs', n: 5 });
  for (const bad of [{}, { day: '2026-12-28' }, { day: '2027-01-15' }, { day: '2027-02-31' }, { day: '2027-01-01; ls' }, { day: ['2027-01-01'] }, { day: '2027-01-01', from: 'ukv' }, { day: '2027-01-01', n: '6' }, { day: '2027-01-01', n: '3; ls' }, { day: '2027-01-01', n: ['3'] }]) assert.equal(scenarioAsked(bad, NOW), null, JSON.stringify(bad));
});

test('one is worked out at a time, an answer stands, and a failure is told once and tried again', async () => {
  let clock = NOW, busy = 0, most = 0, runs = 0, fail = false;
  const tick = () => new Promise((r) => { setTimeout(r, 5); });
  const ask = scenarioKeeper({ now: () => clock, run: async (q, tell) => {
    runs += 1; busy += 1; most = Math.max(most, busy); tell({ done: 1, total: 2, what: 'ECMWF ENS' }); await tick(); busy -= 1;
    if (fail) throw new Error('no run reaches that day');
    return { scenarios: [q.from] };
  } });
  const a = { day: '2027-01-01', from: 'all' }, b = { day: '2027-01-01', from: 'gefs' };
  assert.equal(ask(a).state, 'making'); ask(a);
  assert.equal(ask(b).what, 'Waiting for the one before');
  await tick(); await tick(); await tick(); await tick();
  assert.deepEqual(ask(a), { state: 'ready', scenarios: ['all'] });
  assert.equal(most, 1); assert.equal(runs, 2);
  assert.equal(ask(a, true).state, 'ready');                                 // asked again at once: the same answer
  clock += 3 * 60e3; assert.equal(ask(a).state, 'ready');
  fail = true; assert.equal(ask(a, true).state, 'making');
  await tick(); await tick(); await tick();
  assert.deepEqual(ask(a), { state: 'failed', error: 'no run reaches that day' });
  fail = false; assert.equal(ask(a).state, 'making');
});

test('gaining, the same, losing: less than five points is the same', () => {
  assert.deepEqual([12, 5, 4, 0, -4, -5, null].map((change) => supportOf({ change }).id), ['gaining', 'gaining', 'same', 'same', 'same', 'losing', 'none']);
  assert.equal(supportOf({ change: 9, was: 33, pct: 42 }).detail, 'was 33% in the last run');
  assert.equal(supportOf({ change: -7, was: 30, pct: 22 }).detail, 'down 7 points on the last run');       // a model had no run before: the shares are not alike
});

test('the ranks never tell equal shares apart', () => {
  assert.deepEqual(rankNames([42, 36, 22]), ['Most likely', 'Less likely', 'Least likely']);
  assert.deepEqual(rankNames([40, 40, 20]), ['Joint most likely', 'Joint most likely', 'Least likely']);
  assert.deepEqual(rankNames([50, 25, 25]), ['Most likely', 'Joint least likely', 'Joint least likely']);
  assert.deepEqual(rankNames([20, 50, 30]), ['Least likely', 'Most likely', 'Less likely']);                  // in whatever order they stand
  assert.deepEqual(rankNames([40, 30, 20, 10]), ['Most likely', '', '', 'Least likely']);
  assert.deepEqual(rankNames([50, 50]), ['Equally likely', 'Equally likely']);
  assert.deepEqual(rankNames([100]), ['']);
});

test('the words follow the figures', () => {
  const card = { low: { lat: 50.1, lon: -0.2, i: 1, p: 979 }, track: [{ lat: 50.9, lon: -6.5 }, { lat: 50.1, lon: -0.2 }, { lat: 50.1, lon: 5 }],
    regions: { gust: { sw_england: 62, wales: 40, n_france: 80 }, snow: { wales: 78, midlands: 86, n_england: 51, e_england: 54, n_france: 99 }, rain: { wales: 12 } } };
  assert.equal(trackWords(card), 'The low runs along the Channel');
  assert.equal(effectWords(card), 'Snow likely in the Midlands, Wales, East Anglia and northern England. Strong gusts near 60 mph in southwest England.');
  assert.equal(trackWords({ low: null, track: [] }), 'No single low near the UK');
  assert.match(trackWords({ low: { lat: 55, lon: -12.7 }, track: [] }), /still west of Ireland/);
  assert.equal(effectWords({ regions: { gust: { wales: 30 }, snow: { wales: 3 }, rain: {} } }), 'Little or no snow. No strong winds for the UK.');
  assert.equal(effectWords({ regions: {} }), '');
  const way = [{ lat: 50, lon: -10, at: '2027-01-01T00:00:00+00:00' }, { lat: 50, lon: -5, at: '2027-01-01T06:00:00+00:00' }, { lat: 50, lon: 0, at: '2027-01-01T12:00:00+00:00' }];
  assert.equal(whenWords({ low: { p: 979 }, track: way }), 'Fri 1 Jan, about 09:00 · 979 hPa');
  assert.equal(whenWords({ low: { p: 979 }, track: way.slice(0, 2) }), '979 hPa at midday');
  assert.equal(whenWords({ low: null }), '');
  assert.equal(dayWords('2027-01-01'), 'Friday 1 January 2027');
  assert.equal(sourceWords({ members: 100, models: [{ id: 'ecmwf_ens', run: '2026-12-29T06:00:00+00:00' }, { id: 'aifs_ens', run: '2026-12-29T12:00:00+00:00' }] }), '100 forecasts from ECMWF 06Z and ECMWF AI 12Z, 29 Dec');
});

test('a line of equal pressure round a low is one closed line', () => {
  const g = { nx: 30, ny: 30 }, f = Float32Array.from({ length: 900 }, (_, k) => 980 + Math.hypot((k % 30) - 14.3, Math.floor(k / 30) - 14.6));
  const lines = isobars(f, g, 4);
  assert.deepEqual(Object.keys(lines), ['984', '988', '992', '996']);
  assert.equal(lines[988].length, 1);
  assert.ok(Math.hypot(lines[988][0][0][0] - lines[988][0].at(-1)[0], lines[988][0][0][1] - lines[988][0].at(-1)[1]) < 0.01);
});

test('a town is told the figure of the layer on the map, and nothing where there is next to none', () => {
  const g = GRID, all = (v) => new Float32Array(g.nx * g.ny).fill(v), at = (f, layer = 'wet') => amountAt(f, g, layer, -1.9, 52.5);
  assert.deepEqual(at({ snow: all(64), rain: all(9.5) }), { v: 10, unit: ' mm' });
  assert.deepEqual(at({ snow: all(64), rain: all(9) }, 'snow'), { v: 64, unit: '%' });                       // how likely, never how deep
  assert.equal(at({ snow: all(3) }, 'snow'), null);
  assert.equal(at({ snow: all(0), rain: all(0.4) }), null);
  assert.deepEqual(at({ gust: all(58) }, 'gust'), { v: 58, unit: ' mph' });
  assert.equal(at({}, 'gust'), null);
});

test('the amounts come back as the server packed them', () => {
  const b = (a) => Buffer.from(a).toString('base64'), f = unpack({ amounts: { snowy: b([4, 255, 63]), snow: b([4, 255, 13]), rain: b([5]), gust: b([60]) } });
  assert.deepEqual([...f.snow], [4, NaN, 63]);                                // the share of the forecasts with snow
  assert.deepEqual([...unpack({ amounts: { snow: b([4, 3, 255]) } }).snow], [50, 0, NaN]);   // a graphic saved before there was one
  assert.equal(f.rain[0], 2.5); assert.equal(f.gust[0], 60); assert.equal(f.mslp, null);
});
