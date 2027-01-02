/* The Live Data page's feeds (server/livedata): the radar's packs, put together piece by piece, and the satellite's pieces. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { cellOf, crc32, gzipOf, joinCrc, piece, tilesOf } from './livedata/packs.js';
import { allowed, satellite, stampMs, stampOf } from './livedata/satellite.js';
import { placeOn, rateOf } from './livedata/index.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'livedata-'));

/* a pack as tools/modeldata/mdata/eradar.py writes it: tiles of 4 x 4 here, two across and two down */
function pack(file) {
  const T = 4, raw = [null, 7, null, 9].map((v) => v && Buffer.alloc(T * T, v)), flow = Buffer.alloc(2 * 3 * 2, 128);
  raw[3][4 * 2 + 1] = 200;                                                     // column 1, row 2 of the last tile
  const bodies = [], at = [];
  let n = 0;
  const put = (b) => { const p = piece(b); bodies.push(p.data); const r = [n, p.data.length, p.crc]; n += p.data.length; return r; };
  for (const b of raw) at.push(b ? put(b) : 0);
  const h = Buffer.from(JSON.stringify({ t: '2027-01-02T15:45:00+00:00', src: 'image', tile: T, levels: [{ km: 1, nx: 2, ny: 2, tiles: at }], flow: { nx: 3, ny: 2, at: put(flow) } }));
  const top = Buffer.alloc(8);
  top.write('MWP1', 0, 'latin1');
  top.writeUInt32LE(h.length, 4);
  fs.writeFileSync(file, Buffer.concat([top, h, ...bodies]));
  return { raw, flow };
}

test('pieces packed one by one are one gzip file, with a check sum that is right', () => {
  const a = Buffer.from('rain over the Chilterns'), b = Buffer.alloc(70000, 3), c = Buffer.from([0]);
  assert.equal(joinCrc(crc32(a), crc32(b), b.length), crc32(Buffer.concat([a, b])));
  assert.deepEqual(zlib.gunzipSync(gzipOf([a, b, c].map(piece))), Buffer.concat([a, b, c]));
});

test('the tiles in view come with the words about them and the motion, the dry ones left out', async () => {
  const f = path.join(tmp(), 'a.pk'), { raw, flow } = pack(f);
  const b = zlib.gunzipSync(await tilesOf(f, 1, [0, 1, 3, 9], true)), n = b.readUInt32LE(0), h = JSON.parse(b.subarray(4, 4 + n));
  assert.deepEqual([h.tiles, h.nx, h.tile, h.flow, h.src], [[1, 3], 2, 4, [3, 2], 'image']);
  assert.deepEqual(b.subarray(4 + n), Buffer.concat([flow, raw[1], raw[3]]));
  assert.equal(await tilesOf(f, 2, [0], false), null);                                // no such detail in it
});

test('one square of a picture is read without the rest', async () => {
  const f = path.join(tmp(), 'a.pk');
  pack(f);
  assert.deepEqual([await cellOf(f, 1, 5, 6), await cellOf(f, 1, 5, 5), await cellOf(f, 1, 0, 0), await cellOf(f, 1, 8, 0)], [200, 9, 0, null]);
  const scale = { lo: 0.06, hi: 200, steps: 249 };
  assert.deepEqual([rateOf(0, scale), rateOf(255, scale), rateOf(1, scale)], [0, null, 0.06]);
  assert.ok(Math.abs(rateOf(250, scale) - 200) < 1e-9);
});

test('a place lies where the radar has it', () => {
  const grid = { lat0: 55, lon0: 10, x0: -1950000, y_top: 2100000, dx: 1000, nx: 3800, ny: 4400 };
  const [x, y] = placeOn(grid, 10, 55);
  assert.ok(Math.abs(x - 1950) < 0.01 && Math.abs(y - 2100) < 0.01, `${x} ${y}`);
  const [lx, ly] = placeOn(grid, -0.42, 51.88);                                       // Luton: 720 km west of the middle and about 300 south
  assert.ok(lx > 1200 && lx < 1260 && ly > 2380 && ly < 2440, `${lx} ${ly}`);
});

test('only real pieces of real pictures are fetched for a visitor', () => {
  const now = stampMs('20270102T1610');
  assert.equal(stampOf(now), '20270102T1610');
  assert.ok(allowed('geocolour', '20270102T1600', 6, 31, 20, now));
  assert.ok(!allowed('geocolour', '20270102T1605', 6, 31, 20, now), 'pictures are ten minutes apart');
  assert.ok(!allowed('geocolour', '20270102T1620', 6, 31, 20, now), 'not taken yet');
  assert.ok(!allowed('geocolour', '20270101T0000', 6, 31, 20, now), 'not kept any more');
  assert.ok(!allowed('geocolour', '20270102T1600', 12, 2000, 1300, now), 'deeper than the picture goes');
  assert.ok(!allowed('geocolour', '20270102T1600', 6, 2, 20, now), 'the Pacific');
  assert.ok(!allowed('password', '20270102T1600', 6, 31, 20, now));
});

test('a piece is fetched once however many ask for it, and then kept', async () => {
  let asked = 0;
  const now = Date.now(), stamp = stampOf(now - (now % 600e3) - 1200e3), dir = tmp();
  const sat = satellite({ dir, fetcher: async () => { asked++; await new Promise((ok) => setTimeout(ok, 20)); return new Response(Buffer.from('jpg'), { headers: { 'content-type': 'image/jpeg' } }); } });
  const got = await Promise.all([1, 2, 3].map(() => sat.tile('geocolour', stamp, 6, 31, 20)));
  assert.equal(asked, 1);
  assert.equal(String(got[2]), 'jpg');
  await sat.tile('geocolour', stamp, 6, 31, 20);
  assert.equal(asked, 1);
});
