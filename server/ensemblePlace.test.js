/** The Ensemble view's line graph: what each line is worked out from, MWUK's own ten about MWUK's own value, which run is drawn, and the sums of the page. */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import { mountEnsemble } from './ensemble.js';
import { aboutMwuk, addUp, fellIn, lineSteps, middle, newSnow } from './ensemblePlace.js';
import { COLOURS, LAYER, MOST, ensLayers, heightOf, midnights, modelLayers, readAt, seriesOf, spanOf, timesOf, withForecast, withoutForecast } from '../src/lib/ensembleSums.js';
import { GRIDS } from '../src/lib/modelGrids.js';

const near = (a, b, by = 1e-6) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

/* ── the sums of the server ── */
test('a model’s steps: three-hourly to five days, then six-hourly', () => {
  assert.deepEqual(lineSteps([0, 1, 2, 3, 6, 117, 120, 123, 126, 129, 132]), [0, 3, 6, 117, 120, 126, 132]);
});
test('the rain of six hours from the rain since the start', () => {
  const steps = [0, 3, 6, 9, 12, 18];
  assert.deepEqual(fellIn(6, steps, [null, 0.5, 2, 2, 5, 5]), [null, null, 2, 1.5, 3, 0]);
  assert.deepEqual(fellIn(6, steps, [0, 0, 1, null, 0.9, 3]), [null, null, 1, null, 0, 2.1], 'never less than nothing, and nothing where a part is missing');
});
test('new snow is how far the depth rose, not what is lying', () => {
  assert.deepEqual(newSnow([0, 6, 12, 18, 24, 30, 36], [5, 5, 8, 6, 9, 9, 9]), [null, 0, 3, 3, 4, 4, 3]);
  assert.deepEqual(newSnow([0, 6, 12], [3, 2, 0]), [null, 0, 0], 'a thaw is no snow');
});
test('rain in lots of six hours added up, until one is missing', () => {
  assert.deepEqual(addUp([6, 12, 18, 24], [1, 2, null, 4]), [1, 3, null, null]);
  assert.deepEqual(addUp([0, 6, 12], [null, 1, 2]), [null, 1, 3]);
});
test('the middle is the mean of the central half', () => {
  near(middle([0, 1, 2, 100]), 1.5);
  near(middle([5]), 5);
  assert.equal(middle([null, null]), null);
});

/* ── MWUK's own ten about its own value ── */
const TEN = (fn) => Array.from({ length: 10 }, (_, m) => fn(m));
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
test('temperatures: the mean of the ten is MWUK’s value, their spread what it was', () => {
  const steps = [0, 3, 6], ten = TEN((m) => [m, m * 2, null]), out = aboutMwuk('t2', steps, ten, [10, 3, 5]);
  near(mean(out.map((x) => x[0])), 10); near(mean(out.map((x) => x[1])), 3);
  near(out[9][0] - out[0][0], 9); near(out[9][1] - out[0][1], 18);
  assert.equal(out[4][2], null);
  assert.deepEqual(aboutMwuk('t2', steps, ten, [null, null, null]), ten, 'left alone where MWUK has none');
});
test('cloud stays a share, a wind stays a wind', () => {
  const cloud = aboutMwuk('tcc', [0], TEN((m) => [m < 5 ? 0 : 100]), [95]);
  assert.ok(cloud.every((x) => x[0] >= 0 && x[0] <= 100));
  const wind = aboutMwuk('wind', [0], TEN((m) => [2 * m]), [2]);
  assert.ok(wind.every((x) => x[0] >= 0)); assert.ok(mean(wind.map((x) => x[0])) < 3.5);
});
test('rain: a dry member stays dry, the total only grows, and the middle goes to MWUK’s', () => {
  const steps = [0, 6, 12, 18, 24, 30, 36, 42, 48], total = TEN((m) => steps.map((h, i) => (m === 0 ? 0 : i ? m * i : 0))), P = steps.map((h, i) => 10 * i);
  const out = aboutMwuk('precip_total', steps, total, P);
  assert.ok(out[0].every((x) => x === 0), 'the dry one');
  for (const m of out) for (let i = 1; i < m.length; i++) assert.ok(m[i] >= m[i - 1] - 1e-9, 'never less than before');
  near(middle(out.map((m) => m.at(-1))), 80, 9);
  const six = aboutMwuk('precip_6h', [6, 12, 18, 24], TEN((m) => [0, m, 0, 0]), [0, 0, 0, 0]);
  assert.ok(Math.max(...six.flat()) < 2.5, 'MWUK dry: the ten nearly so');
});
test('snow: none where the ten have none, whatever MWUK says', () => {
  assert.ok(aboutMwuk('snow_depth', [0], TEN(() => [0]), [5]).every((x) => x[0] === 0));
  near(middle(aboutMwuk('snow_depth', [0], TEN((m) => [m]), [2]).map((x) => x[0])), 2, 0.3);
});

/* ── the lists and sums the page shares ── */
test('which layers a line is made of', () => {
  const m = { id: 'x', variables: ['t2', 'td2', 'wind10', 'precip_total', 'snow_depth', 'cloud_base'] };
  assert.deepEqual(modelLayers(m, 'wind'), [['wind10']]); assert.deepEqual(modelLayers(m, 'ceiling'), [[LAYER.ceiling]]);
  assert.deepEqual(modelLayers(m, 'feels'), [['t2', 'td2', 'wind10']]); assert.deepEqual(modelLayers(m, 'precip_24h'), [['precip_total']]);
  assert.deepEqual(modelLayers(m, 'snow_24h'), [['snow_depth']]); assert.deepEqual(modelLayers(m, 'gust'), []);
  assert.deepEqual(modelLayers({ ...m, id: 'replay' }, 't2'), [], 'old storms are not forecasts');
  assert.deepEqual(ensLayers({ fields: ['precip_6h'] }, 'precip_total'), ['precip_6h']); assert.equal(ensLayers({ fields: ['t2'] }, 'feels'), null);
  assert.deepEqual(ensLayers({ fields: ['snow_depth'] }, 'snow_24h'), ['snow_depth']); assert.deepEqual(ensLayers({ fields: ['snow_depth', 'snow_24h'] }, 'snow_24h'), ['snow_24h'], 'its own where it has one');
});
test('a colour goes with its forecast: taking one off repaints none', () => {
  let c = withForecast([], 'gefs');
  assert.equal(c[0].slot, 4, 'GEFS has its own');
  c = withForecast(withForecast(c, 'ukv'), 'gfs');
  const before_ = Object.fromEntries(c.map((x) => [x.id, x.slot]));
  c = withForecast(withoutForecast(c, 'ukv'), 'mwuk_ens');
  for (const x of c) if (before_[x.id] != null) assert.equal(x.slot, before_[x.id]);
  for (const id of ['short_ens', 'ecmwf_ens', 'aifs_ens', 'icon_eps', 'ifs', 'ukv', 'mix', 'consensus']) c = withForecast(c, id);
  assert.equal(c.length, MOST); assert.equal(new Set(c.map((x) => x.slot)).size, MOST);
  assert.equal(COLOURS.light.length, MOST); assert.equal(COLOURS.dark.length, MOST);
});
test('what is read at a time is a value the forecast gives, at its own time', () => {
  const H = 3600e3, s = seriesOf({ kind: 'ens', times: [0, 6 * H, 12 * H], members: TEN((m) => [m, m, null]), control: null });
  assert.equal(readAt(s, 7 * H).at, 6 * H); near(readAt(s, 6 * H).value, 4.5); assert.equal(readAt(s, 6 * H).lo, 0); assert.equal(readAt(s, 6 * H).hi, 9);
  assert.equal(readAt(s, 12 * H), null); assert.equal(readAt(s, 20 * H), null);
  const own = seriesOf({ kind: 'ens', times: [0], members: TEN((m) => [m]), mwuk: [7] });
  assert.equal(readAt(own, 0).value, 7, 'MWUK’s ten: the thick line is MWUK');
  assert.equal(seriesOf({ kind: 'model', times: [0, 1], line: [null, null] }), null);
  assert.equal(seriesOf({ kind: 'ens', times: [], members: [] }), null);
});
test('the span, its midnights and its height', () => {
  const D = 864e5, now = Date.parse('2027-01-02T16:00:00Z'), line = (from, n) => seriesOf({ kind: 'model', times: Array.from({ length: n }, (_, i) => Date.parse(from) + i * 6 * 3600e3), line: Array.from({ length: n }, (_, i) => i % 3) });
  const a = line('2027-01-02T12:00:00Z', 20), b = line('2027-01-01T00:00:00Z', 8);
  assert.deepEqual(spanOf([a, null], now, 3), [Date.parse('2027-01-02T12:00:00Z'), now + 3 * D]);
  assert.equal(spanOf([a, b], now, 0)[0], now - D / 2, 'no more than twelve hours back');
  assert.equal(spanOf([null], now, 3), null);
  assert.ok(timesOf([a, b], spanOf([a, b], now, 3)).every((x, i, l) => !i || x > l[i - 1]));
  assert.deepEqual(midnights([Date.parse('2027-03-27T12:00:00Z'), Date.parse('2027-03-30T00:00:00Z')]).map((x) => new Date(x).toISOString()), ['2027-03-28T00:00:00.000Z', '2027-03-28T23:00:00.000Z', '2027-03-29T23:00:00.000Z']);
  const [lo, hi] = heightOf({ floor: 0, least: 10 }, [a], spanOf([a], now, 3));
  assert.equal(lo, 0); assert.ok(hi >= 10);
  assert.deepEqual(heightOf({ floor: 0, cap: 100, least: 100 }, [a], spanOf([a], now, 3)), [0, 100]);
});

/* ── the route, over frames of its own ── */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mwuk-line-')), asked = [];
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const frameDir = (m, run, v) => path.join(dir, m, run, v), tag = (iso) => iso.replace(/[-:]/g, '').slice(0, 13) + 'Z';
const RUN = '2027-01-02T12:00:00+00:00', OLD = '2027-01-02T06:00:00+00:00', STEPS = [0, 3, 6];
function frame(m, run, v, step, lo, hi, values, grid, members) {
  const k = 64, g = GRIDS[grid], h = { model: m, step, grid, nx: Math.ceil(g.nx / k), ny: Math.ceil(g.ny / k), k, lo, hi, scale: 'lin', ...(members ? { members } : {}) };
  const q = Buffer.concat(values.map((x) => Buffer.alloc(h.nx * h.ny, Math.round(((x - lo) / (hi - lo)) * 254)))), hb = Buffer.from(JSON.stringify(h)), len = Buffer.alloc(4);
  len.writeUInt32LE(hb.length);
  fs.mkdirSync(frameDir(m, run, v), { recursive: true });
  fs.writeFileSync(path.join(frameDir(m, run, v), `${step}.bin`), zlib.gzipSync(Buffer.concat([len, hb, q])));
}
const layer = (m, iso, v, lo, hi, fn, grid, members, done = STEPS) => {
  for (const s of done) frame(m, tag(iso), v, s, lo, hi, fn(s), grid, members);
  fs.writeFileSync(path.join(frameDir(m, tag(iso), v), 'status.json'), JSON.stringify({ state: done.length === STEPS.length ? 'complete' : 'partial', steps: STEPS, done, missing: [] }));
};
let base, listening;
after(() => listening?.close());
before(async () => {
  layer('mwuk_ens', RUN, 't2', -40, 50, () => TEN((m) => m), 'eu', 10);
  layer('consensus', RUN, 't2', -40, 50, () => [12], 'uk');
  layer('gfs', RUN, 't2', -40, 50, () => [3], 'eu', 0, [0]);                 // the newest run: one time of three
  layer('gfs', OLD, 't2', -40, 50, (s) => [s], 'eu');
  const runs = [{ run: RUN, steps: STEPS }, { run: OLD, steps: STEPS }], app = express();
  mountEnsemble(app, { frameDir, ensureJob: (...a) => { asked.push(a.join('/')); }, catalog: () => ({
    ensembles: [{ id: 'mwuk_ens', of: 'consensus_eu', members: 10, fields: ['t2', 'wind'], runs: runs.slice(0, 1) }],
    models: [{ id: 'consensus', variables: ['t2', 'wind10'], runs }, { id: 'consensus_eu', variables: ['t2', 'wind10'], runs }, { id: 'gfs', variables: ['t2'], runs }, { id: 'replay', variables: ['t2'], runs }] }) });
  await new Promise((r) => { listening = app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${listening.address().port}/api/modeldata/ens/line`; r(); }); });
});
const ask = async (q) => { const r = await fetch(`${base}?${new URLSearchParams({ lat: 51.5, lon: -0.1, f: 't2', ...q })}`); return { status: r.status, ...(await r.json()) }; };

test('the ten at a place are about MWUK’s own 2 km value there', async () => {
  const a = await ask({ src: 'mwuk_ens' });
  assert.equal(a.status, 200); assert.equal(a.state, 'complete'); assert.equal(a.members.length, 10); assert.deepEqual(a.steps, STEPS);
  near(mean(a.members.map((m) => m[0])), 12, 0.2); near(a.mwuk[0], 12, 0.2);
});
test('abroad MWUK’s European map is asked for, and the ten are given as they are until then', async () => {
  asked.length = 0;
  const a = await ask({ src: 'mwuk_ens', lat: 48.9, lon: 20 });
  assert.equal(a.state, 'partial'); assert.equal(a.mwuk, null); assert.equal(a.members.length, 10);
  assert.ok(asked.includes(`consensus_eu/${tag(RUN)}/t2`), asked.join());
});
test('a model whose newest run is not ready: the run before it, and word of the newer one', async () => {
  asked.length = 0;
  const a = await ask({ src: 'gfs' });
  assert.equal(a.kind, 'model'); assert.equal(a.run, OLD); assert.equal(a.newer, RUN); near(a.line[2], 6, 0.2);
  assert.ok(asked.includes(`gfs/${tag(RUN)}/t2`), asked.join());
  assert.equal((await ask({ src: 'gfs', back: 1 })).run, OLD);
});
test('what cannot be asked', async () => {
  assert.equal((await ask({ src: 'replay' })).status, 404); assert.equal((await ask({ src: 'gfs', f: 'gust' })).status, 404); assert.equal((await ask({ src: 'nobody' })).status, 404);
  for (const q of [{ src: '../x' }, { src: 'gfs', f: 'T 2' }, { src: 'gfs', back: 9 }, { src: 'gfs', lat: 'x' }, { src: 'gfs', lat: -60 }]) assert.equal((await ask(q)).status, 400, JSON.stringify(q));
});
