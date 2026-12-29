/**
 * The few things a visitor does that touch records they may not read, done here on the server.
 *
 *   POST /api/access/check          { code }              is this access code (or the one for
 *                                                         everyone) good for the closed site?
 *   POST /api/access/send-code      { email }             email a person their own active code
 *
 * The closed site's sign-in used to do these in the browser by reading every access code
 * (entityAccess.js now keeps those to admins). Both routes are rate-limited by address, and
 * the second answers the same whether or not an address is known, so nothing can be fished
 * out of them.
 */
import db from './db.js';
import { sendEmail } from './email.js';
import { limited, clientIp } from './entityAccess.js';

const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const H = 3600e3;
const tooMany = (res) => res.status(429).json({ error: 'Too many tries. Please wait a few minutes and try again.' });

export function mountPublicFlows(app) {
  app.post('/api/access/check', (req, res) => {
    const code = String(req.body?.code || '').trim().toUpperCase();
    if (!code) return res.status(400).json({ error: 'Please enter your access code.' });
    if (limited('access-check', clientIp(req), 12, 15 * 60e3)) return tooMany(res);
    const key = String(db.list('SiteSettings')[0]?.universal_access_key || '').trim().toUpperCase();
    if (key && code === key) return res.json({ ok: true, email: 'universal' });
    const match = db.list('SiteAccessCode').find((r) => String(r.code || '').toUpperCase() === code && r.is_active);
    res.json(match ? { ok: true, email: match.email } : { ok: false });
  });

  app.post('/api/access/send-code', async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter your email address.' });
    if (limited('access-send-ip', clientIp(req), 6, H) || limited('access-send', email, 3, H)) return tooMany(res);
    const active = db.list('SiteAccessCode').find((r) => String(r.email || '').toLowerCase() === email && r.is_active);
    if (active) {
      try {
        await sendEmail({ to: email, subject: 'Your MyWeatherUK access code', body: `Your MyWeatherUK access code is:\n\n${active.code}\n\n— MyWeatherUK` });
      } catch (err) {
        console.warn('[access] the code email was not sent:', err.message);
      }
    }
    res.json({ ok: true });                                     // the same answer either way
  });
}
