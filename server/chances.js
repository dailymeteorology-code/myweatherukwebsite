/* The Chances view's maps, made here (29 Dec 2026): the share of an ensemble's members past a threshold, at one step. The page used to
   fetch every member and count for itself: up to 5 MB a step and over 300 MB a run, for a phone too. The chance alone is 2 to 17 kB.

     GET /api/modeldata/frames/<ensemble>/<run>/<field>/<step>?thr=50&dir=above          (server/modelData.js; dir: above or below)

   The same kind of file as any frame, gzipped: a length, the header (the members' own, with prob: true, thr and dir), then one byte a
   cell, round(share x 254), and 255 where no member has a value. "Above" counts values at or above the threshold, "below" those at or
   below it. The sum is src/lib/chance.js, the page's own. Without thr and dir the address gives the members, as before.

   A map takes less than a tenth of a second, most of it reading and unpacking the members: they are made two at a time, a map that several visitors ask
   for is made once, and one whose visitors have all gone on (the slider moved) is not made at all. */
import fs from 'fs';
import zlib from 'zlib';
import { promisify } from 'util';
import { chanceBytes, countMembers, countTable, decodeTable } from '../src/lib/chance.js';

const gunzip = promisify(zlib.gunzip);
const gzip = promisify(zlib.gzip);
const THR_RE = /^-?\d{1,6}(\.\d{1,4})?$/;
const SLICE = 10;                                   // members counted before the site's other visitors have a turn (some 4 ms)
export const BIG = { chunkSize: 1 << 20 };          // unpacks megabytes in pieces of one, not of 16 kB: 33 ms a file instead of 50

/** The question in an address: { thr, dir }, null when it asks none, false when it is not one that can be answered. */
export function chanceAsked(query) {
  const { thr, dir } = query || {};
  if (thr === undefined && dir === undefined) return null;
  if (typeof thr !== 'string' || !THR_RE.test(thr) || (dir !== 'above' && dir !== 'below')) return false;
  return { thr: Number(thr), dir };
}

/** The chance's file, from the members' own. */
export async function chanceMap(file, { thr, dir }) {
  const raw = await gunzip(await fs.promises.readFile(file), BIG);
  const hn = raw.readUInt32LE(0), head = JSON.parse(raw.toString('utf8', 4, 4 + hn));
  const n = head.nx * head.ny, members = head.members || 1, q = raw.subarray(4 + hn, 4 + hn + n * members);
  if (!(n > 0) || members > 255 || q.length !== n * members) throw new Error('the members’ file is not whole');
  const add = countTable(decodeTable(head), thr, dir), sums = new Uint16Array(n);
  for (let m = 0; m < members; m += SLICE) {
    countMembers(q, n, m, Math.min(members, m + SLICE), add, sums);
    await new Promise((r) => { setImmediate(r); });
  }
  const hb = Buffer.from(JSON.stringify({ ...head, prob: true, thr, dir })), len = Buffer.alloc(4);
  len.writeUInt32LE(hb.length);
  return gzip(Buffer.concat([len, hb, chanceBytes(sums)]));
}

/** Answers with a chance: from memory (`kept`), or made now and kept there beside its members' file, so that it is forgotten with it.
    404 while the step's members are not there, 503 when too many are waiting. */
export async function answerChance(res, file, ask, { kept, keep, make, send }) {
  const key = `${file}?${ask.thr}${ask.dir}`, had = kept(key);
  if (had) return send(had);
  try {
    await fs.promises.access(file);
    const made = await make(file, key, ask, () => res.destroyed);
    if (!made) return res.end();
    keep(key, made);
    return send(made);
  } catch (e) { return res.status(e.code === 'ENOENT' ? 404 : e.busy ? 503 : 500).end(); }
}

/** A maker of chance maps, `lanes` at a time and at most `most` waiting. Its answer: (file, key, ask, gone) => the file's bytes; null when
    everyone who asked for it had gone (`gone()` says so) before its turn came. Too many waiting: it throws an error with `busy` set. */
export function chanceMaker({ lanes = 2, most = 400 } = {}) {
  const making = new Map(), line = [];
  let busy = 0;
  const next = () => {
    while (busy < lanes && line.length) {
      const job = line.shift();
      if (job.gone.every((g) => g())) { making.delete(job.key); job.done(null); continue; }
      busy += 1;
      chanceMap(job.file, job.ask).then(job.done, job.fail).finally(() => { busy -= 1; making.delete(job.key); next(); });
    }
  };
  return (file, key, ask, gone = () => false) => {
    const same = making.get(key);
    if (same) { same.gone.push(gone); return same.made; }
    if (line.length >= most) return Promise.reject(Object.assign(new Error('too many maps are waiting'), { busy: true }));
    const job = { file, key, ask, gone: [gone] };
    job.made = new Promise((done, fail) => { job.done = done; job.fail = fail; });
    making.set(key, job);
    line.push(job);
    next();
    return job.made;
  };
}
