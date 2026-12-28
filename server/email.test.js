/* When may somebody be told to wait for a code (server/email.js)? */
import test from 'node:test';
import assert from 'node:assert/strict';
import { codesArrive, emailReady, sendEmail } from './email.js';

test('a code is only promised where it can arrive', async () => {
  const before = { host: process.env.SMTP_HOST, site: process.env.SITE_URL };
  try {
    delete process.env.SMTP_HOST;
    process.env.SITE_URL = 'https://myweatheruk.com';
    assert.equal(emailReady(), false);
    assert.equal(codesArrive(), false, 'the public site without a mail server');
    process.env.SITE_URL = 'http://localhost:8787';
    assert.equal(codesArrive(), true, 'on your own machine the code is in the log');
    delete process.env.SITE_URL;
    assert.equal(codesArrive(), true);
    process.env.SITE_URL = 'https://myweatheruk.com';
    process.env.SMTP_HOST = 'mail.example';
    assert.equal(codesArrive(), true, 'with a mail server');
  } finally {
    for (const [k, v] of [['SMTP_HOST', before.host], ['SITE_URL', before.site]]) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

test('an email that was not sent says so, and one with no address is refused', async () => {
  const host = process.env.SMTP_HOST; delete process.env.SMTP_HOST;
  const warn = console.warn; console.warn = () => {};
  try {
    assert.equal((await sendEmail({ to: 'someone@example.com', subject: 'x', body: 'y' })).delivered, false);
    await assert.rejects(sendEmail({ subject: 'x' }), /address/);
  } finally { console.warn = warn; if (host !== undefined) process.env.SMTP_HOST = host; }
});
