/* Where the page leaves the sky open (2 Jan 2027, the user: "at Night there is no Moon, add a moon"). The moon has its true place in the sky, but on
   Location Weather's page that is often behind a card or under the words. It then stands at the open place nearest to the true one. Only for the page:
   with the page hidden it is always where it really stands. */

/** the middle of a circle of radius `r` that touches none of `boxes` ({l, t, r, b}), as near as can be to `want` [x, y]; null when nothing is open.
    All in dots from the top left; `low`: how far down it may stand */
export function nearestOpen(boxes, want, r, { W, H, low = H, step = 8 }) {
  const free = (x, y) => boxes.every((q) => { const dx = Math.max(q.l - x, 0, x - q.r), dy = Math.max(q.t - y, 0, y - q.b); return dx * dx + dy * dy >= r * r; });
  const inside = (x, y) => x >= r && x <= W - r && y >= r && y <= low - r;
  if (inside(want[0], want[1]) && free(want[0], want[1])) return want;
  let best = null, far = Infinity;
  for (let y = r; y <= low - r; y += step) for (let x = r; x <= W - r; x += step) {
    const d = (x - want[0]) ** 2 + (y - want[1]) ** 2;
    if (d < far && free(x, y)) { far = d; best = [x, y]; }
  }
  return best;
}

const WORDS = '.lx-temp, .lx-hero-say > *, .lx-hero small, .lx-hero-acts > *, .lw-card, .lw-glass, .lw-chip, button, input';

/** the boxes of everything that stands on the sky while the page is scrolled to its top */
export function boxesOf(page) {
  const down = document.scrollingElement?.scrollTop || 0, tall = window.innerHeight, pinned = new Map();
  const fixed = (el) => { if (!el || el === page) return false; if (!pinned.has(el)) pinned.set(el, /fixed|sticky/.test(getComputedStyle(el).position) || fixed(el.parentElement)); return pinned.get(el); };
  const out = [];
  for (const el of page.querySelectorAll(WORDS)) {
    const q = el.getBoundingClientRect(), s = fixed(el) ? 0 : down;
    if (q.width < 4 || q.height < 4 || q.top + s > tall || q.bottom + s < 0) continue;
    out.push({ l: q.left, t: q.top + s, r: q.right, b: q.bottom + s });
  }
  const bar = document.querySelector('header nav, body > #root header')?.getBoundingClientRect();          // the site's own bar on a computer
  if (bar && bar.height > 0 && bar.height < 120 && bar.top < 10) out.push({ l: 0, t: 0, r: window.innerWidth, b: bar.bottom });
  return out;
}
