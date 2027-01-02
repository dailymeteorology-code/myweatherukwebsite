/* The live picture behind a place's weather (30 Dec 2026; drawn anew on 2 Jan 2027, the user: "update any background to make them look more ultra
   realistic"): its own sky over its own hills. The sun and the moon stand where they really are, the moon in its true phase; the clouds are lit by
   them, close up with the forecast's cover and go where the wind goes, and so do the rain and snow, as thick and as fast as they fall there. The land
   is the real skyline of the place, white once snow lies. Moving to another hour glides everything there, the view turning with the sun.

   One canvas on the graphics chip (engine.js). It rests while it is out of sight, draws no more often than it has to, and steps down by itself on a slow
   device (weakDevice.js); until its programs are ready, and where there is no graphics chip to draw it, a plain sky stands there (SkyBackdrop).

   `horizon`: how far down the picture the land begins; `moves`: false for one still picture (moving.js). */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import SkyBackdrop from '@/components/location/SkyBackdrop';
import { isWeakDevice, noteFrames } from '@/lib/weakDevice';
import { css, ease, facing, groundOf, lookOf, paleOf } from './look';
import { keepMoon, leafOf, motion, skyNumbers } from './frame';
import { Lightning } from './bolts';
import { makeEngine } from './engine';
import { madeUp, ridgeMap, seesSea } from './land';
import { boxesOf, nearestOpen } from './openSky';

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

/* how finely it is drawn, best first: dots for one of the page's (computer, phone), the clouds' dots for one of the picture's, strides through a cloud,
   the clouds on every how manieth picture, the share of the drops, the longest time between two pictures (ms) */
const FINE = [
  { pc: 1.25, phone: 1.6, share: 0.5, steps: 22, every: 2, less: 1, rest: 0 }, { pc: 1, phone: 1.35, share: 0.5, steps: 16, every: 2, less: 1, rest: 0 }, { pc: 1, phone: 1.15, share: 0.4, steps: 12, every: 2, less: 0.8, rest: 30 },
  { pc: 0.8, phone: 1, share: 0.4, steps: 10, every: 2, less: 0.6, rest: 30 }, { pc: 0.62, phone: 0.85, share: 0.38, steps: 9, every: 2, less: 0.45, rest: 30 }, { pc: 0.5, phone: 0.7, share: 0.36, steps: 8, every: 3, less: 0.35, rest: 40 },
];
/* What a picture may cost the graphics chip (ms). The sky is the page's background: it may never take so much that the page itself no longer glides (2 Jan
   2027, the user: "fix the lag as it is so bad on PC"). It starts modestly, times its own pictures, and goes finer only where there is plenty of room;
   where even the lightest is too much it is a still picture, drawn again when the weather or the hour changes. */
const MAY = 4.5, EASY = 1.6, STILL = 11;

export default function Scene({ weather, t, lat, lon, horizon = 0.7, moves = true, className = '', style, onGround }) {
  const box = useRef(null), skyRef = useRef(null), [plain, setPlain] = useState(false), [ready, setReady] = useState(false);
  const skyline = useSkyline(lat, lon);
  const target = useMemo(() => lookOf(weather, t, lat ?? 52, lon ?? -1.5), [weather, t, lat, lon]);
  const live = useRef({}); Object.assign(live.current, { target, t, horizon, lat: lat ?? 52, lon: lon ?? -1.5, still: !moves, behind: className.includes('is-behind') });
  const wake = useRef(() => {});
  const land = useMemo(() => (skyline ? { map: ridgeMap(skyline, Math.round(((lat ?? 52) + 90) * 977 + ((lon ?? -1.5) + 180) * 331)), sea: seesSea(skyline) } : null), [skyline, lat, lon]);
  live.current.land = land;
  useEffect(() => { onGround?.(css(groundOf(target))); }, [target, onGround]);
  useEffect(() => { wake.current(); }, [target, land, horizon, moves]);

  useEffect(() => {
    const el = box.current, canvas = skyRef.current, lightning = new Lightning(), go = motion();
    let engine = null, sky = null, moon = null, W = 0, H = 0, px = 1, raf = 0, last = 0, drawn = 0, seen = true, over = false, cur = null, goal = null, from = 0, view = null, had = null, n = 0, sum = 0, count = 0, fine = isWeakDevice() ? 5 : 3, top = 0, tries = [], timed = 0, rests = false;
    const wide = () => (W > 820 ? 170 : 120);
    /* the moon, where the page leaves the sky open */
    let spot = null, looked = -1e9;
    const openFor = (nums, now, dt) => {
      const el2 = live.current.target.moonEl, part = Math.max(0, Math.min(1, (el2 - 1) / 5)), real = nums.MOON;
      if (!live.current.behind || !nums.MUP || nums.DAY > 0.9 || !part) { spot = null; return; }
      if (now - looked > 1500 || !spot) {
        looked = now;
        const page = el.closest('.lx'), want = [real[0] * W, (1 - real[1]) * H], boxes = page ? boxesOf(page) : [], low = (1 - nums.HZ) * H, to = page && [2.1, 1.5, 1.08].reduce((had, k) => had || nearestOpen(boxes, want, nums.MR * H * k, { W, H, low }), null);       // with room about it where there is some
        spot = { to: to || want, at: spot?.at || to || want };
      }
      const near = 1 - Math.exp(-dt / 0.7); spot.at = spot.at.map((v, i) => v + (spot.to[i] - v) * near);
      nums.MOON = [real[0] + (spot.at[0] / W - real[0]) * part, real[1] + (1 - spot.at[1] / H - real[1]) * part];
    };
    const size = () => {
      const b = el.getBoundingClientRect(), q = FINE[fine];
      if (!b.width || !b.height) return;
      W = b.width; H = b.height; px = Math.min(W > 820 ? q.pc : q.phone, Math.max(1, window.devicePixelRatio || 1), Math.sqrt(2.3e6 / (W * H)));
      const w = Math.round(W * px), h = Math.round(H * px);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    };
    const frame = (now) => {
      raf = 0;
      if (!seen || document.hidden || !W || !sky) return;
      const { target: to, t: ms, land: ground, horizon: hz } = live.current, still = live.current.still || rests, q = FINE[fine], gap = last ? now - last : 16;
      last = now;
      if (!still) {
        raf = requestAnimationFrame(frame);
        /* a slow device: a coarser sky, step by step */
        if (drawn && gap < 400) { sum += gap; count += 1; if (count >= 50) { const mean = sum / count; sum = 0; count = 0; if (mean > 23 && fine < FINE.length - 1) { fine += 1; top = Math.max(top, fine); size(); } else if (fine === FINE.length - 1) noteFrames(mean); } }
      }
      /* clouds alone need no more than twenty-odd pictures a second, and what falls thirty */
      if (to !== goal) { goal = to; from = now; }
      const busy = cur && (cur.rain > 0.02 || cur.snow > 0.02 || cur.hail > 0.05 || cur.storm > 0.05 || cur !== to), since = drawn ? now - drawn : 1000;
      if (!still && since < Math.max(q.rest, busy ? 15 : 42)) return;
      drawn = now; n += 1;
      const first = !cur, dt = Math.min(0.1, since / 1000);
      cur = first || still || now - from > 4000 ? to : ease(cur, to, 1 - Math.exp(-dt / 0.55));
      const want = facing(to, wide()), turning = view != null && Math.abs(want - view) > 0.3;
      view = view == null || still ? want : view + (want - view) * (1 - Math.exp(-dt / 0.8));
      if (!first || !still) go.step(cur, first ? 0.016 : dt, W, H);
      const flash = lightning.step(dt, cur.storm > 0.4 && !still, { W: Math.round(W), H: Math.round(H), hz });
      if (lightning.fresh) { lightning.fresh = false; sky.bolt(lightning.canvas); }
      if (ground && ground !== had) { had = ground; sky.land(ground.map, 1024); }
      moon(ms, live.current.lat, live.current.lon, to);
      const nums = skyNumbers(cur, go, { W: canvas.width, H: canvas.height, hz, view, wide: wide(), px, less: q.less, flash, flashAt: lightning.x, bolt: lightning.strength, sea: had?.sea, summer: leafOf(ms, live.current.lat) });
      if (turning) nums.LAG = 0.55;
      openFor(nums, now, still ? 9 : dt);
      const ok = sky.draw(nums, { W: canvas.width, H: canvas.height, share: q.share, steps: q.steps, times: still ? 14 : first ? 8 : 1, clouds: still || turning || n % q.every === 0 });
      if (ok && first) setReady(true);
      /* timed: three pictures together soon after the start and after each change, and now and then later on */
      if (ok && !still && !first && !turning && n > 6 && (tries.length || now - timed > 12e3 || !timed)) {
        engine.finish();
        const a = performance.now();
        sky.draw(nums, { W: canvas.width, H: canvas.height, share: q.share, steps: q.steps, times: 1, clouds: true }); engine.finish();
        tries.push(performance.now() - a);
        if (tries.length === 3) {
          const cost = Math.min(...tries); tries = []; timed = now;
          if (cost > MAY && fine < FINE.length - 1) { fine = Math.min(FINE.length - 1, fine + (cost > 3 * MAY ? 2 : 1)); top = fine; timed = 0; n = 0; size(); }
          else if (cost > STILL) rests = true;
          else if (cost < EASY && fine > top && !isWeakDevice()) { fine -= 1; timed = 0; n = 0; size(); }
        }
      }
    };
    const start = () => { if (!raf && seen && !document.hidden) { last = 0; raf = requestAnimationFrame(frame); } };
    wake.current = start;
    size();
    const ro = new ResizeObserver(() => { size(); start(); }), io = new IntersectionObserver(([e]) => { seen = e.isIntersecting; start(); });
    ro.observe(el); io.observe(el);
    document.addEventListener('visibilitychange', start);
    const lost = () => { if (!over) setPlain(true); };
    canvas.addEventListener('webglcontextlost', lost);
    makeEngine(canvas).catch(() => null).then((e) => {
      if (over) { e?.end(); return; }
      if (!e) { setPlain(true); return; }
      engine = e; sky = e.view(); moon = keepMoon(sky, start); start();
    });
    return () => { over = true; canvas.removeEventListener('webglcontextlost', lost); cancelAnimationFrame(raf); wake.current = () => {}; sky?.end(); engine?.end(); ro.disconnect(); io.disconnect(); document.removeEventListener('visibilitychange', start); };
  }, []);

  const morning = new Date(t).getHours() < 12, at = `${Math.round(horizon * 100)}%`;
  return (
    <div ref={box} className={`lx-scene ${className}`} style={{ ...style, background: `linear-gradient(180deg, ${css(target.zenith)}, ${css(target.horizon)} ${at}, ${css(target.horizon.map((v) => v * 0.62))} ${Math.round(horizon * 100) + 4}%, ${css(groundOf(target))})` }} aria-hidden="true">
      {plain ? <SkyBackdrop contained {...weather} morning={morning} /> : <canvas ref={skyRef} className="lx-sky" style={{ opacity: ready ? 1 : 0 }} />}
      <i className="lx-fade" style={{ '--pale': paleOf(target) }} />
    </div>
  );
}
