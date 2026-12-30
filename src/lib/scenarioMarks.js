/* What is drawn by hand on the Scenarios graphic's maps (30 Dec 2026, the user: "make it so I can create my own forecast … I should have also advanced and
   simple drawing and other tools as well"): the tools, the shapes, and how each looks. A mark is kept in longitude and latitude, so it stays in its place
   when the map's view or the picture's shape changes. Drawn on a canvas, by the same functions on the drawing pad and in the picture.

   A mark: { id, t (a kind below), pts: [[lon, lat], …], c (colour), o (opacity, 0 to 1), w (thickness, 1 is usual), size, fill: solid|soft|hatch,
             dash, sharp (straight from point to point), flip (a front's other side), sea (an area may lie over the sea too), text, from, to, name, icon } */

export const AREAS = { snow1: ['Possible snow', '#d6e4ff', 0.5], snow2: ['Likely snow', '#ffffff', 0.74], rain: ['Rain', '#3b9cff', 0.62], heavy: ['Heavy rain', '#1746c8', 0.74], sleet: ['Sleet', '#2dd4bf', 0.62],
  ice: ['Ice', '#ff9f43', 0.66], wind: ['Strong winds', '#ffd43b', 0.56], storm: ['Thunderstorms', '#ff5d5d', 0.58], fog: ['Fog', '#a9b4c6', 0.55], cold: ['Cold', '#7c8cff', 0.5], warm: ['Warm', '#ff7a45', 0.5], area: ['Area', '#a78bfa', 0.55] };
export const LINES = { path: ['Path of the low', '#f3f7ff'], arrow: ['Arrow', '#ffffff'], cfront: ['Cold front', '#4f8dff'], wfront: ['Warm front', '#ff5151'], ofront: ['Occluded front', '#c26bff'], sfront: ['Stationary front', '#4f8dff'],
  trough: ['Trough', '#ffb13d'], isobar: ['Isobar', '#e8f0ff'], jet: ['Jet stream', '#38bdf8'], line: ['Line', '#ffffff'] };
export const POINTS = { low: ['Low', '#ff4651'], high: ['High', '#4f8dff'], text: ['Words', '#ffffff'], value: ['Figure', '#ffd54a'], icon: ['Weather symbol', '#ffffff'] };
export const KINDS = { ...AREAS, ...LINES, ...POINTS };
export const isArea = (t) => t in AREAS, isLine = (t) => t in LINES, isPoint = (t) => t in POINTS;
export const nameOf = (m) => m.name?.trim() || KINDS[m.t][0];

let count = 0;
export const newId = () => `m${Date.now().toString(36)}${(count += 1).toString(36)}`;
export function newMark(t, pts, given = {}) {
  const [, c, o = 1] = KINDS[t];
  return { id: newId(), t, pts, c, o, w: 1, size: 1, ...(isArea(t) ? { fill: 'solid' } : {}), ...(t === 'text' ? { text: 'Your words' } : t === 'value' ? { text: '60 mph' } : t === 'icon' ? { icon: 'snow' } : {}), ...given };
}

/* ── lines and shapes, in the picture's units ── */
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function toLine(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
  return far(p, [a[0] + t * dx, a[1] + t * dy]);
}
/** A stroke with only the points it needs (Ramer, Douglas and Peucker): none left out is more than `eps` off. */
export function fewer(pts, eps) {
  if (pts.length < 3) return pts;
  let at = 0, most = 0;
  for (let i = 1; i < pts.length - 1; i += 1) { const d = toLine(pts[i], pts[0], pts[pts.length - 1]); if (d > most) { most = d; at = i; } }
  return most <= eps ? [pts[0], pts[pts.length - 1]] : [...fewer(pts.slice(0, at + 1), eps).slice(0, -1), ...fewer(pts.slice(at), eps)];
}
/* a hand's shake taken out: each point the middle of its neighbours */
function steady(pts, times, closed) {
  let out = pts;
  for (let k = 0; k < times; k += 1) {
    const n = out.length, from = out;
    out = from.map((p, i) => {
      if (!closed && (i === 0 || i === n - 1)) return p;
      const a = from[(i + n - 1) % n], b = from[(i + 1) % n];
      return [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4];
    });
  }
  return out;
}
/** A freehand stroke tidied: `level` 0 as drawn, 1 smooth, 2 very smooth. */
export function tidy(stroke, { closed = false, level = 1 } = {}) {
  const even = stroke.reduce((a, p) => { if (!a.length || far(a[a.length - 1], p) >= 3) a.push(p); return a; }, []);
  if (even.length < 3) return even;
  const s = steady(even, [0, 4, 14][level], closed);
  if (!closed) return fewer(s, [0.7, 1.4, 2.4][level]);
  /* round a closed shape there is no first and last: cut in two at the point farthest from its beginning */
  const mid = s.reduce((b, p, i) => (far(p, s[0]) > far(s[b], s[0]) ? i : b), 0), eps = [0.7, 1.4, 2.4][level];
  return [...fewer(s.slice(0, mid + 1), eps).slice(0, -1), ...fewer([...s.slice(mid), s[0]], eps).slice(0, -1)];
}
/** Points close together along the smooth curve through `pts` (Catmull and Rom's), or along the straight lines between them. */
export function curve(pts, { closed = false, sharp = false, step = 4 } = {}) {
  const n = pts.length;
  if (n < 2 || (n === 2 && !closed) || sharp) {
    const ends = closed ? [...pts, pts[0]] : pts;
    return ends.flatMap((p, i) => { if (!i) return [p]; const a = ends[i - 1], k = Math.max(1, Math.ceil(far(a, p) / step)); return Array.from({ length: k }, (_, q) => [a[0] + ((p[0] - a[0]) * (q + 1)) / k, a[1] + ((p[1] - a[1]) * (q + 1)) / k]); });
  }
  const at = (i) => (closed ? pts[((i % n) + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]), out = [pts[0]];
  for (let i = 0; i < (closed ? n : n - 1); i += 1) {
    const a = at(i - 1), b = at(i), c = at(i + 1), d = at(i + 2), k = Math.max(1, Math.ceil(far(b, c) / step));
    for (let q = 1; q <= k; q += 1) {
      const t = q / k, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map((e) => 0.5 * (2 * b[e] + (c[e] - a[e]) * t + (2 * a[e] - 5 * b[e] + 4 * c[e] - d[e]) * t2 + (3 * b[e] - a[e] - 3 * c[e] + d[e]) * t3)));
    }
  }
  return out;
}
const inside = (p, ring) => { let yes = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) { const a = ring[i], b = ring[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) yes = !yes; } return yes; };
/** The mark's outline or line on a map. `to(lon, lat)` gives the place in the picture. */
export const shapeOf = (m, to) => curve(m.pts.map((p) => to(p[0], p[1])), { closed: isArea(m.t), sharp: m.sharp });
/** The topmost mark at a place of the picture, or null. `reach`: how near a line counts. */
export function markAt(marks, p, to, k = 1, reach = 12) {
  for (const pass of ['near', 'in']) {
    for (let i = marks.length - 1; i >= 0; i -= 1) {
      const m = marks[i], s = shapeOf(m, to);
      if (pass === 'near' ? (isPoint(m.t) ? far(p, s[0]) < Math.max(reach, 24 * k * (m.size || 1)) : isLine(m.t) && s.some((q, j) => j && toLine(p, s[j - 1], q) < reach + 3 * k * (m.w || 1))) : isArea(m.t) && inside(p, s)) return m;
    }
  }
  return null;
}
/** The mark moved by so many units of the picture. */
export const moved = (m, dx, dy, to, back) => ({ ...m, pts: m.pts.map((p) => { const [x, y] = to(p[0], p[1]); return back(x + dx, y + dy); }) });
/** An oval or a box from corner to corner. */
export function ovalOf([x0, y0], [x1, y1]) { return Array.from({ length: 12 }, (_, i) => { const a = (i * Math.PI) / 6; return [(x0 + x1) / 2 + (Math.cos(a) * (x1 - x0)) / 2, (y0 + y1) / 2 + (Math.sin(a) * (y1 - y0)) / 2]; }); }
export const boxOf = ([x0, y0], [x1, y1]) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/* ── how each looks ── */
const FONT = "'MWUK Inter', 'Segoe UI', system-ui, sans-serif", NIGHT = 'rgba(5,11,24,0.82)';
const trace = (ctx, pts) => pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
const dark = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return r * 0.3 + g * 0.59 + b * 0.11 > 140; };
const scaleOf = (ctx) => Math.hypot(ctx.getTransform().a, ctx.getTransform().b) || 1;

/** The low's red L, or a high's blue H, that glows. */
export function drawCentre(ctx, x, y, size, kind = 'low') {
  const [say, top, end, glow] = kind === 'high' ? ['H', '#8FBCFF', '#2B6BEA', 'rgba(66,133,255,0.85)'] : ['L', '#FF8078', '#E22733', 'rgba(255,42,52,0.85)'], z = scaleOf(ctx);
  ctx.save();
  ctx.font = `900 ${size}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  const g = ctx.createLinearGradient(0, y - size * 0.4, 0, y + size * 0.4);
  g.addColorStop(0, top); g.addColorStop(1, end);
  ctx.shadowColor = glow; ctx.shadowBlur = size * 0.55 * z; ctx.fillStyle = g; ctx.fillText(say, x, y + size * 0.36);
  ctx.shadowBlur = size * 0.2 * z; ctx.fillText(say, x, y + size * 0.36);
  ctx.restore();
}
/** Words on a dark plate, held inside the map; the plate's box is given back. */
export function plate(ctx, words, x, y, { size, W, H, back = NIGHT, ink = '#fff', weight = 750 }) {
  const lines = String(words).split('\n').slice(0, 4);
  ctx.save();
  ctx.font = `${weight} ${size}px ${FONT}`; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'center';
  const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + size * 0.95, h = lines.length * size * 1.22 + size * 0.36;
  const bx = Math.max(4, Math.min(W - w - 4, x - w / 2)), by = Math.max(4, Math.min(H - h - 4, y - h / 2));
  if (back) { ctx.fillStyle = back; ctx.beginPath(); ctx.roundRect(bx, by, w, h, size * 0.4); ctx.fill(); }
  lines.forEach((l, i) => {
    const ly = by + size * 1.1 + i * size * 1.22;
    if (!back) { ctx.lineJoin = 'round'; ctx.lineWidth = size * 0.28; ctx.strokeStyle = 'rgba(5,11,24,0.85)'; ctx.strokeText(l, bx + w / 2, ly); }
    ctx.fillStyle = ink; ctx.fillText(l, bx + w / 2, ly);
  });
  ctx.restore();
  return [bx, by, w, h];
}
function arrowHead(ctx, line, s, colour) {
  const tip = line[line.length - 1], b4 = [...line].reverse().find((p) => far(p, tip) > s * 0.9) || line[0], a = Math.atan2(tip[1] - b4[1], tip[0] - b4[0]), p = (r, by) => [tip[0] + Math.cos(a + by) * r, tip[1] + Math.sin(a + by) * r];
  ctx.fillStyle = colour; ctx.strokeStyle = colour; ctx.lineJoin = 'round'; ctx.beginPath(); trace(ctx, [p(s, 0), p(s, 2.45), p(s, -2.45)]); ctx.closePath(); ctx.stroke(); ctx.fill();
}
/** The way of a low: a white arrow, the L where it comes in and where it matters, each with its time. { line, times: [first, second], at: 0 to 1, band, k }.
    What it covers is added to `taken`. */
export function drawPath(ctx, line, { times = [], at = 0.6, band = 0, k = 1, w = 1, colour = '#f3f7ff', dash = false, W, H, taken = [], alpha = 1 }) {
  if (line.length < 2) return;
  ctx.save();
  ctx.globalAlpha = alpha; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (band) {
    /* wider as it goes: the farther ahead, the less sure */
    const n = line.length, side = (s) => line.map((p, i) => { const a = line[Math.max(0, i - 3)], b = line[Math.min(n - 1, i + 3)], l = far(a, b) || 1, r = band * k * (0.35 + (0.65 * i) / n) * s; return [p[0] - ((b[1] - a[1]) / l) * r, p[1] + ((b[0] - a[0]) / l) * r]; });
    ctx.beginPath(); trace(ctx, [...side(1), ...side(-1).reverse()]); ctx.closePath(); ctx.fillStyle = 'rgba(255,92,92,0.2)'; ctx.fill();
  }
  if (dash) ctx.setLineDash([11 * k, 9 * k]);
  for (const [c, wide] of [['rgba(5,11,24,0.55)', 8.5 * k * w], [colour, 4.4 * k * w]]) {
    ctx.strokeStyle = c; ctx.lineWidth = wide; ctx.beginPath(); trace(ctx, line); ctx.stroke();
    ctx.save(); ctx.setLineDash([]); ctx.lineWidth = wide * 0.7; arrowHead(ctx, line, 13 * k * Math.sqrt(w), c); ctx.restore();
  }
  ctx.setLineDash([]);
  line.forEach((p, i) => { if (i % 2 === 0) taken.push([p[0] - 5 * k, p[1] - 5 * k, 10 * k, 10 * k]); });
  const marks = [[line[0], 40 * k, times[0]], ...(at == null ? [] : [[line[Math.min(line.length - 1, Math.round((line.length - 1) * at))], 60 * k, times[1]]])];
  marks.forEach(([[x, y], size, words]) => {
    if (x < -size || x > W + size || y < -size || y > H + size) return;
    drawCentre(ctx, x, y, size);
    taken.push([x - size * 0.36, y - size * 0.46, size * 0.72, size * 0.92]);
    if (words) { const z = 12.5 * k, under = y + size * 0.5 + z * 0.8; taken.push(plate(ctx, words, x, under + z < H ? under : y - size * 0.5 - z * 0.7, { size: z, W, H })); }
  });
  ctx.restore();
}
/* signs along a front: teeth for the cold side, domes for the warm */
function front(ctx, line, m, k) {
  const wide = 4.2 * k * m.w, r = 8.5 * k * (0.6 + 0.4 * m.w), gap = r * 3.1, side = m.flip ? 1 : -1, colour = m.t === 'sfront' ? null : m.c;
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(5,11,24,0.55)'; ctx.lineWidth = wide + 3.4 * k; ctx.beginPath(); trace(ctx, line); ctx.stroke();
  let run = gap * 0.6, n = 0, done = 0;
  const signs = [];
  for (let i = 1; i < line.length; i += 1) {
    const l = far(line[i - 1], line[i]);
    while (done + l >= run) { const f = (run - done) / (l || 1), p = [line[i - 1][0] + (line[i][0] - line[i - 1][0]) * f, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * f], a = Math.atan2(line[i][1] - line[i - 1][1], line[i][0] - line[i - 1][0]); signs.push([p, a, n]); n += 1; run += gap; }
    done += l;
  }
  if (colour) { ctx.strokeStyle = colour; ctx.lineWidth = wide; ctx.beginPath(); trace(ctx, line); ctx.stroke(); } else {
    /* a front that stands still: red and blue by turns */
    const cut = (i) => Math.floor((i * 4) / gap) % 2;
    for (let i = 1; i < line.length; i += 1) { ctx.strokeStyle = cut(i) ? '#ff5151' : '#4f8dff'; ctx.lineWidth = wide; ctx.beginPath(); trace(ctx, [line[i - 1], line[i]]); ctx.stroke(); }
  }
  for (const [p, a, i] of signs) {
    const dome = m.t === 'wfront' || ((m.t === 'ofront' || m.t === 'sfront') && i % 2 === 1), s = m.t === 'sfront' && dome ? -side : side;
    ctx.save(); ctx.translate(p[0], p[1]); ctx.rotate(a); ctx.fillStyle = colour || (dome ? '#ff5151' : '#4f8dff');
    ctx.beginPath();
    if (dome) ctx.arc(0, 0, r, 0, Math.PI, s < 0); else { ctx.moveTo(-r, 0); ctx.lineTo(0, s * r * 1.45); ctx.lineTo(r, 0); }
    ctx.closePath(); ctx.fill(); ctx.restore();
  }
}
function jet(ctx, line, m, k) {
  const wide = 17 * k * m.w;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const [c, w, a] of [[m.c, wide * 1.7, 0.22], [m.c, wide, 0.75], ['#ffffff', wide * 0.24, 0.85]]) { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.globalAlpha = m.o * a; ctx.beginPath(); trace(ctx, line); ctx.stroke(); }
  ctx.globalAlpha = m.o; ctx.lineWidth = wide * 0.4; arrowHead(ctx, line, wide * 1.15, m.c);
}
function areaFill(ctx, ring, m, k, land) {
  ctx.save();
  if (land && !m.sea) ctx.clip(land, 'evenodd');
  const path = new Path2D(); trace(path, ring); path.closePath();
  if (m.fill === 'soft') {
    /* the shape itself stands outside the picture, only its shadow falls on it: a soft edge in every browser */
    const z = scaleOf(ctx), away = 6000;
    ctx.save(); ctx.translate(-away, 0); ctx.shadowColor = m.c; ctx.shadowOffsetX = away * z; ctx.shadowBlur = 26 * k * z; ctx.globalAlpha = m.o; ctx.fillStyle = m.c; ctx.fill(path); ctx.restore();
  } else if (m.fill === 'hatch') {
    ctx.clip(path); ctx.globalAlpha = Math.min(1, m.o + 0.25); ctx.strokeStyle = m.c; ctx.lineWidth = 2.6 * k;
    const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), h = y1 - y0;
    ctx.beginPath(); for (let x = x0 - h; x < x1; x += 9 * k) { ctx.moveTo(x, y1); ctx.lineTo(x + h, y0); } ctx.stroke();
  } else { ctx.globalAlpha = m.o; ctx.fillStyle = m.c; ctx.fill(path); }
  if (m.fill !== 'soft') { ctx.globalAlpha = Math.min(1, m.o + 0.3); ctx.strokeStyle = m.fill === 'hatch' ? m.c : 'rgba(255,255,255,0.85)'; ctx.lineWidth = 1.3 * k * m.w; if (m.dash) ctx.setLineDash([7 * k, 5 * k]); ctx.stroke(path); }
  ctx.restore();
}
const middleOf = (ring) => { let a = 0, x = 0, y = 0; ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length], c = p[0] * q[1] - q[0] * p[1]; a += c; x += (p[0] + q[0]) * c; y += (p[1] + q[1]) * c; }); return a ? [x / (3 * a), y / (3 * a)] : ring[0]; };

/** The areas: they lie under the coasts, the lines and the names. `land`: the land's Path2D, to which an area keeps unless it may go to sea. */
export function drawAreas(ctx, marks, { to, k, land }) { for (const m of marks) if (isArea(m.t) && m.pts.length > 2) areaFill(ctx, shapeOf(m, to), m, k, land); }
/** The lines, the letters, the words and the symbols, over the coasts. `icons`: { name: picture }. The places they take are added to `taken`. */
export function drawMarks(ctx, marks, { to, k, W, H, taken = [], icons = {} }) {
  for (const m of marks) {
    const s = shapeOf(m, to);
    if (isArea(m.t)) { if (m.text && m.pts.length > 2) { const [x, y] = middleOf(s); taken.push(plate(ctx, m.text, x, y, { size: 14 * k * m.size, W, H })); } continue; }
    if (isLine(m.t)) {
      if (s.length < 2) continue;
      if (m.t === 'path') { drawPath(ctx, s, { times: [m.from, m.to], at: m.at === undefined ? 0.6 : m.at, band: m.band === undefined ? 34 : m.band, k, w: m.w, colour: m.c, dash: m.dash, W, H, taken, alpha: m.o }); continue; }
      ctx.save(); ctx.globalAlpha = m.o; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      if (m.t.endsWith('front')) front(ctx, s, m, k);
      else if (m.t === 'jet') jet(ctx, s, m, k);
      else {
        const wide = { arrow: 7, trough: 4, isobar: 2, line: 3.4 }[m.t] * k * m.w;
        if (m.dash || m.t === 'trough') ctx.setLineDash([wide * 2.6, wide * 2]);
        for (const [c, w] of [['rgba(5,11,24,0.55)', wide + 3.2 * k], [m.c, wide]]) {
          ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); trace(ctx, s); ctx.stroke();
          if (m.t === 'arrow') { ctx.save(); ctx.setLineDash([]); ctx.lineWidth = w * 0.7; arrowHead(ctx, s, wide * 2.5, c); ctx.restore(); }
        }
      }
      ctx.restore();
      s.forEach((p, i) => { if (i % 3 === 0) taken.push([p[0] - 5 * k, p[1] - 5 * k, 10 * k, 10 * k]); });
      if (m.text) { const p = s[Math.floor(s.length / 2)]; taken.push(plate(ctx, m.text, p[0], p[1], { size: 12.5 * k * m.size, W, H })); }
      continue;
    }
    const [x, y] = s[0], z = m.size;
    ctx.save(); ctx.globalAlpha = m.o;
    if (m.t === 'low' || m.t === 'high') {
      drawCentre(ctx, x, y, 56 * k * z, m.t); taken.push([x - 20 * k * z, y - 26 * k * z, 40 * k * z, 52 * k * z]);
      if (m.text) taken.push(plate(ctx, m.text, x, y + 28 * k * z + 11 * k, { size: 12.5 * k, W, H }));
    } else if (m.t === 'text') taken.push(plate(ctx, m.text || '', x, y, { size: 17 * k * z, W, H, back: m.fill === 'none' ? null : NIGHT, ink: m.c }));
    else if (m.t === 'value') taken.push(plate(ctx, m.text || '', x, y, { size: 18 * k * z, W, H, back: m.c, ink: dark(m.c) ? '#081225' : '#fff', weight: 850 }));
    else {
      const r = 21 * k * z, im = icons[m.icon];
      ctx.fillStyle = '#12264a'; ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 1.6 * k; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      if (im) ctx.drawImage(im, x - r * 0.82, y - r * 0.82, r * 1.64, r * 1.64);
      taken.push([x - r, y - r, 2 * r, 2 * r]);
      if (m.text) taken.push(plate(ctx, m.text, x, y + r + 10 * k, { size: 12.5 * k, W, H }));
    }
    ctx.restore();
  }
}
/** The key's entries for what is drawn on the maps: one for each kind, colour and name. */
export function keyOf(marks) {
  const seen = new Map();
  for (const m of marks) { if (isPoint(m.t) || m.t === 'line' || m.noKey || ((m.t === 'path' || m.t === 'arrow') && !m.name)) continue;        // (an arrow tells itself, unless it is given a name)
    const id = `${m.t}|${m.c}|${nameOf(m)}`; if (!seen.has(id)) seen.set(id, { t: m.t, c: m.c, o: m.o, fill: m.fill, name: nameOf(m) }); }
  const order = Object.keys(KINDS);
  return [...seen.values()].sort((a, b) => order.indexOf(a.t) - order.indexOf(b.t));
}

/** Ways a low often takes, to begin from: [name, points]. */
export const WAYS = [
  ['Through the Channel', [[-16, 47.6], [-10.5, 48.6], [-5.5, 49.6], [-1, 50.1], [3.4, 50.9]]],
  ['Across southern England', [[-16, 49.8], [-10.5, 50.5], [-5.6, 51], [-1.2, 51.6], [3.4, 52.4]]],
  ['Across northern England', [[-16, 52], [-10.8, 53], [-5.6, 53.8], [-1.6, 54.3], [3.4, 54.8]]],
  ['Across Scotland', [[-16, 54.8], [-11, 55.8], [-6.4, 56.6], [-2.4, 57.4], [2.6, 58.2]]],
  ['North of Scotland', [[-16, 57.6], [-11, 58.8], [-6.4, 59.7], [-2.2, 60.3], [2.6, 60.6]]],
  ['Down the North Sea', [[-3.4, 62], [-0.6, 59.6], [1.4, 57], [2.6, 54.4], [3.4, 52]]],
];
