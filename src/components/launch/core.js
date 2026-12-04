/* The launch screen's energy core (4 Dec 2026): a ball of light drawn on a canvas, our own design. Light spirals
   into it, arcs of energy jump off it, crystal shards and three rings turn round it. As the next teaser nears it
   charges up (faster, brighter, more arcs); at the reveal it pulls in, then bursts: a flash, shock rings and a
   spray of sparks. No pictures, no library.

     const core = createCore(canvas, { reduced })
     core.place(x, y, r)      where the ball is on the screen (CSS pixels) and how big
     core.setCharge(0..1)     how worked up it is
     core.burst(onFlash)      the reveal: onFlash() is called at the flash
     core.destroy() */
const TAU = Math.PI * 2;
const rnd = (a, b) => a + Math.random() * (b - a);

export function createCore(canvas, { reduced = false } = {}) {
  const ctx = canvas.getContext('2d');
  let w = 0, h = 0, dpr = 1, raf = 0, last = performance.now(), t = 0;
  let cx = 0, cy = 0, R = 80;
  let charge = 0.05, chargeTo = 0.05;
  let burstT = -1, burst0 = 0, flashed = false, onFlash = null;   // seconds into the burst (by the clock, so a
                                                                  // tab that was not drawing still gets there), or -1
  let kick = 0;                                            // the swell after the flash, 1 -> 0
  const stars = [], dust = [], bolts = [], rings = [], sparks = [], shards = [];

  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    w = canvas.clientWidth; h = canvas.clientHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    stars.length = 0;
    const n = Math.round(Math.min(220, (w * h) / 6500));
    for (let i = 0; i < n; i++) stars.push({ x: Math.random() * w, y: Math.random() * h, s: rnd(0.4, 1.5), p: rnd(0, TAU), v: rnd(0.4, 1.6) });
  }
  function seed() {
    dust.length = 0; shards.length = 0;
    const n = reduced ? 60 : Math.round(Math.min(340, Math.max(140, (w * h) / 4200)));
    for (let i = 0; i < n; i++) dust.push(newDust(true));
    for (let i = 0; i < 11; i++) shards.push({ a: rnd(0, TAU), d: rnd(1.32, 2.05), v: rnd(0.12, 0.34) * (Math.random() < 0.5 ? -1 : 1), s: rnd(0.07, 0.17), spin: rnd(0, TAU), sv: rnd(-1.2, 1.2), tilt: rnd(0.25, 0.5), out: 0 });
  }
  function newDust(anywhere) {
    const far = Math.hypot(w, h) * 0.62;
    return { a: rnd(0, TAU), r: anywhere ? rnd(R * 1.1, far) : rnd(far * 0.75, far), v: rnd(0.25, 1), s: rnd(0.6, 1.9), hue: rnd(188, 262), px: null, py: null };
  }
  function bolt(len) {
    const a = rnd(0, TAU), pts = [];
    const x0 = Math.cos(a) * R * 0.86, y0 = Math.sin(a) * R * 0.86;
    const L = R * len, bend = rnd(-0.9, 0.9);
    const n = 9;
    for (let i = 0; i <= n; i++) {
      const f = i / n, aa = a + bend * f * f;
      const j = (i === 0 ? 0 : R * 0.16 * (1 - f * 0.4));
      pts.push([x0 + Math.cos(aa) * L * f + rnd(-j, j), y0 + Math.sin(aa) * L * f + rnd(-j, j)]);
    }
    bolts.push({ pts, life: 0, max: rnd(0.12, 0.26), w: rnd(0.8, 2.2) });
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000); last = now; t += dt;
    charge += (chargeTo - charge) * Math.min(1, dt * 2.5);
    let c = charge, squeeze = 1, shake = 0;
    if (burstT >= 0) {
      burstT = (now - burst0) / 1000;
      if (burstT < 1.5) {                                   // pulling in
        const f = burstT / 1.5;
        c = Math.max(c, 0.6 + 0.4 * f); squeeze = 1 - 0.42 * f * f; shake = reduced ? 0 : 5 * f * f;
      } else if (!flashed) {                                // the flash
        flashed = true; kick = 1;
        for (let i = 0; i < 3; i++) rings.push({ r: R * 0.6, v: (640 + i * 420) * Math.max(1, Math.hypot(w, h) / 1100), life: 0, max: 1.5 + i * 0.25, w: 5 - i * 1.3 });
        if (!reduced) for (let i = 0; i < 130; i++) { const a = rnd(0, TAU), v = rnd(180, 980); sparks.push({ x: 0, y: 0, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: rnd(0.6, 1.7), hue: rnd(185, 265) }); }
        for (const s of shards) s.out = 1;
        try { onFlash?.(); } catch { /* the page's own business */ }
      }
      if (burstT > 4) { burstT = -1; flashed = false; onFlash = null; }
    }
    kick = Math.max(0, kick - dt * 0.9);
    const sx = shake ? rnd(-shake, shake) : 0, sy = shake ? rnd(-shake, shake) : 0;
    const pulse = 1 + 0.035 * Math.sin(t * (1.6 + c * 7)) + 0.02 * Math.sin(t * 4.3);
    const r = R * squeeze * pulse * (1 + 0.55 * kick * kick);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';

    /* stars */
    for (const s of stars) {
      const a = 0.25 + 0.3 * Math.sin(t * s.v + s.p);
      ctx.fillStyle = `rgba(190,220,255,${a})`;
      ctx.fillRect(s.x, s.y, s.s, s.s);
    }

    ctx.translate(cx + sx, cy + sy);

    /* the glow round it */
    const halo = ctx.createRadialGradient(0, 0, r * 0.4, 0, 0, r * (4.4 + c * 1.6 + kick * 3));
    halo.addColorStop(0, `rgba(56,189,248,${0.30 + c * 0.25 + kick * 0.3})`);
    halo.addColorStop(0.35, `rgba(99,102,241,${0.12 + c * 0.1})`);
    halo.addColorStop(1, 'rgba(99,102,241,0)');
    ctx.fillStyle = halo;
    ctx.beginPath(); ctx.arc(0, 0, r * (4.4 + c * 1.6 + kick * 3), 0, TAU); ctx.fill();

    /* light spiralling in */
    const pull = (22 + c * 190) * (burstT >= 0 && burstT < 1.5 ? 2.6 : 1);
    ctx.lineCap = 'round';
    for (let i = 0; i < dust.length; i++) {
      const d = dust[i];
      const near = Math.max(0.25, Math.min(3, (R * 3) / d.r));
      d.a += dt * (0.12 + c * 0.9) * near * d.v;
      d.r -= dt * pull * d.v * (0.35 + near * 0.5);
      const x = Math.cos(d.a) * d.r, y = Math.sin(d.a) * d.r * 0.92;
      if (d.r < r * 0.9) { dust[i] = newDust(false); continue; }
      const al = Math.min(1, 0.18 + near * 0.3);
      ctx.strokeStyle = `hsla(${d.hue},95%,${68 + near * 8}%,${al})`;
      ctx.lineWidth = d.s;
      ctx.beginPath(); ctx.moveTo(d.px ?? x, d.py ?? y); ctx.lineTo(x, y); ctx.stroke();
      d.px = x; d.py = y;
    }

    /* three rings */
    for (let k = 0; k < 3; k++) {
      const rx = r * (1.55 + k * 0.33), ry = rx * (0.24 + k * 0.07);
      ctx.save();
      ctx.rotate(t * (0.16 + k * 0.07) * (k % 2 ? -1 : 1) * (1 + c * 3) + k * 1.1);
      ctx.strokeStyle = `rgba(${k === 1 ? '165,180,252' : '125,211,252'},${0.34 + c * 0.3})`;
      ctx.lineWidth = 1.2;
      ctx.setLineDash([rx * 0.5, rx * 0.16, rx * 0.06, rx * 0.16]);
      ctx.lineDashOffset = -t * 40 * (1 + c * 4);
      ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, 0, TAU); ctx.stroke();
      ctx.restore();
    }
    ctx.setLineDash([]);

    /* crystal shards */
    for (const s of shards) {
      s.a += dt * s.v * (1 + c * 3); s.spin += dt * s.sv;
      if (s.out > 0) s.out = Math.max(0, s.out - dt * 0.45);
      const d = r * s.d * (1 + s.out * s.out * 2.2);
      const x = Math.cos(s.a) * d, y = Math.sin(s.a) * d * s.tilt * 2;
      const sz = R * s.s;
      ctx.save(); ctx.translate(x, y); ctx.rotate(s.spin);
      ctx.beginPath(); ctx.moveTo(0, -sz); ctx.lineTo(sz * 0.42, 0); ctx.lineTo(0, sz * 0.7); ctx.lineTo(-sz * 0.42, 0); ctx.closePath();
      ctx.fillStyle = `rgba(186,230,253,${0.16 + c * 0.2})`; ctx.fill();
      ctx.strokeStyle = `rgba(224,242,254,${0.55 + c * 0.3})`; ctx.lineWidth = 1; ctx.stroke();
      ctx.restore();
    }

    /* the ball */
    const ball = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 1.25);
    ball.addColorStop(0, 'rgba(255,255,255,1)');
    ball.addColorStop(0.22, 'rgba(224,247,255,0.98)');
    ball.addColorStop(0.5, 'rgba(56,189,248,0.85)');
    ball.addColorStop(0.78, 'rgba(99,102,241,0.42)');
    ball.addColorStop(1, 'rgba(99,102,241,0)');
    ctx.fillStyle = ball;
    ctx.beginPath(); ctx.arc(0, 0, r * 1.25, 0, TAU); ctx.fill();
    /* the plasma moving inside it */
    for (let k = 0; k < 5; k++) {
      const a = t * (0.7 + k * 0.23) * (k % 2 ? -1 : 1) + k * 1.3, d = r * (0.28 + 0.14 * Math.sin(t * 1.3 + k));
      const x = Math.cos(a) * d, y = Math.sin(a * 1.2) * d;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r * 0.5);
      g.addColorStop(0, `rgba(255,255,255,${0.34 + c * 0.25})`);
      g.addColorStop(1, 'rgba(125,211,252,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, r * 0.5, 0, TAU); ctx.fill();
    }

    /* arcs of energy */
    if (!reduced && Math.random() < dt * (3 + c * 34)) bolt(rnd(0.7, 1.5) * (1 + c * 1.1));
    ctx.shadowColor = 'rgba(125,211,252,0.9)'; ctx.shadowBlur = 12;
    for (let i = bolts.length - 1; i >= 0; i--) {
      const b = bolts[i]; b.life += dt;
      if (b.life > b.max) { bolts.splice(i, 1); continue; }
      const al = 1 - b.life / b.max;
      ctx.strokeStyle = `rgba(224,247,255,${al})`; ctx.lineWidth = b.w * (0.6 + al);
      ctx.beginPath();
      b.pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
    }
    ctx.shadowBlur = 0;

    /* the burst: shock rings and sparks */
    for (let i = rings.length - 1; i >= 0; i--) {
      const g = rings[i]; g.life += dt; g.r += g.v * dt; g.v *= 1 - dt * 0.6;
      if (g.life > g.max) { rings.splice(i, 1); continue; }
      const al = 1 - g.life / g.max;
      ctx.strokeStyle = `rgba(186,230,253,${al * 0.9})`; ctx.lineWidth = Math.max(0.6, g.w * al * 2);
      ctx.beginPath(); ctx.arc(0, 0, g.r, 0, TAU); ctx.stroke();
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i]; s.life += dt;
      if (s.life > s.max) { sparks.splice(i, 1); continue; }
      const ox = s.x, oy = s.y;
      s.x += s.vx * dt; s.y += s.vy * dt; s.vx *= 1 - dt * 1.1; s.vy *= 1 - dt * 1.1;
      ctx.strokeStyle = `hsla(${s.hue},95%,78%,${1 - s.life / s.max})`; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(s.x, s.y); ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  const onResize = () => { resize(); };
  resize(); cx = w / 2; cy = h * 0.3; seed();
  window.addEventListener('resize', onResize);
  raf = requestAnimationFrame(frame);

  return {
    place(x, y, r) { cx = x; cy = y; if (Math.abs(r - R) > 0.5) { R = r; if (!dust.length) seed(); } },
    setCharge(v) { chargeTo = Math.max(0.03, Math.min(1, v)); },
    burst(cb) { if (burstT >= 0) return; burstT = 0; burst0 = performance.now(); flashed = false; onFlash = cb || null; },
    destroy() { cancelAnimationFrame(raf); window.removeEventListener('resize', onResize); },
  };
}
