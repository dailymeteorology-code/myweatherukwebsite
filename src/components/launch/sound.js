/* The launch screen's sound (4 Dec 2026): music and sound effects, all made here in the browser (Web Audio), so
   there is no sound file to load and nothing borrowed from anywhere.

     music    a slow four-chord loop: soft pad, a deep bass note, a quiet plucked pattern with an echo
     the core a low hum that grows and quickens as the next teaser nears (setCharge)
     burst()  the pull-in (a rising rush), the boom on the flash, then a chime as the teaser comes out
     launch() the same, bigger, and it lands on a bright chord
     tick()   the last ten seconds;  open() / close()  a teaser tile

   Sound is on unless the person turned it off. A browser will not let a page make sound until the person has
   touched it, so until then `locked` is true and the first tap, click or key starts it. The music stops while the
   tab is not being looked at. */
const KEY = 'mwuk_launch_sound';
const hz = (m) => 440 * 2 ** ((m - 69) / 12);
const BAR = 8;                                       // seconds a chord lasts
const CHORDS = [
  { bass: 38, pad: [50, 53, 57, 64], arp: [62, 65, 69, 72, 76] },   // D minor 9
  { bass: 34, pad: [50, 53, 58, 60], arp: [62, 65, 70, 72, 77] },   // B flat major 9
  { bass: 41, pad: [48, 53, 57, 67], arp: [60, 65, 69, 72, 79] },   // F add 9
  { bass: 36, pad: [52, 55, 60, 62], arp: [64, 67, 72, 74, 79] },   // C add 9
];
const PATTERN = [0, -1, 2, 1, -1, 3, 2, -1, 4, -1, 3, 1, 2, -1, 0, -1];   // which arp note on each half second; -1 rests

export const soundWanted = () => { try { return localStorage.getItem(KEY) !== '0'; } catch { return true; } };

export function createSound({ onState } = {}) {
  const AC = window.AudioContext || window.webkitAudioContext;
  let on = soundWanted();
  let ctx = null, master = null, music = null, fx = null, rev = null, echo = null, hum = null, meter = null;
  let timer = 0, nextBar = 0, bar = 0, charge = 0, dead = false;
  const state = () => ({ on, locked: !ctx || ctx.state !== 'running', supported: !!AC });
  const tell = () => { if (!dead) onState?.(state()); };

  function impulse(seconds) {
    const n = Math.floor(ctx.sampleRate * seconds), buf = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 2.6; }
    return buf;
  }
  function noise(seconds) {
    const n = Math.floor(ctx.sampleRate * seconds), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  function build() {
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = on ? 0.8 : 0;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 5;
    meter = ctx.createAnalyser(); meter.fftSize = 1024;
    master.connect(comp); comp.connect(ctx.destination); comp.connect(meter);
    rev = ctx.createConvolver(); rev.buffer = impulse(3.4);
    const wet = ctx.createGain(); wet.gain.value = 0.55; rev.connect(wet); wet.connect(master);
    music = ctx.createGain(); music.gain.value = 0.5; music.connect(master); music.connect(rev);
    fx = ctx.createGain(); fx.gain.value = 0.9; fx.connect(master); fx.connect(rev);
    echo = ctx.createDelay(1); echo.delayTime.value = 0.375;
    const fb = ctx.createGain(); fb.gain.value = 0.42; echo.connect(fb); fb.connect(echo); echo.connect(music);
    /* the core's hum: two low notes a fifth apart, with a wobble that quickens as it charges */
    const g = ctx.createGain(); g.gain.value = 0; g.connect(fx);
    const trem = ctx.createGain(); trem.gain.value = 0.8; trem.connect(g);
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.6; const depth = ctx.createGain(); depth.gain.value = 0.2; lfo.connect(depth); depth.connect(trem.gain);
    const a = ctx.createOscillator(); a.type = 'sine'; a.frequency.value = hz(26);
    const b = ctx.createOscillator(); b.type = 'triangle'; b.frequency.value = hz(33); const bg = ctx.createGain(); bg.gain.value = 0.35;
    a.connect(trem); b.connect(bg); bg.connect(trem); a.start(); b.start(); lfo.start();
    hum = { g, lfo, stop: () => { a.stop(); b.stop(); lfo.stop(); } };
    ctx.onstatechange = tell;
  }

  /* one note with a soft start and end */
  function tone(type, f, t, { attack = 0.02, hold = 0, release = 0.4, level = 0.1, to = fx, detune = 0 } = {}) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = f; o.detune.value = detune;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(level, t + attack);
    g.gain.setValueAtTime(level, t + attack + hold); g.gain.exponentialRampToValueAtTime(0.0001, t + attack + hold + release);
    o.connect(g); g.connect(to); o.start(t); o.stop(t + attack + hold + release + 0.05);
    return o;
  }

  function playBar(ch, t, n) {
    /* bass */
    tone('sine', hz(ch.bass), t, { attack: 1.4, hold: BAR - 2, release: 3, level: 0.2, to: music });
    tone('triangle', hz(ch.bass + 12), t, { attack: 2, hold: BAR - 3, release: 3, level: 0.035, to: music });
    /* pad: two slightly out-of-tune notes each, through a filter that opens as the core charges */
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.6;
    lp.frequency.setValueAtTime(520 + charge * 1700, t); lp.frequency.linearRampToValueAtTime(900 + charge * 2200, t + BAR / 2); lp.frequency.linearRampToValueAtTime(520 + charge * 1700, t + BAR + 3);
    lp.connect(music);
    for (const m of ch.pad) for (const d of [-7, 7]) tone('sawtooth', hz(m), t, { attack: 2.6, hold: BAR - 3, release: 3.4, level: 0.022, to: lp, detune: d });
    /* the plucked pattern, every other bar a little fuller */
    PATTERN.forEach((k, i) => {
      if (k < 0 || (n % 2 === 0 && i % 4 === 3)) return;
      const at = t + i * (BAR / PATTERN.length);
      const g = ctx.createGain(); g.gain.value = 1; g.connect(music); g.connect(echo);
      tone('triangle', hz(ch.arp[k]), at, { attack: 0.008, release: 0.9, level: 0.045 + charge * 0.03, to: g });
    });
  }
  function schedule() {
    if (!ctx || ctx.state !== 'running') return;
    if (nextBar < ctx.currentTime) nextBar = ctx.currentTime + 0.15;
    while (nextBar < ctx.currentTime + 1.5) { playBar(CHORDS[bar % CHORDS.length], nextBar, bar); nextBar += BAR; bar += 1; }
  }

  /* ── the sound effects ── */
  function riser(t, dur, level = 0.3) {
    const src = ctx.createBufferSource(); src.buffer = noise(dur + 0.2);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.4;
    bp.frequency.setValueAtTime(260, t); bp.frequency.exponentialRampToValueAtTime(7000, t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(level, t + dur); g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.06);
    src.connect(bp); bp.connect(g); g.connect(fx); src.start(t); src.stop(t + dur + 0.1);
    const o = ctx.createOscillator(), og = ctx.createGain(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(55, t); o.frequency.exponentialRampToValueAtTime(520, t + dur);
    og.gain.setValueAtTime(0.0001, t); og.gain.exponentialRampToValueAtTime(level * 0.35, t + dur); og.gain.linearRampToValueAtTime(0.0001, t + dur + 0.05);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1800;
    o.connect(lp); lp.connect(og); og.connect(fx); o.start(t); o.stop(t + dur + 0.1);
  }
  function boom(t, big = false) {
    const len = big ? 2.8 : 1.9;
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sine';
    o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(34, t + 0.7);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(big ? 0.8 : 0.62, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g); g.connect(fx); o.start(t); o.stop(t + len + 0.1);
    const src = ctx.createBufferSource(); src.buffer = noise(1.6);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(5200, t); lp.frequency.exponentialRampToValueAtTime(160, t + 1.3);
    const ng = ctx.createGain(); ng.gain.setValueAtTime(big ? 0.4 : 0.3, t); ng.gain.exponentialRampToValueAtTime(0.0001, t + 1.5);
    src.connect(lp); lp.connect(ng); ng.connect(fx); src.start(t); src.stop(t + 1.6);
  }
  function chime(t, notes, level = 0.07) {
    notes.forEach((m, i) => {
      const at = t + i * 0.085;
      tone('sine', hz(m), at, { attack: 0.006, release: 2.4, level });
      tone('sine', hz(m) * 2.01, at, { attack: 0.006, release: 1.2, level: level * 0.28 });
    });
  }
  const ready = () => ctx && ctx.state === 'running' && on;

  function unlock() {
    if (dead || !AC) return;
    if (!ctx) build();
    if (ctx.state !== 'running' && !document.hidden) ctx.resume().then(() => { schedule(); tell(); }).catch(() => {});
    else { schedule(); tell(); }
  }
  const gesture = () => { if (on) unlock(); };
  const visible = () => {
    if (!ctx) return;
    if (document.hidden) ctx.suspend().catch(() => {});
    else if (on) ctx.resume().then(schedule).catch(() => {});
  };

  if (AC) {
    for (const e of ['pointerdown', 'keydown', 'touchend']) window.addEventListener(e, gesture, { passive: true });
    document.addEventListener('visibilitychange', visible);
    timer = setInterval(schedule, 400);
    /* a browser that already lets this site play starts at once; any other waits for the first touch */
    if (on) { try { build(); if (ctx.state === 'running') schedule(); } catch { ctx = null; } }
  }
  setTimeout(tell, 0);

  return {
    state,
    unlock,
    /** Turn the sound on or off, and remember it. */
    setOn(v) {
      on = !!v;
      try { if (on) localStorage.removeItem(KEY); else localStorage.setItem(KEY, '0'); } catch { /* private mode */ }
      if (on) { unlock(); if (master) master.gain.setTargetAtTime(0.8, ctx.currentTime, 0.12); }
      else if (ctx) { master.gain.setTargetAtTime(0, ctx.currentTime, 0.08); setTimeout(() => { if (!on && ctx) ctx.suspend().catch(() => {}); tell(); }, 500); }
      tell();
    },
    /** 0..1: how close the next teaser is. */
    setCharge(v) {
      charge = Math.max(0, Math.min(1, v));
      if (!ctx || !hum) return;
      hum.g.gain.setTargetAtTime(0.03 + charge * 0.16, ctx.currentTime, 0.6);
      hum.lfo.frequency.setTargetAtTime(0.6 + charge * 7, ctx.currentTime, 0.6);
    },
    /** A teaser coming out: the flash is 1.5 s after this. */
    burst() { if (!ready()) return; const t = ctx.currentTime + 0.02; riser(t, 1.5); boom(t + 1.5); chime(t + 1.75, [74, 81, 86, 88, 93]); },
    /** The launch itself. */
    launch() { if (!ready()) return; const t = ctx.currentTime + 0.02; riser(t, 1.5, 0.4); boom(t + 1.5, true); chime(t + 1.7, [62, 69, 74, 78, 81, 86, 90, 93], 0.09); chime(t + 2.6, [86, 90, 93, 98], 0.06); },
    tick(last = false) { if (ready()) tone('sine', hz(last ? 93 : 81), ctx.currentTime + 0.01, { attack: 0.004, release: 0.16, level: 0.09 }); },
    open() { if (!ready()) return; const t = ctx.currentTime + 0.01; tone('sine', hz(81), t, { attack: 0.004, release: 0.25, level: 0.07 }); tone('sine', hz(88), t + 0.07, { attack: 0.004, release: 0.4, level: 0.07 }); },
    close() { if (ready()) tone('sine', hz(74), ctx.currentTime + 0.01, { attack: 0.004, release: 0.22, level: 0.05 }); },
    /** How loud it is right now (0..1), for checking that it plays. */
    level() {
      if (!meter) return 0;
      const d = new Float32Array(meter.fftSize); meter.getFloatTimeDomainData(d);
      return Math.sqrt(d.reduce((s, v) => s + v * v, 0) / d.length);
    },
    destroy() {
      dead = true; clearInterval(timer);
      for (const e of ['pointerdown', 'keydown', 'touchend']) window.removeEventListener(e, gesture);
      document.removeEventListener('visibilitychange', visible);
      try { hum?.stop(); ctx?.close(); } catch { /* already closed */ }
      ctx = null;
    },
  };
}
