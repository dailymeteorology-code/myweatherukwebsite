// node --test server/status.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { OK, DEG, OUT, span, byAge, runState, worst, londonDay, lastDays, record, mountStatus } from './status.js';
import { feedHealth, layerHealth, sinceWords, withoutRadar } from '../src/lib/liveHealth.js';

const H = 3600e3, MIN = 60e3;
const NOW = Date.parse('2026-12-04T21:30:00Z');

test('span says a length of time in plain words', () => {
  assert.equal(span(1 * MIN), '1 minute');
  assert.equal(span(25 * MIN), '25 minutes');
  assert.equal(span(3 * H), '3 hours');
  assert.equal(span(72 * H), '3 days');
});

test('byAge: fresh, late, gone, and nothing at all', () => {
  assert.equal(byAge(10 * MIN, 50 * MIN, 3 * H), OK);
  assert.equal(byAge(2 * H, 50 * MIN, 3 * H), DEG);
  assert.equal(byAge(5 * H, 50 * MIN, 3 * H), OUT);
  assert.equal(byAge(NaN, 50 * MIN, 3 * H), OUT);
});

test('runState: a run that is not due yet is operational', () => {
  const r = runState(NOW, NOW - 9.5 * H, { due: new Date(NOW + 2 * H).toISOString(), every_h: 6 });
  assert.equal(r.state, OK);
});

test('runState: a little late is still operational, later is degraded, three cycles late is an outage', () => {
  const next = (lateH, every) => ({ due: new Date(NOW - lateH * H).toISOString(), every_h: every });
  assert.equal(runState(NOW, NOW - 12 * H, next(2, 6)).state, OK);
  assert.equal(runState(NOW, NOW - 14 * H, next(5, 6)).state, DEG);
  assert.equal(runState(NOW, NOW - 40 * H, next(19, 6)).state, OUT);
  assert.equal(runState(NOW, NOW - 3 * H, next(1, 1)).state, OK);        // hourly: an hour and a half of grace
  assert.equal(runState(NOW, NOW - 6 * H, next(3, 1)).state, DEG);
  assert.equal(runState(NOW, NOW - 12 * H, next(7, 1)).state, OUT);
});

test('runState: no run at all is an outage, and without an expected time the age decides', () => {
  assert.equal(runState(NOW, NaN, { due: new Date(NOW).toISOString(), every_h: 6 }).state, OUT);
  assert.equal(runState(NOW, NOW - 5 * H).state, OK);
  assert.equal(runState(NOW, NOW - 20 * H).state, DEG);
  assert.equal(runState(NOW, NOW - 50 * H).state, OUT);
});

test('worst picks the worst state', () => {
  assert.equal(worst([OK, OK]), OK);
  assert.equal(worst([OK, DEG]), DEG);
  assert.equal(worst([DEG, OUT, OK]), OUT);
  assert.equal(worst([]), OK);
});

test('days are UK days, and the last 30 end today with none skipped', () => {
  assert.equal(londonDay(Date.parse('2026-07-01T23:30:00Z')), '2026-07-02');     // 00:30 BST
  const d = lastDays(NOW);
  assert.equal(d.length, 30);
  assert.equal(d[29], '2026-12-04');
  assert.equal(d[0], '2026-11-05');
  assert.equal(new Set(d).size, 30);
  const spring = lastDays(Date.parse('2026-04-10T12:00:00Z'));                    // across the clock change
  assert.equal(new Set(spring).size, 30);
  assert.equal(spring[0], '2026-03-12');
});

test('record counts each minute into the day and writes a change down once it has held for two checks', () => {
  const hist = {};
  const it = (state) => [{ id: 'radar', name: 'Rain radar', group: 'live', state, text: 'x' }];
  record(hist, it(OK), NOW);
  record(hist, it(DEG), NOW + MIN);                 // one bad check: not an incident yet
  assert.equal(hist.events.length, 0);
  record(hist, it(OK), NOW + 2 * MIN);              // and it recovered
  assert.equal(hist.events.length, 0);
  record(hist, it(OUT), NOW + 3 * MIN);
  record(hist, it(OUT), NOW + 4 * MIN);             // held: written down, from the minute it began
  assert.equal(hist.events.length, 1);
  assert.deepEqual({ from: hist.events[0].from, to: hist.events[0].to, t: hist.events[0].t }, { from: OK, to: OUT, t: NOW + 3 * MIN });
  assert.deepEqual(hist.days['2026-12-04'].radar, [5, 1, 2]);
});

test('record drops days older than 30', () => {
  const hist = { days: { '2026-10-01': { radar: [10, 0, 0] } } };
  record(hist, [{ id: 'radar', name: 'Rain radar', group: 'live', state: OK }], NOW);
  assert.equal(hist.days['2026-10-01'], undefined);
  assert.ok(hist.days['2026-12-04']);
});

test('the route answers with every group, judged, when nothing behind it can be reached', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'status-'));
  const routes = {};
  mountStatus({ get: (p, h) => { routes[p] = h; } }, {
    base: 'http://127.0.0.1:9', dir, timers: false, env: {}, notify: null,
    db: { resolveSession: () => null, list: () => [] }, frostRuns: async () => [], novaHealth: () => ({ run_id: null, init_utc: null, sync: {} }),
  });
  let body = null;
  await routes['/api/status']({}, { set() {}, status() { return this; }, json(b) { body = b; } });
  assert.deepEqual(body.groups.map((g) => g.id), ['mwuk', 'tcm', 'live', 'models', 'services']);
  assert.equal(body.overall.state, OUT);
  assert.equal(body.days.length, 30);
  const all = body.groups.flatMap((g) => g.items);
  assert.ok(all.every((it) => [OK, DEG, OUT].includes(it.state) && it.name && it.text && it.days.length === 30));
  assert.equal(all.find((it) => it.id === 'site').state, OK);
  assert.equal(all.find((it) => it.id === 'frost').state, OUT);
  assert.ok(!all.some((it) => it.id === 'frost-europe'));                       // no run of it ever here: not offered
  assert.ok(fs.existsSync(path.join(dir, 'history.json')));
});

test('a restart is no outage of the lightning warnings, unless no check follows it', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'status-'));
  let lastCycleAt = null;
  const srv = http.createServer((req, res) => {
    const mine = req.url === '/api/aiw/status';
    res.writeHead(mine ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify(mine ? { paused: false, feeds: { blitzortung: { status: 'live' } }, engine: { lastCycleAt, ok: true } } : {}));
  });
  await new Promise((r) => { srv.listen(0, '127.0.0.1', r); });
  t.after(() => srv.close());
  const start = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const routes = {};
  mountStatus({ get: (p, h) => { routes[p] = h; } }, {
    base: `http://127.0.0.1:${srv.address().port}`, dir, timers: false, env: {}, notify: null,
    db: { resolveSession: () => null, list: () => [] }, frostRuns: async () => [], novaHealth: () => ({ run_id: null, init_utc: null, sync: {} }),
  });
  const ask = async (minutes) => {
    t.mock.timers.setTime(start + minutes * MIN);
    let body = null;
    await routes['/api/status']({}, { set() {}, status() { return this; }, json(b) { body = b; } });
    const it = body.groups.flatMap((g) => g.items).find((x) => x.id === 'aiw');
    return [it.state, it.at];
  };
  assert.deepEqual(await ask(1), [OK, null]);                                    // just started: nothing checked yet, and no "last check" in 1970
  lastCycleAt = start + 2 * MIN;
  assert.deepEqual(await ask(5), [OK, new Date(lastCycleAt).toISOString()]);
  assert.equal((await ask(10))[0], DEG);
  assert.equal((await ask(40))[0], OUT);
  lastCycleAt = null;
  assert.deepEqual(await ask(50), [OUT, null]);                                  // it never began to check
});

test('the snow model says when its maps of the air have stopped, for the UK and for Europe', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'status-')), now = Date.now(), ago = (h) => new Date(now - h * 3600e3).toISOString();      // (one clock for both times of a run)
  const run = (air) => [{ run: ago(9), fields: { t2: true }, ...(air != null && { air: { run: ago(9 + air) } }) }];
  const ask = async (uk, eu) => {
    const routes = {};
    mountStatus({ get: (p, h) => { routes[p] = h; } }, {
      base: 'http://127.0.0.1:9', dir, timers: false, env: {}, notify: null,
      db: { resolveSession: () => null, list: () => [] }, frostRuns: async (r) => (r === 'eu' ? eu : uk), novaHealth: () => ({ run_id: null, init_utc: null, sync: {} }),
    });
    let body = null;
    await routes['/api/status']({}, { set() {}, status() { return this; }, json(b) { body = b; } });
    const all = body.groups.flatMap((g) => g.items);
    return ['frost', 'frost-europe'].map((id) => all.find((it) => it.id === id).state);
  };
  assert.deepEqual(await ask(run(0), run(6)), [OK, OK]);                         // the air of the same time, or of the run before
  assert.deepEqual(await ask(run(12), run(null)), [DEG, DEG]);
});

test('Snow Watch is judged by its last update for as long as runs of its event are to come, and leaves the list once it is over', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'status-')), now = Date.now();
  let answer = null;
  const srv = http.createServer((req, res) => {
    const mine = req.url === '/api/snow-watch' && answer;
    res.writeHead(mine ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify(mine || {}));
  });
  await new Promise((r) => { srv.listen(0, '127.0.0.1', r); });
  t.after(() => srv.close());
  const ask = async (a) => {
    answer = a;
    const routes = {};
    mountStatus({ get: (p, h) => { routes[p] = h; } }, {
      base: `http://127.0.0.1:${srv.address().port}`, dir, timers: false, env: {}, notify: null,
      db: { resolveSession: () => null, list: () => [] }, frostRuns: async () => [], novaHealth: () => ({ run_id: null, init_utc: null, sync: {} }),
    });
    let body = null;
    await routes['/api/status']({}, { set() {}, status() { return this; }, json(b) { body = b; } });
    return body.groups.flatMap((g) => g.items).find((x) => x.id === 'snowwatch')?.state;
  };
  const made = (hours, next = [{ id: 'ifs' }], over = false) => ({ wait: { over, next }, watch: { updated: new Date(now - hours * H).toISOString() } });
  assert.equal(await ask(null), OUT);
  assert.equal(await ask({ wait: { over: false, next: [{ id: 'ifs' }] }, watch: null }), DEG);       // the first one is being made
  assert.deepEqual([await ask(made(2)), await ask(made(12)), await ask(made(30))], [OK, DEG, OUT]);
  assert.equal(await ask(made(30, [])), OK);                                                      // its last run is in: nothing more to come
  assert.equal(await ask(made(30, [], true)), undefined);
});

/* 26 Dec 2026: the Met Office's radar stopped at 14:15 and the maps went on calling that picture live */
test('a live feed is late, then down, by the age of its newest picture', () => {
  const now = Date.UTC(2026, 11, 26, 15, 45), at = (m) => new Date(now - m * 60e3).toISOString();
  assert.equal(feedHealth('radar', at(20), now).state, 'ok');
  assert.equal(feedHealth('radar', at(50), now).state, 'late');
  assert.equal(feedHealth('radar', at(90), now).state, 'down');
  assert.equal(feedHealth('now', at(90), now).state, 'down');
  assert.equal(feedHealth('sat', at(90), now).state, 'late');
  assert.deepEqual(feedHealth('radar', undefined, now), { state: 'down', at: null });
  assert.deepEqual(feedHealth('radar', null, now), { state: 'down', at: null });
  /* every layer is judged by its feed: the daylight satellite pictures rest at night, and that is no outage */
  const products = { radar: { times: [at(90)] }, radar_type: { times: [at(90)] }, now_t2: { times: [at(90)] }, sat_ir: { times: [at(12)] }, sat_vis: { times: [at(900)] } };
  assert.equal(layerHealth('radar_type', products, now).state, 'down');
  assert.equal(layerHealth('now_wx', products, now).feed, 'now');
  assert.equal(layerHealth('now_wx', products, now).state, 'down');
  assert.equal(withoutRadar(products, now), null);
  assert.equal(layerHealth('sat_vis', products, now).state, 'ok');
  /* 28 Dec 2026: with the radar down the maps of now go on, and only the weather, whose rain is the radar's, says so */
  const going = { ...products, now_t2: { times: [at(18)] } };
  assert.equal(layerHealth('now_t2', going, now).state, 'ok');
  assert.deepEqual(layerHealth('now_wx', going, now), { feed: 'radar', state: 'part', at: now - 90 * 60e3 });
  assert.equal(layerHealth('radar_type', going, now).state, 'down');
  assert.equal(layerHealth('now_wx', { ...going, radar: { times: [at(12)] } }, now).state, 'ok');
  assert.equal(sinceWords(Date.UTC(2026, 11, 26, 14, 15), now), '14:15');
  assert.equal(sinceWords(Date.UTC(2026, 11, 25, 22, 30), now), '25 Dec, 22:30');
  assert.equal(sinceWords(Date.UTC(2026, 6, 1, 12, 0), Date.UTC(2026, 6, 1, 14, 0)), '13:00');           // the clock on the wall in summer
});

/* 28 Dec 2026, the user: "keep them going" (the temperature, wind and pressure maps stopped with the radar on 26 Dec) */
test('while the radar is down its own item is an outage and the live conditions are not', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'status-')), now = Date.now(), ago = (m) => [new Date(now - m * MIN).toISOString()];
  let products = {};
  const srv = http.createServer((req, res) => {
    const mine = req.url.startsWith('/api/modeldata/live/catalog');
    res.writeHead(mine ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify(mine ? { products } : {}));
  });
  await new Promise((r) => { srv.listen(0, '127.0.0.1', r); });
  t.after(() => srv.close());
  const ask = async (radar, conditions) => {
    products = { radar: { times: ago(radar) }, now_t2: { times: ago(conditions) }, sat_ir: { times: ago(20) } };
    const routes = {};
    mountStatus({ get: (p, h) => { routes[p] = h; } }, {
      base: `http://127.0.0.1:${srv.address().port}`, dir, timers: false, env: {}, notify: null,
      db: { resolveSession: () => null, list: () => [] }, frostRuns: async () => [], novaHealth: () => ({ run_id: null, init_utc: null, sync: {} }),
    });
    let body = null;
    await routes['/api/status']({}, { set() {}, status() { return this; }, json(b) { body = b; } });
    const of = (id) => body.groups.flatMap((g) => g.items).find((x) => x.id === id);
    return [of('radar').state, of('conditions').state, of('conditions').text];
  };
  assert.deepEqual(await ask(15, 15), [OK, OK, 'Live']);
  assert.deepEqual(await ask(180, 20), [OUT, DEG, 'Live, but with the rain from the forecast while the radar is down']);
  const [radar, conditions, text] = await ask(180, 180);
  assert.deepEqual([radar, conditions], [OUT, OUT]);
  assert.match(text, /^No new data since /);
});
