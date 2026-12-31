import L from 'leaflet';
import { CanvasOverlay } from './canvasOverlay';
import { meltEdges } from './fewPictures';

/** One satellite picture after another on a map, without a flash between them (31 Dec 2026, the user: "in the storm Eric satellite pictures the screen
    keeps flashing"). It had been two pictures, the old one fading out as the new one faded in: half way both were half there and the dark map came through,
    and a big picture was asked to show before the browser had unpacked it. Now the old one stays whole underneath until the new one covers it, and what is
    shown is a picture that is here already (an <img> that is decoded, or an ImageBitmap), painted at once.
    const t = pictureTurn(map, { pane, className }); t.show(key, picture, bounds); t.hide(); `melt`: the picture's straight edges fade out. */
export function pictureTurn(map, { pane, className = '', fade = 350, melt: soft = false }) {
  const pair = [0, 1].map(() => { const cv = document.createElement('canvas'); cv.width = 2; cv.height = 2; return { cv, at: new CanvasOverlay(cv, [[54, -41], [55, -40]], { pane, opacity: 0, className, interactive: false }).addTo(map) }; });
  let front = 0, there = false, shown = null, timer = null, last = 0;
  /* all of it comes and goes by its pane, whichever picture is on it: slowly, since a sky full of cloud is far lighter than the map */
  const all = map.getPane(pane).style, melt = (o, ms) => { all.transition = `opacity ${ms}ms ease`; all.opacity = o; };
  all.opacity = 0;
  const to = (i, o, ms) => { const s = pair[i].cv.style; s.transition = ms ? `opacity ${ms}ms linear` : 'none'; s.opacity = o; };
  return {
    show(key, picture, bounds) {
      if (there && key === shown) return;
      const i = 1 - front, n = pair[i], was = performance.now(), W = picture.naturalWidth || picture.width, H = picture.naturalHeight || picture.height, had = there;
      clearTimeout(timer); to(i, 0, 0); if (there) to(front, 1, 0);
      if (n.cv.width !== W || n.cv.height !== H) { n.cv.width = W; n.cv.height = H; }
      const g = n.cv.getContext('2d'); g.drawImage(picture, 0, 0, W, H); if (soft) meltEdges(g, W, H); n.at.setBounds(L.latLngBounds(bounds)); n.at.bringToFront();
      n.cv.getBoundingClientRect();                          // it stands there unseen first, so that the fade begins at nothing
      const ms = had ? Math.round(Math.max(90, Math.min(fade, (was - last) * 0.6))) : 0; last = was; if (!had) melt(1, 900);
      to(i, 1, ms); front = i; there = true; shown = key;
      timer = setTimeout(() => to(1 - i, 0, 0), ms + 60);
    },
    hide(ms = 900) { if (!there) return; there = false; shown = null; melt(0, ms); },
  };
}
