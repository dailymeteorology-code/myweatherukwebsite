/* The lightning of a thunderstorm's sky (30 Dec 2026, the user: "there is also no lightning or thunder flashes on the thunderstorm background").
   Most flashes stay inside the cloud and light it from within, each somewhere else; some come down as a forked bolt, behind the hills. A flash is
   bright for a tenth of a second and dies away over half a second, with at most one weaker flicker after it, and the next one is seconds away:
   far from the three flashes in a second that can harm people with photosensitive epilepsy. */
const r = Math.random;

/** a jagged way from a to b: each stretch broken in the middle, again and again */
function jag(a, b, rough, times) {
  let p = [a, b];
  for (let k = 0; k < times; k += 1) {
    const q = [p[0]];
    for (let i = 1; i < p.length; i += 1) {
      const [x0, y0] = p[i - 1], [x1, y1] = p[i], len = Math.hypot(x1 - x0, y1 - y0), off = (r() - 0.5) * len * rough;
      q.push([(x0 + x1) / 2 - ((y1 - y0) / len) * off, (y0 + y1) / 2 + ((x1 - x0) / len) * off], p[i]);
    }
    p = q;
  }
  return p;
}
const line = (g, p) => { g.beginPath(); p.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke(); };

function draw(g, W, H, x, ground) {
  const top = H * (0.02 + r() * 0.1), end = [x + (r() - 0.5) * W * 0.22, ground], main = jag([x, top], end, 0.42, 6), size = Math.min(1.5, Math.max(1, H / 700)), arms = [];
  for (let k = 0; k < 5; k += 1) {
    const i = Math.floor(main.length * (0.18 + r() * 0.6)), [sx, sy] = main[i], long = (ground - sy) * (0.25 + r() * 0.4), to = (r() < 0.5 ? -1 : 1) * (0.35 + r() * 0.75);
    arms.push(jag([sx, sy], [sx + long * to, sy + long * 0.8], 0.4, 4));
  }
  g.lineCap = 'round'; g.lineJoin = 'round';
  for (const [w, colour] of [[16, 'rgba(150,170,255,0.07)'], [7, 'rgba(175,192,255,0.16)'], [2.6, 'rgba(226,233,255,0.95)'], [1.2, '#fff']]) {
    g.strokeStyle = colour; g.lineWidth = w * size; line(g, main);
    g.lineWidth = w * size * 0.5; arms.forEach((a) => line(g, a));
  }
}

export class Lightning {
  /* `strength`: how bright the bolt itself is; `fresh`: a new one has been drawn on `canvas` */
  constructor() { this.canvas = document.createElement('canvas'); this.strength = 0; this.fresh = false; this.wait = 1.1; this.age = 9; this.x = 0.6; this.light = 0; }

  /** one frame on: how bright the cloud is lit now (0 to 1), and `x`, where (0 to 1 across the picture) */
  step(dt, on, { W, H, hz }) {
    if (!on) { this.light = 0; this.strength = 0; return 0; }
    this.wait -= dt; this.age += dt;
    if (this.wait <= 0) {
      this.age = 0; this.wait = 2.6 + r() * 5.4; this.x = 0.12 + r() * 0.76; this.power = 0.7 + r() * 0.3; this.again = r() < 0.55 ? 0.34 + r() * 0.12 : 0;
      this.bolt = r() < 0.5;
      if (this.bolt) {
        const c = this.canvas, d = 1; this.fresh = true;
        c.width = Math.round(W * d); c.height = Math.round(H * d);
        const g = c.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.fillStyle = '#000'; g.fillRect(0, 0, W, H); draw(g, W, H, this.x * W, hz * H);
      }
    }
    const pulse = (t, fall) => (t < 0 ? 0 : t < 0.05 ? t / 0.05 : t < 0.1 ? 1 : Math.exp(-(t - 0.1) * fall));
    const a = this.age, second = this.again ? pulse(a - this.again, 6.5) * 0.6 : 0;
    this.light = a > 2 ? 0 : Math.max(pulse(a, 6.5), second) * this.power;
    this.strength = this.bolt && a < 1.2 ? Math.min(1, Math.max(pulse(a, 8), this.again ? pulse(a - this.again, 9) * 0.75 : 0)) : 0;
    return this.light;
  }
}
