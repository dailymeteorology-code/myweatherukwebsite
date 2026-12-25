/* A request to the site that comes to nothing (src/lib/reach.js). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { LOST, reach } from '../src/lib/reach.js';

/* what each request in turn comes to: a status, or null for a connection that is gone */
async function asked(answers, options) {
  const was = globalThis.fetch;
  let n = 0;
  globalThis.fetch = async () => { const a = answers[n++]; if (a == null) throw new TypeError('Failed to fetch'); if (a === 'stop') throw Object.assign(new Error('stopped'), { name: 'AbortError' }); return { status: a, ok: a < 400 }; };
  try { return { r: await reach('/x', options, [0, 0]), n }; } catch (e) { return { e, n }; } finally { globalThis.fetch = was; }
}

test('a restart of the server and a connection that comes back go by unnoticed', async () => {
  assert.deepEqual(await asked([502, 502, 200]), { r: { status: 200, ok: true }, n: 3 });
  assert.deepEqual(await asked([null, 200]), { r: { status: 200, ok: true }, n: 2 });
});

test('a connection that stays gone is told in plain words, and marked', async () => {
  for (const all of [[null, null, null], [502, null, 504]]) {
    const { e, n } = await asked(all);
    assert.equal(e.message, LOST);
    assert.equal(e.lost, true);
    assert.equal(n, 3);
  }
});

test('an answer is an answer, and a request that was called off stays called off', async () => {
  assert.deepEqual(await asked([404]), { r: { status: 404, ok: false }, n: 1 });
  assert.deepEqual(await asked([500]), { r: { status: 500, ok: false }, n: 1 });
  const { e, n } = await asked(['stop']);
  assert.equal(e.name, 'AbortError');
  assert.equal(n, 1);
});
