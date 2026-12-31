/** The last few pictures of a long row, ready to be shown, and no more of them than that (31 Dec 2026, the user: "fix the constant crashing on mobile and i think PC
    as well when going on to the snow watch page and on the Storm Eric Tracker"). Every picture of the storm that had been shown used to stay unpacked: ten
    megabytes each, 670 of them after one round, and a phone ends a page long before that. Now only the `most` asked for last are kept, and the others are handed
    back at once instead of when the browser gets round to it. The files themselves stay in the browser's own store, so a second round fetches nothing.
    const p = fewPictures(6); await p.get(url)  (an ImageBitmap, or an <img> where there are none); p.clear(); */
export function fewPictures(most) {
  const held = new Map();
  const drop = (url) => { const h = held.get(url); if (!h) return; held.delete(url); h.gone = true; h.stop.abort(); if (h.picture) free(h.picture); };
  return {
    /* `wide`: made this many pixels wide as it is unpacked (not for a picture of codes) */
    get(file, wide = 0) {
      const url = wide ? `${file} ${wide}` : file, was = held.get(url);
      if (was) { held.delete(url); held.set(url, was); return was.coming; }
      const h = { stop: new AbortController(), picture: null, gone: false };
      h.coming = unpack(file, wide, h.stop.signal).then((picture) => {
        if (h.gone) { free(picture); throw new Error('no longer wanted'); }
        h.picture = picture;
        return picture;
      });
      h.coming.catch(() => { if (held.get(url) === h) held.delete(url); });
      held.set(url, h);
      while (held.size > most) drop(held.keys().next().value);
      return h.coming;
    },
    clear() { for (const url of [...held.keys()]) drop(url); },
    get size() { return held.size; },
  };
}
const free = (picture) => { if (picture.close) picture.close(); else picture.src = ''; };
async function unpack(url, wide, signal) {
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error(`no picture: ${r.status}`);
  const file = await r.blob();
  /* the numbers of the file as they are: some of these pictures are codes, not colours */
  if (typeof createImageBitmap === 'function') { try { return await createImageBitmap(file, { colorSpaceConversion: 'none', premultiplyAlpha: 'none', ...(wide ? { resizeWidth: wide, resizeQuality: 'medium' } : {}) }); } catch { /* an older browser: as an <img> */ } }
  const at = URL.createObjectURL(file), i = new Image();
  try { await new Promise((ok, no) => { i.onload = ok; i.onerror = () => no(new Error('no picture')); i.src = at; }); await i.decode?.().catch(() => {}); return i; } finally { URL.revokeObjectURL(at); }
}
/** Canvases give their memory back when they have no size; Safari keeps it for minutes otherwise, and stops drawing when it has had enough. */
export const emptyCanvases = (el) => { for (const c of el?.querySelectorAll?.('canvas') || []) { c.width = 0; c.height = 0; } };
/** A picture's straight edges melting into what is under it, painted into the picture itself: as a mask of the page it had to be as large as the picture
    stands on the map, which close in is tens of thousands of pixels. */
export function meltEdges(g, W, H, x = 0.05, y = 0.07) {
  g.save(); g.globalCompositeOperation = 'destination-in';
  for (const [w, h, m] of [[W, 0, x], [0, H, y]]) {
    const c = g.createLinearGradient(0, 0, w, h);
    c.addColorStop(0, 'rgba(0,0,0,0)'); c.addColorStop(m, '#000'); c.addColorStop(1 - m, '#000'); c.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = c; g.fillRect(0, 0, W, H);
  }
  g.restore();
}
