/* The Ensemble view's graphs, drawn on a canvas (10 Dec 2026): the same drawing on screen and in every download
   (a picture, a GIF, a video), so what is saved is what was seen. Each takes a box to draw in and returns how to
   turn a place across it back into a time, for the pointer.

   plume    every member through the run, the control and the average, and the middle half and the middle 80 %
            of the members as two shaded bands
   chance   the share of the members past a threshold through the run (0-100 %)
   share    the weather patterns: one bar a day, split by how many members have each pattern
   patternMap  the members' average 500 hPa height for a day: its difference from normal in colour, its lines (or
            the average sea-level pressure's) over the coasts

   `upto` draws a graph as far as one time only (the animations' frames); every number drawn is the true value at
   the time it names, never one counting up to it. */
import { contours } from 'd3-contour';
import { FONT, fmtValue } from '@/lib/modelViewer';
import { dateTimeWords, dateWords } from '@/lib/dateFmt';
import { fromGrid, memberColour, toGrid } from '@/lib/ensembleData';

const HOUR = 3600e3;
export const LONDON = 'Europe/London';
export const whenWords = (ms) => dateTimeWords(ms, 'en-GB', { timeZone: LONDON, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).replace(',', '');
export const dayWords = (ms) => dateWords(ms, 'en-GB', { timeZone: LONDON, weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');

/** The colours a graph uses, from the page's theme (t) or just light/dark. */
export function palette(light, accent) {
  return light
    ? { light: true, ink: '#0B1A31', ink2: 'rgba(11,26,49,0.64)', faint: 'rgba(11,26,49,0.42)', line: 'rgba(11,26,49,0.1)', accent: accent || '#0A6FDB',
      band1: 'rgba(10,111,219,0.11)', band2: 'rgba(10,111,219,0.22)', bg: '#FFFFFF', plate: '#F4F7FB', halo: 'rgba(255,255,255,0.92)' }
    : { light: false, ink: '#F5F8FC', ink2: 'rgba(228,236,247,0.7)', faint: 'rgba(228,236,247,0.44)', line: 'rgba(255,255,255,0.12)', accent: accent || '#4DA3FF',
      band1: 'rgba(77,163,255,0.13)', band2: 'rgba(77,163,255,0.26)', bg: '#0E1624', plate: '#141E30', halo: 'rgba(6,10,18,0.85)' };
}

const niceStep = (span, n) => {
  const rough = span / n, mag = 10 ** Math.floor(Math.log10(rough || 1));
  return [1, 2, 2.5, 5, 10].map((k) => k * mag).find((k) => k >= rough) || rough;
};
const font = (ctx, size, weight = 600) => { ctx.font = `${weight} ${size}px ${FONT}`; };

/* the frame both graphs share: a value axis on the left, the days along the bottom */
function axes(ctx, box, times, y0, y1, P, s, fmtTick, unitText) {
  const L = box.x + 46 * s, R = box.x + box.w - 10 * s, T = box.y + 12 * s, B = box.y + box.h - 24 * s;
  const t0 = times[0], t1 = times[times.length - 1];
  const X = (ms) => L + ((ms - t0) / Math.max(1, t1 - t0)) * (R - L);
  const Y = (v) => T + ((y1 - v) / (y1 - y0 || 1)) * (B - T);
  ctx.save();
  ctx.lineWidth = 1 * s;
  const tick = niceStep(y1 - y0, Math.max(3, Math.round((B - T) / (42 * s))));
  font(ctx, 11 * s, 560);
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  for (let y = Math.ceil(y0 / tick - 1e-9) * tick; y <= y1 + 1e-9; y += tick) {
    const yy = Y(y);
    ctx.strokeStyle = P.line; ctx.beginPath(); ctx.moveTo(L, yy); ctx.lineTo(R, yy); ctx.stroke();
    ctx.fillStyle = P.ink2; ctx.fillText(fmtTick(Math.round(y * 1000) / 1000), L - 6 * s, yy);
  }
  if (unitText) { font(ctx, 10 * s, 650); ctx.fillStyle = P.faint; ctx.textAlign = 'right'; ctx.textBaseline = 'top'; ctx.fillText(unitText, L - 6 * s, box.y); }
  /* the days: a line at each midnight (London), the day's name between */
  const days = [];
  for (let d = Math.ceil(t0 / 864e5) * 864e5; d <= t1; d += 864e5) days.push(d);
  const every = Math.max(1, Math.ceil(days.length / Math.max(2, Math.floor((R - L) / (62 * s)))));
  font(ctx, 10.5 * s, 600);
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  days.forEach((d, i) => {
    const x = X(d);
    ctx.strokeStyle = P.line; ctx.beginPath(); ctx.moveTo(x, T); ctx.lineTo(x, B); ctx.stroke();
    if (i % every === 0 && x + 30 * s < R) { ctx.fillStyle = P.ink2; ctx.fillText(dateWords(d + 12 * HOUR, 'en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric' }), x + 3 * s, B + 16 * s); }
  });
  ctx.restore();
  const index = (px) => {
    const ms = t0 + Math.max(0, Math.min(1, (px - L) / (R - L))) * (t1 - t0);
    let best = 0;
    for (let i = 1; i < times.length; i++) if (Math.abs(times[i] - ms) < Math.abs(times[best] - ms)) best = i;
    return best;
  };
  return { L, R, T, B, X, Y, index };
}
function path(ctx, times, vals, X, Y, upto) {
  ctx.beginPath();
  let pen = false;
  for (let i = 0; i < vals.length; i++) {
    if (upto != null && i > upto) break;
    const v = vals[i];
    if (v == null) { pen = false; continue; }
    if (pen) ctx.lineTo(X(times[i]), Y(v)); else { ctx.moveTo(X(times[i]), Y(v)); pen = true; }
  }
}
function band(ctx, times, lo, hi, X, Y, upto, fill) {
  /* each unbroken stretch of the band filled on its own */
  let i = 0;
  const end = upto == null ? times.length - 1 : Math.min(upto, times.length - 1);
  while (i <= end) {
    while (i <= end && (lo[i] == null || hi[i] == null)) i++;
    const a = i;
    while (i <= end && lo[i] != null && hi[i] != null) i++;
    const b = i - 1;
    if (b > a) {
      ctx.beginPath();
      for (let k = a; k <= b; k++) { if (k === a) ctx.moveTo(X(times[k]), Y(hi[k])); else ctx.lineTo(X(times[k]), Y(hi[k])); }
      for (let k = b; k >= a; k--) ctx.lineTo(X(times[k]), Y(lo[k]));
      ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
    }
  }
}

/** Every member through the run. g: { times, members, control, mean, spread, unit, digits }; o: { who, upto, cursor, nowMs, s } */
export function drawPlume(ctx, box, g, P, o = {}) {
  const s = o.s || 1;
  let lo = Infinity, hi = -Infinity;
  const look = (v) => { if (v != null) { if (v < lo) lo = v; if (v > hi) hi = v; } };
  for (const m of g.members) m.forEach(look);
  (g.control || []).forEach(look);
  if (!Number.isFinite(lo) || g.times.length < 2) return null;
  if (g.floor != null) lo = Math.min(lo, g.floor);
  const pad = (hi - lo) * 0.07 || 1;
  const y0 = g.floor != null && lo >= g.floor ? g.floor : lo - pad, y1 = hi + pad;
  const A = axes(ctx, box, g.times, y0, y1, P, s, (v) => String(v), g.unit);
  const { X, Y, T, B, L, R } = A;
  ctx.save();
  ctx.beginPath(); ctx.rect(L, T - 2 * s, R - L, B - T + 4 * s); ctx.clip();
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  if (g.spread) {
    band(ctx, g.times, g.spread.p10, g.spread.p90, X, Y, o.upto, P.band1);
    band(ctx, g.times, g.spread.p25, g.spread.p75, X, Y, o.upto, P.band2);
  }
  ctx.lineWidth = 1 * s;
  g.members.forEach((m, i) => {
    if (o.who === i + 1) return;
    ctx.strokeStyle = memberColour(i + 1, P.light, 0.5);
    path(ctx, g.times, m, X, Y, o.upto); ctx.stroke();
  });
  if (g.mean) { ctx.lineWidth = 3 * s; ctx.strokeStyle = P.accent; path(ctx, g.times, g.mean, X, Y, o.upto); ctx.stroke(); }
  if (g.control) {
    ctx.lineWidth = 2.3 * s; ctx.strokeStyle = P.ink; ctx.setLineDash(o.who === 'ctl' ? [] : [7 * s, 4 * s]);
    path(ctx, g.times, g.control, X, Y, o.upto); ctx.stroke(); ctx.setLineDash([]);
  }
  if (typeof o.who === 'number' && g.members[o.who - 1]) {
    ctx.lineWidth = 2.8 * s; ctx.strokeStyle = memberColour(o.who, P.light, 1);
    path(ctx, g.times, g.members[o.who - 1], X, Y, o.upto); ctx.stroke();
  }
  ctx.restore();
  marks(ctx, A, g.times, P, o);
  return A;
}

/** The chance of a threshold through the run. c: { times, pct } */
export function drawChance(ctx, box, c, P, o = {}) {
  const s = o.s || 1;
  if (c.times.length < 2) return null;
  const A = axes(ctx, box, c.times, 0, 100, P, s, (v) => `${v}%`, null);
  const { X, Y, T, B, L, R } = A;
  ctx.save();
  ctx.beginPath(); ctx.rect(L, T - 2 * s, R - L, B - T + 4 * s); ctx.clip();
  /* the area under the line, then the line */
  let i = 0;
  const end = o.upto == null ? c.times.length - 1 : Math.min(o.upto, c.times.length - 1);
  while (i <= end) {
    while (i <= end && c.pct[i] == null) i++;
    const a = i;
    while (i <= end && c.pct[i] != null) i++;
    const b = i - 1;
    if (b >= a) {
      ctx.beginPath(); ctx.moveTo(X(c.times[a]), Y(0));
      for (let k = a; k <= b; k++) ctx.lineTo(X(c.times[k]), Y(c.pct[k]));
      ctx.lineTo(X(c.times[b]), Y(0)); ctx.closePath();
      ctx.fillStyle = P.band2; ctx.fill();
    }
  }
  ctx.lineWidth = 2.6 * s; ctx.lineJoin = 'round'; ctx.strokeStyle = P.accent;
  path(ctx, c.times, c.pct, X, Y, o.upto); ctx.stroke();
  ctx.restore();
  marks(ctx, A, c.times, P, o);
  return A;
}

/* the time on the map (dashed) and the time pointed at (solid) */
function marks(ctx, A, times, P, o) {
  const s = o.s || 1;
  ctx.save();
  ctx.lineWidth = 1.4 * s;
  if (o.nowMs != null && o.nowMs >= times[0] && o.nowMs <= times[times.length - 1] && o.upto == null) {
    ctx.strokeStyle = P.ink; ctx.globalAlpha = 0.6; ctx.setLineDash([3 * s, 3 * s]);
    ctx.beginPath(); ctx.moveTo(A.X(o.nowMs), A.T); ctx.lineTo(A.X(o.nowMs), A.B); ctx.stroke();
  }
  ctx.setLineDash([]); ctx.globalAlpha = 1;
  if (o.cursor != null && times[o.cursor] != null) {
    ctx.strokeStyle = P.accent; ctx.lineWidth = 1.6 * s;
    ctx.beginPath(); ctx.moveTo(A.X(times[o.cursor]), A.T); ctx.lineTo(A.X(times[o.cursor]), A.B); ctx.stroke();
  }
  ctx.restore();
}

/** The weather patterns, a bar a day. r: { days: [{ ms, n, counts }], colours: [...K, mixed], sel, upto } */
export function drawShare(ctx, box, r, P, o = {}) {
  const s = o.s || 1;
  const n = r.days.length;
  if (!n) return null;
  const L = box.x + 34 * s, R = box.x + box.w - 4 * s, T = box.y + 8 * s, B = box.y + box.h - 22 * s;
  const gap = Math.max(2 * s, Math.min(6 * s, ((R - L) / n) * 0.18)), bw = ((R - L) - gap * (n - 1)) / n;
  const Y = (f) => B - f * (B - T);
  ctx.save();
  font(ctx, 10.5 * s, 560);
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  for (const f of [0, 0.25, 0.5, 0.75, 1]) {
    ctx.strokeStyle = P.line; ctx.lineWidth = 1 * s; ctx.beginPath(); ctx.moveTo(L, Y(f)); ctx.lineTo(R, Y(f)); ctx.stroke();
    ctx.fillStyle = P.ink2; ctx.fillText(`${Math.round(f * 100)}%`, L - 5 * s, Y(f));
  }
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((R - L) / (30 * s)))));
  r.days.forEach((d, i) => {
    const x = L + i * (bw + gap);
    if (o.upto == null || i <= o.upto) {
      /* the patterns from the bottom, in the key's order, Mixed on top */
      let acc = 0;
      d.counts.forEach((c, k) => {
        if (!c) return;
        const f = c / d.n;
        ctx.fillStyle = r.colours[k];
        ctx.fillRect(x, Y(acc + f), bw, Math.max(0.5, Y(acc) - Y(acc + f)) + 0.4);
        acc += f;
      });
    }
    if (i === r.sel) {
      ctx.strokeStyle = P.ink; ctx.lineWidth = 2.2 * s;
      ctx.strokeRect(x - 1.5 * s, T - 3 * s, bw + 3 * s, B - T + 6 * s);
    }
    if (i % every === 0 || i === r.sel) {
      font(ctx, (i === r.sel ? 10.5 : 10) * s, i === r.sel ? 760 : 580);
      ctx.fillStyle = i === r.sel ? P.ink : P.ink2; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.fillText(dateWords(d.ms, 'en-GB', { timeZone: 'UTC', weekday: 'narrow' }) + dateWords(d.ms, 'en-GB', { timeZone: 'UTC', day: 'numeric' }), x + bw / 2, B + 15 * s);
    }
  });
  ctx.restore();
  return { index: (px) => Math.max(0, Math.min(n - 1, Math.floor((px - L + gap / 2) / (bw + gap)))) };
}

/* ── the pattern's map ─────────────────────────────────────────────────────────────────────────────────────── */
/* the difference from normal: blue (lower) to red (higher), metres of 500 hPa height */
const DIVERGE = [[-300, [33, 72, 160]], [-180, [56, 120, 200]], [-90, [128, 178, 222]], [-30, [222, 236, 247]], [30, [250, 236, 226]], [90, [244, 170, 130]], [180, [214, 86, 70]], [300, [150, 26, 36]]];
export const ANOMALY_KEY = DIVERGE;
function diverge(v) {
  if (v <= DIVERGE[0][0]) return DIVERGE[0][1];
  for (let i = 1; i < DIVERGE.length; i++) {
    const [b, cb] = DIVERGE[i];
    if (v <= b) {
      const [a, ca] = DIVERGE[i - 1], f = (v - a) / (b - a);
      return [ca[0] + (cb[0] - ca[0]) * f, ca[1] + (cb[1] - ca[1]) * f, ca[2] + (cb[2] - ca[2]) * f];
    }
  }
  return DIVERGE[DIVERGE.length - 1][1];
}
const fieldCache = new Map();
/* a field on the patterns' 2.5 degree points -> bilinear at lon/lat (NaN outside) */
function sampler(grid, a) {
  return (lon, lat) => {
    const fi = (lon - grid.lon0) / grid.dlon, fj = (lat - grid.lat0) / grid.dlat;
    if (fi < 0 || fj < 0 || fi > grid.nlon - 1 || fj > grid.nlat - 1) return NaN;
    const i = Math.min(grid.nlon - 2, Math.floor(fi)), j = Math.min(grid.nlat - 2, Math.floor(fj)), di = fi - i, dj = fj - j, n = grid.nlon;
    return a[j * n + i] * (1 - di) * (1 - dj) + a[j * n + i + 1] * di * (1 - dj) + a[(j + 1) * n + i] * (1 - di) * dj + a[(j + 1) * n + i + 1] * di * dj;
  };
}
/** The area the patterns cover, on the wide map's grid: { x0, y0, x1, y1 } in its cells. */
export function patternArea(grid) {
  const pts = [];
  for (let k = 0; k <= 12; k++) {
    const lon = grid.lon0 + (k / 12) * grid.dlon * (grid.nlon - 1);
    pts.push(toGrid(lon, grid.lat0 + grid.dlat * (grid.nlat - 1)), toGrid(lon, Math.min(grid.lat0, 80)));
  }
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}
/** m: { grid, z, normal, p (or null), lines, key (for the cache) } */
export function drawPatternMap(ctx, box, m, P, o = {}) {
  const s = o.s || 1;
  const area = patternArea(m.grid);
  const k = Math.min(box.w / (area.x1 - area.x0), box.h / (area.y1 - area.y0));
  const cx = (area.x0 + area.x1) / 2, cy = (area.y0 + area.y1) / 2;
  const X = (gx) => box.x + box.w / 2 + (gx - cx) * k, Y = (gy) => box.y + box.h / 2 + (gy - cy) * k;
  const GX = (px) => (px - box.x - box.w / 2) / k + cx, GY = (py) => (py - box.y - box.h / 2) / k + cy;
  ctx.save();
  ctx.beginPath(); ctx.rect(box.x, box.y, box.w, box.h); ctx.clip();
  ctx.fillStyle = P.plate; ctx.fillRect(box.x, box.y, box.w, box.h);
  /* the colours: drawn once a size and a day into a small picture, then laid down */
  const cw = Math.max(40, Math.round(box.w / (2 * s))), ch = Math.max(30, Math.round(box.h / (2 * s)));
  const ck = `${m.key}|${cw}x${ch}|${P.light}`;
  let img = fieldCache.get(ck);
  if (!img) {
    const an = m.z.map((v, i) => v - m.normal[i]);
    const at = sampler(m.grid, an);
    img = document.createElement('canvas'); img.width = cw; img.height = ch;
    const c2 = img.getContext('2d'), id = c2.createImageData(cw, ch);
    for (let j = 0; j < ch; j++) {
      for (let i = 0; i < cw; i++) {
        const [lon, lat] = fromGrid(GX(box.x + ((i + 0.5) / cw) * box.w), GY(box.y + ((j + 0.5) / ch) * box.h));
        const v = at(lon, lat), q = (j * cw + i) * 4;
        if (Number.isNaN(v)) { id.data[q + 3] = 0; continue; }
        const c = diverge(v);
        id.data[q] = c[0]; id.data[q + 1] = c[1]; id.data[q + 2] = c[2]; id.data[q + 3] = 235;
      }
    }
    c2.putImageData(id, 0, 0);
    fieldCache.set(ck, img);
    if (fieldCache.size > 40) fieldCache.delete(fieldCache.keys().next().value);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(img, box.x, box.y, box.w, box.h);
  /* the coasts */
  if (m.lines?.coast) {
    ctx.lineWidth = 1 * s; ctx.strokeStyle = P.light ? 'rgba(11,26,49,0.55)' : 'rgba(10,16,28,0.7)';
    ctx.beginPath();
    for (const l of m.lines.coast) {
      let pen = false;
      for (let i = 0; i < l.length; i += 2) {
        const x = X(l[i]), y = Y(l[i + 1]);
        if (x < box.x - 20 || x > box.x + box.w + 20 || y < box.y - 20 || y > box.y + box.h + 20) { pen = false; continue; }
        if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true; }
      }
    }
    ctx.stroke();
  }
  /* the lines: sea-level pressure every 4 hPa where it is held, else 500 hPa height every 6 dam */
  const usesP = !!m.p;
  const src = usesP ? m.p.map((v) => v / 10) : m.z.map((v) => v / 10);
  const every = usesP ? 4 : 6;
  const g = m.grid, up = 4, nx = (g.nlon - 1) * up + 1, ny = (g.nlat - 1) * up + 1;
  const at = sampler(g, src);
  const vals = new Float64Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) vals[j * nx + i] = at(g.lon0 + (i / up) * g.dlon, g.lat0 + (j / up) * g.dlat);
  let lo = Infinity, hi = -Infinity;
  for (const v of vals) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const levels = [];
  for (let v = Math.ceil(lo / every) * every; v <= hi; v += every) levels.push(v);
  const cs = contours().size([nx, ny]).thresholds(levels).smooth(true)(vals);
  ctx.lineWidth = 1.3 * s; ctx.strokeStyle = P.light ? 'rgba(11,26,49,0.78)' : 'rgba(255,255,255,0.85)';
  const labels = [];
  for (const c of cs) {
    for (const poly of c.coordinates) {
      for (const ring of poly) {
        ctx.beginPath();
        let pen = false, best = null;
        for (const [ix, iy] of ring) {
          if (ix <= 0.01 || iy <= 0.01 || ix >= nx - 0.01 || iy >= ny - 0.01) { pen = false; continue; }   // the area's edge is not a line
          const [gx, gy] = toGrid(g.lon0 + (ix / up) * g.dlon, g.lat0 + (iy / up) * g.dlat);
          const x = X(gx), y = Y(gy);
          if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true; }
          if (x > box.x + 16 * s && x < box.x + box.w - 16 * s && y > box.y + 10 * s && y < box.y + box.h - 10 * s && (!best || x > best[0])) best = [x, y];
        }
        ctx.stroke();
        if (best && ring.length > 30) labels.push([best[0], best[1], c.value]);
      }
    }
  }
  /* a few of the lines' values, where they do not crowd */
  font(ctx, 9.5 * s, 720);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const used = [];
  for (const [x, y, v] of labels) {
    if (used.some(([a, b]) => Math.abs(a - x) < 30 * s && Math.abs(b - y) < 14 * s)) continue;
    used.push([x, y]);
    ctx.lineWidth = 3 * s; ctx.strokeStyle = P.halo; ctx.strokeText(String(v), x - 12 * s, y);
    ctx.fillStyle = P.ink; ctx.fillText(String(v), x - 12 * s, y);
  }
  ctx.restore();
  return { lines: usesP ? 'pressure' : 'height' };
}

/* ── the frame of a download: the brand, the title, what and when; the graph in the middle ──────────────────── */
/** h: { logo, title, sub, when, source, light, accent }; body(ctx, box) draws the graph. */
export function drawExportFrame(ctx, W, H, h, body) {
  const P = palette(h.light, h.accent);
  const u = Math.min(W, H) / 1000;
  ctx.save();
  ctx.fillStyle = P.bg; ctx.fillRect(0, 0, W, H);
  const M = 40 * u;
  let x = M;
  const brandY = M + 22 * u;
  if (h.logo) {
    const ls = 40 * u;
    ctx.save(); ctx.beginPath(); ctx.arc(x + ls / 2, brandY - 8 * u, ls / 2, 0, Math.PI * 2); ctx.clip();
    ctx.drawImage(h.logo, x, brandY - 8 * u - ls / 2, ls, ls); ctx.restore();
    x += ls + 12 * u;
  }
  font(ctx, 28 * u, 780);
  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  ctx.fillStyle = P.ink; ctx.fillText('MyWeather', x, brandY);
  ctx.fillStyle = P.accent; ctx.fillText('UK', x + ctx.measureText('MyWeather').width, brandY);
  /* the time, on the right of the brand line */
  if (h.when) { font(ctx, 24 * u, 720); ctx.textAlign = 'right'; ctx.fillStyle = P.accent; ctx.fillText(h.when, W - M, brandY); ctx.textAlign = 'left'; }
  font(ctx, 30 * u, 760); ctx.fillStyle = P.ink;
  ctx.fillText(fit(ctx, h.title || '', W - 2 * M), M, brandY + 50 * u);
  font(ctx, 19 * u, 560); ctx.fillStyle = P.ink2;
  ctx.fillText(fit(ctx, h.sub || '', W - 2 * M), M, brandY + 80 * u);
  const top = brandY + 100 * u, bottom = H - M - 22 * u;
  body(ctx, { x: M, y: top, w: W - 2 * M, h: bottom - top }, P, u);
  font(ctx, 15 * u, 600); ctx.fillStyle = P.faint; ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left'; ctx.fillText(fit(ctx, h.source || '', W * 0.6), M, H - M + 6 * u);
  ctx.textAlign = 'right'; ctx.fillStyle = P.ink2; ctx.fillText('myweatheruk.com', W - M, H - M + 6 * u);
  ctx.restore();
}
function fit(ctx, t, w) {
  if (ctx.measureText(t).width <= w) return t;
  let n = t.length;
  while (n > 1 && ctx.measureText(`${t.slice(0, n)}…`).width > w) n--;
  return `${t.slice(0, n)}…`;
}
/** A line of words at the foot of a graph's box, for the animations: what the graph says at the time shown. */
export function drawReadout(ctx, box, text, P, s = 1) {
  font(ctx, 15 * s, 650);
  ctx.fillStyle = P.ink; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillText(fit(ctx, text, box.w), box.x, box.y + box.h);
}
export const fmtNum = (v, unit, digits = 0) => (v == null ? 'none' : fmtValue(Math.round(v * 10 ** digits) / 10 ** digits, unit));
