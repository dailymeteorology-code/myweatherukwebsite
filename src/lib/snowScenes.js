/* Snow Watch: the likely scenarios (29 Dec 2026, the user: "have a scenario graphic … in that style. It shows the 3 or more likely scenarios from all the
   main models"). A map for each path the low could take: where 1 cm of snow or more would lie with the low there, the low as it comes in and as it crosses the
   country, and its way as an arrow in the band that 8 out of 10 of those forecasts keep to. Under the map: how many forecasts take that path, whether it gains
   or loses support, what it would bring, and how much each model backs it. The maps on the page and the two pictures to download are drawn by the same
   functions, from server/snowwatch/scenarios.js's numbers. */
import { contours } from 'd3-contour';
import { landPaths } from './countryOutlines.js';
import { projection } from './modelGrids.js';
import { box, clock, dayMonth, finer, runText, updatedText, wayOf, wrapText } from './snowWatch.js';

/* ── words ── */
export const SHORT = { ifs: ['ECMWF'], aifs: ['ECMWF', 'AI'], gefs: ['GFS'], aigefs: ['GFS', 'AI'], icon: ['ICON'], geps: ['GEM'], mogreps: ['Met', 'Office'] };
export const ORDER = Object.keys(SHORT);
export const TREND = {
  gaining: { name: 'Gaining support', colour: '#4ADE9B' }, steady: { name: 'Steady support', colour: '#C3D0E4' }, losing: { name: 'Losing support', colour: '#FF8F80' },
};
const NUMBER = ['No', 'One', 'Two', 'Three', 'Four', 'Five'];
export const howMany = (n) => NUMBER[n] ?? String(n);
const london = (iso, opt) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Europe/London', ...opt });
export const fullDay = (iso) => london(iso, { weekday: 'long', day: 'numeric', month: 'long' });
/** The hour the low crosses, to the nearest one: "Fri 1 Jan" and "about 10:00". */
export const crossDay = (s) => { const t = new Date(Math.round(Date.parse(s.at) / 3600e3) * 3600e3).toISOString(); return { day: `${london(t, { weekday: 'short' })} ${dayMonth(t)}`, hour: `about ${clock(t)}` }; };
/** The likeliest and the least likely of them, said. */
export const rankText = (i, n) => (i === 0 ? 'Most likely' : i === n - 1 ? 'Least likely' : null);
/** What the share was before: "was 28% at 08:00", with the day where it was another. */
export function wasText(s, data) {
  if (s.was == null) return null;
  const when = clock(data.was.at) + (dayMonth(data.was.at) === dayMonth(data.updated) ? '' : `, ${dayMonth(data.was.at)}`);
  return `was ${s.was}% at ${when}`;
}
/** Each model's share, in one order: [{ id, name: [words], pct }]. */
export const backers = (s) => ORDER.map((id) => s.by.find((q) => q.id === id)).filter((q) => q?.of).map((q) => ({ id: q.id, name: SHORT[q.id], pct: Math.round((q.n / q.of) * 100) }));

/* ── the map ── */
/* the relief (public/geo/relief-dark.webp) and the maps: equal-area round 53.5 N 3 W, metres */
const RELIEF = { x0: -2100e3, yTop: 1800e3, dx: 2000 };
const MAP = projection({ name: 'snow-scenes', lat0: 53.5, lon0: -3, nx: 2050, ny: 1700, dx: 2000, x0: -2099000, yTop: 1799000 });
/* the least a map shows: all of the British Isles, the Channel and the north of France */
const SHOWN = { w: -610e3, e: 440e3, s: -650e3, n: 850e3 };
const OURS = ['United Kingdom', 'Ireland', 'Isle of Man'];
export function sceneView(W, H) {
  const m = Math.min(W / (SHOWN.e - SHOWN.w), H / (SHOWN.n - SHOWN.s)), cx = (SHOWN.w + SHOWN.e) / 2, cy = (SHOWN.s + SHOWN.n) / 2, x0 = cx - W / 2 / m, y1 = cy + H / 2 / m;
  const project = (lon, lat) => { const [x, y] = MAP.fwd(lon, lat); return [(x - x0) * m, (y1 - y) * m]; };
  const round = [0, 0.25, 0.5, 0.75, 1].flatMap((f) => [[f, 0], [f, 1], [0, f], [1, f]]).map(([a, b]) => MAP.inv(x0 + (a * W) / m, y1 - (b * H) / m)), lon = round.map((p) => p[0]), lat = round.map((p) => p[1]);
  return { project, m, box: { w: Math.min(...lon), e: Math.max(...lon), s: Math.min(...lat), n: Math.max(...lat) }, cut: [(x0 - RELIEF.x0) / RELIEF.dx, (RELIEF.yTop - y1) / RELIEF.dx, W / m / RELIEF.dx, H / m / RELIEF.dx] };
}
let loading = null;
const relief = () => (loading ||= new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => { loading = null; ok(null); }; i.src = '/geo/relief-dark.webp'; }));
const drawn = new Map();
/** What a map of this size stands on: its frame, the relief and the outlines. */
export async function groundOf(W, H) {
  const key = `${W}x${H}`;
  if (!drawn.has(key)) {
    const view = sceneView(W, H), paths = (names) => landPaths({ project: view.project, box: view.box, names }).then((ds) => ds.map((d) => new Path2D(d)));
    drawn.set(key, Promise.all([relief(), paths(null), paths(OURS)]).then(([image, all, ours]) => { if (!image) drawn.delete(key); return { view, image, all, ours }; }));
    if (drawn.size > 12) drawn.delete(drawn.keys().next().value);
  }
  return drawn.get(key);
}

const TOWNS = [['London', 51.507, -0.128], ['Dublin', 53.35, -6.26], ['Glasgow', 55.861, -4.25], ['Birmingham', 52.48, -1.89], ['Cardiff', 51.482, -3.179], ['Belfast', 54.597, -5.93], ['Leeds', 53.8, -1.549], ['Plymouth', 50.376, -4.143],
  ['Inverness', 57.478, -4.225], ['Norwich', 52.63, 1.297], ['Newcastle', 54.978, -1.612], ['Paris', 48.857, 2.352], ['Aberdeen', 57.15, -2.1], ['Cork', 51.898, -8.475], ['Brest', 48.39, -4.486], ['Southampton', 50.91, -1.404], ['Amsterdam', 52.37, 4.9], ['Brussels', 50.85, 4.35]];
const FONT = "'MWUK Inter', 'Segoe UI', system-ui, sans-serif";
/** The pictures' typeface, the site's own, under a name of its own: a canvas would draw with another where it is not there yet. */
export async function loadFont() {
  if ([...document.fonts].some((f) => f.family.replace(/['"]/g, '') === 'MWUK Inter')) return;
  try { document.fonts.add(await new FontFace('MWUK Inter', "url('/fonts/inter-latin.woff2')", { weight: '100 900' }).load()); } catch { /* the next best then */ }
}
function put(ctx, s, x, y, { size, weight = 600, colour = '#fff', align = 'left', width = null, halo = null }) {
  let z = size;
  ctx.save();
  ctx.textAlign = align; ctx.textBaseline = 'alphabetic'; ctx.font = `${weight} ${z}px ${FONT}`;
  while (width && z > 7 && ctx.measureText(s).width > width) { z -= 0.5; ctx.font = `${weight} ${z}px ${FONT}`; }
  if (halo) { ctx.lineJoin = 'round'; ctx.strokeStyle = halo; ctx.lineWidth = z * 0.26; ctx.strokeText(s, x, y); }
  ctx.fillStyle = colour; ctx.fillText(s, x, y);
  const w = ctx.measureText(s).width;
  ctx.restore();
  return w;
}
const NIGHT = 'rgba(5,11,24,0.82)';
const meet = (a, b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
/* the low: a red L that glows */
function drawL(ctx, x, y, size) {
  ctx.save();
  ctx.font = `900 ${size}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  const g = ctx.createLinearGradient(0, y - size * 0.4, 0, y + size * 0.4);
  g.addColorStop(0, '#FF8078'); g.addColorStop(1, '#E22733');
  ctx.shadowColor = 'rgba(255,42,52,0.85)'; ctx.shadowBlur = size * 0.55;
  ctx.fillStyle = g; ctx.fillText('L', x, y + size * 0.36);
  ctx.shadowBlur = size * 0.2; ctx.fillText('L', x, y + size * 0.36);
  ctx.restore();
}
const between = (way, lon) => { const i = way.findIndex((r) => r.lon >= lon); if (i <= 0) return i === 0 ? way[0] : way[way.length - 1]; const a = way[i - 1], b = way[i], f = (lon - a.lon) / (b.lon - a.lon); return { lon, mid: a.mid + f * (b.mid - a.mid), h: a.h + f * (b.h - a.h) }; };

/** One scenario on its map. `ground`: groundOf(W, H); `k`: the size of the marks (1 on a map 430 wide); `keep`: a corner [w, h] at the top left that is left free. */
export function drawScene(ctx, { W, H, scene, data, watch, ground, k = 1, keep = [150, 76], simple = false }) {
  const { view: { project, cut }, image, all, ours } = ground;
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
  ctx.fillStyle = '#081222'; ctx.fillRect(0, 0, W, H);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  if (image) ctx.drawImage(image, ...cut, 0, 0, W, H);
  const isles = new Path2D(); for (const p of ours) isles.addPath(p);
  ctx.fillStyle = image ? 'rgba(126,152,196,0.20)' : '#3A4860'; ctx.fill(isles);
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(190,206,232,0.34)'; ctx.lineWidth = 0.7 * k; for (const p of all) ctx.stroke(p);

  /* where the snow lies: possible, and in brighter white likely */
  if (scene.snow) {
    const a = new Float32Array(data.grid.nx * data.grid.ny);
    data.cells.forEach((c, i) => { a[c] = scene.snow[i]; });
    const g = finer(data.grid, a);
    ctx.save(); ctx.clip(isles);
    contours().size([g.w, g.h]).thresholds([30, 50])(g.f).forEach((m, i) => {
      ctx.beginPath();
      for (const poly of m.coordinates) for (const ring of poly) {
        ring.forEach(([x, y], q) => { const [px, py] = project(g.lon0 + (x - 0.5) * g.d, g.lat0 - (y - 0.5) * g.d); if (q) ctx.lineTo(px, py); else ctx.moveTo(px, py); });
        ctx.closePath();
      }
      ctx.fillStyle = i ? 'rgba(255,255,255,0.72)' : 'rgba(214,228,255,0.50)'; ctx.fill('evenodd');
      if (!i) { ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 1.3 * k; ctx.stroke(); }
    });
    ctx.restore();
  }
  ctx.strokeStyle = 'rgba(226,236,252,0.72)'; ctx.lineWidth = 0.9 * k; ctx.stroke(isles);

  /* its way: the band, and the middle of it as an arrow, from the map's edge to the last stretch on it */
  const way = wayOf({ lines: watch.lines.filter((l) => l.p === scene.path) }), taken = [[0, 0, keep[0] * k, keep[1] * k]];
  if (way.length > 4) {
    const seen = way.map((r) => ({ ...r, at: project(r.lon, r.mid) })), clear = ([x, y]) => x >= 30 * k && !(x < (keep[0] + 18) * k && y < (keep[1] + 24) * k), first = seen.find((r) => clear(r.at)) || seen[0], on = seen.filter((r) => r.at[0] >= first.at[0] && r.at[0] <= W - 26 * k), last = on[on.length - 1];
    const side = (key) => way.map((r) => project(r.lon, r[key])), up = side('hi'), down = side('lo').reverse();
    ctx.beginPath(); [...up, ...down].forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath();
    ctx.fillStyle = 'rgba(255,92,92,0.17)'; ctx.fill();
    if (on.length > 2) {
      const b4 = on[on.length - 3].at, turn = Math.atan2(last.at[1] - b4[1], last.at[0] - b4[0]), s = 13 * k, tip = (r, by) => [last.at[0] + Math.cos(turn + by) * r, last.at[1] + Math.sin(turn + by) * r];
      for (const [colour, wide] of [['rgba(5,11,24,0.55)', 8.5 * k], ['#F3F7FF', 4.4 * k]]) {
        ctx.strokeStyle = colour; ctx.fillStyle = colour; ctx.lineWidth = wide; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.beginPath(); on.forEach(({ at: [x, y] }, i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
        ctx.beginPath(); [tip(s, 0), tip(s, 2.45), tip(s, -2.45)].forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.lineWidth = wide * 0.7; ctx.stroke(); ctx.fill();
      }
      on.forEach(({ at: [x, y] }, i) => { for (const f of i ? [0.25, 0.5, 0.75, 1] : [1]) { const [px, py] = i ? on[i - 1].at : [x, y], qx = px + f * (x - px), qy = py + f * (y - py); taken.push([qx - 5 * k, qy - 5 * k, 10 * k, 10 * k]); } });
      taken.push([last.at[0] - 6 * k, last.at[1] - 10 * k, 24 * k, 20 * k]);
      /* the low as it comes in, and as it crosses the country, each with its hour */
      const cross = between(way, watch.event.meridian), marks = [[first, 40 * k], [cross, 60 * k]].map(([r, size]) => ({ at: project(r.lon, r.mid), size, h: Math.round(r.h) }));
      marks.forEach(({ at: [x, y], size, h }) => {
        drawL(ctx, x, y, size);
        taken.push([x - size * 0.36, y - size * 0.46, size * 0.72, size * 0.92]);
        const words = clock(new Date(Date.parse(watch.event.track[0]) + h * 3600e3).toISOString()), z = 12.5 * k, w = z * 3.5, bx = Math.max(4 * k, Math.min(W - w - 4 * k, x - w / 2)), under = y + size * 0.5, by = under + z * 1.6 < H ? under : y - size * 0.5 - z * 1.5;
        ctx.fillStyle = NIGHT; box(ctx, bx, by, w, z * 1.5, 5 * k); ctx.fill();
        put(ctx, words, bx + w / 2, by + z * 1.1, { size: z, weight: 750, align: 'center' });
        taken.push([bx, by, w, z * 1.5]);
      });
    }
  }
  /* towns, as many as have room: beside their dot, over it or under it */
  let n = 0;
  for (const [name, lat, lon] of TOWNS) {
    if (n >= (simple ? 6 : 12)) break;
    const [x, y] = project(lon, lat), z = 12.5 * k, dot = [x - 4 * k, y - 4 * k, 8 * k, 8 * k];
    if (x < 8 * k || x > W - 8 * k || y < 8 * k || y > H - 8 * k || taken.some((q) => meet(dot, q))) continue;
    ctx.font = `650 ${z}px ${FONT}`;
    const w = ctx.measureText(name).width, spots = [[x + 6 * k, y + z * 0.36], [x - 6 * k - w, y + z * 0.36], [x - w / 2, y - 7 * k], [x - w / 2, y + z + 5 * k]];
    const at = spots.find(([a, b]) => a > 3 * k && a + w < W - 3 * k && b - z > 0 && b < H - 4 * k && !taken.some((q) => meet([a - 2 * k, b - z, w + 4 * k, z * 1.3], q)));
    if (!at) continue;
    ctx.beginPath(); ctx.arc(x, y, 2.6 * k, 0, 2 * Math.PI); ctx.fillStyle = '#FFFFFF'; ctx.fill(); ctx.strokeStyle = NIGHT; ctx.lineWidth = 1.2 * k; ctx.stroke();
    put(ctx, name, at[0], at[1], { size: z, weight: 650, halo: 'rgba(5,11,24,0.78)' });
    taken.push([at[0] - 2 * k, at[1] - z, w + 4 * k, z * 1.3], dot);
    n += 1;
  }
  ctx.restore();
}

/** The mark of the support: an arrow up, an arrow down, or a level bar. */
export function drawTrend(ctx, id, x, y, r) {
  const s = r * 0.62;
  ctx.save();
  ctx.fillStyle = TREND[id].colour; ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); ctx.fill();
  ctx.strokeStyle = '#0A1426'; ctx.lineWidth = r * 0.3; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.beginPath();
  if (id === 'steady') { ctx.moveTo(x - s, y); ctx.lineTo(x + s, y); } else { const u = id === 'gaining' ? -1 : 1; ctx.moveTo(x, y - u * s); ctx.lineTo(x, y + u * s); ctx.moveTo(x - s * 0.72, y + u * s * 0.28); ctx.lineTo(x, y + u * s); ctx.lineTo(x + s * 0.72, y + u * s * 0.28); }
  ctx.stroke();
  ctx.restore();
}

/* ── the pictures to download ── */
export const BOARDS = { wide: { W: 1920, H: 1080, name: 'Wide' }, tall: { W: 1080, H: 1920, name: 'Tall' } };
const PANEL = '#1A2540', FIRST = ['#1159C4', '#0B3F92'], SOFT = 'rgba(222,232,250,0.84)';

/* what is said of a scenario, in a box: its number and its support, the path and the hour, what it brings, and each model's share */
function panel(ctx, { x, y, w, h, scene, i, data, simple, big }) {
  const pad = big ? 24 : 20, right = x + w - pad, left = x + pad, inner = w - 2 * pad;
  let to = y + (big ? 46 : 40);
  const said = put(ctx, `SCENARIO ${i + 1}`, left, to, { size: 25, weight: 850 });
  if (scene.trend) {
    const q = TREND[scene.trend], z = 19;
    ctx.font = `750 ${z}px ${FONT}`;
    const wide = ctx.measureText(q.name).width, at = Math.max(left + said + 40, right - wide);
    put(ctx, q.name, at, to - 2, { size: z, weight: 750, colour: q.colour, width: right - at });
    drawTrend(ctx, scene.trend, at - 16, to - 8.5, 10.5);
  }
  to += big ? 42 : 34;
  put(ctx, data.name[scene.id], left, to, { size: big ? 31 : 24, weight: 750, width: inner });
  to += big ? 33 : 27;
  const { day, hour } = crossDay(scene), was = wasText(scene, data);
  put(ctx, `${day}, ${hour}`, left, to, { size: 17.5, weight: 600, colour: SOFT });
  if (was) put(ctx, was, right, to, { size: 17.5, weight: 600, colour: SOFT, align: 'right' });
  /* the sentences: one after the other where there is little height, each on a line of its own where there is more */
  const tall = big ? 58 : 40, bars = simple ? 0 : tall + 52, said3 = (simple ? [scene.words.snow, big && scene.words.depth] : [scene.words.snow, scene.words.depth, scene.words.wind]).filter(Boolean).map((s) => s.replace(/(\d) (cm|mph)/g, '$1\u00a0$2')), parts = big ? said3 : [said3.join(' ')], room = y + h - pad - bars - to - 14, gap = big ? 9 : 0;
  let z = big ? (simple ? 34 : 26) : simple ? 23 : 19, lines;
  for (; ; z -= 0.5) { lines = parts.map((s) => wrapText(ctx, s, inner, { size: z, weight: 600, font: FONT })); if (lines.flat().length * z * 1.3 + gap * (parts.length - 1) <= room - (big ? 16 : 0) || z <= 13) break; }
  let ly = to + (big ? 20 : 14) + z * 0.95;
  lines.forEach((part) => { part.forEach((l) => { put(ctx, l, left, ly, { size: z, weight: 600 }); ly += z * 1.3; }); ly += gap; });
  if (!bars) return;
  const of = backers(scene), step = inner / of.length, base = y + h - pad - 26;
  of.forEach((q, n) => {
    const bx = left + n * step + 3, bw = step - 6, up = Math.max(2, (tall * q.pct) / 100);
    ctx.fillStyle = 'rgba(255,255,255,0.13)'; box(ctx, bx, base - tall, bw, tall, 5); ctx.fill();
    ctx.save(); box(ctx, bx, base - tall, bw, tall, 5); ctx.clip(); ctx.fillStyle = i ? '#8FB4F2' : '#D6E6FF'; ctx.fillRect(bx, base - up, bw, up); ctx.restore();
    put(ctx, `${q.pct}%`, bx + bw / 2, base - tall - 5, { size: 14.5, weight: 750, align: 'center' });
    q.name.forEach((s, j) => put(ctx, s, bx + bw / 2, base + 14 + j * 13, { size: 12.5, weight: 650, colour: SOFT, align: 'center', width: step - 2 }));
  });
}

/** The board of all the scenarios: side by side, or one under the other. `name`s of the paths come from the watch. */
export async function drawBoard(ctx, { shape, data: given, watch, logo, simple = false }) {
  const { W, H } = BOARDS[shape], tall = shape === 'tall', data = { ...given, name: Object.fromEntries(watch.paths.map((p) => [p.id, p.name])) }, { list } = data, PAD = tall ? 40 : 44;
  await loadFont();
  const bg = ctx.createLinearGradient(0, 0, W * 0.4, H);
  bg.addColorStop(0, '#0A1430'); bg.addColorStop(1, '#050A17');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

  /* whose it is, what it is, and the key */
  const lh = tall ? 128 : 124, lw = logo ? (logo.width / logo.height) * lh : 0;
  if (logo) { ctx.imageSmoothingQuality = 'high'; ctx.drawImage(logo, W - PAD - lw, tall ? 56 : 32, lw, lh); }
  const ty = tall ? 56 : 32, tw = tall ? W - 2 * PAD - lw - 28 : 960, th = tall ? 128 : 124;
  ctx.fillStyle = '#16203A'; box(ctx, PAD, ty, tw, th, 14); ctx.fill();
  ctx.fillStyle = '#FFC53D'; box(ctx, PAD + 20, ty + 22, 9, th - 44, 4); ctx.fill();
  put(ctx, `${watch.event.name}: ${howMany(list.length).toLowerCase()} scenarios`, PAD + 48, ty + th / 2 - 2, { size: 50, weight: 850, width: tw - 72 });
  put(ctx, `${fullDay(data.storm[0])} ${data.storm[0].slice(0, 4)}  ·  ${data.forecasts} forecasts from ${data.models} models`, PAD + 48, ty + th / 2 + 38, { size: 27, weight: 550, colour: SOFT, width: tw - 72 });
  const kx = tall ? PAD : PAD + tw + 40, ky = tall ? ty + th + 26 : ty + 10, kw = tall ? W - 2 * PAD : W - PAD - lw - 40 - kx;
  [['Possible snow', 'rgba(214,228,255,0.62)'], ['Likely snow', '#FFFFFF']].reduce((x, [name, colour]) => {
    ctx.fillStyle = colour; box(ctx, x, ky, 26, 26, 5); ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 1.5; ctx.stroke();
    return x + 38 + put(ctx, name, x + 36, ky + 21, { size: 23, weight: 800 }) + 30;
  }, kx);
  wrapText(ctx, 'At least 3 (possible) or 5 (likely) out of 10 of that scenario’s forecasts have 1\u00a0cm or more of new snow on the ground. UK and Ireland only.', kw, { size: 18, weight: 550, font: FONT })
    .slice(0, 4).forEach((l, i) => put(ctx, l, kx, ky + 53 + i * 24, { size: 18, weight: 550, colour: SOFT }));

  /* the scenarios */
  const top = tall ? 306 : 182, foot = tall ? 92 : 54, gap = tall ? 20 : 22, n = list.length, cw = tall ? W - 2 * PAD : (W - 2 * PAD - gap * (n - 1)) / n, ch = tall ? (H - foot - top - gap * (n - 1)) / n : H - foot - top;
  const ph = tall ? ch : simple ? 232 : 322, mw = Math.round(tall ? cw * 0.46 : cw), mh = Math.round(tall ? ch : ch - ph), ground = await groundOf(mw, mh), k = tall ? Math.min(1.05, mh / 400) : Math.min(1.25, mw / 430);
  list.forEach((scene, i) => {
    const x = PAD + (tall ? 0 : i * (cw + gap)), y = top + (tall ? i * (ch + gap) : 0), px = tall ? x + mw : x, py = tall ? y : y + mh, pw = tall ? cw - mw : cw;
    ctx.save();
    box(ctx, x, y, cw, ch, 16); ctx.clip();
    ctx.save(); ctx.translate(x, y); drawScene(ctx, { W: mw, H: mh, scene, data, watch, ground, k, keep: [164 / k, 130 / k], simple }); ctx.restore();
    if (i) ctx.fillStyle = PANEL; else { const g = ctx.createLinearGradient(px, py, px + pw * 0.3, py + ph); g.addColorStop(0, FIRST[0]); g.addColorStop(1, FIRST[1]); ctx.fillStyle = g; }
    ctx.fillRect(px, py, pw, ph);
    put(ctx, `${scene.pct}%`, x + 18, y + 62, { size: 58, weight: 850, halo: 'rgba(5,11,24,0.6)' });
    put(ctx, 'of forecasts', x + 20, y + 86, { size: 18, weight: 650, halo: 'rgba(5,11,24,0.6)' });
    const rank = rankText(i, n);
    if (rank) {
      ctx.font = `800 17px ${FONT}`;
      const rw = ctx.measureText(rank).width + 20;
      ctx.fillStyle = i ? 'rgba(195,208,228,0.24)' : '#FFFFFF'; box(ctx, x + 18, y + 98, rw, 27, 13.5); ctx.fill();
      put(ctx, rank, x + 28, y + 117, { size: 17, weight: 800, colour: i ? '#FFFFFF' : '#0B3F92' });
    }
    panel(ctx, { x: px, y: py, w: pw, h: ph, scene, i, data, simple, big: tall && ph > 400 });
    ctx.restore();
  });

  /* the foot */
  const site = 'myweatheruk.com', src = `Updated ${updatedText(data.updated)}. ${simple ? '' : 'Bars: the share of each model’s own forecasts. '}Contains data from ${watch.sources.map((s) => `${s.name} ${runText(s.run)}`).join(', ')}.`, sw = put(ctx, site, W - PAD, H - (tall ? 36 : 20), { size: 27, weight: 850, colour: '#7DBBFF', align: 'right' });
  let z = 16, lines;
  for (; ; z -= 0.5) { lines = wrapText(ctx, src, W - 2 * PAD - sw - 40, { size: z, weight: 550, font: FONT }); if (lines.length <= (tall ? 3 : 1) || z <= 11) break; }
  lines.slice(0, 3).forEach((l, i) => put(ctx, l, PAD, H - (tall ? 62 : 22) + i * 20, { size: z, weight: 550, colour: SOFT }));
}
