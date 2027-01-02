/* The radar's packs (tools/modeldata/mdata/eradar.py): a picture cut into tiles, each of them packed by itself in such a way that any of them can be put one
   after another and are then one gzip file. So the pieces a page has in view go out as they lie on the disk, and every browser unpacks them by itself. */
import fs from 'node:fs';
import zlib from 'node:zlib';

/* ── the check sum of two pieces put together, from those of each (zlib's crc32_combine) ── */
const TABLE = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
export function crc32(b) {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const times = (m, v) => { let s = 0; for (let i = 0; v; v >>>= 1, i++) if (v & 1) s ^= m[i]; return s >>> 0; };
const square = (m) => m.map((v) => times(m, v));
const ZEROS = new Map();                                  // how so many zero bytes change a check sum: nearly every piece is as long as the last
function zeros(len) {
  let z = ZEROS.get(len);
  if (!z) {
    let p = Array.from({ length: 32 }, (_, i) => (i ? (1 << (i - 1)) >>> 0 : 0xedb88320));      // one zero bit
    for (let i = 0; i < 3; i++) p = square(p);                                                  // one zero byte
    z = Array.from({ length: 32 }, (_, i) => (1 << i) >>> 0);
    for (let n = len; n; n = Math.floor(n / 2)) { if (n % 2) z = z.map((v) => times(p, v)); p = square(p); }
    if (ZEROS.size > 60) ZEROS.clear();
    ZEROS.set(len, z);
  }
  return z;
}
export const joinCrc = (a, b, lenB) => (times(zeros(lenB), a) ^ b) >>> 0;

const HEAD = Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 255]), LAST = Buffer.from([3, 0]);
/** Pieces [{ data: packed, crc, size: unpacked }] as one gzip file. */
export function gzipOf(pieces) {
  let crc = 0, size = 0;
  for (const p of pieces) { crc = size ? joinCrc(crc, p.crc, p.size) : p.crc; size += p.size; }
  const foot = Buffer.alloc(8);
  foot.writeUInt32LE(crc, 0);
  foot.writeUInt32LE(size >>> 0, 4);
  return Buffer.concat([HEAD, ...pieces.map((p) => p.data), LAST, foot]);
}
export function piece(raw) {
  return { data: zlib.deflateRawSync(raw, { finishFlush: zlib.constants.Z_FULL_FLUSH }), crc: crc32(raw), size: raw.length };
}

/* ── a pack ── */
const heads = new Map();                                  // file → { at: its time, h: its head, from: where its pieces begin }
async function headOf(file, fh) {
  const at = (await fh.stat()).mtimeMs, had = heads.get(file);
  if (had?.at === at) return had;
  const a = Buffer.alloc(8);
  await fh.read(a, 0, 8, 0);
  if (a.toString('latin1', 0, 4) !== 'MWP1') throw new Error('not a pack');
  const n = a.readUInt32LE(4), b = Buffer.alloc(n);
  await fh.read(b, 0, n, 8);
  const head = { at, h: JSON.parse(b), from: 8 + n };
  if (heads.size > 800) for (const k of [...heads.keys()].slice(0, 200)) heads.delete(k);
  heads.set(file, head);
  return head;
}

/** The tiles asked for of a pack at so many km a cell, and how the rain moves, as one gzip file: unpacked a number of 4 bytes (how long the words about it
    are), those words { t, src, km, nx, ny, tile, tiles: [which follow, the dry ones left out], flow: [nx, ny] or null }, the motion (two bytes a square) and
    the tiles, one after another. Null when it has no such detail. */
export async function tilesOf(file, km, want, withFlow) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const { h, from } = await headOf(file, fh), L = h.levels.find((x) => x.km === km);
    if (!L) return null;
    const list = want.filter((k) => Number.isInteger(k) && k >= 0 && k < L.nx * L.ny && L.tiles[k]), flow = withFlow && h.flow?.nx > 1 ? h.flow : null;
    const read = async ([at, len, crc], size) => { const data = Buffer.alloc(len); await fh.read(data, 0, len, from + at); return { data, crc, size }; };
    const about = Buffer.from(JSON.stringify({ t: h.t, from: h.from, src: h.src, km, nx: L.nx, ny: L.ny, tile: h.tile, tiles: list, flow: flow ? [flow.nx, flow.ny] : null }));
    const first = Buffer.alloc(4);
    first.writeUInt32LE(about.length, 0);
    const pieces = [piece(Buffer.concat([first, about]))];
    if (flow) pieces.push(await read(flow.at, 2 * flow.nx * flow.ny));
    for (const k of list) pieces.push(await read(L.tiles[k], h.tile * h.tile));
    return gzipOf(pieces);
  } finally {
    await fh.close();
  }
}

/** The one square of a pack that a place lies in (column, row at so many km a cell): its byte, or null. */
export async function cellOf(file, km, x, y) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const { h, from } = await headOf(file, fh), L = h.levels.find((v) => v.km === km), T = h.tile;
    const i = Math.floor(x / T), j = Math.floor(y / T);
    if (!L || i < 0 || j < 0 || i >= L.nx || j >= L.ny) return null;
    const ref = L.tiles[j * L.nx + i];
    if (!ref) return 0;
    const b = Buffer.alloc(ref[1]);
    await fh.read(b, 0, ref[1], from + ref[0]);
    const raw = zlib.inflateRawSync(b, { finishFlush: zlib.constants.Z_SYNC_FLUSH });
    return raw[(y - j * T) * T + (x - i * T)];
  } finally {
    await fh.close();
  }
}
