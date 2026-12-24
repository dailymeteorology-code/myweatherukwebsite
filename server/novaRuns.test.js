/* The pages' own reading of TCM NOVA's runs: hours put together as the model does it (src/lib/novaChance.js), and which run is
   which (src/lib/novaRuns.js). */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { anyTime, isChance, meansDay, windowHours } from '../src/lib/novaChance.js';
import { airLead, fieldUrl, frameNear, idAt, ofPages, runKey, sameRun, timeOf } from '../src/lib/novaRuns.js';

const day = JSON.parse(fs.readFileSync(new URL('../tools/tcm-nova/nova/nova3_combine.json', import.meta.url), 'utf8')).day;

test('a window of hours comes to what the model makes of them (tools/tcm-nova/nova/chance.py)', async () => {
  const p = [[0.02, 0.3, 0, 0.55, NaN], [0.1, 0.45, 0, 0.6, NaN], [0.04, 0.02, 0.001, 0.2, NaN]], of = (...s) => p.map((a, i) => a.map((v) => v * (s[i] ?? s[0])));
  const maps = { p_thunder: p, p_lightning: of(0.4), p_hail: of(0.1, 0.3, 0.05), p_wind_damaging: of(0.2), p_tornado_env: of(0.05), p_heavy_rain: of(0.5), p_severe: of(0.3) };
  const m = { step_h: 3, chance: { day }, fields: Object.fromEntries(Object.keys(maps).map((k) => [k, 'float16'])) }, leads = [0, 180, 360];
  assert.ok(meansDay(m) && !meansDay({ chance: null }) && !meansDay(null));
  const get = async (lead, f) => Float32Array.from(maps[f][leads.indexOf(lead)]);
  /* the numbers whole_day() gives for the same three maps, standing for 1.5, 3 and 1.5 hours */
  const want = {
    p_thunder: [0.1, 0.47437, 0.001, 0.70756], p_lightning: [0.04, 0.18, 0.0004, 0.31153], p_hail: [0.03, 0.135, 0.00005, 0.18],
    p_wind_damaging: [0.02, 0.09487, 0.0002, 0.14151], p_tornado_env: [0.005, 0.02372, 0.00005, 0.03538], p_heavy_rain: [0.05, 0.22858, 0.0005, 0.3646],
    p_severe: [0.05083, 0.22264, 0.0003, 0.30351],
  };
  for (const [f, w] of Object.entries(want)) {
    assert.ok(isChance(f), f);
    const got = await anyTime(m, f, leads, get);
    w.forEach((v, i) => assert.ok(Math.abs(got[i] - v) < 2e-5, `${f} ${i}: ${got[i]}, not ${v}`));
    assert.ok(Number.isNaN(got[4]), `${f} off the map`);
  }
  assert.ok(!isChance('mu_cape') && !isChance('confidence'));
  assert.deepEqual([windowHours([60]), windowHours([0, 180]), windowHours([0, 180, 360])], [[3], [1.5, 1.5], [1.5, 3, 1.5]]);
  const one = await anyTime(m, 'p_thunder', [180], get);                        // one time alone is that time
  assert.ok(Math.abs(one[1] - 0.45) < 1e-6);
});

test('a run by its time, the same on both maps, and its files', () => {
  assert.equal(new Date(timeOf('europe-20261223T0900Z')).toISOString(), '2026-12-23T09:00:00.000Z');
  assert.equal(idAt('main', timeOf('europe-20261223T0900Z')), 'main-20261223T0900Z');
  assert.ok(Number.isNaN(timeOf('main-latest')) && Number.isNaN(timeOf(null)));
  const m = { product: 'main', run_id: 'main-20261223T0900Z', published_utc: '2026-12-23T09:12:00Z' };
  const v = Math.round(Date.parse(m.published_utc) / 1000).toString(36);
  assert.equal(fieldUrl(m, 'p_thunder', { lead: 0 }), `/api/nova/main/runs/main-20261223T0900Z/frame/0/p_thunder?v=${v}`);
  assert.equal(fieldUrl({ ...m, archive: {} }, 'p_hail', { day: '2026-12-24' }), `/api/tcm-archive/main/runs/main-20261223T0900Z/day/2026-12-24/p_hail?v=${v}`);
  /* the day the run began in is read whole where the server has it so, unless the run's own hours are asked for */
  const days = [{ date: '2026-12-23', level: 1, stats: { p_thunder: { max: 0.1 }, mu_cape: { max: 40 } }, whole: { stamp: 'abc', level: 2, stats: { p_thunder: { max: 0.5 } } } }, { date: '2026-12-24', level: 0, stats: {} }];
  const w = ofPages({ ...m, days });
  assert.ok(fieldUrl(w, 'risk', { day: '2026-12-23' }).endsWith(`/day/2026-12-23/risk?v=${v}&whole=abc`));
  for (const x of [fieldUrl(w, 'risk', { day: '2026-12-23', own: true }), fieldUrl(w, 'risk', { day: '2026-12-24' }), fieldUrl(w, 'risk', { lead: 0 }), fieldUrl({ ...w, archive: {} }, 'risk', { day: '2026-12-23' })]) assert.ok(!x.includes('whole'), x);
  assert.deepEqual([w.days[0].level, w.days[0].stats, w.days[0].own.level, w.days[1]], [2, { p_thunder: { max: 0.5 }, mu_cape: { max: 40 } }, 1, days[1]]);
  assert.equal(ofPages(m), m);
  assert.ok(sameRun(m, { ...m }) && !sameRun(m, { ...m, published_utc: '2026-12-23T10:00:00Z' }) && !sameRun(null, null));
  assert.notEqual(runKey(m), runKey({ ...m, published_utc: '2026-12-23T10:00:00Z' }));
});

test('the chance of severe storms at a time is of that time', () => {
  const frames = [0, 15, 60, 75].map((lead) => ({ lead_min: lead, env_lead: lead < 60 ? 0 : 60 }));
  assert.deepEqual([0, 15, 60, 75].map((l) => airLead({ product: 'hyper', frames }, l)), [0, 0, 60, 60]);         // kept by the hour
  /* Europe's frames name the first as the keeper of the ground: that is no word on the storms */
  assert.deepEqual([0, 180, 360].map((l) => airLead({ product: 'europe', frames: [0, 180, 360].map((lead) => ({ lead_min: lead, env_lead: 0 })) }, l)), [0, 180, 360]);
  assert.equal(airLead({ product: 'main', frames: [{ lead_min: 180 }] }, 180), 180);
});

test('the map keeps its time from run to run', () => {
  const frames = [9, 12, 15, 18].map((h) => ({ valid: `2026-12-23T${String(h).padStart(2, '0')}:00:00Z` })), at = (h, mi = 0) => Date.UTC(2026, 11, 23, h, mi);
  assert.deepEqual([at(8), at(9, 30), at(14, 59), at(19), at(23)].map((now) => frameNear(frames, null, now)), [0, 0, 1, 3, 0]);   // where the clock is; a run that is over: its start
  assert.deepEqual([at(9), at(13), at(14), at(19)].map((t) => frameNear(frames, t)), [0, 1, 2, 3]);
  assert.deepEqual([at(5), at(23)].map((t) => frameNear(frames, t)), [0, 0]);          // not in this run: its start
  const night = ['2026-12-22T21', '2026-12-23T00', '2026-12-23T03', '2026-12-23T06'].map((t) => ({ valid: `${t}:00:00Z` }));
  assert.equal(frameNear(night, null, at(5)), 2);                                       // last night's run opens on today
  assert.equal(frameNear([], at(9)), 0);
});
