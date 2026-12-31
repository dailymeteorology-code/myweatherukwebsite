/* The stream goes by the server's clock, not the computer's (31 Dec 2026: the computer that streamed was 27 minutes slow, so the time on the picture, where
   the storm is and what counts as "now" all were, and the newest data seemed old). The server says its time with every call (link.js). */
let off = 0; const subs = new Set();
export const nowMs = () => Date.now() + off;
/** The server's time as it was just heard. Under a second and a half apart is the way here, not a wrong clock. */
export function clockIs(ms, own = Date.now()) { if (!Number.isFinite(ms)) return; const d = ms - own, was = off; off = Math.abs(d) < 1500 ? 0 : Math.abs(d - off) < 1500 ? off : d; if (off !== was) subs.forEach((f) => f()); }
export const onClock = (f) => { subs.add(f); return () => subs.delete(f); };

/* ── what is new: the server tells the moment something has come in (server/livestream/news.js), and what shows it asks for it at once ── */
const ears = new Map();
export const onNews = (what, f) => { if (!ears.has(what)) ears.set(what, new Set()); ears.get(what).add(f); return () => ears.get(what).delete(f); };
/** Tell of these; without a list, of everything (back after the line was lost). */
export const tellNews = (list = [...ears.keys()]) => { for (const w of list) ears.get(w)?.forEach((f) => f()); };
