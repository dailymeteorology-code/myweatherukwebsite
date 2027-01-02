/* The map round the UK grid (2 Jan 2027, the user: "make it so there is the map of Europe and no like weird blank
   area on the screen mode on PC").

   The UKV, MWUK, the radar and the observed days end a little way into the sea and the continent; a wide window or a
   tall phone shows more. What lies beyond is drawn here: the same map (light, dark, land photo, real-time) in the
   same projection, one pixel to a 2 km cell, 1,600 km further west and east and 1,400 km further north and south,
   with its coastlines and borders. tools/modeldata/around.py makes the pictures (public/maps/around-*).

   The picture has a hole where the grid is, soft at its rim, and is drawn over the layer: the layer melts into the
   map instead of stopping at a hard line. */

import { GRIDS, projection } from './modelGrids.js';

const AX = 800, AY = 700;                                     // cells beyond the grid, each side
const RIM = 30;                                               // cells over which the layer melts into the map
const U = GRIDS.uk;
/** The wider map as a grid of its own, half a pixel to a cell for the real-time map's light (lib/modelViewer setGrid). */
export const AROUND = { ...U, name: 'around', nx: U.nx + 2 * AX, ny: U.ny + 2 * AY, x0: U.x0 - AX * U.dx, yTop: U.yTop + AY * U.dx, bs: 0.5 };
/** Where the wider map lies, in the UK grid's cells. */
export const AROUND_BOX = { x: -AX, y: -AY, w: AROUND.nx, h: AROUND.ny };

const pics = {};
/** One of the pictures ('light', 'dark', 'photo', 'lights'), or null while it is on its way (`done` is called then). */
export function aroundPic(name, done) {
  let p = pics[name];
  if (!p) {
    p = pics[name] = { img: new Image(), ok: false };
    p.img.onload = () => { p.ok = true; done?.(); };
    p.img.onerror = () => { setTimeout(() => { if (pics[name] === p) delete pics[name]; }, 20000); };
    p.img.src = `/maps/around-${name}.webp`;
  }
  return p.ok ? p.img : null;
}

let lines = null, asked = false;
/** Its coastlines and borders, in the UK grid's cells, as lines.json has them. */
export function aroundLines(done) {
  if (!asked) {
    asked = true;
    fetch('/maps/around-lines.json').then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
      .then((j) => { lines = j; done?.(); }).catch(() => { setTimeout(() => { asked = false; }, 20000); });
  }
  return lines;
}

let towns = null, townsAsked = false;
const joined = new WeakMap();
/** A list of places with the ones beyond the grid added (from the wide grid's list): names without a value. */
export function aroundCities(list, done) {
  if (!townsAsked) {
    townsAsked = true;
    fetch('/api/modeldata/static/eu/cities.json?g=2').then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status)))).then((all) => {
      const eu = projection('eu'), uk = projection('uk');
      towns = all.map((c) => { const [lon, lat] = eu.fromGrid(c.x, c.y), [x, y] = uk.toGrid(lon, lat); return { ...c, x, y }; })
        .filter((c) => c.x > -AX && c.y > -AY && c.x < U.nx + AX && c.y < U.ny + AY && (c.x < 0 || c.y < 0 || c.x > U.nx || c.y > U.ny));
      done?.();
    }).catch(() => { setTimeout(() => { townsAsked = false; }, 20000); });
  }
  if (!towns || !list) return list;
  let j = joined.get(list);
  if (!j) joined.set(list, j = [...list, ...towns]);
  return j;
}

const rings = new WeakMap();
/** The picture with the grid's place taken out of it, its rim soft. */
export function ringOf(img) {
  let c = rings.get(img);
  if (c) return c;
  const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height, k = w / AROUND.nx;
  c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d');
  x.drawImage(img, 0, 0);
  /* the hole: solid inside, fading out over the rim. Made small and stretched: a soft edge needs no more */
  const q = 1 / 6, hw = Math.round(U.nx * q), hh = Math.round(U.ny * q), m = document.createElement('canvas');
  m.width = hw; m.height = hh;
  const mx = m.getContext('2d'), d = mx.createImageData(hw, hh);
  const soft = (v) => { const t = Math.min(1, Math.max(0, v / RIM)); return t * t * (3 - 2 * t); };
  for (let j = 0; j < hh; j++) {
    for (let i = 0; i < hw; i++) {
      const a = (i + 0.5) / q, b = (j + 0.5) / q;
      d.data[(j * hw + i) * 4 + 3] = Math.round(255 * soft(Math.min(a, U.nx - a) - 2) * soft(Math.min(b, U.ny - b) - 2));
    }
  }
  mx.putImageData(d, 0, 0);
  x.globalCompositeOperation = 'destination-out';
  x.imageSmoothingQuality = 'high';
  x.drawImage(m, AX * k, AY * k, U.nx * k, U.ny * k);
  rings.set(img, c);
  return c;
}

/** Whether a view (grid cells) reaches the rim or beyond. */
export const reachesOut = (gx0, gy0, gx1, gy1) => gx0 < RIM || gy0 < RIM || gx1 > U.nx - RIM || gy1 > U.ny - RIM;
