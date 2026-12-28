/* A route whose promise fails is answered, and the site goes on. */
import test from 'node:test';
import assert from 'node:assert/strict';
import './asyncRoutes.js';
import express from 'express';
import { answerErrors } from './asyncRoutes.js';

test('a route that fails is answered, whether at once or later, and the next one still works', async () => {
  const app = express(), quiet = console.error;
  app.use(express.json({ limit: '1kb' }));
  app.get('/later', async () => { await null; throw new Error('later'); });
  app.get('/at-once', () => { throw Object.assign(new Error('no such day'), { status: 400 }); });
  app.get('/half', async (req, res) => { res.write('some'); throw new Error('half way'); });
  app.get('/fine', async (req, res) => res.json({ ok: true }));
  app.post('/body', (req, res) => res.json({ ok: true }));
  app.use(answerErrors);
  const server = app.listen(0), at = (p, o) => fetch(`http://127.0.0.1:${server.address().port}${p}`, o);
  console.error = () => {};
  try {
    const later = await at('/later');
    assert.equal(later.status, 500);
    assert.deepEqual(await later.json(), { error: 'Something went wrong. Please try again.' });
    const now = await at('/at-once');
    assert.equal(now.status, 400);
    assert.deepEqual(await now.json(), { error: 'no such day' });
    await assert.rejects(async () => (await at('/half')).text());
    assert.equal((await at('/body', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ a: 'x'.repeat(2000) }) })).status, 413);
    assert.deepEqual(await (await at('/fine')).json(), { ok: true });
  } finally { console.error = quiet; server.close(); }
});
