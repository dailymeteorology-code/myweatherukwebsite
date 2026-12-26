/* What the Long Range page says about each of the five weeks ahead (src/components/modeldata/longrange/weekly.js).
   25 Dec 2026, the user: "Make each Long Range forecast and model much much better." The page must say in plain words
   what the week looks like, how sure that is and how often such forecasts were right, and claim nothing where they
   have been no better than expecting an average week. The maps here are made up. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { NO_GAIN, readers, anyNothing, weekAt, weekWords, weekSource, weekMade, sureness, weekDates, weekLabel, colourOf, WEEK_VARS } from '../src/components/modeldata/longrange/weekly.js';
import { PAL } from '../src/components/modeldata/longrange/lrCommon.js';

const grid = { lon0: -10, lat0: 60, d: 1, nx: 15, ny: 12, scale: 250, none: 255 };
const flat = (v, [lo, hi]) => Buffer.alloc(grid.nx * grid.ny, v == null ? 255 : Math.round(((v - lo) / (hi - lo)) * 250)).toString('base64');
const R = { t: [-8, 8], p: [-100, 300], p_mm: [0, 200], m: [-25, 25], z: [-30, 30], c: [0, 100] };
/* a week with the same numbers everywhere */
function data(k, w = {}, rec = { gain: 0.3, hit: 88, base: 62 }) {
  const week = { week: 1, from: '2026-12-25T00+00:00', to: '2027-01-01T00+00:00' };
  for (const [name, v] of Object.entries(w)) week[name] = flat(v, R[name] || R.c);
  const record = rec && { grid, tested: {}, [k]: { gain: [flat(rec.gain, [-0.05, 0.45])], gain_range: [-0.05, 0.45], hit: [flat(rec.hit, R.c)], base: [rec.base == null ? null : flat(rec.base, R.c)] } };
  return { grid, ranges: R, weeks: [week], ...(record ? { record } : {}) };
}
const UK = { pts: [[54, -2], [52, 0], [51, -3]] };
const says = (k, w, rec) => weekWords(k, weekAt(readers(data(k, w, rec), k)[0], UK));

test('a week in plain words: what, how sure, and how often such forecasts were right', () => {
  assert.deepEqual(says('t', { t: 2.496, t_up: 96, t_lo: 2, t_hi: 74 }), {
    title: 'Almost certainly warmer than normal, by about 2.5 °C', chance: 'The chance it is warmer than normal: 96%.',
    record: 'Right about warmer or colder than normal in 9 of 10 past weeks; a guess from recent years, in 6.' });
  assert.equal(says('t', { t: -1.472, t_up: 12, t_lo: 60, t_hi: 4 }).title, 'Very likely colder than normal, by about 1.5 °C');
  assert.equal(says('p', { p: 40, p_mm: 34.4, p_up: 72, p_lo: 8, p_hi: 40 }).title, 'Likely wetter than normal: about 34 mm, 140% of a normal week');
  assert.equal(says('p', { p: -60, p_mm: 8, p_up: 20, p_lo: 56, p_hi: 4 }).title, 'Likely drier than normal: about 8 mm, 40% of a normal week');
  assert.equal(says('m', { m: 6, m_up: 64 }).title, 'Leaning higher than normal, by about 6 hPa');
  assert.equal(says('z', { z: -12, z_up: 4 }).title, 'Almost certainly lower than normal, by about 12 dam');
});

test('the words go with the chance, and with nothing else', () => {
  assert.deepEqual([99, 95, 94, 85, 84, 70, 69, 58, 57, 50].map(sureness),
    ['Almost certainly', 'Almost certainly', 'Very likely', 'Very likely', 'Likely', 'Likely', 'Leaning', 'Leaning', null, null]);
  assert.equal(says('t', { t: 0.192, t_up: 54, t_lo: 20, t_hi: 24 }).title, 'No clear signal: it could go either way');
  assert.equal(says('t', { t: 0.064, t_up: 52, t_lo: 12, t_hi: 12 }).title, 'Close to normal is most likely');
  assert.equal(says('m', { m: 0.2, m_up: 64 }).title, 'No clear signal: it could go either way');   // "by about 0 hPa" says nothing
  assert.equal(says('t', { t: 6.4, t_up: 100, t_lo: 0, t_hi: 100 }).chance, 'The chance it is warmer than normal: 99%.');   // never certain
});

test('where past forecasts were no better than an average week, nothing is claimed', () => {
  const s = says('t', { t: 1.6, t_up: 74, t_lo: 6, t_hi: 40 }, { gain: 0, hit: 64, base: 64 });
  assert.equal(s.title, 'No better than the average here, this far ahead');
  assert.match(s.chance, /none is given/);
  assert.equal(s.record, 'Right about warmer or colder than normal in 6 of 10 past weeks, about as often as a guess from recent years.');
  assert.match(says('t', { t: 1.6, t_up: 74, t_lo: 6, t_hi: 40 }, { gain: 0, hit: 67, base: 64 }).record, /about as often as a guess/);
  assert.match(says('m', { m: -6, m_up: 30 }, { gain: 0.04, hit: 64, base: 52 }).record, /in 6 of 10 past weeks; a guess from recent years, in 5\.$/);
  const w = weekAt(readers(data('t', { t: 1.6 }, { gain: 0, hit: 64, base: 64 }), 't')[0], UK);
  assert.equal(w.nothing, true);
  assert.equal(weekAt(readers(data('t', { t: 1.6 }, { gain: 0.02, hit: 64, base: 64 }), 't')[0], UK).nothing, false);
  assert.ok(NO_GAIN > 0);
  // the key names the grey only where the map shows some
  const box = [-8, 50, 2, 59];
  assert.equal(anyNothing(data('t', { t: 1.6 }, { gain: 0, hit: 64, base: 64 }), 't', 0, box), true);
  assert.equal(anyNothing(data('t', { t: 1.6 }), 't', 0, box), false);
  assert.equal(anyNothing(data('t', { t: 1.6 }, null), 't', 0, box), false);
});

test('a number that rounds to nothing carries no sign', () => {
  assert.deepEqual(['m', 'z', 't', 'p'].map((k) => WEEK_VARS[k].fmt(-0.04)), ['0 hPa', '0 dam', '0.0 °C', '0%']);
  assert.deepEqual([WEEK_VARS.m.fmt(-6.6), WEEK_VARS.t.fmt(3.04), WEEK_VARS.p.fmt(37)], ['−7 hPa', '+3.0 °C', '+35%']);
});

test('the three chances are whole fives and make 100', () => {
  for (const [lo, hi] of [[2, 74], [0, 0], [33, 33], [48, 48], [97, 1], [1, 99], [55, 45]]) {
    const b = weekAt(readers(data('t', { t: 1, t_lo: lo, t_hi: hi }), 't')[0], UK).boxes;
    assert.equal(b.lo + b.mid + b.hi, 100);
    assert.ok([b.lo, b.mid, b.hi].every((x) => x % 5 === 0 && x >= 5), JSON.stringify(b));
  }
});

test('no forecast at a place, and the maps of before 25 December, are said and shown without a record', () => {
  assert.equal(says('t', { t: null }).title, 'No forecast here.');
  const old = says('t', { t: 2 }, null);
  assert.equal(old.record, null);
  assert.equal(old.chance, null);
  assert.match(old.title, /warmer than normal, by about 2\.0 °C$/);
  assert.deepEqual(readers(null, 't'), []);
});

test('the source line names what went into the maps, and nothing else', () => {
  const used = (t) => [1, 2, 3, 4, 5].map((w) => ({ t: t(w), p: w < 3 ? ['gefs', 'ecmwf'] : ['gefs'] }));
  const all = { run: '2026-12-26T00:00Z', run_late: '2026-12-25T00:00Z', record: {}, extended: { run: '2026-12-25', to: '2027-02-07' }, sea_days: 30, used: used((w) => (w < 3 ? ['gefs', 'ecmwf'] : ['gefs', 'extended'])) };
  assert.equal(weekSource(all, 't'), 'NOAA GEFS 26 Dec 00Z run (31 members, via AWS; weeks 3 to 5 from the 25 Dec run), with ECMWF\'s ensemble (50 members) for weeks 1 and 2, corrected on their past forecasts. '
    + 'Weeks 3 to 5: also ECMWF\'s extended range of 25 Dec (CC BY 4.0). Normal: ERA5, 1991–2020.');
  assert.equal(weekSource(all, 'p'), 'NOAA GEFS 26 Dec 00Z run (31 members, via AWS; weeks 3 to 5 from the 25 Dec run), with ECMWF\'s ensemble (50 members) for weeks 1 and 2, corrected on their past forecasts. Normal: ERA5, 1991–2020.');
  const alone = { ...all, run_late: all.run, extended: null, sea_days: 3, used: used(() => ['gefs']) };
  assert.equal(weekSource(alone, 't'), 'NOAA GEFS 26 Dec 00Z run (31 members, via AWS), corrected on their past forecasts. Normal: ERA5, 1991–2020.');
  assert.equal(weekSource({ run: all.run }, 't'), 'NOAA GEFS 26 Dec 00Z run (31 members, via AWS). Normal: 1991–2020.');   // the maps of before 25 December
  // and the 'i' says the same of how they are made
  const say = (d, k) => weekMade(d, k).join(' ');
  assert.match(say(all, 't'), /weeks 3 to 5 ECMWF's extended range is added.*about two thirds of it by week 5.*The climate has warmed.*over the seas near by/s);
  for (const s of [say(all, 'p'), say(alone, 't')]) { assert.doesNotMatch(s, /extended range|two thirds|over the seas/); assert.match(s, /less than half of it by week 5/); }
  assert.match(say(alone, 't'), /The climate has warmed/);
  assert.doesNotMatch(say(all, 'p'), /The climate has warmed/);
});

test('a week is named by its days, and the colours run the right way', () => {
  assert.equal(weekLabel(data('t').weeks[0]), 'Week 1 · 25–31 Dec');
  assert.deepEqual(weekDates({ from: '2026-12-31T00+00:00', to: '2027-01-07T00+00:00' }), ['31 Dec–', '6 Jan']);
  for (const k of Object.keys(WEEK_VARS)) assert.deepEqual(colourOf(k)(0), PAL[k](0));
  const [r, , b] = colourOf('t')(5), [r2, , b2] = colourOf('t')(-5);
  assert.ok(r > b && b2 > r2);
});
