/* The storm's isobars at any moment (31 Dec 2026): between two hours the pressure of both is moved with the storm's centre, so that the low goes on as one and
   never stands there twice, and the lines are drawn from it anew. The hours' pressure is the storm tracker's (server/stormtracker/track.py `pressure`). */
const kept = new Map();
/** An hour's pressure, hPa on a quarter of a degree: { at: [lat, lon] of the centre, la, lo, d, nx, ny, p }; null where there is none. */
export function pressureAt(hour) {
  const ms = hour.ms, stamp = `${new Date(ms).toISOString().slice(0, 13).replace(/-/g, '')}Z`, k = `${stamp}|${hour.lines}`;
  if (!kept.has(k)) {
    const e = { v: null, on: null }; kept.set(k, e); while (kept.size > 90) kept.delete(kept.keys().next().value);
    e.on = fetch(`/api/storm-tracker/field/${stamp}.json?of=${encodeURIComponent(hour.lines)}`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status)))).then((j) => { e.v = finer(j); return e.v; }).catch(() => { setTimeout(() => kept.delete(k), 2e4); return null; });
  }
  return kept.get(k);
}
/** Twice as many values each way, on a smooth curve through those there are. */
export function finer({ la, lo, d, nx, ny, q, at }) {
  const X = nx * 2 - 1, Y = ny * 2 - 1, p = new Float32Array(X * Y), mid = (a, b, c, e) => (9 * (b + c) - a - e) / 16;
  for (let j = 0; j < ny; j += 1) for (let i = 0; i < nx; i += 1) { const v = (n) => 900 + q[j * nx + Math.max(0, Math.min(nx - 1, n))] / 10, o = 2 * j * X + 2 * i; p[o] = v(i); if (i < nx - 1) p[o + 1] = mid(v(i - 1), v(i), v(i + 1), v(i + 2)); }
  for (let j = 0; j < ny - 1; j += 1) for (let i = 0; i < X; i += 1) { const v = (n) => p[2 * Math.max(0, Math.min(ny - 1, n)) * X + i]; p[(2 * j + 1) * X + i] = mid(v(j - 1), v(j), v(j + 1), v(j + 2)); }
  return { at, la, lo, d: d / 2, nx: X, ny: Y, p };
}
const read = (f, la, lo) => { const x = Math.max(0, Math.min(f.nx - 1.001, (lo - f.lo) / f.d)), y = Math.max(0, Math.min(f.ny - 1.001, (f.la - la) / f.d)), i = x | 0, j = y | 0, s = x - i, t = y - j, o = j * f.nx + i, p = f.p; return (p[o] * (1 - s) + p[o + 1] * s) * (1 - t) + (p[o + f.nx] * (1 - s) + p[o + f.nx + 1] * s) * t; };
/** The pressure at a place `u` of the way from hour A to hour B. */
export function between(A, B, u, la, lo) {
  if (!B || u <= 0) return read(A, la, lo);
  const dy = B.at[0] - A.at[0], dx = B.at[1] - A.at[1], cy = A.at[0] + dy * u, cx = A.at[1] + dx * u, w = Math.exp(-(((la - cy) * 111) ** 2 + ((lo - cx) * 111 * Math.cos((cy * Math.PI) / 180)) ** 2) / 810000);
  return read(A, la - u * dy * w, lo - u * dx * w) * (1 - u) + read(B, la + (1 - u) * dy * w, lo + (1 - u) * dx * w) * u;
}
/** The same for a net of places, row by row: how far each is taken along is a share of its row times one of its column, so that it is worked out once for each. */
export function net(A, B, u, laOf, ny, loOf, nx) {
  const dy = B.at[0] - A.at[0], dx = B.at[1] - A.at[1], cy = A.at[0] + dy * u, cx = A.at[1] + dx * u, east = 111 * Math.cos((cy * Math.PI) / 180), R = Float64Array.from({ length: ny }, (_, j) => Math.exp(-(((laOf(j) - cy) * 111) ** 2) / 810000)), C = Float64Array.from({ length: nx }, (_, i) => Math.exp(-(((loOf(i) - cx) * east) ** 2) / 810000));
  return (la, lo, j, i) => { const w = R[j] * C[i]; return read(A, la - u * dy * w, lo - u * dx * w) * (1 - u) + read(B, la + (1 - u) * dy * w, lo + (1 - u) * dx * w) * u; };
}
/** The lines every 4 hPa on a canvas over the map m. */
export function drawIsobars(g, m, A, B, u, { alpha = 0.55, thick = 1 } = {}) {
  const { x: W, y: H } = m.getSize(), b = m.getBounds(), step = m.getZoom() < 5 ? 2 : 1, d = A.d * step, i0 = Math.max(0, Math.floor((b.getWest() - A.lo) / d) - 1), i1 = Math.min(Math.floor((A.nx - 1) / step), Math.ceil((b.getEast() - A.lo) / d) + 1), j0 = Math.max(0, Math.floor((A.la - b.getNorth()) / d) - 1), j1 = Math.min(Math.floor((A.ny - 1) / step), Math.ceil((A.la - b.getSouth()) / d) + 1), nx = i1 - i0 + 1, ny = j1 - j0 + 1;
  if (nx < 2 || ny < 2) return;
  const at = B && u > 0 ? net(A, B, u, (j) => A.la - (j0 + j) * d, ny, (i) => A.lo + (i0 + i) * d, nx) : (la, lo) => read(A, la, lo);
  const P = new Float32Array(nx * ny), X = new Float32Array(nx), Y = new Float32Array(ny);
  for (let i = 0; i < nx; i += 1) X[i] = m.latLngToContainerPoint([55, A.lo + (i0 + i) * d]).x;
  for (let j = 0; j < ny; j += 1) { const la = A.la - (j0 + j) * d; Y[j] = m.latLngToContainerPoint([la, 0]).y; for (let i = 0; i < nx; i += 1) P[j * nx + i] = at(la, A.lo + (i0 + i) * d, j, i); }
  const thin = new Path2D(), bold = new Path2D();
  for (let j = 0; j < ny - 1; j += 1) for (let i = 0; i < nx - 1; i += 1) {
    const o = j * nx + i, a = P[o], e = P[o + 1], f = P[o + nx + 1], h = P[o + nx], lo = Math.min(a, e, f, h), hi = Math.max(a, e, f, h);
    for (let v = Math.ceil(lo / 4) * 4; v <= hi; v += 4) {           // (<=: a corner exactly on the line belongs to it)
      const cut = []; const on = (p, q, x0, y0, x1, y1) => { if (p >= v !== q >= v) { const t = (v - p) / (q - p); cut.push([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t]); } };
      on(a, e, X[i], Y[j], X[i + 1], Y[j]); on(e, f, X[i + 1], Y[j], X[i + 1], Y[j + 1]); on(f, h, X[i + 1], Y[j + 1], X[i], Y[j + 1]); on(h, a, X[i], Y[j + 1], X[i], Y[j]);
      const path = v % 20 === 0 ? bold : thin; for (let k = 0; k + 1 < cut.length; k += 2) { path.moveTo(cut[k][0], cut[k][1]); path.lineTo(cut[k + 1][0], cut[k + 1][1]); }
    }
  }
  g.save(); g.beginPath(); g.rect(0, 0, W, H); g.clip(); g.strokeStyle = `rgba(255,255,255,${alpha})`; g.lineCap = 'round'; g.lineWidth = 1.2 * thick; g.stroke(thin); g.lineWidth = 2.4 * thick; g.stroke(bold); g.restore();
}
