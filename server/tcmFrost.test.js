/* MWUK FROST on the server (server/tcmFrost.js): which runs are kept, which cell a place is in, and a place's forecast out of the file
   every run brings with it (tools/tcm-frost/frost/output.py writes it). */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frost-'));
process.env.FROST_DATA = tmp;
const { GRIDS, PARTS, assetOf, cellOf, frostPoint, frostRuns, mountTcmFrost, pastTime } = await import('./tcmFrost.js');
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const HOUR = 3600e3;
const iso = (tag, h = 0) => new Date(Date.UTC(+tag.slice(0, 4), +tag.slice(4, 6) - 1, +tag.slice(6, 8), +tag.slice(9, 11)) + h * HOUR).toISOString();
const head = (o) => { const j = Buffer.from(JSON.stringify(o)), n = Buffer.alloc(4); n.writeUInt32LE(j.length); return Buffer.concat([n, j]); };
const u32 = (list) => { const b = Buffer.alloc(4 * list.length); list.forEach((v, i) => b.writeUInt32LE(v, 4 * i)); return b; };
const enc = {
  snow_expected: { lo: 0, hi: 150, scale: 'sqrt' }, snow_24h: { lo: 0, hi: 100, scale: 'sqrt' }, snow_lying: { lo: 0, hi: 400, scale: 'sqrt' }, t2: { lo: -40, hi: 45 }, snow_line: { lo: 0, hi: 4000 },
  ...Object.fromEntries(['snow_chance', 'lying_chance', 'ice_chance', 'drift'].map((v) => [v, { lo: 0, hi: 100 }])), ...Object.fromEntries(['snow_risk', 'kind'].map((v) => [v, { lo: 0, hi: 254 }])),
};
const byte = (v, x) => { const { lo, hi, scale } = enc[v], f = scale === 'sqrt' ? Math.sqrt : (a) => a; return Math.round(((f(x) - f(lo)) / (f(hi) - f(lo))) * 254); };
const SERIES = ['snow_expected', 'snow_chance', 'snow_risk', 'snow_lying', 'lying_chance', 'ice_chance', 'kind', 'snow_line', 't2', 'drift'], DAYS = ['cm', 'p0', 'p1', 'p5', 'p10', 'risk', 'lying', 'usual'];
const LEADS = [3, 6, 9], BLOCK = 2;

/* a run as the engine leaves it. cells: { cell: what it says at every time }, `say(v, lead)` adding the time to it */
function put(part, tag, cells = {}, more = {}) {
  const dir = path.join(PARTS[part].dir, tag), grid = GRIDS[part];
  fs.mkdirSync(path.join(dir, 'snow_chance'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ engine: 'mwuk-frost-2.0.0', run: iso(tag), created: iso(tag, 5), leads: LEADS, members: 200, sources: [], days: ['2026-12-24', '2026-12-25'], grid,
    fields: { snow_chance: LEADS, usual_snow: [3] }, began: ['ukv'], ...more }));
  fs.writeFileSync(path.join(dir, 'snow_chance', '3.bin'), zlib.gzipSync(Buffer.concat([head({ nx: 2, ny: 1 }), Buffer.from([10, 20])])));
  const idx = Object.keys(cells).map(Number).sort((a, b) => a - b);
  if (!idx.length) return;
  const at = zlib.deflateSync(u32(idx)), blocks = [];
  for (let a = 0; a < idx.length; a += BLOCK) {
    const own = idx.slice(a, a + BLOCK), out = [];
    for (const v of SERIES) for (const L of LEADS) for (const k of own) { const x = cells[k][v]; out.push(x == null ? 255 : byte(v, x + (v === 'snow_chance' ? L : 0))); }
    for (const v of DAYS) for (const d of [0, 1]) for (const k of own) { const x = (cells[k].days?.[v] ?? 0) + (v === 'usual' ? d : 0); out.push(v === 'cm' ? byte('snow_24h', x) : v === 'lying' ? byte('snow_lying', x) : x); }
    blocks.push(zlib.deflateSync(Buffer.from(out)));
  }
  let o = 0;
  const h = head({ cells: idx.length, block: BLOCK, idx_bytes: at.length, blocks: blocks.map((b) => { const p = [o, b.length]; o += b.length; return p; }), leads: LEADS, valid: LEADS.map((L) => iso(tag, L)),
    series: SERIES, days: ['2026-12-24', '2026-12-25'], day_vars: DAYS, enc, grid });
  fs.writeFileSync(path.join(dir, '_place.bin'), Buffer.concat([Buffer.from('FRP2'), h, at, ...blocks]));
}
const cell = (region, lat, lon) => { const [x, y] = cellOf(region, lat, lon); return y * GRIDS[region].nx + x; };
const LONDON = [51.5074, -0.1278], OSLO = [59.9139, 10.7522], LERWICK = [60.155, -1.145];

/* the store: two runs of the UK, one of Europe and of the air, and one from before the change (all there from the start: the list of runs is kept for half a minute) */
{
  const days = { cm: 3, p0: 90, p1: 60, p5: 20, p10: 5, risk: 2, lying: 4, usual: 8 };
  const uk = (say) => ({ snow_expected: 5, snow_chance: 40, snow_risk: 2, snow_lying: 4, lying_chance: 60, ice_chance: 0, kind: 3, snow_line: 200, t2: -1.5, drift: 10, days, ...say });
  const L = cell('uk', ...LONDON);
  put('uk', '20261224T0600Z', { [L - 1]: uk({ snow_chance: 1 }), [L]: uk(), [L + 1]: uk({ snow_chance: 2 }), [cell('uk', ...LERWICK) + GRIDS.uk.nx]: uk({ snow_chance: 70, snow_line: null }) });
  put('uk', '20261224T0000Z', { [L]: uk({ snow_chance: 11 }) });
  put('eu', '20261224T0600Z', { [cell('eu', ...OSLO)]: uk({ snow_chance: 80, t2: -9 }), [cell('eu', ...LONDON)]: uk({ snow_chance: 30 }) });
  put('air', '20261224T0000Z');
  put('air', '20261223T0600Z');
  const dir = path.join(PARTS.uk.dir, '20261222T1200Z');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ engine: 'tcm-frost-1.1.0', run: iso('20261222T1200Z'), created: iso('20261222T1200Z', 5), leads: LEADS, days: ['2026-12-22'], members: 200, sources: [] }));
  const series = LEADS.flatMap((l) => [byte('snow_expected', 2), l, 1]), day = [byte('snow_24h', 1), 30, 20, 4, 1, 1];
  fs.writeFileSync(path.join(dir, '_point.bin'), zlib.gzipSync(Buffer.concat([head({ cells: 1, leads: LEADS, valid: LEADS.map((l) => iso('20261222T1200Z', l)), days: ['2026-12-22'], enc }), u32([L]), Buffer.from(series), Buffer.from(day)])));
}

test('what an asset of the release holds', () => {
  assert.deepEqual(assetOf('frost-2026122406.tar.gz'), { part: 'uk', tag: '20261224T0600Z' });
  assert.deepEqual(assetOf('frost-eu-2026122412.tar.gz'), { part: 'eu', tag: '20261224T1200Z' });
  assert.deepEqual(assetOf('frost-air-2026122418.tar.gz'), { part: 'air', tag: '20261224T1800Z' });
  for (const n of ['frost-2026122406.tar', 'frost-de-2026122406.tar.gz', 'manifest.json', '', undefined]) assert.equal(assetOf(n), null);
});

test('old runs go, the newest never', () => {
  const now = Date.UTC(2026, 11, 24, 14), tags = ['20261224T0600Z', '20261223T1800Z', '20261223T1200Z', '20261222T1200Z'];
  assert.deepEqual(pastTime('uk', tags, now), ['20261222T1200Z']);                       // two days of the UK's
  assert.deepEqual(pastTime('eu', tags, now), ['20261223T1200Z', '20261222T1200Z']);     // one of Europe's
  assert.deepEqual(pastTime('eu', ['20261220T0000Z', '20261219T1800Z'], now), ['20261219T1800Z']);
  assert.deepEqual(pastTime('air', [], now), []);
});

test('the cell a place is in is the one the engine puts it in', () => {
  /* the same places through tools/tcm-frost/frost/config.py proj() */
  for (const [lat, lon, uk, eu] of [[...LONDON, [661, 638], [244, 459]], [53.3498, -6.2603, [454, 534], [169, 403]], [...LERWICK, [617, 158], [260, 266]], [48.8566, 2.3522, [757, 781], [272, 522]],
    [...OSLO, [948, 136], [392, 281]], [37.9838, 23.7275, null, [625, 747]], [36.8065, 10.1815, null, [387, 794]]]) {
    assert.deepEqual(cellOf('uk', lat, lon), uk, `${lat} ${lon} uk`);
    assert.deepEqual(cellOf('eu', lat, lon), eu, `${lat} ${lon} eu`);
  }
});

test("a place's forecast: the UK's map where it covers it, else Europe's; its own cell, or the nearest land", async () => {
  const p = await frostPoint(...LONDON);
  assert.deepEqual([p.region, p.tag, p.members, p.steps.length], ['uk', '20261224T0600Z', 200, 3]);
  assert.deepEqual(p.steps.map((s) => s.chance), [43, 46, 49]);
  const s = p.steps[0];
  assert.ok(Math.abs(s.acc_cm - 5) < 0.2 && Math.abs(s.lying - 4) < 0.2 && Math.abs(s.t2 + 1.5) < 0.2 && Math.abs(s.line - 200) < 10, JSON.stringify(s));
  assert.deepEqual([s.risk, s.kind, s.lying_chance, s.ice, s.drift, s.valid], [2, 3, 60, 0, 10, '2026-12-24T09:00:00.000Z']);
  assert.equal(p.days.length, 2);
  const d = p.days[1];
  assert.deepEqual([d.date, d.p0, d.p1, d.p5, d.p10, d.risk, d.riskName, d.usual], ['2026-12-25', 90, 60, 20, 5, 2, 'Moderate', 9]);
  assert.ok(Math.abs(d.cm - 3) < 0.1 && Math.abs(d.lying - 4) < 0.2);

  const n = await frostPoint(...LERWICK);                                                // its own cell is sea: the next one is land, in the second block
  assert.deepEqual([n.steps[0].chance, n.steps[0].line], [73, null]);
  const o = await frostPoint(...OSLO);
  assert.deepEqual([o.region, o.steps[0].chance], ['eu', 83]);
  assert.equal((await frostPoint(...LONDON, null, 'eu')).steps[0].chance, 33);           // Europe's own, asked for by name
  assert.equal((await frostPoint(...LONDON, '20261224T0000Z')).steps[0].chance, 14);     // a past run
  assert.equal(await frostPoint(...LONDON, '20261201T0000Z'), null);
  assert.equal(await frostPoint(55, -30), null);
});

test("the runs from before the change are read as they were", async () => {
  const p = await frostPoint(...LONDON, '20261222T1200Z');
  assert.deepEqual(p.steps.map((s) => [s.lead, s.chance, s.risk]), [[3, 3, 1], [6, 6, 1], [9, 9, 1]]);
  assert.deepEqual([p.days[0].p0, p.days[0].p1, p.days[0].p5, p.days[0].p10, p.days[0].riskName], [30, 20, 4, 1, 'Low']);
});

test('the list of runs, each with the air of its time, and the maps', async () => {
  const app = express();
  mountTcmFrost(app);
  const srv = app.listen(0, '127.0.0.1');
  await new Promise((ok) => srv.once('listening', ok));
  const get = (p) => fetch(`http://127.0.0.1:${srv.address().port}${p}`);
  try {
    const { runs } = await (await get('/api/frost/runs')).json();
    assert.deepEqual(runs.map((r) => r.tag), ['20261224T0600Z', '20261224T0000Z', '20261222T1200Z']);
    assert.deepEqual(runs.map((r) => r.air?.tag), ['20261224T0000Z', '20261224T0000Z', undefined]);   // the newest run's own air is still to come
    assert.deepEqual(runs[0].fields, { snow_chance: true, usual_snow: [3] });
    assert.deepEqual((await (await get('/api/frost/runs?region=eu')).json()).runs.map((r) => r.tag), ['20261224T0600Z']);
    const f = await get('/api/frost/frame/uk/20261224T0600Z/snow_chance/3');
    assert.equal(f.status, 200);
    assert.match(f.headers.get('cache-control'), /immutable/);
    const b = Buffer.from(await f.arrayBuffer());
    assert.deepEqual([...b.subarray(-2)], [10, 20]);
    assert.equal((await get('/api/frost/frame/uk/20261224T0600Z/snow_chance/99')).status, 404);
    for (const bad of ['de/20261224T0600Z/snow_chance/3', 'uk/2026/snow_chance/3', 'uk/20261224T0600Z/..%2Fx/3', 'constructor/20261224T0600Z/snow_chance/3']) assert.equal((await get(`/api/frost/frame/${bad}`)).status, 400, bad);
    assert.equal((await get('/api/frost/point?lat=51.5074&lon=-0.1278')).status, 200);
    assert.equal((await get('/api/frost/point?lat=55&lon=-30')).status, 404);
    assert.equal((await get('/api/frost/point?lat=x&lon=1')).status, 400);
    for (const [q, nx, ny] of [['', 1042, 970], ['?region=eu', 1020, 840]]) {
      const t = Buffer.from(await (await get(`/api/frost/terrain${q}`)).arrayBuffer()), n = t.readUInt32LE(0);
      assert.deepEqual(JSON.parse(t.subarray(4, 4 + n).toString()), { nx, ny });
      assert.equal(t.length, 4 + n + 2 * nx * ny);
    }
  } finally { srv.close(); srv.closeAllConnections?.(); }
  assert.equal((await frostRuns('eu')).length, 1);
});
