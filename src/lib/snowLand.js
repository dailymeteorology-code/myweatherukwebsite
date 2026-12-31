/* The land squares of 500 m of Snow Watch's detailed maps (31 Dec 2026): which byte of a layer a place has. The maps hold a byte for each square that is land,
   in turn from the north-west; public/geo/isles-land.bin says how many of sea, of land, of sea ... there are in turn. The same place gives the same byte as
   on the page and in /api/snow-watch/at (server/snowwatch/fine.js `squareAt`). */
import { SQ, toMap } from './snowFine.js';

let of = null, start = null, before = null;
function index(runs) {
  if (of === runs) return;
  start = new Uint32Array(runs.length + 1); before = new Uint32Array(runs.length + 1);
  runs.forEach((n, i) => { start[i + 1] = start[i] + n; before[i + 1] = before[i] + (i % 2 ? n : 0); }); of = runs;
}
function numberOf(p) { let a = 0, b = start.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (start[m] <= p) a = m; else b = m; } return a % 2 ? before[a] + p - start[a] : -1; }
/** The number of the land square a place is on, or of the nearest within 3 km; -1 without one. */
export function squareAt(runs, lat, lon) {
  index(runs); const [x, y] = toMap(lon, lat), i0 = Math.floor((x - SQ.x0) / SQ.d), j0 = Math.floor((SQ.yt - y) / SQ.d); let best = -1, far = 1e9;
  for (let r = 0; r <= 6 && best < 0; r += 1) for (let j = j0 - r; j <= j0 + r; j += 1) for (let i = i0 - r; i <= i0 + r; i += 1) {
    if (Math.max(Math.abs(i - i0), Math.abs(j - j0)) !== r || i < 0 || j < 0 || i >= SQ.nx || j >= SQ.ny) continue;
    const k = numberOf(j * SQ.nx + i), d = (i - i0) ** 2 + (j - j0) ** 2; if (k >= 0 && d < far) { best = k; far = d; }
  }
  return best;
}
/** The middle of a square, counted from the north-west with the sea in, in metres. */
squareAt.metres = (p) => [SQ.x0 + ((p % SQ.nx) + 0.5) * SQ.d, SQ.yt - (Math.floor(p / SQ.nx) + 0.5) * SQ.d];
