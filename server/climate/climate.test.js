import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { grid, districtMeans, toGrid, districtAnomalies, recordMonth, periodMap, countryMean, unofficialFigures, daysIn } from './field.js';
import { periodFigure, standing, pack } from './index.js';

const near = (a, b, d, why) => assert.ok(Math.abs(a - b) <= d, `${why || ''} ${a} is not within ${d} of ${b}`);
const DISTRICTS = grid().head.districts;
/* every district 10 degrees (or 100 mm) in every month of 1991-2020, and what is asked for in 2026 */
const regionsWith = (usual, of2026) => Object.fromEntries([...DISTRICTS, 'UK', 'England', 'Wales', 'Scotland', 'Northern_Ireland'].map((d, k) => {
  const rows = {};
  for (let y = 1991; y <= 2020; y++) rows[y] = Array(12).fill(usual);
  rows[2026] = of2026(d, k);
  return [d, rows];
}));

test('the squares: every one has averages, a district and a place', () => {
  const g = grid();
  assert.equal(g.n, 63296);
  assert.ok(g.district.every((d) => d >= 1 && d <= 10));
  assert.ok(g.near.filter((r) => r < 0).length < 60);
  near(countryMean(g.normals[0][6]), 15.3, 0.1, 'the UK in July');
  near(countryMean(g.normals[3][0], 1), 83, 3, 'England’s rain in January');
  near(countryMean(g.normals[1][6]) - countryMean(g.normals[2][6]), 8.7, 0.4, 'July, high less low');
});

test('the National Grid, against the Ordnance Survey’s own example', () => {
  const [e, n] = toGrid(52.65757, 1.717922);                  // Caister Water Tower, TG 51409 13177, in its own latitude and longitude
  near(e, 651410, 3); near(n, 313177, 3);
});

test('each district’s mean on the map is the Met Office’s', () => {
  const regions = regionsWith(10, (d, k) => Array(12).fill(10 + (k % 10) * 0.3 - 1)), src = { regions, stations: [], recordDir: '/nowhere', keepDir: null };
  const r = periodMap('Tmean', 2026, 3, 1, src), want = districtAnomalies(regions, 'Tmean', 2026, 3);
  districtMeans(r.a).forEach((v, i) => near(v, want[i], 0.02, DISTRICTS[i]));
  assert.deepEqual(r.from, ['official']);
  near(countryMean(r.actual) - countryMean(r.a), countryMean(grid().normals[0][3]), 0.001, 'the value is the average and the difference');
  const wet = regionsWith(100, (d, k) => Array(12).fill(60 + k * 9)), w = periodMap('Rainfall', 2026, 0, 12, { ...src, regions: wet });
  const usual = Float32Array.from(grid().normals[3][0], (_, i) => grid().normals[3].reduce((s, m) => s + m[i], 0));
  const share = districtAnomalies(wet, 'Rainfall', 2026, 0);
  districtMeans(w.a, usual).forEach((v, i) => near(v, share[i], 0.02, DISTRICTS[i]));
  assert.equal(periodMap('Tmean', 2027, 0, 1, src), null, 'a month without figures has no map');
});

test('a month of the day record, and the figures it stands in for', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'climate-')), cells = 94622;
  const write = (month, hi, lo, rain, days, unseen = () => false) => {
    const h0 = Buffer.from(JSON.stringify({ cells, fields: ['tmax', 'tmin', 'rain'], days: Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`) })), l = Buffer.alloc(4), a = new Int16Array(cells * 3 * days);
    l.writeUInt32LE(h0.length);
    for (let c = 0; c < cells; c++) for (let d = 0; d < days; d++) { a[(c * 3) * days + d] = hi * 10; a[(c * 3 + 1) * days + d] = lo * 10; a[(c * 3 + 2) * days + d] = unseen(c) ? -32768 : rain * 10; }
    fs.writeFileSync(path.join(dir, `days-${month}.bin`), Buffer.concat([l, h0, Buffer.from(a.buffer)]));
  };
  try {
    write('2026-02', 12, 4, 3, 28);
    write('2026-06', 20, 10, 2, 11);
    const r = recordMonth(dir, 2026, 1);
    near(r.tmax[500], 12, 1e-4); near(r.tmin[500], 4, 1e-4); near(r.rain[500], 84, 1e-3);
    assert.equal(recordMonth(dir, 2026, 5), null, 'a month that is not whole');
    assert.equal(recordMonth(dir, 2026, 2), null, 'a month that is not there');
    const regions = regionsWith(4, () => Array(12).fill(null)), own = unofficialFigures('Tmean', { regions, stations: [], recordDir: dir, keepDir: path.join(dir, 'keep') });
    assert.deepEqual(Object.keys(own), ['2026-02']);
    near(own['2026-02'].UK, 8, 0.3);
    assert.ok(fs.existsSync(path.join(dir, 'keep', 'months-Tmean.bin')), 'kept for the next time');
    assert.deepEqual(unofficialFigures('Tmean', { regions, stations: [], recordDir: dir, keepDir: path.join(dir, 'keep') }), own, 'and the same when read back');
    /* where the radar does not reach there is no rain in the record: that is not a dry month */
    const g = grid(), far = new Set();
    for (let i = 0; i < g.n; i++) if (g.head.north / 1000 - g.xy[2 * i + 1] > 1100) far.add(g.near[i]);
    write('2026-02', 12, 4, 3, 28, (c) => far.has(c));
    const wet = regionsWith(84, () => Array(12).fill(84)), some = [...Array(g.n).keys()].filter((i) => far.has(g.near[i]));
    assert.ok(some.length > 400);
    const r2 = periodMap('Rainfall', 2026, 1, 1, { regions: wet, stations: [], recordDir: dir, keepDir: null });
    assert.deepEqual(r2.from, ['both']);
    some.forEach((i) => near(r2.a[i], 1, 0.15, 'Shetland'));
    const r3 = periodMap('Rainfall', 2026, 1, 1, { regions: regionsWith(84, () => Array(12).fill(null)), stations: [], recordDir: dir, keepDir: null });
    assert.deepEqual(r3.from, ['record']);
    some.forEach((i) => assert.ok(r3.a[i] > 0.3, 'nor in a month the official figures are not in'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a period’s figure and its place among the years', () => {
  const rows = {}, seasons = {};
  for (let y = 1990; y <= 2026; y++) rows[y] = Array(12).fill(y === 2026 ? 12 : y === 2003 ? 12 : 10);
  near(periodFigure('Tmean', rows, {}, 2025, 0, 12), 10, 1e-9);
  assert.equal(periodFigure('Rainfall', rows, {}, 2026, 5, 3), 36);
  rows[2025] = [0, ...Array(11).fill(10)];
  near(periodFigure('Tmean', rows, {}, 2025, 0, 2), (0 * 31 + 10 * 28) / 59, 1e-9, 'months count by their days');
  seasons[2026] = { ann: 12.34 };
  assert.equal(periodFigure('Tmean', rows, seasons, 2026, 0, 12), 12.34, 'the Met Office’s own figure where it gives one');
  const s = standing('Tmean', rows, {}, 2026, 6, 1);
  assert.deepEqual([s.rank, s.joint, s.of, s.since, s.last, s.high], [1, true, 37, 1990, 2003, true]);
  rows[2026] = [12, null, ...Array(10).fill(null)];
  assert.equal(standing('Tmean', rows, {}, 2026, 0, 2), null, 'not before all its months are in');
  assert.equal(daysIn(2028, 1), 29);
});

test('the file the page reads gives back what was put in', () => {
  const g = grid(), a = Float32Array.from({ length: g.n }, (_, i) => Math.round(Math.sin(i / 90) * 300) / 100), actual = a.map((x) => x + 9), b = pack('Tmean', { var: 'Tmean' }, { a, actual });
  const k = b.readUInt32LE(0), h = JSON.parse(b.toString('utf8', 4, 4 + k)), bits = Math.ceil((g.gw * g.gh) / 32) * 4;
  assert.equal((4 + k) % 4, 0);
  assert.equal(b.length, 4 + k + bits + g.n * 4);
  let land = 0;
  for (let i = 0; i < bits; i++) for (let q = b[4 + k + i]; q; q &= q - 1) land++;
  assert.equal(land, h.n);
  let was = 0;
  for (let i = 0; i < h.n; i += 1) { was = ((was + b.readInt16LE(4 + k + bits + i * 2)) << 16) >> 16; if (i % 997 === 0) near(was / h.scale.a, a[i], 0.006); }
});
