/* The ways of the rain (motion.js) that the map asks for, found ahead of their being needed, one after the other: by the helper beside the page, or where there
   is none here, a few milliseconds at a time. */
import { wayBetween } from './motion';
import { beside, inTurns } from './side';

const found = new WeakMap(), line = []; let running = false;
/** The way between two pictures, or null while it is not known yet (it is then found before the others). */
export function way(A, B, hours) {
  let m = found.get(A); if (!m) found.set(A, m = new WeakMap());
  const had = m.get(B); if (had) { if (!had.way && !had.over) { const i = line.indexOf(had); if (i > 0) { line.splice(i, 1); line.unshift(had); } } return had.way; }
  const job = { A, B, hours, way: null, over: false }; m.set(B, job); line.push(job); if (!running) { running = true; work(); }
  return null;
}
async function work() {
  while (line.length) {
    const job = line.shift(), { A, B, hours } = job; let v = null;
    try { v = await beside('way', { A: { head: A.head, q: A.q }, B: { head: B.head, q: B.q }, hours }); } catch { v = null; }
    if (!v) try { v = await inTurns(wayBetween(A, B, hours)); } catch { v = null; }
    job.way = v; job.over = true; job.A = null; job.B = null; await new Promise((go) => setTimeout(go, 20));
  }
  running = false;
}
