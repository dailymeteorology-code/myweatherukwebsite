/* Snow Watch at one place (29 Dec 2026, the user: "make it so you can search up a location and it shows the data for the location"), in three
   pictures of our own. The drift: every forecast is a column of snow, the deepest first, with a ruler in it and flags where one forecast in ten,
   one in four and one in two stand. The window: a pane for every six hours, with snow in it as high as the chance of some. The ways: where the
   low has to go for snow to lie there. The page and the picture to download (at the end) are drawn by the same functions. */
import {
  FONT, KINDS, SURE, TALL, box, clock, drawLow, drawPin, drawStrip, islesLand, islesProjection, look, sourcesText, stripColour, text, updatedText, wrapText, yesOf,
} from './snowWatch.js';

const PINK = KINDS.snow.dot;
const london = (iso, opt) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Europe/London', ...opt });

/* ── what the forecasts say there ── */
/** The forecasts that give snow, the deepest at the place first: [{ l, snow, rain, ice, gust }]. `p`: the server's answer for the place, its lists in the order of watch.lines. */
export const columnsOf = (watch, p) => watch.lines.map((l, i) => ({ l, snow: p.snow[i], rain: p.rain[i], ice: p.ice[i], gust: p.gust[i] })).filter((c) => c.snow != null).sort((a, b) => b.snow - a.snow || (a.rain ?? 99) - (b.rain ?? 99));
/** What one kind is in every column. */
export const seriesOf = (cols, kind) => cols.map((c) => c[kind]);
/** The whole cm that a share of the forecasts reaches or passes. */
export const reached = (cols, share) => (cols.length ? Math.floor(cols[Math.max(0, Math.ceil(cols.length * share) - 1)].snow + 0.05) : 0);
/** A chance in words: the four of the maps, and one below them. */
export const sureWord = (pct) => { let i = -1; while (i < 3 && pct >= SURE.at[i + 1]) i += 1; return i < 0 ? 'Unlikely' : SURE.words[i]; };
/** The depths of the middle half of the forecasts that have 1 cm or more there, in whole cm: [from, to], or null where hardly any has. */
export function ifItSnows(cols) {
  const some = cols.filter((c) => c.snow >= 0.95).map((c) => c.snow);
  if (some.length < 5) return null;
  const q = (f) => Math.max(1, Math.round(some[Math.round((some.length - 1) * f)]));
  return [q(0.75), q(0.25)];
}
/** The share in each ensemble by itself: whether the models agree. */
export const modelsOf = (watch, cols) => watch.sources.map((s, i) => { const of = cols.filter((c) => c.l.s === i), yes = of.filter((c) => c.snow >= 0.95).length; return { ...s, of: of.length, yes, pct: of.length ? Math.round((yes / of.length) * 100) : null }; }).filter((s) => s.of);
const FEW = 5;                                             // forecasts on a path: with fewer, no chance is given
/** For every path of the low: how many forecasts take it, and how many of these have 1 cm or more at the place. */
export const waysOf = (watch, cols) => watch.paths.map((q, i) => { const of = cols.filter((c) => c.l.p === i), yes = of.filter((c) => c.snow >= 0.95).length; return { ...q, i, of: of.length, yes, pct: of.length >= FEW ? Math.round((yes / of.length) * 100) : null }; });
/** What is known of a path, in words. */
export const wayWords = (w) => (w.of >= FEW ? `${w.yes} of ${w.of} forecasts` : w.of > 1 ? `Only ${w.of} forecasts go there` : w.of ? 'Only one forecast goes there' : 'No forecast goes there');

/* ── the drift ── */
const TOPS = [5, 8, 10, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200, 300];
const FLAGS = [[0.1, '1 in 10'], [0.25, '1 in 4'], [0.5, 'Half']];
/** Where everything of the drift is: the ruler left of `x0`, the ground at `y0`, `px` to a cm, and the flags that have room. */
export function driftLayout(cols, W, H, k = 1) {
  const x0 = 38 * k, x1 = W - 8 * k, y0 = H - 9 * k, head = 50 * k, most = cols[0]?.snow || 0, top = TOPS.find((v) => v >= most) || Math.ceil(most / 100) * 100;
  const px = (y0 - head) / top, wide = (x1 - x0) / Math.max(1, cols.length), fw = 72 * k, fh = 35 * k, flags = [];
  for (const [share, words] of FLAGS) {
    const cm = reached(cols, share), i = Math.max(0, Math.ceil(cols.length * share) - 1);
    if (cm < 1) continue;
    const x = x0 + (i + 0.5) * wide, foot = y0 - cols[i].snow * px, y = Math.max(3 * k, foot - 16 * k - fh);
    if (flags.some((f) => x < f.x + fw + 4 * k && y < f.y + fh + 3 * k)) continue;        // it would lie over the one before
    flags.push({ x, y, foot, w: fw, h: fh, cm, words, share });
  }
  const yes = cols.filter((c) => c.snow >= 0.95).length;
  return { x0, x1, y0, px, top, wide, flags, yes, k };
}
export function drawDrift(ctx, { W, H, cols, light = true, hot = null, k = 1, lay = driftLayout(cols, W, H, k), words = false }) {
  const c = look(light), { x0, x1, y0, px, top, wide, flags, yes } = lay, y = (cm) => y0 - cm * px;
  ctx.save();
  box(ctx, 0, 0, W, H, 14 * k); ctx.clip();
  const sky = ctx.createLinearGradient(0, 0, 0, y0);
  sky.addColorStop(0, light ? '#C9DCF0' : '#0A1424'); sky.addColorStop(1, light ? '#F1F6FC' : '#22344F');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
  /* lines at the ruler's numbers, faint, so that a depth can be read across */
  const step = [1, 2, 5, 10, 20, 50, 100].find((s) => s * px >= 24 * k) || 100;
  ctx.strokeStyle = c.rule; ctx.lineWidth = k;
  for (let v = step; v <= top; v += step) { ctx.beginPath(); ctx.moveTo(x0, y(v)); ctx.lineTo(x1, y(v)); ctx.stroke(); }
  /* the snow, in the colours it has on the maps */
  const at = (i) => x0 + i * wide, n = cols.length, edge = (i) => y(Math.max(cols[Math.min(n - 1, Math.max(0, i))].snow, 0));
  let from = 0;
  for (let i = 1; i <= n; i += 1) {
    const colour = stripColour('snow', cols[from].snow, light);
    if (i < n && stripColour('snow', cols[i].snow, light) === colour) continue;
    ctx.fillStyle = colour; ctx.beginPath(); ctx.moveTo(at(from), y0);
    ctx.lineTo(at(from), from ? (edge(from - 1) + edge(from)) / 2 : edge(0));
    for (let j = from; j < i; j += 1) ctx.lineTo(at(j + 0.5), edge(j));
    ctx.lineTo(at(i), i < n ? (edge(i - 1) + edge(i)) / 2 : edge(n - 1)); ctx.lineTo(at(i), y0); ctx.closePath(); ctx.fill();
    from = i;
  }
  /* its surface, in the light */
  ctx.beginPath(); ctx.moveTo(at(0), edge(0));
  for (let j = 0; j < n; j += 1) ctx.lineTo(at(j + 0.5), edge(j));
  ctx.lineTo(x1, edge(n - 1)); ctx.strokeStyle = light ? '#FFFFFF' : '#FDEBF8'; ctx.lineWidth = 2.4 * k; ctx.lineJoin = 'round'; ctx.stroke();
  /* the ground: pink under the forecasts with 1 cm or more */
  ctx.fillStyle = light ? '#8FA1B8' : '#52657F'; ctx.fillRect(0, y0, W, H - y0);
  ctx.fillStyle = PINK; ctx.fillRect(x0, y0, yes * wide, H - y0);
  /* the ruler */
  const rx = 5 * k, rw = 27 * k;
  ctx.fillStyle = light ? '#FFFDF4' : '#F3E9C8'; box(ctx, rx, y(top) - 21 * k, rw, y0 - y(top) + 30 * k, 5 * k); ctx.fill();
  ctx.fillStyle = light ? '#8FA1B8' : '#52657F'; ctx.fillRect(0, y0, x0, H - y0);
  ctx.strokeStyle = '#6B5B2A'; ctx.lineWidth = 1.1 * k;
  const fine = [0.5, 1, 2, 5, 10, 20, 50].find((s) => s * px >= 4.4 * k) || 100;
  for (let v = 0; v <= top + 1e-6; v += fine) { const long = Math.abs(v / step - Math.round(v / step)) < 1e-6; ctx.beginPath(); ctx.moveTo(rx + rw, y(v)); ctx.lineTo(rx + rw - (long ? 8 : 4) * k, y(v)); ctx.stroke(); }
  for (let v = step; v <= top; v += step) text(ctx, String(v), rx + rw - 10 * k, y(v) + 4 * k, { size: 11.5 * k, weight: 800, colour: '#3A3113', align: 'right', width: 17 * k });
  text(ctx, 'cm', rx + rw / 2, y(top) - 9 * k, { size: 10 * k, weight: 750, colour: '#6B5B2A', align: 'center' });
  /* the flags' poles; the flags themselves are words of the page, or drawn here for the picture */
  for (const f of flags) {
    ctx.strokeStyle = c.low; ctx.lineWidth = 2.2 * k; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(f.x, f.foot + 3 * k); ctx.lineTo(f.x, f.y); ctx.stroke();
    if (words) drawFlag(ctx, f, k, c);
  }
  if (hot) {
    const i = cols.findIndex((q) => q.l === hot);
    if (i >= 0) { ctx.fillStyle = c.low; ctx.fillRect(at(i) - 0.5 * k, y(Math.max(cols[i].snow, 0)) - 5 * k, Math.max(wide, 2 * k) + k, y0 - y(Math.max(cols[i].snow, 0)) + 5 * k); }
  }
  ctx.restore();
}
function drawFlag(ctx, f, k, c) {
  ctx.save();
  ctx.fillStyle = c.low; ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.lineTo(f.x + f.w, f.y); ctx.lineTo(f.x + f.w - 7 * k, f.y + f.h / 2); ctx.lineTo(f.x + f.w, f.y + f.h); ctx.lineTo(f.x, f.y + f.h); ctx.closePath(); ctx.fill();
  ctx.restore();
  text(ctx, `${f.cm} cm+`, f.x + 7 * k, f.y + 16 * k, { size: 14 * k, weight: 850, colour: c.lowInk, width: f.w - 18 * k });
  text(ctx, f.words, f.x + 7 * k, f.y + 29 * k, { size: 10.5 * k, weight: 700, colour: c.lowInk, width: f.w - 18 * k });
}
/** The most likely depths on a ruler that stands in the snow: `range` as ifItSnows gives it, or null for bare ground. */
export function drawRuler(ctx, { W, H, range, light = true, k = 1 }) {
  const c = look(light), [from, to] = range || [0, 0], top = TOPS.find((v) => v >= to * 1.35) || Math.ceil(to / 50) * 75, y0 = H - 12 * k, head = 30 * k, px = (y0 - head) / top, y = (cm) => y0 - cm * px, rx = 26 * k, rw = 46 * k, x0 = rx + rw;
  ctx.save();
  box(ctx, 0, 0, W, H, 14 * k); ctx.clip();
  const sky = ctx.createLinearGradient(0, 0, 0, y0);
  sky.addColorStop(0, light ? '#C9DCF0' : '#0A1424'); sky.addColorStop(1, light ? '#F1F6FC' : '#22344F');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
  /* the snow: white as deep as it is in most of those forecasts, and above it, lighter, what it may reach */
  const drift = (cm, colour) => { const n = 40; ctx.fillStyle = colour; ctx.beginPath(); ctx.moveTo(0, y0); for (let i = 0; i <= n; i += 1) ctx.lineTo((i / n) * W, y(cm) + 2.2 * k * Math.sin((i / n) * 6.4 + 1) * (cm > 0 ? 1 : 0)); ctx.lineTo(W, y0); ctx.closePath(); ctx.fill(); };
  if (to > from) drift(to, light ? 'rgba(236,72,170,0.26)' : 'rgba(236,72,170,0.38)');
  if (to) drift(from, '#FFFFFF');
  ctx.fillStyle = light ? '#8FA1B8' : '#52657F'; ctx.fillRect(0, y0, W, H - y0);
  ctx.fillStyle = light ? '#FFFDF4' : '#F3E9C8'; box(ctx, rx, y(top) - 22 * k, rw, y0 - y(top) + 24 * k, 6 * k); ctx.fill();
  ctx.fillStyle = light ? '#8FA1B8' : '#52657F'; ctx.fillRect(rx, y0, rw, H - y0);
  ctx.strokeStyle = '#6B5B2A'; ctx.lineWidth = 1.4 * k;
  const step = [1, 2, 5, 10, 20, 50, 100].find((s) => s * px >= 22 * k) || 100, fine = [0.5, 1, 2, 5, 10, 20, 50].find((s) => s * px >= 6 * k) || 50;
  for (let v = 0; v <= top + 1e-6; v += fine) { const long = Math.abs(v / step - Math.round(v / step)) < 1e-6; ctx.beginPath(); ctx.moveTo(x0, y(v)); ctx.lineTo(x0 - (long ? 13 : 7) * k, y(v)); ctx.stroke(); }
  for (let v = step; v <= top; v += step) text(ctx, String(v), x0 - 17 * k, y(v) + 5 * k, { size: 14 * k, weight: 800, colour: '#3A3113', align: 'right', width: 26 * k });
  text(ctx, 'cm', rx + rw / 2, y(top) - 9 * k, { size: 12 * k, weight: 750, colour: '#6B5B2A', align: 'center' });
  /* what it says, in words beside it */
  const at = [...new Set([to, from])].filter((v) => v > 0);
  at.forEach((v) => {
    ctx.strokeStyle = c.low; ctx.lineWidth = 2.4 * k; ctx.setLineDash([7 * k, 5 * k]); ctx.beginPath(); ctx.moveTo(x0 + 4 * k, y(v)); ctx.lineTo(W - 78 * k, y(v)); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = c.low; box(ctx, W - 78 * k, y(v) - 14 * k, 64 * k, 28 * k, 8 * k); ctx.fill();
    text(ctx, `${v} cm`, W - 46 * k, y(v) + 6 * k, { size: 17 * k, weight: 850, colour: c.lowInk, align: 'center', width: 58 * k });
  });
  if (!at.length) text(ctx, 'Hardly any snow', (x0 + W) / 2, y0 - 18 * k, { size: 17 * k, weight: 800, colour: c.ink, align: 'center', width: W - x0 - 20 * k });
  ctx.restore();
}
/** The column under a point of the drift. */
export const columnAt = (cols, lay, x) => cols[Math.floor((x - lay.x0) / lay.wide)] || null;

/* ── the window ── */
/** Its panes: four across, a row a day, the room above each row for the hours, and `foot` for the temperature below it. */
export function windowLayout(six, W, H, k = 1, foot = 0) {
  const rows = Math.ceil(six.length / 4), name = 20 * k, bar = 6 * k, gap = 10 * k, w = (W - 5 * bar) / 4, h = (H - rows * (name + 2 * bar + foot) - (rows - 1) * gap) / rows;
  return { rows, name, bar, foot, w, h, panes: six.map((s, i) => { const r = Math.floor(i / 4), q = i % 4; return { s, x: bar + q * (w + bar), y: name + bar + r * (h + 2 * bar + name + foot + gap), w, h, r }; }) };
}
const NIGHT = (iso) => { const h = Number(london(iso, { hour: '2-digit', hour12: false }).slice(0, 2)); return h < 6 || h >= 18; };
/* even numbers for the flakes that are the same at every drawing */
const dice = (n) => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };
export function drawWindow(ctx, { W, H, six, kinds = ['snow'], light = true, k = 1, size = 1, lay = windowLayout(six, W, H, k) }) {
  const others = kinds.filter((q) => q !== 'snow'), big = Math.min(21 * k * size, lay.h * 0.3), z = Math.min(11.5 * k * size, lay.h * 0.15), ew = z * 3.7;
  ctx.save();
  ctx.font = `850 ${big}px ${FONT}`;
  const under = ctx.measureText('88%').width + ew + 23 * k > lay.w;       // the other chances: beside the one of snow, or below it in every pane
  for (let r = 0; r < lay.rows; r += 1) {                             // the frame of each row
    const first = lay.panes[r * 4], n = lay.panes.filter((p) => p.r === r).length;
    ctx.fillStyle = light ? '#FFFFFF' : '#DCE5F0'; ctx.shadowColor = 'rgba(8,20,40,0.28)'; ctx.shadowBlur = 7 * k; ctx.shadowOffsetY = 2 * k;
    box(ctx, 0, first.y - lay.bar, n * (lay.w + lay.bar) + lay.bar, lay.h + 2 * lay.bar, 8 * k); ctx.fill();
    ctx.shadowColor = 'transparent';
  }
  lay.panes.forEach((p, i) => {
    const { s, x, y, w, h } = p, dark = NIGHT(s.at), sky = ctx.createLinearGradient(0, y, 0, y + h), pct = s.snow ?? 0;
    ctx.save();
    box(ctx, x, y, w, h, 3 * k); ctx.clip();
    sky.addColorStop(0, dark ? '#0C1A33' : '#5F93C8'); sky.addColorStop(1, dark ? '#29456F' : '#A9CBEA');
    ctx.fillStyle = sky; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    for (let q = 0; q < Math.round(pct / 5); q += 1) { ctx.beginPath(); ctx.arc(x + dice(i * 37 + q) * w, y + h * (0.3 + 0.7 * dice(i * 91 + q * 3 + 7)), (0.9 + dice(q + i * 13) * 1.1) * k, 0, 2 * Math.PI); ctx.fill(); }
    if (pct > 0) {                                                   // the snow on the sill: as high as the chance
      const top = y + h * (1 - pct / 100), a = Math.min(4 * k, h * (pct / 100) * 0.3), n = 24;
      ctx.beginPath(); ctx.moveTo(x, y + h);
      for (let q = 0; q <= n; q += 1) ctx.lineTo(x + (q / n) * w, top + a * Math.sin((q / n) * 5.2 + i * 1.7) * 0.6);
      ctx.lineTo(x + w, y + h); ctx.closePath(); ctx.fillStyle = '#FFFFFF'; ctx.fill();
    }
    /* the numbers stand on a dark ground of their own, for the snow may be behind them */
    const label = s.snow == null ? '–' : `${s.snow}%`;
    ctx.font = `850 ${big}px ${FONT}`;
    const bw = ctx.measureText(label).width + 11 * k;
    ctx.fillStyle = 'rgba(9,20,40,0.80)'; box(ctx, x + 4 * k, y + 4 * k, bw, big * 1.28, 5 * k); ctx.fill();
    text(ctx, label, x + 4 * k + 5.5 * k, y + 4 * k + big * 0.98, { size: big, weight: 850, colour: '#FFFFFF' });
    if (others.length) {
      const lh = z * 1.32, bh = others.length * lh + 5 * k, ex = under ? x + 4 * k : x + w - ew - 4 * k, ey = under ? y + 7 * k + big * 1.28 : y + 4 * k;
      ctx.fillStyle = 'rgba(9,20,40,0.80)'; box(ctx, ex, ey, ew, bh, 5 * k); ctx.fill();
      others.forEach((q, j) => {
        const yy = ey + 2.5 * k + (j + 0.76) * lh;
        ctx.fillStyle = KINDS[q].dark[3]; ctx.beginPath(); ctx.arc(ex + z * 0.62, yy - z * 0.33, z * 0.3, 0, 2 * Math.PI); ctx.fill();
        text(ctx, s[q] == null ? '–' : `${s[q]}%`, ex + ew - z * 0.35, yy, { size: z, weight: 750, colour: '#FFFFFF', align: 'right' });
      });
    }
    ctx.restore();
    if (lay.foot && s.t) text(ctx, `${Math.round(s.t[1])}°C`, x + w / 2, y + h + lay.bar + lay.foot * 0.8, { size: Math.min(13 * k, lay.foot * 0.75), weight: 750, colour: look(light).ink, align: 'center' });
  });
  ctx.restore();
}
/** The hours of a pane as clocks show them there: "00–06". */
export const paneHours = (s) => { const h = (iso) => london(iso, { hour: '2-digit', hour12: false }).slice(0, 2); return `${h(s.at)}–${h(new Date(Date.parse(s.at) + 6 * 3600e3).toISOString())}`; };
/** The day's name, over the first pane of its row. */
export const paneDay = (s) => london(s.at, { weekday: 'short' });

/* ── the ways of the low ── */
/** The bands of latitude the low can pass in, on a map of the British Isles: [{ way, y0, y1 }], the southernmost first. */
export function bandsOf(watch, ways, view, H) {
  const y = (lat) => Math.max(0, Math.min(H, view.project(0, lat)[1]));
  return ways.filter((w) => w.id !== 'none').map((w, i) => ({ way: w, y0: y(watch.edges[i] ?? 90), y1: i ? y(watch.edges[i - 1]) : H }));
}
export function drawWays(ctx, { W, H, watch, bands, place, land, view, light = true, k = 1 }) {
  const c = look(light), shade = KINDS.snow[light ? 'light' : 'dark'];
  ctx.save();
  box(ctx, 0, 0, W, H, 12 * k); ctx.clip();
  ctx.fillStyle = c.sea; ctx.fillRect(0, 0, W, H);
  if (land) { ctx.fillStyle = c.plain; for (const p of land[0]) ctx.fill(p); ctx.fillStyle = c.land; for (const p of land[1]) ctx.fill(p); }
  for (const { way, y0, y1 } of bands) {                              // as pink as snow is likely with the low there
    const i = way.pct == null ? -1 : SURE.at.filter((v) => way.pct >= v).length - 1;
    if (i >= 0) { ctx.globalAlpha = 0.62; ctx.fillStyle = shade[i]; ctx.fillRect(0, y0, W, y1 - y0); ctx.globalAlpha = 1; }
  }
  if (land) { ctx.strokeStyle = c.coast; ctx.lineWidth = 0.8 * k; ctx.lineJoin = 'round'; for (const p of land[1]) ctx.stroke(p); }
  ctx.strokeStyle = light ? 'rgba(255,255,255,0.95)' : 'rgba(10,17,29,0.95)'; ctx.lineWidth = 2.4 * k;
  for (const { y0 } of bands) if (y0 > 1) { ctx.beginPath(); ctx.moveTo(0, y0); ctx.lineTo(W, y0); ctx.stroke(); }
  for (const { y0, y1, way } of bands) if (way.of) drawLow(ctx, 15 * k, (y0 + y1) / 2, 9 * k, c);
  drawPin(ctx, ...view.project(place.lon, place.lat), 8 * k, light);
  ctx.restore();
}

/* ── the picture to download, 4 to 5 for a post ── */
export const PLACE_POSTER = { W: 2160, H: 2700 };
const INK = '#0B1A31', SUB = '#4A5A72', PAD = 72, GAP = 32, FOOT = 160;
function sheet(ctx, x, y, w, h, title = null, sub = null) {
  ctx.save();
  ctx.shadowColor = 'rgba(16,42,84,0.12)'; ctx.shadowBlur = 40; ctx.shadowOffsetY = 10; ctx.fillStyle = '#FFFFFF'; box(ctx, x, y, w, h, 34); ctx.fill();
  ctx.restore();
  if (title) text(ctx, title, x + 40, y + 72, { size: 48, weight: 850, colour: INK, width: w - 80 });
  if (sub) text(ctx, sub, x + 40, y + 119, { size: 34, weight: 650, colour: SUB, width: w - 80 });
}
/** Places down a line, no two closer than `gap`, each as near to where it belongs as that allows. */
export function apart(at, gap, from, to) {
  const order = at.map((y, i) => [y, i]).sort((a, b) => a[0] - b[0]), y = order.map(([v]) => v);
  for (let n = 0; n < 60; n += 1) {
    for (let i = 1; i < y.length; i += 1) { const d = gap - (y[i] - y[i - 1]); if (d > 0) { y[i - 1] -= d / 2; y[i] += d / 2; } }
    y[0] = Math.max(from, y[0]); y[y.length - 1] = Math.min(to, y[y.length - 1]);
  }
  const out = [];
  order.forEach(([, i], j) => { out[i] = y[j]; });
  return out;
}
const moved = (ctx, x, y, draw) => { ctx.save(); ctx.translate(x, y); draw(ctx); ctx.restore(); };

export async function drawPlacePoster(ctx, { watch, place, data, kinds = ['snow'], simple = false, logo }) {
  const { W, H } = PLACE_POSTER, cols = columnsOf(watch, data), fine = data.fine, pct = fine ? Math.round(fine.p1) : yesOf(seriesOf(cols, 'snow'), 'snow'), range = ifItSnows(cols), others = kinds.filter((q) => q !== 'snow');
  ctx.fillStyle = '#EEF3F9'; ctx.fillRect(0, 0, W, H);
  let right = W - PAD;
  if (logo) { const lh = 180, lw = (logo.width / logo.height) * lh; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(logo, W - PAD - lw, 48, lw, lh); right = W - PAD - lw - 40; }
  text(ctx, `Will it snow in ${place.name}?`, PAD, 146, { size: 112, weight: 850, colour: INK, width: right - PAD });
  text(ctx, `${watch.paths ? `${watch.event.name}, ` : ''}${watch.event.days}: what ${cols.length} forecasts say`, PAD, 212, { size: 42, weight: 650, colour: SUB, width: right - PAD });

  /* the drift, with what it comes to over its lower side */
  const top = 258, full = W - 2 * PAD, h1 = simple ? 640 : 1010 + others.length * 58, dw = full - 80;
  sheet(ctx, PAD, top, full, h1, simple ? null : 'The drift', simple ? null : 'Every forecast is one column of snow, the deepest first');
  const line = (x, y, w, align) => {
    const n = text(ctx, `${pct}%`, x, y, { size: simple ? 250 : 170, weight: 850, colour: INK, align });
    text(ctx, fine ? 'chance of 1 cm of snow or more settling' : 'of the forecasts bring 1 cm of snow or more', x, y + (simple ? 78 : 62), { size: simple ? 52 : 40, weight: 750, colour: INK, align, width: w });
    if (fine) { if (fine.most >= 0.95) text(ctx, `Best estimate ${fine.snow < 0.95 ? 'under 1' : Math.round(fine.snow)} cm, could reach ${Math.round(fine.most)} cm`, x, y + (simple ? 148 : 116), { size: simple ? 48 : 38, weight: 700, colour: '#9C1478', align, width: w }); } else if (range) text(ctx, `If it settles: most likely ${range[0] === range[1] ? `about ${range[0]}` : `${range[0]} to ${range[1]}`} cm`, x, y + (simple ? 148 : 116), { size: simple ? 48 : 38, weight: 700, colour: '#9C1478', align, width: w });
    return n;
  };
  if (simple) {
    text(ctx, sureWord(pct), PAD + 60, top + 150, { size: 96, weight: 850, colour: '#9C1478', width: full - 120 });
    line(PAD + 60, top + 400, 1180, 'left');
    moved(ctx, PAD + full - 740, top + 50, (c) => drawRuler(c, { W: 690, H: h1 - 100, range, k: 2.5 }));
  } else {
    const hd = 790, lay = driftLayout(cols, dw, hd, 2.5);
    moved(ctx, PAD + 40, top + 150, (c) => drawDrift(c, { W: dw, H: hd, cols, k: 2.5, lay, words: true }));
    ctx.fillStyle = 'rgba(244,248,253,0.86)'; box(ctx, PAD + 40 + dw - 900, top + 150 + 34, 870, range ? 304 : 250, 30); ctx.fill();
    line(PAD + 40 + dw - 66, top + 150 + 190, 800, 'right');
    others.forEach((q, i) => {
      const y = top + 150 + hd + 26 + i * 58, x = PAD + 40 + lay.x0, w = lay.x1 - lay.x0;
      moved(ctx, x, y, (c) => drawStrip(c, { W: w, H: 34, values: seriesOf(cols, q), kind: q }));
      text(ctx, KINDS[q].name, PAD + 40, y + 27, { size: 30, weight: 800, colour: INK, width: lay.x0 - 10 });
    });
    text(ctx, 'More snow', PAD + 40 + lay.x0, top + h1 - 28, { size: 28, weight: 700, colour: SUB });
    text(ctx, 'Less', PAD + 40 + lay.x1, top + h1 - 28, { size: 28, weight: 700, colour: SUB, align: 'right' });
  }

  /* the window, and beside it the ways of the low, or below each other in the simple one */
  const y2 = top + h1 + GAP, trend = !simple && data.history?.length > 1 ? 190 : 0, h2 = H - FOOT - y2 - (trend ? trend + GAP : 0), paths = !simple && !!watch.paths, ways = paths ? waysOf(watch, cols) : null, w2 = paths ? 1080 : full, w3 = full - w2 - GAP;
  sheet(ctx, PAD, y2, w2, h2, 'When could it fall?', 'The higher the snow in a pane, the likelier it is to snow in those six hours');
  const wk = 2.35, wh = h2 - 150 - (others.length ? 96 : 40), ww = w2 - 80, wl = windowLayout(data.six, ww, wh, wk);
  moved(ctx, PAD + 40, y2 + 146, (c) => {
    drawWindow(c, { W: ww, H: wh, six: data.six, kinds, k: wk, size: paths ? 1 : 1.7, lay: wl });
    wl.panes.forEach((p, i) => text(c, `${i % 4 ? '' : `${paneDay(p.s)} `}${paneHours(p.s)}`, p.x + p.w / 2, p.y - wl.bar - 13, { size: 31, weight: 750, colour: INK, align: 'center', width: p.w }));
  });
  if (others.length) {
    let x = PAD + 40;
    others.forEach((q) => { ctx.fillStyle = KINDS[q].dot; ctx.beginPath(); ctx.arc(x + 12, y2 + h2 - 44, 12, 0, 2 * Math.PI); ctx.fill(); x += 34 + text(ctx, { rain: 'Rain', ice: 'Ice', gust: 'Gusts of 50 mph' }[q], x + 34, y2 + h2 - 33, { size: 32, weight: 700, colour: INK }) + 44; });
  }
  if (paths) {
    const x3 = PAD + w2 + GAP;
    sheet(ctx, x3, y2, w3, h2, `Where must ${watch.event.name} go?`, `Snow in ${place.name}, by the low’s path`);
    const mh = h2 - 190, mw = Math.min(w3 * 0.47, mh / TALL), hh = mw * TALL, view = islesProjection(mw, hh), land = await islesLand(Math.round(mw), Math.round(hh), view), bands = bandsOf(watch, ways, view, hh), y0 = y2 + 150 + (mh - hh) / 2;
    moved(ctx, x3 + 36, y0, (c) => drawWays(c, { W: mw, H: hh, watch, bands, place, land, view, k: 2.2 }));
    const mid = bands.map(({ y0: a, y1: b }) => y0 + (a + b) / 2), put = apart(mid, 176, y2 + 150 + 66, y2 + h2 - 100);
    bands.forEach(({ way }, i) => {
      const x = x3 + 36 + mw + 58, w = w3 - mw - 36 - 58 - 28, y = put[i], name = wrapText(ctx, way.name, w, { size: 28, weight: 750 }).slice(0, 2);
      ctx.strokeStyle = '#9AA9BD'; ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.beginPath(); ctx.moveTo(x3 + 36 + mw + 6, mid[i]); ctx.lineTo(x3 + 36 + mw + 22, mid[i]); ctx.lineTo(x - 26, y); ctx.lineTo(x - 12, y); ctx.stroke();
      text(ctx, way.pct == null ? '–' : `${way.pct}%`, x, y - (name.length - 1) * 15, { size: 58, weight: 850, colour: INK });
      name.forEach((s, j) => text(ctx, s, x, y + 34 - (name.length - 1) * 15 + j * 32, { size: 28, weight: 750, colour: INK, width: w }));
      text(ctx, wayWords(way), x, y + 66 + (name.length - 1) * 17, { size: 25, weight: 600, colour: SUB, width: w });
    });
  }
  if (trend) {
    const y = y2 + h2 + GAP, rows = data.history.slice(-16), x0 = PAD + 640, room = full - 640 - 40, gap = 12, cw = Math.min(210, (room - gap * (rows.length - 1)) / rows.length), left = x0 + room - rows.length * cw - (rows.length - 1) * gap, most = Math.max(40, ...rows.map((r) => r.pct));
    sheet(ctx, PAD, y, full, trend, 'How it has moved', 'Forecasts with 1 cm or more');
    rows.forEach((r, i) => {
      const cx = left + i * (cw + gap), hh = Math.max(3, (76 * r.pct) / most);
      ctx.fillStyle = PINK; box(ctx, cx, y + 134 - hh, cw, hh, 6); ctx.fill();
      text(ctx, `${r.pct}%`, cx + cw / 2, y + 124 - hh, { size: 30, weight: 850, colour: INK, align: 'center' });
      text(ctx, clock(r.at), cx + cw / 2, y + trend - 22, { size: 25, weight: 650, colour: SUB, align: 'center' });
    });
  }

  const src = `Snow lying on the ground, new in ${watch.event.days}. The forecasts work in boxes of about 25 km, so a hill or a coast within one is not told apart. Updated ${updatedText(watch.updated)}. Contains data from ${sourcesText(watch.sources.filter((s) => s.gives.includes('snow')))}.`;
  wrapText(ctx, src, W - 2 * PAD - 480, { size: 26, weight: 550 }).slice(0, 4).forEach((l, i) => text(ctx, l, PAD, H - FOOT + 42 + i * 31, { size: 26, weight: 550, colour: SUB }));
  text(ctx, 'myweatheruk.com', W - PAD, H - FOOT + 90, { size: 46, weight: 850, colour: '#0A5FC2', align: 'right' });
}
