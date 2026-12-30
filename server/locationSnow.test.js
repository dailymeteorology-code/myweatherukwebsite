/* A day on Location Weather that has rain and snow in it says so (30 Dec 2026: Dunstable's Friday said "Rain", with snow in half of the models). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fallsAs, kindOf, outlookOf } from '../src/lib/ukvLocation.js';

const H = 36e5, T0 = Date.parse('2026-12-31T18:00:00Z');
/* a day of hours, 2 mm in each of `wet` with this share of it snow */
function friday(shares) {
  const times = Array.from({ length: 40 }, (_, i) => T0 + i * H), of = (f) => times.map((t) => f(new Date(t).getUTCDate() === 1 ? shares[new Date(t).getUTCHours()] : undefined));
  const mm = of((s) => (s == null ? 0 : 2)), snow = of((s) => (s == null ? 0 : 2 * s));
  const ol = { times, src: times.map(() => 0), span: times.map(() => 1), runs: [{ model: 'mix' }], p_rain: of((s) => (s == null ? 5 : 70)), p_thunder: times.map(() => 0),
    v: { t2: of(() => 1.5), td2: of(() => 1), wind10: of(() => 8), gust10: of(() => 15), wdir10: of(() => 40), mslp: of(() => 1000), tcc: of(() => 100), vis: of(() => 8),
      precip_rate: mm, precip_step: mm, precip_sum: mm, snow_rate: snow, snow_step: snow, snow_sum: snow } };
  return outlookOf({ location: { lat: 51.9, lon: -0.5 }, outlook: ol }, {}, T0).days.find((d) => d.day === '2027-01-01').dayPart;
}

test('rain with a good part of it as snow is rain and snow', () => {
  const p = friday({ 8: 0.24, 9: 0.24, 10: 0.39, 11: 0.42, 12: 0.34 });
  assert.equal(p.cond, 'mix');
  assert.equal(p.fallKind, 'mix');
  const turning = friday({ 8: 0, 9: 0, 10: 0, 11: 0.9 });          // rain, then an hour of snow: a quarter less a little
  assert.notEqual(turning.fallKind, 'mix');
  assert.equal(friday({ 8: 0, 9: 0, 10: 0.9, 11: 0.9, 12: 0 }).fallKind, 'mix');
});

test('half of the models with snow is snow, and sleet is a narrow band (30 Dec 2026)', () => {
  assert.deepEqual([0, 0.35, 0.4, 0.49, 0.5, 1, null].map(fallsAs), ['rain', 'rain', 'sleet', 'sleet', 'snow', 'snow', 'rain']);
  assert.deepEqual([kindOf(0.55, 1.2), kindOf(0.2, -1), kindOf(0.2, 2)], ['snow', 'ice', 'rain']);
  /* Dunstable's 1 January 2027 as MWUK had it on 30 December: snow for two hours among sleet, and rain before */
  const p = friday({ 7: 0.26, 8: 0.33, 9: 0.41, 10: 0.4, 11: 0.55, 12: 0.61, 13: 0.46, 14: 0.45, 15: 0.45 });
  assert.equal(p.fallKind, 'snow');
  assert.match(p.cond, /snow/i);
});

test('a trace of snow leaves it rain, and snow stays snow', () => {
  const p = friday({ 8: 0.1, 9: 0.1, 10: 0.2, 11: 0.2 });
  assert.equal(p.fallKind, 'rain');
  assert.ok(!/snow|mix|sleet/i.test(p.cond), p.cond);
  const s = friday({ 8: 1, 9: 1, 10: 0.9, 11: 0.4 });
  assert.equal(s.fallKind, 'snow');
  assert.match(s.cond, /snow/i);
});
