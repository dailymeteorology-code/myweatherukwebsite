/* ════════════════════════════════════════════════════════════════════════════
   One warning as a picture to save and share (the warning map's "Save picture").

   Made again from the ground up on 30 Dec 2026, at the user's request ("just make the graphic overall much better", "choose if it exports in
   light or dark mode", "9:16 … I can choose"). Tall (1080 × 1920: stories, TikTok, Reels) or wide (1920 × 1080: posts, websites), light or dark.
   Plain bands, one thing each, read from the top: what it is (with the storm's name where the warning gives one); where, on a flat map of the
   site's own outlines; when; how much, in the Met Office's own figures (lib/warningFacts.js); its one-line description; how likely and how bad.

   In the tall one everything down to the description stands clear of what those apps draw over the top and the foot of a picture.

   Drawn straight onto a canvas rather than photographed from the page, so it comes out the same on every screen. The map alone is also
   Location Weather's, in an opened warning (`drawWarningArea`).
   ════════════════════════════════════════════════════════════════════════════ */
import { ukZone } from '@/lib/ukZone';
import { factsOf, stormOf } from '@/lib/warningFacts';
import { loadLand, traceRings } from '@/components/verification/landOutline';
import { LIKELIHOOD, IMPACT, insideGeometries } from './MetOfficeWarning';
import { SOFT_OPACITY, WARNING_SYMBOLS, WIND_SYMBOL, symbolKey } from './warningSymbolShapes';

/** What can be chosen. */
export const SHAPES = [
  { id: 'tall', name: 'Tall', size: '9:16', use: 'Stories, TikTok, Reels' },
  { id: 'wide', name: 'Wide', size: '16:9', use: 'Posts and websites' },
];
const SIZE = { tall: [1080, 1920], wide: [1920, 1080] };

const LOOK = {
  light: { page: '#ffffff', ink: '#0b1524', soft: '#5b6b80', line: '#dfe5ec', band: '#f1f4f8', sea: '#dbe7f1', land: '#fbfcfd', coast: '#9fb1c4', halo: 'rgba(255,255,255,0.95)', wash: 0.62, uk: '#1d74c4', cell: '#ffffff' },
  dark: { page: '#0c1524', ink: '#f5f8fc', soft: '#9fb0c6', line: '#22304a', band: '#131f33', sea: '#0a1220', land: '#22314b', coast: '#4b6183', halo: 'rgba(8,14,26,0.92)', wash: 0.5, uk: '#56b6f5', cell: '#131f33' },
};
/* the warning's colour as a fill, as the line round its area (one that shows on white), and the ink on it */
const SEV = { Yellow: { fill: '#ffd21a', edge: '#b98a00', ink: '#221a00' }, Amber: { fill: '#ff9416', edge: '#b85a00', ink: '#241000' }, Red: { fill: '#dc2341', edge: '#8f0f26', ink: '#ffffff' } };
const CELL = { G: '#93d06b', Y: '#ffd21a', A: '#ff9416', R: '#dc2341' };
const MATRIX = { 4: ['G', 'Y', 'A', 'R'], 3: ['G', 'Y', 'A', 'A'], 2: ['G', 'G', 'Y', 'A'], 1: ['G', 'G', 'Y', 'Y'] };
const FONT = 'Inter, "Segoe UI", system-ui, -apple-system, sans-serif';
const TZ = 'Europe/London';
const font = (size, weight = 500) => `${weight} ${size}px ${FONT}`;

/* ── words ──────────────────────────────────────────────────────────────── */
const fmt = (o) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, ...o });
const hm = fmt({ hour: '2-digit', minute: '2-digit' }), dayLong = fmt({ weekday: 'long', day: 'numeric', month: 'long' }), dayShort = fmt({ weekday: 'short', day: 'numeric', month: 'short' });
const lasts = (ms) => {
  const h = Math.round(ms / 36e5), d = Math.floor(h / 24), r = h % 24, n = (v, w) => `${v} ${w}${v === 1 ? '' : 's'}`;
  return !(h > 0) ? '' : h < 48 ? n(h, 'hour') : `${n(d, 'day')}${r ? ` ${n(r, 'hour')}` : ''}`;
};
function wrap(ctx, text, width) {
  const out = [];
  for (const para of String(text || '').split(/\n+/)) {
    let line = '';
    for (const word of para.split(/[ \t]+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (ctx.measureText(next).width > width && line) { out.push(line); line = word; } else line = next;
    }
    if (line) out.push(line);
  }
  return out;
}
/* the largest size at which one line fits a width */
function fitted(ctx, text, size, weight, width, least = 18) {
  let s = size;
  ctx.font = font(s, weight);
  while (s > least && ctx.measureText(text).width > width) { s -= 1; ctx.font = font(s, weight); }
  return s;
}
/* a text whole in a room, in the largest letters that leave it whole; cut with a … only below the smallest. Gives the height it took. */
function block(ctx, text, x, y, width, room, { size, least, weight, colour }) {
  let s = size, lines = [];
  for (; s >= least; s -= 1) { ctx.font = font(s, weight); lines = wrap(ctx, text, width); if (lines.length * s * 1.3 <= room) break; }
  s = Math.max(least, s); ctx.font = font(s, weight);
  const lh = s * 1.3, most = Math.max(1, Math.floor(room / lh));
  if (lines.length > most) {
    lines = lines.slice(0, most);
    let last = lines[most - 1];
    while (last && ctx.measureText(`${last}…`).width > width) last = last.slice(0, -1);
    lines[most - 1] = `${last.replace(/[\s,.;:]+$/, '')}…`;
  }
  ctx.fillStyle = colour;
  lines.forEach((ln, i) => ctx.fillText(ln, x, y + s + i * lh));
  return lines.length * lh;
}

/* ── shapes ─────────────────────────────────────────────────────────────── */
function rounded(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
const box = (ctx, x, y, w, h, r, colour) => { ctx.fillStyle = colour; rounded(ctx, x, y, w, h, r); ctx.fill(); };
/* the warning type's own symbol (warningSymbolShapes.js), `size` pixels square */
function symbol(ctx, type, x, y, size, colour) {
  const key = symbolKey(type), { els } = key ? WARNING_SYMBOLS[key] : WIND_SYMBOL;
  ctx.save(); ctx.translate(x, y); ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = colour; ctx.fillStyle = colour; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const [tag, a] of els) {
    const path = new Path2D(tag === 'path' ? a.d : undefined);
    if (tag === 'circle') path.arc(a.cx, a.cy, a.r, 0, Math.PI * 2);
    if (a.paint) { ctx.globalAlpha = a.paint === 'soft' || a.paint === 'wash' ? SOFT_OPACITY : 1; ctx.fill(path); ctx.globalAlpha = 1; }
    if (a.paint !== 'dot' && a.paint !== 'wash') { ctx.lineWidth = a.strokeWidth || 2; ctx.stroke(path); }
  }
  ctx.restore();
}
function loadImage(src) {
  return new Promise((resolve) => {
    const im = new Image();
    im.crossOrigin = 'anonymous'; im.onload = () => resolve(im); im.onerror = () => resolve(null); im.src = src;
  });
}

/* ── the map ────────────────────────────────────────────────────────────── */
const worldX = (lon) => ((lon + 180) / 360) * 256;
const worldY = (lat) => { const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256; };
const polygonsIn = (w) => (w.polygons || []).flatMap((g) => (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []));
let placesP = null;
const loadPlaces = () => (placesP ||= fetch('/data/uk-places.json').then((r) => r.json()).then((d) => d.places || []).catch(() => { placesP = null; return []; }));

/* A flat map in the rectangle `at`, framed on the warning's area inside `pad` (left, top, right, bottom). `big`: how large its letters are;
   `taken`: boxes nothing may be named in; `most`: how many places at the most are named; `place`: one to mark, always named. `w` can be several
   warnings on the one map; `tags` then says what stands on it, once it is known where everything is: { boxes, paint }. */
async function drawMap(ctx, w, { look, at, pad, big, taken = [], most = 9, place = null, close = Math.max(at.w, at.h) / 2.4, tags = null }) {
  const c = LOOK[look], [land, places] = await Promise.all([loadLand(), loadPlaces()]), rank = (x) => ['Yellow', 'Amber', 'Red'].indexOf(x.severity);
  const list = (Array.isArray(w) ? [...w] : [w]).sort((a, b) => rank(a) - rank(b)), polys = list.flatMap(polygonsIn);
  let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
  for (const poly of polys) for (const [lon, lat] of poly[0] || []) { west = Math.min(west, lon); east = Math.max(east, lon); south = Math.min(south, lat); north = Math.max(north, lat); }
  if (west > east) { west = -8.6; east = 2; south = 49.9; north = 60.9; }                                 // no area: the UK
  /* the scale that fits the area, not so close that a small warning loses the country round it */
  const room = [at.w - pad[0] - pad[2], at.h - pad[1] - pad[3]], spanX = worldX(east) - worldX(west), spanY = worldY(south) - worldY(north);
  const k = Math.min(room[0] / Math.max(spanX, 1e-6), room[1] / Math.max(spanY, 1e-6), close);
  const ox = at.x + pad[0] + room[0] / 2 - ((worldX(west) + worldX(east)) / 2) * k, oy = at.y + pad[1] + room[1] / 2 - ((worldY(north) + worldY(south)) / 2) * k;
  const px = (lon, lat) => [worldX(lon) * k + ox, worldY(lat) * k + oy];
  ctx.save();
  ctx.beginPath(); ctx.rect(at.x, at.y, at.w, at.h); ctx.clip();
  ctx.fillStyle = c.sea; ctx.fillRect(at.x, at.y, at.w, at.h);
  /* the land: every county's outline as coast first, then every county filled over it, so that only the outer line is left to see */
  ctx.lineJoin = 'round';
  const layers = [land.context, land.counties].filter((r) => r.length);
  for (const rings of layers) { traceRings(ctx, rings, px); ctx.strokeStyle = c.coast; ctx.lineWidth = 3.2 * big; ctx.stroke(); }
  for (const rings of layers) { traceRings(ctx, rings, px); ctx.fillStyle = c.land; ctx.strokeStyle = c.land; ctx.lineWidth = 2; ctx.fill('evenodd'); ctx.stroke(); }
  /* the areas: every one's colour, then every one's line, so that where two share the ground both can still be followed */
  const shapes = list.map((x) => {
    const path = new Path2D();
    for (const poly of polygonsIn(x)) for (const ring of poly) { ring.forEach(([lon, lat], i) => { const [X, Y] = px(lon, lat); if (i) path.lineTo(X, Y); else path.moveTo(X, Y); }); path.closePath(); }
    return [path, SEV[x.severity] || SEV.Yellow];
  });
  for (const [path, sev] of shapes) { ctx.fillStyle = sev.fill; ctx.globalAlpha = list.length > 1 ? c.wash * 0.8 : c.wash; ctx.fill(path, 'evenodd'); ctx.globalAlpha = 1; }
  for (const [path, sev] of shapes) {
    ctx.strokeStyle = look === 'dark' ? 'rgba(6,10,20,0.75)' : sev.edge; ctx.lineWidth = 6.5 * big; ctx.stroke(path);
    ctx.strokeStyle = sev.fill; ctx.lineWidth = 3.6 * big; ctx.stroke(path);
  }
  const over = tags?.(px, at);
  /* names: the place asked for, then the largest inside the area, then the great cities outside it, faintly, to say where one is */
  const used = [...taken, ...(over?.boxes || [])], right = at.x + at.w - 12 * big, meets = (b) => used.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]);
  if (place) used.push(markPlace(ctx, place, px(place.lon, place.lat), { look, big, right }));
  let named = 0;
  ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  const inside = (p) => list.some((x) => insideGeometries(x.polygons, p[1], p[2]));
  const inIt = places.filter(inside).sort((a, b) => a[3] - b[3]), others = places.filter((p) => p[3] === 1 && !inside(p));
  for (const [list, faint] of [[inIt, false], [others, true]]) {
    for (const [name, lat, lon, tier] of list) {
      if (place?.name === name || (!faint && named >= most)) continue;
      const [x, y] = px(lon, lat), size = (tier === 1 ? 26 : tier === 2 ? 24 : 21) * big, r = (tier === 1 ? 5.5 : 4.6) * big;
      ctx.font = font(size, tier <= 2 ? 720 : 640);
      const tw = ctx.measureText(name).width, left = x + 14 * big + tw > right, tx = left ? x - 14 * big - tw : x + 14 * big;
      const b = [Math.min(tx, x - r) - 5 * big, y - size * 0.62, Math.max(tx + tw, x + r) + 5 * big, y + size * 0.62];
      if (b[0] < at.x + 8 * big || b[1] < at.y + 8 * big || b[3] > at.y + at.h - 8 * big || meets([b[0] - 6 * big, b[1] - 5 * big, b[2] + 6 * big, b[3] + 5 * big])) continue;
      used.push(b); if (!faint) named += 1;
      ctx.globalAlpha = faint ? 0.6 : 1; ctx.fillStyle = c.ink; ctx.strokeStyle = c.halo; ctx.lineJoin = 'round';
      ctx.lineWidth = 3 * big; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke(); ctx.fill();
      ctx.lineWidth = 5.5 * big; ctx.strokeText(name, tx, y); ctx.fillText(name, tx, y); ctx.globalAlpha = 1;
    }
  }
  over?.paint();
  ctx.restore();
}
/* a place marked on the map: a dot in the site's blue and its name on a plate. Gives the box it takes. */
function markPlace(ctx, { name }, [x, y], { look, big, right }) {
  const r = 10 * big, fs = 24 * big, pad = 11 * big, h = fs + 15 * big, dark = look === 'dark';
  ctx.save();
  ctx.font = font(fs, 750); ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  const tw = name ? ctx.measureText(name).width : 0, w = tw + pad * 2, left = x + r + 8 * big + w > right, bx = left ? x - r - 8 * big - w : x + r + 8 * big;
  if (name) { box(ctx, bx, y - h / 2, w, h, 9 * big, dark ? '#ffffff' : '#0b1524'); ctx.fillStyle = dark ? '#0b1524' : '#ffffff'; ctx.fillText(name, bx + pad, y + big); }
  ctx.fillStyle = '#1d74c4'; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 4.5 * big;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke(); ctx.fill();
  ctx.restore();
  return [Math.min(bx, x - r) - 6 * big, y - h / 2 - 6 * big, Math.max(bx + (name ? w : 0), x + r) + 6 * big, y + h / 2 + 6 * big];
}

/* ── the bands ──────────────────────────────────────────────────────────── each at (x, y), `s` its size: 1 in the tall picture */
/* the site's own mark */
function drawBrand(ctx, logo, x, y, s, c) {
  const d = 60 * s;
  if (logo) { ctx.save(); ctx.beginPath(); ctx.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2); ctx.clip(); ctx.drawImage(logo, x, y, d, d); ctx.restore(); }
  const tx = x + (logo ? d + 14 * s : 0);
  ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.font = font(36 * s, 800);
  ctx.fillStyle = c.ink; ctx.fillText('MyWeather', tx, y + d / 2 + 2 * s);
  const mw = ctx.measureText('MyWeather').width;
  ctx.fillStyle = c.uk; ctx.fillText('UK', tx + mw, y + d / 2 + 2 * s);
  const all = tx + mw + ctx.measureText('UK').width - x;
  ctx.textBaseline = 'alphabetic';
  return all;
}
/* what it is: the symbol on the warning's colour, its type, the severity and the storm */
function drawHead(ctx, w, x, y, width, s, c, sev) {
  const d = 136 * s, storm = stormOf(w), type = String(w.type || 'Weather'), tx = x + d + 32 * s;
  box(ctx, x, y, d, d, 32 * s, sev.fill); symbol(ctx, w.type, x + d * 0.17, y + d * 0.17, d * 0.66, sev.ink);
  ctx.fillStyle = c.ink; fitted(ctx, type, 88 * s, 820, width - d - 32 * s, 30); ctx.fillText(type, tx - 4 * s, y + 76 * s);
  const line = `${w.severity || 'Yellow'} warning`;
  ctx.font = font(38 * s, 700); ctx.fillText(line, tx, y + 129 * s);
  if (storm) {
    const lx = tx + ctx.measureText(line).width + 20 * s, tw = ctx.measureText(storm).width;
    box(ctx, lx, y + 91 * s, tw + 36 * s, 54 * s, 27 * s, c.ink); ctx.fillStyle = c.page; ctx.fillText(storm, lx + 18 * s, y + 130 * s);
  }
}
/* when: the start and the end with a bar in the warning's colour between them */
function drawTimes(ctx, w, x, y, width, s, c, sev) {
  const from = w.validFrom ? new Date(w.validFrom) : null, to = w.validTo ? new Date(w.validTo) : null;
  const one = (d, tx, align, none) => {
    ctx.textAlign = align; ctx.fillStyle = c.soft; ctx.font = font(29 * s, 620); ctx.fillText(d ? dayLong.format(d) : none, tx, y + 28 * s);
    let wide = ctx.measureText(d ? dayLong.format(d) : none).width;
    if (d) { ctx.fillStyle = c.ink; ctx.font = font(64 * s, 800); ctx.fillText(hm.format(d), tx, y + 90 * s); wide = Math.max(wide, ctx.measureText(hm.format(d)).width); }
    return wide;
  };
  const a = one(from, x, 'left', 'In force'), b = one(to, x + width, 'right', 'Until further notice');
  const x0 = x + a + 32 * s, x1 = x + width - b - 32 * s;
  if (x1 - x0 > 60 * s) {
    box(ctx, x0, y + 58 * s, x1 - x0, 13 * s, 6.5 * s, sev.fill);
    const text = from && to ? lasts(to - from) : '';
    ctx.textAlign = 'center'; ctx.fillStyle = c.soft; ctx.font = font(27 * s, 680);
    if (text && ctx.measureText(text).width < x1 - x0) ctx.fillText(text, (x0 + x1) / 2, y + 40 * s);
    if (from) { ctx.font = font(23 * s, 620); ctx.fillText(ukZone(from), (x0 + x1) / 2, y + 102 * s); }
  }
  ctx.textAlign = 'left';
}
/* how much: the figures the warning itself gives, side by side */
function drawFacts(ctx, facts, x, y, width, s, c, sev) {
  const gap = 18 * s, w = (width - gap * (facts.length - 1)) / facts.length;
  /* "Snow above 300 m", and under it "Small chance": a figure and its unit never on two lines */
  ctx.font = font(27 * s, 620);
  const about = facts.map((f) => [f.about.charAt(0).toUpperCase() + f.about.slice(1).replace(/(\d) m\b/g, '$1\u00a0m'), ...(f.chance ? ['Small chance'] : [])].flatMap((t) => wrap(ctx, t, w - 48 * s)).slice(0, 2));
  const h = (about.some((a) => a.length > 1) ? 160 : 128) * s;
  /* one size for all the figures, so that a longer one is not a smaller one */
  const size = Math.min(...facts.map((f) => fitted(ctx, f.value, 60 * s, 820, w - 48 * s)));
  facts.forEach((f, i) => {
    const tx = x + i * (w + gap);
    ctx.save(); rounded(ctx, tx, y, w, h, 24 * s); ctx.clip(); ctx.fillStyle = c.band; ctx.fillRect(tx, y, w, h); ctx.fillStyle = sev.fill; ctx.fillRect(tx, y, 9 * s, h); ctx.restore();
    ctx.fillStyle = c.ink; ctx.font = font(size, 820); ctx.fillText(f.value, tx + 30 * s, y + 66 * s);
    ctx.fillStyle = c.soft; ctx.font = font(27 * s, 620);
    about[i].forEach((ln, j) => ctx.fillText(ln, tx + 30 * s, y + 104 * s + j * 34 * s));
  });
  return h;
}
/* how likely and how bad: the Met Office's matrix, the warning's own square standing out, and what it says in words */
function drawMatrix(ctx, L, I, x, y, s, c, width = Infinity) {
  const cell = 58 * s, gap = 5 * s, all = cell * 4 + gap * 3;
  ctx.fillStyle = c.soft; ctx.font = font(23 * s, 700); ctx.fillText('LIKELIHOOD ↑', x, y + 18 * s);
  const top = y + 34 * s;
  ctx.save(); rounded(ctx, x, top, all, all, 22 * s); ctx.clip();
  [4, 3, 2, 1].forEach((l, r) => [1, 2, 3, 4].forEach((i, k) => {
    ctx.globalAlpha = c === LOOK.dark ? 0.55 : 0.45; ctx.fillStyle = CELL[MATRIX[l][i - 1]]; ctx.fillRect(x + k * (cell + gap), top + r * (cell + gap), cell, cell);
  }));
  ctx.restore();
  const cx = x + (I - 1) * (cell + gap), cy = top + (4 - L) * (cell + gap), out = 5 * s;
  box(ctx, cx - out, cy - out, cell + out * 2, cell + out * 2, 15 * s, CELL[MATRIX[L][I - 1]]);
  ctx.strokeStyle = c.ink; ctx.lineWidth = 5 * s; rounded(ctx, cx - out, cy - out, cell + out * 2, cell + out * 2, 15 * s); ctx.stroke();
  ctx.strokeStyle = MATRIX[L][I - 1] === 'R' ? '#ffffff' : '#141414'; ctx.lineWidth = 8 * s; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(cx + cell * 0.26, cy + cell * 0.54); ctx.lineTo(cx + cell * 0.44, cy + cell * 0.71); ctx.lineTo(cx + cell * 0.76, cy + cell * 0.31); ctx.stroke();
  ctx.fillStyle = c.soft; ctx.font = font(23 * s, 700); ctx.fillText('IMPACT →', x, top + all + 34 * s);
  const tx = x + all + 52 * s, my = top + all / 2;
  const words = [`${LIKELIHOOD[L][0].replace('Very High', 'Very high')} likelihood`, `${IMPACT[I]} impact`], big = Math.min(...words.map((t) => fitted(ctx, t, 42 * s, 780, width - all - 52 * s, 12)));
  [[words[0], `${LIKELIHOOD[L][1].replace('-', '–')} chance`, my - 88 * s], [words[1], 'if it happens', my + 24 * s]].forEach(([say, more, yy]) => {
    ctx.fillStyle = c.ink; ctx.font = font(big, 780); ctx.fillText(say, tx, yy + 38 * s);
    ctx.fillStyle = c.soft; ctx.font = font(27 * s, 600); ctx.fillText(more, tx, yy + 74 * s);
  });
}
/* what it can bring, as points, as many as there is room for whole */
function drawPoints(ctx, w, x, y, width, room, s, c, sev) {
  let yy = y;
  ctx.font = font(28 * s, 560);
  for (const point of (Array.isArray(w.whatToExpect) ? w.whatToExpect : []).filter(Boolean)) {
    const lines = wrap(ctx, point, width - 34 * s), h = lines.length * 36 * s;
    if (yy + h > y + room) break;
    ctx.fillStyle = sev.fill; ctx.beginPath(); ctx.arc(x + 9 * s, yy + 19 * s, 7 * s, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = c.soft; lines.forEach((ln, i) => ctx.fillText(ln, x + 34 * s, yy + 28 * s + i * 36 * s));
    yy += h + 14 * s;
  }
}
const sourceOf = (w) => {
  const issued = w.issuedDate ? new Date(w.issuedDate) : null;
  return w.isManual ? 'Issued by MyWeatherUK' : `Issued by the Met Office${issued ? `, ${hm.format(issued)} ${dayShort.format(issued)}` : ''}`;
};

/* ── the two shapes ─────────────────────────────────────────────────────── */
async function draw(w, { shape, look, logo }) {
  const canvas = document.createElement('canvas'), [W, H] = SIZE[shape];
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d'), c = LOOK[look], sev = SEV[w.severity] || SEV.Yellow, facts = factsOf(w);
  const L = Number(w.likelihood), I = Number(w.impactLevel), rated = L >= 1 && L <= 4 && I >= 1 && I <= 4, words = String(w.description || w.headline || '');
  const line = (x, y, width) => { ctx.fillStyle = c.line; ctx.fillRect(x, y, width, 2); };
  ctx.fillStyle = c.page; ctx.fillRect(0, 0, W, H);
  if (shape === 'tall') {
    const x = 56, width = W - 112, mapY = 284, mapH = facts.length ? 596 : 734, bandH = rated ? 376 : 0, bandY = 1800 - bandH;
    drawHead(ctx, w, x, 118, width, 1, c, sev);
    await drawMap(ctx, w, { look, at: { x: 0, y: mapY, w: W, h: mapH }, pad: [46, 40, 46, 40], big: 1.12 });
    line(0, mapY - 1, W); line(0, mapY + mapH - 1, W);
    let y = mapY + mapH + 36;
    drawTimes(ctx, w, x, y, width, 1, c, sev); y += 138;
    if (facts.length) y += drawFacts(ctx, facts, x, y, width, 1, c, sev) + 26;
    const room = bandY - 24 - y, used = block(ctx, words, x, y, width, Math.min(room, 216), { size: 42, least: 28, weight: 680, colour: c.ink });
    drawPoints(ctx, w, x, y + used + 26, width, room - used - 26, 1, c, sev);
    if (rated) { ctx.fillStyle = c.band; ctx.fillRect(0, bandY, W, bandH); drawMatrix(ctx, L, I, x, bandY + 26, 1, c); }
    drawBrand(ctx, logo, x, 1830, 1, c);
    ctx.fillStyle = c.soft; ctx.textAlign = 'right'; ctx.font = font(25, 600); ctx.fillText(sourceOf(w), W - x, 1870); ctx.textAlign = 'left';
  } else {
    const mapW = 1092, x = mapW + 48, width = W - x - 48, s = 0.8, bandH = rated ? 302 : 0, bandY = 984 - bandH;
    await drawMap(ctx, w, { look, at: { x: 0, y: 0, w: mapW, h: H }, pad: [56, 70, 56, 70], big: 1.12, most: 14 });
    ctx.fillStyle = c.line; ctx.fillRect(mapW - 2, 0, 2, H);
    drawHead(ctx, w, x, 48, width, s, c, sev);
    let y = 196;
    line(x, y - 14, width);
    drawTimes(ctx, w, x, y, width, s, c, sev); y += 112;
    if (facts.length) y += drawFacts(ctx, facts, x, y, width, s, c, sev) + 18;
    const room = bandY - 18 - y, used = block(ctx, words, x, y, width, Math.min(room, 150), { size: 33, least: 22, weight: 680, colour: c.ink });
    drawPoints(ctx, w, x, y + used + 18, width, room - used - 18, s, c, sev);
    if (rated) { ctx.fillStyle = c.band; ctx.fillRect(mapW, bandY, W - mapW, bandH); drawMatrix(ctx, L, I, x, bandY + 20, s, c); }
    drawBrand(ctx, logo, x, 1008, 0.8, c);
    ctx.fillStyle = c.soft; ctx.textAlign = 'right'; ctx.font = font(20, 600); ctx.fillText(sourceOf(w), W - 48, 1039); ctx.textAlign = 'left';
  }
  return canvas;
}

/* ── several warnings in one picture ────────────────────────────────────────
   2 Jan 2027, at the user's request: "pick lets say 3 warnings, and the 3 warnings will show all in 1 pick with the times, small description and their
   impact matrix". A heading, then a card for each: its own map (two warnings often cover the same ground), what it is, when, a short description and
   its matrix. In the tall picture the cards are rows, in the wide one columns, and every card has the same sizes. */
export const MOST = 4, MOST_ON_MAP = 8;
/** In the order they begin, the more severe first where two begin together. */
export const inOrder = (list) => [...list].sort((a, b) => (Date.parse(a.validFrom) || 0) - (Date.parse(b.validFrom) || 0) || ['Red', 'Amber', 'Yellow'].indexOf(a.severity) - ['Red', 'Amber', 'Yellow'].indexOf(b.severity));
const COUNT = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight'];
/* the days they cover, "Saturday 2 to Monday 4 January" */
function spanOf(list) {
  const from = Math.min(...list.map((w) => Date.parse(w.validFrom)).filter(Number.isFinite)), to = Math.max(...list.map((w) => Date.parse(w.validTo)).filter(Number.isFinite));
  if (!Number.isFinite(from)) return '';
  /* a warning that ends at midnight does not reach into the next day */
  const a = dayLong.format(from), b = Number.isFinite(to) ? dayLong.format(Math.max(from, to - 60e3)) : a;
  return a === b ? a : a.split(' ').pop() === b.split(' ').pop() ? `${a.replace(/ \S+$/, '')} to ${b}` : `${a} to ${b}`;
}
const ratedOf = (w) => { const L = Number(w.likelihood), I = Number(w.impactLevel); return L >= 1 && L <= 4 && I >= 1 && I <= 4; };
const sayOf = (w) => String(w.description || w.headline || factsOf(w).map((f) => f.value).slice(0, 2).join(' · ') || '');
/* the largest letters, one size for every card, at which each description is whole in `room` */
function sayAll(ctx, list, width, room, s) {
  let size = Math.round(38 * s);
  const least = Math.round(28 * s), whole = (w) => { ctx.font = font(size, 620); return wrap(ctx, sayOf(w), width).length * size * 1.3 <= room; };
  while (size > least && !list.every(whole)) size -= 1;
  return size;
}
const WORDS = 158 + 118, MATRIX_H = 318;                     // the height of the heading and the times, and of the matrix, at size 1
/* a card's heading, its times and its description, from the top down */
function drawSays(ctx, w, x, y, width, room, s, c, say) {
  const sev = SEV[w.severity] || SEV.Yellow;
  drawHead(ctx, w, x, y, width, s, c, sev);
  drawTimes(ctx, w, x, y + 158 * s, width, s, c, sev);
  ctx.textAlign = 'left';
  block(ctx, sayOf(w), x, y + WORDS * s, width, room, { size: say, least: say, weight: 620, colour: c.ink });
}
async function drawSeveral(list, { shape, look, logo }) {
  const canvas = document.createElement('canvas'), [W, H] = SIZE[shape], n = list.length, c = LOOK[look], ctx = canvas.getContext('2d'), tall = shape === 'tall';
  canvas.width = W; canvas.height = H;
  ctx.fillStyle = c.page; ctx.fillRect(0, 0, W, H);
  const head = `${COUNT[n] || n} weather warnings`, span = spanOf(list), M = 40, gap = tall ? 18 : 20, top = tall ? 250 : 142, foot = tall ? 1812 : 984;
  ctx.fillStyle = c.ink;
  if (tall) { fitted(ctx, head, 72, 820, W - 112, 40); ctx.fillText(head, 56, 168); ctx.fillStyle = c.soft; ctx.font = font(34, 620); ctx.fillText(span, 56, 218); }
  else { ctx.font = font(60, 820); ctx.fillText(head, M, 88); const hw = ctx.measureText(head).width; ctx.fillStyle = c.soft; ctx.font = font(32, 620); ctx.fillText(span, M + hw + 28, 88); }
  /* rows with the map at the side, or columns with it on top: whichever leaves the words the more room */
  const rows = tall ? n < 4 : n < 3, across = rows ? 1 : tall ? 2 : n, down = rows ? n : tall ? 2 : 1;
  const cw = (W - 2 * M - gap * (across - 1)) / across, h = (foot - top - gap * (down - 1)) / down;
  const s = rows ? (tall ? { 2: 0.84, 3: 0.64 }[n] : 0.78) : (n === 3 ? 0.7 : 0.58), pad = rows ? 26 * Math.max(s, 0.6) : 24 * s + 6, rated = list.some(ratedOf);
  /* in a wide row the matrix stands beside the words, else under them */
  const beside = rows && !tall, side = rows ? (tall ? (n === 2 ? 400 : 380) : 560) : 0, matrixW = beside && rated ? 490 : 0;
  const wide = cw - (rows ? side + 34 + 28 : pad * 2) - (matrixW ? matrixW + 30 : 0), under = rated && !beside ? (MATRIX_H + 20) * s : 0;
  let room, mapH = h;
  if (rows) room = h - pad * 2 - WORDS * s - under;
  else {
    /* as much map as the longest description leaves */
    ctx.font = font(Math.round(32 * s), 620);
    room = Math.max(...list.map((w) => wrap(ctx, sayOf(w), wide).length)) * Math.round(32 * s) * 1.3 + 2;
    mapH = Math.max(h * 0.3, h - 8 - pad * 2 - WORDS * s - under - room);
    room = h - mapH - 8 - pad * 2 - WORDS * s - under;
  }
  const say = sayAll(ctx, list, wide, room, s);
  for (let i = 0; i < n; i += 1) {
    const w = list[i], x = M + (i % across) * (cw + gap), y = top + Math.floor(i / across) * (h + gap), colour = (SEV[w.severity] || SEV.Yellow).fill;
    ctx.save(); rounded(ctx, x, y, cw, h, 34); ctx.clip();
    ctx.fillStyle = c.band; ctx.fillRect(x, y, cw, h);
    await drawMap(ctx, w, { look, at: { x, y, w: rows ? side : cw, h: mapH }, pad: [28, 28, 28, 28], big: 0.86, most: 5 });   // eslint-disable-line no-await-in-loop
    ctx.fillStyle = colour; if (rows) ctx.fillRect(x + side, y, 8, h); else ctx.fillRect(x, y + mapH, cw, 8);
    ctx.restore();
    const tx = rows ? x + side + 34 : x + pad, ty = rows ? y + pad : y + mapH + 8 + pad;
    drawSays(ctx, w, tx, ty, wide, room, s, c, say);
    if (ratedOf(w)) {
      const L = Number(w.likelihood), I = Number(w.impactLevel);
      if (beside) drawMatrix(ctx, L, I, x + cw - matrixW - 24, y + (h - MATRIX_H * 0.84) / 2, 0.84, c, matrixW);
      else drawMatrix(ctx, L, I, tx, y + h - pad - MATRIX_H * s, s, c, wide);
    }
  }
  drawBrand(ctx, logo, tall ? 56 : M, tall ? 1836 : 1006, tall ? 0.95 : 0.84, c);
  ctx.fillStyle = c.soft; ctx.textAlign = 'right'; ctx.font = font(tall ? 25 : 22, 600); ctx.fillText(sourceFor(list), W - (tall ? 56 : M), tall ? 1874 : 1039); ctx.textAlign = 'left';
  return canvas;
}
/* ── all of them on one map ─────────────────────────────────────────────────
   2 Jan 2027, at the user's request: "have the warnings I select all in 1 map, with their names, and live times and severity". One large map with every
   area on it, and for each warning a plate that says what it is, how severe and when, tied by a line to its own ground. The plates are placed on a
   grid of 10 px: off the warned ground and near their own where there is room, never over one another or over where another one's line ends. */
const G = 10;
/* when it is in force, "Sat 18:00 – Sun 12:00"; the day once where it is one */
const dayOnly = fmt({ weekday: 'short' });
function spell(w) {
  const a = w.validFrom ? new Date(w.validFrom) : null, b = w.validTo ? new Date(w.validTo) : null;
  if (!a) return b ? `Until ${dayOnly.format(b)} ${hm.format(b)}` : 'In force';
  return b ? `${dayOnly.format(a)} ${hm.format(a)} – ${dayLong.format(a) === dayLong.format(b) ? '' : `${dayOnly.format(b)} `}${hm.format(b)}` : `From ${dayOnly.format(a)} ${hm.format(a)}`;
}
/* the plates: where each goes and how it is drawn */
function platesFor(ctx, list, c, s) {
  const H = 128 * s, mark = 96 * s, sizes = list.map((w) => {
    ctx.font = font(38 * s, 800); let wide = ctx.measureText(String(w.type || 'Weather')).width;
    ctx.font = font(25 * s, 680); wide = Math.max(wide, ctx.measureText([`${w.severity || 'Yellow'} warning`, stormOf(w)].filter(Boolean).join(' · ')).width);
    ctx.font = font(27 * s, 720); return [mark + 22 * s + Math.max(wide, ctx.measureText(spell(w)).width) + 26 * s, H];
  });
  return (px, at) => {
    const gw = Math.ceil(at.w / G), gh = Math.ceil(at.h / G), owner = new Uint8Array(gw * gh);
    /* which ground is warned, and by how many */
    const cells = list.map((w) => {
      const cv = document.createElement('canvas'); cv.width = gw; cv.height = gh;
      const g = cv.getContext('2d', { willReadFrequently: true });
      g.beginPath();
      for (const poly of polygonsIn(w)) for (const ring of poly) { ring.forEach(([lon, lat], i) => { const [x, y] = px(lon, lat); if (i) g.lineTo((x - at.x) / G, (y - at.y) / G); else g.moveTo((x - at.x) / G, (y - at.y) / G); }); g.closePath(); }
      g.fill('evenodd');
      const d = g.getImageData(0, 0, gw, gh).data, on = new Uint8Array(gw * gh);
      for (let i = 0; i < on.length; i += 1) if (d[i * 4 + 3] > 127) { on[i] = 1; owner[i] += 1; }
      return on;
    });
    /* the middle of a warning's own ground: the cell furthest from its edge, on ground no other warning has if it has enough of that */
    const middle = (on) => {
      const deepest = (ok) => {
        const d = new Float32Array(gw * gh); let best = 0, where = -1;
        for (let i = 0; i < d.length; i += 1) d[i] = ok(i) ? 1e6 : 0;
        for (let y = 0; y < gh; y += 1) for (let x = 0; x < gw; x += 1) { const i = y * gw + x; if (d[i]) d[i] = Math.min(d[i], (x ? d[i - 1] : 0) + 1, (y ? d[i - gw] : 0) + 1, (x && y ? d[i - gw - 1] : 0) + 1.4, (y && x < gw - 1 ? d[i - gw + 1] : 0) + 1.4); }
        for (let y = gh - 1; y >= 0; y -= 1) for (let x = gw - 1; x >= 0; x -= 1) {
          const i = y * gw + x; if (!d[i]) continue;
          d[i] = Math.min(d[i], (x < gw - 1 ? d[i + 1] : 0) + 1, (y < gh - 1 ? d[i + gw] : 0) + 1, (x < gw - 1 && y < gh - 1 ? d[i + gw + 1] : 0) + 1.4, (y < gh - 1 && x ? d[i + gw - 1] : 0) + 1.4);
          if (d[i] > best) { best = d[i]; where = i; }
        }
        return [best, where];
      };
      const own = deepest((i) => on[i] && owner[i] === 1), [, i] = own[0] >= 2.5 ? own : deepest((k) => on[k] === 1);
      return i < 0 ? null : [at.x + ((i % gw) + 0.5) * G, at.y + (Math.floor(i / gw) + 0.5) * G];
    };
    const ends = cells.map(middle);
    /* how much warned ground lies under a box: a table of sums */
    const sum = new Float64Array((gw + 1) * (gh + 1));
    for (let y = 0; y < gh; y += 1) for (let x = 0; x < gw; x += 1) sum[(y + 1) * (gw + 1) + x + 1] = (owner[y * gw + x] ? 1 : 0) + sum[y * (gw + 1) + x + 1] + sum[(y + 1) * (gw + 1) + x] - sum[y * (gw + 1) + x];
    const under = (b) => { const X0 = Math.max(0, Math.floor((b[0] - at.x) / G)), Y0 = Math.max(0, Math.floor((b[1] - at.y) / G)), X1 = Math.min(gw, Math.ceil((b[2] - at.x) / G)), Y1 = Math.min(gh, Math.ceil((b[3] - at.y) / G)), q = gw + 1; return sum[Y1 * q + X1] - sum[Y0 * q + X1] - sum[Y1 * q + X0] + sum[Y0 * q + X0]; };
    const hit = (p, q, gap) => p[0] - gap < q[2] && p[2] + gap > q[0] && p[1] - gap < q[3] && p[3] + gap > q[1], has = (b, [x, y], gap) => x > b[0] - gap && x < b[2] + gap && y > b[1] - gap && y < b[3] + gap;
    const cross = (a, b, p, q) => { const o = (u, v, w) => Math.sign((v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0])); return o(a, b, p) !== o(a, b, q) && o(p, q, a) !== o(p, q, b); };
    const through = (b, p, q) => has(b, p, 0) || has(b, q, 0) || cross([b[0], b[1]], [b[2], b[3]], p, q) || cross([b[2], b[1]], [b[0], b[3]], p, q);
    const tie = (b, [x, y]) => [Math.max(b[0], Math.min(b[2], x)), Math.max(b[1], Math.min(b[3], y))], edge = 20 * s;
    const put = (i, done) => {
      const [w, h] = sizes[i], end = ends[i] || [at.x + at.w / 2, at.y + at.h / 2]; let best = null;
      for (let y = at.y + edge; y + h <= at.y + at.h - edge; y += 20) for (let x = at.x + edge; x + w <= at.x + at.w - edge; x += 20) {
        const b = [x, y, x + w, y + h], t = tie(b, end);
        if (done.some((o) => hit(b, o.b, 14 * s) || through(b, o.t, o.end) || through(o.b, t, end) || cross(t, end, o.t, o.end)) || ends.some((e, k) => e && k !== i && has(b, e, 16 * s))) continue;
        const cost = Math.hypot(t[0] - end[0], t[1] - end[1]) + under(b) * 2.2 / s ** 2 + (has(b, end, 0) ? 60 : 0);
        if (!best || cost < best.cost) best = { b, t, end, cost, i, tied: !has(b, end, 10 * s) && !!ends[i] };
      }
      return best;
    };
    /* the order they are placed in decides who gets the good spots: every turn of the list is tried both ways, and the best whole is kept */
    let plan = null;
    for (let turn = 0; turn < list.length * 2; turn += 1) {
      const order = list.map((_, i) => (i + turn) % list.length); if (turn >= list.length) order.reverse();
      const done = []; let cost = 0;
      for (const i of order) { const one = put(i, done); if (one) { done.push(one); cost += one.cost; } else cost += 1e5; }
      if (!plan || cost < plan.cost) plan = { done, cost };
    }
    const paint = () => {
      for (const { t, end, tied, i } of plan.done) {
        if (!tied) continue;
        const sev = SEV[list[i].severity] || SEV.Yellow;
        ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(...t); ctx.lineTo(...end); ctx.strokeStyle = c.halo; ctx.lineWidth = 9 * s; ctx.stroke(); ctx.strokeStyle = c.ink; ctx.lineWidth = 4 * s; ctx.stroke();
        ctx.beginPath(); ctx.arc(end[0], end[1], 10 * s, 0, Math.PI * 2); ctx.fillStyle = sev.fill; ctx.fill(); ctx.lineWidth = 4.5 * s; ctx.strokeStyle = c.ink; ctx.stroke();
      }
      for (const { b: [x, y, x1, y1], i } of plan.done) {
        const w = list[i], sev = SEV[w.severity] || SEV.Yellow, W = x1 - x, h = y1 - y, tx = x + mark + 20 * s;
        ctx.save(); ctx.shadowColor = 'rgba(4,10,24,0.34)'; ctx.shadowBlur = 24 * s; ctx.shadowOffsetY = 7 * s; box(ctx, x, y, W, h, 24 * s, c.cell); ctx.restore();
        ctx.save(); rounded(ctx, x, y, W, h, 24 * s); ctx.clip(); ctx.fillStyle = sev.fill; ctx.fillRect(x, y, mark, h); ctx.restore();
        symbol(ctx, w.type, x + mark * 0.16, y + (h - mark * 0.68) / 2, mark * 0.68, sev.ink);
        ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
        ctx.fillStyle = c.ink; ctx.font = font(38 * s, 800); ctx.fillText(String(w.type || 'Weather'), tx, y + 45 * s);
        ctx.fillStyle = c.soft; ctx.font = font(25 * s, 680); ctx.fillText([`${w.severity || 'Yellow'} warning`, stormOf(w)].filter(Boolean).join(' · '), tx, y + 76 * s);
        ctx.fillStyle = c.ink; ctx.font = font(27 * s, 720); ctx.fillText(spell(w), tx, y + 110 * s);
      }
    };
    /* nothing is named under a plate, or along its line */
    const along = ({ t, end }) => { const n = Math.ceil(Math.hypot(end[0] - t[0], end[1] - t[1]) / 14) + 1, half = 15 * s; return Array.from({ length: n + 1 }, (_, k) => [t[0] + ((end[0] - t[0]) * k) / n, t[1] + ((end[1] - t[1]) * k) / n]).map(([x, y]) => [x - half, y - half, x + half, y + half]); };
    return { boxes: [...plan.done.map((d) => d.b), ...plan.done.filter((d) => d.tied).flatMap(along)], paint };
  };
}
async function drawOneMap(list, { shape, look, logo }) {
  const canvas = document.createElement('canvas'), [W, H] = SIZE[shape], n = list.length, c = LOOK[look], ctx = canvas.getContext('2d'), tall = shape === 'tall';
  canvas.width = W; canvas.height = H;
  ctx.fillStyle = c.page; ctx.fillRect(0, 0, W, H);
  const head = `${COUNT[n] || n} weather warnings`, zone = list.find((w) => w.validFrom), under = [spanOf(list), zone && `times in ${ukZone(new Date(zone.validFrom))}`].filter(Boolean).join(' · ');
  const top = tall ? 250 : 124, foot = tall ? 1812 : 990, at = { x: 0, y: top, w: W, h: foot - top };
  ctx.fillStyle = c.ink;
  if (tall) { fitted(ctx, head, 72, 820, W - 112, 40); ctx.fillText(head, 56, 168); ctx.fillStyle = c.soft; ctx.font = font(33, 620); ctx.fillText(under, 56, 218); }
  else { ctx.font = font(58, 820); ctx.fillText(head, 48, 84); const hw = ctx.measureText(head).width; ctx.fillStyle = c.soft; ctx.font = font(31, 620); ctx.fillText(under, 48 + hw + 26, 84); }
  const s = tall ? (n > 5 ? 0.84 : n > 3 ? 1 : 1.16) : n > 5 ? 0.8 : n > 3 ? 0.92 : 1.02;
  /* not so close that the country is lost: at least about six degrees of latitude from top to bottom */
  await drawMap(ctx, list, { look, at, pad: tall ? [110, 120, 110, 120] : [60, 60, 60, 60], big: 1, most: n > 3 ? 6 : 8, close: at.h / 7.4, tags: platesFor(ctx, list, c, s) });
  ctx.fillStyle = c.line; ctx.fillRect(0, top - 1, W, 2); ctx.fillRect(0, foot - 1, W, 2);
  drawBrand(ctx, logo, tall ? 56 : 48, tall ? 1836 : 1010, tall ? 0.95 : 0.84, c);
  ctx.fillStyle = c.soft; ctx.textAlign = 'right'; ctx.font = font(tall ? 25 : 22, 600); ctx.fillText(sourceFor(list), W - (tall ? 56 : 48), tall ? 1874 : 1043); ctx.textAlign = 'left';
  return canvas;
}
/* who issued them: one name where it is one */
function sourceFor(list) {
  const own = list.filter((w) => w.isManual).length;
  return own === list.length ? 'Issued by MyWeatherUK' : own ? 'Issued by the Met Office and MyWeatherUK' : 'Issued by the Met Office';
}

const fontsReady = async () => { try { await document.fonts?.ready; } catch { /* system fonts */ } };

/** The warning as a picture, on a canvas: `shape` tall or wide, `look` light or dark. */
export async function drawWarningPicture(w, { shape = 'tall', look = 'light', logoUrl = '' } = {}) {
  await fontsReady();
  const logo = (logoUrl ? await loadImage(logoUrl) : null) || await loadImage('/logo.png');
  return draw(w, { shape, look, logo });
}
/** Several warnings in one picture: a card for each (two to four), or `onMap` all on one map (up to eight); one alone is the picture of it above. */
export async function drawWarningsPicture(list, { shape = 'tall', look = 'light', logoUrl = '', onMap = false } = {}) {
  if (list.length < 2) return drawWarningPicture(list[0], { shape, look, logoUrl });
  await fontsReady();
  const logo = (logoUrl ? await loadImage(logoUrl) : null) || await loadImage('/logo.png');
  return onMap ? drawOneMap(inOrder(list).slice(0, MOST_ON_MAP), { shape, look, logo }) : drawSeveral(inOrder(list).slice(0, MOST), { shape, look, logo });
}

/** Only the map of a warning's area, `width` × `height` on the page, with a place marked: for Location Weather. Gives a canvas. */
export async function drawWarningArea(w, { width, height, dpr = 2, look = 'dark', place = null }) {
  await fontsReady();
  const canvas = document.createElement('canvas'), W = Math.round(width * dpr), H = Math.round(height * dpr), m = 26 * dpr;
  canvas.width = W; canvas.height = H;
  await drawMap(canvas.getContext('2d'), w, { look, at: { x: 0, y: 0, w: W, h: H }, pad: [m, m, m, m], big: dpr * 0.56, most: width < 420 ? 6 : 9, place });
  return canvas;
}

/** Save a drawn picture as a JPG. Resolves when the download has been handed over. */
export async function saveWarningPicture(canvas, w, { shape, look, count = 1 }) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.94));
  if (!blob) throw new Error('The picture could not be made.');
  const day = w.validFrom ? new Date(w.validFrom).toISOString().slice(0, 10) : 'warning';
  const name = `MyWeatherUK ${count > 1 ? `${count} warnings` : `${w.severity} ${w.type} warning`} ${day} ${shape} ${look}.jpg`.replace(/[\\/:*?"<>|]+/g, '');
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30e3);
  return name;
}
