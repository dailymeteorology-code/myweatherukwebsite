/* The land under the sky: the real skyline of the place (server/skyline.js) in four bands, each paler the further off it is, and whether there is open
   sea. The graphics chip draws it from these numbers (shaders.js SCENE): fields and woods in the light of the hour, lamps after dark, the snow that lies. */

const WIDE = 180;                                                    // the bands go from east (90°) through south to west (270°)
function rng(seed) { let s = (seed >>> 0) || 7; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
/* gentle hills of its own, for a place whose heights we do not have */
export function madeUp(lat, lon) {
  const r = rng(Math.round((lat + 90) * 1000) * 31 + Math.round((lon + 180) * 1000));
  return { made: true, bands: [0.5, 0.75, 0.9, 0.7].map((tall) => { const w = [1, 2, 3, 5, 8].map((k) => [k, r() * 6.3, (r() * 0.7 + 0.3) / k ** 0.8]); return Array.from({ length: 181 }, (_, i) => Math.round(100 * tall * (0.55 + w.reduce((s, [k, p, a]) => s + a * Math.sin((i / 181) * 6.283 * k * 0.8 + p), 0) * 0.6))); }) };
}
/* how far up the picture an angle goes: small hills are drawn taller than life, mountains less so */
const rise = (deg) => (deg >= 0 ? 0.062 * deg ** 0.78 : Math.max(-0.05, 0.03 * deg));

/** The ridges for the graphics chip: for each of `n` places over the half-circle and each band, nearest first, [its height as a share of the picture,
    1 where there is open sea]. Smooth between the degrees, with the small unevenness of real ground on top. */
export function ridgeMap(sky, seed = 1, n = 1024) {
  const r = rng(seed), out = new Float32Array(n * 4 * 2);
  sky.bands.forEach((b, k) => {
    /* where a band is sea: the near land slopes away into the water, the far land simply ends */
    const isSea = b.map((v) => v <= -900), off = b.map((_, i) => { let d = 0; while (d < 99 && !(b[i - d] > -900) && !(b[i + d] > -900)) d += 1; return d; });
    const y = (i) => { const q = Math.max(0, Math.min(WIDE, i)); return isSea[q] ? (k < 2 ? Math.max(-0.4, -0.02 - off[q] * 0.016) : 0) : rise(b[q] / 100); };
    const waves = [9, 21, 47, 101, 211].map((f, i) => [f * (0.8 + r() * 0.4), r() * 6.3, [0.0026, 0.0017, 0.0009, 0.0005, 0.0003][i] * [0.7, 1, 0.8, 0.45][k]]);
    for (let j = 0; j < n; j += 1) {
      const at = (j / (n - 1)) * WIDE, i = Math.min(WIDE - 1, Math.floor(at)), f = at - i, [p, a, c, q] = [y(i - 1), y(i), y(i + 1), y(i + 2)];
      const h = a + 0.5 * f * (c - p + f * (2 * p - 5 * a + 4 * c - q + f * (3 * (a - c) + q - p))), wet = isSea[i] && isSea[i + 1], x = at / WIDE;       // (Catmull and Rom's curve through the degrees)
      out[(k * n + j) * 2] = h + (isSea[i] || isSea[i + 1] ? 0 : waves.reduce((s, [w, o, m]) => s + m * Math.sin(x * w + o), 0));
      out[(k * n + j) * 2 + 1] = wet ? 1 : 0;
    }
  });
  return out;
}
/** is there open sea to be seen on the horizon? */
export const seesSea = (sky) => !sky.made && sky.bands[3].some((v, i) => v <= -900 && sky.bands[2][i] <= -900);
