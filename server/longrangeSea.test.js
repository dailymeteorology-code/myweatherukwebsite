/* What the sea temperature page says (src/components/modeldata/longrange/sea.js): node --test server/longrangeSea.test.js
   26 Dec 2026, the user: "Make each Long Range forecast and model much much better." */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ready, one, diff, steps, stepLabel, readers, seaOf, warmer, seaWords, pointWords, SEAS } from '../src/components/modeldata/longrange/sea.js';

const plain = (s) => s.replace(/ /g, ' ');
const words = (...a) => { const w = seaWords(...a); return { title: plain(w.title), lines: w.lines.map(plain) }; };
/* a small map of 3 x 4 boxes, the last column land; every value the same but for that */
const NX = 4, NY = 3;
const bytes = (v, [lo, hi]) => Buffer.from(Array.from({ length: NX * NY }, (_, i) => (i % NX === NX - 1 ? 255 : Math.round(((v - lo) / (hi - lo)) * 250)))).toString('base64');
const RANGE = [-5, 5], ABS = [-2, 32], SPREAD = [0, 2.5];
const obs = (from, to, a, b) => ({ kind: 'obs', from, to, a: bytes(a, RANGE), b: bytes(b, ABS) });
const fc = (month, a, b, sd) => ({ kind: 'fcst', month, a: bytes(a, RANGE), b: bytes(b, ABS), sd: bytes(sd, SPREAD) });
const S = {
  init: '2026120800', grid: { lon0: -4, lat0: 56, d: 1, nx: NX, ny: NY, scale: 250, none: 255 }, range: RANGE, abs: ABS, spread: SPREAD,
  frames: [obs('2026-12-12', '2026-12-18', 0.6, 9.6), obs('2026-12-19', '2026-12-25', 0.8, 9.4), fc('202701', 0.6, 8, 0.5), fc('202702', 0.4, 7.2, 0.6)],
  seas: [{ id: 'uk', box: [49, -11, 61, 3], year: [['2026-12-15', 0.62, 9.1], ['2026-12-22', 0.81, 8.6]], normal: [['2026-12-15', 9.1], ['2026-12-22', 8.6], ['2027-02-15', 6.8]],
    months: [{ ym: '202701', v: 0.62, n: 7.4, sd: 0.3, hit: 88, base: 86 }, { ym: '202702', v: 0.4, n: 6.8, sd: 0.4, hit: 81, base: 92 }], rank: { ym: '202611', place: 2, warm: true, since: 1982 } }],
};

test('ready only with the seas, the water and how far off it may be', () => {
  assert.equal(ready(S), true);
  assert.equal(ready({ ...S, seas: [] }), false);
  assert.equal(ready({ ...S, frames: S.frames.map(({ sd, ...f }) => f) }), false);            // what the server sent before
  assert.equal(ready(undefined), false);
});

test('the tiles are now and the months', () => {
  assert.deepEqual(steps(S).map(stepLabel), ['Measured, 19 Dec–25 Dec', 'Forecast, January 2027', 'Forecast, February 2027']);
});

test('a sea: its own numbers, and its own record', () => {
  const z = seaOf(S, readers(S), { id: 'uk' });
  assert.deepEqual(z.at.map((c) => +c.b.toFixed(2)), [9.41, 8.02, 7.2]);
  assert.deepEqual(z.year.at(-1), { day: '2026-12-22', v: 9.41, n: 8.6 });
  assert.equal(z.at[1].hit, 88);
  assert.equal(z.normal.length, 3);
});

test('a place at sea is read from the maps, and has no record; land has nothing', () => {
  const z = seaOf(S, readers(S), { id: 'pt', lat: 55, lon: -3 });
  assert.ok(Math.abs(z.at[0].v - 0.8) < 0.03 && Math.abs(z.at[0].b - 9.4) < 0.08 && Math.abs(z.at[1].sd - 0.5) < 0.01);
  assert.equal(z.at[1].hit, undefined);
  assert.equal(z.rank, null);
  assert.deepEqual(z.year.map((p) => p.day), ['2026-12-15', '2026-12-22']);
  assert.equal(seaOf(S, readers(S), { id: 'pt', lat: 40, lon: 20 }), null);
  assert.deepEqual(seaWords(S.frames[1], null), { title: 'Land, or no value there.', lines: [] });
});

test('the newest week in plain words', () => {
  const z = seaOf(S, readers(S), { id: 'uk' });
  assert.deepEqual(words(S.frames[1], z.at[0], z.rank), { title: '0.8 °C warmer than normal', lines: ['The water is 9.4 °C.', 'The normal for the time of year is 8.6 °C.', 'The second warmest November since 1982.'] });
  assert.equal(words(S.frames[1], { v: -1.24, b: 7.4, n: 8.6 }, null).title, '1.2 °C colder than normal');
  assert.deepEqual(words(S.frames[1], { v: 0.12, b: 8.7, n: 8.6 }, { ym: '202611', place: 1, warm: false, since: 1982 }), { title: 'Close to normal', lines: ['The water is 8.7 °C.', 'The normal for the time of year is 8.6 °C.', 'The coldest November since 1982.'] });
});

test('a month in plain words: how sure, how far off it may be, how often such forecasts were right', () => {
  const z = seaOf(S, readers(S), { id: 'uk' });
  assert.deepEqual(words(S.frames[2], z.at[1]), { title: 'Almost certainly warmer than normal, by about 0.6 °C', lines: ['The water: around 8.0 °C.', '8 times in 10 between 7.6 and 8.4 °C.',
    'Right about warmer or colder than normal in 9 of 10 past forecasts, about as often as a guess from recent years.'] });
  assert.match(words(S.frames[3], z.at[2]).title, /^Likely warmer than normal, by about 0\.4 °C$/);
  assert.match(words(S.frames[3], z.at[2]).lines[2], /in 8 of 10 past forecasts; a guess from recent years, in 9\.$/);
  assert.equal(words(S.frames[2], { v: 0.03, b: 7, n: 7, sd: 0.5 }).title, 'No clear signal: it could go either way');
  assert.equal(words(S.frames[2], { v: 0.03, b: 7, n: 7, sd: 0.5 }).lines.length, 2);                   // a place has no record of its own
  assert.match(words(S.frames[2], { v: -0.6, b: 7, n: 7.6, sd: 0.5 }).title, /^Very likely colder than normal, by about 0\.6 °C$/);
});

test('the chance of warmer, and numbers that are never "-0.0"', () => {
  assert.deepEqual([0, 0.5, -0.5, 1].map((x) => Math.round(warmer(x, 0.5))), [50, 84, 16, 98]);
  assert.deepEqual([one(-1.24), one(-0.02), diff(0.04), diff(-0.31)], ['−1.2', '0.0', '0.0', '−0.3']);
});

test('a point of the chart', () => {
  assert.equal(plain(pointWords({ kind: 'month', ym: '202701', v: 8.02, sd: 0.3 })), 'January 2027: around 8.0 °C; 8 times in 10 between 7.6 and 8.4 °C');
  assert.equal(plain(pointWords({ kind: 'week', day: '2026-12-22', v: 9.41, n: 8.6 })), 'Measured in the week of 22 Dec: 9.4 °C (+0.8)');
});

test('every sea the server names has a name on the page', async () => {
  const { readFileSync } = await import('node:fs');
  const fit = JSON.parse(readFileSync(new URL('../tools/modeldata/mdata/lr_sst.json', import.meta.url), 'utf8'));
  assert.deepEqual(fit.seas.map((s) => s.id).filter((id) => !SEAS[id]), []);
});
