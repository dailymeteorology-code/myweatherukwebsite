/* Snow Watch (29 Dec 2026, at the user's request): one low in every open ensemble (server/snowwatch), and everything that draws it.
   Four pictures of our own: the forecasts as seats in a parliament that votes on snow in the south; all the lows as a swarm that
   moves over the map; a map that shows what falls when you move the low yourself; and a strip for every town with each forecast in it.
   The page and the picture to download are drawn by the same functions, so they always say the same. */
import { contours } from 'd3-contour';
import { landPaths } from './countryOutlines.js';

/* ── colours ── */
/* what a forecast brings to the south, in the server's order: snow over much of it, over parts of it, little or none; the last one: a forecast without snow of its own */
export const VOTES = [
  { v: 2, name: 'Much of the south', light: '#9C1478', dark: '#FF86CF' },
  { v: 1, name: 'Parts of the south', light: '#EE83C2', dark: '#B4479A' },
  { v: 0, name: 'Little or none', light: '#A3B3C8', dark: '#5E718C' },
];
const NO_SNOW = { light: '#7C8799', dark: '#93A0B4' };
export const voteColour = (v, light = true) => (VOTES.find((q) => q.v === v) || NO_SNOW)[light ? 'light' : 'dark'];

/* what can be shown, in this order; `min` of `chance` is what counts as a yes in the town list */
export const KINDS = {
  snow: { name: 'Snow', at: [1, 2, 5, 10, 20], unit: 'cm', mul: 0.1, key: 's', yes: 1, yesText: '1 cm or more', dot: '#D649AE',
    light: ['#FBDDF0', '#F3AFDC', '#DC6CC3', '#A233A8', '#5B1470'], dark: ['#4B2648', '#7C3576', '#B34DA9', '#E183D4', '#FBD3F3'] },
  rain: { name: 'Rain', at: [1, 5, 10, 20, 40], unit: 'mm', mul: 1, key: 'r', yes: 10, yesText: '10 mm or more', dot: '#2F7FE0',
    light: ['#DCEAFB', '#AFCFF6', '#6BA4EA', '#2B6CC8', '#143F86'], dark: ['#16304F', '#1F4E85', '#3277C6', '#6BA9EE', '#C5E0FC'] },
  ice: { name: 'Ice', at: [10, 30, 50, 70, 90], unit: '%', mul: 1, key: 'i', yes: 1, yesText: 'Ice', dot: '#F08A24',
    light: ['#FDE7CF', '#FAC792', '#F29A42', '#CF6C12', '#8A4006'], dark: ['#3E2A16', '#6E4517', '#A9661A', '#EC9A42', '#FCD9AE'] },
  gust: { name: 'Wind', at: [30, 40, 50, 60, 70], unit: 'mph', mul: 1, key: 'g', yes: 50, yesText: 'Gusts of 50 mph or more', dot: '#1B93A8',
    light: ['#DDEFF2', '#A9DAE2', '#5FB7C8', '#1F88A0', '#0B5468'], dark: ['#12343D', '#1B5B6B', '#2A8CA5', '#66C3D6', '#CDF0F8'] },
};
export const KIND_IDS = Object.keys(KINDS);
const LOOK = {
  light: { sea: '#DFE9F3', land: '#FFFFFF', plain: '#F3F5F8', coast: '#7A889C', ink: '#0B1A31', sub: '#4A5A72', rule: 'rgba(11,26,49,0.14)', halo: 'rgba(255,255,255,0.92)', card: '#FFFFFF', empty: '#E9EDF3', low: '#0B1A31', lowInk: '#FFFFFF' },
  dark: { sea: '#0D1828', land: '#1E2C41', plain: '#1B283B', coast: '#7D8FA8', ink: '#F2F6FB', sub: '#B9C6D8', rule: 'rgba(255,255,255,0.16)', halo: 'rgba(10,17,29,0.88)', card: '#0E1624', empty: '#1C2737', low: '#F2F6FB', lowInk: '#0B1A31' },
};
export const look = (light) => LOOK[light ? 'light' : 'dark'];
export const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
export const PIN = '#E11D48';

/* ── words ── */
const london = (iso, opt, lang = 'en-GB') => new Date(iso).toLocaleString(lang, { timeZone: 'Europe/London', ...opt });
export const clock = (iso) => london(iso, { hour: '2-digit', minute: '2-digit', hour12: false });
export const dayMonth = (iso) => london(iso, { day: 'numeric', month: 'short' });
export const updatedText = (iso) => `${clock(iso)}, ${dayMonth(iso)}`;
export const runText = (iso) => `${iso.slice(11, 13)}Z`;
/** An hour of the watch as a time: "Fri 1 Jan, 10:00". */
export const hourIso = (watch, h) => new Date(Date.parse(watch.event.track[0]) + h * 3600e3).toISOString();
export const hourText = (watch, h) => { const t = hourIso(watch, h); return `${london(t, { weekday: 'short' })} ${dayMonth(t)}, ${clock(t)}`; };
/** The ensembles with their runs: "ECMWF ENS 12Z, NOAA GEFS 12Z"; the day too where a run is not of the newest day. */
export function sourcesText(sources) {
  const newest = sources.reduce((a, s) => (s.run > a ? s.run : a), '').slice(0, 10);
  return sources.map((s) => `${s.name} ${runText(s.run)}${s.run.slice(0, 10) === newest ? '' : ` (${dayMonth(s.run)})`}`).join(', ');
}
/** The forecasts that bring snow to at least parts of the south, in per cent: the two first groups, rounded together. */
export const snowShare = (votes) => 100 - votes.pct[2];
/** The place on the meridian nearest to a latitude. */
export const nearPlace = (watch, lat) => watch.event.along.reduce((a, b) => (Math.abs(b.lat - lat) < Math.abs(a.lat - lat) ? b : a)).name;
/** How many forecasts take the low past within 30 miles of a latitude on the meridian. */
export const passing = (watch, lat) => watch.lines.filter((l) => l.lat != null && Math.abs(l.lat - lat) <= 0.434).length;

/* ── maps ── */
/* the Atlantic to the North Sea: Mercator, the east side fixed */
export const WIDE = { w: -33, e: 8, s: 45.4, n: 61.6 };
const mercator = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
/** Longitude and latitude to the pixels of a box W wide and H high, filled by the frame: what does not fit falls away in the west or in north and south alike. */
export function wideProjection(W, H, f = WIDE) {
  const x = (f.e - f.w) * (Math.PI / 180), y0 = mercator(f.s), y1 = mercator(f.n), k = Math.max(W / x, H / (y1 - y0)), mid = H / 2, ym = (y0 + y1) / 2;
  const project = (lon, lat) => [W - (f.e - lon) * (Math.PI / 180) * k, mid - (mercator(lat) - ym) * k];
  const lon = (px) => f.e - ((W - px) / k) * (180 / Math.PI), lat = (py) => (Math.atan(Math.exp(ym + (mid - py) / k)) * 360) / Math.PI - 90;
  return { project, box: { w: lon(0), e: f.e, n: lat(0), s: lat(H) }, k };
}
/** The British Isles and the Channel in a box: longitudes drawn together as they are at 55 N. */
export const ISLES = { w: -10.9, e: 2.3, s: 48.3, n: 60.95 };
export const TALL = 1.655;
export function islesProjection(W, H, f = ISLES) {
  const c = Math.cos((54.6 * Math.PI) / 180), k = Math.min(W / ((f.e - f.w) * c), H / (f.n - f.s));
  const ox = (W - (f.e - f.w) * c * k) / 2, oy = (H - (f.n - f.s) * k) / 2;
  const project = (lon, lat) => [ox + (lon - f.w) * c * k, oy + (f.n - lat) * k];
  return { project, latOf: (y) => f.n - (y - oy) / k, box: { w: f.w - ox / (c * k), e: f.e + ox / (c * k), n: f.n + oy / k, s: f.s - oy / k }, k };
}
/* the land, once for each size */
const drawn = new Map();
const OURS = ['United Kingdom', 'Ireland', 'Isle of Man'];
async function landFor(key, view, names = null) {
  if (!drawn.has(key)) {
    drawn.set(key, landPaths({ project: view.project, box: view.box, names }).then((ds) => ds.map((d) => new Path2D(d))));
    if (drawn.size > 24) drawn.delete(drawn.keys().next().value);
  }
  return drawn.get(key);
}
export const wideLand = (W, H, view) => landFor(`w${W}x${H}`, view);
/** All the land of the map of the British Isles, and that of the islands alone: [all, ours]. */
export const islesLand = (W, H, view) => Promise.all([landFor(`a${W}x${H}`, view), landFor(`i${W}x${H}`, view, OURS)]);

/* ── text on a canvas ── */
export function text(ctx, s, x, y, { size, weight = 600, colour, align = 'left', halo = null, font = FONT, width = null }) {
  ctx.save();
  ctx.font = `${weight} ${size}px ${font}`; ctx.textAlign = align; ctx.textBaseline = 'alphabetic';
  if (width) { while (size > 8 && ctx.measureText(s).width > width) { size -= 0.5; ctx.font = `${weight} ${size}px ${font}`; } }   // eslint-disable-line no-param-reassign
  if (halo) { ctx.lineJoin = 'round'; ctx.strokeStyle = halo; ctx.lineWidth = size * 0.28; ctx.strokeText(s, x, y); }
  ctx.fillStyle = colour; ctx.fillText(s, x, y);
  const w = ctx.measureText(s).width;
  ctx.restore();
  return w;
}
export function wrapText(ctx, s, width, { size, weight = 600, font = FONT }) {
  ctx.save(); ctx.font = `${weight} ${size}px ${font}`;
  const out = [];
  let cur = '';
  for (const w of String(s).split(' ')) { const nx = cur ? `${cur} ${w}` : w; if (cur && ctx.measureText(nx).width > width) { out.push(cur); cur = w; } else cur = nx; }
  if (cur) out.push(cur);
  ctx.restore();
  return out;
}
export function box(ctx, x, y, w, h, r) {
  const q = Math.min(r, w / 2, h / 2);
  ctx.beginPath(); ctx.moveTo(x + q, y); ctx.arcTo(x + w, y, x + w, y + h, q); ctx.arcTo(x + w, y + h, x, y + h, q); ctx.arcTo(x, y + h, x, y, q); ctx.arcTo(x, y, x + w, y, q); ctx.closePath();
}

/* ── 1. the vote ── */
/** Seats in a half circle of radius 1, from its left end to its right one: as many rows as set the seats as far apart as the rows. */
export function seatPlan(n, inner = 0.46) {
  let best = null;
  for (let rows = 2; rows <= 18; rows += 1) {
    const gap = (1 - inner) / (rows - 1), radii = Array.from({ length: rows }, (_, i) => inner + i * gap), sum = radii.reduce((a, b) => a + b, 0), arc = (Math.PI * sum) / n, off = Math.abs(Math.log(arc / gap));
    if (!best || off < best.off) best = { off, gap, radii, sum, arc };
  }
  const want = best.radii.map((r) => (n * r) / best.sum), count = want.map(Math.floor), left = n - count.reduce((a, b) => a + b, 0);
  [...want.keys()].sort((a, b) => want[b] - count[b] - (want[a] - count[a])).slice(0, left).forEach((i) => { count[i] += 1; });
  const at = best.radii.flatMap((r, i) => Array.from({ length: count[i] }, (_, k) => ({ a: count[i] > 1 ? Math.PI * (1 - k / (count[i] - 1)) : Math.PI / 2, r })));
  at.sort((p, q) => q.a - p.a || p.r - q.r);
  return { size: Math.min(best.gap, best.arc) * 0.42, at: at.map((p) => [Math.cos(p.a) * p.r, Math.sin(p.a) * p.r]) };
}
/** The forecasts with a vote, in the order of their seats: most snow first. */
export const voters = (watch) => watch.lines.filter((l) => l.v >= 0).sort((a, b) => b.v - a.v || b.w - a.w);
export function voteLayout(watch, W, H, pad = 4) {
  const who = voters(watch), plan = seatPlan(who.length), R = Math.min((W / 2 - pad) / (1 + plan.size), (H - pad) / (1 + 2 * plan.size)), cx = W / 2, cy = H - pad - plan.size * R;
  return { R, cx, cy, size: plan.size * R, seats: who.map((l, i) => ({ l, x: cx + plan.at[i][0] * R, y: cy - plan.at[i][1] * R })) };
}
export function drawVote(ctx, { W, H, watch, light = true, hot = null, words = true, simple = false }) {
  const c = look(light), { R, cx, cy, size, seats } = voteLayout(watch, W, H);
  ctx.save();
  if (simple) {                                                    // three bands in place of the seats
    const r = R * 0.79, wide = R * 0.36, gap = 0.012 * Math.PI, all = watch.votes.n;
    let from = Math.PI;
    ctx.lineWidth = wide; ctx.lineCap = 'butt';
    watch.votes.seats.forEach((n, i) => { const to = from + (n / all) * Math.PI; if (n) { ctx.strokeStyle = voteColour(VOTES[i].v, light); ctx.beginPath(); ctx.arc(cx, cy + size, r, from + (i ? gap / 2 : 0), Math.max(from + gap, to - (i < 2 ? gap / 2 : 0))); ctx.stroke(); } from = to; });
  } else for (const s of seats) { ctx.fillStyle = voteColour(s.l.v, light); ctx.beginPath(); ctx.arc(s.x, s.y, size, 0, 2 * Math.PI); ctx.fill(); }
  const h = !simple && hot && seats.find((s) => s.l === hot);
  if (h) { ctx.strokeStyle = c.ink; ctx.lineWidth = Math.max(2, size * 0.36); ctx.beginPath(); ctx.arc(h.x, h.y, size * 1.28, 0, 2 * Math.PI); ctx.stroke(); }
  if (words) {
    text(ctx, `${snowShare(watch.votes)}%`, cx, cy - R * 0.115, { size: R * 0.245, weight: 850, colour: c.ink, align: 'center' });
    text(ctx, 'of the forecasts bring', cx, cy - R * 0.035, { size: R * 0.054, weight: 700, colour: c.sub, align: 'center' });
    text(ctx, 'snow to the south', cx, cy + R * 0.03, { size: R * 0.054, weight: 700, colour: c.sub, align: 'center' });
  }
  ctx.restore();
}
export function seatAt(watch, W, H, x, y) {
  const { size, seats } = voteLayout(watch, W, H);
  let best = null, bd = size * 1.7;
  for (const s of seats) { const d = Math.hypot(s.x - x, s.y - y); if (d < bd) { bd = d; best = s; } }
  return best;
}

/* ── 2. the swarm ── */
/** Where a forecast has the low at an hour of the watch: [lon, lat], or null before it is there and after it has gone. Its points are two hours apart, the last one at its last hour. */
export function lowAt(l, h) {
  if (!l.xy || h < l.h || h > l.e) return null;
  const n = l.xy.length / 2, i = Math.min(n - 2, Math.floor((h - l.h) / 2)), a = l.h + 2 * i, b = i === n - 2 ? l.e : a + 2, f = b > a ? (h - a) / (b - a) : 0;
  return [l.xy[2 * i] + f * (l.xy[2 * i + 2] - l.xy[2 * i]), l.xy[2 * i + 1] + f * (l.xy[2 * i + 3] - l.xy[2 * i + 1])];
}
/** The corridor all the lows take, as a soft glow: drawn small and made large, which blurs it. */
export function glowOf(watch, W, H, view, light = true) {
  const q = 9, cv = document.createElement('canvas');
  cv.width = Math.ceil(W / q); cv.height = Math.ceil(H / q);
  const g = cv.getContext('2d');
  g.scale(1 / q, 1 / q); g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = Math.max(18, W * 0.042); g.globalAlpha = light ? 0.013 : 0.02;
  for (const l of watch.lines) {
    if (!l.xy) continue;
    g.strokeStyle = l.v > 0 ? (light ? '#C22F97' : '#FF7CCB') : (light ? '#5F7796' : '#7E97B8');
    g.beginPath();
    for (let i = 0; i < l.xy.length; i += 2) { const [x, y] = view.project(l.xy[i], l.xy[i + 1]); if (i) g.lineTo(x, y); else g.moveTo(x, y); }
    g.stroke();
  }
  return cv;
}
/** What stands still under the swarm: the sea, the land and the glow. */
export function drawGround(ctx, { W, H, land, glow, light = true, dot = 5 }) {
  const c = look(light);
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
  ctx.fillStyle = c.sea; ctx.fillRect(0, 0, W, H);
  if (land) { ctx.fillStyle = c.land; for (const p of land) ctx.fill(p); }
  if (glow) { ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(glow, 0, 0, W, H); }
  if (land) { ctx.strokeStyle = c.coast; ctx.lineWidth = Math.max(0.7, dot * 0.17); ctx.lineJoin = 'round'; for (const p of land) ctx.stroke(p); }
  ctx.restore();
}
/** Every low at an hour of the watch, each with where it was in the hours before. `hot`: one forecast brought forward, with all of its way. */
export function drawLows(ctx, { W, H, watch, view, h, light = true, hot = null, dot = 5, tail = 5 }) {
  const c = look(light), { project } = view;
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
  /* those with the most snow last, on top */
  for (const v of [-1, 0, 1, 2]) {
    const colour = voteColour(v, light);
    for (const l of watch.lines) {
      if (l.v !== v) continue;
      const p = lowAt(l, h);
      if (!p) continue;
      const [x, y] = project(p[0], p[1]);
      if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue;
      const from = Math.max(l.h, h - tail);
      if (h > from) {                                             // where it was in the hours before, fading out behind it
        const way = [0, 1, 2, 3, 4].map((k) => lowAt(l, from + ((h - from) * k) / 4)).filter(Boolean).map((q) => project(q[0], q[1])), g = ctx.createLinearGradient(way[0][0], way[0][1], x, y);
        g.addColorStop(0, `${colour}00`); g.addColorStop(1, `${colour}80`);
        ctx.strokeStyle = g; ctx.lineWidth = dot * 1.3; ctx.lineCap = 'butt'; ctx.lineJoin = 'round';
        ctx.beginPath(); way.forEach((q, k) => (k ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.stroke();
      }
      ctx.beginPath(); ctx.arc(x, y, dot, 0, 2 * Math.PI);
      if (v < 0) { ctx.fillStyle = c.halo; ctx.fill(); ctx.strokeStyle = colour; ctx.lineWidth = dot * 0.32; ctx.stroke(); } else { ctx.fillStyle = colour; ctx.fill(); ctx.strokeStyle = light ? 'rgba(255,255,255,0.9)' : 'rgba(10,17,29,0.8)'; ctx.lineWidth = dot * 0.2; ctx.stroke(); }
    }
  }
  if (hot?.xy) {
    ctx.strokeStyle = c.ink; ctx.lineWidth = dot * 0.5; ctx.lineJoin = 'round'; ctx.beginPath();
    for (let i = 0; i < hot.xy.length; i += 2) { const [x, y] = project(hot.xy[i], hot.xy[i + 1]); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
    ctx.stroke();
    const p = lowAt(hot, h);
    if (p) { const [x, y] = project(p[0], p[1]); ctx.fillStyle = voteColour(hot.v, light); ctx.beginPath(); ctx.arc(x, y, dot * 1.5, 0, 2 * Math.PI); ctx.fill(); ctx.stroke(); }
  }
  ctx.restore();
}
export function dotAt(watch, view, h, x, y, reach) {
  let best = null, bd = reach;
  for (const l of watch.lines) { const p = lowAt(l, h); if (!p) continue; const [px, py] = view.project(p[0], p[1]), d = Math.hypot(px - x, py - y); if (d < bd) { bd = d; best = l; } }
  return best;
}

/* ── 3. the low you move ── */
/** The latitudes it can be put at for a kind: where enough forecasts have a say. */
export function reach(watch, kind = 'snow') { const r = watch.moves.filter((m) => m[kind]).map((m) => m.lat); return r.length ? [r[0], r[r.length - 1]] : null; }
/** What falls with the low at a latitude: the field on the server's grid, between the two rows it lies between; null where too few forecasts take it there. */
export function fieldAt(watch, kind, lat) {
  const { grid, moves } = watch, i = moves.findIndex((m) => m.lat > lat + 1e-6), b = i < 0 ? moves[moves.length - 1] : moves[i], a = i < 0 ? b : moves[i - 1];
  if (!a?.[kind] || !b?.[kind]) return null;
  const f = b.lat > a.lat ? (lat - a.lat) / (b.lat - a.lat) : 0, out = new Float32Array(grid.nx * grid.ny), A = a[kind], B = b[kind];
  grid.cells.forEach((q, k) => { out[q] = A[k] * (1 - f) + B[k] * f; });
  return out;
}
/* a field on the server's grid made finer (every cell into K x K, between the cells) and rounded a little, for even outlines */
const K = 4;
export function finer(grid, a, mul = 1) {
  const { nx, ny } = grid, w = (nx - 1) * K + 1, h = (ny - 1) * K + 1, out = new Float32Array(w * h);
  for (let j = 0; j < h; j += 1) {
    const y = Math.min(ny - 2, Math.floor(j / K)), fy = j / K - y;
    for (let i = 0; i < w; i += 1) {
      const x = Math.min(nx - 2, Math.floor(i / K)), fx = i / K - x, q = y * nx + x;
      out[j * w + i] = ((a[q] * (1 - fx) + a[q + 1] * fx) * (1 - fy) + (a[q + nx] * (1 - fx) + a[q + nx + 1] * fx) * fy) * mul;
    }
  }
  const blur = (f) => {
    const m = new Float32Array(f.length), g = new Float32Array(f.length);
    for (let j = 0; j < h; j += 1) for (let i = 0; i < w; i += 1) { const q = j * w + i; m[q] = (f[q - (i > 0 ? 1 : 0)] + 2 * f[q] + f[q + (i < w - 1 ? 1 : 0)]) / 4; }
    for (let j = 0; j < h; j += 1) for (let i = 0; i < w; i += 1) { const q = j * w + i; g[q] = (m[q - (j > 0 ? w : 0)] + 2 * m[q] + m[q + (j < h - 1 ? w : 0)]) / 4; }
    return g;
  };
  return { w, h, f: blur(blur(out)), d: grid.d / K, lat0: grid.lat0, lon0: grid.lon0 };
}
/** The value of a field at a place, between the cells: what the maps show there. */
export function valueAt(grid, a, lat, lon, mul = 1) {
  const y = (grid.lat0 - lat) / grid.d, x = (lon - grid.lon0) / grid.d;
  if (!a || y < 0 || x < 0 || y > grid.ny - 1 || x > grid.nx - 1) return null;
  const j = Math.min(grid.ny - 2, Math.floor(y)), i = Math.min(grid.nx - 2, Math.floor(x)), fy = y - j, fx = x - i, v = (r, q) => Math.max(0, a[r * grid.nx + q]) * mul;
  return (v(j, i) * (1 - fx) + v(j, i + 1) * fx) * (1 - fy) + (v(j + 1, i) * (1 - fx) + v(j + 1, i + 1) * fx) * fy;
}
/** The British Isles with a field on them, and the low where it was put. `land`: [all, ours]; `lat`: the low's latitude or null. */
export function drawIsles(ctx, { W, H, watch, kind, a, land, light = true, k = 1, view, lat = null, mark = true, scale = KINDS[kind], pin = null }) {
  const c = look(light), s = scale, shade = s[light ? 'light' : 'dark'], { project } = view, { grid } = watch;
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
  ctx.fillStyle = c.sea; ctx.fillRect(0, 0, W, H);
  if (land) {
    ctx.fillStyle = c.plain; for (const p of land[0]) ctx.fill(p);
    ctx.fillStyle = c.land; for (const p of land[1]) ctx.fill(p);
    if (a) {
      ctx.save();
      const clip = new Path2D(); for (const p of land[1]) clip.addPath(p);
      ctx.clip(clip);
      const g = finer(grid, a, s.mul);
      contours().size([g.w, g.h]).thresholds(s.at)(g.f).forEach((m, i) => {
        ctx.fillStyle = shade[i]; ctx.beginPath();
        for (const poly of m.coordinates) for (const ring of poly) {
          ring.forEach(([x, y], q) => { const [px, py] = project(g.lon0 + (x - 0.5) * g.d, g.lat0 - (y - 0.5) * g.d); if (q) ctx.lineTo(px, py); else ctx.moveTo(px, py); });
          ctx.closePath();
        }
        ctx.fill('evenodd');
      });
      ctx.restore();
    }
    ctx.lineJoin = 'round';
    ctx.strokeStyle = c.coast; ctx.lineWidth = 0.8 * k; ctx.globalAlpha = 0.45; for (const p of land[0]) ctx.stroke(p);
    ctx.globalAlpha = 1; for (const p of land[1]) ctx.stroke(p);
  }
  if (lat != null) {
    const [x, y] = project(watch.event.meridian, lat);
    ctx.strokeStyle = c.low; ctx.lineWidth = 1.4 * k; ctx.setLineDash([5 * k, 5 * k]); ctx.globalAlpha = 0.75; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(W, y); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
    if (mark) drawLow(ctx, x, y, 11 * k, c);
  }
  if (pin) drawPin(ctx, ...project(pin.lon, pin.lat), 6.5 * k, light);
  ctx.restore();
}
/* ── the plain versions: chances in words, and the way most lows take ── */
export const SURE = { at: [10, 30, 50, 70], words: ['Small chance', 'Possible', 'Likely', 'Very likely'] };
export const sureScale = (kind) => ({ at: SURE.at, mul: 1, light: KINDS[kind].light.slice(0, 4), dark: KINDS[kind].dark.slice(0, 4) });
/** The chance of a kind on the server's grid: 1 cm of snow, 10 mm of rain, ice, gusts of 50 mph. */
export function chanceField(watch, kind) {
  const a = watch.chance[kind];
  if (!a) return null;
  const { grid } = watch, out = new Float32Array(grid.nx * grid.ny);
  grid.cells.forEach((q, k) => { out[q] = a[k]; });
  return out;
}
/** The way of the low by longitude: half of the forecasts take it north of `mid` and half south, 8 out of 10 between `lo` and `hi`; `h`: when it is there. */
export function wayOf(watch) {
  const rows = [];
  for (let lon = -42; lon <= 12; lon += 1) {
    const at = [];
    for (const l of watch.lines) {
      for (let i = 2; l.xy && i < l.xy.length; i += 2) {
        const a = l.xy[i - 2], b = l.xy[i];
        if (!(a < lon && b >= lon)) continue;
        const f = (lon - a) / (b - a), t = l.h + i - 2, u = i === l.xy.length - 2 ? l.e : t + 2;
        at.push([l.xy[i - 1] + f * (l.xy[i + 1] - l.xy[i - 1]), t + f * (u - t)]);
        break;
      }
    }
    if (at.length < watch.lines.length * 0.6) continue;
    const q = (k, p) => { const v = at.map((x) => x[k]).sort((m, n) => m - n), z = (v.length - 1) * p, i = Math.floor(z); return v[i] + (z - i) * ((v[i + 1] ?? v[i]) - v[i]); };
    rows.push({ lon, lo: q(0, 0.1), mid: q(0, 0.5), hi: q(0, 0.9), h: q(1, 0.5) });
  }
  const even = (r) => r.map((x, i) => (i && i < r.length - 1 ? { ...x, ...Object.fromEntries(['lo', 'mid', 'hi'].map((k) => [k, (r[i - 1][k] + 2 * x[k] + r[i + 1][k]) / 4])) } : x));
  return even(even(even(rows)));
}
/** The way on the map: the band of 8 out of 10, the middle of it as an arrow, and the hours along it. */
export function drawWay(ctx, { W, H, watch, view, land, way, light = true, k = 1, lang }) {
  const c = look(light), { project } = view, line = (key) => way.map((r) => project(r.lon, r[key]));
  drawGround(ctx, { W, H, land, light, dot: 5 * k });
  if (way.length < 4) return;
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
  const up = line('hi'), down = line('lo').reverse(), mid = line('mid');
  ctx.beginPath(); [...up, ...down].forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath();
  ctx.fillStyle = light ? 'rgba(214,73,174,0.30)' : 'rgba(255,134,207,0.30)'; ctx.fill();
  ctx.strokeStyle = light ? 'rgba(156,20,120,0.55)' : 'rgba(255,134,207,0.7)'; ctx.lineWidth = 1.4 * k; ctx.lineJoin = 'round'; ctx.stroke();
  /* the arrow ends short of the map's edge */
  const inside = mid.filter(([x]) => x < W - 30 * k), end = inside[inside.length - 1], b4 = inside[inside.length - 3] || mid[0], a = Math.atan2(end[1] - b4[1], end[0] - b4[0]), s = 15 * k;
  for (const [colour, wide] of [[c.lowInk, 9 * k], [c.low, 5 * k]]) {
    ctx.strokeStyle = colour; ctx.fillStyle = colour; ctx.lineWidth = wide; ctx.lineCap = 'round';
    ctx.beginPath(); inside.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(end[0] + Math.cos(a) * s, end[1] + Math.sin(a) * s); ctx.lineTo(end[0] + Math.cos(a + 2.5) * s, end[1] + Math.sin(a + 2.5) * s); ctx.lineTo(end[0] + Math.cos(a - 2.5) * s, end[1] + Math.sin(a - 2.5) * s); ctx.closePath();
    ctx.lineWidth = wide - 4 * k; ctx.stroke(); ctx.fill();
  }
  /* where it is every six hours */
  for (let h = Math.ceil(way[0].h / 6) * 6; h <= way[way.length - 1].h; h += 6) {
    const i = way.findIndex((r) => r.h >= h);
    if (i < 1) continue;
    const p = way[i - 1], q = way[i], f = q.h > p.h ? (h - p.h) / (q.h - p.h) : 0, [x, y] = project(p.lon + f * (q.lon - p.lon), p.mid + f * (q.mid - p.mid));
    if (x < 34 * k || x > W - 44 * k) continue;
    ctx.fillStyle = c.lowInk; ctx.strokeStyle = c.low; ctx.lineWidth = 2.6 * k; ctx.beginPath(); ctx.arc(x, y, 5.5 * k, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
    const t = hourIso(watch, h);
    text(ctx, london(t, { weekday: 'short' }, lang), x, y - 27 * k, { size: 12.5 * k, weight: 800, colour: c.ink, align: 'center', halo: c.halo });
    text(ctx, clock(t), x, y - 13 * k, { size: 12.5 * k, weight: 800, colour: c.ink, align: 'center', halo: c.halo });
  }
  ctx.restore();
}
/** A pin with its point at (x, y): the place somebody looked for. */
export function drawPin(ctx, x, y, r, light = true) {
  const c = look(light), h = r * 2.1;
  ctx.save();
  ctx.beginPath(); ctx.arc(x, y - h, r, Math.PI * 0.85, Math.PI * 0.15); ctx.quadraticCurveTo(x + r * 0.55, y - h * 0.42, x, y); ctx.quadraticCurveTo(x - r * 0.55, y - h * 0.42, x - r * 0.89, y - h + r * 0.45); ctx.closePath();
  ctx.strokeStyle = c.lowInk; ctx.lineWidth = r * 0.34; ctx.lineJoin = 'round'; ctx.stroke(); ctx.fillStyle = PIN; ctx.fill();
  ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(x, y - h, r * 0.38, 0, 2 * Math.PI); ctx.fill();
  ctx.restore();
}
/** The L of a low. */
export function drawLow(ctx, x, y, r, c) {
  ctx.save();
  ctx.fillStyle = c.low; ctx.strokeStyle = c.lowInk; ctx.lineWidth = r * 0.18; ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
  ctx.restore();
  text(ctx, 'L', x, y + r * 0.42, { size: r * 1.2, weight: 850, colour: c.lowInk, align: 'center' });
}
/** How many forecasts take the low past each latitude, as a smooth hill in the colours of the votes: [{ lat, n: [much, parts, the rest] }]. */
export function hillOf(watch, step = 0.1, wide = 0.33) {
  const out = [];
  for (let lat = 47; lat <= 61.01; lat += step) {
    const n = [0, 0, 0];
    for (const l of watch.lines) if (l.lat != null) n[l.v === 2 ? 0 : l.v === 1 ? 1 : 2] += Math.exp(-0.5 * ((l.lat - lat) / wide) ** 2);
    out.push({ lat, n });
  }
  return out;
}
/** The hill beside the map, on the map's own latitudes, with the names of the places on the meridian. */
export function drawHill(ctx, { W, H, watch, view, hill, light = true, lat = null, k = 1, names = 92 }) {
  const c = look(light), y = (q) => view.project(0, q)[1], left = names * k, most = Math.max(...hill.map((r) => r.n[0] + r.n[1] + r.n[2]), 1e-6), room = W - left - 6 * k;
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
  let base = hill.map(() => 0);
  VOTES.forEach((q, i) => {
    const top = hill.map((r, j) => base[j] + r.n[i]);
    ctx.fillStyle = q[light ? 'light' : 'dark']; ctx.beginPath();
    hill.forEach((r, j) => { const x = left + (top[j] / most) * room; if (j) ctx.lineTo(x, y(r.lat)); else ctx.moveTo(x, y(r.lat)); });
    for (let j = hill.length - 1; j >= 0; j -= 1) ctx.lineTo(left + (base[j] / most) * room, y(hill[j].lat));
    ctx.closePath(); ctx.fill();
    base = top;
  });
  ctx.strokeStyle = c.rule; ctx.lineWidth = k; ctx.beginPath(); ctx.moveTo(left, 0); ctx.lineTo(left, H); ctx.stroke();
  /* names, as many as have room; the one nearest to the low in front */
  const near = lat != null ? nearPlace(watch, lat) : null, size = 11.5 * k, taken = [];
  const all = [...watch.event.along].sort((a, b) => (b.name === near) - (a.name === near));
  for (const p of all) {
    const py = y(p.lat);
    if (py < 12 * k || py > H - 6 * k || taken.some((q) => Math.abs(q - py) < size * 1.25)) continue;
    taken.push(py);
    text(ctx, p.name, left - 7 * k, py + size * 0.36, { size, weight: p.name === near ? 850 : 600, colour: p.name === near ? c.ink : c.sub, align: 'right', width: left - 9 * k });
  }
  if (lat != null) { ctx.strokeStyle = c.low; ctx.lineWidth = 1.4 * k; ctx.setLineDash([5 * k, 5 * k]); ctx.beginPath(); ctx.moveTo(left, y(lat)); ctx.lineTo(W, y(lat)); ctx.stroke(); }
  ctx.restore();
}

/* ── 4. the town strips ── */
/** The watch with the place somebody looked for among its towns (`mine`). `p`: what the server says of the place, its lists in the order of watch.lines. */
export function withPlace(watch, place, p) {
  const same = watch.places.findIndex((q) => q.name === place.name && Math.hypot(q.lat - place.lat, (q.lon - place.lon) * 0.6) < 0.12);
  if (same >= 0) return { ...watch, places: watch.places.map((q, i) => (i === same ? { ...q, mine: true, fine: p.fine || q.fine } : q)) };
  const more = { at_s: p.snow.map((v) => (v == null ? null : Math.round(v * 10))), at_r: p.rain, at_i: p.ice, at_g: p.gust };
  return { ...watch, places: [...watch.places, { name: place.name, lat: place.lat, lon: place.lon, mine: true, fine: p.fine || null }],
    lines: watch.lines.map((l, i) => ({ ...l, ...Object.fromEntries(Object.keys(more).filter((k) => l[k]).map((k) => [k, [...l[k], more[k][i]]])) })) };
}
/** The towns in the order they are shown: the place somebody looked for, then the likeliest first. `yes`: a town's chance of snow. */
export const townOrder = (a, b, yes) => (b.mine ? 1 : 0) - (a.mine ? 1 : 0) || yes(b) - yes(a);
/** The forecasts from the one with its low farthest south to the one farthest north, those without a low over the meridian last; only those that give snow. */
export const inOrder = (watch) => watch.lines.filter((l) => l.at_s).sort((a, b) => (a.lat ?? 99) - (b.lat ?? 99));
/** What each of them brings to a place, in the unit of the kind; null where a model gives none. */
export const stripOf = (lines, kind, place) => { const s = KINDS[kind], key = `at_${s.key}`; return lines.map((l) => (l[key]?.[place] == null ? null : l[key][place] * s.mul)); };
/** How many per cent of the forecasts that give it say yes: snow of 1 cm, rain of 10 mm, ice, gusts of 50 mph. */
export function yesOf(values, kind) { const got = values.filter((v) => v != null); return got.length ? Math.round((got.filter((v) => v >= KINDS[kind].yes - (kind === 'snow' ? 0.051 : 0)).length / got.length) * 100) : null; }
/** A town's chance of a kind: from the detailed maps where they have it (30 Dec 2026: they see the hills and the coasts, and the Met Office's own 2 km ensemble), else the
    share of the global forecasts. */
export const chanceAt = (place, kind, values) => (place.fine && kind === 'snow' ? Math.round(place.fine.p1) : place.fine && kind === 'gust' ? Math.round(place.fine.g50) : yesOf(values, kind));
export function stripColour(kind, v, light = true) {
  const s = KINDS[kind], shade = s[light ? 'light' : 'dark'];
  if (v == null) return null;
  if (kind === 'ice') return v >= 1 ? shade[light ? 2 : 3] : look(light).empty;
  let i = -1;
  while (i < s.at.length - 1 && v >= s.at[i + 1] - (kind === 'snow' ? 0.051 : 0)) i += 1;
  return i < 0 ? look(light).empty : shade[i];
}
/** One strip: a column a forecast. */
export function drawStrip(ctx, { x = 0, y = 0, W, H, values, kind, light = true }) {
  const w = W / values.length;
  ctx.save();
  ctx.fillStyle = look(light).empty; ctx.fillRect(x, y, W, H);
  let from = 0;
  for (let i = 1; i <= values.length; i += 1) {                    // neighbours of one colour in one piece: no hair lines between them
    const a = stripColour(kind, values[from], light);
    if (i < values.length && stripColour(kind, values[i], light) === a) continue;
    if (a) { ctx.fillStyle = a; ctx.fillRect(x + from * w, y, (i - from) * w, H); }
    from = i;
  }
  ctx.restore();
}
/** The paths as pieces of the strips' width: [{ id, name, n, pct, from, to }], in the order of the columns. */
export function piecesOf(watch, lines) {
  const out = [];
  lines.forEach((l, i) => { const p = watch.paths[l.p], last = out[out.length - 1]; if (last && last.id === p.id) last.to = i + 1; else out.push({ id: p.id, name: p.name, from: i, to: i + 1 }); });
  return out.map((q) => ({ ...q, n: q.to - q.from }));
}

/** The four words of a chance with their colours, in a row from x, in at most `width`. */
export function drawSure(ctx, x, y, kind, { size, box: [w, h], light = true, width = 1e9 }) {
  const shade = KINDS[kind][light ? 'light' : 'dark'], c = look(light);
  let z = size, all = 1e9;
  ctx.save();
  while (z > 8 && all > width) { ctx.font = `650 ${z}px ${FONT}`; all = SURE.words.reduce((a, s) => a + w + z * 0.35 + ctx.measureText(s).width + z * 0.8, -z * 0.8); if (all > width) z -= 0.5; }
  ctx.font = `650 ${z}px ${FONT}`;
  let q = x;
  SURE.words.forEach((s, i) => { ctx.fillStyle = shade[i]; box(ctx, q, y - h + z * 0.08, w, h, h * 0.25); ctx.fill(); ctx.fillStyle = c.ink; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillText(s, q + w + z * 0.35, y); q += w + z * 0.35 + ctx.measureText(s).width + z * 0.8; });
  ctx.restore();
}
/** The steps of a scale as a row of boxes with their numbers; from x to the right, or ending at x. -> the width */
export function drawSteps(ctx, x, y, kind, { size: most, box: [w0, h0], light = true, end = false, weight = 650, width = 1e9 }) {
  const s = KINDS[kind], c = look(light), label = (i) => `${s.at[i]}${i === s.at.length - 1 && kind !== 'ice' ? '+' : ''}`;
  const plan = (z) => { ctx.font = `${weight} ${z}px ${FONT}`; const v = s.at.map((_, i) => (w0 * z) / most + z * 0.35 + ctx.measureText(label(i)).width + z * 0.75); return [v, v.reduce((a, b) => a + b, 0) - z * 0.75]; };
  ctx.save();
  let size = most, [widths, all] = plan(size);
  if (all > width) { size *= width / all; [widths, all] = plan(size); }
  ctx.restore();
  const w = (w0 * size) / most, h = (h0 * size) / most;
  let q = end ? x - all : x;
  s.at.forEach((_, i) => {
    ctx.fillStyle = s[light ? 'light' : 'dark'][i]; box(ctx, q, y - h + size * 0.08, w, h, h * 0.25); ctx.fill();
    text(ctx, label(i), q + w + size * 0.35, y, { size, weight, colour: c.ink });
    q += widths[i];
  });
  return all;
}
