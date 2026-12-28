/**
 * The week ahead: how likely each scenario is, on made-up weeks; and the reading of the site's own model maps, on small
 * made-up files (no network).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { buildScenarios, makeWeek, roundTo100, CITIES, MODELS, POINTS } from './week.js';
import { LAYERS, STEPS, dayStart, daysOf, newestRuns } from './runs.js';
import { GRIDS, projection } from '../../../src/lib/modelGrids.js';

const DAYS = Array.from({ length: 7 }, (_, d) => `2026-10-${String(11 + d).padStart(2, '0')}`);
const CLIMATE = { series: { UK: { vars: { Tmax: { months: Array(12).fill(14) }, Tmin: { months: Array(12).fill(7) } } } } };
function week(m, pressure, { rain = 1, days = 7 } = {}) {
  const whole = DAYS.map((_, d) => d < days), each = (v) => whole.map((w) => (w ? CITIES.map(() => v) : null));
  const field = (f) => whole.map((w) => (w ? POINTS.map(([la, lo]) => f(la, lo)) : null));
  return { ...m, whole, mslp: field(pressure), rain: field(() => rain), city: { tmax: each(14), tmin: each(7), wind: each(20), rain: each(rain) } };
}
const [EC, GFS, UKMO] = MODELS;
const high = (la) => 1010 + (60 - la) * 1.2, low = (la, lo) => 1000 - 10 * Math.exp(-((la - 55) ** 2 + (lo + 3) ** 2) / 20);

test('percentages always sum to 100', () => {
  for (const ps of [[1 / 3, 1 / 3, 1 / 3], [0.5, 0.25, 0.25], [0.371, 0.333, 0.296]]) assert.equal(roundTo100(ps).reduce((a, b) => a + b, 0), 100);
});

test('the outlier model ranks least likely; the agreeing pair rank higher', () => {
  // ECMWF and GFS: high to the south (westerly); UKMO: deep low over the UK.
  const r = buildScenarios([week(EC, high), week(GFS, (la) => high(la) + 0.5), week(UKMO, low, { rain: 5 })], { days: DAYS, climate: CLIMATE });
  assert.equal(r.scenarios.length, 3);
  assert.equal(r.scenarios[2].model, 'UKMO');
  assert.deepEqual(r.scenarios.map((s) => s.rank), ['Most likely', 'Less likely', 'Least likely']);
  assert.equal(r.scenarios.reduce((s, x) => s + x.probability, 0), 100);
  assert.ok(r.scenarios[0].probability >= r.scenarios[2].probability);
  const ec = r.scenarios.find((s) => s.model === 'ECMWF');
  assert.equal(ec.week.flow, 'westerly');
  assert.equal(ec.daily.length, 7);
  assert.equal(ec.week.rain, 7);
  assert.ok(r.scenarios.find((s) => s.model === 'UKMO').centres.some((c) => c.type === 'L'));
});

test('a model that ends early is compared over the days it has, and says so', () => {
  const r = buildScenarios([week(EC, high), week(GFS, high), week(UKMO, high, { days: 5 })], { days: DAYS, climate: CLIMATE });
  const u = r.scenarios.find((s) => s.model === 'UKMO');
  assert.equal(u.daysAvailable, 5);
  assert.deepEqual(u.daily.map((d) => !!d.missing), [false, false, false, false, false, true, true]);
  assert.deepEqual(u.agreement.map((a) => a.pct), [100, 100]);
  assert.equal(u.week.rain, 5);
});

test('the days are the UK\'s: from midnight in winter, from 23:00 UTC in summer', () => {
  assert.equal(new Date(dayStart('2026-12-29')).toISOString(), '2026-12-29T00:00:00.000Z');
  assert.equal(new Date(dayStart('2026-07-29')).toISOString(), '2026-07-28T23:00:00.000Z');
  assert.deepEqual(daysOf(Date.parse('2026-12-28T00:00:00Z')).at(-1), { date: '2027-01-03', from: 144, to: 168 });
  assert.deepEqual(daysOf(Date.parse('2026-07-28T00:00:00Z')).slice(0, 2), [{ date: '2026-07-28', from: 0, to: 23 }, { date: '2026-07-29', from: 23, to: 47 }]);
});

/* ── the maps themselves ── */
const RUN = Date.parse('2026-12-28T00:00:00Z'), NOW = RUN + 9 * 3600e3;
const ENC = { mslp: { lo: 930, hi: 1060, scale: 'lin' }, t2: { lo: -35, hi: 45, scale: 'lin' }, wind10: { lo: 0, hi: 150, scale: 'lin' }, precip_total: { lo: 0, hi: 400, scale: 'sqrt' } };
const MAPS = new Map();                                        // the same map is packed once
function put(root, model, tag, v, s, value) {
  const { nx, ny } = GRIDS.eu, e = ENC[v], dir = path.join(root, model, tag, v);
  const q = Math.round(254 * (e.scale === 'sqrt' ? Math.sqrt(value / e.hi) : (value - e.lo) / (e.hi - e.lo))), key = `${v}:${q}`;
  if (!MAPS.has(key)) {
    const head = Buffer.from(JSON.stringify({ var: v, nx, ny, ...e })), n = Buffer.alloc(4);
    n.writeUInt32LE(head.length); MAPS.set(key, zlib.gzipSync(Buffer.concat([n, head, Buffer.alloc(nx * ny, q)]), { level: 1 }));
  }
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, `${s}.bin`), MAPS.get(key));
}
/* warmest at 15:00, coldest at 03:00; half a millimetre an hour; a pressure of its own */
const VALUE = { t2: (s) => 5 + 4 * Math.cos(((s - 15) / 24) * 2 * Math.PI), wind10: (s) => (s === 33 ? 60 : 15), precip_total: (s) => s / 2 };

test('the week ahead is read from the newest midnight run that all three models have', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mwuk-week-'));
  try {
    const all = (model, tag, p, upTo = 168) => { for (const v of LAYERS) for (const s of STEPS) if (!(v === 'precip_total' && (s === 0 || s > upTo))) put(root, model, tag, v, s, v === 'mslp' ? p : VALUE[v](s)); };
    all('ifs', '20261228T0000Z', 1000); all('gfs', '20261228T0000Z', 1002);
    assert.equal(await makeWeek(root, { now: RUN - 24 * 3600e3 }), null, 'a run of tomorrow is no run');
    assert.equal((await newestRuns(root, MODELS.map((m) => m.id), NOW)).key, '20261228T0000Z ifs:7 gfs:7', 'two are enough when there is no third');
    all('mo_global', '20261228T0000Z', 1004, 144);
    const w = await makeWeek(root, { climate: CLIMATE, now: NOW });
    assert.equal(w.key, '20261228T0000Z ifs:7 gfs:7 mo_global:6');
    assert.equal(await makeWeek(root, { now: NOW, known: w.key }), null, 'the same run is not worked out twice');
    assert.equal(w.validFrom, '2026-12-28'); assert.equal(w.validTo, '2027-01-03'); assert.equal(w.run, '2026-12-28T00:00:00.000Z');
    const ec = w.scenarios.find((s) => s.model === 'ECMWF'), u = w.scenarios.find((s) => s.model === 'UKMO');
    ec.daily.forEach((d, i) => {
      const near = i < 6 ? 0.3 : 0.65;                         // the last day's maps are six hours apart
      assert.ok(Math.abs(d.tmax - 9) < near, `high ${d.tmax}`); assert.ok(Math.abs(d.tmin - 1) < near, `low ${d.tmin}`); assert.ok(Math.abs(d.rain - 12) < 1.2, `rain ${d.rain}`);
    });
    assert.equal(ec.daily[1].wind, 60); assert.equal(ec.daily[2].wind, 15);
    assert.ok(Math.abs(ec.week.rain - 84) < 1.5); assert.ok(Math.abs(ec.mslp[0] - 1000) < 0.3);
    assert.equal(u.daysAvailable, 6); assert.ok(u.daily[6].missing);
    assert.deepEqual(u.agreement.map((a) => [a.model, Math.round(a.rms)]), [['ECMWF', 4], ['GFS', 2]]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the map\'s points and the cities lie on the models\' grid', () => {
  const P = projection('eu');
  for (const [la, lo] of [...POINTS, ...CITIES.map(([, a, b]) => [a, b])]) { const [x, y] = P.toGrid(lo, la); assert.ok(x > 1 && y > 1 && x < GRIDS.eu.nx - 1 && y < GRIDS.eu.ny - 1); }
});
