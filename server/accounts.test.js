/** Accounts: a stranger's wrong passwords do not keep the owner out, and a new password signs every old device out. */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mwuk-accounts-'));
process.env.MWUK_DB = path.join(dir, 'db.json');
for (const k of ['SMTP_HOST', 'SMTP_URL', 'SITE_URL']) delete process.env[k];          // no mail server: codes and links are in the log
const { default: express } = await import('express');
const { default: db } = await import('./db.js');
const { authRouter } = await import('./auth.js');

const said = [];
const keep = { log: console.log, warn: console.warn };
let server, base;
before(async () => {
  for (const k of ['log', 'warn']) console[k] = (...a) => said.push(a.join(' '));
  const app = express();
  app.use(express.json());
  app.use('/', authRouter());
  await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { Object.assign(console, keep); server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

async function ask(what, body, from) {
  const r = await fetch(`${base}/${what}`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': from } });
  return { status: r.status, ...(await r.json()) };
}
const email = 'someone@example.com', first = 'a first password', second = 'a second password';

test('a new account: its code, then its password', async () => {
  assert.equal((await ask('register', { email, password: first }, '10.0.0.1')).ok, true);
  assert.equal((await ask('login', { email, password: first }, '10.0.0.1')).status, 403, 'not before its code');
  const code = said.join('\n').match(/Code: (\d{6})/)[1];
  assert.ok((await ask('verify-otp', { email, otpCode: code }, '10.0.0.1')).access_token);
  assert.ok((await ask('login', { email, password: first }, '10.0.0.1')).access_token);
});

test('ten wrong passwords stop whoever typed them, not the owner', async () => {
  const tries = [];
  for (let i = 0; i < 12; i += 1) tries.push((await ask('login', { email, password: `guess ${i}` }, '66.6.6.6')).status);
  assert.deepEqual([tries.filter((s) => s === 401).length, tries.at(-1)], [10, 429]);
  assert.ok((await ask('login', { email, password: first }, '10.0.0.1')).access_token);
});

test('many addresses together cannot guess on either', async () => {
  const tries = [];
  for (let i = 0; i < 54; i += 1) tries.push((await ask('login', { email, password: `guess ${i}` }, `7.7.7.${i}`)).status);
  assert.equal(tries.filter((s) => s === 401).length, 50);
  assert.equal(tries.at(-1), 429);
});

test('a new password ends every session of the old one', async () => {
  const user = db.findUserByEmail(email), other = db.createUser({ email: 'other@example.com', role: 'user', verified: true });
  const old = db.createSession(user.id, 6e5), theirs = db.createSession(other.id, 6e5);
  assert.equal(db.resolveSession(old)?.email, email);
  await ask('reset-request', { email }, '10.0.0.2');
  const token = said.join('\n').match(/reset-password\?token=([0-9a-f]+)/)[1];
  assert.equal((await ask('reset', { resetToken: token, newPassword: second }, '10.0.0.2')).ok, true);
  assert.equal(db.resolveSession(old), null);
  assert.equal(db.resolveSession(theirs)?.email, 'other@example.com');
  assert.equal((await ask('reset', { resetToken: token, newPassword: first }, '10.0.0.2')).status, 400, 'the link works once');
});
