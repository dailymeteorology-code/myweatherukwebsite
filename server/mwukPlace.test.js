/* MWUK laid over a place's hours and days (server/mwukPlace.js): node --test server/mwukPlace.test.js */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { FOG_AT, fogHeld, fogOf, layMwuk, layersTo, snowFits } from './mwukPlace.js';
import { chanceOver } from '../src/lib/rainChance.js';

const HOUR = 3600e3, T0 = Date.parse('2026-12-26T12:00:00Z');
const near = (a, b, e = 0.011) => assert.ok(Math.abs(a - b) <= e, `${a} is not ${b}`);
/** Steps at these hours after T0; each value one for all or a function of the hour. */
function steps(hours, vals, { spans = null, p = null, model = 'ukv' } = {}) {
  const of = (x) => hours.map((h, i) => (typeof x === 'function' ? x(h, i) : x));
  return {
    times: hours.map((h) => T0 + h * HOUR), src: hours.map(() => 0), span: spans || hours.map((h, i) => (i ? h - hours[i - 1] : 0)),
    v: Object.fromEntries(Object.entries(vals).map(([k, x]) => [k, of(x)])), p_rain: p == null ? hours.map(() => 10) : of(p), p_thunder: hours.map(() => 0),
    runs: [{ model, tag: '20261226T1200Z', run: new Date(T0).toISOString(), top: hours.at(-1) }], units: {},
  };
}
const range = (a, b, by = 1) => Array.from({ length: Math.floor((b - a) / by) + 1 }, (_, i) => a + i * by);
const UKV = { t2: (h) => 5 + Math.sin(h / 3), td2: 3, rh2: 80, tskin: 4, wind10: 10, gust10: 20, mslp: 1000, tcc: 40, lcc: 30, mcc: 10, hcc: 20, vis: 20, wdir10: 200,
  precip_rate: 0, precip_step: 0, snow_rate: 0, snow_step: 0 };
const MWUK = { t2: 7, td2: 6, wind10: 14, gust10: 26, mslp: 1002, tcc: 80, precip_rate: 1, precip_step: (h, i) => (i ? 0.8 : null), snow_share: 0 };
const mwuk = (hours, vals = {}, more = {}) => steps(hours, { ...MWUK, ...vals }, { p: 70, model: 'consensus', ...more });

test('without MWUK a forecast stays as it is', () => {
  const b = steps(range(0, 5), UKV);
  assert.equal(layMwuk(b, null), b);
  assert.equal(layMwuk(b, { times: [], v: {} }), b);
});

test('at its own hours the values are its own, and what it does not have is the finer model\'s', () => {
  const b = steps(range(0, 6), UKV), was = structuredClone(b), out = layMwuk(b, mwuk(range(0, 6)));
  assert.deepEqual(b, was);                                    // the forecast given is not changed
  for (const [k, x] of Object.entries({ t2: 7, td2: 6, wind10: 14, gust10: 26, mslp: 1002, tcc: 80, vis: 20, wdir10: 200, precip_step: 0.8, precip_rate: 1 })) near(out.v[k][3], x);
  assert.equal(out.p_rain[3], 70);
  assert.equal(out.v.rh2[3], 93);                              // the humidity goes with the two temperatures
  near(out.v.tskin[3], 4 + 7 - was.v.t2[3], 0.02);             // and the ground with the air
  assert.deepEqual(out.runs.map((r) => r.model), ['ukv', 'consensus']);
  assert.deepEqual(out.mwuk, { ri: 1, from: T0, to: T0 + 6 * HOUR, fog: false });
  assert.equal(out.src[3], 0);
});

test('hours before its first are left alone', () => {
  const b = steps(range(-3, 3), UKV), out = layMwuk(b, mwuk(range(0, 6)));
  near(out.v.t2[0], b.v.t2[0]);
  assert.equal(out.v.precip_step[2], 0);
  near(out.v.t2[4], 7);
});

test('between its steps the finer model gives the shape and MWUK the level', () => {
  const b = steps(range(0, 6), UKV), out = layMwuk(b, mwuk([0, 3, 6], { t2: (h) => 5 + Math.sin(h / 3) + h / 3 }));
  near(out.v.t2[3], 5 + Math.sin(1) + 1);
  near(out.v.t2[4], 5 + Math.sin(4 / 3) + 4 / 3);
  near(out.v.t2[1], 5 + Math.sin(1 / 3) + 1 / 3);
  assert.ok(out.v.gust10.every((g, i) => g >= out.v.wind10[i]));
  assert.ok(out.v.td2.every((d, i) => d <= out.v.t2[i]));
});

test('a cloud share stays between none and all, a wind above none', () => {
  const b = steps(range(0, 6), { ...UKV, tcc: (h) => (h % 3 ? 95 : 10), wind10: (h) => (h % 3 ? 1 : 12) });
  const out = layMwuk(b, mwuk([0, 3, 6], { tcc: 60, wind10: 4 }));
  assert.ok(out.v.tcc.every((c) => c >= 0 && c <= 100));
  assert.ok(out.v.wind10.every((w) => w >= 0));
  near(out.v.tcc[3], 60);
});

test('past its end its level fades out within a day', () => {
  const b = steps(range(0, 48), { ...UKV, t2: 5 }), out = layMwuk(b, mwuk(range(0, 12)));
  near(out.v.t2[12], 7);
  near(out.v.t2[24], 6);
  near(out.v.t2[36], 5);
  near(out.v.t2[48], 5);
  assert.equal(out.v.precip_step[13], 0);                      // the rain is the other model's again
});

test('a longer step\'s rain is shared among the hours in it, half evenly and half as the finer model has it', () => {
  const b = steps(range(0, 6), { ...UKV, precip_step: (h) => (h === 5 ? 2 : 0) }), out = layMwuk(b, mwuk([0, 3, 6], { precip_step: (h, i) => (i ? 3 : null) }, { p: 90 }));
  near(out.v.precip_step[4] + out.v.precip_step[5] + out.v.precip_step[6], 3, 0.02);
  near(out.v.precip_step[5], 3 * (1 / 3 + 1) / 2);
  near(out.v.precip_step[4], 0.5);
  near(out.v.precip_step[1], 1);                               // dry in the finer model: evenly
  assert.ok(out.p_rain[5] > out.p_rain[4] && out.p_rain[5] < 90);
  near(out.v.precip_rate[3], 1);                               // at its own step, its own rate
  near(out.v.precip_rate[5], out.v.precip_step[5]);            // between two, what falls in the hour
});

test('three of its hours make a step of three, with the chance of all of them together', () => {
  const b = steps([0, 3, 6], UKV);
  const out = layMwuk(b, mwuk(range(0, 6), { precip_step: (h, i) => (i ? h / 10 : null), snow_share: (h) => (h > 4 ? 100 : 0) }, { p: (h) => 10 * h }));
  near(out.v.precip_step[1], 0.6);
  near(out.v.precip_step[2], 1.5);
  const of = (...ps) => Math.round(chanceOver(ps.map((p) => ({ p, span: 1 }))));
  assert.deepEqual(out.p_rain, [10, of(10, 20, 30), of(40, 50, 60)]);
  assert.ok(out.p_rain[1] > 30 && out.p_rain[2] > 60);
  near(out.v.snow_step[1], 0);
  near(out.v.snow_step[2], 1.1);
  near(out.v.snow_rate[2], 1.1 / 1.5);
  assert.deepEqual(out.span, [0, 3, 3]);
});

test('an hour that had a temperature alone is whole with MWUK\'s, and no rain is counted twice', () => {
  const only = (x) => (h) => (h > 3 && h % 3 ? null : x);
  const b = steps(range(0, 9), { ...UKV, ...Object.fromEntries(['td2', 'wind10', 'gust10', 'mslp', 'tcc', 'lcc', 'mcc', 'hcc', 'precip_rate', 'precip_step'].map((k) => [k, only(UKV[k])])) },
    { spans: range(0, 9).map((h) => (h === 0 ? 0 : h > 3 && h % 3 === 0 ? 3 : 1)) });
  const out = layMwuk(b, mwuk(range(0, 9)));
  assert.deepEqual(out.span, [0, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
  near(out.v.precip_step.reduce((s, x) => s + (x || 0), 0), 9 * 0.8, 0.02);
  near(out.v.tcc[4], 80);
  /* with MWUK's steps three hours apart those hours stay a temperature alone, on its level */
  const far = layMwuk(b, mwuk([0, 3, 6, 9]));
  assert.equal(far.v.tcc[4], null);
  assert.equal(far.v.precip_step[4], null);
  near(far.v.t2[6], 7);
  assert.equal(far.span[6], 3);
  near(far.v.precip_step[6], 0.8);
});

test('a step\'s highest and lowest stay as far from its ends as the base has them', () => {
  const b = steps([0, 6, 12], { ...UKV, t2: 5, tmax_step: 8, tmin_step: 4.5 }, { model: 'mo_global' }), out = layMwuk(b, mwuk([0, 6, 12], { t2: (h) => (h === 12 ? 11 : 7) }));
  near(out.v.tmax_step[1], 10);
  near(out.v.tmin_step[1], 6.5);
  near(out.v.tmax_step[2], 14);                                // 3 above the warmer of 7 and 11
  near(out.v.tmin_step[2], 6.5);
  /* Inverness, 1 January 2027: the base falls from 0.9 to -3.2 with 1.5 in between, MWUK goes from 1.2 to 0.8 */
  const c = layMwuk(steps([0, 6], { ...UKV, t2: (h) => (h ? -3.2 : 0.9), tmax_step: 1.5, tmin_step: -3.5 }), mwuk([0, 6], { t2: (h) => (h ? 0.8 : 1.2) }));
  near(c.v.tmax_step[1], 1.8);
  near(c.v.tmin_step[1], 0.5);
  /* an hour the base has a step of three hours at: all of its hours count */
  const d = layMwuk(steps(range(0, 3), { ...UKV, t2: (h) => [8, 5, 5, 5][h], tmax_step: (h) => (h === 3 ? 8.4 : null) }, { spans: [0, 1, 1, 3] }), mwuk(range(0, 3), { t2: (h) => [9, 6, 6, 6][h] }));
  near(d.v.tmax_step[3], 9.4);
});

test('a gap in MWUK\'s own steps leaves the finer model\'s rain', () => {
  const b = steps(range(0, 4), { ...UKV, precip_step: 0.3 }), out = layMwuk(b, mwuk(range(0, 4), { precip_step: (h) => (h === 2 ? null : h ? 0.8 : null) }));
  near(out.v.precip_step[1], 0.8);
  near(out.v.precip_step[2], 0.3);
  near(out.v.precip_step[3], 0.8);
});

test('how far you can see and the chance of fog are MWUK\'s to the end of its fog', () => {
  const b = steps(range(0, 12), { ...UKV, vis: 20, fog: 44 });
  const by = (xs) => (h) => xs[h / 3] ?? null, out = layMwuk(b, mwuk([0, 3, 6, 9, 12], { vis: by([0.2, 0.8, 5]), fog_chance: by([50, 30, 4]) }));
  near(out.v.vis[0], 0.2); near(out.v.vis[3], 0.8); near(out.v.vis[6], 5);
  near(out.v.vis[1], 0.2 * 4 ** (1 / 3));                      // between two of its steps by its logarithm
  assert.deepEqual(out.v.fog.slice(0, 7), [50, 43, 37, 30, 21, 13, 4]);
  assert.deepEqual(out.v.vis.slice(7), Array(6).fill(20));     // its fog ends sooner than its rain: from there the other model's
  assert.deepEqual(out.v.fog.slice(7), Array(6).fill(44));
  assert.equal(out.mwuk.fog, true);
  assert.equal(layMwuk(b, mwuk(range(0, 12), { vis: 3 })).v.vis[5], 20);                       // a cube of before, without the chance: left alone
  const before = layMwuk(steps(range(-2, 2), { ...UKV, vis: 9 }), mwuk(range(0, 6), { vis: 1, fog_chance: 20 }));
  assert.deepEqual(before.v.vis, [9, 9, 1, 1, 1]);
  assert.deepEqual(before.v.fog, [null, null, 20, 20, 20]);    // the other model had none of its own
});

test('the chance of fog goes with the visibility when that is held to what is measured', () => {
  const py = fs.readFileSync(new URL('../tools/modeldata/mdata/fog.py', import.meta.url), 'utf8');
  const theirs = [...py.match(/^VIS_FOG = (.*)$/m)[1].matchAll(/\((-?[\d.]+), ([\d.]+)\)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  assert.deepEqual(FOG_AT, theirs);                            // the same numbers as the model's
  for (const [s, km] of FOG_AT) near(fogOf(km), s, 1e-9);
  const kms = range(1, 60).map((k) => k / 5);
  assert.ok(kms.every((km, i) => !i || fogOf(km) <= fogOf(kms[i - 1])) && fogOf(12) === fogOf(10) && fogOf(0.03) === FOG_AT[0][0]);
  assert.equal(fogHeld(20, 0.9, 0.9, 1), 20);                  // nothing measured otherwise
  assert.equal(fogHeld(null, 5, 0.3, 1), null);
  const now = fogHeld(6, 5, 0.3, 1), later = fogHeld(6, 5, 1.2, 4);
  assert.ok(now >= 55 && now > later && later > 6 && later < 20, `${now} ${later}`);           // fog that was not forecast: likely in the next hour, less so after
  assert.ok(fogHeld(1, 30, 0.3, 3) >= 26);                     // held under 1 km: at least the chance that goes with it
  assert.ok(fogHeld(40, 0.4, 8, 1) <= 2 && fogHeld(40, 0.4, 0.8, 4) < 40);                     // and none measured where it was forecast
  assert.ok(range(0, 100, 5).every((p) => { const q = fogHeld(p, 9, 0.1, 1); return q >= 0 && q <= 100; }));
});

test('mild air at the ground leaves no chance of snow, whatever it is like above', () => {
  const f = (t2, td2) => snowFits({ v: { snow_cond: [0, 3, 5, null], t2: Array(4).fill(t2), td2: Array(4).fill(td2) } }).v.snow_cond;
  assert.deepEqual(f(6, 4), [0, 0, 0, null]);                  // a wet bulb of 5.3
  assert.deepEqual(f(3, 2.4), [0, 1, 1, null]);
  assert.deepEqual(f(2.6, 1.4), [0, 2, 2, null]);
  assert.deepEqual(f(2, 1.4), [0, 3, 3, null]);
  assert.deepEqual(f(1, 0), [0, 3, 5, null]);
  assert.deepEqual(snowFits({ v: { t2: [6], td2: [4] } }).v.t2, [6]);
});

test('the layers of cloud go with the sky\'s', () => {
  assert.deepEqual(layersTo([40, 20, 10], 50, 25), [20, 10, 5]);
  assert.deepEqual(layersTo([40, 20, 0], 40, 80), [80, 40, 0]);
  assert.deepEqual(layersTo([0, 0, 0], 0, 70), [0, 70, 0]);
  assert.deepEqual(layersTo([30, 10, 10], 40, 0), [0, 0, 0]);
  assert.deepEqual(layersTo([null, 1, 1], 40, 0), [null, 1, 1]);
});
