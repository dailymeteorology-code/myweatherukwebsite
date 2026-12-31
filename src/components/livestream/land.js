/* The arithmetic of the map's ground (tiles.js): which of its pieces are seen, and the colours it is given. */
export const SIDE = 256;
/* what the styles' filters of these names do, as the matrices of the standard */
export const TONES = {
  sepia: (a) => { const t = 1 - a; return [0.393 + 0.607 * t, 0.769 - 0.769 * t, 0.189 - 0.189 * t, 0.349 - 0.349 * t, 0.686 + 0.314 * t, 0.168 - 0.168 * t, 0.272 - 0.272 * t, 0.534 - 0.534 * t, 0.131 + 0.869 * t]; },
  hue: (deg) => { const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180); return [0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928, 0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.14, 0.072 - c * 0.072 - s * 0.283, 0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072]; },
  full: (s) => [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s, 0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s, 0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s],
};

/** The tiles a view of the map has on it, the middle ones first: [x, y] at the zoom `tz`; `x0`, `y0` the view's corner at the zoom `z`, in points. */
export function tilesOf(x0, y0, w, h, z, tz) {
  const k = SIDE * 2 ** (z - tz), n = 2 ** tz, out = [], cx = (x0 + w / 2) / k - 0.5, cy = (y0 + h / 2) / k - 0.5;
  for (let y = Math.max(0, Math.floor(y0 / k)); y <= Math.min(n - 1, Math.floor((y0 + h - 0.01) / k)); y += 1) for (let x = Math.floor(x0 / k); x <= Math.floor((x0 + w - 0.01) / k); x += 1) out.push([x, y]);
  return out.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
}
