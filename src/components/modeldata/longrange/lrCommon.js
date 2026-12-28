/* Long range (1.10 update, 10 Dec 2026): what the long-range charts and maps share. The grids the server sends
   (tools/modeldata/mdata/seasonal.py, lr_gefs.py, lr_drivers.py) are bytes 0-250 across a stated range, 255 = no
   value, rows north to south; every map here is drawn on a canvas by one function, so what is on the screen and
   what is downloaded (PNG, GIF, MP4) is the same picture. */
import { geoAzimuthalEqualArea, geoPath } from 'd3-geo';
import { contours } from 'd3-contour';

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const MON3 = MONTHS.map((m) => m.slice(0, 3));
export const ymName = (ym) => MONTHS[+ym.slice(4) - 1];
export const ymShort = (ym) => MON3[+ym.slice(4) - 1];
export const ymLong = (ym) => `${MONTHS[+ym.slice(4) - 1]} ${ym.slice(0, 4)}`;
export const DAY = 86400e3;
export const dayMs = (d) => Date.parse(d.length <= 10 ? `${d}T00:00:00Z` : d.replace(/Z$/, ':00Z').replace(/:00:00Z$/, ':00Z'));
export const fmtDay = (ms) => new Date(ms).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' });
export const fmtDayLong = (ms) => new Date(ms).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
export const issuedText = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' }) : '');
export const sign = (x, d = 1) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(d)}`;

/* ── the grids ── */
export function decode(b64) {
  const s = atob(b64);
  const a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return a;
}
/* a grid's value (in its own units) at a place: bilinear, the nearest cell with a value at a coast */
export function sampler(g, b64, lo, hi, reach = 2) {
  if (!b64) return () => null;
  const a = decode(b64);
  const none = g.none ?? 255, scale = g.scale ?? 250;
  const val = (j, i) => (j < 0 || i < 0 || j >= g.ny || i >= g.nx || a[j * g.nx + i] === none ? null : lo + (a[j * g.nx + i] / scale) * (hi - lo));
  return (lat, lon) => {
    const x = (lon - g.lon0) / g.d, y = (g.lat0 - lat) / g.d;
    const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
    let s = 0, w = 0;
    for (const [dj, di, ww] of [[0, 0, (1 - fx) * (1 - fy)], [0, 1, fx * (1 - fy)], [1, 0, (1 - fx) * fy], [1, 1, fx * fy]]) {
      const v = val(j + dj, i + di);
      if (v != null && ww > 0) { s += v * ww; w += ww; }
    }
    if (w > 0.2) return s / w;
    for (let r = 1; r <= reach; r++) {
      let best = null, bd = 1e9;
      for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        const v = val(Math.round(y) + dj, Math.round(x) + di);
        if (v != null && dj * dj + di * di < bd) { bd = dj * dj + di * di; best = v; }
      }
      if (best != null) return best;
    }
    return null;
  };
}
/* a grid as numbers (NaN = none), for contours */
export function gridValues(g, b64, lo, hi) {
  const a = decode(b64);
  const out = new Float64Array(a.length);
  for (let k = 0; k < a.length; k++) out[k] = a[k] === (g.none ?? 255) ? NaN : lo + (a[k] / (g.scale ?? 250)) * (hi - lo);
  return out;
}

/* ── colours ── */
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
export function mix(a, b, f) {
  const A = Array.isArray(a) ? a : hex(a), B = Array.isArray(b) ? b : hex(b);
  return A.map((x, i) => Math.round(x + (B[i] - x) * Math.max(0, Math.min(1, f))));
}
export const rgb = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;
/* a diverging scale through a light middle: v/span from -1 to 1, low and high each a ramp of colours */
export function diverging(lowRamp, highRamp, mid = '#F4F4F6') {
  const ramp = (r, f) => {
    const cs = [mid, ...r];
    const x = Math.min(1, Math.max(0, f)) * (cs.length - 1);
    const k = Math.min(cs.length - 2, Math.floor(x));
    return mix(cs[k], cs[k + 1], x - k);
  };
  return (f) => (f >= 0 ? ramp(highRamp, f) : ramp(lowRamp, -f));
}
export const PAL = {
  t: diverging(['#9CC3EA', '#3778BD', '#1D3F8A'], ['#F4B8A2', '#D6604D', '#8E1B2E']),
  p: diverging(['#D9BC93', '#A66E3A', '#5F3F21'], ['#A9DCCE', '#3E9C8A', '#145E68']),
  w: diverging(['#EBDB9B', '#B89A3A', '#7A6420'], ['#D7C7EA', '#8B5BB5', '#55257E']),
  m: diverging(['#B9C6F0', '#5168C9', '#24338A'], ['#F7D29B', '#E08B3A', '#9C4A12']),
  z: diverging(['#B5D2F0', '#4A7FC7', '#1E3E83'], ['#F6C1A6', '#D86A48', '#8C2618']),
  sst: diverging(['#A9CBEB', '#4B86C6', '#1C4A8E'], ['#F7C3A4', '#DE6E4B', '#93241A']),
};

/* ── outlines (the 1:50m world, loaded once) ── */
let outlines = null;
let waiting = null;
export function loadOutlines() {
  if (outlines) return Promise.resolve(outlines);
  if (!waiting) {
    waiting = Promise.all([import('topojson-client'), import('world-atlas/countries-50m.json')]).then(([tc, w]) => {
      const topo = w.default || w;
      outlines = { countries: tc.mesh(topo, topo.objects.countries, (a, b) => a !== b), land: tc.feature(topo, topo.objects.land || topo.objects.countries) };
      return outlines;
    });
  }
  return waiting;
}
export const getOutlines = () => outlines;
/** Which points of a small picture of a map are land: (x, y) => true or false. Null until the outlines are in: the map is drawn without them too. */
export function landIn(proj, W, H) {
  if (!outlines) return null;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.beginPath(); geoPath(proj, g)(outlines.land); g.fill();
  const { data } = g.getImageData(0, 0, W, H);
  return (x, y) => data[(y * W + x) * 4 + 3] > 127;
}

/* ── the map views ── */
export const VIEWS = {
  uk: { label: 'UK', box: [-11, 49.3, 2.6, 61] },
  eu: { label: 'Europe', box: [-24, 35, 44, 71] },
  atl: { label: 'Atlantic and Europe', box: [-55, 30, 40, 73] },
  sst: { label: 'North Atlantic', box: [-66, 22, 28, 70] },
  ukseas: { label: 'Round the UK', box: [-17, 48.5, 12, 61.5] },
  /* the weekly maps' own: the widest frames their data (60W-45E, 28-75N) fills to every corner; at: centre and width (radians) */
  weu: { label: 'Europe', box: [-34, 32, 44, 66], at: [5, 50, 0.65] },
  watl: { label: 'Atlantic and Europe', box: [-59, 29, 43, 70], at: [-8, 51, 0.79] },
  /* the monthly outlooks': the widest square their data (25W-45E, 34-72N) fills to every corner */
  seu: { label: 'Europe', box: [-14, 36, 32, 66], at: [9, 51, 0.53] },
};
export function projFor(view, W, H, pad = 0) {
  const { box: [x0, y0, x1, y1], at } = VIEWS[view];
  if (at) return geoAzimuthalEqualArea().rotate([-at[0], -at[1]]).scale((W - 2 * pad) / at[2]).translate([W / 2, H / 2]);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const pts = [];
  for (let k = 0; k <= 8; k++) {
    pts.push([x0 + ((x1 - x0) * k) / 8, y0], [x0 + ((x1 - x0) * k) / 8, y1], [x0, y0 + ((y1 - y0) * k) / 8], [x1, y0 + ((y1 - y0) * k) / 8]);
  }
  return geoAzimuthalEqualArea().rotate([-cx, -cy]).fitExtent([[pad, pad], [W - pad, H - pad]], { type: 'MultiPoint', coordinates: pts });
}

/* Draw one map into (x, y, W, H) of a canvas:
     layer     { value(lat, lon) -> number | null, colour(v) -> [r, g, b], landOnly }
     lines     [{ values (Float64Array, grid order), grid, step, colour, width, label(v), hide(lat, lon), seaOnly }] contour lines
     place     { lat, lon } a marker
   The field is drawn at a third of the pixels and smoothed up (the grids are 1 degree). */
export function drawMap(ctx, x, y, W, H, { view, light, layer, lines = [], place, proj: given, step = 3 }) {
  const proj = given || projFor(view, W, H);
  const o = getOutlines();
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
  ctx.fillStyle = light ? '#DCE6F0' : '#0B1626';
  ctx.fillRect(0, 0, W, H);
  if (o) {                                                       // the land, quietly, under the field
    ctx.beginPath(); geoPath(proj, ctx)(o.land);
    ctx.fillStyle = light ? '#EEF0EC' : '#18222F'; ctx.fill();
  }
  if (layer) {
    const w = Math.ceil(W / step), h = Math.ceil(H / step);
    const img = new ImageData(w, h);
    for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
      const ll = proj.invert([px * step + step / 2, py * step + step / 2]);
      if (!ll) continue;
      const v = layer.value(ll[1], ll[0]);
      if (v == null || Number.isNaN(v)) continue;
      const c = layer.colour(v);
      const k = (py * w + px) * 4;
      img.data[k] = c[0]; img.data[k + 1] = c[1]; img.data[k + 2] = c[2]; img.data[k + 3] = 238;
    }
    const off = document.createElement('canvas');
    off.width = w; off.height = h;
    off.getContext('2d').putImageData(img, 0, 0);
    ctx.save();
    if (layer.landOnly && o) { ctx.beginPath(); geoPath(proj, ctx)(o.land); ctx.clip(); }
    if (layer.seaOnly && o) { ctx.beginPath(); ctx.rect(0, 0, W, H); geoPath(proj, ctx)(o.land); ctx.clip('evenodd'); }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(off, 0, 0, w * step, h * step);
    ctx.restore();
  }
  if (o) {
    const path = geoPath(proj, ctx);
    ctx.beginPath(); path(o.land);
    ctx.strokeStyle = light ? 'rgba(20,30,45,0.8)' : 'rgba(255,255,255,0.8)'; ctx.lineWidth = Math.max(0.9, W / 700); ctx.stroke();
    ctx.beginPath(); path(o.countries);
    ctx.strokeStyle = light ? 'rgba(20,30,45,0.4)' : 'rgba(255,255,255,0.35)'; ctx.lineWidth = Math.max(0.6, W / 1100); ctx.stroke();
  }
  for (const L of lines) {
    ctx.save();
    if (L.seaOnly && o) { ctx.beginPath(); ctx.rect(0, 0, W, H); geoPath(proj, ctx)(o.land); ctx.clip('evenodd'); }
    const tags = drawContours(ctx, proj, L, W);
    ctx.restore();
    drawTags(ctx, tags, L.colour, W);                         // over the coast too: cut off at it they could not be read
  }
  if (place?.lat != null) {
    const p = proj([place.lon, place.lat]);
    if (p) {
      ctx.beginPath(); ctx.arc(p[0], p[1], Math.max(5, W / 90), 0, Math.PI * 2);
      ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = '#111'; ctx.stroke();
    }
  }
  ctx.restore();
  return proj;
}

function drawContours(ctx, proj, L, W) {
  const { values, grid: g, step, colour, width = 1.2, label } = L;
  let lo = Infinity, hi = -Infinity;
  for (const v of values) if (!Number.isNaN(v)) { if (v < lo) lo = v; if (v > hi) hi = v; }
  if (!Number.isFinite(lo)) return [];
  const th = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) th.push(v);
  const filled = Float64Array.from(values, (v) => (Number.isNaN(v) ? lo - step : v));
  const cs = contours().size([g.nx, g.ny]).thresholds(th)(filled);
  const path = geoPath(proj, ctx);
  ctx.save();
  ctx.strokeStyle = colour; ctx.lineWidth = width * Math.max(1, W / 800); ctx.lineJoin = 'round';
  const labels = [];
  /* on the sea's maps, a line round a single box is a scrap: too small to be one */
  const scrap = (seg) => {
    const xy = L.seaOnly ? seg.map(proj).filter(Boolean) : [], ext = (k) => Math.max(...xy.map((q) => q[k])) - Math.min(...xy.map((q) => q[k]));
    return xy.length > 0 && Math.max(ext(0), ext(1)) < W / 20;
  };
  for (const c of cs) {
    let lines = [];
    for (const poly of c.coordinates) for (const ring of poly) {
      const pts = ring.map(([gx, gy]) => [g.lon0 + (gx - 0.5) * g.d, g.lat0 - (gy - 0.5) * g.d]);
      // the edge of the grid is not a line
      const inner = pts.filter(([lon, lat]) => lon > g.lon0 + 0.6 && lon < g.lon0 + (g.nx - 1.6) * g.d && lat < g.lat0 - 0.6 && lat > g.lat0 - (g.ny - 1.6) * g.d);
      if (inner.length < 4) continue;
      let seg = [];
      for (const p of pts) {
        const ok = p[0] > g.lon0 + 0.6 && p[0] < g.lon0 + (g.nx - 1.6) * g.d && p[1] < g.lat0 - 0.6 && p[1] > g.lat0 - (g.ny - 1.6) * g.d && !L.hide?.(p[1], p[0]);
        if (ok) seg.push(p); else if (seg.length) { if (seg.length > 2) lines.push(seg); seg = []; }
      }
      if (seg.length > 2) lines.push(seg);
    }
    lines = lines.filter((seg) => !scrap(seg));
    if (!lines.length) continue;
    ctx.beginPath(); path({ type: 'MultiLineString', coordinates: lines }); ctx.stroke();
    if (label) {
      const longest = lines.reduce((a, b) => (b.length > a.length ? b : a));
      const p = proj(longest[Math.floor(longest.length / 2)]);
      if (p && p[0] > 20 && p[1] > 14 && p[0] < W - 20) labels.push([p, label(c.value)]);
    }
  }
  ctx.restore();
  return labels;
}
/* the lines' numbers, each in the middle of its longest line */
function drawTags(ctx, tags, colour, W) {
  if (!tags.length) return;
  ctx.save();
  ctx.font = `700 ${Math.round(Math.max(10, W / 70))}px system-ui, -apple-system, Segoe UI, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  const placed = [];
  for (const [p, txt] of tags) {
    if (placed.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < W / 14)) continue;
    placed.push(p);
    ctx.lineWidth = 3; ctx.strokeStyle = /^#[C-F]/i.test(colour) ? 'rgba(10,17,29,0.85)' : 'rgba(255,255,255,0.9)'; ctx.strokeText(txt, p[0], p[1]);
    ctx.fillStyle = colour; ctx.fillText(txt, p[0], p[1]);
  }
  ctx.restore();
}

/* a key on a canvas: a bar of colours and its labels */
export function drawKey(ctx, x, y, w, { colour, from, to, labels, title, light, h = 14 }) {
  ctx.save();
  const n = 120;
  for (let k = 0; k < n; k++) {
    const v = from + ((to - from) * (k + 0.5)) / n;
    ctx.fillStyle = rgb(colour(v));
    ctx.fillRect(x + (w * k) / n, y, w / n + 0.6, h);
  }
  ctx.strokeStyle = light ? 'rgba(11,26,49,0.25)' : 'rgba(255,255,255,0.3)'; ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  const fs = Math.max(11, Math.round(w / 48));
  ctx.font = `650 ${fs}px system-ui, -apple-system, Segoe UI, sans-serif`;
  ctx.fillStyle = light ? '#24324A' : '#E3EAF4';
  ctx.textBaseline = 'top';
  for (const [v, txt] of labels) {
    const px = x + ((v - from) / (to - from)) * w;
    ctx.textAlign = px < x + 30 ? 'left' : px > x + w - 30 ? 'right' : 'center';
    ctx.fillText(txt, px, y + h + 5);
  }
  if (title) { ctx.textAlign = 'left'; ctx.textBaseline = 'bottom'; ctx.font = `750 ${fs}px system-ui, -apple-system, Segoe UI, sans-serif`; ctx.fillText(title, x, y - 5); }
  ctx.restore();
}

/* a React chart (SVG) drawn into a box of an export, as large as fits */
/** A chart of a picture is drawn this high, and as wide as its place in the picture needs to be filled (so its lettering comes out large). */
export const CHART_H = 430;
export const chartWidth = (box) => Math.round(Math.max(1000, Math.min(1400, (CHART_H * box.w) / box.h)));
export async function drawChart(ctx, box, element) {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const img = await svgImage(renderToStaticMarkup(element));
  const k = Math.min(box.w / img.width, box.h / img.height);
  const w = img.width * k, h = img.height * k;
  ctx.drawImage(img, box.x + (box.w - w) / 2, box.y + (box.h - h) / 2, w, h);
}

/* an SVG (its markup) as an image, for drawing a chart into an export */
export function svgImage(markup) {
  return new Promise((res, rej) => {
    /* the chart's own <svg> (a component may wrap it in a box), at its viewBox size, in the site's font */
    let src = markup.slice(markup.indexOf('<svg'), markup.lastIndexOf('</svg>') + 6);
    const vb = /viewBox="([\d.\s-]+)"/.exec(src);
    const [, , vw, vh] = vb ? vb[1].trim().split(/\s+/).map(Number) : [0, 0, 800, 500];
    const open = src.slice(0, src.indexOf('>') + 1);               // the root tag: its own size, style and font give way
    const font = /\sfont-family="([^"]*)"/.exec(open)?.[1] || "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
    const root = open.replace(/\s(width|height|style|font-family)="[^"]*"/g, '').replace(/^<svg/, `<svg width="${vw}" height="${vh}" font-family="${font}"`);
    src = root + src.slice(open.length);
    if (!/^<svg[^>]*xmlns=/.test(src)) src = src.replace(/^<svg/, '<svg xmlns="http://www.w3.org/2000/svg"');
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('The chart could not be drawn.'));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(src)}`;
  });
}
