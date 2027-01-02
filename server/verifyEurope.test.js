// node --test server/verifyEurope.test.js
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import { RISKS } from '../src/lib/stormRisk.js';
import { fromETRS, toETRS } from '../src/lib/stormArea.js';
import { HEAD, LAT, LON, columns, degrees, headOf, number } from '../src/components/verification/dayStrikes.js';
import { DRAWN, createEuropeVerifier, pack, thin, unpack } from './tcmArchive/verifyEurope.js';

const HOUR = 3600e3, NX = 60, N = NX * NX, all = (v) => new Array(N).fill(v);
const DATE = '2026-12-26', at = (h, min = 0) => Date.parse(`${DATE}T00:00:00Z`) + h * HOUR + min * 60e3;
const made = [], folder = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-eu-')); made.push(d); return d; };
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

function half(p) {
  if (p <= 0) return 0;
  const ex = Math.floor(Math.log2(p));
  return ((ex + 15) << 10) | Math.min(1023, Math.round((p / 2 ** ex - 1) * 1024));
}
/* 600 km of sea and coast south of Crete, 34 N running through its middle */
const [X, Y] = toETRS(34, 24).map((v) => Math.round(v / 1e4) * 1e4);
const GRID = { crs: 'EPSG:3035', x0: X - 300000, y0: Y - 300000, dx_m: 10000, nx: NX, ny: NX };
const latOf = (i) => fromETRS(GRID.x0 + ((i % NX) + 0.5) * 1e4, GRID.y0 + (Math.floor(i / NX) + 0.5) * 1e4)[0];
const NORTH = all(0).filter((_, i) => latOf(i) >= 34).length * 100;                    // km² of it that are Europe's

/** A kept run's folder. */
function keep(root, { init = '2026-12-25T21:00:00+00:00', files = { p_thunder: all(0.5), p_severe: all(0), p_lightning: all(0.2) }, chance = { km: 40, day: {} }, product = 'europe', grid = GRID, date = DATE } = {}) {
  const id = `${product}-${init.replace(/[-:]/g, '').slice(0, 13)}Z`, dir = path.join(root, product, id);
  for (const [f, v] of Object.entries(files)) {
    fs.mkdirSync(path.join(dir, 'days', date), { recursive: true });
    fs.writeFileSync(path.join(dir, 'days', date, `${f}.bin`), zlib.deflateSync(Buffer.from(Uint16Array.from(v, half).buffer)));
  }
  const day = { date, complete: true, fields: Object.keys(files), stats: {} };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ run_id: id, product, status: 'published', init_utc: init, init_local: init, engine_version: 'x', grid, chance, frames: [], days: [day] }));
  return { run_id: id, init_utc: init, init_local: init, days: [{ date, complete: true, has_lightning: true }] };
}
/* the lightning archive: a strike over Brazil every hour (somebody was listening), and the day's own */
const SILENT = new Set();
const archive = (strikes, { silent = SILENT, asked = [] } = {}) => ({
  asked,
  availableDays: () => [DATE],
  collect(from, to, region, net) {
    asked.push([new Date(from).toISOString().slice(11, 13), region, net]);
    const h = Math.round((from - at(0)) / HOUR), s = silent.has(h) ? [] : [[from + 1, -10, -50, 0], ...strikes.filter((k) => k[0] >= from && k[0] < to)];
    return { strikes: s.flat(), total: s.length };
  },
});
const bounds = (d) => [Date.parse(`${d}T00:00:00Z`), Date.parse(`${d}T00:00:00Z`) + 24 * HOUR];
function verifier(root, runs, lightning) {
  const before = runs.find((r) => Date.parse(r.init_utc) <= at(0)) || runs[runs.length - 1];
  return createEuropeVerifier({
    root, lightning, rest: 0, londonDayBounds: bounds, archivedRuns: () => runs,
    dayAheadRun: () => ({ run: before, same_day: Date.parse(before.init_utc) > at(0) }),
  });
}
const STRIKES = [[at(2), 35.2, 24, 0], [at(9), 35.3, 24.5, 0], [at(9, 30), 35.3, 24.52, 1], [at(20), 33.8, 24, 0], [at(21), 20, 24, 0]];   // three in Europe, one just south of it, one in the Sahara

test('a day of Europe is checked north of 34 N by the levels its map showed, once', async () => {
  const root = folder(), p = all(0).map((_, i) => (i % NX < 30 ? 0.5 : 0.05));                       // the western half: Marginal, the rest Low
  const lightning = archive(STRIKES), runs = [keep(root, { files: { p_thunder: p, p_severe: all(0) } })], v = verifier(root, runs, lightning);
  assert.deepEqual(await v.list(), [{ date: DATE, pending: true }]);
  const r = await v.day(DATE, null, 60e3);
  assert.equal(r.area, 'europe');
  assert.deepEqual([r.strikes.total, r.strikes.on_grid, r.strikes.gap_h, r.strikes.data, r.strikes.from_utc, r.strikes.net], [3, 3, 0, true, null, 'all']);
  assert.deepEqual(r.levels.map((l) => l.key), RISKS.map((l) => l.key));
  assert.ok(Math.abs(r.levels[0].area_km2 - NORTH) <= 300, `${r.levels[0].area_km2} against ${NORTH}`);
  assert.ok(r.levels[1].area_km2 > 0.4 * NORTH && r.levels[1].area_km2 < 0.6 * NORTH);
  assert.deepEqual(r.levels.map((l) => l.strikes), [3, r.levels[1].strikes, 0, 0, 0, 0]);
  assert.equal(r.peak.level, 'MRGL');
  assert.deepEqual([r.near_km, r.same_day, r.default_run, r.choices.length, r.final], [40, false, runs[0].run_id, 1, true]);
  assert.equal(lightning.asked.length, 24);
  assert.ok(lightning.asked.every(([, region, net]) => region === 'world' && net === 'all'));
  /* kept: not worked out again, not even after a restart */
  const again = verifier(root, runs, lightning);
  await again.warm();
  const { same_day: _, ...kept } = (await again.list())[0];
  assert.deepEqual(kept, JSON.parse(fs.readFileSync(path.join(root, 'verify', `${DATE}__${runs[0].run_id}.json`), 'utf8')));
  assert.equal(lightning.asked.length, 24);
  /* what is drawn: Europe's own, not the one south of it */
  const { buf, settled } = await again.strikes(DATE), h = headOf(buf);
  assert.ok(settled);
  assert.deepEqual([h.n, h.of], [3, 3]);
  const s = columns(Uint8Array.from(zlib.inflateSync(buf.subarray(4 * HEAD))).buffer, h.n);
  assert.deepEqual(Array.from(s.t, (t) => t / HOUR), [2, 9, 9.5]);
  assert.ok(Math.abs(degrees(s.la[1], LAT) - 35.3) < 1e-3 && Math.abs(degrees(s.lo[1], LON) - 24.5) < 2e-3);
  assert.equal(await again.strikes('2026-12-25'), null);
});

test('lightning just south of Europe still comes near it', async () => {
  const lit = async (strikes) => { const root = folder(); return (await verifier(root, [keep(root)], archive(strikes)).day(DATE, null, 60e3)); };
  const south = await lit([[at(20), 33.95, 24, 0]]), none = await lit([]);
  assert.deepEqual([south.strikes.total, south.strikes.on_grid], [0, 0]);
  assert.ok(south.levels[1].lit_frac > 0.005);
  assert.equal(none.levels[1].lit_frac, 0);
  assert.equal(none.strikes.data, true);                                               // it was listened for, and none came
});

test('a run made on the day answers only for what came after it, from the same strikes', async () => {
  const root = folder(), lightning = archive(STRIKES), runs = [keep(root, { init: '2026-12-26T09:10:00+00:00' }), keep(root)], v = verifier(root, runs, lightning);
  assert.equal((await v.day(DATE, null, 60e3)).strikes.total, 3);
  const r = await v.day(DATE, runs[0].run_id, 60e3);
  assert.deepEqual([r.strikes.total, r.same_day, r.default_run], [1, true, runs[1].run_id]);
  assert.equal(r.strikes.from_utc, '2026-12-26T09:10:00.000Z');
  assert.equal(lightning.asked.length, 24);
});

test('the first runs are read against the levels of their own, within 10 km', async () => {
  const root = folder(), r = await verifier(root, [keep(root, { chance: null, files: { p_lightning: all(0.35) } })], archive(STRIKES)).day(DATE, null, 60e3);
  assert.deepEqual([r.risk, r.near_km, r.field, r.peak.level], [false, 10, 'p_lightning', 'ENH']);
  assert.deepEqual(r.levels.map((l) => l.strikes), [3, 3, 3, 3, 0, 0]);
});

test('hours nobody listened are counted, and a day without any record says so', async () => {
  const some = folder(), r = await verifier(some, [keep(some)], archive(STRIKES, { silent: new Set([5, 9]) })).day(DATE, null, 60e3);
  assert.deepEqual([r.strikes.total, r.strikes.gap_h, r.strikes.data, r.final], [1, 2, true, false]);       // not final yet: they may still come from the cloud's copy
  assert.equal(fs.readdirSync(path.join(some, 'verify')).filter((f) => f.endsWith('.json')).length, 0);
  const none = folder(), x = await verifier(none, [keep(none)], archive([], { silent: new Set(Array.from({ length: 24 }, (_, h) => h)) })).day(DATE, null, 60e3);
  assert.deepEqual([x.strikes.data, x.strikes.gap_h], [false, 24]);
});

test('a day that cannot be checked is left out and holds nothing up', async () => {
  const root = folder(), run = keep(root, { files: { p_severe: all(0) } }), v = verifier(root, [run], archive([])), said = console.warn;
  console.warn = () => {};
  try { assert.equal(await v.day(DATE, null, 60e3), null); await v.warm(); } finally { console.warn = said; }
  assert.deepEqual(await v.list(), []);
});

test('a long wait is not waited for', async () => {
  const root = folder(), v = verifier(root, [keep(root)], archive(STRIKES)), r = await v.day(DATE, null, 0);
  assert.deepEqual([r.pending, r.date, r.choices.length], [true, DATE, 1]);
  assert.equal((await v.day(DATE, null, 60e3)).strikes.total, 3);
});

test('strikes are packed without loss, and thinned without losing a place', () => {
  const n = 60000, t = new Uint32Array(n), la = new Uint16Array(n), lo = new Uint16Array(n);
  for (let i = 0; i < n; i += 1) {
    const far = i % 1000 === 0;                                                        // one in a thousand by itself, somewhere else each time
    t[i] = i * 1400; la[i] = number(far ? 45 + (i / 1000) * 0.4 : 36 + ((i * 7919) % 1000) / 1000, LAT); lo[i] = number(far ? -20 + (i / 1000) : 20 + ((i * 104729) % 2000) / 1000, LON);
  }
  const file = path.join(folder(), 'x.bin'), s = { t, la, lo };
  fs.writeFileSync(file, pack(s, { of: 70000, gap: 3, settled: true }));
  assert.deepEqual(unpack(file), { ...s, gap: 3, settled: true });
  assert.equal(headOf(fs.readFileSync(file)).of, 70000);
  fs.writeFileSync(file, 'nothing of ours, but long enough');
  assert.equal(unpack(file), null);
  for (const most of Object.values(DRAWN)) {
    const k = thin(s, most);
    assert.ok(k.t.length <= most && k.t.length > most / 2, `${k.t.length} of ${most}`);
    assert.ok(k.t.every((v, i) => !i || v > k.t[i - 1]));
    assert.equal(k.la.filter((v) => v >= number(45, LAT)).length, 60);
  }
  assert.equal(thin(s, n), s);
});

test('the routes: the UK as ever, Europe by asking for it', async () => {
  const root = folder(), uk = { crs: 'EPSG:27700', x0: 300000, y0: 200000, dx_m: 2000, nx: NX, ny: NX };
  keep(root); keep(root, { init: '2026-12-26T03:00:00+00:00' }); keep(root, { product: 'main', grid: uk }); keep(root, { product: 'main', grid: uk, date: '2026-12-24', init: '2026-12-23T21:00:00+00:00' });
  process.env.TCM_ARCHIVE = root;
  const { mountTcmArchive, dayAheadRun } = await import('./tcmArchive/index.js');
  const app = express(), said = console.error;
  mountTcmArchive(app, { lightning: archive([...STRIKES, [at(11), 51.95, -3.2, 0]]), schedule: false });
  const server = app.listen(0), url = `http://127.0.0.1:${server.address().port}/api/tcm-archive/verification`, get = async (q) => { const r = await fetch(url + q); return { status: r.status, j: r.ok && /json/.test(r.headers.get('content-type')) ? await r.json() : null, r }; };
  console.error = () => {};
  try {
    for (let k = 0; k < 100 && !dayAheadRun(DATE, 'europe'); k += 1) await new Promise((ok) => { setTimeout(ok, 30); });
    assert.equal(dayAheadRun(DATE).run.run_id, 'main-20261225T2100Z');
    assert.equal(dayAheadRun(DATE, 'europe').run.run_id, 'europe-20261225T2100Z');
    assert.equal(dayAheadRun('2026-12-24', 'europe'), null);
    const day = await get(`/${DATE}`);
    assert.deepEqual([day.j.area, day.j.run.run_id, day.j.strikes.on_grid], [undefined, 'main-20261225T2100Z', 1]);
    let eu;
    for (let k = 0; k < 20 && !eu?.j.levels; k += 1) eu = await get(`/${DATE}?area=europe`);
    assert.deepEqual([eu.j.area, eu.j.run.run_id, eu.j.strikes.total, eu.j.choices.length], ['europe', 'europe-20261225T2100Z', 4, 2]);     // the Met Office's and Blitzortung's over the UK too
    assert.deepEqual((await get('?area=europe')).j.days.map((d) => d.date), [DATE]);                     // no day from before Europe's maps
    assert.ok((await get('')).j.days.every((d) => !d.area));
    const s = await get(`/${DATE}/strikes?area=europe&size=small`);
    assert.deepEqual([s.status, s.r.headers.get('content-type')], [200, 'application/octet-stream']);
    assert.deepEqual([(await get(`/${DATE}/strikes`)).status, (await get('/2026-12-24?area=europe')).status, (await get('/soon?area=europe')).status, (await get('/2999-01-01?area=europe')).status], [404, 404, 400, 404]);
  } finally { console.error = said; server.close(); server.closeAllConnections?.(); }
});
