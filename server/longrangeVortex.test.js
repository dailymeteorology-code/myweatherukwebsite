/* What the polar vortex's page says (src/components/modeldata/longrange/vortex.js): node --test server/longrangeVortex.test.js
   26 Dec 2026, the user: "Make each Long Range forecast and model much much better." */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ready, shownOf, wind, pct, normalAt, vortexWords, fiveWords, nowWords, breakdownNews } from '../src/components/modeldata/longrange/vortex.js';

const rec = { hit: [97, 93, 83, 74, 69], base: [56, 50, 57, 50, 58] };
const plain = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v && v.replace(/\u00a0/g, ' ')]));   // a number and its unit stay on one line
const wk = (o = {}) => ({ week: 4, from: '2027-01-16T00:00Z', to: '2027-01-23T00:00Z', u: 19.3, normal: 29.3, sd: 12.1, weaker: 79.4, rev: 15.8, usual: 9.7, season: true, ...o });

test('a week in plain words: how strong, how sure, the chance of a breakdown, and how often such forecasts were right', () => {
  assert.deepEqual(plain(vortexWords(wk(), rec)), {
    title: 'Likely weaker than normal, around 19 m/s',
    chance: 'Normal for the week is 29 m/s. The chance it is weaker than that: 79%.',
    breakdown: 'Chance that the winds are reversed in the week: 16%. Usual at this time of year: 10%.',
    record: 'Right about weaker or stronger than normal in 7 of 10 past weeks; a guess from recent years, in 5.' });
});

test('a stronger vortex is said the other way round, and a sure week is never "10 of 10"', () => {
  const s = plain(vortexWords(wk({ week: 1, u: 48, normal: 33, sd: 1.6, weaker: 0, rev: 0, usual: 7 }), rec));
  assert.equal(s.title, 'Almost certainly stronger than normal, around 48 m/s');
  assert.match(s.chance, /The chance it is stronger than that: 99%\.$/);
  assert.match(s.breakdown, /in the week: under 1%\./);
  assert.match(s.record, /in over 9 of 10 past weeks; a guess from recent years, in 6\.$/);
});

test('close to normal, and no signal, are said as such', () => {
  assert.equal(plain(vortexWords(wk({ week: 1, u: 34.1, normal: 34.4, sd: 1.6, weaker: 57 }), rec)).title, 'Close to normal, around 34 m/s');
  assert.equal(vortexWords(wk({ week: 5, u: 30, normal: 31, sd: 13.5, weaker: 53 }), rec).title, 'No clear signal: it could go either way');
});

test('out of season, winds that reverse are the season\'s', () => {
  const s = plain(vortexWords(wk({ season: false, usual: null, rev: 80, u: -6, normal: -5, sd: 4, weaker: 60 }), rec));
  assert.equal(s.title, 'Close to normal, around −6 m/s');
  assert.match(s.breakdown, /^The vortex fades every spring/);
});

test('chances and winds are written as they are', () => {
  assert.deepEqual([0, 0.6, 1, 15.8, 99.4].map(pct), ['under 1%', 'under 1%', '1%', '16%', 'over 99%']);
  assert.deepEqual([-0.3, -3.6, 0.2, 38.3].map(wind), ['0', '−4', '0', '38']);
});

test('the five weeks in one sentence, to their last day', () => {
  assert.equal(fiveWords({ to: '2027-01-30T00:00Z', rev: 40.7, usual: 22 }), 'Chance of a breakdown by 29 Jan: 41%. Usual over five weeks at this time of year: 22%.');
  assert.equal(fiveWords(null), null);
});

test('where it stands today, against the normal for the day', () => {
  const n = Array.from({ length: 365 }, (_, i) => i / 10);
  assert.equal(normalAt(n, Date.UTC(2026, 0, 1)), 0);
  assert.equal(normalAt(n, Date.UTC(2028, 11, 31)), 36.4);              // a leap year's last day
  const v = (u) => ({ normal: n, analysis: [['2026-12-24', 30], ['2026-12-26', u]] });
  assert.equal(nowWords(v(38.3)), 'Measured on 26 Dec: 38 m/s, 2 above the normal for the day.');
  assert.equal(nowWords(v(36)), 'Measured on 26 Dec: 36 m/s, the normal for the day.');
  assert.equal(nowWords(v(-2.7)), 'Measured on 26 Dec: −3 m/s. The winds are reversed.');
  assert.equal(nowWords({ analysis: [] }), null);
});

test('data without the new outlook is known as such', () => {
  assert.equal(ready({ gefs: { members: [[1]] } }), false);
  assert.equal(ready(undefined), false);
  assert.equal(ready({ outlook: { weeks: [wk()], members: [[1]] } }), true);
});

/* 1 Jan 2027, the user: "extend the polar vortex forecast as far as possible and use the ECMWF" */
const ec = (o = {}) => ({ model: 'ECMWF', weeks: [1], members: [[1]], five: { to: '2027-02-15T00:00Z', rev: 93, below: 93, when: ['2027-01-16', '2027-01-18', '2027-01-30'] }, uk: { after: { cold: 60 }, usual: { cold: 47 } }, ...o });

test('ECMWF\'s forecast is the one shown, and GEFS\'s stands in for it', () => {
  const gefs = { weeks: [1], members: [[2]] };
  assert.equal(shownOf({ ecmwf: ec(), outlook: gefs }).model, 'ECMWF');
  assert.equal(shownOf({ ecmwf: null, outlook: gefs }), gefs);
  assert.equal(shownOf({ ecmwf: { weeks: [], members: [] }, outlook: gefs }), gefs);
  assert.equal(shownOf({ gefs: { members: [[1]] } }), null);
  assert.equal(ready({ ecmwf: ec() }), true);
});

test('ECMWF\'s 46 days in two sentences: how likely a breakdown is, and when', () => {
  assert.equal(fiveWords(ec().five), 'Chance of a breakdown by 14 Feb: 93%. Most likely around 18 Jan: 8 in 10 of the forecasts that have one put it between 16 Jan and 30 Jan.');
  assert.equal(fiveWords({ to: '2027-02-15T00:00Z', rev: 4, below: 4 }), 'Chance of a breakdown by 14 Feb: 4%.');   // too few to say when
  assert.equal(fiveWords({ ...ec().five, when: ['2027-01-18', '2027-01-18', '2027-01-18'] }), 'Chance of a breakdown by 14 Feb: 93%. Most likely around 18 Jan.');
});

test('the outlooks point to the vortex when a breakdown is likely, and only then', () => {
  const s = breakdownNews({ ecmwf: ec() });
  assert.match(s[0], /^ECMWF gives a 93% chance .* by 14 Feb: a breakdown of the polar vortex\. Most likely around 18 Jan\.$/);
  assert.match(s[1], /very cold week within six weeks 6 times in 10; usually it is 5 in 10/);
  assert.equal(breakdownNews({ ecmwf: ec({ five: { ...ec().five, rev: 59 } }) }), null);
  assert.equal(breakdownNews({ ecmwf: ec({ five: null }) }), null);
  assert.equal(breakdownNews(undefined), null);
});
