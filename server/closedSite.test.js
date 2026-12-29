/** The closed site's door: codes are made, kept and checked here, nobody can send an email with words of their own, and what
    people ask for reaches the admins only when the address is shown to be theirs. */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mwuk-closed-'));
process.env.MWUK_DB = path.join(dir, 'db.json');
for (const k of ['SMTP_HOST', 'SMTP_URL', 'SITE_URL']) delete process.env[k];          // no mail server: what would be sent is in the log
const { default: express } = await import('express');
const { default: db } = await import('./db.js');
const { mountClosedSite } = await import('./closedSite.js');
const { canWrite } = await import('./entityAccess.js');

const said = [];
const keep = { log: console.log, warn: console.warn };
let server, base, admin, visitor = 1;
before(async () => {
  for (const k of ['log', 'warn']) console[k] = (...a) => said.push(a.join(' '));
  const app = express();
  app.use(express.json());
  mountClosedSite(app);
  await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); });
  base = `http://127.0.0.1:${server.address().port}/api/access`;
  admin = db.createSession(db.createUser({ email: 'admin@example.com', role: 'admin', verified: true }).id, 6e5);
});
after(() => { Object.assign(console, keep); server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

/** One request, each from another visitor unless `from` says whose. */
async function ask(what, body, { from = `81.2.69.${visitor++}`, token } = {}) {
  const r = await fetch(`${base}/${what}`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': from, ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  return { status: r.status, ...(await r.json()) };
}
const lastCode = () => said.join('\n').match(/Code: (\d{6})/g).at(-1).slice(-6);
const person = { full_name: '  Ann   Other ', email: 'Ann@Example.com', reason: 'I like weather' };

test('a request is taken once the address is shown to be theirs', async () => {
  assert.equal((await ask('request', { ...person, code: '123456' })).status, 400, 'no code was asked for');
  assert.equal((await ask('verify', { email: 'not an address' })).status, 400);
  assert.equal((await ask('verify', { email: person.email })).ok, true);
  const code = lastCode(), wrong = code === '000000' ? '111111' : '000000';
  assert.match((await ask('request', { ...person, code: wrong })).error, /Incorrect code/);
  assert.equal(db.list('AccessRequest').length, 0);
  assert.equal((await ask('request', { ...person, code, status: 'approved' })).ok, true);
  const [r] = db.list('AccessRequest');
  assert.deepEqual([r.full_name, r.email, r.reason, r.status], ['Ann Other', 'ann@example.com', 'I like weather', 'pending']);
  assert.equal((await ask('request', { ...person, code })).status, 400, 'a code works once');
});

test('asking again changes the waiting request instead of adding one', async () => {
  await ask('verify', { email: person.email });
  await ask('request', { ...person, reason: 'For my school', code: lastCode() });
  assert.deepEqual(db.list('AccessRequest').map((r) => r.reason), ['For my school']);
});

test('five wrong tries and the code is void', async () => {
  await ask('verify', { email: 'guess@example.com' });
  const code = lastCode(), wrong = code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i += 1) await ask('request', { ...person, email: 'guess@example.com', code: wrong });
  assert.match((await ask('request', { ...person, email: 'guess@example.com', code })).error, /no longer works/);
});

test('one visitor cannot have codes sent without end, nor can one address be flooded', async () => {
  const codes = [];
  for (let i = 0; i < 8; i += 1) codes.push((await ask('verify', { email: `a${i}@example.com` }, { from: '9.9.9.9' })).status);
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 200, 429, 429]);
  const to = [];
  for (let i = 0; i < 6; i += 1) to.push((await ask('verify', { email: 'flood@example.com' })).status);
  assert.deepEqual(to, [200, 200, 200, 200, 429, 429]);
});

test('only an admin answers a request; approving makes one code, which opens the site', async () => {
  const [r] = db.list('AccessRequest');
  assert.equal((await ask('answer', { id: r.id, approve: true })).status, 401);
  assert.equal(db.list('SiteAccessCode').length, 0);
  const yes = await ask('answer', { id: r.id, approve: true, notes: 'welcome' }, { token: admin });
  assert.match(yes.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.deepEqual([yes.status, yes.emailed], ['approved', false], 'no mail server here, and the panel is told');
  assert.equal(db.get('AccessRequest', r.id).admin_notes, 'welcome');
  assert.equal((await ask('answer', { id: r.id, approve: true }, { token: admin })).code, yes.code, 'the same code, not a second one');
  assert.deepEqual(await ask('check', { code: yes.code.toLowerCase() }), { status: 200, ok: true, email: 'ann@example.com' });
  assert.equal((await ask('check', { code: 'WRONG' })).ok, false);
  assert.equal((await ask('answer', { id: r.id, approve: false }, { token: admin })).status, 'rejected');
  assert.equal((await ask('answer', { id: 'gone', approve: true }, { token: admin })).error, 'This request is no longer there.');
});

test('the code for everyone opens the site, and an empty one does not', async () => {
  assert.equal((await ask('check', { code: ' ' })).status, 400);
  db.update('SiteSettings', db.list('SiteSettings')[0].id, { universal_access_key: 'OPEN-SESAME' });
  assert.equal((await ask('check', { code: 'open-sesame' })).ok, true);
});

test('a lost code goes to its own address, and nobody learns whether an address has one', async () => {
  const known = await ask('send-code', { email: 'ann@example.com' }), n = said.length;
  assert.deepEqual(known, await ask('send-code', { email: 'nobody@example.com' }));
  assert.match(said.slice(0, n).at(-1), /Access code: /);
  assert.equal(said.slice(n).some((l) => /nobody@example/.test(l)), false);
});

test('visitors and members write neither requests nor codes themselves', () => {
  for (const kind of ['AccessRequest', 'SiteAccessCode']) {
    assert.equal(canWrite(kind, 'create', null), false);
    assert.equal(canWrite(kind, 'create', { id: 'u1', role: 'user', email: 'a@b.com' }), false);
    assert.equal(canWrite(kind, 'update', { id: 'u1', role: 'user', email: 'a@b.com' }, { user_email: 'a@b.com' }), false);
    assert.equal(canWrite(kind, 'create', { id: 'a1', role: 'admin' }), true);
  }
});
