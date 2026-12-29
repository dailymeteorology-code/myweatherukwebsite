/**
 * The closed site's door. While the owner keeps the site closed (Site Control), its page lets people in by an access code and takes
 * requests for one. Whatever of that touches records or sends an email is done here, and the emails are written here (authEmails.js):
 * a page that writes them itself can be made to send anybody's words from the site's address.
 *
 *   POST /api/access/check      { code }                             does this code, or the one for everyone, open the site?
 *   POST /api/access/verify     { email }                            send a code that shows the address is theirs
 *   POST /api/access/request    { full_name, email, reason, code }   ask for access
 *   POST /api/access/send-code  { email }                            email a person their own access code again
 *   POST /api/access/answer     { id, approve, notes }               admins: approve a request, which makes its access code, or turn it down
 *
 * A visitor's tries are limited by where they come from and by the address they give, and no answer tells whether an address is known.
 */
import crypto from 'node:crypto';
import db from './db.js';
import { deliverCode, NO_EMAIL, requireAdmin, sixDigits } from './auth.js';
import { accessCodeEmail, codeEmail, refusalEmail, requestEmail } from './authEmails.js';
import { codesArrive, sendEmail } from './email.js';
import { clientIp, limited } from './entityAccess.js';

const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const MINUTE = 60e3, HOUR = 60 * MINUTE, LASTS = 15;                    // LASTS: the minutes a code sent to an address works
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';                    // none that look alike
const newCode = () => [1, 2, 3].map(() => Array.from({ length: 4 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('')).join('-');

const say = (res, status, error) => res.status(status).json({ error });
const tooMany = (res) => say(res, 429, 'Too many tries. Please wait a few minutes and try again.');
const words = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const emailOf = (req) => { const e = words(req.body?.email, 200).toLowerCase(); return EMAIL_RE.test(e) ? e : null; };
const codeOf = (email) => db.list('SiteAccessCode').find((r) => r.is_active && r.code && String(r.email || '').trim().toLowerCase() === email)?.code || null;

/* the codes sent to show that an address is somebody's: address -> { code, until, wrong } */
const sent = new Map();

export function mountClosedSite(app) {
  app.post('/api/access/check', (req, res) => {
    const code = words(req.body?.code, 80).toUpperCase();
    if (!code) return say(res, 400, 'Please enter your access code.');
    if (limited('access-check', clientIp(req), 12, 15 * MINUTE)) return tooMany(res);
    const everyone = words(db.list('SiteSettings')[0]?.universal_access_key, 80).toUpperCase();
    if (everyone && code === everyone) return res.json({ ok: true, email: 'universal' });
    const match = db.list('SiteAccessCode').find((r) => r.is_active && String(r.code || '').toUpperCase() === code);
    res.json(match ? { ok: true, email: match.email } : { ok: false });
  });

  app.post('/api/access/verify', async (req, res) => {
    const email = emailOf(req);
    if (!email) return say(res, 400, 'Please enter a valid email address.');
    if (!codesArrive()) return say(res, 422, NO_EMAIL);
    if (limited('access-verify-ip', clientIp(req), 6, HOUR) || limited('access-verify', email, 4, HOUR)) return tooMany(res);
    const code = sixDigits();
    for (const [k, v] of sent) if (v.until < Date.now()) sent.delete(k);
    sent.set(email, { code, until: Date.now() + LASTS * MINUTE, wrong: 0 });
    await deliverCode(email, codeEmail(code, LASTS, 'Enter this code on MyWeatherUK to show that this address is yours. Your request for access is sent then.'), `Code: ${code}`);
    res.json({ ok: true });
  });

  app.post('/api/access/request', (req, res) => {
    const email = emailOf(req), full_name = words(req.body?.full_name, 120), reason = words(req.body?.reason, 1000);
    if (!email || !full_name || !reason) return say(res, 400, 'Please fill in your name, your email address and why you are applying.');
    if (limited('access-request', clientIp(req), 30, HOUR)) return tooMany(res);
    const s = sent.get(email);
    if (!s || s.until < Date.now() || s.wrong >= 5) { sent.delete(email); return say(res, 400, 'That code no longer works. Please ask for a new one.'); }
    if (words(req.body?.code, 20) !== s.code) { s.wrong += 1; return say(res, 400, 'Incorrect code. Please check your email and try again.'); }
    sent.delete(email);
    const waiting = db.list('AccessRequest').find((r) => r.status === 'pending' && r.email === email);        // asked again: the same request
    if (waiting) db.update('AccessRequest', waiting.id, { full_name, reason });
    else db.create('AccessRequest', { full_name, email, reason, status: 'pending' });
    const mail = requestEmail(full_name);
    sendEmail({ to: email, subject: mail.subject, body: mail.text, html: mail.html }).catch((e) => console.warn('[access] the email about a request was not sent:', e.message));
    res.json({ ok: true });
  });

  app.post('/api/access/send-code', async (req, res) => {
    const email = emailOf(req);
    if (!email) return say(res, 400, 'Please enter a valid email address.');
    if (!codesArrive()) return say(res, 422, NO_EMAIL);
    if (limited('access-send-ip', clientIp(req), 6, HOUR) || limited('access-send', email, 3, HOUR)) return tooMany(res);
    const code = codeOf(email);
    if (code) await deliverCode(email, accessCodeEmail(code), `Access code: ${code}`);
    res.json({ ok: true });                                              // the same answer either way
  });

  /* The code of an approved request is always in the answer as well: the email may not go, and the admin can pass it on. */
  app.post('/api/access/answer', requireAdmin, async (req, res) => {
    const r = db.get('AccessRequest', String(req.body?.id || ''));
    if (!r) return say(res, 404, 'This request is no longer there.');
    const email = String(r.email).trim().toLowerCase(), status = req.body?.approve === true ? 'approved' : 'rejected';
    let code = null;
    if (status === 'approved') {
      code = codeOf(email);
      if (!code) { code = newCode(); db.create('SiteAccessCode', { email, code, is_active: true, notes: `For the approved request of ${r.full_name}` }); }
    }
    const mail = code ? accessCodeEmail(code, r.full_name) : refusalEmail(r.full_name);
    const went = await sendEmail({ to: email, subject: mail.subject, body: mail.text, html: mail.html }).catch((e) => ({ delivered: false, reason: e.message }));
    db.update('AccessRequest', r.id, { status, admin_notes: words(req.body?.notes, 2000), email_sent: went.delivered });
    res.json({ status, code, emailed: went.delivered, reason: went.reason || '' });
  });
}
