// node --test server/tcmOutlook.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createOutlook, words } from './tcmOutlook.js';
import { coarsen, drawAreas } from './outlook/shapes.js';
import { regionsIn, townNear, ukGeo } from './outlook/ukPlaces.js';
import { RISKS } from '../src/lib/stormRisk.js';

const GRID = { name: 'gb2km', x0: -230000, y0: 0, dx_m: 2000, nx: 465, ny: 625 };
const ID = 'main-20261222T1500Z', DAY = '2026-12-23', INIT = '2026-12-22T15:00:00+00:00';
const at = (hhmm) => new Date(`2026-12-22T${hhmm}:00Z`);
/** A float16 map: the value `value(easting, northing)` gives each cell (km). */
function field(value) {
  const u = new Uint16Array(GRID.nx * GRID.ny), half = (p) => { if (!(p > 0)) return 0; const e = Math.floor(Math.log2(p)); return ((e + 15) << 10) | Math.round((p / 2 ** e - 1) * 1024); };
  for (let j = 0; j < GRID.ny; j += 1) for (let i = 0; i < GRID.nx; i += 1) u[j * GRID.nx + i] = half(value(i * 2 + 1 - 230, j * 2 + 1));
  return zlib.deflateSync(Buffer.from(u.buffer));
}
const QUIET = field(() => 0);
/** `p` within `r` km of (easting, northing) in km, nothing anywhere else. */
const storms = (p, e, n, r) => field((x, y) => (Math.hypot(x - e, y - n) < r ? p : 0));

/** A published Main Run with one whole day in it, and the outlook that reads it. `day`: that day's maps by name (or its chance of
    thunderstorms alone); `frame` (hours ahead): the chance at that time. */
function world({ day = QUIET, frame = () => QUIET, chance = { km: 40, day: { thunder: { a: -0.18, b: 1.087 } } } } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'outlook-')), novaData = path.join(tmp, 'data'), dir = path.join(tmp, 'outlook');
  const rd = path.join(novaData, 'main', ID), leads = [9, 12, 15, 18, 21, 24, 27, 30].map((h) => h * 60);
  const put = (f, b) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b); };
  const publish = (hhmm) => put(path.join(rd, 'manifest.json'), JSON.stringify({
    run_id: ID, status: 'published', chance, init_utc: INIT, published_utc: at(hhmm).toISOString(), step_h: 3, grid: GRID,
    frames: leads.map((m) => ({ lead_min: m, valid: new Date(Date.parse(INIT) + m * 6e4).toISOString() })), days: [{ date: DAY, lead_min: leads, fields: ['p_thunder'] }],
  }));
  put(path.join(novaData, 'main', 'latest.json'), JSON.stringify({ run_id: ID }));
  for (const [name, b] of Object.entries(Buffer.isBuffer(day) ? { p_thunder: day } : day)) put(path.join(rd, 'days', DAY, `${name}.bin`), b);
  for (const m of leads) put(path.join(rd, 'frames', String(m), 'p_thunder.bin'), frame(m / 60));
  const file = path.join(dir, 'days', `${DAY}.json`);
  return {
    o: createOutlook({ novaData, dir, log: () => {} }), publish, dir,
    issue: () => Object.values(JSON.parse(fs.readFileSync(file, 'utf8')).issues)[0],
    old: (hhmm) => put(file, JSON.stringify({ date: DAY, issues: { 1: { date: DAY, lead_day: 1, run_id: ID, made_utc: at(hhmm).toISOString(), headline: 'from the old engine' } } })),
  };
}

test('a run is worked through once, and again when it is published again under the same name', async () => {
  const w = world();
  w.publish('15:09');
  const [a, b] = await Promise.all([w.o.check(at('15:16')), w.o.check(at('15:16'))]);      // asked twice at once: done once
  assert.equal(a.made, 1);
  assert.equal(a, b);
  assert.equal(w.issue().made_utc, at('15:16').toISOString());
  assert.equal(w.issue().headline, 'No thunderstorms expected');
  assert.equal(w.issue().doc, null);
  assert.equal((await w.o.check(at('15:18'))).skipped, 'done already');
  w.publish('15:40');                                                       // the same cycle on a new engine
  assert.equal((await w.o.check(at('15:47'))).made, 1);
  assert.equal(w.issue().made_utc, at('15:47').toISOString());
  assert.equal((await w.o.check(at('15:49'))).skipped, 'done already');
});

test('a real chance over land has its level, its words and what its graphic shows', async () => {
  const w = world({
    day: { p_thunder: storms(0.5, 450, 300, 90), p_hail: storms(0.12, 450, 300, 90), p_heavy_rain: storms(0.06, 450, 300, 90), p_tornado_env: storms(0.1, 450, 300, 90), confidence: field(() => 0.8) },
    frame: (h) => (h === 24 || h === 27 ? storms(0.3, 450, 300, 90) : QUIET),
  });
  w.publish('15:09');
  assert.equal((await w.o.check(at('15:16'))).made, 1);
  const i = w.issue(), d = i.doc;
  assert.equal(i.expected, true);
  assert.equal(i.level, 'MRGL');                                            // lightning from 40%; Low from 3%
  assert.match(i.headline, /^Marginal risk of thunderstorms: .*the Midlands/);
  assert.match(i.text, /^Thunderstorms are fairly likely, mostly in the afternoon and evening\./);       // 15:00 and 18:00
  assert.match(i.text, /The chance of lightning within 25 miles is up to 50%, highest near [A-Z]/);
  assert.ok(i.area_km2.MRGL > 15000 && i.area_km2.SLGT === 0, JSON.stringify(i.area_km2));
  /* the graphic: areas in the key's own levels, the lower one round the higher; a level for every three hours; the hazards worth showing */
  assert.deepEqual(d.areas.map((a) => a.level), ['TSTM', 'MRGL']);
  for (const [lon, lat] of d.areas.flatMap((a) => a.rings.flat())) assert.ok(lon > -5 && lon < 3 && lat > 50.5 && lat < 54.5, `${lon} ${lat}`);
  assert.deepEqual(d.stamps.map((s) => s.label), ['00', '03', '06', '09', '12', '15', '18', '21', '00']);
  assert.deepEqual(d.stamps.filter((s) => s.level).map((s) => `${s.label} ${s.level}`), ['15 MRGL', '18 MRGL']);
  assert.deepEqual(d.hazards, [{ id: 'lightning', pct: 50 }, { id: 'hail', pct: 12 }, { id: 'tornado', pct: 3 }]);     // rain under 10% is not worth a line; 3 in 10 storms there are counted
  assert.equal(d.confidence, 'high');
  assert.equal(d.until, '2026-12-24T00:00:00.000Z');
  assert.ok(d.near.name && Math.abs(d.near.lat - 52.6) < 1.2);
  assert.equal(i.graphic, null);
  const l = w.o.latest(at('15:20'));
  assert.equal(l.days[1].headline, i.headline);
  assert.deepEqual([l.from_pct, l.from_km2], [8, 500]);
  assert.equal(w.o.archive()[0].level, 'MRGL');
});

test('a small chance over enough ground is a Low risk; less is one line and no graphic', async () => {
  const low = world({ day: storms(0.1, 450, 300, 90) }), none = world({ day: storms(0.06, 450, 300, 90) });
  for (const w of [low, none]) { w.publish('15:09'); await w.o.check(at('15:16')); }
  assert.equal(low.issue().level, 'TSTM');
  assert.match(low.issue().text, /^An isolated thunderstorm is possible/);
  assert.match(low.issue().text, /Most places will stay free of thunder\.$/);
  assert.equal(none.issue().expected, false);
  assert.equal(none.issue().doc, null);
  assert.match(none.issue().text, /^Thunderstorms are unlikely\. The chance of lightning within 25 miles is up to 6%, highest near /);
});

test('a run from before its day maps were the chance for the whole day makes no outlook', async () => {
  const w = world({ day: storms(0.35, 450, 300, 90), chance: null });
  w.publish('15:09');
  assert.match((await w.o.check(at('15:16'))).skipped, /whole day/);
  assert.equal(w.o.latest(at('15:16')).waiting_for_model, true);
  assert.equal(fs.existsSync(path.join(w.dir, 'days')), false);
});

test('an outlook of the old kind is made again in the new one while its day is still to come, and stays as it is afterwards', async () => {
  const w = world();
  w.old('15:16');
  w.publish('15:09');
  assert.equal((await w.o.check(at('15:47'))).made, 1);
  assert.equal(w.issue().v, 2);
  const v = world();
  v.old('15:16');
  v.publish('15:09');
  await v.o.check(new Date('2026-12-24T09:00:00Z'));
  assert.equal(v.issue().headline, 'from the old engine');
});

test('a certain day is never said to be certain', () => {
  const a = { expected: true, level: 6, peak_pct: 99, near: { name: 'Leeds' }, top: { lightning: 0.99, severe: 0.6 }, names: ['northern England'], lower: [], timing: null };
  assert.match(words(a).text, /within 25 miles is more than 95%, highest near Leeds\.$/);
  assert.equal(words(a).headline, 'High risk of thunderstorms: northern England');
});

/* ── the areas ── */
const G = ukGeo(GRID), KM = (c, r) => [G.x0 + (c + 0.5) * G.cell, G.y0 + (r + 0.5) * G.cell];
const riskMap = (f) => { const a = new Float32Array(G.nx * G.ny); for (let r = 0; r < G.ny; r += 1) for (let c = 0; c < G.nx; c += 1) a[r * G.nx + c] = f(...KM(c, r)); return a; };
const disc = (e, n, r, v) => (x, y) => (Math.hypot(x - e, y - n) < r ? v : 0);

test('areas are broad and rounded, whatever the map under them looks like', () => {
  /* a ragged star with a long spike, two spots close together, and one cell on its own */
  const star = (x, y) => { const a = Math.atan2(y - 300, x - 420), d = Math.hypot(x - 420, y - 300); return d < 45 + 35 * Math.sign(Math.sin(9 * a)) || (Math.abs(y - 300) < 4 && x > 420 && x < 560) ? 1.5 : 0; };
  const { areas } = drawAreas(riskMap((x, y) => Math.max(star(x, y), disc(380, 640, 24, 1.2)(x, y), disc(440, 640, 24, 1.2)(x, y), disc(330, 900, 4, 3.4)(x, y))), G);
  assert.equal(areas.length, 2, 'the two spots are one area, and the lone cell is none');
  for (const a of areas) {
    assert.equal(a.level, 1);
    assert.equal(a.rings.length, 1);
    /* no bend tighter than a circle of 15 km radius */
    const p = a.rings[0], n = p.length;
    for (let i = 0; i < n; i += 1) {
      const [x0, y0] = p[(i + n - 1) % n], [x1, y1] = p[i], [x2, y2] = p[(i + 1) % n], long = (Math.hypot(x1 - x0, y1 - y0) + Math.hypot(x2 - x1, y2 - y1)) / 2;
      const t = Math.abs(Math.atan2((x1 - x0) * (y2 - y1) - (y1 - y0) * (x2 - x1), (x1 - x0) * (x2 - x1) + (y1 - y0) * (y2 - y1)));
      assert.ok(long / t > 15, `a bend of ${(long / t).toFixed(0)} km at ${p[i].map(Math.round)}`);
    }
  }
});

test('a higher level always lies inside the lower one', () => {
  const { shape } = drawAreas(riskMap((x, y) => Math.max(disc(420, 300, 60, 1.5)(x, y), disc(470, 300, 20, 3.5)(x, y))), G);
  assert.ok(shape[3] && shape[2] && shape[1] && !shape[4]);
  for (let i = 0; i < shape[1].length; i += 1) for (let q = 2; q <= 3; q += 1) if (shape[q][i]) assert.ok(shape[q - 1][i], `level ${q} outside level ${q - 1}`);
});

test('a map is averaged onto the graphic\'s grid with room beyond its edges', () => {
  const f = new Float32Array(GRID.nx * GRID.ny).fill(0.5);
  f[0] = NaN;
  const c = coarsen(f, GRID.nx, G);
  assert.equal(c.length, G.nx * G.ny);
  assert.ok(c.every((v) => v === 0.5));
  assert.equal(G.nx, Math.floor(GRID.nx / G.k) + 2 * G.pad);
});

test('places are called by their own names', () => {
  const mask = (f) => { const m = new Uint8Array(G.nx * G.ny); for (let r = 0; r < G.ny; r += 1) for (let c = 0; c < G.nx; c += 1) if (G.land[r * G.nx + c] && f(...KM(c, r))) m[r * G.nx + c] = 1; return m; };
  const by = riskMap((x, y) => 1 / (1 + Math.hypot(x - 300, y - 800)));
  assert.deepEqual(regionsIn(G, mask((x, y) => y > 700 && x > 100), by).words, ['Scotland']);
  assert.deepEqual(regionsIn(G, mask((x, y) => x > 400 && x < 480 && y > 100 && y < 230), by).words, ['central southern England']);
  assert.deepEqual(regionsIn(G, mask((x, y) => x > 150 && y > 30 && y < 230), by).words.includes('southern England'), true);
  assert.deepEqual(regionsIn(G, mask(() => true), by).words, ['much of the UK and Ireland']);
  assert.equal(townNear(450, 300).name, 'Leicester');
  assert.equal(townNear(-900, 300), null);
  assert.equal(RISKS.length, 6);
});
