/* Day Ahead graphic: the GIF.

   The four parts of the day are in very different light, so one palette for the whole GIF would leave each with a
   quarter of the colours and band its sky. Here every frame carries its own 255 colours, a third of them kept for the
   sky outside the maps (`box`), which is also given a fine, fixed grain so that its shades run into each other. A
   pixel that has not changed since the frame before is left see-through, which is what keeps the file small. */
import { GIFEncoder, quantize, applyPalette } from 'gifenc';

/* a moment for the page between frames; not a timer, which a tab in the background slows to one a second */
const breathe = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });

const GRAIN = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v - 7.5) * 0.5);   // a 4 x 4 pattern, about +-4 levels

/** frames: [{ draw(ctx), ms }]. Returns a Blob, or null when stopped. */
export async function makeDayGif({ W, H, scale = 1, box, frames, onProgress, stopped }) {
  const w = Math.round(W * scale), h = Math.round(H * scale), n = w * h;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  const gif = GIFEncoder({ initialCapacity: 1 << 22 });
  let last = null;
  /* which pixels are sky: those outside the maps */
  const [x0, y0, x1, y1] = box.map((v) => v * scale), sky = new Uint8Array(n);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) if (x < x0 || y < y0 || x >= x1 || y >= y1) sky[i] = 1;
  for (let f = 0; f < frames.length; f++) {
    if (stopped?.()) return null;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    frames[f].draw(ctx);
    const px = ctx.getImageData(0, 0, w, h).data, now = new Uint32Array(px.buffer);
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
      if (!sky[i]) continue;
      const g = GRAIN[(y & 3) * 4 + (x & 3)], o = i * 4;
      px[o] += g; px[o + 1] += g; px[o + 2] += g;
    }
    /* the palette from the pixels this frame changes, so none of it is spent on what is already there */
    const pick = (want, size) => {
      const some = new Uint32Array(Math.ceil(n / 3));
      let k = 0;
      for (let i = f % 3; i < n; i += 3) if (sky[i] === want && (!last || now[i] !== last[i])) some[k++] = now[i];
      return k ? quantize(new Uint8ClampedArray(some.slice(0, k).buffer), size, { format: 'rgb565' }) : [];
    };
    const colours = [...pick(0, 170), ...pick(1, 85)];
    if (!colours.length) colours.push([0, 0, 0]);
    const index = applyPalette(px, colours, 'rgb565'), clear = colours.length;
    if (last) for (let i = 0; i < n; i++) if (now[i] === last[i]) index[i] = clear;
    gif.writeFrame(index, w, h, { palette: [...colours, [0, 0, 0]], delay: Math.round(frames[f].ms / 10) * 10, repeat: 0, transparent: f > 0, transparentIndex: clear, dispose: 1 });
    last = now.slice();
    onProgress?.((f + 1) / frames.length);
    await breathe();
  }
  gif.finish();
  return new Blob([gif.bytes()], { type: 'image/gif' });
}
