/* The Moon as it really is at a moment and from a place (2 Jan 2027, the user: "at Night there is no Moon, add a moon and make it look ultra
   realistic" and "make the moon forecast moon ultra realistic"): where it stands, how much of it is lit and from where, and how it is turned.
   The disc is NASA's own map of the Moon, lit on its real hills and craters by the Sun from its real side, so the shadows along the edge of
   the light are those of that night; the dark part has the faint blue light of the Earth on it.

   Pictures: public/moon/, made from NASA's CGI Moon Kit (svs.gsfc.nasa.gov/4720: LROC colour mosaic and LOLA heights; NASA's Scientific
   Visualization Studio, public domain): moon*.webp the colours, relief*.webp the slopes to the east (upper half) and to the north (lower).
   Where it stands and how it is lit: lib/moonState.js. */
import { moonState } from '../../../lib/moonState.js';

export { moonState };
const R = Math.PI / 180, sin = (d) => Math.sin(d * R), cos = (d) => Math.cos(d * R);

/* ── the picture of it ── */
const maps = {};
function read(src) {
  return new Promise((done, no) => {
    const im = new Image(); im.decoding = 'async';
    im.onload = () => { const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0); done({ w: c.width, h: c.height, d: g.getImageData(0, 0, c.width, c.height).data }); };
    im.onerror = no; im.src = src;
  });
}
/** NASA's maps, read once: the small ones for the sky, the large ones (`big`) for the forecast's own Moon */
export function moonMaps(big = false) {
  const k = big ? '' : '-small';
  return (maps[k] ||= Promise.all([read(`/moon/moon${k}.webp`), read(`/moon/relief${k}.webp`)]).then(([colour, relief]) => ({ colour, relief })).catch((e) => { maps[k] = null; throw e; }));
}
const LIN = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** 2.2), SRGB = Uint8ClampedArray.from({ length: 1025 }, (_, i) => Math.round(255 * (i / 1024) ** (1 / 2.2)));
const between = (m, x, y, q) => {                                      // one colour of a map at a place between its dots
  const a = Math.max(0, Math.min(m.w - 1.001, x)), b = Math.max(0, Math.min(m.h - 1.001, y)), i = a | 0, j = b | 0, f = a - i, g = b - j, p = (j * m.w + i) * 4 + q, d = m.d, w = m.w * 4;
  return (d[p] * (1 - f) + d[p + 4] * f) * (1 - g) + (d[p + w] * (1 - f) + d[p + w + 4] * f) * g;
};

/** The disc of the Moon `m` (moonState) from the maps, `size` pixels across with a soft edge: ImageData. Lit as the real one is: a full Moon is as
    bright at its edge as in its middle, and towards the edge of the light every crater throws its shadow. `glow`: how strong the Earth's light is. */
export function moonImage(m, { colour, relief }, size = 256, { glow = 1, light = 1.18 } = {}) {
  const out = new ImageData(size, size), px = out.data, r = size / 2 - 1.2, t = m.tilt * R, ct = Math.cos(t), st = Math.sin(t);
  const [l0, b0] = m.earth, cb = cos(b0), sb = sin(b0), S = [cos(m.sun[1]) * sin(m.sun[0]), sin(m.sun[1]), cos(m.sun[1]) * cos(m.sun[0])];            // (x east, y north, z towards longitude 0)
  const E = [cb * sin(l0), sb, cb * cos(l0)], dark = glow * 0.02 * (1 - m.lit) ** 1.3, rh = relief.h / 2, strong = 1.5;
  for (let j = 0; j < size; j += 1) for (let i = 0; i < size; i += 1) {
    const X = (i + 0.5 - size / 2) / r, Y = (size / 2 - j - 0.5) / r, r2 = X * X + Y * Y, out1 = (Math.sqrt(r2) - 1) * r;
    if (out1 > 1) continue;
    const k = r2 > 0.999 ? Math.sqrt(0.999 / r2) : 1, x = (X * ct + Y * st) * k, y = (-X * st + Y * ct) * k, z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
    /* from the disc to the ball: tipped by its nodding, then turned by its swaying */
    const yy = y * cb + z * sb, zz = z * cb - y * sb, lat = Math.asin(Math.max(-1, Math.min(1, yy))), lon = Math.atan2(x, zz) / R + l0;
    const sl = Math.sin(lon * R), cl = Math.cos(lon * R), cy = Math.cos(lat), N = [cy * sl, yy, cy * cl], u = (lon + 100) / 200, v = 0.5 - lat / Math.PI;
    const q = between(relief, u * relief.w - 0.5, v * rh - 0.5, 0) / 127.5 - 1, p = between(relief, u * relief.w - 0.5, Math.min(rh * 2 - 1, v * rh - 0.5 + rh), 0) / 127.5 - 1;
    const ge = Math.sign(q) * q * q * 0.35 * strong, gn = Math.sign(p) * p * p * 0.35 * strong;      // the slope to the east and to the north
    const n = [N[0] - ge * cl + gn * yy * sl, N[1] - gn * cy, N[2] + ge * sl + gn * yy * cl], len = Math.hypot(...n);
    const mu0 = (n[0] * S[0] + n[1] * S[1] + n[2] * S[2]) / len, flat = N[0] * S[0] + N[1] * S[1] + N[2] * S[2], mu = Math.max(0.05, (n[0] * E[0] + n[1] * E[1] + n[2] * E[2]) / len);
    const day = Math.max(0, Math.min(1, (flat + 0.045) / 0.09)), sun = mu0 > 0 ? day * (1.42 * mu0) / (mu0 + 0.42 * mu) * (0.3 + 0.7 * Math.min(1, mu0 * 2.6)) : 0, o = (j * size + i) * 4;
    for (let c = 0; c < 3; c += 1) { const a = LIN[between(colour, u * colour.w - 0.5, v * colour.h - 0.5, c) | 0]; px[o + c] = SRGB[Math.min(1024, Math.round(1024 * ((a * 1.18) ** 1.32 * light * sun + a * dark * [0.62, 0.82, 1.25][c])))]; }
    px[o + 3] = Math.round(255 * Math.max(0, Math.min(1, 0.5 - out1)));
  }
  return out;
}
