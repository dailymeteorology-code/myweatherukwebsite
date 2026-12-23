/* The Met Office 1 km rain radar for the graphic studios, the same radar the Model Data page
   shows: the newest composite from this server (mdata/live.py, from the Met Office's AWS
   bucket — no RainViewer), drawn in the MyWeatherUK motion-graphics palette onto any lon/lat
   Mercator box, smoothed the way the Model Data page smooths it.

   The radar sits on the display grid at 1 km (Lambert azimuthal equal-area on WGS84, centre
   54.9N 2.5W). Each output pixel is taken back to lon/lat and forward through the ELLIPSOIDAL
   projection: the spherical shortcut would misplace the UK by up to ~14 km. */
import React, { useEffect, useState } from 'react';
import { API, colourAt, familyColour, loadLive, PTYPE_FAMILY, RADAR_FAMILIES, scaleFor } from '@/lib/modelViewer';

const D = Math.PI / 180;
const A = 6378137, FL = 1 / 298.257223563, E2 = FL * (2 - FL), E = Math.sqrt(E2);
const qf = (s) => (1 - E2) * (s / (1 - E2 * s * s) - (1 / (2 * E)) * Math.log((1 - E * s) / (1 + E * s)));
const QP = qf(1), RQ = A * Math.sqrt(QP / 2);
const PHI1 = 54.9 * D, LAM0 = -2.5 * D;
const B1 = Math.asin(qf(Math.sin(PHI1)) / QP);
const DD = (A * Math.cos(PHI1) / Math.sqrt(1 - E2 * Math.sin(PHI1) ** 2)) / (RQ * Math.cos(B1));

/** lon/lat (degrees) -> display-grid metres (x east, y north), as pyproj on the grid's PROJ string. */
export function laea(lon, lat) {
  const b = Math.asin(qf(Math.sin(lat * D)) / QP);
  const dl = lon * D - LAM0;
  const bb = RQ * Math.sqrt(2 / (1 + Math.sin(B1) * Math.sin(b) + Math.cos(B1) * Math.cos(b) * Math.cos(dl)));
  return [bb * DD * Math.cos(b) * Math.sin(dl), (bb / DD) * (Math.cos(B1) * Math.sin(b) - Math.sin(B1) * Math.cos(b) * Math.cos(dl))];
}

/** display-grid metres -> [lon, lat] (degrees): the inverse of laea(), by Snyder's formulas with
    the authalic-latitude series; well under a metre off, plenty for plotting a lightning strike. */
const E4 = E2 * E2, E6 = E4 * E2;
export function laeaInverse(x, y) {
  const rho = Math.hypot(x / DD, DD * y);
  if (rho < 1e-9) return [LAM0 / D, PHI1 / D];
  const ce = 2 * Math.asin(rho / (2 * RQ));
  const b = Math.asin(Math.cos(ce) * Math.sin(B1) + (DD * y * Math.sin(ce) * Math.cos(B1)) / rho);
  const lam = LAM0 + Math.atan2(x * Math.sin(ce), DD * rho * Math.cos(B1) * Math.cos(ce) - DD * DD * y * Math.sin(B1) * Math.sin(ce));
  const phi = b + (E2 / 3 + (31 * E4) / 180 + (517 * E6) / 5040) * Math.sin(2 * b)
    + ((23 * E4) / 360 + (251 * E6) / 3780) * Math.sin(4 * b) + ((761 * E6) / 45360) * Math.sin(6 * b);
  return [lam / D, phi / D];
}

/* the studios' rain bands, in the motion graphics' colours (mm/h; dBZ by Marshall-Palmer).
   Ids are kept from the old RainViewer key so saved graphics still resolve. */
const dbz = (r) => Math.round(10 * Math.log10(200 * r ** 1.6));
export const RADAR_BANDS = [
  ['TraceRain', 'DRIZZLE', 0.05, 0.2, '#B4F0FA'],
  ['LightRain', 'V.LIGHT', 0.2, 0.6, '#78B9FA'],
  ['ModRain', 'LIGHT', 0.6, 1.2, '#1E6EEB'],
  ['HeavyRain', 'MODERATE', 1.2, 2.5, '#46CE3F'],
  ['VHeavyRain', 'HEAVY', 2.5, 4, '#95F391'],
  ['IntenseRain', 'V.HEAVY', 4, 8, '#FFBA00'],
  ['TorrRain', 'INTENSE', 8, 16, '#DE0000'],
  ['ExtremeRain', 'TORRENTIAL', 16, 30, '#DEA1A1'],
  ['HailCore', 'EXTREME', 30, null, '#9B7EB9'],
].map(([id, short, lo, hi, color]) => ({
  id, short, color, lo, range: hi ? `${lo}-${hi} mm/h` : `${lo}+ mm/h`, dbz: hi ? `${dbz(lo)}-${dbz(hi)} dBZ` : `${dbz(lo)}+ dBZ`,
  fill: `${color}66`, border: color,
}));

export async function latestRadar(signal) {
  const c = await fetch(`${API}/live/catalog`, { signal }).then((r) => r.json());
  const p = c?.products?.radar;
  if (!p?.times?.length) return null;
  return loadLive('radar', p.times[p.times.length - 1], 'bin', signal);
}

const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * D) / 2));

/** The radar frame drawn into a lon/lat Mercator box: a PNG data URL W x H. */
export function radarImage(frame, bbox, W, H, smooth = true) {
  const sc = scaleFor('radar');
  const lut = new Uint32Array(256);
  for (let v = 0; v < 255; v++) {
    const c = colourAt(sc, frame.table[v]);
    if (c) lut[v] = (c[3] << 24) | (c[2] << 16) | (c[1] << 8) | c[0];
  }
  const { nx, ny, q } = frame;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(W, H);
  const d = new Uint32Array(img.data.buffer);
  const yt = mercY(bbox.latMax), yb = mercY(bbox.latMin);
  const qv = (i, j) => { const v = q[j * nx + i]; return v === 255 ? 0 : v; };
  for (let py = 0; py < H; py++) {
    const lat = Math.atan(Math.sinh(yt - ((py + 0.5) / H) * (yt - yb))) / D;
    for (let px = 0; px < W; px++) {
      const lon = bbox.lonMin + ((px + 0.5) / W) * (bbox.lonMax - bbox.lonMin);
      const [x, y] = laea(lon, lat);
      const fx = (x + 1159000) / 1000 - 0.5, fy = (903000 - y) / 1000 - 0.5;   // 1 km cell centres
      const i = Math.floor(fx), j = Math.floor(fy);
      if (i < 0 || j < 0 || i >= nx - 1 || j >= ny - 1) continue;
      let v;
      if (smooth) {
        const tx = fx - i, ty = fy - j;
        v = Math.round((qv(i, j) * (1 - tx) + qv(i + 1, j) * tx) * (1 - ty) + (qv(i, j + 1) * (1 - tx) + qv(i + 1, j + 1) * tx) * ty);
      } else v = q[Math.round(fy) * nx + Math.round(fx)];
      d[py * W + px] = lut[v] || 0;
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv.toDataURL('image/png');
}

/* ── frames cut by the server (/api/location/radar/frame) ─────────────────────────────────────
   A crop of one radar scan or forecast rain step: a JSON head (valid time, value encoding, cell size,
   the centre of its north-west cell on the grid) then one byte a cell, 255 = no data. Drawn into
   a lon/lat Mercator box the same way radarImage() is, with the Model Data page's colours. Used by
   the Location and home radar (LocationRadar), the Lightning page and the live stream. */

/** "2026-10-20T19:30:00+00:00" -> "20261020T1930", the server's radar file stamp. */
export const radarStamp = (iso) => iso.replace(/[-:]/g, '').slice(0, 13);

/** A lon/lat box reaching halfKm each way from a point. */
export function radarBox(lat, lon, halfKm) {
  const dLat = halfKm / 111.2, dLon = halfKm / (111.2 * Math.cos(lat * D));
  return { latMin: lat - dLat, latMax: lat + dLat, lonMin: lon - dLon, lonMax: lon + dLon };
}

/** The pixel height that keeps a Mercator box `W` wide undistorted. */
export const mercHeight = (box, W) => Math.round((W * (mercY(box.latMax) - mercY(box.latMin))) / ((box.lonMax - box.lonMin) * D));

export function parseRadarCrop(buf) {
  const dv = new DataView(buf);
  const n = dv.getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
  return { head, q: new Uint8Array(buf, 4 + n, head.nx * head.ny) };
}

/** Per output pixel: where it falls in a crop (top-left cell and bilinear weights). The same for
    every crop of the same shape, so callers keep it and reuse it frame to frame. */
export function radarCropMapping(head, box, W, H) {
  const idx = new Int32Array(W * H).fill(-1), tx = new Float32Array(W * H), ty = new Float32Array(W * H);
  const yt = mercY(box.latMax), yb = mercY(box.latMin);
  for (let py = 0; py < H; py++) {
    const lat = Math.atan(Math.sinh(yt - ((py + 0.5) / H) * (yt - yb))) / D;
    for (let px = 0; px < W; px++) {
      const lon = box.lonMin + ((px + 0.5) / W) * (box.lonMax - box.lonMin);
      const [x, y] = laea(lon, lat);
      const fx = (x - head.x0) / head.dx, fy = (head.y0 - y) / head.dx;
      const i = Math.floor(fx), j = Math.floor(fy);
      if (i < 0 || j < 0 || i >= head.nx - 1 || j >= head.ny - 1) continue;
      const k = py * W + px;
      idx[k] = j * head.nx + i; tx[k] = fx - i; ty[k] = fy - j;
    }
  }
  return { idx, tx, ty };
}

/** How wide the rain thins out along the edges of the UK's picture, as a share of its width (about 60 km), rather
    than being cut off in a straight line in the North Sea (23 Dec 2026). Along the top a third of that: Shetland
    is close to it. */
export const UK_EDGE = 0.045;
/* how much of a pixel's colour is left that near the edge of the picture (W x H) or of its crop (nx x ny cells) */
const edgeWeight = (fade, px, py, W, H, i, j, nx, ny) => Math.min(
  Math.min(px, W - 1 - px, H - 1 - py, 3 * py) / (fade * W), Math.min(i, nx - 2 - i, ny - 2 - j, 3 * j) / (fade * nx),
);
const thin = (c, w) => (c & 0xffffff) | (Math.round((c >>> 24) * Math.max(0, w)) << 24);

/** A crop painted through its mapping: resolves to an object URL of a PNG (revoke it when done).
    `type`: { crop, map } of the precipitation type at the same time (2 km: ECMWF's codes for the
    radar's analysis, the kind-and-strength bytes of a model's ptype), each pixel then in its kind's
    colours (rain in the radar's own). `fade`: UK_EDGE for the picture of the whole UK. */
export function paintRadarCrop(crop, map, W, H, type = null, fade = 0) {
  const { luts, famOf } = radarColours(crop.head, type?.crop.head);
  const lut = luts[0];
  const tq = type?.crop.q, tmap = type?.map, tnx = type?.crop.head.nx || 0;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(W, H);
  const out = new Uint32Array(img.data.buffer);
  const { q } = crop, { nx, ny } = crop.head;
  const qv = (k) => (q[k] === 255 ? 0 : q[k]);
  const faded = (c, k, i0) => {
    if (!fade || !c) return c;
    const w = edgeWeight(fade, k % W, Math.floor(k / W), W, H, i0 % nx, Math.floor(i0 / nx), nx, ny);
    return w < 1 ? thin(c, w) : c;
  };
  for (let k = 0; k < out.length; k++) {
    const i0 = map.idx[k];
    if (i0 < 0) continue;
    const tx = map.tx[k], ty = map.ty[k];
    const v = Math.round((qv(i0) * (1 - tx) + qv(i0 + 1) * tx) * (1 - ty) + (qv(i0 + nx) * (1 - tx) + qv(i0 + nx + 1) * tx) * ty);
    if (famOf && lut[v]) {
      const j0 = tmap.idx[k];
      const f = j0 < 0 ? 0 : famOf[tq[j0 + (tmap.tx[k] >= 0.5 ? 1 : 0) + (tmap.ty[k] >= 0.5 ? tnx : 0)]];
      out[k] = faded(luts[f][v], k, i0);
      continue;
    }
    out[k] = faded(lut[v], k, i0);
  }
  ctx.putImageData(img, 0, 0);
  return new Promise((ok) => cv.toBlob((bl) => ok(bl ? URL.createObjectURL(bl) : cv.toDataURL()), 'image/png'));
}

/* A crop's colours: one table a byte for the rain (the radar's scale) and, with a type crop, one for each kind
   (snow, sleet...), plus each type byte's kind. The same for every crop with the same encoding, so kept. */
const colourCache = new Map();
function radarColours(head, typeHead = null) {
  const key = `${head.lo}|${head.hi}|${head.scale}|${typeHead ? `${typeHead.lo}|${typeHead.hi}` : '-'}`;
  const hit = colourCache.get(key);
  if (hit) return hit;
  const sc = scaleFor('radar');
  const { lo, hi, scale } = head;
  const a = scale === 'sqrt' ? Math.sqrt(Math.max(lo, 0)) : lo, b = scale === 'sqrt' ? Math.sqrt(hi) : hi;
  const luts = [];
  for (let f = 0; f < (typeHead ? RADAR_FAMILIES.length : 1); f++) {
    const lut = new Uint32Array(256);
    for (let v = 0; v < 255; v++) {
      const val = scale === 'sqrt' ? (a + (v / 254) * (b - a)) ** 2 : a + (v / 254) * (b - a);
      const c = f ? familyColour(f, val) : colourAt(sc, val);
      if (c) lut[v] = (c[3] << 24) | (c[2] << 16) | (c[1] << 8) | c[0];
    }
    luts.push(lut);
  }
  /* each type cell's family (its nearest cell to each pixel: a type is never blended) */
  let famOf = null;
  if (typeHead) {
    const th = typeHead;
    famOf = new Uint8Array(256);
    for (let q = 0; q < 255; q++) {
      const v = Math.round(th.lo + (q / 254) * (th.hi - th.lo));
      famOf[q] = th.hi > 12 ? (v >= 1 && v <= 252 ? Math.floor((v - 1) / 63) : 0) : PTYPE_FAMILY[v] ?? 0;
    }
  }
  const out = { luts, famOf };
  if (colourCache.size > 16) colourCache.clear();
  colourCache.set(key, out);
  return out;
}

/* ── drawn straight into a picture (the app's Radar tab, 17 Nov 2026: "basically instant") ──────────────
   paintRadarCrop needs a mapping worked out for every pixel (1.5 million projections, a quarter of a second
   on a phone for each shape of crop) and then a PNG made and read back for each frame. Here each pixel's place
   on the display grid comes from a coarse net of projected points, every 8 px (the projection is smooth: under
   3 m off anywhere on the UK's map, against 1 km cells), and the crop is read as the picture is filled, about
   20 ms a frame, with nothing kept but the net. */
const NET = 8;
let netCache = null;
function projectedNet(box, W, H) {
  const key = `${box.latMin}|${box.latMax}|${box.lonMin}|${box.lonMax}|${W}|${H}`;
  if (netCache?.key === key) return netCache;
  const nx = Math.ceil(W / NET) + 1, ny = Math.ceil(H / NET) + 1;
  const xs = new Float64Array(nx * ny), ys = new Float64Array(nx * ny);
  const yt = mercY(box.latMax), yb = mercY(box.latMin);
  for (let r = 0; r < ny; r++) {
    const lat = Math.atan(Math.sinh(yt - ((r * NET + 0.5) / H) * (yt - yb))) / D;
    for (let c = 0; c < nx; c++) {
      const [x, y] = laea(box.lonMin + ((c * NET + 0.5) / W) * (box.lonMax - box.lonMin), lat);
      xs[r * nx + c] = x; ys[r * nx + c] = y;
    }
  }
  netCache = { key, nx, xs, ys };
  return netCache;
}

/** A crop (and its precipitation type, a crop too, or null) drawn into `img`, an ImageData covering the lon/lat
    Mercator `box`; every pixel is written, so one ImageData can be used for frame after frame. `fade` as above. */
export function drawRadarFrame(img, crop, box, type = null, fade = 0) {
  const W = img.width, H = img.height;
  const N = projectedNet(box, W, H), nn = N.nx;
  const { luts, famOf } = radarColours(crop.head, type?.head);
  const lut = luts[0];
  const out = new Uint32Array(img.data.buffer);
  const { q, head } = crop, nx = head.nx, ny = head.ny, inv = 1 / head.dx, x0 = head.x0, y0 = head.y0;
  const tq = famOf ? type.q : null, th = type?.head;
  const tnx = th?.nx || 0, tny = th?.ny || 0, tinv = th ? 1 / th.dx : 0, tx0 = th?.x0 || 0, ty0 = th?.y0 || 0;
  const rx = new Float64Array(nn), ry = new Float64Array(nn);
  for (let py = 0; py < H; py++) {
    /* this row of the net, between the two net rows round it */
    const r = Math.floor(py / NET), v = (py - r * NET) / NET;
    for (let c = 0; c < nn; c++) {
      const a = r * nn + c, b = a + nn;
      rx[c] = N.xs[a] + (N.xs[b] - N.xs[a]) * v;
      ry[c] = N.ys[a] + (N.ys[b] - N.ys[a]) * v;
    }
    for (let px = 0, k = py * W; px < W; px++, k++) {
      const c = (px / NET) | 0, u = (px - c * NET) / NET;
      const x = rx[c] + (rx[c + 1] - rx[c]) * u, y = ry[c] + (ry[c + 1] - ry[c]) * u;
      const fx = (x - x0) * inv, fy = (y0 - y) * inv;
      const i = Math.floor(fx), j = Math.floor(fy);
      if (i < 0 || j < 0 || i >= nx - 1 || j >= ny - 1) { out[k] = 0; continue; }
      const tx = fx - i, ty = fy - j, o = j * nx + i;
      let a0 = q[o], a1 = q[o + 1], a2 = q[o + nx], a3 = q[o + nx + 1];
      if (a0 === 255) a0 = 0;
      if (a1 === 255) a1 = 0;
      if (a2 === 255) a2 = 0;
      if (a3 === 255) a3 = 0;
      const val = Math.round((a0 * (1 - tx) + a1 * tx) * (1 - ty) + (a2 * (1 - tx) + a3 * tx) * ty);
      let col = lut[val];
      if (col && tq) {
        const gx = (x - tx0) * tinv, gy = (ty0 - y) * tinv;
        const ti = Math.floor(gx), tj = Math.floor(gy);
        if (ti >= 0 && tj >= 0 && ti < tnx - 1 && tj < tny - 1) {
          const f = famOf[tq[tj * tnx + ti + (gx - ti >= 0.5 ? 1 : 0) + (gy - tj >= 0.5 ? tnx : 0)]];
          if (f) col = luts[f][val];
        }
      }
      if (fade && col) {
        const w = edgeWeight(fade, px, py, W, H, i, j, nx, ny);
        if (w < 1) col = thin(col, w);
      }
      out[k] = col;
    }
  }
}

/** The UK and Ireland, as the server's scope=uk crop covers them (the radar coarsened to 2 km). */
export const UK_RADAR_VIEW = { lat: 54.8, lon: -4.0, halfKm: 690 };

let ukMapping = null;   // { key, map }: the projection is the same for every scan, so it is worked out once
/** The newest Met Office radar scan over the UK and Ireland, ready for an L.imageOverlay:
    { url (object URL: revoke it when replaced), bounds, valid } or null when there is none. */
export async function newestUkRadar({ signal, width = 900 } = {}) {
  const index = await fetch('/api/location/radar', { signal }).then((r) => r.json());
  const valid = index?.past?.[index.past.length - 1];
  if (!valid) return null;
  const buf = await fetch(`/api/location/radar/frame?src=radar&t=${radarStamp(valid)}&scope=uk`, { signal })
    .then((r) => (r.ok ? r.arrayBuffer() : null));
  if (!buf) return null;
  const crop = parseRadarCrop(buf);
  const box = radarBox(UK_RADAR_VIEW.lat, UK_RADAR_VIEW.lon, UK_RADAR_VIEW.halfKm);
  const H = mercHeight(box, width);
  const key = `${crop.head.x0}|${crop.head.y0}|${crop.head.dx}|${crop.head.nx}|${crop.head.ny}|${width}`;
  if (ukMapping?.key !== key) ukMapping = { key, map: radarCropMapping(crop.head, box, width, H) };
  const url = await paintRadarCrop(crop, ukMapping.map, width, H);
  return { url, valid, bounds: [[box.latMin, box.lonMin], [box.latMax, box.lonMax]] };
}

/** Drop-in for the studios' old RainViewer layer: the newest radar, placed with the studio's
    own projectPt over `bbox`, in an SVG of the studio's view size. */
export function UKRadarLayer({ opacity = 0.88, bbox, projectPt, viewW, viewH, smooth = true }) {
  const [img, setImg] = useState(null);
  const key = `${bbox.lonMin}-${bbox.lonMax}-${bbox.latMin}-${bbox.latMax}-${smooth}`;
  useEffect(() => {
    const ac = new AbortController();
    (async () => {
      try {
        const f = await latestRadar(ac.signal);
        if (!f) return;
        const [x0, y0] = projectPt(bbox.lonMin, bbox.latMax), [x1, y1] = projectPt(bbox.lonMax, bbox.latMin);
        const km = (bbox.lonMax - bbox.lonMin) * 111.3 * Math.cos(((bbox.latMin + bbox.latMax) / 2) * D);
        const W = Math.max(300, Math.min(1600, Math.round(km * 1.6)));
        const H = Math.round(W * (y1 - y0) / Math.max(1e-6, x1 - x0));
        setImg({ url: radarImage(f, bbox, W, H, smooth), x: x0, y: y0, w: x1 - x0, h: y1 - y0, valid: f.head.valid });
      } catch { /* radar unavailable: no overlay */ }
    })();
    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (!img) return null;
  return (
    <svg viewBox={`0 0 ${viewW} ${viewH}`} preserveAspectRatio="xMidYMid meet"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}>
      <image href={img.url} x={img.x} y={img.y} width={img.w} height={img.h} opacity={opacity} preserveAspectRatio="none" />
    </svg>
  );
}
