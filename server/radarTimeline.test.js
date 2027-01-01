/* The radar's timeline: its images, the pictures worked out between them and the forecast's hours (28 Dec 2026). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { betweenTime, frameNear, holdOf, inOrder, lastSeen, radarFrames, radarPlaces, shareOf } from '../src/lib/radarTimeline.js';
import { foldCells } from '../src/lib/foldCells.js';

const D = '2026-12-28T';
const index = {
  past: [`${D}16:00:00+00:00`, `${D}16:15:00+00:00`], pastTyped: [`${D}16:00:00+00:00`],
  between: [
    { t: '20261228T1605-5-10', valid: `${D}16:05:00+00:00`, from: `${D}16:00:00+00:00`, to: `${D}16:15:00+00:00` },
    { t: '20261228T1610-10-5', valid: `${D}16:10:00+00:00`, from: `${D}16:00:00+00:00`, to: `${D}16:15:00+00:00` },
    { t: '20261228T1620-5', valid: `${D}16:20:00+00:00`, from: `${D}16:15:00+00:00`, to: null },
  ],
  future: [{ src: 'mix', run: '20261228T1500Z', h: 2, valid: `${D}17:00:00.000Z`, typed: true, r: '2612281615' }, { src: 'mix', run: '20261228T1500Z', h: 3, valid: `${D}18:00:00.000Z`, typed: false }],
};
const hhmm = (f) => new Date(f.valid).toISOString().slice(11, 16);

test('the images, what lies between them and the forecast, in order, each at its own address', () => {
  const f = radarFrames(index, 'scope=uk', '&km=1');
  assert.deepEqual(f.map((x) => `${hhmm(x)} ${x.kind}`), ['16:00 radar', '16:05 between', '16:10 between', '16:15 radar', '16:20 between', '17:00 ahead', '18:00 ahead']);
  assert.equal(f[0].url, '/api/location/radar/frame?src=radar&t=20261228T1600&scope=uk&km=1');
  assert.equal(f[0].typeUrl, '/api/location/radar/frame?src=radar&t=20261228T1600&kind=type&scope=uk');
  assert.equal(f[3].typeUrl, null);                                              // its kinds are not in yet
  assert.equal(f[1].url, '/api/location/radar/frame?src=radar&t=20261228T1605-5-10&scope=uk&km=1');
  assert.equal(f[1].typeUrl, '/api/location/radar/frame?src=radar&t=20261228T1605-5-10&kind=type&scope=uk');
  assert.deepEqual([f[1].from, f[1].to, f[4].to], [f[0].valid, f[3].valid, null]);
  assert.equal(f[5].url, '/api/location/radar/frame?src=mix&run=20261228T1500Z&h=2&scope=uk&r=2612281615');
  assert.equal(f[5].typeUrl, '/api/location/radar/frame?src=mix&run=20261228T1500Z&h=2&kind=type&scope=uk&r=2612281615');
  assert.equal(f[6].typeUrl, null);
  assert.deepEqual(radarFrames(null, 'scope=uk'), []);
  assert.equal(radarFrames({ past: index.past }, 'scope=uk').length, 2);         // a server that has none
});

test('no picture where there is an image, and no forecast before the last of the radar', () => {
  const f = radarFrames({ ...index, between: [...index.between, { t: '20261228T1615-15', valid: `${D}16:15:00+00:00`, from: `${D}16:00:00+00:00`, to: null },
    { t: '20261228T1700-45', valid: `${D}17:00:00+00:00`, from: `${D}16:15:00+00:00`, to: null }] }, 'scope=uk');
  assert.deepEqual(f.map((x) => `${hhmm(x)} ${x.kind}`).slice(-4), ['16:15 radar', '16:20 between', '17:00 between', '18:00 ahead']);
  assert.deepEqual(inOrder([{ kind: 'ahead', valid: 2 }]), [{ kind: 'ahead', valid: 2 }]);
});

test('the pictures between neither lengthen the timeline nor slow it down', () => {
  const all = radarFrames(index, 'scope=uk'), few = all.filter((f) => f.kind !== 'between' || f.to);
  const at = radarPlaces(few);                                                    // 16:00 .. 16:15, 17:00, 18:00: three equal parts
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ${b}`);
  [0, 1 / 9, 2 / 9, 1 / 3, 2 / 3, 1].forEach((x, i) => near(at[i], x));
  assert.deepEqual([frameNear(at, 0), frameNear(at, 0.12), frameNear(at, 0.4), frameNear(at, 0.99)], [0, 1, 3, 5]);
  const beats = few.map((_, i) => holdOf(few, i, 540, 1500));
  [180, 180, 180, 1500, 540, 1500].forEach((x, i) => near(beats[i], x));
  assert.equal(lastSeen(all), 4);                                                 // carried on from the newest image: the forecast begins after it
  assert.equal(holdOf(all, 4, 540, 1500), 1500);
  assert.equal(lastSeen([]), -1);
  all.map((_, i) => shareOf(all, i)).forEach((x, i) => near(x, i < 5 ? 1 / 3 : 1));       // the marks: three to a quarter of an hour
  assert.equal(shareOf([all[0]], 0), 1);
  assert.equal(new Date(betweenTime('20261228T1620-5-10')).toISOString(), '2026-12-28T16:20:00.000Z');      // by its name, as Model Data has it
  assert.equal(new Date(betweenTime('20261228T2355-10')).toISOString(), '2026-12-28T23:55:00.000Z');
  assert.equal(betweenTime('2026-12-28T16:15:00+00:00'), null);                                            // an image's time
  assert.deepEqual(radarPlaces([all[0]]), [0]);
});

test('a picture kept folded up reads back the same, cell for cell', () => {
  const nx = 300, ny = 80;
  const rain = (seed) => {                                             // dry ground with showers, and a strip the radar does not see
    const q = new Uint8Array(nx * ny);
    let r = seed;
    const next = () => (r = (r * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let n = 0; n < 12; n++) {
      const cx = next() * nx, cy = next() * ny, size = 2 + next() * 9;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const d = Math.hypot(i - cx, j - cy); if (d < size) q[j * nx + i] = Math.max(q[j * nx + i], Math.round(200 * (1 - d / size))); }
    }
    for (let j = 0; j < ny; j++) for (let i = nx - 7; i < nx; i++) q[j * nx + i] = 255;
    return q;
  };
  const own = Array.from({ length: 8 }, (_, k) => rain(k + 1));
  const kept = own.map((q) => foldCells({ q: q.slice() }, nx, ny));
  for (const k of [0, 7, 3, 0, 5, 6, 1, 2, 4, 3, 7]) assert.deepEqual(kept[k].q, own[k]);        // (more of them than stay written out, in any order)
  for (let p = 0; p < nx * ny; p += 7) assert.equal(kept[2].cellAt(p % nx, Math.floor(p / nx)), own[2][p]);
  const noise = Uint8Array.from({ length: nx * ny }, (_, i) => (i * 37) % 251);
  const same = foldCells({ q: noise }, nx, ny);
  assert.equal(same.q, noise);                                          // nothing to gain: left as it was
  assert.equal(same.cellAt, undefined);
});

test('a picture whose kinds were told again has another address (1 Jan 2027: a browser keeps one for a day)', () => {
  const index = { past: ['2027-01-01T09:00:00+00:00'], pastTyped: ['2027-01-01T09:00:00+00:00'], between: [{ t: '20270101T0905-5', valid: '2027-01-01T09:05:00+00:00', from: '2027-01-01T09:00:00+00:00', to: null }] };
  const of = (told) => radarFrames({ ...index, told }, 'scope=uk').map((f) => f.typeUrl);
  const a = of({ '20270101T0900': 'tkab12', '20270101T0905-5': 'tkab13' }), b = of({ '20270101T0900': 'tkab99', '20270101T0905-5': 'tkab13' });
  assert.ok(a[0].endsWith('&v=tkab12') && b[0].endsWith('&v=tkab99') && a[1] === b[1] && a[1].endsWith('&v=tkab13'));
  assert.ok(of(undefined).every((u) => u && !u.includes('&v=')));
});
