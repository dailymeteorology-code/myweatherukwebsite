import test from 'node:test';
import assert from 'node:assert/strict';
import { judge } from '../src/lib/weakDevice.js';

const IPHONE = (v) => `Mozilla/5.0 (iPhone; CPU iPhone OS ${v} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${v.split('_')[0]}.6 Mobile/15E148 Safari/604.1`;
const PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/151.0 Safari/537.36';

test('an iPhone 8 is a weak device, a new iPhone and a computer are not', () => {
  assert.equal(judge({ agent: IPHONE('16_7_10'), cores: 4, coarse: true, touch: 5 }), true);
  assert.equal(judge({ agent: IPHONE('18_5'), cores: 4, coarse: true, touch: 5 }), false);
  assert.equal(judge({ agent: PC, cores: 6, memory: 8 }), false);
  assert.equal(judge({ agent: PC, cores: 2, memory: 4 }), true);
});

test('old Androids, data saving and "reduce motion" on a phone', () => {
  const droid = 'Mozilla/5.0 (Linux; Android 11; K) AppleWebKit/537.36 Chrome/150.0 Mobile Safari/537.36';
  assert.equal(judge({ agent: droid, cores: 4, memory: 2, coarse: true }), true);
  assert.equal(judge({ agent: droid, cores: 8, memory: 8, coarse: true }), false);
  assert.equal(judge({ agent: droid, cores: 8, memory: 8, coarse: true, saving: true }), true);
  assert.equal(judge({ agent: droid, cores: 8, memory: 8, coarse: true, calm: true }), true);
  assert.equal(judge({ agent: PC, cores: 8, memory: 8, calm: true }), false);            // Windows with its animations switched off is still a quick computer
});
