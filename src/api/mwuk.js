/**
 * The site's own client: every page talks to the server (../../server) through this.
 *
 *   mwuk.entities.<Name>.list(sort?, limit?) / .filter(query, sort?, limit?)      the site's records
 *   mwuk.entities.<Name>.create(data) / .update(id, data) / .delete(id) / .subscribe(cb) -> unsubscribe()
 *   mwuk.auth.*                      signing in and out, who is signed in, codes and passwords
 *   mwuk.refreshWarnings()           have the server read the Met Office's warnings now
 *   mwuk.sendOutlookEmails(outlook)  tell the people who asked to hear of new outlooks (admin)
 *   mwuk.access.request({ full_name, email, reason, code })
 *   mwuk.uploadFile(file)            -> { file_url }
 *   mwuk.logPageView(name)
 */
import { authHeaders, readToken, writeToken } from '@/lib/session';

const API = import.meta.env.VITE_API_BASE_URL || '/api';

/* ── inside the iPhone app ──────────────────────────────────────────────────
 * The app (MyWeatherUK-app, SiteView) shows this site in a web view whose user agent says
 * "MyWeatherUKApp/<version>". There the site is the visitor's site: an admin account signs in as an
 * ordinary user (me() below reports role "user"), so no admin page, menu or control ever shows, and the
 * owner's automatic admin sign-in is never tried. Sign in with Apple, and Google's sign-in sheet, go
 * through the app (window.ReactNativeWebView), which answers with a 'mwuk-signin' event.
 * The live iPhone preview on a computer (/iphone-preview.html, 16 Nov 2026) shows the site the same way, in a
 * frame named "MyWeatherUKApp": that counts too (it only ever takes powers away, so a page that frames the site
 * under that name can do nothing with it).
 */
const IN_APP = typeof navigator !== 'undefined' && (/\bMyWeatherUKApp\//.test(navigator.userAgent || '')
  || (typeof window !== 'undefined' && window.name === 'MyWeatherUKApp' && window.parent !== window));
const appBridge = () => (IN_APP && typeof window !== 'undefined' && window.ReactNativeWebView) || null;

/* back from Google's sign-in on the website: the server hands the session over in the address's
   fragment (#mwuk_token=…), which never reaches any server; keep it and clean the address */
if (typeof window !== 'undefined' && /[#&]mwuk_(token|error)=/.test(window.location.hash || '')) {
  try {
    const params = new URLSearchParams(window.location.hash.slice(1));
    const token = params.get('mwuk_token');
    const failed = params.get('mwuk_error');
    if (token) {
      writeToken(token);
      localStorage.removeItem('mwuk_auto_login_off');
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    } else if (failed) {
      /* Google said no (3 Dec 2026: it used to land back here silently signed out): back to the sign-in
         page, which says so in plain words (pages/Login.jsx reads this once) */
      sessionStorage.setItem('mwuk_signin_error', failed);
      const here = window.location.pathname + window.location.search;
      window.location.replace(`/login?from_url=${encodeURIComponent(/^\/login\b/i.test(here) ? '/' : here)}`);
    }
  } catch { /* storage off: the sign-in is lost, the page still loads */ }
}

/**
 * Set when you press Log out, so an explicit sign-out isn't undone by the
 * automatic admin login below. Cleared when you sign in again.
 */
const AUTO_LOGIN_OFF_KEY = 'mwuk_auto_login_off';

function autoLoginDisabled() {
  try {
    return localStorage.getItem(AUTO_LOGIN_OFF_KEY) === '1';
  } catch {
    return false;
  }
}

function setAutoLoginDisabled(off) {
  try {
    if (off) localStorage.setItem(AUTO_LOGIN_OFF_KEY, '1');
    else localStorage.removeItem(AUTO_LOGIN_OFF_KEY);
  } catch {
    /* storage disabled — auto-login simply stays on */
  }
}

/* The account lock (3 Dec 2026, server/accountGate.js): the site's own plain fetch() calls to /api/ carry the
   session too, so account-only data (MWUK and TCM models, the less common Model Data models) loads for a
   signed-in visitor without each page adding the header. Same-site /api/ requests only, and never in place
   of an Authorization header a caller set itself. Images and other requests without headers ride on the
   session cookie the server sets at /api/auth/me. */
if (typeof window !== 'undefined' && typeof window.fetch === 'function' && !window.__mwukAuthFetch) {
  const plainFetch = window.fetch.bind(window);
  window.__mwukAuthFetch = true;
  window.fetch = (input, init) => {
    try {
      const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url;
      const u = new URL(href, window.location.href);
      const token = u.origin === window.location.origin && u.pathname.startsWith('/api/') ? readToken() : null;
      if (token) {
        const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
        if (!headers.has('Authorization')) {
          headers.set('Authorization', `Bearer ${token}`);
          return plainFetch(input instanceof Request ? new Request(input, { headers }) : input, { ...(init || {}), headers });
        }
      }
    } catch { /* anything odd: the request as it was */ }
    return plainFetch(input, init);
  };
}

async function request(path, options = {}) {
  const res = await fetch(`${API}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...authHeaders(), ...(options.headers || {}) },
  });
  if (!res.ok) {
    let detail = '';
    try {
      detail = (await res.json())?.error || '';
    } catch {
      /* non-JSON error body */
    }
    const err = new Error(detail || `${res.status} ${res.statusText}`);
    err.status = res.status;
    throw err;
  }
  if (res.status === 204) return null;
  return res.json();
}

/**
 * list and filter take a sort string like '-created_date' and an optional limit; filter also takes an
 * equality query object. All three go into the address, so the server applies them.
 */
function buildQuery({ query, sort, limit }) {
  const params = new URLSearchParams();
  if (query && Object.keys(query).length) params.set('q', JSON.stringify(query));
  if (sort) params.set('sort', sort);
  if (limit != null) params.set('limit', String(limit));
  const s = params.toString();
  return s ? `?${s}` : '';
}

/* ── live updates ──────────────────────────────────────────────────────────
 * The server sends changes to the records as they happen (Server-Sent Events); one shared connection
 * serves every subscriber, so several components don't each open a stream.
 */
const listeners = new Map(); // entityName -> Set<callback>
let eventSource = null;

function ensureEventStream() {
  if (eventSource || typeof window === 'undefined') return;
  try {
    eventSource = new EventSource(`${API}/events`);
    eventSource.onmessage = (msg) => {
      let event;
      try {
        event = JSON.parse(msg.data);
      } catch {
        return;
      }
      const subs = listeners.get(event.entity);
      if (!subs) return;
      for (const cb of subs) {
        try {
          cb({ type: event.type, data: event.data });
        } catch (err) {
          console.error('[live updates] a listener failed:', err);
        }
      }
    };
    eventSource.onerror = () => {
      // EventSource reconnects on its own; nothing to do but avoid noisy logs.
    };
  } catch (err) {
    console.warn('[live updates] unavailable:', err?.message);
  }
}

/* ── when the server does not answer ───────────────────────────────────────
 * The settings, news, announcements and update notes are kept as files as well, written at every build
 * (server/export-public.mjs). With no server, or while it restarts, those stand in, with the same
 * filter, sort and limit. No other kind has a file: such a read fails, and its page says so, because
 * "could not be read" must never look like "there are none".
 */
const KEPT_AS_FILES = new Set(['SiteSettings', 'NewsArticle', 'Announcement', 'AppUpdate']);
const files = new Map();
async function rowsFromFile(name) {
  if (!KEPT_AS_FILES.has(name)) return null;
  if (!files.has(name)) {
    files.set(name, fetch(`/static-data/${name}.json`)
      .then((r) => (r.ok && (r.headers.get('content-type') || '').includes('json') ? r.json() : null))
      .catch(() => null));
  }
  const rows = await files.get(name);
  if (!rows) files.delete(name);                                  // asked for again the next time
  return rows;
}
function applyQuery(rows, { query, sort, limit }) {
  let out = Array.isArray(rows) ? rows.slice() : [];
  if (query) out = out.filter((r) => Object.entries(query).every(([k, v]) => r[k] === v));
  if (sort) {
    const desc = sort.startsWith('-'); const key = desc ? sort.slice(1) : sort;
    out.sort((a, b) => (a[key] > b[key] ? 1 : a[key] < b[key] ? -1 : 0) * (desc ? -1 : 1));
  }
  return limit != null ? out.slice(0, limit) : out;
}
async function readWithFallback(name, opts) {
  try {
    return await request(`/entities/${name}${buildQuery(opts)}`);
  } catch (err) {
    /* signed out, or asked wrongly: that is the server's answer */
    const refused = err?.status && err.status !== 404 && err.status < 500;
    const rows = refused ? null : await rowsFromFile(name);
    if (!rows) throw err;
    return applyQuery(rows, opts);
  }
}

function makeEntity(name) {
  return {
    async list(sort, limit) {
      return readWithFallback(name, { sort, limit });
    },
    async filter(query, sort, limit) {
      return readWithFallback(name, { query, sort, limit });
    },
    async create(data) {
      return request(`/entities/${name}`, { method: 'POST', body: JSON.stringify(data) });
    },
    async update(id, data) {
      return request(`/entities/${name}/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(data),
      });
    },
    async delete(id) {
      return request(`/entities/${name}/${encodeURIComponent(id)}`, { method: 'DELETE' });
    },
    subscribe(callback) {
      if (typeof callback !== 'function') return () => {};
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(callback);
      ensureEventStream();
      return () => {
        listeners.get(name)?.delete(callback);
      };
    },
  };
}

/** Records of any name: the server makes a collection the first time it is written to. */
const entityCache = new Map();
const entities = new Proxy(
  {},
  {
    get(_target, prop) {
      if (typeof prop !== 'string') return undefined;
      if (!entityCache.has(prop)) entityCache.set(prop, makeEntity(prop));
      return entityCache.get(prop);
    },
    has: () => true,
  }
);

/* ── auth ──────────────────────────────────────────────────────────────────
 * The local server keeps accounts in its JSON store and issues opaque session
 * tokens. Sign-up still runs the email-verification step the Register page
 * expects; with no mail service configured the code is printed to the server
 * console instead of being emailed (see server/auth.js).
 */
/**
 * Ask the server for an admin session when the browser has none.
 *
 * The server decides whether to allow it (AUTO_LOGIN in .env); a refusal is
 * the normal "you need to log in" path, not an error worth surfacing. The
 * in-flight promise is shared so several components calling me() at once don't
 * each mint a session.
 */
let autoLoginInFlight = null;

function tryAutoLogin() {
  if (IN_APP || autoLoginDisabled()) return Promise.resolve(null);
  if (autoLoginInFlight) return autoLoginInFlight;

  // The server only auto-logs-in the owner: a request straight from the
  // owner's PC, or a browser holding the device key that PC was given.
  let deviceKey = null;
  try { deviceKey = localStorage.getItem('mwuk_device_key'); } catch { /* storage off */ }
  autoLoginInFlight = request('/auth/auto-login', { method: 'POST', headers: deviceKey ? { 'X-Device-Key': deviceKey } : {} })
    .then((result) => {
      if (!result?.access_token) return null;
      if (result.device_key) { try { localStorage.setItem('mwuk_device_key', result.device_key); } catch { /* storage off */ } }
      writeToken(result.access_token);
      return result.access_token;
    })
    .catch(() => null) // auto-login off, or no admin account yet
    .finally(() => {
      autoLoginInFlight = null;
    });

  return autoLoginInFlight;
}

const auth = {
  getToken: readToken,

  async me() {
    // With no token of our own, see if the server will just sign us in as the
    // admin. The app treats a rejected me() as "signed out", so keep that
    // contract when it won't.
    if (!readToken() && !(await tryAutoLogin())) {
      const err = new Error('Not authenticated');
      err.status = 401;
      throw err;
    }
    let user;
    try {
      user = await request('/auth/me');
    } catch (err) {
      // A saved session that the server no longer recognises (expired or
      // revoked): drop it and try the owner auto-login once before giving up.
      if (err?.status !== 401) throw err;
      writeToken(null);
      if (!(await tryAutoLogin())) throw err;
      user = await request('/auth/me');
    }
    if (!user) {
      const err = new Error('Not authenticated');
      err.status = 401;
      throw err;
    }
    /* in the app, never the admin: every page then shows what an ordinary user sees */
    return IN_APP && user.role === 'admin' ? { ...user, role: 'user' } : user;
  },

  /** Which ways to sign in work here: { apple, google, email }. Without email a new account cannot be confirmed by code. */
  async providers() {
    let on = null;
    try { on = await request('/auth/providers'); } catch { /* no Google button */ }
    return { apple: !!appBridge(), google: !!on?.google, email: on?.email !== false };
  },

  async loginViaEmailPassword(email, password) {
    const result = await request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    if (result?.access_token) {
      writeToken(result.access_token);
      setAutoLoginDisabled(false); // signing in ends an earlier opt-out
    }
    return result;
  },

  /** Sign in with 'apple' or 'google'. In the app the app does it (Apple's sheet, or Google's in a
      secure sign-in sheet) and answers with the session; on the website Google's page opens here and
      comes back with it (#mwuk_token, above). Resolves once signed in and on the way to `redirect`. */
  loginWithProvider(provider, redirect = '/') {
    const next = typeof redirect === 'string' && redirect.startsWith('/') && !redirect.startsWith('//') ? redirect : '/';
    const bridge = appBridge();
    if (bridge) {
      return new Promise((resolve, reject) => {
        const done = (e) => {
          window.removeEventListener('mwuk-signin', done);
          const m = e.detail || {};
          if (m.ok && m.token) {
            writeToken(m.token);
            setAutoLoginDisabled(false);
            window.location.href = next;
            resolve(m);
          } else {
            const err = new Error(m.message || 'Sign-in was cancelled.');
            err.cancelled = !!m.cancelled;
            reject(err);
          }
        };
        window.addEventListener('mwuk-signin', done);
        bridge.postMessage(JSON.stringify({ type: 'signin', provider }));
      });
    }
    if (provider === 'google' && typeof window !== 'undefined') {
      window.location.href = `${API}/auth/google/start?next=${encodeURIComponent(next)}`;
      return new Promise(() => {});                              // the page is leaving
    }
    return Promise.reject(new Error(`${provider === 'apple' ? 'Apple' : provider} sign-in works in the MyWeatherUK iPhone app.`));
  },

  async register({ email, password, full_name } = {}) {
    return request('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password, full_name }),
    });
  },

  async verifyOtp({ email, otpCode } = {}) {
    const result = await request('/auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ email, otpCode }),
    });
    if (result?.access_token) {
      writeToken(result.access_token);
      setAutoLoginDisabled(false);
    }
    return result;
  },

  async resendOtp(email) {
    return request('/auth/resend-otp', { method: 'POST', body: JSON.stringify({ email }) });
  },

  async resetPasswordRequest(email) {
    return request('/auth/reset-request', { method: 'POST', body: JSON.stringify({ email }) });
  },

  async resetPassword({ resetToken, newPassword } = {}) {
    return request('/auth/reset', {
      method: 'POST',
      body: JSON.stringify({ resetToken, newPassword }),
    });
  },

  logout(redirectUrl) {
    // Remember the choice, or the automatic admin login would sign you
    // straight back in on the reload below.
    setAutoLoginDisabled(true);
    request('/auth/logout', { method: 'POST' })
      .catch(() => {})
      .finally(() => {
        writeToken(null);
        if (typeof window === 'undefined') return;
        if (redirectUrl) window.location.href = redirectUrl;
        else window.location.reload();
      });
  },

  redirectToLogin(fromUrl) {
    if (typeof window === 'undefined') return;
    const next = fromUrl || window.location.href;
    window.location.href = `/login?from_url=${encodeURIComponent(next)}`;
  },
};

/** The closed site: asking for access, and the codes that open it (server/closedSite.js). */
const post = (path, body) => request(path, { method: 'POST', body: JSON.stringify(body) });
const access = {
  /** Does this code open the site? { ok, email } */
  check: (code) => post('/access/check', { code }),
  /** Send a six-figure code to an address, to show that it is theirs. */
  verify: (email) => post('/access/verify', { email }),
  /** Ask for access: { full_name, email, reason, code }, with the code that was sent. */
  request: (form) => post('/access/request', form),
  /** Email a person their own access code again. */
  sendCode: (email) => post('/access/send-code', { email }),
  /** Approve a request or turn it down (admin): { status, code, emailed, reason }. */
  answer: (answer) => post('/access/answer', answer),
};

export const mwuk = {
  entities,
  auth,
  /** Have the server read the Met Office's warnings now; it answers with the record it keeps. */
  refreshWarnings: () => request('/functions/getMetOfficeWarnings', { method: 'POST', body: '{}' }),
  /** Email a new outlook to the people who asked for it (admin): { recipients, sent, message }. */
  sendOutlookEmails: (outlook) => request('/outlook-emails', { method: 'POST', body: JSON.stringify(outlook) }),
  access,

  /** Keeps the file in the server's uploads and gives its address: { file_url }. */
  async uploadFile(file) {
    const body = new FormData();
    body.append('file', file);
    const res = await fetch(`${API}/upload`, { method: 'POST', headers: authHeaders(), body });
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || `Upload failed: ${res.status}`);
    return res.json();
  },

  logPageView: (page) => request('/logs/page-view', { method: 'POST', body: JSON.stringify({ page, at: new Date().toISOString() }) }),
};
