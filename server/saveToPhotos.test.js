import test from 'node:test';
import assert from 'node:assert/strict';
import { forPhotos, isApple } from '../src/lib/saveToPhotos.js';

const share = { share: () => {}, canShare: () => true };
const phone = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X)', platform: 'iPhone', maxTouchPoints: 5, ...share };
const pad = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5, ...share };
const mac = { ...pad, maxTouchPoints: 0 };
const android = { userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 10)', platform: 'Linux armv8l', maxTouchPoints: 5, ...share };
test('iPhones and iPads are known; Macs, Android and computers keep their downloads', () => {
  assert.deepEqual([phone, pad, mac, android].map((n) => isApple(n)), [true, true, false, false]);
  assert.equal(forPhotos('a.jpg', android), false);
});
test('pictures and films go to Photos, other files do not, nor anything where the system takes no files', () => {
  assert.deepEqual(['a.jpg', 'B.PNG', 'c.gif', 'd.mp4', 'e.webm', 'f.json', 'g.csv', ''].map((f) => forPhotos(f, phone)), [true, true, true, true, false, false, false, false]);
  assert.equal(forPhotos('a.jpg', { ...phone, canShare: undefined }), false);
});
