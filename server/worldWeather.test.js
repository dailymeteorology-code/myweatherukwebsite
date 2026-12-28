/* The world cubes' reader (worldWeather.js), on small cubes made here. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chanceOver } from '../src/lib/rainChance.js';

process.env.MODELDATA_TEST = '1';
process.env.MODELDATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'world-'));
const { abroadAt, aheadOf, aiAt, aiUrls, carryOn, chancesOf, cornersOf, cubes3, curve, dueRuns, halfDay, halfway, lateSteps, lateUrls, leanOn, LEAN, lutOf, mixChances, moveOn, nearSteps, nearUrls, murkGone, mwukThere, ownWeight, readPlace, settle, snowShare, soonAt }
  = await import('./worldWeather.js');
const { europeDue } = await import('./modelData.js');
const H = 3600e3, near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} is not ${b}`);

const VARS = {
  t2: { rel: 0.25 }, tmax_step: { rel: 0.25 }, tmin_step: { rel: 0.25 }, tmax_lo: { rel: 0.25 }, tmax_hi: { rel: 0.25 }, tmin_lo: { rel: 0.25 }, tmin_hi: { rel: 0.25 },
  precip_step: { lo: 0, hi: 100, scale: 'sqrt' }, precip_hi: { lo: 0, hi: 100, scale: 'sqrt' }, p_rain: { lo: 0, hi: 100 }, p_rain12: { lo: 0, hi: 100 }, snow_share: { lo: 0, hi: 100 },
  wind10: { lo: 0, hi: 127 }, gust10: { lo: 0, hi: 127 }, wdir10: { lo: 0, hi: 360 }, rh2: { lo: 0, hi: 100 }, tcc: { lo: 0, hi: 100 }, mslp: { lo: 900, hi: 1080 },
};
const ORDER = Object.keys(VARS);
const code = (e, v, base) => (v == null || Number.isNaN(v) ? 255 : e.rel ? Math.round((v - base) / e.rel)
  : Math.round(((e.scale === 'sqrt' ? Math.sqrt(v) : v) - (e.scale === 'sqrt' ? Math.sqrt(e.lo) : e.lo)) / ((e.scale === 'sqrt' ? Math.sqrt(e.hi) : e.hi) - (e.scale === 'sqrt' ? Math.sqrt(e.lo) : e.lo)) * 254));
/** A cube of a 1-degree world with land in the cells given: [{ row, col, base, land, m, v: (variable, step) => value }]. */
function made(cells, steps = [168, 174, 180, 186], tag = '20260101T0000Z') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'late-')), d = path.join(dir, tag);
  fs.mkdirSync(d);
  const grid = { ny: 181, nx: 360, lat0: 90, dlat: -1, lon0: -180, dlon: 1 }, S = steps.length, width = 4 + ORDER.length * S;
  const ix = Buffer.alloc(4 * grid.ny * grid.nx, 0xff), cube = Buffer.alloc(cells.length * width);
  cells.forEach((c, n) => {
    ix.writeInt32LE(n, 4 * (c.row * grid.nx + c.col));
    cube.writeInt8(c.base, n * width); cube.writeUInt8(c.land, n * width + 1); cube.writeInt16LE(c.m, n * width + 2);
    ORDER.forEach((name, j) => steps.forEach((s, i) => cube.writeUInt8(code(VARS[name], c.v(name, i), c.base), n * width + 4 + j * S + i)));
  });
  fs.writeFileSync(path.join(d, 'index.i32'), ix);
  fs.writeFileSync(path.join(d, 'cube.u8'), cube);
  fs.writeFileSync(path.join(d, 'manifest.json'), JSON.stringify({ version: 3, kind: 'late', run: '2026-01-01T00:00:00Z', tag, steps, head: 4, grid, order: ORDER, vars: VARS, members: { ifs: 25, aifs: 25 }, built: 'x' }));
  return dir;
}
const plain = (t) => (name) => ({ t2: t, tmax_step: t, tmin_step: t, tmax_lo: t - 2, tmax_hi: t + 3, tmin_lo: t - 3, tmin_hi: t + 2, precip_step: 4, precip_hi: 9, p_rain: 60, p_rain12: 75, snow_share: 50, wind10: 10, gust10: 20, wdir10: 350, rh2: 80, tcc: 90, mslp: 1000 })[name];

test('the four cells round a place, round the date line and off the poles', () => {
  const g = { ny: 721, nx: 1440, lat0: 90, dlat: -0.25, lon0: -180, dlon: 0.25 };
  const c = cornersOf(g, 51.6, -0.1);
  assert.equal(c.length, 4);
  near(c.reduce((s, k) => s + k.w, 0), 1);
  near(c.reduce((s, k) => s + k.w * (90 - k.row * 0.25), 0), 51.6);
  near(c.reduce((s, k) => s + k.w * (-180 + k.col * 0.25), 0), -0.1);
  assert.deepEqual([...new Set(cornersOf(g, 0.1, 179.9).map((k) => k.col))].sort((a, b) => a - b), [0, 1439]);
  assert.deepEqual(cornersOf(g, 51.5, 0.25).map((k) => [k.row, k.col]), [[154, 721]]);       // on a cell: that cell alone
  assert.ok(cornersOf(g, -90, 10).every((k) => k.row === 720));
});

test('a byte is a value, 255 is none, a temperature counts from its cell\'s base', () => {
  assert.equal(lutOf({ rel: 0.25 })[40], 10);
  assert.ok(Number.isNaN(lutOf({ lo: 0, hi: 100 })[255]));
  near(lutOf({ lo: 0, hi: 100, scale: 'sqrt' })[127], 25, 1e-4);
});

test('a place takes its nearest land cells, brought to its own height', async () => {
  /* 40 N 10 E on a cell of land at 100 m, 12 degrees; east of it a mountain cell at 1,100 m with 2 degrees; north of it a cell mostly sea */
  const dir = made([{ row: 50, col: 190, base: -20, land: 100, m: 100, v: plain(12) }, { row: 50, col: 191, base: -20, land: 100, m: 1100, v: plain(2) }, { row: 49, col: 190, base: -20, land: 10, m: 0, v: plain(20) }]);
  const [cube] = await cubes3('late', dir);
  const on = await readPlace(cube, 40, 10);
  near(on.v.t2[0], 12); assert.equal(on.metres, 100); near(on.land, 100);
  /* half-way to the mountain: at its own 600 m both cells say the same, 8.75 */
  const half = await readPlace(cube, 40, 10.5, 600);
  near(half.v.t2[1], (12 - 3.25 + 2 + 3.25) / 2);
  near(half.v.wdir10[0], 350, 0.8);
  /* the sea cell hardly counts */
  const coast = await readPlace(cube, 40.5, 10);
  assert.ok(coast.v.t2[0] > 12 && coast.v.t2[0] < 12.4, coast.v.t2[0]);
  assert.equal(await readPlace(cube, 0, -30), null);                                         // open sea
});

test('six hours drawn as two times three: through the highest and the lowest on the way', () => {
  const day = halfway(5, 7, 11, 4.9);                                                         // a day's top between 5 and 7
  assert.ok(day.mid > 10 && day.mid <= 11, day.mid);
  assert.equal(Math.max(day.first.max, day.second.max), 11);
  assert.equal(Math.min(day.first.min, day.second.min), 4.9);
  assert.equal(day.second.max, 11);                                                           // nearer the warmer end
  const night = halfway(3, 5, 5, -1);
  assert.ok(night.mid < 0 && night.mid >= -1);
  assert.equal(night.first.min, -1);
  near(halfway(4, 8, 8, 4).mid, 6);                                                           // neither passed: a straight line
});

test('the late steps: rain halved, wind turned the short way, the first step only a beginning', () => {
  const v = Object.fromEntries(ORDER.map((n) => [n, [0, 1, 2].map(() => plain(6)(n))]));
  v.wdir10 = [350, 10, 10]; v.t2 = [6, 8, 10]; v.tmax_step = [6, 8, 10]; v.tmin_step = [6, 6, 8];
  const s = lateSteps({ steps: [168, 174, 180], runMs: 0 }, v);
  assert.deepEqual(s.map((x) => x.t / H), [171, 174, 177, 180]);
  assert.deepEqual(s.map((x) => x.span), [3, 3, 3, 3]);
  assert.deepEqual(s.slice(0, 2).map((x) => x.t2), [7, 8]);
  assert.equal(s[0].wdir10, 0);
  assert.equal(s[0].precip_step, 2); assert.equal(s[0].snow_step, 1);
  assert.equal(s[0].p_rain12, 75);
  assert.ok(s[0].td2 < s[0].t2);
  assert.ok(s[1].tmax_lo < s[1].tmax_step && s[1].tmax_hi > s[1].tmax_step);
});

test('the late days\' usual error: the highs up, the lows as they were, the ranges wider', () => {
  /* two days of three-hourly steps: 4 degrees at six in the morning, 10 at three in the afternoon, in mid-January */
  const day = 14 * 24 * H, T = (h) => 7 - 3 * Math.cos((2 * Math.PI * ((h % 24) - 3)) / 24);
  const steps = Array.from({ length: 17 }, (_, i) => {
    const h = i * 3, t2 = T(h), max = Math.max(T(h), T(h - 1.5), T(h - 3)), min = Math.min(T(h), T(h - 1.5), T(h - 3));
    return { t: day + h * H, span: 3, t2, td2: 3, rh2: 70, tmax_step: max, tmin_step: min, tmax_lo: max - 2, tmax_hi: max + 3, tmin_lo: min - 2, tmin_hi: min + 1 };
  });
  const top = (s, k) => Math.max(...s.map((x) => x[k])), low = (s, k) => Math.min(...s.map((x) => x[k]));
  const s = settle(steps);
  near(top(s, 'tmax_step') - top(steps, 'tmax_step'), 1.1, 0.02);                             // in the middle of winter; 1.9 in summer
  near(low(s, 'tmin_step'), low(steps, 'tmin_step'), 0.02);
  for (let i = 1; i < s.length; i++) assert.ok(Math.abs((s[i].t2 - s[i - 1].t2) - (steps[i].t2 - steps[i - 1].t2)) < 0.6, 'no step in the curve');
  const k = s.findIndex((x) => x.tmax_step === top(s, 'tmax_step'));
  near(s[k].tmax_step - s[k].tmax_lo, 3, 0.02); near(s[k].tmax_hi - s[k].tmax_step, 4.5, 0.02);
  near(s[2].tmin_step - s[2].tmin_lo, 3.4, 0.02);
  assert.ok(s[k].rh2 < 100 && s[k].t2 > s[k].td2);
  const july = settle(steps.map((x) => ({ ...x, t: x.t + 181 * 24 * H })));
  near(top(july, 'tmax_step') - top(steps, 'tmax_step'), 1.9, 0.02);
  const abroad = settle(steps, false);                                                        // not measured there: the ranges alone
  assert.equal(top(abroad, 'tmax_step'), Math.round(top(steps, 'tmax_step') * 100) / 100);
  near(abroad[k].tmax_hi - abroad[k].tmax_step, 4.5, 0.02);
  assert.deepEqual(settle([{ t: 0, span: 3, t2: 5 }]), [{ t: 0, span: 3, t2: 5 }]);
});

test('the outlook is carried on after its last step, and no further back', () => {
  const out = { times: [165 * H, 168 * H], src: [0, 0], span: [3, 3], v: { t2: [5, 6], vis: [20, 20] }, p_rain: [10, 20], p_thunder: [0, 0], runs: [{ model: 'mo_global' }] };
  const v = Object.fromEntries(ORDER.map((n) => [n, [0, 1, 2, 3].map(() => plain(6)(n))]));
  const late = { run: { model: 'ECMWF' }, steps: lateSteps({ steps: [156, 162, 168, 174], runMs: 2 * H }, v) };
  carryOn(out, late);
  assert.deepEqual(out.times.map((t) => t / H), [165, 168, 170, 173, 176]);
  assert.deepEqual(out.src, [0, 0, 1, 1, 1]);
  assert.equal(out.runs[1].model, 'ECMWF');
  assert.equal(out.span[2], 2);                                                               // 167 to 170, of which 168 to 170 is new
  near(out.v.precip_step[2], 2 * 2 / 3, 0.01);
  for (const k of Object.keys(out.v)) assert.equal(out.v[k].length, out.times.length, k);
  assert.equal(out.v.vis[3], null); assert.equal(out.v.p_rain12[0], null); assert.equal(out.v.p_rain12[3], 75);
  assert.equal(out.p_rain.length, out.times.length);
  const same = { times: [500 * H], src: [0], span: [3], v: { t2: [5] }, p_rain: [1], p_thunder: [0], runs: [{}] };
  assert.equal(carryOn(same, late).times.length, 1);
  assert.equal(carryOn(same, null).times.length, 1);
});

test('which runs are due: the newest 00Z and 12Z that can be whole, back to the one on hand', () => {
  const at = (s) => Date.parse(s);
  assert.deepEqual(dueRuns(at('2026-12-25T18:40:00Z'), at('2026-12-25T00:00:00Z')).map((d) => d.toISOString().slice(0, 13)), ['2026-12-25T12']);
  assert.deepEqual(dueRuns(at('2026-12-25T18:10:00Z'), at('2026-12-25T00:00:00Z')), []);
  assert.deepEqual(dueRuns(at('2026-12-25T07:00:00Z')).map((d) => d.toISOString().slice(0, 13)), ['2026-12-25T00', '2026-12-24T12', '2026-12-24T00']);
  assert.match(lateUrls(new Date('2026-12-25T12:00:00Z'))[0], /20261225\/12z\/ifs\/0p25\/enfo\/20261225120000-276h-enfo-ef\.index$/);
  assert.ok(nearUrls(new Date('2026-12-25T12:00:00Z')).every((u) => /\/global-deterministic-10km\/20261225T1200Z\/20270101T1200Z-PT0168H00M-[a-z_0-9A-Z-]+\.nc$/.test(u)));
  /* the AI model's four a day */
  assert.deepEqual(dueRuns(at('2026-12-27T17:29:00Z'), at('2026-12-27T00:00:00Z'), 5.3, 6).map((d) => d.toISOString().slice(0, 13)), ['2026-12-27T12', '2026-12-27T06']);
  assert.deepEqual(dueRuns(at('2026-12-27T05:10:00Z'), at('2026-12-26T18:00:00Z'), 5.3, 6), []);
  assert.match(aiUrls(new Date('2026-12-27T18:00:00Z'))[0], /20261227\/18z\/aifs-single\/0p25\/oper\/20261227180000-168h-oper-fc\.index$/);
});

/* ── the second opinion on the first seven days ── */
const AT = [0, 3, 6, 9, 12, 24, 36], leanCube = (more = []) => ({ runMs: 0, cols: ['t2', 'rh2', 'wind10', 'gust10', 'wdir10', 'mslp', ...more].map((name) => ({ name, steps: more.includes(name) ? [30, 36] : AT })) });
const flat = (x) => AT.map(() => x);
const same = () => ({ t2: flat(10), rh2: flat(60), wind10: flat(10), gust10: flat(20), wdir10: flat(270), mslp: flat(1000) });
const TD = (() => { const g = Math.log(0.6) + (17.625 * 10) / 253.04; return (243.04 * g) / (17.625 - g); })();       // the dew point of 10 degrees and 60 %
const other = (run, d) => ({ run: run * H, at: [0, 6, 12].map((h, i) => ({ t: h * H, t2: 10 + d.t2[i], td2: TD + (d.td2?.[i] ?? 0), wind10: d.wind10 ?? 10, wdir10: d.wdir10 ?? 270, mslp: 1000 + (d.mslp ?? 0) })) });

test('a second opinion: drawn towards it on a line between its hours, and let go in the day after its last', () => {
  const v = same(), q = leanOn(leanCube(), v, other(0, { t2: [4, 4, -2], mslp: 2 }));
  q.t2.forEach((x, i) => near(x, 10 + LEAN.t2 * [4, 4, 4, 1, -2, -1, 0][i]));
  q.mslp.forEach((x, i) => near(x, 1000 + LEAN.mslp * [2, 2, 2, 2, 2, 1, 0][i]));
  assert.deepEqual(v, same());                               // what was read stays as it was
  /* the damp goes with the warmth: the same dew point in warmer air is a lower humidity, never over 100 % */
  assert.ok(q.rh2[0] < 60 && q.rh2[4] > 60);
  near(leanOn(leanCube(), same(), other(0, { t2: [0, 0, 0] })).rh2[0], 60, 1e-6);
  assert.ok(leanOn(leanCube(), same(), other(0, { t2: [-9, -9, -9], td2: [9, 9, 9] })).rh2.every((x) => x <= 100 + 1e-9));
});

test('a second opinion on the wind: its strength, its gusts and where it comes from', () => {
  const q = leanOn(leanCube(), same(), other(0, { t2: [0, 0, 0], wind10: 20, wdir10: 0 }));
  near(q.wind10[0], 10 + LEAN.wind10 * 10);
  near(q.gust10[0], (20 * (q.wind10[0] + 2)) / 12);
  assert.ok(q.wdir10[0] > 270 && q.wdir10[0] < 360);
  assert.equal(leanOn(leanCube(), { ...same(), wdir10: flat(NaN) }, other(0, { t2: [0, 0, 0] })).wdir10[0], NaN);
});

test('without a second opinion the forecast stays, an old one has less of a say, and none after two days', () => {
  const v = same();
  assert.equal(leanOn(leanCube(), v, null), v);
  assert.equal(leanOn(leanCube(), v, other(-48, { t2: [4, 4, 4] })), v);
  near(leanOn(leanCube(), v, other(-30, { t2: [4, 4, 4] })).t2[0], 10 + (LEAN.t2 * 4) / 2);
  near(leanOn(leanCube(), v, other(6, { t2: [4, 4, 4] })).t2[0], 10 + LEAN.t2 * 4);          // a run later than the forecast's own
});

test('the highest and lowest of six hours go along, and are never short of the ends', () => {
  const v = { ...same(), tmax_step: [13, 10.5], tmin_step: [9, 9.5] }, q = leanOn(leanCube(['tmax_step', 'tmin_step']), v, { run: 0, at: [24, 30, 36].map((h, i) => ({ t: h * H, t2: 10 + [0, 4, 8][i], td2: 0, wind10: 10, wdir10: 270, mslp: 1000 })) });
  near(q.t2[6], 10 + LEAN.t2 * 8);
  near(q.tmax_step[0], 13 + LEAN.t2 * 2);
  near(q.tmax_step[1], q.t2[6]);                             // 10.5 + 0.65 x 6 is less than the temperature at the end
  assert.ok(q.tmin_step[1] <= 10 + LEAN.t2 * 4 + 1e-9);
});

test('the newest run of the second opinion gives an hour, an older one the hours before it', async () => {
  const cell = (t) => [{ row: 50, col: 190, base: -20, land: 100, m: 100, v: plain(t) }];
  const dir = made(cell(12), [0, 6, 12]), older = made(cell(5), [0, 6, 12, 18], '20251231T1200Z');
  fs.renameSync(path.join(older, '20251231T1200Z'), path.join(dir, '20251231T1200Z'));
  const f = path.join(dir, '20251231T1200Z', 'manifest.json');
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), run: '2025-12-31T12:00:00Z' }));
  const a = await aiAt(40, 10, 100, await cubes3('ai', dir)), t0 = Date.parse('2026-01-01T00:00:00Z');
  assert.equal(a.run, t0);
  assert.deepEqual(a.at.map((x) => [(x.t - t0) / H, x.t2]), [[-12, 5], [-6, 5], [0, 12], [6, 12], [12, 12]]);
  assert.equal(await aiAt(40, 10, 100, []), null);
});

/* ── the near cube: the first seven days ── */
const STEPS = [0, 1, 2, 3, 6, 9, 12], THREE = [0, 3, 6, 9, 12];
const nearCube = (own = {}) => ({
  kind: 'near', tag: '20260621T0000Z', runMs: Date.parse('2026-06-21T00:00:00Z'), steps: STEPS, man: { run: '2026-06-21T00:00:00Z', spans: [0, 1, 1, 1, 3, 3, 3] },
  cols: ['t2', 'precip_step', 'p_rain', 'tcc', 'wind10', 'wdir10', 'rh2', 'uv_down', 'tmax_step', 'tmin_step'].map((name) => ({ name, steps: own[name] || STEPS })),
});
const nearValues = () => ({
  t2: [10, 10, 11, 12, 18, 20, 21], precip_step: [NaN, 0, 0.4, 0.2, 3, 0, 0], p_rain: [NaN, 5, 60, 40, 90, 10, 0], tcc: [50, 50, 60, 70, 100, 40, 10],
  wind10: [10, 16, 22, 10, 10], wdir10: [350, 20, 20, 20, 20], rh2: [80, 80, 85, 90, 95, 60, 50], uv_down: [0, 0, 0.25, 0.75, 1.5], tmax_step: [19, 22], tmin_step: [9, 17],
});
const OWN = { wind10: THREE, wdir10: THREE, uv_down: THREE, tmax_step: [6, 12], tmin_step: [6, 12] };

test('the near steps: every variable at its own hours, drawn between them for the rest', () => {
  const s = nearSteps(nearCube(OWN), nearValues(), 51.5, 0);
  assert.deepEqual(s.map((x) => (x.t - Date.parse('2026-06-21T00:00:00Z')) / H), STEPS);
  assert.deepEqual(s.map((x) => x.span), [null, 1, 1, 1, 3, 3, 3]);
  assert.deepEqual(s.slice(0, 4).map((x) => x.wind10), [10, 12, 14, 16]);
  assert.deepEqual(s.slice(0, 4).map((x) => x.wdir10), [350, 0, 10, 20]);                    // round by north, not by south
  assert.equal(s[0].p_rain, null); assert.equal(s[0].precip_step, null);                     // the first time has no hour before it
  assert.equal(s[2].p_rain, 60); near(s[4].precip_rate, 1);
  assert.equal(s[4].tmax_step, 19); assert.equal(s[4].tmin_step, 9);                         // the model's own highest and lowest
  assert.ok(s[5].tmax_step >= 20 && s[5].tmin_step <= 18, 'none of its own for 09: the curve through the hours says');
  assert.equal(s[2].snow_step, 0);
  assert.ok(s[2].td2 < s[2].t2);
  /* the UV goes with the sun between two of its hours: at 04:00 more than none */
  assert.equal(s[1].uv_down, 0); assert.equal(s[4].uv_down, 0.25);
});

test('snow or rain, from the air at the ground', () => {
  assert.equal(snowShare(-5, 90), 1); assert.equal(snowShare(6, 90), 0);
  near(snowShare(0.7, 100), 0.5, 0.1);
  assert.ok(snowShare(3, 40) > snowShare(3, 95), 'dry air chills what falls through it');
  assert.ok(snowShare(1, NaN) > 0 && snowShare(1, NaN) < 1);
});

test('a curve through the hours goes through each of them', () => {
  const T = curve([0, 3, 6, 9], [4, 9, 10, 5]);
  [[0, 4], [3, 9], [6, 10], [9, 5]].forEach(([h, t]) => near(T(h), t));
  assert.ok(T(5) > 10, 'and over the top between two of them');
});

test('the half-day of a time, by the sun', () => {
  const at = (s) => halfDay(Date.parse(s), 0);
  assert.equal(at('2026-12-25T07:00:00Z'), at('2026-12-25T17:00:00Z'));
  assert.notEqual(at('2026-12-25T05:00:00Z'), at('2026-12-25T07:00:00Z'));
  assert.equal(at('2026-12-25T19:00:00Z'), at('2026-12-26T05:00:00Z'));
  /* New York's day is about 11 to 23 UTC: of the two ways six-hour steps can be paired, the nearer is 12 to 24 */
  assert.equal(halfDay(Date.parse('2026-12-25T13:00:00Z'), -74), halfDay(Date.parse('2026-12-25T23:00:00Z'), -74));
});

test('the chances some days ahead come from the ensembles, the hours from the run', () => {
  const run = Date.parse('2026-12-25T00:00:00Z'), hours = [20, 121, 122, 123, 124, 125, 126, 129, 132];
  const out = { times: hours.map((h) => run + h * H), src: hours.map(() => 0), span: [1, 1, 1, 1, 1, 1, 1, 3, 3], v: { t2: hours.map(() => 5) },
    p_rain: [100, 0, 0, 100, 100, 0, 0, 0, 0], p_thunder: hours.map(() => null), runs: [{ model: 'mo_global', run: '2026-12-25T00:00:00Z' }] };
  const chances = [24, 126, 132].map((h, i) => ({ t: run + h * H, p6: [10, 50, 60][i], p12: [10, 80, 80][i] }));
  mixChances(out, chances, 0);
  assert.equal(out.p_rain[0], 100, 'the first two days stay the run\'s own');
  assert.ok(out.p_rain[3] > out.p_rain[1], 'the hours it has rain in stay the likelier ones');
  assert.ok(out.p_rain[3] < 65 && out.p_rain[1] > 10, `${out.p_rain}`);
  assert.ok(out.p_rain[7] > 0 && out.p_rain[7] < 60, 'dry in the one run, wet in most of the forecasts');
  assert.equal(out.v.p_rain12[0], null);
  assert.ok(out.v.p_rain12[3] >= 80 && out.v.p_rain12[3] <= 84);
  assert.equal(mixChances(out, null, 0), out);
});

test('abroad an hour has half the chance that ECMWF\'s forecasts give its six hours, whichever of them it is', () => {
  const run = Date.parse('2026-12-25T00:00:00Z'), hours = [31, 32, 33, 34, 35, 36], own = [0, 0, 100, 100, 0, 0];
  const out = { times: hours.map((h) => run + h * H), src: hours.map(() => 0), span: hours.map(() => 1), v: {}, p_rain: own.slice(), p_thunder: hours.map(() => null), runs: [{ model: 'mo_global', run: '2026-12-25T00:00:00Z' }] };
  mixChances(out, [{ t: run + 36 * H, p6: 80, p12: 90 }], 0, 0);
  out.p_rain.forEach((p, i) => assert.equal(p, Math.round(ownWeight(hours[i]) * own[i] + (1 - ownWeight(hours[i])) * 40)));
  assert.ok(out.p_rain[2] > out.p_rain[0] + 40, 'the hours the run has its rain in stay the likelier ones');
});

test('in the UK MWUK\'s own chance of rain stands alone to its last step', () => {
  const run = Date.parse('2026-12-25T00:00:00Z'), hours = [48, 51, 54, 57, 60, 63, 66, 126, 132], own = [10, 20, 60, 40, 30, 0, 0, 20, 70];
  const forecast = (mwuk) => ({ times: hours.map((h) => run + h * H), src: hours.map(() => 0), span: hours.map((h) => (h > 120 ? 6 : 3)), v: {}, p_rain: own.slice(), p_thunder: hours.map(() => null),
    runs: [{ model: 'ukv', run: '2026-12-25T00:00:00Z' }, { model: 'consensus', run: '2026-12-25T00:00:00Z' }], ...(mwuk ? { mwuk: { ri: 1, from: run, to: run + 126 * H } } : {}) });
  const chances = hours.map((h) => ({ t: run + h * H, p6: 50, p12: 65 })), a = mixChances(forecast(true), chances, 0), b = mixChances(forecast(false), chances, 0);
  assert.deepEqual(a.p_rain.slice(0, 8), own.slice(0, 8), 'the number its map shows');
  assert.ok(b.p_rain[3] !== own[3], 'without it the ensembles have their say');
  assert.ok(a.p_rain[8] < 70 && a.p_rain[8] === b.p_rain[8], 'past its last step they have it again');
  assert.equal(a.v.p_rain12[3], Math.round(chanceOver([40, 30, 0, 0].map((p) => ({ p, span: 3 })))));          // half a day's: that of its four steps
  assert.ok(a.p_rain.slice(0, 8).every((p, i) => a.v.p_rain12[i] == null || a.v.p_rain12[i] >= p));
});

test('and past its cube, over the days that are the ensembles\', as far as it goes', () => {
  const run = Date.parse('2026-12-25T00:00:00Z'), hours = [165, 168, 171, 174, 177, 180, 183, 186], own = [20, 30, 25, 25, 40, 40, 70, 70];
  const out = (chanceTo) => ({ times: hours.map((h) => run + h * H), src: hours.map(() => 2), span: hours.map(() => 3), v: { p_rain12: hours.map(() => 88) }, p_rain: own.slice(), p_thunder: hours.map(() => null),
    runs: [{ model: 'mo_global', run: '2026-12-25T00:00:00Z' }, { model: 'consensus', run: '2026-12-25T00:00:00Z' }, { model: 'ECMWF', run: '2026-12-25T00:00:00Z', members: 50 }], mwuk: { ri: 1, from: run, to: run + 168 * H, ...(chanceTo ? { chanceTo: run + chanceTo * H } : {}) } });
  const chances = [168, 174, 180, 186].map((h) => ({ t: run + h * H, p6: 80, p12: 88 })), of = (...ps) => Math.round(chanceOver(ps.map((p) => ({ p, span: 3 })), 7));
  const a = mixChances(out(180), chances, 0);
  assert.deepEqual(a.p_rain, own, 'its own numbers stand');
  assert.deepEqual(a.v.p_rain12, [of(20, 30, 25, 25), of(20, 30, 25, 25), of(20, 30, 25, 25), of(20, 30, 25, 25), of(40, 40, 70, 70), of(40, 40, 70, 70), 88, 88]);      // (162 to 174 and 174 to 186 are the half-days)
  assert.deepEqual(mixChances(out(), chances, 0).v.p_rain12.slice(2), Array(6).fill(88), 'a cube without them: the ensembles\' as they were');
});

test('a cube\'s chances may have steps of their own', () => {
  const cube = { runMs: 0, steps: [168, 174], man: { vars: { p_rain: { steps: [6, 12, 168, 174] } } } };
  assert.deepEqual(chancesOf(cube, { p_rain: [NaN, 20, 30, 40], p_rain12: [NaN, 25, 35, 45] }), [{ t: 12 * H, p6: 20, p12: 25 }, { t: 168 * H, p6: 30, p12: 35 }, { t: 174 * H, p6: 40, p12: 45 }]);
  const v = Object.fromEntries(ORDER.map((n) => [n, [0, 1].map(() => plain(6)(n))]));
  const s = lateSteps(cube, { ...v, p_rain: [1, 2, 3, 44], p_rain12: [1, 2, 3, 55] });
  assert.equal(s[0].p_rain, 30); assert.equal(s[1].p_rain, 30); assert.equal(s[1].p_rain12, 55);      // three hours of the six: less than the 44 of all of them
});

test('a clock half an hour from the others: the steps on its hours, and what falls still all there', () => {
  const T = [0, 1, 2, 3, 6].map((h) => h * H);
  const out = { times: T, src: [0, 0, 0, 0, 0], span: [null, 1, 1, 1, 3], v: { t2: [10, 12, 14, 16, 10], wdir10: [350, 10, 10, 10, 10], precip_step: [null, 2, 0, 4, 3], tmax_step: [null, 12, 14, 16, 16] },
    p_rain: [null, 80, 0, 90, 60], p_thunder: [null, null, null, null, null], runs: [{}] };
  const m = moveOn(out, 30);
  assert.deepEqual(m.times.map((t) => t / 60e3), [30, 90, 150, 210]);
  assert.deepEqual(m.v.t2, [11, 13, 15, 15]);
  assert.equal(m.v.wdir10[0], 0);
  assert.equal(m.v.precip_step[1], 1); assert.equal(m.v.precip_step[2], 2);                  // half of its own hour, half of the next
  assert.equal(moveOn(out, 0), out);
  assert.equal(aheadOf('Asia/Kolkata', Date.parse('2026-12-25T12:00:00Z')), 330);
  assert.equal(aheadOf('America/New_York', Date.parse('2026-07-01T12:00:00Z')), -240);
});

/* ── places in Europe: MWUK laid over the Met Office Global (28 Dec 2026) ── */
const EU = { name: 'eu', proj: '+proj=laea', ny: 1085, nx: 1273, dx: 10000 };
test('the four cells of the map of Europe', () => {
  /* where pyproj has them (row, column) */
  for (const [lat, lon, row, col] of [[48.857, 2.352, 688.1971, 875.0689], [37.98, 23.73, 747.5877, 1073.437], [64.15, -21.94, 524.9534, 721.93], [71.1, 25.7, 415.079, 900.9398]]) {
    const c = cornersOf(EU, lat, lon);
    near(c.reduce((s, k) => s + k.w, 0), 1);
    near(c.reduce((s, k) => s + k.w * k.row, 0), row, 1e-3); near(c.reduce((s, k) => s + k.w * k.col, 0), col, 1e-3);
  }
  assert.deepEqual(cornersOf(EU, -40, 170), []);                                              // far off it, and never round the other side of it
});

const WORLD = path.join(process.env.MODELDATA_DIR, 'world'), hour0 = Math.floor(Date.now() / H) * H, PARIS = [48.857, 2.352];
const tagOf = (t) => `${new Date(t).toISOString().slice(0, 16).replace(/[-:]/g, '')}Z`;
/** A cube whose cells all have the same, `v` (variable, hour) => value; steps, or those of one variable (`own`). */
function world(kind, runMs, grid, cells, vars, steps, v, more = {}, own = {}) {
  const tag = tagOf(runMs), d = path.join(WORLD, kind, tag), names = Object.keys(vars), of = (k) => own[k] || steps, base = -20;
  fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true });
  const row = Buffer.from([256 + base, 100, 0, 0, ...names.flatMap((k) => of(k).map((h) => code(vars[k], v(k, h), base)))]);
  const ix = Buffer.alloc(4 * grid.ny * grid.nx, 0xff);
  cells.forEach((c, n) => ix.writeInt32LE(n, 4 * (c.row * grid.nx + c.col)));
  fs.writeFileSync(path.join(d, 'index.i32'), ix); fs.writeFileSync(path.join(d, 'cube.u8'), Buffer.concat(cells.map(() => row)));
  fs.writeFileSync(path.join(d, 'manifest.json'), JSON.stringify({ version: 3, kind, run: new Date(runMs).toISOString(), tag, steps, head: 4, grid, order: names, built: `${kind}${Math.random()}`,
    vars: Object.fromEntries(names.map((k) => [k, own[k] ? { ...vars[k], steps: own[k] } : vars[k]])), spans: steps.map((h, i) => (i ? h - steps[i - 1] : 0)), ...more }));
  return d;
}
const G1 = { ny: 181, nx: 360, lat0: 90, dlat: -1, lon0: -180, dlon: 1 }, pct = { lo: 0, hi: 100 }, mph = { lo: 0, hi: 127 }, mm = { lo: 0, hi: 150, scale: 'sqrt' };
const upTo = (a, b, by) => Array.from({ length: Math.floor((b - a) / by) + 1 }, (_, i) => a + i * by);
/* the Global, from six hours ago: 10 degrees and a west wind, dry, half cloudy; ECMWF's days, 5 degrees; MWUK Europe, from three hours ago */
const globalSteps = [...upTo(0, 54, 1), ...upTo(57, 144, 3), ...upTo(150, 168, 6)], six = globalSteps.filter((h) => h > 0 && h % 6 === 0);
const setGlobal = () => world('near', hour0 - 6 * H, G1, cornersOf(G1, ...PARIS), {
  t2: { rel: 0.25 }, tmax_step: { rel: 0.25 }, tmin_step: { rel: 0.25 }, precip_step: mm, p_rain: pct, tcc: pct, lcc: pct, mcc: pct, hcc: pct, wind10: mph, gust10: mph, wdir10: { lo: 0, hi: 360 }, rh2: pct,
  mslp: { lo: 900, hi: 1080 }, vis: { lo: 0, hi: 100, scale: 'sqrt' }, fog: pct, uv_down: { lo: 0, hi: 5 }, cape_mu: { lo: 0, hi: 5000, scale: 'sqrt' } }, globalSteps,
(k) => ({ t2: 10, tmax_step: 11, tmin_step: 9, precip_step: 0, p_rain: 3, tcc: 50, lcc: 50, mcc: 0, hcc: 0, wind10: 10, gust10: 20, wdir10: 270, rh2: 80, mslp: 1010, vis: 20, fog: 0, uv_down: 1, cape_mu: 0 })[k], {}, { tmax_step: six, tmin_step: six });
const setLate = () => world('late', hour0 - 6 * H, G1, cornersOf(G1, ...PARIS), { ...VARS, precip_sum: mm }, upTo(156, 276, 6),
  (k) => ({ ...Object.fromEntries(ORDER.map((n) => [n, plain(5)(n)])), precip_step: 0, precip_sum: 1.5 })[k], { members: { ifs: 25, aifs: 25 } }, { p_rain: upTo(6, 276, 6), p_rain12: upTo(6, 276, 6) });
const ownSteps = [...upTo(0, 48, 1), ...upTo(51, 120, 3), ...upTo(126, 168, 6)], ownLater = upTo(174, 276, 6);
const MW = { t2: { rel: 0.25 }, td2: { rel: 0.25 }, wind10: mph, gust10: mph, mslp: { lo: 900, hi: 1080 }, tcc: pct, precip_rate: mm, precip_step: mm, precip_sum: mm, snow_share: pct, p_rain: pct };
const says = (k, h) => ({ t2: 4 + (h % 6) / 2, td2: 2, wind10: 25, gust10: 40, mslp: 990, tcc: 100, precip_rate: h % 2 ? 1 : 0, precip_step: h ? 0.5 : NaN, precip_sum: h ? 0.75 : NaN, snow_share: h ? 0 : NaN, p_rain: h ? (h > 168 ? 35 : 70) : NaN })[k];
const setOwn = (runMs = hour0 - 3 * H) => world('mwuk', runMs, EU, cornersOf(EU, ...PARIS), MW, ownSteps, says, {}, { p_rain: [...ownSteps, ...ownLater] });
/* (each asks for a place a hair's breadth away, for the lists of cubes and the places' answers are kept a while) */
let asked = 0;
const page = async (kinds) => {
  const real = Date.now; asked += 1; Date.now = () => real() + asked * 25e3;                  // past the 20 s that the lists of cubes are kept
  try { for (const k of kinds) await cubes3(k); return await abroadAt(PARIS[0] + asked * 1e-3, PARIS[1], { zone: 'Europe/Paris' }); } finally { Date.now = real; }
};
const KINDS = ['near', 'late', 'ai', 'mwuk'];

test('a place in Europe has MWUK\'s forecast laid over the Global\'s, and its chance of rain to the end', async () => {
  setGlobal(); setLate();
  const was = await page(KINDS);
  assert.equal(was.outlook.mwuk, undefined); assert.deepEqual(was.outlook.runs.map((r) => r.model), ['mo_global', 'ECMWF']);
  setOwn();
  const { forecast: fc, outlook: ol } = await page(KINDS), at = (t) => fc.times.indexOf(t), from = hour0 - 3 * H;
  assert.deepEqual(ol.runs.map((r) => r.model), ['mo_global', 'consensus_eu', 'ECMWF']);
  assert.ok(ol.mwuk && fc.mwuk && ol.mwuk.from === from && ol.mwuk.to === from + 168 * H && !ol.mwuk.fog);
  const i = at(hour0 + 2 * H);                                                                // T+5 of its own
  near(fc.v.t2[i], 6.5); near(fc.v.td2[i], 2, 0.13); near(fc.v.wind10[i], 25); near(fc.v.gust10[i], 40); near(fc.v.mslp[i], 990, 0.4); near(fc.v.tcc[i], 100);
  near(fc.v.rh2[i], 100 * Math.exp((17.625 * 2) / 245.04 - (17.625 * 6.5) / 249.54), 1);
  near(fc.v.precip_step[i], 0.5, 0.03); near(fc.v.precip_sum[i], 0.75, 0.03); near(fc.v.precip_rate[i], 1, 0.04); assert.equal(fc.v.snow_sum[i], 0); assert.equal(fc.p_rain[i], 70);
  assert.deepEqual(['wdir10', 'vis', 'fog', 'uv_down'].map((k) => fc.v[k][i]), ['wdir10', 'vis', 'fog', 'uv_down'].map((k) => was.forecast.v[k][i]));        // these stay the Global's
  assert.equal(fc.runs[fc.src[i]].model, 'mo_global');                                        // whose UV is its own kind (uvIndex)
  assert.deepEqual([fc.v.lcc[i], fc.v.mcc[i]], [100, 0]);                                     // twice the cloud, in the layers there were
  const before = at(hour0 - 5 * H);                                                           // before its first hour: as it was
  assert.equal(fc.v.t2[before], was.forecast.v.t2[before]); assert.equal(fc.p_rain[before], was.forecast.p_rain[before]);
  /* on through ECMWF's days: their weather, their amounts by the whole day, and MWUK's chance */
  const j = ol.times.indexOf(from + 180 * H), s = ol.span[j];
  assert.equal(ol.runs[ol.src[j]].model, 'ECMWF'); assert.equal(s, 3); near(ol.v.t2[j], 5, 0.13); assert.equal(ol.v.precip_step[j], 0); near(ol.v.precip_sum[j], 0.75, 0.03);
  assert.ok(ol.p_rain[j] > 15 && ol.p_rain[j] < 35, `three hours of a step of six with 35 %: ${ol.p_rain[j]}`);
  assert.ok(ol.mwuk.chanceTo >= from + 270 * H);
  /* a day adds up to what its maps say */
  const day = ol.times.map((t, k) => (t > from && t <= from + 24 * H ? ol.v.precip_sum[k] : 0)).reduce((a, b) => a + b, 0);
  near(day, 24 * 0.75, 0.6);
});

test('what is not seen for rain that MWUK has not is no fog', () => {
  const f = (falls, vis, fog) => ({ times: [1, 2, 3, 6].map((h) => h * H), span: [1, 1, 1, 3], v: { t2: [1, 1, 1, 1], precip_step: falls, precip_rate: falls.map((x) => x / 2), vis, fog } });
  const base = f([0.5, 0.5, 0.5, 2], [0.6, 0.6, 5, null], [80, 80, 20, 90]), laid = f([0, 0.4, 0, 0.1], [0.6, 0.6, 5, null], [80, 80, 20, 90]);
  const { v } = murkGone(laid, base);
  assert.deepEqual([v.vis, v.fog, v.t2], [[null, 0.6, 5, null], [null, 80, null, null], [1, 1, 1, 1]]);
  const dry = f([0.05, 0, 0, 0.15], [0.6, 0.6, 5, null], [80, 80, 20, 90]);                     // its fog in hours that are dry stays
  assert.deepEqual(murkGone(laid, dry).v, laid.v); assert.equal(murkGone(dry, dry), dry);
});

test('the forecast an airport is compared with has the same in it as the page', async () => {
  const [[near0], [own]] = [await cubes3('near'), await cubes3('mwuk')], t = hour0 + 1.5 * H;
  const f = await soonAt(near0, undefined, own)({ id: 'LFXX', lat: PARIS[0], lon: PARIS[1], z: null, t }), g = await soonAt(near0, undefined)({ id: 'LFXX', lat: PARIS[0], lon: PARIS[1], z: null, t });
  near(f.t2, 6.25, 0.01); near(f.td2, 2, 0.13); near(f.wind10, 25); near(f.tcc, 100); near(f.lcc, 100); assert.equal(f.vis, g.vis); assert.equal(f.wdir10, g.wdir10);
  near(g.t2, 10); near(g.tcc, 50, 0.3);
  assert.equal((await soonAt(near0, undefined, own)({ id: 'LFXY', lat: PARIS[0], lon: PARIS[1], z: null, t: hour0 - 4 * H })).t2, 10);           // before its first hour
});

test('without MWUK\'s cube, or with one half made or half a day old, a page is what it was', async () => {
  const same = async (what) => {
    const now = await page(KINDS);
    for (const k of ['forecast', 'outlook']) assert.deepEqual(now[k], was[k], `${what}: ${k}`);
  };
  fs.rmSync(path.join(WORLD, 'mwuk'), { recursive: true, force: true });
  const was = await page(KINDS), d = setOwn();
  assert.notDeepEqual((await page(KINDS)).forecast.v.t2, was.forecast.v.t2);
  fs.renameSync(path.join(d, 'manifest.json'), path.join(d, 'manifest.away'));
  await same('no manifest');
  fs.renameSync(path.join(d, 'manifest.away'), path.join(d, 'manifest.json'));
  fs.truncateSync(path.join(d, 'cube.u8'), 10);
  await same('a cut-off file');
  fs.rmSync(path.join(d, 'cube.u8'));
  await same('a file that is not there');
  fs.rmSync(d, { recursive: true });
  setOwn(hour0 - 19 * H);                                                                     // thirteen hours before the Global's
  await same('an old one');
  /* and one that has nothing there: out at sea, or past its map */
  world('mwuk', hour0 - 3 * H, EU, cornersOf(EU, 60, 10), MW, ownSteps, says);
  const [cube] = await (async () => { const real = Date.now; asked += 1; Date.now = () => real() + asked * 25e3; try { return await cubes3('mwuk'); } finally { Date.now = real; } })();
  assert.equal(await mwukThere(cube, ...PARIS), null); assert.equal(await mwukThere(cube, 35.7, 139.7), null); assert.equal(await mwukThere(null, ...PARIS), null);
  await same('nothing there');
});

test('days without an amount of their own, of a cube made before there was one', () => {
  const S = [156, 162, 168], none = S.map(() => 1), v = { ...Object.fromEntries(ORDER.map((n) => [n, S.map((_, i) => plain(5)(n, i))])) }, cube = { runMs: 0, steps: S, man: { vars: {} } };
  assert.ok(lateSteps(cube, v).every((s) => !('precip_sum' in s) && !('snow_sum' in s)));
  const s = lateSteps(cube, { ...v, precip_sum: none });
  assert.deepEqual(s.map((x) => [x.precip_sum, x.snow_sum]), s.map(() => [0.5, 0.25]));       // half of the six hours', and by the share that is snow
  /* the first of them cut where the outlook before it ends, and moved on by half an hour: nothing is lost */
  const out = carryOn({ times: [157.5 * H], src: [0], span: [1], v: { t2: [5], precip_step: [0], precip_sum: [0.1] }, p_rain: [0], p_thunder: [0], runs: [{ model: 'mo_global' }] }, { run: { model: 'ECMWF' }, steps: s });
  assert.deepEqual(out.v.precip_sum.map((x) => +x.toFixed(2)), [0.1, 0.25, 0.5, 0.5, 0.5]);
  const moved = moveOn(out, 30);
  near(moved.v.precip_sum[1], 0.25 * (1 - 0.5 / 1.5) + 0.5 * (0.5 / 3), 0.01);
});

test('which run the cube of Europe is made of: the newest whose maps are whole, once', async () => {
  const to = (h) => upTo(0, h, 6), run = (h, last, more = {}) => ({ run: new Date(Date.UTC(2026, 11, 27, h)).toISOString(), steps: to(last), ...more }), tag = (h) => `20261227T${String(h).padStart(2, '0')}00Z`;
  const m = { made: { t2: 20000, precip_rate: 300 }, runs: [run(18, 354), run(15, 342), run(12, 348)] }, cube = { steps: to(168), made: { t2: 20000, precip_rate: 300, tcc: 0 } };
  const due = (whole, have = {}, model = m) => europeDue(model, { have: async (t) => have[t] || null, whole: async (t) => whole.includes(t) });
  assert.equal(await due([tag(18), tag(15)]), tag(18));
  assert.equal(await due([tag(18), tag(15)], { [tag(18)]: cube }), null);                     // it is there
  assert.equal(await due([tag(15)], { [tag(15)]: cube }), null);                              // the newest is not whole yet, and the one before it is there
  assert.equal(await due([tag(15)]), tag(15));
  assert.equal(await due([tag(12)]), null);                                                   // no older ones
  assert.equal(await due([tag(18)], { [tag(18)]: { ...cube, made: { ...cube.made, t2: 10000 } } }), tag(18));            // out of maps made another way than now
  assert.equal(await due([tag(18)], { [tag(18)]: { ...cube, steps: to(120) } }), tag(18));    // out of a run that has grown since
  assert.equal(await due([tag(18), tag(15)], {}, { ...m, runs: [run(18, 48), run(15, 342)] }), tag(15));              // a run that only begins
  assert.equal(await due([tag(18), tag(15)], {}, { ...m, runs: [run(18, 354, { kept: true }), run(15, 342)] }), tag(15));
});
