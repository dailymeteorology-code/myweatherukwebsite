/** The Chances view's maps made on the server: the right share of the members, the same as counting them at a place, and no more work than is
    asked for. */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import { answerChance, chanceAsked, chanceMaker, chanceMap } from './chances.js';
import { mountEnsemble } from './ensemble.js';
import { GRIDS, projection } from '../src/lib/modelGrids.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mwuk-chances-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

/* a members' file: every cell of every member a byte, a few with no value; cell 0 has none in any member */
let seed = 7;
const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const NX = 9, NY = 6, MEMBERS = 50;
function membersFile(name, head) {
  const h = { model: 'ecmwf_ens', run: '2026-12-29T00:00:00+00:00', field: 'gust', step: 24, valid: '2026-12-30T00:00:00+00:00', grid: 'eu', nx: NX, ny: NY, k: 3, members: MEMBERS, ...head };
  const n = h.nx * h.ny, q = Buffer.alloc(n * h.members);
  for (let i = 0; i < q.length; i += 1) q[i] = i % n === 0 || random() < 0.05 ? 255 : Math.floor(random() * 255);
  const hb = Buffer.from(JSON.stringify(h)), len = Buffer.alloc(4);
  len.writeUInt32LE(hb.length);
  const file = path.join(dir, name);
  fs.writeFileSync(file, zlib.gzipSync(Buffer.concat([len, hb, q])));
  /* what each byte stands for, written out on its own */
  const value = (b) => { const x = b / 254; return h.scale === 'sqrt' ? (Math.sqrt(h.lo) + (Math.sqrt(h.hi) - Math.sqrt(h.lo)) * x) ** 2 : h.lo + (h.hi - h.lo) * x; };
  return { file, h, n, at: (m, i) => (q[m * n + i] === 255 ? null : value(q[m * n + i])) };
}
const read = (gz) => {
  const raw = zlib.gunzipSync(gz), hn = raw.readUInt32LE(0);
  return { head: JSON.parse(raw.toString('utf8', 4, 4 + hn)), q: raw.subarray(4 + hn) };
};

test('the share of the members past the threshold, cell by cell', async () => {
  const wind = membersFile('24.bin', { lo: 0, hi: 150, scale: 'lin' }), rain = membersFile('30.bin', { field: 'precip_24h', lo: 0, hi: 200, scale: 'sqrt' });
  const cold = membersFile('36.bin', { field: 't2', lo: -40, hi: 50, scale: 'lin', members: 31 });
  for (const [f, thr, way] of [[wind, 50, 'above'], [wind, 50, 'below'], [rain, 0.5, 'below'], [rain, 40, 'above'], [cold, -5.5, 'below'], [cold, 0, 'above'], [wind, 999, 'above'], [wind, -3, 'below']]) {
    const { head, q } = read(await chanceMap(f.file, { thr, dir: way }));
    assert.deepEqual(head, { ...f.h, prob: true, thr, dir: way });
    assert.equal(q.length, f.n, 'one byte a cell');
    for (let i = 0; i < f.n; i += 1) {
      const vals = Array.from({ length: f.h.members }, (_, m) => f.at(m, i)).filter((v) => v != null);
      const past = vals.filter((v) => (way === 'above' ? v >= thr - 1e-5 : v <= thr + 1e-5)).length;
      assert.equal(q[i], vals.length ? Math.round((past / vals.length) * 254) : 255, `cell ${i}, ${way} ${thr}`);
    }
    assert.equal(q[0], 255, 'no value where no member has one');
  }
});

test('what can be asked, and what cannot', () => {
  assert.equal(chanceAsked({}), null);
  assert.equal(chanceAsked({ v: '3.m2' }), null, 'the frame’s own version number is no question');
  assert.deepEqual(chanceAsked({ thr: '50', dir: 'above' }), { thr: 50, dir: 'above' });
  assert.deepEqual(chanceAsked({ thr: '-5.5', dir: 'below' }), { thr: -5.5, dir: 'below' });
  for (const q of [{ thr: '50' }, { dir: 'above' }, { thr: '', dir: 'above' }, { thr: '1e9', dir: 'above' }, { thr: 'NaN', dir: 'above' }, { thr: '../../x', dir: 'above' }, { thr: ['1', '2'], dir: 'above' },
    { thr: { a: '1' }, dir: 'above' }, { thr: '50', dir: 'over' }, { thr: '50', dir: ['above'] }, { thr: '12345678', dir: 'above' }]) assert.equal(chanceAsked(q), false, JSON.stringify(q));
});

/* the address itself, as server/modelData.js answers it */
const memory = new Map();
let server, base, made = 0;
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
before(async () => {
  const app = express(), maker = chanceMaker({ lanes: 1, most: 3 });
  const make = (...a) => { made += 1; return maker(...a); };
  app.get('/frames/:step', (req, res) => {
    const ask = chanceAsked(req.query);
    if (!ask) return res.status(400).end();
    return answerChance(res, path.join(dir, `${req.params.step}.bin`), ask, { kept: (k) => memory.get(k), keep: (k, b) => memory.set(k, b), make,
      send: (b) => { res.set({ 'Content-Encoding': 'gzip', 'Cache-Control': 'public, max-age=86400, immutable' }); res.end(b); } });
  });
  await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); });
  base = `http://127.0.0.1:${server.address().port}/frames`;
});
after(() => server.close());

/* the same place on the map and in 'Members': GEFS, whose control is the first of the members counted */
test('counting the members at a place gives the map’s own share there', async () => {
  const run = '2026-12-29T00:00:00+00:00', steps = [6, 12, 18], k = 3, nx = Math.ceil(GRIDS.eu.nx / k), ny = Math.ceil(GRIDS.eu.ny / k);
  const at = path.join(dir, 'gefs'), files = {};
  fs.mkdirSync(at);
  for (const s of steps) {
    const f = membersFile(`${s}.bin`, { model: 'gefs', field: 't2', step: s, nx, ny, k, members: 31, lo: -40, hi: 50, scale: 'lin' });
    fs.renameSync(f.file, path.join(at, `${s}.bin`));
    files[s] = path.join(at, `${s}.bin`);
  }
  fs.writeFileSync(path.join(at, 'status.json'), JSON.stringify({ state: 'complete', steps, done: [18, 6, 12] }));
  const app = express();
  mountEnsemble(app, { frameDir: () => at, ensureJob: () => assert.fail('a finished layer is not asked for again'), catalog: () => ({ ensembles: [{ id: 'gefs', fields: ['t2'], runs: [{ run, steps }] }] }) });
  const srv = await new Promise((done) => { const x = app.listen(0, '127.0.0.1', () => done(x)); });
  try {
    const ask = (more) => fetch(`http://127.0.0.1:${srv.address().port}/api/modeldata/ens/point?ens=gefs&run=20261229T0000Z&f=t2&lat=53.8&lon=-1.55${more}`).then((r) => r.json());
    const exact = await ask('&exact=1'), rounded = await ask('');
    assert.equal(exact.state, 'complete');
    assert.deepEqual(exact.times, steps.map((s) => Date.parse(run) + s * 3600e3), 'the steps in their order');
    assert.equal(exact.members.length, 30, 'the control apart');
    const [gx, gy] = projection('eu').toGrid(-1.55, 53.8), cell = Math.floor(gy / k) * nx + Math.floor(gx / k);
    for (const [thr, way] of [[4.9, 'below'], [5, 'above'], [0.05, 'above'], [-12.3, 'below']]) for (const [i, s] of steps.entries()) {
      const vals = [exact.control, ...exact.members].map((m) => m[i]).filter((v) => v != null);
      const past = vals.filter((v) => (way === 'above' ? v >= thr : v <= thr)).length;
      assert.equal(read(await chanceMap(files[s], { thr, dir: way })).q[cell], Math.round((past / vals.length) * 254), `${way} ${thr} at T+${s}`);
    }
    assert.ok(rounded.members.flat().every((v) => v == null || Math.abs(v * 10 - Math.round(v * 10)) < 1e-9), 'to a tenth, as before, unless asked');
  } finally { srv.close(); }
});

test('a step that is not there is not found, and nothing is made for it', async () => {
  const had = fs.readdirSync(dir).sort();
  assert.equal((await fetch(`${base}/900?thr=50&dir=above`)).status, 404);
  assert.equal((await fetch(`${base}/24?thr=fifty&dir=above`)).status, 400);
  assert.equal(made, 0);
  assert.deepEqual(fs.readdirSync(dir).sort(), had, 'no file and no folder');
});

test('the same question again comes from memory', async () => {
  const first = Buffer.from(await (await fetch(`${base}/24?thr=60&dir=above`)).arrayBuffer());
  const again = await fetch(`${base}/24?dir=above&thr=60`);
  assert.equal(again.headers.get('cache-control'), 'public, max-age=86400, immutable');
  assert.deepEqual(Buffer.from(await again.arrayBuffer()), first);
  assert.equal(made, 1);
  assert.equal([...memory.keys()][0], `${path.join(dir, '24.bin')}?60above`, 'kept under its members’ file');
});

test('one map for many who ask at once, none for those who have gone, and a full queue says so', async () => {
  const slow = [];
  const ask = { thr: 10, dir: 'above' }, file = path.join(dir, '24.bin'), get = chanceMaker({ lanes: 1, most: 2 });
  let here = true;
  slow.push(get(file, 'a', ask), get(file, 'b', ask, () => !here), get(file, 'b', ask, () => !here), get(file, 'c', ask));
  assert.equal(slow[1], slow[2], 'one map, two visitors');
  await assert.rejects(get(file, 'd', ask), { busy: true });
  here = false;                                            // both who wanted b go on before its turn
  const [a, b, , c] = await Promise.all(slow);
  assert.ok(a.length && c.length);
  assert.equal(b, null);
  assert.ok((await get(file, 'b', ask)).length, 'asked for again later: made');
});

test('a visitor who goes on leaves the queue moving', async () => {
  const go = new AbortController();
  const gone = [70, 71].map((t) => fetch(`${base}/24?thr=${t}&dir=above`, { signal: go.signal }).catch(() => 'gone'));
  await wait(1);
  go.abort();
  assert.deepEqual(await Promise.all(gone), ['gone', 'gone']);
  assert.equal((await fetch(`${base}/24?thr=72&dir=above`)).status, 200);
});
