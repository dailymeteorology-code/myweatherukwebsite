/**
 * The site's accounts: register -> emailed 6-digit code -> verify -> session token,
 * a new password by an emailed link, and signing in with Apple or Google
 * (socialAuth.js). With no mail server set up the code is printed to the server's
 * log instead.
 *
 * Passwords are scrypt-hashed with a per-user salt. Session tokens are opaque
 * random strings kept in the JSON store; nothing is signed, because nothing
 * outside this process ever validates them.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import express from 'express';
import db, { publicUser } from './db.js';
import { codesArrive, sendEmail } from './email.js';
import { codeEmail, resetEmail } from './authEmails.js';
import { clientIp, exhausted, forget, limited, note } from './entityAccess.js';
import { socialRoutes } from './socialAuth.js';
import { setSessionCookie } from './accountGate.js';

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const OTP_TTL_MS = 15 * 60 * 1000;
const RESET_TTL_MS = 60 * 60 * 1000;
const MIN_PASSWORD = 8;

/* ── limits, for a site that can be reached from the internet ────────────────
   Wrong passwords: 10 per visitor and 50 per account in 15 minutes (then a wait), so a password cannot
   be guessed, and nobody can keep an account's owner out by typing ten wrong ones. A code: 5 wrong tries
   and it is void (a new one must be asked for). Sign-ups, new codes and reset links: a few an hour per visitor and per address, so the site cannot be made to email
   codes to the world. The admin is never locked out of this PC itself: it signs in automatically. */
const MIN15 = 15 * 60e3, HOUR = 3600e3;
const TOO_MANY = 'Too many attempts. Please wait a few minutes and try again.';

/**
 * Sign the browser in as the admin automatically, with no login step.
 *
 * On by default: this install is one operator on one machine, Google sign-in
 * can't work self-hosted, and being asked for a password to reach your own
 * admin panel on localhost is friction with nothing behind it. It hands out a
 * real session token rather than faking authentication, so everything
 * downstream — records, the admin's own routes — sees an ordinary
 * signed-in user.
 *
 * Only the owner is auto-logged-in (see isDirectLocalRequest / device keys
 * below): requests straight from this PC, or a browser this PC trusted.
 * Visitors, tunnels and proxies are refused. Set AUTO_LOGIN=false in .env to
 * turn it off entirely.
 */
const AUTO_LOGIN = process.env.AUTO_LOGIN !== 'false';

/* ── who counts as "the owner" for auto-login ──────────────────────────────
 * 1. A request made directly on this PC: the TCP peer is loopback, the Host
 *    header is localhost, and there are NO proxy/tunnel headers. Tunnels and
 *    reverse proxies (Cloudflare, ngrok, nginx…) connect from loopback too,
 *    but they add forwarding headers and a public Host, so they fail this.
 * 2. A browser presenting a device key that this server issued to a browser
 *    on this PC. Only a SHA-256 hash of each key is stored, in
 *    server/data/trusted-devices.json (git-ignored), so the file itself can't
 *    be used to log in. Delete that file to revoke every device.
 */
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const PROXY_HEADERS = ['x-forwarded-for', 'x-forwarded-host', 'forwarded', 'x-real-ip', 'cf-connecting-ip', 'true-client-ip', 'x-client-ip', 'fly-client-ip'];
export function isDirectLocalRequest(req) {
  if (!LOOPBACK.has(req.socket?.remoteAddress)) return false;
  if (PROXY_HEADERS.some((h) => req.headers[h])) return false;
  const host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}
const DEVICES_FILE = new URL('./data/trusted-devices.json', import.meta.url);
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
function readDevices() {
  try { return JSON.parse(fs.readFileSync(DEVICES_FILE, 'utf8')); } catch { return []; }
}
function deviceKeyValid(key) {
  if (!key || typeof key !== 'string' || key.length < 40) return false;
  const h = Buffer.from(sha(key), 'hex');
  return readDevices().some((d) => { const b = Buffer.from(d.hash, 'hex'); return b.length === h.length && crypto.timingSafeEqual(b, h); });
}
function issueDeviceKey() {
  const key = crypto.randomBytes(32).toString('base64url');
  const list = readDevices();
  list.push({ hash: sha(key), issued: new Date().toISOString() });
  fs.writeFileSync(DEVICES_FILE, JSON.stringify(list.slice(-20), null, 1));
  return key;
}

/* ── password hashing ───────────────────────────────────────────────────── */

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

function verifyPassword(password, user) {
  if (!user?.password_hash || !user?.password_salt) return false;
  const { hash } = hashPassword(password, user.password_salt);
  // Constant-time compare so a wrong guess can't be timed against a right one.
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(user.password_hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const sixDigits = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

/* ── bootstrap ──────────────────────────────────────────────────────────── */

/**
 * Make sure there is always one admin account to sign in as. The password
 * comes from .env; when it is unset a random one is generated and printed
 * once, so the site is never left with a guessable default.
 */
export function ensureAdminAccount() {
  const email = (process.env.ADMIN_EMAIL || 'admin@localhost').toLowerCase();
  const existing = db.findUserByEmail(email);
  if (existing) return existing;

  const password = process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
  const { hash, salt } = hashPassword(password);
  const user = db.createUser({
    email,
    full_name: process.env.ADMIN_NAME || 'Site Admin',
    role: 'admin',
    verified: true,
    password_hash: hash,
    password_salt: salt,
  });

  console.log('\n  ┌─ Admin account created ────────────────────────────────');
  console.log(`  │  email:    ${email}`);
  if (process.env.ADMIN_PASSWORD) {
    console.log('  │  password: (from ADMIN_PASSWORD in .env)');
  } else {
    console.log(`  │  password: ${password}`);
    console.log('  │  Set ADMIN_PASSWORD in .env to choose your own.');
  }
  console.log('  └────────────────────────────────────────────────────────\n');

  return user;
}

/** Resolve the bearer token on a request to a user record, or null. */
export function userFromRequest(req) {
  const header = req.get?.('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? db.resolveSession(match[1]) : null;
}

export function tokenFromRequest(req) {
  const header = req.get?.('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

/** Express guard for routes only an admin may reach. */
export function requireAdmin(req, res, next) {
  const user = userFromRequest(req);
  if (!user) return res.status(401).json({ error: 'Not authenticated' });
  if (user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  req.user = user;
  next();
}

/* ── delivery ───────────────────────────────────────────────────────────── */

/**
 * Email a code or link (server/authEmails.js). Only when it could NOT be sent (no
 * mail server set up, or the send failed) is it printed to the server's log, so
 * the operator can still reach it; a sent one never lands in the log.
 */
export async function deliverCode(email, mail, line) {
  let sent = null;
  try {
    sent = await sendEmail({ to: email, subject: mail.subject, body: mail.text, html: mail.html });
  } catch (err) {
    console.warn(`  [auth] (email delivery failed: ${err.message})`);
  }
  if (!sent?.delivered) console.log(`\n  [auth] ${mail.subject} for ${email} (not emailed)\n         ${line}\n`);
}

/* With no way to send a code or a link, say so at once instead of leaving somebody to wait for it (28 Dec 2026). */
const NO_SIGN_UP = 'New accounts with an email address are on hold: the site cannot send its codes at the moment. Continue with Google instead, or with Apple on an iPhone.';
export const NO_EMAIL = 'The site cannot send emails at the moment. If your address is also a Google account, continue with Google: it opens the same account.';

/* what a user's preferences may hold (src/lib/preferences.jsx keeps the same lists) */
const PREF_CHOICES = { language: ['en', 'es', 'pl', 'zh', 'fr', 'de'], theme: ['system', 'light', 'dark'], radar: ['type', 'rate'], tempDetail: ['standard', 'detailed'] };
const UNIT_CHOICES = {
  temperature: ['celsius', 'fahrenheit'], windSpeed: ['mph', 'kmh', 'knots', 'ms'],
  precipitation: ['mm', 'inches'], hail: ['mm', 'inches'],
};
function cleanPreferences(p) {
  if (!p || typeof p !== 'object') return null;
  const out = {};
  for (const [k, ok] of Object.entries(PREF_CHOICES)) if (ok.includes(p[k])) out[k] = p[k];
  if (p.units && typeof p.units === 'object') {
    const units = {};
    for (const [k, ok] of Object.entries(UNIT_CHOICES)) if (ok.includes(p.units[k])) units[k] = p.units[k];
    if (Object.keys(units).length) out.units = units;
  }
  return Object.keys(out).length ? out : null;
}

/* ── routes ─────────────────────────────────────────────────────────────── */

export function authRouter() {
  const router = express.Router();

  /* Sign in with Apple or Google (socialAuth.js) */
  router.use(socialRoutes({ hashPassword, sessionTtlMs: SESSION_TTL_MS }));

  router.get('/me', (req, res) => {
    const user = userFromRequest(req);
    if (!user) { setSessionCookie(req, res, null); return res.status(401).json({ error: 'Not authenticated' }); }
    /* the same session as a cookie, for the account-only data a page fetches without headers (accountGate.js) */
    setSessionCookie(req, res, tokenFromRequest(req), SESSION_TTL_MS);
    res.json(publicUser(user));
  });

  /* The signed-in user's display preferences (language, theme, units), kept with the account so
     they follow the user to any device. Only the known keys and values are stored. */
  router.put('/me/preferences', (req, res) => {
    const user = userFromRequest(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    const prefs = cleanPreferences(req.body?.preferences);
    if (!prefs) return res.status(400).json({ error: 'No preferences to save' });
    const old = user.preferences || {};
    const saved = db.updateUser(user.id, { preferences: { ...old, ...prefs, units: { ...(old.units || {}), ...(prefs.units || {}) } } });
    res.json({ preferences: saved.preferences });
  });

  /* Deleting one's own account: the sign-in itself (and its sessions) and every record that is
     the user's alone. An admin account is not deleted from here. */
  router.delete('/me', (req, res) => {
    const user = userFromRequest(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    if (user.role === 'admin') return res.status(403).json({ error: 'An admin account cannot be deleted from Settings.' });
    const email = String(user.email || '').toLowerCase();
    const mine = (r) => r.created_by_id === user.id || (!!email && String(r.user_email || r.email || r.created_by || '').toLowerCase() === email);
    for (const entity of ['EmailNotificationPref', 'LocationSearchHistory', 'StudioGraphic', 'AccessRequest', 'SiteAccessCode']) {
      for (const r of db.list(entity).filter(mine)) db.remove(entity, r.id);
    }
    db.removeUser(user.id);
    res.status(204).end();
  });

  /**
   * Mint a session for the admin without credentials. The client calls this
   * only when it has no token of its own; see src/api/mwuk.js.
   */
  router.post('/auto-login', (req, res) => {
    if (!AUTO_LOGIN) {
      return res.status(403).json({ error: 'Automatic login is disabled' });
    }
    // Only the owner: a request straight from this PC, or a browser holding a
    // device key that was issued to the owner. Everyone else gets nothing.
    const fromThisPc = isDirectLocalRequest(req);
    const trusted = fromThisPc || deviceKeyValid(req.get('x-device-key'));
    if (!trusted) {
      return res.status(403).json({ error: 'Automatic login is only available to the site owner' });
    }
    const email = (process.env.ADMIN_EMAIL || 'admin@localhost').toLowerCase();
    const user = db.findUserByEmail(email);
    if (!user) return res.status(404).json({ error: 'No admin account' });

    const token = db.createSession(user.id, SESSION_TTL_MS);
    // A browser on this PC gets its own device key, so it stays trusted even
    // if the site is later opened through a public address.
    const device_key = fromThisPc && !deviceKeyValid(req.get('x-device-key')) ? issueDeviceKey() : undefined;
    res.json({ access_token: token, user: publicUser(user), ...(device_key ? { device_key } : {}) });
  });

  router.post('/register', async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const fullName = req.body?.full_name;

    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'A valid email address is required' });
    }
    if (password.length < MIN_PASSWORD) {
      return res
        .status(400)
        .json({ error: `Password must be at least ${MIN_PASSWORD} characters` });
    }
    if (limited('reg-ip', clientIp(req), 5, HOUR) || limited('reg-to', email, 3, HOUR)) {
      return res.status(429).json({ error: TOO_MANY });
    }

    const existing = db.findUserByEmail(email);
    if (existing?.verified) {
      return res.status(409).json({ error: 'An account with that email already exists' });
    }
    if (!codesArrive()) return res.status(422).json({ error: NO_SIGN_UP });

    const { hash, salt } = hashPassword(password);
    const otp = sixDigits();
    const fields = {
      email,
      full_name: fullName || email.split('@')[0],
      // First account on a fresh install owns the site.
      role: db.listUsers().length === 0 ? 'admin' : 'user',
      verified: false,
      password_hash: hash,
      password_salt: salt,
      otp_code: otp,
      otp_expires: Date.now() + OTP_TTL_MS,
    };

    // Re-registering an unverified address just refreshes its code.
    if (existing) db.updateUser(existing.id, fields);
    else db.createUser(fields);

    await deliverCode(email, codeEmail(otp, OTP_TTL_MS / 60000), `Code: ${otp}`);
    res.json({ ok: true, message: 'Verification code sent' });
  });

  router.post('/verify-otp', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const otpCode = String(req.body?.otpCode || '').trim();

    if (limited('otp-ip', clientIp(req), 30, MIN15)) return res.status(429).json({ error: TOO_MANY });
    const user = db.findUserByEmail(email);
    if (!user || !user.otp_code) {
      return res.status(400).json({ error: 'No pending verification for that address' });
    }
    if (user.otp_expires && user.otp_expires < Date.now()) {
      return res.status(400).json({ error: 'That code has expired — request a new one' });
    }
    if (exhausted('otp-bad', email, 5, OTP_TTL_MS)) {
      /* five wrong tries: this code is void, so it cannot be guessed */
      db.updateUser(user.id, { otp_code: null, otp_expires: null });
      return res.status(429).json({ error: 'Too many wrong codes. Ask for a new code and try again.' });
    }
    if (user.otp_code !== otpCode) {
      note('otp-bad', email);
      return res.status(400).json({ error: 'Invalid verification code' });
    }
    forget('otp-bad', email);

    db.updateUser(user.id, {
      verified: true,
      otp_code: null,
      otp_expires: null,
    });
    const token = db.createSession(user.id, SESSION_TTL_MS);
    res.json({ access_token: token, user: publicUser(db.findUserById(user.id)) });
  });

  router.post('/resend-otp', async (req, res) => {
    if (!codesArrive()) return res.status(422).json({ error: NO_EMAIL });
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (limited('otp-send-ip', clientIp(req), 5, HOUR) || limited('otp-send-to', email, 3, HOUR)) {
      return res.status(429).json({ error: TOO_MANY });
    }
    forget('otp-bad', email);                                // a fresh code gets fresh tries
    const user = db.findUserByEmail(email);
    if (!user || user.verified) {
      // Don't reveal which addresses exist.
      return res.json({ ok: true });
    }
    const otp = sixDigits();
    db.updateUser(user.id, { otp_code: otp, otp_expires: Date.now() + OTP_TTL_MS });
    await deliverCode(email, codeEmail(otp, OTP_TTL_MS / 60000), `Code: ${otp}`);
    res.json({ ok: true });
  });

  router.post('/login', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    const ip = clientIp(req);
    if (exhausted('login-ip', ip, 10, MIN15) || exhausted('login-acct', email, 50, MIN15)) {
      return res.status(429).json({ error: 'Too many sign-in attempts. Please wait 15 minutes and try again.' });
    }
    const user = db.findUserByEmail(email);
    if (!user || !verifyPassword(password, user)) {
      note('login-ip', ip);
      note('login-acct', email);
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    forget('login-acct', email);
    if (!user.verified) {
      return res.status(403).json({ error: 'Verify your email address before signing in' });
    }

    const token = db.createSession(user.id, SESSION_TTL_MS);
    res.json({ access_token: token, user: publicUser(user) });
  });

  router.post('/logout', (req, res) => {
    const token = tokenFromRequest(req);
    if (token) db.destroySession(token);
    setSessionCookie(req, res, null);
    res.status(204).end();
  });

  router.post('/reset-request', async (req, res) => {
    if (!codesArrive()) return res.status(422).json({ error: NO_EMAIL });
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (limited('reset-ip', clientIp(req), 5, HOUR) || limited('reset-to', email, 3, HOUR)) {
      return res.status(429).json({ error: TOO_MANY });
    }
    const user = db.findUserByEmail(email);
    // Always answer the same way, so this can't be used to enumerate accounts.
    if (user) {
      const token = crypto.randomBytes(24).toString('hex');
      db.updateUser(user.id, { reset_token: token, reset_expires: Date.now() + RESET_TTL_MS });
      const link = `${process.env.SITE_URL || 'http://localhost:8787'}/reset-password?token=${token}`;
      await deliverCode(email, resetEmail(link, RESET_TTL_MS / 60000), link);
    }
    res.json({ ok: true, message: 'If that address has an account, a reset link has been sent' });
  });

  router.post('/reset', (req, res) => {
    const resetToken = String(req.body?.resetToken || '');
    const newPassword = String(req.body?.newPassword || '');
    if (limited('reset-try-ip', clientIp(req), 20, MIN15)) return res.status(429).json({ error: TOO_MANY });

    if (newPassword.length < MIN_PASSWORD) {
      return res
        .status(400)
        .json({ error: `Password must be at least ${MIN_PASSWORD} characters` });
    }
    const user = db.findUser((u) => u.reset_token && u.reset_token === resetToken);
    if (!user || (user.reset_expires && user.reset_expires < Date.now())) {
      return res.status(400).json({ error: 'That reset link is invalid or has expired' });
    }

    const { hash, salt } = hashPassword(newPassword);
    db.updateUser(user.id, {
      password_hash: hash,
      password_salt: salt,
      reset_token: null,
      reset_expires: null,
      verified: true,
    });
    db.endSessions(user.id);                                 // whoever was signed in with the old password no longer is
    res.json({ ok: true });
  });

  return router;
}

export default authRouter;
