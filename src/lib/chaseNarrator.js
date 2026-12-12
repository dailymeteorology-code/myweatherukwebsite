/* ════════════════════════════════════════════════════════════════════════════
   Storm chase narration (10 Dec 2026): the phone's own voice (Web Speech API) for turns, traffic and storms.

   12 Dec 2026 (the user: "make the voice more natural as it sounds too AI"): the best voice the device has is
   chosen, not the first British one. Phones and computers carry very different voices under the same API: Edge
   has Microsoft's neural "Online (Natural)" voices, Apple devices their "Premium" and "Enhanced" downloads,
   Chrome "Google UK English", and every one of them also has old robotic and novelty voices. They are ranked
   (voiceScore below): British English first, then a natural / neural / premium / enhanced voice, then any other
   British voice, then any English; the novelty voices last. The visitor can pick another in the menu (kept by
   the page), and hear it with a test line. Spoken at about normal speed (1.03, as most of these voices are a
   touch slow at 1) and normal pitch.

   Turns and hail are said at once (a turn cuts off anything less important being said). Traffic and storm news is
   said only when it is new or has changed enough to matter, and never too often: each kind of news has its own
   quiet time (traffic 3 minutes, a storm on the route 2, other storm news 4), the same news is not said again for 10 minutes unless it has changed,
   and storm news waits while a turn is coming up. Muted, nothing is spoken but every line is still kept, so the
   screen and the tests can read what would have been said (window.__chaseSpoken on the development preview).
   ════════════════════════════════════════════════════════════════════════════ */
const RANK = { turn: 3, hazard: 3, traffic: 2, route: 2, storm: 1, info: 1 };
const GAP = { traffic: 3 * 60e3, route: 2 * 60e3, storm: 4 * 60e3, info: 30e3 };
const REPEAT = 10 * 60e3;
const RATE = 1.03;

/* novelty and old formant voices on Apple devices and old desktops: never chosen for you */
const NOVELTY = /\b(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Good News|Jester|Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox|Deranged|Hysterical|Fred|Junior|Ralph|Kathy|Princess)\b/i;
/* Apple's newer character voices: fine, but plainer than the British ones */
const CHARACTER = /\b(Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley)\b/i;

/** How good a voice should sound for this, higher better; below 0 not English (never offered). */
export function voiceScore(v) {
  const lang = String(v?.lang || '').replace('_', '-').toLowerCase();
  if (!lang.startsWith('en')) return -1;
  const n = String(v?.name || '');
  let s = lang === 'en-gb' ? 100 : /^en-(ie|au|nz)/.test(lang) ? 62 : 50;
  if (/Natural|Neural/i.test(n)) s += 45;
  if (/\bOnline\b/i.test(n)) s += 15;
  if (/Premium/i.test(n)) s += 42; else if (/Enhanced/i.test(n)) s += 36;
  if (/Siri/i.test(n)) s += 30;
  if (/Google UK English/i.test(n)) s += 28; else if (/^Google/i.test(n)) s += 14;
  if (/Compact/i.test(n)) s -= 15;
  if (/Desktop/i.test(n)) s -= 4;
  if (CHARACTER.test(n)) s -= 40;
  if (NOVELTY.test(n)) s -= 150;
  if (v?.default) s += 1;
  return s;
}
/** English voices, best first */
export function rankVoices(voices) {
  return (voices || []).filter((v) => voiceScore(v) >= 0)
    .sort((a, b) => voiceScore(b) - voiceScore(a) || String(a.name).localeCompare(String(b.name)));
}
/** a voice's name for a menu: "Sonia (Natural), UK" from "Microsoft Sonia Online (Natural) - English (United Kingdom)" */
export function voiceLabel(v) {
  const lang = String(v?.lang || '').replace('_', '-');
  const where = { 'en-GB': 'UK', 'en-IE': 'Ireland', 'en-US': 'US', 'en-AU': 'Australia', 'en-NZ': 'New Zealand', 'en-CA': 'Canada', 'en-IN': 'India', 'en-ZA': 'South Africa' }[lang] || lang;
  const name = String(v?.name || 'Voice').replace(/^Microsoft\s+/i, '').replace(/\s*-\s*English.*$/i, '').replace(/\s+Online\b/i, '').trim();
  return /UK English|British/i.test(name) ? name : `${name}, ${where}`;
}

/** onLine(line) is told of every line, spoken or not: { text, kind, at, spoken }; onVoices(list) when the
    device's voices are known (they come in late in some browsers) */
export function createNarrator({ now = Date.now, onLine = null, onVoices = null } = {}) {
  const synth = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
  let muted = false, current = null, voice = null, wanted = null;
  const lastKind = new Map(), lastKey = new Map();
  const queue = [];
  const log = [];
  const all = () => rankVoices(synth?.getVoices?.() || []);
  /* the visitor's choice when the device has it, else the best */
  const pick = () => {
    const list = all();
    voice = (wanted && list.find((v) => v.voiceURI === wanted || v.name === wanted)) || list[0] || null;
    return list;
  };
  const voicesChanged = () => { const list = pick(); onVoices?.(list); };
  if (synth?.addEventListener) synth.addEventListener('voiceschanged', voicesChanged);
  pick();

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
  const utter = (text) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = voice?.lang || 'en-GB';
    if (voice) u.voice = voice;
    u.rate = RATE; u.pitch = 1; u.volume = 1;
    return u;
  };
  const speakNow = (item) => {
    record(item.text, item.kind, !muted && !!synth);
    if (muted || !synth) { current = null; pump(); return; }
    const u = utter(item.text);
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
  const hush = () => {
    const u = current?.u; current = null;
    if (u) { u.onend = null; u.onerror = null; }
    try { synth?.cancel(); } catch { /* nothing to stop */ }
  };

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
        hush();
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
      if (muted && synth) { hush(); queue.length = 0; }
    },
    /** the device's English voices, best first */
    voices() { return pick(); },
    /** the voice in use (null before the device has said which it has) */
    get voice() { return voice; },
    /** use this voice (its voiceURI; null: the best the device has) */
    setVoice(uri) { wanted = uri || null; pick(); },
    /** a sample line in the voice now in use, said at once whatever else is going on (even muted: it was asked for) */
    test(text = 'In half a mile, at the roundabout, take the second exit.') {
      if (!synth) return false;
      queue.length = 0;
      hush();
      const u = utter(text);
      if (synth.paused) synth.resume();
      synth.speak(u);
      return true;
    },
    /** iOS speaks only after a tap has started speech once: called from the Start button */
    unlock() {
      if (!synth) return;
      try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; u.lang = 'en-GB'; synth.speak(u); } catch { /* none */ }
      pick();
    },
    stop() { if (synth) hush(); queue.length = 0; },
    get available() { return !!synth; },
    destroy() { if (synth?.removeEventListener) synth.removeEventListener('voiceschanged', voicesChanged); },
  };
}
