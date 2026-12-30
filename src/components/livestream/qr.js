/* A QR code for a link, worked out here (30 Dec 2026): bytes, error correction M, versions 1 to 10 (up to 213 characters). qr(text) -> rows of true and false. */
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i += 1) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255];
/* version -> [correction words in a block, [blocks, data words], …] */
const M = [null, [10, [1, 16]], [16, [1, 28]], [26, [1, 44]], [18, [2, 32]], [24, [2, 43]], [16, [4, 27]], [18, [4, 31]], [22, [2, 38], [2, 39]], [22, [3, 36], [2, 37]], [26, [4, 43], [1, 44]]];
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

function correction(data, n) {
  let g = [1];
  for (let i = 0; i < n; i += 1) { const h = new Array(g.length + 1).fill(0); g.forEach((c, j) => { h[j] ^= c; if (c) h[j + 1] ^= EXP[LOG[c] + i]; }); g = h; }
  const r = [...data, ...new Array(n).fill(0)];
  for (let i = 0; i < data.length; i += 1) { const c = r[i]; if (c) g.forEach((q, j) => { if (q) r[i + j] ^= EXP[LOG[q] + LOG[c]]; }); }
  return r.slice(data.length);
}
export function qr(text) {
  const bytes = [...new TextEncoder().encode(text)];
  const v = M.findIndex((m, i) => m && m.slice(1).reduce((s, [b, d]) => s + b * d, 0) * 8 >= 4 + (i < 10 ? 8 : 16) + bytes.length * 8);
  if (v < 0) throw new Error('too long for a QR code');
  const [ec, ...groups] = M[v], total = groups.reduce((s, [b, d]) => s + b * d, 0), bits = [];
  const put = (x, n) => { for (let i = n - 1; i >= 0; i -= 1) bits.push((x >> i) & 1); };
  put(4, 4); put(bytes.length, v < 10 ? 8 : 16); bytes.forEach((b) => put(b, 8));
  put(0, Math.min(4, total * 8 - bits.length)); while (bits.length % 8) bits.push(0);
  const words = []; for (let i = 0; i < bits.length; i += 8) words.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let i = 0; words.length < total; i += 1) words.push(i % 2 ? 17 : 236);
  const blocks = []; let at = 0;
  for (const [b, d] of groups) for (let i = 0; i < b; i += 1) { const x = words.slice(at, at + d); at += d; blocks.push([x, correction(x, ec)]); }
  const out = [], longest = Math.max(...blocks.map(([d]) => d.length));
  for (let i = 0; i < longest; i += 1) for (const [d] of blocks) if (i < d.length) out.push(d[i]);
  for (let i = 0; i < ec; i += 1) for (const [, e] of blocks) out.push(e[i]);

  const N = 17 + 4 * v, m = Array.from({ length: N }, () => new Array(N).fill(null)), set = (r, c, x) => { if (r >= 0 && c >= 0 && r < N && c < N) m[r][c] = !!x; };
  for (const [r0, c0] of [[0, 0], [0, N - 7], [N - 7, 0]]) for (let r = -1; r < 8; r += 1) for (let c = -1; c < 8; c += 1) { const e = Math.max(Math.abs(r - 3), Math.abs(c - 3)); set(r0 + r, c0 + c, e === 3 || e < 2); }
  for (const r of ALIGN[v]) for (const c of ALIGN[v]) if (!((r < 8 && c < 8) || (r < 8 && c > N - 9) || (r > N - 9 && c < 8))) for (let i = -2; i < 3; i += 1) for (let j = -2; j < 3; j += 1) set(r + i, c + j, Math.max(Math.abs(i), Math.abs(j)) !== 1);
  for (let i = 8; i < N - 8; i += 1) { m[6][i] = i % 2 === 0; m[i][6] = i % 2 === 0; }
  m[N - 8][8] = true;
  const fmtAt = []; for (let i = 0; i < 15; i += 1) fmtAt.push([[i < 6 ? i : i < 8 ? i + 1 : N - 15 + i, 8], [8, i < 8 ? N - 1 - i : i < 9 ? 7 : 14 - i]]);
  fmtAt.flat().forEach(([r, c]) => { m[r][c] = false; });
  if (v > 6) { let x = v; for (let i = 0; i < 12; i += 1) x = (x << 1) ^ ((x >> 11) * 0x1f25); const w = (v << 12) | x; for (let i = 0; i < 18; i += 1) { const b = (w >> i) & 1, r = Math.floor(i / 3), c = N - 11 + (i % 3); m[r][c] = !!b; m[c][r] = !!b; } }
  const free = m.map((r) => r.map((x) => x === null));
  let k = 0, up = true;
  for (let c = N - 1; c > 0; c -= 2) { if (c === 6) c -= 1; for (let i = 0; i < N; i += 1) { const r = up ? N - 1 - i : i; for (const q of [c, c - 1]) if (free[r][q]) { m[r][q] = !!(((out[k >> 3] ?? 0) >> (7 - (k & 7))) & 1); k += 1; } } up = !up; }
  const MASK = [(r, c) => (r + c) % 2, (r) => r % 2, (r, c) => c % 3, (r, c) => (r + c) % 3, (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2, (r, c) => ((r * c) % 2) + ((r * c) % 3), (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2];
  const dress = (mask) => {
    const g = m.map((row, r) => row.map((x, c) => (free[r][c] ? x !== (MASK[mask](r, c) === 0) : x)));
    let x = mask; const data = mask; x <<= 10; for (let i = 14; i >= 10; i -= 1) if ((x >> i) & 1) x ^= 0x537 << (i - 10);
    const f = ((data << 10) | x) ^ 0x5412;                    // level M is 00
    fmtAt.forEach((two, i) => two.forEach(([r, c]) => { g[r][c] = !!((f >> i) & 1); }));
    return g;
  };
  const cost = (g) => {
    let s = 0, dark = 0;
    for (const lines of [g, g[0].map((_, c) => g.map((r) => r[c]))]) for (const l of lines) {
      let run = 1; for (let i = 1; i <= N; i += 1) { if (i < N && l[i] === l[i - 1]) run += 1; else { if (run > 4) s += run - 2; run = 1; } }
      const t = l.map((q) => (q ? 1 : 0)).join(''); for (const p of ['10111010000', '00001011101']) for (let i = t.indexOf(p); i >= 0; i = t.indexOf(p, i + 1)) s += 40;
    }
    for (let r = 0; r < N; r += 1) for (let c = 0; c < N; c += 1) { if (g[r][c]) dark += 1; if (r && c && g[r][c] === g[r - 1][c] && g[r][c] === g[r][c - 1] && g[r][c] === g[r - 1][c - 1]) s += 3; }
    return s + Math.floor(Math.abs((dark / N / N) * 20 - 10)) * 10;
  };
  return [0, 1, 2, 3, 4, 5, 6, 7].map(dress).reduce((a, b) => (cost(b) < cost(a) ? b : a));
}
