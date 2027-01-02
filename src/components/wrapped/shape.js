/* MyWeather Wrapped's drawing: rings like the lines of a weather map, and a day's colour by its temperature. Used by the slides (art.jsx) and
   by the picture to share (card.js), so both look the same. */

/* a small generator, so that a seed always gives the same shape */
const seeded = (s) => () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
/** Closed rings round 0,0, the outer one of radius 500: [path, …], outside first. Each follows the one outside it, as isobars do. */
export function rings(seed, n = 7, wave = 0.13) {
  const rnd = seeded(seed * 7919 + 13), P = Array.from({ length: 4 }, (_, k) => [k + 2, (rnd() * 2 - 1) / (k + 1.4), rnd() * Math.PI * 2, (rnd() - 0.5) * 1.6]), out = [];
  for (let j = 0; j < n; j++) {
    const R = 500 * (1 - j / n), pts = Array.from({ length: 40 }, (_, i) => {
      const t = (i / 40) * Math.PI * 2, r = R * (0.86 + wave * P.reduce((s, [k, a, p, turn]) => s + a * Math.sin(k * t + p + (turn * j) / n), 0));
      return [Math.cos(t) * r, Math.sin(t) * r];
    });
    const q = (i) => pts[(i + 40) % 40], f = (x) => x.toFixed(1);
    let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
    for (let i = 0; i < 40; i++) {
      const [a, b, c, e] = [q(i - 1), q(i), q(i + 1), q(i + 2)];
      d += `C${f(b[0] + (c[0] - a[0]) / 6)} ${f(b[1] + (c[1] - a[1]) / 6)} ${f(c[0] - (e[0] - b[0]) / 6)} ${f(c[1] - (e[1] - b[1]) / 6)} ${f(c[0])} ${f(c[1])}`;
    }
    out.push(`${d}Z`);
  }
  return out;
}

const DEG = [[-8, [140, 104, 255]], [-2, [86, 128, 255]], [3, [58, 178, 255]], [8, [58, 222, 206]], [12, [150, 236, 120]], [16, [255, 224, 82]], [20, [255, 172, 52]], [25, [255, 102, 48]], [31, [255, 52, 84]]];
/** A temperature's colour, violet through green and yellow to red. */
export function heat(c) {
  let i = 0;
  while (i < DEG.length - 2 && c > DEG[i + 1][0]) i++;
  const [a, x] = DEG[i], [b, y] = DEG[i + 1], t = Math.max(0, Math.min(1, (c - a) / (b - a)));
  return `rgb(${x.map((v, k) => Math.round(v + (y[k] - v) * t)).join()})`;
}
/** Every day as a line from its low to its high: [{ x, top, foot, colour }], top and foot 0 to 1 from the top of the strip. */
export function dayLines(daily) {
  const d = daily.filter(([hi, lo]) => hi != null && lo != null), max = Math.max(...d.map((x) => x[0])), min = Math.min(...d.map((x) => x[1])), y = (v) => (max - v) / (max - min);
  return daily.map(([hi, lo], x) => (hi == null || lo == null ? null : { x, top: y(hi), foot: y(lo), colour: heat((hi + lo) / 2 + 2) })).filter(Boolean);
}

/* each slide's ground, its ink and its rings, outside first */
export const LOOK = {
  ask: { bg: '#141033', ink: '#ffffff', rings: ['#1e1852', '#2b1f78', '#4a25a8', '#8a2fc9', '#d83fa8', '#ff6a5c', '#ffb13d'], seed: 5 },
  open: { bg: '#0d1030', ink: '#ffffff' },
  hot: { bg: '#ff5a24', ink: '#2c0700', rings: ['#ff6d1f', '#ff831c', '#ff9b1f', '#ffb42a', '#ffcc3e', '#ffe25f', '#fff3a0'], seed: 3 },
  summer: { bg: '#ffc62b', ink: '#331700' },
  cold: { bg: '#14104f', ink: '#ffffff', rings: ['#1b1873', '#20289a', '#2443c4', '#2f68e6', '#4f92f7', '#8abdff', '#d3e8ff'], seed: 11 },
  rain: { bg: '#053b50', ink: '#ffffff' },
  wettest: { bg: '#b6ecff', ink: '#04245c' },
  wind: { bg: '#0f8f6a', ink: '#ffffff' },
  rank: { bg: '#8e0f35', ink: '#ffffff' },
  who: { bg: '#5a25d8', ink: '#ffffff', rings: ['#6a30ea', '#8a35ec', '#b43be0', '#e0439f', '#ff6470', '#ff9650', '#ffd05a'], seed: 8 },
  end: { bg: '#141033', ink: '#ffffff', rings: ['#1e1852', '#2b1f78', '#4a25a8', '#8a2fc9', '#d83fa8', '#ff6a5c', '#ffb13d'], seed: 5 },
};
