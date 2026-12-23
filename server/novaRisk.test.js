// node --test server/novaRisk.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { RISKS, fromByte, levelOfChances, levelOfRisk, ofLightning, ofSevere, riskMap, riskOf, toByte } from '../src/lib/stormRisk.js';
import { riskFrom, riskMapOf, withRisk } from './novaRisk.js';
import { createVerifier, wayOf } from './tcmArchive/verify.js';

const name = (p, s = 0) => levelOfChances(p, s)?.key || null;
/* a half float of p (0-1) */
function half(p) {
  if (p !== p) return 0x7e00;
  if (p <= 0) return 0;
  const ex = Math.floor(Math.log2(p));
  return ex < -14 ? Math.round(p * 2 ** 24) : ((ex + 15) << 10) | Math.min(1023, Math.round((p / 2 ** ex - 1) * 1024));
}
const field = (values) => zlib.deflateSync(Buffer.from(Uint16Array.from(values, half).buffer));
function folder(files) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'risk-'));
  for (const [f, v] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, `${f}.bin`), field(v)); }
  return d;
}

test('a level starts where the key says, and lightning alone never makes more than Slight', () => {
  assert.deepEqual([0, 2, 3, 39, 40, 79, 80, 100].map((p) => name(p)), [null, null, 'TSTM', 'TSTM', 'MRGL', 'MRGL', 'SLGT', 'SLGT']);
  assert.deepEqual([1, 2, 4, 5, 14, 15, 29, 30, 44, 45, 59, 60, 95].map((s) => name(10, s)), ['TSTM', 'TSTM', 'TSTM', 'MRGL', 'MRGL', 'SLGT', 'SLGT', 'ENH', 'ENH', 'MDT', 'MDT', 'HIGH', 'HIGH']);
  assert.equal(name(97, 8), 'SLGT');                    // the higher of the two counts
  assert.equal(name(5, 33), 'ENH');
});

test('it only rises with the chances, evenly between the levels, and stays off the map where the run says nothing', () => {
  for (const f of [ofLightning, ofSevere]) {
    let last = -1;
    for (let p = 0; p <= 1.00001; p += 0.001) { const r = f(Math.min(1, p)); assert.ok(r >= last - 1e-9, `${p}`); last = r; }
    assert.ok(Number.isNaN(f(NaN)));
  }
  assert.ok(Math.abs(ofSevere(0.05) - 2) < 1e-9 && Math.abs(ofSevere(0.3) - 4) < 1e-9 && Math.abs(ofLightning(0.8) - 3) < 1e-9);
  assert.equal(levelOfRisk(0.999), null);
  assert.equal(levelOfRisk(6.9).key, 'HIGH');
  assert.deepEqual(Array.from(riskMap([0.4, NaN, 0], [0, 0, 0.6])).map((v) => (v === v ? Math.round(v * 100) / 100 : 'none')), [2, 'none', 6]);
  for (let q = 1; q <= RISKS.length; q += 1) assert.equal(levelOfRisk(fromByte(toByte(q))).key, RISKS[q - 1].key);      // a level's start survives the byte
  assert.equal(toByte(NaN), 255);
  assert.ok(Number.isNaN(fromByte(255)));
});

test('a stored run gives its map of the levels, cell by cell as the rule has it', () => {
  const p = [0, 0.02, 0.031, 0.41, 0.81, 0.97, NaN, 0.35, 0.1], s = [0, 0, 0, 0.01, 0.02, 0.62, 0.5, 0.31, NaN];
  const d = folder({ p_thunder: p, p_severe: s });
  const r = riskFrom(d);
  assert.deepEqual(Array.from(r.bytes).map((b) => (b === 255 ? 'none' : Math.floor(b / 36))), [0, 0, 1, 2, 3, 6, 'none', 4, 1]);
  assert.deepEqual(r.cells, [6, 4, 3, 2, 1, 1]);
  p.forEach((v, i) => { if (v === v) assert.ok(Math.abs(fromByte(r.bytes[i]) - riskOf(v, s[i] === s[i] ? s[i] : 0)) < 0.03, `cell ${i}`); });
  const sent = riskMapOf('run|1', d);
  assert.deepEqual(Uint8Array.from(zlib.inflateSync(sent.buf)), r.bytes);
  assert.equal(riskMapOf('run|1', d), sent);                                     // kept
  assert.equal(riskFrom(folder({ cape: [1] })), null);
});

test('severe chances of the hour stand beside the lightning of the quarter hour', () => {
  const quarter = folder({ p_thunder: [0.1, 0.1] }), hour = folder({ p_severe: [0, 0.2] });
  assert.deepEqual(riskFrom(quarter, hour).cells, [2, 1, 1, 0, 0, 0]);
});

test('a manifest says what there is, how high it goes, and which level names a day', () => {
  const n = 60 * 60, day = new Array(n).fill(0.05);
  for (let i = 0; i < 400; i += 1) day[i] = 0.5;                                  // 1,600 km²: enough to name the day
  for (let i = 0; i < 20; i += 1) day[i] = 0.9;                                   // 80 km²: not enough
  const d = folder({ 'days/2026-12-24/p_thunder': day, 'days/2026-12-24/p_severe': new Array(n).fill(0) });
  const m = {
    run_id: 'main-1', product: 'main', published_utc: 'x', grid: { dx_m: 2000, nx: 60, ny: 60 }, fields: { p_thunder: 'float16', p_severe: 'float16' },
    frames: [{ lead_min: 0, stats: { p_thunder: { max: 0.9 }, p_severe: { max: 0.3 } } }, { lead_min: 180 }],
    days: [{ date: '2026-12-24', fields: ['p_thunder', 'p_severe'], stats: { p_thunder: { max: 0.9 }, p_severe: { max: 0 } } }, { date: '2026-12-25', fields: [] }],
  };
  const w = withRisk(m, d);
  assert.equal(Object.keys(w.fields)[0], 'risk');
  assert.equal(w.frames[0].stats.risk.max, 4);
  assert.equal(w.frames[1].stats, undefined);
  assert.equal(w.days[0].level, 2);
  assert.ok(w.days[0].stats.risk.max > 3 && w.days[0].stats.risk.max < 3.5);
  assert.deepEqual(w.days[1].fields, []);
  assert.equal(m.fields.risk, undefined);                                         // the stored manifest is not touched
  assert.equal(withRisk(w, d), w);
  const bare = { fields: { cape: 'float16' } };
  assert.equal(withRisk(bare), bare);
});

/* a kept run of one day, its strikes, and the check of it */
function checked({ files, chance, init, strikes, stats = {} }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-')), run = `main-${init.replace(/[-:]/g, '').slice(0, 13)}Z`, date = '2026-12-20', asked = [];
  const grid = { crs: 'EPSG:27700', x0: 300000, y0: 200000, dx_m: 2000, nx: 60, ny: 60 };
  for (const [f, v] of Object.entries(files)) { const at = path.join(root, 'main', run, 'days', date, `${f}.bin`); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, field(v)); }
  const m = { run_id: run, init_utc: init, engine_version: 'x', grid, chance, days: [{ date, fields: Object.keys(files), stats }] };
  const day = { date, complete: true, has_lightning: true };
  const v = createVerifier({
    root, archivedManifest: () => m, archivedRuns: () => [{ run_id: run, init_utc: init, days: [day] }], dayAheadRun: () => ({ run: { run_id: run, init_utc: init, days: [day] }, same_day: false }),
    londonDayBounds: (d) => [Date.parse(`${d}T00:00:00Z`), Date.parse(`${d}T00:00:00Z`) + 86400e3],
    lightning: { availableDays: () => [date], collect: (from, to, region, net) => { asked.push([new Date(from).toISOString(), net]); const s = strikes.filter((k) => k[0] >= from && k[0] < to); return { strikes: s.flat(), total: s.length }; } },
  });
  return { r: v.day(date), asked, cached: () => v.day(date) };
}

test("a day is checked by the levels its map showed, and only against lightning still to come", () => {
  const at = (h) => Date.parse(`2026-12-20T${String(h).padStart(2, '0')}:00:00Z`), n = 60 * 60;
  const p = new Array(n).fill(0), s = new Array(n).fill(0);
  for (let j = 0; j < 60; j += 1) for (let i = 0; i < 30; i += 1) p[j * 60 + i] = 0.5;       // the western half: Marginal
  for (let j = 20; j < 40; j += 1) for (let i = 0; i < 20; i += 1) s[j * 60 + i] = 0.32;     // 400 cells, 1,600 km²: Enhanced
  const strikes = [[at(1), 51.95, -3.2, 0], [at(9), 51.95, -3.2, 0], [at(10), 52.2, -3.0, 1], [at(11), 51.95, -2.0, 0]];     // two in the west and one in the east after eight
  const { r, asked } = checked({ files: { p_thunder: p, p_severe: s }, chance: { km: 40, day: {} }, init: '2026-12-20T08:00:00Z', strikes, stats: { p_thunder: { max: 0.5 } } });
  assert.deepEqual(asked[0], ['2026-12-20T08:00:00.000Z', 'all']);
  assert.equal(r.strikes.from_utc, '2026-12-20T08:00:00.000Z');
  assert.equal(r.strikes.on_grid, 3);
  assert.deepEqual(r.levels.map((l) => l.key), RISKS.map((l) => l.key));
  assert.deepEqual(r.levels.map((l) => l.area_km2), [7200, 7200, 1600, 1600, 0, 0]);
  assert.deepEqual(r.levels.slice(0, 2).map((l) => l.strikes), [2, 2]);
  assert.equal(r.peak.level, 'ENH');
  assert.equal(r.near_km, 40);

  const old = checked({ files: { p_lightning: p }, chance: undefined, init: '2026-12-19T21:00:00Z', strikes, stats: { p_lightning: { max: 0.5 } } });
  assert.deepEqual(old.asked[0], ['2026-12-20T00:00:00.000Z', 'mo']);
  assert.equal(old.r.strikes.from_utc, null);
  assert.deepEqual(old.r.levels.map((l) => l.area_km2), [7200, 7200, 7200, 7200, 7200, 0]);      // an older run's own steps: 2, 5, 15, 30, 45, 60%
  assert.equal(old.r.peak.level, 'MDT');
  assert.equal(wayOf({}).km, 10);
});
