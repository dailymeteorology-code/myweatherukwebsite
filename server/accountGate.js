/* The account lock on the site's data (3 Dec 2026): what src/lib/accountAccess.js lists is served only to a
   signed-in visitor. Everything else is untouched.

   A signed-in visitor is known by the session token, sent as "Authorization: Bearer" by the site's own requests,
   or, for the requests a page cannot add a header to (images, plain fetches of map frames), by the session
   cookie `mwuk_s`. The cookie is set when the page checks who is signed in (/api/auth/me) and cleared on signing
   out. It is HttpOnly and SameSite=Lax, and it only ever OPENS these read-only data routes: every request that
   changes anything still needs the Authorization header, so the cookie cannot be used to act for anyone. */
import db from './db.js';
import { apiNeedsAccount } from '../src/lib/accountAccess.js';

export const SESSION_COOKIE = 'mwuk_s';

function cookieToken(req) {
  const raw = String(req.headers?.cookie || '');
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === SESSION_COOKIE) {
      try { return decodeURIComponent(part.slice(i + 1).trim()) || null; } catch { return null; }
    }
  }
  return null;
}

function bearerToken(req) {
  const m = /^Bearer\s+(.+)$/i.exec(String(req.get?.('authorization') || req.headers?.authorization || '').trim());
  return m ? m[1] : null;
}

/** The signed-in user behind this request (header or cookie), or null. */
export function accountOf(req) {
  const t = bearerToken(req);
  const u = t ? db.resolveSession(t) : null;
  if (u) return u;
  const c = cookieToken(req);
  return c ? db.resolveSession(c) : null;
}

const secure = (req) => req.secure || String(req.get?.('x-forwarded-proto') || '').split(',')[0].trim() === 'https';

/** Set (token) or clear (null) the session cookie on a response. */
export function setSessionCookie(req, res, token, maxAgeMs = 30 * 24 * 3600 * 1000) {
  const base = `${SESSION_COOKIE}=${token ? encodeURIComponent(token) : ''}; Path=/; HttpOnly; SameSite=Lax${secure(req) ? '; Secure' : ''}`;
  res.append('Set-Cookie', token ? `${base}; Max-Age=${Math.floor(maxAgeMs / 1000)}` : `${base}; Max-Age=0`);
}

/** Express middleware: refuse the account-only data to visitors who are not signed in. */
export function accountGate(req, res, next) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (!apiNeedsAccount(req.path)) return next();
  if (accountOf(req)) return next();
  res.set('Cache-Control', 'no-store');
  return res.status(401).json({ error: 'account', message: 'Sign in to your free MyWeatherUK account to see this.' });
}
