/* Fields out of Open-Meteo's files (.om) for mdata/ifs9.py, which keeps this running and asks it line by line (31 Dec 2026).
   The Python package for these files needs processor instructions that the site's server does not have; this one is WebAssembly.

   In:  one JSON a line, { id, url, name, lo, hi }: squares lo to hi of a field.
   Out: for each, in any order: its id and how many bytes follow (two 32-bit numbers, the second negative for an error, whose words follow), then the
   values as 32-bit floats. */
import readline from 'node:readline';
import { OmDataType, OmFileReader } from '@openmeteo/file-reader';

const TAIL = 400_000;                                    // the end of a file: the list of its fields and each one's index
class Missing extends Error {}

/** One request for part of a file; `heard` is called when the answer begins. */
async function once(url, range, signal, heard) {
  const r = await fetch(url, { headers: { Range: `bytes=${range}`, 'User-Agent': 'weather-maps/1.0' }, signal });
  heard();
  if (r.status === 404 || r.status === 403) throw new Missing(`no file ${url}`);
  if (r.status !== 206) throw new Error(`${r.status} for ${url}`);
  return { bytes: new Uint8Array(await r.arrayBuffer()), whole: Number(r.headers.get('content-range').split('/')[1]) };
}
/** Part of a file. The store answers within half a second, but now and then a connection to it never says a word (one in twenty, measured on
    31 December 2026): so after 2.5 s without an answer, or 12 s without the whole of it, it is asked again, and what comes first is taken. */
function ask(url, range) {
  return new Promise((resolve, reject) => {
    const stop = new AbortController();
    let begun = 0, running = 0, over = false;
    const timers = new Set();
    const end = (f, x) => { if (over) return; over = true; for (const t of timers) clearTimeout(t); f(x); stop.abort(); };
    const later = (ms) => { const t = setTimeout(() => { timers.delete(t); start(); }, ms); timers.add(t); return t; };
    const start = () => {
      if (over || begun >= 5) return;
      begun += 1; running += 1;
      const silent = later(2500), slow = later(12_000);
      const drop = (t) => { clearTimeout(t); timers.delete(t); };
      once(url, range, AbortSignal.any([stop.signal, AbortSignal.timeout(40_000)]), () => drop(silent)).then((x) => end(resolve, x), (e) => {
        running -= 1; drop(silent); drop(slow);
        if (e instanceof Missing || (begun >= 5 && !running)) end(reject, e);
        else if (begun < 5) later(400 * begun);
      });
    };
    start();
  });
}

/** A file far away, whose end is kept. */
class Far {
  constructor(url, end) { this.url = url; this.end = end.bytes; this.whole = end.whole; this.at = end.whole - end.bytes.length; }
  async count() { return this.whole; }
  async getBytes(offset, size) {
    if (offset >= this.at) return this.end.subarray(offset - this.at, offset - this.at + size);
    const { bytes } = await ask(this.url, `${offset}-${offset + size - 1}`);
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
    f = ask(url, `-${TAIL}`).then(async (end) => {
      const top = await OmFileReader.create(new Far(url, end)), fields = new Map();
      for (let i = 0; i < top.numberOfChildren(); i += 1) { const c = await top.getChild(i); fields.set(c.getName(), c); }
      return fields;
    });
    f.catch(() => files.delete(url));
  }
  files.set(url, f);
  while (files.size > 40) files.delete(files.keys().next().value);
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
