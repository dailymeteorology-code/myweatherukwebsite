/* Cards of any height side by side without holes (30 Dec 2026, the user: "there are lots of random layout gaps on PC, which dont look nice"):
   each goes to the column that makes the columns end as level as they can, in the order given, and the few pixels left over are
   shared out among a column's cards, so that all end on one line. The cards stay where they are in the page (only their place on the grid is set), so nothing is loaded twice. Once somebody has
   opened something in here the cards keep their columns, or they would jump about under the pointer. */
import React, { useLayoutEffect, useRef } from 'react';

const GAP = 16;
/** which of two columns each card goes to, by their heights: the split whose taller column is the lowest, the first card on the left */
export function split(heights) {
  const n = heights.length;
  if (n > 14) { const at = [0, 0]; return heights.map((h) => { const c = at[1] < at[0] ? 1 : 0; at[c] += h + GAP; return c; }); }
  let best = null, least = Infinity;
  for (let m = 0; m < 2 ** Math.max(0, n - 1); m += 1) {
    const at = [0, 0]; let jumps = 0;
    for (let i = 0; i < n; i += 1) { const c = i ? (m >> (i - 1)) & 1 : 0; if (at[c] > at[1 - c]) jumps += 1; at[c] += heights[i] + GAP; }
    const score = Math.max(...at) + jumps * 6;                       // (of two as level, the one that reads in order)
    if (score < least) { least = score; best = m; }
  }
  return heights.map((_, i) => (i ? (best >> (i - 1)) & 1 : 0));
}

/** the same for more columns: the tallest first, each to the column that is the shortest so far */
export function spread(heights, n) {
  if (n === 2) return split(heights);
  const at = Array(n).fill(0), to = Array(heights.length).fill(0);
  [...heights.keys()].sort((a, b) => heights[b] - heights[a] || a - b).forEach((i) => { const c = at.indexOf(Math.min(...at)); to[i] = c; at[c] += heights[i] + GAP; });
  return to;
}

/* `least`: a column is no narrower than this, and there are as many as fit; without it, two */
export default function Balanced({ children, className = '', least = 0 }) {
  const box = useRef(null);
  useLayoutEffect(() => {
    const el = box.current, watch = new Set();
    let cols = new Map(), key = '', touched = false, raf = 0;
    const lay = () => {
      raf = 0;
      const all = [...el.children];
      for (const c of all) for (const e of [c, ...c.children]) if (!watch.has(e)) { watch.add(e); ro.observe(e); }       // what is in a card too: the card itself is held to its rows, whatever opens in it
      const n = least ? Math.max(1, Math.floor((el.clientWidth + GAP) / (least + GAP))) : 2;
      el.style.gridTemplateColumns = `repeat(${n}, minmax(0, 1fr))`;
      for (const c of all) { c.style.alignSelf = 'start'; if (c.style.gridColumn) c.style.gridColumn = `${Math.min(n, parseInt(c.style.gridColumn, 10) || 1)}`; }
      const some = all.map((c) => [c, c.offsetHeight]).filter(([, h]) => h > 4), now = `${n}:${some.map(([c]) => all.indexOf(c)).join()}`;
      if (now !== key || !touched) { const at = spread(some.map(([, h]) => h), n); cols = new Map(some.map(([c], i) => [c, at[i]])); key = now; }
      const col = Array.from({ length: n }, (_, q) => some.filter(([c]) => cols.get(c) === q)), tall = (list) => list.reduce((s, [, h]) => s + h + GAP, -GAP), foot = Math.max(...col.map(tall));
      col.forEach((list, q) => {
        const over = foot - tall(list); let y = 0;
        list.forEach(([c, h], i) => { const more = Math.floor((over * (i + 1)) / list.length) - Math.floor((over * i) / list.length); c.style.gridColumn = `${q + 1}`; c.style.gridRow = `${y + 1} / span ${h + more}`; c.style.alignSelf = 'stretch'; y += h + more + GAP; });
      });
    };
    const ro = new ResizeObserver(() => { if (!raf) raf = requestAnimationFrame(lay); });
    const mo = new MutationObserver(() => { if (!raf) raf = requestAnimationFrame(lay); });
    const touch = () => { touched = true; };
    el.addEventListener('pointerdown', touch);
    ro.observe(el); mo.observe(el, { childList: true });
    lay();
    return () => { cancelAnimationFrame(raf); ro.disconnect(); mo.disconnect(); el.removeEventListener('pointerdown', touch); };
  }, [least]);
  return <div ref={box} className={`lx-cols ${className}`}>{children}</div>;
}
