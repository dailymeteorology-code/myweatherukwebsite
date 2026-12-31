/* What a map says of itself (its time, its keys) never lies under an overlay (31 Dec 2026, the user: "the overlay is over the radar text on the top, it
   shouldnt be"): it goes to the first place in its map where nothing stands, and moves on when something comes there. An overlay that a full warning
   would cover steps aside while the warning is read. */
import { useEffect } from 'react';

const GAP = 14;
export function useRoom(root, k) {
  useEffect(() => {
    const look = () => {
      const stage = root.current; if (!stage) return;
      const at = stage.getBoundingClientRect(), rect = (n) => { const r = n.getBoundingClientRect(); return [(r.left - at.left) / k, (r.top - at.top) / k, (r.right - at.left) / k, (r.bottom - at.top) / k]; }, hit = (a, b) => a[0] < b[2] + GAP && a[2] > b[0] - GAP && a[1] < b[3] + GAP && a[3] > b[1] - GAP;
      const laid = [...stage.querySelectorAll('.ls-overs .ls-laid:not(.t-frame)')], reads = [...stage.querySelectorAll('.ls-read')].map(rect), there = [...reads];
      for (const e of laid) { const r = rect(e), under = reads.some((x) => hit(r, x)); e.classList.toggle('aside', under); if (!under && r[2] - r[0] > 4) there.push(r); }
      for (const e of stage.querySelectorAll('.ls-credit')) { e.style.transform = 'none'; const r = rect(e), over = laid.map(rect).filter((x) => hit(r, x)); if (over.length) e.style.transform = `translateY(${Math.min(...over.map((x) => x[1])) - r[3] - 6}px)`; }
      const dress = stage.classList.contains('dressed');
      for (const e of stage.querySelectorAll('.ls-scene[data-on="1"] .ls-fix')) {
        const box = rect(e.closest('.ls-map')), w = e.offsetWidth, h = e.offsetHeight; if (!w) continue;
        const top = Math.max(box[1] + 20, dress ? 96 : 0), low = Math.min(box[3] - 34, dress ? 1000 : 1080), X = { l: box[0] + 26, c: (box[0] + box[2] - w) / 2, r: box[2] - 26 - w }; let got = null;
        for (const s of (e.dataset.at || 'tc tl tr bl br').split(' ')) {
          for (let y = 0; y < (low - top) * 0.8 && !got; y += 14) { const u = s[0] === 't' ? top + y : low - h - y, b = [X[s[1]], u, X[s[1]] + w, u + h]; if (u >= top - 1 && u + h <= low + 1 && b[0] >= box[0] && b[2] <= box[2] && !there.some((r) => hit(b, r))) got = b; if (e.dataset.near && y > Number(e.dataset.near)) break; }
          if (got) break;
        }
        got ||= [X.c, top, X.c + w, top + h];
        there.push(got); e.style.transform = `translate(${(got[0] - box[0]).toFixed(1)}px,${(got[1] - box[1]).toFixed(1)}px)`; e.style.opacity = 1;
      }
    };
    look(); const t = setInterval(look, 240); return () => clearInterval(t);
  }, [root, k]);
}
