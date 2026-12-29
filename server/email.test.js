/* When may somebody be told to wait for a code (server/email.js)? */
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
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

/* a mail server small enough to live here: it takes one message and keeps what it was told */
function mailServer() {
  const got = { from: null, to: [], text: '' };
  const server = net.createServer((c) => {
    let data = false, rest = '';
    c.setEncoding('utf8'); c.on('error', () => {});
    c.write('220 here ESMTP\r\n');
    c.on('data', (chunk) => {
      rest += chunk;
      for (let i = rest.indexOf('\r\n'); i >= 0; i = rest.indexOf('\r\n')) {
        const line = rest.slice(0, i); rest = rest.slice(i + 2);
        if (data) { if (line === '.') { data = false; c.write('250 taken\r\n'); } else got.text += `${line}\n`; continue; }
        if (/^EHLO/i.test(line)) c.write('250 here\r\n');
        else if (/^MAIL FROM/i.test(line)) { got.from = line.match(/<([^>]*)>/)[1]; c.write('250 ok\r\n'); }
        else if (/^RCPT TO/i.test(line)) { const to = line.match(/<([^>]*)>/)[1]; if (to.startsWith('nobody@')) c.write('550 no such mailbox\r\n'); else { got.to.push(to); c.write('250 ok\r\n'); } }
        else if (/^DATA/i.test(line)) { data = true; c.write('354 go on\r\n'); }
        else if (/^QUIT/i.test(line)) c.end('221 bye\r\n');
        else c.write('250 ok\r\n');
      }
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ got, port: server.address().port, close: () => server.close() })));
}

test('with a mail server an email goes out, as words and as a page, and a refused one throws', async () => {
  const mail = await mailServer(), before = { ...process.env };
  Object.assign(process.env, { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(mail.port), SMTP_SECURE: 'false', SMTP_USER: '', SMTP_FROM: 'MyWeatherUK <hello@example.com>' });
  try {
    const { sendEmail: send } = await import('./email.js?with-a-server');          // a copy of its own: the other has found no server
    const r = await send({ to: 'ann@example.com', subject: 'Your code · 482913', body: 'Code: 482913', html: '<p>Code: <b>482913</b></p>' });
    assert.equal(r.delivered, true); assert.ok(r.messageId);
    assert.equal(mail.got.from, 'hello@example.com'); assert.deepEqual(mail.got.to, ['ann@example.com']);
    assert.match(mail.got.text, /^To: ann@example\.com$/m); assert.match(mail.got.text, /^From: MyWeatherUK <hello@example\.com>$/m);
    assert.match(mail.got.text, /multipart\/alternative/); assert.match(mail.got.text, /^Code: 482913$/m); assert.match(mail.got.text, /<b>482913<\/b>/);
    await assert.rejects(send({ to: 'nobody@example.com', subject: 'x', body: 'y' }), /550|mailbox/);
  } finally {
    for (const k of ['SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_FROM']) { if (before[k] == null) delete process.env[k]; else process.env[k] = before[k]; }
    mail.close();
  }
});
