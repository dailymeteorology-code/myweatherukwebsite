/* The line graph of a place, drawn on a canvas (2 Jan 2027): the same drawing on the page and in the picture to download. Every member of an ensemble a
   thin line, a band for half of them and one for eight in ten, the middle a thick line; a single model a dashed line. Each forecast has its own colour
   (lib/ensembleSums.js COLOURS) and, where there are a few, its name at the end of its line. */
import { FONT } from '@/lib/modelViewer';
import { dateWords, dateTimeWords } from '@/lib/dateFmt';
import { said } from '@/lib/i18n/translator';
import { COLOURS, heightOf, midnights, readAt, timesOf } from '@/lib/ensembleLine';

const HOUR = 3600e3, UK = 'Europe/London';
export const timeText = (ms) => said(dateTimeWords(ms, 'en-GB', { timeZone: UK, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }));
const dayText = (ms, wide) => { const [day, n] = dateWords(ms, 'en-GB', { timeZone: UK, weekday: 'short', day: 'numeric' }).replace(',', '').split(' '); return wide ? `${said(day)} ${n}` : said(day); };
const alpha = (hex, a) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`;
/** The colours of the page under the lines. */
export const ground = (light) => (light
  ? { light: true, bg: '#FFFFFF', ink: '#0B1A31', sub: 'rgba(11,26,49,0.72)', faint: 'rgba(11,26,49,0.5)', line: 'rgba(11,26,49,0.09)', strong: 'rgba(11,26,49,0.3)' }
  : { light: false, bg: '#0E1624', ink: '#F5F8FC', sub: 'rgba(228,236,247,0.76)', faint: 'rgba(228,236,247,0.55)', line: 'rgba(255,255,255,0.09)', strong: 'rgba(255,255,255,0.32)' });
export const colourOf = (slot, light) => COLOURS[light ? 'light' : 'dark'][slot];

const stepFor = (span, n) => { const r = span / n, m = 10 ** Math.floor(Math.log10(r || 1)); return [1, 2, 2.5, 5, 10].map((k) => k * m).find((k) => k >= r - 1e-9) || r; };
const font = (ctx, px, w = 600) => { ctx.font = `${w} ${px}px ${FONT}`; };
const tickText = (v) => String(Math.round(v * 100) / 100).replace('-', '−');

function trace(ctx, times, v, X, Y) {
  let pen = false;
  ctx.beginPath();
  for (let i = 0; i < times.length; i++) {
    if (v[i] == null) { pen = false; continue; }
    if (pen) ctx.lineTo(X(times[i]), Y(v[i])); else { ctx.moveTo(X(times[i]), Y(v[i])); pen = true; }
  }
}
function fill(ctx, times, lo, hi, X, Y) {
  for (let i = 0; i < times.length; i++) {
    if (lo[i] == null) continue;
    let j = i;
    while (j + 1 < times.length && lo[j + 1] != null) j++;
    if (j > i) {
      ctx.beginPath();
      for (let k = i; k <= j; k++) ctx[k === i ? 'moveTo' : 'lineTo'](X(times[k]), Y(hi[k]));
      for (let k = j; k >= i; k--) ctx.lineTo(X(times[k]), Y(lo[k]));
      ctx.closePath(); ctx.fill();
    }
    i = j;
  }
}

/** box: { x, y, w, h }. g: { F (the variable), series: [{ slot, short, kind, s }], span }. o: { s (the scale), nowMs, cursor, every, bands, names }.
    Gives { L, R, times, at(px) } to read it by, or null when there is nothing to draw. */
export function drawLines(ctx, box, g, P, o = {}) {
  const k = o.s || 1, drawn = g.series.filter((x) => x.s), F = g.F, span = g.span;
  const yy = drawn.length && span ? heightOf(F, drawn.map((x) => x.s), span, o) : null;
  if (!yy) return null;
  const [y0, y1] = yy, T = box.y + 26 * k, B = box.y + box.h - 30 * k;
  font(ctx, 12 * k, 600);
  const tick = stepFor(y1 - y0, Math.max(3, Math.min(8, Math.round((B - T) / (46 * k))))), ticks = [];
  for (let v = Math.ceil(y0 / tick - 1e-9) * tick; v <= y1 + 1e-9; v += tick) ticks.push(Math.round(v * 1e4) / 1e4);
  const L = box.x + Math.max(...ticks.map((v) => ctx.measureText(tickText(v)).width)) + 10 * k, named = o.names !== false && drawn.length > 1 && drawn.length <= 6;
  font(ctx, 12 * k, 720);
  const R = box.x + box.w - (named ? Math.max(...drawn.map((x) => ctx.measureText(x.short).width)) + 14 * k : 6 * k);
  const X = (ms) => L + ((ms - span[0]) / (span[1] - span[0] || 1)) * (R - L), Y = (v) => T + ((y1 - v) / (y1 - y0)) * (B - T);
  ctx.save();
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';

  /* the values up the side, the unit above them */
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.lineWidth = k;
  for (const v of ticks) {
    const y = Math.round(Y(v)) + 0.5;
    ctx.strokeStyle = v === 0 && y0 < 0 ? P.strong : P.line;
    ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(R, y); ctx.stroke();
    ctx.fillStyle = P.sub; ctx.fillText(tickText(v), L - 7 * k, y);
  }
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = P.sub;
  font(ctx, 12 * k, 650); ctx.fillText(F.unit, box.x, box.y + 12 * k);

  /* the days along the foot: a line at each midnight of the UK's clock, the day's name in the middle of it */
  const mids = midnights(span), edges = [span[0], ...mids.filter((m) => m > span[0] && m < span[1]), span[1]], wide = (R - L) / ((span[1] - span[0]) / 864e5);
  font(ctx, 12.5 * k, 640); ctx.textAlign = 'center';
  const long = ctx.measureText('Wed 30').width + 8 * k <= wide, every = Math.max(1, Math.ceil((ctx.measureText(long ? 'Wed 30' : 'Wed').width + 7 * k) / wide));
  edges.slice(0, -1).forEach((a, i) => {
    const b = edges[i + 1];
    if (i) { const x = Math.round(X(a)) + 0.5; ctx.strokeStyle = P.line; ctx.beginPath(); ctx.moveTo(x, T); ctx.lineTo(x, B + 7 * k); ctx.stroke(); }
    const text = dayText(a + 60e3, long), w = ctx.measureText(text).width, room = X(b) - X(a), whole = b - a > 20 * HOUR;
    if (room < w + 4 * k && !(every > 1 && whole)) return;
    if (every > 1 && (!whole || i % every)) return;
    ctx.fillStyle = P.sub; ctx.fillText(text, Math.min(R - w / 2, Math.max(L + w / 2, (X(a) + X(b)) / 2)), B + 20 * k);
  });
  /* two or three days: the hours too */
  if (span[1] - span[0] <= 4 * 864e5 && wide > 110 * k) {
    font(ctx, 10.5 * k, 560); ctx.fillStyle = P.faint; ctx.textBaseline = 'top';
    for (const m of [mids[0] - 864e5, ...mids]) for (const h of [6, 12, 18]) {
      const ms = m + h * HOUR;
      if (ms <= span[0] || ms >= span[1]) continue;
      ctx.strokeStyle = P.line; ctx.beginPath(); ctx.moveTo(X(ms), B); ctx.lineTo(X(ms), B + 4 * k); ctx.stroke();
    }
    ctx.textBaseline = 'alphabetic';
  }

  ctx.save();
  ctx.beginPath(); ctx.rect(L, T - 4 * k, R - L, B - T + 8 * k); ctx.clip();
  const ens = drawn.filter((x) => x.s.members), one = ens.length === 1;
  if (o.bands !== false) {
    for (const x of ens) {
      const c = colourOf(x.slot, P.light);
      ctx.fillStyle = alpha(c, one ? 0.15 : 0.1); fill(ctx, x.s.times, x.s.spread.p10, x.s.spread.p90, X, Y);
      ctx.fillStyle = alpha(c, one ? 0.2 : 0.14); fill(ctx, x.s.times, x.s.spread.p25, x.s.spread.p75, X, Y);
    }
  }
  if (o.every !== false) {
    for (const x of ens) {
      const few = x.s.members.length <= 12;
      ctx.strokeStyle = alpha(colourOf(x.slot, P.light), (few ? 0.75 : 0.42) * (one ? 1 : 0.72)); ctx.lineWidth = (few ? 1.25 : 0.9) * k;
      for (const m of x.s.members) { trace(ctx, x.s.times, m, X, Y); ctx.stroke(); }
    }
  }
  const main = (x, v, dash, w) => {
    ctx.setLineDash(dash.map((d) => d * k)); trace(ctx, x.s.times, v, X, Y);
    ctx.strokeStyle = P.bg; ctx.lineWidth = (w + 2.4) * k; ctx.stroke(); ctx.strokeStyle = colourOf(x.slot, P.light); ctx.lineWidth = w * k; ctx.stroke(); ctx.setLineDash([]);
  };
  for (const x of ens) main(x, x.s.mid, [], 3.2);
  for (const x of drawn.filter((y) => y.s.line)) main(x, x.s.line, [8, 7], 2.2);
  ctx.restore();

  /* now */
  if (o.nowMs > span[0] && o.nowMs < span[1]) {
    const x = X(o.nowMs);
    ctx.strokeStyle = P.strong; ctx.lineWidth = k; ctx.setLineDash([3 * k, 4 * k]); ctx.beginPath(); ctx.moveTo(x, T - 6 * k); ctx.lineTo(x, B); ctx.stroke(); ctx.setLineDash([]);
    if (o.cursor == null || Math.abs(X(o.cursor) - x) > 110 * k) { font(ctx, 12 * k, 650); const least = box.x + ctx.measureText(F.unit).width + 9 * k; font(ctx, 11.5 * k, 650); ctx.fillStyle = P.sub; ctx.textAlign = 'center'; ctx.fillText(said('Now'), Math.max(least + ctx.measureText(said('Now')).width / 2, x), T - 11 * k); }
  }

  /* the forecasts' names beside the graph, each as near as it can be to where its line ends; one that ends within the graph has its name there */
  if (named) {
    font(ctx, 12 * k, 720); ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    const gap = 15.5 * k, list = [];
    for (const x of drawn) {
      const v = x.s.line || x.s.mid;
      let i = x.s.times.length - 1;
      while (i >= 0 && (v[i] == null || x.s.times[i] > span[1])) i--;
      if (i < 0 || x.s.times[i] < span[0]) continue;
      list.push({ x, px: X(x.s.times[i]), y: Y(v[i]), edge: R - X(x.s.times[i]) < 40 * k });
    }
    const side = list.filter((q) => q.edge).sort((a, b) => a.y - b.y);
    side.forEach((q, i) => { if (i) q.y = Math.max(q.y, side[i - 1].y + gap); });
    for (let i = side.length - 1, low = B; i >= 0; i--) { side[i].y = Math.min(side[i].y, low); low = side[i].y - gap; }
    /* two that end close to each other within the graph: their names one under the other, half each way */
    const inner = list.filter((q) => !q.edge).sort((a, b) => a.y - b.y), near = (a, b) => Math.abs(a.px - b.px) < 90 * k && Math.abs(a.y - b.y) < gap;
    for (const q of inner) q.end = q.y;
    for (let round = 0; round < 12; round++) for (let i = 1; i < inner.length; i++) for (let j = 0; j < i; j++) if (near(inner[i], inner[j])) { const push = (gap - (inner[i].y - inner[j].y)) / 2 + 0.01; inner[j].y -= push; inner[i].y += push; }
    for (const q of inner) { q.y = Math.min(B - 4 * k, q.y); ctx.lineWidth = 4 * k; ctx.strokeStyle = P.bg; ctx.strokeText(q.x.short, q.px + 7 * k, q.y); }
    for (const q of list) {
      const w = ctx.measureText(q.x.short).width, bx = q.edge ? R + 8 * k : q.px + 7 * k, by = q.y;
      if (!q.edge) { ctx.beginPath(); ctx.arc(q.px, q.end, 3 * k, 0, 7); ctx.fillStyle = colourOf(q.x.slot, P.light); ctx.fill(); }
      if (bx + w < box.x + box.w + 2) { ctx.fillStyle = P.ink; ctx.fillText(q.x.short, bx, by); }
    }
    ctx.textBaseline = 'alphabetic';
  }

  const times = timesOf(drawn.map((x) => x.s), span);
  /* the time pointed at: a hair line, its words above, a dot on each thick line */
  if (o.cursor != null && o.cursor >= span[0] && o.cursor <= span[1]) {
    const x = X(o.cursor);
    ctx.strokeStyle = P.ink; ctx.lineWidth = k; ctx.beginPath(); ctx.moveTo(x, T - 4 * k); ctx.lineTo(x, B); ctx.stroke();
    for (const q of drawn) {
      const r = readAt(q.s, o.cursor);
      if (!r || r.at !== o.cursor) continue;
      ctx.beginPath(); ctx.arc(x, Y(r.value), 4.5 * k, 0, Math.PI * 2); ctx.fillStyle = colourOf(q.slot, P.light); ctx.fill(); ctx.lineWidth = 2 * k; ctx.strokeStyle = P.bg; ctx.stroke();
    }
    font(ctx, 12 * k, 720); ctx.textAlign = 'left';
    const text = timeText(o.cursor).replace(',', ''), w = ctx.measureText(text).width + 14 * k, px = Math.min(R - w, Math.max(L, x - w / 2));
    ctx.fillStyle = P.ink; ctx.beginPath(); ctx.roundRect(px, box.y, w, 21 * k, 6 * k); ctx.fill();
    ctx.fillStyle = P.bg; ctx.textBaseline = 'middle'; ctx.fillText(text, px + 7 * k, box.y + 11 * k); ctx.textBaseline = 'alphabetic';
  }
  ctx.restore();
  const at = (px) => { const ms = span[0] + Math.max(0, Math.min(1, (px - L) / (R - L))) * (span[1] - span[0]); return times.reduce((b, t) => (Math.abs(t - ms) < Math.abs(b - ms) ? t : b), times[0]); };
  return { L, R, times, at };
}

/** The picture to download: the logo, what it shows, the graph, a key. W x H: 1600 x 1000 or 1080 x 1920. */
export function drawPicture(ctx, W, H, { logo, title, sub, source, g, o, keys, light }) {
  const P = ground(light), u = Math.min(W, H) / 1000, M = 44 * u;
  ctx.fillStyle = P.bg; ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  const y = M + 30 * u;
  let x = M;
  if (logo) { const d = 46 * u; ctx.save(); ctx.beginPath(); ctx.arc(x + d / 2, y - 11 * u, d / 2, 0, 7); ctx.clip(); ctx.drawImage(logo, x, y - 11 * u - d / 2, d, d); ctx.restore(); x += d + 13 * u; }
  font(ctx, 30 * u, 780); ctx.fillStyle = P.ink; ctx.fillText('MyWeather', x, y); ctx.fillStyle = light ? '#0A6FDB' : '#4DA3FF'; ctx.fillText('UK', x + ctx.measureText('MyWeather').width, y);
  const cut = (t, w) => { let s = t; while (s.length > 1 && ctx.measureText(s).width > w) s = s.slice(0, -2); return s === t ? t : `${s.trim()}…`; };
  let top = y + 62 * u;
  font(ctx, 40 * u, 780); ctx.fillStyle = P.ink; ctx.fillText(cut(title, W - 2 * M), M, top);
  font(ctx, 22 * u, 560); ctx.fillStyle = P.sub;
  let words = '';
  for (const w of `${sub} `.split(' ')) { if (w && ctx.measureText(`${words}${w}`).width <= W - 2 * M) { words += `${w} `; continue; } ctx.fillText(words.trim(), M, top += 32 * u); words = `${w} `; }
  /* the key: as many in a row as fit */
  const row = 36 * u, foot = H - M - 34 * u;
  font(ctx, 21 * u, 640);
  const lines = [[]];
  let at = 0;
  for (const q of keys) { const w = 52 * u + ctx.measureText(q.text).width + 30 * u; if (at && at + w > W - 2 * M) { lines.push([]); at = 0; } lines.at(-1).push({ ...q, x: at }); at += w; }
  const ky = foot - (lines.length - 1) * row - 22 * u;
  lines.forEach((l, i) => l.forEach((q) => {
    const yy = ky + i * row, c = colourOf(q.slot, light);
    ctx.strokeStyle = c; ctx.lineWidth = (q.kind === 'ens' ? 6 : 4) * u; ctx.setLineDash(q.kind === 'ens' ? [] : [12 * u, 8 * u]); ctx.beginPath(); ctx.moveTo(M + q.x, yy - 7 * u); ctx.lineTo(M + q.x + 40 * u, yy - 7 * u); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = P.ink; ctx.fillText(q.text, M + q.x + 52 * u, yy);
  }));
  drawLines(ctx, { x: M, y: top + 26 * u, w: W - 2 * M, h: ky - 48 * u - top - 26 * u }, g, P, { ...o, cursor: null, s: 1.55 * u });
  font(ctx, 17 * u, 560); ctx.fillStyle = P.faint; ctx.textAlign = 'left'; ctx.fillText(cut(source, W * 0.64), M, H - M + 6 * u);
  ctx.fillStyle = P.sub; ctx.textAlign = 'right'; ctx.fillText('myweatheruk.com', W - M, H - M + 6 * u);
}
