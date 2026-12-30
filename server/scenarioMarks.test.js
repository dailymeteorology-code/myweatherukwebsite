/* What is drawn by hand on the Scenarios graphic (src/lib/scenarioMarks.js): the strokes, finding a mark under the pointer, moving it, and the key (30 Dec 2026). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { boxOf, curve, fewer, keyOf, markAt, moved, newMark, ovalOf, tidy } from '../src/lib/scenarioMarks.js';
import { frameOf, placesOf, SIZES } from '../src/components/scenario/scenarioDraw.js';

const same = (a, b) => [a, b];
test('a stroke keeps its shape with few points', () => {
  const wavy = Array.from({ length: 200 }, (_, i) => [i * 2, 60 * Math.sin(i / 25) + (i % 2)]), few = tidy(wavy);
  assert.ok(few.length < 30 && few.length > 4, String(few.length));
  assert.deepEqual([few[0], few.at(-1)], [wavy[0], wavy.at(-1)]);
  const line = curve(few);
  assert.ok(wavy.every((p) => Math.min(...line.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1]))) < 6));
  assert.deepEqual(fewer([[0, 0], [5, 0.1], [10, 0]], 1), [[0, 0], [10, 0]]);
  const ring = tidy(Array.from({ length: 120 }, (_, i) => [200 + 100 * Math.cos((i * Math.PI) / 60), 200 + 80 * Math.sin((i * Math.PI) / 60)]), { closed: true });
  assert.ok(ring.length >= 5 && ring.length < 40);
  assert.ok(curve(ring, { closed: true }).every(([x, y]) => Math.abs(Math.hypot((x - 200) / 100, (y - 200) / 80) - 1) < 0.12));
});
test('the mark under the pointer: a line before the area it lies on, the topmost first', () => {
  const area = newMark('rain', boxOf([0, 0], [200, 200])), over = newMark('snow2', boxOf([100, 100], [300, 300])), line = newMark('arrow', [[0, 50], [200, 50]]), low = newMark('low', [[150, 150]]), all = [line, low, area, over];
  assert.equal(markAt(all, [30, 52], same), line);
  assert.equal(markAt(all, [30, 120], same), area);
  assert.equal(markAt(all, [180, 190], same), over);
  assert.equal(markAt(all, [155, 148], same), low);
  assert.equal(markAt(all, [280, 20], same), null);
});
test('a mark moves by what the pointer moved, on the round earth too', () => {
  const fr = frameOf('uk', 600, 900), back = (x, y) => fr.back(x, y), m = newMark('path', [[-10, 50], [-2, 52], [3, 53]]), was = m.pts.map((p) => fr.to(...p));
  moved(m, 40, -25, fr.to, back).pts.map((p) => fr.to(...p)).forEach(([x, y], i) => assert.ok(Math.hypot(x - was[i][0] - 40, y - was[i][1] + 25) < 0.01));
  assert.equal(ovalOf([0, 0], [10, 20]).length, 12);
});
test('the key names each kind once', () => {
  const at = [[0, 0]], marks = [newMark('snow2', at), newMark('snow2', at), newMark('rain', at, { name: 'Thundery rain' }), newMark('low', at), newMark('path', at), newMark('arrow', at, { name: 'The snow band' }), newMark('text', at), newMark('ice', at, { noKey: true })];
  assert.deepEqual(keyOf(marks).map((q) => q.name), ['Likely snow', 'Thundery rain', 'The snow band']);
});
test('one to six scenarios stand apart inside the picture, in both shapes', () => {
  for (const shape of ['wide', 'tall']) for (let n = 1; n <= 6; n += 1) for (const simple of [false, true, 'bare']) {
    const [W, H] = SIZES[shape], all = placesOf(shape, n, simple);
    assert.equal(all.length, n);
    all.forEach((p, i) => {
      assert.ok(p.x >= 40 && p.y >= 180 && p.x + p.w <= W - 39.9 && p.y + p.h <= H - 53.9, `${shape} ${n}`);
      assert.ok(p.map.w > 180 && p.map.h > 180 && p.panel.w > 180 && p.panel.h > (simple === 'bare' ? 60 : 180), `${shape} ${n}: ${p.map.w}x${p.map.h}, ${p.panel.w}x${p.panel.h}`);
      all.slice(i + 1).forEach((q) => assert.ok(p.x + p.w < q.x || p.y + p.h < q.y));
    });
  }
});
