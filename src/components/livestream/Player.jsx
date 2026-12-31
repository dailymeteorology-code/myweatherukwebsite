/* The music heard with the stream (31 Dec 2026). Only one window plays it: OBS while it has the stream, otherwise the stream's own window (pages/LiveStream).
   One piece runs into the next; a camera with its sound on air is heard over it. */
import { useEffect, useRef } from 'react';
import { PIECES, playingNow, urlOf, wantsMusic } from './music';

export default function Music({ show, mine, talks, onHeld }) {
  const now = useRef(null), held = useRef(false), say = useRef(onHeld); say.current = onHeld;
  const on = !!mine && wantsMusic(show), M = show.music || {}; now.current = { on, M, level: Math.max(0, Math.min(1, M.volume ?? 0.6)) ** 1.6 * (talks ? 0.22 : 1) };
  useEffect(() => {
    const playing = new Map(), bad = new Map(); let last = performance.now(), warmed = null;
    const hold = (v) => { if (held.current !== v) { held.current = v; say.current?.(v); } };
    const start = (a) => { const p = a.el.play(); p?.then(() => { a.began = true; hold(false); }).catch((e) => { if (e?.name === 'NotAllowedError') hold(true); }); };
    const open = (key, piece) => {
      /* one of the user's own that is not there any more: one of ours in its place */
      const it = piece.url && bad.has(piece.id) ? PIECES[piece.title.length % PIECES.length] : piece, el = new Audio(urlOf(it)); el.preload = 'auto'; el.volume = 0; if (it !== piece) el.loop = true;
      const a = { el, level: 0, goal: 0, began: false, piece }; el.addEventListener('error', () => { bad.set(piece.id, performance.now()); el.pause(); playing.delete(key); }); el.addEventListener('ended', () => { playing.delete(key); }); playing.set(key, a); return a;
    };
    const tick = () => {
      const t = performance.now(), dt = Math.min(1, (t - last) / 1000), { on: want, M: m, level } = now.current; last = t;
      const p = want ? playingNow(m) : null, key = p && `${p.piece.id}@${Math.round(p.start / 1500)}`, near = p && [key, `${p.piece.id}@${Math.round(p.start / 1500) - 1}`, `${p.piece.id}@${Math.round(p.start / 1500) + 1}`].find((k) => playing.has(k));
      if (p && (near || !bad.has(p.piece.id) || t - bad.get(p.piece.id) > 5000)) {
        const a = near ? playing.get(near) : open(key, p.piece); a.goal = 1;
        if (a.el.paused && !a.el.ended && (!a.asked || t - a.asked > 4000)) { a.asked = t; if (p.at > 2 && !a.el.loop) a.el.currentTime = p.at; start(a); }
        else if (a.began && !a.el.loop && a.el.readyState > 2 && Math.abs(a.el.currentTime - p.at) > 4) a.el.currentTime = p.at;
        if (p.piece.secs - p.at < 25 && p.next && warmed !== p.next.id) { const w = new Audio(urlOf(p.next)); w.preload = 'auto'; warmed = p.next.id; }
      }
      for (const [k, a] of playing) {
        /* the last bars of one that has had its time are left to ring; one that was sent off goes in a moment */
        const mine = p && (k === near || k === key), rings = !mine && want && a.piece.secs - a.el.currentTime < 4; a.goal = mine || rings ? 1 : 0;
        a.level += Math.sign(a.goal - a.level) * Math.min(Math.abs(a.goal - a.level), dt / (a.goal ? 1.6 : 1.1)); a.loud = (a.loud ?? level) + (level - (a.loud ?? level)) * Math.min(1, dt * 3);
        a.el.volume = Math.max(0, Math.min(1, a.level * a.loud)); if (!a.goal && a.level <= 0.001) { a.el.pause(); a.el.removeAttribute('src'); playing.delete(k); }
      }
      if (!want) hold(false);
      if (import.meta.env.DEV) window.__music = { held: held.current, playing: [...playing].map(([k, a]) => [k, +a.el.currentTime.toFixed(1), +a.el.volume.toFixed(3), a.el.paused]), p: p && [p.piece.title, +p.at.toFixed(1)] };
    };
    const t = setInterval(tick, 80), touch = () => { for (const a of playing.values()) if (a.goal && a.el.paused) start(a); };
    window.addEventListener('pointerdown', touch); window.addEventListener('keydown', touch);
    return () => { clearInterval(t); window.removeEventListener('pointerdown', touch); window.removeEventListener('keydown', touch); for (const a of playing.values()) { a.el.pause(); a.el.removeAttribute('src'); } };
  }, []);
  return null;
}
