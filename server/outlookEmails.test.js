/** Who gets an email about a new outlook, and what stands in it. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { outlookEmail, sendOutlookEmails, wants } from './outlookEmails.js';

const prefs = [
  { user_email: 'a@example.com', outlook_alerts_enabled: true, min_risk_level: 'any' },
  { user_email: 'b@example.com', outlook_alerts_enabled: true, min_risk_level: 'Moderate' },
  { user_email: 'c@example.com', outlook_alerts_enabled: false, min_risk_level: 'any' },
  { user_email: 'A@example.com ', outlook_alerts_enabled: true, min_risk_level: 'Slight' },
];
const box = () => { const out = []; return { out, send: async (m) => { out.push(m); return { delivered: true }; } }; };

test('a level is met by itself and by every higher one', () => {
  assert.equal(wants('Moderate', 'Moderate'), true);
  assert.equal(wants('Moderate', 'Severe'), true);
  assert.equal(wants('Moderate', 'Slight'), false);
  assert.equal(wants('any', 'Very Low'), true);
  assert.equal(wants(undefined, 'Low'), true);
  assert.equal(wants('nonsense', 'Severe'), false);
});

test('only those who switched it on, at their level, and each of them once', async () => {
  const low = box(), high = box();
  assert.deepEqual(await sendOutlookEmails({ overall_risk: 'Low' }, { prefs, send: low.send, ready: true }), { recipients: 1, sent: 1, message: 'Emailed to 1 person.' });
  assert.deepEqual(low.out.map((m) => m.to), ['a@example.com']);
  assert.equal((await sendOutlookEmails({ overall_risk: 'High' }, { prefs, send: high.send, ready: true })).sent, 2);
  assert.deepEqual(high.out.map((m) => m.to), ['a@example.com', 'b@example.com']);
});

test('it says so when nothing was sent, or not to everyone', async () => {
  const none = await sendOutlookEmails({ overall_risk: 'High' }, { prefs, ready: false, send: () => { throw new Error('never'); } });
  assert.equal(none.sent, 0);
  assert.match(none.message, /cannot send emails yet/);
  assert.equal((await sendOutlookEmails({ overall_risk: 'High' }, { prefs: [], ready: true })).recipients, 0);
  let n = 0;
  const half = await sendOutlookEmails({ overall_risk: 'High' }, { prefs, ready: true, send: async () => { n += 1; if (n === 1) throw new Error('refused'); return { delivered: true }; } });
  assert.equal(half.message, 'Emailed to 1 of 2 people.');
});

test('what the admin wrote is text in the email, never a part of the page', () => {
  const m = outlookEmail({ overall_risk: 'Slight', isoDate: '2026-12-31', region: 'uk', description: 'Hail <script>alert(1)</script> & gusts' });
  assert.equal(m.subject, 'Enhanced risk of thunderstorms, Thursday 31 December');   // the word the maps print for a stored "Slight"
  assert.ok(m.html.includes('Hail &lt;script&gt;alert(1)&lt;/script&gt; &amp; gusts'));
  assert.ok(!m.html.includes('<script>'));
  assert.ok(m.text.includes('Hail <script>'));
  assert.ok(outlookEmail({ region: 'eu' }).text.includes('A new outlook for Europe.'));
});
