/* The weather on the cards (glass.js): which of them it falls on, and how much of it there is. The top edge is one card's only: the first
   of the page (30 Dec 2026, the user: "always on the top card"). The glass is every card in sight. It rests out of sight; with the sky set to stand still, snow, drops and frost are there but do not move. */
import { useEffect, useRef } from 'react';
import { isWeakDevice } from '@/lib/weakDevice';
import { Edge, Pane } from './glass';
import { lookOf } from './look';

const shown = (el) => el.offsetParent !== null && el.offsetHeight > 20;
/* `page`: this place's own page (a phone keeps the one of its Home tab beside it, out of sight) */
function edgesNow(page) {
  const top = (el) => el.getBoundingClientRect().top;
  return [...page.querySelectorAll('.lw-wrap .lw-card')].filter(shown).sort((a, b) => top(a) - top(b)).slice(0, 1);
}

export default function OnCards({ weather, t, lat, lon, moves = true, off = false }) {
  const live = useRef({}), here = useRef(null);
  const l = lookOf(weather, t, lat ?? 52, lon ?? -1.5), temp = weather.temp ?? 8;
  /* freezing rain wets and freezes; in snow the glass stays dry; hail bounces as rain does */
  live.current = {
    moves, off, day: l.day, horizon: l.horizon, rain: Math.min(1, l.rain), snow: l.snow > 0 ? Math.min(1, 0.25 + l.snow * 0.75) : 0, lying: weather.lying || 0, temp,
    frost: Math.max(weather.frost || 0, temp <= 0 ? Math.min(1, 0.22 + -temp / 8) : 0), slant: l.slant * 0.6, blow: l.drift * 0.3, lean: Math.sign(l.drift) * l.wind, deep: 0,
  };
  useEffect(() => {
    const edges = new Map(), panes = new Map();
    let raf = 0, last = 0, seen = [], glass = [], stillFor = '';
    const find = () => {
      const page = here.current?.closest('.lx'); if (!page) return;
      const s = live.current, tall = window.innerHeight, inSight = (el) => { const r = el.getBoundingClientRect(); return r.bottom > -80 && r.top < tall + 80; };
      const tops = s.off ? [] : edgesNow(page), cards = s.off ? [] : [...page.querySelectorAll('.lw-wrap .lw-card')].filter((el) => shown(el) && inSight(el)).slice(0, isWeakDevice() ? 4 : 12);
      for (const [m, keep] of [[edges, tops], [panes, new Set([...cards, ...[...panes.keys()].filter((el) => el.isConnected && !s.off)])]]) for (const [el, q] of m) if (!(keep.includes ? keep.includes(el) : keep.has(el))) { q.end(); m.delete(el); }
      const need = s.rain > 0 || s.snow > 0;
      for (const el of tops) if (!edges.has(el) && need) edges.set(el, new Edge(el));
      for (const el of cards) if (!panes.has(el) && (s.rain > 0 || s.frost > 0)) panes.set(el, new Pane(el));
      seen = [...edges].filter(([el]) => inSight(el)).map(([, q]) => q); glass = cards.map((el) => panes.get(el)).filter(Boolean);
      go();
    };
    const frame = (now) => {
      raf = 0;
      if (last && now - last < 30 && isWeakDevice()) { raf = requestAnimationFrame(frame); return; }          // (a slow device: half as often, on fewer cards)
      const s = live.current, dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016), still = !s.moves;
      last = now; s.deep = window.innerWidth > 820 ? 23 : 15;
      const key = [s.rain, s.snow, s.frost, s.day, seen.length, glass.length, window.innerWidth].join();
      if (still && key === stillFor && !seen.some((e) => e.play?.busy)) return;
      stillFor = still ? key : '';
      for (const e of seen) { e.step(s, dt, still, go); if (still) e.drawn = -9; e.draw(s); }
      for (const p of glass) p.step(s, dt, still);
      if (still && !document.hidden && seen.some((e) => e.play?.busy)) raf = requestAnimationFrame(frame);       // (played with, it moves all the same)
      if (!still && !document.hidden && (s.rain > 0 || s.snow > 0 || seen.some((e) => e.busy) || glass.some((p) => p.busy))) raf = requestAnimationFrame(frame);
    };
    const go = () => { if (!raf && !document.hidden && (seen.length || glass.length)) { last = 0; raf = requestAnimationFrame(frame); } };
    find();
    const again = setInterval(find, 600);
    window.addEventListener('scroll', find, { passive: true });
    return () => { clearInterval(again); window.removeEventListener('scroll', find); cancelAnimationFrame(raf); for (const m of [edges, panes]) for (const q of m.values()) q.end(); };
  }, []);
  return <i ref={here} hidden />;
}
