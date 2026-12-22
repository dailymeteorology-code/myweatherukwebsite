// node --test server/dayRecord.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dayrec-'));
process.env.DAYREC_DATA = DIR;
const { monthAt, rowNear, districtNear, areaDays, usualOf, daysAt, parseSeries, mountDayRecord, addDays } = await import('./dayRecord.js');

/* a small record in tools/dayrecord/build.py's format: three cells; each number says whose it is */
const NX = 1042, CELLS = [500 * NX + 700, 500 * NX + 701, 520 * NX + 710];
fs.writeFileSync(path.join(DIR, 'cells.bin'), Buffer.concat([Buffer.from(new Uint32Array([CELLS.length, ...CELLS]).buffer), Buffer.from([1, 1, 0]), Buffer.from([3, 4, 0])]));
function month(mo, n, tweak = () => {}) {
  const days = Array.from({ length: n }, (_, k) => `${mo}-${String(k + 1).padStart(2, '0')}`);
  const a = new Int16Array(CELLS.length * 3 * n);
  for (let c = 0; c < CELLS.length; c++) for (let f = 0; f < 3; f++) for (let k = 0; k < n; k++) a[(c * 3 + f) * n + k] = c * 1000 + f * 100 + k + 1;
  tweak(a, n);
  let h = JSON.stringify({ record: 1, month: mo, days, fields: ['tmax', 'tmin', 'rain'], cells: CELLS.length, areas: { UK: days.map((_, k) => (k === 3 ? [null, null, null] : [k + 0.5, k, 1])) } });
  while ((4 + h.length) % 8) h += ' ';
  const n4 = Buffer.alloc(4);
  n4.writeUInt32LE(h.length);
  fs.writeFileSync(path.join(DIR, `days-${mo}.bin`), Buffer.concat([n4, Buffer.from(h), Buffer.from(a.buffer)]));
}
month('2026-11', 30);
month('2026-12', 20, (a, n) => { a[(1 * 3 + 2) * n + 4] = -32768; for (let f = 0; f < 3; f++) a[(1 * 3 + f) * n + 9] = -32768; });

test('a place reads its own cell, in tenths', () => {
  assert.equal(rowNear(500, 701), 1);
  assert.equal(rowNear(521, 711), 2, 'the nearest cell, within two');
  assert.equal(rowNear(530, 720), null, 'nothing out at sea');
  const m = monthAt('2026-12', 1);
  assert.deepEqual(m.get('2026-12-01'), [100.1, 110.1, 120.1]);
  assert.deepEqual(m.get('2026-12-05'), [100.5, 110.5, null], 'a day without its rain');
  assert.equal(monthAt('2026-10', 1).size, 0, 'a month that is not there');
});

test('days run on across months, and the site’s own archive only fills what the record lacks', () => {
  const asked = [];
  const days = daysAt({ row: 1, from: '2026-11-29', to: '2026-12-31', today: '2026-12-22', observed: (d) => { asked.push(d); return d === '2026-12-21' ? [8.1, 5.2, 0] : d === '2026-12-22' ? [6, 4, 1.2] : null; } });
  assert.deepEqual(days[0], ['2026-11-29', 102.9, 112.9, 122.9]);
  assert.deepEqual(days.at(-2), ['2026-12-21', 8.1, 5.2, 0]);
  assert.deepEqual(days.at(-1), ['2026-12-22', 6, 4, 1.2, 1], 'today is marked as so far');
  assert.deepEqual(asked, ['2026-12-10', '2026-12-21', '2026-12-22']);
  assert.ok(!days.some(([d]) => d === '2026-12-10'), 'a day nobody measured is left out');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

test('an area’s days, and the climate district of a place', () => {
  assert.equal(districtNear(500, 700), 'East_Anglia');
  assert.equal(districtNear(501, 703), 'Midlands');
  assert.equal(districtNear(520, 710), null, 'its own cell is in no district, and none is near');
  const d = areaDays('UK', '2026-11-29', '2026-12-05');
  assert.deepEqual(d.map((x) => x[0]), ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-05']);
  assert.deepEqual(d[2], ['2026-12-01', 0.5, 0, 1]);
  assert.deepEqual(areaDays('Wales', '2026-11-29', '2026-12-05'), []);
});

test('the average of 1991 to 2020, only where the years are there', () => {
  const years = {};
  for (let y = 1980; y <= 2024; y++) years[y] = { tmax: Array(12).fill(y >= 1991 && y <= 2020 ? 10 : 99), tmin: Array(12).fill(null), rain: Array(12).fill(60.5) };
  const u = usualOf(years);
  assert.equal(u.tmax[0], 10);
  assert.equal(u.tmin[5], null);
  assert.equal(u.rain[11], 60.5);
});

test('the Met Office’s series, with the months not in yet left empty', () => {
  const y = parseSeries(`England Mean daily maximum temp\nLast updated 01-Dec-2026 10:57\n\nyear    jan    feb    mar    apr    may    jun    jul    aug    sep    oct    nov    dec     win     spr     sum     aut     ann
2025    6.7    8.2   12.3   15.4   18.1   21.9   23.4   22.9   18.0   14.5   10.7    9.6    7.77   15.27   22.75   14.42   15.17
2026    6.9    9.8   12.0   15.1   18.4   22.0   24.0   23.1   19.0   15.2   10.1           8.80   15.20   23.05   14.80        `);
  assert.deepEqual(y[2025], [6.7, 8.2, 12.3, 15.4, 18.1, 21.9, 23.4, 22.9, 18, 14.5, 10.7, 9.6]);
  assert.equal(y[2026][10], 10.1);
  assert.equal(y[2026][11], null, 'December is not the winter figure beside it');
  assert.deepEqual(parseSeries('<html>'), {});
});

test('the address answers for a place, and says no to one outside', async () => {
  const routes = {};
  mountDayRecord({ get: (p, f) => { routes[p] = f; } }, { cellOf: () => [500, 700], sync: false });
  const ask = (query) => { let code = 200, body; routes['/api/location/days']({ query }, { set() {}, status(c) { code = c; return this; }, json(b) { body = b; return this; } }); return { code, body }; };
  const { body } = ask({ lat: '52.6', lon: '1.3', from: '2026-11-01', to: '2026-11-30' });
  assert.equal(body.days.length, 30);
  assert.deepEqual(body.days[2], ['2026-11-03', 0.3, 10.3, 20.3]);
  assert.equal(ask({ lat: '40', lon: '1.3' }).code, 400);
  assert.equal(ask({ lat: 'x', lon: '1.3' }).code, 400);
  assert.equal(ask({ lat: '52.6', lon: '1.3', from: 'rubbish', to: '2026-02-31' }).body.first, '2025-01-01');
});
