/* The chance of passing a threshold, counted over an ensemble's members (29 Dec 2026).

   One sum for both places that make it, so that both give the same numbers: the server (server/chances.js), which sends the chance alone,
   2 to 17 kB a step, and the page, for a frame that comes with every member in it (up to 5 MB a step). The members are compared in their
   encoded bytes: the threshold is turned into the first byte that is at or above it, or the last that is at or below it. */

/** A frame's 256 byte values as the numbers they stand for, from its header; 255 is no value. */
export function decodeTable(h) {
  const f = h.scale === 'sqrt' ? Math.sqrt : (v) => v;
  const fi = h.scale === 'sqrt' ? (v) => v * v : (v) => v;
  const flo = h.scale === 'sqrt' ? Math.sqrt(Math.max(h.lo, 0)) : h.lo;
  const fhi = f(h.hi);
  const t = new Float32Array(256);
  for (let q = 0; q < 255; q++) t[q] = fi(flo + (q / 254) * (fhi - flo));
  t[255] = NaN;
  return t;
}

/** A chance's own bytes: 0 to 254 for 0 to 100 %, 255 where no member has a value. */
export const CHANCE_TABLE = (() => { const t = new Float32Array(256); for (let q = 0; q < 255; q++) t[q] = (q / 254) * 100; t[255] = NaN; return t; })();

/** What each byte adds to its cell's sum: 1 for a value, 256 more for one past the threshold (at or above it, or at or below it for 'below'),
    nothing for no value. A sum's low byte is then how many members have a value and its high byte how many are past: two counts in one
    addition, for up to 255 members. */
export function countTable(table, thr, dir) {
  const add = new Uint16Array(256);
  for (let q = 0; q < 255; q++) add[q] = (dir === 'below' ? table[q] <= thr + 1e-6 : table[q] >= thr - 1e-6) ? 257 : 1;
  return add;
}

/** Adds members `from` to `to` (that one not) of `q`, n cells each, to the cells' sums (a Uint16Array). */
export function countMembers(q, n, from, to, add, sums) {
  for (let m = from; m < to; m++) {
    const o = m * n;
    for (let i = 0; i < n; i++) sums[i] += add[q[o + i]];
  }
}

/** The sums as a chance, one byte a cell (CHANCE_TABLE). */
export function chanceBytes(sums) {
  const q = new Uint8Array(sums.length);
  for (let i = 0; i < q.length; i++) { const seen = sums[i] & 255; q[i] = seen ? Math.round(((sums[i] >> 8) / seen) * 254) : 255; }
  return q;
}
