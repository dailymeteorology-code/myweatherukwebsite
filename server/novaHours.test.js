/* TCM NOVA hour by hour as the pages read it: an hourly run and the full run it was made from, together (server/novaHours.js). */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-hours-'));
process.env.NOVA_DATA = tmp;
const { mountTcmNova } = await import('./tcmNova.js');
const { joined, mapBetween } = await import('./novaHours.js');
const { pack } = await import('./novaDay.js');
const { decodeField } = await import('./tcmArchive/grid.js');
const { anyTime, asThree, hoursOf, threeHours, windowHours } = await import('../src/lib/novaChance.js');
const { fromByte, riskOf } = await import('../src/lib/stormRisk.js');
const spec = JSON.parse(fs.readFileSync(new URL('../tools/tcm-nova/nova/nova3_combine.json', import.meta.url), 'utf8'));

const HOUR = 3600e3, GRID = { name: 'gb2km', nx: 4, ny: 1, x0: 0, y0: 0, dx_m: 20000, cell_area_km2: 400 }, THREE = { a: spec.hour.a, b: spec.hour.b, from: spec.hour.from, slope: spec.hour.slope, any_hail_share: spec.hour.any_hail_share };
const near = (a, b, e = 2e-3) => assert.ok(Math.abs(a - b) <= e, `${a} is not ${b}`);
const idOf = (p, t) => `${p}-${new Date(t).toISOString().slice(0, 16).replace(/[-:]/g, '')}Z`;
const put = async (p, id, where, name, a, dtype = 'float16') => {
  const d = path.join(tmp, p, id, ...where); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, `${name}.bin`), dtype === 'int8' ? zlib.deflateSync(Buffer.from(Int8Array.from(a).buffer)) : await pack(Float32Array.from(a)));
};
const save = (p, m) => { fs.writeFileSync(path.join(tmp, p, m.run_id, 'manifest.json'), JSON.stringify(m)); fs.writeFileSync(path.join(tmp, p, 'latest.json'), JSON.stringify({ run_id: m.run_id })); };
const stat = (a) => { const v = a.filter((x) => x === x); return { min: Math.min(...v), max: Math.max(...v) }; };

/* a full run of 15:00 with a map every three hours, and the hourly one of 18:00 made from it */
const T0 = Date.UTC(2026, 11, 24, 15), T1 = T0 + 3 * HOUR;
const cape = (h) => [100 * h, 50, NaN, 300 - 10 * h], rain = (h) => [h, 0, NaN, 2 * h];
const chance3 = [0.3, 0.05, 0, NaN], sev3 = [0.06, 0.001, 0, NaN];
async function fullRun() {
  const id = idOf('main', T0), frames = [];
  for (let h = 0; h <= 12; h += 3) {
    const f = String(h * 60);
    await put('main', id, ['frames', f], 'mu_cape', cape(h)); await put('main', id, ['frames', f], 'precip_accum', rain(h)); await put('main', id, ['frames', f], 'p_thunder', chance3);
    await put('main', id, ['frames', f], 'ingredients', [h % 2, 1, 2, 3], 'int8');
    frames.push({ lead_min: h * 60, lead_h: h, valid: new Date(T0 + h * HOUR).toISOString(), models: { gfs: h }, stats: { mu_cape: stat(cape(h)), precip_accum: stat(rain(h)), p_thunder: { max: 0.3 } } });
  }
  await put('main', id, ['days', '2026-12-24'], 'mu_cape', [900, 50, NaN, 300]);
  const fields = { p_thunder: 'float16', mu_cape: 'float16', precip_accum: 'float16', ingredients: 'int8', p_model: 'float16' };
  const m = { run_id: id, product: 'main', status: 'published', checked: 'It was.', init_utc: new Date(T0).toISOString(), published_utc: new Date(T0 + 0.4 * HOUR).toISOString(), step_h: 3, horizon_h: 96, grid: GRID, chance: { km: 40, day: spec.day }, fields, frames,
    days: [{ date: '2026-12-24', lead_min: [0, 180, 360], fields: ['p_thunder', 'mu_cape'], stats: { p_thunder: { max: 0.4 }, mu_cape: { min: 50, max: 900 } }, level: 1, complete: false }] };
  save('main', m);
  return m;
}
async function hourRun(base) {
  const id = idOf('mainh', T1), frames = [], down = (first) => { const up = threeHours(THREE, first); return (p) => { let lo = 0, hi = p; for (let i = 0; i < 60; i += 1) { const c = (lo + hi) / 2; if (up(c) > p) hi = c; else lo = c; } return lo; }; };
  for (const min of [0, 30, 60, 90, 120, 180]) {
    const one = down(min === 0), p = chance3.map((v) => (v === v ? one(v) : NaN)), s = sev3.map((v, i) => (p[i] > 0 ? v * p[i] / chance3[i] : p[i]));
    await put('mainh', id, ['frames', String(min)], 'p_thunder', p); await put('mainh', id, ['frames', String(min)], 'p_severe', s);
    const t = T1 + min * 60e3, la = Math.floor((t - T0) / (3 * HOUR)) * 180;
    frames.push({ lead_min: min, lead_h: min / 60, valid: new Date(t).toISOString(), base: [la, la + 180, ((t - T0) / 60e3 - la) / 180], three: { p_thunder: 0.3, p_severe: 0.06 }, stats: { p_thunder: stat(p), p_severe: stat(s) } });
  }
  await put('mainh', id, ['days', '2026-12-24'], 'p_thunder', [0.42, 0.1, 0, NaN]); await put('mainh', id, ['days', '2026-12-24'], 'p_severe', [0.08, 0.01, 0, NaN]);
  const m = { run_id: id, product: 'mainh', status: 'published', engine_version: 'nova-hourly-1.0', init_utc: new Date(T1).toISOString(), published_utc: new Date(T1 + 0.4 * HOUR).toISOString(), step_h: 1, half_hours_to_h: 12, horizon_h: 93, grid: GRID,
    chance: { km: 40, minutes: 30, day: spec.day, three: THREE }, base: { product: 'main', run_id: base.run_id }, fields: { p_thunder: 'float16', p_severe: 'float16' }, frames,
    days: [{ date: '2026-12-24', lead_min: [0, 30, 60, 90, 120, 180], fields: ['p_thunder', 'p_severe'], stats: { p_thunder: { max: 0.42 }, p_severe: { max: 0.08 } }, level: 2, complete: false }] };
  save('mainh', m);
  return m;
}
const base = await fullRun(), hourly = await hourRun(base);
const express = (await import('express')).default, app = express();
mountTcmNova(app, { schedule: false, adminOnly: false });
const srv = app.listen(0), at = `http://127.0.0.1:${srv.address().port}/api/nova`;
test.after(() => { srv.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
const field = async (url) => { const r = await fetch(`${at}/${url}`); assert.equal(r.status, 200, `${url}: ${r.status}`); return { dtype: r.headers.get('x-nova-dtype'), a: decodeField(Buffer.from(await r.arrayBuffer()), r.headers.get('x-nova-dtype')) }; };

test('what the full runs answer stays as it is; ?hourly gives the newer of the two', async () => {
  const [a, b, runs, more] = await Promise.all(['main/latest', 'main/latest?hourly', 'main/runs', 'main/runs?hourly'].map((u) => fetch(`${at}/${u}`).then((r) => r.json())));
  assert.equal(a.run_id, base.run_id); assert.equal(a.store, undefined);
  assert.deepEqual([b.run_id, b.product, b.store], [hourly.run_id, 'main', 'mainh']);
  assert.deepEqual(runs.runs.map((r) => r.run_id), [base.run_id]);
  assert.deepEqual(more.runs.map((r) => [r.run_id, r.product, !!r.hourly]), [[hourly.run_id, 'main', true], [base.run_id, 'main', false]]);
});

test('the pages get one run: its own chances and every other map of the full run, without what that keeps for itself', async () => {
  const m = await (await fetch(`${at}/mainh/runs/${hourly.run_id}`)).json(), f = m.frames.find((x) => x.lead_min === 90);
  assert.deepEqual(Object.keys(m.fields).sort(), ['ingredients', 'mu_cape', 'p_severe', 'p_thunder', 'precip_accum', 'risk']);
  assert.ok(f.stats.p_thunder.max < 0.3 && !f.stats.p_thunder.about);
  assert.deepEqual(f.stats.mu_cape, { min: 50, max: 450, about: true });                 // half way between 15 + 3 h and 15 + 6 h
  assert.deepEqual(m.days[0].fields.sort(), ['mu_cape', 'p_severe', 'p_thunder', 'risk']);
  assert.equal(m.days[0].stats.mu_cape.max, 900);
  assert.equal(m.checked, 'It was.');
  assert.deepEqual(m.frames.map((x) => x.models.gfs), [3, 3, 3, 6, 6, 6]);                // the models of the nearer of the full run's times
  assert.equal(joined(hourly, null), hourly);
});

test('the status names the newest hourly run and the hour the next one is for', async (t) => {
  const read = async () => (await fetch(`${at}/main/status`)).json();
  t.mock.timers.enable({ apis: ['Date'], now: T1 + 0.5 * HOUR });
  assert.deepEqual([(await read()).hourly, (await read()).next_hour_utc], [hourly.run_id, new Date(T1 + HOUR).toISOString()]);
  t.mock.timers.setTime(T1 + 2.2 * HOUR);
  assert.equal((await read()).next_hour_utc, new Date(T1 + 2 * HOUR).toISOString());      // late: the one of this hour is still to come
  const none = await (await fetch(`${at}/europe/status`)).json();
  assert.deepEqual([none.hourly, none.next_hour_utc], [null, undefined]);
});

test('a map it has not got is the full run\'s between its times; the rain that falls counts from the hourly run\'s own start', async () => {
  const at90 = await field(`mainh/runs/${hourly.run_id}/frame/90/mu_cape`);
  assert.deepEqual(Array.from(at90.a).map((v) => (v === v ? Math.round(v) : null)), [450, 50, null, 255]);
  const on = await field(`mainh/runs/${hourly.run_id}/frame/0/mu_cape`);                  // one of the full run's own times: its file as it is
  assert.deepEqual(Array.from(on.a).map((v) => (v === v ? v : null)), [300, 50, null, 270]);
  const wet = await field(`mainh/runs/${hourly.run_id}/frame/90/precip_accum`);
  near(wet.a[0], 1.5, 0.011); near(wet.a[3], 3, 0.011); assert.equal(wet.a[1], 0); assert.ok(Number.isNaN(wet.a[2]));
  assert.deepEqual(Array.from((await field(`mainh/runs/${hourly.run_id}/frame/0/precip_accum`)).a).map((v) => (v === v ? v : null)), [0, 0, null, 0]);
  const signs = await field(`mainh/runs/${hourly.run_id}/frame/30/ingredients`);
  assert.equal(signs.dtype, 'int8'); assert.deepEqual(Array.from(signs.a), [1, 1, 2, 3]);
  assert.deepEqual(Array.from((await field(`mainh/runs/${hourly.run_id}/day/2026-12-24/mu_cape`)).a).map((v) => (v === v ? v : null)), [900, 50, null, 300]);
  for (const f of ['p_model', 'nothing', 'pw']) assert.equal((await fetch(`${at}/mainh/runs/${hourly.run_id}/frame/30/${f}`)).status, 404);
  assert.equal(await mapBetween({ key: 'x', dir: path.join(tmp, 'main', base.run_id), dtype: 'float16', field: 'pw', frame: hourly.frames[1], first: hourly.frames[0] }), null);
});

test('a level on the map of an hour means what it means on the map of three', async () => {
  for (const min of [0, 90]) {
    const raw = zlib.inflateSync(Buffer.from(await (await fetch(`${at}/mainh/runs/${hourly.run_id}/frame/${min}/risk`)).arrayBuffer()));
    [0, 1].forEach((i) => near(fromByte(raw[i]), riskOf(chance3[i], sev3[i]), 0.05));
    assert.equal(raw[2], 0); assert.equal(raw[3], 255);
  }
  const m = await (await fetch(`${at}/mainh/runs/${hourly.run_id}`)).json();
  near(m.frames[1].stats.risk.max, riskOf(0.3, 0.06), 0.02);
  /* and each time is named by a level that covers some ground: one of these cells (400 km²) is too little, two are enough */
  assert.deepEqual(m.frames.map((f) => f.level), m.frames.map(() => 1));
  assert.ok(m.frames[1].stats.risk.max >= 2);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(tmp, 'mainh', hourly.run_id, 'levels.json'), 'utf8')).levels), ['0', '30', '60', '90', '120', '180']);
});

test('Hyper-Short\'s times are named by a level that covers some ground, not by its highest square', async () => {
  const id = idOf('hyper', T1), n = 600, grid = { name: 'gb1p5km', nx: 30, ny: 20, x0: 0, y0: 0, dx_m: 1500, cell_area_km2: 2.25 };
  const storm = Array.from({ length: n }, () => 0.5), few = storm.map((_, i) => (i < 6 ? 0.35 : 0.01)), wide = storm.map((_, i) => (i < 300 ? 0.2 : 0.01));       // 14 km2 and 675 km2
  for (const [lead, sev] of [[0, few], [15, wide]]) { await put('hyper', id, ['frames', String(lead)], 'p_thunder', storm); await put('hyper', id, ['frames', String(lead)], 'p_severe', sev); }
  save('hyper', { run_id: id, product: 'hyper', status: 'published', init_utc: new Date(T1).toISOString(), published_utc: new Date(T1 + 0.2 * HOUR).toISOString(), grid, chance: { km: 40, window_min: 90 },
    fields: { p_thunder: 'float16', p_severe: 'float16' }, frames: [[0, few], [15, wide]].map(([lead, sev]) => ({ lead_min: lead, valid: new Date(T1 + lead * 60e3).toISOString(), stats: { p_thunder: stat(storm), p_severe: stat(sev) } })) });
  const m = await (await fetch(`${at}/hyper/latest`)).json();
  assert.deepEqual([m.frames[0].level, Math.floor(m.frames[0].stats.risk.max)], [2, 4]);          // six squares of an Enhanced risk in a Marginal one
  assert.equal(m.frames[1].level, 3);
});

test('an hour\'s chance goes to three hours\' and its hazards with it', () => {
  const up = threeHours(THREE), first = threeHours(THREE, true);
  let last = 0;
  for (let p = 0.0005; p < 0.999; p += 0.0005) { const v = up(p); assert.ok(v > last && v < 1 && v >= p, `${p}`); assert.ok(first(p) > v); last = v; }
  assert.equal(up(0), 0); assert.ok(Number.isNaN(up(NaN)));
  const p = Float32Array.from([0.1, 0.02, 0, NaN]), hail = Float32Array.from([0.03, 0.001, 0, NaN]), h3 = asThree(THREE, 'p_hail', false, hail, p);
  near(h3[0] / up(0.1), 0.3, 1e-6); near(h3[1] / up(0.02), 0.05, 1e-6); assert.equal(h3[2], 0); assert.ok(Number.isNaN(h3[3]));
  const wet = Float32Array.from([0.4]); assert.equal(asThree(THREE, 'p_heavy_rain', false, wet, p), wet);
  near(asThree(THREE, 'p_hail_any', false, Float32Array.from([0.1]), p)[0], 0.1 / THREE.any_hail_share, 1e-6);
});

test('hours put together: times half an hour apart are not counted twice, and three of them come to about the three hours\' own chance', async () => {
  assert.deepEqual(windowHours([0, 30, 60, 90], 1, 30), [0.25, 0.5, 0.5, 0.25]);
  assert.deepEqual(windowHours([60], 1, 30), [1]);
  assert.deepEqual(hoursOf([0, HOUR, 2 * HOUR], -HOUR, 3 * HOUR, 30), [1, 1, 1]);
  const m = { chance: { day: spec.day, three: THREE, minutes: 30 }, fields: { p_thunder: 1 }, step_h: 1 };
  /* the same threat hour after hour */
  let lo = 0, hi = 0.2; for (let i = 0; i < 60; i += 1) { const c = (lo + hi) / 2; if (threeHours(THREE)(c) > 0.2) hi = c; else lo = c; }
  const get = async () => Float32Array.from([lo]), day = await anyTime(m, 'p_thunder', [60, 120, 180, 240, 300, 360, 420], get);
  const same = { chance: { day: spec.day }, fields: { p_thunder: 1 }, step_h: 3 }, three = await anyTime(same, 'p_thunder', [60, 240, 420], async () => Float32Array.from([0.2]));
  near(day[0], three[0], 0.004);
  const one = await anyTime(m, 'p_thunder', [60], get); assert.ok(one[0] >= lo - 1e-9 && one[0] < 0.2);
});
