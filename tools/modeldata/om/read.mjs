/* Fields out of Open-Meteo's files (.om) for mdata/ifs9.py, which keeps this running and asks it line by line (31 Dec 2026).
   The Python package for these files needs processor instructions that the site's server does not have; this one is WebAssembly.

   In:  one JSON a line, { id, url, name, lo, hi, ahead }: squares lo to hi of a field; `ahead`, that nobody is waiting for it.
   Out: for each, in any order: its id and how many bytes follow (two 32-bit numbers, the second negative for an error, whose words follow), then the
   values as 32-bit floats. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { OmDataType, OmFileReader } from '@openmeteo/file-reader';

const TAIL = 16_384;                                     // the end of a file, where the list of its fields is (7 kB for 48 of them)
class Missing extends Error {}

/* The line to the store is long (31 December 2026): a connection to it carries about 0.2 MB a second, all of them together 5 or 6, and now and then one never
   says a word. So what is needed of an hour, 1 to 5 MB, comes in pieces side by side, the hour asked for first before the others (someone is looking at
   it), and a piece that has gone quiet is asked again from where it stopped. That is all the server's line can carry (50 megabits a second), and every
   other model comes over it as well: what is made before anyone asks for it takes a third of the places. */
const AT_ONCE = 24, AHEAD = 8, SILENT = 4000, STALLED = 6000, PIECE = 320_000;
let busy = 0;
const line = [];
function next() {
  while (line.length) {
    let k = 0;
    for (let i = 1; i < line.length; i += 1) if (line[i].rank < line[k].rank) k = i;
    if (busy >= (line[k].rank >= 1e9 ? AHEAD : AT_ONCE)) return;
    busy += 1;
    line.splice(k, 1)[0].go();
  }
}
const turn = (rank) => new Promise((go) => { line.push({ rank, go }); next(); });
const done = () => { busy -= 1; next(); };

/* What has been fetched is kept for a while: the rain of an hour is wanted for its rate and for the total, the wind for its speed, its direction and
   what it feels like. The oldest go when there is more than KEEP. */
const DIR = process.env.MODELDATA_DIR ? path.join(process.env.MODELDATA_DIR, 'om_parts') : null, KEEP = 2e9;
let since = Infinity;
function tidy() {
  if (!DIR || since < 200) return;
  since = 0;
  try {
    fs.mkdirSync(DIR, { recursive: true });
    const all = fs.readdirSync(DIR).map((f) => { const s = fs.statSync(path.join(DIR, f), { throwIfNoEntry: false }); return s && { f, at: s.mtimeMs, size: s.size }; }).filter(Boolean).sort((a, b) => b.at - a.at);
    let sum = 0;
    for (const x of all) { sum += x.size; if (sum > KEEP || Date.now() - x.at > 12 * 3600e3) fs.rmSync(path.join(DIR, x.f), { force: true }); }
  } catch { /* another reader is at it */ }
}
const keptAt = (url, offset, size) => DIR && path.join(DIR, `${crypto.createHash('sha1').update(`${url} ${offset} ${size}`).digest('hex')}.part`);
function kept(file, size) {
  try { const b = fs.readFileSync(file); return b.length === size ? new Uint8Array(b.buffer, b.byteOffset, size) : null; } catch { return null; }
}
function keep(file, bytes) {
  const tmp = `${file}.${process.pid}`;
  try { tidy(); fs.writeFileSync(tmp, bytes); fs.renameSync(tmp, file); since += 1; } catch { fs.rmSync(tmp, { force: true }); }
}

/** Bytes from `from` to `to` of a file, or its last so many where `from` is below 0; and how long it is. */
async function ask(url, rank, from, to = 0) {
  await turn(rank);
  try {
    const parts = [];
    let got = 0, whole = 0, last;
    for (let tries = 0; tries < 6; tries += 1) {
      const stop = new AbortController();
      let clock = setTimeout(() => stop.abort(), SILENT);
      const before = got;
      try {
        const r = await fetch(url, { headers: { Range: from < 0 ? `bytes=${from}` : `bytes=${from + got}-${to}`, 'User-Agent': 'weather-maps/1.0' }, signal: stop.signal });
        if (r.status === 404 || r.status === 403) throw new Missing(`no file ${url}`);
        if (r.status !== 206) throw new Error(`${r.status} for ${url}`);
        const [, a, b, n] = /(\d+)-(\d+)\/(\d+)/.exec(r.headers.get('content-range')).map(Number);
        if (from < 0) { from = a; to = b; }
        whole = n;
        for (const reader = r.body.getReader(); ;) {
          clearTimeout(clock);
          clock = setTimeout(() => stop.abort(), STALLED);
          const { value, done: end } = await reader.read();
          if (end) break;
          parts.push(value);
          got += value.length;
        }
        if (got >= to - from + 1) return { bytes: new Uint8Array(Buffer.concat(parts)), whole };
        throw new Error(`${got} of ${to - from + 1} bytes of ${url}`);
      } catch (e) {
        if (e instanceof Missing) throw e;
        last = e;
        if (got > before) tries = Math.max(tries - 1, 0);          // it was getting on: that does not count as a failure
      } finally {
        clearTimeout(clock);
        stop.abort();
      }
    }
    throw last;
  } finally {
    done();
  }
}

/** A file far away, whose end is kept. */
class Far {
  constructor(url, end) { this.url = url; this.rank = 0; this.end = end.bytes; this.whole = end.whole; this.at = end.whole - end.bytes.length; }
  async count() { return this.whole; }
  async getBytes(offset, size) {
    if (offset >= this.at) return this.end.subarray(offset - this.at, offset - this.at + size);
    const file = keptAt(this.url, offset, size), had = file && kept(file, size);
    if (had) return had;
    const rank = this.rank, n = Math.max(1, Math.round(size / PIECE)), at = (i) => offset + Math.round((size * i) / n);
    const bytes = new Uint8Array(size), parts = await Promise.all(Array.from({ length: n }, (_, i) => ask(this.url, rank, at(i), at(i + 1) - 1)));
    if (parts.reduce((sum, x) => sum + x.bytes.length, 0) !== size) throw new Error(`not the ${size} bytes asked for of ${this.url}`);
    parts.forEach((x, i) => bytes.set(x.bytes, at(i) - offset));
    if (file) keep(file, bytes);
    return bytes;
  }
  async collectPrefetchTasks() { return []; }
  async close() { /* nothing is held open */ }
}

const files = new Map();
function opened(url, rank) {
  let f = files.get(url);
  if (f) files.delete(url);
  else {
    f = ask(url, rank, -TAIL).then(async (end) => {
      const far = new Far(url, end), top = await OmFileReader.create(far), fields = new Map();
      fields.far = far;
      for (let i = 0; i < top.numberOfChildren(); i += 1) { const c = await top.getChild(i); fields.set(c.getName(), c); }
      return fields;
    });
    f.catch(() => files.delete(url));
  }
  files.set(url, f);
  while (files.size > 160) files.delete(files.keys().next().value);
  return f;
}

async function field({ id, url, name, lo, hi, ahead }) {
  const rank = id + (ahead ? 1e9 : 0), fields = await opened(url, rank), c = fields.get(name);
  if (!c) throw new Missing(`no ${name} in ${url}`);
  fields.far.rank = rank;
  return c.read({ type: OmDataType.FloatArray, ranges: [{ start: 0, end: 1 }, { start: lo, end: hi }], prefetch: false, ioSizeMax: 8_388_608n, ioSizeMerge: 65_536n });
}

function answer(id, body, bad = false) {
  const head = Buffer.alloc(8);
  head.writeInt32LE(id, 0);
  head.writeInt32LE(bad ? -body.length : body.length, 4);
  process.stdout.write(Buffer.concat([head, body]));
}

let quiet = null, open = 0;
const rest = () => { clearTimeout(quiet); if (!open) quiet = setTimeout(() => process.exit(0), 120_000); };
rest();
for await (const line of readline.createInterface({ input: process.stdin })) {
  const q = JSON.parse(line);
  open += 1;
  clearTimeout(quiet);
  field(q).then((a) => answer(q.id, Buffer.from(a.buffer, a.byteOffset, a.byteLength)),
    (e) => answer(q.id, Buffer.from(`${e instanceof Missing ? 'missing' : 'failed'}: ${e.message}`), true)).finally(() => { open -= 1; rest(); });
}
process.exit(0);
