/* Day Ahead graphic: its picture.

   One picture of four maps of the UK and Ireland (weather, temperature, wind gusts, pressure), drawn once for each
   part of the day in two layers. The base is the sky, the land and sea in that part's light, and the filled colours;
   the top is everything that is read (the part's name and date, symbols, values, arrows, isobars). Between two parts
   the bases dissolve and the top changes over in one go at the half-way point (drawMoment), so a frame stopped
   anywhere shows one part's own name with that part's own numbers, never something in between. */
import { PARTS, toKm, partDate, clock, runName } from './dayAheadData';
import { fieldCanvas, keyRanges, landLayers, pressureChart, tinted } from './dayAheadMaps';

const FONT = '"Inter", -apple-system, "SF Pro Display", "Segoe UI", system-ui, sans-serif';

/* ── the light of each part of the day ─────────────────────────────────────────────────── */
export const LIGHT = {
  morning: {
    sky: [[0, '#2c4f8f'], [0.1, '#6d86bd'], [0.16, '#c493a6'], [0.24, '#f0ae8c'], [1, '#f9d3a6']],
    sea: '#a7c4dd', land: '#c3cf9f', coast: '#4d6272', ink: '#14233d', halo: 'rgba(255,255,255,0.92)', iso: '#22324c', foot: '#3a2430',
  },
  afternoon: {
    sky: [[0, '#1259ad'], [0.16, '#3787d6'], [0.3, '#6db2ee'], [1, '#b5defa']],
    sea: '#83bce8', land: '#a3cf83', coast: '#3d6178', ink: '#0d2340', halo: 'rgba(255,255,255,0.94)', iso: '#15304f', foot: '#0d2f55',
  },
  evening: {
    sky: [[0, '#1c1a4a'], [0.09, '#4b2f73'], [0.16, '#a04a6d'], [0.25, '#cf6a58'], [1, '#6a3560']], dark: true,
    sea: '#3a4674', land: '#66756a', coast: '#1a2140', ink: '#ffffff', halo: 'rgba(22,24,58,0.92)', iso: '#f3ecff', foot: '#ffe9dc',
  },
  overnight: {
    sky: [[0, '#040817'], [0.2, '#0b1636'], [1, '#132250']], dark: true, night: true,
    sea: '#0e1b3a', land: '#33455f', coast: '#050a1a', ink: '#ffffff', halo: 'rgba(5,10,26,0.94)', iso: '#e6eeff', foot: '#c9d6f2',
  },
};

/* ── the colours ───────────────────────────────────────────────────────────────────────── */
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const TEMP = [[-12, '#4a1486'], [-8, '#5b34b0'], [-4, '#3a4fc4'], [0, '#2f7fd6'], [4, '#4fb6e6'], [7, '#5cc9ad'], [9, '#7bcf7a'], [11, '#b3dc62'], [13, '#dfe35f'],
  [16, '#f7d554'], [20, '#f8b945'], [24, '#f28a35'], [28, '#e0522f'], [32, '#bd1f2d'], [38, '#7a0b2c']];
const GUST = [[0, '#e6f4f5'], [10, '#b7e3ea'], [20, '#79cdbd'], [30, '#8fd16c'], [40, '#f4dc57'], [50, '#f5a23b'], [60, '#e4552f'], [70, '#c02150'], [80, '#8a2aa8'], [100, '#4d1f86']];
const ramp = (S, v) => {
  if (v <= S[0][0]) return hex(S[0][1]);
  for (let i = 0; i < S.length - 1; i++) {
    const [a, ca] = S[i], [b, cb] = S[i + 1];
    if (v < b) { const t = (v - a) / (b - a), A = hex(ca), B = hex(cb); return [0, 1, 2].map((k) => Math.round(A[k] + t * (B[k] - A[k]))); }
  }
  return hex(S[S.length - 1][1]);
};
/* one flat colour a degree, and every 5 mph: steps read better than a wash and keep the GIF small */
export const tempColour = (v) => ramp(TEMP, Math.floor(v) + 0.5);
export const gustColour = (v) => ramp(GUST, Math.floor(v / 5) * 5);

/* ── the formats ───────────────────────────────────────────────────────────────────────── */
/* "safe" keeps everything readable out of the parts of a tall video TikTok covers with its own buttons and
   caption (above 176, below 1440, and right of 900 in the lower half) */
export const FORMATS = {
  tall: { label: 'Tall 9:16', W: 1080, H: 1920, sky: 1, head: { x: 44, y: 34, w: 992, k: 1 }, box: [16, 276, 1064, 1856], cols: 2, gap: 12, foot: [24, 1893, 1056, 22] },
  safe: { label: 'TikTok 9:16', W: 1080, H: 1920, sky: 1.45, head: { x: 34, y: 184, w: 992, k: 0.86 }, box: [24, 396, 896, 1404], cols: 2, gap: 10, foot: [30, 1431, 890, 18] },
  wide: { label: 'Wide 16:9', W: 1920, H: 1080, sky: 1.15, head: { x: 44, y: 22, w: 1832, k: 1, wide: true }, box: [16, 176, 1904, 1030], cols: 4, gap: 12, foot: [24, 1062, 1896, 22] },
};
/* what a map has to show (km on the UK grid's plane): Valentia to Lowestoft and Scilly to Shetland; the pressure chart
   wider, with the Atlantic beside them, so the lows and highs the lines belong to are on it */
const EDGE = { x0: -556, x1: 314, y0: -590, y1: 694 }, WIDE = { x0: -770, x1: 390, y0: -860, y1: 880 };

export function panelsOf(F) {
  const [x0, y0, x1, y1] = F.box, rows = 4 / F.cols, w = (x1 - x0 - F.gap * (F.cols - 1)) / F.cols, h = (y1 - y0 - F.gap * (rows - 1)) / rows;
  return [0, 1, 2, 3].map((i) => {
    const p = { x: Math.round(x0 + (i % F.cols) * (w + F.gap)), y: Math.round(y0 + Math.floor(i / F.cols) * (h + F.gap)), w: Math.round(w), h: Math.round(h) };
    const fit = (E) => Math.min(p.w / (E.x1 - E.x0), p.h / (E.y1 - E.y0)), E = i === 3 ? WIDE : EDGE;
    /* on a map of another shape the wide one fills its width, so it never runs past the model's own area */
    const s = i === 3 ? Math.max(fit(E), p.h / 1760, p.w / 1500) : fit(E);                   // px per km
    const ox = p.w / 2 - s * (E.x0 + E.x1) / 2, oy = p.h / 2 + s * (E.y0 + E.y1) / 2;
    return { ...p, s, X: (kx) => ox + kx * s, Y: (ky) => oy - ky * s, inv: (x, y) => [(x - ox) / s, (oy - y) / s], k: Math.min(1, Math.max(0.78, fit(EDGE) / 0.6)) };
  });
}

/* ── small pieces ──────────────────────────────────────────────────────────────────────── */
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const rr = (ctx, x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };
function halo(ctx, text, x, y, fill, edge, w) {
  ctx.lineJoin = 'round'; ctx.lineWidth = w; ctx.strokeStyle = edge; ctx.strokeText(text, x, y); ctx.fillStyle = fill; ctx.fillText(text, x, y);
}
const hit = (A, b) => A.some((a) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]);
const inside = (P, b, m = 4) => b[0] >= m && b[1] >= m && b[2] <= P.w - m && b[3] <= P.h - m;
const whole = (v) => { const r = Math.round(v); return r === 0 ? 0 : r; };       // never "-0"

/* the site's weather icon on its deep navy badge, which keeps the white clouds visible on pale land */
function badge(ctx, img, x, y, r) {
  const g = ctx.createLinearGradient(x, y - r, x, y + r);
  g.addColorStop(0, '#24467a'); g.addColorStop(1, '#0f2342');
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill();
  ctx.lineWidth = Math.max(1.5, r * 0.06); ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.stroke();
  if (img) { const s = r * 1.66; ctx.drawImage(img, x - s / 2, y - s / 2 + r * 0.03, s, s); }
}
/* which way a wind from `dir` blows on the map (radians, clockwise from straight up): the meridians lean in towards
   the pole, so north is a few degrees off straight up away from the middle */
function blowing(km, dir) {
  return (dir + 180) * Math.PI / 180 - Math.atan2(km[0], 6371 / Math.tan(54.9 * Math.PI / 180) - km[1]);
}

/** A map's own heading: its name, and in plain words what its values are. */
export function panelText(D, i) {
  const at = clock(D.midMs);
  return [
    ['Weather', 'Most of the time'],
    ['Temperature', D.part.temp === 'max' ? 'Highest, °C' : D.part.temp === 'min' ? 'Lowest, °C' : `At ${at}, °C`],
    ['Wind gusts', 'Strongest, mph'],
    ['Pressure', `At ${at}, hPa`],
  ][i];
}

/* a thin colour bar down the map's right-hand edge, over the North Sea */
function sideKey(ctx, P, L, steps, colour, label, boxes) {
  const k = P.k, w = 13 * k, cell = Math.min(15 * k, (P.h * 0.4) / steps.length), x = P.w - 14 * k - w, y = 18 * k, h = cell * steps.length;
  steps.forEach((v, i) => { ctx.fillStyle = `rgb(${colour(v)})`; ctx.fillRect(x, y + h - (i + 1) * cell, w, cell + 0.5); });
  ctx.strokeStyle = L.halo; ctx.lineWidth = 2; ctx.strokeRect(x - 1, y - 1, w + 2, h + 2);
  ctx.font = `700 ${17 * k}px ${FONT}`; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  let last = 1e9;
  steps.forEach((v, i) => {
    const yy = y + h - i * cell;
    if (!label(v) || last - yy < 24 * k) return;
    last = yy;
    halo(ctx, String(v), x - 7 * k, yy, L.ink, L.halo, 4 * k);
  });
  boxes.push([x - 40 * k, 0, P.w, y + h + 12 * k]);
}

/* ── the four maps ─────────────────────────────────────────────────────────────────────── */
function weatherMap(c, p, boxes, D, icons) {
  const r = 31 * p.k, m = r + 5, kept = [];
  for (const q of D.places) {
    /* a symbol near the map's edge is moved in just enough to be whole */
    const x = Math.max(m, Math.min(p.w - m, p.X(q.km[0]))), y = Math.max(m, Math.min(p.h - m, p.Y(q.km[1])));
    if (!q.icon || hit(boxes, [x - r, y - r, x + r, y + r]) || kept.some((z) => Math.hypot(z[0] - x, z[1] - y) < 2 * r + 4)) continue;
    kept.push([x, y]);
    badge(c, icons[q.icon + (q.night ? '-night' : '')], x, y, r);
  }
}

function temperatureMap(c, p, boxes, D, L, range) {
  const k = p.k, steps = [], ink = '#ffffff', edge = 'rgba(9,20,44,0.92)';
  for (let v = range[0]; v < range[1]; v++) steps.push(v);
  const every = steps.length > 24 ? 5 : steps.length > 10 ? 2 : 1;
  sideKey(c, p, L, steps, tempColour, (v) => v % every === 0, boxes);
  c.textAlign = 'center'; c.textBaseline = 'alphabetic';
  for (const q of D.places) {
    if (!Number.isFinite(q.temp)) continue;
    const x = p.X(q.km[0]), y = p.Y(q.km[1]);
    c.font = `650 ${17 * k}px ${FONT}`;
    const w = Math.max(c.measureText(q.name).width, 44 * k), cx = Math.max(w / 2 + 8, Math.min(p.w - w / 2 - 8, x));
    const bx = [cx - w / 2 - 3, y - 30 * k, cx + w / 2 + 3, y + 26 * k];
    if (hit(boxes, bx) || !inside(p, bx)) continue;
    boxes.push(bx);
    halo(c, q.name, cx, y + 19 * k, ink, edge, 4.5 * k);
    c.font = `800 ${34 * k}px ${FONT}`;
    halo(c, `${whole(q.temp)}°`, cx + 4 * k, y, ink, edge, 6.5 * k);
  }
}

function windMap(c, p, boxes, D, L, top) {
  const k = p.k, steps = [], r = 23 * k, discs = [];
  for (let v = 0; v < top; v += 5) steps.push(v);
  sideKey(c, p, L, steps, gustColour, (v) => v % 10 === 0, boxes);
  for (const q of D.places) {
    if (!Number.isFinite(q.gust)) continue;
    const x = p.X(q.km[0]), y = p.Y(q.km[1]), m = r + 11 * k, bx = [x - m, y - m, x + m, y + m];
    if (hit(boxes, bx) || !inside(p, bx, 0)) continue;
    boxes.push(bx); discs.push([x, y, q]);
  }
  c.lineCap = 'round'; c.lineJoin = 'round';
  for (const a of D.arrows) {
    const x = p.X(a.km[0]), y = p.Y(a.km[1]), m = 17 * k, bx = [x - m, y - m, x + m, y + m];
    if (hit(boxes, bx) || !inside(p, bx, 2)) continue;
    c.save(); c.translate(x, y); c.rotate(blowing(a.km, a.dir));
    c.strokeStyle = 'rgba(12,26,52,0.62)'; c.lineWidth = 2.6 * k;
    c.beginPath(); c.moveTo(0, 14 * k); c.lineTo(0, -14 * k); c.moveTo(-6 * k, -7 * k); c.lineTo(0, -14 * k); c.lineTo(6 * k, -7 * k); c.stroke();
    c.restore();
  }
  /* the gust in a disc, whose point is the way the wind blows */
  c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = `800 ${24 * k}px ${FONT}`;
  for (const [x, y, q] of discs) {
    c.fillStyle = '#0f2342'; c.strokeStyle = '#ffffff'; c.lineWidth = 3.4 * k;
    const shape = new Path2D();
    shape.arc(x, y, r, 0, Math.PI * 2);
    if (Number.isFinite(q.dir)) {
      const a = blowing(q.km, q.dir) - Math.PI / 2, at = (d, s) => [x + Math.cos(a + s) * d, y + Math.sin(a + s) * d];
      shape.moveTo(...at(r - 1, -0.42)); shape.lineTo(...at(r + 12 * k, 0)); shape.lineTo(...at(r - 1, 0.42)); shape.closePath();
    }
    c.stroke(shape); c.fill(shape);
    c.fillStyle = '#ffffff'; c.fillText(String(whole(q.gust)), x, y + 1.5 * k);
  }
}

function pressureMap(c, p, boxes, D, L) {
  const k = p.k, own = canvas(p.w, p.h), o = own.getContext('2d'), [hx, hy] = [boxes[0][2], boxes[0][3]];
  /* the lines as they cross the map: each stretch on its own, broken at the heading, without the stubs that leaves */
  const runs = [];
  for (const l of D.chart.lines) for (const part of l.parts) {
    let cur = [], long = 0;
    const pts = part.map(([kx, ky]) => [p.X(kx), p.Y(ky)]), off = (q) => q[0] < -12 || q[1] < -12 || q[0] > p.w + 12 || q[1] > p.h + 12 || (q[0] < hx && q[1] < hy);
    /* a closed line is begun where it is out of sight, so that it is never cut in the open where its ends meet */
    const a = pts[0], z = pts[pts.length - 1], out = Math.hypot(a[0] - z[0], a[1] - z[1]) < 1 ? pts.findIndex(off) : -1;
    const end = () => { if (long > 70 * k) runs.push({ v: l.value, pts: cur }); cur = []; long = 0; };
    for (const q of out > 0 ? [...pts.slice(out), ...pts.slice(1, out + 1)] : pts) {
      if (off(q)) { end(); continue; }
      if (cur.length) long += Math.hypot(q[0] - cur[cur.length - 1][0], q[1] - cur[cur.length - 1][1]);
      cur.push(q);
    }
    end();
  }
  o.lineWidth = 2.6 * k; o.strokeStyle = L.iso; o.lineJoin = 'round';
  for (const { pts } of runs) { o.beginPath(); pts.forEach(([x, y], i) => (i ? o.lineTo(x, y) : o.moveTo(x, y))); o.stroke(); }
  /* the lines break where something is written on them */
  const clear = (x, y, w, h, a = 0) => { o.save(); o.globalCompositeOperation = 'destination-out'; o.translate(x, y); o.rotate(a); rr(o, -w / 2, -h / 2, w, h, 6); o.fill(); o.restore(); };
  const marks = [], names = [];
  for (const q of D.chart.centres) {
    const x = p.X(q.km[0]), y = p.Y(q.km[1]), bx = [x - 34 * k, y - 34 * k, x + 34 * k, y + 48 * k];
    if (!inside(p, bx, 2) || hit(boxes, bx)) continue;
    boxes.push(bx); clear(x, y, 42 * k, 48 * k); clear(x, y + 35 * k, 46 * k, 22 * k); marks.push([x, y, q]);
  }
  /* each line's pressure, set along it where it runs straight and clear of the rest */
  for (const { v, pts } of runs) {
    const seen = pts.map(([x, y]) => x > 36 * k && y > 26 * k && x < p.w - 36 * k && y < p.h - 26 * k), n = seen.filter(Boolean).length;
    if (n < 7) continue;
    const spots = [];
    for (let i = 3; i < pts.length - 3; i++) {
      if (!seen[i]) continue;
      const a = Math.atan2(pts[i + 3][1] - pts[i - 3][1], pts[i + 3][0] - pts[i - 3][0]), a1 = Math.atan2(pts[i][1] - pts[i - 3][1], pts[i][0] - pts[i - 3][0]);
      spots.push({ x: pts[i][0], y: pts[i][1], a, cost: Math.abs(Math.atan2(Math.sin(a - a1), Math.cos(a - a1))) + (Math.abs(i - pts.length / 2) / pts.length) * 0.5 });
    }
    spots.sort((q, z) => q.cost - z.cost);
    let left = Math.max(1, Math.min(2, Math.round(n / 80)));
    for (const q of spots) {
      if (!left) break;
      const w = 28 * k, bx = [q.x - w, q.y - w, q.x + w, q.y + w];
      if (hit(boxes, bx) || names.some((z) => z.v === v && Math.hypot(z.x - q.x, z.y - q.y) < 260 * k)) continue;
      const a = q.a > Math.PI / 2 ? q.a - Math.PI : q.a < -Math.PI / 2 ? q.a + Math.PI : q.a;
      boxes.push(bx); names.push({ v, x: q.x, y: q.y, a }); left--;
      clear(q.x, q.y, 54 * k, 22 * k, a);
    }
  }
  c.drawImage(own, 0, 0);
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.font = `750 ${20 * k}px ${FONT}`;
  for (const q of names) { c.save(); c.translate(q.x, q.y); c.rotate(q.a); halo(c, String(q.v), 0, 1, L.ink, L.halo, 4 * k); c.restore(); }
  for (const [x, y, q] of marks) {
    c.font = `900 ${54 * k}px ${FONT}`; halo(c, q.kind, x, y, q.kind === 'L' ? '#e0313f' : '#2b7bf0', '#ffffff', 6 * k);
    c.font = `800 ${21 * k}px ${FONT}`; halo(c, String(whole(q.p)), x, y + 35 * k, L.ink, L.halo, 5 * k);
  }
}

/* ── one part, both layers ─────────────────────────────────────────────────────────────── */
function drawPart(D, { F, P, lands, ranges, icons, logo, towns, title, ids }) {
  const L = LIGHT[D.part.id], base = canvas(F.W, F.H), top = canvas(F.W, F.H), b = base.getContext('2d'), t = top.getContext('2d');
  const g = b.createLinearGradient(0, 0, 0, F.H);
  for (const [s, c] of L.sky) g.addColorStop(s === 1 ? 1 : s * F.sky, c);
  b.fillStyle = g; b.fillRect(0, 0, F.W, F.H);
  skyObject(b, D.part.id, F, D.places.every((q) => q.night));

  const inks = new Map();
  const inked = (l) => { if (!inks.has(l)) inks.set(l, [tinted(l.rest, L.land), tinted(l.fill, L.land), tinted(l.line, L.coast)]); return inks.get(l); };
  const under = [
    (c, p) => { if (L.night) lights(c, p, towns); },
    (c, p) => {
      const f = fieldCanvas(D, D.temp, tempColour, p), x = f.getContext('2d');
      x.globalCompositeOperation = 'destination-in'; x.drawImage(lands[1].fill, 0, 0);          // the temperature over the land only
      c.drawImage(f, 0, 0);
    },
    (c, p) => { c.drawImage(fieldCanvas(D, D.gust, gustColour, p), 0, 0); },
    (c, p) => { if (L.night) lights(c, p, towns); },
  ];
  const over = [
    (c, p, boxes) => weatherMap(c, p, boxes, D, icons),
    (c, p, boxes) => temperatureMap(c, p, boxes, D, L, ranges.temp),
    (c, p, boxes) => windMap(c, p, boxes, D, L, ranges.gust),
    (c, p, boxes) => pressureMap(c, p, boxes, D, L),
  ];
  P.forEach((p, i) => {
    b.save(); rr(b, p.x, p.y, p.w, p.h, 22); b.clip(); b.translate(p.x, p.y);
    b.fillStyle = L.sea; b.fillRect(0, 0, p.w, p.h);
    const [restC, landC, lineC] = inked(lands[i]);
    b.drawImage(restC, 0, 0); b.drawImage(landC, 0, 0);
    under[i](b, p);
    b.drawImage(lineC, 0, 0);
    b.restore();
    b.lineWidth = 2; b.strokeStyle = L.night ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.5)'; rr(b, p.x, p.y, p.w, p.h, 22); b.stroke();

    t.save(); rr(t, p.x, p.y, p.w, p.h, 22); t.clip(); t.translate(p.x, p.y);
    const [name, sub] = panelText(D, i), k = p.k;
    t.font = `800 ${31 * k}px ${FONT}`; const w1 = t.measureText(name).width;
    t.font = `650 ${20 * k}px ${FONT}`; const w2 = t.measureText(sub).width;
    over[i](t, p, [[0, 0, 26 * k + Math.max(w1, w2), 82 * k]]);
    t.textAlign = 'left'; t.textBaseline = 'alphabetic';
    t.font = `800 ${31 * k}px ${FONT}`; halo(t, name, 18 * k, 42 * k, L.ink, L.halo, 6 * k);
    t.font = `650 ${20 * k}px ${FONT}`; halo(t, sub, 18 * k, 70 * k, L.ink, L.halo, 5 * k);
    t.restore();
  });
  header(t, D, F, L, logo, title, ids);
  return { base, top };
}

/* the sun low at dawn, high by day and setting in the evening; the moon and stars overnight, and
   on an evening the whole country has after sunset */
function skyObject(b, id, F, dark) {
  const H = F.head, x = H.x + H.w * (H.wide ? 0.36 : 0.66), top = H.y, k = H.k;
  if (id === 'overnight' || dark) {
    b.fillStyle = '#ffffff';
    let s = 7;
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let i = 0; i < (id === 'overnight' ? 44 : 16); i++) { b.globalAlpha = 0.25 + rnd() * 0.6; b.beginPath(); b.arc(F.W * (0.6 + 0.4 * rnd()), rnd() * (F.box[1] - 8), 0.8 + rnd() * 1.5, 0, 7); b.fill(); }
    b.globalAlpha = 1;
    const m = canvas(120, 120), g = m.getContext('2d');
    g.fillStyle = '#f4efd6'; g.beginPath(); g.arc(60, 60, 42, 0, 7); g.fill();
    g.globalCompositeOperation = 'destination-out'; g.beginPath(); g.arc(78, 48, 38, 0, 7); g.fill();
    b.drawImage(m, x - 60 * k, top + 4 * k, 120 * k, 120 * k);
    return;
  }
  const [y, r, col, glow] = { morning: [top + 96 * k, 40, '#ffe3a3', 'rgba(255,214,150,'], afternoon: [top + 58 * k, 44, '#ffdf57', 'rgba(255,240,170,'], evening: [top + 100 * k, 42, '#ff9d5c', 'rgba(255,150,90,'] }[id];
  const g = b.createRadialGradient(x, y, r * k * 0.8, x, y, r * k * 3.4);
  g.addColorStop(0, `${glow}0.5)`); g.addColorStop(1, `${glow}0)`);
  b.fillStyle = g; b.fillRect(x - 160 * k, y - 160 * k, 320 * k, 320 * k);
  b.beginPath(); b.arc(x, y, r * k, 0, 7); b.fillStyle = col; b.fill();
}
/* the towns' lights at night, kept faint so that nothing on the map is hard to read */
function lights(c, p, towns) {
  for (const t of (towns || []).slice(0, 170)) {
    const [kx, ky] = toKm(t.lon, t.lat), r = Math.min(11, 1.6 + Math.sqrt(t.pop) / 170) * Math.min(1, p.s / 0.55);
    const x = p.X(kx), y = p.Y(ky), g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(255,205,120,0.7)'); g.addColorStop(1, 'rgba(255,190,100,0)');
    c.fillStyle = g; c.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
}

function header(t, D, F, L, logo, title, ids) {
  const { x, y, w, k, wide } = F.head;
  t.save();
  t.textAlign = 'left'; t.textBaseline = 'alphabetic'; t.fillStyle = '#ffffff';
  t.shadowColor = 'rgba(8,16,40,0.4)'; t.shadowBlur = 10;
  t.font = `800 ${29 * k}px ${FONT}`; t.fillText(title, x, y + 28 * k, w * (wide ? 0.32 : 0.58));
  t.font = `800 ${(wide ? 72 : 82) * k}px ${FONT}`; t.fillText(D.part.name, x - 4 * k, y + (wide ? 95 : 104) * k);
  t.font = `650 ${31 * k}px ${FONT}`; t.fillText(`${partDate(D.day, D.part)}, ${D.part.span}`, x, y + (wide ? 142 : 152) * k);
  t.shadowColor = 'transparent';
  if (logo) { const s = 118 * k, lw = s * (logo.width / logo.height); t.imageSmoothingQuality = 'high'; t.drawImage(logo, x + w - lw, y, lw, s); }
  /* where in the day this is */
  const parts = PARTS.filter((p) => ids.includes(p.id)), gap = 10 * k;
  const X = wide ? x + w * 0.42 : x, W = wide ? w * 0.48 : w, h = (wide ? 52 : 46) * k, Y = wide ? y + 46 : y + 174 * k, sw = (W - gap * (parts.length - 1)) / parts.length;
  t.textAlign = 'center'; t.textBaseline = 'middle';
  parts.forEach((p, i) => {
    const on = p.id === D.part.id, xx = X + i * (sw + gap);
    rr(t, xx, Y, sw, h, h / 2); t.fillStyle = on ? '#ffffff' : L.dark ? 'rgba(255,255,255,0.16)' : 'rgba(10,20,48,0.4)'; t.fill();
    t.font = `${on ? 800 : 650} ${24 * k}px ${FONT}`; t.fillStyle = on ? '#10264a' : '#ffffff'; t.fillText(p.name, xx + sw / 2, Y + h / 2 + 1);
  });
  const [fx, fy, fr, fs] = F.foot;
  t.textBaseline = 'alphabetic'; t.fillStyle = L.foot;
  t.textAlign = 'left'; t.font = `650 ${fs}px ${FONT}`; t.fillText(`${D.model.name}, ${runName(D.run)}`, fx, fy);
  t.textAlign = 'right'; t.font = `800 ${fs}px ${FONT}`; t.fillText('myweatheruk.com', fr, fy);
  t.restore();
}

/* ── the moment ────────────────────────────────────────────────────────────────────────── */
/** Draws the picture between part `a` and part `b`, `t` of the way (0 = all a). */
export function drawMoment(ctx, a, b, t) {
  ctx.globalAlpha = 1;
  if (!b || t <= 0) { ctx.drawImage(a.base, 0, 0); ctx.drawImage(a.top, 0, 0); return; }
  ctx.drawImage(a.base, 0, 0);
  ctx.globalAlpha = t * t * (3 - 2 * t); ctx.drawImage(b.base, 0, 0); ctx.globalAlpha = 1;
  ctx.drawImage((t < 0.5 ? a : b).top, 0, 0);
}

/** Every part of a day, drawn: [{ base, top }]. */
export function drawDay(day, { format, land, icons, logo, towns, title }) {
  const F = FORMATS[format], P = panelsOf(F), near = landLayers(land, P[0]), lands = [near, near, near, landLayers(land, P[3])];
  const ranges = keyRanges(day, P[0], near.fill), ids = day.map((d) => d.part.id);
  for (const D of day) D.chart ||= pressureChart(D);
  return day.map((D) => drawPart(D, { F, P, lands, ranges, icons, logo, towns, title, ids }));
}
/** The icon files a day needs. */
export const iconsOf = (day) => [...new Set(day.flatMap((D) => D.places.filter((p) => p.icon).map((p) => p.icon + (p.night ? '-night' : ''))))];
