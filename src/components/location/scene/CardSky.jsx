/* The live sky on a small card (2 Jan 2027, the user: "update the cards on the home page on PC to have the new backgrounds"): the same picture as Location
   Weather's, drawn by the one engine all cards share (shared.js). Each is first drawn as a still; those in sight then move, unless the device is a slow
   one, where only the card under the pointer does. `weather`, `t`, `lat`, `lon` as in Scene.jsx. */
import React, { useEffect, useRef, useState } from 'react';
import SkyBackdrop from '@/components/location/SkyBackdrop';
import { css, lookOf, paleOf } from './look';
import { skyMoves } from './moving';
import { addCard, smallSky, wakeCards } from './shared';

export default function CardSky({ weather, t, lat, lon, horizon = 0.8 }) {
  const ref = useRef(null), [state, setState] = useState('wait'), l = lookOf(weather, t, lat, lon), pale = paleOf(l), live = useRef({});
  live.current.weather = weather; live.current.t = t;
  const key = JSON.stringify([weather, Math.round(t / 3e5)]);
  useEffect(() => {
    const canvas = ref.current, hover = canvas.closest('a, [role="group"]') || canvas, card = { seen: false, over: false, moves: skyMoves(), sky: null, at: 0 };
    let gone = false, off = () => {}, had = null;
    card.draw = (now) => {
      const { weather: w, t: ms } = live.current, still = !card.at || had !== w;
      if (card.sky.draw(w, ms, canvas, still ? 0 : (now - card.at) / 1000)) { card.at = now; had = w; setState('on'); } else if (!gone) setState('plain');
    };
    const size = () => { const b = canvas.getBoundingClientRect(), d = Math.min(1.5, window.devicePixelRatio || 1), w = Math.round(canvas.offsetWidth * d), h = Math.round(canvas.offsetHeight * d); if (b.width && (canvas.width !== w || canvas.height !== h)) { canvas.width = w; canvas.height = h; return true; } return false; };
    const io = new IntersectionObserver(([e]) => { card.seen = e.isIntersecting; if (card.seen) card.first?.(); wakeCards(); }, { rootMargin: '160px' });
    const over = () => { card.over = card.moves; wakeCards(); }, out = () => { card.over = false; };
    hover.addEventListener('pointerenter', over); hover.addEventListener('pointerleave', out);
    size(); io.observe(canvas);
    const ro = new ResizeObserver(() => { if (size() && card.sky) { card.at = 0; card.draw(performance.now()); } });
    ro.observe(canvas);
    smallSky({ lat, lon, hz: horizon, wide: 104, room: [0.62, 0.82, 0.42, 0.62], seed: Math.round((lat + 90) * 31 + (lon + 180) * 7) }).then((sky) => {
      if (gone) { sky?.end(); return; }
      if (!sky) { setState('plain'); return; }
      card.sky = sky;
      card.again = async () => { await sky.moon(live.current.weather, live.current.t); if (gone) return; if (card.seen) { card.at = 0; card.draw(performance.now()); card.first = null; } else card.first = card.again; };
      card.again(); off = addCard(card);
    });
    live.current.card = card;
    return () => { gone = true; off(); card.sky?.end(); io.disconnect(); ro.disconnect(); hover.removeEventListener('pointerenter', over); hover.removeEventListener('pointerleave', out); };
  }, [lat, lon, horizon]);
  useEffect(() => { live.current.card?.again?.(); }, [key]);         // other weather, or five minutes on
  return (
    <span className="absolute inset-0 block" style={{ background: `linear-gradient(180deg, ${css(l.zenith)}, ${css(l.horizon)} ${Math.round(horizon * 100)}%, ${css(l.horizon.map((v) => v * 0.5))} ${Math.round(horizon * 100)}%)` }}>
      {state === 'plain' ? <SkyBackdrop contained {...weather} morning={new Date(t).getHours() < 12} /> : <canvas ref={ref} className="absolute inset-0 w-full h-full" style={{ opacity: state === 'on' ? 1 : 0, transition: 'opacity 0.5s ease' }} />}
      <i className="absolute inset-0" style={{ background: `linear-gradient(180deg, rgba(8, 15, 30, ${(0.32 * pale).toFixed(2)}), rgba(8, 15, 30, ${(0.22 * pale).toFixed(2)}) 60%, transparent)` }} />
    </span>
  );
}
