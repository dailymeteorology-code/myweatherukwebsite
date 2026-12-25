/* The world cubes' reader (worldWeather.js), on small cubes made here. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.MODELDATA_TEST = '1';
const { carryOn, cornersOf, cubes3, dueRuns, halfway, lateSteps, lateUrls, lutOf, readPlace } = await import('./worldWeather.js');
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
});
