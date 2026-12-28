/* The run clock (server/runClock.js): node --test server/runClock.test.js
   26 Dec 2026, the user: "on the run status have a countdown and bar till the next run is finished and when the next one is run. Also have
   the average run time for each model" */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { RUN_NAMES, clocksOf } from '../src/lib/runClock.js';
import { RUN_MODELS, addRun, addStart, beginWith, clockOf, fresh, nextAsk, runsNow, takeNote, took } from './runClock.js';

const T = (s) => Date.parse(`2026-12-${s}Z`), MIN = 60e3, hm = (t) => new Date(t).toISOString().slice(8, 16).replace('T', ' ');
/* asks every nine minutes and a quarter up to `to` */
const asks = (to, n = 6) => Array.from({ length: n }, (_, i) => to - (n - 1 - i) * 9.25 * MIN);
const base = (to) => {
  const st = fresh();
  st.asked = { nova: asks(to), frost: asks(to) };
  for (const [r, a, uk, eu] of [['26T16:00', '26T16:04', '26T16:05', '26T16:07'], ['26T17:00', '26T17:03', '26T17:05', '26T17:06']]) {
    addStart(st, 'hourly', T(r), T(a));
    addRun(st, 'mainh', T(r), T(uk), T(uk) + MIN);
    addRun(st, 'europeh', T(r), T(eu), T(eu) + 2 * MIN);
  }
  return st;
};

test('the next ask keeps to the rhythm of the last ones', () => {
  const a = asks(T('26T18:32'));
  assert.equal(hm(nextAsk(a, T('26T18:33'))), '26 18:41');
  assert.equal(hm(nextAsk(a, T('26T19:00'))), '26 19:09');
  assert.equal(hm(nextAsk([...a, T('26T18:36')], T('26T18:37'))), '26 18:45');                // one brought forward begins the wait anew, and is no part of the rhythm
  assert.ok(nextAsk([], T('26T19:00')) - T('26T19:00') < 5 * MIN);                            // nothing known: half a wait
  assert.ok(nextAsk(a, T('27T19:00')) - T('27T19:00') < 5 * MIN);                             // or nothing for hours
});

test('how long a run takes is from its start until it was finished', () => {
  const st = base(T('26T17:12'));
  assert.deepEqual(took(st, 'mainh').map((x) => x / MIN), [1, 2]);
  assert.deepEqual(took(st, 'europeh').map((x) => x / MIN), [3, 3]);
  addRun(st, 'mainh', T('26T12:00'), T('26T12:06'), null);                                    // no start known: not counted
  assert.equal(took(st, 'mainh').length, 2);
  const many = fresh();
  for (let i = 0; i < 38; i += 1) { addStart(many, 'main', T('01T03:00') + i * 6 * 3600e3, T('01T03:05') + i * 6 * 3600e3); addRun(many, 'main', T('01T03:00') + i * 6 * 3600e3, T('01T03:10') + i * 6 * 3600e3); }
  assert.equal(took(many, 'main').length, 20);                                                // the last twenty
});

test('waiting: the next hour, from the first ask after it, and on the site after the making and the way here', () => {
  const st = base(T('26T17:40')), c = clockOf(st, 'mainh', T('26T17:41'));
  assert.equal(c.going, null);
  assert.equal(hm(c.next.run), '26 18:00');
  assert.equal(hm(c.next.start), '26 18:07');                                                 // 17:40, 17:49:15, 17:58:30, 18:07:45
  assert.equal(c.next.ready - c.next.start, 2.5 * MIN);                                       // 1.5 minutes in the making, one on the way
  assert.deepEqual([hm(c.last.run), hm(c.last.here)], ['26 17:00', '26 17:06']);
});

test('being made: from its start, and the one after it', () => {
  const st = base(T('26T18:04'));
  takeNote(st, 'nova', { asked: ['2026-12-26T18:04:20Z'], hourly: [['2026-12-26T18:00:00+00:00', '2026-12-26T18:04:20Z']] });
  let c = clockOf(st, 'mainh', T('26T18:05'));
  assert.deepEqual([hm(c.going.run), c.going.ready - c.going.start], ['26 18:00', 2.5 * MIN]);
  assert.equal(hm(c.next.run), '26 19:00');
  addRun(st, 'mainh', T('26T18:00'), T('26T18:06'), T('26T18:07'));
  c = clockOf(st, 'mainh', T('26T18:07'));
  assert.equal(c.going, null);                                                                // here
  assert.ok(clockOf(st, 'europeh', T('26T18:07')).going);                                     // Europe's, of the same job, not yet
  assert.equal(clockOf(st, 'europeh', T('26T18:40')).going, null);                            // came to nothing
});

test('a run made once more, which is on the site already, is not said to be coming', () => {
  const st = base(T('26T18:04'));
  addStart(st, 'hourly', T('26T18:00'), T('26T18:04'));
  addRun(st, 'mainh', T('26T18:00'), T('26T18:05'), T('26T18:06')); addRun(st, 'europeh', T('26T18:00'), T('26T18:07'), T('26T18:08'));
  addStart(st, 'hourly', T('26T18:00'), T('26T18:21'));                                       // Europe's again, from its newer full run; the UK's stays as it is
  for (const m of ['mainh', 'europeh']) {
    const c = clockOf(st, m, T('26T18:23'));
    assert.equal(c.going, null, m);
    assert.deepEqual([hm(c.last.run), hm(c.next.run)], ['26 18:00', '26 19:00'], m);
  }
  addRun(st, 'europeh', T('26T18:00'), T('26T18:24'), T('26T18:27'));
  assert.deepEqual(hm(clockOf(st, 'europeh', T('26T18:28')).last.here), '26 18:27');
  addStart(st, 'hourly', T('26T19:00'), T('26T19:03'));
  assert.equal(hm(clockOf(st, 'mainh', T('26T19:04')).going.run), '26 19:00');
});

test('at the hours of the full run the hourly ones and Europe follow it', () => {
  const st = base(T('26T20:51'));
  addStart(st, 'main', T('26T15:00'), T('26T15:04')); addRun(st, 'main', T('26T15:00'), T('26T15:09'), T('26T15:11'));
  addStart(st, 'europe', T('26T15:00'), T('26T15:09')); addRun(st, 'europe', T('26T15:00'), T('26T15:17'), T('26T15:20'));
  addStart(st, 'hourly', T('26T20:00'), T('26T20:05'));
  const now = T('26T20:52'), at = (m) => clockOf(st, m, now).next;
  assert.deepEqual([hm(at('main').run), hm(at('main').start)], ['26 21:00', '26 21:00']);     // the ask of 21:00:15
  assert.equal(at('europe').start - at('main').start, 5 * MIN + 25e3);
  assert.equal(at('mainh').start, at('europe').start);
  const summer = clockOf(fresh(), 'main', Date.parse('2026-07-01T13:00:00Z')).next.run;
  assert.equal(new Date(summer).toISOString(), '2026-07-01T08:00:00.000Z');                   // 09:00 by the UK's clock
});

test('Hyper-Short: the first ask that finds a newer radar picture', () => {
  const st = base(T('26T18:32'));
  addStart(st, 'hyper', T('26T18:15'), T('26T18:23'));
  const n = clockOf(st, 'hyper', T('26T18:33')).next;
  assert.deepEqual([hm(n.run), hm(n.start)], ['26 18:30', '26 18:41']);
});

test('TCM V3: from the first ask after 03:00 and 15:00 until its run is here', () => {
  const st = base(T('26T14:57')), next = (t) => { const n = clockOf(st, 'v3', T(t)).next; return [hm(n.run), hm(n.start)]; };
  assert.equal(next('26T14:58')[0], '26 03:00');                                              // nothing known of the one of 03:00: it is still due
  addStart(st, 'v3', T('26T03:00'), T('26T03:05')); addRun(st, 'v3', T('26T03:00'), T('26T03:31'), T('26T03:36'));
  assert.deepEqual(next('26T14:58'), ['26 15:00', '26 15:06']);                               // 14:57, 15:06:15
  takeNote(st, 'nova', { asked: ['2026-12-26T15:06:20Z', '2026-12-26T15:15:30Z'] });
  takeNote(st, 'nova', { asked: ['2026-12-26T15:24:40Z'] });                                  // the later asks start nothing
  assert.deepEqual(st.starts.v3.slice(1), [[T('26T15:00'), T('26T15:06:20')]]);
  assert.equal(hm(clockOf(st, 'v3', T('26T15:26')).going.run), '26 15:00');
  assert.deepEqual(next('26T15:26')[0], '27 03:00');
  addRun(st, 'v3', T('26T15:00'), T('26T15:30:20'), T('26T15:36:20'));
  const c = clockOf(st, 'v3', T('26T15:37'));
  assert.deepEqual([c.going, c.average / MIN, hm(c.last.here)], [null, 25, '26 15:36']);
  /* the site was away while it was made: here all the same, and no start is made up from an ask of hours later */
  const away = base(T('27T08:00')), late = Array.from({ length: 24 }, (_, i) => new Date(T('27T04:30') + i * 9 * MIN).toISOString());
  addRun(away, 'v3', T('27T03:00'), T('27T03:31'), T('27T07:59')); takeNote(away, 'nova', { asked: late });
  assert.equal(away.starts.v3, undefined);
  assert.deepEqual(hm(clockOf(away, 'v3', T('27T08:01')).next.run), '27 15:00');
  assert.equal(new Date(clockOf(fresh(), 'v3', Date.parse('2026-07-01T13:59:00Z')).next.run).toISOString(), '2026-07-01T02:00:00.000Z');       // 03:00 by the UK's clock
});

test('every model on the clock has its name, and each engine of the page its own clocks', () => {
  assert.deepEqual(Object.keys(RUN_NAMES).sort(), Object.keys(RUN_MODELS).sort());
  assert.deepEqual([clocksOf('v3', true), clocksOf('v3', false), clocksOf('hyper', true), clocksOf('nova', true), clocksOf('nova', false), clocksOf('frost', false)],
    [['v3'], ['v3'], ['hyper'], ['mainh', 'main'], ['europeh', 'europe'], ['frost_eu']]);
});

test('MWUK FROST: eight and a half hours after its time', () => {
  const st = base(T('26T18:32'));
  addStart(st, 'uk', T('26T06:00'), T('26T14:36'));
  const n = clockOf(st, 'frost', T('26T18:33')).next;
  assert.equal(hm(n.run), '26 12:00');
  assert.ok(n.start >= T('26T20:30') && n.start < T('26T20:40'));
});

test('MWUK: every three hours, as long after its time as before', () => {
  const st = fresh();
  for (const [r, a] of [['26T06:00', '26T10:09'], ['26T09:00', '26T13:30'], ['26T12:00', '26T16:02']]) addStart(st, 'consensus', T(r), T(a));
  const n = clockOf(st, 'consensus', T('26T18:30')).next;
  assert.deepEqual([hm(n.run), hm(n.start)], ['26 15:00', '26 19:30']);                       // as the run of 09:00 was
  assert.equal(clockOf(st, 'consensus', T('26T21:00')).next.start, T('26T21:00'));            // late: any moment
  assert.equal(hm(clockOf(st, 'consensus', T('26T23:30')).next.run), '26 18:00');             // never came
  assert.equal(clockOf(fresh(), 'consensus', T('26T18:30')).next, null);
});

test('a note taken in twice, or half of one, changes nothing', () => {
  const st = fresh(), note = { asked: ['2026-12-26T18:04:20Z'], hyper: [['2026-12-26T18:00:00+00:00', '2026-12-26T18:04:20Z']] };
  assert.equal(takeNote(st, 'nova', note), true);
  assert.equal(takeNote(st, 'nova', note), false);
  assert.equal(takeNote(st, 'nova', { hyper: [['', '2026-12-26T18:14:20Z'], null] }), false);
  assert.equal(takeNote(st, 'nova', null), false);
  assert.equal(st.starts.hyper.length, 1);
});

test('MWUK, which the server makes itself, is here once it is made, also in the runs the clock began with', () => {
  const st = fresh(), run = T('26T12:00'), began = T('26T16:06'), made = T('26T16:27');
  addStart(st, 'consensus', run, began);
  assert.equal(clockOf(st, 'consensus', made - 60e3).going.run, run);
  addRun(st, 'consensus', run, made);
  assert.equal(clockOf(st, 'consensus', made + 60e3).going, null);
  addStart(st, 'main', run, began); addRun(st, 'main', run, began + 5 * 60e3);                 // finished on GitHub, but not here yet
  assert.equal(clockOf(st, 'main', began + 6 * 60e3).going.run, run);
});

test('the first averages are there, and the answer has every model', () => {
  const first = JSON.parse(fs.readFileSync(new URL('./runClock.first.json', import.meta.url), 'utf8')), st = fresh();
  /* a clock kept from before a model came onto it begins with that model's, and keeps what it knows of the others */
  addStart(st, 'main', T('26T15:00'), T('26T15:05'));
  assert.equal(beginWith(st, first), true);
  assert.equal(st.starts.main.length, 1);
  st.starts.main = [];
  assert.equal(beginWith(st, first), true);
  assert.equal(beginWith(st, first), false);
  for (const k of ['starts', 'runs']) for (const [of, rows] of Object.entries(first[k])) assert.equal(st[k][of].length, rows.length, of);
  const { models } = runsNow(T('26T19:10'), st), of = Object.fromEntries(models.map((m) => [m.id, m]));
  assert.deepEqual(models.map((m) => m.id), Object.keys(RUN_MODELS));
  assert.deepEqual(models.map((m) => Math.round(m.seconds / 30) / 2), [1, 5, 2.5, 7.5, 2.5, 25.5, 14.5, 21.5, 21, 19]);
  assert.ok(models.every((m) => m.next && m.next.ready > m.next.start && m.last));
  assert.equal(of.main.next.run, '2026-12-26T21:00:00.000Z');
});
