/* The next hours at one place from a TCM Hyper-Short run, for the card that opens when somebody taps the map
   (src/components/tcm/hyperView.jsx): GET /api/nova/hyper/runs/:id/point (server/tcmNova.js).

   Rain and how much of it is snow come from the run's reels (tools/tcm-nova/nova/hyper/reel.py: a byte a cell on a log
   scale), the chances from their own fields. A run made before Hyper-Short 3 has no reels; its rain is read from `precip`.
   Reading a place means one cell of about 150 files, so the files of the run asked for last stay in memory for ten minutes. */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { toBNG } from './novaPoint.js';

const inflate = promisify(zlib.inflate);
const TOP = Math.log1p(1600);                            // 160 mm/h is byte 255 (reel.py has the same)
const RATE = Float32Array.from({ length: 256 }, (_, c) => Math.expm1((c / 255) * TOP) / 10);
const f16 = (u) => {
  const s = u & 0x8000 ? -1 : 1, e = (u >> 10) & 31, f = u & 1023;
  return e === 0 ? s * 2 ** -14 * (f / 1024) : e === 31 ? NaN : s * 2 ** (e - 15) * (1 + f / 1024);
};

let kept = { key: '', files: new Map(), timer: null };
function read(dir, key, lead, name) {
  if (kept.key !== key) { clearTimeout(kept.timer); kept = { key, files: new Map(), timer: null }; }
  const { files } = kept, k = `${lead}|${name}`;
  if (!files.has(k)) files.set(k, fs.promises.readFile(path.join(dir, 'frames', String(lead), `${name}.bin`)).then((b) => inflate(b)).catch(() => null));
  clearTimeout(kept.timer);
  kept.timer = setTimeout(() => { kept = { key: '', files: new Map(), timer: null }; }, 10 * 60e3);
  kept.timer.unref?.();
  return files.get(k);
}

/** The cell a place is in, as { i, j } (fractions of cells, row 0 = south), or null off the map. */
export function cellAt(g, lat, lon) {
  const [x, y] = toBNG(lat, lon), i = (x - g.x0) / g.dx_m - 0.5, j = (y - g.y0) / g.dx_m - 0.5;
  return i < 0 || j < 0 || i > g.nx - 1 || j > g.ny - 1 ? null : { i, j };
}

/** { run, t: [ms], rain: [mm/h], snow: [0-1], p_rain: [0-1], p_thunder: [0-1] } for every frame, or null off the map. */
export async function placeOf(dir, m, lat, lon) {
  const g = m.grid, c = cellAt(g, lat, lon);
  if (!c) return null;
  const key = `${m.run_id}|${m.published_utc}`, n = g.nx * g.ny;
  const i = Math.min(g.nx - 2, Math.floor(c.i)), j = Math.min(g.ny - 2, Math.floor(c.j)), u = c.i - i, v = c.j - j;
  const four = (at) => (1 - v) * ((1 - u) * at(j * g.nx + i) + u * at(j * g.nx + i + 1)) + v * ((1 - u) * at((j + 1) * g.nx + i) + u * at((j + 1) * g.nx + i + 1));
  const round = (x, k) => (Number.isFinite(x) ? Math.round(x * k) / k : null);
  const chance = async (f, name) => {
    if (!m.fields[name]) return null;
    const b = await read(dir, key, f.lead_min, name);
    return b ? round(Math.min(1, Math.max(0, four((k) => f16(b.readUInt16LE(k * 2))))), 1000) : null;
  };
  const rows = await Promise.all(m.frames.filter((f) => f.valid).map(async (f) => {
    const [r, a, b] = await Promise.all([read(dir, key, f.lead_min, m.reel ? 'reel' : 'precip'), chance(f, 'p_rain'), chance(f, 'p_thunder')]);
    if (!r) return null;
    /* between cells on the log scale, as the map draws it */
    const rain = m.reel ? Math.expm1((four((k) => r[k]) / 255) * TOP) / 10 : four((k) => Math.max(0, f16(r.readUInt16LE(k * 2)) || 0));
    const near = [j * g.nx + i, j * g.nx + i + 1, (j + 1) * g.nx + i, (j + 1) * g.nx + i + 1];
    const wet = m.reel ? near.map((k) => RATE[r[k]]) : [], all = wet.reduce((s, x) => s + x, 0);
    const snow = all > 0 ? near.reduce((s, k, q) => s + wet[q] * (r[n + k] / 255), 0) / all : 0;
    return { t: Date.parse(f.valid), rain: round(rain < 0.03 ? 0 : rain, 100), snow: round(snow, 100), a, b };
  }));
  const ok = rows.filter(Boolean).sort((x, y) => x.t - y.t);
  if (!ok.length) return null;
  return { run: m.run_id, t: ok.map((x) => x.t), rain: ok.map((x) => x.rain), snow: ok.map((x) => x.snow), p_rain: ok.map((x) => x.a), p_thunder: ok.map((x) => x.b) };
}
