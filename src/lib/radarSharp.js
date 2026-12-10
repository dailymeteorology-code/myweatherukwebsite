/* The rain radar, sharp when zoomed in (9 Dec 2026, the user: "make the radar and everything much much higher
   quality when zooming in as it is quite poor").

   What was poor. The radars already draw the Met Office's 1 km composite, but each frame was painted once into a
   picture of a fixed size (the whole UK 1200 px across, about a pixel a kilometre; a place's square 840 px) and
   the browser stretched that picture as the map was zoomed: at street level one kilometre of radar is twenty
   screen pixels, so everything turned to soft mush, and the kinds of precipitation (a 2 km field, read to its
   nearest cell) came out as square blocks.

   What this does. A second layer, a canvas the size of the screen, is drawn again for the part of the map on
   show every time the map comes to rest, at the screen's own pixels: each pixel is taken through the map's
   projection to the radar's grid and the rain there is worked out with a clamped cubic through the sixteen cells
   round it (the same curve the model maps use), so a shower has a smooth outline and each step of colour a clean
   edge however far in the map is; the kind of precipitation is the one most of the four cells round the pixel
   agree on, weighted by nearness, among the cells that have one, so rain meets snow along a smooth line, not a
   staircase. The stretched picture stays underneath as the picture while the map is moving or being pinched,
   with a hole cut in it where the sharp one is, so nothing is drawn twice.

   Zoomed out, where a screen pixel is as big as a radar cell or bigger, the old picture is already all there is
   to see, and this layer rests. */
import L from 'leaflet';
import { laea } from '@/lib/ukRadar';
import { colourAt, familyColour, PTYPE_FAMILY, RADAR_FAMILIES, scaleFor } from '@/lib/modelViewer';

const D = Math.PI / 180;
const SUB = 4;                       // colour steps within one step of the data's byte: where a colour edge falls
const NET = 16;                      // the projection is worked out every NET pixels and filled in between
const lutCache = new Map();

/* One table of colours for each kind, SUB entries to a byte; and each type byte's kind (-1: none there). */
function fineColours(head, typeHead) {
  const key = `${head.lo}|${head.hi}|${head.scale}|${typeHead ? `${typeHead.lo}|${typeHead.hi}` : '-'}`;
  const hit = lutCache.get(key);
  if (hit) return hit;
  const sc = scaleFor('radar');
  const { lo, hi, scale } = head;
  const sq = scale === 'sqrt';
  const a = sq ? Math.sqrt(Math.max(lo, 0)) : lo, b = sq ? Math.sqrt(hi) : hi;
  const n = 254 * SUB + 1;
  const luts = [];
  for (let f = 0; f < (typeHead ? RADAR_FAMILIES.length : 1); f++) {
    const lut = new Uint32Array(n);
    for (let k = 0; k < n; k++) {
      const t = a + (k / (254 * SUB)) * (b - a);
      const val = sq ? t * t : t;
      const c = f ? familyColour(f, val) : colourAt(sc, val);
      if (c) lut[k] = ((c[3] << 24) | (c[2] << 16) | (c[1] << 8) | c[0]) >>> 0;
    }
    luts.push(lut);
  }
  let famOf = null;
  if (typeHead) {
    famOf = new Int8Array(256).fill(-1);
    for (let q = 0; q < 255; q++) {
      const v = Math.round(typeHead.lo + (q / 254) * (typeHead.hi - typeHead.lo));
      /* a model's ptype: 0 dry, else 1 + 63 x kind + strength; the radar's analysis: ECMWF's codes */
      if (typeHead.hi > 12) { if (v >= 1 && v <= 252) famOf[q] = Math.floor((v - 1) / 63); }
      else if (PTYPE_FAMILY[v] != null) famOf[q] = PTYPE_FAMILY[v];
    }
  }
  const out = { luts, famOf };
  if (lutCache.size > 16) lutCache.clear();
  lutCache.set(key, out);
  return out;
}

/* The cubic's four weights at each of R places across a cell (Catmull-Rom). */
const weightCache = new Map();
function cubicWeights(R) {
  let w = weightCache.get(R);
  if (w) return w;
  w = new Float32Array(R * 4);
  for (let a = 0; a < R; a++) {
    const t = a / R;
    w[a * 4] = ((-t + 2) * t - 1) * t * 0.5;
    w[a * 4 + 1] = ((3 * t - 5) * t * t + 2) * 0.5;
    w[a * 4 + 2] = ((-3 * t + 4) * t + 1) * t * 0.5;
    w[a * 4 + 3] = (t - 1) * t * t * 0.5;
  }
  weightCache.set(R, w);
  return w;
}

/* The rain of cells i0..i1, j0..j1 of a crop, worked out R times finer each way with the cubic (in the grid's own
   space, where it is cheap: each wet cell's sixteen neighbours are read once). Each value is held between the
   lowest and highest of the four cells round it, so a sharp shower edge gets no halo; a cell that is dry all
   round is left empty. The values are bytes x SUB, ready for the colour tables. */
let fineBuf = null;
function refine(crop, i0, j0, i1, j1, R) {
  const { q, head } = crop, nx = head.nx, ny = head.ny;
  const cw = i1 - i0, ch = j1 - j0, fw = cw * R + 1, fh = ch * R + 1;
  if (!fineBuf || fineBuf.length < fw * fh) fineBuf = new Float32Array(Math.ceil(fw * fh * 1.25));
  const out = fineBuf;
  out.fill(0, 0, fw * fh);
  const W = cubicWeights(R);
  const v = new Float32Array(16);
  for (let j = j0; j <= j1; j++) {
    if (j < 0 || j >= ny - 1) continue;
    const last = j === j1;
    for (let i = i0; i <= i1; i++) {
      if (i < 0 || i >= nx - 1) continue;
      const o = j * nx + i;
      let a0 = q[o], a1 = q[o + 1], a2 = q[o + nx], a3 = q[o + nx + 1];
      if (a0 === 255) a0 = 0;
      if (a1 === 255) a1 = 0;
      if (a2 === 255) a2 = 0;
      if (a3 === 255) a3 = 0;
      if ((a0 | a1 | a2 | a3) === 0) continue;
      const lo = Math.min(a0, a1, a2, a3), hi = Math.max(a0, a1, a2, a3);
      for (let r = 0; r < 4; r++) {
        const jj = Math.min(ny - 1, Math.max(0, j - 1 + r)) * nx;
        for (let c = 0; c < 4; c++) {
          const b = q[jj + Math.min(nx - 1, Math.max(0, i - 1 + c))];
          v[r * 4 + c] = b === 255 ? 0 : b;
        }
      }
      /* the far edge of the region takes one more row or column, to close it */
      const na = i === i1 ? 1 : R, nb = last ? 1 : R;
      const base = (j - j0) * R * fw + (i - i0) * R;
      for (let b = 0; b < nb; b++) {
        const y0 = W[b * 4], y1 = W[b * 4 + 1], y2 = W[b * 4 + 2], y3 = W[b * 4 + 3];
        const row = base + b * fw;
        for (let a = 0; a < na; a++) {
          const x0 = W[a * 4], x1 = W[a * 4 + 1], x2 = W[a * 4 + 2], x3 = W[a * 4 + 3];
          let val = y0 * (x0 * v[0] + x1 * v[1] + x2 * v[2] + x3 * v[3])
            + y1 * (x0 * v[4] + x1 * v[5] + x2 * v[6] + x3 * v[7])
            + y2 * (x0 * v[8] + x1 * v[9] + x2 * v[10] + x3 * v[11])
            + y3 * (x0 * v[12] + x1 * v[13] + x2 * v[14] + x3 * v[15]);
          if (val < lo) val = lo; else if (val > hi) val = hi;
          out[row + a] = val * SUB;
        }
      }
    }
  }
  return { f: out, fw, fh };
}

/** A crop (ukRadar parseRadarCrop) drawn into `img` (ImageData), whose pixel (px, py) sits at grid metres
    net(px, py): `net` = { nx, xs, ys } of the projected points every NET pixels. `type`: the crop of the kinds
    at the same time, or null for the rate alone. `perCell`: about how many pixels one cell of the data is across.
    Every pixel is written. */
export function drawRadarSharp(img, crop, type, net, perCell) {
  const W = img.width, H = img.height, nn = net.nx;
  const { luts, famOf } = fineColours(crop.head, type?.head);
  const lut = luts[0];
  const out = new Uint32Array(img.data.buffer);
  const head = crop.head, inv = 1 / head.dx, x0 = head.x0, y0 = head.y0;
  /* the cells on show, and the rain there made finer: about two pixels to a fine cell */
  let gx0 = Infinity, gx1 = -Infinity, gy0 = Infinity, gy1 = -Infinity;
  for (let k = 0; k < net.xs.length; k++) {
    const gx = (net.xs[k] - x0) * inv, gy = (y0 - net.ys[k]) * inv;
    if (gx < gx0) gx0 = gx;
    if (gx > gx1) gx1 = gx;
    if (gy < gy0) gy0 = gy;
    if (gy > gy1) gy1 = gy;
  }
  const i0 = Math.max(0, Math.floor(gx0)), j0 = Math.max(0, Math.floor(gy0));
  const i1 = Math.min(head.nx - 1, Math.ceil(gx1) + 1), j1 = Math.min(head.ny - 1, Math.ceil(gy1) + 1);
  if (i1 <= i0 || j1 <= j0) { out.fill(0); return; }
  const R = Math.max(1, Math.min(16, Math.ceil(perCell / 2)));
  const { f, fw, fh } = refine(crop, i0, j0, i1, j1, R);
  const sx = inv * R, ox = -(x0 * inv + i0) * R, oy = (y0 * inv - j0) * R;      // grid metres -> fine cells
  const tq = famOf ? type.q : null, th = type?.head;
  const tnx = th?.nx || 0, tny = th?.ny || 0, tinv = th ? 1 / th.dx : 0, tx0 = th?.x0 || 0, ty0 = th?.y0 || 0;
  const rx = new Float64Array(nn), ry = new Float64Array(nn);
  const top = 254 * SUB, step = 1 / NET;
  let v0 = 0, v1 = 0, v2 = 0, v3 = 0;
  for (let py = 0; py < H; py++) {
    const r = (py / NET) | 0, v = (py - r * NET) * step;
    for (let c = 0; c < nn; c++) {
      const a = r * nn + c, b = a + nn;
      rx[c] = (net.xs[a] + (net.xs[b] - net.xs[a]) * v) * sx + ox;
      ry[c] = oy - (net.ys[a] + (net.ys[b] - net.ys[a]) * v) * sx;
    }
    for (let c = 0, k = py * W; c < nn - 1; c++) {
      const end = Math.min(W, (c + 1) * NET) - c * NET;
      if (end <= 0) break;
      const dxs = (rx[c + 1] - rx[c]) * step, dys = (ry[c + 1] - ry[c]) * step;
      let fx = rx[c], fy = ry[c];
      for (let u = 0; u < end; u++, k++, fx += dxs, fy += dys) {
        const i = fx | 0, j = fy | 0;
        if (fx < 0 || fy < 0 || i >= fw - 1 || j >= fh - 1) { out[k] = 0; continue; }
        const o = j * fw + i;
        const a0 = f[o], a1 = f[o + 1], a2 = f[o + fw], a3 = f[o + fw + 1];
        if (a0 + a1 + a2 + a3 === 0) { out[k] = 0; continue; }
        const tx = fx - i, ty = fy - j;
        const t0 = a0 + (a1 - a0) * tx, t1 = a2 + (a3 - a2) * tx;
        let idx = (t0 + (t1 - t0) * ty + 0.5) | 0;
        if (idx > top) idx = top;
        let col = lut[idx];
        if (col && tq) {
          /* back to grid metres for the kinds, which are their own (coarser) grid */
          const x = (fx - ox) / sx, y = (oy - fy) / sx;
          const gx = (x - tx0) * tinv, gy = (ty0 - y) * tinv;
          const ti = Math.floor(gx), tj = Math.floor(gy);
          if (ti >= 0 && tj >= 0 && ti < tnx - 1 && tj < tny - 1) {
            /* the kind most of the four cells agree on, by nearness; cells with no kind (dry there) have no say */
            const ux = gx - ti, uy = gy - tj, to = tj * tnx + ti;
            const f0 = famOf[tq[to]], f1 = famOf[tq[to + 1]], f2 = famOf[tq[to + tnx]], f3 = famOf[tq[to + tnx + 1]];
            let best = f0;
            if (f0 !== f1 || f0 !== f2 || f0 !== f3) {
              v0 = 0; v1 = 0; v2 = 0; v3 = 0;
              let w = (1 - ux) * (1 - uy);
              if (f0 === 0) v0 += w; else if (f0 === 1) v1 += w; else if (f0 === 2) v2 += w; else if (f0 === 3) v3 += w;
              w = ux * (1 - uy);
              if (f1 === 0) v0 += w; else if (f1 === 1) v1 += w; else if (f1 === 2) v2 += w; else if (f1 === 3) v3 += w;
              w = (1 - ux) * uy;
              if (f2 === 0) v0 += w; else if (f2 === 1) v1 += w; else if (f2 === 2) v2 += w; else if (f2 === 3) v3 += w;
              w = ux * uy;
              if (f3 === 0) v0 += w; else if (f3 === 1) v1 += w; else if (f3 === 2) v2 += w; else if (f3 === 3) v3 += w;
              best = 0;
              let bw = v0;
              if (v1 > bw) { best = 1; bw = v1; }
              if (v2 > bw) { best = 2; bw = v2; }
              if (v3 > bw) best = 3;
            }
            if (best > 0) col = luts[best][idx] || col;
          }
        }
        out[k] = col;
      }
    }
  }
}

/** The sharp layer. Options: pane (its own pane's name), clip (the pane element holding the stretched picture: a
    hole is cut in it where this is drawn), opacity, padding (how far past the screen it is drawn, as a share of
    it), maxPixels (the most it draws at once; the screen's own pixels up to that), quickPixels (the most while
    frames are coming one after another, as when the loop is playing: each is drawn a little coarser so the loop
    keeps its beat, and the one it comes to rest on is drawn in full).
      setFrame(crop, type)   what to draw: a parsed crop and its kinds (or null: the rate alone); null clears it
      setOpacity(o) */
export const SharpRadar = L.Layer.extend({
  options: { pane: 'overlayPane', clip: null, opacity: 0.9, padding: 0.1, maxPixels: 2.0e6, quickPixels: 0.6e6 },

  initialize(options) { L.setOptions(this, options); this._frame = null; this._drawn = null; this._raf = 0; },

  onAdd(map) {
    const cv = (this._canvas = L.DomUtil.create('canvas', 'leaflet-layer mwuk-radar-sharp'));
    cv.style.position = 'absolute';
    cv.style.pointerEvents = 'none';
    cv.style.opacity = String(this.options.opacity);
    cv.style.display = 'none';
    this.getPane().appendChild(cv);
    this._schedule();
  },

  onRemove() {
    cancelAnimationFrame(this._raf); clearTimeout(this._timer); clearTimeout(this._settle);
    this._raf = 0;
    this._hide();
    L.DomUtil.remove(this._canvas);
    this._canvas = null;
    this._img = null;
  },

  getEvents() { return { moveend: this._schedule, resize: this._schedule, viewreset: this._reset, zoomstart: this._hide }; },

  /* the map's own measure has moved (a jump to somewhere else): what is drawn is in the wrong place */
  _reset() { this._hide(); this._schedule(); },

  setFrame(crop, type = null) {
    this._frame = crop ? { crop, type } : null;
    this._stamp = (this._stamp || 0) + 1;
    /* frames one after another (the loop playing, the slider dragged): quick ones, then the last in full */
    const now = performance.now();
    this._quick = !!this._lastSet && now - this._lastSet < 900;
    this._lastSet = now;
    clearTimeout(this._settle);
    if (this._quick) this._settle = setTimeout(() => { this._quick = false; this._full = true; this._schedule(); }, 750);
    this._schedule();
    return this;
  },

  setOpacity(o) {
    this.options.opacity = o;
    if (this._canvas) this._canvas.style.opacity = String(o);
    return this;
  },

  /* while the map is being zoomed the stretched picture is the picture, whole */
  _hide() {
    if (this._canvas) this._canvas.style.display = 'none';
    if (this.options.clip) this.options.clip.style.clipPath = '';
    this._drawn = null;
  },

  /* at the next frame; or shortly after, where the browser is holding frames back (a page not in front) */
  _schedule() {
    if (!this._map || this._raf) return;
    const go = () => {
      cancelAnimationFrame(this._raf); clearTimeout(this._timer);
      this._raf = 0;
      if (this._map) this._draw();
    };
    this._raf = requestAnimationFrame(go);
    this._timer = setTimeout(go, 160);
  },

  _draw() {
    const map = this._map, cv = this._canvas, fr = this._frame;
    const size = map.getSize();
    if (!fr || !cv || size.x < 2 || size.y < 2) { this._hide(); return; }
    const zoom = map.getZoom();
    const padX = Math.round(size.x * this.options.padding), padY = Math.round(size.y * this.options.padding);
    const cssW = size.x + 2 * padX, cssH = size.y + 2 * padY;
    const best = Math.min(window.devicePixelRatio || 1, 3, Math.sqrt(this.options.maxPixels / (cssW * cssH)));
    /* worth it only where the screen is finer than the data */
    const mpp = (40075016.686 * Math.cos(map.getCenter().lat * D)) / (256 * 2 ** zoom);
    if (mpp / best > 0.75 * fr.crop.head.dx) { this._hide(); return; }
    const scale = this._quick ? Math.min(best, Math.sqrt(this.options.quickPixels / (cssW * cssH))) : best;
    const view = map.containerPointToLayerPoint([0, 0]);
    const d = this._full ? null : this._drawn;
    this._full = false;
    if (d && d.stamp === this._stamp && d.zoom === zoom
      && view.x >= d.x && view.y >= d.y && view.x + size.x <= d.x + d.w && view.y + size.y <= d.y + d.h) return;   // still covers the screen
    const min = map.containerPointToLayerPoint([-padX, -padY]).round();
    const W = Math.max(2, Math.round(cssW * scale)), H = Math.max(2, Math.round(cssH * scale));
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; this._img = null; }
    const ctx = cv.getContext('2d');
    if (!this._img) this._img = ctx.createImageData(W, H);
    /* the net: each canvas pixel's place on the radar's grid, exactly every NET pixels */
    const origin = map.getPixelOrigin();
    const nx = Math.ceil(W / NET) + 1, ny = Math.ceil(H / NET) + 1;
    const xs = new Float64Array(nx * ny), ys = new Float64Array(nx * ny);
    const sx = cssW / W, sy = cssH / H;
    for (let r = 0; r < ny; r++) {
      for (let c = 0; c < nx; c++) {
        const ll = map.unproject([origin.x + min.x + (c * NET + 0.5) * sx, origin.y + min.y + (r * NET + 0.5) * sy], zoom);
        const g = laea(ll.lng, ll.lat);
        xs[r * nx + c] = g[0]; ys[r * nx + c] = g[1];
      }
    }
    drawRadarSharp(this._img, fr.crop, fr.type, { nx, xs, ys }, (fr.crop.head.dx * scale) / mpp);
    ctx.putImageData(this._img, 0, 0);
    cv.style.width = `${cssW}px`;
    cv.style.height = `${cssH}px`;
    L.DomUtil.setPosition(cv, min);
    cv.style.display = '';
    this._drawn = { stamp: this._stamp, zoom, x: min.x, y: min.y, w: cssW, h: cssH };
    if (this.options.clip) {
      const B = 1e6, x1 = min.x + cssW, y1 = min.y + cssH;
      this.options.clip.style.clipPath = `polygon(evenodd, ${-B}px ${-B}px, ${B}px ${-B}px, ${B}px ${B}px, ${-B}px ${B}px, ${-B}px ${-B}px, ${min.x}px ${min.y}px, ${x1}px ${min.y}px, ${x1}px ${y1}px, ${min.x}px ${y1}px, ${min.x}px ${min.y}px)`;
    }
  },
});
