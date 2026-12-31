/* Which way the rain goes from one picture to the next (31 Dec 2026, the user: "make it so the forecast on the livestream moves smoothly like in my motion
   graphics"). Between two of them the stream moves the rain itself along its way instead of fading one picture into the other. The way is found from the two
   alone: on cells of 8 km, first the one shift that fits the whole of them best, then for every 40 km the shift round it that fits what is near; where there is
   little rain to go by, what the places round it say. Plain functions with nothing of the page in them (server/livestream.test.js). */
export const CELL = 8000, STEP = 5;
const tables = new Map();
/** What a picture's bytes stand for, as the square root of the rate in mm an hour (none: 0). */
export function rootOf(head) {
  const k = `${head.lo}|${head.hi}|${head.scale}`;
  if (!tables.has(k)) { const t = new Float32Array(256), r = head.scale === 'sqrt', a = r ? Math.sqrt(Math.max(0, head.lo)) : head.lo, b = r ? Math.sqrt(head.hi) : head.hi; for (let i = 0; i < 255; i += 1) { const v = a + (i / 254) * (b - a); t[i] = r ? v : Math.sqrt(Math.max(0, v)); } tables.set(k, t); }
  return tables.get(k);
}
const small = new WeakMap();
function coarse(crop, box) {
  const had = small.get(crop); if (had && had.box === box.key) return had.v;
  const { head } = crop, q = crop.q, t = rootOf(head), v = new Float32Array(box.nx * box.ny), n = Math.max(2, Math.min(4, Math.round(CELL / head.dx)));
  for (let j = 0; j < box.ny; j += 1) for (let i = 0; i < box.nx; i += 1) {
    let s = 0;
    for (let b = 0; b < n; b += 1) { const r = Math.round((head.y0 - (box.y0 - (j + (b + 0.5) / n) * CELL)) / head.dx); if (r < 0 || r >= head.ny) continue; for (let a = 0; a < n; a += 1) { const c = Math.round((box.x0 + (i + (a + 0.5) / n) * CELL - head.x0) / head.dx); if (c >= 0 && c < head.nx) s += t[q[r * head.nx + c]]; } }
    v[j * box.nx + i] = Math.min(4, s / (n * n));
  }
  small.set(crop, { box: box.key, v }); return v;
}
/** The way between two pictures `hours` apart, found a piece at a time so that nothing waits for it: run it to its end. It gives { x0, y0, nx, ny, step, d }:
    every `step` metres from x0 east and from y0 south how far it goes, [km east, km north] one place after the other. */
export function* wayBetween(A, B, hours) {
  const H = A.head, box = { x0: H.x0, y0: H.y0, nx: Math.ceil((H.nx * H.dx) / CELL), ny: Math.ceil((H.ny * H.dx) / CELL) }, { nx, ny } = box; box.key = `${box.x0}|${box.y0}|${nx}|${ny}`;
  const a = coarse(A, box); yield; const b = coarse(B, box); yield;
  /* the one shift for all of it: up to 130 km an hour */
  const R = Math.min(Math.floor(Math.min(nx, ny) / 4), Math.ceil((hours * 130) / 8) + 1); let least = Infinity, gi = 0, gj = 0;
  for (let dj = -R; dj <= R; dj += 1) {
    for (let di = -R; di <= R; di += 1) { if (di * di + dj * dj > R * R) continue; let s = 0; for (let j = R; j < ny - R; j += 2) for (let i = R; i < nx - R; i += 2) s += Math.abs(a[j * nx + i] - b[(j + dj) * nx + i + di]); s *= 1 + 0.004 * Math.hypot(di, dj); if (s < least) { least = s; gi = di; gj = dj; } }
    yield;
  }
  const mx = Math.ceil(nx / STEP) + 1, my = Math.ceil(ny / STEP) + 1, raw = new Float32Array(mx * my * 3), S = Math.min(8, Math.ceil((hours * 60) / 8) + 1), W = 7, side = 2 * S + 1, fit = new Float32Array(side * side);
  for (let m = 0; m < my; m += 1) {
    for (let n = 0; n < mx; n += 1) {
      const ci = n * STEP, cj = m * STEP; let e = 0;
      for (let v = -W; v <= W; v += 2) for (let u = -W; u <= W; u += 2) { const i = ci + u, j = cj + v; if (i < 0 || j < 0 || i >= nx || j >= ny) continue; e += a[j * nx + i]; const p = i + gi, r = j + gj; if (p >= 0 && r >= 0 && p < nx && r < ny) e += b[r * nx + p]; }
      if (e < 1) continue;
      let best = Infinity, at = 0;
      for (let dj = -S; dj <= S; dj += 1) for (let di = -S; di <= S; di += 1) {
        let s = 0;
        for (let v = -W; v <= W; v += 2) for (let u = -W; u <= W; u += 2) { const i = ci + u, j = cj + v; if (i < 0 || j < 0 || i >= nx || j >= ny) continue; const p = i + gi + di, r = j + gj + dj; s += Math.abs(a[j * nx + i] - (p < 0 || r < 0 || p >= nx || r >= ny ? 0 : b[r * nx + p])); }
        s = s / e + 0.0025 * (di * di + dj * dj); const k = (dj + S) * side + di + S; fit[k] = s; if (s < best) { best = s; at = k; }
      }
      /* between the cells, where the fit is best on the curve through it and its neighbours */
      const di = (at % side) - S, dj = Math.floor(at / side) - S, bend = (l, c, r) => { const q = l - 2 * c + r; return q > 1e-6 ? Math.max(-0.5, Math.min(0.5, (0.5 * (l - r)) / q)) : 0; };
      const fx = Math.abs(di) < S ? bend(fit[at - 1], best, fit[at + 1]) : 0, fy = Math.abs(dj) < S ? bend(fit[at - side], best, fit[at + side]) : 0, k = (m * mx + n) * 3;
      raw[k] = gi + di + fx; raw[k + 1] = gj + dj + fy; raw[k + 2] = Math.min(1, e / 25) * Math.max(0.02, 1 - best);
    }
    yield;
  }
  const d = new Float32Array(mx * my * 2), C = 0.12, far = 5, w = [...Array(2 * far + 1)].map((_, i) => Math.exp(-((i - far) ** 2) / (2 * 1.8 ** 2)));
  for (let m = 0; m < my; m += 1) for (let n = 0; n < mx; n += 1) {
    let x = gi * C, y = gj * C, s = C;
    for (let v = -far; v <= far; v += 1) { const r = m + v; if (r < 0 || r >= my) continue; for (let u = -far; u <= far; u += 1) { const c = n + u; if (c < 0 || c >= mx) continue; const k = (r * mx + c) * 3, g = raw[k + 2] * w[v + far] * w[u + far]; x += g * raw[k]; y += g * raw[k + 1]; s += g; } }
    const k = (m * mx + n) * 2; d[k] = ((x / s) * CELL) / 1000; d[k + 1] = (-(y / s) * CELL) / 1000;
  }
  return { x0: box.x0 + CELL / 2, y0: box.y0 - CELL / 2, nx: mx, ny: my, step: STEP * CELL, d };
}
/** Run to its end at once. */
export function wayNow(A, B, hours) { const g = wayBetween(A, B, hours); for (;;) { const r = g.next(); if (r.done) return r.value; } }

/* ── found ahead of its being needed, a few milliseconds at a time ── */
const found = new WeakMap(), line = []; let running = false;
/** The way between two pictures, or null while it is not known yet (it is then found before the others). */
export function way(A, B, hours) {
  let m = found.get(A); if (!m) found.set(A, m = new WeakMap());
  const had = m.get(B); if (had) { if (!had.way && line[0] !== had) { const i = line.indexOf(had); if (i > 0) { line.splice(i, 1); line.unshift(had); } } return had.way; }
  const job = { gen: wayBetween(A, B, hours), way: null }; m.set(B, job); line.push(job); if (!running) { running = true; setTimeout(work, 0); }
  return null;
}
function work() {
  const t = performance.now();
  while (line.length && performance.now() - t < 5) { const job = line[0]; try { const r = job.gen.next(); if (!r.done) continue; job.way = r.value; } catch { job.way = null; } line.splice(line.indexOf(job), 1); }
  if (line.length) setTimeout(work, 11); else running = false;
}
