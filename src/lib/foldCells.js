/* A picture's cells kept folded up (28 Dec 2026). The radar's pictures are 2 to 4 million cells each, a byte a cell, nearly all of them dry,
   and with one for every five minutes there are up to 145 of them in a page: 580 MB. So a picture is kept as the runs of equal cells along
   its rows, a few per cent of that, and written out in full when it is drawn; the last few written out stay so. */
const WHOLE = 5, whole = new Map();
let lastOf = null, lastCells = null;

/** `f` ({ q: nx * ny bytes, row by row }) with its cells folded up: `q` writes them out when it is read (read it once, not for every cell),
    and `cellAt(i, j)` reads one cell without that. One so broken up that little would be saved stays as it is, with no `cellAt`. */
export function foldCells(f, nx, ny) {
  const { q } = f, rows = new Uint32Array(ny + 1);
  let runs = new Uint32Array(1 << 16), n = 0;
  for (let j = 0, p = 0; j < ny; j++) {
    rows[j] = n;
    for (const end = p + nx; p < end;) {
      const v = q[p], from = p;
      do p++; while (p < end && q[p] === v);
      if (n === runs.length) { const more = new Uint32Array(n * 2); more.set(runs); runs = more; }
      runs[n++] = (v << 16) | (p - from);
    }
  }
  rows[ny] = n;
  if (n * 8 > q.length) return f;
  runs = runs.slice(0, n);
  const cells = () => {
    if (lastOf === f) return lastCells;
    let out = whole.get(f);
    if (out) whole.delete(f);                                 // (to the end again: the oldest used goes first)
    else {
      out = new Uint8Array(nx * ny);
      for (let i = 0, p = 0; i < n; i++) {
        const v = runs[i] >>> 16, end = p + (runs[i] & 0xffff);
        if (v && end - p > 16) { out.fill(v, p, end); p = end; } else if (v) while (p < end) out[p++] = v; else p = end;
      }
    }
    whole.set(f, out);
    if (whole.size > WHOLE) whole.delete(whole.keys().next().value);
    lastOf = f; lastCells = out;
    return out;
  };
  Object.defineProperty(f, 'q', { enumerable: true, configurable: true, get: cells });
  f.cellAt = (i, j) => { for (let k = rows[j], x = 0; k < rows[j + 1]; k++) { x += runs[k] & 0xffff; if (i < x) return runs[k] >>> 16; } return 255; };
  return f;
}
