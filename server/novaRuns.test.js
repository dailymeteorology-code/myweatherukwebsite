/* The pages' own reading of TCM NOVA's runs: hours put together as the model does it (src/lib/novaChance.js), and which run is
   which (src/lib/novaRuns.js). */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { anyTime, isChance, meansDay, windowHours } from '../src/lib/novaChance.js';
import zlib from 'node:zlib';
import { airLead, fieldUrl, frameNear, heldField, idAt, isHeld, isWhole, listRuns, newerRun, ofPages, openRun, runKey, sameRun, tally, timeOf } from '../src/lib/novaRuns.js';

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

/* the pages' questions, answered from a table: address (without what follows a ?) → what it says, or nothing: 404 */
async function asking(answers, f) {
  const asked = [], real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    asked.push(url);
    const x = answers[url.split('?')[0]];
    if (x instanceof Uint8Array) return new Response(x, { headers: { 'X-Nova-Dtype': 'float16' } });
    return x ? Response.json(x) : new Response('{}', { status: 404 });
  };
  try { await f(asked); } finally { globalThis.fetch = real; }
}

test('a run made every hour is found by its time, before a full one of the same, and its maps in its own store', async () => {
  const now = Date.now(), hour = Math.floor(now / 36e5) * 36e5, h = { product: 'main', store: 'mainh', run_id: idAt('mainh', hour), published_utc: '2026-12-24T19:20:41Z' };
  const full = { product: 'main', run_id: idAt('main', hour), published_utc: '2026-12-24T19:40:00Z' }, old = { product: 'main', run_id: idAt('main', hour - 9 * 864e5), archive: {} };
  await asking({ [`/api/nova/mainh/runs/${h.run_id}`]: h, [`/api/nova/main/runs/${full.run_id}`]: full }, async () => assert.equal((await openRun('main', hour)).run_id, h.run_id));
  await asking({ [`/api/nova/main/runs/${full.run_id}`]: full }, async () => assert.equal((await openRun('main', hour)).run_id, full.run_id));
  /* one from before the hourly runs that are kept: they are not asked for it */
  await asking({ [`/api/tcm-archive/main/runs/${old.run_id}`]: old }, async (asked) => { assert.ok((await openRun('main', hour - 9 * 864e5)).archive); assert.deepEqual(asked, [`/api/nova/main/runs/${old.run_id}`, `/api/tcm-archive/main/runs/${old.run_id}`]); });
  await asking({}, async () => assert.rejects(openRun('main', hour), /no longer kept/));
  assert.ok(fieldUrl(h, 'risk', { lead: 30 }).startsWith(`/api/nova/mainh/runs/${h.run_id}/frame/30/risk?v=`));

  /* and read again only when there is a newer one */
  const runs = { runs: [{ run_id: h.run_id, published_utc: h.published_utc }, { run_id: full.run_id }] }, latest = { ...h, published_utc: '2026-12-24T19:50:00Z' };
  await asking({ '/api/nova/main/runs': runs, '/api/nova/main/latest': latest }, async (asked) => {
    assert.equal((await listRuns('main'))[0].id, h.run_id);
    assert.equal(await newerRun('main', h), null);
    assert.ok(!asked.some((u) => u.includes('/latest')));
    assert.equal((await newerRun('main', { ...h, published_utc: '2026-12-24T19:00:00Z' })).published_utc, latest.published_utc);
    assert.equal((await newerRun('main', null)).run_id, h.run_id);
    assert.ok(asked.every((u) => u.endsWith('?hourly')));
  });

  /* a page that was quicker than the whole of the run's first day reads the run once more when that is there */
  const just = { ...h, published_utc: new Date(now - 4 * 60e3).toISOString(), days: [{ date: '2026-12-24', level: 1, stats: {} }] };
  const done = { ...just, days: [{ ...just.days[0], whole: { stamp: 'abc', level: 2, stats: {} } }] }, listed = { runs: [{ run_id: h.run_id, published_utc: just.published_utc }] };
  await asking({ '/api/nova/main/runs': listed, '/api/nova/main/latest': just }, async () => assert.equal(await newerRun('main', just), null));
  await asking({ '/api/nova/main/runs': listed, '/api/nova/main/latest': done }, async (asked) => {
    const got = await newerRun('main', just);
    assert.ok(isWhole(got) && !isWhole(just) && sameRun(got, just) && got.days[0].level === 2);
    assert.notEqual(runKey(got), runKey(just));                                   // its first day is drawn again
    asked.length = 0;
    assert.equal(await newerRun('main', got), null);
    assert.equal(await newerRun('main', { ...just, published_utc: '2026-12-24T19:20:41Z' }, Promise.resolve([{ id: h.run_id, published: '2026-12-24T19:20:41Z' }])), null);   // not for ever: a run that began with its day has no other
    assert.ok(!asked.some((u) => u.includes('/latest')));
  });
});

test('a map read once is kept, and one that failed is asked for again', async () => {
  const m = { product: 'europe', store: 'europeh', run_id: 'europeh-20261224T1900Z', published_utc: '2026-12-24T19:20:41Z', grid: { nx: 2, ny: 1 }, fields: { p_thunder: 'float16' } };
  const at = `/api/nova/europeh/runs/${m.run_id}/frame/60/p_thunder`, file = new Uint8Array(zlib.deflateSync(Buffer.from(new Uint16Array([0x3800, 0x3c00]).buffer)));   // 0.5 and 1 as half floats
  await asking({}, async () => { await assert.rejects(heldField(m, 'p_thunder', { lead: 60 })); assert.ok(!isHeld(m, 'p_thunder', { lead: 60 })); });
  await asking({ [at]: file }, async (asked) => {
    const [a, b] = await Promise.all([heldField(m, 'p_thunder', { lead: 60 }), heldField(m, 'p_thunder', { lead: 60 })]);
    assert.deepEqual([...a], [0.5, 1]);
    assert.ok(a === b && asked.length === 1 && isHeld(m, 'p_thunder', { lead: 60 }) && !isHeld(m, 'p_thunder', { lead: 90 }));
  });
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

test('the share of strikes inside the risk areas is that of the version in use, not of all there have been', () => {
  const day = (date, version, n, any, marginal, more) => ({ date, run: { engine_version: version }, strikes: { data: true, on_grid: n }, levels: [{ strikes: any }, { strikes: marginal }], ...more });
  const days = [day('2026-12-27', 'b', 0, 0, 0, { pending: true }), day('2026-12-26', 'b', 150, 150, 50), day('2026-12-25', 'b', 50, 49, 30), day('2026-12-24', 'b', 0, 0, 0), day('2026-12-23', 'a', 100, 1, 0), day('2026-12-22', 'a', 9, 9, 9, { strikes: { data: false, on_grid: 9 } })];
  const T = tally(days);
  assert.deepEqual([T.since, T.all.days, T.all.lit, T.all.strikes], ['2026-12-24', 5, 3, 300]);
  const none = { seen: null, near: null };
  assert.deepEqual(T.now, { days: 3, lit: 2, strikes: 200, any: 199 / 200, marginal: 80 / 200, ...none });
  assert.deepEqual(T.before, { days: 2, lit: 1, strikes: 100, any: 0.01, marginal: 0, ...none });    // a day without a record of the lightning says nothing
  // one version only, one so new that no lightning has come since, and nothing at all: the whole of it
  for (const d of [days.slice(1, 4), days.slice(3)]) assert.deepEqual([tally(d).since, tally(d).now], [null, tally(d).all]);
  assert.deepEqual(tally([]).now, { days: 0, lit: 0, strikes: 0, any: null, marginal: null, ...none });
  // how much of the area given a risk had lightning near by: by area, and only where the days were looked at in the same way
  const wide = (d, km2, lit, near_km = 40) => ({ ...d, near_km, levels: [{ ...d.levels[0], area_km2: km2, lit_frac: lit }, d.levels[1]] });
  const two = [wide(days[1], 900, 0.1), wide(days[2], 100, 0.5), wide(days[3], 0, null)];
  assert.deepEqual([Math.round(tally(two).now.seen * 1000), tally(two).now.near], [140, 40]);
  assert.equal(tally([two[0], wide(days[2], 100, 0.5, 10)]).now.seen, null);
});
