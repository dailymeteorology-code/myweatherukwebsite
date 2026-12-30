/* Snow to play with (30 Dec 2026, the user: "make it so I can play around with the snow layer by pressing on it and rolling it around").
   A press on the drift takes up a handful; rolled along it gathers the snow it goes over and grows, leaving a bare track that the falling
   snow fills again; let go it drops, rolls on, comes to rest or goes over the end of the card in pieces. Three at most, and one can stand
   on another; left alone, they sink back into the drift, so that nothing stays in front of the forecast. `e` is the Edge (glass.js) whose snow it is: its heights h[], a step of `step` px each, and rim(x), the card's own outline. */
import { css, hex, mix } from './look';

const ALONE = 12;                                                    // s a ball stays before it sinks
const R = Math.random, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), MOST = 3;

export class Snowballs {
  constructor(e, { step, up, side, wake }) {
    Object.assign(this, { e, step, up, side, wake, list: [], held: null, bits: [] });
    this.strip = this.pad('lx-snow-grab'); this.fitStrip();
  }

  /* what can be taken hold of: an unseen strip over the drift, and one over each ball */
  pad(name) {
    const d = document.createElement('div'); d.className = name; d.setAttribute('aria-hidden', 'true'); this.e.el.append(d);
    d.addEventListener('pointerdown', (ev) => this.take(ev)); d.addEventListener('pointermove', (ev) => this.move(ev));
    for (const k of ['pointerup', 'pointercancel']) d.addEventListener(k, () => this.drop());
    d.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); });        // (the warning under it stays shut)
    for (const k of ['touchstart', 'touchmove']) d.addEventListener(k, (ev) => ev.stopPropagation(), { passive: true });      // no pull to refresh, no swipe
    return d;
  }

  fitStrip() { const deep = Math.max(0, ...(this.e.h || [])); this.strip.style.top = `${-Math.max(14, deep + 6)}px`; this.strip.style.height = `${Math.max(14, deep + 6) + 5}px`; }

  at(ev) { const b = this.e.c.getBoundingClientRect(); return [ev.clientX - b.left - this.side, ev.clientY - b.top - this.up]; }

  snowAt(x) { const h = this.e.h, i = clamp(Math.round(x / this.step), 0, h.length - 1); return h[i] || 0; }

  top(x) { return x < 0 || x > this.e.w ? 1e9 : this.e.rim(x) - this.snowAt(x); }

  take(ev) {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    const [x, y] = this.at(ev);
    let b = this.list.filter((q) => Math.hypot(q.x - x, q.y - y) < q.r + 12).sort((p, q) => Math.hypot(p.x - x, p.y - y) - Math.hypot(q.x - x, q.y - y))[0];
    if (!b) {
      if (this.snowAt(x) < 2 || this.list.length >= MOST) return;
      b = { x, y: this.top(x) - 4, r: 5, vx: 0, vy: 0, a: R() * 6, marks: Array.from({ length: 22 }, () => [R() * 6.28, Math.sqrt(R()) * 0.9, 0.03 + R() * 0.075, R() < 0.5]), idle: 0 };
      b.pad = this.pad('lx-snow-ball'); this.list.push(b); this.scoop(b, 14); this.puff(x, b.y + 3, 7);
    }
    ev.preventDefault();
    try { ev.target.setPointerCapture(ev.pointerId); } catch { /* fine without */ }
    this.held = b; b.to = [x, Math.min(y, b.y)]; b.from = [x, y, b.x, b.y]; b.rest = false; this.wake();
  }

  move(ev) { if (!this.held) return; const [x, y] = this.at(ev), f = this.held.from; this.held.to = [f[2] + x - f[0], f[3] + y - f[1]]; this.wake(); }

  drop() { const b = this.held; this.held = null; if (b) { b.vx = clamp(b.vx, -520, 520); b.vy = clamp(b.vy, -420, 300); this.wake(); } }

  puff(x, y, n) { for (let i = 0; i < n; i += 1) this.bits.push({ x: x + (R() - 0.5) * 12, y, vx: (R() - 0.5) * 90, vy: -R() * 90, r: 0.6 + R() * 1.7, t: 0 }); }

  /* the snow under it goes onto it: more the further it has rolled */
  scoop(b, dx) {
    const { h } = this.e, wide = b.r * 0.85, most = Math.max(15, Math.min(32, this.e.w / 22)); let got = 0;
    for (let i = Math.max(0, Math.ceil((b.x - wide) / this.step)); i <= Math.min(h.length - 1, (b.x + wide) / this.step); i += 1) {
      const q = (i * this.step - b.x) / wide, go = h[i] * Math.min(0.7, Math.abs(dx) / (b.r * 1.4)) * (1 - q * q * 0.7);
      if (h[i] > 1.4) { h[i] -= go; got += go * this.step; }
    }
    if (got) { this.e.stale = true; if (b.r < most) b.r = Math.min(most, Math.sqrt(b.r * b.r + got * 1.5 / Math.PI)); }
    return got;
  }

  step1(dt, melting) {
    for (const b of this.list) {
      const x0 = b.x, held = this.held === b;
      b.idle = held || !b.rest ? 0 : b.idle + dt;
      if (b.idle > ALONE) { b.r -= dt * 5; const { h } = this.e; for (let q = -5; q <= 5; q += 1) { const i = Math.round(b.x / this.step) + q; if (h[i] != null && h[i] < 14) h[i] += dt * 2.4; } this.e.stale = true; if (b.r < 3) b.gone = true; }
      if (held) {
        const k = 1 - Math.exp(-dt * 20), ty = clamp(b.to[1], -this.up + b.r + 2, 200), tx = clamp(b.to[0], -8, this.e.w + 8);
        const nx = b.x + (tx - b.x) * k, ny = b.y + (ty - b.y) * k;
        b.vx = b.vx * 0.7 + (nx - b.x) / dt * 0.3; b.vy = b.vy * 0.7 + (ny - b.y) / dt * 0.3; b.x = nx; b.y = ny;
      } else if (!b.rest) { b.vy += 1100 * dt; b.x += b.vx * dt; b.y += b.vy * dt; }
      /* on the drift, or on another ball: held up a little less than its size, so that it sits in the snow */
      let floor = this.top(b.x) - b.r + Math.min(2.5, this.snowAt(b.x) * 0.3), on = null;
      for (const q of this.list) {
        if (q === b) continue;
        const dx = b.x - q.x, d = Math.hypot(dx, b.y - q.y), near = (b.r + q.r) * 0.93;
        if (d >= near) continue;
        if (b.y < q.y - q.r * 0.35) { if (!held && Math.abs(dx) < q.r * 0.5) { b.x += -dx * Math.min(1, dt * 9); floor = Math.min(floor, q.y - Math.sqrt(Math.max(0, near * near - dx * dx))); on = q; } }      // square enough on top: it stays there
        else if (!held) { const s = dx < 0 ? -1 : 1; b.x += s * (near - d) * 0.6; b.vx = b.vx * 0.5 + s * 14; } else if (this.held !== q) { const s = dx < 0 ? 1 : -1; q.x += s * (near - d); q.vx = s * Math.min(160, Math.abs(b.vx)); q.rest = false; }
      }
      if (b.y >= floor) {
        if (!held && b.vy > 170 && !on) { this.puff(b.x, floor + b.r, Math.min(14, Math.round(b.r * 0.6))); }
        b.y = floor;
        const dx = b.x - x0;
        if (!on) { b.a += dx / b.r; if (Math.abs(dx) > 0.05 && this.scoop(b, dx) > 4 && R() < 0.3) this.puff(b.x + Math.sign(dx) * b.r * 0.6, floor + b.r - 2, 1); }
        if (!held) { b.vy = b.vy > 170 ? -b.vy * 0.18 : 0; b.vx *= Math.exp(-dt * (on ? 9 : 1.9)); if (Math.abs(b.vx) < 5 && !b.vy) { b.vx = 0; b.rest = !on || Math.abs(b.x - on.x) < 1; } }
      } else if (b.rest) b.rest = b.y > floor - 1.2 ? (b.y += (floor - b.y) * Math.min(1, dt * 8), true) : false;
      if (melting) { b.r -= dt * 0.35; if (b.r < 3) b.gone = true; }
      if (b.y > 34 && !held) { b.gone = true; for (let i = 0; i < 10 + b.r; i += 1) this.bits.push({ x: b.x + (R() - 0.5) * b.r * 1.6, y: b.y + (R() - 0.5) * b.r, vx: b.vx * 0.3 + (R() - 0.5) * 60, vy: 60 + R() * 60, r: 1 + R() * b.r * 0.24, t: 0 }); }
      const pad = b.r + 7; Object.assign(b.pad.style, { left: `${b.x - pad}px`, top: `${b.y - pad}px`, width: `${pad * 2}px`, height: `${pad * 2}px` });
    }
    for (const b of this.list) if (b.gone) { b.pad.remove(); if (this.held === b) this.held = null; }
    this.list = this.list.filter((b) => !b.gone);
    for (const q of this.bits) { q.t += dt; q.vy += 480 * dt; q.x += q.vx * dt; q.y += q.vy * dt; if (q.t > 0.8 || q.y > 66) q.dead = true; else if (q.vy > 0 && q.x > 0 && q.x < this.e.w && q.y > this.top(q.x) && q.y < 10) q.dead = true; }
    this.bits = this.bits.filter((q) => !q.dead);
    this.n = (this.n || 0) + 1; if (this.n % 30 === 0) this.fitStrip();
  }

  draw(g, day) {
    const white = mix(hex('#b4c5df'), [255, 255, 255], day), blue = mix(hex('#5b7097'), hex('#a4bbdd'), day);
    for (const b of this.list) {
      const { x, y, r } = b;
      if (y + r > this.top(x) - 4) { g.fillStyle = 'rgba(22,40,74,0.24)'; g.beginPath(); g.ellipse(x + r * 0.12, y + r * 0.9, r * 0.92, Math.max(1.2, r * 0.16), 0, 0, 6.3); g.fill(); }
      const f = g.createRadialGradient(x - r * 0.36, y - r * 0.44, r * 0.1, x, y, r * 1.06);
      f.addColorStop(0, css(mix(white, [255, 255, 255], 0.7))); f.addColorStop(0.5, css(mix(white, blue, 0.18))); f.addColorStop(1, css(mix(white, blue, 0.86)));
      g.fillStyle = f; g.beginPath();
      for (let i = 0; i <= 28; i += 1) { const t = i / 28 * 6.2832, q = r * (1 + 0.022 * Math.sin((t - b.a) * 5) + 0.016 * Math.sin((t - b.a) * 9 + 1)); g.lineTo(x + Math.cos(t) * q, y + Math.sin(t) * q); }
      g.fill();
      g.save(); g.clip();
      for (const [a, d, s, dark] of b.marks) { const t = a + b.a, X = x + Math.cos(t) * d * r, Y = y + Math.sin(t) * d * r; g.fillStyle = dark ? css(blue, 0.2) : 'rgba(255,255,255,0.5)'; g.beginPath(); g.ellipse(X, Y, s * r * 1.5, s * r * 0.8, t + 1.57, 0, 6.3); g.fill(); }
      g.restore();
    }
    g.fillStyle = css(white); for (const q of this.bits) { g.globalAlpha = 1 - q.t / 0.8; g.beginPath(); g.arc(q.x, q.y, q.r, 0, 6.3); g.fill(); } g.globalAlpha = 1;
  }

  get busy() { return !!this.held || this.bits.length > 0 || this.list.length > 0; }
  end() { this.strip.remove(); for (const b of this.list) b.pad.remove(); this.list = []; }
}
