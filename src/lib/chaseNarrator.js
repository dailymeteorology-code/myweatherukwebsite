/* ════════════════════════════════════════════════════════════════════════════
   Storm chase narration (10 Dec 2026): the phone's own voice (Web Speech API, a British English voice where the
   phone has one) for turns, traffic and storms.

   Turns and hail are said at once (a turn cuts off anything less important being said). Traffic and storm news is
   said only when it is new or has changed enough to matter, and never too often: each kind of news has its own
   quiet time (traffic 3 minutes, a storm on the route 2, other storm news 4), the same news is not said again for 10 minutes unless it has changed,
   and storm news waits while a turn is coming up. Muted, nothing is spoken but every line is still kept, so the
   screen and the tests can read what would have been said (window.__chaseSpoken on the development preview).
   ════════════════════════════════════════════════════════════════════════════ */
const RANK = { turn: 3, hazard: 3, traffic: 2, route: 2, storm: 1, info: 1 };
const GAP = { traffic: 3 * 60e3, route: 2 * 60e3, storm: 4 * 60e3, info: 30e3 };
const REPEAT = 10 * 60e3;

function britishVoice() {
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
  const vs = synth?.getVoices?.() || [];
  return vs.find((v) => v.lang === 'en-GB' && /Daniel|Kate|Serena|Google UK English Female|Martha|Arthur/i.test(v.name))
    || vs.find((v) => v.lang === 'en-GB') || vs.find((v) => /^en[-_]GB/i.test(v.lang)) || null;
}

/** onLine(line) is told of every line, spoken or not: { text, kind, at, spoken } */
export function createNarrator({ now = Date.now, onLine = null } = {}) {
  const synth = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
  let muted = false, current = null, voice = null;
  const lastKind = new Map(), lastKey = new Map();
  const queue = [];
  const log = [];
  if (synth?.addEventListener) synth.addEventListener('voiceschanged', () => { voice = britishVoice(); });
  voice = britishVoice();

  const record = (text, kind, spoken) => {
    const line = { text, kind, at: now(), spoken };
    log.push(line);
    if (log.length > 200) log.shift();
    if (import.meta.env?.DEV && typeof window !== 'undefined') {
      (window.__chaseSpoken ||= []).push(line);
      console.info(`[chase] ${spoken ? 'say' : 'muted'} (${kind}): ${text}`);
    }
    onLine?.(line);
  };
  const speakNow = (item) => {
    record(item.text, item.kind, !muted && !!synth);
    if (muted || !synth) { current = null; pump(); return; }
    const u = new SpeechSynthesisUtterance(item.text);
    u.lang = 'en-GB';
    if (voice) u.voice = voice;
    u.rate = 1; u.pitch = 1; u.volume = 1;
    current = { ...item, u };
    const done = () => { if (current?.u === u) { current = null; pump(); } };
    u.onend = done; u.onerror = done;
    /* a stuck queue (iOS can leave one) is cleared first */
    if (synth.paused) synth.resume();
    synth.speak(u);
    /* never wait for ever on an end that does not come */
    setTimeout(done, Math.min(20000, 2500 + item.text.length * 90));
  };
  function pump() {
    if (current) return;
    while (queue.length && now() - queue[0].at > 20000) queue.shift();     // too old to be worth saying
    const next = queue.shift();
    if (next) speakNow(next);
  }

  return {
    log,
    get muted() { return muted; },
    /** Say something. kind: turn | hazard | traffic | route (a storm on the route) | storm | info. key: the same news (not said again for 10
        minutes unless force). Returns whether it was taken. */
    say(text, { kind = 'info', key = null, force = false } = {}) {
      if (!text) return false;
      const t = now();
      if (!force && key && lastKey.has(key) && t - lastKey.get(key) < REPEAT) return false;
      if (!force && GAP[kind] && lastKind.has(kind) && t - lastKind.get(kind) < GAP[kind]) return false;
      if (key) lastKey.set(key, t);
      lastKind.set(kind, t);
      const item = { text, kind, rank: RANK[kind] || 1, at: t };
      if (current && item.rank > current.rank && synth && !muted) {
        /* more important: what is being said stops */
        queue.unshift(item);
        const u = current.u; current = null;
        try { synth.cancel(); } catch { /* nothing to stop */ }
        if (u) { u.onend = null; u.onerror = null; }
        pump();
        return true;
      }
      if (item.rank >= 3) queue.unshift(item); else queue.push(item);
      if (queue.length > 4) queue.splice(4);
      pump();
      return true;
    },
    /** forget a key, so its news can be said again when it comes back */
    forget(key) { lastKey.delete(key); },
    setMuted(m) {
      muted = !!m;
      if (muted && synth) { try { synth.cancel(); } catch { /* none */ } current = null; queue.length = 0; }
    },
    /** iOS speaks only after a tap has started speech once: called from the Start button */
    unlock() {
      if (!synth) return;
      try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; u.lang = 'en-GB'; synth.speak(u); } catch { /* none */ }
      voice = britishVoice();
    },
    stop() { if (synth) { try { synth.cancel(); } catch { /* none */ } } current = null; queue.length = 0; },
    get available() { return !!synth; },
  };
}
