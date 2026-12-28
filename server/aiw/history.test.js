/* The finished warnings: the lists have them in brief, one asked for by its id comes whole, from its place in its month's file. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiw-history-'));
process.env.AIW_DATA_DIR = dir;
fs.mkdirSync(path.join(dir, 'warnings'));
const month = new Date().toISOString().slice(0, 7), ym = month.replace('-', '');
const one = (n, extra = {}) => ({ id: `AIW-${ym}01-${n}`, status: 'expired', severity: 'amber', title: `Côte d’Azur ${n}`, issuedAt: 1000 + n, geometry: { type: 'Point', coordinates: [1, 2] },
  model: { version: 'v1', weights: [1, 2, 3] }, corridor: { big: 'x'.repeat(500) }, versions: [{ at: 1 }], forecast: [{ lead: 10 }], verification: { byLead: { 10: 1 } }, ...extra });
const file = path.join(dir, 'warnings', `warnings-${month}.ndjson`);
fs.writeFileSync(file, `${[one(1), one(2), one(3)].map((w) => JSON.stringify(w)).join('\n')}\n{"id":"torn\n${JSON.stringify(one(4))}\n`);
fs.writeFileSync(path.join(dir, 'warnings', `events-${month}.ndjson`), `${JSON.stringify({ warningId: one(2).id, type: 'issued' })}\n${JSON.stringify({ warningId: one(3).id, type: 'issued' })}\n`);
const { allWarnings, eventsOf, findWarning } = await import('./warnings.js');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('the lists have every finished warning in brief', async () => {
  const all = (await allWarnings()).filter((w) => w.id.startsWith('AIW-'));
  assert.deepEqual(all.map((w) => w.id), [one(1).id, one(2).id, one(3).id, one(4).id]);
  assert.equal(all[1].title, 'Côte d’Azur 2');
  assert.deepEqual(all[1].model, { version: 'v1' });
  assert.equal(all[1].corridor, undefined);
  assert.deepEqual(all[1].verification, { byLead: { 10: 1 } });
});

test('one by its id is whole, wherever it lies in the file', async () => {
  for (const n of [1, 3, 4]) assert.deepEqual(await findWarning(one(n).id), one(n));
  assert.equal(await findWarning(`AIW-${ym}01-99`), null);
  assert.equal(await findWarning('nothing'), null);
});

test('and one added to the file since is found as well', async () => {
  fs.appendFileSync(file, `${JSON.stringify(one(5))}\n`);
  assert.deepEqual(await findWarning(one(5).id), one(5));
  assert.deepEqual((await eventsOf(one(3).id)).map((e) => e.type), ['issued']);
});
