/* The snow lying on the ground, hour by hour (31 Dec 2026, the user: "I should also be able to see live snow accumulations"): a model's own depth of lying
   snow on 2 km squares, a picture for each hour of the next seventeen, so that what a low coming in tomorrow brings is there tonight. Asked for while
   something shows it. It is the newest run of DWD's ICON, as the storm's track is: MWUK SHORT's runs end after twelve hours but for one in three, and the
   one that reached far enough was four hours older and had 2 cm for Luton where ICON and ECMWF had 6 (the user: "shows like 2cm for Luton while it is like
   5-7cm"). MWUK SHORT stands in when ICON has not come for twelve hours. */
import { AHEAD, pickRun } from './air';
import { useSyncExternalStore } from 'react';
import { decodeTable } from '@/lib/chance';
import { colourAt, loadFrame, runTag, scaleFor } from '@/lib/modelViewer';
import { toMap } from '@/lib/snowFine';
import { nowMs, onNews } from './clock';

const MODELS = [['icon', 'DWD ICON'], ['mix', 'MWUK SHORT']], VAR = 'snow_depth', HOUR = 36e5; export const GRID = { x0: -1158000, yt: 902000, d: 2000, nx: 1042, ny: 970 };
let snap = { run: null, frames: [] }, timer = null, busy = false; const subs = new Set();
const json = (u) => fetch(u, { cache: 'no-store', signal: AbortSignal.timeout(25e3) }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))));
async function look() {
  clearTimeout(timer); timer = null; if (busy || !subs.size) return; busy = true; let wait = 4 * 60e3;
  try {
    const cat = await json('/api/modeldata/catalog'), of = (id) => pickRun((Array.isArray(cat.models) ? cat.models.find((x) => x.id === id) : cat.models?.[id])?.runs || [], nowMs());
    const [MODEL, name] = MODELS.find(([id]) => { const r = of(id); return r && nowMs() - Date.parse(r.run) < 12 * HOUR; }) || MODELS[1], run = of(MODEL);
    if (run && MODEL + run.run !== snap.key) {
      const tag = runTag(run.run), ms = Date.parse(run.run), first = Math.max(0, Math.floor((nowMs() - ms) / HOUR)), st = await json(`/api/modeldata/frames/${MODEL}/${tag}/${VAR}/status?first=${first}`).catch(() => null);
      const steps = run.steps.filter((s) => s >= first - 1 && s <= first + 1 + AHEAD);
      if (st && steps.length && steps.every((s) => st.done?.includes(s) || st.missing?.includes(s))) {
        const got = []; for (const s of steps) { if (!st.done.includes(s)) continue; const f = await loadFrame(MODEL, tag, VAR, s); got.push({ ms: ms + s * HOUR, q: f.q, t: f.table || decodeTable(f.head) }); }
        if (got.length) { snap = { key: MODEL + run.run, name, run: run.run, frames: got }; subs.forEach((f) => f()); }
      } else wait = snap.frames.length ? 30e3 : 6e3;           // being made: looked at again
    }
  } catch { wait = 20e3; }
  busy = false; if (subs.size) timer = setTimeout(look, wait);
}
onNews('snow', () => { if (subs.size) look(); });
const nothing = { run: null, frames: [] };
const join = (f) => { subs.add(f); if (!timer && !busy) look(); return () => { subs.delete(f); if (!subs.size) { clearTimeout(timer); timer = null; } }; }, apart = () => () => {}, now = () => snap, none = () => nothing;
export const useSnow = (on = true) => useSyncExternalStore(on ? join : apart, on ? now : none);
/** The hour nearest to a moment. */
export const snowFrame = (s, ms) => s.frames.reduce((b, f) => (!b || Math.abs(f.ms - ms) < Math.abs(b.ms - ms) ? f : b), null);
/** The two hours a moment lies between: { ms, a, b, u }; before the first and after the last, that one. */
export function snowMix(s, ms) {
  const l = s.frames; if (!l.length) return null; let i = l.length - 1; while (i > 0 && l[i].ms > ms) i -= 1; const a = l[i], b = l[i + 1];
  return b && ms > a.ms ? { ms, a, b, u: (ms - a.ms) / (b.ms - a.ms) } : { ms: a.ms, a, b: null, u: 0 };
}
/** How deep it lies at a place, cm, in an hour or between two; null outside the squares. */
export function snowAt(f, lat, lon) {
  const n = f ? squareAt(lat, lon) : -1, one = (x) => { const v = n < 0 ? NaN : x.t[x.q[n]]; return Number.isFinite(v) ? v : null; }; if (!f?.a) return f ? one(f) : null;
  const a = one(f.a), b = f.b ? one(f.b) : null; return a == null || b == null ? a : a + (b - a) * f.u;
}
/** The square a place is in; -1 outside them. */
export function squareAt(lat, lon) { const [x, y] = toMap(lon, lat), i = Math.floor((x - GRID.x0) / GRID.d), j = Math.floor((GRID.yt - y) / GRID.d); return i < 0 || j < 0 || i >= GRID.nx || j >= GRID.ny ? -1 : j * GRID.nx + i; }

/* ── its picture: on the map's own projection, softened between the squares ── */
export const BOX = [[49.6, -10.9], [61, 2.3]]; const merc = (la) => Math.log(Math.tan(Math.PI / 4 + (la * Math.PI) / 360)), TOP = merc(BOX[1][0]), LOW = merc(BOX[0][0]), N = 10, where = new Map();
function places(W, H) {                                        // which square each tenth pixel is on; those between are on the straight line
  if (where.has(W)) return where.get(W); const nx = Math.ceil(W / N) + 2, ny = Math.ceil(H / N) + 2, a = new Float32Array(nx * ny * 2);
  for (let j = 0; j < ny; j += 1) { const lat = (2 * Math.atan(Math.exp(TOP - ((j * N) / H) * (TOP - LOW))) - Math.PI / 2) * (180 / Math.PI); for (let i = 0; i < nx; i += 1) { const [x, y] = toMap(BOX[0][1] + ((i * N) / W) * (BOX[1][1] - BOX[0][1]), lat); a[(j * nx + i) * 2] = (x - GRID.x0) / GRID.d - 0.5; a[(j * nx + i) * 2 + 1] = (GRID.yt - y) / GRID.d - 0.5; } }
  where.set(W, { a, nx }); return where.get(W);
}
export const KEY = [1, 3, 6, 12, 25, 50].map((v) => ({ v, c: colourAt({ ...scaleFor('snow_depth'), floor: null }, v) }));
/** The 2 km squares q (a byte each, 255 none; t: what the bytes stand for, themselves without it) painted W pixels wide in the colours of col(value). */
export function* gridRows(cv, W, q, col, t = null) {
  const H = Math.round((W * (TOP - LOW)) / (((BOX[1][1] - BOX[0][1]) * Math.PI) / 180)); if (cv.width !== W) { cv.width = W; cv.height = H; }
  const g = cv.getContext('2d'), im = g.createImageData(W, H), o = im.data, { a, nx } = places(W, H);
  for (let y = 0; y < H; y += 1) {
    if (y % 24 === 23) yield;
    const j = Math.floor(y / N), v = (y % N) / N;
    for (let x = 0; x < W; x += 1) {
      const i = Math.floor(x / N), u = (x % N) / N, k = (j * nx + i) * 2, l = k + nx * 2, e = 1 - u, h = 1 - v, gx = (a[k] * e + a[k + 2] * u) * h + (a[l] * e + a[l + 2] * u) * v, gy = (a[k + 1] * e + a[k + 3] * u) * h + (a[l + 1] * e + a[l + 3] * u) * v, c = Math.floor(gx), r = Math.floor(gy);
      if (c < 0 || r < 0 || c >= GRID.nx - 1 || r >= GRID.ny - 1) continue;
      const n = r * GRID.nx + c, A = q[n], B = q[n + 1], C = q[n + GRID.nx], D = q[n + GRID.nx + 1]; if (!(A | B | C | D) || (A === 255 && B === 255 && C === 255 && D === 255)) continue;
      const p = gx - c, s = gy - r, z = (b) => (b === 255 ? 0 : t ? t[b] : b), rgb = col((z(A) * (1 - p) + z(B) * p) * (1 - s) + (z(C) * (1 - p) + z(D) * p) * s); if (!rgb) continue;
      const m = (y * W + x) * 4; o[m] = rgb[0]; o[m + 1] = rgb[1]; o[m + 2] = rgb[2]; o[m + 3] = rgb[3] ?? 230;
    }
  }
  g.putImageData(im, 0, 0);
}
/** All of it at once. */
export function paintGrid(...a) { const g = gridRows(...a); while (!g.next().done); }
export function paintSnow(cv, f) {
  const sc = scaleFor('snow_depth'), had = new Map(), col = (v) => { const k = Math.round(v * 10); if (!had.has(k)) had.set(k, colourAt(sc, v)); return had.get(k); };
  paintGrid(cv, 1000, f.q, col, f.t);
}
