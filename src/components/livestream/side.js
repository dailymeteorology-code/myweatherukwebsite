/* Work that would hold the picture up (31 Dec 2026): given to a helper beside the page (sideWork.js), or done here a few milliseconds at a time. */
const helpers = new Map();
function helper(what) {
  if (helpers.has(what)) return helpers.get(what);
  let h = null;
  try {
    const w = new Worker(new URL('./sideWork.js', import.meta.url), { type: 'module' }), wait = new Map(); let n = 0;
    w.onmessage = ({ data }) => { const p = wait.get(data.n); wait.delete(data.n); if (!p) return; if ('no' in data) p[1](new Error(data.no)); else p[0](data.v); };
    /* one that cannot run: everything asked of it is refused, and the page does the work itself from then on */
    w.onerror = () => { helpers.set(what, null); for (const p of wait.values()) p[1](new Error('no helper')); wait.clear(); };
    h = (of) => new Promise((a, b) => { n += 1; wait.set(n, [a, b]); w.postMessage({ n, what, of }); });
  } catch { /* none in this browser */ }
  helpers.set(what, h); return h;
}
/** Asks the helper for `what`; null where there is no helper. */
export const beside = (what, of) => { const h = typeof window !== 'undefined' && typeof Worker === 'function' ? helper(what) : null; return h ? h(of) : null; };
/** Runs a generator to its end, `ms` at a time with the page's own work between, and gives what it returns. */
export async function inTurns(gen, ms = 5) {
  for (;;) { const t = performance.now(); do { const r = gen.next(); if (r.done) return r.value; } while (performance.now() - t < ms); await new Promise((go) => setTimeout(go, 9)); }
}
