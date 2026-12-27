// node --test server/novaNightly.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { lastDay, lineOf, mountNightly, nextNight } from './novaNightly.js';
import { headline } from '../src/lib/novaNightly.js';

const at = (s) => Date.parse(s);

test('a day is ready an hour and a half after it ends in the UK, in winter and in summer', () => {
  assert.equal(lastDay(at('2026-12-26T01:30:00Z')), '2026-12-24');
  assert.equal(lastDay(at('2026-12-26T01:36:00Z')), '2026-12-25');
  assert.equal(lastDay(at('2027-07-02T00:30:00Z')), '2027-06-30');                          // 01:30 in the UK
  assert.equal(lastDay(at('2027-07-02T00:36:00Z')), '2027-07-01');
  assert.equal(new Date(nextNight(at('2026-12-26T01:40:00Z'))).toISOString(), '2026-12-27T01:35:00.000Z');
  assert.equal(new Date(nextNight(at('2027-03-28T12:00:00Z'))).toISOString(), '2027-03-29T00:35:00.000Z');      // the clocks went forward that day
});

const NIGHT = (day, more = {}) => ({ day, made: `${day}T23:59:00+00:00`, lightning: { uk: 408, europe: 22000, hours_missing: 0 },
  maps: { main: { struck: 200, with_a_risk: 0.8 } },
  uk: { use: 'learned', before: { const: -4.1, low: 0.61 }, after: { const: -4.1, low: 0.62 } },
  trims: { europe: { before: null, after: { level: 0.1, sharp: 1.01 } }, hyper: { before: null, after: null } },
  scores: { uk: { first: [0.02, 0.01], learned: [0.019, 0.01] } }, ...more });

test('a line of the list says how much changed and how well it went', () => {
  const l = lineOf(NIGHT('2026-12-25'));
  assert.equal(l.changed, 3); assert.equal(l.seen, 0.8); assert.deepEqual(l.loss, { uk: { first: 0.02, learned: 0.019 } });
  assert.equal(lineOf(NIGHT('2026-12-25', { maps: { main: { struck: 0, with_a_risk: null } } })).seen, null);
});

function site(t, start) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nightly-')), data = path.join(root, 'data'), routes = {};
  fs.mkdirSync(data);
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const n = mountNightly({ get: (p, h) => { routes[p] = h; } }, { data, tool: root, python: 'py', schedule: false, start });
  const call = (route, params = {}) => {
    const res = { code: 200, status(c) { this.code = c; return this; }, set() { return this; }, json(j) { this.body = j; return this; }, send(b) { this.body = JSON.parse(b); return this; } };
    routes[route]({ params }, res);
    return res;
  };
  const put = (day) => { const d = path.join(root, 'nightly', 'nights'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, `${day}.json`), JSON.stringify(NIGHT(day))); };
  return { n, call, put, root };
}

test('a night is made once, again after a failure, and a missed one is made up', async (t) => {
  const started = [];
  const s = site(t, (py, args, o) => { const c = new EventEmitter(); c.pid = 999999; c.kill = () => {}; started.push({ c, args, o }); return c; });
  const t0 = at('2026-12-26T01:36:00Z');
  assert.equal(s.n.state(t0).waiting, true);
  assert.equal(s.n.check(t0), true);
  assert.equal(s.n.check(t0 + 60e3), false);                                                 // at work
  assert.match(started[0].o.env.NOVA_LIGHTNING, /^http:\/\/127\.0\.0\.1:/); assert.ok(started[0].args.includes('nova.nightly'));
  started[0].c.emit('exit', 1, null);
  assert.equal(s.n.state(t0).failed, true);
  assert.equal(s.n.check(t0 + 10 * 60e3), false); assert.equal(s.n.check(t0 + 46 * 60e3), true);
  s.put('2026-12-25');
  started[1].c.emit('exit', 0, null);
  assert.deepEqual([s.n.state(t0).failed, s.n.state(t0).waiting, s.n.check(t0 + 200 * 60e3)], [false, false, false]);
  assert.equal(s.n.check(t0 + 24 * 3600e3), true);                                           // the next night
  await new Promise((r) => setTimeout(r, 50));
});

test('a log that cannot be written stops neither the night nor the site', async (t) => {
  const started = [], s = site(t, () => { const c = new EventEmitter(); c.pid = 999999; c.kill = () => {}; started.push(c); return c; });
  fs.mkdirSync(path.join(s.root, 'nightly', 'job.log'), { recursive: true });                 // a folder where the log should be
  assert.equal(s.n.check(at('2026-12-26T01:36:00Z')), true);
  await new Promise((r) => setTimeout(r, 100));
  s.put('2026-12-25');
  started[0].emit('exit', 0, null);
  assert.deepEqual([s.n.state(at('2026-12-26T02:00:00Z')).failed, s.n.state(at('2026-12-26T02:00:00Z')).waiting], [false, false]);
});

test('the routes give the newest night, any night and the numbers, and nothing before there is one', (t) => {
  const s = site(t);
  assert.equal(s.call('/api/nova/nightly').body.latest, null);
  assert.equal(s.call('/api/nova/nightly/numbers').code, 404);
  s.put('2026-12-24'); s.put('2026-12-25');
  fs.writeFileSync(path.join(s.root, 'nightly', 'numbers.json'), '{\n "day": "2026-12-25"\n}\n');
  const all = s.call('/api/nova/nightly').body;
  assert.deepEqual(all.nights.map((n) => n.day), ['2026-12-25', '2026-12-24']); assert.equal(all.latest.day, '2026-12-25'); assert.equal(all.newest, '2026-12-25');
  assert.equal(s.call('/api/nova/nightly/night/:day', { day: '2026-12-24' }).body.uk.after.low, 0.62);
  assert.equal(s.call('/api/nova/nightly/night/:day', { day: '../numbers' }).code, 404); assert.equal(s.call('/api/nova/nightly/night/:day', { day: '2026-12-01' }).code, 404);
  assert.equal(s.call('/api/nova/nightly/numbers').body.day, '2026-12-25');
});

test('the headline says why the chances go up after a day with less lightning than said, and down after one with more', () => {
  const night = (steps, cases, days = 3, struck = 900) => { const n = steps.reduce((a, s) => a + s.n, 0), sum = (k) => steps.reduce((a, s) => a + s.n * s[k], 0) / n;
    return { day: '2026-12-26', lightning: { uk: 190 }, maps: { main: { maps: 88, struck, all: { n, said: sum('said'), came: sum('came') }, steps } },
      uk: { use: 'learned', part: 1, days, before: { const: -4.1 }, after: { const: -4.0 }, cases } }; };
  const up = [{ id: 'showers', before: 0.49, after: 0.51 }], down = [{ id: 'showers', before: 0.51, after: 0.49 }];
  // 26 December 2026 as it was: 2.04 % said and 1.76 % came, yet 17 % said and 20 % came where the maps showed a risk
  const real = [{ n: 1311921, said: 0.0079, came: 0.006, from: 0 }, { n: 248815, said: 0.0529, came: 0.0388, from: 0.03 }, { n: 41642, said: 0.137, came: 0.154, from: 0.1 }, { n: 14094, said: 0.2561, came: 0.3174, from: 0.2 }];
  assert.deepEqual(headline(night(real, up), 'main'), ['Lightning came less often than the maps had said overall, but more often where they gave 10% or more.', 'Storm chances go up a little.']);
  assert.deepEqual(headline(night(real, down), 'main'), ['Lightning came less often than the maps had said.', 'Storm chances go down a little.']);
  // nothing in the day itself explains it: the days before do, once there are any
  const low = real.map((s) => ({ ...s, came: s.said * 0.7 })), high = real.map((s) => ({ ...s, came: s.said * 1.4 }));
  assert.deepEqual(headline(night(low, up), 'main'), ['Lightning came less often than the maps had said.', 'Storm chances go up a little.', 'The numbers follow all 3 days since the calibration began, not this one alone.']);
  assert.equal(headline(night(low, up, 1), 'main').length, 2);
  assert.equal(headline(night(high, down), 'main')[2], 'The numbers follow all 3 days since the calibration began, not this one alone.');
  assert.equal(headline(night(high, up), 'main').length, 2);
  const dry = high.map((s) => (s.from >= 0.1 ? { ...s, came: s.said * 0.6 } : { ...s, came: s.said * 2.5 }));
  assert.equal(headline(night(dry, down), 'main')[0], 'Lightning came more often than the maps had said overall, but less often where they gave 10% or more.');
});
