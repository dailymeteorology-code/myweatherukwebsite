// node --test server/status.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OK, DEG, OUT, span, byAge, runState, worst, londonDay, lastDays, record, mountStatus } from './status.js';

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

test('the snow model says when its maps of the air have stopped, for the UK and for Europe', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'status-')), ago = (h) => new Date(Date.now() - h * 3600e3).toISOString();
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
