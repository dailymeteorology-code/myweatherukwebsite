/* The block of cloud-like noise every cloud is cut from: 64 a side and the same on opposite sides, so that it can be laid next to itself for ever.
   Worked out here a few slices at a time rather than on the graphics chip, where the program for it alone took seconds to be made ready on Windows.
   Three sorts in each place: lumps of cloud, small round cells (the cauliflower edges), and broad soft noise. */
const N = 64;
let made = null;

const seeded = (seed) => { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); };
/* soft noise of `n` cells a side: [the numbers at its corners, and for each place along a side the two corners and how far between] */
function soft(n, seed) {
  const r = seeded(seed), at = Float32Array.from({ length: n * n * n }, r), lo = new Uint8Array(N), hi = new Uint8Array(N), k = new Float32Array(N);
  for (let i = 0; i < N; i += 1) { const x = (i / N) * n, a = Math.floor(x), f = x - a; lo[i] = a; hi[i] = (a + 1) % n; k[i] = f * f * f * (f * (f * 6 - 15) + 10); }
  return (out, z, times) => {
    const a = lo[z] * n * n, b = hi[z] * n * n, kz = k[z];
    for (let y = 0, o = 0; y < N; y += 1) {
      const p = lo[y] * n, q = hi[y] * n, ky = k[y];
      for (let x = 0; x < N; x += 1, o += 1) {
        const i = lo[x], j = hi[x], f = k[x], m = (s, t) => at[s + t + i] + (at[s + t + j] - at[s + t + i]) * f, u = m(a, p), v = m(b, p), c = u + (m(a, q) - u) * ky, d = v + (m(b, q) - v) * ky;
        out[o] += (c + (d - c) * kz) * times;
      }
    }
  };
}
/* round cells: how near the nearest of `n` x `n` x `n` strewn points is */
function cells(n, seed) {
  const r = seeded(seed), at = Float32Array.from({ length: n * n * n * 3 }, r), side = N / n;
  return (out, z, times) => {
    const pz = z / side, cz = Math.floor(pz);
    for (let j = 0; j < n; j += 1) for (let i = 0; i < n; i += 1) {
      /* the 27 points round one cell, then every place in it */
      const P = [];
      for (let c = -1; c < 2; c += 1) for (let b = -1; b < 2; b += 1) for (let a = -1; a < 2; a += 1) { const q = ((((cz + c + n) % n) * n + ((j + b + n) % n)) * n + ((i + a + n) % n)) * 3, dz = cz + c + at[q + 2] - pz; P.push(i + a + at[q], j + b + at[q + 1], dz * dz); }
      for (let y = Math.ceil(j * side); y < (j + 1) * side; y += 1) for (let x = Math.ceil(i * side); x < (i + 1) * side; x += 1) {
        const px = x / side, py = y / side; let d = 1;
        for (let q = 0; q < 81; q += 3) { const u = P[q] - px, v = P[q + 1] - py, w = u * u + v * v + P[q + 2]; if (w < d) d = w; }
        out[y * N + x] += (1 - Math.sqrt(d)) * times;
      }
    }
  };
}
/** the block as bytes, four a place; asked for again it is there at once */
export function cloudBlock() {
  return (made ||= new Promise((done) => {
    const a = new Float32Array(N * N), b = new Float32Array(N * N), c = new Float32Array(N * N), out = new Uint8Array(N * N * N * 4), byte = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
    const value = [[4, 0.5], [8, 0.27], [16, 0.15], [32, 0.08]].map(([n, t], i) => [soft(n, 11 + i), t]), lump = [[4, 0.6], [8, 0.28], [16, 0.12]].map(([n, t], i) => [cells(n, 31 + i), t]), fine = [[6, 0.55], [12, 0.3], [24, 0.15]].map(([n, t], i) => [cells(n, 51 + i), t]);
    let z = 0;
    const some = () => {
      const from = performance.now();
      while (z < N && performance.now() - from < 9) {
        a.fill(0); b.fill(0); c.fill(0);
        value.forEach(([f, t]) => f(a, z, t)); lump.forEach(([f, t]) => f(b, z, t)); fine.forEach(([f, t]) => f(c, z, t));
        for (let i = 0, o = z * N * N * 4; i < N * N; i += 1, o += 4) { out[o] = byte((a[i] - 0.5) * 1.5 + (b[i] - 0.42) * 0.95 + 0.5); out[o + 1] = byte(c[i] * 1.45 - 0.1); out[o + 2] = byte((a[i] - 0.5) * 2.1 + 0.5); out[o + 3] = 255; }
        z += 1;
      }
      if (z < N) setTimeout(some, 0); else done(out);
    };
    some();
  }));
}
