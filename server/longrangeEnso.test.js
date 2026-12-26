/* What the El Nino page says (src/components/modeldata/longrange/enso.js): node --test server/longrangeEnso.test.js
   26 Dec 2026, the user: "Make each Long Range forecast and model much much better." */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ready, deg, pct, sideOf, strength, chances, monthWords, nowWords, aheadWords, pointWords, ukRows } from '../src/components/modeldata/longrange/enso.js';

const rec = { hit: [83, 84, 78, 74, 68, 67, 68, 67], base: [82, 69, 60, 51, 44, 40, 40, 36] };
const plain = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v && v.replace(/\u00a0/g, ' ')]));
const mo = (o = {}) => ({ ym: '202703', v: 2.07, sd: 0.31, nino: 100, nina: 0, strong: 96.9, ...o });

test('a month in plain words: which, how sure, how far off it may be, and how often such forecasts were right', () => {
  assert.deepEqual(plain(monthWords(mo(), rec, 2)), {
    title: 'Almost certainly El Niño, around +2.1 °C',
    range: '8 times in 10 between +1.7 and +2.5 °C.',
    strong: 'Chance of a strong El Niño: 97%.',
    record: 'Right about El Niño, neutral or La Niña in 8 of 10 past forecasts; saying that it stays as it is, in 6.' });
  assert.match(monthWords(mo(), rec, 0).record, /in 8 of 10 past forecasts, about as often as saying that it stays as it is\.$/);
  assert.equal(monthWords(mo(), undefined, 0).record, null);
});

test('neutral, La Nina and a month that could go either way are said as such', () => {
  const s = plain(monthWords(mo({ v: 0.1, sd: 0.4, nino: 15.9, nina: 6.7, strong: 0.1 }), rec, 6));
  assert.equal(s.title, 'Likely neutral, around +0.1 °C');
  assert.equal(s.strong, null);
  assert.equal(plain(monthWords(mo({ v: -1.2, sd: 0.4, nino: 0, nina: 96, strong: 22 }), rec, 3)).title, 'Almost certainly La Niña, around −1.2 °C');
  assert.equal(plain(monthWords(mo({ v: -1.2, sd: 0.4, nino: 0, nina: 96, strong: 22 }), rec, 3)).strong, 'Chance of a strong La Niña: 22%.');
  assert.equal(plain(monthWords(mo({ v: 0.4, sd: 0.56, nino: 43, nina: 5, strong: 2 }), rec, 6)).title, 'It could go either way, around +0.4 °C');
});

test('the three chances make 100, and none is ever said to be nothing or certain', () => {
  const c = chances({ nino: 38.7, nina: 6.7 });
  assert.equal(Math.round(c.nino + c.none + c.nina), 100);
  assert.deepEqual([0, 0.4, 38.7, 99.6, 100].map(pct), ['under 1%', 'under 1%', '39%', 'over 99%', 'over 99%']);
});

test('how strong it is, and a value that is never "+0.0"', () => {
  assert.deepEqual([3.6, 1.6, 1.0, 0.5, 0.4, -0.4, -0.7, -1.2, -1.9, -2.6].map(strength),
    ['a very strong El Niño', 'a strong El Niño', 'a moderate El Niño', 'a weak El Niño', 'neutral', 'neutral', 'a weak La Niña', 'a moderate La Niña', 'a strong La Niña', 'a very strong La Niña']);
  assert.deepEqual([0.02, -0.04, 0.05, -1.25, 3].map(deg), ['0.0', '0.0', '+0.1', '−1.3', '+3.0']);
  assert.deepEqual([0.5, 0.4, -0.5].map(sideOf), ['nino', 'none', 'nina']);
});

const months = (side) => ['202701', '202702', '202703', '202704'].map((ym, i) => ({ ym, v: 1, sd: 0.3, nino: 0, nina: 0, strong: 0, ...side[i] }));
test('where it stands: the newest week, and whether it is the strongest there has been', () => {
  const o = { week: ['2026-12-16', 3.6], since: 1981, top: [{ years: '2026/27', day: '2026-12-09', v: 3.6 }, { years: '2015/16', day: '2015-11-18', v: 3 }] };
  assert.deepEqual(nowWords(o), ['Measured in the week of 16 Dec: +3.6 °C, a very strong El Niño.', 'The strongest since weekly measurements began in 1981.']);
  assert.equal(nowWords({ ...o, top: [{ years: '2015/16', day: '2015-11-18', v: 3 }] }).length, 1);
  assert.equal(nowWords({ week: ['2026-12-16', 0.2], since: 1981, top: null })[0], 'Measured in the week of 16 Dec: +0.2 °C, neutral.');
});

test('where it is going: when it is most likely over, or how long it lasts', () => {
  const nino = (p) => months(p.map((x) => ({ nino: x }))), at = (v, ms) => ({ week: ['2026-12-16', v], months: ms });
  assert.equal(aheadWords(at(1.2, nino([100, 90, 49, 30]))), 'El Niño will most likely be over by March 2027.');
  assert.equal(aheadWords(at(1.2, nino([100, 90, 80, 70]))), 'El Niño will most likely last to April 2027 at least.');
  assert.equal(aheadWords(at(-1.2, months([{ nina: 80 }, { nina: 40 }, { nina: 20 }, { nina: 10 }]))), 'La Niña will most likely be over by February 2027.');
  assert.equal(aheadWords(at(0.1, nino([10, 30, 55, 62]))), 'El Niño is more likely than not by March 2027.');
  assert.equal(aheadWords(at(0.1, months([{ nina: 10 }, { nina: 51 }, { nina: 55 }, { nina: 60 }]))), 'La Niña is more likely than not by February 2027.');
  assert.equal(aheadWords(at(0.1, nino([10, 20, 30, 40]))), 'Neither El Niño nor La Niña is likely by April 2027.');
});

test('a point of the chart', () => {
  assert.equal(pointWords({ kind: 'week', day: '2026-11-25', v: 3.4 }), 'Measured in the week of 25 Nov: +3.4 °C');
  assert.equal(pointWords({ kind: 'month', ym: '202704', v: 1.67, sd: 0.33 }), 'April 2027: around +1.7 °C; 8 times in 10 between +1.2 and +2.1 °C');
});

test('what such winters have meant: only where the record shows a difference', () => {
  const rows = ukRows({ nino: 21, nina: 33, since: 1950, rows: [{ when: 'nd', v: 'p', nino: 67, nina: 36 }, { when: 'jm', v: 't', nino: null, nina: null }] });
  assert.deepEqual([rows[0].name, rows[0].nino, rows[0].nina], ['November and December: rain', 'wetter in 7 of 10 winters', 'drier in 6 of 10 winters']);
  assert.deepEqual([rows[1].name, rows[1].nino, rows[1].clear.nina], ['January to March: temperature', 'no clear difference', false]);
  assert.equal(ukRows(null), null);
});

test('data without the new forecast is known as such', () => {
  assert.equal(ready({ models: [{}], mean: [1] }), false);
  assert.equal(ready({ outlook: { week: ['2026-12-16', 3.6], months: [mo()] } }), true);
});
