/* The land under the sky: the real skyline of the place (server/skyline.js) in four bands, each paler the further off it is, with the sea
   where there is sea, trees along the near ridges, a few houses with their lights on after dark, and the snow that is lying. */
import { css, hex, mix } from './look.js';

const WIDE = 180;                                                    // the bands go from east (90°) through south to west (270°)
function rng(seed) { let s = (seed >>> 0) || 7; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
/* gentle hills of its own, for a place whose heights we do not have */
export function madeUp(lat, lon) {
  const r = rng(Math.round((lat + 90) * 1000) * 31 + Math.round((lon + 180) * 1000));
  return { made: true, bands: [0.5, 0.75, 0.9, 0.7].map((tall) => { const w = [1, 2, 3, 5, 8].map((k) => [k, r() * 6.3, (r() * 0.7 + 0.3) / k ** 0.8]); return Array.from({ length: 181 }, (_, i) => Math.round(100 * tall * (0.55 + w.reduce((s, [k, p, a]) => s + a * Math.sin((i / 181) * 6.283 * k * 0.8 + p), 0) * 0.6))); }) };
}
/* how far up the picture an angle goes: small hills are drawn taller than life, mountains less so */
const rise = (deg) => (deg >= 0 ? 0.062 * deg ** 0.78 : Math.max(-0.05, 0.03 * deg));
const BASE = [0.15, 0.075, 0.028, 0.004], HAZE = [0.05, 0.26, 0.5, 0.72];

/** the ridges as lines ready to draw: for each band, [x 0…1 over the 180°, height as a share of the picture] and what stands on it */
export function ridgesOf(sky, seed = 1) {
  const r = rng(seed);
  return sky.bands.map((b, k) => {
    const pts = [], fine = [3, 5, 2, 1][k], rough = [0.0022, 0.0032, 0.0022, 0.0012][k];
    let walk = 0;
    /* where a band is sea: the near land slopes away into the water, the far land simply ends */
    const isSea = b.map((v) => v <= -900), off = b.map((_, i) => { let d = 0; while (d < 99 && !(b[i - d] > -900) && !(b[i + d] > -900)) d += 1; return d; });
    const y = (i) => (isSea[i] ? (k < 2 ? -0.02 - off[i] * 0.016 : 0) : rise(b[i] / 100));
    for (let i = 0; i < b.length - 1; i += 1) for (let j = 0; j < fine; j += 1) {
      const f = j / fine, s = f * f * (3 - 2 * f), a = y(i), c = y(i + 1), wet = isSea[i] && isSea[i + 1];
      walk = walk * 0.86 + (r() - 0.5) * rough * 2;
      pts.push([(i + f) / WIDE, a + (c - a) * s + (isSea[i] || isSea[i + 1] ? 0 : walk), wet]);
    }
    /* trees stand in rows and clumps along the two near ridges, houses in one or two groups on the second */
    const things = [];
    if (k < 2) {
      for (let x = r() * 0.01; x < 1;) {
        if (r() < 0.42) { const n = 2 + Math.floor(r() * (k ? 7 : 5)); for (let q = 0; q < n && x < 1; q += 1) { things.push({ x, s: (k ? 0.0125 : 0.026) * (0.6 + r() * 0.6), kind: r() < 0.24 ? 'fir' : 'tree' }); x += (k ? 0.0035 : 0.0075) * (0.6 + r()); } }
        x += (k ? 0.012 : 0.028) * (0.4 + r() * 1.6);
      }
    }
    if (k === 1) for (const m of [0.2 + r() * 0.16, 0.6 + r() * 0.2]) for (let q = 0, x = m; q < 9; q += 1) { things.push({ x, s: 0.009 * (0.8 + r() * 0.5), kind: q === 4 ? 'church' : 'house', on: r() < 0.75, on2: r() < 0.5 }); x += 0.006 + r() * 0.005; }
    return { pts, things };
  });
}
const heightAt = (pts, x) => pts[Math.max(0, Math.min(pts.length - 1, Math.round(x * (pts.length - 1))))][1];

/** the land of the whole half-circle on `ctx`, W wide and H high, its horizon `hz` (share of H from the top) */
export function drawLand(ctx, { W, H, hz, look: l, ridges, sea, month = 0 }) {
  ctx.clearRect(0, 0, W, H);
  const y0 = H * hz, summer = month >= 4 && month <= 9;
  const lit = 0.1 + 0.9 * l.day, green = mix(hex(summer ? '#3f6b3a' : '#56613f'), hex(summer ? '#2e5236' : '#3d4a35'), 0.5);
  const tone = (k) => {
    let c = green.map((v, i) => v * lit * [1, 0.98, 1.06][i] * (1 - 0.25 * Math.min(1, l.thick)));
    if (l.low > 0) c = mix(c, c.map((v, i) => v * [1.35, 0.98, 0.86][i]), l.low);
    c = mix(c, mix(hex('#46587a'), hex('#eef4fa'), l.day), l.white * [0.84, 0.86, 0.88, 0.9][k]);
    return mix(mix(c, l.horizon, HAZE[k]), l.fogTone, Math.min(0.96, l.fog * [0.5, 0.78, 0.94, 1][k]));
  };
  if (sea) {
    const g = ctx.createLinearGradient(0, y0, 0, H), top = mix(l.horizon, l.zenith, 0.35), deep = mix(l.zenith, hex('#0a1d33'), 0.45);
    g.addColorStop(0, css(mix(top, l.fogTone, l.fog * 0.95))); g.addColorStop(1, css(mix(deep, l.fogTone, l.fog * 0.6)));
    ctx.fillStyle = g; ctx.fillRect(0, y0, W, H - y0);
    const sx = ((l.sunEl > -2 ? l.sunAz : l.moonAz) - 90) / WIDE * W, shine = (l.sunEl > -2 ? 1 : l.moonEl > 0 ? 0.5 : 0) * (1 - Math.min(1, l.cover * l.cover));
    if (shine > 0.03) { const r = rng(5); for (let i = 0; i < 90; i += 1) { const f = r(), y = y0 + (H - y0) * f * f, w = (4 + 34 * f) * (0.5 + r()); ctx.fillStyle = css(l.glow, shine * 0.34 * (1 - f * 0.7)); ctx.fillRect(sx + (r() - 0.5) * (30 + 150 * f) - w / 2, y, w, 1 + f); } }
  }
  for (let k = 3; k >= 0; k -= 1) {
    const { pts, things } = ridges[k], base = y0 + H * BASE[k], c = tone(k), Y = (v) => base - v * H, dark = c.map((v) => v * 0.82);
    const foot = sea && k > 1 ? base + 1 : H;                         // far land by the sea stands on the horizon, the water before it
    ctx.beginPath(); ctx.moveTo(0, foot);
    for (const [x, v, wet] of pts) ctx.lineTo(x * W, wet && k > 1 ? foot : Y(v));
    ctx.lineTo(W, pts.at(-1)[2] && k > 1 ? foot : Y(pts.at(-1)[1])); ctx.lineTo(W, foot); ctx.closePath();
    const top = Math.min(...pts.map(([, v]) => Y(v))), g = ctx.createLinearGradient(0, top, 0, Math.min(H, base + H * 0.12));
    g.addColorStop(0, css(c)); g.addColorStop(1, css(k ? mix(c, mix(l.horizon, l.fogTone, l.fog), 0.34) : dark));
    ctx.fillStyle = g; ctx.fill();
    if (!things.length) continue;
    const wood = mix(mix(hex(summer ? '#24402a' : '#30332c').map((v) => v * lit), l.horizon, HAZE[k] * 0.8), l.fogTone, Math.min(0.94, l.fog * [0.45, 0.76][k]));
    const crown = mix(wood, mix(hex('#5d6f91'), hex('#f3f7fc'), l.day), l.white * 0.55);
    ctx.fillStyle = css(crown);
    ctx.beginPath();
    for (const q of things) {
      const x = q.x * W, s = q.s * H, y = Y(heightAt(pts, q.x)) + 1;
      if (y > H || heightAt(pts, q.x) < -0.03) continue;
      if (q.kind === 'tree') { ctx.moveTo(x + s * 0.52, y - s * 0.7); ctx.ellipse(x, y - s * 0.7, s * 0.52, s * 0.6, 0, 0, 6.3); ctx.rect(x - s * 0.06, y - s * 0.3, s * 0.12, s * 0.34); }
      else if (q.kind === 'fir') { ctx.moveTo(x - s * 0.34, y); ctx.lineTo(x, y - s * 1.5); ctx.lineTo(x + s * 0.34, y); ctx.closePath(); }
    }
    ctx.fill();
    const wall = mix(mix(hex('#6e6a66').map((v) => v * (0.16 + 0.84 * l.day)), l.horizon, HAZE[k]), l.fogTone, Math.min(0.94, l.fog * 0.78)), roof = mix(wall.map((v) => v * 0.68), mix(hex('#5d6f91'), hex('#f5f9fd'), l.day), l.white * 0.92);
    const lamps = Math.max(0, 1 - l.day * 1.5) * (1 - l.fog * 0.55);
    for (const q of things) {
      if (q.kind !== 'house' && q.kind !== 'church') continue;
      const v = heightAt(pts, q.x), x = q.x * W, s = q.s * H, y = Y(v) + 1.5;
      if (v < -0.03) continue;
      ctx.fillStyle = css(wall); ctx.fillRect(x - s * 0.75, y - s, s * 1.5, s + 1);
      ctx.fillStyle = css(roof); ctx.beginPath(); ctx.moveTo(x - s * 0.9, y - s); ctx.lineTo(x - s * 0.45, y - s * 1.6); ctx.lineTo(x + s * 0.45, y - s * 1.6); ctx.lineTo(x + s * 0.9, y - s); ctx.closePath(); ctx.fill();
      if (q.kind === 'church') { ctx.fillStyle = css(wall); ctx.fillRect(x + s * 0.7, y - s * 2, s * 0.7, s * 2); ctx.fillStyle = css(roof); ctx.beginPath(); ctx.moveTo(x + s * 0.62, y - s * 2); ctx.lineTo(x + s * 1.05, y - s * 3.7); ctx.lineTo(x + s * 1.48, y - s * 2); ctx.closePath(); ctx.fill(); }
      if (lamps > 0.05) { ctx.fillStyle = `rgba(255,205,130,${(0.95 * lamps).toFixed(3)})`; const w = Math.max(1, s * 0.3); if (q.on) ctx.fillRect(x - s * 0.45, y - s * 0.7, w, w); if (q.on2) ctx.fillRect(x + s * 0.18, y - s * 0.7, w, w); }
    }
  }
}
/** is there open sea to be seen on the horizon? */
export const seesSea = (sky) => !sky.made && sky.bands[3].some((v, i) => v <= -900 && sky.bands[2][i] <= -900);
