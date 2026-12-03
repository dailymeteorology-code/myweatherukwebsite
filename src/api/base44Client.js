/**
 * Self-hosted replacement for the Base44 SDK client.
 *
 * Every page and component in this project is a byte-identical copy of the
 * Base44 export, so they all still call `base44.entities.X.list()`,
 * `base44.auth.me()`, `base44.functions.invoke()` and so on. This module keeps
 * that exact call surface but points it at the local Express server in
 * ../../server instead of Base44's cloud backend. Nothing else in the app had
 * to change, which means a fresh export of any component drops straight in.
 *
 * Surface implemented (everything the app actually uses):
 *   entities.<Name>.list(sort?, limit?) / .filter(query, sort?, limit?)
 *   entities.<Name>.get(id) / .create(data) / .update(id, data) / .delete(id)
 *   entities.<Name>.subscribe(cb) -> unsubscribe()
 *   auth.me / login / logout / redirectToLogin / setToken / getToken
 *   auth.loginViaEmailPassword / loginWithProvider / register
 *   auth.verifyOtp / resendOtp / resetPasswordRequest / resetPassword
 *   functions.invoke(name, payload)
 *   integrations.Core.InvokeLLM / SendEmail / UploadFile
 *   appLogs.logUserInApp(pageName)
 *   getConfig()
 */

const API = import.meta.env.VITE_API_BASE_URL || '/api';

/* ── session token ─────────────────────────────────────────────────────────
 * Base44 kept its access token in localStorage under `base44_access_token`
 * and app-params.js still reads that key, so we use the same one. The local
 * server issues opaque session tokens; nothing parses them client-side.
 */
const TOKEN_KEY = 'base44_access_token';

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
      localStorage.setItem(TOKEN_KEY, token);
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

function readToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || null;
  } catch {
    return null; // private mode / storage disabled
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

function writeToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* not fatal — the session just won't survive a reload */
  }
}

async function request(path, options = {}) {
  const token = readToken();
  const res = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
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
 * Base44's list/filter take a sort string like '-created_date' and an optional
 * limit; filter also takes an equality query object. Encode all three as query
 * params so the server can apply them.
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
 * Base44 pushed entity changes to subscribers. The local server exposes the
 * same thing over Server-Sent Events; one shared connection fans out to every
 * subscriber so multiple components don't each open a stream.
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
      // Shape matches the SDK's callback payload: { type, data }.
      for (const cb of subs) {
        try {
          cb({ type: event.type, data: event.data });
        } catch (err) {
          console.error('[base44Client] subscriber threw:', err);
        }
      }
    };
    eventSource.onerror = () => {
      // EventSource reconnects on its own; nothing to do but avoid noisy logs.
    };
  } catch (err) {
    console.warn('[base44Client] live updates unavailable:', err?.message);
  }
}

/* ── static fallback (Netlify) ────────────────────────────────────────────
 * The GitHub → Netlify build has no server. When the API is unreachable (or
 * answers with the SPA's HTML instead of JSON), read the public snapshot that
 * `npm run export:public` writes to /static-data/<Entity>.json, and apply the
 * same filter / sort / limit here. Entities without a snapshot return [].
 */
const staticCache = new Map();
async function staticRows(name) {
  if (!staticCache.has(name)) {
    staticCache.set(name, fetch(`/static-data/${name}.json`)
      .then((r) => (r.ok && (r.headers.get('content-type') || '').includes('json') ? r.json() : []))
      .catch(() => []));
  }
  return staticCache.get(name);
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
    if (err?.status && err.status !== 404 && err.status < 500) throw err; // real auth/validation errors
    return applyQuery(await staticRows(name), opts);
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
    async get(id) {
      return request(`/entities/${name}/${encodeURIComponent(id)}`);
    },
    async create(data) {
      return request(`/entities/${name}`, { method: 'POST', body: JSON.stringify(data) });
    },
    async bulkCreate(rows) {
      return request(`/entities/${name}/bulk`, {
        method: 'POST',
        body: JSON.stringify(Array.isArray(rows) ? rows : [rows]),
      });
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

/**
 * Entities are created on first access rather than from a fixed list, so an
 * export that adds a new entity needs no change here — the server creates the
 * collection the first time it is written to.
 */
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

  setToken(token) {
    writeToken(token);
    return token;
  },

  /** Cheap signed-in check that never throws. */
  async isAuthenticated() {
    try {
      await auth.me();
      return true;
    } catch {
      return false;
    }
  },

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

  /** Which sign-in buttons work here: { apple, google }. */
  async providers() {
    let google = false;
    try { google = !!(await request('/auth/providers'))?.google; } catch { /* no button */ }
    return { apple: !!appBridge(), google };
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

  /** Alias kept for callers that use the SDK's generic login(). */
  async login(email, password) {
    return auth.loginViaEmailPassword(email, password);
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
    // No hosted login page when self-hosting — the app serves its own /login.
    if (typeof window === 'undefined') return;
    const next = fromUrl || window.location.href;
    window.location.href = `/login?from_url=${encodeURIComponent(next)}`;
  },
};

const functions = {
  async invoke(name, payload = {}) {
    return request(`/functions/${encodeURIComponent(name)}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
};

const integrations = {
  Core: {
    /**
     * Base44 ran these server-side with its own provider keys. The local server
     * does the same with whatever is configured in .env, and returns a clear
     * error when nothing is — see server/integrations.js.
     */
    async InvokeLLM(params) {
      return request('/integrations/invoke-llm', {
        method: 'POST',
        body: JSON.stringify(params || {}),
      });
    },

    async SendEmail(params) {
      return request('/integrations/send-email', {
        method: 'POST',
        body: JSON.stringify(params || {}),
      });
    },

    /** Stores the file under server/uploads and returns its served URL. */
    async UploadFile({ file }) {
      const token = readToken();
      const body = new FormData();
      body.append('file', file);
      const res = await fetch(`${API}/upload`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body,
      });
      if (!res.ok) throw new Error(`Upload failed: ${res.status}`);
      return res.json(); // { file_url }
    },
  },
};

/** Page-view logging. Base44 collected these centrally; we keep them local. */
const appLogs = {
  async logUserInApp(pageName) {
    return request('/logs/page-view', {
      method: 'POST',
      body: JSON.stringify({ page: pageName, at: new Date().toISOString() }),
    });
  },
};

/** Some components read the app id off the client to build API URLs. */
function getConfig() {
  return {
    appId: import.meta.env.VITE_BASE44_APP_ID || 'self-hosted',
    serverUrl: API,
  };
}

export const base44 = { entities, auth, functions, integrations, appLogs, getConfig };
export default base44;
