// node --test server/tcmNova.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-'));
process.env.NOVA_DATA = tmp;
const { nextMainCycle, nextHyperCycle, londonParts, mountTcmNova, oldRuns, parseJson } = await import('./tcmNova.js');

const hm = (d) => { const p = londonParts(d); return `${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}`; };

test('main cycles at 03/09/15/21 London time in BST and GMT', () => {
  assert.equal(hm(nextMainCycle(new Date('2026-07-01T10:00:00Z'))), '15:00');          // 11:00 BST -> 15:00
  assert.equal(nextMainCycle(new Date('2026-07-01T10:00:00Z')).toISOString(), '2026-07-01T14:00:00.000Z');
  assert.equal(nextMainCycle(new Date('2026-12-01T10:00:00Z')).toISOString(), '2026-12-01T15:00:00.000Z');
  const seen = []; let t = new Date('2026-07-01T00:00:00Z');
  for (let i = 0; i < 4; i += 1) { t = nextMainCycle(t); seen.push(hm(t)); }
  assert.deepEqual(seen, ['03:00', '09:00', '15:00', '21:00']);
});

test('a report with a number that is none can still be read', () => {
  assert.deepEqual(parseJson('{"a": NaN, "b": [1, -Infinity, Infinity], "c": "a: NaN, b", "d": {"e":NaN}}'), { a: null, b: [1, null, null], c: 'a: NaN, b', d: { e: null } });
  assert.deepEqual(parseJson('{"a": 1}'), { a: 1 });
  assert.throws(() => parseJson('{"a": 1'));
});

test('main cycles across both DST transitions', () => {
  // spring forward 29 Mar 2026 01:00 UTC; fall back 25 Oct 2026 01:00 UTC
  assert.equal(nextMainCycle(new Date('2026-03-29T00:30:00Z')).toISOString(), '2026-03-29T02:00:00.000Z'); // 03:00 BST
  assert.equal(nextMainCycle(new Date('2026-10-25T00:30:00Z')).toISOString(), '2026-10-25T03:00:00.000Z'); // 03:00 GMT
});

test('hyper runs with every radar picture, on DST days too', () => {
  let t = new Date('2026-10-25T00:10:00Z'); const runs = [];
  while (runs.length < 96) { t = nextHyperCycle(t); runs.push(t); }
  assert.equal(runs[0].toISOString(), '2026-10-25T00:15:00.000Z');
  assert.ok(runs.every((r, i) => londonParts(r).mi % 15 === 0 && (!i || r - runs[i - 1] === 900e3)));
});

test('of the Hyper-Short the newest dozen stay, and the first run of each hour of two days', () => {
  const at = (q) => `hyper-${new Date(Date.UTC(2026, 11, 22, 18, 15) - q * 900e3).toISOString().replace(/[-:]/g, '').slice(0, 13)}Z`;
  const ids = Array.from({ length: 4 * 72 }, (_, q) => at(q)), gone = new Set(oldRuns('hyper', ids)), left = ids.filter((n) => !gone.has(n)).sort();
  assert.deepEqual(left.slice(-12), [...ids].sort().slice(-12));
  const hourly = left.slice(0, -12);
  assert.ok(hourly.every((n) => n.endsWith('00Z')));
  assert.equal(new Set(hourly.map((n) => n.slice(0, -3))).size, hourly.length);
  assert.ok(hourly.length >= 44 && hourly.length <= 48);
  assert.equal(oldRuns('main', Array.from({ length: 30 }, (_, d) => `main-202612${String(d + 1).padStart(2, '0')}T0300Z`)).length, 2);
});

function fakeRun(product, id, horizon) {
  const dir = path.join(tmp, product, id);
  fs.mkdirSync(path.join(dir, 'frames', '0'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'frames', '0', 'p_thunder.bin'), zlib.deflateSync(Buffer.alloc(8)));
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ run_id: id, product, status: 'published', horizon_h: horizon,
    init_utc: '2026-10-18T14:00:00Z', frames: [{ lead_min: 0, valid: 'x' }], fields: { p_thunder: 'float16' } }));
  fs.writeFileSync(path.join(tmp, product, 'latest.json'), JSON.stringify({ run_id: id }));
}

test('API keeps products apart and enforces the horizon', async () => {
  fakeRun('main', 'main-20261018T1400Z', 120);
  fakeRun('hyper', 'hyper-20261018T1500Z', 24);
  const routes = {};
  const app = { get: (p, h) => { routes[p] = h; }, use: () => {} };
  mountTcmNova(app, { schedule: false, adminOnly: false });
  const call = (route, params) => new Promise((resolve) => {
    const res = { code: 200, headers: {}, status(c) { this.code = c; return this; }, set(h) { Object.assign(this.headers, h); return this; },
      json(b) { resolve({ code: this.code, body: b }); }, end() { resolve({ code: this.code }); }, on() {}, once() {}, emit() {}, write() {} };
    res.pipe = undefined;
    routes[route]({ params }, new Proxy(res, { get: (o, k) => (k in o ? o[k] : () => resolve({ code: o.code, stream: true })) }));
  });
  const latest = await call('/api/nova/:product/latest', { product: 'hyper' });
  assert.equal(latest.body.product, 'hyper');
  const cross = await call('/api/nova/:product/runs/:id', { product: 'hyper', id: 'main-20261018T1400Z' });
  assert.equal(cross.code, 404);                               // a Main run id under the Hyper product is refused
  const beyond = await call('/api/nova/:product/runs/:id/frame/:lead/:field', { product: 'hyper', id: 'hyper-20261018T1500Z', lead: String(25 * 60), field: 'p_thunder' });
  assert.equal(beyond.code, 416);                              // past T+24 h
  const bad = await call('/api/nova/:product/runs', { product: 'ukv' });
  assert.equal(bad.code, 400);
});

/* a Hyper-Short 3 run on four by four cells round 52 N, 1 W */
async function reelRun(id, at = Date.UTC(2026, 11, 22, 18, 15)) {
  const { toBNG } = await import('./novaPoint.js');
  const [x, y] = toBNG(52, -1), dir = path.join(tmp, 'hyper', id);
  const grid = { nx: 4, ny: 4, dx_m: 1500, x0: x - 3000, y0: y - 3000 }, n = 16;       // the place is where the four middle cells meet
  const write = (lead, name, buf) => { fs.mkdirSync(path.join(dir, 'frames', String(lead)), { recursive: true }); fs.writeFileSync(path.join(dir, 'frames', String(lead), `${name}.bin`), zlib.deflateSync(buf)); };
  const half = (v) => { const b = Buffer.alloc(n * 2); for (let k = 0; k < n; k++) b.writeUInt16LE({ 0: 0, 0.25: 0x3400, 0.5: 0x3800 }[v], k * 2); return b; };
  const byte = (mmh) => Math.round((Math.log1p(10 * mmh) / Math.log1p(1600)) * 255);
  [[0, 2, 0], [15, 0, 0.25], [60, 8, 0.5]].forEach(([lead, mmh, p]) => {
    write(lead, 'reel', Buffer.concat([Buffer.alloc(n, byte(mmh)), Buffer.alloc(n, 51)]));
    write(lead, 'p_rain', half(p));
    write(lead, 'p_thunder', half(p));
  });
  write(0, 'mu_cape', half(0.5));
  const when = (m) => new Date(at + m * 60e3).toISOString();
  const m = { run_id: id, product: 'hyper', status: 'published', horizon_h: 24, init_utc: when(0), published_utc: when(6), grid, reel: { nx: 4, ny: 4 },
    frames: [0, 15, 60].map((lead) => ({ lead_min: lead, valid: when(lead), env_lead: 0, window_min: 30 })), fields: { reel: 'reel', p_rain: 'float16', p_thunder: 'float16', mu_cape: 'float16' } };
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m));
  return { dir, m, at };
}

test('the next hours at a place: rain, snow and chances from a run', async () => {
  const { placeOf } = await import('./hyperPlace.js');
  const { dir, m, at } = await reelRun('hyper-20261222T1815Z');
  const d = await placeOf(dir, m, 52, -1);
  assert.deepEqual(d.t, [at, at + 15 * 60e3, at + 60 * 60e3]);
  assert.ok(Math.abs(d.rain[0] - 2) < 0.06 && d.rain[1] === 0 && Math.abs(d.rain[2] - 8) < 0.25, String(d.rain));
  assert.deepEqual([d.snow[0], d.snow[1]], [0.2, 0]);
  assert.deepEqual(d.p_rain, [0, 0.25, 0.5]);
  assert.deepEqual(d.p_thunder, [0, 0.25, 0.5]);
  assert.equal(await placeOf(dir, m, 40, -1), null);
});

test('a frame without its own state of the air gives that of the frame it names; a place needs lat and lon', async () => {
  await reelRun('hyper-20261222T1815Z');
  const express = (await import('express')).default, app = express();
  mountTcmNova(app, { schedule: false, adminOnly: false });
  const srv = app.listen(0), base = `http://127.0.0.1:${srv.address().port}/api/nova/hyper/runs/hyper-20261222T1815Z`;
  try {
    assert.equal((await fetch(`${base}/frame/15/mu_cape`)).status, 200);
    assert.equal((await fetch(`${base}/frame/60/reel`)).headers.get('x-nova-dtype'), 'reel');
    assert.equal((await fetch(`${base}/frame/15/p_hail`)).status, 404);
    assert.equal((await fetch(`${base}/point?lat=52&lon=-1`)).status, 200);
    assert.equal((await fetch(`${base}/point?lat=52`)).status, 400);
    assert.equal((await fetch(`${base}/point?lat=40&lon=-1`)).status, 416);
    assert.equal((await fetch(`${base.replace('1815', '1830')}/point?lat=52&lon=-1`)).status, 404);
  } finally { srv.close(); }
});

/* a Europe run on two by two cells: a day's map of flags is whole numbers, the others half floats */
test('Europe is a product of its own, with its maps, its days and its runs kept apart', async () => {
  const id = 'europe-20261222T0900Z', dir = path.join(tmp, 'europe', id), put = (rel, buf) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), zlib.deflateSync(buf)); };
  put('frames/0/p_thunder.bin', Buffer.alloc(8)); put('frames/0/ground_height.bin', Buffer.alloc(8)); put('frames/180/p_thunder.bin', Buffer.alloc(8));
  put('days/2026-12-22/p_thunder.bin', Buffer.alloc(8)); put('days/2026-12-22/ingredients.bin', Buffer.alloc(4));
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ run_id: id, product: 'europe', status: 'published', horizon_h: 96, init_utc: '2026-12-22T09:00:00Z', grid: { name: 'eu10km', nx: 2, ny: 2 },
    frames: [0, 180].map((lead) => ({ lead_min: lead, valid: 'x', env_lead: 0 })), fields: { p_thunder: 'float16', ground_height: 'float16' },
    days: [{ date: '2026-12-22', fields: ['p_thunder', 'ingredients'], dtypes: { ingredients: 'int8' }, lead_min: [0, 180] }] }));
  fs.writeFileSync(path.join(tmp, 'europe', 'latest.json'), JSON.stringify({ run_id: id }));
  const express = (await import('express')).default, app = express();
  mountTcmNova(app, { schedule: false, adminOnly: false });
  const srv = app.listen(0), base = `http://127.0.0.1:${srv.address().port}/api/nova/europe`;
  try {
    const latest = await (await fetch(`${base}/latest`)).json();
    assert.equal(latest.run_id, id);
    assert.equal((await fetch(`${base}/runs/${id}/frame/180/p_thunder`)).status, 200);
    assert.equal((await fetch(`${base}/runs/${id}/frame/180/ground_height`)).status, 200);          // kept once, with the first time
    assert.equal((await fetch(`${base}/runs/${id}/frame/${97 * 60}/p_thunder`)).status, 416);         // past four days
    const flags = await fetch(`${base}/runs/${id}/day/2026-12-22/ingredients`), chance = await fetch(`${base}/runs/${id}/day/2026-12-22/p_thunder`);
    assert.deepEqual([flags.headers.get('x-nova-dtype'), chance.headers.get('x-nova-dtype')], ['int8', 'float16']);
    assert.equal((await fetch(`${base.replace('europe', 'main')}/runs/${id}`)).status, 404);          // not one of the UK's
    assert.equal(oldRuns('europe', Array.from({ length: 30 }, (_, d) => `europe-202612${String(d + 1).padStart(2, '0')}T0300Z`)).length, 14);  // four days of them
    const list = async () => (await (await fetch(`${base}/runs`)).json()).runs;
    const file = path.join(tmp, 'europe', id, 'manifest.json'), m = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual((await list()).map((r) => [r.run_id, r.status, r.chance]), [[id, m.status, false]]);
    fs.writeFileSync(file, JSON.stringify({ ...m, status: 'degraded', chance: { km: 40, day: { thunder: { a: -0.18, b: 1.087 } } } }));
    assert.deepEqual((await list()).map((r) => [r.status, r.chance]), [['degraded', true]]);            // published again: the list says so, and what its chances mean
  } finally { srv.close(); }
});

test("the location page's hour is the chance within 40 km in three hours, from the Hyper-Short's too", async () => {
  const { threeHours } = await import('./novaPoint.js');
  const H = 3600e3, f = (h, rate) => ({ t: h * H, rate });
  const even = threeHours([f(9, 0.01), f(10, 0.01), f(11, 0.01)], 10 * H);
  assert.ok(even.p > 0.12 && even.p < 0.14, String(even.p));                    // a 1% chance within 15 km in an hour, everywhere round
  assert.equal(even.nb, 40);
  assert.equal(threeHours([f(10, 0.01)], 10 * H).p, even.p);                    // alone, for the three of them
  assert.equal(threeHours([f(10, 0.3)], 11 * H), null);                         // nothing within half an hour of it
  assert.ok(threeHours([f(10, 0), f(11, 0.1)], 10 * H).p > 0.4);                // storms in the hour after count
  assert.ok(threeHours([f(9, 0.7), f(10, 0.7), f(11, 0.7)], 10 * H).p > 0.999); // storms on the spot
  assert.equal(threeHours([f(10.25, 0), f(10.5, 0)], 10 * H).p, 0);
  assert.deepEqual(threeHours([{ t: 10 * H, p: 0.2, s: 0.04, nb: 40 }, { t: 11 * H, p: 0.6, s: 0.2, nb: 40 }], 10 * H), { t: 10 * H, p: 0.2, s: 0.04, nb: 40 });   // a run that says it itself
});

test('the archive keeps the first Hyper-Short of each hour', async () => {
  process.env.TCM_ARCHIVE = path.join(tmp, 'archive');
  const { worthKeeping } = await import('./tcmArchive/index.js');
  const ids = ['hyper-20261222T1830Z', 'hyper-20261222T1815Z', 'hyper-20261222T1845Z', 'hyper-20261222T1900Z'];
  assert.deepEqual(worthKeeping('hyper', ids), ['hyper-20261222T1815Z', 'hyper-20261222T1900Z']);
  assert.deepEqual(worthKeeping('hyper', ids, ['hyper-20261222T1800Z']), ['hyper-20261222T1900Z']);       // that hour has one already
  assert.deepEqual(worthKeeping('hyper', ids, ['hyper-20261222T1815Z']), ['hyper-20261222T1815Z', 'hyper-20261222T1900Z']);
  assert.deepEqual(worthKeeping('main', ['main-20261222T0900Z', 'main-20261222T0300Z']), ['main-20261222T0300Z', 'main-20261222T0900Z']);
  assert.deepEqual(worthKeeping('europe', ['europe-20261222T0900Z', 'europe-20261222T0300Z']), ['europe-20261222T0300Z', 'europe-20261222T0900Z']);
});

test('the archive makes room only when its own drive is low', async () => {
  const { leastFree, mayGo } = await import('./tcmArchive/index.js');
  const GB = 2 ** 30, day = 86400e3;
  assert.equal(leastFree(1900 * GB), 120 * GB);
  assert.equal(leastFree(183 * GB) / GB, 22.875);              // the Oracle server: 64 GB free was "low" when the least was 120 GB
  assert.deepEqual(['hyper', 'europe', 'main'].map((p) => mayGo(p, 31 * day, 20 * GB, 23 * GB)), [true, true, true]);
  assert.deepEqual(['hyper', 'europe', 'main'].map((p) => mayGo(p, 29 * day, 20 * GB, 23 * GB)), [false, false, false]);      // never the last month
  assert.deepEqual(['hyper', 'europe', 'main'].map((p) => mayGo(p, 11 * day, 9 * GB, 23 * GB)), [true, false, false]);        // nearly full
  assert.equal(mayGo('hyper', 9 * day, 9 * GB, 23 * GB), false);
});

test("the archive keeps Europe's runs too, and a run's moving rain", async () => {
  const { mountTcmArchive } = await import('./tcmArchive/index.js');
  /* three days old: listed in the archive, and too young to make room for others on a nearly full drive */
  const made = `${new Date(Date.now() - 3 * 86400e3).toISOString().slice(0, 13)}:00:00Z`, stamp = `${made.slice(0, 13).replace(/-/g, '')}00Z`;
  const eu = `europe-${stamp}`, hy = `hyper-${stamp}`;
  const put = (product, id, fields, more = {}) => {
    const dir = path.join(tmp, product, id);
    fs.mkdirSync(path.join(dir, 'frames', '0'), { recursive: true });
    for (const f of Object.keys(fields)) fs.writeFileSync(path.join(dir, 'frames', '0', `${f}.bin`), zlib.deflateSync(Buffer.alloc(8)));
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ run_id: id, product, status: 'published', horizon_h: 24, init_utc: made,
      fields, frames: [{ lead_min: 0, valid: 'x', stats: {} }], ...more }));
  };
  put('europe', eu, { p_thunder: 'float16', ingredients: 'int8', conv10: 'float16' });
  put('hyper', hy, { precip: 'float16', reel: 'reel', seen_15: 'reel', t2: 'float16' }, { reel: { nx: 2, ny: 2 }, seen: [{ lead_min: -15, field: 'seen_15' }] });
  const old = `hyper-${new Date(Date.now() - 4 * 864e5).toISOString().slice(0, 10).replace(/-/g, '')}T0600Z`;
  await reelRun(old, Date.now() - 4 * 864e5);
  const express = (await import('express')).default, app = express();
  const archive = mountTcmArchive(app, { schedule: false, lightning: { collect: () => ({ strikes: [] }) } });
  await archive.pass();
  const srv = app.listen(0), base = `http://127.0.0.1:${srv.address().port}/api/tcm-archive`;
  try {
    const runs = (await (await fetch(`${base}/europe/runs`)).json()).runs;
    assert.ok(runs.some((r) => r.run_id === eu && r.days && r.chance === false));
    const brief = (await (await fetch(`${base}/europe/runs?brief=1`)).json()).runs;                     // what a list to pick a run from needs
    assert.deepEqual(brief.find((r) => r.run_id === eu), { run_id: eu, status: 'published', init_utc: made, chance: false });
    const m = await (await fetch(`${base}/europe/runs/${eu}`)).json();
    assert.deepEqual(Object.keys(m.fields).sort(), ['ingredients', 'p_thunder', 'risk']);                // the levels, worked out from its chances
    const risk = await fetch(`${base}/europe/runs/${eu}/frame/0/risk`);
    assert.deepEqual([risk.status, risk.headers.get('x-nova-dtype'), (await risk.arrayBuffer()).byteLength > 0], [200, 'risk8', true]);
    const flags = await fetch(`${base}/europe/runs/${eu}/frame/0/ingredients`);
    assert.deepEqual([flags.status, flags.headers.get('x-nova-dtype')], [200, 'int8']);
    const h = await (await fetch(`${base}/hyper/runs/${hy}`)).json();
    assert.deepEqual([Object.keys(h.fields).sort(), !!h.reel, h.seen.length], [['precip', 'reel', 'seen_15'], true, 1]);
    assert.equal((await fetch(`${base}/hyper/runs/${hy}/frame/0/seen_15`)).status, 200);
    /* the hours at a place of a run that only the archive still has, as they were given while it was new */
    const at = `${base}/hyper/runs/${old}/point`, d = await (await fetch(`${at}?lat=52&lon=-1`)).json();
    assert.deepEqual([d.run, d.t.length, d.p_rain], [old, 3, [0, 0.25, 0.5]]);
    assert.ok(Math.abs(d.rain[2] - 8) < 0.25, String(d.rain));
    assert.deepEqual(await Promise.all([`${at}?lat=52`, `${at}?lat=40&lon=-1`, `${at.replace('hyper-', 'main-')}?lat=52&lon=-1`].map(async (u) => (await fetch(u)).status)), [400, 416, 404]);
  } finally { srv.close(); }
});

test('the V3 runs are listed one line each, without their maps', async () => {
  const { runLines } = await import('./tcmV3.js');
  const row = (id, cache_key, run, generated_at, n = 3) => ({ id, cache_key, generated_at, grid_data: { run, source: 'aws', daysAvailable: 3, grid: Array(n).fill({ lat: 50, lon: 0 }) } });
  const rows = [
    row('a', 'tcm_uk_latest', '2026-12-23T15:00:00.000Z', '2026-12-23T15:39:09Z'), row('b', 'tcm_uk_2026-12-23T15Z', '2026-12-23T15:00:00.000Z', '2026-12-23T15:39:09Z'),
    row('c', 'tcm_uk_archive_1', '2026-12-23T15:00:00.000Z', '2026-12-23T15:39:09Z'), row('d', 'tcm_uk_2026-12-23T03Z', '2026-12-23T03:00:00.000Z', '2026-12-23T03:23:35Z'),
    row('e', 'tcm_fr_2026-12-23T03Z', '2026-12-23T03:00:00.000Z', '2026-12-23T03:23:35Z'), row('f', 'tcm_uk_2026-12-22T15Z', '2026-12-22T15:00:00.000Z', '2026-12-22T15:20:00Z', 0),
    { id: 'g', cache_key: 'tcm_drawn_uk_2026-12-23_5', generated_at: '2026-12-23T10:00:00Z', grid_data: { shapes: [] } },
  ];
  const got = runLines(rows, 'uk');
  assert.deepEqual(got.map((r) => [r.run, r.ids, r.points]), [['2026-12-23T15:00:00.000Z', ['b', 'c'], 3], ['2026-12-23T03:00:00.000Z', ['d'], 3]]);
  assert.ok(!('grid_data' in got[0]) && JSON.stringify(got).length < 700);
  assert.deepEqual(runLines(rows, 'fr').map((r) => r.id), ['e']);
});
