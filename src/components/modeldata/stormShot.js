/* The storm's map as a picture to share (31 Dec 2026, the user: "make it so I can download the storm track into a photo to share", "I should also be able to zoom
   in how ever I want to anywhere to save a photo and it will be that screen which I show").

   The picture is the tracker's own screen, drawn again at full size: the same moment, the same layers and model tracks, over whatever part of the map is wanted.
   A view is { x, y, w }: the middle and the width in the world of Web Mercator, which is one wide. drawStorm is quick enough to follow a finger. */
import { loadImage } from '@/lib/canvasGraphic';
import { loadOutlines } from '@/components/modeldata/longrange/lrCommon';

export const SIZES = { tall: [1080, 1920], wide: [1920, 1080] };
/* where the map has nothing over it, for a view to be fitted to: [left, top, right, bottom] */
export const FREE = { tall: [50, 420, 1030, 1190], wide: [60, 210, 1860, 850] };
const FONT = 'Inter, "Segoe UI", system-ui, -apple-system, sans-serif', font = (size, weight = 600) => `${weight} ${size}px ${FONT}`;
const LOOK = {
  light: { sea: '#cfdfec', land: '#f6f8fa', coast: '#7f95ab', plate: 'rgba(255,255,255,0.94)', ink: '#0b1524', soft: '#526379', line: 'rgba(11,21,36,0.14)', uk: '#1d74c4', fc: '#c2187a' },
  dark: { sea: '#0a1220', land: '#263449', coast: '#6d84a3', plate: 'rgba(12,21,36,0.92)', ink: '#f5f8fc', soft: '#a9b9ce', line: 'rgba(255,255,255,0.16)', uk: '#56b6f5', fc: '#ffd23f' },
};
const TZ = { timeZone: 'Europe/London' }, fmt = (o) => new Intl.DateTimeFormat('en-GB', { ...TZ, ...o });
const HM = fmt({ hour: '2-digit', minute: '2-digit' }), DAY = fmt({ weekday: 'short' }), LONG = fmt({ weekday: 'long', day: 'numeric', month: 'long' }), HOUR = fmt({ hour: '2-digit' });

export const world = (lat, lon) => [(lon + 180) / 360, 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI)];
const LEAST = 0.006, MOST = 0.42;
/** A view kept where there is a map to see. */
export const kept = (v) => { const w = Math.max(LEAST, Math.min(MOST, v.w)); return { w, x: Math.max(0.2, Math.min(0.68, v.x)), y: Math.max(0.12, Math.min(0.5, v.y)) }; };
/** The view that has all of a box of the world [x0, y0, x1, y1] where the picture is free. */
export function viewOf(box, shape) {
  const [W, H] = SIZES[shape], [l, t, r, b] = FREE[shape], scale = Math.min((r - l) / Math.max(1e-4, box[2] - box[0]), (b - t) / Math.max(1e-4, box[3] - box[1])), w = Math.max(LEAST, Math.min(MOST, W / scale)), s = W / w;
  return kept({ w, x: (box[0] + box[2]) / 2 - ((l + r) / 2 - W / 2) / s, y: (box[1] + box[3]) / 2 - ((t + b) / 2 - H / 2) / s });
}
/** The box of the world some places are in: [{ lat, lon }]. */
export const boxOf = (points) => { const p = points.map((q) => world(q.lat, q.lon)), x = p.map((q) => q[0]), y = p.map((q) => q[1]); return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)]; };

/* ── what is the same for every picture: the land as one path, the names, the logo ── */
const CITIES = [['Reykjavik', 64.15, -21.94], ['Oslo', 59.91, 10.75], ['Stockholm', 59.33, 18.07], ['Copenhagen', 55.68, 12.57], ['Hamburg', 53.55, 9.99], ['Berlin', 52.52, 13.4], ['Amsterdam', 52.37, 4.9], ['Brussels', 50.85, 4.35], ['Paris', 48.86, 2.35],
  ['Brest', 48.39, -4.49], ['Bordeaux', 44.84, -0.58], ['Lyon', 45.76, 4.84], ['Madrid', 40.42, -3.7], ['Lisbon', 38.72, -9.14], ['Porto', 41.15, -8.61], ['Bilbao', 43.26, -2.93], ['Barcelona', 41.39, 2.17], ['Rome', 41.9, 12.5], ['Milan', 45.46, 9.19],
  ['Zurich', 47.38, 8.54], ['Munich', 48.14, 11.58], ['Frankfurt', 50.11, 8.68], ['Prague', 50.08, 14.44], ['Vienna', 48.21, 16.37], ['Warsaw', 52.23, 21.01], ['Gdansk', 54.35, 18.65], ['Riga', 56.95, 24.11], ['Vilnius', 54.69, 25.28], ['Tallinn', 59.44, 24.75],
  ['Helsinki', 60.17, 24.94], ['Bergen', 60.39, 5.32], ['Gothenburg', 57.71, 11.97], ['Dublin', 53.35, -6.26], ['Cork', 51.9, -8.47], ['Galway', 53.27, -9.05], ['St John’s', 47.56, -52.71], ['Halifax', 44.65, -63.58], ['Tórshavn', 62.01, -6.77]].map(([name, lat, lon]) => ({ name, lat, lon, tier: 1 }));
let same = null;
export function ready() {
  same ||= Promise.all([loadOutlines(), fetch('/data/uk-places.json').then((r) => r.json()).then((d) => d.places || []).catch(() => []), loadImage('/logo.png'), document.fonts?.ready]).then(([o, uk, logo]) => {
    /* in a world 4096 wide, the numbers a path keeps are fine enough */
    const land = new Path2D();
    for (const f of o.land.features || [o.land]) for (const poly of f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates) {
      const r0 = poly[0]; let far = true; for (const p of r0) if (p[0] > -100 && p[0] < 60 && p[1] > 15) { far = false; break; }
      if (far) continue;
      for (const ring of poly) { let was = ring[0][0]; ring.forEach(([to, lat], i) => { const lon = to - Math.round((to - was) / 360) * 360; was = lon; const [x, y] = world(Math.max(-85, Math.min(85, lat)), lon); if (i) land.lineTo(x * 4096, y * 4096); else land.moveTo(x * 4096, y * 4096); }); land.closePath(); }
    }
    const names = [...uk.map(([name, lat, lon, tier]) => ({ name, lat, lon, tier })), ...CITIES].map((c) => ({ ...c, at: world(c.lat, c.lon) })).sort((a, b) => a.tier - b.tier);
    return { land, names, logo };
  }).catch((e) => { same = null; throw e; });
  return same;
}

const rounded = (g, x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
const fitted = (g, text, size, weight, width, least = 16) => { let s = size; g.font = font(s, weight); while (s > least && g.measureText(text).width > width) { s -= 1; g.font = font(s, weight); } return s; };

/**
 * Draws the picture. S is the tracker's screen: { name, step: { ms, kind, box }, storm: { lat, lon, hpa }, track, on: { sat, rain, lines, path }, sat (image) | null,
 * rain (canvas) | null, lines: [[hPa, [lon, lat, …]]] | null, models: [{ id, name, colour, points, p, off }], facts: [{ name, value, more }], note, credit, off (m => words) }.
 */
export function drawStorm(canvas, S, { shape, look, view }, kit) {
  const [W, H] = SIZES[shape]; if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  const g = canvas.getContext('2d'), c = LOOK[look], k = W / view.w, tall = shape === 'tall', px = (lat, lon) => { const [x, y] = world(lat, lon); return [(x - view.x) * k + W / 2, (y - view.y) * k + H / 2]; };
  const ahead = S.step.kind === 'ahead', photo = !!S.sat, base = photo ? LOOK.dark : c;
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.fillStyle = base.sea; g.fillRect(0, 0, W, H); g.lineJoin = 'round'; g.lineCap = 'round'; g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  const f = k / 4096, onLand = (draw) => { g.save(); g.translate(W / 2 - view.x * k, H / 2 - view.y * k); g.scale(f, f); draw(); g.restore(); };
  onLand(() => { g.fillStyle = base.land; g.fill(kit.land, 'evenodd'); });
  const lay = (img, b, alpha, smooth) => { const [x0, y0] = px(b[3], b[0]), [x1, y1] = px(b[1], b[2]); g.globalAlpha = alpha; g.imageSmoothingEnabled = smooth; g.drawImage(img, x0, y0, x1 - x0, y1 - y0); g.globalAlpha = 1; g.imageSmoothingEnabled = true; };
  if (S.sat) lay(S.sat, S.step.box, 1, true);
  onLand(() => { g.strokeStyle = photo ? 'rgba(255,255,255,0.72)' : c.coast; g.lineWidth = (photo ? 1.8 : 1.6) / f; g.stroke(kit.land); });
  if (S.rain) lay(S.rain, S.step.box, 1, k * (S.step.box[2] - S.step.box[0]) / 360 < S.rain.width * 1.5);

  /* what stands on it, first of all measured: no name or time goes under a plate or on another */
  const used = [], hits = (b) => used.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]);
  const X = tall ? 72 : 56, plates = [];
  const title = S.name, when = `${LONG.format(S.step.ms)}, ${HM.format(S.step.ms)}`, kind = ahead ? 'Forecast for ' : '';
  { const ts = tall ? 76 : 66, ss = tall ? 32 : 28; g.font = font(ts, 820); const a = g.measureText(title).width; g.font = font(ss, 650); const b = g.measureText(kind + when).width, d = tall ? 98 : 88, w = Math.max(a, b) + d + 26 + 60, h = tall ? 156 : 136, y = tall ? 180 : 48; plates.push({ id: 'title', x: X, y, w, h, ts, ss, d }); }
  if (S.models.length) { const fs = tall ? 26 : 23, row = fs * 1.48; let w = 0; for (const m of S.models) { g.font = font(fs, 700); const n = g.measureText(m.name).width; g.font = font(fs, 560); w = Math.max(w, n + (m.off != null ? g.measureText(`   ${S.off(m.off)}`).width : 0)); } plates.push({ id: 'models', x: X, y: plates[0].y + plates[0].h + 16, w: w + 96, h: S.models.length * row + 30, fs, row }); }
  if (S.rain && S.rainKey) { const p = plates.at(-1); plates.push({ id: 'rain', x: X, y: p.y + p.h + 16, w: tall ? 420 : 380, h: 104 }); }
  { const w = tall ? 828 : S.facts.length * 262 + 40, h = (tall ? 178 : 138) + (S.note ? (tall ? 54 : 46) : 0); plates.push({ id: 'facts', x: X, y: (tall ? 1428 : 1032) - h, w, h }); }
  const brandH = tall ? 66 : 58; g.font = font(brandH * 0.5, 800); plates.push({ id: 'brand', w: g.measureText('MyWeatherUK').width + 44, h: brandH }); const bp = plates.at(-1); bp.x = tall ? X : W - X - bp.w; bp.y = tall ? 1428 + 16 : 1032 - brandH;
  for (const p of plates) used.push([p.x - 10, p.y - 10, p.x + p.w + 10, p.y + p.h + 10]);

  const line = (pts, colour, width, dash, halo = 'rgba(4,10,20,0.62)') => { if (pts.length < 2) return; g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.setLineDash([]); g.strokeStyle = halo; g.lineWidth = width + 5; g.stroke(); g.setLineDash(dash || []); g.strokeStyle = colour; g.lineWidth = width; g.stroke(); g.setLineDash([]); };
  /* ── the pressure lines ── */
  const isoInk = photo || look === 'dark' ? 'rgba(255,255,255,0.72)' : 'rgba(30,58,95,0.55)';
  for (const [v, xy] of S.lines || []) { g.beginPath(); for (let i = 0; i < xy.length; i += 2) { const [x, y] = px(xy[i + 1], xy[i]); if (i) g.lineTo(x, y); else g.moveTo(x, y); } g.strokeStyle = isoInk; g.lineWidth = v % 20 === 0 ? 3.4 : 2; g.stroke(); }
  /* ── the ways ── */
  const at = S.storm && px(S.storm.lat, S.storm.lon), ways = [];
  for (const m of S.models) { const pts = m.points.map((p) => px(p.lat, p.lon)); line(pts, m.colour, 5); ways.push(pts); }
  if (S.on.path && at) {
    const been = [...S.track.filter((p) => p.ms < S.storm.ms).map((p) => px(p.lat, p.lon)), at], next = [at, ...S.track.filter((p) => p.ms > S.storm.ms).map((p) => px(p.lat, p.lon))];
    line(been, '#ffffff', 7); line(next, '#ffd23f', 7, [2, 15]); ways.push(been, next);
  }
  for (const m of S.models) if (m.p) { const [x, y] = px(m.p.lat, m.p.lon); g.beginPath(); g.arc(x, y, 11, 0, 7); g.fillStyle = m.colour; g.fill(); g.lineWidth = 4; g.strokeStyle = '#0a1220'; g.stroke(); }
  const words = (text, x, y, size, weight, ink = '#ffffff', halo = 'rgba(6,12,24,0.9)') => { g.font = font(size, weight); g.textBaseline = 'middle'; g.lineWidth = size * 0.26; g.strokeStyle = halo; g.strokeText(text, x, y); g.fillStyle = ink; g.fillText(text, x, y); };
  const crossed = (b) => ways.some((p) => p.some((q, i) => { const o = p[i - 1]; if (!o || (o[0] < b[0] && q[0] < b[0]) || (o[0] > b[2] && q[0] > b[2]) || (o[1] < b[1] && q[1] < b[1]) || (o[1] > b[3] && q[1] > b[3])) return false; const n = Math.min(24, Math.ceil(Math.hypot(q[0] - o[0], q[1] - o[1]) / 14)) || 1; for (let j = 0; j <= n; j += 1) { const x = o[0] + ((q[0] - o[0]) * j) / n, y = o[1] + ((q[1] - o[1]) * j) / n; if (x > b[0] && x < b[2] && y > b[1] && y < b[3]) return true; } return false; }));
  /* ── the storm ── */
  if (at && at[0] > -60 && at[0] < W + 60 && at[1] > -60 && at[1] < H + 60) {
    const [x, y] = at, r = 30;
    g.beginPath(); g.arc(x, y, r + 20, 0, 7); g.fillStyle = 'rgba(225,29,72,0.25)'; g.fill(); g.lineWidth = 5; g.strokeStyle = '#ffffff'; g.stroke();
    for (const turn of [0.5, 0.5 + Math.PI]) { g.beginPath(); for (let i = 0; i <= 20; i += 1) { const a = turn - i * 0.075, d = r - 4 + i * 0.7; g.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d); } g.lineWidth = 9; g.strokeStyle = '#ffffff'; g.stroke(); }
    g.beginPath(); g.arc(x, y, r - 9, 0, 7); g.fillStyle = '#e11d48'; g.fill(); g.lineWidth = 4; g.strokeStyle = '#ffffff'; g.stroke();
    used.push([x - 56, y - 56, x + 56, y + 56]);
    const say = `${Math.round(S.storm.hpa)} hPa`; g.font = font(38, 800); const tw = g.measureText(say).width;
    for (const [tx, ty] of [[x - tw / 2, y - 84], [x - tw / 2, y + 86], [x + 70, y], [x - 70 - tw, y]]) { const b = [tx - 6, ty - 24, tx + tw + 6, ty + 24]; if (b[0] < 14 || b[2] > W - 14 || b[1] < 14 || b[3] > H - 14 || hits(b)) continue; g.textAlign = 'left'; words(say, tx, ty, 38, 800); used.push(b); break; }
  }
  /* ── the hours on its way: midnight and noon first, the hours between where there is room ── */
  if (S.on.path) {
    const list = S.track.map((p) => ({ p, h: Number(HOUR.format(p.ms)) % 24, q: px(p.lat, p.lon) })).filter(({ q }) => q[0] > 10 && q[0] < W - 10 && q[1] > 10 && q[1] < H - 10), dots = [];
    for (const every of [12, 6, 3, 1]) for (const { p, h, q: [x, y] } of list) {
      if (h % every || (every < 12 && h % (every === 6 ? 12 : every === 3 ? 6 : 3) === 0) || dots.some((d) => Math.hypot(d[0] - x, d[1] - y) < (every < 6 ? 130 : 60)) || used.some((b) => x > b[0] && x < b[2] && y > b[1] && y < b[3])) continue;
      const text = `${DAY.format(p.ms)} ${HM.format(p.ms)}`, low = `${Math.round(p.hpa)} hPa`; g.font = font(28, 780); const tw = g.measureText(text).width; let put = null;
      for (const both of [true, false]) { const th = both ? 64 : 36; for (const [tx, ty] of [[x - tw / 2, y + 20], [x - tw / 2, y - 20 - th], [x + 22, y - th / 2], [x - 22 - tw, y - th / 2], [x + 14, y + 16], [x + 14, y - 16 - th], [x - 14 - tw, y + 16], [x - 14 - tw, y - 16 - th]]) { const b = [tx - 5, ty - 2, tx + tw + 5, ty + th + 2]; if (b[0] < 14 || b[2] > W - 14 || b[1] < 14 || b[3] > H - 14 || hits(b) || crossed(b)) continue; put = { b, tx, ty, both }; break; } if (put) break; }
      if (!put && every < 6) continue;
      dots.push([x, y]); g.beginPath(); g.arc(x, y, 10, 0, 7); g.fillStyle = p.ms <= S.storm.ms ? '#ffffff' : '#ffd23f'; g.fill(); g.lineWidth = 4; g.strokeStyle = '#0a1220'; g.stroke(); used.push([x - 13, y - 13, x + 13, y + 13]);
      if (!put) continue;
      used.push(put.b); g.textAlign = 'left'; words(text, put.tx, put.ty + 18, 28, 780); if (put.both) { g.font = font(23, 640); words(low, put.tx + (tw - g.measureText(low).width) / 2, put.ty + 48, 23, 640, '#e6edf6'); }
    }
  }
  /* ── the values of the pressure lines, then the names of places ── */
  for (const [v, xy] of S.lines || []) {
    const n = xy.length / 2; if (n < 12) continue;
    for (const s of [0.5, 0.3, 0.7, 0.15, 0.85, 0.4, 0.6, 0.05, 0.95]) { const i = Math.floor(n * s) * 2, [x, y] = px(xy[i + 1], xy[i]), b = [x - 34, y - 18, x + 34, y + 18]; if (b[0] < 14 || b[2] > W - 14 || b[1] < 14 || b[3] > H - 14 || hits(b) || crossed(b)) continue; g.textAlign = 'center'; words(String(v), x, y, 23, 700, '#ffffff', 'rgba(20,38,66,0.85)'); used.push([b[0] - 50, b[1] - 30, b[2] + 50, b[3] + 30]); break; }
  }
  const close = Math.log2(1 / view.w), deepest = close > 6.6 ? 4 : close > 5.5 ? 3 : close > 4.4 ? 2 : 1; let named = 0;
  for (const p of kit.names) {
    if (p.tier > deepest || named >= 34) break;
    const x = (p.at[0] - view.x) * k + W / 2, y = (p.at[1] - view.y) * k + H / 2; if (x < 16 || x > W - 16 || y < 24 || y > H - 24) continue;
    const size = p.tier === 1 ? 24 : 22; g.font = font(size, 640); const tw = g.measureText(p.name).width, left = x + 14 + tw > W - 16, tx = left ? x - 13 - tw : x + 13, b = [Math.min(tx, x - 6) - 5, y - 16, Math.max(tx + tw, x + 6) + 5, y + 16];
    if (hits(b) || crossed(b)) continue;
    used.push([b[0] - 14, b[1] - 12, b[2] + 14, b[3] + 12]); named += 1;
    const halo = photo || look === 'dark' ? 'rgba(6,12,24,0.85)' : 'rgba(255,255,255,0.95)', ink = photo || look === 'dark' ? '#e8eef6' : '#22344a';
    g.beginPath(); g.arc(x, y, 4.6, 0, 7); g.lineWidth = 5; g.strokeStyle = halo; g.stroke(); g.fillStyle = ink; g.fill(); g.textAlign = 'left'; words(p.name, tx, y, size, 640, ink, halo);
  }

  /* ── the plates ── */
  g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  for (const p of plates) {
    g.save(); g.shadowColor = 'rgba(6,16,34,0.3)'; g.shadowBlur = 26; g.shadowOffsetY = 8; g.fillStyle = c.plate; rounded(g, p.x, p.y, p.w, p.h, p.id === 'brand' ? p.h / 2 : 28); g.fill(); g.restore();
    if (p.id === 'title') {
      if (kit.logo) { g.save(); g.beginPath(); g.arc(p.x + 26 + p.d / 2, p.y + p.h / 2, p.d / 2, 0, 7); g.clip(); g.drawImage(kit.logo, p.x + 26, p.y + (p.h - p.d) / 2, p.d, p.d); g.restore(); }
      const x = p.x + p.d + 50; g.fillStyle = c.ink; g.font = font(p.ts, 820); g.fillText(title, x - 3, p.y + p.h * 0.54); g.font = font(p.ss, 650); g.fillStyle = c.soft; g.fillText(kind + when, x, p.y + p.h * 0.83);
    } else if (p.id === 'models') {
      S.models.forEach((m, i) => { const y = p.y + 15 + (i + 0.5) * p.row; g.fillStyle = m.colour; rounded(g, p.x + 24, y - 4, 34, 8, 4); g.fill(); g.textBaseline = 'middle'; g.font = font(p.fs, 700); g.fillStyle = c.ink; g.fillText(m.name, p.x + 72, y); if (m.off != null) { const n = g.measureText(m.name).width; g.font = font(p.fs, 560); g.fillStyle = c.soft; g.fillText(`   ${S.off(m.off)}`, p.x + 72 + n, y); } });
      g.textBaseline = 'alphabetic';
    } else if (p.id === 'rain') {
      const { colours, ticks } = S.rainKey, x = p.x + 24, w = p.w - 48, n = colours.length; g.font = font(22, 700); g.fillStyle = c.ink; g.fillText('Rain', x, p.y + 32); g.font = font(20, 560); g.fillStyle = c.soft; g.textAlign = 'right'; g.fillText('mm an hour', x + w, p.y + 32); g.textAlign = 'center';
      colours.forEach((q, i) => { g.fillStyle = q; g.fillRect(x + (w * i) / n, p.y + 46, w / n + 0.6, 18); }); g.fillStyle = c.soft; for (const [v, at1] of ticks) g.fillText(String(v), x + w * at1, p.y + 90); g.textAlign = 'left';
    } else if (p.id === 'facts') {
      const n = S.facts.length, w = (p.w - 40) / n, big = Math.min(...S.facts.map((q) => fitted(g, q.value, tall ? 44 : 38, 820, w - 26))), [a, b, d] = tall ? [44, 98, 140] : [36, 80, 114];
      S.facts.forEach((q, i) => { const x = p.x + 30 + i * w; g.fillStyle = c.soft; fitted(g, q.name, tall ? 24 : 22, 650, w - 22); g.fillText(q.name, x, p.y + a); g.fillStyle = c.ink; g.font = font(big, 820); g.fillText(q.value, x, p.y + b); g.fillStyle = c.soft; fitted(g, q.more, tall ? 24 : 22, 600, w - 22); g.fillText(q.more, x, p.y + d); });
      if (S.note) { const y = p.y + (tall ? 172 : 136); g.fillStyle = c.line; g.fillRect(p.x + 30, y - 6, p.w - 60, 2); g.fillStyle = c.ink; fitted(g, S.note, tall ? 28 : 25, 700, p.w - 60); g.fillText(S.note, p.x + 30, y + (tall ? 34 : 28)); }
    } else {
      const y = p.y + p.h / 2 + 2; g.textBaseline = 'middle'; g.font = font(p.h * 0.5, 800); g.fillStyle = c.ink; g.fillText('MyWeather', p.x + 22, y); const n = g.measureText('MyWeather').width; g.fillStyle = c.uk; g.fillText('UK', p.x + 22 + n, y); g.textBaseline = 'alphabetic';
    }
  }
  g.font = font(19, 560); g.textAlign = 'right'; g.textBaseline = 'middle'; g.lineWidth = 4; g.strokeStyle = 'rgba(6,12,24,0.7)'; g.strokeText(S.credit, W - 24, H - 22); g.fillStyle = '#ffffff'; g.fillText(S.credit, W - 24, H - 22); g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  return canvas;
}
