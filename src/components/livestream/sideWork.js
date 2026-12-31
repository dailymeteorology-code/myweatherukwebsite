/* The helper beside the page (31 Dec 2026, the user: "fix the lag, on the live stream page as it is horrendous at times"): what takes longer than a picture of
   the screen may is done here, so that the stream goes on being drawn meanwhile. side.js asks it. */
import { wayNow } from './motion';

const DO = {
  /* a picture unpacked, no wider than `max` */
  async picture({ url, max }) {
    const r = await fetch(url); if (!r.ok) throw new Error(r.status);
    const b = await createImageBitmap(await r.blob()); if (b.width <= max) return b;
    const s = await createImageBitmap(b, { resizeWidth: max, resizeHeight: Math.round((b.height * max) / b.width), resizeQuality: 'medium' }); b.close(); return s;
  },
  way: ({ A, B, hours }) => wayNow(A, B, hours),
};
self.onmessage = async ({ data }) => {
  try { const v = await DO[data.what](data.of); self.postMessage({ n: data.n, v }, v instanceof ImageBitmap ? [v] : [v.d.buffer]); } catch (e) { self.postMessage({ n: data.n, no: String(e?.message || e) }); }
};
