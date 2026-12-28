/* Europe's storm map looked at by its areas: Europe with the Atlantic, and North Africa (src/lib/novaAreas.js and what the server adds). */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { AREAS, fromETRS, inUkIreland, projectionOf } from '../src/lib/stormArea.js';
import { laidIn, twinOf } from '../src/lib/novaAround.js';
import { NET_STEP, netOf, pixels, ready } from '../src/lib/outlookPaint.js';
import { EUROPE_PART, LOWEST, areasOf, cellsOf, inArea, partOf, reachesArea, within } from '../src/lib/novaAreas.js';
import { PER_LEVEL, riskOf } from '../src/lib/stormRisk.js';
import { ofPages } from '../src/lib/novaRuns.js';
import { joined, stepOf } from './novaHours.js';
import { levelsOf, withLevels } from './novaLevels.js';
import { pack, wholeDays } from './novaDay.js';
import { withRisk } from './novaRisk.js';
import { decodeField } from './tcmArchive/grid.js';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const WIDE = { name: 'wide10km', crs: 'EPSG:3035', x0: 700000, y0: -900000, dx_m: 10000, nx: 680, ny: 670, cell_area_km2: 100 };
/* the one since 26 December 2026, which holds that one from its column 240 and row 24 on */
const STORM = { name: 'storm10km', crs: 'EPSG:3035', x0: -1700000, y0: -1140000, dx_m: 10000, nx: 1172, ny: 756, cell_area_km2: 100 };
/* a small map across the line between the two: 60 cells from Tunisia to the middle of Italy */
const SMALL = { name: 'small', crs: 'EPSG:3035', x0: 4300000, y0: 1000000, dx_m: 50000, nx: 3, ny: 20, cell_area_km2: 2500 };
const latOf = (g, i) => fromETRS(g.x0 + ((i % g.nx) + 0.5) * g.dx_m, g.y0 + (Math.floor(i / g.nx) + 0.5) * g.dx_m)[0];

test('the areas have the limits the engine has, and the same lowest fields', () => {
  const py = read('tools/tcm-nova/nova/europe/areas.py'), of = (name, k) => Number(new RegExp(`${name} = \\{[^}]*'${k}': (-?[\\d.]+)`).exec(py)[1]);
  const e = AREAS.europe.holds, a = AREAS.nafrica.holds, [s, n, w, x] = [of('EUROPE', 'south'), of('NAFRICA', 'north'), of('NAFRICA', 'west'), of('NAFRICA', 'east')];
  assert.deepEqual([e(s, 0), e(s - 0.01, 0), e(75, -44), a(n, 0), a(n + 0.01, 0), a(20, w), a(20, w - 0.01), a(20, x), a(20, x + 0.01)], [true, false, true, true, false, true, false, true, false]);
  assert.deepEqual([...LOWEST].sort(), [.../LOWEST = \{([^}]+)\}/.exec(py)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]).sort());
  assert.deepEqual([...LOWEST].sort(), [.../europe: \[([^\]]+)\] \};/.exec(read('src/lib/stormLayers.js'))[1].matchAll(/'(\w+)'/g)].map((m) => m[1]).sort());
});

test('the UK and Ireland end at the sea', () => {
  const ours = { London: [51.5, -0.12], Dover: [51.13, 1.31], Lowestoft: [52.48, 1.75], Ramsgate: [51.33, 1.41], Ventnor: [50.59, -1.2], Scilly: [49.91, -6.31], Lizard: [49.97, -5.2],
    Valentia: [51.93, -10.3], Unst: [60.75, -0.9], Belfast: [54.6, -5.93], Douglas: [54.15, -4.48], 'St Helier': [49.18, -2.1], 'St Peter Port': [49.45, -2.54] };
  const theirs = { Calais: [50.95, 1.85], 'Cap Gris-Nez': [50.87, 1.58], Boulogne: [50.73, 1.61], Dieppe: [49.92, 1.08], Cherbourg: [49.64, -1.62], Ostend: [51.23, 2.92], Brest: [48.4, -4.5],
    Oslo: [59.9, 10.7], Torshavn: [62, -6.8], Reykjavik: [64.1, -21.9] };
  for (const [name, p] of Object.entries(ours)) assert.equal(inUkIreland(...p), true, name);
  for (const [name, p] of Object.entries(theirs)) assert.equal(inUkIreland(...p), false, name);
});

for (const G of [WIDE, STORM]) test(`every cell of the map is where it belongs: ${G.name}`, () => {
  const c = cellsOf(G);
  assert.deepEqual(c.names, ['europe', 'nafrica']);
  let wrong = 0, both = 0;
  for (let i = 0; i < c.bits.length; i += 7) {
    const [lat, lon] = fromETRS(G.x0 + ((i % G.nx) + 0.5) * G.dx_m, G.y0 + (Math.floor(i / G.nx) + 0.5) * G.dx_m);
    const want = (AREAS.europe.holds(lat, lon) ? 1 : 0) + (AREAS.nafrica.holds(lat, lon) ? 2 : 0);
    if (want === 3) both += 1;
    if (want !== c.bits[i]) { wrong += 1; assert.ok(Math.min(Math.abs(lat - 34), Math.abs(lat - 37.6), Math.abs(lon + 26), Math.abs(lon - 40)) < 0.01, `${lat} ${lon}`); }
  }
  assert.ok(wrong < 5 && both > 1000, `${wrong} ${both}`);
  assert.equal(cellsOf(G), c);                                                       // kept
  assert.deepEqual(areasOf({ crs: 'EPSG:27700' }), []);
  assert.equal(cellsOf({ crs: 'EPSG:27700' }), null);
  assert.equal(within({ crs: 'EPSG:27700' }, 'uk'), null);
  const f = within(G, 'nafrica'), at = (row, column) => f((row + (WIDE.y0 - G.y0) / G.dx_m) * G.nx + column + (WIDE.x0 - G.x0) / G.dx_m);
  assert.ok(at(300, 0) === 0 && at(100, 340) === 1 && at(600, 340) === 0);           // the open Atlantic, the Sahara, Norway
});

test('the map is shown as far as its lightning is, and fades out beyond', () => {
  const py = read('tools/tcm-nova/nova/europe/areas.py'), of = (k) => Number(new RegExp(`BOX = \\{[^}]*'${k}': (-?[\\d.]+)`).exec(py)[1]), [s, n, w, e] = ['south', 'north', 'west', 'east'].map(of);
  const { past, box } = AREAS.europe.past && { past: AREAS.europe.past, box: AREAS.all.box }, rim = Number(/RIM_KM, AIR_KM = ([\d.]+),/.exec(py)[1]);
  assert.deepEqual(box, [[s, w], [n, e]]);
  for (const [la, lo] of [[28, -40], [13, -46], [75, 62], [75, -46], [13, 62], [50, 0]]) assert.ok(past(la, lo) <= 0, `${la} ${lo}`);
  for (const [la, lo] of [[s - rim / 111.2, 10], [n + rim / 111.2, 10], [0, w - rim / 111.2], [0, e + rim / 111.2]]) assert.ok(past(la, lo) >= 0.999, `${la} ${lo}`);
  assert.ok(Math.abs(past(40, w - 0.5 * rim / 111.2 / Math.cos(40 * Math.PI / 180)) - 0.5) < 0.01);
  /* every corner of the net knows it; a map with an edge of its own needs none */
  const { P } = netOf(STORM);
  let out = 0, inn = 0;
  for (let k = 4; k < P.length; k += NET_STEP) { if (P[k] >= 1) out += 1; if (P[k] <= 0) inn += 1; }
  assert.ok(out > 0.2 * (out + inn) && inn > 0.6 * (out + inn) && inn < 0.8 * (out + inn), `${inn} in, ${out} out`);
  const uk = netOf({ name: 'gb2km', x0: -230000, y0: 0, dx_m: 2000, nx: 465, ny: 625 });
  assert.ok(uk.P.length % NET_STEP === 0 && uk.P[4] < 0);
  /* and a picture: the same strong chance everywhere is as strong in the middle of the Atlantic as over Europe, and gone 100 km beyond */
  const look = { id: 'x', colours: [[255, 0, 0]], alpha: 0.8, place: () => 1.5, colourAt: () => [255, 0, 0, 200] }, f = ready(new Float32Array(STORM.nx * STORM.ny).fill(0.9), STORM, look, { style: 'hires' });
  const scale = 1200, W = 460, H = 420, at = { x0: 0.5 - 60 / 360, y0: 0.27, scale }, { data } = pixels(f, at, W, H);
  const seen = (la, lo) => { const x = Math.round((lo / 360 + 0.5 - at.x0) * scale), y = Math.round((0.5 - Math.log(Math.tan(Math.PI / 4 + (la * Math.PI) / 360)) / (2 * Math.PI) - at.y0) * scale); return data[(y * W + x) * 4 + 3]; };
  assert.deepEqual([seen(28, -40), seen(50, 10), seen(20, 55), seen(28, -48), seen(10, 10), seen(40, 66)], [200, 200, 200, 0, 0, 0]);
});

test('specks go and pinholes are filled, but an island in a sea without data is neither', () => {
  const grid = { name: 'x', x0: 0, y0: 0, dx_m: 2000, nx: 160, ny: 160 }, look = { id: 'x', colours: [[1, 1, 1], [2, 2, 2]], place: (v) => v, soft: { outlook: [0.01, 400] } }, km = 2;
  const round = (x, y, r, i) => Math.hypot(i % 160 - x, Math.floor(i / 160) - y) * km <= r;
  /* the land: a large one, with a hole and a speck in it, and two islands of 100 km2, one with nothing on it and one with 1 */
  const raw = Float32Array.from({ length: 160 * 160 }, (_, i) => (round(40, 60, 70, i) ? (round(30, 60, 30, i) && !round(30, 60, 5, i) ? 1 : round(62, 70, 5, i) ? 2 : 0) : round(120, 40, 5.6, i) ? 0 : round(120, 100, 5.6, i) ? 1 : NaN));
  const { p } = ready(raw, grid, look), at = (x, y) => Math.floor(p[y * 160 + x]);
  assert.deepEqual([at(30, 60), at(36, 60), at(62, 70), at(120, 40), at(120, 100)], [1, 1, 0, 0, 1]);
});

/* a run on the small map with a storm in the south and a lesser one in the north */
const N = SMALL.nx * SMALL.ny, LAT = Array.from({ length: N }, (_, i) => latOf(SMALL, i)), NORTH = LAT.map((v) => v >= 34), SOUTH = LAT.map((v) => v <= 37.6);
const pick = (north, south, rest = 0) => Float32Array.from(LAT, (v) => (v > 38 ? north : v < 33.5 ? south : rest));
const top = (a, on) => Number(Math.max(...a.filter((v, i) => on[i] && v === v)).toPrecision(4));
const low = (a, on) => Number(Math.min(...a.filter((v, i) => on[i] && v === v)).toPrecision(4));
const T0 = Date.UTC(2026, 11, 24, 3), HOUR = 3600e3;
const MAPS = { p_thunder: pick(0.5, 0.9, 0.01), p_severe: pick(0.01, 0.35), mu_cape: pick(400, 2500, 10), lifted_index: pick(-1, -7, 5) };
const noteOf = (maps) => Object.fromEntries(['europe', 'nafrica'].map((a) => { const on = a === 'europe' ? NORTH : SOUTH; return [a, Object.fromEntries(Object.entries(maps).map(([f, v]) => [f, LOWEST.has(f) ? low([...v], on) : top([...v], on)]))]; }));
const whole = (maps) => Object.fromEntries(Object.entries(maps).map(([f, v]) => [f, { min: Math.min(...v), max: Math.max(...v) }]));
async function store(root, t, spec, more = {}) {
  const id = `europe-${new Date(t).toISOString().slice(0, 13).replace(/[-:]/g, '')}00Z`, dir = path.join(root, id), date = '2026-12-24', put = async (where, maps) => {
    fs.mkdirSync(path.join(dir, where), { recursive: true });
    for (const [f, a] of Object.entries(maps)) fs.writeFileSync(path.join(dir, where, `${f}.bin`), await pack(a));
  };
  const leads = [0, 180, 360];
  for (const l of leads) await put(`frames/${l}`, MAPS);
  await put(`days/${date}`, MAPS);
  return { dir, m: { run_id: id, product: 'europe', grid: SMALL, init_utc: new Date(t).toISOString(), published_utc: new Date(t + HOUR).toISOString(), step_h: 3, chance: { km: 40, day: spec.day },
    fields: Object.fromEntries(Object.keys(MAPS).map((f) => [f, 'float16'])), frames: leads.map((l) => ({ lead_min: l, lead_h: l / 60, valid: new Date(t + l * 60e3).toISOString(), stats: whole(MAPS), areas: noteOf(MAPS) })),
    days: [{ date, lead_min: leads, fields: Object.keys(MAPS), stats: whole(MAPS), areas: noteOf(MAPS) }], ...more } };
}
const spec = JSON.parse(read('tools/tcm-nova/nova/nova3_combine.json'));

test('a storm in the Sahara is not a level for Europe', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'areas-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { dir, m } = await store(root, T0, spec), r = withRisk(m, dir);
  assert.equal(r.days[0].level, 4);                                                  // the whole of the map: 35 % severe
  assert.deepEqual([r.days[0].areas.europe.level, r.days[0].areas.nafrica.level], [2, 4]);
  assert.ok(Math.abs(r.days[0].areas.europe.risk - riskOf(0.5, 0.01)) < 0.02 && Math.abs(r.frames[1].areas.nafrica.risk - riskOf(0.9, 0.35)) < 0.02);
  const lv = await levelsOf(r, dir, 20000), w = withLevels(r, lv);
  assert.deepEqual([w.frames[0].level, w.frames[0].areas.europe.level, w.frames[0].areas.nafrica.level], [4, 2, 4]);
  const e = inArea(w, 'europe'), a = inArea(w, 'nafrica');
  assert.deepEqual([e.frames[0].level, a.frames[0].level, e.days[0].level, a.days[0].level], [2, 4, 2, 4]);
  assert.ok(Math.abs(e.days[0].stats.p_thunder.max - 0.5) < 1e-3 && Math.abs(a.days[0].stats.p_thunder.max - 0.9) < 1e-3);
  assert.deepEqual([e.frames[2].stats.lifted_index.min, a.frames[2].stats.lifted_index.min, e.frames[2].stats.mu_cape.max], [-1, -7, 400]);
  assert.equal(inArea(w, 'europe'), e);                                              // made once
  assert.equal(e.run_id, m.run_id);
  assert.equal(inArea({ ...m, frames: m.frames.map(({ areas, ...f }) => f) }, 'europe').area, undefined);       // an older run stays as it is
});

test('the whole day of a run knows its areas too', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'areas-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const a = await store(root, T0, spec), b = await store(root, T0 + 6 * HOUR, spec), runs = new Map([a.m, b.m].map((m) => [m.run_id, m]));
  const days = wholeDays({ rootOf: () => root, read: (_, id) => runs.get(id) || null, before: (m) => [...runs.keys()].filter((id) => id < m.run_id), dayOf: () => [Date.UTC(2026, 11, 24), Date.UTC(2026, 11, 25)], dateOf: (ms) => new Date(ms).toISOString().slice(0, 10) });
  const m = await days.withWhole(withRisk(b.m, b.dir), 20000), w = m.days[0].whole;
  assert.ok(w?.areas, 'it is whole');
  const p = await days.field(m, '2026-12-24', 'p_thunder'), v = decodeField(p.buf, p.dtype);
  for (const [k, on] of [['europe', NORTH], ['nafrica', SOUTH]]) assert.ok(Math.abs(w.areas[k].p_thunder - top([...v], on)) < 1e-3, k);
  assert.ok(w.areas.europe.p_thunder > 0.5 && w.areas.nafrica.p_thunder > w.areas.europe.p_thunder);
  assert.deepEqual([w.areas.europe.lifted_index, w.areas.nafrica.mu_cape], [-1, 2500]);
  const q = [...new Uint8Array(zlib.inflateSync((await days.field(m, '2026-12-24', 'risk')).buf))], levelIn = (on) => Math.floor(Math.max(...q.filter((x, i) => on[i] && x < 255)) / PER_LEVEL);
  assert.deepEqual([w.areas.europe.level, w.areas.nafrica.level, w.level], [levelIn(NORTH), levelIn(SOUTH), levelIn(SOUTH)]);
  assert.ok(w.areas.europe.level < w.level);
  /* on a page */
  const page = inArea(ofPages(m), 'europe').days[0];
  assert.equal(page.level, w.areas.europe.level);
  assert.ok(Math.abs(page.stats.p_thunder.max - w.areas.europe.p_thunder) < 1e-6 && page.stats.lifted_index.min === -1);
  assert.deepEqual([page.own.level, page.own.stats.mu_cape.max], [2, 400]);           // the rest of the day alone
});

test('an hourly run takes the areas of the full run for the maps it has not made', () => {
  const at = (v) => ({ europe: { mu_cape: v, p_thunder: 0.3 }, nafrica: { mu_cape: 10 * v, p_thunder: 0.6 } });
  const base = { run_id: 'b', fields: { p_thunder: 'float16', mu_cape: 'float16' }, frames: [0, 180].map((l) => ({ lead_min: l, stats: { mu_cape: { min: 0, max: 1000 + l } }, areas: at(100 + l) })),
    days: [{ date: 'd', fields: ['p_thunder', 'mu_cape'], stats: { mu_cape: { max: 1180 } }, areas: at(280), whole: { stats: { mu_cape: { max: 1500 } }, areas: at(300) } }] };
  const mine = { europe: { p_thunder: 0.2 }, nafrica: { p_thunder: 0.4 } };
  const m = joined({ fields: { p_thunder: 'float16' }, frames: [{ lead_min: 60, base: [0, 180, 1 / 3], stats: {}, areas: mine, three_in: { europe: { p_thunder: 0.35, p_severe: 0 }, nafrica: { p_thunder: 0.55, p_severe: 0.4 } }, three: { p_thunder: 0.55, p_severe: 0.4 } }],
    days: [{ date: 'd', fields: ['p_thunder'], stats: {}, areas: mine, whole: { stats: {}, areas: mine } }] }, base);
  assert.deepEqual(m.frames[0].areas, { europe: { mu_cape: 160, p_thunder: 0.2 }, nafrica: { mu_cape: 1600, p_thunder: 0.4 } });
  assert.deepEqual([m.days[0].areas.nafrica, m.days[0].whole.areas.europe], [{ mu_cape: 2800, p_thunder: 0.4 }, { mu_cape: 300, p_thunder: 0.2 }]);
  /* its levels are told by the three hours round a time, in each area */
  const r = withRisk(m, null), e = inArea(r, 'europe').frames[0];
  assert.ok(Math.abs(r.frames[0].areas.europe.risk - riskOf(0.35, 0)) < 0.02 && Math.abs(r.frames[0].areas.nafrica.risk - riskOf(0.55, 0.4)) < 0.02);
  assert.deepEqual(e.three, { p_thunder: 0.35, p_severe: 0 });
});

test('a map between two times is kept to the steps the engine keeps', () => {
  const steps = [...read('tools/tcm-nova/nova/store.py').matchAll(/^ {4}\(r'([^']+)', ([\d.]+)\),/gm)].map((m) => [new RegExp(m[1]), Number(m[2])]);
  assert.ok(steps.length > 15);
  const names = [...new Set([...read('src/components/tcm/europeLayers.js'), ''].join('').match(/'([a-z][a-z0-9_]+)'/g).map((s) => s.slice(1, -1)))].filter((n) => /_|cape|cin|wbz|^t\d|pw|scp|stp|front|kindex|mslp|precip|dthe|conv|div|moisture|upslope|lpi|sun/.test(n));
  assert.ok(names.length > 50);
  for (const n of [...names, 'mu_el_z', 'pbl_height', 'freezing_level', 'sherb', 'u10', 'steer_u', 'p_model']) assert.equal(stepOf(n), (steps.find(([re]) => re.test(n)) || [null, 0])[1], n);
});

test('the map the model had until then reaches Europe but not North Africa, and is Europe\'s part of the wide one', () => {
  const old = { ...WIDE, name: 'eu10km', ...EUROPE_PART };
  assert.deepEqual([reachesArea(old, 'europe'), reachesArea(old, 'nafrica'), reachesArea(WIDE, 'europe'), reachesArea(WIDE, 'nafrica')], [true, false, true, true]);
  assert.equal(reachesArea({ name: 'gb2km', crs: 'EPSG:27700', x0: -230000, y0: 0, dx_m: 2000, nx: 465, ny: 625 }, 'uk'), true);
  assert.equal(partOf(old, EUROPE_PART).grid, old);
  for (const [G, x, y] of [[WIDE, 170, 220], [STORM, 410, 244]]) {
    const { grid, cut } = partOf(G, EUROPE_PART), all = new Uint16Array(G.nx * G.ny).map((_, i) => i % 65521), part = cut(all);
    assert.deepEqual([grid.x0, grid.y0, grid.nx, grid.ny, part.length, part.constructor], [2400000, 1300000, 510, 420, 510 * 420, Uint16Array]);
    for (const [c, r] of [[0, 0], [509, 0], [0, 419], [509, 419], [77, 300]]) assert.equal(part[r * 510 + c], ((r + y) * G.nx + c + x) % 65521);
    assert.equal(cut(null), null);
    assert.deepEqual(['europe', 'nafrica', 'all'].map((a) => reachesArea(G, a)), [true, true, true]);
  }
});

test('the archive keeps each area\'s values of the maps it keeps', async () => {
  const { trimManifest } = await import('./tcmArchive/index.js');
  const v = { p_thunder: 0.4, mu_cape: 900, sun: 0.7 }, x = { stats: { p_thunder: { max: 0.4 }, mu_cape: { max: 900 }, sun: { max: 0.7 } }, areas: { europe: v, nafrica: { ...v, p_thunder: 0.1 } } };
  const t = trimManifest({ run_id: 'europe-20261224T1500Z', fields: { p_thunder: 'float16', mu_cape: 'float16', sun: 'float16' }, frames: [{ lead_min: 0, ...x }, { lead_min: 180, stats: x.stats }], days: [{ date: '2026-12-25', fields: ['p_thunder', 'sun'], ...x }] }, ['p_thunder', 'mu_cape'], 's');
  assert.deepEqual(t.frames[0].areas, { europe: { p_thunder: 0.4, mu_cape: 900 }, nafrica: { p_thunder: 0.1, mu_cape: 900 } });
  assert.equal('areas' in t.frames[1], false);
  assert.deepEqual([t.days[0].fields, t.days[0].areas.nafrica], [['p_thunder'], { p_thunder: 0.1, mu_cape: 900 }]);
});

test('the UK\'s map goes on past its edge with Europe\'s', () => {
  const uk = { crs: 'EPSG:27700', x0: -230000, y0: 0, dx_m: 2000, nx: 465, ny: 625 }, wide = WIDE;
  const own = new Float32Array(uk.nx * uk.ny).fill(2), other = new Float32Array(wide.nx * wide.ny).fill(1);
  for (let y = 0; y < uk.ny; y += 1) for (let x = 0; x < 14; x += 1) own[y * uk.nx + x] = 0;                       // beyond its models, which is no forecast
  const { data, grid } = laidIn(own, uk, other, wide);
  const at = (lat, lon) => { const [e, n] = projectionOf(grid)(lat, lon), x = Math.floor((e - grid.x0) / grid.dx_m), y = Math.floor((n - grid.y0) / grid.dx_m); return data[y * grid.nx + x]; };
  assert.equal(data.length, grid.nx * grid.ny);
  for (const [lat, lon] of [[51.5, -0.1], [55.9, -3.2], [53.3, -6.3], [58.2, -6.4], [51.9, -10.2]]) assert.equal(at(lat, lon), 2, `${lat}, ${lon}`);
  for (const [lat, lon] of [[55, -18], [47, 2], [57, 12], [62.5, -3]]) assert.equal(at(lat, lon), 1, `${lat}, ${lon}`);
  /* from one to the other without a step or a dip */
  let last = 1;
  for (let lon = -16; lon < -8; lon += 0.05) { const v = at(57, lon); assert.ok(v >= last - 1e-6 && v < last + 0.5, `${lon}: ${last} -> ${v}`); last = v; }
  assert.equal(last, 2);
});

test('the map to go on with is the one of the same time', () => {
  const f = (m, h) => ({ lead_min: m, valid: new Date(Date.UTC(2026, 11, 25, h)).toISOString() });
  const run = { chance: {}, fields: { risk: {} }, frames: [f(0, 15), f(60, 16)], days: [{ date: '2026-12-25', fields: ['risk'] }] };
  const wide = { chance: {}, fields: { risk: {} }, frames: [f(0, 14), f(60, 15), f(120, 16)], days: [{ date: '2026-12-25', fields: ['risk'] }] };
  assert.deepEqual(twinOf(wide, run, 'risk', { lead: 60 }), { lead: 120 });
  assert.deepEqual(twinOf(wide, run, 'risk', { day: '2026-12-25' }), { day: '2026-12-25' });
  assert.equal(twinOf(wide, run, 'risk', { day: '2026-12-26' }), null);
  assert.equal(twinOf(wide, run, 'p_hail', { lead: 0 }), null);
  assert.equal(twinOf({ ...wide, chance: null }, run, 'risk', { lead: 60 }), null);                                    // its chances mean something else
});

test('all the areas at once are the whole of the map', () => {
  const m = { product: 'europe', grid: WIDE, frames: [{ lead_min: 0, stats: { p_thunder: { max: 0.9 } }, areas: { europe: { p_thunder: 0.2 }, nafrica: { p_thunder: 0.9 } } }], days: [] };
  assert.equal(inArea(m, 'all'), m);                                                 // its highest values are the whole map's own
  assert.equal(within(WIDE, 'all'), null);
  assert.deepEqual([reachesArea({ ...WIDE, ...EUROPE_PART }, 'all'), reachesArea(WIDE, 'all')], [false, true]);
  /* a map opened on it, and the picture that is saved of it, have every other area's in them */
  const { view, box, project } = AREAS.all;
  for (const k of ['uk', 'europe', 'nafrica']) for (const b of [AREAS[k].view]) assert.ok(b[0][0] >= view[0][0] && b[0][1] >= view[0][1] && b[1][0] <= view[1][0] && b[1][1] <= view[1][1], k);
  /* and the lightning asked for reaches as far as the areas do */
  const strikes = read('server/lightning/index.js'), [s, n, w, e] = /storm: \{ s: (-?[\d.]+), n: (-?[\d.]+), w: (-?[\d.]+), e: (-?[\d.]+) \}/.exec(strikes).slice(1).map(Number);
  for (const k of ['europe', 'nafrica', 'all']) assert.ok(AREAS[k].box[0][0] >= s && AREAS[k].box[1][0] <= n && AREAS[k].box[0][1] >= w && AREAS[k].box[1][1] <= e, k);
  assert.deepEqual([box[0][0], AREAS.all.strikes, project === AREAS.europe.project], [AREAS.all.ends, 'storm', true]);
});
