/* Fields out of Open-Meteo's files (.om) for mdata/ifs9.py, which keeps this running and asks it line by line (31 Dec 2026).
   The Python package for these files needs processor instructions that the site's server does not have; this one is WebAssembly.

   In:  one JSON a line, { id, url, name, lo, hi }: squares lo to hi of a field.
   Out: for each, in any order: its id and how many bytes follow (two 32-bit numbers, the second negative for an error, whose words follow), then the
   values as 32-bit floats. */
import readline from 'node:readline';
import { OmDataType, OmFileReader } from '@openmeteo/file-reader';

const TAIL = 400_000;                                    // the end of a file: the list of its fields and each one's index
class Missing extends Error {}

/* The line to the store is long and thin (31 December 2026: 4.5 MB a second at best, a third of that with thirty downloads at once), and now and then a
   connection never says a word. So there are only so many at a time, and one that has gone quiet is asked again from where it stopped. */
const AT_ONCE = 12, SILENT = 4000, STALLED = 6000;
let busy = 0;
const line = [];
const turn = () => (busy < AT_ONCE ? (busy += 1, null) : new Promise((r) => { line.push(r); }));
const done = () => { const next = line.shift(); if (next) next(); else busy -= 1; };

/** Bytes from `from` to `to` of a file, or its last so many where `from` is below 0; and how long it is. */
async function ask(url, from, to = 0) {
  await turn();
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
  constructor(url, end) { this.url = url; this.end = end.bytes; this.whole = end.whole; this.at = end.whole - end.bytes.length; }
  async count() { return this.whole; }
  async getBytes(offset, size) {
    if (offset >= this.at) return this.end.subarray(offset - this.at, offset - this.at + size);
    const { bytes } = await ask(this.url, offset, offset + size - 1);
    if (bytes.length !== size) throw new Error(`${bytes.length} of ${size} bytes of ${this.url}`);
    return bytes;
  }
  async collectPrefetchTasks() { return []; }
  async close() { /* nothing is held open */ }
}

const files = new Map();
function opened(url) {
  let f = files.get(url);
  if (f) files.delete(url);
  else {
    f = ask(url, -TAIL).then(async (end) => {
      const top = await OmFileReader.create(new Far(url, end)), fields = new Map();
      for (let i = 0; i < top.numberOfChildren(); i += 1) { const c = await top.getChild(i); fields.set(c.getName(), c); }
      return fields;
    });
    f.catch(() => files.delete(url));
  }
  files.set(url, f);
  while (files.size > 160) files.delete(files.keys().next().value);
  return f;
}

async function field({ url, name, lo, hi }) {
  const c = (await opened(url)).get(name);
  if (!c) throw new Missing(`no ${name} in ${url}`);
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
