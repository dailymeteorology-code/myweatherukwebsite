/* the figures at a place come from the cell the map reads there (server/placeFigures.js) */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
import express from 'express';
import { cellOf, mountPlaceFigures, valueIn } from './placeFigures.js';
import { GRIDS, projection } from '../src/lib/modelGrids.js';

const frame = (h, cells) => { const head = Buffer.from(JSON.stringify(h)), n = Buffer.alloc(4), q = Buffer.alloc(h.nx * h.ny, 255); n.writeUInt32LE(head.length); for (const [i, j, v] of cells) q[j * h.nx + i] = v; return Buffer.concat([n, head, q]); };

test('a place lies in the cell that spans it, not in the nearest corner’s', () => {
  const P = projection('uk');
  for (const [x, y] of [[500.1, 400.9], [500.9, 400.1], [500.5, 400.5]]) { const [lon, lat] = P.fromGrid(x, y); assert.deepEqual(cellOf('uk', lat, lon), [500, 400]); }
  assert.equal(cellOf('uk', 40.4, -3.7), null, 'Madrid is not on the UK map');
  assert.ok(cellOf('eu', 40.4, -3.7));
});

test('a frame’s value: straight, by square roots, on a coarser frame, and none', () => {
  assert.equal(valueIn(frame({ nx: 4, ny: 3, lo: -35, hi: 45 }, [[2, 1, 127]]), [2, 1]), 5);
  assert.equal(Math.round(valueIn(frame({ nx: 4, ny: 3, lo: 0, hi: 100, scale: 'sqrt' }, [[2, 1, 127]]), [2, 1])), 25);
  assert.equal(valueIn(frame({ nx: 4, ny: 3, lo: 0, hi: 254, k: 2 }, [[2, 1, 9]]), [5, 3]), 9);
  assert.equal(valueIn(frame({ nx: 4, ny: 3, lo: 0, hi: 254 }, []), [0, 0]), null);
});

test('the address: the figures of a run, what is still to come, and what cannot be asked for', async (t) => {
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'mwuk-figures-')), run = '2026-12-30T08:00:00+00:00', tag = '20261230T0800Z', g = GRIDS.uk, [i, j] = cellOf('uk', 51.886, -0.521);
  t.after(() => fs.rmSync(DATA, { recursive: true, force: true }));
  fs.writeFileSync(path.join(DATA, 'catalog.json'), JSON.stringify({ models: [{ id: 'ukv', grid: 'uk', variables: ['t2', 'wind10', 'gust10', 'cape'], runs: [{ run, steps: [0, 1, 2] }] }] }));
  const lay = (v, body) => { const d = path.join(DATA, 'frames', 'ukv', tag, v); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, '1.bin'), zlib.gzipSync(body)); };
  lay('t2', frame({ nx: g.nx, ny: g.ny, lo: -35, hi: 45 }, [[i, j, 127]]));
  lay('wind10', frame({ nx: g.nx, ny: g.ny, lo: 0, hi: 150 }, []));
  const app = express(); mountPlaceFigures(app, { DATA });
  const s = await new Promise((ok) => { const x = app.listen(0, '127.0.0.1', () => ok(x)); }); t.after(() => s.close());
  const ask = async (q) => { const r = await fetch(`http://127.0.0.1:${s.address().port}/api/modeldata/figures?${new URLSearchParams({ model: 'ukv', run: tag, step: 1, lat: 51.886, lon: -0.521, ...q })}`); return [r.status, await r.json()]; };
  assert.deepEqual(await ask({}), [200, { model: 'ukv', run: tag, step: 1, km: 2, figures: { t2: 5, wind10: null }, later: ['gust10'] }]);
  assert.equal((await ask({ lat: 40.4, lon: -3.7 }))[1].outside, true);
  for (const bad of [{ step: 9 }, { model: '../ukv' }, { run: '20261230T0900Z' }, { lat: 'x' }]) assert.equal((await ask(bad))[0], 400);
});
