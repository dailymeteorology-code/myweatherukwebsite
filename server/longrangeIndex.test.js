/* What the NAO and AO forecast says (src/components/modeldata/longrange/indices.js), worked out from what the server sends. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { one, ready, daysGood, sideOf, indexWords, dayWords, ukRows, EIGHT } from '../src/components/modeldata/longrange/indices.js';

const rec = { hit: [90.4, 73.9, 59.5, 50.1, 50.1], base: [54.4, 53.9, 53.9, 51.2, 50] };
const wk = (week, index, up, nothing = false) => ({ week, index, sd: 0.5, up, nothing });
const D = { days: ['2026-12-26', '2026-12-27', ...Array.from({ length: 34 }, (_, i) => new Date(Date.UTC(2026, 11, 28 + i)).toISOString().slice(0, 10))],
  nao: { line: [[0.75, 0], [1.29, 0.29], ...Array.from({ length: 33 }, () => [0.4, 0.8]), null], weeks: [wk(1, 1.16, 100), wk(2, 0.59, 87), wk(3, 0.35, 68.1), wk(4, 0.27, 63.7, true), wk(5, 0.18, 59.2, true)] } };

test('the way it was sent until 26 Dec 2026 is not taken for a forecast', () => {
  assert.equal(ready({ nao: { members: [[1, 2]], mean: [1], day0: 1 } }, 'nao'), false);
  assert.equal(ready(null, 'nao'), false);
  assert.equal(ready(D, 'nao'), true);
  assert.equal(ready(D, 'ao'), false);
});

test('an index is written to one decimal, and nothing is never a plus or a minus', () => {
  assert.deepEqual([1.16, 0.04, -0.04, 0, -0.75, 0.05, -1.25].map(one), ['+1.2', '0.0', '0.0', '0.0', '−0.8', '+0.1', '−1.3']);
});

test('a week says which way, how sure and how much', () => {
  assert.deepEqual(indexWords(wk(1, 1.16, 100), rec), { title: 'Almost certainly positive, around +1.2', chance: 'The chance it is positive: 99%.',
    record: 'Right about positive or negative in 9 of 10 past weeks; a guess from recent years, in 5.' });
  assert.equal(indexWords(wk(2, -0.75, 25.5), rec).title, 'Likely negative, around −0.8');
  assert.equal(indexWords(wk(2, -0.75, 25.5), rec).chance, 'The chance it is negative: 75%.');
  assert.equal(indexWords(wk(2, 0.1, 55), rec).title, 'No clear signal: it could go either way');
  assert.match(indexWords({ week: 2 }, rec).title, /not in the newest run/);
});

test('where past forecasts were no better than the average, none is given', () => {
  const w = indexWords(wk(4, 0.27, 63.7, true), rec);
  assert.equal(w.title, 'No better than the average, this far ahead');
  assert.match(w.chance, /none is given/);
  assert.equal(w.record, 'Right about positive or negative in 5 of 10 past weeks, about as often as a guess from recent years.');
  assert.doesNotMatch(Object.values(w).join(' '), /0\.3|64|chance it is/);
  assert.equal(sideOf(wk(4, 0.27, 90, true)), null);
  assert.equal(daysGood(D.nao), 21);
  assert.equal(daysGood({ weeks: [{ week: 1 }] }), 0);
});

test('which side a week is on, only where there is a lean', () => {
  assert.equal(sideOf(wk(1, 1, 90)), 'pos');
  assert.equal(sideOf(wk(1, -1, 10)), 'neg');
  assert.equal(sideOf(wk(1, 0.1, 52)), null);
  assert.equal(sideOf(undefined), null);
});

test('a day of the chart says its own numbers', () => {
  assert.equal(dayWords(D, 'nao', 0), 'Sat 26 Dec: +0.8, where the forecast starts');
  assert.equal(dayWords(D, 'nao', 1), `Sun 27 Dec: around +1.3; 8 times in 10 between +${(1.29 - EIGHT * 0.29).toFixed(1)} and +${(1.29 + EIGHT * 0.29).toFixed(1)}`);
  assert.match(dayWords(D, 'nao', 25), /no better than the average, this far ahead$/);
  assert.equal(dayWords(D, 'nao', 35), null);
});

test('what such weeks have meant for the UK, from the fitted file itself', () => {
  const fit = JSON.parse(readFileSync(new URL('../tools/modeldata/mdata/lr_index.json', import.meta.url), 'utf8'));
  const jan = ukRows(fit.nao.uk, 1);
  assert.deepEqual(jan.rows.map((r) => r.name), ['Temperature', 'Rain', 'Wind']);
  assert.match(jan.rows[0].pos, /^warmer in [67] of 10$/);
  assert.match(jan.rows[0].neg, /^colder in [789] of 10$/);
  assert.match(jan.rows[2].neg, /^calmer in [789] of 10$/);
  for (const k of ['nao', 'ao']) for (let m = 1; m <= 12; m++) for (const r of ukRows(fit[k].uk, m).rows) for (const s of ['pos', 'neg']) {
    assert.match(r[s], /^(no clear difference|(warmer|colder|wetter|drier|windier|calmer) in ([6-9]|10) of 10)$/);
    assert.equal(r.clear[s], r[s] !== 'no clear difference');
  }
  assert.equal(ukRows(null, 1), null);
});

/* 26 Dec 2026: the El Niño chart went blank when the NAO's was moved out of its file and two colours went with it. The
   build does not notice a name that is not there; this does (with the parser the build brings along). */
test('no file of the Long Range page uses a name that is not there', async (T) => {
  let parse, traverse;
  try { ({ parse } = await import('@babel/parser')); const x = (await import('@babel/traverse')).default; traverse = x.default || x; } catch { return T.skip('no parser here'); }
  const known = new Set([...Object.getOwnPropertyNames(globalThis), 'window', 'document', 'localStorage', 'Image', 'ImageData', 'ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame', 'XMLSerializer', 'VideoEncoder', 'VideoFrame', 'MediaRecorder', 'undefined']);
  const dir = new URL('../src/components/modeldata/', import.meta.url);
  const files = ['LongRange.jsx', 'Seasonal.jsx', ...readdirSync(new URL('longrange/', dir)).map((f) => `longrange/${f}`)];
  assert.ok(files.length > 10);
  for (const f of files) {
    traverse(parse(readFileSync(new URL(f, dir), 'utf8'), { sourceType: 'module', plugins: ['jsx'] }), {
      Program(p) { assert.deepEqual(Object.keys(p.scope.globals).filter((n) => !known.has(n)), [], f); },
    });
  }
});
