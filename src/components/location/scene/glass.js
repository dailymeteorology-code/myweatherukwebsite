/* What the weather does to the cards themselves (30 Dec 2026, the user: "significantly improve the snow accumulation on the top card, the
   rain bounce, the frosted glass and the wet glass"). Two pieces, each on small canvases inside the card it belongs to, so that they move
   with it as the page scrolls:

   Edge: the top edge of a column's first card. Rain lands on it, throws up a crown of droplets that fall back, some bouncing once, over a
   film of water with the light in it. Snow comes down on it and builds a drift: each flake adds where it lands, the drift evens itself out,
   leans down the wind, laps over the edge of the glass and, now and then, lets a piece slide off an end. In a thaw it sinks away.
   Pane: the glass. Rain leaves drops on it which grow as they meet, run down when they are heavy, take the others in their way with them
   and leave beads behind; they hang along the bottom edge and fall. In frost, ferns of ice grow in from the edges, further the colder it is.

   Everything lies behind the card's own words. OnCards.jsx says which cards, and what the weather is. */
import { isWeakDevice } from '@/lib/weakDevice';
import { css, hex, mix } from './look';
import { Snowballs } from './snowballs';

const R = Math.random, clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), soft = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const h1 = (i) => { const s = Math.sin(i * 127.1) * 43758.5453; return s - Math.floor(s); };
const n1 = (x) => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return h1(i) * (1 - u) + h1(i + 1) * u; };
const canvasIn = (el, name) => { const c = document.createElement('canvas'); c.className = name; c.setAttribute('aria-hidden', 'true'); el.append(c); return c; };
const fit = (c, w, h, d) => { c.width = Math.round(w * d); c.height = Math.round(h * d); c.style.width = `${w}px`; c.style.height = `${h}px`; const g = c.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); return g; };
const dpr = () => (isWeakDevice() ? 1 : Math.min(2, window.devicePixelRatio || 1));

let grainOf = null;
function grain(g) {
  if (!grainOf) {
    grainOf = document.createElement('canvas'); grainOf.width = 128; grainOf.height = 128;
    const q = grainOf.getContext('2d'), d = q.createImageData(128, 128);
    for (let i = 0; i < d.data.length; i += 4) { const v = R(); d.data[i] = 120; d.data[i + 1] = 146; d.data[i + 2] = 190; d.data[i + 3] = v > 0.6 ? (v - 0.6) * 190 : 0; }
    q.putImageData(d, 0, 0);
  }
  return g.createPattern(grainOf, 'repeat');
}

/* ── the top edge ── */
const UP = 140, DOWN = 70, SIDE = 16, STEP = 2, FROM = 66;       // px over and under the edge that are drawn on; FROM: where rain and snow begin
export class Edge {
  constructor(el) { this.el = el; this.c = canvasIn(el, 'lx-edge'); this.drops = []; this.beads = []; this.rings = []; this.flakes = []; this.lumps = []; this.sparks = []; this.w = 0; this.h = null; this.film = 0; this.slide = 9 + R() * 12; this.drawn = 0; this.clock = R() * 60; }

  size() {
    const w = this.el.offsetWidth; if (!w || w === this.w) return;
    const old = this.h; this.w = w; this.r = Math.min(26, parseFloat(getComputedStyle(this.el).borderTopLeftRadius) || 18);
    this.g = fit(this.c, w + SIDE * 2, UP + DOWN, dpr());
    this.pic = document.createElement('canvas'); this.pg = fit(this.pic, w + SIDE * 2, UP + DOWN, dpr());
    const n = Math.floor(w / STEP) + 1; this.h = new Float32Array(n);
    if (old?.length) for (let i = 0; i < n; i += 1) this.h[i] = old[Math.round((i / (n - 1)) * (old.length - 1))];
    this.sparks = Array.from({ length: Math.round(w / 26) }, () => ({ i: Math.floor(R() * n), f: R(), p: R() * 6.3, v: 0.7 + R() * 1.3 }));
    this.stale = true;
  }

  /* the card's own outline along its top, rounded corners and all */
  rim(x) { const { r, w } = this, d = x < r ? r - x : x > w - r ? x - (w - r) : 0; return d ? r - Math.sqrt(Math.max(0, r * r - d * d)) : 0; }

  /* the drift it is on its way to: hollows and swells, thinner to the ends, deeper on the side the wind blows to */
  full(x, s) { const { w } = this; return s.deep * soft(1, 30, x) * soft(1, 30, w - x) * (0.62 + 0.42 * n1(x / 57 + 3) + 0.14 * n1(x / 17 + 40)) * (1 + s.lean * (x / w - 0.5) * 0.55); }

  /* `wake`: called when somebody takes hold of the snow */
  step(s, dt, still, wake) {
    this.size(); if (!this.w) return;
    const { w, h } = this, n = h.length;
    this.clock += dt;
    if (this.begun && !this.play) this.play = new Snowballs(this, { step: STEP, up: UP, side: SIDE, wake });
    if (this.play) { this.play.step1(dt, !this.begun || (s.snow <= 0 && s.temp > 0.3)); if (!this.begun && !this.play.list.length) { this.play.end(); this.play = null; } }
    /* snow */
    if (s.snow > 0) {
      if (!this.begun) { this.begun = true; const k = clamp(0.34 + s.lying / 7, 0.34, 0.92); for (let i = 0; i < n; i += 1) h[i] = Math.max(h[i], this.full(i * STEP, s) * k); this.stale = true; }
      const grow = (0.1 + 0.55 * s.snow) * dt;
      for (let i = 0; i < n; i += 1) { const f = this.full(i * STEP, s); if (h[i] < f) h[i] += grow * (1 - h[i] / f); }
      if (!still) for (let k = w * (0.02 + 0.075 * s.snow) * dt; k > 0; k -= 1) { if (k < 1 && R() > k) break; const v = 26 + R() * 40; this.flakes.push({ x: R() * w - s.blow * 40, y: -FROM + R() * 8, v, r: 0.8 + R() * R() * 2, p: R() * 6.3, a: 0 }); }
    } else {
      this.begun = this.begun && Math.max(...h) > 0.3;
      if (this.begun && s.temp > 0.3) { const go = (0.05 + 0.03 * Math.min(6, s.temp) + 0.25 * s.rain) * dt; for (let i = 0; i < n; i += 1) if (h[i] > 0) { h[i] = Math.max(0, h[i] - go * (0.7 + 0.6 * n1(i / 9))); } this.stale = true; }
    }
    if (s.snow > 0) {                                              // it settles: steep places run out into the ones beside them
      const k = Math.min(0.24, dt * 5);
      for (let i = 1; i < n - 1; i += 1) { const a = h[i - 1] - h[i], b = h[i + 1] - h[i]; h[i] += k * ((Math.abs(a) > 0.55 ? a : a * 0.12) + (Math.abs(b) > 0.55 ? b : b * 0.12)) * 0.5; }
    }
    for (const f of this.flakes) {
      f.y += f.v * dt; f.a = Math.min(1, f.a + dt * 3); f.x += (Math.sin(this.clock * 1.5 + f.p) * 9 + s.blow * 60) * dt;
      const i = Math.round(f.x / STEP);
      if (i > 2 && i < n - 3) { if (f.y >= this.rim(f.x) - h[i]) { f.dead = true; if (h[i] < this.full(f.x, s) * 1.12) for (let q = -3; q <= 3; q += 1) h[i + q] += f.r * 0.16 * Math.exp(-q * q / 4); this.stale = true; } } else if (f.y > 4) f.dead = true;
    }
    /* now and then a piece goes over the end */
    if (s.snow > 0 && !still) {
      this.slide -= dt * (0.4 + s.snow);
      if (this.slide < 0) {
        this.slide = 16 + R() * 22;
        const left = R() < 0.5, wide = 24 + R() * 34, at = left ? 16 + wide / 2 : w - 16 - wide / 2; let went = 0;
        for (let i = 0; i < n; i += 1) { const q = (i * STEP - at) / (wide / 2); if (Math.abs(q) < 1) { const take = h[i] * 0.8 * (1 - q * q); h[i] -= take; went += take; } }
        if (went > 40) for (let k = 0; k < 16; k += 1) this.lumps.push({ x: at + (R() - 0.5) * wide, y: this.rim(at) - R() * 7, vx: (left ? -1 : 1) * (8 + R() * 30), vy: R() * 20, r: 1 + R() * R() * 4.2, t: 0 });
        this.stale = true;
      }
    }
    for (const q of this.lumps) { q.t += dt; q.vy += 420 * dt; q.x += q.vx * dt; q.y += q.vy * dt; if (q.y > DOWN || q.t > 0.9) q.dead = true; }
    /* rain */
    this.film += ((s.rain > 0 ? 1 : 0) - this.film) * Math.min(1, dt * 0.8);
    if (s.rain > 0 && !still) for (let k = w * (0.018 + 0.11 * s.rain) * dt; k > 0; k -= 1) { if (k < 1 && R() > k) break; const v = 820 + R() * 380 + 200 * s.rain, y = -FROM - R() * 30; this.drops.push({ x: 4 + R() * (w - 8) + s.slant * y, y, v, l: 12 + R() * 12 + 8 * s.rain, big: R() }); }
    for (const d of this.drops) {
      d.y += d.v * dt; d.x += d.v * s.slant * dt;
      const i = Math.round(d.x / STEP), deep = h[i] || 0, top = this.rim(clamp(d.x, 0, w)) - deep;
      if (d.y < top) continue;
      d.dead = true;
      if (d.x < 3 || d.x > w - 3) continue;
      if (deep > 1.5) { h[i] *= 0.9; this.stale = true; continue; }     // into the snow, without a sound
      const e = (0.5 + 0.5 * d.big) * (0.55 + 0.6 * s.rain), many = Math.round(3 + 6 * e * R() + 2 * d.big);
      this.rings.push({ x: d.x, y: top, t: 0, w: 3 + 6 * e });
      for (let q = 0; q < many && this.beads.length < 620; q += 1) {       // a crown: evenly round, thrown up and out
        const a = ((q + 0.5) / many - 0.5) * 2.1 + (R() - 0.5) * 0.35, v = (72 + 118 * R()) * (0.6 + 0.75 * e);
        this.beads.push({ x: d.x, y: top - 0.6, vx: Math.sin(a) * v * 0.8 + s.slant * 90, vy: -Math.cos(a) * v, r: 0.45 + R() * 0.75 * (0.6 + e), hop: 0, t: 0 });
      }
      if (d.big > 0.72) this.beads.push({ x: d.x, y: top - 1, vx: (R() - 0.5) * 12 + s.slant * 40, vy: -(120 + 90 * R()) * (0.6 + 0.6 * e), r: 1.1 + R() * 0.7, hop: 0, t: 0 });      // the one drop that jumps straight back up
    }
    for (const b of this.beads) {
      b.t += dt; b.vy += 760 * dt; b.x += b.vx * dt; b.y += b.vy * dt;
      const on = b.x > 1 && b.x < w - 1, top = on ? this.rim(b.x) : 1e9;
      if (on && b.vy > 0 && b.y >= top) { if (b.hop < 1 && b.r > 0.75 && b.vy > 60) { b.y = top - 0.3; b.vy *= -0.34; b.vx *= 0.62; b.r *= 0.8; b.hop += 1; this.rings.push({ x: b.x, y: top, t: 0.06, w: 2.2 }); } else b.dead = true; }
      if (b.y > DOWN || b.t > 1.6) b.dead = true;
    }
    for (const q of this.rings) { q.t += dt; if (q.t > 0.3) q.dead = true; }
    for (const k of ['flakes', 'lumps', 'drops', 'beads', 'rings']) if (this[k].some((q) => q.dead)) this[k] = this[k].filter((q) => !q.dead);
  }

  /* the drift itself, painted only when it has changed */
  paint(s) {
    const { pg: g, h, w } = this, n = h.length;
    this.stale = false; this.drawn = this.clock;
    g.clearRect(-SIDE, -UP, w + SIDE * 4, UP + DOWN + UP);
    g.save(); g.translate(SIDE, UP);
    let a = -1, b = -1, peak = 0;
    for (let i = 0; i < n; i += 1) if (h[i] > 0.25) { if (a < 0) a = i; b = i; peak = Math.max(peak, h[i]); }
    if (a >= 0 && b > a + 3) {
      const day = s.day, white = mix(hex('#a9bbd8'), hex('#ffffff'), day), body = mix(hex('#8398bb'), hex('#e3ecf8'), day), deep = mix(hex('#566a90'), hex('#a9bfe0'), day);
      const lip = (i) => Math.min(1, h[i] / 5) * (1.2 + 4.6 * n1(i / 13 + 9) * n1(i / 5 + 2) + 1.3 * n1(i / 4 + 70));
      const top = (down) => { for (let i = a; i <= b; i += 1) { const x = i * STEP, y = this.rim(x) - h[i] + down; if (i === a) g.moveTo(x, y); else g.lineTo(x, y); } };
      const shape = () => { g.beginPath(); top(0); for (let i = b; i >= a; i -= 1) g.lineTo(i * STEP, this.rim(i * STEP) + lip(i)); g.closePath(); };
      g.save(); g.shadowColor = 'rgba(3,9,22,0.55)'; g.shadowBlur = 7 * dpr(); g.shadowOffsetY = 2.5 * dpr();
      const f = g.createLinearGradient(0, -peak, 0, 6); f.addColorStop(0, css(white)); f.addColorStop(0.5, css(mix(white, body, 0.6))); f.addColorStop(1, css(body));
      g.fillStyle = f; shape(); g.fill(); g.restore();
      g.save(); shape(); g.clip();
      for (const [down, k] of [[peak * 0.3 + 1.6, 0.2], [peak * 0.52 + 2.6, 0.24], [peak * 0.76 + 3.6, 0.28]]) { g.beginPath(); top(down); g.lineTo(b * STEP, 12); g.lineTo(a * STEP, 12); g.closePath(); g.fillStyle = css(deep, k); g.fill(); }
      g.fillStyle = grain(g); g.globalAlpha = 0.5; g.fillRect(0, -UP, w, UP + 12); g.globalAlpha = 1;
      g.beginPath(); top(0.7); g.strokeStyle = css(mix(white, [255, 255, 255], 0.6), 0.95); g.lineWidth = 1.5; g.stroke();
      g.restore();
      /* where it laps over the glass, a thin line of shade */
      g.beginPath(); for (let i = a; i <= b; i += 1) { const x = i * STEP, y = this.rim(x) + lip(i) - 0.4; if (i === a) g.moveTo(x, y); else g.lineTo(x, y); }
      g.strokeStyle = css(deep, 0.5); g.lineWidth = 0.9; g.stroke();
    }
    g.restore();
  }

  draw(s) {
    const { g, w } = this; if (!this.w) return;
    if (this.stale && this.clock - this.drawn > 0.12) this.paint(s);
    g.clearRect(0, 0, w + SIDE * 2, UP + DOWN);
    if (this.h && (this.begun || this.stale)) g.drawImage(this.pic, 0, 0, w + SIDE * 2, UP + DOWN);
    g.save(); g.translate(SIDE, UP);
    const lit = mix(hex('#9fb4d6'), hex('#ffffff'), s.day);
    if (this.film > 0.02 && !this.begun) {                         // the wet edge, with the light moving in it
      const { r } = this, k = this.film;
      g.beginPath(); g.moveTo(3, r * 0.72); g.quadraticCurveTo(r * 0.24, 0.6, r, 0.6); g.lineTo(w - r, 0.6); g.quadraticCurveTo(w - r * 0.24, 0.6, w - 3, r * 0.72);
      g.strokeStyle = css(lit, 0.3 * k); g.lineWidth = 1.6; g.stroke();
      if (s.rain > 0.3) { const f = g.createLinearGradient(0, -7 - 12 * s.rain, 0, 1); f.addColorStop(0, css(lit, 0)); f.addColorStop(1, css(lit, 0.17 * s.rain)); g.fillStyle = f; g.fillRect(r * 0.7, -7 - 12 * s.rain, w - r * 1.4, 8 + 12 * s.rain); }
      g.fillStyle = css(lit, 0.6 * k);
      for (let q = 0; q < w / 58; q += 1) { const x = r + ((q * 58 + n1(q * 3 + this.clock * 0.35) * 60) % (w - 2 * r)), l = 2 + 7 * n1(q * 7 + this.clock * 0.8); g.beginPath(); g.ellipse(x, 0.9, l, 0.75, 0, 0, 6.3); g.fill(); }
    }
    for (const q of this.rings) { const k = q.t / 0.3; g.strokeStyle = css(lit, 0.75 * (1 - k)); g.lineWidth = 0.9; g.beginPath(); g.ellipse(q.x, q.y + 0.4, q.w * (0.4 + 1.5 * k), 0.8 + 1.3 * k, 0, 0, 6.3); g.stroke(); }
    if (this.drops.length) { g.strokeStyle = css(lit, 0.5); g.lineWidth = 1.15; g.lineCap = 'round'; g.beginPath(); for (const d of this.drops) { g.moveTo(d.x, d.y); g.lineTo(d.x - d.l * s.slant, d.y - d.l); } g.stroke(); }
    if (this.beads.length) {
      g.lineCap = 'round';
      for (const [from, to] of [[0, 0.8], [0.8, 1.25], [1.25, 9]]) {
        g.beginPath(); g.lineWidth = from ? from * 1.9 : 1.05; g.strokeStyle = css(lit, 0.86);
        for (const b of this.beads) if (b.r >= from && b.r < to) { g.moveTo(b.x, b.y); g.lineTo(b.x - b.vx * 0.011, b.y - b.vy * 0.011 + 0.1); }
        g.stroke();
      }
    }
    for (const f of this.flakes) { g.globalAlpha = 0.9 * f.a; g.fillStyle = css(lit); g.beginPath(); g.arc(f.x, f.y, f.r, 0, 6.3); g.fill(); }
    for (const q of this.lumps) { const k = 1 - q.t / 0.9; g.globalAlpha = k; g.fillStyle = css(mix(lit, hex('#a9bfe0'), 0.25)); g.beginPath(); g.arc(q.x, q.y, q.r, 0, 6.3); g.fill(); g.globalAlpha = k * 0.16; g.beginPath(); g.arc(q.x, q.y - 3, q.r * 3.4, 0, 6.3); g.fill(); }
    g.globalAlpha = 1;
    this.play?.draw(g, s.day);
    if (this.begun) for (const q of this.sparks) {                   // the light catching a crystal here and there
      const v = Math.max(0, Math.sin(this.clock * q.v + q.p)) ** 24, deep = this.h[q.i];
      if (v < 0.05 || deep < 3) continue;
      const x = q.i * STEP, y = this.rim(x) - deep * (0.25 + 0.65 * q.f), l = 1 + 2.4 * v;
      g.strokeStyle = `rgba(255,255,255,${v})`; g.lineWidth = 0.8; g.beginPath(); g.moveTo(x - l, y); g.lineTo(x + l, y); g.moveTo(x, y - l); g.lineTo(x, y + l); g.stroke();
    }
    g.restore();
  }

  get busy() { return this.begun || this.play?.busy || this.film > 0.02 || this.drops.length || this.beads.length || this.flakes.length || this.lumps.length; }
  end() { this.play?.end(); this.c.remove(); }
}

/* ── the glass ── */
/* drops as they are: the world upside down in them (the bright sky at the foot, the dark land at the head), a dark rim, a point of light */
let sprites = [], spritesFor = '';
function dropPictures(s) {
  const key = `${Math.round(s.day * 6)}${Math.round(s.horizon[0] / 24)}`;
  if (key === spritesFor) return sprites;
  spritesFor = key;
  const sky = mix(s.horizon, [255, 255, 255], 0.22 + 0.2 * s.day), land = mix(hex('#04080f'), hex('#1c2a33'), s.day);
  sprites = Array.from({ length: 5 }, (_, k) => {
    const c = document.createElement('canvas'); c.width = 56; c.height = 60;
    const g = c.getContext('2d'), a = k * 1.7, blob = () => { g.beginPath(); for (let q = 0; q <= 40; q += 1) { const t = q / 40 * 6.2832, r = 23 * (1 + 0.055 * Math.sin(2 * t + a) + 0.04 * Math.sin(3 * t + a * 2.1)); g.lineTo(28 + r * Math.cos(t), 29 + r * 1.07 * Math.sin(t)); } g.closePath(); };
    g.save(); g.shadowColor = 'rgba(0,4,14,0.6)'; g.shadowBlur = 5; g.shadowOffsetY = 2.4; g.fillStyle = 'rgba(8,14,26,0.5)'; blob(); g.fill(); g.restore();
    blob(); g.clip(); g.clearRect(0, 0, 56, 60);
    const f = g.createLinearGradient(0, 5, 0, 54); f.addColorStop(0, css(land, 0.74)); f.addColorStop(0.42, css(mix(land, sky, 0.3), 0.42)); f.addColorStop(0.75, css(sky, 0.5)); f.addColorStop(1, css(sky, 0.92)); g.fillStyle = f; g.fillRect(0, 0, 56, 60);
    const e = g.createRadialGradient(28, 28, 13, 28, 29, 26); e.addColorStop(0, 'rgba(0,0,0,0)'); e.addColorStop(0.72, 'rgba(0,4,12,0.1)'); e.addColorStop(1, 'rgba(0,4,12,0.62)'); g.fillStyle = e; g.fillRect(0, 0, 56, 60);
    g.strokeStyle = css(mix(sky, [255, 255, 255], 0.5), 0.75); g.lineWidth = 2.6; g.beginPath(); g.ellipse(28, 28, 18, 19.5, 0, 0.55, 2.5); g.stroke();
    const p = g.createRadialGradient(20, 17, 0, 20, 17, 7); p.addColorStop(0, `rgba(255,255,255,${0.7 + 0.3 * s.day})`); p.addColorStop(0.45, 'rgba(255,255,255,0.55)'); p.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = p; g.beginPath(); g.ellipse(20, 17, 7, 5.4, -0.6, 0, 6.3); g.fill();
    return c;
  });
  return sprites;
}

/* ferns of ice from the edges inwards, as lines in the order they grow: [when 0…1, x, y, to x, to y, how strong] */
function ferns(w, h, cold) {
  const out = [], reach = Math.min(h * 0.34, 20 + 62 * cold), limit = 20000;
  const line = (t, x, y, a, l, s) => { const X = x + Math.cos(a) * l, Y = y + Math.sin(a) * l; out.push([t, x, y, X, Y, s]); return [X, Y]; };
  const frond = (x, y, a, L, t0) => {
    const n = Math.max(4, Math.round(L / 5)), bend = (R() - 0.5) * 0.09, spread = 0.86 + R() * 0.28;
    let side = 0;
    for (let i = 0; i < n && out.length < limit; i += 1) {
      const k = i / n, t = t0 + (1 - t0) * k; a += bend + (R() - 0.5) * 0.05;
      [x, y] = line(t, x, y, a, L / n, 1 - 0.55 * k);
      const long = L * 0.32 * Math.sin(Math.PI * (0.14 + 0.86 * k)) * (0.75 + R() * 0.4);
      for (const q of [-1, 1]) {
        let bx = x, by = y, ba = a + q * spread; const m = Math.round(long / 4.4); side += 1;
        for (let j = 0; j < m; j += 1) {
          ba -= q * 0.03; [bx, by] = line(t + 0.1 * j / Math.max(1, m), bx, by, ba, 4.4, 0.62 * (1 - 0.7 * j / m));
          if (j % 2 === side % 2 && j < m - 1) { const s = 5.4 * (1 - j / m) + 1.2; line(t + 0.12, bx, by, ba + 0.95, s, 0.34); line(t + 0.12, bx, by, ba - 0.95, s, 0.34); }
        }
      }
    }
  };
  const around = 2 * (w + h), gap = 34 - 12 * cold;
  for (let d = R() * gap; d < around; d += gap * (0.5 + R())) {
    const [x, y, a] = d < w ? [d, 0, Math.PI / 2] : d < w + h ? [w, d - w, Math.PI] : d < 2 * w + h ? [2 * w + h - d, h, -Math.PI / 2] : [0, around - d, 0];
    const corner = Math.exp(-(Math.min(x, w - x) + Math.min(y, h - y)) / 70);
    if (R() > 0.36 + 0.5 * cold + corner) continue;
    frond(x, y, a + (R() - 0.5) * 1.1, reach * (0.3 + 0.5 * R() + 0.7 * corner), R() * 0.3);
  }
  return out.sort((p, q) => p[0] - q[0]);
}

export class Pane {
  constructor(el) { this.el = el; this.beads = []; this.runs = []; this.hang = []; this.w = 0; this.ht = 0; }

  size() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return false;
    if (Math.abs(w - this.w) < 2 && Math.abs(h - this.ht) < 2) return true;
    const kept = this.w === w ? this.beads.filter((b) => b.y < h - 4) : [];
    this.w = w; this.ht = h; this.runs = [];
    if (this.wet) { this.g = fit(this.wet, w, h, dpr()); this.beads = kept; this.again = true; }
    if (this.under) this.ug = fit(this.under, w, 30, dpr());
    if (this.ice) { this.ice.remove(); this.ice = null; }
    return true;
  }

  put(b, s) { const p = dropPictures(s)[b.k]; this.g.globalAlpha = b.r < 1.4 ? 0.72 : 0.92; this.g.drawImage(p, b.x - b.r * 1.2, b.y - b.r * 1.28 * (b.long || 1), b.r * 2.4, b.r * 2.56 * (b.long || 1)); this.g.globalAlpha = 1; }
  wipe(x, y, r) { const { g } = this; g.globalCompositeOperation = 'destination-out'; g.beginPath(); g.ellipse(x, y, r, r * 1.12, 0, 0, 6.3); g.fill(); g.globalCompositeOperation = 'source-over'; }

  rain(s, dt, still) {
    const wet = s.rain > 0;
    if (!wet && !this.wet) return;
    if (!this.wet) {
      this.wet = canvasIn(this.el, 'lx-wet'); this.under = canvasIn(this.el, 'lx-under');
      this.g = fit(this.wet, this.w, this.ht, dpr()); this.ug = fit(this.under, this.w, 30, dpr()); this.first = true;
    }
    const { w, ht: h } = this, room = Math.min(420, (w * h) / (s.rain < 0.25 ? 520 : 760)) * (0.45 + 0.55 * Math.min(1, s.rain * 1.4)), big = 2.2 + 3.6 * Math.min(1, s.rain * 1.3);
    const born = (small = 1) => ({ x: 2 + R() * (w - 4), y: 2 + R() * (h - 4), r: (0.7 + (R() ** 3.4) * big) * small, k: Math.floor(R() * 5) });
    if (this.first || this.again) { if (this.first) this.beads = Array.from({ length: Math.round(room * 0.8) }, () => born()); this.first = false; this.again = false; this.g.clearRect(0, 0, w, h); for (const b of this.beads) this.put(b, s); }
    if (still) return;
    if (wet) {
      for (let n = (room / 14) * (0.4 + s.rain) * dt; n > 0; n -= 1) {
        if (n < 1 && R() > n) break;
        const b = born(1.1), i = this.beads.findIndex((q) => Math.hypot(q.x - b.x, q.y - b.y) < (q.r + b.r) * 0.95);
        if (i >= 0) { const q = this.beads[i]; this.wipe(q.x, q.y, q.r * 1.3 + 0.6); q.r = Math.cbrt(q.r ** 3 + b.r ** 3); q.y += 0.3; if (q.r > 5.6) { this.beads.splice(i, 1); this.runs.push({ ...q, v: 10, want: 60, left: 0, wob: R() * 6.3, next: 4 }); } else this.put(q, s); }
        else if (this.beads.length < room) { this.beads.push(b); this.put(b, s); }
        else { const q = this.beads[Math.floor(R() * this.beads.length)]; this.wipe(q.x, q.y, q.r * 1.3 + 0.6); q.r = Math.min(6, Math.cbrt(q.r ** 3 + b.r ** 3)); if (q.r > 5.6 && this.runs.length < 6) { this.beads.splice(this.beads.indexOf(q), 1); this.runs.push({ ...q, v: 10, want: 60, left: 0, wob: R() * 6.3, next: 4 }); } else this.put(q, s); }
      }
    } else {                                                          // drying: the small ones first
      for (let n = (2 + this.beads.length * 0.05) * dt; n > 0; n -= 1) { if (n < 1 && R() > n) break; if (!this.beads.length) break; const [q] = this.beads.splice(Math.floor(R() * this.beads.length), 1); this.wipe(q.x, q.y, q.r * 1.35 + 0.8); }
      if (!this.beads.length && !this.runs.length && !this.hang.length) { this.wet.remove(); this.under.remove(); this.wet = null; this.under = null; return; }
    }
    for (const d of this.runs) {
      this.wipe(d.x, d.y, d.r * 1.34 + 0.9);
      d.left -= dt;
      if (d.left <= 0) { d.left = 0.12 + R() * 0.7; d.want = R() < 0.22 ? 5 : 30 + R() * 26 * d.r; }              // it sticks, and goes again
      d.v += (d.want - d.v) * Math.min(1, dt * 5);
      const y0 = d.y, x0 = d.x; d.y += d.v * dt; d.x += Math.sin(d.y / 17 + d.wob) * d.v * dt * 0.17 + s.blow * d.v * dt * 0.2;
      const { g } = this; g.globalCompositeOperation = 'destination-out'; g.lineCap = 'round'; g.lineWidth = d.r * 2.1; g.beginPath(); g.moveTo(x0, y0); g.lineTo(d.x, d.y); g.stroke(); g.globalCompositeOperation = 'source-over';
      for (let i = this.beads.length - 1; i >= 0; i -= 1) { const q = this.beads[i]; if (Math.abs(q.x - d.x) < q.r + d.r && q.y > y0 - d.r && q.y < d.y + d.r + q.r) { this.wipe(q.x, q.y, q.r * 1.35 + 0.8); this.beads.splice(i, 1); d.r = Math.min(7, Math.cbrt(d.r ** 3 + q.r ** 3)); } }
      d.next -= d.y - y0;
      if (d.next < 0 && d.r > 1.5) { d.next = 5 + R() * 13; const b = { x: d.x + (R() - 0.5) * d.r * 0.7, y: d.y - d.r * 2.2, r: 0.5 + R() * 0.75, k: Math.floor(R() * 5) }; this.beads.push(b); this.put(b, s); d.r = Math.cbrt(Math.max(1, d.r ** 3 - b.r ** 3 * 1.4)); }
      if (d.y > h - d.r) { d.dead = true; this.hang.push({ x: clamp(d.x, 14, w - 14), r: Math.min(3, d.r * 0.7), t: 0, y: 0, v: 0 }); }
      else if (d.r < 1.6 && d.v < 8) { d.dead = true; this.beads.push({ x: d.x, y: d.y, r: d.r, k: d.k }); this.put(d, s); }
      else { d.long = 1 + Math.min(0.55, d.v / 190); this.put(d, s); }
    }
    this.runs = this.runs.filter((d) => !d.dead);
    /* along the foot they hang, stretch and let go */
    if (wet && this.hang.length < w / 90 && R() < dt * (0.3 + 1.5 * s.rain)) this.hang.push({ x: 14 + R() * (w - 28), r: 0.6, t: 0, y: 0, v: 0 });
    if (this.hang.length || this.dripped) {
      const g = this.ug, lit = mix(s.horizon, [255, 255, 255], 0.45); this.dripped = this.hang.length > 0;
      g.clearRect(0, 0, w, 30);
      for (const q of this.hang) {
        q.t += dt; if (q.r < 2.5 && !q.v) q.r += dt * (0.25 + 0.5 * s.rain); else { q.v += 520 * dt; q.y += q.v * dt; }
        const a = q.v ? 1 - q.y / 30 : 1, l = q.v ? q.r * 1.9 : q.r * 1.35; if (a <= 0) { q.dead = true; continue; }
        g.globalAlpha = a; const f = g.createLinearGradient(0, q.y, 0, q.y + l * 1.6); f.addColorStop(0, css(lit, 0.25)); f.addColorStop(1, css(lit, 0.95)); g.fillStyle = f;
        g.beginPath(); g.moveTo(q.x, q.y - (q.v ? l * 0.6 : 0)); g.bezierCurveTo(q.x + q.r * 0.5, q.y + l * 0.4, q.x + q.r, q.y + l * 0.7, q.x, q.y + l * 1.55); g.bezierCurveTo(q.x - q.r, q.y + l * 0.7, q.x - q.r * 0.5, q.y + l * 0.4, q.x, q.y - (q.v ? l * 0.6 : 0)); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.9)'; g.beginPath(); g.arc(q.x - q.r * 0.28, q.y + l * 0.72, 0.5, 0, 6.3); g.fill();
      }
      g.globalAlpha = 1; this.hang = this.hang.filter((q) => !q.dead);
    }
  }

  frost(s, dt, still) {
    const cold = s.frost;
    if (cold <= 0.02) { if (this.ice) { this.ice.style.opacity = 0; const c = this.ice; this.ice = null; setTimeout(() => c.remove(), 2600); } return; }
    if (!this.ice || Math.abs(this.cold - cold) > 0.2) {
      this.ice?.remove(); this.ice = canvasIn(this.el, 'lx-ice'); this.cold = cold; this.ig = fit(this.ice, this.w, this.ht, dpr()); this.lines = ferns(this.w, this.ht, cold); this.at = 0; this.grown = 0;
      const { ig: g, w, ht: h } = this, d = Math.min(h * 0.36, 20 + 42 * cold), tone = mix(hex('#8ea6cd'), hex('#f2f8ff'), 0.35 + 0.65 * s.day);
      for (const [x0, y0, x1, y1] of [[0, 0, 0, d], [0, h, 0, h - d], [0, 0, d, 0], [w, 0, w - d, 0]]) { const f = g.createLinearGradient(x0, y0, x1, y1); f.addColorStop(0, css(tone, 0.2 + 0.24 * cold)); f.addColorStop(0.4, css(tone, 0.07 + 0.08 * cold)); f.addColorStop(1, css(tone, 0)); g.fillStyle = f; g.fillRect(0, 0, w, h); }
      requestAnimationFrame(() => { if (this.ice) this.ice.style.opacity = 1; });
      this.tone = tone;
    }
    if (this.at >= this.lines.length) return;
    this.grown = still ? 1.2 : this.grown + dt / 7;                 // grown in seven seconds
    const g = this.ig, parts = [[0.7, 1.25, 0.6], [0.45, 0.85, 0.44], [0, 0.6, 0.3]].map((q) => [...q, []]);
    while (this.at < this.lines.length && this.lines[this.at][0] <= this.grown * 1.2) { const q = this.lines[this.at]; parts.find((p) => q[5] >= p[0])[3].push(q); this.at += 1; }
    g.lineCap = 'round';
    /* full at the glass's edge, fainter inwards, where the words are */
    const { w, ht: h } = this;
    for (const [, wide, a, list] of parts) for (const [near, far, k] of [[-9, 12, 1], [12, 26, 0.62], [26, 1e4, 0.36]]) {
      const some = list.filter((q) => { const e = Math.min(q[1], w - q[1], q[2], h - q[2]); return e >= near && e < far; });
      if (!some.length) continue;
      g.strokeStyle = css(this.tone, a * k * (0.62 + 0.38 * cold)); g.lineWidth = wide; g.beginPath(); for (const q of some) { g.moveTo(q[1], q[2]); g.lineTo(q[3], q[4]); } g.stroke();
    }
  }

  step(s, dt, still) { if (!this.size()) return; this.frost(s, dt, still); this.rain(s, dt, still); }
  get busy() { return this.wet || (this.ice && this.at < this.lines.length); }
  end() { this.wet?.remove(); this.under?.remove(); this.ice?.remove(); }
}
