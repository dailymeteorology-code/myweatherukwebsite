/* The visitor's session on this device: the key it is kept under, and the header that carries it to the
   site's own server. One place, so nothing else needs to know the key's name (28 Dec 2026). */
const KEY = 'mwuk_session';
const KEY_BEFORE = 'base44_access_token';   // its name until 28 Dec 2026: whoever was signed in stays signed in. Can go after February 2027

export function readToken() {
  try {
    const now = localStorage.getItem(KEY);
    if (now) return now;
    const before = localStorage.getItem(KEY_BEFORE);
    if (before) localStorage.setItem(KEY, before);
    return before || null;
  } catch {
    return null;                             // private mode, or storage switched off
  }
}

export function writeToken(token) {
  try {
    if (token) localStorage.setItem(KEY, token);
    else localStorage.removeItem(KEY);
    localStorage.removeItem(KEY_BEFORE);
  } catch { /* not fatal: the session just won't outlive the page */ }
}

/** The header that says who is asking; empty for a visitor who is not signed in. */
export function authHeaders() {
  const t = readToken();
  return t ? { Authorization: `Bearer ${t}` } : {};
}
