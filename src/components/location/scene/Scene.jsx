/* The live picture behind a place's weather (30 Dec 2026): its own sky over its own hills. The sun and the moon stand where they really
   are, the clouds are lit by them and close up with the forecast's cover, the land is the real skyline of the place, white once snow lies,
   and rain, snow and hail fall down the wind. Moving to another hour glides everything there, the view turning with the sun.

   Three layers: the sky on the graphics chip at a part of the full size (a clouded sky has no sharp edges, so nothing is lost), the land
   drawn only when it changes, and what falls. It rests while it is out of sight, and steps down by itself on a slow device. Where there is
   no graphics chip to draw the sky, a plain one takes its place (SkyBackdrop); with reduced motion it is one still picture.

   `horizon`: how far down the picture the land begins; `fade`: how much of the foot runs out into the page. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import SkyBackdrop from '@/components/location/SkyBackdrop';
import { css, ease, facing, groundOf, lookOf } from './look';
import { makeSky } from './glSky';
import { drawLand, madeUp, ridgesOf, seesSea } from './land';

const kept = new Map();                                             // the skylines read, by place
export function useSkyline(lat, lon) {
  const [v, setV] = useState(null);
  useEffect(() => {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) { setV(null); return undefined; }
    const key = `${lat.toFixed(2)},${lon.toFixed(2)}`, own = madeUp(lat, lon);
    if (kept.has(key)) { setV(kept.get(key)); return undefined; }
    let on = true;
    setV(null);
    const wait = setTimeout(() => on && setV((had) => had || own), 1500);       // never kept waiting for the hills
    fetch(`/api/location/skyline?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((j) => {
      const got = Array.isArray(j?.bands) && j.bands.length === 4 ? j : own;
      if (j) kept.set(key, got);
      if (on) setV(got);
    });
    return () => { on = false; clearTimeout(wait); };
  }, [lat, lon]);
  return v;
}

const moonLit = (ms) => { const p = (((ms - Date.UTC(2000, 0, 6, 18, 14)) / 864e5) % 29.530588 + 29.530588) % 29.530588 / 29.530588; return (0.5 - p) * 2 * Math.PI; };       // 0 full, ±π new

function Falling() { /* the pools of drops, flakes and stones, made once: more of the weather is more of them */
  const r = Math.random;
  return {
    drops: Array.from({ length: 900 }, () => ({ x: r(), y: r(), v: 0.7 + r() * 0.6, l: 0.6 + r() * 0.8, near: r() < 0.3 })),
    flakes: Array.from({ length: 520 }, () => ({ x: r(), y: r(), s: 0.7 + r() ** 2 * 2.6, v: 0.6 + r() * 0.7, p: r() * 6.3 })),
    stones: Array.from({ length: 90 }, () => ({ x: r(), y: r(), v: 0.8 + r() * 0.5, s: 1 + r() * 1.3 })),
  };
}

export default function Scene({ weather, t, lat, lon, horizon = 0.7, className = '', style, onGround }) {
  const box = useRef(null), skyRef = useRef(null), landRef = useRef(null), fallRef = useRef(null);
  const skyline = useSkyline(lat, lon), [plain, setPlain] = useState(false);
  const target = useMemo(() => lookOf(weather, t, lat ?? 52, lon ?? -1.5), [weather, t, lat, lon]);
  const live = useRef({}); Object.assign(live.current, { target, t, horizon });
  const wake = useRef(() => {});
  const ridges = useMemo(() => (skyline ? { list: ridgesOf(skyline, Math.round((lat + 90) * 977 + (lon + 180) * 331)), sea: seesSea(skyline) } : null), [skyline, lat, lon]);
  live.current.ridges = ridges;
  useEffect(() => { onGround?.(css(groundOf(target))); }, [target, onGround]);
  useEffect(() => { wake.current(); }, [target, ridges, horizon]);

  useEffect(() => {
    const el = box.current, sky = makeSky(skyRef.current);
    if (!sky) { setPlain(true); return undefined; }
    const land = landRef.current, lg = land.getContext('2d'), fall = fallRef.current, fg = fall.getContext('2d'), pool = Falling();
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let W = 0, H = 0, dpr = 1, share = 1, raf = 0, last = 0, clock = Math.random() * 500, seen = true, cur = null, view = null, drift = Math.random() * 40, landKey = '', n = 0, slow = 0, flash = 0, next = 2;
    const wide = () => (W > 820 ? 170 : 120);
    const size = () => {
      const b = el.getBoundingClientRect();
      if (!b.width || !b.height) return;
      W = b.width; H = b.height; dpr = Math.min(2, window.devicePixelRatio || 1);
      const px = Math.min(1, Math.sqrt(420000 / (W * H))) * share;
      skyRef.current.width = Math.round(W * px); skyRef.current.height = Math.round(H * px);
      fall.width = Math.round(W * Math.min(1.5, dpr)); fall.height = Math.round(H * Math.min(1.5, dpr));
      land.width = Math.round(W * (180 / wide()) * dpr); land.height = Math.round(H * dpr);
      land.style.width = `${W * (180 / wide())}px`; landKey = '';
    };
    const frame = (now) => {
      raf = 0;
      if (!seen || document.hidden || !W) return;
      const { target: to, t: ms, ridges: rd, horizon: hz } = live.current, gap = last ? now - last : 16, dt = Math.min(0.06, gap / 1000);
      last = now; n += 1; clock += dt;
      const first = !cur;
      cur = first || still ? to : ease(cur, to, 1 - Math.exp(-dt / 0.55));
      const want = facing(to, wide());
      view = view == null || still ? want : view + (want - view) * (1 - Math.exp(-dt / 0.8));
      drift += cur.drift * dt * 0.055;
      /* a slow device: a coarser sky, step by step */
      if (!first && gap < 400) { slow = slow * 0.97 + gap * 0.03; if (n > 90 && slow > 27 && share > 0.5) { share *= 0.8; n = 0; slow = 16; size(); } }
      const left = view - wide() / 2, X = (az) => (((az - left + 540) % 360) - 180) / wide(), up = (e) => 1 - hz + (e >= 0 ? hz * 0.86 * Math.sin(Math.min(90, e) * Math.PI / 180) ** 0.82 : e * 0.006);
      if (cur.storm > 0.4 && !still) { next -= dt; if (next <= 0) { flash = 1; next = 2.5 + Math.random() * 6; } flash *= Math.exp(-dt * 6); if (flash > 0.35 && flash < 0.45 && Math.random() < 0.3) flash = 0.9; } else flash = 0;
      if (first || still || n % 2 === 0) {
        sky.draw({ T: clock, HZ: 1 - hz, ASP: W / H, PAN: (view - 180) / 60, COV: cur.cover, HIGH: cur.high, THICK: cur.thick, FOG: cur.fog, STARS: cur.stars, AUR: cur.aurora, BOW: cur.rainbow, FLASH: flash * cur.storm, LOW: cur.low, DAY: cur.day,
          RAIN: Math.min(1, cur.rain + cur.snow * 0.4), LIT: moonLit(ms), SEL: cur.sunEl, SUN: [X(cur.sunAz), up(cur.sunEl)], MOON: [X(cur.moonAz), cur.moonEl > 0 ? up(cur.moonEl) : -1], DR: [drift, clock * 0.006], BC: [X(cur.sunAz + 180), 1 - hz - cur.sunEl / wide() * (W / H), 42 / wide()], Z: cur.zenith, H: cur.horizon, G: cur.glow, CL: cur.light, CS: cur.shade, FT: cur.fogTone });
      }
      if (rd) {
        const key = [W, H, hz, rd.list === live.current.drawn ? 1 : 0, cur.day, cur.low, cur.thick, cur.fog, cur.white, cur.cover, cur.horizon[0], cur.zenith[2]].map((v) => Math.round(v * 60)).join();
        if (key !== landKey) {
          lg.setTransform(dpr, 0, 0, dpr, 0, 0);
          drawLand(lg, { W: W * (180 / wide()), H, hz, look: cur, ridges: rd.list, sea: rd.sea, month: new Date(ms).getMonth() });
          live.current.drawn = rd.list; landKey = key; land.style.opacity = 1;
        }
        land.style.transform = `translate3d(${(-(left - 90) / wide()) * W}px,0,0)`;
      } else land.style.opacity = 0;
      const fd = fall.width / W;
      fg.setTransform(fd, 0, 0, fd, 0, 0); fg.clearRect(0, 0, W, H);
      const near = W < 600 ? 0.62 : 1;
      if (cur.rain > 0.02) {
        const amount = Math.min(1, 0.14 + cur.rain * 0.8) * near, sl = cur.slant * (1 + 0.2 * Math.sin(clock * 0.8)), sp = 1.7 + cur.rain * 0.6;
        for (const close of [false, true]) {
          fg.strokeStyle = close ? `rgba(222,234,248,${0.24 + 0.2 * Math.min(1, cur.rain)})` : 'rgba(205,220,238,0.17)'; fg.lineWidth = close ? 1.15 : 0.8; fg.beginPath();
          pool.drops.forEach((d, i) => {
            if (d.near !== close || i > pool.drops.length * amount) return;
            if (!still) { d.y += sp * d.v * (close ? 1.25 : 0.85) * dt; d.x += sp * d.v * sl * dt * (H / W); if (d.y > 1.05) { d.y = -0.05; d.x = Math.random(); } d.x = (d.x + 1) % 1; }
            const len = (close ? 15 : 9) * d.l * (0.6 + cur.rain * 0.6), x = d.x * W, y = d.y * H;
            fg.moveTo(x, y); fg.lineTo(x - len * sl, y - len);
          });
          fg.stroke();
        }
      }
      if (cur.snow > 0.02) {
        const amount = Math.min(1, 0.12 + cur.snow * 0.75) * near;
        for (const [lo, hi, a] of [[0, 1.3, 0.5], [1.3, 9, 0.88]]) {
          fg.fillStyle = `rgba(255,255,255,${a})`; fg.beginPath();
          pool.flakes.forEach((f, i) => {
            if (f.s < lo || f.s >= hi || i > pool.flakes.length * amount) return;
            if (!still) { f.y += (18 + 26 * f.s) * f.v * dt / H; f.x += (Math.sin(clock * 0.9 + f.p) * 7 + cur.drift * 34 * (0.4 + f.s * 0.4)) * dt / W; if (f.y > 1.02) { f.y = -0.02; f.x = Math.random(); } f.x = (f.x + 1) % 1; }
            const x = f.x * W, y = f.y * H; fg.moveTo(x + f.s, y); fg.arc(x, y, f.s, 0, 6.3);
          });
          fg.fill();
        }
      }
      if (cur.hail > 0.05) { fg.fillStyle = 'rgba(244,249,255,0.92)'; for (const s of pool.stones) { if (!still) { s.y += 1.9 * s.v * dt; if (s.y > 1) { s.y = -0.03; s.x = Math.random(); } } fg.fillRect(s.x * W, s.y * H, s.s * 1.5, s.s * 1.5); } }
      if (!still) raf = requestAnimationFrame(frame);
    };
    const go = () => { if (!raf && seen && !document.hidden) { last = 0; raf = requestAnimationFrame(frame); } };
    wake.current = go;
    size();
    const ro = new ResizeObserver(() => { size(); go(); }), io = new IntersectionObserver(([e]) => { seen = e.isIntersecting; go(); });
    ro.observe(el); io.observe(el);
    document.addEventListener('visibilitychange', go);
    const lost = () => setPlain(true);
    skyRef.current.addEventListener('webglcontextlost', lost);
    go();
    return () => { cancelAnimationFrame(raf); wake.current = () => {}; ro.disconnect(); io.disconnect(); document.removeEventListener('visibilitychange', go); };
  }, []);

  const morning = new Date(t).getHours() < 12;
  return (
    <div ref={box} className={`lx-scene ${className}`} style={style} aria-hidden="true">
      {plain ? <SkyBackdrop contained {...weather} morning={morning} /> : (
        <>
          <canvas ref={skyRef} className="lx-sky" />
          <canvas ref={landRef} className="lx-land" />
          <canvas ref={fallRef} className="lx-fall" />
        </>
      )}
      <i className="lx-fade" />
    </div>
  );
}
