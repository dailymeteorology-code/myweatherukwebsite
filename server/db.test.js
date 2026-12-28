/* The records' store: large rows have a file each, and the ones db.json used to hold move out of it without being lost. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mwuk-db-')), file = path.join(dir, 'db.json');
process.env.MWUK_DB = file;
const old = { _users: [{ id: 'u1', email: 'a@example.com' }], NewsArticle: [{ id: 'n1', title: 'Hello' }],
  RiskGridCache: [{ id: 'r1', cache_key: 'tcm_uk_latest', created_date: '2026-12-01', updated_date: '2026-12-01', grid_data: { grid: [1, 2, 3] } },
    { id: 'r2', cache_key: 'tcm_drawn_uk_1', created_date: '2026-12-02', updated_date: '2026-12-02' }] };
fs.writeFileSync(file, JSON.stringify(old));
const fresh = async (n) => (await import(`./db.js?${n}`)).default;              // as after a restart
const inFile = () => JSON.parse(fs.readFileSync(file, 'utf8'));
const files = () => fs.readdirSync(path.join(dir, 'RiskGridCache')).sort();
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('the large rows move to files of their own, and nothing is lost', async () => {
  const db = await fresh(1);
  assert.deepEqual(db.list('RiskGridCache'), old.RiskGridCache);
  assert.deepEqual(files(), ['r1.json', 'r2.json']);
  assert.equal(inFile().RiskGridCache, undefined);
  assert.deepEqual(inFile().NewsArticle, old.NewsArticle);
  assert.equal(inFile()._users[0].email, 'a@example.com');
});

test('a change to one touches its own file alone; the rest is saved as before', async () => {
  const db = await fresh(2), was = fs.readFileSync(file, 'utf8');
  db.update('RiskGridCache', 'r1', { model_run: 'x' });
  const made = db.create('RiskGridCache', { cache_key: 'tcm_uk_a/b' });
  assert.equal(db.remove('RiskGridCache', 'r2'), true);
  assert.equal(fs.readFileSync(file, 'utf8'), was);
  db.create('NewsArticle', { title: 'Second' });
  const again = await fresh(3);
  assert.deepEqual(again.list('RiskGridCache').map((r) => r.id), ['r1', made.id]);
  assert.equal(again.get('RiskGridCache', 'r1').model_run, 'x');
  assert.deepEqual(again.get('RiskGridCache', 'r1').grid_data, { grid: [1, 2, 3] });
  assert.equal(again.list('NewsArticle').length, 2);
});

test('rows an older version put into db.json again are taken over, the newer copy of each', async () => {
  const now = inFile();
  now.RiskGridCache = [{ id: 'r1', updated_date: '2020-01-01', model_run: 'older' }, { id: 'r9', created_date: '2026-12-30', updated_date: '2026-12-30' }];
  fs.writeFileSync(file, JSON.stringify(now));
  const db = await fresh(4);
  assert.equal(db.get('RiskGridCache', 'r1').model_run, 'x');
  assert.ok(db.get('RiskGridCache', 'r9'));
  assert.equal(inFile().RiskGridCache, undefined);
});
