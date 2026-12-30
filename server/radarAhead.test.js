// node --test server/radarAhead.test.js
// The radar's hours ahead come from MWUK SHORT (23 Dec 2026, the user: "make it so the MWUK SHORT model replaces the UKV
// model for the radar forecast"), and rain made the old way (far too wide) is never shown as if it were today's.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ahead-'));
process.env.MODELDATA_DIR = tmp;
const { pickAhead, radarAhead, madeOtherwise } = await import('./modelData.js');
const { betweenImages, mountLocationWeather, radarOf, withRadar, minuteChance } = await import('./locationWeather.js');

const H = 3600e3;
const tagOf = (iso) => `${iso.replace(/[-:]/g, '').slice(0, 13)}Z`;
const span = (n) => Array.from({ length: n + 1 }, (_, h) => h);
const put = (p, o) => { const f = path.join(tmp, p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(o)); };
/* a layer's status file, as mdata/job.py writes it */
const layer = (model, run, v, done, more = {}) => put(`frames/${model}/${tagOf(run)}/${v}/status.json`, { model, run, var: v, steps: done, done, missing: [], state: 'complete', ...more });

const T0 = Date.parse('2026-12-23T12:00:00Z');
const runAt = (k) => new Date(T0 + k * H).toISOString().replace('.000Z', '+00:00');

test('the newest run whose rain is made for nearly all of the hours ahead', async () => {
  const runs = [{ run: runAt(1), steps: span(12) }, { run: runAt(0), steps: span(54) }, { run: runAt(-1), steps: span(12) }];
  const from = T0 + 3.75 * H;                                                     // the 15:45 scan: 16:00 to 00:00 are ahead
  const made = { [tagOf(runAt(1))]: new Set(span(12)), [tagOf(runAt(0))]: new Set(span(54)) };
  const got = await pickAhead(runs, async (t) => made[t] || new Set(), from);
  assert.equal(got.tag, tagOf(runAt(1)));
  assert.deepEqual(got.steps, [3, 4, 5, 6, 7, 8, 9, 10, 11]);                      // nine hours after the scan
  /* it is still being made: the run before stands until it is */
  made[tagOf(runAt(1))] = new Set([0, 1, 2, 3, 4]);
  const before = await pickAhead(runs, async (t) => made[t] || new Set(), from);
  assert.equal(before.tag, tagOf(runAt(0)));
  assert.deepEqual(before.steps, [4, 5, 6, 7, 8, 9, 10, 11, 12]);
});

test('an hourly run ends twelve hours on: a little short is better than an hour older, far too short is not', async () => {
  const runs = [{ run: runAt(0), steps: span(12) }, { run: runAt(-3), steps: span(54) }];
  const all = async () => new Set(span(54));
  assert.equal((await pickAhead(runs, all, T0 + 4.75 * H)).tag, tagOf(runAt(0)));   // 8 of 9 hours
  assert.equal((await pickAhead(runs, all, T0 + 4.75 * H)).steps.length, 8);
  assert.equal((await pickAhead(runs, all, T0 + 7.75 * H)).tag, tagOf(runAt(-3)));  // only 5 are left
});

test('nothing made, nothing given', async () => {
  assert.equal(await pickAhead([{ run: runAt(0), steps: span(54) }], async () => new Set(), T0 + H), null);
  assert.equal(await pickAhead([], async () => new Set(span(54)), T0), null);
  assert.equal(await pickAhead([{ run: runAt(-60), steps: span(54) }], async () => new Set(span(54)), T0), null);   // long over
});

test('frames made another way than now are not the layer', () => {
  const cat = { models: [{ id: 'mix', made: { precip_rate: 2, ptype: 2 } }, { id: 'ukv' }] };
  assert.equal(madeOtherwise(cat, 'mix', { var: 'precip_rate' }), true);            // before 23 Dec 2026: no number at all
  assert.equal(madeOtherwise(cat, 'mix', { var: 'precip_rate', made: 1 }), true);
  assert.equal(madeOtherwise(cat, 'mix', { var: 'precip_rate', made: 2 }), false);
  assert.equal(madeOtherwise({ ensembles: [{ id: 'gefs', made: { snow_24h: 1 } }] }, 'gefs', { var: 'snow_24h' }), true);      // an ensemble's the same
  assert.equal(madeOtherwise(cat, 'mix', { var: 't2' }), false);                    // a layer with no number
  assert.equal(madeOtherwise(cat, 'ukv', { var: 'precip_rate' }), false);
  assert.equal(madeOtherwise(cat, 'mix', null), false);                             // nothing made yet
  assert.equal(madeOtherwise(null, 'mix', { var: 'precip_rate' }), false);
});

test('the radar list: the scans, then MWUK SHORT; frames of the old rain are passed over', async () => {
  const scan = T0 + 4.5 * H;                                                       // 16:30
  const times = Array.from({ length: 20 }, (_, i) => new Date(scan - (19 - i) * 15 * 60e3).toISOString().replace('.000Z', '+00:00'));
  put('live/radar/index.json', { times });
  put('live/now_ptype/index.json', { times: times.slice(-3) });
  put('live/radar_mid/index.json', { names: ['20261223T1105-5-10', '20261223T1620-5-10', '20261223T1635-5'] });
  put('catalog.json', { models: [
    { id: 'ukv', runs: [{ run: runAt(0), steps: span(54) }] },
    { id: 'mix', label: 'MWUK SHORT', made: { precip_rate: 2, ptype: 2 }, runs: [{ run: runAt(1), steps: span(12) }, { run: runAt(0), steps: span(54) }] },
  ] });
  layer('mix', runAt(1), 'precip_rate', span(12));                                 // the newest, but made the old way
  layer('mix', runAt(1), 'ptype', span(12));
  layer('mix', runAt(0), 'precip_rate', span(54), { made: 2 });
  layer('mix', runAt(0), 'ptype', span(8), { made: 2, state: 'running' });
  const a = await radarAhead(scan);
  assert.equal(a.run, tagOf(runAt(0)));
  assert.equal(a.name, 'MWUK SHORT');
  assert.ok(a.steps.every((x) => !('r' in x)));                                    // no image of the radar in this run

  /* its first hours have one: their addresses say which, and the later hours' stay as they are */
  const b = await radarAhead(scan, { mix: { [tagOf(runAt(0))]: { at: '2026-12-23T16:15:00+00:00', to: 9, vars: ['precip_rate', 'ptype'] }, [tagOf(runAt(1))]: { at: 'x' } } });
  assert.deepEqual(b.steps.map((x) => x.r), Array(5).fill('2612231615').concat(Array(4).fill(undefined)));
  assert.deepEqual(b.steps.map(({ r, ...x }) => x), a.steps);

  const routes = {};
  mountLocationWeather({ get: (p, f) => { routes[p] = f; }, post: () => {}, use: () => {} });
  const ask = async (p, query = {}) => {
    const out = { status: 200, head: {} };
    const res = { set: (k, v) => { Object.assign(out.head, typeof k === 'string' ? { [k]: v } : k); return res; }, status: (n) => { out.status = n; return res; }, json: (b) => { out.body = b; }, end: (b) => { out.body = b; } };
    await routes[p]({ query, headers: {} }, res);
    return out;
  };
  const { body } = await ask('/api/location/radar');
  assert.equal(body.past.length, 12);
  assert.equal(body.past.at(-1), times.at(-1));
  assert.equal(body.pastTyped.length, 3);
  assert.deepEqual(body.between.map((b) => b.t), ['20261223T1620-5-10', '20261223T1635-5']);      // (the first is before these images)
  assert.deepEqual(body.forecast, { model: 'mix', name: 'MWUK SHORT', run: tagOf(runAt(0)), init: '2026-12-23T12:00:00.000Z' });
  assert.deepEqual(body.future.map((f) => f.valid.slice(11, 16)), ['17:00', '18:00', '19:00', '20:00', '21:00', '22:00', '23:00', '00:00', '01:00']);
  assert.ok(body.future.every((f) => f.src === 'mix' && f.run === tagOf(runAt(0))));
  assert.deepEqual(body.future.map((f) => f.typed), [true, true, true, true, false, false, false, false, false]);   // its kinds are made to T+8

  /* a frame of either model may be asked for (the iPhone app still draws the UKV), of no other */
  assert.equal((await ask('/api/location/radar/frame', { src: 'mix', run: tagOf(runAt(0)), h: '6', scope: 'uk' })).status, 404);   // no such file here
  assert.equal((await ask('/api/location/radar/frame', { src: 'gfs', run: tagOf(runAt(0)), h: '6', scope: 'uk' })).status, 400);
  assert.equal((await ask('/api/location/radar/frame', { src: 'mix', run: '../../x', h: '6', scope: 'uk' })).status, 400);

  /* a picture is kept for a day; one of MWUK SHORT's that says nothing of the image in it, for ten minutes */
  const head = Buffer.from(JSON.stringify({ nx: 1042, ny: 970, k: 1, lo: 0, hi: 128, scale: 'sqrt' })), size = Buffer.alloc(4);
  size.writeUInt32LE(head.length);
  fs.writeFileSync(path.join(tmp, `frames/mix/${tagOf(runAt(0))}/precip_rate/6.bin`), zlib.gzipSync(Buffer.concat([size, head, Buffer.alloc(1042 * 970)])));
  const kept = async (q) => (await ask('/api/location/radar/frame', { src: 'mix', run: tagOf(runAt(0)), h: '6', scope: 'uk', ...q })).head['Cache-Control'];
  assert.equal(await kept({ r: '2612231615' }), 'public, max-age=86400, immutable');
  assert.equal(await kept({}), 'public, max-age=600');

  /* a picture worked out between two images: at its own address, its rain and its kind, kept for a day */
  const frame = (nx, ny, k, fill) => { const h = Buffer.from(JSON.stringify({ valid: 'x', nx, ny, k, lo: 0, hi: 128, scale: 'sqrt' })), n = Buffer.alloc(4); n.writeUInt32LE(h.length); return zlib.gzipSync(Buffer.concat([n, h, Buffer.alloc(nx * ny, fill)])); };
  const lay = (p, b) => { const f = path.join(tmp, p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b); };
  lay('live/radar_mid/20261223T1620-5-10.bin', frame(2084, 1940, 0.5, 9));
  lay('live/now_ptype_mid/20261223T1620-5-10.bin', frame(1042, 970, 1, 5));
  const cut = async (q) => {
    const a = await ask('/api/location/radar/frame', { src: 'radar', t: '20261223T1620-5-10', scope: 'uk', ...q });
    const raw = a.body && zlib.gunzipSync(a.body), n = raw?.readUInt32LE(0);
    return { ...a, head: a.head, at: raw && JSON.parse(raw.subarray(4, 4 + n)), first: raw?.[4 + n + 5000] };
  };
  const rain = await cut({ km: '1' });
  assert.deepEqual([rain.at.dx, rain.first, rain.head['Cache-Control']], [1000, 9, 'public, max-age=86400, immutable']);
  assert.deepEqual([(await cut({})).at.dx, (await cut({ kind: 'type' })).first], [2000, 5]);
  assert.equal((await cut({ km: '1' })).body, rain.body);                         // cut once, for everyone
  assert.equal((await cut({ scope: '', lat: '51.5', lon: '-0.1' })).at.dx, 1000);
  assert.equal((await cut({ t: '20261223T1625-10-5' })).status, 404);
  assert.equal((await cut({ t: '20261223T1625-10-5-5' })).status, 400);
  assert.equal((await cut({ t: '../radar/20261223T1625' })).status, 400);
});

test('a picture between two images says which, and never stands where there is an image', () => {
  const images = ['2026-12-28T16:00:00+00:00', '2026-12-28T16:15:00+00:00'];
  assert.deepEqual(betweenImages(['20261228T1620-5', '20261228T1605-5-10', '20261228T1550-5-10', '20261228T1615-15', 'index'], images), [
    { t: '20261228T1605-5-10', valid: '2026-12-28T16:05:00+00:00', from: images[0], to: images[1] },
    { t: '20261228T1620-5', valid: '2026-12-28T16:20:00+00:00', from: images[1], to: null },
  ]);
  assert.deepEqual(betweenImages(undefined, images), []);
  assert.deepEqual(betweenImages(['20261228T1605-5-10'], []), []);
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('a minute\'s chance is how much of the ground about has rain, the wider about the longer after the scan', () => {
  const nx = 200, ny = 200, lut = Float32Array.from({ length: 256 }, (_, q) => (q === 255 ? NaN : q / 10));
  const map = (wet, seen = () => true) => ({ dx: 1000, nx, ny, lut, q: Uint8Array.from({ length: nx * ny }, (_, i) => { const r = Math.floor(i / nx), c = i % nx; return !seen(r, c) ? 255 : wet(r, c) ? 20 : 0; }) });
  const shower = map((r, c) => Math.hypot(r - 100, c - 100) < 6);                 // 12 km across, all dry about it
  const at = [2, 10, 20, 30, 60, 90].map((lead) => minuteChance(shower, 100, 100, lead));
  assert.equal(at[0], 100);
  for (let i = 1; i < at.length; i++) assert.ok(at[i] <= at[i - 1], `${at}`);
  assert.ok(at[1] > 85 && at[3] > 20 && at[3] < 50 && at[5] < 15, `${at}`);       // sure of it for ten minutes, no longer in half an hour
  assert.equal(minuteChance(shower, 100, 112, 2), 0);                              // and beside its way
  assert.ok(minuteChance(shower, 100, 112, 45) > 2);
  const band = map((r, c) => c < 100);
  assert.deepEqual([2, 30, 90].map((lead) => minuteChance(band, 100, 20, lead)), [100, 100, 100]);
  assert.ok(Math.abs(minuteChance(band, 100, 99.5, 60) - 50) <= 6);                // at its edge: one or the other
  assert.equal(minuteChance(map(() => true, () => false), 100, 100, 30), null);   // out of the radar's sight
  assert.equal(minuteChance(map(() => true, (r, c) => c > 95), 100, 96, 40), 100); // only the ground that it sees counts
  const fine = { ...map((r, c) => Math.hypot(r - 100, c - 100) < 6), dx: 2000 };   // cells twice as wide: a shower twice as wide, for longer
  assert.ok(minuteChance(fine, 100, 100, 30) > minuteChance(shower, 100, 100, 30) + 20);
});

test('MWUK\'s first hours at a place are the radar\'s newer ones, the rest of it stays', async () => {
  const dir = path.join(tmp, 'point2/consensus/20261223T1200Z'), man = { steps: [0, 1, 2, 3], order: ['t2', 'precip_rate', 'precip_step'] };
  fs.mkdirSync(dir, { recursive: true });
  /* three cells of the cube: [cell][field][step], every byte its own number; and two fields of the first two steps again */
  const cube = Buffer.from(Array.from({ length: 36 }, (_, i) => i)), fresh = Buffer.from(Array.from({ length: 12 }, (_, i) => 100 + i));
  fs.writeFileSync(path.join(dir, 'radar-20261223T1545Z.u8'), fresh);
  const say = (o) => put('point2/consensus/20261223T1200Z/radar.json', { at: '2026-12-23T15:45:00+00:00', to: 0, file: 'radar-20261223T1545Z.u8', order: ['precip_rate', 'precip_step'], steps: [0, 1], ...o });
  assert.equal(await radarOf(dir, man), null);
  say({ steps: [0, 2] });
  assert.equal(await radarOf(dir, man), null, 'steps that are not the cube\'s');
  say({ file: '../../elsewhere.u8' });
  assert.equal(await radarOf(dir, man), null, 'a file from somewhere else');
  say({});
  const c = { dir, steps: man.steps, idx: { t2: 0, precip_rate: 1, precip_step: 2 }, radar: await radarOf(dir, man) };
  const cell = (k) => Buffer.from(cube.subarray(12 * k, 12 * k + 12));
  assert.deepEqual([...await withRadar(c, 1, cell(1))], [12, 13, 14, 15, 104, 105, 18, 19, 106, 107, 22, 23]);
  assert.deepEqual([...await withRadar({ ...c, radar: null }, 1, cell(1))], [...cell(1)]);
  fs.rmSync(path.join(dir, 'radar-20261223T1545Z.u8'));
  assert.deepEqual([...await withRadar(c, 1, cell(1))], [...cell(1)], 'gone for a newer one: the cube\'s own');
});
